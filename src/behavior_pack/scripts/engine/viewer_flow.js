// Film Camera — engine/viewer_flow.js: area C, the photo viewers at work (spec §7 Negatives, §9; docs/engine-plan.md
// §11 C). No @minecraft/server import: the world comes through ctx, the forms through an injected ui
// (scripts/forms.js in the game; fakes in tests/unit/engine_viewer.test.mjs).
//
// Four viewers share one loop: build the page (viewer_pages.js) → show it → act on the button → build the next.
//  * negatives: the exposed film is found again by its roll on every page (the hinted slot first, then the 36
//    slots); the pages are its frames still to develop and those developed in the camera (FilmData.dev: 'Developed',
//    viewer_pages.js filmPages); a frame whose store record is missing is blank; each page develops the frame with the
//    'negative' process, and only for the fine tier (the text tier reads the header alone): a film of 0.3 (F1) through
//    core/photo/draw.js at NEGATIVE_SIZE, an older raw frame (W1, R1) at its own size row by row (core/develop.js, as
//    0.2 did). A record that does not decode, or a film text that does not open (a corrupt one, or a newer version's),
//    shows 'This frame is damaged', is cached as such (no second decode) and goes into the damage log shared with the
//    darkroom (which then never plans or charges it). Opening the negatives is our own access to the roll: a sighting
//    (core touchRoll: hold = the viewer).
//  * camera frames (v0.2, ENGINE.viewer.openCameraFrames: the camera menu's [View frames]; the darkroom's [View
//    negatives] for a camera's film): the held camera found again by its id and roll on every page; the pages are its
//    shot frames 0 … n − 1 (and a pending capture's reserved index beyond n, when its job says data.i): developed ones
//    'Developed' (CamFilm.dev), stored ones their negative, and one without a record 'Being exposed…' while a capture
//    of the roll is in the work queue (its data.i when the job has one; any capture of the roll otherwise), else blank.
//    A 'Being exposed…' page has [Look again]: the page is built anew from the store and the queue as they are then.
//  * snapshots: the item's filmcam:snap + filmcam:pic, decoded by its format (codec.decodeSnapshot: P2 true colour, or
//    v0.1's P1; never throws; damaged → the text tier with 'This snapshot is damaged'). A P3 picture is only looked over
//    by the codec and opened in steps in the lane (core/photo/picture_text.js), in the text tier not at all: one whose
//    text does not open is damaged too, and keeps its caption card — the item and the frame's record are never touched.
//  * a Photo Frame (area D's FrameView): the record read in the tap's tick; [Take the snapshot] first when the player
//    may take it → ENGINE.frames.take(player, key, the identity this viewer showed) — D commits and answers.
// The viewers' lane (createLane): everything longer than a few ms — a negative's development (about 1 s at 160×120), a
// P3 picture's opening (35–60 ms), their glyph bodies — is a generator taken step by step in one list for all players:
// first in, first out, one job at a time, LANE_MS of script a tick (20 while the work queue is idle, 10 while it runs, 5
// while the world setting captureLoad is light). A job is dropped as soon as nobody waits for it any more: the player
// left, or opened something else. Who waits longer than LANE_LINE_TICKS reads 'Preparing the negative… 40%' on the
// actionbar. While a negative is open the next one is prepared ahead: one a player, only while the work queue is
// idle, and it gives way at once to anybody who waits. At most one development's tables exist here at a time.
// The render cache (spec §9): the pictures' glyph bodies and headers, keyed by the data itself (viewer_pages.js
// snapshotKey / negativeKey), LRU, at most CACHE_SIZE entries and CACHE_PIXELS pixels; the codes a body was built from
// are let go. At most one new render per RENDER_GAP_TICKS per player: a faster [Next] waits out the gap before its page
// is made (not for a picture that is there already, or that the lane has begun).
// One flow per player: a newer viewer (or the darkroom, which shares the token) ends the older one at its next step.
// Every button pressed ([Next] [Previous] [Details] [Take the snapshot] [Picture: …] [Back] [Look again] [Darkroom Table]) plays the
// page-turn sound for that player only (spec §13, like the handbook's buttons; player.playSound, F27).
// Every flow runs in its own promise with an error net: a throw is ctx.error("viewer …"), never an unhandled
// rejection, and never another player's problem.

