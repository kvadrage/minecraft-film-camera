// What a pixel is: the frame's table of surfaces and the point a pixel's ray meets on one. Shared by the capture (capture.js) and by the
// development (picture.js). Pure, no Minecraft imports, deterministic.
//
// A frame is the pose (its header) and per pixel three small numbers: `sid` the surface behind the pixel, `over` what is in front of it (glass,
// water), `light`. A surface is a block type, a face direction, the plane of that face in the world, a part, a tag, a tint: all pixels of a meadow at one
// height are one surface. Pose + pixel ray + plane give the exact point again, so a pattern is computed when the picture is developed and is never stored.
import { packPixel, hazeWord, depthCode, SKY_WORD, KIND_SKY, KIND_HAZE, KIND_BLOCK, KIND_ENTITY } from "../pixel.js";
import { rayDir } from "../raymath.js";

/** Directions a surface faces: the six faces, and the two upright diagonals of a cell (seen from both sides) for crossed plants. */
export const UP = 0, DOWN = 1, NORTH = 2, SOUTH = 3, EAST = 4, WEST = 5, DIAG_XZ = 6, DIAG_ZX = 7;
/** The engine's face name -> direction, and back (a diagonal counts as a north face where 0.2.1's rules ask for a name). */
export const DIR_OF = Object.freeze({ Up: UP, Down: DOWN, North: NORTH, South: SOUTH, East: EAST, West: WEST });
export const DIR_NAME = Object.freeze(["Up", "Down", "North", "South", "East", "West", "North", "North"]);
/** Outward normals (the diagonals': toward + x). */
const Q = Math.SQRT1_2;
export const DIR_NORMAL = Object.freeze([[0, 1, 0], [0, -1, 0], [0, 0, -1], [0, 0, 1], [1, 0, 0], [-1, 0, 0], [Q, 0, Q], [Q, 0, -Q]].map((v) => Object.freeze(v)));
/** Planes are kept in 1/960 block: it holds 1/16, 1/30, 1/32, 1/40 and 1/64 exactly. */
export const PLANE_UNIT = 960;
export const snapPlane = (v) => Math.round(v * PLANE_UNIT) / PLANE_UNIT;
/** Where along its direction's axis a point lies: the plane number of a surface through it (x + z and x - z for the diagonals). */
export function planeOf(dir, x, y, z) {
    switch (dir) {
        case UP: case DOWN: return y;
        case NORTH: case SOUTH: return z;
        case EAST: case WEST: return x;
        case DIAG_XZ: return x + z;
        default: return x - z;
    }
}

/**
 * @typedef {{ kind: number, type: string, dir: number, plane: number, part: number, tag: number, tint: readonly number[] | null, albedo: number,
 *   fc: number, flags: number, heat: number, cell: readonly number[] | null, ent: number, mp: number, dc: number }} Surface
 *   kind: KIND_SKY (entry 0), KIND_HAZE (dc its depth code), KIND_BLOCK, KIND_ENTITY; type: the block's or entity's type id; dir, plane: above (an
 *   entity's: in its model's own frame); part: 0, or which part of a thing (blocks.js, mobs.js); tag: its family's own number (families.js); tint: the
 *   biome tint the capture read, 0..255, or null; albedo, fc, flags, heat: 0.2.1's palette entry, face code, flags and heat of this surface (its
 *   calibrated colour); cell: the cell, only where a shape asked for it; ent, mp: the entity (frame.entities) and its model part (-1: its plain box).
 */
/** @returns {Surface} */
const entry = (o) => ({ kind: KIND_BLOCK, type: "", dir: UP, plane: 0, part: 0, tag: 0, tint: null, albedo: 0, fc: 0, flags: 0, heat: 0, cell: null, ent: -1, mp: -1, dc: 0, ...o });

/** An empty record of w x h pixels. `surfaces[0]` is the sky. */
export function createRecord(w, h) {
    const n = w * h;
    return {
        w, h, sid: new Uint16Array(n), over: new Uint16Array(n), light: new Uint16Array(n), /** @type {Uint16Array | null} */ extra: null,
        /** @type {Surface[]} */ surfaces: [entry({ kind: KIND_SKY })], /** @type {any[]} */ overs: [null], /** @type {any[]} */ entities: [],
        // the writer's index (not stored)
        types: new Map(), near: new Map(), far: new Map(), hazes: new Map(), layers: new Map(), last: 0,
    };
}

