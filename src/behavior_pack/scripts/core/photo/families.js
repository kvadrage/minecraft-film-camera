// Which pattern a block wears: a block id -> a family: a coat for its top, its sides and its bottom. Pure.
//
// A coat is written "tile contrast how": the tile (tiles.js); the contrast it has near the camera, the standard deviation of the brightness against the mean;
//   spin   turned and mirrored by the cell's hash (ground seen from above: a lawn does not repeat from block to block). Walls are the same in every block, as in the game
//   pale, tan, bark   the dark marks have a hue of their own (HUES)
// MEASURED contrasts are the game's own (14 recorded screens, near faces, slow slopes taken off; at half the screen's size, which reads up to 15 % less than at
// full size: kept, for with the full values the pictures came out a little farther from the screens); the others are ASSUMED from the description of the material
// and marked by a tilde. `kind` says what the block's states change: log (its axis), front (the side it faces), door (its half), frame
// (what hangs in it); grass and leaf: their own tint; bench and frame: our own two blocks.

/** @typedef {{ tile: string, contrast: number, spin: boolean, hue: readonly number[] | null }} Coat */
/** @typedef {{ kind: "plain" | "log" | "front" | "door" | "grass" | "leaf" | "bench" | "frame", up: Coat | null, side: Coat | null, down: Coat | null, front: Coat | null }} Family */

/**
 * How much of a coat's contrast each channel of its dark marks takes. Measured on the game's near faces: the cracks of sand and sandstone are browner than their lumps, a birch's
 * marks a trace colder than its bark: without it the palette's nearest dark tone is brown.
 */
const HUES = { pale: Object.freeze([0.62, 1.08, 1.75]), tan: Object.freeze([0.8, 1.05, 1.6]), bark: Object.freeze([0.985, 1, 1.04]) };
const coats = new Map();
/** @param {string | null} s @returns {Coat | null} */
function coat(s) {
    if (s === null) return null;
    let c = coats.get(s);
    if (c === undefined) {
        const [tile, k, ...how] = s.split(" ");
        coats.set(s, (c = { tile, contrast: Number(k.replace("~", "")), spin: how.includes("spin"), hue: HUES[how.find((h) => h !== "spin")] ?? null }));
    }
    return c;
}
/** @param {string | null} up @param {string | null} [side] @param {string | null} [down] @returns {Family} */
const all = (up, side = up, down = up, kind = "plain", front = null) => ({ kind: /** @type {any} */ (kind), up: coat(up), side: coat(side), down: coat(down), front: coat(front) });
const log = (end, side) => all(end, side, end, "log");
const facing = (up, side, front, down = up) => all(up, side, down, "front", front);

const EARTH = "earth .23", BOARDS = "planks .17", ROCK = "rock .087", NONE = null;
const WOODS = "oak|spruce|birch|jungle|acacia|dark_oak|darkoak|pale_oak|mangrove|cherry|bamboo|crimson|warped|poplar|wooden";
const DYES = "white|orange|magenta|light_blue|yellow|lime|pink|gray|light_gray|silver|cyan|purple|blue|brown|green|red|black";

