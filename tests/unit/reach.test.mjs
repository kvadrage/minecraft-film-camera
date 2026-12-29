// src/behavior_pack/scripts/core/reach.js — run: node --test tests/unit/reach.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { reach, chunkCache, chunkOf, cellSteps, landDrawn, REACH_MAX, FAR_REACH, LAND_REACH, LAND_CHUNKS, LAND_SQUARE, LAND_CUBES, REACH_MARGIN, CHUNK_SIZE } from "../../src/behavior_pack/scripts/core/reach.js";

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

test("cellSteps counts the cells a ray crosses, as the engine's maxDistance does; land is asked for past the far reach, as far as the farthest corner of a cube the game still draws", () => {
    assert.equal(cellSteps(v(0.9, 64.1, -0.1), v(0, 64, -1)), 0);
    assert.equal(cellSteps(v(-0.5, 64.5, 0.5), v(3, 60, -7)), 4 + 4 + 7);
    assert.equal(LAND_REACH, 144); assert.ok(LAND_REACH > FAR_REACH);
    assert.ok(LAND_REACH >= LAND_CUBES + (CHUNK_SIZE / 2) * Math.sqrt(3), "the centre's limit and half a cube's diagonal more: 139.7");
});

/** A cell of the cube `a` chunks east, `b` layers up and `c` chunks south of the cube that holds (8, 72, 8): one of its corners, or somewhere inside. */
const inCube = (a, b, c, at = [5, 3, 11]) => v(a * 16 + at[0], 64 + b * 16 + at[1], c * 16 + at[2]);
const CORNERS = [0, 15].flatMap((x) => [0, 15].flatMap((y) => [0, 15].map((z) => [x, y, z])));

test("land the game draws goes by 16-block cubes: the cube's centre within 112 + 8 * sqrt(3) blocks of the eye in 3D, so a far column is cut off at a height", () => {
    assert.deepEqual([LAND_CHUNKS, LAND_SQUARE, CHUNK_SIZE], [7, 112, 16]); near(LAND_CUBES, 125.856406, 1e-6); near(LAND_CUBES, 112 + 8 * Math.sqrt(3), 1e-12);
    // an eye in the very middle of its cube: a cube's centre is 16 * sqrt(a2 + b2 + c2) away, so 61 is inside (124.96) and 62 is not (125.98)
    const eye = v(8, 72, 8), drawn = (a, b, c) => landDrawn(eye, inCube(a, b, c));
    for (const [a, b, c] of [[0, 0, 0], [0, 0, 7], [5, 0, 6], [-6, 0, 5], [6, 0, -5], [0, 3, 7], [4, 3, 6], [-1, 3, -7], [3, 4, 6], [0, -3, 7], [3, -4, -6], [0, 7, 3], [0, -7, 0]]) assert.equal(drawn(a, b, c), true, `${a},${b},${c}`);
    for (const [a, b, c] of [[4, 0, 7], [7, 0, 4], [6, 0, 6], [5, 1, 6], [2, 3, 7], [-7, 3, 2], [0, 4, 7], [4, 4, 6], [0, -4, 7], [2, 7, 3], [0, 8, 0], [0, -8, 0]]) assert.equal(drawn(a, b, c), false, `${a},${b},${c}`);
    // the same chunk at two heights: seven chunks ahead the three layers over the eye's own are drawn and the fourth is not ("however high" held in 0.3.2)
    assert.deepEqual([0, 1, 2, 3, 4, 5, 16].map((b) => drawn(0, b, 7)), [true, true, true, true, false, false, false]);
    assert.deepEqual([0, 1, 2, 3, 4, 5].map((b) => drawn(3, b, 6)), [true, true, true, true, true, false], "nearer chunks reach higher");
    // every cell of a cube has the cube's answer: its corners too, in negative coordinates and below zero as well
    for (const at of CORNERS) {
        assert.equal(landDrawn(eye, inCube(5, 0, 6, at)), true); assert.equal(landDrawn(eye, inCube(5, 1, 6, at)), false);
        assert.equal(landDrawn(eye, inCube(-6, -3, -4, at)), true, "36 + 9 + 16 = 61"); assert.equal(landDrawn(eye, inCube(-6, -3, -5, at)), false);
        assert.equal(landDrawn(v(8, -56, 8), v(5 * 16 + at[0], -64 + at[1], 6 * 16 + at[2])), true, "the layer y -64 … -49"); assert.equal(landDrawn(v(8, -56, 8), v(5 * 16 + at[0], -48 + at[1], 6 * 16 + at[2])), false);
    }
    assert.equal(landDrawn(v(8, 8, 8), v(80, -1, 96)), false, "y -1 lies in the layer -16 … -1, not in the eye's"); assert.equal(landDrawn(v(8, 8, 8), v(80, 0, 96)), true);
    // from the eye itself, to a tenth of a block: the cube 5, 1, 6 (62 above) comes in when the eye steps 0.2 toward it and stays out at 0.1
    assert.equal(landDrawn(v(8, 72, 8.1), inCube(5, 1, 6)), false, "125.91"); assert.equal(landDrawn(v(8, 72, 8.2), inCube(5, 1, 6)), true, "125.83");
    // and by the eye's height: a head higher and the fourth layer seven chunks ahead is in
    assert.equal(landDrawn(v(8, 73.6, 8), inCube(0, 4, 7)), false); assert.equal(landDrawn(v(8, 78.6, 8), inCube(0, 4, 7)), true, "57.4 up, 112 ahead: 125.85");
});

