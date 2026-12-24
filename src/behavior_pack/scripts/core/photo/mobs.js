// Mobs as boxes with faces of our own drawing: what makes a cow a cow at twenty pixels (patches, a white blaze, a pale snout with nostrils, eyes far apart, horns, an
// udder, dark hooves). The boxes start from the project's own models (core/mobmodels.js, 1/16 block around the feet, facing +z); every picture on them is
// drawn here from a plain description, coloured by mean colours measured on the recorded game screens (cow, pig, sheep, chicken) or estimated.
import { ALBEDO_V1 } from "../../data/albedo_v1.js";
import { modelOf, MODEL_PX, OWN } from "../mobmodels.js";
import { rng, bare } from "./looks.js";
import { kept } from "./plants.js";
import { Art, bake, mix, dim, cellHash } from "./raster.js";

const UP = 0, DOWN = 1, BACK = 2, FRONT = 3, LEFT = 4, RIGHT = 5;   // a part's faces; FRONT looks where the mob looks
const WHITE = [240, 240, 240], BLACK = [16, 16, 18];

/** Under this an unevenness is left out: it shows only where a tone lies near the border of two of the 16 levels, and there it flips from texel to texel. */
const EVEN = 0.09;
/** One colour, or with k from 0.09 up a mottled one (lumps of 2 texels), mean kept. */
const cloth = (c, k = 0, seed = 1) => k < EVEN ? (d, w, h) => kept(`cp${c}${w}x${h}`, () => { const a = new Art(w, h); return a.rect(0, 0, a.w - 1, a.h - 1, c); }) : (d, w, h) => kept(`cl${c}${k}${seed}${d}${w}x${h}`, () => {
    const a = new Art(w, h), r = rng(seed * 101 + d * 7 + w), n = [];
    for (let i = 0; i < 64; i++) n.push((r() - 0.5) * 2 * k);
    for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) a.set(x, y, dim(c, 1 + n[((x >> 1) * 5 + (y >> 1) * 3) & 63] + n[(x * 7 + y * 11) & 63] * 0.4));
    return a;
});
/**
 * A coat with a few large soft patches: pieces of three texels and more, lighter and darker by k - two neighbours lie at least one of the 16 levels apart, so none
 * flickers -, about as uneven as the game's own animals are inside one face (a pig's side 5 % of its mean, a sheep's 5 %, a chicken's 8 to 10), mean kept.
 */
const lumps = (c, k = 0.06, seed = 1) => (d, w, h) => kept(`lu${c}${k}${seed}${d}${w}x${h}`, () => {
    const a = new Art(w, h), r = rng(seed * 131 + d * 17 + w * 3 + h), t = new Float32Array(w * h).fill(1), n = Math.max(2, Math.round((w * h) / 20)); let sum = 0;
    for (let i = 0; i < n; i++) {
        const W = 3 + Math.floor(r() * Math.min(4, w / 2)), H = 2 + Math.floor(r() * Math.min(3, h / 2)), x0 = Math.floor(r() * w) - 1, y0 = Math.floor(r() * h) - 1, v = i % 2 ? 1 + k : 1 - k;
        for (let y = Math.max(0, y0); y < Math.min(h, y0 + H); y++) for (let x = Math.max(0, x0); x < Math.min(w, x0 + W); x++) t[y * w + x] = v;
    }
    for (const v of t) sum += v;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a.set(x, y, dim(c, (t[y * w + x] * w * h) / sum));
    return a;
});
const coat = (c, k, seed) => { const f = lumps(c, k, seed); return (d, w, h) => kept(`co${c}${k}${seed}${d}${w}x${h}`, () => bake(f(d, w, h))); };
/** Pictures by face over a base; each entry draws on the base's art. */
const skin = (key, base, on = {}) => (d, w, h) => kept(`sk${key}${d}${w}x${h}`, () => { const a = base(d, w, h), f = on[d] ?? (d >= 4 ? on.side : undefined) ?? on.all; if (!f) return bake(a); const b = new Art(a.w, a.h); b.px.set(a.px); f(b, d); return bake(b); });
const flat = (c, k, seed) => { const f = cloth(c, k, seed); return (d, w, h) => kept(`fl${c}${k}${seed}${d}${w}x${h}`, () => bake(f(d, w, h))); };
/** Irregular patches of another colour. */
const patches = (c, list) => (a) => { for (const [x, y, w, h] of list) { a.rect(x, y, x + w - 1, y + h - 1, c); a.rect(x + 1, y - 1, x + w - 2, y - 1, c); a.set(x + w, y + 1, c).set(x - 1, y + h - 2, c); } };
/** Two eyes at the outer sides of a face: the white outside, the dark pupil toward the nose. */
const eyes = (y, x0, x1, pupil = BLACK, white = WHITE) => (a) => { a.set(x0, y, white).set(x0 + 1, y, pupil).set(x1, y, white).set(x1 - 1, y, pupil); };
const also = (...f) => (a, d) => { for (const q of f) q(a, d); };

