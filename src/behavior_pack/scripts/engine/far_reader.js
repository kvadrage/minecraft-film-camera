// Film Camera — engine/far_reader.js: far land for a picture, read asleep (docs/v0.3-DESIGN.md; F158–F197). No
// @minecraft/server import: the Dimension's adapter, the StructureManager and its save mode come in as arguments
// (tests/unit/far_reader.test.mjs).
//
// Round a player some chunks tick; many more lie in the host's memory without ticking. A ray meets a block there and its
// place reads, but its type throws (F179) — a copy of its chunk section in memory gives type and states (F180). Nothing
// wakes, loads or is written to the world.
//
//   createFarLand(o)   one picture's far land: the adapter around the shipped one (engine/capture_world.js
//                      dimensionAdapter), the tints read before its first ray (prepare), the copies and their end (close).
//                      The capture core does not notice: a sleeping hit's block is a stand-in with the members a consumer
//                      reads — location, typeId, permutation (its states), localizationKey, isWaterlogged and map_color.
//   sweepCopies(s)     deletes the copies an earlier script instance left in memory (a /reload in the middle of a picture).
//   farAhead(…)        how far the land in one direction is in memory: the chunk test alone, no copy.
//
// Every doubt ends in haze or in the picture of before: an "air" answer where a ray hit is never believed (land that has
// just left memory copies as air without an error), the first copy refused for a struck block ends the copying, and where not
// one sleeping block could be read `failed` tells the capture area to start again without far land. No doubt is a cell a copy
// has no permutation for: a structure void, the one block a structure leaves out (air and land that is not there read as air).
//
// The blocks BESIDE a struck one (blockAt: does this fence go on, is there air behind this leaf's hole) are worth less: they
// start no copy past FAR_NEIGHBOUR_MAX, a copy refused for one marks its section only, and where nothing is known the answer
// is undefined, never air. Air itself is an answer: the column is asked about in the same tick, so its land is there.

import {
    sectionKey, sectionBox, sectionOf, createTintMemory, tintKind, isForeign, SECTION, SEED_COLUMNS, SEED_SPOTS, FAR_SECTIONS_MAX,
    FAR_NEIGHBOUR_MAX, FAR_COPY_PREFIX,
} from "../core/far_read.js";
import { reach, cellSteps, FAR_REACH } from "../core/reach.js";
import { forwardFromRotation } from "../core/raymath.js";

/**
 * @typedef {import("../core/raymath.js").Vec3} Vec3
 * @typedef {import("../core/photo/capture.js").CaptureWorld} CaptureWorld
 * @typedef {{ manager: any, saveMode: any }} FarStructures  world.structureManager and StructureSaveMode.Memory
 * @typedef {{ min: number, max: number }} HeightRange
 * @typedef {{ asleepColumns: number, drawn: number, lost: number, copies: number, air: number, refused: number, capped: number,
 *   neighbourRefused: number, neighbourCapped: number }} FarStats
 *   asleepColumns: chunk columns in memory that do not tick; drawn / lost: sleeping hits read / left as haze (a structure
 *   void, which nobody sees, is neither); copies made; air: "air" answers where a ray hit; refused: copies the game
 *   refused; capped: reads past FAR_SECTIONS_MAX sections; neighbourRefused / neighbourCapped: the same for blocks beside
 *   the struck ones (FAR_NEIGHBOUR_MAX), which cost the picture nothing but a connection or a leaf's hole
 */

/** What a chunk column is to a picture. */
export const COLUMN = Object.freeze({ missing: 0, ticks: 1, asleep: 2 });
/** So many sleeping hits without one that could be read: this game does not let land be read asleep (any more). */
export const GIVE_UP_AFTER = 8;
const MAP_COLOR = "minecraft:map_color";
const AIR = "minecraft:air";
/**
 * The block of a cell a copy has no permutation for. The core looks through it by its type and asks nothing else (its one
 * state, structure_void_type, is not known here). Were the answer ever wrong, the ray, cast again without structure voids,
 * would meet the same cell until its hops are used up: haze, never a look through the land.
 */
