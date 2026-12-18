// Darkroom Table planning and validation — pure (no Minecraft imports), unit-tested in tests/unit/darkroom.test.mjs.
// Spec §8, decisions 9, 11, 14, 21, 25. engine/darkroom_engine.js reads the world, shows the forms and executes the
// plans this module returns; nothing here touches an item.
//
// Plan: frame → process from the exposed film's fr and m and the store index alone (no frame record is read to
// plan). 'As shot' gives each frame the process of the mode it was shot in (plain → colour, night → night
// enhancement, thermal → IR). Blank frames (an index whose store record is missing: pruned, or developed from a copy)
// are never planned or charged; an all-blank film offers only [Discard the film]. Damaged frames (a record the engine
// already found undecodable: an isDamaged() it passes in) are never planned or charged either — they stay on the film
// and in the store (a newer version's record is not ours to delete), so the film never empties while one is left.
// A frame whose record EXISTS is never blank, readable or not, and [Discard the film] — which deletes the roll with
// every record under it — is offered and allowed only for a film none of whose frames has a record (v0.2, 2026-12-17:
// v0.1.2 offered it as the only button for a film of v0.2 frames, and one tap destroyed photos the newer version would
// have developed). A film with nothing but damaged (and blank) frames keeps them: its page counts them, says that a
// newer Film Camera version may develop them, and offers [View negatives] alone.
// Costs: per process, ceil(frames / 4) portions (decision 9): B/W = an ink sac or a black dye (ink sac first), colour
// = red + yellow + blue dye (lapis lazuli counts as blue), night = a Night Developer, IR = an Infrared Developer;
// free in creative.
// Capacity (decision 14): snapshots don't stack, so a commit develops at most as many frames as there will be free
// slots: empty slots + slots emptied by the ingredients used + the film's own slot when the film empties (it receives
// the last snapshot) − the items that will come back into the inventory (the one carried on the cursor: a full
// inventory would make vanilla drop it on the ground). The other frames stay on the film (decision 11).
// Develop, then commit: the press re-validates and queues a develop job (the pictures are developed in the work
// queue's slice); when it finishes, planCommit() re-validates everything against fresh reads (any change → 'Something
// changed: nothing was developed'), the engine consumes the ingredients and delivers the snapshots, and commitTail()
// says how to update the film and which store records to delete — snapshots exist before anything is deleted.
// A film in a camera (v0.2, owner 2026-12-13: a partly shot film is developed at the table and STAYS in the camera,
// shooting goes on): the engine passes the camera's film as a FilmData whose fr is its shot frames not developed yet
// (core/item_data.js camUndeveloped) and `camera: true` — the film never empties (no slot of its own, no snapshot in
// its place, no [Discard the film]); camCommitTail() marks the developed frames on the camera (CamFilm.dev) and
// deletes their records, never the roll (the camera keeps shooting onto it, from its next frame number).
// Frames still being exposed (v0.2, the instant shutter: reserved on the film at the shutter, their capture job still
// in the work queue — the engine's isPending()): planned and charged like stored ones. The queue is FIFO, so a develop
// job queued now starts after those captures have stored their frames; one that was lost meanwhile is blank at the
// commit and dropped there, its cost with it (planCommit reads the store alone). A frame with neither a record nor a
// capture is blank — on a camera's film too (lost, or developed from a copy): counted on the page, never planned,
// and left on the camera (the rewind carries it to the Exposed Film, whose darkroom drops it).

import { SNAPSHOT_IDS } from "./codec.js";
import { FILM_CAP, SKIPPED_CODE, isRollId, setCode } from "./film_store.js";

