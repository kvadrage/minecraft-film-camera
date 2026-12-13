// engine/kv.js — the KV adapter over world dynamic properties that core/film_store.js and core/frames.js run on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { worldKV, fakeWorld } from "../../src/behavior_pack/scripts/engine/kv.js";
import { PROPERTY_MAX, encodeStoreFrame } from "../../src/behavior_pack/scripts/core/codec.js";
import { loadStore, commitStoreFrame, frameKey, rollKey, storedFrames, deleteRoll } from "../../src/behavior_pack/scripts/core/film_store.js";
import { loadFrames, frameCount } from "../../src/behavior_pack/scripts/core/frames.js";

/** A world that records every call (to prove the adapter's exact engine calls). */
function recordingWorld() {
    const inner = fakeWorld();
    const calls = [];
    return {
        calls, inner,
        getDynamicProperty: (k) => (calls.push(["get", k]), inner.getDynamicProperty(k)),
        setDynamicProperty: (k, v) => (calls.push(["set", k, v]), inner.setDynamicProperty(k, v)),
        getDynamicPropertyIds: () => (calls.push(["ids"]), inner.getDynamicPropertyIds()),
        getDynamicPropertyTotalByteCount: () => (calls.push(["total"]), inner.getDynamicPropertyTotalByteCount()),
    };
}

test("get / set / ids / delete map one to one onto the world's dynamic-property calls; undefined deletes", () => {
    const w = recordingWorld();
    const kv = worldKV(w);
    kv.set("filmcam:roll|abcdefgh", "{}");
    assert.equal(kv.get("filmcam:roll|abcdefgh"), "{}");
    assert.deepEqual(kv.ids(), ["filmcam:roll|abcdefgh"]);
    kv.set("filmcam:roll|abcdefgh", undefined);
    assert.equal(kv.get("filmcam:roll|abcdefgh"), undefined);
    assert.deepEqual(kv.ids(), []);
    assert.deepEqual(w.calls, [
        ["set", "filmcam:roll|abcdefgh", "{}"], ["get", "filmcam:roll|abcdefgh"], ["ids"],
        ["set", "filmcam:roll|abcdefgh", undefined], ["get", "filmcam:roll|abcdefgh"], ["ids"],
    ]);
});

test("totalBytes is the world's own count (keys + values; the fake counts UTF-8 bytes like the engine)", () => {
    const w = fakeWorld();
    const kv = worldKV(w);
    assert.equal(kv.totalBytes(), 0);
    kv.set("k", "ab");
    kv.set("ключ", "ж");
    assert.equal(kv.totalBytes(), 1 + 2 + 8 + 2);
});

test("only strings are stored; a value over 32,767 UTF-8 bytes is refused before the engine sees it", () => {
    const w = recordingWorld();
    const kv = worldKV(w);
    assert.throws(() => kv.set("k", /** @type {any} */ (5)), TypeError);
    assert.throws(() => kv.set("k", /** @type {any} */ ({ a: 1 })), TypeError);
    assert.throws(() => kv.set("k", "ж".repeat(PROPERTY_MAX / 2 + 1)), /k: \d+ bytes, more than 32767/);
    kv.set("k", "a".repeat(PROPERTY_MAX)); // exactly the limit passes
    assert.equal(w.calls.filter((c) => c[0] === "set").length, 1, "nothing was written by the refused calls");
});

/** A minimal valid frame record for the store (80×60 sky). */
function frameRecord() {
    return encodeStoreFrame({ v: 1, w: 80, h: 60, mode: "plain", zoom: 1 }, new Uint32Array(80 * 60));
}

test("core/film_store.js runs on the adapter: a commit writes the frame and the roll record; a reload rebuilds the index", () => {
    const w = fakeWorld();
    const kv = worldKV(w);
    const { store } = loadStore(kv, 100);
    const r = commitStoreFrame(store, { roll: "r0ll0001", itemN: 0, frame: frameRecord(), by: "Alex", byId: "-1", playerId: "-1", now: 120 });
    assert.equal(r.ok, true);
    assert.ok(w.map.has(frameKey("r0ll0001", 0)) && w.map.has(rollKey("r0ll0001")));
    w.map.set("filmcam:settings", "{\"v\":1}"); // other properties are ignored by the loader
    const again = loadStore(worldKV(w), 200);
    assert.equal(storedFrames(again.store), 1);
    assert.deepEqual(again.created, []);
    assert.equal(deleteRoll(again.store, "r0ll0001"), 1);
    assert.deepEqual([...w.map.keys()], ["filmcam:settings"]);
});

test("core/frames.js loads its index through the same adapter (only filmcam:pf| keys)", () => {
    const w = fakeWorld(new Map([["filmcam:pf|minecraft:overworld|1|2|3", "not json"], ["filmcam:settings", "{}"]]));
    const { frames, damaged } = loadFrames(worldKV(w));
    assert.equal(frameCount(frames), 0);
    assert.deepEqual(damaged, ["filmcam:pf|minecraft:overworld|1|2|3"]);
});
