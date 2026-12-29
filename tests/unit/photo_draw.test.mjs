// developSteps (core/photo/draw.js): its answers and refusals, the size and the setting a film develops with, and that every development has its own state.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fnv, litWorld, pictureOf, run, shot } from "./photo_golden.mjs";
import { wayBack, wayTo } from "./rings.mjs";
import { developSteps } from "../../src/behavior_pack/scripts/core/photo/draw.js";
import { enlarge, enlargeRows, HOLE, holeSteps, leafSteps, moreTables, startEnlarge } from "../../src/behavior_pack/scripts/core/photo/enlarge.js";
import { openFilmSteps } from "../../src/behavior_pack/scripts/core/photo/film.js";
import { codeRgb } from "../../src/behavior_pack/scripts/core/photo/palette.js";
import { packSteps } from "../../src/behavior_pack/scripts/core/photo/picture_text.js";
import { P3_ROOM } from "../../src/behavior_pack/scripts/core/codec.js";
import { OWNER } from "../../src/behavior_pack/scripts/core/photo/compose.js";
import { depthDistance, depthOf } from "../../src/behavior_pack/scripts/core/pixel.js";
import * as px from "../../src/behavior_pack/scripts/core/pixel.js";
import { PROCESSES } from "../../src/behavior_pack/scripts/core/photo/processes.js";
import { PHOTO_SETTING, SETTINGS } from "../../src/behavior_pack/scripts/core/photo/settings.js";

/** @type {{ films: { view: string, h: any, px: string, pictures: string[], others: Record<string, string[]> }[] }} */
const FIXTURE = JSON.parse(fs.readFileSync(new URL("./fixtures/photo_v03.json", import.meta.url), "utf8"));
const film = (/** @type {string} */ v) => /** @type {(typeof FIXTURE.films)[0]} */ (FIXTURE.films.find((f) => f.view === v));
const ALL = /** @type {const} */ (["color", "bw", "night", "ir", "negative"]);
/** What the fixture has for a film's picture in a process at the size it develops with by itself. */
const golden = (/** @type {(typeof FIXTURE.films)[0]} */ f, /** @type {string} */ p) => (p === "negative" ? f.others.negative[0] : (p === "color" ? f.pictures : f.others[p])[f.h.set === 2 ? 1 : 0]);

test("draw: a process it does not have is a RangeError at the first step, before the film is looked at; names every object has are none", () => {
    for (const p of ["sepia", "", "Color", "constructor", "toString", "__proto__", "hasOwnProperty", undefined, null, 3]) assert.throws(() => developSteps("no film", {}, /** @type {any} */ (p)).next(), RangeError, String(p));
});

test("draw: a film that cannot be read, no header, a setting this version does not know: null in every process, no throw", () => {
    const f = film("made");
    for (const p of ALL) for (const [what, text, h] of /** @type {[string, any, any][]} */ ([
        ["cut", f.px.slice(0, -40), f.h], ["another version's", "F2:" + f.px.slice(3), f.h], ["empty", "", f.h], ["none", undefined, f.h], ["a 0.2 frame's text", "R1:abc", f.h],
        ["no header", f.px, null], ["no header", f.px, undefined], ["an empty header", f.px, {}], ["set 9", f.px, { ...f.h, set: 9 }], ["no set", f.px, { ...f.h, set: undefined }], ["another header", f.px, { ...f.h, tod: f.h.tod + 1 }],
    ])) assert.equal(run(developSteps(text, h, p)), null, `${p}: ${what}`);
});

test("draw: by default a picture has the size of its film's own setting, a negative 160x120; another size may be asked for", () => {
    for (const [v, id] of /** @type {const} */ ([["torches", 1], ["pond", 2], ["made", 3]])) {
        const f = film(v), set = Object.values(SETTINGS).find((s) => s.id === id); assert.equal(f.h.set, id);
        for (const p of ALL) { const q = pictureOf(f, /** @type {any} */ (undefined), p), want = p === "negative" ? [160, 120] : set?.picture; assert.deepEqual([q.w, q.h, q.codes.length], [...(want ?? []), (want ?? [0, 0])[0] * (want ?? [0, 0])[1]], `${v} ${p}`); assert.ok(q.codes instanceof Uint16Array); assert.equal(fnv(q.codes), golden(f, p), `${v} ${p}`); }
    }
    for (const p of ALL) { const q = pictureOf(film("made"), [120, 90], p); assert.deepEqual([q.w, q.h, q.codes.length], [120, 90, 10800], p); }
});