export const FRAMES_PER_PORTION = 4;
export const EXPOSED_FILM = "filmcam:exposed_film";
/** The player's inventory slots the darkroom counts (hotbar included). */
export const INVENTORY_SLOTS = 36;
/** The processes a snapshot can carry, in the dropdown's order. */
export const PROCESSES = Object.freeze(/** @type {Process[]} */ (["bw", "color", "night", "ir"]));
/** The ModalForm's dropdown (spec §8): As shot | Black & White | Full color | Night enhancement | Infrared. */
export const CHOICES = Object.freeze(/** @type {Choice[]} */ (["as_shot", "bw", "color", "night", "ir"]));
/** 'As shot': the process for the mode a frame was shot in. */
export const AS_SHOT = Object.freeze(/** @type {Readonly<Record<string, Process>>} */ ({ plain: "color", night: "night", thermal: "ir" }));
/** A frame whose mode the film doesn't know (a '--' code: an index a copy skipped) develops as plain view would. */
export const AS_SHOT_FALLBACK = /** @type {Process} */ ("color");
/** The mode letter of a per-frame code (spec §1 m: mode p|n|t + zoom 1|h|2|4|8). */
export const MODE_OF_LETTER = Object.freeze(/** @type {Readonly<Record<string, string>>} */ ({ p: "plain", n: "night", t: "thermal" }));
/** One portion per process (decision 9); ids are alternatives, the first preferred (consumed first). */
export const COSTS = Object.freeze(/** @type {readonly ProcessCost[]} */ ([
    Object.freeze({ process: "bw", slots: Object.freeze([Object.freeze({ ids: Object.freeze(["minecraft:ink_sac", "minecraft:black_dye"]), count: 1 })]) }),
    Object.freeze({
        process: "color",
        slots: Object.freeze([
            Object.freeze({ ids: Object.freeze(["minecraft:red_dye"]), count: 1 }),
            Object.freeze({ ids: Object.freeze(["minecraft:yellow_dye"]), count: 1 }),
            Object.freeze({ ids: Object.freeze(["minecraft:blue_dye", "minecraft:lapis_lazuli"]), count: 1 }),
        ]),
    }),
    Object.freeze({ process: "night", slots: Object.freeze([Object.freeze({ ids: Object.freeze(["filmcam:night_developer"]), count: 1 })]) }),
    Object.freeze({ process: "ir", slots: Object.freeze([Object.freeze({ ids: Object.freeze(["filmcam:ir_developer"]), count: 1 })]) }),
]));
export const DONE_SOUND = "ui.cartography_table.take_result";
export const MSG = Object.freeze({
    changed: "filmcam.msg.dark.changed", // Something changed: nothing was developed
    done: "filmcam.msg.dark.done",       // Snapshots developed: %s
});

/**
 * @typedef {"bw" | "color" | "night" | "ir"} Process
 * @typedef {"as_shot" | Process} Choice
 * @typedef {{ ids: readonly string[], count: number }} CostSlot   alternatives (first preferred) × count per portion
 * @typedef {{ process: Process, slots: readonly CostSlot[] }} ProcessCost
 * @typedef {{ ids: readonly string[], count: number }} Need       alternatives × the total count needed (or missing)
 * @typedef {{ v: 1, roll: string, cap: number, shot: number, by: string, byId: string, fr: number[], m: string, dev?: number[] }} FilmData
 *   the exposed film's filmcam:film (other fields such as t0/t1 are kept by the engine, never read here); dev: the
 *   frames developed while the film was in the camera (v0.2, core/item_data.js; never in fr, never planned).
 * @typedef {{ typeId: string, amount: number, film?: unknown } | null | undefined} InvSlot
 *   one of the 36 slots; film: the raw filmcam:film property, read only for exposed films.
 * @typedef {{ i: number, process: Process, mode: string | null, code: string }} PlannedFrame
 * @typedef {{ slot: number, typeId: string, amount: number }} Take   remove `amount` of typeId from that slot
 * @typedef {{ process: Process, count: number, portions: number }} ProcessCount
 * @typedef {{ process: Choice, frames: number[] | null }} PlanChoice   frames: the selected indices (null = all)
 * @typedef {{
 *   develop: PlannedFrame[], counts: ProcessCount[], needs: Need[], take: Take[], missing: Need[],
 *   affordable: boolean, filmEmpties: boolean,
 * }} Fit
 * @typedef {"develop" | "color" | "bw"} DevelopButton   the D1 buttons that queue a develop job
 * @typedef {Fit & {
 *   roll: string, by: string, m: string, filmSlot: number, frames: number, live: number[], blank: number[],
 *   damaged: number[], allBlank: boolean, developing: boolean, camera: boolean, nothing: boolean,
 *   choice: PlanChoice, planned: PlannedFrame[], room: number | null, creative: boolean, visitor: boolean,
 *   color: Fit | null, bw: Fit | null, buttons: ("develop" | "color" | "bw" | "change" | "negatives" | "discard")[],
 *   kept: boolean,
 * }} DarkroomPage
 *   frames: indices on the film (fr.length); live: the frames that can be developed (a record, not damaged);
 *   damaged: frames whose record is known not to decode; kept: nothing can be developed and damaged frames are what
 *   is left in the store (they stay on the film: no discard); room: 'Room for snapshots: N' (only when capacity limits
 *   the plan); developing: the player's own develop job is still in the queue (no develop buttons until it commits);
 *   color / bw: the one-tap Full color / Black & White fallback plans, when their buttons show; camera: the film is in
 *   a camera (v0.2); nothing: a camera's film with no frame to develop now ('Nothing to develop yet').
 * @typedef {{ roll: string, filmSlot: number, frames: { i: number, process: Process }[] }} DevelopJob
 * @typedef {{
 *   film: FilmData | null, filmSlot: number, hasFrame: (i: number) => boolean, slots: readonly InvSlot[],
 *   creative?: boolean, visitor?: boolean, spectator?: boolean, isDamaged?: (i: number) => boolean, carried?: number,
 *   camera?: boolean,
 * }} Fresh
 *   the same-tick reads at a commit: the film found again (the captured slot, else the 36 slots by roll id), the
 *   store index, the inventory and the player's rights; isDamaged: frames known not to decode (kept: never
 *   planned, never discarded — planDiscard asks hasFrame alone); carried: items outside the 36 slots that come back into them (the cursor: 0 or 1); camera: the film is a
 *   camera's (found again by camera id and roll; fr = its shot frames not developed yet).
 */

