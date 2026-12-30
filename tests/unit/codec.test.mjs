// src/behavior_pack/scripts/core/codec.js — run: node --test tests/unit/codec.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    W1_PREFIX, R1_PREFIX, P1_PREFIX, FRAME_SIZES, HEADER_MAX, STORE_FRAME_MAX, SNAPSHOT_DATA_MAX, PHOTO_FRAME_RECORD_MAX,
    PROPERTY_MAX, PROCESS_RANGES, SNAPSHOT_IDS, STORE_PARTS_MAX, STORE_RECORD_MAX,
    isFrameSize, utf8Bytes, base64urlChars, base64urlEncode, base64urlDecode,
    w1Chars, encodeW1, decodeW1,
    p1MaxBytes, p1MaxChars, encodeP1Tokens, decodeP1Tokens, encodeP1, decodeP1,
    fitHeader, encodeHeader, decodeHeader,
    encodeStoreFrame, decodeStoreFrame, encodeSnapshot, decodeSnapshot, encodePhotoFrameRecord, decodePhotoFrameRecord,
    encodeStoreFrameW1, createStoreFrameEncoder, storeRecordParts, storeRecordPartCount, storeRecordJson,
    r1MaxBytes, r1MaxChars, createR1Encoder, encodeR1, decodeR1,
    P2_PREFIX, PICTURE_SIZES, SNAPSHOT_P2_MAX, PHOTO_FRAME_RECORD_P2_MAX, P2_PALETTE_MAX, P2_LADDER, isPictureSize,
    p2Palette, encodeP2, decodeP2, coarsenCode, reduceCodes, fitP2, pictureFormat, snapshotMax, photoFrameRecordMax,
    decodePicture, encodeSnapshotP2, decodePictureHeader, P1_SIZES, isP1Size,
    F1_PREFIX, P3_PREFIX, P3_ROOM, SNAPSHOT_P3_MAX, PHOTO_FRAME_RECORD_P3_MAX, P3_SIZES, P3_SIGNS, p3Size, encodeFilmRecord, encodeSnapshotP3, frameFormat,
} from "../../src/behavior_pack/scripts/core/codec.js";
import { develop, codeColor, TC_GREY, TC_COUNT } from "../../src/behavior_pack/scripts/core/develop.js";
import { FILM_PREFIX } from "../../src/behavior_pack/scripts/core/photo/film.js";
import { PICTURE_PREFIX, SIZES as TEXT_SIZES, SIGNS as TEXT_SIGNS, packSteps, openPictureSteps } from "../../src/behavior_pack/scripts/core/photo/picture_text.js";
import { readFileSync } from "node:fs";
import { run } from "./photo_golden.mjs";
import { captures } from "./captures.mjs";
import {
    packPixel, hazeWord, depthCode, SKY_WORD, KIND_BLOCK, KIND_ENTITY, FACE_UP, FACE_NS, FACE_EW,
    HEAT_AMBIENT, HEAT_BODY, HEAT_LIGHT, FLAG_FOLIAGE, FLAG_GLASS, FLAG_WATER, FLAG_EMISSIVE,
} from "../../src/behavior_pack/scripts/core/pixel.js";

// ── helpers ─────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Deterministic PRNG (mulberry32). */
function rng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const B64URL = /^[A-Za-z0-9_-]*$/;
const SIZES = FRAME_SIZES.map(({ w, h }) => [w, h]);
/** The sizes v0.1's W1 records and P1 pictures were made in (one property each; v0.2's larger sizes are R1, and P2 —
 *  area P — for pictures). The picture tests keep to these. */
const V01_SIZES = [[80, 60], [96, 43]];
const PROCESSES = Object.keys(PROCESS_RANGES); // color, bw, night, ir, negative
const SNAP_PROCESSES = Object.keys(SNAPSHOT_IDS); // bw, color, night, ir
/** Calls a decoder; it must never throw and must answer {ok:true,…} or {ok:false, reason: non-empty string}. */
function noThrow(fn, label) {
    let r;
    assert.doesNotThrow(() => { r = fn(); }, label);
    assert.ok(r && typeof r === "object" && typeof r.ok === "boolean", `${label}: result shape`);
    if (!r.ok) assert.ok(typeof r.reason === "string" && r.reason.length > 0, `${label}: reason`);
    return r;
}
function failsWith(r, re, label) {
    assert.equal(r.ok, false, `${label}: expected a failure`);
    assert.match(r.reason, re, label);
}

// ── fixtures: headers ───────────────────────────────────────────────────────────────────────────────────────────────
function typicalHeader(w = 80, h = 60) {
    return {
        v: 1, w, h, pal: 1, mode: "night", zoom: 2, vfov: 38.59, tele: 0, dim: "minecraft:overworld", biome: "minecraft:birch_forest",
        tod: 13250, day: 42, moon: 3, wx: "rain", uw: 0, eye: [123.45, 71.62, -845.3], yaw: -123.4, pitch: 12.5,
        by: "Steve", byId: "-4294967295", at: 1234567, tick: 1234567, reach: 96,
        top: [["tile.stone.stone.name", 1200], ["tile.grass.name", 900], ["tile.log.oak.name", 400], ["tile.leaves.oak.name", 380],
            ["tile.water.name", 300], ["tile.dirt.default.name", 120]],
        mobs: [["entity.sheep.name", 3], ["entity.cow.name", 1]], who: [["Alex", 12]], ms: 1432, av: "0.1.0",
    };
}
/** Long names in top/mobs/who (they dominate the size, §6). */
function longHeader(w = 80, h = 60) {
    return {
        ...typicalHeader(w, h), biome: "minecraft:old_growth_spruce_taiga", by: "LongGamertag1234", byId: "-12345678901234567",
        top: [["tile.stained_glass_pane.light_blue.name", 1500], ["tile.double_stone_slab.smooth_stone.name", 800],
            ["tile.mangrove_propagule_hanging.name", 400], ["tile.weathered_cut_copper_stairs.name", 320],
            ["tile.flowering_azalea_leaves.name", 200], ["tile.polished_blackstone_bricks.name", 100]],
        mobs: [["entity.zombie_villager_v2.name", 2], ["entity.wandering_trader.name", 1], ["entity.tropicalfish.name", 5],
            ["entity.skeleton_horse.name", 1]],
        who: [["LongGamertag1234", 40], ["AnotherPlayer99", 12], ["Мария_Иванова", 6]],
    };
}
/** A header whose JSON is exactly `bytes` long (padding the biome name). */
function headerOfBytes(bytes, w = 80, h = 60) {
    const hd = typicalHeader(w, h);
    hd.biome = "";
    const base = utf8Bytes(JSON.stringify(hd));
    hd.biome = "x".repeat(bytes - base);
    assert.equal(utf8Bytes(JSON.stringify(hd)), bytes);
    return hd;
}

// ── fixtures: scenes ────────────────────────────────────────────────────────────────────────────────────────────────
const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const hash2 = (x, y) => (((Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0) % 1009) / 1009;
const SKY = 0, GRASS = 1, WALL = 2, WINDOW = 3, ROOF = 4, MOB = 5, TORCH = 6, WATER = 7;
/** A synthetic landscape: sky gradient, a hill with blocky grass texture, a lake, a house with a lit window, a sheep,
 *  a torch. Per pixel: region, luminance 0–1, face, depth in blocks. */
function landscape(w, h) {
    const n = w * h;
    const region = new Uint8Array(n), lum = new Float64Array(n), face = new Uint8Array(n), depth = new Float64Array(n);
    const horizon = Math.round(h * 0.4);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const i = y * w + x;
            const hill = horizon + Math.round(3 * Math.sin(x / 7));
            let r = SKY, l = 0.72 + 0.23 * (y / hill), f = FACE_UP, d = 96;
            if (y >= hill) {
                r = GRASS; l = 0.42 + 0.1 * hash2(x >> 2, y >> 2); d = 4 + 60 * (h - y) / (h - hill + 1);
                if (x < w * 0.25 && y > h * 0.7) { r = WATER; l = 0.3 + 0.05 * Math.sin(x + y); }
            }
            const hx0 = Math.floor(w * 0.35), hx1 = Math.floor(w * 0.62), hy0 = Math.floor(h * 0.35), hy1 = Math.floor(h * 0.78);
            if (x >= hx0 && x < hx1 && y >= hy0 && y < hy1) {
                r = WALL; f = x < (hx0 + hx1) / 2 ? FACE_NS : FACE_EW; l = f === FACE_NS ? 0.64 : 0.52; d = 12;
                if (x >= hx0 + 4 && x < hx0 + 9 && y >= hy0 + 5 && y < hy0 + 10) { r = WINDOW; l = 0.95; }
            }
            const peak = Math.floor((hx0 + hx1) / 2), roofTop = hy0 - Math.floor((hx1 - hx0) / 2);
            if (y < hy0 && y >= roofTop && Math.abs(x - peak) <= y - roofTop) { r = ROOF; l = 0.35; d = 13; }
            if (x >= Math.floor(w * 0.75) && x < Math.floor(w * 0.85) && y >= Math.floor(h * 0.62) && y < Math.floor(h * 0.72)) {
                r = MOB; l = 0.9; f = FACE_NS; d = 7;
            }
            if (x === Math.floor(w * 0.3) && y >= Math.floor(h * 0.5) && y < Math.floor(h * 0.5) + 3) { r = TORCH; l = 1; d = 9; }
            region[i] = r; lum[i] = l; face[i] = f; depth[i] = d;
        }
    }
    return { region, lum, face, depth };
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const COLOR_ID = [9, 6, 11, 23, 13, 1, 15, 8]; // per region; 4 light levels each → 0–127
const HEAT_LEVEL = [2, 9, 8, 24, 7, 27, 31, 5]; // IR level per region (sky cold, mob and torch hot)
/** The landscape as one process's DISPLAY256 indices (stand-ins for core/develop.js, which owns the real ones). */
function developScene(process, w, h) {
    const { region, lum } = landscape(w, h);
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const i = y * w + x, l = lum[i];
            let v;
            if (process === "color") v = COLOR_ID[region[i]] * 4 + clamp(Math.round(l * 3 + BAYER4[(y & 3) * 4 + (x & 3)] / 16 - 0.47), 0, 3);
            else if (process === "bw") v = 128 + Math.round(l * 31);
            else if (process === "night") v = 160 + clamp(Math.round(31 * Math.min(1, Math.pow(l, 0.45) * 0.9) + Math.floor(hash2(x, y) * 3) - 1), 0, 31);
            else if (process === "ir") v = 192 + HEAT_LEVEL[region[i]];
            else v = 224 + 31 - Math.round(l * 31); // negative
            out[i] = v;
        }
    }
    return out;
}
/** The landscape as raw pixel words (stand-in for the capture). */
function sceneWords(w, h) {
    const { region, lum, face, depth } = landscape(w, h);
    const words = new Uint32Array(w * h);
    for (let i = 0; i < w * h; i++) {
        const r = region[i];
        if (r === SKY) { words[i] = i % 7 === 0 ? hazeWord(depthCode(depth[i] - (i % 5))) : SKY_WORD; continue; }
        const L = clamp(Math.round(lum[i] * 15), 0, 15);
        words[i] = packPixel({
            kind: r === MOB ? KIND_ENTITY : KIND_BLOCK, albedo: COLOR_ID[r] * 2 + (r === GRASS ? 64 : 0), L, S: r === WINDOW ? 0 : L,
            heat: r === MOB ? HEAT_BODY : r === TORCH || r === WINDOW ? HEAT_LIGHT : HEAT_AMBIENT, face: face[i], depth: depthCode(depth[i]),
            flags: (r === GRASS ? FLAG_FOLIAGE : 0) | (r === WINDOW ? FLAG_GLASS : 0) | (r === WATER ? FLAG_WATER : 0) | (r === TORCH ? FLAG_EMISSIVE : 0),
        });
    }
    return words;
}
/** No 3-run anywhere and every pixel differs from the one above: the encoder can only emit literals. */
function worstCase(process, w, h) {
    const [lo] = PROCESS_RANGES[process];
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = lo + ((x + 5 * y) % 32);
    return out;
}
function randomIndices(process, w, h, r) {
    const [lo, hi] = PROCESS_RANGES[process];
    return Uint8Array.from({ length: w * h }, () => lo + Math.floor(r() * (hi - lo + 1)));
}
/** Random runs, copies from the row above and noise mixed. */
function structuredIndices(process, w, h, r) {
    const [lo, hi] = PROCESS_RANGES[process];
    const out = new Uint8Array(w * h);
    for (let i = 0; i < out.length; i++) {
        const p = r();
        if (i > 0 && p < 0.45) out[i] = out[i - 1];
        else if (i >= w && p < 0.75) out[i] = out[i - w];
        else out[i] = lo + Math.floor(r() * (hi - lo + 1));
    }
    return out;
}

