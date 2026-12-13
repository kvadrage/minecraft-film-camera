// SPIKE v0.2 thermal (spikes/stage2/thermal, scratch copy of src core/thermal.js; never shipped): the v0.1 code below is
// unchanged except filterCandidates' optional `max`; the v0.2 placement (projected markers, x-ray, minimum angular size)
// is appended at the end ("v0.2 spike"), its numbers in core/thermal_knobs.js.
//
// Thermal markers (spec §5 "Thermal markers", §11 budgets) — pure (no Minecraft imports), unit-tested in
// tests/unit/thermal.test.mjs. The engine queries, reads boxes, casts rays and spawns; this module decides.
//
//  * Candidates, refreshed every CANDIDATE_REFRESH_TICKS from the engine's entity query within 40 blocks (vf_thermal.js:
//    items, projectiles … excluded by type, spectators in JavaScript — F45): not the viewer, not the inanimate family, not
//    armor_stand, not an invisible PLAYER (fairness; invisible mobs still glow), not a heat class "none" type, and
//    inside the view cone: half-angle = CONE_FACTOR × the half-diagonal FOV of the viewfinder (vfov + 4:3 aspect).
//    Nearest first, at most CANDIDATE_MAX.
//  * Per emission and candidate: a fresh getAABB() {center, extent} → 1–4 points inside the box (by its height,
//    jittered with an injected rng), each moved toward the viewer's eye onto the box surface + SURFACE_GAP (retail P2,
//    2026-12-13: depth-tested points INSIDE the box were hidden by the mob's own body; on the side facing the viewer
//    they glow in front of it) → player.spawnParticle(PARTICLE_ID, p, MolangVariableMap {variable.color = the heat
//    colour, variable.size = clamp(0.6·width, 0.3, 0.8)}) (F6; spec §5 said clamp(0.25·width, 0.15, 0.6), raised
//    after the retail probe).
//  * Colours by heat class (data/entity_colors_v1.js HEAT_MARKER_RGB): warm mob orange, player pale, hot (blaze,
//    magma_cube, strider; any burning entity) yellow-white, undead and golems dim violet. Unknown types are warm.
//  * Hot blocks: a 16×12 ray grid over the view, cast over HOT_GRID_TICKS ticks (3 rows per tick), once per second
//    per viewer; hits whose block has the table's hot flag (data/block_colors_v1.js) are de-duplicated per block and
//    the nearest HOT_MAX kept; each gets one particle every second emission (every 6 ticks at the base interval), at
//    the hit point pulled 0.1 toward the eye so the depth-tested particle is not buried in the block.
//  * Budgets: at most VIEWER_BUDGET spawns per viewer per emission (entities nearest first, then hot blocks) and
//    TICK_BUDGET per tick server-wide (viewers served in a rotating order, the rest dropped for that tick). Viewers
//    are staggered by their index (viewer k emits when (tick + k) % interval == 0). The emission interval backs off
//    3 → 6 → 9 ticks when the total per-emission demand of all viewers divided by the interval exceeds TICK_BUDGET,
//    and steps back down only with 20 % headroom.
//  * Particles are depth-tested (no x-ray); the engine swallows unloaded-chunk throws.

import { entityColor, DEFAULT_ENTITY_COLOR, HEAT_MARKER_RGB } from "../data/entity_colors_v1.js";
import { blockColor } from "../data/block_colors_v1.js";
import { basisFromView, rayCamera, rayDir } from "./raymath.js";

export const PARTICLE_ID = "filmcam:heat";
export const CANDIDATE_REFRESH_TICKS = 10;
export const CANDIDATE_RADIUS = 40;
export const CANDIDATE_MAX = 16;
export const CONE_FACTOR = 1.3;
/** The viewfinder's aspect (CAPTURE_ASPECT, 4:3). */
export const VIEW_ASPECT = 4 / 3;
/** Emission intervals by backoff level. */
export const EMIT_INTERVALS = Object.freeze([3, 6, 9]);
export const VIEWER_BUDGET = 48;
export const TICK_BUDGET = 160;
/** Step the interval back down only when the smaller one fits within this share of TICK_BUDGET. */
export const BACKOFF_HEADROOM = 0.8;
/** variable.size = clamp(SIZE_K · width, SIZE_MIN, SIZE_MAX) (raised from 0.25 / 0.15 / 0.6 after the retail probe). */
export const SIZE_K = 0.6;
export const SIZE_MIN = 0.3;
export const SIZE_MAX = 0.8;
/** A marker point sits this far outside the box surface, on the side facing the viewer's eye. */
export const SURFACE_GAP = 0.05;
/** One marker point per this much box height (1–4 points). */
export const POINT_EVERY = 0.7;
export const POINTS_MAX = 4;
export const HOT_GRID_W = 16;
export const HOT_GRID_H = 12;
export const HOT_GRID_TICKS = 4;
export const HOT_GRID_PERIOD = 20;
export const HOT_RAY_MAX = 40;
export const HOT_MAX = 24;
/** Hot blocks emit on every this-many-th emission (every 6 ticks at the base interval). */
export const HOT_EVERY_EMISSIONS = 2;
export const HOT_PULL = 0.1;
export const HOT_SIZE = 0.4;

