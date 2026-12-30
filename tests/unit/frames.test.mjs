// src/behavior_pack/scripts/core/frames.js — run: node --test tests/unit/frames.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    FRAME_BLOCK, FRAME_KEY_PREFIX, FRAME_MAX, FRAME_MAX_PER_HANGER, PIC_EMPTY, PIC_MAX, PIC_OF_PROCESS, POLL_BATCH, POLL_EVERY_TICKS,
    WRONG_READING_GAP, VANILLA_FRAMES, SOUND, MSG, FACE_NORMALS,
    frameKey, parseFrameKey, clampPic, expectedPic, isSnapshotType, readRecord, identityOf, sameIdentity, isViewOnly, supportOf,
    neighbourFrames, vanillaFrameRule, snapshotItem, loadFrames, frameCount, hangerCount, capCheck, nextPollKeys, frameList,
    frameStatus, breakGuard, commitFrame, encodeHangRecord, unreadableCount,
} from "../../src/behavior_pack/scripts/core/frames.js";
import { memoryKV } from "../../src/behavior_pack/scripts/core/film_store.js";
import {
    SNAPSHOT_IDS, PROCESS_RANGES, PHOTO_FRAME_RECORD_MAX, PHOTO_FRAME_RECORD_P2_MAX, PHOTO_FRAME_RECORD_P3_MAX, encodeSnapshot, encodeSnapshotP2, encodeSnapshotP3, encodePhotoFrameRecord,
    decodePhotoFrameRecord, utf8Bytes,
} from "../../src/behavior_pack/scripts/core/codec.js";
import { TC_GREY } from "../../src/behavior_pack/scripts/core/develop.js";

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
 * `fail` makes the engine refuse: a drop (nothing spawned), setAir / setPic (they throw, as in a loaded chunk that is
 * not ticking); `deferred` collects env.deferred calls.
 * @param {{ pic?: number, face?: string, support?: "solid" | "air" | "liquid", record?: string, typeId?: string }} [o]
 */
function world(o = {}) {
    /** @type {any[]} */
    const log = [];
    const fail = { drop: false, setAir: false, setPic: false };
    /** Who is near and can take a snapshot. @type {{ id: string | undefined }} */
    const near = { id: "N1" };
    /** @type {[string, string][]} */
    const deferred = [];
    const kv0 = memoryKV();
    if (o.record !== undefined) kv0.map.set(KEY, o.record);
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
            if (fail.setPic) throw new Error("not in a chunk currently loaded and ticking");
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
        taker: () => near.id,
        drop: (_pos, item) => {
            if (fail.drop) return false;
            log.push(["drop", item.typeId]);
            return true;
        },
        setAir: (pos) => {
            if (fail.setAir) throw new Error("not in a chunk currently loaded and ticking");
            log.push(["setAir"]);
            blocks.set(pk(pos), { typeId: "minecraft:air", pic: 0, face: "" });
        },
        dropFrameItem: () => log.push(["dropFrameItem"]),
        sound: (_pos, id) => log.push(["sound", id]),
        log: (line) => log.push(["log", line]),
        deferred: (what, _pos, err) => deferred.push([what, String(err)]),
    };
    const fs = loadFrames(kv).frames;
    addPlayer("N1");
    return { fs, near, env, kv: kv0, log, blocks, supports, players, addPlayer, fail, deferred, block: () => blocks.get(pk(POS)) };
}

/** The tap/hang `held` for a slot holding a snapshot. @param {ReturnType<typeof snapshot>} s */
const heldOf = (s, slot = 0) => ({ slot, typeId: s.typeId, ident: s.ident });

/**
 * The biggest snapshot a record must hold (codec.test.mjs's worst case): a 1,024-byte header, long names, a picture
 * the P1 encoder can only write as literals (no runs, every pixel differs from the one above).
 * @param {"bw" | "color" | "night" | "ir"} process
 */
function worstSnapshot(process) {
    const h = { v: 1, w: 80, h: 60, pal: 1, mode: "night", zoom: 2, vfov: 38.59, tele: 0, dim: DIM, biome: "", tod: 13250, day: 42,
        by: "LongGamertag1234", byId: "-12345678901234567", top: [["tile.stone.stone.name", 1200]], who: [["Alex", 12]], ms: 1432, av: "0.1.1" };
    h.biome = "x".repeat(1024 - utf8Bytes(JSON.stringify(h)));
    const [lo] = PROCESS_RANGES[process];
    const img = new Uint8Array(80 * 60);
    for (let y = 0; y < 60; y++) for (let x = 0; x < 80; x++) img[y * 80 + x] = lo + ((x + 5 * y) % 32);
    const snap = { v: 1, p: process, roll: "k3x9q2zp", fr: 7, dev: { by: "LongGamertag1234", byId: "-12345678901234567", day: 1234567 }, h };
    const enc = encodeSnapshot(snap, img);
    return { typeId: SNAPSHOT_IDS[process], snap: enc.snap, pic: enc.pic, ident: { roll: "k3x9q2zp", fr: 7, day: 1234567 } };
}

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
    const before = new Map(kv.map);
    const { frames, damaged } = loadFrames(kv);
    assert.equal(frameCount(frames), 2);
    assert.deepEqual(damaged, [frameKey({ dim: DIM, x: 7, y: 8, z: 9 })]);
    assert.equal(hangerCount(frames, "P1"), 1);
    const list = frameList(frames);
    assert.deepEqual(list.map((e) => [e.n, e.x, e.byId]), [[1, 1, "P1"], [2, 4, "P2"]]);
    assert.equal(list[0].bytes, recordJson("bw", "P1").length);
    assert.deepEqual(Object.keys(list[0]).sort(), ["by", "byId", "bytes", "dim", "key", "n", "x", "y", "z"], "the list's fields (E's /filmcam:frames)");
    // the unreadable record: in no cap and not in the plain list, but remembered — and listed when asked for, after the others
    assert.deepEqual([...(frames.unreadable ?? [])], [[frameKey({ dim: DIM, x: 7, y: 8, z: 9 }), 7]]);
    assert.equal(unreadableCount(frames), 1);
    assert.deepEqual(frameList(frames, { unreadable: true }).map((e) => [e.n, e.x, e.byId, e.bytes, e.unreadable]),
        [[1, 1, "P1", list[0].bytes, undefined], [2, 4, "P2", list[1].bytes, undefined], [3, 7, "", 7, true]]);
    assert.deepEqual(frameStatus(frames), { frames: 2, max: 128, perHanger: 32, bytes: list[0].bytes + list[1].bytes, unreadable: 1, unreadableBytes: 7 });
    assert.deepEqual([...kv.map], [...before], "loading writes nothing");
    // the index keeps the pic each record asks for (the poll checks the block against it without parsing the record)
    assert.deepEqual([...frames.index.values()].map((e) => e.pic), [1, 2]);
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

