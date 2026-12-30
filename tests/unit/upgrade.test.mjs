// The upgrade from the beta 0.1.2: GENUINE v0.1.2 data through today's readers and writers.
//
// tests/unit/fixtures/world_v012.json holds strings the pack of tag v0.1.2-beta wrote on BDS 1.26.66.1 (2026-12-17: a
// real-client player and a simulated one shot films through the real shutter, developed at the real Darkroom Table,
// hung snapshots; the world was dumped before its clean stop — see the fixture's _about). Nothing in it was made by
// newer code, and no test may regenerate it: the beta testers' worlds hold exactly such data, and every later version
// must read it. Each test names the thing a player owns and what must stay true of it:
//   * the readers accept it (camera and film item data, W1 store records, roll records, P1 snapshots, Photo Frame
//     records, the settings record, the player's marker and preferences, the handbook flag);
//   * the writers leave it alone — a read-modify-write gives back the same bytes but for the field it changes, and
//     loading the store writes nothing;
//   * what was half done goes on (a v0.2 frame beside v0.1 frames on one roll; an old frame developed into a v0.2
//     snapshot; an old snapshot hung again);
//   * an old frame develops into the picture v0.1.2 itself made of it: tests/unit/fixtures/world_v012_developed.json
//     holds what the develop.js of tag v0.1.2-beta gave for the three genuine frames (block means), and today's
//     development must match it block by block — the other tests would pass on a black or channel-swapped picture;
//   * the sweep still recognises the old items, so no old roll looks orphaned to the prune.
// The E2E twin (tests/e2e/scripts/e2e_upgrade.js) plants the same strings in a world; the last test here keeps the
// two copies equal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
    decodeStoreFrame, encodeStoreFrame, encodeStoreFrameW1, storeRecordPartCount, decodeSnapshot, encodeSnapshotP2, decodePhotoFrameRecord,
    pictureFormat, snapshotMax, photoFrameRecordMax, utf8Bytes, PROCESS_RANGES, SNAPSHOT_IDS, SNAPSHOT_DATA_MAX, SNAPSHOT_P2_MAX,
    PHOTO_FRAME_RECORD_MAX, STORE_FRAME_MAX,
} from "../../src/behavior_pack/scripts/core/codec.js";
import {
    parseCam, serializeCam, camFilmShot, camUndeveloped, camLore, withDev, parseFilmData, serializeFilm, filmLore, checkSnapshotItem,
    snapLore, CAM_DATA_MAX, FILM_DATA_MAX,
} from "../../src/behavior_pack/scripts/core/item_data.js";
import {
    memoryKV, loadStore, rollInfo, readFrame, storedFrames, storedBytes, storeStatus, measureBytes, roomCheck, commitStoreFrame,
    deleteFrames, decodeRollRecord, encodeRollRecord, setCode, frameKey, rollKey, parseKey, touchRoll, sightedRoll, sightHolder,
    planAutoPrune, planPrune, FRAME_BYTES_EST, FILM_STORE_MAX, FILM_STORE_BYTES_MAX, ORPHAN_AGE,
} from "../../src/behavior_pack/scripts/core/film_store.js";
import { develop, isTcCode, codeColor, TC_GREY, TINT_TEXTURE_V020, isTintedFoliage, isMapTextured, DEVELOP_V020, prepareDevelop, bindFrame, groundOf } from "../../src/behavior_pack/scripts/core/develop.js";
import { kindOf, faceOf, flagsOf, KIND_BLOCK, KIND_HAZE, FACE_EW, FLAG_EMISSIVE } from "../../src/behavior_pack/scripts/core/pixel.js";
import { parseFilm, frameCode, modeOfCode, asShotProcess, snapshotSnap, planDarkroom, planDiscard, planCommit, commitTail, MSG as DARK_MSG } from "../../src/behavior_pack/scripts/core/darkroom.js";
import { fineText, fineRows, tcText, parsePicture, pictureScale } from "../../src/behavior_pack/scripts/core/glyphs.js";
import { PICTURE_MARKERS } from "../../src/behavior_pack/scripts/core/ui_codes.js";
import {
    readRecord, loadFrames, snapshotItem, encodeHangRecord, expectedPic, identityOf, frameCount, parseFrameKey, PIC_OF_PROCESS,
    commitFrame, frameList, unreadableCount, vanillaFrameRule, MSG as FRAME_MSG, FRAME_BLOCK,
} from "../../src/behavior_pack/scripts/core/frames.js";
import { parseStored, serializeSettings, SETTINGS_PROPERTY } from "../../src/behavior_pack/scripts/core/settings.js";
import { parseMarker, serializeMarker, restoreIfStale, MARKER_KEY, RAISE_LOCKS } from "../../src/behavior_pack/scripts/core/marker.js";
import { effectiveTier, nextTier, TIERS } from "../../src/behavior_pack/scripts/engine/viewer_pages.js";
import { frameHeader } from "../../src/behavior_pack/scripts/engine/viewer_flow.js";
import { headerOf } from "../../src/behavior_pack/scripts/engine/capture_world.js";
import { createGiver, BOOK_FLAG, JOIN_DELAY } from "../../src/behavior_pack/scripts/engine/book_give.js";

const FX = JSON.parse(readFileSync(new URL("./fixtures/world_v012.json", import.meta.url), "utf8"));
/** What v0.1.2's own develop.js made of the fixture's three W1 frames (block means; see the file's _about). */
const DEV012 = JSON.parse(readFileSync(new URL("./fixtures/world_v012_developed.json", import.meta.url), "utf8"));
const I = FX.items;
const CAM = I.camera.props["filmcam:cam"], CAM_FULL = I.cameraFull.props["filmcam:cam"];
const FILM = I.film.props["filmcam:film"], FILM_PART = I.filmPartial.props["filmcam:film"];
const SNAPS = [I.snapshotColor, I.snapshotNight, I.snapshotIr, I.snapshotBw];
const camObj = JSON.parse(CAM), partObj = JSON.parse(FILM_PART);
/** The three genuine W1 records: plain (the real client's own frame), night, thermal. */
const W1 = {
    p: FX.world[`filmcam:fr|${camObj.film.roll}|0`],
    n: FX.world[`filmcam:fr|${partObj.roll}|5`],
    t: FX.world[`filmcam:fr|${partObj.roll}|9`],
};
const PF_KEYS = Object.keys(FX.world).filter((k) => k.startsWith("filmcam:pf|"));

/**
 * The store of that world as far as the fixture goes: the four roll records, and under every frame key the items list a
 * genuine W1 record of the frame's mode (three are the session's own records at their own keys; the others borrow the
 * record of their mode — every value is a genuine v0.1.2 string).
 * @returns {{ kv: ReturnType<typeof memoryKV>, writes: [string, unknown][] }}
 */
function plantedStore() {
    const kv = memoryKV();
    const put = (roll, i, code) => kv.map.set(frameKey(roll, i), FX.world[`filmcam:fr|${roll}|${i}`] ?? W1[code[0]]);
    for (const [k, v] of Object.entries(FX.world)) if (k.startsWith("filmcam:roll|")) kv.map.set(k, v);
    for (const raw of [CAM, CAM_FULL]) {
        const f = JSON.parse(raw).film;
        for (let i = 0; i < f.n; i++) put(f.roll, i, f.m.slice(2 * i, 2 * i + 2));
    }
    for (const raw of [FILM, FILM_PART]) {
        const f = JSON.parse(raw);
        for (const i of f.fr) put(f.roll, i, f.m.slice(2 * i, 2 * i + 2));
    }
    /** @type {[string, unknown][]} */
    const writes = [];
    const set = kv.set;
    kv.set = (k, v) => { writes.push([k, v]); set(k, v); };
    return { kv, writes };
}

