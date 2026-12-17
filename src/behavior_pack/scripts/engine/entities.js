// Film Camera — engine/entities.js: THE entity query of the camera (spec §6 visibleEntities) — what a picture's entity
// snapshot (engine/capture_world.js cameraEntities) and ctx.visibleEntities (engine/ctx.js) both run. No
// @minecraft/server import: the Dimension and its entities come in, so node:test drives it with fakes
// (tests/unit/engine_entities.test.mjs).
//
// The rules (spec §6): no item / orb / projectile / cloud / lightning types (`hiddenTypes`, excluded by the engine), no
// spectators — filtered HERE in JavaScript: an engine excludeGameModes filter drops every non-player entity (F45) — not
// `self`, not invisible (unless includeInvisible), the nearest n.
//
// v0.2, "the nearest n IN VIEW": the engine's `closest` cut counts every direction, so the old `closest: 2 × n` query
// lost the mobs in a picture as soon as 2 × n entities stood nearer in any direction (a pen, a herd or a village beside
// or behind the photographer). With a `view` (the picture: its direction, the FOV of the zoom used, its aspect) the
// query follows core/entity_view.js' pattern:
//   1. the WIDE query (closest: CAMERA_QUERY_MAX);
//   2. one location read each;
//   3. the nearest inside the picture's cone (the cone through the picture's corners), widened by BOX_REACH blocks
//      around each location — the location is the feet, the box reaches around it. A type whose box reaches farther
//      (LARGE_TYPES: the ender dragon) is asked for by type and tested with its own reach;
//   4. nearest first, until n are kept: the entity's box (getAABB) against the same cone — its bounding sphere,
//      BOX_SLACK × as large + BOX_PAD (a mob model is scaled by the box's height and turned by the body yaw: its long
//      side can pass the square box) — then the other reads (game mode, invisibility). core/capture_plan.js drops by the
//      exact box or model later; this test only has to keep everything that one keeps.
// Without a view the result is the nearest n around the origin, as before, from the same wide query (the entities
// filtered out in JavaScript no longer use up a `closest: 2 × n` cut).

import { viewHalfAngle, sphereInCone, nearestInCone } from "../core/entity_view.js";

/** GameMode.Spectator's value (2.8.0 string enum). */
export const SPECTATOR = "Spectator";
const PLAYER = "minecraft:player";
/**
 * The query's `closest`: the nearest this many entities within the radius, in every direction, get one location read
 * (in the shutter tick: once per photo). Measured on BDS 1.26.66.1 under emulation (E2E 'capture: a crowd beside the
 * photographer', four runs on 2026-12-17; means of 30 calls on a 1-ms clock): the query itself 0.1 ms for 152 entities
 * and 0.27–0.30 ms for 502; a location read 0.8–1.4 µs, a box read 2.5–4 µs. All entity reads of one shutter with the
 * cow in view and the crowd beside: 0.6–0.7 ms at 150 chickens (the v0.1 query: 1.0–1.1 ms, for 64 chickens and no
 * cow) and 1.9–2.3 ms at 500 (v0.1: 1.1–1.7 ms). Past 1,024 entities within 96 blocks the nearest 1,024 are looked at.
 * The worst case is a crowd AROUND the photographer: every neighbour within BOX_REACH of the eye gets a box read and
 * the snapshot fills up to n. One shutter's reads then took 1.7 ms with 150 chickens in a disc of 6.5 blocks around the
 * eye, 2.3 ms with 300 and 2.9 ms with 500 (a review probe: one run, means of 20 calls; the v0.1 query 1.05–1.15 ms),
 * and 3.9 ms in that E2E's last stage (500 beside, 120 around, larger mobs at the frame's edges: 168 within BOX_REACH,
 * 64 kept; one run). Of 2.1 ms for the query alone at 500 around: the engine query 0.3, the 501 location reads 0.7, the
 * cone with its sort 0.4, the reads of the nearest in view until 64 are kept 0.6 (the engine's list came nearest
 * first, with and without `closest`, in the one scene checked: not relied on).
 */
export const CAMERA_QUERY_MAX = 1024;
/** A picture's aspect (tan(hfov/2) / tan(vfov/2)) when the view names none: 4:3, the viewfinder's window. */
export const VIEW_ASPECT = 4 / 3;
/**
 * Blocks around an entity's location (its feet) that its box may reach: the wide location test before a box is read.
 * 5 covers every mob up to the ghasts (4.02 × 4 × 4.02: the far top corner is 4.91 from the feet); only the ender
 * dragon's box is wider (LARGE_TYPES). A larger value would read the box of every neighbour that far around the
 * photographer: the pen the query must not drown in.
 */
