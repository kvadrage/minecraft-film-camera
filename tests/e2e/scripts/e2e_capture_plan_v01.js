// THE v0.1 CAPTURE CORE, kept verbatim as the reference of the v0.2 core's bit-exactness checks: core/capture_plan.js
// with every v0.2 rule off must give the same words, header counters and stats as this file (tests/unit/
// capture_exact.test.mjs on the fake world, tests/e2e "capture: v0.2 core …" on BDS). It is src/behavior_pack/scripts/
// core/capture_plan.js of commit 341c3b5 (v0.1.2, the beta), only its imports point from scripts/ instead of
// scripts/core/ (the E2E pack puts this file next to core/ and data/; the unit test maps them). Never edit it; never
// import it from the add-on.
//
// The capture core (spec §6 Capture; F21, F23, F24) — pure (no Minecraft imports, no clock, no globals), unit-tested
// against a voxel fake world in tests/unit/capture_plan.test.mjs.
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
//   mapColor?(hit) → {red, green, blue} 0..1 (minecraft:map_color tintedColor), blockName?(hit) → localizationKey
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

import { rayCamera, rayDir, rayBox, rayExitCell, along, basisFromRotation, hitDistance, faceExitT } from "./core/raymath.js";
import { reach, chunkCache, chunkOf, CHUNK_SIZE, REACH_MAX } from "./core/reach.js";
import {
    packPixel, hazeWord, depthCode, faceFromDirection, SKY_WORD, KIND_BLOCK, KIND_ENTITY,
    HEAT_COLD, HEAT_AMBIENT, HEAT_ORGANIC, HEAT_LIGHT, HEAT_HOT, FLAG_WATER, FLAG_GLASS, FLAG_EMISSIVE, FLAG_FOLIAGE,
} from "./core/pixel.js";
import { blockColor, blockIdsV1 } from "./data/block_colors_v1.js";
import {
    ALBEDO_V1, nearestAlbedo, ALBEDO_MAP_COUNT, ALBEDO_TINT_START, ALBEDO_TINT_COUNT, ALBEDO_WATER_START,
    ALBEDO_WATER_COUNT,
} from "./data/albedo_v1.js";
import {
    entityColor, DEFAULT_ENTITY_COLOR, HEAT_WORD, ALBEDO_DYE_START, ALBEDO_ARMOR, ALBEDO_PLAYER_START,
    ALBEDO_PLAYER_COUNT,
} from "./data/entity_colors_v1.js";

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
 * }} CaptureWorld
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
 * }} EntitySnap
 *   color: the minecraft:color component value 0..15 (sheep, shulkers …); armor: the chest slot item id (players);
 *   name: the player's name (who, and the clothes colour hash).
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
 * }} CaptureParams
 *   origin: the eye or the telephoto location; basis (core/raymath.js), else yaw/pitch from getRotation();
 *   vfov: the FOV actually set (degrees); aspect: tan(h/2)/tan(v/2), default w/h; maxReach: 96;
 *   heightRange: the dimension's build height (max exclusive) for the sky rule and the chunk probe's y;
 *   uw: the eye block is water; waterTint: the eye block's map_color (default: the water map colour).
 */
/**
 * @typedef {{
 *   min: Vec3, max: Vec3, center: Vec3, albedo: number, heat: number, flags: number, key: string,
 *   player: boolean, mob: boolean, px: number, first: number,
 * }} EntityBox
 */
/**
 * @typedef {{
 *   pixels: number, casts: number, hops: number, throws: number, hopLimit: number,
 *   sky: number, haze: number, blocks: number, entities: number,
 *   lightReads: number, lightHits: number, lightErrors: number,
 *   reachMin: number, reachMax: number, unknown: string[],
 * }} CaptureStats
 *   casts: getBlockFromRay calls; hops: casts after a pixel's first; hopLimit: pixels that ran out of casts;
 *   lightReads: adapter light reads (one getLightLevel + one getSkyLightLevel each); lightHits: cache hits;
 *   unknown: block ids outside block_colors_v1, once each (the engine logs them once).
 */
