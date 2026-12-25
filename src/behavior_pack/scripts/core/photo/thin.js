// The capture's side: which cells hold something finer than the engine's ray box. A ray that strikes such a cell writes the CELL down once (its type, a small
// number for its states, its light, where a plant stands in it) and goes on behind it; the shape itself is drawn when the picture is developed
// (compose.js). So a thin thing costs one more cast for the rays through its box, never a wrong pixel, and the ground behind it stays one plain
// surface, which adaptive sampling copies. Pure, deterministic, no Minecraft imports.
import { encodeP1Tokens, decodeP1Tokens, base64urlEncode, base64urlDecode } from "../codec.js";
import { bare, full, KEEP, PASS, SKIP, BLOOMS, PLANTS, TALL_PLANTS } from "./looks.js";

/** Thin things farther than this many blocks are left out: less than a pixel wide. */
export const THIN_FAR = 96;
const damaged = () => new Error("damaged list");

/** The width of a plant's ray box and its height where the engine sinks it (0: it does not); every plant not named: 0.55. Measured in the game. */
const WIDTH = { short_grass: 0.8, fern: 0.8, tall_grass: 0.4, large_fern: 0.4, sunflower: 0.4, lilac: 0.4, rose_bush: 0.4, peony: 0.4, pitcher_plant: 0.4, pointed_dripstone: 0.375 };
const SINKS = { short_grass: 0.8, fern: 0.8 };
/** The ray box of a small flower (the 0.55 ones) lies this far off its picture's middle on both axes: over 1,535 recorded boxes the pushes run from -0.325 to 0.175, those of every other plant from -0.25 to 0.25. */
const LEAN = -0.075;
/** Plants the engine does not push off the middle of their cell. */
const CENTRED = new Set(["bush", "firefly_bush", "sweet_berry_bush", "reeds", "wheat", "carrots", "potatoes", "beetroot", "nether_wart", "melon_stem", "pumpkin_stem", "torchflower_crop", "pitcher_crop", "brown_mushroom", "red_mushroom", "web", "deadbush"]);
/** Few in a line, or something to see behind them that is of the same kind: a ray passes them cell by cell. The others are passed all at once. */
const ONE_BY_ONE = new Set(["reeds", "pointed_dripstone", "web"]);

const SIDES = ["north", "east", "south", "west"], STEP = [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]];
const flag = (v) => v === true || v === 1;
/** What a fence, wall or pane holds on to, when the game does not tell its connections as states (before 1.26.7x; a platform of fences, panes, bars, walls and a gate shot on 1.26.66.1 gives the film of 1.26.71.1 byte for byte). */
const HOLDS = /(_fence|_fence_gate|_wall|_pane|iron_bars|_block|_planks|_log|_wood|_wool|_concrete|_terracotta|stone|bricks?|deepslate|glass|dirt|sand|_ore|bookshelf)$/;
/** Bits 1 north, 2 east, 4 south, 8 west: the sides something is joined to. */
function joined(h, own) {
    let v = 0, known = true;
    for (let i = 0; i < 4; i++) {
        const s = h.state("minecraft:connection_" + SIDES[i]);
        if (s === undefined) { known = false; break; }
        if (flag(s)) v |= 1 << i;
    }
    if (known) return v;
    v = 0;
    for (let i = 0; i < 4; i++) { const t = bare(h.typeAt(STEP[i][0], STEP[i][1], STEP[i][2])); if (t !== "" && (HOLDS.test(t) || own.test(t))) v |= 1 << i; }
    return v;
}
const FACING = { south: 0, west: 1, north: 2, east: 3 };
/** 0 south, 1 west, 2 north, 3 east: from either spelling of the state. */
const looks = (h) => { const c = h.state("minecraft:cardinal_direction"); return c !== undefined ? FACING[c] ?? 0 : (h.state("direction") ?? 0) & 3; };
const THICK = { tip: 0, frustum: 1, middle: 2, base: 3, merge: 4 }, TORCH = { top: 0, unknown: 0, west: 1, east: 2, north: 3, south: 4 };
const TALLNESS = { none: 0, short: 1, tall: 2 };

/**
 * The families: the pattern of the type's name, what a ray does there, the number of the states. PASS and SKIP cost one cast more, KEEP none: the engine's box is
 * right there and only the look is missing.
 */
