// A picture finer than its capture, without a ray more. The record says of every pixel which plane it sees, so a finer pixel in the middle of a face needs
// nothing new: pose, its own ray and the plane give its point. Only at an edge it has to be decided which of the neighbours' faces it belongs to. That is
// geometry too: a full block's face is a unit square whose place is known, so the finer ray is tried against the squares its four neighbours saw, and the
// nearest one it meets wins. Edges of blocks come out where the game has them, to the finer pixel; a thing no ray of the capture met stays missing.
// Faces that are not whole squares (slabs, stairs, fences, plants, mobs) go to the nearest pixel of the capture.
import { basisFromRotation, rayCamera, rayDir } from "../raymath.js";
import { frameGround, raysOf, rayInto } from "./picture.js";

const KIND_SKY = 0, KIND_BLOCK = 2, PART = /slab|stairs|fence|wall|pane|bars|door|carpet|snow_layer|torch|lantern|sign|bed$|chest|path|farmland|cactus|cake|lectern|bell|chain|anvil|hopper|campfire|candle|rail|button|lever|plate|pot$|head$|skull|amethyst|coral|egg|azalea$/;
/** By surface: whether it is a full block's face. A name is tried once per type: a frame has hundreds of surfaces and dozens of types. */
function wholes(surfaces) {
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
        known: new Uint8Array(w * h), /* a pixel and those to its right and below: 1 all alike, 2 not */ alike: new Uint8Array(w * h), ca: null, cb: null, edge: new Uint8Array(N), beside: rec.surfaces.map(cornered),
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
        case 3: E.ca = new Int32Array(w * h); E.cb = new Int32Array(w * h); out.rec.ends = new Uint8Array(N); break;
    }
    return E.made < 4;
}
/** The surface in front at a pixel of the capture: water or glass before what is behind it. */
function front(rec, k) { const v = rec.over[k]; if (v !== 0) { const ov = rec.overs[v]; return ov.water || ov.glass || rec.sid[k]; } return rec.sid[k]; }
/** The distance at which ray d meets the very square pixel k of the capture saw, or 0. */
function meets(E, id, k, d) {
    const s = E.frame.rec.surfaces[id], a = A0[s.dir], b = A1[s.dir], n = AN[s.dir], o = E.o;
    if (E.known[k] === 0) { const e = rayDir(E.small, k % E.w, (k / E.w) | 0), t = (s.plane - o[n]) / e[n]; E.ca[k] = Math.floor(o[a] + e[a] * t); E.cb[k] = Math.floor(o[b] + e[b] * t); E.known[k] = 1; }
    const t = (s.plane - o[n]) / d[n]; if (!(t > 0)) return 0;
    return Math.floor(o[a] + d[a] * t) === E.ca[k] && Math.floor(o[b] + d[b] * t) === E.cb[k] ? t : 0;
}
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
    // edge: 1 the squares tell, 2 they do not (a shape that is no whole square beside it, or no square met): there a ray of its own would tell (fine.js)
    const d = rayInto(E.rays, I, J, E.d), other = near === a ? [a, b, c, e] : near === b ? [b, a, e, c] : near === c ? [c, e, a, b] : [e, c, b, a]; let best = 0, at = -1, sky = -1, unsure = false;
    for (let n = 0; n < 4; n++) {
        const k = other[n], id = front(rec, k);
        if (E.sky[id]) { if (sky < 0) sky = k; continue; }
        if (!E.whole[id]) { unsure = true; continue; }
        const t = meets(E, id, k, d); if (t > 0 && (at < 0 || t < best - 1e-6)) { best = t; at = k; }
    }
    E.edge[K] = unsure || at < 0 ? 2 : 1;
    const id = front(rec, near); if (!E.sky[id] && !E.whole[id]) return near;
    if (at >= 0) return at; if (sky >= 0) return sky;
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
export function enlargeRows(E, y0, y1) {
    while (E.made < 4) moreTables(E);
    const { W, H, frame, out, edge, cols, lines } = E, rec = frame.rec, R = out.rec;
    for (let J = y0; J < y1; J++) for (let I = 0; I < W; I++) {
        const K = J * W + I, k = sourceOf(E, I, J, K);
        out.words[K] = frame.words[k]; R.sid[K] = rec.sid[k]; R.over[K] = rec.over[k]; R.light[K] = rec.light[k]; if (R.extra) R.extra[K] = rec.extra[k];
        if (edge[K] !== 0 || cols.lo[I] === cols.hi[I] || lines.lo[J] === lines.hi[J] || I === 0 || J === 0) R.ends[K] = endsOf(E, k, I, J);
    }
}
/** All at once. @returns {{ frame: any, header: any, edge: Uint8Array, ground: any }} the record at W x H; ground: for preparePicture's opt */
export function enlarge(frame, header, W, H) { const E = startEnlarge(frame, header, W, H); enlargeRows(E, 0, H); return { frame: E.out, header: E.header, edge: E.edge, ground: frameGround(frame, header) }; }
