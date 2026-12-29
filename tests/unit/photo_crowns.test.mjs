// Far crowns in 0.3.3's photo: the leaf blocks between the rays (core/photo/enlarge.js leafSteps, leafOf) and what the shot guessed of them (capture.js copySurface: a pixel off
// the half grid whose grid neighbours met one surface takes it unasked). The truth is the made-up world itself: every ray of the finer picture is walked through it.
// Choices these tests do not pin (measured or judged by eye beside the game; change one and look at the 22 poses): NEARER 1 (0 gives the same here), STEM beyond 3 and PROOF under 0.05, LOOK
// beyond 2 (2 to 12 give the same here), that earth beside a crown is cut by the squares while a roof keeps the nearest pixel (trees-far's hill line), that a ray which was not asked proves no cell
// empty for the layer's rim (it does for a guess: tested), the numbers of the steps (LOOKED, LEAF_LOOK, LEAF_FAR, GUESSES, SOUGHT, ROW_MOST, CROWN_WORK: only that a look is a step, a wall of
// leaves 65 to 75 and a row beside far leaves two).
import { test } from "node:test";
import assert from "node:assert/strict";
import { litWorld, run, shot } from "./photo_golden.mjs";
import { enlarge, enlargeRows, hillSteps, holeSteps, leafSteps, moreTables, rowParts, rowSteps, startEnlarge } from "../../src/behavior_pack/scripts/core/photo/enlarge.js";
import { openFilmSteps } from "../../src/behavior_pack/scripts/core/photo/film.js";
import { raysOf, rayInto } from "../../src/behavior_pack/scripts/core/photo/picture.js";
import { pointOn, createPoint } from "../../src/behavior_pack/scripts/core/photo/surface.js";
import { basisFromRotation, rayCamera } from "../../src/behavior_pack/scripts/core/raymath.js";

