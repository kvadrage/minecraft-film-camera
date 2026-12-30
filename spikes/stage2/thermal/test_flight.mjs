// SPIKE v0.2: node checks of the creative-flight raise rule (overlay core/standing.js) on the built scene BP.
//   node spikes/stage2/thermal/test_flight.mjs   (after build.sh)
import assert from "node:assert/strict";
const S = await import(new URL("./.build/bp_scene/scripts/core/standing.js", import.meta.url));
const ring = [0, 2, 4, 6, 8].map((t) => ({ t: 100 + t, x: 0.5, y: 70.2, z: 0.5, dim: "o" }));
const base = {
    now: 108, ring, location: { x: 0.5, y: 70.2, z: 0.5, dim: "o" }, isOnGround: false, isSprinting: false, isFlying: true,
    isGliding: false, isSwimming: false, isInWater: false, isClimbing: false, isSleeping: false, riding: false, spectator: false,
    enabled: { movement: true, jump: true, sneak: true }, creative: true,
};
const r = (o) => S.canRaise({ ...base, ...o });
assert.deepEqual(r({}), { ok: true, reason: null }, "hovering creative flyer");
assert.equal(r({ creative: false }).reason, "air", "a flying non-creative (spectator is refused first)");
assert.equal(r({ isGliding: true }).reason, "air", "gliding");
assert.equal(r({ isFlying: false }).reason, "air", "falling");
assert.equal(r({ isFlying: false, isOnGround: true }).ok, true, "on the ground (unchanged)");
assert.equal(r({ ring: ring.map((s, i) => ({ ...s, y: s.y + i * 0.03 })) }).reason, "still", "drifting up 0.03/2 ticks");
S.FLIGHT.allow = false;
assert.equal(r({}).reason, "air", "FLIGHT off = the 0.1.2 rule");
console.log("flight rule checks passed");