/**
 * @typedef {{
 *   w: number, h: number, total: number, next: number,
 *   origin: Vec3, cam: RayCamera, maxReach: number, topY: number | undefined, uw: boolean, waterRgb: RGB,
 *   world: CaptureWorld, isLoaded: (cx: number, cz: number) => boolean,
 *   boxes: EntityBox[], words: Uint32Array,
 *   light: Map<string, number>, tints: Map<string, RGB | null>, names: Map<string, string>,
 *   blocks: Map<string, { key: string, px: number, first: number }>,
 *   unknownSeen: Set<string>, stats: CaptureStats,
 * }} CaptureJob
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

/**
 * A capture job for one photo: validates the snapshot, prepares the ray camera, the per-job chunk cache, the light
 * and tint caches and the entity boxes (those outside the view cone are dropped). Nothing is cast yet.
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
    const isLoaded = chunkCache((cx, cz) => {
        try {
            return world.isChunkLoaded({ x: cx * CHUNK_SIZE + 8, y: probeY, z: cz * CHUNK_SIZE + 8 }) === true;
        } catch {
            return false;
        }
    });
    const boxes = (params.entities ?? []).map(entityBox).filter((b) => inViewCone(b, origin, cam));
    return {
        w, h, total: w * h, next: 0,
        origin, cam, maxReach, topY: hr ? hr.max : undefined, uw: Boolean(params.uw),
        waterRgb: rgbOf(params.waterTint) ?? albedoRgb(blockColor("minecraft:water")?.albedo ?? 12),
        world, isLoaded, boxes,
        words: new Uint32Array(w * h),
        light: new Map(), tints: new Map(), names: new Map(), blocks: new Map(), unknownSeen: new Set(),
        stats: {
            pixels: 0, casts: 0, hops: 0, throws: 0, hopLimit: 0, sky: 0, haze: 0, blocks: 0, entities: 0,
            lightReads: 0, lightHits: 0, lightErrors: 0, reachMin: Infinity, reachMax: 0, unknown: [],
        },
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
 * Advances up to `budget` pixel rays (row-major from the top-left; a pixel's hops always finish in the same call)
 * and returns the getBlockFromRay calls made. Default 1 pixel (core/queue.js runSlice's unit of work); Infinity runs
 * to the end; a budget below 1 or a finished job does nothing (0). A throw from the adapter outside getBlockFromRay
 * propagates with the job still at the failing pixel.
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
    while (job.next < end) {
        casts += tracePixel(job, job.next);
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

/** @param {Vec3} v @returns {Vec3} */
const cellOf = (v) => ({ x: Math.floor(v.x), y: Math.floor(v.y), z: Math.floor(v.z) });


/**
 * Packed light (L << 4 | S) for a cell: read only where its chunk is loaded, else the fallback cell, else what the
 * engine returns there anyway (15/15, F21); cached per cell.
 * @param {CaptureJob} job @param {Vec3} cell @param {Vec3 | null} fallback
 */
function lightAt(job, cell, fallback) {
    let c = cell;
    if (!job.isLoaded(chunkOf(c.x), chunkOf(c.z))) {
        if (!fallback || !job.isLoaded(chunkOf(fallback.x), chunkOf(fallback.z))) return DEFAULT_LIGHT;
        c = fallback;
    }
    const key = c.x + "," + c.y + "," + c.z;
    const got = job.light.get(key);
    if (got !== undefined) {
        job.stats.lightHits++;
        return got;
    }
    let v;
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

/** @param {unknown} v a light reading → an integer 0..15 */
function level(v) {
    return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(15, Math.round(v))) : 0;
}

/**
 * The map_color reading of a hit (cached per block cell and type), or null.
 * @param {CaptureJob} job @param {RayHit} hit
 */
function tintOf(job, hit) {
    const l = hit.block.location;
    const key = hit.block.typeId + "|" + l.x + "," + l.y + "," + l.z;
    let v = job.tints.get(key);
    if (v === undefined) {
        try {
            v = job.world.mapColor ? rgbOf(job.world.mapColor(hit)) : null;
        } catch {
            v = null;
        }
        job.tints.set(key, v);
    }
    return v;
}

/** Counts a block pixel for the header's top list. @param {CaptureJob} job @param {RayHit} hit @param {number} k */
function countBlock(job, hit, k) {
    const typeId = hit.block.typeId;
    const b = job.blocks.get(typeId);
    if (b) { b.px++; return; }
    let key;
    try {
        key = job.world.blockName ? job.world.blockName(hit) : undefined;
    } catch {
        key = undefined;
    }
    job.blocks.set(typeId, { key: typeof key === "string" && key ? key : typeId, px: 1, first: k });
}

/**
 * @typedef {{ t: number, rgb: RGB, tint: boolean }} GlassLayer
 * @typedef {{ t: number, end: number, rgb: RGB, hit: RayHit }} WaterLayer
 */

/**
 * The colour, albedo and flags of something at distance t behind the layers met before it.
 * @param {CaptureJob} job @param {number} albedo @param {number} t
 * @param {GlassLayer | null} glass @param {WaterLayer | null} water
 * @param {boolean} [deep] the water itself (no bottom): the albedo is already in the water ramp
 * @returns {{ albedo: number, flags: number }}
 */
