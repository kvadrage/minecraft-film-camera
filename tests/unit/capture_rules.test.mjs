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
    LEAF_FACES, waterMix, MATERIAL_BLOCKS, SAND_FACES, SAND_FACE_IDS, PLANT_COLORS, LEAF_COLORS, LEAF_TEXTURE, LEAF_SHADE,
    REEDS_TEXTURE, WATER_HSV, WATER_SURFACE_MIX, WATER_DEPTH, nearestMaterial, greenAt, FULL_LIGHT, warmMaterials, waterColor,
    surfaceMix, glassTint, cielab, GREEN_LEAVES,
} from "../../src/behavior_pack/scripts/core/capture_plan.js";
import { ALBEDO_V1, ALBEDO_ENTITY_START, nearestAlbedo, ALBEDO_TINT_START } from "../../src/behavior_pack/scripts/data/albedo_v1.js";
import { CAPTURE_OWN_BLOCKS, CAPTURE_RULES, CAPTURE_BIOME_TINTS, CAPTURE_MATERIALS, dimensionAdapter } from "../../src/behavior_pack/scripts/engine/capture_world.js";
import {
    unpackPixel, packPixel, depthCode, depthDistance, KIND_ENTITY, KIND_BLOCK, FLAG_FOLIAGE, FLAG_WATER, FLAG_GLASS, FLAG_EMISSIVE, FACE_UP, FACE_NS, FACE_EW, FACE_DOWN,
} from "../../src/behavior_pack/scripts/core/pixel.js";
import {
    codeColor, rgbCode, TINT_TEXTURE_V020, develop, isTintedFoliage, DEVELOP_V020, FACE_SHADE, FACE_SHADE_V020, textureColor, brightness,
    dayLight, openSkyLevel, FULL_DAY,
} from "../../src/behavior_pack/scripts/core/develop.js";
import {
    RETAIL_BLOCKS, RETAIL_LEAF_FACES, RETAIL_LEAF_FLOATING, RETAIL_PLANTS, RETAIL_WATER, RETAIL_BASIN, RETAIL_BASIN_VIEWS,
    PLAINS_WATER_TINT, dE76, mean,
} from "./retail_calib.mjs";
import { blockColor, blockIdsV1 } from "../../src/behavior_pack/scripts/data/block_colors_v1.js";
import { modelOf } from "../../src/behavior_pack/scripts/core/mobmodels.js";
import { rayCamera, rayDir, basisFromRotation, rayBox } from "../../src/behavior_pack/scripts/core/raymath.js";
import { createFakeWorld } from "./fakeworld.mjs";
import { skyEnv, fogFraction } from "../../src/behavior_pack/scripts/core/sky.js";

