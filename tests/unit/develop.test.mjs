// src/behavior_pack/scripts/core/develop.js — run: node --test tests/unit/develop.test.mjs
// Spec §9 (development, processes), §14 (develop: golden checksums per process; b = L/15 — since 0.2.1 times the frame's
// light (dayLight: the retail game's by the time of day and the weather) — and the higher floor where S is always 0; the
// block-lit tint only where L > S; IR monotonic in heat; negative = inverse; rows
// sliced in any chunking give the same result); v0.2 (docs/v0.2-PLAN.md "P"): true colour on 16 perceptual levels per
// channel, no dither, B/W on 256 greys, negatives inverted per channel in true colour, any w×h.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    PROCESSES, PROCESS_SECTION, FACE_SHADE, FLOOR, FLOOR_SKYLESS, GAMMA, IR_HEAT, IR_FOLIAGE, IR_EMISSIVE,
    LEVELS, LEVEL_GAMMA, TC_GREY, TC_COUNT, TC_GLYPH_BASE, NIGHT_RAMP, IR_RAMP,
    develop, prepareDevelop, developRows, developPixel, pixelColor, brightness, nightBrightness, irLevel, isProcess,
    levelIndex, rgbCode, greyCode, codeColor, isTcCode, rampColor, nightLevel, TINT_TEXTURE, TINT_TEXTURE_V020, isTintedFoliage,
    FACE_SHADE_V020, MAP_TEXTURE, DEVELOP_V020, isMapTextured, textureColor, DAY_LIGHT, DAYLIGHT_GRASS, WEATHER_LIGHT,
    dayLight, openSkyLevel, lightFactors, FULL_DAY, WARM_TINT, HAZE_SKY_MAX_DY, bindFrame, groundOf, GROUND_REF_SHARE, GROUND_MIN_REFS, TERRAIN_EDGE,
} from "../../src/behavior_pack/scripts/core/develop.js";
import { ALBEDO_V1 } from "../../src/behavior_pack/scripts/data/albedo_v1.js";
import {
    packPixel, unpackPixel, hazeWord, depthCode, depthDistance, KIND_SKY, KIND_HAZE, KIND_BLOCK, KIND_ENTITY,
    FACE_UP, FACE_NS, FACE_EW, FACE_DOWN, FLAG_FOLIAGE, FLAG_EMISSIVE, FLAG_WATER, FLAG_GLASS,
} from "../../src/behavior_pack/scripts/core/pixel.js";
import { PROCESS_RANGES } from "../../src/behavior_pack/scripts/core/codec.js";
import { skyEnv, fogFraction, sunDirection, moonDirection, skyColorAt, inSquare } from "../../src/behavior_pack/scripts/core/sky.js";
import { kindOf } from "../../src/behavior_pack/scripts/core/pixel.js";
import { rayDir } from "../../src/behavior_pack/scripts/core/raymath.js";
import { captures } from "./captures.mjs";
import { RETAIL_BLOCKS, RETAIL_GROUND, RETAIL_RAIN_GROUND, dE76, mean } from "./retail_calib.mjs";
import { MATERIAL_BLOCKS, SKY_MIN_DY } from "../../src/behavior_pack/scripts/core/capture_plan.js";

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
/** SHA-256 of the codes as big-endian 16-bit values (platform-independent). @param {Uint16Array} codes */
function sha(codes) {
    const b = Buffer.alloc(2 * codes.length);
    for (let i = 0; i < codes.length; i++) b.writeUInt16BE(codes[i], 2 * i);
    return createHash("sha256").update(b).digest("hex");
}
/** Rec. 601 luma (0..255) of the colour a code shows. @param {number} code */
const lum = (code) => {
    const [r, g, b] = codeColor(code);
    return 0.299 * r + 0.587 * g + 0.114 * b;
};

/**
 * The synthetic golden scene: sky over a haze line, a grass field darkening to the right (its right half block-lit,
 * L > S), a stone wall with N/S and E/W faces under a down-facing overhang, a cow (entity, body heat), a lava pool
 * (emissive, hot), torch-lit planks with a torch (light source), water seen through glass, far hills in the haze.
 * Laid out on a 80×60 grid and scaled to w×h (the same scene at every capture size).
 */
function scene(w = 80, h = 60) {
    const out = new Uint32Array(w * h);
    const horizon = Math.floor(60 * 0.42);
    const block = (p) => packPixel({ kind: KIND_BLOCK, ...p });
    for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
        const x = Math.floor((px * 80) / w), y = Math.floor((py * 60) / h);
        let word;
        if (y < horizon - 1) word = packPixel({ kind: KIND_SKY });
        else if (y === horizon - 1) word = hazeWord(31);
        else {
            const L = Math.max(0, 15 - Math.floor(x / 8));
            const S = x < 40 ? L : Math.max(0, L - 6);
            word = block({ albedo: 1, L, S, heat: 3, face: FACE_UP, depth: depthCode(2 + (60 - y) * 1.6), flags: FLAG_FOLIAGE });
        }
        if (x >= 6 && x < 26 && y >= 14 && y < 40) word = block({ albedo: 11, L: 12, S: 12, heat: 2, face: x < 16 ? FACE_NS : FACE_EW, depth: depthCode(8) });
        if (x >= 6 && x < 26 && y >= 12 && y < 14) word = block({ albedo: 13, L: 8, S: 8, heat: 2, face: FACE_DOWN, depth: depthCode(8) });
        if (x >= 30 && x < 40 && y >= 30 && y < 42) word = packPixel({ kind: KIND_ENTITY, albedo: 200, L: 14, S: 14, heat: 4, face: x < 35 ? FACE_NS : FACE_EW, depth: depthCode(6) });
        if (x >= 44 && x < 60 && y >= 48 && y < 56) word = block({ albedo: 4, L: 15, S: 9, heat: 6, face: FACE_UP, depth: depthCode(5), flags: FLAG_EMISSIVE });
        if (x >= 62 && x < 74 && y >= 20 && y < 40) word = block({ albedo: 13, L: 13, S: 3, heat: 2, face: FACE_NS, depth: depthCode(10) });
        if (x >= 67 && x < 69 && y >= 16 && y < 20) word = block({ albedo: 18, L: 15, S: 3, heat: 5, face: FACE_NS, depth: depthCode(10), flags: FLAG_EMISSIVE });
        if (x < 20 && y >= 50) word = block({ albedo: 140, L: 11, S: 11, heat: 1, face: FACE_UP, depth: depthCode(4), flags: FLAG_WATER | FLAG_GLASS });
        if (y >= horizon && y < horizon + 4 && x >= 26) word = block({ albedo: 11, L: 15, S: 15, heat: 2, face: FACE_NS, depth: depthCode(60 + x) });
        out[py * w + px] = word;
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
 * SHA-256 of develop(scene(), header, process) (codes big-endian). Snapshots are final (decision 21): a change here
 * changes every new snapshot's picture, so re-record these only on purpose (print them with GOLDEN=1).
 * Re-recorded 2026-12-13 (v0.2): true colour on the perceptual levels, no dither, 256 greys, the night grain gone,
 * negatives inverted in true colour.
 * Re-recorded 2026-12-17 (the retail calibration of core/sky.js: the day sky's keyframes and gradient, the sun on the
 * celestial curve as a square with the game's halo, the rain's zenith and horizon): every Overworld sky moved — noon,
 * sunset, rainNight and underwater in colour, B/W and negative, rainNight's night too; IR (no sky) and the Nether (a
 * uniform sky) kept theirs, and so did the night pictures of the two day skies (the night curve saturates them).
 * TINT_TEXTURE moves none: the scene's grass is the GRASS map colour, no tint-ramp entry.
 * Re-recorded 2026-12-18 (v0.2.1: core/sky.js re-fitted to 310 retail poses — the sky by Minecraft's brightness, the sky
 * plane, the view offset, the sunrise tint by the view, rain and thunder greys, the 9.66° sun with its halo table, the
 * textured moon — and FOG_RANGES.overworld 76…112 instead of 48…104): every Overworld picture moved in colour, B/W and
 * negative; the night pictures too (the far hills of the scene left the haze); IR and the Nether kept theirs.
 * Re-recorded 2026-12-18 (the sky's fix pass: rain and thunder haze from 26 to 80 blocks, the game's rain fog, F106):
 * rainNight's colour, B/W, night and negative (its field at 26–80 blocks greys toward the rain horizon); the clear and
 * underwater pictures kept theirs (the additive moon and the underwater haze by the weather's light change none of them).
 * Re-recorded 2026-12-18 (v0.2.1, the retail calibration of the blocks: FACE_SHADE E/W 0.6 and MAP_TEXTURE — the scene's
 * stone wall (11, both side faces) and planks (13) take the game's texture colours, the wall's east/west half the game's
 * shade): every picture moved in colour, B/W, negative and night (luma); IR kept its own. The 0.2.0 checksums stay below
 * as GOLDEN_V020: DEVELOP_V020 must still give them (re-record both when core/sky.js changes the skies).
 * Re-recorded 2026-12-18 (integrate/v0.2.1: the merge of the sky re-fit and the blocks' calibration — each branch
 * recorded its goldens over the other's 0.2.0 half): GOLDEN = the blocks' texture colours and shades under the re-fitted
 * sky, every Overworld picture moved in colour, B/W, night and negative, the Nether kept the blocks' calibration's own
 * and IR its own; GOLDEN_V020 = 0.2.0's block colours under today's sky — exactly fix/v0.2-sky's GOLDEN (core/sky.js has
 * no 0.2.0 sky; DEVELOP_V020 develops the blocks as 0.2.0 did, byte for byte).
 * Re-recorded 2026-12-18 (the 0.2.1 fix round: the frame's light, dayLight — the game's light by the time of day and the
 * weather, F122): sunset (tod 12100) and rainNight in colour, B/W and negative (their lit blocks take the game's sunset and
 * rainy night); noon, the Nether and underwater (tod 3000) are full daylight and kept theirs, the night process and IR
 * keep develop's light alone, GOLDEN_V020 ({ dayLight: false }) is unchanged.
 */
const GOLDEN = {
    noon: {
        color: "d1631ad32ca49d0604c79991051d227bde4e005ebfd9a0aa73816ea5409a285e",
        bw: "d5cf7484255fd7361e831b983a3745a10704d168a1469f215e6565b099f2b5d6",
        night: "083cf3039b7476d3f35dde46a08e3d8fdad76330ff1b057747e53b19a0d7c089",
        ir: "3c2ce439ab1c834ef3d866924b76d44993cdf1dc1f820cc88329f0682796cf8d",
        negative: "208931c37b99b3699e2595a8d96e97551e269ffe4fbc941588ea8e99c7ba1aaa",
    },
    sunset: {
        color: "776ede77173fc381d4631ebd162b294fa5948ffda4c4eb290d2c3760781afd73",
        bw: "12ddc6d6ccf00c3b5042a85dfd9ad7c45dbb9db2b58e2da7f57518174b696c92",
        night: "083cf3039b7476d3f35dde46a08e3d8fdad76330ff1b057747e53b19a0d7c089",
        ir: "3c2ce439ab1c834ef3d866924b76d44993cdf1dc1f820cc88329f0682796cf8d",
        negative: "d66fe71e3076517aed70e70eb4542b4468b6820f83ae5a00ff40a181875263df",
    },
    rainNight: {
        color: "ef731ab8317eb482ee801f8a606f33f5a506002f0b0d0cc43f52dc2253b80778",
        bw: "e97218e763707d4d361d41acc211d8fc4961850b50a90f402c99b1fec91173c4",
        night: "e83190bd570cce8da82d95110f674e2340ad49f441b6c8d4f3bd2e617dcf8116",
        ir: "3c2ce439ab1c834ef3d866924b76d44993cdf1dc1f820cc88329f0682796cf8d",
        negative: "abcbde5a0c7491e3f57a98c4b25d06c00ca25fdd3bbe10fcb95dda9b6e7d51a4",
    },
    nether: {
        color: "68861104df969686f9511d27c359c244e7e6a4fcd13b563118d98d6a9d356c9c",
        bw: "1a11154ae0c1a98bcd4b085a60e7eda978464f4b2bf9099e3985372f0000ee5c",
        night: "8a05b02b37c79361c01b94b1968e77942c9a3762520a28b5bcbad6cdde1b0c3e",
        ir: "3c2ce439ab1c834ef3d866924b76d44993cdf1dc1f820cc88329f0682796cf8d",
        negative: "1b06524f843858e9152339beedb551e7c61a6d36371ce474028b18c00bd3d1c4",
    },
    underwater: {
        color: "71a449f4f59f39b66cee3af36262564a1acf48c20fbeee2bed84412dae70c2d6",
        bw: "bd04eebb9efe58e15799dab159e27fcae63e18d3b90c0f4b62c180a10521d4c0",
        night: "5b58d79f906b120470f583de99ae3fac0a51dd5c6529e4531ecb2d338f95dae9",
        ir: "3c2ce439ab1c834ef3d866924b76d44993cdf1dc1f820cc88329f0682796cf8d",
        negative: "676c7c17121f5f8ed4a110022f1cbf2b1a19496a6589e14b36bf3aee27cbcc4f",
    },
};
/** 0.2.0's block colours under today's sky (the checksums before the blocks' calibration): DEVELOP_V020 gives them. */
const GOLDEN_V020 = {
    noon: {
        color: "ca12e4515db6b9c5b64e629196901486e6f391168f9ba85f8c8b02d343a352f4",
        bw: "2e76befb4ccefe9790958f25ad81975e6de34e12b7cb9fefbec63be6b05aaa89",
        night: "ce54d3e5b4b056897eb62b2cb34357a9d1ddc363f43414b9f42f97d102c6fa80",
        ir: "3c2ce439ab1c834ef3d866924b76d44993cdf1dc1f820cc88329f0682796cf8d",
        negative: "c4bb6443c03ac51d4ea080a55deb98501c66eceaadf512ec403b6844a3eedae6",
    },
    sunset: {
        color: "74d36b3a2b5b36ce8d95c08f67db17d3ec625badfd0a86caeb4ed5d94d558200",
        bw: "ea39c2658f7dccea8d06af09b34ba510c0b9ca9ae649ea09c5120b04afeae67b",
        night: "ce54d3e5b4b056897eb62b2cb34357a9d1ddc363f43414b9f42f97d102c6fa80",
        ir: "3c2ce439ab1c834ef3d866924b76d44993cdf1dc1f820cc88329f0682796cf8d",
        negative: "38c0093bd569f8d5114b8c946f4cf04926c62e1976c30a00fe8866ddadba7dee",
    },
    rainNight: {
        color: "98e051d3b18709252ee39f3d567fd0c29e0a2bab50187144dad0f8bb04790e0c",
        bw: "08ce26d42f712b2eb3c5af27e765867c96f312cd58a8ae95a243c61f89155693",
        night: "c959058f3bd8b60bd48f6b34a2e1f42717fc6d05c3eb956c8897159b3a324e8d",
        ir: "3c2ce439ab1c834ef3d866924b76d44993cdf1dc1f820cc88329f0682796cf8d",
        negative: "8afb91285bbd7cc16b54be9270bdf2a2a8d09b43eb726d5031ddb84edd50c90f",
    },
    nether: {
        color: "7964903165250e9a433e2ff2687871e1bd56459ec3f9f82dc4a77a37f9004026",
        bw: "27889daa445123312ddb0c949792bc9ae0b4ed22d6e1ea526d4c2439c7c8f200",
        night: "9ffb948d93be2fc47dd3852882d1031a0d3bf746343e32a9de8c734efe34cd68",
        ir: "3c2ce439ab1c834ef3d866924b76d44993cdf1dc1f820cc88329f0682796cf8d",
        negative: "d1783678221cb519844a7d7ebdeb49f8ee056b539c90114c1857c977d58e2db1",
    },
    underwater: {
        color: "6721ba15c14669f47e44a65b96a1fcc928511e489876fa80e7ce8061a22ff8d6",
        bw: "4628f757a9f946ee9853e09eea6efee35a6fceb166d74a455fc932e2ff3f5714",
        night: "69d565665284f6780ee7c8703e48f778a3f916ad56288df5a3db6b4ee93fa65f",
        ir: "3c2ce439ab1c834ef3d866924b76d44993cdf1dc1f820cc88329f0682796cf8d",
        negative: "29555dabf587ee127a6124e265cc8139620493799f56b71ef3616fce87981d13",
    },
};

test("golden checksums per process on the synthetic scene (five skies) — and DEVELOP_V020 develops it with 0.2.0's block colours under today's sky", () => {
    const words = scene();
    /** @type {Record<string, Record<string, string>>} */
    const got = {}, v020 = {};
    for (const [name, hd] of Object.entries(HEADERS)) {
        got[name] = {};
        v020[name] = {};
        for (const p of PROCESSES) {
            got[name][p] = sha(develop(words, hd, p));
            v020[name][p] = sha(develop(words, hd, p, DEVELOP_V020));
        }
    }
    if (process.env.GOLDEN) console.log(JSON.stringify({ GOLDEN: got, GOLDEN_V020: v020 }, null, 4));
    assert.deepEqual(got, GOLDEN);
    assert.deepEqual(v020, GOLDEN_V020, "DEVELOP_V020 = 0.2.0's block colours under today's sky");
});

test("the golden scene's processes differ from each other and from sky to sky", () => {
    const words = scene();
    const seen = new Set();
    for (const hd of Object.values(HEADERS)) for (const p of PROCESSES) seen.add(sha(develop(words, hd, p)));
    // IR doesn't depend on the sky, the light or the weather: one IR picture for all five headers; the night curve
    // saturates both bright day skies (noon, sunset) and their fog, so those two night pictures are one too (v0.1 told
    // them apart only by the grain, seeded by the tick)
    assert.equal(sha(develop(words, HEADERS.noon, "night")), sha(develop(words, HEADERS.sunset, "night")));
    assert.equal(seen.size, Object.keys(HEADERS).length * (PROCESSES.length - 1) + 1 - 1);
});

// ── biome tints as the game draws them (retail calibration, 2026-12-17) ─────────────────────────────────────────────

test("TINT_TEXTURE: a biome-tinted block (foliage flag, an albedo of the tint ramp) develops at TINT_TEXTURE × its albedo per channel — the game's daylight grass over the grass's tint-ramp entry (0.519, 0.567, 0.5); 0.2.0's one factor TINT_TEXTURE_V020 0.55 (DEVELOP_V020) — and lands on the retail game's grass (82, 105, 51) to the level", () => {
    // the game's grass top in full daylight (RETAIL_GROUND, tods 1300 and 6000) over entry 86 (158, 186, 102)
    const day = RETAIL_GROUND.filter((r) => r[0] === "clear" && r[2] === 15 && (r[1] === 1300 || r[1] === 6000)).map((r) => /** @type {number[]} */ (r[3]));
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(TINT_TEXTURE[k] - mean(day.map((c) => c[k])) / ALBEDO_V1[86][k]) < 0.002, `channel ${k}: ${TINT_TEXTURE} for the daylight grass ${JSON.stringify(day)}`);
    assert.equal(TINT_TEXTURE_V020, 0.55);
    assert.ok(Object.isFrozen(TINT_TEXTURE) && TINT_TEXTURE.length === 3);
    // the grass block of the walk's scene: map_color tintedColor (146, 188, 88) → tint-ramp entry 86 (158, 186, 102)
    const grass = nearBlock({ albedo: 86, heat: 3, flags: FLAG_FOLIAGE });
    assert.deepEqual([...ALBEDO_V1[86]], [158, 186, 102]);
    assert.ok(isTintedFoliage(grass));
    const GAME = [82, 105, 51]; // retail Android 26.70, plains, tod 1300, L 15, the top face (CAP sk-020 and 091: 5,763 cells)
    assert.deepEqual(codeColor(one(grass, HEADERS.noon, "color")), GAME.map((v) => codeColor(rgbCode(v / 255, v / 255, v / 255))[0]),
        "the game's grass on the 16 levels");
    assert.deepEqual(codeColor(one(grass, HEADERS.noon, "color")), [81, 99, 49]);
    const c = color(grass);
    assert.ok(c.every((v, k) => Math.abs(v * 255 - ALBEDO_V1[86][k] * TINT_TEXTURE[k]) < 1e-9), "× TINT_TEXTURE per channel before the quantization");
    // 0.2.0's one factor (DEVELOP_V020): the same levels in full daylight, its red 5 units over the game's
    const v020 = prepareDevelop({ ...HEADERS.noon }, "color", DEVELOP_V020);
    assert.deepEqual(codeColor(developPixel(v020, grass, 0, 0, [0, 0, 0])), [81, 99, 49]);
    assert.deepEqual([...v020.tint], [0.55, 0.55, 0.55]);
    // v0.2 before the calibration (tintTexture 1): the tint itself, the pale khaki the walk saw (160, 182, 99)
    const ctx1 = prepareDevelop({ ...HEADERS.noon }, "color", { tintTexture: 1 });
    assert.deepEqual(codeColor(developPixel(ctx1, grass, 0, 0, [0, 0, 0])), [160, 182, 99]);
    // leaves (the plains oak's tint entry 104, which the biomeTints rule gives them, on a north face — and on an east/west
    // face, LEAF_FACES): green on the levels, on the green level of the game's north faces (39, 56, 16), red a level
    // below it (the trees green on every face, tests/unit/capture_rules.test.mjs)
    const oak = nearBlock({ albedo: 104, heat: 3, face: FACE_NS, flags: FLAG_FOLIAGE });
    assert.deepEqual([...ALBEDO_V1[104]], [53, 115, 40]);
    assert.deepEqual(codeColor(one(oak, HEADERS.noon, "color")), [23, 49, 12]);
    assert.equal(codeColor(one(oak, HEADERS.noon, "color"))[1], codeColor(rgbCode(39 / 255, 56 / 255, 16 / 255))[1], "the game's green level");
});

