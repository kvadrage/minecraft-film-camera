// The thin things of a photo (core/photo/thin.js): a scene of the fake world for each family — which cell goes into the list, with which number for its
// states, whether the ray goes on behind it — where a plant stands in its cell, and the list as text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeWorld, photoWorld } from "./fakeworld.mjs";
import { createCapture, stepCapture, captureResult } from "../../src/behavior_pack/scripts/core/photo/capture.js";
import { settingOf } from "../../src/behavior_pack/scripts/core/photo/settings.js";
import { kindOf, encodeList, decodeList, settle, settleMobs, THIN_FAR } from "../../src/behavior_pack/scripts/core/photo/thin.js";
import { KEEP, PASS, SKIP } from "../../src/behavior_pack/scripts/core/photo/looks.js";

const v = (x, y, z) => ({ x, y, z });
const box = (x0, y0, z0, x1, y1, z1, passable = false) => ({ box: { min: v(x0, y0, z0), max: v(x1, y1, z1) }, passable });
const EYE = v(0.5, 65.1, 0.5);
const POSE = { origin: EYE, yaw: 0, pitch: 6, vfov: 40, w: 120, h: 90, maxReach: 108, heightRange: { min: -64, max: 320 }, sky: { dim: "minecraft:overworld", biome: "minecraft:plains", tod: 6000, wx: "clear", uw: 0 }, air: settingOf(3).air };
function shoot(world, pose = {}) { const job = createCapture({ ...POSE, ...pose }, world); stepCapture(job, Infinity); return captureResult(job); }
const types = (r) => new Set([...r.rec.sid].map((id) => r.rec.surfaces[id].type));

// ── one scene a family ──

const AT = v(0, 64, 6), C = "minecraft:connection_", sides = (n, e, s, w) => ({ [C + "north"]: n, [C + "east"]: e, [C + "south"]: s, [C + "west"]: w }), wall = (n, e, s, w, post) => ({ wall_connection_type_north: n, wall_connection_type_east: e, wall_connection_type_south: s, wall_connection_type_west: w, wall_post_bit: post });
const POST = box(0.375, 0, 0.375, 0.625, 1, 0.625), PLATE = box(0, 0, 0, 1, 1, 0.1875), FLAT = box(0, 0, 0, 1, 0.1, 1, true), BIG = box(0.05, 0, 0.05, 0.95, 0.9, 0.95);
/** Family, block, its ray box, its states, the number kept, what the ray does. */
const FAMILIES = [
    ["gate", "fence_gate", box(0, 0, 0.375, 1, 1, 0.625), { "minecraft:cardinal_direction": "north", open_bit: true, in_wall_bit: false }, 2 | 4, PASS],
    ["gate", "birch_fence_gate", box(0, 0, 0.375, 1, 1, 0.625), { direction: 1, open_bit: 0, in_wall_bit: 1 }, 1 | 8, PASS],
    ["fence", "oak_fence", POST, sides(true, false, false, true), 1 | 8, PASS],
    ["fence", "nether_brick_fence", POST, sides(false, true, true, false), 2 | 4, PASS],
    ["wall", "cobblestone_wall", box(0.25, 0, 0.25, 0.75, 1, 0.75), wall("tall", "short", "none", "tall", true), 2 | (1 << 2) | (2 << 6) | 256, PASS],
    ["pane", "glass_pane", POST, sides(true, true, false, false), 1 | 2, KEEP],
    ["bars", "iron_bars", POST, sides(false, true, false, true), 2 | 8, PASS],
    ["torch", "torch", box(0.4, 0, 0.4, 0.6, 0.7, 0.6, true), { torch_facing_direction: "west" }, 1, PASS],
    ["torch", "soul_torch", box(0.4, 0, 0.4, 0.6, 0.7, 0.6, true), { torch_facing_direction: "top" }, 0, PASS],
    ["lantern", "lantern", box(0.3, 0, 0.3, 0.7, 0.6, 0.7), { hanging: true }, 1, PASS],
    ["chain", "iron_chain", box(0.4, 0, 0.4, 0.6, 1, 0.6), { pillar_axis: "z" }, 2, PASS],
    ["ladder", "ladder", PLATE, { facing_direction: 3 }, 3, PASS],
    ["vine", "vine", PLATE, { vine_direction_bits: 5 }, 5, PASS],
    ["film", "glow_lichen", PLATE, { multi_face_direction_bits: 9 }, 9, PASS],
    ["rail", "golden_rail", FLAT, { rail_direction: 4 }, 4, PASS],
    ["litter", "pink_petals", FLAT, { growth: 2, "minecraft:cardinal_direction": "east" }, 2 | (3 << 2), PASS],
    ["lily", "waterlily", FLAT, {}, 0, SKIP],
    ["bamboo", "bamboo", box(0.4, 0, 0.4, 0.6, 1, 0.6), { bamboo_leaf_size: "large_leaves" }, 2, PASS],
    ["bell", "bell", BIG, { attachment: "side", direction: 3 }, 2 | (3 << 2), PASS],
    ["bed", "bed", box(0, 0, 0, 1, 0.5625, 1), { direction: 2, head_piece_bit: true }, 2 | 4, PASS],
    ["chest", "chest", BIG, { "minecraft:cardinal_direction": "west" }, 1, PASS],
    ["chest", "ender_chest", BIG, { facing_direction: 5 }, 3, PASS],
    ["plant", "short_grass", box(0.1, 0, 0.1, 0.9, 0.8, 0.9, true), {}, 0, SKIP],
    ["plant", "poppy", box(0.225, 0, 0.225, 0.775, 0.6, 0.775, true), {}, 0, SKIP],
    ["plant", "reeds", box(0.15, 0, 0.15, 0.85, 1, 0.85, true), {}, 0, PASS],
    ["plant", "web", box(0, 0, 0, 1, 1, 1, true), {}, 0, PASS],
    ["plant", "wheat", box(0, 0, 0, 1, 0.9, 1, true), { growth: 5 }, 5, SKIP],
    ["plant", "nether_wart", box(0, 0, 0, 1, 0.9, 1, true), { age: 2 }, 2, SKIP],
    ["plant", "pointed_dripstone", box(0.31, 0, 0.31, 0.69, 1, 0.69), { dripstone_thickness: "middle", hanging: true }, 2 | 8, PASS],
];

