// The viewfinder's write-ahead player marker and its restore plan (spec §2 "Raise effects", "restore", "Safety
// nets", "Death path") — pure (no Minecraft imports), unit-tested in tests/unit/marker.test.mjs.
//
// Marker = player dynamic property MARKER_KEY, one JSON object, written ONCE at the raise before any change is made
// (step 1), listing everything the raise is about to change; t (the raise tick) is the session nonce:
//   {"v":1,"t":tick,"camId":id,"locks":[planned],"hud":[planned],"title":1,"fov":1,"cam":1,
//    "nv":{"own":0|1,"at":tick|null,"prev":null|{"d","a","t"}},"fog":0,"dead":0}
//  * locks: the InputPermissionCategory values the raise disables — only those enabled at the raise (Movement 2,
//    Jump 6, Sneak 5, in that order). hud: the HudElement values it hides — every element not already hidden, never
//    TouchControls (3).
//  * nv: the night-vision state of core/nv_policy.js (rewritten while raised when it changes). fog is reserved
//    (v0.1 uses no fog, the restore ignores it). dead = 1 after a death path.
//  * Each restore step is a no-op for anything never applied, so a crash between the write and a change is harmless.
//
// restore(marker, {keep}) — the plan, in reverse order of the raise; every step idempotent and in its own try/catch:
//   1 cam → camClear (camera.clear(); it does not clear the FOV, F26)
//   2 fov → fovClear (camera.setFov() with no argument = FOV clear, F26; on a throw runCommand(FOV_CLEAR_COMMAND))
//   3 night vision per the policy (nv_policy.exitNight: remove only ours; re-add the player's own remainder unless dead)
//   4 title → titleClear (setTitle('§r', {0, 1, 0}); '' or /title clear leave the overlay binding on, F4)
//   5 hud → hudReset of exactly our list (never resetHudElementsVisibility(): another add-on's hide survives, F27)
//   6 locks → unlock only the categories listed, last locked first (F27: lock bits restore in reverse) — never a
//     blind unlock: a category not listed, or not one we can lock, is never re-enabled
//   7 sound item.spyglass.stop_using, then markerDelete unless keep.
// Death path: markerWrite(dead = 1) first, then only the client steps (cam, fov, title, hud, locks); no night vision
// (never re-add the previous effect), no sound, the marker is kept for the spawn passes.
//
// restoreIfStale(player state, {keep}) — the one entry point of the safety nets: skip a dead player (the marker
// waits for the respawn); skip a live session whose nonce equals marker.t; a live session whose marker is missing or
// unreadable ends from its in-memory copy; a stored marker of another nonce under a live session is restored and the
// session ends; no session → restore the stored marker. An unreadable marker is never guessed at: only the title code
// is cleared. Callers: playerSpawn at +2 ticks with keep and at +40 without keep, worldLoad / script start (scan all
// players), the 20-tick watchdog.

import { exitNight, nvInit } from "./nv_policy.js";

export const MARKER_KEY = "filmcam:vf";
export const MARKER_VERSION = 1;

/** InputPermissionCategory values (@minecraft/server 2.8.0). */
export const LOCK_MOVEMENT = 2;
export const LOCK_SNEAK = 5;
export const LOCK_JUMP = 6;
/** The categories a raise disables, in the order it disables them (spec step 2). */
export const RAISE_LOCKS = Object.freeze([LOCK_MOVEMENT, LOCK_JUMP, LOCK_SNEAK]);
/** Every category the add-on may ever lock (incl. the optional MoveForward…MoveRight variant, 9–12, §2). */
export const KNOWN_LOCKS = Object.freeze([LOCK_MOVEMENT, LOCK_SNEAK, LOCK_JUMP, 9, 10, 11, 12]);

/** HudElement values 0…12 (PaperDoll … ItemText). */
export const HUD_ALL = Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
/** Never hidden: on touch it holds the only way out (Sneak / Jump). */
export const HUD_TOUCH_CONTROLS = 3;

