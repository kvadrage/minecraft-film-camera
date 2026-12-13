// src/behavior_pack/scripts/core/standing.js — run: node --test tests/unit/standing.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    RING_SIZE, RING_EVERY, STAND_WINDOW, STAND_H, STAND_DY, DRIFT_H, DRIFT_DY, EYE_LIQUIDS,
    isSampleTick, ringPush, ringsUpdate, ringsDrop, standingStill, eyeInLiquid, canRaise, refusalKey, drifted, supported,
} from "../../src/behavior_pack/scripts/core/standing.js";

const HERE = { x: 10.5, y: 64, z: -3.5, dim: "minecraft:overworld" };

/** Simulate the engine's sampler for one player: positions(t) for every sample tick in [from, to]. */
function sampled(from, to, positions = () => HERE, id = "p1") {
    const rings = new Map();
    for (let t = from; t <= to; t++) if (isSampleTick(t)) ringsUpdate(rings, t, [{ id, location: positions(t), dim: positions(t).dim ?? HERE.dim }]);
    return rings;
}

/** A standing, unlocked player on the ground at HERE with a full still ring, overridable. */
function input(over = {}) {
    const rings = sampled(0, 20);
    return {
        now: 21, ring: rings.get("p1"), location: HERE,
        isOnGround: true, isSprinting: false, isFlying: false, isGliding: false, isSwimming: false, isInWater: false,
        isClimbing: false, isSleeping: false, riding: false, spectator: false,
        eyeBlockId: "minecraft:air", eyeWaterlogged: false,
        enabled: { movement: true, jump: true, sneak: true },
        ...over,
    };
}

test("constants (§2)", () => {
    assert.equal(RING_SIZE, 4);
    assert.equal(RING_EVERY, 2);
    assert.equal(STAND_WINDOW, 8);
    assert.equal(STAND_H, 0.08);
    assert.equal(STAND_DY, 0.05);
    assert.equal(DRIFT_H, 0.35);
    assert.equal(DRIFT_DY, 0.6);
    assert.equal(isSampleTick(0), true); assert.equal(isSampleTick(1), false); assert.equal(isSampleTick(1000), true);
});

test("ringPush: oldest first, at most 4 samples, same tick replaces, an older sample is ignored, never mutates", () => {
    let r = [];
    for (let t = 0; t < 10; t += 2) r = ringPush(r, { t, x: t, y: 0, z: 0 });
    assert.deepEqual(r.map((s) => s.t), [2, 4, 6, 8]);
    const before = r.slice();
    const r2 = ringPush(r, { t: 8, x: 99, y: 0, z: 0 });
    assert.deepEqual(r2.map((s) => s.x), [2, 4, 6, 99], "same tick replaces the newest");
    assert.deepEqual(ringPush(r, { t: 5, x: 0, y: 0, z: 0 }), r, "older than the newest: ignored");
    assert.deepEqual(r, before, "input untouched");
    assert.deepEqual(ringPush(undefined, { t: 1, x: 0, y: 0, z: 0 }).length, 1);
});

test("ringsUpdate keeps a ring for EVERY online player (whatever they hold) and forgets players who left", () => {
    const rings = new Map();
    const a = { id: "a", location: { x: 0, y: 64, z: 0 }, dim: "minecraft:overworld" };
    const b = { id: "b", location: { x: 5, y: 70, z: 5 }, dim: "minecraft:nether" };
    for (let t = 0; t <= 10; t += 2) ringsUpdate(rings, t, [a, b]);
    assert.deepEqual([...rings.keys()].sort(), ["a", "b"]);
    assert.equal(rings.get("a").length, 4);
    assert.deepEqual(rings.get("b").at(-1), { t: 10, x: 5, y: 70, z: 5, dim: "minecraft:nether" });
    assert.equal(ringsUpdate(rings, 12, [a]), rings, "updated in place, returned");
    assert.deepEqual([...rings.keys()], ["a"], "b went offline");
    ringsDrop(rings, "a");
    assert.equal(rings.size, 0);
    // samples copy the location (a later change of the engine's object does not rewrite history)
    const loc = { x: 1, y: 2, z: 3 };
    ringsUpdate(rings, 14, [{ id: "c", location: loc }]);
    loc.x = 50;
    assert.equal(rings.get("c")[0].x, 1);
    assert.equal("dim" in rings.get("c")[0], false);
});

test("the first press after selecting the camera while standing still raises (the ring already has history)", () => {
    // the player stood here for 20 ticks holding something else; the camera was selected at tick 21
    assert.deepEqual(canRaise(input()), { ok: true, reason: null });
    // presses on any tick phase relative to the sampler (samples aged 0/2/4/6, 1/3/5/7, or 2/4/6/8)
    const rings = sampled(0, 40);
    for (const now of [40, 41, 42]) {
        const ring = now === 42 ? rings.get("p1") : sampled(0, now).get("p1");
        assert.equal(canRaise(input({ now, ring })).ok, true, `press at ${now}`);
    }
});

