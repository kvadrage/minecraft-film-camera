// src/behavior_pack/scripts/core/reach.js — run: node --test tests/unit/reach.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { reach, chunkCache, chunkOf, cellSteps, landDrawn, REACH_MAX, FAR_REACH, LAND_REACH, LAND_CHUNKS, REACH_MARGIN, CHUNK_SIZE } from "../../src/behavior_pack/scripts/core/reach.js";

const E = 1e-9;
/** @param {number} a @param {number} b @param {number} [e] @param {string} [msg] */
const near = (a, b, e = E, msg = "") => assert.ok(Math.abs(a - b) <= e, `${msg} ${a} ≉ ${b}`);
const v = (x, y, z) => ({ x, y, z });
const norm = (d) => { const l = Math.hypot(d.x, d.y, d.z); return v(d.x / l, d.y / l, d.z / l); };

/** A fake chunk map: every column loaded except the listed "cx,cz" keys; records every probe. */
function fakeMap(unloaded = [], { loadedOnly } = {}) {
    const off = new Set(unloaded);
    const calls = [];
    /** @param {number} cx @param {number} cz */
    const isLoaded = (cx, cz) => {
        calls.push(`${cx},${cz}`);
        if (loadedOnly) return loadedOnly.has(`${cx},${cz}`);
        return !off.has(`${cx},${cz}`);
    };
    return { isLoaded, calls };
}