test("sizes and limits are the spec's numbers (v0.2: 120×90 and 160×120 frames, records of up to four properties)", () => {
    assert.deepEqual(SIZES, [[80, 60], [96, 43], [120, 90], [160, 120]]);
    assert.ok(isFrameSize(80, 60) && isFrameSize(96, 43) && isFrameSize(120, 90) && isFrameSize(160, 120));
    for (const [w, h] of [[60, 80], [96, 54], [80, 61], [0, 0], ["80", 60], [80.0000001, 60]]) assert.ok(!isFrameSize(w, h), `${w}×${h}`);
    assert.equal(w1Chars(80, 60), 25603);
    assert.equal(w1Chars(96, 43), 22019);
    assert.equal(p1MaxBytes(80, 60), 4838);
    assert.equal(p1MaxChars(80, 60), 6454);
    assert.equal(p1MaxChars(96, 43), 5551);
    assert.deepEqual([HEADER_MAX, STORE_FRAME_MAX, SNAPSHOT_DATA_MAX, PHOTO_FRAME_RECORD_MAX, PROPERTY_MAX], [1024, 27000, 8000, 8000, 32767]);
    assert.ok(STORE_FRAME_MAX < PROPERTY_MAX, "a frame record (or one part of it) fits one dynamic property (F17)");
    assert.deepEqual([STORE_PARTS_MAX, STORE_RECORD_MAX], [4, 108000]);
    assert.deepEqual([r1MaxBytes(80, 60), r1MaxChars(80, 60), r1MaxBytes(160, 120), r1MaxChars(160, 120)], [19352, 25806, 77400, 103203]);
    assert.ok(r1MaxChars(160, 120) + HEADER_MAX + 26 <= STORE_RECORD_MAX, "R1's worst case at 160×120 with a full header fits four parts");
    assert.deepEqual(PROCESS_RANGES, { color: [0, 127], bw: [128, 159], night: [160, 191], ir: [192, 223], negative: [224, 255] });
    assert.deepEqual(SNAPSHOT_IDS, { bw: "filmcam:snapshot_bw", color: "filmcam:snapshot_color", night: "filmcam:snapshot_night", ir: "filmcam:snapshot_ir" });
});

test("utf8Bytes counts UTF-8 bytes (the dynamic-property limit is in bytes, F17)", () => {
    assert.equal(utf8Bytes(""), 0);
    assert.equal(utf8Bytes("abc"), 3);
    assert.equal(utf8Bytes("Снимок"), 12);
    assert.equal(utf8Bytes("∙×…"), 8, "U+2219 3 + U+00D7 2 + U+2026 3");
    assert.equal(utf8Bytes("\u{1F4F7}"), 4);
    assert.equal(utf8Bytes("\ud83d"), 3, "a lone surrogate counts as U+FFFD");
    const r = rng(11);
    for (let k = 0; k < 300; k++) {
        const s = Array.from({ length: Math.floor(r() * 40) }, () => String.fromCodePoint([0x41, 0xe9, 0x416, 0x2219, 0x1f600][Math.floor(r() * 5)])).join("");
        assert.equal(utf8Bytes(s), Buffer.byteLength(s, "utf8"));
    }
});

test("base64url: RFC 4648 vectors, the url alphabet, no padding, agreement with Node's encoder", () => {
    const vec = { "": "", f: "Zg", fo: "Zm8", foo: "Zm9v", foob: "Zm9vYg", fooba: "Zm9vYmE", foobar: "Zm9vYmFy" };
    for (const [plain, enc] of Object.entries(vec)) {
        const bytes = new TextEncoder().encode(plain);
        assert.equal(base64urlEncode(bytes), enc);
        assert.deepEqual(base64urlDecode(enc), bytes);
    }
    assert.equal(base64urlEncode([0xfb, 0xff]), "-_8", "62 and 63 are '-' and '_'");
    const r = rng(5);
    for (let n = 0; n < 400; n++) {
        const bytes = Uint8Array.from({ length: n }, () => Math.floor(r() * 256));
        const s = base64urlEncode(bytes);
        assert.equal(s, Buffer.from(bytes).toString("base64url"));
        assert.equal(s.length, base64urlChars(n));
        assert.deepEqual(base64urlDecode(s), bytes);
    }
    const big = Uint8Array.from({ length: 50000 }, (_, i) => (i * 31) & 255);
    assert.deepEqual(base64urlDecode(base64urlEncode(big)), big, "longer than one 4096-char chunk");
});

test("base64url decoder is strict: bad length, padding, foreign characters, non-zero trailing bits, non-strings", () => {
    for (const bad of ["A", "Zm9vY", "Zg==", "Zm8=", "Zm9v+", "Zm9/", "Zm 9v", "Zm9\n", "Zmé9", "Zm\u00009", "Zh", "Zm9", "Zm-"]) {
        assert.equal(base64urlDecode(bad), null, JSON.stringify(bad));
    }
    // "Zh" and "Zm9" carry set bits past the last byte; "Zm8" is the canonical form of "fo"
    assert.deepEqual(base64urlDecode("Zm8"), new TextEncoder().encode("fo"));
    for (const bad of [undefined, null, 12, {}, ["Zm9v"]]) assert.equal(base64urlDecode(bad), null);
});

test("W1: exactly 25,603 chars (80×60) / 22,019 (96×43) for random, constant and synthetic scenes; exact round trips", () => {
    const r = rng(1);
    for (const [w, h] of SIZES) {
        const n = w * h;
        const scenes = {
            random: Uint32Array.from({ length: n }, () => Math.floor(r() * 2 ** 32)),
            zeros: new Uint32Array(n),
            ones: new Uint32Array(n).fill(0xffffffff),
            haze: new Uint32Array(n).fill(hazeWord(30)),
            landscape: sceneWords(w, h),
            plainArray: Array.from(sceneWords(w, h)),
        };
        for (const [name, words] of Object.entries(scenes)) {
            const p = encodeW1(words, w, h);
            assert.equal(p.length, w1Chars(w, h), `${name} ${w}×${h}`);
            assert.ok(p.startsWith(W1_PREFIX) && B64URL.test(p.slice(3)), name);
            const d = decodeW1(p, w, h);
            assert.equal(d.ok, true, name);
            assert.deepEqual(d.words, Uint32Array.from(words), name);
        }
    }
});

test("W1 words are big-endian (checked against Node's Buffer)", () => {
    const words = sceneWords(80, 60);
    words[0] = 0x01020304;
    words[1] = 0xfffefdfc;
    const buf = Buffer.alloc(words.length * 4);
    words.forEach((x, i) => buf.writeUInt32BE(x, i * 4));
    const p = encodeW1(words, 80, 60);
    assert.equal(p, W1_PREFIX + buf.toString("base64url"));
    assert.ok(p.startsWith("W1:AQIDBP_-_fw"));
});

test("W1 encoder asserts: size, word count, uint32 words", () => {
    const words = new Uint32Array(4800);
    assert.throws(() => encodeW1(words, 60, 80), RangeError);
    assert.throws(() => encodeW1(words.subarray(1), 80, 60), RangeError);
    assert.throws(() => encodeW1(new Uint32Array(4128), 80, 60), RangeError);
    for (const bad of [-1, 2 ** 32, 1.5, NaN, "1"]) {
        const a = Array.from(words);
        a[17] = bad;
        assert.throws(() => encodeW1(a, 80, 60), RangeError, String(bad));
    }
});

test("W1 decoder fuzz: prefix, an R1 payload, size, length, alphabet, non-strings → a reason, never a throw", () => {
    const good = encodeW1(sceneWords(80, 60), 80, 60);
    failsWith(noThrow(() => decodeW1("R1:" + good.slice(3), 80, 60), "R1"), /an R1 payload \(decodeR1 reads it\)/, "R1 goes to decodeR1");
    for (const pre of ["W2:", "w1:", "P1:", "W1", ":W1", "\u0000\u0000\u0000"]) {
        failsWith(noThrow(() => decodeW1(pre + good.slice(3), 80, 60), pre), /unknown format/, pre);
    }
    failsWith(noThrow(() => decodeW1("", 80, 60), "empty"), /unknown format/, "empty");
    for (const [w, h] of [[96, 43], [60, 80], [80, 60.5], ["80", "60"], [undefined, undefined]]) {
        const r = noThrow(() => decodeW1(good, w, h), `${w}×${h}`);
        assert.equal(r.ok, false);
    }
    failsWith(decodeW1(good, 96, 43), /length 25603, expected 22019/, "a 80×60 payload read as 96×43");
    failsWith(decodeW1(good, 60, 80), /unsupported size/, "60×80");
    for (const cut of [1, 2, 3, 4, 100]) failsWith(decodeW1(good.slice(0, -cut), 80, 60), /length/, `-${cut}`);
    for (const add of ["A", "AA", "AAAA"]) failsWith(decodeW1(good + add, 80, 60), /length/, `+${add}`);
    const r = rng(9);
    for (let k = 0; k < 300; k++) {
        const pos = 3 + Math.floor(r() * (good.length - 3));
        const ch = ["+", "/", "=", " ", "é", "\u0000", ".", "\n"][k % 8];
        failsWith(noThrow(() => decodeW1(good.slice(0, pos) + ch + good.slice(pos + 1), 80, 60), "bad char"), /base64url/, "bad char");
    }
    for (const bad of [undefined, null, 0, {}, [], new Uint8Array(4)]) failsWith(noThrow(() => decodeW1(bad, 80, 60), "type"), /no payload/, String(bad));
    // any in-alphabet substitution is still a valid frame (every word is a valid uint32): a decode, not a throw
    for (let k = 0; k < 200; k++) {
        const pos = 3 + Math.floor(r() * (good.length - 4)); // not the last char (its trailing bits are fixed)
        const ch = "AQgw-_9z"[k % 8];
        const d = noThrow(() => decodeW1(good.slice(0, pos) + ch + good.slice(pos + 1), 80, 60), "flip");
        assert.equal(d.ok, true);
        assert.equal(d.words.length, 4800);
    }
});

test("frame header: typical ≈ 580 B and long ≈ 890 B fit; exactly 1,024 B is the limit; v1 and w×h only", () => {
    const typ = encodeHeader(typicalHeader());
    const long = encodeHeader(longHeader());
    const tb = utf8Bytes(typ), lb = utf8Bytes(long);
    assert.ok(tb >= 450 && tb <= 700, `typical header ${tb} B`);
    assert.ok(lb > 800 && lb <= HEADER_MAX, `long header ${lb} B`);
    assert.equal(utf8Bytes(encodeHeader(headerOfBytes(1024))), 1024);
    assert.throws(() => encodeHeader(headerOfBytes(1025)), /1025 bytes, more than 1024/);
    const cyr = typicalHeader();
    cyr.by = "Ж".repeat(240); // 480 bytes, 240 chars: bytes count, not chars
    assert.ok(JSON.stringify(cyr).length <= 1024 && utf8Bytes(JSON.stringify(cyr)) > 1024);
    assert.throws(() => encodeHeader(cyr), RangeError);
    assert.throws(() => encodeHeader({ ...typicalHeader(), v: 2 }), /version/);
    assert.throws(() => encodeHeader({ ...typicalHeader(), w: 96 }), /unsupported size/);
    assert.throws(() => encodeHeader(null), /not an object/);
    for (const hd of [typicalHeader(), longHeader(), typicalHeader(96, 43), headerOfBytes(1024)]) {
        const d = decodeHeader(encodeHeader(hd));
        assert.equal(d.ok, true);
        assert.deepEqual(d.header, hd);
        assert.deepEqual(decodeHeader(hd).header, hd, "an already parsed header");
    }
});

test("frame header decoder: version, size, shape, oversize, bad JSON → a reason, never a throw", () => {
    const cases = [
        [JSON.stringify({ ...typicalHeader(), v: 2 }), /version 2/],
        [JSON.stringify({ ...typicalHeader(), v: "1" }), /version/],
        [JSON.stringify({ ...typicalHeader(), w: 96, h: 54 }), /unsupported size/],
        [JSON.stringify({ ...typicalHeader(), h: undefined }), /unsupported size/],
        [JSON.stringify(headerOfBytes(1025)), /more than 1024/],
        ["[1,2,3]", /not an object/],
        ["null", /not an object/],
        ["42", /not an object/],
        ["{", /internal error/],
        ["", /internal error/],
        [{ ...typicalHeader(), v: 0 }, /version/],
        [[typicalHeader()], /not an object/],
        [undefined, /not an object/],
    ];
    for (const [x, re] of cases) failsWith(noThrow(() => decodeHeader(x), String(x).slice(0, 30)), re, String(x).slice(0, 30));
});

test("fitHeader trims who/mobs/top from the longest list until the JSON fits; a fitting header is unchanged", () => {
    const fits = longHeader();
    assert.deepEqual(fitHeader(fits), fits);
    const big = { ...typicalHeader(),
        top: Array.from({ length: 6 }, (_, i) => [`tile.some_really_long_block_name_${i}.name`, 100 - i]),
        mobs: Array.from({ length: 12 }, (_, i) => [`entity.some_long_mob_${i}.name`, i + 1]),
        who: Array.from({ length: 10 }, (_, i) => [`PlayerWithName${i}`, 4 + i]) };
    assert.ok(utf8Bytes(JSON.stringify(big)) > HEADER_MAX);
    const fitted = fitHeader(big);
    assert.ok(utf8Bytes(encodeHeader(fitted)) <= HEADER_MAX);
    assert.deepEqual(fitted.mobs, big.mobs.slice(0, fitted.mobs.length), "only the tail goes");
    assert.deepEqual(fitted.who, big.who.slice(0, fitted.who.length));
    assert.deepEqual(fitted.top, big.top.slice(0, fitted.top.length));
    assert.ok(fitted.mobs.length < 12 || fitted.who.length < 10);
    for (const k of Object.keys(typicalHeader()).filter((k) => !["top", "mobs", "who"].includes(k))) assert.deepEqual(fitted[k], big[k], k);
    assert.equal(big.mobs.length, 12, "the input is not mutated");
    // no more than needed: every entry here is < 60 bytes, so the result is within one entry of the limit
    assert.ok(utf8Bytes(JSON.stringify(fitted)) > HEADER_MAX - 60, `trimmed to ${utf8Bytes(JSON.stringify(fitted))} B`);
    // non-list fields alone too long: still too long, encodeHeader refuses
    const hopeless = { ...typicalHeader(), biome: "x".repeat(2000) };
    const f2 = fitHeader(hopeless);
    assert.deepEqual([f2.top, f2.mobs, f2.who], [[], [], []]);
    assert.throws(() => encodeHeader(f2), RangeError);
});

