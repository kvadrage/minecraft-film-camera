// Generates the frozen tables of 0.3's photo: scripts/data/photo_palette_v1.js (the colours of the free font pages: 256 a page, placed by k-means in CIELAB, the
// 4,352 codes of 0.2 standing still) and photo_skies_v1.js (the ready-made skies a frame's sky is moved to: the finer codes stand on just those). Everything they
// are placed on comes from our own model: core/sky.js, core/develop.js's light, round ground tones, the biomes' water colours as commonly published.
// No picture and no view of the bench is read here.
//   node tools/build-photo-palette.mjs            writes both files (the same bytes at every run)
//   node tools/build-photo-palette.mjs --check    compares them instead: exit 1 when one differs
//   ... [--colours 1280] [--out <folder>]         another number of colours, another place: for comparisons only, the tables are frozen
//   node tools/build-photo-palette.mjs --stats [<photo_palette_v1.js>...]    the mean CIELAB error by family, over colours nothing was placed on
// Tried and worse: codes for the sky of any second instead of 48 skies (with a low sun the hue zigzags: rings round the set sun); two groups of codes of their own
// for sky and land; a* and b* counting 1.3 to 2.6 times (steps in lightness instead of hue); 0.64 of the weight for the sky (the day's land loses more than dusk wins).
// And in 0.3.3, taken back: the 196 colours the water holds (more than half of the weight nearest to them is the water's, and no colour of the sky above the horizon takes them) placed anew on water as
// core/photo/air.js draws it (open seas of every water, beds by face and depth, every hour). Near beds by day came a fifth nearer to their codes, but the codes are not free: walked from one block away
// into the fog at 130 hours and weathers, the open seas of 64 waters take every one of them (the eight common waters' seas 85 of the 1,280 by day, 542 under a low sun), and a calm sea at sunset fell
// from one tone into two. Whoever tries again: the sky's codes are those a ray in ANY direction takes, under the horizon too (the set sun's glow is drawn there), through palette.js's lookup with its
// slack; and each water's sea at each hour is looked at by itself, in made-up scenes: a mean hides it, and so do the recorded films. CLAUDE.md, "The table of colours stays 0.3.0's".
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { skyColorAt, skyEnv } from "../src/behavior_pack/scripts/core/sky.js";
import { basisFromRotation, rayCamera, rayDir } from "../src/behavior_pack/scripts/core/raymath.js";
import { codeColor, dayLight, lightFactors, openSkyLevel } from "../src/behavior_pack/scripts/core/develop.js";
import { BLOCK_LIGHT } from "../src/behavior_pack/scripts/core/photo/air.js";

const OLD = 4352, SKIES = 48, SEED = 5, ROUNDS = 40;
/** How much each family of colours counts when the codes are placed; the land takes the rest. */
const SKY = 0.55, WATER = 0.11, TORCH = 0.09, PLANTS = 0.12;