const DEG = Math.PI / 180;

/** @typedef {import("./raymath.js").Vec3} Vec3 */
/** @typedef {import("../data/entity_colors_v1.js").HeatClass} HeatClass */
/** @typedef {{center: Vec3, extent: Vec3}} Aabb  Entity.getAABB() */
/**
 * @typedef {Object} EntityInfo one entity of the engine's visibleEntities query
 * @property {string} id
 * @property {string} typeId
 * @property {Vec3} location
 * @property {boolean} [isPlayer]
 * @property {boolean} [invisible] minecraft:invisibility
 * @property {string[]} [families] minecraft:type_family
 * @property {boolean} [onFire] minecraft:onfire
 */
/** @typedef {{id: string, heat: HeatClass, dist: number}} Candidate */
/** @typedef {{x: number, y: number, z: number, rgb: readonly number[], size: number}} Spawn */
/** @typedef {{key: string, p: Vec3, dist: number}} HotBlock */
/** @typedef {{block: Vec3, typeId: string, point: Vec3, dir: Vec3, dist: number}} RayHit  one grid ray's hit */

/** @param {number} v @param {number} lo @param {number} hi */
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * The cone half-angle (radians): CONE_FACTOR × the half-diagonal of a vfov × (aspect·vfov) view, at most π.
 * @param {number} vfov vertical FOV in degrees (the FOV set)
 * @param {number} [aspect]
 * @returns {number}
 */
