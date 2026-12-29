// The air of 0.3's photo (core/photo/air.js): what leaves are coloured, where a tree stays green, whose names count, and the light table a process may put in.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { litWorld, run, shot } from "./photo_golden.mjs";
import * as air from "../../src/behavior_pack/scripts/core/photo/air.js";
import { CLONE, OWNER } from "../../src/behavior_pack/scripts/core/photo/compose.js";
import { enlarge, HOLE } from "../../src/behavior_pack/scripts/core/photo/enlarge.js";
import { openFilmSteps } from "../../src/behavior_pack/scripts/core/photo/film.js";
import { LEAF_SHADE, LEAF_TEXTURE, OWN_TINT } from "../../src/behavior_pack/scripts/core/photo/looks.js";
import { openSkyLevel } from "../../src/behavior_pack/scripts/core/develop.js";
import { codeOf, codeRgb, isGreen, toneBeside } from "../../src/behavior_pack/scripts/core/photo/palette.js";
import * as patterns from "../../src/behavior_pack/scripts/core/photo/patterns.js";
import { infoOf, picturePixel, preparePicture, rayInto } from "../../src/behavior_pack/scripts/core/photo/picture.js";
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

test("air: another add-on's water plant is lit as any block; the strip of bank over a pool is the block that stands there, never dirt because grass grows over it", () => {
    const P = prepared(FIXTURE.films[0]), light = (/** @type {string} */ type) => { const s = { kind: 2, type, dir: 2, plane: 5, part: 0, tint: null }, out = [0, 0, 0]; P.rec = { ...P.rec, sid: [1], over: [0], ends: null }; P.plane = null; air.factors(P, s, { i: 0, j: 0, u: 0.5, v: 0.5, foot: 0, t: 5 }, 0xcc, out); return out; };
    assert.deepEqual(light("otheraddo:seagrass"), light("otheraddo:thing")); assert.notDeepEqual(light("minecraft:seagrass"), light("minecraft:stone"));
    /** A pool a block deep in `wall`, `type` lies on that round it: over the water's far edge stands that block's side, and the strip of bank under it is what lies below. Was our dirt's pattern asked for? */
    const dirt = (/** @type {string} */ type, /** @type {string} */ wall) => {
        const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), {}); w.fill(-24, 57, -2, 24, 61, 30, "stone").fill(-24, 62, -2, 24, 62, 30, wall).fill(-24, 63, -2, 24, 63, 30, type).fill(-6, 62, 2, 6, 62, 9, "water").fill(-6, 63, 2, 6, 63, 9, "air");
        const f = shot("pool", adapter, 3, { tod: 6000, yaw: 0, pitch: 25, reach: 96 }), asked = new Set(), of = (/** @type {string} */ t) => { asked.add(t); return null; };
        const P = preparePicture(run(openFilmSteps(f.px, f.h)), f.h, { surfaces: { of }, air: { ...air } }, { air: /** @type {any} */ (settingOf(3)).air }), c = [0, 0, 0];
        for (let j = 0; j < P.h; j++) for (let i = 0; i < P.w; i++) picturePixel(P, i, j, c);
        assert.ok(asked.has(type)); return asked.has("minecraft:dirt");
    };
    assert.equal(dirt("minecraft:grass_block", "minecraft:dirt"), true); assert.equal(dirt("minecraft:grass_block", "minecraft:stone"), false); assert.equal(dirt("otheraddo:grass_block", "otheraddo:grass_block"), false);
});

// ── land past the reach ──
/** A mountain 125 blocks away (or `z`), shot with or without the question whether land is there, and its sky's record. */
function mountain(/** @type {Record<string, any>} */ how, z = 111, unloaded = /** @type {string[]} */ ([])) {
    const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), {}); for (const c of unloaded) w.unloaded.add(c); w.fill(-48, 60, z, 63, 100, z, "stone"); // (all of it cubes the game draws from there: core/reach.js landDrawn)
    return shot("mountain", adapter, 3, { yaw: 0, pitch: -6, reach: 108, land: 144, tod: 12600, ...how });
}
const at = (/** @type {number} */ k) => [k % 120, Math.floor(k / 120)];
test("air: land met past the reach is one wall in the fog's colour up to its top, at sunset too; without the question the film is the sky's and develops as it did", () => {
    for (const tod of [6000, 12600]) {
        const f = mountain({ tod }), P = prepared(f), was = prepared(mountain({ tod, land: 0 })), out = [0, 0, 0], old = [0, 0, 0], fog = P.ctx.env.fog.map((/** @type {number} */ v) => v / 255); let land = 0, moved = 0;
        for (let k = 0; k < 10800; k++) {
            const [i, j] = at(k), far = air.landAt(P, i, j); assert.equal(air.landAt(was, i, j), 0); picturePixel(P, i, j, out); picturePixel(was, i, j, old);
            if (far === 0) { assert.deepEqual(out, old); continue; }
            land++; assert.ok(far >= 108); for (let c = 0; c < 3; c++) assert.ok(Math.abs(out[c] - fog[c]) < 1e-9, `${tod} ${i},${j}: ${out} fog ${fog}`); if (Math.hypot(...out.map((v, c) => v - old[c])) > 0.05) moved++;
        }
        assert.ok(land > 800, `${land}`); assert.ok(moved > 300, `${tod}: ${moved} of ${land} were another colour, the sky's`);
    }
});
test("air: land met where the chunks end early lies under the fog of its own distance: darker than the sky in rain, and no ghost of the far fog", () => {
    const gone = Array.from({ length: 21 }, (_, n) => `${n - 10},3`), f = mountain({ tod: 6000, wx: "rain" }, 66, gone), P = prepared(f), out = [0, 0, 0], fog = P.ctx.env.fog.map((/** @type {number} */ v) => v / 255), q = P.state.sky[P.state.open]; let n = 0;
    for (let k = 0; k < 10800; k++) {
        const [i, j] = at(k), t = air.landAt(P, i, j); if (t === 0) continue; n++; assert.ok(t > 55 && t < 95, `${t}`); picturePixel(P, i, j, out); const m = Math.min(1, (t - P.state.fog0) / (P.state.fog1 - P.state.fog0));
        for (let c = 0; c < 3; c++) assert.ok(Math.abs(out[c] - (air.LAND_TONE[c] * q[c] * (1 - m) + fog[c] * m)) < 1e-9); if (m < 0.9) assert.ok(out[1] < fog[1] - 0.005, `${out} ${fog}`);
    }
    assert.ok(n > 1000, `${n}`);
});

