// The patterns of 0.3's photo (docs/v0.3-PLAN.md, section 3: tiles, families, grounds, patterns). A pattern may put light and dark on a face, never another
// colour: its average over a face is 1 (over sixteen blocks where it is read larger than drawn), at every width of a pixel, for every block there is; the
// add-on's own two blocks alone are whole pictures. Every tile is drawn by our own code from a seed.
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
import { SUB, STRIDE, TILE_NAMES, forget, random, texels, tile, warmSteps } from "../../src/behavior_pack/scripts/core/photo/tiles.js";
import { LEAF_TEXTURE, OWN_TINT, bare } from "../../src/behavior_pack/scripts/core/photo/looks.js";
import { codeRgb, isGreen, nearestCode } from "../../src/behavior_pack/scripts/core/photo/palette.js";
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
    ashlar:40fff631 bark:7aadd8c5 barkFar:2b0e6047 benchFoot:348a6100 benchSide:87ec751d benchTop:aba94404 birch:fc4d74c7 blades:ee5c6a25 books:10e2946d
    bricks:11e597bc bricksFar:48c5f45b chestFront:e5c629c9 chestSide:a7a082af chestTop:c010198b cloth:673c548c coal:19a2031c cobbles:8804ac6b
    cobblesFar:bbfb9255 columns:a7a6629e copper:93c0d89d courses:f7ba1d88 crate:4744a618 diamond:01b49de4 doorLow:8f404a97 doorUp:11edd026 earth:33425d9f
    earthFar:0ffc49c3 emerald:ff7071dc fine:1953c953 flecks:597bdd59 foliage:9a2abf7d foliageFar:18153b35 frame0:186b918a frame1:5149bbed frame2:b4ae9fb4
    frame3:b499b5d7 frame4:fb038575 frameWood:12cb1359 fringe:0f921e3d furrows:5c053217 gold:ea728078 gourd:5c2ce473 holes:11c47996 iron:b99abefc lamp:350e3c78
    lapis:dd0e3f18 lattice:f695efe7 lawn:729f4e83 lawnFar:549a380b litter:a3a65aae magma:de83d3ae mossAshlar:3cd132a2 mossCobbles:292c9a29 mottled:89293ba1
    oven:d275ff6d ovenLit:24850075 pebbles:2875d46b planks:18e6a207 planksFar:1e2b53bd plate:5036d72d plates4:b487d354 polished:4d91767f powderKeg:6f89ec3f
    quartz:8580b1e2 redstone:854bc4a4 ribs:b3aac40e rings:cddbf46d rock:090a5339 rockFar:93518079 rubble:4699ed21 sculk:78af3399 setts:17af61f3 sheets:8f2bb9a3
    slabEdge:fadec98f slabs:f88bed47 slate:1cc63ad9 speckle:d7cf4b9f spikes:25754053 staves:c708f173 straw:0c8e91de strawEnd:d28c14f4 streaks:2c79cab6
    stripped:8beace80 tableSide:9b66e37b tableTop:cc4e0bc2 trodden:4316262e veins:80039144 window:0d6ae165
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
    assert.equal(steps, TILE_NAMES.reduce((n, t) => n + 1 + texels(t).length, 0), "a step to draw each, one to sum up each of its planes");
    for (const [i, n] of TILE_NAMES.entries()) {
        const t = tile(n); assert.equal(tile(n), t, "kept"); assert.notEqual(t, first[i], "drawn anew"); assert.deepEqual(t, first[i], n); for (const p of t.planes) assert.equal(p.length, STRIDE * STRIDE);
    }
    assert.equal(STRIDE, SUB + 1); steps = 0; for (const _ of warmSteps()) steps++; assert.equal(steps, 0, "a second warming has nothing to do");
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
test("patterns: over a whole face, and over sixteen blocks of it where the pattern is read larger, it averages to the face's own colour, at every width of a pixel", () => {
    let worst = 0;
    for (const type of ["stone", "cobblestone", "mossy_cobblestone", "stone_bricks", "brick_block", "oak_planks", "oak_log", "birch_log", "white_wool", "blue_wool", "sand", "sandstone", "dirt", "gold_ore", "coal_ore", "diamond_ore", "bookshelf", "grass_block"]) for (const dir of [0, 2, 4]) {
        const id = "minecraft:" + type, q = patterns.of(id, false), s = face(id, dir); assert.ok(q, id);
        for (const [foot, n, m] of [[0.01, 64, 1], [0.06, 16, 16], [0.13, 16, 16], [0.2, 16, 16], [0.3, 16, 16], [0.6, 16, 1]]) {
            const cell = m === 1 ? [5, 65, 7] : [-3, 70, 11], far = meanOf(q, s, cell, 60, 1), k = meanOf(q, s, cell, foot, n, m).map((v, c) => v / far[c]);
            // the dark marks of sand and sandstone are browner than their light ones (families.js HUES): the brightness stays, the hue moves a little
            if (/^sand/.test(type)) { assert.ok(Math.abs(0.299 * k[0] + 0.587 * k[1] + 0.114 * k[2] - 1) < 0.002 && k.every((v) => Math.abs(v - 1) < 0.03), `${type} dir ${dir} foot ${foot}: ${k}`); continue; }
            // an ore's lumps have a colour of their own: there the brightness alone stays (redstone's red is so strong that the other channels are cut off at 0: not here)
            if (type === "grass_block" && dir > 1) { assert.ok(k.every((v) => Math.abs(v - 1) < 0.01), `the grass block's sides, green edge and earth: ${k}`); continue; }
            worst = Math.max(worst, ...(/_ore$/.test(type) ? [0.299 * k[0] + 0.587 * k[1] + 0.114 * k[2]] : k).map((v) => Math.abs(v - 1)));
            if (worst > 1e-4) assert.fail(`${type} dir ${dir} foot ${foot}: ${k}`);
        }
    }
});

