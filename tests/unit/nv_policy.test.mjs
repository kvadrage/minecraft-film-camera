// src/behavior_pack/scripts/core/nv_policy.js — run: node --test tests/unit/nv_policy.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    NV_SIG, NV_AMPLIFIER, NV_TOLERANCE, NV_POLL_TICKS, NV_KEEP_THEIRS, NV_REFRESH_BELOW, NV_RESTORE_MIN,
    nvInit, remaining, expectedRemaining, classify, oursAdd, samePrev, enterNight, pollNight, exitNight, sameNv,
} from "../../src/behavior_pack/scripts/core/nv_policy.js";

/**
 * The engine's night-vision semantics as measured in S4 (F20): duration = remaining ticks, −1 infinite; a longer (or
 * equal) add of the same amplifier replaces the remaining time; a shorter add of the same amplifier is ignored; a
 * higher amplifier replaces; (assumed) a lower amplifier is ignored; removeEffect removes everything; milk = remove.
 */
function nvEngine(initial = null) {
    let e = initial ? { ...initial } : null;
    return {
        get: () => (e ? { ...e } : null),
        add(d, a) {
            if (!e || a > e.amplifier) e = { duration: d, amplifier: a };
            else if (a === e.amplifier && e.duration >= 0 && (d < 0 || d >= e.duration)) e.duration = d;
        },
        remove() { e = null; },
        tick(n = 1) {
            if (e && e.duration >= 0) { e.duration -= n; if (e.duration <= 0) e = null; }
        },
        apply(fx) { for (const f of fx) f.op === "nvAdd" ? this.add(f.duration, f.amplifier) : this.remove(); },
    };
}

const ours = (at, prev = null) => ({ own: 1, at, prev });

test("constants: the 613 signature is no multiple of 20 (potions and /effect seconds are)", () => {
    assert.equal(NV_SIG, 613);
    assert.notEqual(NV_SIG % 20, 0);
    assert.equal(NV_AMPLIFIER, 0);
    assert.equal(NV_TOLERANCE, 2);
    assert.equal(NV_POLL_TICKS, 20);
    assert.equal(NV_KEEP_THEIRS, 300);
    assert.equal(NV_REFRESH_BELOW, 400);
    assert.equal(NV_RESTORE_MIN, 40);
    assert.deepEqual(oursAdd(), { op: "nvAdd", duration: 613, amplifier: 0, showParticles: false });
    assert.deepEqual(nvInit(), { own: 0, at: null, prev: null });
});

test("remaining = duration (F20: Effect.duration is the remaining time); −1 (infinite) = Infinity", () => {
    assert.equal(remaining({ duration: 437, amplifier: 0 }), 437);
    assert.equal(remaining({ duration: 0, amplifier: 0 }), 0);
    assert.equal(remaining({ duration: -1, amplifier: 0 }), Infinity);
    assert.equal(expectedRemaining(ours(100), 150), 563);
    assert.equal(expectedRemaining(nvInit(), 150), null, "never added: no expectation");
    assert.equal(expectedRemaining({ own: 1, at: null, prev: null }, 150), null, "own without an add tick: none");
});

test("classify: ours only within ±2 of 613 − (now − at), amplifier 0, and only if we added it", () => {
    const nv = ours(100);
    const r = (duration, amplifier = 0) => ({ duration, amplifier });
    assert.equal(classify(null, nv, 120), "none");
    assert.equal(classify(undefined, nv, 120), "none");
    for (const d of [591, 592, 593, 594, 595]) assert.equal(classify(r(d), nv, 120), "ours", `d=${d}`);
    for (const d of [590, 596]) assert.equal(classify(r(d), nv, 120), "theirs", `±3 is theirs: d=${d}`);
    assert.equal(classify(r(593, 1), nv, 120), "theirs", "amplifier ≠ 0");
    assert.equal(classify(r(3600), nv, 120), "theirs", "longer (a potion)");
    assert.equal(classify(r(100), nv, 120), "theirs", "shorter");
    assert.equal(classify(r(-1), nv, 120), "theirs", "infinite");
    assert.equal(classify(r(-1), ours(0), 614), "theirs", "infinite is theirs even when the expectation is −1");
    assert.equal(classify(r(613), nvInit(), 0), "theirs", "a 613 we never added is theirs");
});

