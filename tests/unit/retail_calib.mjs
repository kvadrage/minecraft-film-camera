// The retail game's colours of blocks, leaves, plants and water (calib-mat, 2026-12-18): retail Android 26.70 in the
// emulator — software GLES, not the iPad — against BDS 1.26.70.3, plains, tod 6000, clear, sky light 15, Fancy graphics,
// smooth lighting. Each colour is the game's mean over a face's inner quad (0.25-block margin) on 2–3 poses at 15–25
// blocks; the plants' the mean over their own pixels (the same pose with and without the plant) at 10–12 blocks, with
// the two means of those pixels and their shares. Shared by tests/unit/develop.test.mjs (MAP_TEXTURE, FACE_SHADE) and
// tests/unit/capture_rules.test.mjs (the materials rule) — the samples the constants are recomputed from.

/**
 * Per block id: e — the ALBEDO_V1 entry the 0.2.0 capture stores for it ([top, sides] where they differ: the oak log's
 * end grain, the grass block's tint); top, ns, ew — the game's top, north/south (mean of both) and east/west faces; mt —
 * its top and sides are different textures; foliage — the capture flags it foliage.
 * @type {Readonly<Record<string, { e: number | number[], top: number[], ns: number[], ew: number[], mt?: boolean, foliage?: boolean }>>}
 */