const hasOwn = (/** @type {object} */ o, /** @type {PropertyKey} */ k) => Object.prototype.hasOwnProperty.call(o, k);

/** @param {unknown} p @returns {p is Process} */
export function isProcess(p) {
    return typeof p === "string" && PROCESSES.includes(/** @type {Process} */ (p));
}

// ── The film ───────────────────────────────────────────────────────────────────

/**
 * The exposed film's data, validated (fr: integer indices below cap, duplicates and dev frames dropped, order kept;
 * dev: integer indices below cap, sorted, each once — absent when empty), or null.
 * @param {unknown} raw the filmcam:film property (JSON string) or an already parsed object
 * @returns {FilmData | null}
 */
export function parseFilm(raw) {
    let d = raw;
    if (typeof raw === "string") {
        try {
            d = JSON.parse(raw);
        } catch {
            return null;
        }
    }
    if (typeof d !== "object" || d === null || Array.isArray(d)) return null;
    const o = /** @type {Record<string, any>} */ (d);
    if (o.v !== 1 || !isRollId(o.roll) || !Array.isArray(o.fr)) return null;
    const cap = Number.isInteger(o.cap) && o.cap > 0 && o.cap <= 64 ? o.cap : FILM_CAP;
    /** @type {number[]} */
    const dev = [];
    if (Array.isArray(o.dev)) for (const i of o.dev) if (Number.isInteger(i) && i >= 0 && i < cap && !dev.includes(i)) dev.push(i);
    dev.sort((a, b) => a - b);
    /** @type {number[]} */
    const fr = [];
    for (const i of o.fr) if (Number.isInteger(i) && i >= 0 && i < cap && !fr.includes(i) && !dev.includes(i)) fr.push(i);
    /** @type {FilmData} */
    const film = {
        v: 1, roll: o.roll, cap, shot: Number.isInteger(o.shot) ? o.shot : fr.length,
        by: typeof o.by === "string" ? o.by : "", byId: typeof o.byId === "string" ? o.byId : "",
        fr, m: typeof o.m === "string" ? o.m : "",
    };
    if (dev.length) film.dev = dev;
    return film;
}

/**
 * The per-frame code (e.g. 'n2' = Night view 2×) of frame index i, or '--'.
 * @param {string} m
 * @param {number} i
 */
export function frameCode(m, i) {
    const c = typeof m === "string" ? m.slice(2 * i, 2 * i + 2) : "";
    return c.length === 2 ? c : SKIPPED_CODE;
}

/** The mode of a per-frame code, or null ('--', unknown letters). @param {string} code @returns {string | null} */
export function modeOfCode(code) {
    const l = typeof code === "string" ? code[0] : undefined;
    return l !== undefined && hasOwn(MODE_OF_LETTER, l) ? MODE_OF_LETTER[l] : null;
}

/** 'As shot' for a mode (unknown → AS_SHOT_FALLBACK). @param {string | null} mode @returns {Process} */
export function asShotProcess(mode) {
    return mode !== null && hasOwn(AS_SHOT, mode) ? AS_SHOT[mode] : AS_SHOT_FALLBACK;
}

/**
 * Which film the table uses: the held exposed film, else the only one in the inventory, else a list.
 * @param {readonly InvSlot[]} slots
 * @param {number} selected the selected hotbar slot
 * @returns {{ kind: "held" | "only", slot: number } | { kind: "list", slots: number[] } | { kind: "none" }}
 *   none: the help page with the costs.
 */
export function chooseFilm(slots, selected) {
    const films = [];
    for (let k = 0; k < INVENTORY_SLOTS; k++) if (slots[k]?.typeId === EXPOSED_FILM) films.push(k);
    if (films.includes(selected)) return { kind: "held", slot: selected };
    if (films.length === 1) return { kind: "only", slot: films[0] };
    return films.length ? { kind: "list", slots: films } : { kind: "none" };
}