const VOID = Object.freeze({
    type: Object.freeze({ id: "minecraft:structure_void" }), localizationKey: "tile.structure_void.name",
    getState: () => undefined, getAllStates: () => ({}),
});
const DOWN = Object.freeze({ x: 0, y: -1, z: 0 });

/**
 * One ray straight down through a chunk column, from the top of the world. @param {CaptureWorld} base
 * @param {HeightRange} height @param {number} x @param {number} z the cell looked down on
 */
const lookDown = (base, height, x, z) => base.getBlockFromRay({ x: x + 0.5, y: height.max - 1, z: z + 0.5 }, DOWN,
    { maxDistance: height.max - height.min, includeLiquidBlocks: true, includePassableBlocks: true });

/**
 * The state of the chunk columns (COLUMN), each asked once: it ticks; or a ray down meets land in it, so it is in memory;
 * or nothing is there. A ray that throws tells nothing: missing, the picture ends before it as it always did. `fresh`: the
 * answer must be of this very tick (`now`), or the column is asked again.
 * @param {CaptureWorld} base @param {HeightRange} height @param {() => number} [now] @param {() => void} [onAsleep]
 * @returns {(cx: number, cz: number, fresh?: boolean) => number}
 */
function columnStates(base, height, now = () => 0, onAsleep) {
    /** @type {Map<string, { state: number, tick: number }>} */
    const known = new Map();
    return (cx, cz, fresh = false) => {
        const key = cx + "," + cz, old = known.get(key), tick = now();
        if (old && (!fresh || old.tick === tick)) return old.state;
        const x = cx * SECTION + SECTION / 2, z = cz * SECTION + SECTION / 2;
        /** @type {number} */
        let state = COLUMN.missing;
        try {
            if (base.isChunkLoaded({ x, y: 64, z }) === true) state = COLUMN.ticks;
            else if (lookDown(base, height, x, z)) state = COLUMN.asleep;
        } catch { /* missing */ }
        if (state === COLUMN.asleep && old?.state !== COLUMN.asleep) onAsleep?.();
        known.set(key, { state, tick });
        return state;
    };
}

/** A sleeping hit's block, over the copy of its section. */
class SleepingBlock {
    /** @param {Vec3} location @param {any} permutation @param {() => any} tinted @param {() => boolean} waterlogged */
    constructor(location, permutation, tinted, waterlogged) {
        this.location = location;
        this.permutation = permutation;
        this.typeId = String(permutation.type.id);
        this.tinted = tinted;
        this.waterlogged = waterlogged;
    }
    get localizationKey() {
        return this.permutation.localizationKey;
    }
    get isWaterlogged() {
        return this.waterlogged();
    }
    /** @param {string} id */
    getComponent(id) {
        return id === MAP_COLOR ? { tintedColor: this.tinted() } : undefined;
    }
}

/**
 * @param {{ dim: any, base: CaptureWorld, eye: Vec3, height: HeightRange, structures: FarStructures, name: string,
 *   now?: () => number, foreign?: Map<string, import("../core/far_read.js").RGB01> }} o
 *   base: dimensionAdapter(dim, env); eye: the picture's origin; name: this picture's part of its copies' names (unique);
 *   now: the current tick;
 *   foreign: the colours of blocks outside the table read so far (createTintMemory), kept from picture to picture
 */
