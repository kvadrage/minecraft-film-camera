// The other processes of the darkroom. They develop from the same film as the colour picture and are drawn like it: what differs is the light a level gives (night)
// and the last step, where a finished colour becomes a code (air.code). Infrared alone has no patterns: it reads the pixel words once the thin things and the mobs
// have joined them. draw.js asks PROCESSES how a process is made. Nothing here holds a picture's state: that lies in the picture (P.state) or in the generator.
import { groundOf, IR_HAZE, IR_RAMP, irLevel, NIGHT_EXP, NIGHT_GAIN, NIGHT_RAMP, nightBrightness, pixelColor, rampColor, rgbCode } from "../develop.js";
import { depthDistance, depthOf, FLAG_EMISSIVE, FLAG_GLASS, FLAG_WATER, flagsOf, HEAT_NONE, HEAT_ORGANIC, heatOf, KIND_BLOCK, KIND_HAZE, KIND_SKY, kindOf } from "../pixel.js";
import { skyColorAt } from "../sky.js";
import * as air from "./air.js";
import { codeOf } from "./palette.js";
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
    },
    sky(/** @type {any} */ P, /** @type {any} */ d, /** @type {number} */ word, /** @type {number} */ i, /** @type {number} */ j, /** @type {number[]} */ out) {
        const { ctx, state: A } = P;
        const far = air.landAt(P, i, j); if (far > 0) { A.n[0] = A.n[1] = A.n[2] = A.levels[A.open] * luma(air.LAND_TONE[0], air.LAND_TONE[1], air.LAND_TONE[2]); night.haze(P, A.n, far, d, out); return; }
        if (kindOf(word) === KIND_HAZE && ctx.hazeSky && depthOf(word) > 0) {   // the frame's ground past the land that was read: it fades as that land does
            const g = groundOf(ctx, word, i, j); if (g !== null && !g.sky) { A.n[0] = A.n[1] = A.n[2] = ctx.ground.night; night.haze(P, A.n, g.t, d, out); return; }
        }
        pixelColor(air.skyOf(P, i, j), word, i, j, A.T); out[0] = out[1] = out[2] = nightOf(luma(A.T[0], A.T[1], A.T[2]));
    },
    haze(/** @type {any} */ P, /** @type {number[]} */ c, /** @type {number} */ t, /** @type {{x: number, y: number, z: number}} */ d, /** @type {number[]} */ out) {
        const A = P.state; let y = luma(c[0], c[1], c[2]);
        if (t > A.fog0) {
            const s = t >= A.fog1 ? 1 : (t - A.fog0) / (A.fog1 - A.fog0); let to = A.fogNight;
            if (d.y > 0) { const q = skyColorAt(A.behind, d); to = nightOf(luma(q[0], q[1], q[2]) / 255); }
            y += (to - y) * s * s;
        }
        out[0] = out[1] = out[2] = y < 0 ? 0 : y > 1 ? 1 : y;
    },
    code(/** @type {any} */ P, /** @type {number[]} */ c) { const o = P.state.T; rampColor(NIGHT_RAMP, luma(c[0], c[1], c[2]), o); return codeOf(o); },
};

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
 * deep: how much water, in blocks along the ray, a thing in it shows through at most (without it the water's own colour hides it).
 * Plain objects: an engine without JIT reads them faster than a module's namespace.
 * @type {Readonly<Record<string, Readonly<{ air: any, size?: readonly [number, number], light?: import("./settings.js").AirOptions, heat?: (P: any, codes: Uint16Array) => Generator<undefined, void>, deep?: number }>>>}
 */
export const PROCESSES = Object.freeze({
    color: Object.freeze({ air: { ...air } }),
    bw: Object.freeze({ air: { ...air, code: greyCode } }),
    night: Object.freeze({ air: night }),
    ir: Object.freeze({ air: { ...air }, heat: heatSteps, deep: IR_WATER }),
    negative: Object.freeze({ air: { ...air, code: inverseCode }, size: NEGATIVE.size, light: NEGATIVE.air }),
});
