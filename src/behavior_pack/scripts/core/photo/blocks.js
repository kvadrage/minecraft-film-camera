// The shapes of what is thinner than its cell: fences, gates, walls, panes, bars, torches, lanterns, ladders, doors, chests ... Each is a handful of flat
// pictures ("quads") in the cell, in 1/16 block, put together from a plain description of the thing ("a post in the middle, two rails toward every joined
// side"); every picture on them is drawn here. Colours: wood, stone and other plain materials are 0.2.1's calibrated colour of that block (the drawing holds
// shares of it, mean 1), the rest are our own estimates from the recorded game screens (mean colours only).
import { blockColor } from "../../data/block_colors_v1.js";
import { textureColor } from "../develop.js";
import { HEAT_AMBIENT, HEAT_LIGHT, HEAT_ORGANIC } from "../pixel.js";
import { rng, MATERIAL_BLOCKS } from "./looks.js";
import { kept } from "./plants.js";
import { Art, bake, mix, dim } from "./raster.js";

/** The brightness of a face turned up, down, north, south, east, west: 0.2.1's (the game's). */
export const SHADE = Object.freeze([1, 0.5, 0.8, 0.8, 0.6, 0.6]);
const W = [255, 255, 255];
const s16 = (v) => [v[0] / 16, v[1] / 16, v[2] / 16];
const NORMAL = [[0, 1, 0], [0, -1, 0], [0, 0, -1], [0, 0, 1], [1, 0, 0], [-1, 0, 0]];

/** A one-sided face of a box, its picture upright and seen from outside. */
function face(dir, x0, y0, z0, x1, y1, z1, tex, k = SHADE[dir]) {
    const X = x1 - x0, Y = y1 - y0, Z = z1 - z0;
    const r = dir === 0 ? [[x0, y1, z1], [X, 0, 0], [0, 0, -Z]] : dir === 1 ? [[x0, y0, z0], [X, 0, 0], [0, 0, Z]] : dir === 2 ? [[x1, y0, z0], [-X, 0, 0], [0, Y, 0]]
        : dir === 3 ? [[x0, y0, z1], [X, 0, 0], [0, Y, 0]] : dir === 4 ? [[x1, y0, z1], [0, 0, -Z], [0, Y, 0]] : [[x0, y0, z0], [0, 0, Z], [0, Y, 0]];
    return { q: s16(r[0]), a: s16(r[1]), b: s16(r[2]), n: NORMAL[dir], tex, k };
}
/** A flat picture seen from both sides; n only for the shade. */
const sheet = (q, a, b, tex, k) => ({ q: s16(q), a: s16(a), b: s16(b), n: null, tex, k });
/** A box, every side with art(dir, width, height) or none. */
function box(out, x0, y0, z0, x1, y1, z1, art, skip = "") {
    for (let d = 0; d < 6; d++) {
        if (skip.includes("udnsew"[d])) continue;
        const w = d < 4 ? x1 - x0 : z1 - z0, h = d < 2 ? z1 - z0 : y1 - y0, t = art(d, w, h);
        if (t) out.push(face(d, x0, y0, z0, x1, y1, z1, t));
    }
    return out;
}

// ---- materials in shares of the block's colour ----
/** The drawing's mean brought to 1, so that the block keeps its calibrated colour. */
const even = (a) => { let n = 0, m = 0; for (let q = 0; q < a.px.length; q += 5) if (a.px[q + 3] > 0) { n++; m += a.px[q]; } return n ? a.shade((x, y, c) => dim(c, n / m)) : a; };
/** A picture of a material: taken a level coarser than the thin lines of a window or a torch, or its contrast would flicker from pixel to pixel. */
const soft = (a) => { const t = bake(a); t.soft = 1.6; return t; };
/** Wood: upright faces show lying boards four rows high with a dark joint under each, streaks along them; faces turned up long pieces of unlike tone. */
const wood = (d, w, h) => kept(`wood${d < 2 ? "t" : "s"}${w}x${h}`, () => {
    const a = new Art(w, h), top = d < 2, r = rng(w * 31 + h * 7 + (top ? 1 : 0)), along = !top || w >= h, lines = along ? h : w, len = along ? w : h;
    const base = !top ? (h <= 3 ? [0.78, 1.04, 1.12] : [0.74, 0.98, 1.08, 1.1]) : w === h ? [1.16, 0.74, 1.12, 1] : [1.04, 0.96];
    for (let l = 0; l < lines; l++) for (let m = 0; m < len;) {
        const k = base[l % base.length] * (top && w !== h ? [1.22, 0.98, 0.74, 1.06, 1.16, 0.88][Math.floor(r() * 6)] : 0.94 + r() * 0.12);
        for (let n = 2 + Math.floor(r() * 3); n > 0 && m < len; n--, m++) a.set(along ? m : l, along ? l : m, dim(W, k), 1);
    }
    return soft(even(a));
});
/** Rubble or bricks for walls: light stones between darker joints. */
const stones = (brick) => (d, w, h) => kept(`st${brick}${w}x${h}`, () => {
    const a = new Art(w, h), r = rng(w * 17 + h);
    for (let y = 0; y < h; y++) { const row = y >> 2, off = row % 2 ? 4 : 0; for (let x = 0; x < w; x++) { const joint = brick ? y % 4 === 0 || (x + off) % 8 === 0 : y % 4 === 0 || (x + off + (row % 3)) % 6 === 0; a.set(x, y, dim(W, joint ? 0.76 : 1.06 + (r() - 0.5) * 0.12), 1); } }
    return soft(even(a));
});
const plain = (c, g = 0) => (d, w, h) => kept(`pl${c}${w}x${h}${g}`, () => bake(new Art(Math.max(1, Math.round(w)), Math.max(1, Math.round(h))).rect(0, 0, 63, 63, c, g)));

