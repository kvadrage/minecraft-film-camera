// The other processes of the darkroom. They develop from the same film as the colour picture and are drawn like it: what differs is the light a level gives (night)
// and the last step, where a finished colour becomes a code (air.code). Infrared alone has no patterns: it reads the pixel words once the thin things and the mobs
// have joined them. draw.js asks PROCESSES how a process is made. Nothing here holds a picture's state: that lies in the picture (P.state) or in the generator.
import { groundOf, IR_HAZE, IR_RAMP, irLevel, NIGHT_EXP, NIGHT_GAIN, nightBrightness, pixelColor, rampColor, rgbCode } from "../develop.js";
import { depthDistance, depthOf, FLAG_EMISSIVE, FLAG_GLASS, FLAG_WATER, flagsOf, HEAT_NONE, HEAT_ORGANIC, heatOf, KIND_BLOCK, KIND_HAZE, KIND_SKY, kindOf } from "../pixel.js";
import { skyColorAt } from "../sky.js";
import * as air from "./air.js";
import { CLONE, OWNER } from "./compose.js";
import { codeOf } from "./palette.js";
import { infoOf, rayInto } from "./picture.js";
import { SETTINGS } from "./settings.js";

const luma = (/** @type {number} */ r, /** @type {number} */ g, /** @type {number} */ b) => 0.299 * r + 0.587 * g + 0.114 * b;

// ---- black and white ----
/** The greys' page (codes 4096 ... 4351), and the step between two greys used: 65 of the 256. With all of them no picture fits a snapshot without being made simpler. */
const GREYS = 4096, GREY_STEP = 4;
const greyCode = (/** @type {any} */ _P, /** @type {number[]} */ c) => GREYS + Math.min(255, GREY_STEP * Math.round(Math.round(255 * luma(c[0], c[1], c[2])) / GREY_STEP));

// ---- negatives ----
/** An undeveloped frame is looked at, not kept: smaller than the snapshot and with the cheaper light, whatever setting it was shot with. Another size may be asked of developSteps. */
export const NEGATIVE = Object.freeze({ size: SETTINGS.cheaper.picture, air: SETTINGS.cheaper.air });
function inverseCode(/** @type {any} */ P, /** @type {number[]} */ c) { const o = P.state.T; o[0] = 1 - c[0]; o[1] = 1 - c[1]; o[2] = 1 - c[2]; return codeOf(o); }

// ---- night ----
/** 0.2.1's night curve on a brightness 0..1 (develop.js nightCurve). */
const nightOf = (/** @type {number} */ y) => Math.min(1, y ** NIGHT_EXP * NIGHT_GAIN);
/**
 * The greens of a night picture, dark to light, each with the brightness it begins at: of all codes along NIGHT_RAMP one for every step of lightness the eye sees (4 to 11 in
 * CIELAB). Two of one lightness and a slightly other green drew edges that mean nothing and took bytes.
 */
export const GREENS = Object.freeze([[0, 0x020], [0.0454, 0x131], [0.0867, 0x141], [0.1332, 0x151], [0.1897, 0x262], [0.25, 0x272], [0.313, 0x283], [0.3836, 0x293], [0.4588, 0x3a4], [0.535, 0x4b5], [0.6138, 0x6c6], [0.6974, 0x7d7], [0.7861, 0x9e8], [0.9025, 0xcfb]]);
const START = Float64Array.from(GREENS, (g) => g[0]), LAST = GREENS.length - 1, MIDDLE = START.map((v, n) => (v + (n === LAST ? 1 : START[n + 1])) / 2);
/** Which of them a brightness is drawn in. */
const stepOf = (/** @type {number} */ y) => { let n = 0; while (n < LAST && y >= START[n + 1]) n++; return n; };
/** How much of the way to the middle of its step a face's mean goes (0: it stays, 1: wholly), and how strong the pattern on it is. Less than 0.4 of the way, and a mark that is hardly there turns a face near a border; weaker marks, and a lawn is one plain green. */
const SNAP = 0.45, MARKS = 1;
/** The sky's brightness changes by at most so much from row to row: a face keeps clear of the greens of the sky round it, not only of that right behind it. */
const SKY_ROWS = 0.003;
/**
 * A lit face on the few greens. A pattern swings round its face's mean: where that lies near the border of two greens, a mark that is hardly there turned whole bricks to
 * another green, and a roof came out in patches. So the mean goes toward the middle of its green first, and the marks from there.
 * A face that ends in the sky never takes the sky's own green, nor does a mark on it cross over: by day a chimney stands out by its colour, here a third of it had just the
 * brightness of the sky and was gone. A face of the sky's green goes one green up or down.
 * @param {number} m the face's mean @param {number} y the pixel's own @param {number} side 0: the face ends nowhere in the sky; 1: it is on the whole brighter than the sky it ends in, -1: darker
 * @param {number} sky the brightness of the sky along this ray
 */
