// Photo Frame records and their commits — pure (no Minecraft imports), unit-tested in tests/unit/frames.test.mjs.
// Spec §10, decisions 10, 14, 16, 19, 20, 21, 22.
//
// Record: world property 'filmcam:pf|<dim>|x|y|z' = {"v":1,"id","snap","pic","name"?,"by","byId"} ≤ 8,000 bytes with
// a v0.1 P1 picture, ≤ 12,288 with a P2, ≤ 18,432 with a P3 picture (codec.encodePhotoFrameRecord asserts it). The record is
// the single source of truth: the block's int state pic
// (0 empty, 1 bw, 2 color, 3 night, 4 ir) only pictures it, and every tap and every poll repairs pic from the record
// (a record → its process; none → 0). Caps (decision 20): FRAME_MAX records per world, FRAME_MAX_PER_HANGER per
// hanger (byId). The in-memory index is built at load from the property ids.
//
// commitFrame(op) is the one synchronous read → check → mutate for hang, take, break (onBreak), pop and the poll, run
// inside system.run: it re-reads the block, the support, the record, the caps, the player's rights and (for a hang)
// the slot captured at the tap through an injected FrameEnv, and only then changes anything. The record is written or
// deleted here (through the KV); the block, the inventory, drops and sounds go through the env, in the spec's order
// (a hang writes the record before it clears the slot; a take and a break deliver before they delete, and a record
// ends only when its snapshot really reached an inventory or the ground: duplicate over loss). Adventure players and
// Visitors only look (decision 10). A frame whose support (the block behind its block_face) is air or liquid pops like
// a vanilla item frame (decision 22): frame item + snapshot drop. The poll and the support check run with no player
// nearby: a block write the engine refuses there (a chunk that is loaded but not ticking) leaves the frame "unknown"
// for that round, like an unloaded chunk.
//
// A record this version cannot read is never touched (v0.2, 2026-12-17): a property under a frame key that EXISTS but
// is no record readRecord accepts — a later version's record after a return to this one ("v":2, a picture "P9:…"), or
// a broken one — is not an empty frame. The upgrade experiment measured what v0.1.2 did with v0.2's records: the frame
// read 'empty', its look was repaired to empty, a tap with a snapshot hung it OVER the record and a break deleted it —
// pictures gone for good that the newer version would have shown again. So here: such a record is not indexed (not in
// the caps, not polled, not listed) but remembered in Frames.unreadable; a tap, a hang and a take answer "unreadable"
// ('This frame needs a newer Film Camera version') and change nothing — not the record, not the block's look; a break,
// a pop and the poll's removal leave the record where it is (the frame item drops as usual), so the version that wrote it
// finds it again — its own poll hands the snapshot to a player who comes near, or a frame placed there adopts it. The only way to delete one
// is an operator's own choice: commitFrame "clear" (/filmcam:frames lists them with frameList's `unreadable` option).

import { SNAPSHOT_IDS, encodePhotoFrameRecord, photoFrameRecordMax, pictureFormat, utf8Bytes } from "./codec.js";

export const FRAME_BLOCK = "filmcam:photo_frame";
export const FRAME_KEY_PREFIX = "filmcam:pf|";
/** Photo Frame records per world (decision 20: at most about 2.4 MB of records, 18,432 bytes each with P3 pictures; F37 ran a store of 12 MB). */
export const FRAME_MAX = 128;
/** Photo Frame records per hanger (byId; decision 20). */
export const FRAME_MAX_PER_HANGER = 32;
export const PIC_EMPTY = 0;
export const PIC_MAX = 4;
/** The pic state per process (spec §1: empty, bw, color, night, ir). */
export const PIC_OF_PROCESS = Object.freeze(/** @type {Readonly<Record<string, number>>} */ ({ bw: 1, color: 2, night: 3, ir: 4 }));
/** The poll: this many records per POLL_EVERY_TICKS, round-robin. */
export const POLL_BATCH = 8;
export const POLL_EVERY_TICKS = 40;
/**
 * With no player's hand in it a snapshot leaves its record only while a player who can take it is this near, in blocks: an
 * item on the ground is gone after five minutes, and a chunk ticks with its nearest player dozens of blocks away.
 */
export const TAKER_NEAR = 8;
/** The poll removes a record only after two wrong readings at least this many ticks apart. */
export const WRONG_READING_GAP = 3;
export const VANILLA_FRAMES = Object.freeze(["minecraft:frame", "minecraft:glow_frame"]);
export const SOUND = Object.freeze({ add: "block.itemframe.add_item", remove: "block.itemframe.remove_item", pop: "block.itemframe.break" });
export const MSG = Object.freeze({
    empty: "filmcam.msg.frame.empty",               // This frame is empty
    hold: "filmcam.msg.frame.hold",                 // Hold a Snapshot to hang it here
    viewOnly: "filmcam.msg.frame.view_only",        // You can only look here
    limit: "filmcam.msg.frame.limit",               // Photo Frame limit reached: %s
    invFull: "filmcam.msg.inv.full",                // Make room in your inventory
    damaged: "filmcam.msg.viewer.damaged",          // This snapshot is damaged
    unreadable: "filmcam.msg.frame.unreadable",     // This frame needs a newer Film Camera version (a record this version can't read)
    kept: "filmcam.msg.frame.kept",                 // The snapshot stays here for a newer version (its frame was broken)
    handed: "filmcam.msg.frame.handed",             // You got the snapshot from a broken Photo Frame (the poll)
    vframeRefused: "filmcam.msg.vframe.refused",    // Item frames don't take exposed film or a camera with frames
    vframeSnapshot: "filmcam.msg.vframe.snapshot",  // Hang it in a Photo Frame to see the picture
});
/** minecraft:block_face values → the face normal; the support is the frame's position minus it. */
export const FACE_NORMALS = Object.freeze(/** @type {Readonly<Record<string, Readonly<{ x: number, y: number, z: number }>>>} */ ({
    north: Object.freeze({ x: 0, y: 0, z: -1 }),
    south: Object.freeze({ x: 0, y: 0, z: 1 }),
    east: Object.freeze({ x: 1, y: 0, z: 0 }),
    west: Object.freeze({ x: -1, y: 0, z: 0 }),
}));