export const RETAIL_BLOCKS = Object.freeze({
    stone: { e: 11, top: [123.6, 123.6, 123.6], ns: [99.1, 99.1, 99.1], ew: [74.3, 74.3, 74.3] },
    cobblestone: { e: 11, top: [125.0, 124.5, 124.8], ns: [100.4, 99.9, 100.2], ew: [75.1, 74.9, 74.9] },
    stone_bricks: { e: 11, top: [121.0, 120.4, 121.0], ns: [96.0, 95.7, 96.0], ew: [72.2, 71.8, 72.2] },
    smooth_stone: { e: 11, top: [157.7, 157.7, 157.7], ns: [126.4, 126.4, 126.4], ew: [94.8, 94.8, 94.8] },
    andesite: { e: 11, top: [134.2, 134.3, 134.7], ns: [107.4, 107.6, 107.8], ew: [80.4, 80.4, 80.8] },
    granite: { e: 10, top: [146.2, 101.0, 84.3], ns: [117.3, 81.0, 67.4], ew: [88.0, 60.7, 50.5] },
    diorite: { e: 14, top: [185.7, 185.5, 186.0], ns: [149.3, 149.1, 149.7], ew: [112.2, 112.2, 112.4] },
    deepslate: { e: 59, top: [85.8, 85.8, 88.0], ns: [63.0, 63.0, 65.0], ew: [47.2, 47.2, 48.7], mt: true },
    brick_block: { e: 28, top: [148.6, 96.1, 81.9], ns: [119.7, 77.0, 65.3], ew: [89.8, 57.5, 49.0] },
    oak_planks: { e: 13, top: [159.5, 128.9, 77.4], ns: [128.6, 104.0, 62.5], ew: [96.5, 77.7, 46.5] },
    spruce_planks: { e: 34, top: [113.2, 83.7, 47.7], ns: [90.7, 67.2, 38.3], ew: [68.0, 50.2, 28.7] },
    birch_planks: { e: 2, top: [189.3, 172.3, 119.1], ns: [151.7, 138.3, 95.7], ew: [113.9, 103.8, 71.8] },
    dark_oak_planks: { e: 26, top: [66.1, 42.6, 20.4], ns: [52.8, 34.2, 15.9], ew: [39.8, 25.8, 12.1] },
    oak_log: { e: [13, 34], top: [152.0, 122.4, 73.3], ns: [86.0, 67.2, 40.2], ew: [64.9, 50.5, 29.9], mt: true },
    sand: { e: 2, top: [215.8, 204.0, 160.2], ns: [190.0, 179.6, 141.3], ew: [162.3, 152.7, 120.2] },
    red_sand: { e: 15, top: [187.8, 101.0, 32.4], ns: [165.6, 89.2, 28.9], ew: [140.9, 76.0, 24.4] },
    sandstone: { e: 2, top: [220.1, 211.2, 167.5], ns: [170.9, 160.4, 123.4], ew: [128.0, 120.5, 92.4], mt: true },
    dirt: { e: 10, top: [131.8, 94.6, 66.0], ns: [105.5, 75.9, 52.8], ew: [79.1, 56.9, 39.4] },
    coarse_dirt: { e: 10, top: [117.2, 84.0, 58.4], ns: [93.8, 67.2, 46.7], ew: [70.5, 50.6, 35.1] },
    gravel: { e: 11, top: [130.0, 125.6, 124.7], ns: [104.3, 100.6, 99.8], ew: [77.9, 75.3, 74.8] },
    clay: { e: 9, top: [157.9, 163.4, 176.3], ns: [126.3, 130.7, 141.0], ew: [94.8, 98.3, 106.2] },
    snow: { e: 8, top: [244.7, 250.2, 250.2], ns: [195.8, 200.2, 200.2], ew: [147.2, 150.2, 150.2] },
    white_wool: { e: 8, top: [229.8, 232.4, 232.8], ns: [183.7, 185.9, 186.3], ew: [137.8, 139.4, 139.8] },
    orange_wool: { e: 15, top: [236.5, 115.8, 19.0], ns: [189.4, 92.7, 15.1], ew: [142.1, 69.5, 11.4] },
    magenta_wool: { e: 16, top: [186.3, 67.4, 176.7], ns: [149.1, 54.0, 141.4], ew: [111.7, 40.4, 106.0] },
    light_blue_wool: { e: 17, top: [56.8, 172.0, 213.7], ns: [45.5, 137.6, 171.0], ew: [34.1, 103.2, 128.3] },
    yellow_wool: { e: 18, top: [244.7, 194.8, 38.8], ns: [195.8, 155.6, 31.0], ew: [146.8, 116.8, 23.2] },
    lime_wool: { e: 19, top: [110.1, 182.1, 25.6], ns: [88.2, 145.8, 20.3], ew: [66.1, 109.2, 15.1] },
    pink_wool: { e: 20, top: [233.8, 138.5, 169.1], ns: [187.1, 110.8, 135.4], ew: [140.4, 83.2, 101.5] },
    gray_wool: { e: 21, top: [61.7, 67.2, 70.5], ns: [49.3, 53.7, 56.2], ew: [37.0, 40.2, 42.2] },
    light_gray_wool: { e: 22, top: [139.8, 140.0, 132.4], ns: [111.7, 111.8, 105.8], ew: [83.7, 83.8, 79.4] },
    cyan_wool: { e: 23, top: [21.2, 135.6, 143.3], ns: [17.0, 108.2, 114.4], ew: [12.2, 81.2, 85.8] },
    purple_wool: { e: 24, top: [119.6, 41.0, 169.3], ns: [95.8, 33.1, 135.6], ew: [71.8, 24.8, 101.7] },
    blue_wool: { e: 25, top: [51.9, 56.1, 154.8], ns: [41.7, 45.0, 123.9], ew: [31.3, 33.7, 92.9] },
    brown_wool: { e: 26, top: [112.1, 70.5, 39.5], ns: [89.7, 56.3, 31.9], ew: [67.3, 42.2, 23.9] },
    green_wool: { e: 27, top: [83.5, 107.3, 27.3], ns: [66.7, 86.0, 21.7], ew: [50.0, 64.5, 16.3] },
    red_wool: { e: 28, top: [158.9, 38.7, 33.8], ns: [126.5, 30.9, 27.3], ew: [95.0, 23.1, 20.2] },
    black_wool: { e: 29, top: [20.6, 21.3, 25.5], ns: [16.1, 16.6, 20.1], ew: [12.1, 12.5, 15.1] },
    white_concrete: { e: 8, top: [204.1, 210.1, 211.1], ns: [163.1, 168.1, 168.7], ew: [122.4, 125.7, 126.3] },
    orange_concrete: { e: 15, top: [220.4, 95.1, 0.6], ns: [176.6, 76.4, 0.6], ew: [132.6, 57.3, 0.4] },
    magenta_concrete: { e: 16, top: [166.1, 47.4, 156.4], ns: [133.1, 38.2, 125.2], ew: [99.8, 28.6, 93.8] },
    light_blue_concrete: { e: 17, top: [34.6, 135.0, 195.9], ns: [28.2, 108.0, 156.5], ew: [21.2, 80.7, 117.5] },
    yellow_concrete: { e: 18, top: [237.0, 172.4, 21.5], ns: [189.9, 138.2, 17.2], ew: [142.3, 103.6, 12.4] },
    lime_concrete: { e: 19, top: [93.0, 165.8, 24.5], ns: [74.1, 132.8, 19.4], ew: [55.7, 99.6, 14.4] },
    pink_concrete: { e: 20, top: [210.5, 99.0, 140.9], ns: [168.5, 79.7, 112.6], ew: [125.9, 59.7, 84.2] },
    gray_concrete: { e: 21, top: [53.6, 56.6, 60.6], ns: [43.0, 45.6, 48.6], ew: [32.0, 34.0, 36.6] },
    light_gray_concrete: { e: 22, top: [123.0, 123.0, 113.0], ns: [98.3, 98.3, 90.8], ew: [73.8, 73.8, 68.0] },
    cyan_concrete: { e: 23, top: [21.4, 117.2, 134.2], ns: [17.1, 93.8, 107.2], ew: [12.4, 70.4, 80.4] },
    purple_concrete: { e: 24, top: [98.4, 31.1, 154.4], ns: [79.4, 24.6, 123.4], ew: [59.4, 18.5, 92.5] },
    blue_concrete: { e: 25, top: [43.5, 45.5, 141.4], ns: [35.1, 36.5, 112.9], ew: [26.5, 27.5, 84.5] },
    brown_concrete: { e: 26, top: [94.5, 58.5, 31.1], ns: [75.9, 46.5, 24.6], ew: [56.9, 35.0, 18.5] },
    green_concrete: { e: 27, top: [72.4, 90.3, 35.5], ns: [57.5, 71.9, 28.5], ew: [43.5, 53.9, 21.5] },
    red_concrete: { e: 28, top: [140.4, 31.8, 31.8], ns: [112.4, 25.8, 25.8], ew: [83.9, 19.3, 19.3] },
    black_concrete: { e: 29, top: [8.4, 10.4, 15.4], ns: [6.6, 8.3, 12.3], ew: [4.9, 5.9, 8.9] },
    hardened_clay: { e: 15, top: [150.2, 92.8, 66.8], ns: [119.9, 74.1, 53.2], ew: [90.1, 55.6, 40.2] },
    white_terracotta: { e: 36, top: [206.9, 175.2, 158.4], ns: [165.1, 140.1, 127.1], ew: [123.7, 105.2, 95.2] },
    red_terracotta: { e: 50, top: [141.1, 60.0, 45.9], ns: [112.8, 48.0, 36.9], ew: [84.6, 36.1, 27.8] },
    orange_terracotta: { e: 37, top: [158.7, 82.9, 36.7], ns: [127.3, 66.2, 29.6], ew: [95.5, 49.5, 22.1] },
    iron_block: { e: 6, top: [218.7, 218.6, 218.6], ns: [175.8, 175.8, 175.8], ew: [131.9, 131.8, 131.8] },
    gold_block: { e: 30, top: [244.2, 207.7, 60.8], ns: [195.9, 167.6, 50.8], ew: [147.1, 125.7, 38.2] },
    diamond_block: { e: 31, top: [99.3, 235.2, 225.2], ns: [82.8, 189.4, 181.1], ew: [62.0, 142.0, 135.9] },
    emerald_block: { e: 33, top: [42.1, 200.6, 86.6], ns: [32.4, 160.4, 69.0], ew: [24.6, 120.3, 51.5] },
    lapis_block: { e: 32, top: [30.2, 65.8, 137.7], ns: [24.2, 52.7, 110.3], ew: [18.3, 39.5, 82.7] },
    redstone_block: { e: 4, top: [165.8, 23.0, 4.4], ns: [131.4, 18.1, 3.3], ew: [99.2, 13.8, 2.8] },
    coal_block: { e: 29, top: [16.1, 16.0, 16.0], ns: [12.7, 12.7, 12.7], ew: [9.4, 9.4, 9.4] },
    netherrack: { e: 35, top: [96.3, 37.9, 37.9], ns: [77.6, 30.3, 30.3], ew: [57.5, 22.8, 22.8] },
    obsidian: { e: 29, top: [14.9, 10.5, 24.2], ns: [9.9, 7.0, 16.0], ew: [5.5, 3.8, 8.7] },
    packed_ice: { e: 5, top: [137.3, 174.4, 243.0], ns: [111.5, 141.7, 197.1], ew: [83.5, 105.9, 147.8] },
    moss_block: { e: 27, top: [87.8, 108.1, 44.4], ns: [70.2, 86.7, 35.8], ew: [52.7, 64.9, 26.9], foliage: true },
    mud: { e: 45, top: [59.3, 56.7, 59.7], ns: [47.6, 45.3, 48.0], ew: [35.7, 34.2, 36.0] },
    hay_block: { e: 18, top: [163.7, 137.2, 12.4], ns: [131.6, 109.0, 30.2], ew: [98.5, 81.6, 22.7], mt: true },
    bookshelf: { e: 13, top: [158.9, 128.5, 77.1], ns: [89.8, 71.9, 44.1], ew: [67.4, 53.9, 33.0], mt: true },
    crafting_table: { e: 13, top: [122.4, 74.0, 42.8], ns: [102.9, 84.7, 57.4], ew: [76.0, 60.8, 37.8], mt: true },
    grass_block: { e: 86, top: [82.9, 106.9, 51.6], ns: [96.5, 75.8, 49.5], ew: [72.5, 56.8, 37.0], mt: true, foliage: true },
});