// ── what a photo shows: when and where it looks, and common ground, water and plants in the light and the haze of that sky ──
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const base = { v: 1, w: 160, h: 120, pal: 1, mode: "plain", zoom: 1, vfov: 60, tele: 0, dim: "minecraft:overworld", biome: "minecraft:plains", tod: 6000, day: 3, moon: 0, wx: "clear", uw: 0, eye: [0, 70, 0], yaw: 0, pitch: 0, reach: 108 };
/** The hours and weathers a photo is taken at: [share, header fields]. For placing the codes the low sun counts more than its share of photos: there the sky has the most colours. */
const HOURS = {
    day: [[1, () => ({ tod: 6000 })]], sunset: [[1, (r) => ({ tod: 11300 + r() * 1700 })]], dusk: [[1, (r) => ({ tod: 13000 + r() * 900 })]], sunrise: [[1, (r) => ({ tod: 22100 + r() * 1900 })]],
    night: [[1, () => ({ tod: 18000 })]], rain: [[0.75, () => ({ tod: 6000, wx: "rain" })], [0.25, (r) => ({ tod: 12000 + r() * 1800, wx: "rain" })]],
};
const mix = (l) => l.flatMap(([share, name]) => HOURS[name].map(([p, f]) => [share * p, f]));
const PLACING = mix([[0.22, "day"], [0.24, "sunset"], [0.24, "dusk"], [0.18, "sunrise"], [0.04, "night"], [0.08, "rain"]]);
const PHOTOS = mix([[0.46, "day"], [0.13, "sunset"], [0.13, "dusk"], [0.08, "sunrise"], [0.08, "night"], [0.12, "rain"]]);
function header(r, times = PHOTOS) {
    let x = r(), pickd = times[0][1]; for (const [p, f] of times) { if (x < p) { pickd = f; break; } x -= p; }
    const h = { ...base, ...pickd(r), pitch: -28 + r() * 48, yaw: r() * 360 - 180 };
    if (r() < 0.35) h.yaw = (h.tod < 6000 || h.tod > 18000 ? -90 : 90) + (r() - 0.5) * 70; // toward the low sun
    return h;
}
// common ground as plain means (0..255, by day, the top face): grass, dirt, stone, sand, planks, logs, leaves, snow, brick, water, terracotta ...; round figures, no measured table
const GROUND = [[82, 106, 51], [96, 67, 48], [126, 126, 126], [219, 207, 163], [143, 119, 72], [108, 83, 50], [185, 165, 120], [116, 74, 60], [128, 128, 128], [58, 82, 24], [48, 72, 20], [70, 95, 44], [38, 60, 38], [150, 150, 152], [240, 250, 251], [70, 70, 74], [160, 90, 60], [36, 84, 150], [200, 120, 60], [170, 170, 172]];
/** Grass and leaves of any biome: a tint between the driest and the wettest, times a round texture mean. */
const green = (r) => { const x = r(), y = r(); return r() < 0.5 ? [(118 + 72 * x) * 0.56, (190 - 8 * x) * 0.56, (84 + 40 * y) * 0.58] : [(46 + 48 * x) * 0.87, (94 - 6 * x) * 0.87, (22 + 26 * y) * 0.88]; };
/** [colour, contrast of its pattern, how common] : round figures */
const COMMON_GROUND = [[[82, 106, 51], 0.113, 5], [null, 0.28, 4], [null, 0.113, 1.5], [[134, 96, 67], 0.19, 3], [[126, 126, 126], 0.085, 2], [[126, 126, 126], 0.22, 1], [[162, 131, 79], 0.17, 2.5], [[115, 85, 49], 0.15, 1.5], [[108, 83, 50], 0.29, 1.5], [[219, 207, 163], 0.05, 1.5], [[150, 90, 74], 0.156, 1]];
/** Half of it any ground of any biome, evenly, as before; half the common materials with their pattern. */
const EVEN = 0.5;
const pickOf = (r) => { if (r() < EVEN) return [r() < 0.35 ? green(r) : GROUND[Math.floor(r() * GROUND.length)], 0.08]; let t = COMMON_GROUND.reduce((a, m) => a + m[2], 0) * r(); for (const m of COMMON_GROUND) { t -= m[2]; if (t <= 0) return [m[0] ?? green(r), m[1]]; } return [GROUND[0], 0.1]; };
function landSamples(n, m, seed, greens = 0.35) {
    const r = rng(seed), out = [];
    for (let q = 0; q < n; q++) {
        const h = header(r), env = skyEnv(h), day = dayLight(h), S = openSkyLevel(h.tod, h.wx), lit = [0, 0, 0]; lightFactors(S, S, false, day, lit);
        for (let t = 0; t < m; t++) {
            // the face's shade, and the soft light of its corners (1 ... 0.4)
            const m = pickOf(r), g = m[0].map((v) => v * (r() < 0.4 ? 1 : Math.max(0.45, Math.min(1.6, 1 + m[1] * (r() + r() + r() + r() - 2) * 1.732)))), sh = [1, 1, 0.8, 0.6][Math.floor(r() * 4)] * (r() < 0.5 ? 1 : 1 - 0.6 * r() * r()), far = r() < 0.35, s = far ? r() : 0;
            out.push([0, 1, 2].map((c) => Math.min(255, g[c] * sh * lit[c]) * (1 - s) + env.fog[c] * s).concat(1));
        }
    }
    return out;
}
/** The same ground in the light of torches and lamps, level 1 ... 15 (between the levels too: the light is soft), at night under the open sky or where no sky light comes. */
function torchSamples(n, m, seed) {
    const r = rng(seed), out = [], h = { ...base, tod: 18000 }, day = dayLight(h), open = openSkyLevel(h.tod, h.wx), lit = [0, 0, 0];
    for (let q = 0; q < n; q++) {
        const S = r() < 0.5 ? 0 : open; lightFactors(S, S, false, day, lit);
        for (let t = 0; t < m; t++) {
            const g = r() < 0.15 ? green(r) : GROUND[Math.floor(r() * GROUND.length)], sh = [1, 1, 0.8, 0.6][Math.floor(r() * 4)] * (r() < 0.5 ? 1 : 1 - 0.6 * r() * r()), l = 1 + 13.999 * r(), i = l | 0, a = BLOCK_LIGHT[i], b = BLOCK_LIGHT[i + 1];
            out.push([0, 1, 2].map((c) => g[c] * sh * Math.min(1, lit[c] + a[c] + (b[c] - a[c]) * (l - i))).concat(1));
        }
    }
    return out;
}
/**
 * The biomes' water colours as Mojang and the public wikis name them (typed from general knowledge, no game file read; a small error only moves a code a
 * little) and everything between two of them, as at a biome's border. The first line, the most common waters, counts twice.
 */
