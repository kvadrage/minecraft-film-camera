// engine/frame_logic.js — area D, Photo Frames (spec §10), driven by a fake ctx and a fake voxel world: blocks with
// states, unloaded chunks, setBlockType that fires the frame's onBreak deferred (F29), spawnItem, sounds, players with
// 36-slot inventories. Run: node --test tests/unit/engine_frames.test.mjs
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
    createFrameEngine, install, centreOf, posOfBlock, PIC_STATE, FACE_STATE, SUPPORT_READS_PER_TICK, RECHECK_TICKS, POLL_OFFSET,
    GUARD_MSG_TICKS, MSG_OPTS, frameInternals,
} from "../../src/behavior_pack/scripts/engine/frame_logic.js";
import { NullWallRenderer, setWallRenderer, wallRenderer } from "../../src/behavior_pack/scripts/engine/frame_wall.js";
import { ENGINE, isStub } from "../../src/behavior_pack/scripts/engine/registry.js";
import {
    commitFrame, TAKER_NEAR, FRAME_BLOCK, MSG, SOUND, POLL_EVERY_TICKS, frameKey, loadFrames, frameCount, identityOf, readRecord, frameList, unreadableCount,
} from "../../src/behavior_pack/scripts/core/frames.js";
import { memoryKV } from "../../src/behavior_pack/scripts/core/film_store.js";
import { SNAPSHOT_IDS, PROCESS_RANGES, encodeSnapshot, encodePhotoFrameRecord } from "../../src/behavior_pack/scripts/core/codec.js";
import { checkSnapshotItem } from "../../src/behavior_pack/scripts/core/item_data.js";
import { checkKeyArgs, assertLangArgs } from "./lang_args.mjs";

afterEach(assertLangArgs); // every engine-built {translate} has its %s count of arguments (lang_args.mjs, review R8)

const DIM = "minecraft:overworld";
const HEADER = { v: 1, w: 80, h: 60, mode: "plain", zoom: 1 };
/** A frame on the north face of the wall at (10, 64, 11): the frame sits at (10, 64, 10). */
const POS = { dim: DIM, x: 10, y: 64, z: 10 };
const WALL = { x: 10, y: 64, z: 11 };
const KEY = frameKey(POS);
const AIR = "minecraft:air";

/** A real snapshot item's data. @param {"bw" | "color" | "night" | "ir"} [process] */
function snapshot(process = "color", fr = 0, day = 3, roll = "aaaaaaaa") {
    const snap = { v: 1, p: process, roll, fr, dev: { by: "Alex", byId: "P1", day }, h: HEADER };
    const enc = encodeSnapshot(snap, new Uint8Array(80 * 60).fill(PROCESS_RANGES[process][0]));
    return { typeId: SNAPSHOT_IDS[process], snap: enc.snap, pic: enc.pic, ident: { roll, fr, day } };
}
/** A record as a hang writes it. */
function recordJson(process = "color", byId = "P1", name = undefined) {
    const s = snapshot(/** @type {any} */ (process));
    return encodePhotoFrameRecord({ id: s.typeId, snap: JSON.parse(s.snap), pic: s.pic, name, by: `name-${byId}`, byId });
}

const pk = (/** @type {{ x: number, y: number, z: number }} */ p) => `${p.x},${p.y},${p.z}`;
const col = (/** @type {{ x: number, z: number }} */ p) => `${Math.floor(p.x / 16)},${Math.floor(p.z / 16)}`;

/**
 * The fake world + ctx + mc. Blocks: "x,y,z" → { typeId, states }; anything unset is air. A chunk column listed in
 * `unloaded` reads as not loaded. setBlockType over our frame queues its onBreak (delivered by flush()). `fail` makes
 * the engine refuse spawnItem / setBlockType / setPermutation the way it does in a loaded chunk that is not ticking.
 * @param {{ record?: string, frame?: boolean, pic?: number, face?: string, wall?: string }} [o]
 */
function rig(o = {}) {
    /** @type {Map<string, { typeId: string, states: Record<string, any> }>} */
    const blocks = new Map();
    const unloaded = new Set();
    const fail = { spawn: false, setBlockType: false, setPermutation: false };
    const notTicking = () => new Error("Trying to access location which is not in a chunk currently loaded and ticking");
    /** @type {string[]} */
    const dbgs = [];
    /** @type {{ stack: any, loc: any }[]} */
    const spawned = [];
    /** @type {{ id: string, loc: any }[]} */
    const sounds = [];
    /** @type {any[]} */
    const pendingBreaks = [];
    let tick = 1000;
    /** @type {(() => void)[]} */
    const deferred = [];
    /** @type {{ at: number, fn: () => void }[]} */
    const timers = [];
    /** @type {{ n: number, tag: string, fn: (now: number) => void, offset: number }[]} */
    const periodic = [];
    /** @type {Map<string, { fn: (...a: any[]) => void, tag?: string }[]>} */
    const handlers = new Map();
    /** @type {string[]} */
    const logs = [];
    /** @type {[string, string][]} */
    const errors = [];
    /** @type {{ p: string, key: string, args: any[], opts: any }[]} */
    const msgs = [];
    /** @type {Map<string, any>} */
    const players = new Map();
    /** @type {Record<string, any>} */
    const sessions = {};

    const perm = (/** @type {string} */ typeId, /** @type {Record<string, any>} */ states) => ({
        typeId, states,
        getState: (/** @type {string} */ n) => states[n],
        withState: (/** @type {string} */ n, /** @type {any} */ v) => perm(typeId, { ...states, [n]: v }),
    });
    const dimension = {
        id: DIM,
        isChunkLoaded: (/** @type {any} */ loc) => !unloaded.has(col(loc)),
        getBlock(/** @type {any} */ loc) {
            if (unloaded.has(col(loc))) return undefined;
            const at = { x: loc.x, y: loc.y, z: loc.z };
            const get = () => blocks.get(pk(at)) ?? { typeId: AIR, states: {} };
            return {
                location: at, dimension,
                get typeId() { return get().typeId; },
                get isAir() { return get().typeId === AIR; },
                get isLiquid() { return /water|lava/.test(get().typeId); },
                get permutation() { const b = get(); return perm(b.typeId, b.states); },
                setPermutation(/** @type {any} */ p) {
                    if (fail.setPermutation) throw notTicking();
                    blocks.set(pk(at), { typeId: p.typeId, states: { ...p.states } });
                },
            };
        },
        setBlockType(/** @type {any} */ loc, /** @type {string} */ typeId) {
            if (fail.setBlockType) throw notTicking();
            const old = blocks.get(pk(loc));
            if (typeId === AIR) blocks.delete(pk(loc));
            else blocks.set(pk(loc), { typeId, states: {} });
            if (old?.typeId === FRAME_BLOCK) pendingBreaks.push({ block: dimension.getBlock(loc), dimension, brokenBlockPermutation: perm(old.typeId, old.states) });
        },
        spawnItem(/** @type {any} */ stack, /** @type {any} */ loc) {
            if (fail.spawn) throw notTicking();
            spawned.push({ stack, loc });
            return {};
        },
    };
    const mc = {
        dimension: (/** @type {string} */ id) => (id === DIM ? dimension : undefined),
        newItem: (/** @type {string} */ typeId, /** @type {number} */ amount) => ({ typeId, amount }),
    };

    /** @param {string} id @param {{ gameMode?: string, permissionLevel?: number, slots?: any[], admin?: boolean, at?: { x: number, y: number, z: number }, dim?: string, health?: number }} [p] at: by default 3 blocks from the frame */
    function addPlayer(id, p = {}) {
        const inv = new Array(36).fill(undefined);
        (p.slots ?? []).forEach((s, i) => { inv[i] = s; });
        const pl = { id, name: `name-${id}`, isValid: true, gameMode: p.gameMode ?? "Survival", permissionLevel: p.permissionLevel ?? 1, inv, leftover: false, giveThrows: false, admin: p.admin === true };
        Object.assign(pl, { location: p.at ?? { x: POS.x + 3, y: POS.y, z: POS.z }, dimension: { id: p.dim ?? DIM }, getComponent: () => ({ currentValue: p.health ?? 20 }) });
        players.set(id, pl);
        return pl;
    }
    const slotHandle = (/** @type {any} */ pl, /** @type {number} */ i) => ({ pl, i, get nameTag() { return pl.inv[i]?.nameTag; } });
    const items = {
        slot: (/** @type {any} */ p, /** @type {number} */ i) => (Number.isInteger(i) && i >= 0 && i < 36 ? slotHandle(p, i) : undefined),
        typeOf: (/** @type {any} */ s) => s?.pl.inv[s.i]?.typeId,
        readSnapshot: (/** @type {any} */ s) => ({ snap: s?.pl.inv[s.i]?.snap, pic: s?.pl.inv[s.i]?.pic }),
        newSnapshot(/** @type {any} */ item) {
            checkSnapshotItem(item); // the real size and id checks (ctx.items.newSnapshot runs them)
            return { typeId: item.typeId, snap: item.snap, pic: item.pic, nameTag: item.name };
        },
        give(/** @type {any} */ p, /** @type {any} */ stack) {
            if (p.giveThrows) throw new Error("boom");
            const i = p.inv.findIndex((/** @type {any} */ x) => x === undefined);
            if (i < 0 || p.leftover) return false;
            p.inv[i] = stack;
            return true;
        },
        hasFreeSlot: (/** @type {any} */ p) => p.inv.some((/** @type {any} */ x) => x === undefined),
        clearSlot(/** @type {any} */ p, /** @type {number} */ i, /** @type {(s: any) => boolean} */ expect) {
            if (!p.inv[i] || !expect(slotHandle(p, i))) return false;
            p.inv[i] = undefined;
            return true;
        },
    };
    const kv = memoryKV();
    if (o.record) kv.map.set(KEY, o.record);
    const ctx = {
        ready: true,
        frames: loadFrames(kv).frames,
        now: () => tick,
        on(/** @type {string} */ name, /** @type {any} */ fn, /** @type {string} */ tag) {
            handlers.set(name, [...(handlers.get(name) ?? []), { fn, tag }]);
            return () => {};
        },
        every: (/** @type {number} */ n, /** @type {string} */ tag, /** @type {any} */ fn, offset = 0) => { periodic.push({ n, tag, fn, offset }); },
        run: (/** @type {() => void} */ fn) => deferred.push(fn),
        later: (/** @type {number} */ t, /** @type {() => void} */ fn) => timers.push({ at: tick + Math.max(0, t), fn }),
        log: (/** @type {string} */ m) => logs.push(m),
        dbg: (/** @type {string} */ m) => dbgs.push(m),
        error: (/** @type {string} */ w, /** @type {unknown} */ e) => errors.push([w, String(e)]),
        playerById: (/** @type {string} */ id) => players.get(id),
        players: () => [...players.values()],
        isSpectator: (/** @type {any} */ p) => p.gameMode === "Spectator",
        valid: (/** @type {any} */ p) => !!p && p.isValid,
        isAdmin: (/** @type {any} */ p) => p.admin === true,
        playerReading: (/** @type {any} */ p) => ({ id: p.id, name: p.name, gameMode: p.gameMode, permissionLevel: p.permissionLevel }),
        session: (/** @type {any} */ p) => (sessions[p.id] ??= { d: {} }),
        msg: (/** @type {any} */ p, /** @type {string} */ key, args = [], opts = {}) => { checkKeyArgs(key, args, "frames msg"); msgs.push({ p: p.id, key, args, opts }); },
        soundAt: (/** @type {any} */ _d, /** @type {any} */ loc, /** @type {string} */ id) => sounds.push({ id, loc }),
        items,
    };
    const shown = [], hidden = [];
    const renderer = { show: (/** @type {string} */ k) => shown.push(k), hide: (/** @type {string} */ k) => hidden.push(k) };
    const eng = createFrameEngine(/** @type {any} */ (ctx), mc, { renderer });

    // the frame on the north face of a stone wall
    blocks.set(pk(WALL), { typeId: o.wall ?? "minecraft:stone", states: {} });
    if (o.frame !== false) blocks.set(pk(POS), { typeId: FRAME_BLOCK, states: { [PIC_STATE]: o.pic ?? 0, [FACE_STATE]: o.face ?? "north" } });

    /** Deliver deferred runs and the engine's deferred onBreak calls (as the game does after the removing call). */
    function flush() {
        for (let guard = 0; guard < 100 && (deferred.length || pendingBreaks.length); guard++) {
            while (deferred.length) /** @type {() => void} */ (deferred.shift())();
            while (pendingBreaks.length) eng.onBreak(pendingBreaks.shift());
        }
    }
    /** Advance n ticks: due timers, the periodic tasks, then flush. */
    function advance(n = 1) {
        for (let k = 0; k < n; k++) {
            tick++;
            for (const t of timers.filter((x) => x.at <= tick)) {
                timers.splice(timers.indexOf(t), 1);
                t.fn();
            }
            for (const p of periodic) if ((((tick - p.offset) % p.n) + p.n) % p.n === 0) p.fn(tick);
            flush();
        }
    }
    const frame = () => blocks.get(pk(POS));
    return {
        ctx, mc, eng, kv, blocks, unloaded, spawned, sounds, logs, errors, msgs, players, handlers, periodic, timers, shown, hidden,
        fail, dbgs, addPlayer, flush, advance, frame, dimension, setTick: (/** @type {number} */ t) => { tick = t; }, get tick() { return tick; },
    };
}

