// SPIKE v0.2 thermal — simulated-player ops (BDS slot-3 test build only: needs @minecraft/server-gametest and the
// Beta APIs world). Registers extra ops into th_probe.js's dispatcher (globalThis.__thOps). Sim names start "th_".
import { world, system, GameMode, ItemStack } from "@minecraft/server";
import * as gt from "@minecraft/server-gametest";
import { __internals as M } from "./main.js";

const OW = () => world.getDimension("overworld");
const r3 = (v) => Math.round(v * 1000) / 1000;
const vec = (v) => ({ x: r3(v.x), y: r3(v.y), z: r3(v.z) });
const sims = new Map();
const sleep = (t) => new Promise((r) => system.runTimeout(r, Math.max(1, t)));
const probe = () => globalThis.__thProbe;
const S = (o) => sims.get(o.name) ?? world.getPlayers().find((p) => p.name === o.name);

globalThis.__thOps = {
    /** Spawn a simulated player at an absolute spot: {"name":"th_a","x":..,"y":..,"z":..,"yaw":0,"pitch":0,"m":"c"} */
    sim(o) {
        const at = { x: o.x + 0.5, y: o.y, z: o.z + 0.5 };
        const sim = gt.spawnSimulatedPlayer({ ...at, dimension: OW() }, o.name, o.m === "c" ? GameMode.Creative : GameMode.Survival);
        sim.teleport(at, { dimension: OW(), rotation: { x: o.pitch ?? 0, y: o.yaw ?? 0 } });
        sims.set(o.name, sim);
        const api = ["fly", "stopFlying", "glide", "jump", "lookAtLocation", "lookAtEntity", "setBodyRotation", "useItemInSlot", "moveRelative", "stopMoving"]
            .filter((k) => typeof sim[k] === "function");
        return { name: o.name, at, api };
    },
    simremove(o) { const s = S(o); if (s) { s.remove(); sims.delete(o.name); return "removed"; } return "none"; },
    /** sim.fly() / stopFlying() */
    simfly(o) { const s = S(o); if (o.stop) s.stopFlying(); else s.fly(); return probe().playerState(s); },
    simlook(o) { const s = S(o); s.lookAtLocation({ x: o.x, y: o.y, z: o.z }); return probe().playerState(s); },
    simtp(o) { const s = S(o); s.teleport({ x: o.x + 0.5, y: o.y, z: o.z + 0.5 }, { rotation: { x: o.pitch ?? 0, y: o.yaw ?? 0 } }); return probe().playerState(s); },
    simstate(o) { return probe().playerState(S(o)); },
    /** inject a Sneak / Jump press (the E2E input seam; sims have no input) */
    simbutton(o) { const s = S(o); M.inject.button(s, o.b ?? "jump"); return probe().playerState(s); },
    simsneaking(o) { const s = S(o); s.isSneaking = !!o.on; return s.isSneaking; },
    /**
     * The creative-flight scenario in one op (async; answers when done):
     *  spawn th_fly in creative at (x, y0 + h, z), fly(), wait `settle` ticks, give a camera + film, raise in `mode`
     *  (FLIGHT as set by the `flight` op) → track drift for `hold` ticks while raised → optional shot → `exit` ("jump" |
     *  "sneak" | "none") → state after.
     */
    async flyscenario(o) {
        const name = o.name ?? "th_fly";
        const p = probe();
        const base = { x: o.x ?? 20, y: o.y ?? -60, z: o.z ?? 20 };
        let sim = S({ name });
        if (!sim) {
            const at = { x: base.x + 0.5, y: base.y + (o.h ?? 6), z: base.z + 0.5 };
            sim = gt.spawnSimulatedPlayer({ ...at, dimension: OW() }, name, GameMode.Creative);
            sims.set(name, sim);
            sim.teleport(at, { dimension: OW(), rotation: { x: o.pitch ?? 10, y: o.yaw ?? 180 } });
            await sleep(4);
        }
        const steps = [];
        if (o.fly !== false) sim.fly();
        await sleep(o.settle ?? 30);
        steps.push({ step: "after fly + settle", ...p.playerState(sim) });
        p.giveCamera(sim, { clear: true, film: o.film !== false });
        await sleep(2);
        p.setCamMode(sim, o.mode ?? "plain", 1);
        await sleep(12); // the location ring: 8 ticks of history
        M.ENGINE.viewfinder.raise(sim, { tick: system.currentTick });
        const raised = M.ENGINE.viewfinder.isRaised(sim);
        steps.push({ step: "raise", raised, ...p.playerState(sim) });
        if (!raised) return { raised, steps };
        const s0 = sim.location;
        const drift = { maxH: 0, maxV: 0, ys: [] };
        for (let k = 0; k < (o.hold ?? 100); k++) {
            await sleep(1);
            const l = sim.location;
            drift.maxH = Math.max(drift.maxH, Math.hypot(l.x - s0.x, l.z - s0.z));
            drift.maxV = Math.max(drift.maxV, Math.abs(l.y - s0.y));
            if (k % 20 === 0) drift.ys.push(r3(l.y - s0.y));
            if (!M.ENGINE.viewfinder.isRaised(sim)) { drift.lowered = k; break; }
        }
        drift.maxH = r3(drift.maxH); drift.maxV = r3(drift.maxV);
        steps.push({ step: "held", drift, ...p.playerState(sim) });
        if (o.shoot) {
            const head = sim.getHeadLocation(), rot = sim.getRotation();
            M.ENGINE.viewfinder.shutter(sim, { tick: system.currentTick });
            let photo = null;
            for (let k = 0; k < 400 && !photo; k += 10) {
                await sleep(10);
                photo = p.OPS.photo();
                if (photo && photo.tick < steps[1].tick) photo = null;
            }
            steps.push({ step: "shot", head: vec(head), rot: { x: r3(rot.x), y: r3(rot.y) }, photo, raisedAfter: M.ENGINE.viewfinder.isRaised(sim) });
        }
        if (o.exit && o.exit !== "none") {
            M.inject.button(sim, o.exit);
            await sleep(3);
            steps.push({ step: `exit ${o.exit}`, raised: M.ENGINE.viewfinder.isRaised(sim), ...p.playerState(sim) });
            await sleep(20);
            steps.push({ step: `exit ${o.exit} +20`, ...p.playerState(sim) });
        }
        return { raised, steps };
    },
    /**
     * Thermal cost on BDS: a viewer sim raised in thermal at (x, y, z) facing yaw, the knobs as set; after `warm` ticks
     * reset the stats, wait `ticks`, read them. (Mobs: place them first with the probe's `scene` / `herd` ops.)
     */
    async thcost(o) {
        const name = o.name ?? "th_view";
        const p = probe();
        let sim = S({ name });
        if (!sim) {
            const at = { x: o.x + 0.5, y: o.y, z: o.z + 0.5 };
            sim = gt.spawnSimulatedPlayer({ ...at, dimension: OW() }, name, GameMode.Creative);
            sims.set(name, sim);
            sim.teleport(at, { dimension: OW(), rotation: { x: o.pitch ?? 0, y: o.yaw ?? 180 } });
            await sleep(14);
            p.giveCamera(sim, { clear: true });
            await sleep(2);
            p.setCamMode(sim, "thermal", o.zoom ?? 1);
            await sleep(2);
            M.ENGINE.viewfinder.raise(sim, { tick: system.currentTick });
            if (!M.ENGINE.viewfinder.isRaised(sim)) return { raised: false, state: p.playerState(sim) };
        }
        await sleep(o.warm ?? 40);
        p.OPS.stats({ name, reset: true });
        await sleep(o.ticks ?? 200);
        return p.OPS.stats({ name });
    },
    /** n cows in a fan in front of (x, z) toward −z between dmin and dmax blocks (pinned), behind walls if wall:true. */
    herd(o) {
        const n = o.n ?? 16, d0 = o.dmin ?? 8, d1 = o.dmax ?? 30, out = [];
        const d = OW();
        for (let i = 0; i < n; i++) {
            const t = n > 1 ? i / (n - 1) : 0;
            const dist = d0 + (d1 - d0) * t;
            const a = (((i * 37) % n) / n - 0.5) * (o.fan ?? 0.9);
            const x = Math.round(o.x + Math.sin(a) * dist), z = Math.round(o.z - Math.cos(a) * dist);
            if (o.wall) {
                const wx = Math.round(o.x + Math.sin(a) * (dist - 2)), wz = Math.round(o.z - Math.cos(a) * (dist - 2));
                d.runCommand(`fill ${wx - 1} ${o.y} ${wz} ${wx + 1} ${o.y + 2} ${wz} stone`);
            }
            out.push(probe().spawnPinned(o.type ?? "minecraft:cow", { x: x + 0.5, y: o.y, z: z + 0.5 }, 0).id);
        }
        return out.length;
    },
};
console.warn("FILMCAM_TH_SIMS loaded");