/**
 * The film found again for a commit: the captured slot if it still holds an exposed film of that roll, else the first
 * slot that does; -1 when it left the inventory.
 * @param {readonly InvSlot[]} slots
 * @param {number} preferred
 * @param {string} roll
 */
export function findFilm(slots, preferred, roll) {
    const isIt = (/** @type {number} */ k) => slots[k]?.typeId === EXPOSED_FILM && parseFilm(slots[k]?.film)?.roll === roll;
    if (Number.isInteger(preferred) && preferred >= 0 && preferred < INVENTORY_SLOTS && isIt(preferred)) return preferred;
    for (let k = 0; k < INVENTORY_SLOTS; k++) if (isIt(k)) return k;
    return -1;
}

// ── Costs, ingredients, capacity ───────────────────────────────────────────────

/**
 * Process counts and the ingredients they need: ceil(count / FRAMES_PER_PORTION) portions per process; cost slots with
 * the same alternatives are merged. Counts and needs follow PROCESSES / COSTS order.
 * @param {readonly { process: Process }[]} frames
 * @returns {{ counts: ProcessCount[], needs: Need[] }}
 */
export function costOf(frames) {
    /** @type {ProcessCount[]} */
    const counts = [];
    /** @type {Map<string, Need>} */
    const needs = new Map();
    for (const cost of COSTS) {
        const count = frames.filter((f) => f.process === cost.process).length;
        if (!count) continue;
        const portions = Math.ceil(count / FRAMES_PER_PORTION);
        counts.push({ process: cost.process, count, portions });
        for (const s of cost.slots) {
            const key = s.ids.join("|");
            const prev = needs.get(key);
            needs.set(key, { ids: s.ids, count: (prev ? prev.count : 0) + s.count * portions });
        }
    }
    return { counts, needs: [...needs.values()] };
}

/**
 * Empty slots among the 36 (a missing entry, or an amount ≤ 0).
 * @param {readonly InvSlot[]} slots
 */
export function emptySlots(slots) {
    let n = 0;
    for (let k = 0; k < INVENTORY_SLOTS; k++) {
        const s = slots[k];
        if (!s || !(s.amount > 0)) n++;
    }
    return n;
}

/**
 * Which slots the needs are taken from: per need, its ids in order (ink sac before black dye, blue dye before lapis),
 * and per id the smallest stacks first (so the most slots empty); then what is missing and how many slots empty.
 * @param {readonly InvSlot[]} slots
 * @param {readonly Need[]} needs
 * @returns {{ take: Take[], missing: Need[], freed: number }}
 */
export function allocate(slots, needs) {
    const left = [];
    for (let k = 0; k < INVENTORY_SLOTS; k++) {
        const s = slots[k];
        left.push(s && s.amount > 0 ? Math.floor(s.amount) : 0);
    }
    /** @type {Take[]} */
    const take = [];
    /** @type {Need[]} */
    const missing = [];
    for (const need of needs) {
        let rest = need.count;
        for (const id of need.ids) {
            if (rest <= 0) break;
            const order = [];
            for (let k = 0; k < INVENTORY_SLOTS; k++) if (left[k] > 0 && slots[k]?.typeId === id) order.push(k);
            order.sort((a, b) => left[a] - left[b] || a - b);
            for (const k of order) {
                if (rest <= 0) break;
                const n = Math.min(rest, left[k]);
                left[k] -= n;
                rest -= n;
                take.push({ slot: k, typeId: id, amount: n });
            }
        }
        if (rest > 0) missing.push({ ids: need.ids, count: rest });
    }
    const freed = new Set(take.filter((t) => left[t.slot] === 0).map((t) => t.slot)).size;
    return { take, missing, freed };
}

/**
 * The largest prefix of the planned frames that fits the capacity: k ≤ empty slots − reserved + slots the ingredients
 * for those k frames empty + 1 when they are all of the film's frames that have a record (the film empties and takes
 * the last snapshot).
 * @param {readonly PlannedFrame[]} planned
 * @param {{ live: readonly number[], slots: readonly InvSlot[], creative: boolean, reserved?: number, keepsFilm?: boolean }} ctx
 *   live: the film's frames that have a store record (a damaged one too: it keeps the film); reserved: empty slots
 *   that are spoken for (the item on the cursor comes back into one); keepsFilm: a camera's film, which never empties
 * @returns {Fit}
 */
