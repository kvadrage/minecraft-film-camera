// The finer picture codes. 0.2.1 has 4,096 colours (16 levels a channel) and 256 greys on the font pages E2-F2; five pages are free (F3, F4, F6, F7, F8:
// 1,280 glyphs of any exact colour each). They stand where a photo needs small steps: the sky at every hour and in rain, land fading into it, plain ground
// colours, leaves and water (tools/build-photo-palette.mjs, from our own sky model and light, round ground tones and the biomes' water colours as commonly
// published; no picture and no game file was used). A code is still U+E200 +
// code, so page F5 (v0.1's pictures) is left out. A picture with these codes needs a new picture version: an older add-on has no glyph for them.
// The code is chosen by how near it LOOKS (CIELAB) over all three groups: rounding every channel by itself, as 0.2.1 does, is what turns a smooth dusk into
// purple and teal bands.
import { EXTRA_HEX } from "../../data/photo_palette_v1.js";
import { LEVELS } from "../develop.js";

const PAGES = [4352, 4608, 5120, 5376, 5632];   // F3 F4 F6 F7 F8
export const CODE_COUNT = 5888, EXTRA_COUNT = EXTRA_HEX.length / 6;
export const extraCode = (n) => PAGES[n >> 8] + (n & 255);
const isExtra = (c) => (c >= 4352 && c < 4864) || (c >= 5120 && c < 5888);
const EXTRA = Uint8Array.from({ length: 3 * EXTRA_COUNT }, (_, i) => parseInt(EXTRA_HEX.slice(2 * i, 2 * i + 2), 16));
/** The colour a code shows, 0..255 per channel. @param {number} c */
export function codeRgb(c) {
    if (c < 4096) return [LEVELS[c >> 8], LEVELS[(c >> 4) & 15], LEVELS[c & 15]];
    if (c < 4352) return [c - 4096, c - 4096, c - 4096];
    if (!isExtra(c)) throw new RangeError("no glyph for code " + c);
    const n = 3 * (c < 4864 ? c - 4352 : c - 4608);
    return [EXTRA[n], EXTRA[n + 1], EXTRA[n + 2]];
}

