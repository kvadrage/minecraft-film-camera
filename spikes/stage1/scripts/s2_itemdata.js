// S2 item data writes and copies (§1, §6 commit, §7 rewind, §10 vanilla frames).
import { world, system, ItemStack, BlockPermutation, Direction, EquipmentSlot } from "@minecraft/server";
import { OPS, dim, err, mustPlayer, vec, tryIt, Y, FLOOR_Y, payload, fnv, sleep, inv, mainhand, fill, spawnSim, sims } from "./s1_core.js";

const HEADER_LEN = 1000, PAY_LEN = 25700, FRAMES = 12;
/** the 24 frame properties of a full camera, deterministic per seed */
export function frameProps(seed, frames = FRAMES) {
    const o = {};
    for (let i = 0; i < frames; i++) {
        o[`filmcam:h${i}`] = JSON.stringify({ v: 1, i, pad: payload(HEADER_LEN - 30, seed * 100 + i) }).slice(0, HEADER_LEN);
        o[`filmcam:f${i}`] = "W1:" + payload(PAY_LEN - 3, seed * 1000 + i);
    }
    return o;
}
/** compare every expected property on an item (or slot) byte-exact */
export function compare(item, expected) {
    if (!item) return { ok: false, why: "no item" };
    const bad = [];
    let bytes = 0;
    for (const [k, v] of Object.entries(expected)) {
        const got = item.getDynamicProperty(k);
        if (got !== v) bad.push({ k, gotLen: typeof got === "string" ? got.length : got, wantLen: v.length, gotHash: typeof got === "string" ? fnv(got) : undefined, want: fnv(v) });
        else bytes += v.length;
    }
    return { ok: bad.length === 0, checked: Object.keys(expected).length, chars: bytes, bad: bad.slice(0, 4), total: tryIt(() => item.getDynamicPropertyTotalByteCount()).v, ids: tryIt(() => item.getDynamicPropertyIds().length).v };
}
const camState = (seed) => ({ "filmcam:cam": JSON.stringify({ v: 1, id: "s2cam" + seed, mode: "plain", film: { roll: "r" + seed, n: 12, cap: 12 } }) });
const LORE = [
    { translate: "filmcam.lore.process", with: ["Full color", "Night view", "2×"] },
    { rawtext: [{ text: "§7" }, { translate: "filmcam.lore.by", with: { rawtext: [{ text: "S2A" }, { text: "12" }] } }] },
    "plain string line",
];

function giveCamera(p, slot = 0, select = true) {
    const it = new ItemStack("filmcam:camera");
    inv(p).setItem(slot, it);
    if (select) p.selectedSlotIndex = slot;
}

