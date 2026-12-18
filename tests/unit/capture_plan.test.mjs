// src/behavior_pack/scripts/core/capture_plan.js — run: node --test tests/unit/capture_plan.test.mjs
// Against the voxel fake world of tests/unit/fakeworld.mjs (F23 ray rules emulated there).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    createCapture, stepCapture, captureDone, captureProgress, captureResult, runCapture,
    nearestGeneral, glassTint, waterMix, glassFamily, isFoliage, blockHeat, isBars, nameHash, armorMaterial,
    entityAlbedo, entityHeat, MID_GREY, MAX_HOPS, WATER_DEPTH, SKY_MIN_DY, EXIT_STEP, TOP_BLOCKS, PLAYER_MIN_PX,
    GLASS_DARKEN, WATER_MIX_MIN, FOLIAGE_RULES, castSteps, OWN_BLOCK_COLORS,
} from "../../src/behavior_pack/scripts/core/capture_plan.js";
import { basisFromView, basisFromRotation, rayCamera, rayDir, normalize } from "../../src/behavior_pack/scripts/core/raymath.js";
import { reach, chunkCache } from "../../src/behavior_pack/scripts/core/reach.js";
import {
    unpackPixel, depthCode, hazeWord, SKY_WORD, KIND_SKY, KIND_HAZE, KIND_BLOCK, KIND_ENTITY, FACE_UP, FACE_NS, FACE_EW, FACE_DOWN,
    FLAG_WATER, FLAG_GLASS, FLAG_EMISSIVE, FLAG_FOLIAGE, HEAT_COLD, HEAT_AMBIENT, HEAT_ORGANIC, HEAT_BODY, HEAT_LIGHT,
    HEAT_HOT,
} from "../../src/behavior_pack/scripts/core/pixel.js";
import { blockColor, blockIdsV1 } from "../../src/behavior_pack/scripts/data/block_colors_v1.js";
import { ALBEDO_V1, nearestAlbedo } from "../../src/behavior_pack/scripts/data/albedo_v1.js";
import {
    entityColor, ALBEDO_DYE_START, ALBEDO_ARMOR, ALBEDO_PLAYER_START, ALBEDO_PLAYER_COUNT, DEFAULT_ENTITY_COLOR, HEAT_WORD,
    entityIdsV1, engineEntityIdsV1, ALBEDO_MOB_START, MOB_COLOR_KEYS,
} from "../../src/behavior_pack/scripts/data/entity_colors_v1.js";
import { createFakeWorld } from "./fakeworld.mjs";

const v = (x, y, z) => ({ x, y, z });
const EYE = v(8.37, 70.41, 8.43); // off-centre so no ray meets a cell edge exactly
const SOUTH = v(0, 0, 1);
const WATER_TINT = { red: 0.25, green: 0.46, blue: 0.89 };
const WATER_RGB = [0.25 * 255, 0.46 * 255, 0.89 * 255];
const near = (a, b, e = 1e-9, msg = "") => assert.ok(Math.abs(a - b) <= e, `${msg} ${a} ≉ ${b}`);
const rgbDist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mixRgb = (a, b, k) => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * k);

/** One ray: a 1×1 capture whose only pixel looks along dir. */
function shoot(world, origin, dir, extra = {}) {
    const before = world.calls.casts.length;
    const res = runCapture({ origin, basis: basisFromView(dir), w: 1, h: 1, vfov: 70, ...extra }, world);
    return { ...res, word: res.words[0], px: unpackPixel(res.words[0]), casts: world.calls.casts.slice(before) };
}

/** The picture's rays (the same raymath the core uses), for expectations. */
function rays(params) {
    const basis = params.basis ?? basisFromRotation(params.yaw ?? 0, params.pitch ?? 0);
    const cam = rayCamera(basis, params.w, params.h, params.vfov);
    const out = [];
    for (let j = 0; j < params.h; j++) for (let i = 0; i < params.w; i++) out.push(rayDir(cam, i, j));
    return out;
}

const along3 = (o, d, t) => v(o.x + d.x * t, o.y + d.y * t, o.z + d.z * t);
const nearVec = (a, b, e = 1e-9) => { near(a.x, b.x, e, "x"); near(a.y, b.y, e, "y"); near(a.z, b.z, e, "z"); };

/** Hit of a ray with the plane z = zp (the ray is assumed to point +z). */
const onPlaneZ = (o, d, zp) => { const t = (zp - o.z) / d.z; return { t, p: v(o.x + d.x * t, o.y + d.y * t, o.z + d.z * t) }; };

/** A loaded-chunk test like the core's for the fake world. */
const loadedFn = (world) => chunkCache((cx, cz) => world.loadedAt(cx * 16 + 8, cz * 16 + 8));

const wallZ = (world, z, id, x0 = -40, x1 = 56, y0 = 40, y1 = 100) => world.fill(x0, y0, z, x1, y1, z, id);

// ── Helpers and table rules ───────────────────────────────────────────────────

test("constants: at most 4 casts per pixel, water re-cast 8 blocks, sky above dy 0.05, 0.01 exit step", () => {
    assert.equal(MAX_HOPS, 4);
    assert.equal(WATER_DEPTH, 8);
    assert.equal(SKY_MIN_DY, 0.05);
    assert.equal(EXIT_STEP, 0.01);
    assert.equal(TOP_BLOCKS, 6);
    assert.equal(PLAYER_MIN_PX, 4);
});

test("glassFamily: every glass-kind id but the bars (iron and copper bars are a solid hit)", () => {
    const fam = glassFamily();
    for (const id of ["glass", "glass_pane", "tinted_glass", "red_stained_glass", "red_stained_glass_pane", "black_stained_glass", "ice", "hard_glass"]) {
        assert.ok(fam.includes(`minecraft:${id}`), id);
    }
    for (const id of ["iron_bars", "copper_bars", "waxed_oxidized_copper_bars", "stone", "barrier"]) assert.ok(!fam.includes(`minecraft:${id}`), id);
    for (const id of fam) assert.equal(blockColor(id)?.kind, "glass", id);
    assert.ok(isBars("minecraft:iron_bars") && isBars("minecraft:weathered_copper_bars") && !isBars("minecraft:glass_pane"));
    assert.equal(new Set(fam).size, fam.length);
    assert.ok(Object.isFrozen(fam));
});

test("isFoliage and blockHeat follow the table: plants organic, lava/fire hot, other hot blocks light, ice and snow cold", () => {
    const e = (id) => blockColor(`minecraft:${id}`);
    const fol = (id) => isFoliage(`minecraft:${id}`);
    for (const id of ["oak_leaves", "spruce_leaves", "poppy", "short_grass", "grass_block", "vine", "cactus", "fern"]) assert.ok(fol(id), id);
    for (const id of ["rail", "stone", "slime", "torch", "brain_coral", "kelp"]) assert.ok(!fol(id), id);
    const heat = (id) => blockHeat(`minecraft:${id}`, e(id));
    for (const id of ["lava", "flowing_lava", "fire", "soul_fire", "magma", "campfire"]) assert.equal(heat(id), HEAT_HOT, id);
    for (const id of ["torch", "glowstone", "lit_furnace", "glow_lichen", "sea_lantern"]) assert.equal(heat(id), HEAT_LIGHT, id);
    for (const id of ["ice", "packed_ice", "blue_ice", "snow", "snow_layer", "powder_snow"]) assert.equal(heat(id), HEAT_COLD, id);
    for (const id of ["oak_leaves", "poppy", "grass_block"]) assert.equal(heat(id), HEAT_ORGANIC, id);
    for (const id of ["stone", "sand", "water", "glass"]) assert.equal(heat(id), HEAT_AMBIENT, id);
    assert.equal(blockHeat("custom:thing", undefined), HEAT_AMBIENT);
    assert.equal(isFoliage("custom:leaves"), false, "custom blocks are never foliage");
    assert.equal(isFoliage("cherry_leaves"), false, "the namespace is required");
});

test("foliage is decided by id: leaves, saplings, moss and Nether plants in any map colour are organic foliage", () => {
    const fol = (id) => isFoliage(`minecraft:${id}`);
    const heat = (id) => blockHeat(`minecraft:${id}`, blockColor(`minecraft:${id}`));
    // every one of these has a map colour other than PLANT (7) and no foliage tint
    const plants = ["cherry_leaves", "pale_oak_leaves", "orange_poplar_leaves", "red_poplar_leaves", "yellow_poplar_leaves",
        "cherry_sapling", "pale_oak_sapling", "bamboo_sapling", "moss_block", "moss_carpet", "pale_moss_block", "pale_moss_carpet",
        "pale_hanging_moss", "crimson_fungus", "warped_fungus", "crimson_roots", "warped_roots", "nether_sprouts", "weeping_vines",
        "twisting_vines", "nether_wart", "nether_wart_block", "warped_wart_block", "short_dry_grass", "tall_dry_grass",
        "leaf_litter", "open_eyeblossom", "closed_eyeblossom", "chorus_plant", "brown_mushroom", "red_mushroom_block"];
    for (const id of plants) {
        const entry = blockColor(`minecraft:${id}`);
        assert.ok(entry, id);
        assert.ok(entry.albedo !== 7 && entry.biome === undefined, `${id} is not foliage by its colour`);
        assert.ok(fol(id), id);
        assert.equal(heat(id), HEAT_ORGANIC, id);
    }
    // every leaves and sapling id of the table, whatever its colour
    const ids = blockIdsV1();
    const leaves = ids.filter((id) => /_leaves(_flowered)?$/.test(id) || id.endsWith("_sapling"));
    assert.ok(leaves.length >= 20, `${leaves.length} leaves and saplings`);
    for (const id of leaves) assert.ok(isFoliage(id), id);
    // every PLANT-colour (7) block stays foliage
    for (const id of ids) if (blockColor(id).albedo === 7) assert.ok(isFoliage(id), id);
    // not plants, or under water: kelp, seagrass, corals, mossy stone, wood, stems, crops' storage blocks, glow lichen
    for (const id of ["kelp", "seagrass", "tube_coral", "mossy_cobblestone", "mossy_stone_bricks", "oak_log",
        "crimson_stem", "mushroom_stem", "mangrove_roots", "muddy_mangrove_roots", "hay_block", "pumpkin", "melon_block",
        "glow_lichen", "sulfur_spike", "grass_path", "dirt_with_roots", "oak_planks"]) {
        assert.ok(!fol(id), id);
    }
    // the reviewed rule list: every rule matches at least one id of the table, every listed id exists
    const bare = ids.map((id) => id.slice(10));
    for (const rule of FOLIAGE_RULES) {
        for (const id of rule.ids ?? []) assert.ok(bare.includes(id), `${rule.name}: no block ${id}`);
        const hit = bare.filter((id) => (rule.ids ?? []).includes(id) || (rule.re ? rule.re.test(id) : false));
        assert.ok(hit.length > 0, `${rule.name} matches nothing`);
        for (const id of hit) assert.ok(fol(id), `${rule.name}: ${id}`);
    }
});