// CIELAB of an 8-bit colour, by tables
const LIN = Float64Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
const f3 = (t) => (t > 0.008856452 ? Math.cbrt(t) : (903.2962963 * t + 16) / 116);
export function lab(r, g, b, o = [0, 0, 0]) {
    const R = LIN[r], G = LIN[g], B = LIN[b], y = f3(0.2126729 * R + 0.7151522 * G + 0.072175 * B);
    o[0] = 116 * y - 16; o[1] = 500 * (f3((0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047) - y); o[2] = 200 * (y - f3((0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883));
    return o;
}

// The extra codes and the greys lie in cells of CELL units, cell after cell (FROM: where each begins in PLACE, L a b, and WHO, the code), so that three
// neighbours along b* are one run; of the 4,096 only the eight around a colour count (LAB444: their places)
const CELL = 4, SPAN = 80, HALF = 40, COUNT = EXTRA_COUNT + 256, PLACE = new Float64Array(3 * COUNT), WHO = new Uint16Array(COUNT), FROM = new Uint16Array(27 * SPAN * SPAN + 1), t0 = [0, 0, 0], LAB444 = new Float64Array(3 * 4096);
const cellOf = (l, a, b) => (Math.floor(l / CELL) * SPAN + Math.floor(a / CELL) + HALF) * SPAN + Math.floor(b / CELL) + HALF;
{
    const all = []; const put = (code, r, g, b) => { lab(r, g, b, t0); all.push([cellOf(t0[0], t0[1], t0[2]), code, t0[0], t0[1], t0[2]]); };
    for (let n = 0; n < EXTRA_COUNT; n++) put(extraCode(n), EXTRA[3 * n], EXTRA[3 * n + 1], EXTRA[3 * n + 2]);
    for (let v = 0; v < 256; v++) put(4096 + v, v, v, v);
    all.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    for (let n = 0, c = 0; c < FROM.length; c++) { while (n < COUNT && all[n][0] < c) n++; FROM[c] = n; }
    all.forEach((x, n) => { WHO[n] = x[1]; PLACE.set(x.slice(2), 3 * n); });
    for (let c = 0; c < 4096; c++) LAB444.set(lab(LEVELS[c >> 8], LEVELS[(c >> 4) & 15], LEVELS[c & 15], t0), 3 * c);
}
const DOWN = Uint8Array.from({ length: 256 }, (_, v) => { let k = 0; while (k < 14 && LEVELS[k + 1] <= v) k++; return k; });

/** Calls f(L, a, b, code) for every code near the 8-bit colour. */
export function codesNear(R, G, B, f) {
    lab(R, G, B, t0); const r = DOWN[R], g = DOWN[G], b = DOWN[B], home = cellOf(t0[0], t0[1], t0[2]);
    for (let n = 0; n < 8; n++) { const c = ((r + (n >> 2)) << 8) | ((g + ((n >> 1) & 1)) << 4) | (b + (n & 1)); f(LAB444[3 * c], LAB444[3 * c + 1], LAB444[3 * c + 2], c); }
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) { const k = home + (x * SPAN + y) * SPAN; if (k > 0 && k < FROM.length - 2) for (let i = FROM[k - 1]; i < FROM[k + 2]; i++) f(PLACE[3 * i], PLACE[3 * i + 1], PLACE[3 * i + 2], WHO[i]); }
}
const byte = (v) => (v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0), memo = new Map(), q = [0, 0, 0], MEMO_MAX = 60000;
/**
 * The codes a colour can have are looked up by its 8 bits a channel. Where that rounding (at most SLACK in CIELAB) could decide between two codes, all of them
 * are kept and the exact colour decides: else a slow gradient, such as a dusk sky or the light around a torch, flips to and fro between two codes, a row at a time.
 */
const SLACK = 0.7, HUE = 0.07, some = new Uint16Array(COUNT + 8), far = new Float64Array(COUNT + 8);
/** light: how many times a step in lightness counts (calmCode); the answer's L* is so many times as large. */
function lookUp(R, G, B, light) {
    lab(R, G, B, q); const L = q[0], A = q[1], E = q[2], r = DOWN[R], g = DOWN[G], b = DOWN[B], home = cellOf(L, A, E); let best = 1e9, limit = 1e9, count = 0, at = 0;
    // CIELAB calls a dark blue and a dark teal near: the added codes there are the water's, and blue wool in shade turned to sea. So there an added code has to be of the same hue
    const blue = L < 25 && E < -15, side = HUE * Math.sqrt(A * A + E * E);
    // a place below 4,096 is one of the 4,096, the others stand 4,096 higher; a code farther than the best by twice SLACK can never win
    for (let n = 0; n < 8; n++) {
        const c = ((r + (n >> 2)) << 8) | ((g + ((n >> 1) & 1)) << 4) | (b + (n & 1)), x = (LAB444[3 * c] - L) * light, y = LAB444[3 * c + 1] - A, z = LAB444[3 * c + 2] - E, d = x * x + y * y + z * z;
        if (d < limit) { some[count] = c; far[count++] = d; if (d < best) { best = d; at = c; limit = (Math.sqrt(d) + 2 * SLACK) ** 2; } }
    }
    for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) {
        const k = home + (u * SPAN + v) * SPAN; if (k < 1 || k > FROM.length - 3) continue;
        for (let i = FROM[k - 1], end = FROM[k + 2]; i < end; i++) {
            const x = (PLACE[3 * i] - L) * light, d0 = x * x; if (d0 >= limit) continue; const a = PLACE[3 * i + 1], e = PLACE[3 * i + 2], y = a - A, z = e - E, d = d0 + y * y + z * z;
            if (d < limit && !(blue && Math.abs(a * E - A * e) > side * Math.sqrt(a * a + e * e))) { some[count] = 4096 + i; far[count++] = d; if (d < best) { best = d; at = 4096 + i; limit = (Math.sqrt(d) + 2 * SLACK) ** 2; } }
        }
    }
    const p = at < 4096 ? LAB444 : PLACE, o = 3 * (at & 4095), x = p[o] * light, y = p[o + 1], z = p[o + 2], own = at < 4096 ? at : WHO[at - 4096]; let l = null;
    for (let n = 0; n < count; n++) {
        const c = some[n]; if (c === at || far[n] >= limit) continue; const s = c < 4096 ? LAB444 : PLACE, i = 3 * (c & 4095), D = Math.sqrt((s[i] * light - x) ** 2 + (s[i + 1] - y) ** 2 + (s[i + 2] - z) ** 2);
        if (D > 0 && far[n] - best < 2 * D * SLACK * light) (l ??= [x, y, z, own]).push(s[i] * light, s[i + 1], s[i + 2], c < 4096 ? c : WHO[c - 4096]);   // (far - best) / 2D: how far the plane between the two is
    }
    return l ?? own;
}
/**
 * The owner's rule for trees, as 0.2.1 tests it: a code is green when its green lies at least one of the 16 levels above its red and its blue. The nearest such code
 * for a colour whose own code is not: among the finer codes near it and the 4,096 with the green up to two levels higher or one lower.
 */