import { ENGINE } from "./registry.js";
import { decodeSnapshot, decodeStoreFrame, decodeHeader, decodePictureHeader, pictureFormat, SNAPSHOT_IDS } from "../core/codec.js";
import { prepareDevelop, developRows } from "../core/develop.js";
import { developSteps } from "../core/photo/draw.js";
import { openPictureSteps } from "../core/photo/picture_text.js";
import { tcRows, pictureText as bodyOf } from "../core/glyphs.js";
import { hasFrame, readFrame, touchRoll } from "../core/film_store.js";
import { frameCode } from "../core/darkroom.js";
import { identityOf } from "../core/frames.js";
import { ITEM_CAMERA, ITEM_EXPOSED, devList } from "../core/item_data.js";
import { createDamageLog } from "./darkroom_job.js";
import { tr } from "../text.js";
import {
    TIER_PREF, RENDER_GAP_TICKS, CACHE_SIZE, CACHE_PIXELS, KEYS, effectiveTier, nextTier, snapshotCaption, negativeCaption, blankCaption,
    mainPage, detailsPage, emptyFilmPage, snapshotKey, negativeKey, createLru, filmPages, textOnly, pixelsOf,
} from "./viewer_pages.js";

/**
 * A new film's negative is drawn at this size (docs/v0.3-PLAN.md, section 5: beside a 240×180 one the difference is small
 * on the screen, and it takes half the time). Any size of core/glyphs.js PICTURE_SCALES at 4:3 will do.
 */
export const NEGATIVE_SIZE = Object.freeze(/** @type {[number, number]} */ ([160, 120]));
/** The lane's script time a tick, in ms: while the work queue is idle, while it has jobs, and at captureLoad light. */
export const LANE_MS = Object.freeze({ idle: 20, busy: 10, light: 5 });
/** A player who has waited longer than this many ticks reads how far their picture is on the actionbar. */
export const LANE_LINE_TICKS = 10;
/** Rows of a glyph body built in one step. */
export const BODY_ROWS = 20;
/**
 * The steps a job takes, for its percentage: a new film's negative at 160×120 with its body (1,171–1,744 over the 25 films
 * of the unit tests' fixture) and the opening of a 240×180 picture (99–102). A longer job stands at 99 % until it is done.
 */
export const NEGATIVE_STEPS = 1745, OPENING_STEPS = 105;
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
 * @typedef {{ renders: number, ahead: number, hits: number, waits: number, slices: number, sliceMs: number, sliceMsMax: number, dropped: number, flows: number, renderTicks: { player: string, tick: number }[] }} ViewerStats
 *   renders: the render turns taken (a picture a page needed and nobody had begun); ahead: the negatives whose
 *   preparation ahead began;
 *   slices, sliceMs, sliceMsMax: the lane's ticks, their script time in ms and the longest one; dropped: jobs of the
 *   lane given up because nobody waited any more
 */
/**
 * @template T
 * @typedef {Object} LaneWork  what the lane is asked for
 * @property {string} key two requests for one key share one job
 * @property {number} steps about how many steps it takes (the percentage)
 * @property {() => Generator<number | undefined, T>} run the work; a number it yields corrects `steps`
 * @property {string} line the actionbar line's lang key (one %s: 'N%')
 */
/**
 * @template T
 * @typedef {{ player: any, still: () => boolean, since: number, shown: boolean, resolve: (v: T | undefined) => void, reject: (e: unknown) => void }} LaneWait
 */
/**
 * @template T
 * @typedef {LaneWork<T> & { going: Generator<number | undefined, T> | null, done: number, waits: LaneWait<T>[], ahead: { player: any, still: () => boolean }[] }} LaneJob
 *   ahead: the players it is prepared ahead for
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
 * @property {{ progress(player: any, content: any, ttl?: number): void }} actionbar the progress line; null clears it
 * @property {{ jobs(): { kind: string, playerId?: string, data?: any }[] }} [queue] the work queue (pending captures:
 *   'Being exposed…'; the lane's budget)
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

/**
 * A glyph body in steps of BODY_ROWS rows (a 240×180 one is 43,200 characters).
 * @param {Uint16Array} codes @param {number} w @param {number} h
 * @returns {Generator<undefined, string>}
 */