test("non-green leaves and Nether plants in a picture: foliage flag and organic heat, like an oak", () => {
    for (const id of ["oak_leaves", "cherry_leaves", "pale_oak_leaves", "red_poplar_leaves", "moss_block", "nether_wart_block", "warped_wart_block"]) {
        const s = shoot(wallZ(wallZ(createFakeWorld(), 11, id), 14, "stone"), EYE, SOUTH);
        assert.equal(s.casts.length, 1, id);
        assert.equal(s.px.kind, KIND_BLOCK, id);
        assert.equal(s.px.flags, FLAG_FOLIAGE, id);
        assert.equal(s.px.heat, HEAT_ORGANIC, id);
        assert.equal(s.px.depth, depthCode(11 - EYE.z), id);
    }
    // passable Nether plants by their real shape (a plant-sized box here)
    const shapes = Object.fromEntries(["crimson_fungus", "warped_roots", "nether_sprouts"].map((id) => [`minecraft:${id}`, { box: { min: v(5 / 16, 0, 5 / 16), max: v(11 / 16, 10 / 16, 11 / 16) }, passable: true }]));
    for (const id of Object.keys(shapes)) {
        const s = shoot(wallZ(createFakeWorld({ shapes }), 14, "stone").set(8, 70, 11, id), v(8.5, 70.3, 8.43), SOUTH);
        assert.deepEqual([s.px.albedo, s.px.flags, s.px.heat], [blockColor(id).albedo, FLAG_FOLIAGE, HEAT_ORGANIC], id);
        assert.equal(s.px.depth, depthCode(11 + 5 / 16 - 8.43), id);
    }
});

test("nearestGeneral never yields NONE, the reserved entries or the entity colours", () => {
    let s = 12345;
    const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296) * 255;
    for (let n = 0; n < 500; n++) {
        const i = nearestGeneral([rnd(), rnd(), rnd()]);
        assert.ok((i >= 1 && i <= 61) || (i >= 64 && i <= 159), `index ${i}`);
    }
    assert.equal(nearestGeneral(ALBEDO_V1[11]), 11, "an exact map colour maps to itself");
    assert.ok(MID_GREY >= 1 && MID_GREY <= 61);
    const g = ALBEDO_V1[MID_GREY];
    assert.ok(Math.abs(g[0] - g[1]) < 8 && Math.abs(g[1] - g[2]) < 8, "mid-grey is grey");
});

test("glassTint: white glass changes nothing, dark glass darkens by at most GLASS_DARKEN; waterMix is monotonic", () => {
    assert.deepEqual(glassTint([100, 150, 200], [255, 255, 255]), [100, 150, 200]);
    const dark = glassTint([100, 150, 200], [0, 0, 0]);
    dark.forEach((c, k) => near(c, [100, 150, 200][k] * (1 - GLASS_DARKEN), 1e-9));
    const red = glassTint([200, 200, 200], ALBEDO_V1[28]);
    assert.ok(red[0] > red[1] && red[0] > red[2], "red glass reddens");
    assert.equal(waterMix(0), WATER_MIX_MIN);
    assert.equal(waterMix(WATER_DEPTH), 1);
    assert.equal(waterMix(40), 1);
    for (let d = 0; d < 10; d += 0.25) assert.ok(waterMix(d + 0.25) >= waterMix(d), `waterMix(${d})`);
    assert.ok(waterMix(1) < waterMix(5));
});

test("entity colours: dye value, chest armour, name hash, table, default; heat class, burning = hot", () => {
    assert.equal(nameHash(""), 0x811c9dc5);
    assert.equal(nameHash("a"), 0xe40c292c);
    assert.equal(armorMaterial("minecraft:iron_chestplate"), "iron");
    assert.equal(armorMaterial("minecraft:golden_chestplate"), "golden");
    assert.equal(armorMaterial("minecraft:elytra"), "elytra");
    assert.equal(armorMaterial("minecraft:iron_helmet"), undefined);
    assert.equal(armorMaterial(undefined), undefined);
    assert.equal(entityAlbedo({ typeId: "minecraft:sheep", color: 14 }), ALBEDO_DYE_START + 14);
    assert.equal(entityAlbedo({ typeId: "minecraft:sheep" }), entityColor("minecraft:sheep").albedo);
    assert.equal(entityAlbedo({ typeId: "minecraft:sheep", color: 16 }), entityColor("minecraft:sheep").albedo, "out of range → default");
    assert.equal(entityAlbedo({ typeId: "minecraft:cow", color: 3 }), entityColor("minecraft:cow").albedo, "cows are not dyed");
    assert.equal(entityAlbedo({ typeId: "minecraft:player", armor: "minecraft:diamond_chestplate", name: "A" }), ALBEDO_ARMOR.diamond);
    const p = entityAlbedo({ typeId: "minecraft:player", name: "Alex" });
    assert.equal(p, ALBEDO_PLAYER_START + (nameHash("Alex") % ALBEDO_PLAYER_COUNT));
    assert.equal(entityAlbedo({ typeId: "minecraft:player", name: "Alex" }), p, "deterministic");
    assert.equal(entityAlbedo({ typeId: "custom:mob" }), DEFAULT_ENTITY_COLOR.albedo);
    assert.equal(entityHeat({ typeId: "minecraft:cow" }), HEAT_WORD.warm);
    assert.equal(entityHeat({ typeId: "minecraft:zombie" }), HEAT_WORD.cold);
    assert.equal(entityHeat({ typeId: "minecraft:cow", onFire: true }), HEAT_HOT);
});

test("createCapture validates size, FOV and origin", () => {
    const w = createFakeWorld();
    const ok = { origin: EYE, yaw: 0, pitch: 0, w: 4, h: 3, vfov: 70 };
    assert.doesNotThrow(() => createCapture(ok, w));
    for (const bad of [{ w: 0 }, { h: 1.5 }, { w: -4 }, { vfov: 0 }, { vfov: 180 }, { vfov: NaN }, { origin: v(NaN, 0, 0) }, { origin: null }, { aspect: 0 }]) {
        assert.throws(() => createCapture({ ...ok, ...bad }, w), RangeError, JSON.stringify(bad));
    }
});

// ── Blocks, sky and haze ──────────────────────────────────────────────────────

test("a wall: block words with the table albedo, face, depth from the hit location and light from the cell in front", () => {
    const lightFn = (c) => ({ L: (c.x + c.y) & 15, S: c.y & 15 });
    const world = wallZ(createFakeWorld({ lightFn }), 13, "stone");
    const params = { origin: EYE, yaw: 0, pitch: 0, w: 16, h: 12, vfov: 70 };
    const res = runCapture(params, world);
    rays(params).forEach((d, k) => {
        const px = unpackPixel(res.words[k]);
        const { t, p } = onPlaneZ(EYE, d, 13);
        const front = v(Math.floor(p.x), Math.floor(p.y), 12);
        assert.deepEqual(px, {
            kind: KIND_BLOCK, albedo: blockColor("minecraft:stone").albedo, L: lightFn(front).L, S: lightFn(front).S,
            heat: HEAT_AMBIENT, face: FACE_NS, depth: depthCode(t), flags: 0,
        }, `pixel ${k}`);
    });
    assert.equal(res.stats.casts, 192);
    assert.equal(res.stats.hops, 0);
    assert.equal(res.stats.blocks, 192);
    assert.equal(world.calls.light.every((c) => c.z === 12), true, "light read in front of the face");
});

test("no hit: sky only above dy 0.05 with the full reach, else haze at depth(reach)", () => {
    const world = createFakeWorld();
    const params = { origin: EYE, yaw: 0, pitch: 0, w: 16, h: 12, vfov: 70 };
    const res = runCapture(params, world);
    let sky = 0, haze = 0;
    rays(params).forEach((d, k) => {
        if (d.y > SKY_MIN_DY) { assert.equal(res.words[k], SKY_WORD, `pixel ${k}`); sky++; } else { assert.equal(res.words[k], hazeWord(depthCode(96)), `pixel ${k}`); haze++; }
    });
    assert.ok(sky > 0 && haze > 0);
    assert.equal(res.stats.sky, sky);
    assert.equal(res.stats.haze, haze);
    // a single ray just below and just above the threshold
    assert.equal(shoot(createFakeWorld(), EYE, normalize(v(0, 0.04, 1))).word, hazeWord(depthCode(96)));
    assert.equal(shoot(createFakeWorld(), EYE, normalize(v(0, 0.06, 1))).word, SKY_WORD);
    assert.equal(shoot(createFakeWorld(), EYE, normalize(v(0, -0.5, 1))).word, hazeWord(depthCode(96)), "down into nothing: haze");
});

test("a clean miss with reach < 96 is sky above dy 0.05 (a host at simulation distance 4), haze at depth(reach) below", () => {
    const world = createFakeWorld({ unloaded: ["0,1"] }); // z 16..31 in front of the eye
    const params = { origin: EYE, yaw: 0, pitch: 0, w: 16, h: 12, vfov: 70 };
    const res = runCapture(params, world);
    const isLoaded = loadedFn(world);
    let sky = 0, haze = 0;
    rays(params).forEach((d, k) => {
        const r = reach(EYE, d, isLoaded);
        assert.ok(r < 96);
        if (d.y > SKY_MIN_DY) { assert.equal(res.words[k], SKY_WORD, `pixel ${k}`); sky++; } else { assert.equal(res.words[k], hazeWord(depthCode(r)), `pixel ${k}`); haze++; }
    });
    assert.ok(sky > 0 && haze > 0, `sky ${sky} haze ${haze}`);
    assert.equal(res.stats.sky, sky);
    assert.equal(res.stats.haze, haze);
    // the build height no longer matters for a clean miss
    const res2 = runCapture({ ...params, heightRange: { min: -64, max: 72 } }, createFakeWorld({ unloaded: ["0,1"] }));
    assert.deepEqual([...res2.words], [...res.words]);
});


test("a throw (a hit in a not-ticking chunk) is haze at depth(reach), counted, and never escapes", () => {
    const world = wallZ(createFakeWorld({ notTicking: ["0,1"] }), 20, "stone");
    const s = shoot(world, EYE, SOUTH);
    assert.equal(s.word, hazeWord(depthCode(96)));
    assert.equal(s.stats.throws, 1);
    assert.equal(s.casts.length, 1);
    const res = runCapture({ origin: EYE, yaw: 0, pitch: 0, w: 8, h: 6, vfov: 70 }, wallZ(createFakeWorld({ notTicking: ["-1,1", "0,1", "1,1"] }), 20, "stone"));
    assert.equal(res.stats.throws, 48);
    assert.equal(res.stats.haze, 48);
});

