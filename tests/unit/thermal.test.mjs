// src/behavior_pack/scripts/core/thermal.js — run: node --test tests/unit/thermal.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    PARTICLE_ID, CANDIDATE_REFRESH_TICKS, CANDIDATE_RADIUS, CANDIDATE_MAX, CONE_FACTOR, EMIT_INTERVALS, VIEWER_BUDGET,
    TICK_BUDGET, HOT_GRID_W, HOT_GRID_H, HOT_GRID_TICKS, HOT_GRID_PERIOD, HOT_MAX, HOT_LIFT, HOT_SIZE, SIZE_K, SIZE_MIN,
    SIZE_MAX, SURFACE_GAP, NEAR_POINTS_D, PROJECT_MAX, XRAY_RANGE, XRAY_SPAN, OCC_PULL, OCC_DIM, MIN_ANGLE, BLOB_K,
    LOS_EPS, RAY_BUDGET, SPAN_CACHE_TICKS, RAY_WEIGHT, TOP_AIM, COLD_RGB, XRAY_PLAYERS,
    coneHalfAngle, inCone, candidatesDue, heatOf, markerColor, filterCandidates, markerSize, pointCount,
    pointsInBox, towardEye, intervalFor, nextLevel, dueViewers, hotDue, viewerDemand, viewerLoad,
    hotGridRows, hotGridDone, hotGridRays, isHotBlock, collectHot,
    targetsV2, topAim, aimCount, markV2, xrayAllowed, markerColorV2, dimmed, emitV2, QUERY_MAX, PREFILTER_MAX, nearestInCone,
    WIDE_EXTENT, isWide, focusOf, pictureHalfAngle, leadAim, occluderThickness, waterWalk, XRAY_COS_MIN, SPAN_EPS,
    WATER_WALK_MAX, HOT_JITTER, HOT_KEEP_CYCLES, FIRE_TYPES, hotCycle, hotJitter, hotPoint, isFire, FACE_NORMAL,
    SMALL_HOT_TYPES, isSmallHot, WATER_READ_BUDGET, farOn,
} from "../../src/behavior_pack/scripts/core/thermal.js";
import { rayBox } from "../../src/behavior_pack/scripts/core/raymath.js";
import { LARGE_TYPES, BOX_REACH } from "../../src/behavior_pack/scripts/engine/entities.js";

const DEG = Math.PI / 180;
const EYE = { x: 0, y: 65.62, z: 0 };
const SOUTH = { x: 0, y: 0, z: 1 };
const VIEWER = { id: "me", eye: EYE, dir: SOUTH, vfov: 70 };

/** A small deterministic rng (LCG) for jitter. */
function lcg(seed = 1) {
    let s = seed >>> 0;
    return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

const box = (cx, cy, cz, ex, ey, ez) => ({ center: { x: cx, y: cy, z: cz }, extent: { x: ex, y: ey, z: ez } });
const COW = box(0, 64.65, 5, 0.45, 0.65, 0.45);
const GOLEM = box(0, 65.35, 5, 0.7, 1.35, 0.7);
const inside = (p, b) => Math.abs(p.x - b.center.x) < b.extent.x && Math.abs(p.y - b.center.y) < b.extent.y && Math.abs(p.z - b.center.z) < b.extent.z;

// ── v0.2 occlusion rays (the engine's occlusionRay contract: the first block up to dist, { t: Infinity } for none) ──
const NORMALS = { Up: [0, 1, 0], Down: [0, -1, 0], North: [0, 0, -1], South: [0, 0, 1], East: [1, 0, 0], West: [-1, 0, 0] };
/** Nothing in the way, counting its calls. */
function counted(fn) {
    const f = (...a) => { f.calls.push(a); return fn(...a); };
    f.calls = [];
    return f;
}
const clearRay = () => ({ t: Infinity, cos: 1 });
/**
 * An occlusion ray over solid unit cells: the nearest cell the ray enters within dist (with |cos| of the face), a ray
 * that starts inside a cell gets t 0 (the engine: rayBox gives no entry), else { t: Infinity }.
 * @param {{x: number, y: number, z: number}[]} cells
 */
function voxelRay(cells) {
    return counted((from, dir, dist) => {
        let best = null;
        for (const c of cells) {
            if (from.x >= c.x && from.x < c.x + 1 && from.y >= c.y && from.y < c.y + 1 && from.z >= c.z && from.z < c.z + 1) return { t: 0, cos: 1 };
            const h = rayBox(from, dir, c, { x: c.x + 1, y: c.y + 1, z: c.z + 1 });
            if (h && h.t <= dist + 1e-9 && (!best || h.t < best.t)) best = h;
        }
        if (!best) return { t: Infinity, cos: 1 };
        const n = NORMALS[best.face];
        return { t: best.t, cos: Math.abs(dir.x * n[0] + dir.y * n[1] + dir.z * n[2]) || 1, n: { x: n[0], y: n[1], z: n[2] } };
    });
}
/** Cells x0..x1 × y0..y1 × z0..z1 (inclusive). */
function slab(x0, x1, y0, y1, z0, z1) {
    const out = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) out.push({ x, y, z });
    return out;
}
/** An emitV2 environment for the viewer at EYE. */
const env = (ray, over = {}) => ({ eye: EYE, rng: lcg(1), now: 100, ray, spans: new Map(), ...over });
/** A cow standing on the floor y 64 at (x, z) (its box centre and extents as BDS reports them). */
const cowAt = (z, x = 0) => box(x, 64.65, z, 0.45, 0.65, 0.45);

test("constants (§5, §11; v0.2: radius 64; the v0.2 walk's herd fix: 40 candidates, one ray each per emission)", () => {
    assert.equal(PARTICLE_ID, "filmcam:heat");
    assert.equal(CANDIDATE_REFRESH_TICKS, 10);
    assert.equal(CANDIDATE_RADIUS, 64, "v0.2: the iPad's ticking range at simulation distance 4");
    assert.equal(CANDIDATE_MAX, 40, "24 before the walk: a herd ahead pushed far mobs in clear sight out");
    assert.equal(CANDIDATE_MAX, RAY_BUDGET, "one emission can give every candidate one ray");
    assert.equal(CONE_FACTOR, 1.3);
    assert.deepEqual(EMIT_INTERVALS, [3, 6, 9]);
    assert.equal(VIEWER_BUDGET, 48);
    assert.equal(TICK_BUDGET, 160);
    assert.deepEqual([HOT_GRID_W, HOT_GRID_H, HOT_GRID_TICKS, HOT_GRID_PERIOD, HOT_MAX], [16, 12, 4, 20, 24]);
    assert.equal(candidatesDue(500, 500), true);
    assert.equal(candidatesDue(509, 500), false);
    assert.equal(candidatesDue(510, 500), true);
});

test("cone: 1.3 × the half-diagonal of the 4:3 viewfinder", () => {
    const tv = Math.tan(35 * DEG);
    const expected = 1.3 * Math.atan(Math.hypot(tv, (4 / 3) * tv));
    assert.ok(Math.abs(coneHalfAngle(70) - expected) < 1e-12);
    assert.ok(Math.abs(coneHalfAngle(70) / DEG - 64.2) < 0.1, `${coneHalfAngle(70) / DEG}°`);
    assert.ok(coneHalfAngle(30) < coneHalfAngle(50) && coneHalfAngle(50) < coneHalfAngle(70), "narrower when zoomed");
    assert.ok(coneHalfAngle(110, 3) <= Math.PI);
    const half = coneHalfAngle(70);
    const at = (deg) => ({ x: Math.sin(deg * DEG) * 10, y: EYE.y, z: Math.cos(deg * DEG) * 10 });
    assert.equal(inCone(EYE, SOUTH, at(0), half), true);
    assert.equal(inCone(EYE, SOUTH, at(60), half), true);
    assert.equal(inCone(EYE, SOUTH, at(-64), half), true);
    assert.equal(inCone(EYE, SOUTH, at(66), half), false);
    assert.equal(inCone(EYE, SOUTH, at(180), half), false, "behind");
    assert.equal(inCone(EYE, SOUTH, EYE, half), true, "at the eye");
});

test("heat classes and colours: warm mob orange, player pale, hot yellow-white, undead and golems violet, burning = hot", () => {
    assert.equal(heatOf({ typeId: "minecraft:cow" }), "warm");
    assert.equal(heatOf({ typeId: "minecraft:player" }), "player");
    for (const id of ["minecraft:blaze", "minecraft:magma_cube", "minecraft:strider"]) assert.equal(heatOf({ typeId: id }), "hot", id);
    for (const id of ["minecraft:zombie", "minecraft:skeleton", "minecraft:iron_golem"]) assert.equal(heatOf({ typeId: id }), "cold", id);
    assert.equal(heatOf({ typeId: "minecraft:zombie", onFire: true }), "hot", "a burning zombie glows hot");
    assert.equal(heatOf({ typeId: "othermod:yeti" }), "warm", "unknown types are warm");
    assert.deepEqual(markerColor("warm"), [1, 0.45, 0.05]);
    assert.deepEqual(markerColor("player"), [1, 0.95, 0.8]);
    assert.equal(markerColor("none"), null);
    const hot = markerColor("hot"), cold = markerColor("cold");
    assert.ok(hot[0] >= 0.9 && hot[1] >= 0.9, "yellow-white");
    assert.ok(cold[2] > cold[0] && cold[2] > cold[1] && cold[2] < 0.8, "dim violet");
});

test("filterCandidates: not self, not inanimate, not armor_stand, not invisible players, lifeless types out, inside the cone; nearest first; players marked", () => {
    const e = (id, typeId, z, over = {}) => ({ id, typeId, location: { x: 0, y: 65, z }, ...over });
    const list = [
        e("me", "minecraft:player", 0.1, { isPlayer: true }),
        e("stand", "minecraft:armor_stand", 3),
        e("boat", "othermod:raft", 4, { families: ["inanimate"] }),
        e("ghost", "minecraft:player", 5, { isPlayer: true, invisible: true }),
        e("sneaky", "minecraft:zombie", 6, { invisible: true }),
        e("orb", "minecraft:xp_orb", 2),
        e("behind", "minecraft:cow", -5),
        e("friend", "minecraft:player", 9, { isPlayer: true }),
        e("cow", "minecraft:cow", 7),
        e("yeti", "othermod:yeti", 8),
    ];
    const c = filterCandidates(list, VIEWER);
    assert.deepEqual(c.map((x) => x.id), ["sneaky", "cow", "yeti", "friend"]);
    assert.deepEqual(c.map((x) => x.heat), ["cold", "warm", "warm", "player"]);
    assert.deepEqual(c.map((x) => x.isPlayer), [false, false, false, true], "players marked (the x-ray rule reads it)");
    assert.ok(c.every((x, i) => i === 0 || c[i - 1].dist <= x.dist));
    const herd = Array.from({ length: CANDIDATE_MAX + 1 }, (_, i) => e(`c${i}`, "minecraft:cow", 2 + i));
    const near = filterCandidates(herd, VIEWER);
    assert.equal(near.length, CANDIDATE_MAX);
    assert.equal(near[0].id, "c0");
    assert.equal(filterCandidates([e("side", "minecraft:cow", 0.5, { location: { x: 10, y: 65, z: 0.5 } })], { ...VIEWER, vfov: 30 }).length, 0, "zoomed in: the side is out of the cone");
});

test("nearestInCone (the engine's pre-filter): the nearest entities IN VIEW, whatever stands beside or behind the viewer; at most 2 × 40 get the full read; the engine query's cut is wide", () => {
    assert.deepEqual([QUERY_MAX, PREFILTER_MAX], [256, 2 * CANDIDATE_MAX]);
    const at = (deg, r, ref) => ({ ref, location: { x: Math.sin(deg * DEG) * r, y: 64, z: Math.cos(deg * DEG) * r } });
    // 200 mobs 2–6 blocks away beside and behind (70°…290° off the view), three ahead at 10, 30 and 60 blocks
    const crowd = Array.from({ length: 200 }, (_, i) => at(70 + (i * 220) / 199, 2 + (i % 5), `side${i}`));
    const ahead = [at(5, 60, "far"), at(-40, 10, "near"), at(0, 30, "mid")];
    assert.deepEqual(nearestInCone([...crowd, ...ahead], VIEWER), ["near", "mid", "far"], "only the mobs in view, nearest first");
    assert.deepEqual(nearestInCone([...ahead, ...crowd], { ...VIEWER, vfov: 30 }), ["mid", "far"], "zoomed in: a narrower cone (31°: the mob 40° off is out)");
    const row = Array.from({ length: 120 }, (_, i) => at(0, 2 + i * 0.4, i));
    const kept = nearestInCone([...row].reverse(), VIEWER);
    assert.equal(kept.length, PREFILTER_MAX);
    assert.deepEqual(kept, Array.from({ length: PREFILTER_MAX }, (_, i) => i), "the nearest 80 in view");
    assert.deepEqual(nearestInCone(row, VIEWER, 3), [0, 1, 2]);
    assert.deepEqual(nearestInCone([], VIEWER), []);
});

test("marker size: clamp(0.6 · width, 0.3, 0.8) (raised after the retail probe); 1–4 points by height", () => {
    assert.deepEqual([SIZE_K, SIZE_MIN, SIZE_MAX], [0.6, 0.3, 0.8]);
    assert.equal(markerSize(box(0, 0, 0, 0.2, 0.35, 0.2)), 0.3, "chicken: clamped up");
    assert.ok(Math.abs(markerSize(COW) - 0.54) < 1e-12, "cow: 0.6 × 0.9");
    assert.ok(Math.abs(markerSize(box(0, 0, 0, 0.3, 0.9, 0.3)) - 0.36) < 1e-12, "player: 0.6 × 0.6");
    assert.equal(markerSize(box(0, 0, 0, 2, 2, 2)), 0.8, "ghast: clamped down");
    assert.equal(markerSize(GOLEM), 0.8, "iron golem: clamped down");
    assert.ok(Math.abs(markerSize(box(0, 0, 0, 0.2, 0.3, 0.4)) - 0.48) < 1e-12, "the larger horizontal side");
    assert.equal(pointCount(box(0, 0, 0, 0.2, 0.35, 0.2)), 1);
    assert.equal(pointCount(COW), 2);
    assert.equal(pointCount(box(0, 0, 0, 0.3, 0.9, 0.3)), 3, "player 1.8 tall");
    assert.equal(pointCount(GOLEM), 4);
    assert.equal(pointCount(box(0, 0, 0, 2, 2, 2)), 4, "at most 4");
    assert.equal(pointCount(box(0, 0, 0, 0.1, 0, 0.1)), 1, "a flat box still gets one point");
});

test("pointsInBox: every point strictly inside the box, for any rng, deterministic per rng", () => {
    const rng = lcg(42);
    for (let i = 0; i < 500; i++) {
        const b = box(rng() * 100 - 50, rng() * 100, rng() * 100 - 50, 0.05 + rng() * 2, 0.05 + rng() * 2, 0.05 + rng() * 2);
        const pts = pointsInBox(b, rng);
        assert.equal(pts.length, pointCount(b));
        for (const p of pts) assert.ok(inside(p, b), `point ${JSON.stringify(p)} outside ${JSON.stringify(b)}`);
    }
    for (const edge of [() => 0, () => 0.9999999]) for (const p of pointsInBox(GOLEM, edge)) assert.ok(inside(p, GOLEM));
    assert.deepEqual(pointsInBox(GOLEM, lcg(7)), pointsInBox(GOLEM, lcg(7)));
    const ys = pointsInBox(GOLEM, () => 0.5).map((p) => p.y);
    assert.ok(ys.every((y, i) => i === 0 || y > ys[i - 1]), "spread over the height");
});