/** Leaves (3×3×3 persistent cubes on the plains grass): the game's top, north/south and east/west faces. */
export const RETAIL_LEAF_FACES = Object.freeze({
    oak: { up: [56.0, 80.0, 22.7], ns: [45.0, 64.3, 18.4], ew: [38.2, 54.5, 16.7] },
    spruce: { up: [40.7, 63.4, 38.8], ns: [33.1, 50.6, 32.1], ew: [27.6, 42.1, 26.6] },
    birch: { up: [53.6, 69.2, 35.1], ns: [42.8, 54.7, 29.4], ew: [37.5, 48.0, 26.5] },
    jungle: { up: [62.2, 87.4, 22.5], ns: [50.0, 70.3, 18.9], ew: [42.4, 59.2, 16.9] },
    acacia: { up: [57.5, 81.5, 24.0], ns: [44.6, 63.0, 19.5], ew: [37.4, 52.7, 17.4] },
    dark_oak: { up: [59.5, 85.3, 23.9], ns: [47.7, 68.3, 20.2], ew: [40.0, 57.2, 16.6] },
    mangrove: { up: [54.6, 77.8, 21.2], ns: [44.5, 63.6, 17.8], ew: [35.6, 50.7, 14.3] },
    cherry: { up: [208.8, 157.3, 177.3], ns: [162.6, 122.5, 137.6], ew: [130.4, 98.5, 110.6] },
    azalea: { up: [79.7, 101.7, 38.8], ns: [63.7, 80.8, 31.7], ew: [52.8, 67.3, 26.3] },
    azalea_flowered: { up: [88.9, 99.6, 53.5], ns: [71.8, 80.5, 43.3], ew: [58.3, 65.0, 36.1] },
    pale_oak: { up: [103.9, 108.8, 101.5], ns: [79.2, 82.9, 77.2], ew: [59.8, 62.8, 58.2] },
});

