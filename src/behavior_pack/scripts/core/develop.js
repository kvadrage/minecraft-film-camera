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
//  * haze (kind 1, unknown country): the fog colour;
//  * block / entity (kinds 2, 3): albedo (ALBEDO_V1) × brightness × face shade, then the haze blend toward the fog
//    colour by depth (the dimension's range in any weather and under water: an underwater eye's water tint is
//    already in the albedo, mixed by the capture, §6).
//      brightness b = max(L/15, floor)^0.8 — L is total light = max(block light, sky light) with time of day and
//        weather inside (F21), so there is NO daylight factor; floor 0.06, or 0.12 where S is always 0 (Nether, End);
//      S only tells sky-lit from block-lit: L > S → a slight warm tint (strength (L − S)/15);
//      face shade up 1.0, N/S 0.8, E/W 0.65, down 0.5; emissive → brightness 1, no shade, no tint.
//      a biome-tinted block (TINT_TEXTURE, 2026-12-17): the capture stores what minecraft:map_color reports — the
//        biome TINT (grass, short grass and ferns: the tint itself; leaves and vines: the tint × their map colour) as
//        the nearest entry of ALBEDO_V1's tint ramp — while the game draws the block's TEXTURE × the tint, and the
//        textures are much darker than white. So a foliage word whose albedo lies in the tint ramp (64–127) takes
//        TINT_TEXTURE of it, before the light: the retail game's grass (Android 26.70 against BDS 1.26.70.3, the same
//        pose on screen and in a picture, 1,525 + 4,238 matched cells, plains, tod 1300, L 15, top face) is
//        (82, 105, 51) where the tint ramp's entry gives (158, 186, 102): × 0.55 lands on the game's levels. Every frame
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
    KIND_SKY, KIND_HAZE, KIND_BLOCK, FLAG_EMISSIVE, FLAG_FOLIAGE, FLAG_WATER,
    kindOf, albedoOf, lightOf, skyLightOf, heatOf, faceOf, depthOf, flagsOf, depthDistance,
} from "./pixel.js";
import { basisFromRotation, rayCamera, rayDir } from "./raymath.js";
import { skyEnv, skyColorAt, fogFraction, isSkyless } from "./sky.js";
import { ALBEDO_V1, ALBEDO_TINT_START, ALBEDO_TINT_COUNT } from "../data/albedo_v1.js";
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
/** Face shade by the word's face code (0 up, 1 N/S, 2 E/W, 3 down). */
export const FACE_SHADE = Object.freeze([1.0, 0.8, 0.65, 0.5]);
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
 * The share of a biome tint the game's textures show (see the header): a foliage block word whose albedo lies in the tint
 * ramp is developed at TINT_TEXTURE × its albedo (retail calibration 2026-12-17: the grass top's tint-ramp entry
 * (158, 186, 102) → the game's (82, 105, 51); 0.55 puts all three channels on the game's levels, and matches the game's
 * brightness of the grass block (Rec. 601 luma 91.9 → 92.4)).
 */
export const TINT_TEXTURE = 0.55;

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

/** Header defaults for missing fields (a damaged or test header still develops). */
export const DEFAULT_VFOV = 70;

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
 *   fogY: number, fogNight: number, memo: Map<number, number>, skyFlat: boolean, computed: number, tint: number,
 * }} DevelopContext
 *   memo: the code of every word developRows() has met whose code depends on the word alone (every non-sky word;
 *   sky words too when skyFlat); skyFlat: a sky pixel's code doesn't depend on its ray (the IR process, a uniform
 *   sky); computed: how many pixels developRows() really developed (the others came from the memo) — diagnostics and
 *   tests; tint: the share of a biome tint the game's textures show (TINT_TEXTURE; DevelopOptions).
 */
/**
 * @typedef {{ tintTexture?: number }} DevelopOptions
 *   tintTexture: TINT_TEXTURE unless given — 1 develops a biome-tinted block in its tint itself, as before the retail
 *   calibration (tests compare old frames with v0.1.2's own development that way).
 */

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
        tint: opts && typeof opts.tintTexture === "number" && Number.isFinite(opts.tintTexture) ? opts.tintTexture : TINT_TEXTURE,
    };
}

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
        out[0] = fog[0] / 255; out[1] = fog[1] / 255; out[2] = fog[2] / 255;
        return;
    }
    const a = ALBEDO_V1[albedoOf(word)];
    let r = a[0] / 255, g = a[1] / 255, b = a[2] / 255;
    if (isTintedFoliage(word)) {
        r *= ctx.tint; g *= ctx.tint; b *= ctx.tint;
    }
    if (!(flagsOf(word) & FLAG_EMISSIVE)) {
        const L = lightOf(word), S = skyLightOf(word);
        const k = brightness(L, ctx.skyless) * FACE_SHADE[faceOf(word)];
        r *= k; g *= k; b *= k;
        if (L > S) {
            const t = (L - S) / 15;
            r *= 1 + (WARM_TINT[0] - 1) * t;
            g *= 1 + (WARM_TINT[1] - 1) * t;
            b *= 1 + (WARM_TINT[2] - 1) * t;
        }
    }
    const f = fogFraction(ctx.env, depthDistance(depthOf(word)));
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
    if (kind === KIND_HAZE) return ctx.fogNight;
    const a = ALBEDO_V1[albedoOf(word)];
    let v = luma01(a[0] / 255, a[1] / 255, a[2] / 255);
    if (isTintedFoliage(word)) v *= ctx.tint;
    if (!(flagsOf(word) & FLAG_EMISSIVE)) v *= nightBrightness(lightOf(word), ctx.skyless) * FACE_SHADE[faceOf(word)];
    const f = fogFraction(ctx.env, depthDistance(depthOf(word)));
    return v + (ctx.fogNight - v) * f;
}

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
 * gets exactly developPixel()'s code; a word whose code doesn't depend on the pixel's place (every non-sky word; a
 * sky word when ctx.skyFlat) is developed once per context and then read from ctx.memo (the same word as the pixel to
 * its left: not even looked up).
 * @param {DevelopContext} ctx from prepareDevelop()
 * @param {ArrayLike<number>} words the raw frame's w·h pixel words
 * @param {Uint16Array} out w·h TC codes
 * @param {number} y0 first row
 * @param {number} y1 one past the last row
 * @returns {number} the row to continue from: min(y1, h) (or y0 when y0 is already past the end)
 */
export function developRows(ctx, words, out, y0, y1) {
    const { w, h, memo, skyFlat } = ctx;
    if (!words || words.length !== w * h) throw new RangeError(`develop: ${words ? words.length : 0} words, expected ${w * h}`);
    if (!out || out.length !== w * h) throw new RangeError(`develop: output of ${out ? out.length : 0}, expected ${w * h}`);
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
            if (!skyFlat && kindOf(word) === KIND_SKY) {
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