test("encodeHangRecord: a name too long for 8,000 bytes next to a worst-case picture is shortened to what fits; a fitting name stays", () => {
    for (const process of /** @type {const} */ (["bw", "color", "night", "ir"])) {
        const s = worstSnapshot(process);
        const base = { id: s.typeId, snap: JSON.parse(s.snap), pic: s.pic, by: "LongGamertag1234", byId: "-12345678901234567" };
        const bare = encodePhotoFrameRecord(base);
        assert.ok(utf8Bytes(bare) > 7500 && utf8Bytes(bare) <= PHOTO_FRAME_RECORD_MAX, `${process}: a worst case (${utf8Bytes(bare)} B)`);
        // 255 UTF-16 units each (item_data's longest name tag): 2-byte letters, JSON-escaped quotes, 4-byte emoji
        for (const name of ["Ж".repeat(255), "\"".repeat(255), "🌅".repeat(127) + "x"]) {
            assert.equal(name.length, 255);
            assert.throws(() => encodePhotoFrameRecord({ ...base, name }), /more than 8000/, `${process}: the whole name does not fit`);
            const r = encodeHangRecord({ ...base, name });
            assert.ok(r, process);
            const bytes = utf8Bytes(r.json);
            assert.ok(bytes <= PHOTO_FRAME_RECORD_MAX, `${process}: ${bytes} B`);
            assert.ok(r.name && r.name.length > 0 && name.startsWith(r.name) && r.name.length < name.length, `${process}: a start of the name (${r.name?.length})`);
            assert.ok(!/[\uD800-\uDBFF]$/.test(r.name ?? ""), "whole code points only");
            const longer = Array.from(name).slice(0, Array.from(r.name ?? "").length + 1).join("");
            assert.throws(() => encodePhotoFrameRecord({ ...base, name: longer }), /more than 8000/, `${process}: the longest start that fits`);
            const dec = decodePhotoFrameRecord(r.json);
            assert.equal(dec.ok, true);
            if (dec.ok) assert.equal(dec.record.name, r.name);
        }
        // 255 ASCII letters: whole if they fit, else the longest start
        const ascii = "x".repeat(255);
        const r = encodeHangRecord({ ...base, name: ascii });
        assert.ok(r && utf8Bytes(r.json) <= PHOTO_FRAME_RECORD_MAX && r.name && ascii.startsWith(r.name));
        let whole = true;
        try { encodePhotoFrameRecord({ ...base, name: ascii }); } catch { whole = false; }
        assert.equal(r.name === ascii, whole, `${process}: ${r.name?.length} of 255`);
        const fits = "Sunset over the sea";
        assert.deepEqual(encodeHangRecord({ ...base, name: fits }), { json: encodePhotoFrameRecord({ ...base, name: fits }), name: fits });
        assert.deepEqual(encodeHangRecord(base), { json: bare });
    }
    // no room for even one character: the name is left out
    const s = worstSnapshot("bw");
    const snap = JSON.parse(s.snap);
    const base = { id: s.typeId, snap, pic: s.pic, by: "b", byId: "-1" };
    const room = PHOTO_FRAME_RECORD_MAX - utf8Bytes(encodePhotoFrameRecord(base));
    const fat = { ...base, by: "b".repeat(room) }; // 7,999 bytes without a name: ',"name":"M"' would need 11 more
    assert.equal(utf8Bytes(encodePhotoFrameRecord(fat)), PHOTO_FRAME_RECORD_MAX - 1);
    assert.deepEqual(encodeHangRecord({ ...fat, name: "Moon" }), { json: encodePhotoFrameRecord(fat) });
    // a snapshot no record can hold
    assert.equal(encodeHangRecord({ ...base, pic: "P1:AAAA", name: "Moon" }), null);
    assert.equal(encodeHangRecord({ ...base, id: SNAPSHOT_IDS.ir }), null);
});

