// core/item_data.js — the item data formats every engine area shares (spec §1, §7, §9, §14 item data sizes).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    CAM_DP, FILM_DP, SNAP_DP, PIC_DP, CAM_DATA_MAX, FILM_DATA_MAX, NAME_MAX, LORE_KEYS, capName, freshCam, parseCam,
    serializeCam, camFilmShot, camLore, parseFilmData, serializeFilm, filmLore, checkSnapshotItem, snapLore, dpMax,
    devList, camUndeveloped, withDev,
} from "../../src/behavior_pack/scripts/core/item_data.js";
import { utf8Bytes, encodeSnapshot, encodeSnapshotP2, SNAPSHOT_DATA_MAX, SNAPSHOT_P2_MAX, SNAPSHOT_P3_MAX, SNAPSHOT_IDS } from "../../src/behavior_pack/scripts/core/codec.js";
import { TC_GREY } from "../../src/behavior_pack/scripts/core/develop.js";
import { CAMERA_DP } from "../../src/behavior_pack/scripts/core/viewfinder.js";

const LONG_NAME = "\u{1F600}".repeat(40); // 40 four-byte characters: capped to NAME_MAX
const ID = "-4294967295123"; // a long player id

/** @param {Partial<import("../../src/behavior_pack/scripts/core/item_data.js").CamData>} [o] */
const cam = (o = {}) => ({ v: 1, id: "abcd1234", mode: "night", zoom: 1.5, film: { roll: "r0ll0001", n: 3, cap: 12, by: "Alex", byId: "-123", m: "p1n2t1" }, ...o });

test("keys and caps: the §14 item data sizes, the property names the spec uses", () => {
    assert.equal(CAM_DP, "filmcam:cam");
    assert.equal(FILM_DP, "filmcam:film");
    assert.equal(SNAP_DP, "filmcam:snap");
    assert.equal(PIC_DP, "filmcam:pic");
    assert.equal(CAM_DATA_MAX, 340, "v0.2: 300 + room for the dev list");
    assert.equal(FILM_DATA_MAX, 400);
    assert.equal(dpMax(CAM_DP), 340);
    assert.equal(dpMax(FILM_DP), 400);
    assert.equal(dpMax(SNAP_DP), SNAPSHOT_P3_MAX, "a single property is capped by the largest (P3) snapshot cap");
    assert.equal(dpMax(PIC_DP), SNAPSHOT_P3_MAX);
    assert.equal(dpMax("filmcam:other"), undefined);
    assert.equal(CAMERA_DP, CAM_DP, "core/viewfinder.js CAMERA_DP is the same property");
});

test("parseCam: no property = a fresh camera; present but unreadable = null (never overwritten)", () => {
    assert.deepEqual(parseCam(undefined), freshCam());
    assert.deepEqual(parseCam(""), freshCam());
    assert.deepEqual(freshCam(), { v: 1, id: "", mode: "plain", zoom: 1, film: null });
    assert.equal(parseCam("{not json"), null);
    assert.equal(parseCam(JSON.stringify({ v: 2, id: "abcd1234" })), null);
    assert.equal(parseCam(JSON.stringify([1, 2])), null);
    assert.equal(parseCam(JSON.stringify({ v: 1, film: { roll: "BAD" } })), null, "a broken film part never reads as 'no film'");
    assert.equal(parseCam(JSON.stringify({ v: 1, film: 5 })), null);
});

test("parseCam: normalizes mode, zoom, id, n ≤ cap, m ≤ 2·cap, names ≤ NAME_MAX code points", () => {
    const c = parseCam(JSON.stringify({ v: 1, id: "Bad Id", mode: "x", zoom: 3, film: { roll: "r0ll0001", n: 99, cap: 12, by: LONG_NAME, byId: 7, m: "p1".repeat(40) } }));
    assert.ok(c);
    assert.equal(c.id, "", "an id that is not 8 base36 characters is redrawn at the next raise");
    assert.equal(c.mode, "plain");
    assert.equal(c.zoom, 1);
    assert.equal(c.film?.n, 12);
    assert.equal(c.film?.m.length, 24);
    assert.equal(Array.from(c.film?.by ?? "").length, NAME_MAX);
    assert.equal(c.film?.byId, "", "a non-string id reads as unknown");
    assert.equal(parseCam(JSON.stringify({ v: 1, film: null }))?.film, null);
    assert.equal(parseCam(JSON.stringify({ v: 1, zoom: 1.5, mode: "thermal" }))?.zoom, 1.5);
});

