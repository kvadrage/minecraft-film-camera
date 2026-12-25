// The development of a frame that knows what its pixels are (surface.js): pose + pixel ray + plane give the point, the plug-ins give its colour, light and
// haze. Without a plug-in every step is 0.2.1's own (develop.js, with the cure for the false ground), so the picture is today's, code for code.
// air.base may correct the daylight colour of a surface before any painter takes it for its mean, air.code turns the finished colour of a pixel into its code
// (0.2.1: rgbCode), air.soft = [from, whole] softens far land between the drawing and the choice of codes (softPixels). The work is cut fine: the search for the
// frame's ground is a step of its own (frameGround, opt.ground), the drawing stops at any pixel (picturePixels).
// Order for a block or an entity: base (0.2.1's calibrated colour of that face, face shade included) -> painter (surfaces / shapes) -> x light -> haze.
import { prepareDevelop, bindFrame, developPixel, pixelColor, albedoColor, shadeOf, hazed, lightFactors, rgbCode } from "../develop.js";
import { KIND_SKY, KIND_HAZE, KIND_BLOCK, KIND_ENTITY, FLAG_EMISSIVE, FLAG_WATER, kindOf, depthOf, depthDistance } from "../pixel.js";
import { rayDir } from "../raymath.js";
import { fogFraction } from "../sky.js";
import { GLASS_DARKEN } from "./looks.js";
import { pointOn, createPoint } from "./surface.js";

// The rays of a picture: raymath.js's rayDir with what the pixels of a column and of a row share worked out once, and without a new object for every pixel.
// (sqrt for its hypot: the same ray to the last bit or the one beside it.)
/** @param {any} cam raymath.js rayCamera's */
export function raysOf(cam) {
    const { w, h, f, r, u, th, tv } = cam, X = new Float64Array(3 * w), Y = new Float64Array(3 * h);
    for (let i = 0; i < w; i++) { const s = (((i + 0.5) / w) * 2 - 1) * th; X[3 * i] = f.x + r.x * s; X[3 * i + 1] = f.y + r.y * s; X[3 * i + 2] = f.z + r.z * s; }
    for (let j = 0; j < h; j++) { const s = (1 - ((j + 0.5) / h) * 2) * tv; Y[3 * j] = u.x * s; Y[3 * j + 1] = u.y * s; Y[3 * j + 2] = u.z * s; }
    return { X, Y };
}
/** The unit ray through pixel (i, j), into d. */
export function rayInto(R, i, j, d) {
    const X = R.X, Y = R.Y; i *= 3; j *= 3; const x = X[i] + Y[j], y = X[i + 1] + Y[j + 1], z = X[i + 2] + Y[j + 2], l = 1 / Math.sqrt(x * x + y * y + z * z);
    d.x = x * l; d.y = y * l; d.z = z * l; return d;
}

/** 0.2.1's own steps, for a plug-in that changes only a part of them. All colours 0..1 per channel. */
export const today = Object.freeze({
    /** the colour of a sky or haze pixel */
    sky: (P, d, word, i, j, out) => pixelColor(P.ctx, word, i, j, out),
    /** the light's factors per channel for a packed light L << 4 | S */
    factors: (P, s, p, light, out) => lightFactors((light >> 4) & 15, light & 15, P.ctx.skyless, P.ctx.day, out),
    /** a lit colour c hazed at the distance t, into out */
    haze: (P, c, t, d, out) => hazed(P.ctx, c, t, out),
});

const packed = (kind, albedo, fc, flags) => ((kind << 30) | (albedo << 22) | (fc << 9) | flags) >>> 0;
/** 0.2.1's colour of a face in full daylight, its face shade included, 0..1 (what a painter must keep as its mean). */
export function baseColor(ctx, kind, albedo, fc, flags, out) {
    const w = packed(kind, albedo, fc, flags), k = flags & FLAG_EMISSIVE ? 1 : shadeOf(ctx, w);
    albedoColor(ctx, w, out);
    out[0] *= k; out[1] *= k; out[2] *= k;
    return out;
}

