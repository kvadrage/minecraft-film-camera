// The capture core (spec §6 Capture; F21, F23, F24; v0.2: docs/v0.2-PLAN.md Q) — pure (no Minecraft imports, no clock, no
// globals), unit-tested against a voxel fake world in tests/unit/capture_plan.test.mjs and, against the v0.1 core
// (tests/e2e/scripts/e2e_capture_plan_v01.js, kept verbatim), in tests/unit/capture_exact.test.mjs.
//
// It turns a shutter snapshot (origin, camera basis, FOV, entity boxes) into W×H raw pixel words v1 (core/pixel.js)
// plus the header counters, over an INJECTED world adapter whose methods mirror Dimension's (the engine wraps the
// dimension; the tests pass tests/unit/fakeworld.mjs):
//   getBlockFromRay(location, direction, options) → {block: {typeId, location}, face, faceLocation} | undefined
//                                                   (a hit in a not-ticking chunk: the cast may throw, F23, or return
//                                                   a hit whose block.typeId / block.location getters throw
//                                                   LocationInUnloadedChunkError — BDS 1.26.66.1, E2E 2026-12-13;
//                                                   both read inside the cast's try: a throw either way)
//   isChunkLoaded(location) → boolean
//   getLightLevel(location), getSkyLightLevel(location) → 0..15 (they don't throw in unloaded chunks, F21)
//   mapColor?(hit) → {red, green, blue} 0..1 (minecraft:map_color tintedColor), blockName?(hit) → localizationKey,
//   blockState?(hit, name) → the hit block's state value (only asked for the add-on's own blocks, the ownBlocks rule)
//   tintAt?(location) → { typeId, tinted } the block at a cell and its map_color tintedColor (the biomeTints rule)
//
// Row-sliceable: createCapture() builds a plain job object (next pixel, caches, counters; no generator), and
// stepCapture(job, n) advances n pixel rays row-major from the top-left and returns the getBlockFromRay calls it made,
// so the engine runs it inside its system.runInterval slice (core/queue.js runSlice: step = () => stepCapture(job)).
// Slicing never changes the result: the per-pixel work depends only on the job's inputs and static world reads.
//
// Per pixel (§6, F23):
//  * d = rayDir (core/raymath.js); reach = reach(origin, d, the job's chunk cache) (core/reach.js, ≤ 96).
//  * Cast getBlockFromRay(from, d, {maxDistance: castSteps(from, d, rest), includeLiquidBlocks,
//    includePassableBlocks: true}), rest = reach − (distance already travelled). The engine counts maxDistance in CELL
//    STEPS, one per cell boundary the ray crosses (≈ |Δx| + |Δy| + |Δz|, not the Euclidean length: a diagonal ray with
//    maxDistance 70 stopped 64.6 blocks out, BDS 1.26.66.1, E2E 2026-12-13; inclusive, F23: a face 5.5 out is hit
//    with 6, missed with 5). castSteps = the cell steps from `from` to the cell holding the point `rest` out, so a ray
//    walks every cell up to its reach and none past it (spec §6's floor(rest) cut a frame's corner rays to ~58 % of
//    their reach), never into the unloaded column reach() stopped 0.01 before. castSteps < 1 → unknown (haze).
//    excludeTypes is passed only on a re-cast (it costs ×1.5–2). At most MAX_HOPS casts per pixel.
//  * The hit distance comes from the ray and the hit cell (core/raymath.js hitDistance): the ray's entry into the cell,
//    or for a face strictly inside the cell (a partial shape: plants, torches, panes, slabs …) the crossing of that face's
//    plane — NEVER block.location + faceLocation (F49, BDS 1.26.66.1 and 1.26.70.3: faceLocation is the fractional part
//    of the hit point, 0 instead of 1 along the normal of an East, Up or South face, and (0, 0, 0) for liquids).
//  * The ray origin's own cell returned at its exit face (an eye inside leaves) → re-cast from the exit point + 0.01; the
//    hit face tells it (faceExitT ≈ rayExitCell's t), a partial shape hit from inside is struck on a face the ray enters.
//  * Glass family (glass-kind ids of block_colors_v1 except bars): remember the first glass (its tint), set the glass
//    flag, re-cast from the SAME origin with excludeTypes += the whole family (excludeTags does nothing, F23).
//    Bars (iron and copper) are a solid hit (§6); panes and bars are hit by their real shape anyway.
//  * Invisible kinds (barrier always hit, structure_void hit as a full cell with passable on; light_block is never
//    hit, but would be handled the same): re-cast from the same origin with that id added to excludeTypes.
//  * Water (a non-hot liquid; hit only going air → water, F23): water flag + its tint (map_color, else the table),
//    re-cast from the hit point + 0.01 with includeLiquidBlocks false for ≤ WATER_DEPTH blocks; a bottom hit gets
//    its colour mixed toward the water colour by the depth below the surface; no bottom → the water itself.
//    An underwater eye (params.uw): rays pass through all water from inside, so the first cast already sees the
//    bottom; every hit is water-tinted by its distance from the eye.
//  * Lava (a hot liquid) → opaque, emissive, hot. Plants and other passable shapes are hit by their real shape →
//    a hit (foliage flag for plants, by id: isFoliage); leaves count as opaque (foliage). Solid / emissive → a hit.
//  * No hit (a clean miss): sky if d.y > SKY_MIN_DY, whatever the reach (integration 2026-12-13: a host at
//    simulation distance 4 — the iPad — keeps only ~4 chunks ticking, and the old rule "sky only with the full reach
//    or above the build height" turned the whole sky of a level shot into haze); otherwise haze at depth(reach).
//    A throw is haze too (counted), so is a pixel that ran out of hops or whose castSteps is below 1 — except below
//    a water surface, where all of these show the water itself.
//  * Entities: slab tests against the snapshotted boxes from the job origin (core/raymath.js rayBox); the nearer of
//    block and entity wins (a tie goes to the block). Glass and water met before the entity tint it.
//  * Light (F21): L = getLightLevel(c), S = getSkyLightLevel(c), c = hit cell + face normal (entities: the box centre
//    cell); read only where the chunk is loaded (the job's per-chunk cache), else the fallback cell (the hit cell /
//    the entity hit point's cell); cached per cell.
//  * Counters for the header: top TOP_BLOCKS block localizationKeys [[key, px]], mobs [[key, individuals]] (living
//    non-player entities with ≥ 1 px), who [[name, px]] (players with ≥ PLAYER_MIN_PX px).
//
// v0.2 (2026-12-13), the stage-2 capture spike (spikes/stage2/capture, FINDINGS "capture" with the skeptic's notes):
//  * Six safe optimizations — the words, the header counters and the stats stay bit-identical to v0.1's core (the exact
//    test runs both on the fake world, incl. the paths the spike never ran: O1 firing, throwing casts and getters):
//    O1 when every chunk column within maxReach of the origin is loaded (probed once at createCapture), reach() is
//       maxReach for every ray: no per-ray chunk walk;
//    O2 numeric cache keys near the origin (chunk columns, light cells, map-colour cells), strings only beyond;
//    O3 one engine read per hit: hit.block, its typeId and location and the face are read once;
//    O4 everything the hit rules read from a block type, once per type, and a cell's tint albedo, once per cell;
//    O5 screen-space culling: an entity box is slab-tested only on the pixels its projected corners cover (+1 px), in
//       the same order as before (a box reaching behind the camera plane, or a basis that is not orthonormal: all);
//    O6 no per-pixel allocations on the common path (reused cast options, the word packed inline, layer objects only
//       where glass or water is met).
//  * Three capture rules, each off = v0.1 bit-exact (params; engine/capture_world.js CAPTURE_RULES sets them):
//    plantPass — a thin plant (block kind "plant" and foliage: grasses, ferns, flowers, saplings, crops, vines — not the
//       bushy, flat or solid ones, NOT_THIN) is opaque only where a hash of its cell and the hit's texel column (1/16
//       block along the face struck; on a top or bottom face the column across the camera's heading, hashed like the side
//       faces that look at the camera, so a blade runs on over the top) is below its cover (0.3 short grass, fern, short
//       dry grass, dead bush; 0.4 the tall ones; 0.55 the rest); elsewhere the ray passes it (that type is excluded and
//       the ray re-cast from the same origin, like an invisible block). A thin plant struck closer than PLANT_NEAR to the
//       eye — the grass the photographer stands in or right beside — is always passed: at the lens one texel column is a
//       bar across the picture, and from inside the plant every ray would get the same column (all or nothing). Passing
//       excludes the TYPE for the rest of that ray, so from inside tall grass the other tall grass is missing too (a
//       re-cast from behind the plant would start inside the next block, which the engine returns at its far face —
//       BDS 1.26.66.1 probe 2026-12-17 — and the origin rule above would then see through it). Both only while a
//       re-cast is left (MAX_HOPS). The spike hashed per pixel; per texel column the meadow shows blades instead of a
//       speckle that reads as grain (the skeptic's note 7; pictures from BDS 1.26.66.1, 2026-12-17).
//    mobModels — the ~20 most common mobs are simple box models (core/mobmodels.js) turned by the snapshotted body yaw
//       and scaled to their AABB: the model's world AABB is the culling and pre-test box, the parts decide the hit (a part
//       albedo or the entity's own); the light still comes from the entity's centre. A mob shorter than MODEL_MIN_ROWS
//       picture rows stays one box (a far model's thin parts fall between the pixel rays: the mob would vanish).
//    adaptive — a half-resolution grid (even column and row) is traced first; every other pixel copies its grid
//       neighbours (left/right, up/down, or the four diagonal ones) when there are at least two and they all carry the
//       same word AND were counted for the same block type, else it is traced. A pixel inside an entity box's screen
//       rectangle (O5's) is always traced, so mobs and players are never thinned. A copied pixel counts like the pixel it
//       copies in every header counter (sky / haze / blocks / entities, the top list, stats.copied) — the spike's trial
//       left them out; it casts nothing, so the stats' rays, light reads and reach skip it.
//  * A fourth rule (2026-12-17), off = v0.1 bit-exact like the others: ownBlocks — the add-on's own blocks take their
//    colours from OWN_BLOCK_COLORS, an override BESIDE the frozen table (data/block_colors_v1.js holds the vanilla ids
//    only and is never edited). Without it filmcam:darkroom_table and filmcam:photo_frame are "unknown ids": their
//    map_color when the engine gives one, else mid-grey, and a log line for every server start that photographs one
//    (BDS 1.26.66.1, E2E probe 2026-12-17: the engine DOES give a custom block's map_color — the table was drawn in the
//    #7A2A2A of its JSON, entry 50, the frame in #8B6A3E, entry 13 — never mid-grey there; and a ray hits the Photo
//    Frame by its real shape, the 14 × 14 × 1 plate on the wall: its front at 15/16 of the cell, its edges at 1/16, and
//    not at all in the cell's corners or with includePassableBlocks off).
//  * A fifth rule (2026-12-17, the first retail walk of v0.2), off = v0.1 bit-exact like the others: biomeTints — the
//    biome-tinted plants and leaves as the game shows them (core/develop.js TINT_TEXTURE darkens every biome tint to the
//    game's texture × tint; this rule gets the tint itself right first). What the engine reports (E2E 'capture:
//    map_color probe', plains): grass, short grass and ferns have map_color tintedColor = the grass tint (0.573, 0.737,
//    0.345) on both E2E builds; tall grass (both halves), large ferns, bushes and sugar cane have NO map_color on BDS
//    1.26.66.1 and on 1.26.70.3 the untinted PLANT colour (0, 0.486, 0), tint method None (that build gives every
//    probed block a map_color) — v0.1 drew them in the PLANT map colour (0, 124, 0), the retail game in the grass
//    tint; leaves have tintedColor = their map colour (0.541) × the foliage tint (oak (0.25, 0.361, 0.098)), birch and
//    spruce leaves too (BirchFoliage, EvergreenFoliage), which the frozen table holds for untinted. So, with the rule:
//    GROUND_TINTED plants (tall grass, large fern, bush, sugar cane) take the grass tint of the ground they stand on
//       (the map_color of the grass-tinted block under them, read once per cell through the adapter's tintAt — never
//       their own, untinted where an engine gives one; else PLAINS_GRASS_TINT);
//    TINTED_LEAVES (birch, spruce) read their map_color like the other leaves, and every tinted leaf takes the tint-ramp
//       entry nearest its own tintedColor, like any biome tint (the plains oak: (53, 115, 40), v0.1's entry);
//    a tinted leaf's east and west faces carry the north/south face code (LEAF_FACES): the game shades a crown's sides
//       flatter than a solid block's (retail oak leaves, eight samples on two screens: east/west at 0.84 of the top,
//       where develop's face shades give 0.65), and so the trees read GREEN on every face on the 16 levels, by day, in
//       rain and at dusk (the owner's decision, 2026-12-17) — of the choices tried that do, the nearest to the game;
//    GRASS_SPRITES (short grass, fern and the four above: the game draws them as crossed sprites, lit like the ground —
//       retail: the tall grass (77, 99, 50) beside the grass top (82, 105, 51)) carry the face code Up, so develop
//       shades them like the ground, not by the box face a ray happened to enter;
//    a biome tint seen through WATER (a pond's grass, the photographer under water) is darkened by develop's
//       TINT_TEXTURE BEFORE the water is mixed in — the game's texture × tint under the water. develop darkens only
//       words without the water flag (a mixed colour is no tint: darkening it would darken the water's share too, and
//       only where the mix happened to land in the tint ramp — swamp water, never the blue of most biomes). Through a
//       tinting glass alone nothing changes here: the glass multiplies, so develop's factor on a tint-ramp result is
//       already right.

