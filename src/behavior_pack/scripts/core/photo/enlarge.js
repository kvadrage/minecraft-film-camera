// A picture finer than its capture, without a ray more. The record says of every pixel which plane it sees, so a finer pixel in the middle of a face needs
// nothing new: pose, its own ray and the plane give its point. Only at an edge it has to be decided which of the neighbours' faces it belongs to. That is
// geometry too: a full block's face is a unit square whose place is known, so the finer ray is tried against the squares its four neighbours saw, and the
// nearest one it meets wins. Edges of blocks come out where the game has them, to the finer pixel; a thing no ray of the capture met stays missing, but for what
// is known of far hills and far crowns (below: the earth of a column between and under the blocks that were met, a block of leaves whose other side was met, a layer of
// leaves behind its rim, a spruce's tier about its trunk).
// Stairs and slabs are made of half blocks: theirs are tried by the half square that was seen, or a stair's risers came out two and four pixels high in turn and a
// roof's courses with them. Any other face that is no whole square (fences, plants, mobs) goes to the nearest pixel of the capture.
import { depthDistance, depthOf } from "../pixel.js";
import { basisFromRotation, rayCamera } from "../raymath.js";
import { frameGround, raysOf, rayInto } from "./picture.js";
import { leaves, rng } from "./looks.js";

const KIND_SKY = 0, KIND_BLOCK = 2, PART = /slab|stairs|fence|wall|pane|bars|door|carpet|snow_layer|torch|lantern|sign|bed$|chest|path|farmland|cactus|cake|lectern|bell|chain|anvil|hopper|campfire|candle|rail|button|lever|plate|pot$|head$|skull|amethyst|coral|egg|azalea$/;
/** By surface: whether it is a full block's face. A name is tried once per type: a frame has hundreds of surfaces and dozens of types. */
export function wholes(surfaces) {
    const parts = new Map(), part = (type) => { let p = parts.get(type); if (p === undefined) parts.set(type, p = PART.test(type)); return p; };
    return surfaces.map((s) => s.kind === KIND_BLOCK && s.dir < 6 && s.part === 0 && Math.abs(s.plane - Math.round(s.plane)) < 1e-3 && !part(s.type));
}
const HALVED = /(?:stairs|slab)$/, FULL = 1, HALF = 2;
/** By surface: how many squares its face has along a block's side: FULL a full block's, HALF a stair's or a slab's, 0: it is not made of squares. (Only for the edges: light passes a stair, air.js asks wholes.) */
function squaresOf(surfaces) {
    const halved = (s) => s.kind === KIND_BLOCK && s.dir < 6 && s.part === 0 && (s.plane * HALF) % 1 === 0 && HALVED.test(s.type);
    return wholes(surfaces).map((whole, n) => (whole ? FULL : halved(surfaces[n]) ? HALF : 0));
}
/** In-plane axes and the plane's axis by direction: up/down x z y, north/south x y z, east/west z y x. */
const A0 = ["x", "x", "x", "x", "z", "z"], A1 = ["z", "z", "y", "y", "y", "y"], AN = ["y", "y", "z", "z", "x", "x"];