/** A press on our frame (what the press engine hands to frames.tap). */
function pressOn(pos = POS, o = {}) {
    return /** @type {any} */ ({
        tick: 0, source: "block", action: "frame", kind: null, itemType: "", slot: 0, data: undefined,
        block: { typeId: FRAME_BLOCK, location: { x: pos.x, y: pos.y, z: pos.z }, dimension: pos.dim, face: "North", ref: {} },
        entity: undefined, sneaking: false, inputMode: "Touch", ...o,
    });
}
/** A press while holding snapshot `s` in `slot`. */
const snapPress = (/** @type {any} */ s, slot = 0) => pressOn(POS, { kind: "snapshot", itemType: s.typeId, slot, data: s.snap });
/** The player's inventory copy of snapshot s. */
const item = (/** @type {any} */ s, name = undefined) => ({ typeId: s.typeId, snap: s.snap, pic: s.pic, nameTag: name });

/** Run fn with ENGINE.viewer.openFrame recorded. @param {(calls: any[]) => void} fn */
function withViewer(fn) {
    const orig = ENGINE.viewer.openFrame;
    const calls = [];
    ENGINE.viewer.openFrame = (player, view) => { calls.push({ player: player.id, view }); };
    try {
        fn(calls);
    } finally {
        ENGINE.viewer.openFrame = orig;
    }
}

// ── install ────────────────────────────────────────────────────────────────────

test("install: ENGINE.frames is implemented, the four events are D's, the poll runs every 40 ticks with its own offset", () => {
    const r = rig();
    const eng = install(/** @type {any} */ (r.ctx), r.mc);
    for (const n of ["tap", "onBreak", "take", "adminTake"]) assert.equal(isStub("frames", n), false, n);
    assert.equal(frameInternals.engine, eng);
    assert.deepEqual([...r.handlers.keys()].sort(), ["after.blockExplode", "after.playerBreakBlock", "after.playerPlaceBlock", "before.playerBreakBlock"]);
    for (const [, hs] of r.handlers) assert.ok(hs.every((h) => h.tag === "D"));
    assert.deepEqual(r.periodic.map((p) => [p.n, p.offset]), [[POLL_EVERY_TICKS, POLL_OFFSET]]);
    assert.ok(POLL_OFFSET > 0 && POLL_OFFSET < POLL_EVERY_TICKS);
    // the registry wrappers report a throw and answer with the safe value
    const pl = r.addPlayer("P1");
    pl.giveThrows = true;
    r.kv.set(KEY, recordJson("color"));
    r.ctx.frames = loadFrames(r.kv).frames;
    const before = r.errors.length;
    assert.equal(ENGINE.frames.take(pl, KEY, { roll: "aaaaaaaa", fr: 0, day: 3 }), false);
    assert.ok(r.errors.length > before, "items.give threw: recorded");
});

test("the WallRenderer hook: NullWallRenderer by default, replaceable, and a renderer's throw never breaks a commit", () => {
    assert.equal(wallRenderer(), NullWallRenderer);
    const seen = [];
    setWallRenderer({ show: (k) => seen.push(["show", k]), hide: (k) => seen.push(["hide", k]) });
    try {
        const r = rig();
        const eng = createFrameEngine(/** @type {any} */ (r.ctx), r.mc); // the module's current renderer
        const s = snapshot("bw");
        const pl = r.addPlayer("P1", { slots: [item(s)] });
        eng.tap(pl, snapPress(s));
        assert.deepEqual(seen, [["show", KEY]]);
        setWallRenderer({ show() { throw new Error("renderer bug"); }, hide() { throw new Error("renderer bug"); } });
        const t = eng.take(pl, KEY, s.ident);
        assert.equal(t, true, "the take went through");
        assert.ok(r.errors.some(([w]) => w === "frames: wall renderer"));
    } finally {
        setWallRenderer(undefined);
    }
    assert.equal(wallRenderer(), NullWallRenderer);
});

// ── taps ───────────────────────────────────────────────────────────────────────

