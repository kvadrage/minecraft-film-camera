// Thermal markers (spec §5 "Thermal markers", §11 budgets; v0.2: owner wish 6, docs/v0.2-PLAN.md "T", the thermal spike
// spikes/stage2/thermal with its skeptic's corrections) — pure (no Minecraft imports), unit-tested in
// tests/unit/thermal.test.mjs. The engine queries, reads boxes, casts rays and spawns; this module decides.
//
//  * Candidates, refreshed every CANDIDATE_REFRESH_TICKS from the engine's entity query within 64 blocks (the iPad's
//    ticking range at simulation distance 4; vf_thermal.js: items, projectiles … excluded by type, spectators in
//    JavaScript — F45): not the viewer, not the inanimate family, not armor_stand, not an invisible PLAYER (never, also
//    through walls; invisible mobs still glow), not a heat class "none" type, and inside the view cone: half-angle =
//    CONE_FACTOR × the half-diagonal FOV of the viewfinder (vfov + 4:3 aspect). Nearest first, at most CANDIDATE_MAX 40
//    (= RAY_BUDGET: one emission can give every candidate one ray — the herd fix, below; 24 before the v0.2 walk).
//    The engine's query knows no cone — its `closest` cut counts every direction — so it asks for the QUERY_MAX nearest
//    and nearestInCone picks the PREFILTER_MAX nearest IN VIEW from one location read each, before the costly reads
//    (families, effects, fire): a herd beside or behind the viewer never pushes a far mob ahead out of the list.
//    A location is the entity's FEET. For nearly every mob that is its place in the view; a type whose box reaches far
//    from its feet (the ender dragon: 13 × 4 × 13 — the engine's table, engine/entities.js LARGE_TYPES, as for the
//    camera's pictures) comes with a `margin` in blocks, and both cone tests then keep it while a sphere of that
//    radius around its feet reaches into the cone: a dragon beside the viewer, its feet out of the cone and its body
//    in view, was no candidate at all. That sphere is generous (it also keeps a dragon right behind the viewer): at
//    the emission, with the box read, a wide box whose nearest point (focusOf) is outside the cone gets no ray and no
//    marker — the camera's query does the same in two steps (engine/entities.js: the location, then the box).
//  * v0.2 projected markers (emitV2): every marker lies ON THE LINE OF SIGHT eye → its aim, its billboard sized by angle
//    (variable.size = the billboard HALF-size = angle × the marker's own distance), so it shows at the target's screen
//    position with the target's angular size wherever on the line it sits (the raised photographer cannot move: no
//    parallax). Aims (targetsV2): a candidate nearer than NEAR_POINTS_D keeps the v0.1 points — 1–4 inside a fresh
//    getAABB() by its height (jittered with an injected rng), each moved toward the eye onto the box surface +
//    SURFACE_GAP (retail P2: points inside were hidden by the mob's body) — and the v0.1 size clamp(0.6·width, 0.3,
//    0.8), at least MIN_ANGLE; a farther one is ONE blob at the box centre of max(MIN_ANGLE, BLOB_K × its larger side /
//    distance). The points of a WIDE box (a horizontal half-side over WIDE_EXTENT: the dragon) are spread around its
//    FOCUS instead of its centre — the point of the box nearest the view axis by angle (focusOf): the part of the body
//    the photographer looks at, or the edge of it that is in view, is what glows. A FAR wide box whose centre lies
//    outside the picture (the cone through its corners, pictureHalfAngle) gets its one marker at its focus too, with a
//    near point's size: its blob at the centre — off the picture, sized by the whole box — showed nothing of a body
//    partly in view (a dragon 16–40 blocks beside the view axis, most of all at 2×).
//    One occlusion ray per aim (liquids hit, passable blocks skipped; the engine): clear sight → drawn at
//    min(distance, PROJECT_MAX) (a far blob is drawn nearer, scaled: no ticking-range throw of spawnParticle, no fog);
//    occluded → a far blob first tries its box top (TOP_AIM: a cow's back over a wall shows bright, the skeptic's
//    partly-hidden case), else, x-ray: drawn just in front of the first occluding block's near face (markV2: pulled
//    OCC_PULL, more on an oblique face), at OCC_DIM brightness, only when the box centre is ≤ XRAY_RANGE away and the
//    occluder is at most XRAY_SPAN THICK — a house wall shows a mob, a hill or the ground under a cave does not. The
//    thickness (occluderThickness, the v0.2 walk: a wall exactly 3 thick never showed the mob, the span ALONG the line
//    is 3 / cos θ) is the occluded span on that line (first → last occluding surface: a reverse ray from the aim toward
//    the eye, cached per candidate for SPAN_CACHE_TICKS; no surface found = the whole rest of the way) times the cosine
//    between the line and the near face's normal, that cosine taken as at least XRAY_COS_MIN: a line within 60° of
//    square on to the wall measures the wall's own thickness; a more grazing line counts half the stone along it (a
//    3-thick wall then hides from about 60° on, a 4-thick one at every angle).
//    Water (the v0.2 walk: the line-of-sight ray passes through water on BDS 1.26.70.3, so deep water hid nothing):
//    for a candidate the engine reads as in water (Entity.isInWater) each aim walks the water cells back from the aim
//    toward the eye (waterWalk over the engine's block reads, at most WATER_WALK_MAX blocks): an aim inside water is
//    occluded from where the line enters that water, the water's surface is the face, and the span reaches the aim — so
//    a mob under a little water shows dimmed, under deep water (thicker than XRAY_SPAN by the same rule) it is hidden,
//    a mob swimming at the surface shows bright above it and dimmed below, a mob in a puddle the same. No reverse ray is
//    needed for an aim in water (the water reaches it), and none at all when the water alone is thicker than XRAY_SPAN.
//    The walks read blocks, so they have a budget of their own (WATER_READ_BUDGET per viewer per emission; a candidate
//    whose walk does not fit waits, first in line). The viewer's own eye is never in water (core/standing.js refuses
//    the raise there). Known limits: water elsewhere on a line — a waterfall in front of a mob on land — is not seen (the
//    ray passes it); with a block before the water (a window, leaves) the span runs from that block to the aim, the
//    air between them included.
//    Players: like mobs, but through blocks (and water) only when not sneaking. A ray that throws (a non-ticking chunk)
//    hides that aim.
//    The herd (the v0.2 walk's skeptic: 24 cows ahead used up the 40 rays every emission, 4 cows behind them in clear
//    sight never got a marker): an emission first gives every candidate ONE aim (its middle point), those served least
//    recently first (env.served, per viewer: a candidate that got no ray last time leads the next emission), and only
//    then the other aims of the near candidates with the rays and spawns left, nearest first. Every candidate in view is
//    marked within a few emissions (all at once while one ray each fits), the budgets unchanged.
//  * Colours by heat class (data/entity_colors_v1.js HEAT_MARKER_RGB, v0.2 cold override): warm mob orange, player
//    pale, hot (blaze, magma_cube, strider; any burning entity) yellow-white, undead and golems cyan-white COLD_RGB
//    (the frozen table's dim violet before v0.2). Unknown types are warm.
//  * Hot blocks: a 16×12 ray grid over the view, cast over HOT_GRID_TICKS ticks (3 rows per tick), once per second
//    per viewer, each second shifted by a sub-cell offset (HOT_JITTER, four places: the v0.2 walk missed 2×2 pools 8–9
//    blocks out under a shallow look, thinner than a row); hits whose block has the table's hot flag
//    (data/block_colors_v1.js) are de-duplicated per block, kept for HOT_KEEP_CYCLES cycles after the last one that
//    found them (while the engine still reads that block there and it is in the picture) and the nearest HOT_MAX
//    shown; each gets one particle every second emission (every 6 ticks at the base interval). Fire and soul fire are
//    never struck by a ray (the walk: fire never glowed): the engine reads the cell in front of each hit (the one the
//    ray crossed just before), so fire burning on a block the grid hits is found. A full hot block's marker sits over
//    the centre of the struck face, lifted HOT_LIFT (> its disc radius HOT_SIZE) along the face's normal, so the
//    depth-tested disc shows whole (the walk: discs half sunk into lava and magma); a small one's (SMALL_HOT_TYPES: a
//    torch, a lantern, fire …) on the ray's line of sight HOT_LIFT in front of its cell — over the part the ray struck,
//    not a block off it beside a face of the empty cell around it.
//  * Budgets: at most VIEWER_BUDGET spawns per viewer per emission (one per candidate first, then the near candidates'
//    other points, then hot blocks) and TICK_BUDGET per tick server-wide (viewers served in a rotating order, the rest
//    dropped for that tick); at most RAY_BUDGET occlusion rays per viewer per emission (line of sight, top and reverse
//    rays together — the skeptic: uncapped rays cost 1.4× v0.1 in dense scenes; a candidate whose rays did not fit waits
//    for the next emission, first in line). Viewers are staggered by their index (viewer k emits when
//    (tick + k) % interval == 0). The emission interval backs off 3 → 6 → 9 ticks when the total per-emission demand of
//    all viewers (spawns + RAY_WEIGHT × rays) divided by the interval exceeds TICK_BUDGET, and steps back down only with
//    20 % headroom.
//  * Particles are depth-tested (the x-ray is the placement in front of the occluder); the engine swallows
//    unloaded-chunk throws.