export function createFarLand(o) {
    const { dim, base, height } = o, { manager, saveMode } = o.structures;
    /** @type {FarStats} */
    const stats = { asleepColumns: 0, drawn: 0, lost: 0, copies: 0, air: 0, refused: 0, capped: 0, neighbourRefused: 0, neighbourCapped: 0 };
    const tints = createTintMemory(o.foreign);
    const column = columnStates(base, height, o.now, () => { stats.asleepColumns++; });
    /** @typedef {{ structure: any, name: string, from: Vec3, again: boolean }} Copy */
    /** One copy per chunk section. @type {Map<string, Copy>} */
    const copies = new Map();
    /** The names of the copies that exist (deleted by name: that needs no handle). @type {Set<string>} */
    const names = new Set();
    /** Sections whose copy was refused for a neighbour: no neighbour asks for them again. @type {Set<string>} */
    const denied = new Set();
    let copying = true, closed = false, serial = 0, seeded = 0;

    /** @param {string} name */
    function drop(name) {
        try {
            manager.delete(name);
            names.delete(name);
        } catch { /* it stays in `names`: the next close() tries again */ }
    }
    /**
     * The copy that holds a cell; `again`: a fresh one in its place (once per section); `forNeighbour`: for a block beside a
     * struck one. undefined: none may be made.
     * @param {Vec3} l @param {{ again?: boolean, forNeighbour?: boolean }} [how] @returns {Copy | undefined}
     */
    function copyOf(l, { again = false, forNeighbour = false } = {}) {
        const key = sectionKey(l), old = copies.get(key);
        if (old && (!again || old.again)) return old;
        if (closed || !copying || (forNeighbour && denied.has(key))) return undefined;
        if (!old && copies.size >= (forNeighbour ? FAR_NEIGHBOUR_MAX : FAR_SECTIONS_MAX)) {
            stats[forNeighbour ? "neighbourCapped" : "capped"]++;
            return undefined;
        }
        const box = sectionBox(l, height), name = `${FAR_COPY_PREFIX}${o.name}_${serial++}`;
        names.add(name);
        let structure;
        try {
            structure = manager.createFromWorld(name, dim, box.from, box.to, { saveMode, includeEntities: false });
        } catch {
            stats[forNeighbour ? "neighbourRefused" : "refused"]++;
            if (forNeighbour) denied.add(key);
            else copying = false;
            return undefined;
        }
        stats.copies++;
        if (old) drop(old.name);
        const copy = { structure, name, from: box.from, again };
        copies.set(key, copy);
        return copy;
    }
    /** @param {Copy} c @param {Vec3} l */
    const inside = (c, l) => ({ x: l.x - c.from.x, y: l.y - c.from.y, z: l.z - c.from.z });
    /** The block's permutation in a copy, air's too; undefined without a copy. @param {Copy | undefined} c @param {Vec3} l */
    const permutationIn = (c, l) => (c ? c.structure.getBlockPermutation(inside(c, l)) ?? VOID : undefined);
    /** @param {any} p */
    const isAir = (p) => p !== undefined && p.type.id === AIR;
    /** @param {Vec3} l */
    const inWorld = (l) => l.y >= height.min && l.y < height.max;
    /**
     * The permutation of a sleeping cell, or null for air (and where nothing can be read). Only for a cell in a chunk
     * column a ray has met land in in this very tick. `struck`: a ray hit this cell, so "air" is wrong: the land is copied
     * once more, then given up.
     * @param {Vec3} l @param {boolean} struck
     */
    function read(l, struck) {
        if (closed || !inWorld(l)) return null;
        try {
            const c = copyOf(l);
            let p = permutationIn(c, l);
            if (isAir(p) && struck) {
                stats.air++;
                if (!c?.again) p = permutationIn(copyOf(l, { again: true }), l);
            }
            return isAir(p) ? null : p ?? null;
        } catch {
            return null;
        }
    }
    /** @param {Vec3} l @param {any} permutation */
    const standIn = (l, permutation) => new SleepingBlock(l, permutation, () => tints.tinted(String(permutation.type.id), l), () => {
        const c = copyOf(l);
        return c?.structure.getIsWaterlogged(inside(c, l)) === true;
    });

    /** @type {CaptureWorld} */
    const adapter = {
        ...base,
        isChunkLoaded: (l) => column(sectionOf(l.x), sectionOf(l.z)) !== COLUMN.missing,
        getBlockFromRay(from, dir, options, near = Infinity) {
            const hit = base.getBlockFromRay(from, dir, options, near);
            if (!hit || /** @type {any} */ (hit.block).isValid !== false) return hit;
            const l = hit.block.location;
            if (cellSteps(from, l) > near) return hit;   // asked only whether land is there: no copy for it
            const permutation = read(l, true);
            if (!permutation) {
                stats.lost++;
                throw new Error("a sleeping block could not be read"); // the capture core: a haze pixel, counted in its throws
            }
            if (permutation !== VOID) stats.drawn++;
            return { block: /** @type {any} */ (standIn(l, permutation)), face: hit.face, faceLocation: hit.faceLocation };
        },
        mapColor(hit) {
            const c = base.mapColor?.(hit);
            if (!(/** @type {any} */ (hit.block) instanceof SleepingBlock)) tints.learn(hit.block.typeId, c);
            return c;
        },
        /**
         * The block beside a struck one: where its land ticks, the world's; where it sleeps, its section's copy — one there
         * is already is as good as when it was made, for a new one the column must be in memory in this very tick, or land
         * that has just gone would come as air. Air is an answer, undefined is "not known".
         */
        blockAt(l) {
            if (closed || !inWorld(l)) return undefined;
            try {
                if (!copies.has(sectionKey(l))) {
                    const state = column(sectionOf(l.x), sectionOf(l.z), true);
                    if (state !== COLUMN.asleep) return state === COLUMN.ticks ? base.blockAt?.(l) : undefined;
                }
                const p = permutationIn(copyOf(l, { forNeighbour: true }), l);
                return p && { typeId: String(p.type.id), getState: (name) => p.getState(name) };
            } catch {
                return undefined;
            }
        },
        /** The ground under a plant a ray has just met: the same chunk column, so it may be copied. */
        tintAt(l) {
            let there;
            try {
                there = base.tintAt?.(l);
            } catch { /* not ticking */ }
            if (there) {
                tints.learn(there.typeId, there.tinted);
                return there;
            }
            const p = column(sectionOf(l.x), sectionOf(l.z)) === COLUMN.missing ? null : read(l, false);
            return p ? { typeId: String(p.type.id), tinted: tints.tinted(String(p.type.id), l) } : undefined;
        },
    };

    return {
        adapter,
        stats,
        /** The tints near the eye still wait to be read: prepare() goes on until this is false, then the first ray. */
        get preparing() {
            return seeded < SEED_COLUMNS.length;
        },
        /**
         * One chunk column's tints, where it ticks: what its topmost blocks at five places take, and a foreign one's colour.
         * Returns the rays cast.
         */
        prepare() {
            const [dx, dz] = SEED_COLUMNS[seeded++], cx = sectionOf(o.eye.x) + dx, cz = sectionOf(o.eye.z) + dz;
            if (column(cx, cz) !== COLUMN.ticks) return 0;
            for (const [i, k] of SEED_SPOTS) {
                const x = cx * SECTION + i, z = cz * SECTION + k;
                try {
                    const hit = lookDown(base, height, x, z), id = hit?.block.typeId;
                    if (hit && id && (tintKind(id) || isForeign(id))) tints.seed(id, base.mapColor?.(hit), { x, z });
                } catch { /* no reading there */ }
            }
            return SEED_SPOTS.length;
        },
        /** Nothing within the picture's reach sleeps: no tint will be asked for. */
        skipPrepare() {
            seeded = SEED_COLUMNS.length;
        },
        /** Not one sleeping block could be read, and none will be: the picture is better taken without far land. */
        get failed() {
            return stats.drawn === 0 && (!copying || stats.lost >= GIVE_UP_AFTER);
        },
        /** Copies that exist now. */
        get open() {
            return names.size;
        },
        /** Deletes every copy (as often as one likes; one whose deletion throws is tried again). Returns how many are left. */
        close() {
            closed = true;
            copies.clear();
            for (const name of [...names]) drop(name);
            return names.size;
        },
    };
}
/** @typedef {ReturnType<typeof createFarLand>} FarLand */

/**
 * Deletes the copies an earlier script instance left in memory. The list also holds the game's own pieces (F188): only
 * names of ours go. Returns how many went. @param {FarStructures} structures
 */
export function sweepCopies(structures) {
    let gone = 0;
    for (const id of structures.manager.getWorldStructureIds()) if (String(id).startsWith(FAR_COPY_PREFIX) && structures.manager.delete(id)) gone++;
    return gone;
}

/**
 * How far the land in the direction of `yaw` is in the host's memory, level from the eye: whole blocks, at most FAR_REACH.
 * The chunk test alone. @param {CaptureWorld} base @param {HeightRange} height @param {Vec3} eye @param {number} yaw
 */
export function farAhead(base, height, eye, yaw) {
    const column = columnStates(base, height);
    return Math.floor(reach(eye, forwardFromRotation(yaw, 0), (cx, cz) => column(cx, cz) !== COLUMN.missing, FAR_REACH));
}
