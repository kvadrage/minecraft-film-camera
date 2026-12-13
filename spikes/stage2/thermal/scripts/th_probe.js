// SPIKE v0.2 thermal — the probe (throwaway; never part of the shipped pack). Built by ../build.sh into both the retail
// scene BP (production-like: src + overlay + this file) and the BDS slot-3 test build (+ th_sims.js, gametest).
// Console: `scriptevent filmcam_th:op {"op":"…",…}` → one log line `FILMCAM_TH {…}`; long ops log `FILMCAM_THW {…}`.
// Acts on the first REAL player unless "who" names one ("name": a player's name, e.g. a simulated player). No player
// names are logged (the scene's player shows as "<p0>").
import { world, system, ItemStack, GameMode, MolangVariableMap, EquipmentSlot } from "@minecraft/server";
import { __internals as M } from "./main.js";
import { KNOBS } from "./core/thermal_knobs.js";
import { FLIGHT } from "./core/standing.js";
import { __vf } from "./engine/vf_engine.js";
import { castSteps } from "./core/capture_plan.js";

const say = (o) => console.warn("FILMCAM_TH " + JSON.stringify(o));
const wlog = (o) => console.warn("FILMCAM_THW " + JSON.stringify(o));
const err = (e) => String(e && e.message ? e.message : e).slice(0, 300);
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;
const vec = (v) => ({ x: r2(v.x), y: r2(v.y), z: r2(v.z) });
const OW = () => world.getDimension("overworld");
const T = () => system.currentTick;

/** The player an op acts on: o.name, else the first player whose name does not start with "th_" (sims), else the first. */
function P(o = {}) {
    const all = world.getPlayers();
    if (o.name) return all.find((p) => p.name === o.name);
    return all.find((p) => !p.name.startsWith("th_")) ?? all[0];
}
const anon = (p) => (p.name.startsWith("th_") ? p.name : "<p0>");

/** The site origin: set by `site` (the player's block), default the first player's block. */
export const SITE = { o: null };
const origin = (o = {}) => {
    if (SITE.o) return SITE.o;
    const p = P(o);
    const l = p.location;
    return { x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z) };
};

/**
 * Mobs spawned by the probe, pinned every 10 ticks to their spots (slowness alone lets them turn and drift) and
 * RESPAWNED when gone: cows and pigs farther than 32 blocks from every player despawn at random within a minute
 * (seen on BDS 1.26.66.1: the 48–64-block rows of a test grid vanished) — the respawn keeps a far scene complete.
 */
const PINS = new Map();
export const PIN_STATS = { respawned: 0 };
system.runInterval(() => {
    for (const [id, pin] of [...PINS]) {
        const e = world.getEntity(id);
        if (!e || !e.isValid) {
            PINS.delete(id);
            try { spawnPinned(pin.type, pin.at, pin.yaw); PIN_STATS.respawned++; } catch { /* unloaded: try again later */ PINS.set(id, pin); }
            continue;
        }
        try {
            const l = e.location;
            if (Math.hypot(l.x - pin.at.x, l.z - pin.at.z) > 0.2 || Math.abs(l.y - pin.at.y) > 0.6) e.teleport(pin.at, { rotation: { x: 0, y: pin.yaw } });
        } catch { /* unloaded */ }
    }
}, 10);

/** Spawn a pinned mob at an absolute position. */
export function spawnPinned(type, at, yaw = 0) {
    const e = OW().spawnEntity(type, at);
    try { e.addEffect("slowness", 20000000, { amplifier: 255, showParticles: false }); } catch { /* */ }
    try { e.teleport(at, { rotation: { x: 0, y: yaw } }); } catch { /* */ }
    PINS.set(e.id, { at, yaw, type });
    return e;
}

/** The viewfinder session of a player (A's reducer state). */
const vfOf = (p) => M.ctx.sessionOf(p.id)?.vf;
/** The running thermal engine of area A (vf_engine's api). */
const TH = () => __vf.engine?.thermal;

