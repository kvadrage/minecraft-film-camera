// SPIKE v0.2 thermal (spikes/stage2/thermal, scratch copy of src engine/vf_thermal.js; never shipped): KNOBS.algo picks the
// 0.1.2 emission ("v01", unchanged) or the v0.2 one (emitV2 below: one line-of-sight ray per marker aim, a reverse ray
// for occluded aims, core targetsV2 / markV2 place the projected markers); radius / candidate cap from the knobs; stats
// count rays and time for the measurements.
//
// Film Camera — engine/vf_thermal.js: area A, the thermal markers of the raised camera (spec §5 "Thermal markers",
// §11 budgets; core/thermal.js decides, this module reads the world and spawns). No @minecraft/server import: the
// MolangVariableMap comes in through platform.molang (engine/viewfinder_engine.js), so node:test drives it with fakes
// (tests/unit/engine_viewfinder.test.mjs).
//
// One viewer per raised player in the thermal mode (started / stopped by the reducer's `thermal` effect):
//  * candidates at once, then every CANDIDATE_REFRESH_TICKS: the entities within 40 blocks of the eye (the same rules as
//    ctx.visibleEntities — no items, orbs, projectiles, clouds, lightning, spectators, not self — but its own query, and
//    spectators are filtered here in JavaScript: an engine excludeGameModes filter drops EVERY non-player entity, F45);
//    invisible entities included
//    (core filterCandidates drops only invisible PLAYERS: an invisible mob still glows in the thermal view);
//  * per emission (dueViewers: staggered, 3 → 6 → 9 ticks under load) a FRESH getAABB() per candidate → core
//    viewerSpawns with the viewer's eye: the points sit on the side of each box facing the viewer (retail P2: points
//    inside the box were hidden by the mob's own body) → player.spawnParticle (only that player sees it, F27);
//  * hot blocks: the 16×12 grid of core hotGridRays over 4 ticks once per second, getBlockFromRay up to 40 blocks; the
//    hit point is the ray's entry into the hit cell (core rayBox), never block.location + faceLocation (F49);
//  * budgets: ≤ 48 spawns per viewer per emission, ≤ 160 per tick server-wide (core), the rest dropped that tick.
// Unloaded-chunk throws (rays, particles) are swallowed and counted; nothing here may throw into the tick loop.

import {
    PARTICLE_ID, CANDIDATE_RADIUS, CANDIDATE_MAX, HOT_RAY_MAX, TICK_BUDGET, candidatesDue, filterCandidates, viewerSpawns,
    viewerDemand, nextLevel, dueViewers, hotDue, hotGridRows, hotGridDone, hotGridRays, collectHot,
} from "../core/thermal.js";
import { castSteps } from "../core/capture_plan.js";
import { rayBox, along } from "../core/raymath.js";
import { targetsV2, markV2, xrayAllowed, markerColorV2, VIEWER_BUDGET } from "../core/thermal.js";
import { KNOBS } from "../core/thermal_knobs.js";

/** Face normals of a BlockRaycastHit face (Direction). */
const NORMALS = { Up: [0, 1, 0], Down: [0, -1, 0], North: [0, 0, -1], South: [0, 0, 1], East: [1, 0, 0], West: [-1, 0, 0] };

