// What stands on the ground and is no block: grass, flowers, crops, cane. Every silhouette is our own drawing from a plain description ("a fan of blades",
// "a red bowl on a stem with two leaves"); no texture of the game was opened. The colours are the project's own measurements of the game's screen
// (tests/unit/retail_calib.mjs RETAIL_PLANTS: a plant's petals and stem), spread a little to both sides so that their mean stays.
import { rng } from "./looks.js";
import { Art, bake, mix, dim } from "./raster.js";

/** Grass and what takes the ground's tint is drawn for the plains (146, 188, 88). */
export const PLAINS = Object.freeze([146, 188, 88]);
const memo = new Map(), KEPT_MAX = 1200;
/** A drawing is made once and kept: it depends on nothing but its name. Past KEPT_MAX the oldest quarter is forgotten (every type in every state would
 * hold about 80 MB); one that is needed again comes out the same. */
export function kept(name, make) {
    let t = memo.get(name);
    if (t !== undefined) return t;
    if (memo.size >= KEPT_MAX) { let n = KEPT_MAX >> 2; for (const k of memo.keys()) { memo.delete(k); if (--n <= 0) break; } }
    memo.set(name, t = make());
    return t;
}

// ---- blades ----
const PIECE = [0.87, 1, 1.12];
/**
 * A fan of blades: roots close together, the outer ones lean outwards, back blades dark, front ones light with a lighter tip. r2: the same blades in pieces of two to
 * five texels, each lighter or darker than the last (darker towards the ground, the roots would melt into it and the blades hang in the air).
 */
function blades(a, r, n, low, high, spread, dark, light, wide = 0, r2 = null) {
    const w = a.w, mid = (w - 1) / 2;
    for (let i = 0; i < n; i++) {
        const back = i < n * 0.45, at = ((i * 0.618034 + r() * 0.12) % 1) * 2 - 1, x0 = mid + at * w * 0.3, tall = low + (high - low) * Math.pow(r(), 0.8) * (1 - 0.35 * at * at), lean = at * spread * (0.55 + r() * 0.7), c = mix(back ? dark : light, back ? light : dark, r() * 0.35);
        for (let y = 0, left = 0, t = 1; y < tall; y++, left--) {
            if (r2 !== null && left <= 0) { t = (t + 1 + Math.floor(r2() * 2)) % 3; left = 2 + Math.floor(r2() * 4); }
            const f = y / tall, x = x0 + lean * tall * f * (0.35 + 0.65 * f), k = r2 === null ? 0.84 + 0.24 * f : (0.9 + 0.13 * f) * PIECE[t];
            a.set(Math.round(x), y, dim(c, k), 1);
            if (wide && f < 0.45 && i % 3 === 0) a.set(Math.round(x) + 1, y, dim(c, k * 0.93), 1);
        }
    }
    return a;
}
// GRASS: the pixels a tuft covers have the game's mean colour there (35,595 px in ten day views of the exam: 86.1, 108.6, 51.5; the first pair came out 1.03, 1.03 and 1.08 of it)
const GRASS = [[72.9, 93.1, 43.5], [98.5, 124.2, 57.6]], TALL = [[64.8, 84, 39.5], [92.2, 117.1, 55.7]], FERN = [[54.8, 72.2, 32.9], [80.8, 103.1, 48.7]], BUSH = [[46, 60, 28], [92, 117, 55]];

/** Fronds: a middle rib and leaflets on both sides, shorter towards the tip. */
function frond(a, x0, y0, lean, len, c0, c1) {
    for (let i = 0; i < len; i++) {
        const f = i / len, x = x0 + lean * i * f, y = y0 + i, l = Math.max(0, Math.round((1 - f) * 3.4 - (i % 2 ? 0.4 : 1.1)));
        a.set(Math.round(x), y, c0, 1);
        if (i % 2 === 1) for (let q = 1; q <= l; q++) { a.set(Math.round(x) - q, y + (q >> 1), mix(c0, c1, 0.5 + q / 8), 1); a.set(Math.round(x) + q, y + (q >> 1), mix(c0, c1, 0.7 + q / 10), 1); }
    }
}
/** A rounded heap of leaves with gaps. */
function heap(a, r, cx, cy, rx, ry, cover, c0, c1, g = 1) {
    for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
        const u = (x - cx) / rx, v = (y - cy) / ry, q = u * u + v * v; if (q > 1) continue;
        const e = r(); if (e > cover * (1.15 - q * 0.4)) continue;
        a.set(x, y, mix(c0, c1, Math.min(1, Math.max(0, 0.25 + 0.5 * r() + v * 0.35))), g);
    }
    return a;
}