/** Distance from a point to a box (0 inside). */
const boxDist = (p, b) => Math.hypot(
    Math.max(0, Math.abs(p.x - b.center.x) - b.extent.x), Math.max(0, Math.abs(p.y - b.center.y) - b.extent.y),
    Math.max(0, Math.abs(p.z - b.center.z) - b.extent.z));
/** Does the open segment a → b pass through the box's interior (slab test, a small margin inside the faces)? */
function segmentHitsBox(a, b, bx) {
    const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
    let t0 = 0, t1 = 1;
    for (const k of ["x", "y", "z"]) {
        const lo = bx.center[k] - bx.extent[k] + 1e-6, hi = bx.center[k] + bx.extent[k] - 1e-6;
        if (Math.abs(d[k]) < 1e-12) { if (a[k] <= lo || a[k] >= hi) return false; continue; }
        let ta = (lo - a[k]) / d[k], tb = (hi - a[k]) / d[k];
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
        if (t0 >= t1) return false;
    }
    return true;
}

test("v0.2 near aims (< 16 blocks): the v0.1 points on the side of the box facing the viewer, SURFACE_GAP outside, visible from the eye (retail P2); clear sight draws them there with the v0.1 size", () => {
    assert.equal(SURFACE_GAP, 0.05);
    // the cow 5 blocks south of a viewer looking south: the points sit just in front of its north face (z = 4.55)
    const aims = targetsV2(COW, EYE, lcg(1));
    assert.equal(aims.length, 2, "1–4 points by height (pointCount)");
    const e = emitV2([{ id: "cow", heat: "warm", box: COW }], [], false, env(clearRay));
    assert.equal(e.spawns.length, 2);
    for (const p of e.spawns) {
        assert.ok(!inside(p, COW), `outside the box: ${JSON.stringify(p)}`);
        assert.ok(p.z < COW.center.z - COW.extent.z && p.z > COW.center.z - COW.extent.z - SURFACE_GAP - 1e-9, `in front of the north face: z ${p.z}`);
        assert.ok(boxDist(p, COW) > 0 && boxDist(p, COW) <= SURFACE_GAP + 1e-9, `${boxDist(p, COW)}`);
        assert.ok(!segmentHitsBox(EYE, p, COW), "nothing of its own box between the point and the eye");
        assert.deepEqual(p.rgb, [1, 0.45, 0.05]);
        assert.ok(Math.abs(p.size - 0.54) < 1e-9, `the v0.1 size clamp(0.6 · 0.9, 0.3, 0.8): ${p.size}`);
    }
    assert.ok(e.spawns[0].y > e.spawns[1].y, "still spread over the height — the upper point first (leadAim: the middle one, of two the upper)");
    // seen from above (the viewer on a hill): the points go to the top face
    for (const t of targetsV2(COW, { x: 0, y: 75, z: 5 }, lcg(2))) assert.ok(t.q.y > COW.center.y + COW.extent.y, "above the top face");
    // random boxes and eyes: always outside, within the gap and visible from the eye
    const rng = lcg(99);
    for (let i = 0; i < 400; i++) {
        const b = box(rng() * 20 - 10, rng() * 20, rng() * 20 - 10, 0.1 + rng(), 0.1 + rng() * 1.5, 0.1 + rng());
        const eye = { x: b.center.x + (rng() * 16 - 8), y: b.center.y + (rng() * 8 - 4), z: b.center.z + (rng() * 16 - 8) };
        if (inside(eye, { center: b.center, extent: { x: b.extent.x + 0.2, y: b.extent.y + 0.2, z: b.extent.z + 0.2 } })) continue;
        if (Math.hypot(eye.x - b.center.x, eye.y - b.center.y, eye.z - b.center.z) >= NEAR_POINTS_D) continue;
        for (const t of targetsV2(b, eye, rng)) {
            assert.ok(!inside(t.q, b), "outside");
            assert.ok(boxDist(t.q, b) <= SURFACE_GAP + 1e-9, "within the gap");
            assert.ok(!segmentHitsBox(eye, t.q, b), "visible from the eye");
            assert.equal(t.far, false);
        }
    }
    // the angular size: the v0.1 size per block, at least MIN_ANGLE (a chicken at 15 blocks gets the minimum)
    const chicken = box(0, 64.35, 15, 0.2, 0.35, 0.2);
    const [tc] = targetsV2(chicken, EYE, lcg(3));
    assert.ok(Math.abs(tc.ang - Math.max(MIN_ANGLE, 0.3 / tc.d)) < 1e-12 && tc.ang === MIN_ANGLE, `${tc.ang}`);
    assert.deepEqual(markerColorV2("none"), null);
    assert.deepEqual(emitV2([{ id: "x", heat: "none", box: COW }], [], false, env(clearRay)).spawns, [], "lifeless: nothing");
});

test("towardEye: an eye inside the box (or at the point) leaves the point alone; an eye within the gap never gets the point behind it", () => {
    const p = { x: 0, y: 64.8, z: 5.1 };
    assert.deepEqual(towardEye(p, COW, { x: 0.1, y: 64.7, z: 5 }), p, "the eye inside the box");
    assert.deepEqual(towardEye(p, COW, p), p, "the eye at the point");
    const nearEye = { x: 0, y: 64.8, z: 4.53 }; // 0.02 in front of the north face
    const q = towardEye(p, COW, nearEye);
    assert.ok(q.z < COW.center.z - COW.extent.z && q.z > nearEye.z, `between the face and the eye: ${q.z}`);
});

test("emitV2 caps: ≤ 40 occlusion rays and ≤ 48 spawns per viewer per emission; every candidate one marker first (its middle point), then the near ones' other points nearest first, all or none per candidate; hot blocks after", () => {
    assert.deepEqual([RAY_BUDGET, VIEWER_BUDGET], [40, 48]);
    const golems = Array.from({ length: 16 }, (_, i) => ({ id: `g${i}`, heat: "cold", box: GOLEM }));
    const ray = counted(clearRay);
    const g = emitV2(golems, [], false, env(ray));
    assert.equal(g.spawns.length, 40, "16 golems × 1, then 8 of them 3 more points: the ray budget binds");
    assert.deepEqual([g.rays, ray.calls.length, g.stats.skipped, g.stats.extra], [40, 40, 0, 24], "none waits: each has its marker");
    assert.equal(emitV2(golems, [], false, env(clearRay, { budgetLeft: 39 })).spawns.length, 16 + 7 * 3, "the tick budget left: one each, then 7 whole golems");
    const none = emitV2(golems, [], false, env(clearRay, { budgetLeft: 0 }));
    assert.deepEqual([none.spawns.length, none.rays, none.stats.skipped], [0, 0, 16], "no budget: nothing cast, all wait");
    const lava = Array.from({ length: 24 }, (_, i) => ({ key: `${i},64,9`, p: { x: i, y: 64.5, z: 8.9 }, dist: 9 + i }));
    assert.equal(emitV2(golems, lava, true, env(clearRay)).spawns.length, VIEWER_BUDGET, "40 entity markers + 8 hot blocks = 48");
    const mixed = [{ id: "golem", heat: "cold", box: GOLEM }, { id: "cow", heat: "warm", box: COW }];
    const hot = [{ key: "1,64,5", p: { x: 1, y: 64.5, z: 4.9 }, dist: 5 }, { key: "2,64,6", p: { x: 2, y: 64.5, z: 5.9 }, dist: 6 }];
    const all = emitV2(mixed, hot, true, env(clearRay)).spawns;
    assert.equal(all.length, 4 + 2 + 2);
    // the leads first (golem, cow), then the golem's other 3 and the cow's other one
    for (const [i, b] of [[0, GOLEM], [1, COW], [2, GOLEM], [3, GOLEM], [4, GOLEM], [5, COW]]) assert.ok(!inside(all[i], b) && boxDist(all[i], b) <= SURFACE_GAP + 1e-9, `${i} on the surface`);
    const gy = [all[0], all[2], all[3], all[4]].map((x) => x.y).sort((a, b) => a - b);
    assert.ok(gy.indexOf(all[0].y) === 2, "the golem's first marker is its upper middle point (of four, the third from the bottom)");
    assert.ok(all[1].y > all[5].y, "the cow's first marker is its upper point");
    assert.deepEqual(all.slice(6).map((x) => [x.x, x.y, x.z]), [[1, 64.5, 4.9], [2, 64.5, 5.9]], "hot blocks keep their points");
    assert.deepEqual(all[6].rgb, markerColor("hot"));
    assert.equal(all[6].size, HOT_SIZE);
    assert.deepEqual(all[0].rgb, COLD_RGB, "v0.2: the cold class is cyan-white");
    assert.equal(emitV2(mixed, hot, false, env(clearRay)).spawns.length, 6, "hot blocks only on their emissions");
    assert.equal(emitV2(mixed, hot, true, env(clearRay, { budgetLeft: 7 })).spawns.length, 7, "hot blocks fill up to the cap");
    // the other points come all or none per candidate: a golem whose 3 do not fit is passed, a smaller one may still fit
    const ray2 = counted(clearRay);
    const e = emitV2([{ id: "golem", heat: "cold", box: GOLEM }, { id: "golem2", heat: "cold", box: GOLEM }, { id: "cow", heat: "warm", box: COW }], [], false, env(ray2, { budgetLeft: 7 }));
    assert.equal(e.spawns.length, 3 + 3 + 1, "one each (3), golem's other 3, not golem2's (3 more would be 9), the cow's other 1");
    assert.deepEqual([e.stats.skipped, ray2.calls.length, e.rays], [0, 7, 7], "no ray for golem2's other points");
});

const DIM_WARM = [1 * OCC_DIM, 0.45 * OCC_DIM, 0.05 * OCC_DIM];
/** The marker's distance from the eye along its line. */
const mDist = (sp) => Math.hypot(sp.x - EYE.x, sp.y - EYE.y, sp.z - EYE.z);
/** Is q on the segment from the eye toward the target point (collinear, in front)? */
function onLine(q, target, tol = 1e-9) {
    const a = { x: q.x - EYE.x, y: q.y - EYE.y, z: q.z - EYE.z }, b = { x: target.x - EYE.x, y: target.y - EYE.y, z: target.z - EYE.z };
    const la = Math.hypot(a.x, a.y, a.z), lb = Math.hypot(b.x, b.y, b.z);
    const cos = (a.x * b.x + a.y * b.y + a.z * b.z) / (la * lb);
    return cos > 1 - tol && la <= lb + 1e-9;
}

test("v0.2 constants (owner defaults 2026-12-13, the spike's numbers, the skeptic's ray cap)", () => {
    assert.deepEqual([NEAR_POINTS_D, PROJECT_MAX, XRAY_RANGE, XRAY_SPAN, OCC_PULL, OCC_DIM, BLOB_K, LOS_EPS], [16, 16, 28, 3, 0.15, 0.75, 0.5, 0.05]);
    assert.ok(Math.abs(MIN_ANGLE - 0.0262) < 1e-4, "1.5° in radians (variable.size / distance ≥ 0.026)");
    assert.deepEqual([RAY_BUDGET, SPAN_CACHE_TICKS, RAY_WEIGHT, TOP_AIM], [40, 10, 1.5, 0.9]);
    assert.deepEqual(COLD_RGB, [0.55, 0.85, 1.0]);
    assert.equal(XRAY_PLAYERS, "notSneaking");
});

test("v0.2 clear sight: every marker on its line of sight at min(distance, 16) with its angular size kept; a far mob is ONE blob of max(1.5°, 0.5 × its larger side / distance) drawn 16 blocks out", () => {
    const far = cowAt(40);
    const [t] = targetsV2(far, EYE, lcg(1));
    assert.equal(targetsV2(far, EYE, lcg(1)).length, 1, "one blob");
    assert.equal(t.far, true);
    assert.deepEqual(t.q, far.center, "aimed at the box centre");
    assert.ok(Math.abs(t.ang - Math.max(MIN_ANGLE, (BLOB_K * 1.3) / t.dc)) < 1e-12 && t.ang === MIN_ANGLE, "a cow at 40: the minimum angle");
    const e = emitV2([{ id: "cow", heat: "warm", box: far }], [], false, env(clearRay));
    assert.equal(e.spawns.length, 1);
    const sp = e.spawns[0];
    assert.ok(Math.abs(mDist(sp) - PROJECT_MAX) < 1e-9, "drawn 16 blocks out (in the ticking range, never fogged)");
    assert.ok(onLine(sp, far.center), "at the cow's screen position");
    assert.ok(Math.abs(sp.size - MIN_ANGLE * PROJECT_MAX) < 1e-9, `size = angle × marker distance: ${sp.size}`);
    assert.deepEqual(sp.rgb, [1, 0.45, 0.05], "clear: full brightness");
    // a big far mob: its own angular size (the blob's full width = the larger side's angle; variable.size is the half-size)
    const ghast = box(0, 70, 30, 2, 2, 2);
    const g = emitV2([{ id: "ghast", heat: "warm", box: ghast }], [], false, env(clearRay)).spawns[0];
    const dc = Math.hypot(ghast.center.x - EYE.x, ghast.center.y - EYE.y, ghast.center.z - EYE.z);
    assert.ok(Math.abs((2 * g.size) / mDist(g) - 4 / dc) < 1e-9, "full width / distance = side / distance");
    // the near / far boundary: nearer than 16 the points, at 16 and beyond one blob
    assert.equal(aimCount(cowAt(15.9 + EYE.z), EYE), 2);
    assert.equal(aimCount(box(0, EYE.y, 16, 0.45, 0.65, 0.45), EYE), 1);
    assert.equal(targetsV2(box(0, EYE.y, 16, 0.45, 0.65, 0.45), EYE, lcg(1))[0].far, true);
    // a near marker in clear sight stays where it is (m = d < 16)
    for (const n of emitV2([{ id: "c", heat: "warm", box: cowAt(10) }], [], false, env(clearRay)).spawns) {
        assert.ok(boxDist(n, cowAt(10)) <= SURFACE_GAP + 1e-9 && Math.abs(n.size - 0.54) < 1e-9);
    }
});

