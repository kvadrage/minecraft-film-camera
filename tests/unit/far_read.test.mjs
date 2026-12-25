// core/far_read.js — what far land is read by (docs/v0.3-DESIGN.md): when a picture looks for it, which cells are copied,
// the borrowed tint, the word for the status page.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    farRefusal, asksForLand, farVerdict, sectionBox, sectionKey, sectionOf, createTintMemory, tintKind, isForeign, FAR_SEEN_CODE, TINT_BASE, PLAINS_TINT, FIXED_TINT,
    SEED_COLUMNS, SEED_SPOTS, SECTION, FAR_SECTIONS_MAX, FAR_NEIGHBOUR_MAX, FAR_COPY_PREFIX,
} from "../../src/behavior_pack/scripts/core/far_read.js";
import { FAR_REACH, REACH_MAX, reach } from "../../src/behavior_pack/scripts/core/reach.js";
import { depthCode, depthDistance, packPixel, hazeWord, SKY_WORD, KIND_BLOCK, KIND_ENTITY, DEPTH_MAX } from "../../src/behavior_pack/scripts/core/pixel.js";

const HEIGHT = { min: -64, max: 320 };
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;

test("the far reach is 108 blocks: past today's 96, short of the last depth code; every other caller of reach() keeps 96", () => {
    assert.equal(FAR_REACH, 108);
    assert.equal(REACH_MAX, 96);
    assert.ok(depthCode(FAR_REACH) < DEPTH_MAX && depthDistance(DEPTH_MAX) > FAR_REACH, "a hit at 108 blocks still has a depth of its own");
    assert.equal(reach({ x: 0.5, y: 0, z: 0.5 }, { x: 1, y: 0, z: 0 }, () => true), 96);
});

test("a picture looks for far land in a clear Overworld with a dry eye; not in the Nether, the End, under water, in rain or thunder, or with 'Capture load: Light'", () => {
    const shot = { dim: "minecraft:overworld", wx: "clear", uw: 0, captureLoad: "normal" };
    assert.equal(farRefusal(shot), null);
    assert.equal(farRefusal({ ...shot, captureLoad: undefined }), null, "a setting that can't be read is the default");
    for (const [change, why] of [
        [{ dim: "minecraft:nether" }, "place"], [{ dim: "minecraft:the_end" }, "place"], [{ uw: 1 }, "place"], [{ uw: true }, "place"],
        [{ wx: "rain" }, "weather"], [{ wx: "thunder" }, "weather"], [{ captureLoad: "light" }, "light"],
    ]) assert.equal(farRefusal({ ...shot, ...change }), why, JSON.stringify(change));
});

test("the box of a cell: its chunk section and one spare cell on every side, cut at the world's bottom and top, for every cell of a section the same", () => {
    assert.deepEqual(sectionBox({ x: 5, y: 70, z: -3 }, HEIGHT), { from: { x: -1, y: 63, z: -17 }, to: { x: 16, y: 80, z: 0 } });
    assert.deepEqual(sectionBox({ x: -1, y: -64, z: 16 }, HEIGHT), { from: { x: -17, y: -64, z: 15 }, to: { x: 0, y: -48, z: 32 } }, "the bottom");
    assert.deepEqual(sectionBox({ x: 0, y: 319, z: 0 }, HEIGHT).to.y, 319, "the top");
    for (const v of [-33, -32, -17, -16, -1, 0, 1, 15, 16, 31, 32, 111]) {
        const l = { x: v, y: v, z: -v }, { from, to } = sectionBox(l, HEIGHT);
        for (const a of ["x", "y", "z"]) assert.ok(l[a] - from[a] >= 1 && to[a] - l[a] >= 1, `${a} ${l[a]}: a spare cell on both sides`);
        for (const a of ["x", "y", "z"]) assert.equal(to[a] - from[a] + 1, SECTION + 2, `${a} ${l[a]}`);
        // the section itself lies in one chunk column
        assert.deepEqual([sectionOf(from.x + 1), sectionOf(from.z + 1)], [sectionOf(to.x - 1), sectionOf(to.z - 1)]);
        assert.equal(sectionKey(l), sectionKey({ x: from.x + 1, y: from.y + 1, z: from.z + 1 }), "one key a section");
    }
    assert.notEqual(sectionKey({ x: 15, y: 0, z: 0 }), sectionKey({ x: 16, y: 0, z: 0 }));
    assert.ok(/^[a-z]+:[a-z_]+$/.test(FAR_COPY_PREFIX) && FAR_SECTIONS_MAX === 96 && FAR_NEIGHBOUR_MAX === 80);
});

