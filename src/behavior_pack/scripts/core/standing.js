// The standing test behind canRaise (spec §2 "canRaise") — pure (no Minecraft imports), unit-tested in
// tests/unit/standing.test.mjs.
//
//  * A 4-sample location ring is kept for EVERY online player (critique fix), sampled every 2 ticks, so the first
//    press after selecting the camera already has history. The engine calls ringsUpdate() on sample ticks with all
//    online players and ringsDrop() on leave; the ring is never tied to the held item.
//  * Standing still = over the last 8 ticks every sample is within a horizontal distance < 0.08 and |Δy| < 0.05 of the
//    current location (same dimension). The ring must cover the window: its oldest sample in the window is at least
//    8 − 2 = 6 ticks old (a full ring sampled every 2 ticks always is), otherwise the history is too short (a player
//    who just joined) and the answer is "moving".
//  * Flags: isOnGround — or, v0.2 (owner wish 2, 2026-12-13), isFlying in Creative: a hovering creative player raises
//    too (spikes/stage2/thermal: the locks hold the hover with zero drift, Jump / Sneak lower it and the player keeps
//    flying, the photo is taken from the head in the air) — and none of isSprinting / isGliding / isSwimming /
//    isInWater / isClimbing / isSleeping; no minecraft:riding component; not Spectator; the eye block is not water or
//    lava; Movement, Jump and Sneak all enabled right now (else another add-on owns the player). The standing-still
//    ring applies to a flyer as to anyone (a flyer who stopped for 8 ticks). canRaise runs in the deferred handler: the
//    lock getter throws inside world before-events (F28).
//  * Refusals (one reason, first match in this order): spectator (silent) → ride → locked (sleeping, climbing) →
//    water (swimming, in water, eye in water or lava) → air (gliding, flying outside Creative, falling) → locked (a
//    lock owned by someone else) → still (sprinting, or the ring shows movement).
//  * While raised: drifting from the raise anchor by > 0.35 horizontally or > 0.6 vertically lowers the camera.

/** @typedef {import("./raymath.js").Vec3} Vec3 */
/** @typedef {{x: number, y: number, z: number, dim?: string}} Place  a location + the dimension id (pass dim everywhere or nowhere: a mismatch counts as moved) */
/** @typedef {{t: number, x: number, y: number, z: number, dim?: string}} Sample  a Place at tick t */
/** @typedef {"still" | "air" | "water" | "ride" | "locked" | "spectator"} Refusal */
/**
 * @typedef {Object} RaiseInput everything canRaise reads, captured in one tick
 * @property {number} now system.currentTick
 * @property {Sample[] | undefined} ring this player's ring (undefined: no history yet)
 * @property {Place} location player.location now (+ dimension.id)
 * @property {boolean} isOnGround
 * @property {boolean} isSprinting
 * @property {boolean} isFlying
 * @property {boolean} isGliding
 * @property {boolean} isSwimming
 * @property {boolean} isInWater
 * @property {boolean} isClimbing
 * @property {boolean} isSleeping
 * @property {boolean} riding the player has the minecraft:riding component
 * @property {boolean} spectator game mode Spectator
 * @property {boolean} [creative] game mode Creative (v0.2: a flying creative player may raise; anything but true refuses a flyer)
 * @property {string} [eyeBlockId] typeId of the block at getHeadLocation() (undefined: unknown)
 * @property {boolean} [eyeWaterlogged] that block is waterlogged
 * @property {{movement: boolean, jump: boolean, sneak: boolean}} enabled isPermissionCategoryEnabled(Movement / Jump / Sneak)
 */

export const RING_SIZE = 4;
export const RING_EVERY = 2;   // ticks between samples
export const STAND_WINDOW = 8; // ticks of history the test looks at
export const STAND_H = 0.08;   // horizontal displacement must stay below this
export const STAND_DY = 0.05;  // |Δy| must stay below this
export const DRIFT_H = 0.35;   // while raised: horizontal drift from the anchor that lowers the camera
export const DRIFT_DY = 0.6;   // while raised: vertical drift from the anchor that lowers the camera
export const REFUSE_KEY_PREFIX = "filmcam.msg.refuse.";

/** Block ids that put an eye "in the water" for canRaise (lava included: 'Get out of the water first'). */
export const EYE_LIQUIDS = Object.freeze(["minecraft:water", "minecraft:flowing_water", "minecraft:lava", "minecraft:flowing_lava"]);

/** Does the ring take a sample on this tick? @param {number} tick @returns {boolean} */
export const isSampleTick = (tick) => tick % RING_EVERY === 0;

/**
 * The ring with one more sample (oldest first, at most RING_SIZE). A sample for the tick of the newest one replaces
 * it; a sample older than the newest is ignored. Never mutates `ring`.
 * @param {Sample[] | undefined} ring
 * @param {Sample} s
 * @returns {Sample[]}
 */
