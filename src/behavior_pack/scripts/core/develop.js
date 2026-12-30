// Development of raw frames into true-colour pictures (spec §9; v0.2: docs/v0.2-PLAN.md "P — the picture") — pure
// (no Minecraft imports), deterministic. Tests: tests/unit/develop.test.mjs.
//
// develop(words, header, process) → Uint16Array w×h of TRUE-COLOUR CODES (TC codes), any w×h:
//   0–4095     rgb444 = r·256 + g·16 + b, each channel an index into LEVELS (16 perceptual levels, below)
//   4096–4351  grey: TC_GREY + g, g = 0–255 (the B/W process's fine grey ramp)
// A TC code c is drawn by the glyph U+E200 + c (core/glyphs.js: pages E2–F1 hold the 4096 colours, page F2 the 256
// greys; tools/assets/sheets.py draws them from LEVELS). Snapshots store the codes as P2 pictures (core/codec.js:
// a per-picture palette + tokens); v0.1's P1 pictures (DISPLAY256 indices, PROCESS_SECTION) stay readable there.
// It runs once per frame at the darkroom (the snapshot's final picture) and per page for negatives.
// Row-sliceable: prepareDevelop() once, then developRows() over any split of [0, h) — every pixel depends only on
// its own word, its (x, y) and the frame-wide context, so any chunking gives the same codes.
// The word memo (v0.2, for 160×120 frames): only a SKY pixel reads its (x, y) (the sky gradient along its ray) — and
// not even that in the IR process (one level for all sky) or under a uniform sky (Nether, End); every other pixel's
// code is a function of its word and the context alone, and a real picture has few distinct words (117–268 in the
// stage-2 captures of up to 19,200 pixels) — so developRows() develops each such word once per context and looks the
// others up (context.memo). Exactly the codes developPixel() gives, pixel for pixel. Measured in the engine (E2E
// 'viewer: the v0.2 picture sizes', emulated BDS 1.26.66.1, the fixture scene at 160×120, 37 % of it sky): colour
// 69 → 33 ms, B/W 56 → 31, night 98 → 51, IR 60 → 2 (its sky is one word too), negative 71 → 34. Gradient sky
// pixels stay the cost (≈ 4 µs each there).
//
// The pipeline per pixel (§9), unchanged from v0.1 up to the colour (pixelColor):
//  * sky (kind 0): the sky gradient along the pixel's ray (core/sky.js; the ray from the header's yaw, pitch, vfov
//    as in raymath.js), sun and moon discs included;
//  * haze (kind 1, unknown country): the fog colour — but a haze word whose ray points into the band just above the
//    horizon where the capture stores a clean miss as haze (0 < dy ≤ HAZE_SKY_MAX_DY, = capture_plan.js SKY_MIN_DY:
//    terrain beyond the capture's reach may stand there, or none) develops as the sky along its ray, with a dry eye in
//    the Overworld: there the sky IS the fog's colour, so only the sun, the moon and their halos show — a dusk moon 3.5°
//    up was cut off by a flat band of haze (the 0.2.1 re-walk's skeptic). And a haze word BELOW the horizon — a ray
//    that ran out of the capture's reach (a host at simulation distance 4 resolves 54–80 blocks) — develops as the
//    FRAME's ground at the distance a flat ground puts it along its own ray (groundOf: one height under the eye, the
//    one the most far top faces agree on — each votes for the heights its depth code allows —, and the most common of
//    those faces, lit and shaded as that word; never nearer than the haze's reach), hazed at that distance: the game's
//    grass to 76 blocks and its fog to 112 where a flat band of the horizon's colour stood (the re-walk: from 30 up
//    ΔE76 47 / 55 / 39 at 72–96 blocks, CLAUDE.md F124) — and where that flat ground lies past the terrain's edge
//    (TERRAIN_EDGE) the sky along its ray, as the game draws a low sun under the true horizon (F126). The fix round took
//    each COLUMN's last top face instead: its own depth code's height (an 8 % step: a stepped fog edge) and its own kind
//    (a roof, a crown, a pond or a torch-lit patch at the reach's edge rose as a pillar of its colour; the review and the
//    re-walk, F125). A haze word with no reach (depth code 0: the capture read nothing along its ray, F63) is the plain
//    fog everywhere. A FAR haze word (the last depth code, DEPTH_MAX: capture_plan.js wrote it for a ray read past 96
//    blocks, to where the land ends, that met nothing) needs no guess: it develops as the sky along its ray, a steep one
//    (FAR_SKY_ACROSS) as the plain fog — never as the frame's ground, whose height and look hang on shades that a far
//    frame may have borrowed (a strip of false ground stood at the horizon). IR keeps it haze;
//  * block / entity (kinds 2, 3): albedo (ALBEDO_V1) × brightness × face shade, then the haze blend toward the fog
//    colour by depth (the dimension's range in any weather and under water: an underwater eye's water tint is
//    already in the albedo, mixed by the capture, §6).
//      brightness b = max(L/15, floor)^0.8 — L is total light = max(block light, sky light) with time of day and
//        weather inside (F21); floor 0.06, or 0.12 where S is always 0 (Nether, End);
//      the frame's light (0.2.1, dayLight: the retail game's ground by the time of day and the weather, CLAUDE.md F122):
//        the sky's light is the game's, per channel — b of the light a sky-lit word stores × DAY_LIGHT's factor of the
//        frame (1 in full daylight: none from tod 750 to 11250 in clear weather), so a word under the open sky develops to
//        the game's own light there: darker and greyer at dusk, at sunrise and sunset dimmer at the same light 15, bluer
//        at night, in rain and in thunder (develop's integer light alone gave the dusk 0.66 of the day where the game shows
//        0.39–0.53); a word with block light over the sky's (L > S) takes, per channel, the brighter of its block light
//        (warm-tinted, below) and the sky's share (b of S × the factor); a word the sky does not reach (S = 0) keeps
//        develop's light (b of L, warm-tinted where L > 0): the frame's light scales the sky's light alone;
//      S only tells sky-lit from block-lit: L > S → a slight warm tint (strength (L − S)/15);
//      face shade of a BLOCK up 1.0, N/S 0.8, E/W 0.6, down 0.5 (FACE_SHADE: the retail game's, 2026-12-18; 0.2.0 had
//        E/W 0.65, which entities keep: FACE_SHADE_V020 — no retail sample of a mob's faces); emissive → brightness 1, no
//        shade, no tint.
//      a block in a map colour of MAP_TEXTURE (2026-12-18): the capture stores a block's map colour (ALBEDO_V1 0–61),
//        while the game draws its texture — darker or brighter and of another hue (retail Android 26.70 against BDS
//        1.26.70.3, 73 block tops: CIELAB ΔE76 13.4 on average, wool, concrete, lapis and the like the worst). A block
//        word of such an entry, not emissive and not seen through water, develops at MAP_TEXTURE[entry] × its albedo per
//        channel: the mean texture colour of the blocks measured in that entry ÷ the map colour (an entry only where
//        those blocks are its main ones and agree; the others keep their map colour). Every frame develops so, v0.1's and
//        0.2.0's too; a block a shared entry still misses needs another entry, which only a new frame's capture can
//        store: the capture's materials rule (core/capture_plan.js MATERIAL_BLOCKS, 0.2.1).
//      a biome-tinted block (TINT_TEXTURE, 2026-12-17): the capture stores what minecraft:map_color reports — the
//        biome TINT (grass, short grass and ferns: the tint itself; leaves and vines: the tint × their map colour) as
//        the nearest entry of ALBEDO_V1's tint ramp — while the game draws the block's TEXTURE × the tint, and the
//        textures are much darker than white. So a foliage word whose albedo lies in the tint ramp (64–127) takes
//        TINT_TEXTURE of it per channel, before the light: the retail game's grass (Android 26.70 against BDS 1.26.70.3,
//        the same pose on screen and in a picture, 1,525 + 4,238 matched cells, plains, tod 1300, L 15, top face) is
//        (82, 105, 51) where the tint ramp's entry gives (158, 186, 102): × 0.55 landed on the game's levels in daylight
//        (0.2.0, TINT_TEXTURE_V020); since 0.2.1's fix round each channel is the game's own grass over the entry (0.519,
//        0.567, 0.5), so with the frame's light (below) the grass is the game's in rain, thunder, at dusk and at night too
//        (CLAUDE.md F121, F122: 0.55's red sat on the 65/81 midpoint in rain — the fog flipped it olive). Every frame
//        develops so, the beta's v0.1 frames too (their grass came from the same map_color); words of other kinds,
//        other albedos or without the foliage flag are untouched (the add-on's own blocks use tint-ramp entries as plain
//        colours, without the flag), and so are words seen through WATER (the water flag): their albedo is the capture's
//        mix of the block and the water, no tint — darkening it would darken the water's share too, and only where the
//        mix happened to land in the tint ramp (swamp water; the blue of most biomes never does, so a pond's grass kept
//        its bright tint beside the darkened bank). The capture's biomeTints rule darkens the tint before the mix
//        (core/capture_plan.js); a v0.1 frame's grass under water develops as v0.1.2 developed it.
// Then each channel is quantized to the nearest of LEVELS — no dither (v0.2, the owner's wish 1: "true colour
// without grain"; v0.1's COLOR128 + 4×4 Bayer dither made the grain, the lavender sky and the olive grass).
// Processes:
//  * color    → the colour, rgb444;
//  * bw       → Rec. 601 luminance → one of 256 greys (equal sRGB steps);
//  * night    → brightness b' = min(1, max(L/15, floor)^0.45·1.6) instead of b (sky and haze: the same curve on
//               their luminance) → NIGHT_RAMP (phosphor green) → rgb444; no grain any more (v0.1 added a hashed
//               ±0.05 grain: true colour without grain, and noise would also make every pixel a P2 literal);
//  * ir       → heat level by the word's heat class + 0.08·foliage + 0.05·emissive → IR_RAMP (ironbow, luma rising)
//               → rgb444 (monotonic in heat: the class gaps exceed the flag terms); sky 0, haze a dim constant;
//  * negative → the colour inverted per channel (1 − v) before the quantization: a plain per-pixel inversion in true
//               colour (owner, 2026-12-13: negatives stay, in the new quality).
// LEVELS, the perceptual 12-bit levels: round(255·(k/15)^1.5), k = 0…15 — denser in the darks than linear steps of
// 17 (stage-2 skeptic: linear 12-bit shifted the hues of 45 % of the dark pixels of the night capture; with these
// levels 3.7 %, measured on the capture spike's real 160×120 frames, and CIELAB ΔE over ALBEDO_V1 × light × shade:
// mean 3.29 vs 3.94 linear, darks 2.67 vs 3.71, brights 5.04 vs 3.98 — the brights trade a little for the night).
// Snapshots are final (decision 21): changing any constant here changes only new snapshots — the golden checksums
// in the test must then be re-recorded on purpose.

