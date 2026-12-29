// The patterns on block faces, our own, filtered by what a pixel covers. The drawing is in tiles.js, which block wears what in families.js, the colour it lies on in
// grounds.js where the block's was measured (else 0.2.1's own colour of it: a pattern is a factor of mean 1).
//
// A pixel's cover on a face is a box: its width at that distance (p.foot), drawn out along each of the face's axes by how slantwise the ray meets it. A pattern that is a
// picture of its block (a barrel's hoops, a table: tiles.js FIXED), a wall, a lawn, bark and broad leaves (AVERAGED) are averaged over that box from prefix sums: four reads, whatever
// the size (a crown's leaves even where the box is smaller than a texel: crown); from a texel a pixel on brick walls are ruled (brick walls, below), and far leaves become a grain (MARK). Any other material (earth, stone, wool) is kept in 25 sizes, and the pixel takes one cell of the size nearest to its own box (seek): one read, marks of about a pixel in few
// tones, on the block's own rows. No pattern is ever read larger than drawn: 0.3.1's first round did that to keep the marks strong, and bricks and leaves came out three times too big.
import { familyOf } from "./families.js";
import { groundOf, lying } from "./grounds.js";
import { LEAF_TEXTURE, LEAF_SHADE, OWN_TINT, bare } from "./looks.js";
import { today } from "./picture.js";
import { tile, FIXED, AVERAGED, FROM, SINGLE, SUB, STRIDE } from "./tiles.js";

/** The biome tint as the game draws it on grass (0.2.1's TINT_TEXTURE), and the shade of a north / south and an east / west side. */
const TINT_TEXTURE = [0.519, 0.567, 0.5], SIDE = [0, 0, 0.8, 0.8, 0.6, 0.6, 0.8, 0.8];

/**
 * Before the first row: gives the picture's own point what its leaves need, the frame and a table by the light a pixel keeps (redMost). Any other point (of what is
 * seen past a thin thing, compose.js) has none: see KINDS.leaf. @param {any} P picture.js preparePicture's
 */
export function prepare(P) { P.p.green = new Float32Array(512); P.p.frame = P; }

// ── what a pixel covers ─────────────────────────────────────────────────────────────────────────────────────────────
// Kept in module variables: one call finds it, the planes of a tile are then read at the same place.
const TEXEL = (SUB / 16) ** 2;
let A = 0, B = 0, C = 0, D = 0, AREA = 1, OVER_U = false, OVER_V = false, E0 = 0, E1 = 0, AT = 0, STEP = 0, HIGH = 1;
/** From and to which cover, in blocks a pixel, a picture of one block gives way to its mean (0.11 is about 14 blocks away); a birch's dark marks, by which it is known, last three times as far (42 blocks away, at 0.28, the game still shows them); an averaged wall or crown until half a block is one pixel. */
const FADE = [0.11, 0.22], FADE_BIRCH = [0.34, 0.46], FADE_WALL = [0.5, 1];
const fadeOf = (foot, F) => (foot <= F[0] ? 1 : foot >= F[1] ? 0 : (F[1] - foot) / (F[1] - F[0]));

let CX = NaN, CY = 0, CZ = 0, LIES = 0;
/**
 * How the cell of ground under pixel p lies, in the lowest three bits: mirrored along u, along v, turned. Mixed twice: after one round 25 blocks in a row along z lay alike, and their
 * texels drew streaks to the horizon. Kept (LIES) for the next pixel, which mostly lies in the same cell.
 */
function lies(p) {
    const h = Math.imul((CX = p.cx), 73856093) ^ Math.imul((CY = p.cy), 19349663) ^ Math.imul((CZ = p.cz), 83492791);
    return (LIES = Math.imul(h ^ (h >>> 15), 0x5bd1e995) >>> 16);
}
/** What the coat's contrast was taken times for the last pixel (over), 0: nothing is left of the pattern there but its mean. */
let K = 0;
/**
 * The mean of a coat's first plane over the box of quarter texels pixel p covers on its block face, as deviation from the coat's mean, at the contrast it has there. The box stays in
 * A..E1 for the other planes (mean), or the one texel in AT and AREA 0; the contrast in K. All in one function: it is asked for most pixels of a picture.
 * @param {any} c a coat (dress) or a picture (whole) @param {number} dir @param {any} p
 */