function lcg(seed) {
    let s = seed >>> 0;
    return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

test("constants and chunkOf (floor, negative coordinates included)", () => {
    assert.equal(REACH_MAX, 96);
    assert.equal(REACH_MARGIN, 0.01);
    assert.equal(CHUNK_SIZE, 16);
    for (const [x, c] of [[0, 0], [15.99, 0], [16, 1], [-0.01, -1], [-16, -1], [-16.01, -2], [31, 1], [-33, -3]]) assert.equal(chunkOf(x), c, `chunkOf(${x})`);
    for (let x = -200; x <= 200; x += 0.75) assert.equal(chunkOf(x), Math.floor(x) >> 4);
});

test("everything loaded: capped at 96 (and at a smaller max for the telephoto)", () => {
    const m = fakeMap();
    assert.equal(reach(v(8.5, 70, 8.5), norm(v(1, 0.2, 0.3)), m.isLoaded), 96);
    assert.equal(reach(v(8.5, 70, 8.5), norm(v(-1, -0.4, 2)), m.isLoaded, 64), 64);
    assert.equal(reach(v(-1000.3, 5, 77.7), norm(v(-3, 1, -1)), m.isLoaded), 96);
});

test("stops 0.01 before the first unloaded column, along each axis and in both directions", () => {
    // +X from x = 8 in column 0; column 2 starts at x = 32 → boundary at t = 24
    near(reach(v(8, 64, 8), v(1, 0, 0), fakeMap(["2,0"]).isLoaded), 24 - 0.01);
    // the next column unloaded
    near(reach(v(8, 64, 8), v(1, 0, 0), fakeMap(["1,0"]).isLoaded), 8 - 0.01);
    // −X with negative coordinates: from x = −0.5 (column −1), column −3 spans [−48, −32) → boundary at x = −32
    near(reach(v(-0.5, 64, 3), v(-1, 0, 0), fakeMap(["-3,0"]).isLoaded), 31.5 - 0.01);
    // +Z / −Z
    near(reach(v(3, 64, 20), v(0, 0, 1), fakeMap(["0,3"]).isLoaded), 28 - 0.01);
    near(reach(v(3, 64, 20), v(0, 0, -1), fakeMap(["0,-1"]).isLoaded), 20 - 0.01);
    // an unloaded column in the opposite direction changes nothing
    assert.equal(reach(v(8, 64, 8), v(1, 0, 0), fakeMap(["-1,0", "0,-1", "0,1"]).isLoaded), 96);
    // an unloaded column beyond the cap changes nothing, and is never probed
    const far = fakeMap(["7,0"]); // starts at x = 112 > 8 + 96
    assert.equal(reach(v(8, 64, 8), v(1, 0, 0), far.isLoaded), 96);
    assert.ok(!far.calls.includes("7,0"));
});

test("distances are along the 3D ray; the direction may have any length", () => {
    // 45° up along +X: the boundary x = 16 is 8 horizontal blocks away → 8·√2 along the ray
    near(reach(v(8, 64, 8), v(1, 1, 0), fakeMap(["1,0"]).isLoaded), 8 * Math.SQRT2 - 0.01, 1e-12);
    near(reach(v(8, 64, 8), v(5, 5, 0), fakeMap(["1,0"]).isLoaded), 8 * Math.SQRT2 - 0.01, 1e-12);
    // steep: 10 up per 1 across → the boundary 8 across is 8·√101 ≈ 80.4 along the ray; 12 per 1 → 96.3, beyond the cap
    near(reach(v(8, 64, 8), v(1, 10, 0), fakeMap(["1,0"]).isLoaded), 8 * Math.sqrt(101) - 0.01, 1e-9);
    assert.equal(reach(v(8, 64, 8), v(1, 12, 0), fakeMap(["1,0"]).isLoaded), 96);
});

test("vertical rays never leave their column; an unloaded origin column or a zero direction gives 0", () => {
    assert.equal(reach(v(8, 64, 8), v(0, 1, 0), fakeMap(["1,0", "0,1", "-1,0", "0,-1"]).isLoaded), 96);
    assert.equal(reach(v(8, 64, 8), v(0, -1, 0), fakeMap(["1,0"]).isLoaded), 96);
    const m = fakeMap(["0,0"]);
    assert.equal(reach(v(8, 64, 8), v(1, 0, 0), m.isLoaded), 0);
    assert.deepEqual(m.calls, ["0,0"], "nothing beyond the origin's column is probed");
    assert.equal(reach(v(8, 64, 8), v(0, 0, 0), fakeMap().isLoaded), 0);
    assert.equal(reach(v(8, 64, 8), v(1, 0, 0), fakeMap().isLoaded, 0), 0);
    // an origin on a column boundary heading into an unloaded column: 0, never negative
    assert.equal(reach(v(16, 64, 8), v(-1, 0, 0), fakeMap(["0,0"]).isLoaded), 0);
});

test("diagonal crossings: a ray through a column corner must have both side columns loaded", () => {
    const d = norm(v(1, 0, 1)), o = v(8, 64, 8); // through the corner (16, 16) at t = 8·√2
    const corner = 8 * Math.SQRT2;
    near(reach(o, d, fakeMap(["1,0"]).isLoaded), corner - 0.01, 1e-12, "side column (1,0)");
    near(reach(o, d, fakeMap(["0,1"]).isLoaded), corner - 0.01, 1e-12, "side column (0,1)");
    near(reach(o, d, fakeMap(["1,1"]).isLoaded), corner - 0.01, 1e-12, "the diagonal column");
    near(reach(o, d, fakeMap(["2,2"]).isLoaded), 3 * corner - 0.01, 1e-12, "two corners on");
    // the diagonal path visits exactly the corner columns
    const m = fakeMap();
    assert.equal(reach(o, d, m.isLoaded), 96);
    assert.deepEqual(m.calls.slice(0, 7), ["0,0", "1,0", "0,1", "1,1", "2,1", "1,2", "2,2"]);
    // negative diagonal through (0, 0)
    near(reach(v(-8, 64, -8), norm(v(1, 0, 1)), fakeMap(["0,-1"]).isLoaded), corner - 0.01, 1e-12);
    // a diagonal that misses the corners steps one column at a time and ignores columns it never enters
    const o2 = v(8, 64, 2), d2 = norm(v(1, 0, 1)); // crosses x = 16 at z = 10 (column (1,0)), then z = 16 at x = 22
    near(reach(o2, d2, fakeMap(["1,0"]).isLoaded), 8 * Math.SQRT2 - 0.01, 1e-12);
    near(reach(o2, d2, fakeMap(["1,1"]).isLoaded), 14 * Math.SQRT2 - 0.01, 1e-12);
    assert.equal(reach(o2, d2, fakeMap(["0,1"]).isLoaded) > 50, true, "(0,1) is never entered");
});

test("agrees with a brute-force march over random rays and chunk maps", () => {
    const rnd = lcg(2026);
    let clipped = 0;
    for (let k = 0; k < 300; k++) {
        const o = v(rnd() * 64 - 32, 64, rnd() * 64 - 32);
        const d = norm(v(rnd() - 0.5, (rnd() - 0.5) * 0.6, rnd() - 0.5));
        const off = new Set();
        for (let cx = -9; cx <= 9; cx++) for (let cz = -9; cz <= 9; cz++) if (rnd() < 0.08) off.add(`${cx},${cz}`);
        off.delete(`${chunkOf(o.x)},${chunkOf(o.z)}`);
        const isLoaded = (cx, cz) => !off.has(`${cx},${cz}`);
        // brute force: the first sample along the ray in an unloaded column
        let tb = 96;
        for (let t = 0; t <= 96; t += 0.002) {
            if (!isLoaded(chunkOf(o.x + d.x * t), chunkOf(o.z + d.z * t))) { tb = t; break; }
        }
        const r = reach(o, d, isLoaded);
        if (tb < 96) {
            clipped++;
            near(r, tb - 0.01, 0.0021, `ray ${k}`);
            assert.ok(r < tb, "stops before the unloaded column");
        } else assert.equal(r, 96, `ray ${k}`);
        // invariant: the caster's floor(rest) stays inside loaded columns
        const f = Math.floor(r);
        assert.ok(isLoaded(chunkOf(o.x + d.x * f), chunkOf(o.z + d.z * f)), "floor(reach) is in a loaded column");
    }
    assert.ok(clipped > 100, `most random maps clip the ray (${clipped})`);
});

test("chunkCache: each column is probed once per job; non-true answers count as unloaded", () => {
    const probes = [];
    const cached = chunkCache((cx, cz) => { probes.push(`${cx},${cz}`); return cx !== 3; });
    for (let k = 0; k < 50; k++) {
        const r = reach(v(8 + k * 0.01, 64, 8), v(1, 0, 0.05), cached);
        near(r, Math.hypot(1, 0.05) * (48 - 8 - k * 0.01) - 0.01, 1e-9);
    }
    assert.deepEqual(probes, ["0,0", "1,0", "2,0", "3,0"]);
    const odd = chunkCache(() => /** @type {any} */ (1));
    assert.equal(odd(0, 0), false);
});

test("cellSteps counts the cells a ray crosses, as the engine's maxDistance does; land is asked for past the far reach, within what a game keeps in memory", () => {
    assert.equal(cellSteps(v(0.9, 64.1, -0.1), v(0, 64, -1)), 0);
    assert.equal(cellSteps(v(-0.5, 64.5, 0.5), v(3, 60, -7)), 4 + 4 + 7);
    assert.equal(LAND_REACH, 144); assert.ok(LAND_REACH > FAR_REACH);
});

test("land the game draws lies nearer than seven chunks, counted from the eye's own chunk, not from the eye; no chunk stands out of the circle", () => {
    assert.equal(LAND_CHUNKS, 7);
    const eye = v(-3.5, 70, 15.9), at = (dx, dz) => v((-1 + dx) * 16 + 5, 90, dz * 16 + 15), row = (dz) => { let n = 0; for (let dx = -9; dx <= 9; dx++) if (landDrawn(eye, at(dx, dz))) n++; return n; };
    assert.deepEqual([-7, -6, -5, -4, -3, 0, 3, 4, 5, 6, 7].map(row), [0, 7, 9, 11, 13, 13, 13, 11, 9, 7, 0]);
    for (const x of [-16, -0.1]) for (const z of [0, 15.9]) assert.equal(landDrawn(v(x, 70, z), v(-1, 0, 16 * 6 + 15)), true, "the same from every corner of the chunk");
    assert.equal(landDrawn(eye, v(-1, 0, 16 * 7)), false); assert.equal(landDrawn(eye, v(-1, 300, 16)), true, "however high");
});
