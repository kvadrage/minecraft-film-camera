// E2E tests of the foundation (startup, content, the ENGINE registry, the world store, the press router, the work
// queue, item helpers, fixtures, input seams, the harness itself). Owned by the foundation; zone ZONES.core.
import { ItemTypes, BlockTypes, ItemStack, BlockPermutation, BlockStates, Direction, system } from "@minecraft/server";
import { REGISTERED_BLOCK_COMPONENTS } from "./engine/blocks.js";
import { CAPTURE_RAY_MS } from "./core/queue.js";
import { PLAN } from "./engine/registry.js";
import { decodeSnapshot } from "./core/codec.js";
import { rollInfo, readFrame, storedFrames } from "./core/film_store.js";
import { frameCount } from "./core/frames.js";
import { fineText, tcText, parsePicture } from "./core/glyphs.js";
import { fineTitle } from "./core/ui_codes.js";
import { show, actionForm, modalForm } from "./forms.js";
import {
    M, test, check, info, waitFor, sleep, dim, Y, ZONES, spawnSim, spy, input, readOnlyProbe,
    captureStart, captureEnd, proveCapture, captured, actionbarWith, CAPTURE,
    scriptedStart, scriptedEnd, drive, submit, close, forms as recordedForms, worldStoreKeys,
} from "./e2e_harness.js";
import { ITEM_HINT_DELAY_TICKS } from "./engine/press_engine.js";
import { digestPictures, PLACEHOLDER } from "./e2e_picture.js";
import { P3_TEXTS, fnv } from "./e2e_photo_texts.js";
import { openPictureSteps, packSteps } from "./core/photo/picture_text.js";
import { camera, loadedCamera, filmRolls, exposedFilm, snapshot, give, fillInventory, cleanupFixtures } from "./e2e_fixtures.js";

const Z = ZONES.core;

test("core: startup — the add-on initialised, every planned ENGINE function is present", async () => {
    check("add-on initialised", M.isReady());
    info("dimension id", dim.id);
    const plan = M.planStatus();
    check("every planned cross-area function exists in ENGINE", plan.length === 28 &&
        plan.every((p) => typeof M.ENGINE[p.path.split(".")[0]][p.path.split(".")[1]] === "function"), plan.length);
    info("implemented so far", plan.filter((p) => p.implemented).map((p) => p.path));
    check("no init hook failed", M.ctx.health.initFailed.length === 0, M.ctx.health.initFailed);
    check("ctx.health counts every error (errorCount keeps counting past the 50 recorded)", typeof M.ctx.health.errorCount === "number" &&
        M.ctx.health.errors.every((e) => typeof e.seq === "number"), { errorCount: M.ctx.health.errorCount });
    check("the run started from an empty world store (the harness deleted earlier runs' rolls, frames and frame records)",
        storedFrames(M.ctx.store) === 0 && M.ctx.store.rolls.size === 0 && frameCount(M.ctx.frames) === 0 && worldStoreKeys().length === 0,
        { frames: storedFrames(M.ctx.store), rolls: M.ctx.store.rolls.size, photoFrames: frameCount(M.ctx.frames), keys: worldStoreKeys().slice(0, 5) });
    info("event handlers and periodic tasks", M.ctx.listeners());
}, { nocheats: true });

// ── content (P2, spec §1): item and block types, the frame's 20 permutations, script placement ─────────────────
/** id → [display_name key (= localizationKey, F15), max stack] */
const CONTENT_ITEMS = {
    "filmcam:camera": ["FilmCamera", 1], "filmcam:film": ["FilmRoll", 16], "filmcam:exposed_film": ["ExposedFilm", 1],
    "filmcam:snapshot_bw": ["Snapshot", 1], "filmcam:snapshot_color": ["Snapshot", 1], "filmcam:snapshot_night": ["Snapshot", 1],
    "filmcam:snapshot_ir": ["Snapshot", 1], "filmcam:night_developer": ["NightDeveloper", 16],
    "filmcam:ir_developer": ["InfraredDeveloper", 16], "filmcam:darkroom_table": ["DarkroomTable", 64],
    "filmcam:photo_frame": ["PhotoFrame", 16], "filmcam:handbook": ["CameraHandbook", 1],
};
const TABLE_ID = "filmcam:darkroom_table", FRAME_ID = "filmcam:photo_frame";
const FRAME_FACES = ["north", "west", "south", "east"];
/** The block a frame hangs on = its position minus the normal of its block_face (spec §10). */
const SUPPORT_OFFSET = { north: { x: 0, z: 1 }, south: { x: 0, z: -1 }, west: { x: 1, z: 0 }, east: { x: -1, z: 0 } };
const CONTENT_AREA = { x: 40, z: 26 }; // inside ZONES.core, away from the simulated players' spots
const near = (a, b) => typeof a === "number" && Math.abs(a - b) < 0.01;
const statesOf = (b) => { try { return b ? { type: b.typeId, states: b.permutation.getAllStates() } : undefined; } catch (e) { return String(e); } };
/** The face a ray from in front of a frame (coming toward its wall) hits first. */
const FRONT_FACE = { north: "North", south: "South", west: "West", east: "East" };
/**
 * Does the frame's selection box turn with the permutation's minecraft:transformation? (assumed by tools/gen-content.mjs:
 * one selection_box = the plate at the south edge for rotation 0; Bedrock Wiki: the transformation applies to the
 * geometry, collision box and selection box; unverified for west/south/east until this check and the retail walk.)
 * A ray from 1.25 blocks in front of the frame's centre straight toward its wall must hit the frame at the plate's front,
 * 1/16 from the wall. The north frame (rotation 0) is the control.
 * @returns {{ ok: boolean, detail: any }}
 */
function plateHit(pos, face) {
    const off = SUPPORT_OFFSET[face];
    const o = { x: pos.x + 0.5 - 1.25 * off.x, y: pos.y + 0.5, z: pos.z + 0.5 - 1.25 * off.z };
    let h;
    try {
        h = dim.getBlockFromRay(o, { x: off.x, y: 0, z: off.z }, { maxDistance: 3, includePassableBlocks: true, includeLiquidBlocks: false });
    } catch (e) {
        return { ok: false, detail: { face, error: String(e) } };
    }
    if (!h) return { ok: false, detail: { face, hit: null, origin: dim.getBlock(o)?.typeId } };
    const loc = h.block.location;
    const rel = (v, c) => (v >= -0.001 && v <= 1.001 ? v : v - c);
    const fl = { x: rel(h.faceLocation.x, loc.x), y: rel(h.faceLocation.y, loc.y), z: rel(h.faceLocation.z, loc.z) };
    const axis = off.x !== 0 ? "x" : "z", want = (off.x || off.z) > 0 ? 15 / 16 : 1 / 16;
    const ok = h.block.typeId === FRAME_ID && loc.x === pos.x && loc.y === pos.y && loc.z === pos.z && h.face === FRONT_FACE[face] && near(fl[axis], want);
    return { ok, detail: { face, type: h.block.typeId, at: loc, hitFace: h.face, faceLocation: fl, want: { [axis]: want, face: FRONT_FACE[face] } } };
}

