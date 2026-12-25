// The patterns on block faces, our own, filtered by what a pixel covers. The drawing is in tiles.js, which block wears what in families.js, the colour it lies on in
// grounds.js where the block's was measured (else 0.2.1's own colour of it: a pattern is a factor of mean 1).
//
// A pixel's cover on a face is a box: its width at that distance (p.foot), drawn out along each of the face's axes by how slantwise the ray meets it. A pattern that
// belongs to its block (a window's frame, a barrel's hoops: FIXED) is averaged over that box from prefix sums: four reads, whatever the size. All others grow with the
// distance instead (STEPS), so that a texel never falls under a pixel: averaged, the marks of a wall were gone from ten blocks on, and the in-between tones cost the
// snapshot's few bytes more than the marks do. Every pixel then takes the one texel under its centre, at full contrast.
import { familyOf } from "./families.js";
import { groundOf, lying } from "./grounds.js";
import { LEAF_TEXTURE, LEAF_SHADE, OWN_TINT, bare } from "./looks.js";
import { today } from "./picture.js";
import { tile, farOf, SUB, STRIDE } from "./tiles.js";

/** The biome tint as the game draws it on grass (0.2.1's TINT_TEXTURE), and the shade of a north / south and an east / west side. */
const TINT_TEXTURE = [0.519, 0.567, 0.5], SIDE = [0, 0, 0.8, 0.8, 0.6, 0.6, 0.8, 0.8];

/**
 * Before the first row: gives the picture's own point what its leaves need, the frame and a table by the light a pixel keeps (redMost). Any other point (of what is
 * seen past a thin thing, compose.js) has none: see KINDS.leaf. @param {any} P picture.js preparePicture's
 */
export function prepare(P) { P.p.green = new Float32Array(512); P.p.frame = P; }

// ── the box of a pixel ──────────────────────────────────────────────────────────────────────────────────────────────
// Kept in module variables: one call finds it, the planes of a tile are then read at the same place.
let A = 0, B = 0, C = 0, D = 0, AREA = 1, OVER_U = false, OVER_V = false, GROWN = false, E0 = 0, E1 = 0;
/**
 * How much smaller than drawn a growing pattern is read: at 1/2 a tile lies over two blocks each way, at 1/8 over eight, and it runs on over the blocks' borders.
 * LEAST: the pixels a texel must keep, by the coat's `loose`: ground wants more than a wall, or it turns to dust that the picture's text can't hold; courses less.
 */
const TEXEL = SUB / 16, STEPS = [1, 3 / 4, 1 / 2, 3 / 8, 1 / 4, 3 / 16, 1 / 8], LEAST = [0, 1.5, 1, 1.25, 0.9, 0.55];
/** From which cosine between the ray and the face's normal on a face counts as seen square-on. */
const SQUARE_ON = 0.62;
/** From and to which cover, in blocks a pixel, a pattern gives way to its mean, by the coat's `far`: fixed ones, ground, walls (0.11 is about 17 blocks away, 0.25 about 39). */
const FADE = [[0.11, 0.22], [0.11, 0.2], [0.25, 0.45]];
/** Tiles with level joints: read as rows, averaged upwards where a pixel covers more than a texel and a half of them. */
const COURSES = new Set(["bricks", "setts", "slabs", "planks", "courses", "ashlar", "mossAshlar"]);
/** Tiles that are a picture of their one block, not a material: they keep their size. */
const FIXED = new Set("polished slabEdge crate plates4 tableTop tableSide books ribs gourd spikes powderKeg holes lattice rings lamp plate sheets staves oven ovenLit chestTop chestSide chestFront doorUp doorLow straw strawEnd".split(" "));
function fadeOf(foot, far) { const f = FADE[far], a = f[0]; return foot <= a ? 1 : foot >= f[1] ? 0 : (f[1] - foot) / (f[1] - a); }

/**
 * The box of quarter texels pixel p covers on its block face. false: the whole block or more, only the mean is left. GROWN: the pattern is read larger than drawn.
 * @param {any} p @param {number} dir @param {number} turn 1 = the pattern's upright runs along u @param {number} loose 0 fixed, 1 ground (turned and mirrored by the cell), 2 a wall, 3 leaves (turned too), 4 courses, 5 birch bark
 */