// ---- flowers ----
const STEM = [45, 110, 32], LEAF = [58, 138, 36];
function stem(a, x, top, c = STEM, leaves = 2, from = 1) {
    a.line(x, 0, x, top, c);
    if (leaves > 0) { a.line(x - 1, from, x - 3, from + 2, mix(c, LEAF, 0.6)); a.set(x - 2, from, dim(c, 0.9)); }
    if (leaves > 1) { a.line(x + 1, from + 1, x + 3, from + 3, mix(c, LEAF, 0.8)); a.set(x + 2, from + 1, dim(c, 0.95)); }
    return a;
}
const three = (c, k = 0.2) => ({ a: mix(c, [255, 255, 255], k), b: c, c: dim(c, 1 - k * 1.3) });
const FLOWERS = {
    // a red bowl with a dark heart, six wide
    poppy: () => { const a = stem(new Art(16, 16), 7, 7, [45, 87, 35], 2, 0); return a.stamp(5, 6, [".bab..", "babbab", "bakkab", "cbkkbc", ".cbbc."], { ...three([204, 42, 38], 0.14), k: [92, 16, 18] }); },
    // a small flat yellow head
    dandelion: () => { const a = stem(new Art(16, 16), 7, 5, [49.6, 136.5, 22.1], 2, 0); return a.stamp(5, 5, [".aba.", "ababa", "bacab", ".bcb."], { a: [252, 224, 92], b: [243, 205, 60], c: [226, 158, 38] }); },
    // a ragged blue head
    cornflower: () => { const a = stem(new Art(16, 16), 7, 7, [75, 131, 65], 1, 2); return a.stamp(4, 7, ["a..b..a", ".ababa.", "babcbab", ".abcba.", "...c..."], three([84, 111, 222], 0.2)); },
    // a purple ball on a long stem
    allium: () => { const a = stem(new Art(16, 16), 7, 9, [72, 149, 38], 1, 0); return a.stamp(5, 9, [".aab.", "aabab", "ababc", "babcb", ".bcc."], three([182, 130, 225], 0.16)); },
    // many tiny white flowers over thin green
    azure_bluet: () => {
        const a = new Art(16, 16), s = [[4, 6], [6, 9], [10, 8], [12, 6], [5, 4], [8, 6], [11, 4]], f = { a: [243, 243, 225], b: [226, 228, 205], y: [240, 214, 92] };
        for (const [x, y] of s) a.line(7 + (x - 7) * 0.35, 0, x, y - 1, x % 2 ? [81, 158, 43] : [62, 128, 36]);
        for (const [x, y] of s) a.stamp(x - 1, y - 1, x % 2 ? [".a.", "ayb", ".b."] : ["a.b", ".y.", "b.a"], f);
        return a;
    },
    // white petals round a yellow heart
    oxeye_daisy: () => { const a = stem(new Art(16, 16), 7, 7, [60, 130, 40], 2, 1); return a.stamp(4, 7, ["..aba..", ".babab.", "abyyyab", "bayyyba", "abyyyab", ".babab.", "..aba.."], { a: [232, 238, 238], b: [203, 213, 215], y: [246, 198, 50] }); },
    blue_orchid: () => { const a = stem(new Art(16, 16), 7, 7, [46, 130, 60], 2, 0); return a.stamp(4, 6, [".a...a.", "aba.aba", ".bawab.", "..bcb..", ".ab.ba."], { ...three([36, 161, 234], 0.18), w: [225, 240, 250] }); },
    lily_of_the_valley: () => { const a = new Art(16, 16), c = [82, 151, 44], w = { w: [236, 238, 236], g: [205, 212, 205] }; a.line(7, 0, 8, 10, c).line(8, 10, 11, 11, c).line(6, 0, 4, 8, dim(c, 0.85)).line(5, 0, 3, 6, c); a.stamp(10, 8, ["ww", "wg"], w).stamp(5, 7, ["ww", "gw"], w).stamp(9, 4, ["ww", "wg"], w); return a; },
    wither_rose: () => { const a = stem(new Art(16, 16), 7, 6, [54, 60, 31], 2, 1); return a.stamp(5, 6, [".aba.", "abcba", "bccab", ".bab."], { a: [44, 44, 30], b: [29, 30, 18], c: [14, 14, 10] }); },
    torchflower: () => { const a = stem(new Art(16, 16), 7, 7, [56, 80, 82], 2, 0); return a.stamp(5, 7, ["..y..", ".yoy.", ".oyo.", "ororo", ".ppp."], { y: [250, 200, 80], o: [232, 145, 55], r: [205, 96, 60], p: [120, 70, 110] }); },
};
for (const [name, c] of [["red", [209, 44, 41]], ["orange", [214, 132, 38]], ["white", [212, 224, 224]], ["pink", [231, 194, 240]]]) {
    // a cup on a stem between two long leaves
    FLOWERS[name + "_tulip"] = () => { const a = new Art(16, 16), g = [59, 144, 29]; a.line(7, 0, 7, 7, g).line(5, 0, 4, 6, dim(g, 0.85)).line(6, 0, 5, 5, g).line(9, 0, 10, 6, dim(g, 0.9)); return a.stamp(6, 7, ["a.b", "abb", "abc", "bbc"], three(c, 0.16)); };
}
FLOWERS.closed_eyeblossom = FLOWERS.wither_rose;

