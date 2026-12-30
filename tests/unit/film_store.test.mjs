// src/behavior_pack/scripts/core/film_store.js — run: node --test tests/unit/film_store.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    FRAME_KEY_PREFIX, ROLL_KEY_PREFIX, FILM_STORE_MAX, FILM_SHARE_MAX, FILM_CAP, ORPHAN_AGE, TICKS_PER_HOUR,
    PRUNE_TARGET_FREE, PRUNE_MIN_HOURS, SEEN_WRITE_TICKS, FRAME_BYTES_EST, ROLL_RECORD_MAX, OP_HINT_TICKS, HOLD_NAME_MAX,
    holdNameOf, isRollId, frameKey, rollKey, partKey, parseKey, newRollId, setCode, encodeRollRecord, decodeRollRecord, assertFrameRecord,
    memoryKV, loadStore, storedFrames, shareOf, rollInfo, hasFrame, blankIndices, readFrame, roomCheck, ensureRoom,
    takeOpHint, allocateIndex, commitStoreFrame, deleteFrames, deleteRoll, sightHolder, sightLoose, touchRoll, sightedRoll,
    planAutoPrune, planPrune, prune, storeStatus, rollStatus,
    FILM_STORE_BYTES_MAX, FILM_SHARE_BYTES_MAX, FRAME_RESERVE_BYTES, PART_BYTES_EST, PRUNE_TARGET_FREE_BYTES,
    frameParts, frameBytes, storedBytes, shareBytes, measureBytes,
} from "../../src/behavior_pack/scripts/core/film_store.js";
import { STORE_FRAME_MAX, encodeStoreFrame, decodeStoreFrame, storeRecordParts, storeRecordJson, utf8Bytes } from "../../src/behavior_pack/scripts/core/codec.js";

// ── helpers ────────────────────────────────────────────────────────────────────

/** A KV that logs every set (key, deleted?) and every get. */
function loggingKV(map = new Map()) {
    const kv = memoryKV(map);
    /** @type {string[]} */
    const sets = [];
    /** @type {string[]} */
    const gets = [];
    return {
        ...kv,
        sets,
        gets,
        get: (/** @type {string} */ k) => (gets.push(k), kv.get(k)),
        set: (/** @type {string} */ k, /** @type {string | undefined} */ v) => (sets.push(v === undefined ? `-${k}` : k), kv.set(k, v)),
    };
}

/** roll ids for tests: r0000000, r0000001 … */
const R = (/** @type {number} */ n) => `r${String(n).padStart(7, "0")}`;

/**
 * A store with rolls: each spec {roll, byId, frames, seen, hold, holdName}.
 * @param {{ roll: string, byId?: string, by?: string, frames: number | number[], seen?: number, hold?: string, holdName?: string, next?: number }[]} rolls
 * @param {number} [now]
 */
function storeWith(rolls, now = 1_000_000) {
    const kv = loggingKV();
    for (const r of rolls) {
        const idx = Array.isArray(r.frames) ? r.frames : [...Array(r.frames).keys()];
        for (const i of idx) kv.map.set(frameKey(r.roll, i), `{"v":1,"px":"W1:${r.roll}${i}"}`);
        kv.map.set(rollKey(r.roll), encodeRollRecord({
            by: r.by ?? "Alex", byId: r.byId ?? "P1", next: r.next ?? (idx.length ? Math.max(...idx) + 1 : 0),
            seen: r.seen ?? now, hold: r.hold ?? "", holdName: r.holdName,
        }));
    }
    const res = loadStore(kv, now);
    kv.sets.length = 0;
    kv.gets.length = 0;
    return { s: res.store, kv };
}

/** Fill rolls of 12 frames until `frames` are stored (by one photographer per roll). */
function fullStore(frames, seenOf = (/** @type {number} */ k) => 0, holdOf = (/** @type {number} */ k) => "") {
    const rolls = [];
    for (let k = 0; k * 12 < frames; k++) {
        rolls.push({ roll: R(k), byId: `P${k}`, frames: Math.min(12, frames - k * 12), seen: seenOf(k), hold: holdOf(k) });
    }
    return storeWith(rolls);
}

const FRAME = '{"v":1,"h":{},"px":"W1:x"}';

// ── constants, keys, records ───────────────────────────────────────────────────

test("the spec's numbers: 192 / 96 frames, 12 per roll, 4 h unseen, 12 frames freed, 6,000-tick throttle", () => {
    assert.equal(FILM_STORE_MAX, 192);
    assert.equal(FILM_SHARE_MAX, 96);
    assert.equal(FILM_CAP, 12);
    assert.equal(ORPHAN_AGE, 288000);
    assert.equal(ORPHAN_AGE, 4 * TICKS_PER_HOUR, "4 h of world time");
    assert.equal(PRUNE_TARGET_FREE, 12);
    assert.equal(PRUNE_MIN_HOURS, 0.25);
    assert.equal(SEEN_WRITE_TICKS, 6000);
    assert.equal(OP_HINT_TICKS, 12000);
    assert.equal(FRAME_BYTES_EST, 26650);
    assert.equal(FRAME_KEY_PREFIX, "filmcam:fr|");
    assert.equal(ROLL_KEY_PREFIX, "filmcam:roll|");
});

test("keys: 'filmcam:fr|<roll>|<i>' and 'filmcam:roll|<roll>' round-trip; other properties are not store keys", () => {
    assert.equal(frameKey("ab12cd34", 3), "filmcam:fr|ab12cd34|3");
    assert.equal(rollKey("ab12cd34"), "filmcam:roll|ab12cd34");
    assert.deepEqual(parseKey("filmcam:fr|ab12cd34|11"), { type: "frame", roll: "ab12cd34", i: 11 });
    assert.deepEqual(parseKey("filmcam:roll|ab12cd34"), { type: "roll", roll: "ab12cd34" });
    // v0.2: part k ≥ 1 of a multi-part frame record
    assert.deepEqual(parseKey("filmcam:fr|ab12cd34|1|2"), { type: "part", roll: "ab12cd34", i: 1, k: 2 });
    assert.equal(partKey("ab12cd34", 1, 2), "filmcam:fr|ab12cd34|1|2");
    for (const k of ["filmcam:settings", "filmcam:pf|minecraft:overworld|1|2|3", "filmcam:fr|ab12cd34", "filmcam:fr|ab12cd34|x",
        "filmcam:fr|ab12cd34|01", "filmcam:fr|AB12CD34|1", "filmcam:fr|short|1", "filmcam:fr|ab12cd34|1|0", "filmcam:fr|ab12cd34|1|01",
        "filmcam:fr|ab12cd34|1|100", "filmcam:fr|ab12cd34|1|x", "filmcam:fr|ab12cd34|1|2|3", "filmcam:roll|", "filmcam:roll|ab12cd345", 42, undefined]) {
        assert.equal(parseKey(k), null, String(k));
    }
    for (const bad of [0, 100, 1.5]) assert.throws(() => partKey("ab12cd34", 1, bad), RangeError);
    assert.throws(() => frameKey("bad", 0), RangeError);
    assert.throws(() => frameKey("ab12cd34", -1), RangeError);
    assert.throws(() => frameKey("ab12cd34", 1.5), RangeError);
    assert.throws(() => rollKey("ab12cd3"), RangeError);
    assert.equal(isRollId("0123abcz"), true);
    assert.equal(isRollId("0123abc!"), false);
});

test("newRollId: 8 base36 characters from the injected rng, redrawn on a collision with a known roll", () => {
    let k = 0;
    const seq = [0, 0.999999, 0.5, 1, -1, NaN, 0.1, 0.2];
    const rng = () => seq[k++ % seq.length];
    const id = newRollId(null, rng);
    assert.equal(id.length, 8);
    assert.equal(isRollId(id), true);
    assert.equal(id, "0ziz0037", "deterministic; 1 and out-of-range values are clamped");
    const { s } = storeWith([{ roll: "00000000", frames: 1 }]);
    let calls = 0;
    const id2 = newRollId(s, () => (calls++ < 8 ? 0 : 0.5));
    assert.notEqual(id2, "00000000");
    assert.equal(id2, "iiiiiiii");
    assert.throws(() => newRollId(s, () => 0), /no free roll id/);
});

test("setCode: the code goes to its frame index; indices a copy skipped read '--'; blanking never shifts others", () => {
    assert.equal(setCode("", 0, "n2"), "n2");
    assert.equal(setCode("p1n2", 2, "t1"), "p1n2t1");
    assert.equal(setCode("p1", 3, "nh"), "p1----nh", "indices 1 and 2 were taken by a copy");
    assert.equal(setCode(undefined, 1, "p1"), "--p1");
    assert.equal(setCode("p1n2t1", 1, "--"), "p1--t1", "blank in place");
    assert.throws(() => setCode("p1", 1, "x"), RangeError);
    assert.throws(() => setCode("p1", -1, "p1"), RangeError);
});

test("roll records: round trip, ≤ ROLL_RECORD_MAX bytes asserted, damaged values decode to a failure, never a throw", () => {
    const r = { by: "Alex", byId: "-4294967295", next: 5, seen: 123456, hold: "", holdName: "" };
    const json = encodeRollRecord(r);
    assert.ok(json.length < 150, `≈ 150 B (${json.length})`);
    assert.deepEqual(JSON.parse(json), { v: 1, ...r });
    assert.deepEqual(decodeRollRecord(json), { ok: true, record: r });
    const held = { by: "Alex", byId: "-4294967295", next: 12, seen: 2_000_000_000, hold: "-8589934591", holdName: "Steve_The_Builder" };
    const heldJson = encodeRollRecord(held);
    assert.ok(heldJson.length < 150, `a held roll stays ≈ 150 B (${heldJson.length})`);
    assert.deepEqual(decodeRollRecord(heldJson), { ok: true, record: held }, "the holder's name round-trips");
    const { holdName: _omit, ...noName } = held;
    assert.deepEqual(decodeRollRecord(encodeRollRecord(noName)), { ok: true, record: { ...noName, holdName: "" } }, "no name given → ''");
    assert.throws(() => encodeRollRecord(/** @type {any} */ ({ ...held, holdName: 5 })), RangeError);
    assert.throws(() => encodeRollRecord({ ...r, by: "Я".repeat(ROLL_RECORD_MAX / 2) }), /bytes, more than/, "UTF-8 bytes count");
    assert.throws(() => encodeRollRecord({ ...r, next: -1 }), RangeError);
    assert.throws(() => encodeRollRecord({ ...r, seen: 1.5 }), RangeError);
    assert.throws(() => encodeRollRecord(/** @type {any} */ ({ ...r, hold: null })), RangeError);
    for (const bad of [undefined, 7, "", "{", "[]", '{"v":2,"by":"a","byId":"b","next":0,"seen":0,"hold":""}',
        '{"v":1,"by":"a","byId":"b","next":-1,"seen":0,"hold":""}', '{"v":1,"by":1,"byId":"b","next":0,"seen":0,"hold":""}']) {
        const d = decodeRollRecord(bad);
        assert.equal(d.ok, false, String(bad));
    }
});