test("tap with a snapshot on an empty frame hangs it: record, pic = its process, the captured slot cleared, add_item at the frame", () => {
    const r = rig();
    const s = snapshot("night", 2, 5);
    const pl = r.addPlayer("P1", { slots: [undefined, undefined, item(s, "Moon")] });
    r.eng.tap(pl, snapPress(s, 2));
    const rec = readRecord(r.kv.get(KEY));
    assert.ok(rec, "the record is written");
    assert.deepEqual([rec?.id, rec?.byId, rec?.by, rec?.name], [SNAPSHOT_IDS.night, "P1", "name-P1", "Moon"]);
    assert.deepEqual(identityOf(rec?.snap), s.ident);
    assert.equal(r.frame()?.states[PIC_STATE], 3, "night = 3");
    assert.equal(r.frame()?.states[FACE_STATE], "north", "the face is kept");
    assert.equal(pl.inv[2], undefined, "the snapshot left the hand");
    assert.deepEqual(r.sounds, [{ id: SOUND.add, loc: centreOf(POS) }]);
    assert.deepEqual(r.shown, [KEY]);
    assert.equal(frameCount(r.ctx.frames), 1);
    assert.deepEqual(r.msgs, []);
    assert.equal(r.eng.stats.hung, 1);
});

test("tap: a press whose data could not be read takes the captured slot's identity (same tick) and still hangs", () => {
    const r = rig();
    const s = snapshot("color");
    const pl = r.addPlayer("P1", { slots: [item(s)] });
    r.eng.tap(pl, pressOn(POS, { kind: "snapshot", itemType: s.typeId, slot: 0, data: undefined }));
    assert.ok(r.kv.get(KEY), "hung");
    assert.equal(pl.inv[0], undefined);
});

test("tap on a full frame opens C's viewer with the record and [Take] (canTake), and repairs pic; Adventure and Visitors only look", () => {
    const r = rig({ record: recordJson("ir"), pic: 0 });
    const pl = r.addPlayer("P1");
    const adv = r.addPlayer("A1", { gameMode: "Adventure" });
    const vis = r.addPlayer("V1", { permissionLevel: 0 });
    withViewer((calls) => {
        r.eng.tap(pl, pressOn());
        r.eng.tap(adv, pressOn());
        r.eng.tap(vis, pressOn());
        assert.equal(calls.length, 3);
        const v = calls[0].view;
        assert.deepEqual([v.key, v.pos, v.canTake], [KEY, POS, true]);
        assert.equal(v.record.id, SNAPSHOT_IDS.ir);
        assert.deepEqual([calls[1].view.canTake, calls[2].view.canTake], [false, false]);
    });
    assert.equal(r.frame()?.states[PIC_STATE], 4, "pic repaired from the record (ir = 4)");
    assert.deepEqual(r.msgs, []);
});

test("tap refusals: an empty frame + anything else hints; view-only with a snapshot; a damaged snapshot; a picture without a record", () => {
    const r = rig();
    const pl = r.addPlayer("P1", { slots: [{ typeId: "minecraft:stick" }] });
    r.eng.tap(pl, pressOn(POS, { itemType: "minecraft:stick" }));
    assert.deepEqual(r.msgs.pop(), { p: "P1", key: MSG.hold, args: [], opts: {} });
    const s = snapshot("bw");
    const adv = r.addPlayer("A1", { gameMode: "Adventure", slots: [item(s)] });
    r.eng.tap(adv, snapPress(s));
    assert.equal(r.msgs.pop()?.key, MSG.viewOnly);
    assert.ok(adv.inv[0], "the snapshot stays in hand");
    const bad = { ...item(s), pic: "P1:AAAA" };
    const p2 = r.addPlayer("P2", { slots: [bad] });
    r.eng.tap(p2, snapPress({ ...s }));
    assert.equal(r.msgs.pop()?.key, MSG.damaged);
    assert.ok(p2.inv[0], "the damaged snapshot stays in hand");
    assert.equal(r.kv.get(KEY), undefined, "nothing was hung");
    // /clone: a frame shows a picture with no record behind it
    r.blocks.set(pk(POS), { typeId: FRAME_BLOCK, states: { [PIC_STATE]: 2, [FACE_STATE]: "north" } });
    r.eng.tap(pl, pressOn());
    assert.equal(r.msgs.pop()?.key, MSG.empty);
    assert.equal(r.frame()?.states[PIC_STATE], 0, "repaired to empty");
});

test("caps: the 33rd frame of one hanger is refused with 'Photo Frame limit reached: 32' and the snapshot stays", () => {
    const r = rig();
    for (let i = 0; i < 32; i++) r.kv.set(frameKey({ dim: DIM, x: 1000 + i, y: 64, z: 1000 }), recordJson("bw", "P1"));
    r.ctx.frames = loadFrames(r.kv).frames;
    const s = snapshot("color");
    const pl = r.addPlayer("P1", { slots: [item(s)] });
    r.eng.tap(pl, snapPress(s));
    assert.deepEqual(r.msgs.pop(), { p: "P1", key: MSG.limit, args: ["32"], opts: {} });
    assert.ok(pl.inv[0]);
    assert.equal(r.kv.get(KEY), undefined);
});

test("tap on a frame whose wall is gone pops it (an empty one too): air, the frame item and the break sound at the frame", () => {
    const r = rig();
    r.blocks.delete(pk(WALL));
    const pl = r.addPlayer("P1");
    r.eng.tap(pl, pressOn());
    r.flush();
    assert.equal(r.frame(), undefined, "the frame is gone");
    assert.deepEqual(r.spawned.map((x) => x.stack.typeId), [FRAME_BLOCK]);
    assert.deepEqual(r.spawned[0].loc, centreOf(POS));
    assert.deepEqual(r.sounds.map((x) => x.id), [SOUND.pop]);
});

test("tap before the world store is loaded, on a press without a block, or by a player who left: nothing happens", () => {
    const r = rig({ record: recordJson("color") });
    const pl = r.addPlayer("P1");
    withViewer((calls) => {
        r.ctx.ready = false;
        r.eng.tap(pl, pressOn());
        r.ctx.ready = true;
        r.eng.tap(pl, pressOn(POS, { block: undefined }));
        pl.isValid = false;
        r.eng.tap(pl, pressOn());
        assert.equal(calls.length, 0);
    });
    assert.deepEqual(r.errors, []);
});

// ── take / adminTake ───────────────────────────────────────────────────────────

test("take gives back exactly the hung snapshot (snap, pic, name), deletes the record, empties the frame, remove_item", () => {
    const r = rig();
    const s = snapshot("color", 4, 7, "bbbbbbbb");
    const owner = r.addPlayer("P1", { slots: [item(s, "Sunset")] });
    r.eng.tap(owner, snapPress(s));
    const taker = r.addPlayer("P2");
    r.sounds.length = 0;
    assert.equal(r.eng.take(taker, KEY, s.ident), true);
    const got = taker.inv.find((x) => x);
    assert.deepEqual([got.typeId, got.snap, got.pic, got.nameTag], [s.typeId, s.snap, s.pic, "Sunset"]);
    assert.equal(r.kv.get(KEY), undefined);
    assert.equal(frameCount(r.ctx.frames), 0);
    assert.equal(r.frame()?.states[PIC_STATE], 0);
    assert.deepEqual(r.sounds.map((x) => x.id), [SOUND.remove]);
    assert.deepEqual(r.hidden, [KEY]);
    // a second taker (the same viewer page): 'This frame is empty'
    assert.equal(r.eng.take(owner, KEY, s.ident), false);
    assert.equal(r.msgs.pop()?.key, MSG.empty);
});

test("take refusals keep the record: a full inventory or a leftover ('Make room…' + random.click 0.6), another snapshot now, view-only", () => {
    const r = rig({ record: recordJson("night"), pic: 3 });
    const ident = identityOf(readRecord(r.kv.get(KEY))?.snap);
    const full = r.addPlayer("F1", { slots: new Array(36).fill({ typeId: "minecraft:dirt" }) });
    assert.equal(r.eng.take(full, KEY, /** @type {any} */ (ident)), false);
    assert.deepEqual(r.msgs.pop(), { p: "F1", key: MSG.invFull, args: [], opts: MSG_OPTS[MSG.invFull] });
    assert.deepEqual(MSG_OPTS[MSG.invFull], { sound: "random.click", pitch: 0.6 });
    const lo = r.addPlayer("L1");
    lo.leftover = true;
    assert.equal(r.eng.take(lo, KEY, /** @type {any} */ (ident)), false);
    assert.equal(r.msgs.pop()?.key, MSG.invFull);
    assert.equal(r.eng.take(r.addPlayer("P1"), KEY, { roll: "zzzzzzzz", fr: 0, day: 3 }), false, "stale: another snapshot hangs here now");
    assert.equal(r.eng.take(r.addPlayer("A1", { gameMode: "Adventure" }), KEY, /** @type {any} */ (ident)), false);
    assert.equal(r.msgs.pop()?.key, MSG.viewOnly);
    assert.ok(r.kv.get(KEY), "the record is still there");
    assert.equal(r.spawned.length, 0, "nothing was dropped");
    assert.equal(r.eng.take(r.addPlayer("P3"), "filmcam:pf|bad", /** @type {any} */ (ident)), false, "a malformed key");
});

