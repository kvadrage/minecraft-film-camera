// The patterns: 16 x 16 tiles drawn by our own code from plain descriptions ("boards with staggered joints", "running-bond bricks", "blotches"). No picture,
// no texture file and no pixel of the game went into them. Pure and deterministic: the same tile on every device.
//
// A tile is drawn with row 0 at the top. Two sorts:
//   tone   one number per texel, how light it is against the rest. finish() takes the mean off and scales it to unit contrast (standard deviation 1); the
//          family (families.js) says how strong it is and which channels it moves. The mean over the tile is 0, so a calibrated colour keeps its mean.
//   paint  three numbers per texel (own colours, any scale): every channel is divided by its mean, so the mean factor is 1 per channel. For lumps of another
//          colour in a grey rock (LUMPS) all channels are divided by the mean brightness instead: the rock stays as grey as its block's colour, and the
//          face's mean leans to the lumps (0.2.1 gives an ore the colour of its rock, so this adds what the rock's colour lacks).
// For patterns.js a tile is kept in one of two ways: a picture of one block (FIXED) and the materials whose texels must not be missed or run into streaks (AVERAGED) as
// prefix sums on a grid of quarter texels, 65 x 65, so that the average over any box is four reads; any other material in 25 sizes, from its own texels to one cell a block (sizesOf).

/** Quarter texels per side of a tile. */
export const SUB = 64;
/** Entries per row of a prefix-sum plane. */
export const STRIDE = SUB + 1;
/** Where in such a plane, behind the sums, its 256 single texels stand, from the lowest row up: near by a pixel covers no more than one. */
export const SINGLE = STRIDE * STRIDE;

// ── drawing tools ───────────────────────────────────────────────────────────────────────────────────────────────────

/** A repeatable random source, 0 <= x < 1. @param {number} seed */
export function random(seed) {
    let a = Math.imul(seed, 0x9e3779b1) | 0;
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), a | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const blank = (v = 0) => new Float32Array(256).fill(v);
/** Texel index with wrap-around: every tile goes on in the next block. */
const at = (x, y) => ((y & 15) << 4) | (x & 15);
const each = (t, f) => { for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) t[(y << 4) | x] = f(x, y, t[(y << 4) | x]); return t; };
const rect = (t, x0, y0, x1, y1, v) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) t[at(x, y)] = v; return t; };
const add = (t, x0, y0, x1, y1, v) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) t[at(x, y)] += v; return t; };

/** Soft blotches, -1..1: random values every sx by sy texels (powers of two) with smooth steps between; wraps. */
function soft(seed, sx, sy) {
    const r = random(seed), nx = 16 / sx, ny = 16 / sy, g = new Float32Array(nx * ny);
    for (let i = 0; i < g.length; i++) g[i] = r() * 2 - 1;
    const ease = (f) => f * f * (3 - 2 * f), t = blank();
    for (let y = 0; y < 16; y++) {
        const gy = (y / sy) | 0, fy = ease(y / sy - gy), r0 = (gy % ny) * nx, r1 = ((gy + 1) % ny) * nx;
        for (let x = 0; x < 16; x++) {
            const gx = (x / sx) | 0, fx = ease(x / sx - gx), a = gx % nx, b = (gx + 1) % nx;
            t[(y << 4) | x] = (g[r0 + a] * (1 - fx) + g[r0 + b] * fx) * (1 - fy) + (g[r1 + a] * (1 - fx) + g[r1 + b] * fx) * fy;
        }
    }
    return t;
}
/** Sums of planes times weights. */
function mix(...parts) {
    const t = blank();
    for (let i = 0; i < parts.length; i += 2) { const p = parts[i], w = parts[i + 1]; for (let k = 0; k < 256; k++) t[k] += p[k] * w; }
    return t;
}
/** n short strokes of 2..len texels in the given directions, each lighter or darker by up to `amp`. */
function strokes(t, seed, n, len, dirs, amp) {
    const r = random(seed);
    for (let i = 0; i < n; i++) {
        let x = (r() * 16) | 0, y = (r() * 16) | 0;
        const d = dirs[(r() * dirs.length) | 0], l = 2 + ((r() * (len - 1)) | 0), v = (r() < 0.5 ? -1 : 1) * amp * (0.55 + 0.45 * r());
        for (let k = 0; k < l; k++) { t[at(x, y)] += v; x += d[0]; y += d[1]; }
    }
    return t;
}
/** Rounded stones: n centres kept apart, each stone its own tone, a dark seam between, light above and shade below. */
function stones(seed, n, seam, shade, tone) {
    const r = random(seed), c = [];
    for (let i = 0; i < n; i++) {
        let best = null, bd = -1;
        for (let k = 0; k < 10; k++) {   // the farthest of ten tries: stones of about one size
            const x = r() * 16, y = r() * 16;
            let d = 99;
            for (const q of c) { const dx = Math.abs(q[0] - x), dy = Math.abs(q[1] - y); d = Math.min(d, Math.hypot(Math.min(dx, 16 - dx), Math.min(dy, 16 - dy))); }
            if (d > bd) { bd = d; best = [x, y]; }
        }
        c.push([best[0], best[1], (r() * 2 - 1) * tone]);
    }
    return each(blank(), (x, y) => {
        let a = 99, b = 99, q = c[0], oy = 0;
        for (const s of c) {
            let dx = x + 0.5 - s[0], dy = y + 0.5 - s[1];
            dx -= 16 * Math.round(dx / 16); dy -= 16 * Math.round(dy / 16);
            const d = Math.hypot(dx, dy * 1.15);
            if (d < a) { b = a; a = d; q = s; oy = dy; } else if (d < b) b = d;
        }
        const edge = b - a;
        return edge < 0.9 ? -seam : q[2] - (oy / 3) * shade * (edge < 2.4 ? 1 : 0.4);
    });
}
/**
 * Rows of short dashes: every row is filled with runs of the given lengths, each in one of the given tones and never in the tone of the run before it. Of a few drawings
 * of a row the one least like the row above is taken, so dashes neither stack up nor line up; the last row minds the first one too, which lies under it in the next block.
 */
function dashes(seed, lens, tones, tries = 6) {
    const r = random(seed), t = blank(), row = new Float32Array(16);
    for (let y = 0; y < 16; y++) {
        let least = Infinity;
        for (let n = 0; n < tries; n++) {
            const from = (r() * 16) | 0; let x = 0, tone = NaN, first = NaN;
            while (x < 16) {
                const l = lens[(r() * lens.length) | 0]; let v = tones[(r() * tones.length) | 0];
                for (let k = 0; k < 9 && (v === tone || (x + l >= 16 && v === first)); k++) v = tones[(r() * tones.length) | 0];
                if (x === 0) first = v; tone = v;
                for (let k = 0; k < l && x < 16; k++, x++) row[(from + x) & 15] = v;
            }
            let like = 0; for (let q = 0; q < 16; q++) like += row[q] * ((y > 0 ? t[at(q, y - 1)] : 0) + (y === 15 ? t[q] : 0));
            if (like < least) { least = like; t.set(row, y << 4); }
        }
    }
    return t;
}
/** The same tile with rows and columns changed: dashes that stand upright. */
const upright = (t) => each(blank(), (x, y) => t[(x << 4) | y]);
/**
 * Rough stones set close, four or five texels each: every one is a little ball, lit up on the left, dark down on the right, with a black seam under it. n: how many. They fill the
 * whole face (a texel belongs to the stone it lies nearest to, a large stone reaches further), so no gap is wider than the seam and none runs on past two stones.
 * own, if given, gets every texel's stone.
 */