/** The ground past the capture's reach as 0.2.1 finds it: a height and a word, so the same for any size this record is drawn at. */
export function frameGround(frame, header) { const ctx = prepareDevelop(header, "color"); bindFrame(ctx, frame.words); return ctx.ground; }
/**
 * @param {{ words: ArrayLike<number>, rec: any }} frame captureResult() of a recording capture or openFilmSteps()'s
 * @param {Record<string, any>} header its header: w, h, eye, yaw, pitch, vfov, tod, wx, dim, biome, uw
 * @param {{ surfaces?: any, shapes?: any, air?: any }} [plug] @param {{ taps?: number, ground?: any, air?: import("./settings.js").AirOptions }} [opt] taps 2: the painters at 2 x 2 places of every pixel; ground: frameGround's answer, else it is searched for here; air: the setting's options
 */
export function preparePicture(frame, header, plug = {}, opt = {}) {
    const ctx = prepareDevelop(header, "color"), rec = frame.rec, e = header.eye;
    if (opt.ground === undefined) bindFrame(ctx, frame.words); else { ctx.words = frame.words; ctx.ground = opt.ground; }
    const P = {
        ctx, header, rec, words: frame.words, w: header.w, h: header.h, eye: { x: e[0], y: e[1], z: e[2] }, pix: (2 * ctx.cam.tv) / header.h,
        surfaces: plug.surfaces ?? null, shapes: plug.shapes ?? null, air: plug.air ?? {}, taps: opt.taps ?? 1,
        /** per surface: its base colour and its painter, made when first met */ info: new Array(rec.surfaces.length), overBase: new Array(rec.overs.length * 2),
        rays: raysOf(ctx.cam), d: { x: 0, y: 0, z: 1 }, p: createPoint(), pw: createPoint(), pg: createPoint(), ps: createPoint(), c: [0, 0, 0], tmp: [0, 0, 0], f: [0, 0, 0], stats: { painted: 0, unseen: 0, through: 0 },
        /** for the air plug-in */ plane: rec.extra, state: null, /** how far the block just drawn in the open lies; 0: anything else */ t: 0, /** the codes found so far (softPixels) */ codes: null, soft: softOf(plug.air?.soft, (2 * ctx.cam.tv) / header.h),
        // today's light factors by L << 4 | S and today's haze share by depth code, each worked out once
        lit: new Float64Array(768).fill(-1), fog: Float64Array.from({ length: 32 }, (_, dc) => fogFraction(ctx.env, depthDistance(dc))),
    };
    P.air.prepare?.(P, opt.air);
    P.surfaces?.prepare?.(P);
    P.shapes?.prepare?.(P);
    return P;
}

/** The base colour and the painter of surface number `id`. A part (part > 0) or an entity is asked of the shapes plug-in first. */
export function infoOf(P, id) {
    let q = P.info[id];
    if (q === undefined) {
        const s = P.rec.surfaces[id], entity = s.kind === KIND_ENTITY, base = baseColor(P.ctx, s.kind, s.albedo, s.fc, s.flags, [0, 0, 0]);
        P.air.base?.(P, s, base);
        let painter = null;
        if ((s.part > 0 || entity) && P.shapes?.painterOf) painter = P.shapes.painterOf(s) ?? null;
        if (painter === null && P.surfaces?.of) { const o = P.surfaces.of(s.type, entity) ?? null; painter = o && o.color ? o : null; }
        q = P.info[id] = { s, base, painter };
    }
    return q;
}

/** The painted colour (no light, no haze) of surface `id` under a pixel into out; p is filled. @returns {boolean} whether the point is known */
export function paint(P, id, o, d, i, j, p, out) {
    const q = infoOf(P, id), b = q.base, seen = pointOn(q.s, o, d, P.pix, p, P.rec.entities);
    p.i = i; p.j = j;
    out[0] = b[0]; out[1] = b[1]; out[2] = b[2];
    if (!seen) { P.stats.unseen++; return false; }
    if (q.painter === null) return true;
    P.stats.painted++;
    if (P.taps < 2) { q.painter.color(q.s, p, b, out); return true; }
    // the painter at taps x taps places of the pixel, on the same plane
    const n = P.taps, t = P.tmp, ps = P.ps; let r = 0, g = 0, bl = 0, m = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        if (!pointOn(q.s, o, rayDir(P.ctx.cam, i - 0.5 + (x + 0.5) / n, j - 0.5 + (y + 0.5) / n), P.pix / n, ps, P.rec.entities)) continue;
        t[0] = b[0]; t[1] = b[1]; t[2] = b[2];
        ps.light = p.light;
        q.painter.color(q.s, ps, b, t); r += t[0]; g += t[1]; bl += t[2]; m++;
    }
    if (m > 0) { out[0] = r / m; out[1] = g / m; out[2] = bl / m; }
    return true;
}

