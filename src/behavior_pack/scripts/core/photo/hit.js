// What the capture tells thin.js, families.js and corner_light.js about the place a ray struck: one object per photo, refilled for every call (never keep
// it; copy what you need).
// The reads go through a cache per cell and are counted (stats.nearReads: getBlock; stats.stateReads: getState): they are native calls and cost time.

/**
 * What a thin thing answers. KEEP: the engine's hit stands. PASS: nothing there, the ray goes on behind this cell (water that begins right behind it is not
 * noticed, only what lies in it). SKIP: the ray goes on past every block of this type, as 0.2.1 passes thin plants: for flat things on water. PASS and SKIP
 * cost one more cast each. (HIT, another hit in the engine's place, no thing of 0.3 answers.)
 */
export { KEEP, HIT, PASS, SKIP } from "./looks.js";

const SPAN = 512;
class Hit {
    constructor(job) {
        this.job = job;
        /** the eye and the ray's unit direction */ this.o = job.origin; this.d = null;
        /** the pixel */ this.i = 0; this.j = 0;
        /** the block's type id, its cell {x, y, z}, the face struck (surface.js UP ... WEST), the distance */ this.typeId = ""; this.cell = null; this.dir = 0; this.t = 0;
        /** where the face lies along its axis (families.js and corner_light.js only: not known yet when a thin thing is asked) */ this.plane = 0;
        /** 0.2.1's light of the hit, L << 4 | S (corner_light.js only), and whether it is seen through a water surface */ this.lv = 0; this.under = false;
        /** the width of this pixel at the hit, in blocks */ this.foot = 0;
        /** the engine's own words of the point struck (faceLocation, F49; thin.js), null where another call named the cell */ this.told = null;
        this.raw = null;
    }
    /** @param {any} raw the engine's hit, whose block the cell's states are asked of; null: the cell is read like any other */
    set(raw, typeId, cell, dir, t, d, i, j) {
        this.raw = raw; this.typeId = typeId; this.cell = cell; this.dir = dir; this.t = t; this.d = d; this.i = i; this.j = j; this.foot = t * this.job.pix; this.under = false;
    }
    /** The cache entry of a cell: { type: its type id or "" (not known: not loaded, outside the world, refused), raw, states }. Air has a type like any block. */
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
            c = { type: b ? b.typeId : "", raw: b, states: null };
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
}
export const createHit = (job) => new Hit(job);
