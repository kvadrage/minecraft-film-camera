// P2 render probe — the pure part (no Minecraft imports; node can import it): a synthetic 80×60 frame, developed by
// core/develop and turned into the viewers' glyph text by core/glyphs, plus the caption header for the text tier.
// The frame is the golden scene of tests/unit/develop.test.mjs (sky, haze line, a grass field darkening to the right,
// a stone wall under an overhang, a cow, a lava pool, torch-lit planks with a torch, water behind glass, far hills),
// so the colour picture shows most of COLOR128. Throwaway: spikes/render-p2/FINDINGS.md.
import {
    packPixel, hazeWord, depthCode, KIND_SKY, KIND_BLOCK, KIND_ENTITY,
    FACE_UP, FACE_NS, FACE_EW, FACE_DOWN, FLAG_FOLIAGE, FLAG_EMISSIVE, FLAG_WATER, FLAG_GLASS,
} from "./core/pixel.js";
import { develop, simpleTier, pal16Pairs } from "./core/develop.js";
import { fineText, simpleText } from "./core/glyphs.js";

export const W = 80;
export const H = 60;

/** The frame header (develop.test.mjs HEADERS.noon) plus the caption fields (core/caption.js). No real player names. */
export const HEADER = Object.freeze({
    v: 1, w: W, h: H, dim: "minecraft:overworld", biome: "minecraft:plains", tod: 6000, wx: "clear", moon: 0, uw: 0,
    yaw: 0, pitch: -20, vfov: 70, tick: 1234,
    by: "Probe", day: 12, mode: "plain", zoom: 1,
    mobs: [["entity.cow.name", 1]],
    top: [["tile.grass.name", 1400], ["tile.stone.stone.name", 520], ["tile.lava.name", 128]],
});

/** The golden scene of develop.test.mjs (copied: tests are not part of the pack). @returns {Uint32Array} */
export function scene(w = W, h = H) {
    const out = new Uint32Array(w * h);
    const horizon = Math.floor(h * 0.42);
    /** @param {Record<string, number>} p */
    const block = (p) => packPixel({ kind: KIND_BLOCK, ...p });
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let word;
        if (y < horizon - 1) word = packPixel({ kind: KIND_SKY });
        else if (y === horizon - 1) word = hazeWord(31);
        else {
            const L = Math.max(0, 15 - Math.floor(x / 8));
            const S = x < 40 ? L : Math.max(0, L - 6);
            word = block({ albedo: 1, L, S, heat: 3, face: FACE_UP, depth: depthCode(2 + (h - y) * 1.6), flags: FLAG_FOLIAGE });
        }
        if (x >= 6 && x < 26 && y >= 14 && y < 40) word = block({ albedo: 11, L: 12, S: 12, heat: 2, face: x < 16 ? FACE_NS : FACE_EW, depth: depthCode(8) });
        if (x >= 6 && x < 26 && y >= 12 && y < 14) word = block({ albedo: 13, L: 8, S: 8, heat: 2, face: FACE_DOWN, depth: depthCode(8) });
        if (x >= 30 && x < 40 && y >= 30 && y < 42) word = packPixel({ kind: KIND_ENTITY, albedo: 200, L: 14, S: 14, heat: 4, face: x < 35 ? FACE_NS : FACE_EW, depth: depthCode(6) });
        if (x >= 44 && x < 60 && y >= 48 && y < 56) word = block({ albedo: 4, L: 15, S: 9, heat: 6, face: FACE_UP, depth: depthCode(5), flags: FLAG_EMISSIVE });
        if (x >= 62 && x < 74 && y >= 20 && y < 40) word = block({ albedo: 13, L: 13, S: 3, heat: 2, face: FACE_NS, depth: depthCode(10) });
        if (x >= 67 && x < 69 && y >= 16 && y < 20) word = block({ albedo: 18, L: 15, S: 3, heat: 5, face: FACE_NS, depth: depthCode(10), flags: FLAG_EMISSIVE });
        if (x < 20 && y >= 50) word = block({ albedo: 140, L: 11, S: 11, heat: 1, face: FACE_UP, depth: depthCode(4), flags: FLAG_WATER | FLAG_GLASS });
        if (y >= horizon && y < horizon + 4 && x >= 26) word = block({ albedo: 11, L: 15, S: 15, heat: 2, face: FACE_NS, depth: depthCode(60 + x) });
        out[y * w + x] = word;
    }
    return out;
}

/** The developed picture: W·H DISPLAY256 indices. @param {string} [process] */
export function picture(process = "color") {
    return develop(scene(), HEADER, process);
}

/** The fine tier body (H lines of W glyphs U+F500 + index, then the trailing line). @param {string} [process] */
export function fineBody(process = "color") {
    return fineText(picture(process), W, H);
}

/** The simple tier body (36×27 → 14 lines of 36 glyphs U+F600 + pair, then the trailing line). @param {string} [process] */
export function simpleBody(process = "color") {
    const st = simpleTier(picture(process), W, H, process);
    return simpleText(pal16Pairs(st.pal, st.w, st.h), st.w);
}
