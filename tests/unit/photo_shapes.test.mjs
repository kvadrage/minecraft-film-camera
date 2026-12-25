// The drawn shapes of 0.3's photo (docs/v0.3-PLAN.md, section 3: raster, blocks, plants, mobs, compose): thin things, plants and mobs drawn over the ray picture.
// Every drawing there can be is made once here; the rest is how a picture is composed: what its surfaces say, what a step may take, what is let go at its end.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createFakeWorld } from "./fakeworld.mjs";
import { litWorld, run, shot } from "./photo_golden.mjs";
import { blockColor, blockIdsV1 } from "../../src/behavior_pack/scripts/data/block_colors_v1.js";
import { entityIdsV1 } from "../../src/behavior_pack/scripts/data/entity_colors_v1.js";
import { heatOf } from "../../src/behavior_pack/scripts/core/pixel.js";
import { settingOf } from "../../src/behavior_pack/scripts/core/photo/settings.js";
import { blockHeat, captureDone, captureResult, createCapture, stepCapture } from "../../src/behavior_pack/scripts/core/photo/capture.js";
import { filmSteps, openFilmSteps } from "../../src/behavior_pack/scripts/core/photo/film.js";
import { developSteps } from "../../src/behavior_pack/scripts/core/photo/draw.js";
import { frameGround, moreSoft, picturePixels, preparePicture, softPixels } from "../../src/behavior_pack/scripts/core/photo/picture.js";
import { enlargeRows, moreTables, startEnlarge } from "../../src/behavior_pack/scripts/core/photo/enlarge.js";
import { kindOf, statesOf } from "../../src/behavior_pack/scripts/core/photo/thin.js";
import { padTurn, shapeOf, thinHeat } from "../../src/behavior_pack/scripts/core/photo/blocks.js";
import { kept, plantOf } from "../../src/behavior_pack/scripts/core/photo/plants.js";
import { boxModel, mobModel } from "../../src/behavior_pack/scripts/core/photo/mobs.js";
import { BEST, CLONE, OWNER, calmed, createCompose, endCompose, painterOf, stepCompose } from "../../src/behavior_pack/scripts/core/photo/compose.js";
import * as patterns from "../../src/behavior_pack/scripts/core/photo/patterns.js";
import * as air from "../../src/behavior_pack/scripts/core/photo/air.js";

const IDS = blockIdsV1(), THIN = IDS.filter((id) => kindOf(id) !== null), FILMS = JSON.parse(fs.readFileSync(new URL("./fixtures/photo_v03.json", import.meta.url), "utf8")).films;
const filmOf = (/** @type {string} */ view) => FILMS.find((/** @type {any} */ f) => f.view === view);

