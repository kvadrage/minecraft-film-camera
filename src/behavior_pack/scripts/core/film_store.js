// World film store — pure (no Minecraft imports, no clock or randomness of its own), unit-tested in
// tests/unit/film_store.test.mjs. Spec §7 (World film store), §6 (the commit), decisions 21, 23–25.
//
// Raw frames live in world dynamic properties, never on items (F19):
//   filmcam:fr|<roll>|<i>  = {"v":1,"h":header,"px":"W1:…"}  one per shot frame, written once by the commit, never
//                            changed, deleted when developed or pruned; ≤ 27,000 bytes (asserted, codec.js)
//   filmcam:roll|<roll>    = {"v":1,"by","byId","next","seen","hold","holdName"}  ≈ 150 B, created by the roll's first
//                            commit and deleted with the roll; ≤ ROLL_RECORD_MAX bytes (asserted). holdName (beyond
//                            the spec's record) is the holder's name, written with hold: the API can't name an offline
//                            player from an id, and the /filmcam:prune dry run lists 'held by <name> (offline)'.
// Everything goes through an injected key-value adapter (KV) shaped like the world's dynamic properties, so the
// engine passes world.getDynamicProperty / setDynamicProperty / getDynamicPropertyIds and the tests pass a Map.
//
// The in-memory index (roll → by, byId, next, seen, hold, frames) is built at load from the property ids — keys
// only; roll records are read (small), frame values never (they are read only to view or develop). Load-time
// repair: frame keys whose roll has no (readable) record get one (seen = now, hold = ""), a roll record without
// frame keys is deleted, a record whose next lags behind its frames is raised.
//
// Caps (decision 23): FILM_STORE_MAX undeveloped frames world-wide, FILM_SHARE_MAX per photographer (the roll's
// byId), checked at the shutter as stored + reserved by queued jobs + 1 and re-checked at the commit. At the world
// cap the automatic prune (decision 24) runs: rolls with hold = "" (not in any inventory: never an offline holder's),
// unseen ≥ ORPHAN_AGE, no queued job, oldest seen first, until PRUNE_TARGET_FREE frames are free.
// Sightings ('last seen') stamp seen = now and hold; the roll record is rewritten only when hold changes or seen
// advanced ≥ SEEN_WRITE_TICKS since its last write. Copies of an item name the same roll and share its frames
// (decision 25): the commit allocates i = max(item n, roll.next), so two copied cameras never overwrite each other.

import { STORE_FRAME_MAX, utf8Bytes } from "./codec.js";

export const FRAME_KEY_PREFIX = "filmcam:fr|";
export const ROLL_KEY_PREFIX = "filmcam:roll|";
/** Undeveloped frames world-wide (16 full rolls ≈ 5.1 MB worst case; decision 23, S14 may change it). */
export const FILM_STORE_MAX = 192;
/** Undeveloped frames per photographer (the roll's byId). */
export const FILM_SHARE_MAX = 96;
/** Frames per roll (owner decision: a film roll has 12 frames). */
export const FILM_CAP = 12;
/** A roll unseen this long (4 h of world time, about 12 game days) may be pruned. */
export const ORPHAN_AGE = 288000;
/** World ticks per hour (20 ticks per second). */
export const TICKS_PER_HOUR = 72000;
/** The automatic prune stops once this many frames are free (one roll fits). */
export const PRUNE_TARGET_FREE = 12;
/** /filmcam:prune <hours> accepts at least this. */
export const PRUNE_MIN_HOURS = 0.25;
/** A roll record is rewritten for a newer seen only when it advanced this much since its last write. */
export const SEEN_WRITE_TICKS = 6000;
/** Estimated bytes of one stored frame for /filmcam:status (25,603 payload + header + JSON + key). */
export const FRAME_BYTES_EST = 26650;
/** A roll record must stay below this (≈ 150 B measured; names and ids dominate). */
export const ROLL_RECORD_MAX = 512;
/** A holder's name is stored with at most this many characters (keeps the roll record bounded). */
export const HOLD_NAME_MAX = 32;
/** Online operators get the store-full pointer at most once per this many ticks. */
export const OP_HINT_TICKS = 12000;
/** Roll ids: 8 base36 characters (spec §1). */
export const ROLL_ID_LENGTH = 8;
/** The per-frame code of a skipped index (a copy took it, spec §7 Copies). */
export const SKIPPED_CODE = "--";

