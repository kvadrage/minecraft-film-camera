// src/behavior_pack/scripts/core/raymath.js — run: node --test tests/unit/raymath.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    DEG, vec, add, sub, scale, dot, cross, length, normalize, along,
    forwardFromRotation, basisFromRotation, basisFromView, rotationFromDir,
    rayCamera, screenDir, rayDir, rayBox, rayExitCell,
} from "../../src/behavior_pack/scripts/core/raymath.js";

const E = 1e-9;
/** @param {number} a @param {number} b @param {number} [e] @param {string} [msg] */
const near = (a, b, e = E, msg = "") => assert.ok(Math.abs(a - b) <= e, `${msg} ${a} ≉ ${b}`);
/** @param {{x:number,y:number,z:number}} a @param {{x:number,y:number,z:number}} b */
const nearV = (a, b, e = E, msg = "") => { near(a.x, b.x, e, msg + " x"); near(a.y, b.y, e, msg + " y"); near(a.z, b.z, e, msg + " z"); };
/** angle between two vectors, degrees */
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(normalize(a), normalize(b))))) / DEG;

// deterministic pseudo-random numbers (no Math.random in tests either)
function lcg(seed) {
    let s = seed >>> 0;
    return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

test("vector helpers", () => {
    assert.deepEqual(add(vec(1, 2, 3), vec(4, 5, 6)), vec(5, 7, 9));
    assert.deepEqual(sub(vec(1, 2, 3), vec(4, 5, 6)), vec(-3, -3, -3));
    assert.deepEqual(scale(vec(1, -2, 3), 2), vec(2, -4, 6));
    assert.equal(dot(vec(1, 2, 3), vec(4, 5, 6)), 32);
    assert.deepEqual(cross(vec(1, 0, 0), vec(0, 1, 0)), vec(0, 0, 1));
    assert.equal(length(vec(2, 3, 6)), 7);
    nearV(normalize(vec(0, 3, 4)), vec(0, 0.6, 0.8));
    assert.deepEqual(normalize(vec(0, 0, 0)), vec(0, 0, 0));
    assert.deepEqual(along(vec(1, 1, 1), vec(0, 0, 1), 2.5), vec(1, 1, 3.5));
});

test("Bedrock rotation conventions: yaw 0 = +Z south, 90 = −X west, −90 = +X east, 180 = −Z north; pitch > 0 looks down", () => {
    nearV(forwardFromRotation(0, 0), vec(0, 0, 1), E, "yaw 0");
    nearV(forwardFromRotation(90, 0), vec(-1, 0, 0), E, "yaw 90");
    nearV(forwardFromRotation(-90, 0), vec(1, 0, 0), E, "yaw -90");
    nearV(forwardFromRotation(270, 0), vec(1, 0, 0), E, "yaw 270");
    nearV(forwardFromRotation(180, 0), vec(0, 0, -1), E, "yaw 180");
    nearV(forwardFromRotation(0, 90), vec(0, -1, 0), E, "pitch 90 = straight down");
    nearV(forwardFromRotation(0, -90), vec(0, 1, 0), E, "pitch -90 = straight up");
    near(forwardFromRotation(37, 30).y, -0.5, E, "pitch 30 looks 30° down");
});

test("basis: the player's right hand (facing south it points west, −X), up is +Y at a level view", () => {
    const cases = [[0, vec(-1, 0, 0)], [90, vec(0, 0, -1)], [180, vec(1, 0, 0)], [-90, vec(0, 0, 1)]];
    for (const [yaw, right] of cases) {
        const b = basisFromRotation(/** @type {number} */ (yaw), 0);
        nearV(b.r, /** @type {any} */ (right), E, `right at yaw ${yaw}`);
        nearV(b.u, vec(0, 1, 0), E, `up at yaw ${yaw}`);
    }
    // looking straight down while facing south: the top of the picture points south
    nearV(basisFromRotation(0, 90).u, vec(0, 0, 1));
    // looking down 45° the up vector leans forward and up
    const b = basisFromRotation(0, 45);
    assert.ok(b.u.y > 0 && b.u.z > 0);
});

test("basis: orthonormal and right-handed (u = r × f, r = f × u) for many rotations", () => {
    const rnd = lcg(7);
    for (let k = 0; k < 500; k++) {
        const yaw = rnd() * 720 - 360, pitch = rnd() * 180 - 90;
        const { f, r, u } = basisFromRotation(yaw, pitch);
        near(length(f), 1, 1e-12); near(length(r), 1, 1e-12); near(length(u), 1, 1e-12);
        near(dot(f, r), 0, 1e-12); near(dot(f, u), 0, 1e-12); near(dot(r, u), 0, 1e-12);
        near(r.y, 0, 1e-15, "right stays horizontal");
        nearV(cross(f, u), r, 1e-12, "r = f × u");
        assert.ok(u.y >= -1e-12, "up never points down");
    }
});

test("basisFromView (getViewDirection) agrees with basisFromRotation; vertical views take the right vector from the yaw", () => {
    const rnd = lcg(11);
    for (let k = 0; k < 500; k++) {
        const yaw = rnd() * 360 - 180, pitch = rnd() * 178 - 89;
        const a = basisFromRotation(yaw, pitch);
        const b = basisFromView(scale(forwardFromRotation(yaw, pitch), 3.7), yaw); // any length
        nearV(b.f, a.f, 1e-12, "f"); nearV(b.r, a.r, 1e-9, "r"); nearV(b.u, a.u, 1e-9, "u");
    }
    // straight down / up: f is vertical, r comes from the yaw
    for (const yaw of [0, 90, 180, -90, 33]) {
        const down = basisFromView(vec(0, -1, 0), yaw), ref = basisFromRotation(yaw, 90);
        nearV(down.r, ref.r, 1e-12, `down r yaw ${yaw}`); nearV(down.u, ref.u, 1e-12, `down u yaw ${yaw}`);
        const up = basisFromView(vec(0, 1, 0), yaw), refUp = basisFromRotation(yaw, -90);
        nearV(up.r, refUp.r, 1e-12); nearV(up.u, refUp.u, 1e-12);
    }
});

test("rotationFromDir inverts forwardFromRotation (yaw in (−180, 180], pitch > 0 down)", () => {
    const rnd = lcg(3);
    for (let k = 0; k < 300; k++) {
        const yaw = rnd() * 359.98 - 179.99, pitch = rnd() * 178 - 89;
        const r = rotationFromDir(forwardFromRotation(yaw, pitch));
        near(r.yaw, yaw, 1e-9, "yaw"); near(r.pitch, pitch, 1e-9, "pitch");
    }
    assert.deepEqual(rotationFromDir(vec(0, 0, -1)), { yaw: 180, pitch: 0 });
    assert.deepEqual(rotationFromDir(vec(0, 0, 5)), { yaw: 0, pitch: 0 });
    near(rotationFromDir(vec(-1, 0, 0)).yaw, 90); near(rotationFromDir(vec(1, 0, 0)).yaw, -90);
    assert.deepEqual(rotationFromDir(vec(0, -2, 0)), { yaw: 0, pitch: 90 });
    assert.deepEqual(rotationFromDir(vec(0, 2, 0)), { yaw: 0, pitch: -90 });
});

test("§6 pixel rays: the centre ray is the view direction (odd sizes: the middle pixel; any size: screen (0,0))", () => {
    const rnd = lcg(5);
    for (let k = 0; k < 100; k++) {
        const basis = basisFromRotation(rnd() * 360, rnd() * 160 - 80);
        nearV(screenDir(rayCamera(basis, 80, 60, 70), 0, 0), basis.f, 1e-12);
        nearV(rayDir(rayCamera(basis, 81, 61, 50.05), 40, 30), basis.f, 1e-12);
        nearV(rayDir(rayCamera(basis, 3, 3, 30), 1, 1), basis.f, 1e-12);
    }
    // an even-sized picture: the four middle pixels surround the view direction symmetrically
    const basis = basisFromRotation(25, 10), cam = rayCamera(basis, 80, 60, 70);
    const mid = [rayDir(cam, 39, 29), rayDir(cam, 40, 29), rayDir(cam, 39, 30), rayDir(cam, 40, 30)];
    const a = mid.map((d) => angle(d, basis.f));
    for (const x of a) near(x, a[0], 1e-9);
    nearV(normalize(mid.reduce(add)), basis.f, 1e-12);
});

test("§6 pixel rays: screen corners at ±half FOV (vertical = vfov, horizontal from the aspect)", () => {
    const basis = basisFromRotation(-140, -20);
    for (const [vfov, aspect] of [[70, 4 / 3], [38.59, 4 / 3], [30, 96 / 43], [110, 1]]) {
        const cam = rayCamera(basis, 80, 60, vfov, aspect);
        const hfov = 2 * Math.atan(aspect * Math.tan((vfov * DEG) / 2)) / DEG;
        near(angle(screenDir(cam, 0, 1), basis.f), vfov / 2, 1e-9, "top edge");
        near(angle(screenDir(cam, 0, -1), basis.f), vfov / 2, 1e-9, "bottom edge");
        near(angle(screenDir(cam, 1, 0), basis.f), hfov / 2, 1e-9, "right edge");
        near(angle(screenDir(cam, -1, 0), basis.f), hfov / 2, 1e-9, "left edge");
        // the vertical edge rays lie in the f-u plane, the horizontal ones in the f-r plane
        near(dot(screenDir(cam, 0, 1), basis.r), 0, 1e-12);
        near(dot(screenDir(cam, 1, 0), basis.u), 0, 1e-12);
    }
    // aspect defaults to w / h
    const c = rayCamera(basis, 80, 60, 70);
    near(c.th / c.tv, 80 / 60, 1e-12);
});

test("§6 pixel rays: column W−1 on the player's right, column 0 on the left, row 0 at the top; unit length; mirror symmetry", () => {
    const W = 80, H = 60;
    for (const [yaw, pitch] of [[0, 0], [90, 0], [180, 30], [-90, -45], [33, 80]]) {
        const basis = basisFromRotation(yaw, pitch), cam = rayCamera(basis, W, H, 70);
        for (let j = 0; j < H; j += 7) {
            assert.ok(dot(rayDir(cam, W - 1, j), basis.r) > 0, `col W-1 right (yaw ${yaw})`);
            assert.ok(dot(rayDir(cam, 0, j), basis.r) < 0, `col 0 left (yaw ${yaw})`);
        }
        for (let i = 0; i < W; i += 9) {
            assert.ok(dot(rayDir(cam, i, 0), basis.u) > 0, "row 0 above the centre");
            assert.ok(dot(rayDir(cam, i, H - 1), basis.u) < 0, "last row below the centre");
        }
        for (let k = 0; k < 40; k++) {
            const i = (k * 37) % W, j = (k * 11) % H;
            const d = rayDir(cam, i, j), m = rayDir(cam, W - 1 - i, j);
            near(length(d), 1, 1e-12, "unit");
            near(dot(d, basis.r), -dot(m, basis.r), 1e-12, "mirror r");
            near(dot(d, basis.u), dot(m, basis.u), 1e-12, "mirror u");
        }
    }
    // concretely: facing south at a level view, the rightmost column looks toward −X (west)
    const cam = rayCamera(basisFromRotation(0, 0), W, H, 70);
    assert.ok(rayDir(cam, W - 1, 30).x < 0 && rayDir(cam, 0, 30).x > 0);
    assert.ok(rayDir(cam, 40, 0).y > 0 && rayDir(cam, 40, H - 1).y < 0);
    // the §6 formula literally: sx = ((i+0.5)/W·2−1)·tan(h/2), sy = (1−(j+0.5)/H·2)·tan(v/2)
    const tv = Math.tan(35 * DEG), th = (W / H) * tv, i = 7, j = 51;
    const sx = (((i + 0.5) / W) * 2 - 1) * th, sy = (1 - ((j + 0.5) / H) * 2) * tv;
    nearV(rayDir(cam, i, j), normalize(vec(-sx, sy, 1)), 1e-12); // F=(0,0,1), R=(−1,0,0), U=(0,1,0)
});

test("rayBox: entry distance and face, misses, behind the origin, tMax", () => {
    const min = vec(4, 0, -1), max = vec(6, 2, 1);
    const hit = rayBox(vec(0, 1, 0), vec(1, 0, 0), min, max);
    assert.deepEqual(hit, { t: 4, face: "West" });
    assert.deepEqual(rayBox(vec(10, 1, 0), vec(-1, 0, 0), min, max), { t: 4, face: "East" });
    assert.deepEqual(rayBox(vec(5, 10, 0), vec(0, -1, 0), min, max), { t: 8, face: "Up" });
    assert.deepEqual(rayBox(vec(5, -3, 0), vec(0, 1, 0), min, max), { t: 3, face: "Down" });
    assert.deepEqual(rayBox(vec(5, 1, -7), vec(0, 0, 1), min, max), { t: 6, face: "North" });
    assert.deepEqual(rayBox(vec(5, 1, 7), vec(0, 0, -1), min, max), { t: 6, face: "South" });
    assert.equal(rayBox(vec(0, 1, 0), vec(-1, 0, 0), min, max), null, "box behind the origin");
    assert.equal(rayBox(vec(0, 3, 0), vec(1, 0, 0), min, max), null, "parallel above the box");
    assert.equal(rayBox(vec(0, 1, 5), normalize(vec(1, 0, -0.1)), min, max), null, "passes beside it");
    assert.equal(rayBox(vec(0, 1, 0), vec(1, 0, 0), min, max, 3.99), null, "beyond tMax");
    assert.deepEqual(rayBox(vec(0, 1, 0), vec(1, 0, 0), min, max, 4), { t: 4, face: "West" }, "tMax inclusive");
    // diagonal: hits the nearest face first
    const d = normalize(vec(1, 0, 1));
    const h2 = rayBox(vec(0, 1, -3), d, min, max);
    assert.ok(h2 && h2.face === "West"); near(/** @type {any} */ (h2).t, 4 * Math.SQRT2, 1e-12);
    // touching an edge counts (grazing), just missing it doesn't
    assert.ok(rayBox(vec(0, 2, 0), vec(1, 0, 0), min, max), "along the top face plane");
    assert.equal(rayBox(vec(0, 2.0001, 0), vec(1, 0, 0), min, max), null);
});

test("rayBox: an origin inside the box sees no box (back faces), on its surface heading in it hits at 0", () => {
    const min = vec(-0.3, 0, -0.3), max = vec(0.3, 1.8, 0.3);
    for (const d of [vec(1, 0, 0), vec(0, 1, 0), normalize(vec(-1, -0.2, 0.4))]) assert.equal(rayBox(vec(0, 1.6, 0), d, min, max), null);
    assert.deepEqual(rayBox(vec(-0.3, 1, 0), vec(1, 0, 0), min, max), { t: 0, face: "West" });
});

test("rayBox agrees with a brute-force march on random rays and boxes", () => {
    const rnd = lcg(99);
    let hits = 0, misses = 0;
    for (let k = 0; k < 300; k++) {
        const c = vec(rnd() * 10 - 5, rnd() * 10 - 5, rnd() * 10 - 5), e = vec(0.2 + rnd(), 0.2 + rnd(), 0.2 + rnd());
        const min = sub(c, e), max = add(c, e);
        const o = vec(rnd() * 20 - 10, rnd() * 20 - 10, rnd() * 20 - 10);
        // aimed near the box (about half the rays hit), sometimes away from it
        const aim = add(c, vec((rnd() - 0.5) * 3 * e.x, (rnd() - 0.5) * 3 * e.y, (rnd() - 0.5) * 3 * e.z));
        const d = normalize(k % 10 === 9 ? sub(o, aim) : sub(aim, o));
        const inside = (p) => p.x >= min.x && p.x <= max.x && p.y >= min.y && p.y <= max.y && p.z >= min.z && p.z <= max.z;
        if (inside(o)) continue;
        let tb = null;
        for (let t = 0; t <= 40; t += 0.002) if (inside(along(o, d, t))) { tb = t; break; }
        const h = rayBox(o, d, min, max, 40);
        if (tb === null) { misses++; assert.ok(h === null || h.t > 39.99, `ray ${k} should miss`); }
        else { hits++; assert.ok(h, `ray ${k} should hit`); near(/** @type {any} */ (h).t, tb, 0.0021, `ray ${k}`); }
    }
    assert.ok(hits > 50 && misses > 50, `a real mix of hits (${hits}) and misses (${misses})`);
});

test("rayExitCell: where a ray leaves the origin's block (the F23 'origin inside leaves' re-cast)", () => {
    assert.deepEqual(rayExitCell(vec(2.5, 64.5, 2.5), vec(1, 0, 0)), { t: 0.5, face: "East", point: vec(3, 64.5, 2.5) });
    assert.deepEqual(rayExitCell(vec(2.5, 64.5, 2.5), vec(-1, 0, 0)), { t: 0.5, face: "West", point: vec(2, 64.5, 2.5) });
    assert.deepEqual(rayExitCell(vec(2.5, 64.25, 2.5), vec(0, 1, 0)), { t: 0.75, face: "Up", point: vec(2.5, 65, 2.5) });
    assert.deepEqual(rayExitCell(vec(2.5, 64.25, 2.5), vec(0, -1, 0)), { t: 0.25, face: "Down", point: vec(2.5, 64, 2.5) });
    assert.deepEqual(rayExitCell(vec(2.5, 64.5, 2.9), vec(0, 0, 1)).face, "South");
    assert.deepEqual(rayExitCell(vec(2.5, 64.5, 2.9), vec(0, 0, -1)).face, "North");
    // negative coordinates use floor, not truncation
    const n = rayExitCell(vec(-0.25, 10.5, -3.75), vec(1, 0, 0));
    assert.equal(n.face, "East"); near(n.t, 0.25); nearV(n.point, vec(0, 10.5, -3.75));
    // diagonal: the nearest boundary wins
    const d = normalize(vec(1, 1, 0)), x = rayExitCell(vec(0.2, 0.6, 0.5), d);
    assert.equal(x.face, "Up"); near(x.t, 0.4 * Math.SQRT2, 1e-12);
    // an explicit cell (the hit block's location)
    const ex = rayExitCell(vec(5, 70.5, 5.5), vec(-1, 0, 0), vec(4, 70, 5));
    assert.equal(ex.face, "West"); near(ex.t, 1);
    // zero direction → null
    assert.equal(rayExitCell(vec(1.5, 1.5, 1.5), vec(0, 0, 0)), null);
});

test("rayExitCell: random rays exit on the cell boundary, and the re-cast origin (+0.01) is outside the cell", () => {
    const rnd = lcg(42);
    for (let k = 0; k < 500; k++) {
        const o = vec(rnd() * 200 - 100, rnd() * 300 - 64, rnd() * 200 - 100), d = normalize(vec(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5));
        const c = vec(Math.floor(o.x), Math.floor(o.y), Math.floor(o.z));
        const ex = rayExitCell(o, d);
        assert.ok(ex && ex.t >= 0 && ex.t <= Math.sqrt(3) + 1e-9);
        const p = ex.point;
        const onFace = { East: p.x - (c.x + 1), West: p.x - c.x, Up: p.y - (c.y + 1), Down: p.y - c.y, South: p.z - (c.z + 1), North: p.z - c.z }[ex.face];
        near(onFace, 0, 1e-9, `on the ${ex.face} face`);
        for (const a of ["x", "y", "z"]) assert.ok(p[a] >= c[a] - 1e-9 && p[a] <= c[a] + 1 + 1e-9, "exit point on the cell");
        const q = along(o, d, ex.t + 0.01);
        const stillIn = q.x >= c.x && q.x < c.x + 1 && q.y >= c.y && q.y < c.y + 1 && q.z >= c.z && q.z < c.z + 1;
        assert.ok(!stillIn, "the re-cast origin left the cell");
    }
});