/** 0.2.1's colour of a block's top in full daylight, 0..255. @param {string} name without "minecraft:" */
export function typeColour(name) {
    return kept("col" + name, () => {
        const m = MATERIAL_BLOCKS[name] ?? MATERIAL_BLOCKS["minecraft:" + name], e = blockColor("minecraft:" + name);
        const albedo = Array.isArray(m) ? m[0] : typeof m === "number" ? m : e?.albedo;
        if (albedo === undefined) return [140, 140, 140];
        const c = textureColor(albedo, 0); return [c[0], c[1], c[2]];
    });
}
/** 0.2.1's palette entry of a block, for its pixels' words. @param {string} name without "minecraft:" */
export const albedoOf = (name) => MATERIAL_BLOCKS[name]?.[0] ?? blockColor("minecraft:" + name)?.albedo ?? 11;
/** The families of thin.js that grow, and what only stands like a plant. */
const GROWS = new Set(["plant", "bamboo", "vine", "litter", "lily"]), NO_PLANT = new Set(["web", "pointed_dripstone"]);
/**
 * The heat of a thin thing, for the infrared picture: a light, something that grows, or neither. For every block thin.js lists it is what capture.js blockHeat gives
 * a block of that type (photo_shapes.test.mjs); this side of the film may not import that one. @param {string} fam thin.js kindOf's @param {string} name
 */
export const thinHeat = (fam, name) => blockColor("minecraft:" + name)?.hot ? HEAT_LIGHT : GROWS.has(fam) && !NO_PLANT.has(name) ? HEAT_ORGANIC : HEAT_AMBIENT;
const isStone = (name) => !/oak|spruce|birch|jungle|acacia|cherry|mangrove|bamboo|crimson|warped/.test(name);

// ---- fences, gates, walls ----
const N = 1, E = 2, S = 4, V = 8;   // V: west
/** A fence seen from the side: a post, rails toward the joined sides (left, right of the picture). */
const fenceSide = (left, right, post) => kept(`fs${left}${right}${post}`, () => {
    const a = new Art(16, 16);
    for (const y of [6, 12]) { if (left) a.rect(0, y, 5, y + 2, dim(W, 1.02), 1); if (right) a.rect(10, y, 15, y + 2, dim(W, 1.02), 1); if (left) a.rect(0, y, 5, y, dim(W, 0.84), 1); if (right) a.rect(10, y, 15, y, dim(W, 0.84), 1); }
    if (post) { a.rect(6, 0, 9, 15, W, 1); a.rect(6, 0, 6, 15, dim(W, 0.88), 1); a.rect(8, 0, 8, 15, dim(W, 1.1), 1); }
    return bake(a);
});
function fence(v, name) {
    const near = [], m = isStone(name) ? stones(1) : wood;
    box(near, 6, 0, 6, 10, 16, 10, m, "d");
    for (const y of [6, 12]) {
        if (v & N) box(near, 7, y, 0, 9, y + 3, 6, m, "sn"); if (v & S) box(near, 7, y, 10, 9, y + 3, 16, m, "sn");
        if (v & V) box(near, 0, y, 7, 6, y + 3, 9, m, "ew"); if (v & E) box(near, 10, y, 7, 16, y + 3, 9, m, "ew");
    }
    const far = [], x = v & (E | V), z = v & (N | S);
    if (x || !z) far.push(sheet([0, 0, 8], [16, 0, 0], [0, 16, 0], fenceSide(v & V ? 1 : 0, v & E ? 1 : 0, 1), 0.8));
    if (z) far.push(sheet([8, 0, 0], [0, 0, 16], [0, 16, 0], fenceSide(v & N ? 1 : 0, v & S ? 1 : 0, x ? 0 : 1), 0.6));
    return { near, far, farAt: 1.15, colour: typeColour(name) };
}
/** A gate: two end posts, a leaf of two bars and an upright on each half; open: the halves turned toward where it looks. */
function gate(v, name) {
    const near = [], open = (v & 4) !== 0, y = v & 8 ? -3 : 0, turn = v & 1, b = (x0, y0, z0, x1, y1, z1, skip) => (turn ? box(near, z0, y0 + y, x0, z1, y1 + y, x1, wood, skip) : box(near, x0, y0 + y, z0, x1, y1 + y, z1, wood, skip));
    b(0, 5, 7, 2, 16, 9); b(14, 5, 7, 16, 16, 9);
    if (!open) { b(2, 6, 7, 14, 9, 9); b(2, 12, 7, 14, 15, 9); b(6, 9, 7, 10, 12, 9); }
    else { const f = (v & 3) === 0 || (v & 3) === 3, z0 = f ? 9 : 1, z1 = f ? 15 : 7; for (const x of [0, 14]) { b(x, 6, z0, x + 2, 9, z1); b(x, 12, z0, x + 2, 15, z1); b(x, 9, f ? 13 : 1, x + 2, 12, f ? 15 : 3); } }
    if (open) return { near, far: null, farAt: 99, colour: typeColour(name) };
    const t = kept("gs", () => { const a = new Art(16, 16); a.rect(0, 5, 1, 15, W, 1).rect(14, 5, 15, 15, W, 1).rect(2, 6, 13, 8, dim(W, 0.97), 1).rect(2, 12, 13, 14, W, 1).rect(6, 9, 9, 11, dim(W, 0.95), 1); return bake(a); });
    return { near, far: [turn ? sheet([8, y, 0], [0, 0, 16], [0, 16, 0], t, 0.6) : sheet([0, y, 8], [16, 0, 0], [0, 16, 0], t, 0.8)], farAt: 1.15, colour: typeColour(name) };
}
function wall(v, name) {
    const near = [], m = stones(/brick/.test(name) ? 1 : 0), h = (i) => ((v >> (2 * i)) & 3) === 2 ? 16 : 14, on = (i) => ((v >> (2 * i)) & 3) !== 0, post = (v & 256) !== 0;
    if (post) box(near, 4, 0, 4, 12, 16, 12, m, "d");
    const p = post ? 4 : 8, q = post ? 12 : 8;
    if (!post && on(0) && on(2)) box(near, 5, 0, 0, 11, Math.max(h(0), h(2)), 16, m, "d");
    else { if (on(0)) box(near, 5, 0, 0, 11, h(0), p, m, "ds"); if (on(2)) box(near, 5, 0, q, 11, h(2), 16, m, "dn"); }
    if (!post && on(1) && on(3)) box(near, 0, 0, 5, 16, Math.max(h(1), h(3)), 11, m, "d");
    else { if (on(3)) box(near, 0, 0, 5, p, h(3), 11, m, "de"); if (on(1)) box(near, q, 0, 5, 16, h(1), 11, m, "dw"); }
    if (!near.length) box(near, 4, 0, 4, 12, 16, 12, m, "d");
    return { near, far: null, farAt: 99, colour: typeColour(name) };
}