const part = (x0, y0, z0, x1, y1, z1, art, more) => ({ b: [x0, y0, z0, x1, y1, z1], art, ...more });

// ---- the farm ----
const cattle = (key, brown) => () => {
    const pale = [168, 166, 163], pink = [204, 143, 140], hoof = [40, 31, 25], B = cloth(brown, 0.1, 3);
    const leg = (w) => skin(key + "l" + w, B, { all: (a) => { a.rect(0, 0, 3, 1, hoof); if (w) a.rect(0, 3, 2, 6, pale).set(3, 4, pale); } });
    return { adult: 1.3, shadow: 0.7, parts: [
        part(-6, 11, -8, 6, 21, 10, skin(key + "b", B, { side: also(patches(pale, [[2, 3, 5, 5], [11, 5, 4, 4], [8, 1, 3, 2]])), 0: patches(pale, [[3, 6, 6, 7]]), 2: patches(pale, [[2, 4, 5, 5]]), 3: patches(pale, [[7, 2, 4, 5]]) })),
        part(-4, 15, 10, 4, 23, 16, skin(key + "h", B, { 3: also((a) => a.rect(3, 2, 4, 7, pale).rect(2, 5, 5, 5, pale), eyes(4, 0, 7)), side: patches(pale, [[1, 2, 2, 3]]) }), { head: true }),
        part(-3, 15, 16, 3, 18, 17, skin("cs", cloth(pale, 0.04, 2), { 3: (a) => a.rect(1, 1, 1, 1, [58, 56, 56]).rect(4, 1, 4, 1, [58, 56, 56]).rect(0, 0, 5, 0, dim(pale, 0.72)) }), { head: true }),
        part(-5, 20, 12, -4, 24, 13, flat([176, 170, 156], 0.06, 4), { small: true, head: true }), part(4, 20, 12, 5, 24, 13, flat([176, 170, 156], 0.06, 4), { small: true, head: true }),
        part(-2, 9, -3, 2, 11, 3, flat(pink, 0.05, 5), { small: true }),
        part(-6, 0, -7, -2, 11, -3, leg(1)), part(2, 0, -7, 6, 11, -3, leg(0)), part(-6, 0, 5, -2, 11, 9, leg(0)), part(2, 0, 5, 6, 11, 9, leg(1)),
    ] };
};
const cow = cattle("co", [70, 55, 41]), mooshroom = cattle("mo", [156, 26, 24]);
const pig = () => {
    // (the tail end and the lower edges a level darker, the back in lighter bands: soft, no marks of another colour)
    const top = lumps([231, 156, 148], 0.045, 6), low = lumps([234, 143, 137], 0.06, 6), P = (d, w, h) => (d === 0 ? top : low)(d, w, h), deep = [204, 122, 116], light = [246, 160, 153], leg = skin("pl", P, { 3: (a) => a.set(0, 0, [172, 94, 88]).set(2, 0, [172, 94, 88]), all: (a) => a.rect(0, 0, 0, 3, deep) });
    return { adult: 0.9, shadow: 0.7, parts: [
        part(-5, 6, -8, 5, 14, 8, skin("pb", P, { side: (a) => a.rect(3, 5, 10, 6, light).rect(0, 0, 15, 0, deep).rect(0, 0, 1, 2, deep), 0: (a) => a.rect(2, 1, 2, 9, light).rect(5, 5, 5, 14, light).rect(8, 2, 8, 8, light), 2: (a) => a.rect(0, 0, 9, 0, deep).rect(4, 3, 5, 5, deep).rect(6, 4, 6, 4, deep) })),
        part(-4, 8, 8, 4, 16, 16, skin("ph", P, { 3: also(eyes(4, 0, 7), (a) => a.rect(0, 7, 7, 7, light)), side: (a) => a.rect(3, 2, 4, 4, deep).rect(0, 0, 7, 0, deep) }), { head: true }),
        part(-2, 9, 16, 2, 12, 17, skin("ps", cloth([238, 164, 156], 0.02, 7), { 3: (a) => a.set(0, 1, [128, 62, 58]).set(3, 1, [128, 62, 58]) }), { head: true }),
        part(-5, 0, -7, -1, 6, -3, leg), part(1, 0, -7, 5, 6, -3, leg), part(-5, 0, 3, -1, 6, 7, leg), part(1, 0, 3, 5, 6, 7, leg),
    ] };
};
/** White as measured on the game's screen in full light (a sheep's back 245; its sides 0.6 to 0.8 of it); the other dyes are estimates. */
const WOOL = [[245, 245, 243], [226, 130, 44], [176, 84, 190], [104, 158, 214], [226, 200, 58], [120, 190, 40], [230, 150, 176], [78, 82, 86], [152, 152, 148], [40, 138, 146], [126, 62, 170], [62, 72, 166], [116, 80, 50], [92, 114, 38], [170, 50, 44], [38, 38, 42]];
const sheep = (e) => {
    const n = typeof e.color === "number" && e.color >= 0 && e.color < 16 ? e.color : 0, w = WOOL[n], tan = [180, 148, 122], K = "w" + n, wool = coat(w, n === 0 || n === 7 || n === 8 || n === 15 ? 0.055 : 0.07, 40);   // (the greys have codes of their own, a soft step shows there)
    const legs = [[-5, -7], [1, -7], [-5, 3], [1, 3]].flatMap(([x, z]) => [part(x, 0, z, x + 4, 6, z + 4, skin("sl", cloth(tan, 0.06, 9), { all: (a) => a.rect(0, 0, 3, 0, dim(tan, 0.6)) })), part(x - 0.5, 6, z - 0.5, x + 4.5, 12, z + 4.5, wool)]);
    return { adult: 1.3, shadow: 0.7, parts: [
        part(-6, 9, -8, 6, 20, 9, wool), part(-3, 15, 9, 3, 21, 15, skin("sf", cloth(tan, 0.04, 10), { 3: also(eyes(3, 0, 5), (a) => a.rect(2, 0, 3, 0, [214, 160, 150]).rect(0, 5, 5, 5, dim(tan, 0.9))) }), { head: true }),
        part(-3.7, 15.4, 8, 3.7, 21.7, 13, wool, { head: true }), ...legs,
    ], key: K };
};
const chicken = () => {
    const white = [226, 224, 222], W0 = lumps(white, 0.06, 11), beak = [182, 136, 62], yellow = [170, 138, 74], foot = flat(yellow, 0.04, 12);
    return { adult: 0.8, shadow: 0.35, parts: [
        part(-3, 5, -4, 3, 11, 4, coat(white, 0.08, 11)), part(-2, 9, 3, 2, 15, 6, skin("hh", W0, { 3: (a) => a.set(0, 4, BLACK).set(3, 4, BLACK), side: (a, d) => a.set(d === LEFT ? 0 : 2, 4, BLACK) }), { head: true }),
        part(-2, 11, 6, 2, 13, 8, flat(beak, 0.05, 13), { head: true }), part(-1, 9, 6, 1, 11, 7, flat([226, 16, 12], 0.03, 14), { head: true }),
        part(-4, 7, -3, -3, 11, 3, coat(dim(white, 0.93), 0.06, 15)), part(3, 7, -3, 4, 11, 3, coat(dim(white, 0.93), 0.06, 15)),
        part(-2, 0, 0, -1, 5, 1, foot, { thin: true }), part(1, 0, 0, 2, 5, 1, foot, { thin: true }), part(-2.5, 0, 0, -0.5, 0.5, 2.5, foot, { small: true }), part(0.5, 0, 0, 2.5, 0.5, 2.5, foot, { small: true }),
    ] };
};

