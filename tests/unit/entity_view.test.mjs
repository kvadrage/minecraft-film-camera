// Unit tests for core/entity_view.js — which entities are in view (the shared helper of the thermal view's and the
// camera's entity queries).
import test from "node:test";
import assert from "node:assert/strict";

import { QUERY_MAX, viewHalfAngle, inCone, sphereInCone, nearestInCone } from "../../src/behavior_pack/scripts/core/entity_view.js";
import * as thermal from "../../src/behavior_pack/scripts/core/thermal.js";
import { basisFromRotation, rayCamera, screenDir, forwardFromRotation } from "../../src/behavior_pack/scripts/core/raymath.js";

const DEG = Math.PI / 180;
const EYE = { x: 0, y: 0, z: 0 };
const AHEAD = { x: 0, y: 0, z: 1 };
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
/** A point `d` blocks from the eye, `deg` off the +z direction toward +x. */
const at = (deg, d) => ({ x: Math.sin(deg * DEG) * d, y: 0, z: Math.cos(deg * DEG) * d });

test("viewHalfAngle: the cone through the picture's corners (the half-diagonal of a vfov × aspect·vfov view)", () => {
    assert.ok(close(viewHalfAngle(60, 4 / 3), Math.atan(Math.hypot(Math.tan(30 * DEG), (4 / 3) * Math.tan(30 * DEG)))));
    assert.ok(close(viewHalfAngle(60, 4 / 3) / DEG, 43.898, 1e-3), `1× (60°): ${viewHalfAngle(60, 4 / 3) / DEG}`);
    assert.ok(close(viewHalfAngle(32.2, 4 / 3) / DEG, 25.69, 1e-2), `2× (32.2°): ${viewHalfAngle(32.2, 4 / 3) / DEG}`);
    assert.ok(viewHalfAngle(60, 1) < viewHalfAngle(60, 4 / 3), "a wider picture: a wider cone");
    // every pixel ray of the capture's camera lies inside it, the corner rays exactly on it
    for (const [yaw, pitch, vfov] of [[0, 0, 60], [37, -20, 42.1], [-140, 55, 32.2]]) {
        const cam = rayCamera(basisFromRotation(yaw, pitch), 160, 120, vfov);
        const f = forwardFromRotation(yaw, pitch), half = viewHalfAngle(vfov, 160 / 120);
        for (const [nx, ny] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0], [1, 0], [0, -1], [0.3, 0.9]]) {
            const d = screenDir(cam, nx, ny);
            const angle = Math.acos(Math.min(1, d.x * f.x + d.y * f.y + d.z * f.z));
            assert.ok(angle <= half + 1e-9, `a ray at (${nx}, ${ny}) is inside the cone`);
            if (Math.abs(nx) === 1 && Math.abs(ny) === 1) assert.ok(close(angle, half, 1e-9), "a corner ray lies on the cone");
            assert.equal(inCone(EYE, f, d, half + 1e-9), true);
        }
    }
});

test("inCone: within the half-angle of the view direction; the eye itself and a half-angle ≥ π are inside", () => {
    const half = 30 * DEG;
    assert.equal(inCone(EYE, AHEAD, at(29.9, 10), half), true);
    assert.equal(inCone(EYE, AHEAD, at(30.1, 10), half), false);
    assert.equal(inCone(EYE, AHEAD, at(180, 10), half), false, "behind");
    assert.equal(inCone(EYE, AHEAD, EYE, half), true, "a point at the eye");
    assert.equal(inCone(EYE, AHEAD, at(180, 10), Math.PI), true);
    assert.equal(inCone({ x: 5, y: 2, z: -3 }, AHEAD, { x: 5, y: 2, z: 40 }, half), true, "relative to the eye");
});