const SNAPSHOT_TYPES = Object.freeze(Object.values(SNAPSHOT_IDS));
const INT_RE = /^-?(0|[1-9][0-9]*)$/;

/**
 * @typedef {import("./film_store.js").KV} KV
 * @typedef {{ dim: string, x: number, y: number, z: number }} FramePos
 * @typedef {{ v: 1, id: string, snap: Record<string, any>, pic: string, name?: string, by: string, byId: string }} FrameRecord
 * @typedef {{ byId: string, by: string, bytes: number, pic: number }} IndexEntry
 *   pic: the pic state the record asks for (expectedPic), so the poll needn't parse a 3–8 KB record to check it.
 * @typedef {{ kv: KV, index: Map<string, IndexEntry>, wrong: Map<string, number>, cursor: number,
 *   unreadable?: Map<string, number> }} Frames
 *   wrong: key → the tick of the poll's first wrong reading; cursor: the poll's round-robin position; unreadable: key →
 *   UTF-8 bytes of a property that exists under a frame key but is no record this version reads (never indexed, never
 *   changed; see the header). Absent on a Frames object made elsewhere (tests): read it through `?.`.
 * @typedef {{ typeId: string, pic: number, face: string }} BlockReading   face: the minecraft:block_face state
 * @typedef {{ id: string, name: string, gameMode: string, permissionLevel: number }} PlayerReading
 *   gameMode: GameMode ('Survival', 'Adventure' …); permissionLevel: PlayerPermissionLevel (0 = Visitor).
 * @typedef {{ typeId: string, snap: unknown, pic: unknown, name?: string }} SlotReading   the raw filmcam:snap / filmcam:pic
 * @typedef {{ typeId: string, snap: string, pic: string, name?: string }} SnapshotItem   a snapshot item to create
 * @typedef {{ roll: unknown, fr: unknown, day: unknown }} Identity   a snapshot's identity: roll, fr, dev.day
 * @typedef {{
 *   readBlock(pos: FramePos): BlockReading | undefined,
 *   readSupport(pos: FramePos): "solid" | "air" | "liquid" | undefined,
 *   readPlayer(id: string): PlayerReading | undefined,
 *   readSlot(playerId: string, slot: number): SlotReading | undefined,
 *   hasFreeSlot(playerId: string): boolean,
 *   setPic(pos: FramePos, pic: number): void,
 *   clearSlot(playerId: string, slot: number): void,
 *   taker(pos: FramePos): string | undefined,
 *   give(playerId: string, item: SnapshotItem): boolean,
 *   drop(pos: FramePos, item: SnapshotItem): boolean,
 *   setAir(pos: FramePos): void,
 *   dropFrameItem(pos: FramePos): void,
 *   sound(pos: FramePos, id: string): void,
 *   log?(line: string): void,
 *   deferred?(what: string, pos: FramePos, err: unknown): void,
 * }} FrameEnv
 *   readBlock: undefined in an unloaded chunk (unknown); readSupport: block.isAir → 'air', isLiquid → 'liquid';
 *   readPlayer: undefined when the player left; taker: the nearest player within TAKER_NEAR who can take
 *   a snapshot (alive, a free slot, not view-only, no spectator); give: addItem → true when all was added (F18), false = a leftover
 *   (discarded, nothing dropped); drop: spawnItem at the frame centre → true when the item entity exists, false when
 *   nothing could be spawned (never throws; the record then stays); setAir: setBlockType('minecraft:air') (onBreak
 *   follows, deferred, and delivers the snapshot by the no-player path); dropFrameItem: one filmcam:photo_frame;
 *   setPic / setAir throw what the engine throws; deferred: a write of the poll or the support check that threw (the
 *   frame counts as unknown this round), for diagnostics only.
 * @typedef {{ type: "tap", pos: FramePos, playerId: string, held?: { slot: number, typeId: string, ident: Identity } }
 *   | { type: "hang", pos: FramePos, playerId: string, held: { slot: number, typeId: string, ident: Identity } }
 *   | { type: "take", pos: FramePos, playerId: string, ident?: Identity, admin?: boolean }
 *   | { type: "break", pos: FramePos, newTypeId: string, breakerId?: string }
 *   | { type: "pop", pos: FramePos }
 *   | { type: "poll", pos: FramePos }
 *   | { type: "clear", pos: FramePos }} FrameOp
 *   tap/hang held: the selected slot and the held item captured at the tap (typeId and snapshot identity);
 *   take ident: the snapshot the viewer showed (absent with admin: /filmcam:frames n); break: onBreak's e.block type
 *   (the new block) and entitySource's player id; clear: the operator's deletion of a record this version cannot read.
 * @typedef {{ ok: boolean, outcome: string, msg?: { key: string, args?: string[] }, record?: FrameRecord, canTake?: boolean, playerId?: string }} FrameResult
 *   outcome: view | hung | taken | delivered | dropped | replaced | popped | removed | repaired | ok | cleared and the
 *   refusals gone | stale | occupied | empty | hint | view_only | limit | damaged | inv_full | supported | unknown |
 *   wrong_once | kept (the snapshot had to drop but nothing could be spawned: the record stays, the poll retries) |
 *   waiting (the frame or its wall is gone and nobody near can take the snapshot: the record stays, the poll tries again) |
 *   rights (the engine's adminTake for a caller who is no operator) | unreadable (a record this version cannot read
 *   lies at the frame's place: nothing was changed — ok false for a tap, a hang, a take and the poll, ok true for a
 *   break, whose frame is gone while the record stays) | readable (clear: the record reads, nothing was deleted).
 *   playerId: who gets msg when the operation names no player (the poll).
 */

// ── Keys, records, small rules ─────────────────────────────────────────────────

/**
 * 'filmcam:pf|<dim>|x|y|z'. Throws RangeError on a bad position (a bug).
 * @param {FramePos} pos
 */
