// The viewfinder reducer (spec §2 "Viewfinder", §3, §4, §5; decisions 13–14) — pure (no Minecraft imports),
// unit-tested in tests/unit/viewfinder.test.mjs.
//
// step(state, event) → {state, effects[]}. The engine (scripts/engine/*) owns one state per player, feeds it events
// and executes the returned effects IN ORDER, each in its own try/catch. Nothing here reads the world.
//
// States: IDLE {s: "idle", sneakAt, why?} and RAISED {s: "raised", t, camId, mode, zoom, tele, anchor, shutterFrom, marker,
// sneakAt}.
//  * t = the raise tick = the session nonce (marker.t); marker = the in-memory copy of the player marker, always
//    equal to what was last written (core/marker.js).
//  * tele = the telephoto ladder (4×/8×) is allowed (shipped and the world setting on); a zoom of 4 or 8 is the
//    telephoto camera. CAPTURING is NOT a state: the work queue owns it (a capture finishes after a lower).
//  * sneakAt = the "lowered by Sneak" mark: the tick of the last Sneak lower, kept — through raises (RAISED carries it)
//    and every other lower — until the player's NEXT Sneak press while lowered clears it. While it is live, Sneak + Aim
//    raises instead of opening the menu (core/press.js reads it through sneakLowerTick()): the touch Sneak button is a
//    toggle, so the tap that lowered left the player crouched, and the client re-asserts isSneaking (retail walk
//    1.26.70.3; a 20-tick window here made every later Aim / Shoot open the menu). A stale mark is harmless: it only
//    matters while the player is sneaking, and sneaking again takes a Sneak press, which clears it. why (IDLE after a
//    lower) = the exit reason ("death" for the death path): diagnostics only (the engine's E2E trace).
//
// Events (type):
//  raise {tick, camId, camIdNew?, mode, zoom?, keepZoom?, tele?, anchor, locksEnabled, hiddenHud, nv, firstEver?}
//        — canRaise (core/standing.js) already passed in the deferred handler. Zoom resets to 1× unless keepZoom
//        (the R5 fallback uses the camera's stored zoom).
//  shutter {tick}            — a counted press while raised (core/press.js); ignored for SHUTTER_GUARD_TICKS after
//                              the raise; the engine then runs §6 (busy checks, film, store, capture job).
//  zoom {tick, delta}        — joystick y± (core/inputmap.js); the ladder ends do nothing.
//  mode {tick, delta, nv}    — joystick x±; plain → night → thermal, wrapping.
//  button {tick, button, nv} — playerButtonInput Pressed: "sneak" lowers (and sets the mark), "jump" lowers. Jump only
//                              lowers (decision 13): the menu never opens from the viewfinder. IDLE: a "sneak" after the
//                              mark's tick clears the mark (nothing else happens); "jump" does nothing.
//  tick {tick, held?, location?, nv?} — the per-tick loop; dueChecks() says which readings to include this tick:
//                              held {typeId, cam (the slot's filmcam:cam DP), dim} every 5 ticks (a wrong item, camId
//                              or dimension lowers), location (+ dim) every tick (drift from the anchor > 0.35 / 0.6
//                              lowers with 'Camera lowered: you moved'); the title is re-sent every 100 ticks. nv =
//                              getEffect now, EVERY tick in a night mode: a held-check or drift lower can come in any
//                              tick, and its restore removes ours only by this reading (without it our 613-tick effect
//                              stayed on the player); the NV poll itself runs only on its due ticks (every 20).
//  nvPoll {tick, nv}         — the NV poll on its own (same as tick with only nv).
//  exit {tick, reason, nv}   — slot (hotbar change), drop (camera dropped), dimension, spectator, riding, release
//                              (/filmcam:release), fix (/filmcam:fix), error (the exception net), moved, hurt.
//  hurt {tick, damage, health, nv} — afterEvents.entityHurt on the raised player: damage ≤ 0 nothing; health ≤ 0 the
//                              death path; else lower with 'Camera lowered: you were hurt'.
//  die {tick}                — entityDie: the death path (marker.dead = 1, client steps only, marker kept).
//  foreignLock {tick, category, enabled, current?, nv} — playerInputPermissionCategoryChange while raised: enabled =
//                              the event's value, current = isPermissionCategoryEnabled(category) read in the handler.
//                              lockChangeAction() decides: ignore, or lower with the marker as it is — never a dropped
//                              category (our own lock changes fire this event too, so a drop could strand a lock).
//  settings {tick, tele}     — the telephoto setting changed; off drops 4×/8× to 2×.
//  commit / film {tick}      — a frame commit or a film change while raised: the status re-renders, never a lower.
//  breakBlock / attack       — guards (beforeEvents.playerBreakBlock by the photographer, beforeEvents.entityHurt
//                              whose damagingEntity is the raised player): cancel while raised.
//  leave                     — beforeEvents.playerLeave: drop the in-memory state only; the marker waits.
//
// Effects (op) — executed by the engine:
//  markerWrite {marker} / markerDelete         player DP MARKER_KEY (serializeMarker)
//  cameraInit {camId}                          write the new camera id into the held camera's filmcam:cam
//  lock {category} / unlock {category}         inputPermissions.setPermissionCategory(category, false / true)
//  clearVelocity                               player.clearVelocity()
//  hudHide {elements} / hudReset {elements}    onScreenDisplay.setHudVisibility(Hide / Reset, elements)
//  firstPerson                                 camera.setCamera('minecraft:first_person')
//  camClear                                    camera.clear()
//  setFov {fov, ease}                          camera.setFov({fov, easeOptions: {easeTime: ease, easeType: Linear}})
//  fovClear {fallback}                         camera.setFov(); on a throw runCommand(fallback)
//  title {code} / titleClear                   setTitle(code, VF_TITLE_OPTIONS) / setTitle('§r', TITLE_CLEAR_OPTIONS)
//  nvAdd {duration, amplifier, showParticles} / nvRemove   addEffect / removeEffect('night_vision')
//  thermal {on}                                start / stop the thermal markers for this viewer (core/thermal.js)
//  tele {zoom} / teleEnd                       telephoto dolly at zoom (entering: Ds = Draw) / back to first person
//  sound {id, pitch?}                          player.playSound (this player only)
//  status {hint?}                              re-render A's actionbar line via the arbiter: hint → the control hint
//                                              alone for a while, else the status alone (one line at a time)
//  message {key}                               a short actionbar message via the arbiter
//  firstHint                                   the first-raise chat line, by the input mode (filmcam:pref.seen)
//  shutter {mode, zoom}                        run the §6 shutter with this pose's mode and zoom
//  cameraWrite {camId, mode, zoom}             at lower(): store mode and zoom on the camera found by camId
//  rewindRetry                                 retry a pending rewind (§7: on every lowering)
//  cancel                                      set ev.cancel = true (guards; synchronous before-events)