/** What a painter makes of BASE at a place of a face. */
const paint = (/** @type {string} */ type, /** @type {number} */ dir, /** @type {Record<string, any>} */ at, /** @type {Record<string, any>} */ q = {}) => { const out = [...BASE], id = type.includes(":") ? type : "minecraft:" + type; patterns.of(id, false)?.color(face(id, dir, q), point(at), BASE, out); return out; };
/** How much the brightness changes over eight blocks of a wall seen square-on, in 1/100 of the brightest: along it, or up it. */
function spread(/** @type {string} */ type, /** @type {number} */ foot, /** @type {boolean} */ along, dir = 2) {
    let lo = 9, hi = 0;
    for (let b = 0; b < 8; b++) for (let n = 0; n < 32; n++) for (const o of [0.03, 0.28, 0.53, 0.78]) {
        const k = (n + 0.5) / 32, g = paint(type, dir, along ? { cx: b, u: k, v: o, foot } : { cy: 64 + b, cz: b, u: o, v: k, foot })[1]; lo = Math.min(lo, g); hi = Math.max(hi, g);
    }
    return ((hi - lo) / hi) * 100;
}
test("patterns: a wall keeps its pattern to 25 blocks and more, courses and joints too, the ground a little less far; at last every pattern is gone", () => {
    const WALLS = ["stone_bricks", "brick_block", "oak_planks", "cobblestone", "birch_log", "stone"];
    for (const type of WALLS) for (const along of [true, false]) {
        assert.ok(spread(type, 0.02, along) > 4, `${type} seen near`); for (const foot of [0.1, 0.16, 0.25]) assert.ok(spread(type, foot, along) > 15, `${type} at ${foot}: ${spread(type, foot, along)}`);
        assert.ok(spread(type, 0.46, along) < 1e-4, `${type}: gone`);
    }
    for (const type of ["dirt", "grass_block", "sand"]) { assert.ok(spread(type, 0.1, true, 0) > 5, `${type} at 16 blocks`); assert.ok(spread(type, 0.21, true, 0) < 1e-4, `${type}: gone`); }
});