// ── torch light under a dim sky ──
/** A wall 14 blocks away with a torch before it: the engine tells the brighter of the two lights and which it is. */
function torchWall(/** @type {Record<string, any>} */ how, /** @type {number} */ S, torch = true, half = 24) {
    const block = (/** @type {any} */ c) => (torch ? 14 - Math.abs(c.x) - Math.abs(c.y - 66) - Math.abs(c.z - 13) : 0), { world: w, adapter } = litWorld((c) => ({ L: Math.max(S, block(c)), S }), {});
    w.fill(-24, 63, -2, 24, 63, 40, "stone").fill(-half, 64, 14, half, 80, 14, "stone"); if (torch) w.set(0, 66, 13, "torch");
    return shot("lamp", adapter, 3, { yaw: 0, pitch: 0, reach: 108, ...how });
}
/** The light on the wall `x` blocks beside the torch and `y` above it, with the lamps of the picture or without. */
function wallLight(/** @type {any} */ P, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ S, block = 14 - Math.abs(x) - Math.abs(y - 66)) {
    const c = [0, 0, 0], L = Math.max(S, block); P.plane = null; air.factors(P, { kind: 2, type: "minecraft:stone", dir: 2, plane: 14, part: 0, tint: null }, { i: 0, j: 0, u: 0.5, v: 0.5, foot: 0, t: 14, x: x + 0.5, y: y + 0.5, z: 14, cx: x, cy: y, cz: 14 }, (L << 4) | S, c); return c;
}
const lamped = (/** @type {{ h: any, px: string }} */ f) => { const P = prepared(f), open = run(openFilmSteps(f.px, f.h)); let steps = 0; for (const g = air.lampSteps(P, open.cells); !g.next().done;) steps++; return { P, steps }; };
test("air: a torch lights a wall at dusk as far as its light goes, not only where it is brighter than the sky", () => {
    const S = openSkyLevel(12800, "clear"); assert.ok(S > 5 && S < 14, `${S}`); const f = torchWall({ tod: 12800 }, S), { P, steps } = lamped(f), plain = prepared(f); assert.ok(P.state.lamps !== null); assert.ok(steps > 8, `${steps} steps`);
    let last = Infinity; for (const x of [1, 2, 4, 6, 8, 10]) {
        const block = 14 - x, a = wallLight(P, x, 66, S), b = wallLight(plain, x, 66, S), q = P.state.sky[S];
        if (block <= S) { assert.deepEqual(b, [...q], "without the lamps the sky's light alone"); assert.ok(a[0] > b[0] + 0.01, `${x}: ${a} ${b}`); }
        // the sky's and a part of the torch's own light: all of it by night, less the lighter the sky
        for (let c = 0; c < 3; c++) assert.ok(Math.abs(a[c] - Math.min(1, q[c] + air.BLOCK_LIGHT[block][c] * Math.min(1, 1.5 * (1 - q[c])))) < 1e-9, `${x}: ${a}`);
        assert.ok(a[0] < last || a[0] === 1); last = a[0]; assert.ok(a[0] - q[0] > a[2] - q[2], "warm");
    }
    assert.deepEqual(wallLight(P, 20, 66, S), wallLight(plain, 20, 66, S), "past fourteen blocks nothing changes");
});
test("air: a cell whose level was read gets no more torch light than that, and a full block lets none through", () => {
    // the torch stands at the wall's end; the cells before the wall read the sky's level alone: something unseen holds the light back
    const S = openSkyLevel(12800, "clear"), { world: w, adapter } = litWorld((c) => ({ L: c.z > 13 ? Math.max(S, 14 - Math.abs(c.x - 9) - Math.abs(c.y - 66) - Math.abs(c.z - 14)) : S, S }), {});
    w.fill(-24, 63, -2, 24, 63, 40, "stone").fill(-24, 64, 14, 8, 72, 14, "stone").set(9, 66, 14, "torch"); const { P } = lamped(shot("behind", adapter, 3, { tod: 12800, yaw: 0, pitch: 0, reach: 108 })); assert.ok(P.state.lamps !== null);
    const { level, at: cell } = P.state.lamps; let dark = 0; for (let x = -10; x < 8; x++) for (let y = 65; y < 71; y++) { const q = cell(x, y, 14); assert.equal(level[q], 0, "inside the wall"); dark++; } assert.ok(dark > 100);
    assert.equal(level[cell(9, 66, 14)], 14); assert.equal(level[cell(8, 66, 13)], S, "two steps from the torch 12 would be left"); assert.equal(level[cell(5, 66, 13)], S - 3);
    // a pixel that looks through a hole in leaves has a neighbour's surface: it tells nothing of a cell
    const f = shot("behind", adapter, 3, { tod: 12800, yaw: 0, pitch: 0, reach: 108 }), H = prepared(f); H.rec.edge = new Uint8Array(H.w * H.h).fill(HOLE); run(air.lampSteps(H, run(openFilmSteps(f.px, f.h)).cells)); assert.equal(H.state.lamps.level[H.state.lamps.at(5, 66, 13)], 9);
    const dim = torchWall({ tod: 12800 }, S), D = lamped(dim).P, r = D.state.lamps; assert.equal(r.level[r.at(3, 66, 13)], 11); assert.equal(r.level[r.at(9, 66, 13)], 5);
});
test("air: by day, by night and without a torch no light is looked for, and the picture is what it was", () => {
    for (const [how, S, torch] of /** @type {const} */ ([[{ tod: 6000 }, 15, true], [{ tod: 6000 }, 7, true], [{ tod: 18000 }, 4, true], [{ tod: 12800 }, 9, false], [{ tod: 6000, wx: "rain" }, 12, false]])) assert.equal(lamped(torchWall(how, S, torch)).P.state.lamps, null, JSON.stringify(how));
    assert.notEqual(lamped(torchWall({ tod: 6000, wx: "rain" }, openSkyLevel(6000, "rain"))).P.state.lamps, null, "in rain by day it is");
});
const HOURS = [{ tod: 6000, wx: "clear" }, { tod: 6000, wx: "rain" }, { tod: 12800, wx: "clear" }, { tod: 13500, wx: "thunder" }, { tod: 18000, wx: "clear" }];
/** One film as it is developed at each of the HOURS, the lamps found: the hour a header tells may change nothing where no sky is. */
const hourly = (/** @type {{ h: any, px: string }} */ f, dim = f.h.dim) => HOURS.map((how) => {
    const h = { ...f.h, ...how, dim }, open = () => run(openFilmSteps(f.px, f.h)), P = preparePicture(open(), h, { surfaces: { ...patterns }, air: { ...air } }, { air: /** @type {any} */ (settingOf(h.set)).air }); run(air.lampSteps(P, open().cells)); return P;
});
test("air: a closed cave looks the same at every hour and in every weather: no sky reaches it", () => {
    // a room of stone with a torch, no sky light anywhere: its walls are lit up to where the torch's light ends
    const block = (/** @type {any} */ c) => Math.max(0, 10 - Math.abs(c.x + 3) - Math.abs(c.y - 66) - Math.abs(c.z - 9)), { world: w, adapter } = litWorld((c) => ({ L: block(c), S: 0 }), {});
    for (const [x0, y0, z0, x1, y1, z1] of [[-15, 63, -5, 15, 63, 11], [-15, 73, -5, 15, 73, 11], [-15, 64, 11, 15, 72, 11], [-15, 64, -5, 15, 72, -5], [-15, 64, -4, -15, 72, 10], [15, 64, -4, 15, 72, 10]]) w.fill(x0, y0, z0, x1, y1, z1, "stone"); w.set(-3, 66, 9, "torch");
    const out = [0, 0, 0], seen = hourly(shot("cave", adapter, 3, { ...HOURS[0], yaw: 0, pitch: 0, reach: 108 })).map((P) => Array.from({ length: 2700 }, (_, k) => { picturePixel(P, (k % 60) * 2, Math.floor(k / 60) * 2, out); return out.map((v) => v.toFixed(9)).join(); }));
    assert.ok(new Set(seen[0]).size > 100, "from the torch into the dark"); for (const [n, q] of seen.entries()) assert.equal(q.filter((v, k) => v !== seen[0][k]).length, 0, JSON.stringify(HOURS[n]));
});
test("air: the Nether and the End know no hour and no weather, whatever the clock of the Overworld says", () => {
    const f = torchWall({ tod: 12800 }, 0);
    for (const dim of ["minecraft:nether", "minecraft:the_end"]) {
        const seen = hourly(f, dim).map((P) => { assert.ok(P.state.lamps === null, "no lamps looked for"); assert.equal(P.state.open, 15, `${dim}: as open as at noon`); assert.equal(P.state.night, false, `${dim}: never night`); return [P.state.open, P.state.night, ...[0, 1, 5, 9, 13, 20].flatMap((x) => wallLight(P, x, 66, 0, Math.max(0, 14 - x)))]; });
        const A = hourly(f, dim)[0].state; assert.deepEqual([A.fog0, A.fog1], dim === "minecraft:the_end" ? [64, 112] : [12, 64], `${dim}: its own fog, but none ends past 112 blocks`);   // (sky.js has the End's to 160)
        for (const [n, q] of seen.entries()) assert.deepEqual(q, seen[0], `${dim} ${JSON.stringify(HOURS[n])}`); assert.ok(seen[0][5] > seen[0][17] + 0.2, "lit by the torch alone");
    }
});
test("air: land keeps its steps to forty-five blocks and is some three quarters of the way to soft at the reach", () => {
    const wide = (/** @type {number} */ t) => (2 * Math.tan(Math.PI / 6) * t) / 180, part = (/** @type {number} */ t) => (wide(t) - air.soft[0]) / (air.soft[1] - air.soft[0]);
    assert.ok(part(45) < 0 && part(49) > 0, `${part(47)}`); assert.ok(part(108) > 0.6 && part(108) < 0.9, `${part(108)}`);
});

// ---- water near by ----
const DAY = () => ({ L: 15, S: 15 });
/** A pool in ground of one block, its floor `deep` blocks down, `size` blocks to each side and `size` * 2 long. */
function pool(/** @type {string} */ ground, /** @type {number} */ deep, /** @type {number} */ size, yaw = 0, pitch = 30, /** @type {(w: any) => void} */ more = () => {}) {
    const { world: w, adapter } = litWorld(DAY, {}); w.fill(-60, 50, -60, 60, 63, 60, ground).fill(-size, 64 - deep, -size, size, 63, size, "water"); more(w);
    return shot("pool", adapter, 3, { tod: 6000, yaw, pitch, reach: 96 });
}
/** The picture's state with other settings of the air, and the colours of its pixels. */
const aired = (/** @type {any} */ f, /** @type {any} */ change = {}) => { const film = /** @type {any} */ (run(openFilmSteps(f.px, f.h))), e = enlarge(film, f.h, 240, 180); return preparePicture(e.frame, e.header, { surfaces: { ...patterns }, air: { ...air } }, { ground: e.ground, air: { .../** @type {any} */ (settingOf(3)).air, ...change } }); };
const colours = (/** @type {any} */ P) => { const o = new Float64Array(P.w * P.h * 3), c = [0, 0, 0]; for (let k = 0; k < P.w * P.h; k++) { picturePixel(P, k % P.w, (k / P.w) | 0, c); o.set(c, 3 * k); } return o; };
const watery = (/** @type {any} */ P, /** @type {number} */ k) => { const v = P.rec.over[k]; return v !== 0 && P.rec.overs[v].water !== 0; };

