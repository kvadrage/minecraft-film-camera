// 0.3's capture (core/photo/capture.js) over the fake world: glass, ice, water, leaves, black cells, far haze, the ceilings, the header's counters. What a
// photo looks like as a whole is held by photo_golden.test.mjs, the thin things by photo_thin.test.mjs, the film's text by photo_film.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeWorld, photoWorld, defaultShape } from "./fakeworld.mjs";
import { wayBack } from "./rings.mjs";
import * as P from "../../src/behavior_pack/scripts/core/photo/capture.js";
import * as V2 from "../../src/behavior_pack/scripts/core/capture_plan.js";
import { settingOf } from "../../src/behavior_pack/scripts/core/photo/settings.js";
import { createPoint, LAND, pointOn, rayModelPart } from "../../src/behavior_pack/scripts/core/photo/surface.js";
import { SKY_WORD, hazeWord, depthCode, unpackPixel, KIND_BLOCK, FLAG_WATER, FLAG_GLASS } from "../../src/behavior_pack/scripts/core/pixel.js";
import { rayDir, rayBox } from "../../src/behavior_pack/scripts/core/raymath.js";
import { landDrawn } from "../../src/behavior_pack/scripts/core/reach.js";

const v = (x, y, z) => ({ x, y, z });
const EYE = v(0.5, 65.6, 0.5), CLEAR = { dim: "minecraft:overworld", biome: "minecraft:plains", tod: 6000, wx: "clear", uw: 0 };
const BASE = { origin: EYE, yaw: 0, pitch: 0, vfov: 60, w: 40, h: 30, maxReach: 96, heightRange: { min: -64, max: 320 }, sky: CLEAR, air: settingOf(3).air };
/** One photo of a fake world: the job, what it shot, the casts it told, the world as asked. */
function shoot(world, pose = {}, step = 7) {
    const seen = world.asked ? world : photoWorld(world), job = P.createCapture({ ...BASE, ...pose }, seen);
    let casts = 0; while (!P.captureDone(job)) casts += P.stepCapture(job, step);
    return { job, casts, seen, ...P.captureResult(job) };
}
/** The type of the block a pixel ends on ("" sky or haze), of the glass and of the water before it. */
const typeOf = (r, k) => r.rec.surfaces[r.rec.sid[k]].type;
const glassOf = (r, k) => { const o = r.rec.overs[r.rec.over[k]]; return o && o.glass ? r.rec.surfaces[o.glass].type : ""; };
const waterOf = (r, k) => { const o = r.rec.overs[r.rec.over[k]]; return o && o.water ? r.rec.surfaces[o.water].type : ""; };
const pixels = (r) => Array.from({ length: r.rec.w * r.rec.h }, (_, k) => k);
const ground = (w, id = "stone") => w.fill(-40, 63, -40, 40, 63, 60, id);

// ── the tables ──

test("the rules' tables and numbers are 0.2.1's", () => {
    for (const name of ["OWN_BLOCK_COLORS", "GROUND_TINTED", "GRASS_SPRITES", "TINTED_LEAVES", "PLAINS_GRASS_TINT", "LEAF_FACES", "SAND_FACES", "SAND_FACE_IDS", "PLANT_COLORS", "LEAF_COLORS", "GREEN_LEAVES", "REEDS_TEXTURE", "NOT_THIN",
        "SKY_MIN_DY", "HAZE_FAR_PAST", "EXIT_STEP", "PLANT_NEAR", "MODEL_MIN_ROWS", "TOP_BLOCKS", "PLAYER_MIN_PX", "MID_GREY", "FULL_LIGHT"]) {
        assert.notEqual(P[name], undefined, name); assert.deepEqual(P[name], V2[name], name);
    }
    assert.deepEqual(P.FOLIAGE_RULES.map(String), V2.FOLIAGE_RULES.map(String));
    assert.deepEqual([...P.glassFamily()].sort(), [...V2.glassFamily()].sort());
    for (const rgb of [[82, 105, 51], [146, 188, 88], [200, 30, 30], [12, 12, 40]]) assert.equal(P.nearestGeneral(rgb), V2.nearestGeneral(rgb));
});

// ── the job ──

test("a job: refuses what no photo is, says when it is not finished, has one result, is the same in any steps", () => {
    const w = ground(createFakeWorld()).fill(-6, 64, 9, 6, 68, 9, "oak_planks").set(1, 64, 5, "short_grass"), world = photoWorld(w);
    for (const bad of [{ w: 0 }, { h: 1.5 }, { w: 400, h: 400 }, { vfov: 0 }, { vfov: 180 }, { origin: v(NaN, 0, 0) }, { maxReach: "96" }, { aspect: 0 }]) assert.throws(() => P.createCapture({ ...BASE, ...bad }, world), undefined, JSON.stringify(bad));
    const job = P.createCapture(BASE, world);
    assert.equal(P.stepCapture(job, 0), 0); assert.equal(P.stepCapture(job, 0.5), 0); assert.equal(job.next, 0);
    P.stepCapture(job, 100); assert.equal(P.captureDone(job), false); assert.throws(() => P.captureResult(job), /not finished/);
    P.stepCapture(job, Infinity); assert.equal(P.captureDone(job), true); assert.equal(P.stepCapture(job, 5), 0);
    const r = P.captureResult(job); assert.equal(P.captureResult(job), r);
    for (const n of [1, 13]) { const o = shoot(w, {}, n); assert.deepEqual([o.words, o.rec.sid, o.rec.over, o.rec.light, o.rec.extra, o.rec.surfaces, o.counters], [r.words, r.rec.sid, r.rec.over, r.rec.light, r.rec.extra, r.rec.surfaces, r.counters]); }
});