function knobs(seed, n, own = new Int8Array(256)) {
    const r = random(seed), c = [], wrap = (/** @type {number} */ d) => (d > 8 ? d - 16 : d < -8 ? d + 16 : d), away = (/** @type {number[]} */ s, /** @type {number} */ x, /** @type {number} */ y) => { const a = wrap(x - s[0]), b = wrap(y - s[1]) * 1.15; return a * a + b * b; };
    for (let i = 0; i < n; i++) {
        let best = [0, 0], bd = -1;
        for (let k = 0; k < 30; k++) { const x = r() * 16, y = r() * 16; let d = 999; for (const q of c) { const e = away(q, x, y); if (e < d) d = e; } if (d > bd) { bd = d; best = [x, y]; } }
        c.push([best[0], best[1], 1.7 + 0.7 * r(), (r() - 0.5) * 0.5]);   // its place, its half width, its own tone
    }
    each(own, (x, y) => { let b = 0, least = Infinity; for (let i = 0; i < n; i++) { const d = away(c[i], x + 0.5, y + 0.5) / (c[i][2] * c[i][2]); if (d < least) { least = d; b = i; } } return b; });
    return each(blank(), (x, y) => {
        const i = own[at(x, y)], s = c[i], dx = wrap(x + 0.5 - s[0]), dy = wrap(y + 0.5 - s[1]), d = Math.hypot(dx + 0.6, (dy + 0.7) * 1.1) / s[2];   // from the lit place, up on the left
        const under = own[at(x, y + 1)] !== i, beside = own[at(x + 1, y)] !== i;
        if ((under || beside) && dx + dy > 0) return under && (beside || dx > -0.5) ? -1.5 : -0.8;
        return (d < 0.45 ? 2 : d < 0.95 ? 0.8 : d < 1.25 ? -0.05 : -0.5) + s[3];
    });
}
/** A frame of one texel round the tile. */
const frame = (t, v, w = 1) => each(t, (x, y, o) => (x < w || y < w || x > 15 - w || y > 15 - w ? v : o));

// ── ground ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// Lawn, earth and sand: nearly every texel is a blade, a crumb, a grain of its own. Measured on the game's screens: the brightness of two texels
// side by side is all but independent there (correlation 0.02 to 0.11). Larger blotches look like waves in cloth as soon as the ground is seen at a slant. The seeds are
// picked so that it holds in the coarser sizes (sizesOf) too: with others earth stood in upright strokes from ten blocks on.
/** A lawn: single blades, some of two texels, in five plain greens. */
const lawn = () => dashes(63, [1, 1, 1, 1, 2], [-1.7, -1.2, -0.75, -0.75, -0.15, -0.15, 0.75, 0.75, 1.35, 2.4], 3);
const crumbs = () => dashes(192, [1, 1, 1, 2, 2], [-1.2, -1.2, -0.6, -0.6, -0.6, 0.5, 0.5, 0.9, 2.1], 3);
/** Earth: crumbs of one or two texels in four browns, each plain, and a few grey grits among them. */
function earth() {
    const t = each(crumbs(), (x, y, v) => 1 + 0.23 * v), r = random(22), p = [t, t.slice(), t.slice()];
    for (let i = 0; i < 8; i++) { const q = at(((i & 3) * 4 + r() * 4) | 0, ((i >> 1) * 4 + r() * 4) | 0), f = 0.85 + 0.35 * r(); p[0][q] = 0.97 * f; p[1][q] = 1.33 * f; p[2][q] = 1.97 * f; }
    return p;
}
/** Sand: grains of a texel or two, most of them alike, a few pale. */
const fine = () => dashes(171, [1, 1, 2], [-1.3, -0.8, -0.8, 0, 0, 0, 0.9, 0.9, 2.4], 3);
const pebbles = () => mix(stones(41, 24, 0.8, 0.5, 1), 1, soft(42, 1, 1), 0.2);
/** Furrows of a tilled field. */
const furrows = () => each(mix(soft(51, 2, 2), 0.35), (x, y, o) => o + [0.9, 0.4, -1.3, -0.3][y & 3]);
/** A trodden path: flat patches with a few darker chips. */
const trodden = () => strokes(mix(soft(61, 4, 4), 0.8, soft(62, 2, 2), 0.4), 63, 24, 3, [[1, 0], [0, 1]], 0.8);
/** A window: the share of frame. A thin line all round and two short glints, one near each of two corners. */
const window = () => each(blank(), (x, y) => (x === 0 || y === 0 || x === 15 || y === 15 ? 1 : (x + y === 7 && x > 1 && x < 6) || (x + y === 23 && x > 9 && x < 14) ? 0.6 : 0));
/** The lower edge of the grass on a block's side: 1 where grass hangs over the earth. Two to five texels deep, ragged. */
const fringe = () => { const d = [3, 4, 3, 2, 3, 5, 4, 3, 3, 2, 4, 3, 5, 3, 2, 4]; return each(blank(), (x, y) => (y < d[x] ? 1 : 0)); };

// ── stone ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Rock: level dashes of one texel's height in a few close greys. */
const rock = () => dashes(71, [1, 2, 2, 3, 3, 4], [-2, -0.95, -0.95, -0.95, 0.15, 0.15, 0.15, 0.15, 1.6, 1.6], 5);
const cobbles = () => knobs(1183, 15);
const rubble = () => mix(stones(83, 13, 1.25, 0.6, 0.7), 1, soft(84, 2, 1), 0.2);
/** Grains of two minerals. */
const speckle = () => mix(soft(91, 1, 1), 0.6, soft(92, 2, 2), 0.85, soft(93, 4, 4), 0.3);
const polished = () => { const t = mix(speckle(), 0.8); add(t, 0, 0, 15, 0, 0.7); add(t, 0, 0, 0, 15, 0.45); add(t, 0, 15, 15, 15, -1.2); return add(t, 15, 0, 15, 15, -0.9); };
const slate = () => mix(soft(101, 4, 1), 1, soft(102, 8, 2), 0.5, soft(103, 2, 2), 0.25);
const veins = () => strokes(mix(soft(111, 4, 4), 0.8, soft(112, 2, 2), 0.35), 113, 11, 6, [[1, 1], [1, -1], [1, 0]], 0.9);
const columns = () => mix(soft(121, 2, 16), 1, soft(122, 1, 8), 0.7, soft(123, 2, 2), 0.2);
/** Sandstone's side: a pale cap of two rows, a brown line under it, and a body of soft lumps, pale on top, a little browner underneath, only here and there as dark as the line. */
const courses = () => {
    const s = knobs(1316, 13), r = random(132);
    return each(blank(), (x, y) => { const o = s[(y << 4) | x]; return y === 0 ? 1.2 : y === 1 ? 0.8 : y === 2 ? -1.7 : o < -1.2 ? (r() < 0.55 ? -1.6 : -0.6) : o < -0.7 ? -0.5 : o < 1.7 ? 0.45 : r() < 0.7 ? 1.25 : 0.45; });
};
const slabEdge = () => frame(mix(soft(141, 4, 4), 0.35, soft(142, 1, 1), 0.2), -1.4);

// ── masonry ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Running bond: courses of h texels, bricks of w, every other course moved by half a brick; joints at the foot and the right side of a brick. */
function bond(seed, w, h, joint, tone, bevel) {
    const r = random(seed), tones = Array.from({ length: 64 }, () => (r() * 2 - 1) * tone);
    return each(mix(soft(seed + 1, 2, 1), 0.22), (x, y, o) => {
        const row = (y / h) | 0, sx = (x + (row & 1 ? w >> 1 : 0)) & 15, iy = y % h, ix = sx % w;
        if (iy === h - 1 || ix === w - 1) return joint + o * 0.4;
        return o + tones[(row * 4 + ((sx / w) | 0)) & 63] + (iy === 0 ? bevel : iy === h - 2 ? -bevel : 0) + (ix === 0 ? bevel * 0.5 : 0);
    });
}
/**
 * Bricks in grey mortar. All bricks have one hue and differ a little in brightness, each lit from its upper left corner to a darker foot; the mortar is as bright in red as
 * they are but far less red, and that difference is what still shows a course through a pixel of two texels. Strengths measured as mean colours on the recorded screens (a
 * roof in f, three places, brick and mortar told apart by their share of red): brick 1.00 / 0.88 / 0.83 of the wall's mean with a spread of 0.15, mortar 1.01 / 1.32 / 1.47
 * with 0.09. No brick strays to another hue: from ten blocks on it was a single red dash on a plain wall. The mortar is darkest under a brick's middle and brightest round the upright
 * joints, so that these still show where a brick is three pixels long.
 */