// ---- the drawings ----
/** A drawing (raster.js bake): whole-numbered, five numbers a texel, colours 0 .. 1.6, cover and share 0 .. 1. */
function good(/** @type {any} */ tex) {
    if (!tex || !Number.isInteger(tex.w) || !Number.isInteger(tex.h) || tex.levels.length < 1) return false;
    return tex.levels.every((/** @type {any} */ l) => l.px.length === l.w * l.h * 5 && l.px.every((/** @type {number} */ v) => v >= 0 && v <= 1.6));
}
test("shapes: what is drawn as a shape of its own, by family", () => {
    /** @type {Record<string, number>} */ const n = {}; for (const id of IDS) { const k = kindOf(id)?.fam ?? "engine's box"; n[k] = (n[k] ?? 0) + 1; }
    assert.deepEqual(n, { "engine's box": 1180, plant: 53, glass: 35, pane: 34, wall: 32, door: 22, trap: 22, fence: 14, gate: 13, chest: 11, lantern: 10, bars: 9, chain: 9, torch: 6, rail: 4, film: 3, litter: 3, bamboo: 1, bed: 1, bell: 1, ladder: 1, vine: 1, lily: 1 });
});
test("shapes: every thin block in every state it can be given: finite places in and around its cell, whole pictures", () => {
    let drawings = 0, quads = 0;
    for (const id of THIN) { const k = /** @type {any} */ (kindOf(id)); if (k.fam === "plant") continue; let some = 0;
        for (let v = 0; v < (k.fam === "wall" ? 512 : 64); v++) {
            const s = shapeOf(k.fam, k.name, v); if (s === null) continue; drawings++; some++;
            // near: quads; far: quads too (a fence) or one upright picture turned to the eye (a torch)
            for (const q of [...(s.near ?? []), ...(Array.isArray(s.far) ? s.far : [])]) { quads++; if (![...q.q, ...q.a, ...q.b].every((x) => Number.isFinite(x) && x > -1.6 && x < 2.1) || !good(q.tex)) assert.fail(`${id} ${v}`); }
            if (s.far && !Array.isArray(s.far)) assert.ok(good(s.far.tex), `${id} ${v}: from afar`);
        }
        assert.ok(some > 0 || k.fam === "glass" || k.fam === "film", `${id}: never drawn`);
    }
    assert.deepEqual([drawings, quads], [29248, 268096]);
});
test("shapes: every plant in every state has something on its picture", () => {
    let n = 0;
    for (const id of THIN) { const k = /** @type {any} */ (kindOf(id)); if (k.fam !== "plant") continue; let some = 0;
        for (let v = 0; v < 16; v++) { const p = plantOf(k.name, statesOf(k.name, v), 12345 + v); if (p === null) continue; n++; some++; assert.ok(good(p.tex) && p.tex.levels[0].px.some((/** @type {number} */ x) => x > 0), `${id} ${v}`); }
        assert.ok(some > 0, `${id}: never drawn`);
    }
    assert.equal(n, 848);
});
test("shapes: every mob from all six sides, with a model or as a box", () => {
    let own = 0, parts = 0; const ids = entityIdsV1(); assert.equal(ids.length, 131);
    for (const id of ids) {
        const e = { type: id, min: { x: 0, y: 0, z: 0 }, max: { x: 0.9, y: 1.4, z: 0.9 }, yaw: 0, color: 0, albedo: 11 }, m = mobModel(e); if (m !== null) own++;
        for (const p of (m ?? boxModel(e)).parts) for (let d = 0; d < 6; d++) {
            parts++; const [x0, y0, z0, x1, y1, z1] = p.b, w = Math.max(1, Math.round(d < 4 ? x1 - x0 : z1 - z0)), h = Math.max(1, Math.round(d < 2 ? z1 - z0 : y1 - y0)); assert.ok(p.b.every(Number.isFinite), id); assert.ok(good(p.art(d, w, h)), `${id} face ${d}`);
        }
    }
    assert.deepEqual([own, parts], [38, 2604]);
});
test("shapes: a drawing is made once and kept, the oldest ones forgotten past a bound", () => {
    let made = 0; const make = () => ({ n: ++made }), a = kept("test 0", make); assert.equal(kept("test 0", make), a); assert.equal(made, 1);
    for (let n = 1; n < 1500; n++) kept("test " + n, make); assert.equal(made, 1500); assert.notEqual(kept("test 0", make), a, "forgotten and made again"); assert.equal(kept("test 1499", make).n, 1500, "the last ones stay");
    const [one, two] = [0, 1].map(() => { for (let n = 0; n < 1500; n++) kept(`more ${made} ${n}`, make); return plantOf("poppy", {}, 1); }); assert.notEqual(one?.tex, two?.tex); assert.deepEqual(one?.tex, two?.tex, "the same drawing");
});