test("standing still: horizontal displacement < 0.08 and |Δy| < 0.05 over the last 8 ticks", () => {
    const at = (dx, dy, dz) => ({ ...HERE, x: HERE.x + dx, y: HERE.y + dy, z: HERE.z + dz });
    // tiny jitter is still standing
    const jitter = sampled(0, 20, (t) => at((t % 4) * 0.005, 0.001 * (t % 3), -0.004));
    assert.equal(canRaise(input({ ring: jitter.get("p1") })).ok, true);
    // a sample just under 0.08 away is still, just over is moving (one sample in the window is enough)
    const moved = (dx, dy, dz) => sampled(0, 20, (t) => (t === 16 ? at(dx, dy, dz) : HERE)).get("p1");
    assert.equal(canRaise(input({ ring: moved(0.079, 0, 0) })).ok, true);
    assert.deepEqual(canRaise(input({ ring: moved(0.081, 0, 0) })), { ok: false, reason: "still" });
    assert.deepEqual(canRaise(input({ ring: moved(0, 0, -0.081) })), { ok: false, reason: "still" });
    assert.deepEqual(canRaise(input({ ring: moved(0.06, 0, 0.06) })), { ok: false, reason: "still" }, "diagonal 0.085");
    assert.equal(canRaise(input({ ring: moved(0, 0.049, 0) })).ok, true);
    assert.deepEqual(canRaise(input({ ring: moved(0, 0.051, 0) })), { ok: false, reason: "still" });
    // the thresholds themselves are exclusive (exact in binary at the origin)
    const O = { x: 0, y: 0, z: 0 }, ringAt = (p) => [4, 6, 8, 10].map((t) => ({ t, ...p }));
    assert.equal(standingStill(ringAt({ x: 0.08, y: 0, z: 0 }), 10, O), false, "0.08 is not < 0.08");
    assert.equal(standingStill(ringAt({ x: 0, y: 0, z: 0.0799 }), 10, O), true);
    assert.equal(standingStill(ringAt({ x: 0, y: 0.05, z: 0 }), 10, O), false, "0.05 is not < 0.05");
    assert.equal(standingStill(ringAt({ x: 0, y: -0.0499, z: 0 }), 10, O), true);
    assert.deepEqual(canRaise(input({ ring: moved(0, -0.2, 0) })), { ok: false, reason: "still" });
    // the current location counts too: the ring is still but the player is now elsewhere
    assert.deepEqual(canRaise(input({ location: at(0.1, 0, 0) })), { ok: false, reason: "still" });
    // walking (0.2 blocks/tick) is moving
    const walk = sampled(0, 20, (t) => at(0.2 * t, 0, 0)).get("p1");
    assert.deepEqual(canRaise(input({ ring: walk, location: at(0.2 * 21, 0, 0) })), { ok: false, reason: "still" });
});

test("only the last 8 ticks count: an earlier movement is forgotten", () => {
    // moved until tick 10, then stood at HERE from tick 11 on
    const ring = sampled(0, 30, (t) => (t <= 10 ? { ...HERE, x: HERE.x + t } : HERE)).get("p1");
    assert.equal(canRaise(input({ now: 21, ring: sampled(0, 20, (t) => (t <= 10 ? { ...HERE, x: HERE.x + t } : HERE)).get("p1") })).ok, true);
    assert.equal(canRaise(input({ now: 31, ring })).ok, true);
    // a sample older than 8 ticks (the sampler skipped a beat) is ignored even if it shows movement
    const far = { ...HERE, x: HERE.x + 5 };
    assert.equal(standingStill([{ t: 1, ...far }, { t: 4, ...HERE }, { t: 6, ...HERE }, { t: 8, ...HERE }], 10, HERE), true);
    assert.equal(standingStill([{ t: 2, ...far }, { t: 4, ...HERE }, { t: 6, ...HERE }, { t: 8, ...HERE }], 10, HERE), false);
    // still moving 6 ticks ago → refused
    const recent = sampled(0, 20, (t) => (t <= 14 ? { ...HERE, x: HERE.x + t } : HERE)).get("p1");
    assert.deepEqual(canRaise(input({ ring: recent })), { ok: false, reason: "still" });
});

