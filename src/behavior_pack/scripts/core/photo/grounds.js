// The ground a pattern is laid on, for the blocks whose colour was MEASURED: the mean of the game's own faces (top, north / south, east / west; full daylight, sRGB
// 0..255) from 0.2.1's calibration (tests/unit/retail_calib.mjs, RETAIL_BLOCKS: our own measurements, 2-3 poses each). 0.2.1 keeps the NEAREST of its 223 table
// colours instead; a frame that stores the block itself does not have to. Slabs, stairs, walls and carpets take the colour of what they are made of.
const FACES = {
    stone: "124 124 124  99 99 99  74 74 74",
    cobblestone: "125 125 125  100 100 100  75 75 75",
    stone_bricks: "121 120 121  96 96 96  72 72 72",
    smooth_stone: "158 158 158  126 126 126  95 95 95",
    andesite: "134 134 135  107 108 108  80 80 81",
    granite: "146 101 84  117 81 67  88 61 51",
    diorite: "186 186 186  149 149 150  112 112 112",
    deepslate: "86 86 88  63 63 65  47 47 49",
    brick_block: "149 96 82  120 77 65  90 58 49",
    oak_planks: "160 129 77  129 104 63  97 78 47",
    spruce_planks: "113 84 48  91 67 38  68 50 29",
    birch_planks: "189 172 119  152 138 96  114 104 72",
    dark_oak_planks: "66 43 20  53 34 16  40 26 12",
    oak_log: "152 122 73  86 67 40  65 51 30",
    // The next two are weaker evidence: not from the calibration's own scenes but the ratio of the recorded game screens to our picture over the bark's inner pixels (birch in views
    // d and h, acacia in c and e), the shade under the trees taken out by the oak beside it. 0.2.1 has birch at quartz's white and acacia at stone's grey. Tops: 0.2.1's.
    // Birch's sides were measured again over the whole bark, dashes too, in seven views beside 1.26.70: they had been a tenth too light.
    birch_log: "215 203 157  160 159 157  120 119 117",
    // The next two: the mean of the block's own near face on a recorded day screen each (east / west), the others by the usual shades; the log's top is spruce planks'.
    spruce_log: "113 84 48  47 30 13  35 22 10",
    mossy_cobblestone: "110 118 94  88 94 75  66 71 56",
    acacia_log: "216 127 51  79 73 67  59 55 50",
    sand: "216 204 160  190 180 141  162 153 120",
    // Not measured (no recorded screen shows one): a pale sea green, from its description. 0.2.1 has it at quartz's white, which leaves a white hole in the picture.
    sea_lantern: "205 224 216  205 224 216  205 224 216",
    red_sand: "188 101 32  166 89 29  141 76 24",
    sandstone: "220 211 168  171 160 123  128 121 92",
    dirt: "132 95 66  106 76 53  79 57 39",
    coarse_dirt: "117 84 58  94 67 47  71 51 35",
    // Not from the calibration either: the mean of the path's own pixels on two recorded day screens (views f and i, (128,107,59), (133,109,58), (130,107,57)); its few side pixels
    // there read like dirt's. 0.2.1 draws it at its map colour, dirt's reddish brown.
    grass_path: "130 108 58  106 76 53  79 57 39",
    gravel: "130 126 125  104 101 100  78 75 75",
    clay: "158 163 176  126 131 141  95 98 106",
    snow: "245 250 250  196 200 200  147 150 150",
    white_wool: "230 232 233  184 186 186  138 139 140",
    orange_wool: "237 116 19  189 93 15  142 70 11",
    magenta_wool: "186 67 177  149 54 141  112 40 106",
    light_blue_wool: "57 172 214  46 138 171  34 103 128",
    // East / west measured (147, 117, 23): nearest to it the palette has only olive codes. This one stays golden, light and dark weave too.
    yellow_wool: "245 195 39  196 156 31  153 117 20",
    lime_wool: "110 182 26  88 146 20  66 109 15",
    pink_wool: "234 139 169  187 111 135  140 83 102",
    gray_wool: "62 67 71  49 54 56  37 40 42",
    light_gray_wool: "140 140 132  112 112 106  84 84 79",
    cyan_wool: "21 136 143  17 108 114  12 81 86",
    purple_wool: "120 41 169  96 33 136  72 25 102",
    blue_wool: "52 56 155  42 45 124  31 34 93",
    brown_wool: "112 71 40  90 56 32  67 42 24",
    green_wool: "84 107 27  67 86 22  50 65 16",
    red_wool: "159 39 34  127 31 27  95 23 20",
    black_wool: "21 21 26  16 17 20  12 13 15",
    white_concrete: "204 210 211  163 168 169  122 126 126",
    orange_concrete: "220 95 1  177 76 1  133 57 0",
    magenta_concrete: "166 47 156  133 38 125  100 29 94",
    light_blue_concrete: "35 135 196  28 108 157  21 81 118",
    yellow_concrete: "237 172 22  190 138 17  142 104 12",
    lime_concrete: "93 166 25  74 133 19  56 100 14",
    pink_concrete: "211 99 141  169 80 113  126 60 84",
    gray_concrete: "54 57 61  43 46 49  32 34 37",
    light_gray_concrete: "123 123 113  98 98 91  74 74 68",
    cyan_concrete: "21 117 134  17 94 107  12 70 80",
    purple_concrete: "98 31 154  79 25 123  59 19 93",
    blue_concrete: "44 46 141  35 37 113  27 28 85",
    brown_concrete: "95 59 31  76 47 25  57 35 19",
    green_concrete: "72 90 36  58 72 29  44 54 22",
    red_concrete: "140 32 32  112 26 26  84 19 19",
    black_concrete: "8 10 15  7 8 12  5 6 9",
    hardened_clay: "150 93 67  120 74 53  90 56 40",
    white_terracotta: "207 175 158  165 140 127  124 105 95",
    red_terracotta: "141 60 46  113 48 37  85 36 28",
    orange_terracotta: "159 83 37  127 66 30  96 50 22",
    iron_block: "219 219 219  176 176 176  132 132 132",
    gold_block: "244 208 61  196 168 51  147 126 38",
    diamond_block: "99 235 225  83 189 181  62 142 136",
    emerald_block: "42 201 87  32 160 69  25 120 52",
    lapis_block: "30 66 138  24 53 110  18 40 83",
    redstone_block: "166 23 4  131 18 3  99 14 3",
    coal_block: "16 16 16  13 13 13  9 9 9",
    netherrack: "96 38 38  78 30 30  58 23 23",
    obsidian: "15 11 24  10 7 16  6 4 9",
    packed_ice: "137 174 243  112 142 197  84 106 148",
    moss_block: "88 108 44  70 87 36  53 65 27",
    mud: "59 57 60  48 45 48  36 34 36",
    hay_block: "164 137 12  132 109 30  99 82 23",
    bookshelf: "159 129 77  90 72 44  67 54 33",
    crafting_table: "122 74 43  103 85 57  76 61 38",
};
/** What a shape is made of. Bedrock names cobblestone stairs stone_stairs. */
const MADE_OF = { stone_stairs: "cobblestone", normal_stone_stairs: "stone", normal_stone_slab: "stone", stone_slab: "smooth_stone", stone_block_slab: "smooth_stone", bricks: "brick_block", light_gray_carpet: "light_gray_wool", silver_wool: "light_gray_wool" };
const SHAPE = /^(?:double_)?(.+?)(?:_double)?_(?:slab|stairs|wall|carpet|fence|fence_gate|pressure_plate)$/;
const READY = new Map();

