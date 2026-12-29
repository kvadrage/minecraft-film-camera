// The air of a photo: soft light, haze by the exact distance, a sky without bands, better water. What the capture keeps for it: corner_light.js.
import { SKIES } from "../../data/photo_skies_v1.js";
import { lightFactors, openSkyLevel, pixelColor } from "../develop.js";
import { depthDistance, depthOf, FLAG_EMISSIVE } from "../pixel.js";
import { LEAF_TEXTURE, LEAF_SHADE, MAP_WATER, PLAINS_WATER, NIGHT, OWN_TINT, bare, leaves } from "./looks.js";
import { calmCode, codeOf, codeRgb, greenCodeOf, labOf, toneBeside } from "./palette.js";
import { OWNER } from "./compose.js";
import { CROWN_AHEAD, CROWN_DEEP, HOLE, wholes } from "./enlarge.js";
import { frameOf } from "./patterns.js";
import { today, baseColor, rayInto } from "./picture.js";
import { pointOn, createPoint, DIR_NORMAL, KIND_HAZE, LAND } from "./surface.js";

// ── while it is developed ──
/** What block light adds to the sky's, by its level 0 ... 15 (parts of full daylight; levels 1 ... 12 measured on the game's night screen against the same view by day). */
export const BLOCK_LIGHT = [[0, 0, 0], [0.066, 0.045, 0.019], [0.106, 0.073, 0.03], [0.145, 0.103, 0.045], [0.19, 0.14, 0.063], [0.248, 0.19, 0.09], [0.302, 0.243, 0.12], [0.362, 0.303, 0.157], [0.42, 0.36, 0.2],
    [0.475, 0.42, 0.25], [0.545, 0.505, 0.33], [0.6, 0.57, 0.39], [0.67, 0.655, 0.485], [0.76, 0.75, 0.6], [0.88, 0.875, 0.78], [1, 1, 1]];
/** Under a sky of brightness q a torch adds min(1, TORCH_LEFT x (1 - q)) of its light (torch()). */
const TORCH_LEFT = 1.5;
/** How much of its light a corner loses per solid cell beside it (measured: 0.2; 0.135 among leaves). */
const CORNER = 0.2, CORNER_LEAVES = 0.135;
/**
 * What the corners take from a face too far for corners of its own (softFoot) that was asked nothing: tops, undersides and leaves, by the mean over such faces of our 22
 * views read at any distance. It sets in slowly, over the next doubling of the distance: a wide lawn has no edge there. Sides: see roughly.
 */
const FAR = [0.965, 0.9, 1, 1, 1, 1], FAR_LEAVES = [0.936, 0.946, 0.928, 0.928, 0.928, 0.928];
/** No fog ends farther away than the clear Overworld's. That shortens one, the End's (sky.js: 64 to 160 blocks): a photo reads no land there past 96. */
const FOG_END = 112;
/**
 * The game's clear fog: none up to 76 blocks, all of it at 112 (measured again on six views: .20 of it at 82 blocks, .47 at 92, .74 at 102, .85 at 107). Where the photo's own reach ends sooner land must
 * not end in an edge: there the fog closes over the last blocks, so much of it a block (more only where it would begin before the fog itself does: that was an edge of its own).
 */
const CLOSING = 0.05;
/** The fog's share at the distance t. */
export function fogShare(A, t) { if (t <= A.fog0) return 0; const s = (t - A.fog0) / (A.fog1 - A.fog0), e = 1 - (A.reach - t) * A.closing, m = s > e ? s : e; return m < 1 ? m : 1; }
/**
 * Land is softened from a pixel of so many blocks on, and wholly from the second (picture.js softPixels): at 240 x 180 from 47 blocks on, three quarters of the way at 108. With that a hill differs from
 * pixel to pixel about as much as in the game's own picture made as small (measured on three views); less, and its steps run into one mush.
 */
export const soft = [0.3, 0.8];
/**
 * The frame's sky is the nearest of SKIES, a few dozen ready-made ones (the colour over the head, the colour at the horizon, the offset toward the sun: sky.js), and the
 * finer codes stand on just those (tools/build-photo-palette.mjs). A frame's sky is a line of colours; through codes scattered around it, it zigzags: at dusk each step
 * turned lilac, then teal, rings round the set sun. Snapped, it runs along its own codes; the whole sky is then a constant hair lighter or darker than the game's
 * at that second - below 2 in CIELAB with a low sun on the mean, 0 by day, at night and in rain.
 */
const clear = (v) => (v < 0 ? 0 : v > 255 ? 255 : v), placeOf = (h, z, off) => [...labOf(clear(h[0] - off), clear(h[1] - off), clear(h[2] - off)), ...labOf(clear(z[0] - off), clear(z[1] - off), clear(z[2] - off))];
let skies = null;
export function snapSky(env) {
    if (env.uniform !== null) return env;
    skies ??= SKIES.map((s) => { const horizon = s.slice(0, 3), zenith = s.slice(3, 6); return { horizon, zenith, offset: s[6], at: placeOf(horizon, zenith, s[6]) }; });
    const at = placeOf(env.horizon, env.zenith, env.offset); let best = 1e9, q = null;
    for (const s of skies) { let d = 0; for (let n = 0; n < 6; n++) d += (s.at[n] - at[n]) ** 2; if (d < best) { best = d; q = s; } }
    return { ...env, horizon: q.horizon, zenith: q.zenith, offset: q.offset, fog: env.uw ? env.fog : q.horizon.map((v) => Math.max(0, v - q.offset)) };
}
/** @param {any} P picture.js preparePicture's @param {{ softFoot: number, ripple: number }} options settings.js air */
export function prepare(P, options) {
    P.ctx.env = snapSky(P.ctx.env);
    // a world without a sky (the Nether, the End) has no hour and no weather: always as at the Overworld's clear noon
    const open = P.ctx.skyless ? 15 : openSkyLevel(P.header.tod, P.header.wx);
    /** @type {any} */
    const A = P.state = { opt: options, sky: [], levels: null, fog0: P.ctx.env.fogStart, fog1: P.ctx.env.fogEnd, fog: P.ctx.env.fog.map((v) => v / 255), open, night: open < NIGHT, banks: new Map(), /** lampSteps */ lamps: null, d: { x: 0, y: 0, z: 0 }, p: createPoint(), c: [0, 0, 0], /** by surface, greenOr's answer (compose.js adds surfaces later) */ green: new Array(P.rec.surfaces.length).fill(0), greenTo: 0, marks: new Map(), f: [0, 0, 0], T: [0, 0, 0], /** bedSteps */ beds: null, /** crownSteps */ crowns: null, under: new Map(), /** kindUnder */ bed: null, kind: null, /** skyOf */ glow: null, /** the last mark of a bed's grain: its colour and its code (code) */ toned: [-1, -1, -1, 0], /** a negative: its colours are turned over at the end (processes.js) */ inverse: false };
    for (let S = 0; S < 16; S++) { const o = [0, 0, 0]; lightFactors(S, S, P.ctx.skyless, P.ctx.day, o); A.sky[S] = o; }
    A.far = (options.softFoot * (P.header.shot ?? P.header.h)) / P.header.h;   // the rows it was shot with: an enlarged picture has smaller pixels than the shot
    if (A.fog1 > FOG_END) A.fog1 = FOG_END;
    // the frame's most common water colour (every seventh pixel), for the plants that stand in the water's top cell
    const seen = new Map(), rec = P.rec, mean = [0, 0, 0, 0]; let most = 0; A.water = PLAINS_WATER.map((v, n) => v / MAP_WATER[n]);
    if (P.plane !== null) for (let k = 0; k < P.plane.length; k += 7) {
        const n = rec.over[k]; if (n === 0 || rec.overs[n].water === 0) continue;
        const v = P.plane[k], c = (seen.get(v) ?? 0) + 1; seen.set(v, c); if (c > most) { most = c; A.water = [(v >> 11) / 31, ((v >> 5) & 63) / 63, (v & 31) / 31]; }
        mean[0] += (v >> 11) / 31; mean[1] += ((v >> 5) & 63) / 63; mean[2] += (v & 31) / 31; mean[3]++;
    }
    A.mixed = seen.size > 1; A.even = null;
    A.mean = mean[3] > 0 ? [mean[0] / mean[3], mean[1] / mean[3], mean[2] / mean[3]] : A.water;   // and the mean of them all (see WATER_SPREAD)
    const reach = P.header.reach; A.reach = reach >= 90 && reach < A.fog1 ? reach : Infinity; A.closing = Math.max(CLOSING, 1 / (A.reach - A.fog0));
    A.greenTo = A.fog0 + GREEN_HAZE * (A.fog1 - A.fog0);
}
/**
 * The daylight colour of leaves and of the grass block's top from the tint itself. 0.2.1 kept them as the nearest of its 223 entries on 16 levels: three or
 * four unlike greens in one crown. A crown stays green whatever the biome (the owner's rule): its green is at least LEAF_GREEN times its red.
 */
