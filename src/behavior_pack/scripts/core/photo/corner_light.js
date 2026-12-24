// The light of a photo while it is taken: the light at the four corners of a face, the water's own colour and the biome's own tint at a place.
// The drawing side is air.js. The options (settings.js air): softFoot: a face gets light of its own at each corner while a pixel covers at most this part of a
// block (0.34: three pixels a block; farther away one value per face does). levels: the four corners' light levels are kept, in the 16-bit plane; without
// them only how many solid cells stand at each corner. guess: at night the torch light hidden under the sky's level is looked for.
import { blockColor } from "../../data/block_colors_v1.js";
import { openSkyLevel } from "../develop.js";
import { MAP_WATER, PLAINS_WATER, NIGHT, leaves } from "./looks.js";
import { DIR_NORMAL } from "./surface.js";

// ── while the photo is taken: the light at the four corners of a face ──
/** In-plane steps to the right and up of a face seen from outside (surface.js: u, v), by direction UP DOWN NORTH SOUTH EAST WEST. */
const AXES = [[[1, 0, 0], [0, 0, -1]], [[1, 0, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0]], [[1, 0, 0], [0, 1, 0]], [[0, 0, -1], [0, 1, 0]], [[0, 0, 1], [0, 1, 0]]];
/** The eight cells around the one in front of a face, and for each corner (0,0) (1,0) (0,1) (1,1) its two sides and its diagonal. */
const RING = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]], CORNERS = [[3, 1, 0], [4, 1, 2], [3, 6, 5], [4, 6, 7]];
/** Plants (grass, bushes, flowers) are lit by their own cell alone; in the dark only a block that fills its cell counts as solid. By type, kept for good. */
const PARTIAL = /slab|stairs|fence|wall|pane|bars|door|carpet|snow_layer|sign|chest|lantern|rail|button|lever|plate|candle|chain|bell|pot$|head$|skull|cake$|ladder/, kinds = new Map();
function kindOf(t) { let k = kinds.get(t); if (k === undefined) kinds.set(t, k = t === "" || t === "minecraft:air" ? "air" : PARTIAL.test(t) ? "part" : blockColor(t)?.kind ?? "solid"); return k; }
/** The state of the photo being asked about: every entry below sets it from its job, so photos may take turns. */
let J = null, open = 15;
/** Before the photo: the open sky's light level at this hour and weather. */
export function aim(params) { open = openSkyLevel(params.sky?.tod ?? 6000, params.sky?.wx ?? "clear"); }
/** @param {any} job @param {{ softFoot: number, levels: boolean, guess: boolean }} options settings.js air */
export function begin(job, options) {
    job.airState = { opt: { ...options }, w: job.w, plane: new Uint16Array(job.total), asked: new Uint8Array(job.total), faces: new Map(), glow: new Map(), tints: new Map(), night: open < NIGHT, occ: new Uint8Array(8), lev: new Uint8Array(8), x: NaN, y: 0, z: 0, dir: 0, face: 0 };
}
/** The photo is complete: the plane goes into the record. */
export function end(job, result) { result.rec.extra = job.airState.plane; job.airState = J = null; }
/** This pixel's value in the plane. Pixels that will be copied (behind glass or water nobody asks about them) take that of their first grid neighbour, as their light: a grid pixel writes theirs too, until they are asked themselves. */
function keep(h, v) {
    const { plane, asked, w } = J, i = h.i, k = h.j * w + i; plane[k] = v; asked[k] = 1; if (((i | h.j) & 1) !== 0) return;
    const right = i + 1 < w, down = k + w; if (right && asked[k + 1] === 0) plane[k + 1] = v;
    if (down < plane.length) { if (asked[down] === 0) plane[down] = v; if (right && asked[down + 1] === 0) plane[down + 1] = v; }
}
const cellKey = (h, dx, dy, dz) => { const c = h.cell, o = h.job; return ((c.x + dx - o.ox + 512) * 1024 + (c.y + dy - o.oy + 512)) * 1024 + (c.z + dz - o.oz + 512); };
/**
 * The block light of a cell beside the hit one. The engine tells max(block, sky): at night a torch's last levels (4 ... 1) hide under the sky's 4. Light falls
 * by one a step, so a cell two or four steps along an axis that still shows more than the sky tells what is left here. 15 over the sky's level is no open
 * cell but the engine's answer for land that is not loaded (F21): it tells nothing.
 */