test("adminTake (/filmcam:frames n): isAdmin re-checked; no game-mode or identity check, works in an unloaded chunk, refuses a full inventory; no message", () => {
    const r = rig({ record: recordJson("bw"), pic: 1 });
    // a caller that skipped its own isAdmin guard (script-run commands bypass rights): nothing moves
    const member = r.addPlayer("M1");
    assert.deepEqual(r.eng.adminTake(member, KEY), { ok: false, outcome: "rights" });
    assert.ok(r.kv.get(KEY), "the record stays");
    assert.ok(member.inv.every((x) => x === undefined), "nothing was given");
    assert.equal(r.frame()?.states[PIC_STATE], 1);
    assert.deepEqual(r.msgs, []);
    const adv = r.addPlayer("OP", { gameMode: "Adventure", admin: true });
    const res = r.eng.adminTake(adv, KEY);
    assert.deepEqual([res.ok, res.outcome], [true, "taken"]);
    assert.ok(adv.inv[0]);
    assert.equal(r.frame()?.states[PIC_STATE], 0);
    assert.deepEqual(r.msgs, []);
    // an unloaded frame
    r.kv.set(KEY, recordJson("color"));
    r.ctx.frames = loadFrames(r.kv).frames;
    r.unloaded.add(col(POS));
    const res2 = r.eng.adminTake(adv, KEY);
    assert.deepEqual([res2.ok, res2.outcome], [true, "taken"]);
    r.unloaded.clear();
    assert.equal(r.frame()?.states[PIC_STATE], 0, "the picture was not touched (unloaded)");
    // full inventory
    r.kv.set(KEY, recordJson("color"));
    r.ctx.frames = loadFrames(r.kv).frames;
    const full = r.addPlayer("OP2", { slots: new Array(36).fill({ typeId: "minecraft:dirt" }), admin: true });
    const res3 = r.eng.adminTake(full, KEY);
    assert.deepEqual([res3.ok, res3.outcome], [false, "inv_full"]);
    assert.ok(r.kv.get(KEY));
    assert.deepEqual(r.msgs, [], "E answers, not D");
    assert.deepEqual(r.eng.adminTake(full, "nonsense"), { ok: false, outcome: "gone" });
});

// ── onBreak ────────────────────────────────────────────────────────────────────

test("onBreak by a player: the snapshot goes into the breaker's inventory (entitySource), the record is deleted, nothing drops", () => {
    const r = rig({ record: recordJson("color"), pic: 2 });
    const pl = r.addPlayer("P1");
    r.blocks.delete(pk(POS));
    r.eng.onBreak({ block: r.dimension.getBlock(POS), dimension: r.dimension, entitySource: { typeId: "minecraft:player", id: "P1" } });
    assert.equal(pl.inv[0]?.typeId, SNAPSHOT_IDS.color);
    assert.equal(r.kv.get(KEY), undefined);
    assert.equal(r.spawned.length, 0);
    assert.deepEqual(r.hidden, [KEY]);
});

test("onBreak with no player (commands, scripts) drops the snapshot at the frame centre and logs it; a full breaker too", () => {
    let r = rig({ record: recordJson("bw") });
    r.addPlayer("near");
    r.dimension.setBlockType(POS, AIR);
    r.flush();
    assert.deepEqual(r.spawned.map((x) => [x.stack.typeId, x.loc]), [[SNAPSHOT_IDS.bw, centreOf(POS)]]);
    assert.equal(r.kv.get(KEY), undefined);
    assert.ok(r.logs.some((l) => l.includes("snapshot dropped")), r.logs.join("\n"));
    assert.ok(!r.logs.some((l) => /error/i.test(l)), "run.sh greps the word");
    r = rig({ record: recordJson("ir") });
    r.addPlayer("near");
    const full = r.addPlayer("F1", { slots: new Array(36).fill({ typeId: "minecraft:dirt" }) });
    r.blocks.delete(pk(POS));
    r.eng.onBreak({ block: r.dimension.getBlock(POS), dimension: r.dimension, entitySource: { typeId: "minecraft:player", id: full.id } });
    assert.deepEqual(r.spawned.map((x) => x.stack.typeId), [SNAPSHOT_IDS.ir], "the leftover drops (decision 19)");
    // a mob as the source counts as no player
    r = rig({ record: recordJson("ir") });
    r.addPlayer("near");
    r.blocks.delete(pk(POS));
    r.eng.onBreak({ block: r.dimension.getBlock(POS), dimension: r.dimension, entitySource: { typeId: "minecraft:wither", id: "-5" } });
    assert.equal(r.spawned.length, 1);
});

test("onBreak when the frame was replaced by itself keeps the record and repairs pic; before the store is loaded it leaves all to the poll", () => {
    const r = rig({ record: recordJson("night"), pic: 3 });
    r.blocks.set(pk(POS), { typeId: FRAME_BLOCK, states: { [PIC_STATE]: 0, [FACE_STATE]: "north" } });
    r.eng.onBreak({ block: r.dimension.getBlock(POS), dimension: r.dimension });
    assert.ok(r.kv.get(KEY));
    assert.equal(r.frame()?.states[PIC_STATE], 3);
    assert.deepEqual(r.shown, [KEY]);
    r.ctx.ready = false;
    r.blocks.delete(pk(POS));
    r.eng.onBreak({ block: r.dimension.getBlock(POS), dimension: r.dimension });
    assert.ok(r.kv.get(KEY), "kept: the poll settles it after the load");
    assert.ok(r.logs.some((l) => l.includes("left to the poll")));
    assert.deepEqual(r.errors, []);
});

test("dup over loss: a removal whose snapshot can't be spawned keeps the record (no ctx.error, one log line); the poll hands it over later", () => {
    const r = rig({ record: recordJson("night"), pic: 3 });
    r.addPlayer("near");
    r.fail.spawn = true; // spawnItem refused (an unloaded or not ticking chunk)
    r.dimension.setBlockType(POS, AIR); // a command or a script: onBreak with no player
    r.flush();
    assert.equal(r.frame(), undefined, "the frame is gone");
    assert.equal(r.spawned.length, 0, "nothing could be spawned …");
    assert.ok(r.kv.get(KEY) && r.ctx.frames.index.has(KEY), "… so the record stays: the snapshot is not lost");
    assert.deepEqual(r.errors, [], "no ctx.error: the engine refused, nothing is broken");
    assert.ok(!r.logs.some((l) => l.includes("snapshot dropped")));
    assert.equal(r.logs.filter((l) => l.includes("could not be dropped yet")).length, 1);
    assert.ok(!r.logs.some((l) => /error/i.test(l)), "run.sh greps the word");
    assert.deepEqual([r.eng.stats.kept, r.eng.stats.deferred], [1, 1]);
    assert.ok(r.dbgs.some((m) => m.includes("snapshot drop deferred")), r.dbgs.join("\n"));
    // the poll: a wrong reading, its re-read → a full inventory near: it waits
    const near = /** @type {any} */ (r.ctx.playerById("near"));
    near.inv.fill({ typeId: "minecraft:dirt" });
    assert.equal(r.eng.pollKey(KEY, r.tick), "wrong_once");
    r.advance(RECHECK_TICKS);
    assert.ok(r.kv.get(KEY));
    assert.deepEqual([r.eng.stats.kept, r.eng.stats.waiting], [1, 1]);
    assert.equal(r.logs.filter((l) => l.includes("could not be dropped yet")).length, 1, "logged once per record");
    // room again: the next visit hands the snapshot over and ends the record; nothing was ever spawned
    near.inv[7] = undefined;
    assert.equal(r.eng.pollKey(KEY, r.tick + POLL_EVERY_TICKS), "removed");
    assert.equal(r.kv.get(KEY), undefined);
    assert.deepEqual([near.inv[7]?.typeId, r.spawned.length], [SNAPSHOT_IDS.night, 0]);
    assert.ok(r.logs.some((l) => l.includes("is gone: snapshot handed to a player")));
    assert.deepEqual(r.errors, []);
});

test("dup over loss: a record whose snapshot item can't be built is kept as well (that one is a ctx.error)", () => {
    const r = rig({ record: recordJson("bw") });
    r.addPlayer("near");
    r.ctx.items.newSnapshot = () => { throw new RangeError("no such item"); };
    r.blocks.delete(pk(POS));
    r.eng.onBreak({ block: r.dimension.getBlock(POS), dimension: r.dimension });
    assert.ok(r.kv.get(KEY), "the record stays");
    assert.equal(r.spawned.length, 0);
    assert.ok(r.errors.some(([w]) => w === "frames: snapshot item"), "a defect: reported");
    assert.equal(r.eng.stats.kept, 1);
});