test("v0.2 x-ray: a mob behind a wall ≤ 3 blocks thick within 28 blocks shows just in front of the wall's near face, at 75 % brightness, with its angular size; a thicker occluder (a hill) or a farther target is hidden", () => {
    const wall = voxelRay(slab(-3, 3, 64, 66, 5, 5)); // a 1-block wall z 5..6, y 64..67
    const cow = cowAt(9.5);
    const aims = targetsV2(cow, EYE, lcg(1));
    const e = emitV2([{ id: "cow", heat: "warm", box: cow }], [], false, env(wall));
    assert.equal(e.spawns.length, 2, `both points shown through the wall (${JSON.stringify(e.stats)})`);
    const byAim = [aims[leadAim(2)], aims[1 - leadAim(2)]]; // the lead (upper) point first
    for (const [i, sp] of e.spawns.entries()) {
        assert.ok(sp.z < 5 && sp.z >= 5 - OCC_PULL - 0.02, `just in front of the near face z 5: ${sp.z}`);
        assert.ok(onLine(sp, byAim[i].q), "on the line of sight to its point");
        assert.ok(Math.abs(sp.size / mDist(sp) - byAim[i].ang) < 1e-9, "the angular size kept");
        assert.deepEqual(sp.rgb, DIM_WARM, "75 % brightness");
    }
    assert.deepEqual([e.stats.occluded, e.stats.back, e.stats.cached, e.rays], [2, 1, 1, 3], "one reverse ray, the second point reuses its span");
    // 2 blocks thick: shown; 4 blocks thick (a hill): hidden
    assert.equal(emitV2([{ id: "c", heat: "warm", box: cowAt(10.5) }], [], false, env(voxelRay(slab(-3, 3, 64, 66, 5, 6)))).spawns.length, 2);
    const hill = emitV2([{ id: "c", heat: "warm", box: cowAt(12.5) }], [], false, env(voxelRay(slab(-3, 3, 64, 66, 5, 8))));
    assert.deepEqual([hill.spawns.length, hill.stats.hidden], [0, 2], "span 4 > 3: the hill hides it");
    // the range: a far cow behind a high wall at 27 blocks is shown (one dimmed blob), at 30 hidden
    const high = slab(-3, 3, 64, 68, 20, 20);
    const at27 = emitV2([{ id: "c", heat: "warm", box: cowAt(27 + EYE.z) }], [], false, env(voxelRay(high)));
    assert.equal(at27.spawns.length, 1, JSON.stringify(at27.stats));
    assert.ok(at27.spawns[0].z < 20 && at27.spawns[0].z > 19.7 && at27.spawns[0].rgb[0] === OCC_DIM);
    assert.deepEqual([at27.rays, at27.stats.top, at27.stats.back], [3, 0, 1], "centre, top (also hidden), reverse");
    const at30 = emitV2([{ id: "c", heat: "warm", box: cowAt(30) }], [], false, env(voxelRay(high)));
    assert.deepEqual([at30.spawns.length, at30.stats.back], [0, 0], "beyond 28: hidden, no reverse ray");
});

test("v0.2 a wall up to XRAY_SPAN blocks THICK shows the mob on the lines a player looks along (the walk: a wall exactly 3 thick never did — the span along the line is 3 / cos θ > 3 on every line not level and square to the wall): square on, 25° and 45° to the side, from a tower; a 4-thick wall hides at every angle; beyond 60° off square the stone along the line counts half", () => {
    assert.deepEqual([XRAY_COS_MIN, SPAN_EPS], [0.5, 1e-6]);
    assert.equal(occluderThickness(3), 3, "head-on: the span");
    for (const deg of [10, 30, 45, 59]) {
        const c = Math.cos(deg * DEG);
        assert.ok(Math.abs(occluderThickness(3 / c, c) - 3) < 1e-12, `${deg}°: a 3-thick wall measures 3`);
    }
    assert.equal(occluderThickness(8, 0.2), 4, "grazing (78°): half the span");
    assert.equal(occluderThickness(4, -1), 4, "the cosine's sign does not matter");
    assert.equal(occluderThickness(2, NaN), 2, "no cosine: head-on");
    // the walk's scene: the eye 1.62 above the floor, a stone wall z 5…8 (3 thick) 4 high and wide; adult cows 2.5 blocks
    // behind it, straight ahead and to the side; then the same wall 4 thick (z 5…9)
    const eyeTo = (q) => Math.hypot(q.x - EYE.x, q.y - EYE.y, q.z - EYE.z);
    for (const [name, eye] of [["standing", EYE], ["on a tower 3 up", { x: 0, y: EYE.y + 3, z: 0 }]]) {
        for (const x of [0, 4.7, 10.5]) {
            const deg = Math.round(Math.atan2(x, 10.5) / DEG);
            const cow = [{ id: "c", heat: "warm", box: cowAt(10.5, x) }];
            const three = emitV2(cow, [], false, env(voxelRay(slab(-30, 30, 64, 67, 5, 7)), { eye }));
            assert.equal(three.spawns.length, 2, `${name}, ${deg}° to the side, 3 thick: both points shown (${JSON.stringify(three.stats)})`);
            for (const sp of three.spawns) {
                assert.deepEqual(sp.rgb, DIM_WARM, "dimmed: seen through the wall");
                assert.ok(sp.z < 5 && sp.z > 2, `in front of the wall's near face: ${sp.z}`);
            }
            const four = emitV2(cow, [], false, env(voxelRay(slab(-30, 30, 64, 67, 5, 8)), { eye }));
            assert.equal(four.spawns.length, 0, `${name}, ${deg}° to the side, 4 thick: hidden`);
        }
    }
    // the old rule on the same scene: the span along the line — over 3 for the level line to the cow straight ahead
    const u = { x: 0, y: (64.65 + 0.3 - EYE.y), z: 10.05 };
    assert.ok(3 * Math.hypot(u.y, u.z) / u.z > 3 + 1e-3, "3 / cos θ > 3 even 4° off level: why it never showed");
    // grazing: a cow 64° off square behind the 3-thick wall — about 7 blocks of stone on the line: hidden
    const graze = emitV2([{ id: "g", heat: "warm", box: cowAt(10, 21) }], [], false, env(voxelRay(slab(-40, 40, 64, 67, 5, 7))));
    assert.equal(graze.spawns.length, 0, `64° off square: hidden (${JSON.stringify(graze.stats)})`);
    // 50° off square: still the wall's thickness — shown
    const fifty = emitV2([{ id: "f", heat: "warm", box: cowAt(10.5, 12.5) }], [], false, env(voxelRay(slab(-40, 40, 64, 67, 5, 7))));
    assert.ok(fifty.spawns.length >= 1 && eyeTo(fifty.spawns[0]) < 9, `50° off square: shown (${JSON.stringify(fifty.stats)})`);
});

test("v0.2 water counts as a wall (the walk: the line-of-sight ray passes through 6 blocks of water on BDS 1.26.70.3, so a cow under deep water glowed): an in-water candidate's aims walk the water back to its surface — a little water shows it dimmed at the surface, deep water hides it; no reverse ray; at the surface it shows bright above and dimmed below; a sneaking player under water is hidden", () => {
    assert.equal(WATER_WALK_MAX, XRAY_SPAN / XRAY_COS_MIN);
    // waterWalk on its own: a column of water y 60…69 (surface 70) under the aim
    const col = (c) => c.y >= 60 && c.y <= 69 && Math.abs(c.x) <= 6 && c.z >= 4 && c.z <= 12;
    const down = { x: 0, y: -1, z: 0 };
    const w1 = waterWalk({ x: 0.5, y: 68.5, z: 8.5 }, down, WATER_WALK_MAX, col);
    assert.ok(Math.abs(w1.back - 1.5) < 1e-12 && w1.cos === 1, `straight down: 1.5 blocks of water above the aim (${JSON.stringify(w1)})`);
    const past = waterWalk({ x: 0.5, y: 61.5, z: 8.5 }, down, WATER_WALK_MAX, col);
    assert.deepEqual([past.back, past.cos], [Infinity, 1], "8.5 blocks: past the walk's end");
    assert.deepEqual(waterWalk({ x: 0.5, y: 71.5, z: 8.5 }, down, WATER_WALK_MAX, col), { back: 0, cos: 1, reads: 1 }, "the aim in the air: one read");
    const slant = { x: 0, y: -Math.sin(40 * DEG), z: Math.cos(40 * DEG) };
    const ws = waterWalk({ x: 0.5, y: 68, z: 8.5 }, slant, WATER_WALK_MAX, col);
    assert.ok(Math.abs(ws.back - 2 / Math.sin(40 * DEG)) < 1e-9 && Math.abs(ws.cos - Math.sin(40 * DEG)) < 1e-12, `40° down: the way through 2 blocks of water and the surface's cosine (${JSON.stringify(ws)})`);
    let reads = 0;
    const counted7 = waterWalk({ x: 0.5, y: 61.5, z: 8.5 }, down, WATER_WALK_MAX, (c) => { reads++; return col(c); });
    assert.ok(reads <= WATER_WALK_MAX + 2, `bounded: ${reads} block reads`);
    assert.equal(counted7.reads, reads, "it says how many cells it read");
    assert.equal(w1.reads, 3, "1.5 blocks of water straight down: the aim's cell, the cell above, the air above it");
    // the tank: the eye on a tower (y 75.62), cows pinned in the water at four depths of their backs (1, 2.5, 4, 6.2)
    const eye = { x: 0, y: 75.62, z: 0 };
    const tank = (over = {}) => ({ ...env(voxelRay([]), { eye }), water: counted((q, u, max) => waterWalk(q, u, max, col)), ...over });
    const at = (x, top) => box(x, top - 0.65, 8.5, 0.45, 0.65, 0.45);
    const cows = [[-4.5, 69, "d1"], [-1.5, 67.5, "d2"], [1.5, 66, "d4"], [4.5, 63.8, "d6"]].map(([x, top, id]) => ({ id, heat: "warm", box: at(x, top), inWater: true }));
    const e = tank();
    const em = emitV2(cows, [], false, e);
    const by = (id) => em.spawns.filter((sp) => sp.id === id);
    const eyeTo = (q) => Math.hypot(q.x - eye.x, q.y - eye.y, q.z - eye.z);
    for (const id of ["d1", "d2"]) {
        assert.ok(by(id).length >= 1, `${id}: shown (${JSON.stringify(em.stats)})`);
        for (const sp of by(id)) {
            assert.deepEqual(sp.rgb, DIM_WARM, `${id}: dimmed`);
            assert.ok(sp.y > 70, `${id}: in front of the surface (y ${sp.y})`);
        }
    }
    assert.deepEqual([by("d4").length, by("d6").length], [0, 0], "4 and 6 blocks under: hidden");
    assert.deepEqual([em.stats.back, em.stats.clear], [0, 0], "no reverse ray for an aim in water; never clear");
    assert.ok(em.stats.water >= 6, JSON.stringify(em.stats));
    // without the water probe (or for a candidate not in water) the water is not seen — the walk's bug
    const blind = emitV2(cows.map((c) => ({ ...c, inWater: false })), [], false, tank());
    assert.equal(blind.spawns.filter((sp) => sp.rgb[0] === 1).length, blind.spawns.length, "not in water: the ray passes the water — bright");
    assert.ok(blind.spawns.length >= 8);
    const noProbe = tank();
    delete noProbe.water;
    assert.equal(emitV2(cows, [], false, noProbe).spawns.length, blind.spawns.length);
    // the deepest costs no ray at all (more than WATER_WALK_MAX of water)
    const r6 = counted(clearRay);
    const deep = emitV2([cows[3]], [], false, tank({ ray: r6 }));
    assert.deepEqual([deep.spawns.length, r6.calls.length], [0, 0]);
    // at the surface (seen from lower down): the upper point in the air is bright, the lower in the water dimmed
    const swim = { id: "s", heat: "warm", box: box(0, 69.9, 8.5, 0.45, 0.65, 0.45), inWater: true };
    const sw = emitV2([swim], [], false, tank({ eye: { x: 0, y: 71.12, z: 0 } }));
    assert.equal(sw.spawns.length, 2);
    assert.deepEqual(sw.spawns.map((sp) => sp.rgb[0]).sort(), [OCC_DIM, 1], `bright above, dimmed below (${JSON.stringify(sw.stats)})`);
    // a cow in a 1-deep puddle (its legs in the water): the same
    const puddle = (c) => c.y === 69 && Math.abs(c.x) <= 6 && c.z >= 4 && c.z <= 12;
    const pd = emitV2([{ id: "p", heat: "warm", box: box(0, 70.0, 8.5, 0.45, 0.65, 0.45), inWater: true }], [], false, tank({ water: (q, u, max) => waterWalk(q, u, max, puddle) }));
    assert.ok(pd.spawns.some((sp) => sp.rgb[0] === 1), "its back above the puddle: bright");
    // players: not sneaking — shown under a little water; sneaking — hidden (as behind a wall), no ray spent
    const pl = (sneaking) => ({ id: "pl", heat: "player", box: box(-4.5, 68.1, 8.5, 0.3, 0.9, 0.3), isPlayer: true, sneaking, inWater: true });
    assert.ok(emitV2([pl(false)], [], false, tank()).spawns.length >= 1, "a player 1 block under: shown");
    const rs = counted(clearRay);
    const sn = emitV2([pl(true)], [], false, tank({ ray: rs }));
    assert.deepEqual([sn.spawns.length, rs.calls.length], [0, 0], "a sneaking player under water: hidden, no ray");
    // a far mob swimming (its centre just under the surface, 20+ blocks out): its top clears the water — bright
    const farSwim = { id: "fs", heat: "warm", box: box(0, 69.8, 22, 0.45, 0.65, 0.45), inWater: true };
    const wide = (c) => c.y >= 60 && c.y <= 69 && Math.abs(c.x) <= 6 && c.z >= 4 && c.z <= 30;
    const fsw = emitV2([farSwim], [], false, tank({ water: (q, u, max) => waterWalk(q, u, max, wide) }));
    assert.deepEqual([fsw.spawns.length, fsw.spawns[0]?.rgb[0], fsw.stats.top], [1, 1, 1], `its back over the water, bright (${JSON.stringify(fsw.stats)})`);
    // a probe that throws (an unloaded chunk): no water seen, nothing thrown
    const thr = emitV2([cows[0]], [], false, tank({ water: () => { throw new Error("unloaded"); } }));
    assert.ok(thr.spawns.length >= 1 && thr.spawns.every((sp) => sp.rgb[0] === 1));
    assert.ok(eyeTo(em.spawns[0]) < eyeTo(cows[0].box.center));
});