/** The surface's number in the table, made on first sight. @param {readonly number[] | null} cell */
export function surfaceId(rec, kind, type, dir, plane, part, tag, albedo, fc, flags, heat, tint, cell, ent, mp, ex, ey, ez) {
    const L = rec.surfaces[rec.last];
    if (rec.last !== 0 && L.plane === plane && L.dir === dir && L.type === type && L.albedo === albedo && L.fc === fc && L.part === part && L.tag === tag && L.flags === flags &&
        L.kind === kind && L.ent === ent && L.mp === mp && (cell === null ? L.cell === null : L.cell !== null && L.cell[0] === cell[0] && L.cell[1] === cell[1] && L.cell[2] === cell[2])) return rec.last;
    let tx = rec.types.get(type);
    if (tx === undefined) { tx = rec.types.size; rec.types.set(type, tx); }
    // a plain face of a block: one number; anything special: a string beside it
    const rel = Math.round((plane - (dir < 2 ? ey : dir < 4 ? ez : ex)) * PLANE_UNIT) + 131072;
    const plain = kind === KIND_BLOCK && tag === 0 && cell === null && dir < 6 && rel >= 0 && rel < 262144 && tx < 256 && part < 32;
    const key = plain ? (((((tx * 8 + dir) * 262144 + rel) * 32 + part) * 256 + albedo) * 4 + fc) * 16 + flags
        : `${kind}|${tx}|${dir}|${plane}|${part}|${tag}|${albedo}|${fc}|${flags}|${cell === null ? "" : cell.join()}|${ent}|${mp}`;
    const map = plain ? rec.near : rec.far;
    let id = map.get(key);
    if (id === undefined) {
        id = rec.surfaces.length;
        if (id > 65535) return 0;
        rec.surfaces.push(entry({ kind, type, dir, plane, part, tag, albedo, fc, flags, heat, tint, cell, ent, mp }));
        map.set(key, id);
    }
    rec.last = id;
    return id;
}
/** The number of the haze of one depth code (0.2.1's haze words). */
export function hazeId(rec, dc) {
    let id = rec.hazes.get(dc);
    if (id === undefined) { id = rec.surfaces.length; rec.surfaces.push(entry({ kind: KIND_HAZE, dc })); rec.hazes.set(dc, id); }
    return id;
}
/** The tag of a haze behind which land was met too far away to be read: the fog has all of it (air.js). A haze without it may be open sky. */
export const LAND = 1;
export function landId(rec, dc) {
    let id = rec.hazes.get(~dc);
    if (id === undefined) { id = rec.surfaces.length; rec.surfaces.push(entry({ kind: KIND_HAZE, dc, tag: LAND })); rec.hazes.set(~dc, id); }
    return id;
}
/** The number of what is in front: a glass surface and a water surface (0: none) and 0.2.1's mixed colour, face code and flags of the pixel. */
export function overId(rec, glass, water, albedo, fc, flags) {
    const key = ((((glass * 65536 + water) * 256) + albedo) * 4 + fc) * 16 + flags;   // < 2^46
    let id = rec.layers.get(key);
    if (id === undefined) { id = rec.overs.length; rec.overs.push(Object.freeze({ glass, water, albedo, fc, flags })); rec.layers.set(key, id); }
    return id;
}

/**
 * The point of a surface under a pixel, one object for a whole development (pointOn fills it).
 * x, y, z the place in the world; cx, cy, cz its cell; u, v the place on the face, 0..1 from its lower left corner as one looks at it from outside (a top
 * face: u east, v north; an entity's part: in blocks, su x sv the size of its face); t the distance; foot the width of a pixel there in blocks,
 * across the ray; slant |cos| between the ray and the face's normal (along its steep direction a pixel covers foot / slant); d the ray; i, j the pixel.
 */
export const createPoint = () => ({ x: 0, y: 0, z: 0, cx: 0, cy: 0, cz: 0, u: 0, v: 0, su: 1, sv: 1, t: 0, foot: 0, slant: 1, d: { x: 0, y: 0, z: 1 }, i: 0, j: 0, light: 0, seen: false });
const ORIGIN = { x: 0, y: 0, z: 0 };

/**
 * Fills `p` with where the ray (o, d) meets surface s. false (and p.seen false) when it does not meet its plane ahead of the eye: a copied pixel at an edge.
 * @param {Surface} s @param {{x: number, y: number, z: number}} o @param {{x: number, y: number, z: number}} d @param {number} pix a pixel's angle, radians (2 tan(vfov / 2) / h)
 * @param {ReturnType<typeof createPoint>} p @param {any[]} entities the frame's
 */