function bricks() {
    const r = random(151), p = [blank(), blank(), blank()], brick = [1, 0.88, 0.83], mortar = [1.01, 1.32, 1.47];
    // each its own tone, how far its lit upper edge runs from the left, where its dark foot begins
    const own = Array.from({ length: 8 }, (_, i) => [1 + (((i * 5) % 8) - 3.5) * 0.012, 3 + ((r() * 4) | 0), (r() * 3) | 0]);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
        const row = y >> 2, sx = (x + (row & 1) * 4) & 15, iy = y & 3, ix = sx & 7, [tone, lit, foot] = own[row * 2 + (sx >> 3)];
        const f = ix === 7 && iy < 3 ? 1 : iy === 3 ? (((ix + 4) & 7) < 6 && ((ix + 4) & 7) > 0 ? 0.9 : 0.98) : tone * (iy === 0 ? (ix < lit ? 1.17 : 1.07) : iy === 1 ? (ix < 5 ? 1 : 0.9) : ix < foot ? 0.93 : 0.8);
        for (let i = 0; i < 3; i++) p[i][at(x, y)] = (ix === 7 || iy === 3 ? mortar : brick)[i] * f;
    }
    return p;
}
const ashlar = () => bond(161, 16, 8, -2.1, 0.12, 0.55);
const setts = () => bond(171, 8, 4, -1.8, 0.3, 0.45);
const slabs = () => bond(181, 8, 8, -1.7, 0.2, 0.5);

// ── wood ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Four boards per block, a dark joint under each, their ends staggered, a grain along them. apart: how much one board's tone differs from the next one's. */
function boards(seed, soften, apart = 0.35) {
    const r = random(seed), end = [5, 13, 9, 1], tone = [0, 1, 2, 3].map(() => (r() * 2 - 1) * apart);
    return each(mix(soft(seed + 1, 8, 1), 0.55 * soften, soft(seed + 2, 4, 1), 0.35 * soften), (x, y, o) => {
        const b = y >> 2, e = end[b];
        if ((y & 3) === 3) return -2 + o * 0.5;
        if (x === e) return -0.9 + tone[b];   // the ends of a board show less than the long joints, else planks read as bricks
        return o + tone[b] + (x === ((e + 1) & 15) ? 0.35 : 0) + ((x === ((e + 2) & 15) || x === ((e - 2) & 15)) && (y & 3) === 1 ? -0.8 : 0);
    });
}
/**
 * Planks: all of one wood, so the boards are alike, or the palette turns every other board to another hue. The palette has few browns, and those between two of one hue lean to olive or
 * to orange: so a board is two tones that share one of its colours and a few soft streaks that share the next, with nothing lighter; and every texel of a joint is well under the
 * darkest streak, or the line breaks. It is no ruled line all the same: darker where it gapes. streak: how light the streaks are. joint: its tones.
 */
const plank = (streak, joint, many) => {
    const seam = dashes(193, [2, 3, 4, 4, 5], joint), grain = dashes(197, [2, 3, 4, 6], [...Array(many).fill([0.85, 0.75]).flat(), streak], 2), end = [5, 13, 9, 1];
    return each(blank(), (x, y) => { const row = y & 3; return row === 3 ? seam[at(x, y)] : x === end[y >> 2] ? (row === 2 ? -0.3 : -0.4) : grain[at(x, y)]; });
};
/** Bark: narrow upright dashes, dark, middling and light ones side by side. */
const bark = () => upright(dashes(201, [2, 3, 3, 4, 5, 7], [-2, -1.25, -1.25, -0.55, 0.2, 0.2, 0.45, 0.45, 1.4, 1.6], 3));
/**
 * Birch bark: pale, in soft level streaks, with three dark marks across a block: a wide one that bows over the trunk's edge, a small one lower down at the edge, a slanting one in
 * the middle. The edges get most of them, as in the game, where a trunk's two sides meet in one mark. Measured on its screens: a twelfth of the bark dark, at a quarter of the mean.
 */
const birch = () => {
    const t = dashes(211, [3, 4, 4, 5, 6], [-0.3, -0.05, -0.05, 0.2, 0.2]), dark = -2.9, half = -1.7;
    // row, place of the left end, its texels: # dark, + half as dark, for the thin ends
    for (const [y, x, line] of /** @type {[number, number, string][]} */ ([[3, 13, "+##+"], [4, 11, "+######"], [5, 2, "##+"], [8, 5, "+##"], [9, 6, "###+"], [13, 13, "+###"], [14, 15, "+"]])) [...line].forEach((c, k) => { t[at(x + k, y)] = c === "#" ? dark : half; });
    return t;
};
const stripped = () => mix(soft(221, 1, 16), 0.9, soft(222, 2, 8), 0.6, soft(223, 1, 4), 0.25);
/** The end of a log: rings round the middle, the bark as a rim. */
const rings = () => each(mix(soft(231, 2, 2), 0.18), (x, y, o) => { const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5)); return d > 7 ? -2.1 : o + (((d + 0.5) | 0) % 2 ? 0.55 : -0.35); });
/** Clumps of leaves, by rows of texels: # lit on top, + the leaves under it, - its shaded foot. */
const CLUMPS = [["_+#_", "+##+", "+#++", "-++-"], ["_##_", "###+", "++++", "-+-_"], ["_+#", "+##", "+++", "-+-"], ["_#+", "##+", "+++", "_--"]];
/**
 * The tones of broad leaves, in whole steps: [steps, how many of sixteen texels], the gaps first. Each list adds up to nothing, so a crown's mean is a tone itself, and the steps a
 * pixel's tone is put in (patterns.js crown) are the tile's own: a pixel that lies half on a leaf and half on a gap gets a tone the crown has anyway, and the snapshot no new colour.
 * Measured on the game's near crowns: a good third of a birch is gap, nearly black, its leaves three close greens and a few bright ones; an oak has fewer and thinner gaps and more
 * leaves in shade. The seeds (DRAW) are picked, with these very painters (with another generator a seed is of a tile nobody draws): a birch's for no level or upright run of more than
 * three gaps or four light leaves, three to nine gaps in any square of four texels each way, and neighbours as alike as the game's; an oak's for runs of no more than four and five, rows
 * and columns alike in the mean, and its neighbours' likeness (photo_patterns.test screens both).
 */
const LEAVES = { foliage: [[-4, 2], [-3, 2], [-1, 3], [1, 3], [2, 4], [3, 2]], sprigs: [[-4, 3], [-3, 3], [1, 4], [2, 3], [3, 2], [5, 1]] };
/** One such step of a tile, in deviations of its tone (the tile's deviation is 1); 0: the tile is not drawn in steps. @param {string} name */
export const stepOf = (name) => (Object.hasOwn(LEAVES, name) ? 1 / Math.sqrt(LEAVES[name].reduce((s, [v, n]) => s + v * v * n, 0) / 16) : 0);
/**
 * Deals a list of tones out by rank: the texels of every square of `side` texels are put in order by `field`, the darkest first, and take the tones in turn. So `field` says only which
 * texel is lighter than which, and every square has its full share of gaps and of bright leaves: none is a hole, none a blotch (4: a birch; 16: the whole tile, an oak, whose clumps
 * are larger than such a square).
 */
function dealt(field, tones, side) {
    const t = blank(), many = (side * side) / 16;
    for (let by = 0; by < 16; by += side) for (let bx = 0; bx < 16; bx += side) {
        const ks = []; for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) ks.push(at(bx + x, by + y));
        ks.sort((p, q) => field[p] - field[q] || p - q);   // by place where two are alike: the same tile on every engine
        let i = 0; for (const [tone, of16] of tones) for (let n = of16 * many; n > 0; n--) t[ks[i++]] = tone;
    }
    return t;
}
/**
 * An oak's leaves near by, as a field for `dealt`: clumps higher than wide, lit on top and in shade at the foot, over the dark inside of the tree; rows, across: how many stand on a
 * block, every other row moved by half a clump, which is the slanting weave an oak's crown has in the game. own: how much lighter or darker a whole clump is; rough: how much every texel
 * of it. Without the last a clump is three flat tones, and near by a crown was blotches (0.3.2): in the game a leaf's texel is hardly like the one beside it (0.1), a little like the one
 * below (0.2) and those aslant (0.2).
 */