import { rayCamera, rayDir, rayBox, rayExitCell, along, basisFromRotation, hitDistance, faceExitT } from "./raymath.js";
import { reach, chunkCache, chunkOf, CHUNK_SIZE, REACH_MAX } from "./reach.js";
import {
    packPixel, hazeWord, depthCode, faceFromDirection, SKY_WORD, KIND_BLOCK, KIND_ENTITY,
    HEAT_COLD, HEAT_AMBIENT, HEAT_ORGANIC, HEAT_LIGHT, HEAT_HOT, FLAG_WATER, FLAG_GLASS, FLAG_EMISSIVE, FLAG_FOLIAGE,
} from "./pixel.js";
import { blockColor, blockIdsV1 } from "../data/block_colors_v1.js";
import { modelOf, placeModel, rayModel } from "./mobmodels.js";
// the biomeTints rule darkens a biome tint seen through water as develop darkens one in the open (one constant)
import { TINT_TEXTURE } from "./develop.js";
import {
    ALBEDO_V1, nearestAlbedo, ALBEDO_MAP_COUNT, ALBEDO_TINT_START, ALBEDO_TINT_COUNT, ALBEDO_WATER_START,
    ALBEDO_WATER_COUNT,
} from "../data/albedo_v1.js";
import {
    entityColor, DEFAULT_ENTITY_COLOR, HEAT_WORD, ALBEDO_DYE_START, ALBEDO_ARMOR, ALBEDO_PLAYER_START,
    ALBEDO_PLAYER_COUNT,
} from "../data/entity_colors_v1.js";

/** @typedef {import("./raymath.js").Vec3} Vec3 */
/** @typedef {import("./raymath.js").Basis} Basis */
/** @typedef {import("./raymath.js").RayCamera} RayCamera */
/** @typedef {import("../data/block_colors_v1.js").BlockColor} BlockColor */
/** @typedef {{ red: number, green: number, blue: number }} RGB01  channels 0..1 (the API's RGB / RGBA) */
/** @typedef {[number, number, number]} RGB  channels 0..255 */
/**
 * @typedef {{ maxDistance: number, includeLiquidBlocks: boolean, includePassableBlocks: boolean,
 *   excludeTypes?: string[] }} CastOptions
 */
/** @typedef {{ block: { typeId: string, location: Vec3 }, face: string, faceLocation: Vec3 }} RayHit  BlockRaycastHit */
/**
 * @typedef {{
 *   getBlockFromRay: (location: Vec3, direction: Vec3, options: CastOptions) => RayHit | undefined,
 *   isChunkLoaded: (location: Vec3) => boolean,
 *   getLightLevel: (location: Vec3) => number,
 *   getSkyLightLevel: (location: Vec3) => number,
 *   mapColor?: (hit: RayHit) => RGB01 | undefined,
 *   blockName?: (hit: RayHit) => string | undefined,
 *   blockState?: (hit: RayHit, name: string) => unknown,
 *   tintAt?: (location: Vec3) => { typeId: string, tinted?: RGB01 } | undefined,
 * }} CaptureWorld
 *   tintAt: the block at a cell and its map_color tintedColor (the biomeTints rule asks it for the ground under a
 *   GROUND_TINTED plant, once per plant cell).
 */
/**
 * An entity as snapshotted at the shutter (§6 step 2). center/extent = Entity.getAABB().
 * @typedef {{
 *   typeId: string,
 *   center: Vec3,
 *   extent: Vec3,
 *   id?: string,
 *   localizationKey?: string,
 *   name?: string,
 *   color?: number,
 *   armor?: string,
 *   onFire?: boolean,
 *   yaw?: number,
 * }} EntitySnap
 *   color: the minecraft:color component value 0..15 (sheep, shulkers …); armor: the chest slot item id (players);
 *   name: the player's name (who, and the clothes colour hash); yaw: the body yaw (getRotation().y, degrees) a model
 *   is turned by (mobModels; without it the entity stays one box).
 */
/**
 * @typedef {{
 *   origin: Vec3,
 *   basis?: Basis,
 *   yaw?: number,
 *   pitch?: number,
 *   w: number,
 *   h: number,
 *   vfov: number,
 *   aspect?: number,
 *   maxReach?: number,
 *   heightRange?: { min: number, max: number },
 *   uw?: boolean,
 *   waterTint?: RGB01,
 *   entities?: EntitySnap[],
 *   plantPass?: boolean,
 *   mobModels?: boolean,
 *   adaptive?: boolean,
 *   ownBlocks?: boolean,
 *   biomeTints?: boolean,
 * }} CaptureParams
 *   origin: the eye or the telephoto location; basis (core/raymath.js), else yaw/pitch from getRotation();
 *   vfov: the FOV actually set (degrees); aspect: tan(h/2)/tan(v/2), default w/h; maxReach: 96;
 *   heightRange: the dimension's build height (max exclusive) for the sky rule and the chunk probe's y;
 *   uw: the eye block is water; waterTint: the eye block's map_color (default: the water map colour);
 *   plantPass / mobModels / adaptive / ownBlocks / biomeTints: the v0.2 capture rules (header), each off (absent) = v0.1.
 */
/**
 * @typedef {{
 *   min: Vec3, max: Vec3, center: Vec3, albedo: number, heat: number, flags: number, key: string,
 *   player: boolean, mob: boolean, px: number, first: number,
 *   model: import("./mobmodels.js").PlacedModel | null, eyeInside: boolean, i0: number, i1: number,
 * }} EntityBox
 *   min / max: the entity's AABB, or its placed model's world AABB (mobModels); center: the entity's (its light cell);
 *   eyeInside: the origin lies in a model's AABB (its parts are tested without the AABB pre-test); i0 / i1: the
 *   columns of its screen rectangle (O5; its rows are in the job's boxRows).
 */
/**
 * @typedef {{
 *   pixels: number, casts: number, hops: number, throws: number, hopLimit: number,
 *   sky: number, haze: number, blocks: number, entities: number,
 *   lightReads: number, lightHits: number, lightErrors: number,
 *   reachMin: number, reachMax: number, unknown: string[], copied?: number,
 * }} CaptureStats
 *   casts: getBlockFromRay calls; hops: casts after a pixel's first; hopLimit: pixels that ran out of casts;
 *   lightReads: adapter light reads (one getLightLevel + one getSkyLightLevel each); lightHits: cache hits;
 *   unknown: block ids outside block_colors_v1, once each (the engine logs them once); copied: pixels the adaptive
 *   rule copied (only with params.adaptive).
 */
/**
 * Everything the hit rules read from a block type (O4), once per type.
 * @typedef {{ entry: BlockColor | undefined, glassLayer: boolean, invisible: boolean, water: boolean, rgb: RGB | null,
 *   tint: boolean, biomeTinted: boolean, flags: number, heat: number, cover: number,
 *   stateName: string | null, byState: ReadonlyArray<number> | null,
 *   groundTinted: boolean, sprite: boolean, tintedLeaf: boolean }} TypeInfo
 *   cover: the share of its cell a thin plant covers (plantPass), 1 for every other type; stateName / byState: an own
 *   block whose colour follows one of its states (OWN_BLOCK_COLORS), else null; groundTinted / sprite / tintedLeaf: the
 *   biomeTints rule's GROUND_TINTED plants, GRASS_SPRITES and biome-tinted leaves (LEAF_FACES) — all false with the
 *   rule off.
 */
/**
 * A cell's map_color reading for one block type (O2/O4), with the albedos made from it, each when first needed (−1).
 * @typedef {{ typeId: string, rgb: RGB | null, tint: number, gen: number, deep: number }} TintEntry
 *   tint: the tint-ramp albedo of a biome-tinted hit (with biomeTints: of a GROUND_TINTED plant too).
 */
/** @typedef {{ key: string, px: number, first: number, sid: number }} BlockCount  a top-list entry; sid: its index in counts */
/**
 * @typedef {{
 *   w: number, h: number, total: number, next: number,
 *   origin: Vec3, cam: RayCamera, maxReach: number, topY: number | undefined, uw: boolean, waterRgb: RGB,
 *   world: CaptureWorld, isLoaded: (cx: number, cz: number) => boolean, allLoaded: boolean,
 *   boxes: EntityBox[], boxRows: number[][], words: Uint32Array,
 *   ox: number, oy: number, oz: number,
 *   light: Map<number | string, number>, tints: Map<number | string, TintEntry>, typeInfo: Map<string, TypeInfo>,
 *   blocks: Map<string, BlockCount>, counts: BlockCount[],
 *   unknownSeen: Set<string>, stats: CaptureStats, states: Map<string, number>,
 *   optsPlain: CastOptions, optsEx: CastOptions,
 *   plantPass: boolean, alongZ: boolean, order: Int32Array | null, src: Int32Array | null, ownBlocks: boolean,
 *   biomeTints: boolean,
 * }} CaptureJob
 *   allLoaded: O1; boxRows: per picture row, the boxes whose screen rectangle covers it (O5); ox/oy/oz: the origin's
 *   cell (the numeric cache keys); counts: the top-list entries by sid; alongZ: the camera heads more along z than along x
 *   (plantPass: which columns a plant's top takes); order: the adaptive pixel order (null: row-major);
 *   src: per pixel what it was counted for (adaptive: 0 sky or haze, sid + 1 a block type, −(box + 1) an entity);
 *   states: per cell "x,y,z" the albedo of an own block whose colour follows a state (read once per cell).
 */
