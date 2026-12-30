// Thin things, plants and mobs join the picture: the listed cells and the mobs are drawn over what the rays found (raster.js), and the result goes into COPIES of the
// frame's own tables, so that light, haze and the patterns go on working on them: a pixel mostly covered becomes a surface of ours (part OWNER: its colour,
// its cell's light, its distance), one covered a little or in a mob's shadow a copy of the surface behind it (part CLONE) painted through that surface's
// own painter. Work in small steps: one cell, one mob or a few hundred pixels each. Pure, deterministic, no Minecraft imports.
import { depthCode, KIND_BLOCK, KIND_ENTITY, FLAG_EMISSIVE, FLAG_GLASS, FLAG_WATER, HEAT_BODY } from "../pixel.js";
import { shapeOf, padTurn, typeColour, albedoOf, thinHeat, SHADE } from "./blocks.js";
import { bare } from "./looks.js";
import { mobModel, boxModel } from "./mobs.js";
import { infoOf, picturePixel, today } from "./picture.js";
import { plantOf, PLAINS } from "./plants.js";
import { createCanvas, moreCanvas, drawQuad, drawPending, drawShadow, surfaceDepth, backDepth, rayLength, sunk, cellHash } from "./raster.js";
import { pointOn, createPoint, overId, UP, DOWN, NORTH, SOUTH, EAST, WEST } from "./surface.js";
import { kindOf, statesOf, THIN_FAR } from "./thin.js";

const RED = 0.299, GREEN = 0.587, BLUE = 0.114;
const lightness = (r, g, b) => RED * r + GREEN * g + BLUE * b;

/** The bits of a pixel word that hold its light. */
const LIGHT = 255 << 14;
/** The parts of a surface painted here. */
export const OWNER = 1, CLONE = 2;
/** The grass ground of the plains in full light (develop.js TINT_TEXTURE over its table's entry), 0..1. */
const GROUND = [82 / 255, 105.5 / 255, 51 / 255];
/** Built things and mobs are drawn from a sharper level of their pictures than one texel a pixel: their thin lines count more than their smoothness. */
const SHARP = 0.75;
/** A mob or a cell drawn with fewer texels a pixel than this is large in the picture: each of its faces is a step of its own. */
const NEAR = 1.2;
/** Every SAMPLE-th pixel is asked for the photo's most common grass. */
const SAMPLE = 16;
/** Rows beside the foot's own that are asked for a plant's ground too. */
const ASIDE = [0, 1, -1, 2, -2];
/** The square of the distance past which the order of drawing no longer counts: 362 blocks. A film may hold a mob up to 256 blocks away on each axis (thin.js). */
const FARTHEST = 131071;
/** The stages of the work, in their order. */
const COPIES = 0, CANVAS = 1, GRASS = 2, CELLS = 3, CHOOSE = 4, DRAW = 5, TONES = 6, CALM = 7, SETTLE = 8, SHADE_ONLY = 9, DONE = 10;

/** What a photo is composed with. far: the farthest plant or thin thing drawn, in blocks; mobs, shadows: whether mobs and their shadows are. */
export const BEST = Object.freeze({ far: THIN_FAR, mobs: true, shadows: true, deep: Infinity });

/** @param {any} P picture.js preparePicture's, its tables still the frame's own @param {any[]} cells the thin things, settled @param {any[]} beasts the mobs, placed: both as film.js openFilmSteps gives them @param {Readonly<{ far: number, mobs: boolean, shadows: boolean, deep: number }>} [options] */
export function createCompose(P, cells, beasts, options = BEST) {
    const rec = P.rec;
    return {
        P, options, beasts, rec0: rec, words0: P.words, plane0: P.plane ?? null, n0: rec.surfaces.length, C: null, cells, found: [], order: new Float64Array(0), at: 0, stage: COPIES, owners: [null], clones: new Map(),
        grass: [1, 1, 1], ground: GROUND, tints: new Map(), areas: new Map(), pt: createPoint(), bg: [0, 0, 0], f: [1, 1, 1], under: null,
    };
}
/** Lets go of the drawing once the picture is done. It and the picture's state point at each other: left so, 3.4 MB of tables stay after every development until the engine's collector looks for such rings. @param {any} S */
export function endCompose(S) { const R = S.P.rec.surfaces; for (let id = S.n0; id < R.length; id++) if (R[id].S) R[id].S = null; S.P = S.C = S.under = S.lamp = null; }