export function* bodySteps(codes, w, h) {
    /** @type {string[]} */
    const rows = [];
    for (let y = 0; y < h; y += BODY_ROWS) {
        const n = Math.min(BODY_ROWS, h - y);
        rows.push(...tcRows(codes.subarray(y * w, (y + n) * w), w, n));
        yield;
    }
    return bodyOf(rows);
}

/**
 * An older raw frame's negative (W1, R1) at its own size, a row a step: what 0.2 drew, pixel for pixel.
 * @param {Record<string, any>} header @param {ArrayLike<number>} words
 * @returns {Generator<number | undefined, { codes: Uint16Array, w: number, h: number }>}
 */
export function* oldNegativeSteps(header, words) {
    const d = prepareDevelop(header, "negative"), codes = new Uint16Array(d.w * d.h);
    yield d.h + Math.ceil(d.h / BODY_ROWS) + 2;
    for (let y = 0; y < d.h; y++) {
        developRows(d, words, codes, y, y + 1);
        yield;
    }
    return { codes, w: d.w, h: d.h };
}

/**
 * The viewers' lane: long work for the pages in steps, one job at a time for all players (the header above).
 * @template T
 * @param {ViewerCtx} ctx
 * @param {ViewerStats} stats
 */
export function createLane(ctx, stats) {
    /** Every job, in the order they were asked for; those somebody waits for go before those prepared ahead. @type {LaneJob<T>[]} */
    let jobs = [];
    /** The only job that holds a generator. @type {LaneJob<T> | null} */
    let begun = null;
    let timer = false, lastTick = -1;

    const queueJobs = () => {
        try {
            return ctx.queue?.jobs() ?? [];
        } catch (e) {
            ctx.error("viewer lane: the queue", e);
            return [];
        }
    };
    const light = () => {
        try {
            return ctx.settings.get()?.captureLoad === "light";
        } catch {
            return false;
        }
    };
    /** Its tables go before the next job's are made; begun again, it starts anew. */
    function putAway() {
        const g = begun?.going;
        if (begun) {
            begun.going = null;
            begun.done = 0;
        }
        begun = null;
        try {
            g?.return(/** @type {any} */ (undefined));
        } catch (e) {
            ctx.error("viewer lane: a job's end", e);
        }
    }
    /**
     * A wait's actionbar line: its percentage, or null when the wait is over. A development of the player's own at the
     * table has the line then: it posts every tick, and two lines taking turns could not be read.
     * @param {LaneWait<T>} w @param {any} content
     */
    function line(w, content) {
        if (content === null && !w.shown) return;
        if (!ctx.valid(w.player) || queueJobs().some((j) => j.kind === "develop" && j.playerId === w.player.id)) return;
        w.shown = content !== null;
        try {
            ctx.actionbar.progress(w.player, content);
        } catch (e) {
            ctx.error("viewer lane: the line", e);
        }
    }
    /** @param {LaneJob<T>} job @param {(w: LaneWait<T>) => void} tell */
    function over(job, tell) {
        jobs = jobs.filter((j) => j !== job);
        if (begun === job) putAway();
        for (const w of job.waits) {
            line(w, null);
            tell(w);
        }
    }
    /** Who waits no longer goes, and with the last one the job. */
    function sweep() {
        for (const job of jobs.slice()) {
            const gone = job.waits.filter((w) => !w.still());
            job.waits = job.waits.filter((w) => !gone.includes(w));
            for (const w of gone) {
                line(w, null);
                w.resolve(undefined);
            }
            job.ahead = job.ahead.filter((w) => w.still());
            if (job.waits.length || job.ahead.length) continue;
            stats.dropped += 1;
            over(job, () => {});
        }
    }
    /** @param {boolean} idle the work queue is */
    const head = (idle) => jobs.find((j) => j.waits.length) ?? (idle ? jobs[0] : undefined);
    /** @param {LaneJob<T>} job */
    function step(job) {
        if (begun !== job) putAway();
        begun = job;
        try {
            if (!job.going) {
                job.going = job.run();
                if (!job.waits.length) stats.ahead += 1;
            }
            const r = job.going.next();
            job.done += 1;
            if (r.done) over(job, (w) => w.resolve(r.value));
            else if (typeof r.value === "number") job.steps = r.value;
        } catch (e) {
            if (!job.waits.length) ctx.error("viewer lane", e);
            over(job, (w) => w.reject(e));
        }
    }
    function tick() {
        timer = false;
        lastTick = ctx.now();
        try {
            sweep();
            const idle = !queueJobs().length, room = light() ? LANE_MS.light : idle ? LANE_MS.idle : LANE_MS.busy;
            const t0 = ctx.clock();
            let spent = 0, job = head(idle);
            if (job) stats.slices += 1;
            while (job && spent < room) {
                step(job);
                spent = ctx.clock() - t0;
                job = head(idle);
            }
            stats.sliceMs += spent;
            stats.sliceMsMax = Math.max(stats.sliceMsMax, spent);
            for (const j of jobs) for (const w of j.waits) {
                if (lastTick - w.since > LANE_LINE_TICKS) line(w, tr(j.line, `${Math.min(99, Math.floor((100 * j.done) / j.steps))}%`));
            }
        } finally {
            schedule();
        }
    }
    function schedule() {
        if (timer || !jobs.length) return;
        timer = true;
        ctx.later(1, tick, "viewer lane");
    }
    /** @param {LaneWork<T>} work @returns {LaneJob<T>} */
    const jobFor = (work) => jobs.find((j) => j.key === work.key) ?? { ...work, going: null, done: 0, waits: [], ahead: [] };

    return {
        /** Whether this work is under way (not only asked for). @param {string} key */
        begun: (key) => begun?.key === key,
        /**
         * The work's result, or undefined when still() turned false first (looked at every tick).
         * @param {LaneWork<T>} work @param {any} player @param {() => boolean} still @param {number} since the tick the player began to wait
         * @returns {Promise<T | undefined>}
         */
        wait(work, player, still, since) {
            return new Promise((resolve, reject) => {
                const job = jobFor(work);
                // one prepared ahead joins at the end: it never takes the turn of a job somebody already waits for
                if (!job.waits.length) jobs = [...jobs.filter((j) => j !== job), job];
                job.waits.push({ player, still, since, shown: false, resolve, reject });
                if (timer || lastTick === ctx.now()) schedule();
                else tick();
            });
        },
        /**
         * Do the work while nobody waits and the work queue is idle; a player has one such job.
         * @param {LaneWork<T>} work @param {any} player @param {() => boolean} still
         */
        ahead(work, player, still) {
            for (const j of jobs) j.ahead = j.ahead.filter((w) => w.player !== player);
            const job = jobFor(work);
            if (!jobs.includes(job)) jobs.push(job);
            job.ahead.push({ player, still });
            schedule();
        },
        /** Forget what is prepared ahead (E2E, tests). */
        clearAhead() {
            for (const j of jobs) j.ahead = [];
            sweep();
        },
        get size() {
            return jobs.length;
        },
    };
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
 * @param {{ cacheSize?: number, cachePixels?: number, damaged?: import("./darkroom_job.js").DamageLog,
 *   photo?: { developSteps: typeof developSteps, openPictureSteps: typeof openPictureSteps } }} [o] damaged: the damage
 *   log shared with the darkroom (else a private one); photo: core/photo's two functions (the unit tests' fakes)
 */