function box(p, dir, turn, loose) {
    const foot = p.foot;
    if (foot >= 1) return false;
    const d = p.d, sl = p.slant;
    let u = p.u, v = p.v, a, b;
    if (dir < 2) { a = d.x; b = d.z; } else if (dir < 4) { a = d.x; b = d.y; } else if (dir < 6) { a = d.z; b = d.y; } else { a = 0.7071 * (dir === 6 ? d.x + d.z : d.x - d.z); b = d.y; }
    a /= sl; b /= sl;
    if (loose === 1 || loose === 3) {
        const q = (Math.imul(p.cx, 73856093) ^ Math.imul(p.cy, 19349663) ^ Math.imul(p.cz, 83492791)) >>> 11;
        if ((q & 1) !== 0) u = 1 - u;
        if ((q & 2) !== 0) v = 1 - v;
        if ((q & 4) !== 0) turn = 1;
    }
    let m = 1;
    // on a face seen nearly square-on one size for all of it, by how far its plane is: by the pixel's own distance the change of size drew a ring on a wall
    const most = loose === 0 ? 1 : 1 / (16 * (sl > SQUARE_ON ? 1.1 * sl : 1) * foot * LEAST[loose]);
    if ((GROWN = most < 1)) {
        let n = 1;
        while (n < STEPS.length - 1 && STEPS[n] > most) n++;
        m = STEPS[n];
        // the cell's place among its sixteen neighbours, counted the way u and v run on this face
        const cu = dir === 2 ? -p.cx : dir === 4 ? -p.cz : dir === 5 ? p.cz : p.cx, cv = dir === 0 ? -p.cz : dir === 1 ? p.cz : p.cy;
        u = (u + (cu & 15)) * m; v = (v + (cv & 15)) * m;
        u -= Math.floor(u); v -= Math.floor(v);
    }
    const Q = foot * SUB * m;
    let w = (Q * Math.sqrt(1 + a * a)) | 0, h = (Q * Math.sqrt(1 + b * b)) | 0;
    if ((loose !== 0 && loose !== 5) || w < TEXEL) w = 1;
    if ((loose !== 0 && loose < 4) || h < 1.5 * TEXEL) h = 1;
    if (w >= SUB) { if (h >= SUB) return false; w = SUB; }
    if (h > SUB) h = SUB;
    if (turn === 1) { const t = u; u = v; v = t; const s = w; w = h; h = s; }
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
    const t = tile(c.tile), name = farOf(c.tile), F = name === null ? t.planes : tile(name).planes, fixed = FIXED.has(c.tile);
    return {
        near: t.planes, grown: F, paint: t.planes.length === 3, k: c.contrast / t.deviation, hue: c.hue, turn,
        loose: c.spin ? 1 : fixed ? 0 : COURSES.has(c.tile) ? 4 : c.tile === "birch" ? 5 : 2, far: c.spin ? 1 : fixed ? 0 : 2, soft: name === null ? 1 : COURSES.has(c.tile) ? 0.92 : FAR_SOFT,
    };
}
/** A far version in three tones has more of its texels at the ends than the near one: at the same deviation it looks harder. */
const FAR_SOFT = 0.85;
/** Paints one coat over the calibrated colour b. */
function lay(c, s, p, b, out) {
    const fade = c === null ? 0 : fadeOf(p.foot, c.far);
    if (fade === 0 || !box(p, s.dir, c.turn, c.loose)) return;
    const S = GROWN ? c.grown : c.near, k = c.k * fade * (GROWN ? c.soft : 1), x = k * mean(S[0]);
    if (!c.paint) {
        if (x > 0 || c.hue === null) { const y = 1 + x; out[0] = b[0] * y; out[1] = b[1] * y; out[2] = b[2] * y; return; }
        const h = c.hue; out[0] = b[0] * (1 + h[0] * x); out[1] = b[1] * (1 + h[1] * x); out[2] = b[2] * (1 + h[2] * x);
        return;
    }
    out[0] = b[0] * (1 + x);
    // a strong lump of one colour (redstone in deepslate) would take the other two channels a little under nothing
    const g = 1 + k * mean(S[1]), e = 1 + k * mean(S[2]);
    out[1] = g > 0 ? b[1] * g : 0; out[2] = e > 0 ? b[2] * e : 0;
}
const sides = (up, side, down) => [up, down, side, side, side, side, side, side];

/**
 * Leaves: how much more red moves than green; the most red there may be against green: once the light is on it, on the base air.js gives (its own rule: green at
 * least 1.15 x red), and before the light on 0.2.1's own leaf colour; how dark a green asks for more; 0.2.1's shade by direction code.
 */
const LEAF_RED = 1.15, GREEN_GIVEN = 0.87, GREEN_LIMIT = 0.72, GREEN_DARK = 42 / 255, LEAF_FACE = [0, 3, 1, 1, 2, 2, 1, 1].map((k) => LEAF_SHADE[k]);
/**
 * The most red against green q (0..1, before the light) in pixel p. The owner: trees read green on every face, so dusk and torches, which dim green more than red,
 * ask for a greener leaf; and so does the dark, where the 16 levels lie so far apart that a dull green would fall on grey: from GREEN_DARK down to 0.45.
 */
