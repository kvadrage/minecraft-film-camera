// The v0.2 capture rules of src/behavior_pack/scripts/core/capture_plan.js (docs/v0.2-PLAN.md Q): plantPass (thin
// plants see-through by texel column), mobModels (core/mobmodels.js box models turned by body yaw) and adaptive (the
// half-resolution grid, the copies counted, entities traced in full). Each rule off is v0.1 bit-exact: that is
// tests/unit/capture_exact.test.mjs.   run: node --test tests/unit/capture_rules.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
    runCapture, createCapture, stepCapture, captureDone, captureResult, plantCover, plantHash, MAX_HOPS, NOT_THIN, PLANT_NEAR,
    isFoliage, MODEL_MIN_ROWS, OWN_BLOCK_COLORS, nearestGeneral, GROUND_TINTED, GRASS_SPRITES, TINTED_LEAVES, PLAINS_GRASS_TINT,
    LEAF_FACES, waterMix,
} from "../../src/behavior_pack/scripts/core/capture_plan.js";
import { ALBEDO_V1, ALBEDO_ENTITY_START, nearestAlbedo, ALBEDO_TINT_START } from "../../src/behavior_pack/scripts/data/albedo_v1.js";
import { CAPTURE_OWN_BLOCKS, CAPTURE_RULES, CAPTURE_BIOME_TINTS, dimensionAdapter } from "../../src/behavior_pack/scripts/engine/capture_world.js";
import {
    unpackPixel, packPixel, depthCode, KIND_ENTITY, KIND_BLOCK, FLAG_FOLIAGE, FLAG_WATER, FLAG_GLASS, FACE_UP, FACE_NS, FACE_EW, FACE_DOWN,
} from "../../src/behavior_pack/scripts/core/pixel.js";
import { codeColor, rgbCode, TINT_TEXTURE, develop, isTintedFoliage, DEVELOP_V020 } from "../../src/behavior_pack/scripts/core/develop.js";
import { blockColor, blockIdsV1 } from "../../src/behavior_pack/scripts/data/block_colors_v1.js";
import { modelOf } from "../../src/behavior_pack/scripts/core/mobmodels.js";
import { rayCamera, rayDir, basisFromRotation } from "../../src/behavior_pack/scripts/core/raymath.js";
import { createFakeWorld } from "./fakeworld.mjs";

const v = (x, y, z) => ({ x, y, z });
const cover = (id) => plantCover(`minecraft:${id}`, blockColor(`minecraft:${id}`));

// ── plantPass ──────────────────────────────────────────────────────────────────

test("plantCover: short grass, fern, short dry grass, dead bush 0.3; the tall ones 0.4; other foliage plants 0.55; everything else 1", () => {
    for (const id of ["short_grass", "fern", "short_dry_grass", "deadbush"]) assert.equal(cover(id), 0.3, id);
    for (const id of ["tall_grass", "large_fern", "tall_dry_grass"]) assert.equal(cover(id), 0.4, id);
    for (const id of ["poppy", "dandelion", "oak_sapling", "wheat", "sweet_berry_bush", "sunflower"]) assert.equal(cover(id), 0.55, id);
    // not foliage, not a plant kind, or no table entry: always opaque
    for (const id of ["rail", "kelp", "seagrass", "oak_leaves", "stone", "glass", "torch"]) assert.equal(cover(id), 1, id);
    assert.equal(plantCover("custom:grass", undefined), 1);
    // foliage plants that are no thin sprites stay opaque: bushy, solid or flat ones (each a real id of that kind)
    for (const id of NOT_THIN) {
        const e = blockColor(`minecraft:${id}`);
        assert.ok(e && e.kind === "plant" && isFoliage(`minecraft:${id}`), `${id} is a foliage plant of block_colors_v1`);
        assert.equal(cover(id), 1, id);
    }
    for (const id of ["azalea", "waterlily", "chorus_flower", "pink_petals", "bamboo"]) assert.ok(NOT_THIN.includes(id), id);
    for (const id of ["vine", "reeds", "wheat", "sweet_berry_bush", "weeping_vines", "red_mushroom"]) assert.equal(cover(id), 0.55, `${id} is thin`);
});

test("plantHash: deterministic, in [0, 1), spread evenly over cells and texel columns", () => {
    assert.equal(plantHash(3, 64, -7, 5, 9), plantHash(3, 64, -7, 5, 9));
    let below = 0, n = 0;
    for (let x = -20; x < 20; x++) for (let u = 0; u < 16; u++) {
        const hsh = plantHash(x, 64, x * 3, u, 15 - u);
        assert.ok(hsh >= 0 && hsh < 1);
        if (hsh < 0.3) below++;
        n++;
    }
    assert.ok(Math.abs(below / n - 0.3) < 0.05, `${below}/${n} below 0.3`);
});

/** A meadow of short grass on grass blocks in front of a stone wall; the eye 1.62 above the meadow. */
function meadow(id = "short_grass") {
    // fuller plant boxes than the fake world's default sprite, so a ray rarely slips between them
    const box = { min: { x: 0.05, y: 0, z: 0.05 }, max: { x: 0.95, y: 0.8, z: 0.95 } };
    const w = createFakeWorld({
        tints: { "minecraft:short_grass": { red: 0.5, green: 0.75, blue: 0.3 }, "minecraft:grass_block": { red: 0.45, green: 0.7, blue: 0.3 } },
        shapes: { [`minecraft:${id}`]: { box, passable: true } },
    });
    w.fill(-30, 63, -5, 30, 63, 40, "grass_block").fill(-30, 64, 0, 30, 64, 30, id).fill(-30, 64, 31, 30, 80, 31, "stone");
    return w;
}
const MEADOW = { origin: v(0.37, 65.62, -3.43), yaw: 0, pitch: 25, w: 64, h: 48, vfov: 60 };

test("plantPass: a short-grass meadow shows about 30 % grass (its cover) instead of all grass; the rest shows the ground through it", () => {
    const off = runCapture(MEADOW, meadow());
    const on = runCapture({ ...MEADOW, plantPass: true }, meadow());
    const px = (r, key) => r.top.find(([k]) => k === key)?.[1] ?? 0;
    const all = MEADOW.w * MEADOW.h;
    assert.ok(px(off, "tile.short_grass.name") > 0.3 * all, `off: ${px(off, "tile.short_grass.name")} of ${all} px are grass`);
    const share = px(on, "tile.short_grass.name") / px(off, "tile.short_grass.name");
    assert.ok(share > 0.15 && share < 0.5, `on: ${(share * 100).toFixed(1)} % of the grass pixels stay grass`);
    assert.ok(px(on, "tile.grass_block.name") > px(off, "tile.grass_block.name") + 0.5 * px(on, "tile.short_grass.name"), JSON.stringify([on.top, off.top]));
    assert.ok(on.stats.casts > off.stats.casts, "a pass costs a re-cast");
    assert.equal(on.stats.hopLimit, 0);
    assert.equal(on.stats.sky + on.stats.haze + on.stats.blocks + on.stats.entities, all);
});

test("plantPass decides by texel column, not by pixel: a plant seen face-on is whole vertical stripes (blades), never a speckle", () => {
    // one poppy, close: its box's north face fills many pixels; every picture column through it is all poppy or all
    // the wall behind, from the box's top to its bottom
    const w = createFakeWorld();
    w.fill(-10, 63, -10, 10, 63, 10, "stone").fill(-10, 64, 3, 10, 70, 3, "stone");
    w.set(0, 64, 0, "poppy");
    const params = { origin: v(0.5, 64.3, -0.9), yaw: 0, pitch: 0, w: 96, h: 72, vfov: 40, plantPass: true };
    const r = runCapture(params, w);
    const off = runCapture({ ...params, plantPass: false }, w);
    const isPlant = (x) => unpackPixel(x).albedo === blockColor("minecraft:poppy").albedo; // the PLANT colour; the stone is STONE
    const poppyOff = (k) => isPlant(off.words[k]);
    let cols = 0, mixed = 0, open = 0, kept = 0;
    for (let i = 0; i < params.w; i++) {
        const rows = [];
        for (let j = 0; j < params.h; j++) if (poppyOff(j * params.w + i)) rows.push(j);
        if (rows.length < 8) continue;
        cols++;
        const inner = rows.slice(2, -2); // away from the box's top and bottom edges
        const states = new Set(inner.map((j) => isPlant(r.words[j * params.w + i])));
        if (states.size > 1) mixed++;
        if (states.has(false)) open++;
        if (states.has(true)) kept++;
    }
    assert.ok(cols >= 20, `${cols} columns see the poppy's face`);
    assert.equal(mixed, 0, "no picture column is part plant, part wall");
    assert.ok(open > 0 && kept > 0, `open ${open}, kept ${kept} columns`);
});

test("plantPass: a plant's top takes the columns of its side that looks at the camera — seen from above through a long lens, a picture column through it is all plant or all ground, from the far edge of its top to the foot of its side (no dotted lattice)", () => {
    for (const [yaw, label] of [[0, "heading +z: the north face's columns"], [-90, "heading +x: the west face's columns"]]) {
        const box = { min: { x: 0.1, y: 0, z: 0.1 }, max: { x: 0.9, y: 0.8, z: 0.9 } };
        const w = createFakeWorld({ shapes: { "minecraft:fern": { box, passable: true } } });
        w.fill(-10, 63, -10, 10, 63, 10, "stone").set(0, 64, 0, "fern");
        // 20 blocks back along the heading and 11.5 above the fern, looking 30° down at it through a 4° lens: its top and
        // one side, nearly without perspective (a picture column is a world column to a third of a texel)
        const back = yaw === 0 ? v(0.5, 64.4 + 11.547, -19.5) : v(-19.5, 64.4 + 11.547, 0.5);
        const params = { origin: back, yaw, pitch: 30, w: 96, h: 72, vfov: 4 };
        const off = runCapture(params, w), on = runCapture({ ...params, plantPass: true }, w);
        const fernAlbedo = blockColor("minecraft:fern").albedo;
        const isFern = (x) => unpackPixel(x).albedo === fernAlbedo && unpackPixel(x).kind === KIND_BLOCK && (x & 8) !== 0; // foliage
        let cols = 0, mixed = 0, open = 0, kept = 0, tops = 0;
        for (let i = 0; i < params.w; i++) {
            const rows = [];
            for (let j = 0; j < params.h; j++) if (isFern(off.words[j * params.w + i])) rows.push(j);
            if (rows.length < 12) continue;
            cols++;
            if (rows.some((j) => unpackPixel(off.words[j * params.w + i]).face === 0)) tops++; // FACE_UP: the top shows in this column
            const states = new Set(rows.slice(2, -2).map((j) => isFern(on.words[j * params.w + i])));
            if (states.size > 1) mixed++;
            if (states.has(false)) open++;
            if (states.has(true)) kept++;
        }
        assert.ok(cols >= 30 && tops >= 30, `${label}: ${cols} columns see the fern, ${tops} of them its top`);
        // (a column on a texel boundary may change sides once between the near and the far edge)
        assert.ok(mixed <= 0.15 * cols, `${label}: ${mixed} of ${cols} picture columns are part plant, part ground`);
        assert.ok(open > 0.3 * cols && kept > 0.1 * cols, `${label}: open ${open}, kept ${kept} columns`);
    }
});

