// Development of raw frames into DISPLAY256 pictures (spec §9) — pure (no Minecraft imports), deterministic.
// Tests: tests/unit/develop.test.mjs.
//
// develop(words, header, process) → Uint8Array w×h of DISPLAY256 indices, inside the process's range
// (codec.js PROCESS_RANGES): colour 0–127 (COLOR128), bw 128–159 (GREY32), night 160–191 (NIGHT32),
// ir 192–223 (IRONBOW32), negative 224–255 (AMBER32). It runs once per frame at the darkroom (the snapshot's final
// picture) and per page for negatives.
// Row-sliceable: prepareDevelop() once, then developRows() over any split of [0, h) — every pixel depends only on
// its own word, its (x, y) and the frame-wide context, so any chunking gives the same bytes.
//
// The pipeline per pixel (§9):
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
// Processes:
//  * color    → COLOR128 nearest (squared RGB distance on 5-bit buckets) after a 4×4 ordered (Bayer) dither;
//  * bw       → Rec. 601 luminance → GREY32 (no dither);
//  * night    → brightness b' = min(1, max(L/15, floor)^0.45·1.6) instead of b (sky and haze: the same curve on
//               their luminance), plus hashed grain (seeded by header.tick) → NIGHT32;
//  * ir       → heat level by the word's heat class + 0.08·foliage + 0.05·emissive → IRONBOW32 (monotonic in heat:
//               the class gaps exceed the flag terms); sky 0, haze a dim constant;
//  * negative → the B/W luminance inverted on AMBER32: negative − 224 = 31 − (bw − 128).
// Simple tier (§9): simpleTier() box-filters a decoded picture to 36 columns (36×27 for 80×60) over the palette
// colours (negatives as inverted greys) and picks the nearest PAL16 colour of the process's subset;
// pal16Pairs() packs two rows into one glyph byte (top·16 + bottom; an odd last row repeats itself as the bottom
// half — retail R3, 2026-12-13: a black bottom half drew a solid black stripe under every 36×27 picture).
// Snapshots are final (decision 21): changing any constant here changes only new snapshots — the golden checksums
// in the test must then be re-recorded on purpose.

import {
    KIND_SKY, KIND_HAZE, FLAG_EMISSIVE, FLAG_FOLIAGE,
    kindOf, albedoOf, lightOf, skyLightOf, heatOf, faceOf, depthOf, flagsOf, depthDistance,
} from "./pixel.js";
import { basisFromRotation, rayCamera, rayDir } from "./raymath.js";
import { skyEnv, skyColorAt, fogFraction, isSkyless } from "./sky.js";
import { ALBEDO_V1 } from "../data/albedo_v1.js";
import { DISPLAY256, PAL16, COLOR128_START, GREY32_START, NIGHT32_START, IRONBOW32_START, AMBER32_START } from "../data/palettes_v1.js";

/** @typedef {"color" | "bw" | "night" | "ir" | "negative"} Process */
/** @typedef {import("./sky.js").SkyEnv} SkyEnv */
/** @typedef {import("./raymath.js").RayCamera} RayCamera */

/** Every process develop() knows, in DISPLAY256 order. @type {ReadonlyArray<Process>} */
export const PROCESSES = Object.freeze(/** @type {Process[]} */ (["color", "bw", "night", "ir", "negative"]));

/** First DISPLAY256 index and level count per process. @type {Readonly<Record<Process, readonly [number, number]>>} */
export const PROCESS_SECTION = Object.freeze({
    color: Object.freeze(/** @type {[number, number]} */ ([COLOR128_START, 128])),
    bw: Object.freeze(/** @type {[number, number]} */ ([GREY32_START, 32])),
    night: Object.freeze(/** @type {[number, number]} */ ([NIGHT32_START, 32])),
    ir: Object.freeze(/** @type {[number, number]} */ ([IRONBOW32_START, 32])),
    negative: Object.freeze(/** @type {[number, number]} */ ([AMBER32_START, 32])),
});