test("each family: the struck cell is listed once with its states' number, and the ray does what the family says", () => {
    const seen = new Set();
    for (const [fam, id, shape, states, number, act] of FAMILIES) {
        const type = "minecraft:" + id, k = kindOf(type); assert.ok(k, id); assert.deepEqual([k.fam, k.act], [fam, act], id); seen.add(k.fam);
        const w = createFakeWorld({ shapes: { [type]: shape }, lightFn: () => ({ L: 13, S: 12 }) }).fill(-20, 63, -4, 20, 63, 30, "grass_block").fill(-20, 64, 9, 20, 80, 9, "stone").set(AT.x, AT.y, AT.z, id, { states });
        const r = shoot(photoWorld(w)), cells = r.rec.shapes.cells; assert.equal(cells.length, 1, id);
        const c = cells[0]; assert.deepEqual([c.type, c.x, c.y, c.z, c.v, c.light], [type, AT.x, AT.y, AT.z, number, (13 << 4) | 12], id); assert.ok(c.t > 5 && c.t < 7.5, `${id} at ${c.t}`);
        // behind a thing that is passed stands the wall, whole; one that is kept stays a surface, or the glass before it
        const kept = types(r).has(type) || r.rec.overs.some((o) => o && o.glass && r.rec.surfaces[o.glass].type === type); assert.equal(kept, act === KEEP, id); if (act !== KEEP) assert.deepEqual([...types(r)].sort(), ["", "minecraft:grass_block", "minecraft:stone"].filter((t) => types(r).has(t)));
    }
    // the four that show where they are by the hit itself have scenes of their own below
    assert.deepEqual([...seen].sort(), ["bamboo", "bars", "bed", "bell", "chain", "chest", "fence", "film", "gate", "ladder", "lantern", "lily", "litter", "pane", "plant", "rail", "torch", "vine", "wall"]);
});