// ---- two blocks high ----
/** A leafy bush two blocks high with blossoms as round heads. */
function tallBush(name, blossom, size, n, leaf, from) {
    const r = rng(name.length * 977), a = new Art(16, 32);
    heap(a, r, 7.5, 9, 7, 10, 0.75, dim(leaf, 0.8), mix(leaf, [255, 255, 255], 0.08), 0); heap(a, r, 7.5, 21, 6, 9, 0.62, dim(leaf, 0.85), mix(leaf, [255, 255, 255], 0.12), 0);
    const t = three(blossom, 0.17);
    for (let i = 0; i < n; i++) {
        const x = 1 + Math.floor(((i * 0.618 + 0.1) % 1) * (14 - size)), y = from + Math.floor((i / n) * (31 - size - from));
        for (let v = 0; v < size; v++) for (let u = 0; u < size; u++) { const q = (u - (size - 1) / 2) ** 2 + (v - (size - 1) / 2) ** 2; if (q <= size * size * 0.3) a.set(x + u, y + v, v > u ? t.a : v === u ? t.b : (u + v) % 3 ? t.b : t.c); }
    }
    return a;
}
const DOUBLE = {
    lilac: () => tallBush("lilac", [189, 116, 185], 3, 26, [56, 125, 34], 9),
    rose_bush: () => tallBush("rose_bush", [190, 40, 34], 4, 11, [47, 103, 39], 6),
    peony: () => tallBush("peony", [226, 172, 238], 5, 9, [40, 90, 38], 8),
    // the sunflower's stem and big leaves; its face is a quad of its own
    sunflower: () => { const a = new Art(16, 32), g = [54, 131, 28]; a.rect(7, 0, 8, 25, g); for (const [y, s] of [[3, -1], [8, 1], [13, -1], [18, 1]]) { a.line(7.5, y, 7.5 + s * 5, y + 3, dim(g, 1.1)).line(7.5 + s, y - 1, 7.5 + s * 5, y + 1, g).line(7.5 + s, y - 2, 7.5 + s * 4, y - 1, dim(g, 0.85)); } return a; },
    pitcher_plant: () => tallBush("pitcher_plant", [96, 150, 178], 6, 4, [80, 130, 60], 16),
};
/** The sunflower's face: a ring of yellow petals round a brown heart. */
const sunFace = () => { const a = new Art(16, 16); for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { const q = Math.hypot(x - 7.5, y - 7.5), e = Math.abs(((Math.atan2(y - 7.5, x - 7.5) * 6) / Math.PI) % 1); if (q < 3.3) a.set(x, y, q < 1.8 ? [92, 58, 24] : [122, 78, 30]); else if (q < 6.1 + e * 1.5) a.set(x, y, q > 5.4 ? [250, 212, 70] : (x + y) % 3 ? [243, 192, 50] : [228, 168, 40]); } return a; };
const sunBack = () => { const a = new Art(16, 16); for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { const q = Math.hypot(x - 7.5, y - 7.5), e = Math.abs(((Math.atan2(y - 7.5, x - 7.5) * 6) / Math.PI) % 1); if (q < 3.2) a.set(x, y, (x + y) % 3 ? [86, 160, 48] : [100, 180, 58]); else if (q < 5) a.set(x, y, (x * 3 + y) % 4 ? [64, 146, 32] : [38, 128, 16]); else if (q < 6.1 + e * 1.5) a.set(x, y, [38, 98, 38]); } return a; };

