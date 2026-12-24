// Far haze (core/capture_plan.js HAZE_FAR_PAST, core/develop.js): a ray read past 96 blocks that met nothing is the sky along
// its ray and never the ground the development guesses. That guess follows the shade of the far leaves and grass, and for
// land read asleep the shade is borrowed (F185): a strip of false ground stood at the horizon. And the other half: a frame of
// before 0.3 (no ray past 96 blocks) is captured and developed exactly as it was.
//
// fixtures/false_ground_pairs.jsonl: four views of the research captures of 2026-12-22, each with its land asleep and awake, shot by
// the 0.2.1 core at reach 108 (falseCells: the cells that showed the flaw; no names, no mobs).
// fixtures/developed_v021.json: how 0.2.1 developed the frames of captures_v02.jsonl and world_v012.json (SHA-1, 16 digits).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as cap from "../../src/behavior_pack/scripts/core/capture_plan.js";
import * as dev from "../../src/behavior_pack/scripts/core/develop.js";
import * as codec from "../../src/behavior_pack/scripts/core/codec.js";
import * as pix from "../../src/behavior_pack/scripts/core/pixel.js";
import { rayDir } from "../../src/behavior_pack/scripts/core/raymath.js";
import { createFakeWorld } from "./fakeworld.mjs";
import { captures } from "./captures.mjs";

const PROCESSES = ["color", "bw", "night", "ir", "negative"];
const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const HAZE = 1, kind = (w) => w >>> 30, code = (w) => (w >>> 4) & 31;
const haze = (dc) => pix.hazeWord(dc) >>> 0;
const recode = (words, from, to) => words.map((w) => (kind(w) === HAZE && code(w) === from ? haze(to) : w));
const print = (o) => createHash("sha1").update(Buffer.from(o.buffer, o.byteOffset, o.byteLength)).digest("hex").slice(0, 16);
const develop = (header, words, process = "color", opts) => {
    const ctx = dev.prepareDevelop(header, process, opts), out = new Uint16Array(ctx.w * ctx.h);
    dev.developRows(ctx, words, out, 0, ctx.h);
    return out;
};
/** Cells whose raw word is the same in both frames and whose developed colour is not: the frame's guess, not the land. */
const falseCells = (a, b, pa, pb) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] === b[i] && pa[i] !== pb[i]) n++; return n; };
const visibleCells = (a, b, pa, pb) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] === b[i] && pa[i] !== pb[i]) { const p = dev.codeColor(pa[i]), q = dev.codeColor(pb[i]); if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 25) n++; } return n; };
const decode = (rec) => { const f = codec.decodeStoreFrame(rec); assert.equal(f.ok, true, f.reason); return f; };
const shoot = (params, world) => { const job = cap.createCapture(params, world); while (!cap.captureDone(job)) cap.stepCapture(job, 4096); return cap.captureResult(job); };
const RULES = { plantPass: true, mobModels: true, ownBlocks: true, biomeTints: true, materials: true };
const HEADER = { v: 1, w: 80, h: 60, pal: 1, mode: "plain", zoom: 1, vfov: 60, tele: 0, dim: "minecraft:overworld", biome: "minecraft:savanna", tod: 6000, day: 0, moon: 0, wx: "clear", uw: 0, eye: [0.5, 101, 0.5], yaw: 180, pitch: 20, reach: 108 };