/** Is a block's or an entity's pixel drawn by 0.2.1's own rules alone: no painter for its surface, nothing of the air plug-in's in its way? */
function untouched(P, k) {
    const n = P.rec.over[k], q = infoOf(P, P.rec.sid[k]);
    if (n === 0) return q.painter === null;
    if (P.air.through) return false;
    const ov = P.rec.overs[n], s = q.s;
    return q.painter === null || !(ov.water === 0 && (ov.flags & FLAG_WATER) === 0 && ov.albedo === s.albedo && ov.fc === s.fc);
}

/** The colour of pixel (i, j), 0..1 per channel, into out. */
export function picturePixel(P, i, j, out) {
    const k = j * P.w + i, word = P.words[k] >>> 0, kind = kindOf(word), rec = P.rec, air = P.air, o = P.eye, d = rayInto(P.rays, i, j, P.d);
    if (kind === KIND_SKY || kind === KIND_HAZE) { (air.sky ?? today.sky)(P, d, word, i, j, out); if (rec.over[k] !== 0) throughGlass(P, rec.surfaces[rec.overs[rec.over[k]].glass], o, d, out); return; }
    const id = rec.sid[k], s = rec.surfaces[id], ov = rec.over[k] ? rec.overs[rec.over[k]] : null, light = rec.light[k], c = P.c, p = P.p, f = P.f;
    p.light = light;
    const clear = ov !== null && ov.water === 0 && (ov.flags & FLAG_WATER) === 0 && ov.albedo === s.albedo && ov.fc === s.fc;
    let seen = false, flags = s.flags;
    if (ov !== null && air.through) {
        // behind water or glass: the air plug-in puts it together; it answers with the distance to haze at (or -1: as 0.2.1 does)
        const q = P.over ??= { behind: null, point: p, color: [0, 0, 0], water: null, waterPoint: P.pw, glass: null, glassPoint: P.pg, over: null, light: 0, d: null, k: 0, base: null };
        q.over = ov; q.light = light; q.d = d; q.k = k; q.behind = s.kind >= KIND_BLOCK ? s : null; p.seen = false;
        if (q.behind !== null) {
            const r = infoOf(P, id), b = q.base = r.base;
            if (ov.water !== 0 && air.drawsBed?.(P, s)) { q.color[0] = b[0]; q.color[1] = b[1]; q.color[2] = b[2]; seen = pointOn(r.s, o, d, P.pix, p, null); } else seen = paint(P, id, o, d, i, j, p, q.color);
        }
        // (a finer pixel's own ray may pass the edge-on side of falling water it was given: that lies as far as what is behind it)
        q.water = ov.water ? rec.surfaces[ov.water] : null; if (q.water && !pointOn(q.water, o, d, P.pix, P.pw, rec.entities)) P.pw.t = seen ? p.t : depthDistance(depthOf(word));
        q.glass = ov.glass ? rec.surfaces[ov.glass] : null; if (q.glass) pointOn(q.glass, o, d, P.pix, P.pg, rec.entities);
        const at = air.through(P, q, c);
        P.stats.through++;
        if (at >= 0) { if (air.haze) air.haze(P, c, at, d, out); else today.haze(P, c, at, d, out); return; }
        if (clear) { c[0] = q.color[0]; c[1] = q.color[1]; c[2] = q.color[2]; } else { overBase(P, ov, kind, rec.over[k], c); flags = ov.flags; seen = false; }
    } else if (ov === null || clear) seen = paint(P, id, o, d, i, j, p, c);   // in the open, or behind clear glass (0.2.1 draws that as it is)
    else { overBase(P, ov, kind, rec.over[k], c); flags = ov.flags; }
    if (!(flags & FLAG_EMISSIVE)) {
        if (air.factors) { air.factors(P, s, p, light, f); c[0] *= f[0]; c[1] *= f[1]; c[2] *= f[2]; }
        else {
            const L = P.lit, q = (light & 255) * 3;
            if (L[q] < 0) { today.factors(P, s, p, light, f); L[q] = f[0]; L[q + 1] = f[1]; L[q + 2] = f[2]; }
            c[0] *= L[q]; c[1] *= L[q + 1]; c[2] *= L[q + 2];
        }
    }
    // the exact distance where the point is known, else its depth code's (32 steps), which 0.2.1 hazes by
    if (air.haze) { const t = seen ? p.t : depthDistance(depthOf(word)); if (ov === null && kind === KIND_BLOCK) P.t = t; air.haze(P, c, t, d, out); return; }
    const q = P.fog[depthOf(word)], g = P.ctx.env.fog; let x = c[0], y = c[1], z = c[2];
    if (q > 0) { x += (g[0] / 255 - x) * q; y += (g[1] / 255 - y) * q; z += (g[2] / 255 - z) * q; }
    out[0] = x < 0 ? 0 : x > 1 ? 1 : x; out[1] = y < 0 ? 0 : y > 1 ? 1 : y; out[2] = z < 0 ? 0 : z > 1 ? 1 : z;
}
/** The sky and the haze behind a tinting glass: 0.2.1's rule for what is behind one (capture_plan.js glassTint), which had no place for it in a word. */
function throughGlass(P, g, o, d, out) { if (g && g.tint) if (P.air.glass) { pointOn(g, o, d, P.pix, P.pg, P.rec.entities); P.air.glass(P, g, P.pg, out); } else for (let n = 0; n < 3; n++) out[n] *= 1 - GLASS_DARKEN * (1 - g.tint[n] / 255); }
/** 0.2.1's mixed colour of a pixel behind water or a tinting glass. */
function overBase(P, ov, kind, n, out) {
    const b = P.overBase[n * 2 + (kind === KIND_ENTITY ? 1 : 0)] ??= baseColor(P.ctx, kind, ov.albedo, ov.fc, ov.flags, [0, 0, 0]);
    out[0] = b[0]; out[1] = b[1]; out[2] = b[2];
}