test("glass: the sides seen of a block, no side twice; a door's and a trapdoor's leaf by the face struck", () => {
    const glass = createFakeWorld().fill(-20, 63, -4, 20, 63, 30, "stone").set(2, 65, 5, "glass").set(-2, 64, 5, "blue_stained_glass"), r = shoot(photoWorld(glass)), of = (r, t) => r.rec.shapes.cells.filter((c) => c.type === "minecraft:" + t);
    assert.equal(of(r, "glass").length, 1); assert.equal(of(r, "glass")[0].v & (1 << 2), 1 << 2, "the north side"); assert.equal(of(r, "glass")[0].v & (1 << 5), 1 << 5, "the west side, turned to the eye"); assert.equal(of(r, "glass")[0].v & ((1 << 3) | (1 << 4)), 0, "none of the far sides");
    for (const [id, y, shape, want] of [["wooden_door", 64, box(0, 0, 0.8, 1, 1, 1), 2 | 4 | 8], ["iron_door", 64, box(0, 0, 0, 1, 1, 0.19), 2 | 8], ["trapdoor", 64, box(0, 0, 0, 1, 0.19, 1), 1 | 8]]) {
        const w = createFakeWorld({ shapes: { ["minecraft:" + id]: shape } }).fill(-20, 63, -4, 20, 63, 30, "stone").set(0, y, 6, id, { states: { upper_block_bit: false } }), c = of(shoot(photoWorld(w)), id);
        assert.equal(c.length, 1, id); assert.equal(c[0].v & 15, want, id);
    }
    const upper = createFakeWorld({ shapes: { "minecraft:wooden_door": box(0, 0, 0.8, 1, 1, 1) } }).set(0, 64, 6, "wooden_door", { states: { upper_block_bit: false } }).set(0, 65, 6, "wooden_door", { states: { upper_block_bit: true } });
    assert.deepEqual(of(shoot(photoWorld(upper)), "wooden_door").map((c) => c.v & 16).sort((a, b) => a - b), [0, 16]);
});

test("joined by the neighbours where the game does not tell: a fence and a pane beside a block, air and one of their kind", () => {
    for (const [id, other] of [["oak_fence", "birch_fence_gate"], ["glass_pane", "red_stained_glass_pane"], ["iron_bars", "glass_pane"]]) {
        const w = createFakeWorld({ shapes: { "minecraft:oak_fence": POST, "minecraft:birch_fence_gate": POST } }).set(0, 64, 6, id).set(1, 64, 6, "cobblestone").set(-1, 64, 6, other), c = shoot(photoWorld(w)).rec.shapes.cells.find((q) => q.x === 0);
        assert.equal(c.v, 2 | 8, `${id}: east and west, nothing north and south`);
        const none = photoWorld(w); none.blockAt = () => undefined; assert.equal(shoot(none).rec.shapes.cells.find((q) => q.x === 0).v, 0, `${id}: what is not known holds nothing`);
    }
});

test("a double plant is one thing, from whichever half; bamboo brings its whole stalk", () => {
    const shapes = { "minecraft:rose_bush": box(0.3, 0, 0.3, 0.7, 1, 0.7, true), "minecraft:bamboo": box(0.4, 0, 0.4, 0.6, 1, 0.6) };
    const bush = createFakeWorld({ shapes }).set(0, 64, 6, "rose_bush", { states: { upper_block_bit: false } }).set(0, 65, 6, "rose_bush", { states: { upper_block_bit: true } }), cells = shoot(photoWorld(bush)).rec.shapes.cells; assert.deepEqual(cells.map((c) => [c.x, c.y, c.z]), [[0, 64, 6]]);
    const over = createFakeWorld({ shapes }).fill(-3, 64, 5, 3, 64, 5, "stone").set(0, 64, 6, "rose_bush", { states: { upper_block_bit: false } }).set(0, 65, 6, "rose_bush", { states: { upper_block_bit: true } }); assert.deepEqual(shoot(photoWorld(over), { pitch: 0 }).rec.shapes.cells.map((c) => c.y), [64], "the upper half alone is seen");
    // a stalk taller than the picture: 20 cells up, 4 down, each once
    const w = createFakeWorld({ shapes }).fill(0, 60, 6, 0, 85, 6, "bamboo"), world = photoWorld(w), stalk = shoot(world).rec.shapes.cells; assert.equal(new Set(stalk.map((c) => c.y)).size, stalk.length); assert.deepEqual(stalk.map((c) => c.y).sort((a, b) => a - b), Array.from({ length: 26 }, (_, i) => 60 + i));
});

