// The air of 0.3's photo (core/photo/air.js): what leaves are coloured, where a tree stays green, whose names count, and the light table a process may put in.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { litWorld, run, shot } from "./photo_golden.mjs";
import * as air from "../../src/behavior_pack/scripts/core/photo/air.js";
import { CLONE, OWNER } from "../../src/behavior_pack/scripts/core/photo/compose.js";
import { openFilmSteps } from "../../src/behavior_pack/scripts/core/photo/film.js";
import { LEAF_SHADE, LEAF_TEXTURE, OWN_TINT } from "../../src/behavior_pack/scripts/core/photo/looks.js";
import { codeOf, isGreen } from "../../src/behavior_pack/scripts/core/photo/palette.js";
import * as patterns from "../../src/behavior_pack/scripts/core/photo/patterns.js";
import { infoOf, picturePixel, preparePicture } from "../../src/behavior_pack/scripts/core/photo/picture.js";
import { settingOf } from "../../src/behavior_pack/scripts/core/photo/settings.js";

/** @type {{ films: { view: string, h: any, px: string }[] }} */
const FIXTURE = JSON.parse(fs.readFileSync(new URL("./fixtures/photo_v03.json", import.meta.url), "utf8"));
const v3 = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => ({ x, y, z });
const prepared = (/** @type {{ h: any, px: string }} */ f) => preparePicture(run(openFilmSteps(f.px, f.h)), f.h, { surfaces: { ...patterns }, air: { ...air } }, { air: /** @type {any} */ (settingOf(f.h.set)).air });
/** Tints as map_color gives them (0..255): plains, birch, spruce, the savanna's own and one of a forest's edge beside it. */
const PLAINS = [64, 92, 25], SAVANNA = [94, 89, 22], EDGE = [82, 90, 24], TINTS = { plains: PLAINS, birch: [69, 90, 46], spruce: [53, 83, 53], savanna: SAVANNA, edge: EDGE, swamp: [58, 62, 32], badlands: [87, 71, 23] };
const GREY = [0.4, 0.4, 0.4];
/** A face's daylight colour. */
const colour = (/** @type {string} */ type, /** @type {number[] | null} */ tint, dir = 0) => { const c = GREY.slice(); air.base(null, { kind: 2, type, dir, tint }, c); return c; };

test("air: acacia leaves keep the engine's own tint, olive as in the game", () => {
    for (let dir = 0; dir < 6; dir++) {
        const c = colour("minecraft:acacia_leaves", SAVANNA, dir), m = LEAF_TEXTURE.acacia_leaves, k = LEAF_SHADE[[0, 3, 1, 1, 2, 2][dir]] / 255;
        SAVANNA.forEach((t, n) => assert.ok(Math.abs(c[n] - t * m[n] * k) < 1e-12)); assert.ok(c[1] < c[0], "more red than green");
    }
    assert.deepEqual([...OWN_TINT], ["acacia_leaves"]);
});

test("air: oak leaves under a savanna-like tint read clearly green, as bright as before; the plains' oaks are not touched", () => {
    const { below, green } = air.SAVANNA_OAK; assert.deepEqual([below, green], [1.3, 1.6]);
    for (const t of [SAVANNA, EDGE, [87, 71, 23]]) for (let dir = 0; dir < 6; dir++) {
        const c = colour("minecraft:oak_leaves", t, dir), m = LEAF_TEXTURE.oak_leaves, k = LEAF_SHADE[[0, 3, 1, 1, 2, 2][dir]] / 255, r = t[0] * m[0] * k, g = t[1] * m[1] * k;
        assert.ok(Math.abs(c[1] / c[0] - green) < 1e-9, `${t} side ${dir}: ${c[1] / c[0]}`); assert.ok(Math.abs(0.3 * c[0] + 0.59 * c[1] - (0.3 * r + 0.59 * g)) < 1e-12, "as bright");
        const near = colour("minecraft:dark_oak_leaves", t, dir); assert.ok(Math.abs(near[1] / near[0] - 1.15) < 1e-9, "another tree: the rule for all");
    }
    const c = colour("minecraft:oak_leaves", PLAINS), m = LEAF_TEXTURE.oak_leaves, k = LEAF_SHADE[0] / 255; PLAINS.forEach((t, n) => assert.ok(Math.abs(c[n] - t * m[n] * k) < 1e-12));
});

test("air: every other tinted leaf is at least 1.15 times as green as red under every tint", () => {
    let n = 0; for (const name of Object.keys(LEAF_TEXTURE)) if (!OWN_TINT.has(name)) for (const [what, t] of Object.entries(TINTS)) for (let dir = 0; dir < 6; dir++) { const c = colour("minecraft:" + name, t, dir); assert.ok(c[1] >= 1.15 * c[0] - 1e-9, `${name} ${what} ${dir}`); n++; }
    assert.ok(n > 200);
});

