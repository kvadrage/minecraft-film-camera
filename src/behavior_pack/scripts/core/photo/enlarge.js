// A picture finer than its capture, without a ray more. The record says of every pixel which plane it sees, so a finer pixel in the middle of a face needs
// nothing new: pose, its own ray and the plane give its point. Only at an edge it has to be decided which of the neighbours' faces it belongs to. That is
// geometry too: a full block's face is a unit square whose place is known, so the finer ray is tried against the squares its four neighbours saw, and the
// nearest one it meets wins. Edges of blocks come out where the game has them, to the finer pixel; a thing no ray of the capture met stays missing.
// Faces that are not whole squares (slabs, stairs, fences, plants, mobs) go to the nearest pixel of the capture.
import { basisFromRotation, rayCamera, rayDir } from "../raymath.js";
import { frameGround, raysOf, rayInto } from "./picture.js";
import { leaves, rng } from "./looks.js";

const KIND_SKY = 0, KIND_BLOCK = 2, PART = /slab|stairs|fence|wall|pane|bars|door|carpet|snow_layer|torch|lantern|sign|bed$|chest|path|farmland|cactus|cake|lectern|bell|chain|anvil|hopper|campfire|candle|rail|button|lever|plate|pot$|head$|skull|amethyst|coral|egg|azalea$/;
/** By surface: whether it is a full block's face. A name is tried once per type: a frame has hundreds of surfaces and dozens of types. */
export function wholes(surfaces) {
    const parts = new Map(), part = (type) => { let p = parts.get(type); if (p === undefined) parts.set(type, p = PART.test(type)); return p; };
    return surfaces.map((s) => s.kind === KIND_BLOCK && s.dir < 6 && s.part === 0 && Math.abs(s.plane - Math.round(s.plane)) < 1e-3 && !part(s.type));
}
/** In-plane axes and the plane's axis by direction: up/down x z y, north/south x y z, east/west z y x. */
const A0 = ["x", "x", "x", "x", "z", "z"], A1 = ["z", "z", "y", "y", "y", "y"], AN = ["y", "y", "z", "z", "x", "x"];

