// The patterns of 0.3's photo (docs/v0.3-PLAN.md, section 3: tiles, families, grounds, patterns). A pattern may put light and dark on a face, never another
// colour: its average over a face is 1, at every width of a pixel, for every block there is; the add-on's own two blocks alone are whole pictures. And no mark is larger
// than on the real block, however far away it is seen. Every tile is drawn by our own code from a seed.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { inflateSync } from "node:zlib";
import { fnv, pictureOf, run, shot } from "./photo_golden.mjs";
import { createFakeWorld, photoWorld } from "./fakeworld.mjs";
import { blockIdsV1 } from "../../src/behavior_pack/scripts/data/block_colors_v1.js";
import { openPictureSteps, packSteps } from "../../src/behavior_pack/scripts/core/photo/picture_text.js";
import { depthDistance, depthOf } from "../../src/behavior_pack/scripts/core/pixel.js";
import { settingOf } from "../../src/behavior_pack/scripts/core/photo/settings.js";
import { openFilmSteps } from "../../src/behavior_pack/scripts/core/photo/film.js";
import { frameGround, picturePixels, preparePicture, softPixels } from "../../src/behavior_pack/scripts/core/photo/picture.js";
import { enlargeRows, moreTables, startEnlarge } from "../../src/behavior_pack/scripts/core/photo/enlarge.js";
import { createCompose, endCompose, painterOf, stepCompose } from "../../src/behavior_pack/scripts/core/photo/compose.js";
import { familyOf, tagger } from "../../src/behavior_pack/scripts/core/photo/families.js";
import { groundOf, lying } from "../../src/behavior_pack/scripts/core/photo/grounds.js";
import { AVERAGED, FIXED, FROM, SINGLE, SUB, STRIDE, TILE_NAMES, forget, random, stepOf, texels, tile, warmSteps } from "../../src/behavior_pack/scripts/core/photo/tiles.js";
import { LEAF_TEXTURE, OWN_TINT, bare } from "../../src/behavior_pack/scripts/core/photo/looks.js";
import { codeRgb, isGreen, labOf, nearestCode } from "../../src/behavior_pack/scripts/core/photo/palette.js";
import * as patterns from "../../src/behavior_pack/scripts/core/photo/patterns.js";
import * as air from "../../src/behavior_pack/scripts/core/photo/air.js";

const IDS = blockIdsV1(), FILMS = JSON.parse(fs.readFileSync(new URL("./fixtures/photo_v03.json", import.meta.url), "utf8")).films;
const SOURCES = "../../src/behavior_pack/scripts/core/photo/";
/** A point as surface.js hands it to a painter that is no picture's own (p.green is not there: patterns.js prepare). */
const point = (/** @type {Record<string, any>} */ q) => ({ cx: 0, cy: 64, cz: 0, x: 0, y: 64, z: 0, u: 0, v: 0, su: 1, sv: 1, foot: 0.05, slant: 1, d: { x: 0, y: 0, z: 1 }, t: 5, i: 0, j: 0, light: 0xff, ...q });
const face = (/** @type {string} */ type, /** @type {number} */ dir, /** @type {Record<string, any>} */ q = {}) => ({ type, dir, tag: 0, plane: 0, part: 0, tint: null, albedo: 1, fc: 0, flags: 0, kind: 2, ...q });
const BASE = [0.5, 0.4, 0.3], FOLIAGE = [146, 188, 88];

/** Of the 1,466 blocks: with a painter, without one, with a pattern (families.js), with measured colours of its own (grounds.js). */
const COUNTS = { painted: 1160, none: 306, own: 1096, ground: 251 };
/** Each tile's texels in thousandths, as one number. A new one stands here after somebody has looked at pictures of it, game above and drawing below. */
const TILES = `
    ashlar:40fff631 bark:7aadd8c5 benchFoot:348a6100 benchSide:87ec751d benchTop:aba94404 birch:b2808220 blades:ee5c6a25 books:10e2946d
    bricks:e6116191 chestFront:e5c629c9 chestSide:a7a082af chestTop:c010198b cloth:0a34f379 clothBlue:daaad45f clothRed:5f88f0e7 clothYellow:96da0a47
    coal:19a2031c cobbles:faf3617d columns:a7a6629e copper:93c0d89d courses:0d724e1c crate:4744a618 diamond:01b49de4 doorLow:8f404a97 doorUp:11edd026
    earth:fb510402 emerald:ff7071dc fine:cba478e7 flecks:597bdd59 foliage:4b423b7f frame0:186b918a frame1:5149bbed frame2:b4ae9fb4 frame3:b499b5d7
    frame4:fb038575 frameWood:12cb1359 fringe:0f921e3d furrows:5c053217 gold:ea728078 gourd:5c2ce473 holes:11c47996 iron:b99abefc lamp:350e3c78
    lapis:dd0e3f18 lattice:f695efe7 lawn:a0eaa6d5 litter:e709d3e1 magma:de83d3ae mossAshlar:3cd132a2 mossCobbles:7d1c50ae mottled:89293ba1
    needles:ae8a1de7 oven:d275ff6d ovenLit:24850075 pebbles:2875d46b planks:1112fcf0 planksPale:8b554a97 plate:5036d72d plates4:b487d354 polished:4d91767f
    powderKeg:6f89ec3f quartz:8580b1e2 redstone:854bc4a4 ribs:b3aac40e rings:cddbf46d rock:090a5339 rubble:4699ed21 sculk:78af3399 setts:17af61f3
    sheets:8f2bb9a3 slabEdge:fadec98f slabs:f88bed47 slate:1cc63ad9 speckle:d7cf4b9f spikes:25754053 sprigs:1a7fefa3 staves:c708f173 straw:0c8e91de
    strawEnd:d28c14f4 streaks:2c79cab6 stripped:8beace80 tableSide:9b66e37b tableTop:cc4e0bc2 trodden:4316262e veins:80039144 window:0d6ae165
`;
test("patterns: every block's painter gives a colour at every face, tag, tint and width of a pixel", () => {
    assert.equal(IDS.length, 1466); const kinds = { painted: 0, none: 0, own: 0, ground: 0 };
    for (const id of IDS) {
        assert.equal(patterns.of(id, true), null, "an entity has no pattern");
        const q = patterns.of(id, false); if (q === null) { kinds.none++; assert.equal(familyOf(id), null); assert.equal(groundOf(id), null); continue; }
        kinds.painted++; if (familyOf(id) !== null) kinds.own++; if (groundOf(id) !== null) kinds.ground++;
        assert.equal(patterns.of(id, false), q, "made once");
        for (let tag = 0; tag < (tagger(id) === null ? 1 : 8); tag++) for (let dir = 0; dir < 8; dir++) for (const tint of [null, FOLIAGE]) for (const foot of [0.002, 0.05, 0.3, 2]) {
            const out = [...BASE]; q.color(face(id, dir, { tag, tint }), point({ cx: -3, cy: 70, cz: 11, x: -2.6, y: 70.8, z: 11.4, u: 0.37, v: 0.81, foot, slant: 0.6, d: { x: 0.4, y: -0.6, z: 0.69 } }), BASE, out);
            if (!out.every((v) => Number.isFinite(v) && v >= 0 && v < 2)) assert.fail(`${id} dir ${dir} tag ${tag} foot ${foot}: ${out}`);
        }
    }
    assert.deepEqual(kinds, COUNTS); for (const id of ["minecraft:water", "minecraft:glass", "otheraddon:lamp"]) assert.equal(patterns.of(id, false), null, id);
});

test("patterns: a tile is our own drawing: made from a seed each time, the same each time, and the one recorded", () => {
    const now = Object.fromEntries(TILE_NAMES.map((n) => [n, fnv(texels(n).flatMap((p) => [...p].map((v) => Math.round(v * 1000))))]));
    assert.deepEqual(now, Object.fromEntries(TILES.trim().split(/\s+/).map((q) => q.split(":"))));
    assert.equal(new Set(Object.values(now)).size, TILE_NAMES.length, "no two alike"); const a = random(7), b = random(7), c = random(8); assert.deepEqual([a(), a(), a()], [b(), b(), b()]); assert.notEqual(random(7)(), c());
    // nothing that could be a picture taken from anywhere: no file or picture read, no long list of numbers, no long text
    for (const f of ["tiles", "patterns", "families", "grounds"]) {
        const code = fs.readFileSync(new URL(`${SOURCES}${f}.js`, import.meta.url), "utf8").replace(/\/\*[^]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
        assert.doesNotMatch(code, /\.png|\.tga|base64|atob|textures\//, f); assert.doesNotMatch(code, /(?:-?[\d.]+\s*,\s*){49}/, `${f}: a list of 50 numbers`); assert.doesNotMatch(code, /["'`][A-Za-z0-9+/=]{65}/, `${f}: a text of 65 characters`);
    }
});

/** Tiles kept as prefix sums, averaged over what a pixel covers; the others, the materials, in 25 sizes. */
const summed = (/** @type {string} */ name) => FIXED.has(name) || AVERAGED.has(name);
/** The tiles of our own two blocks: whole pictures in their own colours. */
const OWN = /^(bench|frame)/;
test("patterns: a tile puts no colour on a face: its mean is 1, of a lone plane 0 with deviation 1; our own blocks' are colours", () => {
    let paint = 0, lumps = 0;
    for (const name of TILE_NAMES) {
        if (OWN.test(name)) { const p = texels(name); assert.equal(p.length, 3, name); for (const q of p) assert.ok(q.length === 256 && q.every((v) => v >= 0 && v <= 1), name); continue; }
        const p = texels(name), m = p.map((q) => q.reduce((a, b) => a + b, 0) / 256); for (const q of p) { assert.equal(q.length, 256, name); assert.ok(q.every(Number.isFinite), name); }
        if (name === "fringe" || name === "window") { assert.equal(p.length, 1); assert.ok(p[0].every((v) => v >= 0 && v <= 1), name); assert.ok(m[0] > 0.05 && m[0] < 0.95, `${name}: ${m[0]}`); continue; }
        if (p.length === 1) { assert.ok(Math.abs(m[0]) < 1e-6, name); assert.ok(Math.abs(Math.sqrt(p[0].reduce((a, v) => a + v * v, 0) / 256) - 1) < 1e-6, name); continue; }
        assert.equal(p.length, 3, name); paint++; const each = Math.max(...m.map((v) => Math.abs(v - 1)));
        if (each > 1e-6) { lumps++; assert.ok(Math.abs(0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2] - 1) < 1e-6, `${name}: brightness`); assert.ok(each < 0.5, name); }
    }
    assert.ok(paint > 10 && lumps > 5, `${paint} with colour, ${lumps} of them lumps`);
});

test("patterns: warmSteps draws every tile, a small step each, and a tile drawn when first met is the same", () => {
    forget(); const first = TILE_NAMES.map((n) => tile(n)); forget(); let steps = 0; for (const _ of warmSteps()) steps++;
    assert.equal(steps, TILE_NAMES.reduce((n, t) => n + 1 + texels(t).length + (summed(t) ? 0 : 1), 0), "a step to draw each, one for each of its planes, one for a material's tones");
    for (const [i, n] of TILE_NAMES.entries()) {
        const t = tile(n); assert.equal(tile(n), t, "kept"); assert.notEqual(t, first[i], "drawn anew"); assert.deepEqual(t, first[i], n); const planes = texels(n).length;
        assert.deepEqual([t.planes.length, t.sizes.length], summed(n) ? [planes, 0] : [0, planes], n); for (const p of t.planes) assert.equal(p.length, SINGLE + 256); for (const p of t.sizes) assert.equal(p.length, FROM[25]);
    }
    assert.equal(STRIDE, SUB + 1); assert.equal(SINGLE, STRIDE * STRIDE); steps = 0; for (const _ of warmSteps()) steps++; assert.equal(steps, 0, "a second warming has nothing to do");
});

/** A cell's brightness in a tile's sizes. */
const lightOf = (/** @type {ArrayLike<number>[]} */ P, /** @type {number} */ k) => (P.length === 1 ? P[0][k] : 0.299 * P[0][k] + 0.587 * P[1][k] + 0.114 * P[2][k]);
/** How alike two lists run: 1 the same but for scale. */
function alike(/** @type {number[]} */ a, /** @type {number[]} */ b) { const n = a.length, p = a.reduce((s, v) => s + v, 0) / n, q = b.reduce((s, v) => s + v, 0) / n; let x = 0, y = 0, z = 0; for (let k = 0; k < n; k++) { x += (a[k] - p) * (b[k] - q); y += (a[k] - p) ** 2; z += (b[k] - q) ** 2; } return x / Math.sqrt(y * z); }
test("patterns: a material's 25 sizes are the tile itself, averaged over its own texels: the same mean, the same places, three tones", () => {
    for (const name of TILE_NAMES) if (!summed(name)) {
        const S = tile(name).sizes, T = texels(name), own = S.map((P) => P.subarray(0, 256).reduce((a, b) => a + b, 0) / 256);
        for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
            const n = i * 5 + j, a = FROM[n], w = 16 >> i, h = 16 >> j; if (n < 24) assert.equal(FROM[n + 1] - a, w * h);
            S.forEach((P, c) => assert.ok(Math.abs(P.subarray(a, FROM[n + 1]).reduce((x, y) => x + y, 0) / (FROM[n + 1] - a) - own[c]) < 1e-6, `${name} ${n}: its mean`));
            if (n > 0 || S.length === 1) for (const P of S) assert.ok(new Set(P.subarray(a, FROM[n + 1])).size <= (n > 0 ? 3 : 5), `${name} ${n}: tones`);
            if (i > 3 || j > 3) continue;
            const real = [], kept = []; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let q = 0; for (let k = 0; k < 1 << (i + j); k++) q += lightOf(T, ((15 - ((y << j) + (k >> i))) << 4) | ((x << i) + (k & ((1 << i) - 1)))); real.push(q); kept.push(lightOf(S, a + y * w + x)); }
            assert.ok(alike(real, kept) > 0.8, `${name} ${n}: ${alike(real, kept)}`);
        }
    }
});
test("patterns: lawn, earth and sand have no strokes in their coarser sizes: a cell is no more like the one above or beside it than chance has it", () => {
    for (const name of ["lawn", "earth", "fine"]) for (const n of [6, 12]) {
        // the lawn is averaged as it is seen: its cells are made here
        const S = tile(name).sizes, T = texels(name), w = 16 >> (n / 5), c = 16 / w, a = FROM[n], all = Array.from({ length: w * w }, (_, k) => { if (S.length > 0) return lightOf(S, a + k); let q = 0; for (let i = 0; i < c * c; i++) q += lightOf(T, ((((k / w) | 0) * c + ((i / c) | 0)) << 4) | ((k % w) * c + (i % c))); return q; });
        for (const [what, next] of /** @type {[string, (k: number) => number][]} */ ([["beside", (k) => (k - (k % w)) + ((k + 1) % w)], ["above", (k) => (k + w) % (w * w)]])) { const q = alike(all, all.map((_, k) => all[next(k)])); assert.ok(Math.abs(q) < 0.15, `${name} ${n}, ${what}: ${q}`); }
    }
});