test("air: only Minecraft's own names count: another add-on's leaves, grass and water plants keep what they came with, however long its name", () => {
    // ten letters and signs before the name, as many as "minecraft:" has: a cut by length took them for ours
    for (const space of ["otheraddo:", "a:", "minecrafts:", "minecraft_:"]) {
        for (const name of ["oak_leaves", "acacia_leaves", "grass_block", "seagrass", "kelp"]) assert.deepEqual(colour(space + name, SAVANNA), GREY, space + name);
    }
    assert.notDeepEqual(colour("minecraft:grass_block", PLAINS), GREY); assert.notDeepEqual(colour("minecraft:seagrass", null), GREY);
});

const LEAF_TYPES = ["minecraft:oak_leaves", "minecraft:birch_leaves", "minecraft:acacia_leaves", "minecraft:cherry_leaves", "minecraft:azalea_leaves", "otheraddo:oak_leaves", "minecraft:stone"];
/** The code a finished colour gets on one of these surfaces, `t` blocks away. */
function coded(/** @type {string} */ type, /** @type {number[]} */ rgb, /** @type {number} */ t, over = 0) {
    const f = FIXTURE.films[0], P = prepared(f); P.rec = { ...P.rec, surfaces: [undefined, { kind: 2, type, dir: 0, plane: 64, part: 0, tint: null }], sid: [1], over: [over] };
    air.factors(P, P.rec.surfaces[1], { i: 0, j: 0, u: 0.5, v: 0.5, foot: 0, t }, 0xff, [0, 0, 0]); P.t = t; return { code: air.code(P, rgb, 0, 0), own: codeOf(rgb), from: P.state.fog0 };
}
test("air: a near tree's pixel takes a green code; from the first haze on it fades as the game's trees do", () => {
    const olive = [0.21, 0.2, 0.1]; assert.ok(!isGreen(codeOf(olive))); assert.equal(air.GREEN_HAZE, 0);
    for (const type of ["minecraft:oak_leaves", "minecraft:birch_leaves", "minecraft:azalea_leaves"]) {
        const near = coded(type, olive, 10); assert.ok(isGreen(near.code), type); assert.ok(isGreen(coded(type, olive, near.from).code), `${type}: at the haze's start`);
        const far = coded(type, olive, near.from + 0.5); assert.equal(far.code, far.own, `${type}: in the haze`);
    }
    for (const type of ["minecraft:acacia_leaves", "minecraft:cherry_leaves", "otheraddo:oak_leaves", "minecraft:stone"]) { const q = coded(type, olive, 10); assert.equal(q.code, q.own, `${type} is not held green`); }
});

test("air: near leaves are green on every face, at every light, by day and by night, in clear weather and in rain", () => {
    let n = 0;
    for (const v of ["f", "l", "k", "j"]) {
        const f = /** @type {{ view: string, h: any, px: string }} */ (FIXTURE.films.find((x) => x.view === v)), P = prepared(f), f3 = [0, 0, 0], lit = [0, 0, 0];
        P.rec = { ...P.rec, sid: [0], over: [0], ends: null }; P.plane = null;
        for (const name of ["oak_leaves", "jungle_leaves", "dark_oak_leaves", "birch_leaves", "spruce_leaves", "mangrove_leaves"]) for (const t of Object.values(TINTS)) for (let dir = 0; dir < 6; dir++) {
            const s = { kind: 2, type: "minecraft:" + name, dir, plane: 64, part: 0, tint: t }; P.rec.surfaces = [s]; const c = colour(s.type, t, dir);
            for (const [L, S] of [[15, 15], [12, 12], [7, 7], [4, 4], [14, 4], [9, 0]]) { air.factors(P, s, { i: 0, j: 0, u: 0.5, v: 0.5, foot: 0, t: 8 }, (L << 4) | S, f3); for (let k = 0; k < 3; k++) lit[k] = Math.min(1, c[k] * f3[k]); P.t = 8; assert.ok(isGreen(air.code(P, lit, 0, 0)), `${v} ${name} ${t} side ${dir} light ${L}/${S}`); n++; }
        }
    }
    assert.ok(n > 5000);
});

test("air: a table of levels stands in for the sky's and the torches' light, and only for the picture it was put into", () => {
    const f = FIXTURE.films[0], P = prepared(f), Q = prepared(f), s = { kind: 2, type: "minecraft:stone", dir: 0, plane: 64, part: 0 }, at = { i: 0, j: 0, u: 0.5, v: 0.5, foot: 0, t: 5 }, out = [0, 0, 0], was = [0, 0, 0];
    P.plane = Q.plane = null; assert.equal(P.state.levels, null); air.factors(Q, s, at, 0x9f, was);
    P.state.levels = Float64Array.from({ length: 16 }, (_, L) => L / 20); air.factors(P, s, at, 0x77, out); assert.deepEqual(out, [0.35, 0.35, 0.35]); air.factors(P, s, at, 0xe4, out); assert.deepEqual(out, [0.7, 0.7, 0.7]);
    P.plane = Uint16Array.from({ length: P.w * P.h }, () => 0x3377); air.factors(P, s, { ...at, u: 0, v: 0.5 }, 0x77, out); assert.ok(Math.abs(out[0] - 0.25) < 1e-12, "a corner's light runs evenly between two levels");
    air.factors(Q, s, at, 0x9f, out); assert.deepEqual(out, was);
});

