// What the capture tells a plug-in about the place it asks about: one object per photo, refilled for every call (never keep it; copy what you need).
// The reads go through a cache per cell and are counted (stats.nearReads: getBlock; stats.stateReads: getState): they are native calls and cost time.

/**
 * A shape handler's answers. KEEP: the engine's hit stands, with 0.2.1's rules. HIT: `out` holds another hit. PASS: nothing there, the ray goes on behind this
 * cell (water that begins right behind it is not noticed, only what lies in it). SKIP: the ray goes on past every block of this type, as 0.2.1 passes thin
 * plants: for flat things on water. PASS and SKIP cost one more cast each.
 */
export { KEEP, HIT, PASS, SKIP } from "./looks.js";

const SPAN = 512;
class Hit {
    constructor(job) {
        this.job = job;
        /** the eye and the ray's unit direction */ this.o = job.origin; this.d = null;
        /** the pixel */ this.i = 0; this.j = 0; this.k = 0;
        /** the block's type id, its cell {x, y, z}, the face struck (surface.js UP ... WEST), the distance */ this.typeId = ""; this.cell = null; this.dir = 0; this.t = 0;
        /** the plane number and the part of the final hit (known to tag() and light(), not yet to a shape handler) */ this.plane = 0; this.part = 0;
        /** 0.2.1's light of the hit, L << 4 | S (light() only), and whether it is seen through a water surface */ this.lv = 0; this.under = false;
        /** the width of this pixel at the hit, in blocks */ this.foot = 0;
        /** casts made for this pixel so far */ this.casts = 0;
        this.raw = null;
        /** a shape handler's HIT: distance, direction, plane (surface.js planeOf), part 1..31, cell: true when the surface must know its cell */
        this.out = { t: 0, dir: 0, plane: 0, part: 0, cell: false };
    }
    set(raw, typeId, cell, dir, t, d, i, j, casts) {
        this.raw = raw; this.typeId = typeId; this.cell = cell; this.dir = dir; this.t = t; this.d = d; this.i = i; this.j = j; this.casts = casts; this.foot = t * this.job.pix; this.under = false; this.part = 0;
    }
    /** The cache entry of a cell: { type: its type id or "" (not loaded), raw, states, memo }. */
    at(x, y, z) {
        const job = this.job, key = ((x - job.ox + SPAN) * 1024 + (y - job.oy + SPAN)) * 1024 + (z - job.oz + SPAN);
        let c = job.near.get(key);
        if (c === undefined) {
            const own = this.raw !== null && this.cell !== null && x === this.cell.x && y === this.cell.y && z === this.cell.z;
            let b = null;
            if (own) b = { typeId: this.typeId, hit: this.raw };
            else {
                job.stats.nearReads++;
                try { b = job.world.blockAt({ x, y, z }) ?? null; } catch { b = null; }
            }
            c = { type: b ? b.typeId : "", raw: b, states: null, memo: null };
            job.near.set(key, c);
        }
        return c;
    }
    /** The type id of the cell (dx, dy, dz) away from the hit one; "" where nothing is loaded. */
    typeAt(dx, dy, dz) { const c = this.cell; return this.at(c.x + dx, c.y + dy, c.z + dz).type; }
    /** A block state of that cell; undefined where it has none. */
    stateAt(dx, dy, dz, name) {
        const c = this.cell, q = this.at(c.x + dx, c.y + dy, c.z + dz);
        if (q.raw === null) return undefined;
        const m = (q.states ??= {});
        if (!(name in m)) {
            this.job.stats.stateReads++;
            try { m[name] = q.raw.hit ? this.job.world.blockState(q.raw.hit, name) : q.raw.getState(name); } catch { m[name] = undefined; }
        }
        return m[name];
    }
    state(name) { return this.stateAt(0, 0, 0, name); }
    /** The packed light L << 4 | S of the cell (dx, dy, dz) away from the hit one (a full block reads 0): cached with the capture's own readings. */
    lightAt(dx, dy, dz) { const c = this.cell; return this.job.lightOf(c.x + dx, c.y + dy, c.z + dz, c); }
    /** An object of the plug-in's own for the hit cell, kept for this photo: `h.memo("shapes", () => ...)` makes it once. */
    memo(who, make) { const c = this.cell, q = this.at(c.x, c.y, c.z), m = (q.memo ??= {}); return m[who] ??= make(this); }
    /** One more ray (air.extra only): the engine's hit or undefined; counted in the photo's casts. maxDistance counts cells. */
    cast(from, dir, maxDistance, liquids = true) {
        this.job.stats.extraCasts++;
        try { return this.job.world.getBlockFromRay(from, dir, { maxDistance, includeLiquidBlocks: liquids, includePassableBlocks: true }); } catch { return undefined; }
    }
}
export const createHit = (job) => new Hit(job);
