// engine/far_reader.js + engine/capture_area.js — far land in a picture (docs/v0.3-DESIGN.md, build order steps 1 and 3): land that
// is in memory without ticking is read through copies of its chunk sections, and every doubt ends in haze or in the picture of
// before 0.3. The fake world has the engine's traps (tests/unit/fakeworld.mjs: a sleeping block's type throws, land that is not
// loaded and half a bed copy as air), the shutter, the queue and the film store are the real ones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createCaptureArea, FAR_SWEEP_TICKS } from "../../src/behavior_pack/scripts/engine/capture_area.js";
import { createFarLand, sweepCopies, farAhead, GIVE_UP_AFTER } from "../../src/behavior_pack/scripts/engine/far_reader.js";
import { dimensionAdapter, frameHeader, readSnapshot, CAPTURE_W, CAPTURE_H } from "../../src/behavior_pack/scripts/engine/capture_world.js";
import { createFilmArea } from "../../src/behavior_pack/scripts/engine/film_area.js";
import { ENGINE } from "../../src/behavior_pack/scripts/engine/registry.js";
import { FAR_SECTIONS_MAX, FAR_NEIGHBOUR_MAX, FAR_COPY_PREFIX, SECTION } from "../../src/behavior_pack/scripts/core/far_read.js";
import { FAR_REACH, LAND_REACH, REACH_MAX, landDrawn } from "../../src/behavior_pack/scripts/core/reach.js";
import { basisFromRotation, rayBox, rayCamera, rayDir } from "../../src/behavior_pack/scripts/core/raymath.js";
import { openFilmSteps } from "../../src/behavior_pack/scripts/core/photo/film.js";
import { LAND } from "../../src/behavior_pack/scripts/core/photo/surface.js";
import { decodeStoreFrame } from "../../src/behavior_pack/scripts/core/codec.js";
import { frameKey } from "../../src/behavior_pack/scripts/core/film_store.js";
import { runCapture, nearestGeneral, MID_GREY } from "../../src/behavior_pack/scripts/core/capture_plan.js";
import { unpackPixel, KIND_BLOCK, KIND_HAZE } from "../../src/behavior_pack/scripts/core/pixel.js";
import { zoomFov } from "../../src/behavior_pack/scripts/core/zoom.js";
import { parseCam, CAM_DP } from "../../src/behavior_pack/scripts/core/item_data.js";
import { fakeCtx, fakeEnv, fakeDimension, fakePlayer, cameraStack, FakeStack, tick, tickUntil } from "./engine_capture_fakes.mjs";
import { wayBack } from "./rings.mjs";
import { createFakeWorld, fakeStructures } from "./fakeworld.mjs";

const SHOT = Object.freeze({ tick: 0, mode: "plain", zoom: 1, vfov: zoomFov(1), tele: false });
const HEIGHT = { min: -64, max: 320 };
const EYE = { x: 8.5, y: -58.38, z: 8.5 };
const at = (x, y, z) => ({ x, y, z });
/** The 57 chunks that tick round a player at simulation distance 4 (F153). */
const ticks57 = (cx, cz) => Math.abs(cx) <= 4 && Math.abs(cz) <= 4 && Math.abs(cx) + Math.abs(cz) <= 5;
const GRASS = { red: 0.573, green: 0.737, blue: 0.345 };
/** Three towers in front of the eye (it looks along +z) at 67, 84 and 106 blocks: all in chunks that do not tick. */
const TOWERS = { gold_block: [-20, 69], diamond_block: [8, 92], emerald_block: [40, 110] };
const tower = (w, id) => { const [x, z] = TOWERS[id]; return w.fill(x - 3, -60, z, x + 3, -44, z, id); };

/**
 * A meadow with the towers. state(cx, cz): "ticks", "asleep" or "missing" (default: the 57 chunks tick, all the rest is in
 * memory); add(w): more blocks.
 */
function meadow({ state = (cx, cz) => (ticks57(cx, cz) ? "ticks" : "asleep"), tints = { "minecraft:grass_block": GRASS }, lightFn, add } = {}) {
    const asleep = [], unloaded = [];
    for (let cx = -9; cx <= 9; cx++) for (let cz = -9; cz <= 9; cz++) { const s = state(cx, cz); if (s === "asleep") asleep.push(`${cx},${cz}`); if (s === "missing") unloaded.push(`${cx},${cz}`); }
    const w = createFakeWorld({ asleep, unloaded, tints, lightFn }).fill(-90, -61, -30, 130, -61, 124, "grass_block");
    for (const id of Object.keys(TOWERS)) tower(w, id);
    add?.(w);
    return w;
}
/**
 * A photographer with a camera and film over a world; structures: world.structureManager's fake (null: this game has none);
 * core "plan": 0.2.1's core shoots.
 */
function setup(world, { structures = fakeStructures(world), dim: dimO, load = "normal", rolls = 3, weather, core } = {}) {
    const f = fakeCtx(), env = fakeEnv({ photoCore: core }), dim = fakeDimension(f.c, world, { msPerRay: 0.005, ...dimO });
    let asked = 0;
    if (structures) env.structures = () => { asked++; return { manager: structures.manager, saveMode: structures.saveMode }; };
    f.ctx.settings.get = () => ({ captureLoad: load });
    if (weather) { f.kv.set("filmcam:wx", weather); dim.getSkyLightLevel = (l) => (l.y >= 319 ? { rain: 12, thunder: 10 }[weather] : world.getSkyLightLevel(l)); }
    const p = fakePlayer({ dim, head: EYE });
    f.c.players.push(p);
    p.inv.setItem(0, cameraStack({ v: 1, id: "cam00001", mode: "plain", zoom: 1, film: null }));
    p.inv.setItem(1, new FakeStack("filmcam:film", rolls));
    const cap = createCaptureArea(f.ctx, env, createFilmArea(f.ctx, env));
    ENGINE.viewfinder.refreshStatus = () => {};
    return { ...f, env, dim, p, cap, structures, get asked() { return asked; } };
}
/** Until the queue is empty; every tick(see) is called. */
function run(s, see = () => {}) {
    const n = tickUntil(s.c, () => { see(); return s.ctx.queue.status().size === 0; }, 6000);
    assert.ok(n >= 0, "the job ended");
    return n;
}
const shutter = (s) => s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
/** The frame i of the film in the camera as the store holds it: header (without the time it took), 0.2.1's words of it, the new core's film. */
function frame(s, i = 0) {
    const roll = parseCam(s.p.inv.items[0].getDynamicProperty(CAM_DP)).film.roll, record = s.kv.get(frameKey(roll, i));
    const f = decodeStoreFrame(record);
    assert.equal(f.ok, true);
    const { ms, ...header } = f.header;
    if (f.film === undefined) return { header, words: f.words };
    let film;
    for (const g = openFilmSteps(f.film, f.header); film === undefined;) { const s = g.next(); if (s.done) film = s.value; }
    assert.ok(film, "the film opens");
    return { header, words: film.words, rec: film.rec, film: f.film };
}
function shoot(s, see) {
    shutter(s);
    run(s, see);
    assert.deepEqual(s.c.errors, []);
    return frame(s);
}
/** The pixels whose ray only learned that land is there (0.3.1). */
const landIn = (f) => [...f.rec.sid].flatMap((id, k) => (f.rec.surfaces[id].tag === LAND && f.rec.surfaces[id].kind === KIND_HAZE ? [k] : []));
const px = (f, id) => f.header.top.find(([k]) => k === `tile.${id}.name`)?.[1] ?? 0;
const hash = (f) => createHash("sha1").update(JSON.stringify(f.header)).update(Buffer.from(f.words.buffer, f.words.byteOffset, f.words.byteLength)).digest("hex").slice(0, 16);
/** Words without a look at how the haze counts: pixels that hold a block. */
const blocks = (f) => [...f.words].map((w) => unpackPixel(w)).filter((p) => p.kind === KIND_BLOCK);