test("air: far off, a copy of a face (a pixel with a little of a thing before it, or in a mob's shadow) has the face's mean corner shade; a thing painted there has none", () => {
    const P = prepared(FIXTURE.films[0]); P.rec = { ...P.rec, sid: [1], over: [0], ends: null }; P.plane = null;
    const of = (/** @type {number} */ part, /** @type {number} */ dir, /** @type {number} */ foot) => { const c = [0, 0, 0]; air.factors(P, { kind: 2, type: "minecraft:stone", dir, plane: 5, part, tint: null }, { i: 0, j: 0, u: 0.5, v: 0.5, foot, t: 40 }, 0xff, c); return c; };
    let shaded = 0;
    for (let dir = 0; dir < 6; dir++) for (const foot of [0.01, 0.6, 2]) { assert.deepEqual(of(CLONE, dir, foot), of(0, dir, foot), `${dir} ${foot}`); if (of(OWNER, dir, foot)[1] > of(0, dir, foot)[1]) shaded++; }
    assert.ok(shaded > 3, `${shaded}`);
});

test("air: in a shot, an acacia is olive and an oak beside it green under one tint", () => {
    const tint = { red: SAVANNA[0] / 255, green: SAVANNA[1] / 255, blue: SAVANNA[2] / 255 }, { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), { "minecraft:oak_leaves": tint, "minecraft:acacia_leaves": tint });
    w.fill(-24, 63, -2, 24, 63, 30, "stone").fill(-6, 64, 8, -1, 70, 10, "oak_leaves").fill(1, 64, 8, 6, 70, 10, "acacia_leaves");
    const f = shot("savanna", adapter, 3, { tod: 6000, yaw: 0, pitch: 0, reach: 96 }), P = prepared(f), seen = new Set();
    for (let id = 1; id < P.rec.surfaces.length; id++) { const s = P.rec.surfaces[id]; if (!/leaves$/.test(s.type) || s.kind !== 2) continue; const [r, g] = infoOf(P, id).base; seen.add(s.type); if (s.type === "minecraft:oak_leaves") assert.ok(g >= 1.59 * r, `${s.dir}: ${g / r}`); else assert.ok(g < 0.95 * r, `${s.dir}: ${g / r}`); }
    assert.equal(seen.size, 2); const out = [0, 0, 0]; picturePixel(P, 30, 40, out); assert.ok(out.every((x) => x >= 0 && x <= 1));
});

test("air: another add-on's water plant is lit as any block, and its grass block's side at a pool's edge is not made our dirt", () => {
    const P = prepared(FIXTURE.films[0]), light = (/** @type {string} */ type) => { const s = { kind: 2, type, dir: 2, plane: 5, part: 0, tint: null }, out = [0, 0, 0]; P.rec = { ...P.rec, sid: [1], over: [0], ends: null }; P.plane = null; air.factors(P, s, { i: 0, j: 0, u: 0.5, v: 0.5, foot: 0, t: 5 }, 0xcc, out); return out; };
    assert.deepEqual(light("otheraddo:seagrass"), light("otheraddo:thing")); assert.notDeepEqual(light("minecraft:seagrass"), light("minecraft:stone"));
    /** A pool a block deep in ground of one block: over the water's far edge stands that block's side, and the strip of bank under it is what lies below. Was our dirt's pattern asked for? */
    const dirt = (/** @type {string} */ type) => {
        const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), {}); w.fill(-24, 57, -2, 24, 61, 30, "stone").fill(-24, 62, -2, 24, 63, 30, type).fill(-6, 62, 2, 6, 62, 9, "water").fill(-6, 63, 2, 6, 63, 9, "air");
        const f = shot("pool", adapter, 3, { tod: 6000, yaw: 0, pitch: 25, reach: 96 }), asked = new Set(), of = (/** @type {string} */ t) => { asked.add(t); return null; };
        const P = preparePicture(run(openFilmSteps(f.px, f.h)), f.h, { surfaces: { of }, air: { ...air } }, { air: /** @type {any} */ (settingOf(3)).air }), c = [0, 0, 0];
        for (let j = 0; j < P.h; j++) for (let i = 0; i < P.w; i++) picturePixel(P, i, j, c);
        assert.ok(asked.has(type)); return asked.has("minecraft:dirt");
    };
    assert.equal(dirt("minecraft:grass_block"), true); assert.equal(dirt("otheraddo:grass_block"), false); assert.equal(dirt("minecraft:stone"), false);
});