/**
 * Far land, softened. A pixel is one ray; where it covers half a block and more, that ray meets one step of a slope out of several, a lit one or a dark one, and a hillside
 * comes out as specks where the game's screen, much finer, reads as a slope. So there a pixel takes from its four neighbours, half as much from each as from itself, as far as they are land at about
 * its own distance (SOFT_NEAR of it): the more the farther, nothing up to `from` blocks a pixel, wholly from `whole` on. Outlines against water, animals and nearer land stay. The sky beside it
 * and over it gives half a share: a hill's edge ends softly instead of in teeth of a pixel; the sky's own pixels stay as they are.
 */
const SOFT_NEAR = 0.25, HALF = 0.5;
const softOf = (o, pix) => (o ? { from: o[0] / pix, whole: o[1] / pix, /** distance, red, green, blue of the far pixels: made one by one (moreSoft), or by the first pixels drawn */ t: null, r: null, g: null, b: null } : null);
/** Makes the next table of the softening. @returns {boolean} whether there are more to make */
export function moreSoft(P) { const s = P.soft; if (s === null) return false; for (const k of ["t", "r", "g", "b"]) if (s[k] === null) { s[k] = new Float32Array(P.w * P.h); return k !== "b"; } return false; }
/** The pixels [k0, k1) of far land, once all are drawn: softened, then their codes. @param {any} P @param {Uint16Array} out @param {number} k0 @param {number} k1 */
export function softPixels(P, out, k0, k1) {
    const { soft, w, h, air, words } = P, rgb = P.rgb ??= [0, 0, 0]; P.codes = out; if (soft === null) return; const { t: T, r: R, g: G, b: B, from, whole } = soft;
    for (let k = k0; k < k1; k++) {
        const t = T[k]; if (t < from) continue;
        const j = (k / w) | 0, i = k - j * w; let r = R[k], g = G[k], b = B[k];
        if (i > 0 && j > 0 && i < w - 1 && j < h - 1) {
            const lo = t * (1 - SOFT_NEAR), hi = t * (1 + SOFT_NEAR); let x = r, y = g, z = b, m = 1, q = k - 1, u = T[q], sky = 0;
            if (u >= lo && u <= hi) { x += HALF * R[q]; y += HALF * G[q]; z += HALF * B[q]; m += HALF; } else if (u === 0 && words[q] >>> 30 < KIND_BLOCK) sky = 1;
            q = k + 1; u = T[q]; if (u >= lo && u <= hi) { x += HALF * R[q]; y += HALF * G[q]; z += HALF * B[q]; m += HALF; } else if (u === 0 && words[q] >>> 30 < KIND_BLOCK) sky |= 2;
            q = k - w; u = T[q]; if (u >= lo && u <= hi) { x += HALF * R[q]; y += HALF * G[q]; z += HALF * B[q]; m += HALF; } else if (u === 0 && words[q] >>> 30 < KIND_BLOCK) sky |= 4;
            q = k + w; u = T[q]; if (u >= lo && u <= hi) { x += HALF * R[q]; y += HALF * G[q]; z += HALF * B[q]; m += HALF; }
            if (sky !== 0) for (let n = 0; n < 3; n++) if (sky & (1 << n)) { picturePixel(P, n === 0 ? i - 1 : n === 1 ? i + 1 : i, n === 2 ? j - 1 : j, rgb); x += HALF * rgb[0]; y += HALF * rgb[1]; z += HALF * rgb[2]; m += HALF; }
            const s = t >= whole ? 1 : (t - from) / (whole - from); r += (x / m - r) * s; g += (y / m - g) * s; b += (z / m - b) * s;
        }
        rgb[0] = r; rgb[1] = g; rgb[2] = b; P.t = t; out[k] = air.code(P, rgb, i, j);
    }
}

