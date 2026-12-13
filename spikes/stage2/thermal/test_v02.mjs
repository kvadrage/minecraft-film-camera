// SPIKE v0.2 thermal: node checks of the pure placement (core targetsV2 / markV2) on the built scene BP.
//   node spikes/stage2/thermal/test_v02.mjs   (after build.sh)
import assert from "node:assert/strict";
const base = new URL("./.build/bp_scene/scripts/core/", import.meta.url);
const T = await import(new URL("thermal.js", base));
const { KNOBS } = await import(new URL("thermal_knobs.js", base));
const K = { ...KNOBS };
const rng = () => 0.5;
const eye = { x: 0.5, y: 1.62, z: 0.5 };
const cow = (z, x = 0.5) => ({ center: { x, y: 0.7, z }, extent: { x: 0.45, y: 0.7, z: 0.45 } });
const deg = (rad) => (rad * 180) / Math.PI;
const fmt = (m) => m && { m: +m.m.toFixed(3), size: +m.size.toFixed(3), occ: m.occluded, angDeg: +deg(m.size / m.m).toFixed(3) };
const rows = [];
// 1. a cow 10 north in clear sight: 2 aims on its surface, the v0.1 size, drawn where it is
{
    const box = cow(-9.5);
    const ts = T.targetsV2(box, eye, rng, K);
    assert.equal(ts.length, 2);
    const ms = ts.map((t) => T.markV2(eye, t, { hitT: Infinity, backT: Infinity }, true, K));
    for (const [i, m] of ms.entries()) { assert.ok(!m.occluded); assert.ok(Math.abs(m.m - ts[i].d) < 1e-9); assert.ok(Math.abs(m.size - T.markerSize(box)) < 1e-9 || m.size > T.markerSize(box)); }
    rows.push(["cow 10, clear", ms.map(fmt)]);
}
// 2. the same cow behind a 1-block wall at 6..7 (head-on): on the wall's near face − 0.15, same angular size
{
    const box = cow(-9.5);
    const ts = T.targetsV2(box, eye, rng, K);
    const ms = ts.map((t) => T.markV2(eye, t, { hitT: t.d * (5.5 / 10), backT: t.d - t.d * (6.5 / 10), cos: 1 }, true, K));
    for (const [i, m] of ms.entries()) {
        assert.ok(m.occluded);
        assert.ok(Math.abs(m.size / m.m - ts[i].ang) < 1e-9, "the angular size is kept");
    }
    rows.push(["cow 10 behind a wall at 5.5", ms.map(fmt)]);
}
// 3. an oblique wall (cos 0.5): pulled further toward the eye (the billboard stays in front of the face)
{
    const t = T.targetsV2(cow(-9.5), eye, rng, K)[0];
    const head = T.markV2(eye, t, { hitT: 5.5, backT: 3, cos: 1 }, true, K), obl = T.markV2(eye, t, { hitT: 5.5, backT: 3, cos: 0.5 }, true, K);
    assert.ok(obl.m < head.m);
    rows.push(["oblique 60° vs head-on", [fmt(head), fmt(obl)]]);
}
// 4. a cow 50 north: one blob, the minimum angle, drawn at projectMax (16)
{
    const t = T.targetsV2(cow(-49.5), eye, rng, K);
    assert.equal(t.length, 1);
    const m = T.markV2(eye, t[0], { hitT: Infinity, backT: Infinity }, true, K);
    assert.equal(m.m, K.projectMax);
    assert.ok(Math.abs(deg(m.size / m.m) - Math.max(K.minAngleDeg, deg((K.blobK * 1.4) / t[0].dc))) < 1e-6);
    rows.push(["cow 50, clear", [fmt(m)]]);
}
// 5. occluded beyond the x-ray range → hidden; a thick hill (span 7) → hidden; a sneaking player → hidden (notSneaking)
{
    const t30 = T.targetsV2(cow(-29.5), eye, rng, K)[0];
    assert.equal(T.markV2(eye, t30, { hitT: 20, backT: 5, cos: 1 }, true, K), null);
    const t22 = T.targetsV2(cow(-21.5), eye, rng, K)[0];
    assert.equal(T.markV2(eye, t22, { hitT: 13.5, backT: 0.6, cos: 1 }, true, K), null);
    assert.ok(T.markV2(eye, t22, { hitT: 19.5, backT: 0.6, cos: 1 }, true, K)?.occluded);
    assert.equal(T.xrayAllowed({ isPlayer: true, sneaking: true }, K), false);
    assert.equal(T.xrayAllowed({ isPlayer: true, sneaking: false }, K), true);
    assert.equal(T.xrayAllowed({ isPlayer: false, sneaking: true }, K), true);
    rows.push(["x-ray limits", "ok"]);
}
// 6. angular sizes by distance (the blob rule): degrees on screen
const table = [];
for (const d of [4, 8, 12, 16, 24, 32, 40, 50, 64]) {
    const ts = T.targetsV2(cow(-(d - 0.5)), eye, rng, K);
    table.push([d, ts.length, +deg(Math.max(...ts.map((t) => t.ang))).toFixed(2)]);
}
console.log(JSON.stringify(rows, null, 1));
console.log("distance, aims, max angular size (deg):", JSON.stringify(table));
console.log("all checks passed");