test("a job let go, finished or half way, holds nothing that points back at it; what it shot stays", () => {
    const w = ground(createFakeWorld()).fill(-6, 64, 9, 6, 68, 9, "glass").fill(-4, 64, 5, 4, 64, 6, "poppy").fill(-3, 64, 7, 3, 66, 7, "oak_leaves");
    const { job, rec, words } = shoot(w); assert.equal(wayBack(job), "hit.job"); P.endCapture(job); assert.equal(wayBack(job), null);
    for (const f of Object.values(job)) assert.notEqual(typeof f, "function", "a function made with the job knows it");
    const r = P.captureResult(job); assert.deepEqual([r.rec === rec, r.words === words, rec.surfaces.length > 3], [true, true, true]);
    const half = P.createCapture(BASE, photoWorld(w)); P.stepCapture(half, 300); P.endCapture(half); assert.equal(wayBack(half), null);
});

test("a job tells every cast it makes, and two photos may take turns", () => {
    const w = ground(createFakeWorld()).fill(-6, 64, 9, 6, 68, 9, "glass").fill(-6, 64, 12, 6, 66, 12, "blue_stained_glass").fill(-4, 64, 5, 4, 64, 6, "poppy");
    const one = shoot(w); assert.equal(one.casts, w.calls.casts.length);
    const other = createFakeWorld({ lightFn: () => ({ L: 7, S: 4 }) }); ground(other, "sandstone").fill(-3, 64, 7, 3, 66, 7, "oak_leaves");
    const alone = [one, shoot(other, { sky: { ...CLEAR, tod: 18000 } })], jobs = [P.createCapture(BASE, photoWorld(w)), P.createCapture({ ...BASE, sky: { ...CLEAR, tod: 18000 } }, photoWorld(other))];
    while (!jobs.every(P.captureDone)) for (const j of jobs) P.stepCapture(j, 3);
    for (const [i, j] of jobs.entries()) { const r = P.captureResult(j); assert.deepEqual([r.words, r.rec.light, r.rec.extra], [alone[i].words, alone[i].rec.light, alone[i].rec.extra]); }
});

test("warmCapture builds what a pixel's step would else build, and changes nothing", () => {
    const w = ground(createFakeWorld({ tints: { "minecraft:oak_leaves": { red: 0.25, green: 0.361, blue: 0.098 } } }), "grass_block").fill(-3, 64, 7, 3, 66, 7, "oak_leaves"), before = shoot(w);
    assert.equal(P.warmCapture(), undefined); assert.deepEqual(shoot(w).words, before.words);
});

// ── glass and ice ──

test("glass before the sky, before a wall and before other glass: the first one is told, the pixel is what lies behind", () => {
    const w = ground(createFakeWorld()).fill(-9, 64, 6, -1, 74, 6, "blue_stained_glass").fill(0, 64, 6, 9, 74, 6, "glass").fill(-9, 64, 8, 9, 74, 8, "red_stained_glass").fill(-9, 64, 14, 9, 66, 14, "oak_planks");
    const r = shoot(w), seen = new Set();
    for (const k of pixels(r)) {
        const g = glassOf(r, k), t = typeOf(r, k); if (g === "") continue;
        assert.ok(g === "minecraft:blue_stained_glass" || g === "minecraft:glass", `${k}: ${g}`); assert.ok(!/glass/.test(t), `${k}: glass behind glass is looked through`);
        seen.add(`${g}|${t}`); if (t === "") assert.ok(r.words[k] === SKY_WORD || r.words[k] === hazeWord(depthCode(96)), "sky, or haze under the horizon"); else assert.ok(unpackPixel(r.words[k]).flags & FLAG_GLASS);
    }
    assert.deepEqual([...seen].sort(), ["blue_stained_glass|", "blue_stained_glass|minecraft:oak_planks", "blue_stained_glass|minecraft:stone", "glass|minecraft:oak_planks", "glass|minecraft:stone"].map((s) => "minecraft:" + s), "clear glass before the sky is the sky");
});

test("behind glass the rays leave out the see-through types met so far, not all there are", () => {
    const w = ground(createFakeWorld()).fill(-9, 64, 6, -1, 74, 6, "blue_stained_glass").fill(0, 64, 6, 9, 74, 6, "glass").fill(-9, 64, 8, 9, 74, 8, "red_stained_glass").fill(-9, 64, 14, 9, 66, 14, "oak_planks");
    shoot(w); const lists = w.calls.casts.map((c) => c.options.excludeTypes ?? []), named = new Set(lists.flat());
    assert.ok(lists.some((l) => l.length > 0)); assert.deepEqual([...named].sort(), ["minecraft:blue_stained_glass", "minecraft:glass", "minecraft:red_stained_glass"]);
    // the price of meeting a new type is one cast more, once: every ray but those takes two
    assert.ok(w.calls.casts.length <= 2 * 40 * 30 + 3, `${w.calls.casts.length} casts`);
    // the same picture as with the whole family left out
    const flat = createFakeWorld(); ground(flat).fill(-9, 64, 6, -1, 74, 6, "blue_stained_glass").fill(0, 64, 6, 9, 74, 6, "glass").fill(-9, 64, 14, 9, 66, 14, "oak_planks");
    assert.deepEqual(shoot(flat).words, shoot(w).words);
});

test("ice is looked through like tinting glass; packed ice is a block", () => {
    const w = createFakeWorld().fill(-20, 62, -4, 20, 62, 30, "sand").fill(-20, 63, -4, 20, 63, 30, "ice").fill(-20, 64, 16, 20, 72, 16, "packed_ice"), r = shoot(w, { pitch: 25 }); let through = 0;
    for (const k of pixels(r)) { const t = typeOf(r, k); if (t === "minecraft:sand") { assert.equal(glassOf(r, k), "minecraft:ice"); assert.ok(unpackPixel(r.words[k]).flags & FLAG_GLASS); through++; } else if (t !== "") assert.equal(t, "minecraft:packed_ice"); }
    assert.ok(through > 500); assert.ok(pixels(r).some((k) => typeOf(r, k) === "minecraft:packed_ice" && glassOf(r, k) === ""));
});

