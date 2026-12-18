// Unit tests for engine/entities.js — the entity query of the camera (the picture's cameraEntities and
// ctx.visibleEntities run it), over a fake Dimension whose getEntities cuts like the engine: maxDistance, then the
// `closest` nearest in EVERY direction; `type` returns that type alone; with excludeGameModes it returns players only
// (F45).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { visibleEntities, CAMERA_QUERY_MAX, VIEW_ASPECT, BOX_REACH, BOX_SLACK, BOX_PAD, LARGE_TYPES, SPECTATOR } from "../../src/behavior_pack/scripts/engine/entities.js";
import { cameraEntities, entitySnap, ENTITY_MAX, ENTITY_RADIUS } from "../../src/behavior_pack/scripts/engine/capture_world.js";
import { QUERY_MAX, viewHalfAngle, sphereInCone } from "../../src/behavior_pack/scripts/core/entity_view.js";
import { forwardFromRotation } from "../../src/behavior_pack/scripts/core/raymath.js";
import { zoomFov } from "../../src/behavior_pack/scripts/core/zoom.js";
import { runCapture } from "../../src/behavior_pack/scripts/core/capture_plan.js";
import { MOB_MODELS, placeModel } from "../../src/behavior_pack/scripts/core/mobmodels.js";
import { createFakeWorld } from "./fakeworld.mjs";

const DEG = Math.PI / 180;
/** The photographer's eye and view: looking south (+z), level, 1× (60°), 4:3. */
const EYE = { x: 8.5, y: -58.38, z: 8.5 };
const VIEW = { dir: forwardFromRotation(0, 0), vfov: zoomFov(1), aspect: 4 / 3 };
const FEET_Y = -60;
/** Collision boxes [width, height] (the vanilla data of BDS 1.26.66.1: the 20 mobs with a model, and the largest ones). */
const SIZES = /** @type {Record<string, [number, number]>} */ ({
    "minecraft:chicken": [0.6, 0.8], "minecraft:cow": [0.9, 1.3], "minecraft:sheep": [0.9, 1.3], "minecraft:player": [0.6, 1.8],
    "minecraft:zombie": [0.6, 1.9], "minecraft:ghast": [4.02, 4], "minecraft:pig": [0.9, 0.9], "minecraft:arrow": [0.25, 0.25],
    "minecraft:skeleton": [0.6, 1.9], "minecraft:creeper": [0.6, 1.8], "minecraft:spider": [1.4, 0.9], "minecraft:villager_v2": [0.6, 1.9],
    "minecraft:wolf": [0.6, 0.8], "minecraft:cat": [0.48, 0.56], "minecraft:horse": [1.4, 1.6], "minecraft:iron_golem": [1.4, 2.9],
    "minecraft:fox": [0.7, 0.6], "minecraft:rabbit": [0.67, 0.67], "minecraft:llama": [0.9, 1.87], "minecraft:goat": [0.9, 1.3],
    "minecraft:bee": [0.55, 0.5], "minecraft:axolotl": [0.75, 0.42], "minecraft:ender_dragon": [13, 4], "minecraft:happy_ghast": [4, 4],
});

let ids = 0;
/**
 * An entity standing at (x, FEET_Y, z) — or at `y` — that counts its reads.
 * @param {string} typeId @param {number} x @param {number} z @param {Record<string, any>} [o]
 */
function ent(typeId, x, z, o = {}) {
    const [w, h] = (SIZES[typeId] ?? [0.6, 1.8]).map((v) => v * (o.scale ?? 1));
    const loc = { x, y: o.y ?? FEET_Y, z };
    const reads = { location: 0, aabb: 0, effect: 0, mode: 0 };
    return {
        typeId, id: o.id ?? `-${1000 + ++ids}`, name: o.name, isValid: o.isValid ?? true, reads,
        get location() {
            reads.location++;
            if (o.gone) throw new Error("gone");
            return { ...loc };
        },
        getAABB() {
            reads.aabb++;
            if (o.noBox) throw new Error("no box");
            return { center: { x: loc.x, y: loc.y + h / 2, z: loc.z }, extent: { x: w / 2, y: h / 2, z: w / 2 } };
        },
        getEffect(/** @type {string} */ k) {
            reads.effect++;
            return o.invisible && k === "invisibility" ? { typeId: "invisibility" } : undefined;
        },
        getGameMode() {
            reads.mode++;
            return o.mode ?? "Survival";
        },
        getRotation: () => ({ x: 0, y: o.yaw ?? 0 }),
        getComponent: () => undefined,
    };
}
/** A point `d` blocks from the eye (on the ground), `deg` off the view direction toward +x. */
const off = (deg, d) => [EYE.x + Math.sin(deg * DEG) * d, EYE.z + Math.cos(deg * DEG) * d];