test("draw: a film shot before the setting was changed develops with its own: the scripts with the cheaper setting on give the same pictures", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "filmcam-setting-")), from = fileURLToPath(new URL("../../src/behavior_pack/scripts", import.meta.url));
    try {
        for (const d of ["core", "data"]) fs.cpSync(path.join(from, d), path.join(dir, d), { recursive: true });
        fs.writeFileSync(path.join(dir, "package.json"), '{ "type": "module" }');
        const file = path.join(dir, "core/photo/settings.js"), text = fs.readFileSync(file, "utf8"), line = "export const PHOTO_SETTING = SETTINGS.middle;"; assert.equal(text.split(line).length, 2); fs.writeFileSync(file, text.replace(line, "export const PHOTO_SETTING = SETTINGS.cheaper;"));
        const load = (/** @type {string} */ m) => import(pathToFileURL(path.join(dir, "core/photo", m)).href), changed = await load("draw.js"); assert.equal((await load("settings.js")).PHOTO_SETTING.id, 2); assert.equal(PHOTO_SETTING.id, 3);
        for (const v of ["f", "made", "torches"]) for (const p of ALL) { const f = film(v), q = run(changed.developSteps(f.px, f.h, p)); assert.equal(fnv(q.codes), golden(f, p), `${v} ${p}`); }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("draw: developments that take turns, seven steps at a time, are each what they are alone", () => {
    // one of colour beside a negative of another setting, night beside colour of the same film, infrared beside black and white, and all five of one film at once
    /** @type {[string, (typeof ALL)[number]][][]} */
    const SHIFTS = [[["f", "color"], ["torches", "negative"]], [["j", "night"], ["j", "color"]], [["pond", "color"], ["made", "negative"]], [["m", "ir"], ["k", "bw"]], [["e", "color"], ["n", "color"]], ALL.map((p) => ["made", p]), [["torches", "ir"], ["torches", "night"], ["pond", "ir"]]];
    for (const shift of SHIFTS) {
        const jobs = shift.map(([v, p]) => ({ v, p, steps: developSteps(film(v).px, film(v).h, p), /** @type {any} */ got: undefined }));
        for (let left = jobs.length; left > 0;) for (const j of jobs) for (let n = 0; n < 7 && j.got === undefined; n++) { const q = j.steps.next(); if (q.done) { j.got = q.value; left--; } }
        for (const j of jobs) assert.equal(fnv(j.got.codes), golden(film(j.v), j.p), `${j.v} ${j.p} beside ${shift.filter((s) => s[0] !== j.v || s[1] !== j.p).join(" and ")}`);
    }
});

test("draw: the ground past the land that was read is each picture's own, however they take turns", () => {
    // no film of the fixture has one: chunks that end 80 blocks away, over grass and over red sand
    const ending = (/** @type {string} */ type, /** @type {Record<string, any>} */ tints, /** @type {number} */ y) => {
        const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), tints); for (let n = 0; n < 17 * 9; n++) w.unloaded.add(`${(n % 17) - 8},${5 + Math.floor(n / 17)}`);
        w.fill(-90, y, -2, 90, y, 100, type); return shot(type, adapter, 3, { tod: 6000, yaw: 0, pitch: 20, reach: 108 });
    };
    const films = [ending("grass_block", { "minecraft:grass_block": { red: 0.573, green: 0.737, blue: 0.345 } }, 30), ending("red_sand", {}, 24)];
    for (const p of /** @type {const} */ (["color", "night"])) {
        const jobs = films.map((f) => ({ f, steps: developSteps(f.px, f.h, p, [120, 90]), /** @type {any} */ got: undefined }));
        for (let left = 2; left > 0;) for (const j of jobs) if (j.got === undefined) { const q = j.steps.next(); if (q.done) { j.got = q.value; left--; } }
        for (const j of jobs) assert.equal(fnv(j.got.codes), fnv(pictureOf(j.f, [120, 90], p).codes), `${j.f.view} ${p}`);
    }
});

test("draw: the sky's edge is as sharp whatever number the sky has: 0 in the shot's own record, another among the surfaces of its text", () => {
    let moved = 0;
    for (const f of FIXTURE.films) {
        const open = run(openFilmSteps(f.px, f.h)), r = open.rec, sky = r.surfaces.findIndex((/** @type {any} */ s, /** @type {number} */ id) => id > 0 && s.kind === 0); if (sky < 0) continue; moved++;
        // the same frame with the sky at 0, as the capture numbers it
        const at = (/** @type {number} */ id) => (id === sky ? 0 : id), a = enlarge(open, f.h, 240, 180).frame.rec, b = enlarge({ ...open, rec: { ...r, sid: r.sid.map(at) } }, f.h, 240, 180).frame.rec;
        let other = 0; for (let k = 0; k < 43200; k++) if (at(a.sid[k]) !== b.sid[k]) other++;
        assert.equal(other, 0, `${f.view}: ${other} pixels of another surface`);
    }
    assert.ok(moved > 15, `${moved} films`);
});

const v3 = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => ({ x, y, z });
const differ = (/** @type {{ codes: Uint16Array }} */ a, /** @type {{ codes: Uint16Array }} */ b) => a.codes.reduce((n, c, k) => n + (c === b.codes[k] ? 0 : 1), 0);