// ---- cane ----
/** A texel of a picture as [red, green, blue] 0 .. 255, null where it is open. */
const texel = (/** @type {any} */ tex, /** @type {number} */ x, /** @type {number} */ y) => { const { w, px } = tex.levels[0], q = (y * w + x) * 5; return px[q + 3] > 0.5 ? [0, 1, 2].map((n) => Math.round(px[q + n] * 255)) : null; };
const line = (/** @type {any} */ tex, /** @type {number} */ y) => Array.from({ length: tex.w }, (_, x) => texel(tex, x, y));
/** How many stalks stand apart in a row, and the share of it they cover. */
function stalks(/** @type {any[]} */ row) { let n = 0, runs = 0; row.forEach((c, x) => { if (c === null) return; n++; if (x === 0 || row[x - 1] === null) runs++; }); return { share: n / row.length, runs }; }
const green = (/** @type {any} */ c) => (c === null ? 0 : c[1]);
test("cane: one drawing for every block of a column, whose stalks go on from its top row into the next block's bottom row", () => {
    const p = /** @type {any} */ (plantOf("reeds", {}, 0)); for (let hash = 0; hash < 16; hash++) for (const top of [true, false]) assert.equal(plantOf("reeds", { top, age: hash }, hash * 977)?.tex, p.tex);
    for (const tex of [p.tex, p.far()]) {
        assert.deepEqual([tex.w, tex.h], [16, 16]);
        // the stalks: the columns closed in every row, the uppermost too, so all canes end at one height
        const all = [...Array(16).keys()], shut = all.filter((x) => all.every((y) => texel(tex, x, y) !== null)); assert.deepEqual(shut, [1, 2, 5, 6, 9, 10, 13, 14]);
        // the joints come every eight rows, over the block's edge too
        for (const x of shut) for (let y = 0; y < 16; y++) assert.deepEqual(texel(tex, x, y), texel(tex, x, (y + 8) % 16), `${x} ${y}`);
    }
});
test("cane: near by a stalk is flat, its left half light and its right half dark; a light band over each dark joint, leaves at the joints", () => {
    const { tex } = /** @type {any} */ (plantOf("reeds", {}, 0)); const heights = new Set(); let leaves = 0;
    for (let y = 0; y < 16; y++) { const r = line(tex, y), q = stalks(r); assert.equal(q.runs, 4, `row ${y}: a leaf closes no gap`); for (const x of [0, 3, 4, 7, 8, 11, 12, 15]) if (r[x] !== null) leaves++; for (const x of [1, 5, 9, 13]) assert.ok(green(r[x]) > 1.2 * green(r[x + 1]), `row ${y}, stalk ${x}`); }
    assert.equal(leaves, 16, "a leaf two texels high at each of the eight joints");
    for (const x of [1, 5, 9, 13]) for (const e of [0, 1]) {
        const g = [...Array(8).keys()].map((y) => green(texel(tex, x + e, y))), joint = g.indexOf(Math.min(...g)), above = g.indexOf(Math.max(...g)); assert.equal(above, (joint + 1) % 8, `stalk ${x}`); assert.equal(new Set(g).size, 3); heights.add(joint);
    }
    assert.equal(heights.size, 4, "each stalk has its joints at a height of its own");
});
test("cane: from afar no leaves, and never a closed wall: half of each row is open, and of a block of a few pixels every third column", () => {
    const p = /** @type {any} */ (plantOf("reeds", {}, 0)), far = p.far(); for (let y = 0; y < 16; y++) assert.deepEqual(stalks(line(far, y)), { share: 0.5, runs: 4 });
    for (let n = 2; n <= 8; n++) { const t = p.threads(n); assert.equal(t.w, n); for (let y = 0; y < t.h; y++) { const r = line(t, y); r.forEach((c, x) => assert.equal(c === null, x % 3 === 2, `${n}: ${x}`)); for (let x = 0; x + 1 < n; x += 3) assert.ok(green(r[x]) > 1.2 * green(r[x + 1])); } }
});

// ---- grass on grass ----
test("calm: a lone light or dark pixel of grass takes the nearest tone around it; blades, pairs and what stands beside other things stay", () => {
    const w = 9, field = () => new Float32Array(9 * 7).fill(1), at = (/** @type {number} */ x, /** @type {number} */ y) => y * w + x, put = (/** @type {[number, number, number][]} */ ...q) => { const t = field(); for (const [x, y, v] of q) t[at(x, y)] = v; return t; };
    const is = (/** @type {Float32Array} */ t, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ v, /** @type {string} */ what) => assert.ok(Math.abs(calmed(t, at(x, y), w) - v) < 1e-6, `${what}: ${calmed(t, at(x, y), w)}`);
    is(put([4, 3, 0.6]), 4, 3, 1, "a dark speck"); is(put([4, 3, 1.4]), 4, 3, 1, "a light speck"); is(put([4, 2, 0.6], [4, 3, 0.6], [4, 4, 0.6]), 4, 3, 0.6, "a blade"); is(put([4, 3, 0.6], [5, 4, 0.6]), 4, 3, 0.6, "a slanted pair");
    is(put([4, 3, 0.6], [5, 3, 0.8]), 4, 3, 0.8, "the darkest end of a blade"); const t = field().fill(-1); t[at(4, 3)] = 0.7; is(t, 4, 3, 0.7, "no grass around it"); is(put([4, 3, 1]), 4, 3, 1, "the lawn");
    let seed = 7, moved = 0; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let n = 0; n < 4000; n++) {
        const f = new Float32Array(9).map(() => (rnd() < 0.2 ? -1 : 0.5 + rnd())), v = (f[4] = 0.5 + rnd()), r = [...f].filter((u, i) => i !== 4 && u >= 0), lo = Math.min(...r), hi = Math.max(...r), own = f[4], q = calmed(f, 4, 3), want = r.length === 0 ? own : own > 1 ? (own > hi ? hi : own) : own < lo ? lo : own;
        assert.ok(Math.abs(q - want) < 1e-6, `${q} for ${want}: ${[...f]}`); if (Math.abs(q - v) > 1e-6) moved++;
    }
    assert.ok(moved > 200, String(moved));
});

