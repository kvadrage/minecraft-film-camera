// E2E tests of area D — Photo Frames (spec §10, P5; decisions 10, 14, 16, 19, 20, 22). Owned by the frames agent
// (docs/engine-plan.md §9). Every test name starts with "frames: " (filters: run-filter.sh "frames:", E2E_FILTER="frames:");
// everything is built in ZONES.frames (x 64..95, z 32..63) and removed again (frames, walls, records, item entities).
// Engine failures (ctx.error) during a test fail it (the harness).
//
// Layout: a frame at (x, Y, z) with block_face north hangs on its wall at (x, Y, z + 1); players stand north of it
// (z − 2 …) looking south. Simulated players fire the block before-event only with an item in hand (S8): a "tap with
// anything else" uses a stick (the press engine routes it like an empty hand: kind null). C's frame viewer is spied
// (never shown) so these tests don't depend on area C; [Take the snapshot] is ENGINE.frames.take, as C calls it.
import { BlockPermutation, Direction, GameMode, ItemStack, system } from "@minecraft/server";
import {
    M, test, check, info, waitFor, sleep, cmd, dim, Y, ZONES, spawnSim, makeOperator, spy, persist, readOnlyProbe,
    captureStart, captureEnd, proveCapture, actionbarWith, captured, CAPTURE,
} from "./e2e_harness.js";
import { snapshot, exposedFilm, loadedCamera, camera, give, fillInventory, header } from "./e2e_fixtures.js";
import { FRAME_BLOCK, SOUND, MSG, POLL_EVERY_TICKS, frameKey, readRecord, identityOf, frameList, frameCount, unreadableCount } from "./core/frames.js";
import { SNAPSHOT_IDS, PROCESS_RANGES, SNAPSHOT_P3_MAX, encodeSnapshot, encodeSnapshotP3, encodePhotoFrameRecord, decodePhotoFrameRecord, photoFrameRecordMax, utf8Bytes } from "./core/codec.js";
import { snapshotSnap } from "./core/darkroom.js";
import { P3_TEXTS } from "./e2e_photo_texts.js";
import { frameInternals, RECHECK_TICKS } from "./engine/frame_logic.js";

const Z = ZONES.frames;
const DIM = "minecraft:overworld";
const AIR = "minecraft:air";
const FACE = { x: 0.5, y: 0.5, z: 0.5 };
/** The poll visits a record within one period (few records in a test) plus the re-read of a wrong reading. */
const POLL_WAIT = POLL_EVERY_TICKS * 2 + RECHECK_TICKS + 10;

// ── helpers ────────────────────────────────────────────────────────────────────

/** A spot in the zone: the frame position and its wall. @param {number} x @param {number} z */
function spot(x, z) {
    const pos = { x: Z.x0 + x, y: Y, z: Z.z0 + z };
    const wall = { x: pos.x, y: Y, z: pos.z + 1 };
    const fpos = { dim: DIM, ...pos };
    return { pos, wall, fpos, key: frameKey(fpos), centre: { x: pos.x + 0.5, y: pos.y + 0.5, z: pos.z + 0.5 } };
}
/** Build the wall (default stone) and an empty frame on its north face. */
function build(s, o = {}) {
    dim.setBlockType(s.wall, o.wall ?? "minecraft:stone");
    if (o.frame !== false) dim.getBlock(s.pos)?.setPermutation(BlockPermutation.resolve(FRAME_BLOCK, { "minecraft:block_face": "north", "filmcam:pic": o.pic ?? 0 }));
}
const blockAt = (p) => { try { return dim.getBlock(p); } catch { return undefined; } };
const typeAt = (p) => blockAt(p)?.typeId;
const picAt = (p) => { const b = blockAt(p); return b?.typeId === FRAME_BLOCK ? b.permutation.getState("filmcam:pic") : undefined; };
const faceAt = (p) => { const b = blockAt(p); return b?.typeId === FRAME_BLOCK ? b.permutation.getState("minecraft:block_face") : undefined; };
const slotOf = (sim, i) => sim.getComponent("minecraft:inventory").container.getItem(i);
/** Every item stack in a player's inventory. */
function invItems(sim) {
    const c = sim.getComponent("minecraft:inventory").container;
    const out = [];
    for (let i = 0; i < c.size; i++) { const it = c.getItem(i); if (it) out.push(it); }
    return out;
}
const snapOf = (stack) => { try { return stack?.getDynamicProperty("filmcam:snap"); } catch { return undefined; } };
const picOfItem = (stack) => { try { return stack?.getDynamicProperty("filmcam:pic"); } catch { return undefined; } };
/** Item entities near a point: [{ entity, typeId, snap, pic, name }]. */
function itemsNear(c, r = 2.5) {
    return dim.getEntities({ type: "minecraft:item", location: c, maxDistance: r }).map((e) => {
        const st = e.getComponent("minecraft:item")?.itemStack;
        return { entity: e, typeId: st?.typeId, snap: snapOf(st), pic: picOfItem(st), name: st?.nameTag, loc: e.location };
    });
}
/** Remove every item entity in the zone (drops of a test). */
function killItems() {
    for (const e of dim.getEntities({ type: "minecraft:item", location: { x: (Z.x0 + Z.x1) / 2, y: Y, z: (Z.z0 + Z.z1) / 2 }, maxDistance: 28 })) {
        try { e.remove(); } catch { /* gone */ }
    }
}
/**
 * Leave the spots as found: records deleted first (so removing a frame drops nothing), frames and walls removed, the
 * index rebuilt, item entities removed.
 */
async function clear(...spots) {
    for (const s of spots) { try { if (M.ctx.kv.get(s.key) !== undefined) M.ctx.kv.set(s.key, undefined); } catch { /* */ } }
    M.inject.reloadWorldStore();
    for (const s of spots) {
        for (const p of [s.pos, s.wall]) { try { if (typeAt(p) !== AIR) dim.setBlockType(p, AIR); } catch (e) { info("cleanup failed", `${JSON.stringify(p)}: ${e}`); } }
    }
    await sleep(3); // onBreak runs deferred (F29)
    M.inject.reloadWorldStore();
    killItems();
}
/** Record ctx.soundAt (dimension.playSound: the public frame sounds). */
function spySounds() {
    const orig = M.ctx.soundAt;
    const calls = [];
    M.ctx.soundAt = (d, loc, id, o) => { calls.push({ id, loc: { x: loc.x, y: loc.y, z: loc.z } }); return orig(d, loc, id, o); };
    return { calls, restore: () => { M.ctx.soundAt = orig; } };
}
const near = (a, b, d = 0.01) => !!a && !!b && Math.abs(a.x - b.x) < d && Math.abs(a.y - b.y) < d && Math.abs(a.z - b.z) < d;
/** Tap the frame with whatever the player holds in `slot` (a filmcam item or anything else). */
const tapFrame = (sim, s, slot = 0) => sim.useItemInSlotOnBlock(slot, s.pos, Direction.North, FACE);
/** The player 6 blocks from a frame: near enough for the add-on to count them (TAKER_NEAR 8), too far to pick an item up. */
const standBy = (sim, s) => sim.teleport({ x: s.pos.x + 0.5, y: Y, z: s.pos.z - 5.5 });
/** How many items with this snapshot the player carries. */
const carried = (sim, snap) => { const c = sim.getComponent("minecraft:inventory").container; return [...Array(c.size).keys()].filter((i) => snapOf(c.getItem(i)) === snap.snap).length; };
/**
 * A player with a snapshot in slot 0 taps the frame; resolves when the record exists (or after 20 ticks). It waits
 * out the press debounce first (DEBOUNCE_TICKS 10: a simulated player's isFirstEvent is not always true, so a tap
 * within 10 ticks of its previous press may not count).
 */
async function hang(sim, s, process = "color", o = {}) {
    const snap = snapshot(sim, { process, slot: o.slot ?? 0, name: o.name, fr: o.fr });
    await sleep(12);
    tapFrame(sim, s, o.slot ?? 0);
    await waitFor(() => M.ctx.frames.index.has(s.key), 20, 1);
    return snap;
}
/**
 * A simulated player breaks a block 2.5 blocks south of where it stands. Two quirks of simulated players (BDS
 * 1.26.66.1): breakBlock does nothing until the player was teleported after spawning, and Direction.North on a
 * feet-level frame does nothing either — so: teleport first, then the default face.
 */
async function breakAt(sim, p) {
    sim.teleport({ x: p.x + 0.5, y: Y, z: p.z - 2.5 });
    await sleep(3);
    return sim.breakBlock(p);
}
/** A small record (a one-colour picture) as a hang would write it. */
function smallRecord(process, byId, by, fr = 0) {
    const snapObj = snapshotSnap({ process, roll: "zzzz0000", i: fr, header: header({ mode: "plain" }), by, byId, day: 5 });
    const enc = encodeSnapshot(snapObj, new Uint8Array(80 * 60).fill(PROCESS_RANGES[process][0]));
    return encodePhotoFrameRecord({ id: SNAPSHOT_IDS[process], snap: JSON.parse(enc.snap), pic: enc.pic, by, byId });
}
/** Observe the actionbar / sounds of a simulated player (CAPTURE.ok says whether this server lets us). */
function observe(sim) {
    captureStart();
    const ok = proveCapture(sim);
    if (!ok) info("the actionbar capture does not work here", "message checks are skipped");
    return ok;
}
const said = (from, sim, key) => actionbarWith(from, sim.name, key).length > 0;
const heard = (from, sim, id) => captured(from, sim.name, "sound").some((c) => c.value === id);
/**
 * Pause the periodic frame poll (ctx.every calls the engine's pollBatch at call time: it is swapped for a no-op) for a
 * check that must not race it; restore() puts it back. A re-read of a wrong reading still runs (none in these scenes).
 */
function pausePoll() {
    const eng = /** @type {any} */ (frameInternals.engine);
    const orig = eng.pollBatch;
    const state = { skipped: 0, restore: () => { eng.pollBatch = orig; } };
    eng.pollBatch = () => { state.skipped++; };
    return state;
}
/** Swap one method of the frame engine's FrameEnv (core calls env.<name> at call time); returns restore(). */
function swapEnv(name, fn) {
    const env = /** @type {any} */ (frameInternals.engine).env;
    const orig = env[name];
    env[name] = fn;
    return () => { env[name] = orig; };
}
const samePos = (a, b) => !!a && !!b && Math.floor(a.x) === b.x && Math.floor(a.y) === b.y && Math.floor(a.z) === b.z;
/**
 * Record every ENGINE.frames.onBreak call (engine/blocks.js calls it at call time) with its tick, the block's position
 * and new type read in the call, and pass it on. at(p): the calls for position p.
 */
function spyBreaks() {
    const orig = M.ENGINE.frames.onBreak;
    const calls = [];
    M.ENGINE.frames.onBreak = (e) => {
        let loc, typeId;
        try { loc = { x: e.block.location.x, y: e.block.location.y, z: e.block.location.z }; typeId = e.block.typeId; } catch { /* unreadable */ }
        calls.push({ tick: system.currentTick, loc, typeId });
        return orig(e);
    };
    return { calls, at: (p) => calls.filter((c) => samePos(c.loc, p)), restore: () => { M.ENGINE.frames.onBreak = orig; } };
}