test("v0.1 store frame record (W1): ≤ 27,000 bytes even with a 1,024-byte header; exact round trip; both v0.1 sizes; still read", () => {
    for (const [w, h] of V01_SIZES) {
        const header = headerOfBytes(1024, w, h);
        const words = sceneWords(w, h);
        const rec = encodeStoreFrameW1(header, words);
        const bytes = utf8Bytes(rec);
        assert.equal(bytes, 11 + 1024 + 7 + w1Chars(w, h) + 2, "{\"v\":1,\"h\":…,\"px\":\"…\"}");
        assert.ok(bytes <= STORE_FRAME_MAX, `${w}×${h}: ${bytes} B`);
        const d = decodeStoreFrame(rec);
        assert.equal(d.ok, true);
        assert.deepEqual(d.header, header);
        assert.deepEqual(d.words, words);
    }
    assert.equal(utf8Bytes(encodeStoreFrameW1(headerOfBytes(1024), sceneWords(80, 60))), 26647);
    assert.throws(() => encodeStoreFrameW1(headerOfBytes(1025), sceneWords(80, 60)), RangeError);
    assert.throws(() => encodeStoreFrameW1(typicalHeader(96, 43), sceneWords(80, 60)), RangeError, "words don't match the header's size");
    assert.throws(() => encodeStoreFrameW1(typicalHeader(120, 90), sceneWords(120, 90)), RangeError, "W1 at 120×90 needs more than one property");
    for (const bad of [headerOfBytes(1025), typicalHeader(96, 43)]) assert.throws(() => encodeStoreFrame(bad, sceneWords(80, 60)), RangeError);
});

test("store frame decoder: record version, header, payload mismatches, a W1 payload read as R1, junk → a reason, never a throw", () => {
    const good = encodeStoreFrameW1(typicalHeader(), sceneWords(80, 60));
    const obj = JSON.parse(good);
    const cases = [
        [JSON.stringify({ ...obj, v: 2 }), /frame: version 2/],
        [JSON.stringify({ ...obj, h: { ...obj.h, v: 2 } }), /header: version 2/],
        [JSON.stringify({ ...obj, h: { ...obj.h, w: 96, h: 43 } }), /W1: length 25603, expected 22019/],
        [JSON.stringify({ ...obj, px: "R1:" + obj.px.slice(3) }), /^R1: /],
        [JSON.stringify({ ...obj, px: obj.px.slice(0, -1) }), /W1: length/],
        [JSON.stringify({ v: 1, h: obj.h }), /no payload/],
        [JSON.stringify({ v: 1, px: obj.px }), /header: not an object/],
        [good.slice(0, -2), /internal error/],
        ["[]", /not an object/],
        [undefined, /no record/],
        [17, /no record/],
    ];
    for (const [x, re] of cases) failsWith(noThrow(() => decodeStoreFrame(x), String(x).slice(0, 40)), re, String(x).slice(0, 40));
    const r = rng(21);
    for (let k = 0; k < 300; k++) {
        const pos = Math.floor(r() * good.length);
        const mutated = k % 3 === 0 ? good.slice(0, pos) : good.slice(0, pos) + String.fromCharCode(32 + Math.floor(r() * 95)) + good.slice(pos + 1);
        noThrow(() => decodeStoreFrame(mutated), "mutated record");
    }
});

test("P1 token format, frozen: hand-computed streams (literal, copy from the row above, repeat; tokens span rows)", () => {
    // w = 4: [1 2 3 4 | 1 2 3 4 | 5 5 5 5 | 5 5 5 6]
    const img = [1, 2, 3, 4, 1, 2, 3, 4, 5, 5, 5, 5, 5, 5, 5, 6];
    const tokens = [0x03, 1, 2, 3, 4, 0xc1, 0x84, 5, 0x00, 6]; // lit 4, copy 4, repeat 7 (across the row end), lit 1
    assert.deepEqual(Array.from(encodeP1Tokens(img, 4)), tokens);
    assert.deepEqual(decodeP1Tokens(tokens, 4, 16), { ok: true, bytes: Uint8Array.from(img) });
    // token boundaries: literal 1…128, repeat 3…66 (0x80…0xBF), copy 3…66 (0xC0…0xFF)
    assert.deepEqual(Array.from(encodeP1Tokens([7, 7], 100)), [0x01, 7, 7], "a pair stays literal");
    assert.deepEqual(Array.from(encodeP1Tokens([7, 7, 7], 100)), [0x80, 7], "3 repeats = 0x80");
    assert.deepEqual(Array.from(encodeP1Tokens(new Array(66).fill(9), 100)), [0xbf, 9], "66 repeats = 0xBF");
    assert.deepEqual(Array.from(encodeP1Tokens(new Array(70).fill(0), 100)), [0xbf, 0, 0x81, 0], "70 = 66 + 4");
    assert.deepEqual(Array.from(encodeP1Tokens(new Array(68).fill(0), 100)), [0xbf, 0, 0x01, 0, 0], "66 + a literal pair");
    const lit130 = Array.from({ length: 130 }, (_, i) => i % 2);
    assert.deepEqual(Array.from(encodeP1Tokens(lit130, 200)), [0x7f, ...lit130.slice(0, 128), 0x01, 0, 1], "literals split at 128");
    const row = Array.from({ length: 70 }, (_, i) => (i * 3) % 7);
    const two = [...row, ...row];
    const t2 = Array.from(encodeP1Tokens(two, 70));
    assert.deepEqual(t2.slice(-2), [0xff, 0xc1], "row 1 = copy 66 (0xFF) + copy 4 (0xC1)");
    assert.equal(t2[0], 0x45, "row 0 = one literal of 70");
    // a tie between a repeat and a copy takes the copy (1 byte instead of 2)
    // w = 4: [5 5 5 1 | 5 5 5 2] → at pixel 4 a repeat of 3 and a copy of 3 tie
    assert.deepEqual(Array.from(encodeP1Tokens([5, 5, 5, 1, 5, 5, 5, 2], 4)), [0x80, 5, 0x00, 1, 0xc0, 0x00, 2]);
    // a copy may start anywhere from row 1 on and run across a row end
    assert.deepEqual(decodeP1Tokens([0x04, 1, 2, 3, 4, 9, 0xc0, 0x00, 8], 5, 9).bytes, Uint8Array.from([1, 2, 3, 4, 9, 1, 2, 3, 8]));
    assert.deepEqual(decodeP1Tokens([0x05, 1, 2, 3, 4, 9, 0, 0xc0], 5, 9).bytes, Uint8Array.from([1, 2, 3, 4, 9, 0, 2, 3, 4]));
});

test("P1 round trips on every process's golden scene; sizes recorded and within the worst case", (t) => {
    const GOLDEN_CHARS = {};
    // Recorded 2026-12-12 from the synthetic landscape below (stand-ins for core/develop.js). The codec is frozen:
    // a change here means the encoder's output changed — every shipped snapshot must still decode.
    const PINNED = {
        "80x60": { color: 5181, bw: 1043, night: 5961, ir: 209, negative: 1043 },
        "96x43": { color: 4210, bw: 1041, night: 5115, ir: 215, negative: 1041 },
    };
    for (const [w, h] of V01_SIZES) {
        const key = `${w}x${h}`;
        GOLDEN_CHARS[key] = {};
        for (const p of PROCESSES) {
            const img = developScene(p, w, h);
            const s = encodeP1(img, w, h, p);
            assert.ok(s.startsWith(P1_PREFIX) && B64URL.test(s.slice(3)));
            assert.ok(s.length <= p1MaxChars(w, h), `${key} ${p}: ${s.length}`);
            const d = decodeP1(s, w, h, p);
            assert.equal(d.ok, true, `${key} ${p}`);
            assert.deepEqual(d.indices, img, `${key} ${p}`);
            GOLDEN_CHARS[key][p] = s.length;
        }
    }
    t.diagnostic(`P1 golden sizes (chars): ${JSON.stringify(GOLDEN_CHARS)}`);
    assert.deepEqual(GOLDEN_CHARS, PINNED);
});

test("P1 worst case: all literals = 4,838 bytes → exactly 6,454 chars for 80×60 (5,551 for 96×43); never more", () => {
    for (const [w, h] of V01_SIZES) {
        for (const p of PROCESSES) {
            const img = worstCase(p, w, h);
            const s = encodeP1(img, w, h, p);
            assert.equal(s.length, p1MaxChars(w, h), `${w}×${h} ${p}`);
            assert.equal(base64urlDecode(s.slice(3)).length, p1MaxBytes(w, h));
            assert.deepEqual(decodeP1(s, w, h, p).indices, img);
        }
    }
    const r = rng(77);
    for (let k = 0; k < 60; k++) {
        const [w, h] = V01_SIZES[k & 1];
        const p = PROCESSES[k % PROCESSES.length];
        for (const img of [randomIndices(p, w, h, r), structuredIndices(p, w, h, r)]) {
            const s = encodeP1(img, w, h, p);
            assert.ok(s.length <= p1MaxChars(w, h), `${w}×${h} ${p}: ${s.length}`);
            const d = decodeP1(s, w, h, p);
            assert.equal(d.ok, true);
            assert.deepEqual(d.indices, img);
        }
    }
    // full byte range without a process (encoder and decoder default to 0–255)
    const any = Uint8Array.from({ length: 4800 }, () => Math.floor(r() * 256));
    assert.deepEqual(decodeP1(encodeP1(any, 80, 60), 80, 60).indices, any);
});

test("P1 constant pictures compress to a few hundred bytes at most", () => {
    for (const p of PROCESSES) {
        const [lo, hi] = PROCESS_RANGES[p];
        for (const v of [lo, hi]) {
            const img = new Uint8Array(4800).fill(v);
            const s = encodeP1(img, 80, 60, p);
            assert.ok(s.length < 200, `${p} ${v}: ${s.length}`);
            assert.deepEqual(decodeP1(s, 80, 60, p).indices, img);
        }
    }
});

test("P1 encoder asserts: size, count, integer indices inside the process's range, unknown process", () => {
    const img = developScene("bw", 80, 60);
    assert.throws(() => encodeP1(img, 60, 80, "bw"), RangeError);
    assert.throws(() => encodeP1(img.subarray(1), 80, 60, "bw"), RangeError);
    assert.throws(() => encodeP1(img, 80, 60, "color"), /outside 0–127/);
    assert.throws(() => encodeP1(img, 80, 60, "sepia"), /unknown process/);
    assert.throws(() => encodeP1(img, 80, 60, "toString"), /unknown process/);
    const a = Array.from(img);
    for (const bad of [127, 160, 1.5, -1, 256, NaN]) {
        a[100] = bad;
        assert.throws(() => encodeP1(a, 80, 60, "bw"), RangeError, String(bad));
    }
    a[100] = 128;
    assert.doesNotThrow(() => encodeP1(a, 80, 60, "bw"));
    a[100] = 159;
    assert.doesNotThrow(() => encodeP1(a, 80, 60, "bw"));
});

