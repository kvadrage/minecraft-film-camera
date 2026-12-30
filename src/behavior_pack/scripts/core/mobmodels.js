// Simple box models of the ~20 most common mobs for the capture (v0.2 capture rule mobModels, docs/v0.2-PLAN.md Q) —
// pure (no Minecraft imports), unit-tested in tests/unit/mobmodels.test.mjs; core/capture_plan.js casts against them.
//
// The stage-2 capture spike (spikes/stage2/capture/opt/capture_plan_opt.js) drew a cow, a pig, a sheep, a chicken and a
// player as 7–11 boxes each instead of one AABB, and the cow and the pig became recognisable (compare-house.png). Here
// the same for 20 mobs (and their look-alikes, MODEL_ALIASES); every other entity stays one box.
//
// A model is a list of boxes in model pixels (1/16 block) around the feet centre, the mob facing +z (south: yaw 0):
// [x0, y0, z0, x1, y1, z1, albedo] with albedo an ALBEDO_V1 index (the entity colours 160–223) or OWN (−1) = the
// entity's own albedo (core/capture_plan.js entityAlbedo: a sheep's wool dye, a player's armour or clothes, a husk's tan).
// placeModel() turns it by the entity's body yaw (Entity.getRotation().y, snapshotted at the shutter) and scales it
// uniformly so its top meets the top of the entity's AABB (a baby gets a small model); a part a ray meets first wins.
// Small parts stand 0.05–0.1 px proud of the face they sit on (eyes, stripes) so they win the slab test there.

import { ALBEDO_MOB_START, MOB_COLOR_KEYS, ALBEDO_DYE_START } from "../data/entity_colors_v1.js";

/** @typedef {import("./raymath.js").Vec3} Vec3 */
/** @typedef {[number, number, number, number, number, number, number]} ModelPart  x0, y0, z0, x1, y1, z1, albedo */
/**
 * A model placed for one entity: the parts in the model's own frame (blocks, feet centre at the origin, facing +z), the
 * turn (cos, sin of the yaw), the feet in the world and the world AABB of the turned parts.
 * @typedef {{ parts: { min: Vec3, max: Vec3, albedo: number }[], feet: Vec3, cs: number, sn: number, min: Vec3, max: Vec3 }} PlacedModel
 */

/** Model units per block. */
export const MODEL_PX = 16;
/** The entity's own albedo. */
export const OWN = -1;

/** @param {string} name a MOB_COLOR_KEYS name @returns {number} */
function mob(name) {
    const i = MOB_COLOR_KEYS.indexOf(name);
    if (i < 0) throw new Error(`mobmodels: no mob colour ${name}`);
    return ALBEDO_MOB_START + i;
}
const C = Object.freeze({
    white: mob("white"), bone: mob("bone"), lightGrey: mob("light_grey"), grey: mob("grey"), charcoal: mob("charcoal"),
    black: mob("black"), cream: mob("cream"), tan: mob("tan"), brown: mob("brown"), darkBrown: mob("dark_brown"),
    pink: mob("pink"), pinkBrown: mob("pink_brown"), red: mob("red"), orange: mob("orange"), yellow: mob("yellow"),
    green: mob("green"), teal: mob("teal"), icy: mob("icy"), blue: mob("blue"), magenta: mob("magenta"),
    /** the dye blue (the spike's player trousers) */
    dyeBlue: ALBEDO_DYE_START + 11,
});

/** @param {ModelPart[]} parts */
const model = (parts) => Object.freeze(parts.map((p) => Object.freeze(p)));

/**
 * The models, by entity type id (the first five as the spike drew them).
 * @type {Readonly<Record<string, ReadonlyArray<Readonly<ModelPart>>>>}
 */