// ── wiring ─────────────────────────────────────────────────────────────────────

test("frames: wiring — ENGINE.frames is implemented, D listens to the break / explode / place events, the poll runs every 40 ticks", async () => {
    const plan = M.planStatus().filter((p) => p.path.startsWith("frames."));
    check("tap, onBreak, take and adminTake are implemented (no stubs)", plan.length === 4 && plan.every((p) => p.implemented), plan);
    const l = M.ctx.listeners();
    const tagsOf = (name) => l.events.find((e) => e.name === name)?.tags ?? [];
    for (const name of ["before.playerBreakBlock", "after.playerBreakBlock", "after.blockExplode", "after.playerPlaceBlock"]) {
        check(`D handles ${name}`, tagsOf(name).includes("D"), tagsOf(name));
    }
    const poll = l.tasks.find((t) => t.tag === "D frame poll");
    check("the frame poll is a periodic task of 40 ticks", poll?.every === POLL_EVERY_TICKS, l.tasks);
    check("the engine instance is installed", !!frameInternals.engine);
}, { nocheats: true });

// ── hang, view, take ───────────────────────────────────────────────────────────

test("frames: hang a snapshot, view it, take it back — the record is the truth (pic = its process, the slot cleared, public sounds)", async () => {
    const s = spot(2, 4);
    const view = spy("viewer", "openFrame");
    const sounds = spySounds();
    try {
        build(s);
        const a = spawnSim("fr_hang_a", s.pos.x - Z.x0, s.pos.z - Z.z0 - 2, 0);
        const b = spawnSim("fr_hang_b", s.pos.x - Z.x0 + 1, s.pos.z - Z.z0 - 2, 0);
        await sleep(10);
        const obs = observe(b);
        const snap = await hang(a, s, "night", { name: "Moon" });
        const rec = readRecord(M.ctx.kv.get(s.key));
        check("the record is written: the hanger, the snapshot's snap and picture, its name", !!rec && rec.byId === a.id && rec.by === a.name &&
            rec.name === "Moon" && JSON.stringify(rec.snap) === snap.snap && rec.pic === snap.pic, rec && { byId: rec.byId, name: rec.name, id: rec.id });
        check("the record decodes in full (codec.decodePhotoFrameRecord)", decodePhotoFrameRecord(M.ctx.kv.get(s.key)).ok === true);
        check("pic = night (3); the frame keeps its face", picAt(s.pos) === 3 && faceAt(s.pos) === "north", { pic: picAt(s.pos), face: faceAt(s.pos) });
        check("the snapshot left exactly its slot", slotOf(a, 0) === undefined, slotOf(a, 0)?.typeId);
        check("block.itemframe.add_item at the frame (everyone nearby hears it)", sounds.calls.some((c) => c.id === SOUND.add && near(c.loc, s.centre)), sounds.calls);
        check("the index counts the hanger's frame", frameCount(M.ctx.frames) === 1 && M.ctx.frames.index.get(s.key)?.byId === a.id);
        // anyone views it: a tap with anything else (a stick; empty hands fire nothing for simulated players)
        give(b, "minecraft:stick", 1, 0);
        b.selectedSlotIndex = 0;
        await sleep(3);
        tapFrame(b, s);
        await waitFor(() => view.calls.length > 0, 20, 1);
        const v = view.calls[0]?.args[1];
        check("a tap on the full frame opens C's frame viewer with the record and [Take the snapshot] (canTake)", view.calls.length === 1 &&
            v?.key === s.key && v?.canTake === true && v?.pos?.x === s.pos.x && JSON.stringify(v?.record?.snap) === snap.snap,
            v && { key: v.key, canTake: v.canTake, pos: v.pos });
        // [Take the snapshot] (C calls ENGINE.frames.take with the identity it showed)
        const from = CAPTURE.calls.length;
        const taken = M.ENGINE.frames.take(b, s.key, identityOf(v?.record?.snap));
        await sleep(2);
        const got = invItems(b).find((it) => it.typeId === SNAPSHOT_IDS.night);
        check("take → true: the taker holds the very snapshot (snap, picture, name)", taken === true && !!got && snapOf(got) === snap.snap &&
            picOfItem(got) === snap.pic && got.nameTag === "Moon", { taken, got: got?.typeId, name: got?.nameTag });
        check("the record is gone, the frame shows empty (pic 0)", M.ctx.kv.get(s.key) === undefined && !M.ctx.frames.index.has(s.key) && picAt(s.pos) === 0);
        check("block.itemframe.remove_item at the frame", sounds.calls.some((c) => c.id === SOUND.remove && near(c.loc, s.centre)), sounds.calls.map((c) => c.id));
        const again = M.ENGINE.frames.take(a, s.key, identityOf(v?.record?.snap));
        await sleep(2);
        check("a second taker of the same page gets nothing", again === false && invItems(a).length === 0);
        if (obs) check("…and is told 'This frame is empty' (the first taker got no message)", said(from, a, MSG.empty) && !said(from, b, MSG.empty),
            CAPTURE.calls.slice(from).filter((c) => c.kind === "actionbar").map((c) => [c.player, JSON.stringify(c.value).slice(0, 80)]));
    } finally {
        view.restore(); sounds.restore(); captureEnd();
        await clear(s);
    }
}, { nocheats: true });

test("frames: a 0.3 snapshot (P3) — hung, viewed, taken back byte for byte: a stored 240×180 picture, and a text that fills the snapshot's room (18,000 bytes with a Cyrillic photographer's name) in a record under its 18,432", async () => {
    const s = spot(6, 4);
    const view = spy("viewer", "openFrame");
    try {
        build(s);
        const a = spawnSim("fr_p3_a", s.pos.x - Z.x0, s.pos.z - Z.z0 - 2, 0);
        await sleep(10);
        const snapObj = (by) => snapshotSnap({ process: "color", roll: "e2ephoto", i: 0, header: header({ w: 120, h: 90, by, byId: a.id }), by, byId: a.id, day: 5 });
        // the second is no picture (nobody packs one to the byte): hanging looks at the text's signs only, opening it is the viewer's
        const wide = snapObj("Фотограф"), room = SNAPSHOT_P3_MAX - utf8Bytes(JSON.stringify(wide));
        const items = { "a stored picture": encodeSnapshotP3(snapObj(a.name), P3_TEXTS[0].pic), "the largest text": encodeSnapshotP3(wide, "P3:1" + "aB3".repeat(room).slice(0, room - 4)) };
        check("the largest snapshot is exactly 18,000 bytes", utf8Bytes(items["the largest text"].snap) + items["the largest text"].pic.length === 18000, items["the largest text"].pic.length);
        for (const [label, it] of Object.entries(items)) {
            a.getComponent("minecraft:inventory").container.setItem(0, M.ctx.items.newSnapshot({ typeId: SNAPSHOT_IDS.color, ...it, name: "Море" }));
            a.selectedSlotIndex = 0;
            await sleep(12);
            tapFrame(a, s, 0);
            await waitFor(() => M.ctx.frames.index.has(s.key), 20, 1);
            const raw = M.ctx.kv.get(s.key), rec = readRecord(raw);
            check(`${label}: hung — the record holds the snapshot byte for byte, within its limit; the slot is empty`, !!rec && JSON.stringify(rec.snap) === it.snap && rec.pic === it.pic && rec.name === "Море" &&
                utf8Bytes(raw) <= photoFrameRecordMax(it.pic) && slotOf(a, 0) === undefined && picAt(s.pos) !== 0, { bytes: raw && utf8Bytes(raw), limit: photoFrameRecordMax(it.pic), slot: slotOf(a, 0)?.typeId });
            const d = decodePhotoFrameRecord(raw);
            check(`${label}: the record decodes as P3, its text as it was`, d.ok === true && d.format === "P3" && d.pic === it.pic, d.ok === true ? d.format : d);
            // the poll reads it like any other
            await sleep(POLL_WAIT);
            check(`${label}: after two poll periods the record and the look are unchanged`, M.ctx.kv.get(s.key) === raw && picAt(s.pos) !== 0);
            const n = view.calls.length;
            give(a, "minecraft:stick", 1, 1);
            a.selectedSlotIndex = 1;
            await sleep(12);
            tapFrame(a, s, 1);
            await waitFor(() => view.calls.length > n, 20, 1);
            const v = view.calls.at(-1)?.args[1];
            check(`${label}: a tap opens the frame viewer with that text`, view.calls.length === n + 1 && v?.record?.pic === it.pic && v?.canTake === true, view.calls.length - n);
            const taken = M.ENGINE.frames.take(a, s.key, identityOf(v?.record?.snap));
            await sleep(2);
            const got = invItems(a).find((x) => x.typeId === SNAPSHOT_IDS.color);
            check(`${label}: taken back — the same snapshot, the frame empty`, taken === true && snapOf(got) === it.snap && picOfItem(got) === it.pic && got?.nameTag === "Море" && M.ctx.kv.get(s.key) === undefined && picAt(s.pos) === 0, { taken, got: got?.typeId });
            a.getComponent("minecraft:inventory").container.clearAll();
            await sleep(12);
        }
    } finally {
        view.restore();
        await clear(s);
    }
}, { nocheats: true });

