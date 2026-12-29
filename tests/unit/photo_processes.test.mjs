// The darkroom's other processes over 0.3's drawing (docs/v0.3-PLAN.md, section 5): black and white in 65 greys, night, infrared, negatives. What each picture
// is, pixel by pixel, the goldens hold (photo_golden.test.mjs); here is what a process promises, whatever the patterns become.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { litWorld, pictureOf, run, shot } from "./photo_golden.mjs";
import * as cap from "../../src/behavior_pack/scripts/core/capture_plan.js";
import * as dev from "../../src/behavior_pack/scripts/core/develop.js";
import * as px from "../../src/behavior_pack/scripts/core/pixel.js";
import * as air from "../../src/behavior_pack/scripts/core/photo/air.js";
import { createCompose, endCompose, stepCompose } from "../../src/behavior_pack/scripts/core/photo/compose.js";
import { enlargeRows, moreTables, startEnlarge } from "../../src/behavior_pack/scripts/core/photo/enlarge.js";
import { openFilmSteps } from "../../src/behavior_pack/scripts/core/photo/film.js";
import { codeOf, codeRgb, labOf } from "../../src/behavior_pack/scripts/core/photo/palette.js";
import * as patterns from "../../src/behavior_pack/scripts/core/photo/patterns.js";
import { frameGround, picturePixel, preparePicture } from "../../src/behavior_pack/scripts/core/photo/picture.js";
import { GREENS, NEGATIVE, offSky, onGreens, PROCESSES } from "../../src/behavior_pack/scripts/core/photo/processes.js";
import { SETTINGS, settingOf } from "../../src/behavior_pack/scripts/core/photo/settings.js";

/** @type {{ films: { view: string, h: any, px: string }[] }} */
const FIXTURE = JSON.parse(fs.readFileSync(new URL("./fixtures/photo_v03.json", import.meta.url), "utf8"));
const film = (/** @type {string} */ v) => /** @type {{ view: string, h: any, px: string }} */ (FIXTURE.films.find((f) => f.view === v));
const v3 = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => ({ x, y, z });
const bright = (/** @type {number} */ code) => { const [r, g, b] = codeRgb(code); return 0.299 * r + 0.587 * g + 0.114 * b; };
/** The picture's state before a pixel is painted: the film's frame enlarged, and prepared for a process. */
function prepared(/** @type {{ h: any, px: string }} */ f, /** @type {[number, number]} */ [w, h], /** @type {string} */ process) {
    const open = run(openFilmSteps(f.px, f.h)); let frame = open, header = f.h;
    if (w !== f.h.w) { const E = startEnlarge(open, f.h, w, h); while (moreTables(E)); enlargeRows(E, 0, h); frame = E.out; header = E.header; }
    const P = preparePicture(frame, header, { surfaces: { ...patterns }, air: PROCESSES[process].air }, { ground: frameGround(open, f.h), air: /** @type {any} */ (settingOf(f.h.set)).air });
    return { P, frame, open };
}
/** The pixel words an infrared picture is made from: after the thin things and the mobs have joined them. */
function composed(/** @type {{ h: any, px: string }} */ f, /** @type {[number, number]} */ size) {
    const { P, frame, open } = prepared(f, size, "ir"), before = Uint32Array.from(frame.words, (w) => w >>> 0), S = createCompose(P, open.cells, open.beasts); while (stepCompose(S));
    const after = Uint32Array.from(P.words, (/** @type {number} */ w) => w >>> 0); endCompose(S); return { before, after, pix: P.pix };
}
const HEAT = [px.HEAT_NONE, px.HEAT_COLD, px.HEAT_AMBIENT, px.HEAT_ORGANIC, px.HEAT_BODY, px.HEAT_LIGHT, px.HEAT_HOT];
const word = (/** @type {{ kind?: number, heat?: number, dc: number, flags?: number }} */ { kind = px.KIND_BLOCK, heat = px.HEAT_AMBIENT, dc, flags = 0 }) => ((kind << 30) | (heat << 11) | (dc << 4) | flags) >>> 0;
const IR = dev.prepareDevelop(film("f").h, "ir"), today = (/** @type {number} */ w) => dev.developPixel(IR, w, 0, 0, [0, 0, 0]);
/** The infrared codes of made-up words, 120 wide. */
function heat(/** @type {(i: number, j: number) => number} */ of, w = 120, h = 90, pix = 0.0064) {
    const words = Uint32Array.from({ length: w * h }, (_, k) => of(k % w, Math.floor(k / w))), codes = new Uint16Array(w * h); run(/** @type {any} */ (PROCESSES.ir.heat)({ w, h, words, pix }, codes)); return { words, codes };
}

// ---- black and white ----
test("black and white: the grey of the finished colour's luma, in steps of four, on the greys' page", () => {
    const code = (/** @type {number[]} */ c) => PROCESSES.bw.air.code({}, c, 0, 0);
    assert.deepEqual([[0, 0, 0], [1, 1, 1], [0.5, 0.5, 0.5], [1, 0, 0], [0, 1, 0], [0, 0, 1], [6 / 255, 6 / 255, 6 / 255], [5 / 255, 5 / 255, 5 / 255]].map(code), [4096, 4351, 4096 + 128, 4096 + 76, 4096 + 152, 4096 + 28, 4096 + 8, 4096 + 4]);
    const all = new Set(Array.from({ length: 2551 }, (_, n) => code([n / 2550, n / 2550, n / 2550]))); assert.equal(all.size, 65);
    for (const v of ["f", "sunset", "made"]) { const seen = new Set(pictureOf(film(v), [240, 180], "bw").codes); assert.ok(seen.size > 25, v); for (const c of seen) assert.ok(all.has(c), `${v} ${c}`); }
});