export const FOV_CLEAR_COMMAND = "camera @s fov_clear";
export const SOUND_LOWER = "item.spyglass.stop_using";
/** playerSpawn passes: +2 ticks with keep (a client still loading may miss commands), +40 without. */
export const SPAWN_PASS_KEEP = 2;
export const SPAWN_PASS_FINAL = 40;

/** @typedef {import("./nv_policy.js").NvState} NvState */
/** @typedef {import("./nv_policy.js").NvPrev} NvPrev */
/** @typedef {import("./nv_policy.js").NvReading} NvReading */
/** @typedef {import("./nv_policy.js").NvEffect} NvEffect */
/**
 * @typedef {Object} Marker
 * @property {1} v
 * @property {number} t the raise tick = the session nonce
 * @property {string} camId
 * @property {number[]} locks
 * @property {number[]} hud
 * @property {0 | 1} title
 * @property {0 | 1} fov
 * @property {0 | 1} cam
 * @property {NvState} nv
 * @property {0} fog reserved
 * @property {0 | 1} dead
 */
/**
 * Restore steps (the engine executes them in order, each in its own try/catch):
 * @typedef {{op: "camClear"}
 *   | {op: "fovClear", fallback: string}
 *   | NvEffect
 *   | {op: "titleClear"}
 *   | {op: "hudReset", elements: number[]}
 *   | {op: "unlock", category: number}
 *   | {op: "sound", id: string}
 *   | {op: "markerWrite", marker: Marker}
 *   | {op: "markerDelete"}} RestoreStep
 */
/** @typedef {{t: number, marker: Marker}} LiveSession  the in-memory session (its nonce and its copy of the marker) */
/**
 * @typedef {Object} StaleInput
 * @property {unknown} raw player.getDynamicProperty(MARKER_KEY) (undefined = no marker)
 * @property {number} health current health (≤ 0 = dead)
 * @property {LiveSession | null | undefined} [session]
 * @property {NvReading | null | undefined} [nv] getEffect('night_vision') now
 * @property {number} now system.currentTick
 */
/** @typedef {"none" | "dead" | "live" | "restore" | "endSession"} StaleAction */

/**
 * The categories to lock: those of RAISE_LOCKS enabled right now (exactly the planned locks).
 * @param {{movement?: boolean, jump?: boolean, sneak?: boolean}} enabled isPermissionCategoryEnabled per category
 * @returns {number[]}
 */
export function plannedLocks(enabled) {
    /** @type {number[]} */
    const out = [];
    if (enabled.movement === true) out.push(LOCK_MOVEMENT);
    if (enabled.jump === true) out.push(LOCK_JUMP);
    if (enabled.sneak === true) out.push(LOCK_SNEAK);
    return out;
}

/**
 * The HUD elements to hide: every element not already hidden, except TouchControls.
 * @param {Iterable<number>} hidden getHiddenHudElements()
 * @returns {number[]}
 */
export function plannedHud(hidden) {
    const h = new Set(hidden);
    return HUD_ALL.filter((e) => e !== HUD_TOUCH_CONTROLS && !h.has(e));
}

/**
 * The marker a raise writes before its first change.
 * @param {{t: number, camId: string, locks: number[], hud: number[], nv?: NvState}} p
 * @returns {Marker}
 */
export function planMarker(p) {
    return {
        v: MARKER_VERSION, t: p.t, camId: p.camId, locks: p.locks.slice(), hud: p.hud.slice(),
        title: 1, fov: 1, cam: 1, nv: p.nv ? copyNv(p.nv) : nvInit(), fog: 0, dead: 0,
    };
}

/** @param {NvState} nv @returns {NvState} */
function copyNv(nv) {
    return { own: nv.own, at: nv.at, prev: nv.prev ? { d: nv.prev.d, a: nv.prev.a, t: nv.prev.t } : null };
}