test("frames: refusals — an empty frame + anything else hints; Adventure only looks; a damaged snapshot is never hung", async () => {
    const s = spot(6, 4);
    const tap = spy("frames", "tap", { through: true });
    const view = spy("viewer", "openFrame");
    try {
        build(s);
        const p = spawnSim("fr_ref_p", s.pos.x - Z.x0, s.pos.z - Z.z0 - 2, 0);
        const adv = spawnSim("fr_ref_adv", s.pos.x - Z.x0 + 1, s.pos.z - Z.z0 - 2, 0, GameMode.Adventure);
        await sleep(10);
        const obs = observe(p);
        proveCapture(adv);
        // a stick on the empty frame
        give(p, "minecraft:stick", 1, 0);
        p.selectedSlotIndex = 0;
        await sleep(3);
        let from = CAPTURE.calls.length;
        tapFrame(p, s);
        await waitFor(() => tap.calls.length >= 1, 20, 1);
        await sleep(2);
        if (obs) check("a stick on an empty frame: 'Hold a Snapshot to hang it here'", said(from, p, MSG.hold), CAPTURE.calls.slice(from));
        // our filmcam items that are not snapshots: exposed film and a camera get the same hint on an empty frame
        exposedFilm(p, { frames: 1, slot: 2 });
        await sleep(12);
        from = CAPTURE.calls.length;
        tapFrame(p, s, 2);
        await sleep(5);
        if (obs) check("exposed film on an empty Photo Frame: the hint, the film stays", said(from, p, MSG.hold) && slotOf(p, 2)?.typeId === "filmcam:exposed_film",
            CAPTURE.calls.slice(from).filter((c) => c.player === p.name));
        p.getComponent("minecraft:inventory").container.setItem(2, undefined);
        camera(p, { slot: 2 });
        await sleep(12);
        from = CAPTURE.calls.length;
        tapFrame(p, s, 2);
        await sleep(5);
        if (obs) check("a camera on an empty Photo Frame: the hint too (no raise: the tap is the frame's)", said(from, p, MSG.hold) && slotOf(p, 2)?.typeId === "filmcam:camera",
            CAPTURE.calls.slice(from).filter((c) => c.player === p.name));
        p.getComponent("minecraft:inventory").container.setItem(2, undefined);
        p.selectedSlotIndex = 0;
        // Adventure with a snapshot
        snapshot(adv, { process: "color", slot: 0 });
        await sleep(3);
        from = CAPTURE.calls.length;
        const n0 = tap.calls.length;
        tapFrame(adv, s);
        if (!await waitFor(() => tap.calls.length > n0, 20, 1)) {
            info("an Adventure-mode simulated player fired no block event", "frames.tap called with the press the engine would build");
            M.ENGINE.frames.tap(adv, { tick: system.currentTick, source: "block", action: "frame", kind: "snapshot", itemType: SNAPSHOT_IDS.color, slot: 0,
                data: snapOf(slotOf(adv, 0)), block: { typeId: FRAME_BLOCK, location: s.pos, dimension: DIM, face: "North", ref: blockAt(s.pos) }, sneaking: false, inputMode: "Touch" });
        }
        await sleep(3);
        check("Adventure + snapshot: nothing is hung, the snapshot stays in hand", M.ctx.kv.get(s.key) === undefined && slotOf(adv, 0)?.typeId === SNAPSHOT_IDS.color);
        if (obs) check("…with 'You can only look here'", said(from, adv, MSG.viewOnly), CAPTURE.calls.slice(from).filter((c) => c.player === adv.name));
        // a damaged snapshot: a good snap with a picture that doesn't decode
        const good = snapshot(p, { process: "color", slot: 1, select: false });
        const bad = new ItemStack(SNAPSHOT_IDS.color, 1);
        bad.setDynamicProperties({ "filmcam:snap": good.snap, "filmcam:pic": "P1:AAAA" });
        p.getComponent("minecraft:inventory").container.setItem(1, bad);
        p.selectedSlotIndex = 1;
        await sleep(12);
        from = CAPTURE.calls.length;
        tapFrame(p, s, 1);
        await sleep(5);
        check("a damaged snapshot is refused: no record, the item stays", M.ctx.kv.get(s.key) === undefined && slotOf(p, 1)?.typeId === SNAPSHOT_IDS.color);
        if (obs) check("…with 'This snapshot is damaged'", said(from, p, MSG.damaged), CAPTURE.calls.slice(from).filter((c) => c.player === p.name));
        // Adventure on a full frame: the viewer without [Take]
        p.getComponent("minecraft:inventory").container.setItem(1, undefined);
        await hang(p, s, "bw");
        const v0 = view.calls.length;
        give(adv, "minecraft:stick", 1, 0);
        adv.selectedSlotIndex = 0;
        await sleep(12);
        tapFrame(adv, s);
        if (!await waitFor(() => view.calls.length > v0, 20, 1)) {
            M.ENGINE.frames.tap(adv, { tick: system.currentTick, source: "block", action: "frame", kind: null, itemType: "minecraft:stick", slot: 0, data: undefined,
                block: { typeId: FRAME_BLOCK, location: s.pos, dimension: DIM, face: "North", ref: blockAt(s.pos) }, sneaking: false, inputMode: "Touch" });
        }
        const v = view.calls[view.calls.length - 1]?.args[1];
        check("Adventure on a full frame: the viewer without [Take the snapshot] (canTake false)", v?.canTake === false && v?.key === s.key, v && { canTake: v.canTake });
        check("Adventure can't take through the viewer either", M.ENGINE.frames.take(adv, s.key, identityOf(v?.record?.snap)) === false && !!M.ctx.kv.get(s.key));
    } finally {
        tap.restore(); view.restore(); captureEnd();
        await clear(s);
    }
}, { nocheats: true });

test("frames: take with a full inventory is refused ('Make room in your inventory'): the record stays, nothing drops", async () => {
    const s = spot(10, 4);
    try {
        build(s);
        const a = spawnSim("fr_full_a", s.pos.x - Z.x0, s.pos.z - Z.z0 - 2, 0);
        const b = spawnSim("fr_full_b", s.pos.x - Z.x0 + 1, s.pos.z - Z.z0 - 3, 0);
        await sleep(10);
        const obs = observe(b);
        const snap = await hang(a, s, "color");
        fillInventory(b);
        const from = CAPTURE.calls.length;
        const ok = M.ENGINE.frames.take(b, s.key, identityOf(snap.snap));
        await sleep(5);
        check("take → false; the record and the picture stay", ok === false && !!M.ctx.kv.get(s.key) && picAt(s.pos) === 2);
        check("nothing was dropped (decision 14)", itemsNear(s.centre, 4).length === 0, itemsNear(s.centre, 4).map((x) => x.typeId));
        if (obs) check("'Make room in your inventory' with random.click", said(from, b, MSG.invFull) && heard(from, b, "random.click"), CAPTURE.calls.slice(from).filter((c) => c.player === b.name));
    } finally {
        captureEnd();
        await clear(s);
    }
}, { nocheats: true });

test("frames: two players hang on one frame in the same tick — the first hangs, the second sees the viewer and keeps their snapshot", async () => {
    const s = spot(14, 4);
    const view = spy("viewer", "openFrame");
    try {
        build(s);
        const a = spawnSim("fr_race_a", s.pos.x - Z.x0, s.pos.z - Z.z0 - 2, 0);
        const b = spawnSim("fr_race_b", s.pos.x - Z.x0 + 1, s.pos.z - Z.z0 - 2, 0);
        await sleep(10);
        const sa = snapshot(a, { process: "color", slot: 0, fr: 1 });
        const sb = snapshot(b, { process: "bw", slot: 0, fr: 2 });
        await sleep(3);
        tapFrame(a, s);
        tapFrame(b, s);
        await sleep(5);
        const rec = readRecord(M.ctx.kv.get(s.key));
        const aHung = rec?.byId === a.id, bHung = rec?.byId === b.id;
        check("exactly one snapshot hangs", !!rec && (aHung !== bHung), rec && { byId: rec.byId });
        const loser = aHung ? b : a, winnerSnap = aHung ? sa : sb, loserSnap = aHung ? sb : sa;
        check("the record holds the winner's snapshot", JSON.stringify(rec?.snap) === winnerSnap.snap);
        check("the other player keeps their snapshot", snapOf(slotOf(loser, 0)) === loserSnap.snap);
        check("…and sees the frame viewer of the hung one", view.calls.some((c) => c.args[0].id === loser.id && c.args[1].key === s.key), view.calls.map((c) => c.args[0].name));
    } finally {
        view.restore();
        await clear(s);
    }
}, { nocheats: true });

// ── removal ────────────────────────────────────────────────────────────────────

test("frames: a player breaks a full frame — the snapshot goes into their inventory (entitySource); a full inventory cancels the break with the hint", async () => {
    const s = spot(18, 4), s2 = spot(22, 4), s3 = spot(26, 4);
    const breaks = spyBreaks();
    /** the ticks of the three events of one player's break of s (the design's assumption: one tick) */
    const ticks = { before: [], after: [] };
    const offs = [
        M.ctx.on("before.playerBreakBlock", (ev) => { try { if (samePos(ev.block.location, s.pos)) ticks.before.push(system.currentTick); } catch { /* */ } }, "test"),
        M.ctx.on("after.playerBreakBlock", (ev) => { try { if (samePos(ev.block.location, s.pos)) ticks.after.push(system.currentTick); } catch { /* */ } }, "test"),
    ];
    try {
        build(s); build(s2); build(s3);
        const a = spawnSim("fr_brk_a", s.pos.x - Z.x0, s.pos.z - Z.z0 - 3, 0);
        await sleep(10);
        const snap = await hang(a, s, "ir");
        await breakAt(a, s.pos);
        await waitFor(() => typeAt(s.pos) === AIR, 80, 2);
        try { a.stopBreakingBlock(); } catch { /* done */ }
        await sleep(5);
        const got = invItems(a).find((it) => it.typeId === SNAPSHOT_IDS.ir);
        check("survival break: the frame is gone and its record with it", typeAt(s.pos) === AIR && M.ctx.kv.get(s.key) === undefined && !M.ctx.frames.index.has(s.key), typeAt(s.pos));
        const ob = breaks.at(s.pos).map((c) => c.tick);
        // before.playerBreakBlock (the last one: a held break repeats it until the block goes), onBreak, after.playerBreakBlock
        const tb = ticks.before[ticks.before.length - 1];
        check("the break's before-event, the frame's onBreak and the after-event come in the same tick", ob.length === 1 && ticks.after.length === 1 &&
            tb === ob[0] && ob[0] === ticks.after[0], { before: ticks.before, onBreak: ob, after: ticks.after });
        check("…the snapshot is in the breaker's inventory, byte-exact", !!got && snapOf(got) === snap.snap && picOfItem(got) === snap.pic);
        const drops = itemsNear(s.centre, 4);
        check("…no snapshot dropped; the frame item drops by the block's loot (survival)", !drops.some((d) => d.typeId?.startsWith("filmcam:snapshot")) &&
            (drops.some((d) => d.typeId === FRAME_BLOCK) || invItems(a).some((it) => it.typeId === FRAME_BLOCK)), drops.map((d) => d.typeId));
        killItems();
        // creative break
        const c = spawnSim("fr_brk_c", s2.pos.x - Z.x0, s2.pos.z - Z.z0 - 3, 0, GameMode.Creative);
        await sleep(10);
        const snap2 = await hang(c, s2, "bw");
        await breakAt(c, s2.pos);
        await waitFor(() => typeAt(s2.pos) === AIR, 40, 1);
        await sleep(5);
        check("creative break: delivered to the breaker, record deleted", invItems(c).some((it) => snapOf(it) === snap2.snap) && M.ctx.kv.get(s2.key) === undefined);
        check("…and nothing drops in creative", itemsNear(s2.centre, 4).length === 0, itemsNear(s2.centre, 4).map((d) => d.typeId));
        // full inventory: the break is cancelled
        const f = spawnSim("fr_brk_f", s3.pos.x - Z.x0, s3.pos.z - Z.z0 - 3, 0);
        await sleep(10);
        const obs = observe(f);
        await hang(f, s3, "color");
        fillInventory(f);
        const from = CAPTURE.calls.length;
        await breakAt(f, s3.pos);
        await sleep(40);
        try { f.stopBreakingBlock(); } catch { /* */ }
        await sleep(3);
        check("full inventory: the break is cancelled, the frame and its record stay", typeAt(s3.pos) === FRAME_BLOCK && !!M.ctx.kv.get(s3.key) && picAt(s3.pos) === 2, typeAt(s3.pos));
        if (obs) {
            const lines = actionbarWith(from, f.name, MSG.invFull);
            check("…with 'Make room in your inventory' (at most once per 20 ticks while the break repeats)", lines.length >= 1 && lines.length <= 3, lines.length);
        }
        check("…and nothing dropped", itemsNear(s3.centre, 4).length === 0);
    } finally {
        for (const off of offs) off();
        breaks.restore();
        captureEnd();
        await clear(s, s2, s3);
    }
}, { nocheats: true });