// ── water ──

test("water: the floor is read as far down as the drawing looks, deeper only the water; its own light, flag and face", () => {
    assert.equal(P.PHOTO_WATER, 24);
    for (const [depth, seen] of [[1, true], [8, true], [20, true], [30, false]]) {
        const w = createFakeWorld().fill(-20, 63 - depth, -4, 20, 63 - depth, 40, "sand").fill(-20, 64 - depth, -4, 20, 63, 40, "water"), r = shoot(w, { origin: v(0.5, 70.6, 0.5), pitch: 85, vfov: 20 });
        for (const k of pixels(r)) {
            assert.equal(typeOf(r, k), seen ? "minecraft:sand" : "", `depth ${depth}`); assert.equal(waterOf(r, k), "minecraft:water");
            const p = unpackPixel(r.words[k]); assert.equal(p.kind, KIND_BLOCK); assert.ok(p.flags & FLAG_WATER); assert.equal(p.face, 0);
        }
        if (seen) assert.ok(r.rec.surfaces.some((s) => s.type === "minecraft:sand" && s.dir === 0 && s.plane === 64 - depth));
        assert.ok(r.rec.surfaces.some((s) => s.type === "minecraft:water" && s.plane === 64));
        assert.deepEqual(r.counters.top, [["tile.water.name", 1200]], "a pixel of water counts for the water");
    }
});

test("water behind glass, and a thing that stands in it", () => {
    const w = createFakeWorld().fill(-20, 60, -4, 20, 60, 40, "sand").fill(-20, 61, 3, 20, 63, 40, "water").fill(-3, 61, 9, 3, 65, 9, "stone").fill(-20, 64, 2, 20, 70, 2, "blue_stained_glass"), r = shoot(w, { pitch: 20 }), seen = new Set();
    for (const k of pixels(r)) if (glassOf(r, k)) seen.add(`${waterOf(r, k)}|${typeOf(r, k)}`);
    for (const s of ["minecraft:water|minecraft:sand", "minecraft:water|minecraft:stone", "|minecraft:stone"]) assert.ok(seen.has(s), `${s} in ${[...seen]}`);
});

// ── leaves ──

test("a leaf's hole lets the ray through where open air lies behind; before stone and before a cell nobody knows the leaf stays", () => {
    /** Leaves in one sheet with a cell behind them, and what the world says of that cell. */
    const scene = (/** @type {string | null} */ behind, known = true) => {
        const w = createFakeWorld().fill(-9, 58, 4, 9, 73, 4, "oak_leaves"); if (behind) w.fill(-9, 58, 5, 9, 73, 5, behind);
        const world = photoWorld(w); if (!known) { const ask = world.blockAt; world.blockAt = (l) => (l.z === 5 ? undefined : ask(l)); }
        const r = shoot(world, { w: 120, h: 90 }); let leaf = 0, other = 0; for (const k of pixels(r)) if (typeOf(r, k) === "minecraft:oak_leaves") leaf++; else other++;
        return { leaf, other };
    };
    const air = scene(null); assert.ok(air.other > 1000 && air.leaf > 5000, JSON.stringify(air));
    for (const [what, s] of Object.entries({ stone: scene("stone"), leaves: scene("oak_leaves"), unknown: scene(null, false) })) assert.equal(s.other, 0, what);
    // a world that throws where it knows nothing is the same as one that says so
    const w = createFakeWorld().fill(-9, 58, 4, 9, 73, 4, "oak_leaves"), world = photoWorld(w); world.blockAt = () => { throw new Error("LocationInUnloadedChunkError"); };
    const r = shoot(world, { w: 120, h: 90 }); assert.ok(pixels(r).every((k) => typeOf(r, k) === "minecraft:oak_leaves"));
});

test("far leaves are whole: a hole narrower than a pixel is none", () => {
    const w = createFakeWorld().fill(-60, 30, 40, 60, 120, 40, "oak_leaves"), r = shoot(w); assert.ok(pixels(r).every((k) => typeOf(r, k) === "minecraft:oak_leaves"));
});

// ── black cells ──

const CLOSED = new Set(["stone", "dirt", "grass_block", "oak_planks", "cobblestone"].map((s) => "minecraft:" + s));
/** A closed cell reads 0/0, as in the game; a dark room's air too. */
const lit = (shapes, air = () => 15) => { const w = createFakeWorld({ shapes, lightFn: (c) => { const t = w.get(c.x, c.y, c.z), L = t !== undefined && CLOSED.has(t) ? 0 : air(c); return { L, S: L }; } }); return w; };
const black = (r) => pixels(r).filter((k) => r.words[k] >>> 30 === KIND_BLOCK && ((r.words[k] >>> 14) & 255) === 0);