function throughLayers(job, albedo, t, glass, water, deep = false) {
    const g = glass && glass.t < t ? glass : null;
    /** @type {{ at: number, dw: number, rgb: RGB } | null} */
    const wl = deep ? null : water && water.t < t ? { at: water.t, dw: t - water.t, rgb: water.rgb } : job.uw ? { at: 0, dw: t, rgb: job.waterRgb } : null;
    let flags = (g ? FLAG_GLASS : 0) | (wl || deep ? FLAG_WATER : 0);
    const tinted = g !== null && g.tint;
    if (!wl && !tinted) return { albedo, flags };
    let c = albedoRgb(albedo);
    const glassFirst = tinted && wl !== null && /** @type {GlassLayer} */ (g).t > wl.at; // the glass lies under the water
    if (tinted && glassFirst) c = glassTint(c, /** @type {GlassLayer} */ (g).rgb);
    if (wl) c = mix(c, wl.rgb, waterMix(wl.dw));
    if (tinted && !glassFirst) c = glassTint(c, /** @type {GlassLayer} */ (g).rgb);
    return { albedo: nearestGeneral(c), flags };
}

/**
 * Traces pixel k (row-major) into job.words[k] and the counters. Returns the getBlockFromRay calls made.
 * @param {CaptureJob} job @param {number} k
 */
