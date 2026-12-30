// S12 The cost of item accessors (§2 5-tick slot check, per-tick loop, commit search) and the delivery of
// playerHotbarSelectedSlotChange while a script changes selectedSlotIndex.
// S15 Pinning the hotbar slot (§3 R5 fallback): set selectedSlotIndex back inside playerHotbarSelectedSlotChange —
// does it re-fire, and previousSlotSelected on an 8↔0 wrap. Works on simulated players and on bots.
import { world, system, ItemStack, EquipmentSlot } from "@minecraft/server";
import { OPS, err, sleep, mustPlayer, inv, tryIt } from "./s1_core.js";

const KEY = "filmcam:cam";
const now = () => Date.now();
const camState = (pad = 150) => JSON.stringify({ v: 1, id: "c1a2b3c4d5", roll: "r9f8e7d6", n: 7, cap: 12, mode: "plain", zoom: 1, pad: "x".repeat(pad) });

function timeIt(fn, calls, rounds) {
    const ms = [];
    let sink = 0;
    for (let r = 0; r < rounds; r++) {
        const t0 = now();
        for (let i = 0; i < calls; i++) { const v = fn(); if (v) sink++; }
        ms.push(now() - t0);
    }
    const sorted = [...ms].sort((a, b) => a - b);
    return { msPer1000: Math.round((sorted[Math.floor(rounds / 2)] * 1000) / calls * 100) / 100, min: Math.round((sorted[0] * 1000) / calls * 100) / 100, max: Math.round((sorted[rounds - 1] * 1000) / calls * 100) / 100, sink };
}

// ── slot-change log shared by S12 and S15 ───────────────────────────────────────────────────────────
const SL = { on: false, log: [], pin: undefined, setbacks: 0, maxSetbacks: 6, deferred: false, readCam: true };
world.afterEvents.playerHotbarSelectedSlotChange.subscribe((ev) => {
    if (!SL.on) return;
    const t0 = now();
    let name = "?";
    try { name = ev.player.name; } catch { /* */ }
    const e = { tick: system.currentTick, t: t0, player: name, from: ev.previousSlotSelected, to: ev.newSlotSelected, item: ev.itemStack?.typeId };
    if (SL.readCam && ev.itemStack) { try { const v = ev.itemStack.getDynamicProperty(KEY); e.camLen = typeof v === "string" ? v.length : v; } catch (x) { e.camLen = "ERR " + err(x).slice(0, 50); } }
    e.selNow = tryIt(() => ev.player.selectedSlotIndex).v;
    if (SL.pin !== undefined && SL.pin.player === name && ev.newSlotSelected !== SL.pin.slot && SL.setbacks < SL.maxSetbacks) {
        SL.setbacks++;
        const p = ev.player, slot = SL.pin.slot;
        if (SL.deferred) system.run(() => { const r = tryIt(() => { p.selectedSlotIndex = slot; }); SL.log.push({ setback: "deferred", tick: system.currentTick, to: slot, ok: r.ok, error: r.error, selAfter: tryIt(() => p.selectedSlotIndex).v }); });
        else { const r = tryIt(() => { p.selectedSlotIndex = slot; }); e.setback = { to: slot, ok: r.ok, error: r.error, selAfter: tryIt(() => p.selectedSlotIndex).v }; }
    }
    e.handlerMs = now() - t0;
    SL.log.push(e);
});
const takeLog = (t0tick) => { const out = SL.log.map((e) => ({ ...e, dt: e.tick - t0tick, t: undefined })); SL.log.length = 0; return out; };

function hotbar(p, withCam = true) {
    const c = inv(p);
    c.clearAll();
    const cam = new ItemStack("filmcam:camera");
    if (withCam) cam.setDynamicProperty(KEY, camState());
    c.setItem(0, cam);
    const fill = ["minecraft:dirt", "minecraft:stone", "minecraft:paper", "filmcam:film", "minecraft:stick", "minecraft:glass", "minecraft:torch", "filmcam:camera"];
    fill.forEach((id, i) => c.setItem(i + 1, new ItemStack(id, 1)));
    p.selectedSlotIndex = 0;
}