/** Gives a camera (with mode/zoom stored) into slot 0 (+ a film roll if asked) and selects it. */
export function giveCamera(p, o = {}) {
    const inv = p.getComponent("minecraft:inventory").container;
    if (o.clear) inv.clearAll();
    inv.setItem(o.slot ?? 0, new ItemStack("filmcam:camera", 1));
    if (o.film) inv.setItem(o.filmSlot ?? 8, new ItemStack("filmcam:film", 1));
    p.selectedSlotIndex = o.slot ?? 0;
    return "camera";
}
/** Writes mode / zoom onto the held camera (the next raise uses them). */
export function setCamMode(p, mode, zoom) {
    const slot = M.ctx.items.mainhand(p);
    M.ctx.items.updateCam(slot, (c) => ({ ...c, mode: mode ?? c.mode ?? "plain", zoom: zoom ?? c.zoom ?? 1 }));
    return M.ctx.items.readCam(M.ctx.items.mainhand(p));
}

/** Everything about a player the spike reads. */
export function playerState(p) {
    const flag = (f) => { try { return f(); } catch (e) { return `!${err(e)}`; } };
    const v = flag(() => p.getVelocity());
    const vf = vfOf(p);
    return {
        who: anon(p), loc: vec(p.location), head: vec(p.getHeadLocation()), rot: vec({ x: p.getRotation().x, y: p.getRotation().y, z: 0 }),
        gm: String(p.getGameMode()), ground: flag(() => p.isOnGround), flying: flag(() => p.isFlying), gliding: flag(() => p.isGliding),
        sneaking: flag(() => p.isSneaking), vel: typeof v === "object" ? vec(v) : v,
        locks: [2, 6, 5].map((c) => flag(() => p.inputPermissions.isPermissionCategoryEnabled(c))),
        vf: vf ? { s: vf.s, mode: vf.mode, zoom: vf.zoom, why: vf.why, anchor: vf.anchor && vec(vf.anchor) } : null,
        tick: T(),
    };
}

/** Samples a player's location every tick for n ticks; returns max drift from the first sample (+ from the vf anchor). */
export function track(p, n, tag) {
    let k = 0;
    const s0 = p.location;
    const vf0 = vfOf(p);
    const anchor = vf0?.anchor ? { ...vf0.anchor } : { x: s0.x, y: s0.y, z: s0.z };
    const st = { maxH: 0, maxV: 0, maxHa: 0, maxVa: 0, flyingTicks: 0, groundTicks: 0, raisedTicks: 0, lowered: null, ys: [], tag };
    const job = system.runInterval(() => {
        try {
            if (!p.isValid) { system.clearRun(job); wlog({ track: st, error: "gone" }); return; }
            const l = p.location;
            st.maxH = Math.max(st.maxH, Math.hypot(l.x - s0.x, l.z - s0.z));
            st.maxV = Math.max(st.maxV, Math.abs(l.y - s0.y));
            st.maxHa = Math.max(st.maxHa, Math.hypot(l.x - anchor.x, l.z - anchor.z));
            st.maxVa = Math.max(st.maxVa, Math.abs(l.y - anchor.y));
            if (p.isFlying) st.flyingTicks++;
            if (p.isOnGround) st.groundTicks++;
            const vf = vfOf(p);
            if (vf?.s === "raised") st.raisedTicks++;
            else if (!st.lowered) st.lowered = { at: k, why: vf?.why ?? null };
            if (k % 10 === 0 && st.ys.length < 30) st.ys.push(r3(l.y - s0.y));
        } catch (e) { st.error = err(e); }
        if (++k >= n) {
            system.clearRun(job);
            for (const key of ["maxH", "maxV", "maxHa", "maxVa"]) st[key] = r3(st[key]);
            wlog({ track: st, n, end: playerState(p) });
        }
    }, 1);
    return { tracking: n, anchor: vec(anchor) };
}