test("frame records: at most 27,000 UTF-8 bytes, asserted before writing", () => {
    assert.equal(STORE_FRAME_MAX, 27000);
    assert.equal(assertFrameRecord("a".repeat(27000)).length, 27000);
    assert.throws(() => assertFrameRecord("a".repeat(27001)), RangeError);
    assert.throws(() => assertFrameRecord("é".repeat(13501)), RangeError, "27,002 bytes in 13,501 chars");
    assert.throws(() => assertFrameRecord(undefined), RangeError);
});

// ── load and repair ────────────────────────────────────────────────────────────

test("load: the index comes from the property ids — frame values are never read", () => {
    const kv = loggingKV();
    kv.map.set("filmcam:settings", "{}");
    kv.map.set("filmcam:pf|minecraft:overworld|0|64|0", "{}");
    for (const i of [0, 1, 2]) kv.map.set(frameKey("aaaaaaaa", i), "x".repeat(100));
    kv.map.set(rollKey("aaaaaaaa"), encodeRollRecord({ by: "Alex", byId: "P1", next: 3, seen: 50, hold: "P1" }));
    const res = loadStore(kv, 1000);
    assert.deepEqual(kv.gets, [rollKey("aaaaaaaa")], "only the small roll record is read");
    assert.deepEqual(kv.sets, [], "a consistent store writes nothing");
    const e = rollInfo(res.store, "aaaaaaaa");
    assert.ok(e);
    assert.deepEqual([...e.frames].sort(), [0, 1, 2]);
    assert.deepEqual({ by: e.by, byId: e.byId, next: e.next, seen: e.seen, hold: e.hold }, { by: "Alex", byId: "P1", next: 3, seen: 50, hold: "P1" });
    assert.equal(storedFrames(res.store), 3);
    assert.equal(kv.map.get("filmcam:settings"), "{}", "other properties untouched");
});

test("load repair: frame keys without a record get one (seen = now, hold = ''), readable records without frames are deleted; a record this version cannot read is kept as it is", () => {
    const kv = loggingKV();
    kv.map.set(frameKey("orphan00", 0), "x");
    kv.map.set(frameKey("orphan00", 4), "x");
    kv.map.set(rollKey("empty000"), encodeRollRecord({ by: "B", byId: "P2", next: 2, seen: 0, hold: "" }));
    kv.map.set(frameKey("damaged0", 1), "x");
    kv.map.set(rollKey("damaged0"), "{not json");
    kv.map.set(frameKey("lagging0", 0), "x");
    kv.map.set(frameKey("lagging0", 5), "x");
    kv.map.set(rollKey("lagging0"), encodeRollRecord({ by: "C", byId: "P3", next: 2, seen: 10, hold: "P3" }));
    kv.map.set("filmcam:fr|bad|1", "x");
    const res = loadStore(kv, 7777);
    assert.deepEqual(res.created, ["orphan00"]);
    assert.deepEqual(res.deleted, ["empty000"]);
    assert.deepEqual(res.damaged, ["damaged0"]);
    assert.deepEqual(res.raised, ["lagging0"]);
    assert.equal(kv.map.has(rollKey("empty000")), false);
    const o = decodeRollRecord(kv.map.get(rollKey("orphan00")));
    assert.deepEqual(o, { ok: true, record: { by: "", byId: "", next: 5, seen: 7777, hold: "", holdName: "" } }, "next covers the stored frames");
    // v0.2 fix round: never destroy what this version cannot read — the record stays as it was (it used to be replaced
    // by a fresh one: by '', seen = now), its roll is indexed as opaque with its frame
    assert.equal(kv.map.get(rollKey("damaged0")), "{not json", "an unreadable record is kept as it is");
    assert.ok(!kv.sets.includes(rollKey("damaged0")) && !kv.sets.includes(`-${rollKey("damaged0")}`), "never written or deleted");
    assert.equal(rollInfo(res.store, "damaged0")?.opaque, true);
    assert.deepEqual([...(rollInfo(res.store, "damaged0")?.frames ?? [])], [1]);
    assert.equal(rollInfo(res.store, "lagging0")?.next, 6, "a lagging next is raised so a copy never overwrites frame 5");
    assert.equal(JSON.parse(String(kv.map.get(rollKey("lagging0")))).next, 6, "and written");
    assert.equal(kv.map.get("filmcam:fr|bad|1"), "x", "a malformed key is left alone");
    assert.equal(storedFrames(res.store), 5);
    // a second load finds nothing to repair (the unreadable record is named again — kept, never rewritten)
    const again = loggingKV(kv.map);
    const res2 = loadStore(again, 9999);
    assert.deepEqual([res2.created, res2.deleted, res2.raised, res2.damaged], [[], [], [], ["damaged0"]]);
    assert.deepEqual(again.sets, []);
});

// ── caps and reservation ───────────────────────────────────────────────────────

test("roomCheck: stored + reserved + 1 ≤ 192 world-wide, then the photographer's share + reserved + 1 ≤ 96", () => {
    const { s } = fullStore(190);
    assert.deepEqual(roomCheck(s, { byId: "new" }), { ok: true });
    assert.deepEqual(roomCheck(s, { byId: "new", reserved: 1 }), { ok: true }, "190 + 1 + 1 = 192");
    assert.deepEqual(roomCheck(s, { byId: "new", reserved: 2 }), { ok: false, reason: "store" }, "a queued job's reservation counts");
    assert.deepEqual(roomCheck(s, { byId: "new", add: 3 }), { ok: false, reason: "store" });
    const { s: s2 } = storeWith(Array.from({ length: 8 }, (_, k) => ({ roll: R(k), byId: "P1", frames: 12 })));
    assert.equal(shareOf(s2, "P1"), 96);
    assert.deepEqual(roomCheck(s2, { byId: "P1" }), { ok: false, reason: "share" });
    assert.deepEqual(roomCheck(s2, { byId: "P2" }), { ok: true }, "another photographer still has room");
    const { s: s3 } = storeWith(Array.from({ length: 8 }, (_, k) => ({ roll: R(k), byId: "P1", frames: k < 7 ? 12 : 11 })));
    assert.deepEqual(roomCheck(s3, { byId: "P1" }), { ok: true }, "95 + 1 = 96");
    assert.deepEqual(roomCheck(s3, { byId: "P1", reservedShare: 1 }), { ok: false, reason: "share" });
    assert.deepEqual(roomCheck(s3, { byId: "" }), { ok: true }, "an unknown photographer has no share");
    assert.equal(shareOf(s3, ""), 0);
});

test("ensureRoom: no prune while there is room or for a share refusal", () => {
    const old = (/** @type {number} */ k) => 0;
    const { s, kv } = fullStore(100, old);
    let rescans = 0;
    assert.deepEqual(ensureRoom(s, { byId: "x", now: 1e9, rescan: () => rescans++ }), { ok: true, pruned: [] });
    const { s: s2 } = storeWith(Array.from({ length: 8 }, (_, k) => ({ roll: R(k), byId: "P1", frames: 12, seen: 0 })));
    assert.deepEqual(ensureRoom(s2, { byId: "P1", now: 1e9, rescan: () => rescans++ }), { ok: false, reason: "share", pruned: [] });
    assert.equal(rescans, 0);
    assert.equal(storedFrames(s2), 96, "nothing pruned");
    assert.deepEqual(kv.sets, []);
});

test("ensureRoom at the world cap: a fresh scan first, then the oldest unseen orphans until 12 frames are free", () => {
    const now = 1_000_000;
    // 16 rolls × 12 = 192; rolls 0..15 seen at increasing ticks, all old enough except 15
    const { s } = fullStore(192, (k) => (k < 15 ? k * 10 : now));
    const order = [];
    const r = ensureRoom(s, { byId: "P99", now, rescan: () => order.push("rescan") });
    assert.equal(r.ok, true);
    assert.deepEqual(order, ["rescan"]);
    assert.deepEqual(r.pruned.map((p) => p.roll), [R(0)], "one roll of 12 is enough");
    assert.equal(r.pruned[0].frames, 12);
    assert.equal(r.pruned[0].by, "Alex");
    assert.equal(r.pruned[0].unseenHours, Math.floor(((now - 0) / TICKS_PER_HOUR) * 10) / 10);
    assert.equal(storedFrames(s), 180);
    assert.equal(rollInfo(s, R(0)), undefined);
});

test("auto prune: only hold = '' (never an offline holder's), only unseen ≥ ORPHAN_AGE, never a queued roll", () => {
    const now = 1_000_000;
    const rolls = [
        { roll: R(0), frames: 12, seen: 0, hold: "offlineP" },          // last seen in an offline inventory
        { roll: R(1), frames: 12, seen: now - ORPHAN_AGE + 1, hold: "" }, // 1 tick too young
        { roll: R(2), frames: 12, seen: 5, hold: "" },                   // queued job
        { roll: R(3), frames: 4, seen: 20, hold: "" },                   // candidate
        { roll: R(4), frames: 4, seen: now - ORPHAN_AGE, hold: "" },     // exactly old enough
        { roll: R(5), frames: 3, seen: 10, hold: "" },                   // the oldest candidate
    ];
    for (let k = 6; k < 18; k++) rolls.push({ roll: R(k), frames: 12, seen: now, hold: `P${k}` });
    const { s } = storeWith(rolls, now);
    assert.equal(storedFrames(s), 191);
    const plan = planAutoPrune(s, { now, reserved: 4, queuedRolls: [R(2)] });
    assert.deepEqual(plan.map((p) => p.roll), [R(5), R(3), R(4)], "oldest first; free −3 → 0 → 4 → 8: every candidate, still < 12");
    assert.ok(plan.every((p) => p.hold === ""));
    const plan2 = planAutoPrune(s, { now, reserved: 0, queuedRolls: [] });
    assert.deepEqual(plan2.map((p) => p.roll), [R(2)], "without its job R(2) is the oldest; free 1 → 13 stops the prune");
});

