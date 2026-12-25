// The patterns: 16 x 16 tiles drawn by our own code from plain descriptions ("boards with staggered joints", "running-bond bricks", "blotches"). No picture,
// no texture file and no pixel of the game went into them. Pure and deterministic: the same tile on every device.
//
// A tile is drawn with row 0 at the top. Two sorts:
//   tone   one number per texel, how light it is against the rest. finish() takes the mean off and scales it to unit contrast (standard deviation 1); the
//          family (families.js) says how strong it is and which channels it moves. The mean over the tile is 0, so a calibrated colour keeps its mean.
//   paint  three numbers per texel (own colours, any scale): every channel is divided by its mean, so the mean factor is 1 per channel. For lumps of another
//          colour in a grey rock (LUMPS) all channels are divided by the mean brightness instead: the rock stays as grey as its block's colour, and the
//          face's mean leans to the lumps (0.2.1 gives an ore the colour of its rock, so this adds what the rock's colour lacks).
// For the filter (patterns.js) every plane is kept as prefix sums on a grid of quarter texels, 65 x 65: the average over any box is four reads.

/** Quarter texels per side of a tile. */
export const SUB = 64;
/** Entries per row of a prefix-sum plane. */
export const STRIDE = SUB + 1;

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
/** A frame of one texel round the tile. */
const frame = (t, v, w = 1) => each(t, (x, y, o) => (x < w || y < w || x > 15 - w || y > 15 - w ? v : o));

// ── ground ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// Lawn, earth and sand: nearly every texel is a blade, a crumb, a grain of its own. Measured on the game's screens (tools/blotch.mjs): the brightness of two texels
// side by side is all but independent there (correlation 0.02 to 0.11). Larger blotches look like waves in cloth as soon as the ground is seen at a slant.
/** A lawn: single blades, lighter and darker, some of two texels. */
const lawn = () => strokes(mix(soft(11, 4, 4), 0.12, soft(12, 1, 1), 1), 13, 14, 2, [[0, 1], [1, 1], [-1, 1]], 0.8);
/** Earth: crumbs of one texel, some of two, on a hint of blotches. */
const earth = () => strokes(mix(soft(21, 4, 4), 0.12, soft(22, 2, 2), 0.25, soft(24, 1, 1), 1), 23, 10, 2, [[1, 0], [0, 1]], 1);
const fine = () => mix(soft(31, 1, 1), 1, soft(32, 2, 2), 0.2, soft(33, 8, 4), 0.1);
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

/** Rock: long flat blotches and a few cracks. */
const rock = () => strokes(mix(soft(71, 8, 2), 0.9, soft(72, 4, 4), 0.5, soft(73, 2, 2), 0.25), 74, 13, 5, [[1, 0]], 0.75);
const cobbles = () => mix(stones(81, 10, 1.5, 0.75, 0.55), 1, soft(82, 1, 1), 0.14);
const rubble = () => mix(stones(83, 13, 1.25, 0.6, 0.7), 1, soft(84, 2, 1), 0.2);
/** Grains of two minerals. */
const speckle = () => mix(soft(91, 1, 1), 0.6, soft(92, 2, 2), 0.85, soft(93, 4, 4), 0.3);
const polished = () => { const t = mix(speckle(), 0.8); add(t, 0, 0, 15, 0, 0.7); add(t, 0, 0, 0, 15, 0.45); add(t, 0, 15, 15, 15, -1.2); return add(t, 15, 0, 15, 15, -0.9); };
const slate = () => mix(soft(101, 4, 1), 1, soft(102, 8, 2), 0.5, soft(103, 2, 2), 0.25);
const veins = () => strokes(mix(soft(111, 4, 4), 0.8, soft(112, 2, 2), 0.35), 113, 11, 6, [[1, 1], [1, -1], [1, 0]], 0.9);
const columns = () => mix(soft(121, 2, 16), 1, soft(122, 1, 8), 0.7, soft(123, 2, 2), 0.2);
/** Sandstone's side: a smooth cap, courses below, a line at the foot. */
const courses = () => each(mix(soft(131, 8, 1), 0.5, soft(132, 2, 2), 0.25), (x, y, o) => o + (y < 3 ? 0.55 : y === 3 ? -1.2 : y === 8 ? -0.8 : y === 12 ? -0.9 : y === 15 ? -1.2 : 0.2));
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
 * with 0.09. The first drawing let two bricks of eight stray to orange instead: from ten blocks on they were single red dashes on a plain wall.
 */
