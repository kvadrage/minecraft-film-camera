// Film Camera — engine/vf_thermal.js: area A, the thermal markers of the raised camera (spec §5 "Thermal markers",
// §11 budgets; core/thermal.js decides, this module reads the world and spawns). No @minecraft/server import: the
// MolangVariableMap comes in through platform.molang (engine/viewfinder_engine.js), so node:test drives it with fakes
// (tests/unit/engine_viewfinder.test.mjs).
//
// One viewer per raised player in the thermal mode (started / stopped by the reducer's `thermal` effect):
//  * candidates at once, then every CANDIDATE_REFRESH_TICKS: the entities within 64 blocks of the eye (v0.2; the same
//    rules as ctx.visibleEntities — no items, orbs, projectiles, clouds, lightning, spectators, not self — but its own
//    query, and spectators are filtered here in JavaScript: an engine excludeGameModes filter drops EVERY non-player
//    entity, F45); invisible entities included (core filterCandidates drops only invisible PLAYERS: an invisible mob
//    still glows in the thermal view). The query's `closest` cut counts every direction, so it is wide (core QUERY_MAX)
//    and core nearestInCone keeps the nearest in VIEW from one location read each — only those get the full read
//    (effects, families, fire): a herd beside or behind the viewer never pushes a far mob ahead out of the list.
//    A location is the FEET: a type whose box reaches far from them (engine/entities.js LARGE_TYPES, the camera's own
//    table: the ender dragon, 13 × 4 × 13) is asked for by type — one more small query, the wide one leaves the type
//    out — and goes through both cone tests with its reach as margin (a dragon beside the viewer, its feet out of the
//    cone and its body in view, had no marker);
//  * per emission (dueViewers: staggered, 3 → 6 → 9 ticks under load) a FRESH getAABB() per candidate — so a walking
//    mob's markers follow it: the box is read in the emission's own tick (the candidate list is refreshed every 10
//    ticks, the span cache keeps only an occluder's far distance) —, players' isSneaking, every candidate's isInWater
//    → core emitV2 (v0.2 projected markers, owner wish 6; the view direction, the cone and the picture's own cone go in
//    too: a wide box's points gather where the viewer looks, one with no point in the cone costs no ray, and a far one
//    whose centre is off the picture is marked at its focus; the viewer's `served` map: who got no ray last time goes
//    first — the herd fix; the water probe: core waterWalk over getBlock, a liquid or a waterlogged block is water —
//    the line-of-sight ray passes through water on BDS 1.26.70.3, so deep water hid nothing): its occlusion rays are
//    this module's occlusionRay —
//    getBlockFromRay with liquids, without passable blocks, up to the aim (castSteps: maxDistance counts cell steps,
//    F46); the struck block's entry point and face come from core rayBox (never faceLocation, F49); a throw (a ray into
//    a non-ticking chunk, or LocationInUnloadedChunkError from the hit's getters) hides that aim. Each viewer keeps its
//    span cache (core SPAN_CACHE_TICKS) and the ray count of its last emission (the backoff counts rays,
//    core viewerLoad) → player.spawnParticle (only that player sees it, F27);
//  * hot blocks: the 16×12 grid of core hotGridRays over 4 ticks once per second, each second shifted by core hotJitter
//    (small pools far out are struck within four seconds), getBlockFromRay up to 40 blocks; the hit point and face are
//    the ray's entry into the hit cell (core rayBox), never block.location + faceLocation (F49); the cell in front of
//    the struck face is read too (getBlock): fire and soul fire, which no ray strikes, burn there (their hit: the ray's
//    entry into that cell; a fire cell the eye is in has none); at the cycle's end
//    core collectHot merges the hits with the hot blocks of the last cycles that are still that block (getBlock) and in
//    the picture;
//  * budgets: ≤ 48 spawns, ≤ 40 occlusion rays and ≤ 240 water-walk block reads (a getBlock each, core
//    WATER_READ_BUDGET) per viewer per emission, ≤ 160 spawns per tick server-wide (core), the rest dropped that tick.
// Unloaded-chunk throws (rays, particles) are swallowed and counted; nothing here may throw into the tick loop.