test("a loaded chunk that is not ticking: the poll's pop and repair and the support check's pop are 'unknown' — no ctx.error, retried", () => {
    // the poll pops a floating full frame
    let r = rig({ record: recordJson("color"), pic: 2 });
    r.addPlayer("near");
    r.blocks.delete(pk(WALL));
    r.fail.setBlockType = true;
    assert.equal(r.eng.pollKey(KEY, 100), "unknown");
    assert.equal(r.eng.pollKey(KEY, 140), "unknown", "every round tries again …");
    assert.deepEqual(r.errors, [], "… without a ctx.error (no 'frames: poll failed' line)");
    assert.ok(r.frame() && r.kv.get(KEY), "nothing changed");
    assert.deepEqual([r.spawned.length, r.sounds.length, r.eng.stats.deferred], [0, 0, 2], "no frame item, no sound");
    r.fail.setBlockType = false;
    assert.equal(r.eng.pollKey(KEY, 180), "popped");
    r.flush();
    assert.deepEqual(r.spawned.map((x) => x.stack.typeId), [FRAME_BLOCK], "the frame drops, the snapshot is handed over");
    assert.equal(r.ctx.playerById("near").inv[0]?.typeId, SNAPSHOT_IDS.color);
    // the poll repairs a picture
    r = rig({ record: recordJson("ir"), pic: 0 });
    r.addPlayer("near");
    r.fail.setPermutation = true;
    assert.equal(r.eng.pollKey(KEY, 100), "unknown");
    assert.deepEqual(r.errors, []);
    r.fail.setPermutation = false;
    assert.equal(r.eng.pollKey(KEY, 140), "repaired");
    assert.equal(r.frame()?.states[PIC_STATE], 4);
    // the support check after an explosion
    r = rig();
    r.addPlayer("near");
    r.blocks.delete(pk(WALL));
    r.fail.setBlockType = true;
    r.eng.queueSupport({ location: WALL }, r.dimension);
    r.advance(1);
    assert.ok(r.frame(), "still floating");
    assert.deepEqual(r.errors, [], "no 'frames: support check' failure");
    assert.equal(r.eng.stats.deferred, 1);
    // a player's tap is no such case: the chunk ticks where a player taps, so a refusal there is a real failure
    r.fail.setBlockType = false;
    r.fail.setPermutation = true;
    const pl = r.addPlayer("P1");
    r.blocks.set(pk(WALL), { typeId: "minecraft:stone", states: {} });
    r.blocks.set(pk(POS), { typeId: FRAME_BLOCK, states: { [PIC_STATE]: 2, [FACE_STATE]: "north" } });
    install(/** @type {any} */ (r.ctx), r.mc, { renderer: NullWallRenderer });
    ENGINE.frames.tap(pl, pressOn());
    assert.ok(r.errors.some(([w]) => w === "frames.tap"), "reported");
});

test("the wall renderer hears show() for an adoption and for the poll's repair of a picture (with the record)", () => {
    let r = rig({ record: recordJson("ir"), frame: false });
    install(/** @type {any} */ (r.ctx), r.mc, { renderer: { show: (k, rec) => r.shown.push(`${k}:${rec?.id}`), hide: (k) => r.hidden.push(k) } });
    r.blocks.set(pk(POS), { typeId: FRAME_BLOCK, states: { [PIC_STATE]: 0, [FACE_STATE]: "north" } });
    r.handlers.get("after.playerPlaceBlock")?.[0].fn({ block: r.dimension.getBlock(POS), dimension: r.dimension, player: {} });
    assert.deepEqual(r.shown, [`${KEY}:${SNAPSHOT_IDS.ir}`]);
    r = rig({ record: recordJson("bw"), pic: 3 });
    assert.equal(r.eng.pollKey(KEY, 100), "repaired");
    assert.deepEqual(r.shown, [KEY]);
    assert.equal(r.eng.pollKey(KEY, 140), "ok");
    assert.deepEqual(r.shown, [KEY], "a right picture is no news");
});

test("the poll reads no record while the picture is right (the index keeps the pic)", () => {
    const r = rig({ record: recordJson("color"), pic: 2 });
    let reads = 0;
    const get = r.kv.get;
    r.ctx.frames.kv = { ...r.ctx.frames.kv, get: (/** @type {string} */ k) => (reads++, get(k)) };
    for (let t = 0; t < 5; t++) assert.equal(r.eng.pollKey(KEY, 100 + 40 * t), "ok");
    assert.equal(reads, 0);
});

test("a snapshot whose name the item can't carry still comes back, without the name", () => {
    const s = snapshot("color");
    const json = encodePhotoFrameRecord({ id: s.typeId, snap: JSON.parse(s.snap), pic: s.pic, name: "x".repeat(300), by: "n", byId: "P1" });
    const r = rig({ record: json, pic: 2 });
    const pl = r.addPlayer("P1");
    assert.equal(r.eng.take(pl, KEY, s.ident), true);
    assert.equal(pl.inv[0]?.nameTag, undefined);
    assert.equal(pl.inv[0]?.snap, s.snap);
});

// ── the break guard ────────────────────────────────────────────────────────────

test("break guard: a full frame + no free slot → cancel and 'Make room…' (deferred, at most once per 20 ticks); otherwise no cancel", () => {
    const r = rig({ record: recordJson("color"), pic: 2 });
    const full = r.addPlayer("F1", { slots: new Array(36).fill({ typeId: "minecraft:dirt" }) });
    const ev = () => ({ block: r.dimension.getBlock(POS), dimension: r.dimension, player: full, cancel: false });
    const e1 = ev();
    r.eng.guardBreak(e1);
    assert.equal(e1.cancel, true);
    assert.deepEqual(r.msgs, [], "restricted mode: the message waits for ctx.run");
    r.flush();
    assert.deepEqual(r.msgs, [{ p: "F1", key: MSG.invFull, args: [], opts: MSG_OPTS[MSG.invFull] }]);
    const e2 = ev();
    r.eng.guardBreak(e2);
    r.flush();
    assert.equal(e2.cancel, true, "still cancelled…");
    assert.equal(r.msgs.length, 1, "…without a second message within 20 ticks");
    r.setTick(r.tick + GUARD_MSG_TICKS);
    r.eng.guardBreak(ev());
    r.flush();
    assert.equal(r.msgs.length, 2);
    // a free slot, an empty frame, another block, an event someone else cancelled
    const pl = r.addPlayer("P1");
    const e3 = { ...ev(), player: pl };
    r.eng.guardBreak(e3);
    assert.equal(e3.cancel, false);
    // a raised photographer's break that A already cancelled: a full player with no recent message, so only the
    // "already cancelled" rule can keep D quiet (the 20-tick message throttle can't)
    const full2 = r.addPlayer("F2", { slots: new Array(36).fill({ typeId: "minecraft:dirt" }) });
    const guarded = r.eng.stats.guarded;
    const e4 = { ...ev(), player: full2, cancel: true };
    r.eng.guardBreak(e4);
    r.flush();
    assert.equal(e4.cancel, true);
    assert.equal(r.eng.stats.guarded, guarded, "an already cancelled event is left alone: not counted …");
    assert.equal(r.msgs.length, 2, "… and no 'Make room…' for it");
    const e4b = { ...ev(), player: full2, cancel: false };
    r.eng.guardBreak(e4b);
    r.flush();
    assert.deepEqual([e4b.cancel, r.eng.stats.guarded, r.msgs.length], [true, guarded + 1, 3], "the same player's own break is guarded");
    const stone = { block: r.dimension.getBlock(WALL), dimension: r.dimension, player: full, cancel: false };
    r.eng.guardBreak(stone);
    assert.equal(stone.cancel, false);
    r.kv.set(KEY, undefined);
    r.ctx.frames = loadFrames(r.kv).frames;
    const e5 = ev();
    r.eng.guardBreak(e5);
    assert.equal(e5.cancel, false, "an empty frame breaks freely");
});

// ── the support check ──────────────────────────────────────────────────────────

test("support: a player breaks the wall → 1 tick later the frame pops (frame item, break sound) and onBreak drops its snapshot", () => {
    const r = rig({ record: recordJson("color"), pic: 2 });
    r.addPlayer("near");
    install(/** @type {any} */ (r.ctx), r.mc, { renderer: NullWallRenderer });
    r.blocks.delete(pk(WALL));
    const h = r.handlers.get("after.playerBreakBlock")?.[0];
    h?.fn({ block: r.dimension.getBlock(WALL), dimension: r.dimension, player: {} });
    assert.ok(r.frame(), "nothing happens in the event itself");
    r.advance(1);
    assert.equal(r.frame(), undefined, "popped");
    assert.deepEqual(r.spawned.map((x) => x.stack.typeId).sort(), [FRAME_BLOCK, SNAPSHOT_IDS.color].sort());
    assert.ok(r.spawned.every((x) => x.loc.x === POS.x + 0.5 && x.loc.z === POS.z + 0.5));
    assert.deepEqual(r.sounds.map((x) => x.id), [SOUND.pop]);
    assert.equal(r.kv.get(KEY), undefined);
});

test("support: an empty frame pops too; a frame hanging on another block stays; water behind counts as gone", () => {
    const r = rig({ face: "north" });
    // a frame west of the wall that faces east hangs on the block west of IT (x 8), not on the wall (that would be
    // block_face west: support = position − normal = x + 1)
    const other = { x: 9, y: 64, z: 11 };
    r.blocks.set(pk(other), { typeId: FRAME_BLOCK, states: { [PIC_STATE]: 0, [FACE_STATE]: "east" } });
    r.blocks.set(pk({ x: 8, y: 64, z: 11 }), { typeId: "minecraft:stone", states: {} });
    r.blocks.set(pk(WALL), { typeId: "minecraft:water", states: {} });
    r.eng.queueSupport({ location: WALL }, r.dimension);
    r.advance(1);
    assert.equal(r.frame(), undefined, "the empty frame popped (water behind it)");
    assert.equal(r.spawned.filter((x) => x.stack.typeId === FRAME_BLOCK).length, 1);
    assert.equal(r.blocks.get(pk(other))?.typeId, FRAME_BLOCK, "the west-facing frame does not hang on the removed block");
});