export function fitPlan(planned, ctx) {
    const reserved = Number.isInteger(ctx.reserved) && /** @type {number} */ (ctx.reserved) > 0 ? /** @type {number} */ (ctx.reserved) : 0;
    const empty = emptySlots(ctx.slots);
    for (let k = planned.length; k >= 0; k--) {
        const develop = planned.slice(0, k);
        const { counts, needs } = costOf(develop);
        const charged = ctx.creative ? [] : needs;
        const { take, missing, freed } = allocate(ctx.slots, charged);
        const devSet = new Set(develop.map((f) => f.i));
        const filmEmpties = !ctx.keepsFilm && k > 0 && ctx.live.every((i) => devSet.has(i));
        // the reserved slots come off the total (not off the empty ones alone): a slot the ingredients free counts too
        if (k === 0 || k <= empty + freed + (filmEmpties ? 1 : 0) - reserved) {
            return { develop, counts, needs: charged, take, missing, affordable: missing.length === 0, filmEmpties };
        }
    }
    throw new Error("darkroom: unreachable"); // k = 0 always fits
}

// ── The page (D1) ──────────────────────────────────────────────────────────────

/**
 * Page D1: the plan for a film with the player's current choice (default 'As shot', every live frame).
 * Buttons: [Develop snapshots: N] when affordable (N capacity-limited); when 'As shot' is unaffordable, the one-tap
 * fallbacks for every planned frame — [Develop in Full color] when colour is affordable (a Night-view or Thermal frame
 * makes 'As shot' need a Night or Infrared Developer), then [Develop in Black & White] when B/W is (both may show,
 * colour first; a film of plain frames only has no colour fallback: 'As shot' is colour there); [Change process or
 * frames]; [View negatives]. A film whose every frame is blank (no record at all) offers only [Discard the film]; a
 * film with nothing to develop whose damaged frames still have their records (`kept`) only [View negatives] — never
 * the discard, which would delete those records; a Visitor only [View negatives]; so does a player whose own develop job is still in the queue
 * (`developing`: one job per player, a [Develop] would only be refused — the page says 'Developing… wait for the
 * snapshots' instead). Creative pays nothing, so 'As shot' is always affordable there and no fallback shows.
 * A camera's film (`camera`): the film never empties, no [Discard the film], its blank frames are counted but never
 * dropped; with nothing to develop now the page says so (`nothing`) and offers [View negatives] (the camera's frames).
 * Frames still being exposed (`isPending`) are planned like stored ones (see the header).
 * @param {{
 *   film: FilmData, filmSlot: number, hasFrame: (i: number) => boolean, slots: readonly InvSlot[],
 *   creative?: boolean, visitor?: boolean, choice?: { process?: Choice, frames?: readonly number[] | null },
 *   isDamaged?: (i: number) => boolean, developing?: boolean, camera?: boolean, isPending?: (i: number) => boolean,
 * }} o isDamaged: a stored frame whose record is known not to decode (never planned, never charged, kept); isPending:
 *   a frame without a record yet whose capture is still in the work queue
 * @returns {DarkroomPage}
 */
export function planDarkroom(o) {
    const film = o.film;
    const camera = o.camera === true;
    const isDamaged = typeof o.isDamaged === "function" ? o.isDamaged : () => false;
    const isPending = typeof o.isPending === "function" ? o.isPending : () => false;
    /** A record, or a capture that will store one before a develop job queued now starts. @param {number} i */
    const has = (i) => o.hasFrame(i) || isPending(i);
    const stored = film.fr.filter(has);
    const damaged = stored.filter((i) => isDamaged(i));
    const live = stored.filter((i) => !isDamaged(i));
    const blank = film.fr.filter((i) => !has(i));
    const process = o.choice?.process !== undefined && CHOICES.includes(o.choice.process) ? o.choice.process : "as_shot";
    const sel = o.choice?.frames ? new Set(o.choice.frames) : null;
    const planned = live.filter((i) => !sel || sel.has(i)).map((i) => plannedFrame(film, i, process));
    const creative = !!o.creative, visitor = !!o.visitor, developing = !visitor && o.developing === true;
    // the film empties (and takes the last snapshot) only when every frame with a record is developed: a damaged
    // frame stays on it; a camera's film never empties
    const ctx = { live: stored, slots: o.slots, creative, keepsFilm: camera };
    const fit = fitPlan(planned, ctx);
    /** The one-tap fallback in one process for every planned frame, when it is affordable. @param {Process} p */
    const fallback = (p) => {
        const f = fitPlan(planned.map((x) => ({ ...x, process: p })), ctx);
        return f.affordable && f.develop.length ? f : null;
    };
    let color = null, bw = null;
    if (!visitor && !developing && process === "as_shot" && planned.length && !fit.affordable) {
        color = fallback("color");
        bw = fallback("bw");
    }
    const allBlank = !camera && stored.length === 0;
    const nothing = camera && live.length === 0;
    // nothing to develop, yet records exist (every stored frame is known damaged): they are kept, not discarded
    const kept = live.length === 0 && stored.length > 0;
    /** @type {DarkroomPage["buttons"]} */
    let buttons;
    if (visitor || developing || nothing || kept) buttons = ["negatives"];
    else if (live.length === 0) buttons = ["discard"]; // every frame blank: no record is left under the film
    else {
        buttons = [];
        if (fit.affordable && fit.develop.length) buttons.push("develop");
        if (color) buttons.push("color");
        if (bw) buttons.push("bw");
        buttons.push("change", "negatives");
    }
    return {
        ...fit, roll: film.roll, by: film.by, m: film.m, filmSlot: o.filmSlot, frames: film.fr.length, live, blank, damaged,
        allBlank, developing, camera, nothing, choice: { process, frames: sel ? [...sel] : null }, planned,
        room: fit.develop.length < planned.length ? fit.develop.length : null, creative, visitor, color, bw, buttons, kept,
    };
}