test("hang: a snapshot with a 255-character name on a worst-case picture still hangs, the name shortened to fit (logged)", () => {
    const w = world();
    const s = worstSnapshot("night");
    const name = "Ночной снимок ".repeat(19).slice(0, 255);
    const pl = w.addPlayer("P1", { slots: [{ ...s, name }] });
    const r = commitFrame(w.fs, { type: "hang", pos: POS, playerId: "P1", held: heldOf(s) }, w.env, 0);
    assert.deepEqual([r.ok, r.outcome], [true, "hung"]);
    const json = w.kv.map.get(KEY);
    assert.ok(utf8Bytes(json) <= PHOTO_FRAME_RECORD_MAX);
    const rec = readRecord(json);
    assert.ok(rec?.name && name.startsWith(rec.name) && rec.name.length < name.length, rec?.name);
    assert.equal(r.record?.name, rec?.name, "the result's record is the stored one");
    assert.deepEqual(r.record?.snap, JSON.parse(s.snap));
    assert.equal(pl.slots[0], undefined, "the snapshot left the hand");
    assert.ok(w.log.some((c) => c[0] === "log" && /name was shortened/.test(c[1])), "logged");
    assert.equal(w.fs.index.get(KEY)?.pic, 3);
    // a plain name stays as it is, with no log line
    const w2 = world();
    w2.addPlayer("P1", { slots: [{ ...s, name: "Moon" }] });
    commitFrame(w2.fs, { type: "hang", pos: POS, playerId: "P1", held: heldOf(s) }, w2.env, 0);
    assert.equal(readRecord(w2.kv.map.get(KEY))?.name, "Moon");
    assert.ok(!w2.log.some((c) => c[0] === "log"));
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

test("dup over loss: a snapshot that could not be dropped keeps its record ('kept'); the poll hands it to a player near, 'waiting' while nobody can take it", () => {
    // onBreak with no player (or a full breaker): nothing could be spawned → the record and the index entry stay
    let w = world({ record: recordJson("bw") });
    w.fail.drop = true;
    let r = commitFrame(w.fs, { type: "break", pos: POS, newTypeId: "minecraft:air" }, w.env, 0);
    assert.deepEqual([r.ok, r.outcome, r.record?.id], [false, "kept", SNAPSHOT_IDS.bw]);
    assert.deepEqual(w.log, [], "no delete, no 'snapshot dropped' line");
    assert.ok(w.kv.map.has(KEY) && w.fs.index.has(KEY));
    w = world({ record: recordJson("ir") });
    w.addPlayer("P1", { free: 0 });
    w.fail.drop = true;
    r = commitFrame(w.fs, { type: "break", pos: POS, newTypeId: "minecraft:stone", breakerId: "P1" }, w.env, 0);
    assert.equal(r.outcome, "kept", "a full breaker and no drop");
    assert.deepEqual(w.log, [["give", "P1", SNAPSHOT_IDS.ir]]);
    assert.ok(w.kv.map.has(KEY));
    // the block is not our frame any more: the poll's removal after two wrong readings — nobody near, or the item does not go in: waiting …
    w.near.id = undefined;
    const b = /** @type {any} */ (w.block());
    b.typeId = "minecraft:stone";
    assert.equal(commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 100).outcome, "wrong_once");
    r = commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 105);
    assert.deepEqual([r.ok, r.outcome], [false, "waiting"]);
    w.near.id = "P1"; // full
    assert.equal(commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 110).outcome, "waiting");
    assert.ok(w.kv.map.has(KEY) && w.fs.wrong.has(KEY), "the record and its first wrong reading stay");
    // … and the next visit (no new first reading needed) hands it over and deletes the record; nothing is dropped
    w.near.id = "N1";
    w.log.length = 0;
    r = commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 145);
    assert.deepEqual([r.ok, r.outcome], [true, "removed"]);
    assert.deepEqual(w.log.map((c) => c[0]), ["give", "kv", "log"]);
    assert.ok(!w.kv.map.has(KEY) && !w.fs.index.has(KEY) && !w.fs.wrong.has(KEY));
    // nobody near: a break with no player, a frame without its wall (up it stays), the record in both; a full breaker's drops
    w = world({ record: recordJson("bw"), pic: 1 });
    w.near.id = undefined;
    assert.equal(commitFrame(w.fs, { type: "break", pos: POS, newTypeId: "minecraft:air" }, w.env, 0).outcome, "waiting");
    w.supports.set(pk(WALL), "air");
    assert.equal(commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 40).outcome, "waiting");
    assert.ok(w.log.length === 0 && w.kv.map.has(KEY) && w.block()?.typeId === FRAME_BLOCK);
    w.near.id = "N1";
    assert.equal(commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 80).outcome, "popped");
    w = world({ record: recordJson("bw") });
    w.near.id = undefined;
    w.addPlayer("P1", { free: 0 });
    assert.equal(commitFrame(w.fs, { type: "break", pos: POS, newTypeId: "minecraft:air", breakerId: "P1" }, w.env, 0).outcome, "dropped");
    // a frame placed there before the poll's removal adopts the kept record instead
    w = world({ record: recordJson("color"), pic: 0 });
    w.fail.drop = true;
    commitFrame(w.fs, { type: "break", pos: POS, newTypeId: "minecraft:air" }, w.env, 0);
    r = commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 10);
    assert.deepEqual([r.outcome, r.record?.id, w.block()?.pic], ["repaired", SNAPSHOT_IDS.color, 2]);
});

test("the poll and the support check: a write the engine refuses (a loaded chunk that is not ticking) → unknown, retried later", () => {
    // the support check's pop
    let w = world({ record: recordJson("ir"), pic: 4, support: "air" });
    w.fail.setAir = true;
    let r = commitFrame(w.fs, { type: "pop", pos: POS }, w.env, 0);
    assert.deepEqual([r.ok, r.outcome], [false, "unknown"]);
    assert.deepEqual(w.log, [], "no frame item, no sound");
    assert.deepEqual(w.deferred.map((d) => d[0]), ["pop"]);
    // the poll's pop
    r = commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 0);
    assert.deepEqual([r.ok, r.outcome], [false, "unknown"]);
    assert.deepEqual(w.log, []);
    w.fail.setAir = false;
    assert.equal(commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 40).outcome, "popped", "the next round pops it");
    // the poll's repair
    w = world({ record: recordJson("night"), pic: 1 });
    w.fail.setPic = true;
    r = commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 0);
    assert.deepEqual([r.ok, r.outcome], [false, "unknown"]);
    assert.deepEqual(w.deferred.map((d) => d[0]), ["repair"]);
    assert.equal(w.block()?.pic, 1);
    w.fail.setPic = false;
    assert.equal(commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 40).outcome, "repaired");
    assert.equal(w.block()?.pic, 3);
    // a player's tap is no such case: a refused write there still throws (the engine reports it)
    w = world({ support: "air" });
    w.addPlayer("P1");
    w.fail.setAir = true;
    assert.throws(() => commitFrame(w.fs, { type: "tap", pos: POS, playerId: "P1" }, w.env, 0), /ticking/);
});

