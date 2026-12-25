// The air of a photo: soft light, haze by the exact distance, a sky without bands, better water. What the capture keeps for it: corner_light.js.
import { SKIES } from "../../data/photo_skies_v1.js";
import { lightFactors, openSkyLevel } from "../develop.js";
import { depthDistance, depthOf, FLAG_EMISSIVE } from "../pixel.js";
import { skyColorAt } from "../sky.js";
import { LEAF_TEXTURE, LEAF_SHADE, MAP_WATER, PLAINS_WATER, NIGHT, bare, leaves } from "./looks.js";
import { codeOf, greenCodeOf, labOf } from "./palette.js";
import { frameOf } from "./patterns.js";
import { today, baseColor, rayInto } from "./picture.js";
import { pointOn, createPoint } from "./surface.js";

// ── while it is developed ──
/** What block light adds to the sky's, by its level 0 ... 15 (parts of full daylight; levels 1 ... 12 measured on the game's night screen against the same view by day). */
export const BLOCK_LIGHT = [[0, 0, 0], [0.066, 0.045, 0.019], [0.106, 0.073, 0.03], [0.145, 0.103, 0.045], [0.19, 0.14, 0.063], [0.248, 0.19, 0.09], [0.302, 0.243, 0.12], [0.362, 0.303, 0.157], [0.42, 0.36, 0.2],
    [0.475, 0.42, 0.25], [0.545, 0.505, 0.33], [0.6, 0.57, 0.39], [0.67, 0.655, 0.485], [0.76, 0.75, 0.6], [0.88, 0.875, 0.78], [1, 1, 1]];
/** How much of its light a corner loses per solid cell beside it (measured: 0.2; 0.135 among leaves). */
const CORNER = 0.2, CORNER_LEAVES = 0.135;
/**
 * What the corners take from a face too far for corners of its own (softFoot) that was asked nothing: tops, undersides and leaves, by the mean over such faces of our 22
 * views read at any distance. It sets in slowly, over the next doubling of the distance: a wide lawn has no edge there. Sides: see roughly.
 */
const FAR = [0.965, 0.9, 1, 1, 1, 1], FAR_LEAVES = [0.936, 0.946, 0.928, 0.928, 0.928, 0.928];
const FOG_END = 110;
/**
 * The last blocks before the photo's own reach melt halfway into the sky behind them (the fog has the horizon's colour, the sky higher up is bluer): no hill stands
 * cut off in the air. Two recorded screens show no land past 104 blocks where the photo has some, four show it going on; melting it whole costs dE .04 on the exam, half .02.
 */
const MELT = 8, MELT_SKY = 0.5;
/** Land is softened from a pixel of so many blocks on, and wholly from the second (core/picture.js softPixels): at 240 x 180 from 47 blocks on. */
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
    /** @type {any} */
    const A = P.state = { opt: options, sky: [], levels: null, fog0: P.ctx.env.fogStart, fog1: P.ctx.env.fogEnd, fog: P.ctx.env.fog.map((v) => v / 255), open: openSkyLevel(P.header.tod, P.header.wx), night: openSkyLevel(P.header.tod, P.header.wx) < NIGHT, banks: new Map(), d: { x: 0, y: 0, z: 0 }, p: createPoint(), c: [0, 0, 0], green: new Map(), greenTo: 0, marks: new Map(), f: [0, 0, 0], T: [0, 0, 0] };
    for (let S = 0; S < 16; S++) { const o = [0, 0, 0]; lightFactors(S, S, P.ctx.skyless, P.ctx.day, o); A.sky[S] = o; }
    A.far = (options.softFoot * (P.header.shot ?? P.header.h)) / P.header.h;   // the rows it was shot with: an enlarged picture has smaller pixels than the shot
    // the game's clear fog is whole at 110 blocks; where the photo's own reach ends a little earlier it is whole there, so that the reach leaves no edge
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
    const reach = P.header.reach; if (reach >= 90 && reach < A.fog1) A.fog1 = reach;
    A.greenTo = A.fog0 + GREEN_HAZE * (A.fog1 - A.fog0);
    A.melt = reach >= 90 && !P.ctx.env.uw ? A.fog1 - MELT : Infinity;
}
/**
 * The daylight colour of leaves and of the grass block's top from the tint itself. 0.2.1 kept them as the nearest of its 223 entries on 16 levels: three or
 * four unlike greens in one crown. A crown stays green whatever the biome (the owner's rule): its green is at least LEAF_GREEN times its red.
 */