import {
    KIND_SKY, KIND_HAZE, KIND_BLOCK, FACE_UP, FLAG_EMISSIVE, FLAG_FOLIAGE, FLAG_WATER, DEPTH_MAX, DEPTH_SCALE, FIELDS,
    kindOf, albedoOf, lightOf, skyLightOf, heatOf, faceOf, depthOf, flagsOf, depthDistance,
} from "./pixel.js";
import { basisFromRotation, rayCamera, rayDir } from "./raymath.js";
import { skyEnv, skyColorAt, fogFraction, isSkyless, sunDirection, skyBrightness, normWeather, FOG_RANGES } from "./sky.js";
import { ALBEDO_V1, ALBEDO_TINT_START, ALBEDO_TINT_COUNT, ALBEDO_MAP_COUNT } from "../data/albedo_v1.js";
import { COLOR128_START, GREY32_START, NIGHT32_START, IRONBOW32_START, AMBER32_START } from "../data/palettes_v1.js";

/** @typedef {"color" | "bw" | "night" | "ir" | "negative"} Process */
/** @typedef {import("./sky.js").SkyEnv} SkyEnv */
/** @typedef {import("./raymath.js").RayCamera} RayCamera */

/** Every process develop() knows. @type {ReadonlyArray<Process>} */
export const PROCESSES = Object.freeze(/** @type {Process[]} */ (["color", "bw", "night", "ir", "negative"]));

/**
 * v0.1's DISPLAY256 section per process (first index, level count): the P1 pictures of v0.1 snapshots (codec.js
 * PROCESS_RANGES validates them) and the item icons' palettes (tools/assets/icons.py). develop() no longer writes them.
 * @type {Readonly<Record<Process, readonly [number, number]>>}
 */
export const PROCESS_SECTION = Object.freeze({
    color: Object.freeze(/** @type {[number, number]} */ ([COLOR128_START, 128])),
    bw: Object.freeze(/** @type {[number, number]} */ ([GREY32_START, 32])),
    night: Object.freeze(/** @type {[number, number]} */ ([NIGHT32_START, 32])),
    ir: Object.freeze(/** @type {[number, number]} */ ([IRONBOW32_START, 32])),
    negative: Object.freeze(/** @type {[number, number]} */ ([AMBER32_START, 32])),
});

// ── True-colour codes ──────────────────────────────────────────────────────────────────────────────────────────────

/** The exponent of the perceptual levels: LEVELS[k] = round(255·(k/15)^LEVEL_GAMMA). */
export const LEVEL_GAMMA = 1.5;
/**
 * The 16 values (0..255) a channel of an rgb444 code stands for — FROZEN with the glyph pages E2–F1
 * (tools/assets/sheets.py draws texel (LEVELS[r], LEVELS[g], LEVELS[b]) for code r·256 + g·16 + b).
 */
export const LEVELS = Object.freeze([0, 4, 12, 23, 35, 49, 65, 81, 99, 119, 139, 160, 182, 206, 230, 255]);
/** The first grey code (TC_GREY + g, g = 0–255): the glyph U+F200 + g. */
export const TC_GREY = 4096;
/** How many TC codes exist (4096 colours + 256 greys). */
export const TC_COUNT = 4352;
/** The glyph of TC code 0 (page E2); code c is U+E200 + c (greys run on into page F2). */
export const TC_GLYPH_BASE = 0xe200;

/** The nearest LEVELS index of every 0..255 value (ties go to the darker level). */
const LEVEL_OF = (() => {
    const t = new Uint8Array(256);
    for (let v = 0; v < 256; v++) {
        let best = 0, bestD = Infinity;
        for (let k = 0; k < 16; k++) {
            const d = Math.abs(LEVELS[k] - v);
            if (d < bestD) { bestD = d; best = k; }
        }
        t[v] = best;
    }
    return t;
})();

/** @param {number} v @param {number} lo @param {number} hi */
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** Rec. 601 luma of 0..1 channels. @param {number} r @param {number} g @param {number} b */
const luma01 = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

/**
 * The LEVELS index nearest to a channel value 0..1 (out-of-range values clamp; NaN reads 0).
 * @param {number} v
 * @returns {number} 0–15
 */
export function levelIndex(v) {
    return LEVEL_OF[Math.round(clamp(v, 0, 1) * 255) | 0];
}

/**
 * The rgb444 code of a colour (0..1 per channel), each channel on its nearest perceptual level.
 * @param {number} r @param {number} g @param {number} b
 * @returns {number} 0–4095
 */
export function rgbCode(r, g, b) {
    return (levelIndex(r) << 8) | (levelIndex(g) << 4) | levelIndex(b);
}

/**
 * The grey code of a luminance 0..1: TC_GREY + round(y·255).
 * @param {number} y
 * @returns {number} 4096–4351
 */
export function greyCode(y) {
    return TC_GREY + (Math.round(clamp(y, 0, 1) * 255) | 0);
}

/**
 * The colour a TC code shows, 0..255 per channel (the glyph's ink). Throws RangeError outside 0…TC_COUNT − 1.
 * @param {number} code
 * @returns {[number, number, number]}
 */
export function codeColor(code) {
    if (!Number.isInteger(code) || code < 0 || code >= TC_COUNT) throw new RangeError(`TC code ${String(code)}`);
    if (code >= TC_GREY) {
        const g = code - TC_GREY;
        return [g, g, g];
    }
    return [LEVELS[code >> 8], LEVELS[(code >> 4) & 15], LEVELS[code & 15]];
}

/** @param {unknown} c @returns {boolean} */
export function isTcCode(c) {
    return Number.isInteger(c) && /** @type {number} */ (c) >= 0 && /** @type {number} */ (c) < TC_COUNT;
}

// ── The processes' constants ──────────────────────────────────────────────────────────────────────────────────────

export const FLOOR = 0.06;
export const FLOOR_SKYLESS = 0.12;
export const GAMMA = 0.8;
/**
 * Face shade of a BLOCK word by its face code (0 up, 1 N/S, 2 E/W, 3 down): the retail game's (Android 26.70 against BDS
 * 1.26.70.3, plains, tod 6000, clear, sky light 15, smooth lighting; calib-mat 2026-12-18): on 60 uniform opaque blocks
 * the north and south faces are 0.801 ± 0.003 of the top and the east and west faces 0.601 ± 0.002 (luma; N = S and E = W
 * within ΔE76 0.7); sand and red sand are shaded less (0.88 / 0.75: core/capture_plan.js SAND_FACES). Bottoms not
 * measured.
 */
export const FACE_SHADE = Object.freeze([1.0, 0.8, 0.6, 0.5]);
/**
 * The face shade 0.2.0 developed blocks with (E/W 0.65: 8 % bright) — and the one entity words keep: no retail sample of a
 * mob's faces was taken, and the game lights mobs its own way. DEVELOP_V020 develops blocks with it again.
 */