/** For every column (row) of the finer picture its two pixels of the capture and which of them is the nearer. */
function lanes(N, n) {
    const lo = new Uint16Array(N), hi = new Uint16Array(N), far = new Uint8Array(N);
    for (let K = 0; K < N; K++) { const x = ((K + 0.5) * n) / N - 0.5, k = x < 0 ? 0 : x | 0; lo[K] = k; hi[K] = k + 1 < n ? k + 1 : k; far[K] = x - k > 0.5 ? 1 : 0; }
    return { lo, hi, far };
}
/** The state of an enlargement; enlargeRows does it row by row. */
export function startEnlarge(frame, header, W, H) {
    const { w, h } = header, rec = frame.rec, N = W * H, basis = basisFromRotation(header.yaw, header.pitch), o = { x: header.eye[0], y: header.eye[1], z: header.eye[2] };
    return {
        frame, W, H, w, h, o, small: rayCamera(basis, w, h, header.vfov), rays: raysOf(rayCamera(basis, W, H, header.vfov)), d: { x: 0, y: 0, z: 1 }, cols: lanes(W, w), lines: lanes(H, h), whole: wholes(rec.surfaces),
        // by its kind, not its number: 0 is the sky's in a shot's own record only, in a film read from its text it is any
        sky: rec.surfaces.map((s) => s.kind === KIND_SKY),
        // the square a pixel of the capture saw: its two in-plane cell numbers, worked out when first asked for
        known: new Uint8Array(w * h), /* a pixel and those to its right and below: 1 all alike, 2 not */ alike: new Uint8Array(w * h), ca: null, cb: null, /* the same of the beds under water */ da: null, db: null, dug: null, /* holes in leaves (holeSteps); null: none in this frame */ holes: null, edge: new Uint8Array(N), beside: rec.surfaces.map(cornered),
        /** the larger picture, and how many of its tables are made (moreTables) */ out: null, made: 0, header: { ...header, shot: header.shot ?? h, w: W, h: H },
    };
}
/** Makes the next of the enlargement's tables: half a megabyte of them in one step took the server 4 to 16 ms now and then. @returns {boolean} whether there are more */
export function moreTables(E) {
    const { frame, W, H, w, h, out } = E, rec = frame.rec, N = W * H;
    switch (E.made++) {
        case 0: E.out = { ...frame, words: new Uint32Array(N), rec: { ...rec, w: W, h: H } }; break;
        case 1: out.rec.sid = new Uint16Array(N); out.rec.over = new Uint16Array(N); break;
        case 2: out.rec.light = new Uint16Array(N); if (rec.extra) out.rec.extra = new Uint16Array(N); break;
        case 3: if (rec.overs.some((v) => v !== null && v.water !== 0)) { E.da = new Int32Array(w * h); E.db = new Int32Array(w * h); E.dug = new Uint8Array(w * h); } break;
        case 4: E.ca = new Int32Array(w * h); E.cb = new Int32Array(w * h); out.rec.ends = new Uint8Array(N); out.rec.edge = E.edge; break;
    }
    return E.made < 5;
}
/** The surface in front at a pixel of the capture: water or glass before what is behind it. */
function front(rec, k) { const v = rec.over[k]; if (v !== 0) { const ov = rec.overs[v]; return ov.water || ov.glass || rec.sid[k]; } return rec.sid[k]; }
/** The distance at which ray d meets the very square pixel k of the capture saw, or 0. (known, ca, cb: whose squares, those in front or the beds' under water.) */
function meets(E, id, k, d, known = E.known, ca = E.ca, cb = E.cb) {
    const s = E.frame.rec.surfaces[id], a = A0[s.dir], b = A1[s.dir], n = AN[s.dir], o = E.o;
    if (known[k] === 0) { const e = rayDir(E.small, k % E.w, (k / E.w) | 0), t = (s.plane - o[n]) / e[n]; ca[k] = Math.floor(o[a] + e[a] * t); cb[k] = Math.floor(o[b] + e[b] * t); known[k] = 1; }
    const t = (s.plane - o[n]) / d[n]; if (!(t > 0)) return 0;
    return Math.floor(o[a] + d[a] * t) === ca[k] && Math.floor(o[b] + d[b] * t) === cb[k] ? t : 0;
}
/** The finer pixel shows water as pixel `at` does: of the four, the one whose bed under that water its ray meets first; none met: `at`. So the steps of a bed have the finer pixel's edges too. */
function bedOf(E, at, other, d) {
    const rec = E.frame.rec, V = rec.over, S = rec.sid, water = rec.overs[V[at]].water; let best = 0, by = -1; if (S[other[0]] === S[other[1]] && S[other[0]] === S[other[2]] && S[other[0]] === S[other[3]]) return at;
    for (let n = 0; n < 4; n++) {
        const k = other[n], v = V[k], id = S[k]; if (v === 0 || rec.overs[v].water !== water || rec.overs[v].glass !== 0 || !E.whole[id]) continue;
        const t = meets(E, id, k, d, E.dug, E.da, E.db); if (t > 0 && (by < 0 || t < best - 1e-6)) { best = t; by = k; }
    }
    return by < 0 ? at : by;
}
/** Whether pixel k is water without glass before it. */
const wet = (rec, k) => rec.over[k] !== 0 && rec.overs[rec.over[k]].water !== 0 && rec.overs[rec.over[k]].glass === 0;
/** Blocks a ray may pass beside the nearest pixel's square and still take it (1: dE +.010, 2: +.003, 4 and 8: none). */
const EDGE_ON = 4;
/** By how many blocks, on its plane, ray d misses the square pixel k of the capture saw (after meets). */
function missOf(E, id, k, d) {
    const s = E.frame.rec.surfaces[id], a = A0[s.dir], b = A1[s.dir], n = AN[s.dir], o = E.o, t = (s.plane - o[n]) / d[n]; if (!(t > 0)) return Infinity;
    const x = o[a] + d[a] * t - E.ca[k], y = o[b] + d[b] * t - E.cb[k];
    return Math.max(-x, x - 1, -y, y - 1);
}
/** Which pixel of the capture the finer pixel (I, J) is of. */
function sourceOf(E, I, J, K) {
    const { w, cols, lines, alike } = E, i0 = cols.lo[I], j0 = lines.lo[J] * w, a = j0 + i0, right = cols.far[I] === 1, low = lines.far[J] === 1, i1 = cols.hi[I], j1 = lines.hi[J] * w, near = (low ? j1 : j0) + (right ? i1 : i0); let q = alike[a];
    if (q === 1) return near;
    const b = j0 + i1, c = j1 + i0, e = j1 + i1, rec = E.frame.rec;
    if (q === 0) {
        const S = rec.sid, V = rec.over, G = rec.light, X = rec.extra, s = S[a], v = V[a], g = G[a], x = X ? X[a] : 0;
        q = s === S[b] && s === S[c] && s === S[e] && v === V[b] && v === V[c] && v === V[e] && g === G[b] && g === G[c] && g === G[e] && (!X || (x === X[b] && x === X[c] && x === X[e])) ? 1 : 2; alike[a] = q;
        if (q === 1) return near;
    }
    // all four see through one water: its surface decides nothing, only the beds do
    const v = rec.over[a], sea = v !== 0 && v === rec.over[b] && v === rec.over[c] && v === rec.over[e] && wet(rec, a);
    if (sea && rec.sid[a] === rec.sid[b] && rec.sid[a] === rec.sid[c] && rec.sid[a] === rec.sid[e]) { E.edge[K] = 1; return near; }
    // edge: 1 the squares tell, 2 they do not (a shape that is no whole square beside it, or no square met): there a ray of its own would tell (fine.js)
    const d = rayInto(E.rays, I, J, E.d), other = near === a ? [a, b, c, e] : near === b ? [b, a, e, c] : near === c ? [c, e, a, b] : [e, c, b, a]; let best = 0, at = -1, sky = -1, unsure = false;
    if (sea) { E.edge[K] = 1; return bedOf(E, near, other, d); }
    for (let n = 0; n < 4; n++) {
        const k = other[n], id = front(rec, k);
        if (E.sky[id]) { if (sky < 0) sky = k; continue; }
        if (!E.whole[id]) { unsure = true; continue; }
        const t = meets(E, id, k, d); if (t > 0 && (at < 0 || t < best - 1e-6)) { best = t; at = k; }
    }
    E.edge[K] = unsure || at < 0 ? 2 : 1;
    const id = front(rec, near); if (!E.sky[id] && !E.whole[id]) return near;
    if (at >= 0) return wet(rec, at) ? bedOf(E, at, other, d) : at; if (sky >= 0) return sky;
    // no square met: the nearest pixel is the best guess (the square missed by the least: dE +.03 .. +.06 over the views), but for a side seen edge-on, whose plane this
    // ray meets many blocks before or behind it: one such pixel of falling water stood dark in the haze
    if (missOf(E, id, near, d) <= EDGE_ON) return near;
    let least = Infinity, by = near; for (let n = 0; n < 4; n++) { const k = other[n], q = front(rec, k), m = E.whole[q] ? missOf(E, q, k, d) : Infinity; if (m < least - 1e-6) { least = m; by = k; } }
    return by;
}
/** Whether a surface can hold light that differs from corner to corner: a face of a block on the grid of cells. */
const cornered = (s) => s.kind === KIND_BLOCK && s.dir < 6 && s.part === 0 && s.cell === null;
/**
 * The light of the four corners is that of the one face the capture saw. A finer ray that takes a pixel's record but meets the plane beside that face - at an edge none
 * of the four squares covers, at the picture's border - must not read it by its own place in the next cell (the far corner's shade at the near end: bright dashes along the
 * foot of a wall, dark cells on a lawn): it takes the face's nearer end. 1, 2: the end 0, 1 of u, 4, 8: of v (surface.js pointOn), 0: on the face.
 */