// ---- people ----
const face = (hair, skinC, eye, more = () => {}) => also((a) => { a.rect(0, 6, 7, 7, hair).set(0, 5, hair).set(7, 5, hair); }, (a) => { a.set(1, 3, WHITE).set(2, 3, eye).set(6, 3, WHITE).set(5, 3, eye); }, (a) => a.rect(3, 2, 4, 2, dim(skinC, 0.78)), more);
const human = (o) => {
    const { skinC, hair, shirt, legs, shoes, key, arms = 0, faceMore, headArt, thin = false, eye = [70, 60, 150] } = o, S = cloth(skinC, 0.03, 16), H = cloth(hair, 0.08, 17);
    const head = headArt ?? skin(key + "h", S, { 3: face(hair, skinC, eye, faceMore), side: (a) => { a.rect(0, 5, 7, 7, hair).rect(4, 3, 7, 5, hair); }, 0: (a) => { const t = H(0, 8, 8); a.px.set(t.px); }, 2: (a) => a.rect(0, 2, 7, 7, hair) });
    const leg = skin(key + "l", cloth(legs, 0.05, 18), { all: (a) => a.rect(0, 0, 9, 1, shoes) }), arm = skin(key + "a", cloth(shirt, 0.05, 19), { all: (a) => a.rect(0, 0, 9, o.sleeve ?? 7, skinC) });
    const w = thin ? 2 : 4, x = 8 - (8 - 4 - w), up = arms === 1;
    return [
        part(-4, 0, -2, 0, 12, 2, leg, thin ? { b: [-3, 0, -1, -1, 12, 1] } : undefined), part(0, 0, -2, 4, 12, 2, leg, thin ? { b: [1, 0, -1, 3, 12, 1] } : undefined),
        part(-4, 12, -2, 4, 24, 2, o.torso ?? skin(key + "t", cloth(shirt, 0.05, 20), { 3: (a) => a.rect(3, 11, 4, 11, skinC).rect(0, 0, 7, 0, dim(shirt, 0.8)) })),
        ...(up ? [part(-x, 20, -2, -4, 24, 10, flat(skinC, 0.05, 21)), part(4, 20, -2, x, 24, 10, flat(skinC, 0.05, 21))] : [part(-x, 12, -w / 2, -4, 24, w / 2, arm), part(4, 12, -w / 2, x, 24, w / 2, arm)]),
        part(-4, 24, -4, 4, 32, 4, head, { head: true }),
    ];
};
const player = () => ({ adult: 1.8, shadow: 0.5, parts: human({ key: "pl", skinC: [190, 140, 112], hair: [62, 42, 26], shirt: [34, 160, 160], legs: [66, 62, 150], shoes: [96, 96, 98], faceMore: (a) => a.rect(3, 1, 4, 1, [130, 74, 60]) }) });
const zombie = (c, shirt, key) => () => ({ adult: 1.9, shadow: 0.5, parts: human({ key, skinC: c, hair: dim(c, 0.82), shirt, legs: [58, 52, 128], shoes: [80, 80, 84], arms: 1, headArt: skin(key + "h", cloth(c, 0.08, 22), { 3: (a) => a.rect(1, 3, 2, 3, [20, 26, 20]).rect(5, 3, 6, 3, [20, 26, 20]).rect(3, 1, 4, 2, dim(c, 0.72)) }) }) });
const skeleton = (c, key) => () => ({ adult: 1.9, shadow: 0.5, parts: human({ key, thin: true, skinC: c, hair: c, shirt: c, legs: c, shoes: dim(c, 0.86), sleeve: 0, arms: 1,
    headArt: skin(key + "h", cloth(c, 0.05, 23), { 3: (a) => a.rect(1, 3, 2, 4, [52, 52, 54]).rect(5, 3, 6, 4, [52, 52, 54]).rect(3, 2, 4, 2, [84, 84, 86]).rect(1, 0, 6, 0, [72, 72, 74]) }),
    torso: skin(key + "t", cloth(dim(c, 0.55), 0.05, 24), { all: (a) => { for (let y = 2; y < 12; y += 2) a.rect(0, y, a.w - 1, y, c); a.rect((a.w >> 1) - 1, 0, a.w >> 1, 11, c); } }) }) });
