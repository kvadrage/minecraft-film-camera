// src/behavior_pack/scripts/core/thermal.js — run: node --test tests/unit/thermal.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    PARTICLE_ID, CANDIDATE_REFRESH_TICKS, CANDIDATE_RADIUS, CANDIDATE_MAX, CONE_FACTOR, EMIT_INTERVALS, VIEWER_BUDGET,
    TICK_BUDGET, HOT_GRID_W, HOT_GRID_H, HOT_GRID_TICKS, HOT_GRID_PERIOD, HOT_MAX, HOT_PULL, SIZE_K, SIZE_MIN, SIZE_MAX,
    SURFACE_GAP, coneHalfAngle, inCone, candidatesDue, heatOf, markerColor, filterCandidates, markerSize, pointCount,
    pointsInBox, towardEye, entitySpawns, intervalFor, nextLevel, dueViewers, hotDue, viewerSpawns, viewerDemand,
    hotGridRows, hotGridDone, hotGridRays, isHotBlock, collectHot,
} from "../../src/behavior_pack/scripts/core/thermal.js";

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

test("constants (§5, §11)", () => {
    assert.equal(PARTICLE_ID, "filmcam:heat");
    assert.equal(CANDIDATE_REFRESH_TICKS, 10);
    assert.equal(CANDIDATE_RADIUS, 40);
    assert.equal(CANDIDATE_MAX, 16);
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

test("filterCandidates: not self, not inanimate, not armor_stand, not invisible players, lifeless types out, inside the cone; nearest first", () => {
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
    assert.ok(c.every((x, i) => i === 0 || c[i - 1].dist <= x.dist));
    const herd = Array.from({ length: 25 }, (_, i) => e(`c${i}`, "minecraft:cow", 2 + i));
    const near = filterCandidates(herd, VIEWER);
    assert.equal(near.length, CANDIDATE_MAX);
    assert.equal(near[0].id, "c0");
    assert.equal(filterCandidates([e("side", "minecraft:cow", 0.5, { location: { x: 10, y: 65, z: 0.5 } })], { ...VIEWER, vfov: 30 }).length, 0, "zoomed in: the side is out of the cone");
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

test("entitySpawns without an eye: colour and size per entity, points inside the box (stage-0 placement); lifeless → nothing", () => {
    const s = entitySpawns("warm", COW, lcg(1));
    assert.equal(s.length, 2);
    for (const p of s) {
        assert.deepEqual(p.rgb, [1, 0.45, 0.05]);
        assert.ok(Math.abs(p.size - 0.54) < 1e-12);
        assert.ok(inside(p, COW));
    }
    assert.deepEqual(entitySpawns("none", COW, lcg(1)), []);
    assert.deepEqual(entitySpawns("none", COW, lcg(1), EYE), []);
});

test("entitySpawns with the eye: every point on the side of the box facing the viewer, SURFACE_GAP outside, visible from the eye (retail P2: inside points were hidden by the mob's body)", () => {
    assert.equal(SURFACE_GAP, 0.05);
    // the cow 5 blocks south of a viewer looking south: the points sit just in front of its north face (z = 4.55)
    const s = entitySpawns("warm", COW, lcg(1), EYE);
    assert.equal(s.length, 2);
    for (const p of s) {
        assert.ok(!inside(p, COW), `outside the box: ${JSON.stringify(p)}`);
        assert.ok(p.z < COW.center.z - COW.extent.z && p.z > COW.center.z - COW.extent.z - SURFACE_GAP - 1e-9, `in front of the north face: z ${p.z}`);
        assert.ok(boxDist(p, COW) > 0 && boxDist(p, COW) <= SURFACE_GAP + 1e-9, `${boxDist(p, COW)}`);
        assert.ok(!segmentHitsBox(EYE, p, COW), "nothing of its own box between the point and the eye");
        assert.deepEqual(p.rgb, [1, 0.45, 0.05]);
    }
    const ys = s.map((p) => p.y);
    assert.ok(ys[1] > ys[0], "still spread over the height");
    // seen from above (the viewer on a hill): the points go to the top face
    const high = { x: 0, y: 75, z: 5 };
    for (const p of entitySpawns("warm", COW, lcg(2), high)) assert.ok(p.y > COW.center.y + COW.extent.y, "above the top face");
    // random boxes and eyes: always outside, within the gap and visible from the eye
    const rng = lcg(99);
    for (let i = 0; i < 400; i++) {
        const b = box(rng() * 40 - 20, rng() * 40, rng() * 40 - 20, 0.1 + rng(), 0.1 + rng() * 1.5, 0.1 + rng());
        const eye = { x: b.center.x + (rng() * 30 - 15), y: b.center.y + (rng() * 10 - 5), z: b.center.z + (rng() * 30 - 15) };
        if (inside(eye, { center: b.center, extent: { x: b.extent.x + 0.2, y: b.extent.y + 0.2, z: b.extent.z + 0.2 } })) continue;
        for (const p of entitySpawns("cold", b, rng, eye)) {
            assert.ok(!inside(p, b), "outside");
            assert.ok(boxDist(p, b) <= SURFACE_GAP + 1e-9, "within the gap");
            assert.ok(!segmentHitsBox(eye, p, b), "visible from the eye");
        }
    }
});

test("towardEye: an eye inside the box (or at the point) leaves the point alone; an eye within the gap never gets the point behind it", () => {
    const p = { x: 0, y: 64.8, z: 5.1 };
    assert.deepEqual(towardEye(p, COW, { x: 0.1, y: 64.7, z: 5 }), p, "the eye inside the box");
    assert.deepEqual(towardEye(p, COW, p), p, "the eye at the point");
    const nearEye = { x: 0, y: 64.8, z: 4.53 }; // 0.02 in front of the north face
    const q = towardEye(p, COW, nearEye);
    assert.ok(q.z < COW.center.z - COW.extent.z && q.z > nearEye.z, `between the face and the eye: ${q.z}`);
});

test("viewerSpawns: ≤ 48 per viewer per emission, nearest entities first, never a split entity, hot blocks after", () => {
    const golems = Array.from({ length: 16 }, () => ({ heat: "cold", box: GOLEM }));
    assert.equal(viewerSpawns(golems, [], false, lcg(1)).length, VIEWER_BUDGET, "16 × 4 points capped at 48 (12 golems)");
    assert.equal(viewerSpawns(golems, [], false, lcg(1), 47).length, 44, "the tick budget left: 11 whole golems");
    assert.equal(viewerSpawns(golems, [], false, lcg(1), 0).length, 0);
    const mixed = [{ heat: "cold", box: GOLEM }, { heat: "warm", box: COW }];
    const hot = [{ key: "1,64,5", p: { x: 1, y: 64.5, z: 4.9 }, dist: 5 }, { key: "2,64,6", p: { x: 2, y: 64.5, z: 5.9 }, dist: 6 }];
    const all = viewerSpawns(mixed, hot, true, lcg(1));
    assert.equal(all.length, 4 + 2 + 2);
    for (const [i, b] of [[0, GOLEM], [3, GOLEM], [4, COW], [5, COW]]) assert.ok(inside(all[i], b), "no eye: inside");
    const seen = viewerSpawns(mixed, hot, true, lcg(1), undefined, EYE);
    assert.equal(seen.length, 8);
    for (const [i, b] of [[0, GOLEM], [3, GOLEM], [4, COW], [5, COW]]) assert.ok(!inside(seen[i], b) && boxDist(seen[i], b) <= SURFACE_GAP + 1e-9, "with the eye: on the surface");
    assert.deepEqual(seen.slice(6).map((x) => [x.x, x.y, x.z]), [[1, 64.5, 4.9], [2, 64.5, 5.9]], "hot blocks keep their pulled points");
    assert.deepEqual(all.slice(6).map((s) => [s.x, s.y, s.z]), [[1, 64.5, 4.9], [2, 64.5, 5.9]]);
    assert.deepEqual(all[6].rgb, markerColor("hot"));
    assert.equal(viewerSpawns(mixed, hot, false, lcg(1)).length, 6, "hot blocks only on their emissions");
    assert.equal(viewerSpawns(mixed, hot, true, lcg(1), 7).length, 7, "hot blocks fill up to the cap");
    assert.equal(viewerDemand(golems, 10), VIEWER_BUDGET);
    assert.equal(viewerDemand(mixed, 2), 8);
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
    const golems = Array.from({ length: 16 }, () => ({ heat: "cold", box: GOLEM }));
    const viewers = 30;
    const demand = viewers * viewerDemand(golems, 0);
    const level = nextLevel(0, demand);
    assert.equal(level, 2);
    const served = new Array(viewers).fill(0);
    const rng = lcg(3);
    let capped = 0;
    for (let t = 0; t < 90; t++) {
        let left = TICK_BUDGET;
        const due = dueViewers(viewers, t, level);
        for (const k of due) {
            const s = viewerSpawns(golems, [], false, rng, left);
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

test("collectHot: hot blocks only, one per block (nearest hit), nearest 24, pulled 0.1 toward the eye", () => {
    assert.equal(isHotBlock("minecraft:lava"), true);
    assert.equal(isHotBlock("minecraft:magma"), true);
    assert.equal(isHotBlock("minecraft:lit_furnace"), true);
    assert.equal(isHotBlock("minecraft:furnace"), false);
    assert.equal(isHotBlock("minecraft:stone"), false);
    assert.equal(isHotBlock("othermod:reactor"), false);
    const hit = (x, z, typeId, dist) => ({ block: { x, y: 64, z }, typeId, point: { x: x + 0.5, y: 64.5, z }, dir: SOUTH, dist });
    const hot = collectHot([
        hit(0, 5, "minecraft:stone", 5),
        hit(1, 6, "minecraft:lava", 6.2),
        hit(1, 6, "minecraft:lava", 6.0),
        hit(2, 7, "minecraft:torch", 7),
    ]);
    assert.deepEqual(hot.map((h) => h.key), ["1,64,6", "2,64,7"]);
    assert.equal(hot[0].dist, 6.0);
    assert.ok(Math.abs(hot[0].p.z - (6 - HOT_PULL)) < 1e-12, "pulled toward the eye");
    const many = Array.from({ length: 40 }, (_, i) => hit(i, 40 - i, "minecraft:magma", 40 - i));
    const kept = collectHot(many);
    assert.equal(kept.length, HOT_MAX);
    assert.equal(kept[0].dist, 1);
    assert.equal(kept.at(-1).dist, 24);
});