test("v0.2 water under a block (the review): ice or glass over the water counts too — the span runs from the block's near face to the aim; a mob far out under water is never drawn bright by its top when the top is in the water as well; 2 under at 20 blocks shows dimmed at the surface, beyond XRAY_RANGE it is hidden", () => {
    const col = (c) => c.y >= 60 && c.y <= 69 && Math.abs(c.x) <= 6 && c.z >= 4 && c.z <= 40;
    const eye = { x: 0, y: 75.62, z: 0 };
    const tank = (cells, over = {}) => ({ ...env(voxelRay(cells), { eye }), water: (q, u, max) => waterWalk(q, u, max, col), ...over });
    const cow = (top, z = 8.5) => ({ id: "c", heat: "warm", box: box(0.5, top - 0.65, z, 0.45, 0.65, 0.45), inWater: true });
    // its back 1 under the surface (y 70): through the water alone 1–2 blocks — shown
    const open = emitV2([cow(69)], [], false, tank([]));
    assert.ok(open.spawns.length >= 1 && open.spawns.every((sp) => sp.rgb[0] === OCC_DIM), JSON.stringify(open.stats));
    // under 2 blocks of ice lying on the water (y 70, 71): ice + water ≥ 3.5 thick on every point — hidden
    const ice2 = slab(-6, 6, 70, 71, 4, 12);
    const under2 = emitV2([cow(69)], [], false, tank(ice2));
    assert.deepEqual([under2.spawns.length, under2.stats.occluded], [0, 0], `ice 2 + water: hidden (${JSON.stringify(under2.stats)})`);
    // 1 block of ice: the upper point (1.5–2.5 of ice and water) shows dimmed, in front of the ice's top (y > 71)
    const under1 = emitV2([cow(69)], [], false, tank(slab(-6, 6, 70, 70, 4, 12)));
    assert.ok(under1.spawns.length >= 1, JSON.stringify(under1.stats));
    for (const sp of under1.spawns) assert.ok(sp.rgb[0] === OCC_DIM && sp.y > 71, `in front of the ice: ${JSON.stringify(sp)}`);
    // far out (a far blob): 4.5 under at 20 blocks — its centre and its top in the water: hidden, never bright
    const r = counted(clearRay);
    const deepFar = emitV2([cow(65.5, 20)], [], false, tank([], { ray: r }));
    assert.deepEqual(deepFar.spawns, [], `4.5 under, 20 out: hidden (${JSON.stringify(deepFar.stats)})`);
    assert.equal(deepFar.stats.top, 0, "no bright top through the water");
    assert.equal(r.calls.length, 1, "its line of sight only (a far blob's top is tried, so the water alone does not end it; the top's own walk finds water: no ray for it)");
    // seen from higher up (eye y 85.62): its centre 1.5 under, 20 blocks out (26 from the eye) — a far blob within
    // XRAY_RANGE, its top in the water too: dimmed at the surface; 26 out (31 from the eye): beyond the range, hidden
    const high = { eye: { x: 0, y: 85.62, z: 0 } };
    const far2 = emitV2([cow(69.15, 20)], [], false, tank([], high));
    assert.equal(far2.spawns.length, 1, JSON.stringify(far2.stats));
    assert.ok(far2.spawns[0].rgb[0] === OCC_DIM && far2.spawns[0].y > 70 && far2.stats.top === 0, JSON.stringify(far2));
    const beyond = emitV2([cow(69.15, 26)], [], false, tank([], high));
    assert.deepEqual([beyond.spawns.length, beyond.stats.water > 0], [0, true], JSON.stringify(beyond.stats));
});

test("v0.2 the water walks have a budget (the review: 40 fish or guardians in deep water could walk up to 4,000 cells an emission by the bound, outside every budget): at most WATER_READ_BUDGET reads (+ one walk) per emission; a candidate whose walk does not fit waits and leads the next emission — every one is served within a few; water alone thicker than XRAY_SPAN costs no ray", () => {
    assert.equal(WATER_READ_BUDGET, 240);
    // a deep sea (y 40…69, surface 70) seen from a pier: 40 squids 2–8 blocks under, 8–20 blocks out
    const sea = (c) => c.y >= 40 && c.y <= 69;
    let reads = 0;
    const probe = (q, u, max) => waterWalk(q, u, max, (c) => { reads++; return sea(c); });
    const rng = lcg(9);
    const squids = Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, heat: "warm", inWater: true,
        box: box(-12 + rng() * 24, 69.5 - 2 - rng() * 6, 8 + rng() * 12, 0.4, 0.45, 0.4) }));
    const eye = { x: 0, y: 72.62, z: 0 };
    const served = new Map(), spans = new Map(), first = new Map();
    for (let k = 0; k < 6; k++) {
        reads = 0;
        const ray = counted(clearRay);
        const em = emitV2(squids, [], false, { ...env(ray, { eye, now: 100 + 3 * k, served, spans }), water: probe });
        assert.equal(em.stats.waterReads, reads, "the stats count every read");
        assert.ok(reads <= WATER_READ_BUDGET + 1 + 3 * (Math.ceil(WATER_WALK_MAX) + 2), `emission ${k}: ${reads} reads`);
        assert.ok(em.rays <= RAY_BUDGET);
        for (const s of squids) if (served.get(s.id) === 100 + 3 * k && !first.has(s.id)) first.set(s.id, k);
        if (k === 0) assert.ok(em.stats.skipped > 0, `the first emission cannot walk for all 40 (${JSON.stringify(em.stats)})`);
    }
    assert.equal(first.size, 40, "every squid served");
    assert.ok(Math.max(...first.values()) <= 3, `within four emissions: ${JSON.stringify([...first])}`);
    // the early hide: a cow 4 blocks under, straight below a tower — 4 of water (thicker than 3, less than the walk's 6)
    const r = counted(clearRay);
    const col = (c) => c.y >= 60 && c.y <= 69;
    const four = emitV2([{ id: "d4", heat: "warm", inWater: true, box: box(0.5, 65.35, 2.5, 0.45, 0.65, 0.45) }], [], false,
        { ...env(r, { eye: { x: 0.5, y: 75.62, z: 0.5 } }), water: (q, u, max) => waterWalk(q, u, max, col) });
    assert.deepEqual([four.spawns.length, r.calls.length], [0, 0], `hidden by the water alone, no ray (${JSON.stringify(four.stats)})`);
});

test("v0.2 a far blob whose top walk finds the water reads spent waits (the review): beyond XRAY_RANGE its top is all that could show it — not hidden, it leads the next emission and shows bright", () => {
    // a far cow 30 out (beyond XRAY_RANGE), its centre half a block under the surface (y 70), its back above it; the
    // first walk (its centre's) spends the whole budget
    const col = (c) => c.y >= 60 && c.y <= 69;
    let calls = 0;
    const water = (q, u, max) => { calls++; const w = waterWalk(q, u, max, col); return { ...w, reads: calls === 1 ? WATER_READ_BUDGET : w.reads }; };
    const served = new Map();
    const cow = { id: "fc", heat: "warm", inWater: true, box: box(0.5, 69.5, 30, 0.45, 0.65, 0.45) };
    const e = emitV2([cow], [], false, { ...env(clearRay, { eye: { x: 0, y: 75.62, z: 0 }, served }), water });
    assert.deepEqual([e.spawns.length, e.stats.skipped, served.has("fc")], [0, 1, false], `it waits (${JSON.stringify(e.stats)})`);
    calls = 1; // the next emission: reads as usual — its top over the water shows it bright
    const f = emitV2([cow], [], false, { ...env(clearRay, { eye: { x: 0, y: 75.62, z: 0 }, served, now: 103 }), water });
    assert.deepEqual([f.spawns.length, f.spawns[0]?.rgb[0], f.stats.top], [1, 1, 1], JSON.stringify(f.stats));
});

test("v0.2 farOn: a cached far surface is met on each aim's own line, never beyond the aim; without a plane (or a line along it) the cached distance", () => {
    const eye = { x: 0, y: 0, z: 0 };
    const t = (x, z, d) => { const n = Math.hypot(x, z); return { d, u: { x: x / n, y: 0, z: z / n } }; };
    const back = { tick: 0, farD: 8, p: { x: 0, y: 0, z: 8 }, n: { x: 0, y: 0, z: 1 } }; // a wall's back face z 8
    assert.ok(Math.abs(farOn(back, eye, t(0, 1, 10)) - 8) < 1e-12, "head-on: 8");
    assert.ok(Math.abs(farOn(back, eye, t(1, 1, 14)) - 8 * Math.SQRT2) < 1e-9, "45°: 8√2 on that line");
    assert.equal(farOn(back, eye, t(0, 1, 6)), 6, "the plane beyond the aim: at most the aim's distance");
    assert.equal(farOn({ tick: 0, farD: 7 }, eye, t(1, 1, 14)), 7, "no plane: the cached distance");
    assert.equal(farOn(back, eye, t(1, 0, 14)), 8, "a line along the plane: the cached distance");
});

test("v0.2 the far top fallback (the skeptic: a cow's back over a 1-block wall was hidden): a far blob hidden at its centre is drawn at its top, bright, when that clears the occluder — also inside the x-ray range, instead of the dimmed x-ray blob", () => {
    // a 1-block wall 3 blocks before the cow: the line to its centre (y 64.65) passes through it, the line to its back
    // (y 64.65 + 0.9 × 0.65) over it
    for (const z of [34, 22]) {
        const cow = cowAt(z);
        const ray = voxelRay(slab(-3, 3, 64, 64, z - 3, z - 3));
        const e = emitV2([{ id: "c", heat: "warm", box: cow }], [], false, env(ray));
        assert.equal(e.spawns.length, 1, `cow at ${z}: ${JSON.stringify(e.stats)}`);
        const sp = e.spawns[0];
        const top = topAim(cow, EYE, MIN_ANGLE);
        assert.ok(onLine(sp, top.q), "aimed at the box top");
        assert.ok(Math.abs(top.q.y - (cow.center.y + TOP_AIM * cow.extent.y)) < 1e-12);
        assert.deepEqual(sp.rgb, [1, 0.45, 0.05], "bright: seen over the wall");
        assert.ok(Math.abs(mDist(sp) - PROJECT_MAX) < 1e-9);
        assert.deepEqual([e.stats.top, e.stats.back, e.rays], [1, 0, 2], "no reverse ray needed");
    }
    // near candidates have their own points by height: no fallback ray
    const near = emitV2([{ id: "c", heat: "warm", box: cowAt(9.5) }], [], false, env(voxelRay(slab(-3, 3, 64, 66, 5, 5))));
    assert.equal(near.stats.top, 0);
});

test("v0.2 players (owner default): like mobs, through blocks only when not sneaking; in clear sight a sneaking player still shows; invisible players never (filterCandidates)", () => {
    const wall = voxelRay(slab(-3, 3, 64, 66, 5, 5));
    const pl = box(0, 64.9, 9.5, 0.3, 0.9, 0.3);
    const PALE = [1, 0.95, 0.8];
    const stand = emitV2([{ id: "p", heat: "player", box: pl, isPlayer: true, sneaking: false }], [], false, env(wall));
    assert.equal(stand.spawns.length, 3, "standing behind the wall: shown (3 points by height)");
    for (const sp of stand.spawns) assert.deepEqual(sp.rgb, PALE.map((v) => v * OCC_DIM));
    const sneak = emitV2([{ id: "p", heat: "player", box: pl, isPlayer: true, sneaking: true }], [], false, env(voxelRay(slab(-3, 3, 64, 66, 5, 5))));
    assert.deepEqual([sneak.spawns.length, sneak.stats.back], [0, 0], "sneaking behind the wall: hidden, no reverse ray");
    const open = emitV2([{ id: "p", heat: "player", box: pl, isPlayer: true, sneaking: true }], [], false, env(clearRay));
    assert.equal(open.spawns.length, 3, "sneaking in clear sight: shown");
    for (const sp of open.spawns) assert.deepEqual(sp.rgb, PALE);
    // the rule
    assert.equal(xrayAllowed({ isPlayer: false, sneaking: true }), true, "mobs always");
    assert.equal(xrayAllowed({ isPlayer: true, sneaking: false }), true);
    assert.equal(xrayAllowed({ isPlayer: true, sneaking: true }), false);
    assert.equal(xrayAllowed({ isPlayer: true, sneaking: true }, "always"), true);
    assert.equal(xrayAllowed({ isPlayer: true, sneaking: false }, "never"), false);
    // invisible players are never candidates (also not through walls); invisible mobs still glow
    const c = filterCandidates([
        { id: "ghost", typeId: "minecraft:player", location: { x: 0, y: 65, z: 9 }, isPlayer: true, invisible: true },
        { id: "zombie", typeId: "minecraft:zombie", location: { x: 0, y: 65, z: 9 }, invisible: true },
    ], VIEWER);
    assert.deepEqual(c.map((x) => x.id), ["zombie"]);
});

test("v0.2 a ray that throws (a non-ticking chunk) hides that aim; a reverse ray that finds no surface (water is hit only from the air) counts the whole rest of the way as occluded", () => {
    const throwing = counted(() => null);
    const t = emitV2([{ id: "c", heat: "warm", box: cowAt(9.5) }, { id: "far", heat: "warm", box: cowAt(40) }], [], false, env(throwing));
    assert.deepEqual([t.spawns.length, t.stats.throws, t.stats.hidden], [0, 3, 3], "hidden, counted");
    // a surface only the forward ray sees at 5 blocks (a water surface over a submerged mob)
    const oneSided = (from, dir, dist) => (dir.z > 0 && dist > 5 ? { t: 5, cos: 1 } : { t: Infinity, cos: 1 });
    const deep = emitV2([{ id: "c", heat: "warm", box: cowAt(9.5) }], [], false, env(oneSided));
    assert.equal(deep.spawns.length, 0, "4+ blocks under the surface: hidden (the trivial pass the skeptic found is gone)");
    const shallow = emitV2([{ id: "c", heat: "warm", box: cowAt(7.5) }], [], false, env(oneSided));
    assert.equal(shallow.spawns.length, 2, "2 blocks under: shown");
    for (const sp of shallow.spawns) assert.ok(mDist(sp) < 5 && mDist(sp) >= 5 - OCC_PULL - 1e-9);
});

test("v0.2 markV2: the x-ray limits (28 blocks, span 3) are inclusive; an oblique face pulls the marker further toward the eye (never past half the way); a marker at the eye is not drawn", () => {
    const aim = (d, dc = d, ang = 0.03) => ({ q: { x: 0, y: EYE.y, z: d }, d, u: { x: 0, y: 0, z: 1 }, ang, dc, far: false });
    const clear = markV2(EYE, aim(30), { hitT: Infinity, backT: Infinity }, true);
    assert.deepEqual([clear.m, clear.occluded, clear.z], [16, false, 16]);
    assert.ok(Math.abs(clear.size - 0.03 * 16) < 1e-12);
    assert.equal(markV2(EYE, aim(12), { hitT: 11.96, backT: Infinity }, true).occluded, false, "a hit within LOS_EPS of the aim is its own cell");
    assert.ok(markV2(EYE, aim(28), { hitT: 20, backT: 7, cos: 1 }, true), "dc 28: shown");
    assert.equal(markV2(EYE, aim(28.01), { hitT: 20, backT: 7, cos: 1 }, true), null, "dc 28.01: hidden");
    assert.ok(markV2(EYE, aim(10), { hitT: 5, backT: 2, cos: 1 }, true), "span exactly 3: shown");
    assert.equal(markV2(EYE, aim(10), { hitT: 5, backT: 1.99, cos: 1 }, true), null, "span 3.01: hidden");
    assert.equal(markV2(EYE, aim(10), { hitT: 5, backT: 4, cos: 1 }, false), null, "x-ray not allowed");
    const head = markV2(EYE, aim(10), { hitT: 5.5, backT: 3, cos: 1 }, true);
    const obl = markV2(EYE, aim(10), { hitT: 5.5, backT: 3, cos: 0.5 }, true);
    assert.ok(Math.abs(head.m - (5.5 - OCC_PULL)) < 1e-12, `head-on: the near face − 0.15 (${head.m})`);
    assert.ok(obl.m < head.m && obl.m >= 5.5 / 2, `oblique: further, at most half the way (${obl.m})`);
    assert.ok(Math.abs(obl.size / obl.m - 0.03) < 1e-12, "the angular size kept");
    const steep = markV2(EYE, aim(10, 10, 1), { hitT: 5.5, backT: 3, cos: 0.01 }, true);
    assert.ok(Math.abs(steep.m - 5.5 / 2) < 1e-12, "the pull never passes half the way");
    assert.equal(markV2(EYE, aim(10), { hitT: 0.04, backT: 6, cos: 1 }, true), null, "an occluder at the eye: nothing to draw");
});