const LEAF_GREEN = 1.15;
/**
 * Oaks under a savanna-like tint. The engine reports the savanna's tint, or one mixed with it, for oaks at a forest's edge that the game draws a bright green: where a tint
 * has less than `below` times as much green as red (the savanna's 0.95 ... 1.05, mixed ones up to 1.28; the plains' 1.42), oak leaves get at least `green` times. green =
 * LEAF_GREEN: as any other tree.
 */
export const SAVANNA_OAK = Object.freeze({ below: 1.3, green: 1.6 });
/** How much more green than red a leaf has at least. @param {string} name without "minecraft:" @param {number[]} t its tint */
const greenOf = (name, t) => (OWN_TINT.has(name) ? 0 : name === "oak_leaves" && t[1] < SAVANNA_OAK.below * t[0] ? SAVANNA_OAK.green : LEAF_GREEN);
const GRASS_TEXTURE = [0.5616, 0.5585, 0.5795], SHADE_OF = [0, 3, 1, 1, 2, 2];
export function base(P, s, c) {
    if (s.kind !== 2) return;
    const name = bare(s.type), m = LEAF_TEXTURE[name];
    if (WATER_PLANTS.has(name)) { c[0] = WATER_PLANT[0]; c[1] = WATER_PLANT[1]; c[2] = WATER_PLANT[2]; return; }
    if (s.dir > 5 || !s.tint) return;
    const t = s.tint.map(Math.round);   // a stored frame keeps whole numbers: the photo in memory must be the same one
    if (m) {
        const k = LEAF_SHADE[SHADE_OF[s.dir]] / 255, least = greenOf(name, t); let r = t[0] * m[0] * k, g = t[1] * m[1] * k; const b = t[2] * m[2] * k;
        if (g < least * r) { const y = 0.3 * r + 0.59 * g; r = y / (0.3 + 0.59 * least); g = least * r; }   // as bright, turned to green
        c[0] = r; c[1] = g; c[2] = b;
    } else if (name === "grass_block" && s.dir === 0) for (let n = 0; n < 3; n++) c[n] = (t[n] * GRASS_TEXTURE[n]) / 255;
}
/**
 * How far away the land is that pixel (i, j) only met, past the photo's reach (capture.js), or 0. Of that land nothing is known but the place: it is drawn as LAND_TONE
 * (grass, earth and stone, between them) in the frame's light under the fog of its distance: past 108 blocks the fog alone, whatever the sky is behind it.
 */
export const LAND_TONE = [0.33, 0.33, 0.23];
export function landAt(P, i, j) { const s = P.rec.surfaces[P.rec.sid[j * P.w + i]]; return s.kind === KIND_HAZE && s.tag === LAND ? depthDistance(s.dc) : 0; }
/**
 * What the sky at pixel (i, j) is drawn with. Through a hole in leaves the sun and the moon are their glow alone: two pixels of the white disc stood in a dark crown
 * like a fault, where the game has a few thin yellow glints.
 */
export function skyOf(P, i, j) { const e = P.rec.edge; return e && e[j * P.w + i] === HOLE ? (P.state.glow ??= { ...P.ctx, env: { ...P.ctx.env, sunHalf: 0, moonHalf: 0 } }) : P.ctx; }
export function sky(P, d, word, i, j, out) {
    const t = landAt(P, i, j); if (t === 0) { pixelColor(skyOf(P, i, j), word, i, j, out); return; }
    const A = P.state, q = A.sky[A.open]; for (let c = 0; c < 3; c++) out[c] = LAND_TONE[c] * q[c]; haze(P, out, t, d, out);
}
function lightOf(A, S, level, glow, out) {
    if (A.levels !== null) {
        const n = level | 0, a = A.levels[n], v = a + (A.levels[n < 15 ? n + 1 : 15] - a) * (level - n); out[0] = out[1] = out[2] = glow && A.levels[S] > v ? A.levels[S] : v; return;
    }
    if (!glow) { const n = level | 0, x = level - n, a = A.sky[n], b = A.sky[n < 15 ? n + 1 : 15]; out[0] = a[0] + (b[0] - a[0]) * x; out[1] = a[1] + (b[1] - a[1]) * x; out[2] = a[2] + (b[2] - a[2]) * x; return; }
    out[0] = A.sky[S][0]; out[1] = A.sky[S][1]; out[2] = A.sky[S][2]; torch(A, level, out);
}
/** Adds a torch's light to the sky's in `out`. At night it is their sum; the lighter the sky, the less a torch still adds (the game's roof and walls at dusk and in rain, by level). */
function torch(A, level, out) {
    const n = level | 0, x = level - n, a = BLOCK_LIGHT[n], b = BLOCK_LIGHT[n < 15 ? n + 1 : 15];
    for (let c = 0; c < 3; c++) { const q = out[c], part = A.night ? 1 : TORCH_LEFT * (1 - q), v = q + (a[c] + (b[c] - a[c]) * x) * (part < 1 ? part : 1); out[c] = v > 1 ? 1 : v; }
}
/**
 * Torch light under a dim sky. The engine tells max(block, sky): at dusk and in rain a torch's light is hidden wherever the sky's level is the higher, while the game adds the
 * two: a house with torches stood dark round the one bright patch of wall. Light falls by one a step, so it is spread again from the cells that show more than the sky
 * (the torches' own among them), through every cell not seen to be a full block; a cell whose level was read never gets more than that. By full daylight the sum is full
 * anyway, at night the capture looked for it itself (corner_light.js): neither asks for this. Nor does a place no sky reaches (S 0): there nothing hides the torch's light, and
 * a picture from the Nether, the End or a closed cave may not depend on the hour and the weather up in the Overworld (factors).
 */