export function frameKey(pos) {
    if (typeof pos.dim !== "string" || !pos.dim || pos.dim.includes("|")) throw new RangeError(`frames: bad dimension ${JSON.stringify(pos.dim)}`);
    if (![pos.x, pos.y, pos.z].every(Number.isInteger)) throw new RangeError(`frames: bad position ${pos.x} ${pos.y} ${pos.z}`);
    return `${FRAME_KEY_PREFIX}${pos.dim}|${pos.x}|${pos.y}|${pos.z}`;
}

/**
 * @param {unknown} key
 * @returns {FramePos | null}
 */
export function parseFrameKey(key) {
    if (typeof key !== "string" || !key.startsWith(FRAME_KEY_PREFIX)) return null;
    const parts = key.slice(FRAME_KEY_PREFIX.length).split("|");
    if (parts.length !== 4 || !parts[0] || !parts.slice(1).every((p) => INT_RE.test(p))) return null;
    return { dim: parts[0], x: Number(parts[1]), y: Number(parts[2]), z: Number(parts[3]) };
}

/**
 * The pic state, clamped to 0..4 before BlockPermutation.resolve (spec §1: pic = 5 would resolve without a throw).
 * Not a finite number → 0; fractions are truncated.
 * @param {unknown} n
 */
export function clampPic(n) {
    if (typeof n !== "number" || !Number.isFinite(n)) return PIC_EMPTY;
    return Math.min(PIC_MAX, Math.max(PIC_EMPTY, Math.trunc(n)));
}

/** The pic the record asks for: its process, or 0 without a record. @param {FrameRecord | null | undefined} rec */
export function expectedPic(rec) {
    return rec ? PIC_OF_PROCESS[rec.snap.p] ?? PIC_EMPTY : PIC_EMPTY;
}

/** @param {unknown} x @returns {x is Record<string, any>} */
const isObject = (x) => typeof x === "object" && x !== null && !Array.isArray(x);

/** @param {unknown} typeId */
export function isSnapshotType(typeId) {
    return typeof typeId === "string" && SNAPSHOT_TYPES.includes(typeId);
}

/**
 * A record from its property value, checked lightly (v1, a known process, the id matching it, a P1, P2 or P3 picture, the
 * hanger); null when missing or unreadable. The viewer decodes the picture itself (codec.decodePhotoFrameRecord).
 * @param {unknown} raw
 * @returns {FrameRecord | null}
 */
export function readRecord(raw) {
    if (typeof raw !== "string") return null;
    let r;
    try {
        r = JSON.parse(raw);
    } catch {
        return null;
    }
    if (!isObject(r) || r.v !== 1 || !isObject(r.snap) || r.snap.v !== 1) return null;
    if (typeof r.snap.p !== "string" || !Object.prototype.hasOwnProperty.call(SNAPSHOT_IDS, r.snap.p) || r.id !== SNAPSHOT_IDS[r.snap.p]) return null;
    if (pictureFormat(r.pic) === null || typeof r.by !== "string" || typeof r.byId !== "string") return null;
    if (r.name !== undefined && typeof r.name !== "string") return null;
    return /** @type {FrameRecord} */ (r);
}

/**
 * A snapshot's identity (roll, fr, dev.day) from its filmcam:snap value or object.
 * @param {unknown} snap
 * @returns {Identity | null}
 */
export function identityOf(snap) {
    let s = snap;
    if (typeof snap === "string") {
        try {
            s = JSON.parse(snap);
        } catch {
            return null;
        }
    }
    if (!isObject(s)) return null;
    return { roll: s.roll, fr: s.fr, day: isObject(s.dev) ? s.dev.day : undefined };
}

/** @param {Identity | null | undefined} a @param {Identity | null | undefined} b */
export function sameIdentity(a, b) {
    return !!a && !!b && a.roll === b.roll && a.fr === b.fr && a.day === b.day;
}

/**
 * Adventure players, spectators and Visitors only look at frames (decision 10, spec §11).
 * @param {{ gameMode?: string, permissionLevel?: number }} p
 */
export function isViewOnly(p) {
    const gm = String(p.gameMode ?? "").toLowerCase();
    return gm === "adventure" || gm === "spectator" || p.permissionLevel === 0;
}

/**
 * The support: the block the frame was placed against = its position minus the normal of its block_face.
 * @param {FramePos} pos
 * @param {string} face
 * @returns {FramePos | null} null for a face a frame can't have
 */
export function supportOf(pos, face) {
    const n = Object.prototype.hasOwnProperty.call(FACE_NORMALS, face) ? FACE_NORMALS[face] : null;
    return n ? { dim: pos.dim, x: pos.x - n.x, y: pos.y - n.y, z: pos.z - n.z } : null;
}

/**
 * Where a frame supported by a removed block would be (afterEvents.playerBreakBlock / blockExplode, 1 tick later):
 * the four side neighbours, each with the block_face it must have to hang on that block.
 * @param {FramePos} removed
 * @returns {{ pos: FramePos, face: string }[]}
 */
export function neighbourFrames(removed) {
    return Object.entries(FACE_NORMALS).map(([face, n]) => ({ pos: { dim: removed.dim, x: removed.x + n.x, y: removed.y + n.y, z: removed.z + n.z }, face }));
}

/**
 * The vanilla item frame rule (decision 16) for a tap on a block while holding an item: exposed film, and a camera
 * whose film holds frames (film.n ≥ 1), are refused (their frames live in the world store, invisible to the sweep
 * inside a vanilla frame); a snapshot passes with a one-time hint — also one whose picture this version cannot read:
 * the item carries its data byte for byte (F17), nothing of it lives in the store; anything else passes.
 * (The press router has the live copy of this rule: core/press.js with item_data camFilmShot.)
 * @param {string} blockTypeId
 * @param {string} itemTypeId
 * @param {unknown} [camRaw] the camera's filmcam:cam property
 * @returns {{ action: "pass" } | { action: "refuse" | "hint", msg: string }}
 *   refuse: cancel the interaction + the hint; hint: don't cancel, show the hint once.
 */
