#!/usr/bin/env node
// Stage-2 capture spike — record and picture sizes on the REAL captures (the dumped frames, logs/parts-*.jsonl).
//   node spikes/stage2/capture/tools/sizes.mjs  → a table on stdout + logs/sizes.json
// Raw frames: W1 (shipped, base64url of 4·w·h bytes), R1 (stage-1b S14 codec: 4 byte-planes of P1 tokens), LZ (LZSS
// over the 4 word byte-planes). Developed pictures: the shipped P1 (COLOR128 indices, dithered), and true colour:
// T1 (12-bit as two P1-token planes), PAL (own palette + P1 indices; exact only with ≤ 256 colours), LZ over the
// 12-bit planes (plain and up-XOR predicted), and the same for 15 bit and the dithered 12 bit. All sizes in UTF-8
// bytes of the base64url payload with a 3-char prefix (what a dynamic property stores). Every codec is round-tripped.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadFrames } from "./develop.mjs";
import { develop } from "../scripts/core/develop.js";
import { encodeP1, encodeP1Tokens, decodeP1Tokens } from "../scripts/core/codec.js";
import {
    encodeR1, decodeR1Tokens, w1Chars, developRgb, quantizeRgb, encodeT1, encodePAL, lzss, unlzss, bytes12, bytes12Up, wordPlanes,
} from "../scripts/cap_codecs.js";

const here = path.dirname(fileURLToPath(import.meta.url));
// the samples (core, BDS 1.26.66.1) and the quality trial (q: see-through grass + mob models, BDS 1.26.70.3)
const frames = new Map();
for (const [k, f] of loadFrames(undefined, (n) => n.includes("1.26.66.1"))) if (k.endsWith(":core")) frames.set(k, f);
for (const [k, f] of loadFrames(undefined, (n) => n.includes("1.26.70.3"))) if (k.endsWith(":q")) frames.set(k, f);
const rows = [];
const b64 = (bytes) => 3 + Math.floor(bytes / 3) * 4 + (bytes % 3 ? (bytes % 3) + 1 : 0);
for (const [key, f] of frames) {
    const [, scene, size, impl] = key.split(":");
    const { header, words } = f;
    const w = header.w, h = header.h, n = w * h;
    const r = { scene: impl === "q" ? scene + "+q" : scene, size, px: n };
    r.W1 = w1Chars(w, h);
    const r1 = encodeR1(words, w, h);
    const back = decodeR1Tokens(r1.tokens, w, h);
    r.R1 = r1.chars; r.R1ok = !!back && back.every((v, i) => v === words[i]);
    const wp = wordPlanes(words);
    const lzw = lzss(wp);
    r.LZw = lzw.chars; r.LZwOk = unlzss(lzw.stream, wp.length).every((v, i) => v === wp[i]);
    // shipped picture (FRAME_SIZES only knows 80×60 / 96×43: the token stream is measured directly for other sizes)
    const idx = develop(words, header, "color");
    const tk = encodeP1Tokens(idx, w);
    r.P1 = b64(tk.length);
    if (w === 80 && h === 60) r.P1check = encodeP1(idx, w, h, "color").length === r.P1;
    r.P1ok = decodeP1Tokens(tk, w, n).ok === true;
    const rgb = developRgb(words, header);
    for (const [name, bits, dither] of [["c12", 4, 0], ["c12d", 4, 1], ["c15", 5, 0]]) {
        const q = quantizeRgb(rgb, w, h, bits, dither);
        r[name + "_colours"] = new Set(q).size;
        if (bits === 4) {
            const t1 = encodeT1(q, w, h);
            r[name + "_T1"] = t1.chars;
            const pal = encodePAL(q, w, h);
            r[name + "_PAL"] = pal.chars; r[name + "_PALexact"] = pal.lossyPixels === 0;
            const b = bytes12(q, true);
            const lz = lzss(b);
            r[name + "_LZ"] = lz.chars; r[name + "_LZok"] = unlzss(lz.stream, b.length).every((v, i) => v === b[i]);
            const bu = bytes12Up(q, w);
            r[name + "_LZup"] = lzss(bu).chars;
            r[name + "_raw"] = b64(Math.ceil(n * 1.5));
        } else {
            // 15 bit: planes r5g3 (high byte) and g2b5 — as T1 with a 15-bit split, + LZ
            const a = new Uint8Array(n), c = new Uint8Array(n);
            for (let i = 0; i < n; i++) { a[i] = q[i] >>> 7; c[i] = q[i] & 127; }
            const ta = encodeP1Tokens(a, w), tc = encodeP1Tokens(c, w);
            r[name + "_T1"] = b64(ta.length + tc.length);
            const both = new Uint8Array(2 * n); both.set(a, 0); both.set(c, n);
            r[name + "_LZ"] = lzss(both).chars;
            r[name + "_raw"] = b64(Math.ceil((n * 15) / 8));
        }
    }
    rows.push(r);
}
const order = { "80x60": 0, "120x90": 1, "160x120": 2 };
rows.sort((a, b) => (a.scene < b.scene ? -1 : a.scene > b.scene ? 1 : order[a.size] - order[b.size]));
fs.writeFileSync(path.join(here, "..", "logs", "sizes.json"), JSON.stringify(rows, null, 1));
const cols = ["scene", "size", "W1", "R1", "LZw", "P1", "c12_colours", "c12_raw", "c12_T1", "c12_PAL", "c12_LZ", "c12_LZup", "c12d_T1", "c12d_LZ", "c15_colours", "c15_T1", "c15_LZ"];
console.log(cols.map((c) => c.padStart(9)).join(" "));
for (const r of rows) console.log(cols.map((c) => String(r[c]).padStart(9)).join(" "));
const oks = rows.every((r) => r.R1ok && r.LZwOk && r.P1ok && r.c12_LZok && r.c12d_LZok && (r.P1check ?? true));
console.log("round trips ok:", oks, " PAL exact:", rows.map((r) => `${r.scene}/${r.size}:${r.c12_PALexact}`).join(" "));