// ---- negatives ----
test("negative: the nearest code of what is left of white, 160x120 with the cheaper air whatever the setting", () => {
    const P = { state: { T: [0, 0, 0] } }, code = (/** @type {number[]} */ c) => PROCESSES.negative.air.code(P, c, 0, 0);
    for (const c of [[0, 0, 0], [1, 1, 1], [0.2, 0.5, 0.9], [0.33, 0.41, 0.2]]) { const kept = c.slice(); assert.equal(code(c), codeOf(c.map((x) => 1 - x))); assert.deepEqual(c, kept, "the finished colour is not written on"); }
    assert.deepEqual(NEGATIVE, { size: [160, 120], air: SETTINGS.cheaper.air }); assert.equal(PROCESSES.negative.size, NEGATIVE.size); assert.equal(PROCESSES.negative.light, NEGATIVE.air);
    for (const v of ["torches", "f", "pond"]) { const p = pictureOf(film(v), /** @type {any} */ (undefined), "negative"); assert.deepEqual([p.w, p.h, p.codes.length], [160, 120, 19200], v); }
    // the air is told that a negative's colours are turned over, and only a negative's: what it draws in the table's own tones (the grain of a bed under water) would be specks of another colour there
    for (const p of Object.keys(PROCESSES)) assert.equal(prepared(film("pond"), [160, 120], p).P.state.inverse, p === "negative", p);
});
test("negative: dark where the picture is light, over whole views", () => {
    for (const v of ["f", "k", "shore"]) {
        const a = pictureOf(film(v), [160, 120], "color").codes, b = pictureOf(film(v), [160, 120], "negative").codes; let off = 0;
        for (let k = 0; k < a.length; k++) { const p = codeRgb(a[k]), n = codeRgb(b[k]); off += Math.abs(p[0] + n[0] - 255) + Math.abs(p[1] + n[1] - 255) + Math.abs(p[2] + n[2] - 255); }
        assert.ok(off / a.length / 3 < 16, `${v}: the two add up to white, ${(off / a.length / 3).toFixed(1)} off`);
    }
});

