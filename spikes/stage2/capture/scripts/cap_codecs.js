// Stage-2 capture spike — pure codecs and true-colour development (no Minecraft imports; runs in node AND in BDS:
// build.sh copies it next to the real core as scripts/cap_codecs.js, the node tools import it from here with the core
// mapped by tools/core_path.mjs). Throwaway: nothing here is a shipped format.
//
//  * R1      the reserved raw-frame codec of spec §6 / stage-1b S14 (4 byte-planes of the P1 token set), copied from
//            spikes/stage1/scripts/s14_codec.js, generalised to any w×h.
//  * dev12   the develop pipeline's RGB (core/develop.js pixelColor: albedo × light × face shade, warm tint, fog; sky
//            gradient) quantized to 4 bits per channel (4096 colours), optionally with a light 4×4 ordered dither;
//            dev15 the same with 5 bits per channel.
//  * T1      12-bit picture codec: plane A = r4·16 + g4, plane B = b4, each a P1 token stream (literal / repeat /
//            copy-from-row-above, core/codec.js encodeP1Tokens).
//  * PAL     image palette (≤ 256 distinct 12-bit colours, else NOT exact) + P1 tokens over the indices.
//  * LZ      a small LZSS over bytes (pure JS): flag byte per 8 items, a match = 2 bytes (12-bit distance, 4-bit
//            length 3..18), a literal = 1 byte. Used on the 2-byte 12-bit stream and on raw W1 words.

import { encodeP1Tokens, base64urlEncode, base64urlChars } from "./core/codec.js";
import { prepareDevelop, pixelColor, BAYER4 } from "./core/develop.js";

// ── R1 (spec §6, stage-1b S14) ───────────────────────────────────────────────────────────────────────────────────
/** @param {ArrayLike<number>} words @param {number} w @param {number} h */
export function encodeR1(words, w, h) {
    const n = w * h;
    const parts = [];
    let total = 0;
    for (let p = 0; p < 4; p++) {
        const sh = 24 - 8 * p;
        const plane = new Uint8Array(n);
        for (let i = 0; i < n; i++) plane[i] = (words[i] >>> sh) & 255;
        const t = encodeP1Tokens(plane, w);
        parts.push(t);
        total += t.length;
    }
    const all = new Uint8Array(total);
    let o = 0;
    for (const t of parts) { all.set(t, o); o += t.length; }
    return { bytes: total, chars: 3 + base64urlChars(total), planeBytes: parts.map((t) => t.length), tokens: all };
}

/** Decodes the R1 token bytes (verification only). @returns {Uint32Array | null} */
export function decodeR1Tokens(tk, w, h) {
    const n = w * h;
    const words = new Uint32Array(n);
    let i = 0;
    for (let p = 0; p < 4; p++) {
        const plane = new Uint8Array(n);
        let pos = 0;
        while (pos < n) {
            if (i >= tk.length) return null;
            const t = tk[i++];
            if (t < 0x80) { for (let k = 0; k <= t; k++) plane[pos++] = tk[i++]; }
            else if (t < 0xc0) { const c = t - 0x7d, v = tk[i++]; for (let k = 0; k < c; k++) plane[pos++] = v; }
            else { const c = t - 0xbd; for (let k = 0; k < c; k++) { plane[pos] = plane[pos - w]; pos++; } }
        }
        if (pos !== n) return null;
        const sh = 24 - 8 * p;
        for (let q = 0; q < n; q++) words[q] = (words[q] | (plane[q] << sh)) >>> 0;
    }
    return i === tk.length ? words : null;
}

/** W1 payload length: "W1:" + base64url(4·w·h bytes). */
export const w1Chars = (w, h) => 3 + base64urlChars(4 * w * h);

// ── true-colour development ──────────────────────────────────────────────────────────────────────────────────────
/**
 * The develop pipeline's colour of every pixel, 0..1 per channel (Float32Array of 3·w·h), from the real core.
 * @param {ArrayLike<number>} words @param {Record<string, any>} header
 */