/** The places, in blocks, where the colour changes along the lower edge of sixteen blocks of a wall or a floor. */
function edges(/** @type {string} */ type, /** @type {number} */ dir, /** @type {Record<string, any>} */ at) {
    const list = []; let last = "";
    for (let n = 0; n < 16 * 384; n++) { const now = paint(type, dir, { cx: Math.floor(n / 384), u: ((n % 384) + 0.5) / 384, v: 0.3, ...at }).map((v) => v.toFixed(3)).join(); if (n > 0 && now !== last) list.push(n / 384); last = now; }
    return list;
}
test("patterns: they grow with the distance: no mark is ever narrower than a pixel, on the ground than a pixel and a half, and every pixel shows one texel whole", () => {
    for (const [type, dir, least] of /** @type {[string, number, number][]} */ ([["stone", 2, 1], ["cobblestone", 2, 1], ["white_wool", 2, 1], ["dirt", 0, 1.5], ["grass_block", 0, 1.5]])) for (const foot of [0.02, 0.05, 0.08, 0.11, 0.15]) {
        const e = edges(type, dir, { foot }); assert.ok(e.length > 8, `${type} at ${foot}: ${e.length} marks`);
        // the ground turns its pattern from block to block: a mark may be cut at a block's border
        for (let n = 1; n < e.length; n++) if (dir > 1 || (e[n] % 1 > 0 && e[n - 1] % 1 > 0)) assert.ok(e[n] - e[n - 1] > foot * least * 0.97, `${type} at ${foot}: a mark of ${e[n] - e[n - 1]}`);
        if (type === "dirt" || type === "grass_block") continue;
        const tones = new Set(); for (let n = 0; n < 512; n++) tones.add(paint(type, dir, { cx: n >> 5, u: ((n & 31) + 0.5) / 32, v: 0.3, foot })[1].toFixed(4)); if (type === "stone" && foot > 0.06) assert.ok(tones.size <= 4, `stone at ${foot}: ${tones.size} tones`);
    }
});
test("patterns: on a wall seen square-on they have one size, however far from the picture's middle: a change of size drew a ring on it", () => {
    for (const type of ["stone", "cobblestone", "brick_block", "birch_log"]) for (const near of [0.05, 0.07, 0.1, 0.14]) for (let n = 0; n < 64; n++) {
        const at = { cx: n & 7, cy: 64 + (n >> 3), u: ((n * 7) % 16 + 0.5) / 16, v: ((n * 11) % 16 + 0.5) / 16 }, want = paint(type, 2, { ...at, foot: near });
        // the same wall, `near` blocks a pixel where the ray meets it upright, further where it slants
        if (type === "stone" || type === "cobblestone") for (const slant of [0.95, 0.8, 0.64]) assert.deepEqual(paint(type, 2, { ...at, foot: near / slant, slant, d: { x: Math.sqrt(1 - slant * slant), y: 0, z: slant } }), want, `${type} ${near} slant ${slant}`);
    }
});
test("patterns: grown, they run on over the blocks' borders the way every face lies: no seam at a block's edge", () => {
    /** The colour X blocks along a face (as its u runs) and Y up it, seen from a pixel `foot` wide. */
    const on = (/** @type {string} */ type, /** @type {number} */ dir, /** @type {number} */ X, /** @type {number} */ Y, /** @type {number} */ foot) => {
        const a = Math.floor(X), b = Math.floor(Y), c = dir < 2 ? { cx: a, cz: dir === 0 ? -b : b } : dir < 4 ? { cx: dir === 2 ? -a : a, cy: 64 + b } : { cy: 64 + b, cz: dir === 4 ? -a : a };
        return paint(type, dir, { ...c, u: X - a, v: Y - b, foot })[1].toFixed(3);
    };
    // the pattern comes again after 16 of its texels, wherever the borders lie: here after 8/3, 4 and 16/3 blocks
    for (const [type, foot, period] of /** @type {[string, number, number][]} */ ([["stone", 0.12, 8 / 3], ["stone", 0.18, 4], ["cobblestone", 0.12, 8 / 3], ["stone", 0.24, 16 / 3]])) for (const dir of [0, 1, 2, 3, 4, 5]) {
        const seen = new Set(); let apart = 0;
        for (let n = 0; n < 400; n++) { const X = -5 + ((n * 0.6180339) % 1) * 9 + 1e-4, Y = -3 + ((n * 0.7548777) % 1) * 7 + 1e-4, k = on(type, dir, X, Y, foot); seen.add(k); if (k !== on(type, dir, X + period, Y, foot) || k !== on(type, dir, X, Y + period, foot)) apart++; }
        assert.ok(seen.size > 1 && apart <= 4, `${type} dir ${dir} at ${foot}: ${apart} of 400 places differ`);
    }
});
test("patterns: a picture of one block (a crafting table, a chest, a grass block's green edge) keeps its size and stands in its own block, whatever the distance", () => {
    for (const [type, dir, tag] of /** @type {[string, number, number][]} */ ([["crafting_table", 2, 0], ["chest", 2, 3], ["bookshelf", 4, 0], ["furnace", 2, 3], ["barrel", 0, 0]])) for (const foot of [0.02, 0.08, 0.12]) for (let n = 0; n < 16; n++) {
        const at = { u: ((n * 5) % 16 + 0.5) / 16, v: (n + 0.5) / 16, foot }; for (const cell of [{ cx: 1, cz: 3 }, { cx: 6, cy: 69, cz: 9 }]) assert.deepEqual(paint(type, dir, { ...at, ...cell }, { tag }), paint(type, dir, at, { tag }), `${type} at ${foot}`);
    }
    assert.notDeepEqual([0, 1, 2, 3, 4, 5].map((cx) => paint("stone", 2, { cx, u: 0.3, v: 0.3, foot: 0.12 })[1]), new Array(6).fill(paint("stone", 2, { u: 0.3, v: 0.3, foot: 0.12 })[1]), "a material runs on over its blocks");
    // green above, earth below, in every block
    for (const foot of [0.02, 0.1]) for (const cx of [0, 3]) { const top = paint("grass_block", 2, { cx, u: 0.4, v: 0.97, foot }, { tint: FOLIAGE }), low = paint("grass_block", 2, { cx, u: 0.4, v: 0.2, foot }, { tint: FOLIAGE }); assert.ok(top[1] > top[0] && low[0] > low[1], `${foot}: ${top} over ${low}`); }
});