const W = 240, H = 180, TINT = Object.fromEntries([["grass_block", [0.573, 0.737, 0.345]], ["oak_leaves", [0.47, 0.74, 0.3]], ["birch_leaves", [0.5, 0.65, 0.33]], ["spruce_leaves", [0.38, 0.6, 0.38]]].map(([t, [red, green, blue]]) => [`minecraft:${t}`, { red, green, blue }]));
/** Own small random numbers, the same in every run. */
const random = (/** @type {number} */ seed) => { let s = seed | 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; };
/** A layer of a spruce: all within `r` of the trunk but the corners; of the narrowest, the four beside it. */
function ring(/** @type {any} */ w, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {number} */ r) {
    for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) if ((a !== 0 || b !== 0) && !(Math.abs(a) === r && Math.abs(b) === r)) w.set(x + a, y, z + b, "spruce_leaves");
}
/** The game's small spruce: a top leaf, a ring, a block of bare trunk, then `tiers` tiers, one block and `wide` blocks wide in turn. */
function spruce(/** @type {any} */ w, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {number} */ high, wide = 2, tiers = 5) {
    for (let n = 0; n < high; n++) w.set(x, y + n, z, "spruce_log");
    w.set(x, y + high, z, "spruce_leaves"); ring(w, x, y + high - 1, z, 1); for (let n = 3, r = 1; y + high - n > y + 1 && n < 3 + tiers; n++, r = r === 1 ? wide : 1) ring(w, x, y + high - n, z, r);
}
/** An oak or a birch: two layers of five by five with a corner gone here and there, three by three, a cross. */
function round(/** @type {any} */ w, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {() => number} */ r, /** @type {string} */ kind, /** @type {number} */ high) {
    for (let n = 0; n < high; n++) w.set(x, y + n, z, kind + "_log"); const y0 = y + high - 2, leaf = kind + "_leaves";
    for (let l = 0; l < 2; l++) for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) if ((a !== 0 || b !== 0) && !(Math.abs(a) === 2 && Math.abs(b) === 2 && r() < 0.5)) w.set(x + a, y0 + l, z + b, leaf);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if ((a !== 0 || b !== 0) && !(a !== 0 && b !== 0 && r() < 0.6)) w.set(x + a, y0 + 2, z + b, leaf);
    for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) w.set(x + a, y0 + 3, z + b, leaf);
}
/** A made-up scene over a lawn (or over what `build` lays, lawn: false), shot, and enlarged with every step and by the squares alone; and what stands there for every ray of the finer picture. */
function scene(/** @type {(w: any) => void} */ build, yaw = 0, pitch = -2, lawn = true) {
    const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), TINT); if (lawn) w.fill(-110, 62, -110, 110, 63, 110, "grass_block"); build(w);
    const f = shot("crowns", adapter, 3, { tod: 6000, yaw, pitch, reach: 108 }), film = /** @type {any} */ (run(openFilmSteps(f.px, f.h))), E = startEnlarge(film, f.h, W, H); while (moreTables(E)); run(holeSteps(E)); run(hillSteps(E)); enlargeRows(E, 0, H);
    return { w, h: f.h, film, T: truth(w, f.h), now: enlarge(film, f.h, W, H).frame, was: E.out };
}
/** Three rows of the game's trees, 40, 58 and 72 blocks away. */
const wood = (/** @type {number} */ seed, /** @type {number} */ yaw) => scene((w) => {
    const r = random(seed), a = (yaw * Math.PI) / 180, f = [-Math.sin(a), Math.cos(a)], s = [Math.cos(a), Math.sin(a)];
    for (const dist of [40, 58, 72]) for (let n = -3; n <= 3; n++) {
        const side = n * (7 + 3 * r()) + 2 * r(), far = dist + 5 * r() - 2, x = Math.round(f[0] * far - s[0] * side), z = Math.round(f[1] * far - s[1] * side), k = r();
        if (k < 0.4) spruce(w, x, 64, z, 7 + Math.floor(2 * r())); else round(w, x, 64, z, r, k < 0.7 ? "oak" : "birch", 5 + Math.floor(2 * r()));
    }
}, yaw);
/** What each ray of the finer picture meets in the world: its block, the side it comes in by and how far away; null: nothing. */
function truth(/** @type {any} */ w, /** @type {any} */ h) {
    const R = raysOf(rayCamera(basisFromRotation(h.yaw, h.pitch), W, H, h.vfov)), d = { x: 0, y: 0, z: 1 }, [ex, ey, ez] = h.eye;
    return Array.from({ length: W * H }, (_, k) => {
        rayInto(R, k % W, (k / W) | 0, d); const p = [Math.floor(ex), Math.floor(ey), Math.floor(ez)], v = [d.x, d.y, d.z], e = [ex, ey, ez], s = v.map(Math.sign), t = v.map((q, n) => (q === 0 ? Infinity : ((q > 0 ? p[n] + 1 : p[n]) - e[n]) / q)), dt = v.map((q) => Math.abs(1 / q));
        for (;;) { const n = t[0] < t[1] ? (t[0] < t[2] ? 0 : 2) : t[1] < t[2] ? 1 : 2; if (t[n] > 108) return null; p[n] += s[n]; const u = t[n]; t[n] += dt[n]; const type = w.get(p[0], p[1], p[2]); if (type !== undefined) return { cell: p.join(), dir: [s[0] > 0 ? 5 : 4, s[1] > 0 ? 1 : 0, s[2] > 0 ? 2 : 3][n], type, t: u }; }
    });
}
/** The same of an enlarged record: the block and the side of the surface a pixel was given. */
function shown(/** @type {any} */ frame, /** @type {any} */ h, /** @type {number} */ k) {
    const s = frame.rec.surfaces[frame.rec.sid[k]]; if (s.kind !== 2) return null; const d = rayInto(raysOf_(h), k % W, (k / W) | 0, { x: 0, y: 0, z: 1 }), a = s.dir < 2 ? 1 : s.dir < 4 ? 2 : 0, v = [d.x, d.y, d.z], t = (s.plane - h.eye[a]) / v[a], p = v.map((q, n) => Math.floor(h.eye[n] + q * t)); p[a] = Math.round(s.plane) - (s.dir === 0 || s.dir === 3 || s.dir === 4 ? 1 : 0);
    return { cell: p.join(), dir: s.dir, type: s.type };
}
/** @type {Map<any, any>} */ const RAYS = new Map(), raysOf_ = (/** @type {any} */ h) => { let r = RAYS.get(h); if (r === undefined) RAYS.set(h, r = raysOf(rayCamera(basisFromRotation(h.yaw, h.pitch), W, H, h.vfov))); return r; };
const leafy = (/** @type {any} */ q) => q !== null && q.type.endsWith("leaves");
/** Of a picture: how many pixels of a far leaf show none, how many show a leaf where none stands, how many show the very side that stands there; and how many far leaves there are. */
function tally(/** @type {ReturnType<typeof scene>} */ { h, T }, /** @type {any} */ frame, from = 36) {
    let missing = 0, extra = 0, right = 0, n = 0;
    T.forEach((q, k) => { const s = shown(frame, h, k); if (leafy(q) && /** @type {any} */ (q).t > from) { n++; if (!leafy(s)) missing++; else if (s?.cell === q?.cell && s?.dir === q?.dir) right++; } else if (leafy(s) && (q === null || q.t > from)) extra++; });
    return { missing, extra, right, n };
}

