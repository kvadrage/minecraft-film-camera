// A voxel fake world for tests/unit/capture_plan.test.mjs: the subset of Dimension the capture core uses
// (getBlockFromRay, isChunkLoaded, getLightLevel, getSkyLightLevel) plus the engine adapter's mapColor/blockName,
// emulating the verified ray rules (F23):
//  * maxDistance counts CELL STEPS, one per cell boundary crossed (BDS 1.26.66.1, E2E 2026-12-13: not the Euclidean
//    length), floored and inclusive (F23); a non-unit direction does not scale it (the direction is normalized);
//  * excludeTypes SKIPS a block and the ray goes on;
//  * includePassableBlocks: plants/torches are hit by their real shape (a sub-box of the cell) only with it on;
//    structure_void (a full cell) only with it on; barrier always; light_block never;
//  * glass is a full cell; panes and bars only their centre post (an unconnected pane);
//  * includeLiquidBlocks: water is hit only where the ray goes from a non-water cell into water, and a ray that
//    starts inside water passes through all water; lava is a full liquid cell;
//  * a ray starting inside a full block (leaves) returns that block at its exit face;
//  * faceLocation as the engine reports it (F49, BDS 1.26.66.1 / 1.26.70.3 — NOT the typings' offset from the corner):
//    the fractional part of the hit point (x − floor(x)), so a face on a cell boundary reads 0 along its normal (East, Up
//    and South faces too: 0, not 1) and a face inside the cell reads its offset; liquids (water, lava) read (0, 0, 0);
//  * chunks: `unloaded` columns hold nothing the ray can see (a ray crossing only unloaded space returns undefined)
//    and isChunkLoaded is false there; `notTicking` columns report loaded but a hit there THROWS;
//  * `asleep` columns are in memory without ticking (F153, F179): isChunkLoaded is false, a ray returns its hit, the hit's
//    place and face read, isValid is false, everything else of the block throws; light reads right;
//  * blocks may have states and a partner cell (set(x, y, z, id, { states, partner })): the other half of a bed, a chest, a
//    door, a tall plant — fakeStructures below copies a half whose partner is outside the box as air (F180);
//  * light: lightFn(cell) → {L, S} (default 15/15), every read recorded; unloaded reads return 15/15 (F21).
// Every call is recorded in world.calls for the tests.
// photoWorld (below) gives such a world the rest of what the photo's capture asks (core/photo/capture.js CaptureWorld): blockAt, blockState, tintAt.

/** @typedef {{x: number, y: number, z: number}} Vec3 */

const FACE_ENTER = { x: ["West", "East"], y: ["Down", "Up"], z: ["North", "South"] }; // entering a cell moving + / −
const FACE_EXIT = { x: ["East", "West"], y: ["Up", "Down"], z: ["South", "North"] }; // leaving a cell moving + / −
const AXES = ["x", "y", "z"];
/** A face's plane on its box: the axis and the box corner it lies on. */
const FACE_PLANE = { West: ["x", "min"], East: ["x", "max"], Down: ["y", "min"], Up: ["y", "max"], North: ["z", "min"], South: ["z", "max"] };
/** The fractional part toward −∞. @param {number} v */
const frac = (v) => v - Math.floor(v);
/** A coordinate as the engine tells it (F49, completed by the photo bench's recorded casts on BDS 1.26.71.1, no other build): how far the point lies from the cell's corner, without the sign and without whole blocks — a pushed plant's box that begins 0.15 below its cell reads 0.15. @param {number} v @param {number} corner */
const told = (v, corner) => (v < corner ? frac(corner - v) : frac(v));

const POST = { min: { x: 7 / 16, y: 0, z: 7 / 16 }, max: { x: 9 / 16, y: 1, z: 9 / 16 } };
const PLANT = { min: { x: 5 / 16, y: 0, z: 5 / 16 }, max: { x: 11 / 16, y: 10 / 16, z: 11 / 16 } };

/**
 * Shape of a block type: "none" (never hit), "full", "passableFull" (only with includePassableBlocks),
 * "water", "lava", or {box, passable} (a sub-box of the cell).
 * @param {string} id
 */