/** The JSON stored under MARKER_KEY (fixed key order). @param {Marker} m @returns {string} */
export function serializeMarker(m) {
    return JSON.stringify({
        v: m.v, t: m.t, camId: m.camId, locks: m.locks, hud: m.hud, title: m.title, fov: m.fov, cam: m.cam,
        nv: { own: m.nv.own, at: m.nv.at, prev: m.nv.prev }, fog: 0, dead: m.dead,
    });
}

/** @param {unknown} v @returns {0 | 1} */
const flag = (v) => (v === 1 ? 1 : 0);

/**
 * @param {unknown} v
 * @param {(n: number) => boolean} ok
 * @returns {number[]}
 */
function intList(v, ok) {
    if (!Array.isArray(v)) return [];
    /** @type {number[]} */
    const out = [];
    for (const n of v) if (Number.isInteger(n) && ok(n) && !out.includes(n)) out.push(n);
    return out;
}

/** @param {unknown} v @returns {NvState} */
function parseNv(v) {
    if (!v || typeof v !== "object") return nvInit();
    const o = /** @type {Record<string, unknown>} */ (v);
    const at = typeof o.at === "number" && Number.isFinite(o.at) ? o.at : null;
    /** @type {NvPrev | null} */
    let prev = null;
    if (o.prev && typeof o.prev === "object") {
        const p = /** @type {Record<string, unknown>} */ (o.prev);
        if (typeof p.d === "number" && Number.isFinite(p.d) && Number.isInteger(p.a) && /** @type {number} */ (p.a) >= 0
            && typeof p.t === "number" && Number.isFinite(p.t)) {
            prev = { d: p.d, a: /** @type {number} */ (p.a), t: p.t };
        }
    }
    return { own: flag(o.own), at, prev };
}

/**
 * The stored marker, sanitized, or null when it is missing or unreadable (bad JSON, another version, no valid t).
 * Sanitizing never invents a change: unknown lock categories, TouchControls and out-of-range HUD values are dropped,
 * missing flags read 0.
 * @param {unknown} raw a JSON string (or an already parsed object)
 * @returns {Marker | null}
 */
export function parseMarker(raw) {
    /** @type {unknown} */
    let o = raw;
    if (typeof raw === "string") {
        try {
            o = JSON.parse(raw);
        } catch {
            return null;
        }
    }
    if (!o || typeof o !== "object" || Array.isArray(o)) return null;
    const m = /** @type {Record<string, unknown>} */ (o);
    if (m.v !== MARKER_VERSION || !Number.isInteger(m.t) || /** @type {number} */ (m.t) < 0) return null;
    return {
        v: MARKER_VERSION,
        t: /** @type {number} */ (m.t),
        camId: typeof m.camId === "string" ? m.camId : "",
        locks: intList(m.locks, (n) => KNOWN_LOCKS.includes(n)),
        hud: intList(m.hud, (n) => n >= 0 && n <= 12 && n !== HUD_TOUCH_CONTROLS),
        title: flag(m.title), fov: flag(m.fov), cam: flag(m.cam),
        nv: parseNv(m.nv), fog: 0, dead: flag(m.dead),
    };
}

/** A copy with another NV state. @param {Marker} m @param {NvState} nv @returns {Marker} */
export function withNv(m, nv) {
    return { ...m, locks: m.locks.slice(), hud: m.hud.slice(), nv: copyNv(nv) };
}

/** A copy without one lock category (someone else changed it: restore must never touch it). @param {Marker} m @param {number} category @returns {Marker} */
export function withoutLock(m, category) {
    return { ...m, locks: m.locks.filter((c) => c !== category), hud: m.hud.slice(), nv: copyNv(m.nv) };
}

/** A copy with dead = 1. @param {Marker} m @returns {Marker} */
export function withDead(m) {
    return { ...m, locks: m.locks.slice(), hud: m.hud.slice(), nv: copyNv(m.nv), dead: 1 };
}