const FAMILIES = [
    { name: "gate", re: /_?fence_gate$/, act: PASS, v: (h) => looks(h) | (flag(h.state("open_bit")) ? 4 : 0) | (flag(h.state("in_wall_bit")) ? 8 : 0) },
    { name: "fence", re: /_?fence$/, act: PASS, v: (h) => joined(h, /_fence(_gate)?$/) },
    { name: "wall", re: /_wall$/, act: PASS, v: (h) => { let v = flag(h.state("wall_post_bit")) ? 256 : 0; for (let i = 0; i < 4; i++) v |= (TALLNESS[h.state("wall_connection_type_" + SIDES[i])] ?? 0) << (2 * i); return v; } },
    { name: "pane", re: /glass_pane$/, act: KEEP, v: (h) => joined(h, /_pane$/) },
    { name: "bars", re: /_?bars$/, act: PASS, v: (h) => joined(h, /_?(bars|_pane)$/) },
    { name: "torch", re: /(^|_)torch$/, act: PASS, v: (h) => TORCH[h.state("torch_facing_direction")] ?? 0 },
    { name: "lantern", re: /(^|_)lantern$/, not: /^sea_|^jack/, act: PASS, v: (h) => (flag(h.state("hanging")) ? 1 : 0) },
    { name: "chain", re: /(^|_)chain$/, act: PASS, v: (h) => ({ x: 1, z: 2 })[h.state("pillar_axis")] ?? 0 },
    { name: "ladder", re: /^ladder$/, act: PASS, v: (h) => h.state("facing_direction") ?? 2 },
    { name: "vine", re: /^vine$/, act: PASS, v: (h) => h.state("vine_direction_bits") ?? 0 },
    { name: "film", re: /^(glow_lichen|sculk_vein|resin_clump)$/, act: PASS, v: (h) => h.state("multi_face_direction_bits") ?? 0 },
    { name: "rail", re: /(^|_)rail$/, act: PASS, v: (h) => h.state("rail_direction") ?? 0 },
    { name: "litter", re: /^(leaf_litter|wildflowers|pink_petals)$/, act: PASS, v: (h) => ((h.state("growth") ?? 3) & 3) | (looks(h) << 2) },
    { name: "lily", re: /^waterlily$/, act: SKIP, v: () => 0 },
    { name: "bamboo", re: /^bamboo$/, act: PASS, stack: true, v: (h) => ({ no_leaves: 0, small_leaves: 1, large_leaves: 2 })[h.state("bamboo_leaf_size")] ?? 0 },
    { name: "bell", re: /^bell$/, act: PASS, v: (h) => (({ standing: 0, hanging: 1, side: 2, multiple: 3 })[h.state("attachment")] ?? 0) | ((h.state("direction") ?? 0) << 2) },
    { name: "glass", re: /(^|_)glass$/, act: KEEP, v: () => 0 },
    { name: "bed", re: /^bed$/, act: PASS, v: (h) => (h.state("direction") ?? 0) | (flag(h.state("head_piece_bit")) ? 4 : 0) },
    { name: "chest", re: /(^|_)chest$/, act: PASS, v: (h) => { const c = h.state("minecraft:cardinal_direction"); return c !== undefined ? FACING[c] ?? 0 : ({ 2: 2, 3: 0, 4: 1, 5: 3 })[h.state("facing_direction")] ?? 0; } },
    // the leaf's place comes from the engine's hit (learn()): its states tell it only together with the other half's
    { name: "door", re: /_door$/, act: KEEP, leaf: true, v: (h) => (flag(h.state("upper_block_bit")) ? 16 : 0) },
    { name: "trap", re: /trapdoor$/, act: KEEP, leaf: true, v: () => 0 },
];

const plantStates = (name) => {
    switch (name) {
        case "wheat": case "carrots": case "potatoes": case "beetroot": case "sweet_berry_bush": case "melon_stem": case "pumpkin_stem": case "torchflower_crop": case "pitcher_crop": return (h) => (h.state("growth") ?? 7) & 7;
        case "nether_wart": return (h) => (h.state("age") ?? 3) & 3;
        case "pointed_dripstone": return (h) => (THICK[h.state("dripstone_thickness")] ?? 0) | (flag(h.state("hanging")) ? 8 : 0);
        default: return () => 0;
    }
};
/** The states a drawing asks for, from the number kept. */
export function statesOf(name, v) {
    switch (name) {
        case "nether_wart": return { age: v & 3 };
        case "pointed_dripstone": return { dripstone_thickness: ["tip", "frustum", "middle", "base", "merge"][v & 7] ?? "tip", hanging: (v & 8) !== 0 };
        default: return { growth: v & 7 };
    }
}

