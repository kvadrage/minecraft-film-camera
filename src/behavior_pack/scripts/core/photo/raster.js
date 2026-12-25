// A very small renderer for the development of a photo: flat pictures ("quads") in the world, seen from the photo's pose, against the depth of what the
// rays found. It draws what a ray cannot tell (a blade of grass, a fence rail, a cow's eye) at every pixel exactly, whatever pixels the capture sampled.
// Pure, deterministic, no Minecraft imports.
//
// A pixel's ray is v = f + r sx + u sy (not of unit length); a point on it is eye + v s, so s is the depth along the view axis and every quantity below is
// linear in the pixel's column and row: a quad costs one division a pixel.
import { depthDistance, depthOf, KIND_BLOCK } from "../pixel.js";
import { PHOTO_WATER } from "./looks.js";
import { DIR_NORMAL, planeOf } from "./surface.js";

/** Numbers per texel of a picture's level: red, green, blue (0..1, already times the cover), cover 0..1, the share that takes the biome's tint. */
const CH = 5;
const FAR = 1e9;
/** The most pixels one step draws, and how many of them a pixel of drawFine counts for. */
const BAND = 1200, FINE_COST = 5;

/** The canvas over one photo. @param {{ w: number, h: number, words: Uint32Array, rec: any, eye: {x: number, y: number, z: number}, pix: number, ctx: any }} P */
export function createCanvas(P) {
    const { w, h } = P, c = P.ctx.cam, n = w * h, kx = (2 * c.th) / w, ky = (-2 * c.tv) / h, x0 = c.th * (1 / w - 1), y0 = c.tv * (1 - 1 / h);
    return {
        P, w, h, n, pix: P.pix, ex: P.eye.x, ey: P.eye.y, ez: P.eye.z, f: c.f, r: c.r, u: c.u, tv: c.tv, th: c.th,
        // v of pixel (0, 0) and its change per column and per row
        vx: c.f.x + c.r.x * x0 + c.u.x * y0, vy: c.f.y + c.r.y * x0 + c.u.y * y0, vz: c.f.z + c.r.z * x0 + c.u.z * y0,
        ix: c.r.x * kx, iy: c.r.y * kx, iz: c.r.z * kx, jx: c.u.x * ky, jy: c.u.y * ky, jz: c.u.z * ky,
        /** the depth of what the rays found; 0: not worked out yet */ back: null,
        /** what is drawn: cover, colour times cover, depth, the owner's number */ A: null, R: null, G: null, B: null, Z: null, own: null,
        /** a shadow's strength 0..1 */ shade: null,
        /** the pixels drawn on, in order */ touched: [],
        /** quads and bands of large ones that wait for a step of their own */ pending: [], pendingAt: 0, /** pixels drawn on in this step, a fine one as FINE_COST */ load: 0,
    };
}
const TABLES = ["back", "A", "R", "G", "B", "Z", "own"];
/** Makes the canvas's next table: all seven in one step, a megabyte, took the server up to 12 ms. @returns {boolean} whether there are more to make */
export function moreCanvas(C) { const k = TABLES.find((q) => C[q] === null); if (k !== undefined) C[k] = k === "own" ? new Uint16Array(C.n) : new Float32Array(C.n); return C.own === null; }

