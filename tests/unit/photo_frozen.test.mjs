// What a stored film or picture silently depends on (docs/v0.3-PLAN.md, section 2): tables and numbers it names by place or by
// value and does not carry. They are append only: a changed order or number makes every old frame another picture without a
// single error. So each is pinned here as it was when 0.3's formats were settled; something new goes to the END, and the
// pins of what was there stay. The fixture films of photo_golden.test.mjs are the other half of this check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { blockIdsV1 } from "../../src/behavior_pack/scripts/data/block_colors_v1.js";
import { MOB_MODELS, MODEL_ALIASES } from "../../src/behavior_pack/scripts/core/mobmodels.js";
import { PLANE_UNIT, UP, DOWN, NORTH, SOUTH, EAST, WEST, DIAG_XZ, DIAG_ZX } from "../../src/behavior_pack/scripts/core/photo/surface.js";
import { settingOf } from "../../src/behavior_pack/scripts/core/photo/settings.js";
import { FOREIGN } from "../../src/behavior_pack/scripts/core/photo/film.js";
import { SIZES, COLOURS_MAX, packSteps } from "../../src/behavior_pack/scripts/core/photo/picture_text.js";
import { CODE_COUNT, EXTRA_COUNT, extraCode } from "../../src/behavior_pack/scripts/core/photo/palette.js";
import { kindOf, statesOf, createList, strike, settle } from "../../src/behavior_pack/scripts/core/photo/thin.js";
import { tagger } from "../../src/behavior_pack/scripts/core/photo/families.js";

const sha = (/** @type {unknown} */ v) => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);

test("frozen: a film names a block by its place in blockIdsV1(): the first 1,466 stay, and the table never reaches the add-on names", () => {
    const ids = blockIdsV1();
    assert.equal(sha(ids.slice(0, 1466)), "b71a960438a76538"); assert.ok(ids.length <= 2047 && FOREIGN === 2048, `${ids.length} ids`); assert.equal(new Set(ids).size, ids.length);
});

test("frozen: planes in 1/960 block, the numbers of the directions", () => {
    assert.equal(PLANE_UNIT, 960); assert.deepEqual([UP, DOWN, NORTH, SOUTH, EAST, WEST, DIAG_XZ, DIAG_ZX], [0, 1, 2, 3, 4, 5, 6, 7]);
});

test("frozen: a mob's model is drawn part by part in the order of its list", () => {
    // Since the mobs stand in a film by name, place and size (thin.js), no film counts parts; the drawing of old films still does.
    /** Model and how many of its parts are pinned; a new part goes to the end of its list and into this line. */
    const PINNED = "cow:11 pig:7 sheep:7 chicken:8 player:7 zombie:6 skeleton:8 creeper:9 spider:12 villager_v2:5 wolf:12 cat:9 horse:11 iron_golem:9 fox:11 rabbit:9 llama:9 goat:9 bee:8 axolotl:10";
    const parts = PINNED.split(" ").map((q) => q.split(":")).map(([m, n]) => [m, MOB_MODELS["minecraft:" + m].slice(0, Number(n)).map((p) => p.slice(0, 6))]);
    for (const [q, [m, list]] of PINNED.split(" ").map((x, i) => /** @type {const} */ ([x, parts[i]]))) assert.equal(q, `${m}:${list.length}`);
    assert.equal(sha(parts), "b1f98b4d8e0783bf"); assert.equal(sha(Object.entries(MODEL_ALIASES).slice(0, 13)), "9cd106e8ce8e0aea");
});

test("frozen: the settings by id, the sizes of a picture by sign, the codes", () => {
    assert.deepEqual([1, 2, 3].map((id) => { const s = settingOf(id); return [s.id, ...s.rays, ...s.picture]; }), [[1, 160, 120, 240, 180], [2, 120, 90, 160, 120], [3, 120, 90, 240, 180]]);
    // the light a film of that setting was shot with, and what its water does: a film names them by the id alone
    const fine = { softFoot: 0.34, levels: true, guess: true, ripple: 0.16 }; assert.deepEqual([1, 2, 3].map((id) => ({ ...settingOf(id)?.air })), [fine, { softFoot: 0.17, levels: false, guess: false, ripple: 0 }, fine]);
    for (const id of [0, 4, 9, undefined, null, "3", "constructor"]) assert.equal(settingOf(/** @type {any} */ (id)), undefined, String(id));
    assert.deepEqual(Object.entries(SIZES).slice(0, 3), [["1", [240, 180]], ["2", [160, 120]], ["3", [120, 90]]]); assert.equal(COLOURS_MAX, 512);
    assert.equal(CODE_COUNT, 5888); assert.equal(EXTRA_COUNT, 1280);
    assert.deepEqual([0, 255, 256, 511, 512, 767, 768, 1023, 1024, 1279].map(extraCode), [4352, 4607, 4608, 4863, 5120, 5375, 5376, 5631, 5632, 5887]);
});

test("frozen: how a picture tells its colours: one of each length a gap can have", () => {
    const flat = [0, 1, 1023, 1024, 2047, 2048, 4095, 4096, 4351, 4352, 5887].map((c) => { const steps = packSteps(new Uint16Array(120 * 90).fill(c), 120, 90, 11400); for (;;) { const q = steps.next(); if (q.done) return q.value.pic; } });
    assert.equal(sha(flat), "23a4643894c1b127");
});

