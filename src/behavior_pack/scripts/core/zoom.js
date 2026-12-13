// Zoom (spec §4) — pure (no Minecraft imports), unit-tested in tests/unit/zoom.test.mjs.
//
//  * Every step sets an ABSOLUTE FOV, 1x included: the player's FOV slider can't be read, so the photo matches the
//    viewfinder only if the script set the FOV itself (§19). f(z) = 2·atan(tan(BASE/2)/z). BASE = 60, the default FOV
//    slider measured on the retail client (P2 probe R1, 2026-12-13; spec §2 step 6: "BASE_FOV = 70 for now; R2 may set
//    it to the measured default slider value") → 1x 60.00° (raising at 1x leaves a default view as it is), 1.5x
//    42.10°, 2x 32.20°; the spec's table at 70 was 70.00°, 50.05°, 38.59° (1x then widened a default view by 10°).
//  * camera.setFov throws below 30° and above 110° (F2, F26) → every FOV is clamped to [30, 110]; 30° is 2.155x at
//    BASE 60 (2.613x at 70), so 2x by FOV alone stays above the floor.
//  * Telephoto 4x / 8x (phase-gated by R4 and the owner's feel test; hidden by the world setting): FOV 30 plus a
//    free-camera dolly N blocks ahead along the view, N = clamp(min(k(z)·Ds, Draw − 1.5, 48), 0, 48), where Ds smooths
//    the centre-ray distance Draw (Ds += (Draw − Ds)·0.25, Ds = Draw on entering) and k(z) = 1 − z_fov/z, z_fov = the
//    zoom of the FOV applied in the telephoto (2.155 at FOV 30 / BASE 60 → k4 = 0.461, k8 = 0.731; 2.613 / 0.347 /
//    0.673 at 70; the R4 fallback, FOV not applied under the preset: z_fov = 1 → k = 1 − 1/z).
//  * Zoom resets to 1x on raise (except the R5 fallback) and steps along the ladder without wrapping.

export const BASE_FOV = 60; // the retail default FOV slider (P2 R1); R2 settles only vertical vs horizontal
export const FOV_MIN = 30;  // F2: setFov throws below 30
export const FOV_MAX = 110; // F26: setFov throws above 110
/** Zoom steps done by FOV alone. */
export const ZOOMS_FOV = Object.freeze([1, 1.5, 2]);
/** Telephoto steps (FOV_MIN + the free-camera dolly). */
export const ZOOMS_TELE = Object.freeze([4, 8]);
export const ZOOM_EASE_S = 0.2;    // a zoom step eases over 0.2 s
export const TELE_REACH_MAX = 64;  // the telephoto centre ray's maxDistance cap
export const TELE_N_MAX = 48;      // the dolly never goes farther than 48 blocks
export const TELE_WALL = 1.5;      // and stays 1.5 blocks short of the centre-ray hit
export const TELE_SMOOTH = 0.25;   // Ds += (Draw − Ds)·0.25 per tick
/** Click pitch of the lowest step; each step up adds ZOOM_PITCH_STEP. */
export const ZOOM_PITCH_BASE = 0.8;
export const ZOOM_PITCH_STEP = 0.1;

const DEG = Math.PI / 180;

/** @param {number} v @param {number} lo @param {number} hi @returns {number} */
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * f(z) = 2·atan(tan(base/2)/z), in degrees, unclamped.
 * @param {number} z magnification (> 0)
 * @param {number} [base] the 1x FOV
 * @returns {number}
 */
export function fovForZoom(z, base = BASE_FOV) {
    if (z === 1) return base; // exact: 2·atan(tan(30°)) is 59.99999999999999 in floating point
    return (2 * Math.atan(Math.tan((base * DEG) / 2) / z)) / DEG;
}

/**
 * Inverse of fovForZoom: the magnification of a FOV relative to `base`.
 * @param {number} fov degrees
 * @param {number} [base]
 * @returns {number}
 */
export function zoomForFov(fov, base = BASE_FOV) {
    return Math.tan((base * DEG) / 2) / Math.tan((fov * DEG) / 2);
}

/** The magnification of the FOV floor at BASE_FOV (2.155 at 60°, 2.613 at 70°): the most FOV alone can zoom. */
export const FLOOR_ZOOM = zoomForFov(FOV_MIN);

/** Telephoto step? @param {number} z @returns {boolean} */
export const isTele = (z) => z > ZOOMS_FOV[ZOOMS_FOV.length - 1];

/**
 * The zoom ladder: 1x/1.5x/2x, plus 4x/8x when telephoto ships and the world setting allows it.
 * @param {boolean} tele
 * @returns {number[]}
 */
export function zoomLadder(tele) {
    return tele ? [...ZOOMS_FOV, ...ZOOMS_TELE] : [...ZOOMS_FOV];
}

/**
 * A zoom value on the ladder: an exact step stays; anything else (4x/8x after the telephoto setting went off, a
 * damaged stored value) becomes the largest step below it, at least 1x. 4x/8x with tele off → 2x.
 * @param {number} z
 * @param {boolean} tele
 * @returns {number}
 */