test("core: content: every item id has an ItemType and a stack with its max amount and name key", async () => {
    for (const [id, [key, max]] of Object.entries(CONTENT_ITEMS)) {
        const t = ItemTypes.get(id);
        check(`${id}: ItemTypes.get finds it`, t?.id === id, t?.id);
        let s, err;
        try { s = new ItemStack(id); } catch (e) { err = String(e); }
        check(`${id}: new ItemStack works, maxAmount ${max}`, s?.maxAmount === max, s ? s.maxAmount : err);
        check(`${id}: stackable only when max > 1`, s !== undefined && s.isStackable === (max > 1), s?.isStackable);
        check(`${id}: localizationKey is the lang key ${key}`, s?.localizationKey === key, s?.localizationKey);
    }
}, { nocheats: true });

test("core: content: both block types exist and the 20 photo-frame permutations resolve with their states", async () => {
    check("the photo-frame component was registered at startup (else the block would not load, F16)", REGISTERED_BLOCK_COMPONENTS.includes(FRAME_ID), REGISTERED_BLOCK_COMPONENTS);
    for (const id of [TABLE_ID, FRAME_ID]) check(`${id}: BlockTypes.get finds it`, BlockTypes.get(id)?.id === id, BlockTypes.get(id)?.id);
    let table;
    try { table = BlockPermutation.resolve(TABLE_ID); } catch (e) { info("table resolve failed", String(e)); }
    check("the table resolves with no states", table !== undefined && Object.keys(table.getAllStates()).length === 0, table?.getAllStates());
    const pic = BlockStates.get("filmcam:pic");
    check("the state filmcam:pic has exactly the values 0..4", JSON.stringify(pic?.validValues) === "[0,1,2,3,4]", pic?.validValues);
    const bad = [];
    let ok = 0;
    for (const face of FRAME_FACES) {
        for (let p = 0; p <= 4; p++) {
            try {
                const perm = BlockPermutation.resolve(FRAME_ID, { "minecraft:block_face": face, "filmcam:pic": p });
                if (perm.getState("minecraft:block_face") === face && perm.getState("filmcam:pic") === p) ok++;
                else bad.push({ face, p, states: perm.getAllStates() });
            } catch (e) {
                bad.push({ face, p, error: String(e) });
            }
        }
    }
    check("all 20 face × pic permutations resolve and hold their states", ok === 20 && bad.length === 0, bad);
}, { nocheats: true });

test("core: content: the table and a frame on each wall face, placed by script, read back (a ray finds each frame's plate at its wall) and are removed", async () => {
    const at = (dx, dz) => ({ x: CONTENT_AREA.x + dx, y: Y, z: CONTENT_AREA.z + dz });
    const placed = [];
    try {
        const tPos = at(0, 0);
        dim.setBlockType(tPos, TABLE_ID);
        placed.push(tPos);
        const tb = dim.getBlock(tPos);
        check("the table reads back after setBlockType", tb?.typeId === TABLE_ID, tb?.typeId);
        const mc = tb?.getComponent("minecraft:map_color")?.color;
        check("the table's map colour is #7A2A2A", !!mc && near(mc.red, 0x7a / 255) && near(mc.green, 0x2a / 255) && near(mc.blue, 0x2a / 255), mc);
        let i = 0;
        for (const face of FRAME_FACES) {
            const pos = at(4 + 4 * i, 0), off = SUPPORT_OFFSET[face];
            const sup = { x: pos.x + off.x, y: pos.y, z: pos.z + off.z };
            dim.setBlockType(sup, "minecraft:stone"); // the wall it hangs on
            placed.push(sup);
            const pic = i + 1; // bw, color, night, ir
            dim.getBlock(pos)?.setPermutation(BlockPermutation.resolve(FRAME_ID, { "minecraft:block_face": face, "filmcam:pic": pic }));
            placed.push(pos);
            const b = dim.getBlock(pos);
            check(`frame on the ${face} face reads back with block_face ${face} and pic ${pic}`, b?.typeId === FRAME_ID &&
                b.permutation.getState("minecraft:block_face") === face && b.permutation.getState("filmcam:pic") === pic, statesOf(b));
            check(`frame on the ${face} face carries the filmcam:photo_frame component`, !!b?.getComponent(FRAME_ID), b?.typeId);
            const ray = plateHit(pos, face);
            check(face === "north" ? "control: a ray toward the wall hits the north frame's plate (rays see the selection box)"
                : `the ${face} frame's selection box turned with its transformation: a ray hits its plate at the wall`, ray.ok, ray.detail);
            i++;
        }
        const f0 = dim.getBlock(at(4, 0));
        f0?.setPermutation(f0.permutation.withState("filmcam:pic", 0));
        const f1 = dim.getBlock(at(4, 0));
        check("setting pic 0 keeps block_face", f1?.permutation.getState("filmcam:pic") === 0 && f1.permutation.getState("minecraft:block_face") === FRAME_FACES[0], statesOf(f1));
    } finally {
        for (const p of [...placed].reverse()) {
            try { dim.setBlockType(p, "minecraft:air"); } catch (e) { info("cleanup failed", `${JSON.stringify(p)}: ${e}`); }
        }
    }
    await sleep(2); // onBreak runs deferred (F29); the frame engine's stub does nothing
    const left = placed.filter((p) => dim.getBlock(p)?.typeId !== "minecraft:air");
    check("everything placed was removed", placed.length === 9 && left.length === 0, { placed: placed.length, left: left.map((p) => statesOf(dim.getBlock(p))) });
}, { nocheats: true });

// ── the foundation ─────────────────────────────────────────────────────────────
test("core: the ENGINE registry — stubs of areas not installed yet answer with their safe values", async () => {
    const stubs = M.planStatus().filter((p) => !p.implemented).map((p) => p.path);
    const probe = { "viewfinder.isRaised": false, "viewer.tierOf": "text", "frames.take": false };
    for (const [path, want] of Object.entries(probe)) {
        if (!stubs.includes(path)) continue; // implemented by its area: its own tests cover it
        const [a, n] = path.split(".");
        check(`${path} (a stub) returns ${JSON.stringify(want)}`, M.ENGINE[a][n](undefined, undefined, undefined) === want);
    }
    check("the plan lists every area module", ["viewfinder", "capture", "film", "viewer", "darkroom", "frames", "book", "settings"].every((a) => a in PLAN));
}, { nocheats: true });