// ---- a picture composed ----
/** A film's picture as draw.js makes it, its state kept. `before`: called when it is composed and before its pixels are painted. */
function picture(/** @type {any} */ f, /** @type {any} */ options = BEST, /** @type {(P: any, S: any) => void} */ before = () => {}, /** @type {readonly number[]} */ size = [240, 180]) {
    const film = /** @type {any} */ (run(openFilmSteps(f.px, f.h))), ground = frameGround(film, f.h); let frame = film, hd = f.h;
    if (size[0] !== f.h.w) { const E = startEnlarge(film, f.h, size[0], size[1]); while (moreTables(E)); enlargeRows(E, 0, size[1]); frame = E.out; hd = E.header; }
    const P = preparePicture(frame, hd, { surfaces: { ...patterns }, shapes: { painterOf }, air: { ...air } }, { ground, air: /** @type {any} */ (settingOf(f.h.set)).air }); while (moreSoft(P)); run(air.blendSteps(P));
    const S = createCompose(P, film.cells, film.beasts, options); let steps = 0; while (stepCompose(S)) steps++; before(P, S);
    const codes = new Uint16Array(P.w * P.h); picturePixels(P, codes, 0, codes.length); softPixels(P, codes, 0, codes.length);
    return { film, frame, P, S, codes, steps };
}