/** Develops the pixels [k0, k1), row by row, into out (TC codes, w x h). Pixels no plug-in touches go 0.2.1's way (one word, one colour). Far land is left to softPixels. */
export function picturePixels(P, out, k0, k1) {
    const rgb = P.rgb ??= [0, 0, 0], { ctx, words, w, air, soft } = P, near = soft === null ? Infinity : soft.from * (1 - SOFT_NEAR), memo = ctx.memo, plain = !air.factors && !air.haze && !air.code;
    if (soft !== null && soft.b === null) while (moreSoft(P));
    for (let k = k0, j = (k0 / w) | 0, i = k0 - j * w; k < k1; k++, i++) {
        if (i === w) { i = 0; j++; }
        const word = words[k] >>> 0, kind = word >>> 30;
        if (kind < KIND_BLOCK ? !air.sky && !air.code : plain && untouched(P, k)) {
            if (kind < KIND_BLOCK && ((kind === KIND_SKY && !ctx.skyFlat) || (kind === KIND_HAZE && ctx.hazeSky))) { out[k] = developPixel(ctx, word, i, j, rgb); continue; }
            let code = memo.get(word);
            if (code === undefined) { code = developPixel(ctx, word, i, j, rgb); memo.set(word, code); }
            out[k] = code;
            continue;
        }
        P.t = 0; picturePixel(P, i, j, rgb);
        if (P.t >= near) { soft.t[k] = P.t; soft.r[k] = rgb[0]; soft.g[k] = rgb[1]; soft.b[k] = rgb[2]; if (P.t >= soft.from) continue; }
        out[k] = air.code ? air.code(P, rgb, i, j) : rgbCode(rgb[0], rgb[1], rgb[2]);
    }
}
export function pictureRows(P, out, y0, y1) { picturePixels(P, out, y0 * P.w, y1 * P.w); }
/** The whole picture. @returns {Uint16Array} TC codes */
export function developPicture(frame, header, plug, opt) {
    const P = preparePicture(frame, header, plug, opt), out = new Uint16Array(P.w * P.h);
    pictureRows(P, out, 0, P.h); softPixels(P, out, 0, out.length);
    return out;
}