/**
 * BDS 1.26.66.1 (E2E 2026-12-13): a ray into a chunk that is loaded but not ticking may also RETURN a hit whose block's
 * typeId / location getters throw LocationInUnloadedChunkError. Hits in `dead` chunk columns come back like that.
 * @param {ReturnType<typeof createFakeWorld>} world @param {string[]} dead "cx,cz" keys
 */
function deadHits(world, dead) {
    const real = world.getBlockFromRay.bind(world);
    world.getBlockFromRay = (o, d, opt) => {
        const h = real(o, d, opt);
        if (!h || !dead.includes(`${Math.floor(h.block.location.x / 16)},${Math.floor(h.block.location.z / 16)}`)) return h;
        const at = h.block.location;
        const boom = () => { throw new Error(`LocationInUnloadedChunkError: Trying to access location (${at.x}, ${at.y}, ${at.z}) which is not in a chunk currently loaded and ticking.`); };
        return { face: h.face, faceLocation: h.faceLocation, block: { get typeId() { return boom(); }, get location() { return boom(); }, getComponent: boom } };
    };
    return world;
}

test("a hit whose block can't be read (its getters throw: a not-ticking chunk) is a throw too — haze at depth(reach), counted, never escapes; the capture goes on", () => {
    const s = shoot(deadHits(wallZ(createFakeWorld(), 20, "stone"), ["0,1"]), EYE, SOUTH);
    assert.equal(s.word, hazeWord(depthCode(96)));
    assert.equal(s.stats.throws, 1);
    assert.equal(s.casts.length, 1);
    // a frame half behind the dead column: the rest is the wall, every dead pixel a counted haze pixel
    const world = deadHits(wallZ(createFakeWorld(), 20, "stone"), ["-1,1"]);
    const params = { origin: EYE, yaw: 0, pitch: 0, w: 16, h: 12, vfov: 70 };
    let res;
    assert.doesNotThrow(() => { res = runCapture(params, world); });
    assert.ok(res.stats.throws > 0 && res.stats.throws < 192, `throws ${res.stats.throws}`);
    assert.equal(res.stats.haze, res.stats.throws, "every unreadable hit is a haze pixel");
    assert.equal(res.stats.blocks, 192 - res.stats.throws, "the readable part of the wall is still there");
    assert.ok(res.top.some(([k]) => /stone/.test(k)), "the readable wall counted");
});

test("maxDistance = castSteps(from, d, rest): the engine counts cell steps (not the Euclidean length), so a ray walks every cell up to its reach and none past it; < 1 casts nothing", () => {
    // the first casts carry the cell steps to the reach point (reach stops 0.01 before the unloaded column z ≥ 16)
    const world = wallZ(createFakeWorld({ unloaded: ["0,1"] }), 15, "stone");
    const params = { origin: EYE, yaw: 0, pitch: 0, w: 16, h: 12, vfov: 70 };
    const res = runCapture(params, world);
    const isLoaded = loadedFn(world);
    const ds = rays(params);
    assert.equal(world.calls.casts.length, 192);
    world.calls.casts.forEach((c, k) => {
        const r = reach(EYE, ds[k], isLoaded);
        const end = v(EYE.x + ds[k].x * r, EYE.y + ds[k].y * r, EYE.z + ds[k].z * r);
        assert.ok(Number.isInteger(c.options.maxDistance) && c.options.maxDistance >= 1, `cast ${k}`);
        assert.equal(c.options.maxDistance, castSteps(EYE, ds[k], r), `cast ${k}`);
        assert.equal(c.options.maxDistance, Math.abs(Math.floor(end.x) - Math.floor(EYE.x)) + Math.abs(Math.floor(end.y) - Math.floor(EYE.y)) + Math.abs(Math.floor(end.z) - Math.floor(EYE.z)),
            `cast ${k}: the Manhattan cell distance to the reach point`);
        assert.ok(Math.floor(end.z) < 16, `cast ${k}: the reach point's cell is loaded (never past the reach)`);
        assert.equal(c.options.includePassableBlocks, true);
        assert.equal(c.options.includeLiquidBlocks, true);
        assert.equal(c.options.excludeTypes, undefined, "excludeTypes only on a re-cast");
    });
    assert.equal(res.stats.blocks, 192, "the wall at 6.57 is seen by every ray, the corners' too");
    // axis-aligned: a face 7.5 out is seen with a reach of 7.99 (the cell 8 holds the reach point), missed with 7.49
    const o = v(8.5, 70.5, 0.5);
    const w2 = () => wallZ(createFakeWorld(), 8, "stone");
    const hit = shoot(w2(), o, SOUTH, { maxReach: 7.99 });
    assert.equal(hit.casts[0].options.maxDistance, 8);
    assert.equal(hit.px.kind, KIND_BLOCK);
    assert.equal(hit.px.depth, depthCode(7.5));
    const miss = shoot(w2(), o, SOUTH, { maxReach: 7.49 });
    assert.equal(miss.casts[0].options.maxDistance, 7);
    assert.equal(miss.word, hazeWord(depthCode(7.49)));
    // diagonal: a wall 80.1 blocks out along a 45° ray. maxDistance 96 walks only ~68 blocks of it (cell steps, as the
    // engine: E2E 2026-12-13); the cast's cell steps (135) reach it
    const diag = normalize(v(1, 0, 1));
    const wall = () => createFakeWorld().fill(65, 60, 0, 65, 80, 140, "stone");
    assert.equal(wall().getBlockFromRay(EYE, diag, { maxDistance: 96 }), undefined, "maxDistance 96 stops short of a hit 80 blocks out on a diagonal");
    const d45 = shoot(wall(), EYE, diag);
    assert.equal(d45.casts[0].options.maxDistance, castSteps(EYE, diag, 96));
    assert.ok(d45.casts[0].options.maxDistance > 130);
    assert.equal(d45.px.kind, KIND_BLOCK, "the wall 80 blocks out on the diagonal is seen");
    assert.equal(d45.px.depth, depthCode((65 - EYE.x) / diag.x));
    // 0.39 to the unloaded column: the reach point is in the start cell → haze, no cast at all
    const edge = shoot(createFakeWorld({ unloaded: ["0,1"] }), v(8.5, 70.5, 15.6), SOUTH);
    assert.equal(edge.casts.length, 0);
    near(edge.stats.reachMax, 16 - 15.6 - 0.01, 1e-9);
    assert.equal(edge.word, hazeWord(depthCode(16 - 15.6 - 0.01)));
});

// ── See-through hops (F23) ────────────────────────────────────────────────────

test("glass: re-cast from the SAME origin with the glass family excluded; the glass flag; clear glass keeps the colour", () => {
    const world = wallZ(wallZ(createFakeWorld(), 11, "glass"), 14, "stone");
    const s = shoot(world, EYE, SOUTH);
    assert.equal(s.casts.length, 2);
    assert.deepEqual(s.casts[1].origin, s.casts[0].origin);
    assert.equal(s.casts[1].options.maxDistance, s.casts[0].options.maxDistance);
    const ex = s.casts[1].options.excludeTypes;
    for (const id of ["glass", "glass_pane", "red_stained_glass", "tinted_glass"]) assert.ok(ex.includes(`minecraft:${id}`), id);
    assert.ok(!ex.includes("minecraft:iron_bars"));
    assert.deepEqual(s.px, { kind: KIND_BLOCK, albedo: 11, L: 15, S: 15, heat: HEAT_AMBIENT, face: FACE_NS, depth: depthCode(14 - EYE.z), flags: FLAG_GLASS });
    assert.equal(s.stats.hops, 1);
    assert.deepEqual(s.top, [["tile.stone.name", 1]], "glass is never counted");
});

test("tinting glass (tint: true) colours what is behind it; the first glass met is the one that counts", () => {
    const red = shoot(wallZ(wallZ(createFakeWorld(), 11, "red_stained_glass"), 14, "white_concrete"), EYE, SOUTH);
    const behind = ALBEDO_V1[blockColor("minecraft:white_concrete").albedo];
    const expected = nearestGeneral(glassTint(behind, ALBEDO_V1[blockColor("minecraft:red_stained_glass").albedo]));
    assert.equal(red.px.albedo, expected);
    assert.notEqual(red.px.albedo, blockColor("minecraft:white_concrete").albedo);
    const c = ALBEDO_V1[red.px.albedo];
    assert.ok(c[0] > c[1] && c[0] > c[2], "reddened");
    assert.equal(red.px.flags, FLAG_GLASS);
    // clear glass first, red glass behind it: one re-cast passes both (the whole family), the clear glass decides
    const two = shoot(wallZ(wallZ(wallZ(createFakeWorld(), 10, "glass"), 11, "red_stained_glass"), 14, "stone"), EYE, SOUTH);
    assert.equal(two.casts.length, 2);
    assert.equal(two.px.albedo, 11);
});

test("panes are glass only on their post; bars are a solid hit on theirs", () => {
    const panes = () => wallZ(wallZ(createFakeWorld(), 11, "glass_pane"), 14, "stone");
    const post = shoot(panes(), v(8.5, 70.41, 8.43), SOUTH);
    assert.equal(post.casts.length, 2);
    assert.equal(post.px.flags, FLAG_GLASS);
    assert.equal(post.px.albedo, 11);
    const gap = shoot(panes(), v(8.2, 70.41, 8.43), SOUTH);
    assert.equal(gap.casts.length, 1);
    assert.equal(gap.px.flags, 0);
    assert.equal(gap.px.depth, depthCode(14 - 8.43));
    const bars = shoot(wallZ(wallZ(createFakeWorld(), 11, "iron_bars"), 14, "stone"), v(8.5, 70.41, 8.43), SOUTH);
    assert.equal(bars.casts.length, 1);
    assert.equal(bars.px.albedo, blockColor("minecraft:iron_bars").albedo);
    assert.equal(bars.px.flags, 0);
    assert.equal(bars.px.depth, depthCode(11 + 7 / 16 - 8.43));
});