/** Copies, a table or two in a step: what the frame holds stays as it was. @returns {boolean} whether there are more to make */
function copies(S) {
    const { P, rec0: rec } = S;
    switch (S.at++) {
        case 0: P.rec = { ...rec, surfaces: rec.surfaces.slice(), overs: rec.overs.slice(), sid: rec.sid.slice(), layers: new Map(rec.layers ?? []) }; return true;
        case 1: P.rec.over = rec.over.slice(); P.rec.light = rec.light.slice(); return true;
        case 2: P.words = P.words.slice(); return true;
        // air.js's plane (corner levels, the water's colour) tells of what the ray found: a pixel of ours gets none, what lies behind it keeps its own
        default: if (S.plane0 !== null) P.plane = S.plane0.slice(); return false;
    }
}
const grown = (s) => s.tint !== null && s.tint !== undefined && s.type === "minecraft:grass_block", overPlains = (t) => t.map((v, c) => v / PLAINS[c]);
/** The biome's tint most of the photo's grass has: for what stands where the photo shows no ground (tintAt). */
function sampleGrass(S, from, to) {
    const rec = S.rec0, seen = (S.seen ??= new Map()); S.most ??= 0;
    for (let q = from; q < to; q++) {
        const s = rec.surfaces[rec.sid[(SAMPLE >> 1) + q * SAMPLE]]; if (!grown(s)) continue;
        const key = (Math.round(s.tint[0]) << 16) | (Math.round(s.tint[1]) << 8) | Math.round(s.tint[2]), n = (seen.get(key) ?? 0) + 1; seen.set(key, n);
        if (n > S.most) { S.most = n; S.grass = overPlains(s.tint); }
    }
}
/** What there is to draw, some of it in a step. */
function chooseCells(S, from, to) {
    const { C, options } = S, far = options.far * options.far, todo = S.found;
    for (let n = from; n < to; n++) {
        const q = S.cells[n];
        const x = q.x + 0.5 - C.ex, y = q.y + 0.5 - C.ey, z = q.z + 0.5 - C.ez, d = x * x + y * y + z * z, k = kindOf(q.type);
        if (k === null || d > far || (k.fam === "plant" && x * x + z * z < 0.45 && Math.abs(y) < 2)) continue;
        todo.push({ d, q, e: null });
    }
}
/** The mobs, and all in order: near things first, what is behind them is then skipped a pixel at a time. */
function choose(S) {
    const { C, options } = S, todo = S.found;
    S.ground = GROUND.map((v, c) => v * S.grass[c]);
    if (options.mobs) for (const e of S.beasts) {
        const x = (e.min.x + e.max.x) / 2 - C.ex, y = (e.min.y + e.max.y) / 2 - C.ey, z = (e.min.z + e.max.z) / 2 - C.ez;
        if (x > e.min.x - e.max.x && x < e.max.x - e.min.x && z > e.min.z - e.max.z && z < e.max.z - e.min.z && Math.abs(y) < e.max.y - e.min.y) continue;   // the eye inside it
        todo.push({ d: x * x + y * y + z * z, q: null, e });
    }
    // (by numbers alone, distance and place in the list in one: the engine's own sort, without a call per pair. Together they must stay below 2^53, or the place is lost)
    const keys = new Float64Array(todo.length); for (let i = 0; i < keys.length; i++) keys[i] = Math.floor(Math.min(todo[i].d, FARTHEST) * 65536) * 1048576 + i;
    S.order = keys.sort();
}

/**
 * The grass tint of a plant whose foot is at (x, y, z) from the eye: of the ground the photo shows there. One mean for the whole photo gave the plains' tufts the blue of
 * the hills behind them (view m). Where its ground is hidden: that of the last plant of the same 8 x 8 blocks that showed its own, else the photo's most common one.
 */
function tintAt(S, q, x, y, z) {
    const C = S.C, rec = S.rec0, d = x * C.f.x + y * C.f.y + z * C.f.z, area = ((q.x >> 3) & 65535) * 65536 + ((q.z >> 3) & 65535);
    if (d > 0.3) {
        const i = Math.round((((x * C.r.x + y * C.r.y + z * C.r.z) / (d * C.th) + 1) * C.w) / 2 - 0.5), j = Math.round(((1 - (x * C.u.x + y * C.u.y + z * C.u.z) / (d * C.tv)) * C.h) / 2 - 0.5);
        if (i >= 0 && i < C.w) for (const b of ASIDE) {
            const k = (j + b) * C.w + i; if (j + b < 0 || j + b >= C.h) continue;
            const s = rec.surfaces[rec.sid[k]]; if (!grown(s) || Math.abs((C.back[k] || backDepth(C, k)) - d) > 2 + 0.25 * d) continue;
            let t = S.tints.get(s.tint); if (t === undefined) S.tints.set(s.tint, t = overPlains(s.tint));
            S.areas.set(area, t); return t;
        }
    }
    return S.areas.get(area) ?? S.grass;
}