test("core: the world store — the KV adapter writes, reads, lists and deletes a world property; the film store and the frame index are loaded", async () => {
    const kv = M.ctx.kv;
    const key = "filmcam_test:kv";
    kv.set(key, "x".repeat(100));
    check("set → get", kv.get(key) === "x".repeat(100));
    check("ids lists it", kv.ids().includes(key));
    const total = kv.totalBytes();
    check("totalBytes counts the world's properties", typeof total === "number" && total >= 100, total);
    kv.set(key, undefined);
    check("set(k, undefined) deletes", kv.get(key) === undefined && !kv.ids().includes(key));
    check("the film store and the frame index exist after world load", !!M.ctx.store && !!M.ctx.frames);
    let threw = false;
    try { kv.set(key, /** @type {any} */ (5)); } catch { threw = true; }
    check("a non-string value is refused", threw && kv.get(key) === undefined);
}, { nocheats: true });

test("core: presses — the handbook in the air reaches ENGINE.book.open; the camera on the Darkroom Table → darkroom.open; a dye on the table → darkroom.open; the camera on stone → raise; the debounce holds", async () => {
    const book = spy("book", "open"), dark = spy("darkroom", "open"), raise = spy("viewfinder", "raise"), rewind = spy("film", "rewindRetry");
    const tablePos = { x: Z.x0 + 8, y: Y, z: Z.z0 + 6 }, stonePos = { x: Z.x0 + 10, y: Y, z: Z.z0 + 6 };
    try {
        const sim = spawnSim("filmcam_press", Z.x0 + 8, Z.z0 + 4, 0);
        dim.setBlockType(tablePos, TABLE_ID);
        dim.setBlockType(stonePos, "minecraft:stone");
        await sleep(10);
        give(sim, "filmcam:handbook", 1, 2);
        sim.selectedSlotIndex = 2;
        await sleep(2);
        sim.useItemInSlot(2);
        await sleep(3);
        sim.useItemInSlot(2); // 3 ticks later: the same hold, not a press
        await sleep(3);
        check("one handbook use → one book.open (deferred, with the press)", book.calls.length === 1 && book.calls[0].args[1]?.action === "book" &&
            book.calls[0].args[1]?.source === "use" && book.calls[0].args[1]?.kind === "handbook", book.calls.map((c) => c.args[1]));
        await sleep(12);
        sim.useItemInSlot(2);
        await sleep(3);
        check("after 10 quiet ticks the next use counts again", book.calls.length === 2, book.calls.length);

        camera(sim, { slot: 0 });
        await sleep(12);
        sim.useItemInSlotOnBlock(0, tablePos, Direction.North, { x: 0.5, y: 0.5, z: 0 });
        await sleep(3);
        const d0 = dark.calls[0]?.args[1];
        check("the camera on our table → darkroom.open with the block (the tap was cancelled)", dark.calls.length === 1 && d0?.kind === "camera" &&
            d0?.block?.typeId === TABLE_ID && d0?.block?.location?.x === tablePos.x, d0 && { ...d0, block: { ...d0.block, ref: undefined } });
        check("a counted camera press retried the rewind first (spec §7)", rewind.calls.length >= 1, rewind.calls.length);
        await sleep(12);
        sim.useItemInSlotOnBlock(0, stonePos, Direction.North, { x: 0.5, y: 0.5, z: 0 });
        await sleep(3);
        check("the camera on a plain block → raise (cancelled, then as in the air)", raise.calls.length === 1 && raise.calls[0].args[1]?.source === "block", raise.calls.map((c) => c.args[1]?.action));

        give(sim, "minecraft:red_dye", 1, 3);
        sim.selectedSlotIndex = 3;
        await sleep(12);
        sim.useItemInSlotOnBlock(3, tablePos, Direction.North, { x: 0.5, y: 0.5, z: 0 });
        await sleep(3);
        const d1 = dark.calls[1]?.args[1];
        check("a dye on our table → darkroom.open too (any item; kind null)", dark.calls.length === 2 && d1?.kind === null && d1?.itemType === "minecraft:red_dye", d1 && { ...d1, block: undefined });
        info("empty-hand taps", "simulated players fire no block event empty-handed (S8): only a real client can show the empty-hand path");
    } finally {
        book.restore(); dark.restore(); raise.restore(); rewind.restore();
        for (const p of [tablePos, stonePos]) try { dim.setBlockType(p, "minecraft:air"); } catch { /* */ }
    }
}, { nocheats: true });