test("barrier and structure_void: re-cast from the same origin with that id excluded; light_block is never hit", () => {
    for (const id of ["barrier", "structure_void"]) {
        const s = shoot(wallZ(wallZ(createFakeWorld(), 11, id), 14, "stone"), EYE, SOUTH);
        assert.equal(s.casts.length, 2, id);
        assert.deepEqual(s.casts[1].origin, s.casts[0].origin, id);
        assert.deepEqual(s.casts[1].options.excludeTypes, [`minecraft:${id}`], id);
        assert.equal(s.px.albedo, 11, id);
        assert.equal(s.px.flags, 0, id);
        assert.equal(s.px.depth, depthCode(14 - EYE.z), id);
    }
    const lb = shoot(wallZ(wallZ(createFakeWorld(), 11, "light_block_15"), 14, "stone"), EYE, SOUTH);
    assert.equal(lb.casts.length, 1);
    assert.equal(lb.px.albedo, 11);
    // the excluded set accumulates
    const acc = shoot(wallZ(wallZ(wallZ(createFakeWorld(), 10, "barrier"), 11, "glass"), 14, "stone"), EYE, SOUTH);
    assert.equal(acc.casts.length, 3);
    assert.ok(acc.casts[2].options.excludeTypes.includes("minecraft:barrier"));
    assert.ok(acc.casts[2].options.excludeTypes.includes("minecraft:glass"));
    assert.equal(acc.px.flags, FLAG_GLASS);
});

test("an eye inside leaves: the origin cell comes back at its exit face → re-cast from the exit point + 0.01", () => {
    const world = wallZ(createFakeWorld(), 12, "stone").set(8, 70, 8, "oak_leaves");
    const s = shoot(world, EYE, SOUTH);
    assert.equal(s.casts.length, 2);
    near(s.casts[1].origin.z, 9 + EXIT_STEP, 1e-9);
    near(s.casts[1].origin.x, EYE.x, 1e-9);
    near(s.casts[1].origin.y, EYE.y, 1e-9);
    assert.equal(s.casts[1].options.maxDistance, Math.floor(96 - (9 + EXIT_STEP - EYE.z)));
    assert.equal(s.casts[1].options.excludeTypes, undefined);
    assert.deepEqual(s.px, { kind: KIND_BLOCK, albedo: 11, L: 15, S: 15, heat: HEAT_AMBIENT, face: FACE_NS, depth: depthCode(12 - EYE.z), flags: 0 });
});

test("a passable shape in the eye's own cell, short of the exit face, is a hit (not the exit re-cast)", () => {
    // a torch box ahead of the eye inside its cell (8, 70, 8): entered at z 8 + 5/16, the cell's exit face is z 9
    const eye = v(8.5, 70.3, 8.05);
    const torch = shoot(wallZ(createFakeWorld(), 12, "stone").set(8, 70, 8, "torch"), eye, SOUTH);
    assert.equal(torch.casts.length, 1);
    assert.deepEqual(torch.px, {
        kind: KIND_BLOCK, albedo: blockColor("minecraft:torch").albedo, L: 15, S: 15, heat: HEAT_LIGHT, face: FACE_NS,
        depth: depthCode(8 + 5 / 16 - 8.05), flags: FLAG_EMISSIVE,
    });
    assert.deepEqual(torch.top, [["tile.torch.name", 1]]);
    // a vine on the cell's far side (z 8 + 15/16 … 9): close to the exit face, yet entered before it
    const shapes = { "minecraft:vine": { box: { min: v(0, 0, 15 / 16), max: v(1, 1, 1) }, passable: true } };
    const vine = shoot(wallZ(createFakeWorld({ shapes }), 12, "stone").set(8, 70, 8, "vine"), eye, SOUTH);
    assert.equal(vine.casts.length, 1);
    assert.deepEqual([vine.px.albedo, vine.px.flags, vine.px.heat], [blockColor("minecraft:vine").albedo, FLAG_FOLIAGE, HEAT_ORGANIC]);
    assert.equal(vine.px.depth, depthCode(8 + 15 / 16 - 8.05));
    // the same cell holding full leaves comes back at its exit face → the re-cast reaches the wall
    const leaves = shoot(wallZ(createFakeWorld(), 12, "stone").set(8, 70, 8, "oak_leaves"), eye, SOUTH);
    assert.equal(leaves.casts.length, 2);
    assert.equal(leaves.px.depth, depthCode(12 - 8.05));
});

test("leaves ahead are opaque foliage, biome-tinted through map_color into the tint ramp", () => {
    const tint = { red: 0.35, green: 0.62, blue: 0.2 };
    const s = shoot(wallZ(wallZ(createFakeWorld({ tints: { "minecraft:oak_leaves": tint } }), 11, "oak_leaves"), 14, "stone"), EYE, SOUTH);
    assert.equal(s.casts.length, 1);
    assert.equal(s.px.albedo, nearestAlbedo(0.35 * 255, 0.62 * 255, 0.2 * 255, 64, 127));
    assert.equal(s.px.flags, FLAG_FOLIAGE);
    assert.equal(s.px.heat, HEAT_ORGANIC);
    const plain = shoot(wallZ(createFakeWorld(), 11, "oak_leaves"), EYE, SOUTH);
    assert.equal(plain.px.albedo, blockColor("minecraft:oak_leaves").albedo, "no map_color → the table");
});

test("at most MAX_HOPS casts: leaves exit, barrier, structure_void, glass … then haze", () => {
    const world = createFakeWorld().set(8, 70, 8, "oak_leaves");
    wallZ(wallZ(wallZ(wallZ(world, 10, "barrier"), 11, "structure_void"), 12, "glass"), 14, "stone");
    const s = shoot(world, EYE, SOUTH);
    assert.equal(s.casts.length, MAX_HOPS);
    assert.equal(s.word, hazeWord(depthCode(96)));
    assert.equal(s.stats.hopLimit, 1);
    assert.equal(s.stats.hops, MAX_HOPS - 1);
    // one hop fewer and the stone is reached
    const w2 = createFakeWorld();
    wallZ(wallZ(wallZ(w2, 10, "barrier"), 11, "structure_void"), 12, "glass");
    wallZ(w2, 14, "stone");
    const s2 = shoot(w2, EYE, SOUTH);
    assert.equal(s2.casts.length, 4);
    assert.equal(s2.px.albedo, 11);
    assert.equal(s2.stats.hopLimit, 0);
});

// ── Water ─────────────────────────────────────────────────────────────────────

/** A pool over a sand floor: water from y = 64 − depth to 63, sand below; the eye 2.5 above the surface. */
function pool(depth, floor = "sand", opts = {}) {
    const w = createFakeWorld({ tints: { "minecraft:water": WATER_TINT }, ...opts });
    w.fill(0, 63 - depth, 0, 15, 63 - depth, 15, floor);
    w.fill(0, 64 - depth, 0, 15, 63, 15, "water");
    return w;
}
const DOWN = v(0, -1, 0);
const POOL_EYE = v(8.37, 66.5, 8.43);

test("water: hit only from the air, re-cast from the hit point without liquids for ≤ 8 blocks, bottom mixed by depth", () => {
    const s = shoot(pool(3), POOL_EYE, DOWN);
    assert.equal(s.casts.length, 2);
    assert.equal(s.casts[0].options.includeLiquidBlocks, true);
    assert.equal(s.casts[0].options.maxDistance, 96);
    assert.equal(s.casts[1].options.includeLiquidBlocks, false);
    assert.equal(s.casts[1].options.maxDistance, WATER_DEPTH);
    assert.equal(s.casts[1].options.excludeTypes, undefined);
    near(s.casts[1].origin.y, 64 - EXIT_STEP, 1e-9);
    const sand = ALBEDO_V1[blockColor("minecraft:sand").albedo];
    assert.deepEqual(s.px, {
        kind: KIND_BLOCK, albedo: nearestGeneral(mixRgb(sand, WATER_RGB, waterMix(3))), L: 15, S: 15, heat: HEAT_AMBIENT,
        face: FACE_UP, depth: depthCode(66.5 - 61), flags: FLAG_WATER,
    });
    assert.ok(s.casts[1].origin && s.stats.hops === 1);
    assert.deepEqual(s.top, [["tile.water.name", 1]], "a water-path pixel counts as water");
});

test("water deeper than 8 blocks: the water itself (water ramp), at the surface's depth, lit from above it", () => {
    const lightFn = (c) => ({ L: c.y === 64 ? 13 : 2, S: c.y === 64 ? 11 : 1 });
    const world = pool(15, "sand", { lightFn });
    const s = shoot(world, POOL_EYE, DOWN);
    assert.equal(s.casts.length, 2);
    assert.equal(s.casts[1].options.maxDistance, WATER_DEPTH);
    const albedo = nearestAlbedo(WATER_RGB[0], WATER_RGB[1], WATER_RGB[2], 128, 159);
    assert.deepEqual(s.px, { kind: KIND_BLOCK, albedo, L: 13, S: 11, heat: HEAT_AMBIENT, face: FACE_UP, depth: depthCode(2.5), flags: FLAG_WATER });
    assert.deepEqual(world.calls.light, [v(8, 64, 8)]);
});

test("the water tint grows with depth below the surface", () => {
    let prev = Infinity;
    for (const depth of [1, 2, 4, 6, 8]) {
        const s = shoot(pool(depth, "white_concrete"), POOL_EYE, DOWN);
        assert.equal(s.px.flags, FLAG_WATER);
        const d = rgbDist(ALBEDO_V1[s.px.albedo], WATER_RGB);
        assert.ok(d <= prev + 1e-9, `depth ${depth}: ${d} > ${prev}`);
        prev = d;
    }
    const shallow = shoot(pool(1, "white_concrete"), POOL_EYE, DOWN), deep = shoot(pool(7, "white_concrete"), POOL_EYE, DOWN);
    assert.ok(rgbDist(ALBEDO_V1[deep.px.albedo], WATER_RGB) < rgbDist(ALBEDO_V1[shallow.px.albedo], WATER_RGB));
});

test("an aquarium: glass, then water, then the back wall → glass and water flags, three casts", () => {
    const world = createFakeWorld({ tints: { "minecraft:water": WATER_TINT } });
    wallZ(world, 11, "glass");
    world.fill(-40, 40, 12, 56, 100, 14, "water");
    wallZ(world, 15, "stone");
    const s = shoot(world, EYE, SOUTH);
    assert.equal(s.casts.length, 3);
    assert.equal(s.casts[2].options.includeLiquidBlocks, false);
    assert.ok(s.casts[2].options.excludeTypes.includes("minecraft:glass"));
    assert.equal(s.px.flags, FLAG_GLASS | FLAG_WATER);
    assert.equal(s.px.depth, depthCode(15 - EYE.z));
    assert.equal(s.px.albedo, nearestGeneral(mixRgb(ALBEDO_V1[11], WATER_RGB, waterMix(3))));
});

