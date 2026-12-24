// Surfaces plug-in: a pattern of our own on block faces, filtered by what a pixel covers. The drawing is in tiles.js, which block wears what in families.js.
//
// A pixel's cover on a face is a box: its width at that distance (p.foot), drawn out along each of the face's axes by how slantwise the ray meets it. The
// pattern's mean over that box comes from prefix sums: four reads, whatever the size. So a near face shows its texels, a far one fades to its calibrated
// colour, and nothing in between flickers: the average is of the whole box, never of one point in it.
import { familyOf } from "./families.js";
import { groundOf, lying } from "./grounds.js";
import { LEAF_TEXTURE, LEAF_SHADE } from "./looks.js";
import { today } from "./picture.js";
import { tile, SUB, STRIDE } from "./tiles.js";

/** How wide the box is against the pixel (1 = the pixel itself), and how strong the patterns are against the measured contrasts. */
export const WIDTH = 1, STRENGTH = 1;
/**
 * true: every measured block lies on its measured colour (grounds.js). false: only bricks do, whose mortar is drawn against the true red of the brick; for all others
 * the pattern is a factor of mean 1 on 0.2.1's own colour. Over the 14 exam views the two score alike (dE 5.099 and 5.104); true is on, for earth, sand sides and birch planks then have their own colour.
 */
export const GROUNDS = true;
/** The biome tint as the game draws it on grass (0.2.1's TINT_TEXTURE), and the shade of a north / south and an east / west side. */
const TINT_TEXTURE = [0.519, 0.567, 0.5], SIDE = [0, 0, 0.8, 0.8, 0.6, 0.6, 0.8, 0.8];

/** Before the first row. */
export function prepare(P) {
    P.p.green = new Float32Array(512); P.p.frame = P; P.p.given = typeof P.air?.base === "function";   // leaves, by the light a pixel keeps: green against red in that light, and how bright green gets (greenAt)
}

// ── the box of a pixel ──────────────────────────────────────────────────────────────────────────────────────────────
// Kept in module variables: one call finds it, the planes of a tile are then read at the same place.
let A = 0, B = 0, C = 0, D = 0, AREA = 1, OVER_U = false, OVER_V = false, E0 = 0, E1 = 0;
/**
 * Patterns without a direction (turned from block to block: earth, stone, sand) are looked at through a wider box as soon as a texel shrinks to a pixel: from 0.35
 * texels a pixel on, twice as wide at one texel. Such blotches cannot lie where the game's lie, so at the size of a pixel they are only noise. Near faces stay
 * crisp; boards, bricks and other joints, which do lie where they should, and leaves, whose crowns must stay mottled, are not widened.
 */
const LOOSE_FROM = 0.35 / 16, LOOSE_MOST = 1.5, LOOSE_RISE = (LOOSE_MOST - 1) / (1 / 16 - LOOSE_FROM);
/**
 * Far away. Bricks and boards lie in courses of four texels: where a pixel covers more than one texel, the joint between two neighbours is lost and leaves dashes, while the
 * courses still show at two texels a pixel. So from ROWS_FROM on the box grows along the course, and at ROWS_WHOLE it is all of it: what is left is rows.
 * Squared stones, twice as long and twice as high as a brick (WIDE), do so at twice the distance.
 * And every pattern goes at last: averaged over many texels it is a step or two of colour, and the nearest codes of two such colours may differ in hue: dots on a far roof.
 * FADE: where a pattern begins to go and where it is gone, in blocks a pixel (at 240 x 180 a block is 0.0064 x its distance: 0.08 ... 0.16 = 12 ... 25 blocks), by what its marks are:
 * texels, courses and frames round the whole block (FRAMED), marks as large as half a block.
 * (Tried on the exam: 0.11 ... 0.22 and 0.16 ... 0.32 for all: the same colour error, a little more grain.)
 */
const ROWS_FROM = 1 / 16, ROWS_WHOLE = 0.11, FADE = [[0.08, 0.16], [0.14, 0.24], [0.24, 0.4]];
const COURSES = new Set(["bricks", "setts", "slabs", "planks", "courses"]), WIDE = new Set(["ashlar", "mossAshlar"]), FRAMED = new Set(["polished", "slabEdge", "crate"]), LARGE = new Set(["birch", ...WIDE]);
function fadeOf(foot, far) { const f = FADE[far], a = f[0]; return foot <= a ? 1 : foot >= f[1] ? 0 : (f[1] - foot) / (f[1] - a); }

