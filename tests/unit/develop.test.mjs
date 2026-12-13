// src/behavior_pack/scripts/core/develop.js — run: node --test tests/unit/develop.test.mjs
// Spec §9 (development, processes, simple tier), §14 (develop: golden checksums per process; b = L/15 with no daylight
// factor and the higher floor where S is always 0; the block-lit tint only where L > S; B/W uses GREY32 only; IR
// monotonic in heat; negative = inverse; rows sliced in any chunking give the same result).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    PROCESSES, PROCESS_SECTION, FACE_SHADE, FLOOR, FLOOR_SKYLESS, GAMMA, IR_HEAT, IR_FOLIAGE, IR_EMISSIVE, NIGHT_GRAIN,
    PAL16_SUBSETS, SIMPLE_W,
    develop, prepareDevelop, developRows, developPixel, pixelColor, brightness, nightBrightness, irLevel, hash32,
    simpleTier, simpleSize, boxWeights, pal16Pairs, nearestPal16, simpleSourceColor, isProcess,
} from "../../src/behavior_pack/scripts/core/develop.js";
import {
    packPixel, hazeWord, depthCode, depthDistance, KIND_SKY, KIND_HAZE, KIND_BLOCK, KIND_ENTITY,
    FACE_UP, FACE_NS, FACE_EW, FACE_DOWN, FLAG_FOLIAGE, FLAG_EMISSIVE, FLAG_WATER, FLAG_GLASS,
} from "../../src/behavior_pack/scripts/core/pixel.js";
import { PROCESS_RANGES, encodeP1, decodeP1 } from "../../src/behavior_pack/scripts/core/codec.js";
import { skyEnv, fogFraction } from "../../src/behavior_pack/scripts/core/sky.js";
import { DISPLAY256, PAL16 } from "../../src/behavior_pack/scripts/data/palettes_v1.js";

// ── fixtures ─────────────────────────────────────────────────────────────────────────────────────────────────────────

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
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

/**
 * The synthetic golden scene: sky over a haze line, a grass field darkening to the right (its right half block-lit,
 * L > S), a stone wall with N/S and E/W faces under a down-facing overhang, a cow (entity, body heat), a lava pool
 * (emissive, hot), torch-lit planks with a torch (light source), water seen through glass, far hills in the haze.
 */