export const FACE_SHADE_V020 = Object.freeze([1.0, 0.8, 0.65, 0.5]);
/**
 * The game's texture colour of a map-colour entry (ALBEDO_V1 1–61) as a factor per channel on the entry's colour: a block
 * word of a listed entry, not emissive and not seen through water, develops at MAP_TEXTURE[entry] × its albedo (see the
 * header). Each factor = the mean texture colour (a top as measured, a north/south face ÷ 0.8, an east/west one ÷ 0.6) of
 * the blocks measured in the entry ÷ its map colour — retail Android 26.70 against BDS 1.26.70.3, plains, tod 6000, L 15,
 * calib-mat 2026-12-18; tests/unit/develop.test.mjs RETAIL_BLOCKS recomputes every factor. An entry is listed only where
 * the measured blocks are its main ones and agree; left out on purpose: 8 (snow (245,250,250) is nearly its map colour,
 * wool and concrete are not), 10 (dirt is darker than the map colour, dirt paths, jungle planks and packed mud lighter),
 * 15 (red sand, copper, acacia and terracotta share it with orange wool and concrete), 28 (bricks with red wool), 4, 6, 14,
 * 35 and 45 (one block measured, unlike the rest: the redstone block beside lava, the iron block beside anvils and pale oak
 * leaves, diorite beside quartz, netherrack beside nether bricks, mud beside cyan terracotta), 20 (pink wool gets no
 * nearer); the terracotta entries need none. Blocks measured in a listed entry but unlike its others are left out of
 * its factor (in brackets below) — the capture's materials rule gives them other entries (core/capture_plan.js
 * MATERIAL_BLOCKS), as it does the blocks of the entries left out.
 *   2 sand top (216,204,160), sandstone (220,211,168) top / (213,201,154) sides (birch planks; sand's sides, shaded less)
 *   5 packed ice (139,176,246)
 *   11 stone (124,124,124), cobblestone (125,125,125), stone bricks (120,120,120), andesite (134,134,135), gravel
 *     (130,126,125) (smooth stone)
 *   13 oak planks (161,130,78), the oak log's top (152,122,73), the bookshelf's top (159,129,77) (the crafting table, the
 *     bookshelf's sides)
 *   16–25, 27 wool and concrete of the dye: magenta (186,67,177) / (166,48,156), light blue (57,172,214) / (35,135,196),
 *     yellow (245,195,39) / (237,173,21) (hay), lime (110,182,25) / (93,166,24), gray (62,67,70) / (54,57,61),
 *     light gray (140,140,132) / (123,123,113), cyan (21,135,143) / (21,117,134), purple (120,41,169) / (99,31,154), blue
 *     (52,56,155) / (44,46,141), green (83,107,27) / (72,90,36) and the moss block (88,108,45)
 *   26 dark oak planks (66,43,20), brown wool (112,70,40), brown concrete (95,58,31)
 *   31 diamond block (103,236,226)   32 lapis block (30,66,138)   33 emerald block (41,201,86) (red stays 0)
 *   34 spruce planks (113,84,48), the oak log's bark (108,84,50)   59 deepslate (86,86,88) top / (79,79,81) sides
 * Over every face of the blocks measured in these entries the developed colour on the 16 levels comes from ΔE76 12.1 to
 * 5.2 on average (develop.test.mjs); over all 74 measured blocks' faces in the calibration's own frames re-developed,
 * 12.1 → 8.0 (and with the capture's MATERIAL_BLOCKS, in node captures of the calibration's site, 5.1).
 * @type {Readonly<Record<number, readonly number[]>>}
 */
export const MAP_TEXTURE = Object.freeze({
    2: Object.freeze([0.87, 0.871, 0.965]),
    5: Object.freeze([0.868, 1.102, 0.963]),
    11: Object.freeze([1.131, 1.122, 1.122]),
    13: Object.freeze([1.112, 1.079, 1.07]),
    16: Object.freeze([0.99, 0.757, 0.771]),
    17: Object.freeze([0.451, 1.003, 0.948]),
    18: Object.freeze([1.052, 0.802, 0.587]),
    19: Object.freeze([0.799, 0.853, 0.991]),
    21: Object.freeze([0.758, 0.815, 0.863]),
    22: Object.freeze([0.858, 0.859, 0.803]),
    23: Object.freeze([0.276, 0.995, 0.906]),
    24: Object.freeze([0.861, 0.573, 0.909]),
    25: Object.freeze([0.941, 0.67, 0.831]),
    26: Object.freeze([0.892, 0.752, 0.593]),
    27: Object.freeze([0.796, 0.802, 0.703]),
    31: Object.freeze([1.115, 1.079, 1.062]),
    32: Object.freeze([0.41, 0.514, 0.541]),
    33: Object.freeze([1, 0.924, 1.486]),
    34: Object.freeze([0.86, 0.976, 0.996]),
    59: Object.freeze([0.801, 0.801, 0.825]),
});
/** Block-lit warm tint at full strength ((L − S)/15 = 1): channel factors. */
export const WARM_TINT = Object.freeze([1.0, 0.92, 0.78]);
export const NIGHT_EXP = 0.45;
export const NIGHT_GAIN = 1.6;
/**
 * IR level by heat class 0 none … 6 hot, 7 reserved (= hot): even steps of 0.165, wider than both flag terms together
 * plus one 32-level step (0.13 + 1/31), so a hotter class is a hotter colour whatever its flags.
 */
export const IR_HEAT = Object.freeze([0, 0.165, 0.33, 0.495, 0.66, 0.825, 0.99, 0.99]);
export const IR_FOLIAGE = 0.08;
export const IR_EMISSIVE = 0.05;
/** IR level of haze (unknown country) and sky. */
export const IR_HAZE = 0.18;
export const IR_SKY = 0;
/**
 * A ramp key: [t, [r, g, b]] (0..255), frozen.
 * @param {number} t @param {number} r @param {number} g @param {number} b
 * @returns {readonly [number, readonly number[]]}
 */
function rampKey(t, r, g, b) {
    return Object.freeze(/** @type {[number, readonly number[]]} */ ([t, Object.freeze([r, g, b])]));
}
/**
 * The night process's ramp, level 0..1 → colour 0..255 (v0.1's NIGHT32 keys, tools/gen-data.mjs): night-vision phosphor
 * green, dark to pale, interpolated linearly between the keys.
 * @type {ReadonlyArray<readonly [number, readonly number[]]>}
 */
export const NIGHT_RAMP = Object.freeze([rampKey(0, 0, 6, 0), rampKey(0.5, 20, 140, 30), rampKey(0.85, 120, 235, 110), rampKey(1, 215, 255, 190)]);
/**
 * The IR process's ramp (v0.1's IRONBOW32 keys): black - blue - purple - red - orange - yellow - white, luma rising.
 * @type {ReadonlyArray<readonly [number, readonly number[]]>}
 */
export const IR_RAMP = Object.freeze([
    rampKey(0, 0, 0, 0), rampKey(0.15, 30, 0, 110), rampKey(0.33, 120, 0, 150), rampKey(0.5, 200, 30, 110),
    rampKey(0.65, 240, 90, 30), rampKey(0.8, 255, 160, 0), rampKey(0.92, 255, 220, 70), rampKey(1, 255, 255, 235),
]);
/**
 * The share of a biome tint the game's textures show, per channel (see the header): a foliage block word whose albedo lies
 * in the tint ramp is developed at TINT_TEXTURE × its albedo, channel by channel — the game's daylight grass over the
 * plains grass top's tint-ramp entry (158, 186, 102): 82 / 158, 105.5 / 186, 51 / 102 (retail Android 26.70 against BDS
 * 1.26.70.3, sky light 15: (82, 105–106, 51) in every calib-sky pose from tod 750 to 11250, F80's (82, 105, 51) over 5,763
 * cells). With the frame's light (dayLight, fitted on the same grass) the grass develops to the game's own at every time
 * and weather measured (F121, F122). 0.2.0's one factor (TINT_TEXTURE_V020, 0.55) gave the same levels in full daylight,
 * but its red was 5 units high: in rain (L 12) it sat on the 65/81 midpoint and the first few % of the rain fog turned the
 * grass a level redder — an olive band at 24–40 blocks (F109, the 0.2.1 re-walk).
 */
export const TINT_TEXTURE = Object.freeze([0.519, 0.567, 0.5]);
/**
 * 0.2.0's TINT_TEXTURE (2026-12-17): one factor on all three channels — DEVELOP_V020 develops with it, and the capture's
 * biomeTints rule without the materials rule (0.2.0's words) darkens a tint seen through water by it.
 */
export const TINT_TEXTURE_V020 = 0.55;

/**
 * Whether a word is a biome-tinted block the way the capture stores one: a block word with the foliage flag whose albedo
 * lies in ALBEDO_V1's tint ramp (64–127), not seen through water (the water flag: the albedo is a mix, see the header).
 * @param {number} w
 * @returns {boolean}
 */
export function isTintedFoliage(w) {
    if (kindOf(w) !== KIND_BLOCK || (flagsOf(w) & (FLAG_FOLIAGE | FLAG_WATER)) !== FLAG_FOLIAGE) return false;
    const a = albedoOf(w);
    return a >= ALBEDO_TINT_START && a < ALBEDO_TINT_START + ALBEDO_TINT_COUNT;
}

/**
 * The MAP_TEXTURE-style factor a block's albedo takes, or undefined: a map-colour entry (1–61) listed in `table`, the word
 * neither emissive (an emissive block shows its texture lit by itself: the factors were fitted on lit blocks — lava, fire
 * and glowstone share entries with them) nor seen through water (its albedo is the capture's mix, see the header).
 * @param {Readonly<Record<number, readonly number[]>> | null} table
 * @param {number} albedo @param {number} flags
 * @returns {readonly number[] | undefined}
 */
