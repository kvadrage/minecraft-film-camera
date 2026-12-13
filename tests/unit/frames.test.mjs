// src/behavior_pack/scripts/core/frames.js — run: node --test tests/unit/frames.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    FRAME_BLOCK, FRAME_KEY_PREFIX, FRAME_MAX, FRAME_MAX_PER_HANGER, PIC_EMPTY, PIC_MAX, PIC_OF_PROCESS, POLL_BATCH, POLL_EVERY_TICKS,
    WRONG_READING_GAP, VANILLA_FRAMES, SOUND, MSG, FACE_NORMALS,
    frameKey, parseFrameKey, clampPic, expectedPic, isSnapshotType, readRecord, identityOf, sameIdentity, isViewOnly, supportOf,
    neighbourFrames, vanillaFrameRule, snapshotItem, loadFrames, frameCount, hangerCount, capCheck, nextPollKeys, frameList,
    frameStatus, breakGuard, commitFrame,
} from "../../src/behavior_pack/scripts/core/frames.js";
import { memoryKV } from "../../src/behavior_pack/scripts/core/film_store.js";
import { SNAPSHOT_IDS, PROCESS_RANGES, encodeSnapshot, encodePhotoFrameRecord, decodePhotoFrameRecord } from "../../src/behavior_pack/scripts/core/codec.js";

// ── fixtures ───────────────────────────────────────────────────────────────────

const HEADER = { v: 1, w: 80, h: 60, mode: "plain", zoom: 1 };
const DIM = "minecraft:overworld";
/** A frame on the north face of the wall block at (0, 64, 1): the frame sits at (0, 64, 0). */
const POS = { dim: DIM, x: 0, y: 64, z: 0 };
const WALL = { dim: DIM, x: 0, y: 64, z: 1 };
const KEY = frameKey(POS);

/**
 * A real snapshot item's data (filmcam:snap + filmcam:pic), as the darkroom writes it.
 * @param {"bw" | "color" | "night" | "ir"} [process]
 */
function snapshot(process = "color", fr = 0, day = 3, roll = "aaaaaaaa") {
    const snap = { v: 1, p: process, roll, fr, dev: { by: "Alex", byId: "P1", day }, h: HEADER };
    const enc = encodeSnapshot(snap, new Uint8Array(80 * 60).fill(PROCESS_RANGES[process][0]));
    return { typeId: SNAPSHOT_IDS[process], snap: enc.snap, pic: enc.pic, ident: { roll, fr, day } };
}

/** A record JSON as a hang writes it. */
function recordJson(process = "color", byId = "P1", fr = 0, name = undefined) {
    const s = snapshot(/** @type {any} */ (process), fr);
    return encodePhotoFrameRecord({ id: s.typeId, snap: JSON.parse(s.snap), pic: s.pic, name, by: `name-${byId}`, byId });
}

const pk = (/** @type {{ x: number, y: number, z: number }} */ p) => `${p.x},${p.y},${p.z}`;

/**
 * A fake world: blocks, supports, players with slots; every mutation (KV writes included) goes to one call log.
 * @param {{ pic?: number, face?: string, support?: "solid" | "air" | "liquid", record?: string, typeId?: string }} [o]
 */
function world(o = {}) {
    /** @type {any[]} */
    const log = [];
    const kv0 = memoryKV();
    if (o.record) kv0.map.set(KEY, o.record);
    const kv = { ...kv0, set: (/** @type {string} */ k, /** @type {string | undefined} */ v) => (log.push(["kv", v === undefined ? "delete" : "set", k]), kv0.set(k, v)) };
    /** @type {Map<string, { typeId: string, pic: number, face: string }>} */
    const blocks = new Map([[pk(POS), { typeId: o.typeId ?? FRAME_BLOCK, pic: o.pic ?? 0, face: o.face ?? "north" }]]);
    /** @type {Map<string, "solid" | "air" | "liquid">} */
    const supports = new Map([[pk(WALL), o.support ?? "solid"]]);
    /** @type {Map<string, { id: string, name: string, gameMode: string, permissionLevel: number, slots: any[], free: number, items: any[], leftover?: boolean }>} */
    const players = new Map();
    const addPlayer = (/** @type {string} */ id, /** @type {any} */ p = {}) => {
        const pl = { id, name: `name-${id}`, gameMode: "Survival", permissionLevel: 1, slots: [], free: 5, items: [], ...p };
        players.set(id, pl);
        return pl;
    };
    /** @type {import("../../src/behavior_pack/scripts/core/frames.js").FrameEnv} */
    const env = {
        readBlock: (pos) => blocks.get(pk(pos)),
        readSupport: (pos) => supports.get(pk(pos)) ?? "solid",
        readPlayer: (id) => {
            const p = players.get(id);
            return p ? { id: p.id, name: p.name, gameMode: p.gameMode, permissionLevel: p.permissionLevel } : undefined;
        },
        readSlot: (id, slot) => players.get(id)?.slots[slot],
        hasFreeSlot: (id) => (players.get(id)?.free ?? 0) > 0,
        setPic: (pos, pic) => {
            log.push(["setPic", pic]);
            const b = blocks.get(pk(pos));
            if (b) b.pic = pic;
        },
        clearSlot: (id, slot) => {
            log.push(["clearSlot", id, slot]);
            const p = players.get(id);
            if (p) { p.slots[slot] = undefined; p.free++; }
        },
        give: (id, item) => {
            log.push(["give", id, item.typeId]);
            const p = players.get(id);
            if (!p || p.free <= 0 || p.leftover) return false;
            p.free--;
            p.items.push(item);
            return true;
        },
        drop: (_pos, item) => log.push(["drop", item.typeId]),
        setAir: (pos) => {
            log.push(["setAir"]);
            blocks.set(pk(pos), { typeId: "minecraft:air", pic: 0, face: "" });
        },
        dropFrameItem: () => log.push(["dropFrameItem"]),
        sound: (_pos, id) => log.push(["sound", id]),
        log: (line) => log.push(["log", line]),
    };
    const fs = loadFrames(kv).frames;
    return { fs, env, kv: kv0, log, blocks, supports, players, addPlayer, block: () => blocks.get(pk(POS)) };
}