const LAMP_SIDE = 96, LAMP_HIGH = 64, LAMP_AHEAD = 24, LAMP_PIXELS = 240, LAMP_CELLS = 700, UNKNOWN = 31, STEPS = [1, -1, LAMP_SIDE, -LAMP_SIDE, LAMP_SIDE * LAMP_SIDE, -LAMP_SIDE * LAMP_SIDE];
/** @param {any} P after preparePicture @param {readonly any[]} cells the film's thin things @returns {Generator<undefined, void>} */
export function* lampSteps(P, cells) {
    const A = P.state, rec = P.rec, w = P.w; if (A.night || A.open === 15 || A.levels !== null) return;
    // every second pixel each way: at 240 x 180 one for each ray
    const lit = (/** @type {number} */ v) => ((v >> 4) & 15) > (v & 15) && ((v >> 4) & 15) < 15; let any = cells.some((c) => lit(c.light));
    for (let j = 0; j < P.h && !any; j += 2) { for (let k = j * w; k < (j + 1) * w; k += 2) if (lit(rec.light[k]) && rec.surfaces[rec.sid[k]].kind === 2) { any = true; break; } if (j % 16 === 14) yield; }
    if (!any) return;
    const e = P.eye, f = P.ctx.cam.f, l = Math.hypot(f.x, f.z) || 1, X = Math.floor(e.x + (f.x / l) * LAMP_AHEAD) - LAMP_SIDE / 2, Y = Math.floor(e.y) - LAMP_HIGH / 2, Z = Math.floor(e.z + (f.z / l) * LAMP_AHEAD) - LAMP_SIDE / 2;
    // most: the level read there, 0 a full block, UNKNOWN; level: the light found
    const most = new Uint8Array(LAMP_SIDE * LAMP_SIDE * LAMP_HIGH).fill(UNKNOWN), level = new Uint8Array(most.length), at = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, rim = 1) => (x - X < rim || x - X >= LAMP_SIDE - rim || z - Z < rim || z - Z >= LAMP_SIDE - rim || y - Y < 1 || y - Y > LAMP_HIGH - 2 ? -1 : ((y - Y) * LAMP_SIDE + z - Z) * LAMP_SIDE + x - X);
    /** @type {number[][]} */ const queue = Array.from({ length: 16 }, () => []), whole = wholes(rec.surfaces), p = A.p;
    // (light that starts 14 cells inside the box never comes to its sides: no walk leaves a row for the next one)
    const tell = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {number} */ v) => { const L = (v >> 4) & 15, q = at(x, y, z, 14); if (q < 0 || most[q] === 0) return; most[q] = L; if (lit(v) && level[q] < L) { level[q] = L; queue[L].push(q); } };
    yield; for (const c of cells) tell(c.x, c.y, c.z, c.light);
    for (let j = 0, n = 0; j < P.h; j += 2) for (let i = 0; i < w; i += 2) {
        if (++n % LAMP_PIXELS === 0) yield;
        const k = j * w + i, s = rec.surfaces[rec.sid[k]]; if (s.kind !== 2 || s.dir > 5 || (rec.over[k] !== 0 && rec.overs[rec.over[k]].water !== 0) || (rec.edge && rec.edge[k] === HOLE)) continue;
        if (!pointOn(s, e, rayInto(P.rays, i, j, P.d), P.pix, p, rec.entities) || p.t > LAMP_SIDE) continue;
        if (whole[rec.sid[k]] && !leaves(s.type)) { const q = at(p.cx, p.cy, p.cz); if (q >= 0) most[q] = 0; }
        const m = DIR_NORMAL[s.dir]; tell(p.cx + m[0], p.cy + m[1], p.cz + m[2], rec.light[k]);
    }
    // the box round all that is lit: most pixels stand outside it and ask no further (lampAt)
    const box = [LAMP_SIDE, LAMP_HIGH, LAMP_SIDE, -1, -1, -1], S = LAMP_SIDE;
    for (let L = 14, n = 0; L > 0; L--) for (const q of queue[L]) {
        if (++n % LAMP_CELLS === 0) yield; if (level[q] !== L) continue;
        const x = q % S, z = ((q / S) | 0) % S, y = (q / (S * S)) | 0; if (x < box[0]) box[0] = x; if (y < box[1]) box[1] = y; if (z < box[2]) box[2] = z; if (x > box[3]) box[3] = x; if (y > box[4]) box[4] = y; if (z > box[5]) box[5] = z;
        if (L > 1) for (const d of STEPS) { const r = q + d, v = Math.min(L - 1, most[r]); if (v > level[r]) { level[r] = v; queue[v].push(r); } }
    }
    A.lamps = { level, at, x0: X + box[0] - 1, y0: Y + box[1] - 1, z0: Z + box[2] - 1, x1: X + box[3] + 2, y1: Y + box[4] + 2, z1: Z + box[5] + 2 };
}
/** The torch light before a face, evenly between the cells' middles; of a thing drawn by us, its own cell's. @returns {number} 0 ... 14 */
function lampAt(A, s, p) {
    const B = A.lamps; if (p.x < B.x0 || p.x > B.x1 || p.z < B.z0 || p.z > B.z1 || p.y < B.y0 || p.y > B.y1) return 0;
    const { level, at } = B, own = s.part === OWNER || s.dir > 5, n = DIR_NORMAL[s.dir], x = own ? p.x : p.cx + n[0] + 0.5, y = own ? p.y : p.cy + n[1] + 0.5, z = own ? p.z : p.cz + n[2] + 0.5;
    const q = at(Math.floor(x), Math.floor(y), Math.floor(z)); if (q < 0) return 0; if (own) return level[q];
    const flat = s.dir < 2, a = (s.dir < 4 ? p.x - x : p.z - z), b = (flat ? p.z - z : p.y - y), u = (s.dir < 4 ? 1 : LAMP_SIDE) * (a < 0 ? -1 : 1), v = (flat ? LAMP_SIDE : LAMP_SIDE * LAMP_SIDE) * (b < 0 ? -1 : 1), f = Math.min(1, Math.abs(a)), g = Math.min(1, Math.abs(b)), me = level[q];
    const none = me > 1 ? me : 0, side = level[q + u] || none, over = level[q + v] || none, far = level[q + u + v] || (side + over) / 2;   // (a full block beside it holds no light)
    return (me * (1 - f) + side * f) * (1 - g) + (over * (1 - f) + far * f) * g;
}
/** The found torch light joins the light of a face: beside the sky's, or in the place of what the capture kept of it where that is less. */
function lampOn(A, S, level, glow, lamp, out) {
    if (glow) { if (lamp > level) lightOf(A, S, lamp, true, out); return; }
    torch(A, lamp, out);
}
/** LEAF_SHADE is one table for all crowns. Beside the game in 17 views their sides are a little lighter, spruce's most, and the undersides darker: a leaf's light times this, by direction. */
const LEAVES_LIT = [1, 0.9, 1.05, 1.05, 1.05, 1.05], NEEDLES_LIT = [1, 1.08, 1.1, 1.1, 1.16, 1.16];
/** What a surface is to the light, asked once a picture: 1 leaves, 3 needles, 2 a plant that stands in water, 0 any other. */
function markOf(A, s) { const m = s.kind !== 2 ? 0 : WATER_PLANTS.has(bare(s.type)) ? 2 : leaves(s.type) ? (bare(s.type) === "spruce_leaves" ? 3 : 1) : 0; A.marks.set(s, m); return m; }
export function factors(P, s, p, light, out) {
    const A = P.state, L = (light >> 4) & 15, S = light & 15, glow = A.night || L > S, k = p.j * P.w + p.i, mark = A.marks.get(s) ?? markOf(A, s), leaf = (mark & 1) === 1;
    if (mark === 2 && P.rec.over[k] === 0) { waterPlant(A, S, L, glow, p.t, out); return; }
    const own = L > S ? L : glow ? 0 : S, lamp = A.lamps === null || S === 0 ? 0 : lampAt(A, s, p); if (s.kind !== 2) { lightOf(A, S, own, glow, out); if (lamp > 0) lampOn(A, S, own, glow, lamp, out); return; }
    // no plane: a stored frame leaves out one that is all 0 (the cheaper form without water in view); the corners' shade is in the light's high byte
    const m = (P.plane === null ? 0 : P.plane[k]) || 0x1111 * own, e = P.rec.ends ? P.rec.ends[k] : 0, a = m & 15; let c = light >> 8, u = p.u < 0 ? 0 : p.u > 1 ? 1 : p.u, v = p.v < 0 ? 0 : p.v > 1 ? 1 : p.v;
    if (e !== 0) { if ((e & 3) !== 0) u = (e & 3) - 1; if (e > 3) v = (e >> 2) - 1; }   // a finer pixel beside the face the capture saw (core/enlarge.js endsOf)
    const level = m === a * 0x1111 ? a : (a * (1 - u) + ((m >> 4) & 15) * u) * (1 - v) + (((m >> 8) & 15) * (1 - u) + (m >> 12) * u) * v;
    lightOf(A, S, level, glow, out); if (lamp > 0) lampOn(A, S, level, glow, lamp, out);
    if (leaf && s.dir < 6) { const q = (mark === 1 ? LEAVES_LIT : NEEDLES_LIT)[s.dir]; out[0] *= q; out[1] *= q; out[2] *= q; }
    if (c === 0) {
        if (p.foot < A.far || s.part === OWNER || s.dir > 5 || s.plane % 1 !== 0) return;
        if (leaf && A.crowns !== null) { c = cornersOf(P, A.crowns, s, p); if (c === 0) return; if (p.foot >= CROWN_MEAN) { u = 0.5; v = 0.5; } }
        else { const g = leaf ? FAR_LEAVES[s.dir] : 1 - (1 - FAR[s.dir]) * Math.min(1, p.foot / A.far - 1); if (g < 1) { out[0] *= g; out[1] *= g; out[2] *= g; } return; }
    } else if (p.foot >= A.far) { u = 0.5; v = 0.5; }   // a pixel covers much of the face: its mean shade
    let q = ((c & 3) * (1 - u) + ((c >> 2) & 3) * u) * (1 - v) + (((c >> 4) & 3) * (1 - u) + (c >> 6) * u) * v; if (leaf) q = Math.round(q);   // on leaves nobody sees a ramp, and its tones cost the snapshot 200 signs
    const f = 1 - (leaf ? CORNER_LEAVES : CORNER) * q;
    out[0] *= f; out[1] *= f; out[2] *= f;
}
export function haze(P, c, t, d, out) {
    const A = P.state, g = A.fog; let x = c[0], y = c[1], z = c[2];
    if (t > A.fog0) { const s = fogShare(A, t); x += (g[0] - x) * s; y += (g[1] - y) * s; z += (g[2] - z) * s; }
    out[0] = x < 0 ? 0 : x > 1 ? 1 : x; out[1] = y < 0 ? 0 : y > 1 ? 1 : y; out[2] = z < 0 ? 0 : z > 1 ? 1 : z;
}
/**
 * Water as the game shows it (measured in three biomes, 4 to 74 blocks away): its own colour, more and more opaque with the distance, over a floor that fades
 * with the way through the water into the colour of water without a bed (DEEP_FLOOR): so a bed found twelve blocks down and one not found look alike. map_color's water tint carries the map's own blue (113, 132, 255); without it the biome's water colour is left.
 */