test("enterNight: none → add ours (613, amplifier 0, no particles), the add tick recorded", () => {
    const out = enterNight(null, nvInit(), 500);
    assert.deepEqual(out.effects, [oursAdd()]);
    assert.deepEqual(out.nv, { own: 1, at: 500, prev: null });
});

test("enterNight: theirs with > 300 left → remembered, nothing added; ≤ 300 → remembered and ours added", () => {
    let out = enterNight({ duration: 3600, amplifier: 0 }, nvInit(), 10);
    assert.deepEqual(out.effects, []);
    assert.deepEqual(out.nv, { own: 0, at: null, prev: { d: 3600, a: 0, t: 10 } });

    out = enterNight({ duration: 301, amplifier: 0 }, nvInit(), 10);
    assert.deepEqual(out.effects, [], "301 left: still theirs alone");

    out = enterNight({ duration: 300, amplifier: 0 }, nvInit(), 10);
    assert.deepEqual(out.effects, [oursAdd()]);
    assert.deepEqual(out.nv, { own: 1, at: 10, prev: { d: 300, a: 0, t: 10 } });

    out = enterNight({ duration: 200, amplifier: 1 }, nvInit(), 10);
    assert.deepEqual(out.nv.prev, { d: 200, a: 1, t: 10 }, "the amplifier is remembered");
    assert.deepEqual(out.effects, [oursAdd()]);
});

test("enterNight: an infinite effect (/effect infinite = −1) is theirs and never topped up", () => {
    const out = enterNight({ duration: -1, amplifier: 0 }, nvInit(), 10);
    assert.deepEqual(out.effects, []);
    assert.deepEqual(out.nv, { own: 0, at: null, prev: { d: -1, a: 0, t: 10 } });
});

test("enterNight with ours still on (a quick night → plain → night) behaves like a poll", () => {
    const nv = ours(0);
    assert.deepEqual(enterNight({ duration: 600, amplifier: 0 }, nv, 13), { nv, effects: [] });
    const low = enterNight({ duration: 250, amplifier: 0 }, nv, 363);
    assert.deepEqual(low.effects, [oursAdd()], "< 400 left: re-added");
});

test("pollNight: missing (milk, /effect clear) → prev dropped, ours added", () => {
    const out = pollNight(null, { own: 1, at: 0, prev: { d: 250, a: 0, t: 0 } }, 100);
    assert.deepEqual(out.effects, [oursAdd()]);
    assert.deepEqual(out.nv, { own: 1, at: 100, prev: null });
});

test("pollNight: ours with < 400 left is re-added at 613; with ≥ 400 nothing changes (same object)", () => {
    const prev = { d: 250, a: 0, t: 0 };
    const nv = ours(0, prev);
    const keep = pollNight({ duration: 400, amplifier: 0 }, nv, 213);
    assert.equal(keep.nv, nv, "unchanged state is the same object (no marker write)");
    assert.deepEqual(keep.effects, []);
    const refresh = pollNight({ duration: 399, amplifier: 0 }, nv, 214);
    assert.deepEqual(refresh.effects, [oursAdd()]);
    assert.deepEqual(refresh.nv, { own: 1, at: 214, prev }, "prev survives our refresh");
});

test("pollNight: a potion drunk mid-view replaces ours → theirs, remembered, nothing added (> 300 left)", () => {
    const out = pollNight({ duration: 3600, amplifier: 0 }, ours(0), 60);
    assert.deepEqual(out.effects, []);
    assert.deepEqual(out.nv, { own: 0, at: null, prev: { d: 3600, a: 0, t: 60 } });
});