/**
 * The box of quarter texels pixel p covers on its block face. false: the whole block or more, only the mean is left.
 * @param {any} p @param {number} dir @param {number} turn 1 = the pattern's upright runs along u @param {number} loose 0 fixed, 1 turned and mirrored by the cell, 2 mirrored, 3 as 1 but never widened (leaves), 4 courses: rows where the pixel is wide, 5 the same of twice the size
 */
function box(p, dir, turn, loose) {
    const foot = p.foot;
    if (foot >= 1) return false;
    const d = p.d, sl = p.slant;
    let u = p.u, v = p.v, a, b;
    if (dir < 2) { a = d.x; b = d.z; } else if (dir < 4) { a = d.x; b = d.y; } else if (dir < 6) { a = d.z; b = d.y; } else { a = 0.7071 * (dir === 6 ? d.x + d.z : d.x - d.z); b = d.y; }
    a /= sl; b /= sl;
    let Q = foot * SUB * WIDTH;
    if ((loose === 1 || loose === 2) && foot > LOOSE_FROM) Q *= foot < 1 / 16 ? 1 + (foot - LOOSE_FROM) * LOOSE_RISE : LOOSE_MOST;
    let w = (Q * Math.sqrt(1 + a * a)) | 0, h = (Q * Math.sqrt(1 + b * b)) | 0;
    if (w >= SUB) { if (h >= SUB) return false; w = SUB; } else if (w < 1) w = 1;
    if (h > SUB) h = SUB; else if (h < 1) h = 1;
    if (loose !== 0 && loose < 4) {
        const q = (Math.imul(p.cx, 73856093) ^ Math.imul(p.cy, 19349663) ^ Math.imul(p.cz, 83492791)) >>> 11;
        if ((q & 1) !== 0) u = 1 - u;
        if ((q & 2) !== 0) v = 1 - v;
        if (loose !== 2 && (q & 4) !== 0) turn = 1;
    }
    if (turn === 1) { const t = u; u = v; v = t; const s = w; w = h; h = s; }
    if (loose > 3) { const f = loose === 5 ? foot / 2 : foot; if (f > ROWS_FROM) w = f >= ROWS_WHOLE ? SUB : (w + ((SUB - w) * (f - ROWS_FROM)) / (ROWS_WHOLE - ROWS_FROM)) | 0; }
    // over the block's edge the box goes on at the other side, as in the next block: so the mean of all pixels stays the tile's
    let x = Math.floor(u * SUB - w * 0.5 + 0.5), y = Math.floor(v * SUB - h * 0.5 + 0.5);
    if (x < 0) x += SUB;
    if (y < 0) y += SUB;
    let x1 = x + w, y1 = y + h;
    if ((OVER_U = x1 > SUB)) x1 -= SUB;
    if ((OVER_V = y1 > SUB)) y1 -= SUB;
    y *= STRIDE; y1 *= STRIDE;
    A = y + x; B = y + x1; C = y1 + x; D = y1 + x1; E0 = y + SUB; E1 = y1 + SUB; AREA = w * h;
    return true;
}
const LAST = SUB * STRIDE;
/** The mean of a plane over the box found last. */
function mean(S) {
    let q = S[D] - S[C] - S[B] + S[A];
    if (OVER_U) q += S[E1] - S[E0];
    if (OVER_V) { q += S[LAST + D % STRIDE] - S[LAST + A % STRIDE]; if (OVER_U) q += S[LAST + SUB]; }
    return q / AREA;
}

// ── coats ready to paint ────────────────────────────────────────────────────────────────────────────────────────────