test("draw: a mob in the water shows through it, as the floor does, in every process; one under the floor does not", () => {
    const water = { "minecraft:water": { red: 0.118, green: 0.355, blue: 0.961 } }, look = { tod: 6000, yaw: 0, pitch: 35, reach: 96 };
    const cow = (/** @type {number} */ y, z = 6.5) => [{ typeId: "minecraft:cow", center: v3(0.5, y, z), extent: v3(0.45, 0.65, 0.45), yaw: 90 }];
    /** A pond whose floor's top is at `floor`, its surface at 63.9; the cow's feet at y - 0.65. */
    const pond = (/** @type {number} */ floor, /** @type {any[]} */ entities) => {
        const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), water); w.fill(-24, floor - 4, -2, 24, 63, 30, "stone").fill(-8, floor, 2, 8, 63, 28, "water"); return shot("pond", adapter, 3, { ...look, entities });
    };
    const of = (/** @type {any} */ f, /** @type {any} */ p) => pictureOf(f, [240, 180], p);
    // three blocks deep, and so deep that the capture finds no floor (PHOTO_WATER)
    for (const floor of [61, 20]) {
        const empty = pond(floor, []), sunk = pond(floor, cow(61.65)), bare = of(empty, "color"), cold = of(empty, "ir");
        for (const p of ALL) { const n = differ(of(empty, p), of(sunk, p)); assert.ok(n > (p === "negative" ? 100 : 200), `${p}, floor ${floor}: ${n} pixels`); }   // of some 600; a negative has few greys
        /** How far the pixels a mob's heat shows at are from the empty pond's, a channel's mean. */
        const seen = (/** @type {any} */ f) => { const hot = of(f, "ir"), c = of(f, "color"); let sum = 0, n = 0; for (let k = 0; k < 43200; k++) if (hot.codes[k] !== cold.codes[k]) { const a = codeRgb(bare.codes[k]), b = codeRgb(c.codes[k]); sum += (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3; n++; } assert.ok(n > 200, `${n}`); return sum / n; };
        const near = seen(sunk), swim = seen(pond(floor, cow(63.9))); assert.ok(swim > 2 * near, `half out of the water ${swim}, in it ${near}`);
        if (floor === 20) assert.ok(seen(pond(floor, cow(60, 8))) < near, "deeper, fainter");
    }
    // the way to it through the water ends at the thing itself, not at the plane it is painted on: at the distance in its pixel's word, within half a step of that (9 % here)
    const air = /** @type {any} */ (PROCESSES.color.air), { through } = air, off = /** @type {number[]} */ ([]);
    air.through = (/** @type {any} */ P, /** @type {any} */ q, /** @type {any} */ out) => { if (q.water && q.behind?.part === OWNER) off.push(Math.abs(q.point.t / depthDistance(depthOf(P.words[q.k])) - 1)); return through(P, q, out); };
    try { of(pond(20, cow(61.65)), "color"); } finally { air.through = through; }
    assert.ok(off.length > 200 && Math.max(...off) < 0.095, `${off.length} pixels, ${Math.max(...off)}`);
    assert.equal(differ(of(pond(61, []), "ir"), of(pond(61, cow(59.6)), "ir")), 0, "under the floor");
    const deeper = (/** @type {any} */ p, /** @type {number} */ y, /** @type {number} */ z) => differ(of(pond(20, []), p), of(pond(20, cow(y, z)), p));
    // the water's colour takes a deep thing in; heat does not fade, so infrared has a bound of its own (IR_WATER, 8 blocks along the ray)
    assert.ok(deeper("ir", 59, 9) > 100); assert.ok(deeper("color", 58, 10.5) > 20); assert.equal(deeper("ir", 58, 10.5), 0, "too deep for heat"); assert.equal(deeper("color", 44, 24), 0);
});

test("draw: any number of mobs as far away as a film can hold them", () => {
    // their order is kept as one number, distance and place in the list: past 362 blocks the place was lost, and the development threw
    const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), {}); w.fill(-24, 63, -2, 24, 63, 30, "stone");
    for (const at of [205, 220, 250]) for (let n = 1; n <= 8; n++) {
        const entities = Array.from({ length: n }, (_, i) => ({ typeId: "minecraft:cow", center: v3(at + 0.5 + i / 7, 64 + at, at + i / 3), extent: v3(0.45, 0.65, 0.45), yaw: 0 }));
        const f = shot("far", adapter, 3, { tod: 6000, yaw: -45, pitch: -35, reach: 96, entities }); assert.equal(run(openFilmSteps(f.px, f.h)).beasts.length, n, `${n} at ${at}`); assert.ok(pictureOf(f, [120, 90]), `${n} at ${at}`);
    }
});

test("draw: one left half way harms no other", () => {
    for (const at of [40, 700, 1500, 2300]) { const f = film("k"), steps = developSteps(f.px, f.h, "night"); for (let n = 0; n < at; n++) steps.next(); steps.return(/** @type {any} */ (null)); }
    for (const p of ALL) assert.equal(fnv(pictureOf(film("made"), /** @type {any} */ (undefined), p).codes), golden(film("made"), p), p);
});

test("draw: however a development ends, done, given up at any step or by an error, its state points at itself no more", () => {
    const f = film("made");
    for (const p of /** @type {const} */ (["color", "night", "ir", "negative"])) {
        const air = /** @type {any} */ (PROCESSES[p].air), { prepare } = air; /** @type {any} */ let P = null;
        air.prepare = (/** @type {any[]} */ ...a) => { P = a[0]; return prepare(...a); };
        try {
            /** @type {any} */ let S = null;
            let all = 0; for (const steps = developSteps(f.px, f.h, p); !steps.next().done;) { all++; S ??= P?.rec.surfaces.find((/** @type {any} */ s) => s.S)?.S ?? null; }
            assert.equal(wayBack(P), null, `${p}: done`);
            // the painters compose makes hold its drawing S in a function, and the picture's P.info holds the painters: S must not lead there
            assert.ok(S !== null && (p === "ir" || P.info.some(Boolean)), p); assert.equal(wayTo(S, [P, P.info]), null, `${p}: the drawing`);
            for (const part of [0.45, 0.6, 0.8, 0.97]) {
                P = null; const steps = developSteps(f.px, f.h, p); for (let n = 0; n < all * part; n++) steps.next(); if (P === null) continue;
                assert.notEqual(wayBack(P), null, `${p} ${part}: in work`); steps.return(/** @type {any} */ (null)); assert.equal(wayBack(P), null, `${p} ${part}: given up`);
            }
            const steps = developSteps(f.px, f.h, p); for (let n = 0; n < all * 0.8; n++) steps.next();
            assert.throws(() => steps.throw(new Error("a bug")), /a bug/); assert.equal(wayBack(P), null, `${p}: an error`);
        } finally { air.prepare = prepare; }
    }
    // a lantern before a block: the drawing keeps a second state for its light (S.lamp)
    const lit = film("g"), air = /** @type {any} */ (PROCESSES.color.air), { prepare } = air; /** @type {any} */ let P = null, S = null, lamp = false;
    air.prepare = (/** @type {any[]} */ ...a) => { P = a[0]; return prepare(...a); };
    try { for (const steps = developSteps(lit.px, lit.h, "color"); !steps.next().done; lamp ||= !!S?.lamp) S ??= P?.rec.surfaces.find((/** @type {any} */ s) => s.S)?.S ?? null; } finally { air.prepare = prepare; }
    assert.ok(lamp); assert.equal(wayTo(S, [P, P.info]), null, "with a light");
});