test("v0.2 the ray budget counts line-of-sight, top and reverse rays; a candidate whose first aim can't get every ray it needs is not guessed — it waits and leads the next emission", () => {
    const cells = slab(-12, 12, 64, 66, 5, 5);
    const cows = Array.from({ length: 16 }, (_, i) => ({ id: `c${i}`, heat: "warm", box: cowAt(9.5, -7.5 + i) }));
    const ray = voxelRay(cells);
    const e = emitV2(cows, [], false, env(ray));
    assert.ok(e.rays <= RAY_BUDGET && ray.calls.length === e.rays, `${e.rays} rays`);
    assert.deepEqual([e.rays, e.spawns.length, e.stats.skipped, e.stats.back], [40, 24, 0, 16], "16 cows × (1 point + its reverse ray), then 8 of them their other point (the span cached)");
    // 19 cows behind the wall take 38 rays; a far cow behind a high wall gets its line of sight and its top but no ray
    // for its span: no marker (never guessed), not served — the next emission it goes first and shows
    const high = slab(-12, 12, 64, 68, 5, 5);
    const nineteen = [...Array.from({ length: 19 }, (_, i) => ({ id: `c${i}`, heat: "warm", box: cowAt(9.5, -9 + i) })), { id: "far", heat: "warm", box: cowAt(20) }];
    const spans = new Map(), served = new Map();
    const f = emitV2(nineteen, [], false, env(voxelRay(high), { spans, served }));
    assert.equal(f.rays, RAY_BUDGET);
    assert.equal(f.spawns.length, 19, "the far cow is not guessed");
    assert.deepEqual([f.stats.skipped, served.has("far"), served.get("c0")], [1, false, 100]);
    const g = emitV2(nineteen, [], false, env(voxelRay(high), { now: 103, spans, served }));
    const eyeTo = (q) => Math.hypot(q.x - EYE.x, q.y - EYE.y, q.z - EYE.z);
    assert.ok(g.spawns.length >= 20 && g.rays <= RAY_BUDGET, JSON.stringify(g.stats));
    assert.ok(onLine(g.spawns[0], cowAt(20).center, 1e-6) && g.spawns[0].z < 5 && g.spawns[0].rgb[0] === OCC_DIM && eyeTo(g.spawns[0]) < 5, "the far cow leads: its dimmed blob in front of the wall");
    assert.equal(served.get("far"), 103);
});

test("v0.2 the herd (the walk's skeptic: 24 cows 6–14 blocks ahead, 4 cows ~25 blocks out in clear sight above them never got a marker): every candidate gets a marker within a few emissions — at once in the open, within two behind a wall — with the same 40 rays", () => {
    // the herd: 24 adult cows 6–14 blocks ahead in 4 rows of 6; the four far cows on a platform 25 blocks out, 3 up
    const herd = [];
    for (let r = 0; r < 4; r++) for (let i = 0; i < 6; i++) herd.push({ id: `h${r}${i}`, heat: "warm", box: box(-5 + 2 * i, 64.65, 6.5 + 2.5 * r, 0.45, 0.65, 0.45) });
    const far = Array.from({ length: 4 }, (_, i) => ({ id: `f${i}`, heat: "warm", box: box(-4.5 + 3 * i, 67.65, 25.5, 0.45, 0.65, 0.45) }));
    const all = [...herd, ...far]; // nearest first, as the engine passes them
    /** The ids marked by an emission's spawns (each spawn names its candidate). */
    const markedBy = (spawns) => new Set(spawns.map((sp) => sp.id));
    // in the open: all 28 in the first emission (the old code: the 40 rays went to the 20 nearest, 2 each — the far 4
    // never had one, emission after emission)
    const served = new Map();
    const ray = counted(clearRay);
    const e1 = emitV2(all, [], false, env(ray, { served }));
    assert.equal(markedBy(e1.spawns).size, 28, `all 28 marked at once (${JSON.stringify(e1.stats)})`);
    assert.deepEqual([e1.rays, e1.stats.skipped, e1.spawns.length], [RAY_BUDGET, 0, 28 + 12], "one ray each, the 12 left for the nearest cows' second points");
    for (const id of ["f0", "f1", "f2", "f3"]) assert.ok(markedBy(e1.spawns).has(id), id);
    // without the served map (a caller that keeps none) the order is the nearest first — still one each first
    assert.equal(markedBy(emitV2(all, [], false, env(clearRay)).spawns).size, 28);
    // behind a 1-block wall (each first aim needs its line of sight AND a reverse ray): within two emissions every one
    // has had a marker, then every emission marks all of them (the spans cached)
    const wall = slab(-12, 12, 64, 68, 5, 5);
    const spans = new Map(), sv = new Map(), seen = new Set();
    const firstSeen = new Map();
    for (let k = 0; k < 4; k++) {
        const em = emitV2(all, [], false, env(voxelRay(wall), { now: 100 + 3 * k, spans, served: sv }));
        assert.ok(em.rays <= RAY_BUDGET && em.spawns.length <= VIEWER_BUDGET, JSON.stringify(em.stats));
        for (const id of markedBy(em.spawns)) { seen.add(id); if (!firstSeen.has(id)) firstSeen.set(id, k); }
        if (k >= 2) assert.equal(markedBy(em.spawns).size, 28, `emission ${k}: all 28 (${JSON.stringify(em.stats)})`);
    }
    assert.equal(seen.size, 28);
    assert.ok(Math.max(...firstSeen.values()) <= 1, `every cow within two emissions: ${JSON.stringify([...firstSeen])}`);
    // 40 candidates behind the wall (the most a viewer keeps; the farthest, 16.2 blocks out, is a far blob: line of
    // sight, top and reverse ray): never more than 40 rays, all marked within 3 emissions
    const forty = Array.from({ length: 40 }, (_, i) => ({ id: `q${i}`, heat: "warm", box: cowAt(7.5 + Math.floor(i / 10) * 2, -9 + 2 * (i % 10)) }));
    const s40 = new Map(), v40 = new Map(), got = new Set();
    for (let k = 0; k < 3; k++) {
        const em = emitV2(forty, [], false, env(voxelRay(slab(-14, 14, 64, 68, 5, 5)), { now: 200 + 3 * k, spans: s40, served: v40 }));
        assert.ok(em.rays <= RAY_BUDGET);
        for (const sp of em.spawns) got.add(sp.id);
    }
    assert.deepEqual([v40.size, got.size], [40, 40], "all 40 served and marked within three emissions");
});

test("v0.2 the second step keeps the ray budget (the review): an extra point's reverse ray may not take the line-of-sight rays its candidate's other points were admitted with — a golem whose lead point clears a low wall and whose lower points are behind it, admitted with the last 3 rays", () => {
    // 36 cows far out in the open (one ray each) and a golem 4 blocks ahead: its upper-middle point (the lead) is clear,
    // its two lowest points (below y 65.3, nearer than z 10) are occluded — the reverse ray answers 1 block back
    const eye = EYE;
    const ray = counted((from, dir, dist) => {
        if (from !== eye) return { t: 1, cos: 1, n: { x: 0, y: 0, z: 1 } };
        const y = from.y + dir.y * dist, z = from.z + dir.z * dist;
        return z < 10 && y < 65.3 ? { t: dist - 2, cos: 1 } : { t: Infinity, cos: 1 };
    });
    const far = Array.from({ length: 36 }, (_, i) => ({ id: `f${i}`, heat: "warm", box: cowAt(30, -18 + i) }));
    const e = emitV2([{ id: "golem", heat: "cold", box: GOLEM }, ...far], [], false, env(ray));
    assert.equal(ray.calls.length, e.rays);
    assert.ok(e.rays <= RAY_BUDGET, `${e.rays} rays (${JSON.stringify(e.stats)})`);
    assert.equal(e.spawns.filter((sp) => sp.id === "golem").length, 2, "the lead and the clear upper point; the occluded two wait for a reverse ray");
});

test("v0.2 the near candidates' other points go nearest first, whoever was served last (the review): with one ray left after every candidate's first, the nearest cow gets its second point", () => {
    const near = [cowAt(5), cowAt(7, 2), cowAt(9, -2)].map((b, i) => ({ id: `n${i}`, heat: "warm", box: b }));
    const far = Array.from({ length: 36 }, (_, i) => ({ id: `f${i}`, heat: "warm", box: cowAt(30, -18 + i) }));
    // served long ago: n2 first, then n1; n0 (the nearest) last served at the previous emission
    const served = new Map([["n2", 10], ["n1", 20], ["n0", 97], ...far.map((f) => [f.id, 50])]);
    const e = emitV2([...near, ...far], [], false, env(clearRay, { served }));
    const count = (id) => e.spawns.filter((sp) => sp.id === id).length;
    assert.deepEqual([e.rays, e.stats.extra], [RAY_BUDGET, 1], JSON.stringify(e.stats));
    assert.deepEqual([count("n0"), count("n1"), count("n2")], [2, 1, 1], "the one extra point is the nearest cow's");
    assert.deepEqual(e.spawns.slice(0, 2).map((sp) => sp.id), ["n2", "n1"], "the first points went least recently served first");
});

test("v0.2 the ray budget is never exceeded (E2E 2026-12-13: 41 rays in a dense scene): an extra ray of one aim may not take the line-of-sight rays its candidate's later aims were admitted with", () => {
    const wall = slab(-12, 13, 64, 66, 5, 5);
    const player = (id, x) => ({ id, heat: "player", box: box(x, 64.9, 9.5, 0.3, 0.9, 0.3), isPlayer: true, sneaking: false });
    // 10 players behind the wall and a far cow in the open: one marker each first (10 × (1 + 1 reverse) + 1 = 21 rays),
    // then the players' other two points (the span cached: 2 rays each) while they fit — the 10th does not (41)
    const cands = [...Array.from({ length: 9 }, (_, i) => player(`p${i}`, -8 + 2 * i)), { id: "far", heat: "warm", box: box(150, 64.65, 40, 0.45, 0.65, 0.45) }, player("last", 10)];
    const ray = voxelRay(wall);
    const e = emitV2(cands, [], false, env(ray));
    assert.equal(ray.calls.length, e.rays);
    assert.deepEqual([e.rays, e.spawns.length, e.stats.extra], [39, 11 + 9 * 2, 18], `${e.rays} rays (${JSON.stringify(e.stats)})`);
    // random dense scenes, with and without the served map, over several emissions: never past the budget
    const rng = lcg(5);
    for (let k = 0; k < 200; k++) {
        const cs = Array.from({ length: 40 }, (_, i) => (rng() < 0.5
            ? player(`q${i}`, -10 + rng() * 22)
            : { id: `c${i}`, heat: "warm", box: box(-20 + rng() * 40, 64.65, 6.5 + rng() * 30, 0.45, 0.65, 0.45) }));
        const spans = new Map(), served = k % 2 ? new Map() : undefined;
        for (let n = 0; n < 3; n++) {
            const r = voxelRay(wall);
            const em = emitV2(cs, [], false, env(r, { rng, now: 100 + 3 * n, spans, served }));
            assert.ok(em.rays <= RAY_BUDGET && r.calls.length === em.rays, `scene ${k}: ${em.rays} rays`);
            assert.ok(em.spawns.length <= VIEWER_BUDGET);
        }
    }
});

test("v0.2 the span cache: a candidate's far occluding surface is reused for 10 ticks, then cast again; an entry from a later tick (a clock rewind) is not trusted", () => {
    const cells = slab(-3, 3, 64, 66, 5, 5);
    const cow = [{ id: "cow", heat: "warm", box: cowAt(9.5) }];
    const spans = new Map();
    const at = (now) => emitV2(cow, [], false, env(voxelRay(cells), { now, spans })).stats;
    assert.deepEqual([at(100).back, spans.get("cow").tick], [1, 100]);
    assert.ok(Math.abs(spans.get("cow").farD - 6) < 0.1, `the wall's far face ≈ 6 blocks out: ${spans.get("cow").farD}`);
    const s105 = at(105);
    assert.deepEqual([s105.back, s105.cached], [0, 2], "within 10 ticks: no reverse ray");
    assert.equal(at(110).back, 1, "10 ticks later: cast again");
    assert.equal(at(99).back, 1, "an entry from the future is not trusted");
});

test("v0.2 demand: viewerDemand counts aims (near points, far blobs) + hot blocks ≤ 48; viewerLoad adds 1.5 per occlusion ray (≤ 40) — the backoff counts the rays", () => {
    assert.equal(viewerDemand([{ box: cowAt(5) }, { box: cowAt(30) }, { box: GOLEM }], EYE, 3), 2 + 1 + 4 + 3);
    assert.equal(viewerDemand(Array.from({ length: 30 }, () => ({ box: GOLEM })), EYE, 0), VIEWER_BUDGET);
    assert.equal(viewerLoad(48, 40), 48 + 1.5 * 40);
    assert.equal(viewerLoad(10, 100), 10 + 1.5 * RAY_BUDGET, "rays above the budget never happen; capped");
    assert.equal(viewerLoad(10, undefined), 10);
    assert.equal(nextLevel(0, 5 * viewerLoad(48, 40)), 1, "five full viewers back off to 6 ticks (540 / 3 > 160)");
    assert.equal(nextLevel(0, 5 * viewerLoad(48, 0)), 0, "the same spawns without rays stay at 3 ticks (as v0.1)");
});

test("v0.2 colours: undead and golems cyan-white (owner default; the frozen table keeps its dim violet), occluded markers at 75 %", () => {
    assert.deepEqual(markerColorV2("cold"), COLD_RGB);
    assert.notDeepEqual(markerColor("cold"), COLD_RGB, "the frozen table is unchanged");
    for (const h of ["warm", "player", "hot"]) assert.deepEqual(markerColorV2(h), markerColor(h), h);
    assert.equal(markerColorV2("none"), null);
    assert.deepEqual(dimmed([1, 0.5, 0.2]), [0.75, 0.375, 0.15000000000000002]);
});

test("backoff: the interval goes 3 → 6 → 9 when the average load exceeds 160 per tick, and back down with headroom", () => {
    assert.equal(intervalFor(0), 3);
    assert.equal(intervalFor(1), 6);
    assert.equal(intervalFor(2), 9);
    assert.equal(intervalFor(7), 9);
    assert.equal(intervalFor(-1), 3);
    assert.equal(nextLevel(0, 0), 0);
    assert.equal(nextLevel(0, 480), 0, "10 full viewers: exactly 160 per tick");
    assert.equal(nextLevel(0, 481), 1);
    assert.equal(nextLevel(0, 960), 1);
    assert.equal(nextLevel(0, 961), 2);
    assert.equal(nextLevel(0, 100000), 2, "never beyond 9 ticks");
    assert.equal(nextLevel(2, 700), 1, "700/6 fits with headroom");
    assert.equal(nextLevel(1, 400), 1, "400/3 = 133 > 128: stays (hysteresis)");
    assert.equal(nextLevel(1, 384), 0, "384/3 = 128: back to 3 ticks");
    assert.equal(nextLevel(1, 0), 0);
});

