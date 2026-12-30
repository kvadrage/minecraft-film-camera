// core/far_read.js — far land in a picture: land that is in the host's memory but does not tick ("asleep"), read without
// waking it (docs/v0.3-DESIGN.md, decision 7 D; F158–F197). Pure (no Minecraft imports), tests/unit/far_read.test.mjs.
// engine/far_reader.js does the reading; here is what it decides by:
//
//  * farRefusal()       when a picture does not try: another dimension or an eye under water, rain, "Capture load: Light".
//  * sectionBox()       which cells to copy for a block: its chunk section and one spare cell on EVERY side (F180: without
//                       them beds, chests, doors and two-block plants copy as air), clamped to the world's height.
//  * createTintMemory() the tint of grass, leaves and water, which no script can read asleep (F181): borrowed from the
//                       nearest reading in ticking land, by kind (F185); SEED_COLUMNS / SEED_SPOTS say where those are taken.
//                       And the colour of a block the table does not know (another add-on's): the last one read of its type.
//  * farVerdict()       one word for the status page: what became of the far land in a finished picture.

import { blockColor } from "../data/block_colors_v1.js";
import { kindOf, depthOf, KIND_BLOCK } from "./pixel.js";

/** @typedef {import("./raymath.js").Vec3} Vec3 */
/** @typedef {{ red: number, green: number, blue: number }} RGB01 */

export const SECTION = 16;
/**
 * Chunk sections one picture may copy; what lies in further ones stays haze. No natural picture met it: 0.2.1's drawing took
 * at most 56 (F187), 0.3's, which also asks for the blocks beside the struck ones, 60.
 */
export const FAR_SECTIONS_MAX = 96;
/** So many copies made, a block BESIDE a struck one (a fence's neighbour) starts no new one: the last are for struck blocks. */
export const FAR_NEIGHBOUR_MAX = 80;
/** Every copy's name starts so: a script instance finds what an earlier one left behind. */
export const FAR_COPY_PREFIX = "filmcam:far_";

/** Chunk or section coordinate of a cell coordinate. @param {number} v */
export const sectionOf = (v) => Math.floor(v / SECTION);

// ── when a picture tries ───────────────────────────────────────────────────────

/** @typedef {"place" | "weather" | "light"} FarRefusal */
/** @typedef {"far" | "missing" | "near" | "error" | FarRefusal} FarWord */

/**
 * Why a picture does not look for far land (it is then taken as before 0.3), or null when it does: only the Overworld has
 * a far view without a nearer fog, rain hides everything past 80 blocks, water past a few, and "Capture load: Light" is the
 * switch for a weak device (decision 5). Night is no reason.
 * @param {{ dim: string, wx: string, uw: unknown, captureLoad: unknown }} shot
 * @returns {FarRefusal | null}
 */
export function farRefusal(shot) {
    if (!String(shot.dim).toLowerCase().endsWith("overworld") || shot.uw) return "place";
    if (shot.wx !== "clear") return "weather";
    return shot.captureLoad === "light" ? "light" : null;
}

/**
 * Whether a photo asks past its reach if land is there at all (core/reach.js LAND_REACH). That takes no copy, so rain is no reason against it: there the
 * mountain behind the rain is the fog's colour before a lighter sky. @param {{ dim: string, uw: unknown, captureLoad: unknown }} shot
 */
export const asksForLand = (shot) => farRefusal({ ...shot, wx: "clear" }) === null;

/** A block at this depth code or a deeper one is far land, awake or asleep: 68 blocks, past the four chunks that tick at any simulation distance. */
export const FAR_SEEN_CODE = 28;
/** @param {ArrayLike<number>} words */
function showsFarLand(words) {
    for (let i = 0; i < words.length; i++) if (kindOf(words[i]) === KIND_BLOCK && depthOf(words[i]) >= FAR_SEEN_CODE) return true;
    return false;
}

/**
 * What became of the far land in a finished picture that tried: "far" — sleeping land is in it; "error" — the reading
 * failed; "missing" — a ray ended early at land that is not loaded; and where all of the land within reach was there and no
 * ray met a sleeping block, the picture itself says it: "far" — far land that ticks is in it (FAR_SEEN_CODE), "near" —
 * nothing far is.
 * @param {{ failed: boolean, drawn: number, lost: number, reachMin: number, maxReach: number, words?: ArrayLike<number> }} r
 *   drawn / lost: sleeping hits read / left as haze; words: the picture's (none: it is taken again)
 * @returns {FarWord}
 */
