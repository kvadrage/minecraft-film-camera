// Test helper: real raycast captures for the picture tests (v0.2 area P). tests/unit/fixtures/captures_v02.jsonl holds
// 12 frames of the stage-2 capture spike (spikes/stage2/capture/logs/frames.jsonl, the real core on BDS): plains, a
// house with a cow and a pig, the same house at night — at 80×60, 120×90 and 160×120 (1.26.66.1, the shipped capture
// rules) and at 160×120 with the spike's see-through plants and mob models (1.26.70.3, "q": the noisiest pictures).
// Each line: {v, key, header, r1} — r1 = the frame's raw words in the reserved R1 codec (4 big-endian byte planes,
// each a P1 token stream; base64url). decodeR1 below is the spike's decoder (cap_codecs.js decodeR1Tokens): the tests
// must not depend on area Q's store codec.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { base64urlDecode } from "../../src/behavior_pack/scripts/core/codec.js";

const FILE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "captures_v02.jsonl");

/**
 * The raw words of an R1 token stream (null when it doesn't decode to exactly w·h words).
 * @param {Uint8Array} tk @param {number} w @param {number} h
 * @returns {Uint32Array | null}
 */
export function decodeR1(tk, w, h) {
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

/** @typedef {{ key: string, scene: string, w: number, h: number, trials: boolean, header: Record<string, any>, words: Uint32Array }} Capture */

/** @type {Capture[] | undefined} */
let cache;

/** Every fixture capture, decoded (cached). @returns {Capture[]} */
export function captures() {
    if (cache) return cache;
    cache = [];
    for (const line of readFileSync(FILE, "utf8").split("\n")) {
        if (!line.trim()) continue;
        const o = JSON.parse(line);
        const bytes = base64urlDecode(o.r1);
        const words = bytes ? decodeR1(bytes, o.header.w, o.header.h) : null;
        if (!words) throw new Error(`fixture ${o.key}: R1 does not decode`);
        const [, scene] = String(o.key).split(":");
        cache.push({ key: `${o.v} ${o.key}`, scene, w: o.header.w, h: o.header.h, trials: o.key.endsWith(":q"), header: o.header, words });
    }
    return cache;
}