// ---- plants in a picture ----
const GRASS_TINT = { "minecraft:grass_block": { red: 0.573, green: 0.737, blue: 0.345 }, "minecraft:reeds": undefined };
/** A lawn with things on it, looked at from (0.5, 65.62, 0.5): the picture's drawing. */
function lawn(/** @type {[string, number, number, number][]} */ things, /** @type {number} */ yaw, pitch = 0, ground = 63) {
    const { world, adapter } = litWorld(() => ({ L: 15, S: 15 }), GRASS_TINT); world.fill(-60, ground, -60, 60, ground, 60, "grass_block"); for (const [id, x, y, z] of things) world.set(x, y, z, id);
    return picture(shot("lawn", adapter, 3, { tod: 6000, yaw, pitch, reach: 108 }));
}
/** What the pixels of one type of things show: per row a list of [column, red, green, depth]. */
function drawn(/** @type {any} */ S, /** @type {string} */ type) {
    const { A, R, G, Z, own, w, touched } = S.C, rows = new Map();
    for (const k of new Set(touched)) { if (A[k] === 0 || S.owners[own[k]]?.type !== type) continue; assert.equal(A[k], 1, "a pixel shows one texel or none"); const j = Math.floor(k / w); if (!rows.has(j)) rows.set(j, []); rows.get(j).push([k % w, R[k], G[k], Z[k]]); }
    for (const r of rows.values()) r.sort((/** @type {number[]} */ a, /** @type {number[]} */ b) => a[0] - b[0]); return rows;
}
test("cane in a picture: from every side the light half of a stalk is on the left, and a stalk keeps its place through a column", () => {
    for (const [x, z, yaw] of [[0, 5, 0], [-5, 0, 90], [0, -5, 180], [5, 0, -90], [3, 4, -40], [-4, 3, 50]]) {
        const { S } = lawn([64, 65, 66].map((y) => /** @type {[string, number, number, number]} */ (["minecraft:reeds", x, y, z])), yaw), rows = drawn(S, "minecraft:reeds"); let right = 0, wrong = 0; assert.ok(rows.size > 60);
        const at = new Map();
        for (const r of rows.values()) for (let n = 0; n < r.length; n++) {
            const [i, red, g, d] = r[n]; if (red < 0.53 * g) continue;   // a leaf
            at.set(i, (at.get(i) ?? 0) + 1); if (n === 0 || r[n - 1][0] !== i - 1 || r[n - 1][1] < 0.53 * r[n - 1][2] || Math.abs(r[n - 1][3] - d) > 0.06) continue;   // the other sheet
            if (r[n - 1][2] > 1.15 * g) right++; else if (g > 1.15 * r[n - 1][2]) wrong++;
        }
        assert.ok(right > 100 && wrong <= 0.05 * right, `${x} ${z}: ${right} light-dark, ${wrong} dark-light`);
        // a column of pixels is stalk nearly all the way down or not at all
        const part = [...at.values()].filter((n) => n < 0.8 * rows.size).length; assert.ok(part <= 0.34 * at.size, `${x} ${z}: ${part} of ${at.size} columns with a part of a stalk`);
        endCompose(S);
    }
});
test("cane in a picture: a far stand is stripes with room between them, as high as it is, not one green block", () => {
    const { S } = lawn([-2, -1, 0, 1, 2].flatMap((x) => [64, 65, 66].map((y) => /** @type {[string, number, number, number]} */ (["minecraft:reeds", x, y, 30]))), 0), rows = [...drawn(S, "minecraft:reeds").values()]; endCompose(S); assert.ok(rows.length >= 14);
    for (const r of rows) { const across = r[r.length - 1][0] - r[0][0] + 1; assert.ok(across >= 24 && r.length <= 0.8 * across, `${r.length} of ${across}`); assert.ok(r.filter((q, n) => n > 0 && r[n - 1][0] === q[0] - 1 && r[n - 1][2] === q[2]).length <= 0.2 * r.length, "one tone beside itself"); }
});
test("cane in a picture: from some seven blocks on the sheet seen more from its edge is darker, the gaps between the stalks; close by, and seen along the other sheet, there is no such tone", () => {
    const greens = (/** @type {number} */ x, /** @type {number} */ z, /** @type {number} */ yaw) => { const { S } = lawn([64, 65, 66].map((y) => /** @type {[string, number, number, number]} */ (["minecraft:reeds", x, y, z])), yaw), g = [...drawn(S, "minecraft:reeds").values()].flat().map((q) => q[2]); endCompose(S); return g; };
    const near = greens(1, 4, -15), least = Math.min(...near), dark = (/** @type {number[]} */ g) => g.filter((v) => v < 0.85 * least).length / g.length;
    for (const [x, z, yaw] of [[1, 13, -5], [-1, 13, 5], [13, 2, -80]]) { const k = dark(greens(x, z, yaw)); assert.ok(k > 0.12 && k < 0.5, `${x} ${z}: ${k}`); }
    assert.equal(dark(greens(9, 9, -45)), 0);
});
test("plants in a picture: far ones too show their own texels, none mixed with the open ones beside it", () => {
    const { S } = lawn([["minecraft:poppy", 0, 64, 20], ["minecraft:short_grass", -3, 64, 14], ["minecraft:tall_grass", 3, 64, 30], ["minecraft:wheat", 5, 64, 24]], 0); let n = 0;
    for (const t of ["poppy", "short_grass", "tall_grass", "wheat"]) { const r = drawn(S, "minecraft:" + t); assert.ok(r.size > 0, t); n += r.size; } endCompose(S); assert.ok(n > 20);
});
test("lily pad: dark green with a darker rim, its notch turned by its place", () => {
    const { tex } = /** @type {any} */ (shapeOf("lily", "waterlily", 0)).near[0], rim = texel(tex, 0, 7), leaf = texel(tex, 7, 5); assert.ok(rim && leaf && leaf[1] < 80 && leaf[1] > 2 * leaf[0] && rim[1] < 0.7 * leaf[1], `${leaf} ${rim}`);
    assert.equal(new Set(Array.from({ length: 256 }, (_, k) => (texel(tex, k % 16, k >> 4) ?? []).join())).size, 3, "one tone, its rim, nothing");
    // the two pads of the recorded pond, as the game's screen shows them
    assert.deepEqual([padTurn(-691, 64, 544), padTurn(-689, 64, 542)], [3, 0]);
    const n = [0, 0, 0, 0]; for (let x = -20; x < 20; x++) for (let z = -20; z < 20; z++) n[padTurn(x, 62, z)]++; assert.ok(Math.min(...n) > 300, `${n}`);
    // from above: of four places around its middle the one its notch is turned to is open
    const pads = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((z) => /** @type {[string, number, number, number]} */ (["minecraft:waterlily", x, 60, z]))), { S } = lawn(pads, 0, 89.9, 59), C = S.C, seen = new Set();
    for (const [, x, y, z] of pads) {
        const open = [[0, -0.3], [0.3, 0], [0, 0.3], [-0.3, 0]].map(([dx, dz]) => {
            const X = x + 0.5 + dx - C.ex, Y = y + 0.02 - C.ey, Z = z + 0.5 + dz - C.ez; let best = 9, at = 0;
            for (let k = 0; k < C.n; k++) { const i = k % C.w, j = (k - i) / C.w, t = Y / (C.vy + i * C.iy + j * C.jy), d = Math.abs(t * (C.vx + i * C.ix + j * C.jx) - X) + Math.abs(t * (C.vz + i * C.iz + j * C.jz) - Z); if (d < best) { best = d; at = k; } }
            return C.A[at] === 0;
        });
        assert.deepEqual(open, [0, 1, 2, 3].map((d) => d === padTurn(x, y, z)), `${x} ${z}`); seen.add(padTurn(x, y, z));
    }
    endCompose(S); assert.equal(seen.size, 4, "every turn was looked at");
});