export function defaultShape(id) {
    const bare = id.replace(/^minecraft:/, "");
    if (bare === "air" || bare.startsWith("light_block")) return "none";
    if (bare === "structure_void") return "passableFull";
    if (bare === "water" || bare === "flowing_water" || bare === "bubble_column") return "water";
    if (bare === "lava" || bare === "flowing_lava") return "lava";
    if (bare.endsWith("_pane") || bare.endsWith("_bars")) return { box: POST, passable: false };
    if (["torch", "poppy", "dandelion", "short_grass", "rail", "redstone_torch", "soul_torch"].includes(bare)) return { box: PLANT, passable: true };
    return "full";
}

/** @param {Vec3} o @param {Vec3} d @param {Vec3} min @param {Vec3} max */
function slab(o, d, min, max) {
    let t0 = -Infinity, t1 = Infinity, face = null;
    for (const a of AXES) {
        if (Math.abs(d[a]) < 1e-12) {
            if (o[a] < min[a] || o[a] > max[a]) return null;
            continue;
        }
        const tn = ((d[a] > 0 ? min[a] : max[a]) - o[a]) / d[a];
        const tf = ((d[a] > 0 ? max[a] : min[a]) - o[a]) / d[a];
        if (tn > t0) { t0 = tn; face = FACE_ENTER[a][d[a] > 0 ? 0 : 1]; }
        if (tf < t1) t1 = tf;
        if (t0 > t1) return null;
    }
    if (face === null || t0 < 0) return null;
    return { t: t0, face };
}

/** A block handle in a chunk that is in memory but does not tick (F179). @param {Vec3} location */
function sleepingHandle(location) {
    const asleep = () => { throw new Error("LocationInUnloadedChunkError: Trying to access location (…) which is not in a chunk currently loaded and ticking"); };
    return {
        location, isValid: false, getComponent: asleep,
        get typeId() { return asleep(); },
        get permutation() { return asleep(); },
        get localizationKey() { return asleep(); },
        get isWaterlogged() { return asleep(); },
    };
}

/**
 * @param {{
 *   unloaded?: Iterable<string>, notTicking?: Iterable<string>, asleep?: Iterable<string>,
 *   lightFn?: (cell: Vec3) => {L: number, S: number},
 *   tints?: Record<string, {red: number, green: number, blue: number} | ((cell: Vec3) => {red: number, green: number, blue: number})>,
 *   names?: Record<string, string>,
 *   shapes?: Record<string, any>,
 * }} [opt]
 */