/** Green tufts and litter: far away their mean is the ground's, and drawn they only flicker (measured: all scores best without them from about 40 blocks on). */
const GRASSY = /^(short_grass|tall_grass|fern|large_fern|bush|leaf_litter|short_dry_grass|tall_dry_grass|pale_moss_carpet)$/, GRASS_FAR = 44;
/**
 * The game itself draws no flower farther than about 55 blocks, zoomed in or not (the recorded screens at 60 degrees and at 2x zoom: poppies 40-50 blocks away 15 of 15 there,
 * at 57 blocks and more 1 of 17), and a pixel of pure red or yellow on a far wall is the first thing one sees there. Cane is drawn at any distance. Double flowers are taken to go with them.
 * Nor crops: a village's 19, 63-93 blocks away, are none of them on the game's screen, and in the photo they were a bright green strip behind the houses.
 */
const FLOWER_FAR = 55, CROPS = /^(wheat|carrots|potatoes|beetroot|nether_wart|torchflower_crop|pitcher_crop|(melon|pumpkin)_stem)$/;
const farOf = (name) => (GRASSY.test(name) ? GRASS_FAR : BLOOMS.has(name) || CROPS.test(name) ? FLOWER_FAR : 999);

const kinds = new Map();
/** What to do with a block type: null (the engine's box with 0.2.1's rules) or its family. Kept for good: names do not change. */
export function kindOf(typeId) {
    let k = kinds.get(typeId);
    if (k !== undefined) return k;
    const name = bare(typeId); k = null;
    if (PLANTS.has(name)) k = { name, fam: "plant", act: ONE_BY_ONE.has(name) ? PASS : SKIP, v: plantStates(name), tall: TALL_PLANTS.has(name), width: CENTRED.has(name) ? 0 : WIDTH[name] ?? 0.55, lean: name in WIDTH ? 0 : LEAN, sink: SINKS[name] ?? 0, leaf: false, far: farOf(name) };
    else for (const f of FAMILIES) if (f.re.test(name) && !(f.not && f.not.test(name))) { k = { name, fam: f.name, act: f.act, v: f.v, tall: false, width: 0, sink: 0, leaf: f.leaf === true, stack: f.stack === true, far: farOf(name) }; break; }
    kinds.set(typeId, k);
    return k;
}

/** Plants are pushed off the middle of their cell by at most this much; nearer than OWN_NEAR the lens is inside the thing. */
const PUSH = 0.25, OWN_NEAR = 0.35;

/** The list of one photo. cells: { type, k, x, y, z, v, light, ox, oz, oy } with the plant's place as the intervals the hits allow (x0..x1, z0..z1). */
/** @param {number} limit nothing farther than this is listed (THIN_FAR) */
export const createList = (limit) => ({ cells: [], at: new Map(), last: null, limit });

/**
 * One struck cell goes into the list, once.
 * @param {any} list createList()'s @param {any} k its kind (kindOf) @param {any} h the place (hit.js) @returns {number} KEEP, PASS or SKIP (looks.js)
 */