function over(c, dir, p) {
    const foot = p.foot, sl = p.slant, S = c.tone; let k = c.k, u = p.u, v = p.v, turn = c.turn, w = 1, h = 1; K = 0;
    if (foot > c.near && (k *= fadeOf(foot, c.fade)) === 0) return 0;
    // no more than a texel: the one under the pixel's centre, crisp; so it is wherever the ray's whole slant does not stretch the pixel over one
    const far = foot * 16 >= sl;
    if (far) {
        const d = p.d, Q = foot * c.sub; let a, b; if (Q * Q >= c.last * sl) return 0;   // the box is at least as large as that
        if (dir < 2) { a = d.x; b = d.z; } else if (dir < 4) { a = d.x; b = d.y; } else if (dir < 6) { a = d.z; b = d.y; } else { a = 0.7071 * (dir === 6 ? d.x + d.z : d.x - d.z); b = d.y; }
        a /= sl; b /= sl;
        w = (Q * Math.sqrt(1 + a * a)) | 0; h = (Q * Math.sqrt(1 + b * b)) | 0;
        if (w < SUB / 16) w = 1;
        if (h < SUB / 16) h = 1;
        if (w >= SUB) { if (h >= SUB) return 0; w = SUB; }
        if (h > SUB) h = SUB;
    }
    if (c.spin) { const q = p.cx === CX && p.cz === CZ && p.cy === CY ? LIES : lies(p); if ((q & 1) !== 0) u = 1 - u; if ((q & 2) !== 0) v = 1 - v; turn = (q >> 2) & 1; }
    if (turn === 1) { let s = u; u = v; v = s; s = w; w = h; h = s; }
    if (!far || (w === 1 && h === 1)) {
        let x = (u * 16) | 0, y = (v * 16) | 0; if (x > 15) x = 15; if (y > 15) y = 15;
        AT = SINGLE + ((y << 4) | x); AREA = 0; K = k; const m = k * S[AT], step = c.single; return step > 0 ? (((m / step + 512.5) | 0) - 512) * step : m;
    }
    const area = w * h; let step = c.single; if (area >= c.last) return 0;
    if (area > TEXEL) step = c.step;
    // contrast given back (GRAINS) goes by the texels read: a side of 1 reads a whole one. A box as long as the block gets none: what is left there would be one line through every block to the horizon
    const held = area * (w < SUB / 16 ? SUB / 16 : 1) * (h < SUB / 16 ? SUB / 16 : 1); if (held > c.from && w < SUB && h < SUB) k *= held >= c.full ? c.most : Math.sqrt(held / c.from);
    // over the block's edge the box goes on at the other side, as in the next block: so the mean of all pixels stays the tile's
    let x = (u * SUB + SUB + 0.5 - w * 0.5) | 0, y = (v * SUB + SUB + 0.5 - h * 0.5) | 0;
    if (x >= SUB) x -= SUB;
    if (y >= SUB) y -= SUB;
    let x1 = x + w, y1 = y + h;
    if ((OVER_U = x1 > SUB)) x1 -= SUB;
    if ((OVER_V = y1 > SUB)) y1 -= SUB;
    y *= STRIDE; y1 *= STRIDE;
    A = y + x; B = y + x1; C = y1 + x; D = y1 + x1; E0 = y + SUB; E1 = y1 + SUB; AREA = area; K = k;
    const m = OVER_U || OVER_V ? k * mean(S) : (k * (S[D] - S[C] - S[B] + S[A])) / area;
    return step > 0 ? (((m / step + 512.5) | 0) - 512) * step : m;   // Math.round would be one more call
}
/**
 * A crown's leaves are averaged over what a pixel covers and a quarter more each way (LEAF_WIDE[0]): over just the pixel they were single dots, where the game's picture made small has
 * leaves of a pixel or two that run into each other. From LEAF_WIDER[0] texels a pixel on more, up to LEAF_WIDE[1] from LEAF_WIDER[1] on: the woods of water-low, twenty blocks off, take
 * 16,000 signs of the snapshot's 18,000, and with the narrow box 220 more.
 */
const LEAF_WIDE = [1.25, 1.8], LEAF_WIDER = [1.25, 2], WIDE = SUB * LEAF_WIDE[0], WIDE_FAR = SUB * LEAF_WIDE[1], WIDER = LEAF_WIDER[0] / 16, WIDEST = LEAF_WIDER[1] / 16, WIDENS = (WIDE_FAR - WIDE) / (WIDEST - WIDER);
/**
 * A crown's tones by the box a pixel reads, in texels: up to LEAF_FINE the tile's own steps (a box of half a texel each way: a texel two pixels wide and more, 2x zoom or a crown five
 * blocks off); beyond it every other step, or a forest fills the snapshot. Kept up to a box of 0.8 texels (0.3.3's first try), a crown that fills the picture took three times
 * 0.3.2's signs, 15,500 to 17,100 where a texel is a pixel and a half to two, and the ladder made it simpler (photo_draw.test 'a crown that fills the picture'); the eye sees no
 * difference at 2x zoom. From LEAF_THREE on (a dozen blocks) three tones: a fourth, a dark pixel here and there, is a dot, and with five the woods of water-low took a tenth of the picture; from
 * LEAF_LAST on, the last stretch before the grain (MARKS_FROM). LEAF_FALL: how strong the tones of those last two stretches are (the stretch before them is not weakened: at
 * 0.92 an oak a dozen blocks off went from one pixel to the next by two thirds of the game's step, trees-near: 7.7 of 255 against 11.8; so 11.0). Close together, or of two crowns
 * side by side one is speckled and one plain (0.95 and 0.65: the far crowns of water-low had 0.6 of the game's contrast); and the first under 0.9: a light tone a third over the mean
 * falls on a palette code half as light again on many a crown (pale specks: the palette has few greens there, and so few tones change their codes together). With all at full
 * strength a ring stood where the grain begins, which is weaker: now the strength falls there by a sixth, as in 0.3.2.
 */
const LEAF_FINE = 0.25 * TEXEL, LEAF_THREE = 2.7 * TEXEL, LEAF_LAST = 7.5 * TEXEL, LEAF_FALL = [0.85, 0.8], [FALL_THREE, FALL_LAST] = LEAF_FALL;
/**
 * A crown's leaves in pixel p, as deviation from the mean: the tile averaged over exactly the box the pixel covers, however small. All in one function, as `over`.
 * @param {any} c crowned's @param {number} dir @param {any} p
 */
