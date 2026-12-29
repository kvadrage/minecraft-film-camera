// A picture finer than its capture, without a ray more. The record says of every pixel which plane it sees, so a finer pixel in the middle of a face needs
// nothing new: pose, its own ray and the plane give its point. Only at an edge it has to be decided which of the neighbours' faces it belongs to. That is
// geometry too: a full block's face is a unit square whose place is known, so the finer ray is tried against the squares its four neighbours saw, and the
// nearest one it meets wins. Edges of blocks come out where the game has them, to the finer pixel; a thing no ray of the capture met stays missing.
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
        known: new Uint8Array(w * h), /* a pixel and those to its right and below: 1 all alike, 2 not, 3 not, and there is a far hill's side but no far top (hillOf) */ alike: new Uint8Array(w * h), ca: null, cb: null, /* the same of the beds under water */ da: null, db: null, dug: null, /* holes in leaves (holeSteps); null: none in this frame */ holes: null, /* the earth of far hills (hillSteps); null: none */ hills: null, edge: new Uint8Array(N), beside: rec.surfaces.map(cornered),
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
    const { w, cols, lines, alike } = E, i0 = cols.lo[I], j0 = lines.lo[J] * w, a = j0 + i0, i1 = cols.hi[I], j1 = lines.hi[J] * w, near = lines.near[J] * w + cols.near[I]; let q = alike[a];
    if (q === 1) return near;
    const b = j0 + i1, c = j1 + i0, e = j1 + i1, rec = E.frame.rec;
    if (q === 0) {
        const S = rec.sid, V = rec.over, G = rec.light, X = rec.extra, s = S[a], v = V[a], g = G[a], x = X ? X[a] : 0;
        q = s === S[b] && s === S[c] && s === S[e] && v === V[b] && v === V[c] && v === V[e] && g === G[b] && g === G[c] && g === G[e] && (!X || (x === X[b] && x === X[c] && x === X[e])) ? 1 : 2;
        if (q === 2 && E.hills !== null) { const T = E.hills.t, t = T[a], u = T[b], m = T[c], n = T[e]; if ((t > 0 || u > 0 || m > 0 || n > 0) && t >= 0 && u >= 0 && m >= 0 && n >= 0) q = 3; }
        alike[a] = q; if (q === 1) return near;
    }
    // all four see through one water: its surface decides nothing, only the beds do
    const v = rec.over[a], sea = v !== 0 && v === rec.over[b] && v === rec.over[c] && v === rec.over[e] && wet(rec, a);
    if (sea && rec.sid[a] === rec.sid[b] && rec.sid[a] === rec.sid[c] && rec.sid[a] === rec.sid[e]) { E.edge[K] = 1; return near; }
    // edge: 1 the squares tell, 2 they do not (a shape that is no whole square beside it, or no square met). Nothing tells 1 from 2 any more: asked is only whether it is 0 (endsOf, which has no
    // say under water) or HOLE
    const d = rayInto(E.rays, I, J, E.d), other = near === a ? [a, b, c, e] : near === b ? [b, a, e, c] : near === c ? [c, e, a, b] : [e, c, b, a]; let best = 0, at = -1, sky = -1, unsure = false;
    if (sea) { E.edge[K] = 1; return bedOf(E, near, other, d); }
    if (q === 3) { const k = hillOf(E, E.hills, near, other, d); if (k >= 0) { E.edge[K] = 1; return k; } }
    const S = rec.sid, V = rec.over, sky0 = E.sky, whole = E.whole;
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
    E.hills = { earth, wide, t, at, y, lo, hi, green, under, X, Z, floor, /** faces by material (a surface of it: like), side and plane: the shot's own, and those no ray met */ ...faces, /** the face found last: its surface (-1: the source's own) and its corners' shade */ sid: -1, shade: 0 };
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
/** Walks ray d through the columns near what the four pixels round a finer one met. @returns {number} the pixel of the capture it takes its record from (q.sid, q.shade: what it sees instead of that pixel's face), -1: no earth on its way, or something else stands before it */
function hillOf(E, q, near, other, d) {
    const { t: T, at, y, lo, hi, under, wide } = q, o = E.o, rec = E.frame.rec; q.sid = -1; if (T[near] === 0) { const id = front(rec, near); if (!E.sky[id] && !E.whole[id]) return -1; }   // (a plant, a fence: the nearest pixel tells)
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
    // whose record: of the pixels round it that met earth the one with the nearest block, in height above all
    let k = -1, least = 1e9; for (let n = 0; n < 4; n++) { const m = other[n]; if (T[m] === 0) continue; const h = y[m] - v, e = (h < 0 ? -2 * h : 2 * h) + (at[m] === c ? 0 : 1); if (e < least) { least = e; k = m; } }
    const id = rec.sid[k], s = rec.surfaces[id], own = q.earth[id];
    // grass is on a column's uppermost block. And where the guess under it is met behind a column that no ray saw, that one is a lower step of the hill: it has grass too, not a strip of bare dirt
    const grass = q.green[c] === 1 && (v === hi[c] - 1 || (dir > 1 && v === lo[c] && under[c] === 0 && hi[c + BEFORE[dir]] === 0)), kind = own === 3 ? 3 : grass ? 1 : 2;
    if (dir === 0 && kind !== 1 && s.dir !== 0) dir = s.dir;   // no one knows the top of this column: its side goes on
    if (at[k] === c && y[k] === v && s.dir === dir) return k;
    const X = Math.floor(c / SIDE), Z = c % SIDE; q.sid = madeOf(E, q, kind === own ? q.of[id] : kind === 1 ? q.grass : q.dirt, dir, dir === 0 ? v + 1 : dir === 1 ? v : dir === 2 ? Z : dir === 3 ? Z + 1 : dir === 4 ? X + 1 : X); q.shade = 0;
    if (dir > 1) { const f = c + BEFORE[dir], l = f - RIGHT[dir], g = f + RIGHT[dir], foot = v > lo[f] && v <= hi[f] ? 2 : 0, L = v < hi[l] && v >= lo[l], G = v < hi[g] && v >= lo[g]; q.shade = (L ? 2 + foot / 2 : foot) | ((G ? 2 + foot / 2 : foot) << 2) | ((L ? 1 : 0) << 4) | ((G ? 1 : 0) << 6); }   // (corner_light.js roughly)
    return k;
}
export function enlargeRows(E, y0, y1) {
    while (E.made < 5) moreTables(E);
    const { W, H, w, frame, out, edge, cols, lines, hills, alike } = E, rec = frame.rec, R = out.rec, near = E.holes === null ? null : E.holes.near;
    for (let J = y0; J < y1; J++) for (let I = 0, a = lines.lo[J] * w, b = lines.near[J] * w; I < W; I++) {
        const K = J * W + I; let k = alike[a + cols.lo[I]] === 1 ? b + cols.near[I] : sourceOf(E, I, J, K);   // (within one face, as most are, there is nothing to ask)
        if (near !== null && (near[k] & HOLES) !== 0) { k = through(E, k, I, J); if (E.holes.open) edge[K] = HOLE; }
        out.words[K] = frame.words[k]; R.sid[K] = rec.sid[k]; R.over[K] = rec.over[k]; R.light[K] = rec.light[k]; if (R.extra) R.extra[K] = rec.extra[k];
        if (hills !== null && hills.sid >= 0) { R.sid[K] = hills.sid; R.light[K] = (rec.light[k] & 255) | (hills.shade << 8); hills.sid = -1; continue; }
        if (edge[K] !== 0 || cols.lo[I] === cols.hi[I] || lines.lo[J] === lines.hi[J] || I === 0 || J === 0) R.ends[K] = endsOf(E, k, I, J);
    }
}
/** All at once. @returns {{ frame: any, header: any, edge: Uint8Array, ground: any }} the record at W x H; ground: for preparePicture's opt */
export function enlarge(frame, header, W, H) { const E = startEnlarge(frame, header, W, H); for (const _ of holeSteps(E)); for (const _ of hillSteps(E)); enlargeRows(E, 0, H); return { frame: E.out, header: E.header, edge: E.edge, ground: frameGround(frame, header) }; }