test("sphereInCone: a box's bounding sphere reaches into the cone — widened by asin(r / distance), always around the eye", () => {
    const half = 30 * DEG;
    // 10 blocks out a sphere of radius 1 widens the cone by asin(0.1) = 5.74°
    assert.equal(sphereInCone(EYE, AHEAD, at(35.7, 10), 1, half), true);
    assert.equal(sphereInCone(EYE, AHEAD, at(35.8, 10), 1, half), false);
    assert.equal(sphereInCone(EYE, AHEAD, at(30.1, 10), 0, half), false, "radius 0 is inCone");
    assert.equal(sphereInCone(EYE, AHEAD, at(29.9, 10), 0, half), true);
    // the same sphere far away: nearly no widening
    assert.equal(sphereInCone(EYE, AHEAD, at(31, 90), 1, half), false);
    assert.equal(sphereInCone(EYE, AHEAD, at(30.5, 90), 1, half), true);
    // the eye inside the sphere: in view wherever its centre is
    assert.equal(sphereInCone(EYE, AHEAD, at(180, 0.9), 1, half), true);
    assert.equal(sphereInCone(EYE, AHEAD, at(180, 1.1), 1, half), false, "just behind the back, out of the sphere: asin(1/1.1) = 65.4° is not enough");
    assert.equal(sphereInCone(EYE, AHEAD, at(180, 5), 1, 175 * DEG), true, "half + margin ≥ π: everything");
    // what core/capture_plan.js keeps an entity box by (inViewCone): the same rule on random boxes
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    for (let k = 0; k < 2000; k++) {
        const c = { x: rnd() * 60 - 30, y: rnd() * 20 - 10, z: rnd() * 60 - 30 }, r = rnd() * 3, h = (10 + rnd() * 50) * DEG;
        const dist = Math.hypot(c.x, c.y, c.z);
        const expected = dist <= r || Math.acos(Math.max(-1, Math.min(1, c.z / dist))) <= h + Math.asin(Math.min(1, r / dist)) + 1e-9;
        assert.equal(sphereInCone(EYE, AHEAD, c, r, h), expected, JSON.stringify({ c, r, h }));
    }
});

test("nearestInCone: the nearest entities IN VIEW from one location each, whatever stands beside or behind; the margin keeps a mob whose feet are just outside the frame", () => {
    const loc = (id, deg, d) => ({ ref: id, location: at(deg, d) });
    const crowd = Array.from({ length: 140 }, (_, i) => loc(`c${i}`, 80 + (i % 20) * 10, 2 + (i % 9))); // 80°…270° off, 2–10 blocks
    const ahead = [loc("far", 3, 40), loc("near", -10, 12), loc("edge", 44.5, 20)];
    const cone = { eye: EYE, dir: AHEAD, half: viewHalfAngle(60, 4 / 3) }; // 43.9°
    assert.deepEqual(nearestInCone([...crowd, ...ahead], cone), ["near", "far"], "only the mobs in view, nearest first (the feet 44.5° off are outside)");
    assert.deepEqual(nearestInCone([...ahead, ...crowd], { ...cone, margin: 1 }), ["near", "edge", "far"], "margin 1 block: 20 blocks out the cone is 2.9° wider");
    assert.deepEqual(nearestInCone([...crowd, ...ahead], cone, 1), ["near"], "at most max");
    assert.deepEqual(nearestInCone([...crowd, ...ahead], cone, 0), []);
    assert.deepEqual(nearestInCone([], cone), []);
    // a margin lets the neighbours around the eye through (their boxes may reach into the picture): the caller's box
    // test decides about those
    const around = nearestInCone([...crowd, ...ahead], { ...cone, margin: 3 });
    assert.ok(around.includes("far") && around.includes("near") && around.includes("edge"));
    assert.ok(around.some((id) => String(id).startsWith("c")), "neighbours within 3 blocks pass the location test");
    assert.ok(around.filter((id) => String(id).startsWith("c")).length < crowd.length / 2, "…but not the crowd");
    // every direction with half ≥ π: the plain nearest
    assert.deepEqual(nearestInCone([loc("b", 180, 5), loc("a", 90, 2), loc("c", 0, 9)], { eye: EYE, dir: AHEAD, half: Math.PI }), ["a", "b", "c"]);
    // an eye that is not the origin
    const eye = { x: 100, y: 64, z: -20 };
    const moved = [...crowd, ...ahead].map((e) => ({ ref: e.ref, location: { x: e.location.x + eye.x, y: e.location.y + eye.y, z: e.location.z + eye.z } }));
    assert.deepEqual(nearestInCone(moved, { ...cone, eye }), ["near", "far"]);
});