export const MOB_MODELS = Object.freeze({
    "minecraft:cow": model([
        [-6, 11, -8, 6, 21, 10, C.darkBrown], [-6.05, 13, -3, 6.05, 19, 4, C.white], [-4, 15, 10, 4, 23, 16, C.darkBrown],
        [-3, 15, 16, 3, 18, 17, C.cream], [-5, 21, 12, -4, 24, 13, C.bone], [4, 21, 12, 5, 24, 13, C.bone],
        [-2, 9, -2, 2, 11, 3, C.pink],
        [-6, 0, -7, -2, 11, -3, C.white], [2, 0, -7, 6, 11, -3, C.darkBrown], [-6, 0, 5, -2, 11, 9, C.darkBrown], [2, 0, 5, 6, 11, 9, C.white],
    ]),
    "minecraft:pig": model([
        [-5, 6, -8, 5, 14, 8, C.pink], [-4, 8, 8, 4, 16, 16, C.pink], [-2, 9, 16, 2, 12, 17, C.pinkBrown],
        [-5, 0, -7, -1, 6, -3, C.pink], [1, 0, -7, 5, 6, -3, C.pink], [-5, 0, 3, -1, 6, 7, C.pink], [1, 0, 3, 5, 6, 7, C.pink],
    ]),
    "minecraft:sheep": model([
        [-6, 9, -8, 6, 20, 9, OWN], [-3, 15, 8, 3, 21, 15, C.cream], [-3.5, 19, 8, 3.5, 21.5, 12, OWN],
        [-5, 0, -7, -1, 10, -3, C.cream], [1, 0, -7, 5, 10, -3, C.cream], [-5, 0, 4, -1, 10, 8, C.cream], [1, 0, 4, 5, 10, 8, C.cream],
    ]),
    "minecraft:chicken": model([
        [-3, 5, -4, 3, 11, 4, C.white], [-2, 9, 3, 2, 15, 6, C.white], [-2, 11, 6, 2, 13, 8, C.orange], [-1, 9, 6, 1, 11, 7, C.red],
        [-4, 6, -3, -3, 10, 3, C.white], [3, 6, -3, 4, 10, 3, C.white], [-2, 0, 0, -1, 5, 1, C.orange], [1, 0, 0, 2, 5, 1, C.orange],
    ]),
    "minecraft:player": model([
        [-4, 0, -2, 0, 12, 2, C.dyeBlue], [0, 0, -2, 4, 12, 2, C.dyeBlue], [-4, 12, -2, 4, 24, 2, OWN],
        [-8, 12, -2, -4, 24, 2, C.tan], [4, 12, -2, 8, 24, 2, C.tan], [-4, 24, -4, 4, 32, 4, C.tan], [-4.1, 29.5, -4.1, 4.1, 32.1, 4.1, C.darkBrown],
    ]),
    // arms held forward; a husk and a drowned in their own skin colour
    "minecraft:zombie": model([
        [-4, 0, -2, 0, 12, 2, C.blue], [0, 0, -2, 4, 12, 2, C.blue], [-4, 12, -2, 4, 24, 2, C.teal],
        [-8, 20, -2, -4, 24, 10, OWN], [4, 20, -2, 8, 24, 10, OWN], [-4, 24, -4, 4, 32, 4, OWN],
    ]),
    // thin limbs, a rib cage, eye sockets
    "minecraft:skeleton": model([
        [-3, 0, -1, -1, 12, 1, OWN], [1, 0, -1, 3, 12, 1, OWN], [-4, 12, -2, 4, 24, 2, C.lightGrey],
        [-6, 12, -1, -4, 24, 1, OWN], [4, 12, -1, 6, 24, 1, OWN], [-4, 24, -4, 4, 32, 4, OWN],
        [-3, 27, 4, -1, 29, 4.1, C.charcoal], [1, 27, 4, 3, 29, 4.1, C.charcoal],
    ]),
    // four short legs, the face
    "minecraft:creeper": model([
        [-4, 0, -6, 0, 6, -2, OWN], [0, 0, -6, 4, 6, -2, OWN], [-4, 0, 2, 0, 6, 6, OWN], [0, 0, 2, 4, 6, 6, OWN],
        [-4, 6, -2, 4, 18, 2, OWN], [-4, 18, -4, 4, 26, 4, OWN],
        [-3, 22, 4, -1, 24, 4.1, C.black], [1, 22, 4, 3, 24, 4.1, C.black], [-1, 19, 4, 1, 22, 4.1, C.black],
    ]),
    // abdomen, thorax, head with red eyes, eight legs spread low
    "minecraft:spider": model([
        [-5, 4, -15, 5, 12, -3, OWN], [-3, 5, -3, 3, 11, 3, OWN], [-4, 4, 3, 4, 12, 11, OWN], [-3, 8, 11, 3, 10, 11.1, C.red],
        [-15, 2, -6, -3, 4, -4, OWN], [-15, 2, -2.5, -3, 4, -0.5, OWN], [-15, 2, 1, -3, 4, 3, OWN], [-15, 2, 4.5, -3, 4, 6.5, OWN],
        [3, 2, -6, 15, 4, -4, OWN], [3, 2, -2.5, 15, 4, -0.5, OWN], [3, 2, 1, 15, 4, 3, OWN], [3, 2, 4.5, 15, 4, 6.5, OWN],
    ]),
    // robe, crossed arms, the tall head and the nose
    "minecraft:villager_v2": model([
        [-4, 0, -2, 4, 6, 2, C.darkBrown], [-4, 6, -3, 4, 24, 3, OWN], [-4, 15, 3, 4, 19, 7, OWN],
        [-4, 24, -4, 4, 34, 4, C.pinkBrown], [-1, 24, 4, 1, 28, 6, C.pinkBrown],
    ]),
    "minecraft:wolf": model([
        [-3, 0, -6, -1, 8, -4, OWN], [1, 0, -6, 3, 8, -4, OWN], [-3, 0, 4, -1, 8, 6, OWN], [1, 0, 4, 3, 8, 6, OWN],
        [-3, 8, -7, 3, 14, 4, OWN], [-4, 8, 2, 4, 15, 8, OWN], [-3, 10, 8, 3, 16, 12, OWN], [-1.5, 10, 12, 1.5, 13, 15, C.white],
        [-0.5, 12, 15, 0.5, 13, 15.1, C.black], [-3, 16, 9, -1, 18, 10, OWN], [1, 16, 9, 3, 18, 10, OWN], [-1, 10, -15, 1, 12, -7, OWN],
    ]),
    "minecraft:cat": model([
        [-2.5, 0, -6, -0.5, 6, -4, OWN], [0.5, 0, -6, 2.5, 6, -4, OWN], [-2.5, 0, 3, -0.5, 6, 5, OWN], [0.5, 0, 3, 2.5, 6, 5, OWN],
        [-2, 5, -7, 2, 10, 6, OWN], [-2.5, 7, 6, 2.5, 12, 11, OWN], [-2.5, 12, 8, -1, 13.5, 9, OWN], [1, 12, 8, 2.5, 13.5, 9, OWN],
        [-0.5, 7, -15, 0.5, 8, -7, OWN],
    ]),
    // long body, the neck and head forward and up, mane and tail
    "minecraft:horse": model([
        [-5, 0, -9, -1, 11, -5, OWN], [1, 0, -9, 5, 11, -5, OWN], [-5, 0, 6, -1, 11, 10, OWN], [1, 0, 6, 5, 11, 10, OWN],
        [-5, 11, -11, 5, 21, 11, OWN], [-2, 17, 9, 2, 29, 15, OWN], [-2.5, 24, 14, 2.5, 29, 21, OWN],
        [-1, 21, 8, 1, 30, 10, C.darkBrown], [-1.5, 12, -15, 1.5, 21, -11, C.darkBrown],
        [-2, 29, 13, -1, 31, 14, OWN], [1, 29, 13, 2, 31, 14, OWN],
    ]),
    // the wide chest, long arms, the nose, a vine
    "minecraft:iron_golem": model([
        [-7.5, 0, -2.5, -1.5, 16, 2.5, OWN], [1.5, 0, -2.5, 7.5, 16, 2.5, OWN], [-4.5, 16, -3, 4.5, 21, 3, OWN],
        [-9, 21, -5.5, 9, 33, 5.5, OWN], [-13, 3, -3, -9, 33, 3, OWN], [9, 3, -3, 13, 33, 3, OWN],
        [-4, 33, -4.5, 4, 43, 3.5, OWN], [-1, 34, 3.5, 1, 38, 5.5, OWN], [-9.05, 22, 2, -5, 30, 5.55, C.green],
    ]),
    // dark legs, the white snout and tail tip
    "minecraft:fox": model([
        [-2.5, 0, -5, -0.5, 6, -3, C.charcoal], [0.5, 0, -5, 2.5, 6, -3, C.charcoal], [-2.5, 0, 3, -0.5, 6, 5, C.charcoal],
        [0.5, 0, 3, 2.5, 6, 5, C.charcoal], [-3, 5, -6, 3, 11, 6, OWN], [-4, 6, 6, 4, 12, 11, OWN], [-2, 6, 11, 2, 8, 14, C.white],
        [-4, 12, 8, -2, 14, 9, OWN], [2, 12, 8, 4, 14, 9, OWN], [-2, 6, -15, 2, 10, -6, OWN], [-2.05, 6, -17, 2.05, 10, -15, C.white],
    ]),
    // long ears, the white tail
    "minecraft:rabbit": model([
        [-3, 0, -4, -1, 4, 1, OWN], [1, 0, -4, 3, 4, 1, OWN], [-2, 0, 3, -1, 5, 4, OWN], [1, 0, 3, 2, 5, 4, OWN],
        [-3, 2, -4, 3, 7, 4, OWN], [-2.5, 5, 3, 2.5, 9, 7, OWN], [-2, 9, 4, -1, 14, 5, OWN], [1, 9, 4, 2, 14, 5, OWN],
        [-1.5, 3, -5, 1.5, 6, -4, C.white],
    ]),
    // long legs, the tall neck
    "minecraft:llama": model([
        [-5, 0, -7, -1, 14, -3, OWN], [1, 0, -7, 5, 14, -3, OWN], [-5, 0, 5, -1, 14, 9, OWN], [1, 0, 5, 5, 14, 9, OWN],
        [-6, 13, -9, 6, 23, 10, OWN], [-4, 20, 7, 4, 36, 13, OWN], [-2, 30, 13, 2, 34, 17, OWN],
        [-4, 36, 9, -2, 39, 11, OWN], [2, 36, 9, 4, 39, 11, OWN],
    ]),
    // horns and a beard
    "minecraft:goat": model([
        [-4, 0, -6, -1, 10, -3, OWN], [1, 0, -6, 4, 10, -3, OWN], [-4, 0, 3, -1, 10, 6, OWN], [1, 0, 3, 4, 10, 6, OWN],
        [-4.5, 9, -8, 4.5, 18, 8, OWN], [-2.5, 13, 7, 2.5, 19, 15, OWN], [-2.5, 19, 9, -1, 25, 10.5, C.lightGrey],
        [1, 19, 9, 2.5, 25, 10.5, C.lightGrey], [-1, 10, 13, 1, 13, 14.5, C.lightGrey],
    ]),
    // yellow and black stripes, eyes, the stinger, pale wings
    "minecraft:bee": model([
        [-3.5, 0, -5, 3.5, 7, 5, OWN], [-3.55, -0.05, -1.5, 3.55, 7.05, 0, C.black], [-3.55, -0.05, 1.5, 3.55, 7.05, 3, C.black],
        [-3.5, 2, 5, -1.5, 5, 5.05, C.black], [1.5, 2, 5, 3.5, 5, 5.05, C.black], [-0.5, 2, -6, 0.5, 3, -5, C.charcoal],
        [-4.5, 7, -2, -0.5, 7.5, 2, C.icy], [0.5, 7, -2, 4.5, 7.5, 2, C.icy],
    ]),
    // a flat body, gills, the tail fin, four little legs
    "minecraft:axolotl": model([
        [-4, 0, -5, 4, 4, 5, OWN], [-4, 0, 5, 4, 5, 10, OWN], [-6, 2, 6, -4, 6, 8, C.magenta], [4, 2, 6, 6, 6, 8, C.magenta],
        [-3, 5, 6, 3, 6.5, 8, C.magenta], [-0.5, 0, -14, 0.5, 5, -5, OWN],
        [-6, 0, 2, -4, 1, 4, OWN], [4, 0, 2, 6, 1, 4, OWN], [-6, 0, -4, -4, 1, -2, OWN], [4, 0, -4, 6, 1, -2, OWN],
    ]),
});

