// Film Camera — engine/darkroom_flow.js: area C, the Darkroom Table's forms (spec §8, §11 rights; docs/engine-plan.md
// §11 C). No @minecraft/server import: the world comes through ctx, the forms through an injected ui, item names
// through deps.nameOf (tests/unit/engine_darkroom.test.mjs drives it with fakes).
//
// A press on the table (any item, or none: the press router, F28) → open():
//   Spectator: nothing. A held camera with a loaded film (v0.2, owner 2026-12-13): that film, developed where it is —
//   page D1 for its shot frames not developed yet — those with a store record and those still being exposed (their
//   capture jobs run before any develop job of the work queue); the camera keeps the film and its next frame
//   number, the developed frames are marked on it (CamFilm.dev, darkroom_job.js). When it has nothing to develop now
//   (every frame developed or lost) the table goes on as without a camera, and with no Exposed Film either says
//   'Nothing to develop yet' on the actionbar. Otherwise the film: the held exposed film, else the only one
//   in the inventory, else a chooser (core/darkroom.js chooseFilm); no film → the handbook's darkroom chapter
//   (ENGINE.book.openChapter, the help page with the costs). Opening is our own access to the roll (a sighting:
//   touchRoll).
//   Page D1 (darkroom_pages.js) from the film's fr and m and the store index alone — every page is planned again from
//   fresh reads (core planDarkroom), so it never shows a stale plan:
//     [Develop snapshots: N] / [Develop in Full color] / [Develop in Black & White] (the one-tap fallbacks when 'As
//        shot' is unaffordable) → the quick re-validation (core pressDevelop: the page
//        rebuilt now must offer the same job) → a "develop" job in the shared work queue (darkroom_job.js), the
//        player's name and id and the world day go into the snapshots (snap.dev). v0.2, the instant shutter: the job
//        is accepted beside the player's own captures still exposing (perKind DEVELOP_PER_PLAYER: one development per
//        player, captures not counted — 'Camera busy' at the table was wrong for a child who shot and ran to it: the
//        camera is not what they are using, and the 10-tick relock after each capture hit the table too). THE WORK
//        QUEUE RUNS CAPTURES BEFORE DEVELOPMENTS (core/queue.js): the job starts when every capture enqueued before
//        it has stored its frame — the frames of this roll among them were planned and charged with the rest (core
//        planDarkroom isPending) — and it STANDS ASIDE, at a tick boundary, for every capture shot while it runs,
//        the player's own or anybody's; then it goes on where it stopped (its start() ran once: the cursor, the
//        frame half developed and the finished pictures stay in job.data). Only a full queue (16 jobs) still answers
//        'Camera busy, try again'. A job that has to wait behind other jobs — captures, or other players'
//        developments — says so at once ('Developing… wait for the snapshots', a soft actionbar line that the job's
//        own progress line replaces when it starts). Once started, 'Developing… N%' stays on the actionbar while the
//        job stands aside too (the number stands still for the second a frame takes). While the player's develop job
//        is queued, set aside or running, D1 says 'Developing… wait for the snapshots' and offers no develop button
//        (core planDarkroom `developing`), so a second tap at the table never ends in 'Camera busy'. Closing the
//        form doesn't cancel the job; the progress line and the commit follow on their own.
//     Damaged frames (records the viewers or a develop job found undecodable: the shared damage log) are counted,
//        never planned or charged, and KEPT: a film with nothing else left says they stay on the film and offers
//        [View negatives] alone (core planDarkroom `kept`; a record this version can't read may be a newer version's).
//     [Change process or frames] → a ModalForm (forms.modalForm: one dropdown + one toggle per remaining frame),
//        validated like a forged answer (core parseChangeAnswer), then D1 again with that choice (closing it: D1 with
//        the old choice).
//     [View negatives] → the negatives viewer (engine/viewer_flow.js; a camera's film: its frames viewer) with a last
//        button [Darkroom Table] back to D1.
//     [Discard the film] (every frame blank: none has a store record) → re-validated (core planDiscard), the film
//        item removed, its roll deleted.
//   Rights (spec §11): Adventure players develop; a Visitor only sees [View negatives] (core planDarkroom), and every
//   commit re-checks Visitor / Spectator (core planCommit / planDiscard).
// One flow per player, shared with the viewers (their token): a newer form ends an older flow at its next step.