function glowAt(h, dx, dy, dz) {
    const v = h.lightAt(dx, dy, dz), L = v >> 4, S = v & 15;
    if (L > S) return L < 15 ? L : 0;
    if (!J.opt.guess || v === 0 || S >= NIGHT) return 0;
    const key = cellKey(h, dx, dy, dz); let g = J.glow.get(key);
    if (g === undefined) {
        g = 0;
        for (let n = 2; n <= 4; n += 2) for (let q = 0; q < 4; q++) { const a = q < 2 ? (q ? n : -n) : 0, b = q < 2 ? 0 : q === 3 ? n : -n, l = h.lightAt(dx + a, dy, dz + b), m = l >> 4; if (m > (l & 15) && m < 15 && m - n > g) g = m - n; }
        J.glow.set(key, g);
    }
    return g;
}
/**
 * The same for the cell before a side: what lights a wall or a roof mostly stands below it, so the way goes on down the wall and down the slope of a roof (one out and one
 * down at a time: two steps of the light), to the first cell that shows more than the sky.
 */
const DOWN_WALL = [1, 2, 3, 5], DOWN_SLOPE = [1, 2, 3, 4];
function glowBefore(h, dir, n, L, S) {
    let g = glowAt(h, n[0], n[1], n[2]); if (g !== 0 || dir < 2 || !J.opt.guess || S >= NIGHT || L > S) return g;
    const key = -1 - (cellKey(h, 0, 0, 0) * 8 + dir), had = J.glow.get(key); if (had !== undefined) return had;
    for (const k of DOWN_WALL) { const v = h.lightAt(n[0], -k, n[2]); if (v === 0) break; const l = v >> 4; if (l > (v & 15)) { if (l < 15 && l - k > g) g = l - k; break; } }
    for (const k of DOWN_SLOPE) { const v = h.lightAt(n[0] * (1 + k), -k, n[2] * (1 + k)); if (v === 0) break; const l = v >> 4; if (l > (v & 15)) { if (l < 15 && l - 2 * k > g) g = l - 2 * k; break; } }
    J.glow.set(key, g); return g;
}
/** The light to keep: L << 4 | S as 0.2.1, and in the high byte how many of the three cells at each corner are solid (two bits each). The corners' levels go to a plane of their own. */
export function light(h, s) {
    J = h.job.airState; const O = J.opt; let lv = h.lv, L = lv >> 4, S = lv & 15; const dir = h.dir, rec = h.job.rec, over = rec.over[h.j * J.w + h.i];
    if (over !== 0) { const ov = rec.overs[over]; if (ov.water !== 0) return water(h, rec.surfaces[ov.water], L, S); }
    if (dir > 5 || h.part > 0 || h.under) { keep(h, O.levels ? 0x1111 * (J.night || L > S ? (L > S ? L : 0) : S) : 0); return lv; }
    if (s.tint !== null) ownTint(h, s);
    const c = h.cell, flush = Math.abs(h.plane - (dir === 0 ? c.y + 1 : dir === 1 ? c.y : dir === 2 ? c.z : dir === 3 ? c.z + 1 : dir === 4 ? c.x + 1 : c.x)) < 1e-3; let f = 0;
    if (!flush) {
        // bars, fences, slabs, paths: the record gives a traced pixel the light of the cell across, a copied one that of the block's own cell (a pattern of dots); here both have the first
        const n = DIR_NORMAL[dir], v = h.lightAt(n[0], n[1], n[2]); if (v !== 0) { lv = v; L = lv >> 4; S = lv & 15; }
    }
    if (flush && h.foot < O.softFoot) {
        // neighbouring pixels mostly see the same face: the last one is at hand, the others in a map
        if (c.x === J.x && c.y === J.y && c.z === J.z && dir === J.dir) f = J.face;
        else {
            const key = cellKey(h, 0, 0, 0) * 8 + dir; f = J.faces.get(key);
            if (f === undefined) { f = kindOf(h.typeId) === "plant" ? even(h, dir, L, S) : corners(h, dir, DIR_NORMAL[dir], AXES[dir], L, S); J.faces.set(key, f); }
            J.x = c.x; J.y = c.y; J.z = c.z; J.dir = dir; J.face = f;
        }
    } else f = even(h, dir, L, S) + (flush && dir > 1 && !leaves(h.typeId) && kindOf(h.typeId) !== "plant" ? roughly(h, DIR_NORMAL[dir], AXES[dir][0], L) : 0);
    keep(h, O.levels ? f & 65535 : 0);
    return ((f / 65536) << 8) | lv;
}
/**
 * A side too far for corners of its own is asked three things: whether the cells before it one down, one to the left and one to the right are solid. That gives its corners
 * as all eight cells around would on the average (28,292 such sides of our 22 views; their mean shade .828 this way, .830 in truth, .881 when the foot alone was asked): a
 * solid foot two at each lower corner, a solid neighbour two at the lower and one at the upper corner beside it, three where both meet. An open wall has none, near or far.
 * (Three reads a side, 1.5 - 2.5 us each. Leaves are not asked. Asking the four cells around a far top as well was tried: no gain.)
 */