test("the fixture is v0.1.2's: W1 80×60 frames written by 0.1.2, P1 pictures, no v0.2 field anywhere", () => {
    assert.ok(Array.isArray(FX._about) && FX._about.join(" ").includes("v0.1.2-beta"));
    const all = JSON.stringify(FX);
    for (const v02 of ["R1:", "P2:", '\\"dev\\":[', '\\"n\\":2,']) assert.ok(!all.includes(v02), `no ${v02} in v0.1.2 data`);
    for (const rec of Object.values(W1)) {
        assert.ok(rec.startsWith('{"v":1,"h":{"v":1,"w":80,"h":60,"pal":1,"mode":"'), rec.slice(0, 60));
        assert.ok(rec.includes('"av":"0.1.2"},"px":"W1:'), "the header ends with the add-on version that wrote it");
    }
    assert.equal(JSON.parse(CAM).film.n, 5, "the camera with a film half shot (5 of 12)");
    assert.equal(JSON.parse(CAM_FULL).film.n, 12, "the camera whose full roll v0.1 could not rewind (no room)");
    assert.equal(JSON.parse(FILM).fr.length, 12, "an Exposed Film with 12 frames");
    assert.deepEqual(JSON.parse(FILM_PART).fr, [2, 3, 5, 6, 7, 9, 10, 11], "an Exposed Film developed in part");
    assert.deepEqual(SNAPS.map((s) => s.typeId), ["filmcam:snapshot_color", "filmcam:snapshot_night", "filmcam:snapshot_ir", "filmcam:snapshot_bw"]);
    for (const s of SNAPS) assert.ok(s.props["filmcam:pic"].startsWith("P1:"));
    assert.equal(PF_KEYS.length, 2);
    assert.equal(FX.player["filmcam:pref.tier"], "simple");
});

// ── the camera ─────────────────────────────────────────────────────────────────────────────────────────────────────
test("camera item data: read whole, written back byte for byte; its lore is the lore it carries", () => {
    for (const [raw, lore] of [[CAM, I.camera.lore], [CAM_FULL, I.cameraFull.lore]]) {
        const c = parseCam(raw);
        assert.ok(c && c.film, "a v0.1.2 camera with a film parses");
        const o = JSON.parse(raw);
        assert.deepEqual(c, { v: 1, id: o.id, mode: o.mode, zoom: o.zoom, film: o.film }, "every v0.1 field as stored, nothing added (no dev)");
        assert.equal(serializeCam(c), raw, "parse → serialize is the genuine string");
        assert.ok(utf8Bytes(raw) <= 300 && 300 <= CAM_DATA_MAX, "v0.1's 300-byte cap is inside today's");
        assert.deepEqual(camLore(c), lore, "the lore v0.1.2 wrote is what today's writer derives");
    }
    const c = /** @type {NonNullable<ReturnType<typeof parseCam>>} */ (parseCam(CAM));
    assert.equal(c.mode, "night");
    assert.equal(c.zoom, 1.5);
    assert.equal(camFilmShot(CAM), 5);
    assert.deepEqual(camUndeveloped(/** @type {any} */ (c.film)), [0, 1, 2, 3, 4], "no frame of a v0.1 film is developed in the camera");
});

test("camera item data: the v0.2 writes change only their own fields (the shutter's n and m, the darkroom's dev)", () => {
    const c = /** @type {any} */ (parseCam(CAM));
    // the shutter reserves frame 6 (engine/capture_area.js: { ...c, film: { ...c.film, n, m } })
    const shot = serializeCam({ ...c, film: { ...c.film, n: 6, m: setCode(c.film.m, 5, "nh") } });
    assert.equal(shot, CAM.replace('"n":5,', '"n":6,').replace('"m":"p1p1p1p1p1"', '"m":"p1p1p1p1p1nh"'));
    // the darkroom marks frames 1 and 3 developed (ctx.items.updateCam(slot, c => ({ ...c, film: withDev(c.film, dev) })))
    const dev = serializeCam({ ...c, film: withDev(c.film, [2, 0]) });
    assert.equal(dev, CAM.replace('"m":"p1p1p1p1p1"}}', '"m":"p1p1p1p1p1","dev":[0,2]}}'), "dev is appended to the film, the rest is untouched");
    assert.ok(utf8Bytes(serializeCam({ ...c, film: withDev({ ...c.film, n: 12, m: "p1".repeat(12) }, [...Array(12).keys()]) })) <= CAM_DATA_MAX);
});

// ── the Exposed Film ───────────────────────────────────────────────────────────────────────────────────────────────
test("Exposed Film item data: read whole (t0 / t1 too), written back byte for byte; its lore; the darkroom's view of it", () => {
    for (const [raw, lore] of [[FILM, I.film.lore], [FILM_PART, I.filmPartial.lore]]) {
        const f = parseFilmData(raw);
        assert.ok(f, "a v0.1.2 Exposed Film parses");
        assert.deepEqual(f, JSON.parse(raw), "every v0.1 field as stored, nothing added (no dev)");
        assert.equal(serializeFilm(/** @type {any} */ (f)), raw, "parse → serialize is the genuine string");
        assert.ok(utf8Bytes(raw) <= FILM_DATA_MAX);
        assert.deepEqual(filmLore(/** @type {any} */ (f)), lore);
    }
    // the film developed in part: the developed frames' codes are blanked ('--'), the others keep mode and zoom
    const f = /** @type {any} */ (parseFilm(JSON.parse(FILM_PART)));
    assert.deepEqual(f.fr, [2, 3, 5, 6, 7, 9, 10, 11]);
    assert.deepEqual([0, 1, 4, 8].map((i) => frameCode(f.m, i)), ["--", "--", "--", "--"]);
    assert.deepEqual(f.fr.map((/** @type {number} */ i) => asShotProcess(modeOfCode(frameCode(f.m, i)))), ["color", "color", "night", "night", "night", "ir", "ir", "ir"],
        "As shot: two colour, three night, three infrared frames are left");
});

// ── raw frames in the world film store ─────────────────────────────────────────────────────────────────────────────
test("W1 store records: one property each, decoded to 80×60 words and their header; today's W1 encoder gives the same bytes", () => {
    for (const [code, rec] of Object.entries(W1)) {
        assert.equal(storeRecordPartCount(rec), 1, "a v0.1 record is never a multi-part record");
        assert.ok(utf8Bytes(rec) <= STORE_FRAME_MAX);
        const d = decodeStoreFrame(rec);
        assert.ok(d.ok === true, d.ok === true ? "" : d.reason);
        if (d.ok !== true) continue;
        assert.equal(d.words.length, 4800);
        assert.deepEqual([d.header.v, d.header.w, d.header.h, d.header.av], [1, 80, 60, "0.1.2"]);
        assert.equal(d.header.mode, { p: "plain", n: "night", t: "thermal" }[code]);
        assert.deepEqual(frameHeader(rec), d.header, "the text tier's header reader (engine/viewer_flow.js) reads it too");
        assert.deepEqual(headerOf(rec), d.header, "and the rewind's (engine/capture_world.js: the Exposed Film's t0 is the first frame's tick)");
        assert.ok(Number.isInteger(d.header.tick) && d.header.tick > 0);
        assert.equal(encodeStoreFrameW1(d.header, d.words), rec, "decode → encodeStoreFrameW1 is the genuine record");
    }
});