test("TINT_TEXTURE reaches only biome tints: no foliage flag, an albedo outside the tint ramp, entities, sky and haze develop as before; light, shade, warm tint and haze still apply on top; B/W and negative follow the colour, night its luma; IR not at all", () => {
    const base = { L: 15, S: 15, heat: 3, face: FACE_UP, depth: 0 };
    const cases = [
        [nearBlock({ ...base, albedo: 86, flags: 0 }), false, "a tint-ramp entry without the flag (the add-on's own blocks use some as plain colours)"],
        [nearBlock({ ...base, albedo: 7, flags: FLAG_FOLIAGE }), false, "foliage in a map colour (flowers, crops: PLANT)"],
        [nearBlock({ ...base, albedo: 63, flags: FLAG_FOLIAGE }), false, "just below the ramp"],
        [nearBlock({ ...base, albedo: 128, flags: FLAG_FOLIAGE | FLAG_GLASS }), false, "the water ramp, just above it (grass through a tinting glass can land there)"],
        [packPixel({ kind: KIND_ENTITY, ...base, albedo: 86, flags: FLAG_FOLIAGE }), false, "an entity"],
        [nearBlock({ ...base, albedo: 64, flags: FLAG_FOLIAGE }), true, "the ramp's first entry"],
        [nearBlock({ ...base, albedo: 127, flags: FLAG_FOLIAGE | FLAG_GLASS }), true, "its last, seen through glass (a glass multiplies: the factor is still right)"],
        [nearBlock({ ...base, albedo: 100, flags: FLAG_FOLIAGE | FLAG_WATER }), false, "seen through water: a mix of the block and the water, no tint"],
        [nearBlock({ ...base, albedo: 127, flags: FLAG_FOLIAGE | FLAG_WATER | FLAG_GLASS }), false, "seen through water and glass"],
    ];
    for (const [w, tinted, what] of cases) {
        assert.equal(isTintedFoliage(w), tinted, what);
        for (const p of ["color", "bw", "negative", "night", "ir"]) {
            const plain = developPixel(prepareDevelop(HEADERS.noon, p, { tintTexture: 1 }), w, 0, 0, [0, 0, 0]);
            const now = one(w, HEADERS.noon, p);
            if (!tinted || p === "ir") assert.equal(now, plain, `${what}: ${p} as before`);
            else assert.notEqual(now, plain, `${what}: ${p} darker`);
        }
    }
    assert.equal(isTintedFoliage(0), false, "sky");
    assert.equal(isTintedFoliage(hazeWord(20)), false, "haze");
    // on top of the factor: brightness, face shade, the block-lit tint and the haze — the same pipeline
    const tinted = (p) => nearBlock({ albedo: 100, heat: 3, flags: FLAG_FOLIAGE, ...p });
    const k = (p) => color(tinted(p));
    const ref = k({});
    const dim = k({ L: 6, S: 6 }), side = k({ face: FACE_EW }), warm = k({ L: 15, S: 5 });
    for (let c = 0; c < 3; c++) {
        assert.ok(Math.abs(dim[c] - ref[c] * brightness(6, false)) < 1e-9);
        assert.ok(Math.abs(side[c] - ref[c] * FACE_SHADE[2]) < 1e-9);
    }
    assert.ok(warm[2] < ref[2] && warm[0] === ref[0], "the warm tint where L > S");
    const env = skyEnv(HEADERS.noon), far = k({ depth: depthCode((env.fogStart + env.fogEnd) / 2) });
    assert.ok(Math.abs(far[0] - (ref[0] + (env.fog[0] / 255 - ref[0]) * fogFraction(env, depthDistance(depthCode((env.fogStart + env.fogEnd) / 2))))) < 1e-9, "haze over the darkened colour");
    // night: the luma of the albedo × the factor per channel
    const nctx = prepareDevelop(HEADERS.noon, "night"), nctx1 = prepareDevelop(HEADERS.noon, "night", { tintTexture: 1 });
    const lumaOf = (/** @type {readonly number[]} */ c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    const ratio = lumaOf(ALBEDO_V1[100].map((v, ch) => v * TINT_TEXTURE[ch])) / lumaOf(ALBEDO_V1[100]);
    assert.ok(Math.abs(nightLevel(nctx, tinted({}), 0, 0, [0, 0, 0]) - ratio * nightLevel(nctx1, tinted({}), 0, 0, [0, 0, 0])) < 1e-9);
    // the factor is per context: one number for all three channels, three numbers, else the default
    assert.equal(prepareDevelop(HEADERS.noon, "color", { tintTexture: Number.NaN }).tint, TINT_TEXTURE);
    assert.equal(prepareDevelop(HEADERS.noon, "color", { tintTexture: [0.5, 0.5] }).tint, TINT_TEXTURE);
    assert.equal(prepareDevelop(HEADERS.noon, "color", { tintTexture: [0.5, Number.NaN, 0.5] }).tint, TINT_TEXTURE);
    assert.equal(prepareDevelop(HEADERS.noon, "color").tint, TINT_TEXTURE);
    assert.deepEqual([...prepareDevelop(HEADERS.noon, "color", { tintTexture: 1 }).tint], [1, 1, 1]);
    assert.deepEqual([...prepareDevelop(HEADERS.noon, "color", { tintTexture: [0.5, 0.6, 0.7] }).tint], [0.5, 0.6, 0.7]);
});

test("TINT_TEXTURE per channel with the frame's light against the game's ground (RETAIL_GROUND, RETAIL_RAIN_GROUND; F121, F122): near the photographer the plains grass develops on the game's own levels in every condition measured — full daylight, sunset, dusk, night, rain and thunder — where 0.2.0's development (one factor, develop's light alone) was off by up to ΔE76 15 at dusk; in settled rain by day it fogs through the game's levels by depth code (0.2.0's red flipped a level early at 26–40 blocks: its red on the 65/81 midpoint)", () => {
    const grassAt = (/** @type {any} */ h, /** @type {number} */ L, /** @type {number} */ depth, /** @type {any} */ opts) =>
        codeColor(developPixel(prepareDevelop({ ...HEADERS.noon, ...h, w: 1, h: 1 }, "color", opts), packPixel({ kind: KIND_BLOCK, albedo: 86, L, S: L, heat: 3, face: FACE_UP, depth, flags: FLAG_FOLIAGE }), 0, 0, [0, 0, 0]));
    const onLevels = (/** @type {number[]} */ c) => codeColor(rgbCode(c[0] / 255, c[1] / 255, c[2] / 255));
    let worst020 = 0;
    for (const [wx, tod, L, game] of RETAIL_GROUND) {
        const now = grassAt({ wx, tod }, /** @type {number} */ (L), depthCode(5)), old = grassAt({ wx, tod }, /** @type {number} */ (L), depthCode(5), DEVELOP_V020);
        assert.deepEqual(now, onLevels(/** @type {number[]} */ (game)), `${wx} ${tod} L ${L}: the game's ${game} on the levels`);
        worst020 = Math.max(worst020, dE76(/** @type {number[]} */ (game), old));
    }
    assert.ok(worst020 > 12, `0.2.0's development was off by up to ${worst020.toFixed(1)} (the dusk)`);
    // the rain by day, by depth code: on the game's levels or within one level of it on one channel, red never above it
    let now = 0, old = 0, floor = 0, flips = 0;
    for (const [dc, game] of RETAIL_RAIN_GROUND) {
        const h = { wx: "rain", tod: 1300, yaw: -90, pitch: -8 };
        const a = grassAt(h, 12, /** @type {number} */ (dc)), b = grassAt(h, 12, /** @type {number} */ (dc), DEVELOP_V020), g = onLevels(/** @type {number[]} */ (game));
        now += dE76(/** @type {number[]} */ (game), a); old += dE76(/** @type {number[]} */ (game), b); floor += dE76(/** @type {number[]} */ (game), g);
        if (b[0] > g[0]) flips++;
        assert.ok(a[0] <= g[0], `depth code ${dc}: today's red ${a} on or under the game's level ${g}`);
    }
    const n = RETAIL_RAIN_GROUND.length;
    assert.ok(now / n < floor / n + 0.5 && old / n > now / n + 1.5 && flips >= 2, `the rain by depth: ΔE76 ${(old / n).toFixed(2)} → ${(now / n).toFixed(2)} (floor ${(floor / n).toFixed(2)}), 0.2.0's red flips ${flips}`);
});

test("TINT_TEXTURE leaves a word seen through water as the capture mixed it: every tint-ramp albedo with the water flag develops as with tintTexture 1 in every process — so grass under swamp water no longer drops to 0.55 only where the mix lands in the tint ramp (and jumps back at the depth where it leaves it), and a pond's grass under blue water is not left as the one undarkened tint", () => {
    for (let a = 64; a < 128; a++) {
        for (const flags of [FLAG_FOLIAGE | FLAG_WATER, FLAG_FOLIAGE | FLAG_WATER | FLAG_GLASS]) {
            const w = nearBlock({ albedo: a, heat: 3, flags });
            assert.equal(isTintedFoliage(w), false, `albedo ${a} flags ${flags}`);
            for (const p of ["color", "bw", "negative", "night"]) {
                const plain = developPixel(prepareDevelop(HEADERS.noon, p, { tintTexture: 1 }), w, 0, 0, [0, 0, 0]);
                assert.equal(one(w, HEADERS.noon, p), plain, `albedo ${a} flags ${flags}: ${p} as the capture mixed it`);
            }
        }
        // the same albedo out of the water is darkened: the flag alone decides
        assert.ok(isTintedFoliage(nearBlock({ albedo: a, heat: 3, flags: FLAG_FOLIAGE })));
    }
});

// ── the blocks' texture colours (retail calibration, 2026-12-18) ─────────────────────────────────────────────────────

/**
 * The blocks each MAP_TEXTURE factor is the mean texture colour of (RETAIL_BLOCKS: "id" every face, "id:top" its top,
 * "id:side" its sides — a top as measured, a north/south face ÷ 0.8, an east/west one ÷ 0.6, each side face counted
 * twice, as measured: north and south, east and west).
 */
const MAP_TEXTURE_MEMBERS = Object.freeze({
    2: ["sand:top", "sandstone"], 5: ["packed_ice"], 11: ["stone", "cobblestone", "stone_bricks", "andesite", "gravel"],
    13: ["oak_planks", "oak_log:top", "bookshelf:top"], 16: ["magenta_wool", "magenta_concrete"],
    17: ["light_blue_wool", "light_blue_concrete"], 18: ["yellow_wool", "yellow_concrete"], 19: ["lime_wool", "lime_concrete"],
    21: ["gray_wool", "gray_concrete"], 22: ["light_gray_wool", "light_gray_concrete"], 23: ["cyan_wool", "cyan_concrete"],
    24: ["purple_wool", "purple_concrete"], 25: ["blue_wool", "blue_concrete"], 26: ["dark_oak_planks", "brown_wool", "brown_concrete"],
    27: ["green_wool", "green_concrete", "moss_block"], 31: ["diamond_block"], 32: ["lapis_block"], 33: ["emerald_block"],
    34: ["spruce_planks", "oak_log:side"], 59: ["deepslate"],
});
/** The texture samples of a member: [colour ÷ its shade, …]. @param {string} m */
function textureSamples(m) {
    const [id, part] = m.split(":");
    const b = RETAIL_BLOCKS[id];
    assert.ok(b, `${id} is a retail sample`);
    const out = [];
    if (part !== "side") out.push(b.top);
    if (part !== "top") {
        for (let i = 0; i < 2; i++) out.push(b.ns.map((v) => v / FACE_SHADE[FACE_NS]), b.ew.map((v) => v / FACE_SHADE[FACE_EW]));
    }
    return out;
}

test("MAP_TEXTURE: every factor is the mean texture colour of the retail blocks measured in its entry ÷ the entry's map colour (recomputed from RETAIL_BLOCKS); only these 20 map entries, three channels each", () => {
    assert.deepEqual(Object.keys(MAP_TEXTURE).map(Number).sort((a, b) => a - b), Object.keys(MAP_TEXTURE_MEMBERS).map(Number));
    assert.ok(Object.isFrozen(MAP_TEXTURE) && Object.values(MAP_TEXTURE).every(Object.isFrozen));
    for (const [e, members] of Object.entries(MAP_TEXTURE_MEMBERS)) {
        const entry = Number(e);
        assert.ok(entry >= 1 && entry < 62, `${e}: a map colour`);
        const samples = members.flatMap(textureSamples);
        const t = [0, 1, 2].map((k) => mean(samples.map((x) => x[k])));
        const want = ALBEDO_V1[entry].map((a, k) => (a > 0 ? t[k] / a : 1));
        const got = MAP_TEXTURE[entry];
        assert.equal(got.length, 3);
        for (let k = 0; k < 3; k++) assert.ok(Math.abs(got[k] - want[k]) < 0.003, `entry ${e} channel ${k}: ${got[k]} for ${want[k].toFixed(4)} (${members})`);
        for (const m of members) {
            const id = m.split(":")[0], part = m.split(":")[1];
            const stored = RETAIL_BLOCKS[id].e;
            const where = Array.isArray(stored) ? (part === "top" ? stored[0] : stored[1]) : stored;
            assert.equal(where, entry, `${m}: the 0.2.0 capture stores it as ${e}`);
        }
    }
});

test("MAP_TEXTURE + FACE_SHADE bring the retail blocks' colours nearer: over every face of every block measured in a listed entry, CIELAB ΔE76 on the 16 levels falls from 0.2.0's 12.1 to 5.2 on average (stone 4.5 → 1.6, lapis 33.7 → 4.8); none more than 2 worse — oak planks, the oak log's top and the bookshelf's (entry 13 brighter, the game's own colour, but on the 16 levels a shade off: 4.5 / 5.4 / 6.6 → 5.1 / 7.4 / 8.4) and brown wool (its entry shared with dark oak and brown concrete: 9.7 → 10.4) — and DEVELOP_V020 gives 0.2.0's colours", () => {
    const L15 = (/** @type {number} */ albedo, /** @type {number} */ face, /** @type {any} */ opts) => {
        const ctx = prepareDevelop(HEADERS.noon, "color", opts);
        return codeColor(developPixel(ctx, nearBlock({ albedo, face }), 0, 0, [0, 0, 0]));
    };
    const before = [], after = [];
    /** @type {Record<string, number[]>} */
    const perBlock = {};
    for (const [e, members] of Object.entries(MAP_TEXTURE_MEMBERS)) {
        for (const m of members) {
            const [id, part] = m.split(":");
            const b = RETAIL_BLOCKS[id];
            const faces = /** @type {[number, number[]][]} */ (part === "top" ? [[FACE_UP, b.top]] : part === "side" ? [[FACE_NS, b.ns], [FACE_EW, b.ew]] : [[FACE_UP, b.top], [FACE_NS, b.ns], [FACE_EW, b.ew]]);
            for (const [face, game] of faces) {
                const d0 = dE76(game, L15(Number(e), face, DEVELOP_V020)), d1 = dE76(game, L15(Number(e), face));
                before.push(d0);
                after.push(d1);
                (perBlock[m] ??= [0, 0, 0])[0] += d0;
                perBlock[m][1] += d1;
                perBlock[m][2]++;
            }
            // DEVELOP_V020: the map colour itself, the 0.2.0 face shades
            assert.deepEqual(L15(Number(e), FACE_EW, DEVELOP_V020), [...ALBEDO_V1[Number(e)]].map((v) => codeColor(rgbCode((v * 0.65) / 255, (v * 0.65) / 255, (v * 0.65) / 255))[0]));
        }
    }
    const m0 = mean(before), m1 = mean(after);
    assert.ok(Math.abs(m0 - 12.12) < 0.01 && Math.abs(m1 - 5.2) < 0.01, `ΔE76 ${m0.toFixed(2)} → ${m1.toFixed(2)}`);
    const worse = [];
    for (const [m, [a, b, n]] of Object.entries(perBlock)) {
        assert.ok(b / n <= a / n + 2, `${m}: ${(a / n).toFixed(1)} → ${(b / n).toFixed(1)}`);
        if (b > a) worse.push(m);
    }
    assert.deepEqual(worse.sort(), ["bookshelf:top", "brown_wool", "oak_log:top", "oak_planks"], "the only ones that lose on the levels");
    const at = (/** @type {string} */ m) => perBlock[m].slice(0, 2).map((v) => Math.round((v / perBlock[m][2]) * 10) / 10);
    assert.deepEqual([at("stone"), at("lapis_block")], [[4.5, 1.6], [33.7, 4.8]]);
});

test("FACE_SHADE + MAP_TEXTURE (and TINT_TEXTURE per channel) per face, on frames shot before 0.2.1 and developed now: of every measured block's top, north/south and east/west faces none loses more than 2 ΔE76 on the levels against 0.2.0's development but three east/west faces — diorite (entry 14 at 0.6 lands a level yellow, (160,160,139)), light blue concrete (17: the wool and concrete mean) and brown wool (26) — and the grass block's north/south side (stored in the green tint where the game shows dirt: TINT_TEXTURE per channel greens it a level) — and the capture's materials rule gives each of them an entry of its own in new frames (≤ 6.1); on the east/west shade only two map colours change between grey and tinted on the levels: 14 (quartz, diorite, birch bark, pale oak …: grey → the yellow cast) and 45 (a cyan cast → grey). Known and accepted (the release notes); a new loss fails here", () => {
    const L15 = (/** @type {number} */ albedo, /** @type {number} */ face, /** @type {number} */ flags, /** @type {any} */ opts) => {
        const ctx = prepareDevelop(HEADERS.noon, "color", opts);
        return codeColor(developPixel(ctx, nearBlock({ albedo, face, flags }), 0, 0, [0, 0, 0]));
    };
    const losses = [];
    for (const [id, b] of Object.entries(RETAIL_BLOCKS)) {
        const e = Array.isArray(b.e) ? b.e : [b.e, b.e], flags = b.foliage ? FLAG_FOLIAGE : 0;
        for (const [name, face, game, a] of /** @type {[string, number, number[], number][]} */ ([["top", FACE_UP, b.top, e[0]], ["N/S", FACE_NS, b.ns, e[1]], ["E/W", FACE_EW, b.ew, e[1]]])) {
            const d0 = dE76(game, L15(a, face, flags, DEVELOP_V020)), d1 = dE76(game, L15(a, face, flags, undefined));
            if (d1 > d0 + 2) losses.push(`${id} ${name}: ${d0.toFixed(1)} → ${d1.toFixed(1)}`);
        }
    }
    assert.deepEqual(losses.map((x) => x.split(":")[0]).sort(), ["brown_wool E/W", "diorite E/W", "grass_block N/S", "light_blue_concrete E/W"], losses.join("; "));
    for (const id of ["brown_wool", "diorite", "light_blue_concrete"]) {
        const fresh = dE76(RETAIL_BLOCKS[id].ew, L15(/** @type {number} */ (MATERIAL_BLOCKS[id][1]), FACE_EW, 0, undefined));
        assert.ok(fresh <= 5.6, `${id} E/W in a new frame: ${fresh.toFixed(1)}`);
    }
    const side = dE76(RETAIL_BLOCKS.grass_block.ns, L15(/** @type {number} */ (MATERIAL_BLOCKS.grass_block[1]), FACE_NS, 0, undefined));
    assert.ok(side <= 6.1, `the grass block's N/S side in a new frame (its dirt-like entry): ${side.toFixed(1)}`);
    const flips = [];
    for (let a = 1; a < 62; a++) {
        const n = L15(a, FACE_EW, 0, undefined), o = L15(a, FACE_EW, 0, DEVELOP_V020);
        if ((n[0] === n[1] && n[1] === n[2]) !== (o[0] === o[1] && o[1] === o[2])) flips.push(a);
    }
    assert.deepEqual(flips, [14, 45]);
    assert.deepEqual([L15(14, FACE_EW, 0, undefined), L15(14, FACE_EW, 0, DEVELOP_V020)], [[160, 160, 139], [160, 160, 160]]);
});

test("MAP_TEXTURE reaches block words of a listed map colour only: not emissive (lava, glowstone and torches share entries with lit blocks), not seen through water (a mix), not entities, not the ramps, not the unlisted map colours; behind glass yes (the block's own entry); light, shade, the warm tint and the haze still on top; B/W, negative and night follow, IR does not; textureColor is the colour develop draws at full light", () => {
    const base = { L: 15, S: 15, heat: 2, face: FACE_UP, depth: 0 };
    const cases = [
        [nearBlock({ ...base, albedo: 11 }), true, "stone"],
        [nearBlock({ ...base, albedo: 11, flags: FLAG_GLASS }), true, "stone behind a window"],
        [nearBlock({ ...base, albedo: 27, flags: FLAG_FOLIAGE }), true, "moss (foliage in a map colour)"],
        [nearBlock({ ...base, albedo: 2, flags: FLAG_EMISSIVE }), false, "glowstone (emissive, entry 2)"],
        [nearBlock({ ...base, albedo: 11, flags: FLAG_WATER }), false, "stone under water (the capture's mix)"],
        [packPixel({ kind: KIND_ENTITY, ...base, albedo: 11 }), false, "an entity of that colour"],
        [nearBlock({ ...base, albedo: 8 }), false, "white (snow: unlisted)"],
        [nearBlock({ ...base, albedo: 15 }), false, "orange (unlisted)"],
        [nearBlock({ ...base, albedo: 86, flags: FLAG_FOLIAGE }), false, "a biome tint (TINT_TEXTURE's)"],
        [nearBlock({ ...base, albedo: 150 }), false, "the water ramp"],
        [nearBlock({ ...base, albedo: 192 }), false, "a dye or mob colour"],
    ];
    for (const [w, textured, what] of cases) {
        assert.equal(isMapTextured(w), textured, what);
        // before the levels: the colour (colour, B/W and negative develop from it) and the night level
        const c0 = [0, 0, 0], c1 = [0, 0, 0];
        pixelColor(prepareDevelop(HEADERS.noon, "color", { mapTexture: null }), w, 0, 0, c0);
        pixelColor(prepareDevelop(HEADERS.noon, "color"), w, 0, 0, c1);
        const n0 = nightLevel(prepareDevelop(HEADERS.noon, "night", { mapTexture: null }), w, 0, 0, [0, 0, 0]);
        const n1 = nightLevel(prepareDevelop(HEADERS.noon, "night"), w, 0, 0, [0, 0, 0]);
        if (textured) assert.ok(c1.some((v, k) => Math.abs(v - c0[k]) > 1e-3) && Math.abs(n1 - n0) > 1e-4, `${what}: textured`);
        else assert.ok(c1.every((v, k) => v === c0[k]) && n1 === n0, `${what}: as without MAP_TEXTURE`);
        for (const p of ["color", "bw", "negative", "night", "ir"]) {
            const plain = developPixel(prepareDevelop(HEADERS.noon, p, { mapTexture: null }), w, 0, 0, [0, 0, 0]);
            if (!textured || p === "ir") assert.equal(one(w, HEADERS.noon, p), plain, `${what}: ${p} as without MAP_TEXTURE`);
        }
    }
    // on top of the factor: brightness, face shade, the warm tint, the haze
    const k = (/** @type {any} */ p) => color(nearBlock({ albedo: 11, ...p }));
    const ref = k({});
    assert.ok(ref.every((v, c) => Math.abs(v - (112 * MAP_TEXTURE[11][c]) / 255) < 1e-12), "stone × its factor");
    const dim = k({ L: 6, S: 6 }), side = k({ face: FACE_EW }), warm = k({ L: 15, S: 5 });
    for (let c = 0; c < 3; c++) {
        assert.ok(Math.abs(dim[c] - ref[c] * brightness(6, false)) < 1e-12);
        assert.ok(Math.abs(side[c] - ref[c] * FACE_SHADE[FACE_EW]) < 1e-12);
    }
    assert.ok(warm[2] < ref[2] && warm[0] === ref[0]);
    // night: the luma of the textured colour
    const nctx = prepareDevelop(HEADERS.noon, "night"), nctx0 = prepareDevelop(HEADERS.noon, "night", { mapTexture: null });
    const lumaOf = (/** @type {readonly number[]} */ c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    const ratio = lumaOf(ALBEDO_V1[11].map((v, c) => v * MAP_TEXTURE[11][c])) / lumaOf(ALBEDO_V1[11]);
    assert.ok(Math.abs(nightLevel(nctx, nearBlock({ albedo: 11 }), 0, 0, [0, 0, 0]) - ratio * nightLevel(nctx0, nearBlock({ albedo: 11 }), 0, 0, [0, 0, 0])) < 1e-12);
    // a bad option: none at all is null; an object is a table
    assert.equal(prepareDevelop(HEADERS.noon, "color", { mapTexture: null }).mapTexture, null);
    assert.equal(prepareDevelop(HEADERS.noon, "color").mapTexture, MAP_TEXTURE);
    assert.equal(prepareDevelop(HEADERS.noon, "color", { faceShade: [1, 2] }).faceShade, FACE_SHADE, "a malformed faceShade reads the default");
    // textureColor = the colour of a block word lit 15 on an up face, before the levels, for every albedo and flags
    for (let a = 0; a < 256; a++) {
        for (const flags of [0, FLAG_FOLIAGE, FLAG_EMISSIVE, FLAG_WATER, FLAG_GLASS, FLAG_FOLIAGE | FLAG_WATER, FLAG_FOLIAGE | FLAG_GLASS]) {
            const t = textureColor(a, flags), c = color(nearBlock({ albedo: a, flags }));
            for (let ch = 0; ch < 3; ch++) assert.ok(Math.abs(Math.min(255, t[ch]) / 255 - c[ch]) < 1e-9, `albedo ${a} flags ${flags} channel ${ch}`);
        }
    }
});

// ── true-colour codes ────────────────────────────────────────────────────────────────────────────────────────────────

test("LEVELS: 16 perceptual levels round(255·(k/15)^1.5), 0 to 255, denser in the darks than linear steps of 17", () => {
    assert.equal(LEVEL_GAMMA, 1.5);
    assert.deepEqual([...LEVELS], Array.from({ length: 16 }, (_, k) => Math.round(255 * (k / 15) ** 1.5)));
    assert.deepEqual([...LEVELS], [0, 4, 12, 23, 35, 49, 65, 81, 99, 119, 139, 160, 182, 206, 230, 255]);
    assert.ok(Object.isFrozen(LEVELS));
    for (let k = 1; k < 16; k++) assert.ok(LEVELS[k] > LEVELS[k - 1], `rising at ${k}`);
    // four levels below 25 (linear 12-bit has 0 and 17 only): the night scenes keep their hues
    assert.equal(LEVELS.filter((v) => v < 25).length, 4);
    assert.equal(TC_GREY, 4096);
    assert.equal(TC_COUNT, 4352);
    assert.equal(TC_GLYPH_BASE, 0xe200);
    assert.equal(TC_GLYPH_BASE + TC_GREY, 0xf200, "the greys run on into page F2");
});

test("levelIndex picks the nearest level (ties to the darker), clamps, and reads NaN as 0", () => {
    for (let v = 0; v <= 255; v++) {
        const k = levelIndex(v / 255);
        const d = Math.abs(LEVELS[k] - v);
        for (let j = 0; j < 16; j++) assert.ok(Math.abs(LEVELS[j] - v) > d || (Math.abs(LEVELS[j] - v) === d && j >= k), `${v}: ${k} vs ${j}`);
    }
    for (let k = 0; k < 16; k++) assert.equal(levelIndex(LEVELS[k] / 255), k, "a level is its own nearest");
    assert.equal(levelIndex(-1), 0);
    assert.equal(levelIndex(7), 15);
    assert.equal(levelIndex(NaN), 0);
    assert.equal(levelIndex(8 / 255), 1, "8 is equally far from 4 and 12: the darker");
});

test("rgbCode / greyCode / codeColor round-trip every code; isTcCode bounds the code space", () => {
    for (let c = 0; c < TC_GREY; c++) {
        const [r, g, b] = codeColor(c);
        assert.equal(rgbCode(r / 255, g / 255, b / 255), c, `code ${c}`);
    }
    for (let g = 0; g < 256; g++) {
        assert.equal(greyCode(g / 255), TC_GREY + g);
        assert.deepEqual(codeColor(TC_GREY + g), [g, g, g]);
    }
    assert.equal(greyCode(-3), TC_GREY);
    assert.equal(greyCode(2), TC_GREY + 255);
    assert.deepEqual(codeColor(0xfff), [255, 255, 255]);
    assert.deepEqual(codeColor(0x123), [LEVELS[1], LEVELS[2], LEVELS[3]]);
    for (const bad of [-1, TC_COUNT, 1.5, NaN, "1"]) {
        assert.equal(isTcCode(bad), false);
        assert.throws(() => codeColor(/** @type {any} */ (bad)), RangeError);
    }
    assert.ok(isTcCode(0) && isTcCode(TC_COUNT - 1));
});

test("every process writes TC codes: the colour processes rgb444 only, B/W greys only — on random words, every sky", () => {
    for (let seed = 1; seed <= 3; seed++) {
        const words = randomFrame(seed);
        for (const hd of Object.values(HEADERS)) {
            for (const p of PROCESSES) {
                const out = develop(words, hd, p);
                assert.ok(out instanceof Uint16Array);
                for (let i = 0; i < out.length; i++) {
                    assert.ok(p === "bw" ? out[i] >= TC_GREY && out[i] < TC_COUNT : out[i] < TC_GREY, `${p} pixel ${i} = ${out[i]}`);
                }
            }
        }
    }
    // the v0.1 sections stay what the P1 codec validates (old snapshots, the item icons)
    for (const p of PROCESSES) {
        const [start, n] = PROCESS_SECTION[p];
        assert.deepEqual([start, start + n - 1], [...PROCESS_RANGES[p]], p);
    }
    assert.ok(PROCESSES.every(isProcess));
    assert.ok(!isProcess("sepia") && !isProcess(undefined) && !isProcess("toString"));
});

test("colour = the pipeline's colour on the nearest perceptual level per channel: no dither, a flat wall is one code", () => {
    const words = scene();
    const ctx = prepareDevelop(HEADERS.noon, "color");
    const out = develop(words, HEADERS.noon, "color");
    const tmp = [0, 0, 0];
    for (let y = 0; y < 60; y++) for (let x = 0; x < 80; x++) {
        pixelColor(ctx, words[y * 80 + x], x, y, tmp);
        assert.equal(out[y * 80 + x], rgbCode(tmp[0], tmp[1], tmp[2]), `(${x}, ${y})`);
        const c = codeColor(out[y * 80 + x]);
        for (let k = 0; k < 3; k++) {
            const v = tmp[k] * 255, lv = levelIndex(tmp[k]);
            const gap = Math.max(lv > 0 ? LEVELS[lv] - LEVELS[lv - 1] : 0, lv < 15 ? LEVELS[lv + 1] - LEVELS[lv] : 0);
            assert.ok(Math.abs(c[k] - v) <= gap / 2 + 0.5, `(${x}, ${y}) channel ${k}: ${c[k]} for ${v}`);
        }
    }
    for (const p of PROCESSES) {
        const flat = develop(new Uint32Array(4800).fill(nearBlock({ albedo: 11, L: 6, S: 6 })), HEADERS.noon, p);
        assert.equal(new Set(flat).size, 1, `${p}: a flat wall has one colour (no dither, no grain)`);
    }
});

test("a dark scene keeps its hues: a dim brown wall stays brown (linear 12-bit levels made it olive or grey)", () => {
    // planks (albedo 13) at L 3: about (40, 30, 18) — linear 12-bit (0, 17, 34 …) gives (34, 34, 17), a neutral olive
    const c = color(nearBlock({ albedo: 13, L: 3, S: 3, face: FACE_NS }));
    const v = c.map((x) => x * 255);
    assert.ok(v[0] > v[1] && v[1] > v[2] && v[0] < 60, `a dim brown ${v.map((x) => x.toFixed(1))}`);
    const q = codeColor(one(nearBlock({ albedo: 13, L: 3, S: 3, face: FACE_NS }), HEADERS.noon, "color"));
    assert.ok(q[0] > q[1] && q[1] > q[2], `still red > green > blue: ${q}`);
    const linear = v.map((x) => 17 * Math.round(x / 17));
    assert.ok(!(linear[0] > linear[1] && linear[1] > linear[2]), `linear levels lose it: ${linear}`);
});

test("B/W: 256 greys of the Rec. 601 luminance, rising with the light; white in full light, black for albedo 0", () => {
    const out = develop(randomFrame(9), HEADERS.rainNight, "bw");
    assert.ok(out.every((v) => v >= TC_GREY && v < TC_COUNT));
    let prev = -1;
    for (let L = 0; L <= 15; L++) {
        const v = one(nearBlock({ L, S: L }), HEADERS.noon, "bw");
        assert.ok(v > prev, `L ${L}: a finer ramp than GREY32 (strictly rising)`);
        prev = v;
    }
    assert.equal(one(nearBlock({ L: 15, S: 15 }), HEADERS.noon, "bw"), TC_COUNT - 1, "a white block in full light is white");
    assert.equal(one(packPixel({ kind: KIND_BLOCK, albedo: 0, L: 15, S: 15 }), HEADERS.noon, "bw"), TC_GREY, "albedo 0 is black");
    // the scene uses far more than v0.1's 32 greys
    assert.ok(new Set(develop(scene(), HEADERS.sunset, "bw")).size > 32);
});

test("negative = the colour inverted per channel before quantizing (1 − v), pixel for pixel", () => {
    for (const [i, hd] of Object.values(HEADERS).entries()) {
        const words = i % 2 ? scene() : randomFrame(20 + i);
        const ctx = prepareDevelop(hd, "color");
        bindFrame(ctx, words); // the haze's ground reads the frame's columns
        const neg = develop(words, hd, "negative");
        const tmp = [0, 0, 0];
        for (let k = 0; k < words.length; k++) {
            pixelColor(ctx, words[k], k % 80, Math.floor(k / 80), tmp);
            assert.equal(neg[k], rgbCode(1 - tmp[0], 1 - tmp[1], 1 - tmp[2]), `pixel ${k}`);
        }
    }
    // black ↔ white, and a bright sky turns dark
    assert.equal(one(packPixel({ kind: KIND_BLOCK, albedo: 0, L: 15, S: 15 }), HEADERS.noon, "negative"), 0xfff);
    assert.equal(one(nearBlock({ L: 15, S: 15 }), HEADERS.noon, "negative"), 0);
    assert.ok(lum(one(0, HEADERS.noon, "negative")) < lum(one(0, HEADERS.noon, "color")));
});

// ── brightness (F21) and the frame's light (0.2.1: the game's by the time of day and the weather, F122) ───────────────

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

test("openSkyLevel: the light an open sky's surface reads is Minecraft's 15 − floor((1 − b·w)·11) — 15 / 12 / 10 by day clear / rain / thunder, 4 at night in every weather (F61), and at every DAY_LIGHT time the light the game's sky read there (calib-sky: 15 to tod 12000, 13, 12, 10 ×3, 9 ×3, 6, 4); morning and evening alike", () => {
    for (const tod of [750, 1300, 6000, 11250]) assert.deepEqual(["clear", "rain", "thunder"].map((wx) => openSkyLevel(tod, wx)), [15, 12, 10], `tod ${tod}`);
    for (const tod of [14000, 18000, 22000]) assert.deepEqual(["clear", "rain", "thunder"].map((wx) => openSkyLevel(tod, wx)), [4, 4, 4], `night ${tod}`);
    assert.deepEqual(DAY_LIGHT.map((r) => openSkyLevel(r[0], "clear")), [15, 15, 15, 15, 13, 12, 10, 10, 10, 9, 9, 9, 6, 4, 4]);
    for (const r of DAY_LIGHT) assert.equal(openSkyLevel(36000 - r[0], "clear"), openSkyLevel(r[0], "clear"), `the morning's ${36000 - r[0]}`);
    assert.deepEqual([openSkyLevel(12000, "rain"), openSkyLevel(12000, "thunder")], [12, 9], "the rain's and the thunder's sunset");
});

test("the frame's light (dayLight): full daylight (FULL_DAY, develop's light level alone as before) from tod 750 to 11250 in clear weather and in the Nether and the End; otherwise per channel the game's ground under the open sky (DAY_LIGHT by the sun's height, WEATHER_LIGHT) over b of the light that sky reads — a sky-lit block in the open develops to exactly the game's light, at sunrise and sunset dimmer at light 15, at dusk darker and greener-dimmed, at night bluer; the morning mirrors the evening; the night and IR processes and DEVELOP_V020 ({ dayLight: false }) keep develop's light alone", () => {
    for (const tod of [750, 1300, 6000, 9000, 11250]) assert.equal(dayLight({ tod, wx: "clear" }), FULL_DAY, `tod ${tod}`);
    assert.equal(dayLight({ dim: "minecraft:nether", tod: 18000, wx: "rain" }), FULL_DAY);
    assert.equal(dayLight({ dim: "minecraft:the_end", tod: 13000 }), FULL_DAY);
    assert.equal(dayLight({}), FULL_DAY, "a header without the fields: noon, clear");
    // the rows are the game's grass by the sun's height, falling with it (the night's flat), the first one full daylight
    assert.deepEqual([...DAY_LIGHT[0].slice(1)], [...DAYLIGHT_GRASS]);
    for (let k = 1; k < DAY_LIGHT.length; k++) {
        assert.ok(sunDirection(DAY_LIGHT[k][0]).y < sunDirection(DAY_LIGHT[k - 1][0]).y, `row ${k}: the sun lower`);
        for (let c = 1; c <= 3; c++) assert.ok(DAY_LIGHT[k][c] <= DAY_LIGHT[k - 1][c] + 1, `row ${k}: no brighter`);
    }
    /** An open-sky grass-like block at its frame's light: develop's colour (0..1) over the same block in full daylight. */
    const ratio = (/** @type {any} */ h) => {
        const L = openSkyLevel(h.tod, h.wx);
        const w = nearBlock({ albedo: 8, L, S: L, face: FACE_UP });
        const got = color(w, { ...HEADERS.noon, ...h }), full = color(nearBlock({ albedo: 8, face: FACE_UP }), HEADERS.noon);
        return got.map((v, k) => v / full[k]);
    };
    for (const r of DAY_LIGHT) {
        const got = ratio({ tod: r[0], wx: "clear" }), want = r.slice(1).map((v, k) => v / DAYLIGHT_GRASS[k]);
        assert.ok(got.every((v, k) => Math.abs(v - want[k]) < 1e-9), `tod ${r[0]}: ${got} for the game's ${want}`);
        const morning = ratio({ tod: (36000 - r[0]) % 24000, wx: "clear" });
        assert.ok(morning.every((v, k) => Math.abs(v - got[k]) < 1e-9), `the morning mirrors tod ${r[0]}`);
    }
    for (const wx of /** @type {const} */ (["rain", "thunder"])) {
        const got = ratio({ tod: 1300, wx }), want = WEATHER_LIGHT[wx].map((v, k) => v / DAYLIGHT_GRASS[k]);
        assert.ok(got.every((v, k) => Math.abs(v - want[k]) < 1e-9), `${wx} by day: ${got}`);
        const night = ratio({ tod: 18000, wx }), clearNight = ratio({ tod: 18000, wx: "clear" });
        assert.ok(night.every((v, k) => Math.abs(v - clearNight[k]) < 1e-9), `${wx} at night: the night's`);
    }
    // the game's rain and thunder sunsets (calib-sky: (56, 70.5, 38), (49, 60, 35)) within 1.5 levels per channel
    for (const [wx, game] of /** @type {const} */ ([["rain", [56, 70.5, 38]], ["thunder", [49, 60, 35]]])) {
        const got = ratio({ tod: 12000, wx }).map((v, k) => v * DAYLIGHT_GRASS[k]);
        assert.ok(got.every((v, k) => Math.abs(v - game[k]) <= 1.5), `${wx} at sunset ${got.map((v) => v.toFixed(1))}`);
    }
    // what the game shows: dusk greyer (green dims the most), night bluer
    const dusk = ratio({ tod: 13000, wx: "clear" }), night = ratio({ tod: 18000, wx: "clear" });
    assert.ok(dusk[1] < dusk[0] && dusk[1] < dusk[2] && night[2] > night[0] && night[2] > night[1]);
    // the night and IR processes and 0.2.0's development keep develop's light alone
    for (const L of [0, 4, 9, 15]) {
        const w = nearBlock({ albedo: 15, L, S: L, face: FACE_NS });
        for (const h of [{ tod: 18000 }, { tod: 13000 }, { tod: 12500, wx: "thunder" }]) {
            for (const p of /** @type {const} */ (["night", "ir"])) assert.equal(one(w, { ...HEADERS.noon, ...h }, p), one(w, HEADERS.noon, p), `${p} L ${L}`);
            const v020 = (/** @type {any} */ hd) => develop([w], { ...hd, w: 1, h: 1 }, "color", DEVELOP_V020)[0];
            assert.equal(v020({ ...HEADERS.noon, ...h }), v020(HEADERS.noon), `DEVELOP_V020 L ${L}`);
        }
    }
});

test("the frame's light and block light (lightFactors): a word lit by more than the sky (L > S) takes per channel the brighter of its block light (b(L), warm-tinted, as before) and the sky's share (b(S) × the frame's light) — a torch-lit block at night develops as at noon, the night's bluer sky shows only where it outshines a faint block light; FULL_DAY is exactly 0.2.0's b(L) and warm tint", () => {
    const out = [0, 0, 0];
    for (let L = 0; L <= 15; L++) for (let S = 0; S <= L; S++) {
        lightFactors(L, S, false, FULL_DAY, out);
        const b = brightness(L, false), t = L > S ? (L - S) / 15 : 0;
        assert.deepEqual(out, [0, 1, 2].map((c) => b * (1 + (WARM_TINT[c] - 1) * t)), `L ${L} S ${S}`);
    }
    const night = dayLight({ tod: 18000, wx: "clear" });
    // a torch beside a wall at night: the block light wins every channel — the noon colour
    const torch = nearBlock({ albedo: 13, L: 14, S: 4, face: FACE_NS });
    assert.equal(one(torch, { ...HEADERS.noon, tod: 18000 }, "color"), one(torch, HEADERS.noon, "color"));
    // one level of block light over the night sky: red and green from the block light, blue from the bluer sky
    lightFactors(5, 4, false, night, out);
    const b5 = brightness(5, false), b4 = brightness(4, false);
    assert.ok(Math.abs(out[0] - b5) < 1e-12 && Math.abs(out[2] - b4 * night[2]) < 1e-12 && b4 * night[2] > b5 * (1 + (WARM_TINT[2] - 1) / 15), JSON.stringify(out));
    // a sky-lit word at night: b(S) × the night's light
    lightFactors(4, 4, false, night, out);
    assert.ok(out.every((v, k) => Math.abs(v - b4 * night[k]) < 1e-12));
});

// The review of the fix round: the frame's light reached words the sky never lights — an unlit cave's stone (12, 12, 12)
// went (4, 4, 12) at sunrise and sunset and (4, 4, 4) at dusk, white wool (23, 23, 23) → (23, 23, 35) at night: 92 of 180
// block × face × time combinations (its kit/darkcave.mjs). The game's light at sky level 0 is its minimum and the time's
// factor scales the sky's light: a word with S 0 develops by its block light alone.
test("a word the sky does not reach (S = 0: a cave, a closed room — or a sky light the night took to 0) develops by its block light alone: unlit (L 0) and torch-lit (L 1–15) it is the same colour at every time of day and in every weather as at noon, in colour, B/W and negative — the frame's light (dayLight) scales only the sky's share", () => {
    const out = [0, 0, 0], ref = [0, 0, 0];
    const skies = [];
    for (const tod of [0, 750, 6000, 11500, 12000, 12500, 13000, 13500, 18000, 23000, 23500]) for (const wx of ["clear", "rain", "thunder"]) skies.push({ tod, wx });
    for (const sky of skies) {
        const day = dayLight(sky);
        for (let L = 0; L <= 15; L++) {
            lightFactors(L, 0, false, day, out);
            lightFactors(L, 0, false, FULL_DAY, ref);
            assert.deepEqual(out, ref, `L ${L} S 0 at tod ${sky.tod} ${sky.wx}`);
        }
    }
    let n = 0;
    for (const sky of skies) for (const albedo of [8, 10, 11, 13, 29]) for (const face of [FACE_UP, FACE_NS, FACE_EW]) for (const L of [0, 1, 2, 7, 14]) {
        const w = nearBlock({ albedo, L, S: 0, face });
        for (const p of ["color", "bw", "negative"]) assert.equal(one(w, { ...HEADERS.noon, ...sky }, p), one(w, HEADERS.noon, p), `albedo ${albedo} face ${face} L ${L} at tod ${sky.tod} ${sky.wx}: ${p}`);
        n++;
    }
    assert.equal(n, skies.length * 5 * 3 * 5);
    // the sky's share still follows the frame: one level of sky light at night is bluer than at noon
    const w1 = nearBlock({ albedo: 8, L: 1, S: 1 });
    assert.notEqual(one(w1, { ...HEADERS.noon, tod: 18000 }, "color"), one(w1, HEADERS.noon, "color"));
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
    assert.ok(lum(one(nearBlock({ L: 12, S: 0 }), HEADERS.noon, "night")) >= lum(one(nearBlock({ L: 4, S: 4 }), HEADERS.noon, "night")));
});

test("face shade of a BLOCK up 1.0, N/S 0.8, E/W 0.6, down 0.5 — the retail game's; entity words keep 0.2.0's E/W 0.65 (no mob was measured), and DEVELOP_V020 gives blocks 0.65 again; emissive = 1 whatever the light and face", () => {
    assert.deepEqual([...FACE_SHADE], [1, 0.8, 0.6, 0.5]);
    assert.deepEqual([...FACE_SHADE_V020], [1, 0.8, 0.65, 0.5]);
    // the retail ratios: the uniform opaque blocks' sides against their tops (luma; sand and red sand are shaded less:
    // core/capture_plan.js SAND_FACES) — the median north/south 0.80 and east/west 0.60
    const luma = (/** @type {number[]} */ c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    const ns = [], ew = [];
    for (const [id, b] of Object.entries(RETAIL_BLOCKS)) {
        if (b.mt || id === "sand" || id === "red_sand" || id === "packed_ice" || luma(b.top) < 30) continue;
        ns.push(luma(b.ns) / luma(b.top));
        ew.push(luma(b.ew) / luma(b.top));
    }
    const median = (/** @type {number[]} */ xs) => { const t = [...xs].sort((x, y) => x - y); return t[Math.floor(t.length / 2)]; };
    assert.ok(ns.length >= 55, `${ns.length} blocks`);
    assert.ok(Math.abs(median(ns) - FACE_SHADE[FACE_NS]) < 0.01 && Math.abs(median(ew) - FACE_SHADE[FACE_EW]) < 0.01, `retail N/S ${median(ns).toFixed(3)}, E/W ${median(ew).toFixed(3)}`);
    assert.ok(ew.every((r) => r > 0.57 && r < 0.63), "every one of them near 0.6 (0.65 is outside every one)");
    const up = color(nearBlock({ face: FACE_UP }))[1];
    assert.equal(up, 1);
    for (const [face, k] of [[FACE_NS, 0.8], [FACE_EW, 0.6], [FACE_DOWN, 0.5]]) {
        assert.ok(Math.abs(color(nearBlock({ face }))[1] - k) < 1e-12, `face ${face}`);
    }
    // entities: the 0.2.0 shades, whatever the options
    const mob = (/** @type {number} */ face) => packPixel({ kind: KIND_ENTITY, albedo: 192, L: 15, S: 15, heat: 4, face, depth: 0 });
    for (const [face, k] of [[FACE_UP, 1], [FACE_NS, 0.8], [FACE_EW, 0.65], [FACE_DOWN, 0.5]]) {
        const c = color(mob(face));
        assert.ok(Math.abs(c[1] - (235 / 255) * k) < 1e-12, `entity face ${face}`);
    }
    // DEVELOP_V020: a block's east/west face at 0.65 again
    const ctx = prepareDevelop(HEADERS.noon, "color", DEVELOP_V020), out = [0, 0, 0];
    pixelColor(ctx, nearBlock({ face: FACE_EW }), 0, 0, out);
    assert.ok(Math.abs(out[1] - 0.65) < 1e-12);
    const lava = (p) => color(nearBlock({ albedo: 4, flags: FLAG_EMISSIVE, ...p }));
    const ref = lava({ L: 15, S: 15, face: FACE_UP });
    assert.deepEqual(ref, [1, 0, 0]);
    for (const L of [0, 7, 15]) for (const face of [FACE_UP, FACE_NS, FACE_EW, FACE_DOWN]) assert.deepEqual(lava({ L, S: 0, face }), ref);
    assert.equal(one(nearBlock({ albedo: 4, flags: FLAG_EMISSIVE }), HEADERS.noon, "color"), 0xf00, "lava is pure red");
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
    assert.equal(one(hazeWord(31), HEADERS.noon, "color"), rgbCode(fog[0], fog[1], fog[2]));
});

test("rain and thunder bring the haze nearer, as the game's rain fog (F106): a lit block short of 26 blocks develops as at the camera in the same weather (no haze); from 26 blocks it moves toward the grey rain horizon, linearly, all of it from 80; at 26–76 blocks clear weather leaves it alone; under water the clear range in any weather", () => {
    const rain = { ...HEADERS.noon, wx: "rain" }, thunder = { ...HEADERS.noon, wx: "thunder" };
    const env = skyEnv(rain);
    assert.deepEqual([env.fogStart, env.fogEnd, skyEnv(thunder).fogStart, skyEnv(thunder).fogEnd], [26, 80, 26, 80]);
    const before = [], within = [];
    for (let dc = 0; dc <= 31; dc++) (depthDistance(dc) <= env.fogStart ? before : within).push(dc);
    assert.ok(before.some((dc) => depthDistance(dc) > 24) && within.length >= 7, "covers both sides of 26 blocks");
    for (const dc of before) {
        const w = nearBlock({ albedo: 1, L: 15, S: 15, depth: dc, flags: FLAG_FOLIAGE }), w0 = nearBlock({ albedo: 1, L: 15, S: 15, depth: 0, flags: FLAG_FOLIAGE });
        for (const p of PROCESSES) {
            assert.equal(one(w, HEADERS.noon, p), one(w0, HEADERS.noon, p), `${p} dc ${dc} clear`);
            assert.equal(one(w, rain, p), one(w0, rain, p), `${p} dc ${dc} rain`);
            assert.equal(one(w, thunder, p), one(w0, thunder, p), `${p} dc ${dc} thunder`);
        }
    }
    // farther: the near colour moved toward the rain's haze colour (its grey horizon) by the fog fraction
    const fog = env.fog.map((c) => c / 255), base = color(nearBlock({ albedo: 29, L: 12, S: 12, depth: 0 }), rain);
    assert.ok(fog[0] === fog[1] && fog[1] === fog[2] && Math.abs(fog[0] * 255 - 102) < 1e-9, `the rain's grey: ${env.fog}`);
    let prev = 0;
    for (const dc of within) {
        const f = fogFraction(env, depthDistance(dc)), got = color(nearBlock({ albedo: 29, L: 12, S: 12, depth: dc }), rain);
        assert.ok(got.every((v, k) => Math.abs(v - (base[k] + (fog[k] - base[k]) * f)) < 1e-12), `dc ${dc}: ${got}`);
        assert.ok(f > prev || f === 1, `dc ${dc}: hazier with the distance`);
        prev = f;
        if (depthDistance(dc) >= 80) assert.deepEqual(got, fog, `dc ${dc}: all grey from 80 blocks`);
        // clear weather leaves it alone out to 76 blocks (the game's clear fog)
        if (depthDistance(dc) <= 76) assert.equal(one(nearBlock({ albedo: 29, L: 15, S: 15, depth: dc }), HEADERS.noon, "color"), one(nearBlock({ albedo: 29, L: 15, S: 15, depth: 0 }), HEADERS.noon, "color"), `clear dc ${dc}`);
    }
    assert.ok(Math.abs(fogFraction(env, depthDistance(25)) - (depthDistance(25) - 26) / 54) < 1e-12, "46 blocks: 37 % of the way");
    // under water (the capture mixed the water in, §6): the clear range in rain and thunder too — 28–74 blocks unhazed
    for (const wx of ["rain", "thunder"]) {
        for (const dc of [22, 25, 28]) {
            const w = packPixel({ kind: KIND_BLOCK, albedo: 2, L: 12, S: 12, heat: 2, face: FACE_UP, depth: dc, flags: FLAG_WATER });
            const w0 = packPixel({ kind: KIND_BLOCK, albedo: 2, L: 12, S: 12, heat: 2, face: FACE_UP, depth: 0, flags: FLAG_WATER });
            for (const p of PROCESSES) assert.equal(one(w, { ...HEADERS.noon, uw: 1, wx }, p), one(w0, { ...HEADERS.noon, uw: 1, wx }, p), `${wx} under water dc ${dc} ${p}`);
            assert.notDeepEqual(color(w, { ...HEADERS.noon, wx }), color(w0, { ...HEADERS.noon, wx }), `${wx} with a dry eye dc ${dc}: hazed`);
        }
    }
});

// The 0.2.1 re-walk's skeptic: at dusk (tod 13000, the moon 3.5° up in the east) the picture cut the moon's lower third
// off with a flat haze band — the capture stores a clean miss at or below SKY_MIN_DY (2.87°) as haze, and develop drew
// haze as the fog colour. There the sky is the fog's colour: only the bodies and their halos differ.
test("haze just above the horizon (0 < dy ≤ HAZE_SKY_MAX_DY = the capture's SKY_MIN_DY) develops as the sky along its ray: a dusk moon 3.5° up whole over the capture's band of haze words — its texels where the fog was, the same colour as the sky elsewhere in the band; haze below the horizon is the fog; IR, an eye under water and a uniform sky keep the fog; developRows gives developPixel's codes", () => {
    assert.equal(HAZE_SKY_MAX_DY, SKY_MIN_DY);
    const W = 160, H = 120, tod = 13000, m = moonDirection(tod);
    assert.ok(Math.asin(m.y) * 180 / Math.PI > 3 && Math.asin(m.y) * 180 / Math.PI < 4, "the dusk moon 3–4° up");
    // facing the moon, a little above it
    const yaw = (Math.atan2(-m.x, m.z) * 180) / Math.PI, pitch = -((Math.asin(m.y) * 180) / Math.PI + 1);
    const header = { v: 1, w: W, h: H, dim: "minecraft:overworld", biome: "minecraft:plains", tod, wx: "clear", moon: 0, uw: 0, yaw, pitch, vfov: 60 };
    const ctx = prepareDevelop(header, "color");
    // the capture's words: sky above SKY_MIN_DY, haze below (a clean miss on a host at simulation distance 4)
    const words = new Uint32Array(W * H);
    let band = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const d = rayDir(ctx.cam, x, y);
        words[y * W + x] = d.y > SKY_MIN_DY ? 0 : hazeWord(28);
        if (d.y > 0 && d.y <= SKY_MIN_DY) band++;
    }
    assert.ok(band > 300, `${band} haze pixels in the band above the horizon`);
    const codes = develop(words, header, "color"), env = skyEnv(header), fogCode = rgbCode(env.fog[0] / 255, env.fog[1] / 255, env.fog[2] / 255);
    let moonInBand = 0, below = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const k = y * W + x, d = rayDir(ctx.cam, x, y);
        if (d.y > 0 && d.y <= SKY_MIN_DY) {
            const c = skyColorAt(env, d);
            assert.equal(codes[k], rgbCode(c[0] / 255, c[1] / 255, c[2] / 255), `pixel ${x},${y}: the sky along its ray`);
            if (codes[k] !== fogCode) moonInBand++;
        } else if (d.y <= 0) {
            assert.equal(codes[k], fogCode, `pixel ${x},${y} below the horizon: the fog`);
            below++;
        }
    }
    assert.ok(moonInBand >= 40 && below > 1000, `the moon's lower part over the band: ${moonInBand} pixels differ from the fog`);
    // the bands slice alike (developRows = developPixel)
    const ctx2 = prepareDevelop(header, "color"), tmp = [0, 0, 0];
    for (let k = 0; k < W * H; k += 37) assert.equal(developPixel(ctx2, words[k], k % W, Math.floor(k / W), tmp), codes[k]);
    // IR, an eye under water, the Nether: the haze stays the fog (one code for every haze word)
    for (const [p, h] of [["ir", header], ["color", { ...header, uw: 1 }], ["color", { ...header, dim: "minecraft:nether" }]]) {
        const got = develop(words, /** @type {any} */ (h), /** @type {any} */ (p));
        const hazeCodes = new Set(Array.from(words).map((w, k) => (kindOf(w) === KIND_HAZE ? got[k] : -1)).filter((c) => c >= 0));
        assert.equal(hazeCodes.size, 1, `${p} ${h.dim} uw ${h.uw}: ${[...hazeCodes]}`);
    }
    // the night process: the band's level is the sky's along its ray (the moon there), not the fog's (the levels: at the
    // ramp's top the codes of the moon and of the dusk's fog coincide)
    const nctx = prepareDevelop(header, "night"), fogY = (0.299 * env.fog[0] + 0.587 * env.fog[1] + 0.114 * env.fog[2]) / 255;
    const nightOf = (/** @type {number} */ y) => Math.min(1, Math.max(0, y) ** 0.45 * 1.6);
    let nightMoon = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const d = rayDir(ctx.cam, x, y);
        if (!(d.y > 0 && d.y <= SKY_MIN_DY)) continue;
        const c = skyColorAt(env, d), want = nightOf((0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255);
        const got = nightLevel(nctx, words[y * W + x], x, y, [0, 0, 0]);
        assert.ok(Math.abs(got - want) < 1e-12, `night ${x},${y}: the sky's level along its ray (${got}, ${want})`);
        if (Math.abs(got - nightOf(fogY)) > 1e-3) nightMoon++;
    }
    assert.ok(nightMoon >= 20, `the night process: ${nightMoon} band pixels of the moon`);
});

// The review of the fix round: the band drew EVERY haze word in it as the sky — also those of a frame whose scene unloaded
// before its rays were cast (F63: reach 0, all haze), whose middle then showed a strip of the sun's halo at sunset.
test("a haze word with no reach (depth code 0: the capture read nothing along its ray — a frame whose scene unloaded before its rays were cast, F63) stays the plain fog in the band above the horizon and below it: such a frame facing the setting sun is one colour, in colour and at night; beside resolved ground its ground does not reach it", () => {
    const W = 160, H = 120, tod = 12000, s = sunDirection(tod);
    const yaw = (Math.atan2(-s.x, s.z) * 180) / Math.PI, pitch = -((Math.asin(s.y) * 180) / Math.PI);
    const header = { v: 1, w: W, h: H, dim: "minecraft:overworld", biome: "minecraft:plains", tod, wx: "clear", moon: 0, uw: 0, yaw, pitch, vfov: 60 };
    const ctx = prepareDevelop(header, "color");
    let band = 0;
    for (let k = 0; k < W * H; k++) { const d = rayDir(ctx.cam, k % W, Math.floor(k / W)); if (d.y > 0 && d.y <= SKY_MIN_DY) band++; }
    assert.ok(band > 300, `${band} pixels in the band, the sun just above it`);
    const plain = new Uint32Array(W * H).fill(hazeWord(0));
    for (const p of ["color", "night", "bw"]) assert.equal(new Set(develop(plain, header, /** @type {any} */ (p))).size, 1, `${p}: one colour`);
    // the night process's levels too, at dusk facing the low moon (the codes of the moon and the fog coincide at the ramp's top)
    const m = moonDirection(13000), dusk = { ...header, tod: 13000, yaw: (Math.atan2(-m.x, m.z) * 180) / Math.PI, pitch: -((Math.asin(m.y) * 180) / Math.PI + 1) };
    const nctx = prepareDevelop(dusk, "night"), tmp = [0, 0, 0];
    for (let k = 0; k < W * H; k++) assert.equal(nightLevel(nctx, hazeWord(0), k % W, Math.floor(k / W), tmp), nctx.fogNight, `night level ${k}: the fog's`);
    // the same rays with a reach (the band's sky: the sun's halo) differ
    assert.ok(new Set(develop(new Uint32Array(W * H).fill(hazeWord(20)), header, "color")).size > 1, "with a reach the band shows the sky's halo");
    // below the horizon beside resolved ground: a word with no reach keeps the fog where one with a reach takes the ground
    const far = flatFrame({ ...FAR_BASE, tod: 6000, wx: "clear" }, 30, 60, (t) => grassTop(t)), env = skyEnv({ ...FAR_BASE, tod: 6000 });
    const mixed = Uint32Array.from(far.words, (w, k) => (kindOf(w) === KIND_HAZE && far.truth[k] > 0 && k % 2 === 0 ? hazeWord(0) : w));
    const codes = develop(mixed, { ...FAR_BASE, tod: 6000, wx: "clear" }, "color"), fogCode = rgbCode(env.fog[0] / 255, env.fog[1] / 255, env.fog[2] / 255);
    let none = 0, grounded = 0;
    for (let k = 0; k < W * H; k++) {
        if (kindOf(mixed[k]) !== KIND_HAZE || !(far.truth[k] > 0)) continue;
        if ((mixed[k] >>> 4 & 31) === 0) { assert.equal(codes[k], fogCode, `pixel ${k}: no reach, the fog`); none++; }
        else if (codes[k] !== fogCode) grounded++;
    }
    assert.ok(none > 1000 && grounded > 1000, `${none} without a reach, ${grounded} grounded`);
});

// The 0.2.1 re-walk: past the host's ticking range (simulation distance 4: the capture resolves 54–80 blocks) a view from
// height painted the full horizon colour where the game still shows its grass to 76 blocks and then its fog to 112 — a
// hard green / sky-blue edge, ΔE76 70 / 55 / 39 / 23 at 72–104 blocks from 30 up. The fix round drew each column's last
// top face there; its review and the re-walk on the client (F125) found the seams of each column's own depth code and the
// pillars of whatever stood at one column's edge: the frame's ground now — one height, its most common far top face.

/** A plains grass top `t` blocks out, lit (L, S). */
const grassTop = (/** @type {number} */ t, L = 15, S = L) => packPixel({ kind: KIND_BLOCK, albedo: 86, L, S, heat: 3, face: FACE_UP, depth: depthCode(t), flags: FLAG_FOLIAGE });
/**
 * A frame over flat ground `eye` blocks under the eye, resolved to `reach` blocks, as the capture stores it: sky above
 * SKY_MIN_DY, haze in the band and past the reach (its depth code the reach's), `top(t, k)` within it; `truth` the flat
 * ground's distance along every ray below the horizon (0 elsewhere).
 * @param {Record<string, any>} header @param {number} eye @param {number} reach @param {(t: number, k: number) => number} top
 */
function flatFrame(header, eye, reach, top) {
    const W = header.w, H = header.h, cam = prepareDevelop(header, "color").cam;
    const words = new Uint32Array(W * H), truth = new Float64Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const d = rayDir(cam, x, y), k = y * W + x;
        if (d.y > SKY_MIN_DY) words[k] = 0;
        else if (d.y >= 0) words[k] = hazeWord(depthCode(reach));
        else {
            const t = eye / -d.y;
            truth[k] = t;
            words[k] = t <= reach ? top(t, k) : hazeWord(depthCode(reach));
        }
    }
    return { words, truth };
}
/** The colour code of `word` (its depth left out) hazed at the distance t under a header — as develop hazes a word. */
function codeAt(/** @type {Record<string, any>} */ h, /** @type {number} */ word, /** @type {number} */ t) {
    const env = skyEnv(h), near0 = prepareDevelop({ ...h, w: 1, h: 1 }, "color"), lit = [0, 0, 0];
    pixelColor(near0, packPixel({ ...unpackPixel(word), depth: 0 }), 0, 0, lit);
    const f = fogFraction(env, t);
    return rgbCode(...lit.map((c, i) => c + (env.fog[i] / 255 - c) * f));
}
/** codeAt memoized per header and word, by the distance in 1/1000 of a block (the flat ground's true distances). */
function codesAt(/** @type {Record<string, any>} */ h, /** @type {number} */ word) {
    const memo = new Map();
    return (/** @type {number} */ t) => {
        const key = Math.round(t * 1000);
        let c = memo.get(key);
        if (c === undefined) memo.set(key, (c = codeAt(h, word, key / 1000)));
        return c;
    };
}
/** Distances within 1 % of a true one, in steps of 0.01 % (a level's edge can fall between coarser steps). */
const Q_NEAR = Object.freeze(Array.from({ length: 201 }, (_, i) => 0.99 + i * 0.0001));
const FAR_BASE = Object.freeze({ v: 1, w: 160, h: 120, dim: "minecraft:overworld", biome: "minecraft:plains", moon: 0, uw: 0, yaw: 0, pitch: 25, vfov: 60 });
const FAR_SKIES = Object.freeze([
    ["noon", { tod: 6000, wx: "clear" }], ["rain", { tod: 6000, wx: "rain" }], ["sunset", { tod: 12000, wx: "clear" }],
    ["dusk", { tod: 13000, wx: "clear" }], ["night", { tod: 18000, wx: "clear" }], ["rain at night", { tod: 18000, wx: "rain" }],
]);