import { entityColor, DEFAULT_ENTITY_COLOR, HEAT_MARKER_RGB } from "../data/entity_colors_v1.js";
import { blockColor } from "../data/block_colors_v1.js";
import { basisFromView, rayCamera, screenDir, rayExitCell } from "./raymath.js";
import { QUERY_MAX, viewHalfAngle, inCone, sphereInCone, nearestInCone as nearestIn } from "./entity_view.js";

export const PARTICLE_ID = "filmcam:heat";
export const CANDIDATE_REFRESH_TICKS = 10;
export const CANDIDATE_RADIUS = 64;
/** Candidates per viewer: as many as one emission can give one ray each (RAY_BUDGET; 24 before the v0.2 walk's herd fix). */
export const CANDIDATE_MAX = 40;
/**
 * The engine query's `closest`: the nearest this many entities around the eye, in every direction (one location read
 * each) — core/entity_view.js QUERY_MAX (256), the module the camera's entity query shares the view test with.
 */
export { QUERY_MAX, inCone };
/** Of those, the nearest this many inside the view cone get the full read (filterCandidates then keeps CANDIDATE_MAX living ones). */
export const PREFILTER_MAX = 2 * CANDIDATE_MAX;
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
/** A hot block's marker: variable.size — the billboard's half-size, so the disc's radius is at most this. */
export const HOT_SIZE = 0.4;
/** A hot block's marker sits this far off the struck face along its normal: more than the disc's radius (HOT_SIZE), so
 * the depth-tested disc never dips into the block, whatever way it faces (the v0.2 walk: half domes on lava and magma). */
export const HOT_LIFT = HOT_SIZE + 0.05;
/**
 * The hot grid's sub-cell offsets, one per grid cycle (fractions of a cell: across, down; the cycle's index mod 4): a
 * 4-rooks pattern — over four cycles every row is cast at four heights a quarter of a row apart, every column at four
 * places, so a pool thinner than a row (2 × 2 blocks 8–9 out under a shallow look: ~2.5° of a 5° row) is struck within
 * four seconds, with the same 192 rays a second.
 */
export const HOT_JITTER = Object.freeze([
    Object.freeze([-0.375, -0.125]), Object.freeze([-0.125, 0.375]), Object.freeze([0.125, -0.375]), Object.freeze([0.375, 0.125]),
]);
/** A hot block found by a grid cycle stays shown this many cycles (the whole jitter sequence), while it is still there. */
export const HOT_KEEP_CYCLES = HOT_JITTER.length;
/** Hot blocks no ray ever strikes (fire has no ray shape — the v0.2 walk): the engine reads the cell in front of a hit for them. */
export const FIRE_TYPES = Object.freeze(["minecraft:fire", "minecraft:soul_fire"]);
/**
 * Hot blocks that fill only a little of their cell (a torch, a lantern, a campfire's logs …) and fire: no face of the
 * cell is theirs, so their marker sits on the grid ray's own line of sight, HOT_LIFT in front of the cell (hotPoint) —
 * on screen over the part the ray struck, in front of it in depth. A full block's (lava, magma, glowstone …) sits over
 * its struck face. Every id is a hot block of data/block_colors_v1.js (unit-tested).
 */
export const SMALL_HOT_TYPES = Object.freeze([
    ...FIRE_TYPES,
    "minecraft:torch", "minecraft:soul_torch", "minecraft:redstone_torch", "minecraft:copper_torch", "minecraft:underwater_torch",
    "minecraft:colored_torch_blue", "minecraft:colored_torch_green", "minecraft:colored_torch_purple", "minecraft:colored_torch_red",
    "minecraft:lantern", "minecraft:soul_lantern", "minecraft:copper_lantern", "minecraft:exposed_copper_lantern",
    "minecraft:weathered_copper_lantern", "minecraft:oxidized_copper_lantern", "minecraft:waxed_copper_lantern",
    "minecraft:waxed_exposed_copper_lantern", "minecraft:waxed_weathered_copper_lantern", "minecraft:waxed_oxidized_copper_lantern",
    "minecraft:end_rod", "minecraft:campfire", "minecraft:soul_campfire", "minecraft:conduit", "minecraft:glow_lichen",
    "minecraft:cave_vines_body_with_berries", "minecraft:cave_vines_head_with_berries", "minecraft:portal",
]);

// v0.2 projected markers (owner wish 6; spikes/stage2/thermal, the skeptic's corrections; docs/v0.2-PLAN.md "T")
/** Candidates nearer than this keep the v0.1 points (1–4 by height) and sizes; farther ones are one blob. */
export const NEAR_POINTS_D = 16;
/** A clear-sight marker is drawn at min(distance, PROJECT_MAX) on its line of sight. */
export const PROJECT_MAX = 16;
/** Occluded targets are shown only when the box centre is at most this far (owner default 2026-12-13: 28 blocks). */
export const XRAY_RANGE = 28;
/** ...and only when the occluder is at most this thick (owner default: a wall ≤ 3 blocks thick; occluderThickness). */
export const XRAY_SPAN = 3;
/**
 * occluderThickness: the occluded span on the line × the cosine between the line and the near face's normal, the cosine
 * taken as at least this — lines within 60° of square on to a wall measure its own thickness, more grazing ones half the
 * stone along them (the handbook's 'thickness up to XRAY_SPAN' for the lines a player looks along).
 */
export const XRAY_COS_MIN = 0.5;
/** Rounding allowance of the thickness test (a 3-thick wall measures 3 ± 1e-12). */
export const SPAN_EPS = 1e-6;
/** An aim's walk back through water stops here: more water than this along the line hides it at any angle (XRAY_SPAN / XRAY_COS_MIN). */
export const WATER_WALK_MAX = XRAY_SPAN / XRAY_COS_MIN;
/**
 * Block reads of the water walks per viewer per emission (a walk reads at most 1 + 3 × (WATER_WALK_MAX + 2) cells): a
 * walk starts only while fewer have been spent — an in-water candidate whose walk does not fit waits for the next
 * emission, first in line, like one whose rays did not. Without it the walks were outside every budget: up to 40
 * candidates × 4 aims × 25 cells = 4,000 reads an emission by the bound. Measured on emulated BDS (E2E 'viewfinder:
 * thermal v0.2 the water walks' cost'): a getBlock read 2.7 µs on 1.26.70.3, 10.7 µs on 1.26.66.1 (the iPad's build),
 * an occlusion ray 10 / 20 µs; 40 squids in an 8-deep sea needed 527–530 reads an emission (all walked: 3 / 8 ms) —
 * with 240, each squid is walked every other emission (its marker, 0.3 s, stays on between) and the whole emission
 * tick took 5.8 / 7.4 ms on average against 5.1 / 3.7 ms for the 28-cow herd in the same runs.
 */
