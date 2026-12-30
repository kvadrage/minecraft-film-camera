// rayLight (core/capture_plan.js): no black cells in daylight — a struck face whose cell in front is closed (a door beside a
// wall, a plant at the foot of a step, the edges the engine rounds to a covered side) takes the light of the cell the ray came
// through; a dark place stays dark. The scenes hold the flaw: with the rule off each shows black cells, word for word as 0.2.1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createFakeWorld } from "./fakeworld.mjs";
import { runCapture } from "../../src/behavior_pack/scripts/core/capture_plan.js";
import { CAPTURE_RAY_LIGHT } from "../../src/behavior_pack/scripts/engine/capture_world.js";
import { unpackPixel, KIND_BLOCK, KIND_ENTITY, FLAG_WATER, FLAG_GLASS, FLAG_FOLIAGE } from "../../src/behavior_pack/scripts/core/pixel.js";

const v = (x, y, z) => ({ x, y, z });
const frac = (q) => q - Math.floor(q);
/** Solid blocks: the light inside them is 0/0, as the engine reads it; in tinted glass too. Leaves let light through (14 by day). */
const CLOSED = new Set(["stone", "dirt", "grass_block", "oak_planks", "cobblestone"].map((s) => `minecraft:${s}`));
const DOOR = { box: { min: v(0, 0, 0), max: v(0.1825, 1, 1) }, passable: false }; // the west side of its cell
const SHAPES = { "minecraft:wooden_door": DOOR, "minecraft:oak_slab": { box: { min: v(0, 0, 0), max: v(1, 0.5, 1) }, passable: false } };
const TINTS = { "minecraft:grass_block": { red: 0.573, green: 0.737, blue: 0.345 }, "minecraft:oak_leaves": { red: 0.25, green: 0.361, blue: 0.098 } };
/**
 * A world whose solid cells read 0/0 and whose other cells read `air(cell)`. closedLight: what the solid cells read instead - the
 * oracle: a photo of the same scene in which no closed cell is dark, made by the same core without the rule. sky(L): the sky's share of a
 * cell's light L; all of it by default.
 */
function scene(build, air = () => 15, closedLight = 0, sky = (L) => L) {
    let w = null;
    const lightFn = (c) => { const id = w.get(c.x, c.y, c.z), L = id && CLOSED.has(id) ? closedLight : id === "minecraft:tinted_glass" ? 0 : id && id.endsWith("_leaves") ? Math.max(0, air(c) - 1) : air(c); return { L, S: sky(L) }; };
    w = createFakeWorld({ lightFn, shapes: SHAPES, tints: TINTS });
    return build(w) ?? w;
}
/**
 * The engine's rounding at a block's edge: a ray that enters the ground less than `eps` blocks (along the ray) before the edge to the next
 * block comes back as THAT block, struck on the side face its neighbour covers, faceLocation 0 on the face's normal.
 * Water beside a bank comes back in the same way from a cast that asks for liquids (faceLocation 0, 0, 0).
 * 0.09 is a little less than the rule's step of 0.1: a shorter step would leave some of these edges black.
 */