test("layer order: a tinting glass in front of the water tints last; a glass under the water surface tints first", () => {
    const stone = ALBEDO_V1[11];
    // an aquarium with red glass: glass at z 11, water z 12..14, stone at z 15 → water mix first, then the glass tint
    const red = ALBEDO_V1[blockColor("minecraft:red_stained_glass").albedo];
    const aq = createFakeWorld({ tints: { "minecraft:water": WATER_TINT } });
    wallZ(aq, 11, "red_stained_glass");
    aq.fill(-40, 40, 12, 56, 100, 14, "water");
    wallZ(aq, 15, "stone");
    const s = shoot(aq, EYE, SOUTH);
    assert.equal(s.casts.length, 3);
    assert.equal(s.px.flags, FLAG_GLASS | FLAG_WATER);
    assert.equal(s.px.depth, depthCode(15 - EYE.z));
    const glassLast = nearestGeneral(glassTint(mixRgb(stone, WATER_RGB, waterMix(3)), red));
    const glassFirst = nearestGeneral(mixRgb(glassTint(stone, red), WATER_RGB, waterMix(3)));
    assert.notEqual(glassLast, glassFirst, "the scene tells the two orders apart");
    assert.equal(s.px.albedo, glassLast);
    // a pool with tinted glass under the surface: water y 62..63, glass at y 61, sand at y 60 → glass tint, then water
    for (const glassId of ["red_stained_glass", "tinted_glass"]) {
        assert.equal(blockColor(`minecraft:${glassId}`).tint, true, glassId);
        const g = ALBEDO_V1[blockColor(`minecraft:${glassId}`).albedo];
        const w = createFakeWorld({ tints: { "minecraft:water": WATER_TINT } });
        w.fill(0, 60, 0, 15, 60, 15, "sand").fill(0, 61, 0, 15, 61, 15, glassId).fill(0, 62, 0, 15, 63, 15, "water");
        const p = shoot(w, POOL_EYE, DOWN);
        assert.equal(p.casts.length, 3, glassId);
        assert.equal(p.casts[2].options.includeLiquidBlocks, false, glassId);
        assert.deepEqual(p.casts[2].origin, p.casts[1].origin, `${glassId}: the glass re-cast starts where the water re-cast did`);
        assert.equal(p.px.flags, FLAG_GLASS | FLAG_WATER, glassId);
        assert.equal(p.px.depth, depthCode(66.5 - 61), glassId);
        const sand = ALBEDO_V1[blockColor("minecraft:sand").albedo];
        const under = nearestGeneral(mixRgb(glassTint(sand, g), WATER_RGB, waterMix(66.5 - 61 - 2.5)));
        const over = nearestGeneral(glassTint(mixRgb(sand, WATER_RGB, waterMix(66.5 - 61 - 2.5)), g));
        assert.notEqual(under, over, `${glassId}: the scene tells the two orders apart`);
        assert.equal(p.px.albedo, under, glassId);
    }
});

test("an underwater eye: rays pass all water, the first cast sees the wall, the tint grows with distance", () => {
    const scene = (z) => {
        const w = createFakeWorld();
        w.fill(0, 60, 0, 15, 80, 15, "water");
        return wallZ(w, z, "stone", 0, 15, 60, 80);
    };
    const nearS = shoot(scene(11), EYE, SOUTH, { uw: true, waterTint: WATER_TINT });
    const farS = shoot(scene(15), EYE, SOUTH, { uw: true, waterTint: WATER_TINT });
    for (const s of [nearS, farS]) {
        assert.equal(s.casts.length, 1);
        assert.equal(s.px.kind, KIND_BLOCK);
        assert.equal(s.px.flags, FLAG_WATER);
    }
    assert.equal(nearS.px.albedo, nearestGeneral(mixRgb(ALBEDO_V1[11], WATER_RGB, waterMix(11 - EYE.z))));
    assert.ok(rgbDist(ALBEDO_V1[farS.px.albedo], WATER_RGB) < rgbDist(ALBEDO_V1[nearS.px.albedo], WATER_RGB));
    const dry = shoot(scene(11), EYE, SOUTH);
    assert.equal(dry.px.albedo, 11, "without uw the same scene is untinted");
    assert.equal(dry.px.flags, 0);
});

// ── Shapes, lava, tints, unknown ids ──────────────────────────────────────────

test("plants and other passable shapes are hit by their real shape: foliage for plants, emissive torches", () => {
    const scene = (id) => wallZ(createFakeWorld(), 14, "stone").set(8, 70, 11, id);
    const low = v(8.5, 70.3, 8.43), high = v(8.5, 70.8, 8.43);
    const poppy = shoot(scene("poppy"), low, SOUTH);
    assert.deepEqual(poppy.px, { kind: KIND_BLOCK, albedo: 7, L: 15, S: 15, heat: HEAT_ORGANIC, face: FACE_NS, depth: depthCode(11 + 5 / 16 - 8.43), flags: FLAG_FOLIAGE });
    const over = shoot(scene("poppy"), high, SOUTH);
    assert.equal(over.px.albedo, 11, "above the flower's shape the ray goes on");
    assert.equal(over.px.depth, depthCode(14 - 8.43));
    const torch = shoot(scene("torch"), low, SOUTH);
    assert.equal(torch.px.albedo, blockColor("minecraft:torch").albedo);
    assert.equal(torch.px.flags, FLAG_EMISSIVE);
    assert.equal(torch.px.heat, HEAT_LIGHT);
    const rail = shoot(scene("rail"), low, SOUTH);
    assert.equal(rail.px.albedo, blockColor("minecraft:rail").albedo);
    assert.equal(rail.px.flags, 0, "a rail is no plant");
});

test("lava is opaque, emissive and hot", () => {
    const s = shoot(wallZ(wallZ(createFakeWorld(), 11, "lava"), 14, "stone"), EYE, SOUTH);
    assert.equal(s.casts.length, 1);
    assert.deepEqual(s.px, { kind: KIND_BLOCK, albedo: 4, L: 15, S: 15, heat: HEAT_HOT, face: FACE_NS, depth: depthCode(11 - EYE.z), flags: FLAG_EMISSIVE });
});

test("the up face uses 'top' (log end grain); grass is tinted by map_color, read once per cell", () => {
    const logs = () => createFakeWorld().fill(0, 69, 0, 15, 69, 15, "oak_log").fill(-40, 60, 13, 56, 80, 13, "oak_log");
    const top = shoot(logs(), v(8.37, 72.41, 8.43), DOWN);
    assert.equal(top.px.face, FACE_UP);
    assert.equal(top.px.albedo, blockColor("minecraft:oak_log").top);
    const side = shoot(logs(), EYE, SOUTH);
    assert.equal(side.px.albedo, blockColor("minecraft:oak_log").albedo);
    const tint = { red: 0.5, green: 0.74, blue: 0.3 };
    const grass = createFakeWorld({ tints: { "minecraft:grass_block": tint } }).fill(0, 69, 0, 15, 69, 15, "grass_block");
    const res = runCapture({ origin: v(8.37, 72.41, 8.43), yaw: 0, pitch: 90, w: 8, h: 6, vfov: 30 }, grass);
    const want = nearestAlbedo(0.5 * 255, 0.74 * 255, 0.3 * 255, 64, 127);
    const cells = new Set();
    for (const w of res.words) {
        const px = unpackPixel(w);
        assert.equal(px.albedo, want);
        assert.equal(px.flags, FLAG_FOLIAGE);
    }
    for (const c of grass.calls.casts) {
        const d = c.dir, t = (c.origin.y - 70) / -d.y;
        cells.add(`${Math.floor(c.origin.x + d.x * t)},${Math.floor(c.origin.z + d.z * t)}`);
    }
    assert.ok(grass.calls.mapColor <= cells.size && cells.size < 48, `${grass.calls.mapColor} reads for ${cells.size} cells`);
    const untinted = shoot(createFakeWorld().fill(0, 69, 0, 15, 69, 15, "grass_block"), v(8.37, 72.41, 8.43), DOWN);
    assert.equal(untinted.px.albedo, blockColor("minecraft:grass_block").albedo);
});

test("unknown ids: map_color if present, else mid-grey; listed once for the engine's one-time log", () => {
    const tints = { "filmcam:darkroom_table": { red: 0x7a / 255, green: 0x2a / 255, blue: 0x2a / 255 } };
    const t = shoot(wallZ(createFakeWorld({ tints }), 11, "filmcam:darkroom_table"), EYE, SOUTH);
    assert.equal(t.px.albedo, nearestGeneral([0x7a, 0x2a, 0x2a]));
    assert.equal(t.px.heat, HEAT_AMBIENT);
    assert.deepEqual(t.stats.unknown, ["filmcam:darkroom_table"]);
    const res = runCapture({ origin: EYE, yaw: 0, pitch: 0, w: 16, h: 12, vfov: 70 }, wallZ(createFakeWorld(), 11, "custom:thing"));
    for (const w of res.words) assert.equal(unpackPixel(w).albedo, MID_GREY);
    assert.deepEqual(res.stats.unknown, ["custom:thing"]);
    assert.deepEqual(res.top, [["tile.custom:thing.name", 192]]);
});

