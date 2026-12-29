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
 * v0.3.3: which of that land the game draws. Seen on purpose in the real game (F207: render distance 7, the only one seen; 98 views of two places,
 * counted by two scripts): it goes by where the player stands (an arrival from 670 blocks away and one from the place beside it ended in the same
 * picture, in rain and in clear weather), and by CUBES of 16 blocks (a chunk column cut into layers 16 high: y 64-79, 80-95 ...), not by whole chunks.
 * - A cube is drawn when its centre lies within LAND_CUBES blocks of the eye, in 3D: 7 chunks and half a cube's long diagonal, 112 + 8 * sqrt(3) = 125.86.
 *   Every cube read up to 125.52 blocks was drawn and none from 125.90 on; the number between them is a fit, not a reading. So a far mountain is cut flat
 *   where its next layer is too far, and LAND_REACH is enough: no corner of a drawn cube is farther than 112 + 16 * sqrt(3) = 139.7 blocks. Seen in the
 *   layers 6 to 55 blocks above an eye that looked level; below the eye and higher above it this is the same sum, not a sight.
 * - And its chunk must lie in a square about the player himself: the chunk's centre no more than LAND_SQUARE blocks from the eye in x and in z.
 *   PROVISIONAL, and thinly held. There is an outer edge: chunks 7 away were not drawn inside the cube limit. But where that was seen their centres
 *   stood 112.5 and 113.5 blocks from the eye: this square leaves them out by half a block and by one and a half, nearly all it gains over the cube
 *   limit alone lies there, and a square of any size from 106 to 112.4 blocks scores within 20 cells of it. 112 is the render distance, and it also
 *   keeps a column two earlier walks saw 111.5 blocks away. No square or circle about the player gives all that was seen (a chunk 96 blocks away in
 *   x was not drawn at one place, one 106 away was at another). What gives more of it needs a memory: six chunks about the player's CHUNK, a chunk
 *   staying drawn when he walks on into the next (every chunk read 7 chunks out was gone unless he had just left it behind). A photo does not know
 *   where its player came from; of the edges it can ask (this square, six chunks about his chunk, a grid of 4 x 4 chunks) this one is wrong in the
 *   fewest cells of the settled views: where it differs from the other two it adds a far column, where they leave land out.
 * 0.3.2 took a circle of chunks about the player's own (dx2 + dz2 < 49, F201): it left out three columns of a mountain the game shows (F204), and drew a
 * far column however high it stood. Not known: other render distances (no script reads the setting), a real device, the true outer edge.
 * LAND_CHUNKS is that render distance, in chunks.
 */
export const LAND_CHUNKS = 7;
export const REACH_MARGIN = 0.01;
export const CHUNK_SIZE = 16;
/** From the eye to the centre of a 16-block cube the game still draws, in 3D (blocks): the render distance and half a cube's long diagonal. */
export const LAND_CUBES = LAND_CHUNKS * CHUNK_SIZE + (CHUNK_SIZE / 2) * Math.sqrt(3);
/** From the eye to the centre of a chunk whose far land is still drawn, along x and along z (blocks). PROVISIONAL (above): LAND_CUBES does not hang on it. */
export const LAND_SQUARE = LAND_CHUNKS * CHUNK_SIZE;
/** Two boundary distances closer than this count as one corner crossing. */
const TIE = 1e-9;
const EPS = 1e-12;

/** Cell steps from the cell of a point to another cell: what getBlockFromRay's maxDistance counts (F46). @param {Vec3} from @param {Vec3} cell */
export const cellSteps = (from, cell) => Math.abs(cell.x - Math.floor(from.x)) + Math.abs(cell.y - Math.floor(from.y)) + Math.abs(cell.z - Math.floor(from.z));

/** Chunk column coordinate of a world coordinate (= Math.floor(v) >> 4). @param {number} v @returns {number} */
export const chunkOf = (v) => Math.floor(v / CHUNK_SIZE);

/** The middle of the 16-block stretch a coordinate lies in: of its chunk along x and z, of its layer along y. @param {number} v @returns {number} */
const middleOf = (v) => chunkOf(v) * CHUNK_SIZE + CHUNK_SIZE / 2;

/**
 * Whether the game draws the land of `cell` for an eye at `eye`: by the cell's cube and chunk (LAND_CUBES, LAND_SQUARE), so every cell of a cube has one
 * answer. Asked for every ray that meets land past its reach: no object, no root. The first cell a ray meets decides for all of the ray: from cube to
 * cube along a ray from the eye every step moves the centre 16 blocks away from it along one axis, so behind a cube that is not drawn none is.
 * @param {Vec3} eye @param {Vec3} cell @returns {boolean}
 */
export function landDrawn(eye, cell) {
    const x = middleOf(cell.x) - eye.x, z = middleOf(cell.z) - eye.z;
    if (x > LAND_SQUARE || x < -LAND_SQUARE || z > LAND_SQUARE || z < -LAND_SQUARE) return false;
    const y = middleOf(cell.y) - eye.y;
    return x * x + y * y + z * z <= LAND_CUBES * LAND_CUBES;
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
