// The tables and small helpers that both sides of the photo ask: the capture (what a ray does there) and the drawing (how it looks). A leaf: it imports
// nothing, so neither side has to import the other. tests/unit/photo_looks.test.mjs compares every table with its source.

/** What a thing answers the ray that struck it (hit.js). KEEP: the engine's hit stands. HIT: another hit. PASS: nothing there, the ray goes on in the next
 * cell. SKIP: the ray goes on past every block of this type. */
export const KEEP = 0, HIT = 1, PASS = 2, SKIP = 3;

/** A type id without "minecraft:"; another add-on's keeps its namespace. @param {string} t */
export const bare = (t) => (t.startsWith("minecraft:") ? t.slice(10) : t);
/** ... and back, for a name out of a film: `minecraft:` is put back only where the name has no ":" (another add-on's keeps its own). */
export const full = (/** @type {string} */ t) => (t === "" || t.includes(":") ? t : "minecraft:" + t);
/** Own small random numbers, the same everywhere: 0 <= next() < 1. */
export function rng(seed) {
    let s = (Math.imul(seed | 0, 0x9e3779b1) ^ 0x5bd1e995) | 0 || 1;
    return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
}

/** Leaf blocks, all kinds (they are lit and shaded like nothing else). @param {string} t */
export const leaves = (t) => t.endsWith("leaves") || t.endsWith("leaves_flowered");
/** Leaves that keep the engine's own tint and are not held green, neither their base (air.js) nor their pattern (patterns.js): the savanna's acacias, olive as
 * in the game (green 0.95 x red). Empty: every tree is held green. */
export const OWN_TINT = new Set(["acacia_leaves"]);
/** The map's own blue in map_color's water tint (without it the biome's water colour is left), and the plains' tint for a water that tells none. */
export const MAP_WATER = [113, 132, 255], PLAINS_WATER = [30.1, 90.6, 245];
/** What lies behind a water surface is read, and what stands in the water drawn, at most this far below it along the ray, in blocks. */
export const PHOTO_WATER = 24;
/** Below this open-sky level the corners keep the block light (torches), above it the sky's (the shade). */
export const NIGHT = 10;

// ---- core/capture_plan.js's ----
/** A tinting glass (tint: true) darkens what is behind it by up to this much, toward its own colour. */
export const GLASS_DARKEN = 0.4;
/**
 * materials: blocks whose stored map colour — after MAP_TEXTURE — is still off the game's texture by ΔE76 2 or more:
 * [top, side, bottom] entries (null: the table's own, or the biome tint of the grass block's top), the face struck shaded
 * as usual. The block (and the slabs, stairs, walls, carpets of the same texture), its texture colour in the game — a top
 * as measured, a side ÷ the side's shade — and the mean ΔE76 over its measured faces, stored entry → this one:
 *   smooth stone (158,158,158) 168: 9.7 → 2.0   diorite (186,186,186) 3: 21.9 → 4.2   bricks (149,96,82) 10: 21.8 → 4.6
 *   dirt (132,95,66) 200: 7.9 → 5.8   coarse dirt (117,84,58) 200: 10.9 → 3.8   terracotta (150,93,67) 10: 29.7 → 5.1
 *   white wool (230,232,233) 192: 7.8 → 1.1   orange wool (237,116,19) 161: 12.2 → 6.9   blue wool (52,56,155) 171:
 *   7.2 → 5.0   brown wool (112,70,40) 172: 10.1 → 6.1   red wool (159,39,34) 204: 7.4 → 3.4   white concrete
 *   (204,210,211) 3: 14.4 → 2.9   orange concrete (220,95,1) 161: 14.9 → 10.9   light blue concrete (35,135,196) 150:
 *   11.5 → 8.9   iron block (219,219,219) 178: 15.1 → 2.9   redstone block (166,23,4) 174: 32.6 → 10.9   netherrack
 *   (96,38,38) 54: 18.8 → 6.4   mud (59,57,60) 196: 13.0 → 2.4   hay bale (164,137,12) top, (164,136,38) sides 77: 23.1
 *   / 21.8 → 3.4 / 4.3   bookshelf sides (112,90,55) 34: 12.6 → 4.0 (its top keeps 13)   crafting table top (122,74,43)
 *   172: 17.9 → 5.9, sides (128,104,67) 68: 8.5 → 6.0 (its bottom keeps the planks' 13)   grass block sides (121,95,62) 34: 17.3
 *   → 5.8 — the game draws them in the dirt-like side texture, the picture in the green tint — and its bottom dirt's
 *   200 (the top keeps the grass tint).
 * @type {Readonly<Record<string, readonly (number | null)[]>>}
 */