const ROLL_ID_RE = /^[0-9a-z]{8}$/;
const INDEX_RE = /^(0|[1-9][0-9]{0,2})$/;
const BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz";

/**
 * @typedef {{ get(key: string): unknown, set(key: string, value: string | undefined): void, ids(): string[] }} KV
 *   get: world.getDynamicProperty; set(key, undefined) deletes; ids: world.getDynamicPropertyIds.
 * @typedef {{ by: string, byId: string, next: number, seen: number, hold: string, holdName?: string }} RollRecord
 *   hold: the id of the player whose inventory last showed the roll, or "" (a container, an item entity, gone);
 *   holdName: that player's name ("" when hold is "" or the name is unknown; decoded records always carry it).
 * @typedef {RollRecord & { holdName: string, frames: Set<number>, wroteSeen: number }} RollEntry
 *   frames: the stored frame indices; wroteSeen: the seen value of the record as last written.
 * @typedef {{ kv: KV, rolls: Map<string, RollEntry>, opHintAt: number }} FilmStore
 * @typedef {{ type: "frame", roll: string, i: number } | { type: "roll", roll: string }} ParsedKey
 * @typedef {{ roll: string, by: string, byId: string, frames: number, unseenTicks: number, unseenHours: number, hold: string, holdName: string }} PruneEntry
 *   hold: "" or the id of the (offline) player whose inventory last showed it; holdName: that player's name
 *   ('held by <name> (offline)'), "" when unknown.
 */

// ── Keys and ids ───────────────────────────────────────────────────────────────

/** @param {unknown} roll @returns {roll is string} */
export function isRollId(roll) {
    return typeof roll === "string" && ROLL_ID_RE.test(roll);
}

/** @param {unknown} i @returns {i is number} */
function isIndex(i) {
    return Number.isInteger(i) && /** @type {number} */ (i) >= 0 && /** @type {number} */ (i) <= 999;
}

/**
 * 'filmcam:fr|<roll>|<i>'. Throws RangeError on a bad roll id or index (a bug).
 * @param {string} roll
 * @param {number} i
 */
export function frameKey(roll, i) {
    if (!isRollId(roll)) throw new RangeError(`film store: bad roll id ${JSON.stringify(roll)}`);
    if (!isIndex(i)) throw new RangeError(`film store: bad frame index ${i}`);
    return `${FRAME_KEY_PREFIX}${roll}|${i}`;
}

/**
 * 'filmcam:roll|<roll>'. Throws RangeError on a bad roll id.
 * @param {string} roll
 */
export function rollKey(roll) {
    if (!isRollId(roll)) throw new RangeError(`film store: bad roll id ${JSON.stringify(roll)}`);
    return `${ROLL_KEY_PREFIX}${roll}`;
}

/**
 * A store key, or null for any other property (settings, photo frames …) and malformed store keys.
 * @param {unknown} key
 * @returns {ParsedKey | null}
 */
export function parseKey(key) {
    if (typeof key !== "string") return null;
    if (key.startsWith(FRAME_KEY_PREFIX)) {
        const parts = key.slice(FRAME_KEY_PREFIX.length).split("|");
        if (parts.length !== 2 || !isRollId(parts[0]) || !INDEX_RE.test(parts[1])) return null;
        return { type: "frame", roll: parts[0], i: Number(parts[1]) };
    }
    if (key.startsWith(ROLL_KEY_PREFIX)) {
        const roll = key.slice(ROLL_KEY_PREFIX.length);
        return isRollId(roll) ? { type: "roll", roll } : null;
    }
    return null;
}

/**
 * A new roll id (8 base36 characters) from an injected rng in [0, 1), redrawn while the store already knows it.
 * @param {FilmStore | null} s
 * @param {() => number} rng
 */
export function newRollId(s, rng) {
    for (let attempt = 0; attempt < 16; attempt++) {
        let id = "";
        for (let k = 0; k < ROLL_ID_LENGTH; k++) {
            const r = rng();
            const d = Number.isFinite(r) ? Math.min(35, Math.max(0, Math.floor(r * 36))) : 0;
            id += BASE36[d];
        }
        if (!s || !s.rolls.has(id)) return id;
    }
    throw new Error("film store: no free roll id (rng broken?)");
}