/** A Dimension whose getEntities answers like BDS 1.26.66.1. @param {any[]} entities */
function fakeDim(entities) {
    const dim = {
        /** @type {any[]} */
        queries: [],
        entities,
        getEntities(/** @type {any} */ q) {
            dim.queries.push(q);
            const d = (/** @type {any} */ e) => { const l = e.__loc; return Math.hypot(l.x - q.location.x, l.y - q.location.y, l.z - q.location.z); };
            for (const e of dim.entities) { const r = e.reads.location; try { e.__loc = e.location; } catch { e.__loc = { x: 1e9, y: 0, z: 0 }; } e.reads.location = r; }
            let list = dim.entities.filter((e) => (q.type === undefined || e.typeId === q.type) && !(q.excludeTypes ?? []).includes(e.typeId) && (q.maxDistance === undefined || d(e) <= q.maxDistance));
            if (q.excludeGameModes) list = list.filter((e) => e.typeId === "minecraft:player" && !q.excludeGameModes.includes(e.getGameMode())); // F45
            if (q.closest !== undefined) list = [...list].sort((a, b) => d(a) - d(b)).slice(0, q.closest);
            return list;
        },
    };
    return dim;
}

/** A CaptureWorld over a fake voxel world (the capture core's own reads; no entities: they come in the params). */
function worldAdapter(world) {
    return {
        getBlockFromRay(l, d, o) {
            const h = world.getBlockFromRay(l, d, o);
            return h ? { face: h.face, faceLocation: h.faceLocation, block: { typeId: h.block.typeId, location: h.block.location } } : h;
        },
        isChunkLoaded: (l) => world.isChunkLoaded(l), getLightLevel: (l) => world.getLightLevel(l), getSkyLightLevel: (l) => world.getSkyLightLevel(l),
        mapColor: () => undefined, blockName: () => "tile.grass.name",
    };
}

/** n chickens beside and behind the photographer (90°…270° off the view), 2–12 blocks away: nearer than anything ahead. */
function crowd(n) {
    return Array.from({ length: n }, (_, i) => {
        const [x, z] = off(90 + (i % 19) * 10, 2 + (i % 11));
        return ent("minecraft:chicken", x, z);
    });
}
/** The v0.1 query (engine/capture_world.js cameraEntities and ctx.visibleEntities before v0.2): closest 2 × n, then the filters. */
function oldQuery(dim, origin, radius, n, self) {
    const found = dim.getEntities({ location: origin, maxDistance: radius, excludeTypes: [], closest: Math.max(1, 2 * n) });
    const out = [];
    for (const e of found) {
        if (!e.isValid || (self && e.id === self.id)) continue;
        if (e.typeId === "minecraft:player" && String(e.getGameMode()) === "Spectator") continue;
        if (e.getEffect("invisibility") !== undefined) continue;
        const l = e.location;
        out.push({ e, d: (l.x - origin.x) ** 2 + (l.y - origin.y) ** 2 + (l.z - origin.z) ** 2 });
    }
    out.sort((a, b) => a.d - b.d);
    return out.slice(0, n).map((x) => x.e);
}

test("a crowd beside and behind the photographer never hides a mob in the frame: 60 or 140 chickens (all nearer), one cow 30 blocks ahead — the cow is in the picture's entities (the old closest: 2 × n query lost it from 128 entities on)", () => {
    for (const n of [60, 140, 400]) {
        const chickens = crowd(n);
        const cow = ent("minecraft:cow", ...off(5, 30));
        const self = ent("minecraft:player", EYE.x, EYE.z, { id: "-1" });
        const dim = fakeDim([...chickens, cow, self]);
        const got = cameraEntities(dim, EYE, ENTITY_RADIUS, ENTITY_MAX, self, [], VIEW);
        assert.deepEqual(got.map((e) => e.typeId), ["minecraft:cow"], `${n} chickens: the cow, and only it (nothing else is in view)`);
        assert.equal(got[0], cow);
        // the same scene through ctx.visibleEntities' arguments
        assert.deepEqual(visibleEntities(dim, EYE, 96, 64, { self, view: VIEW, hiddenTypes: [] }), [cow]);
        // the regression scene is real: the old query misses the cow as soon as 2 × 64 entities stand nearer
        const old = oldQuery(fakeDim([...crowd(n), cow, self]), EYE, 96, 64, self);
        assert.equal(old.some((e) => e.typeId === "minecraft:cow"), n < 2 * ENTITY_MAX - 1, `${n} chickens: the v0.1 query ${n < 127 ? "still found" : "lost"} the cow`);
    }
    // a small n shows it with the task's own numbers: 60 chickens, the nearest 24 in view (the thermal view's cut)
    const chickens = crowd(60);
    const cow = ent("minecraft:cow", ...off(-8, 24));
    const dim = fakeDim([...chickens, cow]);
    assert.deepEqual(visibleEntities(dim, EYE, 64, 24, { view: VIEW }), [cow]);
    assert.equal(oldQuery(fakeDim([...crowd(60), cow]), EYE, 64, 24, null).includes(cow), false, "closest 48: sixty chickens fill it");
});