function endsOf(E, k, I, J) {
    const rec = E.frame.rec, id = rec.sid[k]; if (E.beside[id] === false) return 0;
    const m = rec.extra ? rec.extra[k] : 0, v = rec.over[k]; if (rec.light[k] < 256 && m === (m & 15) * 0x1111) return 0;
    if (v !== 0 && rec.overs[v].water !== 0) return 0;   // under water the two hold the water's own light and colour
    const s = rec.surfaces[id], a = A0[s.dir], b = A1[s.dir], n = AN[s.dir], o = E.o, e = rayDir(E.small, k % E.w, (k / E.w) | 0), d = rayInto(E.rays, I, J, E.d), t0 = (s.plane - o[n]) / e[n], t = (s.plane - o[n]) / d[n];
    if (!(t > 0 && t0 > 0)) return 0;
    const x = Math.floor(o[a] + d[a] * t) - Math.floor(o[a] + e[a] * t0), y = Math.floor(o[b] + d[b] * t) - Math.floor(o[b] + e[b] * t0);
    return (x === 0 ? 0 : x < 0 === (s.dir !== 2 && s.dir !== 4) ? 1 : 2) | (y === 0 ? 0 : y < 0 === (s.dir !== 0) ? 4 : 8);
}

// ── holes in leaves ─────────────────────────────────────────────────────────────────