// ---- crops: four sheets, each a row of plants ----
function rows(r, tall, dark, light, top = null, n = 9) {
    const a = new Art(16, 16);
    for (let i = 0; i < n; i++) {
        const x = Math.round(((i + 0.5) * 16) / n + (r() - 0.5)), t = Math.max(1, Math.round(tall * (0.82 + r() * 0.25))), c = mix(dark, light, r());
        for (let y = 0; y < t; y++) a.set(x + (y > t * 0.6 && i % 2 ? 1 : 0), y, dim(c, 0.82 + 0.28 * (y / t)));
        if (top) for (let y = Math.round(t * 0.55); y < t; y++) { a.set(x, y, mix(top[0], top[1], r())); if ((y + i) % 2) a.set(x + 1, y, mix(top[0], top[1], r())); }
    }
    return a;
}
function leafy(r, tall, dark, light, spots) {
    const a = new Art(16, 16);
    for (const cx of [2.5, 7.5, 12.5]) heap(a, r, cx, tall * 0.42, 2.9, tall * 0.6, 0.86, dark, light, 0);
    if (spots) for (let i = 0; i < 9; i++) { const x = Math.floor(r() * 16), y = Math.floor(r() * tall); if (a.has(x, y)) a.set(x, y, spots); }
    return a;
}