function tracePixel(job, k) {
    const i = k % job.w, j = (k - i) / job.w;
    const st = job.stats, o = job.origin, world = job.world;
    const d = rayDir(job.cam, i, j);
    const reachD = reach(o, d, job.isLoaded, job.maxReach);
    if (reachD < st.reachMin) st.reachMin = reachD;
    if (reachD > st.reachMax) st.reachMax = reachD;

    let from = o, at = 0, liquids = true, casts = 0, glassOut = false;
    let exclude = NO_TYPES; // never mutated: a re-cast builds a new list (the shared glass family when it is alone)
    /** @type {GlassLayer | null} */
    let glass = null;
    /** @type {WaterLayer | null} */
    let water = null;
    /** @type {{ hit: RayHit, entry: BlockColor | undefined, t: number } | null} */
    let final = null;
    let missed = false; // a clean miss (undefined): may be sky; anything else unresolved is haze

    for (;;) {
        if (casts >= MAX_HOPS) { st.hopLimit++; break; }
        const rest = Math.min(reachD, water ? water.end : Infinity) - at;
        const maxD = rest > 0 ? castSteps(from, d, rest) : 0;
        if (maxD < 1) break;
        /** @type {CastOptions} */
        const opts = { maxDistance: maxD, includeLiquidBlocks: liquids, includePassableBlocks: true };
        if (exclude.length) opts.excludeTypes = exclude;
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
                // once here, the later reads of this hit in this call are safe (the chunk can't start ticking mid-call)
                loc = hit.block.location;
                typeId = hit.block.typeId;
            }
        } catch {
            st.throws++;
            break;
        }
        if (!hit) { missed = true; break; }
        // the ray origin's own cell returned at its exit face (an eye inside leaves, F23): go on from the exit point. The
        // hit face tells it — faceLocation can't (F49) — and a partial shape hit from inside is struck on a face it enters
        if (loc.x === Math.floor(from.x) && loc.y === Math.floor(from.y) && loc.z === Math.floor(from.z)) {
            const ex = rayExitCell(from, d, loc);
            const tf = faceExitT(from, d, loc, hit.face);
            if (ex && tf !== null && Math.abs(tf - ex.t) <= EXIT_TOL) {
                const step = ex.t + EXIT_STEP;
                from = along(from, d, step);
                at += step;
                continue;
            }
        }
        // the distance from the ray and the hit cell, never from the cast's own start backwards (F49)
        const t = hitDistance(o, d, loc, hit.face, hit.faceLocation, at);
        const entry = blockColor(typeId);
        const kind = entry ? entry.kind : "solid";
        if (kind === "glass" && !isBars(typeId)) {
            if (!glass) glass = { t, rgb: albedoRgb(/** @type {BlockColor} */ (entry).albedo), tint: /** @type {BlockColor} */ (entry).tint === true };
            if (!glassOut) {
                glassOut = true;
                exclude = exclude.length ? exclude.concat(glassFamily()) : glassFamily();
            }
            continue; // from the same origin
        }
        if (kind === "invisible") {
            if (!exclude.includes(typeId)) exclude = exclude.concat([typeId]);
            continue; // from the same origin
        }
        if (kind === "liquid" && !(/** @type {BlockColor} */ (entry).hot) && liquids) {
            // water: only air → water is ever hit (F23); look for the bottom without liquids, ≤ WATER_DEPTH below
            at = t + EXIT_STEP;
            from = along(o, d, at);
            water = { t, end: at + WATER_DEPTH, rgb: tintOf(job, hit) ?? albedoRgb(/** @type {BlockColor} */ (entry).albedo), hit };
            liquids = false;
            continue;
        }
        final = { hit, entry, t };
        break;
    }
    st.casts += casts;
    if (casts > 1) st.hops += casts - 1;

    // how far an entity may be and still win: the block hit, the water's reach, or the ray's reach
    const tMax = final ? final.t : water ? Math.min(water.end, reachD) : reachD;
    // entities: the nearer of block and entity wins (a tie goes to the block)
    let best = -1, bestT = tMax, bestFace = "Up";
    for (let b = 0; b < job.boxes.length; b++) {
        const box = job.boxes[b];
        const bh = rayBox(o, d, box.min, box.max, bestT);
        if (bh && bh.t < bestT) { best = b; bestT = bh.t; bestFace = bh.face; }
    }

    let word;
    if (best >= 0) {
        const box = job.boxes[best];
        const seen = throughLayers(job, box.albedo, bestT, glass, water);
        const lv = lightAt(job, cellOf(box.center), cellOf(along(o, d, bestT)));
        word = packPixel({
            kind: KIND_ENTITY, albedo: seen.albedo, L: lv >> 4, S: lv & 15, heat: box.heat,
            face: faceFromDirection(bestFace), depth: depthCode(bestT), flags: box.flags | seen.flags,
        });
        box.px++;
        if (box.first < 0) box.first = k;
        st.entities++;
    } else if (final) {
        const { hit, entry, t } = final;
        const typeId = hit.block.typeId;
        let albedo, flags = 0;
        if (!entry) {
            if (!job.unknownSeen.has(typeId)) { job.unknownSeen.add(typeId); st.unknown.push(typeId); }
            const c = tintOf(job, hit);
            albedo = c ? nearestGeneral(c) : MID_GREY;
        } else {
            albedo = entry.top !== undefined && hit.face === "Up" ? entry.top : entry.albedo;
            if (entry.biome === "grass" || entry.biome === "foliage") {
                const c = tintOf(job, hit);
                if (c) albedo = nearestAlbedo(c[0], c[1], c[2], ALBEDO_TINT_START, TINT_RAMP_END);
            }
            if (isFoliage(typeId)) flags |= FLAG_FOLIAGE;
            if (entry.kind === "emissive" || (entry.kind === "liquid" && entry.hot)) flags |= FLAG_EMISSIVE;
        }
        const seen = throughLayers(job, albedo, t, glass, water);
        const loc = hit.block.location, n = NORMALS[hit.face] ?? NORMALS.Up;
        const lv = lightAt(job, { x: loc.x + n.x, y: loc.y + n.y, z: loc.z + n.z }, loc);
        word = packPixel({
            kind: KIND_BLOCK, albedo: seen.albedo, L: lv >> 4, S: lv & 15, heat: blockHeat(typeId, entry),
            face: faceFromDirection(hit.face), depth: depthCode(t), flags: flags | seen.flags,
        });
        st.blocks++;
        countBlock(job, water && water.t < t ? water.hit : hit, k); // a water-path pixel counts as water
    } else if (water) {
        // the water itself: no bottom within WATER_DEPTH (or the re-cast threw)
        const hit = water.hit, loc = hit.block.location, n = NORMALS[hit.face] ?? NORMALS.Up;
        const deep = nearestAlbedo(water.rgb[0], water.rgb[1], water.rgb[2], ALBEDO_WATER_START, WATER_RAMP_END);
        const seen = throughLayers(job, deep, water.t, glass, water, true);
        const lv = lightAt(job, { x: loc.x + n.x, y: loc.y + n.y, z: loc.z + n.z }, loc);
        word = packPixel({
            kind: KIND_BLOCK, albedo: seen.albedo, L: lv >> 4, S: lv & 15, heat: HEAT_AMBIENT,
            face: faceFromDirection(hit.face), depth: depthCode(water.t), flags: seen.flags,
        });
        st.blocks++;
        countBlock(job, hit, k);
    } else if (missed && d.y > SKY_MIN_DY) {
        word = SKY_WORD;
        st.sky++;
    } else {
        word = hazeWord(depthCode(reachD));
        st.haze++;
    }
    job.words[k] = word;
    st.pixels++;
    return casts;
}