import { ZOOM_EASE_S, isTele, normalizeZoom, zoomFov, zoomPitch, zoomStep } from "./zoom.js";
import { VF_CODE, VF_TITLE_RESEND_TICKS } from "./ui_codes.js";
import { drifted } from "./standing.js";
import { NV_POLL_TICKS, enterNight, exitNight, nvInit, pollNight, sameNv } from "./nv_policy.js";
import { deathPlan, planMarker, planRestore, plannedHud, plannedLocks, withNv } from "./marker.js";

export const CAMERA_ID = "filmcam:camera";
export const CAMERA_DP = "filmcam:cam";
/** The live modes, in joystick order (plain → night → thermal). */
export const MODES = Object.freeze(/** @type {Mode[]} */ (["plain", "night", "thermal"]));
/** Shutter presses are ignored this long after a raise. */
export const SHUTTER_GUARD_TICKS = 10;
/** The held-camera check runs every this many ticks while raised. */
export const SLOT_CHECK_TICKS = 5;
export const TITLE_RESEND_TICKS = VF_TITLE_RESEND_TICKS;
/** setFov ease at a raise (zoom steps use ZOOM_EASE_S). */
export const RAISE_FOV_EASE = 0.15;
export const SOUND_RAISE = "item.spyglass.use";
export const SOUND_ZOOM = "random.click";
export const MSG_HURT = "filmcam.msg.lowered.hurt";
export const MSG_MOVED = "filmcam.msg.lowered.moved";