/**
 * @typedef {import("../core/thermal.js").Aabb} Aabb
 * @typedef {import("../core/thermal.js").HotBlock} HotBlock
 * @typedef {import("../core/thermal.js").RayHit} RayHit
 * @typedef {import("../core/thermal.js").EntityInfo} EntityInfo
 * @typedef {{ id: string, heat: import("../data/entity_colors_v1.js").HeatClass, dist: number, ref: any }} Cand
 * @typedef {{ id: string, start: number, cands: Cand[] | null, hot: HotBlock[], hits: RayHit[], demand: number }} Viewer
 *   cands null: not read yet (the first tick reads them at once, then every CANDIDATE_REFRESH_TICKS)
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
    const stats = { spawned: 0, dropped: 0, rayThrows: 0, particleThrows: 0, emissions: 0, losRays: 0, backRays: 0, occluded: 0, hidden: 0, clear: 0, ms: 0, ticks: 0, refreshMs: 0, refreshes: 0, maxMs: 0, hotMs: 0, hotRays: 0, emitMs: 0, readMs: 0 };

    /** @param {any} player */
    function start(player) {
        viewers.set(player.id, { id: player.id, start: ctx.now(), cands: null, hot: [], hits: [], demand: 0 });
    }
    /** @param {string} id */
    function stop(id) {
        viewers.delete(id);
    }

    /**
     * The entities near the eye a thermal viewer may see: not self, not a spectator, none of the never-visible types.
     * (Its own copy of the ctx.visibleEntities rules, see the header; never excludeGameModes, F45.)
     * @param {any} p @param {any} eye @returns {any[]}
     */
    function entitiesNear(p, eye) {
        let found;
        try {
            const v2 = KNOBS.algo === "v02";
            found = p.dimension.getEntities({ location: eye, maxDistance: v2 ? KNOBS.radius : CANDIDATE_RADIUS, excludeTypes: [...(platform.notVisibleTypes ?? [])], closest: 2 * (v2 ? KNOBS.candMax : CANDIDATE_MAX) });
        } catch (e) {
            ctx.error("thermal entities", e);
            return [];
        }
        /** @type {any[]} */
        const out = [];
        for (const e of found ?? []) {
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
        const ents = entitiesNear(p, eye);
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
        const t0 = Date.now();
        v.cands = filterCandidates(infos, { id: p.id, eye, dir, vfov }, KNOBS.algo === "v02" ? KNOBS.candMax : CANDIDATE_MAX)
            .map((c) => ({ ...c, ref: refs.get(c.id), isPlayer: refs.get(c.id)?.typeId === "minecraft:player" }));
        stats.refreshMs += Date.now() - t0;
        stats.refreshes++;
        /** @type {{ box: Aabb }[]} */
        const boxes = [];
        for (const c of v.cands) {
            const box = aabbOf(c.ref);
            if (box) boxes.push({ box });
        }
        v.demand = viewerDemand(boxes, v.hot.length);
    }

    /**
     * Cast this tick's rows of the hot-block grid; collect the hot blocks on the cycle's last tick.
     * @param {Viewer} v @param {any} p @param {any} eye @param {any} dir @param {number} yaw @param {number} vfov @param {number} now
     */
    function hotGrid(v, p, eye, dir, yaw, vfov, now) {
        const rows = hotGridRows(now, v.start);
        if (!rows.length) return;
        for (const r of hotGridRays(dir, yaw, vfov, rows)) {
            stats.hotRays++;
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
                v.hits.push({ block: cell, typeId: hit.block.typeId, point: along(eye, r.dir, entry.t), dir: r.dir, dist: entry.t });
            } catch {
                stats.rayThrows++; // a ray into a chunk that is not ticking (F23)
            }
        }
        if (hotGridDone(now, v.start)) {
            v.hot = collectHot(v.hits);
            v.hits = [];
        }
    }

    /**
     * The line-of-sight hit on the way eye → q (core markV2): the entry distance of the first block hit before q, the
     * |cos| of the hit face, Infinity when nothing is in between. A throw (a non-ticking chunk) → null.
     * @param {any} dim @param {any} from @param {any} u @param {number} d
     * @returns {{ t: number, cos: number } | null}
     */
    function firstHit(dim, from, u, d) {
        try {
            const hit = dim.getBlockFromRay(from, u, { maxDistance: castSteps(from, u, d), includeLiquidBlocks: true, includePassableBlocks: KNOBS.passable === true });
            if (!hit) return { t: Infinity, cos: 1 };
            const b = hit.block.location;
            const entry = rayBox(from, u, b, { x: b.x + 1, y: b.y + 1, z: b.z + 1 });
            const n = NORMALS[String(hit.face)] ?? [0, 0, 0];
            const cos = Math.abs(u.x * n[0] + u.y * n[1] + u.z * n[2]) || 1;
            return { t: entry ? entry.t : 0, cos };
        } catch {
            stats.rayThrows++;
            return null;
        }
    }

    /**
     * The v0.2 emission of one viewer: per candidate (nearest first) its aims (core targetsV2), one ray each, a reverse
     * ray for an occluded aim, core markV2 → spawns; then the hot blocks as in v0.1. A candidate's markers are never split.
     * @param {Viewer} v @param {any} p @param {any} eye @param {boolean} includeHot @param {number} budgetLeft
     * @returns {{ x: number, y: number, z: number, rgb: readonly number[], size: number, id: string }[]}
     */
    function emitV2(v, p, eye, includeHot, budgetLeft) {
        const K = KNOBS;
        const nowTick = ctx.now();
        const cap = Math.max(0, Math.min(VIEWER_BUDGET, budgetLeft));
        const dim = p.dimension;
        /** @type {{ x: number, y: number, z: number, rgb: readonly number[], size: number, id: string }[]} */
        const out = [];
        for (const c of v.cands ?? []) {
            const box = aabbOf(c.ref);
            if (!box) continue;
            const rgb = markerColorV2(c.heat, K);
            if (!rgb) continue;
            let sneaking = false;
            if (c.isPlayer) { try { sneaking = c.ref.isSneaking === true; } catch { /* */ } }
            const okX = xrayAllowed({ isPlayer: c.isPlayer, sneaking }, K);
            /** @type {any[]} */
            const marks = [];
            for (const t of targetsV2(box, eye, platform.rng, K)) {
                stats.losRays++;
                const h = firstHit(dim, eye, t.u, t.d);
                if (!h) {
                    if (K.onThrow === "show") marks.push(markV2(eye, t, { hitT: Infinity, backT: Infinity }, okX, K));
                    continue;
                }
                let backT = Infinity;
                const occ = h.t < t.d - 0.05;
                if (occ && K.xray && okX && t.dc <= K.xrayRange) {
                    // the far occluding surface (eye distance) per candidate, cached for spanCacheTicks (knob; 0 = off)
                    const cache = /** @type {any} */ (v).spanCache ?? (/** @type {any} */ (v).spanCache = new Map());
                    const hit = cache.get(c.id);
                    if (K.spanCacheTicks > 0 && hit && nowTick - hit.tick < K.spanCacheTicks) {
                        backT = t.d - hit.farD;
                    } else {
                        stats.backRays++;
                        const back = firstHit(dim, t.q, { x: -t.u.x, y: -t.u.y, z: -t.u.z }, t.d);
                        backT = back ? back.t : 0;
                        cache.set(c.id, { tick: nowTick, farD: t.d - backT });
                    }
                }
                const m = markV2(eye, t, { hitT: h.t, backT, cos: h.cos }, okX, K);
                if (m) {
                    if (m.occluded) stats.occluded++; else stats.clear++;
                    marks.push(m);
                } else stats.hidden++;
            }
            const live = marks.filter(Boolean);
            if (out.length + live.length > cap) continue;
            for (const m of live) {
                const k = m.occluded ? K.occDim : 1;
                out.push({ x: m.x, y: m.y, z: m.z, rgb: k === 1 ? rgb : [rgb[0] * k, rgb[1] * k, rgb[2] * k], size: m.size, id: m.occluded ? K.particleOcc : K.particle });
            }
        }
        if (includeHot) {
            const rgb = /** @type {readonly number[]} */ (markerColorV2("hot", K));
            for (const h of v.hot) {
                if (out.length >= cap) break;
                out.push({ x: h.p.x, y: h.p.y, z: h.p.z, rgb, size: 0.4, id: K.particle });
            }
        }
        return out;
    }

    /**
     * One tick: refresh, grids, then the emissions of the viewers due this tick within the tick budget.
     * @param {number} now
     */
    function tick(now) {
        const t0 = Date.now();
        try {
            tick1(now);
        } finally {
            if (viewers.size) {
                const dt = Date.now() - t0;
                stats.ms += dt;
                stats.ticks++;
                if (dt > stats.maxMs) stats.maxMs = dt;
            }
        }
    }
    /** @param {number} now */
    function tick1(now) {
        rate[now % RATE_WINDOW] = 0;
        if (!viewers.size) return;
        /** @type {{ v: Viewer, p: any, eye: any }[]} */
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
                const th0 = Date.now();
                hotGrid(v, p, eye, dir, p.getRotation().y, view.vfov, now);
                stats.hotMs += Date.now() - th0;
                live.push({ v, p, eye });
            } catch (e) {
                ctx.error("thermal viewer", e);
            }
        }
        if (!live.length) return;
        level = nextLevel(level, live.reduce((n, x) => n + x.v.demand, 0));
        const includeHot = hotDue(now, level);
        let left = TICK_BUDGET;
        for (const k of dueViewers(live.length, now, level)) {
            const { v, p, eye } = live[k];
            /** @type {{ heat: any, box: Aabb }[]} */
            const ents = [];
            if (KNOBS.algo !== "v02") {
                for (const c of v.cands ?? []) {
                    const box = aabbOf(c.ref);
                    if (box) ents.push({ heat: c.heat, box });
                }
            }
            const te0 = Date.now();
            /** @type {any[]} */
            const spawns = KNOBS.algo === "v02" ? emitV2(v, p, eye, includeHot, left) : viewerSpawns(ents, v.hot, includeHot, platform.rng, left, eye);
            stats.emitMs += Date.now() - te0;
            left -= spawns.length;
            stats.emissions++;
            /** @type {any} */ (v).last = spawns.slice(0, 64); // SPIKE: the probe's `last` op
            for (const sp of spawns) {
                try {
                    p.spawnParticle(sp.id ?? PARTICLE_ID, { x: sp.x, y: sp.y, z: sp.z }, platform.molang(sp.rgb, sp.size));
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