function clumps(seed, rows, across, own, rough) {
    const r = random(seed), t = blank(-3), order = Array.from({ length: rows * across }, (_, i) => i);
    for (let i = order.length - 1; i > 0; i--) { const q = (r() * (i + 1)) | 0, o = order[i]; order[i] = order[q]; order[q] = o; }
    for (const i of order) {
        const row = (i / across) | 0, x0 = Math.round(((i % across) * 16 + (row & 1) * 8) / across + (r() - 0.5) * 1.6), y0 = Math.round((row * 16) / rows + (r() - 0.5) * 1.4), clump = CLUMPS[(r() * CLUMPS.length) | 0], mine = (r() - 0.5) * own, turned = r() < 0.5;
        clump.forEach((line, y) => [...line].forEach((c, x) => { if (c !== "_") t[at(x0 + (turned ? line.length - 1 - x : x), y0 + y)] = c === "-" ? 0 : (c === "#" ? 3 : 1.5) + mine; }));
    }
    return each(t, (x, y, o) => o + (r() - 0.5) * rough);
}
/**
 * A birch's leaves near by, as a field for `dealt`: a number drawn for every texel, to which those aslant of it are added (aslant: down to the right, counter: down to the left; leaves
 * hang in short slanting rows) and those two texels beside, above and below it taken off (apart), with those two aslant added again (again). So leaves and gaps take turns every two
 * texels or so, each way: the fine, even lattice of light and dark squares a birch's crown is in the game, where a texel is no more like the one beside it than like any other (0.0), but
 * unlike the one two further on (-0.2). Clumps of three or four texels, as an oak has them, were camouflage patches there (0.3.2).
 */
function strewn(seed, aslant, counter, apart, again) {
    const r = random(seed), n = blank(); for (let k = 0; k < 256; k++) n[k] = r() + r() - 1;
    return each(blank(), (x, y) => n[at(x, y)] + aslant * (n[at(x + 1, y + 1)] + n[at(x - 1, y - 1)]) + counter * (n[at(x + 1, y - 1)] + n[at(x - 1, y + 1)]) - apart * (n[at(x + 2, y)] + n[at(x - 2, y)] + n[at(x, y + 2)] + n[at(x, y - 2)]) + again * (n[at(x + 2, y + 2)] + n[at(x - 2, y - 2)] + n[at(x + 2, y - 2)] + n[at(x - 2, y + 2)]));
}
/** Needles: a regular weave. Upright strokes in a few close greens, and in every other column a short dark gap every fourth row, in the next such column two rows further on; a few are closed, every other one is only half as dark. */
function needles() {
    const r = random(261), t = upright(dashes(262, [2, 2, 3], [-0.45, 0.25, 0.25, 0.8], 4));
    for (let y = 0; y < 16; y += 2) for (let x = (y >> 1) & 1 ? 2 : 0; x < 16; x += 4) {
        const q = r(); if (q < 0.12) continue; const v = r() < 0.5 ? -1.7 : -1;
        t[at(x, y)] = v; if (q > 0.4) t[at(x, y + 1)] = v;
    }
    return t;
}
/** Upright blades. */
const blades = () => mix(soft(251, 1, 4), 0.9, soft(252, 1, 8), 0.6, soft(253, 4, 4), 0.3);
const crate = () => { const t = boards(261, 0.8); frame(t, -1.1); return each(t, (x, y, o) => (x === 1 || y === 1 ? o + 0.5 : o)); };
const staves = () => each(mix(soft(271, 1, 8), 0.4), (x, y, o) => (y === 3 || y === 12 ? -1.9 : (x & 3) === 3 ? -1.3 : o + 0.3));

// ── made things ─────────────────────────────────────────────────────────────────────────────────────────────────────

// The picture has few codes for a strong colour (a step of red is about 15 %): a weak pattern of soft clouds comes out as stains with hard outlines there. So clay and the
// mild pattern of the rest are a flat ground with a few small marks, each about one step of the codes.
/**
 * Wool is woven: stitches two texels wide, a light and a dark one in turn, the next row moved by one stitch; of every four rows one is lighter and one darker; and every stitch has a
 * little tone of its own. How much each of the three counts is measured on the game's near faces, white, red, yellow and blue alike: how far two places so many texels apart have
 * the same brightness (one texel along the row 0.43, two 0, four 0.5; one row up -0.38, four 0.45). In few tones, so that the rows repeat in the snapshot's text.
 */
function cloth() {
    const r = random(281), row = [0.5, 0.2, -0.6, -0.1], own = Array.from({ length: 128 }, () => [-1.1, -0.2, -0.1, 0.2, 0.5, 0.7][(r() * 6) | 0]);
    return each(blank(), (x, y) => { const n = x >> 1, v = ((n + y) & 1 ? 0.45 : -0.45) + row[y & 3] + own[y * 8 + n]; return CLOTH_TONE * Math.max(-2, Math.min(2, Math.round(v / CLOTH_TONE))); });
}
const CLOTH_TONE = 0.55;
/**
 * The same in a dye: how much of a light and of a dark stitch's change each channel takes. Chosen so that every stitch stays in
 * the wool's own hue after the palette, by day and in the shade: red had a fifth of its pixels brown, a blue shade turned teal. In yellow nearly all of it is in the green and the blue,
 * as in the game, where the light stitches lean to green: the palette has no two golds near enough to each other, and dark stitches of the same gold stood on it as single dashes.
 * Blue: the palette's blues are few there, and a wall that darkens to its foot (its corner shade) fell from one to the next in one row, a hard edge across the block. Light stitches
 * that gain red and hardly any green, and dark ones that lose blue first, go down to the next blue one after the other: the wall's mean falls with the shade.
 * @param {number[]} light @param {number[]} [dark]
 */
const dyed = (light, dark = light) => {
    const t = cloth();
    return light.map((q, i) => t.map((v) => 1 + 0.1 * v * (v < 0 ? dark[i] : q)));
};
/** A nearly smooth face: some twenty flecks of one to three texels, two of three darker. */
function flecks() {
    const r = random(292), t = blank(), c = [];
    for (let i = 0; i < 20; i++) {
        let x = 0, y = 0, far = -1;
        for (let q = 0; q < 8; q++) { const a = (r() * 16) | 0, b = (r() * 16) | 0; let d = 99; for (const [u, v] of c) { const dx = Math.abs(u - a), dy = Math.abs(v - b); d = Math.min(d, Math.hypot(Math.min(dx, 16 - dx), Math.min(dy, 16 - dy))); } if (d > far) { far = d; x = a; y = b; } }
        c.push([x, y]);
        const v = i % 3 ? -0.8 - 0.4 * r() : 0.7 + 0.4 * r(), l = 1 + ((r() * 3) | 0), down = r() < 0.35 ? 1 : 0;
        for (let q = 0; q < l; q++) t[at(x + q, y + (down ? q : 0))] = v;
    }
    return t;
}
const mottled = () => mix(soft(291, 4, 4), 1, soft(292, 2, 2), 0.5);
/** A lamp of the sea: a frame, inside it pale shards that meet in the middle, a darker seam between them. */
const lamp = () => each(mix(soft(301, 4, 4), 0.35), (x, y, o) => {
    const a = x - 7.5, b = y - 7.5, m = Math.max(Math.abs(a), Math.abs(b)); if (m > 7) return -1.7; if (m > 6) return -0.4;
    const s = Math.abs(a) - Math.abs(b); return Math.abs(s) < 0.9 ? -1.1 + o : (m | 0) % 3 === 1 ? 0.1 + o : 0.7 + o;
});
/** A cast plate: flat, lit along the top and the left, dark along the foot and the right, two short glints. */
const plate = () => { const t = blank(); for (let q = 0; q < 4; q++) { add(t, 4 + q, 7 - q, 4 + q, 7 - q, 0.55); if (q < 2) add(t, 10 + q, 11 - q, 10 + q, 11 - q, 0.55); } add(t, 0, 0, 15, 0, 1); add(t, 0, 0, 0, 15, 0.8); add(t, 0, 15, 15, 15, -1.2); return add(t, 15, 0, 15, 15, -1); };
const plates4 = () => each(mix(soft(311, 4, 4), 0.3), (x, y, o) => { const a = x & 7, b = y & 7; return o + (a === 7 || b === 7 ? -1.3 : a === 0 || b === 0 ? 0.8 : 0); });
const sheets = () => each(mix(soft(321, 8, 2), 0.3), (x, y, o) => o + [0.8, 0.2, 0.1, -1.1][y & 3]);
const streaks = () => strokes(mix(soft(331, 4, 4), 0.5), 332, 12, 6, [[1, -1]], 1);
const ribs = () => each(mix(soft(341, 1, 8), 0.35), (x, y, o) => o + [-1.4, -0.2, 0.6, 0.8, 0.5, 0, -1, 0.1, 0.7, 0.8, 0.3, -0.9, 0.2, 0.7, 0.5, -0.4][x]);
const spikes = () => { const t = each(mix(soft(351, 1, 8), 0.3), (x, y, o) => o + ((x & 3) === 0 ? -1.1 : 0.3)); for (let y = 1; y < 16; y += 4) for (let x = 2; x < 16; x += 4) t[at(x, y + (x & 4 ? 2 : 0))] = 2.4; return t; };
const holes = () => { const t = mix(soft(361, 2, 2), 0.5), r = random(362); for (let i = 0; i < 11; i++) { const x = (r() * 16) | 0, y = (r() * 16) | 0; add(t, x, y, x + (r() < 0.5 ? 1 : 0), y + 1, -2); } return t; };
/** Tied straw: stalks upright on the side, pale where they catch the light, and two dark red-brown bands round it. */
function straw() {
    const o = mix(soft(371, 1, 4), 0.85, soft(372, 1, 8), 0.6), band = [0.53, 0.35, 0.2], stalk = [1.16, 1.22, 1.27], live = [0.3, 0.32, 0.5];
    return band.map((q, i) => each(o.slice(), (x, y, v) => (y === 3 || y === 4 || y === 11 || y === 12 ? q * (1 + 0.12 * v) : stalk[i] * (1 + live[i] * v))));
}
const strawEnd = () => each(mix(soft(381, 1, 1), 0.5), (x, y, o) => { const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5)) | 0; return x === 4 || x === 11 ? -1.5 : o + (d & 1 ? 0.7 : -0.4); });