/** One step. @param {any} S @returns {boolean} whether there is more to do */
export function stepCompose(S) {
    if (S.stage === COPIES) return copies(S) || next(S, CANVAS);
    if (S.stage === CANVAS) {
        if (S.C !== null) return moreCanvas(S.C) || next(S, GRASS);
        S.C = createCanvas({ ...S.P, rec: S.rec0, words: S.words0, deep: S.options.deep }); S.found = [];
        return true;
    }
    if (S.stage === GRASS) return some(S, Math.ceil((S.rec0.sid.length - (SAMPLE >> 1)) / SAMPLE), 900, sampleGrass) || next(S, CELLS);
    if (S.stage === CELLS) return some(S, S.cells.length, 300, chooseCells) || next(S, CHOOSE);
    if (S.stage === CHOOSE) { choose(S); return next(S, DRAW); }
    if (drawPending(S.C)) return true;
    const C = S.C, T = C.touched;
    switch (S.stage) {
        case DRAW:
            if (S.at < S.order.length) { const t = S.found[S.order[S.at++] % 1048576]; if (t.e) drawMob(S, t.e, t.d); else drawCell(S, t.q, t.d); return true; }
            return next(S, T.length > 0 ? TONES : SHADE_ONLY);
        case TONES: return some(S, T.length, 1000, noteTones) || next(S, CALM);
        case CALM: return some(S, T.length, 600, calmPixels) || next(S, SETTLE);
        case SETTLE: return some(S, T.length, 400, settlePixels) || next(S, SHADE_ONLY);
        case SHADE_ONLY: return (C.shade ? some(S, C.n, 2400, shadePixels) : false) || (next(S, DONE), false);
        default: return false;
    }
}
const next = (S, stage) => { S.stage = stage; S.at = 0; return true; };
/** The next `most` of `n` things: work(S, from, to). @returns {boolean} whether some are left */
function some(S, n, most, work) { const from = S.at, to = Math.min(n, from + most); work(S, from, to); S.at = to; return to < n; }
function settlePixels(S, from, to) { const T = S.C.touched; for (let q = from; q < to; q++) settlePixel(S, T[q]); }
function shadePixels(S, from, to) { const { shade, A } = S.C; for (let k = from; k < to; k++) if (shade[k] > 0 && A[k] < 0.02) clonePixel(S, k); }

// ---- grass on grass ----
/** Nearer than this to the lawn's lightness (= 1) a pixel takes the lawn's code at every light: nothing to calm. */
const LEVEL_WITH = 0.06;
/**
 * The lightness pixel k of drawn grass may have. Lighter or darker than all eight around it, it is a speck and not a blade, and takes that of the nearest of
 * them: on 16 levels a tuft otherwise leaves loose dots on the lawn, most of all in the dark, where only a blade's darkest pixel reaches the next level.
 * @param {ArrayLike<number>} t by pixel: 1 the lawn's own, below 0 no grass @param {number} w the picture's width; k not on its rim
 */
export function calmed(t, k, w) {
    const v = t[k], up = v > 1; let near = up ? 0 : Infinity;
    for (let y = -w; y <= w; y += w) for (let x = -1; x <= 1; x++) {
        const u = t[k + y + x];
        if (u < 0 || (x === 0 && y === 0)) continue;
        if (up ? u >= v : u <= v) return v;
        if (up ? u > near : u < near) near = u;
    }
    return near === 0 || near === Infinity ? v : near;
}
function noteTones(S, from, to) {
    const { touched, A, R, G, B, own, n } = S.C, lawn = lightness(S.ground[0], S.ground[1], S.ground[2]), t = (S.tone ??= new Float32Array(n).fill(1));
    for (let q = from; q < to; q++) { const k = touched[q]; t[k] = S.owners[own[k]].green ? 1 - A[k] + lightness(R[k], G[k], B[k]) / lawn : -1; }
}
function calmPixels(S, from, to) {
    const { touched, A, R, G, B, w, n } = S.C, t = S.tone;
    for (let q = from; q < to; q++) {
        const k = touched[q], v = t[k];
        if (v < 0 || (v > 1 - LEVEL_WITH && v < 1 + LEVEL_WITH) || k < w || k >= n - w || k % w === 0 || k % w === w - 1) continue;
        const calm = calmed(t, k, w), drawn = v - 1 + A[k];
        if (calm === v || drawn < 0.01) continue;
        const m = Math.max(0, drawn + calm - v) / drawn;
        R[k] *= m; G[k] *= m; B[k] *= m;
    }
}