const v = (x, y, z) => ({ x, y, z });
/** The PickLight a capture builds from its params.sky (core/capture_plan.js): the frame's light and haze, a fresh cache. */
const pickLightOf = (/** @type {any} */ sky) => ({ day: dayLight(sky), env: skyEnv(sky), cache: new Map() });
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
/** LEAF_LIGHTS and the night (sky light 4 in every weather, F61): the conditions the green-on-every-face check develops in. */
const LEAF_GREEN_LIGHTS = Object.freeze([...LEAF_LIGHTS, ["night", 4, { tod: 18000, wx: "clear" }]]);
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
/** A 4×3 capture of the plant's cell (every pixel on it), the rule on or off (`extra`: more capture params). */
function shootPlant(world, on, target = v(8.5, 64.5, 12.5), extra = {}) {
    const d = { x: target.x - TINT_EYE.x, y: target.y - TINT_EYE.y, z: target.z - TINT_EYE.z };
    const yaw = (Math.atan2(-d.x, d.z) * 180) / Math.PI, pitch = (-Math.atan2(d.y, Math.hypot(d.x, d.z)) * 180) / Math.PI;
    const res = runCapture({ origin: TINT_EYE, yaw, pitch, w: 4, h: 3, vfov: 3, biomeTints: on, ...extra }, world);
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

test("biomeTints: every leaf kind the rule tints reads GREEN on every face — top, north/south, east/west and down — developed on the 16 levels at full daylight, in rain, at dusk and at night (sky light 15, 12, 9, 4) in the light develop had when the rule was made (0.2.0's: develop's integer light alone, { dayLight: false }): the green level at least one above the red and the blue, where every retail leaf sample lands (the owner's decision, 2026-12-17: the trees green on every face); in today's light (develop.js dayLight: the game's dusk dims green the most, its night is bluer) the birch alone loses it — its top and bottom at dusk, its sides at night — the path without the materials rule (0.2.0's words: the materials rule keeps every face green in the frame's light)", () => {
    // the margin: every retail sample on the levels has green exactly one level over red (three over blue)
    for (const [, samples] of RETAIL_LEAVES) for (const s of /** @type {number[][]} */ (samples)) {
        const lv = levelsOf(rgbCode(s[0] / 255, s[1] / 255, s[2] / 255));
        assert.ok(isGreenLevels(lv) && lv[1] - lv[0] === 1 && lv[1] - lv[2] === 3, `${s}: levels ${lv}`);
    }
    const bad = [], seen = [], today = [];
    for (const [id, tint] of Object.entries(TINTED_LEAF_TINTS)) for (const [cond, L, h] of LEAF_GREEN_LIGHTS) for (const [name] of FACE_AIMS) {
        const { words, px } = shootFace(id, { [id]: tint }, /** @type {string} */ (name), true, /** @type {number} */ (L));
        assert.ok(px.every((p) => p.kind === KIND_BLOCK && p.L === L && p.S === L), `${id} ${name}: lit ${L}`);
        for (const w of new Set(words)) {
            const c = developOne(w, h, { dayLight: false });
            seen.push(c);
            if (!isGreenLevels(levelsOf(c))) bad.push(`${id} ${cond} ${name} (${codeColor(c)})`);
            if (!isGreenLevels(levelsOf(developOne(w, h)))) today.push(`${id} ${cond} ${name}`);
        }
    }
    assert.deepEqual(bad, [], "a face that is not green");
    // the accepted list (the review of the fix round: the docs said dusk only): the birch's entry 100 at the game's dusk and
    // night light — its top and bottom at dusk, its north/south code (also its east/west faces: LEAF_FACES) at night
    assert.deepEqual(today, ["minecraft:birch_leaves dusk Up", "minecraft:birch_leaves dusk Down", "minecraft:birch_leaves night North",
        "minecraft:birch_leaves night South", "minecraft:birch_leaves night West", "minecraft:birch_leaves night East"], "in the game's dusk and night light only the birch loses its green");
    assert.equal(seen.length, Object.keys(TINTED_LEAF_TINTS).length * LEAF_GREEN_LIGHTS.length * FACE_AIMS.length, "one word per face and light");
    // for the record, the leaves the rule does not tint: azalea's PLANT green is green on every face; cherry leaves stay
    // pink — their own map colour, as the game shows them (the decision is about the tinted trees)
    for (const [cond, L, h] of LEAF_GREEN_LIGHTS) for (const [name] of FACE_AIMS) {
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

test("biomeTints: a biome tint seen through WATER — a pond's grass floor, the grass seen by a photographer under water — takes 0.2.0's TINT_TEXTURE (TINT_TEXTURE_V020: this path is 0.2.0's words; the materials rule mixes develop's textureColor) before the water is mixed in (the game's texture × tint under the water), and develop leaves that word as it is; off, v0.1's mix of the tint itself; a glass alone changes nothing; water-less pixels and non-tints are untouched", () => {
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
        assert.equal(on.albedo, mixed(ALBEDO_V1[grass].map((c) => c * TINT_TEXTURE_V020), wrgb, m), `${what} on: the darkened tint mixed`);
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
        assert.equal(uOn.albedo, mixed(ALBEDO_V1[grass].map((c) => c * TINT_TEXTURE_V020), wrgb, mu), `${what}, under water, on`);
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

// ── materials: the retail calibration of blocks, leaves, plants and water (2026-12-18) ─────────────────────────────────
// tests/unit/retail_calib.mjs holds the game's colours; every constant of the rule is recomputed from them here.

/** A colour on the 16 levels. @param {ArrayLike<number>} c */
const onLevels = (c) => codeColor(rgbCode(c[0] / 255, c[1] / 255, c[2] / 255));
/** The rule's measure of a choice: ΔE76 on the levels + a quarter of it before them. @param {ArrayLike<number>} t @param {ArrayLike<number>} c */
const choiceScore = (t, c) => dE76(t, onLevels(c)) + 0.25 * dE76(t, c);
/** Every entry the rule may choose. */
const MAT_ENTRIES = Array.from({ length: 223 }, (_, i) => i + 1).filter((a) => a !== 62 && a !== 63);
/** The colour an [entry, face code] develops to at full light, for a word with these flags. */
const developedAt = (/** @type {number} */ a, /** @type {number} */ code, /** @type {number} */ flags) => textureColor(a, flags).map((v) => v * FACE_SHADE[code]);

test("materials: the rule is on in every shutter (engine/capture_world.js CAPTURE_MATERIALS), no owner question (no CAPTURE_RULES entry); every id it names is a vanilla id of the frozen table, every entry a colour ALBEDO_V1 has (1–223 but the reserved 62–63), every face code 0–3", () => {
    assert.equal(CAPTURE_MATERIALS, true);
    assert.ok(!("materials" in CAPTURE_RULES));
    const okEntry = (/** @type {unknown} */ a) => Number.isInteger(a) && /** @type {number} */ (a) >= 1 && /** @type {number} */ (a) <= 223 && a !== 62 && a !== 63;
    const okPick = (/** @type {readonly number[]} */ p) => p.length === 2 && okEntry(p[0]) && [0, 1, 2, 3].includes(p[1]);
    for (const [id, e] of Object.entries(MATERIAL_BLOCKS)) {
        assert.ok(blockColor(`minecraft:${id}`), id);
        assert.equal(e.length, 3, id);
        assert.ok(e.every((a) => a === null || okEntry(a)) && e.some((a) => a !== null), id);
    }
    for (const id of SAND_FACE_IDS) assert.ok(blockColor(`minecraft:${id}`), id);
    assert.deepEqual([...SAND_FACES], [FACE_UP, FACE_NS, FACE_NS, FACE_DOWN]);
    for (const [id, p] of Object.entries(PLANT_COLORS)) {
        const e = blockColor(`minecraft:${id}`);
        assert.ok(e && e.kind === "plant" && isFoliage(`minecraft:${id}`), `${id}: a foliage plant`);
        if (p.all) assert.ok(okPick(p.all) && !p.head && !p.stem, id);
        else assert.ok(okPick(/** @type {any} */ (p.head)) && okPick(/** @type {any} */ (p.stem)) && typeof p.from === "number" && p.from > 0 && p.from < 2, id);
    }
    for (const [id, faces] of Object.entries(LEAF_COLORS)) {
        assert.ok(blockColor(`minecraft:${id}`) && faces.length === 4 && faces.every(okPick), id);
        assert.ok(!TINTED_LEAVES.includes(id) && blockColor(`minecraft:${id}`)?.biome === undefined, `${id}: untinted`);
    }
    assert.deepEqual(Object.keys(LEAF_TEXTURE).sort(), Object.keys(TINTED_LEAF_TINTS).map((id) => id.slice(10)).sort(), "every leaf the biomeTints rule tints");
    // the azaleas: green leaves the game does not tint, a colour per face (the picks are made per light, at capture time)
    assert.deepEqual(Object.keys(GREEN_LEAVES).sort(), ["azalea_leaves", "azalea_leaves_flowered"]);
    for (const [id, faces] of Object.entries(GREEN_LEAVES)) {
        assert.ok(blockColor(`minecraft:${id}`) && isFoliage(`minecraft:${id}`) && faces.length === 4 && faces.every((c) => c.length === 3 && c.every((x) => x >= 0 && x <= 255)), id);
        assert.ok(!TINTED_LEAVES.includes(id) && blockColor(`minecraft:${id}`)?.biome === undefined && !(id in LEAF_COLORS) && !(id in LEAF_TEXTURE), `${id}: untinted, in no other leaf table`);
    }
});

/**
 * The measured blocks' samples by texture: [colour, face code, weight] (each side face counted twice: north and south,
 * east and west were measured apart). @param {string} id @param {"all" | "top" | "side"} group
 */
function blockSamples(id, group) {
    const b = RETAIL_BLOCKS[id];
    const out = /** @type {[number[], number][]} */ ([]);
    if (group !== "side") out.push([b.top, FACE_UP]);
    if (group !== "top") out.push([b.ns, FACE_NS], [b.ns, FACE_NS], [b.ew, FACE_EW], [b.ew, FACE_EW]);
    return out;
}
/** Mean ΔE76 on the levels and the rule's score of an entry over samples (with a face map). */
function entryFit(/** @type {number} */ a, /** @type {[number[], number][]} */ samples, /** @type {number} */ flags, faces = [0, 1, 2, 3]) {
    let dq = 0, sc = 0;
    for (const [game, code] of samples) {
        const c = developedAt(a, faces[code], flags);
        dq += dE76(game, onLevels(c));
        sc += choiceScore(game, c);
    }
    return { a, dq: dq / samples.length, score: sc / samples.length };
}
/** Of the families MATERIAL_BLOCKS gives the entries of their block: the slabs, stairs, walls and carpets of the same texture. */
const MATERIAL_FAMILIES = Object.freeze({
    smooth_stone: ["smooth_stone_slab", "smooth_stone_double_slab"], diorite: ["diorite_slab", "diorite_double_slab", "diorite_stairs", "diorite_wall"],
    brick_block: ["brick_slab", "brick_double_slab", "brick_stairs", "brick_wall"],
    white_wool: ["white_carpet", "white_wool_slab", "white_wool_double_slab", "white_wool_stairs"],
    orange_wool: ["orange_carpet", "orange_wool_slab", "orange_wool_double_slab", "orange_wool_stairs"],
    blue_wool: ["blue_carpet", "blue_wool_slab", "blue_wool_double_slab", "blue_wool_stairs"],
    brown_wool: ["brown_carpet", "brown_wool_slab", "brown_wool_double_slab", "brown_wool_stairs"],
    red_wool: ["red_carpet", "red_wool_slab", "red_wool_double_slab", "red_wool_stairs"],
    white_concrete: ["white_concrete_slab", "white_concrete_double_slab", "white_concrete_stairs"],
    orange_concrete: ["orange_concrete_slab", "orange_concrete_double_slab", "orange_concrete_stairs"],
    light_blue_concrete: ["light_blue_concrete_slab", "light_blue_concrete_double_slab", "light_blue_concrete_stairs"],
});

test("materials: MATERIAL_BLOCKS is recomputed from the retail blocks — per block and texture (a multi-texture block's top and sides apart) the entry of the least mean ΔE76 on the levels (+ a quarter before them) over its measured faces, wherever that gains 2 or more over the entry 0.2.0 stores; no other measured block gains 2; a hay bale's bottom is its top, the grass block's dirt's, the others' as the table; the slabs, stairs, walls and carpets of the same texture take their block's entries; SAND_FACES recomputed: sand gains 1 or more by it, red sand does not", () => {
    /** @type {Record<string, (number | null)[]>} */
    const want = {};
    const gains = {};
    for (const [id, b] of Object.entries(RETAIL_BLOCKS)) {
        const flags = b.foliage ? FLAG_FOLIAGE : 0;
        const stored = Array.isArray(b.e) ? b.e : [b.e, b.e];
        const groups = /** @type {["all" | "top" | "side", number][]} */ (b.mt ? [["top", stored[0]], ["side", stored[1]]] : [["all", stored[0]]]);
        const got = /** @type {Record<string, number | null>} */ ({});
        for (const [g, s0] of groups) {
            const samples = blockSamples(id, g);
            const now = entryFit(s0, samples, flags);
            let best = now;
            for (const a of MAT_ENTRIES) {
                const f = entryFit(a, samples, flags);
                if (f.score < best.score - 1e-9) best = f;
            }
            got[g] = now.dq - best.dq >= 2 ? best.a : null;
            /** @type {any} */ (gains)[`${id} ${g}`] = [now.dq, best.dq];
        }
        if (Object.values(got).every((x) => x === null)) continue;
        want[id] = b.mt ? [got.top, got.side, null] : [got.all, got.all, got.all];
    }
    // the bottoms: the hay bale's ends are its top; the grass block's bottom is dirt
    want.hay_block[2] = want.hay_block[0];
    want.grass_block[2] = want.dirt[0];
    for (const [id, e] of Object.entries(want)) {
        assert.deepEqual([...MATERIAL_BLOCKS[id]], e, `${id}: ${JSON.stringify(gains[`${id} all`] ?? [gains[`${id} top`], gains[`${id} side`]])}`);
        for (const f of /** @type {any} */ (MATERIAL_FAMILIES)[id] ?? []) assert.deepEqual(MATERIAL_BLOCKS[f], MATERIAL_BLOCKS[id], `${f} as ${id}`);
    }
    const families = Object.values(MATERIAL_FAMILIES).flat();
    assert.deepEqual(Object.keys(MATERIAL_BLOCKS).filter((id) => !(id in want) && !families.includes(id)), [], "no entry without a measured block behind it");
    // the mean over every measured block's faces: the stored entry with MAP_TEXTURE → with MATERIAL_BLOCKS and SAND_FACES
    const sand = entryFit(2, blockSamples("sand", "all"), 0), sandF = entryFit(2, blockSamples("sand", "all"), 0, [...SAND_FACES]);
    const redSand = entryFit(15, blockSamples("red_sand", "all"), 0), redSandF = entryFit(15, blockSamples("red_sand", "all"), 0, [...SAND_FACES]);
    assert.ok(sand.dq - sandF.dq >= 1 && redSand.dq - redSandF.dq < 1, `sand ${sand.dq.toFixed(1)} → ${sandF.dq.toFixed(1)}, red sand ${redSand.dq.toFixed(1)} → ${redSandF.dq.toFixed(1)}`);
    assert.deepEqual([...SAND_FACE_IDS], ["sand", "suspicious_sand"]);
});

/** One face of a lone block at (8, 68, 12), a 4×3 picture of it (every pixel on that face), with capture `params`. */
function shootFaceWith(/** @type {string} */ id, /** @type {any} */ tints, /** @type {string} */ faceName, /** @type {any} */ params, L = 15, extra = /** @type {any} */ ({})) {
    const world = /** @type {any} */ (createFakeWorld({ tints, lightFn: () => ({ L, S: L }), ...extra }));
    world.set(8, 68, 12, id);
    const [, , c, nrm] = /** @type {any} */ (FACE_AIMS.find((f) => f[0] === faceName));
    const target = v(8 + c[0], 68 + c[1], 12 + c[2]);
    const eye = v(target.x + nrm[0] * 3 + 0.13, target.y + nrm[1] * 3 + 0.11, target.z + nrm[2] * 3 + 0.07);
    const d = { x: target.x - eye.x, y: target.y - eye.y, z: target.z - eye.z };
    const yaw = (Math.atan2(-d.x, d.z) * 180) / Math.PI, pitch = (-Math.atan2(d.y, Math.hypot(d.x, d.z)) * 180) / Math.PI;
    const res = runCapture({ origin: eye, yaw, pitch, w: 4, h: 3, vfov: 3, ...params }, world);
    return { words: [...res.words], px: [...res.words].map(unpackPixel) };
}
const MAT_ON = Object.freeze({ biomeTints: true, materials: true }), MAT_OFF = Object.freeze({ biomeTints: true });

test("materials: a block of MATERIAL_BLOCKS takes its entry by the face struck — top, sides, bottom — at the face code struck (sand's sides: SAND_FACES); the grass block's top keeps its biome tint, its sides the dirt-like side, its bottom dirt's; an entry of null keeps the table's; off: 0.2.0's words; a block it does not name is the same word either way", () => {
    const tints = { "minecraft:grass_block": GRASS_TINT };
    for (const id of ["brick_block", "hay_block", "grass_block", "bookshelf", "crafting_table", "diorite_wall", "white_carpet", "sand", "red_sand", "stone", "oak_planks"]) {
        const bare = id, table = /** @type {any} */ (blockColor(`minecraft:${id}`));
        const m = MATERIAL_BLOCKS[bare];
        for (const [name, struck] of FACE_AIMS) {
            const on = shootFaceWith(`minecraft:${id}`, tints, /** @type {string} */ (name), MAT_ON), off = shootFaceWith(`minecraft:${id}`, tints, /** @type {string} */ (name), MAT_OFF);
            const slot = name === "Up" ? 0 : name === "Down" ? 2 : 1;
            const entry = m ? m[slot] : null;
            const fc = SAND_FACE_IDS.includes(bare) ? SAND_FACES[/** @type {number} */ (struck)] : struck;
            assert.ok(on.px.every((p) => p.kind === KIND_BLOCK && p.face === fc), `${id} ${name}: face ${fc}, ${JSON.stringify(on.px[0])}`);
            if (entry !== null) assert.ok(on.px.every((p) => p.albedo === entry), `${id} ${name}: entry ${entry}`);
            else assert.ok(on.px.every((p, k) => p.albedo === off.px[k].albedo), `${id} ${name}: the table's (or the tint's) albedo`);
            const rest = (/** @type {any} */ p) => ({ ...p, albedo: 0, face: 0 });
            assert.ok(on.px.every((p, k) => JSON.stringify(rest(p)) === JSON.stringify(rest(off.px[k]))), `${id} ${name}: only the albedo and the face code`);
            if (!m && !SAND_FACE_IDS.includes(bare)) assert.deepEqual(on.words, off.words, `${id} ${name}: untouched`);
            // off: 0.2.0's albedo (the table's top for an Up face, the tint for the grass block)
            if (bare !== "grass_block") assert.ok(off.px.every((p) => p.albedo === (name === "Up" && table.top !== undefined ? table.top : table.albedo)), `${id} ${name} off`);
        }
    }
    // the grass block: the top its tint's entry (as 0.2.0), the sides the dirt-like side, the bottom dirt's
    const top = shootFaceWith("minecraft:grass_block", tints, "Up", MAT_ON).px[0], side = shootFaceWith("minecraft:grass_block", tints, "North", MAT_ON).px[0];
    const bottom = shootFaceWith("minecraft:grass_block", tints, "Down", MAT_ON).px[0];
    assert.deepEqual([top.albedo, side.albedo, bottom.albedo], [tintEntryOf(rgb255(GRASS_TINT)), 34, MATERIAL_BLOCKS.dirt[0]]);
    assert.ok(top.flags & FLAG_FOLIAGE && side.flags & FLAG_FOLIAGE, "still foliage (IR)");
});

/** The retail plants the rule draws with a head over a stem: [the petals' mean, the stem's mean, the petals' share, double]. */
const HEAD_AND_STEM = Object.freeze({
    poppy: 0, dandelion: 0, cornflower: 0, allium: 0, azure_bluet: 0, red_tulip: 0, orange_tulip: 0, white_tulip: 0, pink_tulip: 0,
    lily_of_the_valley: 0, torchflower: 0, sunflower: 1, lilac: 1, rose_bush: 1, peony: 1,
});
/** The plants of one colour (the mean of their own pixels); the dead bush is the table's deadbush. */
const ONE_COLOUR = Object.freeze({ blue_orchid: "blue_orchid", oxeye_daisy: "oxeye_daisy", wither_rose: "wither_rose", pink_petals: "pink_petals", sweet_berry_bush: "sweet_berry_bush", dead_bush: "deadbush" });

test("materials: PLANT_COLORS is recomputed from the retail plants — a head over a stem for the flowers whose petals sit over their stems (each the [entry, face code] nearest its own mean, the petals the brighter of the two means; `from` = the box's height (10/16, a double plant 2) × (1 − the petals' share), to the hundredth), one colour for the rest (the plant's own mean); the four double ones are tall, the sunflower's face looks east", () => {
    const pick = (/** @type {number[]} */ c) => [...nearestMaterial(c, FLAG_FOLIAGE)];
    const luma = (/** @type {number[]} */ c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    for (const [id, tall] of Object.entries(HEAD_AND_STEM)) {
        const [[a, sa], [b, sb]] = /** @type {any} */ (RETAIL_PLANTS[id].split);
        // the petals: for these flowers the mean that is not the stem's green (the greener one is the stem)
        const greenness = (/** @type {number[]} */ c) => c[1] - (c[0] + c[2]) / 2;
        const [head, share, stem] = greenness(a) < greenness(b) ? [a, sa, b] : [b, sb, a];
        const p = PLANT_COLORS[id];
        assert.deepEqual([[...(p.head ?? [])], [...(p.stem ?? [])]], [pick(head), pick(stem)], `${id}: head ${head}, stem ${stem}`);
        assert.equal(p.from, Math.round((tall ? 2 : 10 / 16) * (1 - share) * 100) / 100, `${id}: from (share ${share})`);
        assert.equal(!!p.tall, !!tall, `${id}: tall`);
        assert.ok(luma(head) > 0.6 * luma(stem), `${id}: the head is no darker than its stem`);
    }
    for (const [name, id] of Object.entries(ONE_COLOUR)) assert.deepEqual([...(PLANT_COLORS[id].all ?? [])], pick(RETAIL_PLANTS[name].mean), name);
    assert.deepEqual(Object.keys(PLANT_COLORS).sort(), [...Object.keys(HEAD_AND_STEM), ...Object.values(ONE_COLOUR)].sort());
    assert.equal(PLANT_COLORS.sunflower.east, true);
    assert.ok(Object.values(PLANT_COLORS).filter((p) => p.east).length === 1);
    // the grasses keep the ground's tint (ΔE76 2–7 already), sugar cane has REEDS_TEXTURE
    for (const id of ["short_grass", "fern", "tall_grass", "large_fern", "bush", "reeds"]) assert.ok(!(id in PLANT_COLORS), id);
});

test("materials: a flower's hit at or above PLANT_COLORS `from` over its foot takes the head, below it the stem, with the pick's face code (a sprite has no face); a double plant's upper half counts from 1 — read once per cell through tintAt (the block under it is the same plant); the sunflower's upper half struck on its east face is all head; one-colour plants one word; off: the PLANT colour (7) as 0.2.0", () => {
    const FLOWER = { box: { min: { x: 5 / 16, y: 0, z: 5 / 16 }, max: { x: 11 / 16, y: 10 / 16, z: 11 / 16 } }, passable: true };
    const TALL = { box: { min: { x: 2 / 16, y: 0, z: 2 / 16 }, max: { x: 14 / 16, y: 1, z: 14 / 16 } }, passable: true };
    /** a plant at (8, 64, 12) (a double one up to 65) on grass, a 24 × 32 picture from `eye` at the plant, all pixels kept by row */
    const shoot = (/** @type {string} */ id, /** @type {boolean} */ tall, /** @type {any} */ eye, /** @type {any} */ params) => {
        const w = /** @type {any} */ (createFakeWorld({ shapes: { [`minecraft:${id}`]: tall ? TALL : FLOWER } }));
        w.fill(-4, 63, -4, 20, 63, 28, "grass_block").set(8, 64, 12, id);
        if (tall) w.set(8, 65, 12, id);
        w.reads = [];
        w.tintAt = (/** @type {any} */ l) => { w.reads.push(`${l.x},${l.y},${l.z}`); const t = w.get(l.x, l.y, l.z); return t ? { typeId: t } : undefined; };
        const at = v(8.5, tall ? 65 : 64.32, 12.5);
        const d = { x: at.x - eye.x, y: at.y - eye.y, z: at.z - eye.z };
        const yaw = (Math.atan2(-d.x, d.z) * 180) / Math.PI, pitch = (-Math.atan2(d.y, Math.hypot(d.x, d.z)) * 180) / Math.PI;
        const p = { origin: eye, yaw, pitch, w: 24, h: 32, vfov: tall ? 24 : 9, ...params };
        // the final cast's hit of every pixel (one pixel a step): the pixels that show the plant, and the face struck
        const job = createCapture(p, w), last = /** @type {any[]} */ ([]);
        const cast = w.getBlockFromRay.bind(w);
        let got = null;
        w.getBlockFromRay = (/** @type {any} */ o, /** @type {any} */ dd, /** @type {any} */ op) => (got = cast(o, dd, op));
        while (!captureDone(job)) { got = null; const k = job.next; stepCapture(job, 1); last[k] = got; }
        const res = captureResult(job);
        const cam = rayCamera(basisFromRotation(yaw, pitch), p.w, p.h, p.vfov);
        const hits = [];
        for (let k = 0; k < res.words.length; k++) {
            if (last[k]?.block.typeId !== `minecraft:${id}`) continue;
            hits.push({ k, px: unpackPixel(res.words[k]), dir: rayDir(cam, k % p.w, Math.floor(k / p.w)), face: last[k].face });
        }
        return { hits, reads: w.reads, res };
    };
    // a poppy from the south, 3 blocks out: head above 0.31 of its cell, stem below
    const eyeS = v(8.47, 64.62, 15.3);
    const pop = shoot("poppy", false, eyeS, MAT_ON), popOff = shoot("poppy", false, eyeS, MAT_OFF);
    const P = PLANT_COLORS.poppy;
    let head = 0, stem = 0;
    for (const h of pop.hits.filter((x) => x.face === "South")) {
        // the hit point on the box's south face (z = 12 + 11/16)
        const t = (12 + 11 / 16 - eyeS.z) / h.dir.z, y = eyeS.y + h.dir.y * t - 64;
        const want = y >= /** @type {number} */ (P.from) ? P.head : P.stem;
        assert.deepEqual([h.px.albedo, h.px.face], [...(/** @type {any} */ (want))], `poppy at ${y.toFixed(3)}`);
        if (want === P.head) head++; else stem++;
    }
    assert.ok(head >= 40 && stem >= 40, `poppy: ${head} head and ${stem} stem pixels`);
    assert.ok(popOff.hits.length === pop.hits.length && popOff.hits.every((h) => h.px.albedo === 7), "off: PLANT");
    assert.ok(pop.hits.every((h) => h.px.flags & FLAG_FOLIAGE), "still foliage");
    assert.deepEqual(pop.reads, [], "a small flower reads nothing");
    // a lilac (double): the lower cell head above 0.62, the upper cell all head; one read per cell
    const lil = shoot("lilac", true, v(8.47, 65.0, 17.5), MAT_ON), L = PLANT_COLORS.lilac;
    let lowerHead = 0, lowerStem = 0, upper = 0;
    for (const h of lil.hits.filter((x) => x.face === "South")) {
        const t = (12 + 14 / 16 - 17.5) / h.dir.z, y = 65.0 + h.dir.y * t - 64;
        if (y >= 1) { upper++; assert.deepEqual([h.px.albedo, h.px.face], [...(/** @type {any} */ (L.head))], `lilac upper ${y.toFixed(3)}`); continue; }
        const want = y >= /** @type {number} */ (L.from) ? L.head : L.stem;
        assert.deepEqual([h.px.albedo, h.px.face], [...(/** @type {any} */ (want))], `lilac lower ${y.toFixed(3)}`);
        if (want === L.head) lowerHead++; else lowerStem++;
    }
    assert.ok(upper > 50 && lowerHead > 10 && lowerStem > 30, `lilac: upper ${upper}, lower head ${lowerHead} / stem ${lowerStem}`);
    assert.deepEqual([...new Set(lil.reads)].sort(), ["8,63,12", "8,64,12"], "each half's cell read once (the block under it)");
    assert.equal(lil.reads.length, 2);
    // the sunflower from the east: its upper half all head (from 1.58 does not apply to its east face), the lower its stem
    const sun = shoot("sunflower", true, v(11.5, 65.0, 12.47), MAT_ON), S = PLANT_COLORS.sunflower;
    const eastUpper = sun.hits.filter((h) => { const t = (8 + 14 / 16 - 11.5) / h.dir.x; return h.face === "East" && 65.0 + h.dir.y * t - 64 >= 1; });
    assert.ok(eastUpper.length > 50 && eastUpper.every((h) => h.px.albedo === /** @type {any} */ (S.head)[0]), `sunflower east: ${eastUpper.length} upper pixels, all head`);
    // one colour: a wither rose is one word
    const wr = shoot("wither_rose", false, eyeS, MAT_ON);
    assert.deepEqual([...new Set(wr.hits.map((h) => `${h.px.albedo}/${h.px.face}`))], [`${PLANT_COLORS.wither_rose.all?.[0]}/${PLANT_COLORS.wither_rose.all?.[1]}`]);
});

test("materials: every tinted leaf kind's colour per face in daylight is the choice green at full light nearest the game's — tint × LEAF_TEXTURE × LEAF_SHADE (LEAF_TEXTURE = each kind's retail top ÷ its plains tint; LEAF_SHADE the retail sides' and the floating oak's bottom's share of the top) — and nearer the retail faces than 0.2.0's leaves on every face (ΔE76 on the levels: the tinted kinds' tops 12.4–16.2 → ≤ 5.2, their sides 2.5–17.4 → ≤ 5.3); cherry (kept pink from sky light 3 up) and pale oak from LEAF_COLORS, recomputed; the azaleas' faces (GREEN_LEAVES) recomputed — their retail top, north/south and east/west faces and the bottom at LEAF_SHADE's 0.70 of the top — each face the choice green at full light nearest it: azalea ΔE76 27.5–33.6 → ≤ 2.5, flowering azalea 35.1–43.2 → ≤ 5 (0.2.0: the PLANT green)", () => {
    const TINT_OF = { oak: OAK_TINT, jungle: OAK_TINT, acacia: OAK_TINT, dark_oak: OAK_TINT, mangrove: OAK_TINT, birch: BIRCH_TINT, spruce: SPRUCE_TINT };
    for (const [kind, tint] of Object.entries(TINT_OF)) {
        const want = RETAIL_LEAF_FACES[kind].up.map((g, k) => g / rgb255(tint)[k]);
        LEAF_TEXTURE[`${kind}_leaves`].forEach((x, k) => assert.ok(Math.abs(x - want[k]) < 0.003, `${kind} channel ${k}: ${x} for ${want[k].toFixed(4)}`));
    }
    const luma = (/** @type {number[]} */ c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    const kinds = Object.keys(TINT_OF);
    const ns = mean(kinds.map((k) => luma(RETAIL_LEAF_FACES[k].ns) / luma(RETAIL_LEAF_FACES[k].up)));
    const ew = mean(kinds.map((k) => luma(RETAIL_LEAF_FACES[k].ew) / luma(RETAIL_LEAF_FACES[k].up)));
    const down = luma(RETAIL_LEAF_FLOATING.oak.down) / luma(RETAIL_LEAF_FACES.oak.up);
    assert.ok(Math.abs(ns - LEAF_SHADE[1]) < 0.015 && Math.abs(ew - LEAF_SHADE[2]) < 0.015 && Math.abs(down - LEAF_SHADE[3]) < 0.015 && LEAF_SHADE[0] === 1, `N/S ${ns.toFixed(3)} E/W ${ew.toFixed(3)} down ${down.toFixed(3)}`);
    // in a capture, every kind and face struck
    const bad = [], worse = [];
    let maxTop = 0, maxSide = 0;
    for (const [kind, tint] of Object.entries(TINT_OF)) {
        const id = `minecraft:${kind}_leaves`;
        for (const [name, struck] of FACE_AIMS) {
            const on = shootFaceWith(id, { [id]: tint }, /** @type {string} */ (name), MAT_ON), off = shootFaceWith(id, { [id]: tint }, /** @type {string} */ (name), MAT_OFF);
            const target = rgb255(tint).map((c, k) => c * LEAF_TEXTURE[`${kind}_leaves`][k] * LEAF_SHADE[/** @type {number} */ (struck)]);
            assert.ok(on.px.every((p) => p.L === 15 && p.S === 15 && JSON.stringify([p.albedo, p.face]) === JSON.stringify([...nearestMaterial(target, FLAG_FOLIAGE, FULL_LIGHT)])), `${kind} ${name}: the pick green at full light for ${target.map(Math.round)}`);
            if (!isGreenLevels(levelsOf(developOne(on.words[0], LEAF_LIGHTS[0][2])))) bad.push(`${kind} ${name}`);
            if (struck === FACE_DOWN) continue;
            const game = struck === FACE_UP ? RETAIL_LEAF_FACES[kind].up : struck === FACE_NS ? RETAIL_LEAF_FACES[kind].ns : RETAIL_LEAF_FACES[kind].ew;
            const dNow = dE76(game, codeColor(developOne(on.words[0], LEAF_LIGHTS[0][2]))), d020 = dE76(game, codeColor(developOne(off.words[0], LEAF_LIGHTS[0][2], DEVELOP_V020)));
            if (dNow > d020 + 0.01) worse.push(`${kind} ${name}: ${d020.toFixed(1)} → ${dNow.toFixed(1)}`);
            if (struck === FACE_UP) maxTop = Math.max(maxTop, dNow); else maxSide = Math.max(maxSide, dNow);
        }
    }
    assert.deepEqual(bad, [], "a face that is not green");
    assert.deepEqual(worse, [], "a face farther from the game than 0.2.0's");
    assert.ok(maxTop <= 5.2 && maxSide <= 5.3, `the farthest top ${maxTop.toFixed(2)}, side ${maxSide.toFixed(2)}`);
    // cherry (pink: red at least a level above green, blue not below it, in daylight, rain and at dusk) and pale oak,
    // recomputed: the down face 0.70 of the top
    const pinkAt = (/** @type {number[]} */ c, /** @type {number[]} */ lights) => lights.every((L) => { const k = brightness(L, false); const lv = levelsOf(rgbCode((c[0] * k) / 255, (c[1] * k) / 255, (c[2] * k) / 255)); return lv[0] >= lv[1] + 1 && lv[2] >= lv[1]; });
    const pinkOK = (/** @type {number[]} */ c) => pinkAt(c, [15, 12, 9]);
    for (const [id, kind, filter] of [["cherry_leaves", "cherry", pinkOK], ["pale_oak_leaves", "pale_oak", () => true]]) {
        const r = RETAIL_LEAF_FACES[/** @type {string} */ (kind)];
        const targets = [r.up, r.ns, r.ew, r.up.map((c) => c * 0.7)];
        targets.forEach((t, f) => {
            let best = null, bestS = Infinity;
            for (const a of MAT_ENTRIES) for (let code = 0; code < 4; code++) {
                const c = developedAt(a, code, FLAG_FOLIAGE);
                if (!(/** @type {any} */ (filter))(c)) continue;
                const sc = choiceScore(t, c);
                if (sc < bestS - 1e-9) { bestS = sc; best = [a, code]; }
            }
            assert.deepEqual([...LEAF_COLORS[/** @type {string} */ (id)][f]], best, `${id} face ${f}`);
        });
    }
    // cherry stays pink at every light from 3 up (night 4, the shade, dusk); at 0–2 its sides are near black
    LEAF_COLORS.cherry_leaves.forEach(([a, code], f) => assert.ok(pinkAt(developedAt(a, code, FLAG_FOLIAGE), [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]), `cherry face ${f}`));
    // the azaleas: GREEN_LEAVES recomputed from the retail faces (the bottom 0.70 of the top, LEAF_SHADE's), and in a capture
    // each face struck the pick green at full light nearest its face — far nearer the game's than 0.2.0's PLANT green
    for (const [id, kind, bound] of /** @type {[string, string, number][]} */ ([["azalea_leaves", "azalea", 2.5], ["azalea_leaves_flowered", "azalea_flowered", 5]])) {
        const r = RETAIL_LEAF_FACES[kind];
        const want = [r.up, r.ns, r.ew, r.up.map((c) => c * LEAF_SHADE[3])];
        GREEN_LEAVES[id].forEach((c, f) => c.forEach((x, k) => assert.ok(Math.abs(x - want[f][k]) < 0.01, `${id} face ${f} channel ${k}: ${x} for ${want[f][k].toFixed(2)}`)));
        const ns = mean([0, 1, 2].map((k) => r.ns[k] / r.up[k])), ew = mean([0, 1, 2].map((k) => r.ew[k] / r.up[k]));
        assert.ok(Math.abs(ns - LEAF_SHADE[1]) < 0.02 && Math.abs(ew - LEAF_SHADE[2]) < 0.03, `${kind}: its sides ${ns.toFixed(3)} / ${ew.toFixed(3)} of the top, a crown's (LEAF_SHADE)`);
        let worst = 0;
        for (const [name, struck] of FACE_AIMS) {
            const on = shootFaceWith(`minecraft:${id}`, {}, /** @type {string} */ (name), MAT_ON), off = shootFaceWith(`minecraft:${id}`, {}, /** @type {string} */ (name), MAT_OFF);
            const pick = nearestMaterial(GREEN_LEAVES[id][/** @type {number} */ (struck)], FLAG_FOLIAGE, FULL_LIGHT);
            assert.ok(on.px.every((p) => p.kind === KIND_BLOCK && p.L === 15 && p.albedo === pick[0] && p.face === pick[1] && (p.flags & FLAG_FOLIAGE)), `${id} ${name}: ${JSON.stringify(on.px[0])}, the pick ${pick}`);
            assert.ok(off.px.every((p) => p.albedo === 7 && p.face === struck), `${id} ${name} off: 0.2.0's PLANT green as struck`);
            const c = codeColor(developOne(on.words[0], LEAF_LIGHTS[0][2]));
            assert.ok(isGreenLevels(levelsOf(developOne(on.words[0], LEAF_LIGHTS[0][2]))), `${id} ${name}: green (${c})`);
            if (struck === FACE_DOWN) continue;
            const game = want[/** @type {number} */ (struck)];
            const dNow = dE76(game, c), d020 = dE76(game, codeColor(developOne(off.words[0], LEAF_LIGHTS[0][2], DEVELOP_V020)));
            assert.ok(d020 > 27 && dNow <= bound, `${id} ${name}: ΔE76 ${d020.toFixed(1)} → ${dNow.toFixed(1)}`);
            worst = Math.max(worst, dNow);
        }
        assert.ok(worst > 0, id);
    }
});

/** The tinted leaf kinds and their plains map_color tints (the probe's readings, F79). */
const MAT_LEAF_TINTS = Object.freeze({ oak: OAK_TINT, jungle: OAK_TINT, acacia: OAK_TINT, dark_oak: OAK_TINT, mangrove: OAK_TINT, birch: BIRCH_TINT, spruce: SPRUCE_TINT });
/** The game's leaf of a kind at a face code (tint × LEAF_TEXTURE × LEAF_SHADE), the materials rule's target. */
const leafTarget = (/** @type {string} */ kind, /** @type {number} */ fc) =>
    rgb255(/** @type {any} */ (MAT_LEAF_TINTS)[kind]).map((c, k) => c * LEAF_TEXTURE[`${kind}_leaves`][k] * LEAF_SHADE[fc]);
/**
 * Every light the leaf sweep tries, [L, S]: sky-lit 0–15 (day 15, rain 12, thunder 10, dusk 9 … 5, night 4, the shade inside
 * a crown or under it, a dark forest at night) and block light over the sky's (a torch or a lantern beside a crown: develop's
 * warm tint).
 */
const ALL_LIGHTS = Object.freeze([
    ...Array.from({ length: 16 }, (_, L) => Object.freeze([L, L])),
    ...[[15, 4], [14, 4], [10, 4], [15, 0], [12, 0], [8, 2], [13, 11], [15, 12]].map((x) => Object.freeze(x)),
]);
/**
 * The final hit of every pixel of a capture (the fake world's cast mirrored, one pixel a step): the face struck where it is
 * the block `id`, else null.
 * @param {any} world @param {any} params @param {string} id
 */
function struckFaces(world, params, id) {
    const job = createCapture(params, world), last = /** @type {any[]} */ ([]);
    const cast = world.getBlockFromRay.bind(world);
    let got = null;
    world.getBlockFromRay = (/** @type {any} */ o, /** @type {any} */ d, /** @type {any} */ op) => (got = cast(o, d, op));
    while (!captureDone(job)) { got = null; const k = job.next; stepCapture(job, 1); last[k] = got; }
    world.getBlockFromRay = cast;
    return { res: captureResult(job), face: last.map((h) => (h?.block.typeId === id ? /** @type {string} */ (h.face) : null)) };
}
/** yaw / pitch from an eye toward a point. @param {any} eye @param {any} at */
const aimAt = (eye, at) => {
    const d = { x: at.x - eye.x, y: at.y - eye.y, z: at.z - eye.z };
    return { yaw: (Math.atan2(-d.x, d.z) * 180) / Math.PI, pitch: (-Math.atan2(d.y, Math.hypot(d.x, d.z)) * 180) / Math.PI };
};

test("materials: every tinted leaf kind reads GREEN on every face at every light its word can store — sky light 0–15 (day 15, rain 12, thunder 10, dusk 9 … 5, night 4, the shade inside a crown) and block light over the sky's (a torch beside a crown: the warm tint) — each face the choice green at ITS light nearest the game's (the owner's decision: the trees green on every face; one pick for every light left the night and the shade grey-olive, (23, 23, 12) and (49, 49, 23)); the azaleas too (GREEN_LEAVES); greenAt is develop's colour on the levels for every candidate at every light", () => {
    // greenAt against develop: every entry a leaf may take, every face code, every light swept
    for (const [L, S] of ALL_LIGHTS) {
        const words = [], cols = [];
        for (const a of MAT_ENTRIES) for (let code = 0; code < 4; code++) {
            words.push(packPixel({ kind: KIND_BLOCK, albedo: a, L, S, heat: 3, face: code, depth: depthCode(3), flags: FLAG_FOLIAGE }));
            cols.push(developedAt(a, code, FLAG_FOLIAGE));
        }
        const codes = develop(words, { w: words.length, h: 1, dim: "minecraft:overworld", yaw: 0, pitch: 0, vfov: 60, tod: 6000, wx: "clear" }, "color");
        const off = cols.filter((c, q) => greenAt(c, (L << 4) | S) !== isGreenLevels(levelsOf(codes[q])));
        assert.equal(off.length, 0, `L ${L} S ${S}: greenAt and develop disagree on ${off.length} candidates`);
    }
    // in a capture: every kind, face and light
    const bad = [];
    /** @type {Map<string, Set<string>>} the picks of a kind and face over the lights */
    const byFace = new Map();
    for (const kind of Object.keys(MAT_LEAF_TINTS)) {
        const id = `minecraft:${kind}_leaves`, tints = { [id]: /** @type {any} */ (MAT_LEAF_TINTS)[kind] };
        for (const name of ["Up", "North", "East", "Down"]) {
            const struck = /** @type {number} */ (/** @type {any} */ (FACE_AIMS.find((f) => f[0] === name))[1]);
            for (const [L, S] of ALL_LIGHTS) {
                const want = nearestMaterial(leafTarget(kind, struck), FLAG_FOLIAGE, (L << 4) | S);
                const { words, px } = shootFaceWith(id, tints, name, MAT_ON, L, { lightFn: () => ({ L, S }) });
                assert.ok(px.every((p) => p.kind === KIND_BLOCK && p.L === L && p.S === S && p.albedo === want[0] && p.face === want[1] && (p.flags & FLAG_FOLIAGE)),
                    `${kind} ${name} L ${L} S ${S}: ${JSON.stringify(px[0])}, the pick green at its light ${want}`);
                const c = developOne(words[0], { tod: 6000, wx: "clear" });
                if (!isGreenLevels(levelsOf(c))) bad.push(`${kind} ${name} L ${L} S ${S} (${codeColor(c)})`);
                const key = `${kind} ${name}`;
                (byFace.get(key) ?? byFace.set(key, new Set()).get(key))?.add(`${want}`);
            }
        }
    }
    // the azaleas: every face at every light the pick green there nearest the game's face
    for (const id of Object.keys(GREEN_LEAVES)) for (const name of ["Up", "North", "East", "Down"]) {
        const struck = /** @type {number} */ (/** @type {any} */ (FACE_AIMS.find((f) => f[0] === name))[1]);
        for (const [L, S] of ALL_LIGHTS) {
            const want = nearestMaterial(GREEN_LEAVES[id][struck], FLAG_FOLIAGE, (L << 4) | S);
            const { words, px } = shootFaceWith(`minecraft:${id}`, {}, name, MAT_ON, L, { lightFn: () => ({ L, S }) });
            assert.ok(px.every((p) => p.kind === KIND_BLOCK && p.L === L && p.S === S && p.albedo === want[0] && p.face === want[1] && (p.flags & FLAG_FOLIAGE)),
                `${id} ${name} L ${L} S ${S}: ${JSON.stringify(px[0])}, the pick green at its light ${want}`);
            const c = developOne(words[0], { tod: 6000, wx: "clear" });
            if (!isGreenLevels(levelsOf(c))) bad.push(`${id} ${name} L ${L} S ${S} (${codeColor(c)})`);
        }
    }
    assert.deepEqual(bad, [], "a face that is not green at its own light");
    // why a pick per light: the daylight pick is not green at night or in the shade for every face (the branch's one pick
    // for all lights, green at 15, 12 and 9 only, made the oak's north face (23, 23, 12) at night; with TINT_TEXTURE per
    // channel it is the oak's top that its daylight pick leaves grey at night — and in the night's own light, F122)
    const day = nearestMaterial(leafTarget("oak", FACE_UP), FLAG_FOLIAGE, FULL_LIGHT);
    assert.ok(!greenAt(developedAt(day[0], day[1], FLAG_FOLIAGE), (4 << 4) | 4), `the oak's top daylight pick ${day} at night`);
    assert.ok(!greenAt(developedAt(day[0], day[1], FLAG_FOLIAGE), (4 << 4) | 4, dayLight(NIGHT)), `the oak's top daylight pick ${day} in the night's light`);
    assert.ok([...byFace.values()].every((set) => set.size >= 2), "every kind and face takes more than one pick over the lights");
});

/** The night's header fields (the shutter's params.sky): clear, tod 18000. */
const NIGHT = Object.freeze({ dim: "minecraft:overworld", tod: 18000, wx: "clear" });
/** Frames whose light is not full daylight (develop.js dayLight): [name, the header's sky fields]. */
const FRAME_LIGHTS = Object.freeze([
    ["sunrise", { tod: 0, wx: "clear" }], ["sunset", { tod: 12000, wx: "clear" }], ["dusk", { tod: 12500, wx: "clear" }],
    ["dusk 13000", { tod: 13000, wx: "clear" }], ["late dusk", { tod: 13500, wx: "clear" }], ["night", { tod: 18000, wx: "clear" }],
    ["dawn", { tod: 23250, wx: "clear" }], ["rain", { tod: 1300, wx: "rain" }], ["rain sunset", { tod: 12000, wx: "rain" }],
    ["rain night", { tod: 18000, wx: "rain" }], ["thunder", { tod: 1300, wx: "thunder" }], ["thunder sunset", { tod: 12000, wx: "thunder" }],
].map(([n, h]) => Object.freeze([n, Object.freeze({ dim: "minecraft:overworld", ...(/** @type {any} */ (h)) })])));

test("materials: the leaf picks stay green in the FRAME's light (develop.js dayLight: the game's sunrise, sunset, dusk, night, rain and thunder — green dims the most at dusk, the night is bluer) — every tinted kind and both azaleas on their top, a side and the bottom, lit by the open sky then (openSkyLevel) and in the shade under it: the capture given the frame's sky (params.sky, the header's fields the shutter passes) picks among the candidates green in that light, and the word develops green under that header; without params.sky the picks are full daylight's, and those are not all green in these lights", () => {
    const bad = [], dayBad = [];
    let n = 0;
    for (const [name, sky] of FRAME_LIGHTS) {
        const day = dayLight(sky);
        assert.notEqual(day, FULL_DAY, `${name}: not full daylight`);
        const open = openSkyLevel(sky.tod, sky.wx);
        for (const L of [open, Math.max(0, open - 3)]) {
            const lv = (L << 4) | L, light = pickLightOf(sky);
            /** @type {[string, any, (fc: number) => number[]][]} */
            const kinds = [
                ...Object.entries(MAT_LEAF_TINTS).map(([kind, tint]) => /** @type {[string, any, (fc: number) => number[]]} */ ([`minecraft:${kind}_leaves`, { [`minecraft:${kind}_leaves`]: tint }, (fc) => leafTarget(kind, fc)])),
                ...Object.keys(GREEN_LEAVES).map((id) => /** @type {[string, any, (fc: number) => number[]]} */ ([`minecraft:${id}`, {}, (fc) => [...GREEN_LEAVES[id][fc]]])),
            ];
            for (const [id, tints, target] of kinds) for (const face of ["Up", "North", "East", "Down"]) {
                const fc = codeOfFace(face);
                const want = nearestMaterial(target(fc), FLAG_FOLIAGE, lv, false, light);
                const { words, px } = shootFaceWith(id, tints, face, { ...MAT_ON, sky }, L);
                assert.ok(px.every((p) => p.L === L && p.S === L && p.albedo === want[0] && p.face === want[1]), `${name} ${id} ${face} L ${L}: ${JSON.stringify(px[0])}, the pick green in the frame's light ${want}`);
                const c = developOne(words[0], sky);
                if (!isGreenLevels(levelsOf(c))) bad.push(`${name} ${id} ${face} L ${L} (${codeColor(c)})`);
                // without the frame's sky: full daylight's pick
                const plain = shootFaceWith(id, tints, face, MAT_ON, L);
                const full = nearestMaterial(target(fc), FLAG_FOLIAGE, lv);
                assert.ok(plain.px.every((p) => p.albedo === full[0] && p.face === full[1]), `${name} ${id} ${face}: without params.sky full daylight's pick`);
                if (!isGreenLevels(levelsOf(developOne(plain.words[0], sky)))) dayBad.push(`${name} ${id} ${face} L ${L}`);
                n++;
            }
        }
    }
    assert.deepEqual(bad, [], "a leaf face not green in its frame's light");
    assert.ok(n === FRAME_LIGHTS.length * 2 * 9 * 4 && dayBad.length >= 10, `${n} faces; full daylight's picks not green in the frame's light: ${dayBad.length}`);
});

/**
 * One face of a lone leaf block at (8, 68, 12) seen from `dist` blocks out along its normal (a 4×3 picture, every pixel on
 * that face), lit L everywhere, with the frame's sky (params.sky) or without it.
 */
function shootFar(/** @type {string} */ id, /** @type {any} */ tints, /** @type {string} */ faceName, /** @type {number} */ L, /** @type {number} */ dist, /** @type {any} */ sky) {
    const world = /** @type {any} */ (createFakeWorld({ tints, lightFn: () => ({ L, S: L }) }));
    world.set(8, 68, 12, id);
    const [, , c, nrm] = /** @type {any} */ (FACE_AIMS.find((f) => f[0] === faceName));
    const target = v(8 + c[0], 68 + c[1], 12 + c[2]);
    const eye = v(target.x + nrm[0] * dist + 0.013, target.y + nrm[1] * dist + 0.011, target.z + nrm[2] * dist + 0.007);
    const p = { origin: eye, ...aimAt(eye, target), w: 4, h: 3, vfov: 0.3, ...MAT_ON, ...(sky ? { sky } : {}) };
    return [...runCapture(p, world).words].map((w) => w >>> 0);
}

// The review of integrate/v0.2.1 (2026-12-18) and the re-walk on the emulator: the leaf picks were green at the light their
// word stores, mostly by one level, and the sky's rain fog from 26 blocks greyed them — at 28–54 blocks 5–16 of the 28
// tinted kind-faces and 1–6 of the 8 azalea ones grey-olive by day in rain, 11–23 at night in rain (3/9, 8/11, 6/13 kind
// faces on the device's Z row at 34 / 42 / 50 blocks). The owner's decision (the trees green on every face) holds there now.
test("materials: the leaves stay green under the haze of their own depth — the rain's and thunder's fog from 26 blocks (core/sky.js FOG_RANGES.weather) and the clear sky's from 76: every tinted kind and both azaleas on their top, bottom, north and west faces at depth codes 22–28 (28.6–73.7 blocks) in rain, thunder and rain at night (and clear by day and at night), captured with the frame's sky (params.sky: the pick green under the fog develop gives that depth) and developed under that header; without the frame's sky the merged tree's picks were grey-olive there", () => {
    const kinds = [
        ...Object.entries(MAT_LEAF_TINTS).map(([kind, tint]) => [`minecraft:${kind}_leaves`, { [`minecraft:${kind}_leaves`]: tint }]),
        ...Object.keys(GREEN_LEAVES).map((id) => [`minecraft:${id}`, {}]),
    ];
    const conds = [
        ["rain", { tod: 6000, wx: "rain" }, 12], ["thunder", { tod: 6000, wx: "thunder" }, 10], ["rain at night", { tod: 18000, wx: "rain" }, 4],
        ["clear", { tod: 6000, wx: "clear" }, 15], ["clear night", { tod: 18000, wx: "clear" }, 4],
    ];
    const bad = [], seam = [];
    for (const [name, h, L] of conds) {
        const sky = { dim: "minecraft:overworld", yaw: 0, pitch: 0, ...h };
        for (let dc = 22; dc <= 28; dc++) {
            const dist = depthDistance(dc), f = fogFraction(skyEnv(sky), dist);
            for (const [id, tints] of kinds) for (const face of ["Up", "Down", "North", "West"]) {
                const words = shootFar(/** @type {string} */ (id), tints, face, /** @type {number} */ (L), dist, sky);
                assert.ok(words.every((w) => unpackPixel(w).depth === dc), `${name} ${id} ${face}: depth code ${dc}`);
                const c = developOne(words[0], sky);
                if (!isGreenLevels(levelsOf(c))) bad.push(`${name} dc ${dc} ${id} ${face} (${codeColor(c)})`);
                // the merged tree: picks green at the word's light only (no frame sky: no haze, full daylight's light)
                if (name !== "clear" && f > 0) {
                    const merged = shootFar(/** @type {string} */ (id), tints, face, /** @type {number} */ (L), dist, null);
                    if (!isGreenLevels(levelsOf(developOne(merged[0], sky)))) seam.push(`${name} dc ${dc} ${id} ${face}`);
                }
            }
        }
    }
    assert.deepEqual(bad, [], "a leaf face grey under the haze of its depth");
    for (const name of ["rain", "thunder", "rain at night"]) assert.ok(seam.filter((x) => x.startsWith(`${name} `)).length >= 20, `${name}: the merged tree's picks greyed (${seam.filter((x) => x.startsWith(`${name} `)).length})`);
});

// The review of the fix round: the rain seam's fix works only through the per-job caches keyed by light and depth code —
// the green flags (PickLight.cache), the leaf picks (job.picks), the per-cell (te.leaf) and per-type (ti.greenPicks)
// checks — and every test captured one face at one depth and one light per job, so a key without the depth code, the
// light or the haze key passed them all (its mutants M39–M45; on a rain forest they greyed 38–148 leaf pixels), and so
// did a pick with no fallback where the haze leaves no candidate green (M38).
/**
 * Every pixel's final hit in a capture (the fake world's cast mirrored, one pixel a step): { typeId, face, location } or
 * null. @param {any} world @param {any} params
 */
function hitsOf(world, params) {
    const job = createCapture(params, world), last = /** @type {any[]} */ ([]);
    const cast = world.getBlockFromRay.bind(world);
    let got = null;
    world.getBlockFromRay = (/** @type {any} */ o, /** @type {any} */ d, /** @type {any} */ op) => (got = cast(o, d, op));
    while (!captureDone(job)) { got = null; const k = job.next; stepCapture(job, 1); last[k] = got; }
    world.getBlockFromRay = cast;
    return { res: captureResult(job), hits: last.map((h) => (h ? { typeId: h.block.typeId, face: /** @type {string} */ (h.face), loc: h.block.location } : null)) };
}

test("materials: in ONE picture leaves at seven depth codes (28–74 blocks, and on the codes' edges) and at two lights each — oak, birch and azalea in rain, in thunder and in rain at night — every leaf word is the pick a lone face at ITS depth code and light gets (green in the frame's light under the haze of that depth; a fresh table for each), so the job's caches never hand one depth's or one light's pick to another; every one develops green but where no candidate stays green under its haze (rain at night in a crown's shade at 74 blocks); past the rain's fog end (86 blocks, all fog) the pick is the one green in the frame's light with no haze (the fallback)", () => {
    const KINDS = [
        ["minecraft:oak_leaves", (/** @type {number} */ fc) => leafTarget("oak", fc)],
        ["minecraft:birch_leaves", (/** @type {number} */ fc) => leafTarget("birch", fc)],
        ["minecraft:azalea_leaves", (/** @type {number} */ fc) => [...GREEN_LEAVES.azalea_leaves[fc]]],
    ];
    const tints = { "minecraft:oak_leaves": OAK_TINT, "minecraft:birch_leaves": BIRCH_TINT };
    const EYE = v(0.5, 89.13, 0.5), UP = EYE.y - 69;
    /** distances along the eye's ray to a block's top: every depth code's centre 22–28, every edge between them, 86 (dc 29) */
    const dists = [];
    for (let dc = 22; dc <= 28; dc++) dists.push(depthDistance(dc));
    for (let dc = 22; dc < 28; dc++) dists.push(2 ** ((dc + 0.5) / 4.5) - 1);
    dists.push(86);
    for (const [name, h] of [["rain", { tod: 6000, wx: "rain" }], ["thunder", { tod: 6000, wx: "thunder" }], ["rain at night", { tod: 18000, wx: "rain" }]]) {
        const sky = { dim: "minecraft:overworld", ...h }, open = openSkyLevel(h.tod, h.wx), lights = [open, open - 2];
        /** each block in a lane of its own (x): its kind and light */
        const lane = new Map();
        // (the light of a face is read in the cell in front of it: the lane's light reaches one block to either side)
        const world = createFakeWorld({ tints, lightFn: (/** @type {any} */ c) => { const L = (lane.get(c.x) ?? lane.get(c.x - 1) ?? lane.get(c.x + 1))?.L ?? open; return { L, S: L }; } });
        let x = -9;
        for (const [ki, [id]] of KINDS.entries()) for (const L of lights) {
            for (const D of dists) {
                const z = Math.round(Math.sqrt(Math.max(0, D * D - UP * UP - (x + 0.5 - EYE.x) ** 2)) + EYE.z - 0.5);
                world.set(x, 68, z, id);
            }
            lane.set(x, { id, L, ki });
            x += 3;
        }
        const params = { origin: EYE, yaw: 0, pitch: 32, w: 160, h: 120, vfov: 44, ...MAT_ON, sky };
        const { res, hits } = hitsOf(world, params);
        /** @type {Map<string, Set<string>>} */
        const perCell = new Map(), byDepth = new Map(), byLight = new Map();
        let leaves = 0, far = 0;
        const bad = [];
        for (let k = 0; k < res.words.length; k++) {
            const hit = hits[k];
            if (!hit || !lane.has(hit.loc.x)) continue;
            const w = res.words[k] >>> 0, px = unpackPixel(w), [, target] = /** @type {any} */ (KINDS[lane.get(hit.loc.x).ki]);
            const fc = codeOfFace(hit.face), lv = (px.L << 4) | px.S;
            assert.equal(px.L, lane.get(hit.loc.x).L, `${name}: the lane's light`);
            const want = nearestMaterial(target(fc), FLAG_FOLIAGE, lv, false, pickLightOf(sky), px.depth);
            if (px.albedo !== want[0] || px.face !== want[1]) bad.push(`${name} ${hit.typeId} ${hit.face} L ${px.L} dc ${px.depth}: ${px.albedo}/${px.face}, a lone face's ${want}`);
            // green but where no candidate stays green under that haze (the fallback, as a lone face's): past the fog's end
            // (all fog) and, in rain at night, in a crown's shade (L 2) at 74 blocks (the review's one exception)
            if (!isGreenLevels(levelsOf(developOne(w, sky))) && !(px.depth >= 29 || (name === "rain at night" && px.depth === 28 && px.L <= 2))) {
                bad.push(`${name} ${hit.typeId} ${hit.face} L ${px.L} dc ${px.depth}: not green (${codeColor(developOne(w, sky))})`);
            }
            leaves++;
            const cell = `${hit.loc.x},${hit.loc.z}|${fc}`, pick = String(want);
            (perCell.get(cell) ?? perCell.set(cell, new Set()).get(cell)).add(pick);
            const kf = `${hit.typeId}|${fc}|${px.L}`, kd = `${hit.typeId}|${fc}|${px.depth}`;
            (byDepth.get(kf) ?? byDepth.set(kf, new Set()).get(kf)).add(pick);
            (byLight.get(kd) ?? byLight.set(kd, new Set()).get(kd)).add(pick);
            if (px.depth >= 29) {
                // past the fog's end no candidate stays green under the haze: the pick green in the frame's light, unhazed
                far++;
                const plain = nearestMaterial(target(fc), FLAG_FOLIAGE, lv, false, pickLightOf(sky), 0);
                if (px.albedo !== plain[0] || px.face !== plain[1]) bad.push(`${name} ${hit.typeId} ${hit.face} dc ${px.depth}: ${px.albedo}/${px.face}, the fallback ${plain}`);
            }
        }
        assert.deepEqual(bad, [], `${name}: leaf words that are not their own depth's and light's pick`);
        // the scene can tell the keys apart: one face's picks differ by depth, by light — and within one cell
        const several = (/** @type {Map<string, Set<string>>} */ m) => [...m.values()].filter((set) => set.size > 1).length;
        assert.ok(leaves > 1500 && far >= 10, `${name}: ${leaves} leaf pixels, ${far} past the fog's end`);
        assert.ok(several(byDepth) >= 6 && several(byLight) >= 6 && several(perCell) >= 2, `${name}: faces whose picks differ by depth ${several(byDepth)}, by light ${several(byLight)}, within one cell ${several(perCell)}`);
        for (const id of ["minecraft:azalea_leaves", "minecraft:oak_leaves"]) assert.ok([...byDepth].some(([key, set]) => key.startsWith(id) && set.size > 1), `${name}: ${id}'s picks differ by depth`);
    }
});

test("materials: one leaf block's faces in one picture each take their own face's pick — the picks are kept per cell and per job by the code of the face struck (a cache that forgot the face gave a second face the first one's colour); the job's leaf picks are deterministic", () => {
    // an oak leaf at (8, 68, 12) seen from the north-east above: its top, north and east faces in one picture, lit 15
    const id = "minecraft:oak_leaves";
    const world = createFakeWorld({ tints: { [id]: OAK_TINT } });
    world.set(8, 68, 12, id);
    const eye = v(10.6, 69.3, 10.4);
    const p = { origin: eye, ...aimAt(eye, v(8.5, 68.5, 12.5)), w: 32, h: 24, vfov: 30, ...MAT_ON };
    const { res, face } = struckFaces(world, p, id);
    const count = { Up: 0, North: 0, East: 0 };
    const want = Object.fromEntries(Object.keys(count).map((f) => [f, nearestMaterial(leafTarget("oak", { Up: FACE_UP, North: FACE_NS, East: FACE_EW }[f] ?? 0), FLAG_FOLIAGE, FULL_LIGHT)]));
    for (let k = 0; k < res.words.length; k++) {
        const f = face[k];
        if (f === null) continue;
        const px = unpackPixel(res.words[k]);
        assert.deepEqual([f in want, px.albedo, px.face], [true, ...want[f]], `pixel ${k}: the ${f} face's pick`);
        /** @type {any} */ (count)[f]++;
    }
    assert.ok(count.Up >= 15 && count.North >= 60 && count.East >= 60, JSON.stringify(count));
    assert.equal(new Set(Object.values(want).map(String)).size, 3, `three faces, three picks: ${JSON.stringify(want)}`);
    // the same picture again: the same words (one job's caches never leak into the next)
    assert.deepEqual([...runCapture(p, world).words], [...res.words]);
});

test("materials: a leaf face seen through a tinting glass takes its DAYLIGHT pick into the glass (tinted, then the nearest [entry, code]); the same face seen directly beside it in the same picture keeps the pick green at its own light (night, 4, in the night's own light: params.sky) — the per-cell pick follows the light asked for; under a water surface the daylight pick is mixed, with no extra light read", () => {
    const id = "minecraft:spruce_leaves";
    const world = createFakeWorld({ tints: { [id]: SPRUCE_TINT }, lightFn: () => ({ L: 4, S: 4 }) });
    // the leaf's north face; a red glass cell in front of its west part only (a spruce: its daylight pick is not green in
    // the night's light)
    world.set(8, 68, 12, id).set(7, 68, 11, "red_stained_glass");
    const eye = v(7.6, 68.5, 9.2);
    const p = { origin: eye, ...aimAt(eye, v(8.5, 68.5, 12)), w: 16, h: 6, vfov: 22, ...MAT_ON, sky: NIGHT };
    const { res, face } = struckFaces(world, p, id);
    const nightLight = pickLightOf(NIGHT);
    const night = nearestMaterial(leafTarget("spruce", FACE_NS), FLAG_FOLIAGE, (4 << 4) | 4, false, nightLight), day = nearestMaterial(leafTarget("spruce", FACE_NS), FLAG_FOLIAGE, FULL_LIGHT);
    const red = [.../** @type {any} */ (ALBEDO_V1[/** @type {any} */ (blockColor("minecraft:red_stained_glass")).albedo])];
    const glassPick = (/** @type {number[]} */ pk) => nearestMaterial(glassTint(developedAt(pk[0], pk[1], FLAG_FOLIAGE), red), FLAG_FOLIAGE);
    const behind = glassPick(day);
    assert.notDeepEqual(night, day, "the night's pick is not the day's");
    assert.notDeepEqual(glassPick(night), behind, "through the glass the night's pick would show another entry");
    let direct = 0, glassed = 0;
    for (let k = 0; k < res.words.length; k++) {
        if (face[k] !== "North") continue;
        const px = unpackPixel(res.words[k]);
        assert.equal(px.L, 4);
        if (px.flags & FLAG_GLASS) {
            glassed++;
            assert.deepEqual([px.albedo, px.face], behind, `pixel ${k} behind the glass: the daylight pick tinted`);
        } else {
            direct++;
            assert.deepEqual([px.albedo, px.face], night, `pixel ${k} seen directly: the pick green at night`);
            assert.ok(isGreenLevels(levelsOf(developOne(res.words[k], NIGHT))), `pixel ${k}: green at night`);
        }
    }
    assert.ok(direct >= 8 && glassed >= 8, `seen directly ${direct}, through the glass ${glassed}`);
    // the leaf's top under a block of water at night: its daylight pick mixed with the water (the word then the surface's
    // code and light); one light read per pixel, as with the rule off
    const oak = "minecraft:oak_leaves";
    const pool = createFakeWorld({ tints: { [oak]: OAK_TINT, "minecraft:water": PLAINS_WATER_TINT }, lightFn: () => ({ L: 4, S: 4 }) });
    pool.fill(-4, 60, -4, 20, 60, 20, "stone").fill(-4, 61, -4, 20, 61, 20, "water").set(8, 60, 8, oak);
    const q = { origin: v(8.37, 66.5, 8.43), yaw: 0, pitch: 89, w: 1, h: 1, vfov: 3, sky: NIGHT };
    const on = runCapture({ ...q, ...MAT_ON }, pool), off = runCapture({ ...q, ...MAT_OFF }, pool);
    const W = waterColor(rgb255(PLAINS_WATER_TINT)), dw = 1 / Math.sin((89 * Math.PI) / 180);
    const top = (/** @type {number[]} */ pk) => nearestGeneral(developedAt(pk[0], pk[1], FLAG_FOLIAGE).map((c, k) => c + (W[k] - c) * surfaceMix(dw)));
    const dayTop = nearestMaterial(leafTarget("oak", FACE_UP), FLAG_FOLIAGE, FULL_LIGHT), nightTop = nearestMaterial(leafTarget("oak", FACE_UP), FLAG_FOLIAGE, (4 << 4) | 4, false, nightLight);
    assert.notEqual(top(dayTop), top(nightTop), "the night's pick would mix to another entry");
    const u = unpackPixel(on.words[0]);
    assert.deepEqual([u.albedo, u.face, u.L, u.flags], [top(dayTop), FACE_UP, 4, FLAG_FOLIAGE | FLAG_WATER], "under the surface: the daylight pick mixed");
    assert.equal(on.stats.lightReads + on.stats.lightHits, off.stats.lightReads + off.stats.lightHits, "no extra light read");
});

test("materials: an azalea leaf as a tinted one — one block's faces in one picture each take their own face's pick (kept per job by the face code and the light), seen directly at night the pick green at night, through a tinting glass its DAYLIGHT pick tinted, under a water surface its daylight pick mixed (the surface's code and light, no extra light read); the flowering azalea the same", () => {
    for (const id of ["minecraft:azalea_leaves", "minecraft:azalea_leaves_flowered"]) {
        const faces = GREEN_LEAVES[id.slice(10)];
        // its top, north and east faces in one picture, lit 15: three faces, three picks; the same picture again: the same words
        const world = createFakeWorld();
        world.set(8, 68, 12, id);
        const eye = v(10.6, 69.3, 10.4);
        const p = { origin: eye, ...aimAt(eye, v(8.5, 68.5, 12.5)), w: 32, h: 24, vfov: 30, ...MAT_ON };
        const { res, face } = struckFaces(world, p, id);
        const want = Object.fromEntries(["Up", "North", "East"].map((f) => [f, nearestMaterial(faces[codeOfFace(f)], FLAG_FOLIAGE, FULL_LIGHT)]));
        const count = { Up: 0, North: 0, East: 0 };
        for (let k = 0; k < res.words.length; k++) {
            const f = face[k];
            if (f === null) continue;
            const px = unpackPixel(res.words[k]);
            assert.deepEqual([f in want, px.albedo, px.face], [true, ...want[f]], `${id} pixel ${k}: the ${f} face's pick`);
            /** @type {any} */ (count)[f]++;
        }
        assert.ok(count.Up >= 15 && count.North >= 60 && count.East >= 60, `${id} ${JSON.stringify(count)}`);
        assert.equal(new Set(Object.values(want).map(String)).size, 3, `${id}: three faces, three picks ${JSON.stringify(want)}`);
        assert.deepEqual([...runCapture(p, world).words], [...res.words]);
        // at night (the frame's own light: the shutter passes the header's sky), its north face: directly the pick green at
        // night in the night's light, through a red glass cell the daylight pick tinted
        const nightWorld = createFakeWorld({ lightFn: () => ({ L: 4, S: 4 }) });
        nightWorld.set(8, 68, 12, id).set(7, 68, 11, "red_stained_glass");
        const eyeN = v(7.6, 68.5, 9.2);
        const q = { origin: eyeN, ...aimAt(eyeN, v(8.5, 68.5, 12)), w: 16, h: 6, vfov: 22, ...MAT_ON, sky: NIGHT };
        const shot = struckFaces(nightWorld, q, id);
        const nightLight = dayLight(NIGHT);
        const night = nearestMaterial(faces[FACE_NS], FLAG_FOLIAGE, (4 << 4) | 4, false, pickLightOf(NIGHT)), day = nearestMaterial(faces[FACE_NS], FLAG_FOLIAGE, FULL_LIGHT);
        const red = [.../** @type {any} */ (ALBEDO_V1[/** @type {any} */ (blockColor("minecraft:red_stained_glass")).albedo])];
        const behind = nearestMaterial(glassTint(developedAt(day[0], day[1], FLAG_FOLIAGE), red), FLAG_FOLIAGE);
        assert.ok(!greenAt(developedAt(day[0], day[1], FLAG_FOLIAGE), (4 << 4) | 4, nightLight) || JSON.stringify(night) === JSON.stringify(day), `${id}: the night's pick is the day's only if the day's is green at night`);
        let direct = 0, glassed = 0;
        for (let k = 0; k < shot.res.words.length; k++) {
            if (shot.face[k] !== "North") continue;
            const px = unpackPixel(shot.res.words[k]);
            assert.equal(px.L, 4);
            if (px.flags & FLAG_GLASS) {
                glassed++;
                assert.deepEqual([px.albedo, px.face], behind, `${id} pixel ${k} behind the glass: the daylight pick tinted`);
            } else {
                direct++;
                assert.deepEqual([px.albedo, px.face], night, `${id} pixel ${k} seen directly: the pick green at night`);
                assert.ok(isGreenLevels(levelsOf(developOne(shot.res.words[k], NIGHT))), `${id} pixel ${k}: green at night`);
            }
        }
        assert.ok(direct >= 8 && glassed >= 8, `${id}: seen directly ${direct}, through the glass ${glassed}`);
        // its top under a block of water at night: the daylight pick mixed, the word the surface's code and light
        const pool = createFakeWorld({ tints: { "minecraft:water": PLAINS_WATER_TINT }, lightFn: () => ({ L: 4, S: 4 }) });
        pool.fill(-4, 60, -4, 20, 60, 20, "stone").fill(-4, 61, -4, 20, 61, 20, "water").set(8, 60, 8, id);
        const r = { origin: v(8.37, 66.5, 8.43), yaw: 0, pitch: 89, w: 1, h: 1, vfov: 3 };
        const on = runCapture({ ...r, ...MAT_ON }, pool), off = runCapture({ ...r, ...MAT_OFF }, pool);
        const W = waterColor(rgb255(PLAINS_WATER_TINT)), dw = 1 / Math.sin((89 * Math.PI) / 180);
        const dayTop = nearestMaterial(faces[FACE_UP], FLAG_FOLIAGE, FULL_LIGHT);
        const u = unpackPixel(on.words[0]);
        assert.deepEqual([u.albedo, u.face, u.L, u.flags], [nearestGeneral(developedAt(dayTop[0], dayTop[1], FLAG_FOLIAGE).map((c, k) => c + (W[k] - c) * surfaceMix(dw))), FACE_UP, 4, FLAG_FOLIAGE | FLAG_WATER], `${id} under the surface: the daylight pick mixed`);
        assert.equal(on.stats.lightReads + on.stats.lightHits, off.stats.lightReads + off.stats.lightHits, `${id}: no extra light read`);
    }
    // both kinds side by side in one picture (the same face, the same light): each its own pick — the job keeps them apart
    const pair = createFakeWorld();
    pair.set(8, 68, 12, "minecraft:azalea_leaves").set(9, 68, 12, "minecraft:azalea_leaves_flowered");
    const eye2 = v(9.0, 70.9, 12.5);
    const top = { origin: eye2, ...aimAt(eye2, v(9.0, 69, 12.5)), w: 24, h: 8, vfov: 40, ...MAT_ON };
    const ids = ["minecraft:azalea_leaves", "minecraft:azalea_leaves_flowered"];
    const picks = ids.map((id) => nearestMaterial(GREEN_LEAVES[id.slice(10)][FACE_UP], FLAG_FOLIAGE, FULL_LIGHT));
    assert.notDeepEqual(picks[0], picks[1], "the two kinds' tops take different picks");
    const got = ids.map((id) => {
        const { res, face } = struckFaces(pair, top, id);
        const words = [...res.words].filter((_, k) => face[k] === "Up").map(unpackPixel);
        return { n: words.length, picks: [...new Set(words.map((u) => `${u.albedo}/${u.face}`))] };
    });
    got.forEach((g, k) => assert.ok(g.n >= 20 && g.picks.length === 1 && g.picks[0] === picks[k].join("/"), `${ids[k]} in the pair: ${JSON.stringify(g)} for ${picks[k]}`));
});

test("materials: sugar cane takes the grass tint of its ground × REEDS_TEXTURE (the retail cane ÷ the plains grass tint, recomputed), the [entry, face code] nearest it (read once per plant cell, as the biomeTints rule reads the ground) — the plains cane ΔE76 31 → ≤ 5 off the game's, another ground's tint moves it; the other GROUND_TINTED plants keep the ground's tint", () => {
    const want = RETAIL_PLANTS.sugar_cane.mean.map((c, k) => c / rgb255(GRASS_TINT)[k]);
    REEDS_TEXTURE.forEach((x, k) => assert.ok(Math.abs(x - want[k]) < 0.002, `channel ${k}: ${x} for ${want[k].toFixed(4)}`));
    for (const [ground, tint] of [["plains", GRASS_TINT], ["swamp", SWAMP_TINT]]) {
        const w = plantWorld("reeds", { groundTint: tint });
        const on = shootPlant(w, true, undefined, { materials: true }), off = shootPlant(plantWorld("reeds", { groundTint: tint }), true);
        const pick = nearestMaterial(rgb255(tint).map((c, k) => c * REEDS_TEXTURE[k]), FLAG_FOLIAGE);
        assert.ok(on.px.every((p) => p.albedo === pick[0] && p.face === pick[1] && (p.flags & FLAG_FOLIAGE)), `${ground}: ${JSON.stringify(on.px[0])} for ${pick}`);
        assert.deepEqual(w.tintCalls, [{ x: 8, y: 63, z: 12 }], `${ground}: the ground read once`);
        assert.equal(on.res.stats.casts, off.res.stats.casts);
        if (ground === "plains") {
            const now = dE76(RETAIL_PLANTS.sugar_cane.mean, codeColor(developOne(on.res.words[0], LEAF_LIGHTS[0][2])));
            const before = dE76(RETAIL_PLANTS.sugar_cane.mean, codeColor(developOne(off.res.words[0], LEAF_LIGHTS[0][2], DEVELOP_V020)));
            assert.ok(now <= 5 && before > 30, `plains cane ΔE76 ${before.toFixed(1)} → ${now.toFixed(1)}`);
        }
    }
    const swamp = shootPlant(plantWorld("reeds", { groundTint: SWAMP_TINT }), true, undefined, { materials: true }).px[0];
    const plains = shootPlant(plantWorld("reeds"), true, undefined, { materials: true }).px[0];
    assert.notEqual(swamp.albedo, plains.albedo, "the ground's tint moves it");
    for (const id of ["tall_grass", "large_fern", "bush"]) {
        const w = plantWorld(id, { groundTint: SWAMP_TINT });
        assert.deepEqual(shootPlant(w, true, undefined, { materials: true }).res.words, shootPlant(plantWorld(id, { groundTint: SWAMP_TINT }), true).res.words, `${id}: the ground's tint either way`);
    }
});

test("materials: water — the plains tint's game colour (waterColor: WATER_HSV) lands in the retail game's water from above over 2 or more blocks (47–62, 91–106, 115–137); what lies under a water surface is its colour as develop would draw it in the open (texture, shade) mixed with that by surfaceMix (WATER_SURFACE_MIX 0.8 at the surface → 1 at WATER_DEPTH), stored as the nearest mixable entry with the water flag, the word then the surface's face code and light; the water itself the nearest entry to its colour; a tinting glass alone: the nearest [entry, code] to the texture × the glass; clear glass: the block's own word; an eye under water: 0.2.0's mix; off: 0.2.0's words", () => {
    const W = waterColor(rgb255(PLAINS_WATER_TINT));
    assert.ok(W[0] >= 47 && W[0] <= 62 && W[1] >= 91 && W[1] <= 106 && W[2] >= 115 && W[2] <= 137, `${W.map(Math.round)}`);
    assert.deepEqual(W.map(Math.round), [55, 103, 132], "the basin's fit (tests: the basin below)");
    assert.deepEqual([WATER_HSV.hue, WATER_HSV.sat, WATER_HSV.val, WATER_SURFACE_MIX, WATER_DEPTH], [-20.5, 0.665, 0.539, 0.8, 8]);
    assert.equal(surfaceMix(0), 0.8);
    assert.equal(surfaceMix(-1), 0.8);
    assert.ok(Math.abs(surfaceMix(4) - 0.9) < 1e-12);
    assert.equal(surfaceMix(8), 1);
    assert.equal(surfaceMix(30), 1);
    // a grey stays grey (no hue), black stays black
    assert.deepEqual(waterColor([100, 100, 100]).map(Math.round), [54, 54, 54]);
    assert.deepEqual(waterColor([0, 0, 0]), [0, 0, 0]);
    // a pond: a stone floor at y 60 (top 61), water y 61–63, the eye above looking (almost) straight down; light 15 above
    // the water, 13 in it — the word takes the surface's
    const lightFn = (/** @type {any} */ c) => (c.y >= 64 ? { L: 15, S: 15 } : { L: 13, S: 13 });
    const pond = (/** @type {string} */ floor, depth = 3) => {
        const w = createFakeWorld({ tints: { "minecraft:water": PLAINS_WATER_TINT, "minecraft:grass_block": GRASS_TINT }, lightFn });
        w.fill(-4, 64 - depth - 1, -4, 20, 64 - depth - 1, 20, floor).fill(-4, 64 - depth, -4, 20, 63, 20, "water");
        return w;
    };
    const p = { origin: v(8.37, 66.5, 8.43), yaw: 0, pitch: 89, w: 1, h: 1, vfov: 3 };
    for (const [floor, flags] of /** @type {[string, number][]} */ ([["stone", 0], ["sand", 0], ["grass_block", FLAG_FOLIAGE]])) {
        const on = unpackPixel(runCapture({ ...p, ...MAT_ON }, pond(floor)).words[0]), off = unpackPixel(runCapture({ ...p, ...MAT_OFF }, pond(floor)).words[0]);
        const stored = floor === "grass_block" ? tintEntryOf(rgb255(GRASS_TINT)) : /** @type {any} */ (blockColor(`minecraft:${floor}`)).albedo;
        const dw = 3 / Math.sin((89 * Math.PI) / 180);
        const tex = textureColor(stored, flags);
        const want = nearestGeneral(tex.map((c, k) => c + (W[k] - c) * surfaceMix(dw)));
        assert.deepEqual([on.albedo, on.flags, on.face, on.L, on.S], [want, flags | FLAG_WATER, FACE_UP, 15, 15], `${floor} under water: ${JSON.stringify(on)}`);
        assert.equal(off.L, 13, `${floor} off: the floor's light (0.2.0)`);
        assert.equal(off.albedo, nearestGeneral((floor === "grass_block" ? ALBEDO_V1[stored].map((c) => c * TINT_TEXTURE_V020) : ALBEDO_V1[stored]).map((c, k) => c + (rgb255(PLAINS_WATER_TINT)[k] - c) * waterMix(dw))), `${floor} off: 0.2.0's mix`);
    }
    // a wall under water seen from the side: its shade goes into its colour, the word takes the surface's code (Up)
    const wall = createFakeWorld({ tints: { "minecraft:water": PLAINS_WATER_TINT }, lightFn });
    wall.fill(-4, 59, -4, 20, 59, 20, "stone").fill(-4, 60, 12, 20, 63, 12, "white_wool").fill(-4, 60, -4, 20, 63, 11, "water");
    const pw = { origin: v(8.4, 66.5, 4.43), yaw: 0, pitch: 40, w: 1, h: 1, vfov: 3 };
    const ww = unpackPixel(runCapture({ ...pw, ...MAT_ON }, wall).words[0]);
    assert.ok(ww.face === FACE_UP && (ww.flags & FLAG_WATER), `a wool wall seen through water: ${JSON.stringify(ww)}`);
    // the water itself: no bottom within WATER_DEPTH
    const deep = unpackPixel(runCapture({ ...p, ...MAT_ON }, pond("stone", 12)).words[0]);
    assert.deepEqual([deep.albedo, deep.flags, deep.face, deep.L], [nearestGeneral(W), FLAG_WATER, FACE_UP, 15]);
    // a tinting glass over a stone floor, no water: the nearest [entry, code] to the stone's texture × the glass
    const RED = /** @type {any} */ (blockColor("minecraft:red_stained_glass"));
    const glassed = createFakeWorld();
    glassed.fill(-4, 60, -4, 20, 60, 20, "stone").fill(-4, 63, -4, 20, 63, 20, "red_stained_glass");
    const g = unpackPixel(runCapture({ ...p, ...MAT_ON }, glassed).words[0]);
    const gp = nearestMaterial(glassTint(textureColor(11, 0), [...ALBEDO_V1[RED.albedo]]), 0);
    assert.deepEqual([g.albedo, g.face, g.flags], [gp[0], gp[1], FLAG_GLASS]);
    // an emissive block (glowstone) behind the glass and under water: develop shades no emissive word, so neither does
    // the mix, and its pick keeps the face code 0
    const glow = createFakeWorld({ tints: { "minecraft:water": PLAINS_WATER_TINT } });
    glow.fill(-4, 60, -4, 20, 60, 20, "glowstone").fill(-4, 63, -4, 20, 63, 20, "red_stained_glass");
    const gg = unpackPixel(runCapture({ ...p, ...MAT_ON }, glow).words[0]);
    const ggp = nearestMaterial(glassTint(textureColor(2, FLAG_EMISSIVE), [...ALBEDO_V1[RED.albedo]]), FLAG_EMISSIVE);
    assert.deepEqual([gg.albedo, gg.face, ggp[1]], [ggp[0], 0, 0], "glowstone behind red glass");
    const wet = createFakeWorld({ tints: { "minecraft:water": PLAINS_WATER_TINT }, lightFn });
    wet.fill(-4, 60, -4, 20, 60, 20, "glowstone").fill(-4, 61, -4, 20, 63, 20, "water");
    const gw = unpackPixel(runCapture({ ...p, ...MAT_ON }, wet).words[0]);
    const dwg = 3 / Math.sin((89 * Math.PI) / 180);
    assert.equal(gw.albedo, nearestGeneral(textureColor(2, FLAG_EMISSIVE).map((c, k) => c + (W[k] - c) * surfaceMix(dwg))), "glowstone under water: unshaded");
    // clear glass: stone's own word (it has no materials entry), the glass flag — the same word with the rule off
    const clear = createFakeWorld();
    clear.fill(-4, 60, -4, 20, 60, 20, "stone").fill(-4, 63, -4, 20, 63, 20, "glass");
    assert.equal(runCapture({ ...p, ...MAT_ON }, clear).words[0], runCapture({ ...p, ...MAT_OFF }, clear).words[0]);
    // an eye under water: 0.2.0's words
    const under = pond("sand", 8);
    const q = { origin: v(8.37, 61.5, 8.43), yaw: 0, pitch: 60, w: 8, h: 6, vfov: 40, uw: true, waterTint: PLAINS_WATER_TINT };
    assert.deepEqual([...runCapture({ ...q, ...MAT_ON }, under).words], [...runCapture({ ...q, ...MAT_OFF }, under).words], "under water: as 0.2.0");
});

test("materials: the calibration's basin in a fake world, seen from its four views (45° and 70° down, from the south and the north; 80×60) — the 13 compartments' mean developed colour comes from ΔE76 24.4 off the retail game's (0.2.0) to 5.5 (each compartment better, none over 12)", () => {
    const world = /** @type {any} */ (createFakeWorld({
        tints: { "minecraft:water": PLAINS_WATER_TINT, "minecraft:grass_block": GRASS_TINT },
        lightFn: (/** @type {any} */ c) => (world.get(Math.floor(c.x), Math.floor(c.y), Math.floor(c.z)) === "minecraft:water" ? { L: 15 - Math.min(2, -55 - Math.floor(c.y)), S: 15 - Math.min(2, -55 - Math.floor(c.y)) } : { L: 15, S: 15 }),
    }));
    world.fill(-330, -61, -230, -260, -61, -130, "grass_block");
    world.fill(-301, -60, -201, -291, -56, -159, "stone");
    for (const b of Object.values(RETAIL_BASIN)) {
        world.fill(b.x[0], b.y, b.z[0], b.x[1], b.y, b.z[1], b.floor);
        world.fill(b.x[0], b.y + 1, b.z[0], b.x[1], -56, b.z[1], "water");
    }
    /** per compartment the pixels whose first water hit lies on its surface (the inner quarter of a block from its edges kept out) */
    const sums = { on: /** @type {Record<string, number[]>} */ ({}), off: /** @type {Record<string, number[]>} */ ({}) };
    for (const view of RETAIL_BASIN_VIEWS) {
        const params = { origin: v(view.eye[0], view.eye[1], view.eye[2]), yaw: view.yaw, pitch: view.pitch, w: 80, h: 60, vfov: 60, maxReach: 64 };
        const cam = rayCamera(basisFromRotation(view.yaw, view.pitch), 80, 60, 60);
        for (const [tag, rules] of /** @type {[string, any][]} */ ([["on", MAT_ON], ["off", MAT_OFF]])) {
            const res = runCapture({ ...params, ...rules }, world);
            const hd = { w: 80, h: 60, dim: "minecraft:overworld", tod: 6000, wx: "clear", yaw: view.yaw, pitch: view.pitch, vfov: 60 };
            const codes = develop(res.words, hd, "color", tag === "on" ? undefined : DEVELOP_V020);
            for (let k = 0; k < codes.length; k++) {
                const d = rayDir(cam, k % 80, Math.floor(k / 80));
                if (d.y >= 0) continue;
                const t = (-55 - view.eye[1]) / d.y, x = view.eye[0] + d.x * t, z = view.eye[2] + d.z * t;
                for (const [key, b] of Object.entries(RETAIL_BASIN)) {
                    if (x < b.x[0] + 0.25 || x > b.x[1] + 0.75 || z < b.z[0] + 0.25 || z > b.z[1] + 0.75) continue;
                    const c = codeColor(codes[k]), e = (sums[tag][key] ??= [0, 0, 0, 0]);
                    e[0] += c[0]; e[1] += c[1]; e[2] += c[2]; e[3]++;
                }
            }
        }
    }
    const dOf = (/** @type {number[]} */ e, /** @type {string} */ key) => dE76(RETAIL_WATER[key], [e[0] / e[3], e[1] / e[3], e[2] / e[3]]);
    const on = [], off = [];
    for (const key of Object.keys(RETAIL_WATER)) {
        assert.ok(sums.on[key]?.[3] > 20 && sums.off[key]?.[3] > 20, `${key}: seen`);
        const a = dOf(sums.off[key], key), b = dOf(sums.on[key], key);
        off.push(a);
        on.push(b);
        assert.ok(b < a && b <= 12, `${key}: ΔE76 ${a.toFixed(1)} → ${b.toFixed(1)}`);
    }
    assert.ok(Math.abs(mean(off) - 24.4) < 0.05 && Math.abs(mean(on) - 5.47) < 0.05, `ΔE76 ${mean(off).toFixed(2)} → ${mean(on).toFixed(2)}`);
});

test("materials: in a whole scene only the pixels of what the rule names change — its blocks (MATERIAL_BLOCKS, SAND_FACE_IDS), flowers and plants (PLANT_COLORS, sugar cane), leaves (the tinted kinds, LEAF_COLORS, the azaleas' GREEN_LEAVES) and what lies under water or behind a tinting glass — the same rays, the same header counters", () => {
    const w = /** @type {any} */ (plantWorld("stone"));
    w.fill(0, 64, 22, 16, 69, 22, "stone");
    const row = ["brick_block", "hay_block", "sand", "red_sand", "white_wool", "oak_planks", "grass_block", "diorite", "netherrack", "iron_block"];
    row.forEach((id, k) => w.fill(k + 1, 64, 18, k + 1, 65, 18, id));
    const plants = ["poppy", "dandelion", "allium", "red_tulip", "oxeye_daisy", "short_grass", "deadbush", "sweet_berry_bush"];
    plants.forEach((id, k) => w.set(k + 2, 64, 15, id));
    w.set(12, 64, 15, "lilac").set(12, 65, 15, "lilac");
    ["oak_leaves", "birch_leaves", "spruce_leaves", "cherry_leaves", "pale_oak_leaves", "azalea_leaves"].forEach((id, k) => w.fill(k * 2, 67, 20, k * 2 + 1, 68, 20, id));
    w.fill(13, 63, 12, 15, 63, 14, "water");
    w.set(13, 64, 12, "reeds").set(13, 65, 12, "reeds");
    w.fill(-2, 64, 13, 0, 66, 13, "red_stained_glass");
    const tints = { "minecraft:water": PLAINS_WATER_TINT };
    w.mapColor = (/** @type {any} */ hit) => (/** @type {any} */ (tints))[hit.block.typeId] ?? (hit.block.typeId === "minecraft:grass_block" ? GRASS_TINT : hit.block.typeId === "minecraft:oak_leaves" ? OAK_TINT : hit.block.typeId === "minecraft:birch_leaves" ? BIRCH_TINT : hit.block.typeId === "minecraft:spruce_leaves" ? SPRUCE_TINT : undefined);
    const p = { origin: v(8.37, 66.62, 4.43), yaw: 5, pitch: 18, w: 64, h: 48, vfov: 60 };
    /** the capture and every pixel's final hit and whether it passed water or glass */
    const run = (/** @type {any} */ rules) => {
        const job = createCapture({ ...p, ...rules }, w), info = /** @type {any[]} */ ([]);
        const cast = w.getBlockFromRay;
        let seen = /** @type {any[]} */ ([]);
        w.getBlockFromRay = (/** @type {any} */ o, /** @type {any} */ d, /** @type {any} */ op) => { const h = cast(o, d, op); if (h) seen.push(h.block.typeId); return h; };
        while (!captureDone(job)) { seen = []; const k = job.next; stepCapture(job, 1); info[k] = seen; }
        w.getBlockFromRay = cast;
        return { res: captureResult(job), info };
    };
    const off = run(MAT_OFF), on = run(MAT_ON);
    assert.deepEqual([on.res.stats.casts, on.res.top, on.res.mobs], [off.res.stats.casts, off.res.top, off.res.mobs], "the same rays and counters");
    // one light read (or cache hit) per pixel either way: a word under water takes its surface's light instead of its own
    const lightCalls = (/** @type {any} */ r) => r.res.stats.lightReads + r.res.stats.lightHits;
    assert.equal(lightCalls(on), lightCalls(off), "the same number of light reads");
    const named = new Set([...Object.keys(MATERIAL_BLOCKS), ...SAND_FACE_IDS, ...Object.keys(PLANT_COLORS), ...Object.keys(LEAF_COLORS), ...Object.keys(LEAF_TEXTURE), ...Object.keys(GREEN_LEAVES), "reeds"].map((id) => `minecraft:${id}`));
    let changed = 0;
    const why = /** @type {Record<string, number>} */ ({});
    for (let k = 0; k < on.res.words.length; k++) {
        if (on.res.words[k] === off.res.words[k]) continue;
        changed++;
        const hits = on.info[k], last = hits[hits.length - 1];
        const layered = hits.includes("minecraft:water") || hits.includes("minecraft:red_stained_glass");
        assert.ok(named.has(last) || layered, `pixel ${k}: ${hits.join(" → ")} changed`);
        const tag = layered ? "under water or glass" : last.slice(10);
        why[tag] = (why[tag] ?? 0) + 1;
    }
    // (sand changes only on an east or west face — none in this view: its faces test above)
    for (const id of ["brick_block", "hay_block", "white_wool", "grass_block", "allium", "lilac", "reeds", "oak_leaves", "birch_leaves", "spruce_leaves", "cherry_leaves", "pale_oak_leaves", "azalea_leaves", "under water or glass"]) assert.ok((why[id] ?? 0) > 5, `${id} changed: ${JSON.stringify(why)}`);
    assert.ok(!why.oak_planks && !why.red_sand && !why.stone, `untouched: ${JSON.stringify(why)}`);
    assert.ok(changed > 300, `${changed} pixels changed`);
});

/** A 1×1 capture whose one ray runs from `eye` through `at` (the camera's forward), with `params`; its word and ray. */
function shootRay(/** @type {any} */ world, /** @type {any} */ eye, /** @type {any} */ at, /** @type {any} */ params) {
    const { yaw, pitch } = aimAt(eye, at);
    const p = { origin: eye, yaw, pitch, w: 1, h: 1, vfov: 3, ...params };
    const d = rayDir(rayCamera(basisFromRotation(yaw, pitch), 1, 1, 3), 0, 0);
    return { word: runCapture(p, world).words[0], d };
}
/** The face code of a Direction name. @param {string} f */
const codeOfFace = (f) => (f === "Up" ? FACE_UP : f === "Down" ? FACE_DOWN : f === "North" || f === "South" ? FACE_NS : FACE_EW);

test("materials: behind one tinting glass two faces of one block each take their own face's pick — the glass picks are kept per job by the word, its flags AND its face code (a key without the face gave the second face the first one's)", () => {
    const world = createFakeWorld();
    // a stone block under a red glass roof, seen from the north above: its top and its north face through the glass
    world.fill(-4, 63, -4, 20, 63, 24, "grass_block").set(8, 64, 12, "stone").fill(-4, 67, -4, 20, 67, 24, "red_stained_glass");
    const eye = v(8.47, 69.4, 9.3);
    const p = { origin: eye, ...aimAt(eye, v(8.5, 64.6, 12.2)), w: 24, h: 24, vfov: 24, ...MAT_ON };
    const { res, face } = struckFaces(world, p, "minecraft:stone");
    const red = [...ALBEDO_V1[/** @type {any} */ (blockColor("minecraft:red_stained_glass")).albedo]];
    const want = (/** @type {number} */ fc) => nearestMaterial(glassTint(developedAt(11, fc, 0), red), 0);
    assert.notDeepEqual(want(FACE_UP), want(FACE_NS), "the two faces pick apart");
    const count = { Up: 0, North: 0 };
    for (let k = 0; k < res.words.length; k++) {
        const f = face[k];
        if (f === null) continue;
        const px = unpackPixel(res.words[k]);
        assert.deepEqual([f, px.albedo, px.face, px.flags], [f, ...want(codeOfFace(f)), FLAG_GLASS], `pixel ${k}: its ${f} face's pick behind the glass`);
        /** @type {any} */ (count)[f]++;
    }
    assert.ok(count.Up >= 20 && count.North >= 20, JSON.stringify(count));
});

test("materials: an entity seen through a tinting glass or under a water surface is stored as develop draws an ENTITY — its own colour × 0.2.0's face shades (FACE_SHADE_V020), never a block's MAP_TEXTURE or shades: a yellow sheep under an orange glass roof develops near the glass-tinted wool, not lemon yellow (the block choice, entry 18: ΔE76 36); every dye, struck on its top, a north/south and an east/west face", () => {
    const orange = [...ALBEDO_V1[/** @type {any} */ (blockColor("minecraft:orange_stained_glass")).albedo]];
    const W = waterColor(rgb255(PLAINS_WATER_TINT));
    const box = (/** @type {number} */ y) => ({ min: v(8.05, y, 8.05), max: v(8.95, y + 1.3, 8.95) });
    /** develop's colour of an entity word at full light, on the levels */
    const developedEntity = (/** @type {number} */ a, /** @type {number} */ fc) => onLevels(ALBEDO_V1[a].map((c) => c * FACE_SHADE_V020[fc]));
    // the entity candidates recomputed: every entry a word may take × 0.2.0's face shades, the rule's score
    const cands = MAT_ENTRIES.flatMap((a) => [0, 1, 2, 3].map((code) => /** @type {[number, number, number[]]} */ ([a, code, ALBEDO_V1[a].map((c) => c * FACE_SHADE_V020[code])])));
    const entityPick = (/** @type {number[]} */ t) => {
        let best = /** @type {number[] | null} */ (null), bs = Infinity;
        for (const [a, code, c] of cands) { const sc = choiceScore(t, c); if (sc < bs - 1e-9) { bs = sc; best = [a, code]; } }
        return best;
    };
    // behind the glass: a roof over it (its top), a wall north of it (its north face), a wall east of it (its east face)
    const glassed = createFakeWorld();
    glassed.fill(-4, 63, -4, 20, 63, 20, "grass_block").fill(-4, 67, -4, 20, 67, 20, "orange_stained_glass")
        .fill(-4, 64, 6, 20, 66, 6, "orange_stained_glass").fill(11, 64, -4, 11, 66, 20, "orange_stained_glass");
    const glassShots = [["Up", v(8.47, 69.5, 8.43), v(8.5, 65.3, 8.5)], ["North", v(8.5, 65.5, 3.5), v(8.5, 64.65, 8.05)], ["East", v(13.5, 65.5, 8.5), v(8.95, 64.65, 8.5)]];
    // under water: a pool (water y 60–63) over stone, the sheep inside it, the eye in the air
    const pool = createFakeWorld({ tints: { "minecraft:water": PLAINS_WATER_TINT } });
    pool.fill(-4, 59, -4, 20, 59, 20, "stone").fill(-4, 60, -4, 20, 63, 20, "water");
    const waterShots = [["Up", v(8.47, 66.5, 8.43), v(8.5, 62.3, 8.5)], ["North", v(8.5, 66.5, 4.5), v(8.5, 61.65, 8.05)], ["East", v(12.5, 66.5, 8.5), v(8.95, 61.65, 8.5)]];
    let blockApart = 0, shadeApart = 0;
    for (let dye = 0; dye < 16; dye++) {
        const albedo = 160 + dye;
        for (const [name, eye, at] of glassShots) {
            const sheep = { typeId: "minecraft:sheep", color: dye, center: v(8.5, 64.65, 8.5), extent: v(0.45, 0.65, 0.45) };
            const { word, d } = shootRay(glassed, eye, at, { ...MAT_ON, entities: [sheep] });
            const hit = rayBox(/** @type {any} */ (eye), d, box(64).min, box(64).max);
            assert.equal(hit?.face, name, `dye ${dye}: the ray strikes its ${name} face`);
            const fc = codeOfFace(/** @type {string} */ (name));
            const target = glassTint(ALBEDO_V1[albedo].map((c) => c * FACE_SHADE_V020[fc]), orange);
            const want = nearestMaterial(target, 0, -1, true), asBlock = nearestMaterial(glassTint(ALBEDO_V1[albedo].map((c) => c * FACE_SHADE[fc]), orange), 0);
            assert.deepEqual(want, entityPick(target), `dye ${dye} ${name}: the entity candidates recomputed`);
            const px = unpackPixel(word);
            assert.deepEqual([px.kind, px.albedo, px.face, px.flags], [KIND_ENTITY, want[0], want[1], FLAG_GLASS], `dye ${dye} ${name} behind the glass`);
            // develop draws it as it was chosen: the entity candidate's own colour
            assert.deepEqual(codeColor(developOne(word, { tod: 6000, wx: "clear" })), developedEntity(want[0], want[1]), `dye ${dye} ${name}: developed as picked`);
            if (`${want}` !== `${asBlock}`) blockApart++;
            if (dye === 4 && name === "Up") {
                const now = dE76(target, codeColor(developOne(word, { tod: 6000, wx: "clear" }))), wrong = dE76(target, developedEntity(asBlock[0], asBlock[1]));
                assert.ok(now < 12 && wrong > 30, `the yellow sheep under orange glass: ΔE76 ${now.toFixed(1)}, the block choice ${wrong.toFixed(1)}`);
            }
        }
        for (const [name, eye, at] of waterShots) {
            const sheep = { typeId: "minecraft:sheep", color: dye, center: v(8.5, 61.65, 8.5), extent: v(0.45, 0.65, 0.45) };
            const { word, d } = shootRay(pool, eye, at, { ...MAT_ON, entities: [sheep] });
            const hit = /** @type {any} */ (rayBox(/** @type {any} */ (eye), d, box(61).min, box(61).max));
            assert.equal(hit?.face, name, `dye ${dye}: under water its ${name} face`);
            const fc = codeOfFace(/** @type {string} */ (name)), dw = hit.t - (64 - /** @type {any} */ (eye).y) / d.y;
            const mixed = (/** @type {readonly number[]} */ shade) => nearestGeneral(ALBEDO_V1[albedo].map((c, k) => c * shade[fc] + (W[k] - c * shade[fc]) * surfaceMix(dw)));
            const px = unpackPixel(word);
            assert.deepEqual([px.kind, px.albedo, px.face, px.flags, px.L], [KIND_ENTITY, mixed(FACE_SHADE_V020), FACE_UP, FLAG_WATER, 15], `dye ${dye} ${name} under water`);
            if (mixed(FACE_SHADE_V020) !== mixed(FACE_SHADE)) shadeApart++;
        }
    }
    // the test can tell: the block's candidates (or shades) would have chosen otherwise
    assert.ok(blockApart >= 10 && shadeApart >= 1, `block choices apart behind the glass ${blockApart}, block shades apart under water ${shadeApart}`);
    // a block and an entity of one albedo behind the same glass in ONE picture — brown wool (MATERIAL_BLOCKS 172) and a
    // brown sheep (dye 12: 172) under the orange roof, seen from above: each its own kind's pick (the job keeps glass picks
    // per kind of word)
    const pair = createFakeWorld();
    pair.fill(-4, 63, -4, 20, 63, 20, "grass_block").fill(-4, 67, -4, 20, 67, 20, "orange_stained_glass").set(6, 64, 8, "brown_wool");
    const brown = { typeId: "minecraft:sheep", color: 12, center: v(8.6, 64.65, 8.5), extent: v(0.45, 0.65, 0.45) };
    const eyeP = v(7.6, 70, 8.5), pp = { origin: eyeP, yaw: 0, pitch: 89, w: 24, h: 24, vfov: 40, ...MAT_ON, entities: [brown] };
    const { res, face } = struckFaces(pair, pp, "minecraft:brown_wool");
    const cam = rayCamera(basisFromRotation(pp.yaw, pp.pitch), pp.w, pp.h, pp.vfov), sb = { min: v(8.15, 64, 8.05), max: v(9.05, 65.3, 8.95) };
    const blockPick = (/** @type {number} */ fc) => nearestMaterial(glassTint(textureColor(172, 0).map((c) => c * FACE_SHADE[fc]), orange), 0);
    const sheepPick = (/** @type {number} */ fc) => nearestMaterial(glassTint(ALBEDO_V1[172].map((c) => c * FACE_SHADE_V020[fc]), orange), 0, -1, true);
    assert.notDeepEqual(blockPick(FACE_UP), sheepPick(FACE_UP), "one albedo, two kinds: two picks");
    let wool = 0, woolSheep = 0;
    for (let k = 0; k < res.words.length; k++) {
        const px = unpackPixel(res.words[k]);
        if (px.kind === KIND_ENTITY) {
            const hit = /** @type {any} */ (rayBox(eyeP, rayDir(cam, k % pp.w, Math.floor(k / pp.w)), sb.min, sb.max));
            assert.deepEqual([px.albedo, px.face], sheepPick(codeOfFace(hit.face)), `pixel ${k}: the brown sheep's ${hit.face} face`);
            woolSheep++;
        } else if (face[k] !== null) {
            assert.deepEqual([px.albedo, px.face], blockPick(codeOfFace(/** @type {string} */ (face[k]))), `pixel ${k}: the brown wool's ${face[k]} face`);
            wool++;
        }
    }
    assert.ok(wool >= 20 && woolSheep >= 20, `wool ${wool}, sheep ${woolSheep} pixels`);
});

test("materials: an emissive block (glowstone) struck on a SIDE face behind a tinting glass or under a water surface is mixed unshaded — develop draws an emissive word without light or shade — and its glass pick keeps the face code 0", () => {
    const glow = /** @type {any} */ (blockColor("minecraft:glowstone")).albedo, tex = textureColor(glow, FLAG_EMISSIVE);
    const red = [...ALBEDO_V1[/** @type {any} */ (blockColor("minecraft:red_stained_glass")).albedo]];
    // behind a red glass wall east of it, struck on its east face
    const glassed = createFakeWorld();
    glassed.fill(-4, 63, -4, 20, 63, 20, "grass_block").set(8, 64, 8, "glowstone").fill(11, 64, -4, 11, 66, 20, "red_stained_glass");
    const g = unpackPixel(shootRay(glassed, v(13.5, 64.5, 8.5), v(9, 64.5, 8.5), MAT_ON).word);
    const want = nearestMaterial(glassTint(tex, red), FLAG_EMISSIVE), shaded = nearestMaterial(glassTint(tex.map((c) => c * FACE_SHADE[FACE_EW]), red), FLAG_EMISSIVE);
    assert.notDeepEqual(want, shaded, "a shaded mix would pick otherwise");
    assert.deepEqual([g.albedo, g.face, g.flags], [want[0], 0, FLAG_EMISSIVE | FLAG_GLASS], "glowstone's east face behind red glass");
    // in a pool, struck on its east face under the surface
    const pool = createFakeWorld({ tints: { "minecraft:water": PLAINS_WATER_TINT } });
    pool.fill(-4, 59, -4, 20, 59, 20, "stone").fill(-4, 60, -4, 20, 63, 20, "water").set(8, 60, 8, "glowstone");
    const eye = v(12.5, 66.5, 8.5);
    const { word, d } = shootRay(pool, eye, v(9, 60.5, 8.5), MAT_ON);
    const W = waterColor(rgb255(PLAINS_WATER_TINT)), dw = (9 - eye.x) / d.x - (64 - eye.y) / d.y;
    const mixed = (/** @type {number} */ k) => nearestGeneral(tex.map((c, q) => c * k + (W[q] - c * k) * surfaceMix(dw)));
    assert.notEqual(mixed(1), mixed(FACE_SHADE[FACE_EW]), "a shaded mix would differ");
    const w = unpackPixel(word);
    assert.deepEqual([w.albedo, w.flags & FLAG_WATER, w.face], [mixed(1), FLAG_WATER, FACE_UP], "glowstone's east face under water: unshaded");
});

test("materials: nearestMaterial never answers a reserved entry (62–63, black like NONE) — not for black or near-black targets, not for any entry's own colour, for block or entity words, with or without a green light; warmMaterials builds the tables without changing a pick", () => {
    const before = nearestMaterial([90, 120, 40], FLAG_FOLIAGE, (4 << 4) | 4);
    warmMaterials();
    assert.deepEqual(nearestMaterial([90, 120, 40], FLAG_FOLIAGE, (4 << 4) | 4), before);
    const okEntry = (/** @type {number} */ a) => a >= 1 && a <= 223 && a !== 62 && a !== 63;
    const bad = [];
    for (const entity of [false, true]) for (const flags of [0, FLAG_FOLIAGE, FLAG_EMISSIVE]) {
        for (let g = 0; g <= 8; g++) if (!okEntry(nearestMaterial([g, g, g], flags, -1, entity)[0])) bad.push(`grey ${g} flags ${flags} entity ${entity}`);
        for (let e = 0; e < 256; e++) if (!okEntry(nearestMaterial(ALBEDO_V1[e], flags, -1, entity)[0])) bad.push(`entry ${e} flags ${flags} entity ${entity}`);
    }
    for (const [L, S] of ALL_LIGHTS) if (!okEntry(nearestMaterial([0, 0, 0], FLAG_FOLIAGE, (L << 4) | S)[0])) bad.push(`black green at ${L}/${S}`);
    assert.deepEqual(bad, []);
    // an emissive word is drawn unlit: green at full light is green at any light it stores
    let lit = 0;
    for (let g = 40; g <= 220; g += 20) for (const r of [20, 60, 100]) {
        const c = [r, g, 30];
        for (const [L, S] of ALL_LIGHTS) assert.deepEqual(nearestMaterial(c, FLAG_EMISSIVE, (L << 4) | S), nearestMaterial(c, FLAG_EMISSIVE, FULL_LIGHT), `${c} at ${L}/${S}`);
        if (`${nearestMaterial(c, FLAG_FOLIAGE, (4 << 4) | 4)}` !== `${nearestMaterial(c, FLAG_FOLIAGE, FULL_LIGHT)}`) lit++;
    }
    assert.ok(lit > 0, "a lit word's green does depend on the light");
    assert.deepEqual(nearestMaterial([0, 0, 0], 0), [29, 3], "black: the black wool's darkest face, not the reserved black");
});

test("materials: the rule is OFF for an eye under water (the probe path: no shutter is raised in water, F116) — every word of that frame is 0.2.0's: blocks the rule names (wool, bricks, sand), a flower, tinted and untinted leaves, a dyed sheep, the water; a dry eye over the same pool sees the rule's colours", () => {
    const world = createFakeWorld({ tints: { "minecraft:water": PLAINS_WATER_TINT, "minecraft:oak_leaves": OAK_TINT, "minecraft:grass_block": GRASS_TINT } });
    world.fill(-4, 57, -4, 20, 57, 24, "sand").fill(-4, 58, -4, 20, 65, 24, "water");
    world.fill(4, 58, 12, 4, 60, 12, "white_wool").fill(6, 58, 12, 6, 60, 12, "brick_block").set(8, 58, 10, "poppy")
        .fill(10, 58, 12, 11, 59, 12, "oak_leaves").fill(12, 58, 12, 12, 59, 12, "cherry_leaves").fill(3, 58, 16, 13, 62, 16, "stone");
    const sheep = { typeId: "minecraft:sheep", color: 4, center: v(9.5, 58.65, 13.5), extent: v(0.45, 0.65, 0.45) };
    const under = { origin: v(8.37, 61.1, 4.4), yaw: 0, pitch: 18, w: 48, h: 36, vfov: 60, uw: true, waterTint: PLAINS_WATER_TINT, entities: [sheep] };
    const on = runCapture({ ...under, ...MAT_ON }, world), off = runCapture({ ...under, ...MAT_OFF }, world);
    assert.deepEqual([...on.words], [...off.words], "under water: 0.2.0's words");
    const shown = new Set([...on.words].map((x) => unpackPixel(x).kind));
    assert.ok(shown.has(KIND_ENTITY) && shown.has(KIND_BLOCK), "the sheep and the blocks are in the picture");
    // the same pool from the air: the rule's colours
    const dry = { origin: v(8.37, 68.6, 4.4), yaw: 0, pitch: 38, w: 48, h: 36, vfov: 60, entities: [sheep] };
    const a = runCapture({ ...dry, ...MAT_ON }, world).words, b = runCapture({ ...dry, ...MAT_OFF }, world).words;
    let differ = 0;
    for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) differ++;
    assert.ok(differ > 300, `from the air ${differ} pixels differ`);
});
