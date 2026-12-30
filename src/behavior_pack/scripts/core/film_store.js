// World film store — pure (no Minecraft imports, no clock or randomness of its own), unit-tested in
// tests/unit/film_store.test.mjs. Spec §7 (World film store), §6 (the commit), decisions 21, 23–25.
//
// Raw frames live in world dynamic properties, never on items (F19):
//   filmcam:fr|<roll>|<i>  = {"v":1,"h":header,"px":"W1:…" | "R1:…"}  one per shot frame, written once by the commit,
//                            never changed, deleted when developed or pruned; ≤ 27,000 bytes (asserted, codec.js). v0.1
//                            wrote W1 (80×60); v0.2 writes R1, and a record larger than one property ({"v":1,"n":N,…},
//                            N ≤ STORE_PARTS_MAX) is kept in N parts: part 0 under filmcam:fr|<roll>|<i>, part k under
//   filmcam:fr|<roll>|<i>|<k>  (codec.js storeRecordParts) — written together (parts k ≥ 1 first, part 0 last: a reader
//                            that finds part 0 finds the rest) and deleted together; readFrame joins them.
//   filmcam:roll|<roll>    = {"v":1,"by","byId","next","seen","hold","holdName"}  ≈ 150 B, created by the roll's first
//                            commit and deleted with the roll; ≤ ROLL_RECORD_MAX bytes (asserted). holdName (beyond
//                            the spec's record) is the holder's name, written with hold: the API can't name an offline
//                            player from an id, and the /filmcam:prune dry run lists 'held by <name> (offline)'.
// Everything goes through an injected key-value adapter (KV) shaped like the world's dynamic properties, so the
// engine passes world.getDynamicProperty / setDynamicProperty / getDynamicPropertyIds and the tests pass a Map.
//
// The in-memory index (roll → by, byId, next, seen, hold, frames) is built at load from the property ids — keys
// only; roll records are read (small), frame values never (they are read only to view or develop). Load-time
// repair: frame keys whose roll has no record get one (seen = now, hold = ""), a (readable) roll record without
// frame keys is deleted, a record whose next lags behind its frames is raised.
// A roll record this version cannot read (decodeRollRecord fails: a newer version's — a v1 record keeps "v":1 — or a
// damaged one) is NEVER written or deleted: 'never destroy what this version cannot read' (v0.2 fix round; it used to
// be replaced by a fresh record, by '' and seen = now, losing the photographer, the sighting and any new field). Its
// roll is indexed as OPAQUE (RollEntry.opaque), with or without frame keys:
//   · its frames count in the world caps (frames and bytes: they take room in the world) — in no photographer's share
//     (the byId can't be read);
//   · it is never pruned, neither automatically nor by /filmcam:prune (the dry run does not list it), nor counted as
//     an unseen roll on the status page;
//   · its frames read like any other (readFrame + decodeStoreFrame: a record that decodes is viewed and developed, one
//     that doesn't stays as damaged), a developed frame's record is deleted, and a frame a camera of this roll shoots
//     in this version is stored under it — the index alone tracks seen, hold and next (max frame + 1) for it;
//   · deleteRoll (an emptied or discarded film) deletes its frames but keeps the record and the index entry.
//
// Caps (decision 23): FILM_STORE_MAX undeveloped frames world-wide, FILM_SHARE_MAX per photographer (the roll's
// byId), checked at the shutter as stored + reserved by queued jobs + 1 and re-checked at the commit; v0.2 adds a byte
// budget beside them (F37: every 30-s autosave rewrites the whole world-property blob, so a 160×120 store must stay near
// v0.1's size): FILM_STORE_BYTES_MAX world-wide and FILM_SHARE_BYTES_MAX per photographer, a queued capture reserving
// FRAME_RESERVE_BYTES and the commit re-checking with the record's real size. A frame's bytes are F36's (key + value + 2
// per property): exact for the frames committed this session, estimated after a load (FRAME_BYTES_EST per one-part
// frame — v0.1's W1 size — and PART_BYTES_EST per part of a larger one) and measured on demand (the values read) when
// an estimate alone would refuse. At the world cap the automatic prune (decision 24) runs: rolls with hold = "" (not in
// any inventory: never an offline holder's), unseen ≥ ORPHAN_AGE, no queued job, oldest seen first, until
// PRUNE_TARGET_FREE frames and PRUNE_TARGET_FREE_BYTES are free.
// Sightings ('last seen') stamp seen = now and hold; the roll record is rewritten only when hold changes or seen
// advanced ≥ SEEN_WRITE_TICKS since its last write. Copies of an item name the same roll and share its frames
// (decision 25): the commit allocates i = max(item n, roll.next), so two copied cameras never overwrite each other.