test("the query is wide and never filters game modes in the engine (F45); the costly reads go only to what is in view", () => {
    const chickens = crowd(300);
    const cow = ent("minecraft:cow", ...off(0, 40));
    const pig = ent("minecraft:pig", ...off(20, 12));
    const self = ent("minecraft:player", EYE.x, EYE.z, { id: "-1" });
    const dim = fakeDim([...chickens, cow, pig, self]);
    const got = visibleEntities(dim, EYE, 96, 64, { self, view: VIEW, hiddenTypes: ["minecraft:item", "minecraft:arrow"] });
    assert.deepEqual(got, [pig, cow], "nearest first");
    const large = LARGE_TYPES.map((t) => t.type);
    assert.deepEqual(large, ["minecraft:ender_dragon"]);
    assert.equal(dim.queries.length, 1 + large.length, "one wide engine query, and one by type for each type with its own reach");
    const q = dim.queries[0];
    assert.deepEqual(q.location, EYE);
    assert.equal(q.maxDistance, 96);
    assert.equal(q.closest, CAMERA_QUERY_MAX);
    assert.ok(CAMERA_QUERY_MAX >= 4 * QUERY_MAX && CAMERA_QUERY_MAX >= 8 * 2 * ENTITY_MAX, "far wider than the old 2 × n");
    assert.deepEqual(q.excludeTypes, ["minecraft:item", "minecraft:arrow", ...large], "the hidden types, and the large ones (asked for by type: never read twice)");
    assert.equal("excludeGameModes" in q, false, "never excludeGameModes: it drops every mob (F45)");
    assert.deepEqual(Object.keys(q).sort(), ["closest", "excludeTypes", "location", "maxDistance"]);
    assert.deepEqual(dim.queries.slice(1), large.map((type) => ({ type, location: EYE, maxDistance: 96 })), "by type: no cut, no game-mode filter");
    // without a view there is no location test to widen: the one wide query, the large types in it
    const dim1 = fakeDim([ent("minecraft:cow", ...off(0, 40)), ent("minecraft:pig", ...off(20, 12))]);
    visibleEntities(dim1, EYE, 96, 64, { hiddenTypes: ["minecraft:item"] });
    assert.deepEqual(dim1.queries, [{ location: EYE, maxDistance: 96, excludeTypes: ["minecraft:item"], closest: CAMERA_QUERY_MAX }]);
    // one location read each; a box only for those whose location passes the wide cone; the rest only for those in view
    assert.ok(chickens.every((e) => e.reads.location === 1), "one location read per entity of the query");
    const boxed = chickens.filter((e) => e.reads.aabb > 0);
    assert.ok(boxed.length > 0 && boxed.length < 120, `only the neighbours within ${BOX_REACH} blocks get a box read (${boxed.length} of 300)`);
    const half = viewHalfAngle(VIEW.vfov, VIEW.aspect);
    for (const e of chickens) {
        assert.equal(e.reads.aabb, sphereInCone(EYE, VIEW.dir, e.__loc, BOX_REACH, half) ? 1 : 0, "a box read exactly for a location within BOX_REACH of the picture's cone");
    }
    assert.ok(boxed.every((e) => Math.hypot(e.__loc.x - EYE.x, e.__loc.y - EYE.y, e.__loc.z - EYE.z) <= BOX_REACH / Math.sin(Math.PI / 2 - half) + 1e-9), "…for this crowd (90° and more off): only near the eye");
    assert.ok(chickens.filter((e) => e.reads.aabb === 0).length > 180);
    assert.ok(chickens.every((e) => e.reads.effect === 0 && e.reads.mode === 0), "no effect or game-mode read for anything out of view");
    assert.deepEqual([cow.reads, pig.reads], [{ location: 1, aabb: 1, effect: 1, mode: 0 }, { location: 1, aabb: 1, effect: 1, mode: 0 }]);
});