/** Paint: a list of colours by letter and 16 rows of letters. */
function letters(palette, rows, wobble, seed) {
    const n = soft(seed, 1, 1), p = [blank(), blank(), blank()];
    for (let k = 0; k < 256; k++) { const c = palette[rows[k >> 4][k & 15]], f = 1 + n[k] * wobble; for (let i = 0; i < 3; i++) p[i][k] = c[i] * f; }
    return p;
}
const fill = (rows) => rows.map((r) => r.padEnd(16, r[r.length - 1]));

/**
 * Shelves of books: wood rims, two rows of spines of several widths and heights, dark behind them. Mostly red, green and blue, a pale one here and there: the shares
 * and the mean colour of each hue as measured on the recorded screen (red 17 % of the face, green 14, blue 10, grey and pale 3).
 */
function books() {
    const wood = [168, 134, 82], dark = [44, 34, 21], r = random(391), p = [blank(), blank(), blank()], kinds = { r: [156, 32, 18], g: [70, 122, 44], o: [112, 120, 30], b: [50, 94, 150], t: [36, 116, 104], w: [110, 66, 34], p: [190, 188, 180] };
    const put = (x, y, c, f) => { for (let i = 0; i < 3; i++) p[i][at(x, y)] = c[i] * f; };
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) put(x, y, y === 0 || y === 7 || y === 8 || y === 15 || x === 0 || x === 15 ? wood : dark, y === 8 || y === 0 || x === 0 ? 1.08 : 0.94);
    // a deck of spines, so that the shares hold; no two of a kind side by side
    const deck = [..."rrrrrgggoobbbbtwwp"];
    for (let i = deck.length - 1; i > 0; i--) { const q = (r() * (i + 1)) | 0, c = deck[i]; deck[i] = deck[q]; deck[q] = c; }
    for (let i = 1; i < deck.length; i++) if (deck[i] === deck[i - 1]) { const q = deck.findIndex((c, n) => c !== deck[i] && deck[n - 1] !== deck[i] && deck[n + 1] !== deck[i] && c !== deck[i - 1] && c !== deck[i + 1]); if (q >= 0) { const c = deck[i]; deck[i] = deck[q]; deck[q] = c; } }
    let n = 0;
    for (const top of [1, 9]) for (let x = 1; x < 15;) {
        const w = r() < 0.55 ? 2 : 1, h = [0, 1, 1, 2, 3][(r() * 5) | 0], c = kinds[deck[n++ % deck.length]], tone = 0.88 + 0.26 * r();
        for (let a = x; a < Math.min(15, x + w); a++) for (let y = top + h; y < top + 6; y++) put(a, y, c, tone * (a === x ? 1.08 : 0.92) * (y === top + h + 1 ? 1.2 : 1));
        x += w;
    }
    return p;
}
/**
 * A chest: dark frame, boards, the lid's edge, a latch on the front. Its body is 14 texels wide and 14 high in its cell: the pattern is drawn on those, and the
 * texels beside it, which no ray meets, hold the mean of the seen ones. 0.2.1 draws a chest in the colour of oak boards, CHEST. The frame and the latch keep
 * their own colours on it, the boards take what is left, so that the face's mean is CHEST in every channel.
 */