export function coneHalfAngle(vfov, aspect = VIEW_ASPECT) {
    const tv = Math.tan((vfov * DEG) / 2);
    const diag = Math.atan(Math.hypot(tv, aspect * tv));
    return Math.min(Math.PI, CONE_FACTOR * diag);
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
 * The heat class of an entity: a burning entity is hot; otherwise its type's class (unknown types: warm).
 * @param {{typeId: string, onFire?: boolean}} e
 * @returns {HeatClass}
 */
export function heatOf(e) {
    if (e.onFire === true) return "hot";
    return (entityColor(e.typeId) ?? DEFAULT_ENTITY_COLOR).heat;
}

/**
 * Is the candidate list due for a refresh (every CANDIDATE_REFRESH_TICKS since the thermal view started)?
 * @param {number} tick
 * @param {number} start
 * @returns {boolean}
 */
export function candidatesDue(tick, start) {
    return (((tick - start) % CANDIDATE_REFRESH_TICKS) + CANDIDATE_REFRESH_TICKS) % CANDIDATE_REFRESH_TICKS === 0;
}

/** The marker colour of a heat class (r, g, b in 0…1), null for none. @param {HeatClass} heat */
export function markerColor(heat) {
    return HEAT_MARKER_RGB[heat];
}

/**
 * Candidate filter (see the header), nearest first, at most CANDIDATE_MAX.
 * @param {EntityInfo[]} entities
 * @param {{id: string, eye: Vec3, dir: Vec3, vfov: number, aspect?: number}} viewer
 * @returns {Candidate[]}
 */
export function filterCandidates(entities, viewer, max = CANDIDATE_MAX) {
    const half = coneHalfAngle(viewer.vfov, viewer.aspect ?? VIEW_ASPECT);
    /** @type {Candidate[]} */
    const out = [];
    for (const e of entities) {
        if (e.id === viewer.id || e.typeId === "minecraft:armor_stand") continue;
        if (e.families && e.families.includes("inanimate")) continue;
        if (e.isPlayer === true && e.invisible === true) continue;
        const heat = heatOf(e);
        if (markerColor(heat) === null) continue;
        if (!inCone(viewer.eye, viewer.dir, e.location, half)) continue;
        const dist = Math.hypot(e.location.x - viewer.eye.x, e.location.y - viewer.eye.y, e.location.z - viewer.eye.z);
        out.push({ id: e.id, heat, dist });
    }
    out.sort((a, b) => a.dist - b.dist || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return out.slice(0, max);
}

/** variable.size of a box: clamp(0.6·width, 0.3, 0.8), width = the larger horizontal side. @param {Aabb} box */
export function markerSize(box) {
    const width = 2 * Math.max(Math.abs(box.extent.x), Math.abs(box.extent.z));
    return clamp(SIZE_K * width, SIZE_MIN, SIZE_MAX);
}

/** The number of points for a box: one per POINT_EVERY of height, 1…4. @param {Aabb} box */
export function pointCount(box) {
    const h = 2 * Math.abs(box.extent.y);
    return clamp(Math.ceil(h / POINT_EVERY), 1, POINTS_MAX);
}

/**
 * 1–4 points strictly inside the box: evenly spaced in height (one per band), jittered within the inner half of the
 * box horizontally and the inner half of each band vertically.
 * @param {Aabb} box
 * @param {() => number} rng values in [0, 1)
 * @returns {Vec3[]}
 */
export function pointsInBox(box, rng) {
    const n = pointCount(box);
    const c = box.center, ex = Math.abs(box.extent.x), ey = Math.abs(box.extent.y), ez = Math.abs(box.extent.z);
    const band = (2 * ey) / n;
    /** @type {Vec3[]} */
    const pts = [];
    for (let k = 0; k < n; k++) {
        pts.push({
            x: c.x + (rng() - 0.5) * ex,
            y: c.y - ey + band * (k + 0.5) + (rng() - 0.5) * band * 0.5,
            z: c.z + (rng() - 0.5) * ez,
        });
    }
    return pts;
}

/**
 * A point inside the box moved toward the eye onto the box surface, then SURFACE_GAP further: the first box face the
 * segment point → eye crosses (the slab exit of the ray from the point toward the eye). The result is visible from
 * the eye unless something else is in between (the depth-tested particle is no longer buried in the mob). Unchanged
 * when the eye is inside the box (nothing to face) or at the point; never placed at or behind the eye.
 * @param {Vec3} p a point inside the box
 * @param {Aabb} box
 * @param {Vec3} eye the viewer's eye
 * @param {number} [gap]
 * @returns {Vec3}
 */
export function towardEye(p, box, eye, gap = SURFACE_GAP) {
    const dx = eye.x - p.x, dy = eye.y - p.y, dz = eye.z - p.z;
    const len = Math.hypot(dx, dy, dz);
    if (!(len > 1e-9)) return { x: p.x, y: p.y, z: p.z };
    const u = { x: dx / len, y: dy / len, z: dz / len };
    const c = box.center, e = { x: Math.abs(box.extent.x), y: Math.abs(box.extent.y), z: Math.abs(box.extent.z) };
    let exit = Infinity;
    for (const a of /** @type {("x" | "y" | "z")[]} */ (["x", "y", "z"])) {
        if (Math.abs(u[a]) < 1e-12) continue;
        const bound = u[a] > 0 ? c[a] + e[a] : c[a] - e[a];
        exit = Math.min(exit, Math.max(0, (bound - p[a]) / u[a]));
    }
    if (!Number.isFinite(exit) || exit >= len) return { x: p.x, y: p.y, z: p.z }; // the eye is inside the box
    let t = exit + gap;
    if (t >= len) t = (exit + len) / 2; // an eye closer than the gap: stay between the surface and the eye
    return { x: p.x + u.x * t, y: p.y + u.y * t, z: p.z + u.z * t };
}

/**
 * The spawns of one entity this emission. With the viewer's eye the points sit on the side of the box facing it
 * (towardEye); without one they stay inside the box (the stage-0 placement).
 * @param {HeatClass} heat
 * @param {Aabb} box a fresh getAABB()
 * @param {() => number} rng
 * @param {Vec3} [eye] the viewer's eye (getHeadLocation())
 * @returns {Spawn[]}
 */
export function entitySpawns(heat, box, rng, eye) {
    const rgb = markerColor(heat);
    if (rgb === null) return [];
    const size = markerSize(box);
    return pointsInBox(box, rng).map((q) => {
        const p = eye ? towardEye(q, box, eye) : q;
        return { x: p.x, y: p.y, z: p.z, rgb, size };
    });
}

/** @param {number} level @returns {number} */
export function intervalFor(level) {
    return EMIT_INTERVALS[clamp(Math.trunc(level) || 0, 0, EMIT_INTERVALS.length - 1)];
}

/**
 * The backoff level for the next ticks from the total per-emission demand of every thermal viewer (each already
 * capped at VIEWER_BUDGET): the smallest interval whose average load demand / interval fits TICK_BUDGET; stepping down
 * needs BACKOFF_HEADROOM; never beyond the last level.
 * @param {number} level the current level (0, 1, 2)
 * @param {number} demand Σ spawns per emission over all viewers
 * @returns {number}
 */
export function nextLevel(level, demand) {
    let l = clamp(Math.trunc(level) || 0, 0, EMIT_INTERVALS.length - 1);
    while (l < EMIT_INTERVALS.length - 1 && demand / EMIT_INTERVALS[l] > TICK_BUDGET) l++;
    while (l > 0 && demand / EMIT_INTERVALS[l - 1] <= TICK_BUDGET * BACKOFF_HEADROOM) l--;
    return l;
}

/**
 * Viewers that emit this tick (indices into the engine's stable viewer list), in a rotating order so the tick budget
 * does not always starve the same viewer.
 * @param {number} count the number of thermal viewers
 * @param {number} tick
 * @param {number} level
 * @returns {number[]}
 */
export function dueViewers(count, tick, level) {
    const iv = intervalFor(level);
    /** @type {number[]} */
    const due = [];
    for (let k = 0; k < count; k++) if ((((tick + k) % iv) + iv) % iv === 0) due.push(k);
    if (due.length < 2) return due;
    const r = Math.floor(tick / iv) % due.length;
    return [...due.slice(r), ...due.slice(0, r)];
}

/**
 * Does this emission of a viewer include its hot blocks (every HOT_EVERY_EMISSIONS-th emission)?
 * @param {number} tick
 * @param {number} level
 * @returns {boolean}
 */
export function hotDue(tick, level) {
    return Math.floor(tick / intervalFor(level)) % HOT_EVERY_EMISSIONS === 0;
}

/**
 * One viewer's emission: entity markers nearest first, then hot blocks, capped at min(VIEWER_BUDGET, budgetLeft).
 * An entity's points are never split: one that does not fit entirely is skipped (a farther, smaller one may still fit).
 * @param {{heat: HeatClass, box: Aabb}[]} entities this viewer's candidates (nearest first) with fresh boxes
 * @param {HotBlock[]} hot this viewer's hot blocks (nearest first)
 * @param {boolean} includeHot hotDue()
 * @param {() => number} rng
 * @param {number} [budgetLeft] what the tick budget still allows
 * @param {Vec3} [eye] the viewer's eye: entity points go on the side of each box facing it (entitySpawns)
 * @returns {Spawn[]}
 */
export function viewerSpawns(entities, hot, includeHot, rng, budgetLeft = TICK_BUDGET, eye = undefined) {
    const cap = Math.max(0, Math.min(VIEWER_BUDGET, budgetLeft));
    /** @type {Spawn[]} */
    const out = [];
    for (const e of entities) {
        const s = entitySpawns(e.heat, e.box, rng, eye);
        if (out.length + s.length <= cap) out.push(...s);
    }
    if (includeHot) {
        const rgb = /** @type {readonly number[]} */ (HEAT_MARKER_RGB.hot);
        for (const h of hot) {
            if (out.length >= cap) break;
            out.push({ x: h.p.x, y: h.p.y, z: h.p.z, rgb, size: HOT_SIZE });
        }
    }
    return out;
}

/**
 * The spawns a viewer would like per emission (for nextLevel): its entities' points + its hot blocks, ≤ VIEWER_BUDGET.
 * @param {{box: Aabb}[]} entities
 * @param {number} hotCount
 * @returns {number}
 */
export function viewerDemand(entities, hotCount) {
    let n = 0;
    for (const e of entities) n += pointCount(e.box);
    return Math.min(VIEWER_BUDGET, n + hotCount);
}

// ── Hot-block grid ────────────────────────────────────────────────────────────

/**
 * The grid rows to cast this tick for a viewer whose thermal view started at `start`: HOT_GRID_H / HOT_GRID_TICKS rows
 * on each of the first HOT_GRID_TICKS ticks of every HOT_GRID_PERIOD; [] otherwise.
 * @param {number} tick
 * @param {number} start
 * @returns {number[]}
 */
export function hotGridRows(tick, start) {
    const k = (((tick - start) % HOT_GRID_PERIOD) + HOT_GRID_PERIOD) % HOT_GRID_PERIOD;
    if (k >= HOT_GRID_TICKS) return [];
    const per = HOT_GRID_H / HOT_GRID_TICKS;
    /** @type {number[]} */
    const rows = [];
    for (let j = k * per; j < (k + 1) * per; j++) rows.push(j);
    return rows;
}

/** Is this the grid's last tick of the cycle (collect the hits now)? @param {number} tick @param {number} start */
export function hotGridDone(tick, start) {
    return (((tick - start) % HOT_GRID_PERIOD) + HOT_GRID_PERIOD) % HOT_GRID_PERIOD === HOT_GRID_TICKS - 1;
}

/**
 * The rays of some grid rows over the viewfinder (the §6 pixel-ray convention on a 16×12 grid).
 * @param {Vec3} dir the view direction
 * @param {number} yaw getRotation().y (for a vertical view)
 * @param {number} vfov
 * @param {number[]} rows
 * @param {number} [aspect]
 * @returns {{i: number, j: number, dir: Vec3}[]}
 */
export function hotGridRays(dir, yaw, vfov, rows, aspect = VIEW_ASPECT) {
    const cam = rayCamera(basisFromView(dir, yaw), HOT_GRID_W, HOT_GRID_H, vfov, aspect);
    /** @type {{i: number, j: number, dir: Vec3}[]} */
    const out = [];
    for (const j of rows) for (let i = 0; i < HOT_GRID_W; i++) out.push({ i, j, dir: rayDir(cam, i, j) });
    return out;
}

/** Is a block id hot (the table's hot flag)? @param {string} typeId */
export function isHotBlock(typeId) {
    return blockColor(typeId)?.hot === true;
}

/**
 * One grid cycle's hits → the hot blocks: hot ids only, one per block (the nearest hit), nearest first, at most
 * HOT_MAX; each at its hit point pulled HOT_PULL toward the eye.
 * @param {RayHit[]} hits
 * @returns {HotBlock[]}
 */
export function collectHot(hits) {
    /** @type {Map<string, HotBlock>} */
    const by = new Map();
    for (const h of hits) {
        if (!isHotBlock(h.typeId)) continue;
        const key = `${Math.floor(h.block.x)},${Math.floor(h.block.y)},${Math.floor(h.block.z)}`;
        const old = by.get(key);
        if (old && old.dist <= h.dist) continue;
        const p = { x: h.point.x - h.dir.x * HOT_PULL, y: h.point.y - h.dir.y * HOT_PULL, z: h.point.z - h.dir.z * HOT_PULL };
        by.set(key, { key, p, dist: h.dist });
    }
    return [...by.values()].sort((a, b) => a.dist - b.dist || (a.key < b.key ? -1 : 1)).slice(0, HOT_MAX);
}

// ── v0.2 spike: projected markers on the line of sight, x-ray, minimum angular size ─────────────────────────────
// Every v0.2 marker lies on the segment eye → target, so it shows at the target's screen position whatever its distance
// (the photographer cannot move while raised: no parallax). Its billboard size = angle × its own distance, so its
// angular size does not depend on where on the line it sits. Clear sight: at min(distance, projectMax). Occluded:
// just in front of the first occluding block (that segment is clear by definition, so the depth test keeps it).

/** A target point closer to its line-of-sight hit than this counts as visible (the hit is the target's own cell). */
export const LOS_EPS = 0.05;

/**
 * @typedef {Object} TargetV2 one marker aim of a candidate
 * @property {Vec3} q the aim point (near: on the box surface facing the eye; far: the box centre)
 * @property {number} d |q − eye|
 * @property {number} ang the angular size in variable.size units per block of distance (radians)
 * @property {number} dc the box centre's distance (x-ray range test)
 * @property {Vec3} u the unit direction eye → q
 */
/** @typedef {{x: number, y: number, z: number, size: number, occluded: boolean, m: number}} MarkV2 */

/** @param {Vec3} a @param {Vec3} b */
const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/**
 * The aims of one candidate (see the header of the section).
 * @param {Aabb} box a fresh getAABB()
 * @param {Vec3} eye
 * @param {() => number} rng
 * @param {any} K core/thermal_knobs.js KNOBS
 * @returns {TargetV2[]}
 */
export function targetsV2(box, eye, rng, K) {
    const c = box.center;
    const dc = dist3(c, eye);
    const minA = (K.minAngleDeg * Math.PI) / 180;
    /** @param {Vec3} q @param {number} ang @returns {TargetV2 | null} */
    const aim = (q, ang) => {
        const d = dist3(q, eye);
        if (!(d > 1e-6)) return null;
        return { q, d, ang, dc, u: { x: (q.x - eye.x) / d, y: (q.y - eye.y) / d, z: (q.z - eye.z) / d } };
    };
    /** @type {TargetV2[]} */
    const out = [];
    if (dc < K.nearPointsD) {
        const size = markerSize(box) * K.sizeK;
        for (const q0 of pointsInBox(box, rng)) {
            const q = towardEye(q0, box, eye);
            const d = dist3(q, eye);
            const t = aim(q, Math.max(minA * K.sizeK, size / Math.max(d, 1e-3)));
            if (t) out.push(t);
        }
        return out;
    }
    const side = 2 * Math.max(Math.abs(box.extent.x), Math.abs(box.extent.y), Math.abs(box.extent.z));
    const t = aim({ x: c.x, y: c.y, z: c.z }, Math.max(minA, (K.blobK * side) / dc) * K.sizeK);
    if (t) out.push(t);
    return out;
}

/**
 * The marker of one aim after the line-of-sight rays (null: hidden).
 * Occluded markers are pulled toward the eye by occPull plus what keeps the camera-facing billboard in front of an
 * oblique wall: radius (≈ size) × tan(angle between the ray and the face normal), i.e. a share ang × tan α of the
 * distance (the billboard grows with its distance, so the pull is a share of it), at most half the way.
 * @param {Vec3} eye
 * @param {TargetV2} t
 * @param {{hitT: number, backT: number, cos?: number}} los hitT: eye → the first occluding block's entry on the way
 *   to t.q (Infinity: none); backT: t.q → the first block toward the eye (read only when occluded; Infinity: none);
 *   cos: |u · the hit face's normal| (1: head-on)
 * @param {boolean} xrayOk this candidate may be shown through blocks (players: the xrayPlayers rule)
 * @param {any} K
 * @returns {MarkV2 | null}
 */
export function markV2(eye, t, los, xrayOk, K) {
    const hitT = los.hitT;
    const occluded = hitT < t.d - LOS_EPS;
    if (!occluded) {
        const m = Math.min(t.d, K.projectMax);
        return { x: eye.x + t.u.x * m, y: eye.y + t.u.y * m, z: eye.z + t.u.z * m, size: t.ang * m, occluded: false, m };
    }
    if (!K.xray || !xrayOk || t.dc > K.xrayRange) return null;
    const far = t.d - los.backT; // the last occluding surface on this line, seen from the eye
    if (!(far - hitT <= K.xraySpan)) return null;
    const cos = Math.min(1, Math.max(0.3, los.cos ?? 1));
    const tan = Math.sqrt(1 - cos * cos) / cos;
    const m = Math.max(hitT * 0.5, Math.min(hitT - K.occPull, hitT * (1 - t.ang * tan)));
    if (!(m > 0.05)) return null;
    return { x: eye.x + t.u.x * m, y: eye.y + t.u.y * m, z: eye.z + t.u.z * m, size: t.ang * m, occluded: true, m };
}

/**
 * Is a candidate allowed through blocks? Mobs always; players by K.xrayPlayers ("always" | "notSneaking" | "never").
 * @param {{isPlayer?: boolean, sneaking?: boolean}} c
 * @param {any} K
 */
export function xrayAllowed(c, K) {
    if (!c.isPlayer) return true;
    if (K.xrayPlayers === "never") return false;
    if (K.xrayPlayers === "notSneaking") return c.sneaking !== true;
    return true;
}

/** The marker colour of a heat class under the knobs (cold override). @param {HeatClass} heat @param {any} K */
export function markerColorV2(heat, K) {
    if (heat === "cold" && Array.isArray(K.coldRgb)) return K.coldRgb;
    return HEAT_MARKER_RGB[heat];
}