// ── the picture ──

test("towers in sleeping land at 67, 84 and 106 blocks are in the picture, its reach is 108; every copy has its spare cells, is made after the shutter's tick and gone before the frame is encoded", () => {
    const s = setup(meadow());
    shutter(s);
    assert.deepEqual([s.asked, s.structures.made.length], [0, 0], "the shutter's tick asks nothing of far land");
    let copiesAtEncoding = null, alive = 0;
    const step = s.cap.handlers.step;
    s.cap.handlers.step = (job) => {
        const n = step(job);
        alive = Math.max(alive, s.structures.alive.size);
        if (job.data.text) copiesAtEncoding ??= s.structures.alive.size;
        return n;
    };
    run(s);
    const f = frame(s);
    for (const id of Object.keys(TOWERS)) assert.ok(px(f, id) > 20, `${id}: ${px(f, id)} pixels`);
    assert.equal(f.header.reach, FAR_REACH);
    assert.ok(alive > 0 && copiesAtEncoding === 0, `${alive} copies at most, ${copiesAtEncoding} at the encoding`);
    assert.equal(s.structures.alive.size, 0);
    const names = s.structures.made.map((m) => m.name);
    assert.equal(new Set(names).size, names.length);
    for (const { name, from, to, options } of s.structures.made) {
        assert.ok(name.startsWith(FAR_COPY_PREFIX));
        assert.deepEqual(options, { saveMode: "Memory", includeEntities: false }, "in memory only, never into the world, no animal touched");
        assert.deepEqual([to.x - from.x, to.z - from.z], [SECTION + 1, SECTION + 1]);
        assert.ok(from.y === -64 || to.y - from.y === SECTION + 1);
        assert.ok(s.dim.world.asleepAt(from.x + 1, from.z + 1), "only where land sleeps");
    }
    const st = s.cap.farStatus();
    assert.deepEqual([st.with, st.without, st.last, st.open, st.reach], [1, 0, "far", 0, 108]);
    assert.ok(st.stats.drawn > 200 && st.stats.lost === 0 && st.stats.copies === names.length && st.stats.air === 0, JSON.stringify(st.stats));
    assert.equal(s.cap.last.stats.throws, 0);
});

test("sleeping land gives the words the same land gives awake: every one of them, the header too", () => {
    const lightFn = (c) => (c.z > 88 ? { L: 7, S: 6 } : { L: 15, S: 15 }); // light reads right asleep (F179)
    const plants = (w) => { for (let x = -40; x <= 60; x += 3) for (let z = 40; z < 112; z += 5) w.set(x, -60, z, ["poppy", "tall_grass", "glass_pane", "oak_leaves", "water", "glass"][(x + z + 90) % 6]); };
    const tints = { "minecraft:grass_block": GRASS, "minecraft:oak_leaves": { red: 0.541 * 0.462, green: 0.541 * 0.667, blue: 0.541 * 0.181 }, "minecraft:water": { red: 0.443 * 0.2667, green: 0.5176 * 0.6863, blue: 0.9608 } };
    const asleep = shoot(setup(meadow({ add: plants, tints, lightFn }))), s = setup(meadow({ add: plants, tints, lightFn, state: () => "ticks" })), awake = shoot(s);
    assert.deepEqual(asleep.header, awake.header);
    assert.deepEqual(asleep.words, awake.words);
    assert.ok(blocks(asleep).some((p) => p.L === 7 && p.S === 6), "the light of the sleeping land is in it");
    assert.equal(s.structures.made.length, 0, "awake land is never copied");
    assert.equal(s.cap.farStatus().last, "far", "all of it within reach ticks");
});

test("land past the reach is met and marked where the game draws its cube, asleep or awake alike, and no copy is made for it", () => {
    // two walls 103 blocks ahead at the sides, and one behind them, 118 blocks ahead and seven chunks from the eye's own: x from, x to, top, z, the nearer first.
    // The far one is in the picture as high as its cubes are near enough: to its top over the three chunks in the middle, a layer less with every chunk to the side
    const WALLS = [[-48, -29, -10, 111], [46, 63, -10, 111], [-90, 130, -1, 126]], behind = (w) => { for (const [x0, x1, top, z] of WALLS) w.fill(x0, -61, z, x1, top, z, "stone"); return w; };
    const far = setup(meadow({ add: behind })), g = shoot(far), plain = setup(meadow()), was = shoot(plain), land = new Set(landIn(g)), h = g.header, cam = rayCamera(basisFromRotation(h.yaw, h.pitch), h.w, h.h, h.vfov);
    const n = { drawn: 0, cut: 0, beside: 0 };
    for (let k = 0; k < h.w * h.h; k++) {
        const d = rayDir(cam, k % h.w, Math.floor(k / h.w)); let cell = null, first = Infinity;
        for (const [x0, x1, top, z] of WALLS) { const q = rayBox(EYE, d, at(x0, -61, z), at(x1 + 1, top + 1, z + 1)); if (q !== null && q.t < first) { first = q.t; cell = at(Math.floor(EYE.x + d.x * (q.t + 1e-6)), Math.floor(EYE.y + d.y * (q.t + 1e-6)), z); } }
        if (cell === null || g.rec.surfaces[g.rec.sid[k]].kind === KIND_BLOCK) { assert.equal(land.has(k) && cell === null, false, `pixel ${k}: land where no wall stands`); continue; }   // the towers and the meadow stand before the walls
        assert.equal(land.has(k), landDrawn(EYE, cell), `pixel ${k} met ${JSON.stringify(cell)}`); n[land.has(k) ? "drawn" : landDrawn(EYE, { ...cell, y: -60 }) ? "cut" : "beside"]++;
    }
    assert.ok(n.drawn > 2000 && n.cut > 200 && n.beside > 1000, JSON.stringify(n)); assert.ok(landIn(was).length < 5, "a tower's last edge");
    assert.deepEqual([far.structures.made.map((m) => m.from), far.cap.farStatus().stats.lost, far.cap.last.stats.throws], [plain.structures.made.map((m) => m.from), 0, 0]);
    assert.deepEqual([px(g, "stone"), g.header.reach], [0, FAR_REACH], "it is no block of the picture");
    const awake = shoot(setup(meadow({ add: behind, state: () => "ticks" }))); assert.deepEqual(landIn(awake), [...land]);
});