/** The depth of what lies behind pixel k: the water's surface or the block; sky and haze: far away. Glass is seen through; what is in the water: hiddenThere. */
export function backDepth(C, k) {
    const P = C.P, rec = P.rec, over = rec.over[k], i = k % C.w, j = (k - i) / C.w;
    let s = rec.surfaces[rec.sid[k]];
    if (over !== 0 && rec.overs[over].water !== 0) s = rec.surfaces[rec.overs[over].water];
    let z = FAR;
    if (s.kind >= KIND_BLOCK) {
        const x = C.vx + i * C.ix + j * C.jx, y = C.vy + i * C.iy + j * C.jy, q = C.vz + i * C.iz + j * C.jz, dir = s.dir;
        const den = dir < 2 ? y : dir < 4 ? q : dir < 6 ? x : dir === 6 ? x + q : x - q;
        z = den === 0 ? -1 : (s.plane - (dir < 2 ? C.ey : dir < 4 ? C.ez : dir < 6 ? C.ex : dir === 6 ? C.ex + C.ez : C.ex - C.ez)) / den;
        // a copied pixel at an edge can miss its plane: its word still knows about how far it is
        if (!(z > 0 && z < 1000)) z = depthDistance(depthOf(P.words[k])) / Math.sqrt(x * x + y * y + q * q);
    }
    return (C.back[k] = z);
}
/** The depth of a surface under pixel k (the glass in front of it). */
export function surfaceDepth(C, s, k) {
    const i = k % C.w, j = (k - i) / C.w, x = C.vx + i * C.ix + j * C.jx, y = C.vy + i * C.iy + j * C.jy, q = C.vz + i * C.iz + j * C.jz, m = DIR_NORMAL[s.dir];
    const den = s.dir < 6 ? m[0] * m[0] * x + m[1] * m[1] * y + m[2] * m[2] * q : s.dir === 6 ? x + q : x - q;
    return den === 0 ? FAR : (s.plane - planeOf(s.dir, C.ex, C.ey, C.ez)) / den;
}

/** The length of pixel k's v: a depth times it is a distance. */
export function rayLength(C, k) { const i = k % C.w, j = (k - i) / C.w, x = C.vx + i * C.ix + j * C.jx, y = C.vy + i * C.iy + j * C.jy, q = C.vz + i * C.iz + j * C.jz; return Math.sqrt(x * x + y * y + q * q); }
/** Whether what is drawn at pixel k lies in the water behind its surface (whose depth is back[k]), not before it. */
export const sunk = (C, k) => { const n = C.P.rec.over[k]; return n !== 0 && C.P.rec.overs[n].water !== 0 && C.Z[k] > C.back[k]; };
/** The depth down to which a thing in the water shows at pixel k, whose water begins at the depth zb: the bed's; where none was found, as far as the capture looked for one. */
function bedDepth(C, k, zb) {
    const P = C.P, s = P.rec.surfaces[P.rec.sid[k]]; if (s.kind < KIND_BLOCK) return zb + PHOTO_WATER / rayLength(C, k);
    const z = surfaceDepth(C, s, k); return z > 0 && z < 1000 ? z : depthDistance(depthOf(P.words[k])) / rayLength(C, k);
}
/**
 * Whether a thing at the depth s is hidden at a pixel with glass or water in front. Water is seen through as glass is, down to the bed; but only what is in it
 * is painted through it (compose.js), so what is drawn before the water hides it. P.deep: the most water, in blocks along the ray, a thing shows through at all.
 */
function hiddenThere(C, k, s, zb, bias) {
    if (C.P.rec.overs[C.P.rec.over[k]].water === 0) return s > zb * bias;
    return s > zb && (s > bedDepth(C, k, zb) * bias || C.own[k] !== 0 && C.Z[k] <= zb || C.P.deep !== Infinity && (s - zb) * rayLength(C, k) > C.P.deep);
}

/** The level of a picture whose texels are about as large as a pixel `per` texels wide. */
const levelFor = (per, levels) => { let l = 0; while (per > 1.45 && l < levels - 1) { per /= 2; l++; } return l; };

/**
 * Draws a picture on the parallelogram with the corner q (from the eye), the edges a (the picture's width) and b (its height, from below upwards).
 * @param {any} C @param {any} tex bake()'s @param {number} per texels per pixel there (the level) @param {number} k0 brightness of the face
 * @param {readonly number[] | null} tint times the plains' tint, for the texels that take it @param {number} owner 1..65535 @param {number} bias above 1: may win against a surface in its own plane
 * @param {number} [from] the first and @param {number} [to] the last row of a band; without them the first band is drawn and the others wait in C.pending
 */