function seamy(w, eps = 0.09) {
    const cast = w.getBlockFromRay;
    w.seams = 0;
    w.getBlockFromRay = (o, d, opt) => {
        const h = cast(o, d, opt);
        if (!h || h.face !== "Up" || !(CLOSED.has(h.block.typeId) || h.block.typeId.endsWith("_leaves"))) return h;
        const len = Math.hypot(d.x, d.y, d.z), u = v(d.x / len, d.y / len, d.z / len), b = h.block.location, t = (b.y + 1 - o.y) / u.y;
        for (const [a, plus, minus] of [["x", "West", "East"], ["z", "North", "South"]]) {
            const s = Math.sign(u[a]), plane = s > 0 ? b[a] + 1 : b[a], t2 = (plane - o[a]) / u[a];
            if (!s || !(t2 > t && t2 - t < eps)) continue;
            const cell = { ...b, [a]: b[a] + s }, id = w.get(cell.x, cell.y, cell.z);
            if (!id || (opt.excludeTypes ?? []).includes(id)) continue;
            const wet = id === "minecraft:water";
            if (wet && !opt.includeLiquidBlocks) continue;
            w.seams++;
            if (wet) return { block: { typeId: id, location: cell }, face: s > 0 ? plus : minus, faceLocation: v(0, 0, 0) };
            return { block: { typeId: id, location: cell }, face: s > 0 ? plus : minus, faceLocation: { x: frac(o.x + u.x * t2), y: frac(o.y + u.y * t2), z: frac(o.z + u.z * t2), [a]: 0 } };
        }
        return h;
    };
    return w;
}
/** The shutter's rules (engine/capture_world.js); adaptive off, so that every pixel is traced and pictures compare cell by cell. */
const RULES = { w: 64, h: 48, vfov: 60, maxReach: 64, plantPass: true, mobModels: true, ownBlocks: true, biomeTints: true, materials: true, adaptive: false, sky: { dim: "o", biome: "minecraft:plains", tod: 6000, wx: "clear", uw: 0, yaw: 0, pitch: 0 } };
const shoot = (w, pose, rayLight = true) => runCapture({ ...RULES, ...pose, rayLight }, w);
const black = (r) => [...r.words].filter((q) => q >>> 30 === KIND_BLOCK && ((q >>> 14) & 255) === 0).length;
const differ = (a, b) => [...a.words].filter((q, i) => q !== b.words[i]).length;