test("air: the ripple is thin light streaks that lie east to west and keep the water's mean colour; none without the setting", () => {
    // how much lighter a pixel is than without the ripple, over a pool of 24 blocks; looking south, then east
    const seen = [0, -90].map((yaw) => {
        const f = pool("stone", 3, 12, yaw), P = aired(f), a = colours(P), b = colours(aired(f, { ripple: 0 })), r = new Map(); for (let k = 0; k < P.w * P.h; k++) if (watery(P, k)) r.set(k, a[3 * k + 2] / b[3 * k + 2] - 1); else assert.equal(a[3 * k + 2], b[3 * k + 2]);
        const v = [...r.values()], mean = v.reduce((x, y) => x + y, 0) / v.length, light = v.filter((x) => x > 0.08).length / v.length; assert.ok(v.length > 15000); assert.ok(v.filter((x) => x > 0.1).length > 0.02 * v.length, "the strongest stand out"); assert.ok(Math.max(...v) < 0.3, "faint: the game's are");
        assert.ok(Math.abs(mean) < 0.003, `the mean moves by ${mean}`); assert.ok(light > 0.02 && light < 0.1, `streaks on ${light}`); assert.ok(Math.min(...v) > -0.05, "nothing dark between them");
        // how alike a pixel and its neighbour are, to the side and up
        const like = (/** @type {number} */ by) => { let n = 0, d = 0; for (const [k, x] of r) if (r.has(k + by) && Math.max(x, r.get(k + by)) > 0.08) { n++; d += Math.abs(x - r.get(k + by)); } return d / n; };
        return like(1) / like(P.w);
    });
    assert.ok(seen[0] < 0.75, `looking south they lie across: ${seen[0]}`); assert.ok(seen[1] > seen[0] * 1.3, `looking east they lie along the view: ${seen}`);
});

test("air: every streak shows: the weakest is more than half as strong as the strongest, and what they add on the whole is taken off", () => {
    // straight down on water so near that a pixel lies wholly in a streak
    const P = aired(pool("stone", 3, 12)), s = P.rec.surfaces.find((/** @type {any} */ v) => v?.type === "minecraft:water"), out = [0, 0, 0], d = { x: 0.02, y: -0.9996, z: 0.02 }, seen = [];
    const still = aired(pool("stone", 3, 12), { ripple: 0 }), at = (/** @type {number} */ x, /** @type {number} */ z, Q = P) => { Q.eye.x = x; Q.eye.z = z; air.through(Q, { k: 100 * P.w + 120, d, glass: null, water: s, waterPoint: { t: 1 }, behind: null, point: { t: 0 }, color: [0, 0, 0], base: null, light: 0xffff }, out); return out[2]; };
    let mean = 0; for (let n = 0; n < 200000; n++) mean += at((n % 500) * 0.0937, Math.floor(n / 500) * 0.1137) / 200000; const drift = (mean - at(0, 0, still)) / at(0, 0, still); assert.ok(Math.abs(drift) < 0.0012, `the mean moves by ${drift}`);
    for (let row = 0; row < 400; row++) for (let x = 0; x < 48; x++) seen.push(at(x / 16 + 0.0125, (row + 0.5) / 16 - 0.02)); const least = Math.min(...seen), all = seen.map((v) => v - least).filter((v) => v > 1e-9).sort((a, b) => a - b), whole = all.filter((v, n) => n > 0 && Math.abs(v - all[n - 1]) < 1e-9);
    assert.ok(all.length > 500, `${all.length}`); assert.ok(whole[0] > 0.5 * whole[whole.length - 1], `${whole[0]} to ${whole[whole.length - 1]}`);
});

test("air: water that falls down a slope shows the tops of its steps as light lines; a sheer fall, and one that hangs over, has none", () => {
    /** A fall of eight steps, each two blocks high and `by` farther back than the one below: how much lighter each pixel is than its side of the water. */
    const fall = (/** @type {number} */ by) => {
        const { world: w, adapter } = litWorld(DAY, {}); w.fill(-60, 63, -2, 60, 63, 60, "stone").fill(-60, 64, 50, 60, 110, 50, "stone"); for (let n = 0; n < 8; n++) w.fill(-6, 64 + 2 * n, 30 + by * n, 6, 65 + 2 * n, 30 + by * n, "water");
        const P = aired(shot("fall", adapter, 3, { tod: 6000, yaw: 0, pitch: -14, reach: 96 }), { ripple: 0 }), a = colours(P); let lines = 0, steps = 0;
        const side = (/** @type {number} */ k) => { const v = P.rec.over[k], q = v === 0 ? null : P.rec.surfaces[P.rec.overs[v].water]; return q !== null && q.dir === 2 ? q : null; };
        for (let k = P.w; k < P.w * (P.h - 1); k++) {
            const s = side(k), up = side(k - P.w), down = side(k + P.w); if (s === null || up === null || down === null || down.plane !== s.plane) continue; const light = a[3 * k + 2] > a[3 * (k + P.w) + 2] * 1.02;
            if (up.plane !== s.plane) steps++; if (light) lines++; assert.equal(light, up.plane > s.plane, `${by}: ${k % P.w} ${Math.floor(k / P.w)}`);
        }
        return { lines, steps };
    };
    const slope = fall(1), sheer = fall(0), over = fall(-1); assert.ok(slope.lines > 200 && slope.lines === slope.steps, JSON.stringify(slope)); assert.deepEqual(sheer, { lines: 0, steps: 0 }); assert.ok(over.steps > 100 && over.lines === 0, JSON.stringify(over));
});

/** A fall of eight steps, each two blocks high, the lowest `z` blocks away. */
const cascade = (/** @type {number} */ z, reach = 96) => { const { world: w, adapter } = litWorld(DAY, {}); w.fill(-60, 63, -2, 60, 63, z + 30, "stone").fill(-60, 64, z + 20, 60, 110, z + 20, "stone"); for (let n = 0; n < 8; n++) w.fill(-20, 64 + 2 * n, z + n, 20, 65 + 2 * n, z + n, "water"); return shot("cascade", adapter, 3, { tod: 6000, yaw: 0, pitch: -6, reach }); };
test("air: the step lines of a fall in the haze are as light as open water: they stand out as much as near by, or more", () => {
    const [near, far] = [30, 92].map((z) => {
        const P = aired(cascade(z, 128), { ripple: 0 }), a = colours(P), side = (/** @type {number} */ k) => { const v = P.rec.over[k], q = v === 0 ? null : P.rec.surfaces[P.rec.overs[v].water]; return q !== null && q.dir === 2 ? q : null; }; let n = 0, sum = 0;
        for (let k = P.w; k < P.w * (P.h - 1); k++) { const s = side(k), up = side(k - P.w), down = side(k + P.w); if (s !== null && up !== null && down !== null && down.plane === s.plane && up.plane > s.plane) { n++; sum += a[3 * k + 2] / a[3 * (k + P.w) + 2]; } }
        assert.ok(n > 50, `${z}: ${n}`); return sum / n;
    });
    assert.ok(near > 1.02 && far > near, `${near} ${far}`);
});

test("air: one ray that slipped between the steps of a fall into the haze behind it is no pale spot in the photo; a gap at the fall's side stays", () => {
    const f = cascade(30), film = /** @type {any} */ (run(openFilmSteps(f.px, f.h))), { rec } = film, { w, h } = rec, wet = (/** @type {number} */ k) => rec.over[k] !== 0 && rec.overs[rec.over[k]].water !== 0;
    const sky = rec.surfaces.findIndex((/** @type {any} */ s) => s !== undefined && s !== null && s.kind === 0); assert.ok(sky >= 0);
    const spots = (/** @type {number[]} */ holes) => { const sid = Array.from(rec.sid), over = Array.from(rec.over); for (const k of holes) { sid[k] = sky; over[k] = 0; } const r = enlarge({ ...film, rec: { ...rec, sid, over } }, f.h, 240, 180).frame.rec; let n = 0; for (const k of holes) for (const K of [0, 1, 240, 241]) if (r.over[(((k / w) | 0) * 2) * 240 + (k % w) * 2 + K] === 0) n++; return n; };
    const inside = []; for (let j = 2; j < h - 2; j++) for (let i = 2; i < w - 2; i++) { const k = j * w + i; if ([k, k - 1, k + 1, k - w, k + w].every(wet)) inside.push(k); } assert.ok(inside.length > 200, `${inside.length}`);
    const one = inside[inside.length >> 1]; assert.equal(spots([one]), 0); const two = spots([one, one + 1]); assert.ok(two >= 2, `two side by side are a gap: ${two}`);
});

test("air: a streak is long to the east and thin to the north: looking along it, it is seen farther away than from its side", () => {
    // on water 7 to 12 blocks away
    const [south, east] = [0, -90].map((yaw) => {
        const f = pool("stone", 3, 40, yaw, 14), P = aired(f), a = colours(P), b = colours(aired(f, { ripple: 0 })); let n = 0, light = 0;
        for (let k = 0; k < P.w * P.h; k++) { const t = 1.62 / Math.sin(((14 + ((((k / P.w) | 0) + 0.5) / 90 - 1) * 29) * Math.PI) / 180); if (watery(P, k) && t > 7 && t < 12) { n++; if (a[3 * k + 2] / b[3 * k + 2] > 1.03) light++; } }
        assert.ok(n > 3000); return light / n;
    });
    assert.ok(east > 1.3 * south && east > 0.02, `${east} ${south}`);
});