function mapFactor(table, albedo, flags) {
    if (!table || albedo < 1 || albedo >= ALBEDO_MAP_COUNT || (flags & (FLAG_EMISSIVE | FLAG_WATER)) !== 0) return undefined;
    return table[albedo];
}

/**
 * Whether a word takes a MAP_TEXTURE factor: a block word of a listed map-colour entry, not emissive, not seen through
 * water.
 * @param {number} w
 * @returns {boolean}
 */
export function isMapTextured(w) {
    return kindOf(w) === KIND_BLOCK && mapFactor(MAP_TEXTURE, albedoOf(w), flagsOf(w)) !== undefined;
}

/**
 * The colour (0..255 per channel) develop gives a BLOCK of this albedo and these word flags before the light, the face
 * shade and the haze — its texture as far as develop knows it: the albedo × TINT_TEXTURE for a biome tint (the foliage
 * flag, a tint-ramp entry, no water flag), × MAP_TEXTURE for a listed map colour (not emissive, no water flag), else the
 * albedo itself — the capture's materials rule chooses entries by it and mixes it with water (core/capture_plan.js
 * nearestMaterial, throughLayersMat).
 * @param {number} albedo 0–255
 * @param {number} flags the word's flags (FLAG_*)
 * @returns {[number, number, number]}
 */
export function textureColor(albedo, flags) {
    const a = ALBEDO_V1[albedo];
    if ((flags & (FLAG_FOLIAGE | FLAG_WATER)) === FLAG_FOLIAGE && albedo >= ALBEDO_TINT_START && albedo < ALBEDO_TINT_START + ALBEDO_TINT_COUNT) {
        return [a[0] * TINT_TEXTURE[0], a[1] * TINT_TEXTURE[1], a[2] * TINT_TEXTURE[2]];
    }
    const f = mapFactor(MAP_TEXTURE, albedo, flags);
    return f ? [a[0] * f[0], a[1] * f[1], a[2] * f[2]] : [a[0], a[1], a[2]];
}

/** Header defaults for missing fields (a damaged or test header still develops). */
export const DEFAULT_VFOV = 70;
/**
 * The band above the horizon (ray dy, 0 … this) where a haze word develops as the sky along its ray: the capture stores a
 * clean miss there as haze (core/capture_plan.js SKY_MIN_DY: terrain beyond its reach may stand there, or none), and the
 * sky there is the fog's colour — only the sun, the moon and their halos differ (see the header). Equal to SKY_MIN_DY
 * (tests/unit/develop.test.mjs). Not a haze word of depth code 0: its ray had no reach — the capture read nothing along it
 * (a frame whose scene unloaded before its rays were cast is all such haze, F63): it stays the plain fog, as does its
 * ground (groundOf) — a band of the sun's halo across a plain haze frame's middle (the review) is not a picture.
 */
export const HAZE_SKY_MAX_DY = 0.05;

/** @param {unknown} p @returns {p is Process} */
export function isProcess(p) {
    return typeof p === "string" && /** @type {readonly string[]} */ (PROCESSES).includes(p);
}

/** @param {unknown} v @param {number} def @returns {number} */
const num = (v, def) => (typeof v === "number" && Number.isFinite(v) ? v : def);

/**
 * Brightness of a lit surface before the face shade: max(L/15, floor)^0.8 (§9). No daylight factor (F21).
 * @param {number} L total light 0–15
 * @param {boolean} skyless the dimension's S is always 0 (higher floor)
 * @returns {number}
 */
export function brightness(L, skyless) {
    return Math.max(L / 15, skyless ? FLOOR_SKYLESS : FLOOR) ** GAMMA;
}

/**
 * The night process's brightness: min(1, max(L/15, floor)^0.45·1.6).
 * @param {number} L @param {boolean} skyless
 * @returns {number}
 */
export function nightBrightness(L, skyless) {
    return Math.min(1, Math.max(L / 15, skyless ? FLOOR_SKYLESS : FLOOR) ** NIGHT_EXP * NIGHT_GAIN);
}

/** The night tone curve on a luminance 0..1 (sky and haze). @param {number} y */
const nightCurve = (y) => Math.min(1, Math.max(0, y) ** NIGHT_EXP * NIGHT_GAIN);

// ── The frame's light: the game's by the time of day and the weather (0.2.1, CLAUDE.md F122) ────────────────────────

/**
 * The retail game's plains grass top in full daylight (Android 26.70 against BDS 1.26.70.3, F80, F121: (82, 105–106, 51)
 * in every calib-sky pose from tod 750 to 11250): DAY_LIGHT's colours are over it.
 */
export const DAYLIGHT_GRASS = Object.freeze([82, 105.5, 51]);
/**
 * The game's light under the open sky in clear weather by the time of day: rows [tod, r, g, b], the plains grass top as the
 * game draws it then (calib-sky 2026-12-18: the ground under 26 blocks, channel medians over 196 poses at sky light 15 …
 * 4; F121), the evening's — the morning is its mirror (tod t as 36000 − t: every measured pair alike, F101). The light is
 * a function of the sun's height on the celestial curve (sunDirection(tod).y, the same morning and evening): a frame takes
 * it linearly between the rows by that height, the first row's (full daylight) from its height up, the night's at the
 * bottom. The game's dusk is darker and greyer than its light level says — green dims the most (at tod 13000, sky light
 * 9: (40, 41, 27), 0.49 / 0.39 / 0.53 of the day per channel, where develop's integer light gave 0.66) — and its night is
 * bluer ((26, 34, 25): 0.32 / 0.32 / 0.49 where L 4 gave 0.35).
 * @type {ReadonlyArray<readonly number[]>}
 */
export const DAY_LIGHT = Object.freeze([
    [11250, 82, 105.5, 51], [11500, 76, 98, 48], [11750, 71, 91, 45], [12000, 65, 82, 42], [12250, 60, 73, 38],
    [12500, 55, 63, 35], [12750, 48, 52, 31], [12800, 47, 50, 30], [12850, 45, 48, 30], [12900, 43, 45, 29],
    [12950, 42, 43, 28], [13000, 40, 41, 27], [13500, 31, 34, 25], [14000, 27, 34, 25], [18000, 26, 34, 25],
].map((r) => Object.freeze(r)));
/**
 * The same grass by day in settled rain and in a thunderstorm (calib-sky: (68, 88, 45) and (57, 73, 41) at tods 1300 and
 * 6000, sky light 12 and 10). The weather's light = the night's + (the clear sky's − the night's) × w per channel, w from
 * these: 0.750 / 0.755 / 0.769 in rain, 0.554 / 0.545 / 0.615 in thunder — which gives their sunset (tod 12000) within 1.5
 * levels of the game's ((56, 70.5, 38), (49, 60, 35)) and their night the clear night's ((26, 33, 25) both).
 * @type {Readonly<Record<"rain" | "thunder", readonly number[]>>}
 */
export const WEATHER_LIGHT = Object.freeze({ rain: Object.freeze([68, 88, 45]), thunder: Object.freeze([57, 73, 41]) });
/**
 * The light an open sky's surface reads (getSkyLightLevel, F21, F61) at a time of day in a weather — Minecraft's own: 15 −
 * floor((1 − b·w)·11), b = core/sky.js skyBrightness(tod), w = 1 clear, 11/16 rain, (11/16)² thunder: 15 / 12 / 10 by day,
 * 4 at night in every weather, 9 at tod 13000 — every one of calib-sky's 45 conditions (clear at 36 tods, rain and thunder
 * by day, at sunset and at night).
 * @param {number} tod @param {unknown} wx
 * @returns {number} 4–15
 */
export function openSkyLevel(tod, wx) {
    const w = normWeather(wx);
    const k = w === "rain" ? 11 / 16 : w === "thunder" ? (11 / 16) ** 2 : 1;
    return 15 - Math.floor((1 - skyBrightness(tod) * k) * 11);
}
/** The rows' sun heights (DAY_LIGHT), computed once. */
const DAY_SUN_Y = DAY_LIGHT.map((r) => sunDirection(r[0]).y);
/** The clear sky's light at a sun height, 0..1 per channel of DAYLIGHT_GRASS (DAY_LIGHT interpolated). @param {number} y */
function clearLight(y) {
    const n = DAY_LIGHT.length;
    if (y >= DAY_SUN_Y[0] - 1e-9) return [1, 1, 1]; // full daylight (the morning's mirror of the first row too)
    let k = 0;
    while (k < n - 1 && y < DAY_SUN_Y[k + 1]) k++;
    if (k >= n - 1) {
        const r = DAY_LIGHT[n - 1];
        return [r[1] / DAYLIGHT_GRASS[0], r[2] / DAYLIGHT_GRASS[1], r[3] / DAYLIGHT_GRASS[2]];
    }
    const a = DAY_LIGHT[k], b = DAY_LIGHT[k + 1], u = (DAY_SUN_Y[k] - y) / (DAY_SUN_Y[k] - DAY_SUN_Y[k + 1]);
    return [0, 1, 2].map((c) => (a[c + 1] + (b[c + 1] - a[c + 1]) * u) / DAYLIGHT_GRASS[c]);
}
/** All three channels 1: full daylight (and every frame of the Nether and the End). */
export const FULL_DAY = Object.freeze([1, 1, 1]);
/**
 * The frame's light factors (per channel): the game's light under the open sky at the frame's time and weather (DAY_LIGHT,
 * WEATHER_LIGHT) over develop's brightness of the light that sky reads (openSkyLevel) — so a sky-lit word in the open
 * develops to exactly the game's light, and a shaded one keeps its share of it as before. FULL_DAY in full clear daylight
 * (tods 750–11250) and outside the Overworld (no sky light there). The capture's materials rule uses the same factors to
 * keep its leaf picks green (core/capture_plan.js greenAt).
 * @param {{ dim?: unknown, tod?: unknown, wx?: unknown }} [h] a frame header (missing fields: the Overworld, noon, clear)
 * @returns {readonly number[]}
 */