/** Who draws: a thing or a mob, what its surfaces and its pixels' words say of it. @returns {number} its number, 0: there are too many */
function owner(S, type, x, y, z, light, emissive, entity, heat) {
    const id = S.owners.length;
    if (id > 65000) return 0;
    S.owners.push({ type, x, y, z, light, emissive, entity, heat, ids: [0, 0, 0, 0, 0, 0], albedo: entity ? 160 : albedoOf(bare(type)), word: 0, green: false });
    return id;
}

// ---- one cell ----
function drawCell(S, q, d2) {
    const C = S.C, k = kindOf(q.type), x = q.x - C.ex, y = q.y - C.ey, z = q.z - C.ez;
    const depth = Math.max(0.3, (x + 0.5) * C.f.x + (y + 0.5) * C.f.y + (z + 0.5) * C.f.z);
    if (k.fam === "plant") { drawPlant(S, q, k, x + q.ox, y - q.sink, z + q.oz, 16 * C.pix * depth); return; }
    const px = 16 * C.pix * depth * SHARP;
    const s = shapeOf(k.fam, k.name, k.fam === "lily" ? padTurn(q.x, q.y, q.z) : q.v); if (s === null) return;
    const o = owner(S, q.type, q.x + 0.5, q.y + 0.5, q.z + 0.5, q.light, s.emissive === true, false, thinHeat(k.fam, k.name));
    if (o === 0) return;
    const tint = s.colour ? [s.colour[0] / 255, s.colour[1] / 255, s.colour[2] / 255] : s.tinted ? tintAt(S, q, x + 0.5, y, z + 0.5) : null, bias = s.keep ? 1 + 0.1 / Math.sqrt(d2) : 1;
    if (s.far !== null && px > s.farAt) {
        if (Array.isArray(s.far)) for (const f of s.far) quad(C, f, x, y, z, px, tint, o, bias);
        else { if (s.far.dot) { const [u, v, w, z0] = s.far.dot, size = Math.max(z0, 1.02 * C.pix * depth); billboard(C, s.far.glow, x + u, y + v - size / 2, z + w, size, size, 0, 1, null, o); } billboard(C, s.far.tex, x + s.far.x, y + s.far.y, z + s.far.z, s.far.w, s.far.h, px, s.far.k, tint, o, s.far.off ?? 0); }
        return;
    }
    for (const f of s.near) quad(C, f, x, y, z, px, tint, o, bias);
}
/** One flat picture of a cell at (x, y, z) from the eye. */
function quad(C, f, x, y, z, px, tint, o, bias) {
    const qx = f.q[0] + x, qy = f.q[1] + y, qz = f.q[2] + z, a = f.a, b = f.b;
    let nx, ny, nz;
    if (f.n !== null) {
        nx = f.n[0]; ny = f.n[1]; nz = f.n[2];
        if (qx * nx + qy * ny + qz * nz >= 0) return;   // seen from behind
    } else { nx = a[1] * b[2] - a[2] * b[1]; ny = a[2] * b[0] - a[0] * b[2]; nz = a[0] * b[1] - a[1] * b[0]; }
    const mx = qx + (a[0] + b[0]) / 2, my = qy + (a[1] + b[1]) / 2, mz = qz + (a[2] + b[2]) / 2;
    const c = Math.abs(mx * nx + my * ny + mz * nz) / Math.sqrt((mx * mx + my * my + mz * mz) * (nx * nx + ny * ny + nz * nz) + 1e-9);
    if (c < 0.004) return;
    const per = px * (f.tex.soft ?? 1) * Math.min(2, 1 / Math.sqrt(c));
    if (px < NEAR) C.pending.push([qx, qy, qz, a[0], a[1], a[2], b[0], b[1], b[2], f.tex, per, f.k, tint, o, bias]);
    else drawQuad(C, qx, qy, qz, a[0], a[1], a[2], b[0], b[1], b[2], f.tex, per, f.k, tint, o, bias);
}
/** A picture standing upright at (x, y, z) from the eye (the middle of its foot), turned to the eye. */
function billboard(C, tex, x, y, z, w, h, px, k, tint, o, off = 0) {
    const l = Math.hypot(x, z) || 1, ax = (-z / l) * w, az = (x / l) * w, m = 0.5 - off;
    drawQuad(C, x - ax * m, y, z - az * m, ax, 0, az, 0, h, 0, tex, px * (tex.w / 16 / w), k, tint, o, 1);
}
/** Crossed sheets span 0.9 of the cell each way; four-sheet crops stand a quarter in from each side. */
const X0 = 0.05, X1 = 0.95;
/** From this many texels a pixel across on a stalk of cane is drawn without its leaves. */
const LEAFY = 1.3;
/** From this many texels a pixel on a stalk is thinner than a pixel, and samples of its sheets would miss most of them: a block of cane is one sheet of whole pixels. */
const THREADS = 2.4, CANE_WIDE = 1.15;
/**
 * A clump of cane shows dark gaps between its stalks. With a stalk one or two pixels wide the other sheet's, just as bright, closed them to a green wall: so the sheet seen more from its edge is darker,
 * by GAPS wholly from the second of these widths of a pixel in texels on, not at all up to the first.
 */