test("nearestInCone keeps exactly what inCone (margin 0) and sphereInCone (a margin) keep — its cosine comparison is the same rule, for narrow and wide cones", () => {
    let seed = 3;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    for (const halfDeg of [5, 25.7, 43.9, 57.1, 89, 90, 120, 179, 180]) {
        for (const margin of [0, 0.5, 5, 30]) {
            const eye = { x: rnd() * 10, y: rnd() * 10, z: rnd() * 10 };
            const yaw = rnd() * 360 - 180, pitch = rnd() * 160 - 80;
            const dir = forwardFromRotation(yaw, pitch), half = halfDeg * DEG;
            const located = Array.from({ length: 400 }, (_, i) => ({ ref: i, location: { x: eye.x + (rnd() - 0.5) * 80, y: eye.y + (rnd() - 0.5) * 30, z: eye.z + (rnd() - 0.5) * 80 } }));
            located.push({ ref: 400, location: { ...eye } }, { ref: 401, location: { x: eye.x + dir.x * 7, y: eye.y + dir.y * 7, z: eye.z + dir.z * 7 } }, { ref: 402, location: { x: eye.x - dir.x * 7, y: eye.y - dir.y * 7, z: eye.z - dir.z * 7 } });
            const want = located.filter((e) => (margin > 0 ? sphereInCone(eye, dir, e.location, margin, half) : inCone(eye, dir, e.location, half))).map((e) => e.ref);
            const got = nearestInCone(located, { eye, dir, half, margin });
            assert.deepEqual([...got].sort((a, b) => a - b), want, `half ${halfDeg}°, margin ${margin}`);
            assert.ok(got.includes(400) && got.includes(401), "the eye itself and a point straight ahead are inside");
            assert.equal(got.includes(402), halfDeg >= 180 || margin > 7 || (margin > 0 && half + Math.asin(margin / 7) >= Math.PI), "straight behind: only inside a full cone or the margin's sphere");
            const dist = (i) => Math.hypot(located[i].location.x - eye.x, located[i].location.y - eye.y, located[i].location.z - eye.z);
            for (let k = 1; k < got.length; k++) assert.ok(dist(got[k - 1]) <= dist(got[k]) + 1e-9, "nearest first");
        }
    }
});

test("nearestInCone leaves out an entry whose location is no finite point (NaN, ±Infinity) — in a narrow cone, a wide one and a full one, with and without a margin — and the rest stays nearest first; core/thermal.js' nearestInCone too (its own loop dropped such an entry before the loop moved here)", () => {
    const b = { ref: "b", location: at(0, 9) }, a = { ref: "a", location: at(5, 3) };
    const bad = [
        { ref: "nan", location: { x: NaN, y: 0, z: 5 } }, { ref: "nan3", location: { x: NaN, y: NaN, z: NaN } },
        { ref: "inf", location: { x: Infinity, y: 0, z: 1 } }, { ref: "-inf", location: { x: 0, y: 0, z: -Infinity } },
    ];
    for (const half of [30 * DEG, 120 * DEG, Math.PI]) {
        for (const margin of [0, 5]) {
            assert.deepEqual(nearestInCone([bad[0], b, bad[1], bad[2], a, bad[3]], { eye: EYE, dir: AHEAD, half, margin }), ["a", "b"], `half ${half / DEG}°, margin ${margin}`);
            assert.deepEqual(nearestInCone(bad, { eye: EYE, dir: AHEAD, half, margin }), []);
        }
    }
    assert.deepEqual(thermal.nearestInCone([...bad, b, a], { eye: EYE, dir: AHEAD, vfov: 60 }), ["a", "b"]);
});

test("core/thermal.js shares it: QUERY_MAX and inCone are the same exports, its cone is CONE_FACTOR × the view's half-diagonal, its nearestInCone keeps PREFILTER_MAX", () => {
    assert.equal(QUERY_MAX, 256);
    assert.equal(thermal.QUERY_MAX, QUERY_MAX);
    assert.equal(thermal.inCone, inCone);
    assert.ok(close(thermal.coneHalfAngle(60), thermal.CONE_FACTOR * viewHalfAngle(60, thermal.VIEW_ASPECT)));
    const row = Array.from({ length: 80 }, (_, i) => ({ ref: i, location: { x: 0, y: 0, z: 1 + i } }));
    const viewer = { eye: EYE, dir: AHEAD, vfov: 60 };
    assert.deepEqual(thermal.nearestInCone([...row].reverse(), viewer), Array.from({ length: thermal.PREFILTER_MAX }, (_, i) => i));
    assert.deepEqual(thermal.nearestInCone(row, viewer, 3), nearestInCone(row, { eye: EYE, dir: AHEAD, half: thermal.coneHalfAngle(60) }, 3));
    // the thermal cone is the wider one: a mob 50° off is a thermal candidate, outside a picture's corners
    const off = [{ ref: "x", location: at(50, 10) }];
    assert.deepEqual(thermal.nearestInCone(off, viewer), ["x"]);
    assert.deepEqual(nearestInCone(off, { eye: EYE, dir: AHEAD, half: viewHalfAngle(60, 4 / 3) }), []);
    // a viewer's own aspect is its cone's: 55° off is inside 1.3 × 43.9° (4:3, the default) and outside 1.3 × 39.2° (1:1)
    const side = [{ ref: "y", location: at(55, 10) }];
    assert.deepEqual(thermal.nearestInCone(side, viewer), ["y"]);
    assert.deepEqual(thermal.nearestInCone(side, { ...viewer, aspect: 4 / 3 }), ["y"]);
    assert.deepEqual(thermal.nearestInCone(side, { ...viewer, aspect: 1 }), []);
});