export function onGreens(m, y, side, sky) {
    const n = stepOf(m), mid = MIDDLE[n], v = m + (mid - m) * SNAP + (y - m) * MARKS; if (side === 0) return v;
    const lo = stepOf(Math.max(0, sky - SKY_ROWS)), hi = stepOf(sky + SKY_ROWS);
    if (n > hi || (n >= lo && side > 0 && hi < LAST)) { const u = n > hi ? v : v + MIDDLE[hi + 1] - mid; return u < START[hi + 1] ? START[hi + 1] : u; }
    if (n < lo || lo > 0) { const u = n < lo ? v : v + MIDDLE[lo - 1] - mid; return u < START[lo] ? u : START[lo] - 1e-6; }
    return v;
}
/**
 * Night vision: the picture's brightness, one number in all three channels, on 0.2.1's green ramp.
 * Its haze is not 0.2.1's. The fog has the horizon's colour, the brightest of the evening sky, and the night curve lifts it far over the sky higher up: a mountain ended in a
 * rim brighter than the sky behind it, in bands. Here land fades into the sky behind it (without the sun's and the moon's discs: those stand behind the land), so its outline
 * can only sink into it; and it fades by the square of the fog's share, for on this curve a little pale haze covers as much as a lot does by day.
 */
const night = {
    ...air,
    prepare(/** @type {any} */ P, /** @type {any} */ options) {
        air.prepare(P, options); const A = P.state, { env, skyless } = P.ctx;   // the sky this picture has (air.js snapSky)
        A.levels = Float64Array.from({ length: 16 }, (_, L) => nightBrightness(L, skyless));
        A.behind = { ...env, discs: false }; A.fogNight = nightOf(luma(env.fog[0], env.fog[1], env.fog[2]) / 255); A.n = [0, 0, 0];
        /** the mean of the face just lit, or -1, and its side of the sky's brightness (factors) */ A.tone = -1; A.side = 0;
        /** by surface: its mean by day, -1: not asked yet; and its side (edgeSteps) */ A.tones = new Float32Array(P.rec.surfaces.length).fill(-1); A.sides = new Int8Array(P.rec.surfaces.length);
    },
    sky(/** @type {any} */ P, /** @type {any} */ d, /** @type {number} */ word, /** @type {number} */ i, /** @type {number} */ j, /** @type {number[]} */ out) {
        const { ctx, state: A } = P;
        const far = air.landAt(P, i, j); if (far > 0) { A.n[0] = A.n[1] = A.n[2] = A.levels[A.open] * luma(air.LAND_TONE[0], air.LAND_TONE[1], air.LAND_TONE[2]); night.haze(P, A.n, far, d, out); return; }
        if (kindOf(word) === KIND_HAZE && ctx.hazeSky && depthOf(word) > 0) {   // the frame's ground past the land that was read: it fades as that land does
            const g = groundOf(ctx, word, i, j); if (g !== null && !g.sky) { A.n[0] = A.n[1] = A.n[2] = ctx.ground.night; night.haze(P, A.n, g.t, d, out); return; }
        }
        pixelColor(air.skyOf(P, i, j), word, i, j, A.T); out[0] = out[1] = out[2] = nightOf(luma(A.T[0], A.T[1], A.T[2]));
    },
    factors(/** @type {any} */ P, /** @type {any} */ s, /** @type {any} */ p, /** @type {number} */ light, /** @type {number[]} */ out) {
        air.factors(P, s, p, light, out); const A = P.state, k = p.j * P.w + p.i;
        if (s.kind !== KIND_BLOCK || s.part === OWNER || P.rec.over[k] !== 0) { A.tone = -1; return; }   // (what compose.js drew has no mean of its own)
        const id = s.part === CLONE ? s.id0 : P.rec.sid[k]; A.tone = toneOf(P, id) * out[0]; A.side = A.sides[id];
    },
    haze(/** @type {any} */ P, /** @type {number[]} */ c, /** @type {number} */ t, /** @type {{x: number, y: number, z: number}} */ d, /** @type {number[]} */ out) {
        const A = P.state, m = A.tone, side = m < 0 ? 0 : A.side; let y = luma(c[0], c[1], c[2]), to = A.fogNight; A.tone = -1;
        if (d.y > 0 && (t > A.fog0 || side !== 0)) to = skyAlong(A, d);
        if (m >= 0) y = onGreens(m, y, side, to);
        if (t > A.fog0) { const s = t >= A.fog1 ? 1 : (t - A.fog0) / (A.fog1 - A.fog0); y += (to - y) * s * s; }
        out[0] = out[1] = out[2] = y < 0 ? 0 : y > 1 ? 1 : y;
    },
    code: (/** @type {any} */ _P, /** @type {number[]} */ c) => GREENS[stepOf(c[0])][1],
};