test("crowns: far away the finer picture shows the leaf blocks that stand there: fewer are missing than by the squares, a leaf stands where none is in a third of the places, more show the side that is seen", () => {
    const was = { missing: 0, extra: 0, right: 0, n: 0 }, now = { ...was };
    for (const [seed, yaw] of [[11, 0], [12, 21], [14, 35]]) {
        const S = wood(seed, yaw), a = tally(S, S.was), b = tally(S, S.now); for (const k of /** @type {const} */ (["missing", "extra", "right", "n"])) { was[k] += a[k]; now[k] += b[k]; }
        assert.ok(a.n > 2000 && b.missing < a.missing && b.extra < a.extra && b.right > a.right, `${yaw}: ${JSON.stringify(a)} by the squares, now ${JSON.stringify(b)}`);
        // the film's own table is left alone; a side made for a block is a leaf's, lit as its side is
        const met = S.film.rec.surfaces.length, made = S.now.rec.surfaces.slice(met); assert.ok(made.length > 8, `${made.length}`);
        for (const s of made) { assert.ok(s.type.endsWith("leaves") && s.plane === Math.round(s.plane), s.type); assert.equal(s.fc, [0, 3, 1, 1, 2, 2][s.dir]); }
        // and it has the light of the pixel it is taken from (here every leaf's is the one full light), no shade of corners nobody read
        const lit = new Set(); for (let k = 0; k < S.film.rec.sid.length; k++) if (S.film.rec.surfaces[S.film.rec.sid[k]].type?.endsWith("leaves")) lit.add(S.film.rec.light[k] & 255);
        let sides = 0; for (let k = 0; k < W * H; k++) if (S.now.rec.sid[k] >= met) { sides++; assert.ok(lit.has(S.now.rec.light[k]) && S.now.rec.light[k] !== 0, `${k}: ${S.now.rec.light[k]} of ${[...lit]}`); }
        assert.ok(lit.size === 1 && sides > 30, `${[...lit]} ${sides}`);
    }
    assert.ok(now.missing < 0.75 * was.missing && now.extra < 0.35 * was.extra, `${JSON.stringify(was)} by the squares, now ${JSON.stringify(now)}`);
    assert.ok(now.right > 0.925 * now.n && now.right > was.right + 0.035 * was.n, `${now.right} of ${now.n} show the side that stands there, by the squares ${was.right}`);
});

test("crowns: a block that was met is drawn whole: the side beside its front, and from below the underside of a layer behind its rim", () => {
    // a flat roof of leaves seen from below, at a slant: its front row was met, the cells behind it only here and there
    const S = scene((w) => w.fill(-6, 72, 40, 6, 72, 46, "oak_leaves"), 25, -8), under = (/** @type {any} */ frame) => { let n = 0, m = 0; S.T.forEach((q, k) => { if (!leafy(q) || q?.dir !== 1) return; n++; const s = shown(frame, S.h, k); if (leafy(s) && s?.dir === 1) m++; }); return [m, n]; };
    const [now, n] = under(S.now), [was] = under(S.was); assert.ok(n > 150, `${n}`); assert.ok(now > 0.93 * n && now > was + 0.05 * n, `${now} of ${n} pixels of the underside are, by the squares ${was}`);
    // the sides: a block of leaves up in the sky beside the view's middle, its side toward the eye seen from its edge
    const C = scene((w) => w.fill(12, 74, 50, 18, 80, 53, "birch_leaves"), 0, -10), side = (/** @type {any} */ frame) => { let n = 0, m = 0; C.T.forEach((q, k) => { if (!leafy(q) || /** @type {any} */ (q).dir < 4) return; n++; const s = shown(frame, C.h, k); if (leafy(s) && s?.dir === q?.dir) m++; }); return [m, n]; };
    const [west, all] = side(C.now); assert.ok(all > 40 && west > 0.8 * all && west >= side(C.was)[0], `${west} of ${all} pixels of the side, by the squares ${side(C.was)[0]}`);
    // the price: past the roof's far edge the underside goes on for a pixel (a layer is taken to go on behind its rim), far less than what was missing of it
    for (const X of [S, C]) { const a = tally(X, X.was), b = tally(X, X.now); assert.ok(b.missing <= a.missing && b.missing + b.extra < 0.7 * (a.missing + a.extra) && b.extra < 0.05 * b.n, `${JSON.stringify(a)} by the squares, now ${JSON.stringify(b)}`); }
});