export function dayLight(h) {
    if (h && isSkyless(h.dim)) return FULL_DAY;
    const tod = h && typeof h.tod === "number" && Number.isFinite(h.tod) ? h.tod : 6000;
    const wx = normWeather(h ? h.wx : undefined);
    let c = clearLight(sunDirection(tod).y);
    if (wx !== "clear") {
        const night = DAY_LIGHT[DAY_LIGHT.length - 1], day = WEATHER_LIGHT[wx];
        c = c.map((v, k) => {
            const n = night[k + 1] / DAYLIGHT_GRASS[k], w = (day[k] / DAYLIGHT_GRASS[k] - n) / (1 - n);
            return n + (v - n) * w;
        });
    }
    if (wx === "clear" && c[0] === 1 && c[1] === 1 && c[2] === 1) return FULL_DAY;
    const b = brightness(openSkyLevel(tod, wx), false);
    return Object.freeze([c[0] / b, c[1] / b, c[2] / b]);
}

/**
 * The light of a lit (not emissive) word per channel, before its face shade, written into `out`: b(L) — × the warm tint
 * where block light is over the sky's (L > S), and then the sky's share b(S) × the frame's factors where that is brighter
 * — else b(L) × the frame's factors (a sky-lit word). A word the sky does not reach (S = 0: a cave, a closed room, a sky
 * light the night took to 0) keeps b(L) and its warm tint: the frame's time and weather scale the sky's light, and at sky
 * level 0 the game's is its minimum (the review of the fix round: an unlit cave's stone went (12, 12, 12) → (4, 4, 12) at
 * sunset). With FULL_DAY exactly 0.2.0's b(L) and warm tint.
 * @param {number} L total light 0–15 @param {number} S sky light 0–15 @param {boolean} skyless
 * @param {readonly number[]} day the frame's factors (dayLight)
 * @param {number[]} out length 3
 */
export function lightFactors(L, S, skyless, day, out) {
    const k = brightness(L, skyless);
    out[0] = k; out[1] = k; out[2] = k;
    if (L > S) {
        const t = (L - S) / 15;
        out[0] *= 1 + (WARM_TINT[0] - 1) * t;
        out[1] *= 1 + (WARM_TINT[1] - 1) * t;
        out[2] *= 1 + (WARM_TINT[2] - 1) * t;
        if (day !== FULL_DAY && S > 0) {
            const ks = brightness(S, skyless);
            out[0] = Math.max(out[0], ks * day[0]);
            out[1] = Math.max(out[1], ks * day[1]);
            out[2] = Math.max(out[2], ks * day[2]);
        }
    } else if (day !== FULL_DAY && S > 0) {
        out[0] *= day[0]; out[1] *= day[1]; out[2] *= day[2];
    }
}

/**
 * The IR level of a block or entity word: IR_HEAT[heat] + 0.08·foliage + 0.05·emissive.
 * @param {number} w a kind 2 or 3 word
 * @returns {number}
 */
export function irLevel(w) {
    const f = flagsOf(w);
    return IR_HEAT[heatOf(w)] + (f & FLAG_FOLIAGE ? IR_FOLIAGE : 0) + (f & FLAG_EMISSIVE ? IR_EMISSIVE : 0);
}

/**
 * A ramp's colour at t (clamped to 0..1), 0..1 per channel, written into `out` (linear between the keys).
 * @param {ReadonlyArray<readonly [number, readonly number[]]>} keys sorted by t, first 0, last 1
 * @param {number} t
 * @param {number[]} out length 3
 */
export function rampColor(keys, t, out) {
    const v = clamp(Number.isFinite(t) ? t : 0, 0, 1);
    let k = 0;
    while (k < keys.length - 2 && v > keys[k + 1][0]) k++;
    const [t0, a] = keys[k];
    const [t1, b] = keys[k + 1];
    const u = t1 > t0 ? (v - t0) / (t1 - t0) : 0;
    out[0] = (a[0] + (b[0] - a[0]) * u) / 255;
    out[1] = (a[1] + (b[1] - a[1]) * u) / 255;
    out[2] = (a[2] + (b[2] - a[2]) * u) / 255;
}

/**
 * The frame-wide state of one development: the sky, the ray camera for sky pixels, and the word memo.
 * @typedef {{
 *   w: number, h: number, process: Process, skyless: boolean, env: SkyEnv, cam: RayCamera,
 *   fogY: number, fogNight: number, memo: Map<number, number>, skyFlat: boolean, computed: number,
 *   tint: readonly number[], faceShade: readonly number[], mapTexture: Readonly<Record<number, readonly number[]>> | null,
 *   day: readonly number[], hazeSky: boolean, hazeGround: boolean, words: ArrayLike<number> | null,
 *   ground: FrameGround | null,
 * }} DevelopContext
 *   memo: the code of every word developRows() has met whose code depends on the word alone (every non-sky word;
 *   sky words too when skyFlat); skyFlat: a sky pixel's code doesn't depend on its ray (the IR process, a uniform
 *   sky); computed: how many pixels developRows() really developed (the others came from the memo) — diagnostics and
 *   tests; tint: the share of a biome tint the game's textures show, per channel (TINT_TEXTURE; DevelopOptions); faceShade: a block
 *   word's face shades (FACE_SHADE); mapTexture: the map colours' texture factors (MAP_TEXTURE), null for none; day: the
 *   frame's light factors (dayLight; FULL_DAY in full daylight and with the option dayLight false); hazeSky: a haze word's
 *   code may depend on its ray (HAZE_SKY_MAX_DY: the Overworld's sky, a dry eye, not IR; the frame's ground, groundOf) —
 *   developRows develops haze words per pixel then; hazeGround: a haze word below the horizon may take the frame's
 *   ground (groundOf; DevelopOptions); words / ground: the frame bound to the context (bindFrame: developRows binds
 *   its own) and its ground past the capture's reach (frameGround; null: none — the fog).
 * @typedef {{ word: number, h: number, rgb: number[], night: number }} FrameGround
 *   the frame's ground (frameGround): the top face's word (its depth code 0), the height of the eye over it in blocks,
 *   that word lit and shaded as develop draws it before the haze (0..1 per channel, unclamped: litRaw) and its night
 *   level before the haze (nightRaw).
 */
/**
 * @typedef {{ tintTexture?: number | readonly number[], faceShade?: readonly number[], mapTexture?: Readonly<Record<number, readonly number[]>> | null, dayLight?: boolean, hazeGround?: boolean }} DevelopOptions
 *   tintTexture: TINT_TEXTURE unless given — one number for all three channels (1 develops a biome-tinted block in its
 *   tint itself, as before the retail calibration: tests compare old frames with v0.1.2's own development that way;
 *   TINT_TEXTURE_V020, 0.55, as 0.2.0) or three; faceShade: FACE_SHADE unless given (4
 *   numbers); mapTexture: MAP_TEXTURE unless given, null for none; dayLight: false develops every frame in full daylight's
 *   light (FULL_DAY: 0.2.0's b(L) and warm tint), as 0.2.0 did; hazeGround: false leaves every haze word below the
 *   horizon the fog (0.2.0: no ground past the reach, groundOf). DEVELOP_V020 = 0.2.0's block colours and light (no option
 *   reaches the sky: it is core/sky.js's, re-fitted in 0.2.1).
 */
/**
 * The options that develop the blocks as 0.2.0 did (the block face shades with E/W 0.65, no MAP_TEXTURE, the light of
 * develop's integer light alone, one tint factor TINT_TEXTURE_V020 as since the calibration of 2026-12-17, no ground
 * under the far haze: below the horizon the fog) — with { tintTexture: 1 } instead, as v0.1.2 did; the sky, the haze's
 * colour and the band of sky just above the horizon (HAZE_SKY_MAX_DY: the sky's, in every development) are today's
 * (core/sky.js has no 0.2.0 sky).
 * @type {Readonly<DevelopOptions>}
 */
export const DEVELOP_V020 = Object.freeze({ tintTexture: TINT_TEXTURE_V020, faceShade: FACE_SHADE_V020, mapTexture: null, dayLight: false, hazeGround: false });

/** @param {unknown} v @returns {v is number} */
const finite = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * The tint factors an option asks for, per channel: one number for all three, or three numbers; else TINT_TEXTURE.
 * @param {DevelopOptions | undefined} opts
 * @returns {readonly number[]}
 */