/** The newest stored frame's header (the photo pose check). */
function lastFrame() {
    let best = null;
    for (const k of world.getDynamicPropertyIds()) {
        if (!k.startsWith("filmcam:fr|")) continue;
        try {
            const j = JSON.parse(String(world.getDynamicProperty(k)));
            if (!best || (j.h?.tick ?? 0) > (best.h?.tick ?? 0)) best = { key: k, h: j.h };
        } catch { /* */ }
    }
    if (!best) return null;
    const h = best.h;
    return { key: best.key.replace(/\|[^|]+\|/, "|<roll>|"), eye: h.eye, yaw: h.yaw, pitch: h.pitch, mode: h.mode, zoom: h.zoom, tick: h.tick, by: h.byId ? "(id)" : undefined };
}

/** A heat particle of a given id/colour/size at a point, every 3 ticks for n ticks (the culling / size calibration). */
function hold(p, pts, n, id = "filmcam:heat") {
    let k = 0;
    const job = system.runInterval(() => {
        for (const q of pts) {
            const m = new MolangVariableMap();
            m.setColorRGB("variable.color", { red: q.rgb?.[0] ?? 1, green: q.rgb?.[1] ?? 0.45, blue: q.rgb?.[2] ?? 0.05 });
            m.setFloat("variable.size", q.size ?? 0.5);
            try { p.spawnParticle(q.id ?? id, q.at, m); } catch { /* */ }
        }
        k += 3;
        if (k >= n || !p.isValid) system.clearRun(job);
    }, 3);
}