const levelOf = (v) => { let k = 0; while (k < 15 && 2 * v >= LEVELS[k] + LEVELS[k + 1]) k++; return k; }, LEVEL = Uint8Array.from({ length: 256 }, (_, v) => levelOf(v)), greens = new Map();
export function isGreen(code) { const c = codeRgb(code), g = LEVEL[c[1]]; return g > LEVEL[c[0]] && g > LEVEL[c[2]]; }
const GREEN = new Int8Array(6400).fill(-1), greenAt = (c) => (GREEN[c] < 0 ? (GREEN[c] = isGreen(c) ? 1 : 0) : GREEN[c]) === 1;
export function greenCodeOf(rgb) {
    const own = codeOf(rgb); if (greenAt(own)) return own;
    const R = byte(rgb[0]), G = byte(rgb[1]), B = byte(rgb[2]), m = (R << 16) | (G << 8) | B; let c = greens.get(m); if (c !== undefined) return c;
    lab(R, G, B, q); const L = q[0], A = q[1], E = q[2], r = LEVEL[R], g = LEVEL[G], b = LEVEL[B]; let best = 1e9;
    for (let y = Math.max(1, g - 1); y <= Math.min(15, g + 2); y++) for (let u = 0; u < 2; u++) for (let v = 0; v < 2; v++) {
        const x = Math.min(r, y - 1) - u, z = Math.min(b, y - 1) - v; if (x < 0 || z < 0) continue;
        const k = (x << 8) | (y << 4) | z, i = 3 * k, d = (LAB444[i] - L) ** 2 + (LAB444[i + 1] - A) ** 2 + (LAB444[i + 2] - E) ** 2; if (d < best) { best = d; c = k; }
    }
    const home = cellOf(L, A, E);
    for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) {
        const k = home + (u * SPAN + v) * SPAN; if (k < 1 || k > FROM.length - 3) continue;
        for (let i = FROM[k - 1], end = FROM[k + 2]; i < end; i++) { const d = (PLACE[3 * i] - L) ** 2 + (PLACE[3 * i + 1] - A) ** 2 + (PLACE[3 * i + 2] - E) ** 2; if (d < best && greenAt(WHO[i])) { best = d; c = WHO[i]; } }
    }
    if (greens.size > MEMO_MAX) greens.clear(); greens.set(m, c); return c;
}
/** The bounds of a tone beside a code (toneBeside), and the tones found so far. */
const TONE_LEAN = 0.8, TONE_STEP = [2, 4], TONE_HUE = 0.25, TONE_ACROSS = 1.5, TONE_ALONG = [-2, 3], besides = new Map();
/** The 4,096 in the order of their whole L*: those of lightness l stand at BY_LIGHT[l] ... BY_LIGHT[l + 1] of LIGHT444. */
const LIGHT444 = new Uint16Array(4096), BY_LIGHT = new Uint16Array(102);
{
    const at = new Uint16Array(101); for (let c = 0; c < 4096; c++) BY_LIGHT[Math.floor(LAB444[3 * c]) + 1]++;
    for (let l = 0; l < 101; l++) { BY_LIGHT[l + 1] += BY_LIGHT[l]; at[l] = BY_LIGHT[l]; } for (let c = 0; c < 4096; c++) LIGHT444[at[Math.floor(LAB444[3 * c])]++] = c;
}
/**
 * The table's next tone beside a code, lighter (`up`) or darker: what a mark on a plain face can be where the face's own tone is one code and the codes round it lie 3 to 8 apart (air.js: the grain of a
 * bed under water). It is the nearest code that is lighter (darker) by TONE_LEAN L* at least, a step the eye sees and still reads as the same face (TONE_STEP: CIELAB with the hue's
 * distance counted TONE_HUE times, for in a mark of a pixel the eye reads light and dark), and of the face's own colour: no more than TONE_ACROSS beside the code's line of hue (a step to the side
 * is a speck of another colour, pink or violet on a pond's sand), and along that line no more than the first TONE_ALONG greyer (in a deep blue a greyer speck reads purple, on a pond's sand it is
 * dirt) nor the second richer. Both are counted with their sign from the code's own place: a tone on the far side of grey (reddish, 0.9 darker, on a swamp's grey-green gravel) is as much greyer
 * as it lies from the code. A grey has no line of hue: any way is across. In the game's own water a speck 2 L* lighter or darker than its bed is about 1 richer or greyer. The table has few
 * tones so near, and from about 3 on a richer one is a speck of another colour: petrol on a pond's earth (3.1 to 3.5 richer), teal on clay and gravel (3.8 to 6.9, some of them hardly lighter or
 * darker at all); what a river's gravel and a pond's stone have for a darker tone is 2.6 and 2.9 richer, and reads as a grain. Where the table has none: the code itself.
 * @param {number} code @param {boolean} up @returns {number}
 */