test("pollNight: a steady potion keeps the same prev (no marker rewrite every poll); a new potion replaces it", () => {
    let nv = enterNight({ duration: 3600, amplifier: 0 }, nvInit(), 0).nv;
    for (let t = 20; t <= 200; t += 20) {
        const out = pollNight({ duration: 3600 - t, amplifier: 0 }, nv, t);
        assert.equal(out.nv, nv, `t=${t}: the decaying potion matches prev`);
        assert.deepEqual(out.effects, []);
    }
    const again = pollNight({ duration: 9600, amplifier: 0 }, nv, 220);
    assert.deepEqual(again.nv.prev, { d: 9600, a: 0, t: 220 }, "a second potion is remembered");
    assert.equal(samePrev({ d: 3600, a: 0, t: 0 }, { duration: 3400, amplifier: 0 }, 202), true);
    assert.equal(samePrev({ d: 3600, a: 0, t: 0 }, { duration: 3400, amplifier: 0 }, 203), false);
    assert.equal(samePrev({ d: -1, a: 0, t: 0 }, { duration: -1, amplifier: 0 }, 999), true);
    assert.equal(samePrev({ d: -1, a: 0, t: 0 }, { duration: -1, amplifier: 1 }, 999), false);
});

test("pollNight: theirs decaying to ≤ 300 → ours added over it, prev kept", () => {
    const nv = enterNight({ duration: 1000, amplifier: 0 }, nvInit(), 0).nv;
    const out = pollNight({ duration: 300, amplifier: 0 }, nv, 700);
    assert.deepEqual(out.effects, [oursAdd()]);
    assert.deepEqual(out.nv, { own: 1, at: 700, prev: { d: 1000, a: 0, t: 0 } });
});

test("exitNight: ours → removed; the player's own remainder re-added only when > 40 ticks are left", () => {
    assert.deepEqual(exitNight({ duration: 500, amplifier: 0 }, ours(100), 213), [{ op: "nvRemove" }]);
    const prev = { d: 300, a: 1, t: 0 };
    assert.deepEqual(exitNight({ duration: 513, amplifier: 0 }, ours(100, prev), 200), [
        { op: "nvRemove" },
        { op: "nvAdd", duration: 100, amplifier: 1, showParticles: true },
    ]);
    assert.deepEqual(exitNight({ duration: 453, amplifier: 0 }, ours(100, prev), 260), [{ op: "nvRemove" }], "exactly 40 left: not re-added");
    assert.equal(exitNight({ duration: 454, amplifier: 0 }, ours(100, prev), 259).length, 2, "41 left: re-added");
});

test("exitNight: after a death (marker.dead) the previous effect is never re-added", () => {
    const prev = { d: 3000, a: 0, t: 0 };
    assert.deepEqual(exitNight({ duration: 513, amplifier: 0 }, ours(100, prev), 200, 1), [{ op: "nvRemove" }]);
    assert.deepEqual(exitNight({ duration: 513, amplifier: 0 }, ours(100, prev), 200, true), [{ op: "nvRemove" }]);
});

test("exitNight: theirs (a potion drunk mid-view, an infinite effect) is never removed; none → nothing", () => {
    assert.deepEqual(exitNight({ duration: 3500, amplifier: 0 }, { own: 0, at: null, prev: { d: 3600, a: 0, t: 0 } }, 100), []);
    assert.deepEqual(exitNight({ duration: -1, amplifier: 0 }, { own: 0, at: null, prev: { d: -1, a: 0, t: 0 } }, 100), []);
    assert.deepEqual(exitNight({ duration: 3500, amplifier: 0 }, ours(0), 100), [], "own = 1 but the reading is a potion");
    assert.deepEqual(exitNight(null, ours(0, { d: 3000, a: 0, t: 0 }), 100), [],
        "milk after the last poll: nothing to remove, and the milked potion is not resurrected");
});