test("haze below the horizon beyond the capture's reach takes the FRAME's ground (groundOf): from 30 blocks up over flat grass resolved to 60 blocks, every haze pixel below the horizon develops as the grass at its TRUE flat distance — the height the far top faces agree on (each votes for the heights its depth code allows: within a few tenths of a percent) — lit in the frame's light (noon, rain, sunset, dusk, night, rain at night) and hazed there: the grass as is to 76 blocks, fading into the fog to 112, in rain into the grey from 26; along every row no more colour steps than the true flat ground's (no column's own depth code: no seams); DEVELOP_V020 and IR keep the fog, the night process follows the ground, haze above the band never takes it", () => {
    const EYE = 30, REACH = 60, W = FAR_BASE.w, H = FAR_BASE.h;
    for (const [name, sky] of FAR_SKIES) {
        const h = { ...FAR_BASE, ...sky }, L = openSkyLevel(sky.tod, sky.wx), ground = grassTop(0, L);
        const { words, truth } = flatFrame(h, EYE, REACH, (t) => grassTop(t, L));
        // haze above the band too (a ray that threw or ran out of hops up there): never the ground
        const above = [];
        for (let k = 0; k < W * H && above.length < 40; k += 7) if (words[k] === 0) { words[k] = hazeWord(depthCode(REACH)); above.push(k); }
        assert.ok(above.length === 40, `${name}: haze above the band`);
        const codes = develop(words, h, "color"), v020 = develop(words, h, "color", DEVELOP_V020), env = skyEnv(h);
        const fogCode = rgbCode(env.fog[0] / 255, env.fog[1] / 255, env.fog[2] / 255), at = codesAt(h, ground);
        for (const k of above) assert.equal(codes[k], fogCode, `${name} pixel ${k} above the band: the fog`);
        let n = 0, same = 0, near = 0, fogBefore = 0, steps = 0, ideal = 0;
        for (let k = 0; k < W * H; k++) {
            if (kindOf(words[k]) !== KIND_HAZE || !(truth[k] > 0)) continue;
            n++;
            assert.equal(v020[k], fogCode, `${name} pixel ${k}: DEVELOP_V020 keeps the fog`);
            if (codes[k] === at(truth[k])) same++;
            else if (Q_NEAR.some((q) => at(truth[k] * q) === codes[k])) near++;
            if (name === "noon" && truth[k] < 76 && codes[k] === fogCode) fogBefore++;
            const x = k % W;
            if (x + 1 < W && kindOf(words[k + 1]) === KIND_HAZE && truth[k + 1] > 0) {
                if (codes[k] !== codes[k + 1]) steps++;
                if (at(truth[k]) !== at(truth[k + 1])) ideal++;
            }
        }
        assert.ok(n > 1500, `${name}: ${n} haze pixels below the horizon`);
        assert.ok(same + near === n && same >= 0.97 * n, `${name}: the grass at its true flat distance (${same} exact, ${near} within 1 %, of ${n})`);
        assert.equal(fogBefore, 0, "never the fog short of the clear fog's start");
        assert.ok(steps <= ideal + 8, `${name}: ${steps} colour steps along the rows of the far band, the true flat ground ${ideal}`);
        // the night process follows the ground; IR keeps the haze level
        if (name === "noon") {
            const night = develop(words, h, "night"), nightV020 = develop(words, h, "night", DEVELOP_V020);
            let differ = 0;
            for (let k = 0; k < W * H; k++) if (kindOf(words[k]) === KIND_HAZE && truth[k] > 0 && truth[k] < 76 && night[k] !== nightV020[k]) differ++;
            assert.ok(differ > 300, `the night process follows the ground: ${differ}`);
            const ir = develop(words, h, "ir");
            assert.equal(new Set(Array.from(words).map((w, k) => (kindOf(w) === KIND_HAZE ? ir[k] : -1)).filter((c) => c >= 0)).size, 1);
        }
    }
});