export function drawQuad(C, qx, qy, qz, ax, ay, az, bx, by, bz, tex, per, k0, tint, owner, bias, from = 0, to = -1) {
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx, qn = qx * nx + qy * ny + qz * nz;
    if (qn === 0) return;
    // numerators of the place along a and along b, and the common denominator; all times the sign that makes the depth positive
    let ux = by * qz - bz * qy, uy = bz * qx - bx * qz, uz = bx * qy - by * qx, wx = qy * az - qz * ay, wy = qz * ax - qx * az, wz = qx * ay - qy * ax;
    if (qn < 0) { qn = -qn; nx = -nx; ny = -ny; nz = -nz; ux = -ux; uy = -uy; uz = -uz; wx = -wx; wy = -wy; wz = -wz; }
    // the rows it can reach
    const { w, h, f, u, r, tv, th } = C, fine = tex.fine === true;
    let lo = Infinity, hi = -Infinity, le = Infinity, ri = -Infinity, all = false;
    for (let c = 0; c < 4; c++) {
        const e = c & 1, g = c >> 1, x = qx + e * ax + g * bx, y = qy + e * ay + g * by, z = qz + e * az + g * bz, d = x * f.x + y * f.y + z * f.z;
        if (d < 0.02) { all = true; break; }
        const sy = (x * u.x + y * u.y + z * u.z) / d, sx = (x * r.x + y * r.y + z * r.z) / d;
        if (sy < lo) lo = sy; if (sy > hi) hi = sy; if (sx < le) le = sx; if (sx > ri) ri = sx;
    }
    let j0 = 0, j1 = h - 1;
    if (!all) {
        if (le > th || ri < -th || lo > tv || hi < -tv) return;
        j0 = Math.max(0, Math.ceil((1 - hi / tv) * h / 2 - 0.5)); j1 = Math.min(h - 1, Math.floor((1 - lo / tv) * h / 2 - 0.5));
        if (fine) { if (j0 > 0) j0--; if (j1 < h - 1) j1++; }   // a row it covers in part
        if (j0 > j1) return;
    }
    if (to >= 0) { if (from > j0) j0 = from; if (to < j1) j1 = to; }
    else {   // a large one is drawn a band at a time: the rest waits for the next steps
        const cols = all ? w : Math.max(1, Math.min(w, ((Math.min(ri, th) - Math.max(le, -th)) / th) * w / 2 + 1)), cost = fine ? FINE_COST * cols : cols, band = Math.max(1, Math.floor(BAND / cost));
        const first = cost * Math.min(band, j1 - j0 + 1), waits = C.load > 0 && C.load + first > BAND;   // a cell of several quads: the next one may have to wait whole
        for (let j = waits ? j0 : j0 + band; j <= j1; j += band) C.pending.push([qx, qy, qz, ax, ay, az, bx, by, bz, tex, per, k0, tint, owner, bias, j, Math.min(j1, j + band - 1)]);
        if (waits) return;
        C.load += first; if (j0 + band - 1 < j1) j1 = j0 + band - 1;
    }
    const lv = tex.levels[levelFor(fine ? per * FINE_PER : per, tex.levels.length)], px = lv.px, lw = lv.w, lh = lv.h;
    if (fine) { drawFine(C, nx, ny, nz, ux, uy, uz, wx, wy, wz, qn, lv, k0, tint, owner, bias, j0, j1); return; }
    const dd = nx * C.ix + ny * C.iy + nz * C.iz, da = ux * C.ix + uy * C.iy + uz * C.iz, db = wx * C.ix + wy * C.iy + wz * C.iz, dA = dd - da, dB = dd - db;
    const ia = da !== 0 ? -1 / da : 0, ib = db !== 0 ? -1 / db : 0, iA = dA !== 0 ? -1 / dA : 0, iB = dB !== 0 ? -1 / dB : 0, id = dd !== 0 ? -1 / dd : 0, dmin = qn / 400;
    const { back, A, R, G, B, Z, own, touched } = C, over = C.P.rec.over, t0 = tint ? tint[0] - 1 : 0, t1 = tint ? tint[1] - 1 : 0, t2 = tint ? tint[2] - 1 : 0;
    for (let j = j0; j <= j1; j++) {
        const x = C.vx + j * C.jx, y = C.vy + j * C.jy, z = C.vz + j * C.jz;
        const cd = nx * x + ny * y + nz * z, ca = ux * x + uy * y + uz * z, cb = wx * x + wy * y + wz * z;
        // the columns where 0 <= a, a < 1, 0 <= b, b < 1 and the depth is positive: five straight lines
        let i0 = 0, i1 = w - 1, e = ca * ia;
        if (da > 0) { if (e > i0) i0 = e; } else if (da < 0) { if (e < i1) i1 = e; } else if (ca < 0) continue;
        e = cb * ib; if (db > 0) { if (e > i0) i0 = e; } else if (db < 0) { if (e < i1) i1 = e; } else if (cb < 0) continue;
        e = (cd - ca) * iA; if (dA > 0) { if (e > i0) i0 = e; } else if (dA < 0) { if (e < i1) i1 = e; } else if (cd < ca) continue;
        e = (cd - cb) * iB; if (dB > 0) { if (e > i0) i0 = e; } else if (dB < 0) { if (e < i1) i1 = e; } else if (cd < cb) continue;
        e = (cd - dmin) * id; if (dd > 0) { if (e > i0) i0 = e; } else if (dd < 0) { if (e < i1) i1 = e; } else if (cd < dmin) continue;
        i0 = Math.ceil(i0); i1 = Math.floor(i1);
        const row = j * w;
        for (let i = i0; i <= i1; i++) {
            const inv = 1 / (cd + i * dd);
            let tx = ((ca + i * da) * inv * lw) | 0, ty = ((cb + i * db) * inv * lh) | 0;
            if (tx >= lw) tx = lw - 1; if (ty >= lh) ty = lh - 1;
            const q = (ty * lw + tx) * 5, al = px[q + 3];   // CH as a number here and in drawFine: an engine without a JIT looks a module's constant up for every pixel
            if (al === 0) continue;
            const s = qn * inv, k = row + i, A0 = A[k];
            if (A0 > 0.996 && s >= Z[k]) continue;
            let zb = back[k]; if (zb === 0) zb = backDepth(C, k);
            if (over[k] === 0 ? s > zb * bias : hiddenThere(C, k, s, zb, bias)) continue;
            let cr = px[q] * k0, cg = px[q + 1] * k0, cb2 = px[q + 2] * k0;
            const g = px[q + 4];
            if (g !== 0 && tint !== null) { cr += cr * g * t0; cg += cg * g * t1; cb2 += cb2 * g * t2; }
            if (A0 === 0) { A[k] = al; R[k] = cr; G[k] = cg; B[k] = cb2; Z[k] = s; own[k] = owner; touched.push(k); }
            else if (s >= Z[k]) {   // behind what is drawn there
                const m = 1 - A0; A[k] = A0 + m * al; R[k] += m * cr; G[k] += m * cg; B[k] += m * cb2;
                if (m * al > A0) { own[k] = owner; Z[k] = s; }
            } else {
                const m = 1 - al; A[k] = al + A0 * m; R[k] = cr + R[k] * m; G[k] = cg + G[k] * m; B[k] = cb2 + B[k] * m;
                if (al >= A0 * m) { own[k] = owner; Z[k] = s; }
            }
        }
    }
}