const villager = () => {
    const tan = [190, 140, 110], robe = [92, 64, 46], trim = [70, 48, 34], R = cloth(robe, 0.07, 25);
    return { adult: 1.9, shadow: 0.5, parts: [
        part(-4, 0, -2, 0, 6, 2, flat([72, 62, 58], 0.05, 26)), part(0, 0, -2, 4, 6, 2, flat([72, 62, 58], 0.05, 26)),
        part(-4, 4, -3, 4, 24, 3, skin("vr", R, { 3: (a) => a.rect(3, 0, 4, 12, trim).rect(0, 0, 7, 0, trim), side: (a) => a.rect(0, 0, 5, 0, trim) })),
        part(-8, 15, 0, -4, 23, 4, flat(robe, 0.07, 27)), part(4, 15, 0, 8, 23, 4, flat(robe, 0.07, 27)), part(-4, 15, 3, 4, 19, 7, skin("va", cloth(dim(robe, 0.94), 0.05, 28), { 3: (a) => a.rect(2, 1, 5, 2, tan) })),
        part(-4, 24, -4, 4, 34, 4, skin("vh", cloth(tan, 0.03, 29), { 3: (a) => a.rect(1, 5, 6, 5, [52, 36, 26]).set(1, 4, WHITE).set(2, 4, [40, 120, 50]).set(6, 4, WHITE).set(5, 4, [40, 120, 50]).rect(2, 1, 5, 1, dim(tan, 0.7)) }), { head: true }),
        part(-1, 23, 4, 1, 27, 6, flat(dim(tan, 0.94), 0.03, 30), { head: true }),
    ] };
};
const creeper = () => {
    const g = [96, 176, 82], G = cloth(g, 0.2, 31), foot = skin("cf", G, { all: (a) => a.rect(0, 0, 3, 0, [40, 60, 38]) });
    return { adult: 1.8, shadow: 0.5, parts: [part(-4, 6, -2, 4, 18, 2, flat(g, 0.2, 31)), part(-4, 18, -4, 4, 26, 4, skin("ce", G, { 3: (a) => a.rect(1, 4, 2, 5, BLACK).rect(5, 4, 6, 5, BLACK).rect(3, 2, 4, 3, BLACK).rect(2, 1, 5, 2, BLACK).rect(2, 0, 2, 0, BLACK).rect(5, 0, 5, 0, BLACK) }), { head: true }), part(-4, 0, -6, 0, 6, -2, foot), part(0, 0, -6, 4, 6, -2, foot), part(-4, 0, 2, 0, 6, 6, foot), part(0, 0, 2, 4, 6, 6, foot)] };
};
const spider = (c, key) => () => {
    const S = cloth(c, 0.14, 32), out = [part(-5, 5, -13, 5, 13, -1, flat(c, 0.14, 33)), part(-3, 6, -1, 3, 12, 5, flat(dim(c, 0.9), 0.1, 34)), part(-4, 5, 5, 4, 13, 13, skin(key + "h", S, { 3: (a) => { const r = [206, 24, 20]; a.rect(1, 3, 2, 4, r).rect(5, 3, 6, 4, r).set(0, 5, r).set(7, 5, r).set(3, 5, r).set(4, 5, r); } }), { head: true })];
    for (const z of [-2, 0, 2, 4]) for (const s of [-1, 1]) { out.push(part(s < 0 ? -14 : 4, 7, z - 0.5 + (z - 1) * 0.6, s < 0 ? -4 : 14, 9, z + 1.5 + (z - 1) * 0.6, flat(dim(c, 0.85), 0.1, 35))); out.push(part(s < 0 ? -16 : 14, 0, z - 0.5 + (z - 1), s < 0 ? -14 : 16, 8, z + 1.5 + (z - 1), flat(dim(c, 0.8), 0.1, 36))); }
    return { adult: 0.9, shadow: 0.9, parts: out };
};
const enderman = () => { const b = [24, 22, 28], f = flat(b); return { adult: 2.9, shadow: 0.5, parts: [part(-3, 0, -1, -1, 30, 1, f), part(1, 0, -1, 3, 30, 1, f), part(-4, 30, -2, 4, 38, 2, f), part(-6, 12, -1, -4, 38, 1, f), part(4, 12, -1, 6, 38, 1, f), part(-4, 38, -4, 4, 46, 4, skin("eh", cloth(b), { 3: (a) => a.rect(0, 3, 2, 3, [222, 120, 250]).set(1, 3, [250, 210, 255]).rect(5, 3, 7, 3, [222, 120, 250]).set(6, 3, [250, 210, 255]) }), { head: true })] }; };