export function vanillaFrameRule(blockTypeId, itemTypeId, camRaw) {
    if (!VANILLA_FRAMES.includes(blockTypeId)) return { action: "pass" };
    if (itemTypeId === "filmcam:exposed_film") return { action: "refuse", msg: MSG.vframeRefused };
    if (itemTypeId === "filmcam:camera") {
        let cam;
        try {
            cam = typeof camRaw === "string" ? JSON.parse(camRaw) : undefined;
        } catch {
            cam = undefined;
        }
        const n = isObject(cam) && isObject(cam.film) ? cam.film.n : 0;
        return Number.isInteger(n) && n >= 1 ? { action: "refuse", msg: MSG.vframeRefused } : { action: "pass" };
    }
    if (isSnapshotType(itemTypeId)) return { action: "hint", msg: MSG.vframeSnapshot };
    return { action: "pass" };
}

/**
 * The snapshot item a record turns back into (setDynamicProperties({snap, pic}) + lore + nameTag).
 * @param {FrameRecord} rec
 * @returns {SnapshotItem}
 */
export function snapshotItem(rec) {
    /** @type {SnapshotItem} */
    const item = { typeId: rec.id, snap: JSON.stringify(rec.snap), pic: rec.pic };
    if (rec.name !== undefined) item.name = rec.name;
    return item;
}

/** The bytes a name adds to a record besides its JSON string: ',"name":' (codec.encodePhotoFrameRecord's layout). */
const NAME_KEY_BYTES = 8;

/**
 * The record JSON a hang writes (codec.encodePhotoFrameRecord: the full decode of a P1 or P2 picture, ≈ 1 ms — one the
 * viewer could not show is never hung; a P3 is checked by its prefix, size sign and signs only, since opening one takes
 * tens of ms and this encodes up to three times: a damaged one hangs, stays whole and reads 'damaged' in the viewer), or
 * null for a snapshot no record can hold (a bad snap, a picture that doesn't decode).
 * A name tag that would push the record over its cap (8,000 bytes with P1, 12,288 with P2, 18,432 with P3: up to 255 characters next to
 * a worst-case picture, p1-notes) is shortened to the longest start that fits (whole code points), or left out; the
 * snapshot itself is never refused for its name.
 * @param {{ id: string, snap: Record<string, any>, pic: string, name?: string, by: string, byId: string }} rec
 * @returns {{ json: string, name?: string } | null} name: the name the record carries (absent: none)
 */
export function encodeHangRecord(rec) {
    /** @param {string | undefined} name */
    const encode = (name) => {
        try {
            return encodePhotoFrameRecord({ id: rec.id, snap: /** @type {any} */ (rec.snap), pic: rec.pic, name, by: rec.by, byId: rec.byId });
        } catch {
            return null;
        }
    };
    if (rec.name === undefined) {
        const json = encode(undefined);
        return json === null ? null : { json };
    }
    const full = encode(rec.name);
    if (full !== null) return { json: full, name: rec.name };
    const bare = encode(undefined);
    if (bare === null) return null; // the snapshot itself is bad, not its name
    const room = photoFrameRecordMax(rec.pic) - utf8Bytes(bare) - NAME_KEY_BYTES;
    const cps = Array.from(rec.name);
    /** @param {number} n */
    const fits = (n) => utf8Bytes(JSON.stringify(cps.slice(0, n).join(""))) <= room;
    let lo = 0, hi = cps.length - 1; // the longest fitting start; the whole name did not fit
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (fits(mid)) lo = mid;
        else hi = mid - 1;
    }
    if (lo > 0) {
        const name = cps.slice(0, lo).join("");
        const json = encode(name); // the encoder still asserts the record's cap
        if (json !== null) return { json, name };
    }
    return { json: bare };
}

// ── The index ──────────────────────────────────────────────────────────────────

/**
 * Build the index from the property ids (worldLoad, script start after /reload).
 * @param {KV} kv
 * @returns {{ frames: Frames, damaged: string[] }} damaged: keys whose record is unreadable (not indexed, kept in
 *   frames.unreadable: nothing is hung over such a frame and a break leaves the record, see the header).
 */
export function loadFrames(kv) {
    /** @type {Frames} */
    const fs = { kv, index: new Map(), wrong: new Map(), cursor: 0, unreadable: new Map() };
    const damaged = [];
    for (const key of kv.ids()) {
        if (!parseFrameKey(key)) continue;
        const raw = kv.get(key);
        const rec = readRecord(raw);
        if (rec) fs.index.set(key, { byId: rec.byId, by: rec.by, bytes: utf8Bytes(/** @type {string} */ (raw)), pic: expectedPic(rec) });
        else {
            damaged.push(key);
            noteUnreadable(fs, key, raw);
        }
    }
    return { frames: fs, damaged };
}

/** The UTF-8 bytes of a property value (0 for one that is no string). @param {unknown} raw */
const rawBytes = (raw) => (typeof raw === "string" ? utf8Bytes(raw) : 0);

/**
 * Remember that the property under `key` exists but is no record this version reads: out of the index (the caps, the
 * poll, the list), into Frames.unreadable. Nothing is written.
 * @param {Frames} fs @param {string} key @param {unknown} raw the property's value (not undefined)
 */
function noteUnreadable(fs, key, raw) {
    fs.index.delete(key);
    fs.wrong.delete(key);
    const map = (fs.unreadable ??= new Map());
    if (!map.has(key)) map.set(key, rawBytes(raw));
}

/**
 * Whether a property EXISTS under `key` although no record could be read from it (call it only after readRecord gave
 * null): then it is remembered (noteUnreadable) and the caller must leave it alone. false: there is no property.
 * @param {Frames} fs @param {string} key
 */
function unreadableAt(fs, key) {
    const raw = fs.kv.get(key);
    if (raw === undefined) {
        fs.unreadable?.delete(key);
        return false;
    }
    noteUnreadable(fs, key, raw);
    return true;
}

/** Records this version cannot read (they are in no cap and no poll). @param {Frames} fs */
export function unreadableCount(fs) {
    return fs.unreadable?.size ?? 0;
}