/** @typedef {"plain" | "night" | "thermal"} Mode */
/** @typedef {{x: number, y: number, z: number, dim?: string}} Place */
/** @typedef {import("./marker.js").Marker} Marker */
/** @typedef {import("./marker.js").RestoreStep} RestoreStep */
/** @typedef {import("./nv_policy.js").NvReading} NvReading */
/** @typedef {import("./nv_policy.js").NvState} NvState */
/** @typedef {{s: "idle", sneakAt: number | null, why?: ExitReason | "death"}} IdleState  why: the last lower's reason (diagnostics) */
/**
 * @typedef {Object} RaisedState
 * @property {"raised"} s
 * @property {number} t the raise tick (session nonce)
 * @property {string} camId
 * @property {Mode} mode
 * @property {number} zoom
 * @property {boolean} tele the telephoto ladder is allowed
 * @property {Place} anchor the location at the raise
 * @property {number} shutterFrom the first tick a shutter press counts
 * @property {Marker} marker the in-memory copy of the written marker
 * @property {number | null} sneakAt the "lowered by Sneak" mark carried from IDLE (see the header)
 */
/** @typedef {IdleState | RaisedState} VfState */
/**
 * @typedef {{op: "cameraInit", camId: string}
 *   | {op: "lock", category: number}
 *   | {op: "clearVelocity"}
 *   | {op: "hudHide", elements: number[]}
 *   | {op: "firstPerson"}
 *   | {op: "setFov", fov: number, ease: number}
 *   | {op: "title", code: string}
 *   | {op: "thermal", on: boolean}
 *   | {op: "tele", zoom: number}
 *   | {op: "teleEnd"}
 *   | {op: "sound", id: string, pitch?: number}
 *   | {op: "status", hint?: boolean}
 *   | {op: "message", key: string}
 *   | {op: "firstHint"}
 *   | {op: "shutter", mode: Mode, zoom: number}
 *   | {op: "cameraWrite", camId: string, mode: Mode, zoom: number}
 *   | {op: "rewindRetry"}
 *   | {op: "cancel"}
 *   | RestoreStep} Effect
 */
/** @typedef {{typeId: string | undefined, cam: unknown, dim?: string}} Held  the main-hand slot read through its ContainerSlot */
/**
 * @typedef {{type: "raise", tick: number, camId: string, camIdNew?: boolean, mode?: string, zoom?: number,
 *     keepZoom?: boolean, tele?: boolean, anchor: Place, locksEnabled: {movement?: boolean, jump?: boolean, sneak?: boolean},
 *     hiddenHud: number[], nv?: NvReading | null, firstEver?: boolean}
 *   | {type: "shutter", tick: number}
 *   | {type: "zoom", tick: number, delta: number}
 *   | {type: "mode", tick: number, delta: number, nv?: NvReading | null}
 *   | {type: "button", tick: number, button: "sneak" | "jump", nv?: NvReading | null}
 *   | {type: "tick", tick: number, held?: Held, location?: Place, nv?: NvReading | null}
 *   | {type: "nvPoll", tick: number, nv: NvReading | null}
 *   | {type: "exit", tick: number, reason: ExitReason, nv?: NvReading | null}
 *   | {type: "hurt", tick: number, damage: number, health: number, nv?: NvReading | null}
 *   | {type: "die", tick: number}
 *   | {type: "foreignLock", tick: number, category: number, enabled?: boolean, current?: boolean, nv?: NvReading | null}
 *   | {type: "settings", tick: number, tele: boolean}
 *   | {type: "commit", tick: number}
 *   | {type: "film", tick: number}
 *   | {type: "breakBlock"}
 *   | {type: "attack"}
 *   | {type: "leave"}} VfEvent
 */
/**
 * @typedef {"sneak" | "jump" | "slot" | "drop" | "dimension" | "spectator" | "riding" | "release" | "fix" | "error"
 *   | "moved" | "hurt" | "foreignLock"} ExitReason
 */

/** IDLE with no "lowered by Sneak" mark. @returns {IdleState} */
export function initialState() {
    return { s: "idle", sneakAt: null };
}