/** Texels per pixel at which drawFine reads, against one sample a pixel. */
const FINE_PER = 0.45, SUB_X = [-1 / 3, 0, 1 / 3], SUB_Y = [-0.25, 0.25];
/**
 * The same quad with six samples a pixel (three across, two up), their mean: for thin upright things. The place in the picture changes evenly within a pixel, so there
 * is still one division a pixel. The numerators and rows come from drawQuad.
 */
function drawFine(C, nx, ny, nz, ux, uy, uz, wx, wy, wz, qn, lv, k0, tint, owner, bias, j0, j1) {
    const { w, h, back, A, R, G, B, Z, own, touched } = C, over = C.P.rec.over, { px, w: lw, h: lh } = lv, t0 = tint ? tint[0] - 1 : 0, t1 = tint ? tint[1] - 1 : 0, t2 = tint ? tint[2] - 1 : 0;
    const dd = nx * C.ix + ny * C.iy + nz * C.iz, da = ux * C.ix + uy * C.iy + uz * C.iz, db = wx * C.ix + wy * C.iy + wz * C.iz, ed = nx * C.jx + ny * C.jy + nz * C.jz, ea = ux * C.jx + uy * C.jy + uz * C.jz, eb = wx * C.jx + wy * C.jy + wz * C.jz, dmin = qn / 400;
    for (let j = j0; j <= j1; j++) {
        const x = C.vx + j * C.jx, y = C.vy + j * C.jy, z = C.vz + j * C.jz, cd = nx * x + ny * y + nz * z, ca = ux * x + uy * y + uz * z, cb = wx * x + wy * y + wz * z;
        // the columns drawQuad would take, one more on each side
        let i0 = 0, i1 = w - 1; const cut = (c, d) => { if (d > 0) { const e = -c / d; if (e > i0) i0 = e; } else if (d < 0) { const e = -c / d; if (e < i1) i1 = e; } else if (c < 0) i1 = -9; };
        cut(ca, da); cut(cb, db); cut(cd - ca, dd - da); cut(cd - cb, dd - db); cut(cd - dmin, dd);
        i0 = Math.max(0, Math.ceil(i0) - 1); i1 = Math.min(w - 1, Math.floor(i1) + 1);
        const row = j * w;
        for (let i = i0; i <= i1; i++) {
            const den = cd + i * dd; if (den < dmin) continue;
            const k = row + i, inv = 1 / den, s = qn * inv, A0 = A[k];
            if (A0 > 0.996 && s >= Z[k]) continue;
            let zb = back[k]; if (zb === 0) zb = backDepth(C, k);
            if (over[k] === 0 ? s > zb * bias : hiddenThere(C, k, s, zb, bias)) continue;
            const a = (ca + i * da) * inv, b = (cb + i * db) * inv, ax = (da - a * dd) * inv, bx = (db - b * dd) * inv, ay = (ea - a * ed) * inv, by = (eb - b * ed) * inv;
            let al = 0, cr = 0, cg = 0, cb2 = 0;
            for (let v = 0; v < 2; v++) for (let u = 0; u < 3; u++) {
                const p = a + SUB_X[u] * ax + SUB_Y[v] * ay, q = b + SUB_X[u] * bx + SUB_Y[v] * by;
                if (p < 0 || p >= 1 || q < 0 || q >= 1) continue;
                const o = (((q * lh) | 0) * lw + ((p * lw) | 0)) * 5, l = px[o + 3]; if (l === 0) continue;
                const g = px[o + 4], r1 = px[o], g1 = px[o + 1], b1 = px[o + 2]; al += l;
                if (g !== 0 && tint !== null) { cr += r1 * (1 + g * t0); cg += g1 * (1 + g * t1); cb2 += b1 * (1 + g * t2); } else { cr += r1; cg += g1; cb2 += b1; }
            }
            if (al === 0) continue;
            al /= 6; const m1 = k0 / 6; cr *= m1; cg *= m1; cb2 *= m1;
            if (A0 === 0) { A[k] = al; R[k] = cr; G[k] = cg; B[k] = cb2; Z[k] = s; own[k] = owner; touched.push(k); }
            else if (s >= Z[k]) { const m = 1 - A0; A[k] = A0 + m * al; R[k] += m * cr; G[k] += m * cg; B[k] += m * cb2; if (m * al > A0) { own[k] = owner; Z[k] = s; } }
            else { const m = 1 - al; A[k] = al + A0 * m; R[k] = cr + R[k] * m; G[k] = cg + G[k] * m; B[k] = cb2 + B[k] * m; if (al >= A0 * m) { own[k] = owner; Z[k] = s; } }
        }
    }
}