const WATER_FULL = 0.64, WATER_FADE = 0.16;
/** Two biomes' waters side by side differ on the game's screen about half as much as their tints say (d: not at all, b: a third, c: three quarters). */
const WATER_SPREAD = 0.5;
/**
 * Where two biomes' waters meet, the engine tells the one colour or the other, block by block, and the border would stand in the picture as straight edges: here a water has the mean
 * colour of the water around it. Samples of the picture's water are gathered by squares of BIN blocks, every square takes from its eight neighbours (4 : 2 : 1), and between the
 * squares' middles the colour runs evenly: a border is about 12 blocks wide. A picture with water of one colour asks for none of it.
 */
const BIN = 4, SAMPLE = 37, SAMPLES_A_STEP = 160;
/** One step gathers SAMPLES_A_STEP samples, the last one spreads them. @param {any} P after preparePicture @returns {Generator<undefined, void>} */
export function* blendSteps(P) {
    const A = P.state, rec = P.rec, plane = P.plane, bins = new Map(), o = P.eye; if (!A.mixed) return;
    for (let k = SAMPLE >> 1, n = 0; k < plane.length; k += SAMPLE) {
        if (++n % SAMPLES_A_STEP === 0) yield;
        const over = rec.over[k], w = over === 0 ? 0 : rec.overs[over].water; if (w === 0) continue; const s = rec.surfaces[w]; if (s.dir > 1) continue;
        const j = (k / P.w) | 0, d = rayInto(P.rays, k - j * P.w, j, P.d), t = (s.plane - o.y) / d.y; if (!(t > 0)) continue;
        const x = Math.floor((o.x + d.x * t) / BIN), z = Math.floor((o.z + d.z * t) / BIN), key = x * 65536 + z, v = plane[k]; let b = bins.get(key); if (b === undefined) bins.set(key, b = { x, z, r: 0, g: 0, b: 0, n: 0 });
        b.r += (v >> 11) / 31; b.g += ((v >> 5) & 63) / 63; b.b += (v & 31) / 31; b.n++;
    }
    yield; let n = 0; const even = new Map();
    for (const [key, b] of bins) {
        if (++n % 24 === 0) yield; let r = 0, g = 0, l = 0, m = 0;
        for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) { const q = bins.get(key + x * 65536 + z); if (q === undefined) continue; const e = (x === 0 ? 2 : 1) * (z === 0 ? 2 : 1), f = e / q.n; r += q.r * f; g += q.g * f; l += q.b * f; m += e; }
        even.set(key, [r / m, g / m, l / m]);
    }
    A.even = even; A.cells = new Map();
}
/** The water's colour at a place, into T; false where no sample lay near. */
function evenWater(A, x, z, T) {
    const X = Math.floor(x), Z = Math.floor(z), key = X * 65536 + Z; let c = A.cells.get(key);
    if (c === undefined) {
        const u = (X + 0.5) / BIN - 0.5, v = (Z + 0.5) / BIN - 0.5, a = Math.floor(u), b = Math.floor(v), p = u - a, q = v - b; let r = 0, g = 0, l = 0, m = 0;
        for (let n = 0; n < 4; n++) { const e = A.even.get((a + (n & 1)) * 65536 + b + (n >> 1)); if (e === undefined) continue; const w = ((n & 1) === 1 ? p : 1 - p) * (n > 1 ? q : 1 - q); r += e[0] * w; g += e[1] * w; l += e[2] * w; m += w; }
        A.cells.set(key, c = m > 0.1 ? [r / m, g / m, l / m] : null);
    }
    if (c === null) return false; T[0] = c[0]; T[1] = c[1]; T[2] = c[2]; return true;
}
/** How fast the pattern of the bed (not its colour and shade) goes with the way through the water, per block, from afar and near by: far away it is only unrest. */
const BED_CALM = 0.35, BED_CALM_NEAR = 0.05;
/**
 * The bed of near water, wholly up to the first distance and no more from the second on: it is the bed's own colour, darker with its DEPTH under the surface, as daylight falls off there
 * (measured face by face on a pond and a river 2 to 12 blocks away: so much a block, the length of the ray's way changes nothing; hardly anything in the first block, SHALLOW; no more from
 * DARKEST blocks on, or a deep bed is darker than the water without one). Only past NEAR_DEEP blocks of the way does it go to DEEP_FLOOR. Its faces keep their shades.
 */
const BED_NEAR = [8, 24], BED_DARK = 0.15, SHALLOW = 1.3, DARKEST = 5, NEAR_DEEP = 8;
/** A thing in the water darkens with the way instead: with its depth a cow went darker than the deep water behind it, and stood out more the deeper it was. So does a bed seen through the water's side: its depth is not known. */
const THING_DARK = 0.062;
/**
 * The faces of the bed under water, by direction. Natural ground (NATURAL) has none of its tile's pattern under water but a grain of its own (grainOf): a bed's steps are what shows there, and
 * the tile hid them.
 * river: what the north and south sides of earth have less where the water is a river's or a lake's deep blue (`lean`: none at its first, wholly from its second on). There they were as light as
 * the tops, and a terraced bed stood in wide upright bars, light and dark in turn: in the game's own view of a lake's bed 5 to 15 blocks away they lie between the tops and the east and west
 * sides (L* 31.7, 30.1, 28.8; as drawn 31.8, 31.2, 28.4). In a pond's pale water they stay: there the game's are as light beside the east and west sides as ours (the face's middle tone L* 36.1
 * and 33.5 in the game, 35.7 and 32.9 here), and a pond's wall of earth lies 0.3 from the border of two of the table's codes, which are 3 L* apart: with 0.95 one block of six took the darker
 * one, a hard upright seam in mid-wall. Not through the water's side either: nothing was measured there, and the side of falling water is too dark as it is.
 * hue: 1 where only the lightness changes from face to face (oneHue). tint: what the mix of bed and water lacks to the game's: a river, whose water is a deeper blue than a pond's (its blue less its
 * red: none at the first of `lean`, wholly from the second on), is a little bluer; sand by a hair always, or it falls among the palette's pinkish greys. streak: how much stronger the ripple is over
 * it: weaker, most streaks over a pond's sand stayed on the sand's own tone; over a dark bed so strong ones are confetti. mark: how much of the bed's light a crumb adds where the bed has
 * crumbs for a grain (markUnder): none on sand, where they are confetti.
 */