/** @param {Frames} fs */
export function frameCount(fs) {
    return fs.index.size;
}

/** @param {Frames} fs @param {string} byId */
export function hangerCount(fs, byId) {
    let n = 0;
    for (const e of fs.index.values()) if (e.byId === byId) n++;
    return n;
}

/**
 * Room for one more record: < FRAME_MAX world-wide and < FRAME_MAX_PER_HANGER for the hanger.
 * @param {Frames} fs
 * @param {string} byId
 * @returns {{ ok: true } | { ok: false, limit: number }}  limit: 'Photo Frame limit reached: N'
 */
export function capCheck(fs, byId) {
    if (frameCount(fs) >= FRAME_MAX) return { ok: false, limit: FRAME_MAX };
    if (hangerCount(fs, byId) >= FRAME_MAX_PER_HANGER) return { ok: false, limit: FRAME_MAX_PER_HANGER };
    return { ok: true };
}

/**
 * The next keys of the poll, round-robin over the indexed records (POLL_BATCH per POLL_EVERY_TICKS).
 * @param {Frames} fs
 * @param {number} [n]
 */
export function nextPollKeys(fs, n = POLL_BATCH) {
    const keys = [...fs.index.keys()].sort();
    if (!keys.length) return [];
    const count = Math.min(n, keys.length);
    const start = fs.cursor % keys.length;
    const out = [];
    for (let k = 0; k < count; k++) out.push(keys[(start + k) % keys.length]);
    fs.cursor = (start + count) % keys.length;
    return out;
}

/** @param {[string, unknown]} a @param {[string, unknown]} b */
const byKey = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

/**
 * /filmcam:frames: the list (n from 1, dimension, x y z, hanger, size); /filmcam:frames n takes entry n.
 * With `unreadable` the records this version cannot read follow the readable ones (numbered on, `unreadable: true`, no
 * hanger): for such an entry "n" can only delete the record — the operator's choice (commitFrame "clear").
 * @param {Frames} fs
 * @param {{ unreadable?: boolean }} [o]
 * @returns {{ n: number, key: string, dim: string, x: number, y: number, z: number, by: string, byId: string, bytes: number, unreadable?: true }[]}
 */
export function frameList(fs, o = {}) {
    /** @type {ReturnType<typeof frameList>} */
    const list = [...fs.index].sort(byKey).map(([key, e], k) => {
        const pos = /** @type {FramePos} */ (parseFrameKey(key));
        return { n: k + 1, key, ...pos, by: e.by, byId: e.byId, bytes: e.bytes };
    });
    if (o.unreadable === true) {
        for (const [key, bytes] of [...(fs.unreadable ?? [])].sort(byKey)) {
            const pos = parseFrameKey(key);
            if (pos) list.push({ n: list.length + 1, key, ...pos, by: "", byId: "", bytes, unreadable: true });
        }
    }
    return list;
}

/**
 * /filmcam:status: frames/FRAME_MAX and the records' bytes; unreadable / unreadableBytes: records this version cannot
 * read (in no cap).
 * @param {Frames} fs
 */
export function frameStatus(fs) {
    let bytes = 0;
    for (const e of fs.index.values()) bytes += e.bytes;
    let unreadableBytes = 0;
    for (const b of (fs.unreadable ?? new Map()).values()) unreadableBytes += b;
    return { frames: fs.index.size, max: FRAME_MAX, perHanger: FRAME_MAX_PER_HANGER, bytes, unreadable: unreadableCount(fs), unreadableBytes };
}

/**
 * beforeEvents.playerBreakBlock on our frame (read-only): a full frame while the breaker has no free slot → cancel
 * with 'Make room in your inventory' (decision 14). Otherwise onBreak delivers the snapshot to the breaker.
 * @param {Frames} fs
 * @param {FramePos} pos
 * @param {boolean} hasFreeSlot
 * @returns {{ cancel: false } | { cancel: true, msg: string }}
 */
export function breakGuard(fs, pos, hasFreeSlot) {
    return fs.index.has(frameKey(pos)) && !hasFreeSlot ? { cancel: true, msg: MSG.invFull } : { cancel: false };
}

// ── commitFrame ────────────────────────────────────────────────────────────────

/** @param {string} key @param {string} [arg] @returns {{ key: string, args?: string[] }} */
const msg = (key, arg) => (arg === undefined ? { key } : { key, args: [arg] });

/** @param {Frames} fs @param {string} key */
const recordAt = (fs, key) => readRecord(fs.kv.get(key));

/** @param {Frames} fs @param {string} key */
function deleteRecord(fs, key) {
    fs.kv.set(key, undefined);
    fs.index.delete(key);
    fs.wrong.delete(key);
    fs.unreadable?.delete(key);
}

/** The refusal for a frame whose record this version cannot read: nothing was changed. @returns {FrameResult} */
const unreadable = () => ({ ok: false, outcome: "unreadable", msg: msg(MSG.unreadable) });

/** @param {FrameEnv} env @param {FramePos} pos */
function ourBlock(env, pos) {
    const b = env.readBlock(pos);
    return b && b.typeId === FRAME_BLOCK ? b : null;
}

/** @param {FrameEnv} env @param {FramePos} pos @param {BlockReading} b */
function supportGone(env, pos, b) {
    const sp = supportOf(pos, b.face);
    if (!sp) return false;
    const s = env.readSupport(sp);
    return s === "air" || s === "liquid";
}

/**
 * Set pic to what the record asks for, if it differs. @returns {boolean} changed
 * @param {FrameEnv} env @param {FramePos} pos @param {BlockReading} b @param {FrameRecord | null} rec
 */
function repair(env, pos, b, rec) {
    const want = expectedPic(rec);
    if (b.pic === want) return false;
    env.setPic(pos, want);
    return true;
}

/**
 * A block write of the poll or the support check, which run with no player nearby: the engine refuses block writes in
 * a chunk that is loaded but not ticking (S16 kit fact: setBlockType throws "not loaded and ticking" while
 * isChunkLoaded() is true). Such a refusal is no failure — the frame counts as unknown this round, like an unloaded
 * chunk, and a later round retries; env.deferred hears of it.
 * @param {FrameEnv} env @param {string} what @param {FramePos} pos @param {() => void} write
 * @returns {boolean} written
 */