test("core: hidden stores — an exposed film (or a camera with frames) tapped on a decorated pot or an oak shelf is refused: cancelled, kept, filmcam.msg.store.refused; a snapshot goes into the pot; armor stand / allay taps through interactWithEntity", async () => {
    const SIM = "filmcam_store";
    const pot = { x: Z.x0 + 20, y: Y, z: Z.z0 + 15 }, shelf = { x: Z.x0 + 23, y: Y, z: Z.z0 + 15 }, pot2 = { x: Z.x0 + 26, y: Y, z: Z.z0 + 15 };
    const mobAt = { x: Z.x0 + 20.5, y: Y, z: Z.z0 + 23 };
    /** @type {any[]} */
    const mobs = [];
    /** before-event records of the sim's taps, read AFTER the press router (this listener is registered last) */
    const seen = [];
    const record = (ev, on) => { if (ev.player?.name === SIM) seen.push({ on, item: ev.itemStack?.typeId, cancel: ev.cancel === true }); };
    const offB = M.ctx.on("before.playerInteractWithBlock", (ev) => record(ev, ev.block?.typeId), "e2e");
    const offE = M.ctx.on("before.playerInteractWithEntity", (ev) => record(ev, ev.target?.typeId), "e2e");
    captureStart();
    try {
        const sim = spawnSim(SIM, pot.x, pot.z - 3, 0);
        dim.setBlockType(pot, "minecraft:decorated_pot");
        // the front toward the sim (north): a shelf takes the held item only through its front (S16)
        dim.getBlock(shelf)?.setPermutation(BlockPermutation.resolve("minecraft:oak_shelf", { "minecraft:cardinal_direction": "north", powered_shelf_type: 0, powered_bit: false }));
        dim.setBlockType(pot2, "minecraft:decorated_pot");
        await sleep(10);
        check("the scene: two decorated pots and an oak shelf facing north", dim.getBlock(pot)?.typeId === "minecraft:decorated_pot" && dim.getBlock(pot2)?.typeId === "minecraft:decorated_pot" &&
            dim.getBlock(shelf)?.typeId === "minecraft:oak_shelf", statesOf(dim.getBlock(shelf)));
        check("the harness observes the sim's actionbar", proveCapture(sim), CAPTURE.calls.slice(-3));
        const inv = sim.getComponent("minecraft:inventory").container;
        const handOf = (slot) => inv.getItem(slot)?.typeId;
        /** Select `slot`, stand 2.5 blocks north of B facing it, wait out the press debounce, use the slot on B's north face. */
        const tapBlock = async (slot, B) => {
            sim.selectedSlotIndex = slot;
            sim.teleport({ x: B.x + 0.5, y: Y, z: B.z - 2.5 }, { dimension: dim, rotation: { x: 30, y: 0 } });
            await sleep(12);
            const n = seen.length, from = CAPTURE.calls.length;
            sim.useItemInSlotOnBlock(slot, B, Direction.North, { x: 0.5, y: 0.5, z: 0 });
            await sleep(4);
            return { events: seen.slice(n), refused: actionbarWith(from, SIM, "filmcam.msg.store.refused").length, hand: handOf(slot) };
        };
        const refusedTap = (t, id) => t.events.length >= 1 && t.events.every((e) => e.cancel) && t.hand === id && t.refused === 1;

        const f = exposedFilm(sim, { frames: 1, slot: 0 });
        const onPot = await tapBlock(0, pot);
        check("an exposed film on a decorated pot: the tap is cancelled, the film stays in the hand, the actionbar says filmcam.msg.store.refused", refusedTap(onPot, "filmcam:exposed_film"), onPot);
        const onShelf = await tapBlock(0, shelf);
        check("…and on an oak shelf (front toward the sim)", refusedTap(onShelf, "filmcam:exposed_film"), onShelf);
        check("the film in the hand is still the same roll", M.ctx.items.readFilm(M.ctx.items.slot(sim, 0))?.roll === f.roll, M.ctx.items.readFilm(M.ctx.items.slot(sim, 0)));
        loadedCamera(sim, { shot: 1, slot: 2 });
        const camOnPot = await tapBlock(2, pot);
        check("a camera whose film holds a shot frame on the pot: refused the same way (the router reads the camera's data in the before-event)", refusedTap(camOnPot, "filmcam:camera"), camOnPot);
        const s = snapshot(sim, { slot: 1 });
        const snapOnPot = await tapBlock(1, pot2);
        check("a snapshot on a decorated pot is not refused: not cancelled, no hint", snapOnPot.events.length >= 1 && snapOnPot.events.every((e) => !e.cancel) && snapOnPot.refused === 0, snapOnPot);
        check("…and the pot took it (the control: a simulated player's tap does put the held item into a pot, so the kept film above was the refusal)", snapOnPot.hand === undefined, { hand: snapOnPot.hand, snapshot: s.typeId });

        // entities: the film given to an armor stand, then to an allay, by the sim's interactWithEntity
        for (const type of ["minecraft:armor_stand", "minecraft:allay"]) {
            if (handOf(0) !== "filmcam:exposed_film") exposedFilm(sim, { frames: 1, slot: 0 }); // a previous mob took it
            sim.selectedSlotIndex = 0;
            sim.teleport({ x: mobAt.x, y: Y, z: mobAt.z - 2 }, { dimension: dim, rotation: { x: 10, y: 0 } });
            const mob = dim.spawnEntity(type, mobAt);
            mobs.push(mob);
            await sleep(12);
            const n = seen.length, from = CAPTURE.calls.length;
            let r;
            try { r = sim.interactWithEntity(mob); } catch (e) { r = String(e); }
            await sleep(4);
            const ev = seen.slice(n), refused = actionbarWith(from, SIM, "filmcam.msg.store.refused").length, hand = handOf(0);
            if (ev.length) {
                check(`${type}: the sim's interactWithEntity fired before.playerInteractWithEntity — cancelled, the film kept, filmcam.msg.store.refused`,
                    ev.every((e) => e.cancel) && hand === "filmcam:exposed_film" && refused === 1, { interact: r, events: ev, refused, hand });
            } else {
                // BDS 1.26.66.1 (2026-12-13): no event, and the mob takes the film (hand empty) — sims bypass the before-event
                info(`${type}: a simulated player's interactWithEntity fired no before.playerInteractWithEntity (nothing to cancel) — the refusal is covered by the unit tests; a real client's tap is the check`,
                    { interact: r, hand: hand ?? "empty: the mob took the film", refused });
            }
            try { mob.remove(); } catch { /* gone */ }
        }
    } finally {
        offB(); offE();
        captureEnd();
        for (const m of mobs) try { if (m.isValid) m.remove(); } catch { /* */ }
        for (const p of [pot, shelf, pot2]) try { dim.setBlockType(p, "minecraft:air"); } catch { /* */ }
        for (const e of dim.getEntities({ type: "minecraft:item", location: shelf, maxDistance: 8 })) try { e.remove(); } catch { /* */ }
    }
}, { nocheats: true });