function scene(w = 80, h = 60) {
    const out = new Uint32Array(w * h);
    const horizon = Math.floor(h * 0.42);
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

/** Any valid word (sky and haze canonical). */
function randomWord(r) {
    const kind = Math.floor(r() * 4);
    if (kind === KIND_SKY) return 0;
    if (kind === KIND_HAZE) return hazeWord(Math.floor(r() * 32));
    return packPixel({
        kind, albedo: Math.floor(r() * 256), L: Math.floor(r() * 16), S: Math.floor(r() * 16), heat: Math.floor(r() * 8),
        face: Math.floor(r() * 4), depth: Math.floor(r() * 32), flags: Math.floor(r() * 16),
    });
}
const randomFrame = (seed, w = 80, h = 60) => {
    const r = rng(seed);
    return Uint32Array.from({ length: w * h }, () => randomWord(r));
};

const HEADERS = {
    noon: { v: 1, w: 80, h: 60, dim: "minecraft:overworld", biome: "minecraft:plains", tod: 6000, wx: "clear", moon: 0, uw: 0, yaw: 0, pitch: -20, vfov: 70, tick: 1234 },
    sunset: { v: 1, w: 80, h: 60, dim: "minecraft:overworld", biome: "minecraft:plains", tod: 12100, wx: "clear", moon: 0, uw: 0, yaw: 90, pitch: -15, vfov: 50.05, tick: 99 },
    rainNight: { v: 1, w: 80, h: 60, dim: "minecraft:overworld", biome: "minecraft:forest", tod: 18000, wx: "rain", moon: 2, uw: 0, yaw: -45, pitch: -60, vfov: 38.59, tick: 777 },
    nether: { v: 1, w: 80, h: 60, dim: "minecraft:nether", biome: "minecraft:crimson_forest", tod: 6000, wx: "clear", moon: 0, uw: 0, yaw: 10, pitch: 0, vfov: 70, tick: 5 },
    underwater: { v: 1, w: 80, h: 60, dim: "minecraft:overworld", biome: "minecraft:ocean", tod: 3000, wx: "clear", moon: 0, uw: 1, yaw: 180, pitch: 10, vfov: 70, tick: 42 },
};

/** A near block word (no haze) with the given fields. */
const nearBlock = (p) => packPixel({ kind: KIND_BLOCK, albedo: 8, L: 15, S: 15, heat: 2, face: FACE_UP, depth: 0, flags: 0, ...p });
/** Develops one word as a 1-pixel-wide context (any position: x = y = 0). */
function one(word, header, process) {
    const ctx = prepareDevelop({ ...header, w: 80, h: 60 }, process);
    return developPixel(ctx, word, 0, 0, [0, 0, 0]);
}
function color(word, header = HEADERS.noon) {
    const ctx = prepareDevelop(header, "color");
    const out = [0, 0, 0];
    pixelColor(ctx, word, 0, 0, out);
    return out;
}

// ── golden checksums ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * SHA-256 of develop(scene(), header, process). Snapshots are final (decision 21): a change here changes every new
 * snapshot's picture, so re-record these only on purpose (print them with GOLDEN=1).
 * Re-recorded 2026-12-12 (review): rainNight — rain no longer shortens the haze range (weather only colours the sky,
 * §6 step 2); underwater — no second water fog over blocks (the capture already mixed the water in, §6).
 */
const GOLDEN = {
    noon: {
        color: "626e10ee46b40eebf0b94e46b3721725c3a483c87d8698041381ef2b9f7f5f09",
        bw: "c4bb35ca5e3923ecc4bbeedbc741503d0257fb8f2ac7a35c35034be8c263c8ed",
        night: "8aaa3a69b8647345779243d1c325db9fce7f84330bf67481962b638a851a381d",
        ir: "f7bfc35f2eaee3de5719833afc5da072b3ce20cab0dc9623fd82c7927565d4ba",
        negative: "cc4f59b887e241354e0c2a9970b1e99a9c1310327237a004c149c7150ab5bcb7",
    },
    sunset: {
        color: "37a566c8d6332870b3f81977988e5a532f407deec0dacb68e157ccee866a3bfc",
        bw: "d7ea41ddb603e3cff4fed67b1b24ca5fc116c24c0ecd31c5c7caca02ce3278ac",
        night: "cd5a17bd586f07e6b85e32eb5594d5200cbd6b9bcce213d7be13ebec2b4aae3b",
        ir: "f7bfc35f2eaee3de5719833afc5da072b3ce20cab0dc9623fd82c7927565d4ba",
        negative: "f4fb1acc084af5fc96459c1a9c8d4b1736929c5c56c6abcb510e6c2b6fbf1b72",
    },
    rainNight: {
        color: "125f98923e14c6fb07234b52f03ffd13b1588fdcc8434b9b9ecc7ed463f743f6",
        bw: "7c5d1a2fdfca49cd7d6b66ad6efef13f7b2b8958b37f3d195dc17739f76f4842",
        night: "f904d9533cdbb7717d3b6962033d7293f19135e2aa8d7155cab971187215df63",
        ir: "f7bfc35f2eaee3de5719833afc5da072b3ce20cab0dc9623fd82c7927565d4ba",
        negative: "5e5f84948e40acbbe484542ba1b88ea6082e5cdd767245a6227f34986bb876c0",
    },
    nether: {
        color: "ef19c50e009f9e977c98fbf924a696054530a602ff5b00bac661fa5d5df5688a",
        bw: "f07977aa6f08a58d7fa34eba191e4e38b798945e8f591a7953650f5b7a80aee4",
        night: "bec1f4122e00605530d7fe349d230e7ca1f8d35a8f9a11a70c4e5d96917e77da",
        ir: "f7bfc35f2eaee3de5719833afc5da072b3ce20cab0dc9623fd82c7927565d4ba",
        negative: "2b5923e2f91c71e933adef00852e43ab5259941a78fb58f1dabdfed662dea23c",
    },
    underwater: {
        color: "3c5b2d0d697cdc4c630dfccf5c50256fa15620ecd29d1fd9f29556f79a6dd786",
        bw: "19de3f30ccda0728d123b23aa871328bd0efabe6dc7f666926949cab5b378701",
        night: "f89e159f9f266ae55a39b46aeebba7f7993045fc904d5b63cd7476529df95fd8",
        ir: "f7bfc35f2eaee3de5719833afc5da072b3ce20cab0dc9623fd82c7927565d4ba",
        negative: "24616f2c39b7871babb7fc8d7b22bbf2e2c2c2b4941f628a0a71ef0e2fb5ecb1",
    },
};

test("golden checksums per process on the synthetic scene (five skies)", () => {
    const words = scene();
    /** @type {Record<string, Record<string, string>>} */
    const got = {};
    for (const [name, hd] of Object.entries(HEADERS)) {
        got[name] = {};
        for (const p of PROCESSES) got[name][p] = sha(develop(words, hd, p));
    }
    if (process.env.GOLDEN) console.log(JSON.stringify(got, null, 4));
    assert.deepEqual(got, GOLDEN);
});

test("the golden scene's processes differ from each other and from sky to sky", () => {
    const words = scene();
    const seen = new Set();
    for (const hd of Object.values(HEADERS)) for (const p of PROCESSES) seen.add(sha(develop(words, hd, p)));
    // IR doesn't depend on the sky, the light or the weather: one IR picture for all five headers
    assert.equal(seen.size, Object.keys(HEADERS).length * (PROCESSES.length - 1) + 1);
});

// ── ranges and the codec ────────────────────────────────────────────────────────────────────────────────────────────

test("processes and their DISPLAY256 sections match the codec's ranges", () => {
    assert.deepEqual([...PROCESSES], ["color", "bw", "night", "ir", "negative"]);
    for (const p of PROCESSES) {
        const [start, n] = PROCESS_SECTION[p];
        assert.deepEqual([start, start + n - 1], [...PROCESS_RANGES[p]], p);
    }
    assert.ok(PROCESSES.every(isProcess));
    assert.ok(!isProcess("sepia") && !isProcess(undefined) && !isProcess("toString"));
});

test("every process stays inside its range on random words, and its pictures pass the P1 codec with that range", () => {
    for (let seed = 1; seed <= 4; seed++) {
        const words = randomFrame(seed);
        for (const hd of Object.values(HEADERS)) {
            for (const p of PROCESSES) {
                const out = develop(words, hd, p);
                const [lo, hi] = PROCESS_RANGES[p];
                for (let i = 0; i < out.length; i++) assert.ok(out[i] >= lo && out[i] <= hi, `${p} pixel ${i} = ${out[i]}`);
                if (seed === 1) {
                    const back = decodeP1(encodeP1(out, 80, 60, p), 80, 60, p);
                    assert.equal(back.ok, true, p);
                    assert.deepEqual(back.indices, out);
                }
            }
        }
    }
});

test("B/W uses GREY32 only, and its grey rises with the light", () => {
    const out = develop(randomFrame(9), HEADERS.rainNight, "bw");
    assert.ok(out.every((v) => v >= 128 && v <= 159));
    let prev = -1;
    for (let L = 0; L <= 15; L++) {
        const v = one(nearBlock({ L, S: L }), HEADERS.noon, "bw");
        assert.ok(v >= prev, `L ${L}`);
        prev = v;
    }
    assert.equal(one(nearBlock({ L: 15, S: 15 }), HEADERS.noon, "bw"), 159, "a white block in full light is white");
    assert.ok(one(packPixel({ kind: KIND_BLOCK, albedo: 0, L: 15, S: 15 }), HEADERS.noon, "bw") === 128, "albedo 0 is black");
});

test("negative = the inverse of B/W on AMBER32, pixel for pixel", () => {
    for (const [i, hd] of Object.values(HEADERS).entries()) {
        const words = i % 2 ? scene() : randomFrame(20 + i);
        const bw = develop(words, hd, "bw");
        const neg = develop(words, hd, "negative");
        for (let k = 0; k < bw.length; k++) assert.equal(neg[k] - 224, 31 - (bw[k] - 128), `pixel ${k}`);
    }
});

// ── brightness (F21: no daylight factor) ─────────────────────────────────────────────────────────────────────────────

test("brightness b = max(L/15, floor)^0.8: the floor is 0.06, and 0.12 where S is always 0 (Nether, End)", () => {
    assert.equal(FLOOR, 0.06);
    assert.equal(FLOOR_SKYLESS, 0.12);
    assert.equal(GAMMA, 0.8);
    for (let L = 0; L <= 15; L++) {
        assert.equal(brightness(L, false), Math.max(L / 15, 0.06) ** 0.8);
        assert.equal(brightness(L, true), Math.max(L / 15, 0.12) ** 0.8);
    }
    assert.equal(brightness(15, false), 1);
    assert.equal(brightness(0, false), 0.06 ** 0.8);
    // a pitch-black cell is lifted more in the Nether and the End than in the Overworld
    const dark = nearBlock({ L: 0, S: 0 });
    const ow = one(dark, HEADERS.noon, "bw"), nether = one(dark, HEADERS.nether, "bw");
    const end = one(dark, { ...HEADERS.nether, dim: "minecraft:the_end" }, "bw");
    assert.ok(nether > ow && end === nether, `${ow} ${nether} ${end}`);
    // above both floors the dimension changes nothing
    assert.equal(one(nearBlock({ L: 9, S: 0 }), HEADERS.noon, "bw"), one(nearBlock({ L: 9, S: 0 }), HEADERS.nether, "bw"));
});

test("no daylight factor: a lit block develops the same at noon, at midnight and in the rain (L already holds them)", () => {
    for (const L of [0, 3, 7, 11, 15]) {
        const w = nearBlock({ albedo: 15, L, S: L, face: FACE_NS });
        for (const p of PROCESSES) {
            const at = (hd) => one(w, hd, p);
            const ref = at(HEADERS.noon);
            assert.equal(at({ ...HEADERS.noon, tod: 18000 }), ref, `${p} L ${L} midnight`);
            assert.equal(at({ ...HEADERS.noon, tod: 12500, wx: "thunder" }), ref, `${p} L ${L} thunder`);
        }
    }
});

test("S only tells sky-lit from block-lit: a warm tint only where L > S, growing with L − S", () => {
    const sky = color(nearBlock({ L: 12, S: 12 }));
    const torch = color(nearBlock({ L: 12, S: 0 }));
    const half = color(nearBlock({ L: 12, S: 6 }));
    assert.equal(torch[0], sky[0], "red unchanged");
    assert.ok(torch[2] < half[2] && half[2] < sky[2], "blue drops with L − S");
    assert.ok(torch[1] < sky[1], "green drops a little");
    assert.ok(sky[2] - torch[2] > sky[1] - torch[1], "warmer, not just darker");
    // S ≥ L is sky light: no tint (S > L can't happen in the game, and is treated like S = L)
    assert.deepEqual(color(nearBlock({ L: 12, S: 15 })), sky);
    // the night process keeps block-lit cells bright
    assert.ok(one(nearBlock({ L: 12, S: 0 }), HEADERS.noon, "night") >= one(nearBlock({ L: 4, S: 4 }), HEADERS.noon, "night"));
});

test("face shade up 1.0, N/S 0.8, E/W 0.65, down 0.5; emissive = 1 whatever the light and face", () => {
    assert.deepEqual([...FACE_SHADE], [1, 0.8, 0.65, 0.5]);
    const up = color(nearBlock({ face: FACE_UP }))[1];
    assert.equal(up, 1);
    for (const [face, k] of [[FACE_NS, 0.8], [FACE_EW, 0.65], [FACE_DOWN, 0.5]]) {
        assert.ok(Math.abs(color(nearBlock({ face }))[1] - k) < 1e-12, `face ${face}`);
    }
    const lava = (p) => color(nearBlock({ albedo: 4, flags: FLAG_EMISSIVE, ...p }));
    const ref = lava({ L: 15, S: 15, face: FACE_UP });
    assert.deepEqual(ref, [1, 0, 0]);
    for (const L of [0, 7, 15]) for (const face of [FACE_UP, FACE_NS, FACE_EW, FACE_DOWN]) assert.deepEqual(lava({ L, S: 0, face }), ref);
});

test("haze: the colour moves toward the fog colour with depth, reaching it past fogEnd; haze words are the fog", () => {
    const env = skyEnv(HEADERS.noon);
    const fog = env.fog.map((c) => c / 255);
    const dist = (c) => Math.hypot(c[0] - fog[0], c[1] - fog[1], c[2] - fog[2]);
    let prev = Infinity;
    for (let dc = 0; dc <= 31; dc++) {
        const c = color(nearBlock({ albedo: 29, L: 15, S: 15, depth: dc }));
        const d = dist(c);
        assert.ok(d <= prev + 1e-12, `dc ${dc}`);
        prev = d;
        if (fogFraction(env, depthDistance(dc)) === 0) assert.deepEqual(c, color(nearBlock({ albedo: 29, L: 15, S: 15, depth: 0 })), `dc ${dc} is before the haze`);
    }
    assert.ok(depthDistance(31) > env.fogEnd);
    assert.ok(prev < 1e-9, "the far end is the fog colour");
    assert.deepEqual(color(hazeWord(7)), fog);
    assert.deepEqual(color(hazeWord(31)), fog);
});

test("weather never moves the haze: a lit block short of the Overworld haze range develops the same in rain and thunder", () => {
    const start = skyEnv(HEADERS.noon).fogStart;
    const codes = [];
    for (let dc = 0; dc <= 31; dc++) if (depthDistance(dc) <= start) codes.push(dc);
    assert.ok(codes.some((dc) => depthDistance(dc) > 29), "covers the distances rain fog used to reach (> 29 blocks)");
    for (const dc of codes) {
        const w = nearBlock({ albedo: 1, L: 15, S: 15, depth: dc, flags: FLAG_FOLIAGE });
        for (const p of PROCESSES) {
            const ref = one(w, HEADERS.noon, p);
            assert.equal(one(w, { ...HEADERS.noon, wx: "rain" }, p), ref, `${p} dc ${dc} rain`);
            assert.equal(one(w, { ...HEADERS.noon, wx: "thunder" }, p), ref, `${p} dc ${dc} thunder`);
        }
    }
});

test("under water the capture already mixed the water in (§6): no second water tint on blocks, haze words are the water", () => {
    const dry = HEADERS.noon, wet = { ...HEADERS.noon, uw: 1 };
    const start = skyEnv(wet).fogStart;
    for (let dc = 0; dc <= 31 && depthDistance(dc) <= start; dc++) {
        for (const kind of [KIND_BLOCK, KIND_ENTITY]) {
            const w = packPixel({ kind, albedo: 2, L: 15, S: 15, heat: 2, face: FACE_UP, depth: dc, flags: FLAG_WATER });
            assert.deepEqual(color(w, wet), color(w, dry), `kind ${kind} dc ${dc}: same colour with uw`);
            for (const p of PROCESSES) assert.equal(one(w, wet, p), one(w, dry, p), `kind ${kind} dc ${dc} ${p}`);
        }
    }
    assert.ok(depthDistance(depthCode(8)) <= start, "the capture's full water mix (8 blocks) is well inside");
    const water = skyEnv(wet).fog.map((c) => c / 255);
    assert.deepEqual(color(hazeWord(9), wet), water, "unknown country under water is the water colour");
    assert.ok(water[2] > water[0]);
});

// ── night, IR ────────────────────────────────────────────────────────────────────────────────────────────────────────

test("night: b' = min(1, max(L/15, floor)^0.45·1.6) brightens the dark; the grain is bounded and seeded by the tick", () => {
    for (let L = 0; L <= 15; L++) {
        assert.equal(nightBrightness(L, false), Math.min(1, Math.max(L / 15, 0.06) ** 0.45 * 1.6));
        assert.ok(nightBrightness(L, false) >= brightness(L, false), `L ${L}`);
    }
    assert.equal(nightBrightness(15, false), 1);
    // a dim scene sits higher in NIGHT32 than in GREY32
    const dim = nearBlock({ albedo: 8, L: 3, S: 3 });
    assert.ok(one(dim, HEADERS.noon, "night") - 160 > one(dim, HEADERS.noon, "bw") - 128 + 5);
    // grain: a flat grey wall varies only by its grain, at most ±half the amplitude (±1.55 levels → a span ≤ 4)
    assert.equal(NIGHT_GRAIN, 0.1);
    const flat = develop(new Uint32Array(4800).fill(nearBlock({ albedo: 11, L: 6, S: 6 })), HEADERS.noon, "night");
    const lo = Math.min(...flat), hi = Math.max(...flat);
    assert.ok(hi - lo >= 2 && hi - lo <= 4, `grain span ${lo}…${hi}`);
    const words = scene();
    const a = develop(words, HEADERS.noon, "night");
    let moved = 0;
    const b = develop(words, { ...HEADERS.noon, tick: 1235 }, "night");
    for (let k = 0; k < a.length; k++) {
        assert.ok(Math.abs(a[k] - b[k]) <= 4, `pixel ${k}: grain is small`);
        if (a[k] !== b[k]) moved++;
    }
    assert.ok(moved > 100, `another tick, another grain (${moved} pixels moved)`);
    assert.deepEqual(develop(words, { ...HEADERS.noon }, "night"), a, "the same tick, the same grain");
});

test("hash32 is a deterministic 32-bit hash that spreads neighbours", () => {
    assert.equal(hash32(1, 2, 3), hash32(1, 2, 3));
    const seen = new Set();
    for (let y = 0; y < 60; y++) for (let x = 0; x < 80; x++) {
        const v = hash32(x, y, 1234);
        assert.ok(Number.isInteger(v) && v >= 0 && v < 2 ** 32);
        seen.add(v);
    }
    assert.equal(seen.size, 4800);
    let high = 0;
    for (let x = 0; x < 4800; x++) if (hash32(x, 0, 0) >= 2 ** 31) high++;
    assert.ok(high > 2200 && high < 2600, `balanced (${high})`);
});

test("IR is monotonic in heat: a hotter class is never cooler, whatever the flags, light, albedo or sky", () => {
    assert.equal(IR_FOLIAGE, 0.08);
    assert.equal(IR_EMISSIVE, 0.05);
    for (let h = 1; h <= 6; h++) assert.ok(IR_HEAT[h] - IR_HEAT[h - 1] > IR_FOLIAGE + IR_EMISSIVE + 1 / 31, `gap ${h - 1} → ${h}`);
    const r = rng(77);
    for (let n = 0; n < 300; n++) {
        const base = { kind: r() < 0.5 ? KIND_BLOCK : KIND_ENTITY, albedo: Math.floor(r() * 256), L: Math.floor(r() * 16), S: Math.floor(r() * 16), face: Math.floor(r() * 4), depth: Math.floor(r() * 32) };
        const hd = Object.values(HEADERS)[n % 5];
        let prevMax = -1;
        for (let heat = 0; heat <= 7; heat++) {
            const vals = [0, FLAG_FOLIAGE, FLAG_EMISSIVE, FLAG_FOLIAGE | FLAG_EMISSIVE, FLAG_WATER | FLAG_GLASS].map((flags) => one(packPixel({ ...base, heat, flags }), hd, "ir"));
            assert.ok(Math.min(...vals) >= prevMax, `heat ${heat}`);
            if (heat > 0 && heat < 7) assert.ok(Math.min(...vals) > prevMax, `heat ${heat} strictly hotter`);
            prevMax = Math.max(...vals);
            // light, albedo, depth and the sky don't matter
            assert.equal(one(packPixel({ ...base, heat, albedo: 0, L: 0, S: 0, depth: 31 }), HEADERS.noon, "ir"), one(packPixel({ ...base, heat }), hd, "ir"));
        }
    }
    assert.equal(irLevel(packPixel({ kind: KIND_BLOCK, heat: 3, flags: FLAG_FOLIAGE | FLAG_EMISSIVE })), IR_HEAT[3] + 0.08 + 0.05);
    assert.equal(one(0, HEADERS.noon, "ir"), 192, "sky is the coldest");
    assert.ok(one(hazeWord(31), HEADERS.noon, "ir") > 192);
    assert.equal(one(nearBlock({ heat: 6, flags: FLAG_EMISSIVE | FLAG_FOLIAGE }), HEADERS.noon, "ir"), 223, "hot + flags clamps to the top");
});

// ── sky pixels ───────────────────────────────────────────────────────────────────────────────────────────────────────

test("sky pixels follow the ray: looking up, the top row is the zenith side; the Nether's sky is uniform", () => {
    const sky = new Uint32Array(80 * 60);
    const ctx = prepareDevelop({ ...HEADERS.noon, pitch: -30 }, "bw");
    const top = developPixel(ctx, 0, 40, 0, [0, 0, 0]), bottom = developPixel(ctx, 0, 40, 59, [0, 0, 0]);
    assert.notEqual(top, bottom, "a gradient");
    const nether = develop(sky, HEADERS.nether, "color");
    assert.ok(new Set(nether).size <= 4, "one colour and its dither neighbours");
    const nbw = develop(sky, HEADERS.nether, "bw");
    assert.equal(new Set(nbw).size, 1);
    // the sun: looking straight up at noon the centre of the picture is the sun disc (near white)
    const up = prepareDevelop({ ...HEADERS.noon, pitch: -90 }, "bw");
    assert.ok(developPixel(up, 0, 40, 30, [0, 0, 0]) >= 157);
    const rain = prepareDevelop({ ...HEADERS.noon, pitch: -90, wx: "rain" }, "bw");
    assert.ok(developPixel(rain, 0, 40, 30, [0, 0, 0]) < 150, "rain hides the sun");
});

// ── row slicing and determinism ──────────────────────────────────────────────────────────────────────────────────────

test("rows sliced in any chunking give exactly the whole development", () => {
    const words = scene();
    const r = rng(5);
    for (const hd of Object.values(HEADERS)) {
        for (const p of PROCESSES) {
            const whole = develop(words, hd, p);
            // one shared context, random chunks
            const ctx = prepareDevelop(hd, p);
            const out = new Uint8Array(80 * 60);
            let y = 0;
            while (y < 60) y = developRows(ctx, words, out, y, y + 1 + Math.floor(r() * 9));
            assert.deepEqual(out, whole, `${p} shared context`);
            // a fresh context per chunk, chunks in reverse order
            const out2 = new Uint8Array(80 * 60);
            for (let y1 = 60; y1 > 0; y1 -= 7) developRows(prepareDevelop(hd, p), words, out2, Math.max(0, y1 - 7), y1);
            assert.deepEqual(out2, whole, `${p} fresh contexts, reversed`);
        }
    }
});

test("developRows clips to the frame and returns where to continue", () => {
    const words = scene();
    const ctx = prepareDevelop(HEADERS.noon, "bw");
    const out = new Uint8Array(4800);
    assert.equal(developRows(ctx, words, out, 0, 10), 10);
    assert.ok(out.subarray(800).every((v) => v === 0), "nothing past row 10");
    assert.equal(developRows(ctx, words, out, 55, 99), 60);
    assert.equal(developRows(ctx, words, out, -5, 3), 3);
    assert.equal(developRows(ctx, words, out, 70, 80), 70, "nothing to do past the end");
});

test("development is pure: the same input twice gives the same bytes and the input is not changed", () => {
    const words = randomFrame(3);
    const copy = words.slice();
    const hd = { ...HEADERS.sunset };
    const hdCopy = JSON.stringify(hd);
    for (const p of PROCESSES) assert.deepEqual(develop(words, hd, p), develop(Array.from(words), hd, p));
    assert.deepEqual(words, copy);
    assert.equal(JSON.stringify(hd), hdCopy);
});

test("96×43 frames develop too; bad input throws RangeError (a bug, never a damaged snapshot)", () => {
    const words = randomFrame(4, 96, 43);
    for (const p of PROCESSES) assert.equal(develop(words, { ...HEADERS.noon, w: 96, h: 43 }, p).length, 96 * 43);
    assert.throws(() => develop(scene(), HEADERS.noon, "sepia"), RangeError);
    assert.throws(() => develop(scene(), { ...HEADERS.noon, w: 0 }, "bw"), RangeError);
    assert.throws(() => develop(scene(), null, "bw"), RangeError);
    assert.throws(() => develop(new Uint32Array(10), HEADERS.noon, "bw"), RangeError);
    assert.throws(() => developRows(prepareDevelop(HEADERS.noon, "bw"), scene(), new Uint8Array(10), 0, 1), RangeError);
});

test("a header with only w and h develops with the defaults (Overworld noon, clear, level view)", () => {
    const words = scene();
    const bare = { w: 80, h: 60 };
    const full = { w: 80, h: 60, dim: "minecraft:overworld", tod: 6000, wx: "clear", moon: 0, uw: 0, yaw: 0, pitch: 0, vfov: 70, tick: 0 };
    for (const p of PROCESSES) assert.deepEqual(develop(words, bare, p), develop(words, full, p), p);
});

// ── simple tier ──────────────────────────────────────────────────────────────────────────────────────────────────────

test("simple tier size: 36×27 for 80×60 (spec §9), 36 wide keeping the aspect otherwise", () => {
    assert.equal(SIMPLE_W, 36);
    assert.deepEqual(simpleSize(80, 60), { w: 36, h: 27 });
    assert.deepEqual(simpleSize(96, 43), { w: 36, h: 16 });
});

test("box weights: an area filter — each target's weights sum to n/m and every source cell is used exactly once", () => {
    for (const [n, m] of [[80, 36], [60, 27], [43, 16], [96, 36], [10, 10], [7, 3]]) {
        const wts = boxWeights(n, m);
        assert.equal(wts.length, m);
        const used = new Float64Array(n);
        for (const cells of wts) {
            const sum = cells.reduce((s, [, w]) => s + w, 0);
            assert.ok(Math.abs(sum - n / m) < 1e-9, `${n}→${m}`);
            for (const [s, w] of cells) { assert.ok(s >= 0 && s < n && w > 0); used[s] += w; }
        }
        for (let s = 0; s < n; s++) assert.ok(Math.abs(used[s] - 1) < 1e-9, `${n}→${m} source ${s}`);
    }
});

test("simple tier uses only its process's PAL16 subset; a flat picture stays flat; negatives are inverted greys", () => {
    const words = scene();
    for (const hd of [HEADERS.noon, HEADERS.rainNight]) {
        for (const p of PROCESSES) {
            const st = simpleTier(develop(words, hd, p), 80, 60, p);
            assert.equal(st.pal.length, 36 * 27);
            const allowed = new Set(PAL16_SUBSETS[p]);
            for (const v of st.pal) assert.ok(allowed.has(v), `${p}: PAL16 ${v}`);
        }
    }
    for (const p of ["bw", "negative"]) assert.deepEqual([...PAL16_SUBSETS[p]], [0, 1, 2, 3, 4], "greys only");
    // flat pictures
    for (const [idx, p] of [[128, "bw"], [159, "bw"], [0, "color"], [127, "color"], [192, "ir"], [160, "night"]]) {
        const st = simpleTier(new Uint8Array(4800).fill(idx), 80, 60, p);
        const c = DISPLAY256[idx];
        const want = nearestPal16(c[0], c[1], c[2], PAL16_SUBSETS[p]);
        assert.ok(st.pal.every((v) => v === want), `${p} ${idx}`);
    }
    // a negative's darkest amber (224 = the brightest original) is black, its palest (255) white
    assert.deepEqual([...simpleSourceColor(224)], [0, 0, 0]);
    assert.deepEqual([...simpleSourceColor(255)], [255, 255, 255]);
    assert.ok(simpleTier(new Uint8Array(4800).fill(224), 80, 60, "negative").pal.every((v) => v === 0));
    assert.ok(simpleTier(new Uint8Array(4800).fill(255), 80, 60, "negative").pal.every((v) => v === 4));
    assert.throws(() => simpleTier(new Uint8Array(4800), 80, 60, "sepia"), RangeError);
    assert.throws(() => simpleTier(new Uint8Array(10), 80, 60, "bw"), RangeError);
});

test("simple tier averages areas: a left-black / right-white picture splits at the middle column", () => {
    const pic = new Uint8Array(4800);
    for (let y = 0; y < 60; y++) for (let x = 40; x < 80; x++) pic[y * 80 + x] = 159;
    for (let y = 0; y < 60; y++) for (let x = 0; x < 40; x++) pic[y * 80 + x] = 128;
    const st = simpleTier(pic, 80, 60, "bw");
    for (let y = 0; y < 27; y++) {
        for (let x = 0; x < 18; x++) assert.equal(st.pal[y * 36 + x], 0);
        for (let x = 18; x < 36; x++) assert.equal(st.pal[y * 36 + x], 4);
    }
});

test("pal16Pairs: top·16 + bottom, ceil(h/2) lines, an odd last row repeats itself as the bottom half (R3)", () => {
    const w = 3, h = 5;
    const pal = Uint8Array.from({ length: w * h }, (_, i) => (i * 7) % 16);
    const pairs = pal16Pairs(pal, w, h);
    assert.equal(pairs.length, w * 3);
    for (let l = 0; l < 3; l++) for (let x = 0; x < w; x++) {
        const top = pal[2 * l * w + x], bottom = 2 * l + 1 < h ? pal[(2 * l + 1) * w + x] : top;
        assert.equal(pairs[l * w + x], top * 16 + bottom);
    }
    // an even height has no repeated row: every line is two real rows
    const even = pal16Pairs(pal.subarray(0, 12), 3, 4);
    for (let l = 0; l < 2; l++) for (let x = 0; x < 3; x++) assert.equal(even[l * 3 + x], pal[2 * l * 3 + x] * 16 + pal[(2 * l + 1) * 3 + x]);
    const st = simpleTier(develop(scene(), HEADERS.noon, "color"), 80, 60, "color");
    const sp = pal16Pairs(st.pal, st.w, st.h);
    assert.equal(sp.length, 36 * 14, "14 lines × 36 (spec §9)");
    // row 27 doesn't exist: the last line is row 26 twice — never the black stripe retail R3 showed
    for (let x = 0; x < 36; x++) assert.equal(sp[13 * 36 + x], st.pal[26 * 36 + x] * 17, `column ${x}`);
    assert.ok([...sp.subarray(13 * 36)].some((v) => (v & 15) !== 0), "the scene's bottom row is not all black");
    assert.throws(() => pal16Pairs(new Uint8Array(5), 3, 2), RangeError);
});

test("PAL16 nearest picks exact palette colours and prefers the subset's earlier entry on a tie", () => {
    for (let i = 0; i < 16; i++) assert.equal(nearestPal16(PAL16[i][0], PAL16[i][1], PAL16[i][2], PAL16_SUBSETS.color), i);
    assert.equal(nearestPal16(255, 0, 0, PAL16_SUBSETS.bw), 1, "pure red → dark grey among greys");
    const a = PAL16[0], b = PAL16[4];
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    assert.equal(nearestPal16(mid[0], mid[1], mid[2], [4, 0]), 4);
});
