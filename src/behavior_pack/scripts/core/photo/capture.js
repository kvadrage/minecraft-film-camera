// The capture of 0.3's photo: what a frame's rays struck, as a record of surfaces (surface.js) — which face of what, how it is lit and what lies before it —,
// the thin things and mobs that are drawn later (thin.js), and the 32-bit words the ground, the haze and IR read. The rules (hops, glass, water, light, the
// materials' colours) and their tables are core/capture_plan.js's, which keeps taking the frames of the old kind: how each was measured is told there
// (tests/unit/photo_capture.test.mjs holds the tables against each other). One path, no options: a change here is a change of every new photo. The world
// comes in as an adapter (CaptureWorld); no Minecraft imports.
import { rayCamera, rayDir, rayBox, rayExitCell, along, basisFromRotation, hitDistance, faceExitT, cellSpan } from "../raymath.js";
import { reach, cellSteps, chunkOf, landDrawn, CHUNK_SIZE, REACH_MAX } from "../reach.js";
import {
    hazeWord, depthCode, faceFromDirection, SKY_WORD, KIND_BLOCK, DEPTH_MAX,
    HEAT_COLD, HEAT_AMBIENT, HEAT_ORGANIC, HEAT_LIGHT, HEAT_HOT, FLAG_WATER, FLAG_GLASS, FLAG_EMISSIVE, FLAG_FOLIAGE,
} from "../pixel.js";
import { blockColor, blockIdsV1 } from "../../data/block_colors_v1.js";
import { modelOf, placeModel } from "../mobmodels.js";
// entries are chosen by the colours develop gives them (textureColor, FACE_SHADE, the levels)
import { FACE_SHADE, WARM_TINT, textureColor, levelIndex, LEVELS, brightness } from "../develop.js";
import {
    ALBEDO_V1, nearestAlbedo, ALBEDO_MAP_COUNT, ALBEDO_TINT_START, ALBEDO_TINT_COUNT, ALBEDO_WATER_START,
    ALBEDO_WATER_COUNT,
} from "../../data/albedo_v1.js";
import { entityColor, DEFAULT_ENTITY_COLOR, ALBEDO_DYE_START, ALBEDO_ARMOR, ALBEDO_PLAYER_START, ALBEDO_PLAYER_COUNT } from "../../data/entity_colors_v1.js";
import { createRecord, surfaceId, hazeId, landId, overId, pointOn, createPoint, rayModelPart, planeOf, snapPlane, UP, DOWN, EAST, WEST, DIR_OF, DIR_NORMAL } from "./surface.js";
import { createHit } from "./hit.js";
import { KEEP, PASS, SKIP, rng, GLASS_DARKEN, MATERIAL_BLOCKS, LEAF_TEXTURE, LEAF_SHADE, PHOTO_WATER } from "./looks.js";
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
 *   getBlockFromRay: (location: Vec3, direction: Vec3, options: CastOptions, near?: number) => RayHit | undefined,
 *   isChunkLoaded: (location: Vec3) => boolean,
 *   getLightLevel: (location: Vec3) => number,
 *   getSkyLightLevel: (location: Vec3) => number,
 *   mapColor?: (hit: RayHit) => RGB01 | undefined,
 *   blockName?: (hit: RayHit) => string | undefined,
 *   blockState?: (hit: RayHit, name: string) => unknown,
 *   tintAt?: (location: Vec3) => { typeId: string, tinted?: RGB01 } | undefined,
 *   blockAt?: (location: Vec3) => { typeId: string, getState: (name: string) => string | number | boolean | undefined } | undefined,
 * }} CaptureWorld
 *   mapColor: the biome tint of a struck block (its map_color); blockName: its localization key (the header's `top`); blockState: a state of a struck
 *   block, asked for any thing that is drawn by its states; tintAt: the block at a cell and its map_color tintedColor (the ground under tall grass, sugar cane);
 *   blockAt: the block of a cell beside a struck one (hit.js): air is an answer (minecraft:air), undefined: not known (outside the build height, not
 *   loaded, refused). Without it a fence joins nothing and leaves have no holes. faceLocation must come through as the engine gives it (F49: thin.js).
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
 *   is turned by (without it the entity stays one box).
 */
/**
 * @typedef {{
 *   origin: Vec3, basis?: Basis, yaw?: number, pitch?: number,
 *   w: number, h: number, vfov: number, aspect?: number, maxReach?: number, landReach?: number,
 *   heightRange?: { min: number, max: number },
 *   entities?: EntitySnap[],
 *   air: { softFoot: number, levels: boolean, guess: boolean },
 *   sky?: { tod?: number, wx?: string },
 * }} CaptureParams
 *   origin: the eye or the telephoto location; basis (core/raymath.js), else yaw/pitch from getRotation(); w, h: the setting's rays (settings.js);
 *   vfov: the FOV actually set (degrees); aspect: tan(h/2)/tan(v/2), default w/h; maxReach: 96; landReach: how far a ray goes on only to learn
 *   whether land is there (core/reach.js LAND_REACH, LAND_CHUNKS), default not at all; heightRange: the dimension's build height (max
 *   exclusive) for the sky rule and the chunk probe's y; air: the setting's (corner_light.js); sky: the header's hour and weather, for the light
 *   that hides under the sky's at night. Other fields are not read: the old core's rule flags, uw and waterTint (no shutter is raised in water, F116).
 */
/**
 * @typedef {{
 *   min: Vec3, max: Vec3, albedo: number, key: string, player: boolean, mob: boolean, px: number, first: number,
 *   model: import("../mobmodels.js").PlacedModel | null, eyeInside: boolean, i0: number, i1: number,
 *   typeId: string, yaw?: number, color?: number,
 * }} EntityBox
 *   min / max: the entity's AABB, or its placed model's world AABB; eyeInside: the origin lies in a model's AABB (its parts are tested without the
 *   AABB pre-test); i0 / i1: the columns of its screen rectangle (its rows are in the job's boxRows); px / first: the pixels that show it, the first one.
 */
/**
 * @typedef {{
 *   pixels: number, casts: number, hops: number, throws: number, hopLimit: number,
 *   sky: number, haze: number, land: number, blocks: number, entities: number, copied: number, forced: number,
 *   lightReads: number, lightHits: number, lightErrors: number, nearReads: number, stateReads: number,
 *   passes: number, passLimit: number, thinCut: number,
 *   reachMin: number, reachMax: number, unknown: string[],
 * }} CaptureStats
 *   casts: getBlockFromRay calls; hops: casts after a pixel's first; hopLimit: pixels that ran out of casts; entities: pixels that show a mob;
 *   land: rays that met land past their reach (its pixels count as haze); copied: pixels copied from their neighbours, forced: those copied only because the casts were spent (allowance); lightReads: adapter light reads
 *   (one getLightLevel + one getSkyLightLevel each); lightHits: cache hits; nearReads: blockAt calls, stateReads: states read; passes: thin things a
 *   ray went on through, passLimit: pixels that were let through no more of them, thinCut: pixels let through few, their thin things' share spent;
 *   unknown: block ids outside block_colors_v1, once each (the engine logs them once).
 */
/**
 * Everything the hit rules read from a block type, once per type.
 * @typedef {{ entry: BlockColor | undefined, glassLayer: boolean, invisible: boolean, water: boolean, rgb: RGB | null,
 *   tint: boolean, biomeTinted: boolean, flags: number, heat: number, cover: number,
 *   stateName: string | null, byState: ReadonlyArray<number> | null,
 *   groundTinted: boolean, sprite: boolean, tintedLeaf: boolean,
 *   mat: readonly (number | null)[] | null, plant: (typeof PLANT_COLORS)[string] | null, leaf: readonly (readonly number[])[] | null,
 *   leafTexture: readonly number[] | null, reeds: boolean, sandFaces: boolean,
 *   greenLeaf: readonly (readonly number[])[] | null, greenPicks: (readonly number[] | null)[] | null,
 *   lace: boolean, thin: any }} TypeInfo
 *   cover: the share of its cell a thin plant covers, 1 for every other type; stateName / byState: an own block whose colour follows one of its states
 *   (OWN_BLOCK_COLORS), else null; groundTinted / sprite / tintedLeaf: GROUND_TINTED plants, GRASS_SPRITES, biome-tinted leaves (LEAF_FACES); mat / plant /
 *   leaf / leafTexture / reeds / sandFaces / greenLeaf: MATERIAL_BLOCKS, PLANT_COLORS, LEAF_COLORS, LEAF_TEXTURE (a tinted leaf), sugar cane
 *   (REEDS_TEXTURE), SAND_FACES and GREEN_LEAVES (an azalea's faces) — null / false for every other type; greenPicks: an azalea's last [entry, face code,
 *   light] by the code of the face struck; lace: leaves, whose texture has holes (holeAt); thin: its kind in the list of thin things (thin.js), null: none.
 */
/**
 * A cell's map_color reading for one block type, with the albedos made from it, each when first needed (−1).
 * @typedef {{ typeId: string, rgb: RGB | null, tint: number, gen: number, code: number, leaf: (readonly number[] | null)[] | null }} TintEntry
 *   tint: the tint-ramp albedo of a biome-tinted hit, the entry of sugar cane (code: its face code); leaf: a tinted leaf's [entry, face code] by the
 *   code of the face struck.
 */
/** @typedef {{ key: string, px: number, first: number, sid: number }} BlockCount  a top-list entry; sid: its index in counts */
/**
 * @typedef {{
 *   w: number, h: number, total: number, next: number,
 *   origin: Vec3, cam: RayCamera, maxReach: number, landReach: number,
 *   world: CaptureWorld, isLoaded: (cx: number, cz: number) => boolean, allLoaded: boolean,
 *   boxes: EntityBox[], boxRows: number[][], words: Uint32Array,
 *   ox: number, oy: number, oz: number,
 *   light: Map<number | string, number>, tints: Map<number | string, TintEntry>, typeInfo: Map<string, TypeInfo>,
 *   blocks: Map<string, BlockCount>, counts: BlockCount[],
 *   unknownSeen: Set<string>, stats: CaptureStats, states: Map<string, number>,
 *   optsPlain: CastOptions, optsEx: CastOptions,
 *   alongZ: boolean, order: Int32Array, src: Int32Array, picks: Map<string, readonly number[]>, upper: Map<string, boolean>,
 *   lastBlock: any, glassMet: string[], grid: number, thin: string[], thinMost: number, castsMost: number, pix: number,
 *   rec: any, hit: any, near: Map<number, any>, painters: Map<string, any>, tags: Map<number, number>, point: any,
 *   lightOf: (x: number, y: number, z: number, c: Vec3) => number, airState: any, result: CaptureResult | null,
 * }} CaptureJob
 *   allLoaded: every column of the view is loaded, no ray asks again; boxRows: per picture row, the boxes whose screen rectangle covers it; ox/oy/oz: the
 *   origin's cell (the numeric cache keys); counts: the top-list entries by sid; alongZ: the camera heads more along z than along x (which columns a
 *   plant's top takes); order: the adaptive pixel order; src: per pixel what its ray came to rest on (0 sky or haze, sid + 1 a block type), a mob before it or not; states: per
 *   cell "x,y,z" the albedo of an own block whose colour follows a state; picks: the [entry, face code] per leaf kind, face and tint and per word behind
 *   a tinting glass; upper: per double plant's cell "x,y,z" whether it is the upper half; glassMet: the see-through types met so far (the only ones a
 *   cast behind glass leaves out), thin: the thin types; grid, thinMost, castsMost: the photo's shares of casts (allowance); rec: the record (surface.js), its `shapes` the list
 *   of thin things; hit: the place asked about (hit.js), near: what it read; painters, tags: the surfaces' families (families.js).
 */
/** @typedef {{ top: [string, number][], mobs: [string, number][], who: [string, number][] }} Counters  the header's: a localization key or a name, and its pixels */
/** @typedef {{ rec: any, words: Uint32Array, counters: Counters, stats: CaptureStats }} CaptureResult */

/** Casts per pixel at most, but those that only step through a thin thing. */
export const PHOTO_HOPS = 12;
/** The cast behind a water surface looks at most this far below it, in blocks. */
export { PHOTO_WATER };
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
/** No land grows higher: a ray that is above it at its reach asks for none past it. */
const LAND_TOP = 256;
const FAR_HAZE_WORD = hazeWord(DEPTH_MAX);
/** Step past an exit face or into the water when re-casting (§6). */
export const EXIT_STEP = 0.01;
/** A thin plant struck closer than this to the eye (blocks) is always passed — the grass one stands in or beside. */
export const PLANT_NEAR = 1;
/**
 * An entity whose box is shorter than this many picture rows stays one box. A model that small shows no shape,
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
/** How far before the hit (blocks, along the ray) the cell the ray came through is taken. */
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
 * The add-on's own blocks: their colours beside the frozen table, which has the vanilla ids only.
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

/** The grass-tinted plants the engine reports no grass tint for: they take that of their ground. Ids without "minecraft:", as in every table here. */
export const GROUND_TINTED = Object.freeze(["tall_grass", "large_fern", "bush", "reeds"]);
/** The grass-tinted crossed sprites, lit like the ground (face code Up). */
export const GRASS_SPRITES = Object.freeze(["short_grass", "fern", "tall_grass", "large_fern", "bush", "reeds"]);
/** Leaves with a map_color tint in this game that block_colors_v1 holds for untinted (BirchFoliage, EvergreenFoliage). */
export const TINTED_LEAVES = Object.freeze(["birch_leaves", "spruce_leaves"]);
/** The grass tint when a GROUND_TINTED plant's ground has none — the plains reading of the probe (0.573, 0.737, 0.345). */
export const PLAINS_GRASS_TINT = /** @type {RGB} */ (Object.freeze([146, 188, 88]));
/**
 * The face code a tinted leaf's pixel carries, by the code of the face struck (up, north/south, east/west, down): the east and west faces like the north and
 * south ones (the owner's decision, 2026-12-17: the trees read green on every face).
 */
export const LEAF_FACES = Object.freeze([0, 1, 1, 3]);

// ── the materials: what the game shows, as [entry, face code] pairs ──────────────────────────────────────────────────
// Each is the ALBEDO_V1 entry — with the face code whose shade, times the entry as core/develop.js draws it (textureColor, FACE_SHADE) — nearest the game's
// measured colour (core/capture_plan.js tells how it was measured and what each misses by; capture_rules.test.mjs recomputes them).

/** Sand shades its sides less than other blocks: an east or west face is stored with the north/south code (indexed by the code of the face struck). */
export const SAND_FACES = Object.freeze([0, 1, 1, 3]);
/** The ids SAND_FACES shades. */
export const SAND_FACE_IDS = Object.freeze(["sand", "suspicious_sand"]);
/**
 * Flowers and plants: one colour (`all`), or a head and a stem — a hit `from` blocks or more above the plant's foot (a double plant's upper half counts
 * from 1) takes the head, a lower one the stem. tall: a double plant; east: the sunflower, whose upper half seen on its east face is all head.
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
 * Leaves the game does not tint, by the face struck (up, north/south, east/west, down): cherry kept pink, pale oak grey-green.
 * @type {Readonly<Record<string, readonly (readonly number[])[]>>}
 */
export const LEAF_COLORS = Object.freeze({
    cherry_leaves: Object.freeze([Object.freeze([202, 0]), Object.freeze([166, 1]), Object.freeze([202, 2]), Object.freeze([202, 2])]),
    pale_oak_leaves: Object.freeze([Object.freeze([22, 1]), Object.freeze([22, 2]), Object.freeze([22, 3]), Object.freeze([22, 2])]),
});
/**
 * The green leaves the game does not tint, by the face struck: the game's own colours; each face takes the choice green at its light nearest these
 * (greenLeafPick).
 * @type {Readonly<Record<string, readonly (readonly number[])[]>>}
 */
export const GREEN_LEAVES = Object.freeze({
    azalea_leaves: Object.freeze([Object.freeze([79.7, 101.7, 38.8]), Object.freeze([63.7, 80.8, 31.7]), Object.freeze([52.8, 67.3, 26.3]),
        Object.freeze([55.79, 71.19, 27.16])]),
    azalea_leaves_flowered: Object.freeze([Object.freeze([88.9, 99.6, 53.5]), Object.freeze([71.8, 80.5, 43.3]), Object.freeze([58.3, 65.0, 36.1]),
        Object.freeze([62.23, 69.72, 37.45])]),
});
/** Sugar cane: the grass tint of its ground × this. */
export const REEDS_TEXTURE = Object.freeze([0.568, 0.736, 0.393]);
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

/** @param {EntitySnap} e @param {number} i @returns {EntityBox} */
function entityBox(e, i) {
    const c = e.center, x = e.extent;
    const player = e.typeId === PLAYER_TYPE;
    const col = entityColor(e.typeId) ?? DEFAULT_ENTITY_COLOR;
    const bare = e.typeId.includes(":") ? e.typeId.slice(e.typeId.indexOf(":") + 1) : e.typeId;
    return {
        min: { x: c.x - x.x, y: c.y - x.y, z: c.z - x.z },
        max: { x: c.x + x.x, y: c.y + x.y, z: c.z + x.z },
        albedo: entityAlbedo(e),
        key: player ? (e.name ?? e.id ?? `player#${i}`) : (e.localizationKey ?? `entity.${bare}.name`),
        player,
        mob: !player && col.heat !== "none",
        px: 0,
        first: -1,
        model: null, typeId: e.typeId, yaw: e.yaw, color: e.color,
        eyeInside: false,
        i0: 0,
        i1: -1,
    };
}

// ── Thin plants farther than the list of thin things reaches ──────────────────

/**
 * Foliage of kind "plant" that is no thin sprite (opaque): bushy or solid shapes (azaleas, chorus,
 * cocoa pods, the big dripleaf's leaf, a bamboo stalk — hit by its own thin shape anyway, a shelf mushroom) and the flat
 * ones seen from above (lily pads, petals, wildflowers, leaf litter, a spore blossom under a ceiling). Ids without
 * "minecraft:"; tests/unit/capture_rules.test.mjs checks each against block_colors_v1.
 */
export const NOT_THIN = Object.freeze([
    "azalea", "flowering_azalea", "chorus_flower", "chorus_plant", "cocoa", "big_dripleaf", "bamboo", "shelf_mushroom",
    "waterlily", "pink_petals", "wildflowers", "leaf_litter", "spore_blossom",
]);

/**
 * The share of its cell a thin plant covers: 0.3 short grass, fern, short dry grass and dead bush; 0.4 tall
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

/** createCapture probes the square of columns around the origin only up to this many columns a side (a reach of 108: 15). */
const ALL_LOADED_MAX_SIDE = 17;
/** What a pixel behind a water surface keeps in the place of 0.2.1's mixed entry (the drawing takes the water's own colour: air.js). */
const WATER_ENTRY = ALBEDO_WATER_START;
/** Numeric keys for cells within this many blocks of the origin cell (else strings), for columns 2048 chunks. */
const CELL_SPAN = 512;
const COL_SPAN = 2048;

/** Whether a camera's basis is orthonormal (boxRect inverts rayDir only then). @param {RayCamera} cam */
function orthonormal(cam) {
    const { f, r, u } = cam;
    const tol = 1e-9;
    const d = (/** @type {Vec3} */ a, /** @type {Vec3} */ b) => a.x * b.x + a.y * b.y + a.z * b.z;
    return Math.abs(d(f, f) - 1) < tol && Math.abs(d(r, r) - 1) < tol && Math.abs(d(u, u) - 1) < tol &&
        Math.abs(d(f, r)) < tol && Math.abs(d(f, u)) < tol && Math.abs(d(r, u)) < tol;
}

/**
 * The pixel rectangle [i0, i1, j0, j1] (inclusive, clamped, 1 px margin) a box's projection can cover: its 8 corners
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
 * Whether a box can show in the picture: its bounding sphere meets the cone around the view direction whose half-angle reaches the picture's corners
 * (conservative; a box around the origin is kept).
 * @param {{ min: Vec3, max: Vec3 }} m @param {Vec3} o @param {RayCamera} cam
 */
function inViewCone(m, o, cam) {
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
 * How many picture rows an entity's box is tall, seen at its centre's depth along the view axis (below
 * MODEL_MIN_ROWS it stays one box). Infinity for a centre on or behind the camera plane (it is close: the model).
 * @param {EntitySnap} e @param {Vec3} o @param {RayCamera} cam
 */
function rowsTall(e, o, cam) {
    const c = e.center;
    const zc = (c.x - o.x) * cam.f.x + (c.y - o.y) * cam.f.y + (c.z - o.z) * cam.f.z;
    return zc > 0 ? (e.extent.y * cam.h) / (zc * cam.tv) : Infinity;
}

/**
 * A capture job for one photo: validates the snapshot, prepares the ray camera, the job's chunk cache (is every column of the view within maxReach loaded?),
 * the light and tint caches, the entity boxes (models placed; those outside the view cone dropped) and their screen rectangles, the adaptive pixel order and
 * the record. Nothing is cast yet; the light of each mob's cell is read. Throws RangeError on a bad size, FOV or origin.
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
    const landReach = params.landReach === undefined ? 0 : finite(params.landReach, "landReach");
    const basis = params.basis ?? basisFromRotation(finite(params.yaw ?? 0, "yaw"), finite(params.pitch ?? 0, "pitch"));
    const cam = rayCamera(basis, w, h, vfov, aspect);
    const hr = params.heightRange;
    let probeY = Math.floor(origin.y);
    if (hr) probeY = Math.max(hr.min, Math.min(hr.max - 1, probeY));
    // the chunk probe, cached per column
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
    // every column a ray can enter loaded → reach() returns maxReach for every ray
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
    // the entity boxes (the placed model's, else the AABB) in view, with their screen rectangles
    /** @type {EntityBox[]} */
    const boxes = [];
    const ents = params.entities ?? [];
    for (let e = 0; e < ents.length; e++) {
        const b = entityBox(ents[e], e);
        const parts = modelOf(ents[e].typeId);
        const m = parts && rowsTall(ents[e], origin, cam) >= MODEL_MIN_ROWS ? placeModel(parts, ents[e], b.albedo) : null;
        if (m) {
            b.model = m;
            b.min = m.min;
            b.max = m.max;
            b.eyeInside = origin.x >= m.min.x && origin.x <= m.max.x && origin.y >= m.min.y && origin.y <= m.max.y &&
                origin.z >= m.min.z && origin.z <= m.max.z;
        }
        if (inViewCone(b, origin, cam)) boxes.push(b);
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
    // the half-resolution grid first, then every other pixel (row-major both)
    const order = new Int32Array(w * h);
    let q = 0;
    for (let j = 0; j < h; j += 2) for (let i = 0; i < w; i += 2) order[q++] = j * w + i;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if ((i | j) & 1) order[q++] = j * w + i;
    const rec = createRecord(w, h);
    rec.shapes = createList(THIN_FAR);
    /** @type {CaptureJob} */
    const job = {
        w, h, total: w * h, next: 0,
        origin, cam, maxReach, landReach, world, isLoaded, allLoaded, boxes, boxRows,
        words: new Uint32Array(w * h),
        ox: Math.floor(origin.x), oy: Math.floor(origin.y), oz: Math.floor(origin.z),
        light: new Map(), tints: new Map(), typeInfo: new Map(), blocks: new Map(), counts: [], unknownSeen: new Set(),
        stats: {
            pixels: 0, casts: 0, hops: 0, throws: 0, hopLimit: 0, sky: 0, haze: 0, land: 0, blocks: 0, entities: 0, copied: 0, forced: 0,
            lightReads: 0, lightHits: 0, lightErrors: 0, nearReads: 0, stateReads: 0, passes: 0, passLimit: 0, thinCut: 0,
            reachMin: Infinity, reachMax: 0, unknown: [],
        },
        states: new Map(),
        optsPlain: { maxDistance: 0, includeLiquidBlocks: true, includePassableBlocks: true },
        optsEx: { maxDistance: 0, includeLiquidBlocks: true, includePassableBlocks: true, excludeTypes: NO_TYPES },
        alongZ: Math.abs(cam.f.z) >= Math.abs(cam.f.x), order, src: new Int32Array(w * h),
        picks: new Map(), upper: new Map(),
        lastBlock: { id: 0, x: 0, y: 0, z: 0, dir: 0, plane: 0, albedo: 0, fc: 0, type: "" },   // the block face recorded last
        glassMet: NO_TYPES, thin: NO_TYPES,
        grid: Math.ceil(w / 2) * Math.ceil(h / 2), thinMost: Math.round(THIN_SHARE * w * h), castsMost: Math.round(CASTS_SHARE * w * h),
        rec, hit: null, near: new Map(), painters: new Map(), tags: new Map(),
        pix: (2 * cam.tv) / h, point: createPoint(), airState: null, result: null,
        lightOf: (x, y, z, c) => lightAt(job, x, y, z, c.x, c.y, c.z),
    };
    job.hit = createHit(job);
    // the mobs are drawn when the photo is developed; each is lit as the cell its middle stands in
    for (const b of boxes) {
        const c = { x: Math.floor((b.min.x + b.max.x) / 2), y: Math.floor((b.min.y + b.max.y) / 2), z: Math.floor((b.min.z + b.max.z) / 2) };
        rec.entities.push({ type: b.typeId, min: b.min, max: b.max, yaw: b.yaw, color: b.color, albedo: b.albedo, light: job.lightOf(c.x, c.y, c.z, c) & 255 });
    }
    cornerLight.begin(job, params.air, params.sky);
    return job;
}

/**
 * The getBlockFromRay maxDistance that walks exactly the cells a ray enters within `t` blocks of `from`: the engine
 * counts maxDistance in cell steps (one per cell boundary crossed, inclusive: F46), so it is the Manhattan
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

// ── the ceilings: a photo's price is bounded whatever it looks at ──
/** Casts a photo may spend on going through thin things, per pixel of its size (the recorded views take up to 0.24; 40 % of a hill's cells full of plants took 7.1), and how freely early rays may take more than their even part. */
const THIN_SHARE = 0.5, THIN_EASE = 24;
/** Casts in all, per pixel: past them only the grid (done first) and the mobs' rectangles are traced, any other pixel takes a neighbour's surface (the recorded views take up to 1.0). */
const CASTS_SHARE = 1.25;
/** Thin things the ray of the next pixel may go through one after another; every ray of the grid may at least the nearest. Used up, a ray leaves out every thin type met so far in one cast. */
/** @param {CaptureJob} job */
function allowance(job) {
    const left = job.thinMost - job.stats.passes, more = job.grid - job.next;
    return more > 0 ? 1 + Math.max(0, Math.floor(((left - more) * THIN_EASE) / more)) : Math.max(0, Math.floor((left * THIN_EASE) / (job.total - job.next)));
}
/** @param {string[]} a @param {string[]} b */
const both = (a, b) => (a.length === 0 ? b : a.concat(b.filter((t) => !a.includes(t))));

/**
 * Advances up to `budget` pixels, the grid first, then row-major: each is traced (its hops always finish in the same call) or copied; returns the
 * getBlockFromRay calls made.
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
        const k = order[job.next];
        if (!copyPixel(job, k)) casts += tracePixel(job, k);
        job.next++;
    }
    return casts;
}

/**
 * What a finished job shot. The job keeps it: asked again, the same object comes back.
 * counters, for the header — top: the TOP_BLOCKS most frequent block localization keys [[key, px]]; mobs: [[key, individuals]] of the living non-player
 * entities with ≥ 1 px; who: [[name, px]] of the players with ≥ PLAYER_MIN_PX px. Ordered by count, ties by the first pixel row-major. A pixel that
 * shows a mob counts for it, not for the block behind it.
 * @param {CaptureJob} job @returns {CaptureResult}
 */
export function captureResult(job) {
    if (job.result !== null) return job.result;
    if (!captureDone(job)) throw new Error("capture: not finished");
    /** @type {Map<string, { px: number, first: number }>} */
    const byKey = new Map();
    for (const b of job.counts) {
        if (b.px < 1) continue;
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
    cornerLight.end(job);
    job.result = { rec: job.rec, words: job.words, counters: { top, mobs, who }, stats: { ...job.stats, unknown: [...job.stats.unknown] } };
    return job.result;
}

/**
 * Lets go of a job, finished or given up: it and what tells it about a struck block point at each other (hit.js), and left so its caches stay until the
 * engine's collector looks for such rings. What it shot (captureResult) stays. Not to be stepped again. @param {CaptureJob} job
 */
export function endCapture(job) { job.hit = job.lightOf = job.isLoaded = job.world = null; }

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
 * (fx, fy, fz), else what the engine returns there anyway (15/15, F21); cached per cell.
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
 * The packed light of a struck block face: the cell across it. Where that cell reads 0/0, the light of the cell
 * the ray was in RAY_LIGHT_STEP before the hit — but only if it reads more than the cell steps between the two: light
 * falls by one a step, so an open cell across would not be at 0 then. The other one is closed. Not where the ray entered
 * a glass within that step: tinted glass is open to the eye and closed to light.
 * @param {CaptureJob} job @param {Vec3} d @param {number} t @param {GlassLayer | null} glass @param {Vec3} loc
 * @param {Vec3} n the struck face's normal
 */
function hitLight(job, d, t, glass, loc, n) {
    const x = loc.x + n.x, y = loc.y + n.y, z = loc.z + n.z;
    const v = lightAt(job, x, y, z, loc.x, loc.y, loc.z);
    if (v !== 0 || (glass !== null && t - glass.t < RAY_LIGHT_STEP)) return v;
    const o = job.origin, b = Math.max(0, t - RAY_LIGHT_STEP);
    const bx = Math.floor(o.x + d.x * b), by = Math.floor(o.y + d.y * b), bz = Math.floor(o.z + d.z * b);
    const steps = Math.abs(bx - x) + Math.abs(by - y) + Math.abs(bz - z);
    if (steps === 0) return v;
    const w = lightAt(job, bx, by, bz, loc.x, loc.y, loc.z);
    return w >> 4 > steps ? w : v;
}

/**
 * The light of a water surface — the cell in front of the face the ray entered it through (the water's own, and that of
 * a word seen through it); as at any struck face (hitLight), a bank can cover that side. @param {CaptureJob} job @param {Vec3} d @param {GlassLayer | null} glass @param {WaterLayer} water
 */
function surfaceLight(job, d, glass, water) {
    return hitLight(job, d, water.t, glass !== null && glass.t < water.t ? glass : null, water.loc, NORMALS[water.face] ?? NORMALS.Up);
}

/**
 * The map_color entry of a hit cell for its block type, read once (a second type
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

const TINT_OF = new Map();
/** nearestTint, asked once for a tint: a picture's land has some tens of them. */
/** @param {RGB} c */
function tintOnce(c) { const k = c[0] + 256 * (c[1] + 256 * c[2]); let v = TINT_OF.get(k); if (v === undefined) { if (TINT_OF.size > 4000) TINT_OF.clear(); TINT_OF.set(k, v = nearestTint(c)); } return v; }
/** @param {CaptureJob} job @param {RayHit} hit @param {string} typeId @returns {TintEntry} */
function newTint(job, hit, typeId) {
    let v;
    try {
        v = job.world.mapColor ? rgbOf(job.world.mapColor(hit)) : null;
    } catch {
        v = null;
    }
    return { typeId, rgb: v, tint: -1, gen: -1, code: -1, leaf: null };
}

/**
 * The grass tint under a GROUND_TINTED plant at `loc`: down through the plant itself (the lower half of a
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

// ── the choice of an entry ─────────────────────────────────────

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
 * "Green" on the 16 levels at one light — the owner's decision for the trees (2026-12-17): a colour at full light, its face shade in it, × brightness(L), ×
 * the warm tint by (L − S)/15 where block light is above the sky's, has its green level at least one above the red and the blue.
 * @param {ReadonlyArray<number>} c 0..255 @param {number} lv the packed light L << 4 | S
 */
export function greenAt(c, lv) {
    const L = (lv >> 4) & 15, S = lv & 15, k = brightness(L, false);
    let r = (c[0] / 255) * k, g = (c[1] / 255) * k, b = (c[2] / 255) * k;
    if (L > S) {
        const t = (L - S) / 15;
        r *= 1 + (WARM_TINT[0] - 1) * t;
        g *= 1 + (WARM_TINT[1] - 1) * t;
        b *= 1 + (WARM_TINT[2] - 1) * t;
    }
    const gi = levelIndex(g);
    return gi >= levelIndex(r) + 1 && gi >= levelIndex(b) + 1;
}
/**
 * @typedef {{ albedo: number, code: number, c: RGB, lab: number[], qlab: number[] }} Candidate
 *   one [entry, face code] as develop draws it at full light: its colour, the CIELAB of it and of it on the levels
 * @typedef {{ list: Candidate[], green: Map<number, Uint8Array> }} CandidateSet
 *   green: per packed light, 1 for each candidate green at it (greenAt), built when first asked
 */
/** Entries 1 … this − 1 are colours a block may take (ALBEDO_V1: map colours, the ramps, the dye and mob colours). */
const ALBEDO_ENTITY_END = 224;
/** @type {Map<number, CandidateSet>} by the word's flags */
const candidateSets = new Map();
/**
 * Every [entry, face code] a block word with these flags can show (entries 1–223 but the reserved 62–63, codes 0–3 — an emissive word's 0 only) as develop
 * draws it: its texture colour (textureColor) × FACE_SHADE. Built once per flags.
 * @param {number} flags @returns {CandidateSet}
 */
function candidatesFor(flags) {
    let set = candidateSets.get(flags);
    if (!set) {
        /** @type {Candidate[]} */
        const list = [];
        for (let a = 1; a < ALBEDO_ENTITY_END; a++) {
            if (a === 62 || a === 63) continue;
            const t = textureColor(a, flags);
            // an emissive word is drawn without light or shade: its face code changes nothing
            for (let code = 0; code < ((flags & FLAG_EMISSIVE) !== 0 ? 1 : 4); code++) {
                const k = FACE_SHADE[code];
                /** @type {RGB} */
                const c = [t[0] * k, t[1] * k, t[2] * k];
                list.push({ albedo: a, code, c, lab: cielab(c), qlab: cielab(onLevels(c)) });
            }
        }
        set = { list, green: new Map() };
        candidateSets.set(flags, set);
    }
    return set;
}
/**
 * The [entry, face code] whose colour as develop draws it (a word with these flags, at full light) is nearest `rgb`: the least CIELAB ΔE76 on the 16 levels +
 * a quarter of the ΔE76 before them; ties to the first (lower entry, then lower code). Never a reserved entry (62–63). `green` (a packed light L << 4 | S;
 * −1: none): only the candidates green on the levels at that light (greenAt; an emissive word's at full light: it is drawn unlit).
 * @param {ReadonlyArray<number>} rgb 0..255 @param {number} flags the word's flags @param {number} [green]
 * @returns {[number, number]}
 */
export function nearestMaterial(rgb, flags, green = -1) {
    const t = cielab(rgb);
    const set = candidatesFor(flags), list = set.list;
    /** @type {Uint8Array | undefined} */
    let ok;
    if (green >= 0) {
        const lv = (flags & FLAG_EMISSIVE) !== 0 ? FULL_LIGHT : green;
        ok = set.green.get(lv);
        if (ok === undefined) set.green.set(lv, ok = Uint8Array.from(list, (k) => (greenAt(k.c, lv) ? 1 : 0)));
    }
    let best = null, bestS = Infinity;
    for (let i = 0; i < list.length; i++) {
        if (ok !== undefined && ok[i] === 0) continue;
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
 * Builds the tables the first photo would build inside one pixel's step (1–2 ms each in node, a slice cannot split a pixel): the candidates of plain, foliage
 * and emissive words, the foliage's green flags in full daylight, the ids of foliage and glass. The engine calls it once, some ticks after its install.
 */
export function warmCapture() {
    for (const flags of [0, FLAG_FOLIAGE, FLAG_EMISSIVE, FLAG_FOLIAGE | FLAG_EMISSIVE]) candidatesFor(flags);
    nearestMaterial([0, 0, 0], FLAG_FOLIAGE, FULL_LIGHT);
    foliageIds();
    inGlassFamily("");
}

/** Everything the hit rules read from a block type, once per type. @param {CaptureJob} job @param {string} typeId */
function typeInfoOf(job, typeId) {
    let ti = job.typeInfo.get(typeId);
    if (ti === undefined) {
        // the frozen table first (vanilla ids); the add-on's own blocks beside it
        const vanilla = blockColor(typeId);
        const own = !vanilla && Object.prototype.hasOwnProperty.call(OWN_BLOCK_COLORS, typeId) ? OWN_BLOCK_COLORS[typeId] : undefined;
        const entry = vanilla ?? own;
        const kind = entry ? entry.kind : "solid";
        const bare = bareId(typeId), known = vanilla !== undefined;
        const biomeTinted = entry ? entry.biome === "grass" || entry.biome === "foliage" || (known && TINTED_LEAVES.includes(bare)) : false;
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
            groundTinted: known && GROUND_TINTED.includes(bare),
            sprite: known && GRASS_SPRITES.includes(bare),
            tintedLeaf: known && biomeTinted && bare.endsWith("_leaves"),
            mat: known && Object.prototype.hasOwnProperty.call(MATERIAL_BLOCKS, bare) ? MATERIAL_BLOCKS[bare] : null,
            plant: known && Object.prototype.hasOwnProperty.call(PLANT_COLORS, bare) ? PLANT_COLORS[bare] : null,
            leaf: known && Object.prototype.hasOwnProperty.call(LEAF_COLORS, bare) ? LEAF_COLORS[bare] : null,
            leafTexture: known && biomeTinted && Object.prototype.hasOwnProperty.call(LEAF_TEXTURE, bare) ? LEAF_TEXTURE[bare] : null,
            reeds: known && bare === "reeds",
            sandFaces: known && SAND_FACE_IDS.includes(bare),
            greenLeaf: known && Object.prototype.hasOwnProperty.call(GREEN_LEAVES, bare) ? GREEN_LEAVES[bare] : null,
            greenPicks: null,
            lace: isLeaves(typeId),
            thin: isLeaves(typeId) ? null : kindOf(typeId),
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
 * The top list's entry of a block type (its localization key is read once), made when a pixel first meets it: no pixel is counted here.
 * @param {CaptureJob} job @param {string} typeId @param {RayHit} hit
 * @returns {BlockCount}
 */
function countOf(job, typeId, hit) {
    let b = job.blocks.get(typeId);
    if (b) return b;
    let key;
    try {
        key = job.world.blockName ? job.world.blockName(hit) : undefined;
    } catch {
        key = undefined;
    }
    b = { key: typeof key === "string" && key ? key : typeId, px: 0, first: Infinity, sid: job.counts.length };
    job.counts.push(b);
    job.blocks.set(typeId, b);
    return b;
}
/** One more pixel of it. @param {BlockCount} b @param {number} k */
function counted(b, k) {
    b.px++;
    if (k < b.first) b.first = k;
}

/**
 * @typedef {{ t: number, rgb: RGB, tint: boolean, typeId?: string, ti?: any, loc?: Vec3, face?: string, [more: string]: any }} GlassLayer
 * @typedef {{ t: number, end: number, rgb: RGB, hit: RayHit, typeId: string, loc: Vec3, face: string }} WaterLayer
 */

/**
 * What the word of a hit keeps behind the layers met before it. Through a WATER SURFACE: the water's (WATER_ENTRY with the water flag, the SURFACE's face code
 * and light: surface true) — the drawing mixes what the record tells of the floor and of the water (air.js). Through a tinting glass alone: the texture × the
 * glass, as the [entry, face code] develop draws nearest it; through clear glass: the word as it is. develop shades no emissive word.
 * @param {CaptureJob} job @param {number} albedo @param {number} flags the word's own flags @param {number} fc its face code
 * @param {number} t @param {GlassLayer | null} glass @param {WaterLayer | null} water
 * @returns {{ albedo: number, flags: number, fc: number, surface: boolean }}
 */
function throughLayers(job, albedo, flags, fc, t, glass, water) {
    const g = glass !== null && glass.t < t ? glass : null;
    if (water !== null && water.t < t) return { albedo: WATER_ENTRY, flags: (g ? FLAG_GLASS : 0) | FLAG_WATER, fc: faceCode(water.face), surface: true };
    if (g === null || !g.tint) return { albedo, flags: g ? FLAG_GLASS : 0, fc, surface: false };
    // the same word behind the same glass picks the same entry: once per job
    const key = "g" + albedo + "|" + flags + "|" + fc + "|" + g.rgb[0] + "," + g.rgb[1] + "," + g.rgb[2];
    let pick = job.picks.get(key);
    if (pick === undefined) {
        const k = (flags & FLAG_EMISSIVE) !== 0 ? 1 : FACE_SHADE[fc], tex = textureColor(albedo, flags);
        pick = nearestMaterial(glassTint([tex[0] * k, tex[1] * k, tex[2] * k], g.rgb), flags);
        job.picks.set(key, pick);
    }
    return { albedo: pick[0], flags: FLAG_GLASS, fc: pick[1], surface: false };
}

/**
 * Whether a double plant's cell is its upper half — the block under it is the same plant (read once per cell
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
 * A flower's or plant's [entry, face code] at a hit `y` (world height of the hit point): its one colour, or its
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
 * A tinted leaf's [entry, face code]: the game's leaf of that tint, texture and face (tint × LEAF_TEXTURE × LEAF_SHADE), nearest among the choices green in full
 * daylight — the finer codes of the picture hold a hue in any light, so the pick follows neither the word's light nor the frame's. Once per job for a tint,
 * kind and face.
 * @param {CaptureJob} job @param {RGB} tint 0..255 @param {readonly number[]} texture LEAF_TEXTURE of the kind @param {number} fc the code of the face struck
 * @returns {readonly number[]}
 */
function leafPick(job, tint, texture, fc) {
    const key = tint[0] + "," + tint[1] + "," + tint[2] + "|" + texture[0] + "," + texture[1] + "," + texture[2] + "|" + fc;
    let pick = job.picks.get(key);
    if (pick === undefined) {
        const k = LEAF_SHADE[fc];
        pick = nearestMaterial([tint[0] * texture[0] * k, tint[1] * texture[1] * k, tint[2] * texture[2] * k], FLAG_FOLIAGE, FULL_LIGHT);
        job.picks.set(key, pick);
    }
    return pick;
}

/**
 * An azalea leaf's [entry, face code, light]: the game's face (GREEN_LEAVES), nearest among the choices green at the light `lv` (greenAt); once per job for a
 * kind, face and light.
 * @param {CaptureJob} job @param {string} typeId @param {readonly number[]} target the game's face, 0..255 @param {number} fc the code of the face struck
 * @param {number} lv the packed light the pick must be green at @returns {readonly number[]}
 */
function greenLeafPick(job, typeId, target, fc, lv) {
    const key = "g|" + typeId + "|" + fc + "|" + lv;
    let pick = job.picks.get(key);
    if (pick === undefined) {
        const [a, code] = nearestMaterial(target, FLAG_FOLIAGE, lv);
        pick = [a, code, lv];
        job.picks.set(key, pick);
    }
    return pick;
}

/** faceFromDirection without the lookup helper; an unknown name throws like it. @param {string} f */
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
 * A block word packed inline (packPixel's layout, core/pixel.js; every field is in range by construction).
 * @param {number} albedo @param {number} lv packed light L << 4 | S @param {number} heat @param {number} face @param {number} depth @param {number} flags
 */
const packWord = (albedo, lv, heat, face, depth, flags) =>
    ((KIND_BLOCK << 30) | (albedo << 22) | ((lv >> 4) << 18) | ((lv & 15) << 14) | (heat << 11) | (face << 9) | (depth << 4) | flags) >>> 0;

/**
 * Copies pixel k from its grid neighbours where they agree (copySurface); never a grid pixel, and never one inside a mob's rectangle: each of those is traced
 * and counts the mobs on its own ray (countMob). Past the ceiling of casts any neighbour will do. false = trace it.
 * @param {CaptureJob} job @param {number} k
 */
function copyPixel(job, k) {
    const w = job.w, i = k % w, j = (k - i) / w;
    if (((i | j) & 1) === 0) return false;
    const row = job.boxRows[j];
    for (let q = 0; q < row.length; q++) {
        const box = job.boxes[row[q]];
        if (i >= box.i0 && i <= box.i1) return false;
    }
    return copySurface(job, k, i, j, job.stats.casts >= job.castsMost);
}

// ── the record of a pixel (surface.js) ────────────────────────────────────────

/** The surface of a struck glass or water: its own entry in the table (it has no tag). */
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

/** The tag a block's family gives it (families.js: which way a log lies, a furnace looks), asked once per cell and face. @param {CaptureJob} job @param {any} H */
function tagOf(job, H) {
    let p = job.painters.get(H.typeId);
    if (p === undefined) { p = tagger(H.typeId); job.painters.set(H.typeId, p); }
    if (p === null) return 0;
    const c = H.cell, dx = c.x - job.ox + CELL_SPAN, dy = c.y - job.oy + CELL_SPAN, dz = c.z - job.oz + CELL_SPAN, key = ((dx * 1024 + dy) * 1024 + dz) * 8 + H.dir;
    let v = job.tags.get(key);
    if (v === undefined) { v = p(H) | 0; job.tags.set(key, v); }
    return v;
}

/**
 * A block hit: its surface (before the layers), the layers and the word's colour behind them (seen; null: nothing in front), the light. The same face of the
 * same cell as the pixel before: at once.
 */
function recordBlock(job, k, i, j, hit, typeId, loc, face, t, ti, albedo, fc, flags, seen, lv, glass, water, d) {
    const rec = job.rec, o = job.origin, H = job.hit, L = job.lastBlock, dir = DIR_OF[face] ?? 0;
    const plane = snapPlane(planeOf(dir, o.x + d.x * t, o.y + d.y * t, o.z + d.z * t));
    H.set(hit, typeId, loc, dir, t, d, i, j); H.plane = plane; H.lv = lv;
    let id = L.id;
    if (id === 0 || L.x !== loc.x || L.z !== loc.z || L.y !== loc.y || L.dir !== dir || L.plane !== plane || L.albedo !== albedo || L.fc !== fc || L.type !== typeId) {
        const n = rec.surfaces.length;
        id = surfaceId(rec, KIND_BLOCK, typeId, dir, plane, 0, tagOf(job, H), albedo, fc, flags, ti.heat, null, null, -1, -1, job.ox, job.oy, job.oz);
        if (rec.surfaces.length !== n && (ti.biomeTinted || ti.groundTinted)) {
            const te = tintEntry(job, hit, typeId, loc);
            rec.surfaces[id].tint = ti.groundTinted ? te.tint >= 0 ? albedoRgb(te.tint) : null : te.rgb;
        }
        L.id = id; L.x = loc.x; L.y = loc.y; L.z = loc.z; L.dir = dir; L.plane = plane; L.albedo = albedo; L.fc = fc; L.type = typeId;
    }
    rec.sid[k] = id;
    rec.over[k] = seen === null ? 0 : overOf(job, glass, water, t, d, seen.albedo, seen.fc, flags | seen.flags);
    H.under = water !== null && water.t < t;   // H.lv is then the surface's light
    rec.light[k] = cornerLight.light(H, rec.surfaces[id]) & 65535;
}
/** The water itself: no surface behind it. */
function recordWater(job, k, i, j, flags, lv, glass, water, d) {
    const rec = job.rec, H = job.hit;
    rec.sid[k] = 0;
    rec.over[k] = overOf(job, glass, water, water.t, d, WATER_ENTRY, faceCode(water.face), flags);
    H.set(water.hit, water.typeId, water.loc, DIR_OF[water.face] ?? 0, water.t, d, i, j);
    H.lv = lv;
    rec.light[k] = cornerLight.light(H, rec.surfaces[rec.overs[rec.over[k]].water]) & 65535;
}
/** Sky (0) or a haze entry. */
function recordNone(job, k, id, glass, d) {
    const rec = job.rec;
    rec.sid[k] = id; rec.light[k] = 0;
    rec.over[k] = glass && glass.tint ? overOf(job, glass, null, Infinity, d, 0, 0, FLAG_GLASS) : 0;   // a tinting glass before the sky is kept: the word loses it
}
/**
 * The copy rule: the four grid neighbours agree on the surface and on what is in front of it. The pixel then has its own place on that surface, so its own
 * light (read for its cell, cached) and distance. Pixels seen through water agree on the water's light as well, those behind glass on the word.
 * forced: the casts are spent, the first neighbour whose surface the pixel's ray meets does.
 */
function copySurface(job, k, i, j, forced) {
    const w = job.w, rec = job.rec, words = job.words;
    const ia = i & 1 ? i - 1 : i, ib = i & 1 ? i + 1 : i, ja = j & 1 ? j - 1 : j, jb = j & 1 ? j + 1 : j;
    if (forced) { for (const q of [ja * w + ia, ja * w + ib, jb * w + ia, jb * w + ib]) if ((q !== ja * w + ib || ib < w) && (q !== jb * w + ib || ib < w) && q < job.total && copyFrom(job, k, i, j, q)) { job.stats.forced++; return true; } return false; }
    if (ib >= w || jb >= job.h) return false;   // on the rim the neighbours of one side alone say nothing: every second pixel there was the one before it
    let n = 0, first = 0;
    for (let jj = ja; jj <= jb; jj += 2) {
        for (let ii = ia; ii <= ib; ii += 2) {
            const q = jj * w + ii;
            if (n === 0) first = q;
            else if (rec.sid[q] !== rec.sid[first] || rec.over[q] !== rec.over[first] || (rec.over[q] !== 0 && (rec.overs[rec.over[q]].water !== 0 ? rec.light[q] !== rec.light[first] : words[q] !== words[first]))) return false;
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
        const H = job.hit;
        H.set(null, s.type, { x: p.cx, y: p.cy, z: p.cz }, s.dir, p.t, d, i, j);
        H.lv = lv; H.plane = s.plane;
        rec.light[k] = cornerLight.light(H, s) & 65535;
        words[k] = packWord(s.albedo, lv, s.heat, s.fc, depthCode(p.t), s.flags);
    } else { words[k] = words[first]; rec.light[k] = rec.light[first]; }
    rec.sid[k] = id; rec.over[k] = rec.over[first];
    const c = src[first];
    src[k] = c;
    if (c > 0) { counted(job.counts[c - 1], k); st.blocks++; } else if (words[k] === SKY_WORD) st.sky++; else st.haze++;
    st.pixels++;
    st.copied++;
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
    let may = allowance(job);
    let exclude = may > 0 ? NO_TYPES : job.thin; // never mutated: a re-cast builds a new list (or takes the job's own)
    /** @type {GlassLayer | null} */
    let glass = null;
    /** @type {WaterLayer | null} */
    let water = null;
    // the final hit, its reads kept apart (no object per pixel)
    /** @type {RayHit | null} */
    let hitF = null;
    let typeF = "", locF = o, faceF = "Up", tF = 0;
    /** @type {TypeInfo | null} */
    let infoF = null;
    let passed = false; // this cast starts just behind the cell of a thin thing the ray went on through
    let missed = false; // a clean miss (undefined): may be sky; anything else unresolved is haze
    // past its reach a ray goes on only to learn whether land is there; below the horizon of a short reach the frame's ground says more (develop.js groundOf)
    const landD = job.landReach > reachD && (d.y > 0 || reachD > HAZE_FAR_PAST) && o.y + d.y * reachD < LAND_TOP ? job.landReach : 0;
    let land = 0; // how far away it was met, where the game draws it

    for (;;) {
        if (casts >= PHOTO_HOPS) { st.hopLimit++; break; }
        const rest = Math.min(reachD, water ? water.end : Infinity) - at;
        const near = rest > 0 ? castSteps(from, d, rest) : 0;
        if (near < 1) break;
        const maxD = landD > 0 && water === null ? Math.max(near, castSteps(from, d, landD - at)) : near;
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
        let typeId = "", past = false; // past: met behind the reach
        try {
            hit = world.getBlockFromRay(from, d, opts, near);
            if (hit) {
                // a hit in a chunk that is loaded but not ticking comes back with a block whose getters throw
                // (LocationInUnloadedChunkError, BDS 1.26.66.1): the same unknown country as a cast that throws. Read
                // once here; the chunk can't start ticking mid-call
                const blk = hit.block;
                loc = blk.location;
                past = maxD > near && cellSteps(from, loc) > near;
                if (!past) typeId = blk.typeId;
                else if (landDrawn(o, loc)) land = Math.hypot(loc.x + 0.5 - o.x, loc.y + 0.5 - o.y, loc.z + 0.5 - o.z);
            }
        } catch {
            st.throws++;
            break;
        }
        if (!hit || past) { missed = true; break; }
        // behind the first glass the whole family is left out. 0.2.1 names all its 73 types with every such ray, and the engine reads the list anew each
        // time (1.26.66.1: 100 us a ray against 20 without a list, 22 with one name). Named here are the types this photo has met: a ray that strikes another one adds it and is cast again, to the same end
        if (glassOut && inGlassFamily(typeId)) {
            again++; casts--;
            job.glassMet = job.glassMet.concat([typeId]);
            exclude = exclude.concat([typeId]);
            continue;
        }
        // a ray without liquids that meets nothing before its end names the water it ran through (BDS 1.26.71.1): no bottom. the old core takes it for
        // the eye's own cell and goes on cell by cell, up to its limit of casts
        if (!liquids && typeInfoOf(job, typeId).water) break;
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
        const told = hit.faceLocation, t = met >= 0 ? met : hitDistance(o, d, loc, face, told, at);   // read once: a thin thing wants it too
        const ti = typeInfoOf(job, typeId);
        if (ti.lace || ti.thin !== null) {
            // what the ray meets in this cell: the block as the engine says, or nothing (then on from where the ray leaves the cell)
            const H = job.hit;
            H.set(hit, typeId, loc, DIR_OF[face] ?? 0, t, d, i, j);
            H.told = met >= 0 ? null : told;   // null: the ray began inside the thing's box, no face of it was struck
            const r = ti.lace ? lace(H) : strike(job.rec.shapes, ti.thin, H);
            if (r !== KEEP) {
                if (casts >= PHOTO_HOPS) st.passLimit++;   // no cast left for it: the engine's hit stands
                else {
                    if (!job.thin.includes(typeId)) job.thin = job.thin.concat([typeId]);
                    st.passes++;
                    if (--may < 0) { st.thinCut++; exclude = both(exclude, job.thin); continue; }   // this ray's part is used up: on without any thin thing
                    if (r === SKIP) {
                        if (!exclude.includes(typeId)) exclude = exclude.concat([typeId]);
                        continue; // from the same origin
                    }
                    const go = cellSpan(o, d, loc);
                    if (go === null) break;
                    at = Math.max(at, go.tOut) + EXIT_STEP;
                    from = along(o, d, at);
                    passed = true;
                    continue;
                }
            }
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
        if (ti.invisible || (ti.cover < 1 && casts < PHOTO_HOPS &&
            (t < PLANT_NEAR || plantOpen(o, d, t, loc, face, ti.cover, job.alongZ)))) {
            if (!exclude.includes(typeId)) exclude = exclude.concat([typeId]);
            continue; // from the same origin
        }
        if (ti.water && liquids) {
            // water: only air → water is ever hit (F23); look for the bottom without liquids, ≤ PHOTO_WATER below
            at = t + EXIT_STEP;
            from = along(o, d, at);
            const te = tintEntry(job, hit, typeId, loc);
            water = { t, end: at + PHOTO_WATER, rgb: te.rgb ?? /** @type {RGB} */ (ti.rgb), hit, typeId, loc, face };
            liquids = false;
            continue;
        }
        hitF = hit; typeF = typeId; locF = loc; faceF = face; infoF = ti; tF = t;
        break;
    }
    st.casts += casts + again;
    if (casts > 1) st.hops += casts - 1;

    // a mob before whatever the ray came to rest on: the pixel is the mob's for the header; it is drawn when the photo is developed, so the record keeps what is behind
    const mob = countMob(job, k, i, j, d, hitF ? tF : water ? Math.min(water.end, reachD) : reachD);
    const layered = glass !== null || water !== null;
    let word, s = 0;
    if (hitF) {
        const ti = /** @type {TypeInfo} */ (infoF), entry = ti.entry;
        const n = NORMALS[faceF] ?? NORMALS.Up;
        let albedo, flags = 0, code = -1; // code: the face code a choice brings with its entry (−1: none)
        let own = -1; // the hit's own light, once read (an azalea's pick needs it before the word is packed)
        if (!entry) {
            if (!job.unknownSeen.has(typeF)) { job.unknownSeen.add(typeF); st.unknown.push(typeF); }
            const te = tintEntry(job, hitF, typeF, locF);
            if (te.gen < 0) te.gen = te.rgb ? nearestGeneral(te.rgb) : MID_GREY;
            albedo = te.gen;
        } else {
            albedo = entry.top !== undefined && faceF === "Up" ? entry.top : entry.albedo;
            // the block's texture entry for the face struck (null: as below — the grass block's top keeps its tint)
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
                // an azalea: the pick green at the light the word stores (its own, read here once), in full daylight under a
                // water surface or behind a tinting glass; per type by the code of the face struck
                const mixed = (water !== null && water.t < tF) || (glass !== null && glass.tint && glass.t < tF);
                if (!mixed) own = hitLight(job, d, tF, glass, locF, n);
                const lit = mixed ? FULL_LIGHT : own, f = faceCode(faceF), cache = (ti.greenPicks ??= [null, null, null, null]);
                let pick = cache[f];
                if (pick === null || pick[2] !== lit) pick = cache[f] = greenLeafPick(job, typeF, ti.greenLeaf[f], f, lit);
                albedo = pick[0];
                code = pick[1];
            } else if (ti.biomeTinted) {
                const te = tintEntry(job, hitF, typeF, locF);
                if (te.rgb) {
                    if (ti.leafTexture !== null) {
                        const f = faceCode(faceF), cell = (te.leaf ??= [null, null, null, null]);
                        const pick = cell[f] ??= leafPick(job, te.rgb, ti.leafTexture, f);
                        albedo = pick[0];
                        code = pick[1];
                    } else {
                        if (te.tint < 0) te.tint = tintOnce(te.rgb);
                        albedo = te.tint;
                    }
                }
            } else if (ti.groundTinted) {
                // the ground's grass tint, never its own map_color (BDS 1.26.70.3: the untinted PLANT colour, method None);
                // sugar cane in its own colour against that tint (REEDS_TEXTURE)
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
        // the grass sprites lit like the ground, a tinted leaf's east/west faces like its north/south ones, a choice's own face code, sand's sides shaded flatter
        const fc = code >= 0 ? code : ti.sprite ? 0 : ti.tintedLeaf ? LEAF_FACES[faceCode(faceF)] : ti.sandFaces ? SAND_FACES[faceCode(faceF)] : faceCode(faceF);
        const seen = layered ? throughLayers(job, albedo, flags, fc, tF, glass, water) : null;
        const lv = seen !== null && seen.surface ? surfaceLight(job, d, glass, /** @type {WaterLayer} */ (water))
            : own >= 0 ? own : hitLight(job, d, tF, glass, locF, n);
        word = seen === null ? packWord(albedo, lv, ti.heat, fc, depthCode(tF), flags) : packWord(seen.albedo, lv, ti.heat, seen.fc, depthCode(tF), flags | seen.flags);
        // a water-path pixel counts as water
        const b = water !== null && water.t < tF ? countOf(job, water.typeId, water.hit) : countOf(job, typeF, hitF);
        if (!mob) { counted(b, k); st.blocks++; }
        s = b.sid + 1;
        recordBlock(job, k, i, j, hitF, typeF, locF, faceF, tF, ti, albedo, fc, flags, seen, lv, glass, water, d);
    } else if (water) {
        // the water itself: no bottom within PHOTO_WATER (or the re-cast threw)
        const flags = (glass !== null && glass.t < water.t ? FLAG_GLASS : 0) | FLAG_WATER, lv = surfaceLight(job, d, glass, water);
        word = packWord(WATER_ENTRY, lv, HEAT_AMBIENT, faceCode(water.face), depthCode(water.t), flags);
        const b = countOf(job, water.typeId, water.hit);
        if (!mob) { counted(b, k); st.blocks++; }
        s = b.sid + 1;
        recordWater(job, k, i, j, flags, lv, glass, water, d);
    } else if (land > 0) {
        const dc = land > HAZE_FAR_PAST ? DEPTH_MAX : depthCode(land); // (the last code but one stands for 100 blocks: a band along the reach)
        word = hazeWord(dc);
        st.land++;
        if (!mob) st.haze++;
        recordNone(job, k, landId(job.rec, dc), glass, d);
    } else if (missed && d.y > SKY_MIN_DY) {
        word = SKY_WORD;
        if (!mob) st.sky++;
        recordNone(job, k, 0, glass, d);
    } else {
        word = missed && reachD > HAZE_FAR_PAST ? FAR_HAZE_WORD : hazeWord(depthCode(reachD));
        if (!mob) st.haze++;
        recordNone(job, k, hazeId(job.rec, (word >>> 4) & 31), glass, d);   // its depth code
    }
    job.words[k] = word;
    job.src[k] = s;
    st.pixels++;
    return casts + again;
}

/**
 * The nearest mob on the pixel's ray before `tMax` (a tie goes to the block), counted for the header; only the mobs whose screen rectangle holds the pixel are asked.
 * @param {CaptureJob} job @param {number} k @param {number} i @param {number} j @param {Vec3} d @param {number} tMax @returns {boolean} whether there is one
 */
function countMob(job, k, i, j, d, tMax) {
    const o = job.origin, row = job.boxRows[j];
    /** @type {EntityBox | null} */
    let best = null;
    let bestT = tMax;
    for (let q = 0; q < row.length; q++) {
        const box = job.boxes[row[q]];
        if (i < box.i0 || i > box.i1) continue;
        if (box.model === null || !box.eyeInside) {
            const b = rayBox(o, d, box.min, box.max, bestT);
            if (!b || !(b.t < bestT)) continue;
            if (box.model === null) { best = box; bestT = b.t; continue; }
        }
        const m = rayModelPart(box.model, o, d, bestT);
        if (m && m.t < bestT) { best = box; bestT = m.t; }
    }
    if (best === null) return false;
    best.px++;
    if (best.first < 0 || k < best.first) best.first = k;
    job.stats.entities++;
    return true;
}

// ── Leaves have holes ────────────────────────────────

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

/** What a leaf block answers a ray (looks.js): PASS through a hole with air behind the block, else the engine's hit. */
function lace(h) {
    if (h.foot > FINE) return KEEP;
    const o = h.o, d = h.d, t = h.t, c = h.cell, dir = h.dir, x = o.x + d.x * t - c.x, y = o.y + d.y * t - c.y, z = o.z + d.z * t - c.z;
    if (!holeAt(dir === EAST || dir === WEST ? z : x, dir === UP || dir === DOWN ? z : y)) return KEEP;
    // the cell the ray comes to behind this one
    const tx = d.x > 0 ? (1 - x) / d.x : d.x < 0 ? -x / d.x : Infinity, ty = d.y > 0 ? (1 - y) / d.y : d.y < 0 ? -y / d.y : Infinity, tz = d.z > 0 ? (1 - z) / d.z : d.z < 0 ? -z / d.z : Infinity;
    const next = tx <= ty && tx <= tz ? h.typeAt(Math.sign(d.x), 0, 0) : ty <= tz ? h.typeAt(0, Math.sign(d.y), 0) : h.typeAt(0, 0, Math.sign(d.z));
    return next === "minecraft:air" ? PASS : KEEP;
}