export function toneBeside(code, up) {
    const key = code * 2 + (up ? 1 : 0); let c = besides.get(key); if (c !== undefined) return c;
    const rgb = codeRgb(code), o = lab(rgb[0], rgb[1], rgb[2]), L = o[0], A = o[1], E = o[2], C = Math.hypot(A, E), sign = up ? 1 : -1; let best = TONE_STEP[1] ** 2; c = code;
    const take = (/** @type {number} */ l, /** @type {number} */ a, /** @type {number} */ e, /** @type {number} */ who) => {
        const light = (l - L) * sign, x = a - A, y = e - E, far = light * light + TONE_HUE * (x * x + y * y); if (light < TONE_LEAN || far >= best || far < TONE_STEP[0] ** 2 || who === code) return;
        if (C > 0) { const along = (A * x + E * y) / C; if (Math.abs(A * y - E * x) / C > TONE_ACROSS || along < TONE_ALONG[0] || along > TONE_ALONG[1]) return; } else if (Math.hypot(x, y) > TONE_ACROSS) return;
        best = far; c = who;
    };
    // of the 4,096 those as light as a step may make it (among dark ones a tone within reach stands up to six levels off in a channel); of the others the cells round it, as far as a step may go
    const home = cellOf(L, A, E), from = Math.max(0, Math.floor(up ? L + TONE_LEAN : L - TONE_STEP[1])), to = Math.min(100, Math.floor(up ? L + TONE_STEP[1] : L - TONE_LEAN));
    for (let i = BY_LIGHT[from], end = BY_LIGHT[to + 1]; i < end; i++) { const k = LIGHT444[i]; take(LAB444[3 * k], LAB444[3 * k + 1], LAB444[3 * k + 2], k); }
    for (let u = -1; u <= 1; u++) for (let v = -2; v <= 2; v++) { const k = home + (u * SPAN + v) * SPAN; if (k < 2 || k > FROM.length - 4) continue; for (let i = FROM[k - 2], end = FROM[k + 3]; i < end; i++) take(PLACE[3 * i], PLACE[3 * i + 1], PLACE[3 * i + 2], WHO[i]); }
    besides.set(key, c); return c;
}
const lin = (v) => { const x = v <= 0 ? 0 : v >= 1 ? 255 : v * 255, n = x | 0; return n === 255 ? 1 : LIN[n] + (LIN[n + 1] - LIN[n]) * (x - n); };
let r0 = -1, g0 = -1, b0 = -1, c0 = 0;
/** Empties the table of colours seen (for timing a first photo). */
export function forget() { memo.clear(); r0 = -1; }
/** CIELAB of a colour 0..255 that is no whole number. */
export function labOf(r, g, b) {
    const x = lin(r / 255), y = lin(g / 255), z = lin(b / 255), w = f3(0.2126729 * x + 0.7151522 * y + 0.072175 * z);
    return [116 * w - 16, 500 * (f3((0.4124564 * x + 0.3575761 * y + 0.1804375 * z) / 0.95047) - w), 200 * (w - f3((0.0193339 * x + 0.119192 * y + 0.9503041 * z) / 1.08883))];
}
/** Where a code's L a b stand: below 4,096 in LAB444, the others in PLACE. */
const SEAT = new Uint16Array(CODE_COUNT); for (let n = 0; n < COUNT; n++) SEAT[WHO[n]] = n;
/**
 * The code of a pixel of far land. Its colours slide slowly through dull tones, where the codes lie two or three steps apart: the nearest one jumps from grey to pink to green from pixel to pixel, and a hazy
 * mountain is mottled. What the eye reads there is light and dark. So a step in lightness counts LIGHT times, and the pixel keeps the code of the one before it or over it, whichever is nearer, as long as
 * that lies within CALM of its own colour; only else it takes the nearest. (That also saves two look-ups of three.) By night a hill's light and dark sides are themselves no farther apart
 * than that, and it was one flat patch: under the lightness DIM (as it counts here) the way shrinks with the light.
 */
