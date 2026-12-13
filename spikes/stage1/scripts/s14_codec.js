// S14 helpers — pure (no Minecraft imports; node-testable next to a copy of src/behavior_pack/scripts/core + data).
// Real W1 store records and Photo Frame records built with the shipped codecs (core/codec.js), the reserved R1 codec
// (spec §6: 4 byte-planes, each a P1-style token stream: 0x00–0x7F literal (n+1 bytes), 0x80–0xBF repeat the next
// byte (n−0x7D) times, 0xC0–0xFF copy (n−0xBD) bytes from the row above), and record hashes for byte-exact checks.
import {
    encodeStoreFrame, decodeStoreFrame, encodeP1Tokens, base64urlEncode, base64urlDecode, encodeSnapshot,
    encodePhotoFrameRecord, utf8Bytes, HEADER_MAX, STORE_FRAME_MAX, PHOTO_FRAME_RECORD_MAX, SNAPSHOT_IDS,
} from "./core/codec.js";
import { develop } from "./core/develop.js";
import { encodeRollRecord } from "./core/film_store.js";

export const W = 80, H = 60;

/** two independent 32-bit hashes over UTF-16 code units (FNV-1a and a multiplicative mix) → 16 hex chars */
export function hash64(str) {
    let a = 0x811c9dc5, b = 0x9e3779b9 ^ str.length;
    for (let i = 0; i < str.length; i++) {
        const c = str.charCodeAt(i);
        a ^= c; a = Math.imul(a, 0x01000193);
        b = Math.imul(b ^ c, 0x85ebca6b); b ^= b >>> 13;
    }
    return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

/** FNV-1a over 32-bit words → 8 hex chars (distinct-frame count) */
export function hashWords(words) {
    let a = 0x811c9dc5;
    for (let i = 0; i < words.length; i++) { a ^= words[i]; a = Math.imul(a, 0x01000193); }
    return (a >>> 0).toString(16).padStart(8, "0");
}

/** xorshift32 rng in [0, 1) */
export function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
const B36 = "0123456789abcdefghijklmnopqrstuvwxyz";
export function rollId(r) { let id = ""; for (let k = 0; k < 8; k++) id += B36[Math.floor(r() * 36)]; return id; }

/** the header with its biome padded so the JSON is exactly `bytes` long (the unit tests' headerOfBytes method) */
export function padHeader(h, bytes = HEADER_MAX) {
    const out = { ...h, biome: "" };
    const base = utf8Bytes(JSON.stringify(out));
    out.biome = (h.biome ?? "minecraft:plains") + "~".repeat(Math.max(0, bytes - base - (h.biome ?? "minecraft:plains").length));
    return out;
}

/** a store frame record {"v":1,"h":header,"px":"W1:…"} with the header padded to 1,024 B (the largest legal record) */
export function storeRecord(header, words) {
    return encodeStoreFrame(padHeader(header), words);
}

/** horizontal mirror of a frame */
export function mirror(words, w = W, h = H) {
    const out = new Uint32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = words[y * w + (w - 1 - x)];
    return out;
}

const PROCS = ["bw", "color", "night", "ir"];
/**
 * A Photo Frame record from a raw frame: develop → P1 → {"v":1,id,snap,pic,name,by,byId}, the name padded so the
 * record is exactly `bytes` (8,000) UTF-8 bytes. snap.h = the real (unpadded) header.
 */
export function frameRecord(words, header, k, { roll, fr, by, byId, day }, bytes = PHOTO_FRAME_RECORD_MAX) {
    const p = PROCS[k % 4];
    const indices = develop(words, header, p);
    const snap = { v: 1, p, roll, fr, dev: { by, byId, day }, h: header };
    const { pic } = encodeSnapshot(snap, indices);
    const rec = { id: SNAPSHOT_IDS[p], snap, pic, name: "", by, byId };
    const base = utf8Bytes(encodePhotoFrameRecord(rec));
    rec.name = "Snapshot " + k + " " + "~".repeat(Math.max(0, bytes - base - ("Snapshot " + k + " ").length));
    const json = encodePhotoFrameRecord(rec);
    return { json, picChars: pic.length, process: p };
}

export function rollRecord(by, byId, seen) {
    return encodeRollRecord({ by, byId, next: 12, seen, hold: "", holdName: "" });
}

// ── R1 (reserved; spec §6) ───────────────────────────────────────────────────────────────────────────────────────
export function encodeR1(words, w = W, h = H) {
    const n = w * h;
    const parts = [];
    let total = 0;
    for (let p = 0; p < 4; p++) {
        const sh = 24 - 8 * p;
        const plane = new Uint8Array(n);
        for (let i = 0; i < n; i++) plane[i] = (words[i] >>> sh) & 255;
        const t = encodeP1Tokens(plane, w);
        parts.push(t); total += t.length;
    }
    const all = new Uint8Array(total);
    let o = 0;
    for (const t of parts) { all.set(t, o); o += t.length; }
    return { payload: "R1:" + base64urlEncode(all), planeBytes: parts.map((t) => t.length) };
}
/** streaming decoder (verification only): 4 planes of w·h bytes each, tokens run on across planes */
export function decodeR1(payload, w = W, h = H) {
    if (typeof payload !== "string" || payload.slice(0, 3) !== "R1:") return null;
    const tk = base64urlDecode(payload.slice(3));
    if (!tk) return null;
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

export { decodeStoreFrame, utf8Bytes, STORE_FRAME_MAX, PHOTO_FRAME_RECORD_MAX, HEADER_MAX };