export function strike(list, k, h) {
    const c = h.cell; let q = list.last, y = c.y;
    if (h.t < OWN_NEAR && k.act !== KEEP) return k.act;
    if (h.t > list.limit || h.t > k.far) return k.act === KEEP ? KEEP : SKIP;
    if (k.tall && q !== null && q.type === h.typeId && q.x === c.x && q.z === c.z && (q.y === y || q.y === y - 1)) y = q.y;
    else if (k.tall && flag(h.state("upper_block_bit"))) y--;
    if (q === null || q.x !== c.x || q.y !== y || q.z !== c.z || q.type !== h.typeId) {
        const key = ((c.x & 1023) * 1024 + (c.z & 1023)) * 512 + ((y + 64) & 511);
        q = list.at.get(key);
        if (q === undefined || q.type !== h.typeId) {
            q = { type: h.typeId, k, x: c.x, y, z: c.z, v: k.v(h), light: h.lightAt(0, 0, 0), t: h.t, x0: -PUSH, x1: PUSH, z0: -PUSH, z1: PUSH, sink: 0, done: k.width === 0 && !k.leaf };
            list.at.set(key, q); list.cells.push(q);
            if (k.stack) column(list, k, h);
        }
        list.last = q;
    }
    if (k.fam === "glass") q.v |= 1 << h.dir;
    else if (!q.done && h.t < 32) learn(q, k, h);
    return k.act;
}
/**
 * Bamboo stands in columns: the cell first struck brings the whole one, up and down, by a block read a cell (a fifth of a cast's price). A photo in a grove runs out
 * of its casts through thin things (capture.js THIN_SHARE), and stalks known only where a ray met them hung in the air in pieces.
 */
const COLUMN = 24;
function column(list, k, h) {
    const c = h.cell;
    for (const up of [-1, 1]) for (let n = 1; n <= COLUMN; n++) {
        const dy = up * n, y = c.y + dy, key = ((c.x & 1023) * 1024 + (c.z & 1023)) * 512 + ((y + 64) & 511), own = list.at.get(key);
        if (own !== undefined && own.type === h.typeId) continue;
        if (h.typeAt(0, dy, 0) !== h.typeId) break;
        const q = { type: h.typeId, k, x: c.x, y, z: c.z, v: k.v({ state: (name) => h.stateAt(0, dy, 0, name) }), light: h.lightAt(0, dy, 0), t: h.t, x0: -PUSH, x1: PUSH, z0: -PUSH, z1: PUSH, sink: 0, done: true };
        list.at.set(key, q); list.cells.push(q);
    }
}
const AXIS = ["y", "y", "z", "z", "x", "x"], ACROSS = [["x", "z"], ["x", "z"], ["x", "y"], ["x", "y"], ["z", "y"], ["z", "y"]], TOLD = 0.02;
/** How the engine tells a coordinate: from the cell's corner, without sign and without whole blocks (F49). */
const part = (v) => { const a = Math.abs(v); return a - Math.floor(a); }, gap = (a, b) => { const e = Math.abs(a - b); return Math.min(e, 1 - e); };
/**
 * The distance at which the ray met the face the engine names. A plant is pushed off the middle of its cell, so its box can stand over the cell's rim, and what the engine tells is
 * then the mirror of the true place (below 0) or one block short of it (above 1): of the planes a push allows, the one where the ray is at the point the engine tells.
 * @returns {number} -1: none
 */
function struckAt(k, h) {
    const p = h.told, dir = h.dir, a = AXIS[dir], v = p[a], o = h.o, d = h.d, c = h.cell, [m, n] = ACROSS[dir], half = (dir === 5 || dir === 2 ? k.width : -k.width) / 2 - 0.5 - k.lean;
    if (Math.abs(d[a]) < 1e-9) return -1;
    let best = -1, least = TOLD;
    for (let i = 0; i < 3; i++) {
        const s = i === 0 ? v : i === 1 ? -v : v + 1; if (dir < 2 ? i === 1 : Math.abs(s + half) > PUSH + TOLD) continue;
        const t = (c[a] + s - o[a]) / d[a], e = Math.max(gap(part(o[m] + d[m] * t - c[m]), part(p[m])), gap(part(o[n] + d[n] * t - c[n]), part(p[n])));
        if (t > 0 && e < least) { least = e; best = t; }
    }
    return best;
}
/** Where in its cell a plant stands, from where the ray met the engine's box: a side face gives one axis exactly, every point of the box bounds the other. */
function learn(q, k, h) {
    // begun inside the box (h.told null): the ray's first point in the cell is a point of the box, on none of its faces
    const o = h.o, d = h.d, inside = !k.leaf && !h.told, t = k.leaf || inside ? h.t : struckAt(k, h); if (t < 0) return;
    const x = o.x + d.x * t - q.x, y = o.y + d.y * t - q.y, z = o.z + d.z * t - q.z, dir = inside ? -1 : h.dir;
    if (k.leaf) {
        // a door's or trapdoor's leaf: a broad face is one that is struck away from the cell's rim
        const u = dir < 4 ? x : z, w = dir < 2 ? z : y;
        if (k.fam === "door" ? dir > 1 && u > 0.2 && u < 0.8 : u > 0.2 && u < 0.8 && w > 0.2 && w < 0.8) { const p = dir < 2 ? y : dir < 4 ? z : x; q.v |= (dir < 2 ? 1 : dir < 4 ? 2 : 3) | (p > 0.5 ? 4 : 0) | 8; q.done = true; }
        return;
    }
    const r = k.width / 2, a = x - 0.5 - k.lean, b = z - 0.5 - k.lean;
    if (dir === 5) { if (q.x0 !== q.x1) q.x0 = q.x1 = near(a + r); } else if (dir === 4) { if (q.x0 !== q.x1) q.x0 = q.x1 = near(a - r); }
    else { if (a - r > q.x0) q.x0 = Math.min(a - r, q.x1); if (a + r < q.x1) q.x1 = Math.max(a + r, q.x0); }
    if (dir === 2) { if (q.z0 !== q.z1) q.z0 = q.z1 = near(b + r); } else if (dir === 3) { if (q.z0 !== q.z1) q.z0 = q.z1 = near(b - r); }
    else { if (b - r > q.z0) q.z0 = Math.min(b - r, q.z1); if (b + r < q.z1) q.z1 = Math.max(b + r, q.z0); }
    if (dir === 0 && k.sink > 0) q.sink = Math.max(0, Math.min(0.25, k.sink - y));
    if (q.x0 === q.x1 && q.z0 === q.z1 && (k.sink === 0 || q.sink > 0)) q.done = true;
}
const near = (v) => Math.max(-PUSH, Math.min(PUSH, v));