const GREEN = [106, 150, 82], OWNERS = {
    cow, mooshroom, pig, sheep, chicken, player, villager, villager_v2: villager, wandering_trader: villager, creeper, enderman,
    zombie: zombie(GREEN, [38, 150, 150], "zo"), husk: zombie([176, 154, 108], [126, 104, 70], "hu"), drowned: zombie([98, 164, 152], [120, 138, 86], "dr"), zombie_villager: zombie(GREEN, [92, 64, 46], "zv"), zombie_villager_v2: zombie(GREEN, [92, 64, 46], "zv"),
    skeleton: skeleton([188, 188, 186], "sk"), stray: skeleton([150, 170, 172], "sy"), wither_skeleton: skeleton([52, 52, 54], "wk"), bogged: skeleton([134, 146, 108], "bo"), spider: spider([58, 50, 44], "sp"), cave_spider: spider([24, 60, 66], "cv"),
};
/** What tells a mob apart that has no skin of its own here: drawn on the front of its head. */
const MARKS = {
    iron_golem: (a) => a.rect(1, a.h - 5, 2, a.h - 5, [150, 44, 32]).rect(a.w - 3, a.h - 5, a.w - 2, a.h - 5, [150, 44, 32]).rect(1, a.h - 4, a.w - 2, a.h - 4, [120, 112, 104]),
};
/** Every other mob with a box model in the project: its boxes in their one colour with a few large soft patches (finer unevenness would flip between two of the
 * 16 levels from texel to texel and look like grain), two eyes on the head. */
