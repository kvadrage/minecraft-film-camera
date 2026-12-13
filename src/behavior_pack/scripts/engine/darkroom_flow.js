// Film Camera — engine/darkroom_flow.js: area C, the Darkroom Table's forms (spec §8, §11 rights; docs/engine-plan.md
// §11 C). No @minecraft/server import: the world comes through ctx, the forms through an injected ui, item names
// through deps.nameOf (tests/unit/engine_darkroom.test.mjs drives it with fakes).
//
// A press on the table (any item, or none: the press router, F28) → open():
//   Spectator: nothing. The film: the held exposed film, else the only one in the inventory, else a chooser
//   (core/darkroom.js chooseFilm); no film → the handbook's darkroom chapter (ENGINE.book.openChapter, the help page
//   with the costs). Opening is our own access to the roll (a sighting: touchRoll).
//   Page D1 (darkroom_pages.js) from the film's fr and m and the store index alone — every page is planned again from
//   fresh reads (core planDarkroom), so it never shows a stale plan:
//     [Develop snapshots: N] / [Develop in Full color] / [Develop in Black & White] (the one-tap fallbacks when 'As
//        shot' is unaffordable) → the quick re-validation (core pressDevelop: the page
//        rebuilt now must offer the same job) → a "develop" job in the shared work queue (darkroom_job.js), the
//        player's name and id and the world day go into the snapshots (snap.dev). A refused job (the player's own
//        capture still running, a full queue) → 'Camera busy, try again'. A job that has to wait behind other
//        players' jobs says so at once ('Developing… wait for the snapshots', a soft actionbar line that the job's
//        own progress line replaces when it starts: the queue shows progress only for the active job). While the
//        player's develop job is queued or running, D1 says the same and offers no develop button (core
//        planDarkroom `developing`), so a second tap at the table never ends in 'Camera busy'. Closing the form
//        doesn't cancel the job; the progress line and the commit follow on their own.
//     Damaged frames (records the viewers or a develop job found undecodable: the shared damage log) are counted,
//        never planned or charged; a film with nothing else left offers [Discard the film].
//     [Change process or frames] → a ModalForm (forms.modalForm: one dropdown + one toggle per remaining frame),
//        validated like a forged answer (core parseChangeAnswer), then D1 again with that choice (closing it: D1 with
//        the old choice).
//     [View negatives] → the negatives viewer (engine/viewer_flow.js) with a last button [Darkroom Table] back to D1.
//     [Discard the film] (nothing to develop: blank and damaged frames only) → re-validated (core planDiscard), the
//        film item removed, its roll deleted.
//   Rights (spec §11): Adventure players develop; a Visitor only sees [View negatives] (core planDarkroom), and every
//   commit re-checks Visitor / Spectator (core planCommit / planDiscard).
// One flow per player, shared with the viewers (their token): a newer form ends an older flow at its next step.

import { ENGINE } from "./registry.js";
import { tr } from "../text.js";
import { hasFrame, deleteRoll, touchRoll } from "../core/film_store.js";
import { chooseFilm, findFilm, planDarkroom, pressDevelop, parseChangeAnswer, planDiscard, parseFilm, MSG as DARK_MSG } from "../core/darkroom.js";
import { parseFilmData } from "../core/item_data.js";
import { KEYS, d1Body, d1Buttons, changePage, chooserPage } from "./darkroom_pages.js";
import { readInventory, rightsOf, filmOf, developData, developHandlers, createDamageLog, REFUSE_SOUND } from "./darkroom_job.js";

export const KEY_BUSY = "filmcam.msg.shot.busy";         // Camera busy, try again
export const KEY_DISCARDED = "filmcam.dark.discarded";   // The film was discarded
export const KEY_WAIT = KEYS.wait;                       // Developing… wait for the snapshots
/** A loop guard: D1 pages one flow may show. */
export const MAX_PAGES = 200;
/**
 * How long the soft 'Developing… wait for the snapshots' line may stand while the job waits behind others (the job's
 * own progress line replaces it at once when it starts; 400 = the queue's watchdog, longer than any wait it allows).
 */
export const WAIT_HOLD_TICKS = 400;