test("support: a cell next to two removed blocks is checked once and still pops a frame that hung on the second one", () => {
    const r = rig({ frame: false });
    // the frame at (10, 64, 10) faces west: it hangs on (11, 64, 10); (10, 64, 11) north-south of it is removed too
    r.blocks.set(pk(POS), { typeId: FRAME_BLOCK, states: { [PIC_STATE]: 0, [FACE_STATE]: "west" } });
    const east = { x: 11, y: 64, z: 10 };
    r.blocks.set(pk(east), { typeId: "minecraft:stone", states: {} });
    r.blocks.delete(pk(east));
    r.blocks.delete(pk(WALL));
    r.eng.queueSupport({ location: WALL }, r.dimension); // first: the cell is its north neighbour (face north expected)
    r.eng.queueSupport({ location: east }, r.dimension); // then: its west neighbour (face west — the frame's)
    r.advance(1);
    assert.equal(r.frame(), undefined, "popped although the cell was first seen for the other removed block");
    assert.deepEqual(r.spawned.map((x) => x.stack.typeId), [FRAME_BLOCK]);
});

test("support: an explosion's removed blocks are checked in one deferred pass, spread over ticks by the read budget", () => {
    const r = rig({ record: recordJson("bw"), pic: 1 });
    r.addPlayer("near");
    r.blocks.delete(pk(WALL));
    for (let i = 0; i < 100; i++) r.eng.queueSupport({ location: { x: 200 + i, y: 64, z: 200 } }, r.dimension);
    r.eng.queueSupport({ location: WALL }, r.dimension);
    assert.equal(r.timers.length, 1, "one deferred pass, not one per block");
    r.advance(1);
    const perTick = Math.floor(SUPPORT_READS_PER_TICK / 4);
    assert.ok(perTick < 101, "the budget splits this explosion");
    assert.ok(r.frame(), "the wall's frame is in the second batch");
    r.advance(1);
    assert.equal(r.frame(), undefined, "popped in the next tick");
    assert.equal(r.timers.length, 0);
});

// ── the poll ───────────────────────────────────────────────────────────────────

test("poll: a foreign setPermutation (no onBreak) is read again 5 ticks later and its snapshot goes to the player near", () => {
    const r = rig({ record: recordJson("color"), pic: 2 });
    r.addPlayer("near");
    install(/** @type {any} */ (r.ctx), r.mc, { renderer: NullWallRenderer });
    r.blocks.set(pk(POS), { typeId: "minecraft:stone", states: {} });
    r.setTick(40 * 100 + POLL_OFFSET - 1);
    r.advance(1); // the poll's tick
    assert.ok(r.kv.get(KEY), "one wrong reading is not enough");
    assert.equal(r.timers.length, 1);
    r.advance(RECHECK_TICKS - 1);
    assert.ok(r.kv.get(KEY));
    r.advance(1);
    assert.equal(r.kv.get(KEY), undefined, "the second wrong reading removed it");
    assert.deepEqual([r.ctx.playerById("near").inv[0]?.typeId, r.spawned.length], [SNAPSHOT_IDS.color, 0]);
    assert.ok(r.logs.some((l) => l.includes("is gone: snapshot handed")));
});

test("poll: the snapshot of a frame that is gone waits for a player who can take it, who is told; nobody, a far one, a spectator, another dimension, a full inventory, view-only, dead: it stays", () => {
    const r = rig({ record: recordJson("color"), pic: 2 });
    r.blocks.set(pk(POS), { typeId: "minecraft:air", states: {} }); // broken under an older version, which kept the record
    assert.equal(r.eng.pollKey(KEY, 100), "wrong_once");
    assert.equal(r.eng.pollKey(KEY, 140), "waiting", "nobody online");
    const c = centreOf(POS);
    const far = r.addPlayer("far", { at: { x: c.x + TAKER_NEAR + 0.1, y: c.y, z: c.z } });
    r.addPlayer("ghost", { gameMode: "Spectator", at: c });
    r.addPlayer("nether", { at: c, dim: "minecraft:nether" });
    r.addPlayer("gone", { at: c }).isValid = false;
    const full = r.addPlayer("full", { at: c, slots: new Array(36).fill({ typeId: "minecraft:dirt" }) });
    r.addPlayer("adventure", { at: c, gameMode: "Adventure" });
    r.addPlayer("visitor", { at: c, permissionLevel: 0 });
    r.addPlayer("dead", { at: c, health: 0 });
    Object.defineProperty(r.addPlayer("leaving", { at: c }), "location", { get() { throw new Error("left"); } });
    for (let t = 180; t < 180 + 40 * 200; t += 40) assert.equal(r.eng.pollKey(KEY, t), "waiting");
    assert.ok(r.kv.get(KEY) && r.ctx.frames.index.has(KEY), "the record is there after all that time");
    assert.deepEqual([r.spawned.length, r.msgs.length, r.eng.stats.waiting], [0, 0, 201]);
    assert.equal(r.logs.filter((l) => l.includes("waits for a player who can take it")).length, 1, "logged once");
    // every round looks at the waiting ones: whoever comes gets it at the next round, the nearest of two
    far.location = { x: c.x + TAKER_NEAR, y: c.y, z: c.z };
    const second = r.addPlayer("second", { at: { x: c.x, y: c.y - TAKER_NEAR + 1, z: c.z } });
    r.addPlayer("third", { at: { x: c.x, y: c.y + TAKER_NEAR - 0.5, z: c.z } });
    assert.equal(TAKER_NEAR, 8);
    r.eng.pollBatch(9000);
    assert.equal(r.kv.get(KEY), undefined);
    assert.deepEqual([second.inv[0]?.typeId, far.inv[0], full.inv[0].typeId, r.spawned.length], [SNAPSHOT_IDS.color, undefined, "minecraft:dirt", 0]);
    assert.deepEqual(r.msgs.map((m) => [m.p, m.key]), [["second", MSG.handed]], "the one who got it is told, once");
    assert.deepEqual(r.errors, []);
});

test("nobody near: a frame removed by a command, one without its wall, an explosion: the record waits and nothing lies on the ground; a passer-by gets it although 40 records are polled in turn", () => {
    const r = rig({ record: recordJson("night"), pic: 3 });
    for (let i = 0; i < 40; i++) {
        const pos = { dim: DIM, x: 100 + 2 * i, y: 64, z: 10 };
        r.kv.set(frameKey(pos), recordJson("bw"));
        r.blocks.set(pk(pos), { typeId: FRAME_BLOCK, states: { [PIC_STATE]: 1, [FACE_STATE]: "north" } });
        r.blocks.set(pk({ ...pos, z: 11 }), { typeId: "minecraft:stone", states: {} });
    }
    r.ctx.frames = loadFrames(r.kv).frames;
    const wall = r.blocks.get(pk(WALL));
    r.blocks.delete(pk(WALL));
    assert.equal(r.eng.pollKey(KEY, 100), "waiting");
    assert.ok(r.frame() && r.kv.get(KEY), "the frame stays up without its wall");
    r.blocks.set(pk(WALL), /** @type {any} */ (wall));
    assert.equal(r.eng.pollKey(KEY, 140), "ok", "the wall is back");
    r.blocks.delete(pk(WALL));
    r.eng.queueSupport({ location: WALL }, r.dimension);
    r.advance(1);
    assert.ok(r.frame() && r.kv.get(KEY), "an explosion with nobody near: the full frame stays up too");
    assert.equal(r.logs.filter((l) => l.includes("waits for a player who can take it")).length, 2, "said again for the second loss, once each");
    r.blocks.set(pk(WALL), /** @type {any} */ (wall));
    r.dimension.setBlockType(POS, AIR);
    r.flush();
    assert.ok(r.kv.get(KEY));
    assert.deepEqual([r.spawned.length, r.eng.stats.waiting], [0, 3]);
    r.ctx.frames.cursor = 8; // the round's own eight are others
    const polled = r.eng.stats.polled;
    r.addPlayer("far", { at: { x: 0, y: 200, z: 0 } });
    r.eng.pollBatch(r.tick);
    assert.equal(r.eng.stats.polled - polled, 8, "nobody near: no reads for the waiting one");
    r.ctx.frames.cursor = 8;
    const p = r.addPlayer("walker");
    r.eng.pollBatch(r.tick);
    r.advance(RECHECK_TICKS);
    assert.deepEqual([p.inv[0]?.typeId, r.kv.get(KEY)], [SNAPSHOT_IDS.night, undefined]);
    assert.deepEqual([r.spawned.length, r.errors.length], [0, 0]);
});