test("frames: removed by a command with a player near — /setblock destroy and /fill drop the snapshot at the frame (decision 19); a frame replaced by a frame keeps its record", async () => {
    const s = spot(2, 14), s2 = spot(6, 14), s3 = spot(10, 14), s4 = spot(13, 14);
    const breaks = spyBreaks();
    let paused = null;
    try {
        build(s); build(s2); build(s3); build(s4);
        const a = spawnSim("fr_cmd_a", s.pos.x - Z.x0, s.pos.z - Z.z0 - 2, 0);
        await sleep(10);
        const snaps = [];
        for (const [sp, process, name] of [[s, "color", "Field"], [s2, "night", undefined], [s3, "bw", undefined], [s4, "ir", undefined]]) {
            a.teleport({ x: sp.pos.x + 0.5, y: Y, z: sp.pos.z - 1.5 });
            await sleep(2);
            snaps.push(await hang(a, sp, process, { name }));
        }
        const [snap, snap2, snap3, snap4] = snaps;
        check("four snapshots hung", [s, s2, s3, s4].every((sp) => !!M.ctx.kv.get(sp.key)), [s, s2, s3, s4].map((sp) => !!M.ctx.kv.get(sp.key)));
        standBy(a, s);
        await sleep(5);
        cmd(`setblock ${s.pos.x} ${s.pos.y} ${s.pos.z} air destroy`);
        await waitFor(() => M.ctx.kv.get(s.key) === undefined, 20, 1);
        await sleep(3);
        let drops = itemsNear(s.centre, 2.5);
        const d1 = drops.find((d) => d.typeId === SNAPSHOT_IDS.color);
        check("/setblock destroy: the record is deleted and the snapshot drops at the frame, byte-exact with its name", M.ctx.kv.get(s.key) === undefined && !!d1 &&
            d1.snap === snap.snap && d1.pic === snap.pic && d1.name === "Field", drops.map((d) => [d.typeId, d.name]));
        check("…next to the frame's centre", !!d1 && Math.abs(d1.loc.x - s.centre.x) < 1.5 && Math.abs(d1.loc.z - s.centre.z) < 1.5, d1?.loc);
        check("…and destroy mode drops the frame item too (its loot)", drops.some((d) => d.typeId === FRAME_BLOCK), drops.map((d) => d.typeId));
        standBy(a, s2);
        await sleep(3);
        cmd(`fill ${s2.pos.x} ${s2.pos.y} ${s2.pos.z} ${s2.pos.x} ${s2.pos.y} ${s2.pos.z} air`);
        await waitFor(() => M.ctx.kv.get(s2.key) === undefined, 20, 1);
        await sleep(3);
        drops = itemsNear(s2.centre, 2.5);
        check("/fill: the snapshot drops at the frame, the record is deleted", M.ctx.kv.get(s2.key) === undefined && drops.some((d) => d.snap === snap2.snap), drops.map((d) => d.typeId));
        killItems();
        // replaced by itself, destroy mode: onBreak fires with e.block = our frame → the record stays, pic repaired at once
        cmd(`setblock ${s3.pos.x} ${s3.pos.y} ${s3.pos.z} ${FRAME_BLOCK} ["minecraft:block_face"="north","filmcam:pic"=0] destroy`);
        await sleep(5);
        check("/setblock destroy by a frame: onBreak sees our frame — the record stays, pic is repaired to Black & White (1) at once",
            !!M.ctx.kv.get(s3.key) && typeAt(s3.pos) === FRAME_BLOCK && picAt(s3.pos) === 1, { pic: picAt(s3.pos), record: !!M.ctx.kv.get(s3.key) });
        check("…onBreak fired once for it, with the new block being our frame", breaks.at(s3.pos).length === 1 && breaks.at(s3.pos)[0].typeId === FRAME_BLOCK, breaks.at(s3.pos));
        check("…and no snapshot dropped there", !itemsNear(s3.centre, 2.5).some((d) => d.snap === snap3.snap), itemsNear(s3.centre, 2.5).map((d) => d.typeId));
        // replace mode by the same block is only a state change for the engine (no onBreak, unlike destroy): the record
        // stays and nothing repaints pic until the poll does — with the poll paused, nothing at all may happen
        paused = pausePoll();
        cmd(`setblock ${s4.pos.x} ${s4.pos.y} ${s4.pos.z} ${FRAME_BLOCK} ["minecraft:block_face"="north","filmcam:pic"=0] replace`);
        await sleep(5);
        check("/setblock replace by a frame: the record stays", !!M.ctx.kv.get(s4.key) && typeAt(s4.pos) === FRAME_BLOCK);
        check("…it fires NO onBreak: pic is still 0 five ticks later (the poll paused)", breaks.at(s4.pos).length === 0 && picAt(s4.pos) === 0,
            { onBreak: breaks.at(s4.pos).length, pic: picAt(s4.pos), pollSkipped: paused.skipped });
        paused.restore();
        paused = null;
        await waitFor(() => picAt(s4.pos) === 4, POLL_WAIT, 2);
        check("…and the poll repairs pic to IR (4)", picAt(s4.pos) === 4, picAt(s4.pos));
        check("…nothing dropped", !itemsNear(s4.centre, 2.5).some((d) => d.snap === snap4.snap));
    } finally {
        paused?.restore();
        breaks.restore();
        await clear(s, s2, s3, s4);
    }
}, { nocheats: true });

test("frames: a foreign setPermutation (no onBreak) — the snapshot stays while nobody is near, then the poll hands it to the player who comes", async () => {
    const s = spot(14, 14);
    try {
        build(s);
        const a = spawnSim("fr_perm_a", s.pos.x - Z.x0, s.pos.z - Z.z0 - 2, 0);
        await sleep(10);
        const snap = await hang(a, s, "color");
        a.teleport({ x: Z.x0 + 30.5, y: Y, z: Z.z0 + 2.5 });
        blockAt(s.pos)?.setPermutation(BlockPermutation.resolve("minecraft:stone"));
        await sleep(2);
        check("the record outlives the block for now (no onBreak for setPermutation, F29)", !!M.ctx.kv.get(s.key));
        await sleep(POLL_WAIT);
        check("nobody within 8 blocks: the record stays, nothing lies on the ground", !!M.ctx.kv.get(s.key) && M.ctx.frames.index.has(s.key) && itemsNear(s.centre, 3).length === 0);
        const t0 = system.currentTick;
        const obs = observe(a);
        const from = CAPTURE.calls.length;
        a.teleport({ x: s.pos.x + 0.5, y: Y, z: s.pos.z - 4.5 });
        await waitFor(() => M.ctx.kv.get(s.key) === undefined, POLL_WAIT, 2);
        const took = system.currentTick - t0;
        await sleep(3);
        const drops = itemsNear(s.centre, 3);
        const got = carried(a, snap);
        check("the poll removed the record (two wrong readings, re-read 5 ticks apart)", M.ctx.kv.get(s.key) === undefined && !M.ctx.frames.index.has(s.key), { took });
        check("…and the snapshot is in that player's inventory, once, nothing on the ground", got === 1 && !drops.some((d) => d.snap === snap.snap), { got, drops: drops.map((d) => d.typeId) });
        if (obs) check("…and tells that player: 'You got the snapshot from a broken Photo Frame'", said(from, a, MSG.handed), CAPTURE.calls.slice(from).filter((c) => c.kind === "actionbar").map((c) => JSON.stringify(c.value).slice(0, 80)));
        info("ticks from the player's coming to the removal", took);
    } finally {
        captureEnd();
        await clear(s);
    }
}, { nocheats: true });