test("things too far or too near: past 96 blocks, past their own limit, and a plant the lens stands in", () => {
    assert.equal(THIN_FAR, 96); const far = (id, z) => { const w = createFakeWorld({ shapes: { "minecraft:oak_fence": box(0, 0, 0, 1, 1, 1), "minecraft:poppy": box(0, 0, 0, 1, 1, 1, true), "minecraft:short_grass": box(0, 0, 0, 1, 1, 1, true), "minecraft:carrots": box(0, 0, 0, 1, 1, 1, true) } }).fill(-3, 62, z, 3, 68, z, id).fill(-60, 20, 107, 60, 110, 107, "stone"); return shoot(photoWorld(w), { pitch: 0, vfov: 30 }); };
    for (const [id, near, away] of [["oak_fence", 90, 100], ["poppy", 50, 60], ["short_grass", 40, 50], ["carrots", 50, 60]]) {
        assert.ok(far(id, near).rec.shapes.cells.length > 0, id); const r = far(id, away); assert.equal(r.rec.shapes.cells.length, 0, id); assert.ok(!types(r).has("minecraft:" + id), `${id}: the ray goes on`); assert.ok(types(r).has("minecraft:stone"));
    }
    const inside = createFakeWorld({ shapes: { "minecraft:tall_grass": box(0, 0, 0, 1, 1, 1, true) } }).fill(-20, 60, 6, 20, 80, 6, "stone").set(0, 65, 0, "tall_grass"), r = shoot(photoWorld(inside), { pitch: 0 }); assert.ok([...r.rec.sid].every((id) => r.rec.surfaces[id].type === "minecraft:stone"));
});

test("one behind another: a ray goes through every kind and lists each", () => {
    const row = [["oak_fence", 3], ["torch", 5], ["iron_bars", 7], ["ladder", 9], ["reeds", 11], ["poppy", 13]], shapes = Object.fromEntries(row.map(([t]) => ["minecraft:" + t, box(0, 0, 0, 1, 1, 1, true)]));
    const w = createFakeWorld({ shapes }).fill(-20, 50, 16, 20, 90, 16, "stone"); for (const [t, z] of row) w.fill(-12, 58, z, 12, 72, z, t);
    const r = shoot(photoWorld(w), { pitch: 0, vfov: 20 }), listed = new Set(r.rec.shapes.cells.map((c) => c.type)); for (const [t] of row) assert.ok(listed.has("minecraft:" + t), t); assert.ok(r.stats.casts <= 1.25 * 10800 + 12);
});

// ── where a plant stands ──

test("a plant's push off the middle of its cell is read from the point the engine tells, to a step of the text", () => {
    // short grass: a box 0.8 wide, its middle pushed by up to a quarter of a block; seen from two sides, so a side of each axis is struck
    for (const [px, pz] of [[0, 0], [0.2, -0.13], [-0.25, 0.25], [0.07, 0.21], [-0.18, -0.22]]) for (const [id, width, lean] of [["fern", 0.8, 0], ["poppy", 0.55, -0.075]]) {
        const a = 0.5 + lean + px - width / 2, b = 0.5 + lean + pz - width / 2, w = createFakeWorld({ shapes: { ["minecraft:" + id]: box(a, 0, b, a + width, 0.8, b + width, true) } }).fill(-20, 63, -4, 20, 63, 30, "stone").set(2, 64, 4, id);
        const q = settle(shoot(photoWorld(w), { yaw: -30, pitch: 14 }).rec.shapes)[0]; assert.equal(q.type, "minecraft:" + id);
        assert.ok(Math.abs(q.ox - px) <= 1 / 60 + 1e-9 && Math.abs(q.oz - pz) <= 1 / 60 + 1e-9, `${id} pushed by ${px}, ${pz}: read ${q.ox.toFixed(3)}, ${q.oz.toFixed(3)}`);
    }
});

