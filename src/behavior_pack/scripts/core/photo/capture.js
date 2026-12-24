// The capture of 0.3's photo: what a frame's rays struck, as a record of surfaces (surface.js) — which face of what, how it is lit and what lies before it —,
// the thin things and mobs that are drawn later (thin.js), and the 32-bit words the ground, the haze and IR read. The rules (hops, glass, water, light, the
// materials' colours) are core/capture_plan.js's, which keeps taking the frames of the old kind: their long comments live there. No Minecraft imports.
import { rayCamera, rayDir, rayBox, rayExitCell, along, basisFromRotation, hitDistance, faceExitT, cellSpan } from "../raymath.js";
import { reach, chunkOf, CHUNK_SIZE, REACH_MAX } from "../reach.js";
import { skyEnv, fogFraction } from "../sky.js";
import {
    hazeWord, depthCode, depthDistance, faceFromDirection, SKY_WORD, KIND_BLOCK, KIND_ENTITY, DEPTH_MAX,
    HEAT_COLD, HEAT_AMBIENT, HEAT_ORGANIC, HEAT_LIGHT, HEAT_HOT, FLAG_WATER, FLAG_GLASS, FLAG_EMISSIVE, FLAG_FOLIAGE,
} from "../pixel.js";
import { blockColor, blockIdsV1 } from "../../data/block_colors_v1.js";
import { modelOf, placeModel } from "../mobmodels.js";
// the biomeTints rule darkens a biome tint seen through water as develop darkens one in the open (one constant); the
// materials rule chooses entries by the colours develop gives them (textureColor, FACE_SHADE, the levels)
import {
    TINT_TEXTURE_V020, FACE_SHADE, FACE_SHADE_V020, WARM_TINT, textureColor, levelIndex, LEVELS, brightness, dayLight,
    lightFactors, FULL_DAY,
} from "../develop.js";
import {
    ALBEDO_V1, nearestAlbedo, ALBEDO_MAP_COUNT, ALBEDO_TINT_START, ALBEDO_TINT_COUNT, ALBEDO_WATER_START,
    ALBEDO_WATER_COUNT,
} from "../../data/albedo_v1.js";
import {
    entityColor, DEFAULT_ENTITY_COLOR, HEAT_WORD, ALBEDO_DYE_START, ALBEDO_ARMOR, ALBEDO_PLAYER_START,
    ALBEDO_PLAYER_COUNT,
} from "../../data/entity_colors_v1.js";
import { createRecord, surfaceId, hazeId, overId, pointOn, createPoint, rayModelPart, planeOf, snapPlane, UP, DOWN, EAST, WEST, DIR_OF, DIR_NAME, DIR_NORMAL } from "./surface.js";
import { createHit } from "./hit.js";
import { KEEP, HIT, PASS, SKIP, rng, GLASS_DARKEN, MATERIAL_BLOCKS, LEAF_TEXTURE, LEAF_SHADE } from "./looks.js";
import { kindOf, createList, strike, THIN_FAR } from "./thin.js";
import { tagger } from "./families.js";
import * as cornerLight from "./corner_light.js";

/** @typedef {import("../raymath.js").Vec3} Vec3 */
/** @typedef {import("../raymath.js").Basis} Basis */
/** @typedef {import("../raymath.js").RayCamera} RayCamera */
/** @typedef {import("../../data/block_colors_v1.js").BlockColor} BlockColor */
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
 *   blockAt?: (location: Vec3) => { typeId: string, getState: (name: string) => string | number | boolean | undefined } | undefined,
 * }} CaptureWorld
 *   tintAt: the block at a cell and its map_color tintedColor (the biomeTints rule asks it for the ground under a
 *   GROUND_TINTED plant, once per plant cell).
 *   blockAt: the block of a cell beside a struck one (hit.js), air too; undefined: not known. Without it a fence joins nothing and leaves have no holes.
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
 *   materials?: boolean,
 *   rayLight?: boolean,
 *   sky?: { dim?: string, biome?: string, tod?: number, wx?: string, uw?: number | boolean, yaw?: number, pitch?: number },
 *   record?: boolean, surfaces?: any, shapes?: any, air?: any, copy?: string, maxHops?: number, waterDepth?: number, waterStop?: boolean,
 * }} CaptureParams
 *   the last line: what createCapture (below) sets for 0.3's record and its plug-ins; air: in the caller's params the setting's options;
 *   origin: the eye or the telephoto location; basis (core/raymath.js), else yaw/pitch from getRotation();
 *   vfov: the FOV actually set (degrees); aspect: tan(h/2)/tan(v/2), default w/h; maxReach: 96;
 *   heightRange: the dimension's build height (max exclusive) for the sky rule and the chunk probe's y;
 *   uw: the eye block is water; waterTint: the eye block's map_color (default: the water map colour);
 *   plantPass / mobModels / adaptive / ownBlocks / biomeTints / materials: the v0.2 capture rules (header), each off
 *   (absent) = v0.1 (materials off = 0.2.0); rayLight: the light beside a closed cell (header), off (absent) = 0.2.1;
 *   sky: the frame header's fields develop's light reads (engine/capture_world.js
 *   readSnapshot: dim, tod, wx, the view …) — the materials rule keeps its leaf picks green in THAT light (core/develop.js
 *   dayLight) and under the haze of their own depth (core/sky.js: the fog colour and range develop gives that frame);
 *   absent: full daylight, no haze.
 */
/**
 * @typedef {{
 *   min: Vec3, max: Vec3, center: Vec3, albedo: number, heat: number, flags: number, key: string,
 *   player: boolean, mob: boolean, px: number, first: number,
 *   model: import("../mobmodels.js").PlacedModel | null, eyeInside: boolean, i0: number, i1: number,
 *   defs?: any, typeId?: string, yaw?: number, color?: number,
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
 *   passLimit?: number, shapeCalls?: number, shapeHits?: number, shapePasses?: number, thinCut?: number,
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
 *   groundTinted: boolean, sprite: boolean, tintedLeaf: boolean,
 *   mat: readonly (number | null)[] | null, plant: (typeof PLANT_COLORS)[string] | null, leaf: readonly (readonly number[])[] | null,
 *   leafTexture: readonly number[] | null, reeds: boolean, sandFaces: boolean,
 *   greenLeaf: readonly (readonly number[])[] | null, greenPicks: (readonly number[] | null)[] | null,
 *   shape?: any }} TypeInfo
 *   cover: the share of its cell a thin plant covers (plantPass), 1 for every other type; stateName / byState: an own
 *   block whose colour follows one of its states (OWN_BLOCK_COLORS), else null; groundTinted / sprite / tintedLeaf: the
 *   biomeTints rule's GROUND_TINTED plants, GRASS_SPRITES and biome-tinted leaves (LEAF_FACES) — all false with the
 *   rule off; mat / plant / leaf / leafTexture / reeds / sandFaces / greenLeaf: the materials rule's MATERIAL_BLOCKS,
 *   PLANT_COLORS, LEAF_COLORS, LEAF_TEXTURE (a tinted leaf), sugar cane (REEDS_TEXTURE), SAND_FACES and GREEN_LEAVES (an
 *   azalea's faces) — null / false with it off; greenPicks: an azalea's last [entry, face code, light] by the code of the
 *   face struck (greenLeafPick: kept while the light asked for is the same; the job's own, as the type info is).
 */
/**
 * A cell's map_color reading for one block type (O2/O4), with the albedos made from it, each when first needed (−1).
 * @typedef {{ typeId: string, rgb: RGB | null, tint: number, gen: number, deep: number, code: number,
 *   leaf: (readonly number[] | null)[] | null }} TintEntry
 *   tint: the tint-ramp albedo of a biome-tinted hit (with biomeTints: of a GROUND_TINTED plant too; with materials: the
 *   entry of sugar cane, and code its face code — −1 until chosen); leaf: with materials, a tinted leaf's last [entry, face
 *   code, light] by the code of the face struck (leafPick: kept while the light asked for is the same).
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
 *   biomeTints: boolean, materials: boolean, picks: Map<string, readonly number[]>, upper: Map<string, boolean>,
 *   pickLight: PickLight | null, rayLight: boolean,
 *   rec?: any, air?: any, shapes?: any, surfaces?: any, thin?: any, hit?: any, bySurface?: any, castsMost?: number, glassMet?: any, lean?: any,
 *   maxHops?: number, waterDepth?: number, waterStop?: boolean,
 * }} CaptureJob
 *   allLoaded: O1; boxRows: per picture row, the boxes whose screen rectangle covers it (O5); ox/oy/oz: the origin's
 *   cell (the numeric cache keys); counts: the top-list entries by sid; alongZ: the camera heads more along z than along x
 *   (plantPass: which columns a plant's top takes); order: the adaptive pixel order (null: row-major);
 *   src: per pixel what it was counted for (adaptive: 0 sky or haze, sid + 1 a block type, −(box + 1) an entity);
 *   states: per cell "x,y,z" the albedo of an own block whose colour follows a state (read once per cell); picks: the
 *   materials rule's [entry, face code, light] per tinted leaf kind, face, tint and light, and [entry, face code] per word
 *   behind a tinting glass (once per job); upper: per double plant's cell "x,y,z" whether it is the upper half (read once
 *   per cell); pickLight: the frame's light and haze the materials rule's leaf picks stay green in (params.sky; null:
 *   full daylight, no haze).
 */
/**
 * @typedef {{ words: Uint32Array, top: [string, number][], mobs: [string, number][], who: [string, number][],
 *   stats: CaptureStats, rec?: any }} CaptureResult
 */

/** getBlockFromRay calls per pixel at most ("at most 4 hops", §6). */
export const MAX_HOPS = 4;
/** The water re-cast looks at most this far below the surface (§6). */
export const WATER_DEPTH = 8;
/** Shallowest water mix toward the water colour; it grows linearly to 1 at WATER_DEPTH. */
export const WATER_MIX_MIN = 0.3;
/** A ray with no hit is sky only when it points up more than this (§6). */
export const SKY_MIN_DY = 0.05;
/**
 * A ray read past this many blocks that met nothing is FAR haze: its word holds the last depth code (DEPTH_MAX), and
 * develop guesses no ground behind it (core/develop.js hazeGround). 96 blocks is the reach of every frame shot before the
 * far reach, and its depth code is 30: none of those frames holds such a word, so each develops as it always did. It must
 * not grow with REACH_MAX (no ray would be far any more); at 96 a shutter that reads 96 blocks stores the words it always
 * stored.
 */
export const HAZE_FAR_PAST = 96;
const FAR_HAZE_WORD = hazeWord(DEPTH_MAX);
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
/** rayLight: how far before the hit (blocks, along the ray) the cell the ray came through is taken. */
const RAY_LIGHT_STEP = 0.1;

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

// ── v0.2.1: the materials rule (the retail calibration of blocks, leaves, plants and water, 2026-12-18) ──────────────
// What the game shows (calib-mat: retail Android 26.70 in the emulator — software GLES, not the iPad — against BDS
// 1.26.70.3, plains, tod 6000, clear, sky light 15; each colour the mean over a face's inner quad, 2–3 poses, 15–25
// blocks; the plants the mean over their own pixels), and the ALBEDO_V1 entry — with the face code whose shade, times
// the entry as core/develop.js draws it (textureColor: MAP_TEXTURE, TINT_TEXTURE; FACE_SHADE), comes nearest it: the
// least mean CIELAB ΔE76 on the 16 levels (+ a quarter of it before the levels) at full light. Any entry of 1–223 but
// the reserved 62–63 is a colour to develop: a block may take a dye or a mob colour (160–223) — never in a mix of
// colours (nearestGeneral). tests/unit/capture_rules.test.mjs recomputes every entry from these colours.