test("plantPass: a thin plant closer than PLANT_NEAR to the eye is never drawn — beside the lens it would be bars across the picture; farther plants of another type still show their blades", () => {
    assert.equal(PLANT_NEAR, 1);
    const box = { min: { x: 0, y: 0, z: 0.1 }, max: { x: 1, y: 1, z: 0.9 } };
    const w = createFakeWorld({ shapes: { "minecraft:tall_grass": { box, passable: true }, "minecraft:fern": { box, passable: true } } });
    w.fill(-10, 63, -10, 10, 63, 12, "stone").fill(-10, 64, 12, 10, 70, 12, "stone");
    w.fill(-3, 64, 1, 3, 66, 1, "tall_grass"); // a hedge of tall grass 0.6 blocks in front of the eye
    w.fill(-3, 64, 5, 3, 66, 5, "fern"); // ferns 4.6 blocks out
    const params = { origin: v(0.5, 65.5, 0.5), yaw: 0, pitch: 0, w: 48, h: 36, vfov: 50 };
    const px = (r, key) => r.top.find(([k]) => k === key)?.[1] ?? 0;
    const off = runCapture(params, w);
    assert.equal(px(off, "tile.tall_grass.name"), 48 * 36, "off: the hedge at the lens is the whole picture");
    const on = runCapture({ ...params, plantPass: true }, w);
    assert.equal(px(on, "tile.tall_grass.name"), 0, "on: no pixel of it");
    const ferns = px(on, "tile.fern.name") / (48 * 36);
    assert.ok(ferns > 0.15 && ferns < 0.5, `the ferns behind show their blades (${(ferns * 100).toFixed(0)} % of the picture; cover 0.3)`);
    assert.ok(px(on, "tile.stone.name") > 0.4 * 48 * 36, "…and the wall between them");
    // the same hedge 1.6 blocks out is drawn again (its blades)
    const far = runCapture({ ...params, origin: v(0.5, 65.5, -0.5), plantPass: true }, w);
    assert.ok(px(far, "tile.tall_grass.name") > 0.2 * 48 * 36, JSON.stringify(far.top));
});

test("plantPass: a plant met on the last cast a pixel has (MAX_HOPS) stays opaque — never haze for a passed plant", () => {
    const w = createFakeWorld();
    // barrier, structure_void, glass, then short grass: the grass is the 4th cast
    w.set(0, 64, 2, "barrier").set(0, 64, 3, "structure_void").set(0, 64, 4, "glass").set(0, 64, 5, "short_grass").fill(-3, 60, 9, 3, 70, 9, "stone");
    const shot = (plantPass) => runCapture({ origin: v(0.5, 64.3, 0.5), basis: { f: v(0, 0, 1), r: v(-1, 0, 0), u: v(0, 1, 0) }, w: 1, h: 1, vfov: 10, plantPass }, w);
    for (const pp of [false, true]) {
        const r = shot(pp);
        assert.equal(r.stats.casts, MAX_HOPS, `plantPass ${pp}: four casts`);
        assert.equal(r.stats.hopLimit, 0);
        assert.equal(unpackPixel(r.words[0]).kind, KIND_BLOCK);
        assert.deepEqual(r.top, [["tile.short_grass.name", 1]]);
    }
});

test("plantPass: rails, kelp and leaves are never passed", () => {
    const w = createFakeWorld({ shapes: { "minecraft:kelp": "full" } });
    w.fill(-5, 63, -5, 5, 63, 20, "stone").fill(-5, 64, 2, 5, 64, 2, "rail").fill(-5, 65, 4, 5, 66, 4, "oak_leaves").fill(-5, 67, 6, 5, 68, 6, "kelp").fill(-5, 60, 12, 5, 75, 12, "stone");
    const base = { origin: v(0.5, 65.5, -1.5), yaw: 0, pitch: 10, w: 32, h: 24, vfov: 70 };
    const off = runCapture(base, w), on = runCapture({ ...base, plantPass: true }, w);
    assert.deepEqual(Array.from(on.words), Array.from(off.words));
});

// ── mobModels ──────────────────────────────────────────────────────────────────

/** A stone wall 8 blocks south of the eye, a cow side-on in front of it (yaw 90: facing −x). */
function cowScene(yaw = 90) {
    const w = createFakeWorld();
    w.fill(-10, 60, 8, 10, 75, 8, "stone").fill(-10, 63, -2, 10, 63, 8, "grass_block");
    const cow = { typeId: "minecraft:cow", center: v(0.5, 64.7, 4.5), extent: v(0.45, 0.7, 0.45), yaw };
    return { w, cow };
}
const COW_SHOT = { origin: v(0.5, 65.1, -1.5), yaw: 0, pitch: 4, w: 96, h: 72, vfov: 40 };

test("mobModels: a cow side-on is legs, body and head — rays between the legs reach the wall that its box hid; its colours come from the model", () => {
    const { w, cow } = cowScene();
    const box = runCapture({ ...COW_SHOT, entities: [cow] }, w);
    const mdl = runCapture({ ...COW_SHOT, entities: [cow], mobModels: true }, w);
    const entPx = (r) => r.words.filter((x) => unpackPixel(x).kind === KIND_ENTITY).length;
    assert.ok(entPx(mdl) > 50, `${entPx(mdl)} model pixels`);
    // under the body, between the legs: entity in the box picture, the wall or the floor in the model picture
    let gaps = 0;
    for (let k = 0; k < box.words.length; k++) {
        if (unpackPixel(box.words[k]).kind === KIND_ENTITY && unpackPixel(mdl.words[k]).kind !== KIND_ENTITY) gaps++;
    }
    assert.ok(gaps > 20, `${gaps} pixels see past the model where the box was`);
    const albedos = new Set(mdl.words.filter((x) => unpackPixel(x).kind === KIND_ENTITY).map((x) => unpackPixel(x).albedo));
    assert.ok(albedos.size >= 3, `the model's colours: ${[...albedos]}`);
    assert.deepEqual(box.mobs, [["entity.cow.name", 1]]);
    assert.deepEqual(mdl.mobs, [["entity.cow.name", 1]]);
    assert.equal(mdl.stats.casts, box.stats.casts, "the models change no block cast");
});

test("mobModels: the model turns with the body yaw — facing the camera the cow is narrow, side-on it is long", () => {
    const width = (yaw) => {
        const { w, cow } = cowScene(yaw);
        const r = runCapture({ ...COW_SHOT, entities: [cow], mobModels: true }, w);
        let lo = Infinity, hi = -Infinity;
        r.words.forEach((x, k) => { if (unpackPixel(x).kind === KIND_ENTITY) { lo = Math.min(lo, k % COW_SHOT.w); hi = Math.max(hi, k % COW_SHOT.w); } });
        return hi - lo + 1;
    };
    const side = width(90), front = width(180), back = width(0);
    assert.ok(side > front + 8, `side ${side} px, front ${front} px`);
    assert.ok(Math.abs(front - back) <= 2, `front ${front}, back ${back}`);
});

test("mobModels: OWN parts take the entity's own colour (a sheep's wool dye, a player's armour); no yaw or no model → one box as before", () => {
    const w = createFakeWorld();
    w.fill(-10, 60, 8, 10, 75, 8, "stone");
    const sheep = { typeId: "minecraft:sheep", color: 14, center: v(0.5, 64.6, 4.5), extent: v(0.45, 0.65, 0.45), yaw: 90 };
    const r = runCapture({ ...COW_SHOT, entities: [sheep], mobModels: true }, w);
    const albedos = new Set(r.words.filter((x) => unpackPixel(x).kind === KIND_ENTITY).map((x) => unpackPixel(x).albedo));
    assert.ok(albedos.has(160 + 14), `the red wool (174) among ${[...albedos]}`);
    // without a yaw, or a type without a model: exactly the v0.1 box
    for (const e of [{ ...sheep, yaw: undefined }, { typeId: "minecraft:panda", center: v(0.5, 64.6, 4.5), extent: v(0.7, 0.6, 0.7), yaw: 30 }]) {
        const off = runCapture({ ...COW_SHOT, entities: [e] }, w);
        const on = runCapture({ ...COW_SHOT, entities: [e], mobModels: true }, w);
        assert.deepEqual(Array.from(on.words), Array.from(off.words), e.typeId);
    }
});

test("mobModels: an eye inside a model's box still sees its other parts (no box pre-test then); the parts around the eye are back faces", () => {
    const w = createFakeWorld();
    w.fill(-10, 60, 8, 10, 75, 8, "stone");
    // a horse facing +z whose model's box holds the eye: above its rump, behind its neck, looking at the neck and back
    const horse = { typeId: "minecraft:horse", center: v(0.5, 64.8, 2.5), extent: v(0.7, 0.8, 0.7), yaw: 0 };
    const job = createCapture({ origin: v(0.5, 65.4, 2.0), yaw: 0, pitch: 20, w: 32, h: 24, vfov: 70, entities: [horse], mobModels: true }, w);
    assert.equal(job.boxes.length, 1);
    assert.equal(job.boxes[0].eyeInside, true);
    stepCapture(job, Infinity);
    const r = captureResult(job);
    assert.ok(r.stats.entities > 0, "the horse shows");
});