/** @param {VfState} state @returns {state is RaisedState} */
export function isRaised(state) {
    return state.s === "raised";
}

/**
 * The live "lowered by Sneak" mark: the tick of the last Sneak lower, or null when the player has pressed Sneak since
 * (or never lowered with it). See the header.
 * @param {VfState} state
 * @returns {number | null}
 */
export function sneakLowerTick(state) {
    return typeof state.sneakAt === "number" ? state.sneakAt : null;
}

/** A valid mode, else plain. @param {unknown} m @returns {Mode} */
export function normalizeMode(m) {
    return MODES.includes(/** @type {Mode} */ (m)) ? /** @type {Mode} */ (m) : "plain";
}

/** Night vision is on in these modes. @param {Mode} m */
export const isNightMode = (m) => m === "night" || m === "thermal";

/**
 * One mode step (−1 previous, +1 next), wrapping.
 * @param {Mode} mode
 * @param {number} delta
 * @returns {Mode}
 */
export function modeStep(mode, delta) {
    const i = MODES.indexOf(normalizeMode(mode));
    const n = MODES.length;
    return MODES[(((i + Math.sign(delta)) % n) + n) % n];
}

/**
 * The camera's stored settings from its filmcam:cam DP: {id, mode, zoom}; anything unreadable gives the defaults
 * (no id, plain, 1×).
 * @param {unknown} raw
 * @returns {{id: string | undefined, mode: Mode, zoom: number}}
 */
export function cameraSettings(raw) {
    /** @type {any} */
    let o = null;
    if (typeof raw === "string") {
        try {
            o = JSON.parse(raw);
        } catch {
            o = null;
        }
    }
    if (!o || typeof o !== "object" || o.v !== 1) return { id: undefined, mode: "plain", zoom: 1 };
    return {
        id: typeof o.id === "string" && o.id.length > 0 ? o.id : undefined,
        mode: normalizeMode(o.mode),
        zoom: typeof o.zoom === "number" && Number.isFinite(o.zoom) ? o.zoom : 1,
    };
}

/** The camera id of a filmcam:cam DP, or undefined. @param {unknown} raw @returns {string | undefined} */
export function cameraIdOf(raw) {
    return cameraSettings(raw).id;
}

const B36 = "0123456789abcdefghijklmnopqrstuvwxyz";

/**
 * A new camera id: 8 base36 characters from an injected rng (Math.random in the engine, a seeded one in tests).
 * @param {() => number} rng values in [0, 1)
 * @returns {string}
 */
export function newCamId(rng) {
    let s = "";
    for (let i = 0; i < 8; i++) s += B36[Math.min(35, Math.max(0, Math.floor(rng() * 36)))];
    return s;
}

/**
 * Which readings the engine includes in this tick's `tick` event (the schedule is anchored at the raise tick).
 * @param {VfState} state
 * @param {number} tick
 * @returns {{held: boolean, location: boolean, nv: boolean, title: boolean}}
 */
export function dueChecks(state, tick) {
    if (state.s !== "raised") return { held: false, location: false, nv: false, title: false };
    const age = tick - state.t;
    const due = (/** @type {number} */ n) => age > 0 && age % n === 0;
    return { held: due(SLOT_CHECK_TICKS), location: true, nv: isNightMode(state.mode) && due(NV_POLL_TICKS), title: due(TITLE_RESEND_TICKS) };
}

/**
 * Is the held item still this session's camera, in the raise dimension?
 * @param {RaisedState} state
 * @param {Held} held
 * @returns {"ok" | "slot" | "dimension"}
 */
export function heldCheck(state, held) {
    if (held.dim !== undefined && state.anchor.dim !== undefined && held.dim !== state.anchor.dim) return "dimension";
    if (held.typeId !== CAMERA_ID || cameraIdOf(held.cam) !== state.camId) return "slot";
    return "ok";
}