test("poll: the index's pic answers without parsing the record; a wrong pic reads the record, repairs it and returns it", () => {
    const json = recordJson("color");
    const w = world({ record: json, pic: 2 });
    let reads = 0;
    const get = w.fs.kv.get;
    w.fs.kv = { ...w.fs.kv, get: (/** @type {string} */ k) => (reads++, get(k)) };
    assert.equal(commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 0).outcome, "ok");
    assert.equal(reads, 0, "the right picture: no record read");
    const b = /** @type {any} */ (w.block());
    b.pic = 0; // e.g. a frame placed where the record outlived its block
    const r = commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 40);
    assert.deepEqual([r.ok, r.outcome, r.record?.id], [true, "repaired", SNAPSHOT_IDS.color], "the record comes back (the wall renderer's show)");
    assert.equal(reads, 1);
    assert.equal(b.pic, 2);
    // a stale index entry is corrected from the record itself
    /** @type {any} */ (w.fs.index.get(KEY)).pic = 4;
    b.pic = 4;
    assert.equal(commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 80).outcome, "ok", "it agrees with the stale entry …");
    b.pic = 3;
    assert.equal(commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 120).outcome, "repaired");
    assert.deepEqual([b.pic, w.fs.index.get(KEY)?.pic], [2, 2], "… until the picture differs: then the record decides");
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
    assert.deepEqual(w.log.map((c) => c[0]), ["give", "kv", "log"], "handed to the player near, the record deleted, a log line");
    assert.deepEqual([r.msg?.key, r.playerId], [MSG.handed, "N1"]);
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
    assert.deepEqual(w.log.map((c) => c[0]), ["setAir", "dropFrameItem", "sound", "give", "kv", "log"], "the snapshot goes to the player near");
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

// ── v0.2: P2 pictures in Photo Frame records ──────────────────────────────────

/**
 * A v0.2 snapshot (a P2 picture, 160×120). worst: a 1,024-byte header, long names and noise (the encoder reduces it
 * to fit 12,000 bytes).
 * @param {"bw" | "color" | "night" | "ir"} process
 */
function p2Snapshot(process = "color", worst = false) {
    const h = { v: 1, w: 160, h: 120, pal: 1, mode: "plain", zoom: 1, dim: DIM, biome: "", by: "LongGamertag1234", byId: "-12345678901234567", av: "0.2.0" };
    if (worst) h.biome = "x".repeat(1024 - utf8Bytes(JSON.stringify(h)));
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const grey = process === "bw";
    const codes = Uint16Array.from({ length: 160 * 120 }, (_, i) => (worst ? (grey ? TC_GREY + Math.floor(rnd() * 256) : Math.floor(rnd() * 4096)) : (grey ? TC_GREY + (i % 50) : (i >> 6) % 4096)));
    const snap = { v: 1, p: process, roll: "k3x9q2zp", fr: 7, dev: { by: "LongGamertag1234", byId: "-12345678901234567", day: 1234567 }, h };
    const enc = encodeSnapshotP2(snap, codes);
    return { typeId: SNAPSHOT_IDS[process], snap: enc.snap, pic: enc.pic, ident: { roll: "k3x9q2zp", fr: 7, day: 1234567 } };
}

test("readRecord accepts a P2 picture (v0.2) as well as v0.1's P1; anything else is still refused", () => {
    const s = p2Snapshot("ir");
    const json = encodePhotoFrameRecord({ id: s.typeId, snap: JSON.parse(s.snap), pic: s.pic, by: "Alex", byId: "P1" });
    assert.equal(readRecord(json)?.pic, s.pic);
    assert.equal(expectedPic(readRecord(json)), PIC_OF_PROCESS.ir);
    assert.equal(readRecord(JSON.stringify({ ...JSON.parse(json), pic: "W1:AAAA" })), null);
    assert.equal(readRecord(JSON.stringify({ ...JSON.parse(json), pic: "P9:AAAA" })), null);
    assert.ok(readRecord(recordJson("bw")), "v0.1 records still read");
});

test("hang and take a v0.2 snapshot: the record carries the P2 picture whole; the item comes back byte for byte", () => {
    const w = world();
    const s = p2Snapshot("night");
    w.addPlayer("P1", { slots: [{ ...s }] });
    const r = commitFrame(w.fs, { type: "hang", pos: POS, playerId: "P1", held: heldOf(s, 0) }, w.env, 0);
    assert.equal(r.ok, true);
    const dec = decodePhotoFrameRecord(w.kv.map.get(KEY));
    assert.equal(dec.ok, true);
    if (dec.ok) {
        assert.equal(dec.format, "P2");
        assert.equal(dec.record.pic, s.pic);
    }
    const t = commitFrame(w.fs, { type: "take", pos: POS, playerId: "P1", ident: s.ident }, w.env, 1);
    assert.equal(t.ok, true);
    const back = w.players.get("P1")?.items[0];
    assert.deepEqual({ typeId: back.typeId, snap: back.snap, pic: back.pic }, { typeId: s.typeId, snap: s.snap, pic: s.pic });
});