/**
 * The restore plan of a marker (see the header).
 * @param {Marker} m
 * @param {{keep?: boolean, death?: boolean, nv?: NvReading | null, now?: number}} [opts]
 *   keep: leave the marker; death: the death path; nv: the current getEffect reading; now: system.currentTick
 * @returns {RestoreStep[]}
 */
export function planRestore(m, opts = {}) {
    const death = opts.death === true;
    /** @type {RestoreStep[]} */
    const steps = [];
    if (death) steps.push({ op: "markerWrite", marker: withDead(m) });
    if (m.cam) steps.push({ op: "camClear" });
    if (m.fov) steps.push({ op: "fovClear", fallback: FOV_CLEAR_COMMAND });
    if (!death) steps.push(...exitNight(opts.nv, m.nv, opts.now ?? m.t, m.dead === 1));
    if (m.title) steps.push({ op: "titleClear" });
    if (m.hud.length) steps.push({ op: "hudReset", elements: m.hud.slice() });
    for (let i = m.locks.length - 1; i >= 0; i--) steps.push({ op: "unlock", category: m.locks[i] });
    if (!death) {
        steps.push({ op: "sound", id: SOUND_LOWER });
        if (opts.keep !== true) steps.push({ op: "markerDelete" });
    }
    return steps;
}

/** The death path: dead = 1 written, client steps only, marker kept. @param {Marker} m @returns {RestoreStep[]} */
export function deathPlan(m) {
    return planRestore(m, { death: true });
}

/**
 * An unreadable marker: nothing in it can be trusted, so only our title code is cleared (never a blind unlock).
 * @param {boolean} [keep]
 * @returns {RestoreStep[]}
 */
export function damagedPlan(keep = false) {
    /** @type {RestoreStep[]} */
    const steps = [{ op: "titleClear" }];
    if (!keep) steps.push({ op: "markerDelete" });
    return steps;
}

/**
 * The safety nets' one entry point (see the header).
 * @param {StaleInput} s
 * @param {{keep?: boolean}} [opts]
 * @returns {{action: StaleAction, steps: RestoreStep[], endSession: boolean}}
 */
export function restoreIfStale(s, opts = {}) {
    const keep = opts.keep === true;
    if (!(s.health > 0)) return { action: "dead", steps: [], endSession: false };
    const present = s.raw !== undefined && s.raw !== null;
    const m = present ? parseMarker(s.raw) : null;
    const session = s.session ?? null;
    const ro = { keep, nv: s.nv, now: s.now };
    if (session) {
        if (m && m.t === session.t) return { action: "live", steps: [], endSession: false };
        // the marker is gone or unreadable: the session ends from its own copy; another nonce: the stored one wins
        const base = m ?? session.marker;
        return { action: "endSession", steps: planRestore(base, { ...ro, keep: false }), endSession: true };
    }
    if (!present) return { action: "none", steps: [], endSession: false };
    if (!m) return { action: "restore", steps: damagedPlan(keep), endSession: false };
    return { action: "restore", steps: planRestore(m, ro), endSession: false };
}

/**
 * /filmcam:fix for a caller with no live session: exactly restore(marker); without a marker only our title code.
 * @param {unknown} raw
 * @param {NvReading | null | undefined} nv
 * @param {number} now
 * @returns {RestoreStep[]}
 */
export function fixPlan(raw, nv, now) {
    if (raw === undefined || raw === null) return [{ op: "titleClear" }];
    const m = parseMarker(raw);
    return m ? planRestore(m, { nv, now }) : damagedPlan(false);
}

/**
 * The playerSpawn passes (initial and respawn).
 * @param {number} spawnTick
 * @returns {{at: number, keep: boolean}[]}
 */
export function spawnPasses(spawnTick) {
    return [{ at: spawnTick + SPAWN_PASS_KEEP, keep: true }, { at: spawnTick + SPAWN_PASS_FINAL, keep: false }];
}