// ---- glass and bars ----
/** A pane as seen from the front: a frame line round the cell and two short slanting glints; in shares of the frame's colour. */
const glassFace = (from, to) => kept(`gl${from}-${to}`, () => {
    const a = new Art(to - from, 16), put = (x, y, k) => { if (x >= from && x < to) a.set(x - from, y, dim(W, k), 1); };
    for (let i = 0; i < 16; i++) { put(i, 0, 0.92); put(i, 15, 1.04); put(0, i, 1); put(15, i, 0.94); }
    for (const [x, y, n] of [[2, 10, 3], [11, 4, 2]]) for (let i = 0; i < n; i++) put(x + i, y + i, 0.96);
    return bake(a);
});
const DYES = { white: [236, 238, 238], orange: [226, 128, 42], magenta: [180, 84, 200], light_blue: [106, 158, 220], yellow: [230, 226, 60], lime: [130, 206, 30], pink: [240, 130, 170], gray: [80, 80, 80], light_gray: [156, 156, 156], cyan: [80, 130, 156], purple: [130, 66, 180], blue: [54, 78, 182], brown: [106, 78, 54], green: [106, 130, 54], red: [156, 54, 54], black: [28, 28, 28] };
/** Clear glass: measured on the lines of two recorded screens (n, f: (131, 161, 165) and (140, 169, 172) on a side face). */
const glassColour = (name) => { const m = /^(.*)_stained_glass/.exec(name.replace(/^hard_/, "")); return m ? dim(DYES[m[1]] ?? [220, 220, 220], 1.12) : /tinted/.test(name) ? [58, 50, 64] : [172, 212, 217]; };
function arms(v, two, k, tex, at) {
    // the runs of a thing that joins its neighbours: whole when both sides are joined, half when one is, across the other axis alike
    const out = [], x = v & (E | V), z = v & (N | S);
    if (x || !z) { const a = v & V || !v ? 0 : 8, b = v & E || !v ? 16 : 8; if (two) out.push(sheet([a, 0, 8], [b - a, 0, 0], [0, 16, 0], tex(a, b), 0.8 * k)); else { out.push(face(2, a, 0, at, b, 16, 16 - at, tex(16 - b, 16 - a), 0.8 * k), face(3, a, 0, at, b, 16, 16 - at, tex(a, b), 0.8 * k)); } }
    if (z) { const a = v & N ? 0 : 8, b = v & S ? 16 : 8; if (two) out.push(sheet([8, 0, a], [0, 0, b - a], [0, 16, 0], tex(a, b), 0.6 * k)); else { out.push(face(4, at, 0, a, 16 - at, 16, b, tex(16 - b, 16 - a), 0.6 * k), face(5, at, 0, a, 16 - at, 16, b, tex(a, b), 0.6 * k)); } }
    return out;
}
/** Stained glass has no lines of its own here: its frame is only a thicker tint, which air.js lays over what is behind it (stain). */
const STAINED = /_stained_glass/;
const pane = (v, name) => ({ near: STAINED.test(name) ? [] : arms(v, false, 1.06, glassFace, 7), far: null, farAt: 99, colour: glassColour(name), glass: true });
/** Whole glass blocks: the faces a ray struck (v: a bit per direction). */
const glass = (v, name) => ({ near: (STAINED.test(name) ? [] : [0, 1, 2, 3, 4, 5]).filter((d) => (v >> d) & 1).map((d) => face(d, 0, 0, 0, 16, 16, 16, glassFace(0, 16), 0.5 + SHADE[d] / 2)), far: null, farAt: 99, colour: glassColour(name), glass: true, keep: true });
const barFace = (from, to) => kept(`br${from}-${to}`, () => { const a = new Art(to - from, 16), put = (x, y, k) => { if (x >= from && x < to) a.set(x - from, y, dim([112, 112, 116], k)); }; for (const x of [1, 4, 7, 8, 11, 14]) for (let y = 0; y < 16; y++) put(x, y, x === 8 ? 0.8 : 1.04 - (y % 5) * 0.04); for (let x = 0; x < 16; x++) { put(x, 1, 0.9); put(x, 14, 1.1); } return bake(a); });
const bars = (v) => ({ near: arms(v, true, 1.2, barFace, 8), far: null, farAt: 99, colour: null });