/**
 * @typedef {{ words: Uint32Array, top: [string, number][], mobs: [string, number][], who: [string, number][],
 *   stats: CaptureStats }} CaptureResult
 */

/** getBlockFromRay calls per pixel at most ("at most 4 hops", §6). */
export const MAX_HOPS = 4;
/** The water re-cast looks at most this far below the surface (§6). */
export const WATER_DEPTH = 8;
/** Shallowest water mix toward the water colour; it grows linearly to 1 at WATER_DEPTH. */
export const WATER_MIX_MIN = 0.3;
/** A tinting glass (tint: true) darkens what is behind it by up to this much, toward its own colour. */
export const GLASS_DARKEN = 0.4;
/** A ray with no hit is sky only when it points up more than this (§6). */
export const SKY_MIN_DY = 0.05;
/** Step past an exit face or into the water when re-casting (§6). */
export const EXIT_STEP = 0.01;
/** plantPass: a thin plant struck closer than this to the eye (blocks) is always passed — the grass one stands in or beside. */
export const PLANT_NEAR = 1;
/**
 * mobModels: an entity whose box is shorter than this many picture rows stays one box. A model that small shows no shape,
 * and its thin parts fall between the pixel rays: of the mobs a box still showed, the model lost 12.5 % at 1–2 rows,
 * 2.7 % at 2–3 and 0.7 % at 3–4 (all 20 models, random yaws; none from 4 rows on) — gone from the picture and from the
 * header's mob list.
 */
export const MODEL_MIN_ROWS = 4;
/** The origin's own cell counts as returned at its exit face when the ray leaves through the hit face this close to its exit. */
const EXIT_TOL = 1e-4;
/** Header counters (§6). */
export const TOP_BLOCKS = 6;
export const PLAYER_MIN_PX = 4;
/** Light for a cell no loaded chunk can answer: what the engine itself returns there (F21). */
const DEFAULT_LIGHT = (15 << 4) | 15;

const WATER_RAMP_END = ALBEDO_WATER_START + ALBEDO_WATER_COUNT - 1;
const TINT_RAMP_END = ALBEDO_TINT_START + ALBEDO_TINT_COUNT - 1;
/** The albedo of the PLANT map colour (flowers, crops, most saplings and leaves …): foliage (isFoliage). */
const ALBEDO_PLANT = 7;
/** The albedo of the GRASS map colour (grass_block). */
const ALBEDO_GRASS = 1;
const PLAYER_TYPE = "minecraft:player";

/** Blocks that are physically hot (heat 6); other hot blocks of the table are light sources (heat 5). */
const HOT_IDS = new Set([
    "minecraft:lava", "minecraft:flowing_lava", "minecraft:fire", "minecraft:soul_fire", "minecraft:magma",
    "minecraft:campfire", "minecraft:soul_campfire",
]);
/** Blocks that read cold (heat 1). */
const COLD_IDS = new Set([
    "minecraft:ice", "minecraft:packed_ice", "minecraft:blue_ice", "minecraft:frosted_ice", "minecraft:snow",
    "minecraft:snow_layer", "minecraft:powder_snow",
]);

/** Outward unit normal of a hit face (engine Direction names). @type {Readonly<Record<string, Vec3>>} */
const NORMALS = Object.freeze({
    Up: { x: 0, y: 1, z: 0 }, Down: { x: 0, y: -1, z: 0 }, North: { x: 0, y: 0, z: -1 },
    South: { x: 0, y: 0, z: 1 }, East: { x: 1, y: 0, z: 0 }, West: { x: -1, y: 0, z: 0 },
});

/** @type {string[]} */
const NO_TYPES = [];

// ── Colour helpers ────────────────────────────────────────────────────────────

/** @param {RGB | ReadonlyArray<number>} a @param {RGB | ReadonlyArray<number>} b */
const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/** @param {number} i @returns {RGB} */
const albedoRgb = (i) => [ALBEDO_V1[i][0], ALBEDO_V1[i][1], ALBEDO_V1[i][2]];

/**
 * The ALBEDO_V1 index nearest to a colour among the map colours (1–61), the tint ramp (64–127) and the water ramp
 * (128–159): reserved entries, NONE (0) and the entity colours are never produced for a mixed block colour.
 * Ties go to the lower index.
 * @param {RGB | ReadonlyArray<number>} rgb 0..255 each
 * @returns {number}
 */
export function nearestGeneral(rgb) {
    const a = nearestAlbedo(rgb[0], rgb[1], rgb[2], 1, ALBEDO_MAP_COUNT - 1);
    const b = nearestAlbedo(rgb[0], rgb[1], rgb[2], ALBEDO_TINT_START, WATER_RAMP_END);
    return dist2(ALBEDO_V1[b], rgb) < dist2(ALBEDO_V1[a], rgb) ? b : a;
}

/** Unknown block ids without a map colour (§6: "else mid-grey"): the STONE map colour (112, 112, 112). */
export const MID_GREY = 11;

/**
 * A block colour of the add-on's own: a table entry, and for a block that shows another texture per state the state's
 * name and the albedo per state value (0, 1, 2 …); `albedo` then stands for a value outside the list or a world
 * adapter that reads no states.
 * @typedef {BlockColor & { readonly state?: string, readonly byState?: ReadonlyArray<number> }} OwnBlockColor
 */
/**
 * The add-on's own blocks (the ownBlocks rule): their colours beside the frozen table, which has the vanilla ids only.
 * Each albedo is the ALBEDO_V1 index nearestGeneral() gives for the mean colour of the block's own texture, as
 * tools/assets/icons.py draws it (tests/unit/capture_rules.test.mjs recomputes every one from the PNGs in the resource
 * pack, so a redrawn texture fails there until this table follows):
 *   Darkroom Table — sides: darkroom_table_side.png, mean (115, 63, 38) → 26 (102, 76, 51), the bottom's planks
 *     (98, 66, 36) give 26 too; top: darkroom_table_top.png, the trays on the bench, mean (150, 136, 113) → 65
 *     (153, 147, 115).
 *   Photo Frame — its front shows another texture per filmcam:pic state (photo_frame_<look>.png, pixels 1..14: what
 *     the model shows — the walnut ring and the 10 × 10 inside): empty (78, 66, 62) → 21 (76, 76, 76); B/W
 *     (118, 104, 93) → 64 (115, 110, 86); colour (109, 117, 91) → 80 (105, 115, 86); night (99, 111, 74) → 84
 *     (98, 115, 63); IR (129, 92, 80) → 46 (122, 73, 88). So a frame in a photo has the tone of what hangs in it, as
 *     the block has in the game — one colour for the whole plate: the ring and the generic little picture are not
 *     drawn apart, and the real snapshot is not looked up. `albedo` = the mean of the five (106, 98, 80) → 64.
 * Kind solid: opaque, no glass or plant rule, ambient heat (the table's light level 3 is no light source to speak of).
 * @type {Readonly<Record<string, OwnBlockColor>>}
 */
export const OWN_BLOCK_COLORS = Object.freeze({
    "filmcam:darkroom_table": Object.freeze({ albedo: 26, kind: "solid", hot: false, top: 65 }),
    "filmcam:photo_frame": Object.freeze({ albedo: 64, kind: "solid", hot: false, state: "filmcam:pic", byState: Object.freeze([21, 64, 80, 84, 46]) }),
});

/**
 * biomeTints: the grass-tinted plants the engine reports no grass tint for (E2E 'capture: map_color probe': both halves of
 * tall grass and large ferns, bushes, sugar cane — no map_color on BDS 1.26.66.1, the untinted PLANT colour with tint
 * method None on 1.26.70.3) — they take the grass tint of their ground. Ids without "minecraft:".
 */
export const GROUND_TINTED = Object.freeze(["tall_grass", "large_fern", "bush", "reeds"]);
/** biomeTints: the grass-tinted crossed sprites, lit like the ground (face code Up). Ids without "minecraft:". */
export const GRASS_SPRITES = Object.freeze(["short_grass", "fern", "tall_grass", "large_fern", "bush", "reeds"]);
/** biomeTints: leaves with a map_color tint in this game that block_colors_v1 holds for untinted (BirchFoliage, EvergreenFoliage). */
export const TINTED_LEAVES = Object.freeze(["birch_leaves", "spruce_leaves"]);
/** biomeTints: the grass tint when a GROUND_TINTED plant's ground has none — the plains reading of the probe (0.573, 0.737, 0.345). */
export const PLAINS_GRASS_TINT = /** @type {RGB} */ (Object.freeze([146, 188, 88]));
/**
 * biomeTints: the face code a tinted leaf's pixel carries (develop shades it by that code), indexed by the code of the face
 * struck — up, north/south, east/west, down: the east and west faces are shaded like the north and south ones.
 * The owner's decision (2026-12-17): the trees read GREEN on every face — on the 16 levels the green level at least one
 * above the red and the blue (where every retail leaf sample quantizes: green one level over red), on the top, the
 * north/south and the east/west faces, at full light, in rain and at dusk (sky light 15, 12, 9), for every tinted kind
 * (tests/unit/capture_rules.test.mjs). A tinted leaf takes the tint-ramp entry nearest its tintedColor like any biome tint
 * (the plains oak: (53, 115, 40)); the game shades a crown's sides flatter than a solid block's (RETAIL_LEAVES, the retail
 * oak leaves: east/west at 0.84 of the top and 0.91 of north/south, where FACE_SHADE gives 0.65 and 0.81). Of the choices
 * tried that keep every kind green — the entry nearest a factor 1.00–2.00 × the tintedColor, with the block's own face
 * shades or with these — this one is the nearest to the eight retail samples: RMS 11.6 per channel on the levels, OKLab
 * ΔE×100 3.25; the same entry with the block's own shades: 12.5 / 4.72 (the east/west faces a level darker than the
 * game's). No factor between 1.03 and 1.95 keeps every kind green with either shading: × 1.4 (entry 88, the first
 * calibration: RMS 8.7, ΔE 4.09) leaves the oak's east/west faces grey-olive (35, 35, 12), × 1.6 (entry 93, RMS 11.5,
 * ΔE 3.93) the spruce's grey (35, 35, 35).
 */
export const LEAF_FACES = Object.freeze([0, 1, 1, 3]);

/** The id without its namespace. @param {string} typeId */
const bareId = (typeId) => typeId.slice(typeId.indexOf(":") + 1);