test("frames: lost support pops the frame (decision 22) — a player breaks the wall, an explosion, /setblock air on the wall (the poll), an empty frame on tap", async () => {
    const sA = spot(2, 24), sB = spot(5, 24), sC = spot(9, 24), sC2 = spot(10, 24), sD = spot(14, 24), sE = spot(17, 24);
    const sounds = spySounds();
    const region = [];
    let paused = null;
    try {
        build(sA); build(sB); build(sD); build(sE);
        build(sC, { wall: "minecraft:dirt" });
        build(sC2, { wall: "minecraft:dirt" }); // an empty frame next to the full one: it pops in the explosion too
        const c = spawnSim("fr_sup_c", sA.pos.x - Z.x0, sA.pos.z - Z.z0 - 3, 0, GameMode.Creative);
        await sleep(10);
        const snapA = await hang(c, sA, "color");
        // A: a player breaks the wall behind a full frame
        c.teleport({ x: sA.wall.x + 2.5, y: Y, z: sA.wall.z + 0.5 });
        await sleep(3);
        c.breakBlock(sA.wall, Direction.East);
        await waitFor(() => typeAt(sA.pos) === AIR, 20, 1);
        await sleep(3);
        let drops = itemsNear(sA.centre, 2.5);
        check("a player's break of the wall: 1 tick later the frame pops (air)", typeAt(sA.wall) === AIR && typeAt(sA.pos) === AIR, { wall: typeAt(sA.wall), frame: typeAt(sA.pos) });
        check("…the frame item and the snapshot drop at the frame, the record is deleted", drops.some((d) => d.typeId === FRAME_BLOCK) &&
            drops.some((d) => d.snap === snapA.snap) && M.ctx.kv.get(sA.key) === undefined, drops.map((d) => d.typeId));
        check("…with block.itemframe.break", sounds.calls.some((x) => x.id === SOUND.pop && near(x.loc, sA.centre)), sounds.calls.map((x) => x.id));
        killItems();
        // B: an empty frame pops too
        c.teleport({ x: sB.wall.x + 2.5, y: Y, z: sB.wall.z + 0.5 });
        await sleep(3);
        c.breakBlock(sB.wall, Direction.East);
        await waitFor(() => typeAt(sB.pos) === AIR, 20, 1);
        await sleep(3);
        drops = itemsNear(sB.centre, 2.5);
        check("an empty frame pops when its wall is broken: the frame item only", typeAt(sB.pos) === AIR && drops.filter((d) => d.typeId === FRAME_BLOCK).length === 1 &&
            !drops.some((d) => d.typeId?.startsWith("filmcam:snapshot")), drops.map((d) => d.typeId));
        killItems();
        // D: /setblock air on the wall (no event) → the poll pops the full frame
        c.teleport({ x: sD.pos.x + 0.5, y: Y, z: sD.pos.z - 1.5 });
        await sleep(3);
        const snapD = await hang(c, sD, "night");
        c.teleport({ x: Z.x0 + 30.5, y: Y, z: Z.z0 + 2.5 });
        // the poll paused: within these ticks only an event could pop the frame (a support check runs 1 tick later),
        // and the poll — which pops at its first visit — can't race the check
        paused = pausePoll();
        cmd(`setblock ${sD.wall.x} ${sD.wall.y} ${sD.wall.z} air`);
        await sleep(5);
        check("/setblock air on the wall: the frame floats for now (no event, F29)", typeAt(sD.pos) === FRAME_BLOCK && typeAt(sD.wall) === AIR,
            { frame: typeAt(sD.pos), wall: typeAt(sD.wall), pollSkipped: paused.skipped });
        paused.restore();
        paused = null;
        const polls0 = frameInternals.engine?.stats.waiting ?? 0;
        await waitFor(() => (frameInternals.engine?.stats.waiting ?? 0) > polls0, POLL_WAIT, 2);
        await sleep(POLL_WAIT);
        check("…and it stays up with its snapshot while nobody is near", typeAt(sD.pos) === FRAME_BLOCK && M.ctx.kv.get(sD.key) !== undefined && !itemsNear(sD.centre, 3).length,
            { frame: typeAt(sD.pos), waiting: (frameInternals.engine?.stats.waiting ?? 0) - polls0, drops: itemsNear(sD.centre, 3).map((d) => d.typeId) });
        standBy(c, sD);
        await waitFor(() => typeAt(sD.pos) === AIR, POLL_WAIT, 2);
        await sleep(3);
        drops = itemsNear(sD.centre, 2.5);
        check("…a player comes: the poll pops it, the frame item drops, the snapshot is in their inventory, once, the record is deleted", typeAt(sD.pos) === AIR && drops.some((d) => d.typeId === FRAME_BLOCK) &&
            carried(c, snapD) === 1 && !drops.some((d) => d.snap === snapD.snap) && M.ctx.kv.get(sD.key) === undefined, { carried: carried(c, snapD), drops: drops.map((d) => d.typeId) });
        killItems();
        // E: an empty frame left floating by a command pops when tapped
        cmd(`setblock ${sE.wall.x} ${sE.wall.y} ${sE.wall.z} air`);
        const p = spawnSim("fr_sup_p", sE.pos.x - Z.x0, sE.pos.z - Z.z0 - 3, 0);
        await sleep(10);
        give(p, "minecraft:stick", 1, 0);
        p.selectedSlotIndex = 0;
        await sleep(3);
        tapFrame(p, sE);
        await waitFor(() => typeAt(sE.pos) === AIR, 20, 1);
        await sleep(3);
        drops = itemsNear(sE.centre, 2.5);
        check("an empty floating frame pops on a tap (the frame item drops)", typeAt(sE.pos) === AIR && drops.some((d) => d.typeId === FRAME_BLOCK), drops.map((d) => d.typeId));
        killItems();
        // C: an explosion behind a dirt wall (the frame itself is explosion-proof)
        c.teleport({ x: sC.pos.x + 0.5, y: Y, z: sC.pos.z - 1.5 });
        await sleep(3);
        const snapC = await hang(c, sC, "ir");
        c.teleport({ x: Z.x0 + 30.5, y: Y, z: Z.z0 + 2.5 });
        p.teleport({ x: Z.x0 + 29.5, y: Y, z: Z.z0 + 2.5 });
        for (let dx = -3; dx <= 4; dx++) for (let dy = -2; dy <= 3; dy++) for (let dz = -1; dz <= 5; dz++) {
            const q = { x: sC.pos.x + dx, y: Y + dy, z: sC.pos.z + dz };
            if ((dx === 0 || dx === 1) && dy === 0 && (dz === 0 || dz === 1)) continue; // the two frames and their walls
            const b = blockAt(q);
            if (b) region.push({ q, perm: b.permutation });
        }
        await sleep(2);
        const pops0 = frameInternals.engine?.stats.popped ?? 0;
        dim.createExplosion({ x: sC.wall.x + 1, y: Y + 0.5, z: sC.wall.z + 1.5 }, 2, { breaksBlocks: true });
        await waitFor(() => typeAt(sC2.pos) === AIR, 20, 1);
        await sleep(3);
        drops = itemsNear(sC.centre, 3);
        check("an explosion breaks the wall, nobody near: the full frame stays up with its snapshot", typeAt(sC.wall) !== "minecraft:dirt" && typeAt(sC.pos) === FRAME_BLOCK && M.ctx.kv.get(sC.key) !== undefined,
            { wall: typeAt(sC.wall), frame: typeAt(sC.pos) });
        check("…and no snapshot lies there", !drops.some((d) => d.snap === snapC.snap), drops.map((d) => d.typeId));
        check("…the empty frame next to it pops (blockExplode → 1 tick later) and its item drops", typeAt(sC2.wall) !== "minecraft:dirt" && typeAt(sC2.pos) === AIR &&
            itemsNear({ x: sC.centre.x + 0.5, y: sC.centre.y, z: sC.centre.z }, 3).filter((d) => d.typeId === FRAME_BLOCK).length === 1 &&
            (frameInternals.engine?.stats.popped ?? 0) - pops0 === 1,
            { wall: typeAt(sC2.wall), frame: typeAt(sC2.pos), pops: (frameInternals.engine?.stats.popped ?? 0) - pops0, drops: drops.map((d) => d.typeId) });
        standBy(c, sC);
        await waitFor(() => M.ctx.kv.get(sC.key) === undefined, POLL_WAIT, 2);
        await sleep(3);
        check("…a player comes: the full frame pops and its snapshot is in their inventory, once", typeAt(sC.pos) === AIR && M.ctx.kv.get(sC.key) === undefined && carried(c, snapC) === 1 && !itemsNear(sC.centre, 6).some((d) => d.snap === snapC.snap),
            { carried: carried(c, snapC), drops: itemsNear(sC.centre, 6).map((d) => d.typeId) });
    } finally {
        paused?.restore();
        sounds.restore();
        for (const r of region) { try { const b = blockAt(r.q); if (b && b.typeId !== r.perm.type.id) b.setPermutation(r.perm); } catch { /* */ } }
        await clear(sA, sB, sC, sC2, sD, sE);
    }
}, { nocheats: true });

// ── repair, adoption ───────────────────────────────────────────────────────────

test("frames: the poll repairs a wrong picture from the record; a picture without a record (/clone) is repaired on tap ('This frame is empty')", async () => {
    const s = spot(22, 14), s2 = spot(25, 14);
    try {
        build(s); build(s2, { pic: 3 });
        const a = spawnSim("fr_rep_a", s.pos.x - Z.x0, s.pos.z - Z.z0 - 2, 0);
        await sleep(10);
        await hang(a, s, "color");
        const b = blockAt(s.pos);
        b?.setPermutation(b.permutation.withState("filmcam:pic", 4));
        check("someone set the picture to IR", picAt(s.pos) === 4);
        await waitFor(() => picAt(s.pos) === 2, POLL_WAIT, 2);
        check("the poll repaired it from the record (color = 2)", picAt(s.pos) === 2, picAt(s.pos));
        // a frame showing a picture with no record behind it
        const obs = observe(a);
        give(a, "minecraft:stick", 1, 0);
        a.selectedSlotIndex = 0;
        a.teleport({ x: s2.pos.x + 0.5, y: Y, z: s2.pos.z - 1.5 });
        await sleep(12);
        const from = CAPTURE.calls.length;
        tapFrame(a, s2);
        await waitFor(() => picAt(s2.pos) === 0, 20, 1);
        check("a tap repairs a picture without a record to empty (pic 0)", picAt(s2.pos) === 0 && M.ctx.kv.get(s2.key) === undefined, picAt(s2.pos));
        if (obs) check("…and says 'This frame is empty'", said(from, a, MSG.empty), CAPTURE.calls.slice(from).filter((c) => c.player === a.name));
    } finally {
        captureEnd();
        await clear(s, s2);
    }
}, { nocheats: true });

test("frames: adoption — a frame a player places where a record outlived its block shows that record at once", async () => {
    const s = spot(28, 14);
    try {
        build(s, { frame: false });
        const a = spawnSim("fr_adopt", s.pos.x - Z.x0, s.pos.z - Z.z0 - 2, 0);
        await sleep(10);
        give(a, FRAME_BLOCK, 1, 0);
        a.selectedSlotIndex = 0;
        await sleep(3);
        // a record left without its block (as after a foreign setPermutation the poll has not settled)
        M.ctx.kv.set(s.key, smallRecord("ir", "-77", "Someone"));
        M.inject.reloadWorldStore();
        const adopted0 = frameInternals.engine?.stats.adopted ?? 0;
        a.useItemInSlotOnBlock(0, s.wall, Direction.North, { x: 0.5, y: 0.5, z: 0 });
        await waitFor(() => typeAt(s.pos) === FRAME_BLOCK, 10, 1);
        await sleep(2);
        check("the player placed a frame on the wall (block_face north)", typeAt(s.pos) === FRAME_BLOCK && faceAt(s.pos) === "north", { type: typeAt(s.pos), face: faceAt(s.pos) });
        check("it adopted the record: pic = IR (4), the record kept", picAt(s.pos) === 4 && readRecord(M.ctx.kv.get(s.key))?.byId === "-77", picAt(s.pos));
        // the poll adopts too (within 40 ticks): only after.playerPlaceBlock counts in stats.adopted
        check("…at once, by the placement's event (after.playerPlaceBlock), not by a later poll", (frameInternals.engine?.stats.adopted ?? 0) === adopted0 + 1,
            { adopted: (frameInternals.engine?.stats.adopted ?? 0) - adopted0 });
    } finally {
        await clear(s);
    }
}, { nocheats: true });

// ── caps ───────────────────────────────────────────────────────────────────────

test("frames: caps — 32 per hanger and 128 per world refuse with 'Photo Frame limit reached: N'; the snapshot stays in hand", async () => {
    const s = spot(2, 28);
    const far = [];
    try {
        build(s);
        const a = spawnSim("fr_cap_a", s.pos.x - Z.x0, s.pos.z - Z.z0 - 2, 0);
        const b = spawnSim("fr_cap_b", s.pos.x - Z.x0 + 1, s.pos.z - Z.z0 - 2, 0);
        await sleep(10);
        const obs = observe(a);
        proveCapture(b);
        // 32 records of a, far away in unloaded chunks (the poll leaves those alone)
        const put = (i, byId, by) => {
            const k = frameKey({ dim: DIM, x: 100000 + 2 * i, y: 64, z: 100000 });
            M.ctx.kv.set(k, smallRecord("bw", byId, by, i));
            far.push(k);
        };
        for (let i = 0; i < 32; i++) put(i, a.id, a.name);
        M.inject.reloadWorldStore();
        snapshot(a, { process: "color", slot: 0 });
        await sleep(3);
        let from = CAPTURE.calls.length;
        tapFrame(a, s);
        await sleep(5);
        check("the 33rd frame of one hanger is refused: no record, the snapshot stays", M.ctx.kv.get(s.key) === undefined && slotOf(a, 0)?.typeId === SNAPSHOT_IDS.color);
        if (obs) {
            const l = actionbarWith(from, a.name, MSG.limit)[0];
            check("…with 'Photo Frame limit reached: 32'", JSON.stringify(l?.value ?? "").includes("\"32\""), l?.value);
        }
        // the world cap: 128 records in all
        for (let i = 32; i < 128; i++) put(i, `-${1000 + (i % 7)}`, "Other");
        M.inject.reloadWorldStore();
        check("128 records in the index", frameCount(M.ctx.frames) === 128, frameCount(M.ctx.frames));
        snapshot(b, { process: "night", slot: 0 });
        await sleep(3);
        from = CAPTURE.calls.length;
        tapFrame(b, s);
        await sleep(5);
        check("the 129th frame of the world is refused for anyone", M.ctx.kv.get(s.key) === undefined && slotOf(b, 0)?.typeId === SNAPSHOT_IDS.night);
        if (obs) {
            const l = actionbarWith(from, b.name, MSG.limit)[0];
            check("…with 'Photo Frame limit reached: 128'", JSON.stringify(l?.value ?? "").includes("\"128\""), l?.value);
        }
        // one frame freed → the hang goes through
        for (const k of far.splice(0, 97)) M.ctx.kv.set(k, undefined);
        M.inject.reloadWorldStore();
        await sleep(12);
        tapFrame(b, s);
        await waitFor(() => !!M.ctx.kv.get(s.key), 20, 1);
        check("below the caps again: the hang goes through", readRecord(M.ctx.kv.get(s.key))?.byId === b.id);
    } finally {
        captureEnd();
        for (const k of far) { try { M.ctx.kv.set(k, undefined); } catch { /* */ } }
        await clear(s);
    }
}, { nocheats: true });