/**
 * @param {FilmData} film
 * @param {number} i
 * @param {Choice} choice
 * @returns {PlannedFrame}
 */
function plannedFrame(film, i, choice) {
    const code = frameCode(film.m, i);
    const mode = modeOfCode(code);
    return { i, process: choice === "as_shot" ? asShotProcess(mode) : choice, mode, code };
}

// ── [Change process or frames] ─────────────────────────────────────────────────

/**
 * The ModalForm: exactly one dropdown (CHOICES) and one toggle per remaining (non-blank) frame ('Frame 3 ∙ Night view
 * ∙ 2×': i + 1, mode, the zoom letter of code), each on while it is selected.
 * @param {DarkroomPage} page
 */
export function changeForm(page) {
    const sel = page.choice.frames ? new Set(page.choice.frames) : null;
    return {
        choices: CHOICES,
        choice: CHOICES.indexOf(page.choice.process),
        frames: page.live.map((i) => {
            const code = frameCode(page.m, i);
            return { i, number: i + 1, code, mode: modeOfCode(code), on: !sel || sel.has(i) };
        }),
    };
}

/**
 * Validates a ModalForm answer: formValues = [dropdown index, …one boolean per toggle]. A stale or forged answer
 * (wrong length, an index out of range, NaN, a non-boolean toggle) is refused.
 * @param {{ frames: readonly { i: number }[] }} form
 * @param {unknown} formValues
 * @returns {{ ok: true, choice: PlanChoice } | { ok: false }}
 */
export function parseChangeAnswer(form, formValues) {
    if (!Array.isArray(formValues) || formValues.length !== 1 + form.frames.length) return { ok: false };
    const d = formValues[0];
    if (!Number.isInteger(d) || d < 0 || d >= CHOICES.length) return { ok: false };
    const frames = [];
    for (let k = 0; k < form.frames.length; k++) {
        const t = formValues[1 + k];
        if (typeof t !== "boolean") return { ok: false };
        if (t) frames.push(form.frames[k].i);
    }
    return { ok: true, choice: { process: CHOICES[d], frames } };
}

// ── Develop, then commit ───────────────────────────────────────────────────────

/**
 * The develop job behind a D1 button ('develop', or the fallbacks 'color' and 'bw'), or null when the page doesn't
 * offer it.
 * @param {DarkroomPage} page
 * @param {DevelopButton} button
 * @returns {DevelopJob | null}
 */
export function developJob(page, button) {
    if (!page.buttons.includes(button)) return null;
    const fit = button === "bw" ? page.bw : button === "color" ? page.color : page;
    if (!fit || !fit.develop.length) return null;
    return { roll: page.roll, filmSlot: page.filmSlot, frames: fit.develop.map((f) => ({ i: f.i, process: f.process })) };
}

/** @param {DevelopJob | null} a @param {DevelopJob | null} b */
export function samePlan(a, b) {
    if (!a || !b || a.roll !== b.roll || a.frames.length !== b.frames.length) return false;
    return a.frames.every((f, k) => f.i === b.frames[k].i && f.process === b.frames[k].process);
}

/**
 * The quick re-validation when a develop button is pressed: the page rebuilt from fresh reads must offer the same
 * job (same frames, same processes); then the job is queued.
 * @param {DarkroomPage} shown the page the player answered
 * @param {DarkroomPage | null} fresh the same page rebuilt now (null: the film is gone)
 * @param {DevelopButton} button
 * @returns {{ ok: true, job: DevelopJob } | { ok: false, msg: string }}
 */
export function pressDevelop(shown, fresh, button) {
    const job = developJob(shown, button);
    const now = fresh ? developJob(fresh, button) : null;
    return job && now && samePlan(job, now) ? { ok: true, job: now } : { ok: false, msg: MSG.changed };
}