Object.assign(OPS, {
    /** 1000 calls each (median of `rounds` rounds) with a ≈ 200 B camera, an empty camera, a 26 KB property and no item */
    async s12_cost(o) {
        const p = mustPlayer(o.player);
        const calls0 = o.calls ?? 1000, rounds = o.rounds ?? 7, callsBig = o.callsBig ?? 1000;
        const c = inv(p);
        const eq = p.getComponent("minecraft:equippable");
        const variants = {
            cam200: () => { const it = new ItemStack("filmcam:camera"); it.setDynamicProperty(KEY, camState()); return it; },
            camEmpty: () => new ItemStack("filmcam:camera"),
            cam26k: () => { const it = new ItemStack("filmcam:camera"); it.setDynamicProperty(KEY, camState(26000)); return it; },
            noItem: () => undefined,
        };
        const res = { calls: calls0, callsBig, rounds, unit: "ms per 1000 calls = µs per call (median, min, max of the rounds)" };
        for (const [vName, make] of Object.entries(variants)) {
            c.clearAll();
            c.setItem(0, make());
            p.selectedSlotIndex = 0;
            const camLen = tryIt(() => c.getItem(0)?.getDynamicProperty(KEY)?.length).v;
            const slotEq = eq.getEquipmentSlot(EquipmentSlot.Mainhand);
            const slotInv = c.getSlot(0);
            const cases = {
                "equippable.getEquipment(Mainhand)": () => eq.getEquipment(EquipmentSlot.Mainhand),
                "container.getItem(0)": () => c.getItem(0),
                "getEquipmentSlot(Mainhand).typeId": () => eq.getEquipmentSlot(EquipmentSlot.Mainhand).typeId,
                "getEquipmentSlot(Mainhand).getDynamicProperty": () => eq.getEquipmentSlot(EquipmentSlot.Mainhand).getDynamicProperty(KEY),
                "cached Mainhand slot .typeId": () => slotEq.typeId,
                "cached Mainhand slot .getDynamicProperty": () => slotEq.getDynamicProperty(KEY),
                "cached Mainhand slot .hasItem()": () => slotEq.hasItem(),
                "container.getSlot(0).typeId": () => c.getSlot(0).typeId,
                "cached inv slot .getDynamicProperty": () => slotInv.getDynamicProperty(KEY),
                "getItem(0).getDynamicProperty": () => c.getItem(0)?.getDynamicProperty(KEY),
                "player.getComponent(equippable)": () => p.getComponent("minecraft:equippable"),
                "player.selectedSlotIndex": () => p.selectedSlotIndex + 1,
                "full 5-tick check (getComponent+slot+typeId+DP+JSON.parse)": () => {
                    const s = p.getComponent("minecraft:equippable").getEquipmentSlot(EquipmentSlot.Mainhand);
                    if (!s.hasItem() || s.typeId !== "filmcam:camera") return false;
                    const v = s.getDynamicProperty(KEY);
                    return typeof v === "string" && JSON.parse(v).id === "c1a2b3c4d5";
                },
            };
            const calls = vName === "cam26k" ? callsBig : calls0;
            const out = { camLen, calls };
            for (const [k, fn] of Object.entries(cases)) {
                await sleep(2); // one case per tick or so: no multi-second tick
                const probe = tryIt(fn);
                if (!probe.ok) { out[k] = { threw: probe.error }; continue; }
                out[k] = timeIt(() => { try { return fn(); } catch { return 0; } }, calls, rounds);
            }
            res[vName] = out;
        }
        c.clearAll();
        return res;
    },

    /** delivery of playerHotbarSelectedSlotChange for script changes of selectedSlotIndex */
    async s12_slotevent(o) {
        const p = mustPlayer(o.player);
        hotbar(p, true);
        SL.pin = undefined; SL.readCam = true;
        await sleep(5);
        SL.log.length = 0; SL.on = true;
        const res = {};
        // a) one change per tick 0→1→…→8→0
        {
            const sets = [];
            const t0 = system.currentTick;
            for (const k of [1, 2, 3, 4, 5, 6, 7, 8, 0]) {
                const ts = now();
                p.selectedSlotIndex = k;
                sets.push({ k, dt: system.currentTick - t0, setUs: (now() - ts) * 1000, selRead: p.selectedSlotIndex });
                await sleep(1);
            }
            await sleep(3);
            res.perTick = { sets, events: takeLog(t0) };
        }
        // b) three changes in one tick 0→1→2→3
        {
            const t0 = system.currentTick;
            const t = now();
            p.selectedSlotIndex = 1; p.selectedSlotIndex = 2; p.selectedSlotIndex = 3;
            const setMs = now() - t;
            await sleep(3);
            res.threeInOneTick = { setMs, events: takeLog(t0) };
        }
        // c) set to the slot already selected
        {
            const t0 = system.currentTick;
            p.selectedSlotIndex = 3;
            await sleep(3);
            res.sameSlot = { events: takeLog(t0) };
        }
        // d) 100 sets in one tick alternating 4/5: setter cost and how many events arrive, and their total handler cost
        {
            const t0 = system.currentTick;
            const t = now();
            for (let i = 0; i < 100; i++) p.selectedSlotIndex = i % 2 ? 5 : 4;
            const setMs = now() - t;
            await sleep(3);
            const ev = takeLog(t0);
            res.hundredInOneTick = { setMs, events: ev.length, firstLast: [ev[0], ev[ev.length - 1]], handlerMsTotal: ev.reduce((s, e) => s + (e.handlerMs ?? 0), 0), ticks: [...new Set(ev.map((e) => e.dt))] };
        }
        // e) latency in ms: set at the start of a tick, event time − set time
        {
            const lat = [];
            for (const k of [6, 7, 6, 7, 6]) {
                await sleep(1);
                const ts = now(), t0 = system.currentTick;
                p.selectedSlotIndex = k;
                SL.on = true;
                await sleep(2);
                const ev = SL.log.splice(0);
                lat.push({ k, events: ev.length, dTick: ev[0] ? ev[0].tick - t0 : undefined, ms: ev[0] ? ev[0].t - ts : undefined });
            }
            res.latency = lat;
        }
        SL.on = false;
        return res;
    },

    /** S15: pin a slot; the handler sets it back (synchronously, or deferred with system.run when "deferred":true) */
    async s15_pin(o) {
        const p = mustPlayer(o.player);
        hotbar(p, true);
        SL.readCam = false; SL.deferred = !!o.deferred; SL.maxSetbacks = o.maxSetbacks ?? 6;
        await sleep(5);
        SL.log.length = 0; SL.on = true;
        const res = { deferred: SL.deferred };
        const run = async (label, pin, from, to) => {
            SL.pin = undefined;
            p.selectedSlotIndex = from;
            await sleep(3);
            SL.log.length = 0; SL.setbacks = 0;
            SL.pin = { player: p.name, slot: pin };
            const t0 = system.currentTick;
            p.selectedSlotIndex = to;
            const selRightAfterSet = p.selectedSlotIndex;
            await sleep(6);
            const ev = takeLog(t0);
            res[label] = { pin, from, to, selRightAfterSet, selAfter6: p.selectedSlotIndex, setbacks: SL.setbacks, events: ev };
            SL.pin = undefined;
        };
        await run("pin0_set1", 0, 0, 1);       // a ±1 move away from the pinned slot
        await run("pin0_wrap0to8", 0, 0, 8);   // wheel wrap 0 → 8
        await run("pin8_wrap8to0", 8, 8, 0);   // wheel wrap 8 → 0
        await run("pin4_jump4to7", 4, 4, 7);   // a number key (not ±1)
        SL.on = false;
        return res;
    },
    /** S15 with a bot: pin `slot` for `player` until s15_unpin; the bot changes slots client-side */
    s15_arm(o) {
        SL.log.length = 0; SL.setbacks = 0; SL.readCam = false; SL.deferred = !!o.deferred; SL.maxSetbacks = o.maxSetbacks ?? 20;
        SL.pin = { player: o.player, slot: o.slot ?? 0 };
        SL.on = true;
        return { pin: SL.pin, tick: system.currentTick, sel: tryIt(() => mustPlayer(o.player).selectedSlotIndex).v };
    },
    s15_log(o) {
        const out = SL.log.map((e) => ({ ...e, t: undefined }));
        if (o.clear !== false) SL.log.length = 0;
        if (o.unpin) { SL.pin = undefined; SL.on = false; }
        return { tick: system.currentTick, setbacks: SL.setbacks, sel: tryIt(() => mustPlayer(o.player).selectedSlotIndex).v, log: out };
    },
    s15_hotbar(o) {
        const p = mustPlayer(o.player);
        hotbar(p, o.cam !== false);
        return { sel: p.selectedSlotIndex };
    },
});