function tintOption(opts) {
    const t = opts ? opts.tintTexture : undefined;
    if (finite(t)) return Object.freeze([t, t, t]);
    if (Array.isArray(t) && t.length === 3 && t.every(finite)) return t;
    return TINT_TEXTURE;
}

/**
 * Everything develop() derives from the header once. Missing header fields use defaults (Overworld, noon, clear,
 * yaw 0, pitch 0, vfov 70). Throws RangeError on an unknown process or a size that isn't positive integers.
 * @param {Record<string, any>} header frame header v1 (§6): w, h, dim, biome, tod, wx, moon, uw, yaw, pitch, vfov
 * @param {string} process
 * @param {DevelopOptions} [opts]
 * @returns {DevelopContext}
 */
export function prepareDevelop(header, process, opts) {
    if (!isProcess(process)) throw new RangeError(`develop: unknown process ${String(process)}`);
    const w = header ? header.w : undefined;
    const h = header ? header.h : undefined;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) throw new RangeError(`develop: bad size ${String(w)}×${String(h)}`);
    const env = skyEnv(header);
    const vfov = clamp(num(header.vfov, DEFAULT_VFOV), 1, 179);
    const cam = rayCamera(basisFromRotation(num(header.yaw, 0), num(header.pitch, 0)), w, h, vfov);
    const fogY = luma01(env.fog[0] / 255, env.fog[1] / 255, env.fog[2] / 255);
    return {
        w, h, process, skyless: isSkyless(header.dim), env, cam, fogY, fogNight: nightCurve(fogY),
        memo: new Map(), skyFlat: process === "ir" || !!env.uniform, computed: 0,
        tint: tintOption(opts),
        faceShade: opts && Array.isArray(opts.faceShade) && opts.faceShade.length === 4 && opts.faceShade.every((v) => typeof v === "number" && Number.isFinite(v)) ? opts.faceShade : FACE_SHADE,
        mapTexture: opts && opts.mapTexture !== undefined ? (opts.mapTexture && typeof opts.mapTexture === "object" ? opts.mapTexture : null) : MAP_TEXTURE,
        day: opts && opts.dayLight === false ? FULL_DAY : dayLight(header),
        hazeSky: process !== "ir" && !env.uniform && !env.uw,
        hazeGround: !(opts && opts.hazeGround === false),
        words: null, ground: null,
    };
}

/**
 * Binds a frame's words to a context: the frame's ground past the capture's reach (frameGround), once per frame —
 * developRows binds the words it develops; developPixel / pixelColor / nightLevel read a haze word's ground only from a
 * bound frame (none bound: the fog, as before the rule).
 * @param {DevelopContext} ctx @param {ArrayLike<number>} words the frame's w·h words
 */
export function bindFrame(ctx, words) {
    if (ctx.words === words) return;
    ctx.words = words;
    ctx.ground = ctx.hazeSky && ctx.hazeGround ? frameGround(ctx, words) : null;
}

/** depthDistance of every depth code, once (frameGround, groundOf). */
const DEPTH_DIST = Float64Array.from({ length: 32 }, (_, dc) => depthDistance(dc));
/**
 * The nearest distance a depth code holds (pixel.js: dc = round(4.5·log2(1 + d)) from d = 2^((dc − ½)/4.5) − 1 on; 0 for
 * dc 0), and its log (frameGround's vote).
 */
const DEPTH_NEAR = Float64Array.from({ length: 32 }, (_, dc) => Math.max(0, 2 ** ((dc - 0.5) / DEPTH_SCALE) - 1));
const DEPTH_LOG_NEAR = DEPTH_NEAR.map(Math.log);
/** The log of the farthest distance a depth code holds (the last code, DEPTH_MAX, holds every farther one). */
const DEPTH_LOG_FAR = Float64Array.from({ length: 32 }, (_, dc) => Math.log(dc >= DEPTH_MAX ? 1e9 : 2 ** ((dc + 0.5) / DEPTH_SCALE) - 1));
/** A word's depth field (cleared in the frame's ground word: groundOf gives its distance). */
const DEPTH_BITS = ((1 << FIELDS.depth.bits) - 1) << FIELDS.depth.shift;
/**
 * Top faces count toward the frame's ground only from this share of its haze's reach on (the median distance its haze
 * words ran before the capture's reach ran out): the ground the capture resolved last, not the photographer's own floor,
 * a near roof or a slab.
 */
export const GROUND_REF_SHARE = 0.5;
/** The fewest far top faces that must agree on one height before a frame has a ground past the reach (fewer: the fog). */
export const GROUND_MIN_REFS = 16;
/**
 * The ground's height vote (frameGround): bins of 0.4 % in the log of the height under the eye, from 1/16 block to 1024
 * blocks — every far top face's depth code holds a range of distances (8 % wide at 50–60 blocks), so it votes for every
 * height its ray puts at those distances; the height the most faces agree on wins (where many faces agree, the overlap of
 * their ranges is a few tenths of a percent: the re-walk's raw frames at 1.5, 11.5 and 31.5 blocks up, F125).
 */
const VOTE_STEP = 0.004, VOTE_LOG_MIN = Math.log(1 / 16), VOTE_BINS = Math.ceil((Math.log(1024) - VOTE_LOG_MIN) / VOTE_STEP) + 1;
/**
 * At most this many far top faces vote (every n-th of them, in the frame's order, when there are more): the overlap of a
 * thousand faces' ranges is as narrow as of seven thousand, and the bind stays within a develop step's budget (it runs
 * in the first row's step: node --jitless 1.0–1.3 ms on the re-walk's frames from a height).
 */
const VOTE_MAX = 1024;
/** frameGround's scratch, grown to the largest frame met (a vote runs to its end within one bindFrame call). */
let voteAt = new Int32Array(0), voteLo = new Int32Array(0), voteHi = new Int32Array(0);
const voteDiff = new Int32Array(VOTE_BINS + 1);

/**
 * The frame's ground past the capture's reach (bindFrame), or null: the height of the eye over a flat ground and the top
 * face that ground is drawn as — for every haze word below the horizon alike (groundOf). The top faces that count: block
 * words struck on their top (face Up), below the eye, at least GROUND_REF_SHARE as far as the median reach of the frame's
 * haze words; each votes for the heights under the eye its ray and its depth code's distances allow (VOTE_STEP; at most
 * VOTE_MAX of them, evenly spread), the height the most of them agree on is the ground's (the middle of that run of bins),
 * and of the faces that agree on it the most common word (its depth left out; ties to the first in the frame) is what the
 * ground is made of — the frame's own far ground, not whatever stands at one column's edge (a roof, a crown, a pond, a
 * torch-lit patch, F125). null: no haze word that ran out of reach (the capture read nothing past the eye, F63, or read
 * every ray to where the land ends: far haze), or fewer than GROUND_MIN_REFS far top faces agree.
 * @param {DevelopContext} ctx @param {ArrayLike<number>} words the frame's w·h words
 * @returns {FrameGround | null}
 */