import { ENGINE } from "./registry.js";
import { tr } from "../text.js";
import { hasFrame, deleteRoll, touchRoll } from "../core/film_store.js";
import { chooseFilm, findFilm, planDarkroom, pressDevelop, parseChangeAnswer, planDiscard, parseFilm, MSG as DARK_MSG } from "../core/darkroom.js";
import { ITEM_CAMERA, parseFilmData } from "../core/item_data.js";
import { PLAYER_DEVELOPS_MAX } from "../core/queue.js";
import { KEYS, d1Body, d1Buttons, changePage, chooserPage } from "./darkroom_pages.js";
import {
    readInventory, rightsOf, filmOf, developData, developHandlers, createDamageLog, cameraFilm, findCameraOf, REFUSE_SOUND,
} from "./darkroom_job.js";

export const KEY_BUSY = "filmcam.msg.shot.busy";         // Camera busy, try again
export const KEY_DISCARDED = "filmcam.dark.discarded";   // The film was discarded
export const KEY_WAIT = KEYS.wait;                       // Developing… wait for the snapshots
export const KEY_NOTHING = KEYS.nothing;                 // Nothing to develop yet (a camera's film)
/** A loop guard: D1 pages one flow may show. */
export const MAX_PAGES = 200;
/**
 * How long the soft 'Developing… wait for the snapshots' line may stand while the job waits behind others (20 s; the
 * job's own progress line replaces it at once when it starts). No bound of the queue: its watchdog ages a job from its
 * last work (JOB_WATCHDOG_TICKS 400 without a step, JOB_MAX_TICKS 2400 of holding the slot for each of its frames, core/queue.js), so the
 * jobs ahead may together run longer than this — the actionbar is then empty until the job starts, and the table's
 * page D1 still says 'Developing… wait for the snapshots'.
 */
export const WAIT_HOLD_TICKS = 400;
/**
 * Develop jobs a player may have (ctx.queue.enqueue perKind): one — beside up to PLAYER_CAPTURES_MAX captures of
 * theirs, which the queue runs first. D1 offers no develop button while one is queued (`developing`) and the press is
 * re-validated against a fresh page (core pressDevelop); the queue itself refuses a second one too.
 */
export const DEVELOP_PER_PLAYER = PLAYER_DEVELOPS_MAX;

/**
 * @typedef {import("./darkroom_job.js").DarkroomCtx & {
 *   session(player: any): { c: Record<string, any> }, valid(player: any): boolean,
 *   queue: {
 *     enqueue(spec: any): { ok: true, job: any } | { ok: false, reason: string },
 *     jobOf?(playerId: string): { jobId: string, kind: string } | undefined,
 *     jobsOf?(playerId: string): { jobId: string, kind: string }[],
 *     jobs?(): { kind: string, data?: any }[],
 *     status?(): { waiting: number, active: { jobId: string } | null }, spent?(jobId: string): number,
 *   },
 * }} FlowCtx
 * @typedef {Object} DarkroomUi  scripts/forms.js (show, actionForm, modalForm) or a fake
 * @property {(form: any, player: any, log?: (m: string) => void) => Promise<any>} show
 * @property {(title: any, body: any, buttons: { text: any }[]) => any} actionForm
 * @property {(title: any, fields: any[], submit?: any) => any} modalForm
 * @typedef {Object} DarkroomDeps
 * @property {() => ({ openNegativesOf(player: any, o: { roll: string, slot: number, table?: () => void }): void,
 *   openCameraFramesOf?(player: any, o: { camId: string, roll: string, slot: number, table?: () => void }): void,
 *   claim(player: any): number, alive(player: any, token: number): boolean } | undefined)} viewer
 * @property {(typeId: string) => string} nameOf an item id → its lang key (ItemStack.localizationKey)
 * @property {() => number} day the world's day (world.getDay) for snap.dev.day
 * @property {import("./darkroom_job.js").DamageLog} [damaged] the damage log shared with the viewers (else a private one)
 * @property {(player: any) => number} [carried] items on the player's inventory cursor (0 or 1)
 * @property {import("./darkroom_job.js").Codec} [codec] tests only, in place of core/codec.js
 * @typedef {import("../core/darkroom.js").Choice} Choice
 * @typedef {import("../core/darkroom.js").PlanChoice} PlanChoice
 * @typedef {import("../core/darkroom.js").DarkroomPage} DarkroomPage
 * @typedef {{ slot: number, roll?: string, camId?: string }} Source  the film on the table: an Exposed Film in `slot`
 *   (roll: that film wherever it is now), or with camId the film of that camera (v0.2; roll set; slot the camera's)
 */