test("an old frame developed today: every process gives an 80×60 true-colour picture that fits a v0.2 (P2) snapshot", () => {
    for (const rec of Object.values(W1)) {
        const d = decodeStoreFrame(rec);
        assert.ok(d.ok === true);
        if (d.ok !== true) continue;
        for (const process of ["color", "bw", "night", "ir", "negative"]) {
            const codes = develop(d.words, d.header, /** @type {any} */ (process));
            assert.equal(codes.length, 4800);
            assert.ok(codes.every((c) => isTcCode(c) && (c >= TC_GREY) === (process === "bw")), `${process}: codes of the right kind`);
            const rows = parsePicture(tcText(codes, 80, 60));
            assert.deepEqual([rows?.page, rows?.w, rows?.lines], ["tc", 80, 60], "drawn as 60 rows of 80 true-colour glyphs");
            if (process === "negative") continue;
            const snap = snapshotSnap({ process: /** @type {any} */ (process), roll: "upgrade1", i: 0, header: d.header, by: "BetaKid", byId: "-1", day: 3 });
            const enc = encodeSnapshotP2(snap, codes);
            assert.equal(pictureFormat(enc.pic), "P2");
            assert.equal(enc.step, 0, "the exact picture fits (no palette reduction for a real 80×60 frame)");
            assert.ok(utf8Bytes(enc.snap) + utf8Bytes(enc.pic) <= SNAPSHOT_P2_MAX);
            const back = decodeSnapshot(enc.snap, enc.pic);
            assert.ok(back.ok === true && back.format === "P2" && back.snap.h.w === 80 && back.snap.h.h === 60 && back.codes.every((c, k) => c === codes[k]));
        }
    }
    assert.equal(PICTURE_MARKERS[80], "§f§c§p§0", "the 80-wide picture marker the RP's 0.24 label pair is bound to");
    assert.equal(pictureScale(80), 0.24);
});

/**
 * The bounds of 'the same picture' (0–255 per channel, over a picture's 48 blocks × 3 channels). Measured 2026-12-17
 * between v0.1.2's development and today's on the three genuine frames: mean |Δ| ≤ 5.9 in every process; the worst
 * single block 54 (a colour v0.1's palette could not hold: its dither mixed two far colours), 12 outside colour.
 * A deliberate retune of the levels stays inside; a wrong channel, row order, brightness or process does not.
 * The retail calibration of 2026-12-17 changed two things on purpose, and the test takes them apart: the sky
 * (core/sky.js — the genuine frames hold 11 sky and 6 haze pixels, the sky in two blocks of one frame: still inside
 * the bounds) and the biome tints (core/develop.js TINT_TEXTURE: the grass and leaves the capture stored as their
 * map_color tint develop at 0.55 of it, as the game draws texture × tint — 4,420 of the 14,400 pixels, most of these
 * frames' lower half; their luma falls to 0.528–0.530 of it on the 16 levels). So the frames are developed
 * twice: with tintTexture 1 every block must still be v0.1.2's own picture within the old bounds, and the real
 * development must differ from that one ONLY at the biome-tinted pixels, each darker, together by the factor.
 * The blocks' calibration of 2026-12-18 (FACE_SHADE E/W 0.6, MAP_TEXTURE) and the 0.2.1 fix round's TINT_TEXTURE per
 * channel (F121, F122; 0.2.0's one factor is TINT_TEXTURE_V020) are taken apart the same way: v0.1.2's picture is the
 * development with DEVELOP_V020 and tintTexture 1, 0.2.0's with DEVELOP_V020; today's differs from 0.2.0's ONLY at the
 * pixels those touch — a block of a MAP_TEXTURE entry (isMapTextured), a block's east/west face, a biome-tinted pixel
 * (isTintedFoliage), a haze pixel that takes its column's ground (groundOf: DEVELOP_V020 has no such ground). The frames
 * were shot by day (the frame's light, dayLight, is full daylight's: nothing moves by it).
 */
const SAME_PICTURE = Object.freeze({ mean: 9, block: 72 });