/** The tap/hang `held` for a slot holding a snapshot. @param {ReturnType<typeof snapshot>} s */
const heldOf = (s, slot = 0) => ({ slot, typeId: s.typeId, ident: s.ident });

// ── tables and small rules ─────────────────────────────────────────────────────

test("the spec's numbers: 128 frames per world, 32 per hanger, pic 0..4, the poll's 8 per 40 ticks, 3-tick wrong readings", () => {
    assert.equal(FRAME_MAX, 128);
    assert.equal(FRAME_MAX_PER_HANGER, 32);
    assert.deepEqual([PIC_EMPTY, PIC_MAX], [0, 4]);
    assert.deepEqual({ ...PIC_OF_PROCESS }, { bw: 1, color: 2, night: 3, ir: 4 });
    assert.deepEqual([POLL_BATCH, POLL_EVERY_TICKS, WRONG_READING_GAP], [8, 40, 3]);
    assert.deepEqual([...VANILLA_FRAMES], ["minecraft:frame", "minecraft:glow_frame"]);
    assert.equal(FRAME_BLOCK, "filmcam:photo_frame");
    assert.deepEqual({ ...SOUND }, { add: "block.itemframe.add_item", remove: "block.itemframe.remove_item", pop: "block.itemframe.break" });
    for (const id of Object.values(SNAPSHOT_IDS)) assert.equal(isSnapshotType(id), true);
    assert.equal(isSnapshotType("filmcam:exposed_film"), false);
});

test("keys: 'filmcam:pf|<dim>|x|y|z' round-trips, negatives included; malformed keys are not frame keys", () => {
    const p = { dim: "minecraft:the_nether", x: -12, y: -60, z: 300 };
    assert.equal(frameKey(p), "filmcam:pf|minecraft:the_nether|-12|-60|300");
    assert.deepEqual(parseFrameKey(frameKey(p)), p);
    for (const k of ["filmcam:pf|", "filmcam:pf|minecraft:overworld|1|2", "filmcam:pf|minecraft:overworld|1|2|3|4", "filmcam:pf||1|2|3",
        "filmcam:pf|minecraft:overworld|1.5|2|3", "filmcam:pf|minecraft:overworld|01|2|3", "filmcam:fr|aaaaaaaa|1", 7]) {
        assert.equal(parseFrameKey(k), null, String(k));
    }
    assert.throws(() => frameKey({ dim: "a|b", x: 0, y: 0, z: 0 }), RangeError);
    assert.throws(() => frameKey({ dim: DIM, x: 0.5, y: 0, z: 0 }), RangeError);
    assert.ok(KEY.startsWith(FRAME_KEY_PREFIX));
});

test("clampPic keeps the state inside 0..4 (pic = 5 would resolve without a throw)", () => {
    assert.deepEqual([5, -1, 4, 0, 2.7, NaN, Infinity, "2", undefined].map(clampPic), [4, 0, 4, 0, 2, 0, 0, 0, 0]);
    assert.equal(expectedPic(null), 0);
    assert.equal(expectedPic(readRecord(recordJson("night"))), 3);
});