/** Leaves floating against the sky (3×3×3 cubes at y −54…−52, seen from below): the north/south sides and the bottom. */
export const RETAIL_LEAF_FLOATING = Object.freeze({
    oak: { ns: [49.8, 71.3, 26.3], down: [39.5, 56.2, 21.1] },
    spruce: { ns: [38.2, 58.8, 44.5], down: [32.4, 49.5, 38.5] },
    birch: { ns: [48.8, 63.1, 41.7], down: [40.8, 53.0, 36.9] },
});

/**
 * Plants on the plains grass (the far views): the mean of the plant's own pixels and its two means with their shares
 * (a flower's petals and stem; sunflower_east: the sunflower's face seen from the east at 3 blocks).
 */
export const RETAIL_PLANTS = Object.freeze({
    poppy: { mean: [125.3, 63.5, 36.7], split: [[[202.2, 40.8, 38.2], 0.51], [[45.4, 87.1, 35.2], 0.49]] },
    dandelion: { mean: [147.8, 173.1, 44.4], split: [[[243.1, 208.8, 66.1], 0.51], [[49.6, 136.5, 22.1], 0.49]] },
    cornflower: { mean: [79.0, 120.5, 143.5], split: [[[82.7, 109.6, 220.4], 0.5], [[75.3, 131.6, 65.3], 0.5]] },
    blue_orchid: { mean: [40.0, 171.0, 229.6], split: [[[35.9, 161.4, 233.9], 0.61], [[46.4, 186.3, 222.6], 0.39]] },
    allium: { mean: [157.6, 134.0, 183.2], split: [[[181.8, 129.8, 224.5], 0.78], [[72.7, 148.9, 38.3], 0.22]] },
    azure_bluet: { mean: [173.6, 204.5, 131.7], split: [[[235.3, 235.2, 190.7], 0.6], [[81.2, 158.6, 43.4], 0.4]] },
    red_tulip: { mean: [85.5, 126.2, 30.8], split: [[[209.5, 43.6, 41.1], 0.17], [[59.3, 143.7, 28.7], 0.83]] },
    orange_tulip: { mean: [92.2, 138.9, 29.1], split: [[[214.3, 131.7, 37.9], 0.23], [[56.2, 141.1, 26.6], 0.77]] },
    white_tulip: { mean: [94.9, 164.1, 72.1], split: [[[205.6, 221.0, 221.0], 0.21], [[65.9, 149.1, 33.0], 0.79]] },
    pink_tulip: { mean: [97.7, 154.6, 77.4], split: [[[231.5, 194.0, 246.6], 0.23], [[58.9, 143.2, 28.4], 0.78]] },
    oxeye_daisy: { mean: [223.8, 220.1, 181.1], split: [[[216.0, 228.2, 228.2], 0.74], [[245.7, 197.6, 50.1], 0.26]] },
    lily_of_the_valley: { mean: [125.8, 175.1, 98.9], split: [[[233.5, 233.5, 233.5], 0.29], [[82.0, 151.3, 44.0], 0.71]] },
    wither_rose: { mean: [42.4, 45.7, 24.8], split: [[[29.1, 29.6, 17.5], 0.47], [[54.3, 60.0, 31.3], 0.53]] },
    torchflower: { mean: [100.7, 98.3, 77.9], split: [[[225.9, 150.5, 64.6], 0.26], [[56.3, 79.8, 82.6], 0.74]] },
    pink_petals: { mean: [160.2, 133.8, 133.5], split: [[[219.0, 161.7, 194.7], 0.59], [[77.1, 94.4, 47.0], 0.41]] },
    short_grass: { mean: [87.7, 112.6, 53.8], split: [[[71.5, 92.5, 44.2], 0.33], [[95.7, 122.4, 58.5], 0.67]] },
    fern: { mean: [65.1, 84.5, 39.2], split: [[[54.8, 72.2, 32.9], 0.6], [[80.8, 103.1, 48.7], 0.4]] },
    bush: { mean: [80.2, 103.7, 49.5], split: [[[69.2, 90.7, 43.0], 0.63], [[99.1, 126.0, 60.9], 0.37]] },
    sweet_berry_bush: { mean: [68.7, 76.1, 49.8], split: [[[136.6, 23.4, 26.4], 0.24], [[46.9, 93.0, 57.4], 0.76]] },
    dead_bush: { mean: [101.1, 79.2, 38.5], split: [[[75.9, 64.3, 33.2], 0.41], [[118.6, 89.6, 42.2], 0.59]] },
    sunflower: { mean: [93.1, 144.5, 33.6], split: [[[242.1, 193.7, 53.1], 0.21], [[53.6, 131.5, 28.4], 0.79]] },
    lilac: { mean: [147.0, 122.8, 135.3], split: [[[188.6, 115.9, 185.2], 0.69], [[55.8, 137.9, 25.8], 0.31]] },
    rose_bush: { mean: [111.4, 74.6, 36.7], split: [[[187.3, 40.5, 34.3], 0.46], [[46.9, 103.5, 38.7], 0.54]] },
    peony: { mean: [115.2, 117.8, 123.9], split: [[[226.1, 174.8, 243.1], 0.43], [[32.2, 75.2, 34.8], 0.57]] },
    tall_grass: { mean: [76.5, 98.2, 46.5], split: [[[64.8, 84.0, 39.5], 0.57], [[92.2, 117.1, 55.7], 0.43]] },
    large_fern: { mean: [71.0, 91.7, 42.7], split: [[[62.0, 81.4, 37.3], 0.64], [[87.0, 110.3, 52.5], 0.36]] },
    sugar_cane: { mean: [83.0, 138.3, 34.6], split: [[[69.2, 118.2, 27.9], 0.51], [[97.3, 159.2, 41.5], 0.49]] },
    sunflower_east: { mean: [170.4, 169.2, 46.3], split: [[[241.5, 193.3, 55.9], 0.62], [[54.7, 130.0, 30.8], 0.38]] },
});

