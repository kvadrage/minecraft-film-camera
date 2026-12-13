#!/usr/bin/env node
// Stage-2 capture spike — what adaptive sampling would save (NOT a safe optimization: the result changes), simulated on
// the real full-resolution captures as ground truth (logs/frames.jsonl): cast a half-resolution grid (every other pixel
// in x and y), then each remaining pixel copies its grid neighbours when they all carry the same word, else is cast.
// Reports the casts saved and the pixels that came out different from the full capture (visible errors when kind,
// albedo or face differ).   node spikes/stage2/capture/tools/adaptive_sim.mjs
import { loadFrames } from "./develop.mjs";
import { kindOf, albedoOf, faceOf } from "../scripts/core/pixel.js";

const frames = new Map();
for (const [k, f] of loadFrames(undefined, (n) => n.includes("1.26.66.1"))) if (k.endsWith(":core")) frames.set(k, f);
for (const [k, f] of loadFrames(undefined, (n) => n.includes("1.26.70.3"))) if (k.endsWith(":q")) frames.set(k, f);
console.log("frame                    casts(full)  casts(adaptive)  saved   differing px  visible(kind/albedo/face)");
for (const [key, f] of frames) {
    const { w, h } = f.header;
    if (w < 120) continue;
    const truth = f.words;
    const out = new Uint32Array(w * h);
    const cast = new Uint8Array(w * h);
    let casts = 0;
    const at = (x, y) => y * w + x;
    const doCast = (x, y) => { const k = at(x, y); out[k] = truth[k]; cast[k] = 1; casts++; };
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) doCast(x, y);
    // the last column / row when w or h is odd-aligned: cast them
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (cast[at(x, y)]) continue;
        const nb = [];
        const xs = x % 2 ? [x - 1, x + 1] : [x], ys = y % 2 ? [y - 1, y + 1] : [y];
        for (const yy of ys) for (const xx of xs) if (xx >= 0 && yy >= 0 && xx < w && yy < h && (xx % 2 === 0 && yy % 2 === 0)) nb.push(truth[at(xx, yy)]);
        if (nb.length >= 2 && nb.every((v) => v === nb[0])) out[at(x, y)] = nb[0];
        else if (nb.length === 1 && false) out[at(x, y)] = nb[0];
        else doCast(x, y);
    }
    let diff = 0, visible = 0;
    for (let i = 0; i < w * h; i++) if (out[i] !== truth[i]) {
        diff++;
        if (kindOf(out[i]) !== kindOf(truth[i]) || albedoOf(out[i]) !== albedoOf(truth[i]) || faceOf(out[i]) !== faceOf(truth[i])) visible++;
    }
    console.log(`${key.padEnd(26)} ${String(w * h).padStart(10)} ${String(casts).padStart(15)} ${((100 * (w * h - casts)) / (w * h)).toFixed(1).padStart(6)} % ${String(diff).padStart(10)} (${((100 * diff) / (w * h)).toFixed(2)} %) ${String(visible).padStart(8)} (${((100 * visible) / (w * h)).toFixed(2)} %)`);
}