const hex = (l) => l.split(" ").map((h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))), COMMON = hex("44aff5 0084ff 1787d4 1e97f2 157cab 2c8b9c 2080c9 007bf7");
const WATERS = [...COMMON, ...COMMON, ...hex("2570b5 0d96db 02b0e5 185390 0d67bb 1463a5 32a598 2590a8 4e7f81 55809e 497f99 14a2c5 1b9ed8 0d8ae3 20a3cc 0677ce 0a74c4 3b6cd1 287082 236583 2d6d77 205e83 045cd5 0e63ab 14559b 1156a7 4c6559 8a8997")];
function waterSamples(n, m, seed, list = WATERS) {
    const r = rng(seed), out = [];
    for (let q = 0; q < n; q++) {
        const h = header(r), env = skyEnv(h), day = dayLight(h), S = openSkyLevel(h.tod, h.wx), lit = [0, 0, 0], far = h.wx === "clear" ? [76, 108] : [26, 80]; lightFactors(S, S, false, day, lit);
        const a = list[Math.floor(r() * list.length)], b = list[Math.floor(r() * list.length)], x = r() < 0.6 ? 0 : r(), g = GROUND[Math.floor(r() * GROUND.length)];
        for (let t = 0; t < m; t++) {
            const at = 3 + 100 * r() ** 1.6, k = 0.41 + 0.23 * Math.min(1, at / 76), f = (1 - k / 0.64) * Math.exp(-0.08 * (1 + 9 * r())) * [1, 0.8, 0.6][Math.floor(r() * 3)], s = Math.min(1, Math.max(0, (at - far[0]) / (far[1] - far[0])));
            out.push([0, 1, 2].map((c) => Math.min(255, ((a[c] + (b[c] - a[c]) * x) * k + g[c] * f) * lit[c]) * (1 - s) + env.fog[c] * s).concat(1));
        }
    }
    return out;
}
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }, f3 = (t) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
function lab(r, g, b) { const R = lin(r), G = lin(g), B = lin(b), x = f3((0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047), y = f3(0.2126729 * R + 0.7151522 * G + 0.072175 * B), z = f3((0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883); return [116 * y - 16, 500 * (x - y), 200 * (y - z)]; }
/**
 * What stands on the ground: blades of grass of any biome from their shaded root to their lit tip (one hue, many tones: with few codes near them a meadow comes out in stripes of
 * olive and green), cane, and a few strong colours of flower heads, flames and cloth. Round figures.
 */
const CANE = [[106, 170, 47], [94, 154, 41], [62, 110, 26], [60, 130, 34], [48, 108, 38]], STRONG = [[204, 42, 38], [243, 205, 60], [84, 111, 222], [182, 130, 225], [225, 232, 230], [214, 132, 38], [150, 26, 24], [190, 170, 60]], FLAME = [[255, 222, 110], [255, 246, 190], [244, 160, 46]];
function plantSamples(n, m, seed) {
    const r = rng(seed), out = [];
    for (let q = 0; q < n; q++) {
        const h = header(r), env = skyEnv(h), day = dayLight(h), S = openSkyLevel(h.tod, h.wx), lit = [0, 0, 0], x = r() < 0.5 ? 0.39 : r(), tint = [118 + 72 * x, 190 - 8 * x, r() < 0.5 ? 88 : 84 + 40 * r()]; lightFactors(S, S, false, day, lit);
        for (let t = 0; t < m; t++) {
            const a = r(), far = r() < 0.2 ? r() : 0;
            if (a > 0.985) { out.push([...FLAME[Math.floor(r() * 3)], 1]); continue; }
            const k = a < 0.8 ? 0.58 + 0.9 * r() : 0.75 + 0.4 * r(), g = a < 0.8 ? [tint[0] * 0.56, tint[1] * 0.56, tint[2] * 0.58] : a < 0.92 ? CANE[Math.floor(r() * CANE.length)] : STRONG[Math.floor(r() * STRONG.length)];
            out.push([0, 1, 2].map((c) => Math.min(255, g[c] * k * lit[c]) * (1 - far) + env.fog[c] * far).concat(1));
        }
    }
    return out;
}

// ── the ready-made skies: SKIES of them chosen so that a photo's own sky is near one. A sky: the colour at the horizon, over the head, the offset toward the sun ──
const whole = (v) => Math.max(0, Math.min(255, v));
const placeOf = (e) => [...lab(...e.horizon.map((v) => whole(v - e.offset))), ...lab(...e.zenith.map((v) => whole(v - e.offset)))];
const apart = (a, b) => { let d = 0; for (let i = 0; i < 6; i++) d += (a[i] - b[i]) ** 2; return d; };
/** n photos' headers. With a low sun a third of them stand at an hour that a command or a night's sleep sets: 12000, 13000, 23000, 0. */
function headers(n, seed, times = PLACING) {
    const r = rng(seed), out = [];
    for (let i = 0; i < n; i++) {
        const h = header(r, times), dawn = h.tod > 14200 || h.tod < 1000, low = h.wx === "clear" && ((h.tod > 11000 && h.tod < 14200) || h.tod > 21800 || h.tod < 1000);
        if (low && r() < 0.34) h.tod = dawn ? (r() < 0.5 ? 0 : 23000) : r() < 0.5 ? 12000 : 13000;
        out.push(h);
    }
    return out;
}
/** K skies out of the photos' own: the farthest first, then rounds of k-medoids. Colours to a tenth, as the file keeps them. */
function chooseSkies(hs, K, rounds = 12) {
    const E = hs.map(skyEnv), F = E.map(placeOf), n = F.length, best = new Float64Array(n).fill(1e9), own = new Int32Array(n), M = [];
    for (let k = 0; k < K; k++) {
        let w = -1, at = 0; if (k > 0) for (let i = 0; i < n; i++) if (best[i] > w) { w = best[i]; at = i; }
        M.push(at); for (let i = 0; i < n; i++) { const d = apart(F[i], F[at]); if (d < best[i]) { best[i] = d; own[i] = k; } }
    }
    for (let t = 0; t < rounds; t++) {
        const S = M.map(() => new Float64Array(7)); for (let i = 0; i < n; i++) { const s = S[own[i]]; for (let q = 0; q < 6; q++) s[q] += F[i][q]; s[6]++; }
        S.forEach((s, k) => { if (s[6] === 0) return; const m = Array.from(s.slice(0, 6), (v) => v / s[6]); let b = 1e9; for (let i = 0; i < n; i++) if (own[i] === k) { const d = apart(F[i], m); if (d < b) { b = d; M[k] = i; } } });
        for (let i = 0; i < n; i++) { best[i] = 1e9; for (let k = 0; k < K; k++) { const d = apart(F[i], F[M[k]]); if (d < best[i]) { best[i] = d; own[i] = k; } } }
    }
    const ten = (v) => Math.round(v * 10) / 10;
    return M.map((i) => { const s = { horizon: E[i].horizon.map(ten), zenith: E[i].zenith.map(ten), offset: ten(E[i].offset) }; return { ...s, at: placeOf(s) }; });
}
/** The frame's sky as the nearest of them (core/photo/air.js snapSky does the same); `off`: how far it moved, CIELAB. */
function snapped(env, skies) {
    if (env.uniform) return env;
    const f = placeOf(env); let b = 1e9, s = null; for (const q of skies) { const d = apart(f, q.at); if (d < b) { b = d; s = q; } }
    return { ...env, horizon: s.horizon, zenith: s.zenith, offset: s.offset, fog: env.uw ? env.fog : s.horizon.map((v) => Math.max(0, v - s.offset)), off: Math.sqrt(b / 2) };
}
/** Sky colours of n photos, m rays each, as their nearest ready-made sky shows them: [r, g, b, weight]... */
function skySamples(n, m, seed, skies, times = PLACING) {
    const r = rng(seed), out = [];
    for (const h of headers(n, seed + 1000, times)) {
        const env = skies ? snapped(skyEnv(h), skies) : skyEnv(h), cam = rayCamera(basisFromRotation(h.yaw, h.pitch), 160, 120, 60, 4 / 3); let got = 0;
        for (let t = 0; t < m * 4 && got < m; t++) { const d = rayDir(cam, Math.floor(r() * 160), Math.floor(r() * 120)); if (d.y < 0) continue; const c = skyColorAt(env, d); out.push([c[0], c[1], c[2], 1]); got++; }
    }
    return out;
}

// ── placing the codes ──
/** `sets`: [samples, share]...; `fixed`: colours that are there anyway. @returns n new colours */
function place(sets, n, fixed, seed) {
    const L = (c) => lab(c[0], c[1], c[2]), X = [], W = [];
    for (const [set, share] of sets) for (const s of set) { X.push(...L(s)); W.push((share * s[3]) / set.length); }
    const m = W.length, FIX = new Float64Array(m).fill(Infinity), F = fixed.map(L), r = rng(seed), C = new Float64Array(3 * n);
    for (let i = 0; i < m; i++) for (const f of F) { const d = (X[3 * i] - f[0]) ** 2 + (X[3 * i + 1] - f[1]) ** 2 + (X[3 * i + 2] - f[2]) ** 2; if (d < FIX[i]) FIX[i] = d; }
    const best = Float64Array.from(FIX), own = new Int32Array(m).fill(-1);
    // the first places: by chance (seeded) in proportion to what is still wrong; then Lloyd's rounds; a code nobody uses goes to the worst sample
    for (let c = 0; c < n; c++) {
        let t = 0; for (let i = 0; i < m; i++) t += W[i] * best[i]; let x = r() * t, at = 0; for (; at < m - 1; at++) { x -= W[at] * best[at]; if (x <= 0) break; }
        for (let q = 0; q < 3; q++) C[3 * c + q] = X[3 * at + q];
        for (let i = 0; i < m; i++) { const d = (X[3 * i] - C[3 * c]) ** 2 + (X[3 * i + 1] - C[3 * c + 1]) ** 2 + (X[3 * i + 2] - C[3 * c + 2]) ** 2; if (d < best[i]) { best[i] = d; own[i] = c; } }
    }
    for (let it = 0; it < ROUNDS; it++) {
        const S = new Float64Array(4 * n);
        for (let i = 0; i < m; i++) {
            let b = FIX[i], o = -1; const x = X[3 * i], y = X[3 * i + 1], z = X[3 * i + 2];
            for (let c = 0; c < n; c++) { const u = x - C[3 * c]; let d = u * u; if (d >= b) continue; const v = y - C[3 * c + 1], w = z - C[3 * c + 2]; d += v * v + w * w; if (d < b) { b = d; o = c; } }
            best[i] = b; own[i] = o; if (o >= 0) { S[4 * o] += W[i] * x; S[4 * o + 1] += W[i] * y; S[4 * o + 2] += W[i] * z; S[4 * o + 3] += W[i]; }
        }
        for (let c = 0; c < n; c++) if (S[4 * c + 3] > 0) for (let q = 0; q < 3; q++) C[3 * c + q] = S[4 * c + q] / S[4 * c + 3];
        else { let w = -1, at = 0; for (let i = 0; i < m; i++) if (W[i] * best[i] > w) { w = W[i] * best[i]; at = i; } best[at] = 0; for (let q = 0; q < 3; q++) C[3 * c + q] = X[3 * at + q]; }
    }
    const g = (t) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27)), enc = (v) => Math.max(0, Math.min(255, Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)))), out = [];
    for (let c = 0; c < n; c++) {
        const fy = (C[3 * c] + 16) / 116, x = 0.95047 * g(fy + C[3 * c + 1] / 500), y = g(fy), z = 1.08883 * g(fy - C[3 * c + 2] / 200);
        out.push([3.2404542 * x - 1.5371385 * y - 0.4985314 * z, -0.969266 * x + 1.8760108 * y + 0.041556 * z, 0.0556434 * x - 0.2040259 * y + 1.0572252 * z].map((v) => enc(Math.max(0, v))));
    }
    return out;
}