const LEAF_GREEN = 1.15;
/** Leaves that keep the engine's own tint and are not held green: the savanna's acacias, olive as in the game (green 0.95 x red). Empty: every tree is held green. */
export const OWN_TINT = new Set(["acacia_leaves"]);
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
export function sky(P, d, word, i, j, out) { today.sky(P, d, word, i, j, out); }
function lightOf(A, S, level, glow, out) {
    if (A.levels !== null) {
        const n = level | 0, a = A.levels[n], v = a + (A.levels[n < 15 ? n + 1 : 15] - a) * (level - n); out[0] = out[1] = out[2] = glow && A.levels[S] > v ? A.levels[S] : v; return;
    }
    if (!glow) { const n = level | 0, x = level - n, a = A.sky[n], b = A.sky[n < 15 ? n + 1 : 15]; out[0] = a[0] + (b[0] - a[0]) * x; out[1] = a[1] + (b[1] - a[1]) * x; out[2] = a[2] + (b[2] - a[2]) * x; return; }
    const n = level | 0, x = level - n, a = BLOCK_LIGHT[n], b = BLOCK_LIGHT[n < 15 ? n + 1 : 15], q = A.sky[S];
    for (let c = 0; c < 3; c++) { const v = q[c] + a[c] + (b[c] - a[c]) * x; out[c] = v > 1 ? 1 : v; }
}
/** What a surface is to the light, asked once a picture: 1 leaves, 2 a plant that stands in water, 0 any other. */
function markOf(A, s) { const m = s.kind !== 2 ? 0 : WATER_PLANTS.has(bare(s.type)) ? 2 : leaves(s.type) ? 1 : 0; A.marks.set(s, m); return m; }
export function factors(P, s, p, light, out) {
    const A = P.state, L = (light >> 4) & 15, S = light & 15, glow = A.night || L > S, k = p.j * P.w + p.i, mark = A.marks.get(s) ?? markOf(A, s);
    if (mark === 2 && P.rec.over[k] === 0) { waterPlant(A, S, L, glow, p.t, out); return; }
    const own = L > S ? L : glow ? 0 : S; if (s.kind !== 2) { lightOf(A, S, own, glow, out); return; }
    // no plane: a stored frame leaves out one that is all 0 (the cheaper form without water in view); the corners' shade is in the light's high byte
    const m = (P.plane === null ? 0 : P.plane[k]) || 0x1111 * own, c = light >> 8, e = P.rec.ends ? P.rec.ends[k] : 0, a = m & 15; let u = p.u < 0 ? 0 : p.u > 1 ? 1 : p.u, v = p.v < 0 ? 0 : p.v > 1 ? 1 : p.v;
    if (e !== 0) { if ((e & 3) !== 0) u = (e & 3) - 1; if (e > 3) v = (e >> 2) - 1; }   // a finer pixel beside the face the capture saw (core/enlarge.js endsOf)
    lightOf(A, S, m === a * 0x1111 ? a : (a * (1 - u) + ((m >> 4) & 15) * u) * (1 - v) + (((m >> 8) & 15) * (1 - u) + (m >> 12) * u) * v, glow, out);
    if (c === 0) {
        if (p.foot < A.far || s.part > 0 || s.dir > 5 || s.plane % 1 !== 0) return;
        const g = mark === 1 ? FAR_LEAVES[s.dir] : 1 - (1 - FAR[s.dir]) * Math.min(1, p.foot / A.far - 1); if (g < 1) { out[0] *= g; out[1] *= g; out[2] *= g; } return;
    }
    if (p.foot >= A.far) { u = 0.5; v = 0.5; }   // a pixel covers much of the face: its mean shade
    const f = 1 - (mark === 1 ? CORNER_LEAVES : CORNER) * (((c & 3) * (1 - u) + ((c >> 2) & 3) * u) * (1 - v) + (((c >> 4) & 3) * (1 - u) + (c >> 6) * u) * v);
    out[0] *= f; out[1] *= f; out[2] *= f;
}
export function haze(P, c, t, d, out) {
    const A = P.state, g = A.fog; let x = c[0], y = c[1], z = c[2];
    if (t > A.fog0) { const s = t >= A.fog1 ? 1 : (t - A.fog0) / (A.fog1 - A.fog0); x += (g[0] - x) * s; y += (g[1] - y) * s; z += (g[2] - z) * s; }
    if (t > A.melt && d.y > 0) {
        const q = skyColorAt(P.ctx.env, d); let m = (t - A.melt) / MELT; m = m >= 1 ? 1 : m * m * (3 - 2 * m);
        x += (g[0] + (q[0] / 255 - g[0]) * MELT_SKY - x) * m; y += (g[1] + (q[1] / 255 - g[1]) * MELT_SKY - y) * m; z += (g[2] + (q[2] / 255 - g[2]) * MELT_SKY - z) * m;
    }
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
/** How fast the pattern of the bed (not its colour and shade) goes with the way through the water, per block: seen through waves it is only unrest. */
const BED_CALM = 0.35;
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
 * The ripple: soft crests, about three quarters of a block apart and longer than wide, drawn by two crossing waves of our own over the whole world (every four
 * blocks the same). It fades out before a pixel is half a crest wide, and its mean is nothing: the water keeps its colour.
 */
const RIPPLE_MEAN = 0.1526, CREST_K = 1.35, TAU = 2 * Math.PI;
function crest(x, z) {
    const a = Math.sin(TAU * (0.5 * x + 1.25 * z + 0.2 * Math.sin(TAU * (0.75 * x - 0.25 * z)))), b = Math.sin(TAU * (z - 0.75 * x + 0.2 * Math.sin(TAU * (0.25 * x + 0.5 * z)))), s = (0.6 * a + 0.4 * b - 0.2) / 0.8;
    return s <= 0 ? 0 : s * s * (3 - 2 * s);
}
/** The swell under the crests: longer waves (two to three blocks), so they stay where a pixel is too wide for a crest; as strong as SWELL of the ripple. */
const SWELL = 0.35, SWELL_K = 0.4;
const swell = (x, z) => 0.6 * Math.sin(TAU * (0.125 * x + 0.375 * z + 0.25 * Math.sin(TAU * (0.25 * x - 0.0625 * z)))) + 0.4 * Math.sin(TAU * (0.3125 * z - 0.25 * x + 0.25 * Math.sin(TAU * (0.125 * x + 0.1875 * z))));
function ripple(P, q, t) {
    const dy = Math.abs(q.d.y), strength = P.state.opt.ripple; if (strength === 0 || q.water.dir > 1 || dy < 0.02) return 0;
    const wide = (P.pix * t) / dy, a = (0.5 - CREST_K * wide) / 0.3, b = (0.5 - SWELL_K * wide) / 0.3; if (b <= 0) return 0;
    const x = P.eye.x + q.d.x * t, z = P.eye.z + q.d.z * t, long = SWELL * (b > 1 ? 1 : b) * swell(x, z);
    return strength * (a <= 0 ? long : long + (a > 1 ? 1 : a) * (crest(x, z) - RIPPLE_MEAN));
}
function waterShare(t) {
    let n = 1; while (n < WATER_SHARE.length - 1 && t > WATER_SHARE[n][0]) n++;
    const a = WATER_SHARE[n - 1], b = WATER_SHARE[n], x = (t - a[0]) / (b[0] - a[0]);
    return a[1] + (b[1] - a[1]) * (x < 0 ? 0 : x > 1 ? 1 : x);
}
/** The sides of falling water are shaded as a block's are; what shines through has its own shade (measured on two falls, a and b). */
const FALL = [1, 1, 0.8, 0.8, 0.6, 0.6];
export function through(P, q, out) {
    const A = P.state, f = A.f, T = A.T, L = (q.light >> 4) & 15, S = q.light & 15, glow = A.night || L > S, g = q.glass !== null && q.glass.tint ? q.glass : null;
    if (q.water === null) {
        const s = q.behind, c = q.color; if (g === null || s === null) return -1;
        if (s.flags & FLAG_EMISSIVE) f[0] = f[1] = f[2] = 1; else factors(P, s, q.point, q.light, f);
        out[0] = c[0] * f[0]; out[1] = c[1] * f[1]; out[2] = c[2] * f[2];
        lightOf(A, S, L > S ? L : glow ? 0 : S, glow, f); stain(g, q.glassPoint, f, out);
        return q.point.seen ? q.point.t : depthDistance(depthOf(P.words[q.k] >>> 0));
    }
    const t = q.waterPoint.t, m = waterShare(t), v = P.plane === null ? 0 : P.plane[q.k];
    if (A.even !== null && v !== 0 && evenWater(A, P.eye.x + q.d.x * t, P.eye.z + q.d.z * t, T)) { /* T is filled */ } else if (v !== 0) { T[0] = (v >> 11) / 31; T[1] = ((v >> 5) & 63) / 63; T[2] = (v & 31) / 31; } else { const c = q.water.tint?.map(Math.round) ?? PLAINS_WATER; for (let n = 0; n < 3; n++) T[n] = c[n] / MAP_WATER[n]; }
    lightOf(A, S, glow ? q.light >> 12 : S, glow, f);
    const floor = q.behind !== null && q.point.t > t, k = 1 - m / WATER_FULL, c = floor ? q.color : DEEP_FLOOR, M = A.mean; for (let n = 0; n < 3; n++) T[n] = M[n] + (T[n] - M[n]) * WATER_SPREAD;
    if (floor && q.base) { const e = Math.exp(-BED_CALM * (q.point.t - t)); for (let n = 0; n < 3; n++) c[n] = q.base[n] + (c[n] - q.base[n]) * e; }   // the bed's pattern goes first, its faces stay
    if (floor) { const e = Math.exp(-WATER_FADE * (q.point.t - t)); for (let n = 0; n < 3; n++) c[n] = DEEP_FLOOR[n] + (c[n] - DEEP_FLOOR[n]) * e; }
    const w = (1 + ripple(P, q, t)) * (FALL[q.water.dir] ?? 1);
    for (let n = 0; n < 3; n++) out[n] = (T[n] * m * w + c[n] * k) * f[n];
    bank(P, q, f, out);
    if (g !== null && q.glassPoint.t < t) stain(g, q.glassPoint, f, out);
    return t;
}
/**
 * Water stands a ninth of a block lower than the ground round it, and over it a strip of the far bank's side shows; the capture meets the water's cell at its top. So a pixel whose ray would pass the
 * bank before it is down at the water shows that side, by the share of the pixel the strip has. Which bank, the picture knows: it is the first pixel up the column that is no water (a block's top at the
 * water's height, or a wall that rises from it: under a wall of grass lies earth).
 */
const LOW = 1 / 9, BANK_LEAST = 0.25, EARTH_UNDER = /^(grass_block|podzol|mycelium|grass_path|dirt_path|farmland)$/, FACE_CODE = [0, 3, 1, 1, 2, 2];
function bank(P, q, f, out) {
    const d = q.d, s = q.water, dy = -d.y, t = q.waterPoint.t; if (s.dir !== 0 || dy < 0.02) return;
    const run = LOW / dy, step = Math.max(1e-6, (P.pix * t * Math.sqrt(1 - dy * dy)) / dy), far = run + step / 2; if (run < BANK_LEAST * step) return;   // along the ray: over the strip, and from row to row
    const o = P.eye, x = o.x + d.x * t, z = o.z + d.z * t;
    if (Math.min(d.x === 0 ? 9 : ((d.x > 0 ? Math.floor(x) + 1 : Math.ceil(x) - 1) - x) / d.x, d.z === 0 ? 9 : ((d.z > 0 ? Math.floor(z) + 1 : Math.ceil(z) - 1) - z) / d.z) > far) return;
    const A = P.state, rec = P.rec, W = P.w; let k = q.k, r = null;
    for (let n = Math.ceil(run / step) + 2; n > 0; n--) {
        k -= W; if (k < 0) return;
        if (rec.over[k] !== 0 && rec.overs[rec.over[k]].water !== 0) continue;
        r = rec.surfaces[rec.sid[k]]; if (r.kind === 2 && r.part === 0 && r.dir < 6) break;
        r = null;   // a plant, an animal: look past it
    }
    if (r === null) return;
    let dir = r.dir, plane = r.plane, to = 0;
    if (dir === 0) {
        if (Math.abs(plane - s.plane) > 0.13) return;
        const e = rayInto(P.rays, k % W, (k / W) | 0, A.d), u = (plane - o.y) / e.y, X = Math.floor(o.x + e.x * u) + (d.x > 0 ? 0 : 1), Z = Math.floor(o.z + e.z * u) + (d.z > 0 ? 0 : 1);
        const a = d.x === 0 ? -9 : (X - x) / d.x, b = d.z === 0 ? -9 : (Z - z) / d.z;
        if (a > b) { dir = d.x > 0 ? 5 : 4; plane = X; to = a; } else { dir = d.z > 0 ? 2 : 3; plane = Z; to = b; }
    } else if (dir === 1) return; else to = dir < 4 ? (plane - z) / d.z : (plane - x) / d.x;
    if (!(to > -step && to < far)) return;
    const a = Math.max(0, to - step / 2), m = (Math.min(run, to + step / 2) - a) / (to + step / 2 - a); if (!(m > 0)) return;
    let by = A.banks.get(r); if (by === undefined) A.banks.set(r, by = []);
    const b = by[dir] ??= bankOf(P, r, dir), p = A.p, c = A.c; b.s.plane = plane;
    if (!pointOn(b.s, o, d, P.pix, p, null)) return;
    p.i = q.k % W; p.j = (q.k / W) | 0; p.cy = Math.ceil(s.plane) - 1; p.v = Math.min(0.99, Math.max(1 - LOW, p.y - p.cy)); p.y = p.cy + p.v;
    c[0] = b.base[0]; c[1] = b.base[1]; c[2] = b.base[2]; if (b.painter !== null) b.painter.color(b.s, p, b.base, c);
    for (let n = 0; n < 3; n++) out[n] += (c[n] * f[n] - out[n]) * m;
}
function bankOf(P, r, dir) {
    const s = { ...r, dir, fc: FACE_CODE[dir], cell: null }; if (r.dir !== 0 && EARTH_UNDER.test(bare(r.type))) s.type = "minecraft:dirt";
    const c = baseColor(P.ctx, s.kind, s.albedo, s.fc, s.flags, [0, 0, 0]); base(P, s, c); const o = P.surfaces?.of ? P.surfaces.of(s.type, false) ?? null : null;
    return { s, base: c, painter: o !== null && o.color ? o : null };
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
    const A = P.state, k = j * P.w + i, s = P.rec.surfaces[P.rec.sid[k]];
    if (s === undefined || s.kind !== 2 || P.rec.over[k] !== 0 || A.marks.get(s) !== 1 || P.t > A.greenTo) return codeOf(rgb);
    let g = A.green.get(s); if (g === undefined) A.green.set(s, g = greenLeaf(bare(s.type)));
    return g ? greenCodeOf(rgb) : codeOf(rgb);
}