function frameGround(ctx, words) {
    const { w, h, cam } = ctx, n = w * h;
    if (voteAt.length < n) {
        voteAt = new Int32Array(n);
        voteLo = new Int32Array(n);
        voteHi = new Int32Array(n);
    }
    // one pass: the haze's reach (the median depth code of the haze words that ran out of reach — a reach of 0, nothing
    // read, F63, has code 0) and every block word struck on its top
    const byDc = new Int32Array(32);
    let hazes = 0, tops = 0;
    for (let k = 0; k < n; k++) {
        const word = words[k] >>> 0, kind = word >>> 30;
        if (kind === KIND_HAZE) {
            const dc = depthOf(word);
            if (dc > 0) {
                byDc[dc]++;
                hazes++;
            }
        } else if (kind === KIND_BLOCK && faceOf(word) === FACE_UP) voteAt[tops++] = k;
    }
    // far haze (DEPTH_MAX) asks for no ground: only such haze, no vote. Beside rays that did run out it counts as the code
    // before, the one it had before there was far haze, so that those rays keep the guess they had
    const farHazes = byDc[DEPTH_MAX];
    if (hazes === farHazes) return null;
    byDc[DEPTH_MAX - 1] += farHazes;
    let mid = 1;
    for (let acc = byDc[1]; 2 * acc < hazes && mid < DEPTH_MAX; ) acc += byDc[++mid];
    const near = GROUND_REF_SHARE * DEPTH_DIST[mid];
    // the far ones (kept in place) …
    let far = 0;
    for (let i = 0; i < tops; i++) if (DEPTH_DIST[depthOf(words[voteAt[i]] >>> 0)] >= near) voteAt[far++] = voteAt[i];
    if (far < GROUND_MIN_REFS) return null;
    // … vote, every `step`-th, for the heights its depth code allows (a difference array over the bins); the rays exactly
    // as raymath.js rayDir casts them
    const diff = voteDiff.fill(0), { f, r, u, tv, th } = cam, step = Math.ceil(far / VOTE_MAX);
    let m = 0;
    for (let i = 0; i < far; i += step) {
        const k = voteAt[i], x = k % w, y = (k - x) / w, dc = depthOf(words[k] >>> 0);
        const sx = (((x + 0.5) / w) * 2 - 1) * th, sy = (1 - ((y + 0.5) / h) * 2) * tv;
        const vx = f.x + r.x * sx + u.x * sy, vy = f.y + r.y * sx + u.y * sy, vz = f.z + r.z * sx + u.z * sy;
        if (!(vy < 0)) continue;
        const ly = Math.log(-vy / Math.sqrt(vx * vx + vy * vy + vz * vz)) - VOTE_LOG_MIN;
        const a = Math.max(0, Math.floor((ly + DEPTH_LOG_NEAR[dc]) / VOTE_STEP));
        const b = Math.min(VOTE_BINS - 1, Math.floor((ly + DEPTH_LOG_FAR[dc]) / VOTE_STEP));
        if (b < a) continue;
        diff[a]++;
        diff[b + 1]--;
        voteAt[m] = k;
        voteLo[m] = a;
        voteHi[m] = b;
        m++;
    }
    let run = 0, best = 0, b0 = 0, b1 = -1;
    for (let i = 0; i < VOTE_BINS; i++) {
        run += diff[i];
        if (run > best) {
            best = run;
            b0 = b1 = i;
        } else if (run === best && b1 === i - 1) b1 = i;
    }
    if (best < GROUND_MIN_REFS) return null;
    // the most common word among the faces that agree on the height (its depth left out): the majority by Boyer and Moore's
    // vote, checked; without a majority, counted
    const at = (b0 + b1) >> 1;
    let word = 0, lead = 0;
    for (let i = 0; i < m; i++) {
        if (voteLo[i] > at || voteHi[i] < at) continue;
        const key = ((words[voteAt[i]] >>> 0) & ~DEPTH_BITS) >>> 0;
        if (lead === 0) {
            word = key;
            lead = 1;
        } else lead += key === word ? 1 : -1;
    }
    let same = 0;
    for (let i = 0; i < m; i++) if (voteLo[i] <= at && voteHi[i] >= at && ((words[voteAt[i]] >>> 0) & ~DEPTH_BITS) >>> 0 === word) same++;
    if (2 * same <= best) {
        const count = new Map();
        let top = 0;
        for (let i = 0; i < m; i++) {
            if (voteLo[i] > at || voteHi[i] < at) continue;
            const key = ((words[voteAt[i]] >>> 0) & ~DEPTH_BITS) >>> 0, c = (count.get(key) ?? 0) + 1;
            count.set(key, c);
            if (c > top) {
                top = c;
                word = key;
            }
        }
    }
    /** @type {FrameGround} */
    const g = { word, h: Math.exp(VOTE_LOG_MIN + ((b0 + b1 + 1) / 2) * VOTE_STEP), rgb: [0, 0, 0], night: 0 };
    litRaw(ctx, word, g.rgb);
    g.night = nightRaw(ctx, word, [0, 0, 0]);
    return g;
}

/**
 * The terrain's edge, across the ground: the client's render distance of 7 chunks, where the clear fog ends (FOG_RANGES,
 * F106) — past it the game draws no terrain, and a ray whose flat ground lies farther meets the sky below the true
 * horizon: there it is the fog's colour, and a low sun's or moon's lower edge (the re-walk: the game draws a sun 4.6° up
 * down to the far terrain's edge, about 0.8° under the true horizon at the eye's height, F126). On the emulator the
 * terrain itself ended at 100–116 blocks (F125); every ray that far is all fog either way.
 */
export const TERRAIN_EDGE = FOG_RANGES.overworld.end;
/**
 * A far haze word (depth code DEPTH_MAX) is the sky along its ray only where the ray, read to the code's nearest distance
 * (108.7 blocks), has come within one chunk of the terrain's edge across the ground: up to 28° under the horizon. A
 * steeper one still has land under it, all fog at that distance: the plain fog, or the halo of a sun or moon under the
 * horizon would shine through the ground (at noon the moon's, straight down from more than 108 blocks up).
 */
export const FAR_SKY_ACROSS = TERRAIN_EDGE - 16;

/**
 * The ground a haze word BELOW the horizon develops as (see the header), or null: the frame's ground (frameGround: its
 * word) at the distance a flat ground at the frame's height puts along the haze's own ray (the height over its ray's
 * −dy), never nearer than the nearest distance the haze's own depth code holds (its reach: the ground was not hit within
 * it) — or, where that flat ground lies TERRAIN_EDGE or farther across the ground, the sky along the ray (`sky`: past
 * the terrain's edge). A far haze word (depth code DEPTH_MAX: read to where the land ends, nothing met) asks no frame's
 * ground: the sky along its ray, or null (the fog) for a steep one (FAR_SKY_ACROSS) and with hazeGround off. null above
 * the horizon, for a haze word with no reach (depth code 0: see HAZE_SKY_MAX_DY) or without a bound frame's ground. The
 * result is shared (the next call overwrites it).
 * @param {DevelopContext} ctx @param {number} word a haze word @param {number} x @param {number} y
 * @returns {{ word: number, t: number, sky: boolean } | null}
 */
export function groundOf(ctx, word, x, y) {
    return hazeGround(ctx, word, rayDir(ctx.cam, x, y));
}
/** groundOf on a ray already cast. @param {DevelopContext} ctx @param {number} word @param {import("./raymath.js").Vec3} d */
function hazeGround(ctx, word, d) {
    const g = ctx.ground, dc = depthOf(word);
    if (dc === DEPTH_MAX && ctx.hazeGround && d.y < 0) {
        GROUND.word = 0;
        GROUND.t = DEPTH_NEAR[DEPTH_MAX];
        GROUND.sky = GROUND.t * Math.sqrt(1 - d.y * d.y) >= FAR_SKY_ACROSS;
        return GROUND.sky ? GROUND : null;
    }
    if (g === null || !(d.y < 0) || dc === 0) return null;
    const t = g.h / -d.y;
    GROUND.word = g.word;
    GROUND.t = Math.max(t, DEPTH_NEAR[dc]);
    GROUND.sky = t * Math.sqrt(1 - d.y * d.y) >= TERRAIN_EDGE;
    return GROUND;
}
/** groundOf's result (one pixel at a time). */
const GROUND = { word: 0, t: 0, sky: false };

/**
 * A block or entity word's albedo as develop draws it before the light (0..1 per channel, into `out`): × the biome tint's
 * share per channel for a biome-tinted block (isTintedFoliage), × the context's map texture for a listed map colour
 * (blocks only).
 * @param {DevelopContext} ctx @param {number} word @param {number[]} out length 3
 */
export function albedoColor(ctx, word, out) {
    const albedo = albedoOf(word);
    const a = ALBEDO_V1[albedo];
    out[0] = a[0] / 255; out[1] = a[1] / 255; out[2] = a[2] / 255;
    if (isTintedFoliage(word)) {
        const t = ctx.tint;
        out[0] *= t[0]; out[1] *= t[1]; out[2] *= t[2];
    } else if (kindOf(word) === KIND_BLOCK) {
        const f = mapFactor(ctx.mapTexture, albedo, flagsOf(word));
        if (f) {
            out[0] *= f[0]; out[1] *= f[1]; out[2] *= f[2];
        }
    }
}

/** The face shade of a word: a block's by the context's shades, an entity's by 0.2.0's (FACE_SHADE_V020). @param {DevelopContext} ctx @param {number} word */
export const shadeOf = (ctx, word) => (kindOf(word) === KIND_BLOCK ? ctx.faceShade : FACE_SHADE_V020)[faceOf(word)];
/** Scratch for lightFactors in pixelColor (one pixel at a time). */
const LIGHT = [0, 0, 0];

/**
 * The developed colour of a pixel, 0..1 per channel, written into `out` (the colour, B/W and negative processes).
 * @param {DevelopContext} ctx
 * @param {number} word
 * @param {number} x @param {number} y
 * @param {number[]} out length 3
 */
export function pixelColor(ctx, word, x, y, out) {
    const kind = kindOf(word);
    if (kind === KIND_SKY) {
        const c = skyColorAt(ctx.env, rayDir(ctx.cam, x, y));
        out[0] = c[0] / 255; out[1] = c[1] / 255; out[2] = c[2] / 255;
        return;
    }
    const fog = ctx.env.fog;
    if (kind === KIND_HAZE) {
        if (ctx.hazeSky && depthOf(word) > 0) {
            // the band above the horizon a clean miss is haze in: the sky along the ray (its bodies and halos)
            const d = rayDir(ctx.cam, x, y);
            if (d.y > 0 && d.y <= HAZE_SKY_MAX_DY) {
                const c = skyColorAt(ctx.env, d);
                out[0] = c[0] / 255; out[1] = c[1] / 255; out[2] = c[2] / 255;
                return;
            }
            // below the horizon beyond the reach: the frame's ground at its flat distance — past the terrain's edge the sky
            const g = hazeGround(ctx, word, d);
            if (g !== null) {
                if (g.sky) {
                    const c = skyColorAt(ctx.env, d);
                    out[0] = c[0] / 255; out[1] = c[1] / 255; out[2] = c[2] / 255;
                } else hazed(ctx, /** @type {FrameGround} */ (ctx.ground).rgb, g.t, out);
                return;
            }
        }
        out[0] = fog[0] / 255; out[1] = fog[1] / 255; out[2] = fog[2] / 255;
        return;
    }
    litRaw(ctx, word, out);
    hazed(ctx, out, depthDistance(depthOf(word)), out);
}