const EARTHEN = { face: [1.03, 0.9, 1, 1, 0.86, 0.86], river: 0.95, corner: 0.06, hue: 1, streak: 1, lean: [0.71, 0.85], tint: [0, -0.01, 0.02], mark: 0.3 }, SANDY = { face: [1.2, 1, 1.33, 1.33, 1.12, 1.12], river: 1, corner: 0, hue: 0, streak: 1.4, lean: [-1, 0], tint: [0, 0, 0.025], mark: 0 };
/** What was built keeps its tile, at BOLD, its own hues, and faces further apart: with earth's the steps in a white pool could not be told from its floor. */
const BUILT = { ...EARTHEN, face: [1.15, 0.83, 0.96, 0.96, 0.81, 0.81], river: 1, corner: 0.12, hue: 0, mark: 0 };
const SAND = /^(red_)?sand$/, BOLD = 0.5, CRUMB_DEEP = 7;
const NATURAL = /^(red_sand|sand|suspicious_sand|gravel|suspicious_gravel|clay|mud|grass_block|dirt|coarse_dirt|dirt_with_roots|podzol|mycelium|stone|andesite|diorite|granite|deepslate|tuff)$/;
/** A bed's faces and pattern. Its name is asked once a surface, not once a pixel; and the pixel beside one mostly shows the same surface (A.bed: the last one's answer). */
function kindUnder(A, s) {
    if (s === A.bed) return A.kind; let u = A.under.get(s);
    if (u === undefined) { const name = bare(s.type), all = whole(s), own = all && NATURAL.test(name), kind = SAND.test(name) ? SANDY : own ? EARTHEN : BUILT; A.under.set(s, u = { ...kind, whole: all, own }); }
    A.bed = s; A.kind = u; return u;
}
/** No crumbs where a pixel covers more than the second CRUMB_MOST sixteenths of the bed (across times up): there they are only unrest. */
const CRUMB_MOST = [1.7, 2.5];
/** Whether the air draws the pattern of this surface when it lies behind water: then nobody has to paint it. */
export const drawsBed = (P, s) => s.kind === 2 && kindUnder(P.state, s).own;
/** Whether a pixel shows a crumb of the bed (1) or the ground between them (0: it keeps its tone, or a face crossed the palette's step), by the place: one of four, about two pixels long on the block's rows and one high. */
function markUnder(s, p) {
    const e = p.foot * 16, long = e / Math.max(p.slant, 0.05); let a = e, b = e;   // the pixel on the face in sixteenths of a block: to its side (u) and up (v)
    if (s.dir < 2) { const l = Math.sqrt(1 - p.d.y * p.d.y) || 1, X = Math.abs(p.d.x) / l, Z = Math.abs(p.d.z) / l; a = X * long + Z * e; b = Z * long + X * e; } else a = long;
    const less = Math.min(1, (CRUMB_MOST[1] - a * b) / (CRUMB_MOST[1] - CRUMB_MOST[0])); if (less <= 0) return 0; const i = a > 1 ? 2 : 1, j = b > 1 ? 1 : 0;
    const U = ((p.cx - p.cz) * 16 + ((p.u * 16) | 0)) >> i, V = (p.cy * 16 + ((p.v * 16) | 0)) >> j, h = mixed(U, V + p.cz * 4096, p.cx * 8 + s.dir) & 7;
    return h < 2 ? less : 0;
}
/**
 * The grain of a natural bed. The game's water made as small as a photo is nowhere plain: from pixel to pixel it goes by 0.9 to 1.3 L* across and 1.1 to 1.8 down, in specks a pixel or two long, a
 * little lighter or darker than the bed (the bed's own texels and the water's pattern over them, 3 to 15 blocks away); the photo's bed was flat faces with hard edges, a fifth to two thirds as restless. The table of
 * colours has no tone so near a bed's own (its codes lie 3 to 8 apart there), so the grain is drawn in the table's own steps: of the bed's cells GRAIN are a tone darker and as many a tone lighter,
 * the tone being the code's next one that way and of its own colour (palette.js toneBeside; where the table has none, no mark: a pond's sand has none either way, the north and south sides of
 * its earth no lighter one). A cell is the block's own texels
 * in its own rows, 1, 2, 4 or 8 each way, as many as a pixel covers: a mark is a pixel or two and stays where it is on the block (while the cells are of one size). None where a pixel covers more than the second GRAIN_MOST texels,
 * fewer from the first on; fewer from the first GRAIN_DEEP blocks of depth on and none from the second (a deep floor is as calm as the water round it), and as the bed gives way with the distance
 * (BED_NEAR). Never on a streak: it would cut the line.
 * It is drawn where it was judged beside the game and where a mark can be told from every other tone: by day, through the water's top, in the colour picture and in black and white. Everywhere
 * else earth keeps the CRUMBS it had before 0.3.3 (markUnder: a quarter of the cells, about two pixels long on the block's rows, lighter by `mark` of the bed's light; none on sand, none from
 * CRUMB_DEEP blocks on), pixel for pixel as they were. By night: a bed under torches has a tone for every step of their light, each with tones of its own beside it (a pond by a torch-lit farm: 8
 * colours more for 44 marks, in a picture that had 504 of the 512 a snapshot holds). In night vision: its tones are its greens. In a negative: turned over, the table's next tone is a speck of
 * another colour (salmon on the brown that a pond's earth is there). Through the water's SIDE, a fall before a wall of rock: the tone goes by the pixel there, not by the face; with no mark at
 * all a fall near by was one flat slab.
 * Tried: every texel a little lighter or darker by a hash, left to the table (a pond's floor lies between two of its codes: a camouflage of L* 48 and 56); the nearest code whatever its hue (pink and
 * violet specks on sand); any code in the plane of the water's and the bed's colours (white dots on sand, purple ones in a river); a tone up to 6 greyer for a dark mark on sand (the only tone the
 * table has near a pond's sand: brownish specks that read as dirt, where the game has soft bands a little lighter and bluer); a tone up to 3.6 and more richer (petrol specks on a pond's earth,
 * teal ones on clay and gravel); more marks where the tone's step is small, and steps under 2 (weak marks cost the snapshot what strong ones do); the crumbs on the grain's own cells (through
 * a fall single dots, salt, where the crumbs are short dashes). GRAIN is what the 22 scenes' snapshots have room for (CLAUDE.md, the snapshot's bytes): a quarter is nearer the game on earth.
 */
const GRAIN = 0.125, GRAIN_MOST = [4, 8], GRAIN_DEEP = [4, 7];
/**
 * The two marks of a bed's code, the darker and the lighter, each its colour and its code, or null where the table has no such tone: the table's own, so asked once and kept for every picture.
 * The mark's code goes with it to where the colour picture asks for it (code, A.toned): with every mark looked up as any colour, and the bed's own colour found anew by the pixel after it, the
 * water's steps were a twentieth longer (7 of 10 colours of near water lie between two codes, which is the table's slow way).
 */
const TONES = new Map();
function tonesOf(own) {
    let v = TONES.get(own); if (v !== undefined) return v;
    // (the code is the one the table gives the tone's colour when asked: two codes may share a colour)
    const of = (/** @type {number} */ tone) => { if (tone === own) return null; const c = codeRgb(tone).map((x) => x / 255); return [c[0], c[1], c[2], codeOf(c)]; }; TONES.set(own, v = [of(toneBeside(own, false)), of(toneBeside(own, true))]); return v;
}
/** What a pixel of the bed is in the grain: -1 a darker mark, 1 a lighter one, 0 the bed itself. share: how many of the cells have a mark of each kind here. */
function grainOf(s, p, share) {
    const e = p.foot * 16, long = e / Math.max(p.slant, 0.05); let a = e, b = e;   // the pixel on the face in sixteenths of a block: to its side (u) and up (v)
    if (s.dir < 2) { const l = Math.sqrt(1 - p.d.y * p.d.y) || 1, X = Math.abs(p.d.x) / l, Z = Math.abs(p.d.z) / l; a = X * long + Z * e; b = Z * long + X * e; } else a = long;
    const most = a > b ? a : b; if (most >= GRAIN_MOST[1]) return 0; if (most > GRAIN_MOST[0]) share *= (GRAIN_MOST[1] - most) / (GRAIN_MOST[1] - GRAIN_MOST[0]);
    const i = a <= 1 ? 0 : a <= 2 ? 1 : a <= 4 ? 2 : 3, j = b <= 1 ? 0 : b <= 2 ? 1 : b <= 4 ? 2 : 3;
    // (a hash of the cell's place, in plain arithmetic: an engine without JIT calls a function for every Math.imul)
    let h = (((((p.u * 16) | 0) >> i) + i * 16 + p.cx * 4096) * 40503 + ((((p.v * 16) | 0) >> j) + j * 16 + p.cy * 4096) * 48271 + (p.cz * 8 + s.dir) * 36997) | 0; h ^= h >>> 15; h = ((h & 65535) * 11291 + (h >>> 16) * 34283) | 0; h = (h ^ (h >>> 13)) & 65535;
    return h < share * 65536 ? -1 : h >= 65536 - share * 65536 ? 1 : 0;
}
/** Distance to the surface -> the share of the water's colour; WATER_FULL is where nothing shines through any more. */
const WATER_SHARE = [[0, 0.4], [8, 0.42], [20, 0.49], [36, 0.54], [47, 0.575], [60, 0.61], [76, WATER_FULL]];
/** What shines through where no bed was met within eight blocks of water (measured: a sea (0.28, 0.245, 0.146), a river (0.13, 0.09, 0.115)). The mean of the beds the photo does see was tried in its place: worse. */
const DEEP_FLOOR = [0.21, 0.165, 0.12];
/** Plants that stand in water. 0.2.1 keeps them as the map's blue. In the top cell of the water the ray meets the plant and no surface before it: such a pixel is water too, over the plant. */
const WATER_PLANTS = new Set(["seagrass", "tall_seagrass", "kelp", "kelp_plant"]), WATER_PLANT = [0.07, 0.24, 0.05];
function waterPlant(A, S, L, glow, t, out) {
    const T = A.water, m = waterShare(t), k = 1 - m / WATER_FULL, f = A.f;
    lightOf(A, S, glow ? (L > S ? L : 0) : S, glow, f);
    for (let n = 0; n < 3; n++) out[n] = (T[n] * m) / WATER_PLANT[n] * f[n] + k * f[n];
}
/**
 * The ripple: thin light streaks that all lie east to west, three to six sixteenths of a block long and one wide, strewn over the whole world by a hash of their place (no two
 * blocks alike). A pixel gets the part of it that a streak covers, so they pale by themselves where pixels grow wider than they are; one that reaches over STREAK_FAR sixteenths
 * from north to south shows none. Their mean is taken off: the water keeps its colour. STREAK: how much more of the water's own colour a streak has, in parts of the setting's ripple.
 * None is weaker than 0.6 of the strongest: the palette's steps swallowed those, and a pond stood nearly empty where the game's is full of them (see `streak` too).
 */