function crown(c, dir, p) {
    const sl = p.slant, S = c.tone, d = p.d, foot = p.foot, Q = foot * (foot <= WIDER ? WIDE : foot >= WIDEST ? WIDE_FAR : WIDE + (foot - WIDER) * WIDENS); let a, b, u = p.u, v = p.v;
    if (dir < 2) { a = d.x; b = d.z; } else if (dir < 4) { a = d.x; b = d.y; } else if (dir < 6) { a = d.z; b = d.y; } else { a = 0.7071 * (dir === 6 ? d.x + d.z : d.x - d.z); b = d.y; }
    a /= sl; b /= sl;
    let w = (Q * Math.sqrt(1 + a * a) + 0.5) | 0, h = (Q * Math.sqrt(1 + b * b) + 0.5) | 0;
    if (w < 1) w = 1; else if (w > SUB) w = SUB;
    if (h < 1) h = 1; else if (h > SUB) h = SUB;
    // the same way up in every block, but moved by the block's hash and mirrored: no block's leaves are its neighbour's
    const q = p.cx === CX && p.cz === CZ && p.cy === CY ? LIES : lies(p); if ((q & 1) !== 0) u = 1 - u;
    u += ((q >> 1) & 15) / 16; if (u >= 1) u--; v += ((q >> 5) & 15) / 16; if (v >= 1) v--;
    let x = (u * SUB + SUB + 0.5 - w * 0.5) | 0, y = (v * SUB + SUB + 0.5 - h * 0.5) | 0;
    if (x >= SUB) x -= SUB;
    if (y >= SUB) y -= SUB;
    const x1 = x + w, y1 = y + h, area = w * h; let m;
    if (x1 > SUB || y1 > SUB) {   // over the block's edge the box goes on at the other side: `mean` reads it from the module's variables, which are set for that alone
        const u1 = x1 > SUB ? x1 - SUB : x1, v1 = (y1 > SUB ? y1 - SUB : y1) * STRIDE; OVER_U = x1 > SUB; OVER_V = y1 > SUB; y *= STRIDE;
        A = y + x; B = y + u1; C = v1 + x; D = v1 + u1; E0 = y + SUB; E1 = v1 + SUB; AREA = area; m = c.k * mean(S);
    } else { y *= STRIDE; const v1 = y1 * STRIDE; m = c.k * ((S[v1 + x1] - S[v1 + x] - S[y + x1] + S[y + x]) / area); }
    if (area <= LEAF_FINE) return (((m / c.fine + 512.5) | 0) - 512) * c.fine;
    if (area > c.from) m *= area >= c.full ? c.most : Math.sqrt(area / c.from);
    let n = ((m / c.coarse + 512.5) | 0) - 512;
    if (area <= LEAF_THREE) return n * c.coarse;
    if (n > 1) n = 1; else if (n < -1) n = -1;
    return n * c.coarse * (area > LEAF_LAST ? FALL_LAST : FALL_THREE);
}
/** How wide a mark must at least be, in pixels: a little less than one, or marks of nearly two pixels stand where the size changes. */
const LEAST = 0.8;
/**
 * Of courses the drawn size is read only while a joint, one texel, is a pixel at least: else joints are missing here and there. Below that a cell is two texels, so that a course
 * of four is two rows, as long as a row is this part of a pixel: a course down to a little more than one and a half pixels.
 */
const LEAST_ROW = 0.75;
/** What marks look like from afar: as wide as high; lying or standing, twice as long as wide; courses. */
const SQUARE = 0, LEVEL = 1, UPRIGHT = 2, ROWS = 3, SHAPES = new Map([
    ["courses", ROWS], ["furrows", ROWS], ["rock", LEVEL], ["slate", LEVEL], ["cloth", LEVEL], ["clothYellow", LEVEL], ["clothRed", LEVEL], ["clothBlue", LEVEL],
    ["columns", UPRIGHT], ["stripped", UPRIGHT], ["blades", UPRIGHT],
]);
/** From which cosine between the ray and the face's normal on a face counts as seen square-on. */
const SQUARE_ON = 0.62;
/**
 * What is left of a material's contrast, by how many texels a pixel covers: each place is 1.4 times as many each way, place 3 is about one texel. Measured on the game's
 * screens brought down to a photo's 240 x 180, against the near faces: a good half is left at two texels a pixel each way, two fifths at four, a tenth at eight. A lawn keeps a little more
 * in between, for its blades are never averaged on the screen.
 */
const FALL = [1, 0.93, 0.82, 0.68, 0.6, 0.54, 0.49, 0.41, 0.25, 0.14, 0.08, 0.04, 0, 0, 0], FALL_GROUND = [1, 0.93, 0.83, 0.72, 0.64, 0.57, 0.5, 0.4, 0.28, 0.18, 0.1, 0.05, 0, 0, 0];
/** Marks of four texels and more, the stones of cobble, are not averaged away so soon. */
const FALL_LUMPS = [1, 0.96, 0.92, 0.88, 0.84, 0.78, 0.7, 0.58, 0.44, 0.3, 0.18, 0.1, 0.05, 0, 0], LUMPS = new Set(["cobbles", "mossCobbles", "rubble"]);
/** What hills are made of: gone by four texels a pixel. There a hill's steps are what the eye reads, light above and dark before, and any pattern hides them. */
const FALL_HILL = [1, 0.95, 0.85, 0.7, 0.55, 0.38, 0.2, 0.08, 0, 0, 0, 0, 0, 0, 0], HILL = new Set(["earth", "rock", "slate"]);
/**
 * Finds the cell of a material under pixel p: AT, its place in a plane of tiles.js sizes, STEP, the place in FALL, and HIGH, how much of the block the pixel covers up the face.
 * @param {any} p @param {number} dir @param {number} turn 1 = the pattern's upright runs along u @param {boolean} spin turned and mirrored by the cell @param {number} shape of its marks: SQUARE, LEVEL, UPRIGHT, ROWS @returns {number} the size, -1: nothing is left but the mean
 */