test("mobModels: a mob shorter than MODEL_MIN_ROWS picture rows stays one box — far away a model's thin parts fall between the pixel rays and the mob would vanish from the picture and from the header's mob list", () => {
    assert.equal(MODEL_MIN_ROWS, 4);
    // an empty world (every ray a clean miss): nothing but the mob, sky and haze around it
    const w = { getBlockFromRay: () => undefined, isChunkLoaded: () => true, getLightLevel: () => 15, getSkyLightLevel: () => 15 };
    const mobs = (r) => r.mobs.reduce((s, [, n]) => s + n, 0);
    // a spider 64 blocks out in an 80×60 picture (its box 0.7 rows tall: one or two pixels), a chicken 48 blocks out and a
    // skeleton 60 blocks out at 160×120 (1.5 and 3.4 rows), each at eight places and yaws
    const far = [
        [{ typeId: "minecraft:spider", center: v(0.2, 64.45, 64), extent: v(0.7, 0.45, 0.7) }, { w: 80, h: 60 }],
        [{ typeId: "minecraft:chicken", center: v(0.2, 64.35, 48), extent: v(0.2, 0.35, 0.2) }, { w: 160, h: 120 }],
        [{ typeId: "minecraft:skeleton", center: v(0.2, 64.995, 60), extent: v(0.3, 0.995, 0.3) }, { w: 160, h: 120 }],
    ];
    let shown = 0;
    for (const [e, size] of far) {
        for (let k = 0; k < 8; k++) {
            const mob = { ...e, center: v(e.center.x + k * 0.11, e.center.y, e.center.z), yaw: k * 45 };
            const p = { origin: v(0.5, 65.62, 0.5), yaw: 0, pitch: 2, vfov: 60, ...size, entities: [mob] };
            const box = runCapture(p, w), mdl = runCapture({ ...p, mobModels: true }, w);
            assert.deepEqual(Array.from(mdl.words), Array.from(box.words), `${e.typeId} #${k}: the far mob is drawn as its box`);
            assert.deepEqual(mdl.mobs, box.mobs, `${e.typeId} #${k}: the header lists it as before`);
            shown += mobs(box);
        }
    }
    assert.ok(shown >= 20, `${shown} of the 24 far mobs show (each a pixel or three)`);
    // the limit is the box's height in rows at its depth: a cow 1.3 blocks tall in a 160×120 picture at vfov 60 is 4 rows
    // tall 33.8 blocks out (rows = 2·extent.y · h / (2·tan(vfov/2) · depth))
    const cow = (z) => ({ typeId: "minecraft:cow", center: v(0.5, 65.5, z), extent: v(0.45, 0.65, 0.45), yaw: 90 });
    const jobAt = (z) => createCapture({ origin: v(0.5, 65.5, 0.5), yaw: 0, pitch: 0, w: 160, h: 120, vfov: 60, entities: [cow(z)], mobModels: true }, w);
    assert.ok(jobAt(0.5 + 33).boxes[0].model, "4.1 rows tall: the model");
    assert.equal(jobAt(0.5 + 34.5).boxes[0].model, null, "3.9 rows tall: one box");
    // …and through a long lens (vfov 32.2, the 2× zoom) the same cow 60 blocks out is 4.5 rows tall: the model again
    assert.ok(createCapture({ origin: v(0.5, 65.5, 0.5), yaw: 0, pitch: 0, w: 160, h: 120, vfov: 32.2, entities: [cow(60.5)], mobModels: true }, w).boxes[0].model);
    // a mob whose centre lies on or behind the camera plane is close: the model
    assert.ok(jobAt(0.5).boxes[0].model, "the eye at the cow's centre");
    assert.ok(jobAt(0.3).boxes[0].model, "the cow's centre 0.2 behind the eye");
});

// ── adaptive ───────────────────────────────────────────────────────────────────

/** A 160×120 scene: a floor, a wall of stone and andesite (one map colour), a tree, two mobs and a player. */
function scene() {
    const w = createFakeWorld({ lightFn: (c) => ({ L: 15, S: 15 }) });
    w.fill(-40, 63, -10, 40, 63, 60, "grass_block").fill(-40, 64, 40, -1, 90, 40, "stone").fill(0, 64, 40, 40, 90, 40, "andesite");
    w.fill(6, 64, 20, 6, 68, 20, "oak_log").fill(4, 69, 18, 8, 71, 22, "oak_leaves");
    w.set(-3, 64, 12, "poppy").set(-2, 64, 12, "torch");
    const entities = [
        { typeId: "minecraft:cow", center: v(-4.5, 64.7, 16.5), extent: v(0.45, 0.7, 0.45), yaw: 60 },
        { typeId: "minecraft:pig", center: v(2.5, 64.45, 9.5), extent: v(0.45, 0.45, 0.45), yaw: -30 },
        { typeId: "minecraft:player", name: "Ann", center: v(11.5, 64.9, 25.5), extent: v(0.3, 0.9, 0.3), yaw: 200 },
    ];
    return { w, params: { origin: v(0.37, 65.62, -4.43), yaw: 0, pitch: 6, w: 160, h: 120, vfov: 60, entities } };
}

test("adaptive: about half the casts at 160×120, under 1 % of the pixels differ, every entity pixel is traced (identical), every copy is counted", () => {
    const { w, params } = scene();
    const full = runCapture(params, w);
    const ad = runCapture({ ...params, adaptive: true }, w);
    const n = params.w * params.h;
    assert.ok(ad.stats.casts < 0.7 * full.stats.casts, `casts ${ad.stats.casts} vs ${full.stats.casts}`);
    let diff = 0;
    for (let k = 0; k < n; k++) {
        if (ad.words[k] !== full.words[k]) diff++;
        if (unpackPixel(full.words[k]).kind === KIND_ENTITY) assert.equal(ad.words[k], full.words[k], `entity pixel ${k}`);
    }
    assert.ok(diff <= 0.01 * n, `${diff} of ${n} pixels differ`);
    assert.equal(ad.stats.pixels, n);
    assert.equal(ad.stats.sky + ad.stats.haze + ad.stats.blocks + ad.stats.entities, n, "copies counted as sky / haze / blocks");
    assert.ok(ad.stats.copied > 0.3 * n, `${ad.stats.copied} copied`);
    assert.equal(ad.stats.entities, full.stats.entities);
    assert.deepEqual([ad.mobs, ad.who], [full.mobs, full.who]);
    // the top list counts the copies: its pixels add up like the full trace's, per type within the differing pixels
    const sum = (r) => r.top.reduce((s, [, c]) => s + c, 0);
    assert.ok(Math.abs(sum(ad) - sum(full)) <= diff, `top sums ${sum(ad)} vs ${sum(full)}`);
    for (const [k, c] of full.top) {
        const got = ad.top.find(([kk]) => kk === k)?.[1] ?? 0;
        assert.ok(Math.abs(got - c) <= diff, `${k}: ${got} vs ${c}`);
    }
    assert.equal(full.stats.copied, undefined, "no 'copied' without the rule");
});

test("adaptive: a copy needs grid neighbours counted for the same block type — stone and andesite share every word, yet each keeps its own count", () => {
    const { w, params } = scene();
    const full = runCapture({ ...params, entities: [] }, w);
    const ad = runCapture({ ...params, entities: [], adaptive: true }, w);
    const px = (r, key) => r.top.find(([k]) => k === key)?.[1] ?? 0;
    let diff = 0;
    for (let k = 0; k < ad.words.length; k++) if (ad.words[k] !== full.words[k]) diff++;
    // the boundary between the stone and the andesite is straight: no pixel there may go to the wrong type
    assert.ok(Math.abs(px(ad, "tile.stone.name") - px(full, "tile.stone.name")) <= diff, `${px(ad, "tile.stone.name")} vs ${px(full, "tile.stone.name")}`);
    assert.ok(Math.abs(px(ad, "tile.andesite.name") - px(full, "tile.andesite.name")) <= diff);
    assert.ok(px(full, "tile.stone.name") > 1000 && px(full, "tile.andesite.name") > 1000, JSON.stringify(full.top));
});

test("adaptive: slicing changes nothing; the grid comes first, the copies cast nothing", () => {
    const { w, params } = scene();
    const p = { ...params, w: 80, h: 60, adaptive: true };
    const one = runCapture(p, w);
    for (const budget of [1, 7, 333]) {
        const job = createCapture(p, w);
        while (!captureDone(job)) stepCapture(job, budget);
        const r = captureResult(job);
        assert.deepEqual(Array.from(r.words), Array.from(one.words), `budget ${budget}`);
        assert.equal(JSON.stringify([r.top, r.mobs, r.who, r.stats]), JSON.stringify([one.top, one.mobs, one.who, one.stats]));
    }
    const job = createCapture(p, w);
    assert.equal(job.order[0], 0);
    assert.equal(job.order[1], 2, "the grid: every other column…");
    assert.equal(job.order[40], 2 * 80, "…of every other row");
    const before = w.calls.casts.length;
    stepCapture(job, 40 * 30); // the whole grid
    const gridCasts = w.calls.casts.length - before;
    assert.ok(gridCasts >= 1200, "every grid pixel is traced");
});

test("adaptive: a pixel with fewer than two grid neighbours (the last column and the last row of an even picture) is traced, every other pixel of a flat wall is copied", () => {
    const w = createFakeWorld();
    w.fill(-30, 40, 10, 30, 100, 10, "stone");
    const params = { origin: v(0.5, 70.5, 0.5), yaw: 0, pitch: 0, w: 8, h: 6, vfov: 10 }; // narrow: one depth code
    const full = runCapture(params, w);
    const ad = runCapture({ ...params, adaptive: true }, w);
    assert.equal(new Set(full.words).size, 1, "one word everywhere");
    assert.deepEqual(Array.from(ad.words), Array.from(full.words));
    // 12 grid pixels; of the 36 others, (7, 0|2|4) and (0|2|4|6, 5) have one grid neighbour and (7, 5) one diagonal: traced
    assert.equal(ad.stats.copied, 28);
    assert.equal(ad.stats.casts, 48 - 28);
    assert.deepEqual(ad.top, full.top);
});

test("adaptive: copies of sky count as sky, copies of haze as haze", () => {
    const w = createFakeWorld();
    const params = { origin: v(0.5, 70.5, 0.5), yaw: 0, pitch: 0, w: 40, h: 30, vfov: 60 };
    const full = runCapture(params, w);
    const ad = runCapture({ ...params, adaptive: true }, w);
    assert.ok(full.stats.sky > 400 && full.stats.haze > 400, JSON.stringify(full.stats));
    assert.deepEqual(Array.from(ad.words), Array.from(full.words));
    assert.deepEqual([ad.stats.sky, ad.stats.haze, ad.stats.blocks], [full.stats.sky, full.stats.haze, 0]);
    assert.ok(ad.stats.copied > 600, `${ad.stats.copied} copied`);
});

test("adaptive: an entity smaller than a pixel, between four grid pixels that all see the wall, is still there (its screen rectangle is traced)", () => {
    const w = createFakeWorld();
    w.fill(-40, 40, 40, 40, 100, 40, "stone");
    const base = { origin: v(0.5, 70.5, 0.5), yaw: 0, pitch: 0, w: 80, h: 60, vfov: 60 };
    // a bat 20 blocks out on the ray through pixel (41, 31): odd column, odd row
    const d = rayDir(rayCamera(basisFromRotation(0, 0), 80, 60, 60), 41, 31);
    const bat = { typeId: "minecraft:bat", center: v(0.5 + 20 * d.x, 70.5 + 20 * d.y, 0.5 + 20 * d.z), extent: v(0.08, 0.08, 0.08) };
    const k = 31 * 80 + 41;
    const full = runCapture({ ...base, entities: [bat] }, w);
    assert.equal(unpackPixel(full.words[k]).kind, KIND_ENTITY);
    assert.equal(full.stats.entities, 1, "one pixel");
    const ad = runCapture({ ...base, entities: [bat], adaptive: true }, w);
    assert.equal(ad.words[k], full.words[k]);
    assert.equal(ad.stats.entities, 1);
    assert.deepEqual(ad.mobs, [["entity.bat.name", 1]]);
    assert.ok(ad.stats.copied > 2000, "the wall around it is copied");
});

