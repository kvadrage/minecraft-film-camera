// src/behavior_pack/scripts/core/mobmodels.js — run: node --test tests/unit/mobmodels.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { MOB_MODELS, MODEL_ALIASES, OWN, MODEL_PX, modelOf, placeModel, rayModel } from "../../src/behavior_pack/scripts/core/mobmodels.js";
import { ALBEDO_V1, ALBEDO_ENTITY_START, ALBEDO_ENTITY_COUNT } from "../../src/behavior_pack/scripts/data/albedo_v1.js";
import { entityColor } from "../../src/behavior_pack/scripts/data/entity_colors_v1.js";

const v = (x, y, z) => ({ x, y, z });
const near = (a, b, e = 1e-9, m = "") => assert.ok(Math.abs(a - b) <= e, `${m} ${a} ≉ ${b}`);

test("the 20 mobs of the plan have models; every look-alike points at one; every part is a real box with an entity colour or OWN", () => {
    const want = ["cow", "pig", "sheep", "chicken", "player", "zombie", "skeleton", "creeper", "spider", "villager_v2", "wolf", "cat",
        "horse", "iron_golem", "fox", "rabbit", "llama", "goat", "bee", "axolotl"];
    assert.deepEqual(Object.keys(MOB_MODELS).sort(), want.map((id) => `minecraft:${id}`).sort());
    for (const [alias, target] of Object.entries(MODEL_ALIASES)) {
        assert.ok(MOB_MODELS[target], `${alias} → ${target}`);
        assert.ok(entityColor(alias), `${alias} is a vanilla entity`);
        assert.equal(modelOf(alias), MOB_MODELS[target]);
    }
    for (const [id, parts] of Object.entries(MOB_MODELS)) {
        assert.ok(entityColor(id), `${id} is a vanilla entity`);
        assert.ok(parts.length >= 5 && parts.length <= 12, `${id}: ${parts.length} parts`);
        let top = 0;
        for (const p of parts) {
            assert.equal(p.length, 7, id);
            assert.ok(p[0] < p[3] && p[1] < p[4] && p[2] < p[5], `${id}: ${p}`);
            assert.ok(p[1] >= -0.1, `${id}: no part below the feet (${p})`);
            const a = p[6];
            assert.ok(a === OWN || (Number.isInteger(a) && a >= ALBEDO_ENTITY_START && a < ALBEDO_ENTITY_START + ALBEDO_ENTITY_COUNT && ALBEDO_V1[a]), `${id}: albedo ${a}`);
            top = Math.max(top, p[4]);
        }
        assert.ok(top > 4 && top <= 48, `${id}: top ${top}`);
    }
    assert.equal(modelOf("minecraft:panda"), undefined);
    assert.equal(modelOf("constructor"), undefined);
    assert.equal(MODEL_PX, 16);
});