/** Look-alikes drawn with another mob's model (their own colour where the model says OWN). @type {Readonly<Record<string, string>>} */
export const MODEL_ALIASES = Object.freeze({
    "minecraft:villager": "minecraft:villager_v2",
    "minecraft:husk": "minecraft:zombie",
    "minecraft:drowned": "minecraft:zombie",
    "minecraft:stray": "minecraft:skeleton",
    "minecraft:wither_skeleton": "minecraft:skeleton",
    "minecraft:bogged": "minecraft:skeleton",
    "minecraft:cave_spider": "minecraft:spider",
    "minecraft:ocelot": "minecraft:cat",
    "minecraft:donkey": "minecraft:horse",
    "minecraft:mule": "minecraft:horse",
    "minecraft:skeleton_horse": "minecraft:horse",
    "minecraft:zombie_horse": "minecraft:horse",
    "minecraft:trader_llama": "minecraft:llama",
});

/** @param {object} o @param {string} k */
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/**
 * The model of an entity type (its own, or its look-alike's), or undefined: that entity stays one box.
 * @param {string} typeId
 * @returns {ReadonlyArray<Readonly<ModelPart>> | undefined}
 */
export function modelOf(typeId) {
    if (typeof typeId !== "string") return undefined;
    if (own(MOB_MODELS, typeId)) return MOB_MODELS[typeId];
    return own(MODEL_ALIASES, typeId) ? MOB_MODELS[MODEL_ALIASES[typeId]] : undefined;
}