export const FLOOR = 0.06;
export const FLOOR_SKYLESS = 0.12;
export const GAMMA = 0.8;
/** Face shade by the word's face code (0 up, 1 N/S, 2 E/W, 3 down). */
export const FACE_SHADE = Object.freeze([1.0, 0.8, 0.65, 0.5]);
/** Block-lit warm tint at full strength ((L − S)/15 = 1): channel factors. */
export const WARM_TINT = Object.freeze([1.0, 0.92, 0.78]);
export const NIGHT_EXP = 0.45;
export const NIGHT_GAIN = 1.6;
/** Grain amplitude of the night process (± half of it). */
export const NIGHT_GRAIN = 0.1;
/**
 * IR level by heat class 0 none … 6 hot, 7 reserved (= hot): even steps of 0.165, wider than both flag terms together
 * plus one IRONBOW32 level (0.13 + 1/31), so a hotter class is a higher index whatever its flags.
 */
export const IR_HEAT = Object.freeze([0, 0.165, 0.33, 0.495, 0.66, 0.825, 0.99, 0.99]);
export const IR_FOLIAGE = 0.08;
export const IR_EMISSIVE = 0.05;
/** IR level of haze (unknown country) and sky. */
export const IR_HAZE = 0.18;
export const IR_SKY = 0;
/** Ordered-dither amplitude in 0..255 units (the offset spans ±half of it). */
export const DITHER_AMP = 32;
/** 4×4 Bayer matrix, row-major. */
export const BAYER4 = Object.freeze([0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]);
/** Header defaults for missing fields (a damaged or test header still develops). */
export const DEFAULT_VFOV = 70;

/** Simple tier width; the height keeps the frame's aspect (27 for 80×60, 16 for 96×43). */
export const SIMPLE_W = 36;
/** PAL16 indices each process may use in the simple tier (§9: each process uses its own subset). */
export const PAL16_SUBSETS = Object.freeze({
    color: Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]),
    bw: Object.freeze([0, 1, 2, 3, 4]),
    negative: Object.freeze([0, 1, 2, 3, 4]),
    night: Object.freeze([0, 4, 5, 6, 7]),
    ir: Object.freeze([0, 4, 8, 12, 13, 14, 15]),
});

/** @param {number} v @param {number} lo @param {number} hi */
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** Rec. 601 luma of 0..1 channels. @param {number} r @param {number} g @param {number} b */
const luma01 = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

/** @param {unknown} p @returns {p is Process} */
export function isProcess(p) {
    return typeof p === "string" && /** @type {readonly string[]} */ (PROCESSES).includes(p);
}

/** @param {unknown} v @param {number} def @returns {number} */
const num = (v, def) => (typeof v === "number" && Number.isFinite(v) ? v : def);

/**
 * A 32-bit integer hash of (x, y, seed) (murmur3-style finaliser); the night grain's noise.
 * @param {number} x @param {number} y @param {number} seed
 * @returns {number} 0 … 2^32 − 1
 */
export function hash32(x, y, seed) {
    let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return (h ^ (h >>> 16)) >>> 0;
}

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
 * Index of a level 0..1 in a 32-step section.
 * @param {number} start @param {number} v
 */
const level32 = (start, v) => start + Math.round(clamp(v, 0, 1) * 31);

/**
 * The frame-wide state of one development: the sky, the ray camera for sky pixels, the colour cache.
 * @typedef {{
 *   w: number, h: number, process: Process, skyless: boolean, env: SkyEnv, cam: RayCamera, seed: number,
 *   fogY: number, fogNight: number, cache: Uint8Array
 * }} DevelopContext
 */

/**
 * Everything develop() derives from the header once. Missing header fields use defaults (Overworld, noon, clear,
 * yaw 0, pitch 0, vfov 70, seed 0). Throws RangeError on an unknown process or a size that isn't positive integers.
 * @param {Record<string, any>} header frame header v1 (§6): w, h, dim, biome, tod, wx, moon, uw, yaw, pitch, vfov, tick
 * @param {string} process
 * @returns {DevelopContext}
 */