test("the cause in small: two shots of one scene that differ in the far leaves' shade alone develop the same haze", () => {
    // a meadow 40 blocks under the eye, a dark oak forest 20 blocks under it from 41 to 72 blocks out, then nothing: a cliff
    const land = createFakeWorld();
    land.fill(-70, 60, -40, 70, 60, 4, "grass_block").fill(-70, 80, -72, 70, 80, -41, "dark_oak_leaves").fill(-70, 61, -41, 70, 80, -41, "dark_oak_leaves");
    const grass = { red: 0.573, green: 0.737, blue: 0.345 }, savanna = { red: 0.369, green: 0.348, blue: 0.089 }, plains = { red: 0.25, green: 0.361, blue: 0.098 };
    const shot = (leaf) => shoot({ origin: { x: 0.5, y: 101, z: 0.5 }, yaw: 180, pitch: 20, w: 80, h: 60, vfov: 60, maxReach: 108, ...RULES, sky: HEADER }, Object.assign(Object.create(land), {
        mapColor: (hit) => (hit.block.typeId === "minecraft:grass_block" ? grass : leaf),
        tintAt: (at) => { const typeId = land.get(at.x, at.y, at.z); return typeId ? { typeId, tinted: grass } : undefined; },
    })).words;
    const awake = shot(savanna), asleep = shot(plains); // the forest's own shade, and the shade borrowed from near land
    let leaves = 0;
    for (let i = 0; i < awake.length; i++) if (awake[i] !== asleep[i]) { leaves++; assert.ok(kind(awake[i]) === 2 && kind(asleep[i]) === 2 && code(awake[i]) === code(asleep[i]), "only the leaves' look may differ"); }
    assert.ok(leaves > 500, `${leaves} leaf words differ`);
    // the scene is a real case: the same two shots with today's code for far haze show the flaw, the ground guessed 20 blocks too high
    const a = recode(awake, 31, 30), b = recode(asleep, 31, 30), old = [develop(HEADER, a), develop(HEADER, b)];
    assert.equal(falseCells(a, b, ...old), 310, "with today's word");
    assert.equal(visibleCells(a, b, ...old), 278, "with today's word, plain to see");
    for (const p of PROCESSES) assert.equal(falseCells(awake, asleep, develop(HEADER, awake, p), develop(HEADER, asleep, p)), 0, `cells of false ground (${p})`);
});

test("a far haze word is the sky along its ray, a steep one the plain fog, never the frame's ground", () => {
    const N = 160 * 120, far = new Uint32Array(N).fill(haze(31)), sky = new Uint32Array(N).fill(pix.SKY_WORD >>> 0);
    // a quarter of the picture is far grass (code 27, about 62 blocks) that votes for a ground, and a strip of rays cut at
    // code 28 gives the frame the median reach without which no vote is held: there is a guess, and it must not matter
    const grass = pix.packPixel({ kind: 2, albedo: 104, light: 15, sky: 15, heat: 1, face: 0, depth: 27, flags: 8 }) >>> 0;
    let skyCells = 0, fogCells = 0, nearLimit = [0, 0];
    // the last view's sun stands under the horizon: its glow tells the sky from the fog on both sides of the limit
    for (const view of [{ tod: 13000, yaw: 90, pitch: 10 }, { tod: 13000, yaw: 90, pitch: 40 }, { tod: 6000, yaw: 0, pitch: 90 }, { tod: 1000, yaw: -90, pitch: 30 }, { tod: 18000, yaw: 0, pitch: 60 }, { tod: 14500, yaw: 90, pitch: 28 }]) {
        const header = { ...HEADER, w: 160, h: 120, eye: [0.5, 250, 0.5], ...view }, label = JSON.stringify(view);
        const words = far.map((w, i) => (i % 160 < 40 ? grass : i % 160 < 50 ? haze(28) : w)), ctx = dev.prepareDevelop(header, "color");
        dev.bindFrame(ctx, words);
        assert.ok(ctx.ground, `${label}: the frame has a guess`);
        for (const process of PROCESSES) {
            const p = develop(header, words, process), s = develop(header, sky, process), f = develop(header, far, process, { hazeGround: false });
            for (let i = 0; i < N; i++) {
                if (words[i] !== far[i]) continue;
                const x = i % 160, d = rayDir(ctx.cam, x, (i - x) / 160), down = (Math.asin(-d.y) * 180) / Math.PI;
                if (down <= 0 || Math.abs(down - 28) < 0.1) continue; // above the horizon: the sky already; 28 degrees: the limit itself
                const shallow = down < 28 && process !== "ir", want = shallow ? s[i] : f[i]; // infrared keeps the plain haze everywhere
                if (process === "color" && s[i] !== f[i]) { down < 28 ? skyCells++ : fogCells++; if (Math.abs(down - 28) < 4) nearLimit[+(down > 28)]++; } // the cells that tell the two apart
                assert.equal(p[i], want, `${label}, ${process}, ${down.toFixed(1)} degrees down: ${shallow ? "the sky" : "the fog"}`);
            }
        }
    }
    assert.ok(skyCells > 100 && fogCells > 100 && Math.min(...nearLimit) > 100, `cells that tell the sky from the fog: ${skyCells} shallow, ${fogCells} steep, within 4 degrees of the limit ${nearLimit}`);
});