test("too little history is 'moving': a player who just joined, a stale ring, no ring", () => {
    // joined at tick 18: samples at 18 and 20 only
    const fresh = sampled(18, 20).get("p1");
    assert.deepEqual(canRaise(input({ ring: fresh })), { ok: false, reason: "still" });
    // the sampler stopped long ago: nothing inside the window
    const stale = sampled(0, 6).get("p1");
    assert.deepEqual(canRaise(input({ now: 40, ring: stale })), { ok: false, reason: "still" });
    assert.deepEqual(canRaise(input({ ring: undefined })), { ok: false, reason: "still" });
    assert.equal(standingStill([], 10, HERE), false);
    // exactly enough: the oldest in-window sample 6 ticks old
    assert.equal(standingStill([{ t: 4, ...HERE }, { t: 6, ...HERE }, { t: 8, ...HERE }, { t: 10, ...HERE }], 10, HERE), true);
    assert.equal(standingStill([{ t: 6, ...HERE }, { t: 8, ...HERE }, { t: 10, ...HERE }], 10, HERE), false);
    // samples from the future (a clock mix-up) are ignored, not trusted
    assert.equal(standingStill([{ t: 30, ...HERE }], 10, HERE), false);
});

test("a dimension change inside the window counts as moved", () => {
    const ring = sampled(0, 20, (t) => (t < 16 ? { ...HERE, dim: "minecraft:nether" } : HERE)).get("p1");
    assert.deepEqual(canRaise(input({ ring })), { ok: false, reason: "still" });
});

test("each refusal reason (§2): still / air / water / ride / locked / spectator", () => {
    const no = (over) => canRaise(input(over)).reason;
    assert.equal(no({ isSprinting: true }), "still");
    assert.equal(no({ isOnGround: false }), "air", "falling");
    assert.equal(no({ isFlying: true }), "air");
    assert.equal(no({ isGliding: true }), "air");
    assert.equal(no({ isSwimming: true }), "water");
    assert.equal(no({ isInWater: true }), "water");
    for (const id of EYE_LIQUIDS) assert.equal(no({ eyeBlockId: id }), "water", id);
    assert.equal(no({ eyeBlockId: "minecraft:oak_slab", eyeWaterlogged: true }), "water");
    assert.equal(no({ riding: true }), "ride");
    assert.equal(no({ isClimbing: true }), "locked");
    assert.equal(no({ isSleeping: true }), "locked");
    assert.equal(no({ enabled: { movement: false, jump: true, sneak: true } }), "locked");
    assert.equal(no({ enabled: { movement: true, jump: false, sneak: true } }), "locked");
    assert.equal(no({ enabled: { movement: true, jump: true, sneak: false } }), "locked");
    assert.equal(no({ spectator: true }), "spectator");
    // fail closed on missing readings
    assert.equal(no({ isOnGround: undefined }), "air");
    assert.equal(no({ enabled: undefined }), "locked");
    assert.equal(no({ enabled: { movement: true, jump: true } }), "locked");
    // the eye block may be unknown
    assert.equal(canRaise(input({ eyeBlockId: undefined, eyeWaterlogged: undefined })).ok, true);
});

test("one reason when several apply: spectator > ride > locked (sleep, climb) > water > air > locked (locks) > still", () => {
    const all = { spectator: true, riding: true, isClimbing: true, isSwimming: true, isOnGround: false, isFlying: true, isSprinting: true, enabled: { movement: false, jump: false, sneak: false } };
    const order = [];
    let over = { ...all };
    for (const [key, val, expect] of [
        ["spectator", false, "spectator"], ["riding", false, "ride"], ["isClimbing", false, "locked"], ["isSwimming", false, "water"],
        ["isOnGround", true, "air"], ["isFlying", false, "air"], ["enabled", { movement: true, jump: true, sneak: true }, "locked"], ["isSprinting", false, "still"],
    ]) {
        order.push([canRaise(input(over)).reason, expect]);
        over = { ...over, [key]: val };
    }
    for (const [got, expect] of order) assert.equal(got, expect);
    assert.equal(canRaise(input(over)).ok, true, "all cleared");
    // concrete cases: a rider in the air is told to dismount; a swimmer (not on ground) to get out of the water;
    // a climber off the ground can't raise at all
    assert.equal(canRaise(input({ riding: true, isOnGround: false })).reason, "ride");
    assert.equal(canRaise(input({ isSwimming: true, isOnGround: false })).reason, "water");
    assert.equal(canRaise(input({ isClimbing: true, isOnGround: false })).reason, "locked");
});