test("serializeCam ↔ parseCam round trip; the worst case (a full dev list too) fits CAM_DATA_MAX; over the cap throws (never written)", () => {
    const c = cam();
    assert.deepEqual(parseCam(serializeCam(c)), c);
    const worst = cam({ mode: "thermal", film: { roll: "zzzzzzzz", n: 12, cap: 12, by: LONG_NAME, byId: ID, m: "t2".repeat(12), dev: [...Array(12).keys()] } });
    const json = serializeCam(worst);
    assert.ok(utf8Bytes(json) <= CAM_DATA_MAX, `${utf8Bytes(json)} B`);
    assert.ok(utf8Bytes(json) > 300, "v0.1's 300 B would not hold it");
    assert.throws(() => serializeCam(cam({ film: { roll: "r0ll0001", n: 1, cap: 12, by: "A", byId: "1", m: "x".repeat(400) } })), RangeError);
    assert.throws(() => serializeCam(cam({ film: { roll: "nope", n: 1, cap: 12, by: "A", byId: "1", m: "p1" } })), RangeError);
    assert.deepEqual(parseCam(serializeCam(freshCam())), freshCam());
});

test("CamFilm.dev (v0.2): parsed sorted and once each below cap, junk dropped; absent when empty — v0.1 JSON stays byte-identical", () => {
    const v01 = serializeCam(cam());
    assert.ok(!v01.includes("dev"), "no dev key without developed frames");
    const withMarks = cam({ film: { roll: "r0ll0001", n: 5, cap: 12, by: "Alex", byId: "-123", m: "p1p1p1p1p1", dev: [3, 0] } });
    const json = serializeCam(withMarks);
    assert.match(json, /"dev":\[0,3\]/, "sorted");
    assert.deepEqual(parseCam(json)?.film?.dev, [0, 3]);
    assert.deepEqual(parseCam(serializeCam(parseCam(json) ?? freshCam())), parseCam(json), "round trip");
    const junk = parseCam(JSON.stringify({ v: 1, film: { roll: "r0ll0001", n: 5, cap: 12, dev: [4, 4, -1, 12, 1.5, "2", 2] } }));
    assert.deepEqual(junk?.film?.dev, [2, 4], "duplicates, out-of-range and non-integer entries dropped");
    const notArray = parseCam(JSON.stringify({ v: 1, film: { roll: "r0ll0001", n: 5, cap: 12, dev: "0,1" } }));
    assert.ok(notArray && notArray.film && !("dev" in notArray.film), "a damaged dev is no reason to refuse the camera");
    assert.equal(parseCam(JSON.stringify({ v: 1, film: { roll: "r0ll0001", n: 2, cap: 12, dev: [] } }))?.film?.dev, undefined);
    assert.deepEqual(devList([5, 1, 1, 99], 12), [1, 5]);
    assert.deepEqual(devList(undefined, 12), []);
});

test("CamFilm.dev survives every writer's read-modify-write: the capture commit, the viewfinder's id/mode/zoom, the darkroom (withDev)", () => {
    const stored = serializeCam(cam({ film: { roll: "r0ll0001", n: 4, cap: 12, by: "Alex", byId: "-123", m: "p1p1p1p1", dev: [1, 2] } }));
    // area S's capture commit: { ...c, film: { ...c.film, n, m } } (engine/capture_area.js)
    const c1 = parseCam(stored);
    assert.ok(c1 && c1.film);
    const commit = serializeCam({ ...c1, film: { ...c1.film, n: 5, m: c1.film.m + "n2" } });
    assert.deepEqual(parseCam(commit)?.film?.dev, [1, 2]);
    // the viewfinder writes id / mode / zoom only (ctx.items.updateCam copies the film)
    const c2 = parseCam(commit);
    assert.ok(c2 && c2.film);
    const vf = serializeCam({ ...c2, film: { ...c2.film }, mode: "thermal", zoom: 2 });
    assert.deepEqual(parseCam(vf)?.film?.dev, [1, 2]);
    // the darkroom marks more frames
    const c3 = parseCam(vf);
    assert.ok(c3 && c3.film);
    const dark = withDev(c3.film, [4, 0, 2]);
    assert.deepEqual(dark.dev, [0, 1, 2, 4]);
    assert.deepEqual(c3.film.dev, [1, 2], "withDev copies");
    assert.deepEqual(parseCam(serializeCam({ ...c3, film: dark }))?.film, { ...c3.film, dev: [0, 1, 2, 4] });
    assert.ok(!("dev" in withDev({ roll: "r0ll0001", n: 1, cap: 12, by: "", byId: "", m: "p1" }, [])), "nothing to mark: no dev key");
    // the undeveloped frames of a camera film: 0 … n − 1 without dev
    assert.deepEqual(camUndeveloped(dark), [3]);
    assert.deepEqual(camUndeveloped({ ...dark, n: 7 }), [3, 5, 6]);
    assert.deepEqual(camUndeveloped({ ...dark, n: 0 }), []);
});

