// S11 Script writes and playerInventoryItemChange (§2 exits): which of the add-on's own item writes fire the event,
// with no options and with {ignoreQuantityChange:true}; selected and not-selected slot. One write per step, steps a few
// ticks apart so every event can be attributed to its write.
import { world, system, ItemStack } from "@minecraft/server";
import { OPS, err, sleep, mustPlayer, inv, mainhand, tryIt } from "./s1_core.js";

const KEY = "filmcam:cam";
const S11 = { on: false, log: [], subs: {} };
const camOf = (it) => { if (!it) return undefined; try { return it.getDynamicProperty(KEY) ?? null; } catch (e) { return "ERR " + err(e).slice(0, 60); } };
const loreOf = (it) => { if (!it) return undefined; try { return it.getLore().join("|"); } catch (e) { return "ERR " + err(e).slice(0, 60); } };
function handler(sub) {
    return (ev) => {
        if (!S11.on) return;
        let name = "?";
        try { name = ev.player.name; } catch { /* */ }
        S11.log.push({
            sub, tick: system.currentTick, player: name, slot: ev.slot, inv: ev.inventoryType,
            beforeType: ev.beforeItemStack?.typeId, afterType: ev.itemStack?.typeId,
            beforeAmt: ev.beforeItemStack?.amount, afterAmt: ev.itemStack?.amount,
            beforeCam: camOf(ev.beforeItemStack), afterCam: camOf(ev.itemStack),
            beforeLore: loreOf(ev.beforeItemStack), afterLore: loreOf(ev.itemStack),
        });
    };
}
for (const [sub, opts] of [["plain", undefined], ["ignoreQty", { ignoreQuantityChange: true }]]) {
    try {
        const sig = world.afterEvents.playerInventoryItemChange;
        if (opts) sig.subscribe(handler(sub), opts); else sig.subscribe(handler(sub));
        S11.subs[sub] = "ok";
    } catch (e) { S11.subs[sub] = "threw " + err(e); }
}

function camera(v) {
    const it = new ItemStack("filmcam:camera");
    it.setDynamicProperty(KEY, v);
    return it;
}

Object.assign(OPS, {
    s11_subs: () => S11.subs,
    async s11_writes(o) {
        const p = mustPlayer(o.player);
        const c = inv(p);
        const gap = o.gap ?? 4;
        c.clearAll();
        c.setItem(0, camera(JSON.stringify({ v: 1, id: "sel", w: 0 })));
        c.setItem(3, camera(JSON.stringify({ v: 1, id: "nsel", w: 0 })));
        c.setItem(5, new ItemStack("minecraft:dirt", 1));
        p.selectedSlotIndex = 0;
        await sleep(10);
        S11.log.length = 0;
        S11.on = true;
        const cam = (id, w) => JSON.stringify({ v: 1, id, w, pad: "x".repeat(150) }); // ≈ 200 B like the commit's state
        let w = 0;
        const steps = [
            // selected slot (slot 0, held)
            ["sel  inv.getSlot(0).setDynamicProperty", () => c.getSlot(0).setDynamicProperty(KEY, cam("sel", ++w))],
            ["sel  Mainhand slot.setDynamicProperty", () => mainhand(p).setDynamicProperty(KEY, cam("sel", ++w))],
            ["sel  inv.getSlot(0).setLore", () => c.getSlot(0).setLore([`s11 lore ${++w}`])],
            ["sel  Mainhand slot.setLore", () => mainhand(p).setLore([`s11 lore ${++w}`])],
            ["sel  inv.getSlot(0).setItem(getItem())", () => { const s = c.getSlot(0); s.setItem(s.getItem()); }],
            ["sel  Mainhand slot.setItem(getItem())", () => { const s = mainhand(p); s.setItem(s.getItem()); }],
            ["sel  container.setItem(0, getItem(0))", () => c.setItem(0, c.getItem(0))],
            ["sel  getItem copy + setDynamicProperty + setItem", () => { const it = c.getItem(0); it.setDynamicProperty(KEY, cam("sel", ++w)); c.setItem(0, it); }],
            ["sel  setDynamicProperty(undefined) (delete)", () => c.getSlot(0).setDynamicProperty(KEY, undefined)],
            ["sel  setDynamicProperty \"same\" (a change)", () => c.getSlot(0).setDynamicProperty(KEY, "same")],
            ["sel  setDynamicProperty \"same\" again (no change)", () => c.getSlot(0).setDynamicProperty(KEY, "same")],
            // not selected (slot 3)
            ["nsel inv.getSlot(3).setDynamicProperty", () => c.getSlot(3).setDynamicProperty(KEY, cam("nsel", ++w))],
            ["nsel inv.getSlot(3).setLore", () => c.getSlot(3).setLore([`s11 lore ${++w}`])],
            ["nsel inv.getSlot(3).setItem(getItem())", () => { const s = c.getSlot(3); s.setItem(s.getItem()); }],
            ["nsel container.setItem(3, getItem(3))", () => c.setItem(3, c.getItem(3))],
            // controls: real content changes
            ["ctrl dirt amount 1 → 2 (setItem)", () => c.setItem(5, new ItemStack("minecraft:dirt", 2))],
            ["ctrl dirt amount via slot.amount = 3", () => { c.getSlot(5).amount = 3; }],
            ["ctrl slot 5 dirt → stone", () => c.setItem(5, new ItemStack("minecraft:stone", 1))],
            ["ctrl slot 5 cleared", () => c.setItem(5, undefined)],
            ["ctrl camera replaced by a new camera (slot 0)", () => c.setItem(0, camera(cam("sel2", ++w)))],
        ];
        const out = [];
        for (const [name, fn] of steps) {
            const s0 = name.includes("nsel") ? 3 : name.includes("slot 5") || name.includes("dirt") ? 5 : 0;
            const before = camOf(c.getItem(s0));
            const n0 = S11.log.length;
            const tick = system.currentTick;
            const r = tryIt(fn);
            const sync = S11.log.length - n0; // events delivered inside the call itself
            const after = camOf(c.getItem(s0));
            await sleep(gap);
            const ev = S11.log.slice(n0).map((e) => ({ ...e, dt: e.tick - tick }));
            out.push({
                step: name, tick, ok: r.ok, error: r.error, slot: s0, syncEvents: sync,
                camBefore: typeof before === "string" ? before.slice(0, 40) : before, camAfter: typeof after === "string" ? after.slice(0, 40) : after,
                plain: ev.filter((e) => e.sub === "plain").map(short), ignoreQty: ev.filter((e) => e.sub === "ignoreQty").map(short),
            });
        }
        S11.on = false;
        return { build: o.build, selected: p.selectedSlotIndex, subs: S11.subs, steps: out };
    },
});
const cut = (v) => (typeof v === "string" ? (v.length > 40 ? v.slice(0, 40) + `…(${v.length})` : v) : v);
const short = (e) => ({ dt: e.dt, slot: e.slot, inv: e.inv, type: `${e.beforeType ?? "-"}→${e.afterType ?? "-"}`, amt: `${e.beforeAmt ?? "-"}→${e.afterAmt ?? "-"}`, cam: [cut(e.beforeCam), cut(e.afterCam)], lore: e.beforeLore === e.afterLore ? undefined : [e.beforeLore, e.afterLore] });