/** The night's brightness of the sky along ray d, without the sun and the moon. */
function skyAlong(/** @type {any} */ A, /** @type {any} */ d) { const q = skyColorAt(A.behind, d); return nightOf(luma(q[0], q[1], q[2]) / 255); }
/** The mean brightness by day of surface number id: of the ground its pattern lies on. */
function toneOf(/** @type {any} */ P, /** @type {number} */ id) {
    const T = P.state.tones; if (T[id] >= 0) return T[id];
    const q = infoOf(P, id), b = q.painter?.ground?.(q.s) ?? q.base; return (T[id] = luma(b[0], b[1], b[2]));
}
/** Rows a step takes. */
const EDGE_ROWS = 6;
/** Finds the faces that end in the sky, and whether each is on the whole brighter or darker than the sky it ends in. @param {any} P after preparePicture @returns {Generator<undefined, void>} */
function* edgeSteps(P) {
    const { w, h, words, rec, state: A } = P, sum = new Float32Array(rec.surfaces.length), out = [0, 0, 0], d = { x: 0, y: 0, z: 0 }, p = { i: 0, j: 0, u: 0.5, v: 0.5, foot: 1, t: 0 };
    for (let j = 0; j < h; j++) {
        if (j % EDGE_ROWS === EDGE_ROWS - 1) yield;
        for (let i = 0, k = j * w; i < w; i++, k++) {
            if (words[k] >>> 30 !== KIND_SKY) continue;
            for (let n = 0; n < 4; n++) {
                if (n === 0 ? i === 0 : n === 1 ? i === w - 1 : n === 2 ? j === 0 : j === h - 1) continue; const q = n === 0 ? k - 1 : n === 1 ? k + 1 : n === 2 ? k - w : k + w;
                if (words[q] >>> 30 !== KIND_BLOCK || rec.over[q] !== 0) continue; const id = rec.sid[q], s = rec.surfaces[id]; if (s.part !== 0) continue;
                p.i = q % w; p.j = (q / w) | 0; air.factors(P, s, p, rec.light[q], out); sum[id] += toneOf(P, id) * out[0] - skyAlong(A, rayInto(P.rays, i, j, d)); A.sides[id] = 1;
            }
        }
    }
    for (let id = 0; id < sum.length; id++) if (sum[id] < 0) A.sides[id] = -1;
}

// ---- infrared ----
/**
 * Far land has one heat. A surface is warm (grass, leaves) or not (earth, stone), nothing between; where a pixel is wide beside a block, a slope of both came out as red and
 * purple specks. So from a pixel of LAND_FROM blocks on, and wholly from LAND_WHOLE on, a land's pixel takes the mean heat of the land round it at about its distance. The means
 * lie in a coarse grid over the picture, HEAT_CELLS squares wide, and over the distance, HEAT_BAND depth codes deep (a third farther each); between their middles they run evenly.
 * What tells itself apart by its heat keeps it, at any distance, and warms nothing round it: animals and players, light, fire; and things seen through glass.
 */