/**
 * The game's leaves are full of holes: near the crown's rim the sky, a trunk or a wall shows through them. A shot's ray stops at the first leaf, but what stands beside the
 * crown in the picture mostly goes on behind it. So a hole shows that: the record of the nearest pixel of the capture that sees something farther away.
 * Deeper in, leaves stand behind leaves: over seven views of the game the sky shows on 15 % of a leaf up to a third of a block from the rim, on 5 % at half a block, on 2 % at
 * one, nowhere at RIM. HOLED is the share of a leaf's side that is hole.
 */
const RIM = 1.7, HOLED = 0.2;
/** Farther in than so many blocks a hole shows nothing: it would be the only one far and wide, a single bright speck in a dark crown. */
const LONELY = 0.8;
/** Texels a finer pixel is wide: from the first on holes get fewer, at the last (about 27 blocks at 240x180, twice as far at 2x) there are none. */
const FADE = [1.6, 2.8];
/** What stands at least so many blocks behind a leaf shows through it; other leaves have to be another crown's. */
const BEHIND = 0.5, CROWN = 2.5;
/** A trunk so close behind goes on up and down behind the crown: there the way to the rim counts this much. Of anything else but the sky nobody knows how far it goes on. */
const CLOSE = 3, TRUNK = 0.3, UNSURE = 4;
/** The same as FADE for that trunk (9 and 15 blocks at 240x180): farther away the game shows none of its bark, and single brown pixels in a crown were specks. */
const BARK = [0.9, 1.5];
/** What a pixel of the capture is here (HOLES: the bit of those two that may show something else): a leaf whose holes may show something, a leaf deep in its crown, or itself seen through a leaf's hole (capture.js lace). */
const LEAF = 1, DEEP = 2, GAP = 3, HOLES = 1, ROWS = 10;
/** What the picture's record says of a pixel that looks through a hole (rec.edge; 1 and 2: sourceOf): its surface is a neighbour's, so it tells nothing of the cells along its own ray. */
export const HOLE = 3;
/** A side of a leaf block's holes, 16 x 16: by texel the share of holes from which on it is one. marks: what a hole looks like, one [x, y] a texel. */
function sieve(seed, marks) {
    const r = rng(seed), T = new Float32Array(256).fill(1); let n = 0;
    while (n < 96) { const m = marks[(r() * marks.length) | 0], x = (r() * 16) | 0, y = (r() * 16) | 0; for (const [u, v] of m) { const k = ((y + v) & 15) * 16 + ((x + u) & 15); if (T[k] === 1) T[k] = n++ / 256; } }
    return T;
}
/** Our own: oak's holes are small blots, birch's single texels and short slants, spruce's upright slits between its twigs. */
const DOT = [[0, 0]], BESIDE = [[0, 0], [1, 0]], BELOW = [[0, 0], [0, 1]], SLANT = [[0, 0], [1, 1]];
const BLOTS = sieve(23, [[[0, 0], [1, 0], [0, 1]], BESIDE, BELOW, DOT, DOT]), SPOTS = sieve(11, [DOT, DOT, SLANT, BESIDE, [[1, 0], [0, 1]]]), SLITS = sieve(5, [[[0, 0], [0, 1], [0, 2]], BELOW, BELOW, DOT, DOT]);
const sieveOf = (/** @type {string} */ type) => (/spruce|mangrove/.test(type) ? SLITS : /birch|acacia|cherry|azalea/.test(type) ? SPOTS : BLOTS);