/** By pixel of the shot whether its leaf is a guess: a block that stands nowhere. */
function guesses(/** @type {ReturnType<typeof scene>} */ { w, h, film }) {
    const rec = film.rec, rays = raysOf(rayCamera(basisFromRotation(h.yaw, h.pitch), h.w, h.h, h.vfov)), o = { x: h.eye[0], y: h.eye[1], z: h.eye[2] }, p = createPoint(), d = { x: 0, y: 0, z: 1 }; let n = 0;
    for (let k = 0; k < h.w * h.h; k++) { const s = rec.surfaces[rec.sid[k]]; if (s.kind === 2 && s.type.endsWith("leaves") && pointOn(s, o, rayInto(rays, k % h.w, (k / h.w) | 0, d), 1, p, null) && w.get(p.cx, p.cy, p.cz) === undefined) n++; }
    return n;
}
/** How many leaf pixels of the shot were not asked (off the half grid, between grid pixels of one surface) and lie in a block that none of those grid pixels met. */
function alone(/** @type {ReturnType<typeof scene>} */ { h, film }) {
    const rec = film.rec, w = h.w, rays = raysOf(rayCamera(basisFromRotation(h.yaw, h.pitch), w, h.h, h.vfov)), o = { x: h.eye[0], y: h.eye[1], z: h.eye[2] }, p = createPoint(), d = { x: 0, y: 0, z: 1 }; let n = 0;
    const cell = (/** @type {number} */ k) => (pointOn(rec.surfaces[rec.sid[k]], o, rayInto(rays, k % w, (k / w) | 0, d), 1, p, null) ? `${p.cx},${p.cy},${p.cz}` : "");
    for (let j = 1; j < h.h - 1; j++) for (let i = 1; i < w - 1; i++) {
        const k = j * w + i, s = rec.surfaces[rec.sid[k]], a = i & 1, b = (j & 1) * w; if (s.kind !== 2 || !s.type.endsWith("leaves") || (a === 0 && b === 0)) continue;
        const grid = a !== 0 && b !== 0 ? [k - a - b, k + a - b, k - a + b, k + a + b] : [k - a - b, k + a + b]; if (grid.every((q) => rec.sid[q] === rec.sid[k]) && grid.every((q) => cell(q) !== cell(k))) n++;
    }
    return n;
}
test("crowns: a spruce's narrow tier that the shot guessed over stands narrow again, about its trunk, and the bare trunk under its top shows", () => {
    // 64 blocks away a tier is hardly more than a pixel high: the narrow ones fall between two rows of the half grid, and the shot fills them with the wide tiers' sides
    for (const [x, z, yaw, least] of [[-3, 64, 0, 0.45], [-16, 62, 20, 0.2], [-25, 59, 20, 0.2]]) {
        const S = scene((w) => spruce(w, x, 64, z, 8), yaw), a = tally(S, S.was), b = tally(S, S.now); assert.ok(guesses(S) > 3, `${guesses(S)} guesses in the film`);
        assert.ok(a.extra > 8, `${yaw}: by the squares the tiers run together: ${JSON.stringify(a)}`); assert.ok(b.extra <= least * a.extra && b.missing <= a.missing, `${x}, ${z}: ${JSON.stringify(a)} by the squares, now ${JSON.stringify(b)}`);
    }
    // a taller one with tiers three blocks wide, off to the side: the tier set in a guess's place has no block where a ray that was asked went through
    const T = scene((w) => spruce(w, -44, 64, 57, 10, 3, 6), 35), was = tally(T, T.was), now = tally(T, T.now); assert.ok(was.extra > 20 && now.extra <= 0.6 * was.extra && now.missing <= 0.5 * was.missing, `${JSON.stringify(was)} by the squares, now ${JSON.stringify(now)}`);
    // a big one with tiers four blocks wide, 44 blocks away: a guess that is found out there has leaves of its own tier beside it, and what stands behind is looked for farther along its row
    // (LOOK: with the pixel beside it alone 10 pixels of leaf where none stands, for 3)
    const B = scene((w) => spruce(w, 10, 64, 44, 12, 4, 8), 10), big = tally(B, B.now); assert.ok(big.n > 1000 && big.extra <= 5 && big.missing < 0.6 * tally(B, B.was).missing, `${JSON.stringify(tally(B, B.was))} by the squares, now ${JSON.stringify(big)}`);
    // straight ahead: every narrow tier is whole again, and so is the trunk between the top ring and the first tier
    const S = scene((w) => spruce(w, -3, 64, 64, 8)), b = tally(S, S.now); assert.equal(b.missing, 0, JSON.stringify(b));
    const bark = (/** @type {any} */ frame) => { let n = 0, m = 0; S.T.forEach((q, k) => { if (q === null || !q.type.endsWith("log") || !q.cell.endsWith(",70,64")) return; n++; if (shown(frame, S.h, k)?.type.endsWith("log")) m++; }); return [m, n]; };
    const [stem, n] = bark(S.now); assert.ok(n >= 4 && stem >= n - 1 && stem > bark(S.was)[0], `${stem} of ${n} pixels of the bare trunk, by the squares ${bark(S.was)[0]}`);
});