function seek(p, dir, turn, spin, shape) {
    const sl = p.slant, foot = p.foot * 16 * LEAST; let u = p.u, v = p.v, w, h, q = 0;
    // on a face seen nearly square-on one size for all of it, by how far its plane is: by the pixel's own distance the change of size drew a ring on a wall
    if (sl > SQUARE_ON) w = h = foot * sl * 1.1;
    else {
        const d = p.d; let a, b;
        if (dir < 2) { a = d.x; b = d.z; } else if (dir < 4) { a = d.x; b = d.y; } else if (dir < 6) { a = d.z; b = d.y; } else { a = 0.7071 * (dir === 6 ? d.x + d.z : d.x - d.z); b = d.y; }
        a /= sl; b /= sl; w = foot * Math.sqrt(1 + a * a); h = foot * Math.sqrt(1 + b * b);
    }
    HIGH = h / (16 * LEAST); STEP = (Math.log2(w * h) + 4) | 0; if (STEP < 0) STEP = 0; else if (STEP >= FALL.length - 1) return -1;
    if (spin) {
        q = lies(p);
        if ((q & 1) !== 0) u = 1 - u;
        if ((q & 2) !== 0) v = 1 - v;
        if ((q & 4) !== 0) turn = 1;
    }
    if (turn === 1) { const t = u; u = v; v = t; const s = w; w = h; h = s; }
    let i = 0, j = 0;
    if (shape === ROWS) {
        if (w > LEAST) { i = 1; while (i < 4 && 1 << i < w * (LEAST_ROW / LEAST)) i++; }
        if (h > LEAST) { j = 1; while (j < 4 && 1 << j < h * (LEAST_ROW / LEAST)) j++; }
        if (j > 1 && i < 3) i = 3;   // a course is one row: its upright joints would stand alone, as a chequerboard
    } else {
        while (i < 4 && 1 << i < w) i++; while (j < 4 && 1 << j < h) j++;
        if (shape === LEVEL) { if (i < 4 && j > 0) i++; } else if (shape === UPRIGHT && j < 4 && i > 0) j++;
    }
    const n = i * 5 + j; if (n === 24) { AT = FROM[24] + q % 3; return n; }
    const W = 16 >> i, H = 16 >> j; let x = (u * W) | 0, y = (v * H) | 0;
    if (x < 0) x = 0; else if (x >= W) x = W - 1;
    if (y < 0) y = 0; else if (y >= H) y = H - 1;
    // cells as long as the block lie in one row from block to block, on sand and lawn a stripe to the horizon: each block takes them in an order of its own
    AT = FROM[n] + (spin && (i === 4 || j === 4) ? (Math.imul(q + x + y, 0x9e3779b1) >>> 16) % (W * H) : y * W + x); return n;
}
const LAST = SUB * STRIDE;
/** The mean of a plane over the box found last: the sums' (over), or its one texel. */
function mean(S) {
    if (AREA === 0) return S[AT];
    let q = S[D] - S[C] - S[B] + S[A];
    if (OVER_U) q += S[E1] - S[E0];
    if (OVER_V) { q += S[LAST + D % STRIDE] - S[LAST + A % STRIDE]; if (OVER_U) q += S[LAST + SUB]; }
    return q / AREA;
}

// ── coats ready to paint ────────────────────────────────────────────────────────────────────────────────────────────

/** Sandstone's courses and furrows run together from afar as they really do, but a little stronger, or the palette's steps eat them; the other materials keep FALL of their contrast, whatever their texels average to. */
const LIFT = 1.3, STRAIGHT = FALL.map(() => 1);
/** A size whose cells hardly differ is not made stronger than this. */
const LEAST_DEV = 0.05;
/**
 * Averaged patterns whose single texels the eye still sees from afar: the game's screen has several pixels for one of ours and never averages a leaf or a blade. By tile: from how many
 * texels a pixel covers on the average gets some of its contrast back, how much at most, and the step of its tones as a share of its contrast: without steps the palette's finer codes
 * make the snapshot a tenth longer, and nobody sees them. Single texels, near by, are taken as drawn; but the lawn, which fills half a picture there, in its last number's steps.
 * (foliage: vines, azaleas and what else wears the oak's tile as a plain coat; a crown's leaves are read by `crown`, with CROWNS.)
 */
const GRAINS = new Map([["lawn", [1.5, 1.7, 0.8, 0.8]], ["bark", [2, 1.4, 0.62]], ["planks", [2, 1.2, 0.74]], ["planksPale", [2, 1.2, 0.74]], ["foliage", [1.5, 1.35, 0.88]], ["birch", [2, 1.5, 0.15]]]), PLAIN = [Infinity, 1, 0];
/**
 * A crown from where a pixel is MARKS_FROM texels wide on (the mean of its two sides: a face seen from its edge has it nearer): a grain. Each cell about a pixel wide, on the block's own rows, is light,
 * dark or neither, strewn by a hash of its place: in the game's own picture made as small a far leaf is no more like the one beside it than any other. Marks two pixels wide were camouflage, an average of so
 * many texels is one flat tone. How strong, as a share of the pattern's contrast, by the texels a pixel is wide: from MARK_END on none is left, and most of the haze lies before it.
 */
