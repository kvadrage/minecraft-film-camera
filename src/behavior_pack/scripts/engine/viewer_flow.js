// Film Camera — engine/viewer_flow.js: area C, the photo viewers at work (spec §7 Negatives, §9; docs/engine-plan.md
// §11 C). No @minecraft/server import: the world comes through ctx, the forms through an injected ui
// (scripts/forms.js in the game; fakes in tests/unit/engine_viewer.test.mjs).
//
// Four viewers share one loop: build the page (viewer_pages.js) → show it → act on the button → build the next.
//  * negatives: the exposed film is found again by its roll on every page (the hinted slot first, then the 36
//    slots); the pages are its frames still to develop and those developed in the camera (FilmData.dev: 'Developed',
//    viewer_pages.js filmPages); a frame whose store record is missing is blank; each page develops the frame's raw
//    words with the 'negative' process (true colour inverted, core/develop.js) — sliced over ticks (NEG_SLICE_MS per
//    tick, half of it while the world setting captureLoad is light, at least NEG_MIN_ROWS rows) instead of one spike
//    on the iPad host (a 160×120 frame: ≈ 34 ms in one tick on emulated BDS 1.26.66.1, more with more sky), and only
//    for the fine tier (the text tier reads the header alone). A record that does not decode (a corrupt one, or a
//    newer version's) shows
//    'This frame is damaged', is cached as such (no second decode) and goes into the damage log shared with the
//    darkroom (which then never plans or charges it). Opening the negatives is our own access to the roll: a sighting
//    (core touchRoll: hold = the viewer).
//  * camera frames (v0.2, ENGINE.viewer.openCameraFrames: the camera menu's [View frames]; the darkroom's [View
//    negatives] for a camera's film): the held camera found again by its id and roll on every page; the pages are its
//    shot frames 0 … n − 1 (and a pending capture's reserved index beyond n, when its job says data.i): developed ones
//    'Developed' (CamFilm.dev), stored ones their negative, and one without a record 'Being exposed…' while a capture
//    of the roll is in the work queue (its data.i when the job has one; any capture of the roll otherwise), else blank.
//    A 'Being exposed…' page has [Look again]: the page is built anew from the store and the queue as they are then.
//  * snapshots: the item's filmcam:snap + filmcam:pic, decoded by its format (codec.decodeSnapshot: P2 true colour, or
//    v0.1's P1; never throws; damaged → the text tier with 'This snapshot is damaged').
//  * a Photo Frame (area D's FrameView): the record read in the tap's tick; [Take the snapshot] first when the player
//    may take it → ENGINE.frames.take(player, key, the identity this viewer showed) — D commits and answers.
// The render cache (spec §9): decoded / developed pictures and their glyph bodies, keyed by the data itself
// (viewer_pages.js snapshotKey / negativeKey), CACHE_SIZE entries, LRU. At most one new render (a decode or a
// development) per RENDER_GAP_TICKS per player: a faster [Next] waits out the gap before its page is shown.
// One flow per player: a newer viewer (or the darkroom, which shares the token) ends the older one at its next step.
// Every button pressed ([Next] [Previous] [Details] [Take the snapshot] [Picture: …] [Back] [Look again] [Darkroom Table]) plays the
// page-turn sound for that player only (spec §13, like the handbook's buttons; player.playSound, F27).
// Every flow runs in its own promise with an error net: a throw is ctx.error("viewer …"), never an unhandled
// rejection, and never another player's problem.

import { ENGINE } from "./registry.js";
import { decodeSnapshot, decodeStoreFrame, decodeHeader, decodePictureHeader, SNAPSHOT_IDS } from "../core/codec.js";
import { prepareDevelop, developRows } from "../core/develop.js";
import { hasFrame, readFrame, touchRoll } from "../core/film_store.js";
import { frameCode } from "../core/darkroom.js";
import { identityOf } from "../core/frames.js";
import { ITEM_CAMERA, ITEM_EXPOSED, devList } from "../core/item_data.js";
import { createDamageLog } from "./darkroom_job.js";
import {
    TIER_PREF, RENDER_GAP_TICKS, CACHE_SIZE, effectiveTier, nextTier, snapshotCaption, negativeCaption, blankCaption,
    mainPage, detailsPage, emptyFilmPage, snapshotKey, negativeKey, createLru, filmPages,
} from "./viewer_pages.js";

