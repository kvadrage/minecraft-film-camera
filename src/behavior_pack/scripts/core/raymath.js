// Ray maths for the capture and the telephoto (spec §6) — pure (no Minecraft imports), unit-tested in
// tests/unit/raymath.test.mjs.
//
// Bedrock conventions (stage-0 spike, docs/api-2.8.0-reference.md "View and origin"):
//  * Entity.getRotation(): x = pitch, y = yaw, in degrees; pitch > 0 looks DOWN, pitch ∈ [-90, 90];
//  * yaw 0 looks along +Z (south), yaw 90 along −X (west), yaw −90 (= 270) along +X (east), yaw 180 along −Z (north);
//  * forward = (−sin yaw·cos pitch, −sin pitch, cos yaw·cos pitch), right = (−cos yaw, 0, −sin yaw), up = right × forward
//    (facing south the player's right hand points west, −X).
//  * The §6 ray for pixel (i, j), row-major from the top-left: d = normalize(F + R·sx + U·sy) with
//    sx = ((i+0.5)/W·2−1)·tan(h/2), sy = (1−(j+0.5)/H·2)·tan(v/2), tan(h/2) = aspect·tan(v/2) (v = vertical FOV).
//    The centre ray is the view direction; column W−1 is on the player's right; row 0 is the top of the picture.
//  * Faces use the engine's Direction names: "Up", "Down", "North" (−Z), "South" (+Z), "East" (+X), "West" (−X).

/** @typedef {{x: number, y: number, z: number}} Vec3 */
/** @typedef {{f: Vec3, r: Vec3, u: Vec3}} Basis  forward, right, up: orthonormal, u = r × f */
/** @typedef {{f: Vec3, r: Vec3, u: Vec3, w: number, h: number, tv: number, th: number}} RayCamera */
/** @typedef {"Up" | "Down" | "North" | "South" | "East" | "West"} Face */
/** @typedef {{t: number, face: Face}} BoxHit  t = distance along the (unit) ray to the entry point */
/** @typedef {{t: number, face: Face, point: Vec3}} CellExit */

export const DEG = Math.PI / 180;
/** Below this a direction component counts as parallel to an axis plane. */
const EPS = 1e-12;
/** Pitch at which the view counts as straight up or down (the right vector then comes from the yaw). */
const VERTICAL_EPS = 1e-9;

// ── Vectors ───────────────────────────────────────────────────────────────────

/** @param {number} x @param {number} y @param {number} z @returns {Vec3} */
export const vec = (x, y, z) => ({ x, y, z });
/** @param {Vec3} a @param {Vec3} b @returns {Vec3} */
export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
/** @param {Vec3} a @param {Vec3} b @returns {Vec3} */
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
/** @param {Vec3} a @param {number} k @returns {Vec3} */
export const scale = (a, k) => ({ x: a.x * k, y: a.y * k, z: a.z * k });
/** @param {Vec3} a @param {Vec3} b @returns {number} */
export const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
/** @param {Vec3} a @param {Vec3} b @returns {Vec3} */
export const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
/** @param {Vec3} a @returns {number} */
export const length = (a) => Math.hypot(a.x, a.y, a.z);
/** The point o + d·t on a ray. @param {Vec3} o @param {Vec3} d @param {number} t @returns {Vec3} */
export const along = (o, d, t) => ({ x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t });

/** Unit vector; the zero vector stays zero. @param {Vec3} a @returns {Vec3} */
export function normalize(a) {
    const l = length(a);
    return l > 0 ? { x: a.x / l, y: a.y / l, z: a.z / l } : { x: 0, y: 0, z: 0 };
}

// ── Camera basis ──────────────────────────────────────────────────────────────

/**
 * View direction from a getRotation() pair (degrees). Equals Entity.getViewDirection() by convention.
 * @param {number} yaw rotation.y
 * @param {number} pitch rotation.x (> 0 looks down)
 * @returns {Vec3}
 */
export function forwardFromRotation(yaw, pitch) {
    const y = yaw * DEG, p = pitch * DEG;
    return { x: -Math.sin(y) * Math.cos(p), y: -Math.sin(p), z: Math.cos(y) * Math.cos(p) };
}

/** The horizontal right vector of a yaw (degrees). @param {number} yaw @returns {Vec3} */
function rightFromYaw(yaw) {
    const y = yaw * DEG;
    return { x: -Math.cos(y), y: 0, z: -Math.sin(y) };
}

/**
 * Orthonormal camera basis from a getRotation() pair (degrees).
 * @param {number} yaw @param {number} pitch
 * @returns {Basis}
 */
export function basisFromRotation(yaw, pitch) {
    const f = forwardFromRotation(yaw, pitch);
    const r = rightFromYaw(yaw);
    return { f, r, u: cross(r, f) };
}

/**
 * Orthonormal camera basis from a view direction (getViewDirection(), any length > 0). The right vector is horizontal:
 * normalize(−f.z, 0, f.x). Looking straight up or down it comes from `yaw` instead (pass getRotation().y).
 * @param {Vec3} dir
 * @param {number} [yaw]
 * @returns {Basis}
 */
export function basisFromView(dir, yaw = 0) {
    const f = normalize(dir);
    const h = Math.hypot(f.x, f.z);
    const r = h > VERTICAL_EPS ? { x: -f.z / h, y: 0, z: f.x / h } : rightFromYaw(yaw);
    return { f, r, u: cross(r, f) };
}

/**
 * getRotation()-style angles of a direction: yaw in (−180, 180], pitch in [−90, 90] (> 0 looks down).
 * Straight up or down the yaw is 0.
 * @param {Vec3} dir any length > 0
 * @returns {{yaw: number, pitch: number}}
 */