/**
 * What a tinting glass makes of the colour behind it: each channel × (1 − GLASS_DARKEN·(1 − glass/255)), so white
 * glass changes nothing and the darkest glass removes up to 40 %.
 * @param {RGB | ReadonlyArray<number>} behind @param {RGB | ReadonlyArray<number>} glass
 * @returns {RGB}
 */
export function glassTint(behind, glass) {
    /** @param {number} k */
    const ch = (k) => behind[k] * (1 - GLASS_DARKEN * (1 - glass[k] / 255));
    return [ch(0), ch(1), ch(2)];
}

/**
 * The share of the water colour in a hit seen through `dw` blocks of water: WATER_MIX_MIN at the surface, 1 at
 * WATER_DEPTH and below (non-decreasing).
 * @param {number} dw
 */
export function waterMix(dw) {
    const k = dw > 0 ? Math.min(1, dw / WATER_DEPTH) : 0;
    return WATER_MIX_MIN + (1 - WATER_MIX_MIN) * k;
}

/** @param {RGB | ReadonlyArray<number>} a @param {RGB | ReadonlyArray<number>} b @param {number} k @returns {RGB} */
const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

/** @param {unknown} c @returns {RGB | null} a map_color reading as 0..255, null when absent or malformed */
function rgbOf(c) {
    if (!c || typeof c !== "object") return null;
    const o = /** @type {Record<string, unknown>} */ (c);
    const ch = [o.red, o.green, o.blue];
    /** @param {unknown} v @returns {number} */
    const c255 = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) * 255 : NaN);
    const rgb = /** @type {RGB} */ ([c255(ch[0]), c255(ch[1]), c255(ch[2])]);
    return rgb.every((v) => !Number.isNaN(v)) ? rgb : null;
}

// ── Table rules ───────────────────────────────────────────────────────────────

/** Iron and copper bars: a solid hit, though block_colors_v1 files them under glass (§6). @param {string} typeId */
export const isBars = (typeId) => typeId.endsWith("_bars");

/** @type {string[] | undefined} */
let glassIds;
/**
 * The glass family a glass hit excludes on its re-cast: every glass-kind id of block_colors_v1 except bars (glass,
 * stained and tinted glass, panes, ice, slime, honey). Sorted, frozen.
 * @returns {string[]}
 */
export function glassFamily() {
    if (!glassIds) {
        glassIds = /** @type {string[]} */ (Object.freeze(blockIdsV1().filter((id) => blockColor(id)?.kind === "glass" && !isBars(id))));
    }
    return glassIds;
}

/**
 * Plants whose map colour is not PLANT but which still get the foliage flag (§6: plants get it, leaves count as
 * opaque foliage), decided by id. Reviewed list (2026-12-12); tests/unit/capture_plan.test.mjs checks that every
 * rule matches a block_colors_v1 id. Deliberately NOT foliage: kelp and seagrass (under water), corals (animals),
 * mossy stone, logs, stems and mangrove roots (wood), hay, pumpkins and melons, glow lichen (a light source anyway).
 * Rules match the id without "minecraft:".
 * @type {ReadonlyArray<{ readonly name: string, readonly ids?: ReadonlyArray<string>, readonly re?: RegExp }>}
 */
export const FOLIAGE_RULES = Object.freeze([
    { name: "leaves of every tree (cherry, pale oak and the poplars have their own map colours)", re: /^[a-z_]+_leaves(_flowered)?$/ },
    { name: "saplings (cherry, pale oak and bamboo have their own map colours)", re: /^[a-z_]+_sapling$/ },
    { name: "moss", ids: Object.freeze(["moss_block", "moss_carpet", "pale_moss_block", "pale_moss_carpet", "pale_hanging_moss"]) },
    { name: "Nether forest plants and the wart blocks",
        ids: Object.freeze(["crimson_fungus", "warped_fungus", "crimson_roots", "warped_roots", "nether_sprouts", "weeping_vines",
            "twisting_vines", "nether_wart", "nether_wart_block", "warped_wart_block"]) },
    { name: "mushrooms and huge mushroom caps",
        ids: Object.freeze(["brown_mushroom", "red_mushroom", "shelf_mushroom", "brown_mushroom_block", "red_mushroom_block"]) },
    { name: "dry plants and fallen leaves", ids: Object.freeze(["short_dry_grass", "tall_dry_grass", "deadbush", "leaf_litter"]) },
    { name: "flowers and shrubs in other colours", ids: Object.freeze(["open_eyeblossom", "closed_eyeblossom", "cactus_flower", "red_shrub"]) },
    { name: "End plants", ids: Object.freeze(["chorus_plant", "chorus_flower"]) },
]);

/** @type {Set<string> | undefined} */
let foliageSet;
/**
 * The foliage ids of block_colors_v1 (built once): the PLANT map colour (flowers, crops, most saplings and leaves,
 * vines, cactus), the foliage-tinted blocks, the grass block, and FOLIAGE_RULES.
 * @returns {Set<string>}
 */
function foliageIds() {
    if (!foliageSet) {
        /** @type {Set<string>} */
        const set = new Set();
        for (const id of blockIdsV1()) {
            const e = /** @type {BlockColor} */ (blockColor(id));
            const bare = id.slice(id.indexOf(":") + 1);
            if (e.albedo === ALBEDO_PLANT || e.biome === "foliage" || (e.biome === "grass" && e.albedo === ALBEDO_GRASS)
                || FOLIAGE_RULES.some((r) => (r.ids !== undefined && r.ids.includes(bare)) || (r.re !== undefined && r.re.test(bare)))) {
                set.add(id);
            }
        }
        foliageSet = set;
    }
    return foliageSet;
}

/**
 * Plants get the foliage flag and the organic heat (§6), decided by id (a map colour alone misses cherry, pale oak
 * and poplar leaves, moss and the Nether plants). Ids outside block_colors_v1 (custom blocks) are never foliage.
 * @param {string} typeId full id, e.g. "minecraft:cherry_leaves"
 */
export function isFoliage(typeId) {
    return foliageIds().has(typeId);
}

/**
 * The heat field of a block hit: 6 hot (lava, fire, magma, campfires), 5 a light source (any other hot block),
 * 1 cold (ice, snow), 3 organic (foliage), else 2 ambient (unknown ids too).
 * @param {string} typeId
 * @param {BlockColor | undefined} entry
 */
export function blockHeat(typeId, entry) {
    if (!entry) return HEAT_AMBIENT;
    if (HOT_IDS.has(typeId)) return HEAT_HOT;
    if (entry.hot) return HEAT_LIGHT;
    if (COLD_IDS.has(typeId)) return HEAT_COLD;
    if (isFoliage(typeId)) return HEAT_ORGANIC;
    return HEAT_AMBIENT;
}

// ── Entity colours ────────────────────────────────────────────────────────────

/**
 * 32-bit FNV-1a over the UTF-16 code units of a string (deterministic player clothes colours).
 * @param {string} s
 */
export function nameHash(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
}

/**
 * Chest armour material of a chest-slot item id ("minecraft:iron_chestplate" → "iron", "minecraft:elytra" →
 * "elytra"), or undefined for anything ALBEDO_ARMOR doesn't know.
 * @param {string | undefined} itemId
 * @returns {string | undefined}
 */
export function armorMaterial(itemId) {
    if (typeof itemId !== "string") return undefined;
    const bare = itemId.startsWith("minecraft:") ? itemId.slice(10) : itemId;
    const mat = bare.endsWith("_chestplate") ? bare.slice(0, -11) : bare;
    return Object.prototype.hasOwnProperty.call(ALBEDO_ARMOR, mat) ? mat : undefined;
}

/**
 * The albedo of an entity (§6): players by chest armour, else a name hash over the clothes colours; colourable mobs
 * (dye: true in entity_colors_v1) by their minecraft:color value; others from the table (custom ones grey).
 * @param {EntitySnap} e
 */
export function entityAlbedo(e) {
    if (e.typeId === PLAYER_TYPE) {
        const mat = armorMaterial(e.armor);
        if (mat !== undefined) return ALBEDO_ARMOR[mat];
        return ALBEDO_PLAYER_START + (nameHash(e.name ?? e.id ?? "") % ALBEDO_PLAYER_COUNT);
    }
    const col = entityColor(e.typeId) ?? DEFAULT_ENTITY_COLOR;
    if (col.dye && typeof e.color === "number" && Number.isInteger(e.color) && e.color >= 0 && e.color <= 15) return ALBEDO_DYE_START + e.color;
    return col.albedo;
}

/**
 * The heat field of an entity: its heat class (entity_colors_v1 HEAT_WORD), hot (6) while it burns.
 * @param {EntitySnap} e
 */
export function entityHeat(e) {
    if (e.onFire) return HEAT_HOT;
    return HEAT_WORD[(entityColor(e.typeId) ?? DEFAULT_ENTITY_COLOR).heat];
}

/** @param {EntitySnap} e @param {number} i @returns {EntityBox} */
function entityBox(e, i) {
    const c = e.center, x = e.extent;
    const player = e.typeId === PLAYER_TYPE;
    const col = entityColor(e.typeId) ?? DEFAULT_ENTITY_COLOR;
    const bare = e.typeId.includes(":") ? e.typeId.slice(e.typeId.indexOf(":") + 1) : e.typeId;
    return {
        min: { x: c.x - x.x, y: c.y - x.y, z: c.z - x.z },
        max: { x: c.x + x.x, y: c.y + x.y, z: c.z + x.z },
        center: { x: c.x, y: c.y, z: c.z },
        albedo: entityAlbedo(e),
        heat: entityHeat(e),
        flags: e.onFire ? FLAG_EMISSIVE : 0,
        key: player ? (e.name ?? e.id ?? `player#${i}`) : (e.localizationKey ?? `entity.${bare}.name`),
        player,
        mob: !player && col.heat !== "none",
        px: 0,
        first: -1,
        model: null,
        eyeInside: false,
        i0: 0,
        i1: -1,
    };
}

/**
 * Whether a box can show in the picture: its bounding sphere meets the cone around the view direction whose
 * half-angle reaches the picture's corners (conservative; a box around the origin is kept).
 * @param {EntityBox} b @param {Vec3} o @param {RayCamera} cam
 */
function inViewCone(b, o, cam) {
    const v = { x: b.center.x - o.x, y: b.center.y - o.y, z: b.center.z - o.z };
    const dist = Math.hypot(v.x, v.y, v.z);
    const r = Math.hypot(b.max.x - b.center.x, b.max.y - b.center.y, b.max.z - b.center.z);
    if (dist <= r) return true;
    const cos = (v.x * cam.f.x + v.y * cam.f.y + v.z * cam.f.z) / dist;
    const angle = Math.acos(Math.max(-1, Math.min(1, cos)));
    return angle <= Math.atan(Math.hypot(cam.th, cam.tv)) + Math.asin(Math.min(1, r / dist)) + 1e-9;
}

// ── v0.2 rules: thin plants ───────────────────────────────────────────────────