export function prepareDevelop(header, process) {
    if (!isProcess(process)) throw new RangeError(`develop: unknown process ${String(process)}`);
    const w = header ? header.w : undefined;
    const h = header ? header.h : undefined;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) throw new RangeError(`develop: bad size ${String(w)}×${String(h)}`);
    const env = skyEnv(header);
    const vfov = clamp(num(header.vfov, DEFAULT_VFOV), 1, 179);
    const cam = rayCamera(basisFromRotation(num(header.yaw, 0), num(header.pitch, 0)), w, h, vfov);
    const fogY = luma01(env.fog[0] / 255, env.fog[1] / 255, env.fog[2] / 255);
    return {
        w, h, process, skyless: isSkyless(header.dim), env, cam,
        seed: num(header.tick, 0) | 0,
        fogY, fogNight: nightCurve(fogY),
        cache: new Uint8Array(32768),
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
 * The night process's level 0..1 of a pixel, before the grain.
 * @param {DevelopContext} ctx
 * @param {number} word @param {number} x @param {number} y
 * @param {number[]} tmp scratch of length 3
 * @returns {number}
 */
function nightLevel(ctx, word, x, y, tmp) {
    const kind = kindOf(word);
    if (kind === KIND_SKY) {
        pixelColor(ctx, word, x, y, tmp);
        return nightCurve(luma01(tmp[0], tmp[1], tmp[2]));
    }
    if (kind === KIND_HAZE) return ctx.fogNight;
    const a = ALBEDO_V1[albedoOf(word)];
    let v = luma01(a[0] / 255, a[1] / 255, a[2] / 255);
    if (!(flagsOf(word) & FLAG_EMISSIVE)) v *= nightBrightness(lightOf(word), ctx.skyless) * FACE_SHADE[faceOf(word)];
    const f = fogFraction(ctx.env, depthDistance(depthOf(word)));
    return v + (ctx.fogNight - v) * f;
}

/**
 * Nearest COLOR128 entry to a 0..255 colour, via the 5-bit bucket cache of the context.
 * @param {DevelopContext} ctx
 * @param {number} r @param {number} g @param {number} b 0..255
 * @returns {number} 0–127
 */
function nearestColor128(ctx, r, g, b) {
    const qr = clamp(Math.round(r), 0, 255) >> 3, qg = clamp(Math.round(g), 0, 255) >> 3, qb = clamp(Math.round(b), 0, 255) >> 3;
    const key = (qr << 10) | (qg << 5) | qb;
    const hit = ctx.cache[key];
    if (hit) return COLOR128_START + hit - 1;
    const cr = (qr << 3) | 4, cg = (qg << 3) | 4, cb = (qb << 3) | 4;
    let best = 0, bestD = Infinity;
    for (let i = 0; i < 128; i++) {
        const c = DISPLAY256[COLOR128_START + i];
        const d = (c[0] - cr) ** 2 + (c[1] - cg) ** 2 + (c[2] - cb) ** 2;
        if (d < bestD) { bestD = d; best = i; }
    }
    ctx.cache[key] = best + 1;
    return COLOR128_START + best;
}

/**
 * The DISPLAY256 index of one pixel.
 * @param {DevelopContext} ctx
 * @param {number} word @param {number} x @param {number} y
 * @param {number[]} tmp scratch of length 3
 * @returns {number}
 */
export function developPixel(ctx, word, x, y, tmp) {
    switch (ctx.process) {
        case "color": {
            pixelColor(ctx, word, x, y, tmp);
            const o = ((BAYER4[((y & 3) << 2) | (x & 3)] + 0.5) / 16 - 0.5) * DITHER_AMP;
            return nearestColor128(ctx, tmp[0] * 255 + o, tmp[1] * 255 + o, tmp[2] * 255 + o);
        }
        case "bw":
            pixelColor(ctx, word, x, y, tmp);
            return level32(GREY32_START, luma01(tmp[0], tmp[1], tmp[2]));
        case "negative":
            pixelColor(ctx, word, x, y, tmp);
            return AMBER32_START + 31 - Math.round(clamp(luma01(tmp[0], tmp[1], tmp[2]), 0, 1) * 31);
        case "night": {
            const grain = (hash32(x, y, ctx.seed) / 4294967296 - 0.5) * NIGHT_GRAIN;
            return level32(NIGHT32_START, nightLevel(ctx, word, x, y, tmp) + grain);
        }
        case "ir": {
            const kind = kindOf(word);
            const v = kind === KIND_SKY ? IR_SKY : kind === KIND_HAZE ? IR_HAZE : irLevel(word);
            return level32(IRONBOW32_START, v);
        }
    }
    throw new RangeError(`develop: unknown process ${String(ctx.process)}`);
}

/**
 * Develops rows [y0, y1) of a frame into `out` (w·h bytes, row-major). Rows outside [0, h) are clipped.
 * @param {DevelopContext} ctx from prepareDevelop()
 * @param {ArrayLike<number>} words the raw frame's w·h pixel words
 * @param {Uint8Array} out w·h DISPLAY256 indices
 * @param {number} y0 first row
 * @param {number} y1 one past the last row
 * @returns {number} the row to continue from: min(y1, h) (or y0 when y0 is already past the end)
 */
export function developRows(ctx, words, out, y0, y1) {
    const { w, h } = ctx;
    if (!words || words.length !== w * h) throw new RangeError(`develop: ${words ? words.length : 0} words, expected ${w * h}`);
    if (!out || out.length !== w * h) throw new RangeError(`develop: output of ${out ? out.length : 0}, expected ${w * h}`);
    const a = Math.max(0, Math.floor(y0)), b = Math.min(h, Math.floor(y1));
    const tmp = [0, 0, 0];
    for (let y = a; y < b; y++) {
        const row = y * w;
        for (let x = 0; x < w; x++) out[row + x] = developPixel(ctx, words[row + x] >>> 0, x, y, tmp);
    }
    return Math.max(a, b);
}

/**
 * Develops a whole frame (prepareDevelop + developRows over every row).
 * @param {ArrayLike<number>} words w·h raw pixel words (core/pixel.js)
 * @param {Record<string, any>} header frame header v1 (§6)
 * @param {string} process "color" | "bw" | "night" | "ir" | "negative"
 * @returns {Uint8Array} w·h DISPLAY256 indices inside the process's range
 */
export function develop(words, header, process) {
    const ctx = prepareDevelop(header, process);
    const out = new Uint8Array(ctx.w * ctx.h);
    developRows(ctx, words, out, 0, ctx.h);
    return out;
}

// ── Simple tier (§9) ───────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The simple tier's size for a w×h picture: 36 columns, rows keeping the aspect (36×27 for 80×60, 36×16 for 96×43).
 * @param {number} w @param {number} h
 * @returns {{ w: number, h: number }}
 */
export function simpleSize(w, h) {
    return { w: SIMPLE_W, h: Math.max(1, Math.round((SIMPLE_W * h) / w)) };
}

/**
 * The colour a DISPLAY256 index shows in the simple tier: its palette colour, but AMBER32 (negatives) as the inverted
 * grey its index stands for ("inverted greys", §7).
 * @param {number} idx 0–255
 * @returns {readonly number[]}
 */
export function simpleSourceColor(idx) {
    if (idx >= AMBER32_START) {
        const g = ((idx - AMBER32_START) / 31) * 255;
        return [g, g, g];
    }
    return DISPLAY256[idx];
}

/** simpleSourceColor of every index, flat (r, g, b per index): the simple tier's box filter reads it 9 times a cell. */
const SIMPLE_SOURCE = (() => {
    const t = new Float64Array(256 * 3);
    for (let i = 0; i < 256; i++) {
        const c = simpleSourceColor(i);
        t[3 * i] = c[0]; t[3 * i + 1] = c[1]; t[3 * i + 2] = c[2];
    }
    return t;
})();

/**
 * Area weights of an n → m box filter along one axis: for each target cell the source cells it overlaps and the
 * overlap (in source units; the weights of a cell sum to n/m).
 * @param {number} n source cells @param {number} m target cells
 * @returns {Array<Array<[number, number]>>}
 */
export function boxWeights(n, m) {
    /** @type {Array<Array<[number, number]>>} */
    const out = [];
    for (let j = 0; j < m; j++) {
        const lo = (j * n) / m, hi = ((j + 1) * n) / m;
        /** @type {Array<[number, number]>} */
        const cells = [];
        for (let s = Math.floor(lo); s < hi && s < n; s++) {
            const ov = Math.min(hi, s + 1) - Math.max(lo, s);
            if (ov > 1e-12) cells.push([s, ov]);
        }
        out.push(cells);
    }
    return out;
}

/**
 * Nearest PAL16 colour among a subset (squared RGB distance; ties go to the subset's earlier entry).
 * @param {number} r @param {number} g @param {number} b 0..255
 * @param {readonly number[]} subset PAL16 indices
 * @returns {number}
 */
export function nearestPal16(r, g, b, subset) {
    let best = subset[0], bestD = Infinity;
    for (let s = 0; s < subset.length; s++) {
        const i = subset[s];
        const c = PAL16[i];
        const d = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2;
        if (d < bestD) { bestD = d; best = i; }
    }
    return best;
}

/**
 * The simple tier of a decoded picture: an area box filter over the palette colours down to simpleSize(w, h), then
 * the nearest PAL16 colour of the process's subset.
 * @param {ArrayLike<number>} indices w·h DISPLAY256 indices (a decoded P1 picture or a fresh development)
 * @param {number} w @param {number} h
 * @param {string} process the picture's process (picks the PAL16 subset)
 * @returns {{ w: number, h: number, pal: Uint8Array }} PAL16 indices, row-major
 */
export function simpleTier(indices, w, h, process) {
    if (!isProcess(process)) throw new RangeError(`simple tier: unknown process ${String(process)}`);
    if (!indices || indices.length !== w * h) throw new RangeError(`simple tier: ${indices ? indices.length : 0} indices, expected ${w * h}`);
    const size = simpleSize(w, h);
    const cols = boxWeights(w, size.w), rows = boxWeights(h, size.h);
    const subset = PAL16_SUBSETS[process];
    const pal = new Uint8Array(size.w * size.h);
    // plain index loops and a flat colour table: the game's script engine interprets this (no iterator, no
    // destructuring, no array per pixel); the sums run in the same order as before, so the result is bit-identical
    for (let j = 0; j < size.h; j++) {
        const rj = rows[j];
        for (let i = 0; i < size.w; i++) {
            const ci = cols[i];
            let r = 0, g = 0, b = 0, n = 0;
            for (let a = 0; a < rj.length; a++) {
                const row = rj[a][0] * w, wy = rj[a][1];
                for (let c = 0; c < ci.length; c++) {
                    const k = ci[c][1] * wy;
                    const q = 3 * indices[row + ci[c][0]];
                    r += SIMPLE_SOURCE[q] * k; g += SIMPLE_SOURCE[q + 1] * k; b += SIMPLE_SOURCE[q + 2] * k; n += k;
                }
            }
            pal[j * size.w + i] = nearestPal16(r / n, g / n, b / n, subset);
        }
    }
    return { w: size.w, h: size.h, pal };
}

/**
 * Two PAL16 rows per glyph: byte = top·16 + bottom, ceil(h/2) lines of w bytes. An odd last row (27 rows → 14 lines)
 * repeats itself as the bottom half: the last line then shows that row 10 texels tall instead of a 5-texel black
 * stripe under the picture (retail R3, 2026-12-13, spikes/render-p2 FINDINGS fix 3).
 * @param {ArrayLike<number>} pal w·h PAL16 indices
 * @param {number} w @param {number} h
 * @returns {Uint8Array} w·ceil(h/2) pair bytes, row-major
 */
export function pal16Pairs(pal, w, h) {
    if (!pal || pal.length !== w * h) throw new RangeError(`pairs: ${pal ? pal.length : 0} entries, expected ${w * h}`);
    const lines = Math.ceil(h / 2);
    const out = new Uint8Array(w * lines);
    for (let l = 0; l < lines; l++) {
        for (let x = 0; x < w; x++) {
            const top = pal[2 * l * w + x] & 15;
            const bottom = 2 * l + 1 < h ? pal[(2 * l + 1) * w + x] & 15 : top;
            out[l * w + x] = top * 16 + bottom;
        }
    }
    return out;
}