test("the rules: not self, no spectators, no invisible ones (unless asked), no invalid or vanished entities, hidden types excluded by the engine; a failing query is empty and reported", () => {
    const self = ent("minecraft:player", EYE.x, EYE.z, { id: "-1", name: "Alex" });
    const sheep = ent("minecraft:sheep", ...off(0, 3));
    const spec = ent("minecraft:player", ...off(5, 4), { mode: SPECTATOR, name: "Ghost" });
    const bob = ent("minecraft:player", ...off(-5, 5), { name: "Bob" });
    const hidden = ent("minecraft:zombie", ...off(10, 6), { invisible: true });
    const arrow = ent("minecraft:arrow", ...off(0, 7));
    const invalid = ent("minecraft:chicken", ...off(0, 8), { isValid: false });
    const gone = ent("minecraft:chicken", ...off(0, 9), { gone: true });
    const noBox = ent("minecraft:pig", ...off(-10, 10), { noBox: true });
    const cow = ent("minecraft:cow", ...off(0, 12));
    const far = ent("minecraft:pig", ...off(0, 200));
    const all = [far, cow, noBox, gone, invalid, arrow, hidden, bob, spec, sheep, self];
    const types = (list) => list.map((e) => e.name ?? e.typeId);
    for (const view of [VIEW, undefined]) {
        const dim = fakeDim(all);
        const o = { self, hiddenTypes: ["minecraft:arrow"], view };
        assert.deepEqual(types(visibleEntities(dim, EYE, 96, 64, o)), ["minecraft:sheep", "Bob", "minecraft:pig", "minecraft:cow"], `view ${view ? "given" : "absent"}`);
        assert.deepEqual(types(visibleEntities(dim, EYE, 96, 64, { ...o, includeInvisible: true })), ["minecraft:sheep", "Bob", "minecraft:zombie", "minecraft:pig", "minecraft:cow"]);
        assert.deepEqual(types(visibleEntities(dim, EYE, 96, 2, o)), ["minecraft:sheep", "Bob"], "the nearest n");
        assert.deepEqual(visibleEntities(dim, EYE, 96, 0, o), []);
        assert.deepEqual(types(visibleEntities(dim, EYE, 96, 64, { hiddenTypes: ["minecraft:arrow"], view })).slice(0, 2), ["Alex", "minecraft:sheep"], "no self given: the photographer counts");
    }
    const errors = [];
    assert.deepEqual(visibleEntities({ getEntities: () => { throw new Error("x"); } }, EYE, 96, 64, { view: VIEW, onError: (e) => errors.push(String(e)) }), []);
    assert.deepEqual(errors, ["Error: x"]);
    assert.deepEqual(visibleEntities({ getEntities: () => { throw new Error("x"); } }, EYE, 96, 64), [], "no onError: still empty, no throw");
    assert.deepEqual(visibleEntities({ getEntities: () => undefined }, EYE, 96, 64, { view: VIEW }), []);
    // an unusable view (no direction, a FOV out of range) is no view: the nearest n around
    const dim = fakeDim([ent("minecraft:cow", ...off(180, 5))]);
    assert.equal(visibleEntities(dim, EYE, 96, 64, { view: { dir: /** @type {any} */ (null), vfov: 60 } }).length, 1);
    assert.equal(visibleEntities(dim, EYE, 96, 64, { view: { dir: VIEW.dir, vfov: 0 } }).length, 1);
    assert.equal(visibleEntities(dim, EYE, 96, 64, { view: VIEW }).length, 0, "behind the photographer: not in the picture");
});

test("without a view: the nearest n around the origin, and the entities filtered in JavaScript no longer use up the query's cut (n 1 beside the photographer and an invisible mob found nothing before)", () => {
    const self = ent("minecraft:player", EYE.x, EYE.z, { id: "-1" });
    const ghost = ent("minecraft:zombie", ...off(90, 1), { invisible: true });
    const cow = ent("minecraft:cow", ...off(180, 6));
    const pig = ent("minecraft:pig", ...off(0, 9));
    const dim = fakeDim([pig, cow, ghost, self]);
    assert.deepEqual(visibleEntities(dim, EYE, 96, 1, { self }), [cow], "behind counts when no view is given");
    assert.deepEqual(visibleEntities(dim, EYE, 96, 64, { self }), [cow, pig]);
    assert.deepEqual(oldQuery(fakeDim([pig, cow, ghost, self]), EYE, 96, 1, self), [], "the old closest: 2 held only the photographer and the invisible zombie");
    assert.ok(ghost.reads.aabb === 0 && cow.reads.aabb === 0, "no box read without a view");
});