test("crowns: a guess no ray speaks against stays: a far wall of leaves and a far hedge of spruce keep whole", () => {
    for (const type of ["oak_leaves", "spruce_leaves"]) for (const yaw of [0, 20]) {
        const S = scene((w) => { w.fill(-14, 64, 68, 14, 71, 70, type); w.fill(0, 64, 67, 0, 66, 67, "spruce_log"); }, yaw), a = tally(S, S.was), b = tally(S, S.now);
        // the film is full of pixels the shot did not ask, in blocks of their own: every one of them is there
        assert.ok(a.n > 1000 && alone(S) > 100 && guesses(S) === 0, `${a.n} ${alone(S)} ${guesses(S)}`);
        assert.ok(b.missing <= a.missing && b.missing < 0.01 * b.n, `${type}, ${yaw}: ${JSON.stringify(a)} by the squares, now ${JSON.stringify(b)}`);
    }
});

test("crowns: from about 33 blocks on, and never a leaf with holes: nearer the crown is the squares' and the holes'", () => {
    const state = (/** @type {number} */ z, vfov = 60) => { const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), TINT); w.fill(-4, 63, z, 4, 69, z + 1, "oak_leaves"); const f = shot("crown", adapter, 3, { tod: 6000, yaw: 0, pitch: 0, reach: 96 }), E = startEnlarge(run(openFilmSteps(f.px, f.h)), { ...f.h, vfov }, W, H); while (moreTables(E)); run(holeSteps(E)); run(leafSteps(E)); return E; };
    for (const z of [12, 24, 31]) assert.equal(state(z).leaves, null, `${z}`);
    for (const z of [35, 60]) { const E = state(z), L = /** @type {any} */ (E.leaves); assert.notEqual(L, null, `${z}`); let n = 0; for (let k = 0; k < L.t.length; k++) if (L.t[k] > 0) { n++; assert.ok(L.t[k] > 32 && (E.holes === null || E.holes.near[k] === 0), `${z}: ${k}`); } assert.ok(n > 50, `${n}`); }
    // at twice the zoom a pixel is half as wide: twice as far
    assert.equal(state(60, 32.2).leaves, null);
});

test("crowns: finding the cells takes a few steps, each short; none without leaves, and the look through a shot with leaves is a step of its own", () => {
    const steps = (/** @type {any} */ S) => { const E = startEnlarge(S.film, S.h, W, H); while (moreTables(E)); run(holeSteps(E)); let n = 0, longest = 0; for (let g = leafSteps(E), t = performance.now(); ; n++) { const q = g.next(), now = performance.now(); longest = Math.max(longest, now - t); t = now; if (q.done) break; } return { n, longest, L: /** @type {any} */ (E.leaves) }; };
    const none = steps(scene((w) => w.fill(-5, 64, 40, 5, 70, 40, "stone"))); assert.deepEqual([none.n, none.L], [0, null]);
    // near leaves alone, the picture full of them: the holes' pixels are passed over and no state is left. One step, the look itself: without it that ran on into the first row of the enlargement, and
    // that step was the longest of a development (0.72 ms for 0.48 in a picture without one far leaf)
    const near = steps(scene((w) => w.fill(-30, 50, 12, 30, 90, 13, "oak_leaves"))); assert.deepEqual([near.n, near.L], [1, null]);
    // far leaves over half the picture, a flat wall of them (every other pixel a guess): a step for every 14,000 pixels of the shot passed, a leaf that is looked at counting as 9 and a far one as 17, for
    // every 512 leaves put in their cells and every 32 guesses asked, none long
    const full = steps(scene((w) => w.fill(-60, 30, 50, 60, 110, 51, "oak_leaves"))); assert.ok(full.L !== null && full.n >= 65 && full.n <= 75, `${full.n}`);   // (69; 62 if the look through its 6,000 far leaves were one step)
    const few = steps(wood(11, 0)), tiers = steps(scene((w) => spruce(w, -3, 64, 64, 8)));
    assert.ok(few.L !== null && few.n >= 2 && few.n <= 12 && tiers.L !== null && tiers.L.swap !== null && tiers.n >= 2 && tiers.n <= 10, `${few.n} ${tiers.n}`); assert.ok(Math.max(full.longest, few.longest, tiers.longest) < 10, `${full.longest} ${few.longest} ${tiers.longest}`);   // (well under 1 ms measured; 10: the machine's own pauses)
});