/** @typedef {[number, number, number, number, number, number, number, number, number, any, any, any, any, any, any, number?, number?]} Quad drawQuad's arguments after the canvas
 * @typedef {[number, number, number, number, number, number?, number?]} Shadow drawShadow's */
/** One waiting quad, or a band of one or of a shadow (its seven arguments). @returns {boolean} whether there was any */
export function drawPending(C) {
    C.load = 0;
    if (C.pendingAt >= C.pending.length) { if (C.pendingAt > 0) { C.pending.length = 0; C.pendingAt = 0; } return false; }
    const q = C.pending[C.pendingAt++];
    if (q.length === 7) drawShadow(C, .../** @type {Shadow} */ (q)); else drawQuad(C, .../** @type {Quad} */ (q));
    return true;
}

/** A soft round shadow on level ground: darkens what the rays found at the height y (0.05 up or down), strongest in the middle. */
export function drawShadow(C, x, y, z, radius, strength, from = -1, to = -1) {
    const { w, h, f, r, u, tv, th, back } = C, dx = x - C.ex, dy = y - C.ey, dz = z - C.ez;
    if (dy >= -0.05) return;
    let j0 = h, j1 = -1, i0 = w, i1 = -1;
    for (let c = 0; c < 4; c++) {
        const X = dx + (c & 1 ? radius : -radius), Z = dz + (c & 2 ? radius : -radius), d = X * f.x + dy * f.y + Z * f.z;
        if (d < 0.1) { j0 = 0; j1 = h - 1; i0 = 0; i1 = w - 1; break; }
        const a = ((X * r.x + dy * r.y + Z * r.z) / d / th + 1) * w / 2 - 0.5, b = (1 - (X * u.x + dy * u.y + Z * u.z) / d / tv) * h / 2 - 0.5;
        if (a < i0) i0 = a; if (a > i1) i1 = a; if (b < j0) j0 = b; if (b > j1) j1 = b;
    }
    i0 = Math.max(0, Math.floor(i0)); i1 = Math.min(w - 1, Math.ceil(i1)); j0 = Math.max(0, Math.floor(j0)); j1 = Math.min(h - 1, Math.ceil(j1));
    if (i0 > i1 || j0 > j1) return;
    if (to >= 0) { j0 = from; j1 = Math.min(j1, to); }
    else {
        const band = Math.max(2, Math.floor(BAND / (i1 - i0 + 1)));
        for (let j = j0 + band; j <= j1; j += band) C.pending.push([x, y, z, radius, strength, j, j + band - 1]);
        j1 = Math.min(j1, j0 + band - 1);
    }
    const S = (C.shade ??= new Float32Array(C.n)), rr = 1 / (radius * radius);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const vy = C.vy + i * C.iy + j * C.jy;
        if (vy >= 0) continue;
        const s = dy / vy, X = (C.vx + i * C.ix + j * C.jx) * s - dx, Z = (C.vz + i * C.iz + j * C.jz) * s - dz, q = (X * X + Z * Z) * rr;
        if (q >= 1) continue;
        const k = j * w + i; let zb = back[k]; if (zb === 0) zb = backDepth(C, k);
        if (Math.abs((zb - s) * vy) > 0.06) continue;   // another height: a step, a wall, something in front
        const v = strength * (1 - q) * (1 + q * 0.6);
        if (v > S[k]) S[k] = v;
    }
}

