// Far hills in 0.3's photo: the faces between the rays (core/photo/enlarge.js hillSteps), the haze (air.js fogShare), the calm codes (palette.js calmCode) and the outline
// (picture.js softPixels). The truth is the made-up world itself: every ray of the finer picture is walked through it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { litWorld, run, shot } from "./photo_golden.mjs";
import * as air from "../../src/behavior_pack/scripts/core/photo/air.js";
import { enlarge, enlargeRows, hillSteps, holeSteps, moreTables, startEnlarge } from "../../src/behavior_pack/scripts/core/photo/enlarge.js";
import { openFilmSteps } from "../../src/behavior_pack/scripts/core/photo/film.js";
import { calmCode, codeOf, codeRgb, labOf } from "../../src/behavior_pack/scripts/core/photo/palette.js";
import * as patterns from "../../src/behavior_pack/scripts/core/photo/patterns.js";
import { frameGround, moreSoft, picturePixel, picturePixels, preparePicture, raysOf, rayInto, softPixels } from "../../src/behavior_pack/scripts/core/photo/picture.js";
import { PROCESSES } from "../../src/behavior_pack/scripts/core/photo/processes.js";
import { settingOf } from "../../src/behavior_pack/scripts/core/photo/settings.js";
import { basisFromRotation, rayCamera } from "../../src/behavior_pack/scripts/core/raymath.js";

const W = 240, H = 180, TINT = { "minecraft:grass_block": { red: 0.573, green: 0.737, blue: 0.345 } };
/** A hill that begins `z0` blocks away and rises by a block or two a step, its columns uneven as a mountain's are. */
function hill(z0 = 58, top = "grass_block", under = "dirt", pitch = -12, reach = 108) {
    const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), TINT);
    for (let x = -70; x <= 70; x++) for (let z = z0; z < z0 + 46; z++) {
        const n = (Math.imul(x * 57 + z, 0x9e3779b1) >>> 24) / 256, y = 60 + Math.floor((z - z0) * 1.5 + 3 * Math.sin(x / 4) + 1.6 * n); w.fill(x, Math.max(50, y - 8), z, x, y - 1, z, under); w.set(x, y, z, top);
    }
    return { w, f: shot("hill", adapter, 3, { tod: 6000, yaw: 0, pitch, reach }) };
}
const open = (/** @type {any} */ f) => /** @type {any} */ (run(openFilmSteps(f.px, f.h)));
/** The enlargement as it was, by the squares alone. */
function bySquares(/** @type {any} */ film, /** @type {any} */ h) { const E = startEnlarge(film, h, W, H); while (moreTables(E)); run(holeSteps(E)); enlargeRows(E, 0, H); return E.out; }
/** What each ray of the finer picture meets in the world: "x,y,z,direction", or null. */
function truth(/** @type {any} */ w, /** @type {any} */ h) {
    const R = raysOf(rayCamera(basisFromRotation(h.yaw, h.pitch), W, H, h.vfov)), d = { x: 0, y: 0, z: 1 }, [ex, ey, ez] = h.eye;
    return Array.from({ length: W * H }, (_, k) => {
        rayInto(R, k % W, (k / W) | 0, d); const p = [Math.floor(ex), Math.floor(ey), Math.floor(ez)], v = [d.x, d.y, d.z], e = [ex, ey, ez], s = v.map(Math.sign), t = v.map((q, n) => (q === 0 ? Infinity : ((q > 0 ? p[n] + 1 : p[n]) - e[n]) / q)), dt = v.map((q) => Math.abs(1 / q));
        for (;;) { const n = t[0] < t[1] ? (t[0] < t[2] ? 0 : 2) : t[1] < t[2] ? 1 : 2; if (t[n] > 108) return null; p[n] += s[n]; const u = t[n]; t[n] += dt[n]; if (w.get(p[0], p[1], p[2]) !== undefined) return { face: `${p},${[s[0] > 0 ? 5 : 4, s[1] > 0 ? 1 : 0, s[2] > 0 ? 2 : 3][n]}`, t: u }; }
    });
}
/** The same of an enlarged record: where its ray meets the plane of the surface it was given. */
function shown(/** @type {any} */ frame, /** @type {any} */ h, /** @type {number} */ k) {
    const s = frame.rec.surfaces[frame.rec.sid[k]]; if (s.kind !== 2) return null; const d = rayInto(raysOf_(h), k % W, (k / W) | 0, { x: 0, y: 0, z: 1 }), a = s.dir < 2 ? 1 : s.dir < 4 ? 2 : 0, v = [d.x, d.y, d.z], t = (s.plane - h.eye[a]) / v[a], p = v.map((q, n) => Math.floor(h.eye[n] + q * t)); p[a] = s.plane - (s.dir === 0 || s.dir === 3 || s.dir === 4 ? 1 : 0);
    return { face: `${p},${s.dir}`, type: s.type, cell: p };
}
/** @type {Map<any, any>} */ const RAYS = new Map(), raysOf_ = (/** @type {any} */ h) => { let r = RAYS.get(h); if (r === undefined) RAYS.set(h, r = raysOf(rayCamera(basisFromRotation(h.yaw, h.pitch), W, H, h.vfov))); return r; };
/** Of the pixels that see the hill, the share that shows the very face the game has there. */
function right(/** @type {any} */ frame, /** @type {any} */ h, /** @type {any[]} */ T) { let n = 0, m = 0; T.forEach((q, k) => { if (q === null) return; n++; if (shown(frame, h, k)?.face === q.face) m++; }); assert.ok(n > 5000, `${n}`); return m / n; }