test("placeModel: scaled so its top meets the AABB's top, turned by the yaw (0 faces +z, 90 faces −x), OWN parts in the entity's albedo", () => {
    const parts = MOB_MODELS["minecraft:cow"];
    const e = { center: v(10.5, 64.7, -3.5), extent: v(0.45, 0.7, 0.45), yaw: 0 };
    const m = placeModel(parts, e, 200);
    near(m.max.y, 64.7 + 0.7, 1e-12, "top");
    near(m.min.y, 64.7 - 0.7, 1e-12, "feet");
    // the head (z 10…17 in model px) lies toward +z at yaw 0, toward −x at yaw 90, toward +x at yaw −90
    const head = (yaw) => {
        const pm = placeModel(parts, { ...e, yaw }, 200);
        const h = pm.parts[2]; // the head box
        const cx = (h.min.x + h.max.x) / 2, cz = (h.min.z + h.max.z) / 2;
        return { x: pm.feet.x + cx * pm.cs - cz * pm.sn, z: pm.feet.z + cx * pm.sn + cz * pm.cs };
    };
    assert.ok(head(0).z > e.center.z + 0.5 && Math.abs(head(0).x - e.center.x) < 0.01);
    assert.ok(head(90).x < e.center.x - 0.5 && Math.abs(head(90).z - e.center.z) < 0.01);
    assert.ok(head(-90).x > e.center.x + 0.5);
    // OWN: the sheep's wool takes the given albedo
    const sheep = placeModel(MOB_MODELS["minecraft:sheep"], { ...e, yaw: 30 }, 174);
    assert.equal(sheep.parts[0].albedo, 174);
    assert.equal(sheep.parts[1].albedo, MOB_MODELS["minecraft:sheep"][1][6]);
    // the world AABB holds every turned corner
    for (const yaw of [0, 37, 90, 211]) {
        const pm = placeModel(parts, { ...e, yaw }, 200);
        for (const q of pm.parts) {
            for (const X of [q.min.x, q.max.x]) for (const Z of [q.min.z, q.max.z]) {
                const wx = pm.feet.x + X * pm.cs - Z * pm.sn, wz = pm.feet.z + X * pm.sn + Z * pm.cs;
                assert.ok(wx >= pm.min.x - 1e-12 && wx <= pm.max.x + 1e-12 && wz >= pm.min.z - 1e-12 && wz <= pm.max.z + 1e-12);
            }
        }
    }
    // no yaw, no height: no model
    assert.equal(placeModel(parts, { ...e, yaw: undefined }, 200), null);
    assert.equal(placeModel(parts, { ...e, yaw: NaN }, 200), null);
    assert.equal(placeModel(parts, { ...e, extent: v(0.4, 0, 0.4) }, 200), null);
    // a baby (half the box) gets half the model
    const baby = placeModel(parts, { ...e, extent: v(0.225, 0.35, 0.225) }, 200);
    near((baby.max.x - baby.min.x) * 2, m.max.x - m.min.x, 1e-9, "half as wide");
});

test("rayModel: the nearest part along the ray, its world face and albedo; rays between the legs miss; behind or around the origin is a miss", () => {
    const e = { center: v(0.5, 64.7, 4.5), extent: v(0.45, 0.7, 0.45), yaw: 90 }; // facing −x: side-on to a ray along +z
    const m = placeModel(MOB_MODELS["minecraft:cow"], e, 200);
    const k = 1.4 / 24; // blocks per model pixel (the cow's top, its horns, is 24 px)
    const feetY = 64.7 - 0.7;
    // a ray along +z through the body (model y 16): a hit on the white patch, 0.05 px proud of the 12-px-wide body
    const body = rayModel(m, v(0.5, feetY + 16 * k, 0), v(0, 0, 1), 100);
    assert.ok(body && body.face === "North" && body.albedo === MOB_MODELS["minecraft:cow"][1][6], JSON.stringify(body));
    near(body.t, 4.5 - 6.05 * k, 1e-9, "the patch's face");
    const flank = rayModel(m, v(0.5 + 6 * k, feetY + 20 * k, 0), v(0, 0, 1), 100); // above the patch: the body itself
    near(flank.t, 4.5 - 6 * k, 1e-9, "the body's face");
    assert.equal(flank.albedo, MOB_MODELS["minecraft:cow"][0][6]);
    // a ray at knee height (model y 5) midway between the front and back legs (model z 1 → world x 0.5 − k): no part
    const gap = rayModel(m, v(0.5 - 1 * k, feetY + 5 * k, 0), v(0, 0, 1), 100);
    assert.equal(gap, null);
    // a ray from far below: the udder or a leg's bottom (face Down)… from above: the body's top (Up)
    const up = rayModel(m, v(0.5, feetY + 30 * k, 4.5), v(0, -1, 0), 100);
    assert.equal(up?.face, "Up");
    // tMax: a part farther than tMax is a miss
    assert.equal(rayModel(m, v(0.5, feetY + 16 * k, 0), v(0, 0, 1), 3), null);
    // a ray pointing away: miss
    assert.equal(rayModel(m, v(0.5, feetY + 16 * k, 0), v(0, 0, -1), 100), null);
    // turned faces: the same ray against the cow facing +z (yaw 0) strikes its rear: still the North face in the world
    const m0 = placeModel(MOB_MODELS["minecraft:cow"], { ...e, yaw: 0 }, 200);
    assert.equal(rayModel(m0, v(0.5, feetY + 16 * k, 0), v(0, 0, 1), 100)?.face, "North");
    // a ray along +x into the cow facing +z hits its left flank: West in the world
    assert.equal(rayModel(m0, v(-3, feetY + 16 * k, 4.5), v(1, 0, 0), 100)?.face, "West");
});