export const WATER_READ_BUDGET = 240;
/** An occluded marker sits at least this far in front of the occluder's near face (the spike's occPull). */
export const OCC_PULL = 0.15;
/** The colour factor of an occluded marker (additive particle: dimmer; retail: distinguishable at night). */
export const OCC_DIM = 0.75;
/** The smallest angular size, as variable.size per block of marker distance (1.5° in radians; retail: 1.0° small, 2.5° oversized). */
export const MIN_ANGLE = (1.5 * Math.PI) / 180;
/** A far blob's angular size: max(MIN_ANGLE, BLOB_K × the box's larger side / distance) — its full width = the side's angle. */
export const BLOB_K = 0.5;
/** A first occluder closer than this to the aim's own distance counts as no occluder (the aim's own cell). */
export const LOS_EPS = 0.05;
/** A marker nearer the eye than this is not drawn (nothing left to show in front of the occluder). */
export const MIN_MARK_D = 0.05;
/** Occlusion rays per viewer per emission: line of sight, top and reverse rays together (the skeptic: essential). */
export const RAY_BUDGET = 40;
/** A candidate's far occluding surface (the reverse ray) is reused this many ticks. */
export const SPAN_CACHE_TICKS = 10;
/** One occlusion ray in the backoff demand, in spawns (per-call cost: a 30-block ray 22 / 8 µs vs a spawn 15 / 5 µs). */
export const RAY_WEIGHT = 1.5;
/** A far blob hidden at its centre tries this point: the box centre + TOP_AIM × its half-height. */
export const TOP_AIM = 0.9;
/**
 * A box whose horizontal half-side is larger than this is WIDE: its near points gather around its focus (focusOf), not
 * its centre. 2.5 = a box wider than 5 blocks — in the vanilla data the ender dragon alone (half-side 6.5; the ghasts'
 * is 2.0), the line engine/entities.js BOX_REACH draws for the camera's query.
 */