test("hills: far away the finer picture shows the faces that stand there, far more of them than the squares the rays met tell", () => {
    const { w, f } = hill(), film = open(f), T = truth(w, f.h), was = right(bySquares(film, f.h), f.h, T), e = enlarge(film, f.h, W, H), now = right(e.frame, f.h, T);
    assert.ok(1 - now < 0.7 * (1 - was), `${now} of the faces are right, by the squares ${was}`); assert.ok(now > 0.91, `${now}`);
    // a face no ray met is a face of a block that is there, of its kind
    const met = film.rec.surfaces.length; let made = 0, there = 0, kind = 0; assert.ok(e.frame.rec.surfaces.length > met); assert.equal(film.rec.surfaces.length, met, "the film's own table is left alone");
    for (let k = 0; k < W * H; k++) if (e.frame.rec.sid[k] >= met) { const q = /** @type {any} */ (shown(e.frame, f.h, k)), b = w.get(q.cell[0], q.cell[1], q.cell[2]); made++; if (b !== undefined) there++; if (b === q.type) kind++; }
    assert.ok(made > 300, `${made}`); assert.ok(there > 0.97 * made && kind > 0.9 * made, `${made} pixels: ${there} on a block, ${kind} on one of that kind`);
});

/** The columns of earth hillSteps finds in a made-up world: from which height, up to which, and whether there is grass on top. */
function columns(/** @type {(w: any) => void} */ build, pitch = 0) {
    const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), TINT); build(w); const f = shot("columns", adapter, 3, { tod: 6000, yaw: 0, pitch, reach: 108 }), E = startEnlarge(open(f), f.h, W, H); while (moreTables(E)); run(hillSteps(E)); const q = /** @type {any} */ (E.hills); assert.ok(q !== null);
    return (/** @type {number} */ x, /** @type {number} */ z) => { const c = (x - q.X) * 240 + z - q.Z; return q.hi[c] === 0 ? null : [q.lo[c] + q.floor, q.hi[c] + q.floor, q.green[c]]; };
}
test("hills: a wall met at a slant has the blocks between two rays too, but no more than a few: past them it may be another wall", () => {
    // it runs away from the camera: neighbouring rays meet it two to six blocks apart up to z = 82, farther apart behind
    const at = columns((w) => w.fill(14, 55, 45, 14, 80, 100, "stone")), z = Array.from({ length: 36 }, (_, n) => 47 + n), found = z.filter((n) => at(14, n) !== null); assert.equal(found.length, 36, `${found}`); assert.ok(Array.from({ length: 10 }, (_, n) => at(14, 88 + n)).some((c) => c === null), "and stops");
    // two walls in one plane, 12 blocks of air between them
    const two = columns((w) => w.fill(14, 55, 45, 14, 80, 58, "stone").fill(14, 55, 71, 14, 80, 100, "stone")); for (let n = 60; n < 70; n++) assert.equal(two(14, n), null, `${n}: nothing stands there`);
});
test("hills: under what was met one block more is earth, no more: a ledge does not grow a cliff", () => {
    const at = columns((w) => w.fill(-30, 70, 60, 30, 70, 66, "stone")); let n = 0; for (let x = -25; x <= 25; x++) { const c = at(x, 60); if (c === null) continue; n++; assert.ok(c[0] >= 69 && c[1] === 71, `${x}: ${c}`); } assert.ok(n > 40, `${n}`);
});
test("hills: the tops of a slope seen flat keep their thin light lines", () => {
    const { w, f } = hill(58, "grass_block", "dirt", -4), T = truth(w, f.h), e = enlarge(open(f), f.h, W, H).frame; let n = 0, m = 0; T.forEach((q, k) => { if (q === null || !q.face.endsWith(",0")) return; n++; if (shown(e, f.h, k)?.face === q.face) m++; }); assert.ok(n > 80 && m > 0.2 * n, `${m} of ${n}`);
});