test("the tints are looked for in every chunk column within five of the eye, the nearest first, at five cells inside the chunk", () => {
    assert.equal(SEED_COLUMNS.length, 89);
    assert.equal(new Set(SEED_COLUMNS.map(String)).size, 89);
    assert.deepEqual(SEED_COLUMNS[0], [0, 0]);
    const far = SEED_COLUMNS.map(([x, z]) => Math.hypot(x, z));
    assert.ok(far.every((d, i) => i === 0 || d >= far[i - 1]), "nearest first");
    // simulation distance 4: all 57 chunks that tick are among them
    for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) if (Math.abs(x) + Math.abs(z) <= 5) assert.ok(SEED_COLUMNS.some(([a, b]) => a === x && b === z), `${x},${z}`);
    assert.ok(SEED_SPOTS.length === 5 && SEED_SPOTS.flat().every((v) => v >= 0 && v < SECTION));
});

test("a borrowed tint: the block's own base colour × the tint of the nearest reading of its kind; without one the last a ray brought; without that the plains'", () => {
    assert.deepEqual(["grass_block", "short_grass", "oak_leaves", "vine", "water", "stone", "birch_leaves", "spruce_leaves"].map((t) => tintKind(`minecraft:${t}`)),
        ["grass", "grass", "foliage", "foliage", "water", null, null, null]);
    const m = createTintMemory(), at = (x, z) => ({ x, y: 64, z });
    /** What the game would say of a block in a place with this tint. */
    const said = (id, t) => { const b = TINT_BASE[id] ?? [1, 1, 1]; return { red: b[0] * t[0], green: b[1] * t[1], blue: b[2] * t[2] }; };
    const is = (c, id, t, why) => { const w = said(id, t); assert.ok(c && near(c.red, w.red) && near(c.green, w.green) && near(c.blue, w.blue), `${why}: ${JSON.stringify(c)} for ${JSON.stringify(w)}`); };
    const [grass, leaves, vine, water] = ["grass_block", "oak_leaves", "vine", "water"].map((t) => `minecraft:${t}`);
    is(m.tinted(grass, at(0, 0)), grass, PLAINS_TINT.grass, "nothing read: the plains");
    is(m.tinted(leaves, at(0, 0)), leaves, PLAINS_TINT.foliage, "nothing read: the plains");
    is(m.tinted(water, at(0, 0)), water, PLAINS_TINT.water, "nothing read: the plains");
    const swamp = [0.4, 0.5, 0.3], savanna = [0.7, 0.6, 0.2], forest = [0.3, 0.8, 0.3];
    m.learn(vine, said(vine, swamp));
    is(m.tinted(leaves, at(50, 0)), leaves, swamp, "a vine's reading serves the leaves: one kind, two base colours");
    is(m.tinted(grass, at(50, 0)), grass, PLAINS_TINT.grass, "another kind learns nothing from it");
    m.seed(leaves, said(leaves, savanna), { x: 0, z: 0 });
    m.seed(vine, said(vine, forest), { x: 100, z: 0 });
    is(m.tinted(leaves, at(20, 3)), leaves, savanna, "the nearest place");
    is(m.tinted(leaves, at(90, -3)), leaves, forest, "the nearest place");
    m.learn(leaves, said(leaves, swamp));
    is(m.tinted(leaves, at(20, 3)), leaves, savanna, "a reading with a place goes before the last one");
    // what has no tint of its place
    for (const [id, t] of Object.entries(FIXED_TINT)) assert.deepEqual(m.tinted(id, at(9, 9)), { red: t[0], green: t[1], blue: t[2] }, `${id}: the same everywhere`);
    assert.equal(m.tinted("minecraft:stone", at(0, 0)), undefined);
    m.learn("minecraft:birch_leaves", { red: 1, green: 0, blue: 0 });
    m.learn("minecraft:stone", { red: 1, green: 0, blue: 0 });
    m.learn(grass, undefined);
    is(m.tinted(grass, at(0, 0)), grass, PLAINS_TINT.grass, "a block without a place's tint teaches nothing, nor a missing reading");
});