test("auto prune stops as soon as 12 frames are free", () => {
    const now = 1_000_000;
    const rolls = [];
    for (let k = 0; k < 16; k++) rolls.push({ roll: R(k), frames: k < 4 ? 3 : 12, seen: k, hold: "" });
    const { s } = storeWith(rolls, now); // 4×3 + 12×12 = 156
    assert.deepEqual(planAutoPrune(s, { now }).map((p) => p.roll), [], "36 free already");
    const { s: s2 } = storeWith([...rolls, { roll: R(16), frames: 12, seen: now, hold: "" }, { roll: R(17), frames: 12, seen: now, hold: "" },
        { roll: R(18), frames: 12, seen: now, hold: "" }], now); // 192
    assert.deepEqual(planAutoPrune(s2, { now }).map((p) => p.roll), [R(0), R(1), R(2), R(3)], "3+3+3+3 = 12");
    const r = ensureRoom(s2, { byId: "P", now });
    assert.equal(r.ok, true);
    assert.equal(storedFrames(s2), 180);
});

test("ensureRoom: still full after the prune → 'store'; the rescan can save a roll it sees in an online inventory", () => {
    const now = 1_000_000;
    const { s } = fullStore(192, () => 0, () => "");
    const r = ensureRoom(s, {
        byId: "P", now, reserved: 0,
        rescan: () => { for (let k = 0; k < 16; k++) sightHolder(s, `online${k}`, [R(k)], now); },
    });
    assert.deepEqual(r, { ok: false, reason: "store", pruned: [] }, "every roll turned out to be held");
    assert.equal(storedFrames(s), 192);
});

test("takeOpHint: the operators' pointer at most once per 12,000 ticks", () => {
    const { s } = storeWith([]);
    assert.equal(takeOpHint(s, 100), true);
    assert.equal(takeOpHint(s, 100 + OP_HINT_TICKS - 1), false);
    assert.equal(takeOpHint(s, 100 + OP_HINT_TICKS), true);
});

// ── the commit ─────────────────────────────────────────────────────────────────

test("allocateIndex = max(item n, roll.next); i ≥ cap is 'full'", () => {
    const { s } = storeWith([{ roll: "aaaaaaaa", frames: [0, 1, 2, 3, 4], next: 5 }]);
    assert.deepEqual(allocateIndex(s, "aaaaaaaa", 3), { ok: true, i: 5 }, "a copy shot 3 and 4");
    assert.deepEqual(allocateIndex(s, "aaaaaaaa", 7), { ok: true, i: 7 });
    assert.deepEqual(allocateIndex(s, "bbbbbbbb", 0), { ok: true, i: 0 }, "a new roll");
    assert.deepEqual(allocateIndex(s, "bbbbbbbb", NaN), { ok: true, i: 0 });
    assert.deepEqual(allocateIndex(s, "aaaaaaaa", 12), { ok: false, reason: "full" });
    assert.deepEqual(allocateIndex(s, "aaaaaaaa", 11, 12), { ok: true, i: 11 });
});

test("commitStoreFrame: the frame record is written before the roll record; the first commit creates the roll", () => {
    const { s, kv } = storeWith([]);
    const r = commitStoreFrame(s, { roll: "aaaaaaaa", itemN: 0, frame: FRAME, by: "Alex", byId: "P1", playerId: "P1", now: 500 });
    assert.deepEqual(r, { ok: true, i: 0, next: 1 });
    assert.deepEqual(kv.sets, [frameKey("aaaaaaaa", 0), rollKey("aaaaaaaa")], "store frame → roll record");
    assert.equal(kv.map.get(frameKey("aaaaaaaa", 0)), FRAME);
    assert.deepEqual(decodeRollRecord(kv.map.get(rollKey("aaaaaaaa"))), { ok: true, record: { by: "Alex", byId: "P1", next: 1, seen: 500, hold: "P1", holdName: "Alex" } },
        "the shooter's name defaults to by");
    const r2 = commitStoreFrame(s, { roll: "aaaaaaaa", itemN: 1, frame: FRAME, by: "Other", byId: "P9", playerId: "P2", playerName: "Blake", now: 600 });
    assert.deepEqual(r2, { ok: true, i: 1, next: 2 });
    const rec = decodeRollRecord(kv.map.get(rollKey("aaaaaaaa")));
    assert.deepEqual(rec, { ok: true, record: { by: "Alex", byId: "P1", next: 2, seen: 600, hold: "P2", holdName: "Blake" } },
        "the photographer stays; hold and holdName follow the shooter");
    assert.equal(shareOf(s, "P1"), 2);
});

test("two copied cameras allocate max(n, next) and never overwrite each other's frames", () => {
    const { s, kv } = storeWith([]);
    const base = { roll: "cccccccc", by: "A", byId: "P1", playerId: "P1", now: 1 };
    // camera A shoots 2 frames
    let nA = 0, mA = "";
    for (let k = 0; k < 2; k++) {
        const r = commitStoreFrame(s, { ...base, itemN: nA, frame: `{"a":${k}}` });
        assert.equal(r.ok, true);
        if (r.ok) { nA = r.i + 1; mA = setCode(mA, r.i, "p1"); }
    }
    // a copy B (n = 2, same roll) and A both keep shooting
    let nB = nA, mB = mA;
    const rB = commitStoreFrame(s, { ...base, itemN: nB, frame: '{"b":2}' });
    assert.equal(rB.ok && rB.i, 2);
    if (rB.ok) { nB = rB.i + 1; mB = setCode(mB, rB.i, "n2"); }
    const rA = commitStoreFrame(s, { ...base, itemN: nA, frame: '{"a":2}' });
    assert.equal(rA.ok && rA.i, 3, "A skips index 2, which B took");
    if (rA.ok) { nA = rA.i + 1; mA = setCode(mA, rA.i, "t1"); }
    assert.equal(kv.map.get(frameKey("cccccccc", 2)), '{"b":2}', "B's frame survives");
    assert.equal(kv.map.get(frameKey("cccccccc", 3)), '{"a":2}');
    assert.equal(mA, "p1p1--t1", "the index A skipped reads '--'");
    assert.equal(mB, "p1p1n2");
    assert.equal(nA, 4);
});

test("commitStoreFrame refusals write nothing: i ≥ cap, store full, share full, an oversize record", () => {
    const { s, kv } = fullStore(191);
    const base = { by: "A", byId: "PX", playerId: "PX", now: 9, frame: FRAME };
    assert.deepEqual(commitStoreFrame(s, { ...base, roll: "zzzzzzzz", itemN: 12 }), { ok: false, reason: "full" });
    assert.deepEqual(commitStoreFrame(s, { ...base, roll: "zzzzzzzz", itemN: 0, reservedOthers: 1 }), { ok: false, reason: "store" },
        "the room reserved at the shutter is gone (an operator change)");
    assert.throws(() => commitStoreFrame(s, { ...base, roll: "zzzzzzzz", itemN: 0, frame: "x".repeat(STORE_FRAME_MAX + 1) }), RangeError);
    assert.deepEqual(kv.sets, []);
    assert.equal(rollInfo(s, "zzzzzzzz"), undefined);
    assert.deepEqual(commitStoreFrame(s, { ...base, roll: "zzzzzzzz", itemN: 0 }), { ok: true, i: 0, next: 1 }, "191 + 1 = 192 fits");
    const { s: s2, kv: kv2 } = storeWith(Array.from({ length: 8 }, (_, k) => ({ roll: R(k), byId: "P1", frames: 12 })));
    assert.deepEqual(commitStoreFrame(s2, { ...base, byId: "P1", roll: "yyyyyyyy", itemN: 0 }), { ok: false, reason: "share" });
    assert.deepEqual(kv2.sets, []);
});

test("commitStoreFrame reuses a stored frame without a counted index (a crash before the roll record) and it adds nothing", () => {
    const { s } = fullStore(180);
    const e = rollInfo(s, R(0));
    assert.ok(e);
    e.next = 11; // frames 0..11 stored, but next lags by one: the commit of frame 11 crashed after the frame write
    const r = commitStoreFrame(s, { roll: R(0), itemN: 11, frame: FRAME, by: "A", byId: "P0", playerId: "P0", now: 9, reservedOthers: 12 });
    assert.deepEqual(r, { ok: true, i: 11, next: 12 }, "180 + 12 reserved + 0 ≤ 192: the reused index needs no room");
    assert.equal(storedFrames(s), 180);
    assert.equal(s.kv.get(frameKey(R(0), 11)), FRAME);
});

// ── deletion ───────────────────────────────────────────────────────────────────

test("deleteFrames removes exactly the developed records and keeps the roll; deleteRoll removes the rest and the record", () => {
    const { s, kv } = storeWith([{ roll: "aaaaaaaa", frames: [0, 1, 2, 3] }, { roll: "bbbbbbbb", frames: [0] }]);
    assert.equal(deleteFrames(s, "aaaaaaaa", [1, 3, 7]), 2);
    assert.deepEqual(kv.sets, [`-${frameKey("aaaaaaaa", 1)}`, `-${frameKey("aaaaaaaa", 3)}`]);
    assert.equal(kv.map.has(rollKey("aaaaaaaa")), true);
    assert.deepEqual(blankIndices(s, "aaaaaaaa", [0, 1, 2, 3]), [1, 3]);
    kv.sets.length = 0;
    assert.equal(deleteRoll(s, "aaaaaaaa"), 2, "an emptied film deletes the remaining frames of the roll");
    assert.deepEqual(kv.sets.sort(), [`-${frameKey("aaaaaaaa", 0)}`, `-${frameKey("aaaaaaaa", 2)}`, `-${rollKey("aaaaaaaa")}`].sort());
    assert.equal(rollInfo(s, "aaaaaaaa"), undefined);
    assert.equal(kv.map.has(frameKey("bbbbbbbb", 0)), true, "other rolls untouched");
    assert.equal(deleteRoll(s, "aaaaaaaa"), 0);
    assert.equal(deleteFrames(s, "nonexist", [0]), 0);
});

