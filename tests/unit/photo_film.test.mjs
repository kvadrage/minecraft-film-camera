// The film's text (core/photo/film.js, thin.js): what was shot comes back whole; nothing damaged is taken for a film; the readers behind the check never run
// on; a film outlives a longer block table; one that is too long for its record loses its farthest things. The films in players' worlds: photo_golden.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeWorld, photoWorld } from "./fakeworld.mjs";
import { createCapture, stepCapture, captureResult } from "../../src/behavior_pack/scripts/core/photo/capture.js";
import { settingOf } from "../../src/behavior_pack/scripts/core/photo/settings.js";
import { filmSteps, openFilmSteps, openSurfaceSteps, FILM_PREFIX } from "../../src/behavior_pack/scripts/core/photo/film.js";
import { settle, settleMobs, decodeSteps } from "../../src/behavior_pack/scripts/core/photo/thin.js";
import { blockIdsV1 } from "../../src/behavior_pack/scripts/data/block_colors_v1.js";
import { base64urlEncode } from "../../src/behavior_pack/scripts/core/codec.js";

const v = (x, y, z) => ({ x, y, z });
/** Runs to the end, but never for ever. */
const run = (steps, most = 20000) => { for (let n = 0; n < most; n++) { const q = steps.next(); if (q.done) return q.value; } throw new Error("runs on"); };
let seed = 21; const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }, int = (a, b) => a + Math.floor(rnd() * (b - a + 1)), pick = (l) => l[int(0, l.length - 1)];

/** Is this no film? (Never assert.equal(film, null): the message of a failure compares 10,800 pixels in words and takes minutes.) */
const refused = (px, header, ids) => run(ids ? openFilmSteps(px, header, ids) : openFilmSteps(px, header)) === null;

// ── the shots ──

const PLANTS = ["poppy", "short_grass", "dandelion", "oak_fence", "torch", "reeds"], IDS = blockIdsV1();
/** A garden with a pond, a window, a wall of odd blocks, leaves, another add-on's block, plants all over. */
function garden(plants = 60) {
    const tint = (a) => (c) => ({ red: a[0] + 0.01 * (c.x & 7), green: a[1], blue: a[2] + 0.01 * (c.z & 3) });
    const w = createFakeWorld({
        shapes: { "minecraft:oak_fence": { box: { min: v(0.375, 0, 0.375), max: v(0.625, 1, 0.625) }, passable: false }, "minecraft:reeds": { box: { min: v(0.15, 0, 0.15), max: v(0.85, 1, 0.85) }, passable: true } },
        lightFn: (c) => ({ L: 15 - ((c.x + 40) % 5), S: 15 - ((c.z + 40) % 7) }), tints: { "minecraft:grass_block": tint([0.5, 0.7, 0.3]), "minecraft:oak_leaves": tint([0.2, 0.36, 0.1]), "minecraft:water": tint([0.1, 0.35, 0.8]), "other:lamp": { red: 0.9, green: 0.6, blue: 0.2 } },
    });
    w.fill(-40, 63, -4, 40, 63, 60, "grass_block").fill(-9, 58, 5, -2, 62, 12, "sand").fill(-9, 63, 5, -2, 63, 12, "water").fill(2, 64, 7, 5, 67, 7, "red_stained_glass").fill(-7, 66, 16, -3, 69, 18, "oak_leaves").fill(0, 64, 18, 1, 66, 18, "other:lamp");
    for (let x = 3; x < 12; x++) for (let y = 64; y < 70; y++) w.set(x, y, 20, IDS[(x * 31 + y * 7) % IDS.length]);
    for (let n = 0; n < plants; n++) { const x = int(-14, 14), z = int(3, 50); if (!w.get(x, 64, z) && w.get(x, 63, z) === "minecraft:grass_block") w.set(x, 64, z, pick(PLANTS)); }
    return photoWorld(w);
}
const MOBS = [{ typeId: "minecraft:sheep", center: v(1.5, 64.65, 9.5), extent: v(0.45, 0.65, 0.45), yaw: 40, color: 14 }, { typeId: "other:beast", center: v(-2.25, 64.9, 14), extent: v(0.6, 0.9, 0.6), yaw: -30 }, { typeId: "minecraft:cow", center: v(6.5, 64.7, 40), extent: v(0.45, 0.7, 0.45), yaw: 200 }];
function shot(world, id = 3, more = {}) {
    const set = settingOf(id), [w, h] = set.rays, sky = { dim: "minecraft:overworld", biome: "minecraft:plains", tod: 6000, wx: "clear", uw: 0 }, eye = [0.4375, 65.6201, 0.5312], yaw = 3.1247, pitch = 7.5003;
    const job = createCapture({ origin: v(...eye), yaw, pitch, vfov: 60, w, h, air: set.air, maxReach: 108, heightRange: { min: -64, max: 320 }, sky, entities: MOBS, ...more }, world); stepCapture(job, Infinity);
    return { header: { v: 1, w, h, set: id, pal: 1, mode: "plain", zoom: 1, vfov: 60, tele: 0, ...sky, day: 3, moon: 2, eye, yaw, pitch, by: "Photographer", reach: 108, top: [], mobs: [], who: [] }, result: captureResult(job) };
}
const GARDEN = shot(garden()), PX = run(filmSteps(GARDEN.header, GARDEN.result));