test("heat: a thin thing has the heat the capture gives a block of its type, for every one there is", () => {
    /** @type {Record<number, number>} */ const n = {};
    for (const id of THIN) { const k = /** @type {any} */ (kindOf(id)), h = thinHeat(k.fam, k.name); assert.equal(h, blockHeat(id, blockColor(id)), id); n[h] = (n[h] ?? 0) + 1; }
    assert.deepEqual(Object.keys(n), ["2", "3", "5"]); for (const [id, h] of /** @type {[string, number][]} */ ([["poppy", 3], ["reeds", 3], ["vine", 3], ["torch", 5], ["lantern", 5], ["oak_fence", 2], ["web", 2], ["pointed_dripstone", 2], ["chest", 2]])) { const k = /** @type {any} */ (kindOf("minecraft:" + id)); assert.equal(thinHeat(k.fam, k.name), h, id); }
});
test("heat: in a composed picture every drawn thing's surfaces and words say it: plants 3, torches 5, mobs 4, the rest 2", () => {
    const seen = new Map();
    for (const f of FILMS) {
        const { P, S } = picture(f), { sid, surfaces } = P.rec; let of = 0;
        for (let k = 0; k < sid.length; k++) {
            const s = surfaces[sid[k]]; if (s.part !== OWNER || sid[k] < S.n0) continue; of++;
            const want = s.kind === 3 ? 4 : blockHeat(s.type, blockColor(s.type)), q = heatOf(P.words[k]); if (s.heat !== want || q !== want) assert.fail(`${f.view} ${s.type}: surface ${s.heat}, word ${q}, not ${want}`); seen.set(want, (seen.get(want) ?? 0) + 1);
        }
        assert.ok(of > 0 || S.found.length === 0, f.view); endCompose(S);
    }
    for (const h of [2, 3, 4, 5]) assert.ok(seen.get(h) > 200, `heat ${h}: ${seen.get(h)} pixels`);
});

test("compose: the frame's own tables stay as they were; the picture works on copies", () => {
    for (const view of ["f", "plants", "made"]) {
        const f = filmOf(view), fresh = /** @type {any} */ (run(openFilmSteps(f.px, f.h))), { film, P, S } = picture(f, BEST, undefined, [f.h.w, f.h.h]);
        assert.notEqual(P.words, film.words); assert.ok(P.words.some((/** @type {number} */ v, /** @type {number} */ k) => v !== film.words[k]), "something is drawn");
        assert.deepEqual(film.words, fresh.words, view); assert.deepEqual(film.rec.sid, fresh.rec.sid, view); assert.deepEqual(film.rec.light, fresh.rec.light, view); assert.deepEqual(film.rec.over, fresh.rec.over, view); assert.equal(film.rec.surfaces.length, fresh.rec.surfaces.length, view); assert.equal(S.n0, fresh.rec.surfaces.length);
    }
});
test("compose: options: nothing farther than `far`, no mobs, no shadows", () => {
    assert.deepEqual({ ...BEST }, { far: 96, mobs: true, shadows: true, deep: Infinity });
    const kinds = (/** @type {any} */ o) => {
        const { P, S } = picture(filmOf("made"), o), of = (/** @type {number} */ part, /** @type {number} */ kind) => P.rec.surfaces.slice(S.n0).filter((/** @type {any} */ s) => s.part === part && (kind === 0 || s.kind === kind)).length;
        return { things: of(OWNER, 2), mobs: of(OWNER, 3), clones: of(CLONE, 0), shade: S.C.shade ? S.C.shade.filter((/** @type {number} */ v) => v > 0).length : 0 };
    };
    const all = kinds(BEST), still = kinds({ ...BEST, mobs: false }), none = kinds({ ...BEST, far: 0, mobs: false });
    assert.ok(all.things > 0 && all.mobs > 0 && all.clones > 0 && all.shade > 20, JSON.stringify(all)); assert.deepEqual([still.mobs, still.shade], [0, 0]); assert.ok(still.things > 0);
    assert.equal(kinds({ ...BEST, shadows: false }).shade, 0); assert.equal(none.things + none.mobs, 0, JSON.stringify(none));
});
test("compose: at its end a picture lets its drawing go: no surface holds it, nothing points back at itself, and it still paints", () => {
    for (const view of ["f", "made", "street"]) {
        const { P, S, codes } = picture(filmOf(view)), C = S.C, own = P.rec.surfaces.slice(S.n0); assert.ok(own.some((/** @type {any} */ s) => s.S === S), "while it is painted a surface knows its drawing");
        endCompose(S); P.p.frame = null; assert.ok(codes.some((v) => v > 0)); assert.ok(S.P === null && S.C === null, "its own references gone");
        // from the state the caller keeps, every way: the canvas is out of reach, and no way leads back
        const state = new Map(); let rings = 0, canvas = 0; const walk = (/** @type {any} */ o) => {
            if (o === null || typeof o !== "object" || state.get(o) === 2) return; if (o === C || o === C.A || o === C.R) canvas++; if (ArrayBuffer.isView(o)) return; if (state.get(o) === 1) { rings++; return; }
            state.set(o, 1); for (const v of o instanceof Map ? [...o.keys(), ...o.values()] : o instanceof Set ? o : Object.values(o)) walk(v); state.set(o, 2);
        };
        walk(P); assert.ok(state.size > 100); assert.deepEqual([rings, canvas], [0, 0], view);
    }
});