/**
 * The per-frame code string with `code` at frame index i; skipped indices before it read '--' (spec §7 Copies).
 * Also used to blank a code ('--') without shifting the others (m is indexed by frame index).
 * @param {string | undefined} m
 * @param {number} i
 * @param {string} code two characters
 */
export function setCode(m, i, code) {
    if (!isIndex(i)) throw new RangeError(`film store: bad frame index ${i}`);
    if (typeof code !== "string" || code.length !== 2) throw new RangeError(`film store: bad frame code ${JSON.stringify(code)}`);
    const base = typeof m === "string" ? m : "";
    const head = base.slice(0, 2 * i).padEnd(2 * i, "-");
    return head + code + base.slice(2 * i + 2);
}

// ── Records ────────────────────────────────────────────────────────────────────

/** @param {unknown} x @returns {x is Record<string, any>} */
const isObject = (x) => typeof x === "object" && x !== null && !Array.isArray(x);

/**
 * A holder's name as stored: "" without a holder or a string name, else at most HOLD_NAME_MAX characters (code points).
 * @param {string} hold
 * @param {unknown} name
 */
export function holdNameOf(hold, name) {
    if (hold === "" || typeof name !== "string") return "";
    const cps = [...name];
    return cps.length > HOLD_NAME_MAX ? cps.slice(0, HOLD_NAME_MAX).join("") : name;
}

/**
 * Roll record JSON; throws RangeError on bad fields or more than ROLL_RECORD_MAX bytes (asserted before writing).
 * @param {RollRecord} r
 */
export function encodeRollRecord(r) {
    if (typeof r.by !== "string" || typeof r.byId !== "string" || typeof r.hold !== "string") {
        throw new RangeError("roll record: by, byId and hold must be strings");
    }
    if (!Number.isInteger(r.next) || r.next < 0) throw new RangeError(`roll record: bad next ${r.next}`);
    if (!Number.isInteger(r.seen)) throw new RangeError(`roll record: bad seen ${r.seen}`);
    if (r.holdName !== undefined && typeof r.holdName !== "string") throw new RangeError("roll record: holdName must be a string");
    const json = JSON.stringify({ v: 1, by: r.by, byId: r.byId, next: r.next, seen: r.seen, hold: r.hold, holdName: holdNameOf(r.hold, r.holdName) });
    const bytes = utf8Bytes(json);
    if (bytes > ROLL_RECORD_MAX) throw new RangeError(`roll record: ${bytes} bytes, more than ${ROLL_RECORD_MAX}`);
    return json;
}

/**
 * Never throws. A missing or non-string holdName (or one without a holder) decodes to "".
 * @param {unknown} json
 * @returns {{ ok: true, record: RollRecord & { holdName: string } } | { ok: false, reason: string }}
 */
export function decodeRollRecord(json) {
    if (typeof json !== "string") return { ok: false, reason: "roll record: no string" };
    let r;
    try {
        r = JSON.parse(json);
    } catch {
        return { ok: false, reason: "roll record: not JSON" };
    }
    if (!isObject(r) || r.v !== 1) return { ok: false, reason: "roll record: not a v1 object" };
    if (typeof r.by !== "string" || typeof r.byId !== "string" || typeof r.hold !== "string") {
        return { ok: false, reason: "roll record: bad by, byId or hold" };
    }
    if (!Number.isInteger(r.next) || r.next < 0 || !Number.isInteger(r.seen)) return { ok: false, reason: "roll record: bad next or seen" };
    return { ok: true, record: { by: r.by, byId: r.byId, next: r.next, seen: r.seen, hold: r.hold, holdName: holdNameOf(r.hold, r.holdName) } };
}

/**
 * Asserts a frame record before it is written: a string of at most STORE_FRAME_MAX UTF-8 bytes (§7).
 * @param {unknown} json
 * @returns {string}
 */
export function assertFrameRecord(json) {
    if (typeof json !== "string") throw new RangeError("frame record: not a string");
    const bytes = utf8Bytes(json);
    if (bytes > STORE_FRAME_MAX) throw new RangeError(`frame record: ${bytes} bytes, more than ${STORE_FRAME_MAX}`);
    return json;
}