// ---- lights ----
const FLAMES = { torch: [[255, 214, 92], [255, 250, 206], [236, 148, 48]], soul_torch: [[110, 236, 240], [220, 255, 255], [40, 160, 190]], redstone_torch: [[255, 90, 60], [255, 190, 170], [190, 20, 12]], unlit_redstone_torch: [[96, 30, 22], [120, 44, 34], [70, 20, 16]], copper_torch: [[130, 240, 150], [226, 255, 226], [60, 170, 90]] };
const stick = (name) => kept("tk" + name, () => { const a = new Art(2, 10), f = FLAMES[name] ?? FLAMES.torch; for (let y = 0; y < 8; y++) { a.set(0, y, dim([126, 97, 58], 0.94 + (y % 3) * 0.05)); a.set(1, y, dim([96, 72, 40], 0.94 + ((y + 1) % 3) * 0.05)); } a.set(0, 8, f[0]).set(1, 8, f[2]).set(0, 9, f[1]).set(1, 9, f[0]); return bake(a); });
const flame = (name) => kept("tf" + name, () => { const f = FLAMES[name] ?? FLAMES.torch; return bake(new Art(2, 2).rect(0, 0, 1, 1, f[1]).set(1, 0, f[0])); });
/** Seen small: the stick, and the flame as a light of its own over it (torchDot), a texel wider, as the eye takes it. */
const torchFar = (name) => kept("tb" + name, () => bake(new Art(16, 16).rect(8, 0, 9, 7, [111, 85, 49])));
const torchDot = (name) => kept("td" + name, () => { const f = FLAMES[name] ?? FLAMES.torch; return bake(new Art(1, 1).set(0, 0, mix(f[0], f[1], 0.35))); });
function torch(v, name) {
    const t = stick(name), near = [], q = (p, a, b, n, k) => near.push({ q: s16(p), a: s16(a), b: s16(b), n, tex: t, k });
    // upright in the middle, or leaning out from the wall it hangs on (v: 1 west, 2 east, 3 north, 4 south)
    const L = [[0, 0], [3.7, 0], [-3.7, 0], [0, 3.7], [0, -3.7]][v] ?? [0, 0], h = v ? 9.3 : 10, base = [[7, 0, 7], [0, 3.2, 7], [14, 3.2, 7], [7, 3.2, 0], [7, 3.2, 14]][v] ?? [7, 0, 7], up = [L[0], h, L[1]], [x, y, z] = base;
    q([x + 2, y, z], [-2, 0, 0], up, [0, 0, -1], 0.94); q([x, y, z + 2], [2, 0, 0], up, [0, 0, 1], 0.94); q([x + 2, y, z + 2], [0, 0, -2], up, [1, 0, 0], 0.88); q([x, y, z], [0, 0, 2], up, [-1, 0, 0], 0.88);
    near.push({ q: s16([x + L[0], y + h, z + 2 + L[1]]), a: s16([2, 0, 0]), b: s16([0, 0, -2]), n: [0, 1, 0], tex: flame(name), k: 1 });
    return { near, far: { tex: torchFar(name), x: (x + 1 + L[0] / 2) / 16, y: y / 16, z: (z + 1 + L[1] / 2) / 16, w: 1, h: 1, k: 1, off: -1 / 16, dot: [(x + 1 + L[0]) / 16, (y + h + 0.6) / 16, (z + 1 + L[1]) / 16, 2.2 / 16], glow: torchDot(name) }, farAt: 1.3, colour: null, emissive: !/^unlit/.test(name) };
}
const LAMPS = { lantern: [[255, 208, 112], [255, 240, 184], [232, 142, 58]], soul_lantern: [[120, 230, 236], [214, 252, 252], [56, 160, 186]] };
function lantern(v, name) {
    const c = LAMPS[name] ?? (/copper/.test(name) ? [[150, 240, 160], [226, 255, 226], [80, 180, 110]] : LAMPS.lantern), dark = [58, 63, 78], lite = [92, 98, 116], y = v & 1 ? 1 : 0, near = [];
    const side = kept("ln" + name, () => bake(new Art(6, 7).rect(0, 0, 5, 6, dark).rect(0, 6, 5, 6, lite).rect(1, 1, 4, 4, c[0]).rect(2, 2, 3, 3, c[1]).rect(1, 1, 1, 1, c[2]).rect(4, 1, 4, 1, c[2]).rect(1, 5, 4, 5, dim(c[2], 0.8)))), top = kept("lt" + name, () => bake(new Art(6, 6).rect(0, 0, 5, 5, lite).rect(1, 1, 4, 4, dark)));
    box(near, 5, y, 5, 11, y + 7, 11, (d) => (d < 2 ? top : side)); box(near, 6, y + 7, 6, 10, y + 9, 10, plain(dark), "d");
    const ring = kept("lr" + y, () => { const a = new Art(3, y ? 6 : 2); a.rect(0, 0, 2, 9, lite); for (let q = 0; q < a.h; q += 2) a.clear(1, q); return bake(a); });
    near.push(sheet([6.5, y + 9, 8], [3, 0, 0], [0, y ? 6 : 2, 0], ring, 0.8), sheet([8, y + 9, 6.5], [0, 0, 3], [0, y ? 6 : 2, 0], ring, 0.7));
    const far = kept("lf" + name + y, () => { const a = new Art(16, 16); a.rect(5, y, 10, y + 6, mix(dark, c[0], 0.55)).rect(6, y + 7, 9, y + 8, dark).rect(6, y + 2, 9, y + 4, c[0]); if (y) a.rect(7, 10, 8, 15, dark); return bake(a); });
    return { near, far: { tex: far, x: 0.5, y: 0, z: 0.5, w: 1, h: 1, k: 0.9 }, farAt: 1.6, colour: null, emissive: true };
}
const links = () => kept("chn", () => { const a = new Art(3, 16); for (let y = 0; y < 16; y++) { const k = y % 4; if (k === 0) a.set(1, y, [92, 98, 116]); else { a.set(0, y, [78, 84, 102]); a.set(2, y, [52, 56, 70]); } } return bake(a); });
const chain = (v) => ({ near: v === 1 ? [sheet([0, 6.5, 8], [0, 3, 0], [16, 0, 0], links(), 0.8), sheet([0, 8, 6.5], [0, 0, 3], [16, 0, 0], links(), 1)] : v === 2 ? [sheet([8, 6.5, 0], [0, 3, 0], [0, 0, 16], links(), 0.6), sheet([6.5, 8, 0], [3, 0, 0], [0, 0, 16], links(), 1)] : [sheet([6.5, 0, 8], [3, 0, 0], [0, 16, 0], links(), 0.8), sheet([8, 0, 6.5], [0, 0, 3], [0, 16, 0], links(), 0.65)], far: null, farAt: 99, colour: null });

