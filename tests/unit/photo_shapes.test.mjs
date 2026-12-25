// The drawn shapes of 0.3's photo (docs/v0.3-PLAN.md, section 3: raster, blocks, plants, mobs, compose): thin things, plants and mobs drawn over the ray picture.
// Every drawing there can be is made once here; the rest is how a picture is composed: what its surfaces say, what a step may take, what is let go at its end.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createFakeWorld } from "./fakeworld.mjs";
import { run } from "./photo_golden.mjs";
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
import { shapeOf, thinHeat } from "../../src/behavior_pack/scripts/core/photo/blocks.js";
import { CANE_FAR, kept, plantOf } from "../../src/behavior_pack/scripts/core/photo/plants.js";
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
        for (let v = 0; v < 16; v++) { const p = plantOf(k.name, statesOf(k.name, v), 12345 + v); if (p === null) continue; n++; some++; assert.ok(good(p.tex) && p.tex.fine && p.tex.levels[0].px.some((/** @type {number} */ x) => x > 0), `${id} ${v}`); }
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
/** Of a picture's columns the share with a stalk, and how many stalks stand apart. */
function stalks(/** @type {any} */ tex, y = 8) { const { w, px } = tex.levels[0]; let n = 0, runs = 0, was = false; for (let x = 0; x < w; x++) { const is = px[(y * w + x) * 5 + 3] > 0.5; if (is) n++; if (is && !was) runs++; was = is; } return { share: n / w, runs }; }
test("cane: thin stalks with room between them near by, a closed stand from two texels a pixel on, wider than its block", () => {
    assert.equal(CANE_FAR, 2);
    for (let hash = 0; hash < 8; hash++) for (const top of [true, false]) {
        const p = plantOf("reeds", { top }, hash); assert.ok(p); assert.equal(p.shape, "|"); assert.equal(p.wide, 1.2, "six fifths of a block: the game's clump leans over its cell");
        const rows = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((y) => stalks(p.tex, y)), far = rows.map((_, y) => stalks(p.far(), y)); assert.equal(p.tex.w, 20); assert.equal(p.far().w, 20);
        // a leaf at a joint may close a gap in a row or two
        assert.ok(rows.some((r) => r.runs === 4 && r.share === 12 / 20) && rows.every((r) => r.runs >= 3 && r.share <= 0.75), `near, drawing ${hash}: ${JSON.stringify(rows)}`); assert.ok(far.every((r) => r.share > 0.7), `far, drawing ${hash}: ${JSON.stringify(far)}`);
    }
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
