// Stage-0 spike for Film Camera — throwaway, never part of the shipped pack (docs/DESIGN.md, "Этап 0").
// Loaded into the E2E test build by spikes/stage0/run.sh (needs @minecraft/server-gametest for simulated players).
// Ops: console `scriptevent filmcam_spike:op {"id":N,"op":"…",…}` → log line `FILMCAM_SPIKE {"id":N,…}`
// (spikes/stage0/op.sh sends one op and prints its answer). Big answers are split into FILMCAM_SPIKE_PART lines.
import { world, system, ItemStack, GameMode } from "@minecraft/server";
import * as gt from "@minecraft/server-gametest";

const say = (obj) => console.warn(`FILMCAM_SPIKE ${JSON.stringify(obj)}`);
const dim = () => world.getDimension("overworld");
const r2 = (v) => Math.round(v * 100) / 100;
const err = (e) => String(e && e.message ? e.message : e).slice(0, 300);
const sims = new Map();

/** Split a long string into log lines (BDS truncates very long console lines). */
function sayParts(id, key, text, size = 3000) {
    const n = Math.ceil(text.length / size);
    for (let i = 0; i < n; i++) console.warn(`FILMCAM_SPIKE_PART ${JSON.stringify({ id, key, i, n, s: text.slice(i * size, (i + 1) * size) })}`);
}

function protoNames(o) {
    const out = new Set();
    for (let p = Object.getPrototypeOf(o); p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
        for (const k of Object.getOwnPropertyNames(p)) if (k !== "constructor") out.add(k);
    }
    return [...out].sort();
}

const player = (name) => sims.get(name) ?? world.getPlayers({ name })[0];