/**
 * Foliage of kind "plant" that is no thin sprite (plantPass leaves it opaque): bushy or solid shapes (azaleas, chorus,
 * cocoa pods, the big dripleaf's leaf, a bamboo stalk — hit by its own thin shape anyway, a shelf mushroom) and the flat
 * ones seen from above (lily pads, petals, wildflowers, leaf litter, a spore blossom under a ceiling). Ids without
 * "minecraft:"; tests/unit/capture_rules.test.mjs checks each against block_colors_v1.
 */
export const NOT_THIN = Object.freeze([
    "azalea", "flowering_azalea", "chorus_flower", "chorus_plant", "cocoa", "big_dripleaf", "bamboo", "shelf_mushroom",
    "waterlily", "pink_petals", "wildflowers", "leaf_litter", "spore_blossom",
]);

/**
 * The share of its cell a thin plant covers (plantPass): 0.3 short grass, fern, short dry grass and dead bush; 0.4 tall
 * grass, large fern, tall dry grass; 0.55 every other thin foliage plant (flowers, saplings, crops, vines …). 1 (opaque)
 * for every block that isn't of kind "plant" or isn't foliage (rails, kelp, seagrass, unknown ids …) or is NOT_THIN.
 * @param {string} typeId
 * @param {BlockColor | undefined} entry
 */
export function plantCover(typeId, entry) {
    if (!entry || entry.kind !== "plant" || !isFoliage(typeId)) return 1;
    const bare = typeId.slice(typeId.indexOf(":") + 1);
    if (NOT_THIN.includes(bare)) return 1;
    if (bare === "short_grass" || bare === "fern" || bare === "short_dry_grass" || bare === "deadbush") return 0.3;
    if (bare === "tall_grass" || bare === "large_fern" || bare === "tall_dry_grass") return 0.4;
    return 0.55;
}

/** One murmur3 block mix of a 32-bit integer into the hash. @param {number} h @param {number} k */
function mix32(h, k) {
    k = Math.imul(k | 0, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, 0x1b873593);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    return (Math.imul(h, 5) + 0xe6546b64) | 0;
}

/**
 * A deterministic [0, 1) per plant cell and texel column (u, v: see plantOpen): murmur3's mixing of the five integers
 * and its finaliser.
 * @param {number} x @param {number} y @param {number} z @param {number} u @param {number} v
 */
export function plantHash(x, y, z, u, v) {
    let hh = mix32(mix32(mix32(mix32(mix32(0x9747b28c, x), y), z), u), v);
    hh ^= hh >>> 16;
    hh = Math.imul(hh, 0x85ebca6b);
    hh ^= hh >>> 13;
    hh = Math.imul(hh, 0xc2b2ae35);
    hh ^= hh >>> 16;
    return (hh >>> 0) / 4294967296;
}

/**
 * Whether a ray passes a thin plant it struck at distance t on `face` in cell `loc`: the hit's texel column is empty
 * (plantHash ≥ cover). The column is the hit point's 1/16-block position ALONG the face — x on a north or south face,
 * z on an east or west one (v 16 / 17 tells them apart) — never the coordinate across it (the face's own plane, often a
 * texel boundary: rounding would flip it), so a face seen head-on is vertical stripes. The top and the bottom take the
 * columns of the side faces that look at the camera (x when it heads more along z, `alongZ`, else z): a blade runs on
 * from the side over the top, away from the camera — a hash of both coordinates there was a dotted lattice.
 * @param {Vec3} o @param {Vec3} d @param {number} t @param {Vec3} loc @param {string} face @param {number} cover
 * @param {boolean} alongZ
 */
function plantOpen(o, d, t, loc, face, cover, alongZ) {
    const byX = face === "North" || face === "South" || (alongZ && face !== "East" && face !== "West");
    return byX ? plantHash(loc.x, loc.y, loc.z, Math.floor((o.x + d.x * t - loc.x) * 16), 16) >= cover
        : plantHash(loc.x, loc.y, loc.z, Math.floor((o.z + d.z * t - loc.z) * 16), 17) >= cover;
}

// ── The job ───────────────────────────────────────────────────────────────────

/** @param {unknown} v @param {string} name */
function finite(v, name) {
    if (typeof v !== "number" || !Number.isFinite(v)) throw new RangeError(`capture: ${name} = ${String(v)}: expected a finite number`);
    return v;
}

/** @param {unknown} v @param {string} name */
function finiteVec(v, name) {
    const o = /** @type {Partial<Vec3> | undefined} */ (v);
    if (!o || typeof o !== "object") throw new RangeError(`capture: ${name} is not a vector`);
    return { x: finite(o.x, name + ".x"), y: finite(o.y, name + ".y"), z: finite(o.z, name + ".z") };
}

/** O1 probes the square of columns around the origin only up to this many columns a side (maxReach 96: 13). */
const ALL_LOADED_MAX_SIDE = 17;
/** O2: numeric keys for cells within this many blocks of the origin cell (else strings), for columns 2048 chunks. */
const CELL_SPAN = 512;
const COL_SPAN = 2048;

/** Whether a camera's basis is orthonormal (O5's projection inverts rayDir only then). @param {RayCamera} cam */
function orthonormal(cam) {
    const { f, r, u } = cam;
    const tol = 1e-9;
    const d = (/** @type {Vec3} */ a, /** @type {Vec3} */ b) => a.x * b.x + a.y * b.y + a.z * b.z;
    return Math.abs(d(f, f) - 1) < tol && Math.abs(d(r, r) - 1) < tol && Math.abs(d(u, u) - 1) < tol &&
        Math.abs(d(f, r)) < tol && Math.abs(d(f, u)) < tol && Math.abs(d(r, u)) < tol;
}

/**
 * O5: the pixel rectangle [i0, i1, j0, j1] (inclusive, clamped, 1 px margin) a box's projection can cover: its 8 corners
 * projected (the inverse of rayDir); the whole picture when a corner lies on or behind the camera plane; empty (i0 > i1 or
 * j0 > j1) when it is off the picture.
 * @param {{ min: Vec3, max: Vec3 }} b @param {Vec3} o @param {RayCamera} cam @param {number} w @param {number} h
 * @returns {[number, number, number, number]}
 */
function boxRect(b, o, cam, w, h) {
    let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
    const xs = [b.min.x, b.max.x], ys = [b.min.y, b.max.y], zs = [b.min.z, b.max.z];
    for (let a = 0; a < 2; a++) {
        for (let c = 0; c < 2; c++) {
            for (let e = 0; e < 2; e++) {
                const vx = xs[a] - o.x, vy = ys[c] - o.y, vz = zs[e] - o.z;
                const zc = vx * cam.f.x + vy * cam.f.y + vz * cam.f.z;
                if (!(zc > 1e-6)) return [0, w - 1, 0, h - 1];
                const xc = vx * cam.r.x + vy * cam.r.y + vz * cam.r.z, yc = vx * cam.u.x + vy * cam.u.y + vz * cam.u.z;
                const pi = ((xc / (zc * cam.th) + 1) / 2) * w - 0.5, pj = ((1 - yc / (zc * cam.tv)) / 2) * h - 0.5;
                if (pi < i0) i0 = pi;
                if (pi > i1) i1 = pi;
                if (pj < j0) j0 = pj;
                if (pj > j1) j1 = pj;
            }
        }
    }
    return [Math.max(0, Math.floor(i0) - 1), Math.min(w - 1, Math.ceil(i1) + 1), Math.max(0, Math.floor(j0) - 1), Math.min(h - 1, Math.ceil(j1) + 1)];
}

/**
 * Whether a placed model can show in the picture: inViewCone's test with the bounding sphere of its world AABB.
 * @param {{ min: Vec3, max: Vec3 }} m @param {Vec3} o @param {RayCamera} cam
 */
function modelInViewCone(m, o, cam) {
    const c = { x: (m.min.x + m.max.x) / 2, y: (m.min.y + m.max.y) / 2, z: (m.min.z + m.max.z) / 2 };
    const r = Math.hypot(m.max.x - c.x, m.max.y - c.y, m.max.z - c.z);
    const v = { x: c.x - o.x, y: c.y - o.y, z: c.z - o.z };
    const dist = Math.hypot(v.x, v.y, v.z);
    if (dist <= r) return true;
    const cos = (v.x * cam.f.x + v.y * cam.f.y + v.z * cam.f.z) / dist;
    const angle = Math.acos(Math.max(-1, Math.min(1, cos)));
    return angle <= Math.atan(Math.hypot(cam.th, cam.tv)) + Math.asin(Math.min(1, r / dist)) + 1e-9;
}

/**
 * How many picture rows an entity's box is tall, seen at its centre's depth along the view axis (mobModels: below
 * MODEL_MIN_ROWS it stays one box). Infinity for a centre on or behind the camera plane (it is close: the model).
 * @param {EntitySnap} e @param {Vec3} o @param {RayCamera} cam
 */
function rowsTall(e, o, cam) {
    const c = e.center;
    const zc = (c.x - o.x) * cam.f.x + (c.y - o.y) * cam.f.y + (c.z - o.z) * cam.f.z;
    return zc > 0 ? (e.extent.y * cam.h) / (zc * cam.tv) : Infinity;
}

/**
 * A capture job for one photo: validates the snapshot, prepares the ray camera, the per-job chunk cache (and O1: every
 * column within maxReach loaded?), the light and tint caches, the entity boxes (models placed with mobModels; those
 * outside the view cone dropped) and their screen rectangles (O5), and the adaptive pixel order. Nothing is cast yet.
 * Throws RangeError on a bad size, FOV or origin.
 * @param {CaptureParams} params
 * @param {CaptureWorld} world
 * @returns {CaptureJob}
 */