/** Ids by rule, the first that fits (without the name space and the prefixes waxed_, infested_, petrified_, double_, normal_). @type {[RegExp, Family | null][]} */
const RULES = [
    // see-through and liquid things, and what has no surface of its own
    [/^sea_lantern$/, all("lamp .13")],
    [/glass|candle|torch|button$|lantern$|chain$|_bars$|_rail$|skull$|_head$|repeater$|comparator$|lightning_rod$/, NONE],
    [/^(air|water|flowing_water|barrier|light_block.*|structure_void|bubble_column|web|fire|soul_fire|portal|end_portal|end_gateway|redstone_wire|trip.*|rail|campfire|soul_campfire|end_rod|lever|flower_pot|frame|glow_frame|bell|brewing_stand|cake|conduit|unknown|allow|deny|border_block|invisible_bedrock)$/, NONE],
    // ground
    [/^grass_block$/, all("lawn .105 spin", EARTH, EARTH, "grass")],
    [/^(podzol|dirt_podzol)$/, all("litter ~.15 spin", EARTH, EARTH)],
    [/^mycelium$/, all("lawn ~.1 spin", EARTH, EARTH)],
    [/^farmland$/, all("furrows ~.17", EARTH, EARTH)],
    [/^grass_path$|^dirt_path$/, all("trodden ~.09 spin", EARTH, EARTH)],
    [/^(coarse_dirt|dirt_with_roots|rooted_dirt)$/, all("earth ~.21 spin")],
    [/^dirt/, all("earth .23 spin", EARTH)],
    [/gravel$/, all("pebbles ~.16 spin")],
    [/^(red_|suspicious_)?sand$/, all("fine .048 spin tan", "fine .03 tan")],
    [/^soul_sand$/, all("pebbles ~.13 spin")],
    [/^soul_soil$|mud$|^muddy/, all("mottled ~.09 spin")],
    [/coral_block$/, all("pebbles ~.11 spin")],
    [/^clay$/, all("flecks ~.035 spin")],
    [/moss_(block|carpet)$/, all("lawn ~.1 spin")],
    [/snow/, all("fine ~.015 spin")],
    [/(^|_)ice$/, all("streaks ~.05")],
    // masonry: the brick kinds before their stones
    [/^mossy_stone_brick/, all("mossAshlar ~.17")],
    [/^chiseled_(stone_brick|tuff|polished_blackstone|deepslate|nether_brick|resin_brick|sulfur|cinnabar)/, all("slabEdge ~.15")],
    [/stone_brick|^stonebrick/, all("ashlar ~.16")],
    [/^(cracked_)?deepslate_brick/, all("setts ~.2")],
    [/deepslate_tile/, all("plates4 ~.22")],
    [/tuff_brick/, all("ashlar ~.12")],
    [/nether_brick/, all("setts ~.25")],
    [/polished_blackstone_brick/, all("setts ~.18")],
    [/end_brick|end_stone_brick/, all("setts ~.08")],
    [/(mud|resin|cinnabar|sulfur)_brick/, all("setts ~.13")],
    [/quartz_brick/, all("setts ~.035")],
    [/prismarine_brick/, all("setts ~.1")],
    [/^brick/, all("bricks .18")],   // three colours, as strong as drawn: the game's near face
    // stone
    [/^mossy_cobblestone/, all("mossCobbles .208")],
    [/^cobblestone/, all("cobbles .232")],
    [/^cobbled_deepslate/, all("rubble ~.2")],
    [/^smooth_stone/, all("rock ~.04", "slabEdge ~.07")],
    [/^polished_(andesite|diorite|granite|tuff|cinnabar|sulfur)/, all("polished ~.08")],
    [/^polished_(deepslate|blackstone)/, all("polished ~.12")],
    [/^(andesite)/, all("speckle ~.07 spin")],
    [/^(diorite|granite|tuff|cinnabar|sulfur|potent_sulfur)/, all("speckle ~.09 spin")],
    [/^calcite/, all("veins ~.03 spin")],
    [/^dripstone_block/, all("speckle ~.12 spin")],
    [/^(pointed_dripstone|sulfur_spike|icicle)/, all("columns ~.13")],
    [/(deepslate_|^|lit_|nether_)(coal_ore)/, all("coal ~.2")],
    [/iron_ore/, all("iron ~.13")],
    [/gold_ore/, all("gold ~.17")],
    [/diamond_ore/, all("diamond ~.16")],
    [/redstone_ore/, all("redstone ~.16")],
    [/lapis_ore/, all("lapis ~.17")],
    [/emerald_ore/, all("emerald ~.16")],
    [/copper_ore/, all("copper ~.13")],
    [/quartz_ore/, all("quartz ~.2")],
    [/^deepslate|^reinforced_deepslate/, all("slate ~.12", "slate ~.13", "slate ~.12", "log")],
    [/^(stone|stonecutter)/, all(ROCK)],
    [/^bedrock/, all("rubble ~.33 spin")],
    [/obsidian/, all("veins ~.28 spin")],
    [/^(gilded_)?blackstone/, all("rubble ~.15")],
    [/^smooth_basalt/, all("flecks ~.08 spin")],
    [/basalt/, log("rings ~.09", "columns ~.13")],
    [/^netherrack/, all("pebbles ~.19 spin")],
    [/_nylium$/, all("speckle ~.15 spin", "pebbles ~.19 spin")],
    [/magma/, all("magma ~.33 spin")],
    [/glowstone/, all("rubble ~.19 spin")],
    [/wart_block$/, all("pebbles ~.15 spin")],
    [/ancient_debris/, all("rings ~.15", "columns ~.15")],
    [/end_stone/, all("flecks ~.05 spin")],
    [/purpur_pillar/, log("rings ~.06", "columns ~.08")],
    [/purpur/, all("slabs ~.08")],
    [/^smooth_(red_)?sandstone/, all("fine ~.025 spin")],
    [/^(cut|chiseled)_(red_)?sandstone/, all("fine ~.03 spin", "slabEdge ~.06")],
    [/sandstone/, all("fine ~.03 spin", "courses .075 pale", "flecks ~.05 spin")],
    [/^dark_prismarine/, all("plates4 ~.13")],
    [/^prismarine/, all("pebbles ~.1 spin")],
    [/quartz_pillar/, log("rings ~.03", "columns ~.035")],
    [/quartz/, all("plate ~.02")],
    // leaves, logs, boards
    [/^spruce_leaves/, all("needles .3", undefined, undefined, "leaf")],
    [/^birch_leaves/, all("sprigs .357 spin", undefined, undefined, "leaf")],
    [/leaves/, all("foliage .323 spin", undefined, undefined, "leaf")],
    [/^(vine|cave_vines.*|weeping_vines|twisting_vines|glow_lichen|sculk_vein|azalea|flowering_azalea|.*hanging_moss|hanging_roots)$/, all("foliage ~.24")],
    [/mushroom_stem/, all("flecks ~.04")],
    [/^stripped_.*(wood|hyphae)$/, all("stripped ~.07", "stripped ~.07", "stripped ~.07", "log")],
    [/^stripped_/, log("rings ~.15", "stripped ~.07")],
    [/^birch_wood$/, all("birch .2 bark", "birch .2 bark", "birch .2 bark", "log")],
    [/^birch_log$/, log("rings ~.17", "birch .2 bark")],
    [/^acacia_log$/, log("rings ~.17", "bark .14")],
    [/_(wood|hyphae)$/, all("bark .243", "bark .243", "bark .243", "log")],
    [/_log$|^(crimson|warped)_stem$|^bamboo_block$|^creaking_heart$/, log("rings ~.17", "bark .243")],
    [/^mangrove_roots/, all("lattice ~.35")],
    [/sapling|propagule|fungus|_roots$|^bamboo$/, NONE],
    [/iron_(trap)?door/, all("doorLow ~.12", "doorUp ~.12", "doorLow ~.12", "door")],
    [/trapdoor/, all("lattice ~.22")],
    [/door$/, all("doorLow ~.27", "doorUp ~.27", "doorLow ~.27", "door")],
    [/chiseled_bookshelf/, all(BOARDS, "books ~.33")],
    [/bookshelf/, all(BOARDS, "books .407")],
    [/_shelf$/, all(BOARDS, "books ~.3")],
    // made things
    // a chest shows 14 of its 16 texels each way: a coat's contrast is the whole tile's, so 14/16 of what is measured on the part one sees (side .33, front .376)
    [/ender_chest/, facing("chestTop ~.175", "chestSide ~.175", "chestFront ~.22")],
    [/(^|_)chest$/, facing("chestTop ~.26", "chestSide .289", "chestFront .329")],
    [/^crafting_table$/, all("tableTop ~.42", "tableSide .5", BOARDS)],   // its side measured .555, on one dark face only
    [/^lit_(blast_)?(furnace|smoker)/, facing("slabEdge ~.12", "slabEdge ~.12", "ovenLit ~.4")],
    [/furnace|smoker/, facing("slabEdge ~.12", "slabEdge ~.12", "oven ~.4")],
    [/^(dispenser|dropper|observer|crafter)$/, facing("slabEdge ~.12", "slabEdge ~.12", "holes ~.22")],
    [/^barrel$/, all("crate ~.22", "staves ~.22")],
    [/^(composter|scaffolding|ladder)$/, all("crate ~.25", "staves ~.25")],
    [/^(cartography_table|fletching_table|smithing_table|loom|lectern|noteblock|jukebox)$/, all("crate ~.2")],
    [/^bee(hive|_nest)$/, all("sheets ~.17")],
    [/piston/, all(BOARDS, "cobbles ~.18")],
    [/tnt/, all("plates4 ~.2", "powderKeg ~.35", "plates4 ~.2")],
    [/^hay_block$/, log("strawEnd ~.2", "straw .428")],
    [/^target$/, all("strawEnd ~.12")],
    [/^(carved_pumpkin|lit_pumpkin)$/, facing("ribs ~.12", "ribs ~.12", "gourd ~.3")],
    [/^(pumpkin|melon_block)$/, all("ribs ~.12")],
    [/^cactus$/, all("rings ~.14", "spikes ~.17")],
    [/mushroom_block/, all("flecks ~.05 spin")],
    [/sponge/, all("holes ~.14 spin")],
    [/^bone_block$/, log("rings ~.05", "columns ~.04")],
    [/^dried_kelp_block$/, all("sheets ~.2")],
    [/^(honey_block|slime|shroomlight|.*froglight|redstone_lamp|lit_redstone_lamp)$/, all("slabEdge ~.1")],
    [/^honeycomb_block$/, all("plates4 ~.09")],
    [/^sculk/, all("sculk ~.4 spin")],
    [/^lava|^flowing_lava/, all("mottled ~.12 spin")],
    [/command_block|jigsaw|structure_block|lodestone|beacon|respawn_anchor|enchanting_table|end_portal_frame|vault|trial_spawner|mob_spawner/, all("plates4 ~.18")],
    // metals and minerals
    [/cut_copper/, all("plates4 ~.09")],
    [/copper_(grate|trapdoor)/, all("lattice ~.25")],
    [/copper/, all("plate ~.05")],
    [/^iron_block$/, all("sheets ~.035")],
    [/^(gold|diamond|emerald|redstone|netherite)_block$/, all("plate ~.09")],
    [/^(lapis|coal|resin|amethyst|raw_.*|budding_amethyst)_?(block|amethyst)?$/, all("rubble ~.13")],
    [/^(anvil|chipped_anvil|damaged_anvil|cauldron|hopper|grindstone|heavy_core)/, all("flecks ~.08")],
    // cloth and clay
    [/glazed_terracotta/, all("plates4 ~.17")],
    [/terracotta|hardened_clay/, all("flecks ~.03 spin")],
    [/concrete_powder/, all("fine ~.05 spin")],
    [/concrete/, NONE],
    // white, yellow, red and blue measured: a dark dye's stitches stand out more (of a tile in three colours the number counts them all alike, the eye the green most)
    [/^yellow_(wool|carpet)/, all("clothYellow .045")],
    [/^red_(wool|carpet)/, all("clothRed .051")],
    [/^(green|brown|purple|cyan|magenta)_(wool|carpet)/, all("cloth .075")],
    [/^blue_(wool|carpet)/, all("clothBlue .04")],
    [/^(gray|black)_(wool|carpet)/, all("cloth .1")],
    [new RegExp(`^(${DYES})_(wool|carpet)|^wool|^carpet|bed$|shulker_box|banner`), all("cloth .054")],
    // plants: upright blades; flowers and what else is small stay plain
    [/^(short_grass|tall_grass|fern|large_fern|bush|firefly_bush|short_dry_grass|tall_dry_grass|deadbush|reeds|seagrass|kelp|nether_sprouts|wheat|carrots|potatoes|beetroot|nether_wart|melon_stem|pumpkin_stem|sweet_berry_bush)$/, all("blades .12")],
    [/^leaf_litter$|petals$|^wildflowers$/, all("mottled ~.15 spin")],
    // whatever else is made of a wood
    [/(^|_)birch(_|$)/, all("planksPale .115")],   // measured: oak .18, birch .1; pale wood has streaks of its own, for the palette's sake (tiles.js plank)
    [new RegExp(`(^|_)(${WOODS})(_|$)|^(fence_gate|standing_sign|wall_sign|trapped_chest)$`), all(BOARDS)],
    [/flower|orchid|allium|bluet|tulip|daisy|poppy|dandelion|lily|rose|peony|lilac|blossom|coral|cocoa|dripleaf|pickle|chorus|pitcher|mushroom$/, NONE],
];
/** Our own two blocks: whole pictures in their own colours (tiles.js OWN), so a contrast says nothing here. @type {Map<string, Family>} */
const OURS = new Map([["filmcam:darkroom_table", all("benchTop 1", "benchSide 1", "benchFoot 1", "bench")], ["filmcam:photo_frame", all("frameWood 1", "frameWood 1", "frameWood 1", "frame")]]);
/** The rest: something mild that cannot be wrong. */
const REST = all("flecks ~.05 spin");
/** @type {Map<string, Family | null>} */
const KNOWN = new Map();