/** @param {import("./families.js").Coat | null} c @param {number} [turn] */
function dress(c, turn = 0) {
    if (c === null) return null;
    const t = tile(c.tile);
    return { S: t.planes[0], G: t.planes.length === 3 ? t.planes[1] : null, B: t.planes.length === 3 ? t.planes[2] : null, k: (STRENGTH * c.contrast) / t.deviation, turn, loose: c.spin ? 1 : c.flip ? 2 : COURSES.has(c.tile) ? 4 : WIDE.has(c.tile) ? 5 : 0, far: LARGE.has(c.tile) ? 2 : COURSES.has(c.tile) || FRAMED.has(c.tile) ? 1 : 0 };
}
/** Paints one coat over the calibrated colour b. */
function lay(c, s, p, b, out) {
    const fade = c === null ? 0 : fadeOf(p.foot, c.far); if (fade === 0 || !box(p, s.dir, c.turn, c.loose)) return;
    const k = c.k * fade, x = 1 + k * mean(c.S);
    out[0] = b[0] * x;
    if (c.G === null) { out[1] = b[1] * x; out[2] = b[2] * x; return; }
    // a strong lump of one colour (redstone in deepslate) would take the other two channels a little under nothing
    const g = 1 + k * mean(c.G), e = 1 + k * mean(c.B);
    out[1] = g > 0 ? b[1] * g : 0; out[2] = e > 0 ? b[2] * e : 0;
}
const sides = (up, side, down) => [up, down, side, side, side, side, side, side];

/**
 * Leaves: how much more red moves than green; the most red there may be against green once the light is on it - 0.72 is one step of 0.2.1's 16 levels in the middle
 * range, which a colour coded channel by channel needs; 0.87 where an air plug-in gives the leaves' base (its own rule, green at least 1.15 x red) and codes a colour
 * as a whole -; their shade by direction code.
 */
const LEAF_RED = 1.15, GREEN_LIMIT = 0.72, GREEN_GIVEN = 0.87, GREEN_DARK = 42 / 255, LEAF_FACE = [0, 3, 1, 1, 2, 2, 1, 1].map((k) => LEAF_SHADE[k]);
/**
 * The most red against green q (0..1, before the light) in pixel p. The owner: trees read green on every face, so dusk and torches, which dim green more than red,
 * ask for a greener leaf; and so does the dark, where the 16 levels lie so far apart that a dull green would fall on grey: from GREEN_DARK down to 0.45.
 */