test("core: selection hints — a filmcam item's hint comes ITEM_HINT_DELAY_TICKS after the selection (past the vanilla name popup) if still held, once per minute (the harness sees the actionbar)", async () => {
    // the slot changes the engine saw for this sim: no hint after a change that fired is a failure, not an info line
    // (the delayed hint reads the real main hand — ctx.items.mainhand / typeOf — which no unit test covers)
    /** @type {number[]} */
    const slotEvents = [];
    const offSlot = M.ctx.on("after.playerHotbarSelectedSlotChange", (ev) => { if (ev.player?.name === "filmcam_hint") slotEvents.push(ev.newSlotSelected); }, "e2e");
    captureStart();
    try {
        const sim = spawnSim("filmcam_hint", Z.x0 + 14, Z.z0 + 4, 0);
        await sleep(10);
        check("the harness observes a simulated player's actionbar, titles and sounds", proveCapture(sim), CAPTURE.calls.slice(-3));
        snapshot(sim, { slot: 4, select: false });
        give(sim, "filmcam:handbook", 1, 6);
        const from = CAPTURE.calls.length, t0 = system.currentTick;
        sim.selectedSlotIndex = 4;
        await sleep(ITEM_HINT_DELAY_TICKS - 10);
        const early = actionbarWith(from, sim.name, "filmcam.msg.item.snapshot");
        await sleep(25);
        const seen = actionbarWith(from, sim.name, "filmcam.msg.item.snapshot");
        if (seen.length) {
            check(`selecting a snapshot shows 'Snapshot: look …' once, ${ITEM_HINT_DELAY_TICKS} ticks after the slot change (not over the vanilla name popup)`,
                early.length === 0 && seen.length === 1 && seen[0].tick - t0 >= ITEM_HINT_DELAY_TICKS - 1, { early: early.length, ticksAfter: seen.map((c) => c.tick - t0) });
            const f2 = CAPTURE.calls.length;
            sim.selectedSlotIndex = 6; // the handbook…
            await sleep(10);
            sim.selectedSlotIndex = 7; // …put away (an empty slot) within the delay
            await sleep(ITEM_HINT_DELAY_TICKS + 10);
            check("a handbook selected and put away within the delay shows no hint", actionbarWith(f2, sim.name, "filmcam.msg.item.handbook").length === 0,
                captured(f2, sim.name, "actionbar").map((c) => c.value));
            const f3 = CAPTURE.calls.length, t3 = system.currentTick;
            sim.selectedSlotIndex = 6;
            await sleep(ITEM_HINT_DELAY_TICKS + 5);
            const book = actionbarWith(f3, sim.name, "filmcam.msg.item.handbook");
            check(`selected again and kept: the handbook's hint, ${ITEM_HINT_DELAY_TICKS} ticks later (the put-away one used no rate limit)`, book.length === 1 &&
                book[0].tick - t3 >= ITEM_HINT_DELAY_TICKS - 1, book.map((c) => c.tick - t3));
            // another area's message inside the delay (B's commit 'Click! Frames left: 7' after a shot) keeps the line:
            // the hint reads the real session.ab (press_engine otherMessageHeld), and is skipped
            camera(sim, { slot: 5, select: false });
            await sleep(2);
            const f4 = CAPTURE.calls.length;
            sim.selectedSlotIndex = 5;
            await sleep(20);
            M.ctx.msg(sim, "filmcam.msg.shot.done", ["7"]);
            await sleep(ITEM_HINT_DELAY_TICKS);
            check("a message posted inside the delay (B's 'Click! Frames left: 7') is not cut short by the camera's hint",
                actionbarWith(f4, sim.name, "filmcam.msg.item.camera").length === 0 && actionbarWith(f4, sim.name, "filmcam.msg.shot.done").length >= 1,
                captured(f4, sim.name, "actionbar").map((c) => [c.tick, c.value?.translate ?? c.value]));
        } else if (slotEvents.includes(4)) {
            check(`selecting a snapshot fired playerHotbarSelectedSlotChange, so its hint must come ${ITEM_HINT_DELAY_TICKS} ticks later`, false,
                { slotEvents, actionbar: captured(from, sim.name, "actionbar").map((c) => c.value) });
        } else info("a script's selectedSlotIndex fired no playerHotbarSelectedSlotChange", { slotEvents, note: "the hint is checked by a real client (bots / retail walk)" });
        const n = CAPTURE.calls.length;
        M.ctx.msg(sim, "filmcam.msg.inv.full", [], { sound: "random.click", pitch: 0.6 });
        await sleep(2);
        check("ctx.msg: the arbiter sends the line and its sound", actionbarWith(n, sim.name, "filmcam.msg.inv.full").length === 1 &&
            captured(n, sim.name, "sound").some((c) => c.value === "random.click"), CAPTURE.calls.slice(n));
    } finally {
        offSlot();
        captureEnd();
    }
}, { nocheats: true });

test("core: the work queue runs a job in the shared slice and releases it exactly once", async () => {
    const log = [];
    let units = 0;
    const r = M.ctx.queue.enqueue({
        playerId: "e2e-queue", kind: "develop", data: {}, handlers: {
            start: () => log.push("start"),
            step: () => { units += 1; return 16; },
            done: () => units >= 200,
            finish: () => { log.push("finish"); },
            released: (_j, reason) => log.push(`released:${reason}`),
        },
    });
    check("enqueue accepted", r.ok, r);
    check("a second job of the same player is refused", M.ctx.queue.enqueue({ playerId: "e2e-queue", kind: "capture", handlers: { step: () => 1, done: () => true } }).ok === false);
    await waitFor(() => log.includes("released:done"), 200, 1);
    check("start → finish → released once", JSON.stringify(log) === JSON.stringify(["start", "finish", "released:done"]), log);
    const st = M.ctx.queue.status();
    check("the queue is empty again and counted the job", st.size === 0 && st.stats.develop.jobs >= 1 && st.stats.develop.rays >= 3200, st);
}, { nocheats: true });

test("core: item helpers — camera data and lore, findCamera, give refuses on a full inventory and drops nothing, takeOne", async () => {
    const sim = spawnSim("filmcam_items", Z.x0 + 20, Z.z0 + 4, 0);
    await sleep(10);
    const { slot } = camera(sim, { slot: 0, id: "abcd1234" });
    const found = M.ctx.items.findCamera(sim, "abcd1234");
    check("findCamera finds the camera by its id", found?.index === slot, found?.index);
    const live = M.ctx.items.slot(sim, slot);
    const w = M.ctx.items.updateCam(live, (c) => ({ ...c, mode: "night" }));
    const back = M.ctx.items.readCam(M.ctx.items.slot(sim, slot));
    check("updateCam: read-modify-write keeps the id, changes the mode", w?.mode === "night" && back?.mode === "night" && back?.id === "abcd1234", back);
    const lore = M.ctx.items.slot(sim, slot)?.getRawLore();
    check("…and rewrites the lore ('No film ∙ Night view')", JSON.stringify(lore).includes("filmcam.msg.menu.nofilm") && JSON.stringify(lore).includes("filmcam.mode.night"), lore);
    filmRolls(sim, 3, 1);
    check("takeOne: 3 rolls → 2", M.ctx.items.takeOne(sim, 1, "filmcam:film") && M.ctx.items.slot(sim, 1)?.amount === 2);
    check("takeOne refuses a slot that holds something else", !M.ctx.items.takeOne(sim, 0, "filmcam:film"));
    fillInventory(sim);
    const before = dim.getEntities({ type: "minecraft:item", location: sim.location, maxDistance: 8 }).length;
    const ok = M.ctx.items.give(sim, new ItemStack("filmcam:handbook", 1));
    await sleep(5);
    const after = dim.getEntities({ type: "minecraft:item", location: sim.location, maxDistance: 8 }).length;
    check("give on a full inventory → false, and nothing is dropped (decision 14)", ok === false && after === before, { ok, before, after });
}, { nocheats: true });

