// SCRATCH COPY for the stage-2 capture spike (spikes/stage2/capture): core/capture_plan.js with SAFE optimizations —
// the words and the header counters must stay bit-identical to the original (checked by the spike on real captures).
//   O1 reach fast path: when every chunk column within maxReach of the origin is loaded, reach() = maxReach (exact)
//   O2 numeric cache keys (light cells, map-colour cells, chunk columns) instead of strings built per pixel
//   O3 one engine read per hit (hit.block / typeId / location / face read once; the original re-reads them)
//   O4 per-type info cache (blockColor, glass/water/invisible rules, foliage, heat) and per-cell tint albedo cache
//      (the original runs nearestAlbedo over 64 tint entries on EVERY grass/leaves pixel)
//   O5 screen-space culling of entity boxes (a box is slab-tested only on the pixels its projected corners cover)
//   O6 no per-pixel allocations on the common path (scratch cast options, inline pixel packing, no layer objects)
// The original header follows.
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

import { rayCamera, rayDir, rayBox, rayExitCell, along, basisFromRotation, hitDistance, faceExitT } from "./raymath.js";
import { reach, chunkCache, chunkOf, CHUNK_SIZE, REACH_MAX } from "./reach.js";
import {
    packPixel, hazeWord, depthCode, faceFromDirection, SKY_WORD, KIND_BLOCK, KIND_ENTITY,
    HEAT_COLD, HEAT_AMBIENT, HEAT_ORGANIC, HEAT_LIGHT, HEAT_HOT, FLAG_WATER, FLAG_GLASS, FLAG_EMISSIVE, FLAG_FOLIAGE,
} from "./pixel.js";
import { blockColor, blockIdsV1 } from "../data/block_colors_v1.js";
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


// ── QUALITY TRIAL (params.mobModels; not bit-identical): a few mobs as boxes of a simple model instead of one AABB ──
// Parts in model pixels (1/16 block) around the feet centre, the mob facing +z at yaw 0: [x0, y0, z0, x1, y1, z1, albedo]
// (albedo: ALBEDO_V1 index; -1 = the entity's own albedo, e.g. the sheep's wool dye or a player's clothes).
const M = { white: 192, bone: 193, lgrey: 194, grey: 195, charcoal: 196, black: 197, cream: 198, tan: 199, brown: 200, dbrown: 201, pink: 202, pinkb: 203, red: 204, orange: 206, blue: 171 };
/** @type {Record<string, number[][]>} */
export const MOB_MODELS = {
    "minecraft:cow": [
        [-6, 11, -8, 6, 21, 10, M.dbrown], [-6.05, 13, -3, 6.05, 19, 4, M.white], [-4, 15, 10, 4, 23, 16, M.dbrown],
        [-3, 15, 16, 3, 18, 17, M.cream], [-5, 21, 12, -4, 24, 13, M.bone], [4, 21, 12, 5, 24, 13, M.bone],
        [-2, 9, -2, 2, 11, 3, M.pink],
        [-6, 0, -7, -2, 11, -3, M.white], [2, 0, -7, 6, 11, -3, M.dbrown], [-6, 0, 5, -2, 11, 9, M.dbrown], [2, 0, 5, 6, 11, 9, M.white],
    ],
    "minecraft:pig": [
        [-5, 6, -8, 5, 14, 8, M.pink], [-4, 8, 8, 4, 16, 16, M.pink], [-2, 9, 16, 2, 12, 17, M.pinkb],
        [-5, 0, -7, -1, 6, -3, M.pink], [1, 0, -7, 5, 6, -3, M.pink], [-5, 0, 3, -1, 6, 7, M.pink], [1, 0, 3, 5, 6, 7, M.pink],
    ],
    "minecraft:sheep": [
        [-6, 9, -8, 6, 20, 9, -1], [-3, 15, 8, 3, 21, 15, M.cream], [-3.5, 19, 8, 3.5, 21.5, 12, -1],
        [-5, 0, -7, -1, 10, -3, M.cream], [1, 0, -7, 5, 10, -3, M.cream], [-5, 0, 4, -1, 10, 8, M.cream], [1, 0, 4, 5, 10, 8, M.cream],
    ],
    "minecraft:chicken": [
        [-3, 5, -4, 3, 11, 4, M.white], [-2, 9, 3, 2, 15, 6, M.white], [-2, 11, 6, 2, 13, 8, M.orange], [-1, 9, 6, 1, 11, 7, M.red],
        [-4, 6, -3, -3, 10, 3, M.white], [3, 6, -3, 4, 10, 3, M.white], [-2, 0, 0, -1, 5, 1, M.orange], [1, 0, 0, 2, 5, 1, M.orange],
    ],
    "minecraft:player": [
        [-4, 0, -2, 0, 12, 2, M.blue], [0, 0, -2, 4, 12, 2, M.blue], [-4, 12, -2, 4, 24, 2, -1],
        [-8, 12, -2, -4, 24, 2, M.tan], [4, 12, -2, 8, 24, 2, M.tan], [-4, 24, -4, 4, 32, 4, M.tan], [-4.1, 29.5, -4.1, 4.1, 32.1, 4.1, M.dbrown],
    ],
};