test("encodeHangRecord with a P2 picture: the cap is 12,288 B — any P2 snapshot hangs with its hanger; a long name is shortened to fit", () => {
    for (const p of /** @type {const} */ (["bw", "color", "night", "ir"])) {
        const s = p2Snapshot(p, true);
        const base = { id: s.typeId, snap: JSON.parse(s.snap), pic: s.pic, by: "Ж".repeat(32), byId: "-12345678901234567" };
        const bare = encodeHangRecord(base);
        assert.ok(bare && utf8Bytes(bare.json) <= PHOTO_FRAME_RECORD_P2_MAX, `${p}: the bare record fits`);
        const r = encodeHangRecord({ ...base, name: "Н".repeat(255) });
        assert.ok(r);
        assert.ok(utf8Bytes(r.json) <= PHOTO_FRAME_RECORD_P2_MAX, `${p}: ${utf8Bytes(r.json)} B`);
    }
    // a picture big enough that the name must give way: the room left is under a 255-character Cyrillic name (765 B)
    const s = p2Snapshot("color", true);
    const filler = { id: s.typeId, snap: JSON.parse(s.snap), pic: s.pic, by: "Ж".repeat(32), byId: "-12345678901234567" };
    const room = PHOTO_FRAME_RECORD_P2_MAX - utf8Bytes(encodePhotoFrameRecord(filler));
    const padded = { ...filler, byId: filler.byId + "9".repeat(Math.max(0, room - 300)) };
    const cut = encodeHangRecord({ ...padded, name: "Н".repeat(255) });
    assert.ok(cut && cut.name !== undefined && cut.name.length < 255 && cut.name.length > 0, `shortened: ${cut?.name?.length}`);
    assert.ok(utf8Bytes(cut.json) <= PHOTO_FRAME_RECORD_P2_MAX);
    assert.throws(() => encodePhotoFrameRecord({ ...padded, name: cut.name + "Н" }), /more than 12288/, "the longest start that fits");
    const small = p2Snapshot("color");
    const base = { id: small.typeId, snap: JSON.parse(small.snap), pic: small.pic, by: "Alex", byId: "P1" };
    assert.deepEqual(encodeHangRecord({ ...base, name: "Н".repeat(255) }), { json: encodePhotoFrameRecord({ ...base, name: "Н".repeat(255) }), name: "Н".repeat(255) }, "a typical P2 picture keeps a 255-character name");
});

/** A 0.3 snapshot item at the hard cap, 18,000 bytes; its P3 text has the alphabet's signs only (nothing here opens one). */
function p3Snapshot(day = 1234567) {
    const h = { v: 1, w: 120, h: 90, set: 3, mode: "plain", zoom: 1, dim: DIM, biome: "", by: "Ж".repeat(32), byId: "-12345678901234567", av: "0.3.0" };
    const snap = { v: 1, p: "color", roll: "k3x9q2zp", fr: 7, dev: { by: "Ж".repeat(32), byId: "-12345678901234567", day }, h };
    const enc = encodeSnapshotP3(/** @type {any} */ (snap), "P3:1" + "aZ9~{".repeat(4000).slice(0, 18000 - utf8Bytes(JSON.stringify(snap)) - 4));
    return { typeId: SNAPSHOT_IDS.color, snap: enc.snap, pic: enc.pic, ident: { roll: "k3x9q2zp", fr: 7, day } };
}

test("hang and take a 0.3 snapshot (P3) at the 18,000-byte cap, Cyrillic names on it and on its hanger: the record carries it whole, a 255-letter name is cut by bytes; the item comes back byte for byte", () => {
    const w = world(), s = p3Snapshot();
    assert.equal(utf8Bytes(s.snap) + utf8Bytes(s.pic), 18000);
    w.addPlayer("P1", { name: "Ж".repeat(32), slots: [{ ...s, name: "Н".repeat(255) }] });
    const r = commitFrame(w.fs, { type: "hang", pos: POS, playerId: "P1", held: { ...heldOf(s, 0), name: "Н".repeat(255) } }, w.env, 0);
    assert.equal(r.ok, true);
    const raw = w.kv.map.get(KEY), rec = readRecord(raw);
    assert.ok(raw && rec && utf8Bytes(raw) <= PHOTO_FRAME_RECORD_P3_MAX, `${utf8Bytes(raw ?? "")} B`);
    assert.equal(rec.pic, s.pic);
    assert.equal(expectedPic(rec), PIC_OF_PROCESS.color);
    const dec = decodePhotoFrameRecord(raw);
    assert.ok(dec.ok && dec.format === "P3" && dec.pic === s.pic);
    const t = commitFrame(w.fs, { type: "take", pos: POS, playerId: "P1", ident: s.ident }, w.env, 1);
    assert.equal(t.ok, true);
    const back = w.players.get("P1")?.items[0];
    assert.deepEqual({ typeId: back.typeId, snap: back.snap, pic: back.pic }, { typeId: s.typeId, snap: s.snap, pic: s.pic });
    // the longest start of a name that fits, in bytes
    const base = { id: s.typeId, snap: JSON.parse(s.snap), pic: s.pic, by: "Ж".repeat(32), byId: "-12345678901234567" };
    const cut = encodeHangRecord({ ...base, name: "Н".repeat(255) });
    assert.ok(cut?.name && cut.name.length < 255 && utf8Bytes(cut.json) <= PHOTO_FRAME_RECORD_P3_MAX);
    assert.throws(() => encodePhotoFrameRecord({ ...base, name: cut.name + "Н" }), /more than 18432/);
    // a size sign this version does not know, a foreign sign: no record holds it, the snapshot stays in the hand
    for (const pic of ["P3:8abc", "P3:1a b"]) assert.equal(encodeHangRecord({ ...base, pic }), null, pic);
});

// ── never destroy what this version cannot read (v0.2, 2026-12-17) ────────────────────────────────────────────────
// A later version's record after a return to this one — measured the other way round on a real world: v0.1.2 read a
// Photo Frame with a v0.2 (P2) snapshot as empty, repaired its look to empty, hung another snapshot OVER the record and
// deleted it with the frame. Every record below exists but is no record readRecord accepts.