test("ownBlocks (v0.2): the Darkroom Table and the Photo Frame take their colours from OWN_BLOCK_COLORS — the table's sides and its top apart, the frame by its filmcam:pic state (read once per cell), kind solid, ambient heat, no flags — and are no unknown ids (no log line); off, they are the unknown ids of v0.1", () => {
    const TABLE = "filmcam:darkroom_table", FRAME = "filmcam:photo_frame";
    // whatever map colour the engine reports for them is not asked: the override wins, like a table entry
    const tints = { [TABLE]: { red: 0x7a / 255, green: 0x2a / 255, blue: 0x2a / 255 }, [FRAME]: { red: 0x8b / 255, green: 0x6a / 255, blue: 0x3e / 255 } };
    for (const [id, want] of [[TABLE, OWN_BLOCK_COLORS[TABLE]], [FRAME, OWN_BLOCK_COLORS[FRAME]]]) {
        const side = shoot(wallZ(createFakeWorld({ tints }), 11, id), EYE, SOUTH, { ownBlocks: true });
        assert.deepEqual(side.px, { kind: KIND_BLOCK, albedo: want.albedo, L: 15, S: 15, heat: HEAT_AMBIENT, face: FACE_NS, depth: depthCode(11 - EYE.z), flags: 0 }, id);
        assert.deepEqual(side.stats.unknown, [], `${id}: no 'block ids without a colour' line`);
        assert.equal(side.casts.length, 1, `${id}: solid — one cast, no glass, plant or invisible re-cast`);
        assert.deepEqual(side.top, [[`tile.${id}.name`, 1]], `${id}: still counted in the header's top list`);
        // the rule off (absent): exactly v0.1 — the map colour when the engine gives one, else mid-grey, and listed
        const off = shoot(wallZ(createFakeWorld({ tints }), 11, id), EYE, SOUTH);
        assert.equal(off.px.albedo, nearestGeneral(id === TABLE ? [0x7a, 0x2a, 0x2a] : [0x8b, 0x6a, 0x3e]), id);
        assert.deepEqual(off.stats.unknown, [id]);
        assert.equal(shoot(wallZ(createFakeWorld(), 11, id), EYE, SOUTH).px.albedo, MID_GREY, `${id}: no map colour, rule off`);
        assert.equal(shoot(wallZ(createFakeWorld(), 11, id), EYE, SOUTH, { ownBlocks: false }).px.albedo, MID_GREY, `${id}: only true switches it on`);
    }
    // the table's top (the trays) has its own colour, the sides and the bottom share one
    const floor = () => createFakeWorld({ tints }).fill(0, 69, 0, 15, 69, 15, TABLE);
    const top = shoot(floor(), v(8.37, 72.41, 8.43), v(0, -1, 0), { ownBlocks: true });
    assert.deepEqual([top.px.albedo, top.px.face, top.px.heat, top.px.flags], [OWN_BLOCK_COLORS[TABLE].top, FACE_UP, HEAT_AMBIENT, 0]);
    const under = shoot(floor(), v(8.37, 66.41, 8.43), v(0, 1, 0), { ownBlocks: true });
    assert.deepEqual([under.px.albedo, under.px.face], [OWN_BLOCK_COLORS[TABLE].albedo, FACE_DOWN]);
    assert.notEqual(OWN_BLOCK_COLORS[TABLE].top, OWN_BLOCK_COLORS[TABLE].albedo);
    // behind glass and under water it is tinted like any block (the colour goes through the layers)
    const glassed = wallZ(wallZ(createFakeWorld({ tints }), 13, TABLE), 11, "red_stained_glass");
    const g = shoot(glassed, EYE, SOUTH, { ownBlocks: true });
    assert.equal(g.px.flags & FLAG_GLASS, FLAG_GLASS);
    assert.equal(g.px.albedo, nearestGeneral(glassTint(ALBEDO_V1[OWN_BLOCK_COLORS[TABLE].albedo], ALBEDO_V1[blockColor("minecraft:red_stained_glass").albedo])));
    // the Photo Frame shows another texture per filmcam:pic state: the adapter's blockState gives the state, once per cell
    const frame = OWN_BLOCK_COLORS[FRAME];
    assert.equal(frame.state, "filmcam:pic");
    assert.equal(frame.byState.length, 5, "pic 0 … 4: empty, B/W, colour, night, IR");
    for (let pic = 0; pic < 5; pic++) {
        const world = wallZ(createFakeWorld({ tints }), 11, FRAME);
        const asked = [];
        const withState = { ...world, blockState: (hit, name) => { asked.push([hit.block.typeId, name, hit.block.location.x, hit.block.location.y]); return pic; } };
        const res = runCapture({ origin: EYE, yaw: 0, pitch: 0, w: 16, h: 12, vfov: 30, ownBlocks: true }, withState);
        for (const w of res.words) assert.deepEqual([unpackPixel(w).kind, unpackPixel(w).albedo], [KIND_BLOCK, frame.byState[pic]], `pic ${pic}`);
        assert.ok(asked.every(([id, name]) => id === FRAME && name === "filmcam:pic"), "only the frame's own state is asked");
        assert.equal(asked.length, new Set(asked.map((a) => `${a[2]},${a[3]}`)).size, `pic ${pic}: one read per cell, not per pixel (${asked.length} reads for 192 pixels)`);
        assert.ok(asked.length >= 1 && asked.length < 60);
        assert.deepEqual(res.stats.unknown, []);
    }
    // two frames side by side with different pictures keep their own colours (the cache is per cell)
    const two = wallZ(createFakeWorld({ tints }), 11, FRAME);
    const twoRes = runCapture({ origin: EYE, yaw: 0, pitch: 0, w: 32, h: 4, vfov: 20, ownBlocks: true }, { ...two, blockState: (hit) => (hit.block.location.x < 8 ? 1 : 4) });
    assert.deepEqual([...new Set([...twoRes.words].map((w) => unpackPixel(w).albedo))].sort(), [frame.byState[1], frame.byState[4]].sort());
    // a state outside the list, a read that throws, a world adapter without blockState: the frame's own albedo
    for (const blockState of [() => 7, () => -1, () => "2", () => 1.5, () => undefined, () => { throw new Error("unloaded"); }, undefined]) {
        const world = wallZ(createFakeWorld({ tints }), 11, FRAME);
        const one = shoot(blockState ? { ...world, blockState } : world, EYE, SOUTH, { ownBlocks: true });
        assert.equal(one.px.albedo, frame.albedo, String(blockState));
        assert.equal(one.stats.throws, 0, "a state read that throws is no lost pixel");
    }
    // the table has no state: blockState is never asked for it
    const tableWorld = wallZ(createFakeWorld({ tints }), 11, TABLE);
    shoot({ ...tableWorld, blockState: () => { throw new Error("never asked"); } }, EYE, SOUTH, { ownBlocks: true });
    assert.equal(OWN_BLOCK_COLORS[TABLE].state, undefined);
    // every other custom id stays unknown with the rule on; vanilla ids are untouched by it
    const other = shoot(wallZ(createFakeWorld(), 11, "custom:thing"), EYE, SOUTH, { ownBlocks: true });
    assert.equal(other.px.albedo, MID_GREY);
    assert.deepEqual(other.stats.unknown, ["custom:thing"]);
    for (const id of ["stone", "oak_planks", "glass", "white_wool"]) {
        const a = runCapture({ origin: EYE, yaw: 0, pitch: 0, w: 16, h: 12, vfov: 70 }, wallZ(createFakeWorld(), 11, id));
        const b = runCapture({ origin: EYE, yaw: 0, pitch: 0, w: 16, h: 12, vfov: 70, ownBlocks: true }, wallZ(createFakeWorld(), 11, id));
        assert.deepEqual([...b.words], [...a.words], id);
        assert.deepEqual(b.stats, a.stats, id);
    }
});

// ── Entities ──────────────────────────────────────────────────────────────────

const cow = (z, extra = {}) => ({ typeId: "minecraft:cow", center: v(8.4, 70.5, z), extent: v(0.45, 0.7, 0.45), localizationKey: "entity.cow.name", ...extra });

test("an entity in front of the wall: entity word with its colour, heat, face, depth and the light of its centre", () => {
    const lightFn = (c) => ({ L: c.z === 12 ? 9 : 15, S: c.z === 12 ? 4 : 15 });
    const world = wallZ(createFakeWorld({ lightFn }), 15, "stone");
    const s = shoot(world, EYE, SOUTH, { entities: [cow(12)] });
    assert.equal(s.casts.length, 1);
    assert.deepEqual(s.px, {
        kind: KIND_ENTITY, albedo: entityColor("minecraft:cow").albedo, L: 9, S: 4, heat: HEAT_BODY, face: FACE_NS,
        depth: depthCode(12 - 0.45 - EYE.z), flags: 0,
    });
    assert.deepEqual(world.calls.light, [v(8, 70, 12)]);
    assert.deepEqual(s.mobs, [["entity.cow.name", 1]]);
    assert.equal(s.stats.entities, 1);
    assert.deepEqual(s.top, [], "an entity pixel counts no block");
});

test("the nearer of block and entity wins; between entities the nearer; a tie goes to the block", () => {
    const wall = () => wallZ(createFakeWorld(), 15, "stone");
    assert.equal(shoot(wall(), EYE, SOUTH, { entities: [cow(18)] }).px.kind, KIND_BLOCK, "behind the wall");
    const sheep = { typeId: "minecraft:sheep", center: v(8.4, 70.5, 11), extent: v(0.45, 0.65, 0.45), color: 14 };
    const two = shoot(wall(), EYE, SOUTH, { entities: [cow(12), sheep] });
    assert.equal(two.px.albedo, ALBEDO_DYE_START + 14, "the sheep is nearer");
    assert.equal(two.px.depth, depthCode(11 - 0.45 - EYE.z));
    const flush = shoot(wall(), EYE, SOUTH, { entities: [cow(15.45)] }); // its near face lies on the wall face
    assert.equal(flush.px.kind, KIND_BLOCK);
    const around = shoot(wall(), EYE, SOUTH, { entities: [{ typeId: "minecraft:cow", center: EYE, extent: v(1, 1, 1) }] });
    assert.equal(around.px.kind, KIND_BLOCK, "a box around the eye is never drawn");
    const behind = shoot(wall(), EYE, SOUTH, { entities: [cow(5)] });
    assert.equal(behind.px.kind, KIND_BLOCK);
});

test("entities behind glass carry the glass flag (and tint); an entity beats haze and sky within the reach", () => {
    const clear = shoot(wallZ(wallZ(createFakeWorld(), 11, "glass"), 15, "stone"), EYE, SOUTH, { entities: [cow(12.5)] });
    assert.equal(clear.px.kind, KIND_ENTITY);
    assert.equal(clear.px.flags, FLAG_GLASS);
    assert.equal(clear.px.albedo, entityColor("minecraft:cow").albedo);
    const red = shoot(wallZ(wallZ(createFakeWorld(), 11, "red_stained_glass"), 15, "stone"), EYE, SOUTH, { entities: [cow(12.5)] });
    assert.equal(red.px.albedo, nearestGeneral(glassTint(ALBEDO_V1[entityColor("minecraft:cow").albedo], ALBEDO_V1[28])));
    const open = shoot(createFakeWorld(), EYE, SOUTH, { entities: [cow(40)] });
    assert.equal(open.px.kind, KIND_ENTITY);
    const unknownCountry = shoot(createFakeWorld({ unloaded: ["0,1"] }), EYE, SOUTH, { entities: [cow(30)] });
    assert.equal(unknownCountry.px.kind, KIND_HAZE, "nothing is drawn past the reach");
});

test("players by armour or name hash, burning mobs hot and emissive, custom entities grey", () => {
    const wall = () => wallZ(createFakeWorld(), 15, "stone");
    const box = { center: v(8.4, 70.5, 12), extent: v(0.3, 0.9, 0.3) };
    assert.equal(shoot(wall(), EYE, SOUTH, { entities: [{ typeId: "minecraft:player", name: "Alex", armor: "minecraft:iron_chestplate", ...box }] }).px.albedo, ALBEDO_ARMOR.iron);
    assert.equal(shoot(wall(), EYE, SOUTH, { entities: [{ typeId: "minecraft:player", name: "Alex", ...box }] }).px.albedo, ALBEDO_PLAYER_START + (nameHash("Alex") % ALBEDO_PLAYER_COUNT));
    const fire = shoot(wall(), EYE, SOUTH, { entities: [{ typeId: "minecraft:zombie", onFire: true, ...box }] });
    assert.equal(fire.px.heat, HEAT_HOT);
    assert.equal(fire.px.flags, FLAG_EMISSIVE);
    const custom = shoot(wall(), EYE, SOUTH, { entities: [{ typeId: "custom:mob", ...box }] });
    assert.equal(custom.px.albedo, DEFAULT_ENTITY_COLOR.albedo);
    assert.equal(custom.px.heat, HEAT_BODY);
    assert.deepEqual(custom.mobs, [["entity.mob.name", 1]]);
});