/** Attaches a model to an entity box (params.mobModels): feet, yaw, scale, parts in blocks, the rotated model's world AABB. */
function attachModel(box, e) {
    const parts = MOB_MODELS[e.typeId];
    if (!parts || typeof e.yaw !== "number") return;
    let top = 0;
    for (const p of parts) top = Math.max(top, p[4]);
    const sc = (2 * e.extent.y) / (top / 16);
    const k = sc / 16;
    const th = (e.yaw * Math.PI) / 180, cs = Math.cos(th), sn = Math.sin(th);
    const feet = { x: e.center.x, y: e.center.y - e.extent.y, z: e.center.z };
    const P = parts.map((p) => ({ min: { x: p[0] * k, y: p[1] * k, z: p[2] * k }, max: { x: p[3] * k, y: p[4] * k, z: p[5] * k }, albedo: p[6] < 0 ? box.albedo : p[6] }));
    let mn = { x: Infinity, y: Infinity, z: Infinity }, mx = { x: -Infinity, y: -Infinity, z: -Infinity };
    for (const q of P) for (const X of [q.min.x, q.max.x]) for (const Y of [q.min.y, q.max.y]) for (const Z of [q.min.z, q.max.z]) {
        const wx = feet.x + X * cs - Z * sn, wy = feet.y + Y, wz = feet.z + X * sn + Z * cs;
        mn = { x: Math.min(mn.x, wx), y: Math.min(mn.y, wy), z: Math.min(mn.z, wz) };
        mx = { x: Math.max(mx.x, wx), y: Math.max(mx.y, wy), z: Math.max(mx.z, wz) };
    }
    box.model = { parts: P, feet, cs, sn };
    box.min = mn; box.max = mx; // the culling / pre-test box encloses the rotated model
}