// ── there and back ──

/** What a pixel is, in full, without the record's own numbers. */
function whole(rec, k) {
    const surface = (id) => { const s = rec.surfaces[id]; if (!id || s.kind === 0) return "sky"; return [s.kind, s.type, s.dir, Math.round(s.plane * 960), s.tag, s.tint ? s.tint.map(Math.round) : null, s.albedo, s.fc, s.flags, s.heat, s.dc]; }, o = rec.overs[rec.over[k]];
    return JSON.stringify([surface(rec.sid[k]), o ? [surface(o.glass), surface(o.water), o.albedo, o.fc, o.flags] : null, rec.light[k], rec.extra ? rec.extra[k] : 0]);
}
const place = (c) => `${c.type}|${c.y}|${c.z}|${c.x}`, sorted = (l) => [...l].sort((a, b) => (place(a) < place(b) ? -1 : 1));
function same(o, { header, result }, what) {
    assert.ok(o, what); assert.deepEqual([o.rec.w, o.rec.h], [header.w, header.h]);
    for (let k = 0; k < header.w * header.h; k++) if (whole(o.rec, k) !== whole(result.rec, k)) assert.fail(`${what}: pixel ${k}: ${whole(o.rec, k)} for ${whole(result.rec, k)}`);
    assert.deepEqual(sorted(o.cells), sorted(settle(result.rec.shapes)), what); assert.deepEqual(o.beasts, settleMobs(result.rec.entities), what);
}