export const WIDE_EXTENT = 2.5;
/** The cold class (undead, golems) in v0.2: cyan-white (owner default 2026-12-13; the table's dim violet before). */
export const COLD_RGB = Object.freeze([0.55, 0.85, 1.0]);
/** @typedef {"always" | "notSneaking" | "never"} XrayPlayers */
/** Players seen through blocks (owner default 2026-12-13: "notSneaking" — sneaking hides you like a name tag). @type {XrayPlayers} */
export const XRAY_PLAYERS = "notSneaking";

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
 * @property {number} [margin] blocks its box may reach from its location (the engine's large types); default 0
 */
/** @typedef {{id: string, heat: HeatClass, dist: number, isPlayer: boolean}} Candidate */
/** @typedef {{x: number, y: number, z: number, rgb: readonly number[], size: number, id?: string}} Spawn  id: the candidate it marks (none for a hot block) */
/** @typedef {import("./raymath.js").Face} Face */
/**
 * @typedef {Object} HotBlock one hot block of a viewer (collectHot)
 * @property {string} key "x,y,z" of its cell
 * @property {Vec3} p where its marker sits (hotPoint)
 * @property {number} dist the grid ray's distance to it (the order: nearest first)
 * @property {Vec3} [block] its cell
 * @property {string} [typeId] its block id when found (the engine checks it is still there)
 * @property {number} [seen] the grid cycle that last found it
 */
/**
 * @typedef {Object} RayHit one grid ray's hit
 * @property {Vec3} block the struck cell (for fire: the cell in front of the struck face)
 * @property {string} typeId
 * @property {Vec3} point the ray's entry into that cell
 * @property {Vec3} dir the ray's direction
 * @property {number} dist the entry's distance
 * @property {Face | null} [face] the struck face (core rayBox); fire: none
 */

/** @param {number} v @param {number} lo @param {number} hi */
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * The cone half-angle (radians): CONE_FACTOR × the half-diagonal of a vfov × (aspect·vfov) view, at most π.
 * @param {number} vfov vertical FOV in degrees (the FOV set)
 * @param {number} [aspect]
 * @returns {number}
 */
export function coneHalfAngle(vfov, aspect = VIEW_ASPECT) {
    return Math.min(Math.PI, CONE_FACTOR * viewHalfAngle(vfov, aspect));
}

/**
 * The picture's own half-angle (radians): the cone through the corners of a vfov × (aspect·vfov) view — everything
 * the viewfinder shows lies inside it (coneHalfAngle is this × CONE_FACTOR, the candidates' generous cone).
 * @param {number} vfov vertical FOV in degrees (the FOV set)
 * @param {number} [aspect]
 * @returns {number}
 */
export function pictureHalfAngle(vfov, aspect = VIEW_ASPECT) {
    return viewHalfAngle(vfov, aspect);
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
 * The engine's pre-filter before its full entity reads (see the header): of the entities the query returned, each with
 * its location, those inside the view cone, nearest the eye first, at most `max`. The engine's `closest` cut alone
 * would count the mobs beside and behind the viewer too. An entry's `margin` (blocks its box may reach from its
 * location: the engine's large types) widens the cone for it, as in the camera's query (core/entity_view.js).
 * @template T
 * @param {{ref: T, location: Vec3, margin?: number}[]} located
 * @param {{eye: Vec3, dir: Vec3, vfov: number, aspect?: number}} viewer
 * @param {number} [max]
 * @returns {T[]}
 */
export function nearestInCone(located, viewer, max = PREFILTER_MAX) {
    return nearestIn(located, { eye: viewer.eye, dir: viewer.dir, half: coneHalfAngle(viewer.vfov, viewer.aspect ?? VIEW_ASPECT) }, max);
}

/**
 * Candidate filter (see the header), nearest first, at most CANDIDATE_MAX.
 * @param {EntityInfo[]} entities
 * @param {{id: string, eye: Vec3, dir: Vec3, vfov: number, aspect?: number}} viewer
 * @returns {Candidate[]}
 */
export function filterCandidates(entities, viewer) {
    const half = coneHalfAngle(viewer.vfov, viewer.aspect ?? VIEW_ASPECT);
    /** @type {Candidate[]} */
    const out = [];
    for (const e of entities) {
        if (e.id === viewer.id || e.typeId === "minecraft:armor_stand") continue;
        if (e.families && e.families.includes("inanimate")) continue;
        if (e.isPlayer === true && e.invisible === true) continue;
        const heat = heatOf(e);
        if (markerColor(heat) === null) continue;
        // the feet in the cone — or, for a type with a margin, a sphere of that radius around them reaching into it
        const m = e.margin !== undefined && e.margin > 0 ? e.margin : 0;
        if (m > 0 ? !sphereInCone(viewer.eye, viewer.dir, e.location, m, half) : !inCone(viewer.eye, viewer.dir, e.location, half)) continue;
        const dist = Math.hypot(e.location.x - viewer.eye.x, e.location.y - viewer.eye.y, e.location.z - viewer.eye.z);
        out.push({ id: e.id, heat, dist, isPlayer: e.isPlayer === true });
    }
    out.sort((a, b) => a.dist - b.dist || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return out.slice(0, CANDIDATE_MAX);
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
 * 1–4 points inside the box: evenly spaced in height (one per band), jittered within the inner half of the box
 * horizontally and the inner half of each band vertically. With a `focus` (a wide box: focusOf) the horizontal jitter
 * is around that point instead of the centre, kept inside the box (a point may then lie on a side face).
 * @param {Aabb} box
 * @param {() => number} rng values in [0, 1)
 * @param {Vec3} [focus]
 * @returns {Vec3[]}
 */
export function pointsInBox(box, rng, focus) {
    const n = pointCount(box);
    const c = box.center, ex = Math.abs(box.extent.x), ey = Math.abs(box.extent.y), ez = Math.abs(box.extent.z);
    const band = (2 * ey) / n;
    const fx = focus ? focus.x : c.x, fz = focus ? focus.z : c.z;
    /** @type {Vec3[]} */
    const pts = [];
    for (let k = 0; k < n; k++) {
        const x = fx + (rng() - 0.5) * ex;
        const y = c.y - ey + band * (k + 0.5) + (rng() - 0.5) * band * 0.5;
        const z = fz + (rng() - 0.5) * ez;
        pts.push(focus ? { x: clamp(x, c.x - ex, c.x + ex), y, z: clamp(z, c.z - ez, c.z + ez) } : { x, y, z });
    }
    return pts;
}

/** Is the box wide (see WIDE_EXTENT)? @param {Aabb} box */
export function isWide(box) {
    return Math.max(Math.abs(box.extent.x), Math.abs(box.extent.z)) > WIDE_EXTENT;
}

/**
 * The focus of a box for a viewer: the point of the box nearest the view axis BY ANGLE — where the axis passes through
 * the box, the middle of its way through it (the eye inside the box: of its way out); else the point of the box's
 * twelve edges whose direction from the eye is nearest the axis (the nearest direction of a convex body the axis
 * misses lies on its outline; along one edge the angle has a single minimum, found in closed form). Not the point
 * nearest the axis in blocks: along a face parallel to the axis every point is equally near, and only the far ones
 * are in view.
 * @param {Aabb} box
 * @param {Vec3} eye
 * @param {Vec3} dir unit view direction
 * @returns {Vec3}
 */
export function focusOf(box, eye, dir) {
    const c = box.center, e = { x: Math.abs(box.extent.x), y: Math.abs(box.extent.y), z: Math.abs(box.extent.z) };
    const lo = { x: c.x - e.x, y: c.y - e.y, z: c.z - e.z }, hi = { x: c.x + e.x, y: c.y + e.y, z: c.z + e.z };
    // the axis through the box (slab test from the eye onward)
    let t0 = 0, t1 = Infinity;
    for (const a of /** @type {("x" | "y" | "z")[]} */ (["x", "y", "z"])) {
        if (Math.abs(dir[a]) < 1e-12) {
            if (eye[a] < lo[a] || eye[a] > hi[a]) t1 = -1;
            continue;
        }
        const ta = (lo[a] - eye[a]) / dir[a], tb = (hi[a] - eye[a]) / dir[a];
        t0 = Math.max(t0, Math.min(ta, tb));
        t1 = Math.min(t1, Math.max(ta, tb));
    }
    if (t1 >= t0 && Number.isFinite(t1)) {
        const t = (t0 + t1) / 2;
        return { x: eye.x + dir.x * t, y: eye.y + dir.y * t, z: eye.z + dir.z * t };
    }
    // the axis misses the box: the best point of each edge A + s·V, s in [0, 1] — cos(angle) = (a + b·s) / √(q + 2·d·s + v·s²)
    // has its one stationary point at s = (a·d − b·q) / (b·d − a·v)
    let best = { x: c.x, y: c.y, z: c.z }, bestCos = -Infinity;
    /** @param {Vec3} A @param {Vec3} V */
    const edge = (A, V) => {
        const W = { x: A.x - eye.x, y: A.y - eye.y, z: A.z - eye.z };
        const a = W.x * dir.x + W.y * dir.y + W.z * dir.z, b = V.x * dir.x + V.y * dir.y + V.z * dir.z;
        const q = W.x * W.x + W.y * W.y + W.z * W.z, d = W.x * V.x + W.y * V.y + W.z * V.z, v = V.x * V.x + V.y * V.y + V.z * V.z;
        const den = b * d - a * v;
        const ss = [0, 1];
        if (Math.abs(den) > 1e-12) ss.push(clamp((a * d - b * q) / den, 0, 1));
        for (const sv of ss) {
            const len = Math.sqrt(q + 2 * d * sv + v * sv * sv);
            const cos = len > 1e-9 ? (a + b * sv) / len : 1;
            if (cos > bestCos) {
                bestCos = cos;
                best = { x: A.x + V.x * sv, y: A.y + V.y * sv, z: A.z + V.z * sv };
            }
        }
    };
    const size = { x: 2 * e.x, y: 2 * e.y, z: 2 * e.z };
    for (const [a, b1, b2] of /** @type {["x" | "y" | "z", "x" | "y" | "z", "x" | "y" | "z"][]} */ ([["x", "y", "z"], ["y", "x", "z"], ["z", "x", "y"]])) {
        // the four edges along axis a: the other two coordinates at lo or hi
        for (const u of [lo[b1], hi[b1]]) for (const w of [lo[b2], hi[b2]]) {
            const A = { x: 0, y: 0, z: 0 }, V = { x: 0, y: 0, z: 0 };
            A[a] = lo[a]; A[b1] = u; A[b2] = w;
            V[a] = size[a];
            edge(A, V);
        }
    }
    return best;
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

/** @param {number} level @returns {number} */
export function intervalFor(level) {
    return EMIT_INTERVALS[clamp(Math.trunc(level) || 0, 0, EMIT_INTERVALS.length - 1)];
}

/**
 * The backoff level for the next ticks from the total per-emission demand of every thermal viewer (viewerLoad: its
 * spawns, capped at VIEWER_BUDGET, + RAY_WEIGHT × its occlusion rays): the smallest interval whose average load
 * demand / interval fits TICK_BUDGET; stepping down needs BACKOFF_HEADROOM; never beyond the last level.
 * @param {number} level the current level (0, 1, 2)
 * @param {number} demand Σ viewerLoad per emission over all viewers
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

/** The index of the grid cycle a tick belongs to (0 for the thermal view's first second). @param {number} tick @param {number} start */
export function hotCycle(tick, start) {
    return Math.floor((tick - start) / HOT_GRID_PERIOD);
}

/** The sub-cell offset of the grid cycle a tick belongs to (HOT_JITTER). @param {number} tick @param {number} start @returns {readonly number[]} */
export function hotJitter(tick, start) {
    const n = HOT_JITTER.length;
    return HOT_JITTER[((hotCycle(tick, start) % n) + n) % n];
}

/**
 * The rays of some grid rows over the viewfinder (the §6 pixel-ray convention on a 16×12 grid), each through its cell
 * shifted by `jitter` (fractions of a cell across and down: hotJitter; [0, 0] = the cell's centre).
 * @param {Vec3} dir the view direction
 * @param {number} yaw getRotation().y (for a vertical view)
 * @param {number} vfov
 * @param {number[]} rows
 * @param {number} [aspect]
 * @param {readonly number[]} [jitter]
 * @returns {{i: number, j: number, dir: Vec3}[]}
 */
export function hotGridRays(dir, yaw, vfov, rows, aspect = VIEW_ASPECT, jitter = [0, 0]) {
    const cam = rayCamera(basisFromView(dir, yaw), HOT_GRID_W, HOT_GRID_H, vfov, aspect);
    const jx = clamp(jitter[0] || 0, -0.5, 0.5), jy = clamp(jitter[1] || 0, -0.5, 0.5);
    /** @type {{i: number, j: number, dir: Vec3}[]} */
    const out = [];
    for (const j of rows) {
        for (let i = 0; i < HOT_GRID_W; i++) {
            out.push({ i, j, dir: screenDir(cam, ((i + 0.5 + jx) / HOT_GRID_W) * 2 - 1, 1 - ((j + 0.5 + jy) / HOT_GRID_H) * 2) });
        }
    }
    return out;
}

/** Is a block id hot (the table's hot flag)? @param {string} typeId */
export function isHotBlock(typeId) {
    return blockColor(typeId)?.hot === true;
}

/** Is a block id one no ray strikes, found in front of a struck face (FIRE_TYPES)? @param {string} typeId */
export function isFire(typeId) {
    return FIRE_TYPES.includes(typeId);
}

/** Is a hot block id a small one, marked on the line of sight (SMALL_HOT_TYPES, fire included)? @param {string} typeId */
export function isSmallHot(typeId) {
    return SMALL_HOT_TYPES.includes(typeId);
}

/** Outward face normals (core/raymath.js Face names). @type {Readonly<Record<Face, Vec3>>} */
export const FACE_NORMAL = Object.freeze({
    Up: Object.freeze({ x: 0, y: 1, z: 0 }), Down: Object.freeze({ x: 0, y: -1, z: 0 }),
    North: Object.freeze({ x: 0, y: 0, z: -1 }), South: Object.freeze({ x: 0, y: 0, z: 1 }),
    East: Object.freeze({ x: 1, y: 0, z: 0 }), West: Object.freeze({ x: -1, y: 0, z: 0 }),
});

/** @param {unknown} f @returns {Vec3 | undefined} */
const normalOf = (f) => (typeof f === "string" && Object.prototype.hasOwnProperty.call(FACE_NORMAL, f) ? FACE_NORMAL[/** @type {Face} */ (f)] : undefined);

/**
 * Where a hot block's marker sits: a full block's over the centre of the struck face, HOT_LIFT along its outward normal
 * (the disc of radius ≤ HOT_SIZE then lies wholly outside the face's plane, however the camera-facing billboard turns);
 * a small one's (SMALL_HOT_TYPES, fire too: h.point is where the ray entered its cell) and a hit without a known face:
 * the point pulled HOT_LIFT back along the ray, toward the eye — on the line of sight to what the ray struck (the face
 * rule put a torch's disc up to a block off it, beside the face of its mostly empty cell), the camera-facing disc in
 * front of the cell's contents (they lie at least as far as the cell's entry).
 * @param {RayHit} h
 * @returns {Vec3}
 */
export function hotPoint(h) {
    const c = { x: Math.floor(h.block.x), y: Math.floor(h.block.y), z: Math.floor(h.block.z) };
    const n = isSmallHot(h.typeId) ? undefined : normalOf(h.face);
    if (!n) return { x: h.point.x - h.dir.x * HOT_LIFT, y: h.point.y - h.dir.y * HOT_LIFT, z: h.point.z - h.dir.z * HOT_LIFT };
    const k = 0.5 + HOT_LIFT;
    return { x: c.x + 0.5 + n.x * k, y: c.y + 0.5 + n.y * k, z: c.z + 0.5 + n.z * k };
}

/**
 * One grid cycle's hits → the viewer's hot blocks: hot ids only, one per block (the nearest hit of the cycle; its
 * marker at hotPoint), merged with the blocks of earlier cycles (`prev`, the engine has checked they are still there
 * and in the picture) seen fewer than HOT_KEEP_CYCLES cycles ago — the jittered grid strikes a small pool only in some
 * cycles; nearest first, at most HOT_MAX.
 * @param {RayHit[]} hits
 * @param {HotBlock[]} [prev] the viewer's hot blocks so far
 * @param {number} [cycle] this cycle's index (hotCycle)
 * @returns {HotBlock[]}
 */
export function collectHot(hits, prev = [], cycle = 0) {
    /** @type {Map<string, HotBlock>} */
    const fresh = new Map();
    for (const h of hits) {
        if (!isHotBlock(h.typeId)) continue;
        const block = { x: Math.floor(h.block.x), y: Math.floor(h.block.y), z: Math.floor(h.block.z) };
        const key = `${block.x},${block.y},${block.z}`;
        const old = fresh.get(key);
        if (old && old.dist <= h.dist) continue;
        fresh.set(key, { key, p: hotPoint(h), dist: h.dist, block, typeId: h.typeId, seen: cycle });
    }
    /** @type {Map<string, HotBlock>} */
    const by = new Map();
    for (const h of prev) if (!fresh.has(h.key) && typeof h.seen === "number" && cycle - h.seen >= 0 && cycle - h.seen < HOT_KEEP_CYCLES) by.set(h.key, h);
    for (const [k, h] of fresh) by.set(k, h);
    return [...by.values()].sort((a, b) => a.dist - b.dist || (a.key < b.key ? -1 : 1)).slice(0, HOT_MAX);
}

// ── v0.2: projected markers on the line of sight (emitV2; see the header) ──────

/**
 * @typedef {Object} Aim one marker aim of a candidate (targetsV2)
 * @property {Vec3} q the aim point: near — on the box surface facing the eye; far — the box centre (or its top)
 * @property {number} d |q − eye|
 * @property {Vec3} u the unit direction eye → q
 * @property {number} ang the angular size: variable.size per block of marker distance (radians)
 * @property {number} dc the box centre's distance (the x-ray range test)
 * @property {boolean} far one blob for the whole candidate (the top fallback applies)
 */
/** @typedef {{x: number, y: number, z: number, size: number, occluded: boolean, m: number}} Mark  m = the marker's distance from the eye */
/**
 * @typedef {Object} Los what the occlusion rays found for one aim (markV2)
 * @property {number} hitT the eye → the first occluding block's entry on the way to the aim (Infinity: none)
 * @property {number} backT the aim → the first block toward the eye (read only when occluded; Infinity: none found)
 * @property {number} [cos] |u · the struck face's normal| (1: head-on)
 */
/** @typedef {{t: number, cos: number, n?: Vec3}} OccHit  the first block on an occlusion ray: its entry distance (Infinity: none), |cos| of the struck face and that face's outward normal (when known) */
/** @typedef {(from: Vec3, dir: Vec3, dist: number) => OccHit | null} OcclusionRay  the engine's ray up to `dist` blocks; null: it threw (a non-ticking chunk) */
/** @typedef {{id: string, heat: HeatClass, box: Aabb, isPlayer?: boolean, sneaking?: boolean, inWater?: boolean}} EmitCandidate  a candidate with a fresh box (inWater: Entity.isInWater at the emission) */
/** @typedef {(q: Vec3, u: Vec3, max: number) => {back: number, cos: number, reads?: number} | null} WaterProbe  the engine's waterWalk over the dimension's blocks (reads: the cells read, 1 when not said); null: it threw */
/**
 * @typedef {{tick: number, farD: number, p?: Vec3, n?: Vec3}} SpanEntry  a candidate's far occluding surface at a tick: its
 *   distance from the eye on the aim that measured it, and (when the reverse ray named its face) a point of it and its
 *   normal — the candidate's other aims meet that plane on their own lines (farOn), not at the first aim's distance
 */
/**
 * @typedef {Object} EmitEnv
 * @property {Vec3} eye the viewer's eye (getHeadLocation())
 * @property {Vec3} [dir] the viewer's unit view direction (getViewDirection()): a wide box's points gather where it looks
 * @property {number} [half] the view cone's half-angle in radians (coneHalfAngle), with `dir`: a wide box with no point
 *   inside that cone is left out (no rays, no markers; stats.unseen)
 * @property {number} [pic] the picture's half-angle in radians (pictureHalfAngle), with `dir`: a far wide box whose
 *   centre lies outside it is marked at its focus (targetsV2)
 * @property {() => number} rng values in [0, 1) (the near points' jitter)
 * @property {number} now the tick (the span cache)
 * @property {OcclusionRay} ray
 * @property {Map<string, SpanEntry>} spans this viewer's span cache (candidate id → entry), updated in place
 * @property {Map<string, number>} [served] this viewer's candidates → the tick their first aim last got all the rays it
 *   needed (updated in place): the least recently served lead the next emission (the herd fix); without it, nearest first
 * @property {WaterProbe} [water] the water around an aim of an in-water candidate (waterWalk); without it no water is seen
 * @property {number} [budgetLeft] what the tick budget still allows (default TICK_BUDGET)
 */
/**
 * @typedef {{clear: number, occluded: number, top: number, hidden: number, skipped: number, unseen: number, los: number, back: number, cached: number, throws: number, water: number, waterReads: number, extra: number}} EmitStats
 *   skipped: candidates that got no aim this emission for want of rays, spawns or water reads (they lead the next one);
 *   water: aims inside water; waterReads: the cells the water walks read (≤ WATER_READ_BUDGET + one walk); extra: the
 *   near candidates' other aims drawn after every candidate had its first
 */
/** @typedef {{spawns: Spawn[], rays: number, stats: EmitStats}} Emission */

/** @param {Vec3} a @param {Vec3} b */
const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
/** emitV2's answer for an aim whose water walk did not fit the emission's WATER_READ_BUDGET. */
const WATER_STARVED = Object.freeze({ starved: true });

/**
 * An aim at q, or null when q is at the eye.
 * @param {Vec3} q @param {Vec3} eye @param {number} ang @param {number} dc @param {boolean} far
 * @returns {Aim | null}
 */
function aimAt(q, eye, ang, dc, far) {
    const d = dist3(q, eye);
    if (!(d > 1e-6)) return null;
    return { q, d, u: { x: (q.x - eye.x) / d, y: (q.y - eye.y) / d, z: (q.z - eye.z) / d }, ang, dc, far };
}

/**
 * The aims of one candidate (see the header): nearer than NEAR_POINTS_D its v0.1 points on the box surface facing the
 * eye with max(MIN_ANGLE, the v0.1 size / distance) — for a wide box with a view direction, around its focus (the part
 * of it nearest the view axis; without `dir`: around the centre, as for every other box); farther one blob at the box
 * centre — but a wide box whose centre lies outside the picture (`pic`, with `dir`) gets ONE marker at its focus, of a
 * near point's size (max(MIN_ANGLE, the v0.1 size / distance)): the blob at a centre off the picture, its size the
 * whole box's, left a body partly in view unmarked. That aim is no far blob (far false): the top fallback aims at the
 * centre's column, off the picture as well.
 * @param {Aabb} box a fresh getAABB()
 * @param {Vec3} eye
 * @param {() => number} rng
 * @param {Vec3} [dir] the viewer's unit view direction
 * @param {number} [pic] the picture's half-angle (pictureHalfAngle)
 * @returns {Aim[]}
 */
export function targetsV2(box, eye, rng, dir, pic) {
    const c = box.center;
    const dc = dist3(c, eye);
    /** @type {Aim[]} */
    const out = [];
    if (dc < NEAR_POINTS_D) {
        const size = markerSize(box);
        const focus = dir && isWide(box) ? focusOf(box, eye, dir) : undefined;
        for (const q0 of pointsInBox(box, rng, focus)) {
            const q = towardEye(q0, box, eye);
            const d = dist3(q, eye);
            const a = aimAt(q, eye, Math.max(MIN_ANGLE, size / Math.max(d, 1e-3)), dc, false);
            if (a) out.push(a);
        }
        return out;
    }
    if (dir && pic !== undefined && isWide(box) && !inCone(eye, dir, c, pic)) {
        const q = towardEye(focusOf(box, eye, dir), box, eye);
        const d = dist3(q, eye);
        const a = aimAt(q, eye, Math.max(MIN_ANGLE, markerSize(box) / Math.max(d, 1e-3)), dc, false);
        if (a) out.push(a);
        return out;
    }
    const side = 2 * Math.max(Math.abs(box.extent.x), Math.abs(box.extent.y), Math.abs(box.extent.z));
    const a = aimAt({ x: c.x, y: c.y, z: c.z }, eye, Math.max(MIN_ANGLE, (BLOB_K * side) / dc), dc, true);
    if (a) out.push(a);
    return out;
}

/**
 * The fallback aim of a far blob hidden at its centre: the box centre + TOP_AIM × its half-height (the same angular
 * size); null when that point is at the eye.
 * @param {Aabb} box @param {Vec3} eye @param {number} ang
 * @returns {Aim | null}
 */
export function topAim(box, eye, ang) {
    const c = box.center;
    return aimAt({ x: c.x, y: c.y + TOP_AIM * Math.abs(box.extent.y), z: c.z }, eye, ang, dist3(c, eye), true);
}

/**
 * The aims a candidate needs rays for (its spawn demand): pointCount near, one blob far.
 * @param {Aabb} box @param {Vec3} eye
 * @returns {number}
 */
export function aimCount(box, eye) {
    return dist3(box.center, eye) < NEAR_POINTS_D ? pointCount(box) : 1;
}

/**
 * How thick an occluder is for the x-ray rule (XRAY_SPAN): the span it takes on the line of sight × the cosine between
 * the line and the normal of the face the line enters it by, that cosine at least XRAY_COS_MIN — a wall's own thickness
 * for every line within 60° of square on to it (the span alone is thickness / cos θ: a 3-thick wall read 3.02 or more
 * on every line not level and square to it, so it never showed the mob — the v0.2 walk); half the span for a more
 * grazing line. Water is measured the same way against its surface.
 * @param {number} span the occluded span along the line (blocks)
 * @param {number} [cos] |line · the near face's normal| (default 1: head-on)
 * @returns {number}
 */
export function occluderThickness(span, cos = 1) {
    const c = Number.isFinite(cos) ? clamp(Math.abs(cos), 0, 1) : 1;
    return span * Math.max(c, XRAY_COS_MIN);
}

/**
 * The water around an aim, walked back from the aim toward the eye (the engine's in-water candidates): cell by cell
 * along −u from the aim's cell while `isWater` says the cell is water (a liquid or a waterlogged block), at most `max`
 * blocks. → back: how far back from the aim the line leaves the water (0: the aim's cell is not water; Infinity: still
 * in water after `max`), cos: |u · the normal of the face it leaves the water by| (the surface seen straight down: 1),
 * reads: the cells it read (≤ 1 + 3 × (⌈max⌉ + 2); emitV2's WATER_READ_BUDGET counts them).
 * @param {Vec3} q the aim
 * @param {Vec3} u the unit direction eye → aim
 * @param {number} max
 * @param {(cell: Vec3) => boolean} isWater
 * @returns {{back: number, cos: number, reads: number}}
 */
export function waterWalk(q, u, max, isWater) {
    const back = { x: -u.x, y: -u.y, z: -u.z };
    let cell = { x: Math.floor(q.x), y: Math.floor(q.y), z: Math.floor(q.z) };
    let reads = 1;
    if (!isWater(cell)) return { back: 0, cos: 1, reads };
    // a walk of `max` blocks crosses at most 3 × (max + 1) cells
    for (let i = 0; i < 3 * (Math.ceil(max) + 2); i++) {
        const ex = rayExitCell(q, back, cell);
        if (!ex) return { back: 0, cos: 1, reads };
        if (ex.t > max) return { back: Infinity, cos: 1, reads };
        const n = FACE_NORMAL[ex.face];
        const next = { x: cell.x + n.x, y: cell.y + n.y, z: cell.z + n.z };
        reads++;
        if (!isWater(next)) return { back: ex.t, cos: Math.abs(u.x * n.x + u.y * n.y + u.z * n.z), reads };
        cell = next;
    }
    return { back: Infinity, cos: 1, reads };
}

/**
 * The marker of one aim after its occlusion rays (null: hidden). Clear sight: at min(d, PROJECT_MAX). Occluded: only
 * x-ray-allowed candidates whose centre is within XRAY_RANGE and whose occluder is at most XRAY_SPAN thick
 * (occluderThickness of the occluded span, with los.cos of the near face — backT Infinity: the reverse ray found no
 * surface, so the span is taken as the whole rest of the way; backT 0: the occluder reaches the aim, an aim in water),
 * drawn in front of the occluder's near face: pulled OCC_PULL, and on an oblique face by the share ang × tan α of the
 * distance that keeps the camera-facing billboard in front of it, at most half the way.
 * @param {Vec3} eye
 * @param {Aim} t
 * @param {Los} los
 * @param {boolean} xrayOk xrayAllowed() of the candidate
 * @returns {Mark | null}
 */
export function markV2(eye, t, los, xrayOk) {
    const hitT = los.hitT;
    /** @param {number} m @param {boolean} occluded @returns {Mark} */
    const place = (m, occluded) => ({ x: eye.x + t.u.x * m, y: eye.y + t.u.y * m, z: eye.z + t.u.z * m, size: t.ang * m, occluded, m });
    if (!(hitT < t.d - LOS_EPS)) return place(Math.min(t.d, PROJECT_MAX), false);
    if (!xrayOk || !(t.dc <= XRAY_RANGE)) return null;
    const far = Number.isFinite(los.backT) ? t.d - los.backT : t.d;
    if (!(occluderThickness(far - hitT, los.cos ?? 1) <= XRAY_SPAN + SPAN_EPS)) return null;
    const cos = clamp(los.cos ?? 1, 0.3, 1);
    const tan = Math.sqrt(1 - cos * cos) / cos;
    const m = Math.max(hitT * 0.5, Math.min(hitT - OCC_PULL, hitT * (1 - t.ang * tan)));
    if (!(m > MIN_MARK_D)) return null;
    return place(m, true);
}

/**
 * May a candidate be shown through blocks? Mobs always; players by the rule (default XRAY_PLAYERS: only when not
 * sneaking). Invisible players never get here (filterCandidates).
 * @param {{isPlayer?: boolean, sneaking?: boolean}} c
 * @param {XrayPlayers} [rule]
 * @returns {boolean}
 */
export function xrayAllowed(c, rule = XRAY_PLAYERS) {
    if (c.isPlayer !== true) return true;
    if (rule === "never") return false;
    return rule === "always" || c.sneaking !== true;
}

/** The v0.2 marker colour of a heat class (cold → COLD_RGB), null for none. @param {HeatClass} heat */
export function markerColorV2(heat) {
    return heat === "cold" ? COLD_RGB : HEAT_MARKER_RGB[heat];
}

/** An occluded marker's colour: OCC_DIM of it. @param {readonly number[]} rgb @returns {number[]} */
export function dimmed(rgb) {
    return [rgb[0] * OCC_DIM, rgb[1] * OCC_DIM, rgb[2] * OCC_DIM];
}

/**
 * One viewer's emission (see the header): every candidate in view gets ONE aim first — its middle point (leadAim) —
 * the least recently served first (env.served; ties: nearest first; a wide box with no point inside the view cone is
 * left out: env.dir, env.half), each with its line-of-sight ray, a far blob's top fallback and the x-ray span (the
 * reverse ray or env.spans; an aim in water: the water walk, no reverse ray) → markV2; then, with the rays and spawns
 * left, the other aims of the near candidates, nearest first, a candidate's other aims all or none; then the hot
 * blocks. Capped at min(VIEWER_BUDGET, budgetLeft) spawns, RAY_BUDGET rays and WATER_READ_BUDGET water reads: a
 * candidate whose first aim did not get every ray or water walk it needed (no ray left for its line of sight, its top
 * or its span; no reads left for its walk) is not served — it leads the next emission (stats.skipped). Within the second
 * step an extra ray (top, reverse) of one aim is cast only when the candidate's remaining line-of-sight rays still fit
 * after it.
 * @param {EmitCandidate[]} cands nearest first, with fresh boxes
 * @param {HotBlock[]} hot this viewer's hot blocks (nearest first)
 * @param {boolean} includeHot hotDue()
 * @param {EmitEnv} env
 * @returns {Emission}
 */
export function emitV2(cands, hot, includeHot, env) {
    const cap = Math.max(0, Math.min(VIEWER_BUDGET, env.budgetLeft ?? TICK_BUDGET));
    /** @type {EmitStats} */
    const stats = { clear: 0, occluded: 0, top: 0, hidden: 0, skipped: 0, unseen: 0, los: 0, back: 0, cached: 0, throws: 0, water: 0, waterReads: 0, extra: 0 };
    let rays = 0;
    /** @param {Vec3} from @param {Vec3} dir @param {number} dist @returns {OccHit | null} */
    const cast = (from, dir, dist) => {
        rays++;
        const h = env.ray(from, dir, dist);
        if (h === null) stats.throws++;
        return h;
    };
    const eye = env.eye;
    /**
     * The water around an aim of an in-water candidate: {back, cos} when the aim lies in water (deeper than LOS_EPS),
     * else null; WATER_STARVED when the emission's water reads are spent (the aim waits: not guessed).
     * @param {Aim} t @param {EmitCandidate} c
     * @returns {{back: number, cos: number} | null | typeof WATER_STARVED}
     */
    const waterOf = (t, c) => {
        if (c.inWater !== true || !env.water) return null;
        if (stats.waterReads >= WATER_READ_BUDGET) return WATER_STARVED;
        let w = null;
        try {
            w = env.water(t.q, t.u, WATER_WALK_MAX);
        } catch {
            w = null;
        }
        stats.waterReads += w && typeof w.reads === "number" && w.reads > 0 ? w.reads : 1;
        if (!w || !(w.back > LOS_EPS)) return null;
        stats.water++;
        return w;
    };
    /**
     * One aim's marker. → mark (null: hidden), starved: an extra ray it needed did not fit (not served).
     * @param {Aim} t @param {EmitCandidate} c @param {boolean} xray
     * @param {number} later the line-of-sight rays this candidate still needs after this aim's (reserved: an extra ray
     *   only fits when rays + later < RAY_BUDGET)
     * @returns {{mark: Mark | null, starved: boolean}}
     */
    const markAim = (t, c, xray, later) => {
        const hidden = () => {
            stats.hidden++;
            return { mark: null, starved: false };
        };
        const starve = () => ({ mark: null, starved: true });
        const wr = waterOf(t, c);
        if (wr === WATER_STARVED) return starve(); // no water reads left: it waits, first in line
        const w = /** @type {{back: number, cos: number} | null} */ (wr);
        // water alone hides it (too deep, too far, a sneaking player) and no top can be tried: no ray at all
        if (w && !t.far && !(xray && t.dc <= XRAY_RANGE && occluderThickness(w.back, w.cos) <= XRAY_SPAN + SPAN_EPS)) return hidden();
        stats.los++;
        const h = cast(eye, t.u, t.d);
        if (h === null) return hidden(); // a non-ticking chunk on the way
        const waterT = w ? t.d - w.back : Infinity;
        if (!(Math.min(h.t, waterT) < t.d - LOS_EPS)) {
            stats.clear++;
            return { mark: markV2(eye, t, { hitT: h.t, backT: Infinity }, xray), starved: false };
        }
        let starved = false;
        if (t.far) {
            const top = topAim(c.box, eye, t.ang);
            const wt = top ? waterOf(top, c) : null;
            if (wt === WATER_STARVED) {
                starved = true; // its top might have shown it
            } else if (top && !wt) {
                if (rays + later < RAY_BUDGET) {
                    stats.los++;
                    const ht = cast(eye, top.u, top.d);
                    if (ht !== null && !(ht.t < top.d - LOS_EPS)) {
                        stats.top++;
                        return { mark: markV2(eye, top, { hitT: ht.t, backT: Infinity }, xray), starved: false };
                    }
                } else {
                    starved = true; // its top might have shown it
                }
            }
        }
        if (!xray || !(t.dc <= XRAY_RANGE)) return starved ? starve() : hidden();
        /** @type {Los} */
        let los;
        if (w) {
            if (!Number.isFinite(w.back)) return starved ? starve() : hidden();
            // the aim is in water: the occluded span reaches it — from the water's surface (or a solid before it)
            los = waterT <= h.t ? { hitT: waterT, backT: 0, cos: w.cos } : { hitT: h.t, backT: 0, cos: h.cos };
        } else {
            let backT;
            const e = env.spans.get(c.id);
            if (e && env.now >= e.tick && env.now - e.tick < SPAN_CACHE_TICKS) {
                backT = t.d - farOn(e, eye, t);
                stats.cached++;
            } else if (rays + later < RAY_BUDGET) {
                stats.back++;
                const b = cast(t.q, { x: -t.u.x, y: -t.u.y, z: -t.u.z }, t.d);
                backT = b === null ? 0 : b.t; // a throw: as if the occluder reached the aim (hidden unless thin)
                /** @type {SpanEntry} */
                const entry = { tick: env.now, farD: t.d - backT };
                if (b !== null && Number.isFinite(b.t) && b.n) {
                    entry.p = { x: t.q.x - t.u.x * b.t, y: t.q.y - t.u.y * b.t, z: t.q.z - t.u.z * b.t };
                    entry.n = { x: b.n.x, y: b.n.y, z: b.n.z };
                }
                env.spans.set(c.id, entry);
            } else {
                return starve(); // no ray left for the span: not guessed
            }
            los = { hitT: h.t, backT, cos: h.cos };
        }
        const m = markV2(eye, t, los, xray);
        if (m) {
            stats.occluded++;
            return { mark: m, starved: false };
        }
        return starved ? starve() : hidden();
    };
    /** @type {Spawn[]} */
    const out = [];
    /** @param {Mark} m @param {readonly number[]} rgb @param {string} id */
    const push = (m, rgb, id) => out.push({ x: m.x, y: m.y, z: m.z, rgb: m.occluded ? dimmed(rgb) : rgb, size: m.size, id });
    /** @type {{c: EmitCandidate, rgb: readonly number[], idx: number}[]} */
    const live = [];
    for (const c of cands) {
        const rgb = markerColorV2(c.heat);
        if (rgb === null) continue;
        // a wide box came into the list by a generous sphere around its feet (filterCandidates): its markers are worth
        // rays and spawns only when a part of the box is inside the view cone
        if (env.dir && env.half !== undefined && isWide(c.box) && !inCone(eye, env.dir, focusOf(c.box, eye, env.dir), env.half)) {
            stats.unseen++;
            continue;
        }
        live.push({ c, rgb, idx: live.length });
    }
    // step 1: one aim each, the least recently served first (never served: first of all), ties nearest first
    const served = env.served;
    /** @param {{c: EmitCandidate}} e */
    const when = (e) => {
        const v = served?.get(e.c.id);
        return typeof v === "number" ? v : -Infinity;
    };
    const order = served ? [...live].sort((a, b) => {
        const wa = when(a), wb = when(b);
        return wa < wb ? -1 : wa > wb ? 1 : a.idx - b.idx;
    }) : live;
    /** @type {{c: EmitCandidate, rgb: readonly number[], idx: number, xray: boolean, aims: Aim[]}[]} */
    const rest = [];
    for (const e of order) {
        if (out.length >= cap || rays >= RAY_BUDGET) {
            stats.skipped++;
            continue;
        }
        const c = e.c;
        const aims = targetsV2(c.box, eye, env.rng, env.dir, env.pic);
        const xray = xrayAllowed(c);
        if (!aims.length) {
            served?.set(c.id, env.now);
            continue;
        }
        const lead = leadAim(aims.length);
        const r = markAim(aims[lead], c, xray, 0);
        if (r.mark) push(r.mark, e.rgb, c.id);
        if (r.starved) {
            stats.skipped++; // it leads the next emission
            continue;
        }
        served?.set(c.id, env.now);
        if (aims.length > 1) rest.push({ ...e, xray, aims: aims.filter((_, i) => i !== lead) });
    }
    // step 2: the near candidates' other aims with what is left, nearest first, all or none per candidate
    rest.sort((a, b) => a.idx - b.idx);
    for (const e of rest) {
        const k = e.aims.length;
        if (out.length + k > cap || rays + k > RAY_BUDGET) continue;
        for (let i = 0; i < k; i++) {
            const r = markAim(e.aims[i], e.c, e.xray, k - 1 - i);
            if (r.mark) {
                push(r.mark, e.rgb, e.c.id);
                stats.extra++;
            } else if (r.starved) {
                stats.hidden++; // an extra point without its ray: not guessed
            }
        }
    }
    if (includeHot) {
        const rgb = /** @type {readonly number[]} */ (HEAT_MARKER_RGB.hot);
        for (const h of hot) {
            if (out.length >= cap) break;
            out.push({ x: h.p.x, y: h.p.y, z: h.p.z, rgb, size: HOT_SIZE });
        }
    }
    return { spawns: out, rays, stats };
}

/**
 * The far occluding surface of a span entry on an aim's own line (its distance from the eye): where the line meets the
 * plane of the face the reverse ray struck (a wall's back face: exact for each of the candidate's aims — the distance
 * the first aim measured is a little off on another, oblique line, enough to put a 3-thick wall over 3), within
 * [0, the aim's distance]; the entry's distance when it has no plane or the line runs along it.
 * @param {SpanEntry} e @param {Vec3} eye @param {{d: number, u: Vec3}} t
 * @returns {number}
 */
export function farOn(e, eye, t) {
    if (e.p && e.n) {
        const den = e.n.x * t.u.x + e.n.y * t.u.y + e.n.z * t.u.z;
        if (Math.abs(den) > 1e-6) {
            const fd = (e.n.x * (e.p.x - eye.x) + e.n.y * (e.p.y - eye.y) + e.n.z * (e.p.z - eye.z)) / den;
            if (Number.isFinite(fd) && fd > 0) return Math.min(fd, t.d);
        }
    }
    return e.farD;
}

/**
 * The aim of a near candidate's points that goes first (emitV2): the middle one — of two the upper, which clears a
 * low wall sooner; of one, that one.
 * @param {number} n the number of aims
 * @returns {number}
 */
export function leadAim(n) {
    return n > 1 ? Math.floor(n / 2) : 0;
}

/**
 * The spawns a viewer would like per emission (its share of nextLevel's demand): its candidates' aims + its hot
 * blocks, ≤ VIEWER_BUDGET.
 * @param {{box: Aabb}[]} entities
 * @param {Vec3} eye
 * @param {number} hotCount
 * @returns {number}
 */
export function viewerDemand(entities, eye, hotCount) {
    let n = 0;
    for (const e of entities) n += aimCount(e.box, eye);
    return Math.min(VIEWER_BUDGET, n + hotCount);
}

/**
 * A viewer's per-emission load for nextLevel: its spawn demand + RAY_WEIGHT × the occlusion rays of its last emission
 * (≤ RAY_BUDGET) — the skeptic: rays are the new cost, so they count in the 3 → 6 → 9-tick backoff.
 * @param {number} spawns viewerDemand()
 * @param {number} rays
 * @returns {number}
 */
export function viewerLoad(spawns, rays) {
    return spawns + RAY_WEIGHT * clamp(rays || 0, 0, RAY_BUDGET);
}