/** Records this version cannot read: [label, the stored string]. */
function unreadableRecords() {
    const good = JSON.parse(recordJson("night", "P7", 2, "Holiday"));
    return /** @type {[string, string][]} */ ([
        ["a picture format of a later version (pic 'P9:…')", JSON.stringify({ ...good, pic: "P9:" + good.pic.slice(3) })],
        ["a record version of a later version (\"v\":2)", JSON.stringify({ ...good, v: 2, wall: { w: 2, h: 2 } })],
        ["a snapshot version of a later version (snap.v 2)", JSON.stringify({ ...good, snap: { ...good.snap, v: 2 } })],
        ["a process this version does not know", JSON.stringify({ ...good, id: "filmcam:snapshot_sepia", snap: { ...good.snap, p: "sepia" } })],
        ["broken JSON", good.pic.slice(0, 40) + "{"],
        ["a truncated record", JSON.stringify(good).slice(0, 200)],
        ["an empty string", ""],
    ]);
}

/** Everything a commit may have changed: the stored bytes, the block's look, every env call. */
const untouched = (/** @type {ReturnType<typeof world>} */ w, /** @type {string} */ raw, /** @type {number} */ pic, /** @type {string} */ why) => {
    assert.equal(w.kv.map.get(KEY), raw, `${why}: the stored bytes`);
    assert.equal(w.block()?.pic, pic, `${why}: the block's look`);
    assert.deepEqual(w.log.filter((l) => l[0] !== "log"), [], `${why}: no write, no drop, no sound`);
};

test("a Photo Frame over a record this version cannot read is not empty: a tap (empty-handed, with a snapshot, by a visitor) says 'This frame needs a newer Film Camera version', hangs nothing over it and leaves the bytes and the look alone", () => {
    assert.ok(unreadableRecords().every(([, raw]) => readRecord(raw) === null), "the fixtures are unreadable to this version");
    for (const [label, raw] of unreadableRecords()) {
        for (const pic of [3, 0]) { // the look the other version left, or none (a frame placed over the orphan record)
            const s = snapshot("color", 9);
            const w = world({ record: raw, pic });
            assert.equal(frameCount(w.fs), 0, `${label}: not indexed — in no cap`);
            assert.equal(unreadableCount(w.fs), 1, label);
            const pl = w.addPlayer("P1", { slots: [s] });
            w.addPlayer("V", { gameMode: "Adventure", slots: [s] });
            const want = { ok: false, outcome: "unreadable", msg: { key: MSG.unreadable } };
            assert.deepEqual(commitFrame(w.fs, { type: "tap", pos: POS, playerId: "P1" }, w.env, 0), want, `${label}: an empty-handed tap`);
            untouched(w, raw, pic, `${label}: an empty-handed tap`);
            assert.deepEqual(commitFrame(w.fs, { type: "tap", pos: POS, playerId: "P1", held: heldOf(s) }, w.env, 0), want, `${label}: a tap with a snapshot`);
            untouched(w, raw, pic, `${label}: a tap with a snapshot`);
            assert.equal(pl.slots[0], s, `${label}: the held snapshot stays in the hand`);
            assert.deepEqual(commitFrame(w.fs, { type: "tap", pos: POS, playerId: "V", held: heldOf(s) }, w.env, 0), want, `${label}: an Adventure player's tap`);
            assert.deepEqual(commitFrame(w.fs, { type: "hang", pos: POS, playerId: "P1", held: heldOf(s) }, w.env, 0), want, `${label}: a hang`);
            untouched(w, raw, pic, `${label}: a hang`);
            assert.deepEqual(commitFrame(w.fs, { type: "take", pos: POS, playerId: "P1", ident: s.ident }, w.env, 0), want, `${label}: a take`);
            assert.deepEqual(commitFrame(w.fs, { type: "take", pos: POS, playerId: "P1", admin: true }, w.env, 0), want, `${label}: an operator's take`);
            untouched(w, raw, pic, `${label}: a take`);
            assert.deepEqual(pl.items, [], `${label}: nothing was given`);
            assert.equal(frameCount(w.fs), 0, label);
            assert.deepEqual(frameList(w.fs), [], `${label}: not in the plain list`);
            assert.equal(capCheck(w.fs, "P1").ok, true, label);
        }
    }
    // the same frame without any record is the empty frame it always was (the rule is 'exists', not 'looks odd')
    const e = world({ pic: 3 });
    e.addPlayer("P1", {});
    assert.deepEqual(commitFrame(e.fs, { type: "tap", pos: POS, playerId: "P1" }, e.env, 0).msg, { key: MSG.empty });
    assert.deepEqual(e.log, [["setPic", 0]]);
});

test("a property under a frame key that is no string at all (a number, a boolean) is kept the same way", () => {
    for (const raw of [42, true]) {
        const w = world({ pic: 2 });
        w.kv.map.set(KEY, /** @type {any} */ (raw));
        w.fs = loadFrames(w.kv).frames;
        w.addPlayer("P1", { slots: [snapshot()] });
        assert.deepEqual([...(w.fs.unreadable ?? [])], [[KEY, 0]]);
        assert.equal(commitFrame(w.fs, { type: "tap", pos: POS, playerId: "P1", held: heldOf(snapshot()) }, w.env, 0).outcome, "unreadable");
        assert.equal(commitFrame(w.fs, { type: "break", pos: POS, newTypeId: "minecraft:air", breakerId: "P1" }, w.env, 0).outcome, "unreadable");
        assert.equal(w.kv.map.get(KEY), raw);
    }
});