import { STORE_FRAME_MAX, STORE_PARTS_MAX, utf8Bytes, storeRecordParts, storeRecordPartCount } from "./codec.js";

export const FRAME_KEY_PREFIX = "filmcam:fr|";
export const ROLL_KEY_PREFIX = "filmcam:roll|";
/** Undeveloped frames world-wide (16 full rolls ≈ 5.1 MB worst case; decision 23, S14 may change it). */
export const FILM_STORE_MAX = 192;
/** Undeveloped frames per photographer (the roll's byId). */
export const FILM_SHARE_MAX = 96;
/** Estimated bytes of one stored v0.1 frame (25,603 payload + header + JSON + key): /filmcam:status, the budget. */
export const FRAME_BYTES_EST = 26650;
/** Bytes of the world film store at most (v0.2): v0.1's worst case, 192 W1 frames (5,116,800 B). */
export const FILM_STORE_BYTES_MAX = FILM_STORE_MAX * FRAME_BYTES_EST;
/** Bytes per photographer at most (v0.2): half of the store, like FILM_SHARE_MAX (2,558,400 B). */
export const FILM_SHARE_BYTES_MAX = FILM_SHARE_MAX * FRAME_BYTES_EST;
/** Bytes a queued capture reserves until its commit (a v0.1 frame's size; v0.2 records are usually 2–20 KB). */
export const FRAME_RESERVE_BYTES = FRAME_BYTES_EST;
/** A part of a multi-part record whose size isn't known yet counts this much (a full property and its key). */
export const PART_BYTES_EST = STORE_FRAME_MAX + 32;
/** Frames per roll (owner decision: a film roll has 12 frames). */
export const FILM_CAP = 12;
/** A roll unseen this long (4 h of world time, about 12 game days) may be pruned. */
export const ORPHAN_AGE = 288000;
/** World ticks per hour (20 ticks per second). */
export const TICKS_PER_HOUR = 72000;
/** The automatic prune stops once this many frames are free (one roll fits)… */
export const PRUNE_TARGET_FREE = 12;
/** …and this many bytes (a roll of v0.1 frames). */
export const PRUNE_TARGET_FREE_BYTES = PRUNE_TARGET_FREE * FRAME_BYTES_EST;
/** /filmcam:prune <hours> accepts at least this. */
export const PRUNE_MIN_HOURS = 0.25;
/** A roll record is rewritten for a newer seen only when it advanced this much since its last write. */
export const SEEN_WRITE_TICKS = 6000;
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
/** Part numbers of a multi-part record's keys: 1…99 (only 1…STORE_PARTS_MAX − 1 are written; more are cleaned up). */
const PART_RE = /^[1-9][0-9]?$/;
const BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz";

/**
 * @typedef {{ get(key: string): unknown, set(key: string, value: string | undefined): void, ids(): string[] }} KV
 *   get: world.getDynamicProperty; set(key, undefined) deletes; ids: world.getDynamicPropertyIds.
 * @typedef {{ by: string, byId: string, next: number, seen: number, hold: string, holdName?: string }} RollRecord
 *   hold: the id of the player whose inventory last showed the roll, or "" (a container, an item entity, gone);
 *   holdName: that player's name ("" when hold is "" or the name is unknown; decoded records always carry it).
 * @typedef {RollRecord & { holdName: string, frames: Set<number>, wroteSeen: number, parts?: Map<number, number>,
 *   bytes?: Map<number, number>, opaque?: true }} RollEntry
 *   frames: the stored frame indices (part 0 present); wroteSeen: the seen value of the record as last written;
 *   opaque: the stored record is one this version cannot read — never written or deleted (see the header);
 *   parts: frame index → its part count when more than one (from the keys at load, set by the commit); bytes: frame
 *   index → its exact stored bytes (the commit, or measured) — a frame without one is estimated (frameBytes). Entries
 *   made elsewhere (tests) may lack both maps.
 * @typedef {{ kv: KV, rolls: Map<string, RollEntry>, opHintAt: number }} FilmStore
 * @typedef {{ type: "frame", roll: string, i: number } | { type: "part", roll: string, i: number, k: number }
 *   | { type: "roll", roll: string }} ParsedKey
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
 * 'filmcam:fr|<roll>|<i>|<k>': part k (1…99) of a multi-part frame record (part 0 is frameKey). Throws RangeError on a
 * bad roll id, index or part number.
 * @param {string} roll
 * @param {number} i
 * @param {number} k
 */