test("core: fixtures — an exposed film with frames in the store, a snapshot that decodes, a loaded camera; cleanup deletes the rolls", async () => {
    const sim = spawnSim("filmcam_fix", Z.x0 + 26, Z.z0 + 4, 0);
    await sleep(10);
    const f = exposedFilm(sim, { frames: 3, slot: 0 });
    const film = M.ctx.items.readFilm(M.ctx.items.slot(sim, 0));
    check("the exposed film names its roll and lists its frames", film?.roll === f.roll && JSON.stringify(film?.fr) === "[0,1,2]" && film.m.length === 6, film);
    check("the store holds the three frames under the roll", rollInfo(M.ctx.store, f.roll)?.frames.size === 3 && typeof readFrame(M.ctx.store, f.roll, 2) === "string");
    const s = snapshot(sim, { process: "night", slot: 1, select: false });
    const pair = M.ctx.items.readSnapshot(M.ctx.items.slot(sim, 1));
    const d = decodeSnapshot(pair.snap, pair.pic);
    check("the snapshot item carries a picture that decodes to the fixture's development (v0.2: P2, true colour)", d.ok === true && d.format === "P2" &&
        d.codes.length === 4800 && !!s.codes && d.codes.every((v, i) => v === s.codes[i]), d.ok === true ? d.format : d);
    check("the snapshot's lore is set", JSON.stringify(M.ctx.items.slot(sim, 1)?.getRawLore()).includes("filmcam.process.night"));
    const lc = loadedCamera(sim, { shot: 2, slot: 2, select: false });
    check("a loaded camera: film.n 2 in the item, 2 frames in the store", M.ctx.items.readCam(M.ctx.items.slot(sim, 2))?.film?.n === 2 && rollInfo(M.ctx.store, lc.roll)?.frames.size === 2);
    cleanupFixtures();
    check("cleanupFixtures deleted both rolls", !rollInfo(M.ctx.store, f.roll) && !rollInfo(M.ctx.store, lc.roll));
}, { nocheats: true });

test("core: input seams — inject.button reaches input.button handlers; the stick, input mode and sneaking overrides", async () => {
    const sim = spawnSim("filmcam_input", Z.x0 + 30, Z.z0 + 4, 0);
    await sleep(10);
    const seen = [];
    const off = M.ctx.on("input.button", (p, button, tick) => seen.push([p.name, button, typeof tick]), "e2e");
    try {
        input.sneak(sim);
        input.jump(sim);
        check("Sneak and Jump arrive as input.button (player, button, tick)", JSON.stringify(seen) === JSON.stringify([[sim.name, "sneak", "number"], [sim.name, "jump", "number"]]), seen);
        input.stick(sim, { x: 0, y: 0.8 });
        input.mode(sim, "Gamepad");
        input.sneaking(sim, true);
        const v = M.ctx.input.movement(sim);
        check("the stick override is what ctx.input.movement reads", v.x === 0 && v.y === 0.8, v);
        check("…the input mode and sneaking overrides", M.ctx.input.mode(sim) === "Gamepad" && M.ctx.input.sneaking(sim) === true);
        M.inject.clear(sim.id);
        info("a simulated player's own readings", { movement: M.ctx.input.movement(sim), mode: M.ctx.input.mode(sim), sneaking: M.ctx.input.sneaking(sim) });
    } finally {
        off();
    }
}, { nocheats: true });

test("core: the harness's restricted-mode probe fires inside a before-event and stays quiet outside", async () => {
    const sim = spawnSim("filmcam_probe", Z.x0 + 4, Z.z0 + 12, 0);
    const pos = { x: Z.x0 + 4, y: Y, z: Z.z0 + 14 };
    dim.setBlockType(pos, "minecraft:stone");
    await sleep(10);
    let inside, raw = "no event";
    const off = M.ctx.on("before.playerInteractWithBlock", (ev) => {
        if (ev.player.name !== sim.name) return;
        inside = readOnlyProbe(ev.player);
        try { ev.player.inputPermissions.isPermissionCategoryEnabled(2); raw = "no throw"; } catch (e) { raw = String(e); }
    }, "e2e");
    try {
        give(sim, "minecraft:stick", 1, 0);
        sim.selectedSlotIndex = 0;
        sim.useItemInSlotOnBlock(0, pos, Direction.North, { x: 0.5, y: 0.5, z: 0 });
        await sleep(3);
        check("inside a before-event the probe reports restricted mode", typeof inside === "string" && inside.length > 0, { inside, raw });
        check("outside it stays quiet", readOnlyProbe(sim) === null);
    } finally {
        off();
        try { dim.setBlockType(pos, "minecraft:air"); } catch { /* */ }
    }
}, { nocheats: true });


test("core: forms.modalForm — a dropdown and one toggle per frame (C's [Change process or frames]), recorded and answered by the scripted player", async () => {
    const sim = spawnSim("filmcam_modal", Z.x0 + 8, Z.z0 + 20, 0);
    await sleep(10);
    scriptedStart();
    try {
        let resp;
        const items = ["as_shot", "bw", "color", "night", "ir"].map((p) => ({ translate: `filmcam.process.${p}` }));
        const frame = (n, mode, zoom) => ({ translate: "filmcam.msg.dark.frame", with: { rawtext: [{ text: String(n) }, { translate: `filmcam.mode.${mode}` }, { text: zoom }] } });
        const r = await drive(async () => {
            resp = await show(modalForm({ translate: "filmcam.msg.dark.btn.change" }, [
                { type: "dropdown", label: { translate: "filmcam.msg.dark.choice" }, items, default: 0 },
                { type: "toggle", label: frame(1, "plain", "1×"), default: true },
                { type: "toggle", label: frame(2, "night", "2×"), default: true },
            ]), sim);
        }, [submit([2, true, false])]);
        const rec = r.shown[0];
        check("one modal form was shown, no form errors, every answer used", r.shown.length === 1 && rec?.kind === "modal" && r.errors.length === 0 && r.left === 0, { shown: r.shown.length, errors: r.errors, left: r.left });
        check("its fields: the dropdown (5 processes, As shot preselected) then the two toggles (on)",
            JSON.stringify(rec?.fields?.map((f) => [f.type, f.items?.length ?? null, f.def])) === JSON.stringify([["dropdown", 5, 0], ["toggle", null, true], ["toggle", null, true]]), rec?.fields);
        check("show() returns the answer: formValues in field order", JSON.stringify(resp?.formValues) === JSON.stringify([2, true, false]), resp);
    } finally {
        scriptedEnd();
    }
}, { nocheats: true });