test("readRecord: v1, a known process whose id matches, a P1 picture and the hanger — else null", () => {
    const good = recordJson("ir", "P7", 2, "Holiday");
    const r = readRecord(good);
    assert.ok(r);
    assert.equal(r.id, SNAPSHOT_IDS.ir);
    assert.equal(r.name, "Holiday");
    assert.equal(r.byId, "P7");
    const obj = JSON.parse(good);
    for (const bad of [{ ...obj, v: 2 }, { ...obj, id: SNAPSHOT_IDS.bw }, { ...obj, pic: "W1:xxx" }, { ...obj, snap: { ...obj.snap, p: "negative" } },
        { ...obj, byId: 5 }, { ...obj, name: 3 }]) {
        assert.equal(readRecord(JSON.stringify(bad)), null, JSON.stringify(bad).slice(0, 60));
    }
    assert.equal(readRecord("{"), null);
    assert.equal(readRecord(undefined), null);
});

test("identity is (roll, fr, dev.day)", () => {
    const s = snapshot("bw", 4, 9);
    assert.deepEqual(identityOf(s.snap), { roll: "aaaaaaaa", fr: 4, day: 9 });
    assert.equal(sameIdentity(identityOf(s.snap), s.ident), true);
    assert.equal(sameIdentity(identityOf(snapshot("bw", 4, 10).snap), s.ident), false, "developed on another day");
    assert.equal(sameIdentity(identityOf(snapshot("bw", 5, 9).snap), s.ident), false);
    assert.equal(sameIdentity(null, s.ident), false);
    assert.equal(identityOf("{bad"), null);
});

test("view-only: Adventure, Spectator and Visitors (permission level 0)", () => {
    assert.equal(isViewOnly({ gameMode: "Adventure", permissionLevel: 1 }), true);
    assert.equal(isViewOnly({ gameMode: "Spectator", permissionLevel: 2 }), true);
    assert.equal(isViewOnly({ gameMode: "Survival", permissionLevel: 0 }), true);
    assert.equal(isViewOnly({ gameMode: "Survival", permissionLevel: 1 }), false);
    assert.equal(isViewOnly({ gameMode: "Creative", permissionLevel: 3 }), false, "Custom is not a Visitor");
});

test("the support is the frame's position minus its block_face normal; neighbourFrames finds frames on a removed block", () => {
    assert.deepEqual(supportOf(POS, "north"), WALL);
    assert.deepEqual(supportOf(POS, "south"), { dim: DIM, x: 0, y: 64, z: -1 });
    assert.deepEqual(supportOf(POS, "east"), { dim: DIM, x: -1, y: 64, z: 0 });
    assert.deepEqual(supportOf(POS, "west"), { dim: DIM, x: 1, y: 64, z: 0 });
    assert.equal(supportOf(POS, "up"), null, "frames hang on side faces only");
    const around = neighbourFrames(WALL);
    assert.equal(around.length, 4);
    for (const c of around) assert.deepEqual(supportOf(c.pos, c.face), WALL, `${c.face}`);
    assert.ok(around.some((c) => c.face === "north" && c.pos.z === 0));
    assert.deepEqual(Object.keys(FACE_NORMALS).sort(), ["east", "north", "south", "west"]);
});

test("decision 16: vanilla item frames refuse exposed film and a camera with frames; a snapshot passes with a hint", () => {
    const cam = (/** @type {any} */ film) => JSON.stringify({ v: 1, id: "c", mode: "plain", zoom: 1, film });
    for (const frame of VANILLA_FRAMES) {
        assert.deepEqual(vanillaFrameRule(frame, "filmcam:exposed_film"), { action: "refuse", msg: MSG.vframeRefused });
        assert.deepEqual(vanillaFrameRule(frame, "filmcam:camera", cam({ roll: "aaaaaaaa", n: 1 })), { action: "refuse", msg: MSG.vframeRefused });
        assert.deepEqual(vanillaFrameRule(frame, "filmcam:camera", cam({ roll: "aaaaaaaa", n: 0 })), { action: "pass" }, "a loaded camera with no shot frame");
        assert.deepEqual(vanillaFrameRule(frame, "filmcam:camera", cam(null)), { action: "pass" });
        assert.deepEqual(vanillaFrameRule(frame, "filmcam:camera", "{oops"), { action: "pass" });
        assert.deepEqual(vanillaFrameRule(frame, SNAPSHOT_IDS.night), { action: "hint", msg: MSG.vframeSnapshot });
        assert.deepEqual(vanillaFrameRule(frame, "minecraft:map"), { action: "pass" });
    }
    assert.deepEqual(vanillaFrameRule("minecraft:chest", "filmcam:exposed_film"), { action: "pass" });
    assert.deepEqual(vanillaFrameRule(FRAME_BLOCK, "filmcam:exposed_film"), { action: "pass" }, "our own frame is not a vanilla frame");
});