/** How like a tile is to itself moved or mirrored: 1 the same, 0 nothing in common. */
function likeness(/** @type {string} */ name, /** @type {(x: number, y: number) => number} */ of) { const t = texels(name)[0], m = t.reduce((a, b) => a + b, 0) / 256; let s = 0, d = 0; for (let k = 0; k < 256; k++) { s += (t[k] - m) * (t[of(k & 15, k >> 4)] - m); d += (t[k] - m) ** 2; } return s / d; }
test("patterns: stone is short level dashes in a few greys, the same in every block; no stone, sand, cloth or bark is its own mirror image", () => {
    assert.ok(new Set(texels("rock")[0].map((v) => v.toFixed(3))).size <= 5, "a few greys"); const next = (/** @type {number} */ x, /** @type {number} */ y) => (y << 4) | ((x + 1) & 15), under = (/** @type {number} */ x, /** @type {number} */ y) => (((y + 1) & 15) << 4) | x;
    assert.ok(likeness("rock", next) > 0.35 && likeness("rock", under) < 0, "longer than high"); assert.ok(likeness("cloth", next) > 0.3 && likeness("cloth", under) < 0, "a weave");
    // 0.3.0's: rock 0.50 and courses 0.96 about the upright, cloth 0.64
    for (const name of ["rock", "rockFar", "fine", "courses", "cobbles", "cloth", "earth", "lawn", "birch"]) for (const of of [(/** @type {number} */ x, /** @type {number} */ y) => (y << 4) | (15 - x), (/** @type {number} */ x, /** @type {number} */ y) => ((15 - y) << 4) | x]) assert.ok(likeness(name, of) < 0.35, `${name}: ${likeness(name, of)}`);
    for (const type of ["stone", "sandstone", "cobblestone", "blue_wool", "spruce_log"]) for (let n = 0; n < 32; n++) { const at = { u: ((n * 5) % 16 + 0.5) / 16, v: ((n * 3) % 16 + 0.5) / 16, foot: 0.01 }; assert.deepEqual(paint(type, 4, { ...at, cx: 4, cy: 71, cz: -9 }), paint(type, 4, at), `${type}: a wall turns no block's pattern`); }
});