// ---- the pictures it draws ----
// Small pictures drawn by our own code (blades, petals, rails, a cow's face), and their coarser levels. A picture is a grid of texels, 1/16 block each, seen
// from outside, row 0 at the bottom. Colours are 0..255 as the game's screen shows them in full daylight on a face turned up; a texel marked `g` takes the
// biome's tint (or a block's own colour: such pictures are drawn in shares of white and multiplied when they are used).

/** A cell's own number, to turn and mirror what stands in it. */
export function cellHash(x, y, z) {
    let h = Math.imul(x, 0x2c1b3c6d) ^ Math.imul(y, 0x297a2d39) ^ Math.imul(z, 0x1b56c4e9);
    h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
    return h >>> 0;
}
export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const dim = (a, k) => [a[0] * k, a[1] * k, a[2] * k];

export class Art {
    constructor(w, h) { this.w = w; this.h = h; this.px = new Float32Array(w * h * CH); }
    /** One texel, y from below; outside the picture nothing. */
    set(x, y, c, g = 0) {
        x = Math.floor(x); y = Math.floor(y);
        if (x < 0 || y < 0 || x >= this.w || y >= this.h) return this;
        const q = (y * this.w + x) * CH, p = this.px;
        p[q] = c[0] / 255; p[q + 1] = c[1] / 255; p[q + 2] = c[2] / 255; p[q + 3] = 1; p[q + 4] = g;
        return this;
    }
    has(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h && this.px[(y * this.w + x) * CH + 3] > 0; }
    clear(x, y) { if (this.has(x, y)) this.px[(y * this.w + x) * CH + 3] = 0; return this; }
    /** A filled rectangle, both corners included. */
    rect(x0, y0, x1, y1, c, g = 0) { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.set(x, y, c, g); return this; }
    /** A line of texels. */
    line(x0, y0, x1, y1, c, g = 0) {
        const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
        for (let i = 0; i <= n; i++) this.set(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, c, g);
        return this;
    }
    /** Letters to texels: rows from the top, the picture's lower left corner at (x, y); a dot stays empty. */
    stamp(x, y, rows, colours, g = 0, flip = false) {
        rows.forEach((row, r) => { for (let i = 0; i < row.length; i++) { const c = colours[row[flip ? row.length - 1 - i : i]]; if (c) this.set(x + i, y + rows.length - 1 - r, c, g); } });
        return this;
    }
    /** Every texel changed by f(x, y, colour 0..255) -> colour. */
    shade(f) {
        for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
            const q = (y * this.w + x) * CH, p = this.px; if (p[q + 3] === 0) continue;
            const c = f(x, y, [p[q] * 255, p[q + 1] * 255, p[q + 2] * 255]); p[q] = c[0] / 255; p[q + 1] = c[1] / 255; p[q + 2] = c[2] / 255;
        }
        return this;
    }
}

