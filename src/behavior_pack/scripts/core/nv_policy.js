// Night-vision policy (spec §5 "Night-vision policy", F20) — pure (no Minecraft imports), unit-tested in
// tests/unit/nv_policy.test.mjs.
//
// Engine facts (F20, S4): Effect.duration is the REMAINING time in ticks (−1 = /effect infinite); a refresh or a
// longer add of the same amplifier is silent (no event) and replaces the remaining time; a shorter add of the same
// amplifier is ignored (so ours never shortens a player's potion); a higher amplifier replaces; removeEffect removes
// everything, a potion included; milk removes the effect with no event.
//
//  * Ours = addEffect('night_vision', NV_SIG = 613, {amplifier: 0, showParticles: false}); the add tick is kept in the
//    player marker (nv.at). Potions and /effect in seconds give multiples of 20, so 613 is a signature.
//  * Classification by value, polled every NV_POLL_TICKS, never by events: ours iff we added it (own = 1), amplifier 0
//    and |duration − expected| ≤ NV_TOLERANCE with expected = 613 − (now − at); anything else is theirs (amplifier ≠ 0,
//    a longer or shorter duration, −1 infinite).
//  * Entering a night mode: none → add ours; theirs with > 300 left → remember it (prev), add nothing; theirs with
//    ≤ 300 left → remember it, add ours (the longer add takes over).
//  * Every poll: missing (milk, /effect clear) → drop prev, add ours; ours with < 400 left → re-add 613; theirs (a potion
//    drunk mid-view) → prev = this read, add ours only if ≤ 300 left. A theirs reading that matches the remembered prev
//    (same amplifier, remainder within ±2 of prev's estimate) keeps prev unchanged, so a steady potion does not
//    rewrite the marker every poll.
//  * Exit: removeEffect only if the current reading classifies as ours (a potion drunk mid-view or an infinite effect
//    is never removed). Only after removing ours, and only if the player is alive (marker.dead = 0), a prev whose
//    remainder prev.d − (now − prev.t) is > 40 is re-added with its amplifier: a player's own potion survives with its
//    remaining time. Nothing removed → nothing re-added (milk drunk after the last poll is never undone).

export const NV_EFFECT = "night_vision";
/** Our signature duration (ticks). */
export const NV_SIG = 613;
export const NV_AMPLIFIER = 0;
/** |duration − expected| ≤ this → ours. */
export const NV_TOLERANCE = 2;
export const NV_POLL_TICKS = 20;
/** Theirs with more than this left: we add nothing. */
export const NV_KEEP_THEIRS = 300;
/** Ours with less than this left is re-added at NV_SIG. */
export const NV_REFRESH_BELOW = 400;
/** A player's own remainder is re-added at exit only if more than this is left. */
export const NV_RESTORE_MIN = 40;

/** @typedef {{duration: number, amplifier: number}} NvReading  getEffect('night_vision'): duration = remaining ticks (−1 infinite); null/undefined = no effect */
/** @typedef {{d: number, a: number, t: number}} NvPrev  the player's own effect as last read: d ticks left at tick t, amplifier a */
/** @typedef {{own: 0 | 1, at: number | null, prev: NvPrev | null}} NvState  own = we added ours at tick `at` (kept in the marker) */
/** @typedef {{op: "nvAdd", duration: number, amplifier: number, showParticles: boolean}} NvAdd */
/** @typedef {{op: "nvRemove"}} NvRemove */
/** @typedef {NvAdd | NvRemove} NvEffect */
/** @typedef {"none" | "ours" | "theirs"} NvClass */

/** No night vision of ours, nothing remembered. @returns {NvState} */
export function nvInit() {
    return { own: 0, at: null, prev: null };
}

/**
 * Remaining ticks of a reading (F20: duration IS the remaining time); −1 (infinite) → Infinity.
 * @param {NvReading} r
 * @returns {number}
 */
export function remaining(r) {
    return r.duration < 0 ? Infinity : r.duration;
}

/**
 * The remaining time ours should have now, or null when we have not added ours.
 * @param {NvState} nv
 * @param {number} now
 * @returns {number | null}
 */
export function expectedRemaining(nv, now) {
    return nv.own === 1 && typeof nv.at === "number" && Number.isFinite(nv.at) ? NV_SIG - (now - nv.at) : null;
}

/**
 * none | ours | theirs (see the header).
 * @param {NvReading | null | undefined} r
 * @param {NvState} nv
 * @param {number} now
 * @returns {NvClass}
 */