// ── the scenes with the flaw ──
/** A step one block high along x = 0 with flowers at its foot, seen from the edge above: each is struck on the side that looks at the step. */
const plants = (w) => { w.fill(-12, 63, -12, 12, 63, 12, "grass_block").fill(-12, 64, -12, -1, 64, 12, "grass_block").fill(0, 64, -12, 0, 64, 12, "poppy"); };
const PLANTS = { origin: v(-0.8, 66.62, 0.4), yaw: -40, pitch: 35 };
/** A door two blocks high whose plate lies on the far side of its cell from the wall it stands beside; the ray passes the wall's corner. */
const door = (w) => { w.fill(-8, 63, -8, 8, 63, 8, "stone").fill(1, 64, -4, 1, 66, 0, "oak_planks").fill(0, 64, 0, 0, 65, 0, "wooden_door"); };
const DOOR_POSE = { origin: v(1.9, 65.3, 4.2), yaw: 155, pitch: 3, vfov: 40 };
/** Flat ground of three blocks, with the engine's rounding at their edges. */
const ground = (w) => { for (let x = -24; x <= 24; x++) for (let z = -24; z <= 24; z++) w.set(x, 63, z, ["grass_block", "stone", "dirt"][(x + 2 * z + 144) % 3]); return seamy(w); };
const GROUND = { origin: v(0.37, 65.62, -9.2), yaw: -17, pitch: 24 };
/** Rows of leaves set level into stone: a leaf's side face, covered by the stone, is what the rounding names. */
const hedge = (id) => (w) => { for (let x = -24; x <= 24; x++) w.fill(x, 63, -24, x, 63, 24, x & 1 ? id : "stone"); return seamy(w); };
const HEDGE = { origin: v(-9.2, 65.62, 0.37), yaw: -73, pitch: 24 };
/** A pane wall of one glass type between the eye and a scene. */
const behind = (build, id, z) => (w) => { const r = build(w); w.fill(-12, 60, z, 12, 80, z, id); return r; };
const FLAWED = [
    ["a flower at the foot of a step", plants, PLANTS, 10], ["a door beside a wall", door, DOOR_POSE, 40], ["the ground's edges", ground, GROUND, 10],
    ["oak leaves beside stone", hedge("oak_leaves"), HEDGE, 5], ["azalea leaves beside stone", hedge("azalea_leaves"), HEDGE, 5],
    ["the door behind clear glass", behind(door, "glass", 2), DOOR_POSE, 40], ["the door behind stained glass", behind(door, "red_stained_glass", 2), DOOR_POSE, 40],
];
for (const [name, build, pose, least] of FLAWED) {
    test(`${name}: no black cell in daylight, and each word is the one a lit neighbour cell would give`, () => {
        const off = shoot(scene(build), pose, false), lit = shoot(scene(build, () => 15, 15), pose, false), on = shoot(scene(build), pose);
        assert.ok(black(off) >= least, `the flaw is in the scene: ${black(off)} black cells without the rule`);
        assert.equal(black(lit), 0);
        assert.equal(black(on), 0, `black cells left of ${black(off)}`);
        for (let i = 0; i < on.words.length; i++) {
            const a = unpackPixel(on.words[i]), b = unpackPixel(lit.words[i]);
            // a leaf's own cell or the one above it may stand for the closed one: 14 or 15; the pick may follow the light
            if (a.flags & FLAG_FOLIAGE && a.L !== b.L) { assert.ok(a.L >= 14 && a.S >= 14, `cell ${i}: ${JSON.stringify(a)}`); continue; }
            assert.equal(on.words[i], lit.words[i], `cell ${i}: ${JSON.stringify(a)} against ${JSON.stringify(b)}`);
        }
        assert.equal(on.stats.casts, off.stats.casts, "no cast more");
        assert.ok(on.stats.lightReads - off.stats.lightReads <= black(off), `${off.stats.lightReads} -> ${on.stats.lightReads} light reads`);
    });
}
test("the scenes hold what they claim: glass words behind glass, foliage words on the hedges, hits named by the rounding", () => {
    const g = shoot(scene(behind(door, "red_stained_glass", 2)), DOOR_POSE, false);
    assert.ok([...g.words].filter((q) => (q & FLAG_GLASS) && ((q >>> 14) & 255) === 0).length >= 40);
    for (const id of ["oak_leaves", "azalea_leaves"]) assert.ok([...shoot(scene(hedge(id)), HEDGE, false).words].some((q) => (q & FLAG_FOLIAGE) && ((q >>> 14) & 255) === 0), id);
    const w = scene(ground); shoot(w, GROUND, false); assert.ok(w.seams >= 10, `${w.seams} seam hits`);
});
test("seen through water without the materials rule a door keeps its own light: cured too; with it a word under water has the surface's light and does not change", () => {
    const pond = (w) => { door(w); for (let x = -8; x <= 8; x++) for (let z = -8; z <= 8; z++) for (let y = 64; y <= 65; y++) if (!w.get(x, y, z)) w.set(x, y, z, "water"); };
    const pose = { origin: v(1.3, 68.4, 2.9), yaw: 155, pitch: 42, vfov: 40 };
    const wet = (r) => [...r.words].filter((q) => (q & FLAG_WATER) && ((q >>> 14) & 255) === 0).length;
    const off = shoot(scene(pond), { ...pose, materials: false }, false), on = shoot(scene(pond), { ...pose, materials: false });
    assert.ok(wet(off) >= 10, `${wet(off)} black cells under water`);
    assert.equal(wet(on), 0);
    const a = shoot(scene(pond), pose, false), b = shoot(scene(pond), pose);
    assert.ok([...a.words].filter((q) => q & FLAG_WATER).length > 500);
    assert.equal(wet(a), 0);
    assert.ok([...a.words].every((q, i) => !(q & FLAG_WATER) || q === b.words[i]), "a word under water changed");
});
/** Deep water behind a bank of stone (x < 0), with the engine's rounding: at x = 0 a ray enters the water by the side the bank covers. */
const pool = (floor, id = "stone", window = "air") => (w) => {
    w.fill(-12, 40, -12, -1, 63, 12, "stone").fill(0, 40, -12, 14, 63, 12, "water").fill(0, 40, -12, 14, floor - 1, 12, "stone").fill(0, floor, -12, 14, floor, 12, id);
    return seamy(w.fill(-2, 64, -12, -2, 80, 12, window));
};
const POOL = { origin: v(-1.6, 65.62, 0.4), yaw: -90, pitch: 47 }, FARTHER = { origin: v(-2.6, 65.62, 0.4), yaw: -90, pitch: 33 };
const DIVER = { typeId: "minecraft:cow", center: v(1.2, 62.4, 0.5), extent: v(1.1, 1.3, 3), yaw: 0, localizationKey: "entity.cow.name" };
const WET = [
    ["the floor", pool(60), POOL], ["a floor of glass", pool(60, "glass"), POOL], ["the deep water itself", pool(41), POOL],
    ["an animal", pool(60), { ...POOL, entities: [DIVER] }, KIND_ENTITY], ["the floor behind a window", pool(60, "stone", "glass"), FARTHER],
];
for (const [name, build, pose, kind = KIND_BLOCK] of WET) {
    test(`${name} seen through water, where the ray enters it by the side its bank covers: no black cell, the light over the bank`, () => {
        const wet = (r) => [...r.words].filter((q) => q >>> 30 === kind && (q & FLAG_WATER) && ((q >>> 14) & 255) === 0).length;
        const air = (c) => (c.x < 0 && c.y === 64 ? 11 : 15); // the cell over the bank, where the ray was, is not the eye's and not the one over the water
        const off = shoot(scene(build, air), pose, false), lit = shoot(scene(build, air, 11), pose, false), on = shoot(scene(build, air), pose);
        assert.ok(wet(off) >= 8, `${wet(off)} black cells without the rule`);
        assert.equal(black(on), 0);
        assert.equal(differ(on, lit), 0, "each word is the one a lit neighbour cell would give");
        assert.equal(on.stats.casts, off.stats.casts, "no cast more");
        assert.equal(differ(shoot(scene(build, () => 0), pose, false), shoot(scene(build, () => 0), pose)), 0, "the same edge in the dark");
    });
}
test("the light taken is the ray's cell's own: a door beside a wall at dusk, at night and by a lamp", () => {
    for (const L of [2, 4, 9, 11]) {
        const off = shoot(scene(door, () => L), DOOR_POSE, false), on = shoot(scene(door, () => L), DOOR_POSE);
        const cured = [...on.words].filter((q, i) => q !== off.words[i]).map((q) => unpackPixel(q));
        assert.ok(cured.length >= 40, `light ${L}: ${cured.length} cells`);
        assert.ok(cured.every((p) => p.L === L && p.S === L), `light ${L}`);
    }
});
test("lamps alone, the sky's light 0: the cell the ray was in 0.1 block before the hit lends its light, and a word that has light keeps it", () => {
    // the door's own cell reads 5, the cells round it 9; a second door looks at an open cell that reads 7, its own cell reads 3
    const doors = (w) => { door(w); w.fill(-2, 64, 0, -2, 65, 0, "wooden_door"); }, row = { "0": 5, "-1": 7, "-2": 3 };
    const lamps = (c) => (c.z === 0 && row[c.x]) || 9, w = scene(doors, lamps, 0, () => 0), cast = w.getBlockFromRay;
    let own = 0, cut = 0, between = 0; // the rays on the flawed door by the way they ran in its cell, entered through z = 1
    w.getBlockFromRay = (o, d, opt) => {
        const h = cast(o, d, opt);
        if (h && h.block.typeId === "minecraft:wooden_door" && h.block.location.x === 0 && h.face === "East") { const way = ((0.1825 - o.x) / d.x - (1 - o.z) / d.z) * Math.hypot(d.x, d.y, d.z); if (way < 0.1) cut++; else own++; if (way > 0.1 && way < 0.2) between++; }
        return h;
    };
    const off = shoot(w, DOOR_POSE, false), on = shoot(scene(doors, lamps, 0, () => 0), DOOR_POSE), count = (L) => [...on.words].filter((q, i) => q !== off.words[i] && unpackPixel(q).L === L && unpackPixel(q).S === 0).length;
    assert.ok(black(off) >= 40 && own + cut === black(off) && cut > 0 && between > 0, `${black(off)} black cells, ${own} + ${cut} rays, ${between} between 0.1 and 0.2`);
    assert.ok([...off.words].filter((q) => unpackPixel(q).L === 7).length >= 40, "the second door is in view");
    assert.equal(black(on), 0);
    assert.deepEqual([count(5), count(9), differ(off, on)], [own, cut, own + cut]);
});