/**
 * A negative's development: at most this many ms per tick (the work queue's own develop budget, core/queue.js) — half
 * of it while the world setting captureLoad is light. v0.1 took 3 ms for its 80×60 frames (≈ 20 ms, ≈ 7 ticks a
 * page); a 160×120 frame is four times the pixels and, with core/develop.js's word memo, ≈ 34 ms on emulated BDS
 * 1.26.66.1 (measured on the E2E fixture scene, 37 % of it sky; an all-sky frame would be ≈ 75 ms by the per-pixel
 * cost): ≈ 7 ticks a page at 5 ms, where 3 ms would take ≈ 12.
 */
export const NEG_SLICE_MS = 5;
/** …but at least this many rows (a 60-row frame → at most 15 ticks, a 120-row one → at most 30). */
export const NEG_MIN_ROWS = 4;
/** A loop guard: pages one flow may show. */
export const MAX_PAGES = 500;
/** The sound of every viewer button (spec §13 viewer.btn.*: item.book.page_turn), for the presser only. */
export const SOUND_PAGE = "item.book.page_turn";
const SNAPSHOT_TYPES = Object.freeze(Object.values(SNAPSHOT_IDS));

/**
 * @typedef {import("./viewer_pages.js").Picture} Picture
 * @typedef {import("./viewer_pages.js").Tier} Tier
 * @typedef {import("./viewer_pages.js").Page} Page
 * @typedef {import("./viewer_pages.js").ButtonId} ButtonId
 * @typedef {import("./registry.js").PressInfo} PressInfo
 * @typedef {import("./registry.js").FrameView} FrameView
 * @typedef {Object} ViewerUi  scripts/forms.js (show, actionForm) or a fake
 * @property {(form: any, player: any, log?: (m: string) => void) => Promise<any>} show
 * @property {(title: any, body: any, buttons: { text: any }[]) => any} actionForm
 * @typedef {{ kind: "negative", roll: string, slot: number, index: number, table?: () => void }} NegativeView
 * @typedef {{ kind: "camera", camId: string, roll: string, slot: number, index: number, table?: () => void }} CameraView
 * @typedef {{ kind: "snapshot" | "frame", snapJson: string, pic: string, name?: string, key?: string, canTake?: boolean, ident?: any }} SnapshotView
 * @typedef {NegativeView | CameraView | SnapshotView} View
 * @typedef {{ renders: number, hits: number, waits: number, slices: number, sliceMs: number, sliceMsMax: number, flows: number, renderTicks: { player: string, tick: number }[] }} ViewerStats
 *   sliceMs: the development slices' time so far, summed, in ms; sliceMsMax: the longest one (one tick's share of a
 *   negative)
 */

/**
 * The slice of ctx the viewers use (the real ctx, or a fake in the unit tests).
 * @typedef {Object} ViewerCtx
 * @property {() => number} now
 * @property {() => number} clock
 * @property {(ticks: number, fn: () => void, tag?: string) => unknown} later
 * @property {(player: any) => { c: Record<string, any> }} session
 * @property {(player: any) => boolean} valid
 * @property {(where: string, err: unknown) => void} error
 * @property {(m: string) => void} dbg
 * @property {(player: any, id: string, o?: { pitch?: number, volume?: number }) => void} sound a sound only this
 *   player hears (ctx.sound: player.playSound, errors caught there)
 * @property {{ selected(p: any): number, slot(p: any, i: number): any, typeOf(s: any): string | undefined,
 *   readFilm(s: any): any, readCam(s: any): any, readSnapshot(s: any): { snap: unknown, pic: unknown },
 *   findIndex(p: any, typeId: string, match?: (s: any, i: number) => boolean): number }} items
 * @property {any} store
 * @property {{ get(): any }} settings
 * @property {{ get(p: any, name: string): unknown, set(p: any, name: string, v: any): void }} prefs
 * @property {{ jobs(): { kind: string, data?: any }[] }} [queue] the work queue (pending captures: 'Being exposed…')
 */

/**
 * The header of a store frame record without decoding its raw payload (the text tier needs no picture).
 * @param {string} raw
 * @returns {Record<string, any> | undefined}
 */