// ── what is built of the same blocks: walls with windows, arches, bridges ──
/** A made-up scene over a lawn, enlarged by the columns and by the squares alone, and what stands there. */
function built(/** @type {(w: any) => void} */ build, pitch = -8, yaw = 0) {
    const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), TINT); w.fill(-60, 62, -2, 60, 63, 108, "grass_block"); build(w);
    const f = shot("built", adapter, 3, { tod: 6000, yaw, pitch, reach: 108 }), film = open(f); return { w, h: f.h, film, T: truth(w, f.h), now: enlarge(film, f.h, W, H).frame, was: bySquares(film, f.h) };
}
/** How many of the pixels that see `there` (a block or null: the sky, and its side) show `here`. */
function count(/** @type {ReturnType<typeof built>} */ { w, h, T }, /** @type {any} */ frame, /** @type {(type: string | null, dir: number) => boolean} */ there, /** @type {(type: string | null, dir: number) => boolean} */ here) {
    let n = 0; T.forEach((q, k) => { const p = q === null ? [] : q.face.split(",").map(Number), a = q === null ? null : w.get(p[0], p[1], p[2]); if (!there(a, p[3])) return; const s = frame.rec.surfaces[frame.rec.sid[k]]; if (here(s.kind === 2 ? s.type : null, s.dir)) n++; }); return n;
}
const is = (/** @type {string | null} */ type) => (/** @type {string | null} */ t) => t === (type === null ? null : `minecraft:${type}`), any = () => true;
/** Rows of openings two blocks wide in a wall that spans x -20 to 20. */
const openings = (/** @type {(x: number, y: number) => void} */ make, step = 5) => { for (let x = -18; x <= 18; x += step) for (let y = 67; y < 78; y += 5) make(x, y); };
const cut = (/** @type {any} */ w, /** @type {number[]} */ [x0, y0, z0, x1, y1, z1]) => { for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) w.blocks.delete(`${x},${y},${z}`); };