export function createCapture(params, world) {
    const { w, h } = params;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w * h > 1 << 16) {
        throw new RangeError(`capture: size ${String(w)}×${String(h)}: expected positive integers`);
    }
    const vfov = finite(params.vfov, "vfov");
    if (!(vfov > 0 && vfov < 180)) throw new RangeError(`capture: vfov ${vfov}: expected 0 < vfov < 180`);
    const aspect = params.aspect === undefined ? w / h : finite(params.aspect, "aspect");
    if (!(aspect > 0)) throw new RangeError(`capture: aspect ${aspect}: expected > 0`);
    const origin = finiteVec(params.origin, "origin");
    const maxReach = params.maxReach === undefined ? REACH_MAX : finite(params.maxReach, "maxReach");
    const basis = params.basis ?? basisFromRotation(finite(params.yaw ?? 0, "yaw"), finite(params.pitch ?? 0, "pitch"));
    const cam = rayCamera(basis, w, h, vfov, aspect);
    const hr = params.heightRange;
    let probeY = Math.floor(origin.y);
    if (hr) probeY = Math.max(hr.min, Math.min(hr.max - 1, probeY));
    // the chunk probe, cached per column (O2: numeric keys near the origin)
    const ocx = chunkOf(origin.x), ocz = chunkOf(origin.z);
    /** @type {Map<number | string, boolean>} */
    const columns = new Map();
    /** @param {number} cx @param {number} cz */
    const isLoaded = (cx, cz) => {
        const dx = cx - ocx + COL_SPAN, dz = cz - ocz + COL_SPAN;
        const key = dx >= 0 && dx < 2 * COL_SPAN && dz >= 0 && dz < 2 * COL_SPAN ? dx * 2 * COL_SPAN + dz : cx + "," + cz;
        let v = columns.get(key);
        if (v === undefined) {
            try {
                v = world.isChunkLoaded({ x: cx * CHUNK_SIZE + 8, y: probeY, z: cz * CHUNK_SIZE + 8 }) === true;
            } catch {
                v = false;
            }
            columns.set(key, v);
        }
        return v;
    };
    // O1: every column of the square around the origin loaded → reach() returns maxReach for every ray
    const cx0 = chunkOf(origin.x - maxReach), cx1 = chunkOf(origin.x + maxReach);
    const cz0 = chunkOf(origin.z - maxReach), cz1 = chunkOf(origin.z + maxReach);
    let allLoaded = maxReach > 0 && cx1 - cx0 < ALL_LOADED_MAX_SIDE && cz1 - cz0 < ALL_LOADED_MAX_SIDE;
    for (let cx = cx0; allLoaded && cx <= cx1; cx++) {
        for (let cz = cz0; cz <= cz1; cz++) {
            if (!isLoaded(cx, cz)) {
                allLoaded = false;
                break;
            }
        }
    }
    // the entity boxes (v0.1: the AABB; mobModels: the placed model) in view, with their screen rectangles (O5)
    const models = params.mobModels === true;
    /** @type {EntityBox[]} */
    const boxes = [];
    const ents = params.entities ?? [];
    for (let e = 0; e < ents.length; e++) {
        const b = entityBox(ents[e], e);
        if (models) {
            const parts = modelOf(ents[e].typeId);
            const m = parts && rowsTall(ents[e], origin, cam) >= MODEL_MIN_ROWS ? placeModel(parts, ents[e], b.albedo) : null;
            if (m) {
                b.model = m;
                b.min = m.min;
                b.max = m.max;
                b.eyeInside = origin.x >= m.min.x && origin.x <= m.max.x && origin.y >= m.min.y && origin.y <= m.max.y &&
                    origin.z >= m.min.z && origin.z <= m.max.z;
            }
        }
        if (b.model ? modelInViewCone(b, origin, cam) : inViewCone(b, origin, cam)) boxes.push(b);
    }
    const ortho = orthonormal(cam);
    /** @type {number[][]} */
    const boxRows = [];
    for (let j = 0; j < h; j++) boxRows.push([]);
    for (let b = 0; b < boxes.length; b++) {
        const r = ortho ? boxRect(boxes[b], origin, cam, w, h) : /** @type {[number, number, number, number]} */ ([0, w - 1, 0, h - 1]);
        boxes[b].i0 = r[0];
        boxes[b].i1 = r[1];
        for (let j = r[2]; j <= r[3]; j++) boxRows[j].push(b);
    }
    // adaptive: the half-resolution grid first, then every other pixel (row-major both)
    let order = null, src = null;
    if (params.adaptive === true) {
        order = new Int32Array(w * h);
        let q = 0;
        for (let j = 0; j < h; j += 2) for (let i = 0; i < w; i += 2) order[q++] = j * w + i;
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if ((i | j) & 1) order[q++] = j * w + i;
        src = new Int32Array(w * h);
    }
    /** @type {CaptureStats} */
    const stats = {
        pixels: 0, casts: 0, hops: 0, throws: 0, hopLimit: 0, sky: 0, haze: 0, blocks: 0, entities: 0,
        lightReads: 0, lightHits: 0, lightErrors: 0, reachMin: Infinity, reachMax: 0, unknown: [],
    };
    if (order) stats.copied = 0;
    return {
        w, h, total: w * h, next: 0,
        origin, cam, maxReach, topY: hr ? hr.max : undefined, uw: Boolean(params.uw),
        waterRgb: rgbOf(params.waterTint) ?? albedoRgb(blockColor("minecraft:water")?.albedo ?? 12),
        world, isLoaded, allLoaded, boxes, boxRows,
        words: new Uint32Array(w * h),
        ox: Math.floor(origin.x), oy: Math.floor(origin.y), oz: Math.floor(origin.z),
        light: new Map(), tints: new Map(), typeInfo: new Map(), blocks: new Map(), counts: [], unknownSeen: new Set(),
        stats, states: new Map(),
        optsPlain: { maxDistance: 0, includeLiquidBlocks: true, includePassableBlocks: true },
        optsEx: { maxDistance: 0, includeLiquidBlocks: true, includePassableBlocks: true, excludeTypes: NO_TYPES },
        plantPass: params.plantPass === true, alongZ: Math.abs(cam.f.z) >= Math.abs(cam.f.x), order, src,
        ownBlocks: params.ownBlocks === true, biomeTints: params.biomeTints === true,
    };
}

/**
 * The getBlockFromRay maxDistance that walks exactly the cells a ray enters within `t` blocks of `from`: the engine
 * counts maxDistance in cell steps (one per cell boundary crossed, inclusive; see the header), so it is the Manhattan
 * distance between the start cell and the cell holding the point t out along d (a unit vector). Every cell entered at a
 * Euclidean distance ≤ t is walked, none beyond the cell of that point.
 * @param {Vec3} from @param {Vec3} d unit direction @param {number} t
 */
export function castSteps(from, d, t) {
    return Math.abs(Math.floor(from.x + d.x * t) - Math.floor(from.x)) +
        Math.abs(Math.floor(from.y + d.y * t) - Math.floor(from.y)) +
        Math.abs(Math.floor(from.z + d.z * t) - Math.floor(from.z));
}

/** True when every pixel is done. @param {CaptureJob} job */
export const captureDone = (job) => job.next >= job.total;

/** Share of pixels done, 0 … 1 (exactly 1 when done). @param {CaptureJob} job */
export const captureProgress = (job) => (job.total ? job.next / job.total : 1);

/**
 * Advances up to `budget` pixels — row-major from the top-left, or in the adaptive order (the grid first) — tracing
 * each (its hops always finish in the same call) or, adaptive, copying it; returns the getBlockFromRay calls made.
 * Default 1 pixel (core/queue.js runSlice's unit of work); Infinity runs to the end; a budget below 1 or a finished job
 * does nothing (0). A throw from the adapter outside getBlockFromRay propagates with the job still at the failing pixel.
 * @param {CaptureJob} job
 * @param {number} [budget]
 * @returns {number}
 */
export function stepCapture(job, budget = 1) {
    const left = job.total - job.next;
    const n = budget === Infinity ? left : Math.min(left, Math.floor(budget));
    if (!(n >= 1)) return 0;
    let casts = 0;
    const end = job.next + n;
    const order = job.order;
    while (job.next < end) {
        if (order) {
            const k = order[job.next];
            if (!copyPixel(job, k)) casts += tracePixel(job, k);
        } else casts += tracePixel(job, job.next);
        job.next++;
    }
    return casts;
}

/**
 * The words and the header counters (meant for a finished job; a partial job reports what it has so far).
 * top: the TOP_BLOCKS most frequent block localizationKeys [[key, px]]; mobs: [[key, individuals]] for living
 * non-player entities with ≥ 1 px; who: [[name, px]] for players with ≥ PLAYER_MIN_PX px. Ordered by count, ties
 * by the first pixel row-major.
 * @param {CaptureJob} job
 * @returns {CaptureResult}
 */
export function captureResult(job) {
    /** @type {Map<string, { px: number, first: number }>} */
    const byKey = new Map();
    for (const b of job.blocks.values()) {
        const e = byKey.get(b.key);
        if (e) { e.px += b.px; e.first = Math.min(e.first, b.first); } else byKey.set(b.key, { px: b.px, first: b.first });
    }
    const top = [...byKey].sort((a, b) => b[1].px - a[1].px || a[1].first - b[1].first)
        .slice(0, TOP_BLOCKS).map(([k, v]) => /** @type {[string, number]} */ ([k, v.px]));
    /** @type {Map<string, { n: number, first: number }>} */
    const mobsByKey = new Map();
    /** @type {{ key: string, px: number, first: number }[]} */
    const players = [];
    for (const b of job.boxes) {
        if (b.px < 1) continue;
        if (b.player) {
            if (b.px >= PLAYER_MIN_PX) players.push({ key: b.key, px: b.px, first: b.first });
        } else if (b.mob) {
            const e = mobsByKey.get(b.key);
            if (e) { e.n++; e.first = Math.min(e.first, b.first); } else mobsByKey.set(b.key, { n: 1, first: b.first });
        }
    }
    const mobs = [...mobsByKey].sort((a, b) => b[1].n - a[1].n || a[1].first - b[1].first)
        .map(([k, v]) => /** @type {[string, number]} */ ([k, v.n]));
    const who = players.sort((a, b) => b.px - a.px || a.first - b.first).map((p) => /** @type {[string, number]} */ ([p.key, p.px]));
    return { words: job.words, top, mobs, who, stats: { ...job.stats, unknown: [...job.stats.unknown] } };
}

/**
 * One-shot capture (tests, tools): create + every pixel + the result.
 * @param {CaptureParams} params
 * @param {CaptureWorld} world
 * @returns {CaptureResult}
 */
export function runCapture(params, world) {
    const job = createCapture(params, world);
    stepCapture(job, Infinity);
    return captureResult(job);
}

// ── Per pixel ─────────────────────────────────────────────────────────────────

/** @param {unknown} v a light reading → an integer 0..15 */
function level(v) {
    return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(15, Math.round(v))) : 0;
}

/**
 * Packed light (L << 4 | S) for the cell (x, y, z): read only where its chunk is loaded, else the fallback cell
 * (fx, fy, fz), else what the engine returns there anyway (15/15, F21); cached per cell (O2: numeric keys near the
 * origin).
 * @param {CaptureJob} job @param {number} x @param {number} y @param {number} z @param {number} fx @param {number} fy
 * @param {number} fz
 */
function lightAt(job, x, y, z, fx, fy, fz) {
    if (!job.isLoaded(chunkOf(x), chunkOf(z))) {
        if (!job.isLoaded(chunkOf(fx), chunkOf(fz))) return DEFAULT_LIGHT;
        x = fx; y = fy; z = fz;
    }
    const dx = x - job.ox + CELL_SPAN, dy = y - job.oy + CELL_SPAN, dz = z - job.oz + CELL_SPAN;
    const span = 2 * CELL_SPAN;
    const key = dx >= 0 && dx < span && dy >= 0 && dy < span && dz >= 0 && dz < span ? (dx * span + dy) * span + dz : x + "," + y + "," + z;
    const got = job.light.get(key);
    if (got !== undefined) {
        job.stats.lightHits++;
        return got;
    }
    let v;
    const c = { x, y, z };
    try {
        v = (level(job.world.getLightLevel(c)) << 4) | level(job.world.getSkyLightLevel(c));
    } catch {
        job.stats.lightErrors++;
        v = 0;
    }
    job.stats.lightReads++;
    job.light.set(key, v);
    return v;
}

/**
 * The map_color entry of a hit cell for its block type, read once (O2: numeric cell keys near the origin; a second type
 * in a cell — the block changed during the capture — and far cells get "typeId|x,y,z").
 * @param {CaptureJob} job @param {RayHit} hit @param {string} typeId @param {Vec3} l
 * @returns {TintEntry}
 */