test("copies share a roll (decision 25): developing one copy blanks those frames for the other; an emptied copy blanks all", () => {
    const { s } = storeWith([{ roll: "aaaaaaaa", frames: [0, 1, 2, 3] }]);
    const listedByCopyB = [0, 1, 2, 3];
    deleteFrames(s, "aaaaaaaa", [0, 1]); // copy A developed frames 0 and 1
    assert.deepEqual(blankIndices(s, "aaaaaaaa", listedByCopyB), [0, 1]);
    assert.deepEqual(rollStatus(s, "aaaaaaaa", listedByCopyB, 0).blank, [0, 1]);
    deleteRoll(s, "aaaaaaaa"); // copy A developed the rest and emptied
    assert.deepEqual(blankIndices(s, "aaaaaaaa", listedByCopyB), [0, 1, 2, 3], "copy B is all blank: the darkroom offers only [Discard the film]");
});

test("eject and rewind delete nothing: a rewind is only a sighting", () => {
    const { s, kv } = storeWith([{ roll: "aaaaaaaa", frames: 12, hold: "P1", seen: 0 }]);
    touchRoll(s, "aaaaaaaa", "P1", 10);
    assert.equal(storedFrames(s), 12);
    assert.ok(kv.sets.every((k) => !k.startsWith("-")));
});

// ── sightings ──────────────────────────────────────────────────────────────────

test("sightHolder: rolls present → hold = player, seen = now; rolls gone from that player → hold = '' (seen unchanged)", () => {
    const { s, kv } = storeWith([
        { roll: R(0), frames: 1, seen: 0, hold: "" },
        { roll: R(1), frames: 1, seen: 100, hold: "P1" },
        { roll: R(2), frames: 1, seen: 100, hold: "P2" },
    ]);
    const w = sightHolder(s, "P1", [R(0), "unknown0"], 1000);
    assert.equal(w, 2);
    assert.deepEqual([rollInfo(s, R(0))?.hold, rollInfo(s, R(0))?.seen], ["P1", 1000]);
    assert.deepEqual([rollInfo(s, R(1))?.hold, rollInfo(s, R(1))?.seen], ["", 100], "gone: hold cleared, seen kept");
    assert.deepEqual([rollInfo(s, R(2))?.hold, rollInfo(s, R(2))?.seen], ["P2", 100], "another player's roll untouched");
    assert.equal(JSON.parse(String(kv.map.get(rollKey(R(1))))).hold, "", "the hold change is written");
    assert.equal(rollInfo(s, "unknown0"), undefined, "a roll the store doesn't know gets no record");
});

test("the write throttle: the record is rewritten only on a hold change or once seen advanced ≥ 6,000 ticks", () => {
    const { s, kv } = storeWith([{ roll: R(0), frames: 1, seen: 0, hold: "P1" }]);
    assert.equal(sightHolder(s, "P1", [R(0)], 40), 0, "same holder, 40 ticks later: memory only");
    assert.equal(rollInfo(s, R(0))?.seen, 40, "the index has the newest stamp");
    assert.equal(JSON.parse(String(kv.map.get(rollKey(R(0))))).seen, 0);
    assert.equal(sightHolder(s, "P1", [R(0)], 5999), 0);
    assert.equal(sightHolder(s, "P1", [R(0)], 6000), 1, "advanced 6,000 since the last write");
    assert.equal(JSON.parse(String(kv.map.get(rollKey(R(0))))).seen, 6000);
    assert.equal(sightHolder(s, "P1", [R(0)], 6040), 0);
    assert.equal(sightLoose(s, [R(0)], 6080), 1, "a hold change writes at once");
    assert.deepEqual(JSON.parse(String(kv.map.get(rollKey(R(0))))), { v: 1, by: "Alex", byId: "P1", next: 1, seen: 6080, hold: "", holdName: "" });
    assert.equal(sightLoose(s, [R(0), R(0)], 6100), 0);
    assert.equal(touchRoll(s, R(0), "P3", 6120), true, "our own access sets the holder");
    assert.equal(rollInfo(s, R(0))?.hold, "P3");
    assert.equal(touchRoll(s, R(0), "P3", 3000), true, "a clock that went back rewrites the stamp");
    assert.equal(touchRoll(s, "nothere0", "P3", 1), false);
});

test("holdName: sightings store the holder's name with hold, keep it for the same holder, clear it with hold", () => {
    const { s, kv } = storeWith([{ roll: R(0), frames: 1, seen: 0, hold: "" }, { roll: R(1), frames: 1, seen: 0, hold: "" }]);
    const stored = (/** @type {string} */ roll) => JSON.parse(String(kv.map.get(rollKey(roll)))).holdName;
    assert.equal(sightHolder(s, "P1", [R(0)], 100, "Alex"), 1);
    assert.deepEqual([rollInfo(s, R(0))?.hold, rollInfo(s, R(0))?.holdName, stored(R(0))], ["P1", "Alex", "Alex"], "written with the hold change");
    assert.equal(sightHolder(s, "P1", [R(0)], 140), 0, "same holder, name not given: the stored name stays, nothing written");
    assert.equal(rollInfo(s, R(0))?.holdName, "Alex");
    assert.equal(sightHolder(s, "P1", [R(0)], 180, "Alex"), 0, "same holder and name: the throttle still applies");
    assert.equal(sightHolder(s, "P1", [R(0)], 220, "AlexRenamed"), 1, "a renamed holder (same id) is rewritten at once");
    assert.equal(stored(R(0)), "AlexRenamed");
    assert.equal(touchRoll(s, R(0), "P2", 260), true, "a new holder without a name");
    assert.deepEqual([rollInfo(s, R(0))?.hold, rollInfo(s, R(0))?.holdName], ["P2", ""], "never the previous holder's name");
    assert.equal(touchRoll(s, R(0), "P2", 300, "Blake"), true, "the name arrives later: written");
    assert.equal(stored(R(0)), "Blake");
    assert.equal(sightHolder(s, "P2", [], 340, "Blake"), 1, "gone from Blake's inventory");
    assert.deepEqual([rollInfo(s, R(0))?.hold, rollInfo(s, R(0))?.holdName, stored(R(0))], ["", "", ""]);
    touchRoll(s, R(1), "P3", 400, "Casey");
    assert.equal(sightLoose(s, [R(1)], 440), 1);
    assert.deepEqual([rollInfo(s, R(1))?.hold, rollInfo(s, R(1))?.holdName, stored(R(1))], ["", "", ""], "a loose sighting clears the name");
    // a second load reads the names back
    touchRoll(s, R(1), "P3", 480, "Casey");
    const again = loadStore(memoryKV(kv.map), 500).store;
    assert.equal(rollInfo(again, R(1))?.holdName, "Casey");
});

test("holdNameOf: '' without a holder or a string; long names are cut to HOLD_NAME_MAX code points, so the record stays bounded", () => {
    assert.equal(HOLD_NAME_MAX, 32);
    assert.equal(holdNameOf("P1", "Alex"), "Alex");
    assert.equal(holdNameOf("", "Alex"), "", "no holder, no name");
    assert.equal(holdNameOf("P1", undefined), "");
    assert.equal(holdNameOf("P1", 7), "");
    assert.equal(holdNameOf("P1", "x".repeat(40)), "x".repeat(32));
    assert.equal(holdNameOf("P1", "😀".repeat(40)), "😀".repeat(32), "cut by code points, never inside a surrogate pair");
    const { s } = storeWith([{ roll: R(0), frames: 1, seen: 0, hold: "", by: "Я".repeat(16) }]);
    assert.equal(touchRoll(s, R(0), "-9223372036854775807", 10, "Я".repeat(500)), true, "a huge name never makes the record throw");
    assert.equal(rollInfo(s, R(0))?.holdName, "Я".repeat(32));
    const base = { by: "a", byId: "b", next: 0, seen: 0 };
    assert.deepEqual(decodeRollRecord(JSON.stringify({ v: 1, ...base, hold: "P1", holdName: 3 })), { ok: true, record: { ...base, hold: "P1", holdName: "" } },
        "a bad holdName is not a damaged record: it reads as unknown");
    assert.deepEqual(decodeRollRecord(JSON.stringify({ v: 1, ...base, hold: "P1" })), { ok: true, record: { ...base, hold: "P1", holdName: "" } },
        "a record without holdName reads");
    assert.deepEqual(decodeRollRecord(JSON.stringify({ v: 1, ...base, hold: "", holdName: "stale" })), { ok: true, record: { ...base, hold: "", holdName: "" } },
        "no holder, no name");
    assert.equal(JSON.parse(encodeRollRecord({ ...base, hold: "", holdName: "stale" })).holdName, "", "never written without a holder");
});

test("sightedRoll: a camera whose film holds frames, or an exposed film; nothing else", () => {
    const cam = (/** @type {any} */ film) => JSON.stringify({ v: 1, id: "camid000", mode: "plain", zoom: 1, film });
    assert.equal(sightedRoll("filmcam:camera", cam({ roll: "aaaaaaaa", n: 1, cap: 12 })), "aaaaaaaa");
    assert.equal(sightedRoll("filmcam:camera", cam({ roll: "aaaaaaaa", n: 0, cap: 12 })), null, "an unshot roll has nothing stored");
    assert.equal(sightedRoll("filmcam:camera", cam(null)), null);
    assert.equal(sightedRoll("filmcam:exposed_film", JSON.stringify({ v: 1, roll: "bbbbbbbb", fr: [0] })), "bbbbbbbb");
    assert.equal(sightedRoll("filmcam:exposed_film", "{oops"), null);
    assert.equal(sightedRoll("filmcam:exposed_film", JSON.stringify({ roll: "BAD" })), null);
    assert.equal(sightedRoll("filmcam:snapshot_bw", JSON.stringify({ roll: "bbbbbbbb" })), null);
    assert.equal(sightedRoll("filmcam:camera", undefined), null);
});

