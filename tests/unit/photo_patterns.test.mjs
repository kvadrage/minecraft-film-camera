// The patterns of 0.3's photo (docs/v0.3-PLAN.md, section 3: tiles, families, grounds, patterns). A pattern may put light and dark on a face, never another
// colour: its box average over a whole face is 1, at every width of a pixel, for every block there is. Every tile is drawn by our own code from a seed.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fnv, run } from "./photo_golden.mjs";
import { blockIdsV1 } from "../../src/behavior_pack/scripts/data/block_colors_v1.js";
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
import { codeRgb, isGreen } from "../../src/behavior_pack/scripts/core/photo/palette.js";
import * as patterns from "../../src/behavior_pack/scripts/core/photo/patterns.js";
import * as air from "../../src/behavior_pack/scripts/core/photo/air.js";

const IDS = blockIdsV1(), FILMS = JSON.parse(fs.readFileSync(new URL("./fixtures/photo_v03.json", import.meta.url), "utf8")).films;
const SOURCES = "../../src/behavior_pack/scripts/core/photo/";
/** A point as surface.js hands it to a painter that is no picture's own (p.green is not there: patterns.js prepare). */
const point = (/** @type {Record<string, any>} */ q) => ({ cx: 0, cy: 64, cz: 0, x: 0, y: 64, z: 0, u: 0, v: 0, su: 1, sv: 1, foot: 0.05, slant: 1, d: { x: 0, y: 0, z: 1 }, t: 5, i: 0, j: 0, light: 0xff, ...q });
const face = (/** @type {string} */ type, /** @type {number} */ dir, /** @type {Record<string, any>} */ q = {}) => ({ type, dir, tag: 0, plane: 0, part: 0, tint: null, albedo: 1, fc: 0, flags: 0, kind: 2, ...q });
const BASE = [0.5, 0.4, 0.3], FOLIAGE = [146, 188, 88];