function tintEntry(job, hit, typeId, l) {
    const dx = l.x - job.ox + CELL_SPAN, dy = l.y - job.oy + CELL_SPAN, dz = l.z - job.oz + CELL_SPAN;
    const span = 2 * CELL_SPAN;
    if (dx >= 0 && dx < span && dy >= 0 && dy < span && dz >= 0 && dz < span) {
        const key = (dx * span + dy) * span + dz;
        const e = job.tints.get(key);
        if (e === undefined) {
            const fresh = newTint(job, hit, typeId);
            job.tints.set(key, fresh);
            return fresh;
        }
        if (e.typeId === typeId) return e;
    }
    const key = typeId + "|" + l.x + "," + l.y + "," + l.z;
    let e = job.tints.get(key);
    if (e === undefined) {
        e = newTint(job, hit, typeId);
        job.tints.set(key, e);
    }
    return e;
}

/** @param {CaptureJob} job @param {RayHit} hit @param {string} typeId @returns {TintEntry} */
function newTint(job, hit, typeId) {
    let v;
    try {
        v = job.world.mapColor ? rgbOf(job.world.mapColor(hit)) : null;
    } catch {
        v = null;
    }
    return { typeId, rgb: v, tint: -1, gen: -1, deep: -1 };
}

/**
 * biomeTints: the grass tint under a GROUND_TINTED plant at `loc`: down through the plant itself (the lower half of a
 * double plant, the cane below), the map_color tintedColor of the first other block when it is a grass-tinted one of the
 * table (grass, short grass, fern); else PLAINS_GRASS_TINT. A read that throws or an adapter without tintAt: the default.
 * @param {CaptureJob} job @param {Vec3} loc @param {string} typeId
 * @returns {RGB}
 */
function groundTint(job, loc, typeId) {
    const at = job.world.tintAt;
    if (at) {
        for (let dy = 1; dy <= 3; dy++) {
            let r;
            try {
                r = at({ x: loc.x, y: loc.y - dy, z: loc.z });
            } catch {
                break;
            }
            if (!r || typeof r.typeId !== "string") break;
            if (r.typeId === typeId) continue;
            const e = blockColor(r.typeId);
            const rgb = e && e.biome === "grass" && isFoliage(r.typeId) ? rgbOf(r.tinted) : null;
            if (rgb) return rgb;
            break;
        }
    }
    return [PLAINS_GRASS_TINT[0], PLAINS_GRASS_TINT[1], PLAINS_GRASS_TINT[2]];
}

/** The tint-ramp entry nearest a colour. @param {RGB | ReadonlyArray<number>} rgb */
const nearestTint = (rgb) => nearestAlbedo(rgb[0], rgb[1], rgb[2], ALBEDO_TINT_START, TINT_RAMP_END);

/** O4: everything the hit rules read from a block type, once per type. @param {CaptureJob} job @param {string} typeId */
function typeInfoOf(job, typeId) {
    let ti = job.typeInfo.get(typeId);
    if (ti === undefined) {
        // the frozen table first (vanilla ids); the add-on's own blocks beside it, only with the rule on
        const vanilla = blockColor(typeId);
        const own = !vanilla && job.ownBlocks && Object.prototype.hasOwnProperty.call(OWN_BLOCK_COLORS, typeId) ? OWN_BLOCK_COLORS[typeId] : undefined;
        const entry = vanilla ?? own;
        const kind = entry ? entry.kind : "solid";
        const bare = bareId(typeId), rule = job.biomeTints && vanilla !== undefined;
        const biomeTinted = entry ? entry.biome === "grass" || entry.biome === "foliage" || (rule && TINTED_LEAVES.includes(bare)) : false;
        ti = {
            entry,
            glassLayer: kind === "glass" && !isBars(typeId),
            invisible: kind === "invisible",
            water: kind === "liquid" && !(/** @type {BlockColor} */ (entry).hot),
            rgb: entry ? albedoRgb(entry.albedo) : null,
            tint: entry ? entry.tint === true : false,
            biomeTinted,
            flags: entry ? (isFoliage(typeId) ? FLAG_FOLIAGE : 0) | (entry.kind === "emissive" || (entry.kind === "liquid" && entry.hot) ? FLAG_EMISSIVE : 0) : 0,
            heat: blockHeat(typeId, entry),
            cover: plantCover(typeId, entry),
            stateName: own && own.state !== undefined && own.byState ? own.state : null,
            byState: own && own.state !== undefined && own.byState ? own.byState : null,
            groundTinted: rule && GROUND_TINTED.includes(bare),
            sprite: rule && GRASS_SPRITES.includes(bare),
            tintedLeaf: rule && biomeTinted && bare.endsWith("_leaves"),
        };
        job.typeInfo.set(typeId, ti);
    }
    return ti;
}

/**
 * The albedo of an own block whose colour follows one of its states (the Photo Frame's filmcam:pic): the state read
 * once per cell through the adapter's blockState; a value outside the list, a read that throws or an adapter without
 * blockState gives the entry's own albedo.
 * @param {CaptureJob} job @param {RayHit} hit @param {Vec3} l @param {TypeInfo} ti
 */
function stateAlbedo(job, hit, l, ti) {
    const key = l.x + "," + l.y + "," + l.z;
    let a = job.states.get(key);
    if (a === undefined) {
        let v;
        try {
            v = job.world.blockState ? job.world.blockState(hit, /** @type {string} */ (ti.stateName)) : undefined;
        } catch {
            v = undefined;
        }
        const list = /** @type {ReadonlyArray<number>} */ (ti.byState);
        a = typeof v === "number" && Number.isInteger(v) && v >= 0 && v < list.length ? list[v] : /** @type {BlockColor} */ (ti.entry).albedo;
        job.states.set(key, a);
    }
    return a;
}

/**
 * Counts a block pixel for the header's top list (by type; the localizationKey read once per type) → its entry.
 * @param {CaptureJob} job @param {string} typeId @param {RayHit} hit @param {number} k
 * @returns {BlockCount}
 */
function countBlock(job, typeId, hit, k) {
    let b = job.blocks.get(typeId);
    if (b) {
        b.px++;
        if (k < b.first) b.first = k;
        return b;
    }
    let key;
    try {
        key = job.world.blockName ? job.world.blockName(hit) : undefined;
    } catch {
        key = undefined;
    }
    b = { key: typeof key === "string" && key ? key : typeId, px: 1, first: k, sid: job.counts.length };
    job.counts.push(b);
    job.blocks.set(typeId, b);
    return b;
}

/**
 * @typedef {{ t: number, rgb: RGB, tint: boolean }} GlassLayer
 * @typedef {{ t: number, end: number, rgb: RGB, hit: RayHit, typeId: string, loc: Vec3, face: string, te: TintEntry }} WaterLayer
 */

/**
 * The colour, albedo and flags of something at distance t behind the layers met before it.
 * @param {CaptureJob} job @param {number} albedo @param {number} t
 * @param {GlassLayer | null} glass @param {WaterLayer | null} water
 * @param {boolean} [deep] the water itself (no bottom): the albedo is already in the water ramp
 * @param {boolean} [texture] biomeTints: the albedo is a biome tint (a foliage word of the tint ramp) — mixed with water,
 *   the tint takes core/develop.js TINT_TEXTURE first (the game's texture × tint under the water), since develop leaves
 *   a word seen through water as the capture mixed it
 * @returns {{ albedo: number, flags: number }}
 */
function throughLayers(job, albedo, t, glass, water, deep = false, texture = false) {
    const g = glass && glass.t < t ? glass : null;
    /** @type {{ at: number, dw: number, rgb: RGB } | null} */
    const wl = deep ? null : water && water.t < t ? { at: water.t, dw: t - water.t, rgb: water.rgb } : job.uw ? { at: 0, dw: t, rgb: job.waterRgb } : null;
    let flags = (g ? FLAG_GLASS : 0) | (wl || deep ? FLAG_WATER : 0);
    const tinted = g !== null && g.tint;
    if (!wl && !tinted) return { albedo, flags };
    let c = albedoRgb(albedo);
    if (texture && wl) c = [c[0] * TINT_TEXTURE, c[1] * TINT_TEXTURE, c[2] * TINT_TEXTURE];
    const glassFirst = tinted && wl !== null && /** @type {GlassLayer} */ (g).t > wl.at; // the glass lies under the water
    if (tinted && glassFirst) c = glassTint(c, /** @type {GlassLayer} */ (g).rgb);
    if (wl) c = mix(c, wl.rgb, waterMix(wl.dw));
    if (tinted && !glassFirst) c = glassTint(c, /** @type {GlassLayer} */ (g).rgb);
    return { albedo: nearestGeneral(c), flags };
}

/** faceFromDirection without the lookup helper (O6); an unknown name throws like it. @param {string} f */
function faceCode(f) {
    switch (f) {
        case "Up": return 0;
        case "North": case "South": return 1;
        case "East": case "West": return 2;
        case "Down": return 3;
        default: return faceFromDirection(f);
    }
}

/**
 * A block or entity word packed inline (O6: packPixel's layout, core/pixel.js; every field is in range by construction).
 * @param {number} kind @param {number} albedo @param {number} lv packed light L << 4 | S @param {number} heat
 * @param {number} face @param {number} depth @param {number} flags
 */
const packWord = (kind, albedo, lv, heat, face, depth, flags) =>
    ((kind << 30) | (albedo << 22) | ((lv >> 4) << 18) | ((lv & 15) << 14) | (heat << 11) | (face << 9) | (depth << 4) | flags) >>> 0;

/**
 * Adaptive: copies pixel k (not on the grid, outside every entity rectangle) from its grid neighbours when there are at
 * least two and they agree on the word and on what they were counted for; counts it like them. false = trace it.
 * @param {CaptureJob} job @param {number} k
 */
function copyPixel(job, k) {
    const w = job.w, i = k % w, j = (k - i) / w;
    if (((i | j) & 1) === 0) return false; // a grid pixel
    const row = job.boxRows[j];
    for (let q = 0; q < row.length; q++) {
        const box = job.boxes[row[q]];
        if (i >= box.i0 && i <= box.i1) return false; // an entity may show here: trace it
    }
    const words = job.words, src = /** @type {Int32Array} */ (job.src);
    const ia = i & 1 ? i - 1 : i, ib = i & 1 ? i + 1 : i, ja = j & 1 ? j - 1 : j, jb = j & 1 ? j + 1 : j;
    let n = 0, v = 0, s = 0;
    for (let jj = ja; jj <= jb; jj += 2) {
        if (jj >= job.h) continue;
        for (let ii = ia; ii <= ib; ii += 2) {
            if (ii >= w) continue;
            const q = jj * w + ii;
            if (n === 0) {
                v = words[q];
                s = src[q];
            } else if (words[q] !== v || src[q] !== s) return false;
            n++;
        }
    }
    if (n < 2) return false;
    words[k] = v;
    src[k] = s;
    // counted like its neighbours; their `first` pixel stays: the neighbour up and / or left of k comes before it
    const st = job.stats;
    if (s > 0) {
        job.counts[s - 1].px++;
        st.blocks++;
    } else if (s < 0) {
        job.boxes[-s - 1].px++; // (never met: a pixel beside an entity pixel lies in that entity's rectangle)
        st.entities++;
    } else if (v === SKY_WORD) st.sky++;
    else st.haze++;
    st.pixels++;
    st.copied = (st.copied ?? 0) + 1;
    return true;
}