const MARKS_FROM = 2.5, MARK_END = 11, MARK_AT = [MARKS_FROM, 4, 6, 8, MARK_END], MARK = [0.58, 0.46, 0.36, 0.25, 0];
/** The same for each whole number of texels a pixel covers. */
const MARK_OF = Array.from({ length: MARK_END * MARK_END }, (_, n) => { const w = Math.max(MARKS_FROM, Math.sqrt(n + 0.5)), k = MARK_AT.findIndex((v) => v > w), a = MARK_AT[k - 1]; return MARK[k - 1] + ((MARK[k] - MARK[k - 1]) * (w - a)) / (MARK_AT[k] - a); });
/** The grain in pixel p, which covers `area` texels of a face it sees squarely: -1, 0 or 1. */
function grain(p, dir, area) {
    const d = p.d, sl = p.slant, least = area * LEAST * LEAST; let a, b, x, y, z;
    if (dir < 2) { a = d.x; b = d.z; x = p.cx + p.u; y = p.cz + p.v; z = p.cy; } else if (dir < 4) { a = d.x; b = d.y; x = p.cx + p.u; y = p.cy + p.v; z = p.cz; } else { a = d.z; b = d.y; x = p.cz + p.u; y = p.cy + p.v; z = p.cx; }
    // cells of 8, 4, 2 or 1 to a block, the first as wide as the pixel: all of it squared
    a /= sl; b /= sl; a = least * (1 + a * a); b = least * (1 + b * b); a = a <= 4 ? 8 : a <= 16 ? 4 : a <= 64 ? 2 : 1; b = b <= 4 ? 8 : b <= 16 ? 4 : b <= 64 ? 2 : 1;
    let q = Math.imul(Math.floor(x * a), 0x27d4eb2d) ^ Math.imul(Math.floor(y * b), 0x165667b1) ^ Math.imul(z * 8 + dir, 0x9e3779b1); q = Math.imul(q ^ (q >>> 15), 0x85ebca6b); q = (q ^ (q >>> 13)) & 15;
    return q < 5 ? -1 : q > 10 ? 1 : 0;
}
/**
 * Broad leaves by tile: how many times the contrast its family names a crown has near by (the family's is what the grain is built on, MARK: a birch 0.45 of its mean, an oak 0.40; the
 * game's own picture made as small has 0.43 on a birch at 2x zoom and 0.30 at a texel a pixel, and so has this); from how many texels read on the average gets contrast back, and how
 * much at most. A birch's lattice averages out sooner than an oak's clumps: without it a birch twenty blocks off was nearly plain, then grainy again where the grain begins.
 */
const CROWNS = new Map([["foliage", [1.33, 9, 1.7]], ["sprigs", [1.4, 1.6, 3.6]]]);
/** A coat of broad leaves ready for `crown`. @param {import("./families.js").Coat} c */
function crowned(c) {
    const t = tile(c.tile), [near, from, most] = /** @type {number[]} */ (CROWNS.get(c.tile)), contrast = c.contrast * near, fine = contrast * t.unit;
    return { tone: t.planes[0], k: contrast / t.deviation, fine, coarse: 2 * fine, from: from * TEXEL, most, full: from * TEXEL * most * most };
}
/** In steps nothing is left of a tile averaged over a quarter of a block and more: such pixels are not asked. */
const LAST_AREA = (SUB * SUB) / 4;
/** @param {import("./families.js").Coat | null} c @param {number} [turn] */
function dress(c, turn = 0) {
    if (c === null) return null;
    const t = tile(c.tile), averaged = AVERAGED.has(c.tile), fixed = averaged || FIXED.has(c.tile), planes = fixed ? t.planes : t.sizes, k = c.contrast / t.deviation, shape = SHAPES.get(c.tile) ?? SQUARE, rows = shape === ROWS;
    const [from, most, step, single = 0] = GRAINS.get(c.tile) ?? PLAIN;
    return {
        fixed, tone: planes[0], near: averaged ? FADE_WALL[0] : c.tile === "birch" ? FADE_BIRCH[0] : FADE[0], fade: averaged ? FADE_WALL : c.tile === "birch" ? FADE_BIRCH : FADE, from: from * TEXEL, most, full: from * TEXEL * most * most, last: step > 0 ? LAST_AREA : Infinity, step: step * c.contrast, single: single * c.contrast, sub: SUB, mortar: c.tile === "bricks",
        planes, paint: planes.length === 3, k, hue: c.hue, turn, spin: c.spin, shape, fall: rows ? STRAIGHT : c.spin ? FALL_GROUND : HILL.has(c.tile) ? FALL_HILL : LUMPS.has(c.tile) ? FALL_LUMPS : FALL,
        by: fixed ? null : t.fades.map((f, n) => (n === 24 ? (c.spin ? c.contrast : 0) : k * (n === 0 ? 1 : rows ? LIFT : 1 / Math.max(LEAST_DEV, f)))),
    };
}
/** A picture that is taken as it is: no contrast, no steps. @param {any} t a tile */
const whole = (t) => ({ tone: t.planes[0], k: 1, near: 1, fade: [1, 1], turn: 0, spin: false, from: Infinity, most: 1, full: Infinity, last: Infinity, step: 0, single: 0, sub: SUB });
/** One of our own blocks' three-coloured pictures, by its tile's name, and its mean colour. @param {string} name */
const picture = (name) => { const t = tile(name); return { ...whole(t), planes: t.planes, rest: t.planes.map((S) => S[SINGLE - 1] / (SUB * SUB)) }; };
// ── brick walls ─────────────────────────────────────────────────────────────────────────────────────────────────────
// From where a pixel is one texel on. Averaged like the other walls, a joint (one texel in four) fell into one pixel row, into two or between them, each time in a hue of its own, and the
// courses came apart into salt and pepper. So they are ruled: a pixel is joint or brick, and a joint is one unbroken row of pixels at any distance.