test("no black cells: a face whose own light cell is closed takes the light of the cell the ray came through", () => {
    // a door's plate on the far side of its cell, beside a wall: the cell before the struck face is the wall's
    const DOOR = { box: { min: v(0, 0, 0), max: v(0.1825, 1, 1) }, passable: false };
    const door = lit({ "minecraft:wooden_door": DOOR }); door.fill(-8, 63, -8, 8, 63, 8, "stone").fill(1, 64, -4, 1, 66, 0, "oak_planks").fill(0, 64, 0, 0, 65, 0, "wooden_door");
    // a slab of another shape whose top the engine names although a block lies on it
    const pose = { origin: v(1.9, 65.3, 4.2), yaw: 155, pitch: 3, vfov: 40, w: 64, h: 48 }, r = shoot(door, pose), plate = pixels(r).filter((k) => typeOf(r, k) === "minecraft:wooden_door");
    assert.ok(plate.length > 40); assert.deepEqual(black(r), []); assert.ok(plate.every((k) => (r.rec.light[k] & 255) === 0xff), "the record's light too");
    // the premise: 0.2.1 without its cure has black words in this very scene
    const old = V2.runCapture({ ...pose, maxReach: 96, heightRange: BASE.heightRange, sky: CLEAR, entities: [], plantPass: true, mobModels: true, adaptive: false, ownBlocks: true, biomeTints: true, materials: true, rayLight: false }, door);
    assert.ok([...old.words].some((q) => q >>> 30 === KIND_BLOCK && ((q >>> 14) & 255) === 0));
});

test("no black cells: the engine's rounding at a block's edge, on land and at a bank of water", () => {
    // a ray that enters the ground just before the edge to the next block comes back as THAT block, struck on the side its neighbour covers
    const w = lit(); for (let x = -24; x <= 24; x++) for (let z = -24; z <= 24; z++) w.set(x, 63, z, (x + 100) % 7 === 0 ? "water" : ["grass_block", "stone", "dirt"][(x + 2 * z + 144) % 3]).set(x, 62, z, "stone");
    const cast = w.getBlockFromRay, frac = (q) => q - Math.floor(q); let seams = 0;
    w.getBlockFromRay = (o, d, opt) => {
        const h = cast(o, d, opt); if (!h || h.face !== "Up" || !CLOSED.has(h.block.typeId)) return h;
        const b = h.block.location, t = (b.y + 1 - o.y) / d.y;
        for (const [a, plus, minus] of [["x", "West", "East"], ["z", "North", "South"]]) {
            const s = Math.sign(d[a]), plane = s > 0 ? b[a] + 1 : b[a], t2 = (plane - o[a]) / d[a]; if (!s || !(t2 > t && t2 - t < 0.09)) continue;
            const cell = { ...b, [a]: b[a] + s }, id = w.get(cell.x, cell.y, cell.z), wet = id === "minecraft:water"; if (!id || (opt.excludeTypes ?? []).includes(id) || (wet && !opt.includeLiquidBlocks)) continue;
            seams++; return { block: { typeId: id, location: cell }, face: s > 0 ? plus : minus, faceLocation: wet ? v(0, 0, 0) : { x: frac(o.x + d.x * t2), y: frac(o.y + d.y * t2), z: frac(o.z + d.z * t2), [a]: 0 } };
        }
        return h;
    };
    const r = shoot(w, { origin: v(0.37, 65.62, -9.2), yaw: -17, pitch: 24, w: 64, h: 48 });
    assert.ok(seams > 60, `${seams} seams`); assert.deepEqual(black(r), []); assert.ok(pixels(r).some((k) => waterOf(r, k)));
});

test("a dark place stays dark", () => {
    const w = lit(undefined, () => 0); w.fill(-4, 63, -4, 4, 68, 9, "stone").fill(-3, 64, -3, 3, 67, 8, "air");
    const r = shoot(w); assert.equal(black(r).length, 1200);
});

// ── the reach ──

test("haze: a miss read to the end of a far reach is far haze, one that ends at sleeping land tells how far; above the horizon it is sky", () => {
    const at = (r) => r.words[29 * 40 + 20], open = createFakeWorld(), pose = { pitch: 10 };
    const far = shoot(open, { ...pose, maxReach: 108 }), near = shoot(open, { ...pose, maxReach: 96 });
    assert.equal(at(far), hazeWord(31)); assert.equal(at(near), hazeWord(depthCode(96))); assert.notEqual(at(far), at(near));
    assert.equal(far.words[0], SKY_WORD); assert.equal(far.rec.surfaces[far.rec.sid[29 * 40 + 20]].dc, 31);
    const edge = createFakeWorld({ unloaded: Array.from({ length: 40 }, (_, i) => [`${i - 20},3`, `${i - 20},4`, `${i - 20},5`, `${i - 20},6`]).flat() }), cut = shoot(edge, { ...pose, maxReach: 108 });
    const dc = unpackPixel(at(cut)).depth; assert.ok(dc < 31); assert.ok(cut.stats.reachMin > 40 && cut.stats.reachMin < 60, String(cut.stats.reachMin)); assert.equal(far.stats.reachMin, 108);
    // land that answers and then throws: haze, and the photo is finished
    const asleep = ground(createFakeWorld({ notTicking: Array.from({ length: 40 }, (_, i) => [`${i - 20},1`, `${i - 20},2`, `${i - 20},3`]).flat() })), t = shoot(asleep, pose); assert.ok(t.stats.throws > 0); assert.equal(t.stats.pixels, 1200);
});

test("the reach is the caller's: a wall 100 blocks away is in a photo of 108 and not in one of 96", () => {
    const w = ground(createFakeWorld()).fill(-80, 30, 100, 80, 130, 100, "oak_planks"), wall = (reach) => { const r = shoot(w, { maxReach: reach }); return pixels(r).filter((k) => typeOf(r, k) === "minecraft:oak_planks").length; };
    assert.ok(wall(108) > 150, String(wall(108))); assert.equal(wall(96), 0);
});