/** The nearest model part a ray hits: { t, face (world), albedo } or null. */
function rayModel(box, o, d, tMax) {
    const m = box.model;
    const rx = o.x - m.feet.x, ry = o.y - m.feet.y, rz = o.z - m.feet.z;
    const lo = { x: rx * m.cs + rz * m.sn, y: ry, z: -rx * m.sn + rz * m.cs };
    const ld = { x: d.x * m.cs + d.z * m.sn, y: d.y, z: -d.x * m.sn + d.z * m.cs };
    let best = null;
    for (const q of m.parts) {
        const h = rayBox(lo, ld, q.min, q.max, best ? best.t : tMax);
        if (h && (!best || h.t < best.t)) best = { t: h.t, lface: h.face, albedo: q.albedo };
    }
    if (!best) return null;
    // the local face normal back to the world
    const N = { West: [-1, 0, 0], East: [1, 0, 0], Down: [0, -1, 0], Up: [0, 1, 0], North: [0, 0, -1], South: [0, 0, 1] }[best.lface];
    const wx = N[0] * m.cs - N[2] * m.sn, wz = N[0] * m.sn + N[2] * m.cs;
    const face = N[1] > 0 ? "Up" : N[1] < 0 ? "Down" : Math.abs(wx) >= Math.abs(wz) ? (wx > 0 ? "East" : "West") : (wz > 0 ? "South" : "North");
    return { t: best.t, face, albedo: best.albedo };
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
    const boxes = (params.entities ?? []).map((e, i) => {
        const b = entityBox(e, i);
        if (/** @type {any} */ (params).mobModels === true) attachModel(b, e);
        return b;
    }).filter((b) => inViewCone(b, origin, cam));
    const job = {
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
        // ── optimization state (spike) ──
        ox: Math.floor(origin.x), oy: Math.floor(origin.y), oz: Math.floor(origin.z),
        ocx: chunkOf(origin.x), ocz: chunkOf(origin.z),
        lightN: new Map(), tintN: new Map(), chunkN: new Map(), typeInfo: new Map(),
        optsPlain: { maxDistance: 0, includeLiquidBlocks: true, includePassableBlocks: true },
        optsEx: { maxDistance: 0, includeLiquidBlocks: true, includePassableBlocks: true, excludeTypes: NO_TYPES },
        plantPass: /** @type {any} */ (params).plantPass === true,
        order: /** @type {Int32Array | null} */ (null), copied: 0,
        allLoaded: false, isLoadedFast: /** @type {any} */ (null), boxRows: /** @type {number[][]} */ ([]), boxRect: /** @type {number[][]} */ ([]),
    };
    // O1: every chunk column of the square around the origin loaded → reach() returns maxReach for every ray
    let all = maxReach > 0;
    for (let cx = chunkOf(origin.x - maxReach); all && cx <= chunkOf(origin.x + maxReach); cx++) {
        for (let cz = chunkOf(origin.z - maxReach); cz <= chunkOf(origin.z + maxReach); cz++) {
            if (!isLoaded(cx, cz)) { all = false; break; }
        }
    }
    job.allLoaded = all;
    job.isLoadedFast = (cx, cz) => loadedCol(job, cx, cz);
    // O5: the pixel rectangle of every box (its 8 corners projected; a box reaching behind the camera plane: all)
    for (let j = 0; j < h; j++) job.boxRows.push([]);
    for (let b = 0; b < boxes.length; b++) {
        const r = boxRect(boxes[b], origin, cam, w, h);
        job.boxRect.push(r);
        for (let j = r[2]; j <= r[3]; j++) job.boxRows[j].push(b);
    }
    // TRIAL (params.adaptive; not exact): the half-resolution grid first, then every other pixel copies its grid
    // neighbours when they all carry the same word, else it is traced
    if (/** @type {any} */ (params).adaptive === true) {
        const order = new Int32Array(w * h);
        let q = 0;
        for (let j = 0; j < h; j += 2) for (let i = 0; i < w; i += 2) order[q++] = j * w + i;
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (i % 2 || j % 2) order[q++] = j * w + i;
        job.order = order;
    }
    return job;
}

/**
 * The pixel rectangle [i0, i1, j0, j1] (inclusive, clamped, 1 px margin) that can contain a box's projection; the whole
 * picture when a corner lies on or behind the camera plane; an empty one (i0 > i1) when it is off the picture.
 * @param {EntityBox} b @param {Vec3} o @param {RayCamera} cam @param {number} w @param {number} h
 * @returns {number[]}
 */