const CHEST = [162, 130, 78];
function chest(face) {
    const f = [58, 48, 34], m = [168, 168, 168], n = [112, 112, 114], O = [0, 0, 0], I = [1, 1, 1], edge = "ffffffffffffff", wood = "fggggggggggggf", line = "fllllllllllllf";
    const seen = face === "top" ? [edge, ...Array.from({ length: 12 }, (_, i) => (i % 5 === 4 ? line : wood)), edge] : [edge, wood, wood, wood, edge, wood, wood, wood, line, wood, wood, wood, wood, edge];
    if (face === "front") for (const [y, c] of [[3, "m"], [4, "m"], [5, "n"], [6, "m"]]) seen[y] = seen[y].slice(0, 6) + c + c + seen[y].slice(8);
    const none = "................", rows = seen.map((r) => "." + r + "."), all = face === "top" ? [none, ...rows, none] : [none, none, ...rows];
    const boards = letters({ ".": O, f: O, g: I, l: [0.84, 0.84, 0.84], m: O, n: O }, all, 0.09, 401), rest = letters({ ".": O, f, g: O, l: O, m, n }, all, 0.05, 402);
    return boards.map((q, i) => {
        let w = 0, o = 0;
        for (let k = 0; k < 256; k++) { w += q[k]; o += rest[i][k]; }
        const gain = (196 * CHEST[i] - o) / w;
        return q.map((v, k) => (all[k >> 4][k & 15] === "." ? CHEST[i] : v * gain + rest[i][k]));
    });
}
/** A work table: a grid on the top, a frame with hung tools at the sides. */
function table(face) {
    const w = [150, 112, 66], d = [84, 58, 34], p = [186, 150, 98], s = [150, 150, 152], k = [46, 34, 22];
    return letters({ w, d, p, s, k }, face === "top"
        ? ["dddddddddddddddd", "dwwwwwwwwwwwwwwd", "dwkkkkkkkkkkkkwd", "dwkpppkpppkppkwd", "dwkpppkpppkppkwd", "dwkpppkpppkppkwd", "dwkkkkkkkkkkkkwd", "dwkpppkpppkppkwd", "dwkpppkpppkppkwd", "dwkpppkpppkppkwd", "dwkkkkkkkkkkkkwd", "dwkpppkpppkppkwd", "dwkpppkpppkppkwd", "dwkkkkkkkkkkkkwd", "dwwwwwwwwwwwwwwd", "dddddddddddddddd"]
        : ["pppppppppppppppp", "wwwwwwwwwwwwwwww", "dddddddddddddddd", "dwwwwwwddwwwwwwd", "dwsssswddwkkwwwd", "dwsssswddwwkwwwd", "dwwkkwwddwwkwssd", "dwwkkwwddwwkkssd", "dwwkkwwddwwwwssd", "dwwkkwwddwwwwwwd", "dwwwwwwddwwwwwwd", "dddddddddddddddd", "dwwwwwwddwwwwwwd", "dwwwwwwddwwwwwwd", "dwwwwwwddwwwwwwd", "dddddddddddddddd"], 0.1, 411);
}
/** A furnace's front: a slot above, an arched mouth below. */
const oven = (lit) => letters({ s: [150, 150, 150], d: [96, 96, 96], k: lit ? [255, 150, 40] : [30, 29, 28], e: [70, 70, 70] }, ["dddddddddddddddd", "dssssssssssssssd", "dssssssssssssssd", "dsseeeeeeeeeessd", "dsskkkkkkkkkkssd", "dssssssssssssssd", "dddddddddddddddd", "dssssssssssssssd", "dssseeeeeeeesssd", "dsseekkkkkkeessd", "dssekkkkkkkkessd", "dssekkkkkkkkessd", "dssekkkkkkkkessd", "dssekkkkkkkkessd", "dseeeeeeeeeeeesd", "dddddddddddddddd"], 0.12, 421);
/** The halves of a door: panes above, panels below. */
const door = (upper) => { const t = boards(431, 0.5); frame(t, -1); const box = (x0, y0, x1, y1, v) => { rect(t, x0, y0, x1, y1, v); add(t, x0, y1 + 1, x1, y1 + 1, 0.8); }; if (upper) { box(3, 2, 6, 6, -3.4); box(9, 2, 12, 6, -3.4); box(3, 9, 6, 13, -3.4); box(9, 9, 12, 13, -3.4); } else { box(3, 1, 12, 2, -0.9); box(3, 5, 6, 12, -0.9); box(9, 5, 12, 12, -0.9); } return t; };
const lattice = () => { const t = boards(441, 0.5); frame(t, -0.9, 2); for (const [x, y] of [[4, 4], [9, 4], [4, 9], [9, 9]]) rect(t, x, y, x + 2, y + 2, -2.8); return t; };
/** Lumps of a mineral in rock: rock 1, lumps in the mineral's own colour (against the rock). */
function ore(colour, seed) {
    const base = rock(), r = random(451 + seed), p = [blank(), blank(), blank()];
    for (let k = 0; k < 256; k++) for (let i = 0; i < 3; i++) p[i][k] = 1 + base[k] * 0.085;
    for (const [cx, cy] of [[3, 3], [10, 2], [6, 8], [13, 8], [2, 12], [10, 13]]) {
        const n = 3 + ((r() * 3) | 0);
        for (let j = 0; j < n; j++) { const q = at(cx + ((r() * 3) | 0), cy + ((r() * 3) | 0)), f = 0.8 + r() * 0.45; for (let i = 0; i < 3; i++) p[i][q] = colour[i] * f; }
    }
    return p;
}
/** Two tones by a mask of blotches: moss on stones, grass litter, crust on fire. */
function patched(under, k, colour, seed, share) {
    const m = mix(soft(seed, 4, 4), 1, soft(seed + 1, 2, 2), 0.6), sorted = Array.from(m).sort((a, b) => b - a), cut = sorted[Math.round(256 * share)], p = [blank(), blank(), blank()];
    for (let q = 0; q < 256; q++) for (let i = 0; i < 3; i++) p[i][q] = (1 + under[q] * k) * (m[q] > cut ? colour[i] : 1);
    return p;
}
/**
 * Cobbles with moss over half of them: a stone is overgrown or it is bare, as a whole, and the moss hangs over the bare one beside it by a texel here and there. Moss takes the
 * stones' light and dark, but less of it; its colours and the share are measured as means of the game's near face.
 */
function mossCobbles() {
    const own = new Int8Array(256), u = knobs(MOSSY[0], MOSSY[1], own), r = random(471), stone = [75, 75, 75], moss = [56, 65, 39];
    const grown = (/** @type {number} */ q) => own[q] % 2 === 0, hung = each(new Uint8Array(256), (x, y) => (grown(at(x, y)) || ((grown(at(x, y - 1)) || grown(at(x - 1, y))) && r() < 0.4) ? 1 : 0));
    return stone.map((v, i) => each(blank(), (x, y) => { const q = at(x, y); return hung[q] ? moss[i] * (1 + 0.17 * u[q]) : v * (1 + 0.21 * u[q]); }));
}
const MOSSY = [3790, 18];
const gourd = () => { const t = ribs(); for (const [x0, y0, x1, y1] of [[2, 4, 5, 6], [10, 4, 13, 6], [3, 10, 12, 12], [5, 9, 6, 9], [9, 9, 10, 9]]) rect(t, x0, y0, x1, y1, -4.2); return t; };
const powderKeg = () => letters({ r: [186, 58, 40], d: [132, 36, 26], w: [214, 208, 200], k: [60, 56, 54] }, ["rrdrrrdrrrdrrrdr", "rrdrrrdrrrdrrrdr", "rrdrrrdrrrdrrrdr", "rrdrrrdrrrdrrrdr", "dddddddddddddddd", "wwwwwwwwwwwwwwww", "wkkkwkwwkwkkkwww", "wwkwwkkwkwwkwwww", "wwkwwkwkkwwkwwww", "wwkwwkwwkwwkwwww", "wwwwwwwwwwwwwwww", "dddddddddddddddd", "rrdrrrdrrrdrrrdr", "rrdrrrdrrrdrrrdr", "rrdrrrdrrrdrrrdr", "rrdrrrdrrrdrrrdr"], 0.06, 461);

// ── our own two blocks ──────────────────────────────────────────────────────────────────────────────────────────────

// Their textures are the add-on's own (tools/assets/icons.py), so a photo shows them as they are: these tiles hold the colours themselves (OWN).
/** Boxes of colour laid over each other: [x0, y0, x1, y1, [r, g, b]], the first one the whole face. */
function boxes(list) {
    const p = [blank(), blank(), blank()];
    for (const [x0, y0, x1, y1, c] of list) for (let i = 0; i < 3; i++) rect(p[i], x0, y0, x1, y1, c[i] / 255);
    return p;
}
const all4 = (c) => [0, 0, 15, 15, c], W1 = [172, 124, 74], W2 = [142, 100, 58], W3 = [112, 76, 42], W4 = [84, 56, 30], W5 = [58, 38, 20];
/** The Darkroom Table's side: the bench's lit edge, a cabinet, the red window with its lamp, a drawer with a pale knob. */
const benchSide = () => boxes([all4(W4), [1, 3, 14, 13, W3], [0, 0, 15, 0, W1], [0, 1, 15, 1, W2], [0, 2, 15, 2, W5], [2, 4, 13, 14, W5], [3, 5, 12, 10, [120, 18, 16]],
    [4, 6, 11, 9, [196, 36, 30]], [5, 7, 10, 8, [240, 92, 70]], [7, 6, 8, 9, [240, 92, 70]], [7, 7, 8, 8, [255, 168, 140]], [3, 12, 12, 12, W2], [3, 13, 12, 13, W3], [7, 12, 8, 12, [206, 196, 176]]]);