/** A log's colours by its axis (patterns.js KINDS.log: 0 upright, 1 along x, 2 along z): bark and ends change places when it lies. @param {number[][]} g groundOf's */
export function lying(g) {
    const bark = g[2].map((x) => x / 0.8), under = bark.map((x) => x / 2), end = (k) => g[0].map((x) => x * k);
    return [g, [bark, under, g[2], g[3], end(0.6), end(0.6), g[6], g[7]], [bark, under, end(0.8), end(0.8), g[4], g[5], g[6], g[7]]];
}

/** Colours 0..1 by direction code (surface.js: up, down, north, south, east, west, two diagonals), or null: not measured. @param {string} typeId */
export function groundOf(typeId) {
    const id = typeId.slice(typeId.indexOf(":") + 1);
    let g = READY.get(id);
    if (g !== undefined) return g;
    const m = SHAPE.exec(id), n = m ? m[1] : id;
    const key = [Object.hasOwn(MADE_OF, id) ? MADE_OF[id] : id, id, n, n + "s", n + "_block", n + "_planks", n + "_wool"].find((k) => Object.hasOwn(FACES, k));   // own keys only: another add-on may name a block "constructor"
    if (key === undefined) g = null;
    else {
        const v = FACES[key].split(/ +/).map((x) => Number(x) / 255), top = v.slice(0, 3), ns = v.slice(3, 6), ew = v.slice(6, 9);
        g = [top, top.map((x) => x / 2), ns, ns, ew, ew, ns, ns];   // the underside at half the top, 0.2.1's FACE_SHADE: not measured
    }
    READY.set(id, g);
    return g;
}