test("camFilmShot: the press router's film.n (decision 16) — 0 without a film or data; data this version cannot read counts as holding a frame (kept out of vanilla frames and hidden stores)", () => {
    assert.equal(camFilmShot(undefined), 0);
    assert.equal(camFilmShot("garbage"), 1, "present but unreadable: never 'no frames' by guess");
    assert.equal(camFilmShot(JSON.stringify({ v: 2, id: "abcd1234", rolls: [{ roll: "aaaaaaaa", n: 4 }] })), 1, "a later version's camera data");
    assert.equal(camFilmShot(JSON.stringify({ v: 1, id: "abcd1234", mode: "plain", zoom: 1, film: { roll: "bad id", n: 4 } })), 1, "a broken film part");
    assert.equal(camFilmShot(serializeCam(cam({ film: null }))), 0);
    assert.equal(camFilmShot(serializeCam(cam())), 3);
});

test("camLore: the camera menu's own lines — 'Film: n/cap ∙ mode' or 'No film ∙ mode'", () => {
    assert.deepEqual(camLore(cam()), [{ translate: LORE_KEYS.camFilm, with: { rawtext: [{ text: "3" }, { text: "12" }, { translate: "filmcam.mode.night" }] } }]);
    assert.deepEqual(camLore(freshCam()), [{ translate: LORE_KEYS.camNoFilm, with: { rawtext: [{ translate: "filmcam.mode.plain" }] } }]);
});

/** @returns {import("../../src/behavior_pack/scripts/core/item_data.js").FilmData} */
const film = (o = {}) => ({ v: 1, roll: "r0ll0001", cap: 12, shot: 12, by: "Alex", byId: "-123", t0: 1000, t1: 2000, fr: [0, 1, 2, 5], m: "p1".repeat(12), ...o });

test("parseFilmData keeps t0/t1 next to core/darkroom.js parseFilm; serializeFilm round trip; ≤ 400 B worst case", () => {
    assert.deepEqual(parseFilmData(serializeFilm(film())), film());
    assert.equal(parseFilmData(undefined), null);
    assert.equal(parseFilmData("{"), null);
    assert.equal(parseFilmData(JSON.stringify({ v: 1, roll: "bad", fr: [] })), null);
    const odd = parseFilmData(JSON.stringify({ ...film(), t0: "x", fr: [3, 3, 40, -1, 2] }));
    assert.deepEqual(odd?.fr, [3, 2], "indices validated, duplicates dropped, order kept");
    assert.equal(odd?.t0, 0);
    const worst = film({ by: LONG_NAME, byId: ID, t0: 4294967295, t1: 4294967295, fr: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], m: "t2".repeat(12) });
    assert.ok(utf8Bytes(serializeFilm(worst)) <= FILM_DATA_MAX, `${utf8Bytes(serializeFilm(worst))} B`);
    assert.throws(() => serializeFilm(film({ roll: "x" })), RangeError);
    assert.throws(() => serializeFilm(film({ m: "x".repeat(500) })), RangeError);
});

test("FilmData.dev (v0.2): carried from the camera at the rewind; fr never lists a dev frame; round trip; worst case ≤ 400 B", () => {
    const rewound = film({ fr: [...Array(12).keys()], dev: [0, 1, 4] }); // a rewind that listed every shot frame in fr
    const back = parseFilmData(serializeFilm(rewound));
    assert.deepEqual(back?.fr, [2, 3, 5, 6, 7, 8, 9, 10, 11], "dev frames leave fr");
    assert.deepEqual(back?.dev, [0, 1, 4]);
    assert.deepEqual(parseFilmData(serializeFilm(back ?? film())), back, "round trip");
    assert.ok(!serializeFilm(film()).includes("dev"), "v0.1 film JSON unchanged");
    assert.deepEqual(filmLore(back ?? film())[0].with.rawtext[0], { text: "9" }, "the lore counts the frames still to develop");
    const worst = film({ by: LONG_NAME, byId: ID, t0: 4294967295, t1: 4294967295, fr: [6, 7, 8, 9, 10, 11], dev: [0, 1, 2, 3, 4, 5], m: "t2".repeat(12) });
    assert.ok(utf8Bytes(serializeFilm(worst)) <= FILM_DATA_MAX, `${utf8Bytes(serializeFilm(worst))} B`);
    assert.deepEqual(parseFilmData(JSON.stringify({ ...film(), dev: [3, 3, 99, "x"] }))?.dev, [3]);
});

test("filmLore: 'Frames: <frames still to develop> ∙ <photographer>'", () => {
    assert.deepEqual(filmLore(film()), [{ translate: LORE_KEYS.film, with: { rawtext: [{ text: "4" }, { text: "Alex" }] } }]);
    assert.deepEqual(filmLore(film({ by: "" }))[0].with.rawtext[1], { text: "—" });
});