const GAPS = 0.4, GAPS_FROM = [0.7, 1.1];
/** One of cane's two sheets (side 1 or -1), seen from the side the eye is on: a stalk's light half is always on the left. light: how bright it is. */
function upright(C, p, x, y, z, side, texels, light, tint, o) {
    const W = X1 - X0, mx = x + 0.5, mz = z + 0.5, turn = side * mx - mz, f = turn > 0 ? 1 : -1, ax = f * W, az = f * side * W;
    const c = Math.abs(turn) / (Math.SQRT2 * Math.hypot(mx, mz) + 1e-9), across = texels / (W * Math.SQRT2 * Math.max(c, 0.02));
    drawQuad(C, mx - ax / 2, y, mz - az / 2, ax, 0, az, 0, 1, 0, across < LEAFY ? p.tex : p.far(), 1, light, tint, o, 1);
}
function drawPlant(S, q, k, x, y, z, texels) {
    const C = S.C, p = plantOf(k.name, statesOf(k.name, q.v), cellHash(q.x, q.y, q.z));
    if (p === null) return;
    const h = p.tall ?? 1, o = owner(S, q.type, q.x + 0.5 + q.ox, q.y + h / 2, q.z + 0.5 + q.oz, q.light, false, false, thinHeat(k.fam, k.name));
    if (o === 0) return;
    let tint = p.own || p.dry ? null : tintAt(S, q, x + 0.5, y, z + 0.5);
    if (p.green) S.owners[o].green = true;
    if (p.own) { const c = typeColour(k.name); tint = [c[0] / 255, c[1] / 255, c[2] / 255]; }
    if (p.shape === "|") {
        const across = 16 * C.pix * Math.hypot(x + 0.5, z + 0.5), n = Math.max(2, Math.round((16 * CANE_WIDE) / across));   // the same for a whole column
        if (across > THREADS) { billboard(C, p.threads(n), x + 0.5, y, z + 0.5, (n * across) / 16, 1, 1, 1, tint, o); return; }
        const gaps = 1 - GAPS * Math.max(0, Math.min(1, (across - GAPS_FROM[0]) / (GAPS_FROM[1] - GAPS_FROM[0]))), edge = (x + 0.5) * (z + 0.5) > 0;   // (the sheet along x = z, side 1, has its edge to an eye that looks along it)
        upright(C, p, x, y, z, 1, texels, edge ? gaps : 1, tint, o); upright(C, p, x, y, z, -1, texels, edge ? 1 : gaps, tint, o);
        return;
    }
    if (p.shape === "#") {
        for (const e of [0.25, 0.75]) {
            drawQuad(C, x, y, z + e, 1, 0, 0, 0, h, 0, p.tex, 1, 1, tint, o, 1);
            drawQuad(C, x + e, y, z, 0, 0, 1, 0, h, 0, p.tex, 1, 1, tint, o, 1);
        }
        return;
    }
    drawQuad(C, x + X0, y, z + X0, X1 - X0, 0, X1 - X0, 0, h, 0, p.tex, 1, 1, tint, o, 1);
    drawQuad(C, x + X1, y, z + X0, X0 - X1, 0, X1 - X0, 0, h, 0, p.tex, 1, 1, tint, o, 1);
    if (p.face) {   // the sunflower's head looks east and a little up
        const fx = x + 0.62, fy = y + 0.98, front = -fx * 0.94 - (fy + 0.45) * 0.34 > 0;
        drawQuad(C, fx, fy, z + 0.98, 0, 0, -0.96, -0.32, 0.9, 0, p.face[front ? 0 : 1], 1, 1, null, o, 1);
    }
}