test("core: viewer pictures — a true-colour and a v0.1 picture form are logged as placeholders and kept whole in memory (render_forms checks them)", async () => {
    const sim = spawnSim("filmcam_pics", Z.x0 + 12, Z.z0 + 20, 0);
    await sleep(10);
    const s = snapshot(sim, { process: "color", slot: 0 });
    const old = snapshot(sim, { process: "night", slot: 1, select: false, p1: true });
    const fine = tcText(/** @type {Uint16Array} */ (s.codes), 80, 60);
    const v01 = fineText(/** @type {Uint8Array} */ (old.indices), 80, 60);
    const caption = { translate: "filmcam.msg.viewer.title", with: { rawtext: [{ text: "1" }, { text: "3" }, { translate: "filmcam.mode.plain" }, { text: "1×" }] } };
    const buttons = [{ text: { translate: "filmcam.msg.viewer.btn.details" } }, { text: { translate: "filmcam.msg.menu.btn.picture", with: { rawtext: [{ translate: "filmcam.tier.fine" }] } } }];
    scriptedStart();
    try {
        const from = recordedForms.length;
        const r = await drive(async () => {
            await show(actionForm(fineTitle(caption), { rawtext: [{ text: fine }] }, buttons), sim);
            await show(actionForm(fineTitle(caption), { rawtext: [{ text: v01 }] }, buttons), sim);
        }, [close, close]);
        check("both forms shown without builder or RawMessage errors", r.shown.length === 2 && r.errors.length === 0, r.errors);
        const fineRec = recordedForms[from], oldRec = recordedForms[from + 1];
        const pf = parsePicture(fineRec?.body?.rawtext?.[0]?.text), po = parsePicture(oldRec?.body?.rawtext?.[0]?.text);
        check("in memory the true-colour body is the whole picture: 80 × 60 glyphs of pages E2–F2", pf?.page === "tc" && pf.w === 80 && pf.lines === 60, pf && { page: pf.page, w: pf.w, lines: pf.lines });
        check("…and the v0.1 body 80 × 60 glyphs of page F5", po?.page === "fine" && po.w === 80 && po.lines === 60, po && { page: po.page, w: po.w, lines: po.lines });
        const logged = JSON.stringify(digestPictures(fineRec));
        const line = digestPictures(fineRec).body.rawtext[0].text.split("\n")[0];
        check("the logged copy carries one placeholder line instead of ~14 KB of glyphs", PLACEHOLDER.test(line) && logged.length < 1000 && !/[\uE200-\uF2FF\uF500-\uF5FF]/.test(logged), { line, length: logged.length });
    } finally {
        scriptedEnd();
    }
}, { nocheats: true });

test("core: 0.3's picture text (P3) — in this engine the three stored pictures open to the recorded codes and pack to the very same text (the ones node made), one step of the work at a time", async () => {
    /** A generator to its end, 15 ms a tick; what it cost. */
    const run = async (steps) => {
        let ms = 0, ticks = 1, n = 0, longest = 0;
        for (let from = Date.now(); ;) {
            const t0 = Date.now(), r = steps.next(), t1 = Date.now();
            n += 1;
            longest = Math.max(longest, t1 - t0);
            if (r.done) return { value: r.value, cost: { ms: ms + t1 - from, ticks, steps: n, longest } };
            if (t1 - from >= 15) {
                ms += t1 - from;
                ticks += 1;
                await sleep(1);
                from = Date.now();
            }
        }
    };
    const cost = {};
    for (const t of P3_TEXTS) {
        const open = await run(openPictureSteps(t.pic)), p = open.value;
        check(`${t.name}: opens to the recorded codes`, !!p && fnv(p.codes) === t.codes && p.codes.length === p.w * p.h, p && { w: p.w, h: p.h, fnv: fnv(p.codes), want: t.codes });
        if (!p) continue;
        const pack = await run(packSteps(p.codes, p.w, p.h, 11400));
        check(`${t.name}: packs to the same ${t.pic.length} signs, ${t.colours} colours, no step of the ladder`, pack.value.pic === t.pic && pack.value.step === 0 && pack.value.colours === t.colours,
            { signs: pack.value.pic.length, step: pack.value.step, colours: pack.value.colours });
        cost[t.name] = { open: open.cost, pack: pack.cost };
        await sleep(1);
    }
    info("P3 pictures in this engine (ms of script time at 15 ms a tick; longest: one step)", cost);
    const bad = P3_TEXTS[2].pic, at = 700;
    check("one sign changed: no picture", (await run(openPictureSteps(bad.slice(0, at) + (bad[at] === "a" ? "b" : "a") + bad.slice(at + 1)))).value === null);
}, { nocheats: true });

test("core: the work queue — a develop job's slice stays near the budget; a parked capture's commit waits while the next capture runs, and a development enqueued after it waits for that commit", async () => {
    // develop: 1–2 ms rows that cast no ray; the old 32-"ray" floor ran ≥ 32 rows (≥ 32 ms) in one tick
    const busy = (ms) => { const t = Date.now(); while (Date.now() - t < ms) { /* a development row */ } };
    const perTick = new Map();
    let rows = 0;
    const log = [];
    const r1 = M.ctx.queue.enqueue({
        playerId: "e2e-dev", kind: "develop", data: { roll: "e2edev01" }, handlers: {
            step: () => { busy(2); rows += 1; const t = system.currentTick; perTick.set(t, (perTick.get(t) ?? 0) + 1); return 0; },
            done: () => rows >= 40,
            released: (_j, reason) => log.push(`dev:${reason}`),
        },
    });
    check("develop job accepted", r1.ok, r1);
    await waitFor(() => log.includes("dev:done"), 200, 1);
    // rows of 2 ms: the budget's worth, one that began just before its end, one that Date.now() counted short
    const most = Math.max(...perTick.values()), budget = CAPTURE_RAY_MS[0], limit = budget / 2 + 2;
    check(`at most a budget's worth of 1–2 ms rows per tick (${budget} ms → ≤ ${limit} rows), never the old 32`, log.includes("dev:done") && most <= limit, { perTick: [...perTick.values()], most });
    // parking: A's commit waits (v0.1: a camera on the cursor) for 30 ticks; B's capture runs and finishes meanwhile; the
    // development D, enqueued after A, starts only when A's frame is committed (captures enqueued before a development
    // are always finished first: the darkroom plans their frames)
    let aTries = 0, bDone = -1, aDone = -1, dStart = -1;
    const t0 = system.currentTick;
    M.ctx.queue.enqueue({
        playerId: "e2e-a", kind: "capture", reserve: 1, data: { roll: "e2epark1" }, handlers: {
            step: () => 1, done: () => true,
            wait: () => system.currentTick < t0 + 2 + aTries * 10,
            finish: () => { aTries += 1; if (system.currentTick - t0 < 30) return false; aDone = system.currentTick; return true; },
        },
    });
    M.ctx.queue.enqueue({ playerId: "e2e-b", kind: "capture", data: {}, handlers: { step: () => 1, done: () => true, finish: () => { bDone = system.currentTick; } } });
    M.ctx.queue.enqueue({ playerId: "e2e-d", kind: "develop", data: {}, handlers: { start: () => { dStart = system.currentTick; }, step: () => 0, done: () => true } });
    await waitFor(() => M.ctx.queue.status().parked === 1, 20, 1);
    const st = M.ctx.queue.status();
    check("A is parked, keeps its store frame reserved and its shutter locked", st.parked === 1 && M.ctx.queue.reserved() === 1 && M.ctx.queue.isBusy("e2e-a") && M.ctx.queue.queuedRolls().has("e2epark1"), st);
    await waitFor(() => aDone >= 0 && M.ctx.queue.status().size === 0, 120, 1);
    check("B finished while A waited, then A's commit went through", bDone >= 0 && aDone >= 0 && bDone < aDone && aTries >= 2, { bDone, aDone, aTries });
    check("the development enqueued after the parked capture started only once that commit had gone through (in that very tick: the parked commits are retried before the slot is given)", dStart >= aDone && aDone >= 0, { dStart, aDone });
    check("the queue is empty again", M.ctx.queue.status().size === 0 && M.ctx.queue.reserved() === 0, M.ctx.queue.status());
}, { nocheats: true });