// ── the tables ──
/** @returns {{ palette: string, skies: string }} the two files' texts */
function build(colours) {
    const skies = chooseSkies(headers(3000, 7), SKIES), old = []; for (let c = 0; c < OLD; c++) old.push(codeColor(c));
    const placed = place([[skySamples(1000, 40, 11, skies), SKY], [landSamples(1200, 40, 12), 1 - SKY - WATER - TORCH - PLANTS], [waterSamples(500, 40, 13), WATER],
        [torchSamples(500, 40, 14), TORCH], [plantSamples(600, 40, 15), PLANTS]], colours, old, SEED);
    const seen = new Set(old.map((c) => c.join())), list = []; for (const p of placed) if (!seen.has(p.join())) { seen.add(p.join()); list.push(p); }
    list.sort((p, q) => (p[0] * 0.3 + p[1] * 0.59 + p[2] * 0.11) - (q[0] * 0.3 + q[1] * 0.59 + q[2] * 0.11) || p[0] - q[0] || p[1] - q[1] || p[2] - q[2]);
    if (list.length !== colours) throw new Error(`${list.length} colours of ${colours}: two fell together`);
    const pages = ["F3", "F4", "F6", "F7", "F8"].slice(0, Math.ceil(colours / 256)).join(", ");
    return {
        palette: `// GENERATED by tools/build-photo-palette.mjs: the colours of the free font pages ${pages} (rrggbb each, darkest first).\nexport const EXTRA_HEX = "${list.map((p) => p.map((v) => v.toString(16).padStart(2, "0")).join("")).join("")}";\n`,
        skies: `// GENERATED by tools/build-photo-palette.mjs: the ready-made skies the finer codes stand on, [at the horizon r g b, over the head r g b, offset toward the sun] (air.js snapSky).\nexport const SKIES = [\n${skies.map((s) => `    [${[...s.horizon, ...s.zenith, s.offset].join(", ")}],`).join("\n")}\n];\n`,
    };
}
/** Prints the mean CIELAB error of 0.2's codes alone and with each file's colours, over samples nothing was placed on. */
async function stats(files) {
    const sets = { sky: skySamples(60, 40, 91, chooseSkies(headers(3000, 7), SKIES), PHOTOS), land: landSamples(60, 40, 92), water: waterSamples(40, 40, 93), torch: torchSamples(40, 40, 94), plants: plantSamples(60, 40, 95) };
    const old = []; for (let c = 0; c < OLD; c++) old.push(lab(...codeColor(c)));
    for (const f of [null, ...files]) {
        const x = f ? (await import(path.resolve(f))).EXTRA_HEX : "", all = old.slice(); for (let i = 0; i < x.length; i += 6) all.push(lab(...[0, 2, 4].map((k) => parseInt(x.slice(i + k, i + k + 2), 16))));
        const error = (c) => { const l = lab(c[0], c[1], c[2]); let b = 1e9; for (const q of all) { const d = (q[0] - l[0]) ** 2 + (q[1] - l[1]) ** 2 + (q[2] - l[2]) ** 2; if (d < b) b = d; } return Math.sqrt(b); };
        console.log(`${f ? `${path.basename(f)}, ${x.length / 6} colours` : "0.2's 4,352"}:`, Object.entries(sets).map(([n, s]) => `${n} ${(s.reduce((t, c) => t + error(c), 0) / s.length).toFixed(2)}`).join("  "));
    }
}

const args = process.argv.slice(2), opt = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args[i + 1]; };
const DATA = fileURLToPath(new URL("../src/behavior_pack/scripts/data/", import.meta.url));
if (args.includes("--stats")) { const files = args.filter((a) => a !== "--stats"); await stats(files.length ? files : [path.join(DATA, "photo_palette_v1.js")]); } else {
    const out = path.resolve(opt("--out", DATA)), t = build(Number(opt("--colours", "1280")));
    for (const [name, text] of [["photo_palette_v1.js", t.palette], ["photo_skies_v1.js", t.skies]]) {
        const file = path.join(out, name);
        if (!args.includes("--check")) fs.writeFileSync(file, text);
        else if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) { console.error(`${name} is not what this generator writes`); process.exitCode = 1; }
    }
    if (process.exitCode !== 1) console.log(args.includes("--check") ? "both tables are as generated" : `written to ${out}`);
}