function softWrite(env, what, pos, write) {
    try {
        write();
        return true;
    } catch (e) {
        env.deferred?.(what, pos, e);
        return false;
    }
}

/**
 * May a frame come off its missing wall now? A full one stays up until somebody near can take its snapshot: until then it
 * is looked at, taken from and broken like any other.
 * @param {Frames} fs @param {string} key @param {FrameEnv} env @param {FramePos} pos @param {NonNullable<ReturnType<typeof ourBlock>>} b
 */
function popsNow(fs, key, env, pos, b) {
    return supportGone(env, pos, b) && (!recordAt(fs, key) || env.taker(pos) !== undefined);
}

/**
 * The pop (decision 22): setAir (onBreak then drops the snapshot), the frame item, the break sound.
 * @param {FrameEnv} env @param {FramePos} pos
 * @param {boolean} [soft] the poll / the support check: a refused setAir → "unknown", nothing else happens
 * @returns {FrameResult}
 */
function doPop(env, pos, soft = false) {
    if (!soft) env.setAir(pos);
    else if (!softWrite(env, "pop", pos, () => env.setAir(pos))) return { ok: false, outcome: "unknown" };
    env.dropFrameItem(pos);
    env.sound(pos, SOUND.pop);
    return { ok: true, outcome: "popped" };
}

/**
 * The one read → check → mutate for a Photo Frame (inside system.run). See FrameOp for the operations.
 * - tap: lost support → pop; a record → the viewer (canTake unless view-only); an empty frame + a snapshot → hang
 *   (view-only: 'You can only look here'); an empty frame showing a picture (pic without a record, e.g. /clone) →
 *   repaired + 'This frame is empty'; otherwise 'Hold a Snapshot to hang it here'. Every tap repairs pic — except
 *   over a record this version cannot read: "unreadable" ('This frame needs a newer Film Camera version'), whatever is
 *   held, and neither the record nor the block's look is touched (hang and take answer the same).
 * - hang: re-reads the block, support, rights, record (must be absent), the slot captured at the tap (typeId and
 *   snapshot identity unchanged) and the caps; then encodes the record (the full picture decode: a damaged snapshot is
 *   refused with 'This snapshot is damaged'; a name tag too long for the record's cap is shortened), writes it, sets pic,
 *   clears exactly that slot.
 * - take: the same snapshot identity the viewer showed, a free slot, then give → delete the record → pic 0. A
 *   leftover or no room → 'Make room in your inventory' and nothing changes (decision 14).
 * - break (onBreak; e.block is already the new block): replaced by itself → the record stays, pic repaired; else the
 *   snapshot goes to the breaker (entitySource), or drops at the frame (no player, or a leftover: decision 19), then
 *   the record is deleted — unless nothing could be spawned: "kept", or nobody is near who could take it (a
 *   break with no player): "waiting"; the record stays and the poll hands the snapshot over.
 *   A record this version cannot read STAYS where it is ("unreadable", ok: the frame is gone, with 'The snapshot stays
 *   here for a newer version' for a breaker): no snapshot can be made of it, and deleting it would lose the picture.
 * - pop (decision 22, the support check): our frame whose support is air or liquid → setAir (onBreak then drops the
 *   snapshot) + the frame item + block.itemframe.break; a refused setAir → unknown.
 * - poll: unloaded → unknown; not our frame → the no-player removal after two wrong readings ≥ 3 ticks apart (a
 *   foreign setPermutation; a frame an older version broke, which kept the record it could not read; a break nobody
 *   was near): the snapshot goes into the inventory of the nearest player who can take it, who is told; nobody:
 *   "waiting", retried at the next reading; support gone → the same wait for a full frame, then
 *   pop; else pic repaired (refused writes → unknown). A frame placed over an orphan record adopts it ("repaired" with
 *   the record). An indexed record that no longer reads leaves the index and stays ("unreadable"); one that is gone
 *   leaves the index.
 * - clear (an operator, /filmcam:frames n on an entry the list marks unreadable): deletes a record this version
 *   cannot read — and only such a one ("readable": it reads, nothing deleted; "gone": no property) — and sets a frame
 *   still standing there to the empty look. The one deliberate exception to "never destroy what this version can't read".
 * @param {Frames} fs
 * @param {FrameOp} op
 * @param {FrameEnv} env
 * @param {number} now the current tick (the poll's wrong readings)
 * @returns {FrameResult}
 */
export function commitFrame(fs, op, env, now) {
    const key = frameKey(op.pos);
    switch (op.type) {
        case "tap": return tap(fs, key, op, env);
        case "hang": return hang(fs, key, op, env);
        case "take": return take(fs, key, op, env);
        case "break": return onBreak(fs, key, op, env);
        case "pop": {
            const b = ourBlock(env, op.pos);
            if (!b) return { ok: false, outcome: "gone" };
            if (!supportGone(env, op.pos, b)) return { ok: false, outcome: "supported" };
            if (popsNow(fs, key, env, op.pos, b)) return doPop(env, op.pos, true);
            return { ok: false, outcome: "waiting", record: recordAt(fs, key) ?? undefined };
        }
        case "poll": return poll(fs, key, op.pos, env, now);
        case "clear": return clear(fs, key, op.pos, env);
        default: return { ok: false, outcome: "unknown_op" };
    }
}

/**
 * @param {Frames} fs @param {string} key @param {Extract<FrameOp, { type: "tap" }>} op @param {FrameEnv} env
 * @returns {FrameResult}
 */
