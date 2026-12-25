// reach() — how far a ray may be cast before it enters an unloaded chunk (spec §6 "Reach", §4 telephoto). Pure (no
// Minecraft imports), unit-tested in tests/unit/reach.test.mjs.
//
// Why: getBlockFromRay THROWS when its hit would lie in a chunk that is not loaded and ticking, and a ray crossing only
// unloaded space returns undefined (F7, F23). So every capture ray (and the telephoto's centre ray) is first clamped to
// the loaded area: an exact 2D DDA over the 16×16 chunk columns (x>>4, z>>4) the ray crosses, against an injected
// isLoaded(cx, cz) (a per-job cache of Dimension.isChunkLoaded, see chunkCache()). It stops REACH_MARGIN (0.01) before
// the first unloaded column and is capped (96 for the capture — 108, FAR_REACH, for one that may read far land —, 64 for the telephoto). Because getBlockFromRay's
// maxDistance is floored and inclusive (F23), the caster's floor(reach) never reaches into that column.
//
// Distances are along the 3D ray (the direction is normalized here), the chunk test is 2D (columns span all heights).
// A ray through the exact corner of four columns touches both side columns: both must be loaded (conservative).

/** @typedef {import("./raymath.js").Vec3} Vec3 */
/** @typedef {(cx: number, cz: number) => boolean} ChunkTest */

export const REACH_MAX = 96;
/**
 * v0.3: how far the rays of a picture go in a clear Overworld with a dry eye (docs/v0.3-DESIGN.md decision 1). Not 112:
 * the last depth code starts at 108.7 blocks and develops as pure fog, so more would show nothing.
 */
export const FAR_REACH = 108;
/**
 * v0.3.1: how far the rays of a photo go on past their reach only to learn whether land is there at all. The game draws land there wholly in the
 * fog's colour: against a low sun a mountain is one orange wall, and without its last blocks it stood torn open to the sky.
 */
export const LAND_REACH = 144;
/**
 * v0.3.2: which of that land the game draws: what lies within a circle of chunks about the player's own, not within a length along the ray. Farther
 * land is there, but on the game's screen its place is sky (0.3.1 set pale hills into clear skies). Nearer than 7 chunks: with 7 itself in it one
 * chunk straight ahead would stand out as a tower. Measured at render distance 7, the only one seen (F201).
 */
export const LAND_CHUNKS = 7;
export const REACH_MARGIN = 0.01;
export const CHUNK_SIZE = 16;
/** Two boundary distances closer than this count as one corner crossing. */
const TIE = 1e-9;
const EPS = 1e-12;

/** Cell steps from the cell of a point to another cell: what getBlockFromRay's maxDistance counts (F46). @param {Vec3} from @param {Vec3} cell */
export const cellSteps = (from, cell) => Math.abs(cell.x - Math.floor(from.x)) + Math.abs(cell.y - Math.floor(from.y)) + Math.abs(cell.z - Math.floor(from.z));

/** Chunk column coordinate of a world coordinate (= Math.floor(v) >> 4). @param {number} v @returns {number} */
export const chunkOf = (v) => Math.floor(v / CHUNK_SIZE);

/** Whether the game draws land in the chunk of `cell` for an eye at `eye` (LAND_CHUNKS). @param {Vec3} eye @param {Vec3} cell @returns {boolean} */
export function landDrawn(eye, cell) {
    const x = chunkOf(cell.x) - chunkOf(eye.x), z = chunkOf(cell.z) - chunkOf(eye.z);
    return x * x + z * z < LAND_CHUNKS * LAND_CHUNKS;
}

/**
 * Distance along the ray to REACH_MARGIN before the first chunk column that isLoaded() reports unloaded, capped at
 * `max`. 0 when the origin's own column is unloaded or the direction is zero; `max` when every crossed column is loaded
 * (a vertical ray never leaves its column). isLoaded is called only for the origin's column and the columns the ray
 * enters before `max`, in order.
 * @param {Vec3} origin
 * @param {Vec3} dir any length > 0
 * @param {ChunkTest} isLoaded
 * @param {number} [max] REACH_MAX (96) for the capture, FAR_REACH for one that may read far land; the telephoto passes 64
 * @returns {number}
 */
export function reach(origin, dir, isLoaded, max = REACH_MAX) {
    const len = Math.hypot(dir.x, dir.y, dir.z);
    if (!(len > 0) || !(max > 0)) return 0;
    let cx = chunkOf(origin.x), cz = chunkOf(origin.z);
    if (!isLoaded(cx, cz)) return 0;
    const dx = dir.x / len, dz = dir.z / len;
    const sx = dx > EPS ? 1 : dx < -EPS ? -1 : 0;
    const sz = dz > EPS ? 1 : dz < -EPS ? -1 : 0;
    // distance to the next column boundary on each axis, and between boundaries
    let tx = sx > 0 ? ((cx + 1) * CHUNK_SIZE - origin.x) / dx : sx < 0 ? (cx * CHUNK_SIZE - origin.x) / dx : Infinity;
    let tz = sz > 0 ? ((cz + 1) * CHUNK_SIZE - origin.z) / dz : sz < 0 ? (cz * CHUNK_SIZE - origin.z) / dz : Infinity;
    const stepX = sx ? CHUNK_SIZE / Math.abs(dx) : Infinity;
    const stepZ = sz ? CHUNK_SIZE / Math.abs(dz) : Infinity;
    /** @param {number} t @returns {number} */
    const stopAt = (t) => Math.max(0, Math.min(max, t - REACH_MARGIN));
    for (;;) {
        const t = Math.min(tx, tz);
        if (t >= max) return max;
        if (Math.abs(tx - tz) <= TIE) {
            // through a corner: the ray touches both side columns before entering the diagonal one
            if (!isLoaded(cx + sx, cz) || !isLoaded(cx, cz + sz)) return stopAt(t);
            cx += sx; cz += sz; tx += stepX; tz += stepZ;
        } else if (tx < tz) {
            cx += sx; tx += stepX;
        } else {
            cz += sz; tz += stepZ;
        }
        if (!isLoaded(cx, cz)) return stopAt(t);
    }
}

/**
 * Memoizes a chunk-column probe for one job (one photo or one telephoto tick): each column is probed once.
 * The engine's probe is e.g. (cx, cz) => dimension.isChunkLoaded({x: cx * 16 + 8, y: eyeY, z: cz * 16 + 8}).
 * @param {ChunkTest} probe
 * @returns {ChunkTest}
 */
export function chunkCache(probe) {
    /** @type {Map<string, boolean>} */
    const seen = new Map();
    return (cx, cz) => {
        const key = cx + "," + cz;
        let v = seen.get(key);
        if (v === undefined) {
            v = probe(cx, cz) === true;
            seen.set(key, v);
        }
        return v;
    };
}