function plainModel(type, own) {
    const m = modelOf(type); if (!m) return null;
    // the head: of the boxes in its own colour (the golem's vines are no face) the one that lies high and, of two alike, forward
    let front = -1, most = -Infinity;
    for (const mine of [true, false]) if (front < 0) m.forEach((p, i) => { const q = p[4] + 0.3 * p[5]; if ((p[6] === OWN || !mine) && p[3] - p[0] >= 4 && p[4] - p[1] >= 4 && p[4] > 6 && q > most) { most = q; front = i; } });
    const mark = MARKS[bare(type)] ?? ((a) => a.set(1, a.h >> 1, BLACK).set(a.w - 2, a.h >> 1, BLACK));
    return { adult: 0, shadow: 0.5, parts: m.map((p, i) => {
        const c = ALBEDO_V1[p[6] === OWN ? own : p[6]] ?? [140, 140, 140], base = lumps(c, 0.07, 50 + i), on = i === front ? mark : undefined;
        return part(p[0], p[1], p[2], p[3], p[4], p[5], on ? skin(`pm${type}${own}${i}`, base, { 3: on }) : coat(c, 0.07, 50 + i));
    }) };
}
/** The model of an entity (rec.entities' entry), or null: 0.2.1's one box in its own colour. */
export function mobModel(e) {
    const name = e.type.replace(/^minecraft:/, ""), f = Object.hasOwn(OWNERS, name) ? OWNERS[name] : undefined;
    return f ? kept(`mob${name}${name === "sheep" ? e.color ?? 0 : ""}`, () => f(e)) : kept(`mob${name}${e.albedo ?? 0}`, () => plainModel(e.type, e.albedo ?? 11));
}
/** A thing without a model (a boat, a minecart, an item ...): its box, not turned, in the capture's one colour. */
export function boxModel(e) {
    const w = (e.max.x - e.min.x) * 8, h = (e.max.y - e.min.y) * 16, l = (e.max.z - e.min.z) * 8, c = ALBEDO_V1[e.albedo ?? 11] ?? [140, 140, 140];
    return { adult: 0, shadow: 0, still: true, parts: [{ b: [-w, 0, -l, w, h, l], art: () => kept(`solid${c}`, () => bake(new Art(1, 1).set(0, 0, c))) }] };
}
export { cellHash, mix, MODEL_PX, UP, DOWN, BACK, FRONT, LEFT, RIGHT };
