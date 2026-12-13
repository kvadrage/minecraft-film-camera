#!/usr/bin/env node
// Stage-2 capture spike — offline development of the dumped real captures into PNGs and contact sheets.
//   node spikes/stage2/capture/tools/develop.mjs [out-dir]   (default: the owner scratchpad v02/capture)
// Reads every logs/parts-*.jsonl (FILMCAM_CAP_PART frame dumps: {header, words: base64url big-endian uint32}) and
// develops each frame with the REAL core (src/behavior_pack/scripts/core/develop.js):
//   (i)   shipped fine tier: develop(…, "color") = COLOR128 + 4×4 Bayer dither, drawn with DISPLAY256
//   (ii)  true colour 12 bit: the develop pipeline's RGB (pixelColor) quantized to 4 bits/channel, no dither
//   (iii) 12 bit + a very light ordered dither (±0.5 LSB)
//   (iv)  15 bit (5 bits/channel), no dither
//   (v)   24 bit: the pipeline's RGB unquantized (the ceiling of the current colour model)
// Every variant is scaled with nearest neighbour to the same display size (480×360); one contact sheet per scene.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Img, fromRgb, text, textWidth, readPng } from "./img.mjs";
import { develop } from "../scripts/core/develop.js";
import { DISPLAY256 } from "../scripts/data/palettes_v1.js";
import { base64urlDecode } from "../scripts/core/codec.js";
import { developRgb, quantizeRgb, unpackRgb, decodeR1Tokens } from "../scripts/cap_codecs.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const logs = path.join(here, "..", "logs");
const OUT = process.argv[2] ?? "/private/tmp/claude-501/s/527577041868/scratchpad/v02/capture";
fs.mkdirSync(OUT, { recursive: true });

/** Every dumped frame, the latest dump of each key: Map key → {header, words}. */
export function loadFrames(dir = logs, filter = () => true) {
    const byKey = new Map();
    const files = fs.readdirSync(dir).filter((f) => f.startsWith("parts-") && f.endsWith(".jsonl")).sort();
    if (!files.length && fs.existsSync(path.join(dir, "frames.jsonl"))) {
        // the committed evidence (tools/pack_frames.mjs): R1 tokens per frame; filter() sees "parts-<version>-<from>"
        for (const line of fs.readFileSync(path.join(dir, "frames.jsonl"), "utf8").split("\n")) {
            if (!line.trim()) continue;
            const o = JSON.parse(line);
            const name = `parts-${o.v}-${o.from.replace(/^parts-[0-9.]+-/, "")}`;
            if (!filter(name)) continue;
            const words = decodeR1Tokens(base64urlDecode(o.r1), o.header.w, o.header.h);
            byKey.set(o.key, { header: o.header, words, file: name });
        }
        return byKey;
    }
    for (const f of files) {
        if (!filter(f)) continue;
        const groups = new Map();
        for (const line of fs.readFileSync(path.join(dir, f), "utf8").split("\n")) {
            if (!line.trim()) continue;
            const o = JSON.parse(line);
            if (!groups.has(o.key)) groups.set(o.key, []);
            groups.get(o.key)[o.i] = o.s;
        }
        for (const [key, ss] of groups) {
            const o = JSON.parse(ss.join(""));
            const bytes = base64urlDecode(o.words);
            const n = bytes.length / 4;
            const words = new Uint32Array(n);
            for (let i = 0; i < n; i++) words[i] = ((bytes[4 * i] << 24) | (bytes[4 * i + 1] << 16) | (bytes[4 * i + 2] << 8) | bytes[4 * i + 3]) >>> 0;
            byKey.set(key, { header: o.header, words, file: f });
        }
    }
    return byKey;
}