test("air: far water has no streaks, and no colour but the one it had", () => {
    const f = pool("stone", 3, 50, 0, 3), P = aired(f), a = colours(P), b = colours(aired(f, { ripple: 0 })); let far = 0;
    for (let k = 0; k < P.w * P.h; k++) if (watery(P, k)) { const s = P.rec.surfaces[P.rec.overs[P.rec.over[k]].water], j = (k / P.w) | 0, down = Math.tan(((3 + ((j + 0.5) / 90 - 1) * 30) * Math.PI) / 180), t = (P.eye.y - s.plane) / down; if (t > 42) { far++; assert.equal(a[3 * k], b[3 * k]); } }
    assert.ok(far > 200, `${far}`);
});

/** What a bed of one colour looks like through water: `t` blocks to the surface, `way` more to the bed, by the ray to the middle of its face; `more`: where on the block (seen from the same eye), or another surface. */
const SIDE = [[1, 0, 0], [1, 0, 0], [-1, 0, 0], [1, 0, 0], [0, 0, -1], [0, 0, 1]], UP = [[0, 0, -1], [0, 0, 1], [0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0]];
function under(/** @type {any} */ P, /** @type {string} */ type, /** @type {number} */ dir, /** @type {number} */ t, /** @type {number} */ way, c = [0.5, 0.5, 0.5], base = /** @type {any} */ (null), /** @type {any} */ more = {}) {
    let d = more.d ?? { x: 0.36, y: -0.6, z: 0.714 }; const { u = 0.5, v = 0.5 } = more, out = [0, 0, 0], s = { kind: 2, type, dir, plane: 60, part: more.part ?? 0, tint: null, cell: null }, water = more.water ?? P.rec.surfaces.find((/** @type {any} */ v) => v?.type === "minecraft:water" && v.dir === 0); assert.ok(water);
    if (u !== 0.5 || v !== 0.5) {
        const [x, y, z] = [d.x, d.y, d.z].map((q, n) => q * (t + way) + SIDE[dir][n] * (u - 0.5) + UP[dir][n] * (v - 0.5)), l = Math.hypot(x, y, z), top = t * d.y; d = { x: x / l, y: y / l, z: z / l }; t = top / d.y; way = l - t;
    }
    const point = { t: t + way, seen: true, u, v, cx: more.cx ?? 0, cy: 0, cz: 0, d, foot: P.pix * (t + way), slant: Math.abs(dir < 2 ? d.y : dir < 4 ? d.z : d.x) };
    air.through(P, { k: 100 * P.w + 120, d, glass: null, water, waterPoint: { t }, behind: s, point, color: c.slice(), base: base ?? c, light: 0xffff }, out); return out;
}
const sum = (/** @type {number[]} */ c) => c[0] + c[1] + c[2];
/** The same at every sixteenth of a face, in rows. */
const face = (/** @type {any} */ P, /** @type {string} */ type, /** @type {number} */ dir, /** @type {number} */ t, way = 2, cx = 0) => Array.from({ length: 256 }, (_, n) => sum(under(P, type, dir, t, way, undefined, undefined, { u: ((n & 15) + 0.5) / 16, v: ((n >> 4) + 0.5) / 16, cx })));
/** A face without its grain, the bed between the marks: over several blocks a quarter of the places has one at most. */
const plain = (/** @type {any} */ P, /** @type {string} */ type, /** @type {number} */ dir, /** @type {number} */ t, way = 2) => [0, 1, 2, 3, 4, 5].flatMap((cx) => face(P, type, dir, t, way, cx)).sort((x, y) => x - y)[768];
/**
 * The water of a pond in the plains and of a river, as a film's plane holds a water's colour, put into a whole picture. (The made-up world's own water is the map's blue: the table of colours has
 * no code within reach of a bed under that, so no bed there has a grain.)
 */
const POND = [8, 43, 30], RIVER = [2, 36, 30];
const watered = (/** @type {any} */ P, /** @type {number[]} */ w) => { const v = (w[0] << 11) | (w[1] << 5) | w[2]; P.state.mean = [w[0] / 31, w[1] / 63, w[2] / 31]; for (let k = 0; k < P.plane.length; k++) if (P.plane[k] !== 0) P.plane[k] = v; return P; };
/** Colours by how many pixels have each, the most common first: a face's own tone, then its marks. */
const tones = (/** @type {number[][]} */ v) => { const n = new Map(); for (const c of v) { const key = c.map((x) => Math.round(x * 1e7)).join(); n.set(key, (n.get(key) ?? 0) + 1); } return [...n].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ c: key.split(",").map((x) => +x / 1e7), count })); };
/** The table's tones beside a colour's own code, darker and lighter, as colours (null: the table has none), and whether a colour is one of the table's own. */
const beside = (/** @type {number[]} */ c) => [false, true].map((up) => { const own = codeOf(c), t = toneBeside(own, up); return t === own ? null : codeRgb(t).map((x) => x / 255); });
const same = (/** @type {number[] | null} */ a, /** @type {number[]} */ b) => a !== null && a.every((x, n) => Math.abs(x - b[n]) < 1e-6), ofTable = (/** @type {number[]} */ c) => same(codeRgb(codeOf(c)).map((x) => x / 255), c);
/** A colour of water over a bed: more blue than red (the dry strip of bank over it is the ground's own). */
const wet = (/** @type {{ c: number[] }} */ t) => t.c[2] > t.c[0];
test("air: the bed of near water keeps its faces and darkens with the water over it; far water is as it was", () => {
    const P = aired(pool("stone", 3, 12), { ripple: 0 });
    for (const type of ["minecraft:dirt", "minecraft:sand"]) {
        const at = (/** @type {number} */ dir, /** @type {number} */ t, way = 2) => plain(P, type, dir, t, way);
        assert.ok(at(0, 5) > at(4, 5) * 1.02 && at(2, 5) > at(4, 5) * 1.04, `${type}: a top and a north side are lighter than an east side`);
        for (let way = 1; way < 12; way++) assert.ok(at(0, 5, way) > at(0, 5, way + 1), `${type}: ${way} blocks of water`);
        for (const t of [24, 40, 60]) for (let dir = 1; dir < 6; dir++) assert.ok(Math.abs(sum(under(P, type, dir, t, 2)) - sum(under(P, type, 0, t, 2))) < 1e-9, "far away the faces are the painter's alone");
        // between near and far nothing jumps
        for (let t = 2; t < 30; t += 0.25) assert.ok(Math.abs(at(4, t) - at(4, t + 0.25)) < 0.03, `${type}: ${t}`);
    }
    // earth's north side is nearly as light as its top in a pond's pale water, as the game's is; in a river's deep blue it lies between its top and its east side, about half way (the game's own
    // view of a lake's bed): as light as the top there, a terraced bed stood in upright bars. Sand's sides and those of what was built are the same in both
    const R = watered(aired(pool("stone", 3, 12), { ripple: 0 }), RIVER), faces = (/** @type {any} */ Q, /** @type {string} */ type) => [0, 2, 4].map((dir) => plain(Q, type, dir, 5)), between = (/** @type {number[]} */ v) => (v[0] - v[1]) / (v[0] - v[2]);
    const pond = between(faces(P, "minecraft:dirt")), river = between(faces(R, "minecraft:dirt")); assert.ok(pond > 0 && pond < 0.25, `a pond's: ${pond}`); assert.ok(river > 0.35 && river < 0.65, `a river's: ${river}`);
    for (const type of ["minecraft:sand", "minecraft:oak_planks"]) assert.ok(Math.abs(between(faces(R, type)) - between(faces(P, type))) < 0.02, `${type}: ${between(faces(R, type))} ${between(faces(P, type))}`);
    // only the north and south sides, only earth's: its east side stands where it stood between its top and its underside, and sand's north side as far over its top as it was (0.62 of the way from its east side)
    const flank = (/** @type {any} */ Q) => { const [top, east, under_] = [0, 4, 1].map((dir) => plain(Q, "minecraft:dirt", dir, 5)); return (top - east) / (top - under_); }; assert.ok(Math.abs(flank(R) - flank(P)) < 0.02, `${flank(R)} ${flank(P)}`);
    for (const Q of [P, R]) { const [top, north, east] = faces(Q, "minecraft:sand"), over = (north - top) / (north - east); assert.ok(Math.abs(over - 0.62) < 0.03, `sand: ${over}`); }
    // through the water's side a river's north side stays where a pond's is: nothing was measured there, and the side of falling water is dark enough (a face's own tone: most of six blocks' places, the rest crumbs)
    const side = { ...P.rec.surfaces.find((/** @type {any} */ v) => v?.type === "minecraft:water"), dir: 3 }, aside = (/** @type {any} */ Q) => [0, 2, 4].map((dir) => { const all = []; for (let cx = 0; cx < 6; cx++) for (let n = 0; n < 256; n++) all.push(sum(under(Q, "minecraft:dirt", dir, 5, 2, undefined, undefined, { water: side, u: ((n & 15) + 0.5) / 16, v: ((n >> 4) + 0.5) / 16, cx }))); return all.sort((x, y) => x - y)[768]; });
    assert.ok(Math.abs(between(aside(R)) - between(aside(P))) < 0.02 && between(aside(R)) < 0.25, `${between(aside(R))} ${between(aside(P))}`);
    // what was built keeps its painter's pattern: how far a light texel stands from the mean one
    const mark = (/** @type {number} */ t) => sum(under(P, "minecraft:oak_planks", 0, t, 2, [0.6, 0.6, 0.6], [0.5, 0.5, 0.5])) - sum(under(P, "minecraft:oak_planks", 0, t, 2, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5])); assert.ok(mark(5) > 0 && mark(30) > 0, `${mark(5)} ${mark(30)}`);
    const full = sum(under(P, "minecraft:oak_planks", 0, 5, 2, [0.6, 0.6, 0.6])) - sum(under(P, "minecraft:oak_planks", 0, 5, 2)); assert.ok(mark(5) > 0.35 * full && mark(5) < 0.6 * full, `near by at about half its strength: ${mark(5)} of ${full}`);
});