test("draw: every step is small: 60 pixels are painted in one, 240 words read; the longest is far from a tick", () => {
    for (const p of ALL) {
        const f = film("f"), n = p === "negative" ? 19200 : 43200, least = p === "ir" ? n / 60 + n / 240 : 2 * (n / 60); /** @type {number[]} */ const best = [];
        // every step's best of five rounds: what the machine does beside it hits another step each time
        for (let round = 0; round < 5; round++) { const steps = developSteps(f.px, f.h, p); for (let k = 0, t = performance.now(); ; k++) { const q = steps.next(), now = performance.now(); best[k] = Math.min(best[k] ?? Infinity, now - t); t = now; if (q.done) break; } }
        const longest = Math.max(...best); assert.ok(best.length >= least, `${p}: ${best.length} steps`); assert.ok(longest < 10, `${p}: step ${best.indexOf(longest)} took ${longest.toFixed(1)} ms`);   // 0.1 ... 0.4 ms measured, about 1 without the compiler
    }
});

// ---- holes in near leaves, and the edges of a pool's bed ----
/** The leaves' own tint: any, so that they are drawn as the game's. */
const LEAFY = Object.fromEntries(["oak", "birch", "spruce", "acacia"].map((t) => [`minecraft:${t}_leaves`, { red: 0.25, green: 0.361, blue: 0.098 }]));
/** A flat crown of leaves, 9 blocks wide (2 * half + 1) and 7 high, its near side `z` blocks away; and what else stands there. */
function crown(/** @type {string} */ type, /** @type {number} */ z, /** @type {(w: any) => void} */ more = () => {}, thick = 2, half = 4) {
    const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), LEAFY); w.fill(-half, 63, z, half, 69, z + thick - 1, type); more(w);
    // (solid: enlarged without the holes; a far crown's outline is leafSteps' in both)
    const f = shot("crown", adapter, 3, { tod: 6000, yaw: 0, pitch: 0, reach: 96 }), open = /** @type {any} */ (run(openFilmSteps(f.px, f.h))), E = startEnlarge(open, f.h, 240, 180); while (moreTables(E)); run(leafSteps(E)); enlargeRows(E, 0, 180);
    const e = enlarge(open, f.h, 240, 180), S = open.rec.surfaces, name = (/** @type {any} */ s) => (s.kind === 2 ? s.type.slice(10) : "sky"), solid = Array.from(E.out.rec.sid, (id) => S[id]), shown = Array.from(e.frame.rec.sid, (id) => S[id]);
    /** the pixels where a leaf stood and something else shows, by what shows */ const holes = new Map(); let leaves = 0, closed = 0;
    solid.forEach((s, k) => { if (name(s).endsWith("leaves")) leaves++; if (name(s).endsWith("leaves") && name(shown[k]) !== name(s)) { const q = name(shown[k]); if (!holes.has(q)) holes.set(q, []); holes.get(q).push(k); } else if (!name(s).endsWith("leaves")) { assert.ok(name(shown[k]) === name(s) || name(shown[k]).endsWith("leaves"), `${k}`); if (name(shown[k]) !== name(s)) closed++; } });
    // where the pixel's ray meets the crown's near side: [x, y] in blocks
    const at = (/** @type {number} */ k) => crownAt(k, z);
    return { f, e, E, holes, leaves, /** what the capture saw through a leaf's gap, two pixels wide, and the leaf took back */ closed, at, share: (holes.get("sky") ?? []).length / leaves, words: e.frame.words };
}
const crownAt = (/** @type {number} */ k, /** @type {number} */ z) => { const a = Math.tan(Math.PI / 6), i = k % 240, j = (k / 240) | 0; return [0.5 - ((i + 0.5) / 120 - 1) * a * (4 / 3) * (z - 0.5), 65.62 + (1 - (j + 0.5) / 90) * a * (z - 0.5)]; };
/** Blocks from a place on the crown's side to its rim. */
const toRim = (/** @type {number[]} */ [x, y]) => Math.min(x + 4, 5 - x, y - 63, 70 - y);

test("draw: near leaves have holes where the sky shows, many at the crown's rim, fewer inside, none deep in it", () => {
    for (const type of ["oak_leaves", "birch_leaves", "spruce_leaves", "acacia_leaves"]) {
        const c = crown(type, 10), near = [0, 0], inner = [0, 0], deep = [0, 0], sky = new Set(c.holes.get("sky")); assert.deepEqual([...c.holes.keys()], ["sky"], type);
        for (let k = 0; k < 43200; k++) { const r = toRim(c.at(k)); if (r < 0.1) continue; const q = r < 0.5 ? near : r < 1.5 ? inner : r > 2 ? deep : null; if (q !== null) { q[0]++; if (sky.has(k)) q[1]++; } }
        const [a, b, d] = [near, inner, deep].map(([n, h]) => h / n); assert.ok(deep[0] > 2000);
        assert.ok(a > 0.08 && a < 0.25, `${type}: ${a} at the rim`); assert.ok(b > 0.002 && b < a / 2, `${type}: ${b} further in`); assert.equal(d, 0, `${type}: deep in the crown`);
    }
});