const CALM = 4.5 * 4.5, LIGHT = 2, DIM = 30, FAR_LAND = 1 << 24;
export function calmCode(rgb, before, over) {
    const x = lin(rgb[0]), y = lin(rgb[1]), z = lin(rgb[2]), w = f3(0.2126729 * x + 0.7151522 * y + 0.072175 * z), L = (116 * w - 16) * LIGHT, a = 500 * (f3((0.4124564 * x + 0.3575761 * y + 0.1804375 * z) / 0.95047) - w), e = 200 * (w - f3((0.0193339 * x + 0.119192 * y + 0.9503041 * z) / 1.08883));
    let best = L < DIM ? CALM * (L / DIM) * (L / DIM) : CALM, c = -1;
    for (let n = 0; n < 2; n++) {
        const q = n === 0 ? before : over; if (q === c) continue; const T = q < 4096 ? LAB444 : PLACE, i = 3 * (q < 4096 ? q : SEAT[q]), u = T[i] * LIGHT - L, v = T[i + 1] - a, m = T[i + 2] - e, d = u * u + v * v + m * m;
        if (d < best) { best = d; c = q; }
    }
    if (c >= 0) return c;
    const R = byte(rgb[0]), G = byte(rgb[1]), B = byte(rgb[2]), k = FAR_LAND | (R << 16) | (G << 8) | B; let l = memo.get(k);
    if (l === undefined) { if (memo.size > MEMO_MAX) memo.clear(); memo.set(k, l = lookUp(R, G, B, LIGHT)); }
    if (typeof l === "number") return l; best = 1e9;
    for (let i = 0; i < l.length; i += 4) { const d = (l[i] - L) ** 2 + (l[i + 1] - a) ** 2 + (l[i + 2] - e) ** 2; if (d < best) { best = d; c = l[i + 3]; } }
    return c;
}
/** The code whose colour looks nearest to (r, g, b), 0..1 per channel. */
export function nearestCode(r, g, b) { one[0] = r; one[1] = g; one[2] = b; return codeOf(one); }
const one = [0, 0, 0];
/** The same for the colour in an array (a call less for every pixel). */
export function codeOf(rgb) {
    const r = rgb[0], g = rgb[1], b = rgb[2];
    if (r === r0 && g === g0 && b === b0) return c0;
    r0 = r; g0 = g; b0 = b;
    const R = r <= 0 ? 0 : r >= 1 ? 255 : (r * 255 + 0.5) | 0, G = g <= 0 ? 0 : g >= 1 ? 255 : (g * 255 + 0.5) | 0, B = b <= 0 ? 0 : b >= 1 ? 255 : (b * 255 + 0.5) | 0, m = (R << 16) | (G << 8) | B; let l = memo.get(m);
    if (l === undefined) { if (memo.size > MEMO_MAX) memo.clear(); memo.set(m, l = lookUp(R, G, B, 1)); }
    if (typeof l === "number") return c0 = l;
    const x = lin(r), y = lin(g), z = lin(b), w = f3(0.2126729 * x + 0.7151522 * y + 0.072175 * z), L = 116 * w - 16, a = 500 * (f3((0.4124564 * x + 0.3575761 * y + 0.1804375 * z) / 0.95047) - w), e = 200 * (w - f3((0.0193339 * x + 0.119192 * y + 0.9503041 * z) / 1.08883));
    let best = 1e9; for (let i = 0; i < l.length; i += 4) { const d = (l[i] - L) ** 2 + (l[i + 1] - a) ** 2 + (l[i + 2] - e) ** 2; if (d < best) { best = d; c0 = l[i + 3]; } }
    return c0;
}