/**
 * What a playerInputPermissionCategoryChange means for a raised camera (spec §2 "Exits", corrected 2026-12-13). Our
 * own setPermissionCategory calls DO fire the event (BDS 1.26.66.1 and 1.26.70.3: the next tick, the three of a raise
 * in one batch; F27 and spec §2 assumed they fire none), and nothing in an event tells ours from someone else's
 * /inputpermission — a time window can't either (a late or repeated delivery of ours looked foreign). So this path
 * NEVER drops a category from the marker: a dropped category of ours would stay disabled after the restore, with the
 * marker gone and /filmcam:fix unable to lift it (no walking until a rejoin). The rule:
 *  * a category the marker does not hold (we never locked it) → "lower": someone else controls the player now; the
 *    restore never touches that category;
 *  * a held category disabled (enabled false) → "ignore": it is disabled by us already, so nothing visible changed,
 *    and it can't be told from our own lock event; a real foreign re-lock is undone at our lower (the spec §18 limit,
 *    as for another add-on's script locks);
 *  * a held category enabled while it reads disabled now (current false) → "ignore": a stale event (our own unlock of
 *    an earlier session, delivered after a new raise);
 *  * a held category enabled, and enabled now (or unknown) → "lower": someone gave that input back; the restore's
 *    unlock of it is a no-op.
 * @param {Marker} marker the live session's marker
 * @param {number} category the event's InputPermissionCategory
 * @param {boolean} enabled the event's new value
 * @param {boolean | undefined} current isPermissionCategoryEnabled(category) read in the handler (undefined: unknown)
 * @returns {"ignore" | "lower"}
 */
export function lockChangeAction(marker, category, enabled, current) {
    if (!marker.locks.includes(category)) return "lower";
    if (enabled !== true) return "ignore";
    return current === false ? "ignore" : "lower";
}

/** @param {VfState} state @returns {{state: VfState, effects: Effect[]}} */
const same = (state) => ({ state, effects: [] });

/**
 * The reducer (see the header).
 * @param {VfState} state
 * @param {VfEvent} ev
 * @returns {{state: VfState, effects: Effect[]}}
 */
export function step(state, ev) {
    if (ev.type === "leave") return { state: initialState(), effects: [] };
    if (state.s !== "raised") {
        if (ev.type === "raise") return raise(ev, sneakLowerTick(state));
        // the player's next Sneak press after a Sneak lower (the touch toggle off, or a new hold) clears the mark; a
        // press in the mark's own tick is the lowering press itself
        const mark = sneakLowerTick(state);
        if (ev.type === "button" && ev.button === "sneak" && mark !== null && ev.tick > mark) return { state: { ...state, sneakAt: null }, effects: [] };
        return same(state);
    }
    switch (ev.type) {
        case "raise": return same(state);
        case "shutter":
            return ev.tick >= state.shutterFrom ? { state, effects: [{ op: "shutter", mode: state.mode, zoom: state.zoom }] } : same(state);
        case "zoom": return zoomTo(state, zoomStep(state.zoom, ev.delta, state.tele));
        case "mode": return modeTo(state, modeStep(state.mode, ev.delta), ev.nv, ev.tick);
        case "button": return lower(state, ev.button, ev.nv, ev.tick);
        case "tick": return tickStep(state, ev);
        case "nvPoll": return nvPollStep(state, ev.nv, ev.tick, []);
        case "exit": return lower(state, ev.reason, ev.nv, ev.tick);
        case "hurt":
            if (!(ev.damage > 0)) return same(state);
            return ev.health <= 0 ? death(state) : lower(state, "hurt", ev.nv, ev.tick);
        case "die": return death(state);
        case "foreignLock":
            return lockChangeAction(state.marker, ev.category, ev.enabled === true, ev.current) === "lower"
                ? lower(state, "foreignLock", ev.nv, ev.tick)
                : same(state);
        case "settings": {
            const tele = ev.tele === true;
            const next = { ...state, tele };
            if (!tele && isTele(state.zoom)) return zoomTo(next, normalizeZoom(state.zoom, false));
            return same(next);
        }
        case "commit":
        case "film":
            return { state, effects: [{ op: "status" }] };
        case "breakBlock":
        case "attack":
            return { state, effects: [{ op: "cancel" }] };
        default:
            return same(state);
    }
}