/**
 * The commit's re-validation and plan (one system.run tick when the develop job finishes). Fails — nothing consumed,
 * the results discarded, 'Something changed: nothing was developed' — when the film is gone or no longer lists a
 * planned frame, the player may no longer develop, every planned frame turned blank, an ingredient is missing, or
 * the capacity no longer holds. A planned frame whose record vanished is blank now: skipped, costs recomputed.
 * The capacity keeps fresh.carried slots free (the item on the cursor comes back into the inventory when the screen
 * closes; with no room vanilla drops it — a carried snapshot, film or camera on the ground, decision 14).
 * Deliver in order; if an 'add' leaves a leftover (F18; not expected after this same-tick capacity check), skip the
 * 'film' entry too: those frames stay on the film and commitTail() keeps them.
 * @param {DevelopJob} job
 * @param {Fresh} fresh
 * @returns {{ ok: false, reason: "film" | "rights" | "frames" | "blank" | "ingredients" | "capacity", msg: string } | {
 *   ok: true, roll: string, filmSlot: number, frames: { i: number, process: Process }[], consume: Take[],
 *   deliver: { i: number, process: Process, typeId: string, to: "add" | "film" }[], filmEmpties: boolean, blank: number[],
 * }}
 *   consume: the ingredients, taken first; deliver: one snapshot per frame — 'add' = addItem, 'film' = the last one
 *   replaces the emptied film in filmSlot; blank: the film's blank indices, dropped from the film by commitTail().
 */
export function planCommit(job, fresh) {
    const fail = (/** @type {"film" | "rights" | "frames" | "blank" | "ingredients" | "capacity"} */ reason) => ({ ok: /** @type {const} */ (false), reason, msg: MSG.changed });
    const film = fresh.film;
    if (!film || film.roll !== job.roll || fresh.filmSlot < 0) return fail("film");
    if (fresh.visitor || fresh.spectator) return fail("rights");
    if (!job.frames.every((f) => film.fr.includes(f.i))) return fail("frames");
    const frames = job.frames.filter((f) => fresh.hasFrame(f.i));
    if (!frames.length) return fail("blank");
    const camera = fresh.camera === true;
    const live = film.fr.filter((i) => fresh.hasFrame(i));
    const blank = camera ? [] : film.fr.filter((i) => !fresh.hasFrame(i));
    const planned = frames.map((f) => ({ ...f, mode: null, code: SKIPPED_CODE }));
    const fit = fitPlan(planned, { live, slots: fresh.slots, creative: !!fresh.creative, reserved: fresh.carried, keepsFilm: camera });
    if (fit.develop.length === frames.length && !fit.affordable) return fail("ingredients");
    if (fit.develop.length < frames.length) {
        // the capacity check uses the full consumption; tell a missing ingredient apart from a lack of room
        const full = costOf(frames);
        if (!fresh.creative && allocate(fresh.slots, full.needs).missing.length) return fail("ingredients");
        return fail("capacity");
    }
    const last = frames.length - 1;
    return {
        ok: true, roll: job.roll, filmSlot: fresh.filmSlot, frames, consume: fit.take,
        deliver: frames.map((f, k) => ({ i: f.i, process: f.process, typeId: SNAPSHOT_IDS[f.process], to: fit.filmEmpties && k === last ? "film" : "add" })),
        filmEmpties: fit.filmEmpties, blank,
    };
}

/**
 * After the snapshots were delivered: how the film changes and what the store deletes, as ordered effects.
 * The developed (delivered) and blank indices leave the film's fr, and their m codes become '--' (m stays indexed by
 * frame index). An emptied film disappears (decision 11): it was replaced by its last snapshot, or is removed; its roll
 * record and any remaining frames of the roll are deleted. Only delivered frames are deleted from the store.
 * @param {FilmData} film the film as found at the commit
 * @param {{ roll: string, filmSlot: number, deliver: { i: number, to: "add" | "film" }[], blank: readonly number[] }} plan
 * @param {Iterable<number>} delivered the indices whose snapshot is in the inventory now
 * @returns {{
 *   film: { fr: number[], m: string } | null, removeFilm: boolean, deleteFrames: number[], deleteRoll: boolean,
 *   developed: number, effects: ({ type: "film", slot: number, fr: number[], m: string } | { type: "removeFilm", slot: number }
 *     | { type: "deleteFrames", roll: string, frames: number[] } | { type: "deleteRoll", roll: string }
 *     | { type: "sound", id: string } | { type: "chat", key: string, args: string[] })[],
 * }}
 */