Object.assign(OPS, {
    /** 12 × (1 KB + 25.7 KB) through the selected slot: setDynamicProperties + setLore(RawMessage), read back via getItem */
    s2_slot(o) {
        const p = mustPlayer(o.player);
        giveCamera(p, 0, true);
        const slot = mainhand(p);
        const exp = { ...camState(1), ...frameProps(1) };
        const t0 = Date.now();
        const w = tryIt(() => slot.setDynamicProperties(exp));
        const tw = Date.now() - t0;
        const lore = tryIt(() => slot.setLore(LORE));
        const t1 = Date.now();
        const back = inv(p).getItem(0);
        const tr = Date.now() - t1;
        const t2 = Date.now();
        const cmp = compare(back, exp);
        const tc = Date.now() - t2;
        // single-property write cost (a frame commit = h<n> + f<n> + cam)
        const t3 = Date.now();
        const one = tryIt(() => slot.setDynamicProperties({ "filmcam:h0": exp["filmcam:h0"], "filmcam:f0": exp["filmcam:f0"], "filmcam:cam": exp["filmcam:cam"] }));
        const t1f = Date.now() - t3;
        return {
            write: w, writeMs: tw, readCopyMs: tr, compareMs: tc, oneFrameCommitMs: t1f, one,
            compare: cmp, lore, rawLore: tryIt(() => back.getRawLore()).v, lorePlain: tryIt(() => back.getLore()).v,
            slotTotal: tryIt(() => slot.getDynamicPropertyTotalByteCount()).v,
        };
    },

    /** lore limits with RawMessage: 20/21 lines, a long key, a long rendered text */
    s2_lore(o) {
        const p = mustPlayer(o.player);
        giveCamera(p, 1, false);
        const slot = inv(p).getSlot(1);
        const res = {};
        res.lines20 = tryIt(() => slot.setLore(Array.from({ length: 20 }, (_, i) => ({ translate: "filmcam.lore.x", with: [String(i)] }))));
        res.lines21 = tryIt(() => slot.setLore(Array.from({ length: 21 }, (_, i) => ({ translate: "filmcam.lore.x", with: [String(i)] }))));
        res.key60 = tryIt(() => slot.setLore([{ translate: "k".repeat(60) }]));
        res.text51 = tryIt(() => slot.setLore(["t".repeat(51)]));
        res.text50 = tryIt(() => slot.setLore(["t".repeat(50)]));
        res.raw51 = tryIt(() => slot.setLore([{ text: "r".repeat(51) }]));
        res.withLong = tryIt(() => slot.setLore([{ translate: "a", with: ["w".repeat(80)] }]));
        res.back = tryIt(() => inv(p).getItem(1).getRawLore()).v;
        inv(p).setItem(1, undefined);
        return res;
    },

    /** Container.addItem return values: full inventory (non-stackable with data), partial stacks, empty slot */
    s2_additem(o) {
        const p = mustPlayer(o.player);
        const c = inv(p);
        c.clearAll();
        const res = {};
        // 1) one free slot: a film with data goes in
        for (let i = 1; i < 36; i++) c.setItem(i, new ItemStack("minecraft:dirt", 64));
        const film = new ItemStack("filmcam:exposed_film");
        film.setDynamicProperties({ "filmcam:film": JSON.stringify({ v: 1, roll: "add1" }), ...frameProps(7, 2) });
        const r1 = c.addItem(film);
        res.oneFree = { returned: r1 ? { typeId: r1.typeId, amount: r1.amount } : r1, slot0: c.getItem(0)?.typeId, slot0data: compare(c.getItem(0), frameProps(7, 2)).ok, empty: c.emptySlotsCount };
        // 2) full inventory: non-stackable with data
        const film2 = new ItemStack("filmcam:exposed_film");
        film2.setDynamicProperties({ "filmcam:film": JSON.stringify({ v: 1, roll: "add2" }), ...frameProps(8, 2) });
        let r2, t2;
        try { r2 = c.addItem(film2); } catch (e) { t2 = err(e); }
        res.full = {
            threw: t2, returned: r2 ? { typeId: r2.typeId, amount: r2.amount, sameObject: r2 === film2, data: compare(r2, frameProps(8, 2)).ok } : r2,
            originalStillHasData: compare(film2, frameProps(8, 2)).ok, emptyAfter: c.emptySlotsCount,
        };
        // 3) partial stack: 60 paper in slot 0, the rest full → add 10 paper
        c.setItem(0, new ItemStack("minecraft:paper", 60));
        const paper = new ItemStack("minecraft:paper", 10);
        let r3, t3;
        try { r3 = c.addItem(paper); } catch (e) { t3 = err(e); }
        res.partial = { threw: t3, returned: r3 ? { typeId: r3.typeId, amount: r3.amount, sameObject: r3 === paper } : r3, slot0: c.getItem(0)?.amount, originalAmount: paper.amount };
        // 4) empty inventory
        c.clearAll();
        const r4 = c.addItem(new ItemStack("filmcam:camera"));
        res.empty = { returned: r4 ? r4.typeId : r4, firstSlot: c.getItem(0)?.typeId };
        // 5) spawnItem of the leftover keeps the data?
        if (r2) {
            const e = dim().spawnItem(r2, p.location);
            const st = e.getComponent("minecraft:item")?.itemStack;
            res.spawnedLeftover = { ok: compare(st, frameProps(8, 2)).ok };
            e.remove();
        }
        c.clearAll();
        return res;
    },

    /** chest round trip: player → chest (transferItem / moveItem) → read in the chest → back to the player */
    s2_chest(o) {
        const p = mustPlayer(o.player);
        const d = dim();
        const at = { x: o.x ?? 44, y: Y, z: o.z ?? 6 };
        d.setBlockType(at, "minecraft:air");
        d.setBlockType(at, "minecraft:chest");
        const chest = d.getBlock(at).getComponent("minecraft:inventory").container;
        const c = inv(p);
        c.clearAll();
        giveCamera(p, 0, true);
        const exp = { ...camState(2), ...frameProps(2) };
        mainhand(p).setDynamicProperties(exp);
        const res = {};
        res.transfer = tryIt(() => { const r = c.transferItem(0, chest); return r ? r.typeId : r; });
        res.inChest = compare(chest.getItem(0), exp);
        res.moveBack = tryIt(() => chest.moveItem(0, 5, c));
        res.backInPlayer = compare(c.getItem(5), exp);
        res.swap = tryIt(() => c.swapItems(5, 3, chest));
        res.afterSwap = compare(chest.getItem(3), exp);
        // copy by setItem(getItem()) — the copy path the darkroom uses for new items
        res.copySet = tryIt(() => { chest.setItem(10, chest.getItem(3)); return true; });
        res.copy = compare(chest.getItem(10), exp);
        res.cloneHasData = compare(chest.getItem(3)?.clone(), exp).ok;
        return res;
    },

    /** drop the selected camera, read the item entity, then pick it up again */
    async s2_drop(o) {
        const p = mustPlayer(o.player);
        const c = inv(p);
        c.clearAll();
        giveCamera(p, 0, true);
        const exp = { ...camState(3), ...frameProps(3) };
        mainhand(p).setDynamicProperties(exp);
        const res = {};
        const before = new Set(dim().getEntities({ type: "minecraft:item", location: p.location, maxDistance: 10 }).map((e) => e.id));
        res.drop = tryIt(() => p.dropSelectedItem());
        await sleep(5);
        const ents = dim().getEntities({ type: "minecraft:item", location: p.location, maxDistance: 10 }).filter((e) => !before.has(e.id));
        res.entities = ents.length;
        const ent = ents.find((e) => e.getComponent("minecraft:item")?.itemStack?.typeId === "filmcam:camera");
        res.onGround = ent ? compare(ent.getComponent("minecraft:item").itemStack, exp) : "no camera entity";
        res.slot0After = c.getItem(0)?.typeId ?? null;
        // pick up: stand on it (simulated players pick up items like players)
        if (ent) p.teleport(ent.location);
        let picked;
        for (let t = 0; t < 100 && !picked; t += 5) {
            await sleep(5);
            for (let i = 0; i < 36; i++) if (c.getItem(i)?.typeId === "filmcam:camera") { picked = { slot: i, tick: t }; break; }
        }
        res.picked = picked ?? "not picked up within 100 ticks";
        if (picked) res.afterPickup = compare(c.getItem(picked.slot), exp);
        return res;
    },

    /** phase A: a chest with a full camera, an exposed film and a snapshot; world DP with the expected hashes */
    s2_persist_a(o) {
        const d = dim();
        const at = { x: o.x ?? 46, y: Y, z: o.z ?? 6 };
        d.setBlockType(at, "minecraft:air");
        d.setBlockType(at, "minecraft:chest");
        const chest = d.getBlock(at).getComponent("minecraft:inventory").container;
        const cam = new ItemStack("filmcam:camera");
        cam.setDynamicProperties({ ...camState(4), ...frameProps(4) });
        cam.setLore(LORE);
        const film = new ItemStack("filmcam:exposed_film");
        film.setDynamicProperties({ "filmcam:film": "{\"v\":1}", ...frameProps(5, 6) });
        const snap = new ItemStack("filmcam:snapshot_color");
        snap.setDynamicProperties({ "filmcam:snap": "{\"v\":1,\"p\":\"color\"}", "filmcam:px": "W1:" + payload(25697, 99) });
        chest.setItem(0, cam); chest.setItem(1, film); chest.setItem(2, snap);
        world.setDynamicProperty("filmcam_s1:persist", JSON.stringify({ at, tick: system.currentTick }));
        return { at, cam: compare(chest.getItem(0), frameProps(4)).ok, film: compare(chest.getItem(1), frameProps(5, 6)).ok, snap: chest.getItem(2)?.getDynamicProperty("filmcam:px")?.length };
    },
    s2_persist_b() {
        const saved = JSON.parse(String(world.getDynamicProperty("filmcam_s1:persist") ?? "null"));
        if (!saved) return "no phase A";
        const chest = dim().getBlock(saved.at)?.getComponent("minecraft:inventory")?.container;
        if (!chest) return "no chest (chunk not loaded?)";
        return {
            saved, now: system.currentTick,
            cam: compare(chest.getItem(0), { ...camState(4), ...frameProps(4) }),
            camLore: tryIt(() => chest.getItem(0).getRawLore()).v,
            film: compare(chest.getItem(1), frameProps(5, 6)),
            snap: compare(chest.getItem(2), { "filmcam:px": "W1:" + payload(25697, 99) }),
        };
    },

    /** a snapshot through vanilla frame / glow_frame: put it in (useItemInSlotOnBlock), knock it out, break, pick up */
    async s2_vframe(o) {
        const p = mustPlayer(o.player);
        const d = dim();
        const kind = o.kind ?? "minecraft:frame";
        const wall = { x: o.x ?? 50, y: Y + 1, z: o.z ?? 12 };
        const frameAt = { x: wall.x, y: wall.y, z: wall.z - 1 }; // on the north face of the wall
        const res = { kind, phase: o.phase ?? "all" };
        const c = inv(p);
        const exp = { "filmcam:snap": "{\"v\":1,\"p\":\"color\"}", "filmcam:px": "W1:" + payload(25697, 77) };
        const snap = new ItemStack(o.item ?? "filmcam:snapshot_color");
        let before = new Set();
        if (o.phase !== "take") {
        fill(d, { x: wall.x - 1, y: Y, z: wall.z }, { x: wall.x + 1, y: Y + 2, z: wall.z }, "minecraft:stone");
        d.setBlockType(frameAt, "minecraft:air");
        res.place = tryIt(() => {
            const perm = BlockPermutation.resolve(kind, { facing_direction: 2 }); // 2 = north
            d.getBlock(frameAt).setPermutation(perm);
            return d.getBlock(frameAt).permutation.getAllStates();
        });
        c.clearAll();
        snap.setDynamicProperties(exp);
        snap.setLore(["frame test"]);
        c.setItem(0, snap);
        p.selectedSlotIndex = 0;
        p.teleport({ x: frameAt.x + 0.5, y: Y, z: frameAt.z - (o.dist ?? 2) + 0.5 }, { rotation: { x: 20, y: 0 } }); // north of it, facing south
        await sleep(5);
        res.use = tryIt(() => p.useItemInSlotOnBlock(0, frameAt, Direction.North, { x: 0.5, y: 0.5, z: 0.1 }));
        await sleep(10);
        res.slotAfterUse = c.getItem(0) ? { typeId: c.getItem(0).typeId } : null;
        res.frameStates = d.getBlock(frameAt).permutation.getAllStates();
        if (o.phase === "put") return res;
        } else {
            c.clearAll();
            p.teleport({ x: frameAt.x + 0.5, y: Y, z: frameAt.z - (o.dist ?? 3) + 0.5 }, { rotation: { x: 20, y: 0 } });
            await sleep(10);
            res.frameBefore = d.getBlock(frameAt)?.typeId;
        }
        before = new Set(d.getEntities({ type: "minecraft:item", location: frameAt, maxDistance: 6 }).map((e) => e.id));
        // knock it out (a hit on a frame with an item drops the item)
        if (o.attack) {
            res.hit = tryIt(() => p.attack());
            await sleep(10);
        } else {
            res.hit = tryIt(() => p.breakBlock(frameAt, Direction.North));
            await sleep(o.breakTicks ?? 30);
            tryIt(() => p.stopBreakingBlock());
        }
        let ents = d.getEntities({ type: "minecraft:item", location: frameAt, maxDistance: 6 }).filter((e) => !before.has(e.id));
        const invList = () => { const l = []; for (let i = 0; i < 36; i++) { const it = c.getItem(i); if (it) l.push({ i, typeId: it.typeId, dp: it.getDynamicPropertyIds().length }); } return l; };
        res.afterHit = { frame: d.getBlock(frameAt).typeId, states: tryIt(() => d.getBlock(frameAt).permutation.getAllStates()).v, drops: ents.map((e) => e.getComponent("minecraft:item")?.itemStack?.typeId), inv: invList() };
        if (!ents.some((e) => e.getComponent("minecraft:item")?.itemStack?.typeId === snap.typeId)) {
            // not out yet: break the frame block (destroy drops frame + content)
            res.destroy = tryIt(() => d.runCommand(`setblock ${frameAt.x} ${frameAt.y} ${frameAt.z} air destroy`).successCount);
            await sleep(10);
            ents = d.getEntities({ type: "minecraft:item", location: frameAt, maxDistance: 6 }).filter((e) => !before.has(e.id));
            res.afterDestroy = { frame: d.getBlock(frameAt).typeId, drops: ents.map((e) => e.getComponent("minecraft:item")?.itemStack?.typeId), inv: invList() };
        }
        const ent = ents.find((e) => e.getComponent("minecraft:item")?.itemStack?.typeId === snap.typeId);
        res.dropped = ent ? compare(ent.getComponent("minecraft:item").itemStack, exp) : "no snapshot item entity";
        res.droppedLore = ent ? tryIt(() => ent.getComponent("minecraft:item").itemStack.getLore()).v : undefined;
        if (ent) {
            p.teleport(ent.location);
            let picked;
            for (let t = 0; t < 100 && !picked; t += 5) {
                await sleep(5);
                for (let i = 0; i < 36; i++) if (c.getItem(i)?.typeId === snap.typeId) { picked = i; break; }
            }
            res.pickedUp = picked !== undefined ? compare(c.getItem(picked), exp) : "not picked up";
        }
        return res;
    },

    /** dynamic properties on a stackable item with a nameTag / lore (is "stackable" decided by max stack size only?) */
    s2_stackable() {
        const res = {};
        const a = new ItemStack("filmcam:film");
        res.plain = tryIt(() => a.setDynamicProperty("x", "1"));
        const b = new ItemStack("filmcam:film");
        b.nameTag = "named";
        res.named = { stackable: b.isStackable, set: tryIt(() => b.setDynamicProperty("x", "1")) };
        const c = new ItemStack("filmcam:film");
        c.setLore(["l"]);
        res.lore = { stackable: c.isStackable, set: tryIt(() => c.setDynamicProperty("x", "1")) };
        // UTF-8 vs UTF-16 limit on a non-stackable item: PUA (3 bytes UTF-8) and ASCII
        const t = new ItemStack("filmcam:snapshot_bw");
        for (const [k, s] of [["pua10922", "".repeat(10922)], ["pua10923", "".repeat(10923)], ["pua32767", "".repeat(32767)], ["ascii32767", "a".repeat(32767)], ["ascii32768", "a".repeat(32768)]]) {
            res[k] = tryIt(() => { t.setDynamicProperty("k", s); return { back: t.getDynamicProperty("k").length, total: t.getDynamicPropertyTotalByteCount() }; });
        }
        return res;
    },
});