test("breaking a Photo Frame whose record this version cannot read KEEPS the record: by a player (told 'The snapshot stays here…'), with no player, replaced by itself — nothing is given, dropped or deleted", () => {
    for (const [label, raw] of unreadableRecords()) {
        let w = world({ record: raw, pic: 3 });
        const pl = w.addPlayer("P1", {});
        assert.deepEqual(breakGuard(w.fs, POS, false), { cancel: false }, `${label}: no snapshot will come out, so a full inventory does not stop the break`);
        let r = commitFrame(w.fs, { type: "break", pos: POS, newTypeId: "minecraft:air", breakerId: "P1" }, w.env, 0);
        assert.deepEqual(r, { ok: true, outcome: "unreadable", msg: { key: MSG.kept } }, `${label}: a player's break`);
        assert.equal(w.kv.map.get(KEY), raw, `${label}: the stored bytes after a player's break`);
        assert.deepEqual(w.log.filter((l) => l[0] !== "log"), [], `${label}: no give, no drop, no delete`);
        assert.deepEqual(pl.items, []);
        assert.ok(w.log.some((l) => l[0] === "log" && /can't be read by this version and stays/.test(l[1])), `${label}: the log says the record stays`);
        assert.deepEqual([frameCount(w.fs), unreadableCount(w.fs)], [0, 1], `${label}: still remembered, still in no cap`);

        w = world({ record: raw, pic: 3 });
        r = commitFrame(w.fs, { type: "break", pos: POS, newTypeId: "minecraft:air" }, w.env, 0);
        assert.deepEqual(r, { ok: true, outcome: "unreadable" }, `${label}: removed with no player (/setblock, the pop's own break)`);
        assert.equal(w.kv.map.get(KEY), raw, `${label}: the stored bytes after a break with no player`);
        assert.deepEqual(w.log.filter((l) => l[0] !== "log"), []);

        w = world({ record: raw, pic: 0 });
        r = commitFrame(w.fs, { type: "break", pos: POS, newTypeId: FRAME_BLOCK, breakerId: "P1" }, w.env, 0);
        assert.deepEqual(r, { ok: true, outcome: "replaced" }, `${label}: replaced by itself`);
        untouched(w, raw, 0, `${label}: replaced by itself — the new frame's look is not set to empty either`);
    }
    // a readable record replaced by itself is repaired as before; an empty frame breaks to nothing
    const json = recordJson("night");
    const ok = world({ record: json, pic: 0 });
    assert.equal(commitFrame(ok.fs, { type: "break", pos: POS, newTypeId: FRAME_BLOCK }, ok.env, 0).outcome, "replaced");
    assert.deepEqual(ok.log, [["setPic", 3]]);
});

test("a Photo Frame over an unreadable record that loses its support pops like any frame (setAir, the frame item, the sound) — and the break that follows keeps the record", () => {
    for (const [label, raw] of unreadableRecords().slice(0, 3)) {
        for (const type of /** @type {const} */ (["pop", "tap"])) {
            const w = world({ record: raw, pic: 3, support: "air" });
            w.addPlayer("P1", {});
            const r = commitFrame(w.fs, type === "pop" ? { type, pos: POS } : { type, pos: POS, playerId: "P1" }, w.env, 0);
            assert.equal(r.outcome, "popped", `${label}: ${type}`);
            assert.deepEqual(w.log, [["setAir"], ["dropFrameItem"], ["sound", SOUND.pop]], `${label}: ${type}`);
            // the engine then runs onBreak for the removed block, with no player
            assert.equal(commitFrame(w.fs, { type: "break", pos: POS, newTypeId: "minecraft:air" }, w.env, 0).outcome, "unreadable", label);
            assert.equal(w.kv.map.get(KEY), raw, `${label}: the stored bytes after the pop`);
            assert.ok(!w.log.some((l) => l[0] === "drop" || l[0] === "kv"), `${label}: no snapshot drop, no KV write`);
        }
    }
});

test("the poll never visits an unreadable record; an INDEXED record that stops reading leaves the index and stays — its look is not repaired, a missing frame does not delete it", () => {
    const [, raw] = unreadableRecords()[0];
    // not indexed: the poll has nothing to do there, whatever the block is
    const w = world({ record: raw, pic: 3 });
    assert.deepEqual(nextPollKeys(w.fs), []);
    assert.equal(commitFrame(w.fs, { type: "poll", pos: POS }, w.env, 0).outcome, "no_record");
    w.blocks.set(pk(POS), { typeId: "minecraft:stone", pic: 0, face: "" });
    for (const t of [0, 10, 20]) assert.equal(commitFrame(w.fs, { type: "poll", pos: POS }, w.env, t).outcome, "no_record");
    assert.equal(w.kv.map.get(KEY), raw);
    assert.deepEqual(w.log, []);
    // indexed while it read, unreadable now (it cannot happen in play; the poll is the last line of defence): the pic check
    const a = world({ record: recordJson("night"), pic: 1 });
    a.kv.map.set(KEY, raw);
    assert.deepEqual(commitFrame(a.fs, { type: "poll", pos: POS }, a.env, 0), { ok: false, outcome: "unreadable" });
    assert.equal(a.block()?.pic, 1, "the look is not repaired to empty");
    assert.deepEqual([frameCount(a.fs), unreadableCount(a.fs), a.kv.map.get(KEY)], [0, 1, raw]);
    assert.deepEqual(a.log, []);
    // …and the removal after two wrong readings
    const b = world({ record: recordJson("night"), pic: 3 });
    b.kv.map.set(KEY, raw);
    b.blocks.set(pk(POS), { typeId: "minecraft:air", pic: 0, face: "" });
    assert.equal(commitFrame(b.fs, { type: "poll", pos: POS }, b.env, 100).outcome, "wrong_once");
    assert.deepEqual(commitFrame(b.fs, { type: "poll", pos: POS }, b.env, 105), { ok: false, outcome: "unreadable" });
    assert.deepEqual([frameCount(b.fs), unreadableCount(b.fs), b.kv.map.get(KEY)], [0, 1, raw]);
    assert.deepEqual(b.log.filter((l) => l[0] !== "log"), [], "nothing dropped, nothing deleted");
    // an indexed record that is simply GONE leaves the index (it would count in the caps for ever) and the frame is empty
    const c = world({ record: recordJson("night"), pic: 3 });
    c.kv.map.delete(KEY);
    c.fs.index.get(KEY).pic = 1; // the poll must look: the index and the block disagree
    assert.equal(commitFrame(c.fs, { type: "poll", pos: POS }, c.env, 0).outcome, "repaired");
    assert.deepEqual([frameCount(c.fs), unreadableCount(c.fs), c.block()?.pic], [0, 0, 0]);
});

test("a key remembered as unreadable whose property is GONE meanwhile is forgotten at the next commit there: the frame is an ordinary empty frame, and the operator's list never offers a record that is not there", () => {
    const [, raw] = unreadableRecords()[0];
    const w = world({ record: raw, pic: 0 });
    assert.equal(unreadableCount(w.fs), 1);
    w.kv.map.delete(KEY); // e.g. an operator's clear through another Frames object, or another add-on
    const s = snapshot("bw", 3);
    w.addPlayer("P1", { slots: [s] });
    assert.equal(commitFrame(w.fs, { type: "tap", pos: POS, playerId: "P1", held: heldOf(s) }, w.env, 0).outcome, "hung");
    assert.equal(unreadableCount(w.fs), 0, "forgotten");
    assert.deepEqual(frameList(w.fs, { unreadable: true }).map((e) => [e.key, e.unreadable === true]), [[KEY, false]], "listed once, as the snapshot it holds now");
});

test("an operator can still clear an unreadable record: commitFrame 'clear' deletes it (and only such a one) and empties a frame still standing there; frameList lists it only when asked", () => {
    const [, raw] = unreadableRecords()[1];
    const w = world({ record: raw, pic: 2 });
    const entry = frameList(w.fs, { unreadable: true });
    assert.deepEqual(entry, [{ n: 1, key: KEY, ...POS, by: "", byId: "", bytes: utf8Bytes(raw), unreadable: true }]);
    assert.deepEqual(commitFrame(w.fs, { type: "clear", pos: POS }, w.env, 0), { ok: true, outcome: "cleared" });
    assert.equal(w.kv.map.has(KEY), false);
    assert.deepEqual(w.log.filter((l) => l[0] !== "log"), [["kv", "delete", KEY], ["setPic", 0]]);
    assert.deepEqual([unreadableCount(w.fs), frameList(w.fs, { unreadable: true })], [0, []]);
    // the place is an ordinary empty frame again
    const s = snapshot();
    w.addPlayer("P1", { slots: [s] });
    assert.equal(commitFrame(w.fs, { type: "tap", pos: POS, playerId: "P1", held: heldOf(s) }, w.env, 0).outcome, "hung");
    // never a record that reads, never twice
    const json = recordJson("bw");
    const ok = world({ record: json, pic: 1 });
    assert.deepEqual(commitFrame(ok.fs, { type: "clear", pos: POS }, ok.env, 0), { ok: false, outcome: "readable" });
    assert.equal(ok.kv.map.get(KEY), json);
    assert.deepEqual(ok.log, []);
    assert.deepEqual(commitFrame(w.fs, { type: "clear", pos: { ...POS, x: 9 } }, w.env, 0), { ok: false, outcome: "gone" });
    // no frame block there any more (it was broken, the record stayed): still cleared, no block write
    const gone = world({ record: raw, typeId: "minecraft:air" });
    assert.equal(commitFrame(gone.fs, { type: "clear", pos: POS }, gone.env, 0).outcome, "cleared");
    assert.deepEqual(gone.log.filter((l) => l[0] !== "log"), [["kv", "delete", KEY]]);
    // a block write the engine refuses (no player nearby) does not undo the clear: the next tap repairs the look
    const far = world({ record: raw, pic: 4 });
    far.fail.setPic = true;
    assert.equal(commitFrame(far.fs, { type: "clear", pos: POS }, far.env, 0).outcome, "cleared");
    assert.equal(far.kv.map.has(KEY), false);
    assert.equal(far.deferred.length, 1);
});

test("a snapshot ITEM whose picture this version cannot read is never hung, cleared from the hand or changed: 'This snapshot is damaged', the slot kept", () => {
    const s = snapshot("color", 4);
    const snapObj = JSON.parse(s.snap);
    const items = /** @type {[string, any][]} */ ([
        ["a picture format of a later version (pic 'P9:…')", { ...s, pic: "P9:" + s.pic.slice(3) }],
        ["a snapshot version of a later version (snap.v 2)", { ...s, snap: JSON.stringify({ ...snapObj, v: 2 }) }],
        ["a header size this version does not know (320×240)", { ...s, snap: JSON.stringify({ ...snapObj, h: { ...snapObj.h, w: 320, h: 240 } }) }],
        ["a header version of a later version (h.v 2)", { ...s, snap: JSON.stringify({ ...snapObj, h: { ...snapObj.h, v: 2 } }) }],
        ["broken JSON in the snap", { ...s, snap: s.snap.slice(0, 30) }],
    ]);
    for (const [label, item] of items) {
        for (const type of /** @type {const} */ (["tap", "hang"])) {
            const w = world();
            const pl = w.addPlayer("P1", { slots: [item] });
            const r = commitFrame(w.fs, { type, pos: POS, playerId: "P1", held: heldOf(s) }, w.env, 0);
            assert.deepEqual([r.ok, r.outcome, r.msg?.key], [false, "damaged", MSG.damaged], `${label}: ${type}`);
            assert.deepEqual(w.log, [], `${label}: ${type} — nothing written, nothing cleared`);
            assert.equal(pl.slots[0], item, `${label}: the item stays in the hand, the same object`);
            assert.equal(w.kv.map.has(KEY), false, label);
        }
    }
});