export function commitTail(film, plan, delivered) {
    const planned = new Set(plan.deliver.map((d) => d.i));
    const got = new Set([...delivered].filter((i) => planned.has(i)));
    const replaced = plan.deliver.some((d) => d.to === "film" && got.has(d.i));
    const drop = new Set([...got, ...plan.blank]);
    const fr = film.fr.filter((i) => !drop.has(i));
    let m = film.m;
    for (const i of drop) if (2 * i < m.length) m = setCode(m, i, SKIPPED_CODE);
    const emptied = replaced || fr.length === 0;
    const removeFilm = !replaced && fr.length === 0;
    const deleteFrames = [...got].sort((a, b) => a - b);
    /** @type {ReturnType<typeof commitTail>["effects"]} */
    const effects = [];
    if (removeFilm) effects.push({ type: "removeFilm", slot: plan.filmSlot });
    else if (!replaced) effects.push({ type: "film", slot: plan.filmSlot, fr, m });
    if (emptied) effects.push({ type: "deleteRoll", roll: plan.roll });
    else if (deleteFrames.length) effects.push({ type: "deleteFrames", roll: plan.roll, frames: deleteFrames });
    if (got.size) effects.push({ type: "sound", id: DONE_SOUND }, { type: "chat", key: MSG.done, args: [String(got.size)] });
    return { film: emptied ? null : { fr, m }, removeFilm, deleteFrames, deleteRoll: emptied, developed: got.size, effects };
}

/**
 * After the snapshots of a CAMERA's film were delivered (v0.2): the delivered frames are marked developed on the camera
 * (CamFilm.dev, read-modify-write by the engine: core/item_data.js withDev) and their store records deleted — never the
 * roll, the camera keeps shooting onto it. Frames whose snapshot did not arrive stay undeveloped and stored.
 * @param {{ roll: string, filmSlot: number, deliver: { i: number }[] }} plan filmSlot: the camera's slot at the commit
 * @param {Iterable<number>} delivered the indices whose snapshot is in the inventory now
 * @returns {{
 *   developed: number, dev: number[], effects: ({ type: "camDev", slot: number, roll: string, dev: number[] }
 *     | { type: "deleteFrames", roll: string, frames: number[] } | { type: "sound", id: string }
 *     | { type: "chat", key: string, args: string[] })[],
 * }} dev: the frames to add to the camera's dev
 */
export function camCommitTail(plan, delivered) {
    const planned = new Set(plan.deliver.map((d) => d.i));
    const dev = [...new Set([...delivered].filter((i) => planned.has(i)))].sort((a, b) => a - b);
    /** @type {ReturnType<typeof camCommitTail>["effects"]} */
    const effects = [];
    if (dev.length) {
        effects.push({ type: "camDev", slot: plan.filmSlot, roll: plan.roll, dev });
        effects.push({ type: "deleteFrames", roll: plan.roll, frames: dev });
        effects.push({ type: "sound", id: DONE_SOUND }, { type: "chat", key: MSG.done, args: [String(dev.length)] });
    }
    return { developed: dev.length, dev, effects };
}

/**
 * [Discard the film] (every frame blank), re-validated: the film is found again, still of that roll, NONE of its frames
 * has a store record, and the player may develop. Then the engine removes the film item and deletes its roll. A frame
 * whose record exists refuses it whether it can be developed or not (fresh.isDamaged is not asked): a record this
 * version cannot decode may be a newer version's, and the discard would delete it with the roll.
 * @param {string} roll
 * @param {Fresh} fresh
 * @returns {{ ok: true, removeFilm: number, deleteRoll: string } | { ok: false, msg: string }}
 */
export function planDiscard(roll, fresh) {
    const film = fresh.film;
    if (!film || film.roll !== roll || fresh.filmSlot < 0 || fresh.visitor || fresh.spectator) return { ok: false, msg: MSG.changed };
    if (film.fr.some((i) => fresh.hasFrame(i))) return { ok: false, msg: MSG.changed };
    return { ok: true, removeFilm: fresh.filmSlot, deleteRoll: roll };
}

/**
 * The snapshot's filmcam:snap object (spec §1): {v:1, p, roll, fr, dev:{by, byId, day}, h}. codec.encodeSnapshotP2()
 * asserts it and fits the picture next to it (≤ 12,000 bytes together; v0.1's encodeSnapshot: ≤ 8,000) before writing.
 * @param {{ process: Process, roll: string, i: number, header: Record<string, any>, by: string, byId: string, day: number }} o
 */
export function snapshotSnap(o) {
    return { v: 1, p: o.process, roll: o.roll, fr: o.i, dev: { by: o.by, byId: o.byId, day: o.day }, h: o.header };
}