/** The mean colour of n x n places on each of m x m blocks beside each other on a face, seen at pixels `foot` wide. */
function meanOf(/** @type {any} */ q, /** @type {any} */ s, /** @type {number[]} */ [cx, cy, cz], /** @type {number} */ foot, n = 64, m = 1) {
    const sum = [0, 0, 0], out = [0, 0, 0];
    for (let k = 0; k < m * m; k++) {
        const a = k % m, b = Math.floor(k / m), cell = s.dir < 2 ? { cx: cx + a, cy, cz: cz + b } : s.dir < 4 ? { cx: cx + a, cy: cy + b, cz } : { cx, cy: cy + b, cz: cz + a };
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
            out[0] = BASE[0]; out[1] = BASE[1]; out[2] = BASE[2]; q.color(s, point({ ...cell, u: (i + 0.5) / n, v: (j + 0.5) / n, foot, slant: 0.5, d: { x: 0.61, y: -0.5, z: 0.61 } }), BASE, out); for (let c = 0; c < 3; c++) sum[c] += out[c];
        }
    }
    return sum.map((v) => v / (n * n * m * m));
}
test("patterns: over a whole face it averages to the face's own colour, at every width of a pixel", () => {
    let worst = 0;
    for (const type of ["stone", "cobblestone", "mossy_cobblestone", "stone_bricks", "brick_block", "oak_planks", "oak_log", "birch_log", "white_wool", "blue_wool", "sand", "sandstone", "dirt", "gold_ore", "coal_ore", "diamond_ore", "bookshelf", "grass_block"]) for (const dir of [0, 2, 4]) {
        const id = "minecraft:" + type, q = patterns.of(id, false), s = face(id, dir); assert.ok(q, id);
        // on the ground a cell as long as the block is taken by the block's hash: there the mean is that of many blocks, and nearly
        const spun = dir === 0 && /^(sand|dirt|grass_block)$/.test(type);
        for (const foot of [0.01, 0.06, 0.13, 0.2, 0.3, 0.6]) {
            const far = meanOf(q, s, [5, 65, 7], 60, 1), many = spun && foot > 0.1, k = meanOf(q, s, [5, 65, 7], foot, many ? 16 : 64, many ? 24 : 1).map((v, c) => v / far[c]);
            if (many) { assert.ok(k.every((v) => Math.abs(v - 1) < 0.0065), `${type} dir ${dir} foot ${foot}: ${k}`); continue; }
            // the dark marks of sand and sandstone are browner than their light ones, a birch's a trace colder (families.js HUES): the brightness stays, the hue moves a little
            if (/^sand|^birch_log/.test(type)) { assert.ok(Math.abs(0.299 * k[0] + 0.587 * k[1] + 0.114 * k[2] - 1) < 0.002 && k.every((v) => Math.abs(v - 1) < 0.03), `${type} dir ${dir} foot ${foot}: ${k}`); continue; }
            // an ore's lumps have a colour of their own: there the brightness alone stays (redstone's red is so strong that the other channels are cut off at 0: not here)
            if (type === "grass_block" && dir > 1) { assert.ok(k.every((v) => Math.abs(v - 1) < 0.01), `the grass block's sides, green edge and earth: ${k}`); continue; }
            // tones in steps (patterns.js GRAINS) and a brick wall's ruled lines are off by a part of a step, less than half of one of the palette's
            if (/^(brick_block|oak_planks|oak_log|grass_block|bookshelf)$/.test(type)) { assert.ok(k.every((v) => Math.abs(v - 1) < 0.03), `${type} dir ${dir} foot ${foot}: ${k}`); continue; }
            worst = Math.max(worst, ...(/_ore$/.test(type) ? [0.299 * k[0] + 0.587 * k[1] + 0.114 * k[2]] : k).map((v) => Math.abs(v - 1)));
            if (worst > 1e-4) assert.fail(`${type} dir ${dir} foot ${foot}: ${k}`);
        }
    }
});

/** What a painter makes of BASE at a place of a face. */
const paint = (/** @type {string} */ type, /** @type {number} */ dir, /** @type {Record<string, any>} */ at, /** @type {Record<string, any>} */ q = {}) => { const out = [...BASE], id = type.includes(":") ? type : "minecraft:" + type; patterns.of(id, false)?.color(face(id, dir, q), point(at), BASE, out); return out; };
/** The deviation of the brightness over sixty-four blocks of a face seen square-on, against its mean. */
function contrast(/** @type {string} */ type, /** @type {number} */ dir, /** @type {number} */ foot, tint = /leaves|grass/.test(type) ? FOLIAGE : null) {
    let sum = 0, sq = 0; const N = 4096;
    for (let n = 0; n < N; n++) { const b = (n >> 3) & 7, g = paint(type, dir, { cx: n & 7, cy: 64 + b, cz: b, u: ((n * 7) % 16 + 0.5) / 16, v: ((n * 3 + (n >> 6)) % 16 + 0.5) / 16, foot }, { tint })[1]; sum += g; sq += g * g; }
    return Math.sqrt(Math.max(0, sq / N - (sum / N) ** 2)) / (sum / N);
}
/** About 3, 10, 20, 30, 45, 70 and 100 blocks away. */
const FEET = [0.02, 0.07, 0.13, 0.2, 0.3, 0.46, 0.65];
test("patterns: the contrast falls with the distance, as the game's does on a small screen, and is gone where a pixel covers the block", () => {
    for (const [type, dir, middle] of /** @type {[string, number, number][]} */ ([["stone_bricks", 2, 0.05], ["brick_block", 2, 0.08], ["oak_planks", 2, 0.08], ["cobblestone", 2, 0.12], ["oak_log", 2, 0.08], ["stone", 2, 0.02], ["dirt", 2, 0.05], ["grass_block", 0, 0.045], ["dirt", 0, 0.08], ["sand", 0, 0.02], ["oak_leaves", 2, 0.15], ["birch_leaves", 2, 0.15], ["spruce_leaves", 2, 0.12]])) {
        const k = FEET.map((foot) => contrast(type, dir, foot)); assert.ok(k[2] > middle && k[2] < 0.3, `${type} ${dir} at 20 blocks: ${k[2]}`);
        // a crown averaged over many texels gets some of its contrast back (patterns.js CROWNS). (0.3.3's first try had 0.135 at 20 blocks: such a crown was nearly plain)
        for (let n = 1; n < k.length; n++) assert.ok(k[n] < k[n - 1] * 1.06 + 1e-9, `${type} ${dir}: ${k.map((v) => v.toFixed(3))}`);
        assert.ok(k[4] < 0.62 * k[0], `${type} ${dir}, at 45 blocks: ${k[4]} of ${k[0]}`); assert.ok(k[6] < 0.03 && contrast(type, dir, 1.3) < 1e-6, `${type} ${dir}: gone`);
    }
});
test("patterns: a hill's earth and stone are plain from four texels a pixel on, where its steps are what the eye reads; leaves and cobble are not", () => {
    for (const type of ["dirt", "stone"]) for (const foot of [0.3, 0.4]) assert.ok(contrast(type, 2, foot) < 1e-6, `${type} at ${foot}`);
    for (const type of ["cobblestone", "oak_leaves"]) assert.ok(contrast(type, 2, 0.3) > 0.05, type);
});