test("the frame's ground is the frame's own far ground, whatever stands at one column's edge (the review: pillars of a roof, a crown, a pond, a lava pool or a torch-lit patch at the reach's edge rose to the fog line): with them at the reach's edge every haze pixel below the horizon develops exactly as over the plain ground, by day and at night — the height only the ground's top faces agree on, the word the most common of them", () => {
    const EYE = 15, REACH = 56, W = FAR_BASE.w, H = FAR_BASE.h;
    for (const [name, sky] of [["noon", { tod: 6000, wx: "clear" }], ["night", { tod: 18000, wx: "clear" }]]) {
        const h = { ...FAR_BASE, ...sky, pitch: 12 }, L = openSkyLevel(sky.tod, sky.wx);
        const plain = flatFrame(h, EYE, REACH, (t) => grassTop(t, L));
        const cam = prepareDevelop(h, "color").cam;
        /** what stands at the edge of columns 0–139, by bands of 20 columns (the pond first: the first face of the frame that
         * agrees on the ground's height is the pond's): [name, word at the ray's distance t] */
        const things = [
            ["pond", (t) => packPixel({ kind: KIND_BLOCK, albedo: 136, L, S: L, heat: 2, face: FACE_UP, depth: depthCode(t), flags: FLAG_WATER })],
            ["roof", (t) => packPixel({ kind: KIND_BLOCK, albedo: 13, L, S: L, heat: 2, face: FACE_UP, depth: depthCode(t * (EYE - 4) / EYE) })],
            ["crown", (t) => packPixel({ kind: KIND_BLOCK, albedo: 100, L, S: L, heat: 3, face: FACE_UP, depth: depthCode(t * (EYE - 5) / EYE), flags: FLAG_FOLIAGE })],
            ["lava", (t) => packPixel({ kind: KIND_BLOCK, albedo: 4, L: 15, S: L, heat: 6, face: FACE_UP, depth: depthCode(t), flags: FLAG_EMISSIVE })],
            ["torch-lit grass", (t) => grassTop(t, 14, L)],
            ["cobblestone", (t) => packPixel({ kind: KIND_BLOCK, albedo: 11, L, S: L, heat: 2, face: FACE_UP, depth: depthCode(t * (EYE - 3) / EYE) })],
            ["dark oak crown", (t) => packPixel({ kind: KIND_BLOCK, albedo: 26, L: Math.max(0, L - 2), S: Math.max(0, L - 2), heat: 3, face: FACE_UP, depth: depthCode(t * (EYE - 6) / EYE), flags: FLAG_FOLIAGE })],
        ];
        const edge = new Uint32Array(plain.words);
        let placed = 0;
        for (let k = 0; k < W * H; k++) {
            const x = k % W, t = plain.truth[k];
            if (x >= 140 || !(t > REACH - 10 && t <= REACH)) continue;
            edge[k] = things[Math.floor(x / 20)][1](t);
            placed++;
        }
        assert.ok(placed > 300, `${name}: ${placed} pixels of things at the reach's edge`);
        const a = develop(plain.words, h, "color"), b = develop(edge, h, "color");
        let haze = 0;
        for (let k = 0; k < W * H; k++) {
            if (kindOf(plain.words[k]) !== KIND_HAZE || !(plain.truth[k] > 0)) continue;
            haze++;
            assert.equal(b[k], a[k], `${name} pixel ${k % W},${Math.floor(k / W)} (${things[Math.min(6, Math.floor((k % W) / 20))][0]}'s column): the frame's ground`);
        }
        assert.ok(haze > 2000, `${name}: ${haze} haze pixels below the horizon`);
        // the frame's ground: the grass at the eye's height (within the vote's step)
        const ctx = prepareDevelop(h, "color");
        bindFrame(ctx, edge);
        const g = ctx.ground;
        assert.ok(g !== null && g.word === grassTop(0, L) && Math.abs(g.h / EYE - 1) < 0.005, `${name}: ${JSON.stringify(g && { word: unpackPixel(g.word), h: g.h })}`);
        void cam;
    }
});