function roughly(h, n, right, L) {
    const foot = shut(h, n[0], -1, n[2], L) ? 2 : 0, a = shut(h, n[0] - right[0], 0, n[2] - right[2], L), b = shut(h, n[0] + right[0], 0, n[2] + right[2], L);
    return ((a ? 2 + foot / 2 : foot) | ((b ? 2 + foot / 2 : foot) << 2) | ((a ? 1 : 0) << 4) | ((b ? 1 : 0) << 6)) * 65536;
}
/** A full block reads light 0; so does an open cell in the dark: there its type decides. */
function shut(h, x, y, z, L) { return h.lightAt(x, y, z) === 0 && (L > 2 || kindOf(h.typeAt(x, y, z)) === "solid"); }
/** One level for the whole face. */
function even(h, dir, L, S) { if (!J.opt.levels) return 0; const n = DIR_NORMAL[dir]; return 0x1111 * (J.night || L > S ? glowBefore(h, dir, n, L, S) : S); }
/** The table of surfaces takes blocks of one 0.2.1 colour for one surface, whatever their biome tint: here a place whose tint is another one gets a surface of its own (steps of 6 of 255). */
const TINT_STEP = 6;
function ownTint(h, s) {
    const c = h.job.tints.get(cellKey(h, 0, 0, 0))?.rgb, a = s.tint;
    if (!c || (Math.abs(c[0] - a[0]) < TINT_STEP && Math.abs(c[1] - a[1]) < TINT_STEP && Math.abs(c[2] - a[2]) < TINT_STEP)) return;
    const rec = h.job.rec, k = h.j * J.w + h.i, id = rec.sid[k];
    const q = [Math.round(c[0] / TINT_STEP), Math.round(c[1] / TINT_STEP), Math.round(c[2] / TINT_STEP)], key = ((id * 64 + q[0]) * 64 + q[1]) * 64 + q[2]; let n = J.tints.get(key);
    if (n === undefined) { n = rec.surfaces.length; if (n > 65535) return; rec.surfaces.push({ ...s, tint: [c[0], c[1], c[2]] }); J.tints.set(key, n); }
    rec.sid[k] = n;
}
/** A pixel of water keeps the water's own colour at this place (biomes run into each other) in the plane, five or six bits a channel, and the block light above it in the high byte. */
function water(h, w, L, S) {
    const o = h.o, d = h.d, t = w.dir < 2 && d.y !== 0 ? (w.plane - o.y) / d.y : h.t, x = Math.floor(o.x + d.x * t), z = Math.floor(o.z + d.z * t), y = Math.floor(w.plane - 0.01), job = h.job;
    const te = w.dir === 0 ? job.tints.get(((x - job.ox + 512) * 1024 + (y - job.oy + 512)) * 1024 + (z - job.oz + 512)) : undefined, c = te?.rgb ?? w.tint ?? PLAINS_WATER;
    const r = Math.min(31, Math.round((c[0] / MAP_WATER[0]) * 31)), g = Math.min(63, Math.round((c[1] / MAP_WATER[1]) * 63)), b = Math.min(31, Math.round((c[2] / MAP_WATER[2]) * 31));
    keep(h, (r << 11) | (g << 5) | b);
    const q = h.cell, lit = L > S ? L : w.dir === 0 && J.opt.guess && S < NIGHT ? glowAt(h, x - q.x, y + 1 - q.y, z - q.z) : 0;   // else a torch's light would end on the water at a cell's edge
    return (lit << 12) | (L << 4) | S;
}
function corners(h, dir, n, ax, L, S) {
    const glow = J.night || L > S, own = !J.opt.levels ? 0 : glow ? glowBefore(h, dir, n, L, S) : S;
    const [a, b] = ax, occ = J.occ, lev = J.lev, leaf = leaves(h.typeId);
    for (let q = 0; q < 8; q++) {
        const x = n[0] + a[0] * RING[q][0] + b[0] * RING[q][1], y = n[1] + a[1] * RING[q][0] + b[1] * RING[q][1], z = n[2] + a[2] * RING[q][0] + b[2] * RING[q][1], v = h.lightAt(x, y, z);
        // a full block reads 0; so does an open cell in the dark: there its type decides
        let shut = v === 0;
        if (shut && L < 3) { shut = kindOf(h.typeAt(x, y, z)) === "solid"; } else if (!shut && leaf) shut = leaves(h.typeAt(x, y, z));
        occ[q] = shut ? 1 : 0; lev[q] = shut || !J.opt.levels ? 0 : glow ? glowAt(h, x, y, z) || (L > S ? 0 : own) : v & 15;
    }
    let plane = 0, count = 0;
    for (let q = 0; q < 4; q++) {
        const [i, j, d] = CORNERS[q], both = occ[i] && occ[j]; let sum = own, m = 1;
        if (!occ[i]) { sum += lev[i]; m++; } if (!occ[j]) { sum += lev[j]; m++; } if (!occ[d] && !both) { sum += lev[d]; m++; }
        plane |= Math.round(sum / m) << (4 * q); count |= (both ? 3 : occ[i] + occ[j] + occ[d]) << (2 * q);
    }
    return count * 65536 + plane;
}