test("a ray ends before the first chunk that is not in memory, and a hole hides what lies behind it", () => {
    const s = setup(meadow({ state: (cx, cz) => (cx === 0 && cz === 5 ? "missing" : ticks57(cx, cz) ? "ticks" : "asleep") })), f = shoot(s);
    assert.equal(px(f, "diamond_block"), 0, "the tower in the hole");
    assert.ok(px(f, "gold_block") > 20 && px(f, "emerald_block") > 20, "the others stand beside it");
    assert.ok(f.header.reach > 70 && f.header.reach < 72, `the shortest ray ends at the hole: ${f.header.reach}`);
    const behind = setup(meadow({ state: (cx, cz) => (cz === 5 ? "missing" : ticks57(cx, cz) ? "ticks" : "asleep") })), g = shoot(behind);
    assert.deepEqual([px(g, "diamond_block"), px(g, "emerald_block")], [0, 0], "a row of missing chunks hides the land in memory behind it");
    for (const m of [...s.structures.made, ...behind.structures.made]) assert.ok(s.dim.world.loadedAt(m.from.x + 1, m.from.z + 1), "no copy of land that is not loaded");
    const none = setup(meadow({ state: (cx, cz) => (ticks57(cx, cz) ? "ticks" : "missing") }));
    shoot(none);
    assert.deepEqual([none.structures.made.length, none.cap.farStatus().last, none.cap.farStatus().without], [0, "missing", 1]);
});

test("where only the 57 chunks tick and nothing more is in memory, 108 blocks give the words and the header of 96, bit for bit", () => {
    const state = (cx, cz) => (ticks57(cx, cz) ? "ticks" : "missing");
    for (const yaw of [0, 45, 90, 137, -90]) for (const pitch of [0, 25]) {
        const w = meadow({ state }), dim = fakeDimension({ ms: 0 }, w), pose = { origin: EYE, yaw, pitch, w: 80, h: 60, vfov: 60, plantPass: true, biomeTints: true, materials: true, rayLight: true, heightRange: HEIGHT };
        const [a, b] = [REACH_MAX, FAR_REACH].map((maxReach) => runCapture({ ...pose, maxReach }, dimensionAdapter(dim, fakeEnv())));
        assert.deepEqual(b.words, a.words, `yaw ${yaw}, pitch ${pitch}`);
        assert.deepEqual([b.stats.reachMin, b.top], [a.stats.reachMin, a.top]);
    }
});

test("the header keeps a reach of 108 and clamps more; one that is no number is 96 as before", () => {
    const base = { w: CAPTURE_W, h: CAPTURE_H, mode: "plain", zoom: 1, vfov: 60, tele: 0, dim: "minecraft:overworld", biome: "", tod: 0, day: 0, moon: 0, wx: "clear", uw: 0, eye: [0, 0, 0], yaw: 0, pitch: 0, by: "", byId: "", at: 0, tick: 0, av: "0" };
    const reachOf = (reach) => frameHeader(/** @type {any} */ (base), { top: [], mobs: [], who: [] }, { reach, ms: 0 }).reach;
    assert.deepEqual([108, 200, 96, 71.26, -3, Number.NaN, Infinity].map(reachOf), [108, 108, 96, 71.3, 0, 96, 96]);
});

// ── the pictures that do not look for it ──

/** The frames of these scenes as the scripts of 0.2.1 stored them (header without its time, words). */
const V021 = Object.freeze({ clear: "899c85fc96319773", nether: "6aa2e07a0fc59522", end: "e48ac7c605a8c3d2", rain: "f0bba8c2f6645ddd", thunder: "c97010a5e2be623b", light: "899c85fc96319773", wet: "9072b19342474d91" });
const old = { core: "plan" };
const plain = { nether: { dim: { id: "minecraft:nether" } }, end: { dim: { id: "minecraft:the_end" } }, rain: { weather: "rain" }, thunder: { weather: "thunder" }, light: { load: "light" }, wet: { dim: { waterAtEye: true } } };
for (const [name, o] of Object.entries(plain)) {
    test(`${name}: no question about far land, no copy, the frame of 0.2.1 bit for bit`, () => {
        const s = setup(meadow(), { ...o, ...old }), f = shoot(s);
        assert.equal(hash(f), V021[name]);
        assert.deepEqual([s.asked, s.structures.made.length], [0, 0]);
        assert.ok(s.dim.rayOptions.every((r) => !(r.maxDistance > 300)), "no ray down a chunk");
        assert.deepEqual([s.cap.farStatus().last, s.cap.farStatus().without], [{ rain: "weather", thunder: "weather", light: "light" }[name] ?? "place", 1]);
        assert.ok(f.header.reach < REACH_MAX && px(f, "diamond_block") === 0);
        // v0.3's core the same way: what it shoots where nothing sleeps — in rain and thunder but for the towers it met behind the land that ticks: that they are there, and how far
        const t = setup(meadow(), o), g = shoot(t), awake = shoot(setup(meadow({ state: (cx, cz) => (ticks57(cx, cz) ? "ticks" : "missing") }), o)), asks = name === "rain" || name === "thunder";
        assert.deepEqual([t.asked, t.structures.made.length, g.film === awake.film, g.header], [0, 0, !asks, awake.header]);
        assert.ok(t.dim.rayOptions.every((r) => !(r.maxDistance > 300)), "no ray down a chunk");
        const land = landIn(g); assert.equal(land.length > 40, asks, `${land.length}`); assert.deepEqual(landIn(awake), []);
        if (asks) { const met = new Set(land.map((k) => k)); g.words.forEach((w, k) => { if (!met.has(k)) assert.equal(w, awake.words[k]); else { assert.equal(unpackPixel(w).kind, KIND_HAZE); assert.ok(k < g.words.length / 2, "above the horizon"); } }); }
    });
}

test("a game without a StructureManager, one that refuses the first copy and one whose copies hold nothing but air: the frame of 0.2.1 bit for bit, 'error' for the status page", () => {
    assert.equal(hash(shoot(setup(meadow(), { structures: null, ...old }))), V021.clear);
    const today = shoot(setup(meadow(), { structures: null }));
    assert.ok(today.film && today.header.reach < REACH_MAX);
    const refuse = () => { throw new Error("not in this version"); }, air = () => true;
    for (const core of ["plan", "photo"]) for (const [name, traps, made] of [["refused", { refuse }, 0], ["air", { air }, null]]) {
        const w = meadow(), s = setup(w, { structures: Object.assign(fakeStructures(w), traps), core }), f = shoot(s);
        if (core === "plan") assert.equal(hash(f), V021.clear, name);
        else assert.deepEqual([f.film === today.film, f.header], [true, today.header], name);
        const st = s.cap.farStatus();
        assert.deepEqual([st.with, st.without, st.last, st.open, st.stats.drawn], [0, 1, "error", 0, 0], name);
        if (made === null) assert.ok(st.stats.lost === GIVE_UP_AFTER && st.stats.air >= GIVE_UP_AFTER, JSON.stringify(st.stats));
        else assert.deepEqual([st.stats.refused, st.stats.copies], [1, 0], "one attempt");
        assert.equal(s.structures.alive.size, 0);
    }
});

test("where the copies fail nothing is asked past the ticking land in clear weather: drawn as fog, land that near would be a ghost", () => {
    const refuse = () => { throw new Error("not in this version"); }, w = meadow(), s = setup(w, { structures: Object.assign(fakeStructures(w), { refuse }) }), f = shoot(s);
    assert.deepEqual([landIn(f), s.cap.farStatus().last], [[], "error"]); assert.ok(f.header.reach < REACH_MAX);
});