// ---- night ----
test("night: the light table is 0.2.1's night brightness, one number in all three channels", () => {
    const { P } = prepared(film("pond"), [120, 90], "night"), out = [0, 0, 0], s = { kind: 2, type: "minecraft:stone", dir: 0, plane: 64, part: 0 }, at = { i: 0, j: 0, u: 0.5, v: 0.5, foot: 0, t: 5 };
    P.plane = null;
    for (let L = 0; L < 16; L++) { PROCESSES.night.air.factors(P, s, at, (L << 4) | L, out); assert.deepEqual(out, Array(3).fill(dev.nightBrightness(L, false)), `level ${L}`); }
    for (const [L, S] of [[14, 0], [9, 4], [15, 11]]) { PROCESSES.night.air.factors(P, s, at, (L << 4) | S, out); assert.deepEqual(out, Array(3).fill(dev.nightBrightness(L, false)), `a torch's ${L} over the sky's ${S}`); }
});
test("night: it sees in the dark, and all of it lies on the green ramp", () => {
    const { world: w, adapter } = litWorld(() => ({ L: 0, S: 0 }), {}); w.fill(-24, 60, -2, 24, 63, 30, "stone").fill(-24, 64, 12, 24, 90, 12, "stone");
    const cave = shot("cave", adapter, 3, { tod: 18000, yaw: 0, pitch: 4, reach: 96 }), mean = (/** @type {"color" | "night"} */ p) => { const c = pictureOf(cave, [120, 90], p).codes; let s = 0; for (const x of c) s += bright(x); return s / c.length; };
    assert.ok(mean("color") < 12, `by eye ${mean("color")}`); assert.ok(mean("night") > 2.5 * mean("color"), `by night vision ${mean("night")}`);
    const ramp = new Set(), o = [0, 0, 0]; for (let n = 0; n <= 20000; n++) { dev.rampColor(dev.NIGHT_RAMP, n / 20000, o); ramp.add(codeOf(o)); }
    for (const v of ["j", "k", "made", "shore"]) for (const c of new Set(pictureOf(film(v), [240, 180], "night").codes)) assert.ok(ramp.has(c), `${v} ${c}`);
});
test("night: one green for every step of lightness the eye sees, each beginning halfway from the last: no two of one lightness", () => {
    const L = GREENS.map(([, code]) => { const [r, g, b] = codeRgb(code); return labOf(r, g, b)[0]; }), o = [0, 0, 0], light = (/** @type {number} */ y) => { dev.rampColor(dev.NIGHT_RAMP, y, o); return labOf(o[0] * 255, o[1] * 255, o[2] * 255)[0]; };
    assert.equal(GREENS[0][0], 0); for (let n = 1; n < GREENS.length; n++) { const step = L[n] - L[n - 1]; assert.ok(step > 3 && step < 12, `${n}: ${step}`); assert.ok(Math.abs(light(GREENS[n][0]) - (L[n] + L[n - 1]) / 2) < 1.5, `${n} begins at ${light(GREENS[n][0])}, between ${L[n - 1]} and ${L[n]}`); }
    for (const v of ["j", "torches"]) { const own = new Set(GREENS.map((g) => g[1])); for (const c of new Set(pictureOf(film(v), [240, 180], "night").codes)) assert.ok(own.has(c), `${v} ${c}`); }
});
/** The number of the green a brightness takes. */
const step = (/** @type {number} */ y) => { let n = 0; while (n < GREENS.length - 1 && y >= GREENS[n + 1][0]) n++; return n; }, wide = (/** @type {number} */ n) => (GREENS[n + 1]?.[0] ?? 1) - GREENS[n][0];
test("night: a mark that is hardly there turns no part of a face to another green, a strong one still does", () => {
    let turned = 0, all = 0;
    for (let m = 0.03; m < 0.97; m += 0.0017) {
        const n = step(m); for (const y of [m - 0.2 * wide(n), m + 0.2 * wide(n)]) { all++; if (step(y) !== n) turned++; assert.equal(step(onGreens(m, y)), n, `${m} ${y}`); }
        assert.ok(step(onGreens(m, m + 1.6 * wide(n))) > n || n === GREENS.length - 1, `a strong mark on ${m}`);
    }
    assert.ok(turned > 0.15 * all, `without the rule ${turned} of ${all} did`);
});
test("night: a face that is moved is moved whole: its mean and every mark by as many greens, and a dark mark stays the darker one", () => {
    const last = GREENS.length - 1;
    for (let m = 0.03; m < 0.97; m += 0.0117) for (const by of [-2, -1, 1, 2]) {
        let before = -1; for (let y = Math.max(0, m - 0.15); y < Math.min(1, m + 0.15); y += 0.003) { const n = step(onGreens(m, y)) + by, v = onGreens(m, y, by); assert.equal(step(v), Math.min(last, Math.max(0, n)), `${m} ${y} by ${by}`); if (n >= 0 && n <= last) { assert.ok(v >= before, `${m} ${y} by ${by}`); before = v; } }
    }
});
test("night: a pixel at the sky never has a green of the sky beside it, and leaves it on its face's side; farther in only a mark gives way, never the face", () => {
    const last = GREENS.length - 1, mid = (/** @type {number} */ n) => GREENS[n][0] + wide(n) / 2;
    for (let lo = 0; lo <= last; lo++) for (let hi = lo; hi <= Math.min(last, lo + 2); hi++) for (let n = 0; n <= last; n++) for (let q = 0; q <= last; q++) for (const side of [-1, 1]) {
        if (lo === 0 && hi === last) continue; const what = `a pixel of ${n} on a face of ${q}, ${side}, before ${lo} to ${hi}`, v = offSky(mid(n), mid(q), side, lo, hi, true), at = step(v), own = q > hi ? 1 : q < lo ? -1 : side;
        if (n < lo || n > hi) { assert.equal(v, mid(n), what); assert.equal(offSky(mid(n), mid(q), side, lo, hi, false), mid(n), what); continue; }
        assert.ok(at === lo - 1 || at === hi + 1, what); if (lo > 0 && hi < last) assert.equal(at, own > 0 ? hi + 1 : lo - 1, what);
        assert.equal(offSky(mid(n), mid(q), side, lo, hi, false), q >= lo && q <= hi ? mid(n) : v, `${what}, farther in`);
    }
});
test("night: a lawn keeps its marks: one of nearly half a green's width shows on most faces, or a meadow is one plain green", () => {
    let shown = 0, all = 0;
    for (let m = 0.03; m < 0.97; m += 0.0017) {
        const n = step(m), at = [-0.45, 0, 0.45].map((k) => step(onGreens(m, m + k * wide(n)))); all++;
        assert.ok(at[0] <= at[1] && at[1] <= at[2], `${m}: a dark mark is never lighter`); if (at[0] !== at[2]) shown++;
    }
    // with 0.6 of the way and marks at 0.8 of their strength: 0.3 of the faces
    assert.ok(shown > 0.6 * all, `${shown} of ${all}`);
});
test("night: a chimney keeps its whole outline before the sky, whatever it is built of", () => {
    let without = 0; const out = [0, 0, 0], code = (/** @type {any} */ P, /** @type {number} */ i, /** @type {number} */ j) => { picturePixel(P, i, j, out); return PROCESSES.night.air.code(P, out); };
    for (const type of ["cobblestone", "stone", "brick_block", "oak_planks", "stone_bricks", "sandstone"]) {
        const { world: w, adapter } = litWorld(() => ({ L: 4, S: 4 }), {}); w.fill(-3, 40, 14, 3, 100, 14, type); const f = shot("chimney", adapter, 3, { tod: 18000, yaw: 0, pitch: -25, reach: 108 }), { P, open } = prepared(f, [120, 90], "night"), codes = pictureOf(f, [120, 90], "night").codes; let edges = 0;
        for (let j = 0; j < 90; j++) for (let i = 0; i < 119; i++) {
            const k = j * 120 + i, a = px.kindOf(open.words[k] >>> 0), b = px.kindOf(open.words[k + 1] >>> 0); if (Math.min(a, b) !== px.KIND_SKY || Math.max(a, b) !== px.KIND_BLOCK) continue;
            edges++; if (code(P, i, j) === code(P, i + 1, j)) without++; assert.notEqual(codes[k], codes[k + 1], `${type} at ${i},${j} runs into the sky`);
        }
        assert.ok(edges > 150, `${type}: ${edges}`);
    }
    assert.ok(without > 60, `without the look ahead ${without} pixels of the outlines are the sky's green`);
});
/**
 * A made-up scene by night: every pixel's green without the look ahead (raw) and with it (seen), and by pixel of the wall that faces the camera how far the nearest sky
 * is along its row and column (4: farther than 3) and which greens it has there (of a pixel that touches the sky: only where it does).
 */
