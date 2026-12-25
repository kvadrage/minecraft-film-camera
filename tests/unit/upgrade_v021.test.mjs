// The upgrade from the beta 0.2.1: GENUINE v0.2.1 data through today's readers and writers (the twin of upgrade.test.mjs).
//
// fixtures/world_v021.json holds strings the pack of tag v0.2.1-beta wrote on BDS 1.26.66.1 (see its _about) and that version's own
// development of the frames in it: no test may regenerate it. A frame 0.2.1 stored (R1) keeps developing with core/develop.js, never
// with 0.3's new drawing, so its picture must be 0.2.1's to the last pixel and its snapshot's text to the last byte.
// The same on a server, and the way back: tests/e2e/run-upgrade.sh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { decodeStoreFrame, encodeStoreFrame, decodeSnapshot, encodeSnapshotP2, decodePhotoFrameRecord, pictureFormat, SNAPSHOT_IDS } from "../../src/behavior_pack/scripts/core/codec.js";
import { parseCam, serializeCam, camUndeveloped, camLore, parseFilmData, serializeFilm, filmLore, checkSnapshotItem, snapLore } from "../../src/behavior_pack/scripts/core/item_data.js";
import { memoryKV, loadStore, rollInfo, readFrame, storedFrames, commitStoreFrame, decodeRollRecord, encodeRollRecord, frameKey, rollKey, parseKey, setCode } from "../../src/behavior_pack/scripts/core/film_store.js";
import { develop, PROCESSES } from "../../src/behavior_pack/scripts/core/develop.js";
import { snapshotSnap } from "../../src/behavior_pack/scripts/core/darkroom.js";
import { readRecord, loadFrames, snapshotItem, encodeHangRecord, expectedPic, frameCount, unreadableCount } from "../../src/behavior_pack/scripts/core/frames.js";
import { parseStored, serializeSettings, SETTINGS_PROPERTY } from "../../src/behavior_pack/scripts/core/settings.js";

const read = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const FX = read("world_v021.json"), I = FX.items;
const FRAMES = { ...FX.before, ...Object.fromEntries(Object.entries(FX.world).filter(([k]) => k.startsWith("filmcam:fr|"))) };
const HUNG = Object.entries(FX.world).filter(([k]) => k.startsWith("filmcam:pf|"));
const SNAPS = [I.snapshotBw, I.snapshotColor, I.snapshotNight, I.snapshotIr];
const print = (o) => createHash("sha1").update(Buffer.from(o.buffer, o.byteOffset, o.byteLength)).digest("hex").slice(0, 16);
const opened = (raw) => { const f = /** @type {any} */ (decodeStoreFrame(raw)); assert.equal(f.ok, true, f.reason); return f; };
/** The world's store, and every write into it. */
function planted() {
    const kv = memoryKV(), writes = [], set = kv.set;
    for (const [k, v] of Object.entries(FX.world)) kv.map.set(k, v);
    kv.set = (k, v) => { writes.push(k); set(k, v); };
    return { kv, writes };
}

test("the fixture is v0.2.1's: R1 frames of 160×120, P2 pictures, nothing of 0.3's", () => {
    const all = JSON.stringify(FX);
    for (const v03 of ["F1:", "P3:", '\\"set\\":']) assert.ok(!all.includes(v03), v03);
    assert.deepEqual(Object.keys(FX.developed).sort(), Object.keys(FRAMES).sort(), "0.2.1's development of every frame");
    for (const [k, raw] of Object.entries(FRAMES)) {
        assert.ok(raw.includes('"av":"0.2.1"},"px":"R1:'), k);
        assert.deepEqual([opened(raw).header.w, opened(raw).header.h], [160, 120]);
    }
    assert.deepEqual([...new Set(Object.values(FRAMES).map((r) => opened(r).header.mode))].sort(), ["night", "plain", "thermal"]);
    assert.equal(HUNG.length, 4);
});

test("cameras and Exposed Films: read whole, written back byte for byte, their lore the lore they carry", () => {
    for (const [it, left] of /** @type {[any, number[]][]} */ ([[I.cameraHalf, [0, 1, 2, 3, 4]], [I.cameraPart, [3, 5]]])) {
        const raw = it.props["filmcam:cam"], c = /** @type {any} */ (parseCam(raw));
        assert.equal(serializeCam(c), raw);
        assert.deepEqual(camLore(c), it.lore);
        assert.deepEqual(camUndeveloped(c.film), left, "the frames still to develop");
    }
    for (const it of [I.film, I.filmPartial]) {
        const raw = it.props["filmcam:film"], f = /** @type {any} */ (parseFilmData(raw));
        assert.equal(serializeFilm(f), raw);
        assert.deepEqual(filmLore(f), it.lore);
    }
});