test("a picture begun again without far land lets go of the job it began with, too", () => {
    const w = meadow(), s = setup(w, { structures: Object.assign(fakeStructures(w), { refuse: () => { throw new Error("not in this version"); } }), core: "photo" });
    shutter(s);
    const { data } = s.ctx.queue.jobOf(s.p.id), jobs = [];
    let cj = data.cj;
    Object.defineProperty(data, "cj", { get: () => cj, set: (x) => { cj = x; if (x) jobs.push(x); } });
    run(s);
    assert.equal(s.cap.last.outcome, "stored");
    assert.deepEqual([jobs.length, jobs[0].next > 0, jobs.map(wayBack)], [2, true, [null, null]]);
});

// ── the reader ──

/** One picture's far land over a world, all of it asleep but the eye's chunk; the chunk (50, 0) is not in memory. */
function reader(build, { structures, tints, now } = {}) {
    const asleep = [];
    for (let cx = -40; cx <= 40; cx++) for (let cz = -2; cz <= 2; cz++) if (cx || cz) asleep.push(`${cx},${cz}`);
    const w = createFakeWorld({ asleep, unloaded: ["50,0"], tints, shapes: Object.fromEntries(["bed", "chest", "wooden_door", "sunflower"].map((t) => [`minecraft:${t}`, "full"])) });
    build(w);
    const st = structures?.(w) ?? fakeStructures(w), dim = fakeDimension({ ms: 0 }, w);
    const base = dimensionAdapter(dim, fakeEnv()), land = createFarLand({ dim, base, eye: at(8, 70, 8), height: HEIGHT, structures: st, name: "t", now });
    /** The hit straight down on a cell. */
    const look = (x, y, z) => land.adapter.getBlockFromRay({ x: x + 0.5, y: y + 1.5, z: z + 0.5 }, at(0, -1, 0), { maxDistance: 2, includeLiquidBlocks: true, includePassableBlocks: true });
    return { w, st, dim, land, look };
}

test("a sleeping hit gives its cell's type, its states, its name and its waterlogging, and the hit's own place and face; a ticking one comes through untouched", () => {
    const { land, look, dim } = reader((w) => {
        w.set(20, 64, 3, "oak_stairs", { states: { weirdo_direction: 2, waterlogged: true } }).set(3, 64, 3, "gold_block").set(21, 64, 3, "filmcam:photo_frame", { states: { "filmcam:pic": 3 } }).set(60, 60, 3, "stone");
    });
    const hit = look(20, 64, 3);
    assert.deepEqual([hit.block.typeId, hit.block.location, hit.face, hit.faceLocation], ["minecraft:oak_stairs", at(20, 64, 3), "Up", { x: 0.5, y: 0, z: 0.5 }]);
    assert.deepEqual([hit.block.permutation.getState("weirdo_direction"), hit.block.localizationKey, hit.block.isWaterlogged], [2, "tile.oak_stairs.name", true]);
    assert.equal(hit.block.getComponent("minecraft:inventory"), undefined);
    assert.equal(land.adapter.blockState(look(21, 64, 3), "filmcam:pic"), 3, "the shipped adapter's reads work on it");
    assert.equal(land.adapter.blockName(look(21, 64, 3)), "tile.filmcam:photo_frame.name");
    assert.throws(() => dim.getBlockFromRay({ x: 20.5, y: 65.5, z: 3.5 }, at(0, -1, 0), { maxDistance: 2 }).block.typeId, /LocationInUnloadedChunk/, "what the game says itself");
    const past = land.stats.copies, only = land.adapter.getBlockFromRay({ x: 60.5, y: 65.5, z: 3.5 }, at(0, -1, 0), { maxDistance: 9, includeLiquidBlocks: true, includePassableBlocks: true }, 3);
    assert.deepEqual([only.block.location, land.stats.copies, land.stats.lost], [at(60, 60, 3), past, 0], "past `near` only the place is told, and nothing copied"); assert.throws(() => only.block.typeId);
    const before = land.stats.drawn, ticking = look(3, 64, 3);
    assert.deepEqual([ticking.block.typeId, land.stats.drawn], ["minecraft:gold_block", before]);
    assert.equal(look(25, 64, 3), undefined, "a miss stays a miss");
});

test("a bed, a double chest, a door and a tall flower that reach over a section's edge read right, on every side", () => {
    const pairs = [["bed", [31, 70, 5], [32, 70, 5]], ["bed", [36, 70, 15], [36, 70, 16]], ["chest", [47, 70, 0], [48, 70, 0]], ["chest", [40, 70, -1], [40, 70, 0]], ["wooden_door", [50, 79, 3], [50, 80, 3]], ["sunflower", [52, 63, 3], [52, 64, 3]]];
    const { land, w } = reader((world) => {
        for (const [id, p, q] of pairs) { world.set(...p, id, { states: { half: 0 }, partner: at(...q) }); world.set(...q, id, { states: { half: 1 }, partner: at(...p) }); }
    });
    for (const [id, p, q] of pairs) for (const [i, c] of [p, q].entries()) {
        // straight at the cell from a free side: from above for the upper cell, from the south for the lower one
        const stacked = p[1] !== q[1] && i === 0, hit = land.adapter.getBlockFromRay({ x: c[0] + 0.5, y: c[1] + (stacked ? 0.5 : 1.5), z: c[2] + (stacked ? 1.5 : 0.5) }, stacked ? at(0, 0, -1) : at(0, -1, 0), { maxDistance: 2, includePassableBlocks: true });
        assert.deepEqual([hit.block.typeId, hit.block.location, hit.block.permutation.getState("half")], [`minecraft:${id}`, at(...c), i], `${id} at ${c}`);
    }
    assert.deepEqual([land.stats.air, land.stats.lost], [0, 0]);
    // the trap is real: without spare cells the same halves copy as air
    const thin = fakeStructures(w).manager.createFromWorld("filmcam:thin", null, at(16, 64, 0), at(31, 79, 15), {});
    assert.equal(thin.getBlockPermutation(at(15, 6, 5)).type.id, "minecraft:air");
});

test("'air' where a ray hit is never believed: the section is copied once more; air again is haze (a throw), and that section is not copied a third time", () => {
    let wrong = 1;
    const { land, look, st } = reader((w) => { w.fill(20, 64, 3, 24, 64, 3, "stone"); }, { structures: (w) => { const f = fakeStructures(w); f.air = (_c, n) => n < wrong; return f; } });
    assert.equal(look(20, 64, 3).block.typeId, "minecraft:stone", "the second copy knows it");
    assert.deepEqual([land.stats.air, land.stats.copies, st.alive.size], [1, 2, 1], "the first copy is gone");
    assert.equal(look(21, 64, 3).block.typeId, "minecraft:stone");
    assert.equal(st.made.length, 2, "one copy serves the section");
    land.close();
    wrong = Infinity;
    const again = reader((w) => { w.fill(20, 64, 3, 24, 64, 3, "stone").set(40, 64, 3, "dirt"); }, { structures: (w) => { const f = fakeStructures(w); f.air = (c) => c.x < 30; return f; } });
    assert.equal(again.look(40, 64, 3).block.typeId, "minecraft:dirt");
    for (const x of [20, 21, 22]) assert.throws(() => again.look(x, 64, 3), /could not be read/);
    assert.deepEqual([again.land.stats.lost, again.land.stats.air, again.st.made.length], [3, 3, 3], "one copy of the dirt's section, two of the stone's");
    assert.equal(again.land.failed, false, "something was read: the picture goes on");
});