/** The picture with its coarser levels (each half as wide and high, colours and cover averaged), as drawQuad takes it. */
export function bake(art) {
    let w = art.w, h = art.h, px = Float32Array.from(art.px);
    for (let q = 0; q < px.length; q += CH) { const a = px[q + 3]; px[q] *= a; px[q + 1] *= a; px[q + 2] *= a; px[q + 4] *= a; }
    const levels = [{ w, h, px }];
    while (w > 1 || h > 1) {
        const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1), out = new Float32Array(W * H * CH), sx = w / W, sy = h / H;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            let n = 0; const o = (y * W + x) * CH;
            for (let b = Math.floor(y * sy); b < Math.floor((y + 1) * sy); b++) for (let a = Math.floor(x * sx); a < Math.floor((x + 1) * sx); a++) { const q = (b * w + a) * CH; for (let c = 0; c < CH; c++) out[o + c] += px[q + c]; n++; }
            for (let c = 0; c < CH; c++) out[o + c] /= n;
        }
        levels.push({ w: W, h: H, px: out }); w = W; h = H; px = out;
    }
    // the share of tinted texels counts within the cover
    for (const l of levels) for (let q = 0; q < l.px.length; q += CH) if (l.px[q + 3] > 0) l.px[q + 4] /= l.px[q + 3];
    return { w: art.w, h: art.h, levels };
}