/**
 * materials: sand shades its sides less than other blocks — north/south 0.88, east/west 0.75 of the top where FACE_SHADE
 * gives 0.8 / 0.6 (red sand the same; the measured faces of both) — so an east or west face of these is stored with the
 * north/south code (indexed by the code of the face struck): sand's mean ΔE76 10.6 → 7.5. Red sand is not in the list:
 * its entry (15) is too bright for the shallower shade to help (5.8 either way).
 */
export const SAND_FACES = Object.freeze([0, 1, 1, 3]);
/** materials: the ids SAND_FACES shades (without "minecraft:"). */
export const SAND_FACE_IDS = Object.freeze(["sand", "suspicious_sand"]);
/**
 * materials: flowers and plants in the game's colours, each [entry, face code] (the code only shades: a sprite has no
 * face). A flower whose petals sit over its stem has a head and a stem: a hit `from` blocks or more above the plant's
 * foot (a double plant's upper half counts from 1) takes the head, a lower one the stem — `from` = the box's height (10/16
 * for a small flower, 2 for a double plant) × (1 − the petals' share of the plant's own pixels), so the share comes out as
 * the game's (tall: a double plant). The rest have one colour, the mean of their own pixels. The colours (the far views at 10–12 blocks; head
 * and stem the two means of the game's pixels with the petals' share), and the developed colour on the levels:
 *   poppy (202,41,38) × 0.51 + (45,87,35) → (182,49,35) / (35,81,23)   dandelion (243,209,66) × 0.51 + (50,136,22) →
 *   (255,206,65) / (35,119,12)   cornflower (83,110,220) × 0.50 + (75,132,65) → (119,119,206) / (65,119,49)   allium
 *   (182,130,225) × 0.78 + (73,149,38) → (119,119,206) / (81,139,23)   azure bluet (235,235,191) × 0.60 + (81,159,43) →
 *   (206,206,160) / (81,160,65)   red tulip (210,44,41) × 0.17 + (59,144,29) → (182,49,35) / (81,139,23)   orange tulip
 *   (214,132,38) × 0.23 → (230,139,49)   white tulip (206,221,221) × 0.21 → (206,206,206)   pink tulip (232,194,247) ×
 *   0.23 → (160,160,206) (the tulips' stems as the red one's)   lily of the valley (234,234,234) × 0.29 → (230,230,230),
 *   its stem (82,151,44) → (81,139,23)   torchflower (226,151,65) × 0.26 + (56,80,83) → (230,139,49) / (49,81,81)
 *   sunflower (242,194,53) × 0.21 + (54,132,28) → (230,182,35) / (35,119,23) — and seen from the east, its face, the
 *   upper half's east face is all head (0.62 of its pixels there)   lilac (189,116,185) × 0.69 + (56,138,26) →
 *   (182,99,139) / (35,119,12)   rose bush (187,41,34) × 0.46 + (47,104,39) → (182,49,35) / (35,99,35)   peony
 *   (226,175,243) × 0.43 + (32,75,35) → (160,160,206) / (23,65,23) (the stems of the poppy, dandelion, lilac, rose bush
 *   and peony are tint-ramp entries: TINT_TEXTURE per channel since the 0.2.1 fix round moved them, ΔE76 within 0.2 but
 *   the peony's, 9.7 → 4.6)
 *   one colour: blue orchid (40,171,230) → (49,160,206)   oxeye daisy (224,220,181) → (206,206,160)   wither rose
 *   (42,46,25) → (49,49,23)   pink petals (160,134,134) → (160,139,119)   sweet berry bush (69,76,50) → (65,81,49)
 *   dead bush (101,79,38) → (99,81,35)
 * 0.2.0 drew every flower in the PLANT map colour (0, ~95, 0): ΔE76 19–92 off the game's mean.
 * @type {Readonly<Record<string, Readonly<{ head?: readonly number[], stem?: readonly number[], from?: number, all?: readonly number[], tall?: boolean, east?: boolean }>>>}
 */
export const PLANT_COLORS = Object.freeze({
    poppy: Object.freeze({ head: Object.freeze([174, 0]), stem: Object.freeze([106, 1]), from: 0.31 }),
    dandelion: Object.freeze({ head: Object.freeze([164, 0]), stem: Object.freeze([111, 0]), from: 0.31 }),
    cornflower: Object.freeze({ head: Object.freeze([154, 0]), stem: Object.freeze([211, 2]), from: 0.31 }),
    allium: Object.freeze({ head: Object.freeze([154, 0]), stem: Object.freeze([19, 1]), from: 0.14 }),
    azure_bluet: Object.freeze({ head: Object.freeze([2, 0]), stem: Object.freeze([209, 0]), from: 0.25 }),
    red_tulip: Object.freeze({ head: Object.freeze([174, 0]), stem: Object.freeze([19, 1]), from: 0.52 }),
    orange_tulip: Object.freeze({ head: Object.freeze([206, 0]), stem: Object.freeze([19, 1]), from: 0.48 }),
    white_tulip: Object.freeze({ head: Object.freeze([178, 0]), stem: Object.freeze([19, 1]), from: 0.49 }),
    pink_tulip: Object.freeze({ head: Object.freeze([219, 0]), stem: Object.freeze([19, 1]), from: 0.48 }),
    lily_of_the_valley: Object.freeze({ head: Object.freeze([192, 0]), stem: Object.freeze([19, 1]), from: 0.44 }),
    torchflower: Object.freeze({ head: Object.freeze([206, 0]), stem: Object.freeze([137, 3]), from: 0.46 }),
    sunflower: Object.freeze({ head: Object.freeze([18, 0]), stem: Object.freeze([111, 0]), from: 1.58, east: true, tall: true }),
    lilac: Object.freeze({ head: Object.freeze([20, 1]), stem: Object.freeze([111, 0]), from: 0.62, tall: true }),
    rose_bush: Object.freeze({ head: Object.freeze([174, 0]), stem: Object.freeze([107, 1]), from: 1.08, tall: true }),
    peony: Object.freeze({ head: Object.freeze([219, 0]), stem: Object.freeze([105, 1]), from: 1.14, tall: true }),
    blue_orchid: Object.freeze({ all: Object.freeze([17, 0]) }),
    oxeye_daisy: Object.freeze({ all: Object.freeze([2, 0]) }),
    wither_rose: Object.freeze({ all: Object.freeze([49, 2]) }),
    pink_petals: Object.freeze({ all: Object.freeze([36, 1]) }),
    sweet_berry_bush: Object.freeze({ all: Object.freeze([213, 2]) }),
    deadbush: Object.freeze({ all: Object.freeze([75, 1]) }),
});
/**
 * materials: leaves the game does not tint, [entry, face code] by the face struck (up, north/south, east/west, down; the
 * game's faces, the bottom 0.70 of the top as the tinted kinds' floating cubes show): cherry — kept pink (on the levels
 * red at least one above green, blue not below it, in daylight, rain and at dusk) — top (209,157,177), north/south
 * (163,122,138), east/west (130,98,111) → (230,160,160) / (182,119,139) / (139,99,99): ΔE76 26 / 21 / 21 → 14 / 10 / 8;
 * pale oak (104,109,102) / (79,83,77) / (60,63,58) → (99,99,99) / (81,81,81) / (65,65,65): 21 / 23 / 16 → 6 / 4 / 4.
 * The azaleas, green leaves the game does not tint either, take per-light picks instead (GREEN_LEAVES).
 * @type {Readonly<Record<string, readonly (readonly number[])[]>>}
 */
export const LEAF_COLORS = Object.freeze({
    cherry_leaves: Object.freeze([Object.freeze([202, 0]), Object.freeze([166, 1]), Object.freeze([202, 2]), Object.freeze([202, 2])]),
    pale_oak_leaves: Object.freeze([Object.freeze([22, 1]), Object.freeze([22, 2]), Object.freeze([22, 3]), Object.freeze([22, 2])]),
});
/**
 * materials: the green leaves the game does not tint — azalea and flowering azalea leaves — by the face struck (up,
 * north/south, east/west, down): the game's own faces (calib-mat, plains, tod 6000, L 15; the bottom 0.70 of the top as the
 * tinted kinds' floating cubes show). Like a tinted leaf, each face takes the choice green at the light its word stores
 * nearest these (greenAt: the owner's decision, the trees green on every face, 2026-12-17) — in daylight azalea
 * (80,102,39) / (64,81,32) / (53,67,26) → (81,99,35) / (65,81,35) / (49,65,23): ΔE76 33.6 / 31.6 / 27.5 → 2.1 / 1.8 / 1.5;
 * flowering azalea (89,100,54) / (72,81,43) / (58,65,36) → (81,99,49) / (65,81,49) / (49,65,35): 43.2 / 38.9 / 35.1 →
 * 4.0 / 4.6 / 4.5 (0.2.0: the PLANT green (0, 119, 0) on top). The flowering one's pink flowers are averaged in (its mean
 * is a greyer green). tests/unit/capture_rules.test.mjs recomputes these from tests/unit/retail_calib.mjs.
 * @type {Readonly<Record<string, readonly (readonly number[])[]>>}
 */
export const GREEN_LEAVES = Object.freeze({
    azalea_leaves: Object.freeze([Object.freeze([79.7, 101.7, 38.8]), Object.freeze([63.7, 80.8, 31.7]), Object.freeze([52.8, 67.3, 26.3]),
        Object.freeze([55.79, 71.19, 27.16])]),
    azalea_leaves_flowered: Object.freeze([Object.freeze([88.9, 99.6, 53.5]), Object.freeze([71.8, 80.5, 43.3]), Object.freeze([58.3, 65.0, 36.1]),
        Object.freeze([62.23, 69.72, 37.45])]),
});
/**
 * materials: sugar cane against the grass tint of its ground: the game's cane (83,138,35) where the plains grass tint is
 * (146,188,88) — greener and brighter than the grass (82,106,51) the biomeTints rule gave it (ΔE76 31). Its colour =
 * the ground's tint × this, the entry nearest (another biome's ground moves it the same way; not measured).
 */
export const REEDS_TEXTURE = Object.freeze([0.568, 0.736, 0.393]);
/**
 * materials: water — the game's own colour of a water surface from its map_color tint, by hue, saturation and value: the
 * plains tint (30,91,245) is (55,103,132) in the game (seen from above over 2 or more blocks of water (47–62, 91–106,
 * 115–137), level beyond 10 blocks (50–73, 98–117, 127–146): a cyaner, greyer, darker blue — hue −20.5°, saturation ×
 * 0.665, value × 0.539). Other biomes' water takes the same map (not measured).
 */
export const WATER_HSV = Object.freeze({ hue: -20.5, sat: 0.665, val: 0.539 });
/**
 * materials: the share of the water colour in what is seen through water at its surface; it grows linearly to 1 at
 * WATER_DEPTH blocks of water along the ray (0.2.0: WATER_MIX_MIN 0.3). The game shows a floor through 1–2 blocks only
 * (sand at a depth of 1 the lightest), and with this — the floor's colour lit and shaded as it is struck, then mixed,
 * the word lit and shaded like the surface — the basin's 13 compartments and the level views' 25 distance bands come to
 * ΔE76 7.3 on average from 50.5 (the best of 0.7–0.9 over 4–16 blocks; flat around these).
 */