export function farVerdict(r) {
    if (r.failed) return "error";
    if (r.drawn > 0) return "far";
    if (r.lost > 0) return "error";
    if (r.reachMin < r.maxReach) return "missing";
    return showsFarLand(r.words ?? []) ? "far" : "near";
}

// ── the copies ─────────────────────────────────────────────────────────────────

/** The chunk section of a cell, as a map key. @param {Vec3} l @returns {string} */
export const sectionKey = (l) => sectionOf(l.x) + "," + sectionOf(l.y) + "," + sectionOf(l.z);

/**
 * The box to copy for a cell: its chunk section and one spare cell on every side, within the world's height. The section
 * lies in ONE chunk column, so where a ray has just hit, all of it is in memory; only spare cells may copy as air.
 * @param {Vec3} l a cell @param {{ min: number, max: number }} height heightRange (max exclusive)
 * @returns {{ from: Vec3, to: Vec3 }} both corners inclusive
 */
export function sectionBox(l, height) {
    const x = sectionOf(l.x) * SECTION, y = sectionOf(l.y) * SECTION, z = sectionOf(l.z) * SECTION;
    return {
        from: { x: x - 1, y: Math.max(height.min, y - 1), z: z - 1 },
        to: { x: x + SECTION, y: Math.min(height.max - 1, y + SECTION), z: z + SECTION },
    };
}

// ── the tint ───────────────────────────────────────────────────────────────────

/** A colour the game keeps in bytes, as its scripts read it (0 … 1). @param {number} r @param {number} g @param {number} b */
const bytes = (r, g, b) => Object.freeze([r / 255, g / 255, b / 255]);
const LEAVES = bytes(138, 138, 138), WATER = bytes(113, 132, 255);
/**
 * map_color.tintedColor = the block's own base colour × the tint of its place (F185). The bases that are not white, the
 * tints of a plains, and the two leaves whose tint is the same everywhere, read on BDS 1.26.66.1 and 1.26.70.3; exact:
 * rounded to three digits a spruce leaf could get another colour entry. tests/e2e/scripts/e2e_far.js compares them with
 * the running game.
 * @type {Readonly<Record<string, readonly number[]>>}
 */
export const TINT_BASE = Object.freeze({
    "minecraft:oak_leaves": LEAVES, "minecraft:jungle_leaves": LEAVES, "minecraft:acacia_leaves": LEAVES,
    "minecraft:dark_oak_leaves": LEAVES, "minecraft:mangrove_leaves": LEAVES, "minecraft:vine": bytes(170, 170, 170),
    "minecraft:water": WATER, "minecraft:flowing_water": WATER,
});
/** @type {Readonly<Record<string, readonly number[]>>} */
export const PLAINS_TINT = Object.freeze({ grass: bytes(146, 188, 88), foliage: bytes(118, 170, 46), water: bytes(68, 175, 245) });
/** The finished colour of the two leaves: LEAVES × (128, 167, 85) and (97, 153, 97). @type {Readonly<Record<string, readonly number[]>>} */
export const FIXED_TINT = Object.freeze({
    "minecraft:birch_leaves": Object.freeze([128, 167, 85].map((v, i) => (v / 255) * LEAVES[i])),
    "minecraft:spruce_leaves": Object.freeze([97, 153, 97].map((v, i) => (v / 255) * LEAVES[i])),
});
const WHITE = Object.freeze([1, 1, 1]);

/** The kind of tint a block takes from its place ("grass" | "foliage" | "water"), or null. @param {string} typeId */
export const tintKind = (typeId) => (typeId in FIXED_TINT ? null : blockColor(typeId)?.biome ?? null);
/**
 * A block outside the colour table (another add-on's, or one of a newer game): the capture core paints it with its
 * map_color, so in sleeping land that must be borrowed too. @param {string} typeId
 */
export const isForeign = (typeId) => blockColor(typeId) === undefined;

/**
 * The chunk columns round the eye whose tints are read before the picture's first ray, nearest first. A radius of five
 * chunks holds every ticking column next to sleeping land within reach at any simulation distance (F153: at 8 and more
 * none of it sleeps).
 * @type {readonly (readonly [number, number])[]}
 */