test("crowns: a row of the finer picture beside far leaves is enlarged in two steps, a negative's only beside many; the parts give the picture the whole rows give", () => {
    const S = wood(11, 0), state = (/** @type {number} */ w, /** @type {number} */ h) => { const E = startEnlarge(S.film, S.h, w, h); while (moreTables(E)); run(holeSteps(E)); run(hillSteps(E)); run(leafSteps(E)); return E; };
    const E = state(W, H), L = /** @type {any} */ (E.leaves), far = (/** @type {any} */ E, /** @type {number} */ J) => { const lo = E.lines.lo[J], hi = E.lines.hi[J]; return E.leaves.rows[lo] + (hi !== lo ? E.leaves.rows[hi] : 0); };
    // the far leaves are counted by row of the shot: all of them
    let all = 0; for (let k = 0; k < L.t.length; k++) if (L.t[k] > 0) all++; assert.equal(L.rows.reduce((/** @type {number} */ a, /** @type {number} */ b) => a + b, 0), all); assert.ok(all > 500, `${all}`);
    let two = 0; for (let J = 0; J < H; J++) { const n = rowParts(E, J); assert.equal(n, far(E, J) === 0 ? 1 : 2, `row ${J}: ${far(E, J)} far leaves, ${n} steps`); if (n === 2) two++; } assert.ok(two >= 20 && two <= 40, `${two}`);
    // a development's steps (rowSteps): a row a step, a row that is cut a step a half. After the first half the other is untouched, after the second the row is the whole picture's
    const whole = state(W, H); enlargeRows(whole, 0, H);
    const halved = Array.from({ length: H }, (_, J) => J).find((J) => rowParts(E, J) === 2 && whole.out.words.subarray(J * W + W / 2, (J + 1) * W).some((/** @type {number} */ v) => v !== 0)) ?? -1; assert.ok(halved > 0, `${halved}`);
    let steps = 0, at = 0; for (let J = 0; J < halved; J++) at += rowParts(E, J);
    for (const _ of rowSteps(E)) {
        steps++; if (steps !== at + 1 && steps !== at + 2) continue; const row = (/** @type {any} */ X, /** @type {number} */ from, /** @type {number} */ to) => X.out.words.slice(halved * W + from, halved * W + to);
        assert.deepEqual(row(E, 0, W / 2), row(whole, 0, W / 2)); if (steps === at + 1) assert.ok(row(E, W / 2, W).every((/** @type {number} */ v) => v === 0), "the second half before its step"); else assert.deepEqual(row(E, W / 2, W), row(whole, W / 2, W));
    }
    assert.equal(steps, H + two);
    for (const key of ["sid", "over", "light", "ends"]) assert.deepEqual(E.out.rec[key], whole.out.rec[key], key); assert.deepEqual(E.out.words, whole.out.words); assert.deepEqual(E.edge, whole.edge); assert.deepEqual(E.out.rec.surfaces, whole.out.rec.surfaces);
    // a negative's row is two thirds as long: one step up to 105 far leaves beside it, and never a third
    const N = state(160, 120); let most = 0, cut = 0; for (let J = 0; J < 120; J++) { const n = rowParts(N, J), r = far(N, J); most = Math.max(most, r); assert.equal(n, r > 105 ? 2 : 1, `row ${J}: ${r} far leaves, ${n} steps`); if (n === 2) cut++; } assert.ok(most > 105 && cut >= 2 && cut <= 20, `${most} ${cut}`);
    // without far leaves nothing is cut
    const plain = scene((w) => w.fill(-5, 64, 40, 5, 70, 40, "stone")), P = startEnlarge(plain.film, plain.h, W, H); while (moreTables(P)); run(holeSteps(P)); run(hillSteps(P)); run(leafSteps(P)); for (let J = 0; J < H; J++) assert.equal(rowParts(P, J), 1);
});