const STREAK = 1.8, STREAK_MEAN = 0.0825, STREAK_W = 10, STREAK_H = 3, STREAK_FAR = 3;
const mixed = (a, b, c) => { let h = Math.imul(a, 0x27d4eb2d) ^ Math.imul(b, 0x165667b1) ^ Math.imul(c, 0x9e3779b1); h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); return (h ^ (h >>> 13)) >>> 0; };
/** How much of a pixel `a` wide around x lies between `from` and `to`. */
const covered = (x, a, from, to) => { const l = Math.max(x - a / 2, from), r = Math.min(x + a / 2, to); return r > l ? (r - l) / a : 0; };
function ripple(P, q, t) {
    const d = q.d, dy = Math.abs(d.y), strength = P.state.opt.ripple; if (strength === 0 || q.water.dir > 1 || dy < 0.02) return 0;
    // the pixel on the water, in sixteenths of a block: its reach to the east (a) and to the north (b)
    const e = P.pix * t * 16, l = Math.sqrt(1 - dy * dy) || 1, X = Math.abs(d.x) / l, Z = Math.abs(d.z) / l, a = Z * e + (X * e) / dy, b = X * e + (Z * e) / dy; if (b >= STREAK_FAR) return 0;
    return strength * STREAK * streakAt((P.eye.x + d.x * t) * 16, (P.eye.z + d.z * t) * 16, a, b) * (b > STREAK_FAR / 2 ? 2 - (2 * b) / STREAK_FAR : 1);
}
/** How much of a pixel lies in a streak, less their mean. A pixel wider than a streak has it wholly or not at all: a line of one pixel without gaps, not dashes. */
function streakAt(x, z, a, b) {
    const row = Math.floor(z / STREAK_H), X0 = x + (mixed(row, 0, 5) & 15), col = Math.floor(X0 / STREAK_W), h = mixed(col, row, 0); if ((h & 15) > 10) return -STREAK_MEAN;
    const long = 3 + ((h >>> 4) & 3), from = col * STREAK_W + 1 + (((h >>> 6) & 255) % (STREAK_W - 1 - long)), n = z - row * STREAK_H, lane = (h >>> 14) % STREAK_H;
    const v = b > 1 ? (Math.abs(n - Math.min(STREAK_H - b / 2, Math.max(b / 2, lane + 0.5))) <= b / 2 ? 1 / b : 0) : covered(n, b, lane, lane + 1);
    return (v > 0 ? v * covered(X0, a, from, from + long) * (0.6 + ((h >>> 18) & 7) / 17.5) : 0) - STREAK_MEAN;
}
function waterShare(t) {
    let n = 1; while (n < WATER_SHARE.length - 1 && t > WATER_SHARE[n][0]) n++;
    const a = WATER_SHARE[n - 1], b = WATER_SHARE[n], x = (t - a[0]) / (b[0] - a[0]);
    return a[1] + (b[1] - a[1]) * (x < 0 ? 0 : x > 1 ? 1 : x);
}
const smooth = (x) => x * x * (3 - 2 * x);
/**
 * A pixel of water keeps the water's light and colour, nothing is left to say which corners of the bed are dark. But the picture sees the bed's other blocks: every cell a pixel of near
 * water met is solid, and a face's corners are shaded by those beside it, as in the open (corner_light.js). A block nobody sees shades nothing.
 */
const RIGHT = [[1, 0, 0], [1, 0, 0], [-1, 0, 0], [1, 0, 0], [0, 0, -1], [0, 0, 1]], OVER = [[0, 0, -1], [0, 0, 1], [0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0]], OUT = [[0, 1, 0], [0, -1, 0], [0, 0, -1], [0, 0, 1], [1, 0, 0], [-1, 0, 0]];
const whole = (s) => s.kind === 2 && s.dir < 6 && s.part === 0 && s.cell === null && Math.abs(s.plane - Math.round(s.plane)) < 1e-3;
const cellOf = (o, x, y, z) => ((x - Math.floor(o.x) + 512) * 1024 + (y - Math.floor(o.y) + 512)) * 1024 + (z - Math.floor(o.z) + 512);
/** Gathers the cells of the near bed: every third pixel of every third row (the smallest of its blocks is six wide), so many to a step. */
const BEDS_A_STEP = 120, BEDS_EVERY = 3;
/** The cells the picture saw, and by face its corners' shade: found once, and the last one again. */
const gathered = (crown = false) => ({ crown, solid: new Set(), faces: new Map(), x: NaN, y: 0, z: 0, dir: 0, face: 0 });
export function* bedSteps(P) {
    const A = P.state, rec = P.rec, o = P.eye, p = A.p, beds = gathered(); let n = 0;
    for (let j = 1; j < P.h; j += BEDS_EVERY) for (let i = j % 2; i < P.w; i += BEDS_EVERY) {
        const k = j * P.w + i, v = rec.over[k]; if (v === 0 || rec.overs[v].water === 0 || (rec.edge && rec.edge[k] === HOLE)) continue; const s = rec.surfaces[rec.sid[k]]; if (!whole(s)) continue;
        if (++n % BEDS_A_STEP === 0) yield;
        if (pointOn(s, o, rayInto(P.rays, i, j, P.d), P.pix, p, null) && p.t < BED_NEAR[1] * 2) beds.solid.add(cellOf(o, p.cx, p.cy, p.cz));
    }
    A.beds = beds;
}
/**
 * A face's shade under water, and a corner's on floors only: on a wall it crossed a step of the palette as a slanting edge. river: how far the water over it is a river's deep blue (0 through
 * the water's side): there earth's north and south sides are darker (EARTHEN).
 */
function underShade(P, s, kind, p, river) {
    const B = P.state.beds, side = kind.face[s.dir] ?? 1; if (s.dir > 1) return river > 0 && s.dir < 4 ? side * (1 + (kind.river - 1) * river) : side;
    if (B === null || kind.corner === 0 || !p.seen || !kind.whole) return side;
    const c = cornersOf(P, B, s, p); if (c === 0) return side; const u = p.u, v = p.v;
    return side * (1 - kind.corner * (((c & 3) * (1 - u) + ((c >> 2) & 3) * u) * (1 - v) + (((c >> 4) & 3) * (1 - u) + (c >> 6) * u) * v));
}
/**
 * Is cell k inside a crown? Of a wide part only the rim is seen; so it is if a leaf that was seen stands before it both along x and along z, up to CROWN_DEEP cells toward the eye, which is x and z
 * from it. A crown straight ahead (CROWN_AHEAD times as far one way as the other) shows its front alone, and that is enough. Asked over and under a side only: the cells beside it are seen themselves.
 * (The two numbers are enlarge.js's: its walk through a far crown's cells takes a layer to go on behind its rim by the same rule.)
 */
function before(solid, k, step) { for (let n = 1; n <= CROWN_DEEP; n++) if (solid.has(k + n * step)) return true; return false; }
const within = (solid, k, x, z) => (Math.abs(x) * CROWN_AHEAD < Math.abs(z) || before(solid, k, x > 0 ? 1048576 : -1048576)) && (Math.abs(z) * CROWN_AHEAD < Math.abs(x) || before(solid, k, z > 0 ? 1 : -1));
/** The corners' shade of the face under p, as corner_light.js packs it, by the cells the picture saw (B.solid). */
function cornersOf(P, B, s, p) {
    if (p.cx !== B.x || p.cz !== B.z || p.cy !== B.y || s.dir !== B.dir) {   // (the pixel beside it mostly shows the same face)
        B.x = p.cx; B.y = p.cy; B.z = p.cz; B.dir = s.dir;
        const key = cellOf(P.eye, p.cx, p.cy, p.cz) * 6 + s.dir; let c = B.faces.get(key);
        if (c === undefined) {
            const a = RIGHT[s.dir], b = OVER[s.dir], n = OUT[s.dir], x = p.cx + n[0], y = p.cy + n[1], z = p.cz + n[2], deep = B.crown && s.dir > 1, has = (u, v) => { const X = x + a[0] * u + b[0] * v, Z = z + a[2] * u + b[2] * v, k = cellOf(P.eye, X, y + a[1] * u + b[1] * v, Z); return B.solid.has(k) || (deep && v !== 0 && within(B.solid, k, P.eye.x - X, P.eye.z - Z)) ? 1 : 0; };
            const l = has(-1, 0), r = has(1, 0), d = has(0, -1), t = has(0, 1), at = (h, v, u, w) => (h + v === 2 ? 3 : h + v + has(u, w));
            c = at(l, d, -1, -1) | (at(r, d, 1, -1) << 2) | (at(l, t, -1, 1) << 4) | (at(r, t, 1, 1) << 6); B.faces.set(key, c);
        }
        B.face = c;
    }
    return B.face;
}
/**
 * A far crown's layers. From A.far on the shot asks no corners, and a crown was one dark lump; in the game just their shade tells its layers: a narrow one between two wide ones lies dark, the
 * wide ones stand out light. The picture saw the crown's other blocks, so those shade each other, as in the bed. Every second pixel of every second row (a block there is two pixels wide until
 * the haze takes it), so many to a step; a pixel that is passed over costs an eighth of one that is asked. The cheaper light, a negative's too, keeps the mean (FAR_LEAVES), as it does
 * without the corners' levels: a negative is looked at, not kept, and has no step to spare.
 */