const OPS = {
    who(o) { return world.getPlayers().map((p) => playerState(p)); },
    state(o) { return playerState(P(o)); },
    /** Set knobs: {"op":"knob","algo":"v01"} … returns the knobs. */
    knob(o) {
        for (const [k, v] of Object.entries(o)) if (k !== "op" && k in KNOBS) KNOBS[k] = v;
        return KNOBS;
    },
    flight(o) { if (typeof o.allow === "boolean") FLIGHT.allow = o.allow; return FLIGHT; },
    /** The thermal engine's stats (and reset: "reset":true). */
    stats(o) {
        const th = TH();
        if (!th) return "no engine";
        const s = { ...th.stats };
        const per = s.ticks ? { msPerViewerTick: r3(s.ms / s.ticks), losPerTick: r2(s.losRays / s.ticks), backPerTick: r2(s.backRays / s.ticks), spawnsPerTick: r2(s.spawned / s.ticks), refreshMsAvg: s.refreshes ? r3(s.refreshMs / s.refreshes) : 0 } : {};
        if (o.reset) for (const k of Object.keys(th.stats)) th.stats[k] = 0;
        const v = th.viewer(P(o).id);
        return { stats: s, per, level: th.level(), pps: th.particlesPerSecond(), viewer: v && { cands: (v.cands ?? []).map((c) => [c.ref?.typeId?.replace("minecraft:", ""), c.heat, r2(c.dist)]), hot: v.hot.length, last: v.last } };
    },
    /** Site origin = the player's block now (or {x,y,z}). */
    site(o) { const p = P(o); SITE.o = o.x !== undefined ? { x: o.x, y: o.y, z: o.z } : { x: Math.floor(p.location.x), y: Math.floor(p.location.y), z: Math.floor(p.location.z) }; return SITE.o; },
    cmd(o) { return OW().runCommand(o.c).successCount; },
    time(o) { world.setTimeOfDay(o.t ?? 6000); return world.getTimeOfDay(); },
    gm(o) { const p = P(o); p.setGameMode(o.m === "c" ? GameMode.Creative : o.m === "a" ? GameMode.Adventure : GameMode.Survival); return String(p.getGameMode()); },
    /** Teleport relative to the site, facing yaw/pitch (yaw 0 = south +z, 180 = north, 90 = west, -90 = east). */
    at(o) {
        const p = P(o), O = origin(o);
        const loc = { x: O.x + (o.x ?? 0) + 0.5, y: O.y + (o.y ?? 0), z: O.z + (o.z ?? 0) + 0.5 };
        p.teleport(loc, { rotation: { x: o.pitch ?? 0, y: o.yaw ?? 0 } });
        return vec(loc);
    },
    give(o) { return giveCamera(P(o), o); },
    cam(o) { return setCamMode(P(o), o.mode, o.zoom); },
    /** Raise for the player now (the deferred press handler: canRaise runs in it). */
    raise(o) {
        const p = P(o);
        if (o.mode || o.zoom) setCamMode(p, o.mode, o.zoom);
        M.ENGINE.viewfinder.raise(p, { tick: T() });
        return { raised: M.ENGINE.viewfinder.isRaised(p), state: playerState(p) };
    },
    lower(o) { return M.ENGINE.viewfinder.release(P(o)); },
    shoot(o) { M.ENGINE.viewfinder.shutter(P(o), { tick: T() }); return "shutter"; },
    photo() { return lastFrame(); },
    track(o) { return track(P(o), o.ticks ?? 100, o.tag); },
    /**
     * Test scenes around the site, facing north (−z) from the site origin:
     *  "wall": a 7×4 stone wall x −7…−1, 6 north; behind it a cow (−4, 8 N) and a pig (−2, 9 N); a visible cow (+2, 4 N).
     *  "far": cows 10 / 30 north (x +3, +5), villagers 50 / 64 north (x +7, +9), a villager 80 north (x −3).
     *  "golem": an iron golem (cold class) behind the wall (−6, 9 N).
     *  "grid": 24 villagers (persistent; "type" to change) in rows 8 … 64 north × columns −8 / 0 / +8, a 3×3 wall before each +8 one.
     *  "room": a closed 7×5×7 stone room 10–16 north (1-block walls) with a cow inside.
     *  "hill": a 9×6×7 stone block 14–20 north with a cow behind it at 22.
     *  "clear": air from −10…10 x, −100…2 z, 0…14 y (and removes the probe's mobs).
     */
    scene(o) {
        const O = origin(o), d = OW();
        const at = (x, y, z) => `${O.x + x} ${O.y + y} ${O.z + z}`;
        const P0 = (x, y, z) => ({ x: O.x + x + 0.5, y: O.y + y, z: O.z + z + 0.5 });
        const kinds = [].concat(o.kind ?? "wall");
        const out = [];
        for (const kind of kinds) {
            if (kind === "clear") {
                const ids = [...PINS.keys()];
                PINS.clear();
                for (const id of ids) { try { world.getEntity(id)?.remove(); } catch { /* */ } }
                for (let z0 = 2; z0 > -100; z0 -= 30) d.runCommand(`fill ${at(-10, 0, Math.max(z0 - 29, -100))} ${at(10, 14, z0)} air`);
                out.push("cleared");
            } else if (kind === "wall") {
                // the retail composition (facing north, 4:3 at 1×: ±37° across): a 7×4 stone wall x −7…−1, 6 north;
                // behind it a cow (−4, 8 N) and a pig (−2, 9 N); a visible control cow (+2, 4 N)
                d.runCommand(`fill ${at(-7, 0, -6)} ${at(-1, 3, -6)} stone`);
                out.push(spawnPinned("minecraft:cow", P0(-4, 0, -8), 90).id, spawnPinned("minecraft:pig", P0(-2, 0, -9), 90).id);
                if (o.control) out.push(spawnPinned("minecraft:cow", P0(2, 0, -4), 90).id);
            } else if (kind === "far") {
                // east half of the view: cows 10 / 30 north, villagers 50 / 64 north (cows despawn beyond ~44 blocks of a
                // player, BDS 1.26.66.1: removed within 10 ticks), a villager 80 north (beyond the 64 radius)
                for (const [dz, dx] of [[10, 3], [30, 5], [50, 7], [64, 9]]) out.push(spawnPinned(dz <= 30 ? "minecraft:cow" : "minecraft:villager_v2", P0(dx, 0, -dz), 90).id);
                try { out.push(spawnPinned("minecraft:villager_v2", P0(-3, 0, -80), 90).id); } catch (e) { out.push(`80: ${err(e).slice(0, 40)}`); }
            } else if (kind === "golem") {
                out.push(spawnPinned("minecraft:iron_golem", P0(-6, 0, -9), 0).id);
            } else if (kind === "room") {
                d.runCommand(`fill ${at(-3, 0, -16)} ${at(3, 4, -10)} stone hollow`);
                out.push(spawnPinned("minecraft:cow", P0(0, 1, -13), 90).id);
            } else if (kind === "hill") {
                d.runCommand(`fill ${at(-4, 0, -20)} ${at(4, 5, -14)} stone`);
                out.push(spawnPinned("minecraft:cow", P0(0, 0, -22), 90).id);
            } else if (kind === "grid") {
                // 24 cows: rows 8, 16 … 64 north, columns x −8 / 0 / +8; a 3×3 stone wall 2 blocks in front of each +8 cow
                // ("rows": [..] other distances; "wallAll": a wall before every villager, 5 wide)
                for (const dz of o.rows ?? [8, 16, 24, 32, 40, 48, 56, 64]) {
                    for (const dx of [-8, 0, 8]) {
                        if (o.wallAll) d.runCommand(`fill ${at(dx - 2, 0, -(dz - 2))} ${at(dx + 2, 2, -(dz - 2))} stone`);
                        else if (dx === 8) d.runCommand(`fill ${at(dx - 1, 0, -(dz - 2))} ${at(dx + 1, 2, -(dz - 2))} stone`);
                        out.push(spawnPinned(o.type ?? "minecraft:villager_v2", P0(dx, 0, -dz), 90).id);
                    }
                }
            } else if (kind === "floor") {
                d.runCommand(`fill ${at(-10, -1, -100)} ${at(10, -1, 2)} grass_block`);
                out.push("floor");
            }
        }
        return { origin: O, out: out.map((x) => (typeof x === "string" && x.length > 12 ? "mob" : x)) };
    },
    /** The thermal fog test: {"on":true,"id":"filmcam:thermal_fog"} pushes it for the player (name filmcam_th), off removes it. */
    fog(o) {
        const p = P(o);
        if (o.on) return p.runCommand(`fog @s push ${o.id ?? "filmcam:thermal_fog"} filmcam_th`).successCount;
        return p.runCommand("fog @s remove filmcam_th").successCount;
    },
    /** Night vision of the player now (the thermal mode adds it; "clear":true removes it to compare). */
    nv(o) {
        const p = P(o);
        if (o.clear) p.removeEffect("night_vision");
        const e = p.getEffect("night_vision");
        return e ? { d: e.duration, a: e.amplifier } : null;
    },
    /** Remove the probe's pinned mobs. */
    unpin() { const ids = [...PINS.keys()]; PINS.clear(); let n = 0; for (const id of ids) { try { world.getEntity(id)?.remove(); n++; } catch { /* */ } } return n; },
    pins() { return { pinned: PINS.size, ...PIN_STATS }; },
    /** Pinned mobs at absolute points: {"type":"minecraft:villager_v2","pts":[[x,y,z],…],"pin":true} */
    spawn(o) {
        const out = [];
        for (const [x, y, z] of o.pts ?? []) {
            const at = { x: x + 0.5, y, z: z + 0.5 };
            try {
                if (o.pin === false) OW().spawnEntity(o.type ?? "minecraft:villager_v2", at);
                else spawnPinned(o.type ?? "minecraft:villager_v2", at, o.yaw ?? 0);
                out.push("ok");
            } catch (e) { out.push(err(e).slice(0, 60)); }
        }
        return out;
    },
    /** Unprojected markers on the view line at distances ds (the client culling test), size s, held n ticks. */
    farp(o) {
        const p = P(o), eye = p.getHeadLocation(), dir = p.getViewDirection();
        const pts = (o.ds ?? [10, 20, 30, 40, 50, 64, 80, 96]).map((dd, i) => ({
            at: { x: eye.x + dir.x * dd + (o.lateral ? (i % 2 ? 1 : -1) * dd * 0.02 : 0), y: eye.y + dir.y * dd + (o.dy ?? 0) * dd, z: eye.z + dir.z * dd },
            size: o.ang ? o.ang * dd : (o.size ?? 0.8), id: o.id,
        }));
        hold(p, pts, o.n ?? 400);
        return pts.map((q) => [vec(q.at), r2(q.size)]);
    },
    /** Can the script spawn a particle d blocks ahead? (player.spawnParticle in a non-ticking chunk) → "ok" or the error */
    ptest(o) {
        const p = P(o), eye = p.getHeadLocation(), dir = p.getViewDirection();
        const out = {};
        for (const dd of o.ds ?? [32, 48, 64, 72, 80, 96, 128]) {
            const at = { x: eye.x + dir.x * dd, y: eye.y + dir.y * dd, z: eye.z + dir.z * dd };
            try { p.spawnParticle(o.id ?? "filmcam:heat_b", at, new MolangVariableMap()); out[dd] = "ok"; } catch (e) { out[dd] = err(e).slice(0, 90); }
            try { out[`${dd}_ticking`] = p.dimension.isChunkLoaded(at); } catch (e) { out[`${dd}_ticking`] = "?"; }
        }
        return out;
    },
    /** Calibration: particles of given sizes at a distance straight ahead, spread sideways 1.5·size apart. */
    cal(o) {
        const p = P(o), eye = p.getHeadLocation(), dir = p.getViewDirection();
        const right = { x: -dir.z, z: dir.x };
        const hl = Math.hypot(right.x, right.z) || 1;
        const sizes = o.sizes ?? [0.25, 0.5, 1];
        const dd = o.d ?? 6;
        let off = -(sizes.reduce((a, b) => a + b, 0) * 1.6) / 2;
        const pts = [];
        for (const s of sizes) {
            off += s * 0.8;
            pts.push({ at: { x: eye.x + dir.x * dd + (right.x / hl) * off, y: eye.y + dir.y * dd, z: eye.z + dir.z * dd + (right.z / hl) * off }, size: s, id: o.id, rgb: o.rgb });
            off += s * 0.8;
        }
        hold(p, pts, o.n ?? 400);
        return pts.map((q) => [vec(q.at), q.size]);
    },
    /**
     * Micro-benchmarks in one tick: rays (n rays of length len along spread directions from the eye), getEntities
     * (radius r, k calls), spawnParticle (k calls, to the player), getAABB (k calls on the nearest mob).
     */
    bench(o) {
        const p = P(o), eye = p.getHeadLocation(), d = p.dimension, res = {};
        const n = o.n ?? 500, len = o.len ?? 30;
        let t0 = Date.now(), hits = 0, throws = 0;
        for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 0.5 - Math.PI * 0.25, b = ((i * 7) % n) / n * 0.3 - 0.15;
            const u = { x: Math.sin(a), y: b, z: -Math.cos(a) };
            const l = Math.hypot(u.x, u.y, u.z); u.x /= l; u.y /= l; u.z /= l;
            try { if (d.getBlockFromRay(eye, u, { maxDistance: castSteps(eye, u, len), includeLiquidBlocks: true, includePassableBlocks: false })) hits++; } catch { throws++; }
        }
        res.rayUs = r2(((Date.now() - t0) * 1000) / n); res.rayHits = hits; res.rayThrows = throws; res.len = len;
        const k = o.k ?? 200;
        for (const r of o.radii ?? [40, 64]) {
            t0 = Date.now(); let cnt = 0;
            for (let i = 0; i < k; i++) cnt = d.getEntities({ location: eye, maxDistance: r, excludeTypes: ["minecraft:item"], closest: 48 }).length;
            res[`ents${r}Us`] = r2(((Date.now() - t0) * 1000) / k); res[`ents${r}N`] = cnt;
        }
        const m = new MolangVariableMap();
        m.setColorRGB("variable.color", { red: 1, green: 0.4, blue: 0 }); m.setFloat("variable.size", 0.01);
        t0 = Date.now();
        for (let i = 0; i < k; i++) { try { p.spawnParticle("filmcam:heat", { x: eye.x, y: eye.y - 50, z: eye.z }, m); } catch { /* */ } }
        res.particleUs = r2(((Date.now() - t0) * 1000) / k);
        const mob = d.getEntities({ location: eye, maxDistance: 64, type: o.type ?? "minecraft:cow", closest: 1 })[0];
        if (mob) { t0 = Date.now(); for (let i = 0; i < k; i++) mob.getAABB(); res.aabbUs = r2(((Date.now() - t0) * 1000) / k); }
        return res;
    },
    /** Which entities of a type the engine query returns within r (and their distances), plus a ray to each. */
    reach(o) {
        const p = P(o), eye = p.getHeadLocation(), d = p.dimension;
        const list = d.getEntities({ location: eye, maxDistance: o.r ?? 200, type: o.type ?? "minecraft:cow" });
        return list.map((e) => {
            const l = e.location, dd = Math.hypot(l.x - eye.x, l.y - eye.y, l.z - eye.z);
            const u = { x: (l.x - eye.x) / dd, y: (l.y + 0.7 - eye.y) / dd, z: (l.z - eye.z) / dd };
            let ray;
            try { const h = d.getBlockFromRay(eye, u, { maxDistance: castSteps(eye, u, dd), includeLiquidBlocks: true }); ray = h ? h.block.typeId : "clear"; } catch (e2) { ray = `throw: ${err(e2).slice(0, 60)}`; }
            let chunk;
            try { chunk = d.isChunkLoaded(l); } catch (e3) { chunk = err(e3).slice(0, 40); }
            return { d: r2(dd), ray, ticking: chunk };
        }).sort((a, b) => a.d - b.d);
    },
    /** A thermal viewer's last emission (positions relative to the eye: distance, size, particle). */
    last(o) {
        const p = P(o), v = TH()?.viewer(p.id), eye = p.getHeadLocation();
        if (!v) return "not a thermal viewer";
        return (v.last ?? []).map((s) => ({ m: r2(Math.hypot(s.x - eye.x, s.y - eye.y, s.z - eye.z)), size: r3(s.size), id: s.id, rgb: s.rgb.map(r2) }));
    },
    /** Entity (sim or mob) visibility check: is entity X a candidate, how is it drawn. */
    held(o) { const it = P(o).getComponent("minecraft:equippable").getEquipment(EquipmentSlot.Mainhand); return it?.typeId ?? null; },
};