test("draw: every kind of tree has holes of its own, the same in every development", () => {
    const set = (/** @type {string} */ t) => crown(t, 10).holes.get("sky").join(), oak = set("oak_leaves"), birch = set("birch_leaves"), spruce = set("spruce_leaves");
    assert.equal(oak, set("oak_leaves")); assert.ok(oak !== birch && birch !== spruce && oak !== spruce);
    // spruce: slits, higher than wide; so more of its holes have one above than one beside
    const [side, up] = [1, 240].map((by) => { const q = new Set(crown("spruce_leaves", 6).holes.get("sky")); return [...q].filter((k) => q.has(k + by)).length; }); assert.ok(up > side, `${up} ${side}`);
});

test("draw: leaves are solid from about 27 blocks on, the nearer the more holes; at twice the zoom twice as far", () => {
    const share = [10, 20, 24, 30, 45].map((z) => crown("oak_leaves", z).share); assert.ok(share[1] > share[2] && share[2] > 0, `${share}`); assert.deepEqual(share.slice(3), [0, 0]);
    const c = crown("oak_leaves", 30), open = /** @type {any} */ (run(openFilmSteps(c.f.px, c.f.h))), E = startEnlarge(open, { ...c.f.h, vfov: 32.2 }, 240, 180); while (moreTables(E)); run(holeSteps(E)); assert.notEqual(E.holes, null);
});

test("draw: through a hole only what stands farther away shows, with its own light; a trunk behind the crown goes on behind it", () => {
    const wall = crown("oak_leaves", 8, (w) => w.fill(-20, 50, 14, 20, 66, 14, "stone")); assert.ok(wall.holes.get("stone").length > 20 && wall.holes.get("sky").length > 100);
    for (const [k, y] of wall.holes.get("stone").map((/** @type {number} */ k) => [k, wall.at(k)[1]])) assert.ok(y < 68, `${k}: stone up at ${y}`);
    // what stands before the crown shows through none of it
    const post = crown("oak_leaves", 12, (w) => w.fill(0, 60, 8, 0, 66, 8, "stone")); assert.equal(post.holes.get("stone"), undefined); assert.ok(post.holes.get("sky").length > 50);
    // a trunk just behind the leaves, seen under them: through their holes it is seen higher up than a wall far behind would be
    const high = (/** @type {number} */ z) => { const c = crown("oak_leaves", 8, (w) => w.fill(0, 55, z, 0, 69, z, "oak_log")); return Math.max(63, ...(c.holes.get("oak_log") ?? []).map((/** @type {number} */ k) => c.at(k)[1])); }; assert.ok(high(10) > high(16) + 0.5, `${high(10)} ${high(16)}`);
    // farther off the trunk behind a crown shows no more than what else is there: its bark was single brown pixels in the leaves
    const bark = (/** @type {number} */ z) => { const c = crown("oak_leaves", z, (w) => w.fill(-1, 55, z + 2, 0, 69, z + 2, "oak_log"), 1), n = (c.holes.get("oak_log") ?? []).length; return n / c.leaves; }; assert.ok(bark(7) > 4 * bark(16), `${bark(7)} ${bark(16)}`);
    // the whole record of what shows: its word, light and glass
    const { e, E, holes } = wall, r = e.frame.rec, seen = new Set(Array.from(E.frame.words, (w, k) => [w, E.frame.rec.sid[k], E.frame.rec.over[k], E.frame.rec.light[k]].join())); for (const list of holes.values()) for (const k of list) assert.ok(seen.has([e.frame.words[k], r.sid[k], r.over[k], r.light[k]].join()), `${k}`);
});

test("draw: a pixel that looks through a hole is marked, and only it; the sun behind a crown is its glow there, not a white dot", () => {
    for (const thick of [1, 2]) { const c = crown("oak_leaves", thick === 1 ? 4 : 10, undefined, thick), open = new Set(c.holes.get("sky")), S = c.e.frame.rec.surfaces; assert.ok(open.size > 100);
        for (let k = 0; k < 43200; k++) { const leaf = /leaves$/.test(S[c.e.frame.rec.sid[k]].type ?? ""); if (leaf) assert.notEqual(c.e.frame.rec.edge[k], HOLE, `${k}`); else if (open.has(k)) assert.equal(c.e.frame.rec.edge[k], HOLE, `${k}`); } }
    // a crown before the low sun, its rim across the disc
    const { adapter, world: w } = litWorld(() => ({ L: 15, S: 15 }), LEAFY), at = { tod: 12000, yaw: 90, pitch: 0, reach: 96 }, rgb = () => { const f = shot("sun", adapter, 3, at); return { f, c: Array.from(pictureOf(f, [240, 180], "color").codes, codeRgb) }; };
    const disc = new Set(rgb().c.flatMap((c, k) => (Math.min(...c) > 235 ? [k] : []))); assert.ok(disc.size > 100, `${disc.size}`);
    w.fill(-10, 58, -6, -10, 66, 7, "oak_leaves"); const { f, c } = rgb(), edge = enlarge(/** @type {any} */ (run(openFilmSteps(f.px, f.h))), f.h, 240, 180).frame.rec.edge, there = [...disc].filter((k) => edge[k] === HOLE);
    assert.ok(there.length > 5, `${there.length} holes before the disc`); for (const k of there) assert.ok(c[k][2] < 200 && c[k][0] > 150, `${k}: ${c[k]}`);
    assert.ok([...disc].some((k) => edge[k] !== HOLE && Math.min(...c[k]) > 235), "past the rim the disc is white");
});