test("mobModels: a one-box entity in front of a model keeps its own colour (a model part's albedo never leaks to the next box)", () => {
    const { w, cow } = cowScene();
    const crate = { typeId: "minecraft:chest_minecart", center: v(0.5, 64.6, 2.5), extent: v(0.25, 0.25, 0.25) };
    assert.equal(modelOf(crate.typeId), undefined, "no model: one box");
    const only = runCapture({ ...COW_SHOT, entities: [crate] }, w);
    const both = runCapture({ ...COW_SHOT, entities: [cow, crate], mobModels: true }, w); // the model first, then the box
    let px = 0;
    for (let k = 0; k < only.words.length; k++) {
        if (unpackPixel(only.words[k]).kind !== KIND_ENTITY) continue;
        px++;
        assert.equal(both.words[k], only.words[k], `pixel ${k}: the crate is nearer than the cow`);
    }
    assert.ok(px > 30, `${px} crate pixels`);
    assert.ok(both.stats.entities > only.stats.entities, "the cow shows around it");
});

test("adaptive: ties in the header lists still go by the FIRST pixel row-major, though the grid is traced before the pixels between", () => {
    // blocks: an 8×4 wall painted pixel by pixel — stone (A) and dirt (B) 12 px each, sand (C) 8. Stone's first pixel
    // (1, 0) is no grid pixel and is traced after dirt's (2, 0); its first GRID pixel is (0, 2)
    const W = 8, H = 4, vfov = 4;
    const paint = ["CABBBBBB", "CCBBBBBB", "AAAAAACC", "AAAAACCC"];
    const ids = { A: "minecraft:stone", B: "minecraft:dirt", C: "minecraft:sand" };
    const cam = rayCamera(basisFromRotation(0, 0), W, H, vfov);
    const wall = {
        getBlockFromRay(from, d) {
            // the pixel of this ray (rayDir inverted at yaw 0, pitch 0: forward +z, right −x), its hit on the plane z = 40
            const i = Math.round(((-d.x / d.z / cam.th + 1) / 2) * W - 0.5), j = Math.round(((1 - d.y / d.z / cam.tv) / 2) * H - 0.5);
            const t = (40 - from.z) / d.z;
            return { block: { typeId: ids[paint[j][i]], location: v(Math.floor(from.x + d.x * t), Math.floor(from.y + d.y * t), 40) }, face: "North", faceLocation: v(0, 0, 0) };
        },
        isChunkLoaded: () => true, getLightLevel: () => 15, getSkyLightLevel: () => 15,
    };
    const params = { origin: v(0.5, 70.5, 0.5), yaw: 0, pitch: 0, w: W, h: H, vfov };
    const full = runCapture(params, wall), ad = runCapture({ ...params, adaptive: true }, wall);
    assert.deepEqual(full.top, [["minecraft:stone", 12], ["minecraft:dirt", 12], ["minecraft:sand", 8]], "row-major: stone's pixel 1 comes before dirt's pixel 2");
    assert.deepEqual(Array.from(ad.words), Array.from(full.words));
    assert.ok(ad.stats.copied >= 5, `${ad.stats.copied} copied`);
    assert.deepEqual(ad.top, full.top, "adaptive: the same order");
    // mobs: a cow whose top row is odd (its first pixel (10, 5) is traced after the grid) and a pig one row lower and to
    // the left (its first pixel (2, 6) IS a grid pixel, traced before the cow's first grid pixel (10, 6))
    const empty = { getBlockFromRay: () => undefined, isChunkLoaded: () => true, getLightLevel: () => 15, getSkyLightLevel: () => 15 };
    const cow = { typeId: "minecraft:cow", center: v(2.175, 2.125, 10.1), extent: v(0.725, 1.125, 0.1) };
    const pig = { typeId: "minecraft:pig", center: v(6.0, 1.7, 10.1), extent: v(0.7, 1.2, 0.1) };
    const shot = { origin: v(0, 0, 0), yaw: 0, pitch: 0, w: 32, h: 24, vfov: 60, entities: [pig, cow] };
    const fullM = runCapture(shot, empty), adM = runCapture({ ...shot, adaptive: true }, empty);
    const firstOf = (r, albedoKind) => r.words.findIndex((x, k) => unpackPixel(x).kind === KIND_ENTITY && albedoKind(k));
    assert.equal(firstOf(fullM, (k) => k % 32 >= 8), 5 * 32 + 10, "the cow's first pixel");
    assert.equal(firstOf(fullM, (k) => k % 32 < 8), 6 * 32 + 2, "the pig's first pixel");
    assert.deepEqual(fullM.mobs, [["entity.cow.name", 1], ["entity.pig.name", 1]]);
    assert.deepEqual(Array.from(adM.words), Array.from(fullM.words));
    assert.deepEqual(adM.mobs, fullM.mobs, "adaptive: the cow still comes first");
});

// ── ownBlocks: the add-on's own blocks beside the frozen table ──────────────────────────────────────────────────

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BLOCK_TEXTURES = join(ROOT, "src/resource_pack/textures/blocks/filmcam");

/**
 * The pixels of one of the pack's 16×16 block textures (tools/make-assets.py writes 8-bit RGBA, filter 0 on every row).
 * @param {string} name @returns {(x: number, y: number) => number[]} RGBA at (x, y)
 */
function texture(name) {
    const buf = readFileSync(join(BLOCK_TEXTURES, `${name}.png`));
    let pos = 8, w = 0, h = 0;
    const idat = [];
    for (;;) {
        const len = buf.readUInt32BE(pos), type = buf.toString("latin1", pos + 4, pos + 8);
        if (type === "IHDR") {
            w = buf.readUInt32BE(pos + 8);
            h = buf.readUInt32BE(pos + 12);
            assert.deepEqual([buf[pos + 16], buf[pos + 17]], [8, 6], `${name}: 8-bit RGBA`);
        } else if (type === "IDAT") idat.push(buf.subarray(pos + 8, pos + 8 + len));
        else if (type === "IEND") break;
        pos += 12 + len;
    }
    assert.deepEqual([w, h], [16, 16], name);
    const raw = inflateSync(Buffer.concat(idat));
    assert.equal(raw.length, h * (w * 4 + 1), name);
    for (let y = 0; y < h; y++) assert.equal(raw[y * (w * 4 + 1)], 0, `${name}: filter 0 on row ${y}`);
    return (x, y) => [...raw.subarray(y * (w * 4 + 1) + 1 + x * 4, y * (w * 4 + 1) + 5 + x * 4)];
}
/** The mean RGB of the pixels (x, y) of a texture that `pick` keeps. @param {string} name @param {(x: number, y: number) => boolean} [pick] */
function meanOf(name, pick = () => true) {
    const at = texture(name);
    let n = 0;
    const sum = [0, 0, 0];
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
        if (!pick(x, y)) continue;
        const px = at(x, y);
        assert.equal(px[3], 255, `${name}: block textures are opaque`);
        for (let c = 0; c < 3; c++) sum[c] += px[c];
        n++;
    }
    return sum.map((v) => v / n);
}

test("ownBlocks: every block the pack defines has its colours in OWN_BLOCK_COLORS (kind solid), none of them in the frozen vanilla table; the engine switches the rule on", () => {
    const dir = join(ROOT, "src/behavior_pack/blocks");
    const ids = readdirSync(dir).filter((n) => n.endsWith(".json")).map((n) => JSON.parse(readFileSync(join(dir, n), "utf8"))["minecraft:block"].description.identifier).sort();
    assert.deepEqual(ids, ["filmcam:darkroom_table", "filmcam:photo_frame"], "the pack's blocks");
    assert.deepEqual(Object.keys(OWN_BLOCK_COLORS).sort(), ids, "a new block of the pack needs its colour here (else it is mid-grey in photos)");
    for (const id of ids) {
        const e = OWN_BLOCK_COLORS[id];
        assert.equal(blockColor(id), undefined, `${id}: not a vanilla id — the frozen table is untouched`);
        assert.deepEqual([e.kind, e.hot, e.biome, e.tint], ["solid", false, undefined, undefined], id);
        for (const a of [e.albedo, e.top ?? e.albedo, ...(e.byState ?? [])]) assert.ok(Number.isInteger(a) && a >= 1 && a < ALBEDO_ENTITY_START && a !== 62 && a !== 63, `${id}: ${a} is a block colour of ALBEDO_V1 (a map colour or a ramp), never an entity colour`);
        assert.equal(isFoliage(id), false, id);
        assert.equal(plantCover(id, e), 1, `${id}: opaque`);
    }
    assert.equal(CAPTURE_OWN_BLOCKS, true, "engine/capture_world.js passes ownBlocks with every shutter");
    assert.ok(!("ownBlocks" in CAPTURE_RULES), "no owner question hangs on it: it is no CAPTURE_RULES entry");
});