test("steep and straight-down views from above the capture's reach (the review): the haze all round the resolved ground takes the frame's ground at its flat distance — above, beside and below it alike (a column's own ground only reached the haze above it); a straight-down picture is symmetric", () => {
    for (const [eye, pitch] of [[85, 90], [80, 70]]) {
        const h = { ...FAR_BASE, tod: 6000, wx: "clear", pitch }, W = h.w, H = h.h;
        const { words, truth } = flatFrame(h, eye, 96, (t) => grassTop(t));
        const codes = develop(words, h, "color"), at = codesAt(h, grassTop(0));
        let n = 0, ok = 0, below = 0;
        for (let k = 0; k < W * H; k++) {
            if (kindOf(words[k]) !== KIND_HAZE || !(truth[k] > 0)) continue;
            n++;
            if (codes[k] === at(truth[k]) || Q_NEAR.some((q) => at(truth[k] * q) === codes[k])) ok++;
            // haze beside or below resolved ground in its own column (no top face under it in the picture)
            let under = false;
            for (let y = Math.floor(k / W) + 1; y < H && !under; y++) under = kindOf(words[y * W + (k % W)]) === KIND_BLOCK;
            if (!under) below++;
        }
        assert.ok(n > 1000 && ok === n, `${eye} up, pitch ${pitch}: ${ok} of ${n} haze pixels the ground at their flat distance`);
        assert.ok(below > 500, `${eye} up, pitch ${pitch}: ${below} haze pixels with no resolved ground under them in their column`);
        if (pitch === 90) for (let k = 0; k < W * H; k++) {
            const x = k % W, y = Math.floor(k / W);
            assert.equal(codes[k], codes[y * W + (W - 1 - x)], `pixel ${x},${y}: mirrored left-right`);
            assert.equal(codes[k], codes[(H - 1 - y) * W + x], `pixel ${x},${y}: mirrored up-down`);
        }
    }
});