test("engine-only vanilla entities (painting, leash knot, falling block, fangs …) are lifeless: ambient heat, no mob", () => {
    const engine = engineEntityIdsV1();
    for (const id of ["painting", "leash_knot", "falling_block", "evocation_fang", "item", "moving_block"]) assert.ok(engine.includes(`minecraft:${id}`), id);
    for (const id of engine) {
        assert.ok(!entityIdsV1().includes(id), `${id} is not in MinecraftEntityTypes`);
        assert.equal(entityColor(id).heat, "none", id);
        assert.equal(entityHeat({ typeId: id }), HEAT_WORD.none, id);
        assert.equal(entityHeat({ typeId: id, onFire: true }), HEAT_HOT, `${id} burning`);
    }
    const wall = () => wallZ(createFakeWorld(), 15, "stone");
    const painting = { typeId: "minecraft:painting", center: v(8.4, 70.5, 12.03), extent: v(1, 1, 0.03) };
    const s = shoot(wall(), EYE, SOUTH, { entities: [painting] });
    assert.deepEqual(s.px, {
        kind: KIND_ENTITY, albedo: ALBEDO_MOB_START + MOB_COLOR_KEYS.indexOf("wood"), L: 15, S: 15, heat: HEAT_AMBIENT, face: FACE_NS,
        depth: depthCode(12 - EYE.z), flags: 0,
    });
    assert.deepEqual(s.mobs, [], "a painting is no mob");
    const knot = shoot(wall(), EYE, SOUTH, { entities: [{ typeId: "minecraft:leash_knot", center: v(8.4, 70.5, 12), extent: v(0.19, 0.25, 0.19) }, cow(13)] });
    assert.equal(knot.px.heat, HEAT_AMBIENT);
    assert.deepEqual(knot.mobs, [], "the cow behind the knot has no pixel");
    // a custom entity keeps the warm default and counts as a mob (already shown above for custom:mob)
    assert.equal(entityHeat({ typeId: "custom:painting" }), HEAT_WORD.warm);
});

test("an entity whose centre lies in an unloaded chunk takes the light of its hit point's cell; no read in an unloaded chunk", () => {
    const world = createFakeWorld({ unloaded: ["0,1"], lightFn: (c) => ({ L: c.z === 15 ? 7 : 1, S: 3 }) });
    const big = { typeId: "minecraft:cow", center: v(8.4, 70.5, 16.5), extent: v(0.5, 0.5, 1.2) };
    const s = shoot(world, EYE, SOUTH, { entities: [big] });
    assert.equal(s.px.kind, KIND_ENTITY);
    assert.equal(s.px.L, 7);
    assert.deepEqual(world.calls.light, [v(8, 70, 15)]);
});

// ── Counters ──────────────────────────────────────────────────────────────────

test("header counters: top 6 block keys by pixels (keys merged, ties by first pixel), mobs by individuals, players ≥ 4 px", () => {
    const TYPES = ["stone", "cobblestone", "oak_planks", "sand", "dirt", "gold_block", "bricks", "obsidian"];
    const names = { "minecraft:stone": "tile.rock.name", "minecraft:cobblestone": "tile.rock.name" };
    const world = createFakeWorld({ names });
    const typeAt = (x) => TYPES[((Math.floor(x) % TYPES.length) + TYPES.length) % TYPES.length];
    for (let x = -40; x <= 56; x++) wallZ(world, 13, typeAt(x), x, x);
    const entities = [
        cow(11.5), { ...cow(12), center: v(10.0, 70.2, 12) },
        { typeId: "minecraft:sheep", center: v(6.6, 70.3, 11.6), extent: v(0.45, 0.65, 0.45) },
        { typeId: "minecraft:armor_stand", center: v(7.5, 71.6, 12.5), extent: v(0.25, 0.9, 0.25) },
        { typeId: "minecraft:player", name: "Big", armor: "minecraft:diamond_chestplate", center: v(11.2, 72.0, 12.6), extent: v(0.3, 0.9, 0.3) },
        { typeId: "minecraft:player", name: "Tiny", armor: "minecraft:netherite_chestplate", center: v(6.0, 72.6, 12.6), extent: v(0.14, 0.14, 0.14) },
    ];
    const params = { origin: EYE, yaw: 0, pitch: 0, w: 32, h: 24, vfov: 70, entities };
    const res = runCapture(params, world);
    // expected block counts from the geometry (pixels not covered by an entity)
    const px = Array.from(res.words, unpackPixel);
    const counts = new Map(), first = new Map();
    rays(params).forEach((d, k) => {
        if (px[k].kind !== KIND_BLOCK) return;
        const id = `minecraft:${typeAt(onPlaneZ(EYE, d, 13).p.x)}`;
        const key = names[id] ?? `tile.${id.slice(10)}.name`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
        if (!first.has(key)) first.set(key, k);
    });
    const expected = [...counts].sort((a, b) => b[1] - a[1] || first.get(a[0]) - first.get(b[0])).slice(0, 6);
    assert.ok(counts.size > 6, "the scene has more than six keys");
    assert.deepEqual(res.top, expected);
    assert.ok(res.top.some(([k]) => k === "tile.rock.name"), "stone and cobblestone share a key");
    const entPx = (albedo) => px.filter((p) => p.kind === KIND_ENTITY && p.albedo === albedo).length;
    assert.ok(entPx(222) > 0, "the armor stand is in the picture");
    assert.deepEqual(res.mobs, [["entity.cow.name", 2], ["entity.sheep.name", 1]], "the armor stand is no mob");
    const tiny = entPx(ALBEDO_ARMOR.netherite), big = entPx(ALBEDO_ARMOR.diamond);
    assert.ok(tiny >= 1 && tiny < PLAYER_MIN_PX, `Tiny has ${tiny} px`);
    assert.ok(big >= PLAYER_MIN_PX);
    assert.deepEqual(res.who, [["Big", big]]);
});

// ── Light ─────────────────────────────────────────────────────────────────────

test("light: one read per cell (cache), hits for the rest; reads only in loaded chunks", () => {
    const world = wallZ(createFakeWorld({ lightFn: (c) => ({ L: c.x & 15, S: 5 }) }), 13, "stone");
    const res = runCapture({ origin: EYE, yaw: 0, pitch: 0, w: 32, h: 24, vfov: 70 }, world);
    const keys = world.calls.light.map((c) => `${c.x},${c.y},${c.z}`);
    assert.equal(new Set(keys).size, keys.length, "no cell read twice");
    assert.equal(res.stats.lightReads, keys.length);
    assert.equal(world.calls.sky.length, keys.length, "a sky-light read with every light read");
    assert.equal(res.stats.lightHits, res.stats.blocks - res.stats.lightReads);
    assert.ok(res.stats.lightHits > res.stats.lightReads, `${res.stats.lightHits} hits, ${res.stats.lightReads} reads`);
    // half the view in an unloaded chunk: haze there, and not one light read there
    const w2 = wallZ(createFakeWorld({ unloaded: ["0,0"] }), 13, "stone");
    const res2 = runCapture({ origin: v(16.37, 70.41, 8.43), yaw: 0, pitch: 0, w: 32, h: 24, vfov: 70 }, w2);
    assert.ok(res2.stats.haze > 0 && res2.stats.blocks > 0);
    for (const c of [...w2.calls.light, ...w2.calls.sky]) assert.ok(w2.loadedAt(c.x, c.z), `read at ${JSON.stringify(c)}`);
});

test("the chunk probe is cached per column (and clamped into the build height)", () => {
    const world = wallZ(createFakeWorld(), 40, "stone");
    runCapture({ origin: v(8.37, 400, 8.43), yaw: 30, pitch: 0, w: 32, h: 24, vfov: 70, heightRange: { min: -64, max: 320 } }, world);
    const cols = world.calls.chunks.map((c) => `${Math.floor(c.x / 16)},${Math.floor(c.z / 16)}`);
    assert.ok(cols.length > 1);
    assert.equal(new Set(cols).size, cols.length);
    for (const c of world.calls.chunks) assert.equal(c.y, 319);
});

test("a light read that throws gives 0/0 and is counted, the capture goes on", () => {
    const world = wallZ(createFakeWorld(), 13, "stone");
    world.getLightLevel = () => { throw new Error("boom"); };
    const s = shoot(world, EYE, SOUTH);
    assert.equal(s.px.L, 0);
    assert.equal(s.px.S, 0);
    assert.equal(s.stats.lightErrors, 1);
});

// ── Depth ─────────────────────────────────────────────────────────────────────

test("F49: depths from the ray, never block.location + faceLocation — a floor from above (Up faces), walls from the east and the south, every pixel at the distance to its face plane", () => {
    // the fake world reports faceLocation as the engine does: the fraction of the hit point, 0 along the normal of an
    // East, Up or South face (block.location + faceLocation put those hits a block too far: depths too large)
    const scenes = [
        { name: "floor from above", world: createFakeWorld().fill(-30, 63, -30, 40, 63, 50, "stone"), yaw: 0, pitch: 60, axis: "y", plane: 64, face: FACE_UP },
        { name: "wall from the east", world: createFakeWorld().fill(2, 40, -60, 2, 100, 80, "stone"), yaw: 90, pitch: 10, axis: "x", plane: 3, face: FACE_EW },
        { name: "wall from the south", world: createFakeWorld().fill(-60, 40, 2, 80, 100, 2, "stone"), yaw: 180, pitch: -10, axis: "z", plane: 3, face: FACE_NS },
        { name: "ceiling from below", world: createFakeWorld().fill(-40, 75, -40, 50, 75, 50, "stone"), yaw: 30, pitch: -70, axis: "y", plane: 75, face: FACE_DOWN },
    ];
    for (const sc of scenes) {
        const params = { origin: EYE, yaw: sc.yaw, pitch: sc.pitch, w: 16, h: 12, vfov: 60 };
        const res = runCapture(params, sc.world);
        rays(params).forEach((d, k) => {
            const px = unpackPixel(res.words[k]);
            const t = (sc.plane - EYE[sc.axis]) / d[sc.axis];
            assert.equal(px.kind, KIND_BLOCK, `${sc.name} pixel ${k}`);
            assert.equal(px.face, sc.face, `${sc.name} pixel ${k}`);
            assert.equal(px.depth, depthCode(t), `${sc.name} pixel ${k}: t ${t}`);
        });
        assert.equal(res.stats.casts, 16 * 12, `${sc.name}: one cast per pixel`);
    }
});