/**
 * IDLE → RAISED with the ordered raise effects (spec §2 steps 1–9).
 * @param {Extract<VfEvent, {type: "raise"}>} ev
 * @param {number | null} sneakAt the IDLE state's "lowered by Sneak" mark, carried into the session
 * @returns {{state: VfState, effects: Effect[]}}
 */
function raise(ev, sneakAt) {
    const t = ev.tick;
    const mode = normalizeMode(ev.mode);
    const tele = ev.tele === true;
    const zoom = ev.keepZoom === true ? normalizeZoom(ev.zoom ?? 1, tele) : 1;
    const locks = plannedLocks(ev.locksEnabled || {});
    const hud = plannedHud(ev.hiddenHud || []);
    const night = isNightMode(mode) ? enterNight(ev.nv, nvInit(), t) : { nv: nvInit(), effects: [] };
    const marker = planMarker({ t, camId: ev.camId, locks, hud, nv: night.nv });
    /** @type {Effect[]} */
    const fx = [{ op: "markerWrite", marker }];
    if (ev.camIdNew === true) fx.push({ op: "cameraInit", camId: ev.camId });
    for (const category of locks) fx.push({ op: "lock", category });
    fx.push({ op: "clearVelocity" });
    if (hud.length) fx.push({ op: "hudHide", elements: hud });
    fx.push({ op: "firstPerson" });
    fx.push({ op: "setFov", fov: zoomFov(zoom), ease: RAISE_FOV_EASE });
    if (isTele(zoom)) fx.push({ op: "tele", zoom });
    fx.push({ op: "title", code: VF_CODE[mode] });
    fx.push(...night.effects);
    if (mode === "thermal") fx.push({ op: "thermal", on: true });
    fx.push({ op: "sound", id: SOUND_RAISE });
    fx.push({ op: "status", hint: true });
    if (ev.firstEver === true) fx.push({ op: "firstHint" });
    /** @type {RaisedState} */
    const state = {
        s: "raised", t, camId: ev.camId, mode, zoom, tele,
        anchor: { ...ev.anchor }, shutterFrom: t + SHUTTER_GUARD_TICKS, marker, sneakAt,
    };
    return { state, effects: fx };
}

/**
 * A zoom change while raised (a no-op at the ladder ends).
 * @param {RaisedState} state
 * @param {number} z
 * @returns {{state: VfState, effects: Effect[]}}
 */
function zoomTo(state, z) {
    if (z === state.zoom) return same(state);
    /** @type {Effect[]} */
    const fx = [];
    const was = isTele(state.zoom), now = isTele(z);
    if (was && !now) fx.push({ op: "teleEnd" });
    if (!now || !was) fx.push({ op: "setFov", fov: zoomFov(z), ease: ZOOM_EASE_S });
    if (now) fx.push({ op: "tele", zoom: z });
    fx.push({ op: "sound", id: SOUND_ZOOM, pitch: zoomPitch(z) });
    fx.push({ op: "status" });
    return { state: { ...state, zoom: z }, effects: fx };
}

/**
 * A mode change while raised: the overlay code, night vision on entering / leaving the night modes, thermal on / off.
 * Marker writes follow the write-ahead rule: before an add, after a removal.
 * @param {RaisedState} state
 * @param {Mode} mode
 * @param {NvReading | null | undefined} nv
 * @param {number} tick
 * @returns {{state: VfState, effects: Effect[]}}
 */
function modeTo(state, mode, nv, tick) {
    if (mode === state.mode) return same(state);
    /** @type {Effect[]} */
    const fx = [{ op: "title", code: VF_CODE[mode] }];
    let marker = state.marker;
    if (!isNightMode(state.mode) && isNightMode(mode)) {
        const r = enterNight(nv, state.marker.nv, tick);
        marker = withNv(state.marker, r.nv);
        fx.push({ op: "markerWrite", marker }, ...r.effects);
    } else if (isNightMode(state.mode) && !isNightMode(mode)) {
        fx.push(...exitNight(nv, state.marker.nv, tick, false));
        marker = withNv(state.marker, nvInit());
        fx.push({ op: "markerWrite", marker });
    }
    if (state.mode === "thermal") fx.push({ op: "thermal", on: false });
    if (mode === "thermal") fx.push({ op: "thermal", on: true });
    fx.push({ op: "status" });
    return { state: { ...state, mode, marker }, effects: fx };
}