/**
 * Build the darkroom over a ctx, the forms and its dependencies.
 * @param {FlowCtx} ctx
 * @param {DarkroomUi} ui
 * @param {DarkroomDeps} deps
 */
export function createDarkroom(ctx, ui, deps) {
    const log = (/** @type {string} */ m) => ctx.dbg(`darkroom: ${m}`);
    const damaged = deps.damaged ?? createDamageLog();
    /** What the last picture cost (/filmcam:status). @type {import("./registry.js").DarkroomStatus["last"]} */
    let cost = null;
    const handlers = developHandlers(ctx, { damaged, carried: deps.carried, codec: deps.codec, measured: (c) => { cost = c; } });

    /**
     * The player's own develop job is queued, set aside for captures, running or parked (one develop job per player;
     * v0.2: their captures may be listed before it, so every job of theirs is looked at, not the first alone).
     * @param {any} player
     */
    function developing(player) {
        try {
            const mine = ctx.queue.jobsOf ? ctx.queue.jobsOf(player.id) : [ctx.queue.jobOf?.(player.id)];
            return mine.some((j) => j?.kind === "develop");
        } catch {
            return false;
        }
    }

    /**
     * The frames of a roll still being exposed: the reserved indices (job.data.i) of its capture jobs in the work queue.
     * They are stored before a develop job queued now starts (captures enqueued before a development always run first,
     * core/queue.js), so D1 plans them like stored frames.
     * @param {string} roll
     * @returns {Set<number>}
     */
    function exposing(roll) {
        /** @type {Set<number>} */
        const at = new Set();
        try {
            for (const j of ctx.queue.jobs?.() ?? []) {
                if (j.kind === "capture" && j.data?.roll === roll && Number.isInteger(j.data.i) && j.data.i >= 0) at.add(j.data.i);
            }
        } catch (e) {
            ctx.error("darkroom pending captures", e);
        }
        return at;
    }

    // the flow token is the viewers' (one form flow per player); a fallback when the viewers are not installed
    /** @param {any} player */
    function claim(player) {
        const v = deps.viewer();
        if (v) return v.claim(player);
        const c = ctx.session(player).c;
        c.flow = (c.flow ?? 0) + 1;
        return c.flow;
    }
    /** @param {any} player @param {number} token */
    function alive(player, token) {
        const v = deps.viewer();
        return v ? v.alive(player, token) : ctx.valid(player) && ctx.session(player).c.flow === token;
    }

    /**
     * Page D1 planned from fresh reads: the film in source.slot, or (with a roll) the film of that roll wherever it is
     * now; a camera's film: that camera found again by its id and roll.
     * @param {any} player @param {Source} source @param {PlanChoice | null} choice
     * @returns {{ page: DarkroomPage, filmSlot: number } | null} null: the film is gone (or unreadable)
     */
    function planFor(player, source, choice) {
        const slots = readInventory(ctx, player);
        /** @type {import("../core/darkroom.js").FilmData | null} */
        let film;
        let k;
        if (source.camId) {
            const found = findCameraOf(ctx, player, source.camId, /** @type {string} */ (source.roll), source.slot);
            film = found ? cameraFilm(found.cam.film) : null;
            k = found ? found.slot : -1;
        } else {
            k = source.roll ? findFilm(slots, source.slot, source.roll) : source.slot;
            film = k >= 0 ? parseFilmData(slots[k]?.film) : null;
            if (film && source.roll && film.roll !== source.roll) film = null;
        }
        if (!film) return null;
        const roll = film.roll;
        const r = rightsOf(ctx, player);
        const pending = exposing(roll);
        const page = planDarkroom({
            film, filmSlot: k, hasFrame: (i) => hasFrame(ctx.store, roll, i), slots, creative: r.creative, visitor: r.visitor,
            choice: choice ?? undefined, isDamaged: (i) => damaged.has(roll, i), developing: developing(player), camera: !!source.camId,
            isPending: (i) => pending.has(i),
        });
        return { page, filmSlot: k };
    }

    /**
     * [Develop …]: the quick re-validation, then the develop job.
     * @param {any} player @param {DarkroomPage} shown @param {PlanChoice | null} choice
     * @param {import("../core/darkroom.js").DevelopButton} button
     * @param {Source} source
     */
    function develop(player, shown, choice, button, source) {
        const fresh = planFor(player, { ...source, slot: shown.filmSlot, roll: shown.roll }, choice);
        const r = pressDevelop(shown, fresh ? fresh.page : null, button);
        if (r.ok !== true) {
            ctx.msg(player, DARK_MSG.changed, [], REFUSE_SOUND);
            return;
        }
        let day = 0;
        try {
            day = Math.floor(deps.day());
        } catch { /* unknown: day 0 */ }
        const data = developData(r.job, { by: String(player.name), byId: String(player.id), day }, source.camId);
        // beside the player's own captures still exposing (the queue runs them first: their frames are stored when this
        // job starts); units: the watchdog gives every frame its time
        const q = ctx.queue.enqueue({ playerId: player.id, kind: "develop", perKind: DEVELOP_PER_PLAYER, units: data.frames.length, data, handlers });
        if (q.ok !== true) {
            ctx.msg(player, KEY_BUSY, [], { sound: "random.click" });
            return;
        }
        log(`${player.name} develops ${data.frames.length} frame(s) of ${data.roll}`);
        // behind another job: no progress line until ours starts (the queue posts it once the job has started)
        let behind = false;
        try {
            const st = ctx.queue.status?.();
            behind = !!st && ((!!st.active && st.active.jobId !== q.job.jobId) || st.waiting > 1);
        } catch { /* unknown: no hint */ }
        if (behind) ctx.msg(player, KEY_WAIT, [], { soft: true, hold: WAIT_HOLD_TICKS });
    }

    /**
     * [Discard the film] (every frame blank: none has a store record), re-validated.
     * @param {any} player @param {number} filmSlot @param {string} roll
     */
    function discard(player, filmSlot, roll) {
        const slots = readInventory(ctx, player);
        const k = findFilm(slots, filmSlot, roll);
        const film = k >= 0 ? parseFilm(slots[k]?.film) : null;
        const plan = planDiscard(roll, {
            film, filmSlot: k, hasFrame: (i) => hasFrame(ctx.store, roll, i), isDamaged: (i) => damaged.has(roll, i), slots, ...rightsOf(ctx, player),
        });
        if (plan.ok !== true || !ctx.items.clearSlot(player, plan.removeFilm, filmOf(ctx, roll))) {
            ctx.msg(player, DARK_MSG.changed, [], REFUSE_SOUND);
            return;
        }
        deleteRoll(ctx.store, roll);
        damaged.forget(roll);
        ctx.msg(player, KEY_DISCARDED);
        log(`${player.name} discarded the film ${roll} (nothing left to develop)`);
    }

    /**
     * [Change process or frames]: the new choice, null to keep the old one (closed or refused), or false when the
     * flow ended meanwhile.
     * @param {any} player @param {number} token @param {DarkroomPage} page
     * @returns {Promise<PlanChoice | null | false>}
     */
    async function changeChoice(player, token, page) {
        const c = changePage(page);
        const r = await ui.show(ui.modalForm(c.title, c.fields), player, log);
        if (!alive(player, token)) return false;
        if (!r || r.canceled) return null;
        const a = parseChangeAnswer(c.form, r.formValues);
        return a.ok === true ? a.choice : null;
    }

    /**
     * Page D1 and its buttons, until the player leaves it.
     * @param {any} player @param {number} token @param {Source} source @param {PlanChoice | null} choice
     */
    async function d1(player, token, source, choice) {
        let touched = false;
        let filmSlot = source.slot;
        for (let n = 0; n < MAX_PAGES; n++) {
            if (!alive(player, token)) return;
            const st = planFor(player, { ...source, slot: filmSlot }, choice);
            if (!st) return;
            const page = st.page;
            filmSlot = st.filmSlot;
            source = { ...source, slot: filmSlot, roll: page.roll };
            if (!touched) {
                touched = true;
                try {
                    touchRoll(ctx.store, page.roll, player.id, ctx.now(), player.name);
                } catch (e) {
                    ctx.error("darkroom touchRoll", e);
                }
            }
            const buttons = d1Buttons(page);
            const r = await ui.show(ui.actionForm(tr(KEYS.table), d1Body(page, deps.nameOf), buttons.map((b) => ({ text: b.text }))), player, log);
            if (!alive(player, token) || !r || r.canceled || typeof r.selection !== "number") return;
            const b = buttons[r.selection];
            if (!b) return;
            if (b.id === "develop" || b.id === "color" || b.id === "bw") {
                develop(player, page, choice, b.id, source);
                return;
            }
            if (b.id === "discard") {
                discard(player, filmSlot, page.roll);
                return;
            }
            if (b.id === "negatives") {
                const v = deps.viewer();
                const back = { ...source };
                const table = () => reopen(player, back, choice);
                if (v && source.camId) v.openCameraFramesOf?.(player, { camId: source.camId, roll: page.roll, slot: filmSlot, table });
                else if (v) v.openNegativesOf(player, { roll: page.roll, slot: filmSlot, table });
                return;
            }
            // change
            const next = await changeChoice(player, token, page);
            if (next === false) return;
            if (next) choice = next;
        }
    }

    /**
     * Back to D1 from the negatives viewer ([Darkroom Table]): the film of that roll, wherever it is now (a camera's
     * film: that camera).
     * @param {any} player @param {string | Source} source a roll (an Exposed Film) or the source D1 showed
     * @param {PlanChoice | null} choice
     */
    function reopen(player, source, choice) {
        const token = claim(player);
        const src = typeof source === "string" ? { slot: -1, roll: source } : source;
        d1(player, token, src, choice).catch((e) => ctx.error("darkroom", e));
    }

    /**
     * The held camera when it carries a film (v0.2: developed at the table where it is), or null.
     * @param {any} player @param {any} press
     * @returns {{ slot: number, cam: any } | null}
     */
    function heldCamera(player, press) {
        const index = press && Number.isInteger(press.slot) && press.slot >= 0 ? press.slot : ctx.items.selected(player);
        const s = ctx.items.slot(player, index);
        if (ctx.items.typeOf(s) !== ITEM_CAMERA) return null;
        const cam = ctx.items.readCam(s);
        return cam && cam.id && cam.film ? { slot: index, cam } : null;
    }

    /**
     * The chooser for several exposed films (none in the hand): the slot picked, or undefined.
     * @param {any} player @param {number} token @param {number[]} filmSlots @param {(import("../core/darkroom.js").InvSlot)[]} slots
     */
    async function chooseOne(player, token, filmSlots, slots) {
        const films = filmSlots.map((k) => {
            const f = parseFilm(slots[k]?.film);
            return { slot: k, frames: f ? f.fr.length : 0, by: f ? f.by : "" };
        });
        const p = chooserPage(films);
        const r = await ui.show(ui.actionForm(p.title, p.body, p.buttons.map((b) => ({ text: b.text }))), player, log);
        if (!alive(player, token) || !r || r.canceled || typeof r.selection !== "number") return undefined;
        return p.buttons[r.selection]?.slot;
    }

    /** @param {any} player @param {any} press */
    async function openFlow(player, press) {
        if (ctx.isSpectator(player)) return;
        const token = claim(player);
        const held = heldCamera(player, press);
        if (held) {
            const source = { slot: held.slot, roll: held.cam.film.roll, camId: held.cam.id };
            const st = planFor(player, source, null);
            if (st && !st.page.nothing) {
                await d1(player, token, source, null);
                return;
            }
        }
        const slots = readInventory(ctx, player);
        const pick = chooseFilm(slots, ctx.items.selected(player));
        if (pick.kind === "none") {
            // a held camera whose film has nothing to develop now (every frame developed, lost or known damaged — a
            // frame still being exposed IS planned) and no Exposed Film to develop instead: say so (the handbook
            // chapter is for a table tapped without any film)
            if (held) ctx.msg(player, KEY_NOTHING, [], REFUSE_SOUND);
            else ENGINE.book.openChapter(player, "darkroom");
            return;
        }
        const filmSlot = pick.kind === "list" ? await chooseOne(player, token, pick.slots, slots) : pick.slot;
        if (filmSlot === undefined) return;
        await d1(player, token, { slot: filmSlot }, null);
    }

    return {
        /** ENGINE.darkroom.open: a press on a Darkroom Table. @param {any} player @param {any} press */
        open(player, press) {
            openFlow(player, press).catch((e) => ctx.error("darkroom", e));
        },
        /** ENGINE.darkroom.status: what the last picture of 0.3 cost. @returns {import("./registry.js").DarkroomStatus} */
        status: () => ({ last: cost }),
        /** D1 for the film of a roll (tests; the viewer's [Darkroom Table]). */
        reopen,
    };
}