/**
 * Traces pixel k (row-major index) into job.words[k] and the counters. Returns the getBlockFromRay calls made.
 * @param {CaptureJob} job @param {number} k
 */
function tracePixel(job, k) {
    const i = k % job.w, j = (k - i) / job.w;
    const st = job.stats, o = job.origin, world = job.world;
    const d = rayDir(job.cam, i, j);
    const reachD = job.allLoaded ? job.maxReach : reach(o, d, job.isLoaded, job.maxReach);
    if (reachD < st.reachMin) st.reachMin = reachD;
    if (reachD > st.reachMax) st.reachMax = reachD;

    let from = o, at = 0, liquids = true, casts = 0, glassOut = false;
    let exclude = NO_TYPES; // never mutated: a re-cast builds a new list (the shared glass family when it is alone)
    /** @type {GlassLayer | null} */
    let glass = null;
    /** @type {WaterLayer | null} */
    let water = null;
    // the final hit, its reads kept apart (O3, O6: no object per pixel)
    /** @type {RayHit | null} */
    let hitF = null;
    let typeF = "", locF = o, faceF = "Up", tF = 0;
    /** @type {TypeInfo | null} */
    let infoF = null;
    let missed = false; // a clean miss (undefined): may be sky; anything else unresolved is haze

    for (;;) {
        if (casts >= MAX_HOPS) { st.hopLimit++; break; }
        const rest = Math.min(reachD, water ? water.end : Infinity) - at;
        const maxD = rest > 0 ? castSteps(from, d, rest) : 0;
        if (maxD < 1) break;
        /** @type {CastOptions} */
        let opts;
        if (exclude.length) {
            opts = job.optsEx;
            opts.excludeTypes = exclude;
        } else opts = job.optsPlain;
        opts.maxDistance = maxD;
        opts.includeLiquidBlocks = liquids;
        casts++;
        /** @type {RayHit | undefined} */
        let hit;
        /** @type {Vec3} */
        let loc = o;
        let typeId = "";
        try {
            hit = world.getBlockFromRay(from, d, opts);
            if (hit) {
                // a hit in a chunk that is loaded but not ticking comes back with a block whose getters throw
                // (LocationInUnloadedChunkError, BDS 1.26.66.1): the same unknown country as a cast that throws. Read
                // once here (O3); the chunk can't start ticking mid-call
                const blk = hit.block;
                loc = blk.location;
                typeId = blk.typeId;
            }
        } catch {
            st.throws++;
            break;
        }
        if (!hit) { missed = true; break; }
        const face = hit.face;
        // the ray origin's own cell returned at its exit face (an eye inside leaves, F23): go on from the exit point. The
        // hit face tells it — faceLocation can't (F49) — and a partial shape hit from inside is struck on a face it enters
        if (loc.x === Math.floor(from.x) && loc.y === Math.floor(from.y) && loc.z === Math.floor(from.z)) {
            const ex = rayExitCell(from, d, loc);
            const tf = faceExitT(from, d, loc, face);
            if (ex && tf !== null && Math.abs(tf - ex.t) <= EXIT_TOL) {
                const step = ex.t + EXIT_STEP;
                from = along(from, d, step);
                at += step;
                continue;
            }
        }
        // the distance from the ray and the hit cell, never from the cast's own start backwards (F49)
        const t = hitDistance(o, d, loc, face, hit.faceLocation, at);
        const ti = typeInfoOf(job, typeId);
        if (ti.glassLayer) {
            if (!glass) glass = { t, rgb: /** @type {RGB} */ (ti.rgb), tint: ti.tint };
            if (!glassOut) {
                glassOut = true;
                exclude = exclude.length ? exclude.concat(glassFamily()) : glassFamily();
            }
            continue; // from the same origin
        }
        if (ti.invisible || (job.plantPass && ti.cover < 1 && casts < MAX_HOPS &&
            (t < PLANT_NEAR || plantOpen(o, d, t, loc, face, ti.cover, job.alongZ)))) {
            if (!exclude.includes(typeId)) exclude = exclude.concat([typeId]);
            continue; // from the same origin
        }
        if (ti.water && liquids) {
            // water: only air → water is ever hit (F23); look for the bottom without liquids, ≤ WATER_DEPTH below
            at = t + EXIT_STEP;
            from = along(o, d, at);
            const te = tintEntry(job, hit, typeId, loc);
            water = { t, end: at + WATER_DEPTH, rgb: te.rgb ?? /** @type {RGB} */ (ti.rgb), hit, typeId, loc, face, te };
            liquids = false;
            continue;
        }
        hitF = hit; typeF = typeId; locF = loc; faceF = face; infoF = ti; tF = t;
        break;
    }
    st.casts += casts;
    if (casts > 1) st.hops += casts - 1;

    // how far an entity may be and still win: the block hit, the water's reach, or the ray's reach
    const tMax = hitF ? tF : water ? Math.min(water.end, reachD) : reachD;
    // entities: the nearer of block and entity wins (a tie goes to the block); only the boxes whose screen rectangle
    // holds this pixel (O5), in their order
    let best = -1, bestT = tMax, bestFace = "Up", bestAlbedo = -1;
    const row = job.boxRows[j];
    for (let q = 0; q < row.length; q++) {
        const b = row[q];
        const box = job.boxes[b];
        if (i < box.i0 || i > box.i1) continue;
        const m = box.model;
        if (m) {
            if (!box.eyeInside) {
                const bh = rayBox(o, d, box.min, box.max, bestT);
                if (!bh || !(bh.t < bestT)) continue;
            }
            const mh = rayModel(m, o, d, bestT);
            if (mh && mh.t < bestT) { best = b; bestT = mh.t; bestFace = mh.face; bestAlbedo = mh.albedo; }
        } else {
            const bh = rayBox(o, d, box.min, box.max, bestT);
            if (bh && bh.t < bestT) { best = b; bestT = bh.t; bestFace = bh.face; bestAlbedo = -1; }
        }
    }

    const layered = glass !== null || water !== null || job.uw;
    let word, s = 0;
    if (best >= 0) {
        const box = job.boxes[best];
        let albedo = bestAlbedo >= 0 ? bestAlbedo : box.albedo, fl = 0;
        if (layered) {
            const seen = throughLayers(job, albedo, bestT, glass, water);
            albedo = seen.albedo;
            fl = seen.flags;
        }
        const c = box.center;
        const lv = lightAt(job, Math.floor(c.x), Math.floor(c.y), Math.floor(c.z),
            Math.floor(o.x + d.x * bestT), Math.floor(o.y + d.y * bestT), Math.floor(o.z + d.z * bestT));
        word = packWord(KIND_ENTITY, albedo, lv, box.heat, faceCode(bestFace), depthCode(bestT), box.flags | fl);
        box.px++;
        if (box.first < 0 || k < box.first) box.first = k;
        st.entities++;
        s = -(best + 1);
    } else if (hitF) {
        const ti = /** @type {TypeInfo} */ (infoF), entry = ti.entry;
        let albedo, flags = 0;
        if (!entry) {
            if (!job.unknownSeen.has(typeF)) { job.unknownSeen.add(typeF); st.unknown.push(typeF); }
            const te = tintEntry(job, hitF, typeF, locF);
            if (te.gen < 0) te.gen = te.rgb ? nearestGeneral(te.rgb) : MID_GREY;
            albedo = te.gen;
        } else {
            albedo = entry.top !== undefined && faceF === "Up" ? entry.top : entry.albedo;
            if (ti.byState) albedo = stateAlbedo(job, hitF, locF, ti);
            else if (ti.biomeTinted) {
                const te = tintEntry(job, hitF, typeF, locF);
                if (te.rgb) {
                    if (te.tint < 0) te.tint = nearestTint(te.rgb);
                    albedo = te.tint;
                }
            } else if (ti.groundTinted) {
                // the ground's grass tint, never its own map_color (BDS 1.26.70.3: the untinted PLANT colour, method None)
                const te = tintEntry(job, hitF, typeF, locF);
                if (te.tint < 0) te.tint = nearestTint(groundTint(job, locF, typeF));
                albedo = te.tint;
            }
            flags = ti.flags;
        }
        let fl = 0;
        if (layered) {
            const texture = job.biomeTints && (flags & FLAG_FOLIAGE) !== 0 && albedo >= ALBEDO_TINT_START && albedo <= TINT_RAMP_END;
            const seen = throughLayers(job, albedo, tF, glass, water, false, texture);
            albedo = seen.albedo;
            fl = seen.flags;
        }
        const n = NORMALS[faceF] ?? NORMALS.Up;
        const lv = lightAt(job, locF.x + n.x, locF.y + n.y, locF.z + n.z, locF.x, locF.y, locF.z);
        // biomeTints: the grass sprites lit like the ground, a tinted leaf's east/west faces like its north/south ones
        const fc = ti.sprite ? 0 : ti.tintedLeaf ? LEAF_FACES[faceCode(faceF)] : faceCode(faceF);
        word = packWord(KIND_BLOCK, albedo, lv, ti.heat, fc, depthCode(tF), flags | fl);
        st.blocks++;
        // a water-path pixel counts as water
        const counted = water && water.t < tF ? countBlock(job, water.typeId, water.hit, k) : countBlock(job, typeF, hitF, k);
        s = counted.sid + 1;
    } else if (water) {
        // the water itself: no bottom within WATER_DEPTH (or the re-cast threw)
        const loc = water.loc, n = NORMALS[water.face] ?? NORMALS.Up, te = water.te;
        let deepAlbedo;
        if (te.rgb === null || te.rgb !== water.rgb) {
            deepAlbedo = nearestAlbedo(water.rgb[0], water.rgb[1], water.rgb[2], ALBEDO_WATER_START, WATER_RAMP_END);
        } else {
            if (te.deep < 0) te.deep = nearestAlbedo(water.rgb[0], water.rgb[1], water.rgb[2], ALBEDO_WATER_START, WATER_RAMP_END);
            deepAlbedo = te.deep;
        }
        const seen = throughLayers(job, deepAlbedo, water.t, glass, water, true);
        const lv = lightAt(job, loc.x + n.x, loc.y + n.y, loc.z + n.z, loc.x, loc.y, loc.z);
        word = packWord(KIND_BLOCK, seen.albedo, lv, HEAT_AMBIENT, faceCode(water.face), depthCode(water.t), seen.flags);
        st.blocks++;
        s = countBlock(job, water.typeId, water.hit, k).sid + 1;
    } else if (missed && d.y > SKY_MIN_DY) {
        word = SKY_WORD;
        st.sky++;
    } else {
        word = hazeWord(depthCode(reachD));
        st.haze++;
    }
    job.words[k] = word;
    if (job.src) job.src[k] = s;
    st.pixels++;
    return casts;
}