test("an old frame developed today is the picture v0.1.2 ITSELF made of it — the same colours block by block, only finer (the biome tints aside: by exactly 0.2.0's TINT_TEXTURE_V020, then per channel; the blocks' textures and east/west shade aside: only where they reach); its negative is that picture inverted", () => {
    const { w: BW, h: BH, px: PX } = DEV012.blocks;
    assert.deepEqual([BW * PX, BH * PX], [80, 60]);
    assert.deepEqual(Object.keys(DEV012.frames).sort(), Object.keys(FX.world).filter((k) => k.startsWith("filmcam:fr|")).sort(), "a reference for every genuine frame");
    /** The mean colour of each block of a developed picture. @param {Uint16Array} codes */
    const blocksOf = (codes) => {
        const sum = new Float64Array(BW * BH * 3);
        for (let i = 0; i < codes.length; i++) {
            const x = i % 80, y = (i - x) / 80, b = (Math.floor(y / PX) * BW + Math.floor(x / PX)) * 3;
            const c = codeColor(codes[i]);
            sum[b] += c[0]; sum[b + 1] += c[1]; sum[b + 2] += c[2];
        }
        return Array.from(sum, (v) => v / (PX * PX));
    };
    const luma = (/** @type {number[]} */ c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    let tintedSeen = 0, blocksReached = 0, blocksMoved = 0, tintedMoved = 0, tintedBluer = 0, hazeGrounded = 0;
    for (const [key, ref] of Object.entries(DEV012.frames)) {
        const d = decodeStoreFrame(FX.world[key]);
        assert.ok(d.ok === true);
        if (d.ok !== true) continue;
        assert.deepEqual(Object.keys(ref), ["color", "bw", "night", "ir"]);
        const tinted = Array.from(d.words, (w) => isTintedFoliage(w));
        const nTinted = tinted.filter(Boolean).length;
        tintedSeen += nTinted;
        for (const [process, want] of Object.entries(ref)) {
            assert.equal(want.length, BW * BH * 3);
            assert.ok(new Set(want).size > 8, "the reference is a picture, not one flat colour");
            // (1) the tints as the map_color gave them: v0.1.2's own picture, block by block
            const asBefore = develop(d.words, d.header, /** @type {any} */ (process), { ...DEVELOP_V020, tintTexture: 1 });
            const got = blocksOf(asBefore);
            let sum = 0, worst = 0;
            for (let j = 0; j < want.length; j++) {
                const e = Math.abs(got[j] - want[j]);
                sum += e;
                if (e > worst) worst = e;
            }
            const mean = sum / want.length;
            assert.ok(mean <= SAME_PICTURE.mean && worst <= SAME_PICTURE.block,
                `${key} developed in ${process}: mean |Δ| ${mean.toFixed(1)} (≤ ${SAME_PICTURE.mean}), worst block ${worst.toFixed(0)} (≤ ${SAME_PICTURE.block}) against v0.1.2's picture`);
            // (2) 0.2.0's development: the same codes everywhere but at the biome-tinted pixels, which are darker — together
            // by the factor in colour (luma of the tinted pixels, today over (1))
            const now = develop(d.words, d.header, /** @type {any} */ (process), DEVELOP_V020);
            let other = 0, lighter = 0, lumNow = 0, lumBefore = 0;
            for (let i = 0; i < now.length; i++) {
                if (!tinted[i]) { if (now[i] !== asBefore[i]) other++; continue; }
                const a = codeColor(now[i]), b = codeColor(asBefore[i]);
                if (process !== "ir" && (a[0] > b[0] || a[1] > b[1] || a[2] > b[2])) lighter++;
                lumNow += luma(a);
                lumBefore += luma(b);
            }
            assert.equal(other, 0, `${key} ${process}: only the biome-tinted pixels differ`);
            if (process === "ir") assert.ok(now.every((c, i) => c === asBefore[i]), `${key}: IR does not see colours`);
            else assert.equal(lighter, 0, `${key} ${process}: no tinted pixel got lighter`);
            if (process === "color" && nTinted > 0) {
                const ratio = lumNow / lumBefore;
                assert.ok(Math.abs(ratio - TINT_TEXTURE_V020) < 0.06, `${key}: the tinted pixels' luma × ${ratio.toFixed(3)} (TINT_TEXTURE_V020 ${TINT_TEXTURE_V020}, the 16 levels between)`);
            }
            // (3) today's: 0.2.0's but at the pixels the blocks' calibration reaches — a MAP_TEXTURE entry, a block's
            // east/west face (not emissive) — and the biome tints' (TINT_TEXTURE per channel); IR not at all
            const today = develop(d.words, d.header, /** @type {any} */ (process));
            // a haze pixel below the horizon that takes its column's ground (groundOf, 0.2.1's fix round) is that ground
            const probe = prepareDevelop(d.header, /** @type {any} */ (process));
            bindFrame(probe, d.words);
            let outside = 0, reached = 0, moved = 0, tintMoved = 0, bluer = 0;
            for (let i = 0; i < today.length; i++) {
                const w = d.words[i] >>> 0;
                if (kindOf(w) === KIND_HAZE && groundOf(probe, w, i % d.header.w, Math.floor(i / d.header.w)) !== null) { hazeGrounded += process === "color" ? 1 : 0; continue; }
                const touched = isMapTextured(w) || (kindOf(w) === KIND_BLOCK && faceOf(w) === FACE_EW && !(flagsOf(w) & FLAG_EMISSIVE));
                if (touched) {
                    reached++;
                    if (today[i] !== now[i]) moved++;
                } else if (isTintedFoliage(w)) {
                    if (today[i] !== now[i]) {
                        tintMoved++;
                        const a = codeColor(today[i]), b = codeColor(now[i]);
                        if (process === "color" && a[0] === b[0] && a[1] === b[1] && a[2] < b[2]) bluer++;
                    }
                } else if (today[i] !== now[i]) outside++;
            }
            assert.equal(outside, 0, `${key} ${process}: only the textured, biome-tinted and east/west block pixels differ from 0.2.0's`);
            if (process === "ir") assert.equal(moved + tintMoved, 0, `${key}: IR does not see colours`);
            blocksReached += process === "color" ? reached : 0;
            blocksMoved += process === "color" ? moved : 0;
            tintedMoved += process === "color" ? tintMoved : 0;
            tintedBluer += process === "color" ? bluer : 0;
        }
        // the negative the viewers show for an undeveloped frame: the colour picture inverted, within one level step
        const color = develop(d.words, d.header, "color"), negative = develop(d.words, d.header, "negative");
        let off = 0;
        for (let i = 0; i < color.length; i++) {
            const a = codeColor(color[i]), b = codeColor(negative[i]);
            if (Math.abs(a[0] + b[0] - 255) > 26 || Math.abs(a[1] + b[1] - 255) > 26 || Math.abs(a[2] + b[2] - 255) > 26) off++;
        }
        assert.equal(off, 0, `${key}: every pixel of the negative is the inverse of the colour picture`);
    }
    assert.ok(tintedSeen > 3000, `the genuine frames hold biome-tinted grass and leaves (${tintedSeen} pixels): the factor was put to the test`);
    assert.ok(blocksReached > 8000 && blocksMoved > 0.8 * blocksReached, `the genuine frames hold blocks the calibration reaches (${blocksReached} pixels — 8,992 — of which ${blocksMoved} moved in colour — 7,464)`);
    // TINT_TEXTURE per channel (F121, F122) moves few of their biome-tinted pixels in colour — they were shot by day, where
    // it gives 0.2.0's levels but for blue (51/102 = 0.5 where 0.2.0 took 0.55): those only drop a blue level, toward the
    // game's grass
    assert.ok(hazeGrounded <= 6, `the genuine frames' haze pixels (6) that take their column's ground: ${hazeGrounded}`);
    assert.ok(tintedMoved === tintedBluer && tintedMoved < 0.05 * tintedSeen, `the genuine frames' biome-tinted pixels moved by TINT_TEXTURE per channel: ${tintedMoved} of ${tintedSeen}, ${tintedBluer} of them a blue level down`);
});

test("loading the v0.1.2 store: the index is built from the keys and NOTHING is written or repaired", () => {
    const { kv, writes } = plantedStore();
    const before = new Map(kv.map);
    const r = loadStore(kv, 9000);
    assert.deepEqual([r.created, r.deleted, r.raised, r.damaged, r.orphanParts], [[], [], [], [], []]);
    assert.deepEqual(writes, [], "loadStore wrote nothing");
    assert.deepEqual([...kv.map], [...before]);
    const s = r.store;
    assert.equal(storedFrames(s), 5 + 12 + 12 + 8);
    for (const [k, v] of Object.entries(FX.world)) {
        const p = parseKey(k);
        if (p?.type !== "roll") continue;
        const rec = JSON.parse(v), e = rollInfo(s, p.roll);
        assert.deepEqual({ by: e?.by, byId: e?.byId, next: e?.next, seen: e?.seen, hold: e?.hold, holdName: e?.holdName },
            { by: rec.by, byId: rec.byId, next: rec.next, seen: rec.seen, hold: rec.hold, holdName: rec.holdName }, `roll ${p.roll}`);
        const d = decodeRollRecord(v);
        assert.ok(d.ok === true);
        if (d.ok === true) assert.equal(encodeRollRecord(d.record), v, "a roll record is rewritten byte for byte (a sighting changes seen and hold only)");
    }
    assert.equal(readFrame(s, camObj.film.roll, 0), W1.p, "readFrame gives the genuine record");
    // a sighting (the sweep sees the film in an inventory) rewrites only the roll record, with v0.1's fields
    touchRoll(s, camObj.film.roll, "-77", 9000 + 100000, "Guest");
    assert.ok(writes.every(([k]) => k === rollKey(camObj.film.roll)), JSON.stringify(writes.map(([k]) => k)));
    const after = JSON.parse(String(kv.map.get(rollKey(camObj.film.roll))));
    assert.deepEqual(Object.keys(after), ["v", "by", "byId", "next", "seen", "hold", "holdName"]);
    assert.deepEqual([after.by, after.byId, after.next, after.hold, after.holdName], [JSON.parse(CAM).film.by, JSON.parse(CAM).film.byId, 5, "-77", "Guest"]);
});

test("the sweep still sees the v0.1.2 items: each camera and Exposed Film names its roll, so no old film ever looks orphaned to the prune", () => {
    const items = /** @type {[any, string][]} */ ([[I.camera, "filmcam:cam"], [I.cameraFull, "filmcam:cam"], [I.film, "filmcam:film"], [I.filmPartial, "filmcam:film"]]);
    const rolls = items.map(([it, dp]) => sightedRoll(it.typeId, it.props[dp]));
    assert.deepEqual(rolls, [camObj.film.roll, JSON.parse(CAM_FULL).film.roll, JSON.parse(FILM).roll, partObj.roll], "the roll each item shows to the inventory scan");
    for (const it of SNAPS) assert.equal(sightedRoll(it.typeId, it.props["filmcam:snap"]), null, "a snapshot names no roll (its picture is on the item)");
    const { kv, writes } = plantedStore();
    const s = loadStore(kv, 9000).store;
    const holder = camObj.film.byId; // the player whose inventory held all four when the old world closed
    for (const r of rolls) assert.equal(rollInfo(s, /** @type {string} */ (r))?.hold, holder, "v0.1.2 recorded the holder in every roll record");
    // long after (12 h of world time), the holder still offline, the store at its cap (the other frames reserved):
    // nothing of the holder's is pruned automatically
    const later = 9000 + 3 * ORPHAN_AGE;
    assert.deepEqual(planAutoPrune(s, { now: later, reserved: FILM_STORE_MAX - storedFrames(s) }), [], "a roll last seen in an offline player's inventory is never pruned automatically");
    // the holder joins the updated world: the scan of its inventory finds the four items and stamps their rolls
    assert.equal(sightHolder(s, holder, /** @type {string[]} */ (rolls), later, "BetaKid"), 4);
    for (const r of rolls) {
        const e = rollInfo(s, /** @type {string} */ (r));
        assert.deepEqual([e?.seen, e?.hold, e?.holdName], [later, holder, "BetaKid"]);
    }
    assert.ok(writes.every(([k]) => k.startsWith("filmcam:roll|")), "only roll records are written by a sighting");
    const plan = planPrune(s, { now: later + ORPHAN_AGE, hours: 4, online: [holder] });
    assert.ok(plan.ok === true && plan.rolls.length === 0, "/filmcam:prune never takes a roll that is in an online inventory");
    assert.equal(storedFrames(s), 37, "every old frame is still stored");
});

test("caps and the byte budget count v0.1 frames sensibly: one estimate per frame, a little above its real size", () => {
    const { kv } = plantedStore();
    const s = loadStore(kv, 9000).store;
    const st = storeStatus(s, 9000);
    assert.equal(st.frames, 37);
    assert.equal(st.bytes, 37 * FRAME_BYTES_EST);
    assert.equal(st.budgetBytes, 37 * FRAME_BYTES_EST, "after a load an old frame counts as FRAME_BYTES_EST (26,650 B)");
    assert.equal(st.bytesMax, FILM_STORE_BYTES_MAX);
    assert.deepEqual(roomCheck(s, { byId: camObj.film.byId }), { ok: true });
    // the real sizes (F36: key + value + 2 per property), read on demand
    let exact = 0;
    for (const [k, v] of kv.map) if (parseKey(k)?.type === "frame") exact += utf8Bytes(k) + utf8Bytes(v) + 2;
    assert.equal(measureBytes(s), 37);
    assert.equal(storedBytes(s), exact);
    assert.ok(exact < 37 * FRAME_BYTES_EST && exact > 37 * FRAME_BYTES_EST * 0.97, `the estimate is within 3 % above the real ${exact} bytes`);
});

test("a world at v0.1's frame cap: the byte budget refuses no earlier and no later than the 192 frames did", () => {
    const kv = memoryKV();
    for (let r = 0; r < 16; r++) {
        const roll = `upgcap${String(r).padStart(2, "0")}`;
        kv.map.set(rollKey(roll), encodeRollRecord({ by: "BetaKid", byId: `-${r}`, next: r === 15 ? 11 : 12, seen: 100, hold: "", holdName: "" }));
        for (let i = 0; i < 12; i++) if (!(r === 15 && i === 11)) kv.map.set(frameKey(roll, i), W1.p);
    }
    const s = loadStore(kv, 200).store;
    assert.equal(storedFrames(s), FILM_STORE_MAX - 1);
    assert.deepEqual(roomCheck(s, { byId: "-99" }), { ok: true }, "191 old frames: room for one more");
    const d = decodeStoreFrame(W1.p);
    assert.ok(d.ok === true);
    if (d.ok !== true) return;
    const c = commitStoreFrame(s, { roll: "upgcap15", itemN: 11, frame: encodeStoreFrame(d.header, d.words), by: "BetaKid", byId: "-15", playerId: "-15", now: 300 });
    assert.deepEqual(c, { ok: true, i: 11, next: 12 });
    assert.deepEqual(roomCheck(s, { byId: "-99" }), { ok: false, reason: "store" }, "192 frames: full, as in v0.1");
});

test("the camera shoots on: a v0.2 frame (R1, 160×120) lands beside the v0.1 frames of the same roll, which stay untouched", () => {
    const { kv, writes } = plantedStore();
    const s = loadStore(kv, 9000).store;
    const roll = camObj.film.roll;
    const old = [0, 1, 2, 3, 4].map((i) => kv.map.get(frameKey(roll, i)));
    const d = decodeStoreFrame(W1.p);
    assert.ok(d.ok === true);
    if (d.ok !== true) return;
    // a 160×120 frame: the old picture scaled up (the pixel words are size-independent)
    const words = new Uint32Array(160 * 120);
    for (let y = 0; y < 120; y++) for (let x = 0; x < 160; x++) words[y * 160 + x] = d.words[(y >> 1) * 80 + (x >> 1)];
    const frame = encodeStoreFrame({ ...d.header, w: 160, h: 120, av: "0.2.0" }, words);
    const c = commitStoreFrame(s, { roll, itemN: 5, frame, by: "Somebody Else", byId: "-5", playerId: camObj.film.byId, playerName: camObj.film.by, now: 9100 });
    assert.deepEqual(c, { ok: true, i: 5, next: 6 }, "the next index of the v0.1 roll");
    assert.deepEqual(writes.map(([k]) => k), [frameKey(roll, 5), rollKey(roll)], "one new frame and the roll record; no old key is written");
    assert.deepEqual([0, 1, 2, 3, 4].map((i) => kv.map.get(frameKey(roll, i))), old);
    const rec = JSON.parse(String(kv.map.get(rollKey(roll))));
    assert.deepEqual([rec.by, rec.byId, rec.next], [camObj.film.by, camObj.film.byId, 6], "the roll keeps its v0.1 photographer");
    const a = decodeStoreFrame(readFrame(s, roll, 0)), b = decodeStoreFrame(readFrame(s, roll, 5));
    assert.ok(a.ok === true && b.ok === true);
    if (a.ok === true && b.ok === true) {
        assert.deepEqual([a.header.w, a.header.h, b.header.w, b.header.h], [80, 60, 160, 120], "one roll, two sizes: every reader takes the size from the frame's header");
        assert.ok(String(readFrame(s, roll, 0)).includes('"px":"W1:') && String(readFrame(s, roll, 5)).includes('"px":"R1:'));
    }
    // developing in the camera deletes only the developed frames' records
    deleteFrames(s, roll, [0, 5]);
    assert.deepEqual([...(rollInfo(s, roll)?.frames ?? [])].sort(), [1, 2, 3, 4]);
    assert.equal(kv.map.get(frameKey(roll, 1)), old[1]);
});

// ── snapshots ──────────────────────────────────────────────────────────────────────────────────────────────────────
test("v0.1.2 snapshots (P1, one per process): decoded, inside v0.1's 8,000-byte cap, drawn on glyph page F5; their lore", () => {
    for (const it of SNAPS) {
        const snap = it.props["filmcam:snap"], pic = it.props["filmcam:pic"];
        const d = decodeSnapshot(snap, pic);
        assert.ok(d.ok === true, d.ok === true ? "" : d.reason);
        if (d.ok !== true) continue;
        assert.equal(d.format, "P1");
        assert.equal(SNAPSHOT_IDS[d.snap.p], it.typeId);
        assert.deepEqual([d.snap.h.w, d.snap.h.h], [80, 60]);
        const [lo, hi] = PROCESS_RANGES[d.snap.p];
        assert.ok(d.format === "P1" && d.indices.length === 4800 && d.indices.every((v) => v >= lo && v <= hi));
        assert.equal(snapshotMax(pic), SNAPSHOT_DATA_MAX, "a P1 snapshot keeps v0.1's cap");
        assert.deepEqual(checkSnapshotItem({ typeId: it.typeId, snap, pic }), JSON.parse(snap), "the item passes today's write check");
        assert.deepEqual(snapLore(JSON.parse(snap)), it.lore, "the lore v0.1.2 wrote is what today's writer derives");
        const body = d.format === "P1" ? fineText(d.indices, 80, 60) : "";
        const p = parsePicture(body);
        assert.deepEqual([p?.page, p?.w, p?.lines], ["fine", 80, 60], "60 rows of 80 glyphs of page F5 (U+F500 + the DISPLAY256 index)");
        const rows = d.format === "P1" ? fineRows(d.indices, 80, 60) : [];
        assert.ok(rows.length === 60 && rows.every((r) => r.length === 80 && [...r].every((ch) => { const c = ch.codePointAt(0) ?? 0; return c >= 0xf500 && c <= 0xf5ff; })));
    }
});

test("the stored picture tier 'simple' (retired in v0.2) reads as fine; the next press of [Picture: …] goes to text", () => {
    assert.equal(FX.player["filmcam:pref.tier"], "simple");
    assert.deepEqual([...TIERS], ["fine", "text"]);
    assert.equal(effectiveTier(FX.player["filmcam:pref.tier"]), "fine");
    assert.equal(nextTier(FX.player["filmcam:pref.tier"]), "text");
});

// ── Photo Frames ───────────────────────────────────────────────────────────────────────────────────────────────────
test("Photo Frame records of v0.1.2: read, indexed at load without a write, the picture decodes; the block's pic state fits", () => {
    const kv = memoryKV();
    for (const k of PF_KEYS) kv.map.set(k, FX.world[k]);
    const set = kv.set;
    let writes = 0;
    kv.set = (k, v) => { writes++; set(k, v); };
    const { frames, damaged } = loadFrames(kv);
    assert.deepEqual(damaged, []);
    assert.equal(frameCount(frames), 2);
    assert.equal(writes, 0);
    let named = 0;
    for (const k of PF_KEYS) {
        const raw = FX.world[k];
        const rec = readRecord(raw);
        assert.ok(rec, `${k} reads`);
        if (!rec) continue;
        assert.deepEqual(Object.keys(JSON.parse(raw)), rec.name === undefined ? ["v", "id", "snap", "pic", "by", "byId"] : ["v", "id", "snap", "pic", "name", "by", "byId"]);
        const d = decodePhotoFrameRecord(raw);
        assert.ok(d.ok === true && d.format === "P1", d.ok === true ? "" : d.reason);
        assert.ok(utf8Bytes(raw) <= PHOTO_FRAME_RECORD_MAX && photoFrameRecordMax(rec.pic) === PHOTO_FRAME_RECORD_MAX);
        const pos = parseFrameKey(k);
        assert.ok(pos);
        const blk = FX.blocks[`${pos?.x},${pos?.y},${pos?.z}`];
        assert.equal(blk.states["filmcam:pic"], expectedPic(rec), "the block shows the record's process");
        assert.equal(expectedPic(rec), PIC_OF_PROCESS[rec.snap.p]);
        assert.deepEqual(frames.index.get(k), { byId: rec.byId, by: rec.by, bytes: utf8Bytes(raw), pic: expectedPic(rec) });
        if (rec.name !== undefined) named++;
    }
    assert.equal(named, 1, "one of the two was named on an anvil (the record's name)");
});

test("a v0.1.2 Photo Frame: [Take the snapshot] gives the item it held, and hanging that item again writes the same record", () => {
    for (const k of PF_KEYS) {
        const raw = FX.world[k];
        const rec = /** @type {NonNullable<ReturnType<typeof readRecord>>} */ (readRecord(raw));
        const item = snapshotItem(rec);
        assert.deepEqual(item, { typeId: rec.id, snap: JSON.stringify(rec.snap), pic: rec.pic, ...(rec.name === undefined ? {} : { name: rec.name }) });
        assert.ok(raw.includes(`"snap":${item.snap},"pic":"${item.pic}"`), "the item's snap is the record's snap text, byte for byte");
        const d = decodeSnapshot(item.snap, item.pic);
        assert.ok(d.ok === true && d.format === "P1");
        assert.doesNotThrow(() => checkSnapshotItem(item));
        assert.deepEqual(identityOf(rec.snap), { roll: rec.snap.roll, fr: rec.snap.fr, day: rec.snap.dev.day });
        const again = encodeHangRecord({ id: item.typeId, snap: JSON.parse(item.snap), pic: item.pic, name: item.name, by: rec.by, byId: rec.byId });
        assert.ok(again);
        assert.equal(again?.json, raw, "the same hanger, the same bytes as v0.1.2 wrote");
        assert.equal(again?.name, rec.name);
    }
});

// ── the world's settings, the player's marker, the handbook flag ───────────────────────────────────────────────────
test("the settings record: read (coordinates on, capture load light), written back byte for byte, unknown keys kept", () => {
    const raw = FX.world[SETTINGS_PROPERTY];
    const p = parseStored(raw);
    assert.deepEqual([p.ok, p.version, p.migrated, p.newer, p.extra], [true, 1, false, false, {}]);
    assert.equal(p.values.captionCoords, true);
    assert.equal(p.values.captureLoad, "light");
    assert.equal(serializeSettings(p.values, p.extra), raw);
    const later = parseStored(raw.replace("}", ',"someLaterKey":[1,2]}'));
    assert.deepEqual(later.extra, { someLaterKey: [1, 2] });
    assert.deepEqual(JSON.parse(serializeSettings(later.values, later.extra)).someLaterKey, [1, 2]);
});

test("the marker of a camera raised when the world closed: read, written back byte for byte, and restored at the next join", () => {
    const raw = FX.player[MARKER_KEY];
    const m = parseMarker(raw);
    assert.ok(m, "the v0.1.2 marker parses");
    if (!m) return;
    assert.equal(serializeMarker(m), raw);
    assert.deepEqual(m.locks, [...RAISE_LOCKS], "Movement, Jump, Sneak were locked");
    assert.equal(m.hud.length, 12);
    assert.deepEqual([m.title, m.fov, m.cam, m.dead], [1, 1, 1, 0]);
    const r = restoreIfStale({ raw, health: 20, session: null, nv: null, now: m.t + 5000 });
    assert.equal(r.action, "restore");
    const ops = r.steps.map((s) => s.op);
    for (const op of ["camClear", "fovClear", "titleClear", "hudReset", "unlock", "markerDelete"]) assert.ok(ops.includes(/** @type {any} */ (op)), `the restore plan has ${op}: ${ops}`);
    assert.deepEqual(r.steps.filter((s) => s.op === "unlock").map((s) => /** @type {any} */ (s).category), [...m.locks].reverse(), "every lock of the marker is released, last first");
    assert.equal(ops[ops.length - 1], "markerDelete");
    // the first spawn pass keeps the marker (the client may not be ready), the final one deletes it
    assert.ok(!restoreIfStale({ raw, health: 20, session: null, nv: null, now: m.t + 5000 }, { keep: true }).steps.some((s) => s.op === "markerDelete"));
});

test("the first-operator handbook flag of v0.1.2 holds: an operator joining the updated world gets no second Camera Handbook", () => {
    const store = new Map([[BOOK_FLAG, FX.world[BOOK_FLAG]]]);
    /** @type {any[]} */
    const given = [];
    const op = { id: "-8", name: "BetaKid" };
    let now = 1000;
    const g = createGiver({
        now: () => now, players: () => [op], playerById: () => op, isAdmin: () => true, valid: () => true,
        kv: { get: (k) => store.get(k), set: (k, v) => { if (v === undefined) store.delete(k); else store.set(k, v); } },
        items: { give: (_p, s) => { given.push(s); return true; }, findIndex: () => -1 }, seams: { autoBook: true }, chat: () => {}, log: () => {},
    }, { makeBook: () => "book" });
    assert.equal(g.given(), true);
    g.onSpawn(op, true, now);
    now += JOIN_DELAY + 200;
    g.tick(now);
    assert.deepEqual(given, []);
    assert.equal(store.get(BOOK_FLAG), FX.world[BOOK_FLAG], "the flag is not rewritten");
});

// ── the E2E twin carries the same strings ──────────────────────────────────────────────────────────────────────────
test("tests/e2e/scripts/e2e_upgrade.js embeds exactly this fixture (the E2E pack cannot read files: one source, two copies)", () => {
    const src = readFileSync(new URL("../e2e/scripts/e2e_upgrade.js", import.meta.url), "utf8");
    const m = /^const V012 = (\{.*\});$/m.exec(src);
    assert.ok(m, "the line `const V012 = {…};` is in e2e_upgrade.js");
    if (!m) return;
    const { _about, ...data } = FX;
    assert.deepEqual(JSON.parse(m[1]), data, "regenerate the line from the fixture, never the other way round");
    assert.ok(Array.isArray(_about));
});

// ── the next upgrade seen from this version: never destroy what it cannot read ───────────────────────────────────────
// The experiment of 2026-12-17 ran the downgrade for real: v0.1.2 on a world v0.2 had played in. It read a Photo Frame
// with a v0.2 snapshot as empty, hung another snapshot over the record, deleted it with the frame, and offered one
// button for a film of v0.2 frames — [Discard the film]. v0.2.0 will be in the field when a later version changes a
// format, and it cannot be fixed afterwards: the same genuine strings, stamped the way a later version would stamp its
// own, must come through every action of this version byte for byte.

/** A genuine string as a later version would write it: [label, value]. @param {string} json @param {"pic" | "px"} field */
function laterVersions(json, field) {
    const o = JSON.parse(json);
    return /** @type {[string, string][]} */ ([
        [`"v":2`, JSON.stringify({ ...o, v: 2 })],
        [`${field} of a format this version does not know`, JSON.stringify({ ...o, [field]: (field === "pic" ? "P9:" : "R9:") + o[field].slice(3) })],
        ["cut short (broken JSON)", json.slice(0, Math.floor(json.length / 2))],
    ]);
}

test("a genuine Photo Frame record stamped by a later version (\"v\":2, pic 'P9:…', cut short): not empty, nothing hung over it, not repaired, not deleted with its frame — the stored bytes are the same after every action", () => {
    const key = PF_KEYS[0];
    const pos = /** @type {NonNullable<ReturnType<typeof parseFrameKey>>} */ (parseFrameKey(key));
    const snap = SNAPS[0];
    const held = { slot: 0, typeId: snap.typeId, ident: /** @type {any} */ (identityOf(snap.props["filmcam:snap"])) };
    for (const [label, raw] of laterVersions(FX.world[key], "pic")) {
        const kv = memoryKV();
        for (const k of PF_KEYS) kv.map.set(k, FX.world[k]);
        kv.map.set(key, raw);
        const before = new Map(kv.map);
        const fs = loadFrames(kv).frames;
        assert.deepEqual([frameCount(fs), unreadableCount(fs)], [PF_KEYS.length - 1, 1], `${label}: in no cap, but known`);
        assert.ok(!frameList(fs).some((e) => e.key === key) && frameList(fs, { unreadable: true }).some((e) => e.key === key && e.unreadable === true), label);
        /** @type {string[]} */
        const calls = [];
        const block = { typeId: FRAME_BLOCK, pic: 2, face: "north" }; // the look the other version left
        /** @type {any} */
        const env = {
            readBlock: () => block, readSupport: () => "solid",
            readPlayer: (/** @type {string} */ id) => ({ id, name: "BetaKid", gameMode: "Survival", permissionLevel: 1 }),
            readSlot: () => ({ typeId: snap.typeId, snap: snap.props["filmcam:snap"], pic: snap.props["filmcam:pic"] }),
            hasFreeSlot: () => true,
            setPic: () => calls.push("setPic"), clearSlot: () => calls.push("clearSlot"), give: () => (calls.push("give"), true),
            drop: () => (calls.push("drop"), true), setAir: () => calls.push("setAir"), dropFrameItem: () => calls.push("dropFrameItem"),
            sound: () => calls.push("sound"),
        };
        const ops = /** @type {any[]} */ ([
            { type: "tap", pos, playerId: "p" }, { type: "tap", pos, playerId: "p", held }, { type: "hang", pos, playerId: "p", held },
            { type: "take", pos, playerId: "p", ident: held.ident }, { type: "take", pos, playerId: "p", admin: true }, { type: "poll", pos },
            { type: "break", pos, newTypeId: FRAME_BLOCK }, { type: "break", pos, newTypeId: "minecraft:air", breakerId: "p" }, { type: "break", pos, newTypeId: "minecraft:air" },
        ]);
        for (const op of ops) {
            const r = commitFrame(fs, op, env, 100);
            assert.ok(["unreadable", "no_record", "replaced"].includes(r.outcome), `${label}: ${op.type} → ${r.outcome}`);
            if (op.type === "tap" || op.type === "hang") assert.deepEqual(r.msg, { key: FRAME_MSG.unreadable }, `${label}: ${op.type}`);
            assert.deepEqual([...kv.map], [...before], `${label}: after ${op.type}${op.held ? " with a snapshot" : ""}${op.breakerId ? " by a player" : ""} every stored byte is the same`);
        }
        assert.deepEqual(calls, [], `${label}: no block write, no give, no drop, no slot cleared`);
    }
    // the genuine record itself reads as it always did (the rule is about what CANNOT be read)
    assert.ok(readRecord(FX.world[key]));
});

test("genuine W1 frames stamped by a later version (\"v\":2, px 'R9:…', cut short): never blank, never dropped by a development, and a film of nothing else is not offered [Discard the film] — planDiscard refuses it even when asked", () => {
    const roll = partObj.roll;
    const film = /** @type {NonNullable<ReturnType<typeof parseFilm>>} */ (parseFilm(FILM_PART));
    assert.ok(film.fr.length >= 3, "the partly developed genuine film still lists frames");
    const [a, b] = film.fr; // a stays a genuine W1 record, b is stamped
    for (const [label, raw] of laterVersions(W1.n, "px")) {
        const kv = memoryKV();
        for (const i of film.fr) kv.map.set(frameKey(roll, i), W1.n);
        kv.map.set(frameKey(roll, b), raw);
        kv.map.set(rollKey(roll), FX.world[rollKey(roll)]);
        const before = new Map(kv.map);
        const { store } = loadStore(kv, 5000);
        assert.deepEqual([...kv.map], [...before], `${label}: loading the store writes nothing`);
        assert.equal(rollInfo(store, roll)?.frames.has(b), true, `${label}: the frame is stored — its key exists`);
        assert.equal(readFrame(store, roll, b), raw, `${label}: read back whole`);
        assert.equal(decodeStoreFrame(raw).ok, false, `${label}: and this version cannot decode it`);
        const hasFrame = (/** @type {number} */ i) => rollInfo(store, roll)?.frames.has(i) ?? false;
        const slots = /** @type {any[]} */ (Array.from({ length: 36 }, (_, k) => (k === 0 ? { typeId: "filmcam:exposed_film", amount: 1, film: FILM_PART } : undefined)));
        // before any viewer or develop job has looked (the damage log is empty): planned like the others, never blank
        const fresh = planDarkroom({ film, filmSlot: 0, hasFrame, slots, creative: true });
        assert.deepEqual(fresh.blank, [], `${label}: not counted as blank`);
        assert.ok(!fresh.buttons.includes("discard"), label);
        // the develop job skipped it as damaged and developed frame a: the commit keeps it on the film and in the store
        const plan = planCommit({ roll, filmSlot: 0, frames: [{ i: a, process: "night" }] }, { film, filmSlot: 0, hasFrame, slots, creative: true });
        assert.equal(plan.ok, true, label);
        if (plan.ok !== true) continue;
        assert.ok(!plan.blank.includes(b) && plan.filmEmpties === false, `${label}: not blank, and it keeps the film`);
        const tail = commitTail(film, plan, [a]);
        assert.ok(tail.film?.fr.includes(b) && !tail.deleteRoll && !tail.deleteFrames.includes(b), `${label}: stays on the film; only frame ${a} is deleted`);
        // once it is known damaged (the job, a viewer): counted, never planned, the film kept
        const known = planDarkroom({ film, filmSlot: 0, hasFrame, isDamaged: () => true, slots, creative: true });
        assert.deepEqual([known.live, known.blank, known.damaged, known.kept, known.buttons], [[], [], film.fr, true, ["negatives"]], label);
        // a forged press of [Discard the film] deletes nothing
        assert.deepEqual(planDiscard(roll, { film, filmSlot: 0, hasFrame, isDamaged: () => true, slots }), { ok: false, msg: DARK_MSG.changed }, label);
        assert.deepEqual([...kv.map], [...before], `${label}: every stored byte is the same`);
    }
    // frames whose record is simply GONE stay blank as before: that film is the one that may be discarded
    const none = planDarkroom({ film, filmSlot: 0, hasFrame: () => false, slots: [] });
    assert.deepEqual([none.blank, none.allBlank, none.buttons], [film.fr, true, ["discard"]]);
    assert.equal(planDiscard(roll, { film, filmSlot: 0, hasFrame: () => false, slots: [] }).ok, true);
});

test("genuine v0.1.2 items stamped by a later version: a snapshot (snap \"v\":2 or pic 'P9:…') is refused by a Photo Frame with 'This snapshot is damaged' (nothing written, the slot kept) and still passes into a vanilla item frame (its data travels whole)", () => {
    const snap = SNAPS[1];
    const item = { typeId: snap.typeId, snap: snap.props["filmcam:snap"], pic: snap.props["filmcam:pic"] };
    const variants = /** @type {[string, typeof item][]} */ ([
        ["snap \"v\":2", { ...item, snap: JSON.stringify({ ...JSON.parse(item.snap), v: 2 }) }],
        ["pic 'P9:…'", { ...item, pic: "P9:" + item.pic.slice(3) }],
    ]);
    for (const [label, it] of variants) {
        assert.equal(decodeSnapshot(it.snap, it.pic).ok, false, `${label}: this version cannot show it`);
        assert.equal(encodeHangRecord({ id: it.typeId, snap: JSON.parse(it.snap), pic: it.pic, by: "BetaKid", byId: "p" }), null, `${label}: no record is made of it`);
        const kv = memoryKV();
        const fs = loadFrames(kv).frames;
        /** @type {string[]} */
        const calls = [];
        /** @type {any} */
        const env = {
            readBlock: () => ({ typeId: FRAME_BLOCK, pic: 0, face: "north" }), readSupport: () => "solid",
            readPlayer: (/** @type {string} */ id) => ({ id, name: "BetaKid", gameMode: "Survival", permissionLevel: 1 }), readSlot: () => it,
            hasFreeSlot: () => true, setPic: () => calls.push("setPic"), clearSlot: () => calls.push("clearSlot"), give: () => true, drop: () => true,
            setAir: () => {}, dropFrameItem: () => {}, sound: () => calls.push("sound"),
        };
        const pos = { dim: "minecraft:overworld", x: 1, y: 2, z: 3 };
        const r = commitFrame(fs, { type: "tap", pos, playerId: "p", held: { slot: 0, typeId: it.typeId, ident: /** @type {any} */ (identityOf(it.snap)) } }, env, 0);
        assert.deepEqual([r.ok, r.outcome, r.msg], [false, "damaged", { key: FRAME_MSG.damaged }], label);
        assert.deepEqual([calls, kv.map.size], [[], 0], `${label}: nothing written, the slot not cleared`);
        assert.deepEqual(vanillaFrameRule("minecraft:frame", it.typeId), { action: "hint", msg: FRAME_MSG.vframeSnapshot }, label);
    }
    // the genuine camera with 5 frames is still refused by a vanilla frame
    assert.equal(vanillaFrameRule("minecraft:frame", "filmcam:camera", CAM).action, "refuse");
});
