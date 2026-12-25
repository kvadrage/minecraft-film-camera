// The darkroom's other processes over 0.3's drawing (docs/v0.3-PLAN.md, section 5): black and white in 65 greys, night, infrared, negatives. What each picture
// is, pixel by pixel, the goldens hold (photo_golden.test.mjs); here is what a process promises, whatever the patterns become.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { litWorld, pictureOf, run, shot } from "./photo_golden.mjs";
import * as cap from "../../src/behavior_pack/scripts/core/capture_plan.js";
import * as dev from "../../src/behavior_pack/scripts/core/develop.js";
import * as px from "../../src/behavior_pack/scripts/core/pixel.js";
import { createCompose, endCompose, stepCompose } from "../../src/behavior_pack/scripts/core/photo/compose.js";
import { enlargeRows, moreTables, startEnlarge } from "../../src/behavior_pack/scripts/core/photo/enlarge.js";
import { openFilmSteps } from "../../src/behavior_pack/scripts/core/photo/film.js";
import { codeOf, codeRgb } from "../../src/behavior_pack/scripts/core/photo/palette.js";
import * as patterns from "../../src/behavior_pack/scripts/core/photo/patterns.js";
import { frameGround, preparePicture } from "../../src/behavior_pack/scripts/core/photo/picture.js";
import { NEGATIVE, PROCESSES } from "../../src/behavior_pack/scripts/core/photo/processes.js";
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
    // two walls side by side: the left one was read, the other one is 8 blocks farther and was only met
    const { adapter, world: w } = litWorld(() => ({ L: 15, S: 15 }), {}); w.fill(0, 40, 106, 90, 100, 106, "stone").fill(-90, 40, 114, -1, 100, 114, "stone"); let seen = 0;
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
        assert.ok(n > 1500, `${v}: ${n} pairs`); assert.ok(is < 0.25 * was, `${v}: from pixel to pixel ${(was / n).toFixed(2)}, now ${(is / n).toFixed(2)}`);
    }
});
test("infrared: its two passes stop every 240 words read and every 60 pixels blended", () => {
    const w = 120, h = 90, steps = /** @type {any} */ (PROCESSES.ir.heat)({ w, h, words: new Uint32Array(w * h).fill(word({ dc: 30 })), pix: 0.0064 }, new Uint16Array(w * h)); let n = 0; while (!steps.next().done) n++;
    assert.equal(n, (w * h) / 240 + (w * h) / 60);
});