test("the frame's ground is the FAR ground's: the photographer's own floor near the lens (a platform 1.5 under the eye filling the picture's lower part — more top faces than the far ground's, nearer than half the median haze reach) never sets its height or kind, nor do a few haze words that ran short (the median reach counts); with no kind the majority (grass, sand and dirt in bands of 40 / 30 / 30 %) the most common one is the ground", () => {
    const EYE = 30, REACH = 50, h = { ...FAR_BASE, tod: 6000, wx: "clear", pitch: 60 }, W = h.w, H = h.h;
    const cam = prepareDevelop(h, "color").cam;
    const words = new Uint32Array(W * H), truth = new Float64Array(W * H);
    let platform = 0, far = 0, short = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const k = y * W + x, d = rayDir(cam, x, y);
        if (y >= 50) {
            // the platform's top, 1.5 under the eye, out to where row 50 looks past its edge
            words[k] = packPixel({ kind: KIND_BLOCK, albedo: 13, L: 15, S: 15, heat: 2, face: FACE_UP, depth: depthCode(1.5 / -d.y) });
            platform++;
            continue;
        }
        const t = EYE / -d.y;
        truth[k] = t;
        if (t > REACH) {
            // past the reach; the first 40 such rays ran out at 3 blocks (a chunk edge beside the eye)
            words[k] = hazeWord(depthCode(short < 40 ? 3 : REACH));
            short++;
        } else {
            words[k] = packPixel({ kind: KIND_BLOCK, albedo: x < 64 ? 86 : x < 112 ? 2 : 10, L: 15, S: 15, heat: 3, face: FACE_UP, depth: depthCode(t), flags: x < 64 ? FLAG_FOLIAGE : 0 });
            if (t >= GROUND_REF_SHARE * depthDistance(depthCode(REACH))) far++;
        }
    }
    assert.ok(platform > far && far > 1000 && short > 500, `the platform's top faces ${platform}, the far ground's ${far}, haze ${short}`);
    const ctx = prepareDevelop(h, "color");
    bindFrame(ctx, words);
    const g = ctx.ground;
    assert.ok(g !== null && unpackPixel(g.word).albedo === 86 && Math.abs(g.h / EYE - 1) < 0.005, `the far ground: grass at ${EYE} under the eye — ${JSON.stringify(g && { ...unpackPixel(g.word), h: g.h })}`);
    // a haze word with no reach never takes it (groundOf)
    const kz = words.findIndex((w, k) => kindOf(w) === KIND_HAZE && unpackPixel(w).depth === depthCode(REACH));
    assert.ok(kz >= 0 && groundOf(ctx, words[kz], kz % W, Math.floor(kz / W)) !== null && groundOf(ctx, hazeWord(0), kz % W, Math.floor(kz / W)) === null, "no reach: no ground");
    // the night process at night (sky light 4: its curve is not develop's brightness): an unfogged far ground's level is
    // the ground word's own, hazed by nothing
    const atNight = { ...h, tod: 18000 }, dark = Uint32Array.from(words, (w) => (kindOf(w) === KIND_BLOCK ? packPixel({ ...unpackPixel(w), L: 4, S: 4 }) : w));
    const night = develop(dark, atNight, "night"), own = develop([grassTop(0, 4)], { ...atNight, w: 1, h: 1 }, "night")[0];
    let unfogged = 0;
    for (let k = 0; k < W * H; k++) if (kindOf(dark[k]) === KIND_HAZE && truth[k] > 0 && truth[k] < 70) { assert.equal(night[k], own, `night ${k}: the ground's own level`); unfogged++; }
    assert.ok(unfogged > 50, `${unfogged} unfogged far ground pixels`);
});