/** @param {string} typeId @returns {Family | null} null: no pattern */
export function familyOf(typeId) {
    let f = KNOWN.get(typeId);
    if (f === undefined) {
        const id = typeId.slice(typeId.indexOf(":") + 1).replace(/^waxed_/, "").replace(/^(infested|petrified|double|normal)_/, "");
        f = REST;
        if (!typeId.startsWith("minecraft:")) f = OURS.get(typeId) ?? null;   // another add-on's block: nothing is known about it
        else for (const [re, family] of RULES) if (re.test(id)) { f = family; break; }
        KNOWN.set(typeId, f);
    }
    return f;
}

// ---- which way a block lies or looks: a small number kept with its surface ----
const FACING = { down: 1, up: 0, north: 2, south: 3, west: 5, east: 4 }, FACING_INT = [1, 0, 2, 3, 5, 4], DOOR_INT = [3, 5, 2, 4];
/** The side a block faces as a direction code + 1, or 0. */
function facingOf(h) {
    const c = h.state("minecraft:cardinal_direction") ?? h.state("minecraft:facing_direction") ?? h.state("facing_direction");
    if (typeof c === "string") return (FACING[c] ?? -1) + 1;
    if (typeof c === "number") return (FACING_INT[c] ?? -1) + 1;
    const d = h.state("direction");
    return typeof d === "number" ? (DOOR_INT[d] ?? -1) + 1 : 0;
}
/** By the kind of a family. */
const TAGS = {
    /** a log's axis: 1 east - west, 2 north - south, 0 upright */
    log(h) { const a = h.state("pillar_axis"); return a === "x" ? 1 : a === "z" ? 2 : 0; },
    front: facingOf,
    /** 1: the upper half */
    door: (h) => (h.state("upper_block_bit") ? 1 : 0),
    /** 1: the wood of the Photo Frame's back and edges; 2 and more: its front, + what hangs in it; 0: not known (the films of 0.3.0) */
    frame(h) {
        const side = FACING[h.state("minecraft:block_face")], pic = h.state("filmcam:pic");
        return side === undefined ? 0 : side !== h.dir ? 1 : typeof pic === "number" && pic >= 0 && pic <= 4 ? 2 + Math.floor(pic) : 2;
    },
};
/** What the capture asks a hit block of this type for, once a cell, face and part, or null. @param {string} typeId @returns {((h: { state: (name: string) => unknown, dir: number }) => number) | null} */
export const tagger = (typeId) => TAGS[familyOf(typeId)?.kind] ?? null;