/** A world that tells what is asked of it: the types read, by how many cells away their block is, and how far each ray may go. */
function told(w) {
    const p = photoWorld(w), types = [], far = [], n = { met: 0 };
    return { ...p, types, far, get met() { return n.met; }, getBlockFromRay: (from, d, o, near) => {
        far.push(o.maxDistance); const hit = p.getBlockFromRay(from, d, o); if (!hit) return hit; const { location: l, typeId } = hit.block, away = Math.abs(l.x) + Math.abs(l.y - 65) + Math.abs(l.z);
        if (away > near) n.met++;
        return { ...hit, block: { location: l, get typeId() { types.push(away - near); return typeId; } } };
    } };
}
test("past its reach a ray learns only that land is there: no type read, casts only for the edge it draws, and nothing else of the picture changes; it is land where the game draws the cube of the cell it met, and nothing where it does not", () => {
    // two walls 110 and 111 blocks ahead, the farther one wider than the picture and higher: at the sides its cubes are too far at every height, and the next two columns
    // are cut off at y 112 (core/reach.js LAND_CUBES)
    const WALLS = [[-60, -15, 80, 110], [-90, 90, 140, 111]], build = () => ground(createFakeWorld()).fill(-90, 0, 111, 90, 140, 112, "oak_planks").fill(-60, 0, 110, -15, 80, 110, "oak_planks").fill(-3, 64, 20, 3, 70, 20, "stone").fill(-9, 64, 10, -5, 75, 10, "white_stained_glass"), pose = { maxReach: 108 };
    /** The cell of those walls that pixel k's ray meets first (through a front, a side or a top), or null over them. */
    const cellOf = (r, k) => {
        const d = rayDir(r.job.cam, k % 40, Math.floor(k / 40)); let cell = null, first = Infinity;
        for (const [x0, x1, top, z] of WALLS) { const q = rayBox(EYE, d, v(x0, 0, z), v(x1 + 1, top + 1, z + 1)); if (q !== null && q.t < first) { first = q.t; cell = v(Math.floor(EYE.x + d.x * (q.t + 1e-6)), Math.floor(EYE.y + d.y * (q.t + 1e-6)), z); } }
        return cell;
    };
    const with_ = told(build()), without = told(build()), a = shoot(with_, { ...pose, landReach: 144 }), b = shoot(without, pose); let land = 0; const none = { beside: 0, above: 0 };
    assert.deepEqual([a.stats.lightReads, a.stats.throws], [b.stats.lightReads, 0]); assert.ok(a.stats.casts <= 1.05 * b.stats.casts, `${a.stats.casts} casts, ${b.stats.casts}`); assert.ok(with_.types.every((n) => n <= 0), `a type read ${Math.max(...with_.types)} cells past the reach`);
    for (const k of pixels(a)) {
        const s = a.rec.surfaces[a.rec.sid[k]], was = b.rec.surfaces[b.rec.sid[k]], cell = cellOf(a, k);
        if (s.kind === was.kind && s.tag === was.tag) {
            assert.deepEqual([a.words[k], s, glassOf(a, k)], [b.words[k], was, glassOf(b, k)]);
            if (cell !== null && was.kind !== KIND_BLOCK) { assert.equal(landDrawn(EYE, cell), false, `pixel ${k} met ${JSON.stringify(cell)}: the game draws it`); none[landDrawn(EYE, { ...cell, y: 70 }) ? "above" : "beside"]++; }
            continue;
        }
        land++; assert.ok(cell !== null && landDrawn(EYE, cell), `pixel ${k} met ${JSON.stringify(cell)}: the game draws none there`);
        assert.deepEqual([s.kind, s.tag, s.type, s.dc], [1, LAND, "", 31]); assert.equal(a.words[k], hazeWord(31)); assert.equal(glassOf(a, k), glassOf(b, k)); assert.notEqual(was.kind, KIND_BLOCK);
    }
    assert.ok(land > 100, `${land}`); assert.ok(none.beside > 100 && none.above > 5, JSON.stringify(none)); assert.ok(a.stats.land > 0 && b.stats.land === 0); assert.ok(pixels(a).some((k) => a.rec.surfaces[a.rec.sid[k]].tag === LAND && glassOf(a, k) !== ""), "through a pane too");
    assert.equal(shoot(told(ground(createFakeWorld()).fill(-90, 0, 150, 90, 90, 150, "oak_planks")), { ...pose, landReach: 144 }).stats.land, 0, "farther than that nobody asks");
    // a wall seven chunks ahead is met by the same rays. Its chunk's middle is 119.5 blocks from this eye: outside the square about the player (LAND_SQUARE), though its cubes
    // are within their limit. The game draws none of it: sky, or the far haze under the horizon, as without the question
    const seven = () => ground(createFakeWorld()).fill(-90, 0, 125, 90, 90, 125, "oak_planks"), met = told(seven()), c = shoot(met, { ...pose, landReach: 144 }), e = shoot(seven(), pose);
    assert.deepEqual([c.stats.land, c.stats.throws, [...c.words], [...c.rec.sid]], [0, 0, [...e.words], [...e.rec.sid]]); assert.ok(met.met > 100, `${met.met}`);
    // by the player himself, not by his chunk: from the far edge of the same chunk that wall is 109.5 blocks ahead, its chunk's middle 104.5, and it is in the picture
    const edge = { ...pose, origin: v(0.5, 65.6, 15.5) }, f = shoot(told(seven()), { ...edge, landReach: 144 }), g = shoot(seven(), edge);
    assert.ok(f.stats.land > 60 && g.stats.land === 0, `${f.stats.land}`); assert.ok(pixels(f).every((k) => f.rec.surfaces[f.rec.sid[k]].tag === LAND || f.words[k] === g.words[k]), "and nothing else changes");
});
test("which far land the game draws is asked from the eye, not from where a cast begins: out of a leaf block the eye stands in, and on through the holes of a crown, a ray finds the land an eye in the open finds", () => {
    // the wall seven chunks ahead again: its chunk's middle is z 120. From an eye at z 7.5 that is 112.5 blocks, half a block outside the square (core/reach.js LAND_SQUARE), and
    // from z 4.5 more; from z 8.5 it is inside. A ray out of a leaf block the eye stands in is cast again from the block's far face (z 8 for the eye at 7.5), and one that goes on
    // through a leaf's hole from behind that leaf (z 9 for the eye at 4.5): counted from there the wall would be inside the square, and in the picture
    const seven = () => ground(createFakeWorld()).fill(-90, 0, 125, 90, 90, 125, "oak_planks"), isLand = (r, k) => r.rec.surfaces[r.rec.sid[k]].tag === LAND, landIn = (r) => pixels(r).filter((k) => isLand(r, k));
    /** Three photos from z: of the world with `put` in it, asked for far land and not asked, and of the open world, asked. */
    const three = (z, put, size = {}) => { const pose = { maxReach: 108, origin: v(0.5, 65.6, z), ...size }, asked = { ...pose, landReach: 144 }; return [shoot(put(seven()), asked), shoot(put(seven()), pose), shoot(seven(), asked)]; };
    const leaf = (z) => (w) => w.set(0, 65, Math.floor(z), "oak_leaves"), sheet = (z) => (w) => w.fill(-9, 58, Math.floor(z) + 4, 9, 73, Math.floor(z) + 4, "oak_leaves"), fine = { w: 120, h: 90 };
    // the eye in a leaf block: every ray is cast again. Half a block outside nothing is land and the picture is the one that did not ask; a block on it is the open eye's picture
    let [a, b, open] = three(7.5, leaf(7.5)); assert.ok(a.stats.hops > 400, `${a.stats.hops}`); assert.deepEqual([a.stats.land, landIn(open).length, [...a.words], [...a.rec.sid]], [0, 0, [...b.words], [...b.rec.sid]]);
    [a, b, open] = three(8.5, leaf(8.5)); assert.ok(landIn(a).length > 100 && landIn(b).length === 0, `${landIn(a).length}`); assert.deepEqual([landIn(a), [...a.words]], [landIn(open), [...open.words]]);
    // through the holes of a sheet of leaves 3.5 blocks ahead (a finer picture: a hole narrower than a pixel is none): where a ray went on, it is land where the open eye has land
    const on = (r) => pixels(r).filter((k) => r.rec.surfaces[r.rec.sid[k]].kind !== KIND_BLOCK);
    [a, b, open] = three(4.5, sheet(4.5), fine); assert.ok(on(a).length > 300, `${on(a).length}`); assert.deepEqual([a.stats.land, landIn(open).length, [...a.words], [...a.rec.sid]], [0, 0, [...b.words], [...b.rec.sid]]);
    [a, b, open] = three(8.5, sheet(8.5), fine); assert.ok(landIn(a).length > 100 && landIn(b).length === 0, `${landIn(a).length}`); for (const k of on(a)) assert.equal(isLand(a, k), isLand(open, k), `pixel ${k}`);
    // and from the eye itself, not from the cell it stands in: looking north at a wall whose chunk's middle (z -104) is 112.5 blocks from an eye at z 8.5, and 112 from that eye's cell
    const north = (z) => shoot(ground(createFakeWorld()).fill(-90, 0, -105, 90, 90, -105, "oak_planks"), { maxReach: 108, landReach: 144, yaw: 180, origin: v(0.5, 65.6, z) }).stats.land;
    const out = north(8.5), within = north(7.9); assert.ok(out === 0 && within > 60, `${out}, ${within}`);
});
test("land past the reach is not asked for from high above all land, nor below the horizon where the chunks end early: there the frame's own ground says more", () => {
    const high = told(createFakeWorld()); shoot(high, { origin: v(0.5, 250.6, 0.5), pitch: -40, maxReach: 108, landReach: 144 }); assert.ok(Math.max(...high.far) <= 108 * Math.sqrt(3) + 1, String(Math.max(...high.far)));
    const gone = Array.from({ length: 40 }, (_, i) => [`${i - 20},2`, `${i - 20},3`]).flat(), cut = () => createFakeWorld({ unloaded: gone }).fill(-90, 0, 66, 90, 90, 66, "oak_planks"), r = shoot(cut(), { maxReach: 108, landReach: 144 }), was = shoot(cut(), { maxReach: 108 });
    for (const k of pixels(r)) { const up = rayDir(r.job.cam, k % 40, Math.floor(k / 40)).y > 0, s = r.rec.surfaces[r.rec.sid[k]]; if (up) continue; assert.notEqual(s.tag, LAND); assert.equal(r.words[k], was.words[k]); }
    const met = pixels(r).filter((k) => r.rec.surfaces[r.rec.sid[k]].tag === LAND); assert.ok(met.length > 100, `${met.length}`); for (const k of met) { const d = rayDir(r.job.cam, k % 40, Math.floor(k / 40)); assert.ok(Math.abs(unpackPixel(r.words[k]).depth - depthCode(66 / d.z)) <= 1, "it says how far"); }
});