/** A house: plank walls under two courses of stairs (whole blocks in this world; the enlargement takes a stair's face by its half squares, as it does the game's). */
function house(/** @type {any} */ w, /** @type {number} */ x, /** @type {number} */ z, /** @type {number} */ wide, high = 2) { w.fill(x - wide, 64, z - 2, x + wide, 63 + high, z + 2, "oak_planks"); for (let n = 0; n <= 1; n++) w.fill(x - wide - 1 + n, 64 + high + n, z - 3, x + wide + 1 - n, 64 + high + n, z + 3, "oak_stairs"); }
test("crowns: beside a far crown the haze wins over the crown alone: a roof, a wall and a trunk keep every pixel the squares give them", () => {
    const kind = (/** @type {any} */ q) => (q === null ? "none" : q.type.endsWith("leaves") ? "leaf" : q.type.endsWith("_log") ? "trunk" : q.type.endsWith("grass_block") ? "earth" : "built");
    for (const [yaw, pitch] of [[0, 2], [45, 2]]) {
        // houses and trees 44 to 84 blocks away, seen a little from above: what stands under the horizon stands before the haze, and beside a crown that counts as the sky does
        const S = scene((w) => {
            const a = (yaw * Math.PI) / 180, f = [-Math.sin(a), Math.cos(a)], s = [Math.cos(a), Math.sin(a)], r = random(3), at = (/** @type {number} */ far, /** @type {number} */ side) => [Math.round(f[0] * far - s[0] * side), Math.round(f[1] * far - s[1] * side)];
            for (const [far, side] of [[55, -22], [58, -6], [60, 10], [56, 26], [66, -30], [70, 18]]) { const [x, z] = at(far, side); house(w, x, z, 2 + Math.floor(2 * r())); }
            for (const [far, side] of [[50, -14], [57, 2], [63, 18], [72, -18], [76, -2], [80, 12], [84, 28], [78, -34], [47, 30], [44, -30], [59, -12], [61, 4], [57, 20]]) { const [x, z] = at(far, side); round(w, x, 64, z, r, r() < 0.5 ? "oak" : "birch", 4 + Math.floor(2 * r())); }
        }, yaw, pitch);
        let hazy = 0; for (let k = 0; k < S.film.rec.sid.length; k++) if (S.film.rec.surfaces[S.film.rec.sid[k]].kind === 1) hazy++;
        let all = 0, kept = 0, lost = 0; S.T.forEach((q, k) => { const a = kind(q); if (a !== "built" && a !== "trunk") return; all++; if (kind(shown(S.was, S.h, k)) !== a) return; kept++; if (shown(S.now, S.h, k) === null) lost++; });
        assert.ok(hazy > 150 && all > 1000 && kept > 0.85 * all, `${yaw}: ${hazy} pixels of haze in the shot, ${all} of houses and trunks, ${kept} of them right by the squares`);
        // (with the haze winning over everything, a dozen of them were sky: a notch under a roof's corner, a trunk cut from its crown)
        assert.equal(lost, 0, `${yaw}: ${lost} pixels of a house or a trunk that the squares show are sky or haze beside a crown`);
        const a = tally(S, S.was), b = tally(S, S.now); assert.ok(b.missing < a.missing && b.extra < a.extra && b.right > a.right, `${yaw}: ${JSON.stringify(a)} by the squares, now ${JSON.stringify(b)}`);
    }
    // before the true sky nothing holds a pixel no square of it was met at, with the tree or without: taller houses seen from below, their roofs over the horizon
    for (const yaw of [35, 80]) {
        const S = scene((w) => {
            const a = (yaw * Math.PI) / 180, f = [-Math.sin(a), Math.cos(a)], s = [Math.cos(a), Math.sin(a)], r = random(3), at = (/** @type {number} */ far, /** @type {number} */ side) => [Math.round(f[0] * far - s[0] * side), Math.round(f[1] * far - s[1] * side)];
            for (const [far, side] of [[55, -22], [58, -6], [60, 10], [56, 26], [66, -30], [70, 18]]) { const [x, z] = at(far, side); house(w, x, z, 2 + Math.floor(2 * r()), 5); }
            for (const [far, side] of [[50, -14], [57, 2], [63, 18], [72, -18], [76, -2], [80, 12], [84, 28], [78, -34], [47, 30], [44, -30], [59, -12], [61, 4], [57, 20]]) { const [x, z] = at(far, side); round(w, x, 64, z, r, r() < 0.5 ? "oak" : "birch", 4 + Math.floor(2 * r())); }
        }, yaw, -3);
        let built = 0, grown = 0; S.T.forEach((q, k) => { if (kind(q) === "built") built++; const s = shown(S.now, S.h, k); if (shown(S.was, S.h, k) === null && s !== null && kind(s) === "built") grown++; });
        // (one or two the squares give to the haze the nearest pixel met, though the ray meets a roof's square; were the haze's rule the sky's too: 9 and 13)
        assert.ok(built > 1500 && grown <= 3, `${yaw}: ${grown} pixels of ${built} are a house's that are sky or haze by the squares`);
    }
});