// ── The store and its index ────────────────────────────────────────────────────

/**
 * A Map-backed KV (tests, tools).
 * @param {Map<string, string>} [map]
 * @returns {KV & { map: Map<string, string> }}
 */
export function memoryKV(map = new Map()) {
    return {
        map,
        get: (k) => map.get(k),
        set: (k, v) => {
            if (v === undefined) map.delete(k);
            else map.set(k, v);
        },
        ids: () => [...map.keys()],
    };
}

/** @param {RollEntry} e */
const maxFrame = (e) => (e.frames.size ? Math.max(...e.frames) : -1);

/**
 * @param {FilmStore} s
 * @param {string} roll
 * @param {RollEntry} e
 */
function writeRoll(s, roll, e) {
    s.kv.set(rollKey(roll), encodeRollRecord(e));
    e.wroteSeen = e.seen;
}

/**
 * Build the index from the property ids and repair it (worldLoad, and script start after /reload).
 * @param {KV} kv
 * @param {number} now
 * @returns {{ store: FilmStore, created: string[], deleted: string[], raised: string[], damaged: string[] }}
 *   created: rolls that got a record (frame keys without a readable record); deleted: roll records without frame
 *   keys; raised: records whose next was raised to cover their frames; damaged: unreadable roll records.
 */
export function loadStore(kv, now) {
    /** @type {FilmStore} */
    const s = { kv, rolls: new Map(), opHintAt: -Infinity };
    /** @type {Map<string, Set<number>>} */
    const frames = new Map();
    /** @type {string[]} */
    const rollIds = [];
    for (const key of kv.ids()) {
        const p = parseKey(key);
        if (!p) continue;
        if (p.type === "frame") {
            let set = frames.get(p.roll);
            if (!set) frames.set(p.roll, (set = new Set()));
            set.add(p.i);
        } else rollIds.push(p.roll);
    }
    const created = [], deleted = [], raised = [], damaged = [];
    for (const roll of rollIds) {
        const set = frames.get(roll);
        if (!set) {
            kv.set(rollKey(roll), undefined);
            deleted.push(roll);
            continue;
        }
        const d = decodeRollRecord(kv.get(rollKey(roll)));
        if (!d.ok) {
            damaged.push(roll);
            continue; // recreated below like a missing record
        }
        /** @type {RollEntry} */
        const e = { ...d.record, frames: set, wroteSeen: d.record.seen };
        s.rolls.set(roll, e);
        const need = maxFrame(e) + 1;
        if (e.next < need) {
            e.next = need;
            writeRoll(s, roll, e);
            raised.push(roll);
        }
    }
    for (const [roll, set] of [...frames].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
        if (s.rolls.has(roll)) continue;
        /** @type {RollEntry} */
        const e = { by: "", byId: "", next: Math.max(...set) + 1, seen: now, hold: "", holdName: "", frames: set, wroteSeen: now };
        s.rolls.set(roll, e);
        writeRoll(s, roll, e);
        created.push(roll);
    }
    return { store: s, created, deleted, raised, damaged };
}

/** Undeveloped frames stored world-wide. @param {FilmStore} s */
export function storedFrames(s) {
    let n = 0;
    for (const e of s.rolls.values()) n += e.frames.size;
    return n;
}

/**
 * Frames stored under rolls of one photographer (an empty byId has no share).
 * @param {FilmStore} s
 * @param {string} byId
 */
export function shareOf(s, byId) {
    if (!byId) return 0;
    let n = 0;
    for (const e of s.rolls.values()) if (e.byId === byId) n += e.frames.size;
    return n;
}

/** @param {FilmStore} s @param {string} roll @returns {RollEntry | undefined} */
export function rollInfo(s, roll) {
    return s.rolls.get(roll);
}

/** @param {FilmStore} s @param {string} roll @param {number} i */
export function hasFrame(s, roll, i) {
    return s.rolls.get(roll)?.frames.has(i) ?? false;
}

/**
 * The indices an item lists whose record is missing (pruned, or developed from a copy): blank frames (§7).
 * @param {FilmStore} s
 * @param {string} roll
 * @param {readonly number[]} listed
 */
export function blankIndices(s, roll, listed) {
    return listed.filter((i) => !hasFrame(s, roll, i));
}

