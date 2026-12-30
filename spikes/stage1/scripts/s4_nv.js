// S4 night-vision semantics (§5 nv_policy): duration remaining vs total, foreign potion vs our add, removeEffect,
// effectAdd order/fields, milk, infinite.
import { world, system, ItemStack } from "@minecraft/server";
import { OPS, dim, err, mustPlayer, tryIt, sleep, inv, EVENTS, OURS } from "./s1_core.js";

const read = (p) => {
    const e = p.getEffect("night_vision");
    return e ? { duration: e.duration, amplifier: e.amplifier, typeId: e.typeId, displayName: e.displayName, tick: system.currentTick } : { none: true, tick: system.currentTick };
};
function ours(p, d, amp = 0) {
    OURS.adding = true;
    try { return tryIt(() => { const r = p.addEffect("night_vision", d, { amplifier: amp, showParticles: false }); return r === undefined ? "returned undefined" : { returnedDuration: r.duration }; }); } finally { OURS.adding = false; }
}
function drain() { const out = EVENTS.filter((e) => e.kind.includes("effectAdd")); for (let i = EVENTS.length - 1; i >= 0; i--) if (EVENTS[i].kind.includes("effectAdd")) EVENTS.splice(i, 1); return out; }

async function drink(p, item, ticks = 45) {
    const c = inv(p);
    c.setItem(0, item);
    p.selectedSlotIndex = 0;
    const r = tryIt(() => p.useItemInSlot(0));
    await sleep(ticks);
    tryIt(() => p.stopUsingItem());
    return { use: r, slot0After: c.getItem(0)?.typeId ?? null };
}

Object.assign(OPS, {
    /** remaining or total: add 600, read at +0, +1, +20, +100 */
    async s4_basic(o) {
        const p = mustPlayer(o.player);
        p.removeEffect("night_vision");
        drain();
        const t0 = system.currentTick;
        const add = ours(p, o.d ?? 600);
        const r0 = read(p);
        await sleep(1); const r1 = read(p);
        await sleep(19); const r20 = read(p);
        await sleep(80); const r100 = read(p);
        const zero = tryIt(() => p.addEffect("night_vision", 0));
        const rm = tryIt(() => p.removeEffect("night_vision"));
        const rm2 = tryIt(() => p.removeEffect("night_vision"));
        return { t0, add, r0, r1, r20, r100, zeroDuration: zero, removeEffect: rm, removeAgain: rm2, after: read(p), events: drain() };
    },

    /** a foreign 3600-tick effect (command or potion), then our 600 add, then removeEffect */
    async s4_foreign(o) {
        const p = mustPlayer(o.player);
        p.removeEffect("night_vision");
        drain();
        const res = {};
        if (o.potion) {
            inv(p).clearAll();
            res.give = tryIt(() => dim().runCommand(`give "${p.name}" potion 1 5`).successCount); // data 5 = night vision 3:00
            const c = inv(p);
            let slot = -1;
            for (let i = 0; i < 36; i++) if (c.getItem(i)?.typeId === "minecraft:potion") { slot = i; }
            res.potionSlot = slot;
            if (slot >= 0) {
                if (slot !== 0) c.swapItems(slot, 0, c);
                p.selectedSlotIndex = 0;
                res.use = tryIt(() => p.useItemInSlot(0));
                await sleep(45);
                tryIt(() => p.stopUsingItem());
            }
        } else {
            res.cmd = tryIt(() => dim().runCommand(`effect "${p.name}" night_vision 180 0 true`).successCount);
        }
        await sleep(2);
        res.foreign = read(p);
        res.foreignEvents = drain();
        await sleep(100);
        res.foreign100 = read(p);
        res.oursAdd = ours(p, 600);
        res.afterOurs = read(p);
        await sleep(20);
        res.afterOurs20 = read(p);
        res.oursEvents = drain();
        // a stronger foreign amplifier vs ours
        res.amp1 = tryIt(() => dim().runCommand(`effect "${p.name}" night_vision 30 1 true`).successCount);
        res.afterAmp1 = read(p);
        res.oursAfterAmp1 = ours(p, 600, 0);
        res.afterOursAmp0 = read(p);
        res.remove = tryIt(() => p.removeEffect("night_vision"));
        res.afterRemove = read(p);
        res.events = drain();
        return res;
    },

    /** milk mid-view: ours active → drink a milk bucket → effect gone, no event */
    async s4_milk(o) {
        const p = mustPlayer(o.player);
        p.removeEffect("night_vision");
        drain();
        const res = { add: ours(p, 600), before: read(p) };
        res.drink = await drink(p, new ItemStack("minecraft:milk_bucket"), 45);
        res.after = read(p);
        res.events = drain();
        res.slot0 = inv(p).getItem(0)?.typeId ?? null;
        return res;
    },

    /** infinite effect: what duration reads, and whether our addEffect(600) shortens it */
    async s4_infinite(o) {
        const p = mustPlayer(o.player);
        p.removeEffect("night_vision");
        drain();
        const res = {};
        res.cmd = tryIt(() => dim().runCommand(`effect "${p.name}" night_vision infinite 0 true`).successCount);
        await sleep(2);
        res.inf = read(p);
        res.oursAdd = ours(p, 600);
        res.afterOurs = read(p);
        res.events = drain();
        p.removeEffect("night_vision");
        return res;
    },

    /** is beforeEvents.effectAdd raised synchronously inside our addEffect call? does a refresh fire again? */
    async s4_order(o) {
        const p = mustPlayer(o.player);
        p.removeEffect("night_vision");
        drain();
        const t = system.currentTick;
        ours(p, 600);
        const syncSeen = EVENTS.filter((e) => e.kind === "before.effectAdd").length;
        await sleep(2);
        ours(p, 600); // refresh of a present effect
        await sleep(2);
        ours(p, 300); // shorter add while 596 left
        const shorter = read(p);
        await sleep(2);
        p.removeEffect("night_vision");
        return { t, beforeEventsSeenSynchronously: syncSeen, shorterAddResult: shorter, events: drain() };
    },
});

Object.assign(OPS, {
    /** ours first, then foreign adds on top: longer (replaces? events?), shorter (ignored? events?) */
    async s4_overlay(o) {
        const p = mustPlayer(o.player);
        p.removeEffect("night_vision");
        drain();
        const res = { ours: ours(p, 600) };
        await sleep(2);
        res.e0 = drain();
        res.longer = tryIt(() => dim().runCommand(`effect "${p.name}" night_vision 180 0 true`).successCount);
        await sleep(2);
        res.afterLonger = read(p); res.e1 = drain();
        res.shorter = tryIt(() => dim().runCommand(`effect "${p.name}" night_vision 10 0 true`).successCount);
        await sleep(2);
        res.afterShorter = read(p); res.e2 = drain();
        p.removeEffect("night_vision");
        res.ours2 = ours(p, 600);
        await sleep(2);
        drain();
        res.weakerLonger = tryIt(() => dim().runCommand(`effect "${p.name}" night_vision 180 0 true`).successCount);
        await sleep(1);
        res.afterWeakerLonger = read(p); res.e3 = drain();
        p.removeEffect("night_vision");
        return res;
    },
});