test("hills: a window set flush in a far wall of stone or terracotta keeps its straight edges", () => {
    for (const type of ["stone", "terracotta", "deepslate"]) for (const yaw of [0, 20]) {
        const S = built((w) => { w.fill(-20, 64, 55, 20, 80, 55, type); openings((x, y) => w.fill(x, y, 55, x + 1, y + 1, 55, "oak_planks")); }, -6, yaw), all = count(S, S.now, is("oak_planks"), any), lost = count(S, S.now, is("oak_planks"), is(type));
        assert.ok(all > 400, `${all}`); assert.ok(lost <= count(S, S.was, is("oak_planks"), is(type)), `${type}, ${yaw}: ${lost} of ${all} pixels of the windows are wall`);
    }
});
test("hills: a far wall's open windows, arches and gateways stay open, on the sky and on a wall behind", () => {
    /** @type {[string, (w: any) => void, string | null][]} */ const scenes = [
        ["windows", (w) => { w.fill(-20, 64, 60, 20, 80, 60, "terracotta"); openings((x, y) => cut(w, [x, y, 60, x + 1, y + 1, 60])); }, null],
        ["windows of a room", (w) => { w.fill(-20, 64, 55, 20, 80, 55, "cobbled_deepslate").fill(-20, 64, 62, 20, 80, 62, "white_wool"); openings((x, y) => cut(w, [x, y, 55, x + 1, y + 1, 55])); }, "white_wool"],
        ["windows in a thick wall", (w) => { w.fill(-20, 64, 50, 20, 84, 52, "stone"); openings((x, y) => cut(w, [x, y, 50, x + 2, y + 2, 52]), 6); }, null],
        ["arches", (w) => { w.fill(-40, 64, 60, 40, 84, 63, "stone"); for (let x = -36; x < 36; x += 9) { cut(w, [x, 64, 60, x + 5, 78, 63]); cut(w, [x + 1, 79, 60, x + 4, 79, 63]); cut(w, [x + 2, 80, 60, x + 3, 80, 63]); } }, null],
        ["a gateway", (w) => { w.fill(-30, 64, 70, 30, 82, 72, "red_terracotta"); cut(w, [-3, 64, 70, 3, 72, 72]); }, null],
    ];
    for (const [what, build, behind] of scenes) for (const yaw of [0, 20]) {
        const S = built(build, -8, yaw), wall = (/** @type {string | null} */ t) => t !== null && /terracotta|deepslate|stone/.test(t), all = count(S, S.now, is(behind), any), closed = count(S, S.now, is(behind), wall), before = count(S, S.was, is(behind), wall);
        assert.ok(all > 300, `${what}: ${all}`); assert.ok(closed <= 1.1 * before + 4, `${what}, ${yaw}: ${closed} pixels of the openings are closed, by the squares ${before}`);
        // and what does show of the wall is as right as by the squares: no comb of sides in a window's upper edge
        const sides = (/** @type {any} */ frame) => count(S, frame, wall, (t, dir) => wall(t) && dir > 3), true_ = count(S, S.now, (t, dir) => wall(t) && dir > 3, any); assert.ok(sides(S.now) <= Math.max(true_, sides(S.was)) + 0.02 * all, `${what}, ${yaw}: ${sides(S.now)} sides where ${true_} are`);
    }
});
test("hills: the wall between narrow far windows stays: a block that one of the four rays met is there, whatever went through beside it", () => {
    for (const yaw of [0, 20]) {
        const S = built((w) => { w.fill(-20, 64, 48, 20, 84, 48, "stone"); for (let x = -18; x <= 18; x += 4) for (let y = 67; y < 80; y += 6) cut(w, [x, y, 48, x, y + 2, 48]); }, -8, yaw), all = count(S, S.now, is("stone"), any), open_ = count(S, S.now, is("stone"), is(null));
        assert.ok(all > 4000, `${all}`); assert.ok(open_ < 0.008 * all, `${yaw}: ${open_} of ${all} pixels of the wall are sky`);
    }
});
test("hills: a far bridge, a ledge and a floating island keep their dark underside, and are no thicker than they are", () => {
    /** @type {[string, (w: any) => void, number][]} */ const scenes = [
        ["a bridge", (w) => w.fill(-40, 95, 45, 40, 96, 49, "stone"), -25],
        ["ledges", (w) => { w.fill(-40, 64, 60, 40, 95, 75, "stone"); for (let y = 70; y < 95; y += 7) w.fill(-30, y, 55, 30, y, 59, "stone"); }, -14],
        ["an island", (w) => { for (let r = 0; r < 8; r++) w.fill(-r - 4, 80 + r, 60 - r, r + 4, 80 + r, 62 + r, r === 7 ? "grass_block" : "stone"); }, -14],
    ];
    for (const [what, build, pitch] of scenes) for (const yaw of [0, 20]) {
        const S = built(build, pitch, yaw), below = (/** @type {string | null} */ t, /** @type {number} */ dir) => t !== null && dir === 1, all = count(S, S.now, below, any), right_ = count(S, S.now, below, below), before = count(S, S.was, below, below), grown = count(S, S.now, is(null), (t) => t === "minecraft:stone");
        assert.ok(all > 150, `${what}: ${all}`); assert.ok(right_ >= 0.9 * before && right_ > 0.6 * all, `${what}, ${yaw}: ${right_} of ${all} pixels of its underside are, by the squares ${before}`); assert.ok(grown <= count(S, S.was, is(null), (t) => t === "minecraft:stone") + 4, `${what}, ${yaw}: ${grown} pixels of sky are stone`);
    }
    // a face made for it is dark as an underside is: its face code
    const S = built(scenes[2][1], -14), made = S.now.rec.surfaces.slice(S.film.rec.surfaces.length).filter((/** @type {any} */ s) => s.dir === 1); for (const s of made) assert.equal(s.fc, 3); assert.ok(made.length > 0);
});
test("hills: the steps of a grass slope keep their grass, those no ray met too: no strips of bare dirt", () => {
    for (const yaw of [0, 20]) {
        const S = built((w) => { for (let z = 50; z < 100; z++) w.fill(-60, 55, z, 60, 10 + z, z, "dirt").fill(-60, 11 + z, z, 60, 11 + z, z, "grass_block"); }, -20, yaw), all = count(S, S.now, is("grass_block"), any), bare = count(S, S.now, is("grass_block"), is("dirt"));
        assert.ok(all > 15000, `${all}`); assert.ok(bare < 0.02 * all, `${yaw}: ${bare} of ${all} pixels`);
    }
    // a wall of it met at a slant: between two rays it goes on with its grass
    const at = columns((w) => w.fill(14, 55, 45, 14, 65, 100, "dirt").fill(14, 66, 45, 14, 66, 100, "grass_block")); let n = 0; for (let z = 47; z < 82; z++) { const c = at(14, z); assert.ok(c !== null); if (c[1] === 67) { n++; assert.equal(c[2], 1, `${z}: bare`); } } assert.ok(n > 25, `${n}`);
});