/** One byte for a push of -0.25 .. 0.25 on each axis (16 steps), one for the sink. */
const step16 = (v) => Math.max(0, Math.min(15, Math.round((v + 0.25) * 30)));
/** The list as development reads it: plain numbers, the plant's place settled (the middle of what the hits allow). */
const settled = (q) => ({ type: q.type, x: q.x, y: q.y, z: q.z, v: q.v, light: q.light & 255, ox: step16((q.x0 + q.x1) / 2) / 30 - 0.25, oz: step16((q.z0 + q.z1) / 2) / 30 - 0.25, sink: Math.round(q.sink * 32) / 32 });
export function settle(list) { return list.cells.map(settled); }

/** The mobs as development reads them: the box in steps of 1/32 block, the body's yaw in whole degrees, the light of its middle, a sheep's colour, the capture's colour. */
const M = 32, byte = (v, none) => (Number.isInteger(v) && v >= 0 && v < 256 ? v : none);
export function settleMobs(entities) {
    return entities.map((e) => {
        const w = Math.max(1, Math.round((e.max.x - e.min.x) * M)), l = Math.max(1, Math.round((e.max.z - e.min.z) * M)), h = Math.max(1, Math.round((e.max.y - e.min.y) * M));
        const x = Math.round(e.min.x * M) / M, y = Math.round(e.min.y * M) / M, z = Math.round(e.min.z * M) / M;
        return { type: e.type, min: { x, y, z }, max: { x: x + w / M, y: y + h / M, z: z + l / M }, yaw: Number.isFinite(e.yaw) ? Math.round(e.yaw) % 360 : 0, light: byte(e.light, 15), color: byte(e.color, null), albedo: byte(e.albedo, 11) };
    });
}
/**
 * A mob as whole numbers: name, place from the eye's cell, size, yaw, light, colour (-1: none), albedo; and back. Each has its range: within 256 blocks of the eye and up to
 * 64 blocks large, more than a photo reaches. The writer leaves a mob out that is not in it, so the reader takes one for damage: the drawing cannot do with any number.
 */