/** Its top: three white trays with their baths, a print in the first, another one drying. */
const benchTop = () => {
    const tray = (x0, y0, x1, y1, bath) => [[x0, y0, x1, y1, [238, 238, 234]], [x0, y1, x1, y1, [176, 176, 174]], [x1, y0 + 1, x1, y1, [176, 176, 174]], [x0 + 1, y0 + 1, x1 - 1, y1 - 1, bath]];
    return boxes([all4(W2), [0, 3, 15, 4, W3], [0, 11, 15, 12, W3], [0, 8, 15, 8, W4], [0, 15, 15, 15, W4], ...tray(1, 1, 7, 7, [168, 106, 38]), [3, 3, 5, 5, [220, 214, 200]], [3, 4, 4, 5, [160, 158, 152]],
        ...tray(9, 1, 14, 7, [152, 134, 54]), ...tray(1, 9, 9, 14, [73, 89, 107]), ...tray(11, 9, 14, 13, [84, 160, 210]), [12, 12, 13, 12, [50, 150, 40]], [13, 10, 13, 10, [240, 216, 69]]]);
};
const benchFoot = () => boxes([all4(W3), ...[3, 7, 11, 15].map((y) => [0, y, 15, y, W5]), ...[[3, 1], [12, 1], [6, 4], [1, 5], [9, 6], [12, 9], [3, 9], [6, 10], [9, 12], [2, 13], [13, 14]].map(([x, y], i) => [x, y, x, y, i % 3 ? W4 : W2])]);
/** The Photo Frame's back and edges: walnut boards with four nails. */
const frameWood = () => boxes([all4([112, 70, 38]), [1, 1, 14, 14, [96, 60, 32]], ...[4, 9, 13].map((x) => [x, 1, x, 14, [84, 52, 28]]), ...[[2, 3], [12, 3], [2, 12], [12, 12]].map(([x, y]) => [x, y, x, y, [150, 150, 158]])]);
/** The little landscape a hung photo stands for, by its process: sky, low sky, the sun and its rim, crown and its shade, trunk, hill, ground, the ground's shade. */
const SCENES = [
    [[173, 173, 173], [148, 148, 148], [255, 255, 255], [239, 239, 239], [33, 33, 33], [8, 8, 8], [16, 16, 16], [107, 107, 107], [74, 74, 74], [41, 41, 41]],
    [[74, 162, 227], [157, 169, 241], [240, 216, 69], [230, 218, 166], [29, 105, 35], [14, 85, 24], [95, 54, 27], [84, 189, 79], [34, 155, 28], [29, 118, 19]],
    [[3, 23, 4], [6, 49, 10], [215, 255, 190], [174, 246, 156], [17, 118, 25], [12, 84, 17], [10, 75, 15], [98, 214, 93], [61, 179, 63], [25, 144, 34]],
];
/** Its front by what hangs in it (filmcam:pic): 0 nothing, 1 black and white, 2 colour, 3 night, 4 infrared: a dark edge, a walnut rim lit from the upper left, a white mat, the picture. */
function frameFront(pic) {
    const list = [all4([112, 70, 38]), [1, 1, 14, 14, [46, 28, 16]], [2, 2, 13, 13, [78, 48, 26]], [2, 2, 12, 2, [150, 98, 54]], [2, 2, 2, 12, [150, 98, 54]]];
    if (pic === 0) {
        list.push([3, 3, 12, 12, [44, 48, 62]], [4, 4, 12, 12, [62, 68, 86]]);   // dark felt, a paper corner in each of its corners
        for (const [x, y, dx, dy] of [[4, 4, 1, 1], [11, 4, -1, 1], [4, 11, 1, -1], [11, 11, -1, -1]]) for (const [a, b] of [[0, 0], [1, 0], [0, 1]]) list.push([x + a * dx, y + b * dy, x + a * dx, y + b * dy, [232, 226, 210]]);
        return boxes(list);
    }
    list.push([3, 3, 12, 12, [250, 250, 246]]);
    if (pic === 4) {   // a warm figure before the cold dark
        const cold = [13, 0, 47], rim = [213, 49, 84], warm = [252, 148, 5], hot = [255, 227, 102];
        list.push([4, 4, 11, 11, cold], [4, 8, 11, 10, [68, 0, 127]], [6, 4, 9, 7, rim], [5, 7, 10, 9, rim], [7, 5, 8, 6, hot], [6, 7, 9, 10, warm], [5, 8, 10, 9, warm], [7, 8, 8, 9, hot], [6, 11, 6, 11, warm], [9, 11, 9, 11, warm]);
        return boxes(list);
    }
    const [sky, low, sun, rim, crown, shade, trunk, hill, ground, dark] = SCENES[pic - 1];
    list.push([4, 4, 11, 11, ground], [4, 4, 11, 7, sky], [8, 7, 11, 7, low], [9, 8, 10, 8, low], [10, 4, 11, 5, sun], [10, 4, 10, 4, rim], [5, 5, 6, 5, crown], [4, 6, 7, 7, crown], [5, 6, 5, 6, shade], [4, 7, 4, 7, shade], [6, 7, 6, 7, shade],
        [4, 8, 8, 8, hill], [8, 9, 9, 9, hill], [5, 8, 5, 9, trunk], [6, 11, 6, 11, dark], [10, 11, 11, 11, dark]);
    if (pic === 2) list.push([7, 9, 7, 9, [201, 15, 13]], [10, 9, 10, 9, [201, 15, 13]]);
    return boxes(list);
}

/** Every tile by name. */
const DRAW = {
    lawn, earth, fine, pebbles, furrows, trodden, rock, cobbles, rubble, speckle, polished, slate, veins, columns, courses, slabEdge, bricks, ashlar, setts, slabs,
    planks: () => plank(0.13, [-2.25, -1.7, -1.2], 2), planksPale: () => plank(-0.2, [-2.3, -2, -1.6], 3), bark, birch, stripped, rings, foliage: () => dealt(clumps(18892, 5, 4, 1.5, 1.5), LEAVES.foliage, 16), sprigs: () => dealt(strewn(8307, 0.2, 0.1, 0.12, 0.06), LEAVES.sprigs, 4), needles, blades, crate, staves, cloth, clothYellow: () => dyed([-0.4, 1.2, 4], [-0.24, 0.72, 2.4]), clothRed: () => dyed([1, 0.3, 0.3]), clothBlue: () => dyed([2.28, 0.2, 1.04], [0.53, 0.4, 1.27]), flecks, lamp, mottled, plate, plates4, sheets, streaks, ribs, spikes, holes, straw, strawEnd, lattice, gourd,
    doorUp: () => door(true), doorLow: () => door(false),
    books, chestTop: () => chest("top"), chestSide: () => chest("side"), chestFront: () => chest("front"), tableTop: () => table("top"), tableSide: () => table("side"),
    oven: () => oven(false), ovenLit: () => oven(true), powderKeg,
    coal: () => ore([0.36, 0.36, 0.37], 1), iron: () => ore([1.55, 1.25, 1.02], 2), gold: () => ore([1.95, 1.66, 0.6], 3), diamond: () => ore([0.75, 1.75, 1.8], 4), redstone: () => ore([1.7, 0.25, 0.22], 5),
    lapis: () => ore([0.35, 0.6, 1.6], 6), emerald: () => ore([0.35, 1.7, 0.75], 7), copper: () => ore([1.5, 0.95, 0.65], 8), quartz: () => ore([1.9, 2.2, 2.6], 9),
    mossCobbles, mossAshlar: () => patched(ashlar(), 0.12, [0.72, 0.98, 0.5], 473, 0.3), magma: () => patched(rubble(), 0.22, [3.2, 2, 1], 475, 0.2),
    litter: () => patched(crumbs(), 0.13, [0.75, 0.92, 0.7], 477, 0.4), sculk: () => patched(mottled(), 0.25, [1, 2.6, 2.7], 479, 0.12),
    fringe, window,
    benchSide, benchTop, benchFoot, frameWood, ...Object.fromEntries([0, 1, 2, 3, 4].map((pic) => ["frame" + pic, () => frameFront(pic)])),
};
/** The names of all tiles. */
export const TILE_NAMES = Object.keys(DRAW);
/** Tiles that hold a share 0..1 and not a brightness: kept as drawn. */
const SHARES = new Set(["fringe", "window"]);
/** Tiles that hold colours 0..1 of their own and are laid on no other: kept as drawn. */
const OWN = new Set(["benchSide", "benchTop", "benchFoot", "frameWood", "frame0", "frame1", "frame2", "frame3", "frame4"]);
/** Paint whose channels are all divided by the mean brightness (see above). */
const LUMPS = new Set(["coal", "iron", "gold", "diamond", "redstone", "lapis", "emerald", "copper", "quartz", "mossAshlar", "magma", "litter", "sculk", "ovenLit"]);
/** Tiles that are a picture of their one block, or a few marks in set places (birch), not a material: at a distance they give way to their mean. */
export const FIXED = new Set([..."polished slabEdge crate plates4 tableTop tableSide books ribs gourd spikes powderKeg holes lattice rings lamp plate sheets staves oven ovenLit chestTop chestSide chestFront doorUp doorLow straw strawEnd window birch".split(" "), ...OWN]);
/**
 * Materials averaged over what a pixel covers, like a picture, but as far out as anything is left of them: walls and boards, whose upright joints one cell would miss; bark, whose dashes
 * one cell cut to half their contrast; the lawn, whose cells stood in streaks; broad leaves, whose cells made level bars and salt and pepper.
 */