test("a structure void has no permutation in a copy: it is a void, not a doubt — no second copy, neither read nor lost, and the core looks through a whole wall of them", () => {
    const { land, look, st } = reader((w) => { w.set(20, 64, 3, "structure_void").set(21, 64, 3, "stone"); });
    for (let i = 0; i < GIVE_UP_AFTER + 1; i++) assert.equal(look(20, 64, 3).block.typeId, "minecraft:structure_void");
    const { block } = look(20, 64, 3);
    assert.deepEqual([block.localizationKey, block.isWaterlogged, block.permutation.getState("x"), land.adapter.mapColor({ block })], ["tile.structure_void.name", false, undefined, undefined]);
    assert.deepEqual([land.stats.drawn, land.stats.lost, land.stats.air, st.made.length, land.failed], [0, 0, 0, 1, false]);
    assert.equal(look(21, 64, 3).block.typeId, "minecraft:stone");
    assert.equal(land.stats.drawn, 1);
    // before the towers and above them: the first sleeping blocks the picture meets are voids alone
    const add = (w) => w.fill(-80, -60, 66, 100, -10, 66, "structure_void");
    const s = setup(meadow({ add })), asleep = shoot(s), awake = shoot(setup(meadow({ add, state: () => "ticks" })));
    assert.deepEqual(asleep.words, awake.words);
    assert.ok(px(asleep, "emerald_block") > 20);
    assert.deepEqual([s.cap.farStatus().last, s.cap.farStatus().stats.lost, s.cap.last.stats.throws], ["far", 0, 0]);
    // a game that gave no permutation for anything: the land is haze, the picture does not look through the wall at the tower
    const wall = meadow({ add: (w) => w.fill(-80, -60, 86, 100, -20, 86, "stone") }), mute = fakeStructures(wall), make = mute.manager.createFromWorld;
    mute.manager.createFromWorld = (...a) => ({ ...make(...a), getBlockPermutation: () => undefined });
    const f = shoot(setup(wall, { structures: mute }));
    assert.deepEqual([px(f, "diamond_block"), px(f, "stone")], [0, 0]);
    assert.ok([...f.words].filter((q) => unpackPixel(q).kind === KIND_HAZE).length > 1000);
});

test("the first refused copy ends the copying: what was copied still reads, the rest is haze, the game is not asked again", () => {
    let asked = 0;
    const { land, look, st } = reader((w) => { for (let cx = 1; cx <= 6; cx++) w.set(cx * 16 + 4, 64, 3, "stone").set(cx * 16 + 5, 64, 3, "dirt"); }, { structures: (w) => { const f = fakeStructures(w); f.refuse = () => { if (++asked > 2) throw new Error("no more"); }; return f; } });
    assert.equal(look(20, 64, 3).block.typeId, "minecraft:stone");
    assert.equal(look(36, 64, 3).block.typeId, "minecraft:stone");
    for (const cx of [3, 4, 5]) assert.throws(() => look(cx * 16 + 4, 64, 3), /could not be read/);
    assert.equal(asked, 3, "asked once in vain");
    assert.equal(look(21, 64, 3).block.typeId, "minecraft:dirt");
    assert.deepEqual([land.stats.refused, land.stats.copies, land.stats.lost, land.failed], [1, 2, 3, false]);
    assert.equal(land.close(), 0);
    assert.equal(st.alive.size, 0);
});

test("a picture copies at most FAR_SECTIONS_MAX sections: further ones stay haze, those copied go on reading", () => {
    const { land, look, st } = reader((w) => { for (let cx = -40; cx <= 40; cx++) for (const z of [3, 19]) w.set(cx * 16 + 4, 64, z, "stone"); });
    let read = 0, haze = 0;
    for (const z of [3, 19]) for (let cx = 1; cx <= 40; cx++) for (const s of [1, -1]) try { look(s * cx * 16 + 4, 64, z); read++; } catch { haze++; }
    assert.deepEqual([read, haze, st.alive.size, land.stats.capped], [FAR_SECTIONS_MAX, 160 - FAR_SECTIONS_MAX, FAR_SECTIONS_MAX, 160 - FAR_SECTIONS_MAX]);
    assert.deepEqual([land.stats.neighbourCapped, land.stats.neighbourRefused], [0, 0], "counted apart");
    assert.equal(look(20, 64, 3).block.typeId, "minecraft:stone");
    assert.equal(land.close(), 0);
    assert.equal(st.alive.size, 0);
});

// ── the blocks beside a struck one (blockAt) ──

/** What the core may ask of a cell's answer: its type, and a state. */
/** Bedrock under the middle of every column, but `not`: what the chunk test's ray meets (the land it stands for). */
const bedrock = (w, not = []) => { for (let cx = -40; cx <= 40; cx++) for (const cz of [0, 1]) if (!not.includes(cx)) w.set(cx * 16 + 8, -64, cz * 16 + 8, "bedrock"); return w; };
const said = (b, state) => b && [b.typeId, state === undefined ? undefined : b.getState(state)];

test("blockAt: a block, its states and air of ticking land and of sleeping land alike; undefined for land that is not in memory, outside the build height and after close() — and a ticking cell costs no copy", () => {
    const build = (w) => { bedrock(w); for (const x of [3, 20]) w.set(x, 64, 3, "stone").set(x, 65, 3, "oak_stairs", { states: { weirdo_direction: 2 } }).set(x, 66, 3, "structure_void"); };
    const { land, st } = reader(build);
    const { blockAt } = land.adapter;
    assert.deepEqual([said(blockAt(at(3, 64, 3))), said(blockAt(at(3, 65, 3)), "weirdo_direction"), said(blockAt(at(3, 67, 3)))], [["minecraft:stone", undefined], ["minecraft:oak_stairs", 2], ["minecraft:air", undefined]], "ticking");
    assert.equal(st.made.length, 0);
    assert.deepEqual([said(blockAt(at(20, 64, 3))), said(blockAt(at(20, 65, 3)), "weirdo_direction"), said(blockAt(at(20, 67, 3)))], [["minecraft:stone", undefined], ["minecraft:oak_stairs", 2], ["minecraft:air", undefined]], "asleep");
    assert.equal(blockAt(at(20, 66, 3)).typeId, "minecraft:structure_void");
    assert.equal(st.made.length, 1, "one copy for the section");
    for (const c of [at(50 * 16, 64, 3), at(3, -65, 3), at(3, 320, 3), at(20, -65, 3), at(20, 320, 3)]) assert.equal(blockAt(c), undefined, JSON.stringify(c));
    assert.deepEqual([st.made.length, land.stats.neighbourCapped, land.stats.neighbourRefused, land.stats.air, land.stats.lost], [1, 0, 0, 0, 0], "air beside a block is no doubt");
    land.close();
    assert.equal(blockAt(at(20, 64, 3)), undefined);
    // the shipped adapter alone, as a picture without far land uses it: air too, and never a throw
    const base = dimensionAdapter(fakeDimension({ ms: 0 }, reader(build).w), fakeEnv());
    assert.deepEqual([said(base.blockAt(at(3, 65, 3)), "weirdo_direction"), said(base.blockAt(at(3, 67, 3)))], [["minecraft:oak_stairs", 2], ["minecraft:air", undefined]]);
    for (const c of [at(20, 64, 3), at(50 * 16, 64, 3), at(3, -65, 3), at(3, 320, 3)]) assert.equal(base.blockAt(c), undefined, JSON.stringify(c));
});