function bricks() {
    const r = random(151), p = [blank(), blank(), blank()], brick = [1, 0.88, 0.83], mortar = [1.01, 1.32, 1.47], own = Array.from({ length: 8 }, (_, i) => 1 + ((i * 5) % 8 - 3.5) * 0.022);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
        const row = y >> 2, sx = (x + (row & 1) * 4) & 15, iy = y & 3, ix = sx & 7, joint = iy === 3 || ix === 7, c = joint ? mortar : brick;
        const f = (1 + (r() * 2 - 1) * 0.08) * (joint ? (iy === 3 ? 0.96 : 1.1) : own[row * 2 + (sx >> 3)] * (1.17 - iy * 0.14 - ix * 0.02));
        for (let i = 0; i < 3; i++) p[i][at(x, y)] = c[i] * f;
    }
    return p;
}
const ashlar = () => bond(161, 16, 8, -2.1, 0.12, 0.55);
const setts = () => bond(171, 8, 4, -1.8, 0.3, 0.45);
const slabs = () => bond(181, 8, 8, -1.7, 0.2, 0.5);

// ── wood ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Four boards per block, a dark joint under each, their ends staggered, a grain along them. */
function boards(seed, soften) {
    const r = random(seed), end = [5, 13, 9, 1], tone = [0, 1, 2, 3].map(() => (r() * 2 - 1) * 0.35);
    return each(mix(soft(seed + 1, 8, 1), 0.55 * soften, soft(seed + 2, 4, 1), 0.35 * soften), (x, y, o) => {
        const b = y >> 2, e = end[b];
        if ((y & 3) === 3) return -2 + o * 0.5;
        if (x === e) return -0.9 + tone[b];   // the ends of a board show less than the long joints, else planks read as bricks
        return o + tone[b] + (x === ((e + 1) & 15) ? 0.35 : 0) + ((x === ((e + 2) & 15) || x === ((e - 2) & 15)) && (y & 3) === 1 ? -0.8 : 0);
    });
}
const planks = () => boards(191, 1);
/** Bark: ridges and dark furrows that run up the trunk. */
const bark = () => {
    const t = mix(soft(201, 1, 8), 0.75, soft(202, 2, 8), 0.8, soft(203, 1, 4), 0.35), r = random(204);
    for (const x0 of [1, 5, 8, 12]) { let x = x0; for (let y = 0; y < 16; y++) { if (r() < 0.18) x += r() < 0.5 ? 1 : -1; t[at(x, y)] = -1.7 + 0.5 * r(); } }
    return t;
};
/** Birch bark: pale and a little uneven, with dark dashes across, four to a block. Measured on the game's screens (four faces of three trunks): a tenth to a sixth of it dark, that at a quarter to a half of the mean. */
const birch = () => { const t = mix(soft(211, 4, 2), 0.7), r = random(212); for (let i = 0; i < 4; i++) { const x = (i * 7 + 1 + ((r() * 3) | 0)) % 16, y = 4 * i + ((r() * 2) | 0); add(t, x, y, x + 4 + (i & 1), y, -2.7); add(t, x + 1, y + 1, x + 3 + (i & 1), y + 1, -2.3); } return t; };
const stripped = () => mix(soft(221, 1, 16), 0.9, soft(222, 2, 8), 0.6, soft(223, 1, 4), 0.25);
/** The end of a log: rings round the middle, the bark as a rim. */
const rings = () => each(mix(soft(231, 2, 2), 0.18), (x, y, o) => { const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5)); return d > 7 ? -2.1 : o + (((d + 0.5) | 0) % 2 ? 0.55 : -0.35); });
const LEAVES = [[[1, 0], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [1, 2]], [[0, 0], [1, 0], [0, 1], [1, 1], [2, 1], [1, 2], [2, 2]], [[0, 0], [1, 0], [0, 1], [1, 1], [0, 2]], [[1, 0], [0, 1], [1, 1], [2, 1], [1, 2]], [[0, 0], [1, 0], [2, 0], [1, 1], [2, 1]]];
/**
 * Foliage: small leaning leaves of five to seven texels over each other, in several tones, their tips light, a dark texel under each and dark gaps between. The seed
 * is the most even one of 400 (rows, columns and fields of 4 x 4) whose neighbours are as alike as on the game's screens (0.2 to 0.3, tools/blotch.mjs).
 */