test("P1 decoder: copy on row 0, truncated tokens, pixel count, process range, prefix, size → a reason", () => {
    const enc = (tokens) => P1_PREFIX + base64urlEncode(tokens);
    const lits = (n, v) => { // literal tokens covering n pixels of value v
        const out = [];
        for (let left = n; left > 0; left -= 128) out.push(Math.min(128, left) - 1, ...new Array(Math.min(128, left)).fill(v));
        return out;
    };
    const fill = (n, v) => { // repeat tokens covering n ≥ 3 pixels
        const out = [];
        let left = n;
        while (left > 0) {
            const c = Math.min(66, left);
            if (c >= 3) out.push(0x7d + c, v); else out.push(c - 1, ...new Array(c).fill(v));
            left -= c;
        }
        return out;
    };
    // well-formed baselines
    assert.equal(decodeP1(enc(fill(4800, 130)), 80, 60, "bw").ok, true);
    assert.equal(decodeP1(enc([...lits(80, 130), 0xc0, ...fill(4717, 131)]), 80, 60, "bw").ok, true, "a copy at pixel 80 (row 1) is fine");
    // a copy on row 0: at pixel 0, mid-row, and at the last pixel of row 0
    failsWith(decodeP1(enc([0xc0, ...fill(4797, 130)]), 80, 60, "bw"), /copy on row 0 at pixel 0/, "copy at 0");
    failsWith(decodeP1(enc([...lits(40, 130), 0xc0, ...fill(4757, 130)]), 80, 60, "bw"), /copy on row 0 at pixel 40/, "copy at 40");
    failsWith(decodeP1(enc([...lits(79, 130), 0xc0, ...fill(4718, 130)]), 80, 60, "bw"), /copy on row 0 at pixel 79/, "copy at 79");
    // stream structure
    failsWith(decodeP1(enc([...fill(4796, 130), 0x04, 130, 130]), 80, 60, "bw"), /ends inside a literal/, "truncated literal");
    failsWith(decodeP1(enc([...fill(4797, 130), 0x80]), 80, 60, "bw"), /ends inside a repeat/, "truncated repeat");
    failsWith(decodeP1(enc(fill(4799, 130)), 80, 60, "bw"), /4799 pixels, expected 4800/, "one pixel short");
    failsWith(decodeP1(enc([...fill(4800, 130), 0x00, 130]), 80, 60, "bw"), /more than 4800/, "one pixel too many");
    failsWith(decodeP1(enc([...fill(4798, 130), 0x80, 130]), 80, 60, "bw"), /more than 4800/, "a repeat past the end");
    failsWith(decodeP1(enc([...fill(4798, 130), 0xc0]), 80, 60, "bw"), /more than 4800/, "a copy past the end");
    failsWith(decodeP1(P1_PREFIX, 80, 60, "bw"), /0 pixels/, "empty stream");
    failsWith(decodeP1(enc(fill(4800, 130)), 96, 43, "bw"), /more than 4128/, "an 80×60 picture read as 96×43");
    // the process's DISPLAY256 range, in a literal and in a repeat (copies only repeat checked values)
    failsWith(decodeP1(enc([...lits(1, 127), ...fill(4799, 130)]), 80, 60, "bw"), /index 127 at pixel 0 is outside 128–159/, "literal below");
    failsWith(decodeP1(enc([...fill(4000, 130), ...fill(800, 160)]), 80, 60, "bw"), /index 160 at pixel 4000 is outside 128–159/, "repeat above");
    assert.equal(decodeP1(enc([...lits(1, 128), ...fill(4798, 159), 0x00, 159]), 80, 60, "bw").ok, true, "128 and 159 are inside");
    for (const p of PROCESSES) {
        const [lo, hi] = PROCESS_RANGES[p];
        assert.equal(decodeP1(enc(fill(4800, lo)), 80, 60, p).ok, true);
        assert.equal(decodeP1(enc(fill(4800, hi)), 80, 60, p).ok, true);
        if (lo > 0) failsWith(decodeP1(enc(fill(4800, lo - 1)), 80, 60, p), /outside/, `${p} lo−1`);
        if (hi < 255) failsWith(decodeP1(enc(fill(4800, hi + 1)), 80, 60, p), /outside/, `${p} hi+1`);
    }
    // a colour picture claimed as Black & White is damaged
    failsWith(decodeP1(encodeP1(developScene("color", 80, 60), 80, 60, "color"), 80, 60, "bw"), /outside 128–159/, "colour as B/W");
    // envelope
    const good = encodeP1(developScene("night", 80, 60), 80, 60, "night");
    failsWith(decodeP1("R1:" + good.slice(3), 80, 60, "night"), /R1.*reserved/, "R1");
    failsWith(decodeP1("W1:" + good.slice(3), 80, 60, "night"), /unknown format "W1:"/, "W1 as P1");
    failsWith(decodeP1("p1:" + good.slice(3), 80, 60, "night"), /unknown format/, "lower case");
    failsWith(decodeP1(good, 80, 60, "sepia"), /unknown process/, "sepia");
    for (const proto of ["__proto__", "constructor", "hasOwnProperty", ""]) failsWith(decodeP1(good, 80, 60, proto), /unknown process/, proto);
    failsWith(decodeP1(good, 96, 54, "night"), /unsupported size/, "96×54");
    let ragged = good;
    while ((ragged.length - P1_PREFIX.length) % 4 !== 1) ragged += "A";
    failsWith(decodeP1(ragged, 80, 60, "night"), /base64url/, "length ≡ 1 mod 4");
    failsWith(decodeP1(good.slice(0, 50) + "=" + good.slice(51), 80, 60, "night"), /base64url/, "padding char");
    for (const bad of [undefined, null, 5, {}, []]) failsWith(decodeP1(bad, 80, 60, "night"), /no payload/, String(bad));
});

test("P1 decoder fuzz: mutated and random payloads never throw; every success is a full, in-range picture", () => {
    const r = rng(1234);
    let oks = 0, fails = 0;
    const check = (s, w, h, p) => {
        const d = noThrow(() => decodeP1(s, w, h, p), "fuzz");
        if (d.ok) {
            oks++;
            const [lo, hi] = PROCESS_RANGES[p];
            assert.equal(d.indices.length, w * h);
            assert.ok(d.indices.every((v) => v >= lo && v <= hi));
        } else fails++;
    };
    for (let k = 0; k < 400; k++) {
        const [w, h] = V01_SIZES[k & 1];
        const p = PROCESSES[k % PROCESSES.length];
        const good = encodeP1(k % 3 ? developScene(p, w, h) : structuredIndices(p, w, h, r), w, h, p);
        const pos = 3 + Math.floor(r() * (good.length - 3));
        const ch = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"[Math.floor(r() * 64)];
        const kind = k % 5;
        const s = kind === 0 ? good.slice(0, pos) + ch + good.slice(pos + 1) // flip
            : kind === 1 ? good.slice(0, pos) + good.slice(pos + 1) // delete
                : kind === 2 ? good.slice(0, pos) + ch + good.slice(pos) // insert
                    : kind === 3 ? good.slice(0, pos) // truncate
                        : good.slice(0, pos) + ch.repeat(4) + good.slice(pos + 4); // a burst
        check(s, w, h, p);
        // random token bytes, also from a process other than the picture's
        const tokens = Uint8Array.from({ length: Math.floor(r() * 600) }, () => Math.floor(r() * 256));
        check(P1_PREFIX + base64urlEncode(tokens), w, h, PROCESSES[(k + 1) % PROCESSES.length]);
        // random text
        check(P1_PREFIX + Array.from({ length: Math.floor(r() * 80) }, () => String.fromCharCode(32 + Math.floor(r() * 95))).join(""), w, h, p);
    }
    assert.ok(fails > 0 && fails + oks === 1200);
});

/** A snapshot's snap object (§1) around a header. */
function snapOf(p, header, dev = { by: "Steve", byId: "-4294967295", day: 42 }) {
    return { v: 1, p, roll: "k3x9q2zp", fr: 7, dev, h: header };
}
const LONG_DEV = { by: "LongGamertag1234", byId: "-12345678901234567", day: 1234567 };

test("snapshot data: snap + pic ≤ 8,000 bytes even with a 1,024-byte header and an all-literal picture; round trip", () => {
    for (const [w, h] of V01_SIZES) {
        for (const p of SNAP_PROCESSES) {
            const snap = snapOf(p, headerOfBytes(1024, w, h), LONG_DEV);
            const img = worstCase(p, w, h);
            const data = encodeSnapshot(snap, img);
            const bytes = utf8Bytes(data.snap) + data.pic.length;
            assert.ok(bytes <= SNAPSHOT_DATA_MAX, `${w}×${h} ${p}: ${bytes} B`);
            assert.ok(utf8Bytes(data.snap) <= 1230, `snap ${utf8Bytes(data.snap)} B (§1: ≤ 1.2 KB)`);
            const d = decodeSnapshot(data.snap, data.pic);
            assert.equal(d.ok, true);
            assert.deepEqual(d.snap, snap);
            assert.deepEqual(d.indices, img);
            const typical = encodeSnapshot(snapOf(p, typicalHeader(w, h)), developScene(p, w, h));
            assert.deepEqual(decodeSnapshot(typical.snap, typical.pic).indices, developScene(p, w, h));
        }
    }
    // the worst case leaves room: 80×60, 1,024-byte header, long names
    const worst = encodeSnapshot(snapOf("color", headerOfBytes(1024), LONG_DEV), worstCase("color", 80, 60));
    assert.ok(utf8Bytes(worst.snap) + worst.pic.length < 7700);
});

test("snapshot encoder asserts: process, header, picture range, the 8,000-byte total", () => {
    const hd = typicalHeader();
    const img = developScene("night", 80, 60);
    assert.throws(() => encodeSnapshot(snapOf("negative", hd), developScene("negative", 80, 60)), /unknown process/, "negative is not a snapshot");
    assert.throws(() => encodeSnapshot(snapOf("sepia", hd), img), /unknown process/);
    assert.throws(() => encodeSnapshot({ ...snapOf("night", hd), v: 2 }, img), /version/);
    assert.throws(() => encodeSnapshot(snapOf("night", { ...hd, v: 2 }), img), /header: version/);
    assert.throws(() => encodeSnapshot(snapOf("night", headerOfBytes(1025)), img), /more than 1024/);
    assert.throws(() => encodeSnapshot(snapOf("bw", hd), img), /outside 128–159/, "a night picture as B/W");
    assert.throws(() => encodeSnapshot(snapOf("night", typicalHeader(96, 43)), img), RangeError, "picture size ≠ header size");
    const fat = snapOf("night", headerOfBytes(1024), { ...LONG_DEV, by: "x".repeat(600) });
    assert.throws(() => encodeSnapshot(fat, worstCase("night", 80, 60)), /more than 8000/);
    assert.doesNotThrow(() => encodeSnapshot(fat, developScene("night", 80, 60)), "the same snap fits with a compressible picture");
});

test("snapshot decoder: missing or junk data, versions, process, header, damaged or mismatched picture → a reason", () => {
    const hd = typicalHeader();
    const good = encodeSnapshot(snapOf("ir", hd), developScene("ir", 80, 60));
    const snapObj = JSON.parse(good.snap);
    const cases = [
        [[undefined, good.pic], /no data/],
        [[42, good.pic], /no data/],
        [["{oops", good.pic], /internal error/],
        [["[]", good.pic], /not an object/],
        [[JSON.stringify({ ...snapObj, v: 2 }), good.pic], /snapshot: version 2/],
        [[JSON.stringify({ ...snapObj, p: "negative" }), good.pic], /unknown process/],
        [[JSON.stringify({ ...snapObj, p: "__proto__" }), good.pic], /unknown process/],
        [[JSON.stringify({ ...snapObj, h: { ...hd, v: 2 } }), good.pic], /header: version 2/],
        [[JSON.stringify({ ...snapObj, h: { ...hd, w: 96, h: 43 } }), good.pic], /more than 4128|pixels/],
        [[JSON.stringify({ ...snapObj, p: "color" }), good.pic], /outside 0–127/],
        [[good.snap, undefined], /no payload/],
        [[good.snap, "R1:" + good.pic.slice(3)], /R1.*reserved/],
        [[good.snap, good.pic.slice(0, -3)], /pixels|ends inside|base64url/],
        [[good.snap, P1_PREFIX + base64urlEncode([0xc0])], /copy on row 0/],
    ];
    for (const [[s, p], re] of cases) failsWith(noThrow(() => decodeSnapshot(s, p), String(s).slice(0, 30)), re, `${String(s).slice(0, 30)} / ${String(p).slice(0, 10)}`);
});