const LEAST = [0, -256 * M, -256 * M, -256 * M, 1, 1, 1, -359, 0, -1, 0], MOST = [65535, 256 * M, 256 * M, 256 * M, 64 * M, 64 * M, 64 * M, 359, 255, 255, 255], ROW = LEAST.length;
const inRange = (row, from = 0) => { for (let c = 0; c < ROW; c++) { const v = row[from + c]; if (!Number.isInteger(v) || v < LEAST[c] || v > MOST[c]) return false; } return true; };
function packMobs(mobs, ex, ey, ez) {
    const names = [], rows = [];
    for (const e of mobs) {
        const at = names.indexOf(e.type), row = [at < 0 ? names.length : at, (e.min.x - ex) * M, (e.min.y - ey) * M, (e.min.z - ez) * M, (e.max.x - e.min.x) * M, (e.max.y - e.min.y) * M, (e.max.z - e.min.z) * M, e.yaw, e.light, e.color ?? -1, e.albedo];
        if (inRange(row)) { if (at < 0) names.push(e.type); rows.push(...row); }
    }
    return [names.map(bare), rows];
}
function unpackMobs(j, ex, ey, ez) {
    if (!Array.isArray(j) || !Array.isArray(j[0]) || !Array.isArray(j[1])) throw damaged();
    const [names, r] = j, out = []; if (r.length % ROW !== 0) throw damaged();
    for (let i = 0; i < r.length; i += ROW) { if (!inRange(r, i)) throw damaged(); const x = r[i + 1] / M + ex, y = r[i + 2] / M + ey, z = r[i + 3] / M + ez; if (typeof names[r[i]] !== "string") throw damaged(); out.push({ type: full(names[r[i]]), min: { x, y, z }, max: { x: x + r[i + 4] / M, y: y + r[i + 5] / M, z: z + r[i + 6] / M }, yaw: r[i + 7], light: r[i + 8], color: r[i + 9] < 0 ? null : r[i + 9], albedo: r[i + 10] }); }
    return out;
}

/** A cell in the text: its type's number, y, z (from the cell before it of the same type and height, else from the eye), x, the states' two bytes, light, the push, the sink. */
const COLS = 9;
/** Cells a step codes, reads or numbers (a photo in a bamboo grove lists some 3,000: in one piece they took 15 to 29 ms on the server). */
const BLOCK = 160, LOOKED = 400, INDEX = 1048576;
/**
 * The list as text: the types' names, then blocks of BLOCK cells, each one byte plane per column through the frame's own token packing, sorted so that runs are long; the mobs beside them.
 * @param {any[]} cells the capture's own (createList().cells) or settle()'s @param {readonly number[]} eye the header's @param {any[]} mobs settleMobs()'s @returns {Generator<undefined, string>}
 */