/** For every column (row) of the finer picture its two pixels of the capture and which of them is the nearer. */
function lanes(N, n) {
    const lo = new Uint16Array(N), hi = new Uint16Array(N), near = new Uint16Array(N);
    for (let K = 0; K < N; K++) { const x = ((K + 0.5) * n) / N - 0.5, k = x < 0 ? 0 : x | 0; lo[K] = k; hi[K] = k + 1 < n ? k + 1 : k; near[K] = x - k > 0.5 ? hi[K] : k; }
    return { lo, hi, near };
}
/** The state of an enlargement; enlargeRows does it row by row. */
export function startEnlarge(frame, header, W, H) {
    const { w, h } = header, rec = frame.rec, N = W * H, basis = basisFromRotation(header.yaw, header.pitch), o = { x: header.eye[0], y: header.eye[1], z: header.eye[2] };
    return {
        frame, W, H, w, h, o, /** the rays of the capture, and of the finer picture */ small: raysOf(rayCamera(basis, w, h, header.vfov)), e: { x: 0, y: 0, z: 1 }, rays: raysOf(rayCamera(basis, W, H, header.vfov)), d: { x: 0, y: 0, z: 1 }, cols: lanes(W, w), lines: lanes(H, h), whole: squaresOf(rec.surfaces),
        // by its kind, not its number: 0 is the sky's in a shot's own record only, in a film read from its text it is any
        sky: rec.surfaces.map((s) => s.kind === KIND_SKY),
        // the square a pixel of the capture saw: its two in-plane cell numbers, worked out when first asked for
        known: new Uint8Array(w * h), /* a pixel and those to its right and below: 1 all alike, else 2, plus 1: there is a far hill's side but no far top (hillOf), plus 4: there are a far crown's leaves (leafOf), plus 8: and one of them is a wrong guess of the shot's */ alike: new Uint8Array(w * h), ca: null, cb: null, /* the same of the beds under water */ da: null, db: null, dug: null, /* holes in leaves (holeSteps); null: none in this frame */ holes: null, /* the earth of far hills (hillSteps); null: none */ hills: null, /* the leaves of far crowns (leafSteps); null: none */ leaves: null, /* the side found last that no ray met (hillOf, leafOf): its surface, else -1, and its corners' shade */ face: { sid: -1, shade: 0 }, edge: new Uint8Array(N), beside: rec.surfaces.map(cornered),
        /** the larger picture, and how many of its tables are made (moreTables) */ out: null, made: 0, header: { ...header, shot: header.shot ?? h, w: W, h: H },
    };
}
/** Makes the next of the enlargement's tables: half a megabyte of them in one step took the server 4 to 16 ms now and then. @returns {boolean} whether there are more */
export function moreTables(E) {
    const { frame, W, H, w, h, out } = E, rec = frame.rec, N = W * H;
    switch (E.made++) {
        case 0: E.out = { ...frame, words: new Uint32Array(N), rec: { ...rec, w: W, h: H, surfaces: rec.surfaces.slice() } }; break;
        case 1: out.rec.sid = new Uint16Array(N); out.rec.over = new Uint16Array(N); break;
        case 2: out.rec.light = new Uint16Array(N); if (rec.extra) out.rec.extra = new Uint16Array(N); break;
        case 3: if (rec.overs.some((v) => v !== null && v.water !== 0)) { E.da = new Int32Array(w * h); E.db = new Int32Array(w * h); E.dug = new Uint8Array(w * h); } break;
        case 4: E.ca = new Int32Array(w * h); E.cb = new Int32Array(w * h); out.rec.ends = new Uint8Array(N); out.rec.edge = E.edge; break;
    }
    return E.made < 5;
}
/** The surface in front at a pixel of the capture: water or glass before what is behind it. */
function front(rec, k) { const v = rec.over[k]; if (v !== 0) { const ov = rec.overs[v]; return ov.water || ov.glass || rec.sid[k]; } return rec.sid[k]; }
/** The distance at which ray d meets the very square (of a stair or a slab: half square) pixel k of the capture saw, or 0. (known, ca, cb: whose squares, those in front or the beds' under water.) */
function meets(E, id, k, d, known = E.known, ca = E.ca, cb = E.cb) {
    const s = E.frame.rec.surfaces[id], a = A0[s.dir], b = A1[s.dir], n = AN[s.dir], o = E.o, m = E.whole[id];
    if (known[k] === 0) { const e = rayInto(E.small, k % E.w, (k / E.w) | 0, E.e), t = (s.plane - o[n]) / e[n]; ca[k] = Math.floor((o[a] + e[a] * t) * m); cb[k] = Math.floor((o[b] + e[b] * t) * m); known[k] = 1; }
    const t = (s.plane - o[n]) / d[n]; if (!(t > 0)) return 0;
    return Math.floor((o[a] + d[a] * t) * m) === ca[k] && Math.floor((o[b] + d[b] * t) * m) === cb[k] ? t : 0;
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
/** Whether the sky or the haze at pixel k is one ray that slipped between the steps of falling water: water on all four sides of it. (It stood as a pale spot in a fall.) */
function slipped(E, k) { const { w, h } = E, rec = E.frame.rec, i = k % w; return rec.surfaces[rec.sid[k]].kind < KIND_BLOCK && i > 0 && i < w - 1 && k >= w && k < w * (h - 1) && wet(rec, k - 1) && wet(rec, k + 1) && wet(rec, k - w) && wet(rec, k + w); }
/** Blocks a ray may pass beside the nearest pixel's square and still take it (1: dE +.010, 2: +.003, 4 and 8: none). */
const EDGE_ON = 4;
/** By how many blocks, on its plane, ray d misses the square pixel k of the capture saw (after meets). */
function missOf(E, id, k, d) {
    const s = E.frame.rec.surfaces[id], a = A0[s.dir], b = A1[s.dir], n = AN[s.dir], o = E.o, m = E.whole[id], t = (s.plane - o[n]) / d[n]; if (!(t > 0)) return Infinity;
    const x = (o[a] + d[a] * t) * m - E.ca[k], y = (o[b] + d[b] * t) * m - E.cb[k];
    return Math.max(-x, x - 1, -y, y - 1) / m;
}
/** Which pixel of the capture the finer pixel (I, J) is of. */
function sourceOf(E, I, J, K) {
    const { w, cols, lines, alike } = E, i0 = cols.lo[I], j0 = lines.lo[J] * w, a = j0 + i0, i1 = cols.hi[I], j1 = lines.hi[J] * w; let near = lines.near[J] * w + cols.near[I], q = alike[a];
    if (q === 1) return near;
    const b = j0 + i1, c = j1 + i0, e = j1 + i1, rec = E.frame.rec;
    if (q === 0) {
        const S = rec.sid, V = rec.over, G = rec.light, X = rec.extra, s = S[a], v = V[a], g = G[a], x = X ? X[a] : 0;
        q = s === S[b] && s === S[c] && s === S[e] && v === V[b] && v === V[c] && v === V[e] && g === G[b] && g === G[c] && g === G[e] && (!X || (x === X[b] && x === X[c] && x === X[e])) ? 1 : 2;
        if (q === 2 && E.hills !== null) { const T = E.hills.t, t = T[a], u = T[b], m = T[c], n = T[e]; if ((t > 0 || u > 0 || m > 0 || n > 0) && t >= 0 && u >= 0 && m >= 0 && n >= 0) q = 3; }
        if (E.leaves !== null) { const f = E.leaves.four[a]; if (f !== 0 && (q !== 1 || f > 1)) q = (q === 1 ? 2 : q) | (f > 1 ? 12 : 4); }
        alike[a] = q; if (q === 1) return near;
    }
    // all four see through one water: its surface decides nothing, only the beds do
    const v = rec.over[a], sea = v !== 0 && v === rec.over[b] && v === rec.over[c] && v === rec.over[e] && wet(rec, a);
    if (sea && rec.sid[a] === rec.sid[b] && rec.sid[a] === rec.sid[c] && rec.sid[a] === rec.sid[e]) { E.edge[K] = 1; return near; }
    // edge: 1 the squares tell, 2 they do not (a shape that is no whole square beside it, or no square met). Nothing tells 1 from 2 any more: asked is only whether it is 0 (endsOf, which has no
    // say under water) or HOLE
    const d = rayInto(E.rays, I, J, E.d), other = near === a ? [a, b, c, e] : near === b ? [b, a, e, c] : near === c ? [c, e, a, b] : [e, c, b, a]; let best = 0, at = -1, sky = -1, unsure = false;
    if (sea) { E.edge[K] = 1; return bedOf(E, near, other, d); }
    let sky0 = E.sky;
    if (q === 3) { const k = hillOf(E, E.hills, near, other, d); if (k >= 0) { E.edge[K] = 1; return k; } }
    else if (q !== 2) { const k = q === 6 ? leafOf(E, E.leaves, near, other, d, Infinity, 0, Infinity) : farOf(E, q, other, d); if (k >= 0) { E.edge[K] = 1; return k; } near = other[0]; sky0 = E.leaves.sky; }   // (beside a far crown the haze counts as the sky does)
    const S = rec.sid, V = rec.over, whole = E.whole;
    for (let n = 0; n < 4; n++) {
        const k = other[n], id = V[k] === 0 ? S[k] : front(rec, k);
        if (sky0[id]) { if (sky < 0) sky = k; continue; }
        if (!whole[id]) { unsure = true; continue; }
        const t = meets(E, id, k, d); if (t > 0 && (at < 0 || t < best - 1e-6)) { best = t; at = k; }
    }
    E.edge[K] = unsure || at < 0 ? 2 : 1;
    const id = front(rec, near); if (!E.sky[id] && !E.whole[id] && !slipped(E, near)) return near;
    if (at >= 0) return wet(rec, at) ? bedOf(E, at, other, d) : at; if (sky >= 0 && !slipped(E, sky)) return sky;
    // no square met: the nearest pixel is the best guess (the square missed by the least: dE +.03 .. +.06 over the views), but for a side seen edge-on, whose plane this
    // ray meets many blocks before or behind it: one such pixel of falling water stood dark in the haze
    if (E.whole[id] && missOf(E, id, near, d) <= EDGE_ON) return near;
    let least = Infinity, by = near; for (let n = 0; n < 4; n++) { const k = other[n], q = front(rec, k), m = E.whole[q] ? missOf(E, q, k, d) : Infinity; if (m < least - 1e-6) { least = m; by = k; } }
    return by;
}
/**
 * What a finer ray meets where one of the four pixels round it (other, the nearest first) met the leaves of a far crown, and perhaps another a far hill (q & 1): the nearer of the two.
 * @returns {number} the pixel of the capture it takes its record from, -1: neither (then `other` holds, in the place of a leaf the shot guessed wrong, what stands behind it)
 */
function farOf(E, q, other, d) {
    const L = E.leaves; let lo = Infinity, hi = 0;
    if ((q & 8) !== 0) for (let n = 0; n < 4; n++) { const k = other[n], v = L.swap[k]; if (v !== 0) { const u = L.t[k], c = L.stems.get(k); if (u < lo) lo = u; if (u > hi) hi = u; other[n] = v - 1; if (c !== undefined) { L.stem = c; L.bark = v - 1; } } }
    if ((q & 1) === 0) return leafOf(E, L, other[0], other, d, lo, hi, Infinity);
    const hill = hillOf(E, E.hills, other[0], other, d); if (hill < 0) return leafOf(E, L, other[0], other, d, lo, hi, Infinity);
    const side = E.face.sid, shade = E.face.shade, k = leafOf(E, L, other[0], other, d, lo, hi, E.hills.u); if (k >= 0) return k;
    E.face.sid = side; E.face.shade = shade; return hill;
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
    const s = rec.surfaces[id], a = A0[s.dir], b = A1[s.dir], n = AN[s.dir], o = E.o, e = rayInto(E.small, k % E.w, (k / E.w) | 0, E.e), d = rayInto(E.rays, I, J, E.d), t0 = (s.plane - o[n]) / e[n], t = (s.plane - o[n]) / d[n];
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
/**
 * Texels a finer pixel is wide up to which a hole is half its texel, a slit, and from which on it is the whole texel (2x zoom, or a crown a few blocks off: whole texels were squares of
 * two and three pixels there, where the game's holes are slivers). Where the sky is behind, so many more texels have one that as much of it shows; of a trunk or a wall close behind a
 * crown seen so large shows half as much: the game's own (a spruce block before a birch's trunk, 2x zoom: a tenth of it bark).
 */
const SLIT = [0.5, 0.75];
/** Texels across of the widest clump of holes the shot's own rays go through (capture.js lace: two texels, and clumps that touch), and the most pixels of the capture one is looked for. */
const GAPS = 3, REACH = 6;
/** How many pixels of the capture from a leaf `far` blocks away the other side of a gap in it is looked for: GAPS of its texels (span: so many pixels a block away), two at least. */
const reachOf = (/** @type {number} */ span, /** @type {number} */ far) => { const r = Math.ceil(span / far); return r < 2 ? 2 : r > REACH ? REACH : r; };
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
    const n = w * h, t = new Float32Array(n), near = new Uint8Array(n), by = new Uint16Array(n), far = new Float32Array(n), way = new Uint8Array(n).fill(255), rays = E.small, d = { x: 0, y: 0, z: 1 }; yield;
    /** How far away a pixel's thing is: asked of leaves and what stands beside them only. */
    const far0 = (k) => {
        if (t[k] !== 0) return t[k]; const s = S[front(rec, k)]; if (s.kind !== KIND_BLOCK) return t[k] = 1e6; if (s.dir > 5) return 0;
        const a = AN[s.dir]; return t[k] = (s.plane - o[a]) / rayInto(rays, k % w, (k / w) | 0, d)[a];
    };
    let first = h, last = -1, least = Infinity;   // the rows with near leaves, and how far the nearest is
    for (let j = 0; j < h; j++) {
        for (let i = 0, k = j * w; i < w; i++, k++) {
            if (rec.over[k] === 0 && sieves[rec.sid[k]] !== null && far0(k) * wide < FADE[1]) { near[k] = LEAF; first = Math.min(first, j); last = j; if (t[k] < least) least = t[k]; }
        }
        if (j % ROWS === 0) yield;
    }
    if (last < 0) return;
    // the leaf round a pixel that the capture's own ray saw through a hole: two leaves of one side with it between them, each at most GAPS texels OF THAT LEAF away (two pixels; more where
    // a leaf is so large that the shot's clumps of holes are wider: 2x zoom, or a crown a few blocks off); -1: none. By the leaf's own distance, never by the nearest leaf of the picture:
    // with one leaf near the eye an opening of eleven pixels between two far crowns of one row was a hole (the moon in it was gone, a far block in it a leaf)
    const lone = new Int32Array(n), sid = rec.sid, span = (GAPS * h) / (wide * E.H), reach = reachOf(span, least), rows = reach > 2 ? Math.max(1, ((4 * ROWS) / (reach * reach)) | 0) : ROWS;   // (a farther search: fewer rows a step)
    const round = (/** @type {number} */ k, /** @type {number} */ i, /** @type {number} */ j) => {
        for (let a = 1; a <= reach; a++) {
            const l = k - a, u = k - a * w; let left = i >= a && near[l] === LEAF && lone[l] === 0 ? (reach === 2 ? 2 : reachOf(span, t[l])) : 0, up = j >= a && near[u] === LEAF && lone[u] === 0 ? (reach === 2 ? 2 : reachOf(span, t[u])) : 0;
            if (left < a) left = 0; if (up < a) up = 0; if (left === 0 && up === 0) continue;
            for (let b = 1, most = left > up ? left : up; b <= most; b++) { if (b <= left && i + b < w && sid[k + b] === sid[l]) return l; if (b <= up && j + b < h && sid[k + b * w] === sid[u]) return u; }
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
        if (j % rows === 0) yield;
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
        if (j % rows === 0) yield;
    }
    E.holes = { sieves, near, by, way, far, t, wide, deep, lone, span, open: false };
}
/**
 * The leaf a finer ray meets round pixel k, which the capture's own ray saw through a hole: the nearest square of leaves that a pixel saw which is no farther from k than the gap's
 * other side was looked for (reachOf, by the distance of the leaf found beside k); -1: none, the ray passes the crown. (Asked of the one leaf beside it alone, a hole in the next block
 * stayed open whole: where the shot's rays went through a clump of holes, a trunk behind a crown was white blotches of five pixels and more.)
 */
function leafRound(E, k, d) {
    const q = E.holes, { w, h, known, ca, cb, o } = E, S = E.frame.rec.surfaces, sid = E.frame.rec.sid, near = q.near, lone = q.lone, i = k % w, j = (k / w) | 0, far = reachOf(q.span, q.t[q.by[k]]); let best = 0, by = -1, last = -1, t = 0, x = 0, y = 0;
    for (let v = j < far ? 0 : j - far; v <= j + far && v < h; v++) for (let u = i < far ? 0 : i - far, p = v * w + u; u <= i + far && u < w; u++, p++) {
        if (near[p] !== LEAF || lone[p] !== 0) continue;
        // (what `meets` asks, but where the ray meets a side's plane is worked out once a side: round the nearest leaves the search asks up to 169 pixels of two or three sides)
        const id = sid[p]; if (id !== last) { const s = S[id], n = AN[s.dir], m = E.whole[id]; last = id; t = (s.plane - o[n]) / d[n]; if (t > 0) { x = Math.floor((o[A0[s.dir]] + d[A0[s.dir]] * t) * m); y = Math.floor((o[A1[s.dir]] + d[A1[s.dir]] * t) * m); } }
        if (!(t > 0) || (by >= 0 && !(t < best - 1e-6))) continue;
        if (known[p] === 0 ? meets(E, id, p, d) > 0 : ca[p] === x && cb[p] === y) { best = t; by = p; }
    }
    return by;
}
/** The pixel of the capture whose record the finer pixel (I, J) shows: k, or what stands behind where its ray goes through a hole in the leaf k saw (E.holes.open: it does). */
function through(E, k, I, J) {
    const q = E.holes, gap = q.near[k] === GAP; q.open = gap;
    const S = E.frame.rec.surfaces, sid = E.frame.rec.sid, d = rayInto(E.rays, I, J, E.d), o = E.o, back = gap ? k : q.by[k]; let leaf = gap ? q.by[k] : q.lone[k] !== 0 ? q.lone[k] - 1 : k;
    // (a ray that meets none of the leaves seen round it passes the crown: the pixel shows what it saw itself, and is no hole. Marked as one, the moon in an opening between two crowns was gone)
    if (gap && meets(E, sid[leaf], leaf, d) === 0 && (leaf = leafRound(E, k, d)) < 0) { q.open = false; return k; }
    const s = S[sid[leaf]], a = A0[s.dir], b = A1[s.dir], n = AN[s.dir], z = (s.plane - o[n]) / d[n]; if (!(z > 0)) return gap ? k : leaf;
    // (by the block a hole lies elsewhere: the same notch in every block's edge looked like battlements)
    const f = z * q.wide, u = (o[a] + d[a] * z) * 16, v = (o[b] + d[b] * z) * 16, X = Math.floor(u), Y = Math.floor(v), sieve = q.sieves[sid[leaf]], hole = sieve[((Y + (X >> 4) * 11) & 15) * 16 + ((X + (Y >> 4) * 7) & 15)]; let share = f < FADE[0] ? HOLED : (HOLED * (FADE[1] - f)) / (FADE[1] - FADE[0]);
    if (hole >= 2 * share) { q.open = false; return leaf; }   // (no hole whatever follows: a slit has at most twice the share, and most pixels of a crown end here)
    if (f < SLIT[1]) {
        // (on a face seen aslant a texel is a dash already, a pixel high or less: the size that counts is its shorter side's)
        const aslant = d[a] * d[a] > d[b] * d[b] ? d[a] / d[n] : d[b] / d[n], g = f * Math.sqrt(1 + aslant * aslant);
        if (g < SLIT[1]) {   // a slit: upright in a spruce, whose holes are upright; in the others either way, and on either side of the texel
            const bits = Math.imul(X + Y * 57, 0x9e3779b1), part = g <= SLIT[0] ? 0.5 : 0.5 + (0.5 * (g - SLIT[0])) / (SLIT[1] - SLIT[0]), at = sieve === SLITS || (bits & 0x10000) === 0 ? u - X : v - Y;
            if ((bits & 0x20000) === 0 ? at >= part : at < 1 - part) { q.open = false; return leaf; }
            if ((gap ? q.t[k] : q.far[k]) >= 1e6) share /= part;
        }
    }
    if (hole >= share) { q.open = false; return leaf; }
    if (gap) return k; if (q.way[k] === 255) return leaf;
    let r = (q.way[k] - 1) * q.t[k] * q.wide * q.deep;
    if (q.far[k] < 1e6) {
        const id = front(E.frame.rec, back), w = S[id]; if (w.dir === 0) return leaf; r *= UNSURE;   // (the ground: hardly lighter than leaves, but a far flower on it was a speck)
        if (E.whole[id] === FULL && w.dir > 1 && q.far[k] < z + CLOSE) { meets(E, id, back, d); const y = (w.plane - o[AN[w.dir]]) / d[AN[w.dir]]; if (y > z && Math.floor(o[A0[w.dir]] + d[A0[w.dir]] * y) === E.ca[back]) r *= f <= BARK[0] ? TRUNK / UNSURE : f >= BARK[1] ? 1 : 1 - ((1 - TRUNK / UNSURE) * (BARK[1] - f)) / (BARK[1] - BARK[0]); }
    }
    const c = r > LONELY ? 0 : 1 - r / RIM; q.open = c > 0 && (Math.imul(X + Y * 57, 0x9e3779b1) >>> 24) / 256 < c * c * c; return q.open ? back : leaf;
}

// ── far hills ───────────────────────────────────────────────────────────────────────

/**
 * Far away a hill's blocks are a pixel or two wide: the rays met one face out of several, the squares they met say nothing of the faces between, and a mountain of upright steps came out as specks. But the
 * film names the block behind every face, and earth has no holes: what lies between two blocks of a column, and a little below, is earth too. So the earth the rays met is kept by columns (x, z: from
 * which height to which), and a finer ray is walked through them: it finds the other side of a block, and blocks no ray has met.
 * Pixels beside a far top keep to the squares: a flat top shows too few of its columns, and terraces walked through came out worse (measured).
 * Walls, bridges and floating islands are built of the same blocks, but they have what a hill has not: holes that a ray went through (holed) and undersides that a ray met (under).
 * HILL_FROM: from a finer pixel of so many blocks on (about 39 blocks away at 240 x 180). UNDER: so many blocks under one that was met are taken for earth. WALK: so far before and behind what the four
 * pixels round it met a ray is walked. THIN: a top that shows as less of a pixel's height gives way to the step behind it. GAP_MOST: the longest gap in a wall that is filled. SIDE: the columns' square,
 * the camera in its middle; FARTHEST: nothing beyond is kept, so that a walk stays inside it. UNDERS: so many undersides a step.
 */
const HILL_FROM = 0.25, UNDER = 1, WALK = 2, THIN = 0.2, GAP_MOST = 6, SIDE = 240, FARTHEST = 114, UNDERS = 512;
const EARTH = /^minecraft:(?:grass_block|(?:coarse_)?dirt|podzol|mycelium|(?:\w+_)?stone|andesite|diorite|granite|(?:\w+_)?deepslate|tuff|calcite|gravel|clay|mud|(?:red_)?sand|snow|\w+_ore|(?:\w+_)?terracotta|hardened_clay)$/, BUILT = /(?:smooth|cobble|glow|red|end|chiseled|polished|cut)_?stone|glazed/;
/** The step to the column before a face and to the one on its right, by direction. */
const BEFORE = [0, 0, -1, 1, SIDE, -SIDE], RIGHT = [0, 0, -SIDE, SIDE, -1, 1];
/** A column and the four round it: the front of a bridge is seen where the underside of the same blocks is not. */
const ROUND = [0, 1, -1, SIDE, -SIDE];
/** Finds the columns, ROWS rows of the capture a step. Nothing to do without far earth. @param {any} E startEnlarge's */
export function* hillSteps(E) {
    const { w, h, frame, o, whole } = E, rec = frame.rec, S = rec.surfaces, wide = (2 * Math.tan((E.header.vfov * Math.PI) / 360)) / E.H, from = HILL_FROM / wide, names = new Map();
    const earth = S.map((s, n) => { if (!whole[n]) return 0; let v = names.get(s.type); if (v === undefined) names.set(s.type, v = !EARTH.test(s.type) || BUILT.test(s.type) ? 0 : s.type === "minecraft:grass_block" ? 1 : s.type === "minecraft:dirt" ? 2 : 3); return v; });
    if (!earth.some((v) => v !== 0)) return; yield;
    const n = w * h, t = new Float32Array(n), at = new Int32Array(n), y = new Int16Array(n), X = Math.floor(o.x) - SIDE / 2, Z = Math.floor(o.z) - SIDE / 2, d = { x: 0, y: 0, z: 1 }, rays = E.small, nigh = Uint8Array.from({ length: 32 }, (_, c) => (depthDistance(c) < 0.9 * from ? 1 : 0)); let any = false; yield;
    /** by column: from which height, and up to which (0: no earth known) both over FLOOR; and whether its uppermost block has grass on it */
    const lo = new Int16Array(SIDE * SIDE); yield; const hi = new Int16Array(SIDE * SIDE), green = new Uint8Array(SIDE * SIDE), floor = Math.floor(o.y) - 512; yield;
    /** the undersides that were met: column, height, column, height … */ const low = [];
    const fill = (/** @type {number} */ c, /** @type {number} */ v, /** @type {number} */ top, /** @type {number} */ e) => {
        if (hi[c] === 0) { lo[c] = v - UNDER; hi[c] = top; green[c] = e < 3 ? 1 : 0; return; }
        if (v - UNDER < lo[c]) lo[c] = v - UNDER; if (top > hi[c]) { hi[c] = top; green[c] = e < 3 ? 1 : 0; }
    };
    for (let j = 0; j < h; j++) {
        for (let i = 0, k = j * w; i < w; i++, k++) {
            const id = rec.sid[k], e = earth[id]; if (e === 0 || rec.over[k] !== 0 || nigh[depthOf(frame.words[k])] === 1) continue;
            const s = S[id], r = rayInto(rays, i, j, d), a = AN[s.dir], u = (s.plane - o[a]) / r[a]; if (!(u >= from && u < FARTHEST - WALK)) continue;
            const x = Math.floor(s.dir < 4 ? o.x + r.x * u : s.dir === 4 ? s.plane - 1 : s.plane) - X, z = Math.floor(s.dir < 2 || s.dir > 3 ? o.z + r.z * u : s.dir === 3 ? s.plane - 1 : s.plane) - Z, v = Math.floor(s.dir > 1 ? o.y + r.y * u : s.dir === 0 ? s.plane - 1 : s.plane) - floor;
            const c = x * SIDE + z, top = v + (e === 2 && s.dir !== 0 ? 2 : 1); t[k] = s.dir === 0 ? -u : u; at[k] = c; y[k] = v; any = true;   // (over dirt there is always one block more)
            fill(c, v, top, e); if (s.dir === 1) low.push(c, v);
            // the same wall met by the ray beside it: it goes on between them, of the same blocks
            if (i > 0 && s.dir > 1 && rec.sid[k - 1] === id && t[k - 1] > 0) { const m = at[k - 1], q = s.dir < 4 ? SIDE : 1, g = Math.abs(c - m) / q; if (g > 1 && g <= GAP_MOST) { const l = Math.min(v, y[k - 1]); for (let b = Math.min(c, m) + q, z = 1; z < g; z++, b += q) fill(b, l, l + top - v, e); } }
        }
        if (j % ROWS === ROWS - 1) yield;
    }
    if (!any) return;
    /** by column: whether its lowest block's underside was met, so that nothing is under it */ const under = new Uint8Array(SIDE * SIDE); yield;
    for (let m = 0; m < low.length; m += 2) { for (const b of ROUND) { const c = low[m] + b; if (hi[c] !== 0 && lo[c] === low[m + 1] - UNDER) { lo[c] += UNDER; under[c] = 1; } } if (m % (2 * UNDERS) === 2 * UNDERS - 2) yield; }
    const faces = facesOf(S, earth, X, Z, floor); yield;
    E.hills = { earth, wide, t, at, y, lo, hi, green, under, X, Z, floor, /** faces by material (a surface of it: like), side and plane: the shot's own, and those no ray met */ ...faces, /** how far away the face found last is */ u: 0 };
}
const faceKey = (/** @type {number} */ m, /** @type {number} */ dir, /** @type {number} */ at) => (m * 6 + dir) * 2048 + at;
/** The shot's own faces of earth by material, side and plane (counted from the columns' corner), and by surface its material. */
function facesOf(S, earth, X, Z, floor) {
    const made = new Map(), like = [], of = new Uint16Array(S.length), names = new Map(); let grass = -1, dirt = -1;
    for (let n = 0; n < S.length; n++) {
        if (earth[n] === 0) continue; const s = S[n], q = s.tint ? `${s.type} ${s.tint}` : s.type; let m = names.get(q);
        if (m === undefined) { names.set(q, m = like.length); like.push(s); if (earth[n] === 1 && grass < 0) grass = m; else if (earth[n] === 2 && dirt < 0) dirt = m; }
        of[n] = m; const at = s.plane - (s.dir < 2 ? floor : s.dir < 4 ? Z : X), k = faceKey(m, s.dir, at); if (at >= 0 && at < 2048 && !made.has(k)) made.set(k, n);
    }
    if (dirt < 0 && grass >= 0) { dirt = like.length; like.push({ ...like[grass], type: "minecraft:dirt", tint: null }); }
    if (grass < 0) grass = dirt;   // (dirt under a block of another kind)
    return { made, like, of, grass, dirt };
}
/** The surface of material m on a side, `at` from the columns' corner. */
function madeOf(E, q, m, dir, at) {
    const k = faceKey(m, dir, at); let n = q.made.get(k);
    if (n === undefined) { const S = E.out.rec.surfaces; n = S.length; if (n > 65535) return -1; S.push({ ...q.like[m], dir, plane: at + (dir < 2 ? q.floor : dir < 4 ? q.Z : q.X), fc: dir === 0 ? 0 : dir === 1 ? 3 : dir < 4 ? 1 : 2, tag: 0 }); q.made.set(k, n); }
    return n;
}
/** How far pixel k's ray went (E.e: that ray). A shape that is no plane has only its depth code, a step of 8 %: its near end. */
function wayOf(E, k) {
    const rec = E.frame.rec, s = rec.surfaces[rec.sid[k]]; if (s.kind === KIND_SKY) return Infinity;
    return s.kind === KIND_BLOCK && s.dir < 6 ? (s.plane - E.o[AN[s.dir]]) / E.e[AN[s.dir]] : 0.92 * depthDistance(depthOf(E.frame.words[k]));
}
/**
 * A finer ray meets the side of block (c, v) at distance u, by the columns. But a column knows no windows: did one of the four rays round it go through that wall?
 * @returns {number} 0: none did, 1: one went through this very block, so there is none, 2: one went through a block beside it that the columns have
 */
function holed(E, q, other, dir, u, c, v) {
    const o = E.o, x = Math.floor(c / SIDE), z = c % SIDE, across = dir < 4, plane = across ? z + q.Z + (dir === 3 ? 1 : 0) : x + q.X + (dir === 4 ? 1 : 0); let found = 0;
    for (let n = 0; n < 4; n++) {
        const k = other[n], far = Math.abs(q.t[k]); if (far !== 0 && far < u - 0.5) continue;
        const e = rayInto(E.small, k % E.w, (k / E.w) | 0, E.e), t = across ? (plane - o.z) / e.z : (plane - o.x) / e.x; if (!(t > 0) || (far || wayOf(E, k)) < t + 0.01) continue;
        const b = Math.floor(o.y + e.y * t) - q.floor, X = across ? Math.floor(o.x + e.x * t) - q.X : x, Z = across ? z : Math.floor(o.z + e.z * t) - q.Z; if (X < 0 || Z < 0 || X >= SIDE || Z >= SIDE) continue;
        const m = X * SIDE + Z; if (m === c && b === v) return 1; if (b >= q.lo[m] && b < q.hi[m]) found = 2;
    }
    return found;
}
/** Whether one of the four rays met block (c, v) itself. */
const struck = (q, other, c, v) => { for (let n = 0; n < 4; n++) if (q.at[other[n]] === c && q.y[other[n]] === v) return true; return false; };
/** Walks ray d through the columns near what the four pixels round a finer one met. @returns {number} the pixel of the capture it takes its record from (E.face.sid, E.face.shade: what it sees instead of that pixel's face), -1: no earth on its way, or something else stands before it */
function hillOf(E, q, near, other, d) {
    const { t: T, at, y, lo, hi, under, wide } = q, o = E.o, rec = E.frame.rec; E.face.sid = -1; if (T[near] === 0) { const id = front(rec, near); if (!E.sky[id] && !E.whole[id]) return -1; }   // (a plant, a fence: the nearest pixel tells)
    let from = Infinity, to = 0, other0 = 0; for (let n = 0; n < 4; n++) { const k = other[n], u = T[k]; if (u > 0) { if (u < from) from = u; if (u > to) to = u; } else { const id = rec.over[k] === 0 ? rec.sid[k] : front(rec, k); if (!E.sky[id] && E.whole[id]) { const m = meets(E, id, k, d); if (m > 0 && (other0 === 0 || m < other0)) other0 = m; } } }
    from -= WALK; to += WALK; if (other0 > 0 && other0 < to) to = other0; if (to <= from) return -1;
    const px = o.x + d.x * from - q.X, pz = o.z + d.z * from - q.Z; let x = Math.floor(px), z = Math.floor(pz), c = x * SIDE + z;
    const sx = d.x > 0 ? SIDE : -SIDE, sz = d.z > 0 ? 1 : -1, ax = Math.abs(1 / d.x), az = Math.abs(1 / d.z), y0 = o.y - q.floor, dy = d.y; let tx = from + (d.x > 0 ? x + 1 - px : px - x) * ax, tz = from + (d.z > 0 ? z + 1 - pz : pz - z) * az, u = from, dir = -1, v = 0, inside = false;
    while (u < to) {
        if (tx < tz) { u = tx; tx += ax; c += sx; dir = sx > 0 ? 5 : 4; } else { u = tz; tz += az; c += sz; dir = sz > 0 ? 2 : 3; }
        const top = hi[c]; if (top === 0) continue; const a = y0 + dy * u; if (a >= top && dy >= 0) continue; const end = tx < tz ? tx : tz;
        if (a >= top) { const m = (top - y0) / dy; if (m <= end && (end - u) * -dy > THIN * wide * u) { u = m; dir = 0; v = top - 1; break; } continue; }
        let low = lo[c]; const met = under[c] === 1;
        if (a >= low) {
            v = Math.floor(a); if (struck(q, other, c, v)) break; const hole = holed(E, q, other, dir, u, c, v);
            if (hole === 0) { if (inside) return -1; break; }   // (in a window only what was met counts: the columns beside it have the same holes)
            // through a hole, and up under the block over it, if that one was met
            if (hole === 1 && dy > 0) { const m = (v + 1 - y0) / dy; if (m <= end && struck(q, other, c, v + 1)) { u = m; dir = 1; v++; break; } }
            inside = true; if (met || v > low) { if (hole === 2) return -1; continue; }   // (which of the two it is the squares know)
            low += UNDER;   // the block under what was met was a guess, and a wrong one
        } else if (!met) continue;
        if (dy > 0) { const m = (low - y0) / dy; if (m <= end) { u = m; dir = 1; v = low; break; } }
    }
    if (!(u < to - 1e-6)) return -1;   // (the other thing's distance is worked out in another way: a window flush in a wall lies as far as the wall; no number: a ray along the blocks' edge)
    q.u = u;
    // whose record: of the pixels round it that met earth the one with the nearest block, in height above all
    let k = -1, least = 1e9; for (let n = 0; n < 4; n++) { const m = other[n]; if (T[m] === 0) continue; const h = y[m] - v, e = (h < 0 ? -2 * h : 2 * h) + (at[m] === c ? 0 : 1); if (e < least) { least = e; k = m; } }
    const id = rec.sid[k], s = rec.surfaces[id], own = q.earth[id];
    // grass is on a column's uppermost block. And where the guess under it is met behind a column that no ray saw, that one is a lower step of the hill: it has grass too, not a strip of bare dirt
    const grass = q.green[c] === 1 && (v === hi[c] - 1 || (dir > 1 && v === lo[c] && under[c] === 0 && hi[c + BEFORE[dir]] === 0)), kind = own === 3 ? 3 : grass ? 1 : 2;
    if (dir === 0 && kind !== 1 && s.dir !== 0) dir = s.dir;   // no one knows the top of this column: its side goes on
    if (at[k] === c && y[k] === v && s.dir === dir) return k;
    const X = Math.floor(c / SIDE), Z = c % SIDE; E.face.sid = madeOf(E, q, kind === own ? q.of[id] : kind === 1 ? q.grass : q.dirt, dir, dir === 0 ? v + 1 : dir === 1 ? v : dir === 2 ? Z : dir === 3 ? Z + 1 : dir === 4 ? X + 1 : X); E.face.shade = 0;
    if (dir > 1) { const f = c + BEFORE[dir], l = f - RIGHT[dir], g = f + RIGHT[dir], foot = v > lo[f] && v <= hi[f] ? 2 : 0, L = v < hi[l] && v >= lo[l], G = v < hi[g] && v >= lo[g]; E.face.shade = (L ? 2 + foot / 2 : foot) | ((G ? 2 + foot / 2 : foot) << 2) | ((L ? 1 : 0) << 4) | ((G ? 1 : 0) << 6); }   // (corner_light.js roughly)
    return k;
}
// ── far crowns ──────────────────────────────────────────────────────────────────────

/**
 * Far away a crown's blocks are a pixel or two wide too, and the squares the rays met leave gaps: the side of a block whose front was met, a block that the next ray but one met. A finer ray on one of
 * those took the sky beside it or the nearest pixel: notches in a crown's top, hooks at the ends of a spruce's tiers, slanting outlines. So the leaf blocks that were met are kept by cell, and where the
 * squares tell nothing the finer ray is walked through them (leafOf): a block that was met is drawn whole, with every side of it that shows.
 * And the shot guesses: a pixel off its half grid whose grid neighbours met one surface is not asked, it takes that surface (capture.js copySurface). Where a pixel is a block wide, such a pixel's leaf is a
 * block of its own that no ray met (`weak`): the middle one of three in a row. Between two tiers of a spruce that is wrong: a wide tier, a narrow one and a wide one became one lump. A weak leaf through
 * which a ray that was asked went on is none (it met something behind it). Of a spruce more is known, its tiers stand about its trunk: where one guess of a layer is found out, that layer's other guesses
 * round the trunk are none either, and in their place stands the tier one block narrower, but for the blocks a ray that was asked went through. A pixel whose leaf is none shows what the walk finds, else
 * the tree's bare trunk if its ray goes through that, else what a pixel beside it met behind (`swap`).
 * CROWN_FROM: from a finer pixel of so many blocks on (about 33 blocks away at 240 x 180; the holes of near leaves end at 27, and a pixel with holes is never one of these). NEARER, WALK: so far before
 * and behind what the four pixels met a ray is walked. PROOF: so long a way through a cell proves it empty. STEM: a guess belongs to the trunk at most so many blocks beside it, CROWN_HIGH: and at most
 * so many over the highest bark of it that was met. LOOK: so many pixels to each side are asked what stands behind.
 */
const CROWN_FROM = 0.21, NEARER = 1, PROOF = 0.05, STEM = 3, CROWN_HIGH = 12, LOOK = 4, HASH = 0x9e3779b1;
/**
 * A step of leafSteps: so many pixels of the capture passed (at a row's end), a leaf that is looked at counting as LEAF_LOOK of them and a far one as LEAF_FAR more (measured, node --jitless: 23 ns a pixel,
 * 200 to 270 a leaf, 400 a far one; so a shot of 120 x 90 without a far leaf is one step of 0.25 ms, a wood a step for every 800 far leaves or so; the look for a spruce's trunks goes by the same); so
 * many far leaves put in their cells; so many guessed ones asked; for so many found out what stands behind is sought.
 */
const LOOKED = 14000, LEAF_LOOK = 9, LEAF_FAR = 8, LEAVES = 512, GUESSES = 32, SOUGHT = 128;
/** A cell is inside a crown if a leaf that was met stands before it, up to CROWN_DEEP cells toward the eye, both along x and along z; where the eye looks CROWN_AHEAD times as far along one as along the other, along that one. */
export const CROWN_DEEP = 3, CROWN_AHEAD = 6;
/** How pixel k of the shot came by its surface: 0 its own ray was asked, 1 it was copied from the grid pixels left and right of it, 2 from those over and under it or from all four. */
function copied(rec, w, h, k) {
    const i = k % w, j = (k - i) / w, a = i & 1; if ((a | (j & 1)) === 0 || i + a >= w || j + (j & 1) >= h) return 0;
    const S = rec.sid, V = rec.over, id = S[k], v = V[k], b = (j & 1) * w;
    if (S[k - a - b] !== id || V[k - a - b] !== v || S[k + a + b] !== id || V[k + a + b] !== v) return 0;
    if (a !== 0 && b !== 0 && (S[k + a - b] !== id || V[k + a - b] !== v || S[k - a + b] !== id || V[k - a + b] !== v)) return 0;
    return b === 0 ? 1 : 2;
}
/** Whether cell `key` is in the table (its place plus 1, else 0). */
function leafAt(L, key) { const keys = L.keys, mask = L.mask; for (let n = Math.imul(key, HASH) >>> L.shift; ; n = (n + 1) & mask) { const v = keys[n]; if (v === 0) return 0; if (v === key + 1) return n + 1; } }
/** Finds the cells of far leaves. Nothing to do without them. @param {any} E startEnlarge's, after holeSteps */
export function* leafSteps(E) {
    const { w, h, frame, o, whole } = E, rec = frame.rec, S = rec.surfaces, wide = (2 * Math.tan((E.header.vfov * Math.PI) / 360)) / E.H, near = E.holes === null ? null : E.holes.near;
    const leafy = S.map((s, n) => whole[n] === FULL && leaves(s.type)); if (!leafy.includes(true)) return;
    const n = w * h, rays = E.small, d = { x: 0, y: 0, z: 1 }, X = Math.floor(o.x) - 512, Y = Math.floor(o.y) - 512, Z = Math.floor(o.z) - 512, from = CROWN_FROM / wide;
    /** by pixel: how far away its far leaf is (0: none), its cell, and the marks of `four` below (made with the first far leaf: most pictures have none) */ /** @type {any} */ let t = null, /** @type {any} */ cell = null, /** @type {any} */ four = null;
    /** Marks the four squares of pixels that pixel k is a corner of. */
    const mark = (/** @type {number} */ k, /** @type {number} */ i, /** @type {number} */ j, /** @type {number} */ v) => { four[k] |= v; if (i > 0) four[k - 1] |= v; if (j > 0) { four[k - w] |= v; if (i > 0) four[k - w - 1] |= v; } };
    /** the pixels of far leaves, and by row of the shot how many (rowParts) */ const far = [], rows = new Uint16Array(h); let seen = 0, looked = 0, had = 0;
    for (let j = 0; j < h; j++) {
        for (let i = 0, k = j * w; i < w; i++, k++) {
            const id = rec.sid[k]; if (!leafy[id] || rec.over[k] !== 0 || (near !== null && near[k] !== 0)) continue;
            seen++; const s = S[id], r = rayInto(rays, i, j, d), a = AN[s.dir], u = (s.plane - o[a]) / r[a], p = Math.round(s.plane); if (!(u >= from && u < FARTHEST)) continue;
            const x = s.dir < 4 ? Math.floor(o.x + r.x * u) : s.dir === 4 ? p - 1 : p, y = s.dir > 1 ? Math.floor(o.y + r.y * u) : s.dir === 0 ? p - 1 : p, z = s.dir < 2 || s.dir > 3 ? Math.floor(o.z + r.z * u) : s.dir === 3 ? p - 1 : p;
            if (t === null) { t = new Float32Array(n); cell = new Int32Array(n); four = new Uint8Array(n); }
            t[k] = u; cell[k] = ((x - X) * 1024 + (y - Y)) * 1024 + (z - Z); mark(k, i, j, 1); far.push(k); rows[j]++;
        }
        looked += w; if (looked + LEAF_LOOK * seen + LEAF_FAR * (far.length - had) >= LOOKED && j < h - 1) { seen = 0; looked = 0; had = far.length; yield; }
    }
    yield;   // (the look through the shot is a step of its own, with or without a far leaf: it ran on into the first row's)
    if (far.length === 0) return;
    let bits = 6; while ((1 << bits) < 2 * far.length) bits++;
    const keys = new Int32Array(1 << bits), pix = new Int32Array(1 << bits), L = { leafy, t, cell, rows, /** by pixel, for it and those to its right and below: 1 one of them met far leaves, 3 and the place of one is another's (swap) */ four, /** by pixel: 0, or one more than the pixel that takes its place */ swap: /** @type {Int32Array | null} */ (null), /** of those, the ones bark took: the trunk's cell there; and farOf's word of it to leafOf (-1: none), with that pixel */ stems: /** @type {Map<number, number> | null} */ (null), stem: -1, bark: 0, keys, pix, mask: (1 << bits) - 1, shift: 32 - bits, X, Y, Z, /** walk's answer, and how far away that is */ key: 0, dir: 0, u: 0, /** leafOf's: how far away the four met leaves, and those four pixels */ far: new Float64Array(6), quad: /** @type {number[] | null} */ (null), /** by surface: the sky, or the haze */ sky: S.map((s) => s.kind < KIND_BLOCK), ...leafFaces(S, leafy, X, Y, Z) };
    const put = (/** @type {number} */ key, /** @type {number} */ k) => { const keys = L.keys; for (let m = Math.imul(key, HASH) >>> L.shift; ; m = (m + 1) & L.mask) { if (keys[m] === 0) { keys[m] = key + 1; L.pix[m] = k; held++; return; } if (keys[m] === key + 1) return; } };
    // first the leaves a ray met, or that stand in a block one met; then the guessed ones
    /** @type {number[]} */ const weak = []; /** the cells in the table */ let held = 0;
    for (let m = 0; m < far.length; m++) {
        if (m % LEAVES === LEAVES - 1) yield; const k = far[m], c = copied(rec, w, h, k);
        if (c !== 0) { const i = k % w, a = i & 1, b = (((k - i) / w) & 1) * w, own = cell[k]; if (cell[k - a - b] !== own && cell[k + a + b] !== own && (a === 0 || b === 0 || (cell[k + a - b] !== own && cell[k - a + b] !== own))) { weak.push(k); continue; } }
        put(cell[k], k);
    }
    if (weak.length === 0) { E.leaves = L; return; }
    yield;
    // a guessed leaf is none if a ray that was asked went on through its cell: one of the eight pixels round it
    /** the cells of guessed leaves that are none */ /** @type {Set<number>} */ const open = new Set(), e = E.e;
    /** Whether a ray that was asked, of a pixel at most `round` beside pixel k, went through cell (x, y, z) and on. */
    const airy = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {number} */ k, /** @type {number} */ round) => {
        const i = k % w, j = (k - i) / w, own = rec.sid[k];
        for (let b = -round; b <= round; b++) for (let a = -round; a <= round; a++) {
            const q = k + b * w + a; if (i + a < 0 || i + a >= w || j + b < 0 || j + b >= h) continue;
            if (round === 1 && t[q] > 0 && rec.sid[q] === own) continue;   // (it stopped on the very face this block would stand behind: most of a flat crown's)
            if (copied(rec, w, h, q) !== 0) continue;
            rayInto(rays, i + a, j + b, e); if (wayIn(o, e, x, y, z, (t[q] > 0 ? t[q] : wayOf(E, q)) + 0.01) >= PROOF) return true;
        }
        return false;
    };
    for (let m = 0; m < weak.length; m++) {
        if (m % GUESSES === GUESSES - 1) yield; const k = weak[m], c = cell[k]; if (leafAt(L, c) === 0 && !open.has(c) && airy((c >>> 20) + X, ((c >>> 10) & 1023) + Y, (c & 1023) + Z, k, 1)) open.add(c);
    }
    if (open.size === 0) { for (const k of weak) put(cell[k], k); E.leaves = L; if (weak.length >= LEAVES) yield; return; }
    yield;
    // a spruce's tier. Its guessed leaves of one layer were one guess: a wide tier where a narrow one stands between two wide ones. So where one of them is none, none of that layer is, and
    // in their place stands the tier a spruce has there: one block narrower all round, about the trunk (which the picture shows elsewhere: without one in sight nothing more is known).
    const swap = new Int32Array(n), gone = new Uint8Array(n), stem = new Int32Array(n), needles = (/** @type {number} */ k) => S[rec.sid[k]].type.includes("spruce");
    /** by pixel of bark its trunk's column; by pixel whose place a pixel of bark took, the trunk's cell on its own ray */ /** @type {Map<number, number>} */ const stemAt = new Map(), stems = new Map();
    /** @type {Map<number, number>} */ const tier = new Map(), seeds = [], many = weak.length >= LEAVES;   // (many: a picture with guesses by the thousand, a far lattice of leaves, takes these rounds in steps too)
    for (let m = 0; m < weak.length; m++) { if (many && m % LEAVES === LEAVES - 1) yield; const k = weak[m]; if (needles(k)) { if (open.has(cell[k])) seeds.push(k); else if (copied(rec, w, h, k) === 2 && leafAt(L, cell[k]) === 0) tier.set(cell[k], k); } }
    /** @type {number[]} */ const more = [];
    if (seeds.length > 0) {
        // the trunks in sight: by column a pixel of its bark, and from which height to which that was met
        /** @type {Map<number, number[]>} */ const trunks = new Map(), bark = S.map((s, m) => whole[m] === FULL && s.type.includes("spruce") && /_(?:log|wood)$/.test(s.type));
        if (bark.includes(true)) for (let j = 0, k = 0, work = 0; j < h; j++) {
            for (let i = 0; i < w; i++, k++) {
                const id = rec.sid[k]; if (!bark[id] || rec.over[k] !== 0) continue; const s = S[id], r = rayInto(rays, i, j, d), u = (s.plane - o[AN[s.dir]]) / r[AN[s.dir]], p = Math.round(s.plane); work += LEAF_LOOK + LEAF_FAR; if (!(u > 0 && u < FARTHEST)) continue;
                const x = s.dir < 4 ? Math.floor(o.x + r.x * u) : s.dir === 4 ? p - 1 : p, y = s.dir > 1 ? Math.floor(o.y + r.y * u) : s.dir === 0 ? p - 1 : p, z = s.dir < 2 || s.dir > 3 ? Math.floor(o.z + r.z * u) : s.dir === 3 ? p - 1 : p, c = (x - X) * 1024 + z - Z, q = trunks.get(c);
                if (q === undefined) trunks.set(c, [k, y, y]); else { if (y < q[1]) q[1] = y; if (y > q[2]) q[2] = y; }
            }
            work += w; if (work >= LOOKED && j < h - 1) { work = 0; yield; }
        }
        yield;
        for (const k of seeds) {
            const c = cell[k], x = c >>> 20, y = ((c >>> 10) & 1023) + Y, z = c & 1023; let at = -1, by = -1, least = STEM + 1;
            for (const [q, v] of trunks) { const far = Math.max(Math.abs((q >>> 10) - x), Math.abs((q & 1023) - z)); if (far < least && y >= v[1] && y <= v[2] + CROWN_HIGH) { least = far; at = q; by = v[0]; } }
            if (at < 0) continue;
            // the layer's guesses round that trunk, and how wide the tiers over and under it are
            const tx = at >>> 10, tz = at & 1023, layer = c - x * 1048576 - z; let wide = least;
            for (let a = -STEM; a <= STEM; a++) for (let b = -STEM; b <= STEM; b++) { const key = layer + (tx + a) * 1048576 + tz + b; if (tier.delete(key)) { open.add(key); const far = Math.max(Math.abs(a), Math.abs(b)); if (far > wide) wide = far; } }
            for (let a = 1 - wide; a < wide; a++) for (let b = 1 - wide; b < wide; b++) {
                if ((a === 0 && b === 0) || (wide > 2 && Math.abs(a) === wide - 1 && Math.abs(b) === wide - 1) || (wide === 2 && a !== 0 && b !== 0)) continue;
                const key = layer + (tx + a) * 1048576 + tz + b; if (leafAt(L, key) === 0 && !open.has(key) && !airy(tx + a + X, y, tz + b + Z, k, STEM)) more.push(key, k);
            }
            stemAt.set(by, at); stem[k] = by + 1; for (const q of weak) if (cell[q] - (cell[q] >>> 20) * 1048576 - (cell[q] & 1023) === layer && Math.max(Math.abs((cell[q] >>> 20) - tx), Math.abs((cell[q] & 1023) - tz)) <= STEM) stem[q] = by + 1;
            yield;
        }
    }
    // what stands behind a leaf that is none: its tree's trunk if its ray goes through that; the leaf the pixel beside it met farther away, else the nearest pixel of its row that looks past it
    let sought = 0;
    for (const k of weak) if (open.has(cell[k])) gone[k] = 1;
    if (many) yield;
    const past = (/** @type {number} */ q, /** @type {number} */ k, /** @type {boolean} */ beside) => {
        if (gone[q] !== 0) return false; if (t[q] > 0) return beside && t[q] > t[k] + BEHIND && leafAt(L, cell[q]) !== 0;
        rayInto(rays, q % w, (q / w) | 0, E.e); return wayOf(E, q) > t[k] + BEHIND;
    };
    for (const k of weak) {
        if (gone[k] === 0) continue; if (++sought % SOUGHT === 0) yield; const i = k % w, j = (k - i) / w; let by = -1;
        if (stem[k] !== 0) { const q = stem[k] - 1, c = stemAt.get(q) ?? 0, key = (c >>> 10) * 1048576 + (cell[k] & 1047552) + (c & 1023); if (wayIn(o, rayInto(rays, i, j, e), (key >>> 20) + X, ((key >>> 10) & 1023) + Y, (key & 1023) + Z, Infinity) >= PROOF) { by = q; stems.set(k, key); } }
        for (let a = 1; a <= LOOK && by < 0; a++) { if (i >= a && past(k - a, k, a === 1)) by = k - a; else if (i + a < w && past(k + a, k, a === 1)) by = k + a; }
        if (by >= 0) { swap[k] = by + 1; mark(k, i, j, 2); } else gone[k] = 0;
    }
    if (many) yield;
    for (const k of weak) if (gone[k] === 0) put(cell[k], k);
    if (more.length > 0) {
        // (the table was made for the leaves that were met: with these it may be too full, so a wider one)
        const all = more.length / 2 + held;
        if (2 * all > keys.length) { let wider = bits; while ((1 << wider) < 2 * all) wider++; L.keys = new Int32Array(1 << wider); L.pix = new Int32Array(1 << wider); L.mask = (1 << wider) - 1; L.shift = 32 - wider; for (let m = 0; m < keys.length; m++) { if (keys[m] !== 0) put(keys[m] - 1, pix[m]); if (many && m % 4096 === 4095) yield; } }
        for (let m = 0; m < more.length; m += 2) put(more[m], more[m + 1]);
    }
    L.swap = swap; L.stems = stems; E.leaves = L; if (many) yield;
}
/** Whether surface `id` is earth, as the hills have it (their table, where there are far hills). */
const earthen = (E, id) => { if (E.hills !== null) return E.hills.earth[id] !== 0; const type = E.frame.rec.surfaces[id].type; return EARTH.test(type) && !BUILT.test(type); };
/** How long ray e from o goes through cell (x, y, z) before it has gone `most` blocks; 0: not at all. (came: how far it had gone when it came in.) */
let came = 0;
function wayIn(o, e, x, y, z, most) {
    let t0 = 0, t1 = most;
    if (e.x !== 0) { const u = (x - o.x) / e.x, v = (x + 1 - o.x) / e.x; if (u < v) { if (u > t0) t0 = u; if (v < t1) t1 = v; } else { if (v > t0) t0 = v; if (u < t1) t1 = u; } } else if (o.x < x || o.x > x + 1) return 0;
    if (e.y !== 0) { const u = (y - o.y) / e.y, v = (y + 1 - o.y) / e.y; if (u < v) { if (u > t0) t0 = u; if (v < t1) t1 = v; } else { if (v > t0) t0 = v; if (u < t1) t1 = u; } } else if (o.y < y || o.y > y + 1) return 0;
    if (e.z !== 0) { const u = (z - o.z) / e.z, v = (z + 1 - o.z) / e.z; if (u < v) { if (u > t0) t0 = u; if (v < t1) t1 = v; } else { if (v > t0) t0 = v; if (u < t1) t1 = u; } } else if (o.z < z || o.z > z + 1) return 0;
    came = t0; return t1 > t0 ? t1 - t0 : 0;
}
/** The shot's own faces of leaves by material, side and plane (counted from the cells' corner), and by surface its material. */
function leafFaces(S, leafy, X, Y, Z) {
    const made = new Map(), like = [], of = new Uint16Array(S.length), names = new Map();
    for (let n = 0; n < S.length; n++) {
        if (!leafy[n]) continue; const s = S[n], q = s.tint ? `${s.type} ${s.tint}` : s.type; let m = names.get(q); if (m === undefined) { names.set(q, m = like.length); like.push(s); }
        of[n] = m; const at = Math.round(s.plane) - (s.dir < 2 ? Y : s.dir < 4 ? Z : X), k = faceKey(m, s.dir, at); if (at >= 0 && at < 2048 && !made.has(k)) made.set(k, n);
    }
    return { made, like, of };
}
/**
 * The far leaves a finer ray meets: first by the squares of the four pixels round it, and where those tell nothing, by a walk through the cells from NEARER blocks before the nearest of them to WALK
 * behind the farthest (lo, hi: of those whose place another pixel took), but no farther than `until` or than another thing's square. @returns {number} the pixel of the capture it takes its record from
 * (E.face.sid: the side of the block it sees instead of that pixel's), -1: no leaf on its way
 */
function leafOf(E, L, near, other, d, lo, hi, until) {
    const T = L.t, rec = E.frame.rec, S = rec.sid, stem = L.stem; E.face.sid = -1; L.stem = -1; L.quad = other; if (T[near] === 0) { const id = front(rec, near); if (rec.surfaces[id].kind >= KIND_BLOCK && !E.whole[id]) return -1; }   // (a plant, a fence: the nearest pixel tells)
    let best = until, at = -1, stop = until, by = -1, sky = -1, all = true, blue = false;
    for (let n = 0; n < 4; n++) {
        const k = other[n];
        if (T[k] > 0) { const m = meets(E, S[k], k, d); if (m > 0 && m < best - 1e-6) { best = m; at = k; } continue; }
        const id = rec.over[k] === 0 ? S[k] : front(rec, k); all = false;
        if (L.sky[id]) { if (sky < 0) sky = k; if (E.sky[id]) blue = true; } else if (E.whole[id]) { const m = meets(E, id, k, d); if (m > 0 && m < stop - 1e-6) { stop = m; by = k; } }
    }
    if (at >= 0 && best < stop + 1e-6) return at;
    // by the cells, round every distance at which one of the four met leaves: between two crowns one behind the other nothing is walked
    const D = L.far; let count = 0, slot = -1; if (hi > 0) { D[0] = lo; count = 1; if (hi > lo) { D[1] = hi; count = 2; } }
    for (let n = 0; n < 4; n++) { const u = T[other[n]]; if (u > 0) { let m = count++; while (m > 0 && D[m - 1] > u) { D[m] = D[m - 1]; m--; } D[m] = u; } }
    for (let n = 0; n < count && slot < 0; ) {
        let from = D[n] - NEARER, to = D[n++] + WALK; while (n < count && D[n] - NEARER <= to) to = D[n++] + WALK;
        if (stop < to) { to = stop; n = count; } if (from < to) slot = walk(E, L, d, from < 0 ? 0 : from, to);
    }
    if (stem >= 0) {   // the trunk of a spruce whose tier the shot guessed: bare where the walk finds no leaf before it
        const o = E.o; if (wayIn(o, d, (stem >>> 20) + L.X, ((stem >>> 10) & 1023) + L.Y, (stem & 1023) + L.Z, stop) >= PROOF && (slot < 0 || came < L.u)) return L.bark;
    }
    if (slot < 0) {
        if (stop < Infinity) return by >= 0 && !wet(rec, by) ? by : -1;   // another thing's square (or a hill: -1)
        // no leaf on its way. The true sky wins, as it does by the squares everywhere. The haze wins over a crown alone: another thing that the nearest pixel met (a roof, a wall, a trunk) keeps
        // the pixel, as it does without the tree, or a roof's corner beside a crown has a notch and a trunk is cut from its crown. Earth does not keep it: beside a crown a hill's top line is
        // nearer the game cut by the squares (trees-far).
        if (sky >= 0 && !blue && T[near] === 0) { const id = front(rec, near); if (E.whole[id] && !earthen(E, id) && !wet(rec, near) && missOf(E, id, near, d) <= EDGE_ON) return near; }
        if (sky >= 0) return slipped(E, sky) ? -1 : sky;   // what stands behind the crown
        return all && missOf(E, S[near], near, d) <= EDGE_ON ? near : -1;   // between the cells of a crown: the nearest pixel, as the squares have it
    }
    // whose record: of the four the one that met this very side, else one that met the block, else the pixel that did
    const key = L.key, dir = L.dir; let k = -1; for (let n = 0; n < 4; n++) { const m = other[n]; if (T[m] > 0 && L.cell[m] === key) { if (rec.surfaces[S[m]].dir === dir) return m; if (k < 0) k = m; } }
    if (k < 0) k = L.pix[slot];
    const s = rec.surfaces[S[k]]; if (s.dir === dir) return k;
    E.face.sid = leafSide(E, L, L.of[S[k]], dir, dir < 2 ? ((key >>> 10) & 1023) + (dir === 0 ? 1 : 0) : dir < 4 ? (key & 1023) + (dir === 3 ? 1 : 0) : (key >>> 20) + (dir === 4 ? 1 : 0)); E.face.shade = 0;
    return E.face.sid < 0 ? -1 : k;
}
/** Walks ray d through the cells of far leaves, from..to blocks away. @returns {number} the place in the table of the first one it meets (L.key: its cell, L.dir: the side it comes in by), -1: none */
function walk(E, L, d, from, to) {
    const o = E.o, px = o.x + d.x * from, py = o.y + d.y * from, pz = o.z + d.z * from, x = Math.floor(px), y = Math.floor(py), z = Math.floor(pz), keys = L.keys, mask = L.mask, shift = L.shift;
    const ax = d.x === 0 ? 0 : Math.abs(1 / d.x), ay = d.y === 0 ? 0 : Math.abs(1 / d.y), az = d.z === 0 ? 0 : Math.abs(1 / d.z), kx = d.x > 0 ? 1048576 : -1048576, ky = d.y > 0 ? 1024 : -1024, kz = d.z > 0 ? 1 : -1;
    let tx = d.x === 0 ? Infinity : from + (d.x > 0 ? x + 1 - px : px - x) * ax, ty = d.y === 0 ? Infinity : from + (d.y > 0 ? y + 1 - py : py - y) * ay, tz = d.z === 0 ? Infinity : from + (d.z > 0 ? z + 1 - pz : pz - z) * az;
    let key = ((x - L.X) * 1024 + (y - L.Y)) * 1024 + (z - L.Z), u = from, dir = 0;
    for (;;) {
        if (tx <= ty && tx <= tz) { u = tx; tx += ax; key += kx; dir = kx > 0 ? 5 : 4; } else if (ty <= tz) { u = ty; ty += ay; key += ky; dir = ky > 0 ? 1 : 0; } else { u = tz; tz += az; key += kz; dir = kz > 0 ? 2 : 3; }
        if (!(u < to)) return -1;
        for (let n = Math.imul(key, HASH) >>> shift; ; n = (n + 1) & mask) {
            const v = keys[n]; if (v === 0) break;
            if (v === key + 1) { L.key = key; L.dir = dir; L.u = u; return n; }
        }
        // from below or from above into a cell no ray met: a layer goes on behind its rim (as air.js `within` has it for the shade)
        if (dir < 2) {
            let a = 0, b = 0; const x = d.x < 0 ? -d.x : d.x, z = d.z < 0 ? -d.z : d.z;
            if (!(x * CROWN_AHEAD < z)) { for (let n = 1; n <= CROWN_DEEP && a === 0; n++) a = leafAt(L, key - n * kx); if (a === 0) continue; }
            if (!(z * CROWN_AHEAD < x)) { for (let n = 1; n <= CROWN_DEEP && b === 0; n++) b = leafAt(L, key - n * kz); if (b === 0) continue; }
            if (thru(E, L, key)) continue;   // (the ground or the sky behind a crown's far rim, seen by the ray beside this one)
            L.key = key; L.dir = dir; L.u = u; return (a || b) - 1;
        }
    }
}
/** Whether one of the four rays round the finer pixel (L.quad; one that was asked) went on through cell `key`: then no leaf stands there, whatever stands before it in its layer. */
function thru(E, L, key) {
    const o = E.o, w = E.w, rec = E.frame.rec, four = L.quad, x = (key >>> 20) + L.X, y = ((key >>> 10) & 1023) + L.Y, z = (key & 1023) + L.Z;
    for (let n = 0; n < 4; n++) { const k = four[n]; if (copied(rec, w, E.h, k) === 0 && wayIn(o, rayInto(E.small, k % w, (k / w) | 0, E.e), x, y, z, wayOf(E, k) + 0.01) >= PROOF) return true; }
    return false;
}
/** The surface of leaves m on a side, `at` from the cells' corner. */
function leafSide(E, L, m, dir, at) {
    const k = faceKey(m, dir, at); let n = L.made.get(k);
    if (n === undefined) { const S = E.out.rec.surfaces; n = S.length; if (n > 65535) return -1; S.push({ ...L.like[m], dir, plane: at + (dir < 2 ? L.Y : dir < 4 ? L.Z : L.X), fc: dir === 0 ? 0 : dir === 1 ? 3 : dir < 4 ? 1 : 2 }); L.made.set(k, n); }
    return n;
}
/**
 * Into how many steps a row of the finer picture is cut (rowParts). A pixel beside a far leaf asks leafOf, often hillOf before it, and a walk through the cells costs as much as two squares: such a row was
 * up to a half longer than any row before (0.72 ms against 0.51 in the woods of water-low, node --jitless), and the longest step of a development with it. Measured over ten of the 22 poses, the far leaves
 * in the two rows of the shot round a row (r) make it longer by up to what CROWN_WORK times the root of r more pixels would (r 8: 0.06 ms, 20: 0.11, 80: 0.21, 160: 0.25: single far leaves cost most
 * each); a step holds ROW_MOST pixels, a row of 240 and no more. So at 240 wide every row beside a far leaf is two steps, a negative's row of 160 from 106 far leaves on.
 */
const ROW_MOST = 242, CROWN_WORK = 1 / 20;
/** @param {any} E startEnlarge's, after leafSteps @param {number} J a row of the finer picture @returns {number} how many calls of enlargeRows it is to be, each with its share of the columns (rowSteps) */
export function rowParts(E, J) {
    const L = E.leaves; if (L === null) return 1; const lo = E.lines.lo[J], hi = E.lines.hi[J], r = L.rows[lo] + (hi !== lo ? L.rows[hi] : 0);
    return r === 0 ? 1 : Math.ceil((E.W * (1 + Math.sqrt(r) * CROWN_WORK)) / ROW_MOST);
}
/** The finer picture, a step a row; a row beside far crowns a step a part (rowParts). @param {any} E startEnlarge's, after holeSteps, hillSteps and leafSteps */
export function* rowSteps(E) {
    const { W, H } = E;
    for (let J = 0; J < H; J++) for (let n = rowParts(E, J), p = 0; p < n; p++) { enlargeRows(E, J, J + 1, Math.floor((p * W) / n), Math.floor(((p + 1) * W) / n)); yield; }
}
/** Rows y0 up to y1 of the finer picture; x0, x1: of each only these columns (the others in calls of their own). */
export function enlargeRows(E, y0, y1, x0 = 0, x1 = E.W) {
    while (E.made < 5) moreTables(E);
    const { W, H, w, frame, out, edge, cols, lines, alike } = E, rec = frame.rec, R = out.rec, near = E.holes === null ? null : E.holes.near, face = E.hills === null && E.leaves === null ? null : E.face;
    for (let J = y0; J < y1; J++) for (let I = x0, a = lines.lo[J] * w, b = lines.near[J] * w; I < x1; I++) {
        const K = J * W + I; let k = alike[a + cols.lo[I]] === 1 ? b + cols.near[I] : sourceOf(E, I, J, K);   // (within one face, as most are, there is nothing to ask)
        if (near !== null && (near[k] & HOLES) !== 0) { k = through(E, k, I, J); if (E.holes.open) edge[K] = HOLE; }
        out.words[K] = frame.words[k]; R.sid[K] = rec.sid[k]; R.over[K] = rec.over[k]; R.light[K] = rec.light[k]; if (R.extra) R.extra[K] = rec.extra[k];
        if (face !== null && face.sid >= 0) { R.sid[K] = face.sid; R.light[K] = (rec.light[k] & 255) | (face.shade << 8); face.sid = -1; continue; }   // a side no ray met (hillOf, leafOf)
        if (edge[K] !== 0 || cols.lo[I] === cols.hi[I] || lines.lo[J] === lines.hi[J] || I === 0 || J === 0) R.ends[K] = endsOf(E, k, I, J);
    }
}
/** All at once. @returns {{ frame: any, header: any, edge: Uint8Array, ground: any }} the record at W x H; ground: for preparePicture's opt */
export function enlarge(frame, header, W, H) { const E = startEnlarge(frame, header, W, H); for (const _ of holeSteps(E)); for (const _ of hillSteps(E)); for (const _ of leafSteps(E)); enlargeRows(E, 0, H); return { frame: E.out, header: E.header, edge: E.edge, ground: frameGround(frame, header) }; }