function redMost(p, s, q) {
    const T = p.green, l = p.light & 255;
    if (T[l] === 0) {
        const f = [1, 1, 1];
        today.factors(p.frame, s, p, l, f);
        T[l] = f[0] > 0 ? Math.min(1, f[1] / f[0]) : 1; T[256 + l] = f[1] / GREEN_DARK;
    }
    const lit = q * T[256 + l];
    return T[l] * (lit >= 1 ? GREEN_GIVEN : 0.45 + (GREEN_GIVEN - 0.45) * lit);
}
/** How much of its pattern a crown keeps where the leaves are read larger: less and less, as its many leaves run into one tone, but never nothing. */
const farLeaf = (foot) => (foot <= 0.1 ? 0.75 : foot >= 0.3 ? 0.45 : 0.9 - 1.5 * foot);
const KINDS = {
    plain(f) {
        const c = sides(dress(f.up), dress(f.side), dress(f.down));
        return { color(s, p, b, out) { lay(c[s.dir], s, p, b, out); } };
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
        const c = dress(f.up), k = c.k, name = bare(typeId), T = LEAF_TEXTURE[name] ?? null, olive = OWN_TINT.has(name), red = olive ? k : k * LEAF_RED;
        return {
            color(s, p, b, out) {
                const t = s.tint, x = box(p, s.dir, 0, 3) ? (GROWN ? farLeaf(p.foot) * mean(c.grown[0]) : mean(c.near[0])) : 0, y = 1 + k * x, g = LEAF_FACE[s.dir] / 255;
                if (t === null || T === null) { out[0] = b[0] * y; out[1] = b[1] * y; out[2] = b[2] * y; return; }
                const own = p.green === undefined, r = (own ? t[0] * T[0] * g : b[0]) * (1 + red * x), q = (own ? t[1] * T[1] * g : b[1]) * y;
                out[2] = (own ? t[2] * T[2] * g : b[2]) * y;
                const m = olive ? Infinity : own ? GREEN_LIMIT : redMost(p, s, q);
                if (r <= q * m) { out[0] = r; out[1] = q; return; }
                const n = (0.299 * r + 0.587 * q) / (0.299 * m + 0.587);
                out[0] = n * m; out[1] = n;
            },
        };
    },
    bench(f) {
        const c = sides(tile(f.up.tile), tile(f.side.tile), tile(f.down.tile));
        return { color(s, p, b, out) { show(c[s.dir], s, p, out); } };
    },
    /** Tag 0: a film that did not ask, the plain colour. */
    frame(f) {
        const c = [null, tile(f.side.tile), ...[0, 1, 2, 3, 4].map((pic) => tile("frame" + pic))];
        return { color(s, p, b, out) { const t = c[s.tag] ?? null; if (t !== null) show(t, s, p, out); } };
    },
    grass(f) {
        const top = dress(f.up), earth = dress(f.side), down = dress(f.down), edge = tile("fringe").planes[0], share = tile("fringe").mean, G = groundOf("dirt");   // under the green edge lies earth, of the same colour as the block of earth below
        return {
            color(s, p, b, out) {
                const dir = s.dir;
                if (dir > 0) { b = G[dir]; out[0] = b[0]; out[1] = b[1]; out[2] = b[2]; }
                if (dir < 2) { lay(dir === 0 ? top : down, s, p, b, out); return; }
                let m = share, x = 0, y = 0, z = 0;
                if (box(p, dir, 0, 0)) m = mean(edge);
                const k = earth.k * fadeOf(p.foot, 1);
                if (k > 0 && box(p, dir, 0, 2)) { const S = GROWN ? earth.grown : earth.near; x = k * mean(S[0]); y = k * mean(S[1]); z = k * mean(S[2]); }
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
function show(t, s, p, out) {
    const k = OWN_SHADE[s.dir], S = t.planes, on = box(p, s.dir, 0, 0), last = S[0].length - 1;
    for (let i = 0; i < 3; i++) out[i] = k * (on ? mean(S[i]) : S[i][last] / (SUB * SUB));
}
let PANE = null;
/** The share of frame, 0..1, in pixel p on a glass face s: for whoever lays glass over what is behind it (air.js through). */
export function frameOf(s, p) { PANE ??= tile("window"); return s.dir < 6 && box(p, s.dir, 0, 0) ? mean(PANE.planes[0]) : PANE.mean; }
/** The same painter over a ground of its own. */
const onGround = (q, G, by = [G]) => ({ ...q, color(s, p, b, out) { const g = (by[s.tag] ?? G)[s.dir]; out[0] = g[0]; out[1] = g[1]; out[2] = g[2]; q.color(s, p, g, out); } });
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
