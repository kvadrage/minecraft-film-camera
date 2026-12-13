// src/behavior_pack/scripts/core/zoom.js — run: node --test tests/unit/zoom.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    BASE_FOV, FOV_MIN, FOV_MAX, ZOOMS_FOV, ZOOMS_TELE, FLOOR_ZOOM, TELE_REACH_MAX, TELE_N_MAX, TELE_WALL, TELE_SMOOTH,
    fovForZoom, zoomForFov, isTele, zoomLadder, normalizeZoom, zoomStep, zoomFov, teleK, teleDraw, teleStep,
    zoomPitch, zoomCode, zoomFromCode,
} from "../../src/behavior_pack/scripts/core/zoom.js";

/** @param {number} a @param {number} b @param {number} [e] @param {string} [msg] */
const near = (a, b, e = 1e-9, msg = "") => assert.ok(Math.abs(a - b) <= e, `${msg} ${a} ≉ ${b}`);

test("constants (§4, F2, F26)", () => {
    assert.equal(BASE_FOV, 60, "the retail default FOV slider (P2 R1, 2026-12-13): 1x leaves a default view as it is");
    assert.equal(FOV_MIN, 30);
    assert.equal(FOV_MAX, 110);
    assert.deepEqual([...ZOOMS_FOV], [1, 1.5, 2]);
    assert.deepEqual([...ZOOMS_TELE], [4, 8]);
    assert.equal(TELE_REACH_MAX, 64);
    assert.equal(TELE_N_MAX, 48);
    assert.equal(TELE_WALL, 1.5);
    assert.equal(TELE_SMOOTH, 0.25);
    assert.ok(Object.isFrozen(ZOOMS_FOV) && Object.isFrozen(ZOOMS_TELE));
});

test("f(z) = 2·atan(tan(BASE/2)/z): BASE 60 → 1x 60.00°, 1.5x 42.10°, 2x 32.20°; the spec's table at 70: 70.00°, 50.05°, 38.59°", () => {
    near(fovForZoom(1), 60, 1e-12);
    assert.equal(fovForZoom(1.5).toFixed(2), "42.10");
    assert.equal(fovForZoom(2).toFixed(2), "32.20");
    near(fovForZoom(1, 70), 70, 1e-12);
    assert.equal(fovForZoom(1.5, 70).toFixed(2), "50.05");
    assert.equal(fovForZoom(2, 70).toFixed(2), "38.59");
    // decreasing in z, and the inverse round-trips
    let prev = Infinity;
    for (let z = 1; z <= 8; z += 0.25) {
        const f = fovForZoom(z);
        assert.ok(f < prev); prev = f;
        near(zoomForFov(f), z, 1e-9);
    }
    // another base
    near(fovForZoom(1, 70), 70, 1e-12);
    near(zoomForFov(70, 70), 1, 1e-12);
});

test("the FOV floor 30° is 2.155x at BASE 60 (2.613x at 70): 2x by FOV alone stays above it", () => {
    assert.equal(FLOOR_ZOOM.toFixed(3), "2.155");
    near(fovForZoom(FLOOR_ZOOM), 30, 1e-9);
    assert.equal(zoomForFov(FOV_MIN, 70).toFixed(3), "2.613");
    assert.ok(FLOOR_ZOOM > ZOOMS_FOV[ZOOMS_FOV.length - 1], "the top FOV step (2x) is above the floor: setFov never clamps it");
});

test("zoomFov: absolute FOV values, 1x included (never a FOV clear), clamped to [30, 110]; telephoto at 30", () => {
    assert.equal(zoomFov(1), BASE_FOV, "1x is exactly the base (no floating-point 59.99999999999999 sent to setFov)");
    assert.equal(zoomFov(1.5).toFixed(2), "42.10");
    assert.equal(zoomFov(2).toFixed(2), "32.20");
    for (const z of ZOOMS_FOV) assert.equal(zoomFov(z), fovForZoom(z), `${z}x is not clamped (F2: ≥ 30)`);
    assert.equal(zoomFov(4), 30);
    assert.equal(zoomFov(8), 30);
    // R4 fallback: setFov does not apply under the preset → the telephoto captures at BASE
    assert.equal(zoomFov(4, 70, 70), 70);
    // always a number setFov accepts
    for (const z of [0.5, 1, 1.25, 1.5, 2, 2.5, 3, 4, 8, 100]) {
        const f = zoomFov(z);
        assert.ok(f >= FOV_MIN && f <= FOV_MAX, `zoomFov(${z}) = ${f}`);
    }
    assert.ok(fovForZoom(2, 50) < 30, "with a narrower base, 2x by FOV alone would go below the floor");
    assert.equal(zoomFov(2, 50), 30, "… and is clamped to 30 (setFov would throw)");
    assert.equal(zoomFov(0.5, 100), 110, "wider than 110 is clamped");
});

test("k(z) = 1 − 2.155/z at BASE 60: k4 = 0.461, k8 = 0.731 (1 − 2.613/z at 70: 0.347, 0.673); the R4 fallback k = 1 − 1/z", () => {
    assert.equal(teleK(4).toFixed(3), "0.461");
    assert.equal(teleK(8).toFixed(3), "0.731");
    assert.equal(teleK(4, FOV_MIN, 70).toFixed(3), "0.347");
    assert.equal(teleK(8, FOV_MIN, 70).toFixed(3), "0.673");
    near(teleK(4, BASE_FOV), 0.75, 1e-12);
    near(teleK(8, BASE_FOV), 0.875, 1e-12);
    assert.ok(teleK(2) < 0, "below the floor zoom k is negative (N is then clamped to 0)");
    // physics check: a target at distance D seen at FOV 30 from D − k·D looks z times larger than at BASE
    for (const z of [4, 8]) {
        const D = 40, N = teleK(z) * D;
        near(FLOOR_ZOOM * D / (D - N), z, 1e-9);
    }
});