/** Finds for every pixel of near leaves what shows through its holes. In steps of ROWS rows; nothing to do without near leaves. @param {any} E startEnlarge's */
export function* holeSteps(E) {
    const { w, h, frame, o, whole } = E, rec = frame.rec, S = rec.surfaces, wide = ((32 * Math.tan((E.header.vfov * Math.PI) / 360)) / E.H);   // texels a finer pixel is wide, a block away
    const sieves = S.map((s, n) => (whole[n] && leaves(s.type) ? sieveOf(s.type) : null)); if (!sieves.some((q) => q !== null)) return; yield;   // (the enlargement's last tables were made in this step)
    const n = w * h, t = new Float32Array(n), near = new Uint8Array(n), by = new Uint16Array(n), far = new Float32Array(n), way = new Uint8Array(n).fill(255), rays = raysOf(E.small), d = { x: 0, y: 0, z: 1 }; yield;
    /** How far away a pixel's thing is: asked of leaves and what stands beside them only. */
    const far0 = (k) => {
        if (t[k] !== 0) return t[k]; const s = S[front(rec, k)]; if (s.kind !== KIND_BLOCK) return t[k] = 1e6; if (s.dir > 5) return 0;
        const a = AN[s.dir]; return t[k] = (s.plane - o[a]) / rayInto(rays, k % w, (k / w) | 0, d)[a];
    };
    let first = h, last = -1;   // the rows with near leaves
    for (let j = 0; j < h; j++) {
        for (let i = 0, k = j * w; i < w; i++, k++) {
            if (rec.over[k] === 0 && sieves[rec.sid[k]] !== null && far0(k) * wide < FADE[1]) { near[k] = LEAF; first = Math.min(first, j); last = j; }
        }
        if (j % ROWS === 0) yield;
    }
    if (last < 0) return;
    // the leaf round a pixel that the capture's own ray saw through a hole: two leaves of one side with it between them, at most two pixels away; -1: none
    const lone = new Int32Array(n), leaf = (/** @type {number} */ a, /** @type {number} */ b) => near[a] === LEAF && lone[a] === 0 && rec.sid[a] === rec.sid[b];
    const round = (/** @type {number} */ k, /** @type {number} */ i, /** @type {number} */ j) => {
        for (let a = 1; a < 3; a++) for (let b = 1; b < 3; b++) {
            if (i >= a && i + b < w && leaf(k - a, k + b)) return k - a;
            if (j >= a && j + b < h && leaf(k - a * w, k + b * w)) return k - a * w;
        }
        return -1;
    };
    // such a pixel that stands alone, none beside it seeing the same thing, is one odd speck in a dark crown (a single orange pixel of evening sky, a white one of a trunk): it
    // becomes the leaf round it, and shows what that leaf's holes would. lone: that leaf by pixel, plus 1
    const what = (/** @type {number} */ k) => S[front(rec, k)].type ?? "", odd = [];
    for (let j = first; j <= last; j++) {
        for (let i = 0, k = j * w; i < w; i++, k++) if (near[k] === 0) {
            const q = round(k, i, j); if (q < 0 || far0(k) <= t[q] + BEHIND) continue; const own = what(k); let alone = true;
            for (let y = Math.max(0, j - 1); y <= Math.min(h - 1, j + 1) && alone; y++) for (let x = Math.max(0, i - 1); x <= Math.min(w - 1, i + 1); x++) { const o = y * w + x; if (o !== k && near[o] === 0 && what(o) === own) { alone = false; break; } }
            if (alone) odd.push(k, q);
        }
        if (j % ROWS === 0) yield;
    }
    for (let m = 0; m < odd.length; m += 2) { const k = odd[m], q = odd[m + 1]; lone[k] = q + 1; near[k] = LEAF; t[k] = t[q]; }
    // two walks over the picture, down and up: each pixel hands its neighbour the nearest thing behind (a step aside counts 2, a slanting one 3)
    const look = (k, q, step) => {
        const u = far0(q), open = near[q] !== LEAF || u > t[k] + CROWN, c = open ? step : way[q] + step, z = open ? u : far[q];
        if (c < way[k] && z > t[k] + BEHIND) { way[k] = c; by[k] = open ? q : by[q]; far[k] = z; }
    };
    for (let j = first; j <= last; j++) {
        for (let i = 0, k = j * w; i < w; i++, k++) if (near[k] === LEAF) { if (i > 0) look(k, k - 1, 2); if (j > 0) { look(k, k - w, 2); if (i > 0) look(k, k - w - 1, 3); if (i < w - 1) look(k, k - w + 1, 3); } }
        if (j % ROWS === 0) yield;
    }
    const deep = (E.H / h) / 32;   // blocks a step of 1 is, times texels
    for (let j = last; j >= first; j--) {
        for (let i = w - 1, k = j * w + i; i >= 0; i--, k--) if (near[k] === LEAF) {
            if (i < w - 1) look(k, k + 1, 2); if (j < h - 1) { look(k, k + w, 2); if (i < w - 1) look(k, k + w + 1, 3); if (i > 0) look(k, k + w - 1, 3); }
            if (lone[k] === 0 && (way[k] === 255 || (way[k] - 1) * t[k] * wide * deep * TRUNK > RIM)) near[k] = DEEP;
        }
        if (j % ROWS === 0) yield;
    }
    // a hole the capture's own ray went through is two finer pixels wide at least: it gets the leaf round it back, with the finer holes
    for (let j = first; j <= Math.min(h - 1, last + 2); j++) {
        for (let i = 0, k = j * w; i < w; i++, k++) if (near[k] === 0) {
            const q = round(k, i, j);
            if (q >= 0 && far0(k) > t[q] + BEHIND) { near[k] = GAP; by[k] = q; }
        }
        if (j % ROWS === 0) yield;
    }
    E.holes = { sieves, near, by, way, far, t, wide, deep, lone, open: false };
}
/** The pixel of the capture whose record the finer pixel (I, J) shows: k, or what stands behind where its ray goes through a hole in the leaf k saw (E.holes.open: it does). */
function through(E, k, I, J) {
    const q = E.holes, gap = q.near[k] === GAP; q.open = gap;
    const leaf = gap ? q.by[k] : q.lone[k] !== 0 ? q.lone[k] - 1 : k, back = gap ? k : q.by[k], S = E.frame.rec.surfaces, sid = E.frame.rec.sid, s = S[sid[leaf]], d = rayInto(E.rays, I, J, E.d), a = A0[s.dir], b = A1[s.dir], n = AN[s.dir], o = E.o;
    const z = (s.plane - o[n]) / d[n]; if (!(z > 0) || (gap && meets(E, sid[leaf], leaf, d) === 0)) return gap ? k : leaf;
    // (by the block a hole lies elsewhere: the same notch in every block's edge looked like battlements)
    const f = z * q.wide, X = Math.floor((o[a] + d[a] * z) * 16), Y = Math.floor((o[b] + d[b] * z) * 16);
    if (q.sieves[sid[leaf]][((Y + (X >> 4) * 11) & 15) * 16 + ((X + (Y >> 4) * 7) & 15)] >= (f < FADE[0] ? HOLED : (HOLED * (FADE[1] - f)) / (FADE[1] - FADE[0]))) { q.open = false; return leaf; }
    if (gap) return k; if (q.way[k] === 255) return leaf;
    let r = (q.way[k] - 1) * q.t[k] * q.wide * q.deep;
    if (q.far[k] < 1e6) {
        const id = front(E.frame.rec, back), v = S[id]; if (v.dir === 0) return leaf; r *= UNSURE;   // (the ground: hardly lighter than leaves, but a far flower on it was a speck)
        if (E.whole[id] && v.dir > 1 && q.far[k] < z + CLOSE) { meets(E, id, back, d); const y = (v.plane - o[AN[v.dir]]) / d[AN[v.dir]]; if (y > z && Math.floor(o[A0[v.dir]] + d[A0[v.dir]] * y) === E.ca[back]) r *= f <= BARK[0] ? TRUNK / UNSURE : f >= BARK[1] ? 1 : 1 - ((1 - TRUNK / UNSURE) * (BARK[1] - f)) / (BARK[1] - BARK[0]); }
    }
    const c = r > LONELY ? 0 : 1 - r / RIM; q.open = c > 0 && (Math.imul(X + Y * 57, 0x9e3779b1) >>> 24) / 256 < c * c * c; return q.open ? back : leaf;
}
export function enlargeRows(E, y0, y1) {
    while (E.made < 5) moreTables(E);
    const { W, H, frame, out, edge, cols, lines } = E, rec = frame.rec, R = out.rec, near = E.holes === null ? null : E.holes.near;
    for (let J = y0; J < y1; J++) for (let I = 0; I < W; I++) {
        const K = J * W + I; let k = sourceOf(E, I, J, K);
        if (near !== null && (near[k] & HOLES) !== 0) { k = through(E, k, I, J); if (E.holes.open) edge[K] = HOLE; }
        out.words[K] = frame.words[k]; R.sid[K] = rec.sid[k]; R.over[K] = rec.over[k]; R.light[K] = rec.light[k]; if (R.extra) R.extra[K] = rec.extra[k];
        if (edge[K] !== 0 || cols.lo[I] === cols.hi[I] || lines.lo[J] === lines.hi[J] || I === 0 || J === 0) R.ends[K] = endsOf(E, k, I, J);
    }
}
/** All at once. @returns {{ frame: any, header: any, edge: Uint8Array, ground: any }} the record at W x H; ground: for preparePicture's opt */
export function enlarge(frame, header, W, H) { const E = startEnlarge(frame, header, W, H); for (const _ of holeSteps(E)); enlargeRows(E, 0, H); return { frame: E.out, header: E.header, edge: E.edge, ground: frameGround(frame, header) }; }