// ── index and caps ─────────────────────────────────────────────────────────────

test("loadFrames: the index from the property ids; unreadable records are reported, other keys ignored", () => {
    const kv = memoryKV();
    kv.map.set(frameKey({ dim: DIM, x: 1, y: 2, z: 3 }), recordJson("bw", "P1"));
    kv.map.set(frameKey({ dim: DIM, x: 4, y: 5, z: 6 }), recordJson("color", "P2"));
    kv.map.set(frameKey({ dim: DIM, x: 7, y: 8, z: 9 }), "{broken");
    kv.map.set("filmcam:fr|aaaaaaaa|0", "x");
    kv.map.set("filmcam:pf|nonsense", "x");
    const { frames, damaged } = loadFrames(kv);
    assert.equal(frameCount(frames), 2);
    assert.deepEqual(damaged, [frameKey({ dim: DIM, x: 7, y: 8, z: 9 })]);
    assert.equal(hangerCount(frames, "P1"), 1);
    const list = frameList(frames);
    assert.deepEqual(list.map((e) => [e.n, e.x, e.byId]), [[1, 1, "P1"], [2, 4, "P2"]]);
    assert.equal(list[0].bytes, recordJson("bw", "P1").length);
    assert.deepEqual(frameStatus(frames), { frames: 2, max: 128, perHanger: 32, bytes: list[0].bytes + list[1].bytes });
});

test("caps: 128 records per world and 32 per hanger → 'Photo Frame limit reached: N'", () => {
    const kv = memoryKV();
    for (let k = 0; k < 32; k++) kv.map.set(frameKey({ dim: DIM, x: k, y: 0, z: 100 }), recordJson("bw", "P1"));
    let fs = loadFrames(kv).frames;
    assert.deepEqual(capCheck(fs, "P1"), { ok: false, limit: 32 });
    assert.deepEqual(capCheck(fs, "P2"), { ok: true });
    for (let k = 0; k < 96; k++) kv.map.set(frameKey({ dim: DIM, x: k, y: 1, z: 100 }), recordJson("bw", `Q${k % 4}`));
    fs = loadFrames(kv).frames;
    assert.equal(frameCount(fs), 128);
    assert.deepEqual(capCheck(fs, "P2"), { ok: false, limit: 128 });
    // a hang refused by the cap changes nothing
    const w = world();
    w.fs.index = fs.index;
    const s = snapshot();
    w.addPlayer("P2", { slots: [s] });
    const r = commitFrame(w.fs, { type: "hang", pos: POS, playerId: "P2", held: heldOf(s) }, w.env, 0);
    assert.deepEqual([r.ok, r.outcome, r.msg], [false, "limit", { key: MSG.limit, args: ["128"] }]);
    assert.deepEqual(w.log, []);
});

// ── hang ───────────────────────────────────────────────────────────────────────

test("hang: the record is written first, then pic, then exactly the captured slot is cleared (duplicate over loss)", () => {
    const w = world();
    const s = snapshot("night", 2, 5);
    const pl = w.addPlayer("P1", { slots: [undefined, undefined, { ...s, name: "Moon" }] });
    const r = commitFrame(w.fs, { type: "hang", pos: POS, playerId: "P1", held: heldOf(s, 2) }, w.env, 0);
    assert.equal(r.ok, true);
    assert.equal(r.outcome, "hung");
    assert.deepEqual(w.log, [["kv", "set", KEY], ["setPic", 3], ["clearSlot", "P1", 2], ["sound", SOUND.add]]);
    const dec = decodePhotoFrameRecord(w.kv.map.get(KEY));
    assert.equal(dec.ok, true, "a full codec decode of the written record");
    if (dec.ok) {
        assert.deepEqual([dec.record.id, dec.record.by, dec.record.byId, dec.record.name, dec.record.pic], [SNAPSHOT_IDS.night, "name-P1", "P1", "Moon", s.pic]);
        assert.deepEqual(dec.record.snap, JSON.parse(s.snap));
    }
    assert.equal(w.block()?.pic, 3);
    assert.equal(pl.slots[2], undefined);
    assert.equal(hangerCount(w.fs, "P1"), 1);
});