// ── vanilla item frames (decision 16; the press router) ────────────────────────

test("frames: vanilla item frames — exposed film and a camera with frames are refused with the hint; a snapshot goes in with a one-time hint", async () => {
    const v1 = spot(8, 28), v2 = spot(11, 28), v3 = spot(14, 28), v4 = spot(17, 28);
    const vframe = (s, kind = "minecraft:frame") => {
        dim.setBlockType(s.wall, "minecraft:stone");
        blockAt(s.pos)?.setPermutation(BlockPermutation.resolve(kind, { facing_direction: 2 })); // 2 = north
    };
    try {
        vframe(v1); vframe(v2); vframe(v3); vframe(v4, "minecraft:glow_frame");
        const p = spawnSim("fr_van", v1.pos.x - Z.x0, v1.pos.z - Z.z0 - 2, 0);
        await sleep(10);
        const obs = observe(p);
        exposedFilm(p, { frames: 1, slot: 0 });
        await sleep(3);
        let from = CAPTURE.calls.length;
        tapFrame(p, v1);
        await sleep(5);
        check("exposed film on an item frame: refused, the film stays in hand", slotOf(p, 0)?.typeId === "filmcam:exposed_film", slotOf(p, 0)?.typeId);
        if (obs) check("…with 'Item frames don't take exposed film or a camera with frames' + random.click", said(from, p, MSG.vframeRefused) && heard(from, p, "random.click"),
            CAPTURE.calls.slice(from).filter((c) => c.player === p.name));
        p.getComponent("minecraft:inventory").container.setItem(0, undefined);
        loadedCamera(p, { shot: 1, slot: 0 });
        await sleep(12);
        from = CAPTURE.calls.length;
        tapFrame(p, v1);
        await sleep(5);
        check("a camera with a shot frame: refused, the camera stays in hand", slotOf(p, 0)?.typeId === "filmcam:camera");
        if (obs) check("…with the same hint", said(from, p, MSG.vframeRefused));
        // a camera without frames goes in (nothing in the world store depends on it)
        p.getComponent("minecraft:inventory").container.setItem(0, undefined);
        camera(p, { slot: 0 });
        p.teleport({ x: v2.pos.x + 0.5, y: Y, z: v2.pos.z - 1.5 });
        await sleep(12);
        tapFrame(p, v2);
        await sleep(5);
        check("a camera without frames is not refused (it goes into the item frame)", slotOf(p, 0) === undefined, slotOf(p, 0)?.typeId);
        // a snapshot goes in, with the hint once
        snapshot(p, { process: "color", slot: 0 });
        p.teleport({ x: v3.pos.x + 0.5, y: Y, z: v3.pos.z - 1.5 });
        await sleep(12);
        from = CAPTURE.calls.length;
        tapFrame(p, v3);
        await sleep(5);
        check("a snapshot goes into an item frame (icon only)", slotOf(p, 0) === undefined, slotOf(p, 0)?.typeId);
        if (obs) check("…with 'Hang it in a Photo Frame to see the picture'", said(from, p, MSG.vframeSnapshot), CAPTURE.calls.slice(from).filter((c) => c.player === p.name));
        snapshot(p, { process: "bw", slot: 0 });
        p.teleport({ x: v4.pos.x + 0.5, y: Y, z: v4.pos.z - 1.5 });
        await sleep(12);
        from = CAPTURE.calls.length;
        tapFrame(p, v4);
        await sleep(5);
        check("a second snapshot goes into a glow frame", slotOf(p, 0) === undefined);
        if (obs) check("…without the hint again (one-time)", !said(from, p, MSG.vframeSnapshot), CAPTURE.calls.slice(from).filter((c) => c.player === p.name));
    } finally {
        captureEnd();
        for (const s of [v1, v2, v3, v4]) { try { cmd(`setblock ${s.pos.x} ${s.pos.y} ${s.pos.z} air destroy`); } catch { /* */ } }
        await sleep(3);
        await clear(v1, v2, v3, v4);
    }
}, { nocheats: true });

// ── /filmcam:frames data ───────────────────────────────────────────────────────

test("frames: /filmcam:frames data — frameList lists the record; the operator's take (adminTake) moves the snapshot to their inventory, refused when full", async () => {
    const s = spot(22, 28);
    try {
        build(s);
        const a = spawnSim("fr_adm_a", s.pos.x - Z.x0, s.pos.z - Z.z0 - 2, 0);
        const op = spawnSim("fr_adm_op", s.pos.x - Z.x0 + 3, s.pos.z - Z.z0 - 4, 0, GameMode.Adventure);
        makeOperator(op);
        await sleep(10);
        const snap = await hang(a, s, "night");
        const list = frameList(M.ctx.frames);
        const e = list.find((x) => x.key === s.key);
        // the size is the record's own (v0.2: a P2 picture makes it far smaller than v0.1's 1–8 KB P1 records)
        check("frameList: n, dimension, x y z, hanger and size", !!e && e.n >= 1 && e.dim === DIM && e.x === s.pos.x && e.y === s.pos.y && e.z === s.pos.z &&
            e.byId === a.id && e.by === a.name && e.bytes === utf8Bytes(String(M.ctx.kv.get(s.key))) && e.bytes > 300, e);
        fillInventory(op);
        let r = M.ENGINE.frames.adminTake(op, s.key);
        check("a full inventory: refused (inv_full), the record stays", r.ok === false && r.outcome === "inv_full" && !!M.ctx.kv.get(s.key), r);
        op.getComponent("minecraft:inventory").container.clearAll();
        r = M.ENGINE.frames.adminTake(op, s.key);
        await sleep(2);
        check("the operator's take (even in Adventure): taken, into their inventory", r.ok === true && r.outcome === "taken" &&
            invItems(op).some((it) => snapOf(it) === snap.snap), { ok: r.ok, outcome: r.outcome });
        check("…the frame is empty again", M.ctx.kv.get(s.key) === undefined && picAt(s.pos) === 0);
        check("an unknown key: gone", M.ENGINE.frames.adminTake(op, "filmcam:pf|x").outcome === "gone");
    } finally {
        await clear(s);
    }
}, { nocheats: true });

// ── the onBreak context ────────────────────────────────────────────────────────

test("frames: onBreak runs outside restricted mode (the delivery happens inside it), and an empty frame's removal leaves no record", async () => {
    const s = spot(28, 24);
    const probeAt = { x: s.pos.x, y: Y + 2, z: s.pos.z }; // a scratch cell above the frame
    const orig = M.ENGINE.frames.onBreak;
    let probe = "not called";
    let wrote = "not tried";
    try {
        build(s);
        const p = spawnSim("fr_ob", s.pos.x - Z.x0, s.pos.z - Z.z0 - 3, 0);
        await sleep(10);
        M.ENGINE.frames.onBreak = (e) => {
            probe = readOnlyProbe(p);
            try { dim.setBlockType(probeAt, "minecraft:stone"); wrote = "ok"; } catch (err) { wrote = String(err); }
            return orig(e);
        };
        dim.setBlockType(s.pos, AIR);
        await waitFor(() => probe !== "not called", 10, 1);
        check("onBreak was called for a script removal", probe !== "not called");
        check("inside onBreak the restricted-mode probe stays quiet (addItem / spawnItem are allowed there)", probe === null, probe);
        check("…and a block write (setBlockType) works inside onBreak", wrote === "ok" && typeAt(probeAt) === "minecraft:stone", { wrote, type: typeAt(probeAt) });
        check("no record appeared for the empty frame", M.ctx.kv.get(s.key) === undefined);
    } finally {
        M.ENGINE.frames.onBreak = orig;
        try { dim.setBlockType(probeAt, AIR); } catch { /* */ }
        await clear(s);
    }
}, { nocheats: true });

test("frames: a script's setBlockType of a frame over a full frame fires no onBreak and resets the frame's states; the poll repairs the picture", async () => {
    const s = spot(25, 24);
    const breaks = spyBreaks();
    let paused = null;
    try {
        build(s);
        const a = spawnSim("fr_sbt", s.pos.x - Z.x0, s.pos.z - Z.z0 - 2, 0);
        await sleep(10);
        await hang(a, s, "color");
        check("hung (pic 2, face north)", !!M.ctx.kv.get(s.key) && picAt(s.pos) === 2 && faceAt(s.pos) === "north");
        paused = pausePoll();
        dim.setBlockType(s.pos, FRAME_BLOCK);
        await sleep(5);
        check("setBlockType(frame) over our frame fires no onBreak (the record stays)", breaks.at(s.pos).length === 0 && !!M.ctx.kv.get(s.key) && typeAt(s.pos) === FRAME_BLOCK,
            { onBreak: breaks.at(s.pos).length, type: typeAt(s.pos) });
        check("…and resets the states to the defaults: pic 0, block_face 'down'", picAt(s.pos) === 0 && faceAt(s.pos) === "down", { pic: picAt(s.pos), face: faceAt(s.pos) });
        paused.restore();
        paused = null;
        await waitFor(() => picAt(s.pos) === 2, POLL_WAIT, 2);
        check("the poll repairs the picture from the record (a 'down' frame has no side support to lose)", picAt(s.pos) === 2 && typeAt(s.pos) === FRAME_BLOCK, picAt(s.pos));
    } finally {
        paused?.restore();
        breaks.restore();
        await clear(s);
    }
}, { nocheats: true });