test("... and its chunk lies in a square about the player himself: the chunk's centre no more than 112 blocks from the eye in x and in z (provisional: F207)", () => {
    // from the middle of a chunk the centre of the seventh one is 112 blocks away: the last one in, on all four sides; the eighth is out whatever the cube limit says
    const mid = v(8, 72, 8);
    for (const [a, c] of [[0, 7], [0, -7], [7, 0], [-7, 0]]) { assert.equal(landDrawn(mid, inCube(a, 0, c)), true, `${a},${c}`); assert.equal(landDrawn(mid, inCube(a * 8 / 7, 0, c * 8 / 7)), false); }
    // by the eye, not by the eye's chunk: from the chunk's south edge seven chunks to the south and six to the north, from its north edge the other way round.
    // The cube limit alone would draw every one of them: their centres are 104.1 and 119.9 blocks away
    const row = (eye, along) => [-8, -7, -6, 6, 7, 8].map((n) => landDrawn(eye, along === "z" ? inCube(0, 0, n) : inCube(n, 0, 0)));
    assert.deepEqual(row(v(8, 72, 15.9), "z"), [false, false, true, true, true, false]); assert.deepEqual(row(v(8, 72, 0.1), "z"), [false, true, true, true, false, false]);
    assert.deepEqual(row(v(15.9, 72, 8), "x"), [false, false, true, true, true, false]); assert.deepEqual(row(v(0.1, 72, 8), "x"), [false, true, true, true, false, false]);
    assert.equal(landDrawn(v(8, 72, 7.99), inCube(0, 0, 7)), false, "112.01"); assert.equal(landDrawn(v(8, 72, 8.01), inCube(0, 0, -7)), false);
    // 0.3.2's circle of chunks (dx2 + dz2 < 49) is gone both ways: 5, 5 and 6, 4 chunks away are drawn (a mountain's back columns), and a column inside the circle is
    // drawn as high as its cubes are near enough, from wherever in his chunk the player looks
    assert.equal(landDrawn(mid, inCube(5, 0, 5)), true); assert.equal(landDrawn(mid, inCube(6, 0, -4)), true); assert.equal(landDrawn(mid, inCube(-4, 1, 6)), true);
    assert.equal(landDrawn(v(15.9, 72, 0.1), inCube(-6, 0, 3)), true, "103.9 and 55.9 blocks: 118.0"); assert.equal(landDrawn(v(0.1, 72, 15.9), inCube(6, 0, -3)), true);
    assert.equal(landDrawn(v(0.1, 72, 15.9), inCube(-6, 2, 3)), true, "88.1, 32, 40.1: 101.9"); assert.equal(landDrawn(v(15.9, 72, 0.1), inCube(-6, 3, 4)), false, "103.9, 48, 71.9: 135.2");
    // in the square and inside the limit only: both must hold
    assert.equal(landDrawn(v(8, 72, 0.1), inCube(0, 0, 7)), false, "119.9 away: the cubes alone would draw it"); assert.equal(landDrawn(mid, inCube(7, 0, 7)), false, "in the square, 158 away");
});

test("behind a cube the game does not draw no ray from the eye meets one that it does: the first cell met past the reach decides, with one cast", () => {
    // from cube to cube along a ray every step moves the centre 16 blocks away from the eye along one axis, never nearer: 20,000 rays, their cubes in the order met
    const rnd = lcg(33); let rays = 0, ends = 0;
    for (let i = 0; i < 20000; i++) {
        const eye = v(rnd() * 64 - 32, 40 + rnd() * 80, rnd() * 64 - 32), d = norm(v(rnd() * 2 - 1, rnd() * 1.2 - 0.4, rnd() * 2 - 1)); let gone = false, last = "";
        for (let t = 0; t <= LAND_REACH; t += 0.25) {
            const cell = v(Math.floor(eye.x + d.x * t), Math.floor(eye.y + d.y * t), Math.floor(eye.z + d.z * t)), key = `${chunkOf(cell.x)},${chunkOf(cell.y)},${chunkOf(cell.z)}`;
            if (key === last) continue; last = key;
            if (!landDrawn(eye, cell)) gone = true; else assert.equal(gone, false, `ray ${i} at ${t}: drawn behind a cube that is not`);
        }
        rays++; if (gone) ends++;
    }
    assert.ok(ends > rays * 0.9, `${ends} of ${rays} rays leave what is drawn within LAND_REACH`);
    assert.equal(landDrawn(v(0.5, 70, 0.5), v(0, 70, 0)), true, "the eye's own cube");
});