// The re-walk of the fix round (F126): with the sun 4.6° up the game draws its square's lower edge below the true horizon,
// down to the far terrain's edge (about 0.8° under the horizon at the eye's height) — the picture drew those rays as the
// ground. Past the render distance the game has no terrain: the sky along the ray.
test("past the terrain's edge (TERRAIN_EDGE, 112 blocks across the ground: the render distance) a haze pixel below the horizon is the sky along its ray: a low sun's lower edge under the true horizon, as the game draws it down to the far terrain's edge — nearer, the frame's fogged ground hides it; the fog's colour either way away from the bodies; the night process follows", () => {
    assert.equal(TERRAIN_EDGE, 112);
    const DEG = Math.PI / 180, elev = (/** @type {number} */ tod) => Math.asin(sunDirection(tod).y) / DEG;
    let tod = 12400;
    while (elev(tod) > 3) tod += 10;
    const s = sunDirection(tod), yaw = (Math.atan2(-s.x, s.z) * 180) / Math.PI;
    const h = { ...FAR_BASE, tod, wx: "clear", yaw, pitch: 1, vfov: 30 }, W = h.w, H = h.h, L = openSkyLevel(tod, "clear");
    const { words, truth } = flatFrame(h, 1.52, 56, (t) => grassTop(t, L));
    const codes = develop(words, h, "color"), night = develop(words, h, "night"), env = skyEnv(h), cam = prepareDevelop(h, "color").cam;
    const at = codesAt(h, grassTop(0, L));
    let sun = 0, past = 0, near = 0;
    for (let k = 0; k < W * H; k++) {
        if (kindOf(words[k]) !== KIND_HAZE || !(truth[k] > 0)) continue;
        const d = rayDir(cam, k % W, Math.floor(k / W)), across = truth[k] * Math.sqrt(1 - d.y * d.y);
        if (Math.abs(across / TERRAIN_EDGE - 1) < 0.01) continue; // the frame's height is the vote's, within its step
        if (across > TERRAIN_EDGE) {
            const c = skyColorAt(env, d), tmp = [0, 0, 0];
            assert.equal(codes[k], rgbCode(c[0] / 255, c[1] / 255, c[2] / 255), `pixel ${k % W},${Math.floor(k / W)}: the sky along its ray`);
            rampColor(NIGHT_RAMP, Math.min(1, ((0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255) ** 0.45 * 1.6), tmp);
            assert.equal(night[k], rgbCode(tmp[0], tmp[1], tmp[2]), "the night process: the sky's level");
            past++;
            if (inSquare(d, env.sun, env.sunHalf)) sun++;
        } else {
            assert.ok(codes[k] === at(truth[k]) || Q_NEAR.some((q) => at(truth[k] * q) === codes[k]), `pixel ${k % W},${Math.floor(k / W)}: the ground at ${truth[k].toFixed(1)}`);
            near++;
        }
    }
    assert.ok(sun >= 50 && past > sun && near > 300, `the sun ${elev(tod).toFixed(2)}° up: ${sun} of its pixels below the horizon past the terrain's edge (${past} there), ${near} of the ground's`);
});

test("the frame's ground needs GROUND_MIN_REFS far top faces agreeing on a height: only near top faces (under GROUND_REF_SHARE of the haze's reach), only side faces at the reach's edge (a wall: never a reference), no resolved block at all, or fewer far top faces than GROUND_MIN_REFS leave the haze the fog; a haze pixel whose flat ground lies short of its reach takes the nearest distance its depth code holds", () => {
    const EYE = 30, REACH = 60, h = { ...FAR_BASE, tod: 6000, wx: "clear" }, W = h.w, H = h.h;
    const { words, truth } = flatFrame(h, EYE, REACH, (t) => grassTop(t));
    const env = skyEnv(h), fogCode = rgbCode(env.fog[0] / 255, env.fog[1] / 255, env.fog[2] / 255);
    const R = depthDistance(depthCode(REACH)), share = GROUND_REF_SHARE * R;
    const fogAll = (/** @type {Uint32Array} */ ws, /** @type {string} */ what) => {
        const codes = develop(ws, h, "color");
        for (let k = 0; k < W * H; k++) if (kindOf(ws[k]) === KIND_HAZE && truth[k] > 0) assert.equal(codes[k], fogCode, `${what}: pixel ${k}`);
    };
    const groundsSome = (/** @type {Uint32Array} */ ws) => {
        const codes = develop(ws, h, "color");
        return Array.from(ws).some((w, k) => kindOf(w) === KIND_HAZE && truth[k] > 0 && codes[k] !== fogCode);
    };
    // the far top faces → walls (north/south faces at the same distances); the near ground stays
    const walls = Uint32Array.from(words, (w, k) => (kindOf(w) === KIND_BLOCK && truth[k] >= share ? packPixel({ ...unpackPixel(w), face: FACE_NS, albedo: 11, flags: 0 }) : w));
    assert.ok(Array.from(walls).some((w) => kindOf(w) === KIND_BLOCK && unpackPixel(w).face === FACE_NS), "walls at the reach's edge");
    fogAll(walls, "only side faces far away");
    // only the near ground: the far top faces gone (haze)
    fogAll(Uint32Array.from(words, (w, k) => (kindOf(w) === KIND_BLOCK && truth[k] >= share ? hazeWord(depthCode(REACH)) : w)), "only near top faces");
    fogAll(Uint32Array.from(words, (w) => (kindOf(w) === KIND_BLOCK ? hazeWord(depthCode(REACH)) : w)), "no block at all");
    // GROUND_MIN_REFS far top faces: one fewer, the fog
    for (const keep of [GROUND_MIN_REFS - 1, GROUND_MIN_REFS]) {
        let kept = 0;
        const few = Uint32Array.from(words, (w, k) => (kindOf(w) === KIND_BLOCK && truth[k] >= share && kept++ >= keep ? hazeWord(depthCode(REACH)) : w));
        // (the near ground stays: it never counts)
        const near = Uint32Array.from(few, (w, k) => (kindOf(w) === KIND_BLOCK && truth[k] < share ? hazeWord(depthCode(REACH)) : w));
        if (keep < GROUND_MIN_REFS) fogAll(near, `${keep} far top faces`);
        else assert.ok(groundsSome(near), `${keep} far top faces: a ground`);
    }
    // never nearer than the reach: a haze word whose depth code says its ray ran 2× farther than the flat ground
    const ctx = prepareDevelop(h, "color");
    bindFrame(ctx, words);
    let k0 = -1;
    for (let k = 0; k < W * H && k0 < 0; k++) if (kindOf(words[k]) === KIND_HAZE && truth[k] > 0 && truth[k] < 0.5 * REACH * 2.2) k0 = k;
    assert.ok(k0 >= 0, "a haze pixel just past the reach");
    const dc = depthCode(2 * truth[k0]), g = groundOf(ctx, hazeWord(dc), k0 % W, Math.floor(k0 / W));
    assert.ok(g !== null && Math.abs(g.t - (2 ** ((dc - 0.5) / 4.5) - 1)) < 1e-9, `the nearest distance of depth code ${dc}, not the flat ground's ${truth[k0].toFixed(1)}: ${JSON.stringify(g)}`);
});

test("sky pixels are cast at the header's vfov (the zoom): facing the sun (tod 1300, θ 0) the white square spans 2·f·tan 4.83° rows and columns of a 160×120 picture, f = 60/tan(vfov/2) — 18 at 1×, 26 at 1.5×, 36 at 2×; a sun 10° above the view's centre lies f·tan 10° rows up; the top row looks vfov/2 above the view, less half a row", () => {
    const W = 160, H = 120, DEG = Math.PI / 180, words = new Uint32Array(W * H); // every pixel sky
    /** How many pixel centres lie within ±s of the picture's middle along a side of n pixels. */
    const span = (n, s) => Array.from({ length: n }, (_, j) => j).filter((j) => Math.abs(n / 2 - 0.5 - j) <= s).length;
    for (const [vfov, rows] of [[60, 18], [42.1, 26], [32.2, 36]]) {
        const f = H / 2 / Math.tan((vfov / 2) * DEG);
        assert.equal(span(H, f * Math.tan(4.83 * DEG)), rows, `vfov ${vfov}: the expected count`);
        const hd = { v: 1, w: W, h: H, dim: "minecraft:overworld", tod: 1300, wx: "clear", moon: 0, uw: 0, yaw: -90, pitch: -31.998, vfov };
        const codes = develop(words, hd, "color");
        const white = (x, y) => codes[y * W + x] === 0xfff;
        const col = Array.from({ length: H }, (_, y) => y).filter((y) => white(80, y));
        const row = Array.from({ length: W }, (_, x) => x).filter((x) => white(x, 60));
        assert.deepEqual([col.length, row.length], [rows, rows], `vfov ${vfov}: the sun's square, rows × columns`);
        assert.equal(codes.filter((c) => c === 0xfff).length, rows * rows, `vfov ${vfov}: a square, nothing else white`);
        // 10° under the sun: its square's middle f·tan 10° rows above the picture's middle (half a row for the perspective)
        const up = develop(words, { ...hd, pitch: -21.998 }, "color");
        const ys = Array.from({ length: H }, (_, y) => y).filter((y) => up[y * W + 80] === 0xfff);
        const mid = (ys[0] + ys[ys.length - 1]) / 2;
        assert.ok(Math.abs(mid - (H / 2 - 0.5 - f * Math.tan(10 * DEG))) <= 1, `vfov ${vfov}: the sun's middle row ${mid} vs ${(H / 2 - 0.5 - f * Math.tan(10 * DEG)).toFixed(2)}`);
        // the top row's ray: vfov/2 above the view, less half a row
        const ctx = prepareDevelop(hd, "color"), v = ctx.env.view, top = rayDir(ctx.cam, 80, 0);
        const angle = Math.acos(top.x * v.x + top.y * v.y + top.z * v.z) / DEG;
        assert.ok(Math.abs(angle - Math.atan(Math.hypot(H / 2 - 0.5, 0.5) / f) / DEG) < 1e-6 && top.y > v.y, `vfov ${vfov}: the top row ${angle}° above the view`);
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

test("night: b' = min(1, max(L/15, floor)^0.45·1.6) brightens the dark; phosphor green on its ramp; no grain", () => {
    for (let L = 0; L <= 15; L++) {
        assert.equal(nightBrightness(L, false), Math.min(1, Math.max(L / 15, 0.06) ** 0.45 * 1.6));
        assert.ok(nightBrightness(L, false) >= brightness(L, false), `L ${L}`);
    }
    assert.equal(nightBrightness(15, false), 1);
    // a dim block is brighter in the night process than in B/W, and green
    const dim = nearBlock({ albedo: 8, L: 3, S: 3 });
    const n = codeColor(one(dim, HEADERS.noon, "night"));
    assert.ok(lum(one(dim, HEADERS.noon, "night")) > lum(one(dim, HEADERS.noon, "bw")) + 20, `${n}`);
    assert.ok(n[1] > n[0] && n[1] > n[2], `green: ${n}`);
    // no grain: the tick (v0.1's grain seed) changes nothing, a flat wall is one colour
    const words = scene();
    assert.deepEqual(develop(words, { ...HEADERS.noon, tick: 1235 }, "night"), develop(words, HEADERS.noon, "night"));
    // the night level is the ramp's position: the level of a pixel and its code agree
    const ctx = prepareDevelop(HEADERS.rainNight, "night");
    const tmp = [0, 0, 0], c = [0, 0, 0];
    for (const w of [dim, nearBlock({ L: 15, S: 15 }), 0, hazeWord(4)]) {
        rampColor(NIGHT_RAMP, nightLevel(ctx, w, 40, 10, tmp), c);
        assert.equal(developPixel(ctx, w, 40, 10, tmp), rgbCode(c[0], c[1], c[2]));
    }
});

test("rampColor: the keys exactly, linear between them, clamped outside 0..1", () => {
    const c = [0, 0, 0];
    for (const keys of [NIGHT_RAMP, IR_RAMP]) {
        for (const [t, rgb] of keys) {
            rampColor(keys, t, c);
            assert.deepEqual(c.map((v) => Math.round(v * 255)), [...rgb]);
        }
        rampColor(keys, -1, c);
        assert.deepEqual(c.map((v) => Math.round(v * 255)), [...keys[0][1]]);
        rampColor(keys, 9, c);
        assert.deepEqual(c.map((v) => Math.round(v * 255)), [...keys[keys.length - 1][1]]);
    }
    rampColor(NIGHT_RAMP, 0.25, c);
    assert.deepEqual(c.map((v) => v * 255), [10, 73, 15], "halfway between the first two keys");
    // the IR ramp's luma rises along it (thermal: hotter is brighter)
    let prev = -1;
    for (let i = 0; i <= 100; i++) {
        rampColor(IR_RAMP, i / 100, c);
        const y = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
        assert.ok(y >= prev - 1e-9, `IR luma at ${i / 100}`);
        prev = y;
    }
});

test("IR is monotonic in heat: a hotter class is a brighter colour whatever the flags, light, albedo or sky", () => {
    assert.equal(IR_FOLIAGE, 0.08);
    assert.equal(IR_EMISSIVE, 0.05);
    for (let h = 1; h <= 6; h++) assert.ok(IR_HEAT[h] - IR_HEAT[h - 1] > IR_FOLIAGE + IR_EMISSIVE + 1 / 31, `gap ${h - 1} → ${h}`);
    const r = rng(77);
    for (let n = 0; n < 300; n++) {
        const base = { kind: r() < 0.5 ? KIND_BLOCK : KIND_ENTITY, albedo: Math.floor(r() * 256), L: Math.floor(r() * 16), S: Math.floor(r() * 16), face: Math.floor(r() * 4), depth: Math.floor(r() * 32) };
        const hd = Object.values(HEADERS)[n % 5];
        let prevMax = -1;
        /** @type {number[]} */
        let prevVals = [];
        for (let heat = 0; heat <= 7; heat++) {
            const vals = [0, FLAG_FOLIAGE, FLAG_EMISSIVE, FLAG_FOLIAGE | FLAG_EMISSIVE, FLAG_WATER | FLAG_GLASS].map((flags) => lum(one(packPixel({ ...base, heat, flags }), hd, "ir")));
            if (heat === 7) assert.deepEqual(vals, prevVals, "class 7 (reserved) is class 6, flag for flag");
            else {
                assert.ok(Math.min(...vals) >= prevMax, `heat ${heat}`);
                if (heat > 0) assert.ok(Math.min(...vals) > prevMax, `heat ${heat} strictly hotter`);
            }
            prevMax = Math.max(...vals);
            prevVals = vals;
            // light, albedo, depth and the sky don't matter
            assert.equal(one(packPixel({ ...base, heat, albedo: 0, L: 0, S: 0, depth: 31 }), HEADERS.noon, "ir"), one(packPixel({ ...base, heat }), hd, "ir"));
        }
    }
    assert.equal(irLevel(packPixel({ kind: KIND_BLOCK, heat: 3, flags: FLAG_FOLIAGE | FLAG_EMISSIVE })), IR_HEAT[3] + 0.08 + 0.05);
    assert.equal(one(0, HEADERS.noon, "ir"), 0, "sky is the coldest: black");
    assert.ok(lum(one(hazeWord(31), HEADERS.noon, "ir")) > 0);
    assert.equal(one(nearBlock({ heat: 6, flags: FLAG_EMISSIVE | FLAG_FOLIAGE }), HEADERS.noon, "ir"), rgbCode(1, 1, 235 / 255), "hot + flags clamps to the top");
});

// ── sky pixels ───────────────────────────────────────────────────────────────────────────────────────────────────────

test("sky pixels follow the ray: looking up, the top row is the zenith side; the Nether's sky is one colour", () => {
    const sky = new Uint32Array(80 * 60);
    const ctx = prepareDevelop({ ...HEADERS.noon, pitch: -30 }, "bw");
    const top = developPixel(ctx, 0, 40, 0, [0, 0, 0]), bottom = developPixel(ctx, 0, 40, 59, [0, 0, 0]);
    assert.notEqual(top, bottom, "a gradient");
    assert.equal(new Set(develop(sky, HEADERS.nether, "color")).size, 1, "one colour (no dither any more)");
    assert.equal(new Set(develop(sky, HEADERS.nether, "bw")).size, 1);
    // the sun: looking straight up at noon the centre of the picture is the sun disc (near white)
    const up = prepareDevelop({ ...HEADERS.noon, pitch: -90 }, "bw");
    assert.ok(developPixel(up, 0, 40, 30, [0, 0, 0]) - TC_GREY >= 240);
    const rain = prepareDevelop({ ...HEADERS.noon, pitch: -90, wx: "rain" }, "bw");
    assert.ok(developPixel(rain, 0, 40, 30, [0, 0, 0]) - TC_GREY < 210, "rain hides the sun");
});

// ── row slicing, sizes and determinism ───────────────────────────────────────────────────────────────────────────────

test("rows sliced in any chunking give exactly the whole development", () => {
    const words = scene();
    const r = rng(5);
    for (const hd of Object.values(HEADERS)) {
        for (const p of PROCESSES) {
            const whole = develop(words, hd, p);
            // one shared context, random chunks
            const ctx = prepareDevelop(hd, p);
            const out = new Uint16Array(80 * 60);
            let y = 0;
            while (y < 60) y = developRows(ctx, words, out, y, y + 1 + Math.floor(r() * 9));
            assert.deepEqual(out, whole, `${p} shared context`);
            // a fresh context per chunk, chunks in reverse order
            const out2 = new Uint16Array(80 * 60);
            for (let y1 = 60; y1 > 0; y1 -= 7) developRows(prepareDevelop(hd, p), words, out2, Math.max(0, y1 - 7), y1);
            assert.deepEqual(out2, whole, `${p} fresh contexts, reversed`);
        }
    }
});

test("the word memo: developRows gives developPixel's code for every pixel — real captures at every size, random words, every process and sky", () => {
    /** The reference: every pixel on its own, no memo. */
    const perPixel = (words, hd, p) => {
        const ctx = prepareDevelop(hd, p), out = new Uint16Array(hd.w * hd.h), tmp = [0, 0, 0];
        bindFrame(ctx, words); // the frame (the haze's ground reads its columns); no memo, no count
        for (let y = 0; y < hd.h; y++) for (let x = 0; x < hd.w; x++) out[y * hd.w + x] = developPixel(ctx, words[y * hd.w + x] >>> 0, x, y, tmp);
        assert.equal(ctx.computed, 0, "developPixel itself never counts or memoizes");
        assert.equal(ctx.memo.size, 0);
        return out;
    };
    for (const c of captures()) {
        for (const p of PROCESSES) {
            assert.deepEqual(develop(c.words, c.header, p), perPixel(c.words, c.header, p), `${c.key} ${p}`);
            if (c.w !== 160) continue;
            // the same words under the uniform skies (the sky is memoized there)
            for (const dim of ["minecraft:nether", "minecraft:the_end"]) {
                const hd = { ...c.header, dim };
                assert.deepEqual(develop(c.words, hd, p), perPixel(c.words, hd, p), `${c.key} ${p} ${dim}`);
            }
        }
    }
    // random words (every kind, flag and light; hardly a repeat) and the synthetic scene under every sky
    for (const [name, hd] of Object.entries(HEADERS)) {
        for (const p of PROCESSES) {
            assert.deepEqual(develop(randomFrame(11), hd, p), perPixel(randomFrame(11), hd, p), `random ${name} ${p}`);
            assert.deepEqual(develop(scene(), hd, p), perPixel(scene(), hd, p), `scene ${name} ${p}`);
        }
    }
    // a non-sky word between two sky runs, a word repeated across a row end, a sky pixel right after its twin word
    const sky = 0, a = packPixel({ kind: KIND_BLOCK, albedo: 5, L: 15, S: 15, heat: 0, face: FACE_UP, depth: depthCode(5), flags: 0 });
    const b = packPixel({ kind: KIND_BLOCK, albedo: 9, L: 7, S: 0, heat: 0, face: FACE_EW, depth: depthCode(30), flags: 0 });
    const hd = { ...HEADERS.sunset, w: 4, h: 3 };
    const words = Uint32Array.from([sky, a, sky, a, a, b, b, sky, sky, sky, a, b]);
    for (const p of PROCESSES) assert.deepEqual(develop(words, hd, p), perPixel(words, hd, p), `edge rows ${p}`);
});

test("the word memo: only sky and haze pixels (the haze's code may depend on its ray: HAZE_SKY_MAX_DY) and each distinct other word are developed — a 160×120 capture needs a third of the work or less", () => {
    for (const c of captures()) {
        const n = c.w * c.h;
        let sky = 0, haze = 0;
        const distinct = new Set();
        for (let i = 0; i < n; i++) {
            const k = kindOf(c.words[i]);
            if (k === KIND_SKY) sky++;
            else if (k === KIND_HAZE) haze++;
            else distinct.add(c.words[i]);
        }
        for (const p of ["color", "bw", "negative", "night"]) {
            const ctx = prepareDevelop(c.header, p), out = new Uint16Array(n);
            // a haze pixel's code may depend on its ray and its column (its sky band, its column's ground): per pixel
            const perPixel = sky + (ctx.hazeSky ? haze : 0), memo = distinct.size + (ctx.hazeSky ? 0 : new Set(Array.from(c.words).filter((w) => kindOf(w) === KIND_HAZE)).size);
            // sliced like the darkroom job and the negatives viewer: one row a call, one shared context
            for (let y = 0; y < c.h; y++) developRows(ctx, c.words, out, y, y + 1);
            assert.equal(ctx.computed, perPixel + memo, `${c.key} ${p}: sky and haze pixels + distinct words`);
            assert.equal(ctx.memo.size, memo);
            assert.ok(distinct.size <= 300, `${c.key}: ${distinct.size} distinct words`);
            if (c.w === 160) assert.ok(ctx.computed <= 0.36 * n, `${c.key} ${p}: ${ctx.computed} of ${n} pixels developed`);
            // a second pass over the same context develops only the sky and the haze again
            developRows(ctx, c.words, out, 0, c.h);
            assert.equal(ctx.computed, 2 * perPixel + memo);
        }
        // IR gives all sky one level (and its haze one level), and the Nether's and the End's sky is one colour: there the
        // sky and the haze are memoized words too
        const skyWords = new Set(Array.from(c.words).filter((w) => kindOf(w) === KIND_SKY)).size;
        const hazeWords = new Set(Array.from(c.words).filter((w) => kindOf(w) === KIND_HAZE)).size;
        for (const [p, hd] of [["ir", c.header], ["color", { ...c.header, dim: "minecraft:nether" }], ["night", { ...c.header, dim: "minecraft:the_end" }]]) {
            const ctx = prepareDevelop(hd, p);
            assert.equal(ctx.skyFlat, true, `${p} ${hd.dim}`);
            assert.equal(ctx.hazeSky, false, `${p} ${hd.dim}`);
            developRows(ctx, c.words, new Uint16Array(n), 0, c.h);
            assert.equal(ctx.computed, skyWords + hazeWords + distinct.size, `${c.key} ${p} ${hd.dim}: the sky and the haze are memoized too`);
        }
        assert.equal(prepareDevelop(c.header, "color").skyFlat, false, "an Overworld sky is a gradient: every sky pixel has its own ray");
    }
    // no sky at all (indoors): the whole frame costs its distinct words
    const wall = new Uint32Array(160 * 120).fill(packPixel({ kind: KIND_BLOCK, albedo: 11, L: 9, S: 0, heat: 0, face: FACE_NS, depth: depthCode(4), flags: 0 }));
    const ctx = prepareDevelop({ ...HEADERS.noon, w: 160, h: 120 }, "color");
    developRows(ctx, wall, new Uint16Array(wall.length), 0, 120);
    assert.equal(ctx.computed, 1);
});

test("developRows clips to the frame and returns where to continue", () => {
    const words = scene();
    const ctx = prepareDevelop(HEADERS.noon, "bw");
    const out = new Uint16Array(4800);
    assert.equal(developRows(ctx, words, out, 0, 10), 10);
    assert.ok(out.subarray(800).every((v) => v === 0), "nothing past row 10");
    assert.equal(developRows(ctx, words, out, 55, 99), 60);
    assert.equal(developRows(ctx, words, out, -5, 3), 3);
    assert.equal(developRows(ctx, words, out, 70, 80), 70, "nothing to do past the end");
});

test("development is pure: the same input twice gives the same codes and the input is not changed", () => {
    const words = randomFrame(3);
    const copy = words.slice();
    const hd = { ...HEADERS.sunset };
    const hdCopy = JSON.stringify(hd);
    for (const p of PROCESSES) assert.deepEqual(develop(words, hd, p), develop(Array.from(words), hd, p));
    assert.deepEqual(words, copy);
    assert.equal(JSON.stringify(hd), hdCopy);
});

test("any w×h develops: 96×43, the v0.2 capture sizes 120×90 and 160×120, an odd 7×3; the same scene at every size", () => {
    for (const [w, h] of [[96, 43], [120, 90], [160, 120], [7, 3]]) {
        const words = scene(w, h);
        for (const p of PROCESSES) {
            const out = develop(words, { ...HEADERS.noon, w, h }, p);
            assert.equal(out.length, w * h, `${w}×${h} ${p}`);
            assert.ok(out.every(isTcCode));
        }
    }
    // the lava pool (emissive red) sits at the same place at 80×60 and 160×120: same colours, twice the pixels
    const small = develop(scene(80, 60), HEADERS.noon, "color"), big = develop(scene(160, 120), { ...HEADERS.noon, w: 160, h: 120 }, "color");
    assert.equal(small[50 * 80 + 50], 0xf00);
    assert.equal(big[100 * 160 + 100], 0xf00);
    assert.equal(big[101 * 160 + 101], 0xf00);
});

test("bad input throws RangeError (a bug, never a damaged snapshot)", () => {
    assert.throws(() => develop(scene(), HEADERS.noon, "sepia"), RangeError);
    assert.throws(() => develop(scene(), { ...HEADERS.noon, w: 0 }, "bw"), RangeError);
    assert.throws(() => develop(scene(), null, "bw"), RangeError);
    assert.throws(() => develop(new Uint32Array(10), HEADERS.noon, "bw"), RangeError);
    assert.throws(() => developRows(prepareDevelop(HEADERS.noon, "bw"), scene(), new Uint16Array(10), 0, 1), RangeError);
});

test("a header with only w and h develops with the defaults (Overworld noon, clear, level view)", () => {
    const words = scene();
    const bare = { w: 80, h: 60 };
    const full = { w: 80, h: 60, dim: "minecraft:overworld", tod: 6000, wx: "clear", moon: 0, uw: 0, yaw: 0, pitch: 0, vfov: 70, tick: 0 };
    for (const p of PROCESSES) assert.deepEqual(develop(words, bare, p), develop(words, full, p), p);
});