test("dueViewers: staggered by index, each viewer once per interval, rotating order", () => {
    for (const level of [0, 1, 2]) {
        const iv = intervalFor(level);
        const seen = new Map();
        for (let t = 600; t < 600 + iv * 4; t++) for (const k of dueViewers(7, t, level)) seen.set(k, (seen.get(k) ?? 0) + 1);
        for (let k = 0; k < 7; k++) assert.equal(seen.get(k), 4, `level ${level} viewer ${k}`);
    }
    const firsts = new Set();
    for (let t = 0; t < 30; t += 3) firsts.add(dueViewers(9, t, 0)[0]);
    assert.ok(firsts.size > 1, "the first served viewer rotates");
    assert.deepEqual(dueViewers(0, 5, 0), []);
});

test("hotDue: every second emission (every 6 ticks at the base interval)", () => {
    const at = [];
    for (let t = 0; t < 24; t += 3) if (hotDue(t, 0)) at.push(t);
    assert.deepEqual(at, [0, 6, 12, 18]);
    const slow = [];
    for (let t = 0; t < 36; t += 9) if (hotDue(t, 2)) slow.push(t);
    assert.deepEqual(slow, [0, 18]);
});

test("a crowded server: per-tick spawns never exceed 160, every viewer still gets markers", () => {
    const golems = Array.from({ length: 16 }, (_, i) => ({ id: `g${i}`, heat: "cold", box: GOLEM }));
    const viewers = 30;
    const one = emitV2(golems, [], false, env(clearRay));
    const demand = viewers * viewerLoad(viewerDemand(golems, EYE, 0), one.rays);
    const level = nextLevel(0, demand);
    assert.equal(level, 2);
    const served = new Array(viewers).fill(0);
    const rng = lcg(3);
    let capped = 0;
    for (let t = 0; t < 90; t++) {
        let left = TICK_BUDGET;
        const due = dueViewers(viewers, t, level);
        for (const k of due) {
            const s = emitV2(golems, [], false, env(clearRay, { rng, now: t, budgetLeft: left })).spawns;
            left -= s.length;
            served[k] += s.length;
        }
        assert.ok(left >= 0, `t=${t}: ${TICK_BUDGET - left} spawns`);
        if (due.length * VIEWER_BUDGET > TICK_BUDGET) { capped++; assert.equal(left, 0, `t=${t}: the budget is used up`); }
    }
    assert.ok(capped > 0, "some ticks wanted more than 160 and were cut");
    assert.ok(served.every((n) => n > 0), `served ${served}`);
});

test("hot grid: 16×12 rays over 4 ticks (3 rows each), once per second", () => {
    assert.deepEqual(hotGridRows(100, 100), [0, 1, 2]);
    assert.deepEqual(hotGridRows(101, 100), [3, 4, 5]);
    assert.deepEqual(hotGridRows(103, 100), [9, 10, 11]);
    for (let t = 104; t < 120; t++) assert.deepEqual(hotGridRows(t, 100), [], `t=${t}`);
    assert.deepEqual(hotGridRows(120, 100), [0, 1, 2]);
    const rows = [];
    for (let t = 100; t < 120; t++) rows.push(...hotGridRows(t, 100));
    assert.deepEqual(rows, Array.from({ length: 12 }, (_, j) => j), "each row once per cycle");
    assert.equal(hotGridDone(103, 100), true);
    assert.equal(hotGridDone(102, 100), false);
    assert.equal(hotGridDone(123, 100), true);
});

test("hot grid rays: 16 per row, unit, left-right mirrored, inside the view", () => {
    const rays = hotGridRays(SOUTH, 0, 70, [0, 6]);
    assert.equal(rays.length, 32);
    for (const r of rays) assert.ok(Math.abs(Math.hypot(r.dir.x, r.dir.y, r.dir.z) - 1) < 1e-12);
    const row0 = rays.filter((r) => r.j === 0);
    for (let i = 0; i < 8; i++) {
        const a = row0[i].dir, b = row0[15 - i].dir;
        assert.ok(Math.abs(a.x + b.x) < 1e-12 && Math.abs(a.y - b.y) < 1e-12 && Math.abs(a.z - b.z) < 1e-12);
    }
    assert.ok(row0[0].dir.y > 0, "row 0 is the top");
    assert.ok(row0[15].dir.x < 0, "column 15 is on the right (west when facing south)");
    const half = coneHalfAngle(70) / 1.3;
    for (const r of rays) assert.ok(Math.acos(r.dir.z) <= half + 1e-9, "within the half-diagonal");
});

test("collectHot: hot blocks only, one per block (nearest hit), nearest 24, each marker over its struck face (hotPoint)", () => {
    assert.equal(isHotBlock("minecraft:lava"), true);
    assert.equal(isHotBlock("minecraft:magma"), true);
    assert.equal(isHotBlock("minecraft:lit_furnace"), true);
    assert.equal(isHotBlock("minecraft:fire"), true, "the table's hot flag: fire is hot — no ray ever struck it (the walk)");
    assert.equal(isHotBlock("minecraft:soul_fire"), true);
    assert.equal(isHotBlock("minecraft:furnace"), false);
    assert.equal(isHotBlock("minecraft:stone"), false);
    assert.equal(isHotBlock("othermod:reactor"), false);
    const hit = (x, z, typeId, dist, face = "North") => ({ block: { x, y: 64, z }, typeId, point: { x: x + 0.5, y: 64.5, z }, dir: SOUTH, dist, face });
    const hot = collectHot([
        hit(0, 5, "minecraft:stone", 5),
        hit(1, 6, "minecraft:lava", 6.2, "Up"),
        hit(1, 6, "minecraft:lava", 6.0),
        hit(2, 7, "minecraft:torch", 7),
    ]);
    assert.deepEqual(hot.map((h) => h.key), ["1,64,6", "2,64,7"]);
    assert.equal(hot[0].dist, 6.0, "the nearest hit of the block (its face: North)");
    assert.deepEqual(hot[0].p, { x: 1.5, y: 64.5, z: 6 - HOT_LIFT }, "over the centre of its North face, HOT_LIFT out");
    assert.deepEqual([hot[0].typeId, hot[0].block, hot[0].seen], ["minecraft:lava", { x: 1, y: 64, z: 6 }, 0]);
    const many = Array.from({ length: 40 }, (_, i) => hit(i, 40 - i, "minecraft:magma", 40 - i));
    const kept = collectHot(many);
    assert.equal(kept.length, HOT_MAX);
    assert.equal(kept[0].dist, 1);
    assert.equal(kept.at(-1).dist, 24);
});

test("v0.2 hot markers sit whole outside the block (the walk: discs half sunk into lava and magma): over the struck face's centre, lifted more than the disc's radius along its normal — whatever way the camera-facing disc turns, none of it crosses the face; fire at its cell's centre", () => {
    assert.ok(HOT_LIFT > HOT_SIZE, `lift ${HOT_LIFT} > radius ${HOT_SIZE} (variable.size is the billboard's half-size)`);
    const cell = { x: 3, y: 63, z: 9 };
    for (const face of ["Up", "Down", "North", "South", "East", "West"]) {
        const n = FACE_NORMAL[face];
        const q = hotPoint({ block: cell, typeId: "minecraft:magma", point: { x: 3.2, y: 64, z: 9.7 }, dir: SOUTH, dist: 9, face });
        // the face's plane: through the cell's face, normal n; the marker's height above it
        const plane = { x: cell.x + 0.5 + n.x * 0.5, y: cell.y + 0.5 + n.y * 0.5, z: cell.z + 0.5 + n.z * 0.5 };
        const h = (q.x - plane.x) * n.x + (q.y - plane.y) * n.y + (q.z - plane.z) * n.z;
        assert.ok(Math.abs(h - HOT_LIFT) < 1e-12, `${face}: ${h} off the face`);
        // the disc (radius HOT_SIZE around q, any orientation) stays off the plane: its lowest point is h − HOT_SIZE > 0
        assert.ok(h - HOT_SIZE > 0, face);
        // over the face's centre: the other two coordinates are the face's centre
        for (const k of ["x", "y", "z"]) if (n[k] === 0) assert.equal(q[k], cell[k] + 0.5, `${face} ${k}`);
    }
    // the walk's case: the eye 1.62 above a lava pool's surface 8 blocks out (a 10° look down) — before, the marker sat
    // 0.1 toward the eye from the hit point: 0.017 above the surface, the disc's lower 0.38 under it
    const eye = { x: 0.5, y: 65.62, z: 0 }, surf = 64, hitP = { x: 0.5, y: surf, z: 1.62 / Math.tan(10 * DEG) };
    const u = { x: 0, y: (surf - eye.y) / Math.hypot(surf - eye.y, hitP.z), z: hitP.z / Math.hypot(surf - eye.y, hitP.z) };
    assert.ok((hitP.y - u.y * 0.1) - surf < 0.02, "the old point: on the surface (its disc half under it)");
    const q = hotPoint({ block: { x: 0, y: 63, z: Math.floor(hitP.z) }, typeId: "minecraft:lava", point: hitP, dir: u, dist: 9.2, face: "Up" });
    assert.ok(q.y - surf - HOT_SIZE * Math.cos(10 * DEG) > 0, "the camera-facing disc's lowest point clears the surface");
    // fire (struck by no ray: found in the cell in front of a hit; its hit point is the ray's entry into the fire cell)
    // is a small hot block: on the line of sight, HOT_LIFT in front of the cell — whatever face the ray entered by
    assert.deepEqual(FIRE_TYPES, ["minecraft:fire", "minecraft:soul_fire"]);
    assert.ok(isFire("minecraft:fire") && isFire("minecraft:soul_fire") && !isFire("minecraft:lava") && !isFire("minecraft:campfire"));
    assert.deepEqual(hotPoint({ block: { x: 2, y: 64, z: 7 }, typeId: "minecraft:fire", point: { x: 2.3, y: 64.4, z: 7 }, dir: SOUTH, dist: 7, face: "North" }), { x: 2.3, y: 64.4, z: 7 - HOT_LIFT });
    // a hit without a face (no known face): its point HOT_LIFT back toward the eye
    assert.deepEqual(hotPoint({ block: { x: 0, y: 64, z: 6 }, typeId: "minecraft:magma", point: { x: 0.5, y: 64.5, z: 6 }, dir: SOUTH, dist: 6 }), { x: 0.5, y: 64.5, z: 6 - HOT_LIFT });
    // collectHot uses it: fire found in front of a hit is one more hot block
    const got = collectHot([{ block: { x: 2, y: 64, z: 7 }, typeId: "minecraft:fire", point: { x: 2.4, y: 64.2, z: 7 }, dir: SOUTH, dist: 7.4, face: "North" }]);
    assert.deepEqual(got.map((h) => [h.key, h.p]), [["2,64,7", { x: 2.4, y: 64.2, z: 7 - HOT_LIFT }]]);
});

test("v0.2 small hot blocks (a torch, a lantern, fire …) are marked on the grid ray's line of sight, HOT_LIFT in front of their cell — the face rule for full blocks put a torch's disc ~1 block off it, beside a face of its mostly empty cell (0.95 from the torch, off its line of sight); full hot blocks keep the face rule", () => {
    // every small id is a hot block of the frozen table (no typo), fire included; the full hot blocks are not small
    for (const id of SMALL_HOT_TYPES) assert.ok(isHotBlock(id), `${id} is hot in block_colors_v1`);
    for (const id of FIRE_TYPES) assert.ok(isSmallHot(id), id);
    for (const id of ["minecraft:torch", "minecraft:soul_torch", "minecraft:redstone_torch", "minecraft:lantern", "minecraft:soul_lantern", "minecraft:end_rod", "minecraft:campfire", "minecraft:glow_lichen"]) assert.ok(isSmallHot(id), id);
    for (const id of ["minecraft:lava", "minecraft:flowing_lava", "minecraft:magma", "minecraft:glowstone", "minecraft:sea_lantern", "minecraft:shroomlight", "minecraft:lit_pumpkin", "minecraft:lit_furnace", "minecraft:crying_obsidian"]) assert.ok(!isSmallHot(id), id);
    // a torch standing at cell (3, 64, 5) seen from the eye 1.62 above the floor, 35° to the side: the grid ray enters
    // the torch's cell through its North face and strikes the stick at the cell's middle
    const cell = { x: 3, y: 64, z: 5 };
    const target = { x: 3.5, y: 64.4, z: 5.5 };
    const u = (() => { const d = { x: target.x - EYE.x, y: target.y - EYE.y, z: target.z - EYE.z }; const n = Math.hypot(d.x, d.y, d.z); return { x: d.x / n, y: d.y / n, z: d.z / n }; })();
    const entry = rayBox(EYE, u, cell, { x: 4, y: 65, z: 6 });
    const point = { x: EYE.x + u.x * entry.t, y: EYE.y + u.y * entry.t, z: EYE.z + u.z * entry.t };
    const q = hotPoint({ block: cell, typeId: "minecraft:torch", point, dir: u, dist: entry.t, face: entry.face });
    const back = { x: point.x - q.x, y: point.y - q.y, z: point.z - q.z };
    assert.ok(Math.abs(Math.hypot(back.x, back.y, back.z) - HOT_LIFT) < 1e-12, "HOT_LIFT before the cell's entry");
    assert.ok(Math.abs(back.x * u.x + back.y * u.y + back.z * u.z - HOT_LIFT) < 1e-12, "…on the line of sight (toward the eye)");
    // the camera-facing disc lies wholly in front of everything in the cell: its plane (normal u) is HOT_LIFT before the
    // nearest point of the cell on the line, and the torch stands at the cell's middle
    assert.ok((target.x - q.x) * u.x + (target.y - q.y) * u.y + (target.z - q.z) * u.z > HOT_LIFT + 0.4, "the stick is behind the disc");
    // the face rule (a full block) would have put it 0.95 north of the cell's middle — 0.45 off the face and 0.5 off the
    // line of sight: on screen 5° beside the torch, more than the disc's own radius (3.9° at that distance)
    const face = hotPoint({ block: cell, typeId: "minecraft:magma", point, dir: u, dist: entry.t, face: entry.face });
    const off = (p) => { const w = { x: p.x - EYE.x, y: p.y - EYE.y, z: p.z - EYE.z }; const k = w.x * u.x + w.y * u.y + w.z * u.z; return Math.hypot(w.x - u.x * k, w.y - u.y * k, w.z - u.z * k); };
    assert.ok(off(q) < 1e-9 && off(face) > 0.45, `the torch's marker on its line of sight (${off(q)}), the face rule's off it (${off(face)})`);
    // collectHot keeps the small rule for a torch found by the grid
    const got = collectHot([{ block: cell, typeId: "minecraft:torch", point, dir: u, dist: entry.t, face: entry.face }]);
    assert.deepEqual(got.map((h) => h.p), [q]);
});