function before(/** @type {(w: any) => void} */ build, { L = 4, pitch = -5, wx = "clear" } = {}) {
    const { world: w, adapter } = litWorld(() => ({ L, S: 4 }), {}); build(w); const f = shot("before", adapter, 3, { tod: 18000, yaw: 0, pitch, wx, reach: 108 }), at = new Map(GREENS.map((g, n) => [g[1], n])), c = [0, 0, 0];
    const drawn = (/** @type {any} */ P) => Int8Array.from({ length: P.w * P.h }, (_, k) => { picturePixel(P, k % P.w, Math.floor(k / P.w), c); return /** @type {number} */ (at.get(PROCESSES.night.air.code(P, c))); });
    const { P } = prepared(f, [240, 180], "night"), raw = drawn(P), Q = prepared(f, [240, 180], "night").P; run(/** @type {any} */ (PROCESSES.night.ahead)(Q)); const seen = drawn(Q), front = [];
    for (let k = 0; k < raw.length; k++) {
        const s = P.rec.surfaces[P.rec.sid[k]]; if (px.kindOf(P.words[k] >>> 0) !== px.KIND_BLOCK || s.dir !== 2) continue; let far = 4; const greens = new Set(), x = k % P.w, y = Math.floor(k / P.w);
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (let r = 1; r < 4; r++) { const i = x + a * r, j = y + b * r; if (i < 0 || j < 0 || i >= P.w || j >= P.h) break; const q = j * P.w + i; if (px.kindOf(P.words[q] >>> 0) === px.KIND_SKY) { if (r === 1 && far > 1) greens.clear(); if (r === 1 || far > 1) greens.add(seen[q]); far = Math.min(far, r); break; } }
        front.push({ k, id: P.rec.sid[k], type: s.type, far, greens });
    }
    return { raw, seen, front };
}
/** By how many greens the look ahead moved the pixels of a face that lie farther than RIM from the sky. */
const moves = (/** @type {ReturnType<typeof before>} */ { raw, seen, front }, type = "") => new Set(front.filter((q) => q.far > 3 && q.type.endsWith(type)).map((q) => seen[q.k] - raw[q.k]));
const STONES = ["cobblestone", "stone", "brick_block", "oak_planks", "white_wool"], floor = (/** @type {any} */ w) => w.fill(-24, 63, -2, 24, 63, 40, "stone");
/** Its outline is told from the sky pixel by pixel; how many of it are not without the look ahead. */
function whole(/** @type {ReturnType<typeof before>} */ { raw, seen, front }, /** @type {string} */ what) {
    let lost = 0; for (const q of front) if (q.far === 1) { if (q.greens.has(raw[q.k])) lost++; assert.ok(!q.greens.has(seen[q.k]), `${what}: pixel ${q.k} runs into the sky`); } return lost;
}
test("night: a flat wall that ends in the night sky is drawn in one shift, without bands, and its outline is still told from the sky", () => {
    let lost = 0; for (const wx of ["clear", "rain"]) for (const type of STONES) {
        const S = before((w) => floor(w).fill(-5, 64, 9, 5, 70, 9, type), { pitch: -12, wx }); assert.equal(moves(S).size, 1, `${type} in ${wx}: moved by ${[...moves(S)]} greens`); lost += whole(S, type);
    }
    assert.ok(lost > 300, `${lost} pixels of the outlines had the sky's green`);
});
test("night: a brick wall shows its courses from twenty blocks off too, not a plain green with dots", () => {
    for (const z of [18, 24]) for (const L of [4, 9, 14]) {
        const { seen, front } = before((w) => floor(w).fill(-9, 64, z, 9, 74, z, "brick_block"), { L, pitch: 0 }), of = front.filter((q) => q.type.endsWith("brick_block")).map((q) => seen[q.k]), many = [...new Set(of)].map((g) => of.filter((v) => v === g).length);
        assert.ok(of.length > 2000 && Math.max(...many) < 0.8 * of.length, `at ${z} blocks, light ${L}: ${Math.max(...many)} of ${of.length} pixels in one green`);
    }
});
test("night: a brick wall's courses are as clear in one light as in another: a roof under a torch has no patches", () => {
    // mortar and brick were one green apart in one light, two in the next
    for (const z of [12, 15, 18, 21]) {
        const by = [2, 4, 5, 6, 7, 10, 14].map((L) => {
            const { seen, front } = before((w) => floor(w).fill(-12, 64, z, 12, 76, z, "brick_block"), { L, pitch: 0 }), v = front.filter((q) => q.type.endsWith("brick_block") && q.far > 3).map((q) => seen[q.k]), m = v.reduce((a, b) => a + b, 0) / v.length;
            assert.ok(v.length > 2000); return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
        });
        assert.ok(Math.min(...by) > 0.9 && Math.max(...by) < 1.2 * Math.min(...by), `at ${z} blocks its greens stray by ${by.map((q) => q.toFixed(2))} steps`);
    }
});
test("night: in rain and thunder a house forty blocks off keeps its outline too, though the haze begins at 26", () => {
    let lost = 0; for (const wx of ["rain", "thunder"]) for (const z of [30, 40]) for (const type of STONES) lost += whole(before((w) => floor(w).fill(-7, 64, z, 7, 76, z, type), { pitch: -12, wx }), `${type} at ${z} blocks in ${wx}`);
    assert.ok(lost > 300, `without the look ahead ${lost} pixels of the outlines have the sky's green`);
});
test("night: a pillar so tall that the sky behind it has several greens keeps its whole outline, and no border crosses its face", () => {
    let most = 0; for (const type of STONES) {
        const S = before((w) => w.fill(-3, 40, 14, 3, 100, 14, type), { pitch: -25 }); most = Math.max(most, new Set(S.front.flatMap((q) => [...q.greens])).size); assert.equal(moves(S).size, 1, `${type}: moved by ${[...moves(S)]} greens`); whole(S, type);
    }
    assert.ok(most >= 3, `${most} greens of the sky beside it`);
});
test("night: a low chimney in the sky's green is moved as a whole, away from it; no mark near its rim takes the sky's green, or it looks pierced", () => {
    const by = new Set(); let pierced = 0; /** @type {[string, number, number, number, number][]} */ const chimneys = [2, 4, 7].flatMap((L) => [...STONES, "sandstone"].map((type) => /** @type {[string, number, number, number, number]} */ ([type, L, 12, 68, -5])));
    for (const [type, L, z, top, pitch] of [...chimneys, ["birch_log", 5, 16, 72, -8], ["birch_log", 9, 16, 72, -8], ["nether_brick", 2, 16, 72, -8]]) {   // (the last: dark marks of their own, that reach the sky's green)
        const S = before((w) => floor(w).fill(-2, 64, z, 1, top, z, type), { L, pitch }), m = [...moves(S)], inside = S.front.filter((q) => q.far > 3).map((q) => S.seen[q.k]); assert.equal(m.length, 1, `${type}, ${L}: ${m}`); by.add(m[0]); whole(S, type);
        const mark = (/** @type {number} */ green) => inside.filter((n) => n === green).length < 0.2 * inside.length;   // (a green that much of the face has is its own)
        for (const q of S.front) if (q.far > 1 && q.far < 4 && q.greens.size === 1 && mark([...q.greens][0])) { if (q.greens.has(S.raw[q.k])) pierced++; assert.ok(!q.greens.has(S.seen[q.k]), `${type}, ${L}: the sky shows through at ${q.k}`); }
    }
    assert.deepEqual([...by].sort(), [-1, 0, 1]); assert.ok(pierced > 50, `without the look ahead ${pierced} pixels near the rims had the sky's green`);
});
test("night: a hill's step that looks out into the sky at one end only stays as its neighbours are", () => {
    const S = before((w) => floor(w).fill(-40, 64, 13, 8, 90, 13, "stone").fill(-30, 64, 12, 8, 66, 12, "cobblestone"), { L: 7 }); assert.ok(S.front.some((q) => q.far === 1 && q.type.endsWith("cobblestone")), "it touches the sky");
    assert.deepEqual([...moves(S, "cobblestone")], [0]); whole(S, "a step");
});
test("night: a far mountain sinks into the sky behind it: no rim along its outline is brighter than that sky", () => {
    // 0.2.1's rule, the haze in the horizon's colour, gave 90 of 144 (j, twilight) and 150 of 158 (k, midnight), up to 42 of 255 brighter. The sky itself goes in steps, up to 18 each:
    // it is the brightest of it within three pixels that counts.
    for (const v of ["j", "k", "f", "a", "d"]) {
        const { frame } = prepared(film(v), [240, 180], "night"), codes = pictureOf(film(v), [240, 180], "night").codes; let all = 0, over = 0;
        for (let i = 0; i < 240; i++) for (let j = 1; j < 180; j++) {
            const k = j * 240 + i, a = frame.words[k] >>> 0, b = frame.words[k - 240] >>> 0; if (px.kindOf(a) !== px.KIND_BLOCK || px.kindOf(b) !== px.KIND_SKY) continue;
            if (px.depthDistance(px.depthOf(a)) > 85) {
                let sky = 0; for (let y = Math.max(0, j - 3); y <= Math.min(179, j + 3); y++) for (let x = Math.max(0, i - 3); x <= Math.min(239, i + 3); x++) if (px.kindOf(frame.words[y * 240 + x] >>> 0) === px.KIND_SKY) sky = Math.max(sky, bright(codes[y * 240 + x]));
                all++; if (bright(codes[k]) > sky + 3) over++;
            }
            break;
        }
        assert.ok(all > 100, `${v}: ${all} columns end in far land`); assert.ok(over <= 0.01 * all, `${v}: ${over} of ${all}`);
    }
});
test("night: the ground past the land that was read goes on from it: no edge where the chunks end", () => {
    const grass = { red: 0.573, green: 0.737, blue: 0.345 }, unloaded = Array.from({ length: 17 * 9 }, (_, n) => `${(n % 17) - 8},${5 + Math.floor(n / 17)}`);
    const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), { "minecraft:grass_block": grass }); for (const c of unloaded) w.unloaded.add(c); w.fill(-90, 30, -2, 90, 30, 200, "grass_block");
    const f = shot("edge", adapter, 3, { tod: 6000, yaw: 0, pitch: 20, reach: 108 }), { frame } = prepared(f, [120, 90], "night"), codes = pictureOf(f, [120, 90], "night").codes; let edges = 0;
    for (let i = 32; i < 88; i++) for (let j = 1; j < 90; j++) {   // farther to the sides the chunks end past 96 blocks: haze that is no ground (develop.js)
        const k = j * 120 + i; if (px.kindOf(frame.words[k]) !== px.KIND_BLOCK || px.kindOf(frame.words[k - 120]) !== px.KIND_HAZE) continue;
        edges++; const step = bright(codes[k - 120]) - bright(codes[k]); assert.ok(Math.abs(step) < 20, `column ${i}: ${step.toFixed(1)}`); break;
    }
    assert.equal(edges, 56, `${edges} columns have that edge`);
});