test("frames: dup over loss — a snapshot that can't be dropped keeps its record; a write refused with no player near is no failure", async () => {
    const s = spot(19, 30), s2 = spot(22, 30);
    const restores = [];
    try {
        build(s); build(s2);
        const a = spawnSim("fr_dup", s.pos.x - Z.x0, s.pos.z - Z.z0 - 2, 0);
        await sleep(10);
        const snap = await hang(a, s, "bw");
        a.teleport({ x: s2.pos.x + 0.5, y: Y, z: s2.pos.z - 1.5 });
        await sleep(2);
        const snap2 = await hang(a, s2, "night");
        standBy(a, s);
        await sleep(3);
        const paused = pausePoll(); // the poll hands the snapshot over without a drop: not before the check
        restores.push(paused.restore);
        // 1. nothing can be spawned (as in a chunk that does not tick): the removal keeps the record
        const kept0 = frameInternals.engine?.stats.kept ?? 0;
        restores.push(swapEnv("drop", () => false));
        cmd(`setblock ${s.pos.x} ${s.pos.y} ${s.pos.z} air destroy`);
        await sleep(5);
        check("a removal whose snapshot can't be dropped: the frame is gone, the record stays (the snapshot is not lost)",
            typeAt(s.pos) === AIR && !!M.ctx.kv.get(s.key) && M.ctx.frames.index.has(s.key) && (frameInternals.engine?.stats.kept ?? 0) > kept0,
            { type: typeAt(s.pos), kept: (frameInternals.engine?.stats.kept ?? 0) - kept0 });
        check("…and no snapshot lies there", !itemsNear(s.centre, 3).some((d) => d.snap === snap.snap), itemsNear(s.centre, 3).map((d) => d.typeId));
        (restores.pop())();
        (restores.pop())();
        // the poll's wrong readings remove it now: the snapshot goes to the player near, the record ends
        await waitFor(() => M.ctx.kv.get(s.key) === undefined, POLL_WAIT, 2);
        await sleep(3);
        check("the poll hands it to the player near and the record ends", M.ctx.kv.get(s.key) === undefined && carried(a, snap) === 1 &&
            !itemsNear(s.centre, 3).some((d) => d.snap === snap.snap), { carried: carried(a, snap), drops: itemsNear(s.centre, 3).map((d) => d.typeId) });
        killItems(); // the first spot's drops lie 3 blocks from the second
        // 2. the poll's pop refused (setBlockType throws in a loaded chunk that is not ticking): unknown, no ctx.error
        const deferred0 = frameInternals.engine?.stats.deferred ?? 0;
        let refused = 0;
        restores.push(swapEnv("setAir", () => { refused++; throw new Error("Trying to access a location which is not in a chunk currently loaded and ticking"); }));
        cmd(`setblock ${s2.wall.x} ${s2.wall.y} ${s2.wall.z} air`);
        await waitFor(() => refused >= 1, POLL_WAIT, 2);
        await sleep(2);
        check("the poll's pop refused by the engine: the frame and its record stay, counted as deferred (the harness: no ctx.error)",
            refused >= 1 && typeAt(s2.pos) === FRAME_BLOCK && !!M.ctx.kv.get(s2.key) && (frameInternals.engine?.stats.deferred ?? 0) - deferred0 >= 1,
            { refused, type: typeAt(s2.pos), deferred: (frameInternals.engine?.stats.deferred ?? 0) - deferred0 });
        (restores.pop())();
        await waitFor(() => typeAt(s2.pos) === AIR, POLL_WAIT, 2);
        await sleep(3);
        const drops2 = itemsNear(s2.centre, 2.5);
        check("…and the next round pops it (the frame item drops, the snapshot goes to the player near, record deleted)", typeAt(s2.pos) === AIR && M.ctx.kv.get(s2.key) === undefined &&
            drops2.some((d) => d.typeId === FRAME_BLOCK) && carried(a, snap2) === 1 && !drops2.some((d) => d.snap === snap2.snap), { carried: carried(a, snap2), drops: drops2.map((d) => d.typeId) });
    } finally {
        while (restores.length) (restores.pop())();
        await clear(s, s2);
    }
}, { nocheats: true });

// ── never destroy what this version cannot read (v0.2, 2026-12-17) ────────────────────────────────────────────────
// A Photo Frame whose world record EXISTS but is no record this version reads — what a later version's frames are after
// a return to this one. The upgrade experiment ran it the other way round on a real world: v0.1.2 read a frame with a
// v0.2 snapshot as empty, set its look to empty, hung another snapshot OVER the record and deleted it with the frame.
// Here the records are planted (a real record, stamped the way a later version would stamp its own) and everything a
// player or the world can do to the frame is done for real: taps, a survival break, a broken wall, a command.

/** A real record of this version, stamped as a later version's: pic 'P9:…', "v":2 with a field we don't know, cut short. */
function laterRecords(by = { id: "-99", name: "Later" }) {
    const good = JSON.parse(smallRecord("night", by.id, by.name));
    return {
        pic: JSON.stringify({ ...good, pic: "P9:" + good.pic.slice(3) }),
        v2: JSON.stringify({ ...good, v: 2, wall: { w: 2, h: 2 } }),
        cut: JSON.stringify(good).slice(0, 220),
    };
}
/** Plant a raw value under a frame's key and rebuild the index from the world, as a world load would. */
function plant(s, raw) {
    M.ctx.kv.set(s.key, raw);
    M.inject.reloadWorldStore();
}
const rawAt = (s) => M.ctx.kv.get(s.key);

test("frames: a record this version cannot read (pic 'P9:…', \"v\":2, cut short) — a tap never calls the frame empty: 'This frame needs a newer Film Camera version', no viewer, nothing hung over it, its look and its bytes untouched (a stick, a snapshot, an Adventure player, the poll)", async () => {
    const spots = [spot(2, 9), spot(6, 9), spot(10, 9)];
    const raws = Object.values(laterRecords());
    const view = spy("viewer", "openFrame");
    const sounds = spySounds();
    try {
        spots.forEach((s, k) => { build(s, { pic: 3 }); plant(s, raws[k]); });
        check("the fixtures are unreadable to this version, each for its own reason", raws.every((r) => readRecord(r) === null));
        check("at load: none is indexed (no cap counts them), all three are known as unreadable, nothing was rewritten",
            frameCount(M.ctx.frames) === 0 && unreadableCount(M.ctx.frames) === 3 && spots.every((s, k) => rawAt(s) === raws[k]) &&
            frameList(M.ctx.frames).length === 0 && frameList(M.ctx.frames, { unreadable: true }).filter((e) => e.unreadable === true).length === 3,
            { frames: frameCount(M.ctx.frames), unreadable: unreadableCount(M.ctx.frames) });
        const a = spawnSim("fr_unr_a", spots[1].pos.x - Z.x0, spots[1].pos.z - Z.z0 - 3, 0);
        const adv = spawnSim("fr_unr_v", spots[1].pos.x - Z.x0 + 1, spots[1].pos.z - Z.z0 - 3, 0, GameMode.Adventure);
        await sleep(10);
        const obs = observe(a);
        for (let k = 0; k < spots.length; k++) {
            const s = spots[k], label = Object.keys(laterRecords())[k];
            a.teleport({ x: s.pos.x + 0.5, y: Y, z: s.pos.z - 1.5 });
            // with anything else in the hand (a stick: a simulated player's empty hand fires no event)
            give(a, "minecraft:stick", 1, 0);
            a.selectedSlotIndex = 0;
            await sleep(12);
            let from = CAPTURE.calls.length;
            tapFrame(a, s, 0);
            await sleep(4);
            if (obs) check(`${label}: a tap says 'This frame needs a newer Film Camera version'`, said(from, a, MSG.unreadable) && !said(from, a, MSG.empty) && !said(from, a, MSG.hold),
                CAPTURE.calls.slice(from).filter((c) => c.kind === "actionbar").map((c) => JSON.stringify(c.value).slice(0, 90)));
            // with a snapshot: v0.1.2 hung it over the record
            const snap = snapshot(a, { process: "color", slot: 1 });
            a.selectedSlotIndex = 1;
            await sleep(12);
            from = CAPTURE.calls.length;
            tapFrame(a, s, 1);
            await sleep(4);
            if (obs) check(`${label}: a tap with a snapshot says the same`, said(from, a, MSG.unreadable));
            check(`${label}: nothing was hung over it — the record's bytes are the same, the snapshot is still in the hand`, rawAt(s) === raws[k] &&
                snapOf(slotOf(a, 1)) === snap.snap && picOfItem(slotOf(a, 1)) === snap.pic && !M.ctx.frames.index.has(s.key), { same: rawAt(s) === raws[k], slot: slotOf(a, 1)?.typeId });
            check(`${label}: the frame's look is not repaired to empty (pic stays 3)`, picAt(s.pos) === 3, picAt(s.pos));
            a.getComponent("minecraft:inventory").container.clearAll();
        }
        // an Adventure player (they only look): the same line, not 'You can only look here' over an "empty" frame
        give(adv, "minecraft:stick", 1, 0);
        adv.teleport({ x: spots[0].pos.x + 0.5, y: Y, z: spots[0].pos.z - 1.5 });
        await sleep(12);
        const obsV = observe(adv);
        const fromV = CAPTURE.calls.length;
        tapFrame(adv, spots[0], 0);
        await sleep(4);
        if (obsV) check("an Adventure player's tap: the same line", said(fromV, adv, MSG.unreadable));
        check("no viewer opened, no frame sound played, in all seven taps", view.calls.length === 0 && sounds.calls.length === 0, { viewer: view.calls.length, sounds: sounds.calls.map((c) => c.id) });
        // the poll (every 40 ticks) has nothing to do with such a record
        await sleep(POLL_WAIT);
        check("after two poll periods: the three records byte for byte, the looks as they were, still in no cap",
            spots.every((s, k) => rawAt(s) === raws[k] && picAt(s.pos) === 3) && frameCount(M.ctx.frames) === 0 && unreadableCount(M.ctx.frames) === 3,
            spots.map((s, k) => [rawAt(s) === raws[k], picAt(s.pos)]));
        check("the engine counted the refusals", (frameInternals.engine?.stats.unreadable ?? 0) >= 7, frameInternals.engine?.stats.unreadable);
    } finally {
        view.restore(); sounds.restore(); captureEnd();
        await clear(...spots);
    }
}, { nocheats: true });