export function partKey(roll, i, k) {
    if (!Number.isInteger(k) || k < 1 || k > 99) throw new RangeError(`film store: bad part number ${k}`);
    return `${frameKey(roll, i)}|${k}`;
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
        if (parts.length < 2 || parts.length > 3 || !isRollId(parts[0]) || !INDEX_RE.test(parts[1])) return null;
        if (parts.length === 2) return { type: "frame", roll: parts[0], i: Number(parts[1]) };
        return PART_RE.test(parts[2]) ? { type: "part", roll: parts[0], i: Number(parts[1]), k: Number(parts[2]) } : null;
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
 * Asserts one store property before it is written: a string of at most STORE_FRAME_MAX UTF-8 bytes (§7) — a single-part
 * record or one part of a larger one.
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

/** @param {Set<number>} frames */
const maxFrameOf = (frames) => (frames.size ? Math.max(...frames) : -1);
/** @param {RollEntry} e */
const maxFrame = (e) => maxFrameOf(e.frames);

/**
 * Write the roll record from its index entry — never for an opaque one (a record this version cannot read stays as
 * it is: the index alone keeps what this version learns about that roll).
 * @param {FilmStore} s
 * @param {string} roll
 * @param {RollEntry} e
 * @returns {boolean} the record was written
 */
function writeRoll(s, roll, e) {
    if (e.opaque) return false;
    s.kv.set(rollKey(roll), encodeRollRecord(e));
    e.wroteSeen = e.seen;
    return true;
}

/**
 * Build the index from the property ids and repair it (worldLoad, and script start after /reload). Keys only: no frame
 * value is read (a multi-part frame's part count comes from its part keys).
 * @param {KV} kv
 * @param {number} now
 * @returns {{ store: FilmStore, created: string[], deleted: string[], raised: string[], damaged: string[], orphanParts: string[] }}
 *   created: rolls that got a record (frame keys without a record); deleted: readable roll records without frame keys;
 *   raised: records whose next was raised to cover their frames; damaged: roll records this version cannot read — kept
 *   as they are, their rolls indexed as opaque (with or without frames; see the header); orphanParts: part keys
 *   (…|<i>|<k>) whose part 0 is gone, deleted (a crash between the writes or deletes of one frame's parts).
 */
export function loadStore(kv, now) {
    /** @type {FilmStore} */
    const s = { kv, rolls: new Map(), opHintAt: -Infinity };
    /** @type {Map<string, Set<number>>} */
    const frames = new Map();
    /** @type {string[]} */
    const rollIds = [];
    /** @type {{ key: string, roll: string, i: number, k: number }[]} */
    const partKeys = [];
    for (const key of kv.ids()) {
        const p = parseKey(key);
        if (!p) continue;
        if (p.type === "frame") {
            let set = frames.get(p.roll);
            if (!set) frames.set(p.roll, (set = new Set()));
            set.add(p.i);
        } else if (p.type === "part") partKeys.push({ key, roll: p.roll, i: p.i, k: p.k });
        else rollIds.push(p.roll);
    }
    /** @type {Map<string, Map<number, number>>} */
    const partsOf = new Map();
    /** @type {string[]} */
    const orphanParts = [];
    for (const q of partKeys) {
        if (!frames.get(q.roll)?.has(q.i)) {
            kv.set(q.key, undefined);
            orphanParts.push(q.key);
            continue;
        }
        let m = partsOf.get(q.roll);
        if (!m) partsOf.set(q.roll, (m = new Map()));
        m.set(q.i, Math.max(m.get(q.i) ?? 1, q.k + 1));
    }
    const created = [], deleted = [], raised = [], damaged = [];
    for (const roll of rollIds) {
        const set = frames.get(roll);
        const d = decodeRollRecord(kv.get(rollKey(roll)));
        if (!d.ok) {
            // a record this version cannot read: kept as it is, the roll indexed as opaque (counted, never pruned or written)
            damaged.push(roll);
            const fr = set ?? new Set();
            s.rolls.set(roll, {
                by: "", byId: "", next: maxFrameOf(fr) + 1, seen: now, hold: "", holdName: "", frames: fr, wroteSeen: now,
                parts: partsOf.get(roll) ?? new Map(), bytes: new Map(), opaque: true,
            });
            continue;
        }
        if (!set) {
            kv.set(rollKey(roll), undefined);
            deleted.push(roll);
            continue;
        }
        /** @type {RollEntry} */
        const e = { ...d.record, frames: set, wroteSeen: d.record.seen, parts: partsOf.get(roll) ?? new Map(), bytes: new Map() };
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
        const e = {
            by: "", byId: "", next: Math.max(...set) + 1, seen: now, hold: "", holdName: "", frames: set, wroteSeen: now,
            parts: partsOf.get(roll) ?? new Map(), bytes: new Map(),
        };
        s.rolls.set(roll, e);
        writeRoll(s, roll, e);
        created.push(roll);
    }
    return { store: s, created, deleted, raised, damaged, orphanParts };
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

/** The part count of a stored frame as the index knows it (1 for a single-part one). @param {RollEntry} e @param {number} i */
const partsIn = (e, i) => e.parts?.get(i) ?? 1;

/**
 * The bytes a stored frame takes (F36: Σ key + value + 2 over its properties): exact when the commit or a measurement
 * set it, else estimated — FRAME_BYTES_EST for one part (a v0.1 W1 frame's size), PART_BYTES_EST per part of a larger one.
 * @param {RollEntry} e @param {number} i
 */
export function frameBytes(e, i) {
    const exact = e.bytes?.get(i);
    if (exact !== undefined) return exact;
    const n = partsIn(e, i);
    return n > 1 ? n * PART_BYTES_EST : FRAME_BYTES_EST;
}

/** @param {RollEntry} e */
const rollBytes = (e) => {
    let b = 0;
    for (const i of e.frames) b += frameBytes(e, i);
    return b;
};

/** Bytes of every stored frame world-wide (exact or estimated, frameBytes). @param {FilmStore} s */
export function storedBytes(s) {
    let b = 0;
    for (const e of s.rolls.values()) b += rollBytes(e);
    return b;
}

/** Bytes stored under one photographer's rolls (an empty byId has no share). @param {FilmStore} s @param {string} byId */
export function shareBytes(s, byId) {
    if (!byId) return 0;
    let b = 0;
    for (const e of s.rolls.values()) if (e.byId === byId) b += rollBytes(e);
    return b;
}

/**
 * The F36 bytes of one property: its key, its value (UTF-8) and 2.
 * @param {string} key @param {string} value
 */
const propertyBytes = (key, value) => utf8Bytes(key) + utf8Bytes(value) + 2;

/**
 * Replaces the size estimates by the real sizes: reads the values of every stored frame whose bytes aren't known yet
 * (their parts too) — a memo in the index, no writes. Run when an estimate alone would refuse a shot (roomCheck).
 * @param {FilmStore} s
 * @param {string} [byId] only this photographer's rolls
 * @returns {number} frames measured
 */
export function measureBytes(s, byId) {
    let n = 0;
    for (const [roll, e] of s.rolls) {
        if (byId !== undefined && e.byId !== byId) continue;
        for (const i of e.frames) {
            if (e.bytes?.has(i)) continue;
            const key = frameKey(roll, i);
            const v0 = s.kv.get(key);
            if (typeof v0 !== "string") continue; // a record the index lists but the world lost: left estimated
            let b = propertyBytes(key, v0);
            const parts = Math.max(partsIn(e, i), storeRecordPartCount(v0));
            for (let k = 1; k < parts; k++) {
                const pk = partKey(roll, i, k);
                const v = s.kv.get(pk);
                if (typeof v === "string") b += propertyBytes(pk, v);
            }
            if (!e.bytes) e.bytes = new Map();
            e.bytes.set(i, b);
            n++;
        }
    }
    return n;
}

/** Whether some stored frame's bytes are still an estimate. @param {FilmStore} s @param {string} [byId] */
function hasEstimates(s, byId) {
    for (const e of s.rolls.values()) {
        if (byId !== undefined && e.byId !== byId) continue;
        for (const i of e.frames) if (!e.bytes?.has(i)) return true;
    }
    return false;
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
 * THE way to read a stored frame (viewers, the darkroom, the rewind's header): the record for viewing or developing (read
 * on demand only), its parts joined when part 0 declares more than one (codec.js storeRecordPartCount) — exactly the
 * string the commit was given — or undefined when the index has no such frame or part 0 is gone. A missing later part
 * leaves the record short (joined up to the gap): codec decodeStoreFrame refuses it as damaged, and the header (in part
 * 0) still reads. Feed it to decodeStoreFrame (W1 and R1 records alike).
 * @param {FilmStore} s
 * @param {string} roll
 * @param {number} i
 * @returns {string | undefined}
 */
export function readFrame(s, roll, i) {
    if (!hasFrame(s, roll, i)) return undefined;
    const v = s.kv.get(frameKey(roll, i));
    if (typeof v !== "string") return undefined;
    const n = storeRecordPartCount(v);
    if (n <= 1) return v;
    let out = v;
    for (let k = 1; k < n; k++) {
        const part = s.kv.get(partKey(roll, i, k));
        if (typeof part !== "string") break;
        out += part;
    }
    return out;
}

// ── Caps and reservation ───────────────────────────────────────────────────────

/**
 * Room for `add` new frames (default 1) of `addBytes` bytes (default add × FRAME_RESERVE_BYTES): the world first —
 * stored + reserved + add ≤ FILM_STORE_MAX and stored bytes + reserved × FRAME_RESERVE_BYTES + addBytes ≤
 * FILM_STORE_BYTES_MAX — then the photographer's share the same way (FILM_SHARE_MAX, FILM_SHARE_BYTES_MAX). Writes
 * nothing; a byte check that fails on estimated sizes measures them first (measureBytes: reads values, a memo).
 * @param {FilmStore} s
 * @param {{ byId: string, reserved?: number, reservedShare?: number, add?: number, addBytes?: number }} o
 *   reserved / reservedShare: frames held by queued jobs (all / this photographer's; queue.js reservedFrames);
 *   addBytes: what the new frames add (the commit: the record's real bytes minus a replaced frame's).
 * @returns {{ ok: true } | { ok: false, reason: "store" | "share" }}
 *   store: 'The world's film store is full: develop some film first'; share: 'You have too much undeveloped film'.
 */
export function roomCheck(s, o) {
    const add = o.add ?? 1;
    const addBytes = o.addBytes ?? add * FRAME_RESERVE_BYTES;
    const reserved = o.reserved ?? 0, reservedShare = o.reservedShare ?? 0;
    if (storedFrames(s) + reserved + add > FILM_STORE_MAX) return { ok: false, reason: "store" };
    const worldBytes = () => storedBytes(s) + reserved * FRAME_RESERVE_BYTES + addBytes;
    if (worldBytes() > FILM_STORE_BYTES_MAX && !(hasEstimates(s) && measureBytes(s) > 0 && worldBytes() <= FILM_STORE_BYTES_MAX)) {
        return { ok: false, reason: "store" };
    }
    if (o.byId) {
        if (shareOf(s, o.byId) + reservedShare + add > FILM_SHARE_MAX) return { ok: false, reason: "share" };
        const mine = () => shareBytes(s, o.byId) + reservedShare * FRAME_RESERVE_BYTES + addBytes;
        if (mine() > FILM_SHARE_BYTES_MAX && !(hasEstimates(s, o.byId) && measureBytes(s, o.byId) > 0 && mine() <= FILM_SHARE_BYTES_MAX)) {
            return { ok: false, reason: "share" };
        }
    }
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
 * The properties a frame record is written as: its parts (codec.js storeRecordParts), each asserted ≤ STORE_FRAME_MAX
 * bytes, as many as part 0 declares (one for a record without "n"), at most STORE_PARTS_MAX. Throws RangeError.
 * @param {unknown} record
 * @returns {string[]}
 */
export function frameParts(record) {
    if (typeof record !== "string") throw new RangeError("frame record: not a string");
    const parts = storeRecordParts(record);
    const declared = storeRecordPartCount(record);
    if (parts.length > STORE_PARTS_MAX) throw new RangeError(`frame record: ${parts.length} parts, more than ${STORE_PARTS_MAX}`);
    if (parts.length !== declared) {
        throw new RangeError(`frame record: ${utf8Bytes(record)} bytes in ${parts.length} part${parts.length === 1 ? "" : "s"}, but it declares ${declared}`);
    }
    for (const p of parts) assertFrameRecord(p);
    return parts;
}

/**
 * The store half of the capture commit (§6), in this order: allocate i, re-check the room reserved at the shutter (with
 * the record's real bytes), write filmcam:fr|<roll>|<i> — a record larger than one property as its parts, parts k ≥ 1
 * first and part 0 last, stale parts of a replaced frame deleted — then the roll record (next = i + 1, seen = now, hold
 * = the player, holdName = their name; created on the roll's first commit). The engine then writes the camera (n = i + 1,
 * setCode(m, i, code)) and its lore. A crash in between leaves a stored frame without a counted index — reused or
 * reconciled, never a counted frame without data. Throws RangeError (nothing written) on a record whose parts don't
 * match the count it declares (a record over 27,000 bytes must declare "n", codec.js storeRecordJson) or that needs
 * more than STORE_PARTS_MAX parts.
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
    const parts = frameParts(c.frame);
    const a = allocateIndex(s, c.roll, c.itemN, c.cap ?? FILM_CAP);
    if (a.ok === false) return a;
    const i = a.i;
    const e = s.rolls.get(c.roll);
    const reused = !!e && e.frames.has(i); // a reused index adds no frame, only its change in bytes
    const keys = parts.map((_, k) => (k === 0 ? frameKey(c.roll, i) : partKey(c.roll, i, k)));
    let bytes = 0;
    for (let k = 0; k < parts.length; k++) bytes += propertyBytes(keys[k], parts[k]);
    const room = roomCheck(s, {
        byId: e ? e.byId : c.byId, reserved: c.reservedOthers, reservedShare: c.reservedShareOthers, add: reused ? 0 : 1,
        addBytes: bytes - (reused && e ? frameBytes(e, i) : 0),
    });
    if (room.ok === false) return room;
    for (let k = parts.length - 1; k >= 1; k--) s.kv.set(keys[k], parts[k]);
    if (e && reused) for (let k = parts.length; k < partsIn(e, i); k++) s.kv.set(partKey(c.roll, i, k), undefined);
    s.kv.set(keys[0], parts[0]);
    /** @type {RollEntry} */
    const entry = e ?? {
        by: c.by, byId: c.byId, next: 0, seen: c.now, hold: c.playerId, holdName: "", frames: new Set(), wroteSeen: c.now,
        parts: new Map(), bytes: new Map(),
    };
    entry.frames.add(i);
    if (!entry.parts) entry.parts = new Map();
    if (parts.length > 1) entry.parts.set(i, parts.length);
    else entry.parts.delete(i);
    if (!entry.bytes) entry.bytes = new Map();
    entry.bytes.set(i, bytes);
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
 * Delete developed frames (the darkroom commit, after the snapshots exist), every part of each: part 0 first, then the
 * parts the index knows or part 0 declared. The roll record stays.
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
        const key = frameKey(roll, i);
        const parts = Math.max(partsIn(e, i), storeRecordPartCount(s.kv.get(key)));
        s.kv.set(key, undefined);
        for (let k = 1; k < parts; k++) s.kv.set(partKey(roll, i, k), undefined);
        e.frames.delete(i);
        e.parts?.delete(i);
        e.bytes?.delete(i);
        n++;
    }
    return n;
}

/**
 * Delete a roll: every remaining frame record and the roll record (an emptied or discarded film, the prune). An opaque
 * roll (its record is one this version cannot read) loses its frames only: the record and the index entry stay.
 * @param {FilmStore} s
 * @param {string} roll
 * @returns {number} frame records deleted
 */
export function deleteRoll(s, roll) {
    const e = s.rolls.get(roll);
    if (!e) return 0;
    const n = deleteFrames(s, roll, [...e.frames]);
    if (e.opaque) return n;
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
    if (holdChanged || now - e.wroteSeen >= SEEN_WRITE_TICKS || now < e.wroteSeen) return writeRoll(s, roll, e);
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
            if (writeRoll(s, roll, e)) writes++;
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
 * automatically), unseen ≥ ORPHAN_AGE, holding frames, no queued job and a record this version can read (never an opaque
 * roll), oldest seen first, until PRUNE_TARGET_FREE
 * frames (FILM_STORE_MAX − stored − reserved) and PRUNE_TARGET_FREE_BYTES (FILM_STORE_BYTES_MAX − stored bytes −
 * reserved × FRAME_RESERVE_BYTES) are free, or no candidate is left.
 * @param {FilmStore} s
 * @param {{ now: number, reserved?: number, queuedRolls?: Iterable<string> }} o
 * @returns {PruneEntry[]} in deletion order
 */
export function planAutoPrune(s, o) {
    const queued = new Set(o.queuedRolls ?? []);
    const cands = [...s.rolls]
        .filter(([roll, e]) => !e.opaque && e.hold === "" && e.frames.size > 0 && o.now - e.seen >= ORPHAN_AGE && !queued.has(roll))
        .sort(oldestFirst);
    let free = FILM_STORE_MAX - storedFrames(s) - (o.reserved ?? 0);
    let freeBytes = FILM_STORE_BYTES_MAX - storedBytes(s) - (o.reserved ?? 0) * FRAME_RESERVE_BYTES;
    /** @type {PruneEntry[]} */
    const out = [];
    for (const [roll, e] of cands) {
        if (free >= PRUNE_TARGET_FREE && freeBytes >= PRUNE_TARGET_FREE_BYTES) break;
        out.push(pruneEntry(roll, e, o.now));
        free += e.frames.size;
        freeBytes += rollBytes(e);
    }
    return out;
}

/**
 * /filmcam:prune [hours] planning. Without hours a dry run: the rolls unseen ≥ 4 h (ORPHAN_AGE) — exactly what
 * '/filmcam:prune 4' would delete. With hours (≥ PRUNE_MIN_HOURS) the rolls unseen at least that long, offline-held
 * ones included. Never a roll in an online inventory (hold = an online player) or with a queued job. Oldest first.
 * Each entry carries the photographer, frames, unseen hours and, for an offline holder, holdName ('held by <name>
 * (offline)'). Never an opaque roll (a record this version cannot read: not even listed). The engine runs a fresh scan
 * of every online player before a real prune.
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
        .filter(([roll, e]) => !e.opaque && o.now - e.seen >= minAge && !(e.hold !== "" && online.has(e.hold)) && !queued.has(roll))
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
 * /filmcam:status numbers: stored frames N/FILM_STORE_MAX, rolls, rolls unseen ≥ 4 h (the ones a prune may take: never an
 * opaque roll); bytes: the v0.1 estimate
 * (FRAME_BYTES_EST per stored frame, the page's 'about … KB'); budgetBytes: what the byte budget counts (storedBytes:
 * exact for this session's frames, estimated for the rest) against bytesMax (FILM_STORE_BYTES_MAX). The engine adds
 * getDynamicPropertyTotalByteCount().
 * @param {FilmStore} s
 * @param {number} now
 */
export function storeStatus(s, now) {
    let unseen = 0;
    for (const e of s.rolls.values()) if (!e.opaque && now - e.seen >= ORPHAN_AGE) unseen++;
    const frames = storedFrames(s);
    return {
        frames, max: FILM_STORE_MAX, shareMax: FILM_SHARE_MAX, rolls: s.rolls.size, unseen, bytes: frames * FRAME_BYTES_EST,
        budgetBytes: storedBytes(s), bytesMax: FILM_STORE_BYTES_MAX,
    };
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