test("air: the faces of a built pool stand further apart than those of earth, and its corners are darker: its steps are seen", () => {
    const P = aired(pool("stone", 3, 12), { ripple: 0 }), at = (/** @type {string} */ type, /** @type {number} */ dir) => plain(P, type, dir, 5, 2);
    for (const type of ["minecraft:white_concrete", "minecraft:oak_planks", "minecraft:stone_bricks"]) for (const dir of [2, 4]) assert.ok(at(type, 0) / at(type, dir) > 1.03 * (at("minecraft:dirt", 0) / at("minecraft:dirt", dir)), `${type} ${dir}: ${at(type, 0) / at(type, dir)}`);
    // so do its corners: how much darker the floor is at the foot of a wall
    const foot = (/** @type {string} */ bed) => { const f = pool(bed, 3, 5, 0, 40), Q = aired(f, { ripple: 0 }), before = colours(Q); run(air.bedSteps(Q)); const after = colours(Q); let least = 1; for (let k = 0; k < Q.w * Q.h; k++) if (watery(Q, k)) least = Math.min(least, after[3 * k + 1] / before[3 * k + 1]); return 1 - least; };
    const [built, earth, sand] = ["white_concrete", "stone", "sand"].map(foot); assert.ok(built > 1.5 * earth && earth > 0.01, `${built} ${earth}`); assert.equal(sand, 0);
});

test("air: over a pond's sand the ripple is stronger than over earth, near by; far away it is one", () => {
    const f = pool("stone", 3, 12), P = aired(f), Q = aired(f, { ripple: 0 }), most = (/** @type {string} */ type, /** @type {number} */ t) => {
        let m = 0; for (let n = 0; n < 400; n++) { const a = 0.9 * n, d = { x: 0.8 * Math.sin(a), y: -0.6, z: 0.8 * Math.cos(a) }, c = [P, Q].map((X) => under(X, type, 0, t, 2, [0, 0, 0], [0, 0, 0], { d })[2]); m = Math.max(m, c[0] / c[1] - 1); } return m;
    };
    const near = most("minecraft:sand", 4) / most("minecraft:dirt", 4), far = most("minecraft:sand", 24) / most("minecraft:dirt", 24); assert.ok(Math.abs(near - 1.4) < 1e-6, `${near}`); assert.ok(Number.isNaN(far) || Math.abs(far - 1) < 1e-6, `${far}`);
});

test("air: the near bed darkens with its depth under the surface, whichever way the ray took to it; a thing in the water with the way", () => {
    const P = aired(pool("stone", 3, 12), { ripple: 0 }), steep = { x: 0.36, y: -0.8, z: 0.48 }, flat = { x: 0.36, y: -0.4, z: 0.8429 };
    const at = (/** @type {any} */ d, /** @type {number} */ deep, more = {}) => sum(under(P, "minecraft:oak_planks", 0, 5, deep / -d.y, undefined, undefined, { d, ...more }));
    for (const deep of [0.4, 0.8, 1.2, 1.6]) { assert.ok(Math.abs(at(steep, deep) / at(flat, deep) - 1) < 0.002, `${deep} blocks deep: ${at(steep, deep)} ${at(flat, deep)}`); assert.ok(at(steep, deep) > at(steep, deep + 0.4)); }
    assert.ok(at(steep, 1.6, { part: OWNER }) > at(flat, 1.6, { part: OWNER }) * 1.01);
});

test("air: sand's water is a hair bluer than its colour says, earth's only where the water is a deep blue, a thing's never", () => {
    // over a black bed the water's own colour is left: how much more blue against green it has than over a thing
    const P = aired(pool("stone", 3, 12), { ripple: 0 }), black = [0, 0, 0], lean = (/** @type {string} */ type, /** @type {number} */ way) => { const at = (more = {}) => { const c = under(P, type, 0, 5, way, black, black, more); return c[2] / c[1]; }; return at() / at({ part: OWNER }); };
    for (const way of [1, 3, 6]) { assert.ok(Math.abs(lean("minecraft:sand", way) - 1.025) < 1e-9, `sand ${way}: ${lean("minecraft:sand", way)}`); assert.ok(Math.abs(lean("minecraft:dirt", way) - 1) < 1e-9, `a pond's earth ${way}`); }
    P.state.mean = [2 / 31, 36 / 63, 30 / 31]; P.plane[100 * P.w + 120] = (2 << 11) | (36 << 5) | 30;   // a river's
    for (const way of [1, 3, 6]) { assert.ok(Math.abs(lean("minecraft:dirt", way) - 1.02 / 0.99) < 1e-9, `a river's earth ${way}: ${lean("minecraft:dirt", way)}`); assert.ok(Math.abs(lean("minecraft:sand", way) - 1.025) < 1e-9); }
});

/** The colours of a picture's near bed by the block's face, those of the sides or of the floor alone: what lies between the grain's marks and the streaks is most of it. */
function byFace(/** @type {any} */ P, /** @type {(s: any) => boolean} */ of = () => true) {
    const faces = new Map(), c = [0, 0, 0];
    for (let k = 0; k < P.w * P.h; k++) { const s = P.rec.surfaces[P.rec.sid[k]]; if (!watery(P, k) || s.kind !== 2 || !of(s)) continue; picturePixel(P, k % P.w, (k / P.w) | 0, c); const key = [P.p.cx, P.p.cy, P.p.cz, s.dir].join(), v = faces.get(key) ?? []; faces.set(key, v); v.push(c.slice()); }
    return [...faces.values()].filter((v) => v.length > 100);
}

test("air: each face of the near bed has one tone, so no step of the palette cuts across it: but for its grain, whose marks are the table's tones beside it, and the streaks over it, which are lighter, never darker", () => {
    let grained = 0;
    for (const bed of ["sand", "dirt"]) for (const yaw of [0, 35]) for (const water of [null, POND]) {
        const f = pool(bed, 3, 3, yaw, 40), with_ = (/** @type {any} */ P) => (water === null ? P : watered(P, water)), still = byFace(with_(aired(f, { ripple: 0 }))), live = byFace(with_(aired(f))); assert.ok(still.length > 12, `${still.length} faces`);
        for (const v of still) {
            const [own, ...rest] = tones(v), marks = beside(own.c), l = rest.filter(wet);   // (the rest is the dry strip of bank over the water)
            assert.ok(own.count > 0.6 * (own.count + l.reduce((n, t) => n + t.count, 0)), `${bed} ${yaw}: ${own.count} of ${v.length} have the face's tone`);
            for (const t of l) assert.ok(marks.some((m) => same(m, t.c)), `${bed} ${yaw}: ${t.c} on a face of ${own.c} is no tone beside it`); if (l.length > 0) grained++;
        }
        for (const v of live) {
            const [own, ...rest] = tones(v), marks = beside(own.c), l = rest.filter(wet);
            // (the streaks' mean is taken off by a little less where a pixel grows wider than they are: the bed's tone there is a hair lighter, and has the table's tones of its own beside it)
            assert.ok(own.count + l.filter((t) => Math.abs(sum(t.c) / sum(own.c) - 1) < 0.005).reduce((n, t) => n + t.count, 0) > 0.4 * (own.count + l.reduce((n, t) => n + t.count, 0)), `${bed} ${yaw}: a face's tone is the largest part of it, under marks of two kinds and streaks`);
            for (const t of l) assert.ok(marks.some((m) => same(m, t.c)) || ofTable(t.c) || sum(t.c) > sum(own.c) * 0.995, `${bed} ${yaw}: ${t.c} is darker than the face and no mark of its grain`);
        }
    }
    assert.ok(grained > 20, `${grained} faces with a grain`);
});