const CROWNS_A_STEP = 160;
/** From a pixel of so many blocks on a far leaf has its face's mean shade; nearer its corners, so that a crown's part is light at its top and dark at its foot. */
const CROWN_MEAN = 0.6;
/** @param {any} P after preparePicture @returns {Generator<undefined, void>} */
export function* crownSteps(P) {
    const A = P.state, rec = P.rec, p = A.p; if (!A.opt.levels) return;
    const leaf = rec.surfaces.map((s) => whole(s) && leaves(s.type)); if (!leaf.includes(true)) return;
    const crowns = gathered(true); let left = CROWNS_A_STEP;
    for (let j = 0; j < P.h; j += 2) for (let i = (j >> 1) & 1, k = j * P.w + i; i < P.w; i += 2, k += 2) {
        if ((left -= 0.125) <= 0) { left = CROWNS_A_STEP; yield; }
        if (!leaf[rec.sid[k]] || rec.over[k] !== 0 || (rec.edge && rec.edge[k] === HOLE)) continue;
        left--; if (pointOn(rec.surfaces[rec.sid[k]], P.eye, rayInto(P.rays, i, j, P.d), P.pix, p, null) && p.foot >= A.far) crowns.solid.add(cellOf(P.eye, p.cx, p.cy, p.cz));
    }
    if (crowns.solid.size > 0) A.crowns = crowns;
    yield;
}
/** A colour on the way (through). */
const T1 = [0, 0, 0];
/** The sides of falling water are shaded as a block's are; what shines through has its own shade (measured on two falls, a and b). */
const FALL = [1, 1, 0.8, 0.8, 0.6, 0.6], LEDGE = 0.85, LEDGE_FAR = 1;
/**
 * A fall runs down a slope in steps, and each step shows its lit top as a light line across it. The rays pass between those tops, but they know the sides: where the side one pixel up lies
 * further back than this one, a step's top is between the two. It is lower than a pixel there: LEDGE lies between its shade and the side's.
 * In the haze (from FALL_FAR blocks to the second) it is as light as open water, LEDGE_FAR: a weaker line fell on the side's own code, and a far fall was plain.
 */
const FALL_FAR = [70, 90];
function onLedge(P, q) {
    const s = q.water, { rec } = P, up = q.k - P.w; if (s.dir < 2 || s.dir > 5 || up < 0) return false; const v = rec.over[up], o = v === 0 ? 0 : rec.overs[v].water; if (o === 0) return false;
    const a = rec.surfaces[o]; return a.dir === s.dir && (a.plane - s.plane) * (s.dir < 4 ? q.d.z : q.d.x) > 0;
}
/**
 * How deep under the surface the middle of the face lies that a pixel sees (MIDDLE[0]), and how far a ray to it goes to the surface ([1]) and through the water ([2]). The bed's tone goes by these: so
 * a block's face has one tone, and a step ends at its edge. By the pixel, the palette's steps cut slanting across the faces.
 */
const MIDDLE = [0, 0, 0];
function middle({ d, point: p, behind: s }, t, way) {
    const D = t + way, a = RIGHT[s.dir], b = OVER[s.dir], u = 0.5 - p.u, v = 0.5 - p.v, up = b[1] * v, x = d.x * D + a[0] * u, y = d.y * D + up, z = d.z * D + a[2] * u + b[2] * v, far = Math.sqrt(x * x + y * y + z * z), deep = Math.max(0.1, -way * d.y - up);
    if (y > -0.05 * far) return;   // (nearly level)
    const w = Math.min(far, (deep * far) / -y); MIDDLE[0] = deep; MIDDLE[1] = far - w; MIDDLE[2] = w;
}
/**
 * One hue for the whole bed. In the game the light and the dark faces of a river's or a pond's bed differ in lightness alone (a* and b* stay within one, over ten steps of L*). Here the light ones were
 * browner, and the palette's codes jumped between navy, teal and grey. So c, the bed's colour, becomes that of a face at a middling depth (HUE_DARK of its own, b) with as much grey light more or less.
 */
const HUE_DARK = 0.6;
function oneHue(b, c, h) {
    const d = 0.3 * (c[0] - b[0] * HUE_DARK) + 0.59 * (c[1] - b[1] * HUE_DARK) + 0.11 * (c[2] - b[2] * HUE_DARK);
    for (let n = 0; n < 3; n++) c[n] += h * (b[n] * HUE_DARK + d - c[n]);
}
export function through(P, q, out) {
    const A = P.state, f = A.f, T = A.T, L = (q.light >> 4) & 15, S = q.light & 15, glow = A.night || L > S, g = q.glass !== null && q.glass.tint ? q.glass : null;
    if (q.water === null) {
        const s = q.behind, c = q.color; if (g === null || s === null) return -1;
        if (s.flags & FLAG_EMISSIVE) f[0] = f[1] = f[2] = 1; else factors(P, s, q.point, q.light, f);
        out[0] = c[0] * f[0]; out[1] = c[1] * f[1]; out[2] = c[2] * f[2];
        lightOf(A, S, L > S ? L : glow ? 0 : S, glow, f); stain(g, q.glassPoint, f, out);
        return q.point.seen ? q.point.t : depthDistance(depthOf(P.words[q.k] >>> 0));
    }
    const t = q.waterPoint.t, v = P.plane === null ? 0 : P.plane[q.k];
    if (A.even !== null && v !== 0 && evenWater(A, P.eye.x + q.d.x * t, P.eye.z + q.d.z * t, T)) { /* T is filled */ } else if (v !== 0) { T[0] = (v >> 11) / 31; T[1] = ((v >> 5) & 63) / 63; T[2] = (v & 31) / 31; } else { const c = q.water.tint?.map(Math.round) ?? PLAINS_WATER; for (let n = 0; n < 3; n++) T[n] = c[n] / MAP_WATER[n]; }
    lightOf(A, S, glow ? q.light >> 12 : S, glow, f);
    const floor = q.behind !== null && q.point.t > t, thing = floor && q.behind.part === OWNER, bed = floor ? kindUnder(A, q.behind) : null, side = q.water.dir > 1;
    MIDDLE[0] = MIDDLE[2] = floor ? q.point.t - t : 0; MIDDLE[1] = t; if (floor && !side && !thing) { MIDDLE[0] *= Math.abs(q.d.y); if (bed.whole && q.point.seen && t < BED_NEAR[1]) middle(q, t, MIDDLE[2]); }
    const deep = MIDDLE[0], to = MIDDLE[1], way = MIDDLE[2], m = waterShare(to), k = 1 - m / WATER_FULL, c = floor ? q.color : DEEP_FLOOR, M = A.mean; for (let n = 0; n < 3; n++) T[n] = M[n] + (T[n] - M[n]) * WATER_SPREAD;
    const near = !floor || to >= BED_NEAR[1] ? 0 : to <= BED_NEAR[0] ? 1 : smooth((BED_NEAR[1] - to) / (BED_NEAR[1] - BED_NEAR[0])), kind = near > 0 ? bed : null;
    const dark = Math.exp(thing || side ? -THING_DARK * way : -BED_DARK * Math.min(DARKEST, Math.sqrt(deep * deep + SHALLOW * SHALLOW)));
    // how far the water is a river's deep blue, for a bed that goes by it (lean)
    const river = kind === null || thing ? 0 : Math.min(1, Math.max(0, (T[2] - T[0] - kind.lean[0]) / (kind.lean[1] - kind.lean[0])));
    // what a pixel of natural ground is in its grain, where that is drawn in the table's tones; elsewhere earth keeps its crumbs (GRAIN), as strong in shallow water as in deep and fading from four blocks on
    let grain = 0;
    if (floor && bed.own) {
        if (side || A.night || A.levels !== null || A.inverse) { if (bed.mark > 0 && deep < CRUMB_DEEP) { const e = 1 + markUnder(q.behind, q.point) * (bed.mark / dark) * Math.min(1, (CRUMB_DEEP - deep) / 3); c[0] *= e; c[1] *= e; c[2] *= e; } }
        else if (kind !== null && deep < GRAIN_DEEP[1] && q.point.seen) grain = grainOf(q.behind, q.point, GRAIN * near * (deep > GRAIN_DEEP[0] ? (GRAIN_DEEP[1] - deep) / (GRAIN_DEEP[1] - GRAIN_DEEP[0]) : 1));
    }
    if (floor && !bed.own && q.base && !thing) {   // the bed's pattern goes first, its faces stay (a thing in the water has no mean to go to)
        const B = q.base, e = Math.exp(-(BED_CALM + (BED_CALM_NEAR - BED_CALM) * near) * way) * (1 + (BOLD - 1) * near); c[0] = B[0] + (c[0] - B[0]) * e; c[1] = B[1] + (c[1] - B[1]) * e; c[2] = B[2] + (c[2] - B[2]) * e;
    }
    if (floor && near < 1) { const e = Math.exp(-WATER_FADE * way); for (let n = 0; n < 3; n++) T1[n] = DEEP_FLOOR[n] + (c[n] - DEEP_FLOOR[n]) * e; }
    if (kind !== null) {
        const g = way > NEAR_DEEP ? Math.exp(-WATER_FADE * (way - NEAR_DEEP)) : 1, s = thing ? 1 : 1 + (underShade(P, q.behind, kind, q.point, side ? 0 : river) - 1) * near;   // (a thing in the water has the shades of its own sides)
        for (let n = 0; n < 3; n++) { const D = DEEP_FLOOR[n], b = D + (c[n] * s * dark - D) * g; c[n] = near < 1 ? T1[n] + (b - T1[n]) * near : b; }
        if (kind.hue > 0) oneHue(q.base, c, kind.hue * near);
    } else if (floor) { c[0] = T1[0]; c[1] = T1[1]; c[2] = T1[2]; }
    const crest = ripple(P, q, t), w = (1 + crest * (kind === null ? 1 : 1 + (kind.streak - 1) * near)) * (onLedge(P, q) ? LEDGE + (LEDGE_FAR - LEDGE) * Math.min(1, Math.max(0, (t - FALL_FAR[0]) / (FALL_FAR[1] - FALL_FAR[0]))) : FALL[q.water.dir] ?? 1), lean = near * river;
    for (let n = 0; n < 3; n++) out[n] = (T[n] * m * w + c[n] * k) * f[n] * (lean === 0 ? 1 : 1 + kind.tint[n] * lean);
    // a mark of the grain has the table's next tone beside the colour's own; never on a streak, nor where the strip of bank is drawn (there its tone was asked of the table for nothing)
    if (!bank(P, q, f, out) && grain !== 0 && crest <= 0) { const tone = tonesOf(codeOf(out))[grain > 0 ? 1 : 0]; if (tone !== null) { out[0] = tone[0]; out[1] = tone[1]; out[2] = tone[2]; A.toned = tone; } }
    if (g !== null && q.glassPoint.t < t) stain(g, q.glassPoint, f, out);
    return t;
}
/**
 * Water stands a ninth of a block lower than the ground round it, and over it a strip of the far bank's side shows; the capture meets the water's cell at its top. So a pixel whose ray would pass the
 * bank before it is down at the water shows that side, where the strip has half of the pixel and more (a mixed pixel stood out as a pale line: every other edge is sharp).
 * The bank is the wall of the bed that this very pixel sees behind the water. (Looked for up the column instead it was, in the pool's corners, a block that touches the corner only: green notches in a rim of sand.)
 */