// ---- flat things on walls and floors ----
/** The sheet one hair off a side of the cell: 0 north, 1 east, 2 south, 3 west (of the cell's inside), 4 floor, 5 ceiling. */
const lining = (side, tex, off, k = 1) => side === 0 ? sheet([0, 0, off], [16, 0, 0], [0, 16, 0], tex, 0.8 * k) : side === 1 ? sheet([16 - off, 0, 0], [0, 0, 16], [0, 16, 0], tex, 0.6 * k) : side === 2 ? sheet([0, 0, 16 - off], [16, 0, 0], [0, 16, 0], tex, 0.8 * k)
    : side === 3 ? sheet([off, 0, 0], [0, 0, 16], [0, 16, 0], tex, 0.6 * k) : side === 4 ? sheet([0, off, 16], [16, 0, 0], [0, 0, -16], tex, k) : sheet([0, 16 - off, 0], [16, 0, 0], [0, 0, 16], tex, 0.5 * k);
const ladder = (v) => {
    const t = kept("ladder", () => { const a = new Art(16, 16), c = [156, 122, 74], d = [112, 84, 48]; for (const y of [1, 5, 9, 13]) { a.rect(1, y + 1, 14, y + 1, c); a.rect(1, y, 14, y, d); } for (const x of [2, 12]) { a.rect(x, 0, x, 15, c); a.rect(x + 1, 0, x + 1, 15, dim(d, 1.1)); } return bake(a); });
    return { near: [lining({ 2: 2, 3: 0, 4: 1, 5: 3 }[v] ?? 2, t, 1)], far: null, farAt: 99, colour: null };
};
const leafy = (name, cover, c0, c1) => kept("lv" + name, () => { const a = new Art(16, 16), r = rng(name.length * 71); for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { const e = Math.sin(x * 1.9 + (y >> 2) * 2.4) * 0.22 + r() * 0.8; if (e < cover) a.set(x, y, mix(c0, c1, r()), name === "vine" ? 1 : 0); } return bake(a); });
const vine = (v) => { const t = leafy("vine", 0.58, [44, 70, 20], [70, 106, 34]), out = []; [[4, 0], [8, 1], [1, 2], [2, 3]].forEach(([bit, side]) => { if (v & bit) out.push(lining(side, t, 0.8)); }); if (!out.length) out.push(lining(5, t, 0.8)); return { near: out, far: null, farAt: 99, colour: null, tinted: true }; };
/** Lichen and its like: one bit per side of the cell it clings to (1 floor, 2 ceiling, 4 south, 8 west, 16 north, 32 east: measured on the ray boxes). */
const film = (v, name) => { const t = name === "glow_lichen" ? leafy(name, 0.55, [106, 126, 112], [150, 170, 150]) : leafy(name, 0.6, [14, 40, 48], [24, 74, 82]), out = []; [[1, 4], [2, 5], [4, 2], [8, 3], [16, 0], [32, 1]].forEach(([bit, side]) => { if (v & bit) out.push(lining(side, t, 0.3)); }); return { near: out, far: null, farAt: 99, colour: null }; };
const railArt = (name, curve) => kept("ra" + name + curve, () => {
    const a = new Art(16, 16), iron = /golden/.test(name) ? [214, 172, 64] : [168, 164, 156], tie = [118, 90, 54];
    if (!curve) { for (const y of [1, 5, 9, 13]) a.rect(1, y, 14, y + 1, tie); for (const x of [2, 13]) a.rect(x, 0, x, 15, iron); if (name !== "rail") a.rect(7, 0, 8, 15, /activator/.test(name) ? [120, 40, 32] : [96, 24, 18]); }
    // a quarter turn round the lower right corner
    else for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { const q = Math.hypot(15.5 - x, y + 0.5), g = Math.atan2(y + 0.5, 15.5 - x) / (Math.PI / 2); if (Math.abs(q - 2.5) < 0.7 || Math.abs(q - 13.5) < 0.7) a.set(x, y, iron); else if (q > 1.4 && q < 14.6 && ((g * 4 + 0.25) % 1) < 0.42) a.set(x, y, tie); }
    return bake(a);
});
function rail(v, name) {
    if (v >= 6) { const t = railArt(name, 1), y = 1, Q = [[[0, y, 16], [16, 0, 0], [0, 0, -16]], [[0, y, 0], [0, 0, 16], [16, 0, 0]], [[16, y, 0], [-16, 0, 0], [0, 0, 16]], [[16, y, 16], [0, 0, -16], [-16, 0, 0]]][v - 6]; return { near: [sheet(Q[0], Q[1], Q[2], t, 1)], far: null, farAt: 99, colour: null }; }
    const t = railArt(name, 0), Q = { 0: [[0, 1, 16], [16, 0, 0], [0, 0, -16]], 1: [[0, 1, 0], [0, 0, 16], [16, 0, 0]], 2: [[0, 1, 0], [0, 0, 16], [16, 16, 0]], 3: [[0, 17, 0], [0, 0, 16], [16, -16, 0]], 4: [[0, 1, 16], [16, 0, 0], [0, 16, -16]], 5: [[0, 17, 16], [16, 0, 0], [0, -16, -16]] }[v];
    return { near: [sheet(Q[0], Q[1], Q[2], t, 1)], far: null, farAt: 99, colour: null };
}
/** Scattered over 1 to 4 quarters of the floor. */
const scatter = (name, n) => kept("sc" + name + n, () => {
    const a = new Art(16, 16), r = rng(name.length * 13);
    for (let q = 0; q < n; q++) {
        const ox = q === 1 || q === 2 ? 8 : 0, oy = q === 0 || q === 1 ? 8 : 0;
        if (name === "leaf_litter") { for (let i = 0; i < 7; i++) { const x = ox + Math.floor(r() * 6), y = oy + Math.floor(r() * 6), c = mix([0.78, 0.78, 0.78], [1.24, 1.24, 1.24], r()).map((e) => e * 255); a.set(x, y, c, 1).set(x + 1, y, c, 1).set(x + (r() < 0.5 ? 0 : 1), y + 1, dim(c, 0.9), 1); } }
        else { const pink = name === "pink_petals", g = [92, 138, 50]; for (let i = 0; i < 5; i++) a.set(ox + r() * 8, oy + r() * 8, g); for (let i = 0; i < 3; i++) { const x = ox + 1 + Math.floor(r() * 5), y = oy + 1 + Math.floor(r() * 5), c = pink ? [236, 176, 208] : i === 1 ? [240, 238, 226] : [238, 204, 70]; a.rect(x, y, x + 1, y + 1, c).set(x, y, dim(c, 0.86)); if (i === 0) a.set(x + 2, y, c).set(x, y + 2, c); } }
    }
    return bake(a);
});
/** A picture lying in its cell, its upper edge to the north, east, south, west. */
const LYING = [[[0, 16], [16, 0, 0], [0, 0, -16]], [[0, 0], [0, 0, 16], [16, 0, 0]], [[16, 0], [-16, 0, 0], [0, 0, 16]], [[16, 16], [0, 0, -16], [-16, 0, 0]]];
const lying = (turn, y, tex) => { const [q, a, b] = LYING[turn]; return sheet([q[0], y, q[1]], a, b, tex, 1); };
function litter(v, name) {
    const t = scatter(name, (v & 3) + 1);
    return { near: [lying(v >> 2, name === "leaf_litter" ? 0.3 : 2.6, t)], far: null, farAt: 99, colour: name === "leaf_litter" ? typeColour(name) : null };
}
/** A lily pad on the game's screen in full light: the leaf and its rim. */
const PAD = [18, 74, 28], PAD_RIM = [11, 45, 17];
/** A round leaf with a rim a texel wide and a notch from the middle to its upper edge, wider outwards. */
function pad() {
    const a = new Art(16, 16), leaf = (x, y) => { const u = x - 7.5, w = y - 7.5; return Math.hypot(u, w) < 7.8 && !(w > 1 && Math.abs(u) < 0.6 + (w - 1) * 0.42); };
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (leaf(x, y)) a.set(x, y, leaf(x - 1, y) && leaf(x + 1, y) && leaf(x, y - 1) && leaf(x, y + 1) ? PAD : PAD_RIM);
    return a;
}
const lily = (v) => ({ near: [lying(v, 0.3, kept("lily", () => bake(pad())))], far: null, farAt: 99, colour: null });
/** Where the game turns a lily pad's notch (0 north, 1 east, 2 south, 3 west): by its place. Checked on two pads of one pond only. */
export function padTurn(x, y, z) {
    const l = Math.imul(x, 3129871) ^ Math.imul(z, 116129781) ^ y;
    return (2 - (((Math.imul(Math.imul(l, l), 42317861) + Math.imul(l, 11)) >> 16) & 3)) & 3;
}