test("blockAt: a fence across the border of ticking and sleeping land joins on both sides; a column that has gone to sleep, woken or left memory since is asked again on a later tick, land that has gone is never copied as air", () => {
    let tick = 1;
    const { land, st, w } = reader((x) => { bedrock(x, [4]).fill(12, 64, 3, 19, 64, 3, "oak_fence"); }, { now: () => tick });
    const { blockAt } = land.adapter, line = () => [14, 15, 16, 17].map((x) => blockAt(at(x, 64, 3))?.typeId ?? null), fence = "minecraft:oak_fence";
    assert.deepEqual(line(), [fence, fence, fence, fence]);
    assert.equal(st.made.length, 1, "the sleeping side's section");
    const asked = w.calls.chunks.length;
    line();
    assert.equal(w.calls.chunks.length, asked, "one tick, one question a column");
    // the photographer walks away: his own chunk falls asleep, another wakes, a third leaves memory
    tick = 2;
    w.asleep.add("0,0");
    w.asleep.delete("2,0");
    w.asleep.delete("3,0");
    w.unloaded.add("3,0");
    w.set(36, 64, 3, "stone").set(52, 64, 3, "stone");
    assert.deepEqual(line(), [fence, fence, fence, fence], "read asleep now");
    assert.equal(st.made.length, 2);
    assert.equal(blockAt(at(36, 64, 3)).typeId, "minecraft:stone");
    assert.equal(blockAt(at(52, 64, 3)), undefined, "not air: nothing is known there");
    assert.equal(st.made.length, 2);
    // known asleep on one tick, gone on the next: its copy would be all air
    assert.equal(land.adapter.isChunkLoaded(at(72, 64, 3)), false, "nothing stands there");
    w.set(72, 64, 3, "stone").set(72, -64, 8, "bedrock").set(88, 64, 3, "stone");
    assert.equal(land.adapter.isChunkLoaded(at(88, 64, 3)), true);
    tick = 3;
    w.unloaded.add("5,0");
    assert.equal(blockAt(at(88, 65, 3)), undefined);
    assert.equal(st.made.length, 2);
    assert.equal(blockAt(at(72, 64, 3)).typeId, "minecraft:stone", "missing on an earlier tick, there now");
});

test("blockAt: a copy refused for a neighbour marks its own section alone — no neighbour asks for it again, a struck block there may once more; one refused for a struck block ends all copying", () => {
    let no = [0], asked = 0;
    const { land, look, st } = reader((w) => { bedrock(w); for (let cx = 1; cx <= 5; cx++) w.fill(cx * 16 + 4, 64, 3, cx * 16 + 6, 64, 3, "stone"); }, { structures: (w) => { const f = fakeStructures(w); f.refuse = () => { if (no.includes(asked++)) throw new Error("no"); }; return f; } });
    const { blockAt } = land.adapter, s = () => { const { refused, neighbourRefused, copies } = land.stats; return [refused, neighbourRefused, copies]; };
    assert.equal(blockAt(at(20, 64, 3)), undefined, "refused: not known, never air");
    assert.equal(blockAt(at(21, 65, 3)), undefined);
    assert.deepEqual([asked, ...s()], [1, 0, 1, 0], "asked once");
    assert.equal(blockAt(at(36, 64, 3)).typeId, "minecraft:stone", "the next section is copied");
    assert.equal(look(20, 64, 3).block.typeId, "minecraft:stone", "a struck block asks once more, and gets it");
    assert.equal(blockAt(at(21, 64, 3)).typeId, "minecraft:stone", "then its neighbours read too");
    assert.deepEqual([asked, ...s()], [3, 0, 1, 2]);
    no = [3];
    assert.throws(() => look(52, 64, 3), /could not be read/);
    assert.equal(blockAt(at(68, 64, 3)), undefined);
    assert.throws(() => look(68, 64, 3), /could not be read/);
    assert.deepEqual([asked, ...s()], [4, 1, 1, 2], "after the struck block's refusal nothing is asked for");
    assert.equal(blockAt(at(37, 64, 3)).typeId, "minecraft:stone", "what was copied reads on");
    assert.equal(land.close(), 0);
    assert.equal(st.alive.size, 0);
});

test("blockAt: neighbours start no copy past FAR_NEIGHBOUR_MAX, struck blocks go on to FAR_SECTIONS_MAX; the two are counted apart", () => {
    const { land, look, st } = reader((w) => { bedrock(w); for (let cx = -40; cx <= 40; cx++) for (const z of [3, 19]) w.set(cx * 16 + 4, 64, z, "stone"); });
    const cells = [];
    for (const z of [3, 19]) for (let cx = 1; cx <= 40; cx++) for (const s of [1, -1]) cells.push(at(s * cx * 16 + 4, 64, z));
    const known = cells.map((c) => land.adapter.blockAt(c) !== undefined);
    assert.deepEqual([known.lastIndexOf(true), known.filter(Boolean).length, st.made.length], [FAR_NEIGHBOUR_MAX - 1, FAR_NEIGHBOUR_MAX, FAR_NEIGHBOUR_MAX]);
    assert.deepEqual([land.stats.neighbourCapped, land.stats.capped], [160 - FAR_NEIGHBOUR_MAX, 0]);
    let read = 0;
    for (const c of cells.slice(FAR_NEIGHBOUR_MAX)) try { look(c.x, c.y, c.z); read++; } catch { /* haze */ }
    assert.deepEqual([read, st.made.length, land.stats.capped], [FAR_SECTIONS_MAX - FAR_NEIGHBOUR_MAX, FAR_SECTIONS_MAX, 160 - FAR_SECTIONS_MAX]);
    assert.equal(land.adapter.blockAt(cells[FAR_NEIGHBOUR_MAX]).typeId, "minecraft:stone", "a copy made for a struck block serves its neighbours");
});

test("the chunk test is one question a column, and light is asked for in sleeping land; after close() nothing is copied any more", () => {
    const { land, look, dim, w, st } = reader((x) => { x.fill(17, 64, 1, 30, 64, 14, "stone"); });
    for (let i = 0; i < 5; i++) assert.equal(land.adapter.isChunkLoaded(at(24, 70, 8)), true);
    assert.equal(land.adapter.isChunkLoaded(at(50 * 16, 70, 8)), false, "nothing there");
    assert.deepEqual([w.calls.chunks.length, dim.rayOptions.length], [2, 2], "each column once");
    assert.equal(land.stats.asleepColumns, 1);
    const kept = look(20, 64, 3);
    assert.equal(land.close(), 0);
    assert.throws(() => look(20, 64, 3), /could not be read/);
    assert.equal(kept.block.isWaterlogged, false);
    assert.deepEqual([land.close(), st.alive.size, st.made.length], [0, 0, 1], "closed twice, harmless");
});

test("a chunk test whose ray throws says 'not there': a game that hides sleeping land gives the picture of before", () => {
    const { land, dim } = reader(() => {});
    dim.getBlockFromRay = () => { throw new Error("LocationInUnloadedChunkError"); };
    assert.equal(land.adapter.isChunkLoaded(at(24, 70, 8)), false);
});