export function developRgb(words, header) {
    const ctx = prepareDevelop(header, "color");
    const { w, h } = ctx;
    const out = new Float32Array(3 * w * h);
    const tmp = [0, 0, 0];
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const k = y * w + x;
            pixelColor(ctx, words[k] >>> 0, x, y, tmp);
            out[3 * k] = tmp[0]; out[3 * k + 1] = tmp[1]; out[3 * k + 2] = tmp[2];
        }
    }
    return out;
}

/**
 * Quantizes developRgb output to `bits` per channel. dither: amplitude in LSBs of the target depth (0 = none; 1 = a
 * light ordered dither spanning ±0.5 LSB, the 4×4 Bayer matrix of core/develop.js).
 * @param {Float32Array} rgb @param {number} w @param {number} h @param {number} bits 4 or 5
 * @param {number} [dither]
 * @returns {Uint16Array} packed r·2^(2b) + g·2^b + b
 */
export function quantizeRgb(rgb, w, h, bits, dither = 0) {
    const max = (1 << bits) - 1;
    const out = new Uint16Array(w * h);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const k = y * w + x;
            const o = dither ? ((BAYER4[((y & 3) << 2) | (x & 3)] + 0.5) / 16 - 0.5) * dither : 0;
            const q = (v) => Math.max(0, Math.min(max, Math.round(v * max + o)));
            out[k] = (q(rgb[3 * k]) << (2 * bits)) | (q(rgb[3 * k + 1]) << bits) | q(rgb[3 * k + 2]);
        }
    }
    return out;
}

/** Packed b-bit colour → [r, g, b] 0..255. */
export function unpackRgb(v, bits) {
    const max = (1 << bits) - 1, m = max;
    const r = (v >>> (2 * bits)) & m, g = (v >>> bits) & m, b = v & m;
    return [Math.round((r * 255) / max), Math.round((g * 255) / max), Math.round((b * 255) / max)];
}

// ── 12-bit picture codecs ────────────────────────────────────────────────────────────────────────────────────────
/** T1: two byte planes (r4g4, b4), each P1 tokens. @param {Uint16Array} q12 */
export function encodeT1(q12, w, h) {
    const n = w * h;
    const a = new Uint8Array(n), b = new Uint8Array(n);
    for (let i = 0; i < n; i++) { a[i] = q12[i] >>> 4; b[i] = q12[i] & 15; }
    const ta = encodeP1Tokens(a, w), tb = encodeP1Tokens(b, w);
    const all = new Uint8Array(ta.length + tb.length);
    all.set(ta, 0); all.set(tb, ta.length);
    return { bytes: all.length, chars: 3 + base64urlChars(all.length), planes: [ta.length, tb.length], tokens: all };
}

/** PAL: the picture's own palette (exact only with ≤ 256 distinct colours) + P1 tokens over the indices. */
export function encodePAL(q12, w, h) {
    const n = w * h;
    const count = new Map();
    for (let i = 0; i < n; i++) count.set(q12[i], (count.get(q12[i]) ?? 0) + 1);
    const distinct = count.size;
    const pal = [...count.entries()].sort((x, y) => y[1] - x[1]).slice(0, 256).map((e) => e[0]);
    const index = new Map(pal.map((c, i) => [c, i]));
    const idx = new Uint8Array(n);
    let lossy = 0;
    for (let i = 0; i < n; i++) {
        let k = index.get(q12[i]);
        if (k === undefined) {
            lossy++;
            // nearest palette colour (only when > 256 distinct)
            const c = q12[i];
            let best = 0, bd = Infinity;
            for (let j = 0; j < pal.length; j++) {
                const p = pal[j];
                const d = (((p >> 8) & 15) - ((c >> 8) & 15)) ** 2 + (((p >> 4) & 15) - ((c >> 4) & 15)) ** 2 + ((p & 15) - (c & 15)) ** 2;
                if (d < bd) { bd = d; best = j; }
            }
            k = best;
        }
        idx[i] = k;
    }
    const t = encodeP1Tokens(idx, w);
    const bytes = 1 + Math.ceil(pal.length * 1.5) + t.length;
    return { bytes, chars: 3 + base64urlChars(bytes), distinct, palette: pal.length, lossyPixels: lossy };
}