function foliage() {
    const r = random(252), t = blank(-1.2), order = Array.from({ length: 36 }, (_, i) => i);
    for (let i = 35; i > 0; i--) { const q = (r() * (i + 1)) | 0, o = order[i]; order[i] = order[q]; order[q] = o; }
    for (const i of order) {
        const row = (i / 6) | 0, x0 = Math.round(((i % 6) * 16 + (row & 1) * 8) / 6 + (r() - 0.5) * 2.4), y0 = Math.round((row * 16) / 6 + (r() - 0.5) * 2.4), leaf = LEAVES[(r() * 5) | 0], v = 1.7 * r() - 0.2;
        for (const [x, y] of leaf) t[at(x0 + x, y0 + y + 1)] = -1.2 - 0.3 * r();
        for (const [x, y] of leaf) t[at(x0 + x, y0 + y)] = v * (y === 0 ? 1.1 : y === 1 ? 0.95 : 0.7);
    }
    return each(t, (x, y, o) => o + (r() - 0.5) * 0.5);
}
/** Upright blades. */
const blades = () => mix(soft(251, 1, 4), 0.9, soft(252, 1, 8), 0.6, soft(253, 4, 4), 0.3);
const crate = () => { const t = boards(261, 0.8); frame(t, -1.1); return each(t, (x, y, o) => (x === 1 || y === 1 ? o + 0.5 : o)); };
const staves = () => each(mix(soft(271, 1, 8), 0.4), (x, y, o) => (y === 3 || y === 12 ? -1.9 : (x & 3) === 3 ? -1.3 : o + 0.3));

// ── made things ─────────────────────────────────────────────────────────────────────────────────────────────────────

// The picture has few codes for a strong colour (a step of red is about 15 %): a weak pattern of soft clouds comes out as stains with hard outlines there. So cloth, clay
// and the mild pattern of the rest are a flat ground with a few small marks, each about one step of the codes.
/** Wool: rows of short stitches, set off from row to row like bricks, a dark row and a light one by turns, some stitches longer. Every row is whole: with stitches left out the few that stayed read as stray dashes. */
function cloth() {
    const r = random(284), t = blank();
    for (let y = 1; y < 16; y += 2) for (let k = 0; k < 4; k++) {
        const light = (y >> 1) & 1, x = 4 * k + ((y >> 2) & 1) * 2 + (light ? 1 : 0), v = (light ? 0.8 : -1) * (0.9 + 0.2 * r());
        for (let q = 0, l = r() < 0.7 ? 3 : 2; q < l; q++) t[at(x + q, y)] = v;
    }
    return t;
}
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
const gourd = () => { const t = ribs(); for (const [x0, y0, x1, y1] of [[2, 4, 5, 6], [10, 4, 13, 6], [3, 10, 12, 12], [5, 9, 6, 9], [9, 9, 10, 9]]) rect(t, x0, y0, x1, y1, -4.2); return t; };
const powderKeg = () => letters({ r: [186, 58, 40], d: [132, 36, 26], w: [214, 208, 200], k: [60, 56, 54] }, ["rrdrrrdrrrdrrrdr", "rrdrrrdrrrdrrrdr", "rrdrrrdrrrdrrrdr", "rrdrrrdrrrdrrrdr", "dddddddddddddddd", "wwwwwwwwwwwwwwww", "wkkkwkwwkwkkkwww", "wwkwwkkwkwwkwwww", "wwkwwkwkkwwkwwww", "wwkwwkwwkwwkwwww", "wwwwwwwwwwwwwwww", "dddddddddddddddd", "rrdrrrdrrrdrrrdr", "rrdrrrdrrrdrrrdr", "rrdrrrdrrrdrrrdr", "rrdrrrdrrrdrrrdr"], 0.06, 461);