function boxRect(b, o, cam, w, h) {
    let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
    const xs = [b.min.x, b.max.x], ys = [b.min.y, b.max.y], zs = [b.min.z, b.max.z];
    for (let a = 0; a < 2; a++) for (let c = 0; c < 2; c++) for (let e = 0; e < 2; e++) {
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
    return [Math.max(0, Math.floor(i0) - 1), Math.min(w - 1, Math.ceil(i1) + 1), Math.max(0, Math.floor(j0) - 1), Math.min(h - 1, Math.ceil(j1) + 1)];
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
        if (job.order) {
            const k = job.order[job.next];
            const i = k % job.w, j = (k - i) / job.w;
            if (i % 2 || j % 2) {
                const w = job.w, words = job.words;
                let v = -1, same = true, n = 0;
                for (const jj of j % 2 ? [j - 1, j + 1] : [j]) for (const ii of i % 2 ? [i - 1, i + 1] : [i]) {
                    if (ii < 0 || jj < 0 || ii >= w || jj >= job.h) continue;
                    const x = words[jj * w + ii];
                    if (n++ === 0) v = x; else if (x !== v) same = false;
                }
                if (n >= 2 && same) { words[k] = v; job.copied++; job.stats.pixels++; job.next++; continue; }
            }
            casts += tracePixel(job, k);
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

// ── Per pixel (optimized; same results as the original) ───────────────────────

/** @param {Vec3} v @returns {Vec3} */
const cellOf = (v) => ({ x: Math.floor(v.x), y: Math.floor(v.y), z: Math.floor(v.z) });

/** O2: job.isLoaded behind a numeric cache for the columns near the origin. */
function loadedCol(job, cx, cz) {
    const dx = cx - job.ocx + 64, dz = cz - job.ocz + 64;
    if (dx < 0 || dx > 127 || dz < 0 || dz > 127) return job.isLoaded(cx, cz);
    const key = dx * 128 + dz;
    let v = job.chunkN.get(key);
    if (v === undefined) { v = job.isLoaded(cx, cz); job.chunkN.set(key, v); }
    return v;
}

/**
 * Packed light (L << 4 | S) for the cell (x, y, z), or the fallback cell (fx, fy, fz) (has = false: none) — as lightAt.
 */
function lightAtXYZ(job, x, y, z, has, fx, fy, fz) {
    if (!loadedCol(job, Math.floor(x / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE))) {
        if (!has || !loadedCol(job, Math.floor(fx / CHUNK_SIZE), Math.floor(fz / CHUNK_SIZE))) return DEFAULT_LIGHT;
        x = fx; y = fy; z = fz;
    }
    const dx = x - job.ox + 512, dy = y - job.oy + 512, dz = z - job.oz + 512;
    const numeric = dx >= 0 && dx < 1024 && dy >= 0 && dy < 1024 && dz >= 0 && dz < 1024;
    const map = numeric ? job.lightN : job.light;
    const key = numeric ? (dx * 1024 + dy) * 1024 + dz : x + "," + y + "," + z;
    const got = map.get(key);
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
    map.set(key, v);
    return v;
}

/** @param {unknown} v a light reading → an integer 0..15 */
function level(v) {
    return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(15, Math.round(v))) : 0;
}

/**
 * The map_color entry of a hit cell { rgb, tint, gen, deep } (rgb null when absent; the three albedos lazily), cached per
 * cell and type (O2: numeric cell keys near the origin, else the original string key).
 * @param {CaptureJob} job @param {RayHit} hit @param {string} typeId @param {Vec3} l
 */
function tintEntry(job, hit, typeId, l) {
    const dx = l.x - job.ox + 512, dy = l.y - job.oy + 512, dz = l.z - job.oz + 512;
    const numeric = dx >= 0 && dx < 1024 && dy >= 0 && dy < 1024 && dz >= 0 && dz < 1024;
    let e;
    if (numeric) {
        const key = (dx * 1024 + dy) * 1024 + dz;
        e = job.tintN.get(key);
        if (e !== undefined && e.typeId === typeId) return e;
        if (e !== undefined) return tintEntrySlow(job, hit, typeId, l); // another type in this cell: the original key
        e = newTint(job, hit, typeId);
        job.tintN.set(key, e);
        return e;
    }
    return tintEntrySlow(job, hit, typeId, l);
}
function tintEntrySlow(job, hit, typeId, l) {
    const key = typeId + "|" + l.x + "," + l.y + "," + l.z;
    let e = job.tints.get(key);
    if (e === undefined) { e = newTint(job, hit, typeId); job.tints.set(key, e); }
    return e;
}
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
 * QUALITY TRIAL (not a safe optimization; params.plantPass): the share of a cell a thin plant sprite covers — a ray
 * passes through it otherwise (short grass and ferns are mostly air in the game; the engine hits their whole box).
 * @param {string} typeId
 */
function plantCover(typeId) {
    const bare = typeId.slice(typeId.indexOf(":") + 1);
    if (bare === "short_grass" || bare === "fern" || bare === "short_dry_grass" || bare === "deadbush") return 0.3;
    if (bare === "tall_grass" || bare === "large_fern" || bare === "tall_dry_grass") return 0.4;
    return 0.55; // flowers, saplings, crops …
}
/** A deterministic [0, 1) per pixel and cell (murmur-style finaliser, like core/develop.js hash32). */
function pixHash(i, j, x, y, z) {
    let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul(j | 0, 0x165667b1) ^ Math.imul((x * 73856093) ^ (y * 19349663) ^ (z * 83492791), 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** O4: everything the hit rules read from the type, once per type. */
function typeInfoOf(job, typeId) {
    let ti = job.typeInfo.get(typeId);
    if (ti === undefined) {
        const entry = blockColor(typeId);
        const kind = entry ? entry.kind : "solid";
        ti = {
            entry, kind,
            glassLayer: kind === "glass" && !isBars(typeId),
            invisible: kind === "invisible",
            water: kind === "liquid" && !(/** @type {BlockColor} */ (entry).hot),
            rgb: entry ? albedoRgb(entry.albedo) : null,
            tint: entry ? entry.tint === true : false,
            biomeTinted: entry ? entry.biome === "grass" || entry.biome === "foliage" : false,
            flags: entry ? (isFoliage(typeId) ? FLAG_FOLIAGE : 0) | (entry.kind === "emissive" || (entry.kind === "liquid" && entry.hot) ? FLAG_EMISSIVE : 0) : 0,
            heat: blockHeat(typeId, entry),
            cover: entry && entry.kind === "plant" && isFoliage(typeId) ? plantCover(typeId) : 1,
        };
        job.typeInfo.set(typeId, ti);
    }
    return ti;
}

/** Counts a block pixel for the header's top list (typeId already read). */
function countBlockT(job, typeId, hit, k) {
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

/** The original throughLayers (used only when a layer or an underwater eye is involved). */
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

const FACE_CODE = Object.freeze({ Up: 0, Down: 3, North: 1, South: 1, East: 2, West: 2 });
/** faceFromDirection without the property lookup helper (throws like it on an unknown name). @param {string} f */
function faceCode(f) {
    const v = FACE_CODE[f];
    if (v === undefined) return faceFromDirection(f);
    return v;
}

/**
 * Traces pixel k (row-major) into job.words[k] and the counters. Returns the getBlockFromRay calls made.
 * @param {CaptureJob} job @param {number} k
 */
function tracePixel(job, k) {
    const i = k % job.w, j = (k - i) / job.w;
    const st = job.stats, o = job.origin, world = job.world;
    const d = rayDir(job.cam, i, j);
    const reachD = job.allLoaded ? job.maxReach : reach(o, d, job.isLoadedFast, job.maxReach);
    if (reachD < st.reachMin) st.reachMin = reachD;
    if (reachD > st.reachMax) st.reachMax = reachD;

    let from = o, at = 0, liquids = true, casts = 0, glassOut = false;
    let exclude = NO_TYPES;
    /** @type {GlassLayer | null} */
    let glass = null;
    /** @type {any} */
    let water = null;
    /** @type {any} */
    let hitF = null, typeF = "", locF = o, faceF = "Up", infoF = null, tF = 0;
    let missed = false;

    for (;;) {
        if (casts >= MAX_HOPS) { st.hopLimit++; break; }
        const rest = Math.min(reachD, water ? water.end : Infinity) - at;
        const maxD = rest > 0 ? castSteps(from, d, rest) : 0;
        if (maxD < 1) break;
        let opts;
        if (exclude.length) { opts = job.optsEx; opts.excludeTypes = exclude; } else opts = job.optsPlain;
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
        const t = hitDistance(o, d, loc, face, hit.faceLocation, at);
        const ti = typeInfoOf(job, typeId);
        if (ti.glassLayer) {
            if (!glass) glass = { t, rgb: ti.rgb, tint: ti.tint };
            if (!glassOut) {
                glassOut = true;
                exclude = exclude.length ? exclude.concat(glassFamily()) : glassFamily();
            }
            continue;
        }
        if (ti.invisible || (job.plantPass && ti.cover < 1 && pixHash(i, j, loc.x, loc.y, loc.z) >= ti.cover)) {
            if (!exclude.includes(typeId)) exclude = exclude.concat([typeId]);
            continue;
        }
        if (ti.water && liquids) {
            at = t + EXIT_STEP;
            from = along(o, d, at);
            const te = tintEntry(job, hit, typeId, loc);
            water = { t, end: at + WATER_DEPTH, rgb: te.rgb ?? ti.rgb, hit, typeId, loc, face, te };
            liquids = false;
            continue;
        }
        hitF = hit; typeF = typeId; locF = loc; faceF = face; infoF = ti; tF = t;
        break;
    }
    st.casts += casts;
    if (casts > 1) st.hops += casts - 1;

    const tMax = hitF ? tF : water ? Math.min(water.end, reachD) : reachD;
    let best = -1, bestT = tMax, bestFace = "Up", bestAlb = -1;
    const row = job.boxRows[j];
    for (let q = 0; q < row.length; q++) {
        const b = row[q];
        const r = job.boxRect[b];
        if (i < r[0] || i > r[1]) continue;
        const box = job.boxes[b];
        const bh = rayBox(o, d, box.min, box.max, bestT);
        if (bh && bh.t < bestT) {
            if (box.model) {
                const mh = rayModel(box, o, d, bestT);
                if (mh && mh.t < bestT) { best = b; bestT = mh.t; bestFace = mh.face; bestAlb = mh.albedo; }
            } else { best = b; bestT = bh.t; bestFace = bh.face; bestAlb = -1; }
        }
    }

    const layered = glass !== null || water !== null || job.uw;
    let word;
    if (best >= 0) {
        const box = job.boxes[best];
        let alb = bestAlb >= 0 ? bestAlb : box.albedo, fl = 0;
        if (layered) { const seen = throughLayers(job, alb, bestT, glass, water); alb = seen.albedo; fl = seen.flags; }
        const p = along(o, d, bestT);
        const lv = lightAtXYZ(job, Math.floor(box.center.x), Math.floor(box.center.y), Math.floor(box.center.z), true, Math.floor(p.x), Math.floor(p.y), Math.floor(p.z));
        word = ((KIND_ENTITY << 30) | (alb << 22) | ((lv >> 4) << 18) | ((lv & 15) << 14) | (box.heat << 11) | (faceCode(bestFace) << 9) | (depthCode(bestT) << 4) | (box.flags | fl)) >>> 0;
        box.px++;
        if (box.first < 0) box.first = k;
        st.entities++;
    } else if (hitF) {
        const ti = infoF, entry = ti.entry;
        let albedo, flags = 0;
        if (!entry) {
            if (!job.unknownSeen.has(typeF)) { job.unknownSeen.add(typeF); st.unknown.push(typeF); }
            const te = tintEntry(job, hitF, typeF, locF);
            if (te.gen < 0) te.gen = te.rgb ? nearestGeneral(te.rgb) : MID_GREY;
            albedo = te.gen;
        } else {
            albedo = entry.top !== undefined && faceF === "Up" ? entry.top : entry.albedo;
            if (ti.biomeTinted) {
                const te = tintEntry(job, hitF, typeF, locF);
                if (te.rgb) {
                    if (te.tint < 0) te.tint = nearestAlbedo(te.rgb[0], te.rgb[1], te.rgb[2], ALBEDO_TINT_START, TINT_RAMP_END);
                    albedo = te.tint;
                }
            }
            flags = ti.flags;
        }
        let fl = 0;
        if (layered) { const seen = throughLayers(job, albedo, tF, glass, water); albedo = seen.albedo; fl = seen.flags; }
        const n = NORMALS[faceF] ?? NORMALS.Up;
        const lv = lightAtXYZ(job, locF.x + n.x, locF.y + n.y, locF.z + n.z, true, locF.x, locF.y, locF.z);
        word = ((KIND_BLOCK << 30) | (albedo << 22) | ((lv >> 4) << 18) | ((lv & 15) << 14) | (ti.heat << 11) | (faceCode(faceF) << 9) | (depthCode(tF) << 4) | (flags | fl)) >>> 0;
        st.blocks++;
        if (water && water.t < tF) countBlockT(job, water.typeId, water.hit, k);
        else countBlockT(job, typeF, hitF, k);
    } else if (water) {
        const loc = water.loc, n = NORMALS[water.face] ?? NORMALS.Up;
        const te = water.te;
        let deep;
        if (te.rgb === null || te.rgb !== water.rgb) deep = nearestAlbedo(water.rgb[0], water.rgb[1], water.rgb[2], ALBEDO_WATER_START, WATER_RAMP_END);
        else { if (te.deep < 0) te.deep = nearestAlbedo(water.rgb[0], water.rgb[1], water.rgb[2], ALBEDO_WATER_START, WATER_RAMP_END); deep = te.deep; }
        const seen = throughLayers(job, deep, water.t, glass, water, true);
        const lv = lightAtXYZ(job, loc.x + n.x, loc.y + n.y, loc.z + n.z, true, loc.x, loc.y, loc.z);
        word = ((KIND_BLOCK << 30) | (seen.albedo << 22) | ((lv >> 4) << 18) | ((lv & 15) << 14) | (HEAT_AMBIENT << 11) | (faceCode(water.face) << 9) | (depthCode(water.t) << 4) | seen.flags) >>> 0;
        st.blocks++;
        countBlockT(job, water.typeId, water.hit, k);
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