test("a plant whose box stands over its cell's rim: the engine tells the place without its whole blocks, and it is still found", () => {
    // pushed by -0.25: the box's west side lies 0.15 outside the cell, and the engine names it by its fractional part alone
    const a = 0.5 - 0.25 - 0.4, w = createFakeWorld({ shapes: { "minecraft:fern": box(a, 0, a, a + 0.8, 0.8, a + 0.8, true) } }).fill(-20, 63, -4, 20, 63, 30, "stone").set(2, 64, 4, "fern"), q = settle(shoot(photoWorld(w), { yaw: -30, pitch: 14 }).rec.shapes)[0];
    assert.ok(Math.abs(q.ox + 0.25) <= 1 / 60 + 1e-9 && Math.abs(q.oz + 0.25) <= 1 / 60 + 1e-9, `${q.ox}, ${q.oz}`);
});

// ── the text ──

const EYE3 = [-13.5, 65.62, 200.25], place = (c) => `${c.type}|${c.y}|${c.z}|${c.x}`, sorted = (l) => [...l].sort((a, b) => (place(a) < place(b) ? -1 : 1));
let seed = 3; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }, int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const NAMES = ["minecraft:oak_fence", "minecraft:short_grass", "minecraft:chest", "other:reed", "minecraft:bamboo"];
const many = (n) => { const at = new Map(); while (at.size < n) { const c = { type: NAMES[int(0, 4)], x: -14 + int(-96, 96), y: 65 + int(-96, 96), z: 200 + int(-96, 96), v: int(0, 65535), light: int(0, 255), ox: int(0, 15) / 30 - 0.25, oz: int(0, 15) / 30 - 0.25, sink: int(0, 8) / 32 }; at.set(place(c), c); } return [...at.values()]; };

test("the list as text and back: every number, in blocks of 160, in small steps; the mobs beside it", () => {
    const herd = settleMobs([{ type: "minecraft:sheep", min: v(-20.01, 64, 210.3), max: v(-19.1, 65.3, 211.2), yaw: -300.4, light: 0xf4, color: 14, albedo: 130 }, { type: "other:beast", min: v(-14, 60, 199), max: v(-8, 70, 204), yaw: 12.4, light: 3, color: null, albedo: 11 }]);
    for (const n of [0, 1, 159, 160, 161, 1200]) for (const mobs of [[], herd]) { const cells = many(n), text = encodeList(cells, EYE3, mobs); assert.ok(/^[\x20-\x7e]*$/.test(text) && !/["\\]/.test(text), "no sign that takes two bytes in a record"); const back = decodeList(text, EYE3); assert.deepEqual(sorted(back.cells), sorted(cells)); assert.deepEqual(back.mobs, mobs); }
    assert.equal(encodeList([], EYE3, []), "");
});

test("a shot's list goes through its text unchanged", () => {
    const shapes = Object.fromEntries(FAMILIES.map(([, id, shape]) => ["minecraft:" + id, shape])), w = createFakeWorld({ shapes }).fill(-20, 63, -4, 20, 63, 30, "grass_block"); FAMILIES.forEach(([, id, , states], i) => w.set((i % 7) - 3, 64, 3 + 2 * Math.floor(i / 7), id, { states }));
    const list = shoot(photoWorld(w), { pitch: 16, vfov: 60 }).rec.shapes, eye = [EYE.x, EYE.y, EYE.z]; assert.ok(list.cells.length > 20); assert.deepEqual(sorted(decodeList(encodeList(list.cells, eye), eye).cells), sorted(settle(list)));
});