/** How far the ray of the finer pixel k is in the block it shows: where it came into its column, where it leaves it. */
function inColumn(/** @type {any} */ h, /** @type {number} */ k, /** @type {number[]} */ cell) {
    const d = rayInto(raysOf_(h), k % W, (k / W) | 0, { x: 0, y: 0, z: 1 }), x = [(cell[0] - h.eye[0]) / d.x, (cell[0] + 1 - h.eye[0]) / d.x].sort((a, b) => a - b), z = [(cell[2] - h.eye[2]) / d.z, (cell[2] + 1 - h.eye[2]) / d.z].sort((a, b) => a - b); return { d, from: Math.max(x[0], z[0]), to: Math.min(x[1], z[1]) };
}
test("hills: a ray is walked two blocks before and behind what the four rays round it met, no farther", () => {
    let far = 0, most = 0;
    for (const { f } of [hill(), hill(50), hill(70), hill(45, "grass_block", "dirt", -10), hill(58, "grass_block", "dirt", 4)]) {
        const film = open(f), e = enlarge(film, f.h, W, H).frame, met = film.rec.surfaces.length, E = startEnlarge(film, f.h, W, H), rays = raysOf_(f.h); while (moreTables(E)); run(hillSteps(E));
        for (let k = 0; k < W * H; k++) {
            if (e.rec.sid[k] < met) continue; const i = k % W, j = (k / W) | 0, s = e.rec.surfaces[e.rec.sid[k]], d = rayInto(rays, i, j, { x: 0, y: 0, z: 1 }), a = s.dir < 2 ? 1 : s.dir < 4 ? 2 : 0, t = (s.plane - f.h.eye[a]) / [d.x, d.y, d.z][a];
            const u = [E.lines.lo[j], E.lines.hi[j]].flatMap((y) => [E.cols.lo[i], E.cols.hi[i]].map((x) => E.hills.t[y * f.h.w + x])).filter((v) => v > 0), off = Math.max(Math.min(...u) - t, t - Math.max(...u)); if (off > 1) far++; if (off > most) most = off;
        }
    }
    assert.ok(far > 15, `${far} faces lie more than a block before or behind`); assert.ok(most <= 2, `${most}`);
});
test("hills: a top thinner than a fifth of a pixel gives way to the step behind it", () => {
    const { f } = hill(58, "grass_block", "dirt", -4), film = open(f), e = enlarge(film, f.h, W, H).frame, wide = (2 * Math.tan((f.h.vfov * Math.PI) / 360)) / H; let thin = 0, least = 9;
    for (let k = 0; k < W * H; k++) { const s = e.rec.surfaces[e.rec.sid[k]]; if (e.rec.sid[k] < film.rec.surfaces.length || s.dir !== 0) continue; const q = /** @type {any} */ (shown(e, f.h, k)), c = inColumn(f.h, k, q.cell), part = ((c.to - c.from) * -c.d.y) / (wide * c.from); if (part < 0.5) thin++; if (part < least) least = part; }
    assert.ok(least > 0.19, `${least}`); assert.ok(thin > 5, `${thin} thin ones are kept`);
});

test("hills: near ground, far walls and slabs are enlarged as before; so is a hill that is not there", () => {
    for (const [what, f] of /** @type {[string, any][]} */ ([["near", hill(12, "grass_block", "dirt", -30).f], ["bricks", hill(58, "brick_block", "brick_block").f], ["cobble", hill(58, "cobblestone", "smooth_stone").f], ["another add-on's", hill(58, "otheraddo:dirt", "otheraddo:dirt").f]])) {
        const film = open(f), E = startEnlarge(film, f.h, W, H); while (moreTables(E)); run(hillSteps(E));
        if (what !== "near") assert.ok(E.hills === null, what); else for (let k = 0; k < E.hills?.t.length; k++) assert.ok(E.hills.t[k] === 0 || Math.abs(E.hills.t[k]) > 38);
        const a = enlarge(film, f.h, W, H).frame.rec, b = bySquares(film, f.h).rec; if (what === "near") continue; assert.ok(a.sid.every((/** @type {number} */ v, /** @type {number} */ k) => v === b.sid[k] && a.light[k] === b.light[k]), what); assert.equal(a.surfaces.length, film.rec.surfaces.length);
    }
});

test("hills: a hill of bare dirt, whose tops the shot never saw, has no face made of nothing", () => {
    for (const pitch of [-12, -4]) {
        const { f } = hill(58, "dirt", "dirt", pitch), film = open(f), R = enlarge(film, f.h, W, H).frame.rec, met = film.rec.surfaces.length; assert.ok(R.surfaces.length > met);
        for (const s of R.surfaces.slice(met)) assert.deepEqual([s.kind, s.type], [2, "minecraft:dirt"], `${pitch}: a face made of nothing`);
    }
});