export const BOX_REACH = 5;
/**
 * The entity types whose box reaches farther from the feet than BOX_REACH, each with its reach in blocks. In the
 * vanilla data of BDS 1.26.66.1 that is the ender dragon alone (collision box 13 × 4; getAABB on that build: extent
 * 6.5, 2, 6.5 around a centre 2 above the feet — its far top corner is 10.02 from them); the next largest are the
 * ghasts. With a view each is asked for by type — one more engine query: 0.01–0.05 ms with 0–500 other entities
 * around (BDS 1.26.66.1 under emulation, means of 100–300 calls on a 1-ms clock) — and takes its own reach in the
 * location test; the wide query leaves these types out, so none is read twice. With BOX_REACH alone a dragon beside
 * the photographer was dropped while a third of the picture was its box.
 */
export const LARGE_TYPES = Object.freeze([Object.freeze({ type: "minecraft:ender_dragon", reach: 10.5 })]);
/** The box test's sphere: BOX_SLACK × the box's half-diagonal + BOX_PAD blocks (see the header, step 4). */
export const BOX_SLACK = 2;
export const BOX_PAD = 0.5;

/**
 * @typedef {import("../core/entity_view.js").Vec3} Vec3
 * @typedef {Object} EntityView  the picture the entities are for
 * @property {Vec3} dir unit view direction
 * @property {number} vfov vertical FOV in degrees (the FOV of the zoom used)
 * @property {number} [aspect] tan(hfov/2) / tan(vfov/2); default VIEW_ASPECT
 * @typedef {Object} VisibleOptions
 * @property {any} [self] the photographer (never in the result)
 * @property {boolean} [includeInvisible]
 * @property {readonly string[]} [hiddenTypes] entity types a camera never sees (ctx.js NOT_VISIBLE_TYPES)
 * @property {EntityView} [view] the nearest n IN this view; absent: the nearest n around the origin
 * @property {(e: unknown) => void} [onError] a failing engine query (the result is then empty)
 */

/** @param {unknown} v @returns {v is Vec3} */
const isVec = (v) => !!v && typeof v === "object" && Number.isFinite(/** @type {any} */ (v).x) && Number.isFinite(/** @type {any} */ (v).y) && Number.isFinite(/** @type {any} */ (v).z);

/**
 * The entities a camera can see near `origin` (see the header), nearest first, at most n.
 * @param {any} dimension a Dimension
 * @param {Vec3} origin
 * @param {number} radius
 * @param {number} n
 * @param {VisibleOptions} [o]
 * @returns {any[]}
 */
export function visibleEntities(dimension, origin, radius, n, o = {}) {
    const view = o.view && isVec(o.view.dir) && o.view.vfov > 0 && o.view.vfov < 180 ? o.view : null;
    const hidden = o.hiddenTypes ?? [];
    // the types with their own reach: only a view has a location test to widen
    const large = view ? LARGE_TYPES.filter((t) => !hidden.includes(t.type)) : [];
    let found;
    try {
        // never excludeGameModes: that filter drops EVERY non-player entity (F45) — spectators are filtered below
        found = dimension.getEntities({ location: origin, maxDistance: radius, excludeTypes: [...hidden, ...large.map((t) => t.type)], closest: CAMERA_QUERY_MAX });
    } catch (e) {
        if (o.onError) o.onError(e);
        return [];
    }
    /** @type {{ ref: any, location: Vec3, margin?: number }[]} */
    const located = [];
    for (const e of found ?? []) {
        try {
            const l = e.location;
            if (isVec(l)) located.push({ ref: e, location: l });
        } catch { /* gone */ }
    }
    for (const t of large) {
        try {
            for (const e of dimension.getEntities({ type: t.type, location: origin, maxDistance: radius }) ?? []) {
                try {
                    const l = e.location;
                    if (isVec(l)) located.push({ ref: e, location: l, margin: t.reach });
                } catch { /* gone */ }
            }
        } catch { /* a type this server does not know: none of it is here */ }
    }
    const dir = view ? view.dir : { x: 0, y: 0, z: 1 };
    const half = view ? viewHalfAngle(view.vfov, view.aspect ?? VIEW_ASPECT) : Math.PI;
    const near = nearestInCone(located, { eye: origin, dir, half, margin: view ? BOX_REACH : 0 });
    const selfId = o.self ? o.self.id : undefined;
    /** @type {any[]} */
    const out = [];
    for (const e of near) {
        if (out.length >= n) break;
        try {
            if (!e.isValid || (selfId !== undefined && e.id === selfId)) continue;
            if (view) {
                let box;
                try {
                    box = e.getAABB();
                } catch { /* no box: the location's test stands */ }
                if (box && isVec(box.center) && isVec(box.extent)) {
                    const r = BOX_SLACK * Math.hypot(box.extent.x, box.extent.y, box.extent.z) + BOX_PAD;
                    if (!sphereInCone(origin, dir, box.center, r, half)) continue;
                }
            }
            if (e.typeId === PLAYER && String(e.getGameMode()) === SPECTATOR) continue;
            if (!o.includeInvisible && e.getEffect("invisibility") !== undefined) continue;
            out.push(e);
        } catch { /* gone */ }
    }
    return out;
}