test("the ground under a tall plant is read asleep too, with the borrowed tint; a cell of a chunk that is not there is no answer, and no copy is made for it", () => {
    const tints = { "minecraft:grass_block": GRASS };
    const { land, st } = reader((w) => { w.fill(16, 63, 0, 31, 63, 15, "grass_block").set(20, 64, 3, "tall_grass").fill(0, 63, 0, 15, 63, 15, "grass_block"); }, { tints });
    while (land.preparing) land.prepare();
    const under = land.adapter.tintAt(at(20, 63, 3));
    assert.equal(under.typeId, "minecraft:grass_block");
    for (const c of ["red", "green", "blue"]) assert.ok(Math.abs(under.tinted[c] - GRASS[c]) < 1e-9, c);
    assert.deepEqual(land.adapter.tintAt(at(3, 63, 3)), { typeId: "minecraft:grass_block", tinted: GRASS }, "ticking: the shipped read");
    assert.equal(st.made.length, 1);
    assert.equal(land.adapter.tintAt(at(50 * 16, 63, 3)), undefined);
    assert.deepEqual([st.made.length, land.stats.copies], [1, 1], "a useless copy would take one of the picture's");
    assert.equal(land.adapter.tintAt(at(20, -65, 3)), undefined, "below the world");
});

// ── the tint ──

test("the near tints are read before the picture's first ray, some rays a step; far grass takes the tint of the ticking land nearest to it", () => {
    // two grasses: x < 8 brownish, x ≥ 8 bluish; the far ones on both sides look the same to a script
    const brown = { red: 0.75, green: 0.72, blue: 0.33 }, blue = { red: 0.5, green: 0.76, blue: 0.5 };
    const w = meadow({ tints: { "minecraft:grass_block": (c) => (c.x < 8 ? brown : blue) } }), s = setup(w), rays = [];
    const cast = s.dim.getBlockFromRay;
    // a ray down a sleeping chunk is the chunk test, one down a ticking chunk looks for a tint
    s.dim.getBlockFromRay = (l, d, o) => { rays.push(d.y !== -1 || l.y !== 319 ? "picture" : w.asleepAt(l.x, l.z) ? "test" : "tint"); return cast(l, d, o); };
    const steps = [], step = s.cap.handlers.step;
    s.cap.handlers.step = (job) => { const n = step(job); steps.push(n); return n; };
    const f = shoot(s), first = rays.indexOf("picture");
    assert.equal(rays.slice(0, first).filter((r) => r === "tint").length, 57 * 5);
    assert.ok(!rays.slice(first).includes("tint"), "and none later");
    assert.equal(steps.slice(0, 89).filter((n) => n === 5).length, 57, "a step reads one chunk, 57 of them tick");
    // the same land awake, for truth
    const awake = shoot(setup(meadow({ tints: w.tints, state: () => "ticks" })));
    const wrong = f.words.filter((q, i) => q !== awake.words[i]).length;
    assert.ok(wrong < 0.01 * f.words.length, `${wrong} words differ along the border alone`);
});

test("a block of another add-on keeps its colour in sleeping land once a picture has read it awake: met by a ray, or looked down on behind the photographer; never read, it is mid-grey, a shape and no hole", () => {
    const RED = { red: 0.7, green: 0.2, blue: 0.15 }, tints = { "minecraft:grass_block": GRASS, "other:red_bricks": RED };
    const far = (w) => w.fill(20, -60, 100, 32, -44, 100, "other:red_bricks"), awake = (add) => shoot(setup(meadow({ add, tints, state: () => "ticks" })));
    const awakeBare = new Set(blocks(awake()).map((p) => p.albedo)), albedos = (f) => new Set(blocks(f).filter((p) => p.depth >= 29 && !awakeBare.has(p.albedo)).map((p) => p.albedo)), red = nearestGeneral([RED.red * 255, RED.green * 255, RED.blue * 255]);
    assert.ok(red !== MID_GREY && !awakeBare.has(red) && !awakeBare.has(MID_GREY), "the scene tells them apart");
    // a wall of the same bricks beside the far one, near and as high in the picture
    const beside = (w) => { far(w); w.fill(-14, -60, 30, -8, -50, 30, "other:red_bricks"); };
    assert.deepEqual(shoot(setup(meadow({ add: beside, tints }))).words, awake(beside).words, "met by a ray");
    // on the ground behind the photographer, in a cell the look down before the first ray falls on
    const behind = (w) => { far(w); w.set(8, -60, -8, "other:red_bricks"); };
    assert.deepEqual(shoot(setup(meadow({ add: behind, tints }))).words, awake(behind).words, "looked down on");
    // a path at the photographer's feet: the core draws the far wall first; the next picture knows the colour
    const path = (w) => { far(w); w.fill(5, -61, 10, 11, -61, 13, "other:red_bricks"); };
    const s = setup(meadow({ add: path, tints }));
    assert.deepEqual([...albedos(shoot(s))], [MID_GREY], "not read yet");
    shutter(s);
    run(s);
    assert.deepEqual(frame(s, 1).words, awake(path).words, "the second picture");
    // nowhere near: grey, and nothing counts as lost
    const t = setup(meadow({ add: far, tints })), f = shoot(t);
    assert.deepEqual([...albedos(f)], [MID_GREY]);
    assert.ok(px(f, "other:red_bricks") > 20, "it stands in the picture");
    assert.deepEqual([t.cap.farStatus().stats.lost, t.cap.last.stats.throws], [0, 0]);
});

test("where everything ticks no tint is looked for: the picture's rays alone", () => {
    const s = setup(meadow({ state: () => "ticks" }));
    shoot(s);
    assert.ok(s.dim.rayOptions.every((o) => o.maxDistance <= LAND_REACH * 2), "no ray down the world");
});

// ── the life of the copies ──

/** A picture stopped while its copies exist. */
function midway(o) {
    const s = setup(meadow(), { dim: { msPerRay: 0.04 }, ...o });
    shutter(s);
    assert.ok(tickUntil(s.c, () => s.structures.alive.size > 2, 500) >= 0, "copies exist");
    return { s, job: s.ctx.queue.jobOf(s.p.id) };
}

test("every way out of the queue ends with no copy: done, an error in a step, an error in the encoding, a cancel, the watchdog; the photographer leaving ends nothing", () => {
    const ways = {
        done: () => {},
        error: (_s, job) => { Object.defineProperty(job.data.cj, "next", { get() { throw new Error("a bug"); } }); },
        encoding: (_s, job) => { job.data.base = { ...job.data.base, biome: 7n }; },
        cancel: (s, job) => { s.ctx.queue.cancel(job.jobId); },
        watchdog: (_s, job) => { job.data.holdUntil = Number.POSITIVE_INFINITY; },
        left: (s) => { s.p.isValid = false; s.ctx.queue.leave?.(s.p.id); },
    };
    const outcome = { done: "stored", error: "error", encoding: "error", cancel: "cancel", watchdog: "watchdog", left: "stored" };
    for (const [name, act] of Object.entries(ways)) {
        const { s, job } = midway();
        act(s, job);
        run(s);
        tick(s.c);
        assert.equal(s.cap.last.outcome, outcome[name], name);
        assert.equal(s.structures.alive.size, 0, `${name}: copies left`);
        assert.equal(s.cap.farStatus().open, 0, name);
        assert.ok(s.structures.made.length > 2, name);
    }
});

