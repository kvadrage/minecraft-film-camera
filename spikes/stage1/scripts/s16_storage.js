// S16 Storage paths and what the roll sweep can see (docs/v0.1-SPEC.md §16 S16; §7 sightings and copies, §10 vanilla
// frames, §18 risks 21 and 23). Simulated players on BDS 1.26.66.1; what needs a real client is in bot/s16_bots.mjs.
// Test items stand in for the real ones (spike pack ids, max_stack_size 1): a snapshot (filmcam:snap 1,000 B +
// filmcam:pic "P1:…" 6,000 B), an exposed film (filmcam:film 250 B) and a camera holding frames (filmcam:cam 200 B), each
// with RawMessage lore. After every path the item is compared byte for byte: the set of property ids, every value
// (exact string equality; UTF-8 length + FNV hash on a mismatch), getRawLore, getLore, nameTag, typeId and amount.
// The trio of one path carries its own roll id (tag + seed), so items of different paths never pass for each other.
// Scenes: x 64…127, z 44…63 of the flat world for block-only paths; paths that need redstone or ticking item entities run
// inside the E2E ticking area (x 0…95, z 0…31): chunks a simulated player has just entered may not tick yet (FINDINGS S16).
// Ops (all through filmcam_s1:op, see README; an op parameter must not be called "id": op.sh puts the op id there):
//   s16_items, s16_vis, s16_itemvis, s16_entvis, s16_shulker {mode: break|destroy}, s16_shulker_write, s16_bundle {bundle,
//   setItem}, s16_ender {player, replace, script, keep}, s16_hopper {variant: script|entities}, s16_dropper {variant:
//   pickup|chest, dx, dz, how}, s16_death {run, dx, dz}, s16_clone, s16_structure, s16_scan_cost {calls}, s16_entity_cost
//   {n, calls}, s16_cursor {player, tag, seed}, s16_pot {target: pot|shelf, block, kind, face, faceLocation, states, breakIt,
//   run}, s16_open_sim {list, wait, barrelFacing}, s16_open_log {clear}, s16_open_scene, s16_anvil_scene, s16_give {player,
//   tag, slots}, s16_check {player, tag, where: inv|cursor|ender|block|near, at, r, expectName}, s16_near {at, r},
//   s16_armorstand, s16_cleanup.
import { world, system, ItemStack, BlockPermutation, Direction, GameMode, StructureSaveMode, EquipmentSlot } from "@minecraft/server";
import { OPS, dim, err, mustPlayer, vec, tryIt, r2, Y, FLOOR_Y, payload, fnv, utf8len, sleep, inv, spawnSim, sims } from "./s1_core.js";

const BASE = { x: 64, z: 48 };
const at = (dx, dz, dy = 0) => ({ x: BASE.x + dx, y: Y + dy, z: BASE.z + dz });
const mid = (l) => ({ x: l.x + 0.5, y: l.y + 0.5, z: l.z + 0.5 });
const key = (l) => `${Math.floor(l.x)},${Math.floor(l.y)},${Math.floor(l.z)}`;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const nameOf = (e) => { try { return e?.typeId === "minecraft:player" ? e.name : e?.typeId; } catch { return "?"; } };
const IDS = { snap: "filmcam:snapshot_color", film: "filmcam:exposed_film", cam: "filmcam:camera" };
const KINDS = ["snap", "film", "cam"];
const kindOf = (typeId) => KINDS.find((k) => IDS[k] === typeId);
const OURS = new Set(Object.values(IDS));

// ── the test trio ───────────────────────────────────────────────────────────────────────────────────────────────────
function padJson(obj, target, seed) {
    const base = utf8len(JSON.stringify({ ...obj, pad: "" }));
    return JSON.stringify({ ...obj, pad: payload(Math.max(0, target - base), seed) });
}
const DATA = new Map();
/** the expected data of one path's trio: properties, lore, and the lore as the engine reads it back right after setLore */
export function trio(tag, seed = 1) {
    const k = `${tag}|${seed}`;
    let d = DATA.get(k);
    if (d) return d;
    const roll = `r${tag}${seed}`.slice(0, 14);
    const props = {
        snap: {
            "filmcam:snap": padJson({ v: 1, roll, fr: 3, p: "color", dev: { day: 12, t: 240000 }, h: { v: 1, w: 80, h: 60, by: "S16A", t: 123456, dim: "overworld", biome: "plains", mode: "plain", zoom: 1, top: ["minecraft:grass_block", "minecraft:oak_log"], mobs: ["minecraft:cow"] } }, 1000, seed * 7 + 1),
            "filmcam:pic": "P1:" + payload(5997, seed * 31 + tag.length * 101 + 3),
        },
        film: { "filmcam:film": padJson({ v: 1, roll, cap: 12, shot: 12, by: "S16A", byId: "-4294967291", t0: 1200, t1: 2400, fr: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], m: "pppnnnttpp22" }, 250, seed * 11 + 5) },
        cam: { "filmcam:cam": padJson({ v: 1, id: `c${tag}${seed}`, mode: "plain", zoom: 1, film: { roll, n: 7, cap: 12, m: "pppnnnt" } }, 200, seed * 13 + 7) },
    };
    const lore = {
        snap: [{ translate: "filmcam.lore.process", with: ["Full color"] }, { rawtext: [{ text: "§7" }, { translate: "filmcam.lore.by", with: { rawtext: [{ text: "S16A" }, { text: "12" }] } }] }, `S16 ${tag} ${seed}`],
        film: [{ translate: "filmcam.lore.frames", with: ["12"] }, `S16 ${tag} ${seed}`],
        cam: [{ translate: "filmcam.lore.film", with: ["7", "12"] }, `S16 ${tag} ${seed}`],
    };
    d = { tag, seed, roll, props, lore, ref: {} };
    DATA.set(k, d);
    for (const kind of KINDS) {
        const it = build(d, kind);
        d.ref[kind] = { raw: JSON.stringify(it.getRawLore()), plain: JSON.stringify(it.getLore()) };
    }
    return d;
}
function build(d, kind) {
    const it = new ItemStack(IDS[kind], 1);
    it.setDynamicProperties(d.props[kind]);
    it.setLore(d.lore[kind]);
    return it;
}
const make = (tag, seed, kind) => build(trio(tag, seed), kind);
const makeAll = (tag, seed = 1) => KINDS.map((k) => make(tag, seed, k));