// ---- small trees, mushrooms, webs, spikes ----
const LEAVES = { oak: [58, 88, 28], spruce: [44, 68, 48], birch: [92, 122, 60], jungle: [60, 100, 30], acacia: [90, 108, 36], dark_oak: [44, 72, 26], cherry: [232, 172, 200], pale_oak: [128, 134, 122], mangrove: [70, 104, 40] };
function sapling(kind) {
    const c = LEAVES[kind] ?? LEAVES.oak, a = new Art(16, 16), r = rng(kind.length * 31); a.rect(7, 0, 8, 6, [104, 80, 46]);
    if (kind === "spruce") for (let y = 3; y < 15; y++) { const l = Math.round((15 - y) * 0.5 * (y % 3 === 0 ? 1.1 : 0.7)); for (let x = -l; x <= l; x++) a.set(7 + x, y, dim(c, 0.8 + r() * 0.5)); }
    else heap(a, r, 7.5, 9, 5.5, 5.5, 0.88, dim(c, 0.75), dim(c, 1.3), 0);
    return a;
}
const mushroom = (cap, spots) => { const a = new Art(16, 16); a.rect(7, 0, 8, 4, [206, 196, 176]).stamp(4, 4, ["..cccc..", ".ccscsc.", "csccccsc", "cc.ww.cc"], { c: cap, s: spots, w: [206, 196, 176] }); return a; };
const web = () => { const a = new Art(16, 16), c = [226, 230, 232]; a.line(0, 0, 15, 15, c).line(0, 15, 15, 0, c).line(7, 0, 8, 15, c).line(0, 8, 15, 7, c); for (const q of [3, 6]) a.line(7.5 - q, 7.5 + q * 0.4, 7.5 - q * 0.4, 7.5 + q, dim(c, 0.9)).line(7.5 + q, 7.5 + q * 0.4, 7.5 + q * 0.4, 7.5 + q, dim(c, 0.9)).line(7.5 - q, 7.5 - q * 0.4, 7.5 - q * 0.4, 7.5 - q, dim(c, 0.9)).line(7.5 + q, 7.5 - q * 0.4, 7.5 + q * 0.4, 7.5 - q, dim(c, 0.9)); return a; };
const twigs = () => { const a = new Art(16, 16), c = [118.6, 89.6, 42.2], d = [75.9, 64.3, 33.2]; a.line(7, 0, 7, 5, d).line(7, 4, 3, 9, c).line(4, 8, 1, 10, d).line(7, 5, 10, 11, c).line(9, 9, 13, 11, d).line(7, 3, 11, 5, d).line(11, 5, 14, 8, c).line(7, 5, 6, 12, c).line(4, 8, 4, 12, d); return a; };
/** A spike in shares of its stone's colour; `from`, `to`: half its width at the bottom and at the top. */
function spike(from, to, seed) {
    const a = new Art(16, 16), r = rng(seed);
    for (let y = 0; y < 16; y++) { const q = from + ((to - from) * (y + 0.5)) / 16; for (let x = 0; x < 16; x++) if (Math.abs(x - 7.5) < q) a.set(x, y, dim([255, 255, 255], (x < 7.5 ? 1.08 : 0.86) * (0.9 + r() * 0.2) * (y % 5 === 0 ? 0.9 : 1)), 1); }
    return a;
}
/** Its tones on the game's screen in full light: a stalk's light and dark half, the same two just above a joint and in the joint, a leaf's upper and lower square. */
const CANE = { stalk: [[96, 160, 40], [74, 122, 30]], above: [[130, 174, 74], [85, 141, 34]], joint: [[74, 122, 30], [59, 98, 24]], leaf: [[82, 174, 17], [66, 141, 14]] };
/** Stalks a sheet, texels from one to the next, rows from joint to joint. */
const STALKS = 4, APART = 4, JOINTS = 8;
/**
 * One sheet of cane: four flat stalks, a light and a dark texel wide, two texels of room between them. Every eighth row a dark joint with a light band above it, each
 * stalk's at a height of its own; at a joint a leaf two texels high on one side, at the next one on the other. The rows repeat with the block, and every block has the
 * same drawing: so a stalk goes on through a whole column, and all canes end at one height. far: for a sheet with less than a pixel a texel: no leaves, they would be
 * loose dots, a joint dark on both halves, its light band half as strong.
 */
function cane(far) {
    const a = new Art(STALKS * APART, 16), { stalk, joint, above, leaf } = CANE;
    for (let q = 0; q < STALKS; q++) {
        const x = APART * q + 1, off = (3 * q + 2) % JOINTS;
        for (let y = 0; y < 16; y++) for (const e of [0, 1]) { const k = (y - off + 16) % JOINTS; a.set(x + e, y, k === 0 ? joint[far ? 1 : e] : k === 1 ? mix(stalk[e], above[e], far ? 0.5 : 1) : stalk[e], 1); }
        if (!far) for (const n of [0, 1]) { const e = (q + n) % 2 ? x + 2 : x - 1, y = off + (JOINTS - 2) * n; a.set(e, y, leaf[1], 1).set(e, y + 1, leaf[0], 1); }
    }
    return a;
}

/** A block of cane as wide as n pixels, too far for its texels: one column a pixel, light, dark and open in turn, a joint a stalk. */
function threads(n) {
    const a = new Art(n, 4), { stalk, joint } = CANE;
    for (let x = 0; x < n; x++) if (x % 3 < 2) for (let y = 0; y < 4; y++) a.set(x, y, n > 3 && y === (x - (x % 3)) % 4 ? joint[x % 3] : stalk[x % 3], 1);
    return a;
}

/** Tufts of the two grasses, `v` 0 or 1. */
const shortTuft = (v) => bake(blades(new Art(16, 16), rng(11 + v), 13, 7, 15, 0.5, GRASS[0], GRASS[1], 1, rng(211 + v)));
const tallTuft = (v) => bake(blades(new Art(16, 32), rng(23 + v), 17, 13, 31, 0.22, TALL[0], TALL[1], 1, rng(223 + v)));

