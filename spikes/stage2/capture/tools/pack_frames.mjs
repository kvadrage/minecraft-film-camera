#!/usr/bin/env node
// Stage-2 capture spike — packs the raw frame dumps (logs/parts-<version>-<op id>.jsonl, ~100 KB of base64 per 160×120
// frame) into logs/frames.jsonl: one line per (BDS version, frame key), the latest dump of each, the words as R1 tokens
// (base64url; lossless, round-tripped here) — the committed evidence; the parts files go to the owner scratchpad.
//   node spikes/stage2/capture/tools/pack_frames.mjs [move-parts-to-dir]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadFrames } from "./develop.mjs";
import { encodeR1, decodeR1Tokens } from "../scripts/cap_codecs.js";
import { base64urlEncode } from "../scripts/core/codec.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const logs = path.join(here, "..", "logs");
// merge: the frames already packed, then every parts dump (newer dumps of a key replace older ones)
const prev = new Map();
const packed = path.join(logs, "frames.jsonl");
if (fs.existsSync(packed)) for (const line of fs.readFileSync(packed, "utf8").split("\n")) if (line.trim()) { const o = JSON.parse(line); prev.set(o.v + " " + o.key, line); }
const out = [];
for (const v of ["1.26.66.1", "1.26.70.3"]) {
    const fresh = loadFrames(logs, (n) => n.startsWith(`parts-${v}-`));
    for (const [k, line] of prev) if (k.startsWith(v + " ") && !fresh.has(k.slice(v.length + 1))) out.push(line);
    for (const [key, f] of fresh) {
        const { w, h } = f.header;
        const r1 = encodeR1(f.words, w, h);
        const back = decodeR1Tokens(r1.tokens, w, h);
        if (!back || back.some((x, i) => x !== f.words[i])) throw new Error(`R1 round trip failed for ${v} ${key}`);
        out.push(JSON.stringify({ v, key, from: f.file, header: f.header, r1: base64urlEncode(r1.tokens) }));
    }
}
fs.writeFileSync(path.join(logs, "frames.jsonl"), out.join("\n") + "\n");
console.log(`logs/frames.jsonl: ${out.length} frames, ${fs.statSync(path.join(logs, "frames.jsonl")).size} bytes`);
const dest = process.argv[2];
if (dest) {
    fs.mkdirSync(dest, { recursive: true });
    for (const f of fs.readdirSync(logs)) if (f.startsWith("parts-")) fs.renameSync(path.join(logs, f), path.join(dest, f));
    console.log("moved the parts files to", dest);
}