// ── /filmcam:prune ─────────────────────────────────────────────────────────────

test("/filmcam:prune dry run lists rolls unseen ≥ 4 h, offline holders included, never online-held or queued ones", () => {
    const now = 2_000_000;
    const { s, kv } = storeWith([
        { roll: R(0), frames: 3, seen: 0, hold: "" },
        { roll: R(1), frames: 2, seen: 10, hold: "offline", holdName: "Blake" },
        { roll: R(2), frames: 1, seen: 0, hold: "online", holdName: "Casey" },
        { roll: R(3), frames: 4, seen: 0, hold: "" },
        { roll: R(4), frames: 5, seen: now - ORPHAN_AGE + 1, hold: "" },
    ], now);
    const p = planPrune(s, { now, online: ["online"], queuedRolls: [R(3)] });
    assert.equal(p.ok && p.dryRun, true);
    assert.deepEqual(p.ok && p.rolls.map((r) => [r.roll, r.hold, r.holdName, r.frames]), [[R(0), "", "", 3], [R(1), "offline", "Blake", 2]],
        "'held by Blake (offline)': the name survives in the record (the API can't name an offline player)");
    assert.equal(p.ok && p.frames, 5);
    assert.equal(p.ok && p.rolls[0].unseenHours, Math.floor((now / TICKS_PER_HOUR) * 10) / 10);
    const d = prune(s, { now, online: ["online"], queuedRolls: [R(3)] });
    assert.equal(d.ok && d.dryRun, true);
    assert.equal(storedFrames(s), 15, "a dry run deletes nothing");
    assert.deepEqual(kv.sets, []);
});

test("/filmcam:prune <hours>: hours ≥ 0.25 delete rolls unseen that long (offline-held too); bad hours are refused", () => {
    const now = 100_000;
    const { s } = storeWith([
        { roll: R(0), frames: 3, seen: now - 18000, hold: "offline" },  // 0.25 h exactly
        { roll: R(1), frames: 2, seen: now - 17999, hold: "" },
        { roll: R(2), frames: 1, seen: 0, hold: "online" },
        { roll: R(3), frames: 4, seen: 0, hold: "" },
    ], now);
    for (const h of [0.2, -1, NaN, Infinity, /** @type {any} */ ("1")]) assert.deepEqual(planPrune(s, { now, hours: h }), { ok: false, reason: "hours" }, String(h));
    const r = prune(s, { now, hours: 0.25, online: ["online"], queuedRolls: [] });
    assert.equal(r.ok, true);
    assert.deepEqual(r.ok && r.rolls.map((x) => x.roll), [R(3), R(0)], "oldest first; the online holder's roll stays");
    assert.equal(r.ok && r.frames, 7);
    assert.deepEqual([...[R(0), R(1), R(2), R(3)].map((x) => !!rollInfo(s, x))], [false, true, true, false]);
});

// ── reads and status ───────────────────────────────────────────────────────────

test("blank frames, readFrame, rollStatus and storeStatus", () => {
    const now = 400_000;
    const { s, kv } = storeWith([
        { roll: R(0), frames: [0, 2], seen: 0, hold: "", by: "Alex", byId: "P1", next: 4 },
        { roll: R(1), frames: 12, seen: now, hold: "P2" },
    ], now);
    assert.deepEqual(blankIndices(s, R(0), [0, 1, 2, 3]), [1, 3]);
    assert.equal(hasFrame(s, R(0), 2), true);
    assert.equal(readFrame(s, R(0), 2), String(kv.map.get(frameKey(R(0), 2))));
    assert.equal(readFrame(s, R(0), 1), undefined);
    assert.deepEqual(rollStatus(s, R(0), [0, 1, 2, 3], now), { known: true, stored: 2, blank: [1, 3], seenAge: now, hold: "", holdName: "", by: "Alex", byId: "P1", next: 4 });
    assert.deepEqual(rollStatus(s, "gone0000", [0, 1], now), { known: false, stored: 0, blank: [0, 1], seenAge: null, hold: "", holdName: "", by: "", byId: "", next: 0 });
    assert.deepEqual(storeStatus(s, now), { frames: 14, max: 192, shareMax: 96, rolls: 2, unseen: 1, bytes: 14 * 26650, budgetBytes: 14 * 26650, bytesMax: 192 * 26650 });
});

// ── v0.2: multi-part frame records and the byte budget ─────────────────────────