import {
    PARTICLE_ID, CANDIDATE_RADIUS, QUERY_MAX, HOT_RAY_MAX, TICK_BUDGET, candidatesDue, nearestInCone, filterCandidates,
    emitV2, viewerDemand, viewerLoad, nextLevel, dueViewers, hotDue, hotGridRows, hotGridDone, hotGridRays, collectHot,
    coneHalfAngle, pictureHalfAngle, hotCycle, hotJitter, isFire, waterWalk, inCone,
} from "../core/thermal.js";
import { castSteps } from "../core/capture_plan.js";
import { rayBox, rayExitCell, along } from "../core/raymath.js";
import { LARGE_TYPES } from "./entities.js";

/**
 * @typedef {import("../core/thermal.js").Aabb} Aabb
 * @typedef {import("../core/thermal.js").HotBlock} HotBlock
 * @typedef {import("../core/thermal.js").RayHit} RayHit
 * @typedef {import("../core/thermal.js").EntityInfo} EntityInfo
 * @typedef {import("../core/thermal.js").OccHit} OccHit
 * @typedef {import("../core/thermal.js").SpanEntry} SpanEntry
 * @typedef {import("../core/thermal.js").EmitCandidate} EmitCandidate
 * @typedef {{ id: string, heat: import("../data/entity_colors_v1.js").HeatClass, dist: number, isPlayer: boolean, ref: any }} Cand
 * @typedef {{ id: string, start: number, cands: Cand[] | null, hot: HotBlock[], hits: RayHit[], demand: number, rays: number, spans: Map<string, SpanEntry>, served: Map<string, number>, last: import("../core/thermal.js").Spawn[], lastStats: import("../core/thermal.js").EmitStats | null }} Viewer
 *   cands null: not read yet (the first tick reads them at once, then every CANDIDATE_REFRESH_TICKS); demand: the spawns
 *   it would like per emission (core viewerDemand); rays: the occlusion rays of its last emission; spans: its span cache;
 *   served: its candidates → the tick their first aim last got its rays (core emitV2); last: its last emission's spawns
 *   (the E2E reads colours and sizes there: a MolangVariableMap has no getters); lastStats: that emission's core stats
 * @typedef {Object} ThermalPlatform
 * @property {(rgb: readonly number[], size: number) => any} molang a MolangVariableMap with variable.color and variable.size
 * @property {() => number} rng values in [0, 1) (the marker jitter)
 * @property {readonly string[]} [notVisibleTypes] entity types a camera never sees (ctx.js NOT_VISIBLE_TYPES)
 * @typedef {Object} ThermalCtx  the slice of ctx this module uses
 * @property {() => number} now
 * @property {(id: string) => any} sessionOf
 * @property {(player: any) => boolean} valid
 * @property {(where: string, err: unknown) => void} error
 */

/** Spawns per second are averaged over this many ticks (/filmcam:status). */
export const RATE_WINDOW = 20;

/** A ray that starts inside a block is cast again from this far past that block's cell (F50). */
export const EXIT_STEP = 0.01;
/** The reach (blocks from the feet) of each large type, engine/entities.js LARGE_TYPES: typeId → reach. @type {Map<string, number>} */
const LARGE_REACH = new Map(LARGE_TYPES.map((t) => [t.type, t.reach]));
/** Face normals by the engine's Direction names (core/raymath.js Face). */
const NORMALS = Object.freeze({ Up: [0, 1, 0], Down: [0, -1, 0], North: [0, 0, -1], South: [0, 0, 1], East: [1, 0, 0], West: [-1, 0, 0] });

/** @param {any} e @returns {Aabb | null} a fresh box, or null for a gone entity */
function aabbOf(e) {
    try {
        if (!e || !e.isValid) return null;
        const b = e.getAABB();
        return { center: { x: b.center.x, y: b.center.y, z: b.center.z }, extent: { x: b.extent.x, y: b.extent.y, z: b.extent.z } };
    } catch {
        return null;
    }
}