test("draw: an opening between two crowns is no hole in their leaves, however near another leaf is: the sun's disc in it stays white, a far thing in it stays", () => {
    // a row of crowns `far` blocks off with an opening one block wide and three high, its foot at `low`. near: two more leaves two blocks from the eye, at the picture's sides
    const row = (/** @type {boolean} */ west, /** @type {boolean} */ near, /** @type {number} */ tod, /** @type {number} */ far, /** @type {number} */ low) => {
        const { adapter, world: w } = litWorld(() => ({ L: 15, S: 15 }), LEAFY), fill = (/** @type {number[]} */ a, /** @type {number[]} */ b, type = "oak_leaves") => (west ? w.fill(-b[2], a[1], a[0], -a[2], b[1], b[0], type) : w.fill(a[0], a[1], a[2], b[0], b[1], b[2], type));
        if (far > 0) { fill([-20, 55, far], [-1, 85, far]); fill([1, 55, far], [20, 85, far]); fill([0, 55, far], [0, low - 1, far]); fill([0, low + 3, far], [0, 85, far]); }
        fill([0, 66, 60], [0, 66, 60], "red_wool"); if (near) { fill([2, 64, 2], [2, 66, 2]); fill([-2, 64, 2], [-2, 66, 2]); }
        const f = shot("opening", adapter, 3, { tod, yaw: west ? 90 : 0, pitch: 0, reach: 96 }), open = /** @type {any} */ (run(openFilmSteps(f.px, f.h)));
        assert.equal(open.words.some((/** @type {number} */ word, /** @type {number} */ k) => /leaves$/.test(open.rec.surfaces[open.rec.sid[k]].type ?? "") && depthDistance(depthOf(word)) < 4), near);   // the near leaves are in the picture
        return { f, open };
    };
    // the sun, low in the west. Where its disc stands in the opening, away from the leaves' edges, it is as white as with no tree in the picture, and no pixel there is taken for a hole
    const white = (/** @type {any} */ f) => { const codes = pictureOf(f, [240, 180], "color").codes, q = new Set(); for (let k = 0; k < 43200; k++) if (Math.min(...codeRgb(codes[k])) > 235) q.add(k); return q; }, whole = white(row(true, false, 12300, 0, 0).f);
    const disc = (/** @type {boolean} */ near, /** @type {number} */ far, /** @type {number} */ low) => {
        const { f, open } = row(true, near, 12300, far, low), now = white(f), edge = enlarge(open, f.h, 240, 180).frame.rec.edge, there = [...whole].filter((k) => { const [x, y] = crownAt(k, far); return x > 0.15 && x < 0.85 && y > low + 0.15 && y < low + 2.85; });
        for (const k of there) assert.ok(now.has(k) && edge[k] !== HOLE, `${far} blocks off${near ? ", a leaf near the eye" : ""}: ${k % 240}, ${(k / 240) | 0}`); return there.length;
    };
    // sixteen blocks off the opening is four pixels of the capture wide. The near leaves are so large that the shot's clumps of holes in THEM are six pixels wide: looked for so far round
    // the far crowns too (by the nearest leaf of the picture), the opening was a hole in those, the disc in it cut in two
    assert.ok(whole.size > 600, `${whole.size}`); assert.ok(disc(false, 16, 66) > 100); assert.ok(disc(true, 16, 66) > 100);
    // from 22 to 27 blocks off it is two or three pixels wide, the width of a hole the shot's ray goes through: where the pixels beside it saw the crowns' fronts (27 blocks off; not
    // where they caught the opening's inner sides) it was marked as one, in 0.3.2 too, and the disc in it was a strip of glow
    for (const [far, low] of [[24, 67], [26, 68], [27, 69]]) assert.ok(disc(false, far, low) > 20, `${far}`);
    // one pixel of something far, alone in the opening, became a leaf with the near leaves in the picture: a red block sixty blocks off, of which one pixel of the capture is left
    const block = (/** @type {boolean} */ near) => {
        const { f, open } = row(false, near, 6000, 16, 64), { rec, words } = open, S = rec.surfaces, red = (/** @type {number} */ id) => S[id].type === "minecraft:red_wool", [k, ...more] = [...rec.sid.keys()].filter((q) => red(rec.sid[q])); assert.ok(k > 0);
        let air = k + 120; while (S[rec.sid[air]].kind === 2) air += 120; for (const q of more) { rec.sid[q] = rec.sid[air]; words[q] = words[air]; rec.light[q] = rec.light[air]; }   // (the haze under it)
        const shown = enlarge(open, f.h, 240, 180).frame.rec; return [0, 1, 240, 241].filter((K) => red(shown.sid[2 * ((k / 120) | 0) * 240 + 2 * (k % 120) + K])).length;
    };
    assert.deepEqual([block(false), block(true)], [4, 4]);
});