test("compose: no step of a picture makes more than 200 KB of tables: a megabyte at once took the server 4 to 16 ms", () => {
    const real = [Float32Array, Float64Array, Uint8Array, Uint16Array, Uint32Array, Int32Array, Int16Array, Int8Array], g = /** @type {any} */ (globalThis); let made = 0, most = 0, all = 0;
    for (const T of real) g[T.name] = new Proxy(T, { construct(t, a, n) { const q = Reflect.construct(t, a, n === g[T.name] ? t : n); if (!(a[0] instanceof ArrayBuffer)) made += q.byteLength; return q; } });
    try { for (const view of ["f", "made", "street"]) { const f = filmOf(view), it = developSteps(f.px, f.h, "color"); for (let n = 0; ; n++) { made = 0; const q = it.next(); if (n > 0) most = Math.max(most, made); all += made; if (q.done) { assert.ok(q.value); break; } } } } finally { for (const T of real) g[T.name] = T; }
    assert.ok(all > 3e6 && most > 1e5, `${all} B, at most ${most} B a step`); assert.ok(most <= 200000, `${most} B in one step`);
});

/**
 * How often a picture's pixels ask for a name: the reads of its surfaces' `type`, and every use of a text by the script (its methods, a pattern tried on it, a
 * table asked by it). A test of names in every pixel costs an engine without JIT more than the drawing: names are asked of the TABLE of surfaces, once each.
 */
function namesAsked(/** @type {any} */ P, /** @type {() => void} */ work) {
    let n = 0; const undo = []; const count = (/** @type {any} */ o, /** @type {string} */ key, /** @type {(t: any, a: any[]) => boolean} */ is) => { const f = o[key]; o[key] = function (/** @type {any[]} */ ...a) { if (is(this, a)) n++; return Reflect.apply(f, this, a); }; undo.push(() => { o[key] = f; }); };
    for (const s of P.rec.surfaces) { const type = s.type; Object.defineProperty(s, "type", { configurable: true, enumerable: true, get() { n++; return type; }, set(v) { Object.defineProperty(s, "type", { value: v, configurable: true, enumerable: true, writable: true }); } }); undo.push(() => Object.defineProperty(s, "type", { value: type, configurable: true, enumerable: true, writable: true })); }
    for (const key of ["startsWith", "endsWith", "includes", "indexOf", "slice", "split", "replace", "match", "charCodeAt", "substring"]) count(String.prototype, key, () => true);
    count(RegExp.prototype, "exec", () => true); count(RegExp.prototype, "test", () => true); count(Map.prototype, "get", (_, a) => typeof a[0] === "string"); count(Set.prototype, "has", (_, a) => typeof a[0] === "string");
    try { work(); } finally { for (const f of undo.reverse()) f(); } return n;
}
test("a picture's pixels are painted without asking for names: the table of surfaces is asked, not 43,200 pixels", () => {
    for (const view of ["f", "forest", "made"]) {
        const f = filmOf(view), film = /** @type {any} */ (run(openFilmSteps(f.px, f.h))), E = startEnlarge(film, f.h, 240, 180); while (moreTables(E)); enlargeRows(E, 0, 180);
        endCompose(picture(f).S);   // its tiles, painters and drawings are made: that happens once in the script's life
        const P = preparePicture(E.out, E.header, { surfaces: { ...patterns }, shapes: { painterOf }, air: { ...air } }, { ground: frameGround(film, f.h), air: /** @type {any} */ (settingOf(f.h.set)).air }); while (moreSoft(P)); run(air.blendSteps(P));
        const S = createCompose(P, film.cells, film.beasts), cells = film.cells.length + film.beasts.length; let more = true; assert.ok(cells > 0);
        // choosing and drawing: every sixteenth pixel is asked for the lawn's tint, each thing some thirty times for its kind and its drawing; from then on the pixels
        const one = namesAsked(P, () => { do more = stepCompose(S); while (more && (S.order.length === 0 || S.at < S.order.length)); }); assert.ok(one <= P.words.length / 16 + 40 * cells, `${view}: drawing asks ${one} times for ${cells} things`);
        const rest = namesAsked(P, () => { while (stepCompose(S)); }), things = P.rec.surfaces.length; assert.ok(S.C.touched.length > 10 * S.clones.size); assert.ok(rest <= 2 * S.clones.size, `${view}: ${S.C.touched.length} drawn pixels ask ${rest} times`);
        const codes = new Uint16Array(P.w * P.h), two = namesAsked(P, () => { picturePixels(P, codes, 0, codes.length); softPixels(P, codes, 0, codes.length); }); endCompose(S);
        assert.ok(two <= 15 * things && two < codes.length / 2, `${view}: painting asks ${two} times for ${things} surfaces`);
    }
});