test("hang refusals change nothing: view-only, a changed slot, someone else hung first, a damaged snapshot", () => {
    const s = snapshot();
    /** @param {(w: ReturnType<typeof world>) => void} setup @param {any} [held] */
    const run = (setup, held = heldOf(s)) => {
        const w = world();
        setup(w);
        const r = commitFrame(w.fs, { type: "hang", pos: POS, playerId: "P1", held }, w.env, 0);
        return { r, w };
    };
    let { r, w } = run((w) => w.addPlayer("P1", { slots: [s], gameMode: "Adventure" }));
    assert.deepEqual([r.outcome, r.msg?.key], ["view_only", MSG.viewOnly]);
    assert.deepEqual(w.log, []);
    ({ r, w } = run((w) => w.addPlayer("P1", { slots: [s], permissionLevel: 0 })));
    assert.equal(r.outcome, "view_only", "a Visitor");
    ({ r, w } = run((w) => w.addPlayer("P1", { slots: [snapshot("color", 7)] })));
    assert.equal(r.outcome, "stale", "another snapshot is in that slot now");
    assert.deepEqual(w.log, []);
    ({ r, w } = run((w) => w.addPlayer("P1", { slots: [{ ...s, typeId: SNAPSHOT_IDS.bw }] })));
    assert.equal(r.outcome, "stale", "another item type");
    ({ r, w } = run((w) => w.addPlayer("P1", { slots: [] })));
    assert.equal(r.outcome, "stale", "the slot is empty");
    ({ r, w } = run((w) => w.addPlayer("P1", { slots: [{ ...s, snap: "{broken" }] })));
    assert.deepEqual([r.outcome, r.msg?.key], ["damaged", MSG.damaged]);
    ({ r, w } = run((w) => w.addPlayer("P1", { slots: [{ ...s, pic: "W1:nope" }] })));
    assert.equal(r.outcome, "damaged", "the record would not pass codec.encodePhotoFrameRecord");
    assert.equal(w.kv.map.has(KEY), false);
    // a damaged picture behind a good 'P1:' prefix: the full decode refuses it (the viewer could not show it)
    for (const [pic, why] of [["P1:AAAA", "the stream ends inside a literal"], [s.pic.slice(0, -2), "a truncated payload"],
        [snapshot("bw").pic, "a picture outside the colour process's palette range"], [undefined, "no picture property"]]) {
        ({ r, w } = run((w) => w.addPlayer("P1", { slots: [{ ...s, pic }] })));
        assert.deepEqual([r.ok, r.outcome, r.msg?.key], [false, "damaged", MSG.damaged], why);
        assert.deepEqual(w.log, [], `${why}: nothing written, the slot kept`);
        assert.equal(w.kv.map.has(KEY), false, why);
        assert.equal(w.players.get("P1")?.slots[0]?.pic, pic, why);
    }
    ({ r, w } = run((w) => w.addPlayer("P1", { slots: [s] }), { slot: 0, typeId: "minecraft:paper", ident: s.ident }));
    assert.deepEqual([r.outcome, r.msg?.key], ["hint", MSG.hold]);
});

test("two players hang at once: the second finds the record and keeps their snapshot", () => {
    const w = world();
    const a = snapshot("bw", 1), b = snapshot("ir", 2);
    w.addPlayer("A", { slots: [a] });
    const pb = w.addPlayer("B", { slots: [b] });
    assert.equal(commitFrame(w.fs, { type: "hang", pos: POS, playerId: "A", held: heldOf(a) }, w.env, 0).outcome, "hung");
    w.log.length = 0;
    const r = commitFrame(w.fs, { type: "hang", pos: POS, playerId: "B", held: heldOf(b) }, w.env, 0);
    assert.equal(r.outcome, "occupied");
    assert.deepEqual(w.log, [], "pic already right; nothing cleared");
    assert.equal(pb.slots[0], b);
    assert.equal(readRecord(w.kv.map.get(KEY))?.byId, "A");
});

// ── tap ────────────────────────────────────────────────────────────────────────

test("tap routing: a full frame opens the viewer (Take unless view-only); an empty frame hangs a held snapshot or hints", () => {
    let w = world({ record: recordJson("color"), pic: 2 });
    w.addPlayer("P1");
    let r = commitFrame(w.fs, { type: "tap", pos: POS, playerId: "P1" }, w.env, 0);
    assert.deepEqual([r.ok, r.outcome, r.canTake, r.record?.snap.p], [true, "view", true, "color"]);
    assert.deepEqual(w.log, []);
    w.addPlayer("ADV", { gameMode: "Adventure" });
    r = commitFrame(w.fs, { type: "tap", pos: POS, playerId: "ADV" }, w.env, 0);
    assert.deepEqual([r.outcome, r.canTake], ["view", false], "Adventure: view only");

    w = world();
    const s = snapshot("night");
    w.addPlayer("P1", { slots: [s] });
    r = commitFrame(w.fs, { type: "tap", pos: POS, playerId: "P1", held: heldOf(s) }, w.env, 0);
    assert.equal(r.outcome, "hung");
    w = world();
    w.addPlayer("P1", { slots: [s], gameMode: "Adventure" });
    r = commitFrame(w.fs, { type: "tap", pos: POS, playerId: "P1", held: heldOf(s) }, w.env, 0);
    assert.deepEqual([r.outcome, r.msg?.key], ["view_only", MSG.viewOnly]);
    w = world();
    w.addPlayer("P1");
    r = commitFrame(w.fs, { type: "tap", pos: POS, playerId: "P1" }, w.env, 0);
    assert.deepEqual([r.outcome, r.msg?.key], ["hint", MSG.hold]);
    r = commitFrame(w.fs, { type: "tap", pos: POS, playerId: "nobody" }, w.env, 0);
    assert.equal(r.outcome, "gone", "the player left before system.run");
});