export function rotationFromDir(dir) {
    const d = normalize(dir);
    const h = Math.hypot(d.x, d.z);
    let yaw = h > VERTICAL_EPS ? Math.atan2(-d.x, d.z) / DEG : 0;
    if (yaw <= -180) yaw += 360;
    const pitch = -Math.asin(Math.max(-1, Math.min(1, d.y))) / DEG;
    return { yaw: yaw + 0, pitch: pitch + 0 }; // + 0 turns −0 into 0
}

// ── Pixel rays (§6) ───────────────────────────────────────────────────────────

/**
 * A ray camera for a W×H picture.
 * @param {Basis} basis
 * @param {number} w picture width in pixels
 * @param {number} h picture height in pixels
 * @param {number} vfov vertical field of view in degrees (the FOV actually set)
 * @param {number} [aspect] tan(hfov/2) / tan(vfov/2); defaults to w / h (CAPTURE_ASPECT)
 * @returns {RayCamera}
 */
export function rayCamera(basis, w, h, vfov, aspect = w / h) {
    const tv = Math.tan((vfov * DEG) / 2);
    return { f: basis.f, r: basis.r, u: basis.u, w, h, tv, th: aspect * tv };
}

/**
 * Unit ray through normalized screen coordinates: nx −1 (left edge) … +1 (right edge), ny −1 (bottom) … +1 (top).
 * (0, 0) is the view direction; (0, ±1) lie at ±vfov/2, (±1, 0) at ±hfov/2.
 * @param {RayCamera} cam @param {number} nx @param {number} ny
 * @returns {Vec3}
 */
export function screenDir(cam, nx, ny) {
    const sx = nx * cam.th, sy = ny * cam.tv, { f, r, u } = cam;
    return normalize({ x: f.x + r.x * sx + u.x * sy, y: f.y + r.y * sx + u.y * sy, z: f.z + r.z * sx + u.z * sy });
}

/**
 * Unit ray through the centre of pixel (i, j): i = column from the left (0 … W−1), j = row from the top (0 … H−1).
 * @param {RayCamera} cam @param {number} i @param {number} j
 * @returns {Vec3}
 */
export function rayDir(cam, i, j) {
    return screenDir(cam, ((i + 0.5) / cam.w) * 2 - 1, 1 - ((j + 0.5) / cam.h) * 2);
}

// ── Ray against boxes and cells ───────────────────────────────────────────────

/** @type {readonly ("x" | "y" | "z")[]} */
const AXES = ["x", "y", "z"];
/** Face crossed when the ray moves toward − / + along an axis (entering a box through it, or leaving a cell). */
/** @type {Record<"x" | "y" | "z", readonly [Face, Face]>} */
const FACES = { x: ["West", "East"], y: ["Down", "Up"], z: ["North", "South"] };

/**
 * Slab test of a ray against an axis-aligned box (entity boxes snapshotted from getAABB(): min = center − extent,
 * max = center + extent). Returns the entry distance and the face struck, or null on a miss.
 * A box behind the origin is a miss, and so is a box that CONTAINS the origin: from inside, its faces are back faces
 * (the game does not draw a mob around the eye either), so it never covers the whole picture.
 * @param {Vec3} o ray origin
 * @param {Vec3} d unit direction (t is in units of |d|)
 * @param {Vec3} min @param {Vec3} max
 * @param {number} [tMax] hits farther than this are misses
 * @returns {BoxHit | null}
 */
export function rayBox(o, d, min, max, tMax = Infinity) {
    let t0 = -Infinity, t1 = Infinity;
    /** @type {Face | null} */
    let face = null;
    for (const a of AXES) {
        const oa = o[a], da = d[a];
        if (Math.abs(da) < EPS) {
            if (oa < min[a] || oa > max[a]) return null; // parallel to this slab and outside it
            continue;
        }
        const tn = ((da > 0 ? min[a] : max[a]) - oa) / da; // enters this slab
        const tf = ((da > 0 ? max[a] : min[a]) - oa) / da; // leaves it
        if (tn > t0) { t0 = tn; face = FACES[a][da > 0 ? 0 : 1]; }
        if (tf < t1) t1 = tf;
        if (t0 > t1) return null;
    }
    if (face === null || t0 < 0 || t0 > tMax) return null;
    return { t: t0, face };
}

/**
 * Where a ray leaves a unit block cell (default: the cell containing the origin). For a ray that starts inside a
 * block and gets that block back at its exit face (F23: an eye inside leaves): re-cast from along(o, d, t + 0.01).
 * Returns null for a zero direction.
 * @param {Vec3} o ray origin (inside the cell)
 * @param {Vec3} d unit direction (t is in units of |d|)
 * @param {Vec3} [cell] the block location (integer corner); defaults to floor(o)
 * @returns {CellExit | null}
 */
export function rayExitCell(o, d, cell) {
    const c = cell ?? { x: Math.floor(o.x), y: Math.floor(o.y), z: Math.floor(o.z) };
    let t = Infinity;
    /** @type {Face | null} */
    let face = null;
    for (const a of AXES) {
        const da = d[a];
        if (Math.abs(da) < EPS) continue;
        const ta = ((da > 0 ? c[a] + 1 : c[a]) - o[a]) / da;
        if (ta < t) { t = ta; face = FACES[a][da > 0 ? 1 : 0]; }
    }
    if (face === null) return null;
    t = Math.max(0, t);
    return { t, face, point: along(o, d, t) };
}