/** LZSS over bytes: returns the compressed length (bytes) and the stream. 4 KB window, matches 3..18. */
export function lzss(bytes) {
    const n = bytes.length;
    const out = [];
    const HASH = 1 << 13;
    const head = new Int32Array(HASH).fill(-1);
    const prev = new Int32Array(n).fill(-1);
    const hash = (i) => (((bytes[i] << 10) ^ (bytes[i + 1] << 5) ^ bytes[i + 2]) & (HASH - 1));
    let i = 0;
    while (i < n) {
        const flagPos = out.length;
        out.push(0);
        let flags = 0;
        for (let bit = 0; bit < 8 && i < n; bit++) {
            let bestLen = 0, bestDist = 0;
            if (i + 2 < n) {
                const hh = hash(i);
                let j = head[hh], tries = 32;
                while (j >= 0 && i - j <= 4095 && tries-- > 0) {
                    let l = 0;
                    while (l < 18 && i + l < n && bytes[j + l] === bytes[i + l]) l++;
                    if (l > bestLen) { bestLen = l; bestDist = i - j; if (l === 18) break; }
                    j = prev[j];
                }
            }
            const insert = (p) => { if (p + 2 < n) { const hh = hash(p); prev[p] = head[hh]; head[hh] = p; } };
            if (bestLen >= 3) {
                flags |= 1 << bit;
                out.push(bestDist >> 4, ((bestDist & 15) << 4) | (bestLen - 3));
                for (let k = 0; k < bestLen; k++) insert(i + k);
                i += bestLen;
            } else {
                out.push(bytes[i]);
                insert(i);
                i++;
            }
        }
        out[flagPos] = flags;
    }
    return { bytes: out.length, chars: 3 + base64urlChars(out.length), stream: Uint8Array.from(out) };
}

/** LZSS decoder (verification). */
export function unlzss(stream, n) {
    const out = new Uint8Array(n);
    let i = 0, o = 0;
    while (o < n) {
        const flags = stream[i++];
        for (let bit = 0; bit < 8 && o < n; bit++) {
            if (flags & (1 << bit)) {
                const d = (stream[i] << 4) | (stream[i + 1] >> 4), l = (stream[i + 1] & 15) + 3;
                i += 2;
                for (let k = 0; k < l; k++, o++) out[o] = out[o - d];
            } else out[o++] = stream[i++];
        }
    }
    return out;
}

/** 12-bit picture as a 2-byte-per-pixel stream (r4g4, 0b4) for LZ, or as planes [all r4g4 …, all b4 …]. */
export function bytes12(q12, planar = true) {
    const n = q12.length;
    const out = new Uint8Array(2 * n);
    if (planar) { for (let i = 0; i < n; i++) { out[i] = q12[i] >>> 4; out[n + i] = q12[i] & 15; } }
    else { for (let i = 0; i < n; i++) { out[2 * i] = q12[i] >>> 4; out[2 * i + 1] = q12[i] & 15; } }
    return out;
}

/** Raw words as big-endian planes (byte 3 of all words, then byte 2 …) for LZ. */
export function wordPlanes(words) {
    const n = words.length;
    const out = new Uint8Array(4 * n);
    for (let p = 0; p < 4; p++) { const sh = 24 - 8 * p; for (let i = 0; i < n; i++) out[p * n + i] = (words[i] >>> sh) & 255; }
    return out;
}

/** Up-predicted 12-bit planes: each pixel XOR the pixel above (row 0 as is), then planar bytes — for LZ. */
export function bytes12Up(q12, w) {
    const n = q12.length;
    const d = new Uint16Array(n);
    for (let i = 0; i < n; i++) d[i] = i >= w ? q12[i] ^ q12[i - w] : q12[i];
    return bytes12(d, true);
}

export { base64urlEncode, base64urlChars };