test("the picture's cone: the FOV of the zoom used and the aspect decide; a mob's box counts, not only its feet; the box test's slack keeps what core/capture_plan.js may still draw", () => {
    const half1 = viewHalfAngle(zoomFov(1), 4 / 3) / DEG, half2 = viewHalfAngle(zoomFov(2), 4 / 3) / DEG;
    assert.ok(half1 > 43 && half1 < 44.5 && half2 > 25 && half2 < 26.5, `${half1}, ${half2}`);
    assert.equal(VIEW_ASPECT, 4 / 3);
    // 35° off, 40 blocks out: in the 1× picture, outside the 2× one
    const cow = ent("minecraft:cow", ...off(35, 40));
    assert.deepEqual(visibleEntities(fakeDim([cow]), EYE, 96, 64, { view: VIEW }), [cow]);
    assert.deepEqual(visibleEntities(fakeDim([cow]), EYE, 96, 64, { view: { ...VIEW, vfov: zoomFov(2) } }), []);
    assert.deepEqual(visibleEntities(fakeDim([cow]), EYE, 96, 64, { view: { dir: VIEW.dir, vfov: zoomFov(2) } }), [], "the default aspect is 4:3");
    assert.deepEqual(visibleEntities(fakeDim([cow]), EYE, 96, 64, { view: { ...VIEW, vfov: zoomFov(2), aspect: 3 } }), [cow], "a wide picture reaches it");
    // the view direction: looking east the mob straight south is out, one east is in
    const south = ent("minecraft:pig", ...off(0, 20)), east = ent("minecraft:sheep", EYE.x - 20, EYE.z);
    const lookingWest = { ...VIEW, dir: forwardFromRotation(90, 0) }; // yaw 90 faces −x
    assert.deepEqual(visibleEntities(fakeDim([south, east]), EYE, 96, 64, { view: lookingWest }), [east]);
    // looking down at a mob at one's feet; looking up it is gone
    const below = ent("minecraft:chicken", EYE.x + 0.2, EYE.z + 2.5);
    assert.deepEqual(visibleEntities(fakeDim([below]), EYE, 96, 64, { view: { ...VIEW, dir: forwardFromRotation(0, 40) } }), [below]);
    assert.deepEqual(visibleEntities(fakeDim([below]), EYE, 96, 64, { view: { ...VIEW, dir: forwardFromRotation(0, -80) } }), []);
    // a ghast (4 × 4 × 4) whose feet are 49° off, 30 blocks out, 6 blocks up: its box reaches into the picture
    const [gx, gz] = off(49, 30);
    const ghast = ent("minecraft:ghast", gx, gz, { y: FEET_Y + 6 });
    assert.deepEqual(visibleEntities(fakeDim([ghast]), EYE, 96, 64, { view: VIEW }), [ghast]);
    // the same place for a chicken: outside (its feet pass the wide location test, its box does not reach)
    const chicken = ent("minecraft:chicken", gx, gz, { y: FEET_Y + 6 });
    assert.deepEqual(visibleEntities(fakeDim([chicken]), EYE, 96, 64, { view: VIEW }), []);
    assert.deepEqual(chicken.reads, { location: 1, aabb: 1, effect: 0, mode: 0 }, "dropped by its box, before the other reads");
    // a mob standing around the photographer (the eye inside its slack sphere) is always kept
    const hug = ent("minecraft:cow", EYE.x - 0.4, EYE.z - 0.3);
    assert.deepEqual(visibleEntities(fakeDim([hug]), EYE, 96, 64, { view: VIEW }), [hug]);
    // the slack: everything core/capture_plan.js keeps (the box's bounding sphere in the same cone) is kept here —
    // random mobs around the frame's edge
    assert.ok(BOX_SLACK >= 1 && BOX_PAD >= 0 && BOX_REACH >= 4.9, "the wide location test covers a ghast's box");
    let seed = 11;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    const half = viewHalfAngle(VIEW.vfov, VIEW.aspect);
    let kept = 0, dropped = 0;
    for (let k = 0; k < 3000; k++) {
        const type = ["minecraft:chicken", "minecraft:cow", "minecraft:ghast", "minecraft:player"][k % 4];
        const [x, z] = off(rnd() * 360, 0.5 + rnd() * 60);
        const e = ent(type, x, z, { y: FEET_Y + rnd() * 12 - 2 });
        const got = visibleEntities(fakeDim([e]), EYE, 96, 64, { view: VIEW }).length === 1;
        const box = e.getAABB();
        const c = { x: box.center.x - EYE.x, y: box.center.y - EYE.y, z: box.center.z - EYE.z };
        const dist = Math.hypot(c.x, c.y, c.z), r = Math.hypot(box.extent.x, box.extent.y, box.extent.z);
        const coreKeeps = dist <= r || Math.acos(Math.max(-1, Math.min(1, c.z / dist))) <= half + Math.asin(Math.min(1, r / dist)) + 1e-9;
        if (coreKeeps) assert.equal(got, true, `the core would draw it: ${type} at ${JSON.stringify(e.__loc ?? box.center)}`);
        if (got) kept++;
        else dropped++;
    }
    assert.ok(kept > 300 && dropped > 1500, `the test is no pass-through (${kept} kept, ${dropped} dropped)`);
});