test("crowns: from above and from below a layer goes on behind its rim, but not into a cell a ray went through: no more leaves where none stand than by the squares from above, a few under the far edge from below", () => {
    // trees in a valley 35 blocks under the eye: the crowns' tops and the ground behind their far rims
    for (const [pitch, most] of [[20, 1], [12, 1]]) {
        const S = scene((w) => {
            w.fill(-110, 28, -110, 110, 29, 110, "grass_block"); const r = random(5);
            for (const dist of [40, 52, 64, 78]) for (let n = -3; n <= 3; n++) { const side = n * (8 + 3 * r()) + 2 * r(), far = dist + 5 * r() - 2, x = Math.round(-side), z = Math.round(far), k = r(); if (k < 0.3) spruce(w, x, 30, z, 7 + Math.floor(2 * r())); else round(w, x, 30, z, r, k < 0.7 ? "oak" : "birch", 5 + Math.floor(2 * r())); }
        }, 0, pitch, false), a = tally(S, S.was), b = tally(S, S.now);
        // (without the proof 334 and 356 for the squares' 293 and 304)
        assert.ok(a.n > 4000 && b.missing < 0.65 * a.missing && b.extra <= most * a.extra && b.right > a.right + 0.05 * a.n, `pitch ${pitch}: ${JSON.stringify(a)} by the squares, now ${JSON.stringify(b)}`);
    }
    // trees on pillars 16 to 18 blocks over the eye: the crowns' undersides. Behind the far edge a row a pixel or two thick is the price that is left: no ray goes through those cells
    const S = scene((w) => {
        const r = random(9), a = (20 * Math.PI) / 180, f = [-Math.sin(a), Math.cos(a)], s = [Math.cos(a), Math.sin(a)];
        for (const dist of [42, 55, 70]) for (let n = -3; n <= 3; n++) { const side = n * (8 + 3 * r()), far = dist + 4 * r(), x = Math.round(f[0] * far - s[0] * side), z = Math.round(f[1] * far - s[1] * side), y = 80 + Math.floor(3 * r()), k = r(); w.fill(x - 1, y - 12, z - 1, x + 1, y - 1, z + 1, "stone"); if (k < 0.3) spruce(w, x, y, z, 8); else round(w, x, y, z, r, k < 0.7 ? "oak" : "birch", 6); }
    }, 20, -15), a = tally(S, S.was), b = tally(S, S.now);
    assert.ok(a.n > 3000 && b.missing < 0.45 * a.missing && b.extra < 0.025 * b.n && b.extra + b.missing < 0.55 * (a.extra + a.missing), `from below: ${JSON.stringify(a)} by the squares, now ${JSON.stringify(b)}`);
});

test("crowns: a far crown before a far hill: each is where it stands, the hill's steps as without the tree", () => {
    const slope = (/** @type {any} */ w) => { for (let x = -60; x <= 60; x++) for (let z = 70; z < 100; z++) { const y = 62 + Math.floor((z - 70) * 1.2 + 2 * Math.sin(x / 5)); w.fill(x, 60, z, x, y - 1, z, "dirt"); w.set(x, y, z, "grass_block"); } };
    for (const yaw of [0, 20]) {
        const S = scene((w) => { slope(w); for (const x of [-20, -8, 5, 17]) round(w, x, 64, 60 + (x & 3), random(x + 40), "oak", 6); }, yaw, -6), a = tally(S, S.was), b = tally(S, S.now);
        assert.ok(a.n > 400 && b.missing < a.missing && b.extra <= a.extra && b.right > a.right, `${yaw}: ${JSON.stringify(a)} by the squares, now ${JSON.stringify(b)}`);
        const earth = (/** @type {any} */ frame) => { let n = 0, m = 0; S.T.forEach((q, k) => { if (q === null || !/dirt|grass/.test(q.type) || q.t < 60) return; n++; const s = shown(frame, S.h, k); if (s !== null && s.cell === q.cell && s.dir === q.dir) m++; }); return [m, n]; };
        const [hill, all] = earth(S.now); assert.ok(all > 5000 && hill >= earth(S.was)[0] - 0.002 * all, `${yaw}: ${hill} of ${all} pixels of the hill, by the squares ${earth(S.was)[0]}`);
    }
});