test("night and negative: land met past the reach goes on from the land that was read before it, in rain too", () => {
    // two walls side by side: the left one was read, the other one is 5 blocks farther and was only met
    const { adapter, world: w } = litWorld(() => ({ L: 15, S: 15 }), {}); w.fill(0, 40, 106, 90, 100, 106, "stone").fill(-48, 40, 111, -1, 100, 111, "stone"); let seen = 0;
    for (const wx of ["clear", "rain"]) for (const process of ["night", "negative"]) {
        const f = shot("two", adapter, 3, { tod: 6000, wx, yaw: 0, pitch: -6, reach: 108, land: 144 }), { frame, open } = prepared(f, [120, 90], process), codes = pictureOf(f, [120, 90], /** @type {any} */ (process)).codes;
        assert.ok([...open.rec.sid].some((/** @type {number} */ id) => open.rec.surfaces[id].tag === 1), "the film tells it");
        for (let j = 30; j < 40; j++) for (let i = 1; i < 120; i++) {
            const k = j * 120 + i, a = px.kindOf(frame.words[k] >>> 0), b = px.kindOf(frame.words[k - 1] >>> 0); if (!((a === px.KIND_BLOCK && b === px.KIND_HAZE) || (b === px.KIND_BLOCK && a === px.KIND_HAZE))) continue;
            seen++; const step = bright(codes[k]) - bright(codes[k - 1]); assert.ok(Math.abs(step) < 25, `${wx} ${process} ${i},${j}: ${step.toFixed(1)}`);
        }
    }
    assert.ok(seen >= 30, `${seen}`);
});