export function pointOn(s, o, d, pix, p, entities) {
    p.seen = false; p.d = d;
    if (s.ent >= 0) return pointOnEntity(s, o, d, pix, p, entities[s.ent]);
    const n = DIR_NORMAL[s.dir], dir = s.dir;
    const den = dir < 2 ? d.y : dir < 4 ? d.z : dir < 6 ? d.x : dir === DIAG_XZ ? d.x + d.z : d.x - d.z;
    if (den === 0) return false;
    const t = (s.plane - planeOf(dir, o.x, o.y, o.z)) / den;
    if (!(t > 0 && t < 1000)) return false;
    const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
    p.x = x; p.y = y; p.z = z; p.t = t; p.foot = t * pix; p.slant = Math.abs(n[0] * d.x + n[1] * d.y + n[2] * d.z); p.su = 1; p.sv = 1;
    let cx = Math.floor(x), cy = Math.floor(y), cz = Math.floor(z);
    if (s.cell !== null) { cx = s.cell[0]; cy = s.cell[1]; cz = s.cell[2]; }
    switch (dir) {
        // the cell behind the face
        case UP: if (s.cell === null) cy = Math.ceil(s.plane) - 1; p.u = x - cx; p.v = 1 - (z - cz); break;
        case DOWN: if (s.cell === null) cy = Math.floor(s.plane); p.u = x - cx; p.v = z - cz; break;
        case NORTH: if (s.cell === null) cz = Math.floor(s.plane); p.u = 1 - (x - cx); p.v = y - cy; break;
        case SOUTH: if (s.cell === null) cz = Math.ceil(s.plane) - 1; p.u = x - cx; p.v = y - cy; break;
        case EAST: if (s.cell === null) cx = Math.ceil(s.plane) - 1; p.u = 1 - (z - cz); p.v = y - cy; break;
        case WEST: if (s.cell === null) cx = Math.floor(s.plane); p.u = z - cz; p.v = y - cy; break;
        default: p.u = x - cx; p.v = y - cy;
    }
    p.cx = cx; p.cy = cy; p.cz = cz; p.seen = true;
    return true;
}
function pointOnEntity(s, o, d, pix, p, e) {
    if (!e) return false;
    const m = e.model, cs = m ? m.cs : 1, sn = m ? m.sn : 0, f = m ? m.feet : ORIGIN;
    const rx = o.x - f.x, rz = o.z - f.z, ox = rx * cs + rz * sn, oy = o.y - f.y, oz = -rx * sn + rz * cs, dx = d.x * cs + d.z * sn, dy = d.y, dz = -d.x * sn + d.z * cs;
    const den = s.dir < 2 ? dy : s.dir < 4 ? dz : dx;
    if (den === 0) return false;
    const t = (s.plane - (s.dir < 2 ? oy : s.dir < 4 ? oz : ox)) / den;
    if (!(t > 0 && t < 1000)) return false;
    const q = m && s.mp >= 0 ? m.parts[s.mp] : e, a = q.min, b = q.max, x = ox + dx * t, y = oy + dy * t, z = oz + dz * t;
    p.x = o.x + d.x * t; p.y = o.y + d.y * t; p.z = o.z + d.z * t; p.cx = Math.floor(p.x); p.cy = Math.floor(p.y); p.cz = Math.floor(p.z);
    p.t = t; p.foot = t * pix; p.slant = Math.abs(den);
    const X = b.x - a.x, Y = b.y - a.y, Z = b.z - a.z;
    // a part's own faces: South looks where the mob looks (the model faces + z)
    switch (s.dir) {
        case UP: p.u = x - a.x; p.v = b.z - z; p.su = X; p.sv = Z; break;
        case DOWN: p.u = x - a.x; p.v = z - a.z; p.su = X; p.sv = Z; break;
        case NORTH: p.u = b.x - x; p.v = y - a.y; p.su = X; p.sv = Y; break;
        case SOUTH: p.u = x - a.x; p.v = y - a.y; p.su = X; p.sv = Y; break;
        case EAST: p.u = b.z - z; p.v = y - a.y; p.su = Z; p.sv = Y; break;
        default: p.u = z - a.z; p.v = y - a.y; p.su = Z; p.sv = Y;
    }
    p.seen = true;
    return true;
}

const EPS = 1e-12;
/**
 * core/mobmodels.js rayModel (the same arithmetic) that also says which part was met and on which of its own faces.
 * @returns {{ t: number, face: string, albedo: number, mp: number, dir: number } | null}
 */