/**
 * @typedef {import("./darkroom_job.js").DarkroomCtx & {
 *   session(player: any): { c: Record<string, any> }, valid(player: any): boolean,
 *   queue: {
 *     enqueue(spec: any): { ok: true, job: any } | { ok: false, reason: string },
 *     jobOf?(playerId: string): { jobId: string, kind: string } | undefined,
 *     status?(): { waiting: number, active: { jobId: string } | null },
 *   },
 * }} FlowCtx
 * @typedef {Object} DarkroomUi  scripts/forms.js (show, actionForm, modalForm) or a fake
 * @property {(form: any, player: any, log?: (m: string) => void) => Promise<any>} show
 * @property {(title: any, body: any, buttons: { text: any }[]) => any} actionForm
 * @property {(title: any, fields: any[], submit?: any) => any} modalForm
 * @typedef {Object} DarkroomDeps
 * @property {() => ({ openNegativesOf(player: any, o: { roll: string, slot: number, table?: () => void }): void,
 *   claim(player: any): number, alive(player: any, token: number): boolean } | undefined)} viewer
 * @property {(typeId: string) => string} nameOf an item id → its lang key (ItemStack.localizationKey)
 * @property {() => number} day the world's day (world.getDay) for snap.dev.day
 * @property {import("./darkroom_job.js").DamageLog} [damaged] the damage log shared with the viewers (else a private one)
 * @property {(player: any) => number} [carried] items on the player's inventory cursor (0 or 1)
 * @typedef {import("../core/darkroom.js").Choice} Choice
 * @typedef {import("../core/darkroom.js").PlanChoice} PlanChoice
 * @typedef {import("../core/darkroom.js").DarkroomPage} DarkroomPage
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
    const handlers = developHandlers(ctx, { damaged, carried: deps.carried });

    /** The player's own develop job is queued, running or parked (one job per player). @param {any} player */
    function developing(player) {
        try {
            return ctx.queue.jobOf?.(player.id)?.kind === "develop";
        } catch {
            return false;
        }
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
     * Page D1 planned from fresh reads: the film in filmSlot, or (with a roll) the film of that roll wherever it is now.
     * @param {any} player @param {number} filmSlot @param {PlanChoice | null} choice @param {string} [roll]
     * @returns {{ page: DarkroomPage, filmSlot: number } | null} null: the film is gone (or unreadable)
     */
    function planFor(player, filmSlot, choice, roll) {
        const slots = readInventory(ctx, player);
        const k = roll ? findFilm(slots, filmSlot, roll) : filmSlot;
        const film = k >= 0 ? parseFilmData(slots[k]?.film) : null;
        if (!film || (roll && film.roll !== roll)) return null;
        const r = rightsOf(ctx, player);
        const page = planDarkroom({
            film, filmSlot: k, hasFrame: (i) => hasFrame(ctx.store, film.roll, i), slots, creative: r.creative, visitor: r.visitor,
            choice: choice ?? undefined, isDamaged: (i) => damaged.has(film.roll, i), developing: developing(player),
        });
        return { page, filmSlot: k };
    }

    /**
     * [Develop …]: the quick re-validation, then the develop job.
     * @param {any} player @param {DarkroomPage} shown @param {PlanChoice | null} choice
     * @param {import("../core/darkroom.js").DevelopButton} button
     */
    function develop(player, shown, choice, button) {
        const fresh = planFor(player, shown.filmSlot, choice, shown.roll);
        const r = pressDevelop(shown, fresh ? fresh.page : null, button);
        if (r.ok !== true) {
            ctx.msg(player, DARK_MSG.changed, [], REFUSE_SOUND);
            return;
        }
        let day = 0;
        try {
            day = Math.floor(deps.day());
        } catch { /* unknown: day 0 */ }
        const data = developData(r.job, { by: String(player.name), byId: String(player.id), day });
        const q = ctx.queue.enqueue({ playerId: player.id, kind: "develop", data, handlers });
        if (q.ok !== true) {
            ctx.msg(player, KEY_BUSY, [], { sound: "random.click" });
            return;
        }
        log(`${player.name} develops ${data.frames.length} frame(s) of ${data.roll}`);
        // behind another job: no progress line until ours starts (the queue posts it for the active job only)
        let behind = false;
        try {
            const st = ctx.queue.status?.();
            behind = !!st && ((!!st.active && st.active.jobId !== q.job.jobId) || st.waiting > 1);
        } catch { /* unknown: no hint */ }
        if (behind) ctx.msg(player, KEY_WAIT, [], { soft: true, hold: WAIT_HOLD_TICKS });
    }

    /**
     * [Discard the film] (nothing to develop: blank and damaged frames only), re-validated.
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
     * @param {any} player @param {number} token @param {number} filmSlot @param {string | undefined} roll
     * @param {PlanChoice | null} choice
     */
    async function d1(player, token, filmSlot, roll, choice) {
        let touched = false;
        for (let n = 0; n < MAX_PAGES; n++) {
            if (!alive(player, token)) return;
            const st = planFor(player, filmSlot, choice, roll);
            if (!st) return;
            const page = st.page;
            filmSlot = st.filmSlot;
            roll = page.roll;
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
                develop(player, page, choice, b.id);
                return;
            }
            if (b.id === "discard") {
                discard(player, filmSlot, page.roll);
                return;
            }
            if (b.id === "negatives") {
                const v = deps.viewer();
                const theRoll = page.roll;
                if (v) v.openNegativesOf(player, { roll: theRoll, slot: filmSlot, table: () => reopen(player, theRoll, choice) });
                return;
            }
            // change
            const next = await changeChoice(player, token, page);
            if (next === false) return;
            if (next) choice = next;
        }
    }

    /**
     * Back to D1 from the negatives viewer ([Darkroom Table]): the film of that roll, wherever it is now.
     * @param {any} player @param {string} roll @param {PlanChoice | null} choice
     */
    function reopen(player, roll, choice) {
        const token = claim(player);
        d1(player, token, -1, roll, choice).catch((e) => ctx.error("darkroom", e));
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

    /** @param {any} player @param {any} _press */
    async function openFlow(player, _press) {
        if (ctx.isSpectator(player)) return;
        const token = claim(player);
        const slots = readInventory(ctx, player);
        const pick = chooseFilm(slots, ctx.items.selected(player));
        if (pick.kind === "none") {
            ENGINE.book.openChapter(player, "darkroom");
            return;
        }
        const filmSlot = pick.kind === "list" ? await chooseOne(player, token, pick.slots, slots) : pick.slot;
        if (filmSlot === undefined) return;
        await d1(player, token, filmSlot, undefined, null);
    }

    return {
        /** ENGINE.darkroom.open: a press on a Darkroom Table. @param {any} player @param {any} press */
        open(player, press) {
            openFlow(player, press).catch((e) => ctx.error("darkroom", e));
        },
        /** D1 for the film of a roll (tests; the viewer's [Darkroom Table]). */
        reopen,
    };
}
