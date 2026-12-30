// engine/dispatch.js — ONE native subscription per event, fanned out to the areas; the main tick's periodic tasks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDispatcher, createScheduler } from "../../src/behavior_pack/scripts/engine/dispatch.js";

/** Fake native signals: one per name, counting subscriptions. */
function fakeSources(names) {
    const subs = new Map();
    return {
        subs,
        resolve: (name) => (names.includes(name) ? { subscribe: (d) => subs.set(name, [...(subs.get(name) ?? []), d]) } : null),
        fire: (name, ...args) => (subs.get(name) ?? []).forEach((d) => d(...args)),
    };
}

test("a name subscribes its source once, at its first handler; handlers run in registration order", () => {
    const src = fakeSources(["after.playerSpawn"]);
    const errors = [];
    const d = createDispatcher({ resolve: src.resolve, ready: () => true, onError: (w, e) => errors.push([w, e]) });
    assert.equal(src.subs.size, 0, "nothing subscribed before a handler exists");
    const seen = [];
    d.on("after.playerSpawn", (ev) => seen.push(["A", ev]), "A");
    d.on("after.playerSpawn", (ev) => seen.push(["B", ev]), "B");
    assert.equal(src.subs.get("after.playerSpawn").length, 1, "one native subscription for both");
    src.fire("after.playerSpawn", { id: 1 });
    assert.deepEqual(seen, [["A", { id: 1 }], ["B", { id: 1 }]]);
    assert.deepEqual(d.listeners(), [{ name: "after.playerSpawn", tags: ["A", "B"] }]);
    assert.deepEqual(errors, []);
});

test("a throwing handler is reported with its event and tag; the others still run", () => {
    const src = fakeSources(["before.playerBreakBlock"]);
    const errors = [];
    const d = createDispatcher({ resolve: src.resolve, ready: () => true, onError: (w, e) => errors.push([w, String(e)]) });
    const seen = [];
    d.on("before.playerBreakBlock", () => { throw new Error("boom"); }, "A");
    d.on("before.playerBreakBlock", (ev) => { ev.cancel = true; seen.push("D"); }, "D");
    const ev = { cancel: false };
    src.fire("before.playerBreakBlock", ev);
    assert.deepEqual(seen, ["D"]);
    assert.equal(ev.cancel, true, "a before-event handler can cancel");
    assert.deepEqual(errors, [["before.playerBreakBlock (A)", "Error: boom"]]);
});

test("events before ready are dropped (fail closed); off() removes one handler", () => {
    const src = fakeSources(["after.itemUse"]);
    let ready = false;
    const d = createDispatcher({ resolve: src.resolve, ready: () => ready, onError: () => {} });
    const seen = [];
    const off = d.on("after.itemUse", (ev) => seen.push(ev), "press");
    src.fire("after.itemUse", 1);
    ready = true;
    src.fire("after.itemUse", 2);
    off();
    src.fire("after.itemUse", 3);
    off(); // twice is harmless
    assert.deepEqual(seen, [2]);
});

test("unknown names throw at on() and emit(); emit() reaches handlers of synthetic events", () => {
    const src = fakeSources(["input.button"]);
    const d = createDispatcher({ resolve: src.resolve, ready: () => true, onError: () => {} });
    assert.throws(() => d.on("after.nope", () => {}), /unknown event after\.nope/);
    assert.throws(() => d.emit("after.nope"), /unknown event/);
    d.emit("input.button", "P", "sneak", 5); // no handler yet: nothing happens
    const seen = [];
    d.on("input.button", (...a) => seen.push(a), "A");
    d.emit("input.button", "P", "jump", 6);
    assert.deepEqual(seen, [["P", "jump", 6]]);
});

test("a handler that unsubscribes itself during a dispatch doesn't skip the next one", () => {
    const src = fakeSources(["after.x"]);
    const d = createDispatcher({ resolve: src.resolve, ready: () => true, onError: () => {} });
    const seen = [];
    const off = d.on("after.x", () => { seen.push(1); off(); });
    d.on("after.x", () => seen.push(2));
    src.fire("after.x");
    src.fire("after.x");
    assert.deepEqual(seen, [1, 2, 2]);
});

test("scheduler: every(n, tag, fn, offset) runs on its ticks, in registration order; errors are reported", () => {
    const errors = [];
    const s = createScheduler({ onError: (w, e) => errors.push([w, String(e)]) });
    const runs = [];
    s.every(2, "A rings", (t) => runs.push(["rings", t]));
    s.every(40, "B sweep", (t) => runs.push(["sweep", t]), 3);
    s.every(5, "D bad", () => { throw new Error("x"); });
    for (let t = 0; t <= 45; t++) s.run(t);
    assert.deepEqual(runs.filter((r) => r[0] === "sweep").map((r) => r[1]), [3, 43]);
    assert.equal(runs.filter((r) => r[0] === "rings").length, 23);
    assert.equal(errors.length, 10);
    assert.deepEqual(errors[0], ["D bad", "Error: x"]);
    assert.deepEqual(s.list(), [{ tag: "A rings", every: 2 }, { tag: "B sweep", every: 40 }, { tag: "D bad", every: 5 }]);
    const order = [];
    const s2 = createScheduler({ onError: () => {} });
    s2.every(1, "first", () => order.push(1));
    s2.every(1, "second", () => order.push(2));
    s2.run(7);
    assert.deepEqual(order, [1, 2]);
});