// Every state the two modules ask for, with values of both spellings the game has had. Forty made-up blocks, each state drawn at random
// (a fixed seed) or absent, are shown to every block id of the table: another number for any of them moves the pin.
const STATES = {
    "minecraft:connection_north": [true, false, 1, 0], "minecraft:connection_east": [true, false], "minecraft:connection_south": [true, false], "minecraft:connection_west": [true, false],
    "minecraft:cardinal_direction": ["south", "west", "north", "east"], "minecraft:facing_direction": ["down", "up", "north", "south", "west", "east"], direction: [0, 1, 2, 3], facing_direction: [0, 1, 2, 3, 4, 5],
    open_bit: [true, false, 1, 0], in_wall_bit: [true, false], wall_post_bit: [true, false], wall_connection_type_north: ["none", "short", "tall"], wall_connection_type_east: ["none", "short", "tall"],
    wall_connection_type_south: ["none", "short", "tall"], wall_connection_type_west: ["none", "short", "tall"], torch_facing_direction: ["unknown", "west", "east", "north", "south", "top"], hanging: [true, false, 1, 0],
    pillar_axis: ["x", "y", "z"], vine_direction_bits: [0, 1, 5, 15], multi_face_direction_bits: [0, 1, 33, 63], rail_direction: [0, 1, 5, 9], growth: [0, 1, 2, 3, 5, 7], bamboo_leaf_size: ["no_leaves", "small_leaves", "large_leaves"],
    attachment: ["standing", "hanging", "side", "multiple"], head_piece_bit: [true, false], upper_block_bit: [true, false, 1, 0], age: [0, 1, 2, 3], dripstone_thickness: ["tip", "frustum", "middle", "base", "merge"],
};
const NEIGHBOURS = ["", "minecraft:stone", "minecraft:oak_fence", "minecraft:glass_pane", "minecraft:iron_bars", "minecraft:short_grass", "minecraft:oak_fence_gate"];
let seed = 1; const pick = (/** @type {any[]} */ list) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return list[(seed >>> 8) % list.length]; };
const MADE_UP = Array.from({ length: 40 }, () => {
    const own = Object.fromEntries(Object.entries(STATES).map(([k, values]) => [k, pick([undefined, ...values])])), near = [0, 0, 0, 0].map(() => pick(NEIGHBOURS));
    return { state: (/** @type {string} */ name) => { assert.ok(name in STATES, `a state this test does not know: ${name}`); return own[name]; }, typeAt: (/** @type {number} */ x, /** @type {number} */ _y, /** @type {number} */ z) => near[z < 0 ? 0 : x > 0 ? 1 : z > 0 ? 2 : 3] };
});

test("frozen: the number a thin thing's states are kept as, and the states read back from it", () => {
    const ids = blockIdsV1().slice(0, 1466), kinds = ids.map((t) => [t, kindOf(t)]).filter(([, k]) => k !== null), seen = kinds.map(([t, k]) => [t, k.fam, k.act, k.tall, MADE_UP.map((h) => k.v(h))]);
    assert.equal(kinds.length, 286); assert.equal(sha(seen), "598b6aeb11892e8c");
    assert.equal(sha(["nether_wart", "pointed_dripstone", "wheat"].map((n) => Array.from({ length: 16 }, (_, v) => statesOf(n, v)))), "1d8c178a254c09c0");
});

test("frozen: the side of its cell a door's or a trapdoor's leaf stands at, from where a ray struck it", () => {
    // Directions 0-5 (up, down, north, south, east, west), the struck plane at 3/16 and at 13/16 of the cell: 8 known, 1 2 3 the axis (y, z, x), 4 the far half.
    const leafOf = (/** @type {string} */ type, /** @type {number} */ dir, /** @type {number} */ plane) => {
        const a = ["y", "y", "z", "z", "x", "x"][dir], cell = { x: 4, y: 64, z: 9 }, at = { x: 0.5, y: 0.5, z: 0.5, [a]: plane }, d = { x: 0, y: 0, z: 0, [a]: dir === 1 || dir === 2 || dir === 5 ? 1 : -1 }, t = 5;
        const o = { x: cell.x + at.x - d.x * t, y: cell.y + at.y - d.y * t, z: cell.z + at.z - d.z * t }, list = createList(96), k = kindOf(type);
        strike(list, k, { cell, t, typeId: type, dir, o, d, told: at, foot: 0.01, state: () => undefined, stateAt: () => undefined, typeAt: () => "", lightAt: () => 255 }); return settle(list)[0].v;
    };
    const all = (/** @type {string} */ type) => [0, 1, 2, 3, 4, 5].map((dir) => [3 / 16, 13 / 16].map((p) => leafOf(type, dir, p)));
    assert.deepEqual(all("minecraft:wooden_door"), [[0, 0], [0, 0], [10, 14], [10, 14], [11, 15], [11, 15]], "a door is not known from above or below");
    assert.deepEqual(all("minecraft:trapdoor"), [[9, 13], [9, 13], [10, 14], [10, 14], [11, 15], [11, 15]]);
});

test("frozen: the tag of a surface: a log's axis, the side a chest looks to, a door's half", () => {
    const seen = blockIdsV1().slice(0, 1466).map((t) => [t, tagger(t)]).filter(([, f]) => f !== null).map(([t, f]) => [t, MADE_UP.map((h) => f(h))]);
    assert.equal(seen.length, 106); assert.equal(sha(seen), "531de9ef703a1d9b");
});