test("hills: far from the world's middle a hill is the same hill", () => {
    const { f } = hill(), film = open(f), by = [3000000, 0, -4100000], h = { ...f.h, eye: f.h.eye.map((/** @type {number} */ v, /** @type {number} */ n) => v + by[n]) };
    const moved = { ...film, rec: { ...film.rec, surfaces: film.rec.surfaces.map((/** @type {any} */ s) => (s.kind === 2 ? { ...s, plane: s.plane + by[s.dir < 2 ? 1 : s.dir < 4 ? 2 : 0] } : s)) } };
    const a = enlarge(film, f.h, W, H).frame.rec, b = enlarge(moved, h, W, H).frame.rec; let same = 0; assert.equal(b.surfaces.length, a.surfaces.length);
    for (let k = 0; k < W * H; k++) { const s = a.surfaces[a.sid[k]], q = b.surfaces[b.sid[k]]; if (s.kind === q.kind && s.type === q.type && s.dir === q.dir && (s.kind !== 2 || q.plane - s.plane === by[s.dir < 2 ? 1 : s.dir < 4 ? 2 : 0])) same++; } assert.ok(same > 0.999 * W * H, `${same}`);
});

test("hills: a ray that runs exactly along the edge between two blocks shows what is there, no face made of nothing", () => {
    const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), TINT);
    for (let z = -70; z <= 70; z++) for (let x = 58; x < 104; x++) { const y = 60 + Math.floor((x - 58) * 1.5 + 3 * Math.sin(z / 4)); w.fill(x, Math.max(50, y - 8), z, x, y - 1, z, "dirt"); w.set(x, y, z, "grass_block"); }
    const f = shot("edge", adapter, 3, { tod: 6000, yaw: -90, pitch: 0, reach: 108 }), film = open(f), h = { ...f.h, eye: [f.h.eye[0], f.h.eye[1], 1] };
    // the two middle columns of rays, their z set by hand: turned by degrees no ray's is exactly 0
    const seen = (/** @type {number} */ z, squares = false) => {
        const E = startEnlarge(film, h, W, H); while (moreTables(E)); if (!squares) run(hillSteps(E)); for (const i of [119, 120]) E.rays.X[3 * i + 2] = z; for (let j = 0; j < H; j++) E.rays.Y[3 * j + 2] = 0; enlargeRows(E, 0, H);
        return Array.from({ length: 2 * H }, (_, n) => { const s = E.out.rec.surfaces[E.out.rec.sid[(n >> 1) * W + 119 + (n & 1)]]; return `${s.kind} ${s.type} ${s.dir} ${s.plane}`; });
    };
    const exact = seen(0), beside = [seen(1e-9), seen(-1e-9), seen(0, true)], lost = exact.filter((v, n) => beside.every((b) => b[n] !== v)); assert.ok(beside[0].some((v, n) => v !== beside[2][n]), "a hill's faces are in it");
    assert.deepEqual(lost, []);
});

test("hills: the columns are found in small steps: a few rows, or less than 200 KB of tables", () => {
    const { f } = hill(), E = startEnlarge(open(f), f.h, W, H); while (moreTables(E)); let n = 0; for (const _ of hillSteps(E)) n++; assert.ok(n >= 12, `${n}`); assert.ok(E.hills !== null);
});

// ── haze ──
test("air: the haze begins at 76 blocks and is whole at 112, as measured; where the photo's reach ends sooner it closes over the last blocks only", () => {
    const far = { fog0: 76, fog1: 112, reach: Infinity, closing: 0.05 }; for (const [t, s] of [[40, 0], [76, 0], [85, 0.25], [94, 0.5], [103, 0.75], [112, 1], [140, 1]]) assert.ok(Math.abs(air.fogShare(far, t) - s) < 1e-9, `${t}`);
    for (const reach of [92, 102.9, 108]) {
        const A = { fog0: 76, fog1: 112, reach, closing: Math.max(0.05, 1 / (reach - 76)) }; assert.equal(air.fogShare(A, reach), 1, "no edge where the photo ends"); assert.equal(air.fogShare(A, 70), 0); let last = 0;
        for (let t = 76; t <= reach; t += 0.5) { const s = air.fogShare(A, t); assert.ok(s >= last && s >= air.fogShare(far, t) && s - last < 0.04, `${t}`); last = s; }
    }
    assert.equal(air.fogShare({ fog0: 76, fog1: 112, reach: 108, closing: 0.05 }, 95), air.fogShare(far, 95), "farther in it is the game's");
    // and the picture asks it: the reach is the film's own
    const { f } = hill(), P = prepared(f, air); assert.deepEqual([P.state.fog0, P.state.fog1, P.state.reach, P.state.closing], [76, 112, 108, 0.05]);
    // a reach only a little past the haze's start: it closes sooner, but begins with nothing
    const near = prepared(hill(58, "grass_block", "dirt", -12, 92).f, air).state; assert.equal(near.reach, 92); assert.ok(air.fogShare(near, 76.1) < 0.01, `${air.fogShare(near, 76.1)}`); assert.equal(air.fogShare(near, 92), 1);
});