test("the store loads without a write, and a half-shot roll takes a film of today beside its old frames", () => {
    const { kv, writes } = planted(), r = loadStore(kv, 9000), s = r.store;
    assert.deepEqual([r.created, r.deleted, r.raised, r.damaged, r.orphanParts], [[], [], [], [], []]);
    assert.deepEqual(writes, []);
    const kept = Object.keys(FX.world).filter((k) => parseKey(k)?.type === "frame");
    assert.equal(storedFrames(s), kept.length);
    for (const [k, v] of Object.entries(FX.world)) if (parseKey(k)?.type === "roll") assert.equal(encodeRollRecord(/** @type {any} */ (decodeRollRecord(v)).record), v, k);
    const cam = /** @type {any} */ (parseCam(I.cameraHalf.props["filmcam:cam"])), { roll, n, by, byId, m } = cam.film;
    const film = read("photo_v03_stored.json").frames[0].json;
    assert.deepEqual(commitStoreFrame(s, { roll, itemN: n, frame: film, by: "Guest", byId: "-5", playerId: byId, playerName: by, now: 9100 }), { ok: true, i: 5, next: 6 });
    assert.deepEqual(new Set(writes.filter((k) => !k.startsWith(`${frameKey(roll, 5)}|`))), new Set([frameKey(roll, 5), rollKey(roll)]), "the new frame and the roll's record, no old key");
    for (const k of kept) assert.equal(kv.map.get(k), FX.world[k], k);
    assert.equal(rollInfo(s, roll)?.by, by, "the roll keeps its photographer");
    assert.equal(opened(readFrame(s, roll, 0)).film, undefined, "an old frame opens as words");
    assert.equal(typeof opened(readFrame(s, roll, 5)).film, "string", "the new one as a film");
    assert.equal(serializeCam({ ...cam, film: { ...cam.film, n: 6, m: setCode(m, 5, "p1") } }), I.cameraHalf.props["filmcam:cam"].replace('"n":5,', '"n":6,').replace(`"m":"${m}"`, `"m":"${m}p1"`));
});

test("an old frame is read and written the same, and develops into 0.2.1's own picture in every process", () => {
    for (const [k, raw] of Object.entries(FRAMES)) {
        const f = opened(raw);
        assert.equal(encodeStoreFrame(f.header, f.words), raw, k);
        for (const p of PROCESSES) assert.equal(print(develop(f.words, f.header, /** @type {any} */ (p))), FX.developed[k][p], `${k}, ${p}`);
    }
});

test("the snapshots 0.2.1 made of its frames: today's darkroom writes the same item, to the byte", () => {
    const made = [...SNAPS.map((it) => [it.typeId, it.props["filmcam:snap"], it.props["filmcam:pic"]]), ...HUNG.map(([, v]) => { const r = JSON.parse(v); return [r.id, JSON.stringify(r.snap), r.pic]; })];
    assert.equal(made.length, 8);
    for (const [typeId, json, pic] of made) {
        const snap = JSON.parse(json), f = opened(FX.before[frameKey(snap.roll, snap.fr)]);
        const again = snapshotSnap({ process: snap.p, roll: snap.roll, i: snap.fr, header: f.header, by: snap.dev.by, byId: snap.dev.byId, day: snap.dev.day });
        const e = encodeSnapshotP2(again, develop(f.words, f.header, snap.p));
        assert.deepEqual([SNAPSHOT_IDS[/** @type {"bw"} */ (snap.p)], e.snap, e.pic, e.step], [typeId, json, pic, 0], `frame ${snap.fr}, ${snap.p}`);
    }
});

test("old snapshots open, pass the item's check and carry today's lore", () => {
    for (const it of SNAPS) {
        const snap = it.props["filmcam:snap"], pic = it.props["filmcam:pic"], d = /** @type {any} */ (decodeSnapshot(snap, pic));
        assert.equal(pictureFormat(pic), "P2");
        assert.deepEqual([d.ok, d.format, d.codes.length], [true, "P2", 160 * 120]);
        assert.deepEqual(checkSnapshotItem({ typeId: it.typeId, snap, pic }), JSON.parse(snap));
        assert.deepEqual(snapLore(JSON.parse(snap)), it.lore);
    }
});

test("Photo Frames: indexed without a write, the block shows their process, the item taken down hangs again as the same record", () => {
    const { kv, writes } = planted(), { frames, damaged } = loadFrames(kv);
    assert.deepEqual([damaged, writes, frameCount(frames), unreadableCount(frames)], [[], [], 4, 0]);
    for (const [k, raw] of HUNG) {
        const rec = /** @type {any} */ (readRecord(raw)), item = snapshotItem(rec), [x, y, z] = k.split("|").slice(2);
        assert.equal(/** @type {any} */ (decodePhotoFrameRecord(raw)).format, "P2");
        assert.equal(FX.blocks[`${x},${y},${z}`].states["filmcam:pic"], expectedPic(rec));
        assert.equal(encodeHangRecord({ id: item.typeId, snap: JSON.parse(item.snap), pic: item.pic, name: item.name, by: rec.by, byId: rec.byId })?.json, raw);
    }
    assert.deepEqual(HUNG.map(([, v]) => JSON.parse(v).name).filter(Boolean), ["Лето у реки"], "one was named on an anvil, in Russian");
});

test("the settings: read, and written back byte for byte", () => {
    const raw = FX.world[SETTINGS_PROPERTY], p = parseStored(raw);
    assert.deepEqual([p.ok, p.migrated, p.newer, p.values.captionCoords], [true, false, false, true]);
    assert.equal(serializeSettings(p.values, p.extra), raw);
});