/** A real v0.2 record: a 160×120 frame of noise (the R1 worst case: 4 parts) or of a few colours (1 part). */
function v02Record(kind = "noise", seed = 1) {
    let a = seed >>> 0;
    const rnd = () => { a = (Math.imul(a ^ (a >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0; return a; };
    const words = Uint32Array.from({ length: 19200 }, (_, i) => (kind === "noise" ? rnd() : (i % 160 < 80 ? 0x80aa1234 : 0x91bb0000)));
    const header = { v: 1, w: 160, h: 120, pal: 1, mode: "plain", zoom: 1, by: "Алёна", byId: "P1", tick: 7, top: [], mobs: [], who: [] };
    return { rec: encodeStoreFrame(header, words), words };
}
const F36 = (key, value) => utf8Bytes(key) + utf8Bytes(value) + 2;

test("v0.2 constants: a byte budget of v0.1's worst-case store (192 W1 frames), half of it per photographer; a queued shot reserves one v0.1 frame", () => {
    assert.equal(FILM_STORE_BYTES_MAX, 192 * 26650);
    assert.equal(FILM_SHARE_BYTES_MAX, 96 * 26650);
    assert.equal(FRAME_RESERVE_BYTES, 26650);
    assert.equal(PRUNE_TARGET_FREE_BYTES, 12 * 26650);
    assert.equal(PART_BYTES_EST, STORE_FRAME_MAX + 32);
});

test("commit of a multi-part record: parts 1…3 first, part 0, then the roll record; each part ≤ 27,000 B; readFrame joins them back exactly; the exact bytes are kept", () => {
    const { s, kv } = storeWith([]);
    const { rec, words } = v02Record("noise");
    const parts = storeRecordParts(rec);
    assert.equal(parts.length, 4);
    const r = commitStoreFrame(s, { roll: "aaaaaaaa", itemN: 0, frame: rec, by: "Alex", byId: "P1", playerId: "P1", now: 5 });
    assert.deepEqual(r, { ok: true, i: 0, next: 1 });
    assert.deepEqual(kv.sets, [partKey("aaaaaaaa", 0, 3), partKey("aaaaaaaa", 0, 2), partKey("aaaaaaaa", 0, 1), frameKey("aaaaaaaa", 0), rollKey("aaaaaaaa")]);
    for (let k = 0; k < 4; k++) {
        const v = kv.map.get(k ? partKey("aaaaaaaa", 0, k) : frameKey("aaaaaaaa", 0));
        assert.equal(v, parts[k]);
        assert.ok(utf8Bytes(v) <= STORE_FRAME_MAX);
    }
    const back = readFrame(s, "aaaaaaaa", 0);
    assert.equal(back, rec);
    assert.deepEqual(decodeStoreFrame(back).words, words);
    const e = rollInfo(s, "aaaaaaaa");
    assert.equal(e.parts.get(0), 4);
    const exact = parts.reduce((n, p, k) => n + F36(k ? partKey("aaaaaaaa", 0, k) : frameKey("aaaaaaaa", 0), p), 0);
    assert.equal(e.bytes.get(0), exact);
    assert.equal(frameBytes(e, 0), exact);
    assert.equal(storedBytes(s), exact);
    assert.equal(storeStatus(s, 5).budgetBytes, exact);
    assert.equal(storeStatus(s, 5).bytes, 26650, "the page's v0.1 estimate stays as it was");
    // a one-part v0.2 record: one key, like v0.1
    const small = v02Record("flat").rec;
    kv.sets.length = 0;
    commitStoreFrame(s, { roll: "aaaaaaaa", itemN: 1, frame: small, by: "Alex", byId: "P1", playerId: "P1", now: 6 });
    assert.deepEqual(kv.sets, [frameKey("aaaaaaaa", 1), rollKey("aaaaaaaa")]);
    assert.equal(readFrame(s, "aaaaaaaa", 1), small);
    assert.equal(e.parts.has(1), false);
});

test("frameParts / the commit refuse a record whose parts don't match the count it declares (nothing written)", () => {
    const { s, kv } = storeWith([]);
    const { rec } = v02Record("noise");
    assert.throws(() => frameParts(rec.replace('"n":4', '"n":3')), RangeError);
    assert.throws(() => frameParts("x".repeat(27001)), RangeError, "over one property without n");
    assert.throws(() => frameParts(undefined), RangeError);
    assert.deepEqual(frameParts(FRAME), [FRAME]);
    const base = { roll: "bbbbbbbb", itemN: 0, by: "A", byId: "P1", playerId: "P1", now: 1 };
    assert.throws(() => commitStoreFrame(s, { ...base, frame: rec.replace('"n":4', '"n":2') }), RangeError);
    assert.deepEqual(kv.sets, []);
    assert.equal(rollInfo(s, "bbbbbbbb"), undefined);
});

test("load: part keys join their frame (the part count), part keys without their part 0 are deleted; no value is read", () => {
    const kv = loggingKV();
    const { rec } = v02Record("noise");
    const parts = storeRecordParts(rec);
    parts.forEach((p, k) => kv.map.set(k ? partKey("cccccccc", 2, k) : frameKey("cccccccc", 2), p));
    kv.map.set(rollKey("cccccccc"), encodeRollRecord({ by: "Alex", byId: "P1", next: 3, seen: 9, hold: "" }));
    kv.map.set(partKey("cccccccc", 5, 1), "stale"); // its part 0 is gone (a crash between deletes)
    kv.map.set(partKey("dddddddd", 0, 1), "stale"); // a roll with no frames at all
    const res = loadStore(kv, 100);
    assert.deepEqual(kv.gets, [rollKey("cccccccc")]);
    assert.deepEqual(res.orphanParts.sort(), [partKey("cccccccc", 5, 1), partKey("dddddddd", 0, 1)].sort());
    assert.equal(kv.map.has(partKey("cccccccc", 5, 1)), false);
    assert.equal(kv.map.has(partKey("dddddddd", 0, 1)), false);
    assert.equal(rollInfo(res.store, "dddddddd"), undefined);
    const e = rollInfo(res.store, "cccccccc");
    assert.deepEqual([...e.frames], [2]);
    assert.equal(e.parts.get(2), 4);
    assert.equal(e.bytes.size, 0, "sizes unknown after a load");
    assert.equal(frameBytes(e, 2), 4 * PART_BYTES_EST, "estimated per part");
    assert.equal(readFrame(res.store, "cccccccc", 2), rec, "readFrame joins the parts");
});

test("delete: every part goes with its frame — those the index knows and those part 0 declares; the roll record stays until deleteRoll", () => {
    const { s, kv } = storeWith([]);
    const { rec } = v02Record("noise");
    commitStoreFrame(s, { roll: "eeeeeeee", itemN: 0, frame: rec, by: "A", byId: "P1", playerId: "P1", now: 1 });
    commitStoreFrame(s, { roll: "eeeeeeee", itemN: 1, frame: v02Record("noise", 2).rec, by: "A", byId: "P1", playerId: "P1", now: 1 });
    // an index that forgot frame 1's parts (an entry made elsewhere): part 0's n still names them
    rollInfo(s, "eeeeeeee").parts.delete(1);
    kv.sets.length = 0;
    assert.equal(deleteFrames(s, "eeeeeeee", [0]), 1);
    assert.deepEqual(kv.sets, [`-${frameKey("eeeeeeee", 0)}`, `-${partKey("eeeeeeee", 0, 1)}`, `-${partKey("eeeeeeee", 0, 2)}`, `-${partKey("eeeeeeee", 0, 3)}`]);
    assert.equal(deleteRoll(s, "eeeeeeee"), 1);
    assert.deepEqual([...kv.map.keys()].filter((k) => k.includes("eeeeeeee")), [], "no key of the roll is left");
    assert.equal(storedBytes(s), 0);
});

test("a frame index reused by a smaller record (a crash before the roll record): the stale parts are deleted, the bytes replaced", () => {
    const { s, kv } = storeWith([]);
    commitStoreFrame(s, { roll: "ffffffff", itemN: 0, frame: v02Record("noise").rec, by: "A", byId: "P1", playerId: "P1", now: 1 });
    // the camera's n still says 0 (the crash), roll.next says 1: next = max(n, roll.next) = 1 → simulate the reuse
    const e = rollInfo(s, "ffffffff");
    e.next = 0;
    const small = v02Record("flat").rec;
    kv.sets.length = 0;
    const r = commitStoreFrame(s, { roll: "ffffffff", itemN: 0, frame: small, by: "A", byId: "P1", playerId: "P1", now: 2 });
    assert.deepEqual(r, { ok: true, i: 0, next: 1 });
    assert.deepEqual(kv.sets.slice(0, 4), [`-${partKey("ffffffff", 0, 1)}`, `-${partKey("ffffffff", 0, 2)}`, `-${partKey("ffffffff", 0, 3)}`, frameKey("ffffffff", 0)]);
    assert.equal(readFrame(s, "ffffffff", 0), small);
    assert.equal(e.parts.has(0), false);
    assert.equal(storedBytes(s), F36(frameKey("ffffffff", 0), small));
});

test("readFrame with a later part missing: the record up to the gap — decodeStoreFrame refuses it as damaged, never a throw", () => {
    const { s, kv } = storeWith([]);
    commitStoreFrame(s, { roll: "gggggggg", itemN: 0, frame: v02Record("noise").rec, by: "A", byId: "P1", playerId: "P1", now: 1 });
    kv.map.delete(partKey("gggggggg", 0, 2));
    const raw = readFrame(s, "gggggggg", 0);
    assert.equal(storeRecordParts(raw).length, 2, "parts 0 and 1");
    const d = decodeStoreFrame(raw);
    assert.equal(d.ok, false);
    assert.match(d.reason, /2 of 4 parts/);
});

test("the byte budget: under the frame caps, a store whose bytes would pass FILM_STORE_BYTES_MAX refuses 'store', a photographer past FILM_SHARE_BYTES_MAX 'share'", () => {
    const { s } = storeWith([]);
    // 49 four-part noise frames ≈ 4.97 MB under four photographers — far under 192 frames
    let n = 0;
    for (let k = 0; storedBytes(s) + FRAME_RESERVE_BYTES <= FILM_STORE_BYTES_MAX; k++) {
        const roll = R(100 + Math.floor(k / 12)); // a roll's photographer is its first commit's: one per roll, four in turn
        const big = storedBytes(s) + 105000 <= FILM_STORE_BYTES_MAX; // four-part noise frames, then small ones to the brim
        const r = commitStoreFrame(s, { roll, itemN: k % 12, frame: v02Record(big ? "noise" : "flat", k + 1).rec, by: "A", byId: `P${Math.floor(k / 12) % 4}`, playerId: "x", now: 1 });
        assert.equal(r.ok, true, `frame ${k}: ${JSON.stringify(r)}`);
        n++;
    }
    assert.ok(n >= 40 && storedFrames(s) < 100, `${n} frames, ${storedBytes(s)} B`);
    assert.deepEqual(roomCheck(s, { byId: "P9" }), { ok: false, reason: "store" }, "one more reserved v0.1 frame doesn't fit");
    assert.deepEqual(roomCheck(s, { byId: "P9", addBytes: 1000 }), { ok: true }, "a small record still fits");
    // the commit with the real size: a four-part record is refused, nothing written
    const before = storedBytes(s);
    const big = commitStoreFrame(s, { roll: "hhhhhhhh", itemN: 0, frame: v02Record("noise", 999).rec, by: "B", byId: "P9", playerId: "x", now: 2 });
    assert.deepEqual(big, { ok: false, reason: "store" });
    assert.equal(storedBytes(s), before);
    assert.equal(rollInfo(s, "hhhhhhhh"), undefined);
    // the share: one photographer at half the budget
    const t = storeWith([]).s;
    for (let k = 0; shareBytes(t, "P1") + FRAME_RESERVE_BYTES <= FILM_SHARE_BYTES_MAX; k++) {
        const big = shareBytes(t, "P1") + 105000 <= FILM_SHARE_BYTES_MAX;
        const r = commitStoreFrame(t, { roll: R(200 + Math.floor(k / 12)), itemN: k % 12, frame: v02Record(big ? "noise" : "flat", k + 50).rec, by: "A", byId: "P1", playerId: "x", now: 1 });
        assert.equal(r.ok, true, `share frame ${k}: ${JSON.stringify(r)}`);
    }
    assert.ok(shareOf(t, "P1") < FILM_SHARE_MAX, "the frame share has room");
    assert.deepEqual(roomCheck(t, { byId: "P1" }), { ok: false, reason: "share" });
    assert.deepEqual(roomCheck(t, { byId: "P2" }), { ok: true }, "another photographer has room");
});

test("the byte budget after a load: estimates first (no value read); only a check the estimates would fail reads the real sizes (measureBytes), once", () => {
    const kv = loggingKV();
    // 60 one-part frames of 2 KB and 10 four-part frames: estimated 60·26,650 + 40·27,032 ≈ 2.68 MB, real ≈ 1.17 MB
    const small = v02Record("flat").rec;
    for (let k = 0; k < 60; k++) kv.map.set(frameKey(R(300 + Math.floor(k / 12)), k % 12), small);
    for (let k = 0; k < 10; k++) {
        const roll = R(400 + Math.floor(k / 12)), i = k % 12;
        storeRecordParts(v02Record("noise", k + 7).rec).forEach((p, j) => kv.map.set(j ? partKey(roll, i, j) : frameKey(roll, i), p));
    }
    const { store: s } = loadStore(kv, 10);
    kv.gets.length = 0;
    const est = storedBytes(s);
    assert.equal(est, 60 * 26650 + 10 * 4 * PART_BYTES_EST);
    assert.deepEqual(roomCheck(s, { byId: "", add: 1 }), { ok: true });
    assert.deepEqual(kv.gets, [], "the estimates fit: nothing read");
    // a check the estimates fail: the sizes are measured (values read once) and it passes
    const addBytes = FILM_STORE_BYTES_MAX - est + 1;
    assert.deepEqual(roomCheck(s, { byId: "", addBytes }), { ok: true });
    assert.ok(kv.gets.length >= 70, `${kv.gets.length} values read`);
    const real = storedBytes(s);
    assert.ok(real < est / 2, `real ${real} vs estimated ${est}`);
    let exact = 0;
    for (const [k, v] of kv.map) if (k.startsWith(FRAME_KEY_PREFIX)) exact += F36(k, v);
    assert.equal(real, exact, "measured: every property of every frame, its parts too (F36)");
    kv.gets.length = 0;
    assert.equal(measureBytes(s), 0, "nothing left to measure");
    assert.deepEqual(roomCheck(s, { byId: "", addBytes }), { ok: true });
    assert.deepEqual(kv.gets, []);
});

test("the byte budget after a load, the share: a photographer whose estimates pass the share is measured (only their rolls) before a refusal", () => {
    const kv = loggingKV();
    // P1: 60 two-part records of 27,010 B — estimated 2 parts × 27,032 each (3.24 MB, over the 2.56 MB share), really
    // 27,063 B each (1.62 MB); P2: one small frame
    const two = storeRecordJson("{}", "R1:" + "A".repeat(27010 - 28 - 3)); // {"v":1,"n":2,"h":{},"px":"…"}: 28 B around the payload
    assert.equal(utf8Bytes(two), 27010);
    assert.equal(storeRecordParts(two).length, 2);
    for (let k = 0; k < 60; k++) {
        const roll = R(600 + Math.floor(k / 12)), i = k % 12;
        storeRecordParts(two).forEach((p, j) => kv.map.set(j ? partKey(roll, i, j) : frameKey(roll, i), p));
        if (i === 0) kv.map.set(rollKey(roll), encodeRollRecord({ by: "Alex", byId: "P1", next: 12, seen: 1, hold: "" }));
    }
    kv.map.set(frameKey("zzzzzzzz", 0), v02Record("flat").rec);
    kv.map.set(rollKey("zzzzzzzz"), encodeRollRecord({ by: "Bea", byId: "P2", next: 1, seen: 1, hold: "" }));
    const { store: s } = loadStore(kv, 10);
    assert.equal(shareBytes(s, "P1"), 60 * 2 * PART_BYTES_EST);
    assert.ok(shareBytes(s, "P1") > FILM_SHARE_BYTES_MAX && storedBytes(s) + FRAME_RESERVE_BYTES <= FILM_STORE_BYTES_MAX);
    kv.gets.length = 0;
    assert.deepEqual(roomCheck(s, { byId: "P1" }), { ok: true }, "the real sizes fit the share");
    assert.equal(kv.gets.length, 120, "P1's 60 frames read, two parts each");
    assert.ok(kv.gets.every((k) => !k.includes("zzzzzzzz")), "nobody else's");
    let exact = 0;
    for (const [k, v] of kv.map) if (k.startsWith(FRAME_KEY_PREFIX) && !k.includes("zzzzzzzz")) exact += F36(k, v);
    assert.equal(shareBytes(s, "P1"), exact, "every part counted (F36)");
    assert.ok(exact < 0.52 * 60 * 2 * PART_BYTES_EST);
    assert.equal(frameBytes(rollInfo(s, "zzzzzzzz"), 0), FRAME_BYTES_EST, "P2's frame is still an estimate");
});

test("the byte budget counts queued captures (FRAME_RESERVE_BYTES each) and, at the commit, the record's real bytes — a small record fits where a reserve would not, a four-part one is refused where a reserve would fit", () => {
    const { s } = storeWith([]);
    commitStoreFrame(s, { roll: "kkkkkkkk", itemN: 0, frame: v02Record("flat").rec, by: "A", byId: "P1", playerId: "x", now: 1 });
    const e = rollInfo(s, "kkkkkkkk");
    // the world: room for exactly one more reserved frame
    e.bytes.set(0, FILM_STORE_BYTES_MAX - FRAME_RESERVE_BYTES - 100);
    assert.deepEqual(roomCheck(s, { byId: "P2" }), { ok: true });
    assert.deepEqual(roomCheck(s, { byId: "P2", reserved: 1 }), { ok: false, reason: "store" }, "a queued capture holds its bytes");
    // the share: the same for the photographer's own queue
    e.bytes.set(0, FILM_SHARE_BYTES_MAX - FRAME_RESERVE_BYTES - 100);
    assert.deepEqual(roomCheck(s, { byId: "P1" }), { ok: true });
    assert.deepEqual(roomCheck(s, { byId: "P1", reservedShare: 1 }), { ok: false, reason: "share" });
    assert.deepEqual(roomCheck(s, { byId: "P2", reservedShare: 1 }), { ok: true }, "another photographer's share is their own");
    // the commit: 10,000 B free in the world — a reserve would not fit, the small record does
    const small = v02Record("flat", 3).rec;
    assert.ok(F36(frameKey("mmmmmmmm", 0), small) < 10000);
    e.bytes.set(0, FILM_STORE_BYTES_MAX - 10000);
    assert.deepEqual(roomCheck(s, { byId: "P2" }), { ok: false, reason: "store" });
    assert.deepEqual(commitStoreFrame(s, { roll: "mmmmmmmm", itemN: 0, frame: small, by: "B", byId: "P2", playerId: "x", now: 2 }), { ok: true, i: 0, next: 1 });
    deleteRoll(s, "mmmmmmmm");
    // 50,000 B free: a reserve fits, a four-part record (≈ 104 KB) does not — refused, nothing written
    e.bytes.set(0, FILM_STORE_BYTES_MAX - 50000);
    assert.deepEqual(roomCheck(s, { byId: "P2" }), { ok: true });
    assert.deepEqual(commitStoreFrame(s, { roll: "nnnnnnnn", itemN: 0, frame: v02Record("noise", 5).rec, by: "B", byId: "P2", playerId: "x", now: 3 }), { ok: false, reason: "store" });
    assert.equal(rollInfo(s, "nnnnnnnn"), undefined);
    // the others' reservations count at the commit too
    e.bytes.set(0, FILM_STORE_BYTES_MAX - FRAME_RESERVE_BYTES - 10000);
    assert.deepEqual(commitStoreFrame(s, { roll: "mmmmmmmm", itemN: 0, frame: small, by: "B", byId: "P2", playerId: "x", now: 4, reservedOthers: 1 }), { ok: true, i: 0, next: 1 });
    assert.deepEqual(commitStoreFrame(s, { roll: "mmmmmmmm", itemN: 1, frame: small, by: "B", byId: "P2", playerId: "x", now: 4, reservedOthers: 2 }), { ok: false, reason: "store" });
});

test("a record of more than STORE_PARTS_MAX parts is refused even when it declares them; a frame whose part 0 was damaged still loses every part the index knows", () => {
    const five = `{"v":1,"n":5,"h":{},"px":"R1:${"A".repeat(4 * STORE_FRAME_MAX)}"}`;
    assert.equal(storeRecordParts(five).length, 5);
    assert.throws(() => frameParts(five), /5 parts, more than 4/);
    const { s, kv } = storeWith([]);
    assert.throws(() => commitStoreFrame(s, { roll: "qqqqqqqq", itemN: 0, frame: five, by: "A", byId: "P1", playerId: "x", now: 1 }), RangeError);
    assert.deepEqual(kv.sets, []);
    commitStoreFrame(s, { roll: "qqqqqqqq", itemN: 0, frame: v02Record("noise").rec, by: "A", byId: "P1", playerId: "x", now: 1 });
    kv.map.set(frameKey("qqqqqqqq", 0), "garbage"); // part 0 no longer declares its parts
    assert.equal(deleteFrames(s, "qqqqqqqq", [0]), 1);
    assert.deepEqual([...kv.map.keys()].filter((k) => k.startsWith(FRAME_KEY_PREFIX)), [], "parts 1…3 went with it");
});

test("the automatic prune frees bytes too: one orphan roll of small frames isn't enough when bytes bind, the next one goes as well", () => {
    const { s } = storeWith([]);
    const now = 1_000_000;
    // two old orphan rolls (12 small frames each), then big frames until the bytes are nearly full
    for (const [roll, seed] of [["oooooooo", 1], ["pppppppp", 2]]) {
        for (let i = 0; i < 12; i++) commitStoreFrame(s, { roll, itemN: i, frame: v02Record("flat", seed).rec, by: "Gone", byId: `G${seed}`, playerId: "", now: 0 });
        Object.assign(rollInfo(s, roll), { hold: "", seen: now - ORPHAN_AGE - 10 - seed });
    }
    for (let k = 0; storedBytes(s) + 110000 <= FILM_STORE_BYTES_MAX; k++) {
        commitStoreFrame(s, { roll: R(500 + Math.floor(k / 12)), itemN: k % 12, frame: v02Record("noise", k + 1).rec, by: "A", byId: `P${Math.floor(k / 12) % 4}`, playerId: "x", now });
    }
    assert.ok(storedFrames(s) < FILM_STORE_MAX - 12, "the frames have room");
    const plan = planAutoPrune(s, { now });
    assert.deepEqual(plan.map((p) => p.roll), ["pppppppp", "oooooooo"], "oldest first, both: small frames free few bytes");
    // a shot whose bytes don't fit: the world refusal runs the prune, which deletes both orphans
    const r = ensureRoom(s, { byId: "P1", now, addBytes: 110000 });
    assert.deepEqual(r.pruned.map((p) => p.roll), ["pppppppp", "oooooooo"]);
    assert.equal(rollInfo(s, "oooooooo"), undefined);
    assert.equal(rollInfo(s, "pppppppp"), undefined);
});

test("load: a frame's part count is its highest part key + 1, whatever order the world lists the ids in", () => {
    const { rec } = v02Record("noise");
    const parts = storeRecordParts(rec);
    assert.equal(parts.length, 4);
    for (const order of [[3, 1, 2, 0], [2, 0, 3, 1], [0, 3, 2, 1]]) {
        const kv = loggingKV();
        for (const k of order) kv.map.set(k ? partKey("eeeeeeee", 0, k) : frameKey("eeeeeeee", 0), parts[k]);
        kv.map.set(rollKey("eeeeeeee"), encodeRollRecord({ by: "Alex", byId: "P1", next: 1, seen: 9, hold: "" }));
        const res = loadStore(kv, 100);
        const e = rollInfo(res.store, "eeeeeeee");
        assert.equal(e.parts.get(0), 4, `ids in the order ${order}`);
        assert.equal(storedBytes(res.store), 4 * PART_BYTES_EST, "the estimate counts every part");
        assert.deepEqual(res.orphanParts, []);
        assert.equal(readFrame(res.store, "eeeeeeee", 0), rec);
    }
});

test("the automatic prune's byte target counts the queued captures: bytes that are free only without their reserve are not free", () => {
    const { s } = storeWith([]);
    const now = 1_000_000;
    for (let i = 0; i < 12; i++) commitStoreFrame(s, { roll: "oooooooo", itemN: i, frame: v02Record("flat", 1).rec, by: "Gone", byId: "G1", playerId: "", now: 0 });
    Object.assign(rollInfo(s, "oooooooo"), { hold: "", seen: now - ORPHAN_AGE - 10 });
    // big frames until a little more than the target is free
    for (let k = 0; storedBytes(s) + 110000 + PRUNE_TARGET_FREE_BYTES <= FILM_STORE_BYTES_MAX; k++) {
        commitStoreFrame(s, { roll: R(600 + Math.floor(k / 12)), itemN: k % 12, frame: v02Record("noise", k + 1).rec, by: "A", byId: `P${Math.floor(k / 12) % 4}`, playerId: "x", now });
    }
    const free = FILM_STORE_BYTES_MAX - storedBytes(s);
    assert.ok(free >= PRUNE_TARGET_FREE_BYTES, "without queued captures the byte target is met");
    assert.deepEqual(planAutoPrune(s, { now }), [], "…so nothing is pruned");
    const reserved = Math.floor((free - PRUNE_TARGET_FREE_BYTES) / FRAME_RESERVE_BYTES) + 1;
    assert.ok(FILM_STORE_MAX - storedFrames(s) - reserved >= PRUNE_TARGET_FREE, "the frames stay free either way: only the bytes bind");
    assert.deepEqual(planAutoPrune(s, { now, reserved }).map((p) => p.roll), ["oooooooo"], `${reserved} queued captures take the free bytes below the target`);
});

// ── a roll record this version cannot read (v0.2 fix round: 'never destroy what this version cannot read') ────
/** A newer version's roll record: "v":2 (a v1 record keeps "v":1 — older versions already drop unknown v1 fields). */
const NEWER = JSON.stringify({ v: 2, by: "Ann", byId: "-42", next: 7, seen: 5000, hold: "-42", holdName: "Ann", album: ["x"] });

test("a roll record this version cannot read (a newer version's \"v\":2) is never written or deleted: at load, by a commit to its roll, by sightings, by a development and by the emptied film's deleteRoll — and it survives a reload byte for byte", () => {
    const kv = loggingKV();
    kv.map.set(rollKey("newer001"), NEWER);
    for (const i of [0, 3]) kv.map.set(frameKey("newer001", i), `{"v":1,"px":"W1:n${i}"}`);
    kv.map.set(rollKey("newer002"), NEWER); // no frame keys under it (a newer version may keep them elsewhere)
    kv.map.set(rollKey("plain001"), encodeRollRecord({ by: "Bob", byId: "P2", next: 1, seen: 10, hold: "", holdName: "" }));
    kv.map.set(frameKey("plain001", 0), "x");
    const res = loadStore(kv, 9000);
    assert.deepEqual(res.damaged, ["newer001", "newer002"], "named at load (engine/ctx.js logs them)");
    assert.deepEqual([res.created, res.deleted, res.raised], [[], [], []], "neither recreated nor deleted, a record without frames too");
    assert.deepEqual(kv.sets, [], "the load writes nothing");
    const s = res.store;
    const e = /** @type {any} */ (rollInfo(s, "newer001"));
    assert.deepEqual({ opaque: e.opaque, by: e.by, byId: e.byId, next: e.next, seen: e.seen, hold: e.hold, frames: [...e.frames].sort() },
        { opaque: true, by: "", byId: "", next: 4, seen: 9000, hold: "", frames: [0, 3] }, "the index knows its frames; nothing it can't read is guessed");
    assert.equal(rollInfo(s, "newer002")?.opaque, true, "kept in the index too: a later commit must not write it");
    // its frames: counted in the world's caps (they take room), in no photographer's share (the byId is unreadable)
    assert.equal(storedFrames(s), 3);
    assert.equal(storedBytes(s), 3 * FRAME_BYTES_EST);
    assert.equal(shareOf(s, "-42"), 0);
    assert.equal(readFrame(s, "newer001", 3), '{"v":1,"px":"W1:n3"}', "its frames read like any other");
    // sightings: the index learns, the record is not written
    assert.equal(sightHolder(s, "P9", ["newer001", "newer002"], 9000 + SEEN_WRITE_TICKS + 1, "Kid"), 0, "no write counted");
    assert.deepEqual([e.hold, e.holdName], ["P9", "Kid"], "held, in memory");
    assert.equal(sightHolder(s, "P9", [], 9000 + 2 * SEEN_WRITE_TICKS), 0, "gone from the inventory: no write either");
    assert.equal(touchRoll(s, "newer001", "P9", 9000 + 3 * SEEN_WRITE_TICKS, "Kid"), false);
    assert.equal(sightLoose(s, ["newer001"], 9000 + 4 * SEEN_WRITE_TICKS), 0);
    // a frame shot onto it in this version is stored under it — the record stays the newer version's
    const c = commitStoreFrame(s, { roll: "newer001", itemN: 4, frame: '{"v":1,"px":"R1:z"}', by: "Kid", byId: "P9", playerId: "P9", playerName: "Kid", now: 50000 });
    assert.deepEqual(c, { ok: true, i: 4, next: 5 });
    assert.equal(kv.map.get(frameKey("newer001", 4)), '{"v":1,"px":"R1:z"}');
    // a development deletes the developed frames' records; the emptied film's deleteRoll keeps the record and the entry
    assert.equal(deleteFrames(s, "newer001", [0]), 1);
    assert.equal(deleteRoll(s, "newer001"), 2, "the frames go");
    assert.equal(rollInfo(s, "newer001")?.opaque, true, "the entry stays: a camera of the roll may shoot on");
    assert.deepEqual([...kv.map.keys()].filter((k) => k.startsWith(`${FRAME_KEY_PREFIX}newer001`)), []);
    assert.equal(kv.map.get(rollKey("newer001")), NEWER, "byte for byte");
    assert.equal(kv.map.get(rollKey("newer002")), NEWER);
    assert.ok(!kv.sets.some((k) => k.endsWith(rollKey("newer001")) || k.endsWith(rollKey("newer002"))), JSON.stringify(kv.sets));
    // the persistence round trip: what this session wrote, loaded again — the records untouched, the frame shot here indexed
    commitStoreFrame(s, { roll: "newer002", itemN: 0, frame: '{"v":1,"px":"R1:y"}', by: "Kid", byId: "P9", playerId: "P9", playerName: "Kid", now: 50001 });
    const again = loggingKV(kv.map);
    const res2 = loadStore(again, 60000);
    assert.deepEqual(res2.damaged, ["newer001", "newer002"]);
    assert.deepEqual(again.sets, [], "a second load writes nothing either");
    assert.equal(again.map.get(rollKey("newer001")), NEWER);
    assert.equal(again.map.get(rollKey("newer002")), NEWER);
    assert.deepEqual([...(rollInfo(res2.store, "newer002")?.frames ?? [])], [0], "the frame shot in this version is found under it");
    assert.deepEqual(decodeRollRecord(again.map.get(rollKey("plain001"))).ok, true, "a readable roll beside it is untouched");
});

test("a roll whose record this version cannot read is never pruned — not automatically at the cap, not by /filmcam:prune (not even listed), not counted as unseen on the status page — while readable rolls just as old are", () => {
    const now = 10 * ORPHAN_AGE;
    const kv = loggingKV();
    // the cap is full: the opaque roll holds most of the frames, a readable orphan roll the rest
    for (let i = 0; i < FILM_STORE_MAX - 12; i++) kv.map.set(frameKey("newer001", i), "x");
    kv.map.set(rollKey("newer001"), NEWER);
    for (let i = 0; i < 12; i++) kv.map.set(frameKey("old00001", i), "x");
    kv.map.set(rollKey("old00001"), encodeRollRecord({ by: "Bob", byId: "P2", next: 12, seen: 0, hold: "", holdName: "" }));
    const s = loadStore(kv, 0).store; // both 'seen' at 0 (the opaque one: at load)
    assert.equal(storedFrames(s), FILM_STORE_MAX);
    assert.deepEqual(planAutoPrune(s, { now }).map((p) => p.roll), ["old00001"], "only the readable roll");
    const dry = planPrune(s, { now });
    assert.ok(dry.ok && dry.rolls.map((r) => r.roll).join() === "old00001", JSON.stringify(dry));
    const real = prune(s, { now, hours: PRUNE_MIN_HOURS });
    assert.ok(real.ok && real.rolls.map((r) => r.roll).join() === "old00001");
    assert.equal(kv.map.get(rollKey("newer001")), NEWER);
    assert.equal(rollInfo(s, "newer001")?.frames.size, FILM_STORE_MAX - 12, "its frames stay");
    assert.equal(storeStatus(s, now).unseen, 0, "the status page counts only the rolls a prune could take");
    // ensureRoom at the cap: nothing it may prune is left, so the shutter is refused (the store is full) — never the opaque roll
    for (let i = 0; i < 12; i++) kv.map.set(frameKey("old00002", i), "x");
    const s2 = loadStore(memoryKV(kv.map), now).store;
    const r = ensureRoom(s2, { byId: "P1", now: now + ORPHAN_AGE });
    assert.ok(r.ok === false || r.pruned.every((p) => p.roll !== "newer001"), JSON.stringify(r));
    assert.equal(kv.map.get(rollKey("newer001")), NEWER);
});

test("a roll record this version cannot read: its multi-part frame keeps the part count the keys show — estimated by its parts in the byte budget, and deleted with every part — while the record stays", () => {
    const kv = loggingKV();
    const { rec } = v02Record("noise");
    const parts = storeRecordParts(rec);
    assert.equal(parts.length, 4);
    kv.map.set(rollKey("newer003"), NEWER);
    for (let k = 1; k < parts.length; k++) kv.map.set(partKey("newer003", 0, k), parts[k]);
    kv.map.set(frameKey("newer003", 0), parts[0]);
    const s = loadStore(kv, 100).store;
    const e = /** @type {any} */ (rollInfo(s, "newer003"));
    assert.equal(e.opaque, true);
    assert.equal(e.parts.get(0), 4, "the part keys found at load");
    assert.equal(frameBytes(e, 0), 4 * PART_BYTES_EST, "estimated as four parts, not as one v0.1 frame");
    assert.equal(storedBytes(s), 4 * PART_BYTES_EST);
    assert.equal(readFrame(s, "newer003", 0), rec, "read back whole");
    assert.equal(deleteRoll(s, "newer003"), 1);
    assert.deepEqual([...kv.map.keys()].filter((k) => k.startsWith(`${FRAME_KEY_PREFIX}newer003|`)), [], "every part deleted");
    assert.equal(kv.map.get(rollKey("newer003")), NEWER, "the record stays");
});
