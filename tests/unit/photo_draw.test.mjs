// developSteps (core/photo/draw.js): its answers and refusals, the size and the setting a film develops with, and that every development has its own state.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fnv, litWorld, pictureOf, run, shot } from "./photo_golden.mjs";
import { developSteps } from "../../src/behavior_pack/scripts/core/photo/draw.js";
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

test("draw: one left half way harms no other", () => {
    for (const at of [40, 700, 1500, 2300]) { const f = film("k"), steps = developSteps(f.px, f.h, "night"); for (let n = 0; n < at; n++) steps.next(); steps.return(/** @type {any} */ (null)); }
    for (const p of ALL) assert.equal(fnv(pictureOf(film("made"), /** @type {any} */ (undefined), p).codes), golden(film("made"), p), p);
});

test("draw: every step is small: 60 pixels are painted in one, 240 words read; the longest is far from a tick", () => {
    for (const p of ALL) {
        const f = film("f"), n = p === "negative" ? 19200 : 43200, least = p === "ir" ? n / 60 + n / 240 : 2 * (n / 60); /** @type {number[]} */ const best = [];
        // every step's best of five rounds: what the machine does beside it hits another step each time
        for (let round = 0; round < 5; round++) { const steps = developSteps(f.px, f.h, p); for (let k = 0, t = performance.now(); ; k++) { const q = steps.next(), now = performance.now(); best[k] = Math.min(best[k] ?? Infinity, now - t); t = now; if (q.done) break; } }
        const longest = Math.max(...best); assert.ok(best.length >= least, `${p}: ${best.length} steps`); assert.ok(longest < 10, `${p}: step ${best.indexOf(longest)} took ${longest.toFixed(1)} ms`);   // 0.1 ... 0.4 ms measured, about 1 without the compiler
    }
});