/** @param {any} e @returns {EntityInfo | null} */
function entityInfo(e) {
    try {
        const l = e.location;
        /** @type {EntityInfo} */
        const info = { id: e.id, typeId: e.typeId, location: { x: l.x, y: l.y, z: l.z }, isPlayer: e.typeId === "minecraft:player" };
        const reach = LARGE_REACH.get(info.typeId);
        if (reach !== undefined) info.margin = reach; // its box reaches that far from these feet (core filterCandidates)
        try { info.invisible = e.getEffect("invisibility") !== undefined; } catch { /* unreadable: visible */ }
        try { info.families = e.getComponent("minecraft:type_family")?.getTypeFamilies(); } catch { /* none */ }
        try { info.onFire = e.getComponent("minecraft:onfire") !== undefined; } catch { /* not burning */ }
        return info;
    } catch {
        return null;
    }
}

/**
 * The thermal engine of area A.
 * @param {ThermalCtx} ctx
 * @param {ThermalPlatform} platform
 * @param {(session: any) => { vfov: number } | null} viewOf the raised thermal view of a session (null: not thermal any more)
 */
export function createThermal(ctx, platform, viewOf) {
    /** @type {Map<string, Viewer>} */
    const viewers = new Map();
    let level = 0;
    /** spawns per tick in a RATE_WINDOW ring (index tick % RATE_WINDOW) */
    const rate = new Array(RATE_WINDOW).fill(0);
    const stats = {
        spawned: 0, dropped: 0, rayThrows: 0, particleThrows: 0, emissions: 0,
        // v0.2 occlusion (core emitV2 EmitStats, summed; losThrows: occlusion rays that threw — rayThrows stays the grid's;
        // unseen: wide boxes left out of an emission, no point of them in the view cone)
        losRays: 0, backRays: 0, cachedSpans: 0, clear: 0, occluded: 0, top: 0, hidden: 0, skipped: 0, unseen: 0, losThrows: 0,
        // water: aims inside water (core waterWalk); waterReads: the cells the water walks read; waterThrows: water probes
        // that threw; extra: the near candidates' other points drawn after every candidate had one; fire: fire cells found
        // in front of a grid hit
        water: 0, waterReads: 0, waterThrows: 0, extra: 0, fire: 0,
    };

    /** @param {any} player */
    function start(player) {
        viewers.set(player.id, { id: player.id, start: ctx.now(), cands: null, hot: [], hits: [], demand: 0, rays: 0, spans: new Map(), served: new Map(), last: [], lastStats: null });
    }
    /** @param {string} id */
    function stop(id) {
        viewers.delete(id);
    }

    /**
     * The entities in view a thermal viewer may see, nearest first: not self, not a spectator, none of the never-visible
     * types. (Its own copy of the ctx.visibleEntities rules, see the header; never excludeGameModes, F45.) The query's
     * `closest` counts every direction, so it asks for core QUERY_MAX and core nearestInCone picks the nearest inside
     * the view cone from one location read each. The large types (LARGE_TYPES, unless the camera never sees them) are
     * left out of that query and asked for by type, each entry with its reach as the cone's margin — the pattern of the
     * camera's own query (engine/entities.js): none is read twice, and the wide query's cut is not spent on them.
     * @param {any} p @param {any} eye @param {any} dir @param {number} vfov @returns {any[]}
     */
    function entitiesNear(p, eye, dir, vfov) {
        const hidden = [...(platform.notVisibleTypes ?? [])];
        const large = LARGE_TYPES.filter((t) => !hidden.includes(t.type));
        let found;
        try {
            found = p.dimension.getEntities({ location: eye, maxDistance: CANDIDATE_RADIUS, excludeTypes: [...hidden, ...large.map((t) => t.type)], closest: QUERY_MAX });
        } catch (e) {
            ctx.error("thermal entities", e);
            return [];
        }
        /** @type {{ ref: any, location: any, margin?: number }[]} */
        const located = [];
        for (const e of found ?? []) {
            try {
                located.push({ ref: e, location: e.location });
            } catch { /* gone */ }
        }
        for (const t of large) {
            try {
                for (const e of p.dimension.getEntities({ type: t.type, location: eye, maxDistance: CANDIDATE_RADIUS }) ?? []) {
                    try {
                        located.push({ ref: e, location: e.location, margin: t.reach });
                    } catch { /* gone */ }
                }
            } catch { /* a type this server does not know: none of it is here */ }
        }
        /** @type {any[]} */
        const out = [];
        for (const e of nearestInCone(located, { eye, dir, vfov })) {
            try {
                if (!e.isValid || e.id === p.id) continue;
                if (e.typeId === "minecraft:player" && String(e.getGameMode()) === "Spectator") continue;
                out.push(e);
            } catch { /* gone */ }
        }
        return out;
    }

    /**
     * Refresh one viewer's candidates (at once, then every CANDIDATE_REFRESH_TICKS since its start).
     * @param {Viewer} v @param {any} p @param {any} eye @param {any} dir @param {number} vfov
     */
    function refresh(v, p, eye, dir, vfov) {
        const ents = entitiesNear(p, eye, dir, vfov);
        /** @type {EntityInfo[]} */
        const infos = [];
        /** @type {Map<string, any>} */
        const refs = new Map();
        for (const e of ents) {
            const info = entityInfo(e);
            if (!info) continue;
            infos.push(info);
            refs.set(info.id, e);
        }
        v.cands = filterCandidates(infos, { id: p.id, eye, dir, vfov }).map((c) => ({ ...c, ref: refs.get(c.id) }));
        /** @type {{ box: Aabb }[]} */
        const boxes = [];
        for (const c of v.cands) {
            const box = aabbOf(c.ref);
            if (box) boxes.push({ box });
        }
        v.demand = viewerDemand(boxes, eye, v.hot.length);
        // the span cache and the served map keep only the current candidates (spans also expire by age in core emitV2)
        const ids = new Set(v.cands.map((c) => c.id));
        for (const id of [...v.spans.keys()]) if (!ids.has(id)) v.spans.delete(id);
        for (const id of [...v.served.keys()]) if (!ids.has(id)) v.served.delete(id);
    }

    /**
     * core emitV2's occlusion ray on a dimension: the first block (liquids hit, passable blocks skipped — the spike:
     * grass, flowers, open doors don't hide a mob; water itself is passed through on BDS 1.26.70.3, the v0.2 walk — the
     * water probe below finds it) up to `d` blocks → its entry distance, |cos| of the struck face and its normal, from
     * core rayBox on the block's cell (never faceLocation, F49); { t: Infinity } for none; null when it throws.
     * A ray that starts inside a block gets that block back (F50: a head in a cobweb, a mob's centre in one): it is cast
     * once more from just past that cell, so the block around the eye (or the aim) never hides everything (that second
     * cast is rare and not counted in core RAY_BUDGET). A partial block in the aim's own cell (a slab or snow under a
     * mob's lowest point) reads as an occluder at that cell's face: no block shapes here, so that point is drawn just
     * in front of the cell, dimmed — never inside a block.
     * @param {any} dim
     * @returns {(from: any, u: any, d: number) => OccHit | null}
     */
    function occlusionRay(dim) {
        /** @param {any} o @param {any} u @param {number} dist */
        const first = (o, u, dist) => {
            const hit = dim.getBlockFromRay(o, u, { maxDistance: Math.max(1, castSteps(o, u, dist)), includeLiquidBlocks: true, includePassableBlocks: false });
            if (!hit) return null;
            const b = hit.block.location; // may throw LocationInUnloadedChunkError (F46): inside the caller's try
            return { b: { x: b.x, y: b.y, z: b.z }, entry: rayBox(o, u, b, { x: b.x + 1, y: b.y + 1, z: b.z + 1 }) };
        };
        return (from, u, d) => {
            try {
                let h = first(from, u, d);
                let base = 0;
                if (h && !h.entry) {
                    const exit = rayExitCell(from, u, h.b);
                    if (!exit || exit.t + EXIT_STEP >= d) return { t: Infinity, cos: 1 }; // the aim is in that same cell
                    base = exit.t + EXIT_STEP;
                    h = first(along(from, u, base), u, d - base);
                    if (h && !h.entry) return { t: base, cos: 1 }; // the next cell is a block too: the occluder starts there
                }
                if (!h || !h.entry) return { t: Infinity, cos: 1 };
                const n = NORMALS[h.entry.face];
                // the face's normal too: a reverse ray's far surface is reused as a plane by the candidate's other aims
                return { t: base + h.entry.t, cos: Math.abs(u.x * n[0] + u.y * n[1] + u.z * n[2]) || 1, n: { x: n[0], y: n[1], z: n[2] } };
            } catch {
                stats.losThrows++;
                return null;
            }
        };
    }

    /**
     * core emitV2's water probe on a dimension: core waterWalk over getBlock — a cell is water when its block is a
     * liquid or waterlogged (seagrass, kelp …); a block not loaded (undefined) is not; null when a read throws.
     * @param {any} dim
     * @returns {import("../core/thermal.js").WaterProbe}
     */
    function waterProbe(dim) {
        /** @param {any} c */
        const isWater = (c) => {
            const b = dim.getBlock(c);
            return !!b && (b.isLiquid === true || b.isWaterlogged === true);
        };
        return (q, u, max) => {
            try {
                return waterWalk(q, u, max, isWater);
            } catch {
                stats.waterThrows++;
                return null;
            }
        };
    }

    /**
     * Cast this tick's rows of the hot-block grid (shifted by the cycle's sub-cell offset, core hotJitter); collect the
     * hot blocks on the cycle's last tick, merged with the last cycles' ones that are still there and in the picture.
     * @param {Viewer} v @param {any} p @param {any} eye @param {any} dir @param {number} yaw @param {number} vfov @param {number} now
     */
    function hotGrid(v, p, eye, dir, yaw, vfov, now) {
        const rows = hotGridRows(now, v.start);
        if (!rows.length) return;
        for (const r of hotGridRays(dir, yaw, vfov, rows, undefined, hotJitter(now, v.start))) {
            try {
                // maxDistance counts cell steps, not blocks (area B, BDS 1.26.66.1 / 1.26.70.3): castSteps reaches HOT_RAY_MAX blocks
                const hit = p.dimension.getBlockFromRay(eye, r.dir, { maxDistance: castSteps(eye, r.dir, HOT_RAY_MAX), includeLiquidBlocks: true, includePassableBlocks: true });
                if (!hit) continue;
                const b = hit.block.location;
                const cell = { x: b.x, y: b.y, z: b.z };
                // the hit point is the ray's entry into the hit cell, never block.location + faceLocation: faceLocation is
                // the fractional part of the hit for solid blocks (East / Up / South read 0 instead of 1) and (0,0,0) for
                // liquids (F49, BDS 1.26.70.3) — that point lay inside the block and its marker was buried (lava, magma)
                const entry = rayBox(eye, r.dir, cell, { x: cell.x + 1, y: cell.y + 1, z: cell.z + 1 });
                if (!entry) continue; // the eye is inside that cell: no face of it to mark
                v.hits.push({ block: cell, typeId: hit.block.typeId, point: along(eye, r.dir, entry.t), dir: r.dir, dist: entry.t, face: entry.face });
                // the cell the ray crossed just before (in front of the struck face): fire burns there unseen by rays —
                // its hit is the ray's entry into that cell (core hotPoint marks fire on the line of sight, in front of it)
                const n = NORMALS[entry.face];
                const front = { x: cell.x + n[0], y: cell.y + n[1], z: cell.z + n[2] };
                const fb = p.dimension.getBlock(front);
                if (fb && isFire(fb.typeId)) {
                    const fe = rayBox(eye, r.dir, front, { x: front.x + 1, y: front.y + 1, z: front.z + 1 });
                    if (fe) {
                        stats.fire++;
                        v.hits.push({ block: front, typeId: fb.typeId, point: along(eye, r.dir, fe.t), dir: r.dir, dist: fe.t, face: fe.face });
                    }
                }
            } catch {
                stats.rayThrows++; // a ray into a chunk that is not ticking (F23)
            }
        }
        if (hotGridDone(now, v.start)) {
            const half = pictureHalfAngle(vfov);
            /** the hot blocks found before that are still that block, with their markers in the picture */
            const keep = v.hot.filter((h) => {
                try {
                    return !!h.block && p.dimension.getBlock(h.block)?.typeId === h.typeId && inCone(eye, dir, h.p, half);
                } catch {
                    return false;
                }
            });
            v.hot = collectHot(v.hits, keep, hotCycle(now, v.start));
            v.hits = [];
        }
    }

    /**
     * One tick: refresh, grids, then the emissions of the viewers due this tick within the tick budget.
     * @param {number} now
     */
    function tick(now) {
        rate[now % RATE_WINDOW] = 0;
        if (!viewers.size) return;
        /** @type {{ v: Viewer, p: any, eye: any, dir: any, half: number, pic: number }[]} */
        const live = [];
        for (const v of [...viewers.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
            const s = ctx.sessionOf(v.id);
            const view = s ? viewOf(s) : null;
            if (!s || !view || !ctx.valid(s.player)) {
                viewers.delete(v.id);
                continue;
            }
            const p = s.player;
            try {
                const eye = p.getHeadLocation();
                const dir = p.getViewDirection();
                if (v.cands === null || candidatesDue(now, v.start)) refresh(v, p, eye, dir, view.vfov);
                hotGrid(v, p, eye, dir, p.getRotation().y, view.vfov, now);
                live.push({ v, p, eye, dir, half: coneHalfAngle(view.vfov), pic: pictureHalfAngle(view.vfov) });
            } catch (e) {
                ctx.error("thermal viewer", e);
            }
        }
        if (!live.length) return;
        level = nextLevel(level, live.reduce((n, x) => n + viewerLoad(x.v.demand, x.v.rays), 0));
        const includeHot = hotDue(now, level);
        let left = TICK_BUDGET;
        for (const k of dueViewers(live.length, now, level)) {
            const { v, p, eye, dir, half, pic } = live[k];
            /** @type {EmitCandidate[]} */
            const ents = [];
            for (const c of v.cands ?? []) {
                const box = aabbOf(c.ref);
                if (!box) continue;
                let sneaking = false, inWater = false;
                if (c.isPlayer) {
                    try {
                        sneaking = c.ref.isSneaking === true;
                    } catch { /* gone: not sneaking */ }
                }
                try {
                    inWater = c.ref.isInWater === true;
                } catch { /* gone: not in water */ }
                ents.push({ id: c.id, heat: c.heat, box, isPlayer: c.isPlayer, sneaking, inWater });
            }
            const em = emitV2(ents, v.hot, includeHot, {
                eye, dir, half, pic, rng: platform.rng, now, ray: occlusionRay(p.dimension), spans: v.spans, served: v.served,
                water: waterProbe(p.dimension), budgetLeft: left,
            });
            const spawns = em.spawns;
            v.rays = em.rays;
            v.last = spawns;
            const es = em.stats;
            v.lastStats = es;
            stats.losRays += es.los; stats.backRays += es.back; stats.cachedSpans += es.cached; stats.clear += es.clear;
            stats.occluded += es.occluded; stats.top += es.top; stats.hidden += es.hidden; stats.skipped += es.skipped;
            stats.unseen += es.unseen; stats.water += es.water; stats.waterReads += es.waterReads; stats.extra += es.extra;
            left -= spawns.length;
            stats.emissions++;
            for (const sp of spawns) {
                try {
                    p.spawnParticle(PARTICLE_ID, { x: sp.x, y: sp.y, z: sp.z }, platform.molang(sp.rgb, sp.size));
                    stats.spawned++;
                    rate[now % RATE_WINDOW]++;
                } catch {
                    stats.particleThrows++; // an unloaded chunk, or the player just left
                }
            }
        }
        if (left <= 0) stats.dropped++;
    }

    return {
        start,
        stop,
        tick,
        /** Is the player a thermal viewer now? @param {string} id */
        has: (id) => viewers.has(id),
        /** The number of thermal viewers. */
        count: () => viewers.size,
        /** Spawns per second over the last RATE_WINDOW ticks (/filmcam:status). */
        particlesPerSecond: () => Math.round((rate.reduce((a, b) => a + b, 0) * 20) / RATE_WINDOW),
        /** Diagnostics (E2E, /filmcam:status). */
        stats,
        /** The backoff level (0 → 3 ticks, 1 → 6, 2 → 9). */
        level: () => level,
        /** A viewer's state (E2E). @param {string} id */
        viewer: (id) => viewers.get(id),
    };
}