/**
 * Plains water seen from above (45° and 70° down, from the south and the north; the compartments of a basin 3 × 3 blocks
 * wide, the floor sand, dirt or stone 1, 2, 3 or 5 blocks down; the stretch: a long sand floor 2 down): the game's mean
 * over each compartment's surface.
 */
export const RETAIL_WATER = Object.freeze({
    "sand:d1": [82.3, 126.4, 147.1],
    "dirt:d1": [62.4, 101.0, 125.5],
    "stone:d1": [58.6, 105.2, 135.7],
    "sand:d2": [72.6, 117.4, 140.3],
    "dirt:d2": [61.3, 99.6, 123.4],
    "stone:d2": [54.4, 101.3, 132.0],
    "sand:d3": [64.2, 109.7, 135.0],
    "dirt:d3": [57.6, 98.7, 124.2],
    "stone:d3": [52.4, 99.3, 129.8],
    "sand:d5": [61.2, 106.5, 132.3],
    "dirt:d5": [61.5, 105.3, 130.3],
    "stone:d5": [55.3, 101.7, 130.3],
    "sand:d2:stretch": [73.0, 121.0, 146.0],
});
/**
 * The basin (world coordinates of the calibration's site; its water's surface at y −55): per compartment of RETAIL_WATER
 * its floor block, the floor's top y and the compartment's x and z (inclusive); its walls and the rest of the basin are
 * stone (x −301…−291, z −201…−159, y −60…−56), the ground around it grass at y −61.
 */