/** The places, in texels, where the colour changes along the lower edge of sixteen blocks of a wall, or up its corner. */
function edges(/** @type {string} */ type, /** @type {number} */ foot, up = false, o = 0.3) {
    const list = []; let last = "";
    for (let n = 0; n < 16 * 64; n++) { const k = ((n & 63) + 0.5) / 64, now = paint(type, 2, up ? { cy: 64 + (n >> 6), u: o, v: k, foot } : { cx: n >> 6, u: k, v: o, foot }).map((v) => v.toFixed(4)).join(); if (n > 0 && now !== last) list.push(n / 4); last = now; }
    return list;
}
test("patterns: marks are never larger than on the real block: they stand on its own texels, a cell is about a pixel wide, and the same in every block", () => {
    for (const type of ["stone", "cobblestone", "white_wool"]) for (const foot of [0.02, 0.05, 0.08, 0.1, 0.14, 0.2, 0.24]) for (const up of [false, true]) {
        const e = edges(type, foot, up), pixel = foot * 16, flat = up; if (e.length === 0) { assert.ok(foot > 0.15, `${type} at ${foot}: no marks`); continue; }
        // the largest cell all marks stand on; twice as long along the grain of stone and cloth
        // (over four rows: in one alone two cells beside each other may have the same tone); a stitch of cloth is drawn two texels wide
        const grid = [0.05, 0.3, 0.55, 0.8].flatMap((o) => edges(type, foot, up, o)); let cell = 16; while (grid.some((v) => v % cell !== 0)) cell /= 2;
        assert.ok(cell >= 1 && cell <= Math.max(type === "white_wool" && !up ? 2 : 1, 2 * pixel * (type === "cobblestone" || flat ? 1 : 2)), `${type} at ${foot} ${up ? "up" : "along"}: cells of ${cell} texels, a pixel is ${pixel}`);
        assert.ok(e.length / 256 > 1 / ((flat ? 6 : 12) * Math.max(1, pixel)), `${type} at ${foot} ${up ? "up" : "along"}: ${e.length} changes in 256 texels`);
        const block = (/** @type {number} */ n) => e.filter((v) => v > 16 * n && v < 16 * n + 16).map((v) => v - 16 * n); for (let n = 1; n < 16; n++) assert.deepEqual(block(n), block(0), `${type} at ${foot}: block ${n}`);
    }
});
test("patterns: a brick is as large as a real one at any distance: courses of four texels while there are some 1.7 pixels for each", () => {
    for (const type of ["brick_block", "stone_bricks", "oak_planks"]) {
        const real = type === "stone_bricks" ? 8 : 4;
        for (const foot of [0.02, 0.06, 0.1, 0.14, 0.16]) if (foot * 16 < real / 1.7) {
            // up the wall the same comes again after two courses (the second is moved by half a brick) and a joint lies in every course
            const row = (/** @type {number} */ y) => { let q = 0; for (let x = 0; x < 64; x++) q += paint(type, 2, { cx: x >> 4, cy: 64 + (y >> 4), u: ((x & 15) + 0.5) / 16, v: ((y & 15) + 0.5) / 16, foot })[2]; return q; }, r = Array.from({ length: 32 }, (_, y) => row(y));
            for (let c = 0; c < 32 / real; c++) { const course = r.slice(c * real, c * real + real); assert.ok(Math.max(...course) > 1.02 * Math.min(...course), `${type} at ${foot}, course ${c}: no joint`); }
        }
    }
});
/** How much bluer against red the upright joints of a brick wall are than the middles of its bricks, seen at pixels `foot` wide: 1 no joints. */
function joints(/** @type {number} */ foot) {
    const q = [0, 0], places = [0.125, 0.375, 0.625, 0.875];
    for (let y = 0; y < 16; y++) for (let n = 0; n < 8; n++) for (const k of [0, 1]) for (const du of places) for (let dv = 1 / 32; dv < 1; dv += 1 / 16) {
        // half a brick of four texels further every other course; a joint is the eighth texel, the middle of a brick the fourth; dv: over the three texels of a brick's height
        const x = (n * 8 + (k === 0 ? 7 : 3) + du + 64 - (y & 1) * 4) % 64, c = paint("brick_block", 2, { cx: x >> 4, cy: 64 + (y >> 2), u: (x % 16) / 16, v: 1 - ((y & 3) * 4 + 3 * dv) / 16, foot }); q[k] += c[2] / c[0];
    }
    return q[0] / q[1];
}
test("patterns: bricks keep their upright joints while a course is two pixels high, a brick four long; below that they would be a dash on every other pixel, and there are none", () => {
    const near = joints(0.02); assert.ok(near > 1.5, `near by ${near}`);
    for (const pixels of [6, 5, 4]) assert.ok(joints(0.5 / pixels) > 1.15, `a brick of ${pixels} pixels: ${joints(0.5 / pixels)}`);
    for (const foot of [0.13, 0.17, 0.25, 0.36, 0.5]) assert.ok(Math.abs(joints(foot) - 1) < 1e-9, `at ${foot}: ${joints(foot)}`);
    // seen along the wall a brick is shorter than its height would have it: under three pixels its joints are gone too
    const at = (/** @type {number} */ x) => { const c = paint("brick_block", 2, { u: x, v: 0.36, foot: 0.08, slant: 0.35, d: { x: 0.937, y: 0, z: 0.35 } }); return (c[2] / c[0]).toFixed(4); };
    assert.equal(new Set(Array.from({ length: 64 }, (_, n) => at((n + 0.5) / 64))).size, 1);
});
/** The pixels, n x n, of a wall seen square-on, `foot` blocks wide each. */
const wallOf = (/** @type {string} */ type, /** @type {number} */ foot, n = 60, tint = /** @type {number[] | null} */ (null)) => Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => { const a = (x + 0.5) * foot, b = (y + 0.5) * foot; return paint(type, 2, { cx: Math.floor(a), cy: 64 + Math.floor(b), u: a % 1, v: b % 1, foot }, { tint }); }));
test("patterns: a course of bricks is one unbroken row of pixels, as many rows as there are courses, evenly apart, while a course is a pixel and a half high", () => {
    // averaged, a joint fell into one row, into two or between them: 36 rows for 25 courses, and gaps from one to four; the courses dissolved into salt and pepper
    for (const foot of [0.07, 0.09, 0.115, 0.13, 0.145, 0.16]) {
        const n = 90, rows = wallOf("brick_block", foot, n).map((row) => row.map((c) => c[2] / c[0])), least = rows.map((row) => Math.min(...row)), pale = least.map((v, y) => (v > 1.08 * Math.min(...least) ? y : -1)).filter((y) => y >= 0), pitch = 0.25 / foot;
        for (const y of pale) assert.ok(Math.max(...rows[y]) < 1.0001 * least[y], `at ${foot}: row ${y} is broken`);
        assert.ok(Math.abs(pale.length - n / pitch) <= 1, `at ${foot}: ${pale.length} joints for ${n / pitch} courses`);
        for (let k = 1; k < pale.length; k++) assert.ok(Math.abs(pale[k] - pale[k - 1] - pitch) < 1, `at ${foot}: ${pale[k] - pale[k - 1]} pixels between two joints, a course is ${pitch}`);
    }
});
test("patterns: while a brick is two pixels high it is lighter above than below; farther off it has one tone and its joint another, less red, or the lines of the courses break", () => {
    const at = (/** @type {number} */ v, /** @type {number} */ foot) => paint("brick_block", 2, { u: 0.45, v, foot })[0]; for (const foot of [0.065, 0.075]) assert.ok(at(0.2, foot) > 1.15 * at(0.1, foot), `at ${foot}: ${at(0.2, foot)} over ${at(0.1, foot)}`);
    for (const foot of [0.1, 0.16]) {
        const tones = new Map(wallOf("brick_block", foot, 40).flat().map((c) => [c.map((v) => v.toFixed(6)).join(), c])), [brick, joint] = [...tones.values()].sort((a, b) => a[1] - b[1]); assert.equal(tones.size, 2, `at ${foot}`);
        assert.ok(joint[0] <= brick[0] && joint[1] > brick[1] && joint[2] > brick[2], `at ${foot}: ${brick}, joint ${joint}`);
    }
});
test("patterns: beyond its courses a brick wall is quiet: every second joint is one level line, all over the wall alike, then it is plain; its mean stays", () => {
    // whole bricks that differed a little were blotches on a roof at dusk and in rain; lines of a twentieth were gone there, on one code of the palette with the bricks
    const plain = paint("brick_block", 2, { foot: 2 });
    for (const foot of [0.18, 0.23, 0.29, 0.33, 0.37, 0.41]) {
        const w = wallOf("brick_block", foot, 72), rows = w.map((row) => row[0][1]), most = Math.max(...rows), lines = rows.flatMap((v, y) => (v === most ? [y] : [])), pitch = 0.5 / foot;
        w.forEach((row, y) => assert.ok(row.every((c) => c[1] === rows[y]), `at ${foot}: row ${y} is broken`));
        assert.ok(Math.abs(lines.length - 72 / pitch) <= 1, `at ${foot}: ${lines.length} lines for ${72 / pitch}`); for (let k = 1; k < lines.length; k++) assert.ok(Math.abs(lines[k] - lines[k - 1] - pitch) < 1, `at ${foot}: ${lines[k] - lines[k - 1]} pixels between two lines, not ${pitch}`);
        const line = most / Math.min(...rows) - 1; assert.ok(line < 0.18 && line > (foot < 0.31 ? 0.14 : 0.02), `at ${foot}: ${most} against ${Math.min(...rows)}`); for (let n = 0; n < 3; n++) { const m = w.flat().reduce((q, c) => q + c[n], 0) / 72 ** 2; assert.ok(Math.abs(m / plain[n] - 1) < 0.01, `at ${foot}: a mean of ${m}, not ${plain[n]}`); }
    }
    for (const foot of [0.44, 0.6]) assert.equal(new Set(wallOf("brick_block", foot, 72).flat().map(String)).size, 1, `at ${foot}`);
});
test("patterns: a brick wall far off keeps to hues between its bricks and its mortar: no pink, no orange pixel", () => {
    // near by, the first and the last of the wall's own hues, as green against red
    const hues = (/** @type {number} */ foot) => Array.from({ length: 1024 }, (_, n) => { const c = paint("brick_block", 2, { cx: n & 3, cy: 64 + ((n >> 2) & 3), u: ((n * 7) % 64 + 0.5) / 64, v: ((n * 13 + (n >> 6)) % 64 + 0.5) / 64, foot }); return [c[1] / c[0], c[2] / c[0]]; }), near = hues(0.01), least = Math.min(...near.map((h) => h[0])), most = Math.max(...near.map((h) => h[0]));
    for (const foot of [0.08, 0.11, 0.16, 0.22]) for (const [g, b] of hues(foot)) {
        assert.ok(g > least - 0.03 && g < most + 0.03, `at ${foot}: green ${g} of red, near by ${least} to ${most}`);
        // blue rises with green as from brick to mortar: on one line through both
        const share = (g - least) / (most - least), blue = near.map((h) => h[1]), want = Math.min(...blue) + share * (Math.max(...blue) - Math.min(...blue)); assert.ok(Math.abs(b - want) < 0.06, `at ${foot}: green ${g}, blue ${b}, not ${want}`);
    }
});
test("patterns: a log's bark keeps its upright marks at a middle distance: at half a post's contrast it stood there as a plain brown plank", () => {
    // one cell of a coarser size left 0.54 of it at 0.13 and 0.49 at 0.2
    for (const type of ["oak_log", "spruce_log"]) for (const foot of [0.13, 0.2]) assert.ok(contrast(type, 2, foot) > 0.57 * contrast(type, 2, 0.02), `${type} at ${foot}: ${contrast(type, 2, foot)} of ${contrast(type, 2, 0.02)}`);
});
test("patterns: a lawn from ten to thirty blocks on keeps a calm grain, and no two neighbours lie alike more often than chance has it, along any line", () => {
    for (const [foot, least] of [[0.07, 0.06], [0.13, 0.045], [0.2, 0.03]]) assert.ok(contrast("grass_block", 0, foot) > least && contrast("grass_block", 0, foot) < 0.1, `at ${foot}: ${contrast("grass_block", 0, foot)}`);
    // before, blocks in a row along z lay alike for 25 blocks, and their texels ran together into a fan of streaks
    const look = (/** @type {number} */ cx, /** @type {number} */ cz) => [0.1, 0.35, 0.6, 0.85].map((u) => paint("grass_block", 0, { cx, cz, u, v: 0.4, foot: 0.02 }, { tint: FOLIAGE })[1].toFixed(4)).join();
    for (const [dx, dz] of [[1, 0], [0, 1], [1, 1], [1, -1], [2, 1], [1, 2]]) {
        let same = 0, run = 0, longest = 0; for (let n = 0; n < 1600; n++) { const x = n % 40, z = 100 * ((n / 40) | 0), a = look(x * dx, z + x * dz) === look((x + 1) * dx, z + (x + 1) * dz); same += a ? 1 : 0; run = a ? run + 1 : 0; longest = Math.max(longest, run); }
        // eight ways to lie
        assert.ok(same / 1600 < 0.18 && longest < 8, `along ${dx}, ${dz}: ${same} of 1600 alike, ${longest} in a row`);
    }
});
test("patterns: on a wall seen square-on they have one size, however far from the picture's middle: a change of size drew a ring on it", () => {
    for (const type of ["stone", "cobblestone", "white_wool"]) for (const near of [0.05, 0.07, 0.1, 0.14]) for (let n = 0; n < 64; n++) {
        const at = { cx: n & 7, cy: 64 + (n >> 3), u: ((n * 7) % 16 + 0.5) / 16, v: ((n * 11) % 16 + 0.5) / 16 }, want = paint(type, 2, { ...at, foot: near });
        // the same wall, `near` blocks a pixel where the ray meets it upright, further where it slants
        for (const slant of [0.95, 0.8, 0.64]) assert.deepEqual(paint(type, 2, { ...at, foot: near / slant, slant, d: { x: Math.sqrt(1 - slant * slant), y: 0, z: slant } }), want, `${type} ${near} slant ${slant}`);
    }
});
test("patterns: on sand and lawn no stripe runs from block to block to the horizon, however flat they are seen", () => {
    for (const type of ["sand", "grass_block", "dirt"]) for (const along of [true, false]) for (const foot of [0.12, 0.2, 0.3]) {
        // seen so flat that a cell is as long as the block
        const d = along ? { x: 0.98, y: -0.17, z: 0.05 } : { x: 0.05, y: -0.17, z: 0.98 }, all = [], rows = [];
        for (let o = 0; o < 16; o++) { let q = 0; for (let b = 0; b < 128; b++) { const g = paint(type, 0, { ...(along ? { cx: b, u: 0.4, v: (o + 0.5) / 16 } : { cz: b, u: (o + 0.5) / 16, v: 0.4 }), foot, slant: 0.17, d })[1]; q += g; all.push(g); } rows.push(q / 128); }
        const dev = (/** @type {number[]} */ l) => { const m = l.reduce((a, b) => a + b, 0) / l.length; return Math.sqrt(l.reduce((a, v) => a + (v - m) ** 2, 0) / l.length); };
        if (dev(all) > 1e-6) assert.ok(dev(rows) < 0.3 * dev(all), `${type} at ${foot}: rows ${dev(rows)} of ${dev(all)}`);
    }
});
test("patterns: a picture of one block (a crafting table, a chest) stands in its own block; a grass block's edge is ragged near by and one level line from afar", () => {
    for (const [type, dir, tag] of /** @type {[string, number, number][]} */ ([["crafting_table", 2, 0], ["chest", 2, 3], ["bookshelf", 4, 0], ["furnace", 2, 3], ["barrel", 0, 0]])) for (const foot of [0.02, 0.08, 0.12]) for (let n = 0; n < 16; n++) {
        const at = { u: ((n * 5) % 16 + 0.5) / 16, v: (n + 0.5) / 16, foot }; for (const cell of [{ cx: 1, cz: 3 }, { cx: 6, cy: 69, cz: 9 }]) assert.deepEqual(paint(type, dir, { ...at, ...cell }, { tag }), paint(type, dir, at, { tag }), `${type} at ${foot}`);
    }
    // from some 25 blocks on such a picture is its mean; a birch keeps its dark marks twice as far, else it stands there as a white post
    assert.ok(contrast("crafting_table", 2, 0.23) < 1e-6 && contrast("birch_log", 2, 0.23) > 0.04 && contrast("birch_log", 2, 0.46) < 1e-6, `birch: ${contrast("birch_log", 2, 0.23)}`);
    /** How green a place of its side is. */
    const green = (/** @type {number} */ u, /** @type {number} */ v, /** @type {number} */ foot) => { const c = paint("grass_block", 2, { u, v, foot }, { tint: FOLIAGE }); return c[1] / c[0]; }, us = Array.from({ length: 16 }, (_, k) => (k + 0.5) / 16);
    for (const foot of [0.02, 0.1, 0.2, 0.3]) assert.ok(green(0.4, 0.97, foot) > 1.15 * green(0.4, 0.2, foot), `${foot}: green above, earth below`);
    const wide = (/** @type {number} */ foot, /** @type {number} */ v) => { const g = us.map((u) => green(u, v, foot)); return Math.max(...g) / Math.min(...g); };
    assert.ok([0.72, 0.78, 0.84].some((v) => wide(0.02, v) > 1.5), "ragged"); for (const foot of [0.09, 0.12, 0.2, 0.29]) for (const v of [0.72, 0.78, 0.84, 0.97]) assert.ok(wide(foot, v) < 1.1, `level at ${foot}, ${v}: ${wide(foot, v)}`);
    // half a block a pixel: the line of a far step is greener than its share of the upper half
    const c = paint("grass_block", 2, { u: 0.4, v: 0.97, foot: 0.4 }, { tint: FOLIAGE }), e = paint("grass_block", 2, { u: 0.4, v: 0.2, foot: 0.4 }, { tint: FOLIAGE }); assert.ok((c[1] / c[0]) / (e[1] / e[0]) > 1.33, `${c} over ${e}`);
});