/**
 * Places a model for one entity: turned by `yaw` (degrees, the Bedrock convention: 0 faces +z, 90 faces −x), scaled so
 * its top meets the top of the AABB (center ± extent; the feet are the bottom centre), OWN parts in `ownAlbedo`.
 * null without a usable yaw or box (the entity stays one box).
 * @param {ReadonlyArray<Readonly<ModelPart>>} parts
 * @param {{ center: Vec3, extent: Vec3, yaw?: number }} e
 * @param {number} ownAlbedo
 * @returns {PlacedModel | null}
 */
export function placeModel(parts, e, ownAlbedo) {
    const yaw = e.yaw;
    if (typeof yaw !== "number" || !Number.isFinite(yaw) || !parts.length) return null;
    let top = 0;
    for (const p of parts) top = Math.max(top, p[4]);
    const height = 2 * e.extent.y;
    if (!(top > 0) || !(height > 0) || !Number.isFinite(height)) return null;
    const k = height / top; // blocks per model pixel
    const th = (yaw * Math.PI) / 180, cs = Math.cos(th), sn = Math.sin(th);
    const feet = { x: e.center.x, y: e.center.y - e.extent.y, z: e.center.z };
    const placed = parts.map((p) => ({
        min: { x: p[0] * k, y: p[1] * k, z: p[2] * k },
        max: { x: p[3] * k, y: p[4] * k, z: p[5] * k },
        albedo: p[6] === OWN ? ownAlbedo : p[6],
    }));
    const min = { x: Infinity, y: Infinity, z: Infinity }, max = { x: -Infinity, y: -Infinity, z: -Infinity };
    for (const q of placed) {
        for (const X of [q.min.x, q.max.x]) {
            for (const Z of [q.min.z, q.max.z]) {
                const wx = feet.x + X * cs - Z * sn, wz = feet.z + X * sn + Z * cs;
                if (wx < min.x) min.x = wx;
                if (wx > max.x) max.x = wx;
                if (wz < min.z) min.z = wz;
                if (wz > max.z) max.z = wz;
            }
        }
        if (feet.y + q.min.y < min.y) min.y = feet.y + q.min.y;
        if (feet.y + q.max.y > max.y) max.y = feet.y + q.max.y;
    }
    return { parts: placed, feet, cs, sn, min, max };
}