export const RETAIL_BASIN = Object.freeze({
    "sand:d1": { floor: "sand", y: -57, x: [-300, -298], z: [-200, -198] }, "dirt:d1": { floor: "dirt", y: -57, x: [-297, -295], z: [-200, -198] },
    "stone:d1": { floor: "stone", y: -57, x: [-294, -292], z: [-200, -198] }, "sand:d2": { floor: "sand", y: -58, x: [-300, -298], z: [-197, -195] },
    "dirt:d2": { floor: "dirt", y: -58, x: [-297, -295], z: [-197, -195] }, "stone:d2": { floor: "stone", y: -58, x: [-294, -292], z: [-197, -195] },
    "sand:d3": { floor: "sand", y: -59, x: [-300, -298], z: [-194, -192] }, "dirt:d3": { floor: "dirt", y: -59, x: [-297, -295], z: [-194, -192] },
    "stone:d3": { floor: "stone", y: -59, x: [-294, -292], z: [-194, -192] }, "sand:d5": { floor: "sand", y: -61, x: [-300, -298], z: [-191, -189] },
    "dirt:d5": { floor: "dirt", y: -61, x: [-297, -295], z: [-191, -189] }, "stone:d5": { floor: "stone", y: -61, x: [-294, -292], z: [-191, -189] },
    "sand:d2:stretch": { floor: "sand", y: -58, x: [-300, -292], z: [-188, -160] },
});
/** The basin's four views (the capture's eye, yaw, pitch; vfov 60): 45° and 70° down, from the south and from the north. */
export const RETAIL_BASIN_VIEWS = Object.freeze([
    { eye: [-295.5, -47.48, -186.5], yaw: 180, pitch: 45 }, { eye: [-295.5, -47.48, -202.5], yaw: 0, pitch: 45 },
    { eye: [-295.5, -42.48, -189.5], yaw: 180, pitch: 70 }, { eye: [-295.5, -42.48, -199.5], yaw: 0, pitch: 70 },
]);
/** The plains water's map_color tintedColor (E2E 'capture: map_color probe', F79). */
export const PLAINS_WATER_TINT = Object.freeze({ red: 0.118, green: 0.355, blue: 0.961 });