export function createFakeWorld(opt = {}) {
    /** @type {Map<string, string>} */
    const blocks = new Map();
    const unloaded = new Set(opt.unloaded ?? []);
    const notTicking = new Set(opt.notTicking ?? []);
    const asleep = new Set(opt.asleep ?? []);
    /** @type {Map<string, { states?: Record<string, any>, partner?: Vec3 }>} */
    const details = new Map();
    const lightFn = opt.lightFn ?? (() => ({ L: 15, S: 15 }));
    const tints = opt.tints ?? {};
    const names = opt.names ?? {};
    const shapes = opt.shapes ?? {};
    const calls = { casts: [], light: [], sky: [], chunks: [], mapColor: 0, blockName: 0 };

    const key = (x, y, z) => `${x},${y},${z}`;
    const chunkKey = (x, z) => `${Math.floor(x / 16)},${Math.floor(z / 16)}`;
    const shapeOf = (id) => shapes[id] ?? defaultShape(id);
    const full = (id) => !id.includes(":") ? `minecraft:${id}` : id;

    const world = {
        blocks, calls, unloaded, notTicking, asleep, details, tints,
        /** @param {number} x @param {number} y @param {number} z @param {string} id @param {{ states?: Record<string, any>, partner?: Vec3 }} [detail] */
        set(x, y, z, id, detail) {
            blocks.set(key(x, y, z), full(id));
            if (detail) details.set(key(x, y, z), detail);
            else details.delete(key(x, y, z));
            return world;
        },
        detail(x, y, z) { return details.get(key(x, y, z)); },
        /** Inclusive box fill. */
        fill(x0, y0, z0, x1, y1, z1, id) {
            for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++)
                for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++)
                    for (let z = Math.min(z0, z1); z <= Math.max(z0, z1); z++) world.set(x, y, z, id);
            return world;
        },
        get(x, y, z) { return blocks.get(key(x, y, z)); },
        /** @param {number} x @param {number} z */
        loadedAt(x, z) { return !unloaded.has(chunkKey(x, z)); },
        asleepAt(x, z) { return asleep.has(chunkKey(x, z)); },

        // ── the adapter ──
        getBlockFromRay(origin, direction, options = {}) {
            calls.casts.push({ origin: { ...origin }, dir: { ...direction }, options: { ...options, excludeTypes: options.excludeTypes ? [...options.excludeTypes] : undefined } });
            const len = Math.hypot(direction.x, direction.y, direction.z);
            const d = { x: direction.x / len, y: direction.y / len, z: direction.z / len };
            const maxD = Math.floor(options.maxDistance ?? 64);
            const exclude = new Set(options.excludeTypes ?? []);
            const liquids = options.includeLiquidBlocks === true, passable = options.includePassableBlocks === true;
            const c = { x: Math.floor(origin.x), y: Math.floor(origin.y), z: Math.floor(origin.z) };
            const visible = (x, y, z) => world.loadedAt(x, z) ? blocks.get(key(x, y, z)) : undefined;
            const startId = visible(c.x, c.y, c.z);
            const fromWater = startId !== undefined && shapeOf(startId) === "water";
            let prevWater = fromWater;
            const step = {}, tNext = {}, tDelta = {};
            for (const a of AXES) {
                step[a] = d[a] > 0 ? 1 : d[a] < 0 ? -1 : 0;
                tNext[a] = step[a] > 0 ? (c[a] + 1 - origin[a]) / d[a] : step[a] < 0 ? (c[a] - origin[a]) / d[a] : Infinity;
                tDelta[a] = step[a] ? Math.abs(1 / d[a]) : Infinity;
            }
            let tEnter = 0, enterFace = null;
            let steps = 0; // cell boundaries crossed so far: the engine walks cells while steps ≤ maxDistance
            /** box: the struck box in world coordinates (the cell, or a partial shape's sub-box); liquid: water or lava. */
            const hitAt = (t, face, cell, id, box, liquid = false) => {
                if (notTicking.has(chunkKey(cell.x, cell.z))) throw new Error("Trying to access location (…) which is not in a chunk currently loaded and ticking");
                const p = { x: origin.x + d.x * t, y: origin.y + d.y * t, z: origin.z + d.z * t };
                // F49: the fractional part of the hit point, its normal component from the face's plane itself (no rounding
                // noise: a boundary face reads exactly 0); liquids (0, 0, 0)
                let faceLocation = { x: 0, y: 0, z: 0 };
                if (!liquid) {
                    const [a, corner] = FACE_PLANE[face];
                    p[a] = box[corner][a];
                    faceLocation = { x: told(p.x, cell.x), y: told(p.y, cell.y), z: told(p.z, cell.z) };
                }
                return { hit: { block: world.asleepAt(cell.x, cell.z) ? sleepingHandle({ ...cell }) : { typeId: id, location: { ...cell } }, face, faceLocation } };
            };
            const cellBox = (cell) => ({ min: { ...cell }, max: { x: cell.x + 1, y: cell.y + 1, z: cell.z + 1 } });
            for (let guard = 0; guard < 4096; guard++) {
                if (steps > maxD) return undefined;
                const id = visible(c.x, c.y, c.z);
                const shape = id === undefined ? "none" : shapeOf(id);
                let r = null;
                if (id !== undefined && !exclude.has(id)) {
                    if (shape === "water") {
                        if (liquids && !fromWater && !prevWater && enterFace) r = hitAt(tEnter, enterFace, c, id, cellBox(c), true);
                    } else if (shape === "full" || shape === "lava" || (shape === "passableFull" && passable)) {
                        if (shape !== "lava" || liquids) {
                            if (enterFace === null) {
                                // the ray starts inside: the origin block at its exit face (F23)
                                let tx = Infinity, fx = null;
                                for (const a of AXES) if (step[a] && tNext[a] < tx) { tx = tNext[a]; fx = FACE_EXIT[a][step[a] > 0 ? 0 : 1]; }
                                r = hitAt(tx, fx, c, id, cellBox(c), shape === "lava");
                            } else r = hitAt(tEnter, enterFace, c, id, cellBox(c), shape === "lava");
                        }
                    } else if (shape && typeof shape === "object" && (passable || !shape.passable)) {
                        const min = { x: c.x + shape.box.min.x, y: c.y + shape.box.min.y, z: c.z + shape.box.min.z };
                        const max = { x: c.x + shape.box.max.x, y: c.y + shape.box.max.y, z: c.z + shape.box.max.z };
                        const s = slab(origin, d, min, max);
                        if (s) r = hitAt(s.t, s.face, c, id, { min, max });
                    }
                }
                if (r && r.stop) return undefined;
                if (r) return r.hit;
                prevWater = id !== undefined && shape === "water" && !exclude.has(id);
                // next cell
                let a = "x";
                if (tNext.y < tNext[a]) a = "y";
                if (tNext.z < tNext[a]) a = "z";
                if (tNext[a] === Infinity) return undefined;
                tEnter = tNext[a];
                tNext[a] += tDelta[a];
                c[a] += step[a];
                steps++;
                enterFace = FACE_ENTER[a][step[a] > 0 ? 0 : 1];
            }
            return undefined;
        },
        isChunkLoaded(location) {
            calls.chunks.push({ ...location });
            return world.loadedAt(location.x, location.z) && !world.asleepAt(location.x, location.z);
        },
        getLightLevel(location) {
            calls.light.push({ ...location });
            return world.loadedAt(location.x, location.z) ? lightFn(location).L : 15;
        },
        getSkyLightLevel(location) {
            calls.sky.push({ ...location });
            return world.loadedAt(location.x, location.z) ? lightFn(location).S : 15;
        },
        mapColor(hit) {
            calls.mapColor++;
            const t = tints[hit.block.typeId];
            return typeof t === "function" ? t(hit.block.location) : t;
        },
        blockName(hit) {
            calls.blockName++;
            return names[hit.block.typeId] ?? `tile.${hit.block.typeId.replace(/^minecraft:/, "")}.name`;
        },
    };
    return world;
}