/** Heat has no water colour to fade into, so a mob would glow from the bottom of the sea: it shows through as much water as in 0.2.1's infrared, 8 blocks along the ray. */
export const IR_WATER = 8;
const LAND_FROM = 0.15, LAND_WHOLE = 0.4, HEAT_CELLS = 18, HEAT_BAND = 2;
/** Two levels nearer than this look the same: the pixel keeps the code of its own. */
const HEAT_SAME = 0.004;
/** The heat level of a pixel word, as 0.2.1's. */
const heatLevel = (/** @type {number} */ word) => (kindOf(word) === KIND_SKY ? 0 : kindOf(word) === KIND_HAZE ? IR_HAZE : irLevel(word));
const isLand = (/** @type {number} */ word) => kindOf(word) === KIND_BLOCK && heatOf(word) > HEAT_NONE && heatOf(word) <= HEAT_ORGANIC && (flagsOf(word) & (FLAG_EMISSIVE | FLAG_GLASS)) === 0;
/** Pixels a step takes: the first pass only reads, the second looks up the grid. */
const READS = 240, PIXELS = 60;
/** The codes of the infrared picture, from the words the picture has after compose. @param {any} P @param {Uint16Array} codes @returns {Generator<undefined, void>} */
function* heatSteps(P, codes) {
    const { w, words, pix } = P, size = w / HEAT_CELLS, X = HEAT_CELLS + 2, Y = Math.ceil(P.h / size) + 2, Z = 32 / HEAT_BAND + 2, o = [0, 0, 0];
    // land, and land under water, which are two: a waterfall does not blend with its cliff
    const sum = new Float32Array(2 * X * Y * Z), many = new Float32Array(2 * X * Y * Z), own = new Map(), wet = (/** @type {number} */ word) => (flagsOf(word) & FLAG_WATER ? Z : 0);
    for (let k = 0; k < codes.length; k++) {
        if (k % READS === READS - 1) yield;
        const word = words[k] >>> 0, v = heatLevel(word); let c = own.get(v);
        if (c === undefined) { rampColor(IR_RAMP, v, o); own.set(v, c = rgbCode(o[0], o[1], o[2])); }
        codes[k] = c; if (!isLand(word)) continue;
        const i = k % w, j = (k - i) / w, n = ((wet(word) + ((depthOf(word) / HEAT_BAND) | 0) + 1) * Y + ((j / size) | 0) + 1) * X + ((i / size) | 0) + 1; sum[n] += v; many[n]++;
    }
    for (let k = 0; k < codes.length; k++) {
        if (k % PIXELS === PIXELS - 1) yield;
        const word = words[k] >>> 0; if (!isLand(word)) continue;
        const dc = depthOf(word), foot = pix * depthDistance(dc); if (foot < LAND_FROM) continue;
        // the eight squares round the pixel's place; its own is always one of them
        const i = k % w, j = (k - i) / w, x = (i + 0.5) / size + 0.5, y = (j + 0.5) / size + 0.5, z = (dc + 0.5) / HEAT_BAND + 0.5, a = x | 0, b = y | 0, c = z | 0, p = x - a, q = y - b, r = z - c, at = wet(word) + c; let s = 0, m = 0;
        for (let u = 0; u < 8; u++) { const n = ((at + (u >> 2)) * Y + b + ((u >> 1) & 1)) * X + a + (u & 1), f = (u & 1 ? p : 1 - p) * (u & 2 ? q : 1 - q) * (u & 4 ? r : 1 - r); s += sum[n] * f; m += many[n] * f; }
        const v = irLevel(word), to = (s / m - v) * (foot >= LAND_WHOLE ? 1 : (foot - LAND_FROM) / (LAND_WHOLE - LAND_FROM));
        if (Math.abs(to) >= HEAT_SAME) { rampColor(IR_RAMP, v + to, o); codes[k] = codeOf(o); }
    }
}

/**
 * How each process is made. air: what picture.js asks for light, haze and codes; size, light: where they are not the film's own setting's; heat: the picture comes from its words;
 * ahead: what it has to know of the whole picture before the first pixel is painted; deep: how much water, in blocks along the ray, a thing in it shows through at most (without it the water's own colour hides it).
 * Plain objects: an engine without JIT reads them faster than a module's namespace.
 * @type {Readonly<Record<string, Readonly<{ air: any, size?: readonly [number, number], light?: import("./settings.js").AirOptions, ahead?: (P: any) => Generator<undefined, void>, heat?: (P: any, codes: Uint16Array) => Generator<undefined, void>, deep?: number }>>>}
 */
export const PROCESSES = Object.freeze({
    color: Object.freeze({ air: { ...air } }),
    bw: Object.freeze({ air: { ...air, code: greyCode } }),
    night: Object.freeze({ air: night, ahead: edgeSteps }),
    ir: Object.freeze({ air: { ...air }, heat: heatSteps, deep: IR_WATER }),
    negative: Object.freeze({ air: { ...air, code: inverseCode }, size: NEGATIVE.size, light: NEGATIVE.air }),
});