/**
 * The drawing for a plant. shape: "x" two crossed sheets, "#" four sheets, "|" cane; tex: its picture, sampled once a pixel at every distance: blades and petals keep
 * their own tones, as on the game's screen (a mean of six samples washed them out); far, threads: cane without its leaves, and too far for its texels; green: it
 * shares the lawn's hue; dry, own: its colours are its own, not tinted by the biome, or shares of its block's colour.
 * @param {string} name without "minecraft:" @param {Record<string, any>} st its states (thin.js statesOf) @param {number} hash of its place: which of its drawings
 * @returns {{ tex: any, shape: string, tall?: number, [more: string]: any } | null}
 */
export function plantOf(name, st, hash) {
    const v = hash & 1;
    switch (name) {
        case "short_grass": return { shape: "x", green: true, tex: kept("g" + v, () => shortTuft(v)) };
        case "tall_grass": return { shape: "x", green: true, tall: 2, tex: kept("tg" + v, () => tallTuft(v)) };
        case "short_dry_grass": case "tall_dry_grass": return { shape: "x", dry: true, tex: kept(name, () => bake(blades(new Art(16, 16), rng(5), name[0] === "t" ? 11 : 9, 5, name[0] === "t" ? 15 : 9, 0.5, [140, 112, 62], [186, 154, 92]))) };
        case "fern": return { shape: "x", green: true, tex: kept("fern", () => { const a = new Art(16, 16); frond(a, 7, 0, -0.55, 11, FERN[0], FERN[1]); frond(a, 8, 0, 0.55, 11, FERN[0], FERN[1]); frond(a, 7.5, 0, 0, 14, dim(FERN[0], 1.1), FERN[1]); return bake(a); }) };
        case "large_fern": return { shape: "x", green: true, tall: 2, tex: kept("lfern", () => { const a = new Art(16, 32); for (const [l, n] of [[-0.42, 17], [0.42, 17], [-0.2, 24], [0.2, 23], [0, 29]]) frond(a, 7.5 + Math.sign(l), 0, l, n, FERN[0], FERN[1]); return bake(a); }) };
        case "bush": return { shape: "x", green: true, tex: kept("bush" + v, () => bake(heap(new Art(16, 16), rng(41 + v), 7.5, 4, 8.2, 8.6, 0.86, BUSH[0], BUSH[1]))) };
        case "firefly_bush": return { shape: "x", tex: kept("ffb", () => { const a = heap(new Art(16, 16), rng(43), 7.5, 4, 8, 9, 0.7, [52, 74, 40], [92, 110, 58], 0); for (const [x, y] of [[4, 9], [10, 11], [12, 6], [7, 7]]) a.set(x, y, [236, 220, 120]); return bake(a); }) };
        case "deadbush": return { shape: "x", tex: kept("dead", () => bake(twigs())) };
        case "sweet_berry_bush": return { shape: "x", tex: kept("sbb" + st.growth, () => { const g = st.growth ?? 3, a = heap(new Art(16, 16), rng(47), 7.5, 4, g ? 8 : 4, g ? 9 : 6, 0.72, [40, 80, 48], [62, 112, 70], 0); if (g > 1) for (const [x, y] of [[3, 6], [7, 9], [11, 7], [9, 4], [5, 3], [13, 4]]) a.set(x, y, [160, 26, 28]).set(x, y - 1, [120, 18, 22]); return bake(a); }) };
        case "reeds": return { shape: "|", tex: kept("cane", () => bake(cane(false))), far: () => kept("canf", () => bake(cane(true))), threads: (n) => kept("cant" + n, () => bake(threads(n))) };
        case "wheat": { const g = st.growth ?? 7, k = g / 7; return { shape: "#", tex: kept("wheat" + g, () => bake(rows(rng(71), 2 + g * 1.9, mix([40, 120, 20], [150, 122, 46], k), mix([80, 160, 40], [196, 164, 72], k), g > 5 ? [[214, 180, 84], [178, 140, 56]] : null))) }; }
        case "carrots": { const g = Math.min(3, (st.growth ?? 7) >> 1); return { shape: "#", tex: kept("car" + g, () => bake(leafy(rng(73), 4 + g * 2.6, [34, 104, 18], [76, 164, 40], g > 2 ? [214, 122, 34] : null))) }; }
        case "potatoes": { const g = Math.min(3, (st.growth ?? 7) >> 1); return { shape: "#", tex: kept("pot" + g, () => bake(leafy(rng(79), 4 + g * 2.4, [52, 116, 34], [96, 160, 62], g > 2 ? [198, 178, 96] : null))) }; }
        case "beetroot": { const g = Math.min(3, (st.growth ?? 7) >> 1); return { shape: "#", tex: kept("beet" + g, () => bake(leafy(rng(83), 4 + g * 2.4, [38, 98, 30], [72, 142, 48], [138, 34, 44]))) }; }
        case "nether_wart": return { shape: "#", tex: kept("wart" + st.age, () => bake(leafy(rng(89), 5 + (st.age ?? 3) * 2.4, [92, 14, 18], [148, 28, 30], null))) };
        case "melon_stem": case "pumpkin_stem": case "torchflower_crop": case "pitcher_crop": { const g = st.growth ?? 7; return { shape: "x", tex: kept("stem" + g, () => { const a = new Art(16, 16), c = mix([70, 150, 30], [176, 150, 50], g / 7), t = 2 + g * 1.4; a.line(7, 0, 8, t, c); for (let y = 2; y < t; y += 3) a.line(8, y, 8 + (y % 2 ? 3 : -4), y + 1, dim(c, 1.1)); return bake(a); }) }; }
        case "brown_mushroom": return { shape: "x", tex: kept("bm", () => bake(mushroom([146, 110, 84], [170, 134, 106]))) };
        case "red_mushroom": return { shape: "x", tex: kept("rm", () => bake(mushroom([196, 40, 36], [236, 226, 220]))) };
        case "web": return { shape: "x", tex: kept("web", () => bake(web())) };
        case "bamboo_sapling": return { shape: "x", tex: kept("bs", () => bake(blades(new Art(16, 16), rng(97), 6, 6, 12, 0.3, [70, 120, 24], [120, 168, 48]))) };
        case "pointed_dripstone": {
            const t = st.dripstone_thickness ?? "tip", W = { tip: [3.2, 0.7], frustum: [4.4, 3.2], middle: [5, 4.4], base: [6.4, 5], merge: [3.2, 1.4] }[t] ?? [3, 1], up = st.hanging === true;
            return { shape: "x", own: true, tex: kept("drip" + t + up, () => bake(spike(up ? W[1] : W[0], up ? W[0] : W[1], 101))) };
        }
        default: break;
    }
    if (DOUBLE[name]) return { shape: "x", tall: 2, tex: kept(name, () => bake(DOUBLE[name]())), face: name === "sunflower" ? kept("sunf", () => [bake(sunFace()), bake(sunBack())]) : null };
    if (FLOWERS[name]) return { shape: "x", tex: kept(name, () => bake(FLOWERS[name]())) };
    if (name.endsWith("_sapling")) return { shape: "x", tex: kept(name, () => bake(sapling(name.slice(0, -8)))) };
    return null;
}
/** The names above, for the choice of a handler (capture side: no drawing is made there). */
export const PLANTS = Object.freeze(new Set(["short_grass", "tall_grass", "short_dry_grass", "tall_dry_grass", "fern", "large_fern", "bush", "firefly_bush", "deadbush", "sweet_berry_bush", "reeds", "wheat", "carrots", "potatoes", "beetroot", "nether_wart",
    "melon_stem", "pumpkin_stem", "torchflower_crop", "pitcher_crop", "brown_mushroom", "red_mushroom", "web", "bamboo_sapling", "pointed_dripstone", ...Object.keys(DOUBLE), ...Object.keys(FLOWERS),
    ...["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "cherry", "pale_oak"].map((k) => k + "_sapling")]));
/** All flowers, single and double. */
export const BLOOMS = Object.freeze(new Set([...Object.keys(FLOWERS), ...Object.keys(DOUBLE)]));
/** Plants two blocks high. */
export const TALL_PLANTS = Object.freeze(new Set(["tall_grass", "large_fern", ...Object.keys(DOUBLE)]));