test("every tap repairs pic from the record: adoption of an orphan record, and a picture without a record (/clone)", () => {
    let w = world({ record: recordJson("ir"), pic: 0 }); // a frame placed where a record outlived its block
    w.addPlayer("P1");
    let r = commitFrame(w.fs, { type: "tap", pos: POS, playerId: "P1" }, w.env, 0);
    assert.equal(r.outcome, "view");
    assert.deepEqual(w.log, [["setPic", 4]], "the new frame adopts the record and shows its snapshot");
    w = world({ pic: 3 }); // pic ≠ 0 without a record
    w.addPlayer("P1");
    r = commitFrame(w.fs, { type: "tap", pos: POS, playerId: "P1" }, w.env, 0);
    assert.deepEqual([r.outcome, r.msg?.key], ["empty", MSG.empty]);
    assert.deepEqual(w.log, [["setPic", 0]]);
});

// ── take ───────────────────────────────────────────────────────────────────────

test("take: give first, then delete the record, then pic 0 — the item carries the record's snapshot", () => {
    const json = recordJson("bw", "P9", 0, "Gallery");
    const w = world({ record: json, pic: 1 });
    w.fs = loadFrames({ ...w.kv, set: w.fs.kv.set }).frames;
    const pl = w.addPlayer("P1");
    const rec = /** @type {any} */ (readRecord(json));
    const r = commitFrame(w.fs, { type: "take", pos: POS, playerId: "P1", ident: identityOf(rec.snap) ?? undefined }, w.env, 0);
    assert.deepEqual([r.ok, r.outcome], [true, "taken"]);
    assert.deepEqual(w.log, [["give", "P1", SNAPSHOT_IDS.bw], ["kv", "delete", KEY], ["setPic", 0], ["sound", SOUND.remove]]);
    assert.deepEqual(pl.items[0], snapshotItem(rec));
    assert.deepEqual(pl.items[0], { typeId: SNAPSHOT_IDS.bw, snap: JSON.stringify(rec.snap), pic: rec.pic, name: "Gallery" });
    assert.equal(frameCount(w.fs), 0);
    assert.equal(w.kv.map.has(KEY), false);
});

test("take refusals keep the record: no free slot, a leftover, view-only, another snapshot hangs here now", () => {
    const json = recordJson("color");
    const rec = /** @type {any} */ (readRecord(json));
    const ident = identityOf(rec.snap) ?? undefined;
    /** @param {any} player @param {any} [op] */
    const run = (player, op = {}) => {
        const w = world({ record: json, pic: 2 });
        w.addPlayer("P1", player);
        const r = commitFrame(w.fs, { type: "take", pos: POS, playerId: "P1", ident, ...op }, w.env, 0);
        assert.equal(w.kv.map.get(KEY), json, "the record stays");
        return { r, w };
    };
    let { r, w } = run({ free: 0 });
    assert.deepEqual([r.outcome, r.msg?.key], ["inv_full", MSG.invFull]);
    assert.deepEqual(w.log, [], "no free slot: not even an addItem");
    ({ r, w } = run({ leftover: true }));
    assert.deepEqual([r.outcome, r.msg?.key], ["inv_full", MSG.invFull], "addItem returned a leftover (discarded)");
    assert.deepEqual(w.log, [["give", "P1", SNAPSHOT_IDS.color]]);
    ({ r } = run({ gameMode: "Adventure" }));
    assert.equal(r.outcome, "view_only");
    ({ r } = run({}, { ident: { roll: "aaaaaaaa", fr: 0, day: 99 } }));
    assert.equal(r.outcome, "stale");
});

test("two takers: the first gets the snapshot, the second 'This frame is empty'", () => {
    const json = recordJson("night");
    const w = world({ record: json, pic: 3 });
    w.fs = loadFrames(w.fs.kv).frames;
    const a = w.addPlayer("A"), b = w.addPlayer("B");
    const ident = identityOf(/** @type {any} */ (readRecord(json)).snap) ?? undefined;
    assert.equal(commitFrame(w.fs, { type: "take", pos: POS, playerId: "A", ident }, w.env, 0).outcome, "taken");
    const r = commitFrame(w.fs, { type: "take", pos: POS, playerId: "B", ident }, w.env, 0);
    assert.deepEqual([r.ok, r.outcome, r.msg?.key], [false, "empty", MSG.empty]);
    assert.equal(a.items.length, 1);
    assert.equal(b.items.length, 0, "never a duplicate");
});