// ---- one mob ----
/** Side d (0 up, 1 down, 2 back, 3 front, 4 and 5 the flanks) of the box b, in 1/16: its lower left corner seen from outside, its width, its height, both in texels. */
const corner = (b, d) => {
    const X = b[3] - b[0], Y = b[4] - b[1], Z = b[5] - b[2];
    switch (d) {
        case 0: return [b[0], b[4], b[5], X, 0, 0, 0, 0, -Z, X, Z];
        case 1: return [b[0], b[1], b[2], X, 0, 0, 0, 0, Z, X, Z];
        case 2: return [b[3], b[1], b[2], -X, 0, 0, 0, Y, 0, X, Y];
        case 3: return [b[0], b[1], b[5], X, 0, 0, 0, Y, 0, X, Y];
        case 4: return [b[3], b[1], b[5], 0, 0, -Z, 0, Y, 0, Z, Y];
        default: return [b[0], b[1], b[2], 0, 0, Z, 0, Y, 0, Z, Y];
    }
};
/** The two sides that are seen differ at least by this in brightness. */
const MOB_EDGE = 0.11;
function drawMob(S, e, d2) {
    const C = S.C, m = mobModel(e) ?? boxModel(e), H = e.max.y - e.min.y, cx = (e.min.x + e.max.x) / 2, cz = (e.min.z + e.max.z) / 2, fy = e.min.y;
    const depth = Math.max(0.3, (cx - C.ex) * C.f.x + (fy + H / 2 - C.ey) * C.f.y + (cz - C.ez) * C.f.z);
    const o = owner(S, e.type, cx, fy + H / 2, cz, e.light ?? 15, false, true, HEAT_BODY);
    if (o === 0) return;
    let top = 0; for (const p of m.parts) if (p.b[4] > top) top = p.b[4];
    const size = m.adult > 0 ? H / m.adult : (16 * H) / top, u = size / 16, th = ((m.still ? 0 : e.yaw ?? 0) * Math.PI) / 180, cs = Math.cos(th), sn = Math.sin(th), px = (16 * C.pix * depth * SHARP) / size;
    // the eye in the model's own frame, in its 1/16
    const rx = C.ex - cx, ry = C.ey - fy, rz = C.ez - cz, ix = (rx * cs + rz * sn) / u, iy = ry / u, iz = (-rx * sn + rz * cs) / u;
    // sides facing north and south 0.8, east and west 0.6 as on blocks (the game's farm: a pig's two sides 0.78 and 0.62 of its back), turned ones between; the two that
    // are seen never less than MOB_EDGE apart: at 45 degrees both are 0.7, and the edge between them was gone
    const lean = cs * cs - sn * sn, side = 0.1 * (Math.abs(lean) < MOB_EDGE * 5 ? (lean < 0 ? -MOB_EDGE * 5 : MOB_EDGE * 5) : lean), kz = 0.7 + side, kx = 0.7 - side;
    for (const p of m.parts) {
        if ((p.small && px > 2) || (p.thin && px > 4)) continue;
        const b = p.b;
        for (let d = 0; d < 6; d++) {
            if (d === 0 ? iy <= b[4] : d === 1 ? iy >= b[1] : d === 2 ? iz >= b[2] : d === 3 ? iz <= b[5] : d === 4 ? ix <= b[3] : ix >= b[0]) continue;
            const c = corner(b, d), t = p.art(d, Math.max(1, Math.round(c[9])), Math.max(1, Math.round(c[10])));
            const X = c[0] * u, Z = c[2] * u, ax = c[3] * u, az = c[5] * u, bx = c[6] * u, bz = c[8] * u;
            // how slanted the face is seen
            const mx = c[0] + (c[3] + c[6]) / 2 - ix, my = c[1] + (c[4] + c[7]) / 2 - iy, mz = c[2] + (c[5] + c[8]) / 2 - iz, l = Math.hypot(mx, my, mz) || 1, w = Math.abs(d < 2 ? my : d < 4 ? mz : mx) / l;
            if (w < 0.01) continue;
            /** @type {import("./raster.js").Quad} */
            const quad = [X * cs - Z * sn - rx, c[1] * u - ry, X * sn + Z * cs - rz, ax * cs - az * sn, c[4] * u, ax * sn + az * cs, bx * cs - bz * sn, c[7] * u, bx * sn + bz * cs, t, px * Math.min(2, 1 / Math.sqrt(w)),
                d === 0 ? 1 : d === 1 ? SHADE[1] : d < 4 ? kz : kx, null, o, 1];
            if (px < NEAR) C.pending.push(quad); else drawQuad(C, ...quad);
        }
    }
    if (S.options.shadows && m.shadow > 0 && px < 6) drawShadow(C, cx, fy, cz, m.shadow * Math.min(1.2, size) * 1.05, 0.5);
}