/**
 * The frame record's value for viewing or developing (read on demand only), or undefined.
 * @param {FilmStore} s
 * @param {string} roll
 * @param {number} i
 * @returns {string | undefined}
 */
export function readFrame(s, roll, i) {
    if (!hasFrame(s, roll, i)) return undefined;
    const v = s.kv.get(frameKey(roll, i));
    return typeof v === "string" ? v : undefined;
}

// ── Caps and reservation ───────────────────────────────────────────────────────

/**
 * Room for `add` new frames (default 1): stored + reserved + add ≤ FILM_STORE_MAX, then the photographer's share
 * + their reserved frames + add ≤ FILM_SHARE_MAX. No side effects.
 * @param {FilmStore} s
 * @param {{ byId: string, reserved?: number, reservedShare?: number, add?: number }} o
 *   reserved / reservedShare: frames held by queued jobs (all / this photographer's; queue.js reservedFrames).
 * @returns {{ ok: true } | { ok: false, reason: "store" | "share" }}
 *   store: 'The world's film store is full: develop some film first'; share: 'You have too much undeveloped film'.
 */
export function roomCheck(s, o) {
    const add = o.add ?? 1;
    if (storedFrames(s) + (o.reserved ?? 0) + add > FILM_STORE_MAX) return { ok: false, reason: "store" };
    if (o.byId && shareOf(s, o.byId) + (o.reservedShare ?? 0) + add > FILM_SHARE_MAX) return { ok: false, reason: "share" };
    return { ok: true };
}

/**
 * The shutter's room check (§6 step 0b) with the automatic prune: when the world cap is met, `rescan` runs first
 * (the engine's fresh scan of every online player), then the prune deletes orphan rolls, then the check is repeated.
 * Nothing is pruned for a share refusal or when there is room.
 * @param {FilmStore} s
 * @param {{ byId: string, reserved?: number, reservedShare?: number, now: number, queuedRolls?: Iterable<string>, rescan?: () => void }} o
 * @returns {{ ok: true, pruned: PruneEntry[] } | { ok: false, reason: "store" | "share", pruned: PruneEntry[] }}
 */
export function ensureRoom(s, o) {
    const first = roomCheck(s, o);
    if (first.ok === true || first.reason === "share") return { ...first, pruned: [] };
    if (o.rescan) o.rescan();
    const plan = planAutoPrune(s, { now: o.now, reserved: o.reserved, queuedRolls: o.queuedRolls });
    for (const p of plan) deleteRoll(s, p.roll);
    return { ...roomCheck(s, o), pruned: plan };
}

/** Op hint 'The film store is full …' for online operators: true at most once per OP_HINT_TICKS. @param {FilmStore} s @param {number} now */
export function takeOpHint(s, now) {
    if (now - s.opHintAt >= OP_HINT_TICKS || now < s.opHintAt) {
        s.opHintAt = now;
        return true;
    }
    return false;
}

// ── The commit ─────────────────────────────────────────────────────────────────

/**
 * The frame index a commit allocates: max(item n, roll.next) — equal unless the camera was copied (§6, §7).
 * @param {FilmStore} s
 * @param {string} roll
 * @param {number} itemN the camera's film.n
 * @param {number} [cap]
 * @returns {{ ok: true, i: number } | { ok: false, reason: "full" }}  full: i ≥ cap ('The frame was lost', then rewind)
 */
export function allocateIndex(s, roll, itemN, cap = FILM_CAP) {
    const n = Number.isInteger(itemN) && itemN > 0 ? itemN : 0;
    const i = Math.max(n, s.rolls.get(roll)?.next ?? 0);
    return i >= cap ? { ok: false, reason: "full" } : { ok: true, i };
}

/**
 * The store half of the capture commit (§6), in this order: allocate i, re-check the room reserved at the shutter,
 * write filmcam:fr|<roll>|<i>, then the roll record (next = i + 1, seen = now, hold = the player, holdName = their
 * name; created on the roll's first commit). The engine then writes the camera (n = i + 1, setCode(m, i, code)) and its lore. A crash in
 * between leaves a stored frame without a counted index — reused or reconciled, never a counted frame without data.
 * Throws RangeError on a frame record over 27,000 bytes (asserted, nothing written).
 * @param {FilmStore} s
 * @param {{
 *   roll: string, itemN: number, cap?: number, frame: string,
 *   by: string, byId: string, playerId: string, playerName?: string, now: number,
 *   reservedOthers?: number, reservedShareOthers?: number,
 * }} c
 *   by / byId: the photographer for a new roll record (an existing record keeps its own); playerName: the shooter's
 *   name for holdName (default: by — the shooter is the photographer of this frame); reservedOthers /
 *   reservedShareOthers: frames reserved by OTHER queued jobs (this job's own reservation becomes the frame).
 * @returns {{ ok: true, i: number, next: number } | { ok: false, reason: "full" | "store" | "share" }}
 */