/** Of the 1,466 blocks: with a painter, without one, with a pattern (families.js), with measured colours of its own (grounds.js). */
const COUNTS = { painted: 1160, none: 306, own: 1096, ground: 245 };
/** Each tile's texels in thousandths, as one number. A new one stands here after somebody has looked at pictures of it, game above and drawing below. */
const TILES = `
    ashlar:40fff631 bark:303cf0f7 birch:f86d00ac blades:ee5c6a25 books:10e2946d bricks:11e597bc chestFront:e5c629c9 chestSide:a7a082af chestTop:c010198b
    cloth:feab49d0 coal:506fde3e cobbles:730af6c8 columns:a7a6629e copper:1e526c01 courses:0e9a38d9 crate:4744a618 diamond:431b826c doorLow:8f404a97
    doorUp:11edd026 earth:9fd5ab61 emerald:b9ce88e2 fine:4e94a788 flecks:597bdd59 foliage:9a2abf7d fringe:0f921e3d furrows:5c053217 gold:5ba7670f
    gourd:5c2ce473 holes:11c47996 iron:59b66932 lamp:350e3c78 lapis:5852a028 lattice:f695efe7 lawn:5a91470a litter:e75dbe30 magma:de83d3ae
    mossAshlar:3cd132a2 mossCobbles:c37cb10a mottled:89293ba1 oven:d275ff6d ovenLit:24850075 pebbles:2875d46b planks:18e6a207 plate:5036d72d
    plates4:b487d354 polished:4d91767f powderKeg:6f89ec3f quartz:d2bb060f redstone:beed6a19 ribs:b3aac40e rings:cddbf46d rock:b8d44f79 rubble:4699ed21
    sculk:78af3399 setts:17af61f3 sheets:8f2bb9a3 slabEdge:fadec98f slabs:f88bed47 slate:1cc63ad9 speckle:d7cf4b9f spikes:25754053 staves:c708f173
    straw:0c8e91de strawEnd:d28c14f4 streaks:2c79cab6 stripped:8beace80 tableSide:9b66e37b tableTop:cc4e0bc2 trodden:4316262e veins:80039144
    window:0d6ae165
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

test("patterns: a tile puts no colour on a face: its mean is 1, of a lone plane 0 with deviation 1", () => {
    let paint = 0, lumps = 0;
    for (const name of TILE_NAMES) {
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

/** The mean colour of a face's 1 x 1 blocks seen at pixels `foot` wide, over n x n places. */
function meanOf(/** @type {any} */ q, /** @type {any} */ s, /** @type {number[]} */ [cx, cy, cz], /** @type {number} */ foot, n = 64) {
    const sum = [0, 0, 0], out = [0, 0, 0];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const u = (i + 0.5) / n, v = (j + 0.5) / n, at = s.dir < 2 ? { x: cx + u, y: cy + (s.dir === 0 ? 1 : 0), z: cz + v } : s.dir < 4 ? { x: cx + u, y: cy + 1 - v, z: cz } : { x: cx, y: cy + 1 - v, z: cz + u };
        out[0] = BASE[0]; out[1] = BASE[1]; out[2] = BASE[2]; q.color(s, point({ cx, cy, cz, ...at, u, v, foot, slant: 0.5, d: { x: 0.61, y: -0.5, z: 0.61 } }), BASE, out); for (let c = 0; c < 3; c++) sum[c] += out[c];
    }
    return sum.map((v) => v / (n * n));
}
test("patterns: over a whole face the pattern averages to the face's own colour, at every width of a pixel", () => {
    let worst = 0;
    for (const type of ["stone", "cobblestone", "stone_bricks", "brick_block", "oak_planks", "oak_log", "birch_log", "white_wool", "sand", "dirt", "gold_ore", "coal_ore", "diamond_ore", "bookshelf", "grass_block"]) for (const dir of [0, 2, 4]) {
        const id = "minecraft:" + type, q = patterns.of(id, false), s = face(id, dir); assert.ok(q, id);
        for (const [n, cell] of [[0, 64, 0], [5, 65, 7], [-3, 70, 11]].entries()) for (const foot of n === 0 ? [0.01, 0.06, 0.2, 0.6] : [0.06]) {
            const far = meanOf(q, s, cell, 60, 1), k = meanOf(q, s, cell, foot).map((v, c) => v / far[c]);
            // an ore's lumps have a colour of their own: there the brightness alone stays (redstone's red is so strong that the other channels are cut off at 0: not here)
            if (type === "grass_block" && dir > 1) { assert.ok(k.every((v) => Math.abs(v - 1) < 0.01), `the grass block's sides, green edge and earth: ${k}`); continue; }
            worst = Math.max(worst, ...(/_ore$/.test(type) ? [0.299 * k[0] + 0.587 * k[1] + 0.114 * k[2]] : k).map((v) => Math.abs(v - 1)));
            if (worst > 1e-4) assert.fail(`${type} dir ${dir} foot ${foot}: ${k}`);
        }
    }
});

/** How much the colour changes across a face, in 1/100, along it or up it. */
function spread(/** @type {string} */ type, /** @type {number} */ foot, /** @type {boolean} */ along) {
    const id = "minecraft:" + type, q = patterns.of(id, false); let lo = 9, hi = 0;
    for (let n = 0; n < 32; n++) { const u = along ? (n + 0.5) / 32 : 0.4, v = along ? 0.4 : (n + 0.5) / 32, out = [...BASE]; q?.color(face(id, 2), point({ x: u, y: 65 - v, u, v, foot }), BASE, out); lo = Math.min(lo, out[1]); hi = Math.max(hi, out[1]); }
    return ((hi - lo) / hi) * 100;
}
test("patterns: squared stones keep their upright joints as far as they are wide, bricks lose them first, and at last every pattern is gone", () => {
    assert.ok(spread("stone_bricks", 0.12, true) > 2); assert.ok(spread("brick_block", 0.12, true) < 0.5); assert.ok(spread("brick_block", 0.12, false) > 2);
    for (const type of ["stone_bricks", "brick_block", "oak_planks", "cobblestone", "birch_log"]) for (const along of [true, false]) assert.ok(spread(type, 0.02, along) > 4, `${type} seen near`);
    for (const [type, foot] of /** @type {[string, number][]} */ ([["dirt", 0.17], ["cobblestone", 0.17], ["brick_block", 0.25], ["oak_planks", 0.25], ["stone_bricks", 0.41], ["birch_log", 0.41]])) for (const along of [true, false]) assert.ok(spread(type, foot, along) < 1e-4, `${type} at ${foot}`);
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