test("v0.2 the hot grid's sub-cell jitter (the walk: 2×2 pools 8–9 blocks out under a shallow look got no marker; 5–6 out they did): the 16×12 grid shifts by a quarter of a cell each second (a 4-rooks pattern), and a hot block found stays for the jitter's four cycles — the old fixed grid never strikes such a pool, the jittered one within four seconds, with the same rays", () => {
    // the pattern: four offsets, each row and each column offset once, all inside the cell
    assert.equal(HOT_JITTER.length, 4);
    assert.equal(HOT_KEEP_CYCLES, HOT_JITTER.length);
    assert.deepEqual(new Set(HOT_JITTER.map((j) => j[0])).size, 4, "four places across");
    assert.deepEqual(new Set(HOT_JITTER.map((j) => j[1])).size, 4, "four heights");
    assert.ok(HOT_JITTER.flat().every((v) => Math.abs(v) < 0.5));
    // the cycle of a tick: a new offset each HOT_GRID_PERIOD, from the view's start
    assert.deepEqual([hotCycle(500, 500), hotCycle(519, 500), hotCycle(520, 500), hotCycle(559, 500), hotCycle(560, 500)], [0, 0, 1, 2, 3]);
    assert.deepEqual([0, 20, 40, 60, 80].map((dt) => hotJitter(500 + dt, 500)), [HOT_JITTER[0], HOT_JITTER[1], HOT_JITTER[2], HOT_JITTER[3], HOT_JITTER[0]]);
    // the rays stay inside their cells and there are as many
    const cam = hotGridRays(SOUTH, 0, 60, [0, 5, 11]);
    const jit = hotGridRays(SOUTH, 0, 60, [0, 5, 11], undefined, HOT_JITTER[1]);
    assert.equal(jit.length, cam.length);
    const tv = Math.tan(30 * DEG), th = (4 / 3) * tv;
    for (const r of jit) {
        const nx = r.dir.x / r.dir.z / th, ny = r.dir.y / r.dir.z / tv; // screen coordinates −1 … 1 (x mirrored: west is right)
        const ci = (1 - nx) / 2 * 16, cj = (1 - ny) / 2 * 12; // the ray's place in grid units (column from the left, row from the top)
        assert.ok(Math.abs(cj - (r.j + 0.5 + HOT_JITTER[1][1])) < 1e-9, `row ${r.j}: ${cj}`);
        assert.ok(ci > r.i - 1e-9 && ci < r.i + 1 + 1e-9 || ci > 15 - r.i - 1e-9 && ci < 16 - r.i + 1e-9, `column ${r.i}: ${ci}`);
    }
    // the walk's scene: the eye 1.62 above a flat floor (its top at y 64), looking level south at 1× (vfov 60); a 2×2
    // lava pool in the floor 8–10 blocks out — every grid ray traced to the floor
    const pool = new Set(["-1,8", "0,8", "-1,9", "0,9"]);
    /** One grid cycle's hits on the floor (y 63 cells, their Up face at 64). @param {readonly number[]} jitter */
    const cycleHits = (jitter) => {
        const hits = [];
        for (const r of hotGridRays(SOUTH, 0, 60, Array.from({ length: 12 }, (_, j) => j), undefined, jitter)) {
            if (!(r.dir.y < 0)) continue;
            const t = (64 - EYE.y) / r.dir.y;
            const p = { x: EYE.x + r.dir.x * t, y: 64, z: EYE.z + r.dir.z * t };
            if (t > 40) continue;
            const c = { x: Math.floor(p.x), y: 63, z: Math.floor(p.z) };
            hits.push({ block: c, typeId: pool.has(`${c.x},${c.z}`) ? "minecraft:lava" : "minecraft:grass_block", point: p, dir: r.dir, dist: t, face: "Up" });
        }
        return hits;
    };
    let prev = [];
    const fixed = [];
    for (let k = 0; k < 8; k++) { prev = collectHot(cycleHits([0, 0]), prev, k); fixed.push(prev.length); }
    assert.deepEqual(fixed, [0, 0, 0, 0, 0, 0, 0, 0], "the fixed grid: its rows strike the floor 6.7 and 11.2 blocks out — never the pool");
    prev = [];
    const shown = [];
    let first = -1;
    for (let k = 0; k < 8; k++) {
        prev = collectHot(cycleHits(HOT_JITTER[k % HOT_JITTER.length]), prev, k);
        shown.push(prev.length);
        if (first < 0 && prev.length) first = k;
    }
    assert.ok(first >= 0 && first < HOT_JITTER.length, `found within four cycles (cycle ${first}): ${shown}`);
    assert.ok(shown.slice(first).every((n) => n >= 1), `then shown every cycle (kept between the cycles that strike it): ${shown}`);
    // a block not struck again is dropped HOT_KEEP_CYCLES cycles after the last cycle that found it
    const once = collectHot([{ block: { x: 0, y: 63, z: 9 }, typeId: "minecraft:lava", point: { x: 0.5, y: 64, z: 9.5 }, dir: SOUTH, dist: 9.6, face: "Up" }], [], 10);
    let h = once;
    const life = [];
    for (let k = 11; k <= 15; k++) { h = collectHot([], h, k); life.push(h.length); }
    assert.deepEqual(life, [1, 1, 1, 0, 0], "found at cycle 10: shown through cycle 13, gone at 14");
    // a block struck again takes the new hit (seen anew); a stale entry from a later cycle (a restart) is not kept
    const again = collectHot([{ block: { x: 0, y: 63, z: 9 }, typeId: "minecraft:lava", point: { x: 0.5, y: 64, z: 9.2 }, dir: SOUTH, dist: 9.3, face: "Up" }], once, 12);
    assert.deepEqual([again.length, again[0].seen, again[0].dist], [1, 12, 9.3]);
    assert.deepEqual(collectHot([], once, 9), [], "an entry 'seen' after this cycle is dropped");
});

// ── v0.2 menu round: a box that reaches far from its feet (the ender dragon) ──────
/** The ender dragon's box as BDS 1.26.66.1 gives it (getAABB: extent 6.5, 2, 6.5, the centre 2 above the feet). */
const dragonBox = (feet) => box(feet.x, feet.y + 2, feet.z, 6.5, 2, 6.5);
const DRAGON_REACH = LARGE_TYPES.find((t) => t.type === "minecraft:ender_dragon").reach;
/** The viewer of these tests: the eye 1.62 above y 64, looking south at 1× (vfov 60: the picture's half-angles 37.6° × 30°). */
const V60 = { id: "me", eye: EYE, dir: SOUTH, vfov: 60 };
const offAxis = (pt, eye = EYE, dir = SOUTH) => {
    const v = { x: pt.x - eye.x, y: pt.y - eye.y, z: pt.z - eye.z };
    return Math.acos(Math.min(1, (v.x * dir.x + v.y * dir.y + v.z * dir.z) / Math.hypot(v.x, v.y, v.z)));
};
/** Is the point inside the 4:3 picture of a viewer looking south with the vertical FOV vfov (degrees)? */
const inPicture = (pt, vfov = 60, eye = EYE) => {
    const z = pt.z - eye.z, tv = Math.tan((vfov * DEG) / 2);
    return z > 0 && Math.abs(pt.x - eye.x) <= (4 / 3) * tv * z && Math.abs(pt.y - eye.y) <= tv * z;
};

test("v0.2 a dragon beside the viewer is a candidate: its feet are outside the view cone, a sphere of its reach around them is not — filterCandidates and the pre-filter keep an entry with a margin (the engine's LARGE_TYPES), and only that one", () => {
    // the feet 10 east and 4 south of the viewer: 68° off the view axis, the cone is 57° — and a third of the picture is its box
    const feet = { x: 10, y: 64, z: 4 };
    const half = coneHalfAngle(60);
    assert.ok(offAxis(feet) > half + 10 * DEG && offAxis(feet) < 75 * DEG, `the feet ${Math.round(offAxis(feet) / DEG)}° off the axis, the cone ${Math.round(half / DEG)}°`);
    assert.ok(inPicture({ x: 4, y: 65.62, z: 10 }) && inside({ x: 4, y: 65.62, z: 10 }, dragonBox(feet)), "a part of the box is in the picture");
    const dragon = { id: "dragon", typeId: "minecraft:ender_dragon", location: feet };
    assert.deepEqual(filterCandidates([dragon], V60), [], "no margin (the code before): no candidate — its feet are out of the cone");
    const got = filterCandidates([{ ...dragon, margin: DRAGON_REACH }], V60);
    assert.deepEqual(got.map((c) => [c.id, c.heat, c.isPlayer]), [["dragon", "warm", false]]);
    assert.ok(Math.abs(got[0].dist - Math.hypot(10, 1.62, 4)) < 1e-9, "its distance is still the feet's");
    // the margin is that entity's alone: a cow at the same place stays out, with a zero or junk margin too
    const cow = { id: "cow", typeId: "minecraft:cow", location: feet };
    assert.deepEqual(filterCandidates([cow, { ...cow, id: "c0", margin: 0 }, { ...cow, id: "c1", margin: -3 }, { ...cow, id: "c2", margin: NaN }, { ...dragon, margin: DRAGON_REACH }], V60).map((c) => c.id), ["dragon"]);
    // …and it is no licence to see behind: a dragon whose whole reach is behind the viewer is out
    assert.deepEqual(filterCandidates([{ ...dragon, location: { x: 0, y: 64, z: -30 }, margin: DRAGON_REACH }], V60), []);
    // a margin reaches only as far as it is long: 65 blocks out at the same angle the sphere no longer touches the cone
    const far = { x: 60, y: 64, z: 24 };
    assert.ok(offAxis(far) - Math.asin(DRAGON_REACH / Math.hypot(60, 1.62, 24)) > half && offAxis({ x: 30, y: 64, z: 12 }) - Math.asin(DRAGON_REACH / Math.hypot(30, 1.62, 12)) < half);
    assert.equal(filterCandidates([{ ...dragon, location: { x: 30, y: 64, z: 12 }, margin: DRAGON_REACH }], V60).length, 1, "32 blocks out it still does");
    assert.deepEqual(filterCandidates([{ ...dragon, location: far, margin: DRAGON_REACH }], V60), []);
    // the engine's pre-filter (one location read each) passes the margin on: the same answer before the costly reads
    const located = [{ ref: "cow", location: feet }, { ref: "dragon", location: feet, margin: DRAGON_REACH }, { ref: "ahead", location: { x: 0, y: 64, z: 30 } }];
    assert.deepEqual(nearestInCone(located, V60), ["dragon", "ahead"]);
    assert.deepEqual(nearestInCone(located.map((e) => ({ ref: e.ref, location: e.location })), V60), ["ahead"], "without the margin: dropped");
    // the table: the dragon's reach covers its box's far top corner and is wider than the margin the camera gives every mob
    assert.ok(DRAGON_REACH >= Math.hypot(6.5, 4, 6.5) && DRAGON_REACH > BOX_REACH);
});

test("v0.2 focusOf: the point of a box nearest the view axis by angle — on the axis where it passes through the box, else on the box's outline; never a point merely near the axis line while it lies beside the viewer", () => {
    const b = dragonBox({ x: 10, y: 64, z: 4 }); // x 3.5…16.5, y 64…68, z −2.5…10.5: the axis (x 0) misses it
    const f = focusOf(b, EYE, SOUTH);
    // the west face's far vertical edge at eye height: (3.5, 65.62, 10.5), 18.4° off the axis
    assert.ok(Math.abs(f.x - 3.5) < 1e-9 && Math.abs(f.z - 10.5) < 1e-9 && Math.abs(f.y - 65.62) < 1e-6, JSON.stringify(f));
    assert.ok(Math.abs(offAxis(f) - Math.atan(3.5 / 10.5)) < 1e-9 && inPicture(f));
    // the point nearest the axis in blocks is no answer: every point of that face is 3.5 from the line, the near ones far out of view
    assert.ok(!inPicture({ x: 3.5, y: 65.62, z: 4 }), "the same face beside the viewer: 41° off, outside the picture");
    // no point of the box is nearer the axis by angle (a dense sample of the whole box)
    let best = Infinity;
    for (let i = 0; i <= 26; i++) for (let j = 0; j <= 8; j++) for (let k = 0; k <= 26; k++) best = Math.min(best, offAxis({ x: 3.5 + i * 0.5, y: 64 + j * 0.5, z: -2.5 + k * 0.5 }));
    assert.ok(offAxis(f) <= best + 1e-9, `${offAxis(f)} vs the sample's ${best}`);
    // the same for other views and boxes: the focus is in the box and no sampled point beats it
    const rnd = lcg(7);
    for (let n = 0; n < 200; n++) {
        const bx = box((rnd() - 0.5) * 40, 60 + rnd() * 12, (rnd() - 0.5) * 40, 0.5 + rnd() * 7, 0.5 + rnd() * 3, 0.5 + rnd() * 7);
        const yaw = rnd() * 2 * Math.PI, pitch = (rnd() - 0.5) * 2;
        const dir = { x: Math.cos(pitch) * Math.sin(yaw), y: Math.sin(pitch), z: Math.cos(pitch) * Math.cos(yaw) };
        const g = focusOf(bx, EYE, dir);
        assert.ok(Math.abs(g.x - bx.center.x) <= bx.extent.x + 1e-9 && Math.abs(g.y - bx.center.y) <= bx.extent.y + 1e-9 && Math.abs(g.z - bx.center.z) <= bx.extent.z + 1e-9, `case ${n}: in the box`);
        let sample = Infinity;
        for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) for (let k = 0; k <= 12; k++) {
            sample = Math.min(sample, offAxis({ x: bx.center.x + (i / 6 - 1) * bx.extent.x, y: bx.center.y + (j / 6 - 1) * bx.extent.y, z: bx.center.z + (k / 6 - 1) * bx.extent.z }, EYE, dir));
        }
        assert.ok(offAxis(g, EYE, dir) <= sample + 1e-6, `case ${n}: ${offAxis(g, EYE, dir)} vs ${sample}`);
    }
    // the axis through the box: the middle of its way through it; the eye inside the box: of its way out
    const ahead = dragonBox({ x: 2, y: 64, z: 14 }); // z 7.5…20.5 on the axis
    const m = focusOf(ahead, EYE, SOUTH);
    assert.ok(Math.abs(m.x) < 1e-9 && Math.abs(m.y - EYE.y) < 1e-9 && Math.abs(m.z - 14) < 1e-9, JSON.stringify(m));
    const around = dragonBox({ x: 1, y: 64, z: 2 }); // the eye inside: z −4.5…8.5
    const o = focusOf(around, EYE, SOUTH);
    assert.ok(Math.abs(o.x) < 1e-9 && Math.abs(o.z - 4.25) < 1e-9, JSON.stringify(o));
});