test("F49: a 1-deep pond shows its bottom (the water hit reads faceLocation (0,0,0)): the water flag and the bottom's depth, the re-cast from the surface + 0.01", () => {
    const w = createFakeWorld({ tints: { "minecraft:water": WATER_TINT } });
    w.fill(-20, 62, -20, 40, 62, 40, "sand").fill(-20, 63, -20, 40, 63, 40, "grass_block");
    w.fill(4, 63, 6, 13, 63, 17, "water"); // the pond: 1 deep over the sand at y 62
    const eye = v(8.37, 66.5, 8.43);
    const params = { origin: eye, yaw: 0, pitch: 55, w: 16, h: 12, vfov: 60 };
    const res = runCapture(params, w);
    const inPond = (x, z) => x >= 4 && x < 14 && z >= 6 && z < 18;
    const sand = ALBEDO_V1[blockColor("minecraft:sand").albedo];
    let pond = 0;
    rays(params).forEach((d, k) => {
        const tTop = (64 - eye.y) / d.y, tBot = (63 - eye.y) / d.y;
        const px = unpackPixel(res.words[k]);
        if (!inPond(eye.x + d.x * tTop, eye.z + d.z * tTop)) {
            assert.deepEqual([px.depth, px.flags], [depthCode(tTop), 0], `grass pixel ${k}`);
            return;
        }
        if (!inPond(eye.x + d.x * tBot, eye.z + d.z * tBot)) return; // leaves the pond through a side
        pond++;
        assert.equal(px.depth, depthCode(tBot), `pond pixel ${k}: the bottom's depth`);
        assert.equal(px.flags, FLAG_WATER, `pond pixel ${k}`);
        assert.equal(px.albedo, nearestGeneral(mixRgb(sand, WATER_RGB, waterMix(tBot - tTop))), `pond pixel ${k}: the sand under ${tBot - tTop} of water`);
    });
    assert.ok(pond >= 40, `${pond} pond pixels`);
    // the re-cast starts at the surface's own point + 0.01 (not at the cell's corner, which faceLocation (0,0,0) names)
    const one = shoot(w, eye, normalize(v(0.1, -1, 0.2)));
    assert.equal(one.casts.length, 2);
    const t0 = (64 - eye.y) / normalize(v(0.1, -1, 0.2)).y;
    nearVec(one.casts[1].origin, along3(eye, normalize(v(0.1, -1, 0.2)), t0 + EXIT_STEP), 1e-9);
});

test("F49: an eye inside leaves leaves through any face — up, east, south (0 along the normal) as well as west, down, north — and the re-cast reaches what lies beyond", () => {
    const leaves = (w) => w.set(8, 70, 8, "oak_leaves");
    const cases = [
        { d: v(0, 1, 0), world: leaves(createFakeWorld().fill(-10, 74, -10, 30, 74, 30, "stone")), t: 74 - EYE.y },
        { d: v(1, 0, 0), world: leaves(createFakeWorld().fill(13, 40, -40, 13, 100, 56, "stone")), t: 13 - EYE.x },
        { d: v(0, 0, 1), world: leaves(createFakeWorld().fill(-40, 40, 12, 56, 100, 12, "stone")), t: 12 - EYE.z },
        { d: v(-1, 0, 0), world: leaves(createFakeWorld().fill(3, 40, -40, 3, 100, 56, "stone")), t: EYE.x - 4 },
        { d: v(0, -1, 0), world: leaves(createFakeWorld().fill(-10, 66, -10, 30, 66, 30, "stone")), t: EYE.y - 67 },
        { d: v(0, 0, -1), world: leaves(createFakeWorld().fill(-40, 40, 3, 56, 100, 3, "stone")), t: EYE.z - 4 },
    ];
    for (const c of cases) {
        const s = shoot(c.world, EYE, c.d);
        assert.equal(s.casts.length, 2, JSON.stringify(c.d));
        assert.equal(s.px.albedo, 11, `${JSON.stringify(c.d)}: the stone beyond, not the leaves`);
        assert.equal(s.px.flags, 0, JSON.stringify(c.d));
        assert.equal(s.px.depth, depthCode(c.t), JSON.stringify(c.d));
    }
});


test("depth is monotonic: walls farther away give larger codes; on a floor nearer rows have smaller codes", () => {
    let prev = -1;
    for (const z of [10, 12, 16, 24, 40, 70]) {
        const s = shoot(wallZ(createFakeWorld(), z, "stone"), EYE, SOUTH);
        assert.equal(s.px.depth, depthCode(z - EYE.z));
        assert.ok(s.px.depth > prev, `z ${z}`);
        prev = s.px.depth;
    }
    const floor = createFakeWorld().fill(-40, 69, -40, 56, 69, 56, "stone");
    const W = 16, H = 12;
    const res = runCapture({ origin: v(8.37, 71.62, 8.43), yaw: 20, pitch: 15, w: W, h: H, vfov: 70 }, floor);
    let checked = 0;
    for (let i = 0; i < W; i++) {
        let last = Infinity;
        for (let j = 0; j < H; j++) {
            const px = unpackPixel(res.words[j * W + i]);
            if (px.kind === KIND_SKY) continue;
            if (px.kind === KIND_BLOCK) { assert.ok(px.depth <= last, `column ${i} row ${j}`); last = px.depth; checked++; }
        }
    }
    assert.ok(checked > 100);
    // glass in front changes nothing about the depth
    assert.equal(shoot(wallZ(wallZ(createFakeWorld(), 10, "glass"), 24, "stone"), EYE, SOUTH).px.depth, depthCode(24 - EYE.z));
});

// ── Slicing ───────────────────────────────────────────────────────────────────

function richScene() {
    const world = createFakeWorld({
        unloaded: ["1,1"],
        tints: { "minecraft:water": WATER_TINT, "minecraft:grass_block": { red: 0.5, green: 0.74, blue: 0.3 } },
        lightFn: (c) => ({ L: (c.x * 3 + c.z) & 15, S: c.y & 15 }),
    });
    world.fill(-40, 66, -40, 56, 66, 56, "grass_block");
    world.fill(2, 66, 12, 12, 66, 20, "sand").fill(2, 67, 12, 12, 69, 20, "water");
    wallZ(world, 22, "stone", -40, 56, 67, 90);
    wallZ(world, 14, "glass", -4, 1, 67, 75);
    world.fill(13, 67, 10, 15, 72, 12, "oak_leaves").fill(-6, 67, 9, -6, 72, 16, "barrier");
    world.set(4, 67, 9, "poppy").set(5, 67, 10, "torch").set(-3, 67, 15, "lava");
    const entities = [
        cow(13.5), { typeId: "minecraft:sheep", center: v(4.4, 67.6, 15.5), extent: v(0.45, 0.65, 0.45), color: 3 },
        { typeId: "minecraft:player", name: "Sam", center: v(-1.5, 67.9, 16.2), extent: v(0.3, 0.9, 0.3) },
    ];
    return { world, params: { origin: v(4.37, 69.62, 4.43), yaw: -10, pitch: 12, w: 16, h: 12, vfov: 70, entities } };
}

test("slicing: any budget gives the same words, counters and stats as one shot; progress and casts add up", () => {
    const one = (() => { const { world, params } = richScene(); return runCapture(params, world); })();
    assert.ok(one.stats.blocks > 0 && one.stats.entities > 0 && one.stats.hops > 0 && one.stats.haze + one.stats.sky > 0, JSON.stringify(one.stats));
    for (const budget of [1, 3, 16, 17, 100, 191, 192, 1000]) {
        const { world, params } = richScene();
        const job = createCapture(params, world);
        assert.equal(captureProgress(job), 0);
        assert.equal(captureDone(job), false);
        let casts = 0, last = 0, steps = 0;
        while (!captureDone(job)) {
            casts += stepCapture(job, budget);
            const p = captureProgress(job);
            assert.ok(p > last && p <= 1, `progress ${p}`);
            last = p;
            steps++;
        }
        assert.equal(steps, Math.ceil(192 / budget), `budget ${budget}`);
        assert.equal(captureProgress(job), 1);
        const r = captureResult(job);
        assert.deepEqual(Array.from(r.words), Array.from(one.words), `budget ${budget}`);
        assert.deepEqual([r.top, r.mobs, r.who], [one.top, one.mobs, one.who], `budget ${budget}`);
        assert.deepEqual(r.stats, one.stats, `budget ${budget}`);
        assert.equal(casts, r.stats.casts);
        assert.equal(world.calls.casts.length, r.stats.casts);
        const words = Array.from(r.words);
        assert.equal(stepCapture(job, 10), 0, "a finished job does nothing");
        assert.deepEqual(Array.from(job.words), words);
    }
});

test("stepCapture: default 1 pixel, budget < 1 does nothing, Infinity runs to the end; returns the casts", () => {
    const { world, params } = richScene();
    const job = createCapture(params, world);
    assert.equal(stepCapture(job, 0), 0);
    assert.equal(stepCapture(job, 0.5), 0);
    assert.equal(stepCapture(job, NaN), 0);
    assert.equal(job.next, 0);
    const c = stepCapture(job);
    assert.equal(job.next, 1);
    assert.equal(c, world.calls.casts.length);
    stepCapture(job, Infinity);
    assert.equal(captureDone(job), true);
});

test("deterministic, and the snapshot is not mutated", () => {
    const a = richScene(), b = richScene();
    const before = JSON.stringify(a.params);
    const ra = runCapture(a.params, a.world), rb = runCapture(b.params, b.world);
    assert.deepEqual(Array.from(ra.words), Array.from(rb.words));
    assert.deepEqual(ra.stats, rb.stats);
    assert.equal(JSON.stringify(a.params), before);
});

test("every pixel casts at most MAX_HOPS times; every word decodes to a known kind", () => {
    const { world, params } = richScene();
    const res = runCapture({ ...params, w: 32, h: 24 }, world);
    assert.ok(res.stats.casts <= MAX_HOPS * res.stats.pixels);
    assert.equal(res.stats.pixels, 768);
    assert.equal(res.stats.sky + res.stats.haze + res.stats.blocks + res.stats.entities, 768);
    for (const w of res.words) {
        const px = unpackPixel(w);
        if (px.kind === KIND_SKY) assert.equal(w, SKY_WORD);
        if (px.kind === KIND_HAZE) assert.equal(w, hazeWord(px.depth));
    }
});