test("ownBlocks: each colour is the ALBEDO_V1 entry nearest to the mean colour of the block's own texture, recomputed here from the resource pack's PNGs (tools/assets/icons.py draws them)", () => {
    const table = OWN_BLOCK_COLORS["filmcam:darkroom_table"], frame = OWN_BLOCK_COLORS["filmcam:photo_frame"];
    const dist = (/** @type {readonly number[]} */ a, /** @type {readonly number[]} */ b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    // the Darkroom Table: "*" = the side, "up" = the top, "down" = the bottom (the block's material_instances)
    const side = meanOf("darkroom_table_side"), top = meanOf("darkroom_table_top"), bottom = meanOf("darkroom_table_bottom");
    assert.equal(table.albedo, nearestGeneral(side), `the sides: mean ${side.map(Math.round)}`);
    assert.equal(table.top, nearestGeneral(top), `the top: mean ${top.map(Math.round)}`);
    assert.equal(table.albedo, nearestGeneral(bottom), `the bottom shares the sides' entry: mean ${bottom.map(Math.round)}`);
    // the Photo Frame: one front texture per filmcam:pic state, in the state's order (the block's permutations); the model
    // shows pixels 1..14 of it — the walnut ring and the 10 × 10 inside
    const shown = (/** @type {number} */ x, /** @type {number} */ y) => x >= 1 && x <= 14 && y >= 1 && y <= 14;
    const LOOKS = ["empty", "bw", "color", "night", "ir"];
    const blockJson = readFileSync(join(ROOT, "src/behavior_pack/blocks/photo_frame.json"), "utf8");
    LOOKS.forEach((look, pic) => assert.ok(new RegExp(`'filmcam:pic'\\) == ${pic}"[^]*?"texture": "filmcam_pf_${look}"`).test(blockJson), `pic ${pic} shows photo_frame_${look}.png`));
    const fronts = LOOKS.map((k) => meanOf(`photo_frame_${k}`, shown));
    assert.equal(frame.state, "filmcam:pic");
    assert.deepEqual(frame.byState, fronts.map((m) => nearestGeneral(m)), `the five fronts: means ${fronts.map((m) => `(${m.map(Math.round)})`).join(" ")}`);
    const all = [0, 1, 2].map((c) => fronts.reduce((s, m) => s + m[c], 0) / fronts.length);
    assert.equal(frame.albedo, nearestGeneral(all), `a frame whose state can't be read: the mean of the five (${all.map(Math.round)})`);
    assert.equal(frame.top, undefined, "a wall plate: no top of its own");
    assert.ok(new Set(frame.byState).size >= 4, "the looks are told apart in a photo (B/W, colour, night and IR by their tone, empty by its dark felt)");
    // how near "nearest" is: within 25 of 441 (the frozen palette has no closer block colour)
    const pairs = /** @type {[string, number, number[]][]} */ ([["table side", table.albedo, side], ["table top", /** @type {number} */ (table.top), top],
        ...LOOKS.map((k, i) => /** @type {[string, number, number[]]} */ ([`frame ${k}`, /** @type {number[]} */ (frame.byState)[i], fronts[i]]))]);
    for (const [what, a, m] of pairs) assert.ok(dist(ALBEDO_V1[a], m) < 25, `${what}: ${ALBEDO_V1[a]} vs ${m.map(Math.round)}`);
    assert.deepEqual([table.albedo, table.top, frame.albedo, [...(frame.byState ?? [])]], [26, 65, 64, [21, 64, 80, 84, 46]]);
});

// ── biomeTints: the biome-tinted plants and leaves as the game shows them (2026-12-17) ────────────────────────────────
// The map_color readings of BDS 1.26.66.1 (E2E 'capture: map_color probe', plains): the grass tint on grass, short grass
// and ferns; none on tall grass, large ferns, bushes, sugar cane; the leaves' map colour × the foliage tint.
const GRASS_TINT = { red: 0.573, green: 0.737, blue: 0.345 };
const SWAMP_TINT = { red: 0.416, green: 0.439, blue: 0.224 };
const OAK_TINT = { red: 0.25, green: 0.361, blue: 0.098 };
const BIRCH_TINT = { red: 0.272, green: 0.354, blue: 0.18 };
const SPRUCE_TINT = { red: 0.206, green: 0.325, blue: 0.206 };
const rgb255 = (/** @type {{ red: number, green: number, blue: number }} */ c, k = 1) => [c.red * 255 * k, c.green * 255 * k, c.blue * 255 * k].map((x) => Math.min(255, x));
const tintEntryOf = (/** @type {number[]} */ c) => nearestAlbedo(c[0], c[1], c[2], ALBEDO_TINT_START, ALBEDO_TINT_START + 63);
const TINT_EYE = v(8.37, 64.41, 8.43);
/**
 * The retail game's oak leaves (Android 26.70 against BDS 1.26.70.3, plains, tod 1300, full light; screen medians at cells
 * mapped from the same pose's picture): [the face struck, samples]. Tops and west faces seen from the air (CAP 091), north
 * faces at the A5 pose (sk-020, two crowns) and from the air. On the 16 levels every sample is (35, 49, 12) or
 * (49, 65, 23): green one level over red. The first calibration picked the ramp entry nearest them on average (× 1.4 the
 * tintedColor, RMS 8.7 on the levels), whose east/west faces came out grey-olive (35, 35, 12); the owner's decision
 * (2026-12-17): the trees read GREEN on every face — the leaf choice is the nearest to these samples among those that do.
 */
const RETAIL_LEAVES = Object.freeze([
    [FACE_UP, [[38, 54, 15], [48, 68, 19]]],
    [FACE_NS, [[40, 56, 16], [33, 47, 13], [45, 65, 18]]],
    [FACE_EW, [[32, 47, 13], [40, 55, 16], [36, 51, 14]]],
]);
/** Every leaf id the biomeTints rule tints (and its plains map_color reading, the probe's): the table's foliage-tinted leaves and TINTED_LEAVES. */
const TINTED_LEAF_TINTS = Object.freeze({
    "minecraft:oak_leaves": OAK_TINT, "minecraft:jungle_leaves": OAK_TINT, "minecraft:acacia_leaves": OAK_TINT,
    "minecraft:dark_oak_leaves": OAK_TINT, "minecraft:mangrove_leaves": OAK_TINT, "minecraft:birch_leaves": BIRCH_TINT,
    "minecraft:spruce_leaves": SPRUCE_TINT,
});
/** The light of the owner's three conditions (sky-lit: L = S) and a header for each: full daylight (F61), settled rain by
 * day (F61: 12), dusk — the sky's dusk key, tod 13000, where the game's sky darkening gives 9 (it fades 15 → 4 over tod
 * 12000–14000). */
const LEAF_LIGHTS = Object.freeze([
    ["day", 15, { tod: 1300, wx: "clear" }], ["rain", 12, { tod: 1300, wx: "rain" }], ["dusk", 9, { tod: 13000, wx: "clear" }],
]);
/** The level indices of a TC code (0–15 per channel). @param {number} code */
const levelsOf = (code) => [code >> 8, (code >> 4) & 15, code & 15];
/**
 * "Green" on the 16 levels: the green channel at least ONE level above the red and above the blue. One level is the
 * smallest step a picture can show (at the leaves' levels 2–7 a factor of 1.25–1.9) and exactly where every retail leaf
 * sample lands (green one level over red, three over blue): a wider margin would ask for leaves greener than the game's,
 * a red level equal to the green one is the grey-olive the owner refused ((35, 35, 12)). @param {number[]} lv
 */
const isGreenLevels = (lv) => lv[1] >= lv[0] + 1 && lv[1] >= lv[2] + 1;
/** The colour code a word develops to (colour process) under a condition's header (`opts`: develop's options). */
const developOne = (/** @type {number} */ word, /** @type {any} */ h, /** @type {any} */ opts = undefined) => develop([word], { w: 1, h: 1, dim: "minecraft:overworld", yaw: 0, pitch: 0, vfov: 60, ...h }, "color", opts)[0];
const lin = (/** @type {number} */ c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
/** OKLab of an sRGB colour (0..255). @param {ArrayLike<number>} c @returns {number[]} */
function oklab(c) {
    const r = lin(c[0]), g = lin(c[1]), b = lin(c[2]);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b),
        s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
/**
 * The error of developed leaf colours on the levels against RETAIL_LEAVES: RMS per channel and the mean OKLab ΔE ×100.
 * @param {(face: number) => number[]} colourOf the developed colour (0..255) of the face struck
 */
function leafError(colourOf) {
    let se = 0, n = 0, de = 0, m = 0;
    for (const [face, samples] of RETAIL_LEAVES) {
        const c = colourOf(/** @type {number} */ (face)), a = oklab(c);
        for (const s of /** @type {number[][]} */ (samples)) {
            for (let k = 0; k < 3; k++) { se += (c[k] - s[k]) ** 2; n++; }
            const b = oklab(s);
            de += Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 100;
            m++;
        }
    }
    return { rms: Math.sqrt(se / n), dE: de / m };
}
/** The face centres of a block at `b` and their outward normals. */
const FACE_AIMS = Object.freeze([
    ["Up", FACE_UP, [0.5, 1, 0.5], [0, 1, 0]], ["Down", FACE_DOWN, [0.5, 0, 0.5], [0, -1, 0]],
    ["North", FACE_NS, [0.5, 0.5, 0], [0, 0, -1]], ["South", FACE_NS, [0.5, 0.5, 1], [0, 0, 1]],
    ["West", FACE_EW, [0, 0.5, 0.5], [-1, 0, 0]], ["East", FACE_EW, [1, 0.5, 0.5], [1, 0, 0]],
]);
/**
 * A 4×3 capture of one face of a floating block at (8, 68, 12) (every pixel on that face; nothing else in the world), the
 * eye 3 blocks out along the face's normal, a little off its axis; the light `L` everywhere (sky-lit).
 * @param {string} id @param {any} tints @param {string} faceName @param {boolean} on @param {number} [L]
 */
function shootFace(id, tints, faceName, on, L = 15) {
    const world = /** @type {any} */ (createFakeWorld({ tints, lightFn: () => ({ L, S: L }) }));
    world.set(8, 68, 12, id);
    const [, , c, nrm] = /** @type {any} */ (FACE_AIMS.find((f) => f[0] === faceName));
    const target = v(8 + c[0], 68 + c[1], 12 + c[2]);
    const eye = v(target.x + nrm[0] * 3 + 0.13, target.y + nrm[1] * 3 + 0.11, target.z + nrm[2] * 3 + 0.07);
    const d = { x: target.x - eye.x, y: target.y - eye.y, z: target.z - eye.z };
    const yaw = (Math.atan2(-d.x, d.z) * 180) / Math.PI, pitch = (-Math.atan2(d.y, Math.hypot(d.x, d.z)) * 180) / Math.PI;
    const res = runCapture({ origin: eye, yaw, pitch, w: 4, h: 3, vfov: 3, biomeTints: on }, world);
    return { words: [...res.words], px: [...res.words].map(unpackPixel) };
}

/**
 * A grass floor (y 63) with the engine's tints, a plant or leaves at (8, 64, 12) (a double plant's upper half above it), the
 * eye 3.6 blocks north looking south; tintAt answers like dimensionAdapter's (the block and its map_color), every call kept.
 * @param {string} id @param {{ ground?: string, groundTint?: any, upper?: boolean, tints?: Record<string, any>, tintAt?: any }} [o]
 */
function plantWorld(id, o = {}) {
    const tints = { "minecraft:grass_block": o.groundTint ?? GRASS_TINT, "minecraft:short_grass": GRASS_TINT, "minecraft:fern": GRASS_TINT,
        "minecraft:oak_leaves": OAK_TINT, "minecraft:birch_leaves": BIRCH_TINT, "minecraft:spruce_leaves": SPRUCE_TINT, ...(o.tints ?? {}) };
    const world = /** @type {any} */ (createFakeWorld({ tints }));
    world.fill(-8, 63, -8, 24, 63, 30, o.ground ?? "grass_block");
    world.set(8, 64, 12, id);
    if (o.upper) world.set(8, 65, 12, id);
    world.tintCalls = [];
    world.tintAt = o.tintAt ?? ((/** @type {any} */ loc) => {
        world.tintCalls.push({ ...loc });
        const t = world.get(loc.x, loc.y, loc.z);
        return t ? { typeId: t, tinted: tints[t] } : undefined;
    });
    return world;
}
/** A 4×3 capture of the plant's cell (every pixel on it), the rule on or off. */
function shootPlant(world, on, target = v(8.5, 64.5, 12.5)) {
    const d = { x: target.x - TINT_EYE.x, y: target.y - TINT_EYE.y, z: target.z - TINT_EYE.z };
    const yaw = (Math.atan2(-d.x, d.z) * 180) / Math.PI, pitch = (-Math.atan2(d.y, Math.hypot(d.x, d.z)) * 180) / Math.PI;
    const res = runCapture({ origin: TINT_EYE, yaw, pitch, w: 4, h: 3, vfov: 3, biomeTints: on }, world);
    return { res, px: [...res.words].map(unpackPixel) };
}

test("biomeTints: the rule is on in every shutter (engine/capture_world.js), no owner question (no CAPTURE_RULES entry); its lists are real ids of the frozen table", () => {
    assert.equal(CAPTURE_BIOME_TINTS, true);
    assert.ok(!("biomeTints" in CAPTURE_RULES));
    for (const id of [...GROUND_TINTED, ...GRASS_SPRITES, ...TINTED_LEAVES]) assert.ok(blockColor(`minecraft:${id}`), id);
    for (const id of GROUND_TINTED) {
        const e = blockColor(`minecraft:${id}`);
        assert.ok(e && e.biome === undefined && isFoliage(`minecraft:${id}`), `${id}: foliage with no biome tint in the table — the rule gives it one`);
        assert.ok(GRASS_SPRITES.includes(id), `${id}: a crossed sprite`);
    }
    for (const id of TINTED_LEAVES) assert.equal(blockColor(`minecraft:${id}`)?.biome, undefined, `${id}: the table holds it for untinted`);
    assert.deepEqual([...PLAINS_GRASS_TINT], rgb255(GRASS_TINT).map(Math.round), "the plains reading of the probe");
    assert.deepEqual([...LEAF_FACES], [FACE_UP, FACE_NS, FACE_NS, FACE_DOWN], "a tinted leaf's east/west faces shaded like north/south");
    assert.ok(Object.isFrozen(LEAF_FACES));
    // every leaf id the rule tints: the table's foliage-tinted leaves and TINTED_LEAVES — the kinds the leaf tests cover
    const tinted = blockIdsV1().filter((id) => id.endsWith("_leaves") && (blockColor(id)?.biome === "foliage" || TINTED_LEAVES.includes(id.slice(10))));
    assert.deepEqual(tinted.sort(), Object.keys(TINTED_LEAF_TINTS).sort());
});

test("biomeTints: tall grass, large ferns, bushes and sugar cane take the grass tint of the ground they stand on (read once per plant cell through tintAt), drawn lit like the ground (face Up); off they are the PLANT map colour of v0.1 and tintAt is never asked", () => {
    for (const id of GROUND_TINTED) {
        // a swamp-tinted ground tells the ground's tint from the plains default
        const w = plantWorld(id, { groundTint: SWAMP_TINT });
        const off = shootPlant(w, false);
        assert.ok(off.px.every((p) => p.kind === KIND_BLOCK && p.albedo === 7 && p.face === FACE_NS), `${id} off: PLANT (0, 124, 0), its north face`);
        assert.equal(w.tintCalls.length, 0, `${id} off: no tintAt`);
        const on = shootPlant(w, true);
        const want = tintEntryOf(rgb255(SWAMP_TINT));
        assert.ok(on.px.every((p) => p.kind === KIND_BLOCK && p.albedo === want && p.face === FACE_UP && (p.flags & FLAG_FOLIAGE)), `${id} on: ${JSON.stringify(on.px[0])} — the swamp grass's entry ${want}, face Up, foliage`);
        assert.deepEqual(w.tintCalls, [{ x: 8, y: 63, z: 12 }], `${id}: the ground read once for the cell's 12 pixels`);
        assert.equal(on.res.stats.casts, off.res.stats.casts, "the same rays");
    }
    // the upper half of a double plant: down through its lower half to the ground
    const tall = plantWorld("tall_grass", { groundTint: SWAMP_TINT, upper: true });
    const upper = shootPlant(tall, true, v(8.5, 65.5, 12.5));
    assert.ok(upper.px.every((p) => p.albedo === tintEntryOf(rgb255(SWAMP_TINT))), "the upper half takes the ground's tint too");
    assert.deepEqual(tall.tintCalls, [{ x: 8, y: 64, z: 12 }, { x: 8, y: 63, z: 12 }]);
});

test("biomeTints: a ground with no grass tint (sand, dirt), a read that throws or an adapter without tintAt give the plains grass; the plant's own map_color is never used (BDS 1.26.70.3 reports the untinted PLANT colour for them)", () => {
    const plains = tintEntryOf([...PLAINS_GRASS_TINT]);
    for (const ground of ["sand", "dirt"]) {
        const w = plantWorld("reeds", { ground });
        assert.ok(shootPlant(w, true).px.every((p) => p.albedo === plains), ground);
    }
    const throwing = plantWorld("bush", { groundTint: SWAMP_TINT, tintAt: () => { throw new Error("LocationInUnloadedChunkError"); } });
    assert.ok(shootPlant(throwing, true).px.every((p) => p.albedo === plains && p.face === FACE_UP), "a throw: the default");
    const none = plantWorld("large_fern", { groundTint: SWAMP_TINT });
    delete none.tintAt;
    assert.ok(shootPlant(none, true).px.every((p) => p.albedo === plains), "no tintAt: the default");
    // BDS 1.26.70.3 gives EVERY probed block a map_color (its map colour, tint method None): a sand or dirt ground then
    // reports one too — only a grass-tinted block of the table (grass, short grass, fern) lends its tint
    const SAND_MAP = { red: 0.969, green: 0.914, blue: 0.639 }, DIRT_MAP = { red: 0.592, green: 0.427, blue: 0.302 };
    for (const [ground, tint] of [["sand", SAND_MAP], ["dirt", DIRT_MAP]]) {
        const w = plantWorld("reeds", { ground, tints: { [`minecraft:${ground}`]: tint } });
        assert.ok(shootPlant(w, true).px.every((p) => p.albedo === plains), `${ground} with a map_color of its own: still the plains grass`);
    }
    // the first block under the plant that is not the plant decides: a grass block below a dirt one lends nothing
    const layered = plantWorld("bush", { groundTint: SWAMP_TINT });
    layered.fill(-8, 62, -8, 24, 62, 30, "grass_block");
    layered.set(8, 63, 12, "dirt");
    assert.ok(shootPlant(layered, true).px.every((p) => p.albedo === plains), "a bush on dirt over grass: the plains default");
    assert.deepEqual(layered.tintCalls, [{ x: 8, y: 63, z: 12 }], "one read: the dirt ends the walk");
    // BDS 1.26.70.3: tall grass, large ferns, bushes and sugar cane report map_color (0, 0.486, 0), tint method None
    const PLANT_MAP = { red: 0, green: 0.486, blue: 0 };
    for (const id of GROUND_TINTED) {
        const own = plantWorld(id, { groundTint: SWAMP_TINT, tints: { [`minecraft:${id}`]: PLANT_MAP } });
        assert.ok(shootPlant(own, true).px.every((p) => p.albedo === tintEntryOf(rgb255(SWAMP_TINT))), `${id}: the ground's tint, not its own untinted map colour`);
        assert.deepEqual(own.tintCalls, [{ x: 8, y: 63, z: 12 }]);
    }
});

test("biomeTints: short grass and ferns keep their own map_color tint, drawn lit like the ground (face Up); the grass block itself, a flower and stone are untouched", () => {
    for (const id of ["short_grass", "fern"]) {
        const w = plantWorld(id);
        const off = shootPlant(w, false), on = shootPlant(w, true);
        const tint = tintEntryOf(rgb255(GRASS_TINT));
        assert.ok(off.px.every((p) => p.albedo === tint) && on.px.every((p) => p.albedo === tint), `${id}: the tint entry ${tint} either way`);
        assert.ok(off.px.some((p) => p.face !== FACE_UP) && on.px.every((p) => p.face === FACE_UP), `${id}: face Up with the rule`);
        assert.equal(w.tintCalls.length, 0, `${id}: no ground read`);
    }
    for (const id of ["grass_block", "poppy", "stone", "white_wool"]) {
        const w = plantWorld(id);
        assert.deepEqual([...shootPlant(w, true).res.words], [...shootPlant(w, false).res.words], `${id}: bit-identical`);
    }
});

test("biomeTints: a tinted leaf takes the tint-ramp entry nearest its own tintedColor (the plains oak (53, 115, 40), v0.1's entry; birch and spruce their map_color tint — off PLANT, unread) and carries LEAF_FACES: struck on an east or west face it is shaded like a north/south face, on its top, north/south and down faces as struck; untinted leaves (azalea, cherry, pale oak) are the same words with the rule", () => {
    for (const [id, tint] of Object.entries(TINTED_LEAF_TINTS)) {
        const want = tintEntryOf(rgb255(tint));
        const table = /** @type {any} */ (blockColor(id));
        for (const [name, struck] of FACE_AIMS) {
            const off = shootFace(id, TINTED_LEAF_TINTS, /** @type {string} */ (name), false), on = shootFace(id, TINTED_LEAF_TINTS, /** @type {string} */ (name), true);
            assert.ok(off.px.every((p) => p.kind === KIND_BLOCK && p.face === struck && (p.flags & FLAG_FOLIAGE)), `${id} ${name} off: the face struck`);
            assert.ok(off.px.every((p) => p.albedo === (table.biome === "foliage" ? want : 7)), `${id} ${name} off: v0.1's albedo (the tint's entry, or PLANT unread)`);
            assert.ok(on.px.every((p) => p.kind === KIND_BLOCK && p.albedo === want && p.face === LEAF_FACES[/** @type {number} */ (struck)] && (p.flags & FLAG_FOLIAGE)),
                `${id} ${name} on: ${JSON.stringify(on.px[0])} — the tint's entry ${want}, face ${LEAF_FACES[/** @type {number} */ (struck)]}`);
        }
    }
    assert.deepEqual(ALBEDO_V1[tintEntryOf(rgb255(OAK_TINT))].slice(), [53, 115, 40], "the plains oak's entry (v0.1's)");
    // leaves the rule does not tint, and the other biome tints (the grass block, a vine: the probe's tint), keep the face
    // struck: the same words, rule or not
    const others = { ...TINTED_LEAF_TINTS, "minecraft:grass_block": GRASS_TINT, "minecraft:vine": { red: 0.308, green: 0.444, blue: 0.12 } };
    for (const id of ["minecraft:azalea_leaves", "minecraft:azalea_leaves_flowered", "minecraft:cherry_leaves", "minecraft:pale_oak_leaves", "minecraft:grass_block", "minecraft:vine"]) {
        for (const [name, struck] of FACE_AIMS) {
            const on = shootFace(id, others, /** @type {string} */ (name), true);
            assert.ok(on.px.every((p) => p.kind === KIND_BLOCK && p.face === struck), `${id} ${name}: the face struck`);
            assert.deepEqual(on.words, shootFace(id, others, /** @type {string} */ (name), false).words, `${id} ${name}`);
        }
    }
});

test("biomeTints: every leaf kind the rule tints reads GREEN on every face — top, north/south, east/west and down — developed on the 16 levels at full daylight, in rain and at dusk (sky light 15, 12, 9): the green level at least one above the red and the blue, where every retail leaf sample lands (the owner's decision, 2026-12-17: the trees green on every face)", () => {
    // the margin: every retail sample on the levels has green exactly one level over red (three over blue)
    for (const [, samples] of RETAIL_LEAVES) for (const s of /** @type {number[][]} */ (samples)) {
        const lv = levelsOf(rgbCode(s[0] / 255, s[1] / 255, s[2] / 255));
        assert.ok(isGreenLevels(lv) && lv[1] - lv[0] === 1 && lv[1] - lv[2] === 3, `${s}: levels ${lv}`);
    }
    const bad = [], seen = [];
    for (const [id, tint] of Object.entries(TINTED_LEAF_TINTS)) for (const [cond, L, h] of LEAF_LIGHTS) for (const [name] of FACE_AIMS) {
        const { words, px } = shootFace(id, { [id]: tint }, /** @type {string} */ (name), true, /** @type {number} */ (L));
        assert.ok(px.every((p) => p.kind === KIND_BLOCK && p.L === L && p.S === L), `${id} ${name}: lit ${L}`);
        for (const w of new Set(words)) {
            const c = developOne(w, h);
            seen.push(c);
            if (!isGreenLevels(levelsOf(c))) bad.push(`${id} ${cond} ${name} (${codeColor(c)})`);
        }
    }
    assert.deepEqual(bad, [], "a face that is not green");
    assert.equal(seen.length, Object.keys(TINTED_LEAF_TINTS).length * LEAF_LIGHTS.length * FACE_AIMS.length, "one word per face and light");
    // for the record, the leaves the rule does not tint: azalea's PLANT green is green on every face; cherry leaves stay
    // pink — their own map colour, as the game shows them (the decision is about the tinted trees)
    for (const [cond, L, h] of LEAF_LIGHTS) for (const [name] of FACE_AIMS) {
        const az = shootFace("minecraft:azalea_leaves", {}, /** @type {string} */ (name), true, /** @type {number} */ (L));
        assert.ok(isGreenLevels(levelsOf(developOne(az.words[0], h))), `azalea ${cond} ${name}`);
        const ch = codeColor(developOne(shootFace("minecraft:cherry_leaves", {}, /** @type {string} */ (name), true, /** @type {number} */ (L)).words[0], h));
        assert.ok(ch[0] > ch[1] && ch[2] > ch[1], `cherry ${cond} ${name}: pink ${ch}`);
    }
});

test("biomeTints (0.2.0's development, DEVELOP_V020: the analysis behind the rule): LEAF_FACES on the tint's own entry is, of the leaf choices that keep every tinted kind green, the nearest to the retail game's oak leaves (RETAIL_LEAVES: RMS 11.6 per channel on the levels, OKLab ΔE×100 3.25) — every factor 1.00…2.00 on the tintedColor tried, with the block's own face shades and with LEAF_FACES: no factor from 1.03 to 1.95 keeps every kind green; × 1.4 (the first calibration, RMS 8.7) leaves the oak's east/west faces grey-olive, × 1.6 the spruce's grey; the tint's entry with the block's shades is farther (12.5 / 4.72)", () => {
    // the capture's own leaves: the plains oak struck on its top, a north face and an east face at full light
    /** @type {Record<number, number[]>} */
    const got = {};
    for (const [name, struck] of [["Up", FACE_UP], ["North", FACE_NS], ["East", FACE_EW]]) {
        const { words } = shootFace("minecraft:oak_leaves", { "minecraft:oak_leaves": OAK_TINT }, /** @type {string} */ (name), true);
        assert.equal(new Set(words).size, 1, `${name}: one word`);
        got[/** @type {number} */ (struck)] = codeColor(developOne(words[0], LEAF_LIGHTS[0][2], DEVELOP_V020));
    }
    assert.deepEqual([got[FACE_UP], got[FACE_NS], got[FACE_EW]], [[23, 65, 23], [23, 49, 23], [23, 49, 23]], "top, north/south, east/west on the levels");
    const chosen = leafError((f) => got[f]);
    assert.ok(Math.abs(chosen.rms - 11.6) < 0.01 && Math.abs(chosen.dE - 3.25) < 0.01, `the capture's leaves: RMS ${chosen.rms.toFixed(3)}, ΔE ${chosen.dE.toFixed(3)}`);

    // every choice of the same kind: the entry nearest k × the tintedColor (per kind), with the block's face shades or
    // LEAF_FACES; green = every kind on its top, north/south and east/west faces in the three lights
    /** @type {Map<string, number>} */
    const memo = new Map();
    const dev = (/** @type {number} */ albedo, /** @type {number} */ face, /** @type {number} */ L, /** @type {any} */ h) => {
        const key = `${albedo}|${face}|${L}`;
        let c = memo.get(key);
        if (c === undefined) {
            c = developOne(packPixel({ kind: KIND_BLOCK, albedo, L, S: L, heat: 3, face, depth: depthCode(3), flags: FLAG_FOLIAGE }), h, DEVELOP_V020);
            memo.set(key, c);
        }
        return c;
    };
    const AS_IS = Object.freeze([FACE_UP, FACE_NS, FACE_EW, FACE_DOWN]);
    const options = [];
    for (let i = 100; i <= 200; i++) for (const faces of [AS_IS, LEAF_FACES]) {
        const k = i / 100;
        const entries = Object.values(TINTED_LEAF_TINTS).map((t) => tintEntryOf(rgb255(t, k)));
        const fails = [];
        for (const [j, a] of entries.entries()) for (const [cond, L, h] of LEAF_LIGHTS) for (const f of [FACE_UP, FACE_NS, FACE_EW]) {
            const c = dev(a, faces[f], /** @type {number} */ (L), h);
            if (!isGreenLevels(levelsOf(c))) fails.push(`${Object.keys(TINTED_LEAF_TINTS)[j]} ${cond} ${f} (${codeColor(c)})`);
        }
        const e = leafError((f) => codeColor(dev(entries[0], faces[f], 15, LEAF_LIGHTS[0][2])));
        options.push({ k, faces: faces === LEAF_FACES ? "LEAF_FACES" : "as is", entries, fails, ...e });
    }
    const greens = options.filter((o) => o.fails.length === 0);
    for (const key of /** @type {const} */ (["rms", "dE"])) {
        const min = Math.min(...greens.map((o) => o[key]));
        const best = greens.filter((o) => o[key] < min + 1e-9);
        assert.ok(best.every((o) => o.faces === "LEAF_FACES" && o.k <= 1.02) && Math.abs(min - chosen[key]) < 1e-9,
            `the least ${key} of the green choices: ${JSON.stringify(best.map((o) => [o.k, o.faces, o[key]]))}`);
    }
    assert.ok(options.filter((o) => o.k >= 1.03 && o.k <= 1.95).every((o) => o.fails.length > 0), "no factor from 1.03 to 1.95 keeps every kind green");
    const at = (/** @type {number} */ k, /** @type {string} */ faces) => /** @type {any} */ (options.find((o) => Math.abs(o.k - k) < 1e-9 && o.faces === faces));
    // the first calibration: entry 88, nearest the samples on average but grey-olive on the oak's east/west faces
    const old = at(1.4, "as is");
    assert.ok(old.entries[0] === 88 && Math.abs(old.rms - 8.66) < 0.01 && Math.abs(old.dE - 4.09) < 0.01 && old.fails.includes("minecraft:oak_leaves day 2 (35,35,12)"), JSON.stringify(old));
    // × 1.6: the oak's entry 93 is green, the spruce's 96 grey
    const x16 = at(1.6, "as is");
    assert.ok(x16.entries[0] === 93 && x16.entries[6] === 96 && x16.fails.includes("minecraft:spruce_leaves day 2 (35,35,35)") && x16.fails.every((s) => s.startsWith("minecraft:spruce")), JSON.stringify(x16));
    // the tint's own entry with the block's face shades: green, farther from the game (east/west a level darker)
    const plain = at(1, "as is");
    assert.ok(plain.fails.length === 0 && Math.abs(plain.rms - 12.54) < 0.01 && Math.abs(plain.dE - 4.72) < 0.01 && plain.rms > chosen.rms && plain.dE > chosen.dE, JSON.stringify(plain));
});

test("biomeTints: in a whole meadow only the tinted plants' and leaves' pixels change — the same rays, the same header counters", () => {
    const w = plantWorld("stone");
    for (let x = 0; x <= 16; x++) for (let z = 10; z <= 20; z++) {
        const k = (x * 7 + z * 3) % 6;
        if (k === 0) w.set(x, 64, z, "short_grass");
        else if (k === 1) { w.set(x, 64, z, "tall_grass"); w.set(x, 65, z, "tall_grass"); }
        else if (k === 2) w.set(x, 64, z, "poppy");
        else if (k === 3) w.set(x, 64, z, "oak_leaves");
        else if (k === 4) w.set(x, 64, z, "reeds");
    }
    const p = { origin: TINT_EYE, yaw: 10, pitch: 20, w: 40, h: 30, vfov: 60 };
    const off = runCapture(p, w), on = runCapture({ ...p, biomeTints: true }, w);
    assert.deepEqual([on.stats.casts, on.top, on.mobs], [off.stats.casts, off.top, off.mobs]);
    let changed = 0;
    for (let k = 0; k < off.words.length; k++) {
        if (off.words[k] === on.words[k]) continue;
        changed++;
        const a = unpackPixel(off.words[k]);
        assert.ok(a.kind === KIND_BLOCK && (a.flags & FLAG_FOLIAGE) && (a.albedo === 7 || a.albedo >= ALBEDO_TINT_START), `only tinted plants and leaves change: ${JSON.stringify(a)}`);
    }
    assert.ok(changed > 100, `${changed} pixels changed`);
});

test("biomeTints: a biome tint seen through WATER — a pond's grass floor, the grass seen by a photographer under water — takes TINT_TEXTURE before the water is mixed in (the game's texture × tint under the water), and develop leaves that word as it is; off, v0.1's mix of the tint itself; a glass alone changes nothing; water-less pixels and non-tints are untouched", () => {
    const PLAINS_WATER = { red: 0.118, green: 0.355, blue: 0.961 }, SWAMP_WATER = { red: 0.3, green: 0.4, blue: 0.35 };
    const grass = tintEntryOf(rgb255(GRASS_TINT));
    const hdr = { v: 1, w: 1, h: 1, dim: "minecraft:overworld", tod: 6000, wx: "clear", yaw: 0, pitch: 89, vfov: 3 };
    const luma = (/** @type {ArrayLike<number>} */ c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    const mixed = (/** @type {number[]} */ c, /** @type {number[]} */ wrgb, /** @type {number} */ m) => nearestGeneral(c.map((x, k) => x + (wrgb[k] - x) * m));
    for (const [what, water] of [["plains water", PLAINS_WATER], ["swamp water", SWAMP_WATER]]) {
        const wrgb = rgb255(water);
        // a pond: the grass floor at y 60 (its top at 61), water y 61–63, the eye above looking (almost) straight down
        const pond = createFakeWorld({ tints: { "minecraft:grass_block": GRASS_TINT, "minecraft:water": water } });
        pond.fill(-4, 60, -4, 20, 60, 20, "grass_block");
        pond.fill(-4, 61, -4, 20, 63, 20, "water");
        const p = { origin: v(8.37, 66.5, 8.43), yaw: 0, pitch: 89, w: 1, h: 1, vfov: 3 };
        const off = unpackPixel(runCapture(p, pond).words[0]), onRes = runCapture({ ...p, biomeTints: true }, pond), on = unpackPixel(onRes.words[0]);
        const m = waterMix(3 / Math.sin((89 * Math.PI) / 180));
        assert.equal(off.albedo, mixed([...ALBEDO_V1[grass]], wrgb, m), `${what} off: v0.1's mix of the tint`);
        assert.equal(on.albedo, mixed(ALBEDO_V1[grass].map((c) => c * TINT_TEXTURE), wrgb, m), `${what} on: the darkened tint mixed`);
        assert.ok(on.flags === (FLAG_FOLIAGE | FLAG_WATER) && off.flags === on.flags, `${what}: foliage seen through water`);
        assert.ok(luma(ALBEDO_V1[on.albedo]) < luma(ALBEDO_V1[off.albedo]), `${what}: darker than v0.1's mix`);
        // develop keeps it: the darkening happened once, here
        const word = onRes.words[0];
        assert.equal(isTintedFoliage(word), false);
        assert.deepEqual([...develop([word], hdr, "color")], [...develop([word], hdr, "color", { tintTexture: 1 })], `${what}: develop does not darken it again`);
        // the photographer under water looking at the grass: the same, with the eye block's water
        const under = createFakeWorld({ tints: { "minecraft:grass_block": GRASS_TINT, "minecraft:water": water } });
        under.fill(-4, 60, -4, 20, 60, 20, "grass_block");
        under.fill(-4, 61, -4, 20, 66, 20, "water");
        const q = { origin: v(8.37, 63.5, 8.43), yaw: 0, pitch: 89, w: 1, h: 1, vfov: 3, uw: true, waterTint: water };
        const uOff = unpackPixel(runCapture(q, under).words[0]), uOn = unpackPixel(runCapture({ ...q, biomeTints: true }, under).words[0]);
        const mu = waterMix(2.5 / Math.sin((89 * Math.PI) / 180));
        assert.equal(uOff.albedo, mixed([...ALBEDO_V1[grass]], wrgb, mu), `${what}, under water, off`);
        assert.equal(uOn.albedo, mixed(ALBEDO_V1[grass].map((c) => c * TINT_TEXTURE), wrgb, mu), `${what}, under water, on`);
    }
    // through a glass alone (clear or tinting) and in the open nothing changes here: develop's factor does it
    for (const glass of ["glass", "red_stained_glass"]) {
        const w = createFakeWorld({ tints: { "minecraft:grass_block": GRASS_TINT } });
        w.fill(-4, 60, -4, 20, 60, 20, "grass_block");
        w.fill(-4, 63, -4, 20, 63, 20, glass);
        const p = { origin: v(8.37, 66.5, 8.43), yaw: 0, pitch: 89, w: 1, h: 1, vfov: 3 };
        const a = runCapture(p, w).words[0], b = runCapture({ ...p, biomeTints: true }, w).words[0];
        assert.equal(b, a, `${glass}: the same word`);
        assert.ok(unpackPixel(b).flags & FLAG_GLASS);
    }
    // a non-tint under water — stone, and foliage in a map colour of its own (moss, azalea and cherry leaves: the foliage
    // flag, no biome tint) — is the same word with the rule on
    for (const id of ["stone", "moss_block", "azalea_leaves", "cherry_leaves"]) {
        const w = createFakeWorld({ tints: { "minecraft:water": PLAINS_WATER } });
        w.fill(-4, 60, -4, 20, 60, 20, id);
        w.fill(-4, 61, -4, 20, 63, 20, "water");
        const sp = { origin: v(8.37, 66.5, 8.43), yaw: 0, pitch: 89, w: 1, h: 1, vfov: 3 };
        const word = runCapture(sp, w).words[0];
        assert.equal(runCapture({ ...sp, biomeTints: true }, w).words[0], word, `${id} under water: untouched`);
        assert.equal(!!(unpackPixel(word).flags & FLAG_FOLIAGE), id !== "stone", `${id}: foliage or not`);
    }
});

test("biomeTints: a tinted leaf's face code does not depend on what lies in front of it — struck on its west face behind a window (clear or stained glass), under water and by a photographer under water, it stores the north/south code (LEAF_FACES; off: the east/west one), its north face as struck; the rule changes only the albedo and the face code, and behind clear glass the albedo is the tint's entry", () => {
    const PLAINS_WATER = { red: 0.118, green: 0.355, blue: 0.961 };
    const tints = { "minecraft:oak_leaves": OAK_TINT, "minecraft:birch_leaves": BIRCH_TINT, "minecraft:water": PLAINS_WATER };
    /** A 4 × 3 picture of the spot `at` from `eye` (every pixel on one face of the leaf at (8, 62, 12)). */
    const shot = (/** @type {any} */ world, /** @type {any} */ eye, /** @type {any} */ at, /** @type {boolean} */ on, /** @type {any} */ extra) => {
        const d = { x: at.x - eye.x, y: at.y - eye.y, z: at.z - eye.z };
        const yaw = (Math.atan2(-d.x, d.z) * 180) / Math.PI, pitch = (-Math.atan2(d.y, Math.hypot(d.x, d.z)) * 180) / Math.PI;
        return [...runCapture({ origin: eye, yaw, pitch, w: 4, h: 3, vfov: 3, biomeTints: on, ...extra }, world).words].map(unpackPixel);
    };
    const WEST = v(8, 62.5, 12.5), NORTH = v(8.5, 62.5, 12);
    const rest = (/** @type {any} */ p) => ({ ...p, albedo: 0, face: 0 });
    for (const [id, tint] of /** @type {[string, any][]} */ ([["minecraft:oak_leaves", OAK_TINT], ["minecraft:birch_leaves", BIRCH_TINT]])) {
        /** @type {[string, any, any, any, number, any][]} */
        const scenes = [];
        for (const glass of ["glass", "red_stained_glass"]) {
            const w = createFakeWorld({ tints });
            w.set(8, 62, 12, id);
            w.set(6, 62, 12, glass); // a window west of the leaf
            w.set(8, 62, 10, glass); // and one north of it
            scenes.push([`behind ${glass}`, w, v(3.3, 62.57, 12.46), v(8.46, 62.55, 7.3), FLAG_GLASS, {}]);
        }
        // under water: the leaf in a pool (water y 58–65), seen from the air at 45° (about 5 blocks of water before it)
        const pool = createFakeWorld({ tints });
        pool.fill(0, 57, 4, 16, 57, 20, "stone");
        pool.fill(0, 58, 4, 16, 65, 20, "water");
        pool.set(8, 62, 12, id);
        scenes.push(["under water", pool, v(2.4, 67.9, 12.47), v(8.47, 67.9, 6.4), FLAG_WATER, {}]);
        scenes.push(["by an eye under water", pool, v(4.4, 63.1, 12.46), v(8.46, 63.1, 8.4), FLAG_WATER, { uw: true, waterTint: PLAINS_WATER }]);
        for (const [what, world, eyeW, eyeN, flag, extra] of scenes) {
            for (const [face, eye, at, struck] of /** @type {[string, any, any, number][]} */ ([["west", eyeW, WEST, FACE_EW], ["north", eyeN, NORTH, FACE_NS]])) {
                const off = shot(world, eye, at, false, extra), on = shot(world, eye, at, true, extra);
                const tag = `${id} ${what}, its ${face} face`;
                assert.ok(off.every((p) => p.kind === KIND_BLOCK && p.face === struck && (p.flags & flag) && (p.flags & FLAG_FOLIAGE)), `${tag} off: the face struck, ${JSON.stringify(off[0])}`);
                assert.ok(on.every((p) => p.face === LEAF_FACES[struck] && p.face === FACE_NS), `${tag} on: the north/south code, ${JSON.stringify(on[0])}`);
                assert.ok(on.every((p, k) => JSON.stringify(rest(p)) === JSON.stringify(rest(off[k]))), `${tag}: only the albedo and the face code differ`);
                if (what === "behind glass") assert.ok(on.every((p) => p.albedo === tintEntryOf(rgb255(tint))), `${tag}: the tint's entry`);
            }
        }
    }
});

test("dimensionAdapter.tintAt: the block at a cell and its map_color tintedColor (undefined without the component); no block → undefined; a throwing getBlock throws (the core catches it)", () => {
    const blocks = { "1,2,3": { typeId: "minecraft:grass_block", getComponent: (/** @type {string} */ k) => (k === "minecraft:map_color" ? { tintedColor: GRASS_TINT } : undefined) },
        "1,1,3": { typeId: "minecraft:dirt", getComponent: () => undefined } };
    const dim = { getBlock: (/** @type {any} */ l) => { if (l.y < 0) throw new Error("unloaded"); return blocks[`${l.x},${l.y},${l.z}`]; } };
    const a = /** @type {any} */ (dimensionAdapter(dim));
    assert.deepEqual(a.tintAt({ x: 1, y: 2, z: 3 }), { typeId: "minecraft:grass_block", tinted: GRASS_TINT });
    assert.deepEqual(a.tintAt({ x: 1, y: 1, z: 3 }), { typeId: "minecraft:dirt", tinted: undefined });
    assert.equal(a.tintAt({ x: 9, y: 9, z: 9 }), undefined);
    assert.throws(() => a.tintAt({ x: 1, y: -5, z: 3 }));
});