test("night: land met past the reach is land by night and at dusk in rain as well: dark under the open sky's level, fading as land does", () => {
    // by day (the test above) the fog hides whether it is drawn as land or as the sky: here it stands 64 blocks away, where the chunks before it are not loaded
    for (const [tod, wx, level] of /** @type {const} */ ([[18000, "clear", 4], [12600, "rain", 9]])) {
        const { adapter, world: w } = litWorld(() => ({ L: level, S: level }), {}); for (let n = -8; n < 8; n++) w.unloaded.add(n + ",3"); w.fill(-90, 40, 64, 90, 90, 64, "stone"); assert.equal(dev.openSkyLevel(tod, wx), level);
        const f = shot("met", adapter, 3, { tod, wx, yaw: 0, pitch: -14, reach: 108, land: 144 }), { P } = prepared(f, [120, 90], "night"), A = P.state, out = [0, 0, 0];
        const own = dev.nightBrightness(level, false) * (0.299 * air.LAND_TONE[0] + 0.587 * air.LAND_TONE[1] + 0.114 * air.LAND_TONE[2]); let land = 0;
        for (let i = 42; i < 78; i++) {   // (farther to the sides rain has swallowed it)
            let top = 0; while (top < 90 && air.landAt(P, i, top) === 0) top++; assert.ok(top > 2 && top < 85, `${wx} column ${i}: ${top}`); picturePixel(P, i, top - 1, out); const sky = out[0];
            for (let j = top; j < Math.min(90, top + 20); j++) {
                const t = air.landAt(P, i, j); if (t === 0) break; picturePixel(P, i, j, out); land++; const s = Math.min(1, Math.max(0, (t - A.fog0) / (A.fog1 - A.fog0))), want = own + (sky - own) * s * s;
                assert.ok(Math.abs(out[0] - want) < 0.03 && (wx === "clear" || out[0] < sky - 0.1), `${tod} ${wx} ${i},${j}, ${t.toFixed(0)} blocks away: ${out[0].toFixed(3)}, not ${want.toFixed(3)}; the sky over it ${sky.toFixed(3)}`);
            }
        }
        assert.ok(land > 300, `${land}`);
    }
});