/** Every tile by name. */
const DRAW = {
    lawn, earth, fine, pebbles, furrows, trodden, rock, cobbles, rubble, speckle, polished, slate, veins, columns, courses, slabEdge, bricks, ashlar, setts, slabs,
    planks, bark, birch, stripped, rings, foliage, blades, crate, staves, cloth, flecks, lamp, mottled, plate, plates4, sheets, streaks, ribs, spikes, holes, straw, strawEnd, lattice, gourd,
    doorUp: () => door(true), doorLow: () => door(false),
    books, chestTop: () => chest("top"), chestSide: () => chest("side"), chestFront: () => chest("front"), tableTop: () => table("top"), tableSide: () => table("side"),
    oven: () => oven(false), ovenLit: () => oven(true), powderKeg,
    coal: () => ore([0.36, 0.36, 0.37], 1), iron: () => ore([1.55, 1.25, 1.02], 2), gold: () => ore([1.95, 1.66, 0.6], 3), diamond: () => ore([0.75, 1.75, 1.8], 4), redstone: () => ore([1.7, 0.25, 0.22], 5),
    lapis: () => ore([0.35, 0.6, 1.6], 6), emerald: () => ore([0.35, 1.7, 0.75], 7), copper: () => ore([1.5, 0.95, 0.65], 8), quartz: () => ore([1.9, 2.2, 2.6], 9),
    mossCobbles: () => patched(cobbles(), 0.17, [0.72, 0.98, 0.5], 471, 0.42), mossAshlar: () => patched(ashlar(), 0.12, [0.72, 0.98, 0.5], 473, 0.3), magma: () => patched(rubble(), 0.22, [3.2, 2, 1], 475, 0.2),
    litter: () => patched(earth(), 0.13, [0.75, 0.92, 0.7], 477, 0.4), sculk: () => patched(mottled(), 0.25, [1, 2.6, 2.7], 479, 0.12),
    fringe, window,
};
/** The names of all tiles. */
export const TILE_NAMES = Object.keys(DRAW);
/** Tiles that hold a share 0..1 and not a brightness: kept as drawn. */
const SHARES = new Set(["fringe", "window"]);
/** Paint whose channels are all divided by the mean brightness (see above). */
const LUMPS = new Set(["coal", "iron", "gold", "diamond", "redstone", "lapis", "emerald", "copper", "quartz", "mossCobbles", "mossAshlar", "magma", "litter", "sculk", "ovenLit"]);
/** @type {Map<string, { planes: Float32Array[], deviation: number, mean: number }>} */
const READY = new Map();

/** Prefix sums on quarter texels, v upwards: S[y * 65 + x] = sum of the quarter texels left of x and below y. */
function prefix(t) {
    const S = new Float32Array(STRIDE * STRIDE);
    let o = STRIDE;
    for (let y = 0; y < SUB; y++) {
        const row = (15 - (y >> 2)) << 4;
        let sum = 0;
        o++;
        for (let x = 0; x < 16; x++) { const v = t[row | x]; for (let q = 0; q < 4; q++, o++) S[o] = S[o - STRIDE] + (sum += v); }
    }
    return S;
}
/** The texels of a tile before the prefix sums: 1 plane (mean 0, deviation 1; of SHARES as drawn) or 3 (mean 1 per channel). @param {string} name */
export function texels(name) {
    const drawn = DRAW[name]();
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
/** Draws one tile and sums it up, plane by plane: a step each. */
function* build(name) {
    const p = texels(name);
    yield;
    // paint is kept as deviation from 1, so that a box average is added like a tone
    let d = 1; const planes = [];
    if (p.length === 3) { d = 0; for (let k = 0; k < 256; k++) d += (0.299 * p[0][k] + 0.587 * p[1][k] + 0.114 * p[2][k] - 1) ** 2; d = Math.sqrt(d / 256); }
    for (const q of p) { planes.push(prefix(p.length === 3 ? q.map((v) => v - 1) : q)); yield; }
    READY.set(name, { planes, deviation: d, mean: SHARES.has(name) ? p[0].reduce((a, b) => a + b, 0) / 256 : 0 });
}
/** A tile ready for the filter: planes of prefix sums and its brightness' standard deviation; built on first use, kept for good. @param {string} name */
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