export function* encodeSteps(cells, eye, mobs = []) {
    if (!cells.length && !mobs.length) return "";
    const ex = Math.floor(eye[0]), ey = Math.floor(eye[1]), ez = Math.floor(eye[2]), names = [], at = new Map(), keys = new Float64Array(cells.length); let n = 0;
    for (let i = 0; i < cells.length; i++) {
        const c = cells[i]; let t = at.get(c.type); if (t === undefined) at.set(c.type, t = names.push(c.type) - 1);
        if (t < 256) keys[n++] = (((t * 256 + ((c.y - ey + 128) & 255)) * 256 + ((c.z - ez + 128) & 255)) * 256 + ((c.x - ex + 128) & 255)) * INDEX + i;   // (a number's bits: type, y, z, x, which one)
        if (i % LOOKED === LOOKED - 1) yield;
    }
    keys.subarray(0, n).sort(); yield;   // numbers alone: the engine's own sort, without a call per pair
    const text = [];
    for (let from = 0; from < n; from += BLOCK) {
        const m = Math.min(BLOCK, n - from), T = new Uint8Array(m * COLS); let p = null;
        for (let i = 0; i < m; i++) {
            const c = cells[keys[from + i] % INDEX], own = c.x0 === undefined, ox = own ? c.ox : (c.x0 + c.x1) / 2, oz = own ? c.oz : (c.z0 + c.z1) / 2;
            T[i] = at.get(c.type); T[m + i] = c.y - ey + 128; T[2 * m + i] = p !== null && p.type === c.type && p.y === c.y ? c.z - p.z : c.z - ez + 128; T[3 * m + i] = c.x - ex + 128;
            T[4 * m + i] = c.v; T[5 * m + i] = c.v >> 8; T[6 * m + i] = c.light; T[7 * m + i] = (step16(ox) << 4) | step16(oz); T[8 * m + i] = Math.round(c.sink * 32); p = c;
        }
        text.push(base64urlEncode(encodeP1Tokens(T, m))); yield;
    }
    // (quotes of the other kind: the text stands inside a stored JSON record, where " takes two bytes; no id has one)
    return JSON.stringify({ t: names.slice(0, 256).map(bare), n, l: text.map((q) => q.length), m: packMobs(mobs, ex, ey, ez) }).replace(/"/g, "'") + "|" + text.join("");
}
/**
 * The same in at most `room` signs: over it the farthest things go, plants, fences and mobs alike, until the rest fits (nothing at all always does). Rare: a
 * photo whose text does not fit into its store record. Each try is a whole text, so the first is made where the full one's length says it should fit.
 * @param {any[]} cells @param {readonly number[]} eye @param {any[]} mobs @param {number} room >= 0 @returns {Generator<undefined, string>}
 */
export function* encodeWithin(cells, eye, mobs, room) {
    const whole = yield* encodeSteps(cells, eye, mobs); if (whole.length <= room) return whole;
    const total = cells.length + mobs.length, keys = new Float64Array(total);
    // (a number's bits: the distance's square in 1/64, then which one: cells, then mobs)
    const far = (x, y, z) => Math.floor(((x - eye[0]) ** 2 + (y - eye[1]) ** 2 + (z - eye[2]) ** 2) * 64) * INDEX;
    for (let i = 0; i < total; i++) {
        const c = cells[i], e = mobs[i - cells.length];
        keys[i] = i + (c !== undefined ? far(c.x + 0.5, c.y + 0.5, c.z + 0.5) : far((e.min.x + e.max.x) / 2, (e.min.y + e.max.y) / 2, (e.min.z + e.max.z) / 2));
        if (i % LOOKED === LOOKED - 1) yield;
    }
    keys.sort(); yield;
    let best = "", fits = 0, over = total, n = Math.floor((total * room) / whole.length);
    while (over - fits > 1) {
        n = Math.max(fits + 1, Math.min(over - 1, n));
        const near = [], some = []; for (let i = 0; i < n; i++) { const k = keys[i] % INDEX; if (k < cells.length) near.push(cells[k]); else some.push(mobs[k - cells.length]); }
        const text = yield* encodeSteps(near, eye, some); if (text.length <= room) { fits = n; best = text; } else over = n;
        n = (fits + over) >> 1;
    }
    return best;
}
/** @returns {Generator<undefined, { cells: any[], mobs: any[] }>} throws on damage */
export function* decodeSteps(text, eye) {
    if (text === "") return { cells: [], mobs: [] };
    const cut = text.lastIndexOf("|"), j = JSON.parse(text.slice(0, cut).replace(/'/g, '"')), ex = Math.floor(eye[0]), ey = Math.floor(eye[1]), ez = Math.floor(eye[2]), types = j.t.map(full), cells = [], mobs = unpackMobs(j.m, ex, ey, ez); yield;
    if (!Number.isInteger(j.n) || j.n < 0 || !Array.isArray(j.l) || j.l.length !== Math.ceil(j.n / BLOCK)) throw damaged();
    for (let b = 0, at = cut + 1, left = j.n; left > 0; b++, left -= BLOCK) {
        const m = Math.min(BLOCK, left), code = base64urlDecode(text.slice(at, at += j.l[b])), A = code === null ? null : decodeP1Tokens(code, m, m * COLS, 0, 255); if (A === null || !A.ok) throw damaged();
        const T = A.bytes; let p = null;
        for (let i = 0; i < m; i++) {
            if (T[i] >= types.length) throw damaged();
            const type = types[T[i]], y = T[m + i] - 128 + ey, z = p !== null && p.type === type && p.y === y ? p.z + T[2 * m + i] : T[2 * m + i] - 128 + ez, o = T[7 * m + i];
            cells.push(p = { type, x: T[3 * m + i] - 128 + ex, y, z, v: T[4 * m + i] + T[5 * m + i] * 256, light: T[6 * m + i], ox: (o >> 4) / 30 - 0.25, oz: (o & 15) / 30 - 0.25, sink: T[8 * m + i] / 32 });
        }
        yield;
    }
    return { cells, mobs };
}
const whole = (job) => { for (;;) { const q = job.next(); if (q.done) return q.value; } };
/** Both in one go, for tools. */
export const encodeList = (cells, eye, mobs) => whole(encodeSteps(cells, eye, mobs)), decodeList = (text, eye) => whole(decodeSteps(text, eye));