// ── the ceilings ──

/** A hill side of many blocks, full of plants, one row behind another: what costs most (few pixels are like their neighbours, most rays meet plants). */
const SOIL = ["grass_block", "stone", "dirt", "sand", "clay", "gravel", "netherrack", "oak_planks", "red_wool", "blue_wool", "lime_wool", "white_wool", "brown_wool", "cyan_wool", "bricks", "mud"];
function meadow() {
    const w = createFakeWorld({ shapes: Object.fromEntries(["short_grass", "fern", "poppy", "dandelion", "cornflower", "oak_fence", "reeds", "allium", "azure_bluet", "oxeye_daisy", "red_tulip"].map((t) => ["minecraft:" + t, { box: { min: v(0.1, 0, 0.1), max: v(0.9, 1, 0.9) }, passable: t !== "oak_fence" }])) });
    let s = 5; const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }, kinds = ["short_grass", "fern", "poppy", "dandelion", "cornflower", "oak_fence", "reeds", "allium", "azure_bluet", "oxeye_daisy", "red_tulip"];
    for (let z = 1; z < 80; z++) for (let x = -50; x <= 50; x++) { const y = 63 + Math.floor(z / 3); w.set(x, y, z, SOIL[Math.floor(r() * SOIL.length)]); for (let n = 1; n < 4; n++) if (r() < 0.4) w.set(x, y + n, z, kinds[Math.floor(r() * kinds.length)]); }
    return w;
}