system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "filmcam_th:op") return;
    let o;
    try { o = JSON.parse(ev.message); } catch (e) { say({ error: `bad json ${err(e)}` }); return; }
    system.run(() => {
        try {
            const fn = OPS[o.op] ?? globalThis.__thOps?.[o.op];
            if (!fn) { say({ op: o.op, error: "unknown op" }); return; }
            if (!["who", "knob", "flight", "cmd", "time", "sim", "scene", "site", "herd", "thcost", "flyscenario", "unpin", "simremove", "watch", "pins", "spawn"].includes(o.op) && !P(o)) { say({ op: o.op, result: "no player" }); return; }
            const r = fn(o);
            if (r && typeof r.then === "function") r.then((x) => say({ op: o.op, result: x })).catch((e) => say({ op: o.op, error: err(e) }));
            else say({ op: o.op, result: r });
        } catch (e) { say({ op: o.op, error: err(e) }); }
    });
});
world.afterEvents.worldLoad.subscribe(() => console.warn("FILMCAM_TH_LOADED"));
/** Why do pinned mobs vanish? (die / remove events of the probe's mobs, while "watch" is on) */
const WATCH = { on: false, n: 0 };
world.afterEvents.entityDie.subscribe((ev) => {
    if (!WATCH.on || WATCH.n > 40) return;
    try { WATCH.n++; wlog({ die: ev.deadEntity.typeId, cause: String(ev.damageSource?.cause), at: vec(ev.deadEntity.location) }); } catch { /* */ }
});
world.beforeEvents.entityRemove.subscribe((ev) => {
    if (!WATCH.on || WATCH.n > 40) return;
    try { WATCH.n++; wlog({ remove: ev.removedEntity.typeId, at: vec(ev.removedEntity.location), tick: T() }); } catch { /* */ }
});
OPS.watch = (o) => { WATCH.on = !!o.on; WATCH.n = 0; return WATCH; };
globalThis.__thProbe = { OPS, P, playerState, track, giveCamera, setCamMode, spawnPinned, SITE, vfOf, TH };