export const AVERAGED = new Set(["bricks", "setts", "slabs", "ashlar", "mossAshlar", "planks", "planksPale", "lawn", "bark", "foliage", "sprigs"]);
/**
 * Any other tile is a material: earth, stone, wool, needles. It is kept in 25 sizes: the mean over cells of 2^i texels along and 2^j up, i and j 0..4, size i * 5 + j from FROM[i * 5 + j] on, its
 * rows from the lowest up. A pixel takes the one cell under its centre, of the size nearest to its own: so marks are about a pixel wide at any distance, stand in the
 * block's own rows, and weaken as the real thing does when many texels run into one.
 */
export const FROM = new Uint16Array(26);
for (let n = 0; n < 25; n++) FROM[n + 1] = FROM[n] + (16 >> ((n / 5) | 0)) * (16 >> n % 5);
/** The size of one cell a block has three tones all the same: a whole block's, taken by the block's hash. */
FROM[25] += 2;
const WHOLE = [0, -1, 1];
function sizesOf(t) {
    const S = new Float32Array(FROM[25]), put = (q) => { for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) S[(y << 4) | x] = q[((15 - y) << 4) | x]; };
    put(t);
    for (let i = 0; i < 5; i++) for (let j = i === 0 ? 1 : 0; j < 5; j++) {
        const w = 16 >> i, h = 16 >> j, o = FROM[i * 5 + j], a = j > 0 ? FROM[i * 5 + j - 1] : FROM[i * 5 - 5];
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) S[o + y * w + x] = j > 0 ? (S[a + 2 * y * w + x] + S[a + (2 * y + 1) * w + x]) / 2 : (S[a + 2 * y * w + 2 * x] + S[a + 2 * y * w + 2 * x + 1]) / 2;
    }
    const one = S[FROM[24]]; WHOLE.forEach((v, n) => { S[FROM[24] + n] = one + v; });
    return S;
}
/** The light of cell k of a tile's planes, as deviation from the mean. */
const lightAt = (P, k) => (P.length === 1 ? P[0][k] : 0.299 * P[0][k] + 0.587 * P[1][k] + 0.114 * P[2][k]);
/**
 * Every size in a few tones, the cells that are most alike sharing one: the in-between tones cost the snapshot's few bytes and say nothing. The mean stays. TONES: of the drawn
 * size, of the others; a drawn one with colours of its own (ores, bricks) keeps them all. @returns {Float32Array} by size: its deviation against the drawn one's
 */
const TONES = [5, 3];
/** The outermost tones start this many deviations from the mean: from the lightest and the darkest cell, two or three cells got a tone of their own and stood in the crown as black dots. */
const SPREAD = 1.2;
function fewTones(P) {
    const dev = new Float32Array(25), light = new Float32Array(256), tone = new Uint8Array(256);
    for (let n = 0; n < 25; n++) {
        const a = FROM[n], m = (16 >> ((n / 5) | 0)) * (16 >> n % 5), tones = TONES[n === 0 ? 0 : 1]; let lo = Infinity, hi = -Infinity, sq = 0;
        for (let k = 0; k < m; k++) { const v = light[k] = lightAt(P, a + k); if (v < lo) lo = v; if (v > hi) hi = v; }
        if (m > tones && hi > lo && (n > 0 || P.length === 1)) {
            let m0 = 0, v0 = 0; for (let k = 0; k < m; k++) m0 += light[k] / m; for (let k = 0; k < m; k++) v0 += (light[k] - m0) ** 2 / m;
            const reach = SPREAD * Math.sqrt(v0), c = Array.from({ length: tones }, (_, t) => m0 + reach * ((2 * t) / (tones - 1) - 1)), sum = new Float64Array(tones), many = new Uint16Array(tones);
            for (let round = 0; round < 3; round++) {
                sum.fill(0); many.fill(0);
                for (let k = 0; k < m; k++) { const v = Math.max(m0 - 1.3 * reach, Math.min(m0 + 1.3 * reach, light[k])); let t = 0; while (t < tones - 1 && v > (c[t] + c[t + 1]) / 2) t++; tone[k] = t; sum[t] += v; many[t]++; }
                for (let t = 0; t < tones; t++) if (many[t] > 0) c[t] = sum[t] / many[t];
            }
            for (const S of P) { sum.fill(0); for (let k = 0; k < m; k++) sum[tone[k]] += S[a + k]; for (let k = 0; k < m; k++) S[a + k] = sum[tone[k]] / many[tone[k]]; }
        }
        for (let k = 0; k < m; k++) sq += lightAt(P, a + k) ** 2;
        dev[n] = Math.sqrt(sq / m);
    }
    const d = dev[0]; return dev.map((v) => v / d);
}
/** planes: the prefix sums of a tile of FIXED, else []. sizes, fades: a material's 25 sizes and their deviations, else [] and null. unit: stepOf's. @type {Map<string, { planes: Float32Array[], sizes: Float32Array[], fades: Float32Array | null, deviation: number, mean: number, unit: number }>} */
const READY = new Map();

/** Prefix sums on quarter texels, v upwards: S[y * 65 + x] = sum of the quarter texels left of x and below y. */
function prefix(t) {
    const S = new Float32Array(SINGLE + 256);
    let o = STRIDE;
    for (let y = 0; y < SUB; y++) {
        const row = (15 - (y >> 2)) << 4;
        let sum = 0;
        o++;
        for (let x = 0; x < 16; x++) { const v = t[row | x]; for (let q = 0; q < 4; q++, o++) S[o] = S[o - STRIDE] + (sum += v); }
    }
    for (let k = 0; k < 256; k++) S[SINGLE + k] = t[((15 - (k >> 4)) << 4) | (k & 15)];
    return S;
}
/** The texels of a tile: 1 plane (mean 0, deviation 1; of SHARES as drawn) or 3 (mean 1 per channel; of OWN as drawn). @param {string} name */
export function texels(name) {
    const drawn = DRAW[name]();
    if (OWN.has(name)) return drawn;
    if (Array.isArray(drawn)) {
        const m = drawn.map((p) => { let s = 0; for (let k = 0; k < 256; k++) s += p[k]; return s / 256; }), y = 0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2];
        return drawn.map((p, i) => p.map((v) => v / (LUMPS.has(name) ? y : m[i])));
    }
    if (SHARES.has(name)) return [drawn];
    let m = 0, s = 0;
    for (let k = 0; k < 256; k++) m += drawn[k];
    m /= 256;
    for (let k = 0; k < 256; k++) s += (drawn[k] - m) ** 2;
    s = Math.sqrt(s / 256);
    return [drawn.map((v) => (v - m) / s)];
}
/** Draws one tile and makes it ready, plane by plane: a step each, and one more for a material's tones. */
function* build(name) {
    const p = texels(name), sums = FIXED.has(name) || AVERAGED.has(name);
    yield;
    // paint is kept as deviation from 1, so that an average is added like a tone
    let d = 1, fades = null; const planes = [], own = OWN.has(name);
    if (p.length === 3 && !own) { d = 0; for (let k = 0; k < 256; k++) d += (0.299 * p[0][k] + 0.587 * p[1][k] + 0.114 * p[2][k] - 1) ** 2; d = Math.sqrt(d / 256); }
    const less = p.length === 3 && !own ? (q) => q.map((v) => v - 1) : (q) => q;
    for (let i = 0; i < p.length; i++) { planes.push(sums ? prefix(less(p[i])) : sizesOf(less(p[i]))); yield; }
    if (!sums) { fades = fewTones(planes); yield; }
    READY.set(name, { planes: sums ? planes : [], sizes: sums ? [] : planes, fades, deviation: d, mean: SHARES.has(name) ? p[0].reduce((a, b) => a + b, 0) / 256 : 0, unit: stepOf(name) });
}
/** A tile ready for patterns.js and its brightness' standard deviation; built on first use, kept for good. @param {string} name */
export function tile(name) {
    if (!READY.has(name)) for (const _ of build(name));
    return READY.get(name);
}
/**
 * All tiles ahead, in steps. The game runs it once when the world has loaded (0.2.1 warms its colour tables there): a picture whose rows meet several new kinds of block
 * would otherwise draw their tiles within one step. @returns {Generator<undefined, void>}
 */
export function* warmSteps() { for (const name of TILE_NAMES) if (!READY.has(name)) yield* build(name); }
/** Lets go of all tiles, as in a script that has just started: for the tests. */
export const forget = () => READY.clear();