test("a foreign block's colour: its type's last reading, awake or before the first ray, whatever the place; one answer a picture; kept from picture to picture; none for a type never read", () => {
    const at = (x, z) => ({ x, y: 64, z }), red = { red: 0.7, green: 0.2, blue: 0.15 }, blue = { red: 0.1, green: 0.2, blue: 0.8 };
    assert.deepEqual(["other:bricks", "minecraft:not_yet_known", "minecraft:stone", "minecraft:oak_leaves", "minecraft:birch_leaves"].map(isForeign), [true, true, false, false, false]);
    const kept = new Map(), first = createTintMemory(kept);
    assert.equal(first.tinted("other:bricks", at(0, 0)), undefined, "never read: the core's own rule for a block without a map_color");
    first.learn("other:bricks", red);
    assert.equal(first.tinted("other:bricks", at(9, 0)), undefined, "no wall in two colours: this picture has given its answer");
    kept.clear();
    const m = createTintMemory(kept);
    m.learn("other:bricks", { ...red, alpha: 1 });
    m.learn("other:bricks", undefined);
    assert.deepEqual(m.tinted("other:bricks", at(500, -300)), red);
    m.seed("other:tiles", blue, { x: 0, z: 0 });
    assert.deepEqual([m.tinted("other:tiles", at(90, 0)), m.tinted("other:planks", at(0, 0))], [blue, undefined], "each type its own");
    m.learn("other:bricks", blue);
    assert.deepEqual(m.tinted("other:bricks", at(0, 0)), red, "one answer a picture");
    const next = createTintMemory(kept);
    assert.deepEqual([next.tinted("other:bricks", at(0, 0)), next.tinted("other:tiles", at(0, 0))], [blue, blue], "the next picture knows them, the last reading of each");
    assert.equal(createTintMemory().tinted("other:bricks", at(0, 0)), undefined);
    // a block of the table never gets in: its colour is the table's
    m.learn("minecraft:stone", red);
    m.learn("minecraft:oak_leaves", red);
    m.learn("minecraft:birch_leaves", red);
    assert.deepEqual([...kept.keys()], ["other:bricks", "other:tiles"]);
});

test("the word for a finished picture: far, not loaded, nothing far in view, error", () => {
    const word = (kind, d) => packPixel({ kind, albedo: 4, L: 15, S: 15, heat: 2, face: 1, depth: depthCode(d), flags: 0 }), stone = (d) => word(KIND_BLOCK, d);
    const near = [SKY_WORD, stone(3), hazeWord(DEPTH_MAX), stone(66), word(KIND_ENTITY, 90)];
    const r = { failed: false, drawn: 0, lost: 0, reachMin: 108, maxReach: 108, words: near };
    assert.equal(farVerdict({ ...r, drawn: 1 }), "far");
    assert.equal(farVerdict({ ...r, drawn: 1, lost: 9, reachMin: 60 }), "far", "in part");
    assert.equal(farVerdict({ ...r, reachMin: 71.3 }), "missing");
    assert.equal(farVerdict({ ...r, reachMin: 71.3, words: [stone(80)] }), "missing", "a ray ended early: that is the news");
    assert.equal(farVerdict(r), "near", "all of it was there, nothing past the chunks that always tick is in the picture");
    assert.equal(farVerdict({ ...r, words: [] }), "near");
    for (const d of [69, 84, 96, 108]) assert.equal(farVerdict({ ...r, words: [...near, stone(d)] }), "far", `land ${d} blocks away that ticks`);
    assert.equal(FAR_SEEN_CODE, depthCode(69));
    assert.ok(depthCode(67) < FAR_SEEN_CODE && depthCode(FAR_REACH) >= FAR_SEEN_CODE);
    assert.equal(farVerdict({ ...r, failed: true }), "error");
    assert.equal(farVerdict({ ...r, lost: 3 }), "error", "it was met and could not be read");
});

test("land past the reach is asked for in any weather, but in no other dimension, not from under water, and not at the light setting", () => {
    const shot = { dim: "minecraft:overworld", wx: "clear", uw: 0, captureLoad: "normal" };
    for (const wx of ["clear", "rain", "thunder"]) assert.equal(asksForLand({ ...shot, wx }), true, wx);
    for (const o of [{ dim: "minecraft:nether" }, { dim: "minecraft:the_end" }, { uw: 1 }, { captureLoad: "light" }]) assert.equal(asksForLand({ ...shot, ...o }), false, JSON.stringify(o));
});