test("patterns: far away a grass block's side is as green as the pixel covers of its edge, not all or nothing: else green lines crawl over a slope", () => {
    const green = (/** @type {number} */ v, /** @type {number} */ foot) => { const c = paint("grass_block", 2, { u: 0.4, v, foot }, { tint: FOLIAGE }); return c[1] / c[0]; };
    for (const foot of [0.4, 0.5, 0.6]) {
        const l = Array.from({ length: 33 }, (_, n) => green(n / 32, foot)), least = Math.min(...l), most = Math.max(...l); assert.ok(most > 1.1 * least, `${foot}: an edge is there`);
        for (let n = 1; n < l.length; n++) assert.ok(Math.abs(l[n] - l[n - 1]) < 0.35 * (most - least), `${foot}: a jump at ${n / 32}: ${l[n - 1]} to ${l[n]}`);
    }
    assert.ok(green(0.97, 0.4) > green(0.97, 0.6) && green(0.97, 0.6) > green(0.97, 0.8), "the more a pixel covers, the less of it is edge");
});

/** How like a tile is to itself moved or mirrored: 1 the same, 0 nothing in common. */
function likeness(/** @type {string} */ name, /** @type {(x: number, y: number) => number} */ of) { const t = texels(name)[0], m = t.reduce((a, b) => a + b, 0) / 256; let s = 0, d = 0; for (let k = 0; k < 256; k++) { s += (t[k] - m) * (t[of(k & 15, k >> 4)] - m); d += (t[k] - m) ** 2; } return s / d; }
test("patterns: stone is short level dashes in a few greys, the same in every block; no stone, sand, cloth or bark is its own mirror image", () => {
    assert.ok(new Set(texels("rock")[0].map((v) => v.toFixed(3))).size <= 5, "a few greys"); const next = (/** @type {number} */ x, /** @type {number} */ y) => (y << 4) | ((x + 1) & 15), under = (/** @type {number} */ x, /** @type {number} */ y) => (((y + 1) & 15) << 4) | x;
    assert.ok(likeness("rock", next) > 0.35 && likeness("rock", under) < 0, "longer than high"); assert.ok(likeness("cloth", next) > 0.3 && likeness("cloth", under) < 0, "a weave");
    // 0.3.0's: rock 0.50 and courses 0.96 about the upright, cloth 0.64
    for (const name of ["rock", "fine", "cobbles", "cloth", "earth", "lawn", "foliage", "sprigs"]) for (const of of [(/** @type {number} */ x, /** @type {number} */ y) => (y << 4) | (15 - x), (/** @type {number} */ x, /** @type {number} */ y) => ((15 - y) << 4) | x]) assert.ok(likeness(name, of) < 0.35, `${name}: ${likeness(name, of)}`);
    // level lines and streaks are their own mirror image; the marks between them are not
    for (const name of ["courses", "birch"]) assert.ok(likeness(name, (x, y) => (y << 4) | (15 - x)) < 0.5 && likeness(name, (x, y) => ((15 - y) << 4) | x) < 0.35, name);
    for (const type of ["stone", "sandstone", "cobblestone", "blue_wool", "spruce_log"]) for (let n = 0; n < 32; n++) { const at = { u: ((n * 5) % 16 + 0.5) / 16, v: ((n * 3) % 16 + 0.5) / 16, foot: 0.01 }; assert.deepEqual(paint(type, 4, { ...at, cx: 4, cy: 71, cz: -9 }), paint(type, 4, at), `${type}: a wall turns no block's pattern`); }
});