// ── what must not change ──
const room = (w) => { w.fill(-6, 63, -6, 6, 68, 6, "stone").fill(-5, 64, -5, 5, 67, 5, "air").fill(1, 64, -4, 1, 66, 0, "oak_planks").fill(0, 64, 0, 0, 65, 0, "wooden_door").fill(-4, 64, -5, -2, 64, -4, "oak_slab").fill(3, 64, -5, 3, 64, 0, "poppy").fill(2, 64, -5, 2, 64, 0, "stone"); };
const inRoom = (c) => Math.abs(c.x) <= 5 && Math.abs(c.z) <= 5 && c.y >= 64 && c.y <= 67;
/** Light that falls by one a step from the mouth of a tunnel (x = 0): 6, 5, ... 0; bumps of whole blocks on the floor, nothing covered or thin. */
const tunnel = (w) => { w.fill(-1, 62, -3, 24, 68, 4, "stone").fill(-1, 64, -1, 22, 66, 2, "air"); for (let x = 1; x <= 21; x += 3) w.set(x, 64, x % 2 ? -1 : 2, "stone"); };
const falling = (c) => Math.max(0, 6 - Math.abs(c.x) - Math.abs(c.y - 64) - Math.abs(c.z));
test("a dark place stays dark, bit for bit: a closed room by day, the same room with a lamp outside its wall", () => {
    for (const out of [15, 9]) {
        const air = (c) => (inRoom(c) ? 0 : out), pose = { origin: v(1.9, 65.3, 4.2), yaw: 155, pitch: 6, vfov: 80 };
        const off = shoot(scene(room, air), pose, false), on = shoot(scene(room, air), pose);
        assert.equal(black(off), off.words.length, "all of it is dark");
        assert.equal(differ(off, on), 0);
    }
});
test("light that falls to 0 along a tunnel stays as it is: an open cell at 0 beside lit ones is dark, not closed", () => {
    for (const [yaw, pitch, vfov] of [[-90, 12, 60], [-70, 25, 60], [-110, 30, 40]]) {
        const pose = { origin: v(0.4, 65.62, 0.6), yaw, pitch, vfov };
        const off = shoot(scene(tunnel, falling), pose, false), on = shoot(scene(tunnel, falling), pose);
        assert.ok(black(off) > 100, `${black(off)} dark cells`);
        assert.equal(differ(off, on), 0);
    }
});
test("two or three cell steps from an open cell at 0 a cell may read 2 or 3: through a long lens on the floor's corner nothing changes", () => {
    // the floor cell (5, 63, 5) under the open cell (5, 64, 5) at 0; (4, 64, 4) reads 2, (4, 65, 4) reads 3
    const air = (c) => Math.max(0, Math.abs(Math.min(0, c.x - 5)) + Math.abs(Math.min(0, c.z - 5)) + Math.max(0, c.y - 64));
    const build = (w) => { w.fill(-10, 63, -10, 20, 63, 20, "stone"); };
    for (const [dy, pitch] of [[2, 29], [0.35, 5.5]]) {
        const at = v(5.02, 64, 5.02), k = dy / Math.tan(pitch * Math.PI / 180) / Math.SQRT2;
        const pose = { origin: v(at.x - k, at.y + dy, at.z - k), yaw: -45, pitch, vfov: 1.2 };
        const off = shoot(scene(build, air), pose, false), on = shoot(scene(build, air), pose);
        assert.ok(black(off) > 100, `${black(off)} dark cells`);
        assert.equal(differ(off, on), 0);
    }
});
for (const id of ["stone", "water"]) test(`${id} behind tinted glass keeps its dark, also where the ray only cuts the glass's corner`, () => {
    const wall = (w) => { w.fill(-12, 60, -1, 12, 75, 0, "stone").fill(-12, 60, 0, 12, 75, 0, id); for (let x = -12; x <= 12; x += 2) for (let y = 61; y <= 75; y += 2) w.set(x, y, 0, "tinted_glass"); };
    const pose = { origin: v(0.3, 66.62, 5.4), yaw: 150, pitch: 8, vfov: 40 }, w = scene(wall), cast = w.getBlockFromRay;
    let near = 0; // struck on a side less than 0.1 block after the ray entered the glass by its front, z = 1
    const since = (d, h) => { // along the ray, from the front to the struck side; liquids report no point
        const a = h.face === "West" || h.face === "East" ? "x" : "y", at = h.block.location[a] + (h.face === "East" || h.face === "Up" ? 1 : 0);
        return ((at - pose.origin[a]) / d[a] - (1 - pose.origin.z) / d.z) * Math.hypot(d.x, d.y, d.z);
    };
    w.getBlockFromRay = (o, d, opt) => { const h = cast(o, d, opt); if (h && h.block.location.z === 0 && h.face !== "South" && since(d, h) < 0.1) near++; return h; };
    const off = shoot(w, pose, false), on = shoot(scene(wall), pose);
    assert.ok(black(off) > 100 && near >= 10, `${black(off)} dark cells, ${near} at the glass's corners`);
    assert.equal(differ(off, on), 0);
});
test("a covered face in the dark stays dark, and the word of an animal on land never changes", () => {
    const cave = (w) => { ground(w); w.fill(-24, 70, -24, 24, 70, 24, "stone"); return w; };
    const a = shoot(scene(cave, () => 0), GROUND, false), b = shoot(scene(cave, () => 0), GROUND);
    assert.equal(differ(a, b), 0);
    // a cow that stands against a wall, its middle inside the wall's cell: the word's light is the entity's own rule
    const cow = { typeId: "minecraft:cow", center: v(1.2, 64.7, 0.5), extent: v(0.9, 0.7, 0.45), yaw: 0, localizationKey: "entity.cow.name" };
    const off = shoot(scene(door), { ...DOOR_POSE, entities: [cow] }, false), on = shoot(scene(door), { ...DOOR_POSE, entities: [cow] });
    const cells = [...off.words].map((q, i) => [q, i]).filter(([q]) => q >>> 30 === KIND_ENTITY);
    assert.ok(cells.length > 20, `${cells.length} cells of the cow`);
    assert.ok(cells.every(([q, i]) => on.words[i] === q));
});
/** The words of 0.2.1 (the core before the rule) for the scenes above, as the first 16 digits of their SHA-1. */
const V021 = Object.freeze({
    "a flower at the foot of a step": "ce4756bc0d32f123",
    "a door beside a wall": "5a6426e21f1fb8e2",
    "the ground's edges": "6059f3c180a177fd",
    "oak leaves beside stone": "a6583d15cd8eae0a",
    "azalea leaves beside stone": "6d6054aaade2f33c",
    "the door behind clear glass": "fb9b7d170e264e80",
    "the door behind stained glass": "8eb82993425f4727",
    "the floor": "9d8fa75c7e4570c1",
    "a floor of glass": "e3874e44073484b3",
    "the deep water itself": "a0b91df6cdd5cbb4",
    "an animal": "ab4c90a99b3598c1",
    "the floor behind a window": "649f06d6ea15b6c4",
});
const print = (/** @type {Uint32Array} */ w) => createHash("sha1").update(Buffer.from(w.buffer, w.byteOffset, w.byteLength)).digest("hex").slice(0, 16);
test("the rule off is 0.2.1, word for word; the key left out is off too", () => {
    for (const [name, build, pose] of [...FLAWED, ...WET]) {
        assert.equal(print(shoot(scene(build), pose, false).words), V021[name], name);
        assert.equal(print(runCapture({ ...RULES, ...pose }, scene(build)).words), V021[name], `${name}: left out`);
    }
});
test("the shutter switches the rule on", () => {
    assert.equal(CAPTURE_RAY_LIGHT, true);
    assert.match(readFileSync(new URL("../../src/behavior_pack/scripts/engine/capture_world.js", import.meta.url), "utf8"), /rayLight: CAPTURE_RAY_LIGHT,/);
});