test("air: light and dark faces of an earthen bed differ in lightness alone: one hue over the whole bed; what was built keeps its colours", () => {
    const P = aired(pool("stone", 3, 12), { ripple: 0 }), brown = [0.45, 0.32, 0.2], seen = [];
    // (the face's own tone: what most of sixteen places of it have, should the table have a tone beside it for a grain)
    for (let dir = 0; dir < 6; dir++) for (const way of [1, 3, 5, 7, 10]) seen.push(tones(Array.from({ length: 16 }, (_, n) => under(P, "minecraft:dirt", dir, 5, way, brown, null, { u: (n + 0.5) / 16 })))[0].c);
    for (const c of seen) for (const n of [0, 2]) assert.ok(Math.abs(c[n] - c[1] - (seen[0][n] - seen[0][1])) < 1e-3, `${c}`);
    const light = seen.map(sum); assert.ok(Math.max(...light) > 1.12 * Math.min(...light), "they do differ");
    const red = (/** @type {string} */ type, /** @type {number} */ way) => { const c = under(P, type, 0, 5, way, brown); return c[0] - c[2]; }; assert.ok(Math.abs(red("minecraft:oak_planks", 1) - red("minecraft:oak_planks", 6)) > 0.01);
});

/** How many of 16 blocks' places (4,096) of a face are marks of its grain, and how many kinds of mark the table has for its tone (0 to 2). */
function grain(/** @type {any} */ P, /** @type {string} */ type, /** @type {number} */ dir, /** @type {number} */ t, /** @type {number} */ way, /** @type {number[]} */ c, more = {}) {
    const all = []; for (let cx = 0; cx < 16; cx++) for (let n = 0; n < 256; n++) all.push(under(P, type, dir, t, way, c, c, { u: ((n & 15) + 0.5) / 16, v: ((n >> 4) + 0.5) / 16, cx, ...more }));
    const [own, ...rest] = tones(all), marks = beside(own.c); for (const m of rest) assert.ok(marks.some((x) => same(x, m.c)), `${type} ${dir}: ${m.c} beside ${own.c}`);
    return { own: own.c, marks: rest.reduce((n, m) => n + m.count, 0), kinds: marks.filter((m) => m !== null).length, dark: rest.filter((m) => same(marks[0], m.c)).reduce((n, m) => n + m.count, 0) };
}
const BROWN = [0.53, 0.38, 0.26], PALE = [0.82, 0.77, 0.61], STONY = [0.49, 0.49, 0.49];

test("air: a deep floor of earth is as calm as the deep water round it: its grain thins out from four blocks of depth on, and from seven on no part of it is lighter or darker than the rest", () => {
    const P = watered(aired(pool("stone", 3, 12), { ripple: 0 }), RIVER), d = { x: 0.36, y: -0.8, z: 0.48 }, at = (/** @type {number} */ deep) => grain(P, "minecraft:dirt", 0, 3, deep / 0.8, BROWN, { d });
    // (of 4,096 places an eighth is a mark of each kind the table has)
    for (const deep of [1, 2, 3, 3.9]) { const q = at(deep); assert.ok(q.kinds > 0, `${deep}: the table has a tone beside ${q.own}`); assert.ok(Math.abs(q.marks / (512 * q.kinds) - 1) < 0.25, `${deep} blocks deep: ${q.marks} marks of ${q.kinds} kinds`); }
    for (const [deep, left] of [[5, 2 / 3], [6, 1 / 3]]) { const q = at(deep); assert.ok(q.kinds > 0); assert.ok(Math.abs(q.marks / (512 * q.kinds * left) - 1) < 0.35, `${deep} blocks deep: ${q.marks} marks of ${q.kinds} kinds`); }
    for (const deep of [7, 8, 10]) assert.equal(at(deep).marks, 0, `${deep} blocks deep`);
});

test("air: through the side of water a bed darkens with the way, a level look too: how deep it lies is not known", () => {
    const P = aired(pool("stone", 3, 12), { ripple: 0 }), water = { ...P.rec.surfaces.find((/** @type {any} */ v) => v?.type === "minecraft:water"), dir: 3 }, at = (/** @type {number} */ way, y = 0) => sum(under(P, "minecraft:oak_planks", 2, 3, way, undefined, undefined, { water, d: { x: 0.36, y, z: Math.sqrt(1 - 0.36 ** 2 - y * y) } }));
    for (let way = 1; way < 7; way++) { assert.ok(at(way) > at(way + 1) * 1.005, `${way}: ${at(way)} ${at(way + 1)}`); assert.ok(Math.abs(at(way) - at(way, -0.4)) < 1e-9); }
});

test("air: a mob in near water has one shade on all its sides, that of its own model: the bed's faces are not its own", () => {
    const P = aired(pool("stone", 3, 12), { ripple: 0 }), sides = (/** @type {number} */ t, more = {}) => [0, 1, 2, 3, 4, 5].map((dir) => under(P, "minecraft:cow", dir, t, 2, undefined, undefined, more));
    for (const t of [3, 8, 15, 23]) { for (const c of sides(t, { part: OWNER })) assert.deepEqual(c, sides(t, { part: OWNER })[0], `${t}`); if (t < 10) assert.ok(sum(sides(t)[2]) > sum(sides(t)[4]) * 1.03, "a block there has the bed's"); }
});