test("core: the work queue — captures before developments: a capture enqueued while a development runs gets the slot at the next tick and is released first; the development stands aside (status().aside, still its player's job), is resumed without a second start() and finishes every step once; a second capture meanwhile runs before it too; its progress line is posted while it stands aside", async () => {
    const log = [];
    let dSteps = 0, dStarts = 0;
    const devTicks = new Set();
    const busy = (ms) => { const t = Date.now(); while (Date.now() - t < ms) { /* work */ } };
    const posts = [];
    const sim = spawnSim("filmcam_queue", Z.x0 + 16, Z.z0 + 20, 0);
    captureStart();
    try {
        await sleep(5);
        const observed = proveCapture(sim);
        const from = CAPTURE.calls.length;
        // a development of 60 steps of 2 ms (20 ms a tick: about ten steps a tick, six ticks alone)
        const d = M.ctx.queue.enqueue({
            playerId: sim.id, kind: "develop", perKind: 1, data: { roll: "e2eorder" }, handlers: {
                start: () => { dStarts += 1; log.push(`d:start@${system.currentTick}`); },
                step: () => { busy(2); dSteps += 1; devTicks.add(system.currentTick); return 0; },
                done: () => dSteps >= 60,
                progress: () => { posts.push([system.currentTick, dSteps]); return { text: `e2e develop ${dSteps}/60` }; },
                released: (_j, reason) => log.push(`d:${reason}@${system.currentTick}`),
            },
        });
        check("the development is accepted", d.ok, d);
        await waitFor(() => dSteps >= 10, 40, 1);
        const shutter = system.currentTick;
        /** A capture of `steps` steps of 2 ms and 16 rays (20 ms a tick: ten steps a tick). */
        const cap = (tag, steps) => {
            let n = 0;
            return M.ctx.queue.enqueue({
                playerId: `e2e-${tag}`, kind: "capture", perKind: 3, reserve: 1, data: { roll: `e2e${tag}` }, handlers: {
                    start: () => log.push(`${tag}:start@${system.currentTick}`),
                    step: () => { busy(2); n += 1; return 16; },
                    done: () => n >= steps,
                    finish: () => { log.push(`${tag}:finish@${system.currentTick}`); }, // the tick it leaves the queue (released() comes a tick later)
                    released: (_j, reason) => log.push(`${tag}:${reason}@${system.currentTick}`),
                },
            });
        };
        const k1 = cap("c1", 40), k2 = cap("c2", 30);
        check("two captures are accepted while the development runs", k1.ok && k2.ok, [k1, k2]);
        await sleep(2);
        const st = M.ctx.queue.status();
        check("the next ticks: the first capture holds the slot, the development stands aside (status().aside) and is still its player's job in jobs()", st.active?.kind === "capture" && st.active.playerId === "e2e-c1" &&
            st.aside?.kind === "develop" && st.aside.playerId === sim.id && st.waiting === 2 && st.size === 3 && M.ctx.queue.jobOf(sim.id)?.kind === "develop" && M.ctx.queue.isBusy(sim.id) &&
            M.ctx.queue.queuedRolls().has("e2eorder"), st);
        await waitFor(() => log.some((x) => x.startsWith("d:done")), 300, 1);
        const at = (tag) => Number((log.find((x) => x.startsWith(tag)) ?? "@-1").split("@")[1]);
        check("the captures were released first, in their order, then the development: started ONCE, every step once", at("c1:done") > 0 && at("c1:done") < at("c2:done") && at("c2:done") < at("d:done") && dStarts === 1 && dSteps === 60 &&
            log.filter((x) => x.startsWith("d:")).length === 2, log);
        const c2Left = at("c2:finish");
        check("the first capture got the slot by the tick after it was enqueued, the second in the tick after the first left; the development took no step until the second had left, and went on in the next tick", at("c1:start") <= shutter + 1 &&
            at("c2:start") === at("c1:finish") + 1 && c2Left > 0 && [...devTicks].every((t) => t <= shutter || t > c2Left) && devTicks.has(c2Left + 1),
            { shutter, c1: [at("c1:start"), at("c1:finish")], c2: [at("c2:start"), c2Left], devTicksAfter: [...devTicks].filter((t) => t > shutter).slice(0, 3) });
        const aside = posts.filter(([t]) => t > shutter && t <= c2Left);
        check("its progress line was posted every tick it stood aside, the number standing still", aside.length >= c2Left - shutter - 1 && new Set(aside.map(([, n]) => n)).size === 1, { posts: aside.length, ticks: c2Left - shutter, numbers: [...new Set(aside.map(([, n]) => n))] });
        if (observed) check("…and reached the player's actionbar", captured(from, sim.name, "actionbar").some((c) => String(c.value?.text ?? "").startsWith("e2e develop")), captured(from, sim.name, "actionbar").length);
        check("the queue is empty again", M.ctx.queue.status().size === 0 && M.ctx.queue.status().aside === null && M.ctx.queue.reserved() === 0, M.ctx.queue.status());
    } finally {
        captureEnd();
        for (const id of [sim.id, "e2e-c1", "e2e-c2"]) try { M.ctx.queue.releasePlayer(id, "cancel"); } catch { /* gone */ }
    }
}, { nocheats: true });