// ── ops ─────────────────────────────────────────────────────────────────────────────────────────────
const OPS = {
    /** Which methods exist at runtime for the pinned module version (typings can lag or lead). */
    api(o) {
        const d = dim();
        const p = player(o.player) ?? world.getPlayers()[0];
        const res = {
            dimension: protoNames(d).filter((k) => /ray|light|weather|particle|entit|sound|block/i.test(k)),
            world: protoNames(world).filter((k) => /time|moon|weather|dynamic|day/i.test(k)),
            itemStack: protoNames(new ItemStack("minecraft:diamond_sword")).filter((k) => /dynamic|lore|name/i.test(k)),
        };
        if (p) {
            res.player = protoNames(p).filter((k) => /particle|effect|sound|velocity|sprint|ground|fly|glid|swim|water|fall|climb|sleep|riding|view|head|input|camera|screen|aabb|fire|property/i.test(k));
            res.camera = protoNames(p.camera);
            res.screen = protoNames(p.onScreenDisplay);
        }
        return res;
    },

    /** A simulated player (Member) at x,y,z looking yaw/pitch. */
    sim(o) {
        const s = gt.spawnSimulatedPlayer({ x: o.x + 0.5, y: o.y, z: o.z + 0.5, dimension: dim() }, o.name, GameMode.Survival);
        s.teleport({ x: o.x + 0.5, y: o.y, z: o.z + 0.5 }, { dimension: dim(), rotation: { x: o.pitch ?? 0, y: o.yaw ?? 0 } });
        sims.set(o.name, s);
        return { name: s.name, id: s.id };
    },

    look(o) {
        const p = player(o.player);
        p.teleport(o.at ?? p.location, { dimension: dim(), rotation: { x: o.pitch ?? 0, y: o.yaw ?? 0 } });
        return { head: vec(p.getHeadLocation()), view: vec(p.getViewDirection()), rot: p.getRotation() };
    },

    /** Run commands as a player (script-run: no rights or cheats needed). */
    cmd(o) {
        const p = player(o.player);
        return o.cmds.map((c) => {
            try {
                const r = p.runCommand(c);
                return { c, ok: true, success: r.successCount };
            } catch (e) {
                return { c, ok: false, error: err(e) };
            }
        });
    },

    /** Place a row of blocks and read their map colours. */
    mapcolors(o) {
        const d = dim();
        const out = {};
        o.types.forEach((t, i) => {
            const loc = { x: o.x + i, y: o.y, z: o.z };
            try {
                d.setBlockType(loc, t);
                const b = d.getBlock(loc);
                const c = b.getComponent("minecraft:map_color");
                out[t] = c ? { color: rgba(c.color), tinted: rgba(c.tintedColor), tint: c.tintMethod } : "no component";
            } catch (e) {
                out[t] = "error: " + err(e);
            }
        });
        return out;
    },

    /** Effects API on a player. */
    effects(o) {
        const p = player(o.player);
        const res = {};
        try {
            p.addEffect("night_vision", o.duration ?? 600, { amplifier: 0, showParticles: false });
            const e = p.getEffect("night_vision");
            res.after_add = e ? { duration: e.duration, amplifier: e.amplifier, typeId: e.typeId } : null;
        } catch (e) { res.add = err(e); }
        res.has_removeEffect = typeof p.removeEffect;
        try { if (typeof p.removeEffect === "function") { res.removed = p.removeEffect("night_vision"); res.after_remove = !!p.getEffect("night_vision"); } } catch (e) { res.remove = err(e); }
        return res;
    },

    /** Movement state readings. */
    move(o) {
        const p = player(o.player);
        const v = p.getVelocity();
        return {
            velocity: vec(v), isSprinting: p.isSprinting, isOnGround: p.isOnGround, isFlying: p.isFlying,
            isGliding: p.isGliding, isSwimming: p.isSwimming, isInWater: p.isInWater, isFalling: p.isFalling,
            isClimbing: p.isClimbing, isSleeping: p.isSleeping, isSneaking: p.isSneaking,
            riding: !!p.getComponent("minecraft:riding"),
        };
    },

    /** Item dynamic properties: size limits, stackable items, survival in a chest. */
    itemprops(o) {
        const res = { sizes: {}, stackable: null, multi: null, chest: null };
        for (const n of o.sizes ?? [1000, 10000, 32767, 32768, 65536, 200000]) {
            const it = new ItemStack("minecraft:diamond_sword");
            try {
                it.setDynamicProperty("p", "x".repeat(n));
                res.sizes[n] = "ok, read " + (it.getDynamicProperty("p") ?? "").length + ", total " + it.getDynamicPropertyTotalByteCount();
            } catch (e) { res.sizes[n] = "error: " + err(e); }
        }
        try {
            const paper = new ItemStack("minecraft:paper", 1);
            paper.setDynamicProperty("p", "abc");
            res.stackable = "ok: " + paper.getDynamicProperty("p");
        } catch (e) { res.stackable = "error: " + err(e); }
        // many properties on one item
        const it = new ItemStack("minecraft:diamond_sword");
        let k = 0;
        try {
            for (; k < (o.multiCount ?? 40); k++) it.setDynamicProperty("f" + k, "y".repeat(o.multiSize ?? 30000));
            res.multi = `ok ${k} x ${o.multiSize ?? 30000}, total ${it.getDynamicPropertyTotalByteCount()}`;
        } catch (e) { res.multi = `error at ${k}: ` + err(e); }
        // into a chest and back
        try {
            const d = dim();
            const loc = { x: o.x, y: o.y, z: o.z };
            d.setBlockType(loc, "minecraft:chest");
            const cont = d.getBlock(loc).getComponent("minecraft:inventory").container;
            const one = new ItemStack("minecraft:diamond_sword");
            one.setDynamicProperty("photo", "z".repeat(20000));
            one.setDynamicProperty("meta", JSON.stringify({ v: 1, frames: 12 }));
            cont.setItem(0, one);
            const back = cont.getItem(0);
            res.chest = { photo: (back.getDynamicProperty("photo") ?? "").length, meta: back.getDynamicProperty("meta") };
        } catch (e) { res.chest = "error: " + err(e); }
        return res;
    },

    /** Read back the chest written by itemprops (after a restart). */
    chestread(o) {
        const cont = dim().getBlock({ x: o.x, y: o.y, z: o.z })?.getComponent("minecraft:inventory")?.container;
        if (!cont) return "no chest (chunk not loaded?)";
        const it = cont.getItem(0);
        return it ? { typeId: it.typeId, photo: (it.getDynamicProperty("photo") ?? "").length, meta: it.getDynamicProperty("meta") } : "empty";
    },

    /** Build a little test scene for photos: ground blocks, pillars, a pond, lava, trees, wool wall, mobs. */
    scene(o) {
        const d = dim();
        const { x, y, z } = o; // y = floor level (grass)
        const fill = (a, b, t) => {
            for (let i = Math.min(a.x, b.x); i <= Math.max(a.x, b.x); i++)
                for (let j = Math.min(a.y, b.y); j <= Math.max(a.y, b.y); j++)
                    for (let k = Math.min(a.z, b.z); k <= Math.max(a.z, b.z); k++) d.setBlockType({ x: i, y: j, z: k }, t);
        };
        fill({ x: x + 6, y: y, z: z - 6 }, { x: x + 11, y: y, z: z - 2 }, "minecraft:water");
        fill({ x: x + 6, y: y, z: z + 3 }, { x: x + 8, y: y, z: z + 5 }, "minecraft:lava");
        fill({ x: x + 14, y: y + 1, z: z - 8 }, { x: x + 14, y: y + 6, z: z + 8 }, "minecraft:white_wool");
        const wools = ["red", "orange", "yellow", "lime", "light_blue", "blue", "purple", "magenta", "black"];
        wools.forEach((c, i) => fill({ x: x + 13, y: y + 2, z: z - 8 + i * 2 }, { x: x + 13, y: y + 3, z: z - 7 + i * 2 }, `minecraft:${c}_wool`));
        // a tree
        fill({ x: x + 10, y: y + 1, z: z + 7 }, { x: x + 10, y: y + 4, z: z + 7 }, "minecraft:oak_log");
        fill({ x: x + 9, y: y + 4, z: z + 6 }, { x: x + 11, y: y + 6, z: z + 8 }, "minecraft:oak_leaves");
        // stone and sand pads, a glass box, torches
        fill({ x: x + 3, y: y, z: z - 8 }, { x: x + 5, y: y, z: z - 6 }, "minecraft:stone");
        fill({ x: x + 3, y: y, z: z + 6 }, { x: x + 5, y: y, z: z + 8 }, "minecraft:sand");
        fill({ x: x + 4, y: y + 1, z: z }, { x: x + 4, y: y + 2, z: z }, "minecraft:glass");
        d.setBlockType({ x: x + 12, y: y + 1, z: z - 1 }, "minecraft:torch");
        d.setBlockType({ x: x + 12, y: y + 1, z: z + 1 }, "minecraft:campfire");
        const mobs = o.mobs ?? [["minecraft:cow", 7, -1], ["minecraft:pig", 8, 2], ["minecraft:sheep", 9, 0], ["minecraft:villager_v2", 11, -3], ["minecraft:armor_stand", 5, 3]];
        const spawned = [];
        for (const [t, dx, dz] of mobs) {
            try { const e = d.spawnEntity(t, { x: x + dx + 0.5, y: y + 1, z: z + dz + 0.5 }); spawned.push(e.typeId); } catch (e) { spawned.push(t + ": " + err(e)); }
        }
        return { spawned };
    },

    /** Timing of getBlockFromRay batches + behaviour far away. */
    rays(o) {
        const p = player(o.player);
        const d = dim();
        const head = p.getHeadLocation();
        const res = { batches: [] };
        for (const [n, dist] of o.batches ?? [[200, 32], [500, 64], [1000, 64], [2000, 64], [500, 128]]) {
            let hits = 0, misses = 0, errors = 0;
            const t0 = Date.now();
            for (let i = 0; i < n; i++) {
                const a = (i / n) * Math.PI * 0.5 - Math.PI * 0.25;
                const dir = { x: Math.sin(a), y: -0.15 + (i % 7) * 0.04, z: Math.cos(a) };
                try {
                    const h = d.getBlockFromRay(head, dir, { maxDistance: dist, includeLiquidBlocks: true, includePassableBlocks: true });
                    h ? hits++ : misses++;
                } catch (e) { errors++; if (!res.firstError) res.firstError = err(e); }
            }
            res.batches.push({ n, dist, ms: Date.now() - t0, hits, misses, errors });
        }
        // far probes straight ahead at increasing distances (beyond simulation distance)
        res.far = [];
        for (const dist of o.far ?? [48, 64, 80, 96, 128, 192, 256]) {
            const from = { x: head.x, y: head.y, z: head.z };
            const target = { x: head.x + (o.farDir?.x ?? 1) * dist, y: o.farY ?? -61, z: head.z + (o.farDir?.z ?? 0) * dist };
            let blk;
            try { blk = d.getBlock(target); } catch (e) { blk = "error: " + err(e); }
            const dir = norm(sub(target, from));
            let hit;
            try { const h = d.getBlockFromRay(from, dir, { maxDistance: dist + 4 }); hit = h ? { type: h.block.typeId, at: vec(h.block.location) } : null; } catch (e) { hit = "error: " + err(e); }
            res.far.push({ dist, getBlock: typeof blk === "string" ? blk : blk ? blk.typeId : undefined, ray: hit });
        }
        return res;
    },

    /** A real photo: rays through a w×h grid with a given vertical fov; returns the pixels as hex. */
    photo(o, id) {
        const p = player(o.player);
        const d = dim();
        const w = o.w ?? 48, h = o.h ?? 27, fov = o.fov ?? 70, maxD = o.max ?? 64;
        const eye = p.getHeadLocation();
        const rot = p.getRotation();
        const t0 = Date.now();
        const ents = d.getEntities({ location: eye, maxDistance: maxD }).filter((e) => e.id !== p.id).map(entBox);
        const yaw = (rot.y * Math.PI) / 180, pitch = (rot.x * Math.PI) / 180;
        // camera basis (Bedrock: yaw 0 = +Z (south), yaw 90 = -X (west); pitch > 0 looks down)
        const fwd = { x: -Math.sin(yaw) * Math.cos(pitch), y: -Math.sin(pitch), z: Math.cos(yaw) * Math.cos(pitch) };
        const right = norm({ x: -Math.cos(yaw), y: 0, z: -Math.sin(yaw) });
        const up = cross(right, fwd);
        const th = Math.tan((fov * Math.PI) / 360), aspect = w / h;
        const sky = skyColor(world.getTimeOfDay());
        const px = [];
        let rayErrors = 0, missCount = 0;
        const counts = {};
        for (let j = 0; j < h; j++) {
            for (let i = 0; i < w; i++) {
                const sx = ((i + 0.5) / w * 2 - 1) * th * aspect;
                const sy = (1 - (j + 0.5) / h * 2) * th;
                const dir = norm({ x: fwd.x + right.x * sx + up.x * sy, y: fwd.y + right.y * sx + up.y * sy, z: fwd.z + right.z * sx + up.z * sy });
                let color = sky, dist = Infinity;
                try {
                    const hit = d.getBlockFromRay(eye, dir, { maxDistance: maxD, includeLiquidBlocks: true, includePassableBlocks: o.passable ?? false });
                    if (hit) {
                        const b = hit.block;
                        const loc = { x: b.location.x + hit.faceLocation.x, y: b.location.y + hit.faceLocation.y, z: b.location.z + hit.faceLocation.z };
                        dist = len(sub(loc, eye));
                        const mc = b.getComponent("minecraft:map_color");
                        const c = mc ? mc.tintedColor : { red: 1, green: 0, blue: 1 };
                        const shade = { Up: 1, Down: 0.55, North: 0.8, South: 0.8, East: 0.65, West: 0.65 }[hit.face] ?? 0.8;
                        color = [c.red * 255 * shade, c.green * 255 * shade, c.blue * 255 * shade];
                        counts[b.typeId] = (counts[b.typeId] ?? 0) + 1;
                    } else missCount++;
                } catch (e) { rayErrors++; }
                for (const e of ents) {
                    const t = rayBox(eye, dir, e.min, e.max);
                    if (t !== null && t < dist) { dist = t; color = e.color; counts[e.type] = (counts[e.type] ?? 0) + 1; }
                }
                if (dist !== Infinity && o.fog !== false) { const f = Math.min(1, Math.max(0, (dist - maxD * 0.55) / (maxD * 0.45))); color = mix(color, sky, f); }
                px.push(color.map((v) => Math.max(0, Math.min(255, Math.round(v)))));
            }
        }
        const ms = Date.now() - t0;
        const hex = px.map((c) => c.map((v) => v.toString(16).padStart(2, "0")).join("")).join("");
        sayParts(id, "photo", hex);
        return { w, h, fov, max: maxD, ms, rays: w * h, missCount, rayErrors, entities: ents.map((e) => e.type), counts, eye: vec(eye), rot };
    },

    /** Particles for one player (existence/no-throw only; visuals need the real client). */
    particle(o) {
        const p = player(o.player);
        try { p.spawnParticle(o.effect ?? "minecraft:basic_flame_particle", o.at ?? p.location); return "ok"; } catch (e) { return "error: " + err(e); }
    },

    cleanup() {
        for (const s of sims.values()) { try { s.remove(); } catch { /* gone */ } }
        sims.clear();
        return "ok";
    },
};