function tap(fs, key, op, env) {
    const b = ourBlock(env, op.pos);
    if (!b) return { ok: false, outcome: "gone" };
    if (popsNow(fs, key, env, op.pos, b)) return doPop(env, op.pos);
    const p = env.readPlayer(op.playerId);
    if (!p) return { ok: false, outcome: "gone" };
    const rec = recordAt(fs, key);
    if (!rec && unreadableAt(fs, key)) return unreadable(); // not empty: nothing is hung over it, its look stays
    const showedPic = b.pic !== PIC_EMPTY;
    repair(env, op.pos, b, rec);
    const viewOnly = isViewOnly(p);
    if (rec) return { ok: true, outcome: "view", record: rec, canTake: !viewOnly };
    const snapshotInHand = !!op.held && isSnapshotType(op.held.typeId);
    if (snapshotInHand && viewOnly) return { ok: false, outcome: "view_only", msg: msg(MSG.viewOnly) };
    if (snapshotInHand && op.held) return hang(fs, key, { type: "hang", pos: op.pos, playerId: op.playerId, held: op.held }, env);
    if (showedPic) return { ok: false, outcome: "empty", msg: msg(MSG.empty) };
    return { ok: false, outcome: "hint", msg: msg(MSG.hold) };
}

/**
 * @param {Frames} fs @param {string} key @param {Extract<FrameOp, { type: "hang" }>} op @param {FrameEnv} env
 * @returns {FrameResult}
 */
function hang(fs, key, op, env) {
    const b = ourBlock(env, op.pos);
    if (!b) return { ok: false, outcome: "gone" };
    if (popsNow(fs, key, env, op.pos, b)) return doPop(env, op.pos);
    const p = env.readPlayer(op.playerId);
    if (!p) return { ok: false, outcome: "gone" };
    if (isViewOnly(p)) return { ok: false, outcome: "view_only", msg: msg(MSG.viewOnly) };
    const existing = recordAt(fs, key);
    if (existing) {
        repair(env, op.pos, b, existing);
        return { ok: false, outcome: "occupied" }; // someone else hung first
    }
    if (unreadableAt(fs, key)) return unreadable(); // never over a record this version cannot read
    const held = op.held;
    if (!held || !isSnapshotType(held.typeId)) return { ok: false, outcome: "hint", msg: msg(MSG.hold) };
    const slot = env.readSlot(op.playerId, held.slot);
    if (!slot || slot.typeId !== held.typeId) return { ok: false, outcome: "stale" };
    let snap;
    try {
        snap = typeof slot.snap === "string" ? JSON.parse(slot.snap) : undefined;
    } catch {
        snap = undefined;
    }
    if (!sameIdentity(identityOf(snap), held.ident)) {
        if (isObject(snap)) return { ok: false, outcome: "stale" };
        return { ok: false, outcome: "damaged", msg: msg(MSG.damaged) };
    }
    const cap = capCheck(fs, p.id);
    if (cap.ok === false) return { ok: false, outcome: "limit", msg: msg(MSG.limit, String(cap.limit)) };
    // one full P1 decode, inside the encoder (a damaged picture, a bad snap or a picture of another process is refused)
    const enc = typeof slot.pic === "string" && isObject(snap) && typeof slot.typeId === "string"
        ? encodeHangRecord({ id: slot.typeId, snap, pic: slot.pic, name: slot.name, by: p.name, byId: p.id })
        : null;
    if (!enc) return { ok: false, outcome: "damaged", msg: msg(MSG.damaged) };
    const json = enc.json;
    /** @type {FrameRecord} */
    const rec = { v: 1, id: slot.typeId, snap, pic: /** @type {string} */ (slot.pic), by: p.name, byId: p.id };
    if (enc.name !== undefined) rec.name = enc.name;
    if (enc.name !== slot.name) env.log?.(`photo frame ${key}: the snapshot's name was ${enc.name === undefined ? "left out" : "shortened"} to fit the record (${photoFrameRecordMax(slot.pic)} bytes)`);
    fs.kv.set(key, json);
    fs.index.set(key, { byId: p.id, by: p.name, bytes: utf8Bytes(json), pic: expectedPic(rec) });
    fs.wrong.delete(key);
    env.setPic(op.pos, expectedPic(rec));
    env.clearSlot(op.playerId, held.slot);
    env.sound(op.pos, SOUND.add);
    return { ok: true, outcome: "hung", record: rec };
}

/**
 * @param {Frames} fs @param {string} key @param {Extract<FrameOp, { type: "take" }>} op @param {FrameEnv} env
 * @returns {FrameResult}
 */
function take(fs, key, op, env) {
    const admin = !!op.admin;
    const b = ourBlock(env, op.pos);
    if (!b && !admin) return { ok: false, outcome: "gone" };
    if (b && !admin && popsNow(fs, key, env, op.pos, b)) return doPop(env, op.pos);
    const p = env.readPlayer(op.playerId);
    if (!p) return { ok: false, outcome: "gone" };
    if (!admin && isViewOnly(p)) return { ok: false, outcome: "view_only", msg: msg(MSG.viewOnly) };
    const rec = recordAt(fs, key);
    if (!rec) {
        if (unreadableAt(fs, key)) return unreadable(); // no snapshot can be made of it: it stays
        if (b) repair(env, op.pos, b, null);
        return { ok: false, outcome: "empty", msg: msg(MSG.empty) };
    }
    if (!admin && !sameIdentity(identityOf(rec.snap), op.ident)) {
        if (b) repair(env, op.pos, b, rec);
        return { ok: false, outcome: "stale" }; // another snapshot hangs here now
    }
    if (!env.hasFreeSlot(p.id) || !env.give(p.id, snapshotItem(rec))) return { ok: false, outcome: "inv_full", msg: msg(MSG.invFull) };
    deleteRecord(fs, key);
    if (b) {
        env.setPic(op.pos, PIC_EMPTY);
        env.sound(op.pos, SOUND.remove);
    }
    return { ok: true, outcome: "taken", record: rec };
}

/**
 * @param {Frames} fs @param {string} key @param {Extract<FrameOp, { type: "break" }>} op @param {FrameEnv} env
 * @returns {FrameResult}
 */