test("beside rays that ended early, far haze counts in the vote as the code before it: those rays keep the ground they had before there was far haze", () => {
    // three quarters of the rays below the horizon met nothing in 108 blocks, the last strip ended at code 28; the grass between
    // them lies at code 26 (54 blocks): half of code 30's distance, so it votes, but less than half of code 31's
    const header = { ...HEADER, w: 160, h: 120, eye: [0.5, 90, 0.5], tod: 6000, pitch: 25 };
    const grass = pix.packPixel({ kind: 2, albedo: 104, L: 15, S: 15, heat: 1, face: 0, depth: 26, flags: 8 }) >>> 0;
    assert.ok(26 === pix.depthCode(54) && pix.depthDistance(26) > pix.depthDistance(30) / 2 && pix.depthDistance(26) < pix.depthDistance(31) / 2);
    const words = Uint32Array.from({ length: 160 * 120 }, (_, i) => (i % 160 < 20 ? grass : i % 160 < 40 ? haze(28) : haze(31))), before = recode(words, 31, 30);
    const bound = (w) => { const ctx = dev.prepareDevelop(header, "color"); dev.bindFrame(ctx, w); return ctx.ground; };
    assert.ok(bound(before), "before: a ground");
    assert.deepEqual(bound(words), bound(before));
    for (const p of PROCESSES) {
        const now = develop(header, words, p), then = develop(header, before, p), bare = develop(header, words, p, { hazeGround: false });
        let cut = 0, drawn = 0;
        for (let i = 0; i < words.length; i++) if (words[i] === haze(28)) { cut++; assert.equal(now[i], then[i], `${p}, cell ${i}`); if (now[i] !== bare[i]) drawn++; }
        assert.ok(cut === 2400 && (p === "ir" || drawn > 1000), `${p}: ${drawn} of ${cut} cells show the ground`);
    }
});

test("the capture writes far haze for a clean miss read past 96 blocks and for nothing else", () => {
    const P = { origin: { x: 0.5, y: 80.5, z: 0.5 }, yaw: 180, pitch: 20, w: 80, h: 60, vfov: 60, maxReach: 108 };
    const hist = (r) => { const h = {}; for (const w of r.words) if (kind(w) === HAZE) h[code(w)] = (h[code(w)] ?? 0) + 1; return h; };
    assert.deepEqual(hist(shoot(P, createFakeWorld())), { 31: 4166 }, "open air");
    assert.deepEqual(hist(shoot({ ...P, maxReach: 96 }, createFakeWorld())), { 30: 4166 }, "open air at today's reach");
    assert.deepEqual(hist(shoot({ ...P, maxReach: 97 }, createFakeWorld())), { 31: 4166 }, "open air one block past today's reach");
    const layers = createFakeWorld();
    layers.set(0, 80, 0, "oak_leaves").fill(-20, 60, -3, 20, 100, -3, "structure_void").fill(-20, 60, -5, 20, 100, -5, "barrier").fill(-20, 60, -7, 20, 100, -7, "glass");
    assert.deepEqual(hist(shoot(P, layers)), { 30: 4800 }, "a pixel that ran out of hops saw nothing: it is no far haze");
    const wall = createFakeWorld({ notTicking: ["-3,-3", "-2,-3", "-1,-3", "0,-3", "1,-3", "2,-3", "3,-3"] });
    wall.fill(-60, 40, -40, 60, 78, -40, "stone");
    assert.deepEqual(hist(shoot(P, wall)), { 30: 3360, 31: 806 }, "a cast that threw is no far haze");
    const west = []; for (let cx = -9; cx < 0; cx++) for (let cz = -9; cz < -3; cz++) west.push(`${cx},${cz}`);
    const cut = hist(shoot(P, createFakeWorld({ unloaded: west })));
    assert.ok(cut[31] === 2083 && !cut[30] && Object.keys(cut).every((dc) => dc === "31" || (dc >= 25 && dc <= 29)), `rays that ended at a chunk not in memory keep their distance: ${JSON.stringify(cut)}`);
});