export function rayModelPart(m, o, d, tMax) {
    const cs = m.cs, sn = m.sn, rx = o.x - m.feet.x, rz = o.z - m.feet.z;
    const ox = rx * cs + rz * sn, oy = o.y - m.feet.y, oz = -rx * sn + rz * cs, dx = d.x * cs + d.z * sn, dy = d.y, dz = -d.x * sn + d.z * cs;
    const px = Math.abs(dx) < EPS, py = Math.abs(dy) < EPS, pz = Math.abs(dz) < EPS;
    let bestT = tMax, bestAxis = -1, bestSide = 0, best = -1;
    for (let p = 0; p < m.parts.length; p++) {
        const mn = m.parts[p].min, mx = m.parts[p].max;
        let t0 = -Infinity, t1 = Infinity, axis = -1, side = 0;
        if (px) { if (ox < mn.x || ox > mx.x) continue; } else {
            const tn = ((dx > 0 ? mn.x : mx.x) - ox) / dx, tf = ((dx > 0 ? mx.x : mn.x) - ox) / dx;
            if (tn > t0) { t0 = tn; axis = 0; side = dx > 0 ? 0 : 1; }
            if (tf < t1) t1 = tf;
        }
        if (py) { if (oy < mn.y || oy > mx.y) continue; } else {
            const tn = ((dy > 0 ? mn.y : mx.y) - oy) / dy, tf = ((dy > 0 ? mx.y : mn.y) - oy) / dy;
            if (tn > t0) { t0 = tn; axis = 1; side = dy > 0 ? 0 : 1; }
            if (tf < t1) t1 = tf;
        }
        if (pz) { if (oz < mn.z || oz > mx.z) continue; } else {
            const tn = ((dz > 0 ? mn.z : mx.z) - oz) / dz, tf = ((dz > 0 ? mx.z : mn.z) - oz) / dz;
            if (tn > t0) { t0 = tn; axis = 2; side = dz > 0 ? 0 : 1; }
            if (tf < t1) t1 = tf;
        }
        if (axis < 0 || t0 > t1 || t0 < 0 || !(t0 < bestT)) continue;
        bestT = t0; bestAxis = axis; bestSide = side; best = p;
    }
    if (best < 0) return null;
    const albedo = m.parts[best].albedo, dir = bestAxis === 1 ? (bestSide === 0 ? DOWN : UP) : bestAxis === 0 ? (bestSide === 0 ? WEST : EAST) : bestSide === 0 ? NORTH : SOUTH;
    if (bestAxis === 1) return { t: bestT, face: bestSide === 0 ? "Down" : "Up", albedo, mp: best, dir };
    const n = bestSide === 0 ? -1 : 1, nx = bestAxis === 0 ? n : 0, nz = bestAxis === 2 ? n : 0, wx = nx * cs - nz * sn, wz = nx * sn + nz * cs;
    return { t: bestT, face: Math.abs(wx) >= Math.abs(wz) ? (wx > 0 ? "East" : "West") : (wz > 0 ? "South" : "North"), albedo, mp: best, dir };
}

/**
 * 0.2.1's pixel word of pixel k from the record alone (the other processes, thermal and the old readers go on working on it).
 * @param {any} rec @param {any} cam core/raymath.js rayCamera of the frame @param {{x: number, y: number, z: number}} o the eye @param {ReturnType<typeof createPoint>} p scratch
 */
export function wordOf(rec, cam, o, k, p) {
    const s = rec.surfaces[rec.sid[k]], ov = rec.over[k] ? rec.overs[rec.over[k]] : null;
    if (ov === null && s.kind === KIND_SKY) return SKY_WORD;
    if (ov === null && s.kind === KIND_HAZE) return hazeWord(s.dc);
    const i = k % rec.w, j = (k - i) / rec.w, alone = s.kind < KIND_BLOCK, lv = rec.light[k];
    pointOn(alone ? rec.surfaces[ov.water] : s, o, rayDir(cam, i, j), 0, p, rec.entities);
    const c = ov ?? s;
    return packPixel({ kind: alone ? KIND_BLOCK : s.kind, albedo: c.albedo, L: (lv >> 4) & 15, S: lv & 15, heat: alone ? rec.surfaces[ov.water].heat : s.heat, face: c.fc, depth: depthCode(p.t), flags: c.flags });
}
export { KIND_SKY, KIND_HAZE, KIND_BLOCK, KIND_ENTITY };