/**
 * world.structureManager over a fake world, as far as engine/far_reader.js uses it, with the traps of F180: a cell of a
 * chunk that is not loaded copies as air without an error, and so does half a bed, chest, door or tall plant whose partner
 * lies outside the box. A structure void is left out: the copy has no permutation there (undefined; BDS 1.26.30.5, 1.26.66.1
 * and 1.26.70.3). Copies are independent of later changes of the world.
 * @param {ReturnType<typeof createFakeWorld>} world
 */
export function fakeStructures(world) {
    /** @type {Map<string, Map<string, any>>} the copies that exist */
    const alive = new Map();
    const fake = {
        alive,
        /** Every copy made, in order. @type {{ name: string, from: Vec3, to: Vec3, options: any }[]} */
        made: [],
        /** Set: createFromWorld asks it before copying (throw = the game refuses). @type {((name: string, n: number) => void) | null} */
        refuse: null,
        /** Set: the cells it returns true for read as air. @type {((cell: Vec3, n: number) => boolean) | null} */
        air: null,
        /** Set: delete throws while it returns true. @type {(() => boolean) | null} */
        stuck: null,
        /** Pieces of the game itself (F188). @type {string[]} */
        vanilla: ["minecraft:village/plains/houses/plains_small_house_1"],
        saveMode: "Memory",
        manager: {
            createFromWorld(name, dim, from, to, options) {
                if (!/^[a-z0-9_]+:[a-z0-9_]+$/.test(name) || alive.has(name)) throw new Error(`InvalidArgumentError: ${name}`);
                if (from.y < -64 || to.y > 319) throw new Error("the box is outside the world");
                fake.refuse?.(name, fake.made.length);
                const n = fake.made.length, cells = new Map();
                fake.made.push({ name, from: { ...from }, to: { ...to }, options });
                const inBox = (c) => ["x", "y", "z"].every((a) => c[a] >= from[a] && c[a] <= to[a]);
                for (let x = from.x; x <= to.x; x++) for (let y = from.y; y <= to.y; y++) for (let z = from.z; z <= to.z; z++) {
                    const id = world.get(x, y, z), d = world.detail(x, y, z);
                    if (id === undefined || !world.loadedAt(x, z) || (d?.partner && !inBox(d.partner)) || fake.air?.({ x, y, z }, n)) continue;
                    cells.set(`${x - from.x},${y - from.y},${z - from.z}`, { id, states: d?.states ?? {} });
                }
                alive.set(name, cells);
                const size = { x: to.x - from.x + 1, y: to.y - from.y + 1, z: to.z - from.z + 1 };
                const at = (l) => {
                    if (!alive.has(name)) throw new Error("InvalidStructureError");
                    for (const a of ["x", "y", "z"]) if (!(l[a] >= 0 && l[a] < size[a])) throw new Error("outside the structure");
                    return cells.get(`${l.x},${l.y},${l.z}`) ?? { id: "minecraft:air", states: {} };
                };
                return {
                    id: name, size,
                    getBlockPermutation: (l) => {
                        const c = at(l);
                        if (c.id === "minecraft:structure_void") return undefined;
                        return { type: { id: c.id }, localizationKey: `tile.${c.id.replace("minecraft:", "")}.name`, getState: (k) => c.states[k], getAllStates: () => ({ ...c.states }) };
                    },
                    getIsWaterlogged: (l) => at(l).states.waterlogged === true,
                };
            },
            delete(s) {
                if (fake.stuck?.()) throw new Error("cannot delete");
                return alive.delete(typeof s === "string" ? s : s.id);
            },
            getWorldStructureIds: () => [...fake.vanilla, ...alive.keys()],
        },
    };
    return fake;
}