/** byte-for-byte comparison of one item with the expected data (exact string equality per property) */
function check(item, d, kind, { expectName } = {}) {
    if (!item) return { ok: false, why: "missing" };
    const diffs = [];
    if (item.typeId !== IDS[kind]) diffs.push({ typeId: item.typeId });
    if (item.amount !== 1) diffs.push({ amount: item.amount });
    const want = d.props[kind];
    const ids = (tryIt(() => item.getDynamicPropertyIds()).v ?? []).slice().sort();
    const wantIds = Object.keys(want).sort();
    if (JSON.stringify(ids) !== JSON.stringify(wantIds)) diffs.push({ ids, wantIds });
    let bytes = 0;
    for (const [k, v] of Object.entries(want)) {
        const got = tryIt(() => item.getDynamicProperty(k)).v;
        if (got === v) bytes += utf8len(v);
        else diffs.push({ k, gotLen: typeof got === "string" ? utf8len(got) : String(got), wantLen: utf8len(v), gotHash: typeof got === "string" ? fnv(got) : undefined, wantHash: fnv(v) });
    }
    const raw = tryIt(() => JSON.stringify(item.getRawLore()));
    if (raw.v !== d.ref[kind].raw) diffs.push({ rawLore: String(raw.v ?? raw.error).slice(0, 240) });
    const plain = tryIt(() => JSON.stringify(item.getLore()));
    if (plain.v !== d.ref[kind].plain) diffs.push({ lore: String(plain.v ?? plain.error).slice(0, 240) });
    const nt = tryIt(() => item.nameTag).v;
    if ((nt ?? "") !== (expectName ?? "")) diffs.push({ nameTag: nt ?? null, expected: expectName ?? null });
    return { ok: diffs.length === 0, bytes, ...(diffs.length ? { diffs: diffs.slice(0, 6) } : {}) };
}
/** find the trio of `d` among {where, item} entries; per kind the first passing candidate, else the first one's diffs */
function findTrio(entries, d, opts = {}) {
    const out = { all: true, n: entries.length };
    for (const kind of KINDS) {
        const cands = entries.filter((e) => e.item?.typeId === IDS[kind]);
        let best;
        for (const c of cands) {
            const r = check(c.item, d, kind, opts);
            if (r.ok) { best = { where: c.where, ...r }; break; }
            best ??= { where: c.where, ...r };
        }
        out[kind] = best ?? { ok: false, why: "missing" };
        if (!out[kind].ok) out.all = false;
    }
    out.bytes = KINDS.reduce((s, k) => s + (out[k].bytes ?? 0), 0);
    return out;
}
const fromContainer = (c, label) => {
    const l = [];
    if (!c) return l;
    for (let i = 0; i < c.size; i++) { const it = tryIt(() => c.getItem(i)).v; if (it) l.push({ where: `${label}[${i}]`, item: it }); }
    return l;
};
const blockContainer = (l) => tryIt(() => dim().getBlock(l)?.getComponent("minecraft:inventory")?.container).v;
const itemContainer = (it) => tryIt(() => it?.getComponent("minecraft:inventory")?.container).v;
/** the contents of an item's ItemInventoryComponent, read while the ItemStack is still referenced */
function itemEntries(it, label) {
    if (!it) return { error: "no item" };
    const comp = tryIt(() => it.getComponent("minecraft:inventory"));
    if (!comp.ok) return { error: "getComponent throws: " + comp.error };
    if (!comp.v) return { error: "no ItemInventoryComponent" };
    const c = tryIt(() => comp.v.container);
    if (!c.ok || !c.v) return { error: "container: " + (c.error ?? "undefined") };
    const size = tryIt(() => c.v.size);
    if (!size.ok) return { error: `size throws: ${size.error} (isValid ${tryIt(() => c.v.isValid).v})` };
    const l = [];
    for (let i = 0; i < size.v; i++) {
        const x = tryIt(() => c.v.getItem(i));
        if (!x.ok) return { error: "getItem throws: " + x.error };
        if (x.v) l.push({ where: `${label}[${i}]`, item: x.v });
    }
    return { entries: l, size: size.v, holder: it.typeId };
}
const trioIn = (r, d, opts) => (r.error ? { all: false, error: r.error } : findTrio(r.entries, d, opts));
const entItem = (e) => tryIt(() => e.getComponent("minecraft:item")?.itemStack).v;
const itemsNear = (l, r = 4, exclude) => dim().getEntities({ type: "minecraft:item", location: mid(l), maxDistance: r }).filter((e) => !exclude?.has(e.id));
const fromEntities = (ents) => ents.map((e) => ({ where: `entity@${key(e.location)}`, item: entItem(e) })).filter((x) => x.item);
const invEntries = (p) => fromContainer(inv(p), "inv");
const rulesOf = (c) => { const r = tryIt(() => c.containerRules).v; return r ? { allowed: r.allowedItems, banned: r.bannedItems, nested: r.allowNestedStorageItems, weightLimit: r.weightLimit } : r; };
const describe = (c) => (c ? { size: c.size, empty: c.emptySlotsCount, weight: tryIt(() => c.weight).v, rules: rulesOf(c) } : c);
const summary = (entries) => entries.map((e) => `${e.where}:${e.item.typeId.replace("minecraft:", "")}${tryIt(() => e.item.getDynamicPropertyIds().length).v ? "+dp" : ""}`);

function clearScene(a, b) {
    const d = dim();
    const r = tryIt(() => d.runCommand(`fill ${a.x} ${a.y} ${a.z} ${b.x} ${b.y} ${b.z} air`).successCount);
    const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 };
    for (const e of d.getEntities({ type: "minecraft:item", location: c, maxDistance: Math.max(b.x - a.x, b.z - a.z) + 6 })) tryIt(() => e.remove());
    return r;
}
async function simAt(name, dx, dz, yaw = 0, pitch = 20) {
    let p = sims.get(name);
    const l = at(dx, dz);
    if (!p || !tryIt(() => p.isValid).v) {
        // a sim left over from before a /reload is a plain Player for this module: remove it first
        let removed = 0;
        for (const q of world.getPlayers()) if ((q.name === name || q.name.startsWith(name + "(")) && tryIt(() => q.remove()).ok) removed++;
        if (removed) await sleep(3);
        p = spawnSim(name, l.x, l.z, { yaw, pitch });
    }
    else p.teleport(mid({ ...l, y: Y - 0.5 }), { dimension: dim(), rotation: { x: pitch, y: yaw } });
    tryIt(() => p.setGameMode(GameMode.Survival));
    const corners = [l, { ...l, x: l.x - 10, z: l.z - 10 }, { ...l, x: l.x + 10, z: l.z + 10 }, { ...l, x: l.x - 10, z: l.z + 10 }, { ...l, x: l.x + 10, z: l.z - 10 }];
    let t = 0;
    for (; t < 200 && !corners.every((c) => tryIt(() => dim().isChunkLoaded(c)).v); t += 2) await sleep(2);
    await sleep(t ? 10 : 4);
    return p;
}
async function pickUp(p, find, strays, ticks = 120) {
    for (let t = 0; t < ticks; t += 5) {
        const slot = find();
        if (slot !== undefined) return { slot, ticks: t };
        const s = strays();
        if (s.length) p.teleport(s[0].location);
        await sleep(5);
    }
    return { slot: find(), ticks };
}
const slotOf = (p, test) => { const c = inv(p); for (let i = 0; i < c.size; i++) { const it = c.getItem(i); if (it && test(it)) return i; } return undefined; };

// ── container-open sightings (bots and sims): blockContainerOpened/Closed, entityContainer…, interact events ─────────
const OPENLOG = [];
const olog = (o) => { OPENLOG.push({ tick: system.currentTick, ...o }); if (OPENLOG.length > 300) OPENLOG.shift(); };
function scanBlock(block, label) {
    const c = tryIt(() => block?.getComponent("minecraft:inventory")?.container);
    if (!c.ok) return { label, error: c.error };
    if (!c.v) return { label, container: "none" };
    const e = fromContainer(c.v, "b");
    return { label, n: e.length, items: summary(e) };
}
const SIGS = [];
function sig(signal, name, fn) {
    if (!signal) { SIGS.push(`${name}: absent`); return; }
    const r = tryIt(() => signal.subscribe(fn));
    SIGS.push(`${name}: ${r.ok ? "subscribed" : "throws " + r.error}`);
}
sig(world.afterEvents.blockContainerOpened, "after.blockContainerOpened", (ev) => {
    const b = ev.block, l = { ...b.location };
    olog({ ev: "blockContainerOpened", block: b.typeId, at: key(l), source: nameOf(ev.openSource?.entity), same: scanBlock(b, "same tick") });
    system.runTimeout(() => olog({ ev: "scan+1 after opened", at: key(l), ...scanBlock(dim().getBlock(l), "+1") }), 1);
});
sig(world.afterEvents.blockContainerClosed, "after.blockContainerClosed", (ev) => olog({ ev: "blockContainerClosed", block: ev.block.typeId, at: key(ev.block.location), source: nameOf(ev.closeSource?.entity), same: scanBlock(ev.block, "same tick") }));
sig(world.afterEvents.entityContainerOpened, "after.entityContainerOpened", (ev) => olog({ ev: "entityContainerOpened", entity: nameOf(ev.entity), source: nameOf(ev.openSource?.entity) }));
sig(world.afterEvents.entityContainerClosed, "after.entityContainerClosed", (ev) => olog({ ev: "entityContainerClosed", entity: nameOf(ev.entity), source: nameOf(ev.closeSource?.entity) }));
sig(world.beforeEvents.playerInteractWithBlock, "before.playerInteractWithBlock", (ev) => olog({ ev: "before.interactBlock", player: nameOf(ev.player), block: ev.block.typeId, at: key(ev.block.location), first: ev.isFirstEvent, item: ev.itemStack?.typeId }));
sig(world.afterEvents.playerInteractWithBlock, "after.playerInteractWithBlock", (ev) => {
    const b = ev.block, l = { ...b.location };
    olog({ ev: "after.interactBlock", player: nameOf(ev.player), block: b.typeId, at: key(l), first: ev.isFirstEvent, item: ev.itemStack?.typeId, before: ev.beforeItemStack?.typeId });
    system.runTimeout(() => olog({ ev: "scan+1 after interact", at: key(l), ...scanBlock(dim().getBlock(l), "+1") }), 1);
});
sig(world.afterEvents.playerInteractWithEntity, "after.playerInteractWithEntity", (ev) => olog({ ev: "after.interactEntity", player: nameOf(ev.player), target: nameOf(ev.target), item: ev.itemStack?.typeId, before: ev.beforeItemStack?.typeId }));

const timeIt = (fn, calls, rounds = 7) => {
    const per = [];
    let sink = 0;
    for (let r = 0; r < rounds; r++) {
        const t0 = Date.now();
        for (let i = 0; i < calls; i++) sink += fn() ? 1 : 0;
        per.push(((Date.now() - t0) * 1000) / calls);
    }
    per.sort((a, b) => a - b);
    return { us: r2(per[Math.floor(rounds / 2)]), min: r2(per[0]), max: r2(per[rounds - 1]), sink };
};