const LOW = 1 / 9, BANK_LEAST = 0.6;
/** @returns {boolean} whether the pixel is the bank's now */
function bank(P, q, f, out) {
    const d = q.d, s = q.water, dy = -d.y, t = q.waterPoint.t; if (s.dir !== 0 || dy < 0.02) return false;
    const run = LOW / dy, step = Math.max(1e-6, (P.pix * t * Math.sqrt(1 - dy * dy)) / dy), far = run + step / 2; if (run < BANK_LEAST * step) return false;   // along the ray: over the strip, and from row to row
    // where the capture struck nothing behind the water, the pixel below may know the wall
    const rec = P.rec, under = q.k + P.w; let r = wallUnder(q.behind); if (q.behind === null && under < rec.sid.length && rec.over[under] !== 0) r = wallUnder(rec.surfaces[rec.sid[under]]);
    if (r === null) return false; const o = P.eye, to = r.dir < 4 ? (r.plane - o.z) / d.z - t : (r.plane - o.x) / d.x - t; if (!(to < far)) return false;
    const a = Math.max(0, to - step / 2), m = (Math.min(run, to + step / 2) - a) / (to + step / 2 - a); if (!(m >= 0.5)) return false;
    const A = P.state, p = A.p, c = A.c; let b = A.banks.get(r); if (b === undefined) A.banks.set(r, b = bankOf(P, r));
    if (!pointOn(r, o, d, P.pix, p, null)) return false;
    p.i = q.k % P.w; p.j = (q.k / P.w) | 0; p.cy = Math.ceil(s.plane) - 1; p.v = Math.min(0.99, Math.max(1 - LOW, p.y - p.cy)); p.y = p.cy + p.v;
    c[0] = b.base[0]; c[1] = b.base[1]; c[2] = b.base[2]; if (b.painter !== null) b.painter.color(r, p, b.base, c);
    for (let n = 0; n < 3; n++) out[n] = c[n] * f[n];
    return true;
}
/** The side of a block that a pixel sees under water, or null. */
const wallUnder = (s) => (s !== null && s.kind === 2 && s.dir > 1 && whole(s) ? s : null);
function bankOf(P, r) {
    const c = baseColor(P.ctx, r.kind, r.albedo, r.fc, r.flags, [0, 0, 0]); base(P, r, c); const o = P.surfaces?.of ? P.surfaces.of(r.type, false) ?? null : null;
    return { base: c, painter: o !== null && o.color ? o : null };
}
/**
 * Stained glass: its dye's colour laid evenly over what is behind it, thicker along the frame and the glints. Measured on one recorded screen: light blue and red panes, each before
 * three backgrounds, give one share in all three channels, and the dyes' own colours. 0.2.1 only darkens what is behind (by at most 40 %). Its light is taken to be that of what is behind.
 */
const STAIN = 0.395, STAIN_FRAME = 0.64;
function stain(g, p, f, out) {
    const m = STAIN + (STAIN_FRAME - STAIN) * frameOf(g, p), w = (m * (FALL[g.dir] ?? 1)) / 255;
    for (let n = 0; n < 3; n++) out[n] = out[n] * (1 - m) + g.tint[n] * w * f[n];
}
/** The same before the sky. */
export function glass(P, g, p, out) { const A = P.state; if (g.tint) { lightOf(A, A.open, A.open, false, A.f); stain(g, p, A.f, out); } }
/**
 * The finished colour's code: the one that looks nearest (palette.js). A tree's pixel takes the nearest green one, as 0.2.1's leaves do at every light, until the haze has
 * GREEN_HAZE of it: from there on it fades as the game's trees do. 0: from the first haze on; 0.5: a far tree stays green until it is the land's outline; Infinity: always.
 * Cherry and pale oak are no green trees, nor are those that keep their own tint; and what another add-on's leaves look like is not known.
 */
export const GREEN_HAZE = 0;
const NOT_GREEN = /^(cherry|pale_oak)_leaves$/;
const greenLeaf = (/** @type {string} */ name) => !name.includes(":") && !NOT_GREEN.test(name) && !OWN_TINT.has(name);
export function code(P, rgb, i, j) {
    const t = P.t; if (t === 0) { const m = P.state.toned; return rgb[0] === m[0] && rgb[1] === m[1] && rgb[2] === m[2] ? m[3] : codeOf(rgb); }   // (no block, or one behind something: water with a mark of its bed's grain, whose code is known)
    const A = P.state, k = j * P.w + i;
    if (t <= A.greenTo) { const id = P.rec.sid[k]; if ((A.green[id] || greenOr(P, id)) === 2) return greenCodeOf(rgb); }
    return P.soft !== null && t >= P.soft.from && i > 0 && j > 0 ? calmCode(rgb, P.codes[k - 1], P.codes[k - P.w]) : codeOf(rgb);
}
/** By surface, asked once: 2 a green tree's leaves (its mark comes from its light, factors), 1 any other. */
function greenOr(P, id) { const s = P.rec.surfaces[id], A = P.state; return (A.green[id] = (A.marks.get(s) & 1) === 1 && greenLeaf(bare(s.type)) ? 2 : 1); }