/** Mortar against brick: how much more green it has, as a share of the wall's, and how much more blue to one of green. Close by, red is the same in both. */
const JOINT = 0.36, MORTAR = 1.46;
/** The same of a joint narrower than its pixel, times the texels a pixel: more than the joint has, or the palette's steps eat the courses. */
const RULED = 0.46;
/** And how much less red it has then to one of green more: with as much red in both, a roof's bricks fell on a dark brown of the palette and its joints on an orange. Sets in from SHADED on, over as many texels. */
const RULED_RED = 0.4;
/**
 * Up to this many texels a pixel up the wall it has courses, one in a pixel and a half. Beyond that every second joint alone is left, by FAINT, with FAINT_RED less red: a quiet roof with level lines.
 * By a third of that all of it fell on one brown of the palette in rain and at dusk; by a fifth more, line and brick are two greens apart in night vision. Whole bricks that differed a little were
 * blotches. From FAR to END it goes.
 */
const COURSES = 8 / 3, FAR = 5, END = 7, FAINT = 0.15, FAINT_RED = 0.2;
/** Upright joints stand while a course is two pixels high or higher (in lower ones they are a dash on every other pixel) and a brick, eight texels, three pixels long or longer. */
const UPRIGHTS = 2;
/** While a brick is two pixels high its upper half is lighter and its lower half darker, by so much; it is gone at SHADED texels a pixel. Without it a roof close by is a flat red with cracks in it. */
const SHADE = 0.12, SHADED = 1.5;
/** Texels a pixel goes on along the wall and up it. */
let ALONG = 0, UP = 0;
/** Finds them for pixel p from the rays of the pixels beside it: from its width alone they were a tenth off, enough to double a line or to lose one. A point that is no picture's own has only its width. */
function pitch(p, dir) {
    const u = dir < 4 ? 0 : 2, v = dir < 2 ? 2 : 1, n = dir < 2 ? 1 : dir < 4 ? 2 : 0, d = p.d, du = u === 0 ? d.x : d.z, dv = v === 2 ? d.z : d.y;
    if (p.frame === undefined || p.frame === null) { const a = du / p.slant, b = dv / p.slant; ALONG = 16 * p.foot * Math.sqrt(1 + a * a); UP = 16 * p.foot * Math.sqrt(1 + b * b); return; }
    const { X, Y } = p.frame.rays, dn = n === 0 ? d.x : n === 1 ? d.y : d.z, a = du / dn, b = dv / dn, k = (16 * p.t * dn) / (X[3 * p.i + n] + Y[3 * p.j + n]), xn = X[3 + n] - X[n], yn = Y[3 + n] - Y[n];
    ALONG = Math.max(Math.abs(k * (X[3 + u] - X[u] - a * xn)), Math.abs(k * (Y[3 + u] - Y[u] - a * yn)));
    UP = Math.max(Math.abs(k * (X[3 + v] - X[v] - b * xn)), Math.abs(k * (Y[3 + v] - Y[v] - b * yn)));
}
/** Is place z (in joints, one every 1) in the pixel that has the joint, if a pixel is q of the way to the next? */
const ruled = (z, q) => { z += q / 2; return z - Math.floor(z) < q; };
/** A brick wall in pixel p over the calibrated colour b. Its mean over many pixels is b. */
function wall(p, dir, b, out) {
    pitch(p, dir); if (!(UP < END)) return;   // no number: a ray along the wall
    let light = 1, green, red = 0;
    if (UP > COURSES) {   // the joints at a stair's half: the one at its foot is hidden from below
        const q = UP / 8; red = FAINT_RED; green = ((ruled((p.v * 16 - 4.5) / 8, q) ? 1 : 0) - q) * FAINT * (UP < FAR ? 1 : (END - UP) / (END - FAR));
    }
    else {
        const row = 3 - Math.min(3, (p.v * 4) | 0), along = p.u * 16 + (row & 1) * 4, q = UP / 4; let joint = ruled((p.v * 16 - 0.5) / 4, q), share = q;
        if (UP <= UPRIGHTS && ALONG <= 8 / 3) { const w = ALONG / 8; share += (1 - q) * w; joint ||= ruled((along - 7.5) / 8, w); }
        // the line is a pixel wide, the joint may be less: so much paler is it
        green = (joint ? 1 - share : -share) * Math.min(JOINT, RULED / UP);
        if (!joint && UP < SHADED) { const up = p.v * 4 - 0.125; light += (up - Math.floor(up) > 0.5 ? SHADE : -SHADE) * Math.min(1, (SHADED - UP) / 0.3); }
        if (UP > SHADED) red = RULED_RED * Math.min(1, UP / SHADED - 1);
    }
    out[0] = b[0] * light * (1 - red * green); out[1] = b[1] * light * (1 + green); out[2] = b[2] * light * (1 + MORTAR * green);
}

// ── coats laid ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Paints one coat over the calibrated colour b. */
function lay(c, s, p, b, out) {
    if (c === null) return;
    let k, x, y, z;
    if (c.fixed) {
        if (c.mortar && p.foot * 16 >= p.slant) { wall(p, s.dir, b, out); return; }
        x = over(c, s.dir, p); if (K === 0 || (x === 0 && !c.paint)) return;
        if (c.paint) {
            const G = c.planes[1], E = c.planes[2];
            if (AREA === 0) { y = K * G[AT]; z = K * E[AT]; } else if (OVER_U || OVER_V) { y = K * mean(G); z = K * mean(E); } else { const q = K / AREA; y = q * (G[D] - G[C] - G[B] + G[A]); z = q * (E[D] - E[C] - E[B] + E[A]); }
        }
    } else {
        const n = seek(p, s.dir, c.turn, c.spin, c.shape); if (n < 0) return;
        k = c.by[n] * c.fall[STEP]; x = k * c.tone[AT]; if (c.paint) { const S = c.planes; y = k * S[1][AT]; z = k * S[2][AT]; }
    }
    if (!c.paint) {
        if (x > 0 || c.hue === null) { const y = 1 + x; out[0] = b[0] * y; out[1] = b[1] * y; out[2] = b[2] * y; return; }
        const h = c.hue; out[0] = b[0] * (1 + h[0] * x); out[1] = b[1] * (1 + h[1] * x); out[2] = b[2] * (1 + h[2] * x);
        return;
    }
    out[0] = b[0] * (1 + x);
    // a strong lump of one colour (redstone in deepslate) would take the other two channels a little under nothing
    const g = 1 + y, e = 1 + z;
    out[1] = g > 0 ? b[1] * g : 0; out[2] = e > 0 ? b[2] * e : 0;
}
const sides = (up, side, down) => [up, down, side, side, side, side, side, side];