test("a full frame without its wall: a player with no room or in Adventure looks at it and it stays up; with room it comes off; the poll hands its snapshot to a player on the floor below", () => {
    for (const [who, over] of /** @type {[string, any][]} */ ([["full", { slots: new Array(36).fill({ typeId: "minecraft:dirt" }) }], ["adventure", { gameMode: "Adventure" }]])) {
        const r = rig({ record: recordJson("ir"), pic: 4 });
        r.addPlayer(who, over);
        r.blocks.delete(pk(WALL));
        assert.equal(commitFrame(r.ctx.frames, { type: "tap", pos: POS, playerId: who }, r.eng.env, r.tick).outcome, "view", who);
        assert.equal(r.eng.pollKey(KEY, 100), "waiting", who);
        assert.ok(r.frame() && r.kv.get(KEY), who);
        assert.equal(r.spawned.length, 0, who);
    }
    const r = rig({ record: recordJson("ir"), pic: 4 });
    r.blocks.delete(pk(WALL));
    const c = centreOf(POS), below = r.addPlayer("below", { at: { x: c.x, y: c.y - 7, z: c.z } });
    assert.equal(r.eng.pollKey(KEY, 100), "popped");
    r.flush();
    assert.deepEqual([below.inv[0]?.typeId, below.inv[1], r.kv.get(KEY), r.frame()], [SNAPSHOT_IDS.ir, undefined, undefined, undefined]);
    assert.deepEqual(r.spawned.map((x) => x.stack.typeId), [FRAME_BLOCK]);
    assert.deepEqual(r.msgs.map((m) => [m.p, m.key]), [["below", MSG.handed]]);
    const t = rig({ record: recordJson("ir"), pic: 4 });
    t.addPlayer("tapper");
    t.blocks.delete(pk(WALL));
    assert.equal(commitFrame(t.ctx.frames, { type: "tap", pos: POS, playerId: "tapper" }, t.eng.env, t.tick).outcome, "popped");
    t.flush();
    assert.deepEqual(t.spawned.map((x) => x.stack.typeId).sort(), [FRAME_BLOCK, SNAPSHOT_IDS.ir].sort(), "a tap: at the frame, as before");
    assert.equal(t.kv.get(KEY), undefined);
});

test("a breaker who has left before the break is worked off, nobody near: the snapshot waits; an index entry without a record comes off its missing wall", () => {
    const r = rig({ record: recordJson("ir"), pic: 4 });
    r.blocks.delete(pk(POS));
    r.eng.onBreak({ block: r.dimension.getBlock(POS), dimension: r.dimension, entitySource: { typeId: "minecraft:player", id: "gone" } });
    assert.ok(r.kv.get(KEY));
    assert.equal(r.spawned.length, 0);
    const e = rig({ record: recordJson("ir"), pic: 4 });
    e.kv.set(KEY, undefined);
    e.blocks.delete(pk(WALL));
    assert.equal(e.eng.pollKey(KEY, 100), "popped");
});

test("poll: our frame back in time cancels the removal; an unloaded chunk is unknown; a wrong pic is repaired; lost support pops", () => {
    const r = rig({ record: recordJson("night"), pic: 1 });
    r.addPlayer("near");
    assert.equal(r.eng.pollKey(KEY, 100), "repaired");
    assert.equal(r.frame()?.states[PIC_STATE], 3);
    r.blocks.set(pk(POS), { typeId: "minecraft:stone", states: {} });
    assert.equal(r.eng.pollKey(KEY, 110), "wrong_once");
    r.blocks.set(pk(POS), { typeId: FRAME_BLOCK, states: { [PIC_STATE]: 3, [FACE_STATE]: "north" } });
    r.advance(RECHECK_TICKS);
    assert.ok(r.kv.get(KEY), "the re-read found our frame again");
    r.unloaded.add(col(POS));
    assert.equal(r.eng.pollKey(KEY, 300), "unknown");
    r.unloaded.clear();
    r.blocks.delete(pk(WALL));
    assert.equal(r.eng.pollKey(KEY, 400), "popped");
    r.flush();
    assert.equal(r.kv.get(KEY), undefined, "onBreak (no player) dropped the snapshot");
    assert.equal(r.eng.pollKey(KEY, 500), "no_record");
});

test("pollBatch visits 8 records per run round-robin; one record's failure is reported and the rest still run", () => {
    const r = rig();
    for (let i = 0; i < 10; i++) {
        const pos = { dim: DIM, x: 20 + 2 * i, y: 64, z: 10 };
        r.kv.set(frameKey(pos), recordJson("bw"));
        r.blocks.set(pk(pos), { typeId: FRAME_BLOCK, states: { [PIC_STATE]: 1, [FACE_STATE]: "north" } });
        r.blocks.set(pk({ ...pos, z: 11 }), { typeId: "minecraft:stone", states: {} });
    }
    r.ctx.frames = loadFrames(r.kv).frames;
    const orig = r.dimension.getBlock;
    let calls = 0;
    r.dimension.getBlock = (loc) => {
        if (loc.x === 20 && loc.z === 10 && calls++ === 0) throw new Error("odd block");
        return orig(loc);
    };
    r.eng.pollBatch(1);
    assert.equal(r.eng.stats.polled, 8);
    assert.deepEqual(r.errors, [], "an unreadable block is 'unknown', not a failure");
    r.eng.pollBatch(41);
    assert.equal(r.eng.stats.polled, 16);
    r.ctx.ready = false;
    r.eng.pollBatch(81);
    assert.equal(r.eng.stats.polled, 16, "not before the store is loaded");
});

// ── adoption ───────────────────────────────────────────────────────────────────

test("adoption: a frame placed where a record outlived its block shows that record at once", () => {
    const r = rig({ record: recordJson("ir"), frame: false });
    const eng = install(/** @type {any} */ (r.ctx), r.mc, { renderer: NullWallRenderer });
    r.blocks.set(pk(POS), { typeId: FRAME_BLOCK, states: { [PIC_STATE]: 0, [FACE_STATE]: "north" } });
    r.handlers.get("after.playerPlaceBlock")?.[0].fn({ block: r.dimension.getBlock(POS), dimension: r.dimension, player: {} });
    assert.equal(r.frame()?.states[PIC_STATE], 4);
    assert.ok(r.kv.get(KEY));
    assert.ok(r.logs.some((l) => l.includes("adopted")));
    // other blocks and frames with no record are ignored
    r.handlers.get("after.playerPlaceBlock")?.[0].fn({ block: r.dimension.getBlock(WALL), dimension: r.dimension, player: {} });
    assert.equal(eng.stats.adopted, 1);
});

test("posOfBlock floors the location and takes the dimension id (an object or a string); unreadable → undefined", () => {
    assert.deepEqual(posOfBlock({ location: { x: 1.5, y: -60, z: -0.5 } }, { id: DIM }), { dim: DIM, x: 1, y: -60, z: -1 });
    assert.deepEqual(posOfBlock({ location: { x: 1, y: 2, z: 3 } }, "minecraft:nether"), { dim: "minecraft:nether", x: 1, y: 2, z: 3 });
    assert.equal(posOfBlock(undefined, { id: DIM }), undefined);
    assert.equal(posOfBlock({ location: { x: 0, y: 0, z: 0 } }, { id: "" }), undefined);
});

// ── never destroy what this version cannot read (v0.2, 2026-12-17) ────────────────────────────────────────────────
// A Photo Frame whose record exists but is no record this version reads (a later version's after a return to this one).
// v0.1.2 did to v0.2's records what these tests forbid: 'empty', the look repaired to empty, a hang OVER the record, the
// record deleted with the frame (the upgrade experiment, CLAUDE.md F65).

/** Records this version cannot read: [label, the stored string]. */
function unreadableRecords() {
    const good = JSON.parse(recordJson("night", "P7", "Holiday"));
    return /** @type {[string, string][]} */ ([
        ["pic 'P9:…'", JSON.stringify({ ...good, pic: "P9:" + good.pic.slice(3) })],
        ["\"v\":2", JSON.stringify({ ...good, v: 2, wall: { w: 2, h: 2 } })],
        ["broken JSON", JSON.stringify(good).slice(0, 180)],
    ]);
}