// ---- from the canvas to the frame's tables ----
const clear = (ov, s) => ov === null || (ov.water === 0 && (ov.flags & 1) === 0 && ov.albedo === s.albedo && ov.fc === s.fc);

function settlePixel(S, k) {
    const C = S.C, P = S.P, A = C.A[k], rec = S.rec0, s0 = rec.surfaces[rec.sid[k]], ov = rec.over[k] ? rec.overs[rec.over[k]] : null, o = S.owners[C.own[k]], plain = s0.kind >= KIND_BLOCK && clear(ov, s0);
    if (o.emissive ? A < 0.2 : plain ? A < 0.5 : A < 0.2) { if (plain && A > 0.02) clonePixel(S, k); return; }
    const i = k % C.w, j = (k - i) / C.w, x = C.vx + i * C.ix + j * C.jx, y = C.vy + i * C.iy + j * C.jy, z = C.vz + i * C.iz + j * C.jz;
    // a plane through the thing, square to the axis this ray follows most: the ray always meets it
    const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z), dir = ay > ax && ay > az ? (y < 0 ? UP : DOWN) : az >= ax ? (z < 0 ? SOUTH : NORTH) : x < 0 ? EAST : WEST;
    let id = o.ids[dir];
    if (id === 0) {
        const e = dir < 2 ? C.ey : dir < 4 ? C.ez : C.ex, at = (dir < 2 ? o.y : dir < 4 ? o.z : o.x) - e, sign = dir === UP || dir === SOUTH || dir === EAST ? -1 : 1, far = Math.hypot(o.x - C.ex, o.y - C.ey, o.z - C.ez);
        const plane = e + sign * Math.max(at * sign, far * 0.3, 0.05);
        id = P.rec.surfaces.length;
        if (id > 65535) return;
        P.rec.surfaces.push({ kind: o.entity ? KIND_ENTITY : KIND_BLOCK, type: o.type, dir, plane, part: OWNER, tag: 0, tint: null, albedo: o.albedo, fc: 0, flags: o.emissive ? FLAG_EMISSIVE : 0, heat: o.heat, cell: null, ent: -1, mp: -1, dc: 0, S, o });
        o.ids[dir] = id;
        o.word = ((o.entity ? KIND_ENTITY : KIND_BLOCK) << 30) | (o.albedo << 22) | (((o.light >> 4) & 15) << 18) | ((o.light & 15) << 14) | (o.heat << 11) | (o.emissive ? FLAG_EMISSIVE : 0);
    }
    if (sunk(C, k)) {   // in the water: its surface, its light and its colour stay in front (air.js through)
        P.rec.sid[k] = id; P.words[k] = ((o.word & ~LIGHT) | (S.words0[k] & (LIGHT | FLAG_WATER | FLAG_GLASS)) | (depthCode(C.Z[k] * Math.sqrt(x * x + y * y + z * z)) << 4)) >>> 0;
        return;
    }
    P.rec.sid[k] = id; P.rec.light[k] = o.light; if (S.plane0 !== null) P.plane[k] = 0;
    // a window in front of the thing stays in front
    let over = 0;
    if (ov !== null && ov.glass !== 0 && surfaceDepth(C, rec.surfaces[ov.glass], k) < C.Z[k]) over = overId(P.rec, ov.glass, 0, o.albedo, 0, o.emissive ? FLAG_EMISSIVE : 0);
    P.rec.over[k] = over;
    P.words[k] = (o.word | (depthCode(C.Z[k] * Math.sqrt(x * x + y * y + z * z)) << 4)) >>> 0;
}
/** The surface behind stays, painted with a little of ours on it or in a shadow. */
function clonePixel(S, k) {
    const P = S.P, id0 = S.rec0.sid[k], s0 = S.rec0.surfaces[id0];
    if (s0.kind < KIND_BLOCK) return;
    let id = S.clones.get(id0);
    if (id === undefined) {
        id = P.rec.surfaces.length;
        if (id > 65535) return;
        P.rec.surfaces.push({ ...s0, part: CLONE, S, id0 });
        S.clones.set(id0, id);
    }
    P.rec.sid[k] = id;
}