/**
 * Leaves: how much more red moves than green; the most red there may be against green: once the light is on it, on the base air.js gives (its own rule: green at
 * least 1.15 x red), and before the light on 0.2.1's own leaf colour; how dark a green asks for more; 0.2.1's shade by direction code.
 */
const LEAF_RED = 1.06, GREEN_GIVEN = 0.87, GREEN_LIMIT = 0.72, GREEN_DARK = 42 / 255, LEAF_FACE = [0, 3, 1, 1, 2, 2, 1, 1].map((k) => LEAF_SHADE[k]);
/**
 * The most red against green q (0..1, before the light) in pixel p. The owner: trees read green on every face, so dusk and torches, which dim green more than red,
 * ask for a greener leaf; and so does the dark, where the 16 levels lie so far apart that a dull green would fall on grey: from GREEN_DARK down to 0.45.
 */
function redMost(p, s, q) {
    const T = p.green, l = p.light & 255; if (T[l] === 0) redOf(p, s, l);
    const lit = q * T[256 + l];
    return T[l] * (lit >= 1 ? GREEN_GIVEN : 0.45 + (GREEN_GIVEN - 0.45) * lit);
}
/** Fills the table's places for light l. */
function redOf(p, s, l) {
    const T = p.green, f = [1, 1, 1];
    today.factors(p.frame, s, p, l, f);
    T[l] = f[0] > 0 ? Math.min(1, f[1] / f[0]) : 1; T[256 + l] = f[1] / GREEN_DARK;
}
/** Near by a crown's leaves run into each other more than one texel's drawing does: at full contrast they stood out half as strong again as in the game brought down to a photo's size. */
const FALL_LEAF = FALL.map((v) => Math.min(v, 0.75));
/** How much of its pattern each face of a crown shows: its top and its underside are calmer in the game than its sides, and calm tops and undersides are what gives it its form. */
const LEAF_CALM = [0.8, 0.8, 1, 1, 1, 1, 1, 1];
/**
 * The size of tiles.js whose cells are as long as the block and one texel high: the green edge as a level line. Where a pixel covers a third of a block and more it has as much of the edge as it covers:
 * all of it or none was a green line crawling over far slopes. EDGE_FAR makes up for what lies beyond the block's top, in a pixel that shows another block.
 */