/** The codes the sixteen by sixteen texels of a face get, seen near; light: 1 full daylight. */
const codesOf = (/** @type {string} */ type, /** @type {number} */ dir, light = 1) => Array.from({ length: 256 }, (_, k) => { const c = paint(type, dir, { u: ((k & 15) + 0.5) / 16, v: 1 - ((k >> 4) + 0.5) / 16, foot: 0.004 }); return nearestCode(c[0] * light, c[1] * light, c[2] * light); });
test("patterns: a wool's weave outlives the palette on every side, yellow stays golden", () => {
    for (const dye of ["white", "yellow", "red", "blue", "green", "black", "gray", "light_blue", "orange", "purple"]) for (const dir of [0, 2, 4]) {
        if (dye === "black" && dir === 2) continue;   // the palette has one code there
        const codes = codesOf(`${dye}_wool`, dir); let flat = 0; for (let y = 0; y < 16; y++) if (new Set(codes.slice(16 * y, 16 * y + 16)).size === 1) flat++;
        // 0.3.0's blue: ten of sixteen rows in one code, bands
        assert.ok(flat <= 3, `${dye} dir ${dir}: ${flat} rows of one colour`);
        if (dye === "yellow") for (const c of new Set(codes)) { const [r, g, b] = codeRgb(c); assert.ok(r > 1.11 * g && r < 1.5 * g && g > 2 * b, `yellow dir ${dir}: ${[r, g, b]}, neither olive nor orange`); }
    }
});
test("patterns: yellow and red wool keep their weave in the shade as well; blue wool stays blue there, never the water's teal; red has no brown stitch", () => {
    // the first drawing's yellow: at 0.55 one colour on the whole side
    for (const dye of ["yellow", "red"]) for (const dir of [0, 2, 4]) for (const light of [1, 0.85, 0.7, 0.55]) { const codes = codesOf(`${dye}_wool`, dir, light); let flat = 0; for (let y = 0; y < 16; y++) if (new Set(codes.slice(16 * y, 16 * y + 16)).size === 1) flat++; assert.ok(flat <= 4, `${dye} dir ${dir} at ${light}: ${flat} rows of one colour`); }
    // (4, 25, 73) and (6, 18, 47) are nearer in CIELAB than the next blue, and look green beside it
    for (const dir of [0, 2, 4]) for (let light = 1; light > 0.39; light -= 0.03) for (const c of new Set(codesOf("blue_wool", dir, light))) { const [r, g, b] = codeRgb(c); assert.ok(g < 1.6 * r && b > 2 * g, `dir ${dir} at ${light.toFixed(2)}: ${[r, g, b]}`); }
    // red: one pixel in five was olive-brown, in level rows; yellow: its light stitches lean to green, as the game's do, and no further (in deep shade the palette has no gold between)
    for (const dir of [0, 2, 4]) for (let light = 1; light > 0.39; light -= 0.03) {
        for (const c of new Set(codesOf("red_wool", dir, light))) { const [r, g, b] = codeRgb(c); assert.ok(r > 2.5 * g && b < 1.5 * g + 2 && g < 2 * b + 5, `red dir ${dir} at ${light.toFixed(2)}: ${[r, g, b]}`); }
        for (const c of new Set(codesOf("yellow_wool", dir, light))) { const [r, g, b] = codeRgb(c); assert.ok(r > 1.07 * g && r < 1.7 * g && g > 2 * b, `yellow dir ${dir} at ${light.toFixed(2)}: ${[r, g, b]}`); }
    }
    // and on the whole it has the wool's colour: dark stitches of the same gold drew it to orange
    { const at = codesOf("yellow_wool", 4).map((c) => labOf(...codeRgb(c))), mean = [0, 1, 2].map((n) => at.reduce((a, q) => a + q[n], 0) / 256), own = labOf(...(/** @type {[number, number, number]} */ (groundOf("minecraft:yellow_wool")[4].map((/** @type {number} */ v) => v * 255)))); assert.ok(Math.hypot(...mean.map((v, n) => v - own[n])) < 3, `${mean} for ${own}`); }
    // the weave is soft: the game's near faces have .078, .041 and .092
    for (const [dye, most] of /** @type {[string, number][]} */ ([["red", 0.08], ["yellow", 0.07], ["blue", 0.13]])) { const l = codesOf(`${dye}_wool`, 4).map((c) => { const [r, g, b] = codeRgb(c); return 0.299 * r + 0.587 * g + 0.114 * b; }), m = l.reduce((a, b) => a + b, 0) / 256, d = Math.sqrt(l.reduce((a, v) => a + (v - m) ** 2, 0) / 256) / m; assert.ok(d > 0.025 && d < most, `${dye}: ${d}`); }
});
test("patterns: no mark that shows which block it is on: mossy cobbles without an upright bar, birch marks and the joints of planks of many lengths", () => {
    /** The runs of texels in a tile's row for which `is` holds, round its edge. */
    const runs = (/** @type {boolean[]} */ row) => { const from = row.indexOf(false); if (from < 0) return [row.length]; const out = []; let n = 0; for (let k = 1; k <= row.length; k++) if (row[(from + k) % row.length]) n++; else if (n > 0) { out.push(n); n = 0; } return out; };
    const at = (/** @type {string} */ name) => { const t = texels(name); return (/** @type {number} */ x, /** @type {number} */ y) => t.reduce((a, p) => a + p[(y & 15) * 16 + (x & 15)], 0) / t.length; }, every = Array.from({ length: 16 }, (_, k) => k);
    const moss = at("mossCobbles"); for (const x of every) { const mean = every.reduce((a, y) => a + moss(x, y), 0) / 16, pale = Math.max(0, ...runs(every.map((y) => moss(x, y) > 1.2))); assert.ok(Math.abs(mean - 1) < 0.16 && pale < 6, `column ${x}: ${mean.toFixed(2)}, ${pale} pale texels on end`); }   // it had 1.21, and six
    const birch = at("birch"), marks = every.flatMap((y) => runs(every.map((x) => birch(x, y) < -1)).filter((n) => n > 1)); assert.ok(new Set(marks).size >= 3 && Math.max(...marks) >= 7 && Math.min(...marks) <= 3, `birch marks ${marks}`);
    // twice as many as the game's stood there; and they gather at the trunk's edges, where its two sides meet in one mark
    const dark = every.flatMap((y) => every.filter((x) => birch(x, y) < -1)), edge = dark.filter((x) => x < 4 || x > 11).length; assert.ok(dark.length > 16 && dark.length < 32 && edge > 0.6 * dark.length, `birch: ${dark.length} dark texels, ${edge} near the edges`);
    assert.ok(every.some((y) => birch(0, y) < -1 && birch(15, y) < -1), "a mark goes over the edge");
    const wood = at("planks"), joints = every.filter((y) => every.every((x) => wood(x, y) < -0.8)); assert.equal(joints.length, 4, "four boards");
    for (const y of joints) { const tones = every.map((x) => wood(x, y).toFixed(1)); assert.ok(new Set(tones).size >= 3, `joint ${y} has ${new Set(tones).size} tones`); assert.ok(Math.max(...every.map((x) => wood(x, y))) - Math.min(...every.map((x) => wood(x, y))) > 1, `joint ${y} is one even line`); }
    assert.equal(new Set(joints.map((y) => every.map((x) => wood(x, y).toFixed(1)).join())).size, 4, "no two alike");
});
test("patterns: planks are boards of one hue with unbroken joints between them, after the palette as well", () => {
    // oak had pairs of light orange dashes in every block, birch boards of olive, tan and brown, and texels of its joints as light as the boards
    for (const type of ["oak_planks", "birch_planks"]) for (const dir of [2, 4]) {
        const rgb = codesOf(type, dir).map(codeRgb), light = rgb.map(([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b), rows = Array.from({ length: 16 }, (_, y) => light.slice(16 * y, 16 * y + 16).reduce((a, v) => a + v, 0)), dark = rows.map((v, y) => [v, y]).sort((a, b) => a[0] - b[0]).slice(0, 4).map((q) => q[1]);
        assert.equal(new Set(dark.map((y) => y & 3)).size, 1, "a joint every four texels");
        const inJoint = light.filter((_, k) => dark.includes(k >> 4)), board = light.filter((_, k) => !dark.includes(k >> 4)), hue = rgb.filter((_, k) => !dark.includes(k >> 4)).map(([r, g]) => r / g), mean = board.reduce((a, b) => a + b, 0) / board.length;
        assert.ok(Math.max(...inJoint) < 0.92 * Math.min(...board), `${type} ${dir}: a joint's ${Math.max(...inJoint)}, a board's ${Math.min(...board)}`);
        assert.ok(Math.max(...board) < 1.1 * mean, `${type} ${dir}: a dash of ${Math.max(...board)} on boards of ${mean}`);
        assert.ok(Math.max(...hue) < 1.09 * Math.min(...hue), `${type} ${dir}: red against green ${Math.min(...hue)} to ${Math.max(...hue)}`);
    }
});
test("patterns: a blue wool wall that darkens to its foot has no hard edge across the block", () => {
    // its corner shade takes the light down row by row; the drawing before lost a seventh at one place, between two of the palette's blues
    let last = 0; for (let light = 1; light > 0.55; light *= 0.97) { const now = codesOf("blue_wool", 2, light).reduce((a, c) => { const [r, g, b] = codeRgb(c); return a + 0.299 * r + 0.587 * g + 0.114 * b; }, 0) / 256; if (last > 0) assert.ok(now > 0.9 * last, `at ${light.toFixed(2)}: ${now} after ${last}`); last = now; }
});
test("patterns: the bark of a spruce is the dark brown of the game, mossy cobbles are grey with moss, birch bark is a neutral white", () => {
    // near faces of the recorded screens: spruce east / west (35, 22, 10), birch north / south without a tint
    const at = (/** @type {string} */ type, /** @type {number} */ dir) => meanOf(patterns.of("minecraft:" + type, false), face("minecraft:" + type, dir), [0, 64, 0], 0.01).map((v) => v * 255);
    for (const [type, dir, want] of /** @type {[string, number, number[]][]} */ ([["spruce_log", 4, [35, 22, 10]], ["spruce_log", 2, [47, 30, 13]], ["mossy_cobblestone", 4, [66, 71, 56]]])) assert.ok(at(type, dir).every((v, c) => Math.abs(v - want[c]) < 2), `${type}: ${at(type, dir)}`);
    for (const dir of [2, 4]) { const [r, g, b] = at("birch_log", dir); assert.ok(r - b < 5 && r >= g && g >= b, `birch: ${[r, g, b]}`); }
});
test("patterns: spruce and birch have leaves of their own, spruce a regular weave, and few places of a crown are near black", () => {
    const tileOf = (/** @type {string} */ name) => familyOf("minecraft:" + name)?.up?.tile; assert.deepEqual(["spruce_leaves", "birch_leaves", "oak_leaves", "acacia_leaves"].map(tileOf), ["needles", "sprigs", "foliage", "foliage"]);
    const t = texels("needles")[0]; for (let k = 0; k < 256; k++) if (t[k] < -1.2) assert.equal(k & 1, 0, "a gap stands in every other column only");
    for (const type of ["spruce_leaves", "birch_leaves", "oak_leaves"]) for (const foot of [0.02, 0.08, 0.13, 0.2]) {
        const g = []; for (let n = 0; n < 1024; n++) g.push(paint(type, 2, { cx: n >> 8, cy: 64 + ((n >> 8) & 1), u: ((n & 15) + 0.5) / 16, v: (((n >> 4) & 15) + 0.5) / 16, foot }, { tint: FOLIAGE })[1]);
        const mean = g.reduce((a, b) => a + b, 0) / 1024, dark = g.filter((v) => v < 0.5 * mean).length / 1024; assert.ok(dark < (foot < 0.05 ? 0.27 : foot < 0.1 ? 0.1 : 0.05), `${type} at ${foot}: ${dark} below half its mean`);
    }
});
test("patterns: a crown is green with dark gaps in it, not dark with light bars on it; its tones are whole steps that add up to nothing", () => {
    // measured on the game's near crowns (2x zoom: a texel two pixels wide): 0.36 to 0.38 of a birch is gap, 0.22 to 0.3 of an oak. The drawing before 0.3.1: 57 and 60 of a hundred texels dark, dark bars of 15 and light ones of 10
    for (const [name, gaps, tones] of /** @type {[string, number, number[]][]} */ ([["foliage", 4 / 16, [-4, -3, -1, 1, 2, 3]], ["sprigs", 6 / 16, [-4, -3, 1, 2, 3, 5]]])) {
        const t = texels(name)[0], share = (/** @type {(v: number) => boolean} */ is) => t.filter(is).length / 256, step = stepOf(name);
        /** The longest level run, over the tile's edge as well; up: the longest upright one. */
        const run = (/** @type {(v: number) => boolean} */ is, up = false) => { let most = 0; for (let y = 0; y < 16; y++) for (let x = 0, n = 0; x < 32; x++) { n = is(up ? t[((x & 15) << 4) | y] : t[(y << 4) | (x & 15)]) ? n + 1 : 0; most = Math.max(most, n); } return most; };
        assert.equal(share((v) => v < -0.5), gaps, name);
        for (const up of [false, true]) assert.ok(run((v) => v > 0.5, up) <= 5 && run((v) => v < -0.5, up) <= 4, `${name}: bars of ${run((v) => v > 0.5, up)} and ${run((v) => v < -0.5, up)}`);
        // whole steps: so a pixel half on a leaf and half on a gap gets a tone the crown has anyway (patterns.js crown puts its tones in these steps)
        assert.ok(step > 0.3 && step < 0.45, `${name}: ${step}`); assert.deepEqual([...new Set([...t].map((v) => Math.round(v / step)))].sort((a, b) => a - b), tones, name);
        for (const v of t) assert.ok(Math.abs(v / step - Math.round(v / step)) < 1e-4, `${name}: ${v / step}`);
        assert.equal(tile(name).unit, step);
    }
    for (const name of TILE_NAMES) if (name !== "foliage" && name !== "sprigs") { assert.equal(stepOf(name), 0, name); assert.equal(tile(name).unit, 0, name); }
    // a birch has an even share of gaps in every square of four texels each way, wherever it is laid: no hole in the crown, no dark blotch
    const birch = texels("sprigs")[0]; for (let k = 0; k < 256; k++) { let dark = 0; for (let n = 0; n < 16; n++) if (birch[((((k >> 4) + (n >> 2)) & 15) << 4) | ((k + (n & 3)) & 15)] < -0.5) dark++; assert.ok(dark >= 3 && dark <= 9, `${dark} gaps of 16 at ${k}`); }
});
test("patterns: near by a crown is as strong as the game's, and falls as the game's does where its leaves run into one pixel", () => {
    // the game's own picture made as small as a photo: a birch's brightness strays by 0.43 of its mean at 2x zoom (a texel two pixels wide) and by 0.30 at a texel a pixel, an oak's by
    // 0.33 at two thirds of a texel a pixel and by 0.27 at one. 0.3.2 had one strength for both, 0.32 and 0.3: weak near by, and in patches. At a texel a pixel a crown has five
    // tones where the game has hundreds: for the game's step from one pixel to the next (0.22 of the mean an oak, 0.26 a birch) it strays a little more than the game, 0.33 and 0.32
    for (const [type, near, one] of /** @type {[string, number, number][]} */ ([["oak_leaves", 0.4, 0.33], ["birch_leaves", 0.45, 0.32]])) {
        const a = contrast(type, 2, 0.02), b = contrast(type, 2, 0.0625); assert.ok(Math.abs(a - near) < 0.03, `${type}: ${a} near by`); assert.ok(Math.abs(b - one) < 0.02, `${type}: ${b} at a texel a pixel`);
        /** The mean step from a pixel to the one beside it and the one over it, as a share of the mean. */
        const step = (/** @type {number} */ foot) => { const n = 72, w = wallOf(type, foot, n, FOLIAGE).map((row) => row.map((c) => c[1])), mean = w.flat().reduce((x, y) => x + y, 0) / (n * n); let sum = 0; for (let y = 1; y < n; y++) for (let x = 1; x < n; x++) sum += Math.abs(w[y][x] - w[y][x - 1]) + Math.abs(w[y][x] - w[y - 1][x]); return sum / (2 * (n - 1) ** 2) / mean; };
        // a dozen blocks off (0.07 to 0.08): the game's 0.22 and 0.26; 0.3.2's and a weaker middle stretch had two thirds of it
        assert.ok(Math.abs((step(0.07) + step(0.08)) / 2 - (type === "oak_leaves" ? 0.22 : 0.26)) < 0.03, `${type}: ${step(0.07)}, ${step(0.08)}`);
    }
    // a spruce's weave is one cell a pixel, not averaged: at full contrast its marks stood out half as strong again as in the game
    const k = contrast("spruce_leaves", 2, 0.02) / contrast("spruce_leaves", 2, 0.0625); assert.ok(k > 0.999 && k < 1.2, `spruce_leaves: ${k}`);
});
test("patterns: a crown has every step of its tile's tones where a texel is two pixels wide and more, and every other one beyond", () => {
    const tones = (/** @type {string} */ type, /** @type {number} */ foot) => new Set(wallOf(type, foot, 72, FOLIAGE).flat().map((c) => c[1].toFixed(5))).size;
    // a pixel that lies on a leaf and on a gap has a tone between theirs, one of the tile's own steps: at 2x zoom, or up to five blocks off (half a texel a pixel: 0.03125 of a block).
    // Kept up to seven blocks (a box of 0.8 texels), a crown that fills the picture took three times 0.3.2's signs and the ladder made it simpler (photo_draw.test), for nothing the eye sees
    for (const [type, some] of /** @type {[string, number][]} */ ([["oak_leaves", 5], ["birch_leaves", 6]])) {
        for (const foot of [0.02, 0.03]) assert.ok(tones(type, foot) > some + 1, `${type} at ${foot}: ${tones(type, foot)} tones`);
        for (const foot of [0.033, 0.04, 0.05, 0.065]) assert.ok(tones(type, foot) <= some, `${type} at ${foot}: ${tones(type, foot)} tones`);
    }
});
test("patterns: near by an oak is clumps and a birch a fine lattice of leaves and gaps, as in the game; neither is an even weave", () => {
    const beside = (/** @type {string} */ name, by = 1) => likeness(name, (x, y) => (y << 4) | ((x + by) & 15)), below = (/** @type {string} */ name, by = 1) => likeness(name, (x, y) => (((y + by) & 15) << 4) | x);
    const aslant = (/** @type {string} */ name) => (likeness(name, (x, y) => (((y + 1) & 15) << 4) | ((x + 1) & 15)) + likeness(name, (x, y) => (((y + 1) & 15) << 4) | ((x + 15) & 15))) / 2;
    // the game's oak, texel by texel (its own view at 2x zoom): like the one beside it 0.1, the one below 0.2, those aslant 0.2, two further on nothing. 0.3.2's clumps, flat inside: 0.34 and 0.41
    assert.ok(beside("foliage") > 0.1 && beside("foliage") < 0.3 && below("foliage") > 0.1 && below("foliage") < 0.3 && aslant("foliage") > 0.15, `foliage: ${beside("foliage")}, ${below("foliage")}, ${aslant("foliage")}`);
    // the game's birch: like the one beside and the one below 0.0, those aslant 0.1, the one two further on -0.2: leaves and gaps take turns. 0.3.2's clumps had 0.26 and 0.32, camouflage at 2x zoom
    assert.ok(Math.abs(beside("sprigs")) < 0.1 && Math.abs(below("sprigs")) < 0.1 && aslant("sprigs") > 0.05, `sprigs: ${beside("sprigs")}, ${below("sprigs")}, ${aslant("sprigs")}`);
    assert.ok(beside("sprigs", 2) < -0.12 && beside("sprigs", 2) > -0.35 && below("sprigs", 2) < -0.12 && below("sprigs", 2) > -0.35, `sprigs two apart: ${beside("sprigs", 2)}, ${below("sprigs", 2)}`);
    for (const name of ["foliage", "sprigs"]) for (const by of [2, 3, 4, 5]) assert.ok(beside(name, by) < 0.4 && below(name, by) < 0.4, `${name}: comes again every ${by} texels`);
});
test("patterns: a crown a dozen blocks off and more is drawn in three tones, and is not flat: with a fourth and a fifth a wood fills the snapshot, and the ladder takes the picture's steps for them", () => {
    for (const type of ["oak_leaves", "birch_leaves"]) for (const foot of [0.12, 0.17, 0.25]) {
        const painter = patterns.of("minecraft:" + type, false), s = face("minecraft:" + type, 2), tones = new Map();
        for (let n = 0; n < 144; n++) for (let q = 0; q < 256; q++) { const out = [...BASE]; painter.color(s, point({ cx: n % 12, cy: 60 + Math.floor(n / 12), u: ((q & 15) + 0.5) / 16, v: ((q >> 4) + 0.5) / 16, foot }), BASE, out); const k = (out[1] / BASE[1]).toFixed(3); tones.set(k, (tones.get(k) ?? 0) + 1); }
        const plain = Math.max(...tones.values()) / (144 * 256); assert.ok(tones.size === 3, `${type} at ${foot}: ${[...tones.keys()]}`); assert.ok(plain < 0.92, `${type} at ${foot}: ${plain} in one tone`);
    }
    for (const type of ["oak_leaves", "birch_leaves"]) {
        // the light tone is 0.25 to 0.3 over the mean, from a dozen blocks to where the grain begins. A third over it (0.95 of the tile's step) the palette, which has few greens
        // there, gave it a code half as light again on many a crown: pale specks 13 blocks off in water-low, where the game's lightest leaves are a quarter lighter
        for (const foot of [0.085, 0.1, 0.12, 0.15]) { const g = wallOf(type, foot, 48, FOLIAGE).flat().map((c) => c[1]), mean = g.reduce((a, b) => a + b, 0) / g.length, light = Math.max(...g) / mean - 1, dark = 1 - Math.min(...g) / mean; assert.ok(light > 0.24 && light < 0.3 && dark > 0.24 && dark < 0.3, `${type} at ${foot}: ${light} over the mean, ${dark} under it`); }
        // and a crown twenty blocks off is not plain beside one fourteen blocks off: with the last stretch at two thirds of the one before (0.65 after 0.95) its brightness strayed by
        // 0.58 of the nearer crown's, 0.6 of the game's (water-low: two crowns side by side, one speckled, one flat). The game's two stray alike
        const [near, far] = [0.09, 0.13].map((foot) => contrast(type, 2, foot)); assert.ok(far > 0.75 * near && far < near, `${type}: ${near} at 14 blocks, ${far} at 20`);
    }
});
test("patterns: a crown at a middle distance is a grain of single pixels, as many light as dark, each unlike the one beside it; far off it is plain", () => {
    // marks two pixels wide looked like camouflage, and an average over the leaves is one flat tone there
    for (const type of ["oak_leaves", "birch_leaves", "acacia_leaves", "spruce_leaves"]) {
        for (const foot of [0.16, 0.2, 0.25, 0.31, 0.45, 0.6]) {
            const n = 72, w = wallOf(type, foot, n, FOLIAGE).map((row) => row.map((c) => c[1])), tones = [...new Set(w.flat().map((v) => v.toFixed(5)))].map(Number).sort((a, b) => a - b); assert.equal(tones.length, 3, `${type} at ${foot}: ${tones}`);
            const kind = w.map((row) => row.map((v) => (v < (tones[0] + tones[1]) / 2 ? -1 : v > (tones[1] + tones[2]) / 2 ? 1 : 0))), share = (/** @type {number} */ s) => kind.flat().filter((v) => v === s).length / (n * n);
            assert.ok(Math.abs(share(1) - 0.31) < 0.06 && Math.abs(share(-1) - 0.31) < 0.06, `${type} at ${foot}: ${share(1)} light, ${share(-1)} dark`);
            const across = alike(kind.flatMap((row) => row.slice(1)), kind.flatMap((row) => row.slice(0, -1))), down = alike(kind.slice(1).flat(), kind.slice(0, -1).flat()); assert.ok(across < 0.5 && down < 0.5, `${type} at ${foot}: ${across} across, ${down} down`);
        }
        assert.ok(contrast(type, 2, 0.7, FOLIAGE) < 1e-6, `${type}: plain`);
    }
    // no ring where the drawn leaves give way to it
    for (const type of ["oak_leaves", "birch_leaves", "acacia_leaves"]) { const near = contrast(type, 2, 0.156, FOLIAGE), far = contrast(type, 2, 0.1565, FOLIAGE); assert.ok(far > 0.8 * near && far < 1.25 * near, `${type}: ${near}, then ${far}`); }
});
test("patterns: a crown's side seen almost from its edge has the grain too: averaged over so many texels along it was a flat patch beside the textured front", () => {
    for (const type of ["oak_leaves", "spruce_leaves"]) {
        const tones = new Set(); for (let n = 0; n < 256; n++) tones.add(paint(type, 4, { cz: n >> 4, cy: 64 + (n & 3), u: ((n * 7) % 16 + 0.5) / 16, v: ((n >> 2) % 4 + 0.5) / 4, foot: 0.1, slant: 0.2, d: { x: 0.2, y: 0, z: 0.98 } }, { tint: FOLIAGE })[1].toFixed(5));
        assert.equal(tones.size, 3, `${type}: ${[...tones]}`);
    }
});
test("patterns: a crown nearer than two and a half texels a pixel has the fine grain of its leaves, no wide marks: those look like camouflage there", () => {
    /** Of pixels beside each other, across and down, the share that differ. */
    const grain = (/** @type {string} */ type, /** @type {number} */ foot) => { const n = 72, w = wallOf(type, foot, n, FOLIAGE).map((row) => row.map((c) => c[1].toFixed(5))); let q = 0; for (let y = 1; y < n; y++) for (let x = 1; x < n; x++) q += (w[y][x] !== w[y][x - 1] ? 1 : 0) + (w[y][x] !== w[y - 1][x] ? 1 : 0); return q / (2 * (n - 1) ** 2); };
    // (in the last stretch before the grain half of all neighbours are alike: its box is 1.8 pixels wide, or the woods of water-low need 220 signs more)
    for (const type of ["oak_leaves", "birch_leaves", "acacia_leaves"]) for (const foot of [0.05, 0.065, 0.08, 0.1, 0.13, 0.15]) assert.ok(grain(type, foot) > (foot < 0.12 ? 0.5 : 0.45), `${type} at ${foot}: ${grain(type, foot)}`);
});
test("patterns: a crown is no salt and pepper: a pixel is like the one over it and the one beside it, an oak's more than a birch's, and an oak's clump is lit on top", () => {
    /** How alike the pixels over each other (beside each other) are on a wall of crown. */
    const over = (/** @type {string} */ type, /** @type {number} */ foot, side = false) => { const n = 72, w = wallOf(type, foot, n, FOLIAGE).map((row) => row.map((c) => c[1])); return side ? alike(w.flatMap((row) => row.slice(1)), w.flatMap((row) => row.slice(0, -1))) : alike(w.slice(1).flat(), w.slice(0, -1).flat()); };
    // the game, made as small as the photo, a dozen blocks off: an oak 0.45 to 0.55, a birch 0.3 (with the crown's light and shade in it, which a wall has not); round tufts had 0.1 to 0.2
    for (const foot of [0.065, 0.08, 0.1, 0.12]) for (const side of [false, true]) assert.ok(over("oak_leaves", foot, side) > (side ? 0.18 : 0.25), `oak_leaves at ${foot}: ${over("oak_leaves", foot, side)}`);
    // a birch's leaves and gaps take turns texel by texel: averaged, a pixel is like its neighbour where a texel is as wide, and no longer where it covers two; never unlike it (a chequer is dither grain)
    for (const side of [false, true]) { assert.ok(over("birch_leaves", 0.05, side) > 0.25 && over("birch_leaves", 0.065, side) > 0.15, `birch_leaves: ${over("birch_leaves", 0.05, side)}, ${over("birch_leaves", 0.065, side)}`); for (const foot of [0.08, 0.1, 0.12, 0.15]) assert.ok(over("birch_leaves", foot, side) > -0.1, `birch_leaves at ${foot}: ${over("birch_leaves", foot, side)}`); }
    // what tells a birch's lattice from patches and from noise: the pixel TWO further on is unlike this one, 8 to 16 blocks off, across and down. The game's own crown a dozen blocks
    // off has -0.1 (with its light and shade in it); 0.3.2's patches of three and four texels had +0.03 to +0.19 on such a wall, camouflage at 2x zoom; noise has nothing either way
    const two = (/** @type {number} */ foot, side = false) => { const n = 72, w = wallOf("birch_leaves", foot, n, FOLIAGE).map((row) => row.map((c) => c[1])); return side ? alike(w.flatMap((row) => row.slice(2)), w.flatMap((row) => row.slice(0, -2))) : alike(w.slice(2).flat(), w.slice(0, -2).flat()); };
    for (const foot of [0.05, 0.065, 0.08, 0.1]) for (const side of [false, true]) assert.ok(two(foot, side) < -0.12, `birch_leaves at ${foot}: ${two(foot, side)} two pixels on`);
    // rows run from the top down: over an oak's light texel lies the dark between the clumps, under it the clump's own leaves
    { const t = texels("foliage")[0]; let up = 0, down = 0, n = 0; for (let k = 0; k < 256; k++) if (t[k] > 0.9) { n++; up += t[(k + 240) & 255]; down += t[(k + 16) & 255]; } assert.ok(n > 20 && down > up + 0.3 * n, `foliage: ${up / n} over, ${down / n} under`); }
});
test("patterns: near by the inside of a crown is dark, not black: no texel under a quarter of the mean", () => {
    for (const type of ["oak_leaves", "birch_leaves"]) { const g = []; for (let n = 0; n < 1024; n++) g.push(paint(type, 2, { cx: n >> 8, u: ((n & 15) + 0.5) / 16, v: (((n >> 4) & 15) + 0.5) / 16, foot: 0.02 }, { tint: FOLIAGE })[1]); const mean = g.reduce((a, b) => a + b, 0) / 1024, low = Math.min(...g) / mean; assert.ok(low > 0.25, `${type}: ${low}`); }
});
test("patterns: a birch keeps its dark dashes 45 blocks away, where another block's picture is long its mean", () => {
    for (const foot of [0.24, 0.28, 0.3]) assert.ok(contrast("birch_log", 2, foot) > 0.05 && contrast("crafting_table", 2, foot) < 1e-6, `${foot}: ${contrast("birch_log", 2, foot)}`);
});
test("patterns: a crown's top and underside are calmer than its sides, near and far", () => {
    for (const type of ["oak_leaves", "birch_leaves", "spruce_leaves"]) for (const foot of [0.03, 0.13, 0.25]) for (const dir of [0, 1]) assert.ok(contrast(type, dir, foot) < 0.9 * contrast(type, 2, foot), `${type} at ${foot}, ${dir}`);
});

// ── our own two blocks ──
/** The texels of one of the add-on's own textures (tools/make-assets.py: 8-bit RGBA, no filter): [r, g, b] at (x, y). @param {string} name @returns {(x: number, y: number) => number[]} */
function ourTexture(name) {
    const b = fs.readFileSync(new URL(`../../src/resource_pack/textures/blocks/filmcam/${name}.png`, import.meta.url)), data = [];
    for (let p = 8; b.toString("latin1", p + 4, p + 8) !== "IEND"; p += 12 + b.readUInt32BE(p)) if (b.toString("latin1", p + 4, p + 8) === "IDAT") data.push(b.subarray(p + 8, p + 8 + b.readUInt32BE(p)));
    const raw = inflateSync(Buffer.concat(data)); assert.equal(raw.length, 16 * 65, name); return (x, y) => [...raw.subarray(65 * y + 1 + 4 * x, 65 * y + 4 + 4 * x)];
}
const TABLE = "filmcam:darkroom_table", FRAME = "filmcam:photo_frame", SIDES = ["down", "up", "north", "south", "west", "east"];
test("patterns: our own table and frame look in a photo as their textures do: every face, whatever hangs in the frame", () => {
    /** @type {[string, number, number, string, number][]} type, direction code, tag, texture, the light of that side */
    const FACES = [[TABLE, 0, 0, "darkroom_table_top", 1], [TABLE, 1, 0, "darkroom_table_bottom", 0.5], [TABLE, 2, 0, "darkroom_table_side", 0.8], [TABLE, 5, 0, "darkroom_table_side", 0.6], [FRAME, 2, 1, "photo_frame_border", 0.8], ...["empty", "bw", "color", "night", "ir"].map((look, pic) => /** @type {[string, number, number, string, number]} */ ([FRAME, 4, 2 + pic, `photo_frame_${look}`, 0.6]))];
    for (const [type, dir, tag, name, light] of FACES) {
        const at = ourTexture(name), rim = type === FRAME ? 1 : 0; let near = 0, all = 0;   // the frame is 14 texels wide: no ray meets its outermost ones
        for (let y = rim; y < 16 - rim; y++) for (let x = rim; x < 16 - rim; x++) { const c = paint(type, dir, { u: (x + 0.5) / 16, v: 1 - (y + 0.5) / 16, foot: 0.004 }, { tag }), want = at(x, y); all++; if (c.every((v, n) => Math.abs((255 * v) / light - want[n]) < 24)) near++; }
        assert.ok(near > 0.9 * all, `${name}: ${near} of ${all} texels`);
    }
    assert.deepEqual(paint(FRAME, 2, { u: 0.5, v: 0.5, foot: 0.02 }), BASE, "tag 0, a film of 0.3.0: the block's plain colour"); assert.equal(patterns.of("otheraddon:lamp", false), null);
});
test("patterns: the shot asks a Photo Frame which way it looks and what hangs in it, a table nothing", () => {
    const ask = tagger(FRAME), at = (/** @type {any} */ side, /** @type {any} */ pic, /** @type {number} */ dir) => ask?.({ dir, state: (n) => (n === "minecraft:block_face" ? side : n === "filmcam:pic" ? pic : undefined) }); assert.equal(tagger(TABLE), null);
    for (let pic = 0; pic < 5; pic++) assert.equal(at("north", pic, 2), 2 + pic); const front = [1, 0, 2, 3, 5, 4]; SIDES.forEach((side, n) => { for (let dir = 0; dir < 6; dir++) assert.equal(at(side, 2, dir), dir === front[n] ? 4 : 1, `${side} seen from ${dir}`); });
    for (const pic of [undefined, -1, 5, "2"]) assert.equal(at("north", pic, 2), 2, `pic ${pic}: an empty frame`); assert.equal(at(undefined, 2, 2), 0, "states that can't be read: the plain colour");
});
test("patterns: a photo of a wall with five Photo Frames and a table shows each: its rim, its mat, its own picture; the table its red window", () => {
    const v = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => ({ x, y, z }), w = createFakeWorld({ shapes: { [FRAME]: { box: { min: v(1 / 16, 1 / 16, 15 / 16), max: v(15 / 16, 15 / 16, 1) }, passable: true } }, lightFn: () => ({ L: 15, S: 15 }) });
    w.fill(-24, 63, -2, 24, 63, 40, "grass_block").fill(-12, 64, 5, 12, 70, 5, "oak_planks"); for (let n = 0; n < 5; n++) w.set(2 - n, 66, 4, FRAME, { states: { "minecraft:block_face": "north", "filmcam:pic": n } }); w.set(0, 64, 4, TABLE);
    const f = shot("own", photoWorld(w), 2, { tod: 6000, yaw: 0, pitch: 5, reach: 96 }), { rec } = /** @type {any} */ (run(openFilmSteps(f.px, f.h)));
    assert.deepEqual(rec.surfaces.filter((/** @type {any} */ s) => s.type === FRAME && s.dir === 2).map((/** @type {any} */ s) => s.tag).sort(), [2, 3, 4, 5, 6]);
    const p = pictureOf(f, [240, 180]), seen = (/** @type {(c: number[]) => boolean} */ is) => p.codes.reduce((n, c) => n + (is(codeRgb(c)) ? 1 : 0), 0);
    assert.ok(seen(([r, g, b]) => r > 140 && g < 0.45 * r && b < 0.45 * r) > 20, "the red window"); assert.ok(seen(([r, g, b]) => Math.min(r, g, b) > 165 && Math.max(r, g, b) < 1.25 * Math.min(r, g, b)) > 80, "white mats");
    assert.ok(seen(([r, g, b]) => b > 1.35 * r && g > r && b > 140 && b < 200) > 10, "the colour picture's sky"); assert.ok(seen(([r, g, b]) => g > 1.6 * r && g > 1.6 * b && r < 40 && b < 40) > 10, "the night picture");
});
test("patterns: a brick wall's courses are as high in the packed photo as they are, at 10, 14 and 18 blocks; at 25, a pixel and a half each, they are faint", () => {
    for (const z of [10, 14, 18, 25]) {
        const w = createFakeWorld({ lightFn: () => ({ L: 15, S: 15 }) }); w.fill(-24, 63, -2, 24, 63, 40, "grass_block").fill(-20, 64, z, 20, 84, z, "brick_block");
        const f = shot("wall", photoWorld(w), 2, { tod: 6000, yaw: 0, pitch: 0, reach: 96 }), p = pictureOf(f, [240, 180]), o = /** @type {any} */ (run(openPictureSteps(run(packSteps(p.codes, p.w, p.h, 11400)).pic))).codes, rows = [];
        for (let y = 20; y < 80; y++) { let s = 0; for (let x = 60; x < 180; x++) { const [r, g, b] = codeRgb(o[y * 240 + x]); s += 0.299 * r + 0.587 * g + 0.114 * b; } rows.push(s / 120); }
        const mid = rows.reduce((a, b) => a + b, 0) / 60, dev = Math.sqrt(rows.reduce((a, v) => a + (v - mid) ** 2, 0) / 60) / mid;
        const course = 180 / (2 * Math.tan((f.h.vfov * Math.PI) / 360) * (z - 0.5)) / 4;   // in pixels
        /** How strongly the rows come again every `period` pixels. */
        const wave = (/** @type {number} */ period) => { let c = 0, s = 0; rows.forEach((v, n) => { const a = (2 * Math.PI * n) / period; c += (v - mid) * Math.cos(a); s += (v - mid) * Math.sin(a); }); return Math.hypot(c, s); };
        let best = 0; for (let q = 2; q < 24; q *= 1.01) if (wave(q) > wave(best || 2)) best = q;
        if (z < 20) assert.ok(dev > 0.06 && Math.abs(best / course - 1) < 0.04, `${z} blocks: rows of ${best} pixels, a course is ${course}; contrast ${dev}`);
        else assert.ok(dev > 0.02 && dev < 0.07 && best < 2.1 * course, `${z} blocks: rows of ${best} pixels, a course is ${course}; contrast ${dev}`);
    }
});

test("patterns: a course's joint is one row of pixels from edge to edge of a photo, where the rays go apart as well as in the middle", () => {
    for (const z of [21, 23]) {
        const w = createFakeWorld({ lightFn: () => ({ L: 15, S: 15 }) }); w.fill(-40, 63, -2, 40, 63, 40, "grass_block").fill(-40, 64, z, 40, 94, z, "brick_block");
        const f = shot("wide", photoWorld(w), 2, { tod: 6000, yaw: 0, pitch: 0, reach: 96 }), p = pictureOf(f, [240, 180]), course = 180 / (2 * Math.tan((f.h.vfov * Math.PI) / 360) * (z - 0.5)) / 4, pale = [];
        for (let y = 4; y < 80; y++) {
            const b = Array.from({ length: 232 }, (_, x) => { const [r, , c] = codeRgb(p.codes[y * 240 + x + 4]); return c / r; }), least = Math.min(...b), most = Math.max(...b); assert.ok(most < 1.05 * least, `${z} blocks, row ${y}: mortar and brick in one row, ${least} to ${most}`); pale.push(least);
        }
        const mid = (Math.min(...pale) + Math.max(...pale)) / 2, at = pale.map((v, y) => (v > mid ? y : -1)).filter((y) => y >= 0); assert.ok(Math.abs(at.length - 76 / course) <= 1.5, `${z} blocks: ${at.length} joints, ${76 / course} courses`);
        for (let k = 1; k < at.length; k++) assert.ok(Math.abs(at[k] - at[k - 1] - course) < 1, `${z} blocks: ${at[k] - at[k - 1]} pixels between joints, a course is ${course}`);
    }
});
test("patterns: a log lies as its tag says, a furnace looks where its tag says", () => {
    const at = (/** @type {string} */ type, /** @type {number} */ dir, /** @type {number} */ tag, foot = 60) => { const o = [...BASE], id = "minecraft:" + type; patterns.of(id, false)?.color(face(id, dir, { tag }), point({ u: 0.3, v: 0.6, foot }), BASE, o); return o; };
    const g = groundOf("minecraft:oak_log"); assert.ok(g); const hue = (/** @type {number[]} */ c) => Math.round((c[0] / c[2]) * 1000), rings = hue(g[0]); assert.notEqual(rings, hue(g[2]), "its rings and its bark differ");
    for (const [tag, ends] of [[0, [0, 1]], [1, [4, 5]], [2, [2, 3]]]) assert.deepEqual([0, 1, 2, 3, 4, 5].filter((dir) => hue(at("oak_log", dir, /** @type {number} */ (tag))) === rings), ends, `tag ${tag}`);
    // its pattern too, seen along (1, -1, 1), so that every face shows it at the same slant: the rings lie on the ends, and where the log runs along u the bark is turned
    const bright = (/** @type {number} */ dir, /** @type {number} */ tag, /** @type {number} */ u, /** @type {number} */ v) => { const o = [...BASE]; patterns.of("minecraft:oak_log", false)?.color(face("minecraft:oak_log", dir, { tag }), point({ u, v, foot: 0.02, d: { x: 0.577, y: -0.577, z: 0.577 }, slant: 0.577 }), BASE, o); return Math.round((o[0] / at("oak_log", dir, tag)[0]) * 1e6); };
    const PLACES = [[0.3, 0.6], [0.1, 0.45], [0.72, 0.2], [0.9, 0.85]], ends = (/** @type {number} */ d, /** @type {number} */ t) => PLACES.map(([u, v]) => bright(d, t, u, v)).join(), turned = (/** @type {number} */ d, /** @type {number} */ t) => PLACES.map(([u, v]) => bright(d, t, v, u)).join();
    const END = ends(0, 0), BARK = ends(2, 0), TURNED = turned(2, 0); assert.equal(new Set([END, BARK, TURNED]).size, 3);
    for (const [tag, want] of /** @type {[number, string[]][]} */ ([[0, [END, END, BARK, BARK, BARK, BARK]], [1, [TURNED, TURNED, TURNED, TURNED, END, END]], [2, [BARK, BARK, END, END, TURNED, TURNED]]])) assert.deepEqual([0, 1, 2, 3, 4, 5].map((dir) => ends(dir, tag)), want, `the pattern of tag ${tag}`);
    for (const dir of [2, 3, 4, 5]) for (const tag of [0, 1, 2, 3, 4, 5, 6]) assert.equal(at("furnace", dir, tag, 0.02).join() !== at("furnace", dir, 0, 0.02).join(), tag === dir + 1, `face ${dir}, tag ${tag}`);
});

test("patterns: the frame of a pane of glass: all frame at its edge, none in its middle, its share from afar", () => {
    const at = (/** @type {number} */ u, /** @type {number} */ v, /** @type {number} */ foot, dir = 2) => patterns.frameOf(face("minecraft:glass", dir), point({ x: u, y: 65 - v, u, v, foot }));
    assert.ok(at(0.02, 0.5, 0.001) > 0.95); assert.ok(at(0.5, 0.02, 0.001) > 0.95); assert.ok(at(0.5, 0.55, 0.001) < 0.05); const share = tile("window").mean; assert.ok(share > 0.1 && share < 0.4, String(share));
    for (const f of [at(0.5, 0.5, 60), at(0.02, 0.5, 60), at(0.5, 0.5, 0.01, 6)]) assert.ok(Math.abs(f - share) < 1e-9);
});

/** A film's picture up to its codes, as draw.js makes it: here the state is needed, which draw.js keeps to itself. */
function drawn(/** @type {any} */ f) {
    const film = /** @type {any} */ (run(openFilmSteps(f.px, f.h))), ground = frameGround(film, f.h), E = startEnlarge(film, f.h, 240, 180); while (moreTables(E)); enlargeRows(E, 0, 180);
    const P = preparePicture(E.out, E.header, { surfaces: { ...patterns }, shapes: { painterOf }, air: { ...air } }, { ground, air: /** @type {any} */ (settingOf(f.h.set)).air }); run(air.blendSteps(P));
    const S = createCompose(P, film.cells, film.beasts); while (stepCompose(S)); const codes = new Uint16Array(P.w * P.h); picturePixels(P, codes, 0, codes.length); softPixels(P, codes, 0, codes.length); endCompose(S);
    return { P, codes };
}
/** A tree that keeps the engine's own tint (looks.js OWN_TINT). */
const ownTint = (/** @type {string} */ type) => OWN_TINT.has(bare(type));
test("patterns: the trees read green: every leaf's pixel, on every face, in every light and weather of the recorded views; the acacias keep their olive", () => {
    let pixels = 0, bad = 0, faces = 0; /** @type {string[]} */ const grey = [], /** @type {string[]} */ acacias = [];
    for (const f of FILMS) {
        const { P, codes } = drawn(f), { sid, over, surfaces } = P.rec, leaf = surfaces.map((/** @type {any} */ s) => s.kind === 2 && s.tint !== null && /leaves$/.test(s.type)), sums = new Map(), olive = [0, 0, 0, 0];
        for (let k = 0; k < codes.length; k++) {
            const id = sid[k]; if (!leaf[id] || over[k] !== 0 || Math.max(depthDistance(depthOf(P.words[k]) + 1), P.soft.t[k]) >= P.state.greenTo) continue;   // the haze has begun: it fades as in the game
            const s = surfaces[id], own = ownTint(s.type), key = `${s.type} ${s.dir} ${s.tint}`, q = sums.get(key) ?? [0, 0, 0, 0, own], c = codeRgb(codes[k]); for (let n = 0; n < 3; n++) q[n] += c[n]; q[3]++; sums.set(key, q);
            if (own) { for (let n = 0; n < 3; n++) olive[n] += c[n]; olive[3]++; } else { pixels++; if (!isGreen(codes[k])) bad++; }
        }
        for (const [key, q] of sums) if (q[3] >= 12) {
            if (q[4]) { if (!(q[2] < 0.6 * Math.min(q[0], q[1]) && q[1] < 1.2 * q[0])) grey.push(`${f.view}: ${key}, not olive`); } else { faces++; if (!(q[1] > q[0] && q[1] > q[2])) grey.push(`${f.view}: ${key}`); }
        }
        // the savanna's tint is 0.95 times as green as red: so is a crown, whatever the light (by the evening sun a little redder)
        if (olive[3] > 0) { acacias.push(f.view); const k = olive[1] / olive[0]; assert.ok(k > 0.88 && k < 1, `${f.view}: acacias ${k} times as green as red`); }
    }
    assert.ok(pixels > 50000 && faces > 150, `${pixels} pixels, ${faces} faces`); assert.equal(bad, 0, `${bad} of ${pixels} not green`); assert.deepEqual(grey, []);
    assert.deepEqual(acacias, ["e", "c", "shore", "sunset"]);
});
test("patterns: a leaf is green at every place of its tuft, however olive its tint; an acacia's has the hue of its tint at every place", () => {
    // savanna's tint is olive: red stops at a share of green (LEAF_RED, GREEN_LIMIT). An acacia's does not: the gaps between its tufts are a little greener, as every leaf's are
    let worst = 0, red = 0, green = 0;
    for (const name of Object.keys(LEAF_TEXTURE)) for (const tint of [FOLIAGE, [174, 164, 42], [96, 161, 123], [128, 167, 85]]) for (let dir = 0; dir < 6; dir++) for (let n = 0; n < 64; n++) {
        const id = "minecraft:" + name, u = ((n % 8) + 0.5) / 8, v = (Math.floor(n / 8) + 0.5) / 8, out = [...BASE]; patterns.of(id, false)?.color(face(id, dir, { tint }), point({ x: u, y: 65 - v, z: u, u, v, foot: 0.03 }), BASE, out);
        if (!ownTint(id)) { assert.ok(out[1] > out[0] * 1.2 && out[1] > out[2], `${name} ${tint} dir ${dir}: ${out}`); continue; }
        const T = LEAF_TEXTURE[name], hue = (tint[1] * T[1]) / (tint[0] * T[0]); worst = Math.max(worst, Math.abs(out[1] / out[0] / hue - 1)); red += out[0]; green += out[1] / hue; assert.ok(out[2] < out[1], `${name} ${tint} dir ${dir}: ${out}`);
    }
    assert.ok(worst > 0 && worst < 0.25, `${worst}`); assert.ok(Math.abs(red / green - 1) < 0.03, `${red / green}`);
});