/**
 * A fake world as core/photo/capture.js sees one: beside the casts, the light and the tints it can be asked for the block of a cell (blockAt: air is an
 * answer, `undefined` means not known — an unloaded, sleeping or not ticking column, a cell outside the build height), for a state of a struck block and
 * for the tint of a cell. Not a part of createFakeWorld: the recorded golden shots were taken in a world without blockAt. `asked` lists what it was asked.
 * @param {ReturnType<typeof createFakeWorld>} w
 */
export function photoWorld(w) {
    /** @type {{ blockAt: string[], states: string[] }} */
    const asked = { blockAt: [], states: [] };
    const chunk = (/** @type {Vec3} */ l) => `${Math.floor(l.x / 16)},${Math.floor(l.z / 16)}`;
    const known = (/** @type {Vec3} */ l) => l.y >= -64 && l.y < 320 && ![w.unloaded, w.asleep, w.notTicking].some((s) => s.has(chunk(l)));
    const typeOf = (/** @type {Vec3} */ l) => w.get(l.x, l.y, l.z) ?? "minecraft:air";
    const state = (/** @type {Vec3} */ l, /** @type {string} */ name) => { asked.states.push(`${l.x},${l.y},${l.z} ${name}`); return (w.detail(l.x, l.y, l.z)?.states ?? {})[name]; };
    return {
        ...w, asked,
        blockState: (/** @type {any} */ hit, /** @type {string} */ name) => state(hit.block.location, name),
        blockAt: (/** @type {Vec3} */ l) => {
            asked.blockAt.push(`${l.x},${l.y},${l.z}`);
            if (!known(l)) return undefined;
            const at = { ...l };
            return { typeId: typeOf(at), getState: (/** @type {string} */ name) => state(at, name) };
        },
        tintAt: (/** @type {Vec3} */ l) => {
            if (!known(l)) return undefined;
            const typeId = typeOf(l), tint = w.tints[typeId];
            return { typeId, tinted: typeof tint === "function" ? tint(l) : tint };
        },
    };
}