test("ladder: 1x/1.5x/2x, plus 4x/8x with telephoto; isTele", () => {
    assert.deepEqual(zoomLadder(false), [1, 1.5, 2]);
    assert.deepEqual(zoomLadder(true), [1, 1.5, 2, 4, 8]);
    const l = zoomLadder(false); l.push(99);
    assert.deepEqual(zoomLadder(false), [1, 1.5, 2], "a fresh array every time");
    for (const z of [1, 1.5, 2]) assert.equal(isTele(z), false);
    for (const z of [4, 8]) assert.equal(isTele(z), true);
});

test("zoomStep: one step per push, no wrap at the ends; tele off stops at 2x", () => {
    assert.equal(zoomStep(1, 1, false), 1.5);
    assert.equal(zoomStep(1.5, 1, false), 2);
    assert.equal(zoomStep(2, 1, false), 2, "top without telephoto");
    assert.equal(zoomStep(2, 1, true), 4);
    assert.equal(zoomStep(4, 1, true), 8);
    assert.equal(zoomStep(8, 1, true), 8, "top with telephoto");
    assert.equal(zoomStep(8, -1, true), 4);
    assert.equal(zoomStep(4, -1, true), 2);
    assert.equal(zoomStep(1.5, -1, false), 1);
    assert.equal(zoomStep(1, -1, true), 1, "bottom");
    assert.equal(zoomStep(8, -1, false), 1.5, "a stale 8x with tele off is 2x first, then one step out");
});

test("normalizeZoom: switching telephoto off drops 4x/8x to 2x; junk becomes a ladder value", () => {
    assert.equal(normalizeZoom(4, false), 2);
    assert.equal(normalizeZoom(8, false), 2);
    assert.equal(normalizeZoom(8, true), 8);
    assert.equal(normalizeZoom(3, true), 2);
    assert.equal(normalizeZoom(1.7, false), 1.5);
    assert.equal(normalizeZoom(0.5, true), 1);
    assert.equal(normalizeZoom(NaN, true), 1);
    assert.equal(normalizeZoom(/** @type {any} */ (undefined), false), 1);
});

test("teleDraw: the centre-ray hit, else the reach; at most 64", () => {
    assert.equal(teleDraw(12.5, 96), 12.5);
    assert.equal(teleDraw(undefined, 40), 40, "no hit or a throw → the reach");
    assert.equal(teleDraw(undefined, 96), 64, "capped at 64");
    assert.equal(teleDraw(70, 96), 64);
    assert.equal(teleDraw(NaN, 30), 30);
    assert.equal(teleDraw(0.4, 30), 0.4);
});

test("teleStep: Ds initialised to Draw on entering, then smoothed by 0.25 per tick", () => {
    const a = teleStep(undefined, 40, 4);
    assert.equal(a.ds, 40);
    near(a.n, teleK(4) * 40, 1e-12);
    const b = teleStep(a.ds, 20, 4);
    assert.equal(b.ds, 35);
    const c = teleStep(b.ds, 20, 4);
    assert.equal(c.ds, 31.25);
    // converges to a steady Draw
    let ds = 10;
    for (let k = 0; k < 200; k++) ds = teleStep(ds, 50, 8).ds;
    near(ds, 50, 1e-9);
});

test("teleStep: N clamped to [0, 48]; the obstacle clamp applies at once; a wall closer than 1.5 gives 0", () => {
    // swinging from open sky (Ds = 64) to a wall 6 blocks away: N at once ≤ Draw − 1.5 though Ds is still large
    const s = teleStep(64, 6, 8);
    assert.equal(s.ds, 49.5, "Ds still far away");
    near(s.n, 4.5, 1e-12);
    // a wall closer than 1.5: N = 0, never a camera behind the eye
    for (const draw of [1.5, 1, 0.2, 0]) assert.equal(teleStep(20, draw, 8).n, 0, `draw ${draw}`);
    // never beyond 48 (8x at Ds = 64: 0.731·64 = 46.8 < 48 — force it with a long Ds)
    assert.equal(teleStep(1000, 1000, 8).n, 48);
    // the R4 fallback k = 1 − 1/z
    near(teleStep(undefined, 40, 4, BASE_FOV).n, 30, 1e-12);
    // junk Ds behaves like entering
    assert.equal(teleStep(NaN, 12, 4).ds, 12);
    for (let k = 0; k < 100; k++) {
        const r = teleStep(k * 0.7, (k * 13) % 70, k % 2 ? 4 : 8);
        assert.ok(r.n >= 0 && r.n <= 48 && r.n <= Math.max(0, ((k * 13) % 70) - 1.5) + 1e-12);
    }
});

test("zoomPitch rises with the step", () => {
    const p = zoomLadder(true).map(zoomPitch);
    assert.deepEqual(p, [0.8, 0.9, 1, 1.1, 1.2]);
});

test("zoom code of the per-frame m code: 1|h|2|4|8 (h = 1.5×), round trip", () => {
    assert.deepEqual(zoomLadder(true).map(zoomCode), ["1", "h", "2", "4", "8"]);
    for (const z of zoomLadder(true)) assert.equal(zoomFromCode(zoomCode(z)), z);
    assert.equal(zoomFromCode("x"), undefined);
    assert.equal(zoomFromCode(""), undefined);
    assert.equal(zoomCode(3), "2", "a value between steps is normalized first");
});