test("an ender dragon beside the photographer (its box is 13 × 4 × 13: the far corner 10 blocks from its feet): feet outside the picture's cone by more than BOX_REACH, a part of the box in the picture — it is among the picture's entities and the capture draws it; behind the photographer it is not; a hidden type is not asked for", () => {
    const large = LARGE_TYPES.find((t) => t.type === "minecraft:ender_dragon");
    assert.ok(large && large.reach >= Math.hypot(6.5, 4, 6.5) && large.reach < 12, "its reach covers the box's far top corner (10.02)");
    assert.ok(LARGE_TYPES.every((t) => t.reach > BOX_REACH));
    assert.ok(Math.hypot(SIZES["minecraft:ghast"][0] / 2, SIZES["minecraft:ghast"][1], SIZES["minecraft:ghast"][0] / 2) < BOX_REACH, "the next largest boxes (the ghasts) are within BOX_REACH");
    // feet 13 blocks to the side and 4 ahead: 73° off the view axis (the cone: 43.9°; BOX_REACH at 13.7 blocks adds
    // 21.4°: not enough). Its box reaches to 6.5 blocks from the axis, 10.5 blocks ahead: inside the picture's edge (37.6°)
    const dragon = ent("minecraft:ender_dragon", EYE.x - 13, EYE.z + 4, { yaw: 30 });
    const d = Math.hypot(13, 4, EYE.y - FEET_Y), angle = Math.acos(4 / d) / DEG;
    const half = viewHalfAngle(VIEW.vfov, VIEW.aspect) / DEG;
    assert.ok(angle > half + Math.asin(BOX_REACH / d) / DEG + 5 && angle < half + Math.asin(large.reach / d) / DEG, `the feet are ${angle.toFixed(1)}° off: past BOX_REACH's margin, within the dragon's own`);
    const chickens = crowd(140);
    const cow = ent("minecraft:cow", ...off(3, 30));
    const dim = fakeDim([...chickens, dragon, cow]);
    assert.deepEqual(visibleEntities(dim, EYE, 96, 64, { view: VIEW }), [dragon, cow], "nearest first, the crowd beside left out");
    assert.deepEqual(dragon.reads, { location: 1, aabb: 1, effect: 1, mode: 0 }, "read once (the wide query leaves its type out)");
    // the capture draws it: the picture with the query's entities has the dragon's pixels, as the picture with every entity
    const world = createFakeWorld();
    world.fill(-40, -61, -40, 60, -61, 60, "grass_block");
    const adapter = worldAdapter(world);
    const shot = (list) => runCapture({ origin: EYE, yaw: 0, pitch: 0, w: 80, h: 60, vfov: VIEW.vfov, maxReach: 96, entities: list.map(entitySnap).filter(Boolean), mobModels: true, plantPass: true, adaptive: false }, adapter);
    const inView = shot(visibleEntities(dim, EYE, 96, 64, { view: VIEW })), every = shot([dragon, cow, ...chickens]);
    assert.deepEqual(inView.words, every.words);
    const px = inView.mobs.find(([k]) => k === "entity.ender_dragon.name");
    assert.ok(px && px[1] === 1 && inView.stats.entities > 100, `the dragon is in the picture (${inView.stats.entities} entity pixels of 4,800)`);
    // behind the photographer: out of the picture (asked for, read, dropped by its box)
    const behind = ent("minecraft:ender_dragon", ...off(180, 30));
    assert.deepEqual(visibleEntities(fakeDim([behind, cow]), EYE, 96, 64, { view: VIEW }), [cow]);
    // straight above while looking level, 30 blocks up: not in the picture either
    const above = ent("minecraft:ender_dragon", EYE.x, EYE.z, { y: FEET_Y + 30 });
    assert.deepEqual(visibleEntities(fakeDim([above]), EYE, 96, 64, { view: VIEW }), []);
    // the photographer inside the box (standing under a perched dragon): always kept
    const over = ent("minecraft:ender_dragon", EYE.x + 5, EYE.z - 5, { y: FEET_Y - 1 });
    assert.deepEqual(visibleEntities(fakeDim([over]), EYE, 96, 64, { view: { ...VIEW, dir: forwardFromRotation(0, -80) } }), [over]);
    // beyond the radius by its feet: not asked for; a caller that hides the type: no query by type, and it stays hidden
    assert.deepEqual(visibleEntities(fakeDim([dragon]), EYE, 10, 64, { view: VIEW }), []);
    const dimH = fakeDim([dragon, cow]);
    assert.deepEqual(visibleEntities(dimH, EYE, 96, 64, { view: VIEW, hiddenTypes: ["minecraft:ender_dragon"] }), [cow]);
    assert.equal(dimH.queries.length, 1);
    // a server that fails the query by type: the rest of the picture's entities are still returned
    const dimF = fakeDim([dragon, cow]);
    const real = dimF.getEntities;
    dimF.getEntities = (q) => { if (q.type) throw new Error("unknown type"); return real(q); };
    assert.deepEqual(visibleEntities(dimF, EYE, 96, 64, { view: VIEW }), [cow]);
    // without a view: the plain nearest, the dragon among them, read once
    const dimN = fakeDim([dragon, cow]);
    assert.deepEqual(visibleEntities(dimN, EYE, 96, 64, {}), [dragon, cow]);
    assert.equal(dimN.queries.length, 1);
});