test("three pictures at once: far land in each, one picture's copies at a time, none after", () => {
    const s = setup(meadow(), { dim: { msPerRay: 0.02 } });
    for (let i = 0; i < 3; i++) shutter(s);
    assert.equal(s.ctx.queue.status().size, 3);
    let most = 0;
    run(s, () => { most = Math.max(most, new Set([...s.structures.alive.keys()].map((n) => n.replace(/_\d+$/, ""))).size); });
    assert.equal(most, 1, "one picture's copies at a time");
    const [a, b, c] = [0, 1, 2].map((i) => frame(s, i));
    assert.ok(px(a, "emerald_block") > 20);
    assert.deepEqual([b.words, c.words], [a.words, a.words]);
    assert.deepEqual([s.cap.farStatus().with, s.structures.alive.size], [3, 0]);
});

test("the timer that looks for forgotten copies spares the picture being exposed when it goes off: that picture keeps its copies and is the same as the one before it", () => {
    const s = setup(meadow(), { dim: { msPerRay: 0.04 } }), first = shoot(s), due = s.c.timers.find((t) => t.at > s.c.tick + 100).at;
    // the second shutter so shortly before the timer that it goes off while the far land is drawn
    tick(s.c, due - s.c.tick - 6);
    shutter(s);
    const job = s.ctx.queue.jobOf(s.p.id);
    let held = null;
    while (s.ctx.queue.status().size) {
        tick(s.c);
        if (held === null && s.c.tick >= due) held = { copies: s.structures.alive.size, casting: job.data.cj !== null, open: s.cap.farStatus().open, sweeps: s.c.timers.filter((t) => t.at === due + FAR_SWEEP_TICKS).length };
    }
    assert.ok(held && held.casting && held.copies > 2 && held.open === held.copies, `the timer went off in the middle: ${JSON.stringify(held)}`);
    assert.equal(held.sweeps, 1, "it did go off, and looks again later");
    const second = frame(s, 1);
    assert.deepEqual(second.words, first.words);
    assert.deepEqual([s.cap.last.stats.throws, s.cap.farStatus().stats.lost, s.structures.alive.size], [0, 0, 0]);
});

test("nothing in the scripts asks the game to keep a structure in the world: the one save mode named is Memory, and nothing saves a copy", () => {
    const root = new URL("../../src/behavior_pack/scripts/", import.meta.url), files = readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith(".js"));
    const uses = files.flatMap((f) => [...readFileSync(new URL(f, root), "utf8").matchAll(/StructureSaveMode\s*(?:\.|\[)\s*\W?(\w+)|\b(saveToWorld|saveAs|createEmpty|createFromJigsaw)\s*\(/g)].map((m) => `${f}: ${m[1] ?? m[2]}`));
    assert.ok(uses.includes("engine/capture_env.js: Memory") && uses.every((u) => u.endsWith(": Memory")), JSON.stringify(uses));
    // the game's default is the world: every copy names its mode
    const calls = files.flatMap((f) => [...readFileSync(new URL(f, root), "utf8").matchAll(/\.createFromWorld\(.*/g)].map((m) => [f, /\{ saveMode, includeEntities: false \}\)/.test(m[0])]));
    assert.deepEqual(calls, [["engine/far_reader.js", true]]);
});

test("a copy the game will not delete is tried again by the timer; what an earlier script instance left goes at the first far picture, and nothing else", () => {
    const world = meadow(), st = fakeStructures(world), s = setup(world, { structures: st, dim: { msPerRay: 0.04 } });
    st.manager.createFromWorld(`${FAR_COPY_PREFIX}12_j3_0`, null, at(0, 0, 0), at(1, 1, 1), {});
    st.manager.createFromWorld("other:house", null, at(0, 0, 0), at(1, 1, 1), {});
    let stuck = false;
    st.stuck = () => stuck;
    shutter(s);
    assert.equal(st.alive.size, 2, "not in the shutter's tick");
    tickUntil(s.c, () => st.alive.size > 4, 500);
    assert.ok(!st.alive.has(`${FAR_COPY_PREFIX}12_j3_0`) && st.alive.has("other:house"));
    stuck = true;
    run(s);
    const left = s.cap.farStatus().open;
    assert.ok(left > 0 && st.alive.size === left + 1, `${left} stuck`);
    tick(s.c, FAR_SWEEP_TICKS);
    assert.equal(s.cap.farStatus().open, left, "still stuck");
    stuck = false;
    tick(s.c, FAR_SWEEP_TICKS);
    assert.deepEqual([s.cap.farStatus().open, [...st.alive.keys()]], [0, ["other:house"]]);
    assert.equal(s.c.timers.filter((t) => t.at > s.c.tick + 100).length, 0, "the timer rests when nothing is open");
    assert.equal(sweepCopies(/** @type {any} */ (st)), 0);
});

// ── the status page ──

test("the status page's word when no ray meets the sleeping land there is: far where far land that ticks is in the picture, 'nothing far in view' where a wall stands before it", () => {
    // it ticks up to 95 blocks ahead; a wall across the view hides all that sleeps
    const wall = (z) => (w) => w.fill(-90, -60, z, 130, -30, z, "stone"), state = (_cx, cz) => (cz <= 5 ? "ticks" : "asleep");
    for (const [z, word, counts] of [[92, "far", [1, 0]], [20, "near", [0, 1]]]) {
        const s = setup(meadow({ state, add: wall(z) })), f = shoot(s), st = s.cap.farStatus();
        assert.ok(st.stats.asleepColumns > 0 && st.stats.drawn === 0 && f.header.reach === FAR_REACH, `wall at ${z}: ${JSON.stringify(st)}`);
        assert.deepEqual([st.last, [st.with, st.without]], [word, counts], `wall at ${z}`);
    }
});


test("'far land this way': how far the land in the direction one faces is in memory, by the chunk test alone — or why a picture would not look", () => {
    const state = (cx, cz) => (ticks57(cx, cz) ? "ticks" : cz === 6 ? "missing" : "asleep");
    const s = setup(meadow({ state }));
    assert.equal(s.cap.farStatus().ahead, undefined, "the console asks for nobody");
    assert.equal(s.cap.farStatus(s.p).ahead, 87, "8.5 → 96, less a hundredth, whole blocks");
    assert.equal(s.structures.made.length, 0);
    s.p.getRotation = () => ({ x: 89, y: -90 });
    assert.equal(s.cap.farStatus(s.p).ahead, 108, "level, whatever the pitch");
    assert.equal(farAhead(dimensionAdapter(s.dim, s.env), HEIGHT, EYE, 0), 87);
    for (const [o, why] of [[plain.nether, "place"], [plain.wet, "place"], [plain.rain, "weather"], [plain.light, "light"]]) {
        const t = setup(meadow(), o);
        assert.equal(t.cap.farStatus(t.p).ahead, why);
        assert.equal(t.kv.get("filmcam:wx"), o.weather);
    }
});

test("the shutter's reads say whether the picture may look for far land", () => {
    const read = (o) => { const s = setup(meadow(), o), r = readSnapshot(s.ctx, s.env, s.p, SHOT); return [r.far, r.params.maxReach]; };
    assert.deepEqual(read({}), [null, FAR_REACH]);
    for (const o of Object.values(plain)) { const [far, reach] = read(o); assert.ok(far && reach === REACH_MAX, JSON.stringify(o)); }
});
