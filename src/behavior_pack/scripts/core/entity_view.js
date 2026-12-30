// Which entities are in view — pure (no Minecraft imports), unit-tested in tests/unit/entity_view.test.mjs. Shared by
// the thermal markers (core/thermal.js nearestInCone) and by the camera's entity query (engine/entities.js: the
// picture's entities, ctx.visibleEntities), so it imports nothing of either.
//
// Why it exists: the engine's entity query (Dimension.getEntities) knows no view. Its `closest: k` cut counts the k
// nearest entities in EVERY direction, so a pen, a herd or a village beside or behind the viewer fills a small k and a
// mob ahead is never read (BDS 1.26.66.1: E2E 'viewfinder: thermal v0.2 candidates', 'capture: a crowd beside the
// photographer'). The pattern, the same for every caller:
//   1. a WIDE query (`closest: QUERY_MAX` or the caller's own, larger cut);
//   2. ONE location read per entity it returned;
//   3. nearestInCone: the nearest of them inside the view cone — here, in plain arithmetic;
//   4. the costly reads (boxes, effects, families, components) only for those.
// A cone is given by its half-angle around the unit view direction. viewHalfAngle is the cone through the corners of a
// vfov × (aspect·vfov) picture: everything the picture shows lies inside it. An entity's location is its feet, and its
// box reaches around that point — `margin` (blocks) widens the cone by the angle a sphere of that radius around the
// location subtends at its distance (sphereInCone), so a mob whose feet are just outside the frame while its body is
// in it is kept, and one standing around the eye always is.

const DEG = Math.PI / 180;

/** The engine query's `closest` of the thermal view: the nearest this many entities around the eye, in every direction. */
export const QUERY_MAX = 256;

/** @typedef {{x: number, y: number, z: number}} Vec3 */
/**
 * @typedef {Object} ViewCone
 * @property {Vec3} eye
 * @property {Vec3} dir unit view direction
 * @property {number} half half-angle in radians (≥ π: everything is inside)
 * @property {number} [margin] blocks around each location that count as the entity (its box); default 0
 */

/**
 * The half-angle (radians) of the cone around the view direction that reaches the corners of a picture with the
 * vertical FOV `vfov` (degrees) and tan(hfov/2) = aspect · tan(vfov/2): the half-diagonal of the view.
 * @param {number} vfov
 * @param {number} aspect
 * @returns {number}
 */
export function viewHalfAngle(vfov, aspect) {
    const tv = Math.tan((vfov * DEG) / 2);
    return Math.atan(Math.hypot(tv, aspect * tv));
}

/**
 * Is `point` within `half` radians of the view direction from `eye`? A point at the eye counts as inside.
 * @param {Vec3} eye
 * @param {Vec3} dir unit view direction
 * @param {Vec3} point
 * @param {number} half
 * @returns {boolean}
 */
export function inCone(eye, dir, point, half) {
    const v = { x: point.x - eye.x, y: point.y - eye.y, z: point.z - eye.z };
    const l = Math.hypot(v.x, v.y, v.z);
    if (l < 1e-9 || half >= Math.PI) return true;
    const cos = (v.x * dir.x + v.y * dir.y + v.z * dir.z) / l;
    return cos >= Math.cos(half);
}

/**
 * Does the sphere of radius `r` around `center` reach into the cone (half-angle `half` around `dir` from `eye`)? True
 * when the eye is inside the sphere; else when the centre lies within half + asin(r / distance) of the direction — the
 * rule core/capture_plan.js keeps an entity's box by.
 * @param {Vec3} eye
 * @param {Vec3} dir unit view direction
 * @param {Vec3} center
 * @param {number} r
 * @param {number} half
 * @returns {boolean}
 */
export function sphereInCone(eye, dir, center, r, half) {
    const v = { x: center.x - eye.x, y: center.y - eye.y, z: center.z - eye.z };
    const l = Math.hypot(v.x, v.y, v.z);
    if (l <= r || l < 1e-9) return true;
    const wide = half + (r > 0 ? Math.asin(Math.min(1, r / l)) : 0);
    if (wide >= Math.PI) return true;
    const cos = (v.x * dir.x + v.y * dir.y + v.z * dir.z) / l;
    return cos >= Math.cos(wide) - 1e-12;
}

/**
 * Steps 2–3 of the pattern above: of the entities a wide query returned, each with its location, those inside the view
 * cone (widened by cone.margin: sphereInCone's rule; margin 0: inCone's), nearest the eye first, at most `max`.
 * An entry's own `margin` replaces the cone's for that entity (a type whose box reaches farther from its feet than the
 * others': the ender dragon, engine/entities.js LARGE_REACH).
 * An entry whose location is no finite point is nowhere and is left out: its distance would be NaN, which no cone test
 * rejects and no sort can place (the thermal view's own loop dropped it before this module took the loop over).
 * The loop runs once per entity of the query (hundreds in a crowd, in the script engine's interpreter), so for a cone
 * narrower than a half-space it compares cosines without a trigonometric call per entity:
 * angle ≤ half + asin(m / d)  ⇔  cos(angle) ≥ cos(half)·√(1 − (m/d)²) − sin(half)·(m/d).
 * @template T
 * @param {{ref: T, location: Vec3, margin?: number}[]} located
 * @param {ViewCone} cone
 * @param {number} [max]
 * @returns {T[]}
 */
export function nearestInCone(located, cone, max = Infinity) {
    const eye = cone.eye, dir = cone.dir, half = cone.half, margin = cone.margin ?? 0;
    const ex = eye.x, ey = eye.y, ez = eye.z, fx = dir.x, fy = dir.y, fz = dir.z;
    const all = half >= Math.PI, narrow = half < Math.PI / 2;
    const cosH = Math.cos(half), sinH = Math.sin(half);
    /** @type {{ref: T, d: number}[]} */
    const seen = [];
    for (const e of located) {
        const l = e.location;
        const x = l.x - ex, y = l.y - ey, z = l.z - ez;
        const d = Math.sqrt(x * x + y * y + z * z);
        if (!(d < Infinity)) continue;
        const m = e.margin === undefined ? margin : e.margin;
        if (!all && d >= 1e-9 && d > m) {
            if (!narrow) {
                if (m > 0 ? !sphereInCone(eye, dir, l, m, half) : !inCone(eye, dir, l, half)) continue;
            } else if (m > 0) {
                const s = m / d;
                if ((x * fx + y * fy + z * fz) / d < cosH * Math.sqrt(1 - s * s) - sinH * s - 1e-12) continue;
            } else if ((x * fx + y * fy + z * fz) / d < cosH) continue;
        }
        seen.push({ ref: e.ref, d });
    }
    seen.sort((a, b) => a.d - b.d);
    return (max < seen.length ? seen.slice(0, Math.max(0, max)) : seen).map((x) => x.ref);
}