test("the ceilings: no pixel takes more than 12 casts, no photo more than its share, and every pixel is there", () => {
    assert.equal(P.PHOTO_HOPS, 12); const w = meadow(), job = P.createCapture({ ...BASE, w: 120, h: 90, origin: v(0.5, 100.6, -10), pitch: 35 }, photoWorld(w)), n = 120 * 90; let casts = 0, most = 0;
    while (!P.captureDone(job)) { const c = P.stepCapture(job, 1); casts += c; most = Math.max(most, c); }
    const { stats, rec } = P.captureResult(job); assert.equal(stats.pixels, n); assert.ok(most <= 12, `${most} casts for one pixel`);
    // through thin things 0.5 a pixel; the ray that has used its part up makes one cast more, without any thin thing
    assert.ok(stats.passes - stats.thinCut <= 0.5 * n, `${stats.passes} - ${stats.thinCut}`); assert.ok(stats.thinCut > 0, "the scene is dear enough");
    assert.ok(casts <= 1.25 * n + 12, `${casts} casts`); assert.ok(casts > 1.2 * n && stats.forced > 0, "it reached the ceiling");
    // the last pixels are neighbours' surfaces, seen from their own place: ground or sky, none left empty
    let block = 0; for (let k = 0; k < n; k++) if (rec.sid[k] !== 0) block++; assert.ok(block > 0.6 * n, `${block}`);
});

test("past the ceiling of casts the mobs' rectangles are still traced", () => {
    const w = meadow(), cow = { typeId: "minecraft:cow", center: v(1.5, 66, 5.5), extent: v(0.45, 0.65, 0.45), yaw: 60, id: "c" }, job = P.createCapture({ ...BASE, w: 120, h: 90, entities: [cow] }, photoWorld(w)); job.castsMost = 0;
    const own = new Map(); while (!P.captureDone(job)) { const k = job.order[job.next]; own.set(k, P.stepCapture(job, 1)); }
    const r = P.captureResult(job), b = job.boxes[0]; assert.ok(b.px > 100); let inside = 0;
    for (const [k, casts] of own) { const i = k % 120, j = (k - i) / 120, rect = job.boxRows[j].length > 0 && i >= b.i0 && i <= b.i1; if (rect) inside++; if (rect || !((i | j) & 1)) assert.ok(casts > 0, `${i}, ${j}`); }
    assert.ok(inside > 200); assert.ok(r.stats.forced > 1000);
});

// ── the mobs and the header's counters ──

let seed = 11; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const HERD = ["minecraft:cow", "minecraft:sheep", "minecraft:zombie", "minecraft:chicken", "minecraft:player", "other:beast"];
const herd = (n, near) => Array.from({ length: n }, (_, q) => { const typeId = HERD[q % HERD.length], player = typeId === "minecraft:player"; return { typeId, id: "m" + q, ...(player ? { name: "Player" + q } : {}), center: v((rnd() - 0.5) * near, 64.9, 1.5 + rnd() * near), extent: v(0.35, 0.9, 0.35), yaw: rnd() * 360 }; });
/** What the header should say, from the finished record: for every pixel the nearest of all the mobs in view on its ray before what the pixel is (every mob asked at every pixel). */
function bruteForce(r, pose) {
    const { job, rec } = r, o = job.origin, p = createPoint(), px = new Map(), top = new Map(); let shown = 0;
    for (const k of pixels(r)) {
        const i = k % rec.w, j = (k - i) / rec.w, d = rayDir(job.cam, i, j), ov = rec.overs[rec.over[k]], s = rec.surfaces[rec.sid[k]], water = ov && ov.water ? rec.surfaces[ov.water] : null;
        const shut = rec.sid[k] !== 0 && s.kind === KIND_BLOCK ? s : null; let end = pose.maxReach ?? BASE.maxReach;
        if (shut) { assert.ok(pointOn(shut, o, d, job.pix, p, rec.entities)); end = p.t; } else if (water) { pointOn(water, o, d, job.pix, p, rec.entities); end = Math.min(end, p.t + P.EXIT_STEP + P.PHOTO_WATER); }
        let best = null, t = end;
        for (const b of job.boxes) { const h = b.model ? rayModelPart(b.model, o, d, t) : rayBox(o, d, b.min, b.max, t); if (h && h.t < t) { best = b; t = h.t; } }
        if (best) { shown++; px.set(best, (px.get(best) ?? 0) + 1); } else if (water || shut) { const key = `tile.${(water ?? shut).type.slice(10)}.name`; top.set(key, (top.get(key) ?? 0) + 1); }
    }
    const mobs = new Map(), who = []; for (const [b, n] of px) if (b.player) { if (n >= P.PLAYER_MIN_PX) who.push([b.key, n]); } else mobs.set(b.key, (mobs.get(b.key) ?? 0) + 1);
    return { shown, mobs: [...mobs].sort(), who: who.sort(), top: [...top].sort((a, b) => b[1] - a[1]).slice(0, P.TOP_BLOCKS).map(([, n]) => n), blocks: [...top].sort() };
}