export function ringPush(ring, s) {
    const r = ring ? ring.slice() : [];
    const last = r[r.length - 1];
    if (last && s.t < last.t) return r;
    if (last && s.t === last.t) r.pop();
    r.push(s);
    return r.length > RING_SIZE ? r.slice(r.length - RING_SIZE) : r;
}

/**
 * One sample tick for every online player: each listed player gets a sample, rings of players no longer listed are
 * deleted. Updates the engine-owned Map in place and returns it.
 * @param {Map<string, Sample[]>} rings
 * @param {number} tick
 * @param {Iterable<{id: string, location: Vec3, dim?: string}>} players
 * @returns {Map<string, Sample[]>}
 */
export function ringsUpdate(rings, tick, players) {
    /** @type {Set<string>} */
    const online = new Set();
    for (const p of players) {
        online.add(p.id);
        /** @type {Sample} */
        const s = { t: tick, x: p.location.x, y: p.location.y, z: p.location.z };
        if (p.dim !== undefined) s.dim = p.dim;
        rings.set(p.id, ringPush(rings.get(p.id), s));
    }
    for (const id of [...rings.keys()]) if (!online.has(id)) rings.delete(id);
    return rings;
}

/** Forget a player (beforeEvents.playerLeave). @param {Map<string, Sample[]>} rings @param {string} id */
export function ringsDrop(rings, id) {
    rings.delete(id);
}

/**
 * Standing still over the last STAND_WINDOW ticks (see the header).
 * @param {Sample[] | undefined} ring
 * @param {number} now
 * @param {Place} cur
 * @returns {boolean}
 */
export function standingStill(ring, now, cur) {
    if (!ring) return false;
    let oldest = -1;
    for (const s of ring) {
        const age = now - s.t;
        if (age < 0 || age > STAND_WINDOW) continue;
        if (s.dim !== cur.dim) return false;
        if (Math.hypot(s.x - cur.x, s.z - cur.z) >= STAND_H) return false;
        if (Math.abs(s.y - cur.y) >= STAND_DY) return false;
        if (age > oldest) oldest = age;
    }
    return oldest >= STAND_WINDOW - RING_EVERY;
}

/**
 * Is the eye in water or lava?
 * @param {string | undefined} id
 * @param {boolean} [waterlogged]
 * @returns {boolean}
 */
export function eyeInLiquid(id, waterlogged) {
    return waterlogged === true || (id !== undefined && EYE_LIQUIDS.includes(id));
}

/**
 * Supported for the raise: on the ground, or flying in Creative (v0.2, owner wish 2) — never gliding (an elytra
 * flight moves), never a flyer outside Creative, never falling. Fail closed: isOnGround / creative must be exactly true.
 * @param {Pick<RaiseInput, "isOnGround" | "isFlying" | "isGliding" | "creative">} s
 * @returns {boolean}
 */
export function supported(s) {
    if (s.isGliding) return false;
    if (s.isFlying) return s.creative === true;
    return s.isOnGround === true;
}

/**
 * canRaise: { ok: true, reason: null } or { ok: false, reason } (see the header for the order).
 * Fail closed: isOnGround (or creative for a flyer) and every `enabled` flag must be exactly true.
 * @param {RaiseInput} s
 * @returns {{ok: boolean, reason: Refusal | null}}
 */
export function canRaise(s) {
    /** @param {Refusal} reason */
    const no = (reason) => ({ ok: false, reason });
    if (s.spectator) return no("spectator");
    if (s.riding) return no("ride");
    if (s.isSleeping || s.isClimbing) return no("locked");
    if (s.isSwimming || s.isInWater || eyeInLiquid(s.eyeBlockId, s.eyeWaterlogged)) return no("water");
    if (!supported(s)) return no("air");
    const e = s.enabled;
    if (!e || e.movement !== true || e.jump !== true || e.sneak !== true) return no("locked");
    if (s.isSprinting || !standingStill(s.ring, s.now, s.location)) return no("still");
    return { ok: true, reason: null };
}

/**
 * The actionbar message key of a refusal (filmcam.msg.refuse.still / .air / .water / .ride / .locked); null for a
 * Spectator (no message) and for no refusal.
 * @param {Refusal | null} reason
 * @returns {string | null}
 */
export function refusalKey(reason) {
    return reason === null || reason === "spectator" ? null : REFUSE_KEY_PREFIX + reason;
}

/**
 * While raised: has the player drifted from the raise anchor (> 0.35 horizontal, > 0.6 vertical, or another
 * dimension)? → lower with 'Camera lowered: you moved'.
 * @param {Place} anchor the location at the raise
 * @param {Place} cur
 * @returns {boolean}
 */
export function drifted(anchor, cur) {
    if (anchor.dim !== cur.dim) return true;
    return Math.hypot(cur.x - anchor.x, cur.z - anchor.z) > DRIFT_H || Math.abs(cur.y - anchor.y) > DRIFT_DY;
}