export function commitStoreFrame(s, c) {
    const a = allocateIndex(s, c.roll, c.itemN, c.cap ?? FILM_CAP);
    if (a.ok === false) return a;
    const i = a.i;
    const e = s.rolls.get(c.roll);
    const add = e && e.frames.has(i) ? 0 : 1; // a reused index adds nothing
    const room = roomCheck(s, { byId: e ? e.byId : c.byId, reserved: c.reservedOthers, reservedShare: c.reservedShareOthers, add });
    if (room.ok === false) return room;
    s.kv.set(frameKey(c.roll, i), assertFrameRecord(c.frame));
    /** @type {RollEntry} */
    const entry = e ?? { by: c.by, byId: c.byId, next: 0, seen: c.now, hold: c.playerId, holdName: "", frames: new Set(), wroteSeen: c.now };
    entry.frames.add(i);
    entry.next = Math.max(entry.next, i + 1);
    entry.seen = c.now;
    entry.hold = c.playerId;
    entry.holdName = holdNameOf(c.playerId, c.playerName ?? c.by);
    s.rolls.set(c.roll, entry);
    writeRoll(s, c.roll, entry);
    return { ok: true, i, next: entry.next };
}

// ── Deletion ───────────────────────────────────────────────────────────────────

/**
 * Delete developed frames (the darkroom commit, after the snapshots exist). The roll record stays.
 * @param {FilmStore} s
 * @param {string} roll
 * @param {Iterable<number>} indices
 * @returns {number} records deleted
 */
export function deleteFrames(s, roll, indices) {
    const e = s.rolls.get(roll);
    if (!e) return 0;
    let n = 0;
    for (const i of indices) {
        if (!e.frames.has(i)) continue;
        s.kv.set(frameKey(roll, i), undefined);
        e.frames.delete(i);
        n++;
    }
    return n;
}

/**
 * Delete a roll: every remaining frame record and the roll record (an emptied or discarded film, the prune).
 * @param {FilmStore} s
 * @param {string} roll
 * @returns {number} frame records deleted
 */
export function deleteRoll(s, roll) {
    const e = s.rolls.get(roll);
    if (!e) return 0;
    const n = deleteFrames(s, roll, [...e.frames]);
    s.kv.set(rollKey(roll), undefined);
    s.rolls.delete(roll);
    return n;
}

// ── Sightings ('last seen') ────────────────────────────────────────────────────

/**
 * seen = now, hold = holder (and holdName); the record is written only when hold or holdName changed or seen advanced
 * ≥ SEEN_WRITE_TICKS since its last write (or the clock went back). An unknown name (undefined) keeps the stored name
 * of the same holder and is "" for a new one.
 * @param {FilmStore} s
 * @param {string} roll
 * @param {RollEntry} e
 * @param {string} hold
 * @param {number} now
 * @param {string} [name]
 */
function stamp(s, roll, e, hold, now, name) {
    const holdName = name !== undefined ? holdNameOf(hold, name) : e.hold === hold ? e.holdName : "";
    const holdChanged = e.hold !== hold || e.holdName !== holdName;
    e.seen = now;
    e.hold = hold;
    e.holdName = holdName;
    if (holdChanged || now - e.wroteSeen >= SEEN_WRITE_TICKS || now < e.wroteSeen) {
        writeRoll(s, roll, e);
        return true;
    }
    return false;
}

/**
 * One player's inventory scan (the round-robin every 40 ticks, playerSpawn, beforeEvents.playerLeave): the rolls
 * present get seen = now and hold = that player (holdName = playerName); rolls whose hold is this player but are gone
 * get hold = "" (seen unchanged). Rolls the store doesn't know (an unshot roll, a film whose frames are all gone) are
 * ignored.
 * @param {FilmStore} s
 * @param {string} playerId
 * @param {Iterable<string>} present
 * @param {number} now
 * @param {string} [playerName] player.name, kept so the prune can name an offline holder
 * @returns {number} roll records written
 */