test("air: natural ground under water has a grain that belongs to the block: of its cells an eighth is the table's tone darker and an eighth its tone lighter, the bed between them as it is; fewer where a pixel covers many texels and none where more; none on a streak, on a thing; by night, in night vision, in a negative and through the water's side earth keeps its crumbs instead; the rest is painted", () => {
    let both = 0, one = 0, none = 0;
    for (const water of [POND, RIVER]) {
        const P = watered(aired(pool("stone", 3, 12), { ripple: 0 }), water), wide = (/** @type {number} */ times) => Object.assign(Object.create(P), { pix: P.pix * times });
        for (const [type, c] of /** @type {[string, number[]][]} */ ([["minecraft:dirt", BROWN], ["minecraft:gravel", STONY], ["minecraft:sand", PALE], ["minecraft:red_sand", [0.75, 0.4, 0.13]], ["minecraft:stone", STONY]])) for (let dir = 0; dir < 6; dir++) for (const way of [1, 3]) {
            const q = grain(P, type, dir, 2, way, c); if (q.kinds === 2) both++; else if (q.kinds === 1) one++; else none++;
            // an eighth of the places for each kind of mark the table has; the table having none, the face is plain
            if (q.kinds === 0) assert.equal(q.marks, 0); else assert.ok(Math.abs(q.marks / (512 * q.kinds) - 1) < 0.2, `${type} ${dir} ${way}: ${q.marks} marks of ${q.kinds} kinds in 4096 places`);
            if (q.kinds === 2) assert.ok(Math.abs(q.dark / q.marks - 0.5) < 0.1, `${type} ${dir}: ${q.dark} of ${q.marks} are dark`);
            // the bed between the marks is what it is through pixels too wide for a grain
            assert.ok(same(q.own, under(wide(40), type, dir, 2, way, c, c)), `${type} ${dir}: the bed stays`);
            if (q.kinds === 0) continue;
            // the marks are the block's, not the picture's: a step nearer they are where they were, and the next block has others (through pixels half as large, which cover less than a texel
            // of every face here: where a pixel comes to cover a whole one, the cells become two texels and are others)
            const fine = wide(0.5), sign = (/** @type {number} */ t, cx = 0) => { const bed = under(wide(40), type, dir, t, way, c, c); return Array.from({ length: 256 }, (_, n) => (same(bed, under(fine, type, dir, t, way, c, c, { u: ((n & 15) + 0.5) / 16, v: ((n >> 4) + 0.5) / 16, cx })) ? 0 : 1)); }, near = sign(2), nearer = sign(1.8);
            assert.ok(near.filter((x, n) => x === nearer[n]).length > 0.95 * 256, `${type} ${dir} ${way}`); assert.notEqual(sign(2, 1).join(""), near.join(""));
            // where a pixel covers more than four texels of the bed one way they get fewer, from eight on there is none (a mark is then as large as the pixel: of sixteen blocks' cells few are left to count)
            const slant = dir < 2 ? 0.6 : dir < 4 ? 0.714 : 0.36, six = (6 * slant) / (P.pix * (2 + way) * 16), far = grain(wide(six), type, dir, 2, way, c), gone = grain(wide(2.5 * six), type, dir, 2, way, c);
            if (far.kinds === q.kinds) assert.ok(far.marks < 0.9 * q.marks, `${type} ${dir} ${way}: ${far.marks} of ${q.marks} where a pixel covers six texels`); assert.equal(gone.marks, 0, `${type} ${dir}`);
        }
        // only where a mark can be told from every other tone and the bed's tone goes by its face: by day, through the water's top, in a picture of the table's own colours. By night (a torch's light has a
        // tone for every step), in night vision (its tones are greens), in a negative (turned over, the table's next tone is another colour) and through the water's side (a fall before a rock: the tone
        // goes by the pixel) earth has what it had before 0.3.3: crumbs, a quarter of the places lighter by a share of the bed's light and no colour of the table; sand has none
        const lit = (/** @type {any} */ change) => Object.assign(Object.create(P), { state: { ...P.state, ...change } }), side = { ...P.rec.surfaces.find((/** @type {any} */ v) => v?.type === "minecraft:water"), dir: 3 }, levels = new Float64Array(16).fill(0.5);
        assert.ok(grain(P, "minecraft:dirt", 4, 2, 3, BROWN).marks > 300);
        for (const [where, Q, more] of /** @type {[string, any, any][]} */ ([["by night", lit({ night: true }), {}], ["in night vision", lit({ levels }), {}], ["in night vision by night", lit({ levels, night: true }), {}], ["in a negative", lit({ inverse: true }), {}], ["through the water's side", P, { water: side }]])) {
            for (const [type, c, share] of /** @type {[string, number[], number][]} */ ([["minecraft:dirt", BROWN, 0.25], ["minecraft:sand", PALE, 0]])) {
                const all = []; for (let cx = 0; cx < 16; cx++) for (let n = 0; n < 256; n++) all.push(under(Q, type, 4, 2, 3, c, c, { u: ((n & 15) + 0.5) / 16, v: ((n >> 4) + 0.5) / 16, cx, ...more }));
                // (through the side every place has its own way through the water, and its own tone by a hair: a crumb is a twentieth lighter than most and more)
                const middle = all.map(sum).sort((x, y) => x - y)[2048], light = all.filter((x) => sum(x) > 1.05 * middle).length, dark = all.filter((x) => sum(x) < 0.95 * middle).length;
                assert.ok(Math.abs(light / 4096 - share) < 0.05 && dark === 0, `${type} ${where}: ${light} of 4096 places are lighter, ${dark} darker`); for (const x of all) assert.ok(!ofTable(x), `${type} ${where}: a colour of the table`);
                if (!("water" in more)) assert.ok(tones(all).length === (share > 0 ? 2 : 1), `${type} ${where}: ${tones(all).length} tones`);
            }
        }
        for (let n = 0; n < 256; n++) assert.ok(!ofTable(under(P, "minecraft:dirt", 4, 2, 3, BROWN, BROWN, { u: ((n & 15) + 0.5) / 16, v: ((n >> 4) + 0.5) / 16, part: OWNER })), "a thing in the water");
        for (let n = 0; n < 256; n++) assert.ok(!ofTable(under(P, "minecraft:oak_planks", 4, 2, 3, [0.61, 0.5, 0.31], [0.6, 0.49, 0.3], { u: ((n & 15) + 0.5) / 16, v: ((n >> 4) + 0.5) / 16 })), "a tile keeps its painter's colours");
    }
    // (a river's earth has a tone either way or one, a pond's often none, sand hardly ever one: the table decides)
    assert.ok(both > 4 && one > 40 && none > 20 && none < 70, `${both} faces with marks both ways, ${one} with one kind, ${none} with none`);
    // a mark never stands on a streak, or the line is cut: where planks, which have no grain, show a streak, earth shows that streak, with the water's colour and no colour of the table
    const pool12 = pool("stone", 3, 12), [live, still] = [aired(pool12), aired(pool12, { ripple: 0 })].map((Q) => watered(Q, RIVER)); let cut = 0, kept = 0, left = 0;
    for (let n = 0; n < 3000; n++) {
        const a = 0.9 * n, more = { d: { x: 0.8 * Math.sin(a), y: -0.6, z: 0.8 * Math.cos(a) }, u: ((n & 15) + 0.5) / 16, v: (((n >> 4) & 15) + 0.5) / 16, cx: n >> 8 }, at = (/** @type {any} */ Q, /** @type {string} */ type, /** @type {number[]} */ c) => under(Q, type, 0, 4, 2, c, c, more);
        if (!ofTable(at(still, "minecraft:dirt", BROWN))) continue;   // (no mark here)
        if (at(live, "minecraft:oak_planks", STONY)[2] > at(still, "minecraft:oak_planks", STONY)[2]) { cut++; assert.ok(!ofTable(at(live, "minecraft:dirt", BROWN)), `${n}: a mark on a streak`); } else { left++; if (ofTable(at(live, "minecraft:dirt", BROWN))) kept++; }
    }
    assert.ok(cut > 20 && kept > 0.9 * left && left > 200, `${cut} marks gave way to a streak, ${kept} of ${left} beside the streaks stayed`);
    // a mark brings its code along (it is not looked up again): the very code the table gives its colour
    for (const [bed, water] of /** @type {[string, number[]][]} */ ([["dirt", POND], ["dirt", RIVER], ["gravel", RIVER]])) { const Q = watered(aired(pool(bed, 3, 3, 35, 40)), water), c = [0, 0, 0]; let marks = 0; for (let k = 0; k < Q.w * Q.h; k++) { if (!watery(Q, k)) continue; picturePixel(Q, k % Q.w, (k / Q.w) | 0, c); if (ofTable(c)) marks++; assert.equal(air.code(Q, c, k % Q.w, (k / Q.w) | 0), codeOf(c), `${bed}: pixel ${k}`); } assert.ok(marks > 300, `${bed}: ${marks} marks`); }
    const P = aired(pool("stone", 3, 12), { ripple: 0 });
    const s = { kind: 2, type: "minecraft:dirt", dir: 0, plane: 60, part: 0, tint: null, cell: null }, draws = (/** @type {any} */ change) => air.drawsBed(P, { ...s, ...change });
    assert.equal(draws({}), true); for (const change of [{ type: "minecraft:oak_planks" }, { type: "otheraddo:dirt" }, { plane: 60.5 }, { part: OWNER }, { kind: 3 }, { cell: [0, 0, 0] }]) assert.equal(draws(change), false, JSON.stringify(change));
    // nobody paints what the air draws: the painter is not asked for it, in the open it is
    const asked = new Set(), f = pool("dirt", 3, 6, 0, 40), film = /** @type {any} */ (run(openFilmSteps(f.px, f.h))), of = (/** @type {string} */ t) => ({ color(/** @type {any} */ r) { asked.add(`${t} ${r.dir} ${r.plane < 63}`); } });
    const Q = preparePicture(film, f.h, { surfaces: { of }, air: { ...air } }, { air: /** @type {any} */ (settingOf(3)).air }); colours(Q); assert.ok(asked.has("minecraft:dirt 0 false")); assert.ok(!asked.has("minecraft:dirt 0 true"), [...asked].join());
});

test("air: corners of the near bed are darker, only there, and only where the blocks that make them are in the picture", () => {
    const f = pool("stone", 3, 5, 0, 40), P = aired(f, { ripple: 0 }), before = colours(P); let steps = 0; for (const _ of air.bedSteps(P)) steps++; const after = colours(P); let same = 0, dark = 0;
    for (let k = 0; k < P.w * P.h; k++) { const a = before[3 * k + 1], b = after[3 * k + 1]; if (a === b) same++; else { assert.ok(b < a && b > a * 0.75, `${k}: ${a} ${b}`); assert.ok(watery(P, k)); dark++; } }
    assert.ok(dark > 1000 && same > 1000, `${dark} darker, ${same} not`); assert.ok(steps > 20, `${steps} steps`);
    // a face's corners are its own, whichever pixel was drawn before it
    const c = [0, 0, 0]; for (let i = 0; i < P.w; i++) for (let j = 0; j < P.h; j++) { picturePixel(P, i, j, c); assert.equal(c[1], after[3 * (j * P.w + i) + 1], `${i} ${j}`); }
    // seen through holes in leaves the bed tells of no block
    const T = aired(f, { ripple: 0 }); T.rec.edge = new Uint8Array(T.w * T.h).fill(HOLE); run(air.bedSteps(T)); assert.deepEqual(colours(T), before);
    // an even floor without walls has no corners
    const Q = aired(pool("stone", 3, 40, 0, 60), { ripple: 0 }), flat = colours(Q); run(air.bedSteps(Q)); assert.deepEqual(colours(Q), flat);
});