// ---- infrared ----
test("infrared: 0.2.1's own picture of the same shot, water before glass and behind it, a cow, lava", () => {
    const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), { "minecraft:grass_block": { red: 0.573, green: 0.737, blue: 0.345 }, "minecraft:water": { red: 0.118, green: 0.355, blue: 0.961 } });
    w.fill(-24, 50, -2, 24, 62, 30, "stone").fill(-24, 63, -2, 24, 63, 30, "grass_block").fill(-24, 64, 11, 24, 80, 11, "stone");
    w.fill(-6, 64, 8, -3, 67, 8, "water").fill(-6, 64, 6, -3, 67, 6, "blue_stained_glass");   // water behind glass
    w.fill(2, 64, 8, 5, 67, 8, "blue_stained_glass").fill(2, 64, 6, 5, 67, 6, "water").fill(-1, 64, 10, 1, 66, 10, "lava");   // and before it
    const cow = { typeId: "minecraft:cow", center: v3(0.5, 64.65, 7.5), extent: v3(0.45, 0.65, 0.45), yaw: 60 }, f = shot("panes", adapter, 3, { tod: 6000, yaw: 0, pitch: 6, reach: 96, entities: [cow] });
    const job = cap.createCapture({ origin: v3(0.5, 65.62, 0.5), yaw: 0, pitch: 6, vfov: 60, w: 120, h: 90, maxReach: 96, heightRange: { min: -64, max: 320 }, sky: f.h, entities: [cow], plantPass: true, mobModels: true, adaptive: true, ownBlocks: true, biomeTints: true, materials: true }, /** @type {any} */ (adapter));
    while (!cap.captureDone(job)) cap.stepCapture(job, 4096); const words = cap.captureResult(job).words, want = new Uint16Array(10800), ctx = dev.prepareDevelop(f.h, "ir"); dev.developRows(ctx, words, want, 0, 90);
    const got = pictureOf(f, [120, 90], "ir").codes, { before, after, pix } = composed(f, [120, 90]); /** @type {Record<string, number>} */ const seen = {};
    for (let k = 0; k < want.length; k++) {
        if (before[k] !== after[k]) continue;   // the cow drawn anew, a thin thing: compose's
        if (px.kindOf(words[k]) === px.KIND_ENTITY || px.kindOf(before[k]) === px.KIND_ENTITY) continue;   // 0.3 casts a mob's outline finer
        const fl = px.flagsOf(words[k]), what = px.heatOf(words[k]) === px.HEAT_HOT ? "lava" : ["open", "water", "glass", "glass and water"][(fl & px.FLAG_WATER ? 1 : 0) + (fl & px.FLAG_GLASS ? 2 : 0)];
        if (px.depthDistance(px.depthOf(words[k])) * pix < 0.15) { seen[what] = (seen[what] ?? 0) + 1; assert.equal(got[k], want[k], `${what} at ${k % 120}, ${Math.floor(k / 120)}`); }
    }
    for (const [what, least] of [["open", 3000], ["water", 200], ["glass and water", 500], ["lava", 50]]) assert.ok(seen[what] >= least, `${what}: ${seen[what]}`);
});
test("infrared: it is made from the words after the thin things and the mobs have joined them", () => {
    for (const v of ["made", "m"]) {
        const f = film(v), { before, after } = composed(f, [240, 180]), codes = pictureOf(f, [240, 180], "ir").codes; let moved = 0, told = 0, body = 0;
        for (let k = 0; k < codes.length; k++) {
            const a = after[k]; if (px.kindOf(a) === px.KIND_ENTITY) { body++; assert.equal(codes[k], today(a), `${v}: a mob's pixel ${k}`); }
            if (before[k] === a) continue; moved++; if (today(before[k]) !== today(a) && (px.kindOf(a) === px.KIND_ENTITY || px.heatOf(a) >= px.HEAT_BODY)) { told++; assert.equal(codes[k], today(a)); }
        }
        assert.ok(moved > 500 && body > 100, `${v}: ${moved} moved, ${body} of mobs`); assert.ok(told > 0, `${v}: a mob's outline is compose's`);
    }
});
test("infrared: near land, the sky, haze, mobs, lights and what is behind glass are 0.2.1's codes exactly, at any distance", () => {
    const kinds = [{ kind: px.KIND_SKY, dc: 0, heat: 0 }, { kind: px.KIND_HAZE, dc: 31, heat: 0 }, ...HEAT.flatMap((h) => [{ kind: px.KIND_ENTITY, heat: h, dc: 29 }, { heat: h, dc: 29, flags: px.FLAG_GLASS }, { heat: h, dc: 29, flags: px.FLAG_EMISSIVE }]), ...[4, 5, 6, 0].map((h) => ({ heat: h, dc: 29 }))];
    const field = (/** @type {number} */ i, /** @type {number} */ j) => (i % 2 ? word(kinds[((i >> 1) + 60 * j) % kinds.length]) : word({ heat: px.HEAT_ORGANIC, dc: 29, flags: px.FLAG_FOLIAGE })), far = heat(field);
    far.words.forEach((w, k) => { if (k % 120 & 1) assert.equal(far.codes[k], today(w), `pixel ${k}`); });
    const near = heat((i, j) => word({ heat: 1 + ((i * 7 + j * 3) % 3), dc: 10 + ((i + j) % 8) })); near.words.forEach((w, k) => assert.equal(near.codes[k], today(w), `near ${k}`));
});
test("infrared: far land has one heat: no specks, whatever its steps are made of; a warm animal and a torch before it stay as clear as they were", () => {
    const grass = word({ heat: px.HEAT_ORGANIC, dc: 29, flags: px.FLAG_FOLIAGE }), stone = word({ dc: 29 }), cow = word({ kind: px.KIND_ENTITY, heat: px.HEAT_BODY, dc: 29 }), torch = word({ heat: px.HEAT_LIGHT, dc: 29, flags: px.FLAG_EMISSIVE });
    const of = (/** @type {number} */ i, /** @type {number} */ j) => (i >= 50 && i < 56 && j >= 40 && j < 45 ? cow : i === 80 && j === 30 ? torch : (i * 13 + j * 29) % 5 < 2 ? stone : grass), { words, codes } = heat(of);
    const land = codes.filter((_, k) => words[k] === grass || words[k] === stone), lights = [...land].map(bright); assert.ok(Math.max(...lights) - Math.min(...lights) < 30, `${Math.min(...lights)} … ${Math.max(...lights)}`);
    assert.ok(Math.abs(bright(today(grass)) - bright(today(stone))) > 50, "they were specks"); assert.equal(codes[42 * 120 + 53], today(cow)); assert.equal(codes[30 * 120 + 80], today(torch));
    assert.deepEqual(codes.filter((_, k) => words[k] === grass || words[k] === stone), heat((i, j) => { const w = of(i, j); return w === cow || w === torch ? word({ kind: px.KIND_SKY, dc: 0, heat: 0 }) : w; }).codes.filter((_, k) => words[k] === grass || words[k] === stone), "and warm nothing round them");
});
test("infrared: land of one heat keeps its code; land and what lies far behind it, water and its cliff do not run into each other", () => {
    for (const h of [px.HEAT_COLD, px.HEAT_AMBIENT, px.HEAT_ORGANIC]) { const { words, codes } = heat(() => word({ heat: h, dc: 30 })); assert.deepEqual([...new Set(codes)], [today(words[0])]); }
    const ridge = heat((i) => word(i < 60 ? { heat: px.HEAT_ORGANIC, dc: 22 } : { heat: px.HEAT_AMBIENT, dc: 30 }), 120, 90, 0.02); assert.equal(new Set(ridge.codes).size, 2, "a ridge before a mountain");
    const fall = heat((i) => word(i < 60 ? { dc: 29 } : { heat: px.HEAT_COLD, dc: 29, flags: px.FLAG_WATER })); assert.equal(new Set(fall.codes).size, 2, "a waterfall in its cliff");
});
test("infrared: the change comes in by degrees with the width of a pixel, from 0.15 blocks to 0.4", () => {
    /** How far a grass pixel in a field of stone has gone toward the field. */
    const gone = (/** @type {number} */ foot) => { const dc = 28, { codes, words } = heat((i, j) => word({ heat: i === 60 && j === 45 ? px.HEAT_ORGANIC : px.HEAT_AMBIENT, dc }), 120, 90, foot / px.depthDistance(dc)), at = 45 * 120 + 60, a = bright(today(words[at])), b = bright(today(words[0])); return codes[at] === today(words[at]) ? 0 : (bright(codes[at]) - a) / (b - a); };
    assert.equal(gone(0.14), 0); const mid = gone(0.275); assert.ok(mid > 0.3 && mid < 0.7, `${mid}`); assert.ok(gone(0.4) > 0.85); assert.ok(gone(3) > 0.85);
});
test("infrared: the views' far mountains lost their specks", () => {
    for (const v of ["f", "m", "a", "k", "d"]) {
        const f = film(v), { after, pix } = composed(f, [240, 180]), codes = pictureOf(f, [240, 180], "ir").codes; let was = 0, is = 0, n = 0;
        for (let k = 0; k < codes.length - 240; k++) for (const q of [k + 1, k + 240]) {
            if (q === k + 1 && q % 240 === 0) continue; const a = after[k], b = after[q], land = (/** @type {number} */ w) => px.kindOf(w) === px.KIND_BLOCK && px.heatOf(w) > 0 && px.heatOf(w) < px.HEAT_BODY && (px.flagsOf(w) & 7) === 0 && px.depthDistance(px.depthOf(w)) * pix > 0.4;
            if (!land(a) || !land(b) || Math.abs(px.depthOf(a) - px.depthOf(b)) > 1) continue; n++; was += Math.abs(bright(today(a)) - bright(today(b))); is += Math.abs(bright(codes[k]) - bright(codes[q]));
        }
        // (a tenth of it in four of the views; d, a wooded mountain seen from below: .24 by 0.3.2's squares, .252 since 0.3.3 walks a far crown's cells, the leaves it adds warm their squares of the heat's grid)
        assert.ok(n > 1500, `${v}: ${n} pairs`); assert.ok(is < 0.26 * was, `${v}: from pixel to pixel ${(was / n).toFixed(2)}, now ${(is / n).toFixed(2)}`);
    }
});
test("infrared: its two passes stop every 240 words read and every 60 pixels blended", () => {
    const w = 120, h = 90, steps = /** @type {any} */ (PROCESSES.ir.heat)({ w, h, words: new Uint32Array(w * h).fill(word({ dc: 30 })), pix: 0.0064 }, new Uint16Array(w * h)); let n = 0; while (!steps.next().done) n++;
    assert.equal(n, (w * h) / 240 + (w * h) / 60);
});