export function sightHolder(s, playerId, present, now, playerName) {
    const here = new Set(present);
    let writes = 0;
    for (const roll of here) {
        const e = s.rolls.get(roll);
        if (e && stamp(s, roll, e, playerId, now, playerName)) writes++;
    }
    for (const [roll, e] of s.rolls) {
        if (e.hold === playerId && !here.has(roll)) {
            e.hold = "";
            e.holdName = "";
            writeRoll(s, roll, e);
            writes++;
        }
    }
    return writes;
}

/**
 * Rolls seen outside an inventory (an opened container, item entities near a player or a death location):
 * seen = now, hold = "".
 * @param {FilmStore} s
 * @param {Iterable<string>} rolls
 * @param {number} now
 * @returns {number} roll records written
 */
export function sightLoose(s, rolls, now) {
    let writes = 0;
    for (const roll of new Set(rolls)) {
        const e = s.rolls.get(roll);
        if (e && stamp(s, roll, e, "", now)) writes++;
    }
    return writes;
}

/**
 * Our own access (the negatives viewer, the darkroom, a rewind): seen = now, hold = that player (holdName = playerName).
 * @param {FilmStore} s
 * @param {string} roll
 * @param {string} playerId
 * @param {number} now
 * @param {string} [playerName] player.name
 * @returns {boolean} the record was written
 */
export function touchRoll(s, roll, playerId, now, playerName) {
    const e = s.rolls.get(roll);
    return e ? stamp(s, roll, e, playerId, now, playerName) : false;
}

/**
 * The roll an inventory item shows to the sweep: a camera whose film holds frames (film.n ≥ 1) or an exposed film.
 * @param {string} typeId
 * @param {unknown} raw the item's filmcam:cam (camera) or filmcam:film (exposed film) property
 * @returns {string | null}
 */
export function sightedRoll(typeId, raw) {
    if (typeof raw !== "string") return null;
    let d;
    try {
        d = JSON.parse(raw);
    } catch {
        return null;
    }
    if (!isObject(d)) return null;
    if (typeId === "filmcam:camera") {
        const f = d.film;
        return isObject(f) && isRollId(f.roll) && Number.isInteger(f.n) && f.n >= 1 ? f.roll : null;
    }
    if (typeId === "filmcam:exposed_film") return isRollId(d.roll) ? d.roll : null;
    return null;
}

// ── Prune ──────────────────────────────────────────────────────────────────────

/**
 * @param {string} roll
 * @param {RollEntry} e
 * @param {number} now
 * @returns {PruneEntry}
 */
function pruneEntry(roll, e, now) {
    const unseenTicks = now - e.seen;
    return {
        roll, by: e.by, byId: e.byId, frames: e.frames.size, unseenTicks,
        unseenHours: Math.floor((unseenTicks / TICKS_PER_HOUR) * 10) / 10, hold: e.hold, holdName: e.holdName,
    };
}

/** @param {[string, RollEntry]} a @param {[string, RollEntry]} b */
const oldestFirst = (a, b) => a[1].seen - b[1].seen || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

/**
 * The automatic prune's plan (only when a shot meets the world cap, after a fresh scan of every online player):
 * rolls with hold = "" (in no inventory — rolls last seen in an offline player's inventory are never pruned
 * automatically), unseen ≥ ORPHAN_AGE, holding frames and no queued job, oldest seen first, until
 * PRUNE_TARGET_FREE frames are free (FILM_STORE_MAX − stored − reserved) or no candidate is left.
 * @param {FilmStore} s
 * @param {{ now: number, reserved?: number, queuedRolls?: Iterable<string> }} o
 * @returns {PruneEntry[]} in deletion order
 */