/**
 * The plains ground the game shows near the photographer (calib-sky, 2026-12-18: retail Android 26.70 against BDS
 * 1.26.70.3, the raised view; the screenshot's pixels whose ground-plane hit lies under 26 blocks away, channel medians over
 * every pose of the condition; CLAUDE.md F121, F122): [weather, tod, the sky light the capture stores, the game's ground].
 * The grass top in full daylight from tod 750 to 11250; the sunset's L 15 is dimmer (the game's light fades before the
 * integer level does).
 */
export const RETAIL_GROUND = Object.freeze([
    ["clear", 1300, 15, [82, 105, 51]], ["clear", 6000, 15, [82, 106, 51]], ["clear", 12000, 15, [65, 82, 42]],
    ["clear", 12250, 13, [60, 73, 38]], ["clear", 12500, 12, [55, 63, 35]], ["clear", 12750, 10, [48, 52, 31]],
    ["clear", 13000, 9, [40, 41, 27]], ["clear", 13500, 6, [31, 34, 25]], ["clear", 18000, 4, [26, 34, 25]],
    ["rain", 1300, 12, [68, 88, 45]], ["rain", 12000, 12, [56, 71, 38]], ["rain", 18000, 4, [26, 33, 25]],
    ["thunder", 1300, 10, [57, 73, 41]], ["thunder", 12000, 9, [49, 60, 35]], ["thunder", 18000, 4, [26, 33, 25]],
].map((r) => Object.freeze(r)));
/**
 * The plains ground in settled rain by day (calib-sky's rain poses at tods 1300 and 6000, sky light 12) by the capture's
 * depth code (its distance: core/pixel.js depthDistance) — the rain fog from 26 blocks (F106): [depth code, the game's
 * ground].
 */
export const RETAIL_RAIN_GROUND = Object.freeze([
    [18, [68, 88, 46]], [19, [68, 88, 46]], [20, [68, 88, 45]], [21, [68, 88, 45]], [22, [70, 88, 48]], [23, [73, 90, 53]],
    [24, [76, 91, 59]], [25, [81, 93, 67]], [26, [86, 95, 75]], [27, [91, 98, 84]], [28, [98, 100, 96]],
].map((r) => Object.freeze(r)));

/** sRGB 0..255 → CIELAB (D65). @param {ArrayLike<number>} c @returns {number[]} */
export function lab(c) {
    const lin = (/** @type {number} */ v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
    const r = lin(c[0]), g = lin(c[1]), b = lin(c[2]);
    const f = (/** @type {number} */ t) => (t > 216 / 24389 ? Math.cbrt(t) : (841 / 108) * t + 4 / 29);
    const fx = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), fy = f(0.2126 * r + 0.7152 * g + 0.0722 * b), fz = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
/** CIELAB ΔE76 between two sRGB colours. @param {ArrayLike<number>} a @param {ArrayLike<number>} b */
export function dE76(a, b) {
    const p = lab(a), q = lab(b);
    return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
/** The mean of numbers. @param {number[]} xs */
export const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