export function frameHeader(raw) {
    try {
        const rec = JSON.parse(raw);
        if (!rec || typeof rec !== "object" || rec.v !== 1) return undefined;
        const h = decodeHeader(rec.h);
        return h.ok === true ? h.header : undefined;
    } catch {
        return undefined;
    }
}

/** @param {string} json @returns {Record<string, any> | undefined} */
function parseObject(json) {
    try {
        const o = JSON.parse(json);
        return o && typeof o === "object" && !Array.isArray(o) ? o : undefined;
    } catch {
        return undefined;
    }
}

/**
 * Build the viewers over a ctx and a forms layer.
 * @param {ViewerCtx} ctx
 * @param {ViewerUi} ui
 * @param {{ cacheSize?: number, damaged?: import("./darkroom_job.js").DamageLog }} [o] damaged: the damage log shared
 *   with the darkroom (else a private one)
 */
export function createViewer(ctx, ui, o = {}) {
    /** @type {ReturnType<typeof createLru<Picture>>} */
    const cache = createLru(o.cacheSize ?? CACHE_SIZE);
    const damaged = o.damaged ?? createDamageLog();
    /** @type {ViewerStats} */
    const stats = { renders: 0, hits: 0, waits: 0, slices: 0, sliceMs: 0, sliceMsMax: 0, flows: 0, renderTicks: [] };
    const sleep = (/** @type {number} */ ticks) => new Promise((res) => ctx.later(ticks, () => res(undefined), "viewer wait"));
    const bag = (/** @type {any} */ player) => ctx.session(player).c;
    const log = (/** @type {string} */ m) => ctx.dbg(`viewer: ${m}`);
    /** The world settings now (captionCoords, captureLoad), or undefined when they can't be read. */
    const settingsNow = () => {
        try {
            return ctx.settings.get();
        } catch {
            return undefined;
        }
    };

    // ── flows: one per player (the darkroom shares the token) ──────────────────
    /** A new flow for the player; older ones stop at their next step. @param {any} player */
    function claim(player) {
        const c = bag(player);
        c.flow = (c.flow ?? 0) + 1;
        return c.flow;
    }
    /** @param {any} player @param {number} token */
    function alive(player, token) {
        return ctx.valid(player) && bag(player).flow === token;
    }
    /** @param {any} player @param {(token: number) => Promise<void>} fn */
    function start(player, fn) {
        stats.flows += 1;
        const token = claim(player);
        fn(token).catch((e) => ctx.error("viewer", e));
    }

    // ── tiers (spec §9) ──────────────────────────────────────────────────────────
    /** @param {any} player @returns {Tier} */
    function tierOf(player) {
        try {
            return effectiveTier(ctx.prefs.get(player, TIER_PREF));
        } catch {
            return effectiveTier(undefined);
        }
    }
    /** @param {any} player @returns {Tier} */
    function cycleTier(player) {
        const next = nextTier(tierOf(player));
        try {
            ctx.prefs.set(player, TIER_PREF, next);
        } catch (e) {
            ctx.error("viewer tier", e);
        }
        return next;
    }

    // ── rendering: the cache and the rate limit ───────────────────────────────────
    /** Wait out the player's render gap, then count a new render. @param {any} player */
    async function renderTurn(player) {
        const c = bag(player);
        const now = ctx.now();
        const last = c.lastRender;
        if (typeof last === "number" && now >= last && now - last < RENDER_GAP_TICKS) {
            stats.waits += 1;
            await sleep(RENDER_GAP_TICKS - (now - last));
        }
        c.lastRender = ctx.now();
        stats.renders += 1;
        stats.renderTicks.push({ player: String(player.name), tick: c.lastRender });
        if (stats.renderTicks.length > 40) stats.renderTicks.shift();
    }

    /**
     * Develop a frame row by row over ticks (NEG_SLICE_MS per tick — half while captureLoad is light — and at least
     * NEG_MIN_ROWS rows). Returns undefined when `still()` turns false between slices (the flow ended: the player left
     * or opened something else).
     * @param {Record<string, any>} header @param {ArrayLike<number>} words @param {string} process
     * @param {() => boolean} still
     * @returns {Promise<Uint16Array | undefined>}
     */
    async function developSliced(header, words, process, still) {
        const dctx = prepareDevelop(header, process);
        const out = new Uint16Array(dctx.w * dctx.h);
        let row = 0;
        for (;;) {
            const budget = settingsNow()?.captureLoad === "light" ? NEG_SLICE_MS / 2 : NEG_SLICE_MS;
            const t0 = ctx.clock();
            let n = 0;
            while (row < dctx.h && (n < NEG_MIN_ROWS || ctx.clock() - t0 < budget)) {
                row = developRows(dctx, words, out, row, row + 1);
                n += 1;
            }
            const dt = ctx.clock() - t0;
            stats.slices += 1;
            stats.sliceMs += dt;
            stats.sliceMsMax = Math.max(stats.sliceMsMax, dt);
            if (row >= dctx.h) return out;
            await sleep(1);
            if (!still()) return undefined;
        }
    }

    /**
     * A snapshot's picture (an item's or a frame record's): decoded once, cached.
     * @param {any} player @param {string} snapJson @param {string} pic
     * @returns {Promise<Picture>}
     */
    async function snapshotPicture(player, snapJson, pic) {
        const key = snapshotKey(snapJson, pic);
        const hit = cache.get(key);
        if (hit) {
            stats.hits += 1;
            return hit;
        }
        await renderTurn(player);
        const d = decodeSnapshot(snapJson, pic);
        /** @type {Picture} */
        let e;
        if (d.ok === true) {
            e = { process: d.snap.p, snap: d.snap, header: d.snap.h, w: d.snap.h.w, h: d.snap.h.h };
            if (d.format === "P2") e.codes = d.codes;
            else e.indices = d.indices;
        } else {
            const snap = parseObject(snapJson);
            // a picture's header (PICTURE_SIZES), not a raw frame's: a damaged 160×120 snapshot keeps its caption card
            const hd = snap ? decodePictureHeader(snap.h) : undefined;
            e = { process: typeof snap?.p === "string" ? snap.p : "color", snap, header: hd?.ok === true ? hd.header : undefined, damaged: true };
            log(`a damaged snapshot (${player.name}): ${d.reason}`);
        }
        cache.set(key, e);
        return e;
    }

    /**
     * A negative's picture: the header only (text tier), or the 'negative' development (fine / simple), cached.
     * @param {any} player @param {string} roll @param {number} i @param {boolean} needIndices
     * @param {() => boolean} [still] the flow is still alive (a development is abandoned otherwise)
     * @returns {Promise<Picture>}
     */
    async function negativePicture(player, roll, i, needIndices, still = () => true) {
        const key = negativeKey(roll, i);
        const blank = () => /** @type {Picture} */ ({ process: "negative", blank: true });
        const hit = cache.get(key);
        if (hit && (hit.codes || hit.damaged || !needIndices)) {
            stats.hits += 1;
            return hit;
        }
        if (!needIndices) {
            const raw = readFrame(ctx.store, roll, i);
            if (raw === undefined) return blank();
            const header = frameHeader(raw);
            if (!header) {
                log(`a damaged frame record ${roll}|${i}: no readable v1 header`);
                damaged.add(roll, i);
            }
            /** @type {Picture} */
            const e = header ? { process: "negative", header } : { process: "negative", damaged: true };
            cache.set(key, e);
            return e;
        }
        await renderTurn(player);
        const raw = readFrame(ctx.store, roll, i);
        if (raw === undefined) return blank();
        const rec = decodeStoreFrame(raw);
        if (rec.ok !== true) {
            log(`a damaged frame record ${roll}|${i}: ${rec.reason}`);
            damaged.add(roll, i);
            /** @type {Picture} */
            const bad = { process: "negative", damaged: true, header: frameHeader(raw) };
            cache.set(key, bad);
            return bad;
        }
        const codes = await developSliced(rec.header, rec.words, "negative", still);
        if (!codes) return { process: "negative", header: rec.header }; // abandoned: the caller's flow is gone
        /** @type {Picture} */
        const e = { process: "negative", header: rec.header, codes, w: rec.header.w, h: rec.header.h };
        cache.set(key, e);
        return e;
    }

    /**
     * The captures of a roll still in the work queue: how many, and the reserved frame indices of those whose job data
     * names one (data.i).
     * @param {string} roll
     * @returns {{ count: number, at: Set<number> }}
     */
    function pendingOf(roll) {
        const at = new Set();
        let count = 0;
        try {
            for (const j of ctx.queue?.jobs() ?? []) {
                if (j.kind !== "capture" || j.data?.roll !== roll) continue;
                count += 1;
                if (Number.isInteger(j.data.i) && j.data.i >= 0) at.add(j.data.i);
            }
        } catch (e) {
            ctx.error("viewer pending captures", e);
        }
        return { count, at };
    }

    // ── the pages ─────────────────────────────────────────────────────────────────
    /**
     * The exposed film of a negatives view, found again (the hinted slot first, then the 36 slots by roll).
     * @param {any} player @param {NegativeView} view
     * @returns {{ slot: number, film: any } | null}
     */
    function findFilm(player, view) {
        const isIt = (/** @type {any} */ s) => ctx.items.typeOf(s) === ITEM_EXPOSED && ctx.items.readFilm(s)?.roll === view.roll;
        const hinted = ctx.items.slot(player, view.slot);
        if (hinted && isIt(hinted)) return { slot: view.slot, film: ctx.items.readFilm(hinted) };
        const k = ctx.items.findIndex(player, ITEM_EXPOSED, (s) => ctx.items.readFilm(s)?.roll === view.roll);
        if (k < 0) return null;
        const film = ctx.items.readFilm(ctx.items.slot(player, k));
        return film ? { slot: k, film } : null;
    }

    /**
     * The camera of a camera-frames view, found again (the hinted slot first, then the 36 slots by id and roll).
     * @param {any} player @param {CameraView} view
     * @returns {{ slot: number, cam: any } | null}
     */
    function findCamera(player, view) {
        const isIt = (/** @type {any} */ s) => {
            if (ctx.items.typeOf(s) !== ITEM_CAMERA) return false;
            const c = ctx.items.readCam(s);
            return !!c && c.id === view.camId && !!c.film && c.film.roll === view.roll;
        };
        const hinted = ctx.items.slot(player, view.slot);
        if (hinted && isIt(hinted)) return { slot: view.slot, cam: ctx.items.readCam(hinted) };
        const k = ctx.items.findIndex(player, ITEM_CAMERA, (s) => isIt(s));
        if (k < 0) return null;
        const cam = ctx.items.readCam(ctx.items.slot(player, k));
        return cam && cam.film ? { slot: k, cam } : null;
    }

    /**
     * The pages of a camera's film: its shot frames and a pending capture's reserved index beyond them.
     * @param {any} film CamFilm
     * @returns {{ pages: number[], pending: { count: number, at: Set<number> } }}
     */
    function cameraPages(film) {
        const pending = pendingOf(film.roll);
        const shot = [];
        for (let i = 0; i < film.n; i++) shot.push(i);
        for (const i of pending.at) if (i < film.cap) shot.push(i);
        return { pages: filmPages(shot, devList(film.dev, film.cap)), pending };
    }

    /**
     * @param {any} player @param {View} view @param {"main" | "details"} page
     * @param {() => boolean} still the flow is still alive
     * @returns {Promise<(Page & { count?: number }) | null>} null: nothing to show (the film left the inventory)
     */
    async function build(player, view, page, still) {
        const tier = tierOf(player);
        const settings = settingsNow();
        if (view.kind === "negative" || view.kind === "camera") {
            /** @type {{ pages: number[], dev: Set<number>, cap: number, m: string, pending: { count: number, at: Set<number> } | null }} */
            let f;
            if (view.kind === "negative") {
                const found = findFilm(player, view);
                if (!found) return null;
                view.slot = found.slot;
                const dev = devList(found.film.dev, found.film.cap);
                f = { pages: filmPages(found.film.fr, dev), dev: new Set(dev), cap: found.film.cap, m: found.film.m, pending: null };
            } else {
                const found = findCamera(player, view);
                if (!found) return null;
                view.slot = found.slot;
                const film = found.cam.film;
                const { pages, pending } = cameraPages(film);
                f = { pages, dev: new Set(devList(film.dev, film.cap)), cap: film.cap, m: film.m, pending };
            }
            const count = f.pages.length;
            if (!count) return emptyFilmPage(!!view.table);
            view.index = ((view.index % count) + count) % count;
            const i = f.pages[view.index];
            const code = frameCode(f.m, i);
            /** @type {Picture} */
            let pic;
            if (f.dev.has(i)) pic = { process: "negative", developed: true };
            else if (hasFrame(ctx.store, view.roll, i)) pic = await negativePicture(player, view.roll, i, page === "main" && tier !== "text", still);
            else if (f.pending && (f.pending.at.has(i) || (f.pending.count > 0 && f.pending.at.size === 0))) pic = { process: "negative", exposing: true };
            else pic = { process: "negative", blank: true };
            const caption = pic.blank ? blankCaption(i, f.cap) : negativeCaption(i, f.cap, code, pic.header);
            const showDetails = page === "details" && !pic.blank && !pic.damaged && !pic.developed && !pic.exposing && !!pic.header;
            const p = showDetails ? detailsPage({ caption, pic, settings })
                : mainPage({ kind: view.kind, tier, caption, pic, settings, count, table: !!view.table });
            return { ...p, count };
        }
        const pic = await snapshotPicture(player, view.snapJson, view.pic);
        const caption = snapshotCaption(view.name);
        if (page === "details" && !pic.damaged && pic.header) return detailsPage({ caption, pic, settings, name: view.name });
        return mainPage({ kind: view.kind, tier, caption, pic, settings, canTake: view.canTake === true, name: view.name });
    }

    /**
     * A button: the next page, or null when the flow ends here.
     * @param {any} player @param {View} view @param {ButtonId} id @param {number} count
     * @returns {"main" | "details" | null}
     */
    function act(player, view, id, count) {
        switch (id) {
            case "next":
            case "prev":
                if ((view.kind === "negative" || view.kind === "camera") && count > 0) view.index = (view.index + (id === "next" ? 1 : count - 1)) % count;
                return "main";
            case "details":
                return "details";
            case "back":
            case "again": // a frame still being exposed: the same page from fresh reads (its negative once stored)
                return "main";
            case "picture":
                cycleTier(player);
                return "main";
            case "take":
                if ((view.kind === "snapshot" || view.kind === "frame") && view.key) ENGINE.frames.take(player, view.key, view.ident);
                return null;
            case "table":
                if (view.kind === "negative" || view.kind === "camera") view.table?.();
                return null;
        }
        return null;
    }

    /** @param {any} player @param {number} token @param {View} view */
    async function loop(player, token, view) {
        /** @type {"main" | "details"} */
        let page = "main";
        for (let n = 0; n < MAX_PAGES; n++) {
            if (!alive(player, token)) return;
            const built = await build(player, view, page, () => alive(player, token));
            if (!built || !alive(player, token)) return;
            const form = ui.actionForm(built.title, built.body, built.buttons.map((b) => ({ text: b.text })));
            const r = await ui.show(form, player, log);
            if (!alive(player, token) || !r || r.canceled || typeof r.selection !== "number") return;
            const b = built.buttons[r.selection];
            if (!b) return;
            ctx.sound(player, SOUND_PAGE);
            const next = act(player, view, b.id, built.count ?? 0);
            if (!next) return;
            page = next;
        }
    }

    // ── the entry points (ENGINE.viewer.*) ───────────────────────────────────────
    /** @param {any} player @param {PressInfo | undefined} press */
    function pressedSlot(player, press) {
        const slot = press && Number.isInteger(press.slot) && press.slot >= 0 ? press.slot : ctx.items.selected(player);
        return { index: slot, slot: ctx.items.slot(player, slot) };
    }

    /**
     * The negatives of a film the player carries (spec §7): from the darkroom's [View negatives] too.
     * @param {any} player
     * @param {{ roll: string, slot: number, index?: number, table?: () => void }} o table: [Darkroom Table] goes back to D1
     */
    function openNegativesOf(player, o) {
        try {
            touchRoll(ctx.store, o.roll, player.id, ctx.now(), player.name);
        } catch (e) {
            ctx.error("viewer touchRoll", e);
        }
        /** @type {NegativeView} */
        const view = { kind: "negative", roll: o.roll, slot: o.slot, index: o.index ?? 0, table: o.table };
        start(player, (token) => loop(player, token, view));
    }

    /** A press with an exposed film (ENGINE.viewer.openNegatives). @param {any} player @param {PressInfo} press */
    function openNegatives(player, press) {
        const { index, slot } = pressedSlot(player, press);
        if (ctx.items.typeOf(slot) !== ITEM_EXPOSED) return;
        const film = ctx.items.readFilm(slot);
        if (!film) {
            log(`unreadable exposed film data (${player.name}, slot ${index})`);
            return;
        }
        openNegativesOf(player, { roll: film.roll, slot: index });
    }

    /**
     * The frames of the film in a camera the player carries (the darkroom's [View negatives] for a camera's film).
     * @param {any} player
     * @param {{ camId: string, roll: string, slot: number, index?: number, table?: () => void }} o table: [Darkroom Table]
     */
    function openCameraFramesOf(player, o) {
        try {
            touchRoll(ctx.store, o.roll, player.id, ctx.now(), player.name);
        } catch (e) {
            ctx.error("viewer touchRoll", e);
        }
        /** @type {CameraView} */
        const view = { kind: "camera", camId: o.camId, roll: o.roll, slot: o.slot, index: o.index ?? 0, table: o.table };
        start(player, (token) => loop(player, token, view));
    }

    /**
     * The camera menu's [View frames] (ENGINE.viewer.openCameraFrames): the frames of the film in the held camera so
     * far. false — nothing opened — when the selected slot holds no camera with a loaded film that has a frame to show
     * (shot, developed, or reserved by a pending capture) or the camera has no id yet.
     * @param {any} player
     * @returns {boolean}
     */
    function openCameraFrames(player) {
        const index = ctx.items.selected(player);
        const slot = ctx.items.slot(player, index);
        if (ctx.items.typeOf(slot) !== ITEM_CAMERA) return false;
        const cam = ctx.items.readCam(slot);
        if (!cam || !cam.id || !cam.film) return false;
        if (!cameraPages(cam.film).pages.length) return false;
        openCameraFramesOf(player, { camId: cam.id, roll: cam.film.roll, slot: index });
        return true;
    }

    /** A press with a snapshot (ENGINE.viewer.openSnapshot). @param {any} player @param {PressInfo} press */
    function openSnapshot(player, press) {
        const { slot } = pressedSlot(player, press);
        const typeId = ctx.items.typeOf(slot);
        if (!typeId || !SNAPSHOT_TYPES.includes(typeId)) return;
        const { snap, pic } = ctx.items.readSnapshot(slot);
        /** @type {string | undefined} */
        let name;
        try {
            name = typeof slot.nameTag === "string" && slot.nameTag ? slot.nameTag : undefined;
        } catch { /* no name */ }
        /** @type {SnapshotView} */
        const view = { kind: "snapshot", snapJson: typeof snap === "string" ? snap : "", pic: typeof pic === "string" ? pic : "", name };
        start(player, (token) => loop(player, token, view));
    }

    /** A full Photo Frame tapped (area D → ENGINE.viewer.openFrame). @param {any} player @param {FrameView} view */
    function openFrame(player, view) {
        const rec = /** @type {Record<string, any> | undefined} */ (view?.record);
        let snapJson = "";
        try {
            snapJson = rec && rec.snap ? JSON.stringify(rec.snap) : "";
        } catch { /* unreadable */ }
        /** @type {SnapshotView} */
        const v = {
            kind: "frame", snapJson, pic: typeof rec?.pic === "string" ? rec.pic : "", name: typeof rec?.name === "string" && rec.name ? rec.name : undefined,
            key: view?.key, canTake: view?.canTake === true, ident: identityOf(rec?.snap),
        };
        start(player, (token) => loop(player, token, v));
    }

    return {
        openNegatives, openSnapshot, openFrame, openNegativesOf, openCameraFrames, openCameraFramesOf, tierOf, cycleTier,
        /** Claim the player's flow (the darkroom starts its own forms with it). */
        claim, alive,
        /** Diagnostics for the E2E: renders, cache hits, waits for the gap, development slices. */
        stats: () => ({ ...stats, renderTicks: stats.renderTicks.slice(), cached: cache.size }),
        /** E2E / tests: forget every cached picture. */
        clearCache: () => cache.clear(),
    };
}