// ── helpers ─────────────────────────────────────────────────────────────────────────────────────────
function vec(v) { return v ? { x: r2(v.x), y: r2(v.y), z: r2(v.z) } : v; }
function rgba(c) { return c ? [r2(c.red), r2(c.green), r2(c.blue), r2(c.alpha)] : c; }
function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }; }
function len(a) { return Math.hypot(a.x, a.y, a.z); }
function norm(a) { const l = len(a) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; }
function cross(a, b) { return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }; }
function mix(a, b, t) { return [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t); }
function skyColor(t) {
    // ticks: 0 = sunrise+, 6000 noon, 12000 sunset, 18000 midnight
    const day = [120, 168, 255], night = [10, 12, 30];
    const k = t < 12000 ? 1 : t < 13000 ? 1 - (t - 12000) / 1000 : t < 23000 ? 0 : (t - 23000) / 1000;
    return mix(night, day, k);
}
const MOB = {
    "minecraft:cow": [[0.9, 1.4], [70, 50, 40]], "minecraft:pig": [[0.9, 0.9], [240, 160, 160]],
    "minecraft:sheep": [[0.9, 1.3], [235, 235, 235]], "minecraft:villager_v2": [[0.6, 1.9], [150, 100, 70]],
    "minecraft:armor_stand": [[0.5, 1.975], [170, 140, 100]], "minecraft:player": [[0.6, 1.8], [60, 90, 160]],
    "minecraft:zombie": [[0.6, 1.9], [60, 120, 70]], "minecraft:creeper": [[0.6, 1.7], [80, 170, 70]],
};
function entBox(e) {
    const [[w, h], color] = MOB[e.typeId] ?? [[0.6, 1.8], [200, 60, 200]];
    const l = e.location;
    return { type: e.typeId, color, min: { x: l.x - w / 2, y: l.y, z: l.z - w / 2 }, max: { x: l.x + w / 2, y: l.y + h, z: l.z + w / 2 } };
}
function rayBox(o, d, mn, mx) {
    let t0 = 0, t1 = Infinity;
    for (const a of ["x", "y", "z"]) {
        if (Math.abs(d[a]) < 1e-9) { if (o[a] < mn[a] || o[a] > mx[a]) return null; continue; }
        let ta = (mn[a] - o[a]) / d[a], tb = (mx[a] - o[a]) / d[a];
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
        if (t0 > t1) return null;
    }
    return t0;
}

system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "filmcam_spike:op") return;
    let o;
    try { o = JSON.parse(ev.message); } catch (e) { say({ error: "bad json: " + err(e) }); return; }
    const f = OPS[o.op];
    if (!f) { say({ id: o.id, error: "unknown op " + o.op }); return; }
    system.run(() => {
        try { say({ id: o.id, op: o.op, result: f(o, o.id) }); } catch (e) { say({ id: o.id, op: o.op, error: err(e) }); }
    });
});

world.afterEvents.worldLoad.subscribe(() => console.warn("FILMCAM_SPIKE_LOADED"));