test("v0.2 creative flight (owner wish 2): a hovering creative player raises; gliding, a flyer outside Creative and a falling creative player are 'air'", () => {
    // hovering 10 blocks up: not on the ground, flying, the ring still (the spike's sims and the retail client: drift 0)
    const UP = { ...HERE, y: HERE.y + 10 };
    const hover = (over = {}) => input({ ring: sampled(0, 20, () => UP).get("p1"), location: UP, isOnGround: false, isFlying: true, creative: true, ...over });
    assert.deepEqual(canRaise(hover()), { ok: true, reason: null }, "hovering in Creative");
    assert.deepEqual(canRaise(hover({ isOnGround: true })), { ok: true, reason: null }, "flying just over the ground");
    assert.deepEqual(canRaise(hover({ creative: false })), { ok: false, reason: "air" }, "flying outside Creative (another add-on's flight)");
    assert.deepEqual(canRaise(hover({ creative: undefined })), { ok: false, reason: "air" }, "fail closed: the game mode unread");
    assert.deepEqual(canRaise(hover({ isGliding: true })), { ok: false, reason: "air" }, "an elytra glide, even in Creative");
    assert.deepEqual(canRaise(hover({ isFlying: false })), { ok: false, reason: "air" }, "a creative player falling");
    assert.deepEqual(canRaise(hover({ isFlying: false, isOnGround: true, location: HERE, ring: sampled(0, 20).get("p1") })), { ok: true, reason: null }, "a creative player on the ground (unchanged)");
    // the standing-still ring applies to a flyer as to anyone: still rising 0.03 per sample → 'still'
    const rising = sampled(0, 20, (t) => ({ ...UP, y: UP.y + 0.015 * t })).get("p1");
    assert.deepEqual(canRaise(hover({ ring: rising, location: { ...UP, y: UP.y + 0.015 * 21 } })), { ok: false, reason: "still" });
    assert.deepEqual(canRaise(hover({ isSprinting: true })), { ok: false, reason: "still" }, "a sprint-flyer");
    // the order before 'air' is unchanged: a flyer in water, riding, a locked flyer
    assert.equal(canRaise(hover({ isInWater: true })).reason, "water");
    assert.equal(canRaise(hover({ riding: true })).reason, "ride");
    assert.equal(canRaise(hover({ enabled: { movement: true, jump: false, sneak: true } })).reason, "locked");
    assert.equal(canRaise(hover({ spectator: true })).reason, "spectator", "a Spectator flies too: silent");
    // supported(): the 'air' rule alone
    assert.equal(supported({ isOnGround: true, isFlying: false, isGliding: false }), true);
    assert.equal(supported({ isOnGround: false, isFlying: true, isGliding: false, creative: true }), true);
    assert.equal(supported({ isOnGround: false, isFlying: true, isGliding: false }), false);
    assert.equal(supported({ isOnGround: true, isFlying: false, isGliding: true, creative: true }), false);
    assert.equal(supported({ isOnGround: undefined, isFlying: false, isGliding: false, creative: true }), false);
});

test("refusal keys (§13 refuse.*): Spectator gets no message", () => {
    assert.equal(refusalKey("still"), "filmcam.msg.refuse.still");
    assert.equal(refusalKey("air"), "filmcam.msg.refuse.air");
    assert.equal(refusalKey("water"), "filmcam.msg.refuse.water");
    assert.equal(refusalKey("ride"), "filmcam.msg.refuse.ride");
    assert.equal(refusalKey("locked"), "filmcam.msg.refuse.locked");
    assert.equal(refusalKey("spectator"), null);
    assert.equal(refusalKey(null), null);
});

test("eyeInLiquid", () => {
    assert.equal(eyeInLiquid("minecraft:water"), true);
    assert.equal(eyeInLiquid("minecraft:flowing_lava"), true);
    assert.equal(eyeInLiquid("minecraft:air"), false);
    assert.equal(eyeInLiquid(undefined), false);
    assert.equal(eyeInLiquid("minecraft:seagrass", true), true);
});

test("drifted while raised: > 0.35 horizontal or > 0.6 vertical from the raise anchor, or another dimension", () => {
    const a = HERE;
    assert.equal(drifted(a, { ...a, x: a.x + 0.349 }), false);
    assert.equal(drifted(a, { ...a, x: a.x + 0.351 }), true);
    assert.equal(drifted(a, { ...a, x: a.x + 0.25, z: a.z + 0.25 }), true, "diagonal 0.354");
    assert.equal(drifted(a, { ...a, y: a.y - 0.599 }), false);
    assert.equal(drifted(a, { ...a, y: a.y + 0.601 }), true);
    // the thresholds themselves don't lower (exact in binary at the origin): "> 0.35", "> 0.6"
    const O = { x: 0, y: 0, z: 0 };
    assert.equal(drifted(O, { x: 0.35, y: 0, z: 0 }), false);
    assert.equal(drifted(O, { x: 0, y: -0.6, z: 0 }), false);
    assert.equal(drifted(a, { ...a, dim: "minecraft:the_end" }), true);
});