export function variants(frame) {
    const { header, words } = frame;
    const w = header.w, h = header.h;
    const out = {};
    const idx = develop(words, header, "color");
    const rgbI = new Uint8Array(3 * w * h);
    for (let i = 0; i < w * h; i++) { const c = DISPLAY256[idx[i]]; rgbI[3 * i] = c[0]; rgbI[3 * i + 1] = c[1]; rgbI[3 * i + 2] = c[2]; }
    out.shipped = fromRgb(w, h, rgbI);
    const rgb = developRgb(words, header);
    const q = (bits, dither) => {
        const qq = quantizeRgb(rgb, w, h, bits, dither);
        const o = new Uint8Array(3 * w * h);
        for (let i = 0; i < w * h; i++) { const c = unpackRgb(qq[i], bits); o[3 * i] = c[0]; o[3 * i + 1] = c[1]; o[3 * i + 2] = c[2]; }
        return { img: fromRgb(w, h, o), q: qq };
    };
    const q12 = q(4, 0), q12d = q(4, 1), q15 = q(5, 0);
    out.c12 = q12.img; out.c12d = q12d.img; out.c15 = q15.img;
    const o24 = new Uint8Array(3 * w * h);
    for (let i = 0; i < 3 * w * h; i++) o24[i] = Math.round(rgb[i] * 255);
    out.c24 = fromRgb(w, h, o24);
    out.counts = { c12: new Set(q12.q).size, c12d: new Set(q12d.q).size, c15: new Set(q15.q).size, shipped: new Set(idx).size };
    return out;
}

const LABEL = {
    shipped: "(I) SHIPPED: COLOR128 + BAYER",
    c12: "(II) 12-BIT, NO DITHER",
    c12d: "(III) 12-BIT + LIGHT DITHER",
    c15: "(IV) 15-BIT, NO DITHER",
    c24: "(V) 24-BIT (MODEL CEILING)",
};