/** The codes the sixteen by sixteen texels of a face get in full daylight, seen near. */
const codesOf = (/** @type {string} */ type, /** @type {number} */ dir) => Array.from({ length: 256 }, (_, k) => { const c = paint(type, dir, { u: ((k & 15) + 0.5) / 16, v: 1 - ((k >> 4) + 0.5) / 16, foot: 0.004 }); return nearestCode(c[0], c[1], c[2]); });
test("patterns: a wool's weave outlives the palette on every side, yellow stays golden", () => {
    for (const dye of ["white", "yellow", "red", "blue", "green", "black", "gray", "light_blue", "orange", "purple"]) for (const dir of [0, 2, 4]) {
        if (dye === "black" && dir === 2) continue;   // the palette has one code there
        const codes = codesOf(`${dye}_wool`, dir); let flat = 0; for (let y = 0; y < 16; y++) if (new Set(codes.slice(16 * y, 16 * y + 16)).size === 1) flat++;
        // 0.3.0's blue: ten of sixteen rows in one code, bands
        assert.ok(flat <= 3, `${dye} dir ${dir}: ${flat} rows of one colour`);
        if (dye === "yellow") for (const c of new Set(codes)) { const [r, g, b] = codeRgb(c); assert.ok(r > 1.12 * g && r < 1.5 * g && g > 2 * b, `yellow dir ${dir}: ${[r, g, b]}, neither olive nor orange`); }
    }
});
test("patterns: the bark of a spruce is the dark brown of the game, mossy cobbles are grey with moss, birch bark is a neutral white", () => {
    // near faces of the recorded screens: spruce east / west (35, 22, 10), birch north / south without a tint
    const at = (/** @type {string} */ type, /** @type {number} */ dir) => meanOf(patterns.of("minecraft:" + type, false), face("minecraft:" + type, dir), [0, 64, 0], 0.01).map((v) => v * 255);
    for (const [type, dir, want] of /** @type {[string, number, number[]][]} */ ([["spruce_log", 4, [35, 22, 10]], ["spruce_log", 2, [47, 30, 13]], ["mossy_cobblestone", 4, [66, 71, 56]]])) assert.ok(at(type, dir).every((v, c) => Math.abs(v - want[c]) < 2), `${type}: ${at(type, dir)}`);
    for (const dir of [2, 4]) { const [r, g, b] = at("birch_log", dir); assert.ok(r - b < 5 && r >= g && g >= b, `birch: ${[r, g, b]}`); }
});
test("patterns: a crown keeps light and dark marks at a middle distance, fewer the farther", () => {
    const marks = (/** @type {number} */ foot) => { let sum = 0, sq = 0; for (let n = 0; n < 1024; n++) { const g = paint("oak_leaves", 2, { cx: n & 7, cy: 64 + ((n >> 3) & 7), u: ((n * 7) % 16 + 0.5) / 16, v: ((n * 3) % 16 + 0.5) / 16, foot }, { tint: FOLIAGE })[1]; sum += g; sq += g * g; } return Math.sqrt(sq / 1024 - (sum / 1024) ** 2) / (sum / 1024); };
    const near = marks(0.03), middle = marks(0.13), far = marks(0.35); assert.ok(middle > 0.12, `at 20 blocks ${middle}`); assert.ok(near > middle && middle > far && far > 0.04, `${near}, ${middle}, ${far}`);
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
test("patterns: a brick wall shows courses and joints after packing, at 20 blocks and at 25", () => {
    for (const z of [20, 25]) {
        const w = createFakeWorld({ lightFn: () => ({ L: 15, S: 15 }) }); w.fill(-24, 63, -2, 24, 63, 40, "grass_block").fill(-20, 64, z, 20, 84, z, "brick_block");
        const f = shot("wall", photoWorld(w), 2, { tod: 6000, yaw: 0, pitch: 0, reach: 96 }), p = pictureOf(f, [240, 180]), o = /** @type {any} */ (run(openPictureSteps(run(packSteps(p.codes, p.w, p.h, 11400)).pic))).codes;
        const light = (/** @type {number} */ x, /** @type {number} */ y) => { const [r, g, b] = codeRgb(o[y * 240 + x]); return 0.299 * r + 0.587 * g + 0.114 * b; }, rows = [], within = [];
        for (let y = 20; y < 80; y++) { let s = 0, q = 0; for (let x = 60; x < 180; x++) { const l = light(x, y); s += l; q += l * l; } rows.push(s / 120); within.push(Math.sqrt(Math.max(0, q / 120 - (s / 120) ** 2))); }
        const mid = rows.reduce((a, b) => a + b, 0) / 60, levels = Math.sqrt(rows.reduce((a, v) => a + (v - mid) ** 2, 0) / 60), joints = within.reduce((a, b) => a + b, 0) / 60;
        // 0.3.0: courses 0.033, joints 0.002 and 0.005 of the brightness
        assert.ok(levels > 0.07 * mid, `${z} blocks: courses ${levels / mid}`); assert.ok(joints > 0.012 * mid, `${z} blocks: joints ${joints / mid}`);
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