export function planAutoPrune(s, o) {
    const queued = new Set(o.queuedRolls ?? []);
    const cands = [...s.rolls]
        .filter(([roll, e]) => e.hold === "" && e.frames.size > 0 && o.now - e.seen >= ORPHAN_AGE && !queued.has(roll))
        .sort(oldestFirst);
    let free = FILM_STORE_MAX - storedFrames(s) - (o.reserved ?? 0);
    /** @type {PruneEntry[]} */
    const out = [];
    for (const [roll, e] of cands) {
        if (free >= PRUNE_TARGET_FREE) break;
        out.push(pruneEntry(roll, e, o.now));
        free += e.frames.size;
    }
    return out;
}

/**
 * /filmcam:prune [hours] planning. Without hours a dry run: the rolls unseen ≥ 4 h (ORPHAN_AGE) — exactly what
 * '/filmcam:prune 4' would delete. With hours (≥ PRUNE_MIN_HOURS) the rolls unseen at least that long, offline-held
 * ones included. Never a roll in an online inventory (hold = an online player) or with a queued job. Oldest first.
 * Each entry carries the photographer, frames, unseen hours and, for an offline holder, holdName ('held by <name>
 * (offline)'). The engine runs a fresh scan of every online player before a real prune.
 * @param {FilmStore} s
 * @param {{ now: number, hours?: number | null, online?: Iterable<string>, queuedRolls?: Iterable<string> }} o
 * @returns {{ ok: true, dryRun: boolean, minAge: number, rolls: PruneEntry[], frames: number } | { ok: false, reason: "hours" }}
 */
export function planPrune(s, o) {
    const dryRun = o.hours === undefined || o.hours === null;
    let minAge = ORPHAN_AGE;
    if (!dryRun) {
        const h = /** @type {number} */ (o.hours);
        if (typeof h !== "number" || !Number.isFinite(h) || h < PRUNE_MIN_HOURS) return { ok: false, reason: "hours" };
        minAge = Math.round(h * TICKS_PER_HOUR);
    }
    const online = new Set(o.online ?? []);
    const queued = new Set(o.queuedRolls ?? []);
    const rolls = [...s.rolls]
        .filter(([roll, e]) => o.now - e.seen >= minAge && !(e.hold !== "" && online.has(e.hold)) && !queued.has(roll))
        .sort(oldestFirst)
        .map(([roll, e]) => pruneEntry(roll, e, o.now));
    return { ok: true, dryRun, minAge, rolls, frames: rolls.reduce((n, r) => n + r.frames, 0) };
}

/**
 * /filmcam:prune [hours]: the plan, executed unless it is a dry run. Answer: 'Pruned rolls: %s ∙ frames: %s'.
 * @param {FilmStore} s
 * @param {{ now: number, hours?: number | null, online?: Iterable<string>, queuedRolls?: Iterable<string> }} o
 */
export function prune(s, o) {
    const plan = planPrune(s, o);
    if (plan.ok === false || plan.dryRun) return plan;
    for (const r of plan.rolls) deleteRoll(s, r.roll);
    return plan;
}

// ── Status ─────────────────────────────────────────────────────────────────────

/**
 * /filmcam:status numbers: stored frames N/FILM_STORE_MAX, rolls, rolls unseen ≥ 4 h, the store's bytes
 * (FRAME_BYTES_EST per frame, estimated from the keys). The engine adds getDynamicPropertyTotalByteCount().
 * @param {FilmStore} s
 * @param {number} now
 */
export function storeStatus(s, now) {
    let unseen = 0;
    for (const e of s.rolls.values()) if (now - e.seen >= ORPHAN_AGE) unseen++;
    const frames = storedFrames(s);
    return { frames, max: FILM_STORE_MAX, shareMax: FILM_SHARE_MAX, rolls: s.rolls.size, unseen, bytes: frames * FRAME_BYTES_EST };
}

/**
 * /filmcam:inspect for a camera or exposed film: frames stored, blank indices, seen age, holder (id and name).
 * @param {FilmStore} s
 * @param {string} roll
 * @param {readonly number[]} listed the indices the item lists
 * @param {number} now
 */
export function rollStatus(s, roll, listed, now) {
    const e = s.rolls.get(roll);
    return {
        known: !!e,
        stored: e ? e.frames.size : 0,
        blank: blankIndices(s, roll, listed),
        seenAge: e ? now - e.seen : null,
        hold: e ? e.hold : "",
        holdName: e ? e.holdName : "",
        by: e ? e.by : "",
        byId: e ? e.byId : "",
        next: e ? e.next : 0,
    };
}