test("an operator's /filmcam:frames take ignores identity and rights and works on an unloaded frame", () => {
    const json = recordJson("ir");
    const w = world({ record: json });
    w.fs = loadFrames(w.fs.kv).frames;
    w.blocks.clear(); // the chunk is unloaded
    const op = w.addPlayer("OP", { gameMode: "Adventure" });
    const r = commitFrame(w.fs, { type: "take", pos: POS, playerId: "OP", admin: true }, w.env, 0);
    assert.equal(r.outcome, "taken");
    assert.equal(op.items.length, 1);
    assert.deepEqual(w.log, [["give", "OP", SNAPSHOT_IDS.ir], ["kv", "delete", KEY]], "no block to repaint");
});

// ── break (onBreak) and its guard ──────────────────────────────────────────────

test("onBreak with a player: the snapshot goes to the breaker, then the record is deleted", () => {
    const w = world({ record: recordJson("color") });
    w.fs = loadFrames(w.fs.kv).frames;
    const pl = w.addPlayer("P1");
    const r = commitFrame(w.fs, { type: "break", pos: POS, newTypeId: "minecraft:air", breakerId: "P1" }, w.env, 0);
    assert.deepEqual([r.ok, r.outcome], [true, "delivered"]);
    assert.deepEqual(w.log, [["give", "P1", SNAPSHOT_IDS.color], ["kv", "delete", KEY]]);
    assert.equal(pl.items.length, 1);
    assert.equal(frameCount(w.fs), 0);
});

test("onBreak drops the snapshot at the frame with no player (decision 19) or when the breaker's inventory filled up", () => {
    let w = world({ record: recordJson("bw") });
    let r = commitFrame(w.fs, { type: "break", pos: POS, newTypeId: "minecraft:air" }, w.env, 0);
    assert.equal(r.outcome, "dropped");
    assert.deepEqual(w.log.map((c) => c[0]), ["drop", "log", "kv"], "drop, log line, then delete");
    w = world({ record: recordJson("bw") });
    w.addPlayer("P1", { free: 0 });
    r = commitFrame(w.fs, { type: "break", pos: POS, newTypeId: "minecraft:stone", breakerId: "P1" }, w.env, 0);
    assert.equal(r.outcome, "dropped");
    assert.deepEqual(w.log.slice(0, 2), [["give", "P1", SNAPSHOT_IDS.bw], ["drop", SNAPSHOT_IDS.bw]]);
    assert.equal(w.kv.map.has(KEY), false);
});

test("onBreak when the frame was replaced by itself: the record stays and pic is repaired", () => {
    const json = recordJson("night");
    const w = world({ record: json, pic: 0 });
    const r = commitFrame(w.fs, { type: "break", pos: POS, newTypeId: FRAME_BLOCK, breakerId: "P1" }, w.env, 0);
    assert.equal(r.outcome, "replaced");
    assert.deepEqual(w.log, [["setPic", 3]]);
    assert.equal(w.kv.map.get(KEY), json);
    const empty = world();
    assert.equal(commitFrame(empty.fs, { type: "break", pos: POS, newTypeId: "minecraft:air" }, empty.env, 0).outcome, "empty");
    assert.deepEqual(empty.log, []);
    const broken = world({ record: "{broken" });
    commitFrame(broken.fs, { type: "break", pos: POS, newTypeId: "minecraft:air" }, broken.env, 0);
    assert.equal(broken.kv.map.has(KEY), false, "an unreadable record dies with its frame");
});

test("breakGuard: a full frame and a breaker without a free slot → cancel with 'Make room in your inventory'", () => {
    const w = world({ record: recordJson("color") });
    assert.deepEqual(breakGuard(w.fs, POS, false), { cancel: true, msg: MSG.invFull });
    assert.deepEqual(breakGuard(w.fs, POS, true), { cancel: false });
    const e = world();
    assert.deepEqual(breakGuard(e.fs, POS, false), { cancel: false }, "an empty frame breaks normally");
});

// ── lost support (decision 22) ─────────────────────────────────────────────────