test("frames: a record this version cannot read outlives its frame — a survival break (the frame item drops, the breaker reads 'The snapshot stays here…', a full inventory does not stop it), a wall broken behind it (the frame pops), /setblock air: the bytes stay, no snapshot is made, and a frame placed there again takes nothing", async () => {
    const sA = spot(14, 9), sB = spot(18, 9), sC = spot(22, 9);
    const raws = laterRecords();
    const sounds = spySounds();
    const breaks = spyBreaks();
    try {
        build(sA, { pic: 4 }); build(sB, { pic: 2 }); build(sC, { pic: 1 });
        plant(sA, raws.pic); plant(sB, raws.v2); plant(sC, raws.cut);
        // A: a survival player with a FULL inventory breaks the frame (a readable full frame would refuse: 'Make room…')
        const a = spawnSim("fr_unb_a", sA.pos.x - Z.x0, sA.pos.z - Z.z0 - 3, 0);
        await sleep(10);
        const obs = observe(a);
        fillInventory(a);
        const from = CAPTURE.calls.length;
        await breakAt(a, sA.pos);
        await waitFor(() => typeAt(sA.pos) === AIR, 80, 2);
        try { a.stopBreakingBlock(); } catch { /* done */ }
        await sleep(5);
        check("a survival break: the frame is gone (not cancelled by the full inventory), onBreak ran once", typeAt(sA.pos) === AIR && breaks.at(sA.pos).length === 1, { type: typeAt(sA.pos), onBreak: breaks.at(sA.pos).length });
        check("…the record is KEPT byte for byte (v0.1.2 deleted it with the frame)", rawAt(sA) === raws.pic && M.ctx.frames.unreadable?.has(sA.key) === true && !M.ctx.frames.index.has(sA.key), rawAt(sA) === raws.pic);
        let drops = itemsNear(sA.centre, 4);
        check("…the frame item drops as usual, and no snapshot item was made of the record", drops.some((d) => d.typeId === FRAME_BLOCK) && !drops.some((d) => d.typeId?.startsWith("filmcam:snapshot")) &&
            !invItems(a).some((it) => it.typeId?.startsWith("filmcam:snapshot")), drops.map((d) => d.typeId));
        if (obs) check("…the breaker reads 'The snapshot stays here for a newer version', not 'Make room…'", said(from, a, MSG.kept) && !said(from, a, MSG.invFull),
            CAPTURE.calls.slice(from).filter((c) => c.kind === "actionbar").map((c) => JSON.stringify(c.value).slice(0, 90)));
        killItems();
        // a frame put there again: it adopts nothing, looks empty, and still takes no snapshot over the record
        a.getComponent("minecraft:inventory").container.clearAll();
        build(sA);
        const snap = snapshot(a, { process: "bw", slot: 0 });
        a.teleport({ x: sA.pos.x + 0.5, y: Y, z: sA.pos.z - 1.5 });
        await sleep(12);
        const from2 = CAPTURE.calls.length;
        tapFrame(a, sA, 0);
        await sleep(4);
        check("a new frame over the kept record: a tap with a snapshot hangs nothing — the bytes are the same, the snapshot stays in the hand, the frame stays as placed (pic 0)",
            rawAt(sA) === raws.pic && snapOf(slotOf(a, 0)) === snap.snap && picAt(sA.pos) === 0, { same: rawAt(sA) === raws.pic, pic: picAt(sA.pos) });
        if (obs) check("…with 'This frame needs a newer Film Camera version'", said(from2, a, MSG.unreadable));
        // B: a player breaks the wall behind the frame — the support check pops it one tick later
        const c = spawnSim("fr_unb_c", sB.pos.x - Z.x0, sB.pos.z - Z.z0 - 3, 0, GameMode.Creative);
        await sleep(10);
        c.teleport({ x: sB.wall.x + 2.5, y: Y, z: sB.wall.z + 0.5 });
        await sleep(3);
        const soundsFrom = sounds.calls.length;
        c.breakBlock(sB.wall, Direction.East);
        await waitFor(() => typeAt(sB.pos) === AIR, 20, 1);
        await sleep(3);
        drops = itemsNear(sB.centre, 2.5);
        check("the wall broken behind it: the frame pops like any frame (air, the frame item, block.itemframe.break)", typeAt(sB.wall) === AIR && typeAt(sB.pos) === AIR &&
            drops.filter((d) => d.typeId === FRAME_BLOCK).length === 1 && sounds.calls.slice(soundsFrom).some((x) => x.id === SOUND.pop && near(x.loc, sB.centre)),
            { wall: typeAt(sB.wall), frame: typeAt(sB.pos), drops: drops.map((d) => d.typeId) });
        check("…and the record stays where it is, byte for byte; no snapshot dropped", rawAt(sB) === raws.v2 && !drops.some((d) => d.typeId?.startsWith("filmcam:snapshot")), rawAt(sB) === raws.v2);
        killItems();
        // C: a command removes the frame (no player)
        cmd(`setblock ${sC.pos.x} ${sC.pos.y} ${sC.pos.z} air`);
        await sleep(4);
        check("/setblock air over the frame: onBreak ran, the record stays byte for byte, nothing dropped", typeAt(sC.pos) === AIR && breaks.at(sC.pos).length === 1 && rawAt(sC) === raws.cut &&
            itemsNear(sC.centre, 2.5).length === 0, { onBreak: breaks.at(sC.pos).length, same: rawAt(sC) === raws.cut, drops: itemsNear(sC.centre, 2.5).map((d) => d.typeId) });
        // the poll never comes for them, frame or no frame
        await sleep(POLL_WAIT);
        check("two poll periods later all three records are still there, byte for byte, and in no cap", rawAt(sA) === raws.pic && rawAt(sB) === raws.v2 && rawAt(sC) === raws.cut &&
            frameCount(M.ctx.frames) === 0 && unreadableCount(M.ctx.frames) === 3, { frames: frameCount(M.ctx.frames), unreadable: unreadableCount(M.ctx.frames) });
    } finally {
        sounds.restore(); breaks.restore(); captureEnd();
        await clear(sA, sB, sC);
    }
}, { nocheats: true });

test("frames: an operator can still clear a record this version cannot read — adminTake on a key frameList marks unreadable deletes it (a Member's call changes nothing), the frame there is an ordinary empty frame again; a readable record is still taken, not cleared", async () => {
    const s = spot(26, 9), s2 = spot(29, 9);
    const raws = laterRecords();
    try {
        build(s, { pic: 3 });
        plant(s, raws.v2);
        plant(s2, raws.pic); // no frame block at all: the record of a frame that was broken
        const member = spawnSim("fr_unc_m", s.pos.x - Z.x0, s.pos.z - Z.z0 - 3, 0);
        const op = spawnSim("fr_unc_op", s.pos.x - Z.x0 + 1, s.pos.z - Z.z0 - 3, 0);
        makeOperator(op);
        fillInventory(op); // a clear gives nothing: no room is needed
        await sleep(10);
        const listed = frameList(M.ctx.frames, { unreadable: true });
        check("frameList with `unreadable`: both listed after the readable ones, marked, with their size and no hanger; the plain list (the command's today) has neither",
            listed.length === 2 && listed.every((e) => e.unreadable === true && e.by === "" && e.byId === "" && e.bytes === utf8Bytes(String(M.ctx.kv.get(e.key)))) &&
            frameList(M.ctx.frames).length === 0, listed.map((e) => [e.n, e.key, e.bytes, e.unreadable]));
        let r = M.ENGINE.frames.adminTake(member, s.key);
        check("a Member's call: 'rights', the bytes stay", r.ok === false && r.outcome === "rights" && rawAt(s) === raws.v2, r);
        r = M.ENGINE.frames.adminTake(op, s.key);
        await sleep(2);
        check("the operator's call: 'cleared' — the record is deleted, nothing was given, the frame shows empty (pic 0)", r.ok === true && r.outcome === "cleared" && rawAt(s) === undefined &&
            picAt(s.pos) === 0 && !invItems(op).some((it) => it.typeId?.startsWith("filmcam:snapshot")), { r, pic: picAt(s.pos) });
        r = M.ENGINE.frames.adminTake(op, s2.key);
        check("…also where no frame stands any more", r.outcome === "cleared" && rawAt(s2) === undefined && unreadableCount(M.ctx.frames) === 0, r);
        // the place is an ordinary frame again
        const snap = await hang(member, s, "color");
        check("a snapshot hangs there now", readRecord(rawAt(s))?.pic === snap.pic && picAt(s.pos) === 2 && M.ctx.frames.index.has(s.key), picAt(s.pos));
        // and a readable record goes the old way
        op.getComponent("minecraft:inventory").container.clearAll();
        r = M.ENGINE.frames.adminTake(op, s.key);
        await sleep(2);
        check("a readable record is TAKEN by the same call (the snapshot in the operator's inventory), never cleared", r.outcome === "taken" && invItems(op).some((it) => snapOf(it) === snap.snap), r.outcome);
    } finally {
        await clear(s, s2);
    }
}, { nocheats: true });

// ── persistence ────────────────────────────────────────────────────────────────

const PERSIST_KEY = "filmcam_test:frames";
persist("frames: a hung snapshot and its frame survive a restart (the record, the picture, the index)", {
    async a() {
        const s = spot(30, 28);
        build(s);
        const a = spawnSim("fr_pers", s.pos.x - Z.x0, s.pos.z - Z.z0 - 2, 0);
        await sleep(10);
        const snap = await hang(a, s, "color", { name: "Before" });
        check("phase A: hung", !!M.ctx.kv.get(s.key) && picAt(s.pos) === 2);
        M.ctx.kv.set(PERSIST_KEY, JSON.stringify({ key: s.key, snap: snap.snap, pic: snap.pic }));
    },
    async b() {
        const s = spot(30, 28);
        let saved = null;
        try { saved = JSON.parse(String(M.ctx.kv.get(PERSIST_KEY) ?? "null")); } catch { /* */ }
        check("phase B: the test's note survived", saved?.key === s.key);
        const rec = readRecord(M.ctx.kv.get(s.key));
        check("the record survived the restart byte-exact (snap, picture, name)", !!rec && JSON.stringify(rec.snap) === saved?.snap && rec.pic === saved?.pic && rec.name === "Before");
        check("the index was rebuilt at load with it", M.ctx.frames.index.has(s.key));
        await waitFor(() => typeAt(s.pos) === FRAME_BLOCK, 100, 5);
        check("the frame still shows the colour picture (pic 2)", picAt(s.pos) === 2, picAt(s.pos));
        const p = spawnSim("fr_pers_b", s.pos.x - Z.x0, s.pos.z - Z.z0 - 2, 0);
        await sleep(10);
        const ok = M.ENGINE.frames.take(p, s.key, identityOf(rec?.snap));
        await sleep(2);
        check("…and can be taken after the restart", ok === true && invItems(p).some((it) => snapOf(it) === saved?.snap));
        M.ctx.kv.set(PERSIST_KEY, undefined);
        await clear(s);
    },
});




const UNREADABLE_NOTE = "filmcam_test:frames_unreadable";
persist("frames: a record this version cannot read survives a restart untouched (not indexed, its frame's look kept), and the frame still says so on a tap", {
    async a() {
        const s = spot(26, 28);
        build(s, { pic: 4 });
        const raw = laterRecords().v2;
        plant(s, raw);
        check("phase A: planted, known as unreadable", rawAt(s) === raw && M.ctx.frames.unreadable?.has(s.key) === true && picAt(s.pos) === 4);
        M.ctx.kv.set(UNREADABLE_NOTE, raw);
    },
    async b() {
        const s = spot(26, 28);
        const raw = M.ctx.kv.get(UNREADABLE_NOTE);
        check("phase B: the test's note survived", typeof raw === "string" && raw.length > 100);
        check("the world load rewrote nothing: the record is the same bytes, in no cap, known as unreadable", rawAt(s) === raw && !M.ctx.frames.index.has(s.key) &&
            M.ctx.frames.unreadable?.get(s.key) === utf8Bytes(String(raw)), { same: rawAt(s) === raw, unreadable: unreadableCount(M.ctx.frames) });
        await waitFor(() => typeAt(s.pos) === FRAME_BLOCK, 100, 5);
        check("the frame still shows the look the other version left (pic 4)", picAt(s.pos) === 4, picAt(s.pos));
        const p = spawnSim("fr_unr_pb", s.pos.x - Z.x0, s.pos.z - Z.z0 - 2, 0);
        await sleep(10);
        const obs = observe(p);
        snapshot(p, { process: "ir", slot: 0 });
        await sleep(12);
        const from = CAPTURE.calls.length;
        tapFrame(p, s, 0);
        await sleep(4);
        if (obs) check("a tap with a snapshot after the restart: 'This frame needs a newer Film Camera version'", said(from, p, MSG.unreadable));
        check("…and the record is still the same bytes, the snapshot still in the hand", rawAt(s) === raw && !!snapOf(slotOf(p, 0)) && picAt(s.pos) === 4);
        captureEnd();
        M.ctx.kv.set(UNREADABLE_NOTE, undefined);
        await clear(s);
    },
});