test("tap on a frame over a record this version cannot read: 'This frame needs a newer Film Camera version', no viewer, nothing hung — the record's bytes, the frame's look and the held snapshot stay", () => {
    for (const [label, raw] of unreadableRecords()) {
        const r = rig({ record: raw, pic: 3 });
        const s = snapshot("color", 5);
        const pl = r.addPlayer("P1", { slots: [item(s)] });
        const adv = r.addPlayer("A1", { gameMode: "Adventure" });
        withViewer((calls) => {
            r.eng.tap(pl, pressOn());            // empty-handed
            r.eng.tap(pl, snapPress(s));         // with a snapshot: v0.1.2 hung it OVER the record
            r.eng.tap(adv, pressOn());
            assert.deepEqual(calls, [], `${label}: no viewer opens`);
        });
        assert.deepEqual(r.msgs.map((m) => [m.p, m.key]), [["P1", MSG.unreadable], ["P1", MSG.unreadable], ["A1", MSG.unreadable]], label);
        assert.equal(r.kv.get(KEY), raw, `${label}: the stored bytes`);
        assert.equal(r.frame()?.states[PIC_STATE], 3, `${label}: the look is not repaired to empty`);
        assert.equal(pl.inv[0]?.snap, s.snap, `${label}: the snapshot stays in the hand`);
        assert.deepEqual([frameCount(r.ctx.frames), unreadableCount(r.ctx.frames)], [0, 1], `${label}: in no cap`);
        assert.deepEqual([r.sounds, r.spawned, r.shown, r.hidden, r.errors], [[], [], [], [], []], label);
        assert.equal(r.eng.stats.unreadable, 3);
        assert.equal(r.eng.stats.hung, 0);
        // the frame viewer's own [Take the snapshot] can't reach it either
        assert.equal(r.eng.take(pl, KEY, s.ident), false, label);
        assert.equal(r.kv.get(KEY), raw);
    }
});

test("a player breaks a frame whose record this version cannot read: the record STAYS (not given, not dropped, not deleted), the breaker reads 'The snapshot stays here for a newer version'; a full inventory does not stop the break", () => {
    for (const [label, raw] of unreadableRecords()) {
        const r = rig({ record: raw, pic: 2 });
        install(/** @type {any} */ (r.ctx), r.mc, { renderer: NullWallRenderer });
        const eng = /** @type {NonNullable<typeof frameInternals.engine>} */ (frameInternals.engine);
        const full = r.addPlayer("F1", { slots: new Array(36).fill({ typeId: "minecraft:dirt" }) });
        // before.playerBreakBlock: no snapshot will come out of this frame, so there is nothing to make room for
        const guard = r.handlers.get("before.playerBreakBlock")?.[0];
        const ev = { block: r.dimension.getBlock(POS), dimension: r.dimension, player: full, cancel: false };
        guard?.fn(ev);
        assert.equal(ev.cancel, false, `${label}: the break is not cancelled`);
        r.blocks.delete(pk(POS));
        eng.onBreak({ block: r.dimension.getBlock(POS), dimension: r.dimension, entitySource: { typeId: "minecraft:player", id: "F1" } });
        r.flush();
        assert.equal(r.kv.get(KEY), raw, `${label}: the stored bytes`);
        assert.deepEqual(r.spawned, [], `${label}: nothing dropped`);
        assert.ok(full.inv.every((x) => x.typeId === "minecraft:dirt"), `${label}: nothing given`);
        assert.deepEqual(r.msgs.map((m) => [m.p, m.key]), [["F1", MSG.kept]], label);
        assert.ok(r.logs.some((l) => l.includes(KEY) && l.includes("can't be read by this version and stays")), r.logs.join("\n"));
        assert.ok(!r.logs.some((l) => /error/i.test(l)), "run.sh greps the word");
        assert.deepEqual(r.errors, []);
        assert.deepEqual([frameCount(r.ctx.frames), unreadableCount(r.ctx.frames)], [0, 1]);
        // a frame placed there again is not empty either: it adopts nothing, shows nothing, takes nothing — and loses nothing
        r.blocks.set(pk(POS), { typeId: FRAME_BLOCK, states: { [PIC_STATE]: 0, [FACE_STATE]: "north" } });
        r.handlers.get("after.playerPlaceBlock")?.[0].fn({ block: r.dimension.getBlock(POS), dimension: r.dimension });
        const s = snapshot("bw", 1);
        const pl = r.addPlayer("P1", { slots: [item(s)] });
        eng.tap(pl, snapPress(s));
        assert.deepEqual(r.msgs.at(-1) && [r.msgs.at(-1)?.p, r.msgs.at(-1)?.key], ["P1", MSG.unreadable], label);
        assert.equal(r.kv.get(KEY), raw, `${label}: still the same bytes under the new frame`);
        assert.equal(r.frame()?.states[PIC_STATE], 0);
        assert.ok(pl.inv[0], "the snapshot stays in the hand");
    }
});

test("removed with no player (/setblock, a script) or popped when its wall goes: the frame item drops as usual, the unreadable record stays where it is — no snapshot item is made of it", () => {
    for (const [label, raw] of unreadableRecords()) {
        // a command removes the frame
        let r = rig({ record: raw, pic: 4 });
        r.dimension.setBlockType(POS, AIR);
        r.flush();
        assert.equal(r.kv.get(KEY), raw, `${label}: /setblock air`);
        assert.deepEqual([r.spawned, r.msgs, r.errors], [[], [], []], label);
        // the wall is broken by a player: the support check pops the frame one tick later
        r = rig({ record: raw, pic: 4 });
        install(/** @type {any} */ (r.ctx), r.mc, { renderer: NullWallRenderer });
        r.blocks.delete(pk(WALL));
        r.handlers.get("after.playerBreakBlock")?.[0].fn({ block: r.dimension.getBlock(WALL), dimension: r.dimension, player: {} });
        r.advance(1);
        assert.equal(r.frame(), undefined, `${label}: popped`);
        assert.deepEqual(r.spawned.map((x) => x.stack.typeId), [FRAME_BLOCK], `${label}: the frame item, and no snapshot`);
        assert.deepEqual(r.sounds.map((x) => x.id), [SOUND.pop]);
        assert.equal(r.kv.get(KEY), raw, `${label}: the stored bytes after the pop`);
        assert.deepEqual(r.errors, []);
        // a tap on a frame whose wall is already gone pops it the same way
        r = rig({ record: raw, pic: 4 });
        r.blocks.delete(pk(WALL));
        r.eng.tap(r.addPlayer("P1"), pressOn());
        r.flush();
        assert.equal(r.frame(), undefined);
        assert.equal(r.kv.get(KEY), raw, `${label}: the stored bytes after a tap's pop`);
        assert.deepEqual(r.spawned.map((x) => x.stack.typeId), [FRAME_BLOCK]);
        // the poll: such a record is in no round, whatever stands at its place, for as long as it likes
        r = rig({ record: raw, pic: 4 });
        install(/** @type {any} */ (r.ctx), r.mc, { renderer: NullWallRenderer });
        r.blocks.set(pk(POS), { typeId: "minecraft:stone", states: {} });
        r.advance(4 * POLL_EVERY_TICKS);
        assert.equal(r.kv.get(KEY), raw, `${label}: the poll`);
        assert.deepEqual([r.spawned, r.errors], [[], []]);
    }
});

test("an operator clears an unreadable record with /filmcam:frames n (adminTake on a key the list marks unreadable): isAdmin re-checked, the record deleted, a frame still there emptied, logged; a readable record is still TAKEN", () => {
    const [, raw] = unreadableRecords()[0];
    const r = rig({ record: raw, pic: 3 });
    assert.deepEqual(frameList(r.ctx.frames), [], "the plain list (what the command shows today) never offers it");
    const listed = frameList(r.ctx.frames, { unreadable: true });
    assert.deepEqual(listed.map((e) => [e.n, e.key, e.unreadable, e.bytes]), [[1, KEY, true, Buffer.byteLength(raw)]]);
    const member = r.addPlayer("M1");
    assert.deepEqual(r.eng.adminTake(member, KEY), { ok: false, outcome: "rights" });
    assert.equal(r.kv.get(KEY), raw, "a caller that is no operator changes nothing");
    const op = r.addPlayer("OP", { admin: true, slots: new Array(36).fill({ typeId: "minecraft:dirt" }) });
    const res = r.eng.adminTake(op, KEY);
    assert.deepEqual(res, { ok: true, outcome: "cleared" }, "no free slot is needed: nothing is given");
    assert.equal(r.kv.get(KEY), undefined);
    assert.equal(r.frame()?.states[PIC_STATE], 0, "the frame is an empty frame now");
    assert.deepEqual([unreadableCount(r.ctx.frames), r.eng.stats.cleared, r.hidden], [0, 1, [KEY]]);
    assert.ok(r.logs.some((l) => l.includes("name-OP deleted its unreadable record")), r.logs.join("\n"));
    assert.deepEqual([r.msgs, r.errors, r.spawned], [[], [], []], "E answers, not D");
    // in an unloaded chunk too (no block write there)
    const far = rig({ record: raw, pic: 3 });
    far.unloaded.add(col(POS));
    assert.equal(far.eng.adminTake(far.addPlayer("OP", { admin: true }), KEY).outcome, "cleared");
    assert.equal(far.kv.get(KEY), undefined);
    far.unloaded.clear();
    assert.equal(far.frame()?.states[PIC_STATE], 3, "the look is repaired by the next tap");
    // a readable record goes the old way: taken, never cleared
    const ok = rig({ record: recordJson("bw"), pic: 1 });
    const op2 = ok.addPlayer("OP", { admin: true });
    assert.equal(ok.eng.adminTake(op2, KEY).outcome, "taken");
    assert.equal(op2.inv[0]?.typeId, SNAPSHOT_IDS.bw);
});