test("views whose development showed false ground show none, in every process", () => {
    for (const { view, falseCells: recorded, asleep, awake } of fixture("false_ground_pairs.jsonl").trimEnd().split("\n").map((l) => JSON.parse(l))) {
        const a = decode(asleep), c = decode(awake);
        assert.equal(falseCells(a.words, c.words, develop(a.header, a.words), develop(c.header, c.words)), recorded, `${view}: with the words as they were shot the flaw is there`);
        // the frames were shot with one depth code for 96 and 108 blocks (30); every ray of theirs was read past HAZE_FAR_PAST
        assert.ok(a.header.reach > cap.HAZE_FAR_PAST && c.header.reach > cap.HAZE_FAR_PAST);
        const wa = recode(a.words, 30, 31), wc = recode(c.words, 30, 31);
        for (const p of PROCESSES) assert.equal(falseCells(wa, wc, develop(a.header, wa, p), develop(c.header, wc, p)), 0, `${view}, ${p}: cells of false ground`);
        // rays that ended early beside it (land not in memory) keep the guess; the far haze does not hang on it
        const half = (words) => words.map((w, i) => (kind(w) === HAZE && i % 160 < 80 ? haze(28) : w)), ha = half(wa), hc = half(wc);
        const pa = develop(a.header, ha), pc = develop(c.header, hc);
        for (let i = 0; i < ha.length; i++) if (i % 160 >= 80 && ha[i] === hc[i]) assert.equal(pa[i], pc[i], `${view}, cell ${i}: false ground on a ray read past 96 blocks`);
    }
});

test("a frame of before 0.3 develops exactly as 0.2.1 developed it, in every process", () => {
    const v021 = JSON.parse(fixture("developed_v021.json")), frames = captures().map((c) => [`captures_v02.jsonl|${c.key}`, c]);
    for (const [k, v] of Object.entries(JSON.parse(fixture("world_v012.json")).world)) if (k.startsWith("filmcam:fr|")) frames.push([`world_v012.json|${k}`, decode(v)]);
    assert.deepEqual(frames.map(([name]) => name).sort(), Object.keys(v021).sort());
    for (const [name, f] of frames) {
        assert.ok(f.words.every((w) => kind(w) !== HAZE || code(w) <= 30), `${name}: holds no far haze`);
        for (const [p, process, opts] of [...PROCESSES.map((q) => [q, q]), ["as020", "color", dev.DEVELOP_V020]]) assert.equal(print(develop(f.header, f.words, process, opts)), v021[name][p], `${name}, ${p}`);
    }
});

/** The words of 40 random scenes at reach 96 as the core of 0.2.1 stored them (SHA-1 over the scenes' own, 16 digits). */
const V021_SCENES = "01b4de0520e26e98";
test("a shutter that reads 96 blocks stores the words 0.2.1 stored: 40 random scenes, no far haze", () => {
    let seed = 7, hazes = 0, all = "";
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff, at = (n) => Math.floor(rnd() * n);
    const ids = ["grass_block", "stone", "oak_leaves", "glass", "white_stained_glass", "poppy", "short_grass", "water", "oak_log", "glass_pane", "structure_void", "spruce_leaves", "torch", "sand"];
    for (let n = 0; n < 40; n++) {
        const chunk = () => `${at(13) - 6},${at(13) - 6}`, clear = (c) => c !== "0,0";
        const w = createFakeWorld({ unloaded: [chunk(), chunk()].filter(clear), notTicking: [chunk()].filter(clear), tints: { "minecraft:grass_block": { red: 0.573, green: 0.737, blue: 0.345 }, "minecraft:oak_leaves": { red: 0.25, green: 0.361, blue: 0.098 } } });
        for (let x = -50; x <= 50; x++) for (let z = -50; z <= 50; z++) if (rnd() > 0.3) w.set(x, 64, z, rnd() < 0.05 ? "water" : "grass_block");
        for (let i = 0; i < 400; i++) w.set(at(90) - 45, 65 + at(6), at(90) - 45, ids[at(ids.length)]);
        const params = { origin: { x: 0.5 + rnd() * 4, y: 66 + rnd() * 40, z: 0.5 + rnd() * 4 }, yaw: rnd() * 360 - 180, pitch: rnd() * 60 - 10, w: 80, h: 60, vfov: 60, maxReach: 96, adaptive: true, ...(n % 3 ? RULES : {}), sky: HEADER };
        const r = shoot(params, w);
        all += print(r.words);
        for (const q of r.words) if (kind(q) === HAZE) { hazes++; assert.ok(code(q) <= 30, `scene ${n}`); }
    }
    assert.ok(hazes > 10000, `${hazes} haze words seen`);
    assert.equal(print(new TextEncoder().encode(all)), V021_SCENES);
});
