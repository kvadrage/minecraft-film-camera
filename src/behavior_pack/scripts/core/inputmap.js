// Joystick edge detector for the raised camera (spec §2 "Per-tick loop", §3 controls) — pure (no Minecraft imports),
// unit-tested in tests/unit/inputmap.test.mjs.
//
// Input: inputInfo.getMovementVector() polled every tick while raised (it still reads under the Movement lock, V-Cams
// retail touch). Verified retail signs: forward y ≈ +0.73, LEFT x ≈ +0.77, right x ≈ −0.76 (touch never reaches 1.0).
//  * fires at ≥ 0.5 on the dominant axis (|a| > 1.3·|b|), once per push: no auto-repeat while held;
//  * re-arms only when the whole stick is back below 0.25 (both axes), so sliding the thumb from up to the side
//    without centring never fires a second action;
//  * a fresh detector starts DISARMED: a stick already pushed when the camera is raised does nothing until it has been
//    released once (a centred stick re-arms on the first tick);
//  * y+ zoom in, y− zoom out, x+ (left) previous mode, x− (right) next mode.

export const JOY_FIRE = 0.5;
export const JOY_REARM = 0.25;
export const JOY_DOMINANCE = 1.3;

/** @typedef {"zoomIn" | "zoomOut" | "modePrev" | "modeNext"} JoyAction */
/** @typedef {{armed: boolean}} JoyState */
/** @typedef {{x: number, y: number}} Vec2 */

/** A new detector (disarmed until the stick has been at rest once). @returns {JoyState} */
export function joyInit() {
    return { armed: false };
}

/**
 * One tick of the edge detector. Never mutates `state`. A missing or non-finite reading (the getter threw) changes
 * nothing: it neither fires nor re-arms, so a flaky read can't turn a held stick into a repeat.
 * @param {JoyState} state
 * @param {Vec2 | undefined | null} v the movement vector
 * @returns {{state: JoyState, action: JoyAction | null}}
 */
export function joyStep(state, v) {
    if (!v || !Number.isFinite(v.x) || !Number.isFinite(v.y)) return { state, action: null };
    const ax = Math.abs(v.x), ay = Math.abs(v.y);
    if (!state.armed) {
        return { state: Math.max(ax, ay) < JOY_REARM ? { armed: true } : state, action: null };
    }
    /** @type {JoyAction | null} */
    let action = null;
    if (ay >= JOY_FIRE && ay > JOY_DOMINANCE * ax) action = v.y > 0 ? "zoomIn" : "zoomOut";
    else if (ax >= JOY_FIRE && ax > JOY_DOMINANCE * ay) action = v.x > 0 ? "modePrev" : "modeNext";
    return action ? { state: { armed: false }, action } : { state, action: null };
}

/** +1 zoom in, −1 zoom out, 0 otherwise (for zoom.zoomStep). @param {JoyAction | null} action @returns {number} */
export function zoomDelta(action) {
    return action === "zoomIn" ? 1 : action === "zoomOut" ? -1 : 0;
}

/** −1 previous mode, +1 next mode, 0 otherwise (plain → night → thermal). @param {JoyAction | null} action @returns {number} */
export function modeDelta(action) {
    return action === "modePrev" ? -1 : action === "modeNext" ? 1 : 0;
}