const EPS = 1e-12;

/**
 * The nearest part a ray meets (core/raymath.js rayBox's rules in the model's frame: a part behind the origin or around
 * it is a miss) closer than tMax: its distance (world blocks: the turn keeps |d|), its face as a world Direction name
 * (the turned normal's dominant horizontal axis; Up / Down as they are) and its albedo; null when the ray passes between
 * the parts. No allocation but the answer.
 * @param {PlacedModel} m
 * @param {Vec3} o ray origin @param {Vec3} d unit direction @param {number} tMax
 * @returns {{ t: number, face: string, albedo: number } | null}
 */
export function rayModel(m, o, d, tMax) {
    const cs = m.cs, sn = m.sn;
    const rx = o.x - m.feet.x, rz = o.z - m.feet.z;
    const ox = rx * cs + rz * sn, oy = o.y - m.feet.y, oz = -rx * sn + rz * cs;
    const dx = d.x * cs + d.z * sn, dy = d.y, dz = -d.x * sn + d.z * cs;
    const px = Math.abs(dx) < EPS, py = Math.abs(dy) < EPS, pz = Math.abs(dz) < EPS;
    let bestT = tMax, bestAxis = -1, bestSide = 0, bestAlbedo = 0;
    const parts = m.parts;
    for (let p = 0; p < parts.length; p++) {
        const q = parts[p], mn = q.min, mx = q.max;
        let t0 = -Infinity, t1 = Infinity, axis = -1, side = 0;
        if (px) {
            if (ox < mn.x || ox > mx.x) continue;
        } else {
            const tn = ((dx > 0 ? mn.x : mx.x) - ox) / dx, tf = ((dx > 0 ? mx.x : mn.x) - ox) / dx;
            if (tn > t0) { t0 = tn; axis = 0; side = dx > 0 ? 0 : 1; }
            if (tf < t1) t1 = tf;
        }
        if (py) {
            if (oy < mn.y || oy > mx.y) continue;
        } else {
            const tn = ((dy > 0 ? mn.y : mx.y) - oy) / dy, tf = ((dy > 0 ? mx.y : mn.y) - oy) / dy;
            if (tn > t0) { t0 = tn; axis = 1; side = dy > 0 ? 0 : 1; }
            if (tf < t1) t1 = tf;
        }
        if (pz) {
            if (oz < mn.z || oz > mx.z) continue;
        } else {
            const tn = ((dz > 0 ? mn.z : mx.z) - oz) / dz, tf = ((dz > 0 ? mx.z : mn.z) - oz) / dz;
            if (tn > t0) { t0 = tn; axis = 2; side = dz > 0 ? 0 : 1; }
            if (tf < t1) t1 = tf;
        }
        if (axis < 0 || t0 > t1 || t0 < 0 || !(t0 < bestT)) continue;
        bestT = t0; bestAxis = axis; bestSide = side; bestAlbedo = q.albedo;
    }
    if (bestAxis < 0) return null;
    if (bestAxis === 1) return { t: bestT, face: bestSide === 0 ? "Down" : "Up", albedo: bestAlbedo };
    // the outward normal of the face struck (−axis entering through the low side), turned back into the world
    const n = bestSide === 0 ? -1 : 1;
    const nx = bestAxis === 0 ? n : 0, nz = bestAxis === 2 ? n : 0;
    const wx = nx * cs - nz * sn, wz = nx * sn + nz * cs;
    const face = Math.abs(wx) >= Math.abs(wz) ? (wx > 0 ? "East" : "West") : (wz > 0 ? "South" : "North");
    return { t: bestT, face, albedo: bestAlbedo };
}