test("sameNv compares field by field", () => {
    assert.equal(sameNv(nvInit(), nvInit()), true);
    assert.equal(sameNv(ours(1), ours(1)), true);
    assert.equal(sameNv(ours(1), ours(2)), false);
    assert.equal(sameNv(ours(1, { d: 1, a: 0, t: 1 }), ours(1, { d: 1, a: 0, t: 1 })), true);
    assert.equal(sameNv(ours(1, { d: 1, a: 0, t: 1 }), ours(1, null)), false);
});

// ── Scenarios against the engine semantics ────────────────────────────────────

/** Run a night session: enter at t0, poll every 20 ticks until t1 (events at given ticks), exit at t1. */
function session(eng, t0, t1, events = {}, dead = false) {
    let { nv, effects } = enterNight(eng.get(), nvInit(), t0);
    eng.apply(effects);
    for (let t = t0 + 1; t <= t1; t++) {
        eng.tick(1);
        if (events[t]) events[t](eng);
        if ((t - t0) % NV_POLL_TICKS === 0 && t < t1) {
            const out = pollNight(eng.get(), nv, t);
            eng.apply(out.effects);
            nv = out.nv;
        }
    }
    eng.apply(exitNight(eng.get(), nv, t1, dead));
    return nv;
}

test("scenario: only ours over a long view never runs out (no end-of-effect flicker) and is gone after exit", () => {
    const eng = nvEngine();
    let { nv, effects } = enterNight(eng.get(), nvInit(), 0);
    eng.apply(effects);
    for (let t = 1; t <= 5000; t++) {
        eng.tick(1);
        assert.ok(eng.get() !== null && eng.get().duration > 300, `t=${t}: ours still on`);
        if (t % NV_POLL_TICKS === 0) {
            assert.equal(classify(eng.get(), nv, t), "ours", `t=${t}`);
            const out = pollNight(eng.get(), nv, t);
            eng.apply(out.effects);
            nv = out.nv;
        }
    }
    eng.apply(exitNight(eng.get(), nv, 5001));
    assert.equal(eng.get(), null);
});

test("scenario: a player's own potion running low is topped up by ours and survives the exit with its remainder", () => {
    const eng = nvEngine({ duration: 1000, amplifier: 0 });
    session(eng, 0, 800);
    assert.deepEqual(eng.get(), { duration: 200, amplifier: 0 }, "1000 − 800 ticks left, exactly as without the camera");
});

test("scenario: a potion drunk mid-view replaces ours and is never removed", () => {
    const eng = nvEngine();
    session(eng, 0, 400, { 50: (e) => e.add(3600, 0) });
    assert.deepEqual(eng.get(), { duration: 3600 - 350, amplifier: 0 });
});

test("scenario: milk mid-view drops the remembered potion; ours comes back; nothing is left after the exit", () => {
    const eng = nvEngine({ duration: 2000, amplifier: 0 });
    session(eng, 0, 400, { 30: (e) => e.remove() });
    assert.equal(eng.get(), null, "the milked potion is not resurrected");
});

test("scenario: an infinite effect is never removed or topped up", () => {
    const eng = nvEngine({ duration: -1, amplifier: 0 });
    session(eng, 0, 2000);
    assert.deepEqual(eng.get(), { duration: -1, amplifier: 0 });
});

test("scenario: a stronger potion (amplifier 1) running low is never cut: our weaker add is ignored, it stays theirs", () => {
    const eng = nvEngine({ duration: 700, amplifier: 1 });
    session(eng, 0, 600);
    // ≤ 300 left at t = 400: our amplifier-0 add is ignored by the engine (lower amplifier), the potion keeps going
    // and is still theirs at the exit → never removed
    assert.deepEqual(eng.get(), { duration: 100, amplifier: 1 });
});

test("scenario: death — ours removed by the restore, the previous potion never re-added", () => {
    const eng = nvEngine({ duration: 1000, amplifier: 0 });
    session(eng, 0, 800, {}, true);
    assert.equal(eng.get(), null);
});
