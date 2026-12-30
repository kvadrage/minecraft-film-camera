// src/behavior_pack/scripts/core/inputmap.js — run: node --test tests/unit/inputmap.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { JOY_FIRE, JOY_REARM, JOY_DOMINANCE, joyInit, joyStep, zoomDelta, modeDelta } from "../../src/behavior_pack/scripts/core/inputmap.js";

/** Feed a sequence of movement vectors ([x, y] pairs) from a fresh detector; returns the actions per tick. */
function run(seq, state = joyInit()) {
    const out = [];
    for (const [x, y] of seq) {
        const r = joyStep(state, { x, y });
        state = r.state;
        out.push(r.action);
    }
    return { actions: out, fired: out.filter(Boolean), state };
}
const C = [0, 0]; // centred stick

test("constants", () => {
    assert.equal(JOY_FIRE, 0.5);
    assert.equal(JOY_REARM, 0.25);
    assert.equal(JOY_DOMINANCE, 1.3);
});

test("verified retail signs: forward y+ zoom in, back y− zoom out, LEFT x+ previous mode, right x− next mode", () => {
    assert.deepEqual(run([C, [0, 0.73]]).fired, ["zoomIn"]);
    assert.deepEqual(run([C, [0, -0.73]]).fired, ["zoomOut"]);
    assert.deepEqual(run([C, [0.77, 0]]).fired, ["modePrev"]);
    assert.deepEqual(run([C, [-0.76, 0]]).fired, ["modeNext"]);
    assert.equal(zoomDelta("zoomIn"), 1); assert.equal(zoomDelta("zoomOut"), -1);
    assert.equal(zoomDelta("modePrev"), 0); assert.equal(zoomDelta(null), 0);
    assert.equal(modeDelta("modePrev"), -1); assert.equal(modeDelta("modeNext"), 1);
    assert.equal(modeDelta("zoomIn"), 0); assert.equal(modeDelta(null), 0);
});

test("fires at ≥ 0.5 on the dominant axis, not below", () => {
    assert.deepEqual(run([C, [0, 0.49], [0, 0.4999]]).fired, []);
    assert.deepEqual(run([C, [0, 0.49], [0, 0.5]]).actions, [null, null, "zoomIn"]);
    assert.deepEqual(run([C, [-0.5, 0]]).fired, ["modeNext"]);
});

test("dominance: |a| > 1.3·|b| strictly; a diagonal push fires nothing until one axis dominates", () => {
    assert.deepEqual(run([C, [0.5, 0.65]]).fired, [], "0.65 = 1.3·0.5 is not dominant");
    assert.deepEqual(run([C, [0.5, 0.651]]).fired, ["zoomIn"]);
    assert.deepEqual(run([C, [0.7, 0.7], [0.75, 0.6], [0.9, 0.3]]).actions, [null, null, null, "modePrev"]);
    assert.deepEqual(run([C, [-0.6, -0.6], [-0.2, -0.8]]).actions, [null, null, "zoomOut"]);
});

test("no auto-repeat: a held stick fires once", () => {
    const held = [C, ...Array.from({ length: 100 }, () => [0, 0.9])];
    assert.deepEqual(run(held).fired, ["zoomIn"]);
});

test("hysteresis: re-arms only below 0.25 (both axes), then the next push fires again", () => {
    // fire, ease off to 0.3 (between re-arm and fire), push again: still one action
    assert.deepEqual(run([C, [0, 0.8], [0, 0.3], [0, 0.8]]).fired, ["zoomIn"]);
    // exactly 0.25 does not re-arm, 0.249 does
    assert.deepEqual(run([C, [0, 0.8], [0, 0.25], [0, 0.8]]).fired, ["zoomIn"]);
    assert.deepEqual(run([C, [0, 0.8], [0, 0.249], [0, 0.8]]).fired, ["zoomIn", "zoomIn"]);
    // two zoom-in pushes and a zoom-out push, each released in between
    assert.deepEqual(run([C, [0, 0.7], C, [0, 0.7], [0, 0.1], [0.05, -0.7], C]).fired, ["zoomIn", "zoomIn", "zoomOut"]);
    // sliding the thumb from up to the left without centring fires only the first action
    assert.deepEqual(run([C, [0, 0.8], [0.4, 0.6], [0.7, 0.2], [0.8, 0]]).fired, ["zoomIn"]);
    // the other axis above 0.25 keeps it disarmed even when the fired axis is released
    assert.deepEqual(run([C, [0, 0.8], [0.3, 0.1], [0, 0.8]]).fired, ["zoomIn"]);
});

test("a fresh detector starts disarmed: a stick already pushed at the raise does nothing until released", () => {
    assert.equal(joyInit().armed, false);
    assert.deepEqual(run([[0, 0.9], [0, 0.9], [0, 0.9]]).fired, []);
    assert.deepEqual(run([[0, 0.9], [0, 0.1], [0, 0.9]]).fired, ["zoomIn"]);
    // a centred stick re-arms on the first tick: the first push right after counts
    assert.deepEqual(run([C, [0.8, 0]]).actions, [null, "modePrev"]);
});

test("a missing or broken reading changes nothing (no fire, no re-arm); the state is never mutated", () => {
    let s = run([C, [0, 0.8]]).state;
    assert.equal(s.armed, false);
    for (const bad of [undefined, null, { x: NaN, y: 0 }, { x: 0, y: Infinity }]) {
        const r = joyStep(s, /** @type {any} */ (bad));
        assert.equal(r.action, null);
        assert.equal(r.state, s, "same state object");
    }
    // a flaky read while held cannot cause a repeat
    let st = joyInit(), fired = 0;
    for (const v of [{ x: 0, y: 0 }, { x: 0, y: 0.8 }, undefined, { x: 0, y: 0.8 }, { x: NaN, y: NaN }, { x: 0, y: 0.8 }]) {
        const r = joyStep(st, /** @type {any} */ (v));
        st = r.state;
        if (r.action) fired++;
    }
    assert.equal(fired, 1);
    const frozen = Object.freeze({ armed: true });
    const r = joyStep(frozen, { x: 0, y: 0.9 });
    assert.equal(r.action, "zoomIn");
    assert.equal(frozen.armed, true, "input state untouched");
    assert.equal(r.state.armed, false);
    const r2 = joyStep(Object.freeze({ armed: false }), { x: 0, y: 0 });
    assert.equal(r2.state.armed, true);
});