Object.assign(OPS, {
    /** the trio itself: sizes, lore as read back, a self-check, copies */
    s16_items() {
        const d = trio("items", 1);
        const res = { roll: d.roll, signals: SIGS, kinds: {} };
        for (const kind of KINDS) {
            const it = make("items", 1, kind);
            res.kinds[kind] = {
                typeId: IDS[kind], props: Object.fromEntries(Object.entries(d.props[kind]).map(([k, v]) => [k, utf8len(v)])),
                totalByteCount: tryIt(() => it.getDynamicPropertyTotalByteCount()).v, stackable: it.isStackable, maxAmount: it.maxAmount,
                rawLore: d.ref[kind].raw.slice(0, 300), lore: d.ref[kind].plain.slice(0, 300),
                self: check(it, d, kind), clone: check(it.clone(), d, kind),
                components: tryIt(() => it.getComponents().map((c) => c.typeId)).v,
                keepOnDeath: tryIt(() => it.keepOnDeath).v, lockMode: tryIt(() => it.lockMode).v,
            };
        }
        return res;
    },

    /** placed blocks: does the block have an inventory component, and does a written trio read back byte-exact? */
    async s16_vis(o) {
        await simAt("S16A", 0, -3);
        await simAt("S16A", 20, -3);
        const blocks = o.blocks ?? ["minecraft:chest", "minecraft:trapped_chest", "minecraft:barrel", "minecraft:white_shulker_box", "minecraft:undyed_shulker_box",
            "minecraft:ender_chest", "minecraft:copper_chest", "minecraft:decorated_pot", "minecraft:oak_shelf", "minecraft:hopper", "minecraft:dropper", "minecraft:dispenser",
            "minecraft:crafter", "minecraft:chiseled_bookshelf", "minecraft:furnace", "minecraft:brewing_stand", "minecraft:lectern", "minecraft:jukebox", "minecraft:flower_pot", "minecraft:frame"];
        clearScene(at(-1, -1), at(blocks.length * 2 + 1, 2, 3));
        const d = trio("vis", 1);
        const out = [];
        for (let i = 0; i < blocks.length; i++) {
            const l = at(i * 2, 0);
            const r = { id: blocks[i].replace("minecraft:", "") };
            const pl = tryIt(() => { dim().setBlockType(l, blocks[i]); return dim().getBlock(l).typeId; });
            if (!pl.ok || pl.v !== blocks[i]) r.place = pl.v ?? pl.error;
            const b = dim().getBlock(l);
            const comp = tryIt(() => b.getComponent("minecraft:inventory"));
            r.component = comp.ok ? (comp.v ? "yes" : "undefined") : "throws: " + comp.error;
            if (comp.v) {
                const c = tryIt(() => comp.v.container);
                r.container = c.ok ? (c.v ? describe(c.v) : "undefined") : "throws: " + c.error;
                if (c.v) {
                    const items = makeAll("vis", 1);
                    r.write = items.map((it, k) => { if (k >= c.v.size) return "no slot"; const w = tryIt(() => c.v.setItem(k, it)); return w.ok ? "ok" : w.error; });
                    r.read = findTrio(fromContainer(blockContainer(l), "block"), d);
                    if (r.read.all) r.read = { all: true, bytes: r.read.bytes };
                }
            }
            out.push(r);
        }
        return out;
    },

    /** entity containers (chest minecart, chest boat): the entity's inventory component and a byte-exact trio */
    async s16_entvis() {
        const p = await simAt("S16A", -40, -24);   // (24, 24): inside the e2e ticking area
        const d = trio("evis", 1);
        const out = [];
        for (const [i, id] of ["minecraft:chest_minecart", "minecraft:chest_boat", "minecraft:hopper_minecart"].entries()) {
            const l = { x: 21 + i * 3 + 0.5, y: Y, z: 27.5 };
            for (const e of dim().getEntities({ location: l, maxDistance: 1.5 })) if (e.typeId !== "minecraft:player") tryIt(() => e.remove());
            const r = { id };
            const e = tryIt(() => dim().spawnEntity(id, l));
            if (!e.ok) { r.spawn = e.error; out.push(r); continue; }
            const c = tryIt(() => e.v.getComponent("minecraft:inventory")?.container);
            r.container = c.ok ? describe(c.v) : "throws: " + c.error;
            if (c.v) {
                r.write = makeAll("evis").map((it, k) => tryIt(() => c.v.setItem(k, it)).ok);
                r.read = findTrio(fromContainer(e.v.getComponent("minecraft:inventory").container, "entity"), d);
                if (r.read.all) r.read = { all: true, bytes: r.read.bytes };
            }
            tryIt(() => e.v.remove());
            out.push(r);
        }
        void p;
        return out;
    },

    /** item stacks of storage blocks: ItemInventoryComponent on the item, and does a written trio read back? */
    s16_itemvis(o) {
        const ids = o.ids ?? ["minecraft:white_shulker_box", "minecraft:undyed_shulker_box", "minecraft:bundle", "minecraft:red_bundle", "minecraft:chest", "minecraft:barrel",
            "minecraft:ender_chest", "minecraft:decorated_pot", "minecraft:oak_shelf", "minecraft:hopper", "filmcam:camera"];
        const d = trio("ivis", 1);
        return ids.map((id) => {
            const it = new ItemStack(id, 1);
            const r = { id: id.replace("minecraft:", ""), components: tryIt(() => it.getComponents().map((c) => c.typeId)).v };
            const comp = tryIt(() => it.getComponent("minecraft:inventory"));
            r.inventory = comp.ok ? (comp.v ? "yes" : "undefined") : "throws: " + comp.error;
            if (comp.v) {
                const c = tryIt(() => comp.v.container);
                r.container = c.ok ? describe(c.v) : "throws: " + c.error;
                if (c.v) {
                    r.add = makeAll("ivis", 1).map((x) => { const a = tryIt(() => c.v.addItem(x)); return a.ok ? (a.v ? "leftover " + a.v.typeId : "added") : "throws: " + a.error; });
                    r.read = findTrio(fromContainer(c.v, "item"), d);
                    if (r.read.all) r.read = { all: true, bytes: r.read.bytes };
                }
            }
            return r;
        });
    },

    /** shulker box: filled, broken (sim breakBlock with a pickaxe | /setblock destroy), the ITEM read as an entity, picked
     * up, read in the inventory and in a chest, placed again by the sim and read as a block */
    async s16_shulker(o) {
        const mode = o.mode ?? "break";
        const tag = "sh" + mode.slice(0, 2), seed = 1, d = trio(tag, seed);
        const p = await simAt("S16A", 4, 4);
        clearScene(at(0, 4), at(9, 12, 3));
        const S = at(4, 7), Q = at(4, 10), K = at(7, 10);
        const res = { mode, roll: d.roll };
        res.place = tryIt(() => { dim().setBlockType(S, "minecraft:white_shulker_box"); return dim().getBlock(S).typeId; }).v;
        const c = blockContainer(S);
        res.size = c?.size;
        makeAll(tag, seed).forEach((it, i) => c.setItem(i, it));
        res.placed = findTrio(fromContainer(blockContainer(S), "placed"), d);
        const before = new Set(itemsNear(S, 8).map((e) => e.id));
        const t0 = system.currentTick;
        if (mode === "break") {
            inv(p).clearAll();
            inv(p).setItem(8, new ItemStack("minecraft:diamond_pickaxe", 1));
            p.selectedSlotIndex = 8;
            p.teleport({ x: S.x + 0.5, y: Y, z: S.z - 1.5 }, { dimension: dim(), rotation: { x: 35, y: 0 } });
            await sleep(3);
            res.breakCall = tryIt(() => p.breakBlock(S, Direction.North));
            for (let t = 0; t < 160 && dim().getBlock(S)?.typeId !== "minecraft:air"; t += 2) await sleep(2);
            tryIt(() => p.stopBreakingBlock());
        } else {
            res.cmd = tryIt(() => dim().runCommand(`setblock ${S.x} ${S.y} ${S.z} air destroy`).successCount).v;
        }
        res.ticksToBreak = system.currentTick - t0;
        res.blockAfter = dim().getBlock(S)?.typeId;
        await sleep(4);
        const ents = itemsNear(S, 8, before);
        res.drops = ents.map((e) => entItem(e)?.typeId);
        const boxEnt = ents.find((e) => entItem(e)?.typeId?.endsWith("shulker_box"));
        if (!boxEnt) return { ...res, error: "no shulker box item entity" };
        const boxItem = entItem(boxEnt);
        res.entityItem = { typeId: boxItem.typeId, components: tryIt(() => boxItem.getComponents().map((x) => x.typeId)).v, dpIds: tryIt(() => boxItem.getDynamicPropertyIds()).v, lore: tryIt(() => boxItem.getLore()).v };
        const ec = itemContainer(boxItem);
        res.entityItemContents = ec ? { ...describe(ec), trio: findTrio(fromContainer(ec, "entityItem"), d) } : "no ItemInventoryComponent";
        inv(p).clearAll();
        p.teleport(boxEnt.location);
        const pk = await pickUp(p, () => slotOf(p, (it) => it.typeId.endsWith("shulker_box")), () => itemsNear(S, 8, before).filter((e) => entItem(e)?.typeId?.endsWith("shulker_box")));
        res.pickup = pk;
        if (pk.slot === undefined) return { ...res, error: "not picked up" };
        let slot = pk.slot;
        const held = inv(p).getItem(slot);
        res.inventoryItem = { components: tryIt(() => held.getComponents().map((x) => x.typeId)).v };
        const hc = itemContainer(held);
        res.inventoryItemContents = hc ? { ...describe(hc), trio: findTrio(fromContainer(hc, "invItem"), d) } : "no ItemInventoryComponent";
        // a copy of the box item inside a chest: can a chest scan see into it?
        dim().setBlockType(K, "minecraft:chest");
        blockContainer(K).setItem(0, held);
        const kc = itemContainer(blockContainer(K).getItem(0));
        res.inChestItemContents = kc ? { trio: findTrio(fromContainer(kc, "chestItem"), d) } : "no ItemInventoryComponent";
        dim().setBlockType(K, "minecraft:air");
        // place it again
        if (slot > 8) { inv(p).swapItems(slot, 0, inv(p)); slot = 0; }
        p.selectedSlotIndex = slot;
        p.teleport({ x: Q.x + 0.5, y: Y, z: Q.z - 2.5 }, { dimension: dim(), rotation: { x: 40, y: 0 } });
        await sleep(3);
        res.use = tryIt(() => p.useItemInSlotOnBlock(slot, { x: Q.x, y: FLOOR_Y, z: Q.z }, Direction.Up, { x: 0.5, y: 1, z: 0.5 }));
        await sleep(5);
        res.placedAgain = dim().getBlock(Q)?.typeId;
        res.slotAfterPlace = inv(p).getItem(slot)?.typeId ?? null;
        res.final = findTrio(fromContainer(blockContainer(Q), "replaced"), d);
        return res;
    },

    /** a script-built shulker box ITEM: write the trio through its ItemInventoryComponent, give it, place it, read it */
    async s16_shulker_write() {
        const tag = "shw", d = trio(tag, 1);
        const p = await simAt("S16A", 4, 4);
        clearScene(at(0, 4), at(9, 12, 3));
        const box = new ItemStack("minecraft:white_shulker_box", 1);
        const c = itemContainer(box);
        if (!c) return { error: "no ItemInventoryComponent on a new shulker box item" };
        const res = { container: describe(c) };
        res.write = makeAll(tag, 1).map((it, i) => tryIt(() => c.setItem(i, it)).ok);
        res.onObject = findTrio(fromContainer(c, "obj"), d);
        inv(p).clearAll();
        inv(p).setItem(0, box);
        p.selectedSlotIndex = 0;
        res.inInventory = trioIn(itemEntries(inv(p).getItem(0), "inv"), d);
        const Q = at(4, 10);
        p.teleport({ x: Q.x + 0.5, y: Y, z: Q.z - 2.5 }, { dimension: dim(), rotation: { x: 40, y: 0 } });
        await sleep(3);
        res.use = tryIt(() => p.useItemInSlotOnBlock(0, { x: Q.x, y: FLOOR_Y, z: Q.z }, Direction.Up, { x: 0.5, y: 1, z: 0.5 }));
        await sleep(5);
        res.placed = dim().getBlock(Q)?.typeId;
        res.final = findTrio(fromContainer(blockContainer(Q), "placed"), d);
        return res;
    },

    /** bundle: the trio through ItemInventoryComponent, into a player's inventory, a copy write, dropped + picked up, in a chest */
    async s16_bundle(o) {
        const id = o.bundle ?? "minecraft:bundle";
        const tag = "bun" + (o.bundle ? "c" : "") + (o.setItem ? "s" : ""), seed = 1, d = trio(tag, seed);
        const p = await simAt("S16A", 14, 6);
        clearScene(at(12, 4), at(18, 12, 3));
        const res = { id };
        const b = new ItemStack(id, 1);
        res.components = tryIt(() => b.getComponents().map((x) => x.typeId)).v;
        const c = itemContainer(b);
        if (!c) return { ...res, error: "no ItemInventoryComponent" };
        res.container = describe(c);
        res.add = makeAll(tag, seed).map((it) => { const r = tryIt(() => c.addItem(it)); return r.ok ? (r.v ? "leftover " + r.v.typeId : "added") : "throws: " + r.error; });
        if (o.setItem) res.set = makeAll(tag, seed).map((it, i) => { const r = tryIt(() => c.setItem(i, it)); return r.ok ? "ok" : "throws: " + r.error; });
        res.afterAdd = { empty: c.emptySlotsCount, weight: tryIt(() => c.weight).v, items: summary(fromContainer(c, "b")) };
        res.onObject = findTrio(fromContainer(c, "obj"), d);
        inv(p).clearAll();
        inv(p).setItem(0, b);
        p.selectedSlotIndex = 0;
        await sleep(2);
        res.inInventory = trioIn(itemEntries(inv(p).getItem(0), "inv"), d);
        res.writeThroughCopy = tryIt(() => {
            const copy = inv(p).getItem(0);
            const cc = copy.getComponent("minecraft:inventory").container;
            const w = tryIt(() => cc.setItem(cc.size - 1, new ItemStack("minecraft:dirt", 1)));
            const again = itemEntries(inv(p).getItem(0), "again");
            return { write: w.ok ? "ok" : w.error, copySees: summary(fromContainer(cc, "copy")), inventorySees: again.error ?? summary(again.entries) };
        });
        const before = new Set(itemsNear(at(14, 6), 8).map((e) => e.id));
        res.drop = tryIt(() => p.dropSelectedItem());
        await sleep(6);
        const be = itemsNear(at(14, 6), 10, before).find((e) => entItem(e)?.typeId === id);
        res.entity = be ? trioIn(itemEntries(entItem(be), "entity"), d) : "no bundle item entity";
        if (be) {
            p.teleport(be.location);
            const pk = await pickUp(p, () => slotOf(p, (it) => it.typeId === id), () => itemsNear(at(14, 6), 10, before).filter((e) => entItem(e)?.typeId === id));
            res.pickup = pk;
            if (pk.slot !== undefined) {
                res.afterPickup = trioIn(itemEntries(inv(p).getItem(pk.slot), "picked"), d);
                const K = at(16, 10);
                dim().setBlockType(K, "minecraft:chest");
                blockContainer(K).setItem(0, inv(p).getItem(pk.slot));
                res.inChest = trioIn(itemEntries(blockContainer(K).getItem(0), "chestBundle"), d);
                dim().setBlockType(K, "minecraft:air");
            }
        }
        return res;
    },

    /** ender chest: block component, player components, /replaceitem slot.enderchest and the hasitem selector */
    async s16_ender(o) {
        const p = o.player ? mustPlayer(o.player) : await simAt("S16A", 22, 5);
        clearScene(at(20, 4), at(24, 10, 3));
        const E = at(22, 8);
        dim().setBlockType(E, "minecraft:ender_chest");
        const res = { player: p.name };
        const comp = tryIt(() => dim().getBlock(E).getComponent("minecraft:inventory"));
        res.blockComponent = comp.ok ? (comp.v ? { container: describe(tryIt(() => comp.v.container).v) } : "undefined") : "throws: " + comp.error;
        res.playerComponents = tryIt(() => p.getComponents().map((c) => c.typeId)).v;
        res.probe = Object.fromEntries(["minecraft:ender_inventory", "minecraft:ender_chest", "minecraft:enderchest", "minecraft:inventory_ender", "ender_inventory", "minecraft:ender_container"]
            .map((id) => { const r = tryIt(() => p.getComponent(id)); return [id, r.ok ? (r.v ? "yes" : "undefined") : "throws"]; }));
        const sel = (id) => `@a[name=${p.name},hasitem={item=${id},location=slot.enderchest}]`;
        const n = (cmd) => { const r = tryIt(() => dim().runCommand(cmd).successCount); return r.ok ? r.v : "throws: " + r.error.slice(0, 120); };
        res.hasitemBefore = { film: n(`testfor ${sel(IDS.film)}`), snap: n(`testfor ${sel(IDS.snap)}`) };
        const ecomp = tryIt(() => p.getComponent("minecraft:ender_inventory"));
        const ec = tryIt(() => ecomp.v?.container).v;
        res.enderInventory = ecomp.ok ? (ecomp.v ? describe(ec) : "undefined") : "throws: " + ecomp.error;
        res.enderBefore = ec ? summary(fromContainer(ec, "ender")) : undefined;
        if (o.replace !== false) {
            res.replaceitem = n(`replaceitem entity ${p.name} slot.enderchest 0 ${IDS.snap} 1`);
            res.hasitemAfterReplace = { snap: n(`testfor ${sel(IDS.snap)}`), film: n(`testfor ${sel(IDS.film)}`) };
            res.enderAfterReplace = ec ? summary(fromContainer(ec, "ender")) : undefined;
            res.clean = n(`replaceitem entity ${p.name} slot.enderchest 0 air`);
            res.hasitemAfterClean = { snap: n(`testfor ${sel(IDS.snap)}`) };
        }
        if (ec && o.script !== false) {
            const de = trio("endsc", 1);
            res.scriptWrite = makeAll("endsc").map((it, i) => tryIt(() => ec.setItem(20 + i, it)).ok);
            res.scriptTrio = findTrio(fromContainer(ec, "ender"), de);
            res.hasitemAfterScript = { film: n(`testfor ${sel(IDS.film)}`), cam: n(`testfor ${sel(IDS.cam)}`) };
            res.viaFreshComponent = findTrio(fromContainer(p.getComponent("minecraft:ender_inventory").container, "ender2"), de).all;
            if (o.keep !== true) for (let i = 20; i < 23; i++) ec.setItem(i, undefined);
            res.enderAfter = summary(fromContainer(ec, "ender"));
        }
        res.getPlayersQuery = tryIt(() => dim().getPlayers({ name: p.name }).length).v;
        return res;
    },

    /** hopper → chest: the trio set into a hopper by script, or dropped on top of it as item entities */
    async s16_hopper(o) {
        const variant = o.variant ?? "script";
        const tag = "hop" + variant[0], seed = 1, d = trio(tag, seed);
        await simAt("S16A", 28, 4);
        clearScene(at(26, 4), at(31, 10, 4));
        const C = at(28, 8), H = at(28, 8, 1);
        dim().setBlockType(C, "minecraft:chest");
        dim().getBlock(H).setPermutation(BlockPermutation.resolve("minecraft:hopper", { facing_direction: 0 }));
        const res = { variant, hopper: dim().getBlock(H).permutation.getAllStates() };
        const t0 = system.currentTick;
        if (variant === "script") { const hc = blockContainer(H); makeAll(tag, seed).forEach((it, i) => hc.setItem(i, it)); }
        else makeAll(tag, seed).forEach((it, i) => dim().spawnItem(it, { x: H.x + 0.3 + i * 0.2, y: H.y + 1.4, z: H.z + 0.5 }));
        let n = 0;
        for (let t = 0; t < 400; t += 2) {
            await sleep(2);
            const cc = blockContainer(C);
            n = cc.size - cc.emptySlotsCount;
            if (n >= 3) { res.ticks = system.currentTick - t0; break; }
        }
        res.inChest = n;
        res.leftInHopper = summary(fromContainer(blockContainer(H), "hopper"));
        res.final = findTrio(fromContainer(blockContainer(C), "chest"), d);
        return res;
    },

    /** dropper: pulsed 3× with a redstone block; the items fly to a sim and are picked up, or go into a chest in front */
    async s16_dropper(o) {
        const variant = o.variant ?? "pickup";
        const tag = "drp" + variant[0], seed = 1, d = trio(tag, seed);
        // o.dx/o.dz move the scene (redstone does not update far from spawn with only simulated players around: see FINDINGS)
        const ox = o.dx ?? 35, oz = o.dz ?? 8;
        await simAt("S16A", ox + 3, oz, 90);
        clearScene(at(ox - 1, oz - 4), at(ox + 7, oz + 4, 3));
        const D = at(ox, oz), R = at(ox, oz + 1), F = at(ox + 1, oz);
        dim().getBlock(D).setPermutation(BlockPermutation.resolve("minecraft:dropper", { facing_direction: 5 })); // 5 = east (+x)
        if (variant === "chest") dim().setBlockType(F, "minecraft:chest");
        const p = await simAt("S16A", ox + 3, oz, 90);
        inv(p).clearAll();
        const dc = blockContainer(D);
        makeAll(tag, seed).forEach((it, i) => dc.setItem(i, it));
        const before = new Set(itemsNear(D, 12).map((e) => e.id));
        const res = { variant, dropper: dim().getBlock(D).permutation.getAllStates(), left: [] };
        const how = o.how ?? "command";   // "script": Dimension.setBlockType (no redstone update seen), "command": /setblock
        for (let k = 0; k < 3; k++) {
            if (how === "script") dim().setBlockType(R, "minecraft:redstone_block"); else dim().runCommand(`setblock ${R.x} ${R.y} ${R.z} redstone_block`);
            await sleep(4);
            if (how === "script") dim().setBlockType(R, "minecraft:air"); else dim().runCommand(`setblock ${R.x} ${R.y} ${R.z} air`);
            await sleep(8);
            res.left.push(dc.size - dc.emptySlotsCount);
        }
        res.how = how;
        if (variant === "chest") { res.final = findTrio(fromContainer(blockContainer(F), "chest"), d); return res; }
        const all = () => KINDS.every((k) => slotOf(p, (it) => it.typeId === IDS[k]) !== undefined) ? 1 : undefined;
        res.pickup = await pickUp(p, all, () => itemsNear(D, 14, before).filter((e) => OURS.has(entItem(e)?.typeId)));
        res.final = findTrio(invEntries(p), d);
        return res;
    },

    /** death drop: a sim dies with the trio (hotbar 0, inventory 9 and 27); item entities around the death location at
     * entityDie, +0 (system.run), +1, +2, +5, +20 ticks; a second sim picks them up. A 4th item has keepOnDeath. */
    async s16_death(o) {
        const run = o.run ?? 1;
        const tag = "die" + (run > 1 ? run : ""), seed = 1, d = trio(tag, seed), kd = trio("kod" + run, 1);
        const ox = o.dx ?? 46, oz = o.dz ?? 8;   // inside the e2e ticking area: dx -22, dz -24 (see FINDINGS: sim-only chunks)
        await simAt("S16D", ox, oz);
        clearScene(at(ox - 2, oz - 4), at(ox + 10, oz + 4, 3));
        const res = { keepInventoryBefore: tryIt(() => world.gameRules.keepInventory).v, at: at(ox, oz) };
        if (res.keepInventoryBefore) world.gameRules.keepInventory = false;
        const v = await simAt("S16D", ox, oz);
        const q = await simAt("S16E", ox + 8, oz);
        inv(v).clearAll(); inv(q).clearAll();
        const items = makeAll(tag, seed);
        inv(v).setItem(0, items[0]); inv(v).setItem(9, items[1]); inv(v).setItem(27, items[2]);
        inv(v).setItem(5, build(kd, "film"));
        res.setKeepOnDeath = tryIt(() => { inv(v).getSlot(5).keepOnDeath = true; return inv(v).getSlot(5).keepOnDeath; });
        const scans = [];
        let deathAt, deathTick;
        const scan = (label) => {
            const ents = deathAt ? dim().getEntities({ type: "minecraft:item", location: deathAt, maxDistance: 16 }) : [];
            scans.push({ label, dt: system.currentTick - deathTick, n: ents.length, items: ents.map((e) => `${entItem(e)?.typeId?.replace("filmcam:", "")}@${r2(dist(e.location, deathAt))}`) });
        };
        const h = world.afterEvents.entityDie.subscribe((ev) => {
            if (nameOf(ev.deadEntity) !== v.name) return;
            deathAt = { ...ev.deadEntity.location };
            deathTick = system.currentTick;
            scan("in entityDie");
            system.run(() => scan("system.run from entityDie"));
            for (const k of [1, 2, 5, 20]) system.runTimeout(() => scan(`+${k}`), k);
        }, { entityTypes: ["minecraft:player"] });
        const t0 = system.currentTick;
        res.kill = tryIt(() => v.kill());
        await sleep(26);
        world.afterEvents.entityDie.unsubscribe(h);
        res.deathDt = deathTick !== undefined ? deathTick - t0 : "no entityDie";
        res.deathAt = vec(deathAt);
        res.scans = scans;
        res.victimInvWhileDead = summary(invEntries(v));
        if (!deathAt) return res;
        res.dropsOnGround = findTrio(fromEntities(dim().getEntities({ type: "minecraft:item", location: deathAt, maxDistance: 16 })), d);
        const all = () => KINDS.every((k) => slotOf(q, (it) => it.typeId === IDS[k]) !== undefined) ? 1 : undefined;
        res.pickup = await pickUp(q, all, () => dim().getEntities({ type: "minecraft:item", location: deathAt, maxDistance: 16 }).filter((e) => OURS.has(entItem(e)?.typeId)), 160);
        res.final = findTrio(invEntries(q), d);
        res.keepOnDeathInPickerInv = slotOf(q, (it) => it.getDynamicProperty("filmcam:film")?.includes(kd.roll)) ?? null;
        res.respawn = tryIt(() => v.respawn());
        await sleep(20);
        res.victimInvAfterRespawn = summary(invEntries(v));
        res.keepOnDeathItem = check(inv(v).getItem(5), kd, "film");
        world.gameRules.keepInventory = res.keepInventoryBefore;
        return res;
    },

    /** /clone of a chest (copy), then /clone … replace move */
    async s16_clone() {
        const tag = "cln", d = trio(tag, 1);
        await simAt("S16A", 61, 5);
        clearScene(at(58, 4), at(66, 10, 3));
        const A = at(59, 8), B = at(61, 8), M = at(63, 8);
        dim().setBlockType(A, "minecraft:chest");
        makeAll(tag).forEach((it, i) => blockContainer(A).setItem(i, it));
        const n = (cmd) => { const r = tryIt(() => dim().runCommand(cmd).successCount); return r.ok ? r.v : "throws: " + r.error.slice(0, 160); };
        const res = {};
        res.clone = n(`clone ${A.x} ${A.y} ${A.z} ${A.x} ${A.y} ${A.z} ${B.x} ${B.y} ${B.z}`);
        res.copy = findTrio(fromContainer(blockContainer(B), "clone"), d);
        res.original = findTrio(fromContainer(blockContainer(A), "orig"), d);
        res.move = n(`clone ${B.x} ${B.y} ${B.z} ${B.x} ${B.y} ${B.z} ${M.x} ${M.y} ${M.z} replace move`);
        res.moved = findTrio(fromContainer(blockContainer(M), "moved"), d);
        res.sourceAfterMove = dim().getBlock(B)?.typeId;
        return res;
    },

    /** /structure save+load (memory, disk) and StructureManager createFromWorld+place: a chest with a trio and a second
     * trio lying on the floor as item entities inside the volume */
    async s16_structure() {
        const tag = "str", d = trio(tag, 1), de = trio("stre", 1);
        // inside the e2e ticking area (x 55…60, z 0…30): structure loads place item entities that must tick
        await simAt("S16A", -6, -34);
        clearScene(at(-9, -48), at(-4, -18, 3));
        const A = at(-7, -46), lo = at(-8, -47), hi = at(-5, -44, 2);
        dim().setBlockType(A, "minecraft:chest");
        makeAll(tag).forEach((it, i) => blockContainer(A).setItem(i, it));
        makeAll("stre").forEach((it, i) => dim().spawnItem(it, { x: A.x + 1.5, y: Y + 0.3, z: A.z + 0.3 + i * 0.4 }));
        await sleep(20);
        const n = (cmd) => { const r = tryIt(() => dim().runCommand(cmd).successCount); return r.ok ? r.v : "throws: " + r.error.slice(0, 160); };
        const res = { sourceEntities: summary(fromEntities(itemsNear(A, 3))) };
        for (const [mode, dz] of [["memory", 8], ["disk", 16], ["api", 24]]) {
            const name = `s16_${mode}`;
            const r = {};
            if (mode === "api") {
                tryIt(() => world.structureManager.delete("s16:api"));
                r.save = tryIt(() => !!world.structureManager.createFromWorld("s16:api", dim(), lo, hi, { includeEntities: true, saveMode: StructureSaveMode.Memory })).v ?? "throws";
                r.load = tryIt(() => { world.structureManager.place("s16:api", dim(), { x: lo.x, y: lo.y, z: lo.z + dz }, { includeEntities: true }); return true; });
            } else {
                r.save = n(`structure save ${name} ${lo.x} ${lo.y} ${lo.z} ${hi.x} ${hi.y} ${hi.z} true ${mode} true`);
                r.load = n(`structure load ${name} ${lo.x} ${lo.y} ${lo.z + dz} 0_degrees none true true`);
            }
            await sleep(6);
            const CL = { x: A.x, y: A.y, z: A.z + dz };
            r.chest = findTrio(fromContainer(blockContainer(CL), mode), d);
            r.entities = findTrio(fromEntities(itemsNear(CL, 3.5)), de);
            res[mode] = r;
        }
        res.ids = tryIt(() => world.structureManager.getWorldStructureIds().filter((s) => s.includes("s16"))).v;
        res.cleanup = [n("structure delete s16_memory"), n("structure delete s16_disk"), tryIt(() => world.structureManager.delete("s16:api")).v];
        return res;
    },

    /** the cost of one 36-slot typeId scan per player (µs per scan, median of 7 rounds), and the DP read on a hit */
    async s16_scan_cost(o) {
        const p = await simAt("S16A", 0, -8);
        const c = inv(p);
        const calls = o.calls ?? 300;
        const fillers = ["minecraft:dirt", "minecraft:stone", "minecraft:cobblestone", "minecraft:oak_planks", "minecraft:torch", "minecraft:bread", "minecraft:iron_pickaxe",
            "minecraft:diamond_sword", "minecraft:bow", "minecraft:arrow", "minecraft:paper", "filmcam:film", "minecraft:glass", "minecraft:stick", "minecraft:apple"];
        const layouts = {
            empty: () => c.clearAll(),
            trioOnly: () => { c.clearAll(); const t = makeAll("cost"); c.setItem(0, t[0]); c.setItem(17, t[1]); c.setItem(35, t[2]); },
            full36: () => { c.clearAll(); for (let i = 0; i < 36; i++) c.setItem(i, new ItemStack(fillers[i % fillers.length], 1)); const t = makeAll("cost"); c.setItem(3, t[0]); c.setItem(20, t[1]); c.setItem(33, t[2]); },
            full36ours12: () => { c.clearAll(); for (let i = 0; i < 36; i++) c.setItem(i, i % 3 === 0 ? make("cost", 1 + (i % 2), i % 2 ? "film" : "cam") : new ItemStack(fillers[i % fillers.length], 1)); },
        };
        const res = { calls, unit: "µs per 36-slot scan (median, min, max of 7 rounds)" };
        for (const [name, setup] of Object.entries(layouts)) {
            setup();
            await sleep(2);
            const slots = Array.from({ length: 36 }, (_, i) => c.getSlot(i));
            const r = {};
            r.getSlot_hasItem_typeId = timeIt(() => { let h = 0; for (let i = 0; i < 36; i++) { const s = c.getSlot(i); if (s.hasItem() && OURS.has(s.typeId)) h++; } return h; }, calls);
            r.cachedSlots_hasItem_typeId = timeIt(() => { let h = 0; for (const s of slots) if (s.hasItem() && OURS.has(s.typeId)) h++; return h; }, calls);
            r.getItem_typeId = timeIt(() => { let h = 0; for (let i = 0; i < 36; i++) { const it = c.getItem(i); if (it && OURS.has(it.typeId)) h++; } return h; }, calls);
            r.withComponentFetch = timeIt(() => { const cc = p.getComponent("minecraft:inventory").container; let h = 0; for (let i = 0; i < 36; i++) { const s = cc.getSlot(i); if (s.hasItem() && OURS.has(s.typeId)) h++; } return h; }, calls);
            r.sighting_typeId_then_DP_parse = timeIt(() => {
                let h = 0;
                for (const s of slots) {
                    if (!s.hasItem()) continue;
                    const t = s.typeId;
                    if (t === IDS.film || t === IDS.cam) { const v = s.getDynamicProperty(t === IDS.film ? "filmcam:film" : "filmcam:cam"); if (typeof v === "string") { const j = JSON.parse(v); if (j.roll || j.film?.roll) h++; } }
                }
                return h;
            }, calls);
            res[name] = r;
        }
        c.clearAll();
        // the ender inventory (27 slots, EntityEnderInventoryComponent): empty, and with the trio + 24 fillers
        const ec = p.getComponent("minecraft:ender_inventory").container;
        for (const [name, fillEnder] of [["ender27_empty", false], ["ender27_full", true]]) {
            ec.clearAll();
            if (fillEnder) { for (let i = 0; i < 27; i++) ec.setItem(i, new ItemStack(fillers[i % fillers.length], 1)); const t = makeAll("cost"); ec.setItem(2, t[0]); ec.setItem(13, t[1]); ec.setItem(26, t[2]); }
            const eslots = Array.from({ length: 27 }, (_, i) => ec.getSlot(i));
            // hasItem() vs typeId on the ender container's slots (an empty slot: hasItem true and typeId throwing?)
            const probe = eslots.map((sl) => { const h = tryIt(() => sl.hasItem()); const t = tryIt(() => sl.typeId); const g = tryIt(() => ec.getItem(sl === eslots[0] ? 0 : eslots.indexOf(sl))?.typeId ?? null); return `${h.ok ? h.v : "T"}/${t.ok ? "ok" : "T"}/${g.v ?? "-"}`; });
            res[name + "_probe"] = { distinct: [...new Set(probe)].length, first3: probe.slice(0, 3), hasItemError: tryIt(() => eslots[2].hasItem()).error, typeIdError: tryIt(() => eslots[2].typeId).error, getItemDP: tryIt(() => ec.getItem(2)?.getDynamicPropertyIds().length).v, slotValid: tryIt(() => eslots[2].isValid).v, viaGetSlotNow: tryIt(() => ec.getSlot(2).getItem()?.typeId).v ?? tryIt(() => ec.getSlot(2).getItem()).error };
            if (probe.some((x) => x.startsWith("true/T"))) { res[name] = "hasItem() true on a slot whose typeId throws: timing skipped"; continue; }
            // a single pass first: which slots throw on typeId after hasItem() said true
            const odd = [];
            eslots.forEach((sl, i) => { const h = tryIt(() => sl.hasItem()); if (h.v) { const t = tryIt(() => sl.typeId); if (!t.ok) odd.push({ i, err: t.error.slice(0, 60), getItem: tryIt(() => ec.getItem(i)?.typeId ?? null).v }); } });
            res[name + "_odd"] = odd.slice(0, 5);
            let throws = 0;
            res[name] = {
                cachedSlots_hasItem_typeId: timeIt(() => { let h = 0; for (const s of eslots) { try { if (s.hasItem() && OURS.has(s.typeId)) h++; } catch { throws++; } } return h; }, calls),
                withComponentFetch: timeIt(() => { const cc = p.getComponent("minecraft:ender_inventory").container; let h = 0; for (let i = 0; i < 27; i++) { try { const s = cc.getSlot(i); if (s.hasItem() && OURS.has(s.typeId)) h++; } catch { throws++; } } return h; }, calls),
                getItem_typeId: timeIt(() => { let h = 0; for (let i = 0; i < 27; i++) { const it = ec.getItem(i); if (it && OURS.has(it.typeId)) h++; } return h; }, calls),
            };
            res[name + "_throws"] = throws;
        }
        ec.clearAll();
        return res;
    },

    /** the sweep's item-entity query: getEntities({type: item, maxDistance 64}) with n entities, then typeId / DP reads */
    async s16_entity_cost(o) {
        const n = o.n ?? 0;
        const p = await simAt("S16A", 0, -12);
        const c0 = p.location;
        for (const e of dim().getEntities({ type: "minecraft:item", location: c0, maxDistance: 70 })) tryIt(() => e.remove());
        const ids = ["minecraft:dirt", "minecraft:stone", "minecraft:oak_log", "minecraft:paper", "minecraft:bread", "minecraft:arrow"];
        for (let i = 0; i < n; i++) {
            const it = i % 5 === 0 ? make("ecost", 1 + (i % 3), i % 2 ? "film" : "cam") : new ItemStack(ids[i % ids.length], 1 + (i % 7));
            dim().spawnItem(it, { x: c0.x + 4 + (i % 12) * 2, y: Y + 0.2, z: c0.z - 12 + Math.floor(i / 12) * 2 });
        }
        await sleep(30);
        const q = { type: "minecraft:item", location: p.location, maxDistance: 64 };
        const found = dim().getEntities(q).length;
        const res = { spawned: n, found, unit: "µs per call (median of 7 rounds)" };
        const calls = o.calls ?? 200;
        res.getEntities = timeIt(() => dim().getEntities(q).length, calls);
        res.getEntities_typeIds = timeIt(() => { let h = 0; for (const e of dim().getEntities(q)) { const it = e.getComponent("minecraft:item")?.itemStack; if (it && OURS.has(it.typeId)) h++; } return h; }, calls);
        res.getEntities_typeIds_DP = timeIt(() => {
            let h = 0;
            for (const e of dim().getEntities(q)) { const it = e.getComponent("minecraft:item")?.itemStack; if (it && OURS.has(it.typeId)) { const v = it.getDynamicProperty(it.typeId === IDS.film ? "filmcam:film" : "filmcam:cam"); if (typeof v === "string" && JSON.parse(v)) h++; } }
            return h;
        }, calls);
        res.cleanup = dim().getEntities({ type: "minecraft:item", location: c0, maxDistance: 70 }).map((e) => tryIt(() => e.remove()).ok).length;
        return res;
    },

    /** PlayerCursorInventoryComponent on a player (sim or bot); with tag/seed the item in the cursor is checked */
    s16_cursor(o) {
        const p = mustPlayer(o.player ?? "S16A");
        const comp = tryIt(() => p.getComponent("minecraft:cursor_inventory"));
        const res = { player: p.name, component: comp.ok ? (comp.v ? "yes" : "undefined") : "throws: " + comp.error };
        if (comp.v) {
            const it = tryIt(() => comp.v.item);
            res.item = it.ok ? (it.v ? it.v.typeId : "empty") : "throws: " + it.error;
            if (it.v && o.tag) res.check = check(it.v, trio(o.tag, o.seed ?? 1), kindOf(it.v.typeId));
        }
        return res;
    },

    /** INTERACTIVE_V1 question (docs/p1-notes.md): does the held item go into a decorated pot or a shelf on use, and
     * can the script read it there? Optionally the block is broken afterwards (/setblock destroy) and the drop checked. */
    async s16_pot(o) {
        const target = o.target ?? "pot", kind = o.kind ?? "cam";
        const tag = `pt${target[0]}${kind[0]}${o.run ?? ""}`, d = trio(tag, 1);
        const p = await simAt("S16A", -18, -33, 0, 30);   // block at (46, 18): inside the e2e ticking area
        clearScene(at(-21, -34), at(-15, -27, 3));
        const B = at(-18, -30);
        const id = o.block ?? (target === "pot" ? "minecraft:decorated_pot" : "minecraft:oak_shelf");
        const res = { target, id, kind };
        res.place = tryIt(() => { if (o.states) dim().getBlock(B).setPermutation(BlockPermutation.resolve(id, o.states)); else dim().setBlockType(B, id); return dim().getBlock(B).typeId; }).v;
        res.states = tryIt(() => dim().getBlock(B).permutation.getAllStates()).v;
        inv(p).clearAll();
        inv(p).setItem(0, make(tag, 1, kind));
        p.selectedSlotIndex = 0;
        await sleep(2);
        const comp = tryIt(() => dim().getBlock(B).getComponent("minecraft:inventory"));
        res.inventoryComponent = comp.ok ? (comp.v ? describe(tryIt(() => comp.v.container).v) : "undefined") : "throws: " + comp.error;
        const t0 = system.currentTick;
        const face = o.face ?? "North";
        res.use = tryIt(() => p.useItemInSlotOnBlock(0, B, face, o.faceLocation ?? { x: 0.5, y: 0.5, z: 0 }));
        await sleep(6);
        const h = inv(p).getItem(0);
        res.handAfter = h ? { typeId: h.typeId, same: check(h, d, kind).ok } : null;
        res.statesAfter = tryIt(() => dim().getBlock(B).permutation.getAllStates()).v;
        res.inBlock = summary(fromContainer(blockContainer(B), "block"));
        const inBlock = fromContainer(blockContainer(B), "block").find((e) => e.item.typeId === IDS[kind]);
        res.inBlockCheck = inBlock ? check(inBlock.item, d, kind) : "not in the block's container";
        res.events = OPENLOG.filter((e) => e.tick >= t0).map((e) => ({ ...e, items: undefined, same: undefined }));
        if (o.breakIt) {
            const before = new Set(itemsNear(B, 6).map((e) => e.id));
            res.destroy = tryIt(() => dim().runCommand(`setblock ${B.x} ${B.y} ${B.z} air destroy`).successCount).v;
            await sleep(6);
            const ents = itemsNear(B, 6, before);
            res.drops = summary(fromEntities(ents));
            const dr = fromEntities(ents).find((e) => e.item.typeId === IDS[kind]);
            res.dropCheck = dr ? check(dr.item, d, kind) : "no drop of the item";
        }
        return res;
    },

    /** simulated players opening containers: interactWithBlock on a chest / barrel / shulker box / ender chest */
    async s16_open_sim(o) {
        const p = await simAt("S16A", -28, -23, 0, 30);   // blocks at x 33…39, z 28 (inside the e2e ticking area)
        clearScene(at(-32, -24), at(-24, -18, 3));
        const list = o.list ?? ["minecraft:chest", "minecraft:barrel", "minecraft:white_shulker_box", "minecraft:ender_chest"];
        const out = [];
        for (let i = 0; i < list.length; i++) {
            const B = at(-31 + i * 2, -20);
            if (o.barrelFacing !== undefined && list[i] === "minecraft:barrel") { dim().getBlock(B).setPermutation(BlockPermutation.resolve("minecraft:barrel", { facing_direction: o.barrelFacing })); }
            if (!(o.barrelFacing !== undefined && list[i] === "minecraft:barrel")) dim().setBlockType(B, list[i]);
            blockContainer(B)?.setItem(0, make("osim", 1, "film"));
            const st = tryIt(() => dim().getBlock(B).permutation.getAllStates()).v;
            // a fresh sim per block: a sim keeps the first container "open" (no close event) and opens nothing else
            const q = i === 0 ? p : spawnSim("S16A", B.x, B.z - 2, { yaw: 0, pitch: 30 });
            q.teleport({ x: B.x + 0.5, y: Y, z: B.z - 1.5 }, { dimension: dim(), rotation: { x: 30, y: 0 } });
            await sleep(o.wait ?? 10);
            OPENLOG.length = 0;
            const r = { block: list[i], states: st };
            r.interact = tryIt(() => q.interactWithBlock(B, Direction.North));
            await sleep(4);
            r.log = OPENLOG.map((e) => ({ ...e }));
            out.push(r);
        }
        return out;
    },

    s16_open_log(o) { const l = OPENLOG.map((e) => ({ ...e })); if (o.clear !== false) OPENLOG.length = 0; return { signals: SIGS, log: l }; },

    /** the bot scene: containers in a row (z = BASE.z + 22), each container holds the trio of tag "open" */
    s16_open_scene() {
        clearScene(at(-4, -22), at(20, -17, 3));   // a row at x 62…80, z 29 (inside the e2e ticking area)
        const list = ["minecraft:chest", "minecraft:barrel", "minecraft:white_shulker_box", "minecraft:ender_chest", "minecraft:trapped_chest", "minecraft:copper_chest", "minecraft:decorated_pot", "minecraft:oak_shelf", "minecraft:anvil", "minecraft:hopper"];
        const out = [];
        list.forEach((id, i) => {
            const B = at(-2 + i * 2, -19);
            const r = { id, at: B };
            r.place = tryIt(() => {
                if (id === "minecraft:oak_shelf") dim().getBlock(B).setPermutation(BlockPermutation.resolve(id, { "minecraft:cardinal_direction": "north", powered_shelf_type: 0, powered_bit: false })); // front toward the bot (north)
                else dim().setBlockType(B, id);
                return dim().getBlock(B).typeId;
            }).v;
            r.states = tryIt(() => dim().getBlock(B).permutation.getAllStates()).v;
            const c = blockContainer(B);
            if (c && !["minecraft:decorated_pot", "minecraft:oak_shelf"].includes(id)) makeAll("open").forEach((it, k) => { if (k < c.size) c.setItem(k, it); });
            r.items = c ? c.size - c.emptySlotsCount : "no container";
            out.push(r);
        });
        OPENLOG.length = 0;
        return out;
    },
    /** an anvil next to the bot scene */
    s16_anvil_scene() {
        const B = at(20, -19);
        dim().setBlockType(B, "minecraft:anvil");
        return { at: B, states: dim().getBlock(B).permutation.getAllStates() };
    },

    /** give a player (a bot) the trio of `tag` into `slots` (default hotbar 0, 1, 2) */
    s16_give(o) {
        const p = mustPlayer(o.player);
        const slots = o.slots ?? [0, 1, 2];
        if (o.clear !== false) inv(p).clearAll();
        makeAll(o.tag, o.seed ?? 1).forEach((it, i) => inv(p).setItem(slots[i], it));
        return { player: p.name, items: summary(invEntries(p)) };
    },
    /** compare the trio of `tag` in a player's inventory (where "inv"), cursor ("cursor"), ender inventory ("ender") or a block container ("block") */
    s16_check(o) {
        const d = trio(o.tag, o.seed ?? 1);
        const opts = { expectName: o.expectName };
        if (o.where === "block") return { at: o.at, block: dim().getBlock(o.at)?.typeId, items: summary(fromContainer(blockContainer(o.at), "block")), trio: findTrio(fromContainer(blockContainer(o.at), "block"), d, opts) };
        const p = mustPlayer(o.player);
        if (o.where === "cursor") return OPS.s16_cursor({ player: o.player, tag: o.tag, seed: o.seed });
        if (o.where === "near") { const e = fromEntities(dim().getEntities({ type: "minecraft:item", location: o.at, maxDistance: o.r ?? 4 })); return { at: o.at, items: summary(e), trio: findTrio(e, d, opts) }; }
        if (o.where === "ender") { const e = fromContainer(tryIt(() => p.getComponent("minecraft:ender_inventory").container).v, "ender"); return { player: p.name, items: summary(e), trio: findTrio(e, d, opts) }; }
        const e = invEntries(p);
        return { player: p.name, items: summary(e), trio: findTrio(e, d, opts) };
    },

    /** an armor stand given the held camera by a sim (interactWithEntity): where does it go, can a script read it? */
    async s16_armorstand() {
        const tag = "arm", d = trio(tag, 1);
        const p = await simAt("S16A", -52, -25, 0, 10);   // stand at (12, 26)
        clearScene(at(-55, -26), at(-49, -19, 3));
        const A = at(-52, -22);
        for (const e of dim().getEntities({ type: "minecraft:armor_stand", location: mid(A), maxDistance: 6 })) tryIt(() => e.remove());
        const stand = dim().spawnEntity("minecraft:armor_stand", { x: A.x + 0.5, y: Y, z: A.z + 0.5 });
        inv(p).clearAll();
        inv(p).setItem(0, make(tag, 1, "cam"));
        p.selectedSlotIndex = 0;
        await sleep(4);
        const res = {};
        res.interact = tryIt(() => p.interactWithEntity(stand));
        await sleep(6);
        res.handAfter = inv(p).getItem(0)?.typeId ?? null;
        const eq = tryIt(() => stand.getComponent("minecraft:equippable"));
        res.standEquippable = eq.ok ? (eq.v ? "yes" : "undefined") : "throws: " + eq.error;
        if (eq.v) {
            const m = tryIt(() => eq.v.getEquipment(EquipmentSlot.Mainhand));
            res.standMainhand = m.ok ? (m.v ? { typeId: m.v.typeId, check: check(m.v, d, "cam") } : "empty") : "throws: " + m.error;
        }
        res.standComponents = tryIt(() => stand.getComponents().map((c) => c.typeId)).v;
        res.standInventory = tryIt(() => describe(stand.getComponent("minecraft:inventory")?.container)).v;
        res.hasitemMainhand = tryIt(() => dim().runCommand(`testfor @e[type=armor_stand,x=${A.x},y=${A.y},z=${A.z},r=3,hasitem={item=${IDS.cam},location=slot.weapon.mainhand}]`).successCount).v;
        const before = new Set(itemsNear(A, 6).map((e) => e.id));
        res.kill = tryIt(() => stand.kill());
        await sleep(10);
        const ents = itemsNear(A, 6, before);
        res.drops = summary(fromEntities(ents));
        const dr = fromEntities(ents).find((e) => e.item.typeId === IDS.cam);
        res.dropCheck = dr ? check(dr.item, d, "cam") : "no camera dropped";
        for (const e of dim().getEntities({ type: "minecraft:armor_stand", location: mid(A), maxDistance: 6 })) tryIt(() => e.remove());
        return res;
    },

    /** item entities near a location: type, exact position, velocity, our roll */
    s16_near(o) {
        return dim().getEntities({ type: "minecraft:item", location: o.at, maxDistance: o.r ?? 8 }).map((e) => {
            const it = entItem(e);
            return { typeId: it?.typeId, loc: vec(e.location), vel: vec(tryIt(() => e.getVelocity()).v), block: dim().getBlock(e.location)?.typeId, roll: tryIt(() => JSON.parse(it.getDynamicProperty("filmcam:film") ?? it.getDynamicProperty("filmcam:cam") ?? it.getDynamicProperty("filmcam:snap")).roll ?? "").v };
        });
    },

    s16_cleanup() {
        const r = clearScene(at(-2, -14), at(108, 36, 4));
        for (const n of ["S16A", "S16D", "S16E"]) { const s = sims.get(n); if (s) { tryIt(() => s.remove()); sims.delete(n); } }
        return { fill: r };
    },
});