test("draw: no single bright speck in a crown: a gap the capture saw alone is leaves again, a hole far from the rim shows nothing, and none shows the ground", () => {
    for (const type of ["oak_leaves", "birch_leaves", "spruce_leaves"]) {
        // a crown the capture saw no gap in, and in the middle of it, each for itself, gaps of one pixel or of two
        const { f } = crown(type, 8), seen = (/** @type {number[]} */ gap) => {
            const open = /** @type {any} */ (run(openFilmSteps(f.px, f.h))), { rec, words } = open, S = rec.surfaces, there = []; assert.equal(S[rec.sid[0]].kind, px.KIND_SKY);
            for (let j = 38; j < 56; j += 6) for (let i = 46; i < 78; i += 6) for (const b of gap) { const k = j * 120 + i + b; assert.match(S[rec.sid[k]].type, /leaves$/); rec.sid[k] = rec.sid[0]; words[k] = words[0]; there.push(k); }
            const shown = enlarge(open, f.h, 240, 180).frame.rec; let n = 0; for (const k of there) for (const K of [0, 1, 240, 241]) if (S[shown.sid[2 * ((k / 120) | 0) * 240 + 2 * (k % 120) + K]].kind === px.KIND_SKY) n++; return n / 4 / there.length;
        };
        assert.equal(seen([0]), 0, `${type}: gaps of one pixel`); assert.ok(seen([0, 1]) > 0.1, `${type}: gaps of two ${seen([0, 1])}`);
    }
    for (const type of ["oak_leaves", "birch_leaves"]) for (const k of crown(type, 10).holes.get("sky")) { const r = toRim(crownAt(k, 10)); assert.ok(r < 0.95, `${type}: ${r} blocks from the rim`); }
    // a hill's top behind the crown's foot: its ground shows through no hole, the sky above it does
    const hill = crown("oak_leaves", 8, (w) => w.fill(-30, 50, 11, 30, 61, 60, "grass_block").fill(-30, 62, 20, 30, 62, 60, "grass_block")), S = hill.e.frame.rec.surfaces; let ground = 0;
    for (const k of hill.holes.get("grass_block") ?? []) if (S[hill.e.frame.rec.sid[k]].dir === 0) ground++; assert.equal(ground, 0); assert.ok(hill.holes.get("sky").length > 100);
});

test("draw: a picture without near leaves is enlarged as before, and holes are looked for a few rows at a time", () => {
    for (const v of ["n", "cave"]) { const f = film(v), open = /** @type {any} */ (run(openFilmSteps(f.px, f.h))), E = startEnlarge(open, f.h, 240, 180); while (moreTables(E)); enlargeRows(E, 0, 180); const e = enlarge(open, f.h, 240, 180); assert.ok(!open.rec.surfaces.some((/** @type {any} */ s) => /leaves/.test(s.type)), v); assert.deepEqual([e.frame.rec.sid, e.frame.words], [E.out.rec.sid, E.out.words], v); }
    const c = crown("oak_leaves", 10), E = startEnlarge(run(openFilmSteps(c.f.px, c.f.h)), c.f.h, 240, 180); while (moreTables(E)); let n = 0; for (const _ of holeSteps(E)) n++; assert.ok(n >= 25, `${n} steps`);
});

test("draw: the steps of a pool's bed have the finer pixels' edges, not the capture's", () => {
    const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), {}); w.fill(-30, 50, -10, 30, 63, 40, "stone").fill(-8, 60, 2, 8, 63, 16, "water").fill(-8, 60, 9, 0, 61, 16, "stone").fill(-8, 60, 12, 8, 62, 16, "stone");
    const f = shot("bed", adapter, 3, { tod: 6000, yaw: 0, pitch: 28, reach: 96 }), open = /** @type {any} */ (run(openFilmSteps(f.px, f.h))), { frame, header } = enlarge(open, f.h, 240, 180), R = frame.rec, th = Math.tan(Math.PI / 6), p = (28 * Math.PI) / 180, solid = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => !/water|air/.test(String(w.get(x, y, z) ?? "air"));
    let all = 0, right = 0;
    for (let k = 0; k < 43200; k++) {
        const v = R.over[k]; if (v === 0 || R.overs[v].water === 0) continue; const s = R.surfaces[R.sid[k]]; if (s.kind !== 2) continue;
        const X = ((k % 240 + 0.5) / 120 - 1) * th * (4 / 3), Y = (1 - (((k / 240) | 0) + 0.5) / 90) * th, d = [-X, Y * Math.cos(p) - Math.sin(p), Math.cos(p) + Y * Math.sin(p)], o = header.eye, t = (s.plane - o[[1, 1, 2, 2, 0, 0][s.dir]]) / d[[1, 1, 2, 2, 0, 0][s.dir]];
        // just behind the surface the record names there must be a block, and just before it none
        const at = (/** @type {number} */ e) => solid(...(/** @type {[number, number, number]} */ (d.map((q, n) => Math.floor(o[n] + q * (t + e)))))); all++; if (at(0.002) && !at(-0.002)) right++;
    }
    assert.ok(all > 8000 && right / all > 0.985, `${right} of ${all}`);
});

test("draw: a development draws the holes and the dark corners of a pool's bed", () => {
    const c = crown("oak_leaves", 10), rgb = Array.from(pictureOf(c.f, [240, 180], "color").codes, codeRgb), sky = c.holes.get("sky"); assert.ok(sky.length > 200);
    for (const k of sky) assert.ok(rgb[k][2] > 200, `${k}: ${rgb[k]}`);
    // the floor of a pool three blocks deep, of a block with next to no pattern: beside its walls it is darker than half a block away from them
    const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), {}); w.fill(-40, 50, -40, 40, 63, 40, "white_concrete").fill(-3, 61, -3, 3, 63, 5, "water");
    const f = shot("floor", adapter, 3, { tod: 6000, yaw: 0, pitch: 55, reach: 96 }), codes = pictureOf(f, [240, 180], "color").codes, R = enlarge(/** @type {any} */ (run(openFilmSteps(f.px, f.h))), f.h, 240, 180).frame.rec, th = Math.tan(Math.PI / 6), p = (55 * Math.PI) / 180, sum = [0, 0], n = [0, 0];
    for (let k = 0; k < 43200; k++) {
        const v = R.over[k], s = R.surfaces[R.sid[k]]; if (v === 0 || s.dir !== 0 || s.plane !== 61) continue; const X = ((k % 240 + 0.5) / 120 - 1) * th * (4 / 3), Y = (1 - (((k / 240) | 0) + 0.5) / 90) * th, t = (61 - 65.62) / (Y * Math.cos(p) - Math.sin(p)), z = 0.5 + (Math.cos(p) + Y * Math.sin(p)) * t, x = 0.5 - X * t;
        const wall = Math.min(6 - z, x + 3, 4 - x), q = wall < 0.2 ? 0 : wall > 0.6 && wall < 1 ? 1 : -1; if (q >= 0) { n[q]++; sum[q] += codeRgb(codes[k])[1]; }
    }
    assert.ok(n[0] > 300 && n[1] > 300, `${n}`); const by = sum[0] / n[0] / (sum[1] / n[1]); assert.ok(by < 0.95 && by > 0.8, `${by}`);
});