/**
 * A block or entity word's colour lit and shaded, 0..1 per channel and not yet clamped, into `out` (before the haze:
 * hazed; frameGround keeps its ground's).
 * @param {DevelopContext} ctx @param {number} word a block or entity word @param {number[]} out length 3
 */
function litRaw(ctx, word, out) {
    albedoColor(ctx, word, out);
    let r = out[0], g = out[1], b = out[2];
    if (!(flagsOf(word) & FLAG_EMISSIVE)) {
        const L = lightOf(word), S = skyLightOf(word);
        if (ctx.day === FULL_DAY) {
            // full daylight: b(L) and the warm tint, exactly as before the frame's light (0.2.0's arithmetic)
            const k = brightness(L, ctx.skyless) * shadeOf(ctx, word);
            r *= k; g *= k; b *= k;
            if (L > S) {
                const t = (L - S) / 15;
                r *= 1 + (WARM_TINT[0] - 1) * t;
                g *= 1 + (WARM_TINT[1] - 1) * t;
                b *= 1 + (WARM_TINT[2] - 1) * t;
            }
        } else {
            const s = shadeOf(ctx, word);
            lightFactors(L, S, ctx.skyless, ctx.day, LIGHT);
            r *= LIGHT[0] * s; g *= LIGHT[1] * s; b *= LIGHT[2] * s;
        }
    }
    out[0] = r; out[1] = g; out[2] = b;
}

/**
 * A lit colour (litRaw's) hazed at the distance `t` (a word's own depth's, or a far haze's ground's) and clamped, 0..1 per
 * channel, into `out` (it may be `c` itself).
 * @param {DevelopContext} ctx @param {ArrayLike<number>} c @param {number} t blocks @param {number[]} out length 3
 */
export function hazed(ctx, c, t, out) {
    const fog = ctx.env.fog, f = fogFraction(ctx.env, t);
    let r = c[0], g = c[1], b = c[2];
    if (f > 0) {
        r += (fog[0] / 255 - r) * f;
        g += (fog[1] / 255 - g) * f;
        b += (fog[2] / 255 - b) * f;
    }
    out[0] = clamp(r, 0, 1); out[1] = clamp(g, 0, 1); out[2] = clamp(b, 0, 1);
}

/**
 * The night process's level 0..1 of a pixel.
 * @param {DevelopContext} ctx
 * @param {number} word @param {number} x @param {number} y
 * @param {number[]} tmp scratch of length 3
 * @returns {number}
 */
export function nightLevel(ctx, word, x, y, tmp) {
    const kind = kindOf(word);
    if (kind === KIND_SKY) {
        pixelColor(ctx, word, x, y, tmp);
        return nightCurve(luma01(tmp[0], tmp[1], tmp[2]));
    }
    if (kind === KIND_HAZE) {
        if (ctx.hazeSky && depthOf(word) > 0) {
            const d = rayDir(ctx.cam, x, y);
            if (d.y > 0 && d.y <= HAZE_SKY_MAX_DY) {
                pixelColor(ctx, word, x, y, tmp);
                return nightCurve(luma01(tmp[0], tmp[1], tmp[2]));
            }
            const g = hazeGround(ctx, word, d);
            if (g !== null && g.sky) {
                pixelColor(ctx, word, x, y, tmp);
                return nightCurve(luma01(tmp[0], tmp[1], tmp[2]));
            }
            if (g !== null) return nightHazed(ctx, /** @type {FrameGround} */ (ctx.ground).night, g.t);
        }
        return ctx.fogNight;
    }
    return nightHazed(ctx, nightRaw(ctx, word, tmp), depthDistance(depthOf(word)));
}

/**
 * The night process's level of a block or entity word lit, before the haze (frameGround keeps its ground's).
 * @param {DevelopContext} ctx @param {number} word @param {number[]} tmp scratch of length 3
 * @returns {number}
 */
function nightRaw(ctx, word, tmp) {
    albedoColor(ctx, word, tmp);
    let v = luma01(tmp[0], tmp[1], tmp[2]);
    if (!(flagsOf(word) & FLAG_EMISSIVE)) v *= nightBrightness(lightOf(word), ctx.skyless) * shadeOf(ctx, word);
    return v;
}
/** A night level hazed at the distance `t`. @param {DevelopContext} ctx @param {number} v @param {number} t */
const nightHazed = (ctx, v, t) => v + (ctx.fogNight - v) * fogFraction(ctx.env, t);

/**
 * The TC code of one pixel.
 * @param {DevelopContext} ctx
 * @param {number} word @param {number} x @param {number} y
 * @param {number[]} tmp scratch of length 3
 * @returns {number} 0 … TC_COUNT − 1
 */
export function developPixel(ctx, word, x, y, tmp) {
    switch (ctx.process) {
        case "color":
            pixelColor(ctx, word, x, y, tmp);
            return rgbCode(tmp[0], tmp[1], tmp[2]);
        case "bw":
            pixelColor(ctx, word, x, y, tmp);
            return greyCode(luma01(tmp[0], tmp[1], tmp[2]));
        case "negative":
            pixelColor(ctx, word, x, y, tmp);
            return rgbCode(1 - tmp[0], 1 - tmp[1], 1 - tmp[2]);
        case "night":
            rampColor(NIGHT_RAMP, nightLevel(ctx, word, x, y, tmp), tmp);
            return rgbCode(tmp[0], tmp[1], tmp[2]);
        case "ir": {
            const kind = kindOf(word);
            rampColor(IR_RAMP, kind === KIND_SKY ? IR_SKY : kind === KIND_HAZE ? IR_HAZE : irLevel(word), tmp);
            return rgbCode(tmp[0], tmp[1], tmp[2]);
        }
    }
    throw new RangeError(`develop: unknown process ${String(ctx.process)}`);
}

/**
 * Develops rows [y0, y1) of a frame into `out` (w·h codes, row-major). Rows outside [0, h) are clipped. Every pixel
 * gets exactly developPixel()'s code (the frame bound to the context first: bindFrame); a word whose code doesn't depend
 * on the pixel's place (every block and entity word; a sky word when ctx.skyFlat; a haze word unless ctx.hazeSky) is
 * developed once per context and then read from ctx.memo (the same word as the pixel to its left: not even looked up).
 * @param {DevelopContext} ctx from prepareDevelop()
 * @param {ArrayLike<number>} words the raw frame's w·h pixel words
 * @param {Uint16Array} out w·h TC codes
 * @param {number} y0 first row
 * @param {number} y1 one past the last row
 * @returns {number} the row to continue from: min(y1, h) (or y0 when y0 is already past the end)
 */
export function developRows(ctx, words, out, y0, y1) {
    const { w, h, memo, skyFlat, hazeSky } = ctx;
    if (!words || words.length !== w * h) throw new RangeError(`develop: ${words ? words.length : 0} words, expected ${w * h}`);
    if (!out || out.length !== w * h) throw new RangeError(`develop: output of ${out ? out.length : 0}, expected ${w * h}`);
    // the haze's ground (groundOf) reads the frame's columns: their references once per frame
    if (hazeSky) bindFrame(ctx, words);
    const a = Math.max(0, Math.floor(y0)), b = Math.min(h, Math.floor(y1));
    const tmp = [0, 0, 0];
    let computed = 0;
    for (let y = a; y < b; y++) {
        const row = y * w;
        let last = -1, lastCode = 0; // the previous memoized word of this row and its code (−1: none; a word is ≥ 0)
        for (let x = 0; x < w; x++) {
            const word = words[row + x] >>> 0;
            if (word === last) {
                out[row + x] = lastCode;
                continue;
            }
            const kind = kindOf(word);
            if ((!skyFlat && kind === KIND_SKY) || (hazeSky && kind === KIND_HAZE)) {
                out[row + x] = developPixel(ctx, word, x, y, tmp);
                computed++;
                continue;
            }
            let code = memo.get(word);
            if (code === undefined) {
                code = developPixel(ctx, word, x, y, tmp);
                memo.set(word, code);
                computed++;
            }
            out[row + x] = code;
            last = word;
            lastCode = code;
        }
    }
    ctx.computed += computed;
    return Math.max(a, b);
}

/**
 * Develops a whole frame (prepareDevelop + developRows over every row).
 * @param {ArrayLike<number>} words w·h raw pixel words (core/pixel.js)
 * @param {Record<string, any>} header frame header v1 (§6)
 * @param {string} process "color" | "bw" | "night" | "ir" | "negative"
 * @param {DevelopOptions} [opts]
 * @returns {Uint16Array} w·h TC codes
 */
export function develop(words, header, process, opts) {
    const ctx = prepareDevelop(header, process, opts);
    const out = new Uint16Array(ctx.w * ctx.h);
    developRows(ctx, words, out, 0, ctx.h);
    return out;
}