/**
 * The NV poll (night modes only); the marker is rewritten before any add, and only when the NV state changed.
 * @param {RaisedState} state
 * @param {NvReading | null | undefined} nv
 * @param {number} tick
 * @param {Effect[]} fx effects already planned this event
 * @returns {{state: VfState, effects: Effect[]}}
 */
function nvPollStep(state, nv, tick, fx) {
    if (!isNightMode(state.mode)) return { state, effects: fx };
    const r = pollNight(nv, state.marker.nv, tick);
    if (sameNv(r.nv, state.marker.nv)) return { state, effects: [...fx, ...r.effects] };
    const marker = withNv(state.marker, r.nv);
    return { state: { ...state, marker }, effects: [...fx, { op: "markerWrite", marker }, ...r.effects] };
}

/**
 * The per-tick loop's readings (see the header): held check, drift, NV poll, title re-send. An exit restores with
 * this tick's NV reading (the engine sends it every tick in a night mode); the poll runs only when it is due.
 * @param {RaisedState} state
 * @param {Extract<VfEvent, {type: "tick"}>} ev
 * @returns {{state: VfState, effects: Effect[]}}
 */
function tickStep(state, ev) {
    if (ev.held !== undefined) {
        const h = heldCheck(state, ev.held);
        if (h !== "ok") return lower(state, h, ev.nv, ev.tick);
    }
    if (ev.location !== undefined) {
        // another dimension is its own exit (no 'you moved'): the location comes every tick, so it sees a portal or a
        // /tp before playerDimensionChange and the 5-tick held check do (drifted() alone would call it 'moved')
        const dim = ev.location.dim;
        if (dim !== undefined && state.anchor.dim !== undefined && dim !== state.anchor.dim) return lower(state, "dimension", ev.nv, ev.tick);
        if (drifted(state.anchor, ev.location)) return lower(state, "moved", ev.nv, ev.tick);
    }
    const due = dueChecks(state, ev.tick);
    /** @type {Effect[]} */
    const fx = due.title ? [{ op: "title", code: VF_CODE[state.mode] }] : [];
    if (due.nv && ev.nv !== undefined) return nvPollStep(state, ev.nv, ev.tick, fx);
    return { state, effects: fx };
}

/**
 * lower = restore: the marker's restore plan (core/marker.js), then mode and zoom onto the camera, the message,
 * the rewind retry. Sneak sets the "lowered by Sneak" mark; every other reason keeps the session's mark.
 * @param {RaisedState} state
 * @param {ExitReason} reason
 * @param {NvReading | null | undefined} nv
 * @param {number} tick
 * @returns {{state: VfState, effects: Effect[]}}
 */
function lower(state, reason, nv, tick) {
    /** @type {Effect[]} */
    const fx = [];
    if (state.mode === "thermal") fx.push({ op: "thermal", on: false });
    fx.push(...planRestore(state.marker, { nv, now: tick }));
    fx.push({ op: "cameraWrite", camId: state.camId, mode: state.mode, zoom: state.zoom });
    if (reason === "hurt") fx.push({ op: "message", key: MSG_HURT });
    if (reason === "moved") fx.push({ op: "message", key: MSG_MOVED });
    fx.push({ op: "rewindRetry" });
    return { state: { s: "idle", sneakAt: reason === "sneak" ? tick : sneakLowerTick(state), why: reason }, effects: fx };
}

/**
 * The death path: marker.dead = 1 written first, then the client steps (camera, FOV, title, HUD, locks); no night
 * vision, the marker is kept for the spawn passes.
 * @param {RaisedState} state
 * @returns {{state: VfState, effects: Effect[]}}
 */
function death(state) {
    /** @type {Effect[]} */
    const fx = [];
    if (state.mode === "thermal") fx.push({ op: "thermal", on: false });
    fx.push(...deathPlan(state.marker));
    return { state: { s: "idle", sneakAt: sneakLowerTick(state), why: "death" }, effects: fx };
}