function onBreak(fs, key, op, env) {
    const rec = recordAt(fs, key);
    const kept = !rec && unreadableAt(fs, key); // a record this version cannot read: it outlives its frame
    if (op.newTypeId === FRAME_BLOCK) {
        if (kept) return { ok: true, outcome: "replaced" }; // …and the new frame's look is not ours to set
        env.setPic(op.pos, expectedPic(rec)); // replaced by itself: the record stays
        return rec ? { ok: true, outcome: "replaced", record: rec } : { ok: true, outcome: "replaced" };
    }
    if (!rec) {
        if (!kept) return { ok: true, outcome: "empty" };
        env.log?.(`photo frame ${key} removed ${op.breakerId ? "by a player" : "with no player"}: its record can't be read by this version and stays (${fs.unreadable?.get(key) ?? 0} bytes) — a newer Film Camera version may read it`);
        return op.breakerId ? { ok: true, outcome: "unreadable", msg: msg(MSG.kept) } : { ok: true, outcome: "unreadable" };
    }
    const item = snapshotItem(rec);
    if (op.breakerId && env.give(op.breakerId, item)) {
        deleteRecord(fs, key);
        return { ok: true, outcome: "delivered", record: rec };
    }
    // no player, or a leftover (decision 19): the snapshot drops at the frame — and only a snapshot that really dropped
    // ends the record (dup over loss: if nothing could be spawned, the record stays and the poll's wrong reading of the
    // block that replaced the frame hands it to a player near)
    if (!(op.breakerId && env.readPlayer(op.breakerId)) && env.taker(op.pos) === undefined) return { ok: false, outcome: "waiting", record: rec };
    if (!env.drop(op.pos, item)) return { ok: false, outcome: "kept", record: rec };
    env.log?.(`photo frame ${key} removed ${op.breakerId ? "by a player with a full inventory" : "with no player"}: snapshot dropped (${rec.snap.roll}/${rec.snap.fr}, hung by ${rec.by})`);
    deleteRecord(fs, key);
    return { ok: true, outcome: "dropped", record: rec };
}

/**
 * @param {Frames} fs @param {string} key @param {FramePos} pos @param {FrameEnv} env @param {number} now
 * @returns {FrameResult}
 */
function poll(fs, key, pos, env, now) {
    const entry = fs.index.get(key);
    if (!entry) return { ok: false, outcome: "no_record" };
    const b = env.readBlock(pos);
    if (b === undefined) return { ok: false, outcome: "unknown" }; // an unloaded chunk
    if (b.typeId !== FRAME_BLOCK) {
        const first = fs.wrong.get(key);
        if (first === undefined || now < first || now - first < WRONG_READING_GAP) {
            if (first === undefined || now < first) fs.wrong.set(key, now);
            return { ok: false, outcome: "wrong_once" };
        }
        const rec = recordAt(fs, key);
        if (!rec && unreadableAt(fs, key)) {
            // it no longer reads: out of the index, and it stays (nothing to drop, nothing deleted)
            env.log?.(`photo frame ${key} is gone (no onBreak): its record can't be read by this version and stays`);
            return { ok: false, outcome: "unreadable" };
        }
        const taker = rec ? env.taker(pos) : undefined;
        // nobody near, or the item did not go in whole: the record (and the first wrong reading) stays, the next visit retries
        if (rec && (taker === undefined || !env.give(taker, snapshotItem(rec)))) return { ok: false, outcome: "waiting", record: rec };
        deleteRecord(fs, key);
        env.log?.(`photo frame ${key} is gone: ${rec ? "snapshot handed to a player" : "no record was left"}`);
        return rec ? { ok: true, outcome: "removed", record: rec, msg: msg(MSG.handed), playerId: taker } : { ok: true, outcome: "removed" };
    }
    fs.wrong.delete(key);
    if (supportGone(env, pos, b)) {
        const rec = recordAt(fs, key), taker = rec ? env.taker(pos) : undefined;
        if (rec && taker === undefined) return { ok: false, outcome: "waiting", record: rec }; // stays up, as popsNow
        const r = doPop(env, pos, true);
        // the block's onBreak comes later and finds no record; an item that did not go in whole is left to it
        if (!r.ok || !rec || taker === undefined || !recordAt(fs, key) || !env.give(taker, snapshotItem(rec))) return r;
        deleteRecord(fs, key);
        env.log?.(`photo frame ${key} has lost its wall: snapshot handed to a player`);
        return { ...r, record: rec, msg: msg(MSG.handed), playerId: taker };
    }
    if (entry.pic === b.pic) return { ok: true, outcome: "ok" }; // the index knows the pic: no 3–8 KB record parse
    const rec = recordAt(fs, key);
    if (!rec) {
        if (unreadableAt(fs, key)) return { ok: false, outcome: "unreadable" }; // its look is not repaired to empty
        fs.index.delete(key); // the record is gone: an empty frame, no longer counted
    }
    const want = expectedPic(rec);
    entry.pic = want;
    if (b.pic === want) return { ok: true, outcome: "ok" };
    if (!softWrite(env, "repair", pos, () => env.setPic(pos, want))) return { ok: false, outcome: "unknown" };
    return rec ? { ok: true, outcome: "repaired", record: rec } : { ok: true, outcome: "repaired" };
}

/**
 * The operator's deletion of a record this version cannot read (see commitFrame). Never a readable record.
 * @param {Frames} fs @param {string} key @param {FramePos} pos @param {FrameEnv} env
 * @returns {FrameResult}
 */
function clear(fs, key, pos, env) {
    const raw = fs.kv.get(key);
    if (raw === undefined) {
        fs.unreadable?.delete(key);
        return { ok: false, outcome: "gone" };
    }
    if (readRecord(raw)) return { ok: false, outcome: "readable" };
    const bytes = rawBytes(raw);
    deleteRecord(fs, key);
    env.log?.(`photo frame ${key}: its unreadable record (${bytes} bytes) was deleted by an operator`);
    // a frame still standing there is empty now (a write the engine refuses with no player nearby: the next tap repairs it)
    const b = ourBlock(env, pos);
    if (b && b.pic !== PIC_EMPTY) softWrite(env, "clear", pos, () => env.setPic(pos, PIC_EMPTY));
    return { ok: true, outcome: "cleared" };
}