// ── codes ──
const labs = (/** @type {number} */ c) => { const q = codeRgb(c); return labOf(q[0], q[1], q[2]); }, away = (/** @type {number[]} */ a, /** @type {number[]} */ b) => Math.hypot(2 * (a[0] - b[0]), a[1] - b[1], a[2] - b[2]);
test("palette: a hillside that slides from brown to haze changes its code seldom and never strays: light and dark count double", () => {
    let calm = 0, plain = 0, n = 0;
    for (let j = 0; j < 8; j++) {
        let before = codeOf([0.3, 0.25, 0.17]), last = before; const over = before;
        for (let i = 0; i < 400; i++) {
            const s = i / 400, w = 0.008 * Math.sin(i * 2.4 + j), c = [0.3 + 0.37 * s + w, 0.25 + 0.57 * s + w, 0.17 + 0.82 * s + w], code = calmCode(c, before, over), near = codeOf(c); n++;
            if (code !== before) calm++; if (near !== last) plain++; before = code; last = near;
            const L = labOf(c[0] * 255, c[1] * 255, c[2] * 255); assert.ok(away(labs(code), L) < Math.max(4.5, away(labs(near), L)) + 0.8, `${i}: ${away(labs(code), L)}`);
        }
    }
    assert.ok(calm < 0.5 * plain, `${calm} changes of ${n}, by the nearest code ${plain}`);
});
test("palette: a calm code gives way at once where the light changes: a dark side beside a lit one, a neighbour of another colour", () => {
    const lit = [0.5, 0.42, 0.33], dark = [0.4, 0.33, 0.26], sky = codeOf([0.5, 0.7, 1]), a = calmCode(lit, sky, sky); assert.notEqual(a, sky); assert.notEqual(calmCode(dark, a, a), a); assert.equal(calmCode(lit, a, sky), a); assert.equal(calmCode(lit, sky, a), a, "of the two before it the nearer");
    // 1.5 of light is nothing, 3 of light is a step; 3 of hue is not
    const grey = codeOf([0.5, 0.5, 0.5]), at = labs(grey), rgb = (/** @type {number} */ d) => { const v = codeRgb(grey)[0] / 255 + d; return [v, v, v]; };
    for (const [d, keeps] of /** @type {[number, boolean][]} */ ([[0.01, true], [0.05, false]])) { const L = labOf(...(/** @type {[number, number, number]} */ (rgb(d).map((v) => v * 255)))); assert.equal(calmCode(rgb(d), grey, grey) === grey, keeps, `${2 * Math.abs(L[0] - at[0])}`); }
});
test("palette: by night a hill's light and dark sides stay two tones, though they lie closer together than a calm code reaches by day", () => {
    // the lit and the dark side of far earth at three depths of night
    for (const k of [0.11, 0.09, 0.075]) { const lit = [0.75 * k, 0.6 * k, 0.55 * k], dark = [0.55 * k, 0.44 * k, 0.4 * k], a = codeOf(lit), b = calmCode(dark, a, a); assert.notEqual(b, a, `${k}: ${codeRgb(a)}`); assert.equal(calmCode(dark, b, b), b); assert.ok(labs(b)[0] < labs(a)[0]); }
});
const prepared = (/** @type {any} */ f, /** @type {any} */ sky) => { const film = open(f), e = enlarge(film, f.h, W, H), P = preparePicture(e.frame, e.header, { surfaces: { ...patterns }, air: { ...sky } }, { ground: frameGround(film, f.h), air: /** @type {any} */ (settingOf(f.h.set)).air }); while (moreSoft(P)); return P; };
test("air: only far land takes calm codes: near ground, the sky and every pixel of another kind have their nearest", () => {
    const { f } = hill(), P = prepared(f, air), codes = new Uint16Array(W * H), out = [0, 0, 0]; let near = 0; picturePixels(P, codes, 0, codes.length); softPixels(P, codes, 0, codes.length);
    for (let k = 0; k < codes.length; k += 7) { P.t = 0; picturePixel(P, k % W, (k / W) | 0, out); if (P.t >= P.soft.from) continue; near++; assert.equal(codes[k], codeOf(out), `${k}: ${P.t} blocks`); } assert.ok(near > 1500, `${near}`);
});