export const MATERIAL_BLOCKS = Object.freeze(Object.fromEntries([
    [["smooth_stone", "smooth_stone_slab", "smooth_stone_double_slab"], [168, 168, 168]],
    [["diorite", "diorite_slab", "diorite_double_slab", "diorite_stairs", "diorite_wall"], [3, 3, 3]],
    [["brick_block", "brick_slab", "brick_double_slab", "brick_stairs", "brick_wall"], [10, 10, 10]],
    [["dirt", "coarse_dirt"], [200, 200, 200]],
    [["hardened_clay"], [10, 10, 10]],
    [["white_wool", "white_carpet", "white_wool_slab", "white_wool_double_slab", "white_wool_stairs"], [192, 192, 192]],
    [["orange_wool", "orange_carpet", "orange_wool_slab", "orange_wool_double_slab", "orange_wool_stairs",
        "orange_concrete", "orange_concrete_slab", "orange_concrete_double_slab", "orange_concrete_stairs"], [161, 161, 161]],
    [["blue_wool", "blue_carpet", "blue_wool_slab", "blue_wool_double_slab", "blue_wool_stairs"], [171, 171, 171]],
    [["brown_wool", "brown_carpet", "brown_wool_slab", "brown_wool_double_slab", "brown_wool_stairs"], [172, 172, 172]],
    [["red_wool", "red_carpet", "red_wool_slab", "red_wool_double_slab", "red_wool_stairs"], [204, 204, 204]],
    [["white_concrete", "white_concrete_slab", "white_concrete_double_slab", "white_concrete_stairs"], [3, 3, 3]],
    [["light_blue_concrete", "light_blue_concrete_slab", "light_blue_concrete_double_slab", "light_blue_concrete_stairs"], [150, 150, 150]],
    [["iron_block"], [178, 178, 178]],
    [["redstone_block"], [174, 174, 174]],
    [["netherrack"], [54, 54, 54]],
    [["mud"], [196, 196, 196]],
    [["hay_block"], [77, 77, 77]],
    [["bookshelf"], [null, 34, null]],
    [["crafting_table"], [172, 68, null]],
    [["grass_block"], [null, 34, 200]],
].flatMap(([ids, e]) => /** @type {string[]} */ (ids).map((id) => [id, Object.freeze(/** @type {(number | null)[]} */ (e))]))));
/**
 * materials: the game's tinted leaves = their map_color tintedColor (F79: the leaves' map colour × the foliage tint) ×
 * this per kind and channel (the leaf texture, see-through in Fancy graphics) × LEAF_SHADE by the face. Measured tops,
 * plains: oak (56,80,23), jungle (62,87,22), acacia (58,82,24), dark oak (60,85,24), mangrove (55,78,21) over the tint
 * (64,92,25); birch (54,69,35) over (69,90,46); spruce (41,63,39) over (53,83,53).
 * @type {Readonly<Record<string, readonly number[]>>}
 */
export const LEAF_TEXTURE = Object.freeze({
    oak_leaves: Object.freeze([0.878, 0.869, 0.908]), jungle_leaves: Object.freeze([0.976, 0.949, 0.9]),
    acacia_leaves: Object.freeze([0.902, 0.885, 0.96]), dark_oak_leaves: Object.freeze([0.933, 0.927, 0.956]),
    mangrove_leaves: Object.freeze([0.856, 0.845, 0.848]), birch_leaves: Object.freeze([0.773, 0.767, 0.765]),
    spruce_leaves: Object.freeze([0.775, 0.765, 0.739]),
});
/**
 * materials: a crown's faces in the game, by the code of the face struck (up, north/south, east/west, down) — flatter than
 * a solid block's (0.6 east/west): the seven tinted kinds' north/south faces 0.81, east/west 0.69 of the top (0.77–0.85
 * and 0.65–0.75 by kind and channel), the floating cubes' bottoms 0.70.
 */
export const LEAF_SHADE = Object.freeze([1, 0.8, 0.68, 0.7]);

// ---- plants.js's ----
/** What stands on the ground and is no block, for the choice of a handler (no drawing is made for it). */
export const PLANTS = Object.freeze(new Set([
    "short_grass", "tall_grass", "short_dry_grass", "tall_dry_grass", "fern", "large_fern", "bush", "firefly_bush", "deadbush", "sweet_berry_bush",
    "reeds", "wheat", "carrots", "potatoes", "beetroot", "nether_wart", "melon_stem", "pumpkin_stem", "torchflower_crop", "pitcher_crop",
    "brown_mushroom", "red_mushroom", "web", "bamboo_sapling", "pointed_dripstone", "lilac", "rose_bush", "peony", "sunflower", "pitcher_plant",
    "poppy", "dandelion", "cornflower", "allium", "azure_bluet", "oxeye_daisy", "blue_orchid", "lily_of_the_valley", "wither_rose", "torchflower",
    "red_tulip", "orange_tulip", "white_tulip", "pink_tulip", "closed_eyeblossom", "oak_sapling", "spruce_sapling", "birch_sapling", "jungle_sapling",
    "acacia_sapling", "dark_oak_sapling", "cherry_sapling", "pale_oak_sapling",
]));
/** All flowers, single and double. */
export const BLOOMS = Object.freeze(new Set([
    "poppy", "dandelion", "cornflower", "allium", "azure_bluet", "oxeye_daisy", "blue_orchid", "lily_of_the_valley", "wither_rose", "torchflower",
    "red_tulip", "orange_tulip", "white_tulip", "pink_tulip", "closed_eyeblossom", "lilac", "rose_bush", "peony", "sunflower", "pitcher_plant",
]));
/** Plants of two cells. */
export const TALL_PLANTS = Object.freeze(new Set([
    "tall_grass", "large_fern", "lilac", "rose_bush", "peony", "sunflower", "pitcher_plant",
]));