test("the counters are what a count over the whole record gives: mobs, players, blocks without the pixels a mob covers", () => {
    for (let round = 0; round < 12; round++) {
        const w = ground(createFakeWorld()).fill(-9, 60, 6, 9, 63, 12, "water").fill(-9, 59, 6, 9, 59, 12, "sand").fill(-3, 64, 9, 1, 66, 9, "oak_planks").fill(2, 64, 5, 5, 68, 5, "blue_stained_glass").fill(-12, 64, 18, 12, 70, 18, "cobblestone");
        const pose = { origin: v(0.5, 66.2, -3.5), yaw: (rnd() - 0.5) * 30, pitch: 6 + rnd() * 14, w: 60, h: 45, maxReach: round % 2 ? 108 : 96, entities: herd(3 + 5 * round, 16) }, r = shoot(w, pose), brute = bruteForce(r, pose);
        assert.equal(r.stats.entities, brute.shown, `round ${round}`); assert.ok(brute.shown > 20);
        assert.deepEqual([...r.counters.mobs].sort(), brute.mobs); assert.deepEqual([...r.counters.who].sort(), brute.who); assert.deepEqual(r.counters.top.map((q) => q[1]), brute.top);
        for (const q of r.counters.top) assert.ok(brute.blocks.some((b) => b[0] === q[0] && b[1] === q[1]), q.join());
        assert.equal(r.stats.entities + r.stats.blocks + r.stats.sky + r.stats.haze, 60 * 45); assert.equal(r.casts, w.calls.casts.length, "no cast beside the pixels' own");
    }
});

test("a mob is counted, listed and lit, and the record keeps what stands behind it; one behind a wall is listed only", () => {
    const w = ground(createFakeWorld()).fill(-9, 64, 9, 9, 74, 9, "oak_planks"), cow = (z, id) => ({ typeId: "minecraft:cow", id, center: v(0.5, 64.7, z), extent: v(0.45, 0.7, 0.45), yaw: 30 });
    const none = shoot(w), front = shoot(w, { entities: [cow(5.5, "a")] }), hidden = shoot(w, { entities: [cow(12.5, "b")] });
    assert.deepEqual([front.words, front.rec.sid, front.rec.surfaces], [none.words, none.rec.sid, none.rec.surfaces]); assert.equal(front.counters.mobs.length, 1); assert.equal(front.counters.mobs[0][1], 1); assert.ok(front.stats.entities > 30);
    assert.deepEqual(hidden.counters, none.counters); assert.equal(hidden.stats.entities, 0);
    for (const r of [front, hidden]) { assert.equal(r.rec.entities.length, 1); assert.equal(r.rec.entities[0].type, "minecraft:cow"); assert.equal(r.rec.entities[0].light, 0xff); }
    assert.ok(front.counters.top[0][1] + front.counters.top[1][1] === 1200 - front.stats.entities && none.counters.top[0][1] + none.counters.top[1][1] === 1200);
});

test("the longest step with 64 mobs before the lens stays a short one, and nothing is left for the result", () => {
    const w = ground(createFakeWorld()).fill(-9, 64, 14, 9, 70, 14, "oak_planks"), entities = herd(64, 7), best = new Float64Array(120 * 90).fill(Infinity); let result = Infinity;
    // time on a machine that does other things too: of each pixel the best of a few runs, then the longest of them
    for (let run = 0; run < 6; run++) {
        const job = P.createCapture({ ...BASE, origin: v(0.5, 65.6, -1), w: 120, h: 90, entities }, photoWorld(w)); assert.equal(job.boxes.length, 64);
        while (!P.captureDone(job)) { const n = job.next, t = performance.now(); P.stepCapture(job, 1); best[n] = Math.min(best[n], performance.now() - t); }
        const t = performance.now(), r = P.captureResult(job); result = Math.min(result, performance.now() - t); assert.ok(r.stats.entities > 3000);
    }
    const step = Math.max(...best); assert.ok(step < 2, `${step.toFixed(2)} ms for one pixel`); assert.ok(result < 2, `${result.toFixed(2)} ms for the result`);
});

// ── what the drawing needs of a block ──

test("a block's own states are asked where its look depends on them: a furnace's front, a lying log", () => {
    const w = ground(createFakeWorld()).set(-1, 65, 5, "furnace", { states: { "minecraft:cardinal_direction": "north" } }).set(1, 65, 5, "furnace", { states: { "minecraft:cardinal_direction": "south" } }).set(3, 65, 5, "oak_log", { states: { pillar_axis: "x" } }).set(-3, 65, 5, "oak_log", { states: { pillar_axis: "y" } });
    const r = shoot(w), tags = (t) => r.rec.surfaces.filter((s) => s.type === "minecraft:" + t && s.dir === 2).map((s) => s.tag); assert.equal(new Set(tags("furnace")).size, 2); assert.equal(new Set(tags("oak_log")).size, 2);
    assert.ok(r.seen.asked.states.some((s) => s.startsWith("-1,65,5 minecraft:cardinal_direction")));
});

test("the add-on's own blocks and a foreign one: their colours, and the unknown name is told", () => {
    const w = ground(createFakeWorld({ tints: { "other:lamp": { red: 0.9, green: 0.6, blue: 0.2 } } })).set(-1, 65, 5, "filmcam:darkroom_table").set(1, 65, 5, "other:lamp").set(3, 65, 5, "other:dull"), r = shoot(w), of = (t) => r.rec.surfaces.find((s) => s.type === t && s.dir === 2);
    assert.equal(defaultShape("filmcam:darkroom_table"), "full"); assert.equal(of("filmcam:darkroom_table").albedo, P.OWN_BLOCK_COLORS["filmcam:darkroom_table"].albedo);
    assert.equal(of("other:lamp").albedo, P.nearestGeneral([0.9 * 255, 0.6 * 255, 0.2 * 255])); assert.equal(of("other:dull").albedo, P.MID_GREY); assert.ok(r.stats.unknown.includes("other:dull"));
});