// ── the outline ──
test("picture: a far hill's outline takes its share of the sky beside it; the sky stays the sky's", () => {
    const { f } = hill(), P = prepared(f, air), codes = new Uint16Array(W * H), raw = [0, 0, 0], sky = [0, 0, 0], got = new Map(); picturePixels(P, codes, 0, codes.length); const before = codes.slice();
    P.air = { ...P.air, code: (/** @type {any} */ _, /** @type {number[]} */ c, /** @type {number} */ i, /** @type {number} */ j) => { got.set(j * W + i, c.slice()); return 0; } }; softPixels(P, codes, 0, codes.length); let n = 0, bluer = 0;
    for (let k = W; k < W * (H - 1); k++) {
        const s = P.words[k] >>> 30 === 0; if (s) { assert.equal(codes[k], before[k]); continue; } if (P.words[k - W] >>> 30 !== 0 || !got.has(k) || k % W === 0 || k % W === W - 1) continue;
        picturePixel(P, k % W, (k / W) | 0, raw); picturePixel(P, k % W, ((k / W) | 0) - 1, sky); const c = got.get(k); n++; const d = (/** @type {number[]} */ a, /** @type {number[]} */ b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); if (d(c, sky) < d(raw, sky) - 0.01) bluer++;
    }
    assert.ok(n > 100 && bluer > 0.9 * n, `${bluer} of ${n}`);
});
test("night: a hill that ends in the sky from within the haze keeps its own green: one plane holds steps of the whole hill, and they lit up far inside it", () => {
    const { f } = hill(62), P = prepared(f, PROCESSES.night.air); let rim = 0; run(/** @type {any} */ (PROCESSES.night).ahead(P));
    for (let k = W; k < W * H; k++) if (P.words[k] >>> 30 === 2 && P.words[k - W] >>> 30 === 0) rim++; assert.ok(rim > 100, `${rim}`); assert.ok(P.state.sides.every((/** @type {number} */ v) => v === 0));
    // near by the rule holds: a chimney keeps clear of the sky's green
    const near = prepared(hill(14, "grass_block", "dirt", -30).f, PROCESSES.night.air); run(/** @type {any} */ (PROCESSES.night).ahead(near)); assert.ok(near.state.sides.some((/** @type {number} */ v) => v !== 0));
});

test("edges: a stair's and a slab's faces are tried by the half square seen, so every riser of a roof is as high as it is, not two and four pixels in turn", () => {
    const { f } = hill(), film = open(f), { w, h, vfov, eye, yaw, pitch } = f.h, N = 8, from = Math.ceil(eye[1]), away = 14;
    /** Which riser of a roof over the eye a ray meets, each half a block high and half a block behind the one below; -1: none. */
    const riser = (/** @type {any} */ d) => { for (let n = 0; n < N; n++) { const y = eye[1] + (d.y * (away + n / 2)) / d.z; if (y >= from + n / 2 && y < from + n / 2 + 0.5) return n; } return -1; };
    const risers = (/** @type {number} */ a, /** @type {number} */ b) => { const R = raysOf(rayCamera(basisFromRotation(yaw, pitch), a, b, vfov)); return Array.from({ length: a * b }, (_, k) => riser(rayInto(R, k % a, (k / a) | 0, { x: 0, y: 0, z: 1 }))); };
    const T = risers(W, H), sid = Uint16Array.from(risers(w, h), (n) => n + 1), sky = film.rec.surfaces.find((/** @type {any} */ s) => s.kind !== 2), one = film.rec.surfaces.find((/** @type {any} */ s) => s.kind === 2);
    /** The share of the roof's finer pixels that show the riser that is there. */
    const roof = (/** @type {string} */ type) => {
        const surfaces = [sky, ...Array.from({ length: N }, (_, n) => ({ ...one, type: `minecraft:${type}`, dir: 2, part: 0, plane: eye[2] + away + n / 2 }))];
        const E = startEnlarge({ ...film, rec: { ...film.rec, surfaces, sid, over: new Uint8Array(w * h) } }, f.h, W, H); while (moreTables(E)); enlargeRows(E, 0, H);
        let n = 0, m = 0; T.forEach((q, k) => { if (q < 0) return; n++; if (E.out.rec.sid[k] === q + 1) m++; }); assert.ok(n > 5000, `${n}`); return m / n;
    };
    for (const type of ["brick_stairs", "oak_slab"]) assert.ok(roof(type) > 0.99, `${type}: ${roof(type)}`);
    assert.ok(roof("oak_fence") < 0.95, `by the nearest pixel: ${roof("oak_fence")}`);
});