/** A crown of three layers, the middle one a block narrower on every side as trees have them, `far` blocks to the south. */
function crown(/** @type {number} */ far, type = "minecraft:oak_leaves") {
    const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), { [type]: { red: 0.25, green: 0.36, blue: 0.1 } });
    for (const [y, r] of [[66, 4], [67, 3], [68, 4]]) for (let x = -r; x <= r; x++) for (let z = -r; z <= r; z++) w.set(x, y, far + z, type);
    return shot("crown", adapter, 3, { tod: 6000, yaw: 0, pitch: 0, reach: 96 });
}
test("air: a far crown's blocks shade each other: its narrow layer lies dark between the wide ones; near by the shot's own corners do it, and the cheaper light goes without", () => {
    const f = crown(55), P = aired(f), before = colours(P); let steps = 0; for (const _ of air.crownSteps(P)) steps++; const after = colours(P);
    /** The mean green of a layer's front, by the plane it stands in, with the crown's own shade and as it was. */
    const layer = (/** @type {number} */ plane) => { let a = 0, b = 0, n = 0; for (let k = 0; k < P.w * P.h; k++) { const s = P.rec.surfaces[P.rec.sid[k]]; if (s?.type !== "minecraft:oak_leaves" || s.dir !== 2 || s.plane !== plane) continue; a += after[3 * k + 1]; b += before[3 * k + 1]; n++; } assert.ok(n > 10, `${plane}: ${n} pixels`); return [a / n, b / n]; };
    const [narrow, was] = layer(52), [wide, wasWide] = layer(51); assert.ok(narrow < 0.85 * wide, `${narrow} between ${wide}`); assert.ok(was > 0.93 * wasWide, `one tone before: ${was} ${wasWide}`); assert.ok(steps > 1, `${steps} steps`);
    // nothing but the crown moves, and a pixel does not depend on the one drawn before it
    for (let k = 0; k < P.w * P.h; k++) if (P.rec.surfaces[P.rec.sid[k]]?.type !== "minecraft:oak_leaves") assert.equal(before[3 * k + 1], after[3 * k + 1]);
    const c = [0, 0, 0]; for (let i = 0; i < P.w; i += 3) for (let j = 0; j < P.h; j++) { picturePixel(P, i, j, c); assert.equal(c[1], after[3 * (j * P.w + i) + 1], `${i} ${j}`); }
    // near by, in the cheaper light and where holes are, there is nothing to gather
    for (const [what, Q] of /** @type {[string, any][]} */ ([["near", aired(crown(16))], ["cheaper", aired(f, { levels: false })]])) { const old = colours(Q); run(air.crownSteps(Q)); assert.equal(Q.state.crowns, null, what); assert.deepEqual(colours(Q), old, what); }
    const H = aired(f); H.rec.edge = new Uint8Array(H.w * H.h).fill(HOLE); run(air.crownSteps(H)); assert.equal(H.state.crowns, null, "holes");
});
test("air: a far crown's narrow part between two wide ones is dark, though of the wide ones only the rim is seen; and a part that stands on a wider one is dark at its foot and light above", () => {
    /** The mean green of the front of a crown's narrow part, its layers from the ground up so many blocks to each side, `aside` blocks beside the line of sight, between two heights. */
    const front = (/** @type {number[]} */ layers, /** @type {number} */ aside, /** @type {[number, number, number]} */ [r, low, high]) => {
        const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), { "minecraft:oak_leaves": { red: 0.25, green: 0.36, blue: 0.1 } }), far = 45;
        layers.forEach((n, y) => { for (let x = -n; x <= n; x++) for (let z = -n; z <= n; z++) w.set(aside + x, 64 + y, far + z, "minecraft:oak_leaves"); });
        const P = aired(shot("crown", adapter, 3, { tod: 6000, yaw: 0, pitch: 0, reach: 96 })); run(air.crownSteps(P)); const c = colours(P), o = P.eye; let q = 0, n = 0;
        for (let j = 0; j < P.h; j++) for (let i = 0; i < P.w; i++) {
            const k = j * P.w + i, s = P.rec.surfaces[P.rec.sid[k]]; if (s?.type !== "minecraft:oak_leaves" || s.dir !== 2 || s.plane !== far - r) continue;
            const d = rayInto(P.rays, i, j, { x: 0, y: 0, z: 0 }), y = o.y + ((s.plane - o.z) / d.z) * d.y; if (y > low && y < high) { q += c[3 * k + 1]; n++; }
        }
        assert.ok(n > 5, `${aside}, ${low}: ${n} pixels`); return q / n;
    };
    // straight ahead the wide parts show their fronts alone, further aside a side as well
    for (const aside of [0, 12]) { const tiers = [3, 3, 1, 3, 3], gap = front(tiers, aside, [1, 66, 67]), wide = front(tiers, aside, [3, 67, 69]); assert.ok(gap < 0.8 * wide, `${aside}: ${gap} between ${wide}`); }
    const foot = front([3, 3, 1, 1], 0, [1, 66, 66.35]), top = front([3, 3, 1, 1], 0, [1, 66.65, 67]); assert.ok(foot < 0.9 * top, `${foot} under ${top}`);
});
test("air: a crown's sides are a little lighter than the one table of all crowns has them, spruce's most, and broad leaves' undersides darker", () => {
    const P = aired(crown(16)), lit = (/** @type {string} */ type, /** @type {number} */ dir) => { const out = [0, 0, 0]; P.state.p.i = 0; P.state.p.j = 0; P.state.p.u = P.state.p.v = 0.5; P.state.p.foot = 0.01; air.factors(P, { kind: 2, type, dir, plane: 60, part: 0, tint: null, cell: null }, P.state.p, 0xff, out); return out[1]; };
    const of = (/** @type {string} */ type) => [0, 1, 2, 4].map((dir) => lit("minecraft:" + type, dir) / lit("minecraft:stone", dir)); const oak = of("oak_leaves"), spruce = of("spruce_leaves");
    assert.ok(Math.abs(oak[0] - 1) < 1e-9 && Math.abs(spruce[0] - 1) < 1e-9, "tops as they are"); assert.ok(oak[1] < 0.95 && oak[2] > 1.02 && oak[3] > 1.02, String(oak)); assert.ok(spruce[2] > oak[2] && spruce[3] > oak[3] && spruce[1] > oak[1], String(spruce));
});

test("air: the strip of bank over low water is drawn whole and where it is, or not at all: no pale line of mixed pixels along a shore", () => {
    let banks = 0, all = 0, right = 0;
    for (const [size, pitch] of [[8, 20], [11, 16], [14, 14], [25, 9], [40, 5]]) {
        const P = aired(pool("stone", 4, size, 0, pitch), { ripple: 0 }), a = colours(P), p = (pitch * Math.PI) / 180;
        // stone is grey, water is blue: how blue a pixel is beside one eight rows below it
        const blue = (/** @type {number} */ q) => (a[3 * q + 2] - a[3 * q]) / a[3 * q + 1];
        for (let i = 0; i < P.w; i += 3) for (let j = 1, n = 0; j < P.h - 9 && n < 4; j++) {
            const k = j * P.w + i; if (!watery(P, k)) continue; n++; const share = blue(k) / blue(k + 8 * P.w); assert.ok(share < 0.2 || share > 0.7, `${size}: ${i} ${j} is ${share} water`);   // (the wall eight rows down has crumbs of its own, and is deeper: bluer)
            // the ray through the pixel's middle: how high it is where the pool ends, against the water a ninth of a block down
            const y = (1 - (j + 0.5) / 90) * Math.tan(Math.PI / 6), high = 65.62 + ((y * Math.cos(p) - Math.sin(p)) / (Math.cos(p) + y * Math.sin(p))) * (size + 0.5) - (64 - 1 / 9);
            if (size > 14) assert.ok(share > 0.75, "a strip thinner than half a pixel is not drawn"); else { all++; if (share < 0.2 === high > 0) right++; if (share < 0.2) banks++; }
        }
    }
    assert.ok(banks > 200, `${banks} pixels of bank`); assert.ok(right > 0.95 * all, `${right} of ${all} where they belong`);
});

test("air: in a pool's corners the strip of bank is the rim's, not the block's that touches the corner only", () => {
    // a rim of sand one block wide whose corner blocks are grass; the ground behind is grass too
    const tint = { red: 0.573, green: 0.737, blue: 0.345 }, { world: w, adapter } = litWorld(DAY, { "minecraft:grass_block": tint }); w.fill(-30, 55, -30, 30, 63, 30, "grass_block").fill(-5, 60, 1, 5, 63, 9, "sand").fill(-4, 61, 2, 4, 63, 8, "water");
    for (const x of [-5, 5]) w.fill(x, 60, 9, x, 63, 9, "grass_block");
    const f = shot("rim", adapter, 3, { tod: 6000, yaw: 0, pitch: 25, reach: 96 }), P = aired(f, { ripple: 0 }), a = colours(P); let strip = 0;
    for (let k = 0; k < P.w * P.h; k++) if (watery(P, k)) { const [r, g, b] = a.slice(3 * k, 3 * k + 3); assert.ok(!(g > 1.1 * r && g > 1.1 * b), `green at ${k % P.w} ${(k / P.w) | 0}`); if (r > b) strip++; }
    assert.ok(strip > 60, `${strip} pixels of sand`);
    // only a whole block's side is a bank: not a fence's or a mob's that stands in the water, nor a thing's drawn in its cell
    const walls = [...new Set([...P.rec.sid])].filter((id) => { const v = P.rec.surfaces[id]; return v.kind === 2 && v.dir > 1 && v.plane === 9; }); assert.ok(walls.length > 0);
    for (const change of [{ plane: 9.0625 }, { part: OWNER }, { cell: [0, 63, 9] }]) {
        const Q = aired(f, { ripple: 0 }); for (const id of walls) Q.rec.surfaces[id] = { ...Q.rec.surfaces[id], ...change }; const b = colours(Q); let left = 0; for (let k = 0; k < Q.w * Q.h; k++) if (watery(Q, k) && walls.includes(Q.rec.sid[k]) && b[3 * k] > b[3 * k + 2]) left++;
        assert.equal(left, 0, `${JSON.stringify(change)}: ${left} pixels of bank`);
    }
    // a pixel of the strip behind whose water the capture struck nothing takes the wall the pixel below it saw, not the water
    const sky = P.rec.surfaces.findIndex((/** @type {any} */ v, /** @type {number} */ id) => id > 0 && v.kind === 0), at = [...Array(P.w * P.h).keys()].find((k) => watery(P, k) && watery(P, k + P.w) && P.rec.sid[k] === P.rec.sid[k + P.w] && a[3 * k] > a[3 * k + 2]), c = [0, 0, 0]; assert.ok(at && sky > 0);
    P.rec.sid[at] = sky; picturePixel(P, at % P.w, (at / P.w) | 0, c); assert.ok(c[0] > c[2], `${c}`);
});