test("a film gives back what was shot: every pixel's surface, layers and lights, the thin things, the mobs, the words", () => {
    for (const id of [1, 2, 3]) for (const [name, world, more] of [["garden", garden(), {}], ["night", garden(200), { sky: { dim: "minecraft:overworld", biome: "minecraft:plains", tod: 18000, wx: "clear", uw: 0 } }], ["nothing", photoWorld(createFakeWorld()), { entities: [] }], ["one block before the lens", photoWorld(createFakeWorld().fill(-5, 60, 2, 5, 70, 2, "stone")), { entities: [] }]]) {
        const s = shot(world, id, more), px = run(filmSteps(s.header, s.result)), o = run(openFilmSteps(px, s.header)); same(o, s, `${name}, setting ${id}`);
        assert.ok(px.startsWith(FILM_PREFIX) && /^[\x20-\x7e]*$/.test(px) && !/["\\]/.test(px), "a byte a sign, also inside JSON"); assert.ok(px.length < 27000, `${name}: ${px.length}`);
        // the words are the shutter's own but where a pixel took its neighbour's surface at an edge: never another kind of thing
        let other = 0; for (let k = 0; k < o.words.length; k++) if (o.words[k] !== s.result.words[k]) other++; assert.ok(other <= o.words.length / 100, `${name}: ${other} words`);
        assert.equal(run(filmSteps(s.header, s.result)), px, "the same text again");
    }
});

test("the garden holds what a film can: mobs, a foreign block, glass, water, thin things, tints, tags", () => {
    const { rec } = GARDEN.result, kinds = new Set(rec.surfaces.map((s) => s.type)); for (const t of ["other:lamp", "minecraft:water", "minecraft:red_stained_glass", "minecraft:oak_leaves", "minecraft:sand"]) assert.ok(kinds.has(t), t);
    assert.ok(rec.entities.length === 3 && rec.shapes.cells.length > 20 && rec.surfaces.some((s) => s.tint) && rec.overs.length > 5);
});

test("a film is written in small steps", () => {
    const s = shot(garden(400)), best = []; for (let r = 0; r < 4; r++) { const g = filmSteps(s.header, s.result); for (let n = 0; ; n++) { const t = performance.now(), q = g.next(); best[n] = Math.min(best[n] ?? Infinity, performance.now() - t); if (q.done) break; } }
    assert.ok(best.length > 100); assert.ok(Math.max(...best) < 5, `${Math.max(...best).toFixed(2)} ms in one step`);
});

// ── damage ──

const SIGNS = "!#$%&()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]^_`abcdefghijklmnopqrstuvwxyz{|}~";
test("4,000 damaged texts: none is taken for a film", () => {
    let tried = 0; const cut = (s) => { const k = int(0, s.length - 1); switch (int(0, 5)) {
        case 0: return s.slice(0, k); case 1: return s.slice(0, k) + pick(SIGNS) + s.slice(k + 1); case 2: return s.slice(0, k) + s.slice(k + int(1, 9)); case 3: return s.slice(0, k) + pick(SIGNS) + s.slice(k);
        case 4: { const j = int(0, s.length - 1), a = Math.min(j, k), b = Math.max(j, k); return s.slice(0, a) + s[b] + s.slice(a + 1, b) + s[a] + s.slice(b + 1); } default: { const n = int(2, 300), j = int(0, s.length - n); return s.slice(0, k) + s.slice(j, j + n) + s.slice(k + n); } } };
    while (tried < 4000) { const bad = cut(PX); if (bad === PX) continue; tried++; assert.ok(refused(bad, GARDEN.header), `#${tried}`); }
    assert.ok(!refused(PX, GARDEN.header));
});

test("another header is no header of this film: the fourth decimal of the pose, any field of the check, a setting nobody knows", () => {
    const { header: h } = GARDEN, open = (more) => !refused(PX, { ...h, ...more }); assert.ok(open({}));
    for (const more of [{ yaw: 3.1248 }, { yaw: 3.125 }, { pitch: 7.5004 }, { pitch: 7.5 }, { vfov: 60.0001 }, { eye: [0.4376, 65.6201, 0.5312] }, { eye: [0.4375, 65.6202, 0.5312] }, { eye: [0.4375, 65.6201, 0.5311] }, { dim: "minecraft:nether" }, { biome: "minecraft:desert" }, { tod: 6001 }, { wx: "rain" }, { moon: 3 }, { uw: 1 }, { reach: 96 },
        { set: 9 }, { set: 2 }, { set: 1 }, { set: "3" }, { set: undefined }, { w: 160, h: 120 }, { w: 90, h: 120 }, { w: undefined }, { eye: null }]) assert.ok(!open(more), JSON.stringify(more));
    for (const more of [{ by: "Another" }, { day: 4 }, { top: [["x", 1]] }, { mode: "ir" }]) assert.ok(open(more), "the caption's fields are not the picture's");
});

// ── the readers alone, behind the check ──

/** Every step of a reader and the whole of it. A step is timed again when it looks long: the machine does other things too. */
function limited(make, what) {
    let steps = 0, long = 0; const read = () => { steps = 0; long = 0; const from = performance.now(), g = make(); try { for (;;) { const t = performance.now(), q = g.next(); long = Math.max(long, performance.now() - t); if (++steps > 4000) assert.fail(`${what}: runs on`); if (q.done) return { value: q.value, all: performance.now() - from }; } } catch (e) { if (e instanceof assert.AssertionError) throw e; return { value: null, all: performance.now() - from, error: e }; } };
    let r = read(); for (let n = 0; n < 6 && (long > 15 || r.all > 400); n++) r = read();
    assert.ok(long <= 15, `${what}: a step of ${long.toFixed(1)} ms`); assert.ok(r.all <= 400, `${what}: ${r.all.toFixed(0)} ms`); return r;
}
const bytesOf = (n, how) => Uint8Array.from({ length: n }, (_, i) => (how === "random" ? int(0, 255) : how === "zeros" ? 0 : how === "ones" ? 255 : how === "mostly zeros" ? (rnd() < 0.02 ? int(0, 255) : 0) : (i * 37) & 255));
const asText = (b) => { let s = ""; for (let i = 0; i < b.length; i += 1536) s += base64urlEncode(b.subarray(i, i + 1536)); return s; };

test("the reader of the surfaces, given any stream: ends soon, step by step, and what it takes a writer could have written", () => {
    const { header: h } = GARDEN, n = h.w * h.h; let taken = 0;
    for (const how of ["random", "zeros", "ones", "mostly zeros", "pattern"]) for (const size of [0, 1, 3, 40, 700, 9000]) for (const few of [[n, n, n], [65535, n, 500], [40, 12, 3], [1, 0, 0]]) for (const a of [[1, 1, 1], [0, 0, 0]]) {
        const what = `${how}, ${size} bytes, ${few}, ${a}`, text = JSON.stringify({ n: few, a, t: ["other:lamp"] }).replace(/"/g, "'") + "|" + asText(bytesOf(size, how)), r = limited(() => openSurfaceSteps(text, h, IDS), what);
        if (r.error) { assert.match(r.error.message, /^damaged/, `${what}: stopped by the reader itself, not by a slip`); continue; }
        taken++; for (const s of r.value.rec.surfaces) assert.ok(s.kind <= 2 && s.dir <= 5 && Number.isFinite(s.plane) && typeof s.type === "string" && (s.tint === null || s.tint.length === 3 && s.tint.every(Number.isInteger)), `${what}: ${JSON.stringify(s)}`);
    }
    assert.ok(taken < 200);
});

test("the reader of the surfaces, given a good film's stream cut short or with bytes changed", () => {
    const { header: h } = GARDEN, S = PX.slice(3).split("~")[0], bar = S.indexOf("|"), head = S.slice(0, bar + 1), body = S.slice(bar + 1); assert.ok(limited(() => openSurfaceSteps(S, h, IDS), "whole").value);
    for (let i = 0; i < 60; i++) { const k = 4 * int(0, Math.floor(body.length / 4) - 1); for (const [what, text] of [["cut", head + body.slice(0, k)], ["one sign", head + body.slice(0, k) + pick("ABCDEFGHabcdefgh0123-_") + body.slice(k + 1)]]) { const r = limited(() => openSurfaceSteps(text, h, IDS), `${what} at ${k}`); if (r.error) assert.match(r.error.message, /^damaged/); } }
    // cut in the middle there is an end too: the bytes that are not there are asked for only a few times
    assert.ok(limited(() => openSurfaceSteps(head + body.slice(0, 4 * Math.floor(body.length / 8)), h, IDS), "half").value === null);
});

test("a number no writer writes ends the reading: its length has a bound", () => {
    // zeros answer every question with yes, "is the number longer still?" too. Without the bound each of these reads to its end and gives a surface of a tint
    // of -368,050,039, 536,871,039, 1,073,709,183 and 805,306,495 (found by a search with the bound taken out)
    const { header: h } = GARDEN; for (const text of ["vQAAAAD17eJo4wwVz8YI", "AAAAAACLVcycFmoeHelF", "AAAAAABQd_Q6TqPwfHrn", "is0AAABtyWOqZWdQxGKs"]) { const r = limited(() => openSurfaceSteps("{'n':[1,0,1],'a':[0,0,0]}|" + text, h, IDS), text); assert.ok(r.value === null, `${text}: read as ${r.value?.rec.surfaces[1].tint}`); assert.match(r.error.message, /^damaged/); }
    let read = 0; for (let i = 0; i < 1500; i++) {
        const lead = int(0, 8), zeros = int(0, 5), b = bytesOf(lead + zeros + 10, "random"); b.fill(0, lead, lead + zeros); const r = limited(() => openSurfaceSteps(`{'n':[1,0,${i & 1}],'a':[0,0,0]}|${asText(b)}`, h, IDS), `#${i}`); if (r.error) { assert.match(r.error.message, /^damaged/, `#${i}`); continue; }
        read++; for (const o of r.value.rec.surfaces) assert.ok(o.fc <= 3 && Math.abs(o.plane) < 2 ** 19 + 512 && (o.tint ?? []).every((c) => Math.abs(c) < 2 ** 19 + 512), `#${i}: ${JSON.stringify(o)}`);
    }
    assert.ok(read > 0, "some of them are readable");
});

test("a face code that is none (4 to 7 have a place in the text): a layer's is damage, a surface's is not even written", () => {
    const { header: h, result: { rec } } = GARDEN, layer = rec.overs.findIndex((o) => o && o.fc > 0), face = rec.surfaces.findIndex((s) => s.type === "minecraft:grass_block" && s.dir === 0); assert.ok(layer > 0 && face > 0);
    for (const fc of [3, 4, 5, 6, 7]) {
        const px = run(filmSteps(h, { rec: { ...rec, overs: rec.overs.map((o, i) => (i === layer ? { ...o, fc } : o)) } })), r = limited(() => openSurfaceSteps(px.slice(3).split("~")[0], h, IDS), `layer ${fc}`); assert.equal(r.error?.message ?? "read", fc === 3 ? "read" : "damaged film", `layer ${fc}`); assert.equal(refused(px, h), fc !== 3, `layer ${fc}`);
        const write = () => run(filmSteps(h, { rec: { ...rec, surfaces: rec.surfaces.map((o, i) => (i === face ? { ...o, fc } : o)) } })); if (fc === 3) assert.ok(!refused(write(), h)); else assert.throws(write, /^Error: damaged film/, `surface ${fc}`);
    }
});

test("the reader of the thin things, given anything", () => {
    const { header: h } = GARDEN, T = PX.slice(3).split("~")[1], bar = T.lastIndexOf("|"), head = JSON.parse(T.slice(0, bar).replace(/'/g, '"')), body = T.slice(bar + 1), text = (j, b) => JSON.stringify(j).replace(/"/g, "'") + "|" + b, read = (t, what) => limited(() => decodeSteps(t, h.eye), what);
    assert.ok(read(T, "whole").value.cells.length > 20); assert.deepEqual(read("", "empty").value, { cells: [], mobs: [] });
    for (const how of ["random", "zeros", "ones", "pattern"]) for (const size of [0, 1, 30, 2000]) for (const n of [0, 1, 160, 161, 5000]) { const b = asText(bytesOf(size, how)), l = Array.from({ length: Math.ceil(n / 160) }, (_, i) => (i === 0 ? b.length : 0)); read(text({ ...head, n, l }, b), `${how}, ${size} bytes, ${n} things`); }
    for (const [what, j] of Object.entries({ "no names": { ...head, t: [] }, "a count with no blocks": { ...head, l: [] }, "a count without end": { ...head, n: 1e15 }, "a count of nothing": { ...head, n: -1 }, "half a thing": { ...head, n: 1.5 }, "names of no kind": { ...head, t: 5 }, "no mobs": { ...head, m: undefined }, "half a mob": { ...head, m: [["cow"], [0, 1, 2]] } })) assert.ok(read(text(j, body), what).error, what);
    for (let i = 0; i < 60; i++) { const k = int(0, body.length - 1); read(text(head, body.slice(0, k)), `cut at ${k}`); read(text(head, body.slice(0, k) + pick(SIGNS) + body.slice(k + 1)), `sign at ${k}`); }
    for (const t of ["|", "{}|", "null|", "[]|x", "x", "{'t':[],'n':0,'l':[]}|"]) assert.ok(read(t, t).error, t);
});

// ── a newer game's block table ──

test("a film read with a block table one name longer gives the same names, of blocks, thin things and mobs", () => {
    const own = run(openFilmSteps(PX, GARDEN.header)), later = run(openFilmSteps(PX, GARDEN.header, [...IDS, "minecraft:block_of_tomorrow"])); assert.ok(later);
    const names = (o) => [o.rec.surfaces.map((s) => s.type), o.cells.map((c) => c.type), o.beasts.map((b) => b.type)]; assert.deepEqual(names(later), names(own));
    assert.ok(names(own)[0].includes("other:lamp") && names(own)[2].includes("other:beast")); assert.deepEqual(later.words, own.words); same(later, GARDEN, "later");
    assert.ok(refused(PX, GARDEN.header, IDS.slice(0, 5)), "a table that lacks a name cannot read it");
});

// ── the room ──

const parts = (px) => { const [S, T, C] = px.slice(3).split("~"); return { S, T, C }; };
const eyeOf = (h) => v(...h.eye), away = (e, x, y, z) => Math.hypot(x - e.x, y - e.y, z - e.z);
/** How far each thin thing and mob stands from the eye. */
const distances = (o, e) => [...o.cells.map((c) => away(e, c.x + 0.5, c.y + 0.5, c.z + 0.5)), ...o.beasts.map((b) => away(e, (b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2))];

test("room: a film that fits is the same film; one that does not loses its farthest things until it does; the surfaces alone or nothing", () => {
    const s = shot(garden(700)), full = run(filmSteps(s.header, s.result)), e = eyeOf(s.header), all = run(openFilmSteps(full, s.header)), every = distances(all, e).sort((a, b) => a - b), { S, T } = parts(full); assert.ok(every.length > 100 && all.beasts.length === 3);
    for (const room of [Infinity, 108000, full.length + 7]) assert.equal(run(filmSteps(s.header, s.result, room)), full, `room ${room}`);
    let last = Infinity; const least = 3 + S.length + 2 + 7;
    for (const share of [0.95, 0.7, 0.5, 0.3, 0.1, 0.05, 0]) {
        const room = least + Math.floor(T.length * share), px = run(filmSteps(s.header, s.result, room)); assert.ok(px.length <= room, `${px.length} in ${room}`); assert.equal(run(filmSteps(s.header, s.result, room)), px, "the same again");
        const o = run(openFilmSteps(px, s.header)); assert.ok(o); assert.equal(parts(px).S, S); assert.deepEqual(o.words, all.words);
        const kept = distances(o, e).sort((a, b) => a - b); assert.ok(kept.length < last || kept.length === 0, `${kept.length} things`); last = kept.length;
        // the nearest stay, plants and mobs in one order
        assert.ok(kept.every((d, i) => Math.abs(d - every[i]) < 0.02), `share ${share}: the nearest ${kept.length} of ${every.length}`);
        // and not more is lost than it takes: a little more room than that and one more thing is in
        if (share > 0.05) assert.ok(room - px.length < T.length * 0.05 + 40, `share ${share}: ${room - px.length} signs left over`);
    }
    assert.equal(parts(run(filmSteps(s.header, s.result, least))).T, ""); for (const room of [least - 1, 100, 0, -5]) assert.equal(run(filmSteps(s.header, s.result, room)), null, `room ${room}`);
});

test("room: the far mob goes before the near plant, the near mob stays", () => {
    const s = shot(garden(700)), full = run(filmSteps(s.header, s.result)), { S, T } = parts(full), o = run(openFilmSteps(run(filmSteps(s.header, s.result, 12 + S.length + Math.floor(T.length * 0.6))), s.header));
    assert.ok(o.beasts.some((b) => b.type === "minecraft:sheep") && !o.beasts.some((b) => b.type === "minecraft:cow"), JSON.stringify(o.beasts.map((b) => b.type)));
});

test("room: a choice among thousands of things is made in small steps, few of them", () => {
    const s = shot(garden(60)), cells = []; for (let i = 0; i < 6000; i++) cells.push({ type: "minecraft:" + pick(PLANTS), x: int(-90, 90), y: int(60, 90), z: int(-90, 90), v: int(0, 9), light: int(0, 255), ox: 0.05, oz: -0.05, sink: 0 });
    const result = { rec: { ...s.result.rec, shapes: { cells } } }, S = parts(run(filmSteps(s.header, s.result))).S, room = 12 + S.length + 9000, best = [];
    for (let r = 0; r < 4; r++) { const g = filmSteps(s.header, result, room); for (let n = 0; ; n++) { const t = performance.now(), q = g.next(); best[n] = Math.min(best[n] ?? Infinity, performance.now() - t); if (q.done) { assert.ok(q.value.length <= room && q.value.length > room - 60); break; } } }
    assert.ok(best.length < 1500, `${best.length} steps`); assert.ok(Math.max(...best) < 6, `${Math.max(...best).toFixed(2)} ms in one step`);
});