export const WATER_SURFACE_MIX = 0.8;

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
/** @type {Set<string> | undefined} */
let glassSet;
/** Whether a type is of the glass family. @param {string} typeId */
export const inGlassFamily = (typeId) => (glassSet ??= new Set(glassFamily())).has(typeId);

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
        model: null, typeId: e.typeId, yaw: e.yaw, color: e.color, defs: null,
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
/** What a pixel behind a water surface keeps in the place of 0.2.1's mixed entry (the air plug-in's `through` never reads it). */
const WATER_ENTRY = ALBEDO_WATER_START;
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
function create(params, world) {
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
    const inView = columnsInView(cam, origin, maxReach);
    for (let cx = cx0; allLoaded && cx <= cx1; cx++) {
        for (let cz = cz0; cz <= cz1; cz++) {
            if (inView(cx, cz) && !isLoaded(cx, cz)) {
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
            const parts = params.shapes?.model?.(ents[e].typeId, ents[e]) ?? modelOf(ents[e].typeId);
            const m = parts && rowsTall(ents[e], origin, cam) >= MODEL_MIN_ROWS ? placeModel(parts, ents[e], b.albedo) : null;
            if (m) {
                b.model = m;
                b.defs = parts;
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
    /** @type {any} */
    const job = {
        w, h, total: w * h, next: 0,
        origin, cam, maxReach, topY: hr ? hr.max : undefined, uw: Boolean(params.uw),
        waterRgb: rgbOf(params.waterTint) ?? albedoRgb(blockColor("minecraft:water")?.albedo ?? 12),
        world, isLoaded, allLoaded, boxes, boxRows, lean: params.air?.through !== undefined && params.air?.base !== undefined && params.record !== false,
        words: new Uint32Array(w * h),
        ox: Math.floor(origin.x), oy: Math.floor(origin.y), oz: Math.floor(origin.z),
        light: new Map(), tints: new Map(), typeInfo: new Map(), blocks: new Map(), counts: [], unknownSeen: new Set(),
        stats, states: new Map(),
        optsPlain: { maxDistance: 0, includeLiquidBlocks: true, includePassableBlocks: true },
        optsEx: { maxDistance: 0, includeLiquidBlocks: true, includePassableBlocks: true, excludeTypes: NO_TYPES },
        plantPass: params.plantPass === true, alongZ: Math.abs(cam.f.z) >= Math.abs(cam.f.x), order, src,
        // materials: off for an eye under water — no shutter is raised in water (core/standing.js canRaise, F116), and its
        // colours were not calibrated: the probe path's frames are 0.2.0's
        ownBlocks: params.ownBlocks === true, biomeTints: params.biomeTints === true,
        materials: params.materials === true && !params.uw,
        rayLight: params.rayLight === true,
        picks: new Map(), upper: new Map(),
        pickLight: pickLight(params),
        // the record and the plug-ins (all optional: without them every word is the cured core's)
        lastBlock: null, maxHops: params.maxHops ?? params.shapes?.maxHops ?? MAX_HOPS, waterDepth: params.waterDepth ?? params.air?.waterDepth ?? WATER_DEPTH,
        // the glass family's types met so far (tracePixel)
        glassMet: NO_TYPES,
        // the ceilings (allowance, castsMost): the grid's pixels, the thin types met so far
        grid: order === null ? 0 : Math.ceil(w / 2) * Math.ceil(h / 2), thin: NO_TYPES, thinMost: Math.round(THIN_SHARE * w * h), castsMost: Math.round(CASTS_SHARE * w * h),
        waterStop: params.waterStop ?? params.air?.waterStop ?? (params.maxHops ?? params.shapes?.maxHops ?? MAX_HOPS) > MAX_HOPS,
        bySurface: (params.copy ?? ([params.air, params.surfaces, params.shapes].some((p) => p?.copy === "surface") ? "surface" : "word")) === "surface",
        rec: params.record || params.surfaces || params.shapes || params.air ? createRecord(w, h) : null,
        surfaces: params.surfaces ?? null, shapes: params.shapes ?? null, air: params.air ?? null, hit: null, near: new Map(), painters: new Map(), tags: new Map(),
        pix: (2 * cam.tv) / h, point: createPoint(),
    };
    if (job.rec) {
        job.hit = createHit(job);
        job.lightOf = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {Vec3} */ c) => lightAt(job, x, y, z, c.x, c.y, c.z);
        job.lastBlock = { id: 0, x: 0, y: 0, z: 0, dir: 0, plane: 0, albedo: 0, fc: 0, type: "" };   // the block face recorded last
        // the entities a pixel can name: their boxes, or the models as placed
        for (const b of boxes) job.rec.entities.push({ type: b.typeId, min: b.min, max: b.max, model: b.model, center: b.center, yaw: b.yaw, color: b.color });
        Object.assign(stats, { nearReads: 0, stateReads: 0, shapeCalls: 0, shapePasses: 0, thinCut: 0, forced: 0, passLimit: 0, shapeHits: 0, tagCalls: 0, lightCalls: 0, extraCasts: 0 });
        job.air?.begin?.(job);
        job.shapes?.begin?.(job);
        job.surfaces?.begin?.(job);
    }
    return job;
}

/**
 * The frame's light and haze the materials rule's leaf picks stay green in (develop.js dayLight and core/sky.js skyEnv of
 * params.sky — what develop gives that header), or null without params.sky: full daylight, no haze.
 * @param {CaptureParams} params
 * @returns {PickLight | null}
 */
function pickLight(params) {
    if (params.materials !== true || !params.sky || typeof params.sky !== "object") return null;
    return { day: dayLight(params.sky), env: skyEnv(params.sky), cache: new Map() };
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

// ── the ceilings: a photo's price is bounded whatever it looks at ──
/** Casts a photo may spend on going through thin things, per pixel of its size (the recorded views take up to 0.24; 40 % of a hill's cells full of plants took 7.1), and how freely early rays may take more than their even part. */
const THIN_SHARE = 0.5, THIN_EASE = 24;
/** Casts in all, per pixel: past them only the grid (done first) and the mobs' rectangles are traced, any other pixel takes a neighbour's surface (the recorded views take up to 1.0). */
const CASTS_SHARE = 1.25;
/** Thin things the ray of the next pixel may go through one after another; every ray of the grid may at least the nearest. Used up, a ray leaves out every thin type met so far in one cast. */
function allowance(job) {
    if (job.order === null) return Infinity;
    const left = job.thinMost - job.stats.shapePasses, more = job.grid - job.next;
    return more > 0 ? 1 + Math.max(0, Math.floor(((left - more) * THIN_EASE) / more)) : Math.max(0, Math.floor((left * THIN_EASE) / (job.total - job.next)));
}
/** @param {readonly string[]} a @param {readonly string[]} b */
const both = (a, b) => (a.length === 0 ? b : a.concat(b.filter((t) => !a.includes(t))));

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
function finish(job) {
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
    return { words: job.words, rec: job.rec, top, mobs, who, stats: { ...job.stats, unknown: [...job.stats.unknown] } };
}

// ── Per pixel ─────────────────────────────────────────────────────────────────

/**
 * Can a ray of the picture enter column (cx, cz) within `max` blocks? Never false for one that can. The corner rays hold the picture's widest headings, unless it
 * looks so steeply that a ray stands straight up or down: then every heading is in it. @param {any} cam @param {Vec3} o @param {number} max
 */
export function columnsInView(cam, o, max) {
    const { w, h, f, u } = cam, fh = Math.hypot(f.x, f.z), th = (u.x * f.x + u.z * f.z) / (fh || 1), HALF = CHUNK_SIZE * Math.SQRT1_2; let all = fh < 1e-6 || fh - Math.abs(th * cam.tv) < 0.02, wide = 0;
    if (!all) for (const [i, j] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]]) { const d = rayDir(cam, i, j), c = (d.x * f.x + d.z * f.z) / (fh * Math.hypot(d.x, d.z)); wide = Math.max(wide, Math.acos(Math.max(-1, Math.min(1, c)))); }
    return (cx, cz) => {
        const x = (cx + 0.5) * CHUNK_SIZE - o.x, z = (cz + 0.5) * CHUNK_SIZE - o.z, n = Math.hypot(x, z);
        if (n > max + HALF) return false;
        if (all || n <= HALF) return true;
        return Math.acos(Math.max(-1, Math.min(1, (x * f.x + z * f.z) / (fh * n)))) <= wide + Math.asin(HALF / n) + 1e-6;
    };
}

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
 * The packed light of a struck block face: the cell across it. rayLight: where that cell reads 0/0, the light of the cell
 * the ray was in RAY_LIGHT_STEP before the hit — but only if it reads more than the cell steps between the two: light
 * falls by one a step, so an open cell across would not be at 0 then. The other one is closed. Not where the ray entered
 * a glass within that step: tinted glass is open to the eye and closed to light.
 * @param {CaptureJob} job @param {Vec3} d @param {number} t @param {GlassLayer | null} glass @param {Vec3} loc
 * @param {Vec3} n the struck face's normal
 */
function hitLight(job, d, t, glass, loc, n) {
    const x = loc.x + n.x, y = loc.y + n.y, z = loc.z + n.z;
    const v = lightAt(job, x, y, z, loc.x, loc.y, loc.z);
    if (v !== 0 || !job.rayLight || (glass !== null && t - glass.t < RAY_LIGHT_STEP)) return v;
    const o = job.origin, b = Math.max(0, t - RAY_LIGHT_STEP);
    const bx = Math.floor(o.x + d.x * b), by = Math.floor(o.y + d.y * b), bz = Math.floor(o.z + d.z * b);
    const steps = Math.abs(bx - x) + Math.abs(by - y) + Math.abs(bz - z);
    if (steps === 0) return v;
    const w = lightAt(job, bx, by, bz, loc.x, loc.y, loc.z);
    return w >> 4 > steps ? w : v;
}

/**
 * The light of a water surface — the cell in front of the face the ray entered it through (materials: the light a word
 * seen through that surface takes; the water itself takes it always); rayLight: as at any struck face (hitLight), a bank
 * can cover that side. @param {CaptureJob} job @param {Vec3} d @param {GlassLayer | null} glass @param {WaterLayer} water
 */
function surfaceLight(job, d, glass, water) {
    return hitLight(job, d, water.t, glass !== null && glass.t < water.t ? glass : null, water.loc, NORMALS[water.face] ?? NORMALS.Up);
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
const TINT_OF = new Map();
/** nearestTint, asked once for a tint: a picture's land has some tens of them. */
function tintOnce(c) { const k = c[0] + 256 * (c[1] + 256 * c[2]); let v = TINT_OF.get(k); if (v === undefined) { if (TINT_OF.size > 4000) TINT_OF.clear(); TINT_OF.set(k, v = nearestTint(c)); } return v; }
function newTint(job, hit, typeId) {
    let v;
    try {
        v = job.world.mapColor ? rgbOf(job.world.mapColor(hit)) : null;
    } catch {
        v = null;
    }
    return { typeId, rgb: v, tint: -1, gen: -1, deep: -1, code: -1, leaf: null };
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

// ── the materials rule's choice of an entry ─────────────────────────────────────

/** sRGB 0..255 → CIELAB (D65). @param {ReadonlyArray<number>} c @returns {[number, number, number]} */
export function cielab(c) {
    /** @param {number} v */
    const lin = (v) => {
        const x = Math.max(0, Math.min(255, v)) / 255;
        return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    const r = lin(c[0]), g = lin(c[1]), b = lin(c[2]);
    /** @param {number} t */
    const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (841 / 108) * t + 4 / 29);
    const fx = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), fy = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const fz = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
/** @param {ReadonlyArray<number>} a @param {ReadonlyArray<number>} b */
const labDist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** A colour 0..255 on the 16 levels (develop's quantization). @param {ReadonlyArray<number>} c @returns {RGB} */
const onLevels = (c) => [LEVELS[levelIndex(c[0] / 255)], LEVELS[levelIndex(c[1] / 255)], LEVELS[levelIndex(c[2] / 255)]];
/** Full daylight, packed L << 4 | S (15, 15): a word drawn at brightness 1 with no warm tint. */
export const FULL_LIGHT = 255;
/**
 * The light a leaf pick asks for when it goes under a water surface or behind a tinting glass: its DAYLIGHT pick (green at
 * FULL_LIGHT in full daylight) is mixed or tinted into another entry, which develop then draws — a marker outside the
 * packed lights, so a cache never mistakes it for a word lit 15/15 in a frame's own light (a sunset's).
 */
const DAYLIGHT_PICK = 256;
/** Scratch for lightFactors in greenAt (one candidate at a time). */
const LIGHT = [0, 0, 0];
/**
 * "Green" on the 16 levels at one light — the owner's decision for the trees (2026-12-17): a colour at full light, its
 * face shade in it, developed as core/develop.js draws a lit block word with that light in the frame's light — ×
 * brightness(L), × the warm tint by (L − S)/15 where block light is above the sky's; with the frame's light factors
 * (develop.js dayLight, lightFactors: the game's dusk, sunset, night, rain and thunder) — and then hazed as develop hazes
 * it at the word's depth (`fog` × `f`: the frame's fog colour and its share there; none by default), has its green level
 * at least one above the red and the blue. The Overworld's brightness (the Nether's and the End's floor differs only at
 * L ≤ 1).
 * @param {ReadonlyArray<number>} c 0..255 @param {number} lv the packed light L << 4 | S the word stores
 * @param {readonly number[]} [day] the frame's light factors (develop.js dayLight); FULL_DAY: full daylight
 * @param {ReadonlyArray<number> | null} [fog] the frame's haze colour 0..255 (core/sky.js skyEnv(...).fog)
 * @param {number} [f] the haze's share at the word's depth (core/sky.js fogFraction), 0 … 1
 */
export function greenAt(c, lv, day = FULL_DAY, fog = null, f = 0) {
    const L = (lv >> 4) & 15, S = lv & 15;
    let r, g, b;
    if (day === FULL_DAY) {
        const k = brightness(L, false);
        r = (c[0] / 255) * k; g = (c[1] / 255) * k; b = (c[2] / 255) * k;
        if (L > S) {
            const t = (L - S) / 15;
            r *= 1 + (WARM_TINT[0] - 1) * t;
            g *= 1 + (WARM_TINT[1] - 1) * t;
            b *= 1 + (WARM_TINT[2] - 1) * t;
        }
    } else {
        lightFactors(L, S, false, day, LIGHT);
        r = (c[0] / 255) * LIGHT[0]; g = (c[1] / 255) * LIGHT[1]; b = (c[2] / 255) * LIGHT[2];
    }
    if (fog !== null && f > 0) {
        r += (fog[0] / 255 - r) * f;
        g += (fog[1] / 255 - g) * f;
        b += (fog[2] / 255 - b) * f;
    }
    const gi = levelIndex(g);
    return gi >= levelIndex(r) + 1 && gi >= levelIndex(b) + 1;
}
/**
 * @typedef {{ albedo: number, code: number, c: RGB, lab: number[], qlab: number[] }} Candidate
 *   one [entry, face code] as develop draws it at full light: its colour, the CIELAB of it and of it on the levels
 * @typedef {{ list: Candidate[], green: Map<number, Uint8Array> }} CandidateSet
 *   green: per packed light, 1 for each candidate green at that light in full daylight (greenAt), built when first asked
 * @typedef {{ day: readonly number[], env: import("../sky.js").SkyEnv, cache: Map<string, Uint8Array> }} PickLight
 *   a frame's light (develop.js dayLight) and sky (core/sky.js skyEnv: its haze colour and range), and the green flags one
 *   job built for them, by the word's kind, flags, packed light and depth code (a frame's own: not kept past its job)
 */
/** Entries 1 … this − 1 are colours a block may take (ALBEDO_V1: map colours, the ramps, the dye and mob colours). */
const ALBEDO_ENTITY_END = 224;
/** @type {Map<number, CandidateSet>} by the word's flags (block words) and by ~flags (entity words) */
const candidateSets = new Map();
/**
 * Every [entry, face code] a word with these flags can show (entries 1–223 but the reserved 62–63, codes 0–3 — an
 * emissive word's 0 only) as develop draws it: a block word's texture colour (textureColor) × FACE_SHADE; an entity
 * word's own albedo × FACE_SHADE_V020 (develop draws entities without MAP_TEXTURE or TINT_TEXTURE, with 0.2.0's
 * shades). Built once per flags and kind.
 * @param {number} flags @param {boolean} entity @returns {CandidateSet}
 */
function candidatesFor(flags, entity) {
    const key = entity ? ~flags : flags;
    let set = candidateSets.get(key);
    if (!set) {
        /** @type {Candidate[]} */
        const list = [];
        const shade = entity ? FACE_SHADE_V020 : FACE_SHADE, emissive = (flags & FLAG_EMISSIVE) !== 0;
        for (let a = 1; a < ALBEDO_ENTITY_END; a++) {
            if (a === 62 || a === 63) continue;
            const t = entity ? ALBEDO_V1[a] : textureColor(a, flags);
            // an emissive word is drawn without light or shade: its face code changes nothing
            for (let code = 0; code < (emissive ? 1 : 4); code++) {
                const k = shade[code];
                /** @type {RGB} */
                const c = [t[0] * k, t[1] * k, t[2] * k];
                list.push({ albedo: a, code, c, lab: cielab(c), qlab: cielab(onLevels(c)) });
            }
        }
        set = { list, green: new Map() };
        candidateSets.set(key, set);
    }
    return set;
}
/**
 * materials: the [entry, face code] whose colour as develop draws it (a word with these flags, of a block or of an entity,
 * at full light) is nearest `rgb`: the least CIELAB ΔE76 on the 16 levels + a quarter of the ΔE76 before them; ties to the
 * first (lower entry, then lower code). Never a reserved entry (62–63). `green` (a packed light L << 4 | S; −1: none):
 * only the candidates green on the levels at that light (greenAt; an emissive word's at full light: it is drawn unlit) —
 * in the frame's light and under its haze at the depth code `dc` when `light` is given (its green flags kept in
 * light.cache), else in full daylight with no haze. Where the haze leaves no candidate green (its share near 1: the far
 * end of the rain's fog), the candidates green at that light without it — the pick then hazes like the game's leaf.
 * @param {ReadonlyArray<number>} rgb 0..255 @param {number} flags the word's flags @param {number} [green]
 * @param {boolean} [entity] an entity word (develop draws it otherwise: candidatesFor)
 * @param {PickLight | null} [light] the frame's light and haze (null: full daylight, no haze)
 * @param {number} [dc] the word's depth code (its haze; with `light` only)
 * @returns {[number, number]}
 */
export function nearestMaterial(rgb, flags, green = -1, entity = false, light = null, dc = 0) {
    const t = cielab(rgb);
    const set = candidatesFor(flags, entity), list = set.list;
    /** @type {Uint8Array | null} */
    let ok = null;
    if (Number.isInteger(green) && green >= 0 && green <= FULL_LIGHT) {
        const emissive = (flags & FLAG_EMISSIVE) !== 0, lv = emissive ? FULL_LIGHT : green;
        // an emissive word is drawn unlit: the frame's light changes nothing for it (its haze does)
        const day = light === null || emissive ? FULL_DAY : light.day;
        const f = light === null ? 0 : fogFraction(light.env, depthDistance(dc));
        ok = greenFlags(set, flags, entity, lv, day, light, f, dc);
        if (f > 0 && ok.indexOf(1) < 0) ok = greenFlags(set, flags, entity, lv, day, light, 0, 0);
    }
    let best = null, bestS = Infinity;
    for (let i = 0; i < list.length; i++) {
        if (ok !== null && ok[i] === 0) continue;
        const k = list[i];
        const s = labDist(t, k.qlab) + 0.25 * labDist(t, k.lab);
        if (s < bestS - 1e-9) {
            bestS = s;
            best = k;
        }
    }
    return best ? [best.albedo, best.code] : [ALBEDO_PLANT, 0];
}
/**
 * The green flags of a candidate set at a light, in a light and under a haze: full daylight with no haze from the set's
 * own table (kept for every job), else from the job's (PickLight.cache).
 * @param {CandidateSet} set @param {number} flags @param {boolean} entity @param {number} lv
 * @param {readonly number[]} day @param {PickLight | null} light @param {number} f the haze's share @param {number} dc
 * @returns {Uint8Array}
 */
function greenFlags(set, flags, entity, lv, day, light, f, dc) {
    const own = day === FULL_DAY && f === 0;
    const cache = own ? set.green : /** @type {PickLight} */ (light).cache;
    const key = own ? lv : (entity ? "e" : "b") + flags + "|" + lv + "|" + (f > 0 ? dc : "-");
    let ok = /** @type {Map<any, Uint8Array>} */ (cache).get(key);
    if (ok === undefined) {
        const list = set.list, fog = f > 0 ? /** @type {PickLight} */ (light).env.fog : null;
        ok = new Uint8Array(list.length);
        for (let i = 0; i < list.length; i++) ok[i] = greenAt(list[i].c, lv, day, fog, f) ? 1 : 0;
        /** @type {Map<any, Uint8Array>} */ (cache).set(key, ok);
    }
    return ok;
}
/**
 * materials: builds the candidate tables the rule picks from — block words plain, foliage, emissive and both; entity
 * words plain and emissive — and the foliage's green flags in full daylight: what the first pick of each would build
 * inside one pixel's step otherwise (1–2 ms each in node, a slice cannot split a pixel). The engine calls it once, 20
 * ticks after its install (engine/capture_engine.js).
 */
export function warmCapture() {
    for (const flags of [0, FLAG_FOLIAGE, FLAG_EMISSIVE, FLAG_FOLIAGE | FLAG_EMISSIVE]) candidatesFor(flags, false);
    for (const flags of [0, FLAG_EMISSIVE]) candidatesFor(flags, true);
    nearestMaterial([0, 0, 0], FLAG_FOLIAGE, FULL_LIGHT);
}
/**
 * Tests only (tests/unit/engine_capture.test.mjs, the warm-up): the materials rule's tables built so far — per candidate
 * set its key (a block word's flags, ~flags for an entity word's) and the keys of the green flags built for it — and a
 * reset that forgets them all (the next pick builds what it needs again; the picks themselves do not change).
 */
export const __materials = Object.freeze({
    tables: () => [...candidateSets].map(([key, set]) => ({ key, green: [...set.green.keys()] })),
    reset: () => candidateSets.clear(),
});
/**
 * materials: the game's water colour of a map_color water tint (WATER_HSV: hue, saturation and value moved as the plains
 * water's are). @param {ReadonlyArray<number>} rgb 0..255 @returns {RGB}
 */
export function waterColor(rgb) {
    const r = rgb[0] / 255, g = rgb[1] / 255, b = rgb[2] / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d > 0) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = (((h * 60 + WATER_HSV.hue) % 360) + 360) % 360;
    const s = (max > 0 ? d / max : 0) * WATER_HSV.sat, v = max * WATER_HSV.val;
    const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
    const [r1, g1, b1] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [(r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255];
}

/** O4: everything the hit rules read from a block type, once per type. @param {CaptureJob} job @param {string} typeId */
function typeInfoOf(job, typeId) {
    let ti = job.typeInfo.get(typeId);
    if (ti === undefined) {
        // the frozen table first (vanilla ids); the add-on's own blocks beside it, only with the rule on
        const vanilla = blockColor(typeId);
        const own = !vanilla && job.ownBlocks && Object.prototype.hasOwnProperty.call(OWN_BLOCK_COLORS, typeId) ? OWN_BLOCK_COLORS[typeId] : undefined;
        const entry = vanilla ?? own;
        const kind = entry ? entry.kind : "solid";
        const bare = bareId(typeId), rule = job.biomeTints && vanilla !== undefined, mats = job.materials && vanilla !== undefined;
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
            mat: mats && Object.prototype.hasOwnProperty.call(MATERIAL_BLOCKS, bare) ? MATERIAL_BLOCKS[bare] : null,
            plant: mats && Object.prototype.hasOwnProperty.call(PLANT_COLORS, bare) ? PLANT_COLORS[bare] : null,
            leaf: mats && Object.prototype.hasOwnProperty.call(LEAF_COLORS, bare) ? LEAF_COLORS[bare] : null,
            leafTexture: mats && rule && biomeTinted && Object.prototype.hasOwnProperty.call(LEAF_TEXTURE, bare) ? LEAF_TEXTURE[bare] : null,
            reeds: mats && rule && bare === "reeds",
            sandFaces: mats && SAND_FACE_IDS.includes(bare),
            greenLeaf: mats && Object.prototype.hasOwnProperty.call(GREEN_LEAVES, bare) ? GREEN_LEAVES[bare] : null,
            greenPicks: null,
            shape: job.shapes?.of ? job.shapes.of(typeId) ?? null : null,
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
 * @typedef {{ t: number, rgb: RGB, tint: boolean, typeId?: string, ti?: any, loc?: Vec3, face?: string, [more: string]: any }} GlassLayer
 * @typedef {{ t: number, end: number, rgb: RGB, hit: RayHit, typeId: string, loc: Vec3, face: string, te: TintEntry }} WaterLayer
 */

/**
 * The colour, albedo and flags of something at distance t behind the layers met before it.
 * @param {CaptureJob} job @param {number} albedo @param {number} t
 * @param {GlassLayer | null} glass @param {WaterLayer | null} water
 * @param {boolean} [deep] the water itself (no bottom): the albedo is already in the water ramp
 * @param {boolean} [texture] biomeTints: the albedo is a biome tint (a foliage word of the tint ramp) — mixed with water,
 *   the tint takes 0.2.0's core/develop.js factor first (TINT_TEXTURE_V020: the game's texture × tint under the water;
 *   this path is the rule without materials, 0.2.0's words — the materials rule mixes textureColor), since develop
 *   leaves a word seen through water as the capture mixed it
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
    if (texture && wl) c = [c[0] * TINT_TEXTURE_V020, c[1] * TINT_TEXTURE_V020, c[2] * TINT_TEXTURE_V020];
    const glassFirst = tinted && wl !== null && /** @type {GlassLayer} */ (g).t > wl.at; // the glass lies under the water
    if (tinted && glassFirst) c = glassTint(c, /** @type {GlassLayer} */ (g).rgb);
    if (wl) c = mix(c, wl.rgb, waterMix(wl.dw));
    if (tinted && !glassFirst) c = glassTint(c, /** @type {GlassLayer} */ (g).rgb);
    return { albedo: nearestGeneral(c), flags };
}

/**
 * materials: what is seen behind the layers met before it (the rule is off for an eye under water: createCapture).
 * Through a WATER SURFACE: the colour develop would give it in the open (its texture as develop draws its kind, its face
 * shade) mixed with the game's water colour (waterColor) by WATER_SURFACE_MIX … 1 over WATER_DEPTH blocks of water along
 * the ray (tinting glass above or below the water multiplies in its place), stored as the nearest mixable entry with the
 * water flag (develop leaves it as mixed) — the word then takes the SURFACE's face code and light (surface: true): the
 * water's share is lit like the surface, the floor's own light and shade are in its colour. Through a tinting glass alone:
 * the texture × the glass, stored as the [entry, face code] that develop draws nearest it for this kind of word (a block's
 * texture with FACE_SHADE, an entity's own colour with FACE_SHADE_V020: candidatesFor); through clear glass: the word as
 * it is. develop shades no emissive word, so neither does the mix.
 * @param {CaptureJob} job @param {number} albedo @param {number} flags the word's own flags @param {number} fc its face code
 * @param {number} t @param {GlassLayer | null} glass @param {WaterLayer | null} water
 * @param {boolean} entity an entity word (its colour and shades as develop draws an entity)
 * @returns {{ albedo: number, flags: number, fc: number, surface: boolean }}
 */
function throughLayersMat(job, albedo, flags, fc, t, glass, water, entity) {
    const g = glass && glass.t < t ? glass : null;
    if (job.lean && water && water.t < t) return { albedo: WATER_ENTRY, flags: (g ? FLAG_GLASS : 0) | FLAG_WATER, fc: faceCode(water.face), surface: true };
    const tinted = g !== null && g.tint;
    const k = (flags & FLAG_EMISSIVE) !== 0 ? 1 : (entity ? FACE_SHADE_V020 : FACE_SHADE)[fc];
    if (!water || !(water.t < t)) {
        if (!tinted) return { albedo, flags: g ? FLAG_GLASS : 0, fc, surface: false };
        // the same word behind the same glass picks the same entry: once per job
        const gl = /** @type {GlassLayer} */ (g).rgb;
        const key = (entity ? "e" : "g") + albedo + "|" + flags + "|" + fc + "|" + gl[0] + "," + gl[1] + "," + gl[2];
        let pick = job.picks.get(key);
        if (pick === undefined) {
            const tex = entity ? ALBEDO_V1[albedo] : textureColor(albedo, flags);
            pick = nearestMaterial(glassTint([tex[0] * k, tex[1] * k, tex[2] * k], gl), flags, -1, entity);
            job.picks.set(key, pick);
        }
        return { albedo: pick[0], flags: FLAG_GLASS, fc: pick[1], surface: false };
    }
    const tex = entity ? ALBEDO_V1[albedo] : textureColor(albedo, flags);
    let c = /** @type {RGB} */ ([tex[0] * k, tex[1] * k, tex[2] * k]);
    const glassFirst = tinted && /** @type {GlassLayer} */ (g).t > water.t; // the glass lies under the water
    if (tinted && glassFirst) c = glassTint(c, /** @type {GlassLayer} */ (g).rgb);
    c = mix(c, waterColor(water.rgb), surfaceMix(t - water.t));
    if (tinted && !glassFirst) c = glassTint(c, /** @type {GlassLayer} */ (g).rgb);
    return { albedo: nearestGeneral(c), flags: (g ? FLAG_GLASS : 0) | FLAG_WATER, fc: faceCode(water.face), surface: true };
}

/**
 * materials: the share of the game's water colour in what lies `dw` blocks of water behind a surface: WATER_SURFACE_MIX
 * at the surface, 1 from WATER_DEPTH on (non-decreasing). @param {number} dw
 */
export function surfaceMix(dw) {
    const k = dw > 0 ? Math.min(1, dw / WATER_DEPTH) : 0;
    return WATER_SURFACE_MIX + (1 - WATER_SURFACE_MIX) * k;
}

/**
 * materials: whether a double plant's cell is its upper half — the block under it is the same plant (read once per cell
 * through the adapter's tintAt; none, or a read that throws: the lower half).
 * @param {CaptureJob} job @param {string} typeId @param {Vec3} loc
 */
function upperHalf(job, typeId, loc) {
    const key = loc.x + "," + loc.y + "," + loc.z;
    let up = job.upper.get(key);
    if (up === undefined) {
        up = false;
        const at = job.world.tintAt;
        if (at) {
            try {
                up = at({ x: loc.x, y: loc.y - 1, z: loc.z })?.typeId === typeId;
            } catch {
                up = false;
            }
        }
        job.upper.set(key, up);
    }
    return up;
}

/**
 * materials: a flower's or plant's [entry, face code] at a hit `y` (world height of the hit point): its one colour, or its
 * head from PLANT_COLORS `from` blocks above the plant's foot up (a double plant's upper half counts from 1; the
 * sunflower's upper half seen on its east face is all head — its face looks east), its stem below.
 * @param {CaptureJob} job @param {TypeInfo} ti @param {string} typeId @param {Vec3} loc @param {string} face @param {number} y
 * @returns {readonly number[]}
 */
function plantPick(job, ti, typeId, loc, face, y) {
    const p = /** @type {NonNullable<TypeInfo["plant"]>} */ (ti.plant);
    if (p.all) return p.all;
    let h = y - loc.y;
    if (/** @type {number} */ (p.from) > 1 - 1e-9 || p.tall) {
        if (upperHalf(job, typeId, loc)) h += 1;
    }
    if (p.east && face === "East" && h >= 1) return /** @type {readonly number[]} */ (p.head);
    return /** @type {readonly number[]} */ (h >= /** @type {number} */ (p.from) ? p.head : p.stem);
}

/**
 * materials: the depth code a leaf pick keys on: the word's own where the frame's haze reaches it, else −1 (one pick for
 * every haze-free depth). @param {CaptureJob} job @param {number} dc
 */
function hazeKey(job, dc) {
    const light = job.pickLight;
    return light !== null && fogFraction(light.env, depthDistance(dc)) > 0 ? dc : -1;
}
/**
 * materials: a tinted leaf's [entry, face code, light, haze key] — the game's leaf of that tint, texture and face (tint ×
 * LEAF_TEXTURE × LEAF_SHADE), nearest among the choices green at the light `lv` in the frame's light and under its haze
 * at the depth code `dc` (greenAt: the light the word stores, so the trees read green on every face in daylight, rain, at
 * dusk, at night and in the shade, and in the rain's fog — the owner's decision); once per job for a tint, kind, face,
 * light and hazed depth.
 * @param {CaptureJob} job @param {RGB} tint 0..255 @param {readonly number[]} texture LEAF_TEXTURE of the kind
 * @param {number} fc the code of the face struck @param {number} lv the packed light the pick must be green at
 * @param {number} hz the haze key (hazeKey: the depth code, or −1 where no haze reaches)
 * @returns {readonly number[]}
 */
function leafPick(job, tint, texture, fc, lv, hz) {
    const key = tint[0] + "," + tint[1] + "," + tint[2] + "|" + texture[0] + "," + texture[1] + "," + texture[2] + "|" + fc + "|" + lv + "|" + hz;
    let pick = job.picks.get(key);
    if (pick === undefined) {
        const k = LEAF_SHADE[fc];
        // green at its light in the frame's light and haze — or, under a water surface or behind a tinting glass
        // (DAYLIGHT_PICK), the daylight pick (it is mixed or tinted into another entry, which develop draws)
        const day = lv === DAYLIGHT_PICK;
        const [a, code] = nearestMaterial([tint[0] * texture[0] * k, tint[1] * texture[1] * k, tint[2] * texture[2] * k], FLAG_FOLIAGE,
            day ? FULL_LIGHT : lv, false, day ? null : job.pickLight, hz < 0 ? 0 : hz);
        pick = [a, code, lv, hz];
        job.picks.set(key, pick);
    }
    return pick;
}

/**
 * materials: an azalea leaf's [entry, face code, light, haze key] — the game's face (GREEN_LEAVES), nearest among the
 * choices green at the light `lv` in the frame's light and haze (greenAt, as a tinted leaf's: the owner's decision); once
 * per job for a kind, face, light and hazed depth.
 * @param {CaptureJob} job @param {string} typeId @param {readonly number[]} target the game's face, 0..255
 * @param {number} fc the code of the face struck @param {number} lv the packed light the pick must be green at
 * @param {number} hz the haze key (hazeKey)
 * @returns {readonly number[]}
 */
function greenLeafPick(job, typeId, target, fc, lv, hz) {
    const key = "g|" + typeId + "|" + fc + "|" + lv + "|" + hz;
    let pick = job.picks.get(key);
    if (pick === undefined) {
        const day = lv === DAYLIGHT_PICK;
        const [a, code] = nearestMaterial(target, FLAG_FOLIAGE, day ? FULL_LIGHT : lv, false, day ? null : job.pickLight, hz < 0 ? 0 : hz);
        pick = [a, code, lv, hz];
        job.picks.set(key, pick);
    }
    return pick;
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
    if (job.bySurface) return copySurface(job, k, i, j, job.stats.casts >= job.castsMost);
    const words = job.words, src = /** @type {Int32Array} */ (job.src);
    const ia = i & 1 ? i - 1 : i, ib = i & 1 ? i + 1 : i, ja = j & 1 ? j - 1 : j, jb = j & 1 ? j + 1 : j;
    let n = 0, v = 0, s = 0, first = 0;
    for (let jj = ja; jj <= jb; jj += 2) {
        if (jj >= job.h) continue;
        for (let ii = ia; ii <= ib; ii += 2) {
            if (ii >= w) continue;
            const q = jj * w + ii;
            if (n === 0) {
                first = q;
                v = words[q];
                s = src[q];
            } else if (words[q] !== v || src[q] !== s) return false;
            n++;
        }
    }
    if (n < 2) return false;
    if (job.rec && !sameShape(job, i, j, first)) return false;
    words[k] = v;
    src[k] = s;
    if (job.rec) copyRecord(job.rec, k, first);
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

// ── the record of a pixel (surface.js) and the plug-ins' calls ──────────────────────────────────────────────

/** Equal words are not enough where a shape was carved (a part, a cell of its own): the neighbours must then see the same surface. */
function sameShape(job, i, j, first) {
    const rec = job.rec, id = rec.sid[first], q = rec.surfaces[id];
    if (q.kind !== KIND_BLOCK || (q.part === 0 && q.cell === null)) return true;
    const w = job.w, ib = i & 1 ? i + 1 : i, jb = j & 1 ? j + 1 : j;
    for (let jj = j & 1 ? j - 1 : j; jj <= jb; jj += 2) if (jj < job.h) for (let ii = i & 1 ? i - 1 : i; ii <= ib; ii += 2) if (ii < w && rec.sid[jj * w + ii] !== id) return false;
    return true;
}

/** Copies one pixel's record. */
function copyRecord(rec, k, q) {
    rec.sid[k] = rec.sid[q]; rec.over[k] = rec.over[q]; rec.light[k] = rec.light[q];
    if (rec.extra !== null) rec.extra[k] = rec.extra[q];
}

/** The surface of a struck glass or water: its own entry in the table (shapes and tags do not apply to it). */
function layerSurface(job, typeId, ti, loc, face, t, d, tint) {
    const dir = DIR_OF[face] ?? 0, o = job.origin, e = ti.entry;
    return surfaceId(job.rec, KIND_BLOCK, typeId, dir, snapPlane(planeOf(dir, o.x + d.x * t, o.y + d.y * t, o.z + d.z * t)), 0, 0, e ? e.albedo : MID_GREY, faceCode(face), ti.flags, ti.heat, tint, null, -1, -1, job.ox, job.oy, job.oz);
}
/** What is in front of a pixel, or 0. */
function overOf(job, glass, water, t, d, albedo, fc, flags) {
    const g = glass && glass.t < t ? layerSurface(job, glass.typeId, glass.ti, glass.loc, glass.face, glass.t, d, glass.tint ? glass.rgb : null) : 0;
    const w = water && water.t <= t ? layerSurface(job, water.typeId, typeInfoOf(job, water.typeId), water.loc, water.face, water.t, d, water.rgb) : 0;
    return g || w ? overId(job.rec, g, w, albedo, fc, flags) : 0;
}

/** A tag of the surfaces plug-in: asked once per cell, face and part. */
function tagOf(job, H) {
    let p = job.painters.get(H.typeId);
    if (p === undefined) { p = tagger(H.typeId); job.painters.set(H.typeId, p); }
    if (p === null) return 0;
    const c = H.cell, dx = c.x - job.ox + CELL_SPAN, dy = c.y - job.oy + CELL_SPAN, dz = c.z - job.oz + CELL_SPAN, key = (((dx * 1024 + dy) * 1024 + dz) * 8 + H.dir) * 32 + (H.part & 31);
    let v = job.tags.get(key);
    if (v === undefined) { job.stats.tagCalls++; v = p(H) | 0; job.tags.set(key, v); }
    return v;
}

/** A block hit: its surface (before the layers), the layers with 0.2.1's mixed colour, the light. The same face of the same cell as the pixel before: at once. */
function recordBlock(job, k, i, j, hit, typeId, loc, face, t, ti, shaped, albedo, fc, flags, seenAlbedo, seenFc, seenFlags, lv, glass, water, d, casts) {
    const rec = job.rec, o = job.origin, H = job.hit, out = H.out, L = job.lastBlock, dir = shaped ? out.dir : DIR_OF[face] ?? 0, lit = job.air !== null && job.air.light !== undefined;
    const plane = shaped ? snapPlane(out.plane) : snapPlane(planeOf(dir, o.x + d.x * t, o.y + d.y * t, o.z + d.z * t)), part = shaped ? out.part : 0;
    let id;
    if (L.id > 0 && !shaped && L.x === loc.x && L.z === loc.z && L.y === loc.y && L.dir === dir && L.plane === plane && L.albedo === albedo && L.fc === fc && L.type === typeId) {
        id = L.id;
        if (lit) { H.set(hit, typeId, loc, dir, t, d, i, j, casts); H.plane = plane; H.part = 0; H.lv = lv; }
    } else {
        if (lit || job.surfaces !== null) { H.set(hit, typeId, loc, dir, t, d, i, j, casts); H.plane = plane; H.part = part; H.lv = lv; }
        const tag = job.surfaces === null ? 0 : tagOf(job, H), n = rec.surfaces.length;
        id = surfaceId(rec, KIND_BLOCK, typeId, dir, plane, part, tag, albedo, fc, flags, ti.heat, null, shaped && out.cell ? [loc.x, loc.y, loc.z] : null, -1, -1, job.ox, job.oy, job.oz);
        if (rec.surfaces.length !== n && (ti.biomeTinted || ti.groundTinted)) {
            const te = tintEntry(job, hit, typeId, loc);
            rec.surfaces[id].tint = ti.groundTinted ? te.tint >= 0 ? albedoRgb(te.tint) : null : te.rgb;
        }
        if (shaped) L.id = 0; else { L.id = id; L.x = loc.x; L.y = loc.y; L.z = loc.z; L.dir = dir; L.plane = plane; L.albedo = albedo; L.fc = fc; L.type = typeId; }
    }
    rec.sid[k] = id;
    rec.over[k] = glass === null && water === null ? 0 : overOf(job, glass, water, t, d, seenAlbedo, seenFc, seenFlags);
    rec.light[k] = lit ? lightHook(job, H, rec.surfaces[id], water !== null && water.t < t) : lv;
}
/** The air plug-in's light value (0..65535) of a hit; `under`: it is seen through a water surface (H.lv is then the surface's light, as in 0.2.1). */
function lightHook(job, H, s, under) {
    job.stats.lightCalls++;
    H.under = under;
    return job.air.light(H, s) & 65535;
}
/** The water itself: no surface behind it. */
function recordWater(job, k, i, j, albedo, fc, flags, lv, glass, water, d, casts) {
    const rec = job.rec, H = job.hit;
    rec.sid[k] = 0;
    rec.over[k] = overOf(job, glass, water, water.t, d, albedo, fc, flags);
    H.set(water.hit, water.typeId, water.loc, DIR_OF[water.face] ?? 0, water.t, d, i, j, casts);
    H.lv = lv; H.part = 0;
    rec.light[k] = job.air?.light ? lightHook(job, H, rec.surfaces[rec.overs[rec.over[k]].water], false) : lv;
}
/** An entity: the part struck, in the model's own frame. */
function recordEntity(job, k, box, b, mp, dir, albedo0, fc0, albedo, fc, flags, lv, glass, water, t, d) {
    const rec = job.rec, o = job.origin, m = box.model;
    let plane;
    if (m && mp >= 0) { const q = m.parts[mp]; plane = [q.max.y, q.min.y, q.min.z, q.max.z, q.max.x, q.min.x][dir]; } else plane = [box.max.y, box.min.y, box.min.z, box.max.z, box.max.x, box.min.x][dir];
    const part = m && mp >= 0 && box.defs && box.defs[mp][7] !== undefined ? box.defs[mp][7] : mp < 0 ? 0 : mp;
    rec.sid[k] = surfaceId(rec, KIND_ENTITY, box.typeId, dir, plane, part, 0, albedo0, fc0, box.flags, box.heat, null, null, b, m ? mp : -1, job.ox, job.oy, job.oz);
    rec.over[k] = glass === null && water === null ? 0 : overOf(job, glass, water, t, d, albedo, fc, flags);
    rec.light[k] = lv;
}
/** Sky (0) or a haze entry. */
function recordNone(job, k, id, glass, d) {
    const rec = job.rec;
    rec.sid[k] = id; rec.light[k] = 0;
    rec.over[k] = glass && glass.tint ? overOf(job, glass, null, Infinity, d, 0, 0, FLAG_GLASS) : 0;   // a tinting glass before the sky is kept: 0.2.1 loses it
}
/** The light of a hit a shape made: the cell just in front of that place (it can be the block's own cell), else 0.2.1's rule. */
function shapedLight(job, d, t, glass, loc, n) {
    const o = job.origin, m = DIR_NORMAL[job.hit.out.dir], s = m[0] * d.x + m[1] * d.y + m[2] * d.z > 0 ? -0.02 : 0.02;
    const v = lightAt(job, Math.floor(o.x + d.x * t + m[0] * s), Math.floor(o.y + d.y * t + m[1] * s), Math.floor(o.z + d.z * t + m[2] * s), loc.x, loc.y, loc.z);
    return v !== 0 ? v : hitLight(job, d, t, glass, loc, n);
}
/** The air plug-in's extra number per traced pixel (0: nothing): a reflection's surface, what it wants to keep. Returns the casts it made. */
function extraPlane(job, k, i, j, d) {
    const rec = job.rec, c0 = job.stats.extraCasts, H = job.hit;
    H.d = d; H.i = i; H.j = j; H.k = k;
    const v = job.air.extra(H, rec) & 65535;
    if (v !== 0 && rec.extra === null) rec.extra = new Uint16Array(job.total);
    if (rec.extra !== null) rec.extra[k] = v;
    const n = job.stats.extraCasts - c0;
    job.stats.casts += n;
    return n;
}

/**
 * The other copy rule (copy "surface"): the grid neighbours (at least two) agree on the surface and on what is in front of it. The pixel then has its own
 * place on that surface, so its own light (read for its cell, cached) and distance. Pixels seen through glass or water agree on the word as well.
 */
function copySurface(job, k, i, j, forced = false) {
    const w = job.w, rec = job.rec, words = job.words;
    const ia = i & 1 ? i - 1 : i, ib = i & 1 ? i + 1 : i, ja = j & 1 ? j - 1 : j, jb = j & 1 ? j + 1 : j;
    if (forced) { for (const q of [ja * w + ia, ja * w + ib, jb * w + ia, jb * w + ib]) if ((q !== ja * w + ib || ib < w) && (q !== jb * w + ib || ib < w) && q < job.total && copyFrom(job, k, i, j, q)) { job.stats.forced++; return true; } return false; }
    if (ib >= w || jb >= job.h) return false;   // on the rim the neighbours of one side alone say nothing: every second pixel there was the one before it
    let n = 0, first = 0;
    for (let jj = ja; jj <= jb; jj += 2) {
        for (let ii = ia; ii <= ib; ii += 2) {
            const q = jj * w + ii;
            if (n === 0) first = q;
            else if (rec.sid[q] !== rec.sid[first] || rec.over[q] !== rec.over[first] || (rec.extra !== null && rec.extra[q] !== rec.extra[first]) || (rec.over[q] !== 0 && (job.lean && rec.overs[rec.over[q]].water !== 0 ? rec.light[q] !== rec.light[first] : words[q] !== words[first]))) return false;
            n++;
        }
    }
    return n >= 2 && copyFrom(job, k, i, j, first);
}
/** Pixel k takes the surface of pixel `first`, with its own place on it and its own light. false: its ray does not meet that surface. */
function copyFrom(job, k, i, j, first) {
    const rec = job.rec, src = job.src, words = job.words, st = job.stats, id = rec.sid[first], s = rec.surfaces[id];
    if (rec.over[first] === 0 && s.kind === KIND_BLOCK) {
        const o = job.origin, d = rayDir(job.cam, i, j), p = job.point;
        if (!pointOn(s, o, d, job.pix, p, rec.entities)) return false;
        const m = DIR_NORMAL[s.dir], sg = m[0] * d.x + m[1] * d.y + m[2] * d.z > 0 ? -0.02 : 0.02;
        const x = Math.floor(p.x + m[0] * sg), y = Math.floor(p.y + m[1] * sg), z = Math.floor(p.z + m[2] * sg);
        let lv = lightAt(job, x, y, z, p.cx, p.cy, p.cz);
        if (lv === 0) lv = rec.light[first] & 255;
        if (job.air?.light) {
            const H = job.hit;
            H.set(null, s.type, { x: p.cx, y: p.cy, z: p.cz }, s.dir, p.t, d, i, j, 0);
            H.lv = lv; H.part = s.part; H.plane = s.plane;
            rec.light[k] = lightHook(job, H, s, false);
        } else rec.light[k] = lv;
        words[k] = packWord(KIND_BLOCK, s.albedo, lv, s.heat, s.fc, depthCode(p.t), s.flags);
    } else { words[k] = words[first]; rec.light[k] = rec.light[first]; }
    rec.sid[k] = id; rec.over[k] = rec.over[first];
    if (rec.extra !== null) rec.extra[k] = rec.extra[first];
    const c = src[first];
    src[k] = c;
    if (c > 0) { job.counts[c - 1].px++; st.blocks++; } else if (c < 0) { job.boxes[-c - 1].px++; st.entities++; } else if (words[k] === SKY_WORD) st.sky++; else st.haze++;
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

    let from = o, at = 0, liquids = true, casts = 0, glassOut = false, again = 0;
    let may = job.shapes === null || job.shapes === undefined ? Infinity : allowance(job);
    let exclude = may > 0 ? NO_TYPES : job.thin; // never mutated: a re-cast builds a new list (the job's own list of glass when it is alone)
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
    let shaped = false;   // the final hit is the shapes plug-in's (job.hit.out)
    let passed = false;   // this cast starts just behind a cell a shape let the ray through
    let missed = false; // a clean miss (undefined): may be sky; anything else unresolved is haze

    for (;;) {
        if (casts >= job.maxHops) { st.hopLimit++; break; }   // the job's own limit (MAX_HOPS unless a plug-in asks for more)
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
        // behind the first glass the whole family is left out. 0.2.1 names all its 73 types with every such ray, and the engine reads the list anew each
        // time (1.26.66.1: 100 us a ray against 20 without a list, 22 with one name). Named here are the types this photo has met: a ray that strikes another one adds it and is cast again, to the same end
        if (glassOut && inGlassFamily(typeId)) {
            again++; casts--;
            job.glassMet = job.glassMet.concat([typeId]);
            exclude = exclude.concat([typeId]);
            continue;
        }
        // a ray without liquids that meets nothing before its end names the water it ran through (BDS 1.26.71.1): no bottom. 0.2.1 takes it for the eye's own
        // cell and goes on cell by cell, up to its limit of casts
        if (job.waterStop && !liquids && typeInfoOf(job, typeId).water) break;
        let face = hit.face, met = -1;
        // behind a passed cell the ray starts inside the next one: a block that fills that place is answered at the face the ray LEAVES by (F23). It was
        // entered through the cell's own face, where the ray came in
        if (passed) {
            passed = false;
            if (loc.x === Math.floor(from.x) && loc.y === Math.floor(from.y) && loc.z === Math.floor(from.z)) {
                const m = NORMALS[face], e = m.x * d.x + m.y * d.y + m.z * d.z > 0 ? cellSpan(o, d, loc) : null;
                if (e !== null) { face = e.face; met = Math.max(0, e.tIn); }
            }
        }
        // the ray origin's own cell returned at its exit face (an eye inside leaves, F23): go on from the exit point. The
        // hit face tells it — faceLocation can't (F49) — and a partial shape hit from inside is struck on a face it enters
        if (met < 0 && loc.x === Math.floor(from.x) && loc.y === Math.floor(from.y) && loc.z === Math.floor(from.z)) {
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
        const told = hit.faceLocation, t = met >= 0 ? met : hitDistance(o, d, loc, face, told, at);   // read once: a shape handler wants it too
        const ti = typeInfoOf(job, typeId);
        if (ti.shape !== null) {
            // what the ray really meets in this cell: as the engine says, another hit, or nothing (then on from where the ray leaves the cell)
            const H = job.hit;
            H.set(hit, typeId, loc, DIR_OF[face] ?? 0, t, d, i, j, casts);
            H.told = met >= 0 ? null : told;   // the engine's faceLocation; null: the ray began inside the thing's box, no face of it was struck
            st.shapeCalls++;
            const r = ti.shape.hit(H, H.out);
            if ((r === PASS || r === SKIP) && casts < job.maxHops) {   // this ray's part is used up: on without any thin thing
                if (!job.thin.includes(typeId)) job.thin = job.thin.concat([typeId]);
                if (--may < 0) { st.shapePasses++; st.thinCut++; exclude = both(exclude, job.thin); continue; }
            }
            if (r === PASS && casts < job.maxHops) {
                st.shapePasses++;
                const go = cellSpan(o, d, loc);
                if (go === null) break;
                at = Math.max(at, go.tOut) + EXIT_STEP;
                from = along(o, d, at);
                passed = true;
                continue;
            }
            if (r === SKIP && casts < job.maxHops) {
                st.shapePasses++;
                if (!exclude.includes(typeId)) exclude = exclude.concat([typeId]);
                continue; // from the same origin
            }
            if (r === PASS || r === SKIP) st.passLimit++;   // no cast left for it: the engine's hit stands
            if (r === HIT) { st.shapeHits++; hitF = hit; typeF = typeId; locF = loc; faceF = DIR_NAME[H.out.dir]; infoF = ti; tF = H.out.t; shaped = true; break; }
        }
        if (ti.glassLayer) {
            if (!glass) glass = { t, rgb: /** @type {RGB} */ (ti.rgb), tint: ti.tint, typeId, loc, face, ti };
            if (!glassOut) {
                glassOut = true;
                if (!job.glassMet.includes(typeId)) job.glassMet = job.glassMet.concat([typeId]);
                exclude = exclude.length ? exclude.concat(job.glassMet) : job.glassMet;
            }
            continue; // from the same origin
        }
        if (ti.invisible || (job.plantPass && ti.cover < 1 && casts < job.maxHops &&
            (t < PLANT_NEAR || plantOpen(o, d, t, loc, face, ti.cover, job.alongZ)))) {
            if (!exclude.includes(typeId)) exclude = exclude.concat([typeId]);
            continue; // from the same origin
        }
        if (ti.water && liquids) {
            // water: only air → water is ever hit (F23); look for the bottom without liquids, ≤ WATER_DEPTH below
            at = t + EXIT_STEP;
            from = along(o, d, at);
            const te = tintEntry(job, hit, typeId, loc);
            water = { t, end: at + job.waterDepth, rgb: te.rgb ?? /** @type {RGB} */ (ti.rgb), hit, typeId, loc, face, te };
            liquids = false;
            continue;
        }
        hitF = hit; typeF = typeId; locF = loc; faceF = face; infoF = ti; tF = t;
        break;
    }
    st.casts += casts + again;
    if (casts > 1) st.hops += casts - 1;

    // how far an entity may be and still win: the block hit, the water's reach, or the ray's reach
    const tMax = hitF ? tF : water ? Math.min(water.end, reachD) : reachD;
    // entities: the nearer of block and entity wins (a tie goes to the block); only the boxes whose screen rectangle
    // holds this pixel (O5), in their order
    let best = -1, bestT = tMax, bestFace = "Up", bestAlbedo = -1, bestPart = -1, bestDir = 0;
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
            const mh = rayModelPart(m, o, d, bestT);
            if (mh && mh.t < bestT) { best = b; bestT = mh.t; bestFace = mh.face; bestAlbedo = mh.albedo; bestPart = mh.mp; bestDir = mh.dir; }
        } else {
            const bh = rayBox(o, d, box.min, box.max, bestT);
            if (bh && bh.t < bestT) { best = b; bestT = bh.t; bestFace = bh.face; bestAlbedo = -1; bestPart = -1; bestDir = DIR_OF[bh.face]; }
        }
    }

    const layered = glass !== null || water !== null || job.uw;
    let word, s = 0;
    if (best >= 0) {
        const box = job.boxes[best];
        let albedo = bestAlbedo >= 0 ? bestAlbedo : box.albedo, fl = 0, fc = faceCode(bestFace), surface = false;
        if (layered) {
            if (job.materials) {
                const seen = throughLayersMat(job, albedo, box.flags, fc, bestT, glass, water, true);
                albedo = seen.albedo;
                fl = seen.flags;
                fc = seen.fc;
                surface = seen.surface;
            } else {
                const seen = throughLayers(job, albedo, bestT, glass, water);
                albedo = seen.albedo;
                fl = seen.flags;
            }
        }
        const c = box.center;
        const lv = surface ? surfaceLight(job, d, glass, /** @type {WaterLayer} */ (water)) : lightAt(job, Math.floor(c.x), Math.floor(c.y), Math.floor(c.z),
            Math.floor(o.x + d.x * bestT), Math.floor(o.y + d.y * bestT), Math.floor(o.z + d.z * bestT));
        word = packWord(KIND_ENTITY, albedo, lv, box.heat, fc, depthCode(bestT), box.flags | fl);
        box.px++;
        if (box.first < 0 || k < box.first) box.first = k;
        st.entities++;
        s = -(best + 1);
        if (job.rec) recordEntity(job, k, box, best, bestPart, bestDir, bestAlbedo >= 0 ? bestAlbedo : box.albedo, faceCode(bestFace), albedo, fc, box.flags | fl, lv, glass, water, bestT, d);
    } else if (hitF) {
        const ti = /** @type {TypeInfo} */ (infoF), entry = ti.entry;
        const n = NORMALS[faceF] ?? NORMALS.Up;
        let albedo, flags = 0, code = -1; // code: the face code a materials choice brings with its entry (−1: none)
        let own = -1; // the hit's own light, once read (a tinted leaf's or an azalea's pick needs it before the word is packed)
        if (!entry) {
            if (!job.unknownSeen.has(typeF)) { job.unknownSeen.add(typeF); st.unknown.push(typeF); }
            const te = tintEntry(job, hitF, typeF, locF);
            if (te.gen < 0) te.gen = te.rgb ? nearestGeneral(te.rgb) : MID_GREY;
            albedo = te.gen;
        } else {
            albedo = entry.top !== undefined && faceF === "Up" ? entry.top : entry.albedo;
            // materials: the block's texture entry for the face struck (null: as below — the grass block's top keeps its tint)
            const m = ti.mat !== null ? ti.mat[faceF === "Up" ? 0 : faceF === "Down" ? 2 : 1] : null;
            if (m !== null) albedo = m;
            else if (ti.byState) albedo = stateAlbedo(job, hitF, locF, ti);
            else if (ti.plant !== null) {
                const pick = plantPick(job, ti, typeF, locF, faceF, o.y + d.y * tF);
                albedo = pick[0];
                code = pick[1];
            } else if (ti.leaf !== null) {
                const pick = ti.leaf[faceCode(faceF)];
                albedo = pick[0];
                code = pick[1];
            } else if (ti.greenLeaf !== null) {
                // an azalea: as a tinted leaf, the pick green at the light the word stores (its own, read here once), or
                // its daylight pick under a water surface or behind a tinting glass; per type by the code of the face struck
                const mixed = (water !== null && water.t < tF) || (glass !== null && glass.tint && glass.t < tF);
                if (!mixed) own = hitLight(job, d, tF, glass, locF, n);
                const lit = mixed ? DAYLIGHT_PICK : own, hz = mixed ? -1 : hazeKey(job, depthCode(tF));
                const f = faceCode(faceF), cache = (ti.greenPicks ??= [null, null, null, null]);
                let pick = cache[f];
                if (pick === null || pick[2] !== lit || pick[3] !== hz) pick = cache[f] = greenLeafPick(job, typeF, ti.greenLeaf[f], f, lit, hz);
                albedo = pick[0];
                code = pick[1];
            } else if (ti.biomeTinted) {
                const te = tintEntry(job, hitF, typeF, locF);
                if (te.rgb) {
                    if (ti.leafTexture !== null) {
                        // the pick stays green at the light the word stores: the hit's own, read here once (the word
                        // takes it); a leaf under a water surface or behind a tinting glass is mixed or tinted into
                        // another entry — its daylight pick goes in (DAYLIGHT_PICK)
                        const mixed = (water !== null && water.t < tF) || (glass !== null && glass.tint && glass.t < tF);
                        const plain = mixed || job.lean;
                        if (!plain) own = hitLight(job, d, tF, glass, locF, n);
                        const lit = plain ? DAYLIGHT_PICK : own, hz = plain ? -1 : hazeKey(job, depthCode(tF));
                        // per cell by the code of the face struck (the job's map is keyed by tint, kind, face and light)
                        const f = faceCode(faceF), cell = (te.leaf ??= [null, null, null, null]);
                        let pick = cell[f];
                        if (pick === null || pick[2] !== lit || pick[3] !== hz) pick = cell[f] = leafPick(job, te.rgb, ti.leafTexture, f, lit, hz);
                        albedo = pick[0];
                        code = pick[1];
                    } else {
                        if (te.tint < 0) te.tint = tintOnce(te.rgb);
                        albedo = te.tint;
                    }
                }
            } else if (ti.groundTinted) {
                // the ground's grass tint, never its own map_color (BDS 1.26.70.3: the untinted PLANT colour, method None);
                // materials: sugar cane in its own colour against that tint (REEDS_TEXTURE)
                const te = tintEntry(job, hitF, typeF, locF);
                if (te.tint < 0) {
                    const g = groundTint(job, locF, typeF);
                    if (ti.reeds) [te.tint, te.code] = nearestMaterial([g[0] * REEDS_TEXTURE[0], g[1] * REEDS_TEXTURE[1], g[2] * REEDS_TEXTURE[2]], ti.flags);
                    else te.tint = nearestTint(g);
                }
                albedo = te.tint;
                if (te.code >= 0) code = te.code;
            }
            flags = ti.flags;
        }
        // biomeTints: the grass sprites lit like the ground, a tinted leaf's east/west faces like its north/south ones;
        // materials: a choice's own face code, sand's sides shaded flatter (SAND_FACES)
        let fc = code >= 0 ? code : ti.sprite ? 0 : ti.tintedLeaf ? LEAF_FACES[faceCode(faceF)] : ti.sandFaces ? SAND_FACES[faceCode(faceF)] : faceCode(faceF);
        let fl = 0, surface = false;
        const albedo0 = albedo, fc0 = fc;   // the hit's own colour, before what is in front of it
        if (shaped) own = shapedLight(job, d, tF, glass, locF, n);
        if (layered) {
            if (job.materials) {
                const seen = throughLayersMat(job, albedo, flags, fc, tF, glass, water, false);
                albedo = seen.albedo;
                fl = seen.flags;
                fc = seen.fc;
                surface = seen.surface;
            } else {
                const texture = job.biomeTints && (flags & FLAG_FOLIAGE) !== 0 && albedo >= ALBEDO_TINT_START && albedo <= TINT_RAMP_END;
                const seen = throughLayers(job, albedo, tF, glass, water, false, texture);
                albedo = seen.albedo;
                fl = seen.flags;
            }
        }
        const lv = surface ? surfaceLight(job, d, glass, /** @type {WaterLayer} */ (water))
            : own >= 0 ? own : hitLight(job, d, tF, glass, locF, n);
        word = packWord(KIND_BLOCK, albedo, lv, ti.heat, fc, depthCode(tF), flags | fl);
        st.blocks++;
        // a water-path pixel counts as water
        const counted = water && water.t < tF ? countBlock(job, water.typeId, water.hit, k) : countBlock(job, typeF, hitF, k);
        s = counted.sid + 1;
        if (job.rec) recordBlock(job, k, i, j, hitF, typeF, locF, faceF, tF, ti, shaped, albedo0, fc0, flags, albedo, fc, flags | fl, lv, glass, water, d, casts);
    } else if (water) {
        // the water itself: no bottom within WATER_DEPTH (or the re-cast threw)
        const te = water.te;
        let deepAlbedo, seen;
        if (job.lean) seen = { albedo: WATER_ENTRY, flags: (glass && glass.t < water.t ? FLAG_GLASS : 0) | FLAG_WATER };
        else if (job.materials) {
            // materials: the game's water colour (waterColor), stored as the nearest mixable entry; a tinting glass above
            // the water multiplies it
            let c = waterColor(water.rgb);
            const g = glass && glass.t < water.t ? glass : null;
            if (g && g.tint) c = glassTint(c, g.rgb);
            seen = { albedo: nearestGeneral(c), flags: (g ? FLAG_GLASS : 0) | FLAG_WATER };
        } else {
            if (te.rgb === null || te.rgb !== water.rgb) {
                deepAlbedo = nearestAlbedo(water.rgb[0], water.rgb[1], water.rgb[2], ALBEDO_WATER_START, WATER_RAMP_END);
            } else {
                if (te.deep < 0) te.deep = nearestAlbedo(water.rgb[0], water.rgb[1], water.rgb[2], ALBEDO_WATER_START, WATER_RAMP_END);
                deepAlbedo = te.deep;
            }
            seen = throughLayers(job, deepAlbedo, water.t, glass, water, true);
        }
        const lv = surfaceLight(job, d, glass, water);
        word = packWord(KIND_BLOCK, seen.albedo, lv, HEAT_AMBIENT, faceCode(water.face), depthCode(water.t), seen.flags);
        st.blocks++;
        s = countBlock(job, water.typeId, water.hit, k).sid + 1;
        if (job.rec) recordWater(job, k, i, j, seen.albedo, faceCode(water.face), seen.flags, lv, glass, water, d, casts);
    } else if (missed && d.y > SKY_MIN_DY) {
        word = SKY_WORD;
        st.sky++;
        if (job.rec) recordNone(job, k, 0, glass, d);
    } else {
        word = missed && reachD > HAZE_FAR_PAST ? FAR_HAZE_WORD : hazeWord(depthCode(reachD));
        st.haze++;
        if (job.rec) recordNone(job, k, hazeId(job.rec, (word >>> 4) & 31), glass, d);   // its depth code
    }
    job.words[k] = word;
    if (job.src) job.src[k] = s;
    st.pixels++;
    if (job.rec && job.air?.extra) casts += extraPlane(job, k, i, j, d);
    return casts + again;
}

// ── What stands thin or has holes, and the mobs ────────────────────────────────

/** Pixels up to this wide on the leaf, in blocks (a texel is 0.0625): about 7 blocks from the lens at 160x120, 11 at 240x180. */
const FINE = 0.07;
/** One face's holes, 16x16 texels, drawn here: clumps of one to three, over a quarter of the face; the edges fit the next block's. */
const HOLES = new Uint8Array(256);
{
    const r = rng(77);
    for (let n = 0; n < 34; n++) {
        const x = (r() * 16) | 0, y = (r() * 16) | 0;
        HOLES[y * 16 + x] = 1; if (r() < 0.7) HOLES[y * 16 + ((x + 1) & 15)] = 1; if (r() < 0.5) HOLES[((y + 1) & 15) * 16 + x] = 1;
    }
}
/** Whether a leaf's face has a hole at (u, v), each 0..1 along the face's sides. */
export const holeAt = (u, v) => HOLES[((v * 16) & 15) * 16 + ((u * 16) & 15)] === 1;
export const isLeaves = (typeId) => /_leaves(_flowered)?$/.test(typeId);

/** The handler's answer for a ray that strikes a leaf block (hit.js): PASS through a hole with air behind the block, else the engine's hit. */
function lace(h) {
    if (h.foot > FINE) return KEEP;
    const o = h.o, d = h.d, t = h.t, c = h.cell, dir = h.dir, x = o.x + d.x * t - c.x, y = o.y + d.y * t - c.y, z = o.z + d.z * t - c.z;
    if (!holeAt(dir === EAST || dir === WEST ? z : x, dir === UP || dir === DOWN ? z : y)) return KEEP;
    // the cell the ray comes to behind this one
    const tx = d.x > 0 ? (1 - x) / d.x : d.x < 0 ? -x / d.x : Infinity, ty = d.y > 0 ? (1 - y) / d.y : d.y < 0 ? -y / d.y : Infinity, tz = d.z > 0 ? (1 - z) / d.z : d.z < 0 ? -z / d.z : Infinity;
    const next = tx <= ty && tx <= tz ? h.typeAt(Math.sign(d.x), 0, 0) : ty <= tz ? h.typeAt(0, Math.sign(d.y), 0) : h.typeAt(0, 0, Math.sign(d.z));
    return next === "minecraft:air" ? PASS : KEEP;
}
const HANDLERS = new Map();
/** The thin things and the mobs of a photo: noted while the rays go, drawn when it is developed (compose.js). */
const SHAPES = {
    begin(job) {
        job.rec.shapes = createList(THIN_FAR, false);
        // the mobs are drawn later, so no ray looks for them; each is lit as the cell its middle stands in
        for (let j = 0; j < job.boxRows.length; j++) job.boxRows[j] = [];
        job.rec.entities.forEach((e, n) => { e.albedo = job.boxes[n]?.albedo; const x = (e.min.x + e.max.x) / 2, y = (e.min.y + e.max.y) / 2, z = (e.min.z + e.max.z) / 2, c = { x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) }; e.light = job.lightOf(c.x, c.y, c.z, c) & 255; });
    },
    of(typeId) {
        let h = HANDLERS.get(typeId);
        if (h === undefined) {
            const k = kindOf(typeId);
            h = isLeaves(typeId) ? { hit: lace } : k === null ? null : { hit: (q) => strike(q.job.rec.shapes, k, q) };
            HANDLERS.set(typeId, h);
        }
        return h;
    },
};
/** The blocks' tags (which way a log lies, a furnace looks): the capture asks for them only where there is a surfaces part. */
const SURFACES = Object.freeze({});

// ── A photo ────────────────────────────────────────────────────────────────────

/** Casts a pixel may cost, and how deep the water is looked through, in blocks. */
const PHOTO_HOPS = 12, PHOTO_WATER = 24;
/**
 * @param {CaptureParams & { air: import("./settings.js").AirOptions }} params today's, with w and h the setting's rays and air its options
 * @param {CaptureWorld} world
 */
export function createCapture(params, world) {
    const air = params.air;
    cornerLight.aim(params);
    // the leaves keep their own daylight colour: the finer codes hold a hue in any light, so the pick by the frame's light (sky) is not wanted
    return create({
        ...params, sky: undefined, copy: "surface", maxHops: PHOTO_HOPS, waterDepth: PHOTO_WATER, waterStop: true, rayLight: true, record: true, surfaces: SURFACES, shapes: SHAPES,
        air: { begin: (job) => cornerLight.begin(job, air), light: cornerLight.light, base: true, through: true },
    }, world);
}
/** What a finished job shot. The job keeps it: asked again, the same object comes back (the light's working state is gone after the first time). @param {any} job */
export function captureResult(job) {
    if (job.result === undefined) {
        const r = finish(job);
        cornerLight.end(job, r);
        job.result = { rec: r.rec, words: r.words, counters: { top: r.top, mobs: r.mobs, who: r.who }, stats: r.stats };
    }
    return job.result;
}