test("draw: the capture's own gaps in the nearest leaves, two pixels wide and more, are drawn as fine as the other holes", () => {
    const [near, far] = [4, 10].map((z) => crown("oak_leaves", z, undefined, 1)); assert.ok(near.closed > 1000, `${near.closed}`); assert.equal(far.closed, 0);
    // a crown that fills the picture: whatever is no leaf there is a gap the capture's ray went through. Three and four blocks off its clumps of holes are up to six of the capture's pixels
    // wide: with the leaf looked for two pixels away, and asked for its own block alone, half of them stayed open (0.3.2: white blotches where a trunk stood behind a crown at 2x zoom)
    for (const z of [3, 4]) { const c = crown("oak_leaves", z, undefined, 1), gaps = 43200 - c.leaves; assert.ok(gaps > 2500 && c.closed > 0.75 * gaps, `${z} blocks: ${c.closed} of ${gaps}`); }
});

test("draw: a hole in leaves seen large is a slit, half its texel: as much sky shows in narrower pieces, and half as much of a trunk close behind", () => {
    /** How many pixels the holes are wide and high in the mean. */
    const size = (/** @type {number[]} */ list) => { const q = new Set(list); let across = 0, n = 0, up = 0, m = 0; for (const k of q) { if (!q.has(k - 1)) { n++; for (let l = 0; q.has(k + l); l++) across++; } if (!q.has(k - 240)) { m++; for (let l = 0; q.has(k + 240 * l); l++) up++; } } return [across / n, up / m]; };
    // a crown three blocks wide, its rims in the middle of the picture, where its side is seen squarely. Six blocks off a texel is a pixel and three quarters wide, eight blocks off a pixel
    // and a third: whole texels were 1.9 pixels wide and 2.2 high at six, 1.4 and 1.6 at eight
    const [six, eight] = [6, 8].map((z) => crown("oak_leaves", z, undefined, 2, 1)), [a, b] = [six, eight].map((c) => size(c.holes.get("sky")));
    assert.ok(a[0] < 1.25 * b[0] && a[1] < 1.2 * b[1] && a[0] > 1.3, `${a} at six blocks, ${b} at eight`); assert.ok(six.share > 0.05 && six.share < 0.07 && eight.share > 0.05, `${six.share}, ${eight.share}`);
    // a spruce's stay upright: higher than wide
    const [wide, high] = size(crown("spruce_leaves", 6, undefined, 2, 1).holes.get("sky")); assert.ok(high > 1.3 * wide, `${wide} wide, ${high} high`);
    // on a side seen aslant, at the picture's edge, a texel is narrow already: its holes stay whole
    const far = size(crown("oak_leaves", 6).holes.get("sky")); assert.ok(far[0] > 1.15 * a[0], `${far} at the edge, ${a} in the middle`);
    // a trunk two blocks behind one layer of leaves: four blocks off it showed on 4 % of the leaves, twice the game's
    const bark = (/** @type {number} */ z) => { const c = crown("oak_leaves", z, (w) => w.fill(-1, 55, z + 2, 0, 69, z + 2, "oak_log"), 1); return (c.holes.get("oak_log") ?? []).length / c.leaves; };
    assert.ok(bark(4) < 0.027 && bark(4) > 2 * bark(8), `${bark(4)} at four blocks, ${bark(8)} at eight`);
});

test("draw: a crown that fills the picture fits its snapshot with room to spare, in colour and in black and white", () => {
    // a wall of leaves three blocks thick, 5 to 10 blocks off: nothing but crown in the picture, a texel two pixels wide to one. The room is the snapshot's less its own text, about
    // 17,100 signs. With every step of the tile's tones up to a box of 0.8 texels (0.3.3's first try) a birch took 15,500 and 17,100 signs 5 and 6 blocks off, three times 0.3.2's,
    // and in black and white the ladder made both simpler; now 12,700 to 14,300, and 0.3.2's own worst is 14,600 (a birch nine blocks off)
    for (const [type, z] of /** @type {[string, number][]} */ ([["birch_leaves", 5], ["birch_leaves", 6], ["birch_leaves", 10], ["oak_leaves", 6]])) {
        const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), LEAFY); w.fill(-60, 20, z, 60, 110, z + 2, type);
        const f = shot("wall", adapter, 3, { tod: 6000, yaw: 0, pitch: 0, reach: 96 });
        for (const p of /** @type {const} */ (["color", "bw"])) { const q = pictureOf(f, [240, 180], p), packed = run(packSteps(q.codes, q.w, q.h, P3_ROOM - 900)); assert.equal(packed.step, 0, `${type} ${z} blocks off, ${p}: made simpler`); assert.ok(packed.pic.length < 15000, `${type} ${z} blocks off, ${p}: ${packed.pic.length} signs`); }
    }
});