export function normalizeZoom(z, tele) {
    const ladder = zoomLadder(tele);
    if (!Number.isFinite(z)) return ladder[0];
    let best = ladder[0];
    for (const s of ladder) if (s <= z) best = s;
    return best;
}

/**
 * One step along the ladder (+1 zoom in, −1 zoom out). The ends don't wrap: at 1x a zoom out (and at the top a zoom
 * in) returns the same value — the caller compares to know whether anything changed.
 * @param {number} z current zoom (normalized first)
 * @param {number} delta +1 or −1
 * @param {boolean} tele
 * @returns {number}
 */
export function zoomStep(z, delta, tele) {
    const ladder = zoomLadder(tele);
    const i = ladder.indexOf(normalizeZoom(z, tele));
    return ladder[clamp(i + Math.sign(delta), 0, ladder.length - 1)];
}

/**
 * The absolute FOV to set (and to capture with) at zoom z: f(z) clamped to [30, 110]; a telephoto step uses the
 * telephoto FOV (FOV_MIN; in the R4 fallback the caller passes `base`, because setFov then does not apply).
 * @param {number} z
 * @param {number} [base]
 * @param {number} [teleFov]
 * @returns {number}
 */
export function zoomFov(z, base = BASE_FOV, teleFov = FOV_MIN) {
    return clamp(isTele(z) ? teleFov : fovForZoom(z, base), FOV_MIN, FOV_MAX);
}

/**
 * Dolly factor k(z) = 1 − z_fov/z, z_fov = the magnification of the FOV applied in the telephoto. Negative below z_fov
 * (teleStep clamps N to ≥ 0).
 * @param {number} z
 * @param {number} [teleFov] FOV_MIN normally; `base` in the R4 fallback (→ k = 1 − 1/z)
 * @param {number} [base]
 * @returns {number}
 */
export function teleK(z, teleFov = FOV_MIN, base = BASE_FOV) {
    return 1 - zoomForFov(teleFov, base) / z;
}

/**
 * Draw: the centre-ray hit distance, or the reach when nothing was hit (or the ray threw); capped at TELE_REACH_MAX.
 * @param {number | undefined} hitDist distance to the centre-ray hit, undefined for no hit / a throw
 * @param {number} reachDist reach(eye, viewDir, …, 64)
 * @returns {number}
 */
export function teleDraw(hitDist, reachDist) {
    const r = clamp(reachDist, 0, TELE_REACH_MAX);
    return hitDist === undefined || !Number.isFinite(hitDist) ? r : clamp(hitDist, 0, r);
}

/**
 * One telephoto tick: smooth Ds toward Draw and place the dolly. Ds undefined (entering) → Ds = Draw. The obstacle
 * clamp (Draw − 1.5) applies at once, unsmoothed; a wall closer than 1.5 gives N = 0, never a camera behind the eye.
 * The camera goes to eye + viewDir·N with the head rotation and no easing (§4).
 * @param {number | undefined} ds the previous smoothed distance
 * @param {number} draw this tick's Draw (teleDraw)
 * @param {number} z 4 or 8
 * @param {number} [teleFov]
 * @param {number} [base]
 * @returns {{ds: number, n: number}}
 */
export function teleStep(ds, draw, z, teleFov = FOV_MIN, base = BASE_FOV) {
    const next = ds === undefined || !Number.isFinite(ds) ? draw : ds + (draw - ds) * TELE_SMOOTH;
    const n = Math.min(teleK(z, teleFov, base) * next, draw - TELE_WALL, TELE_N_MAX);
    return { ds: next, n: Number.isFinite(n) ? clamp(n, 0, TELE_N_MAX) : 0 };
}

/**
 * Pitch of the random.click played on a zoom step: rises with the step reached (1x 0.8 … 8x 1.2).
 * @param {number} z
 * @returns {number}
 */
export function zoomPitch(z) {
    const i = zoomLadder(true).indexOf(normalizeZoom(z, true));
    return Math.round((ZOOM_PITCH_BASE + ZOOM_PITCH_STEP * i) * 100) / 100;
}

/** Zoom character of the per-frame code (§1 `m`: mode p|n|t + zoom 1|h|2|4|8, h = 1.5×). */
const ZOOM_CODES = Object.freeze({ 1: "1", 1.5: "h", 2: "2", 4: "4", 8: "8" });

/**
 * @param {number} z a ladder value (normalized first)
 * @returns {string}
 */
export function zoomCode(z) {
    const k = String(normalizeZoom(z, true));
    return /** @type {Record<string, string>} */ (ZOOM_CODES)[k];
}

/**
 * Inverse of zoomCode; undefined for an unknown character.
 * @param {string} c
 * @returns {number | undefined}
 */
export function zoomFromCode(c) {
    for (const [z, code] of Object.entries(ZOOM_CODES)) if (code === c) return Number(z);
    return undefined;
}