test("capName: at most NAME_MAX code points, never a broken surrogate", () => {
    assert.equal(capName("Steve"), "Steve");
    assert.equal(Array.from(capName(LONG_NAME)).length, NAME_MAX);
    assert.equal(capName(LONG_NAME), "\u{1F600}".repeat(NAME_MAX));
    assert.equal(capName(undefined), "");
});

test("checkSnapshotItem: the id matches snap.p, snap + pic ≤ 8,000 B; snapLore = caption.snapshotLore", () => {
    const h = { v: 1, w: 80, h: 60, mode: "night", zoom: 2, by: "Alex", day: 3, tod: 6000 };
    const indices = new Uint8Array(80 * 60).fill(130);
    const snapObj = { v: 1, p: "bw", roll: "r0ll0001", fr: 2, dev: { by: "Alex", byId: "-1", day: 4 }, h };
    const { snap, pic } = encodeSnapshot(snapObj, indices);
    const parsed = checkSnapshotItem({ typeId: SNAPSHOT_IDS.bw, snap, pic });
    assert.equal(parsed.p, "bw");
    assert.throws(() => checkSnapshotItem({ typeId: SNAPSHOT_IDS.color, snap, pic }), RangeError);
    assert.throws(() => checkSnapshotItem({ typeId: SNAPSHOT_IDS.bw, snap: "{", pic }), RangeError);
    assert.throws(() => checkSnapshotItem({ typeId: SNAPSHOT_IDS.bw, snap, pic: "P1:" + "A".repeat(SNAPSHOT_DATA_MAX) }), RangeError);
    assert.throws(() => checkSnapshotItem({ typeId: SNAPSHOT_IDS.bw, snap, pic, name: "n".repeat(256) }), RangeError);
    const lore = snapLore(parsed);
    assert.equal(lore.length, 2);
    assert.equal(JSON.stringify(lore).includes("filmcam.process.bw"), true);
});

test("checkSnapshotItem with a P2 picture (v0.2): 160×120, the cap is 12,000 B (8,000 still for P1)", () => {
    const h = { v: 1, w: 160, h: 120, mode: "plain", zoom: 1, by: "Alex", day: 3, tod: 6000 };
    const snapObj = { v: 1, p: "bw", roll: "r0ll0001", fr: 2, dev: { by: "Alex", byId: "-1", day: 4 }, h };
    const { snap, pic } = encodeSnapshotP2(snapObj, new Uint16Array(160 * 120).fill(TC_GREY + 77));
    assert.equal(checkSnapshotItem({ typeId: SNAPSHOT_IDS.bw, snap, pic }).p, "bw");
    const big = "P2:" + "A".repeat(SNAPSHOT_DATA_MAX); // over 8,000 with the snap, under 12,000
    assert.ok(utf8Bytes(snap) + big.length > SNAPSHOT_DATA_MAX && utf8Bytes(snap) + big.length < SNAPSHOT_P2_MAX);
    assert.doesNotThrow(() => checkSnapshotItem({ typeId: SNAPSHOT_IDS.bw, snap, pic: big }));
    assert.throws(() => checkSnapshotItem({ typeId: SNAPSHOT_IDS.bw, snap, pic: "P1:" + big.slice(3) }), /more than 8000/);
    assert.throws(() => checkSnapshotItem({ typeId: SNAPSHOT_IDS.bw, snap, pic: "P2:" + "A".repeat(SNAPSHOT_P2_MAX) }), /more than 12000/);
});

test("checkSnapshotItem with a P3 picture (0.3): 18,000 B together with the snap is the last that passes — bytes, not characters: the names are Cyrillic", () => {
    const h = { v: 1, w: 120, h: 90, set: 3, mode: "plain", zoom: 1, by: "Ж", byId: "-1" }, dev = { by: "Ж", byId: "-1", day: 4 };
    const short = { v: 1, p: "color", roll: "r0ll0001", fr: 2, dev, h: { v: 1, w: 120, h: 90 } };
    const item = (/** @type {any} */ snap, /** @type {number} */ signs) => ({ typeId: SNAPSHOT_IDS.color, snap: JSON.stringify(snap), pic: "P3:1" + "a".repeat(signs - 4) });
    assert.throws(() => checkSnapshotItem(item(short, 17900)), /more than 18000/, "the snap has its share");
    const snap = { ...short, h: { ...h, by: "Ж".repeat(32) }, dev: { ...dev, by: "Ж".repeat(32) } }, room = SNAPSHOT_P3_MAX - utf8Bytes(JSON.stringify(snap));
    const parsed = checkSnapshotItem(item(snap, room));
    assert.equal(parsed.p, "color");
    assert.throws(() => checkSnapshotItem(item(snap, room + 1)), /18001 bytes, more than 18000/);
    assert.equal(JSON.stringify(snapLore(parsed)).includes("filmcam.process.color"), true);
});