test("the box test's sphere holds every placed mob model: core/capture_plan.js keeps a model by the bounding sphere of its own box — turned by the body yaw, scaled by the height, longer than the mob's square box — and that sphere lies inside BOX_SLACK × the box's half-diagonal + BOX_PAD around the box centre, and inside BOX_REACH around the feet (adults and babies, every yaw)", () => {
    let models = 0;
    for (const [type, parts] of Object.entries(MOB_MODELS)) {
        const size = SIZES[type];
        assert.ok(size, `${type}: a collision box in this test's table`);
        for (const scale of [1, 0.5]) {
            const w = size[0] * scale, h = size[1] * scale;
            for (let yaw = -180; yaw < 180; yaw += 15) {
                const e = { center: { x: 0, y: h / 2, z: 0 }, extent: { x: w / 2, y: h / 2, z: w / 2 }, yaw };
                const m = placeModel(parts, e, 0);
                assert.ok(m);
                const c = { x: (m.min.x + m.max.x) / 2, y: (m.min.y + m.max.y) / 2, z: (m.min.z + m.max.z) / 2 };
                const r = Math.hypot(m.max.x - c.x, m.max.y - c.y, m.max.z - c.z);
                const fromBox = Math.hypot(c.x - e.center.x, c.y - e.center.y, c.z - e.center.z) + r;
                const sphere = BOX_SLACK * Math.hypot(e.extent.x, e.extent.y, e.extent.z) + BOX_PAD;
                assert.ok(fromBox <= sphere, `${type} ×${scale} at yaw ${yaw}: the model reaches ${fromBox.toFixed(2)} from the box centre, the box test's sphere ${sphere.toFixed(2)}`);
                assert.ok(Math.hypot(c.x, c.y, c.z) + r <= BOX_REACH, `${type} ×${scale} at yaw ${yaw}: within BOX_REACH of the feet`);
            }
        }
        models++;
    }
    assert.equal(models, 20);
});