// ---- all blocks ----
test("every one of the 1,466 blocks in a photo, with states unknown, at random and refused: a film, a picture, codes the viewer has a glyph for", () => {
    const PER = 40, sky = { dim: "minecraft:overworld", biome: "minecraft:plains", tod: 6000, wx: "clear", uw: 0 }, yaw = 0, pitch = 38, eye = [0.5, 7.2, -2.5], vfov = 60, set = /** @type {any} */ (settingOf(3)), [w, h] = set.rays;
    let seed = 1; const rnd = (/** @type {number} */ n) => { seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0; return (seed >>> 8) % n; }, VALUES = [true, false, 0, 1, 2, 3, 7, 15, "north", "east", "up", "top", "bottom", "inner_left", "side", "x", "", undefined, null, -1, 99];
    const tints = { "minecraft:grass_block": { red: 0.573, green: 0.737, blue: 0.345 }, "minecraft:oak_leaves": { red: 0.25, green: 0.361, blue: 0.098 }, "minecraft:water": { red: 0.118, green: 0.355, blue: 0.961 } }, met = new Set(); let photos = 0;
    for (const [how, state] of Object.entries({ unknown: () => undefined, random: () => VALUES[rnd(VALUES.length)], refused: () => { throw new Error("no such state"); } })) for (let n = 0; n < IDS.length; n += PER) {
        const world = createFakeWorld({ tints }), here = IDS.slice(n, n + PER); world.fill(-14, -1, -6, 14, -1, 26, "grass_block"); here.forEach((id, i) => world.set(7 - 2 * (i % 8), 0, 12 - 2 * Math.floor(i / 8), id));
        const typeOf = (/** @type {any} */ l) => world.get(l.x, l.y, l.z) ?? "minecraft:air", adapter = Object.assign(Object.create(world), { blockAt: (/** @type {any} */ l) => ({ typeId: typeOf(l), getState: state }), blockState: state, tintAt: (/** @type {any} */ l) => ({ typeId: typeOf(l) }) });
        const job = createCapture({ origin: { x: eye[0], y: eye[1], z: eye[2] }, yaw, pitch, vfov, w, h, air: set.air, maxReach: 108, heightRange: { min: -64, max: 320 }, sky: { ...sky, yaw, pitch }, entities: [], plantPass: true, mobModels: true, adaptive: true, ownBlocks: true, biomeTints: true, materials: true }, adapter);
        while (!captureDone(job)) stepCapture(job, 1); const label = `${how}, ${here[0]} ... ${here[here.length - 1]}`;
        const header = { v: 1, w, h, pal: 1, mode: "plain", zoom: 1, vfov, tele: 0, ...sky, day: 0, moon: 0, eye, yaw, pitch, by: "Photographer", byId: "-1", at: 0, tick: 0, reach: 108, top: [], mobs: [], who: [], ms: 0, av: 1, set: 3 };
        const px = run(filmSteps(header, captureResult(job))), film = /** @type {any} */ (run(openFilmSteps(px, header))), p = run(developSteps(px, header, "color", how === "unknown" ? undefined : [w, h])); assert.ok(film && p, label); photos++;
        for (const s of film.rec.surfaces) met.add(s.type); for (const c of film.cells) met.add(c.type); const bad = p.codes.findIndex((q) => q >= 5888 || (q >= 4864 && q <= 5119)); assert.equal(bad, -1, `${label}: code ${p.codes[bad]} at ${bad}`);
    }
    const missing = IDS.filter((id) => !met.has(id)); assert.equal(photos, 111); 
    // what no ray meets there: the unseen, a trip wire, and the panes a ray misses on their edge
    assert.deepEqual(missing.filter((id) => !/:(air|barrier|structure_void|trip_wire|iron_bars|light_block_\d+|(hard_)?\w+_pane)$/.test(id)), []);
});