function sheet(scene, frames, cols, refImg) {
    const TW = 480, TH = 360, PAD = 16, LH = 18, top = 40;
    const sizes = [...frames.keys()];
    const ncol = cols.length + (refImg ? 1 : 0);
    const W = PAD + ncol * (TW + PAD), Hh = top + sizes.length * (LH + TH + PAD) + PAD;
    const img = new Img(W, Hh, [34, 34, 38]);
    text(img, `FILM CAMERA V0.2 CAPTURE SPIKE - SCENE "${scene.toUpperCase()}" - REAL CORE ON BDS 1.26.66.1, SAME POSE, VFOV 60 - NEAREST-NEIGHBOUR TO 480x360`, PAD, 14, 2);
    sizes.forEach((sz, r) => {
        const v = frames.get(sz);
        const y = top + r * (LH + TH + PAD);
        cols.forEach((c, k) => {
            const x = PAD + k * (TW + PAD);
            const n = c === "c24" ? "" : ` - ${v.counts[c] ?? ""} COLOURS`;
            text(img, `${sz} ${LABEL[c]}${n}`, x, y, 2);
            img.blitTo(v[c], x, y + LH, TW, TH);
        });
        if (refImg && r === 0) {
            const x = PAD + cols.length * (TW + PAD);
            text(img, "RETAIL CLIENT, SAME POSE (REFERENCE)", x, y, 2);
            img.blitTo(refImg, x, y + LH, TW, TH);
        }
    });
    return img;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
    const frames = loadFrames(logs, (f) => !f.includes("1.26.66.1") || true);
    const core66 = loadFrames(logs, (f) => f.includes("1.26.66.1"));
    for (const [k, f] of core66) if (k.endsWith(":core")) frames.set(k, f); // the samples: BDS 1.26.66.1
    const byScene = new Map();
    for (const [key, f] of frames) {
        const [, scene, size, impl] = key.split(":");
        if (impl !== "core") continue;
        if (!byScene.has(scene)) byScene.set(scene, new Map());
        byScene.get(scene).set(size, variants(f));
    }
    const order = ["80x60", "120x90", "160x120"];
    const summary = {};
    for (const [scene, m] of byScene) {
        const sorted = new Map(order.filter((s) => m.has(s)).map((s) => [s, m.get(s)]));
        let ref = null;
        const refPath = path.join(OUT, `ref-${scene}.png`);
        if (fs.existsSync(refPath)) ref = readPng(refPath);
        const img = sheet(scene, sorted, ["shipped", "c12", "c12d", "c15"], ref);
        const p = img.png(path.join(OUT, `sheet-${scene}.png`));
        const img2 = sheet(scene, sorted, ["shipped", "c12", "c24"], null);
        img2.png(path.join(OUT, `sheet-${scene}-ceiling.png`));
        for (const [sz, v] of sorted) {
            for (const c of ["shipped", "c12", "c12d", "c15", "c24"]) {
                const k = Math.max(1, Math.floor(480 / v[c].w));
                const big = new Img(v[c].w * k, v[c].h * k, null);
                big.blit(v[c], 0, 0, k);
                big.png(path.join(OUT, `px-${scene}-${sz}-${c}.png`));
            }
            summary[`${scene}:${sz}`] = v.counts;
        }
        console.log("wrote", p);
    }
    // today vs the proposal: shipped 80×60 (core, 1.26.66.1) | 12-bit 160×120 | 12-bit 160×120 + see-through plants
    // (the quality trial "q", captured on 1.26.70.3 next to an "opt" capture of the same pose) | the reference if any
    const f70 = loadFrames(logs, (f) => f.includes("1.26.70.3")); // the trials ran on 1.26.70.3: one world for all three
    for (const scene of ["plains", "house", "night"]) {
        const today = f70.get(`frame:${scene}:80x60:core`);
        const big = f70.get(`frame:${scene}:160x120:opt`);
        const q = f70.get(`frame:${scene}:160x120:q`);
        if (!today || !big || !q) continue;
        const tiles = [
            ["TODAY: 80x60, COLOR128 + BAYER (V0.1.2)", variants(today).shipped],
            ["160x120, 12-BIT, NO DITHER", variants(big).c12],
            ["160x120, 12-BIT + SEE-THROUGH GRASS + MOB MODELS (TRIAL)", variants(q).c12],
        ];
        const refPath = path.join(OUT, `ref-${scene}.png`);
        if (fs.existsSync(refPath)) tiles.push(["RETAIL GAME, SAME POSE (SCREENSHOT)", readPng(refPath)]);
        const TW = 640, TH = 480, PAD = 16, LH = 18, top = 40;
        const img = new Img(PAD + tiles.length * (TW + PAD), top + LH + TH + PAD, [34, 34, 38]);
        text(img, `FILM CAMERA V0.2 - "${scene.toUpperCase()}" - TODAY VS PROPOSAL (REAL CAPTURES ON BDS 1.26.70.3, SAME POSE, VFOV 60, NEAREST-NEIGHBOUR TO 640x480)`, PAD, 14, 2);
        tiles.forEach(([label, im], k) => { const x = PAD + k * (TW + PAD); text(img, label, x, top, 2); img.blitTo(im, x, top + LH, TW, TH); });
        console.log("wrote", img.png(path.join(OUT, `compare-${scene}.png`)));
    }
    // the adaptive-sampling trial: exact 160×120 | adaptive 160×120 | the pixels that differ (red: kind/albedo/face)
    for (const scene of ["plains", "house", "night"]) {
        const a = f70.get(`frame:${scene}:160x120:opt`), b = f70.get(`frame:${scene}:160x120:adapt`);
        if (!a || !b) continue;
        const { w, h } = a.header;
        const diff = new Img(w, h, [0, 0, 0]);
        let n = 0;
        for (let i = 0; i < w * h; i++) {
            if (a.words[i] === b.words[i]) continue;
            n++;
            const vis = (a.words[i] >>> 30) !== (b.words[i] >>> 30) || ((a.words[i] >>> 22) & 255) !== ((b.words[i] >>> 22) & 255) || ((a.words[i] >>> 9) & 3) !== ((b.words[i] >>> 9) & 3);
            diff.set(i % w, Math.floor(i / w), vis ? [255, 60, 60] : [120, 120, 120]);
        }
        const tiles = [["160x120 12-BIT, EVERY PIXEL TRACED", variants(a).c12], ["160x120 12-BIT, ADAPTIVE (45 % OF THE RAYS)", variants(b).c12], [`DIFFERENT PIXELS: ${n} (RED = VISIBLE)`, diff]];
        const TW = 640, TH = 480, PAD = 16, LH = 18, top = 40;
        const img = new Img(PAD + tiles.length * (TW + PAD), top + LH + TH + PAD, [34, 34, 38]);
        text(img, `FILM CAMERA V0.2 - "${scene.toUpperCase()}" - ADAPTIVE SAMPLING TRIAL (BDS 1.26.70.3, SAME SHUTTER)`, PAD, 14, 2);
        tiles.forEach(([label, im], k) => { const x = PAD + k * (TW + PAD); text(img, label, x, top, 2); img.blitTo(im, x, top + LH, TW, TH); });
        console.log("wrote", img.png(path.join(OUT, `adaptive-${scene}.png`)));
    }
    fs.writeFileSync(path.join(OUT, "colour-counts.json"), JSON.stringify(summary, null, 1));
    console.log(JSON.stringify(summary));
}