const EDGE = 20, EDGE_FAR = 1.3;
const KINDS = {
    plain(f) {
        const coats = sides(dress(f.up), dress(f.side), dress(f.down));
        return { coats, color(s, p, b, out) { lay(coats[s.dir], s, p, b, out); } };
    },
    log(f) {
        const up = dress(f.up), side = dress(f.side), flat = dress(f.side, 1), y = sides(up, side, up);
        const by = [y, [flat, flat, flat, flat, up, up, side, side], [side, side, up, up, flat, flat, side, side]];
        return { color(s, p, b, out) { lay((by[s.tag] ?? y)[s.dir], s, p, b, out); } };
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
     * Leaves lie on the base air.js gives them. Red moves a little more than green, so the gaps between the tufts are the greenest; and where the tint is olive
     * (savanna) red stops at a share of green (redMost), the brightness kept: trees read green, but for those that keep their own tint (looks.js OWN_TINT).
     * Far out the haze takes them as it takes everything.
     * At a point that is not the picture's own (prepare) the ground of the pattern is 0.2.1's calibrated product, tint x LEAF_TEXTURE x LEAF_SHADE.
     */
    leaf(f, typeId) {
        const broad = CROWNS.has(f.up.tile) ? crowned(f.up) : null, c = broad === null ? dress(f.up) : null, by = c === null ? null : c.by, S = c === null ? null : c.planes[0], spin = c !== null && c.spin, name = bare(typeId), T = LEAF_TEXTURE[name] ?? null, olive = OWN_TINT.has(name), more = olive ? 1 : LEAF_RED, marks = LEAF_CALM.map((q) => MARK_OF.map((m) => m * q * f.up.contrast));
        return {
            color(s, p, b, out) {
                const t = s.tint, area = p.foot * p.foot * 256; let x = 0;
                if (area >= MARKS_FROM * MARKS_FROM * p.slant) { const m = marks[s.dir][(area / p.slant) | 0]; if (m !== undefined) x = m * grain(p, s.dir, area); }
                else if (broad !== null) x = crown(broad, s.dir, p) * LEAF_CALM[s.dir];
                else { const n = seek(p, s.dir, 0, spin, SQUARE); if (n >= 0) x = by[n] * FALL_LEAF[STEP] * S[AT] * LEAF_CALM[s.dir]; }
                const y = 1 + x;
                if (t === null || T === null) { out[0] = b[0] * y; out[1] = b[1] * y; out[2] = b[2] * y; return; }
                const own = p.green === undefined; let r = b[0], q = b[1], w = b[2];
                if (own) { const g = LEAF_FACE[s.dir] / 255; r = t[0] * T[0] * g; q = t[1] * T[1] * g; w = t[2] * T[2] * g; }
                r *= 1 + more * x; q *= y; out[2] = w * y;
                if (olive) { out[0] = r; out[1] = q; return; }
                const m = own ? GREEN_LIMIT : redMost(p, s, q);
                if (r <= q * m) { out[0] = r; out[1] = q; return; }
                const g1 = (0.299 * r + 0.587 * q) / (0.299 * m + 0.587);
                out[0] = g1 * m; out[1] = g1;
            },
        };
    },
    bench(f) {
        const c = sides(picture(f.up.tile), picture(f.side.tile), picture(f.down.tile));
        return { color(s, p, b, out) { show(c[s.dir], s, p, out); } };
    },
    /** Tag 0: a film that did not ask, the plain colour. */
    frame(f) {
        const c = [null, picture(f.side.tile), ...[0, 1, 2, 3, 4].map((pic) => picture("frame" + pic))];
        return { color(s, p, b, out) { const t = c[s.tag] ?? null; if (t !== null) show(t, s, p, out); } };
    },
    /** Its side is earth under a green edge. The edge is ragged near by; where a pixel covers more than a texel it is one level line (EDGE: the size of one cell along), in the few tones of its share of a cell. */
    grass(f) {
        const top = dress(f.up), earth = dress(f.side), down = dress(f.down), edge = tile("fringe").sizes[0], share = tile("fringe").mean, G = groundOf("dirt"), lawn = top !== null && top.fixed && !top.paint && top.hue === null;   // under the green edge lies earth, of the same colour as the block of earth below
        return {
            color(s, p, b, out) {
                const dir = s.dir;
                // a lawn fills half a picture: what lay() does, without the call
                if (dir === 0 && lawn) { const x = over(top, 0, p); if (x !== 0) { const y = 1 + x; out[0] = b[0] * y; out[1] = b[1] * y; out[2] = b[2] * y; } return; }
                if (dir > 0) { b = G[dir]; out[0] = b[0]; out[1] = b[1]; out[2] = b[2]; }
                if (dir < 2) { lay(dir === 0 ? top : down, s, p, b, out); return; }
                let m = share, x = 0, y = 0, z = 0; const n = seek(p, dir, 0, false, SQUARE);
                if (n >= 0) {
                    const S = earth.planes, k = earth.by[n] * earth.fall[STEP], j = n % 5, h = 16 >> j; x = k * S[0][AT]; y = k * S[1][AT]; z = k * S[2][AT];
                    if (j > 2) { const a = p.v - HIGH / 2, b = p.v + HIGH / 2, c = (b < 1 ? b : 1) - (a > 1 - share ? a : 1 - share); m = c > 0 ? (EDGE_FAR * c) / HIGH : 0; }
                    else m = n < 5 ? edge[AT] : edge[FROM[EDGE + j] + (p.v <= 0 ? 0 : p.v >= 1 ? h - 1 : (p.v * h) | 0)];
                }
                const t = s.tint, q = 1 - m;
                if (t === null) { out[0] = b[0] * (1 + x * q); out[1] = b[1] * (1 + y * q); out[2] = b[2] * (1 + z * q); return; }
                const g = (m * SIDE[dir] * (1 + 0.5 * x)) / 255;
                out[0] = b[0] * (1 + x) * q + t[0] * TINT_TEXTURE[0] * g; out[1] = b[1] * (1 + y) * q + t[1] * TINT_TEXTURE[1] * g; out[2] = b[2] * (1 + z) * q + t[2] * TINT_TEXTURE[2] * g;
            },
        };
    },
};
/** A face of our own blocks: the tile is its colour, but for the shade of the side it is on. */
const OWN_SHADE = [1, 0.5, 0.8, 0.8, 0.6, 0.6, 0.8, 0.8];
function show(c, s, p, out) {
    const k = OWN_SHADE[s.dir], x = over(c, s.dir, p);
    for (let i = 0; i < 3; i++) out[i] = k * (K === 0 ? c.rest[i] : i === 0 ? x : mean(c.planes[i]));
}
let PANE = null;
/** The share of frame, 0..1, in pixel p on a glass face s: for whoever lays glass over what is behind it (air.js through). */
export function frameOf(s, p) { PANE ??= { ...whole(tile("window")), mean: tile("window").mean }; const x = s.dir < 6 ? over(PANE, s.dir, p) : (K = 0); return K === 0 ? PANE.mean : x; }
/** The same painter over a ground of its own; ground: which that is (processes.js, night). Most blocks have one coat a side and one ground: theirs is laid without a call between. */
const onGround = (q, G, by = null) => ({
    ...q, ground: by === null ? (s) => G[s.dir] : (s) => (by[s.tag] ?? G)[s.dir],
    color: by === null && q.coats !== undefined
        ? (s, p, b, out) => { const g = G[s.dir]; out[0] = g[0]; out[1] = g[1]; out[2] = g[2]; lay(q.coats[s.dir], s, p, g, out); }
        : (s, p, b, out) => { const g = (by === null ? G : by[s.tag] ?? G)[s.dir]; out[0] = g[0]; out[1] = g[1]; out[2] = g[2]; q.color(s, p, g, out); },
});
const PAINTERS = new Map();
/** The painter of a block type, or null: entities, liquids, glass and other add-ons' blocks have none. @param {string} typeId @param {boolean} entity */
export function of(typeId, entity) {
    if (entity) return null;
    const f = familyOf(typeId), g = f !== null && f.kind === "leaf" ? null : groundOf(typeId);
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