export function createViewer(ctx, ui, o = {}) {
    /** @type {ReturnType<typeof createLru<Picture>>} */
    const cache = createLru(o.cacheSize ?? CACHE_SIZE, o.cachePixels ?? CACHE_PIXELS, pixelsOf);
    const photo = o.photo ?? { developSteps, openPictureSteps };
    const damaged = o.damaged ?? createDamageLog();
    /** @type {ViewerStats} */
    const stats = { renders: 0, ahead: 0, hits: 0, waits: 0, slices: 0, sliceMs: 0, sliceMsMax: 0, dropped: 0, flows: 0, renderTicks: [] };
    /** @type {ReturnType<typeof createLane<Picture>>} */
    const lane = createLane(ctx, stats);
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
    /**
     * Wait out the player's render gap, then count a new render — or neither, when the picture is there already or the
     * lane has begun it (prepared ahead, or for another player): the gap is for new work only.
     * @param {any} player @param {string} key @param {boolean} draw
     */
    async function renderTurn(player, key, draw) {
        const c = bag(player);
        for (let waited = false; ; waited = true) {
            if (lane.begun(key) || enough(cache.get(key), draw)) return;
            const past = ctx.now() - (c.lastRender ?? -Infinity);
            if (past < 0 || past >= RENDER_GAP_TICKS) break;
            if (!waited) stats.waits += 1;
            await sleep(1);
        }
        c.lastRender = ctx.now();
        stats.renders += 1;
        stats.renderTicks.push({ player: String(player.name), tick: c.lastRender });
        if (stats.renderTicks.length > 40) stats.renderTicks.shift();
    }

    /** Whether a cached entry is enough for the page: its glyph text when the page draws it. @param {Picture | undefined} e @param {boolean} draw */
    const enough = (e, draw) => !!e && (!draw || !!e.damaged || e.texts?.fine !== undefined);
    /** @param {string} key @param {boolean} draw @returns {Picture | undefined} */
    function cached(key, draw) {
        const hit = cache.get(key);
        if (!enough(hit, draw)) return undefined;
        stats.hits += 1;
        return hit;
    }

    /**
     * A P3 picture opened (the lane's work); a text no writer wrote is a damaged snapshot, its caption kept.
     * @param {string} key @param {Picture} e the snapshot's header and caption @param {string} pic @param {string} who
     * @returns {Generator<number | undefined, Picture>}
     */
    function* snapshotSteps(key, e, pic, who) {
        /** @type {Picture} */
        let out;
        try {
            const p = yield* photo.openPictureSteps(pic);
            if (p) out = { ...e, w: p.w, h: p.h, texts: { fine: yield* bodySteps(p.codes, p.w, p.h) } };
            else {
                out = { ...e, damaged: true };
                log(`a damaged snapshot (${who}): its P3 text does not open`);
            }
        } catch (err) {
            ctx.error("viewer: a snapshot's picture", err);
            return { ...e, damaged: true }; // not kept: the next look tries again
        }
        cache.set(key, out);
        return out;
    }

    /**
     * A snapshot's picture (an item's or a frame record's): decoded or opened once, cached.
     * @param {any} player @param {string} snapJson @param {string} pic @param {boolean} draw the page draws it (else a P3 is not opened)
     * @param {() => boolean} still the flow is still alive (an opening is given up otherwise)
     * @returns {Promise<Picture>}
     */
    async function snapshotPicture(player, snapJson, pic, draw, still) {
        const key = snapshotKey(snapJson, pic), since = ctx.now();
        if (draw || pictureFormat(pic) !== "P3") await renderTurn(player, key, draw);
        const hit = cached(key, draw);
        if (hit) return hit;
        const d = decodeSnapshot(snapJson, pic);
        /** @type {Picture} */
        let e;
        if (d.ok === true) {
            e = { process: d.snap.p, snap: d.snap, header: d.snap.h };
            if (d.format === "P3") {
                const work = { key, steps: OPENING_STEPS, line: KEYS.opening, run: () => snapshotSteps(key, e, d.pic, String(player.name)) };
                if (draw) return (await lane.wait(work, player, still, since)) ?? e; // given up: the caller's flow is gone
            } else if (draw) {
                e.w = d.snap.h.w;
                e.h = d.snap.h.h;
                if (d.format === "P2") e.codes = d.codes;
                else e.indices = d.indices;
                textOnly(e);
            }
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

    const blank = () => /** @type {Picture} */ ({ process: "negative", blank: true });
    /** A frame this version cannot read: said, noted for the darkroom, kept in the store. @param {string} roll @param {number} i @param {string} raw @param {string} why @returns {Picture} */
    function damagedFrame(roll, i, raw, why) {
        log(`a damaged frame record ${roll}|${i}: ${why}`);
        damaged.add(roll, i);
        /** @type {Picture} */
        const bad = { process: "negative", damaged: true, header: frameHeader(raw) };
        cache.set(negativeKey(roll, i), bad);
        return bad;
    }

    /**
     * A frame's negative (the lane's work): the record read, developed, its body built.
     * @param {string} roll @param {number} i
     * @returns {Generator<number | undefined, Picture>}
     */
    function* negativeSteps(roll, i) {
        const raw = readFrame(ctx.store, roll, i);
        if (raw === undefined) return blank();
        const rec = decodeStoreFrame(raw);
        yield;
        if (rec.ok !== true) return damagedFrame(roll, i, raw, rec.reason);
        /** @type {Picture} */
        let out;
        try {
            const p = "film" in rec ? yield* photo.developSteps(rec.film, rec.header, "negative", NEGATIVE_SIZE) : yield* oldNegativeSteps(rec.header, rec.words);
            if (!p) return damagedFrame(roll, i, raw, "its film text does not open");
            out = { process: "negative", header: rec.header, w: p.w, h: p.h, texts: { fine: yield* bodySteps(p.codes, p.w, p.h) } };
        } catch (e) {
            ctx.error("viewer: a negative", e);
            return { process: "negative", damaged: true, header: rec.header }; // our own fault, not the record's: not noted, not kept
        }
        cache.set(negativeKey(roll, i), out);
        return out;
    }
    /** @param {string} roll @param {number} i @returns {LaneWork<Picture>} */
    const negativeWork = (roll, i) => ({ key: negativeKey(roll, i), steps: NEGATIVE_STEPS, line: KEYS.preparing, run: () => negativeSteps(roll, i) });

    /**
     * A negative's picture: the header only (text tier, Details), or the 'negative' development (fine), cached.
     * @param {any} player @param {string} roll @param {number} i @param {boolean} draw
     * @param {() => boolean} still the flow is still alive (a development is given up otherwise)
     * @returns {Promise<Picture>}
     */
    async function negativePicture(player, roll, i, draw, still) {
        const key = negativeKey(roll, i), since = ctx.now();
        if (draw) await renderTurn(player, key, draw);
        const hit = cached(key, draw);
        if (hit) return hit;
        if (!draw) {
            const raw = readFrame(ctx.store, roll, i);
            if (raw === undefined) return blank();
            const header = frameHeader(raw);
            if (!header) return damagedFrame(roll, i, raw, "no readable v1 header");
            /** @type {Picture} */
            const e = { process: "negative", header };
            cache.set(key, e);
            return e;
        }
        return (await lane.wait(negativeWork(roll, i), player, still, since)) ?? { process: "negative" }; // given up: the caller's flow is gone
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
     * @returns {Promise<(Page & { count?: number, ahead?: number }) | null>} null: nothing to show (the film left the
     *   inventory); ahead: the frame [Next] would show, when this page draws a negative and that one is not in the cache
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
            const next = f.pages[(view.index + 1) % count];
            const ahead = page === "main" && tier !== "text" && next !== i && !f.dev.has(next) && hasFrame(ctx.store, view.roll, next) &&
                !enough(cache.get(negativeKey(view.roll, next)), true) ? next : undefined;
            const showDetails = page === "details" && !pic.blank && !pic.damaged && !pic.developed && !pic.exposing && !!pic.header;
            const p = showDetails ? detailsPage({ caption, pic, settings })
                : mainPage({ kind: view.kind, tier, caption, pic, settings, count, table: !!view.table });
            return { ...p, count, ahead };
        }
        const pic = await snapshotPicture(player, view.snapJson, view.pic, page === "main" && tier !== "text", still);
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
        let open = true;
        const still = () => open && alive(player, token);
        try {
            for (let n = 0; n < MAX_PAGES; n++) {
                if (!still()) return;
                const built = await build(player, view, page, still);
                if (!built || !still()) return;
                const form = ui.actionForm(built.title, built.body, built.buttons.map((b) => ({ text: b.text })));
                const answer = ui.show(form, player, log);
                if (built.ahead !== undefined && (view.kind === "negative" || view.kind === "camera")) lane.ahead(negativeWork(view.roll, built.ahead), player, () => still() && tierOf(player) !== "text");
                const r = await answer;
                if (!still() || !r || r.canceled || typeof r.selection !== "number") return;
                const b = built.buttons[r.selection];
                if (!b) return;
                ctx.sound(player, SOUND_PAGE);
                const next = act(player, view, b.id, built.count ?? 0);
                if (!next) return;
                page = next;
            }
        } finally {
            open = false; // the player closed the view: what was prepared ahead for it is dropped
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
        /** Diagnostics for the E2E: renders, cache hits, waits for the gap, the lane's slices; the cache; lane: jobs in it. */
        stats: () => ({ ...stats, renderTicks: stats.renderTicks.slice(), cached: cache.size, cachedPixels: cache.weight, lane: lane.size }),
        /** E2E / tests: forget every cached picture and what is being prepared ahead. */
        clearCache: () => {
            lane.clearAhead();
            cache.clear();
        },
    };
}