test("a frame whose support is air or liquid pops: setAir, the frame item, the break sound; onBreak then drops the snapshot", () => {
    for (const support of /** @type {const} */ (["air", "liquid"])) {
        const w = world({ record: recordJson("ir"), pic: 4, support });
        const r = commitFrame(w.fs, { type: "pop", pos: POS }, w.env, 0);
        assert.deepEqual([r.ok, r.outcome], [true, "popped"], support);
        assert.deepEqual(w.log, [["setAir"], ["dropFrameItem"], ["sound", SOUND.pop]]);
        assert.equal(w.kv.map.has(KEY), true, "the record is left to onBreak");
        // the engine's setAir fires onBreak (F29) with no entitySource
        const b = commitFrame(w.fs, { type: "break", pos: POS, newTypeId: "minecraft:air" }, w.env, 0);
        assert.equal(b.outcome, "dropped");
        assert.equal(w.kv.map.has(KEY), false);
    }
    const w = world({ record: recordJson("ir") });
    assert.equal(commitFrame(w.fs, { type: "pop", pos: POS }, w.env, 0).outcome, "supported");
    assert.deepEqual(w.log, []);
});

test("a tap, a hang or a take on a frame without support pops it instead (empty frames too)", () => {
    const s = snapshot();
    let w = world({ support: "air" });
    w.addPlayer("P1", { slots: [s] });
    assert.equal(commitFrame(w.fs, { type: "tap", pos: POS, playerId: "P1", held: heldOf(s) }, w.env, 0).outcome, "popped");
    assert.equal(w.players.get("P1")?.slots[0], s, "the snapshot stays in hand");
    w = world({ support: "liquid" });
    w.addPlayer("P1", { slots: [s] });
    assert.equal(commitFrame(w.fs, { type: "hang", pos: POS, playerId: "P1", held: heldOf(s) }, w.env, 0).outcome, "popped");
    w = world({ support: "air", record: recordJson("bw") });
    w.addPlayer("P1");
    assert.equal(commitFrame(w.fs, { type: "take", pos: POS, playerId: "P1", ident: { roll: "aaaaaaaa", fr: 0, day: 3 } }, w.env, 0).outcome, "popped");
});

// ── the poll ───────────────────────────────────────────────────────────────────

test("poll: a foreign setPermutation is removed only after two wrong readings ≥ 3 ticks apart", () => {
    const w = world({ record: recordJson("color"), pic: 2 });
    const b = w.block();
    if (b) b.typeId = "minecraft:stone";
    assert.equal(commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 100).outcome, "wrong_once");
    assert.equal(commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 102).outcome, "wrong_once", "2 ticks later: still waiting");
    assert.deepEqual(w.log, []);
    const r = commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 103);
    assert.deepEqual([r.ok, r.outcome], [true, "removed"]);
    assert.deepEqual(w.log.map((c) => c[0]), ["drop", "kv", "log"], "the no-player removal: drop, delete, log");
    assert.equal(frameCount(w.fs), 0);
    assert.equal(commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 200).outcome, "no_record");
});

test("poll: our frame again resets the wrong reading; an unloaded chunk is unknown; lost support pops; pic is repaired", () => {
    const w = world({ record: recordJson("night"), pic: 0 });
    const b = /** @type {any} */ (w.block());
    b.typeId = "minecraft:stone";
    commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 10);
    b.typeId = FRAME_BLOCK;
    const r = commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 50);
    assert.equal(r.outcome, "repaired");
    assert.deepEqual(w.log, [["setPic", 3]]);
    b.typeId = "minecraft:stone";
    assert.equal(commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 90).outcome, "wrong_once", "the earlier reading was forgotten");
    b.typeId = FRAME_BLOCK;
    assert.equal(commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 130).outcome, "ok");
    w.blocks.clear();
    assert.equal(commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 170).outcome, "unknown");
    w.blocks.set(pk(POS), b);
    w.supports.set(pk(WALL), "air");
    w.log.length = 0;
    assert.equal(commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 210).outcome, "popped");
    assert.deepEqual(w.log, [["setAir"], ["dropFrameItem"], ["sound", SOUND.pop]]);
});

test("nextPollKeys: 8 records per pass, round-robin", () => {
    const kv = memoryKV();
    const keys = [];
    for (let k = 0; k < 10; k++) {
        const key = frameKey({ dim: DIM, x: k, y: 0, z: 0 });
        keys.push(key);
        kv.map.set(key, recordJson("bw"));
    }
    keys.sort();
    const fs = loadFrames(kv).frames;
    assert.deepEqual(nextPollKeys(fs), keys.slice(0, 8));
    assert.deepEqual(nextPollKeys(fs), [...keys.slice(8), ...keys.slice(0, 6)]);
    assert.deepEqual(nextPollKeys(loadFrames(memoryKV()).frames), []);
    const small = loadFrames(memoryKV(new Map([[KEY, recordJson("bw")]]))).frames;
    assert.deepEqual(nextPollKeys(small), [KEY], "fewer records than a batch: each once");
});