// ---- the painters ----
/** The colour of surface id0 under the ray of `p`, through its own painter, without light and haze. */
function behind(S, id0, k, p, out) {
    const P = S.P, q = infoOf(P, id0), b = q.base, pt = S.pt;
    out[0] = b[0]; out[1] = b[1]; out[2] = b[2];
    if (q.painter === null || !pointOn(q.s, P.eye, p.d, P.pix, pt, P.rec.entities)) return;
    pt.i = P.p.i; pt.j = P.p.j; pt.light = S.rec0.light[k];
    q.painter.color(q.s, pt, b, out);
}
/** The finished colour (light and haze in it) of what is behind: water, sky, haze. */
function finished(S, i, j, out) {
    const P = S.P;
    S.under ??= { ...P, rec: S.rec0, words: S.words0, plane: S.plane0, p: createPoint(), pw: createPoint(), pg: createPoint(), ps: createPoint(), c: [0, 0, 0], tmp: [0, 0, 0], f: [0, 0, 0], over: undefined, info: P.info, overBase: P.overBase.slice(0, S.rec0.overs.length * 2), stats: { painted: 0, unseen: 0, through: 0 } };
    picturePixel(S.under, i, j, out);
}
const factors = (P, s, p, light, out) => { if (P.air.factors) P.air.factors(P, s, p, light, out); else today.factors(P, s, p, light, out); };

const ownerPainter = (S, o) => ({
    color(s, p, base, out) {
        const P = S.P, C = S.C, i = P.p.i, j = P.p.j, k = j * P.w + i, A = C.A[k], bg = S.bg, f = S.f, wet = sunk(C, k);
        if (wet) p.t = C.Z[k] * rayLength(C, k);   // the water's colour deepens with the way to the thing itself, not to its plane
        if (A >= 0.996) { out[0] = C.R[k]; out[1] = C.G[k]; out[2] = C.B[k]; return; }
        const rec = S.rec0, id0 = rec.sid[k], s0 = rec.surfaces[id0], ov = rec.over[k] ? rec.overs[rec.over[k]] : null;
        if (wet && s0.kind < KIND_BLOCK) { bg[0] = C.R[k] / A; bg[1] = C.G[k] / A; bg[2] = C.B[k] / A; }   // no bed was found
        else if (wet) behind(S, id0, k, p, bg);
        else if (s0.kind >= KIND_BLOCK && clear(ov, s0)) {
            behind(S, id0, k, p, bg);
            const sh = C.shade ? 1 - C.shade[k] : 1; bg[0] *= sh; bg[1] *= sh; bg[2] *= sh;
            if (o.emissive && !(s0.flags & FLAG_EMISSIVE)) { factors(S.lamp ??= { ...P, rec, plane: S.plane0 }, s0, S.pt, rec.light[k], f); bg[0] *= f[0]; bg[1] *= f[1]; bg[2] *= f[2]; }
        } else {
            finished(S, i, j, bg);
            if (!o.emissive) { factors(P, s, p, o.light, f); bg[0] = Math.min(1.5, bg[0] / Math.max(0.03, f[0])); bg[1] = Math.min(1.5, bg[1] / Math.max(0.03, f[1])); bg[2] = Math.min(1.5, bg[2] / Math.max(0.03, f[2])); }
        }
        const m = 1 - A;
        out[0] = C.R[k] + m * bg[0]; out[1] = C.G[k] + m * bg[1]; out[2] = C.B[k] + m * bg[2];
    },
});
const clonePainter = (S, id0) => ({
    color(s, p, base, out) {
        const P = S.P, C = S.C, k = P.p.j * P.w + P.p.i, q = infoOf(P, id0), m = (1 - C.A[k]) * (C.shade ? 1 - C.shade[k] : 1);
        if (q.painter !== null) q.painter.color(q.s, p, q.base, out);
        out[0] = C.R[k] + m * out[0]; out[1] = C.G[k] + m * out[1]; out[2] = C.B[k] + m * out[2];
    },
});
/** @param {any} s a surface of ours, or any other's @returns the painter, or null: patterns.js gives it */
export const painterOf = (s) => (s.part === OWNER && s.o ? ownerPainter(s.S, s.o) : s.part === CLONE && s.S ? clonePainter(s.S, s.id0) : null);