export function classify(r, nv, now) {
    if (!r) return "none";
    const exp = expectedRemaining(nv, now);
    if (exp !== null && r.amplifier === NV_AMPLIFIER && r.duration >= 0 && Math.abs(r.duration - exp) <= NV_TOLERANCE) {
        return "ours";
    }
    return "theirs";
}

/** The addEffect of ours. @returns {NvAdd} */
export function oursAdd() {
    return { op: "nvAdd", duration: NV_SIG, amplifier: NV_AMPLIFIER, showParticles: false };
}

/**
 * Does a theirs reading match the remembered prev (same amplifier; remainder within ±2 of prev's estimate; both
 * infinite)?
 * @param {NvPrev | null} prev
 * @param {NvReading} r
 * @param {number} now
 * @returns {boolean}
 */
export function samePrev(prev, r, now) {
    if (!prev || prev.a !== r.amplifier) return false;
    if (prev.d < 0 || r.duration < 0) return prev.d < 0 && r.duration < 0;
    return Math.abs(prev.d - (now - prev.t) - r.duration) <= NV_TOLERANCE;
}

/**
 * prev after a theirs reading: the remembered one if it still matches, else this read.
 * @param {NvPrev | null} prev
 * @param {NvReading} r
 * @param {number} now
 * @returns {NvPrev}
 */
function prevAfter(prev, r, now) {
    return prev && samePrev(prev, r, now) ? prev : { d: r.duration, a: r.amplifier, t: now };
}

/**
 * Entering a night mode (raise in night/thermal, or a switch from plain).
 * @param {NvReading | null | undefined} r getEffect now
 * @param {NvState} nv the current state (nvInit() at a raise)
 * @param {number} now
 * @returns {{nv: NvState, effects: NvEffect[]}}
 */
export function enterNight(r, nv, now) {
    const c = classify(r, nv, now);
    if (c === "none") return { nv: { own: 1, at: now, prev: null }, effects: [oursAdd()] };
    if (c === "ours" || !r) return pollNight(r, nv, now);
    const prev = prevAfter(nv.prev, r, now);
    if (remaining(r) > NV_KEEP_THEIRS) return { nv: { own: 0, at: null, prev }, effects: [] };
    return { nv: { own: 1, at: now, prev }, effects: [oursAdd()] };
}

/**
 * The NV_POLL_TICKS check while a night mode is on. An unchanged state is returned as the same object (the caller
 * rewrites the marker only when nv changed).
 * @param {NvReading | null | undefined} r
 * @param {NvState} nv
 * @param {number} now
 * @returns {{nv: NvState, effects: NvEffect[]}}
 */
export function pollNight(r, nv, now) {
    const c = classify(r, nv, now);
    if (c === "none" || !r) return { nv: { own: 1, at: now, prev: null }, effects: [oursAdd()] };
    if (c === "ours") {
        if (remaining(r) < NV_REFRESH_BELOW) return { nv: { own: 1, at: now, prev: nv.prev }, effects: [oursAdd()] };
        return { nv, effects: [] };
    }
    const prev = prevAfter(nv.prev, r, now);
    if (remaining(r) <= NV_KEEP_THEIRS) return { nv: { own: 1, at: now, prev }, effects: [oursAdd()] };
    if (nv.own === 0 && nv.at === null && prev === nv.prev) return { nv, effects: [] };
    return { nv: { own: 0, at: null, prev }, effects: [] };
}

/**
 * Leaving the night modes (a switch to plain, a lower, a restore). The caller resets nv to nvInit() afterwards.
 * @param {NvReading | null | undefined} r getEffect now
 * @param {NvState} nv
 * @param {number} now
 * @param {boolean | 0 | 1} [dead] marker.dead: never re-add the player's own effect after a death
 * @returns {NvEffect[]}
 */
export function exitNight(r, nv, now, dead = false) {
    if (classify(r, nv, now) !== "ours") return [];
    /** @type {NvEffect[]} */
    const fx = [{ op: "nvRemove" }];
    const p = nv.prev;
    if (!dead && p && p.d >= 0) {
        const left = p.d - (now - p.t);
        if (left > NV_RESTORE_MIN) fx.push({ op: "nvAdd", duration: left, amplifier: p.a, showParticles: true });
    }
    return fx;
}

/**
 * Same NV state (field by field)?
 * @param {NvState} a
 * @param {NvState} b
 * @returns {boolean}
 */
export function sameNv(a, b) {
    if (a.own !== b.own || a.at !== b.at) return false;
    if (a.prev === b.prev) return true;
    if (!a.prev || !b.prev) return false;
    return a.prev.d === b.prev.d && a.prev.a === b.prev.a && a.prev.t === b.prev.t;
}