test("Photo Frame record: ≤ 8,000 bytes with the worst-case snapshot and long names; round trip; validation", () => {
    for (const p of SNAP_PROCESSES) {
        const snap = snapOf(p, headerOfBytes(1024), LONG_DEV);
        const { pic } = encodeSnapshot(snap, worstCase(p, 80, 60));
        const rec = { id: SNAPSHOT_IDS[p], snap, pic, name: "Мой лучший снимок заката над морем", by: "LongGamertag1234", byId: "-12345678901234567" };
        const json = encodePhotoFrameRecord(rec);
        const bytes = utf8Bytes(json);
        assert.ok(bytes <= PHOTO_FRAME_RECORD_MAX, `${p}: ${bytes} B`);
        const d = decodePhotoFrameRecord(json);
        assert.equal(d.ok, true);
        assert.deepEqual(d.record, { v: 1, ...rec });
        assert.deepEqual(d.indices, worstCase(p, 80, 60));
    }
    const snap = snapOf("bw", typicalHeader());
    const { pic } = encodeSnapshot(snap, developScene("bw", 80, 60));
    const base = { id: SNAPSHOT_IDS.bw, snap, pic, by: "Alex", byId: "-1" };
    assert.ok(!("name" in JSON.parse(encodePhotoFrameRecord(base))), "no nameTag → no name key");
    assert.throws(() => encodePhotoFrameRecord({ ...base, id: SNAPSHOT_IDS.color }), /doesn't match/);
    assert.throws(() => encodePhotoFrameRecord({ ...base, pic: "W1:" + pic.slice(3) }), /not a P1/);
    assert.throws(() => encodePhotoFrameRecord({ ...base, snap: { ...snap, v: 0 } }), /version/);
    // a good 'P1:' prefix over a damaged picture is refused too: the encoder never writes a record its decoder rejects
    const colorPic = encodeSnapshot(snapOf("color", typicalHeader()), developScene("color", 80, 60)).pic;
    const damaged = [
        ["P1:AAAA", /outside 128–159|ends inside/],
        [pic.slice(0, -3), /pixels|ends inside|base64url/],
        [pic + "A", /base64url|pixels/],
        [P1_PREFIX + base64urlEncode([0xc0]), /copy on row 0/],
        [P1_PREFIX + "!!!!", /not base64url/],
        [colorPic, /outside 128–159/], // a colour picture under a B/W snap
        [encodeSnapshot(snapOf("bw", typicalHeader(96, 43)), developScene("bw", 96, 43)).pic, /pixels/], // the wrong size
    ];
    for (const [bad, re] of damaged) {
        assert.equal(decodePhotoFrameRecord(JSON.stringify({ v: 1, ...base, pic: bad })).ok, false, `${bad.slice(0, 12)}: the decoder refuses it`);
        assert.throws(() => encodePhotoFrameRecord({ ...base, pic: bad }), (e) => e instanceof RangeError && re.test(e.message), bad.slice(0, 12));
    }
    const bigSnap = snapOf("bw", headerOfBytes(1024), LONG_DEV);
    const bigPic = encodeSnapshot(bigSnap, worstCase("bw", 80, 60)).pic;
    assert.throws(() => encodePhotoFrameRecord({ ...base, snap: bigSnap, pic: bigPic, name: "N".repeat(400) }), /more than 8000/);
    // decoder
    const good = JSON.parse(encodePhotoFrameRecord(base));
    const cases = [
        [JSON.stringify({ ...good, v: 2 }), /photo frame: version 2/],
        [JSON.stringify({ ...good, id: SNAPSHOT_IDS.ir }), /doesn't match/],
        [JSON.stringify({ ...good, id: "minecraft:paper" }), /doesn't match/],
        [JSON.stringify({ ...good, snap: { ...good.snap, h: { ...good.snap.h, v: 2 } } }), /header: version 2/],
        [JSON.stringify({ ...good, pic: P1_PREFIX + base64urlEncode([0xc0]) }), /copy on row 0/],
        [JSON.stringify({ ...good, pic: "R1:" + good.pic.slice(3) }), /R1.*reserved/],
        [JSON.stringify({ ...good, snap: undefined }), /snapshot: not an object/],
        ["nope", /internal error/],
        [undefined, /no record/],
    ];
    for (const [x, re] of cases) failsWith(noThrow(() => decodePhotoFrameRecord(x), String(x).slice(0, 30)), re, String(x).slice(0, 30));
});

test("R1 is the raw-frame codec of v0.2 (store records only): W1's decoder sends it to decodeR1, the picture decoder still refuses it by name", () => {
    assert.equal(R1_PREFIX, "R1:");
    const r1 = "R1:" + "A".repeat(100);
    failsWith(decodeW1(r1, 80, 60), /an R1 payload/, "W1");
    failsWith(decodeP1(r1, 80, 60, "bw"), /R1 format is reserved/, "P1");
});

// ── R1 and the v0.2 store record (docs/v0.2-PLAN.md Q) ─────────────────────────────────────────────────────────────

/** R1 by its definition: P1 tokens (encodeP1Tokens) of the four byte planes, most significant first, concatenated. */
function r1ByDefinition(words, w, h) {
    const n = w * h;
    const all = [];
    for (let p = 0; p < 4; p++) {
        const plane = new Uint8Array(n);
        for (let i = 0; i < n; i++) plane[i] = (words[i] >>> (24 - 8 * p)) & 255;
        all.push(...encodeP1Tokens(plane, w));
    }
    return R1_PREFIX + base64urlEncode(all);
}

test("R1 is four P1 token planes, most significant byte first; exact round trips at every size; noise is the worst case to the char", () => {
    const r = rng(5);
    for (const [w, h] of SIZES) {
        const n = w * h;
        const scenes = {
            landscape: sceneWords(w, h),
            zeros: new Uint32Array(n),
            haze: new Uint32Array(n).fill(hazeWord(30)),
            stripes: Uint32Array.from({ length: n }, (_, i) => (i % w < w / 2 ? 0x80aa1234 : 0x12345678)),
            plainArray: Array.from(sceneWords(w, h)),
        };
        for (const [name, words] of Object.entries(scenes)) {
            const p = encodeR1(words, w, h);
            assert.equal(p, r1ByDefinition(words, w, h), `${name} ${w}×${h}`);
            assert.ok(p.startsWith(R1_PREFIX) && B64URL.test(p.slice(3)) && p.length <= r1MaxChars(w, h), name);
            const d = decodeR1(p, w, h);
            assert.equal(d.ok, true, `${name} ${w}×${h}: ${d.reason}`);
            assert.deepEqual(d.words, Uint32Array.from(words), name);
        }
        const noise = Uint32Array.from({ length: n }, () => Math.floor(r() * 2 ** 32));
        const pn = encodeR1(noise, w, h);
        assert.equal(pn.length, r1MaxChars(w, h), `noise ${w}×${h} is all literals`);
        assert.deepEqual(decodeR1(pn, w, h).words, noise);
        const ratio = encodeR1(sceneWords(w, h), w, h).length / w1Chars(w, h);
        assert.ok(ratio < 0.6, `the synthetic scene (noisy on purpose) is ${(ratio * 100).toFixed(1)} % of W1 (real captures: 7–15 %)`);
    }
});

test("R1 reproduces the stage-2 spike's R1 of every recorded BDS capture (spikes/stage2/capture/logs/frames.jsonl), token for token", async () => {
    const { readFileSync } = await import("node:fs");
    const lines = readFileSync(new URL("../../spikes/stage2/capture/logs/frames.jsonl", import.meta.url), "utf8").split("\n").filter(Boolean);
    assert.ok(lines.length >= 40);
    for (const line of lines) {
        const o = JSON.parse(line);
        const payload = R1_PREFIX + o.r1;
        const d = decodeR1(payload, o.header.w, o.header.h);
        assert.equal(d.ok, true, o.key);
        assert.equal(encodeR1(d.words, o.header.w, o.header.h), payload, o.key);
        const rec = encodeStoreFrame({ ...o.header, v: 1 }, d.words);
        assert.equal(storeRecordParts(rec).length, 1, `${o.key}: a real capture is one property (${utf8Bytes(rec)} B)`);
    }
});

test("the resumable R1 encoder: any step sizes give the same payload; step() → true once done; a bad budget still moves on", () => {
    const words = sceneWords(160, 120);
    const whole = encodeR1(words, 160, 120);
    for (const per of [1, 7, 66, 129, 480, 19200, 1e9]) {
        const e = createR1Encoder(words, 160, 120);
        let steps = 0;
        while (!e.step(per)) steps++;
        assert.equal(e.payload(), whole, `per ${per}`);
        assert.equal(e.done, true);
        assert.equal(e.step(5), true, "a finished encoder stays finished");
        assert.ok(per >= 77000 || steps > 0);
    }
    const e = createR1Encoder(words, 160, 120);
    assert.equal(e.step(NaN), false, "NaN = one position, never stuck");
    assert.equal(e.done, false);
    assert.equal(e.payload(), undefined);
    while (!e.step(-3));
    assert.equal(e.payload(), whole);
    assert.equal(e.tokenBytes, base64urlDecode(whole.slice(3)).length);
});

test("R1 encoder asserts: size, word count, uint32 words (a Uint32Array is not re-checked)", () => {
    assert.throws(() => encodeR1(new Uint32Array(4800), 60, 80), RangeError);
    assert.throws(() => encodeR1(new Uint32Array(4799), 80, 60), RangeError);
    for (const bad of [-1, 2 ** 32, 1.5, NaN, "1"]) {
        const a = Array.from(new Uint32Array(4800));
        a[17] = bad;
        assert.throws(() => createR1Encoder(a, 80, 60), RangeError, String(bad));
    }
});

test("R1 decoder is strict: prefix, size, alphabet, a stream ending in any plane, bytes after the fourth, a copy on a plane's row 0, overruns, length → a reason, never a throw", () => {
    const words = sceneWords(80, 60);
    const good = encodeR1(words, 80, 60);
    const tk = base64urlDecode(good.slice(3));
    const enc = (bytes) => R1_PREFIX + base64urlEncode(bytes);
    failsWith(decodeR1("W1:" + good.slice(3), 80, 60), /unknown format/, "W1");
    failsWith(decodeR1(good, 96, 43), /R1: /, "the wrong size");
    failsWith(decodeR1(good, 60, 80), /unsupported size/, "60×80");
    failsWith(decodeR1(good + "!", 80, 60), /base64url/, "alphabet");
    failsWith(decodeR1(undefined, 80, 60), /no payload/, "undefined");
    failsWith(decodeR1(enc([...tk, 0, 7]), 80, 60), /bytes after the fourth plane/, "extra bytes");
    // a stream cut in each plane: 4,800 zero bytes per plane → repeat tokens of 66 (0xBF) … cut after plane 0, 1, 2
    const zero = encodeR1(new Uint32Array(4800), 80, 60);
    const zt = base64urlDecode(zero.slice(3));
    const per = zt.length / 4;
    for (const p of [1, 2, 3]) failsWith(decodeR1(enc(zt.slice(0, p * per)), 80, 60), new RegExp(`ends in plane ${p}`), `cut before plane ${p}`);
    // a copy token at the start of plane 2 (row 0 of that plane)
    const bad = [...zt.slice(0, 2 * per), 0xc3, ...zt.slice(2 * per)];
    failsWith(decodeR1(enc(bad), 80, 60), /a copy on row 0 \(plane 2/, "copy on a plane's row 0");
    // a plane that runs past its pixels: plane 0 = 72 repeats of 66 + 48 more
    failsWith(decodeR1(enc([...Array(73).fill([0xbf, 0]).flat()]), 80, 60), /plane 0 runs past 4800 pixels/, "overrun");
    failsWith(decodeR1(R1_PREFIX + "A".repeat(r1MaxChars(80, 60)), 80, 60), /more than/, "longer than the worst case");
    const r = rng(33);
    for (let k = 0; k < 300; k++) {
        const pos = 3 + Math.floor(r() * (good.length - 3));
        const ch = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"[Math.floor(r() * 64)];
        const s = k % 2 ? good.slice(0, pos) + ch + good.slice(pos + 1) : good.slice(0, pos);
        const d = noThrow(() => decodeR1(s, 80, 60), "mutated");
        if (d.ok) assert.equal(d.words.length, 4800);
    }
});

test("v0.2 store record: {\"v\":1,\"h\":…,\"px\":\"R1:…\"} for a frame that fits one property; the encoder resumable to the same record", () => {
    for (const [w, h] of SIZES) {
        const header = typicalHeader(w, h);
        const words = sceneWords(w, h);
        const rec = encodeStoreFrame(header, words);
        assert.equal(rec, `{"v":1,"h":${JSON.stringify(header)},"px":"${encodeR1(words, w, h)}"}`, `${w}×${h}`);
        assert.deepEqual(JSON.parse(rec), { v: 1, h: header, px: encodeR1(words, w, h) });
        assert.ok(utf8Bytes(rec) <= STORE_FRAME_MAX);
        assert.equal(storeRecordPartCount(rec), 1);
        const d = decodeStoreFrame(rec);
        assert.equal(d.ok, true, d.reason);
        assert.deepEqual(d.header, header);
        assert.deepEqual(d.words, words);
        for (const per of [1, 480, Infinity]) {
            const e = createStoreFrameEncoder(header, words);
            while (!e.step(per));
            assert.equal(e.record(), rec, `per ${per}`);
            assert.ok(e.steps >= 1 && e.done);
        }
    }
    // the v0.1 W1 record still decodes, side by side
    const w1 = encodeStoreFrameW1(typicalHeader(), sceneWords(80, 60));
    assert.deepEqual(decodeStoreFrame(w1).words, sceneWords(80, 60));
    assert.throws(() => createStoreFrameEncoder({ ...typicalHeader(), v: 2 }, sceneWords(80, 60)), RangeError);
    assert.throws(() => createStoreFrameEncoder(typicalHeader(), new Uint32Array(10)), RangeError);
});

test("v0.2 store record over one property: it declares its part count n, storeRecordParts cuts it into n parts of ≤ 27,000 B, and only the joined parts decode", () => {
    const r = rng(8);
    const header = longHeader(160, 120);
    const noise = Uint32Array.from({ length: 19200 }, () => Math.floor(r() * 2 ** 32));
    const rec = encodeStoreFrame(header, noise);
    assert.ok(rec.startsWith('{"v":1,"n":4,"h":'), rec.slice(0, 30));
    assert.equal(storeRecordPartCount(rec), 4);
    const parts = storeRecordParts(rec);
    assert.equal(parts.length, 4);
    assert.equal(parts.join(""), rec);
    for (const p of parts) assert.ok(utf8Bytes(p) <= STORE_FRAME_MAX && utf8Bytes(p) > 0);
    assert.equal(storeRecordPartCount(parts[0]), 4, "part 0 says how many");
    assert.equal(storeRecordPartCount(parts[1]), 1, "a later part declares nothing");
    for (const input of [rec, parts]) {
        const d = decodeStoreFrame(input);
        assert.equal(d.ok, true, d.reason);
        assert.deepEqual(d.words, noise);
        assert.deepEqual(d.header, header);
    }
    failsWith(decodeStoreFrame(parts[0]), /1 of 4 parts \(the parts must be joined: film_store readFrame\)/, "part 0 alone");
    failsWith(decodeStoreFrame(parts[0] + parts[1] + parts[2]), /3 of 4 parts/, "the last part missing");
    failsWith(decodeStoreFrame(parts[0] + parts[2] + parts[3]), /4 parts declared, 3 present|R1: /, "a middle part missing");
    failsWith(decodeStoreFrame([parts[0], parts[1] + parts[2], parts[3]]), /4 parts declared, 3 present/, "parts given wrongly cut");
    failsWith(decodeStoreFrame([]), /parts must be strings/, "no parts");
    failsWith(decodeStoreFrame([parts[0], 7]), /parts must be strings/, "a non-string part");
    // a one-property record claiming more, and a bad n
    const small = encodeStoreFrame(typicalHeader(), sceneWords(80, 60));
    failsWith(decodeStoreFrame(small.replace('{"v":1,', '{"v":1,"n":2,')), /2 parts declared, 1 present/, "n 2 on a small record");
    failsWith(decodeStoreFrame(small.replace('{"v":1,', '{"v":1,"n":5,')), /part count 5/, "n past the maximum");
    failsWith(decodeStoreFrame(small.replace('{"v":1,', '{"v":1,"n":"2",')), /part count/, "n not a number");
    // a 120×90 noise frame: 2 or 3 parts, its n matches
    const mid = encodeStoreFrame(typicalHeader(120, 90), Uint32Array.from({ length: 10800 }, () => Math.floor(r() * 2 ** 32)));
    assert.equal(storeRecordPartCount(mid), storeRecordParts(mid).length);
    assert.ok(storeRecordPartCount(mid) >= 2);
});

test("storeRecordJson: n is the part count of the record that carries it, also right at the 27,000-byte boundary; storeRecordParts never splits a character", () => {
    const hJson = JSON.stringify(typicalHeader());
    const base = 20 + utf8Bytes(hJson);
    // a payload that makes the plain record exactly 27,000 B: one part, no n; one more byte: n = 2
    const px = (len) => "R1:" + "A".repeat(len - 3);
    const exact = storeRecordJson(hJson, px(STORE_FRAME_MAX - base));
    assert.equal(utf8Bytes(exact), STORE_FRAME_MAX);
    assert.equal(storeRecordPartCount(exact), 1);
    const over = storeRecordJson(hJson, px(STORE_FRAME_MAX - base + 1));
    assert.equal(storeRecordPartCount(over), 2);
    assert.equal(storeRecordParts(over).length, 2);
    for (const len of [53990, 53991, 80960, 80961, 103203]) {
        const rec = storeRecordJson(hJson, px(len));
        assert.equal(storeRecordPartCount(rec), storeRecordParts(rec).length, `payload ${len}`);
    }
    assert.throws(() => storeRecordJson(hJson, px(STORE_RECORD_MAX)), RangeError, "more than four parts");
    // multi-byte characters (a Cyrillic name, an emoji pair) at the cut: every part ≤ 27,000 B, joined back exactly
    // (with one, two and three ASCII characters before them, so the cut falls at every offset inside a character)
    for (const filler of ["Ж", "😀", "é€"]) {
        for (const lead of ["", "a", "ab", "abc"]) {
            const text = lead + filler.repeat(20000);
            const parts = storeRecordParts(text);
            assert.equal(parts.join(""), text);
            parts.forEach((p, k) => {
                assert.ok(utf8Bytes(p) <= STORE_FRAME_MAX);
                assert.ok(!/[\uD800-\uDBFF]$/.test(p), "no part ends inside a surrogate pair");
                if (k < parts.length - 1) assert.ok(utf8Bytes(p) > STORE_FRAME_MAX - 4, `a part is as full as whole characters allow (${utf8Bytes(p)} B)`);
            });
        }
    }
    assert.deepEqual(storeRecordParts("abc"), ["abc"]);
    assert.deepEqual([storeRecordPartCount(undefined), storeRecordPartCount("x"), storeRecordPartCount('{"v":1,"n":3,"h":{}')], [0, 1, 3]);
});

// ── P2: true-colour pictures (v0.2) ──────────────────────────────────────────────────────────────────────────────────

const PSIZES = PICTURE_SIZES.map(({ w, h }) => [w, h]);
/** Random TC codes drawn from `k` colours (rgb444 for colour processes, greys for "bw"). */
function randomCodes(w, h, k, r, grey = false) {
    const pool = Array.from({ length: k }, () => (grey ? TC_GREY + Math.floor(r() * 256) : Math.floor(r() * 4096)));
    return Uint16Array.from({ length: w * h }, () => pool[Math.floor(r() * k)]);
}
/** A blocky picture (long runs and repeated rows) of `k` colours. */
function blockyCodes(w, h, k, r) {
    const pool = Array.from({ length: k }, () => Math.floor(r() * 4096));
    const out = new Uint16Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = pool[(Math.floor(x / 7) + 3 * Math.floor(y / 5)) % k];
    return out;
}

test("picture sizes: v0.1's 80×60 and 96×43 and the v0.2 capture sizes 120×90 and 160×120; the v0.2 caps", () => {
    assert.deepEqual(PSIZES, [[80, 60], [96, 43], [120, 90], [160, 120]]);
    for (const [w, h] of PSIZES) assert.ok(isPictureSize(w, h));
    for (const { w, h } of FRAME_SIZES) assert.ok(isPictureSize(w, h), "every raw frame size is a picture size");
    assert.ok(!isPictureSize(160, 90) && !isPictureSize("80", 60) && !isPictureSize(240, 180));
    assert.equal(P2_PREFIX, "P2:");
    assert.equal(SNAPSHOT_P2_MAX, 12000);
    assert.equal(PHOTO_FRAME_RECORD_P2_MAX, 12288);
    assert.equal(P2_PALETTE_MAX, 256);
    assert.deepEqual([SNAPSHOT_P3_MAX, P3_ROOM, PHOTO_FRAME_RECORD_P3_MAX], [18000, 18000, 18432]);
    assert.ok(SNAPSHOT_P3_MAX < PROPERTY_MAX && PHOTO_FRAME_RECORD_P3_MAX < PROPERTY_MAX && PHOTO_FRAME_RECORD_P3_MAX - SNAPSHOT_P3_MAX >= 211);
    assert.ok(PHOTO_FRAME_RECORD_P2_MAX - SNAPSHOT_P2_MAX >= 211, "the record's own keys, id, by (32 × 4 B) and byId fit around any snapshot");
    assert.ok(SNAPSHOT_P2_MAX < PROPERTY_MAX && PHOTO_FRAME_RECORD_P2_MAX < PROPERTY_MAX);
});

test("P2 format, frozen: count − 1, big-endian 16-bit TC codes, then P1 tokens over the palette indices", () => {
    // 80×60: the top half colour 0x123 (2,400 px), the bottom half grey 4096 + 200 (2,400 px): a tie → the lower code first
    const codes = new Uint16Array(4800);
    codes.fill(0x123, 0, 2400);
    codes.fill(TC_GREY + 200, 2400);
    const pic = encodeP2(codes, 80, 60);
    const bytes = base64urlDecode(pic.slice(3));
    assert.deepEqual([...bytes.subarray(0, 5)], [1, 0x01, 0x23, 0x10, 0xc8], "2 colours: 0x123, then 4296 = 0x10C8");
    assert.deepEqual([...bytes.subarray(5)], [...encodeP1Tokens(new Uint8Array(4800).fill(1, 2400), 80)]);
    assert.equal(pic, P2_PREFIX + base64urlEncode(bytes));
    // the most frequent colour first
    const p = p2Palette(Uint16Array.from([7, 9, 9, 7, 9, 3]));
    assert.deepEqual(p.palette, [9, 7, 3]);
    assert.deepEqual([...p.index], [1, 0, 0, 1, 0, 2]);
    assert.equal(p.distinct, 3);
    // a one-colour picture: count byte 0, one entry, a few repeat tokens
    const flat = base64urlDecode(encodeP2(new Uint16Array(19200).fill(0xfff), 160, 120).slice(3));
    assert.deepEqual([...flat.subarray(0, 3)], [0, 0x0f, 0xff]);
    assert.ok(flat.length < 300, `${flat.length} bytes`);
});

test("P2 round trips exactly at every picture size with ≤ 256 colours (colours, greys, a mix)", () => {
    const r = rng(41);
    for (const [w, h] of PSIZES) {
        for (const k of [1, 2, 17, 60, 255, 256]) {
            for (const codes of [randomCodes(w, h, k, r), randomCodes(w, h, k, r, true), blockyCodes(w, h, k, r)]) {
                const d = decodeP2(encodeP2(codes, w, h), w, h);
                assert.equal(d.ok, true, `${w}×${h} k ${k}`);
                assert.deepEqual(d.codes, codes);
                assert.ok(d.palette.length <= k);
            }
        }
    }
    const mixed = Uint16Array.from({ length: 4800 }, (_, i) => (i % 3 ? i % 4096 % 200 : TC_GREY + (i % 50)));
    assert.deepEqual(decodeP2(encodeP2(mixed, 80, 60), 80, 60).codes, mixed);
});

test("P2 with more than 256 colours keeps the 256 most frequent; the others take the nearest kept colour", () => {
    const r = rng(7);
    const codes = Uint16Array.from({ length: 19200 }, () => Math.floor(r() * 4096));
    const pal = p2Palette(codes);
    assert.ok(pal.distinct > 256);
    assert.equal(pal.palette.length, 256);
    const d = decodeP2(encodeP2(codes, 160, 120), 160, 120);
    assert.equal(d.ok, true);
    const kept = new Set(pal.palette);
    let exact = 0;
    for (let i = 0; i < codes.length; i++) {
        if (codes[i] === d.codes[i]) { exact++; continue; }
        assert.ok(!kept.has(codes[i]), "a kept colour is never replaced");
        assert.ok(kept.has(d.codes[i]));
        const [r0, g0, b0] = codeColor(codes[i]);
        const dist = (c) => { const q = codeColor(c); return (q[0] - r0) ** 2 + (q[1] - g0) ** 2 + (q[2] - b0) ** 2; };
        const best = Math.min(...pal.palette.map(dist));
        assert.equal(dist(d.codes[i]), best, `pixel ${i}: the nearest kept colour`);
    }
    assert.ok(exact > 0);
});

test("P2 encoder asserts: size, count, TC codes only", () => {
    assert.throws(() => encodeP2(new Uint16Array(100), 10, 10), /unsupported size/);
    assert.throws(() => encodeP2(new Uint16Array(4799), 80, 60), /4799 codes/);
    assert.throws(() => encodeP2(Array(4800).fill(TC_COUNT), 80, 60), /not a TC code/);
    assert.throws(() => encodeP2(Array(4800).fill(1.5), 80, 60), /not a TC code/);
    assert.throws(() => encodeP2(Array(4800).fill(-1), 80, 60), /not a TC code/);
});

test("P2 decoder: prefix, size, palette, entries, indices, pixel count, the process's kind → a reason, never a throw", () => {
    const good = encodeP2(blockyCodes(80, 60, 5, rng(3)), 80, 60);
    const bytes = base64urlDecode(good.slice(3));
    const make = (b) => P2_PREFIX + base64urlEncode(b);
    const greys = encodeP2(new Uint16Array(4800).fill(TC_GREY + 9), 80, 60);
    const cases = [
        [[undefined, 80, 60], /no payload/],
        [[good, 80, 61], /unsupported size/],
        [["P1:" + good.slice(3), 80, 60], /unknown format "P1:"/],
        [["R1:" + good.slice(3), 80, 60], /R1 format is reserved/],
        [[P2_PREFIX + "!!!", 80, 60], /not base64url/],
        [[make([0]), 80, 60], /no palette/],
        [[make([4, 0, 1, 0, 2, 0]), 80, 60], /cut short/],
        [[make([0, 0x11, 0x00, 0x80, 0]), 80, 60], /not a TC code/],
        [[make([0, 0x0f, 0xff, 0x80, 1]), 80, 60], /outside 0–0/, "an index past the palette"],
        [[make([...bytes.subarray(0, 11), 0xc0]), 80, 60], /copy on row 0/],
        [[good.slice(0, -4), 80, 60], /pixels|ends inside|base64url/],
        [[good, 80, 60, "bw"], /doesn't belong to a bw picture/],
        [[greys, 80, 60, "color"], /doesn't belong to a color picture/],
        [[good, 80, 60, "negative"], /unknown process/],
    ];
    for (const [[pl, w, h, proc], re] of cases) failsWith(noThrow(() => decodeP2(pl, w, h, proc), String(pl).slice(0, 20)), re, String(pl).slice(0, 20));
    assert.equal(decodeP2(greys, 80, 60, "bw").ok, true);
    assert.equal(decodeP2(good, 80, 60, "ir").ok, true);
    // fuzz: mutations never throw; every success is a full picture of TC codes
    const r = rng(99);
    for (let k = 0; k < 600; k++) {
        const b = Uint8Array.from(bytes);
        for (let m = 0; m < 1 + Math.floor(r() * 4); m++) b[Math.floor(r() * b.length)] = Math.floor(r() * 256);
        const d = noThrow(() => decodeP2(make(b.subarray(0, Math.max(1, b.length - Math.floor(r() * 3)))), 80, 60), `fuzz ${k}`);
        if (d.ok) assert.ok(d.codes.length === 4800 && d.codes.every((c) => c < TC_COUNT));
    }
});

test("P2 on real captures (the stage-2 spike's frames): every process round-trips exactly; 160×120 ≤ 3.6 K chars in colour, ≤ 7 K with the trials", () => {
    const caps = captures();
    assert.equal(caps.length, 12);
    for (const c of caps) {
        for (const p of ["color", "bw", "night", "ir", "negative"]) {
            const codes = develop(c.words, c.header, p);
            const pal = p2Palette(codes);
            assert.ok(pal.distinct <= 256, `${c.key} ${p}: ${pal.distinct} colours, exact`);
            const pic = encodeP2(codes, c.w, c.h);
            const d = decodeP2(pic, c.w, c.h, p === "negative" ? undefined : p);
            assert.equal(d.ok, true, `${c.key} ${p}`);
            assert.deepEqual(d.codes, codes);
            if (p === "color") {
                // 3.4 / 2.6 / 1.8 K until v0.2.1's sky: the night capture (tod 14000) now has the game's night gradient and
                // the full moon's 8×8 texels with its halo — 3,481 / 2,709 / 1,851 chars (core/sky.js; CLAUDE.md F101, F108)
                const limit = c.trials ? 7000 : c.w === 160 ? 3600 : c.w === 120 ? 2800 : 1900;
                assert.ok(pic.length <= limit, `${c.key}: ${pic.length} chars`);
            }
            assert.ok(pic.length < 8000, `${c.key} ${p}: under v0.1's cap`);
        }
    }
});

test("coarsenCode keeps black and white and lands on `levels` levels per channel (greys: levels²); reduceCodes draws blocks", () => {
    for (const levels of [8, 4, 2]) {
        const ch = new Set(), gr = new Set();
        for (let c = 0; c < 4096; c++) {
            const q = coarsenCode(c, levels);
            assert.ok(q >= 0 && q < 4096);
            ch.add(q >> 8);
            assert.equal(coarsenCode(q, levels), q, "idempotent");
        }
        for (let g = 0; g < 256; g++) gr.add(coarsenCode(TC_GREY + g, levels) - TC_GREY);
        assert.equal(ch.size, levels, `${levels} channel levels`);
        assert.equal(gr.size, levels * levels, `${levels * levels} greys`);
        assert.equal(coarsenCode(0, levels), 0);
        assert.equal(coarsenCode(0xfff, levels), 0xfff);
        assert.equal(coarsenCode(TC_GREY, levels), TC_GREY);
        assert.equal(coarsenCode(TC_GREY + 255, levels), TC_GREY + 255);
    }
    for (let c = 0; c < TC_COUNT; c += 37) assert.equal(coarsenCode(c, 16), c);
    const codes = Uint16Array.from({ length: 12 * 8 }, (_, i) => i);
    const b4 = reduceCodes(codes, 12, 8, { levels: 16, block: 4 });
    for (let y = 0; y < 8; y++) for (let x = 0; x < 12; x++) assert.equal(b4[y * 12 + x], codes[(y - (y % 4)) * 12 + x - (x % 4)]);
    assert.equal(reduceCodes(codes, 12, 8, P2_LADDER[0]), codes, "step 0 is the picture itself");
});

test("fitP2: the exact picture when it fits; reduced step by step when not; the last step fits any 160×120 noise", () => {
    const r = rng(5);
    const scene = develop(captures()[2].words, captures()[2].header, "color");
    assert.deepEqual(fitP2(scene, 160, 120, 12000), { pic: encodeP2(scene, 160, 120), step: 0 });
    const noise = Uint16Array.from({ length: 19200 }, () => Math.floor(r() * 4096));
    const exact = encodeP2(noise, 160, 120);
    assert.ok(exact.length > 20000, `noise is ${exact.length} chars exact`);
    const f = fitP2(noise, 160, 120, 10750);
    assert.ok(f.step > 0 && f.pic.length <= 10750, `step ${f.step}: ${f.pic.length}`);
    assert.equal(f.pic, encodeP2(reduceCodes(noise, 160, 120, P2_LADDER[f.step]), 160, 120));
    for (let k = 0; k < f.step; k++) assert.ok(encodeP2(reduceCodes(noise, 160, 120, P2_LADDER[k]), 160, 120).length > 10750, `step ${k} did not fit`);
    // the worst case: 160×120 noise of all 4,352 codes, a snapshot with a 1,024-byte header and long names
    for (const grey of [false, true]) {
        const worst = Uint16Array.from({ length: 19200 }, () => (grey ? TC_GREY + Math.floor(r() * 256) : Math.floor(r() * 4096)));
        const last = encodeP2(reduceCodes(worst, 160, 120, P2_LADDER[P2_LADDER.length - 1]), 160, 120);
        assert.ok(last.length < 4300, `the last step: ${last.length} chars`);
    }
    assert.throws(() => fitP2(noise, 160, 120, 50), /no reduction/);
});

test("snapshot P2: encodeSnapshotP2 round-trips through decodeSnapshot; ≤ 12,000 B with a 1,024-byte header, long names, any noise", () => {
    const r = rng(11);
    for (const [w, h] of PSIZES) {
        for (const p of SNAP_PROCESSES) {
            const snap = snapOf(p, headerOfBytes(1024, w, h), LONG_DEV);
            const grey = p === "bw";
            const noise = Uint16Array.from({ length: w * h }, () => (grey ? TC_GREY + Math.floor(r() * 256) : Math.floor(r() * 4096)));
            const data = encodeSnapshotP2(snap, noise);
            assert.ok(utf8Bytes(data.snap) + utf8Bytes(data.pic) <= SNAPSHOT_P2_MAX, `${w}×${h} ${p}`);
            const d = decodeSnapshot(data.snap, data.pic);
            assert.equal(d.ok, true, `${w}×${h} ${p}`);
            assert.equal(d.format, "P2");
            assert.deepEqual(d.snap, snap);
            assert.equal(data.pic, encodeP2(reduceCodes(noise, w, h, P2_LADDER[data.step]), w, h), "the first ladder step that fits");
            assert.deepEqual(d.codes, decodeP2(data.pic, w, h).codes);
            const typical = Uint16Array.from({ length: w * h }, (_, i) => (grey ? TC_GREY : 0) + ((i >> 5) % 40) * (grey ? 6 : 101));
            const t = encodeSnapshotP2(snapOf(p, typicalHeader(w, h)), typical);
            assert.equal(t.step, 0);
            assert.deepEqual(decodeSnapshot(t.snap, t.pic).codes, typical, "a typical picture is exact");
        }
    }
    // a real capture, every snapshot process, 160×120: exact, a few KB
    for (const c of captures().filter((x) => x.w === 160)) {
        for (const p of SNAP_PROCESSES) {
            const codes = develop(c.words, c.header, p);
            const data = encodeSnapshotP2(snapOf(p, c.header), codes);
            assert.equal(data.step, 0, `${c.key} ${p}: exact`);
            assert.deepEqual(decodeSnapshot(data.snap, data.pic).codes, codes);
            assert.ok(utf8Bytes(data.snap) + data.pic.length <= 8000, `${c.key} ${p}: within v0.1's cap too`);
        }
    }
});

test("snapshot P2 encoder asserts: process, header, picture size and count, codes of the process's kind", () => {
    const hd = typicalHeader(160, 120);
    const colour = new Uint16Array(19200).fill(0x5a3), greys = new Uint16Array(19200).fill(TC_GREY + 3);
    assert.throws(() => encodeSnapshotP2(snapOf("negative", hd), colour), /unknown process/);
    assert.throws(() => encodeSnapshotP2(snapOf("color", { ...hd, v: 2 }), colour), /header: version/);
    assert.throws(() => encodeSnapshotP2(snapOf("color", { ...hd, w: 160, h: 90 }), colour), /unsupported size/);
    assert.throws(() => encodeSnapshotP2(snapOf("color", typicalHeader(80, 60)), colour), /19200 codes/);
    assert.throws(() => encodeSnapshotP2(snapOf("bw", hd), colour), /doesn't belong to a bw picture/);
    assert.throws(() => encodeSnapshotP2(snapOf("night", hd), greys), /doesn't belong to a night picture/);
    assert.throws(() => encodeSnapshotP2(snapOf("color", headerOfBytes(1025, 160, 120)), colour), /more than 1024/);
    assert.doesNotThrow(() => encodeSnapshotP2(snapOf("bw", hd), greys));
});

test("snapshots of both formats decode: P1 (v0.1, format P1, DISPLAY256 indices) and P2 (format P2, TC codes)", () => {
    const p1 = encodeSnapshot(snapOf("night", typicalHeader()), developScene("night", 80, 60));
    const d1 = decodeSnapshot(p1.snap, p1.pic);
    assert.equal(d1.ok, true);
    assert.equal(d1.format, "P1");
    assert.deepEqual(d1.indices, developScene("night", 80, 60));
    assert.equal(d1.codes, undefined);
    const p2 = encodeSnapshotP2(snapOf("night", typicalHeader()), new Uint16Array(4800).fill(0x2a1));
    const d2 = decodeSnapshot(p2.snap, p2.pic);
    assert.equal(d2.format, "P2");
    assert.equal(d2.indices, undefined);
    assert.deepEqual([pictureFormat(p1.pic), pictureFormat(p2.pic), pictureFormat("W1:"), pictureFormat(5)], ["P1", "P2", null, null]);
    assert.deepEqual([snapshotMax(p1.pic), snapshotMax(p2.pic), photoFrameRecordMax(p1.pic), photoFrameRecordMax(p2.pic)], [8000, 12000, 8000, 12288]);
    // a P2 picture under a v0.2 size, a P1 picture only under v0.1 sizes
    const big = encodeSnapshotP2(snapOf("ir", typicalHeader(120, 90)), new Uint16Array(10800).fill(0xf00));
    assert.equal(decodeSnapshot(big.snap, big.pic).ok, true);
    failsWith(decodeSnapshot(big.snap, "P1:" + big.pic.slice(3)), /P1: unsupported size 120×90/, "P1 at 120×90");
    failsWith(decodeSnapshot(p2.snap, "P9:" + p2.pic.slice(3)), /unknown format "P9:"/, "an unknown picture format");
    assert.equal(decodePicture(p2.pic, 80, 60, "night").ok, true);
    failsWith(decodePicture(p2.pic, 80, 60, "bw"), /bw picture/, "the process kind");
});

test("Photo Frame record with a P2 picture: ≤ 12,288 B with any P2 snapshot and long names; round trip; damaged P2 refused", () => {
    const r = rng(17);
    for (const p of SNAP_PROCESSES) {
        const snap = snapOf(p, headerOfBytes(1024, 160, 120), LONG_DEV);
        const noise = Uint16Array.from({ length: 19200 }, () => (p === "bw" ? TC_GREY + Math.floor(r() * 256) : Math.floor(r() * 4096)));
        const { pic, step } = encodeSnapshotP2(snap, noise);
        const rec = { id: SNAPSHOT_IDS[p], snap, pic, by: "Ж".repeat(32), byId: "-12345678901234567" };
        const json = encodePhotoFrameRecord(rec);
        assert.ok(utf8Bytes(json) <= PHOTO_FRAME_RECORD_P2_MAX, `${p}: ${utf8Bytes(json)} B`);
        const d = decodePhotoFrameRecord(json);
        assert.equal(d.ok, true);
        assert.equal(d.format, "P2");
        assert.deepEqual(d.record, { v: 1, ...rec });
        assert.equal(pic, encodeP2(reduceCodes(noise, 160, 120, P2_LADDER[step]), 160, 120));
        assert.deepEqual(d.codes, decodeP2(pic, 160, 120).codes);
    }
    const snap = snapOf("color", typicalHeader(160, 120));
    const { pic } = encodeSnapshotP2(snap, new Uint16Array(19200).fill(0x777));
    const base = { id: SNAPSHOT_IDS.color, snap, pic, by: "Alex", byId: "-1" };
    for (const [bad, re] of [[pic.slice(0, -2), /pixels|ends inside|base64url/], [P2_PREFIX + base64urlEncode([0, 0x11, 0, 0x80, 0]), /not a TC code/],
        [encodeSnapshotP2(snapOf("bw", typicalHeader(160, 120)), new Uint16Array(19200).fill(TC_GREY)).pic, /color picture/]]) {
        assert.equal(decodePhotoFrameRecord(JSON.stringify({ v: 1, ...base, pic: bad })).ok, false);
        assert.throws(() => encodePhotoFrameRecord({ ...base, pic: bad }), (e) => e instanceof RangeError && re.test(e.message), bad.slice(0, 12));
    }
    // a P1 record keeps v0.1's 8,000-byte cap
    const p1snap = snapOf("bw", headerOfBytes(1024), LONG_DEV);
    const p1pic = encodeSnapshot(p1snap, worstCase("bw", 80, 60)).pic;
    assert.throws(() => encodePhotoFrameRecord({ ...base, id: SNAPSHOT_IDS.bw, snap: p1snap, pic: p1pic, name: "N".repeat(400) }), /more than 8000/);
});

test("decodePictureHeader: a snapshot's header at every picture size (decodeHeader is for raw frames); version, size, oversize, junk → a reason, never a throw", () => {
    for (const [w, h] of PSIZES) {
        const hd = typicalHeader(w, h);
        const d = noThrow(() => decodePictureHeader(JSON.stringify(hd)), `${w}×${h}`);
        assert.equal(d.ok, true, `${w}×${h}`);
        assert.deepEqual(d.header, hd);
        assert.deepEqual(decodePictureHeader(hd).header, hd, "an already parsed header");
    }
    // the header of a v0.2 picture is no raw-frame header in a build whose raw frames are smaller
    if (!isFrameSize(160, 120)) assert.equal(decodeHeader(typicalHeader(160, 120)).ok, false);
    assert.equal(decodePictureHeader(headerOfBytes(1024, 160, 120)).ok, true, "1,024 bytes fit");
    const cases = [
        [JSON.stringify({ ...typicalHeader(160, 120), v: 2 }), /version 2/],
        [JSON.stringify({ ...typicalHeader(), w: 240, h: 180 }), /unsupported size/],
        [JSON.stringify(headerOfBytes(1025, 160, 120)), /more than 1024/],
        [headerOfBytes(1025, 160, 120), /1025 bytes, more than 1024/],
        ["[1,2,3]", /not an object/],
        ["{", /internal error/],
        [undefined, /not an object/],
    ];
    for (const [x, re] of cases) failsWith(noThrow(() => decodePictureHeader(x), String(x).slice(0, 30)), re, String(x).slice(0, 30));
});

test("P1 is v0.1's picture: 80×60 and 96×43 only, whatever raw sizes the codec stores (FRAME_SIZES gains 120×90 and 160×120 with area Q) — a larger picture is P2", () => {
    assert.deepEqual(P1_SIZES.map(({ w, h }) => [w, h]), [[80, 60], [96, 43]]);
    assert.ok(Object.isFrozen(P1_SIZES) && P1_SIZES.every((x) => Object.isFrozen(x)));
    assert.ok(isP1Size(80, 60) && isP1Size(96, 43) && !isP1Size(120, 90) && !isP1Size(160, 120) && !isP1Size("80", 60));
    const zeros = (w, h) => P1_PREFIX + base64urlEncode(encodeP1Tokens(new Uint8Array(w * h), w));
    for (const [w, h] of PSIZES) {
        if (isP1Size(w, h)) {
            assert.equal(decodeP1(encodeP1(new Uint8Array(w * h), w, h), w, h).ok, true, `${w}×${h}`);
            continue;
        }
        assert.throws(() => encodeP1(new Uint8Array(w * h), w, h), /P1: unsupported size/, `encodeP1 ${w}×${h}`);
        failsWith(decodeP1(zeros(w, h), w, h), /P1: unsupported size/, `decodeP1 ${w}×${h}`);
        assert.throws(() => encodeSnapshot(snapOf("color", typicalHeader(w, h)), new Uint8Array(w * h)), /P1: unsupported size/, `a v0.1 snapshot ${w}×${h}`);
        failsWith(decodeSnapshot(JSON.stringify(snapOf("color", typicalHeader(w, h))), zeros(w, h)), /P1: unsupported size/, `a P1 picture under a ${w}×${h} header`);
    }
    // the rule does not follow the raw sizes: a raw frame size reads as a P1 picture only if it is one of v0.1's
    for (const { w, h } of FRAME_SIZES) assert.equal(decodeP1(zeros(w, h), w, h).ok, isP1Size(w, h), `${w}×${h}`);
});

// ── 0.3: the films (F1) and pictures (P3) of core/photo/, as this module carries them ───────────────────────────────
const PHOTO = JSON.parse(readFileSync(new URL("./fixtures/photo_v03.json", import.meta.url), "utf8"));
/** A text of `length` signs that passes for a P3 here (prefix, size sign, signs); it does not open. */
const p3OfLength = (/** @type {number} */ length) => "P3:1" + "a".repeat(length - 4);
const CYRILLIC = { by: "Ж".repeat(32), byId: "-12345678901234567" };

test("F1 and P3: this module's own prefixes, size signs and alphabet are core/photo's (it imports nothing of it)", () => {
    assert.equal(F1_PREFIX, FILM_PREFIX);
    assert.equal(P3_PREFIX, PICTURE_PREFIX);
    assert.equal(P3_SIGNS, TEXT_SIGNS);
    assert.equal(new Set(P3_SIGNS).size, 91);
    assert.deepEqual(Object.fromEntries(Object.entries(P3_SIZES).map(([z, s]) => [z, [s.w, s.h]])), Object.fromEntries(Object.entries(TEXT_SIZES).map(([z, s]) => [z, [...s]])));
    assert.ok(P3_ROOM <= snapshotMax("P3:1a"), "what is written is never over what is carried");
    // what the two agree on, sign by sign: a text the opener's alphabet refuses is refused here, and no other
    for (let c = 0; c < 256; c++) {
        const s = String.fromCharCode(c), ok = TEXT_SIGNS.includes(s);
        assert.equal(decodeSnapshot(JSON.stringify(snapOf("color", typicalHeader(120, 90))), `P3:1a${s}a`).ok, ok, `sign ${c}`);
        if (ok) assert.equal(JSON.stringify(s), `"${s}"`, "no sign of the alphabet is escaped in JSON");
    }
});

test("P3 snapshots: the text goes in and comes out undecoded whatever size the header has; its size is its own sign's (p3Size)", () => {
    for (const t of PHOTO.texts) {
        for (const [w, h] of [[120, 90], [160, 120]]) {
            const snap = snapOf("color", typicalHeader(w, h)), data = encodeSnapshotP3(snap, t.pic);
            assert.deepEqual(data, { snap: JSON.stringify(snap), pic: t.pic });
            assert.deepEqual(decodeSnapshot(data.snap, data.pic), { ok: true, snap, format: "P3", pic: t.pic }, t.name);
        }
        const o = run(openPictureSteps(t.pic));
        assert.ok(o);
        assert.deepEqual({ ...p3Size(t.pic) }, { w: o.w, h: o.h }, t.name);
    }
    assert.deepEqual([pictureFormat("P3:1a"), snapshotMax("P3:1a"), photoFrameRecordMax("P3:1a")], ["P3", 18000, 18432]);
    for (const x of ["P3:", "P3:0a", "P3:4a", "P2:1a", "P3", "", null, undefined, 7]) assert.equal(p3Size(x), null, String(x));
    // refused, by the encoder with a throw and by the decoder with a reason
    const snap = snapOf("color", typicalHeader(120, 90)), json = JSON.stringify(snap);
    for (const [bad, re] of [["P3:4abc", /unknown size sign "4"/], ["P3:", /unknown size sign/], ["P3:1", /no picture after/], ["P3:1ab cd", /foreign sign at 6/], ['P3:1a"', /foreign sign at 5/], ["P3:1aЖ", /foreign sign at 5/]]) {
        failsWith(decodeSnapshot(json, bad), re, bad);
        assert.throws(() => encodeSnapshotP3(snap, bad), (e) => e instanceof RangeError && re.test(e.message), bad);
    }
    for (const bad of ["P2:1abc", "W1:1abc", undefined, 5]) assert.throws(() => encodeSnapshotP3(snap, /** @type {any} */ (bad)), RangeError);
    assert.throws(() => encodeSnapshotP3(snapOf("negative", typicalHeader(120, 90)), "P3:1ab"), /unknown process/);
    failsWith(decodePicture(PHOTO.texts[0].pic, 120, 90, "color"), /opened in steps/, "never decoded at once");
});

test("P3 snapshots at the cap: 18,000 BYTES with the snap — a Cyrillic photographer and developer count double —, one more is refused; packed into P3_ROOM less the JSON's bytes a real picture always fits", () => {
    for (const names of [{ by: "Alex", byId: "-1" }, CYRILLIC]) {
        const snap = snapOf("color", { ...typicalHeader(120, 90), ...names }, { ...names, day: 1234567 });
        const bytes = utf8Bytes(JSON.stringify(snap)), room = SNAPSHOT_P3_MAX - bytes;
        const full = encodeSnapshotP3(snap, p3OfLength(room));
        assert.equal(utf8Bytes(full.snap) + utf8Bytes(full.pic), 18000);
        assert.throws(() => encodeSnapshotP3(snap, p3OfLength(room + 1)), /18001 bytes, more than 18000/);
        // the picture with the most to tell: one of the fixture's with its pixels in disorder, which nothing predicts
        const o = run(openPictureSteps(PHOTO.texts[0].pic)), r = rng(5);
        assert.ok(o);
        for (let i = o.codes.length - 1; i > 0; i--) { const k = Math.floor(r() * (i + 1)), c = o.codes[i]; o.codes[i] = o.codes[k]; o.codes[k] = c; }
        const packed = run(packSteps(o.codes, o.w, o.h, P3_ROOM - bytes));
        assert.ok(packed.step > 0 && packed.pic.length <= P3_ROOM - bytes, `${packed.pic.length} of ${P3_ROOM - bytes}`);
        const data = encodeSnapshotP3(snap, packed.pic);
        assert.ok(run(openPictureSteps(decodeSnapshot(data.snap, data.pic).pic)), "and opens");
    }
    assert.ok(utf8Bytes(JSON.stringify(CYRILLIC)) - JSON.stringify(CYRILLIC).length === 32, "the names' bytes are not their characters");
});

test("a Photo Frame record with a P3 picture: ≤ 18,432 B with any P3 snapshot and long names, one byte more refused; the text comes back undecoded; bad signs refused, a damaged stream not (it is kept, and shown as damaged)", () => {
    const snap = snapOf("color", { ...typicalHeader(120, 90), ...CYRILLIC }, { ...CYRILLIC, day: 1234567 });
    const pic = p3OfLength(SNAPSHOT_P3_MAX - utf8Bytes(JSON.stringify(snap)));
    const rec = { id: SNAPSHOT_IDS.color, snap, pic, ...CYRILLIC };
    const json = encodePhotoFrameRecord(rec);
    assert.ok(utf8Bytes(json) <= PHOTO_FRAME_RECORD_P3_MAX, `${utf8Bytes(json)} B`);
    assert.deepEqual(decodePhotoFrameRecord(json), { ok: true, record: { v: 1, ...rec }, format: "P3", pic });
    const room = PHOTO_FRAME_RECORD_P3_MAX - utf8Bytes(json) - 10; // ,"name":"" is ten bytes
    const named = encodePhotoFrameRecord({ ...rec, name: "n".repeat(room) });
    assert.equal(utf8Bytes(named), PHOTO_FRAME_RECORD_P3_MAX);
    assert.throws(() => encodePhotoFrameRecord({ ...rec, name: "n".repeat(room + 1) }), /more than 18432/);
    assert.throws(() => encodePhotoFrameRecord({ ...rec, name: "n".repeat(room - 1) + "Ж" }), /more than 18432/, "a Cyrillic letter is two bytes");
    for (const [bad, re] of [["P3:7abc", /size sign/], ["P3:1a b", /foreign sign/]]) {
        assert.throws(() => encodePhotoFrameRecord({ ...rec, pic: bad }), re);
        failsWith(decodePhotoFrameRecord(JSON.stringify({ v: 1, ...rec, pic: bad })), re, bad);
    }
    const t = PHOTO.texts[0].pic, damaged = t.slice(0, 50) + (t[50] === "a" ? "b" : "a") + t.slice(51);
    assert.equal(run(openPictureSteps(damaged)), null);
    assert.equal(decodePhotoFrameRecord(encodePhotoFrameRecord({ ...rec, pic: damaged })).pic, damaged);
});

test("the film records (F1): header and text as given, back undecoded; in as many parts as they need, up to four; the header's lists give way, no field of the film's own does", () => {
    for (const f of PHOTO.films) {
        const record = encodeFilmRecord(f.h, f.px), d = decodeStoreFrame(record);
        assert.deepEqual(d, { ok: true, header: f.h, film: f.px }, f.view);
        assert.deepEqual([storeRecordParts(record).length, frameFormat(record)], [1, "F1"], f.view);
    }
    const { h, px } = PHOTO.films[0];
    // several parts
    for (const [signs, parts] of [[26000, 1], [30000, 2], [60000, 3], [100000, 4]]) {
        const film = px + "a".repeat(signs - px.length), list = storeRecordParts(encodeFilmRecord(h, film));
        assert.equal(list.length, parts, `${signs} signs`);
        for (const p of list) assert.ok(utf8Bytes(p) <= STORE_FRAME_MAX);
        assert.equal(decodeStoreFrame(list).film, film);
        assert.equal(decodeStoreFrame(list.join("")).film, film);
        if (parts > 1) assert.equal(decodeStoreFrame(list[0]).ok, false, "a part alone");
    }
    assert.throws(() => encodeFilmRecord(h, px + "a".repeat(STORE_RECORD_MAX)), /parts, more than 4/);
    // a header with long lists and a Cyrillic photographer: shortened to fit, everything the film is checked by kept
    const long = { ...h, ...CYRILLIC, biome: "minecraft:old_growth_spruce_taiga", top: Array.from({ length: 6 }, (_, i) => [`tile.a_very_long_block_name_of_another_add_on_${i}.name`, 100 - i]),
        mobs: Array.from({ length: 6 }, (_, i) => [`entity.a_very_long_mob_name_${i}.name`, 1]), who: Array.from({ length: 6 }, (_, i) => [`${"Я".repeat(20)}${i}`, 3]) };
    assert.ok(utf8Bytes(JSON.stringify(long)) > HEADER_MAX);
    const d = decodeStoreFrame(encodeFilmRecord(long, px));
    assert.equal(d.ok, true);
    assert.ok(utf8Bytes(JSON.stringify(d.header)) <= HEADER_MAX);
    for (const k of Object.keys(long)) if (!["top", "mobs", "who"].includes(k)) assert.deepEqual(d.header[k], long[k], k);
    // refused
    for (const bad of ["R1:abc", "", undefined, `${px}"`, `${px}\\`, `${px}\n`, `${px}Ж`]) assert.throws(() => encodeFilmRecord(h, /** @type {any} */ (bad)), RangeError, String(bad).slice(-3));
    assert.throws(() => encodeFilmRecord({ ...h, v: 2 }, px), RangeError);
    assert.throws(() => encodeFilmRecord({ ...h, w: 121 }, px), RangeError);
    failsWith(decodeStoreFrame(JSON.stringify({ v: 1, h: { ...h, w: 121 }, px })), /size/, "a header of another size");
});

test("frameFormat names a stored frame's format by its prefix: W1, R1, F1; anything else null, never a throw", () => {
    const hd = typicalHeader(), words = new Uint32Array(4800).fill(SKY_WORD);
    assert.deepEqual([encodeStoreFrameW1(hd, words), encodeStoreFrame(hd, words), encodeFilmRecord(PHOTO.films[0].h, PHOTO.films[0].px)].map(frameFormat), ["W1", "R1", "F1"]);
    for (const x of ['{"v":1,"px":"F2:abc"}', '{"v":1}', '{"v":1,"px":5}', "null", "5", "{", "", undefined, null]) assert.equal(frameFormat(x), null, String(x));
});