export const SEED_COLUMNS = Object.freeze((() => {
    /** @type {[number, number][]} */
    const out = [];
    for (let x = -5; x <= 5; x++) for (let z = -5; z <= 5; z++) if (x * x + z * z <= 26) out.push([x, z]);
    return out.sort((a, b) => a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2);
})());
/** The cells of a column looked down on, one ray each. */
export const SEED_SPOTS = Object.freeze([[8, 8], [3, 3], [12, 3], [3, 12], [12, 12]]);
/** Cells this many blocks a side share the reading nearest to their middle (the readings lie four to nine blocks apart). */
const PATCH = 4;

/**
 * The tints a picture has read in ticking land, and what it lends to sleeping land: the nearest reading of the kind taken
 * before the first ray (seed), else the last one a ray brought (learn), else the plains'.
 *
 * A foreign block (isForeign) has a colour of its own: its type's last reading, wherever it was taken. The core draws from
 * the top down, far land before near, so the capture area hands every picture the same map (`foreign`): what one picture has
 * read awake serves the next ones. Within a picture a type keeps the first answer, or a far wall would come out in two
 * colours. A type never read awake has none, and the core draws it in its mid-grey, as any block without a map_color: its
 * shape is certain, and a hole in a far building would be the greater error.
 * @param {Map<string, RGB01>} [foreign]
 */
export function createTintMemory(foreign = new Map()) {
    /** @type {Record<string, { x: number, z: number, tint: number[] }[]>} */
    const seeds = {};
    /** @type {Record<string, readonly number[]>} */
    const last = {};
    /** What this picture has said of a foreign type. @type {Map<string, RGB01 | undefined>} */
    const said = new Map();
    /** The nearest seed per kind and patch. @type {Map<string, readonly number[]>} */
    const near = new Map();

    /** @param {string} typeId @param {RGB01 | undefined} c a tintedColor @param {(kind: string, tint: number[]) => void} keep */
    function take(typeId, c, keep) {
        if (!c) return;
        const kind = tintKind(typeId);
        if (!kind) {
            if (isForeign(typeId)) foreign.set(typeId, { red: c.red, green: c.green, blue: c.blue });
            return;
        }
        const b = TINT_BASE[typeId] ?? WHITE;
        keep(kind, [c.red / b[0], c.green / b[1], c.blue / b[2]]);
    }
    /** @param {string} kind @param {Vec3} l */
    function nearest(kind, l) {
        const list = seeds[kind];
        if (!list) return undefined;
        const px = Math.floor(l.x / PATCH), pz = Math.floor(l.z / PATCH), key = kind + px + "," + pz;
        let tint = near.get(key);
        if (!tint) {
            const x = (px + 0.5) * PATCH, z = (pz + 0.5) * PATCH;
            let best = Infinity;
            for (const s of list) {
                const q = (s.x - x) ** 2 + (s.z - z) ** 2;
                if (q < best) {
                    best = q;
                    tint = s.tint;
                }
            }
            near.set(key, /** @type {readonly number[]} */ (tint));
        }
        return tint;
    }
    return {
        /** A reading taken at a place, before the first ray. @param {string} typeId @param {RGB01 | undefined} c @param {{ x: number, z: number }} at */
        seed(typeId, c, at) {
            take(typeId, c, (kind, tint) => (seeds[kind] ??= []).push({ x: at.x, z: at.z, tint }));
        },
        /** A reading a ray of the picture brought. @param {string} typeId @param {RGB01 | undefined} c */
        learn(typeId, c) {
            take(typeId, c, (kind, tint) => { last[kind] = tint; });
        },
        /** What map_color.tintedColor would say of a sleeping block (undefined: no tinted kind, or foreign and never read). @param {string} typeId @param {Vec3} l */
        tinted(typeId, l) {
            const fixed = FIXED_TINT[typeId];
            if (fixed) return { red: fixed[0], green: fixed[1], blue: fixed[2] };
            const kind = tintKind(typeId);
            if (!kind) {
                if (!said.has(typeId)) said.set(typeId, foreign.get(typeId));
                return said.get(typeId);
            }
            const t = nearest(kind, l) ?? last[kind] ?? PLAINS_TINT[kind], b = TINT_BASE[typeId] ?? WHITE;
            return { red: b[0] * t[0], green: b[1] * t[1], blue: b[2] * t[2] };
        },
    };
}
/** @typedef {ReturnType<typeof createTintMemory>} TintMemory */