test("the picture with the query's entities is the picture with EVERY entity around, pixel for pixel: random scenes of the 20 modelled mobs, ghasts and dragons — around the eye, around the frame's edge, anywhere within 70 blocks — at every zoom, level, up and down (core/capture_plan.js with mob models on draws both)", () => {
    // a world with no block in it (every ray is a clean miss: sky or haze): the entities alone make the pictures differ
    const adapter = { getBlockFromRay: () => undefined, isChunkLoaded: () => true, getLightLevel: () => 15, getSkyLightLevel: () => 15, mapColor: () => undefined, blockName: () => "" };
    const types = [...Object.keys(MOB_MODELS), "minecraft:ghast", "minecraft:happy_ghast", "minecraft:ender_dragon"];
    let seed = 20261217;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    let kept = 0, all = 0, entityPixels = 0, dragons = 0;
    for (let s = 0; s < 160; s++) {
        const eye = { x: 8.5, y: -58.38 + (s % 5 === 0 ? rnd() * 10 : 0), z: 8.5 };
        const yaw = rnd() * 360 - 180, pitch = [0, 0, -30, 40, 75, -80][s % 6], vfov = [zoomFov(1), zoomFov(1.5), zoomFov(2), 66][s % 4];
        const f = forwardFromRotation(yaw, pitch);
        // two unit vectors across the view direction
        const up = Math.abs(f.y) > 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
        const rl = Math.hypot(f.y * up.z - f.z * up.y, f.z * up.x - f.x * up.z, f.x * up.y - f.y * up.x);
        const r = { x: (f.y * up.z - f.z * up.y) / rl, y: (f.z * up.x - f.x * up.z) / rl, z: (f.x * up.y - f.y * up.x) / rl };
        const u = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x };
        const list = [];
        const n = 4 + Math.floor(rnd() * 26);
        for (let k = 0; k < n; k++) {
            const type = types[Math.floor(rnd() * types.length)];
            let x, y, z;
            if (k % 4 === 0) { // around the eye, in any direction
                const a = rnd() * 2 * Math.PI, d = rnd() * 4;
                x = eye.x + Math.sin(a) * d; z = eye.z + Math.cos(a) * d; y = FEET_Y + (rnd() < 0.3 ? rnd() * 3 : 0);
            } else if (k % 4 === 1) { // around the frame's edge: 30°…60° off the view direction, any side
                const o = (30 + rnd() * 30) * DEG, roll = rnd() * 2 * Math.PI, d = 2 + rnd() * 60;
                const side = { x: r.x * Math.cos(roll) + u.x * Math.sin(roll), y: r.y * Math.cos(roll) + u.y * Math.sin(roll), z: r.z * Math.cos(roll) + u.z * Math.sin(roll) };
                x = eye.x + (f.x * Math.cos(o) + side.x * Math.sin(o)) * d; y = eye.y + (f.y * Math.cos(o) + side.y * Math.sin(o)) * d - 0.6; z = eye.z + (f.z * Math.cos(o) + side.z * Math.sin(o)) * d;
            } else { // anywhere within 70 blocks, some of them in the air
                const a = rnd() * 2 * Math.PI, d = rnd() * 70;
                x = eye.x + Math.sin(a) * d; z = eye.z + Math.cos(a) * d; y = FEET_Y + (rnd() < 0.3 ? rnd() * 20 : 0);
            }
            list.push(ent(type, x, z, { y, yaw: rnd() * 360 - 180, scale: rnd() < 0.15 ? 0.5 : 1 }));
            if (type === "minecraft:ender_dragon") dragons++;
        }
        const inView = visibleEntities(fakeDim(list), eye, 96, 1e9, { view: { dir: f, vfov, aspect: 4 / 3 } });
        const params = (ents) => ({ origin: eye, yaw, pitch, w: 64, h: 48, vfov, maxReach: 96, entities: ents.map(entitySnap).filter(Boolean), mobModels: true, plantPass: true, adaptive: false });
        const a = runCapture(params(inView), adapter), b = runCapture(params(list), adapter);
        assert.deepEqual(a.words, b.words, `scene ${s} (yaw ${yaw.toFixed(1)}, pitch ${pitch}, FOV ${vfov.toFixed(1)}): ${inView.length} of ${list.length} entities kept`);
        assert.deepEqual(a.mobs, b.mobs);
        kept += inView.length; all += list.length; entityPixels += b.stats.entities;
    }
    assert.ok(kept < all / 2 && kept > all / 10, `the query is no pass-through (${kept} of ${all} entities kept)`);
    assert.ok(entityPixels > 20000 && dragons > 50, `the scenes have mobs in the picture (${entityPixels} entity pixels, ${dragons} dragons)`);
});

test("more than n in view: the nearest n, nearest first — and a herd in view is cut by distance, not by the query's order", () => {
    const herd = Array.from({ length: 100 }, (_, i) => ent("minecraft:sheep", ...off(((i * 37) % 60) - 30, 5 + i * 0.5)));
    const dim = fakeDim([...crowd(200), ...[...herd].reverse()]);
    const got = visibleEntities(dim, EYE, 96, 64, { view: VIEW });
    assert.equal(got.length, 64);
    assert.deepEqual(got, herd.slice(0, 64), "the 64 nearest sheep, nearest first");
    assert.ok(herd.slice(64).every((e) => e.reads.aabb === 0 && e.reads.effect === 0), "nothing read past the n-th but its location");
});

test("ctx.visibleEntities is this query (engine/ctx.js cannot load in node: its source is checked): it delegates with NOT_VISIBLE_TYPES, the view and its error log, and no getEntities of its own", () => {
    const src = readFileSync(new URL("../../src/behavior_pack/scripts/engine/ctx.js", import.meta.url), "utf8");
    assert.match(src, /import \{ visibleEntities as queryVisibleEntities \} from "\.\/entities\.js";/);
    const a = src.indexOf("    visibleEntities(dimension, origin, radius, n, o = {}) {");
    assert.ok(a > 0);
    const body = src.slice(a, src.indexOf("\n    },", a));
    assert.match(body, /return queryVisibleEntities\(dimension, origin, radius, n, \{/);
    for (const part of ["self: o.self", "includeInvisible: o.includeInvisible", "view: o.view", "hiddenTypes: NOT_VISIBLE_TYPES", "onError: (e) => error(\"visibleEntities\", e)"]) assert.ok(body.includes(part), part);
    assert.equal(body.includes("getEntities"), false);
    assert.equal(/excludeGameModes\s*:/.test(src.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "")), false, "no excludeGameModes anywhere in ctx.js code (F45)");
});