test("v0.2 the near points of a wide box gather where the viewer looks: a dragon beside the viewer gets its points on the part of its box that is in the picture (before: around its centre, every one out of view); other boxes keep their points bit for bit", () => {
    const b = dragonBox({ x: 10, y: 64, z: 4 });
    assert.ok(isWide(b) && !isWide(GOLEM) && !isWide(COW) && !isWide(box(0, 66, 20, 2.01, 2, 2.01)), "wide: the dragon, not a ghast (4 × 4 × 4)");
    assert.ok(WIDE_EXTENT > 2.01 && WIDE_EXTENT < 6.5 && WIDE_EXTENT === BOX_REACH / 2);
    assert.ok(Math.hypot(10, 0.38, 4) < NEAR_POINTS_D, "near: its v0.1 points, not one blob");
    // without a view direction (the code before): the points around the centre — none in the picture
    for (const seed of [1, 2, 3, 4, 5]) {
        const old = targetsV2(b, EYE, lcg(seed));
        assert.equal(old.length, 4);
        assert.ok(old.every((a) => !inPicture(a.q)), `seed ${seed}: every point of the old pattern is out of the picture`);
    }
    // with it: around the focus. Over many jitters almost every point is in the picture, and each lies on the box's
    // side facing the eye (the west face, x 3.5), just outside it, on the line of sight of a point inside the box
    let all = 0, shown = 0;
    for (let seed = 1; seed <= 200; seed++) {
        const aims = targetsV2(b, EYE, lcg(seed), SOUTH);
        assert.equal(aims.length, 4, "one point per band of its height, as for every mob");
        for (const a of aims) {
            all++;
            if (inPicture(a.q)) shown++;
            assert.ok(Math.abs(a.q.x - (3.5 - SURFACE_GAP * a.u.x)) < 1e-6 && a.q.z > 0 && a.q.z < 10.5 && a.q.y > 64 && a.q.y < 68, JSON.stringify(a.q));
            assert.ok(Math.abs(a.d - Math.hypot(a.q.x, a.q.y - EYE.y, a.q.z)) < 1e-9 && a.far === false);
            assert.equal(a.ang, Math.max(MIN_ANGLE, SIZE_MAX / a.d), "the v0.1 size of a wide box (0.8) by angle");
        }
        assert.ok(aims.some((a) => inPicture(a.q)), `seed ${seed}: a point in the picture in every emission`);
    }
    assert.ok(shown / all > 0.9, `${shown} of ${all} points in the picture`);
    // no jitter (rng 0.5): the four points stand in the focus's column
    const col = targetsV2(b, EYE, () => 0.5, SOUTH);
    assert.ok(col.every((a) => Math.abs(Math.atan2(a.q.x, a.q.z) - Math.atan(3.5 / 10.5)) < 1e-6), "all on the line of sight of the focus's column");
    // one per band of the 4-block height (0.5, 1.5, 2.5, 3.5 above the feet; SURFACE_GAP toward the eye moves them by less than 0.02)
    col.forEach((a, k) => assert.ok(Math.abs(a.q.y - (64.5 + k)) < 0.02, `band ${k}: y ${a.q.y}`));
    // a wide box the viewer looks straight at: the points around the axis, on its near face
    const ahead = dragonBox({ x: 2, y: 64, z: 14 });
    for (const a of targetsV2(ahead, EYE, () => 0.5, SOUTH)) assert.ok(Math.abs(a.q.x) < 1e-9 && Math.abs(a.q.z - (7.5 - SURFACE_GAP * a.u.z)) < 1e-6, JSON.stringify(a.q));
    // every other box: the same aims with and without the direction, bit for bit; a far wide box stays one blob at its centre
    for (const bx of [COW, GOLEM, box(3, 66, 9, 2.01, 2, 2.01), box(-8, 64.9, 6, 1, 0.9, 1)]) {
        assert.deepEqual(targetsV2(bx, EYE, lcg(11), SOUTH), targetsV2(bx, EYE, lcg(11)));
        assert.deepEqual(targetsV2(bx, EYE, lcg(11), { x: 1, y: 0, z: 0 }), targetsV2(bx, EYE, lcg(11)));
    }
    const farDragon = dragonBox({ x: 20, y: 64, z: 30 });
    const blob = targetsV2(farDragon, EYE, lcg(1), SOUTH);
    assert.deepEqual([blob.length, blob[0].far, blob[0].q], [1, true, farDragon.center]);
    // pointsInBox with a focus: always inside the box (a point may lie on a side face), one per band
    for (const seed of [1, 9, 77]) {
        const pts = pointsInBox(b, lcg(seed), { x: 3.5, y: 65.62, z: 10.5 });
        assert.equal(pts.length, 4);
        for (const q of pts) assert.ok(q.x >= 3.5 && q.x <= 3.5 + 3.25 + 1e-9 && q.z <= 10.5 && q.z >= 10.5 - 3.25 - 1e-9 && q.y > 64 && q.y < 68, JSON.stringify(q));
    }
});

test("v0.2 emitV2 with the view direction: the dragon beside the viewer is drawn in the picture — four markers on its box, clear sight, within the caps; without the direction (a caller that passes none) nothing changes", () => {
    const b = dragonBox({ x: 10, y: 64, z: 4 });
    const cand = [{ id: "dragon", heat: "warm", box: b }];
    const env = (dir) => ({ eye: EYE, dir, rng: lcg(3), now: 100, ray: counted(clearRay), spans: new Map() });
    const withDir = emitV2(cand, [], false, env(SOUTH));
    assert.equal(withDir.spawns.length, 4);
    assert.ok(withDir.rays === 4 && withDir.rays <= RAY_BUDGET && withDir.spawns.length <= VIEWER_BUDGET);
    assert.ok(withDir.spawns.filter((sp) => inPicture(sp)).length >= 3, JSON.stringify(withDir.spawns));
    for (const sp of withDir.spawns) {
        assert.deepEqual(sp.rgb, markerColorV2("warm"));
        assert.ok(sp.x < 3.5 && sp.x > 3.4 && sp.size > 0.79 && sp.size <= SIZE_MAX + 1e-9, `on the box's near face with the v0.1 size: ${JSON.stringify(sp)}`);
    }
    const without = emitV2(cand, [], false, env(undefined));
    assert.equal(without.spawns.length, 4);
    assert.ok(without.spawns.every((sp) => !inPicture(sp)), "the old pattern: around the centre, out of the picture");
});

test("v0.2 the margin is generous, the box decides: with the view cone known a wide box that has no point inside it costs no ray and no marker (a dragon right behind the viewer, one too far to the side) — one with a corner inside is drawn; narrow boxes and callers without the cone are not touched", () => {
    const half = coneHalfAngle(60);
    const emit = (b, o = {}) => {
        const ray = counted(clearRay);
        const e = emitV2([{ id: "dragon", heat: "warm", box: b }], [], false, { eye: EYE, dir: SOUTH, half, rng: lcg(5), now: 100, ray, spans: new Map(), ...o });
        return { n: e.spawns.length, rays: e.rays, calls: ray.calls.length, unseen: e.stats.unseen, spawns: e.spawns };
    };
    // right behind: the feet 8 blocks north — inside the reach (so a candidate), every point of the box behind the eye
    const behind = dragonBox({ x: 0, y: 64, z: -8 });
    assert.equal(filterCandidates([{ id: "dragon", typeId: "minecraft:ender_dragon", location: { x: 0, y: 64, z: -8 }, margin: DRAGON_REACH }], V60).length, 1, "the candidate filter keeps it: the eye is inside its reach");
    assert.deepEqual(emit(behind), { n: 0, rays: 0, calls: 0, unseen: 1, spawns: [] });
    // to the side: the nearest point of the box 62° off the axis, the cone is 57°
    const side = dragonBox({ x: 12, y: 64, z: -3.5 }); // x 5.5…18.5, z −10…3: its nearest corner (5.5, ·, 3)
    assert.ok(offAxis(focusOf(side, EYE, SOUTH)) > half && offAxis(focusOf(side, EYE, SOUTH)) < half + 6 * DEG);
    assert.deepEqual([emit(side).n, emit(side).rays, emit(side).unseen], [0, 0, 1]);
    // a little further south and a corner is inside the cone: drawn
    const edge = dragonBox({ x: 12, y: 64, z: -2 }); // nearest corner (5.5, ·, 4.5): 51°
    assert.ok(offAxis(focusOf(edge, EYE, SOUTH)) < half);
    assert.deepEqual([emit(edge).n, emit(edge).unseen], [4, 0]);
    // the scene of the fix, and the eye inside the box: drawn
    assert.equal(emit(dragonBox({ x: 10, y: 64, z: 4 })).n, 4);
    assert.equal(emit(dragonBox({ x: 1, y: 64, z: 2 })).n, 4);
    // a far wide box (one blob) is left out by the same rule; in view it is one blob as before
    assert.deepEqual([emit(dragonBox({ x: 30, y: 64, z: -30 })).n, emit(dragonBox({ x: 30, y: 64, z: -30 })).unseen], [0, 1]);
    assert.equal(emit(dragonBox({ x: 5, y: 64, z: 30 })).n, 1);
    // without the cone, or without the direction: every candidate is drawn as before (the engine passes both)
    assert.equal(emit(behind, { half: undefined }).n, 4);
    assert.equal(emit(behind, { dir: undefined }).n, 4);
    // a narrow box is never left out here: the candidate filter's own cone test is its whole test
    const cowBehind = box(0, 64.65, -5, 0.45, 0.65, 0.45);
    const e = emitV2([{ id: "cow", heat: "warm", box: cowBehind }], [], false, { eye: EYE, dir: SOUTH, half, rng: lcg(5), now: 100, ray: counted(clearRay), spans: new Map() });
    assert.deepEqual([e.spawns.length, e.stats.unseen], [2, 0]);
});

// ── v0.2 menu round, review: a FAR wide box partly in the picture ─────────────────
test("v0.2 a far wide box whose centre is off the picture is marked at its focus: a dragon 16–40 blocks out beside the view axis, a part of its body in the picture, got one blob at its centre — off the picture, so nothing showed (at 1× and at 2×); a far box whose centre is in the picture stays one big blob; every other box is untouched", () => {
    const drawn = (b, vfov, o = {}) => emitV2([{ id: "dragon", heat: "warm", box: b }], [], false,
        { eye: EYE, dir: SOUTH, half: coneHalfAngle(vfov), pic: pictureHalfAngle(vfov), rng: lcg(5), now: 100, ray: counted(clearRay), spans: new Map(), ...o });
    assert.ok(Math.abs(pictureHalfAngle(60) * CONE_FACTOR - coneHalfAngle(60)) < 1e-12, "the picture's cone: the candidates' cone without CONE_FACTOR");
    // [the dragon's feet, the vfov]: its centre 16+ blocks out and off the picture, its nearest point in it
    const SCENES = [[{ x: 16, y: 64, z: 10 }, 60], [{ x: 17, y: 64, z: 9 }, 60], [{ x: 20, y: 64, z: 14 }, 60], [{ x: 18, y: 64, z: 26 }, 32.2], [{ x: 20, y: 64, z: 30 }, 32.2]];
    for (const [feet, vfov] of SCENES) {
        const b = dragonBox(feet);
        const what = `feet ${JSON.stringify(feet)} at ${vfov}°`;
        assert.ok(Math.hypot(b.center.x, b.center.y - EYE.y, b.center.z) >= NEAR_POINTS_D, `${what}: far (one aim)`);
        assert.ok(!inPicture(b.center, vfov) && !inCone(EYE, SOUTH, b.center, pictureHalfAngle(vfov)) && inPicture(focusOf(b, EYE, SOUTH), vfov), `${what}: the scene`);
        // (feet 20 / 14: the centre 55° off the axis — inside the candidates' wider cone, outside the picture's own)
        if (feet.z === 14) assert.ok(inCone(EYE, SOUTH, b.center, coneHalfAngle(vfov)), `${what}: the candidates' cone is not the picture's`);
        // before (no picture cone): the blob at the centre, its whole disc off the picture's side
        const old = drawn(b, vfov, { pic: undefined });
        assert.equal(old.spawns.length, 1);
        const sp0 = old.spawns[0], m0 = Math.hypot(sp0.x - EYE.x, sp0.y - EYE.y, sp0.z - EYE.z);
        const hx = Math.atan((4 / 3) * Math.tan((vfov * DEG) / 2));
        assert.ok(Math.atan2(sp0.x, sp0.z) - Math.atan(sp0.size / m0) > hx, `${what}: the old blob reaches no part of the picture`);
        // now: one marker at the focus, in the picture, a near point's size, one ray
        const em = drawn(b, vfov);
        assert.deepEqual([em.spawns.length, em.rays, em.stats.clear, em.stats.unseen], [1, 1, 1, 0], what);
        const sp = em.spawns[0];
        assert.ok(inPicture(sp, vfov), `${what}: ${JSON.stringify(sp)}`);
        const [t] = targetsV2(b, EYE, lcg(1), SOUTH, pictureHalfAngle(vfov));
        assert.equal(t.far, false, "no far blob: no top fallback at the centre's column");
        assert.ok(Math.abs(t.ang - Math.max(MIN_ANGLE, SIZE_MAX / t.d)) < 1e-12, `${what}: the v0.1 size of a wide box by angle`);
        const f = focusOf(b, EYE, SOUTH);
        assert.ok(Math.abs(Math.hypot(t.q.x - f.x, t.q.y - f.y, t.q.z - f.z) - SURFACE_GAP) < 1e-9 && !inside(t.q, b), `${what}: at the focus, SURFACE_GAP toward the eye (never on or in the body)`);
        assert.ok(Math.abs(t.dc - Math.hypot(b.center.x, b.center.y - EYE.y, b.center.z)) < 1e-9, "dc: the centre's distance (the x-ray range)");
    }
    // a far wide box whose centre is in the picture: one blob at the centre with the whole box's size, as before
    for (const feet of [{ x: 5, y: 64, z: 30 }, { x: 20, y: 64, z: 30 }]) {
        const b = dragonBox(feet);
        const [t] = targetsV2(b, EYE, lcg(1), SOUTH, pictureHalfAngle(60));
        assert.deepEqual([t.far, t.q], [true, b.center]);
        assert.deepEqual(targetsV2(b, EYE, lcg(1), SOUTH, pictureHalfAngle(60)), targetsV2(b, EYE, lcg(1), SOUTH));
    }
    // near wide boxes keep their four points around the focus; narrow boxes (far or near) are the same with or without it
    const near = dragonBox({ x: 10, y: 64, z: 4 });
    assert.deepEqual(targetsV2(near, EYE, lcg(3), SOUTH, pictureHalfAngle(60)), targetsV2(near, EYE, lcg(3), SOUTH));
    for (const bx of [COW, GOLEM, box(30, 64.65, 20, 0.45, 0.65, 0.45), box(-25, 66, 20, 2, 2, 2)]) {
        assert.deepEqual(targetsV2(bx, EYE, lcg(11), SOUTH, pictureHalfAngle(60)), targetsV2(bx, EYE, lcg(11)));
    }
    // occluded by a thin wall within the x-ray range: drawn dimmed in front of it (an x-ray like every aim), never the
    // top fallback; beyond XRAY_RANGE hidden
    const b = dragonBox({ x: 16, y: 64, z: 10 });
    const f = focusOf(b, EYE, SOUTH);
    const u = { x: f.x / Math.hypot(f.x, f.y - EYE.y, f.z), z: f.z / Math.hypot(f.x, f.y - EYE.y, f.z) };
    const wall = [];
    for (let y = 64; y <= 67; y++) wall.push({ x: Math.floor(u.x * 8), y, z: Math.floor(u.z * 8) });
    const occ = drawn(b, 60, { ray: voxelRay(wall) });
    assert.deepEqual([occ.spawns.length, occ.stats.occluded, occ.stats.top], [1, 1, 0], JSON.stringify(occ.stats));
    assert.deepEqual(occ.spawns[0].rgb, dimmed(markerColorV2("warm")));
    const far = dragonBox({ x: 20, y: 64, z: 30 });
    assert.ok(Math.hypot(far.center.x, far.center.y - EYE.y, far.center.z) > XRAY_RANGE);
    const fu = focusOf(far, EYE, SOUTH), fl = Math.hypot(fu.x, fu.y - EYE.y, fu.z);
    const wall2 = [];
    for (let y = 64; y <= 67; y++) wall2.push({ x: Math.floor((fu.x / fl) * 8), y, z: Math.floor((fu.z / fl) * 8) });
    assert.equal(drawn(far, 32.2, { ray: voxelRay(wall2) }).spawns.length, 0);
});