// ---- furniture ----
/** Boards for furniture: each row a few long pieces of near tones, a darker joint every fifth row; the mean stays the body's. Its unevenness is that of the
 * game's chest on the recorded screen (8 % of the brightness), the pieces are our own. */
const boards = (a, r, body) => {
    for (let y = 0; y < a.h; y++) for (let x = 0, last = -1; x < a.w;) {
        let k = Math.floor(r() * 4); if (k === last) k = (k + 1) % 4; last = k;
        for (let n = 3 + Math.floor(r() * 4); n > 0 && x < a.w; n--, x++) a.set(x, y, dim(body, [0.92, 0.99, 1.05, 1.11][k] * (y % 5 === 4 ? 0.9 : 1)));
    }
    return a;
};
/** Body and rim as measured on the recorded screen (a chest in full light, its lid and its front). */
const CHEST = [[156, 109, 36], [48, 42, 33], [182, 182, 181]], ENDER = [[24, 36, 38], [12, 18, 20], [120, 220, 150]];
const chestArt = (name) => {
    const c = typeColour(name), [body, dark, latch] = name === "ender_chest" ? ENDER : /copper/.test(name) ? [c, dim(c, 0.42), CHEST[2]] : CHEST;
    const frame = (a) => a.rect(0, 0, 13, 0, dark).rect(0, 13, 13, 13, dark).rect(0, 0, 0, 13, dark).rect(13, 0, 13, 13, dark);
    const side = (lock) => kept("ch" + name + lock, () => { const a = frame(boards(new Art(14, 14), rng(31 + lock), body)).rect(0, 9, 13, 9, dark); if (lock) a.rect(6, 7, 6, 10, latch).rect(7, 7, 7, 10, dim(latch, 0.77)).rect(6, 7, 7, 7, dim(latch, 0.62)); return bake(a); });
    const top = kept("ct" + name, () => bake(frame(boards(new Art(14, 14), rng(37), body))));
    return { side, top };
};
/** Its front looks south, west, north or east (v 0..3). */
function chest(v, name) { const { side, top } = chestArt(name), near = [], front = [3, 5, 2, 4][v & 3]; box(near, 1, 0, 1, 15, 14, 15, (d) => (d < 2 ? top : side(d === front ? 1 : 0)), "d"); return { near, far: null, farAt: 99, colour: null }; }
/** A bed's half; v: where the head lies (0 south, 1 west, 2 north, 3 east), +4 the head's half. The colour cannot be read by a script: red, as beds are at first. */
function bed(v) {
    const red = [180, 47, 41], head = (v & 4) !== 0, to = v & 3, near = [], light = [186, 144, 78], under = [112, 85, 48], sheetW = [226, 226, 224];
    // the blanket: a lighter middle inside a darker hem, one fold before the pillow; no single light texels, they would read as dust
    const fold = (x, y) => (x === 0 || x === 15 ? 0.84 : x > 2 && x < 13 ? 1.03 : 0.97) * (head ? (y === 7 ? 1.08 : y === 6 ? 0.86 : 1) : y === 0 ? 0.8 : 1);
    const top = kept("bt" + head, () => { const a = new Art(16, 16); for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) a.set(x, y, dim(red, fold(x, y))); if (head) a.rect(0, 8, 15, 15, sheetW).rect(0, 8, 15, 8, dim(sheetW, 0.82)).rect(1, 10, 14, 15, [240, 240, 240]).rect(1, 10, 14, 10, dim(sheetW, 0.9)); return bake(a); });
    // the frame's light upper and dark lower edge, the blanket hanging over it with a dark hem
    const cloth = (a) => a.rect(0, 3, 15, 3, under).rect(0, 4, 15, 4, light).rect(0, 5, 15, 8, dim(red, 0.94)).rect(0, 5, 15, 5, dim(red, 0.72));
    // along the bed's side, the head to the right
    const side = kept("bs" + head, () => { const a = cloth(new Art(16, 9)); if (head) a.rect(8, 5, 15, 8, sheetW).rect(8, 5, 15, 5, dim(sheetW, 0.84)).rect(13, 0, 15, 2, under); else a.rect(0, 0, 2, 2, under); return bake(a); });
    const mirror = kept("bm" + head, () => { const a = cloth(new Art(16, 9)); if (head) a.rect(0, 5, 7, 8, sheetW).rect(0, 5, 7, 5, dim(sheetW, 0.84)).rect(0, 0, 2, 2, under); else a.rect(13, 0, 15, 2, under); return bake(a); });
    const end = kept("be" + head, () => { const a = cloth(new Art(16, 9)); if (head) a.rect(0, 5, 15, 8, sheetW); return bake(a.rect(0, 0, 2, 2, under).rect(13, 0, 15, 2, under)); });
    const T = [[[16, 9, 0], [-16, 0, 0], [0, 0, 16]], [[16, 9, 16], [0, 0, -16], [-16, 0, 0]], [[0, 9, 16], [16, 0, 0], [0, 0, -16]], [[0, 9, 0], [0, 0, 16], [16, 0, 0]]][to];
    near.push({ q: s16(T[0]), a: s16(T[1]), b: s16(T[2]), n: [0, 1, 0], tex: top, k: 1 });
    const away = [2, 4, 3, 5][to], toward = [3, 5, 2, 4][to];
    for (let d = 2; d < 6; d++) {
        if (d === (head ? away : toward)) continue;   // the seam between the halves
        // on which side is the head as one looks at this face?
        const right = { 2: 5, 3: 4, 4: 2, 5: 3 }[d], t = d === away || d === toward ? end : right === toward ? side : mirror;
        near.push(face(d, 0, 0, 0, 16, 9, 16, t));
    }
    return { near, far: null, farAt: 99, colour: null };
}
const doorArt = (kind, up) => kept("dr" + kind + up, () => {
    const a = new Art(16, 16), iron = kind === "iron";
    a.rect(0, 0, 15, 15, W, 1);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (!iron) a.set(x, y, dim(W, x % 5 === 4 ? 0.86 : 1.02 + ((x * 3 + y * 7) % 5) * 0.012), 1);
    a.rect(0, 0, 0, 15, dim(W, 0.82), 1).rect(15, 0, 15, 15, dim(W, 0.82), 1);
    if (up) { a.rect(0, 15, 15, 15, dim(W, 0.82), 1); for (const x of [3, 9]) for (const y of [4, 9]) a.rect(x, y, x + 3, y + 3, dim(W, 0.5), 1).rect(x, y + 3, x + 3, y + 3, dim(W, 0.4), 1); }
    else { a.rect(0, 0, 15, 0, dim(W, 0.76), 1).rect(2, 7, 13, 7, dim(W, 0.8), 1).rect(12, 12, 13, 13, dim(W, 0.42), 1); }
    return bake(a);
});
const trapArt = (kind) => kept("tr" + kind, () => { const a = new Art(16, 16).rect(0, 0, 15, 15, W, 1); a.rect(0, 0, 15, 0, dim(W, 0.8), 1).rect(0, 15, 15, 15, dim(W, 0.8), 1).rect(0, 0, 0, 15, dim(W, 0.8), 1).rect(15, 0, 15, 15, dim(W, 0.8), 1); for (const x of [2, 9]) for (const y of [2, 9]) a.rect(x, y, x + 4, y + 4, dim(W, 0.62), 1); return bake(a); });
/** A leaf of a door or trapdoor on the side of the cell the engine's hit told (v & 8: known): both broad faces. */
function leaf(v, name) {
    const trap = /trapdoor$/.test(name), kind = /iron/.test(name) ? "iron" : "wood", wood0 = name.replace(/_?(trap)?door$/, ""), c = /iron/.test(name) ? [206, 206, 206] : /copper/.test(name) ? typeColour(name) : typeColour((wood0 === "" || wood0 === "wooden" ? "oak" : wood0) + "_planks");
    if (!(v & 8)) return { near: [], far: null, farAt: 99, colour: c, keep: true };
    const t = trap ? trapArt(kind) : doorArt(kind, (v & 16) !== 0), a = v & 4 ? 13.08 : 0, b = v & 4 ? 16 : 2.92, ax = v & 3;
    return { near: ax === 1 ? [face(0, 0, a, 0, 16, b, 16, t), face(1, 0, a, 0, 16, b, 16, t)] : ax === 2 ? [face(2, 0, 0, a, 16, 16, b, t), face(3, 0, 0, a, 16, 16, b, t)] : [face(4, a, 0, 0, b, 16, 16, t), face(5, a, 0, 0, b, 16, 16, t)], far: null, farAt: 99, colour: c, keep: true };
}
function bell(v) {
    const at = v & 3, dir = (v >> 2) & 3, near = [], gold = (d, w, h) => kept(`bg${w}x${h}`, () => { const a = new Art(w, h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a.set(x, y, mix([246, 206, 84], [196, 140, 36], (x / w) * 0.7 + (y === 0 ? 0.3 : 0))); return bake(a); }), stone = plain([126, 126, 126]), bar = plain([106, 82, 48]);
    const turn = dir & 1, b = (x0, y0, z0, x1, y1, z1, m, skip) => (turn ? box(near, z0, y0, x0, z1, y1, x1, m, skip) : box(near, x0, y0, z0, x1, y1, z1, m, skip));
    b(5, 6, 5, 11, 13, 11, gold); b(4, 4, 4, 12, 6, 12, gold);
    if (at === 0) { b(0, 0, 6, 2, 16, 10, stone); b(14, 0, 6, 16, 16, 10, stone); b(2, 13, 7, 14, 15, 9, bar); }
    else if (at === 1) b(7, 13, 7, 9, 16, 9, bar); else b(3, 13, 7, 16, 15, 9, bar);
    return { near, far: null, farAt: 99, colour: null };
}
function bamboo(v) {
    const near = [], c = (d, w, h) => kept(`bb${w}x${h}`, () => { const a = new Art(w, h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a.set(x, y, dim([104, 148, 40], y % 8 === 0 ? 0.7 : x === 0 ? 1.12 : 0.96)); return bake(a); });
    box(near, 6.5, 0, 6.5, 9.5, 16, 9.5, c, "ud");
    if (v) { const t = kept("bl" + v, () => { const a = new Art(16, 16), r = rng(v * 7); for (let i = 0; i < 7 * v; i++) { const x = r() * 12, y = 4 + r() * 10; a.line(x, y, x + 3, y - 2, mix([80, 130, 28], [130, 178, 60], r())); } return bake(a); }); near.push(sheet([1, 0, 1], [14, 0, 14], [0, 16, 0], t, 0.9), sheet([1, 0, 15], [14, 0, -14], [0, 16, 0], t, 0.9)); }
    return { near, far: null, farAt: 99, colour: null };
}

/** The largest state number of each family (thin.js gives them); any other, from a damaged list or a later game, draws the plain form. */
const MOST = { fence: 15, gate: 15, wall: 511, pane: 15, glass: 63, bars: 15, torch: 4, lantern: 1, chain: 2, ladder: 5, vine: 15, film: 63, rail: 9, litter: 15, lily: 3, chest: 3, bed: 7, door: 31, trap: 31, bell: 15, bamboo: 2 };
const MAKE = { fence, gate, wall, pane, glass, bars, torch, lantern, chain, ladder, vine, film, rail, litter, lily, chest, bed, door: leaf, trap: leaf, bell, bamboo };
/**
 * The pictures of one cell: near (and far, a coarser set from `farAt` texels a pixel on: sheets, or one picture turned to the eye), colour: the block's
 * colour the drawings hold shares of, or null; keep: they lie on the engine's own box; emissive: no light falls on it.
 */
export function shapeOf(fam, name, v) {
    const make = MAKE[fam];
    if (make === undefined) return null;
    const most = fam === "rail" && name !== "rail" ? 5 : MOST[fam], w = v >= 0 && v <= most ? v : fam === "ladder" ? 2 : 0;
    return kept(`#${fam}|${name}|${w}`, () => make(w, name));
}