function redMost(p, s, q) {
    const T = p.green, l = p.light & 255;
    const most = p.given ? GREEN_GIVEN : GREEN_LIMIT;
    if (!T) return most;
    if (T[l] === 0) {
        const f = [1, 1, 1];
        today.factors(p.frame, s, p, l, f);
        T[l] = f[0] > 0 ? Math.min(1, f[1] / f[0]) : 1; T[256 + l] = f[1] / GREEN_DARK;
    }
    const lit = q * T[256 + l];
    return T[l] * (lit >= 1 ? most : 0.45 + (most - 0.45) * lit);
}
const KINDS = {
    plain(f) {
        const c = sides(dress(f.up), dress(f.side), dress(f.down));
        return { color(s, p, b, out) { lay(c[s.dir], s, p, b, out); } };
    },
    log(f) {
        const up = dress(f.up), side = dress(f.side), flat = dress(f.side, 1), y = sides(up, side, up);
        const by = [y, [flat, flat, flat, flat, up, up, side, side], [side, side, up, up, flat, flat, side, side]];
        return {
            color(s, p, b, out) { lay((by[s.tag] ?? y)[s.dir], s, p, b, out); },
        };
    },
    front(f) {
        const c = sides(dress(f.up), dress(f.side), dress(f.down)), front = dress(f.front);
        return { color(s, p, b, out) { lay(s.tag === s.dir + 1 ? front : c[s.dir], s, p, b, out); } };
    },
    door(f) {
        const up = dress(f.side), low = dress(f.up);
        return { color(s, p, b, out) { if (s.dir > 1) lay(s.tag === 1 ? up : low, s, p, b, out); } };
    },
    /**
     * Leaves. 0.2.1 keeps the table colour nearest to tint x LEAF_TEXTURE x LEAF_SHADE, and that nearest one jumps from block to block as the tint drifts: a crown
     * of flat olive and blue-green squares. Here the calibrated product itself is the ground of the pattern. Red moves a little more than green, so the gaps
     * between the tufts are the greenest; and where the tint is olive (savanna) red stops at GREEN_LIMIT of green, the brightness kept: trees read green. Where an air
     * plug-in gives the leaves a base of its own (`base`), the pattern lies on that one.
     * Far out the haze takes them as it takes everything: 0.2.1 picked leaves that stay green even in the fog, which gives mint-coloured trees on the horizon.
     */
    leaf(f, typeId) {
        const c = dress(f.up), k = c.k, T = LEAF_TEXTURE[typeId.slice(typeId.indexOf(":") + 1)] ?? null, red = k * LEAF_RED;
        return {
            color(s, p, b, out) {
                const t = s.tint, x = box(p, s.dir, 0, 3) ? mean(c.S) : 0, y = 1 + k * x, g = LEAF_FACE[s.dir] / 255;
                if (t === null || T === null) { out[0] = b[0] * y; out[1] = b[1] * y; out[2] = b[2] * y; return; }
                const own = !p.given, r = (own ? t[0] * T[0] * g : b[0]) * (1 + red * x), q = (own ? t[1] * T[1] * g : b[1]) * y;
                out[2] = (own ? t[2] * T[2] * g : b[2]) * y;
                const m = redMost(p, s, q);
                if (r <= q * m) { out[0] = r; out[1] = q; return; }
                const n = (0.299 * r + 0.587 * q) / (0.299 * m + 0.587);
                out[0] = n * m; out[1] = n;
            },
        };
    },
    /** A joined pair is drawn as two single chests (not built: the frame between them left out, the latch on the seam). */
    chest(f) { return KINDS.front(f); },
    grass(f) {
        const top = dress(f.up), earth = dress(f.side), down = dress(f.down), edge = tile("fringe").planes[0], share = tile("fringe").mean, G = GROUNDS ? groundOf("dirt") : null;   // under the green edge lies earth, of the same colour as the block of earth below
        return {
            color(s, p, b, out) {
                const dir = s.dir;
                if (G !== null && dir > 0) { b = G[dir]; out[0] = b[0]; out[1] = b[1]; out[2] = b[2]; }
                if (dir < 2) { lay(dir === 0 ? top : down, s, p, b, out); return; }
                let m = share, x = 0;
                if (box(p, dir, 0, 0)) { m = mean(edge); x = earth.k * fadeOf(p.foot, 0) * mean(earth.S); }
                const t = s.tint, q = 1 - m;
                if (t === null) { const g = 1 + x * q; out[0] = b[0] * g; out[1] = b[1] * g; out[2] = b[2] * g; return; }
                const e = (1 + x) * q, g = (m * SIDE[dir] * (1 + 0.5 * x)) / 255;
                out[0] = b[0] * e + t[0] * TINT_TEXTURE[0] * g; out[1] = b[1] * e + t[1] * TINT_TEXTURE[1] * g; out[2] = b[2] * e + t[2] * TINT_TEXTURE[2] * g;
            },
        };
    },
};
let PANE = null;
/** The share of frame, 0..1, in pixel p on a glass face s: for whoever lays glass over what is behind it (air.js through). */
export function frameOf(s, p) { PANE ??= tile("window"); return s.dir < 6 && box(p, s.dir, 0, 0) ? mean(PANE.planes[0]) : PANE.mean; }
/** The same painter over a ground of its own. */
const onGround = (q, G, by = [G]) => ({ ...q, color(s, p, b, out) { const g = (by[s.tag] ?? G)[s.dir]; out[0] = g[0]; out[1] = g[1]; out[2] = g[2]; q.color(s, p, g, out); } });
const PAINTERS = new Map();
/** The painter of a block type. Entities, liquids, glass and other add-ons' blocks have none. @param {string} typeId @param {boolean} entity */
export function of(typeId, entity) {
    if (entity) return null;
    const f = familyOf(typeId), g = GROUNDS && (f === null || f.kind !== "leaf") || (f !== null && f.up !== null && f.up.own) ? groundOf(typeId) : null;
    if (f === null && g === null) return null;
    const key = g !== null || f.kind === "leaf" ? typeId : f;
    let q = PAINTERS.get(key);
    if (q === undefined) {
        q = f === null ? { color() {} } : KINDS[f.kind](f, typeId);
        if (g !== null) q = onGround(q, g, f !== null && f.kind === "log" ? lying(g) : undefined);
        PAINTERS.set(key, q);
    }
    return q;
}
