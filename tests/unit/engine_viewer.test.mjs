// engine/viewer_pages.js + engine/viewer_flow.js — the photo viewers (spec §7 Negatives, §9; v0.2: true colour, two
// tiers, the camera's frames), driven through a fake ctx (a fake inventory, the real core film store over a memory KV,
// a fake clock and scheduler, a fake work queue) and fake forms.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
    DEFAULT_TIER, TIERS, RENDER_GAP_TICKS, effectiveTier, nextTier, pictureButton, snapshotCaption, negativeCaption,
    blankCaption, mainPage, detailsPage, pictureText, snapshotKey, negativeKey, createLru, zoomOf, KEYS, shortName, TITLE_NAME_MAX,
    filmPages, textOnly, pixelsOf, CACHE_SIZE, CACHE_PIXELS,
} from "../../src/behavior_pack/scripts/engine/viewer_pages.js";
import {
    createViewer, createLane, frameHeader, bodySteps, oldNegativeSteps, SOUND_PAGE, NEGATIVE_SIZE, LANE_MS, LANE_LINE_TICKS, NEGATIVE_STEPS, OPENING_STEPS,
} from "../../src/behavior_pack/scripts/engine/viewer_flow.js";
import { createDamageLog } from "../../src/behavior_pack/scripts/engine/darkroom_job.js";
import { ENGINE, implement, setStubLogger } from "../../src/behavior_pack/scripts/engine/registry.js";
import { memoryKV, loadStore, newRollId, commitStoreFrame, FILM_CAP, deleteFrames, rollInfo, frameKey } from "../../src/behavior_pack/scripts/core/film_store.js";
import {
    encodeStoreFrame, decodeStoreFrame, encodeFilmRecord, encodeSnapshot, encodeSnapshotP2, encodeSnapshotP3, SNAPSHOT_IDS, decodeSnapshot,
} from "../../src/behavior_pack/scripts/core/codec.js";
import { develop, TC_GREY } from "../../src/behavior_pack/scripts/core/develop.js";
import { fineText, tcText, parsePicture } from "../../src/behavior_pack/scripts/core/glyphs.js";
import { PICTURE_MARKERS } from "../../src/behavior_pack/scripts/core/ui_codes.js";
import { snapshotSnap } from "../../src/behavior_pack/scripts/core/darkroom.js";
import { packPixel, hazeWord, depthCode, SKY_WORD, KIND_BLOCK, FACE_UP, FACE_NS, HEAT_ORGANIC, HEAT_AMBIENT, FLAG_FOLIAGE } from "../../src/behavior_pack/scripts/core/pixel.js";
import {
    parseFilmData, serializeFilm, filmLore, FILM_DP, SNAP_DP, PIC_DP, CAM_DP, ITEM_EXPOSED, ITEM_CAMERA, checkSnapshotItem, snapLore,
    parseCam, serializeCam,
} from "../../src/behavior_pack/scripts/core/item_data.js";
import { zoomCode } from "../../src/behavior_pack/scripts/core/zoom.js";
import { openPictureSteps, packSteps } from "../../src/behavior_pack/scripts/core/photo/picture_text.js";
import { developSteps } from "../../src/behavior_pack/scripts/core/photo/draw.js";
import { checkForm, assertLangArgs } from "./lang_args.mjs";
import { run as finish } from "./photo_golden.mjs";
import { readFileSync } from "node:fs";
import v8 from "node:v8";
import vm from "node:vm";

afterEach(assertLangArgs); // every engine-built {translate} has its %s count of arguments (lang_args.mjs, review R8)

setStubLogger(() => {});

// ── a small fake world ─────────────────────────────────────────────────────────
const W = 80, H = 60;
const LETTER = { plain: "p", night: "n", thermal: "t" };

/** A synthetic landscape (sky, haze, grass, a stone block) whose house moves with `variant`. */
function sceneWords(variant = 0) {
    const words = new Uint32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (y < 20) words[i] = y > 17 ? hazeWord(depthCode(80)) : SKY_WORD;
        else if (x >= 20 + variant * 6 && x < 40 + variant * 6 && y >= 24 && y < 44) words[i] = packPixel({ kind: KIND_BLOCK, albedo: 11, L: 15, S: 15, heat: HEAT_AMBIENT, face: FACE_NS, depth: depthCode(12), flags: 0 });
        else words[i] = packPixel({ kind: KIND_BLOCK, albedo: 1, L: 15, S: 15, heat: HEAT_ORGANIC, face: FACE_UP, depth: depthCode(4 + (H - y)), flags: FLAG_FOLIAGE });
    }
    return words;
}
function header(o = {}) {
    return {
        v: 1, w: W, h: H, pal: 1, mode: o.mode ?? "plain", zoom: o.zoom ?? 1, vfov: 70, tele: 0, dim: "minecraft:overworld",
        biome: "minecraft:plains", tod: 6000, day: 5, moon: 0, wx: "clear", uw: 0, eye: [10.5, -58.4, 20.5], yaw: 0, pitch: 0,
        by: o.by ?? "Alex", byId: o.byId ?? "-7", at: 1, tick: 1, reach: 96, top: [["tile.grass.name", 2400]], mobs: [["entity.sheep.name", 2]],
        who: [], ms: 1200, av: "0.1.1",
    };
}

function fakeWorld() {
    const store = loadStore(memoryKV(), 0).store;
    const t = { now: 1000, ms: 0, msPerCall: 0 };
    const timers = [];
    const sessions = new Map(), prefs = new Map(), players = new Map();
    const errors = [], sounds = [];
    /** What the actionbar's progress line was told, in order (null: cleared). @type {{ p: string, tick: number, content: any }[]} */
    const lines = [];
    /** The work queue's jobs (pending captures: 'Being exposed…'). @type {{ kind: string, data?: any }[]} */
    const jobs = [];
    let settings = Object.freeze({ captionCoords: false, telephoto: true, captureLoad: "normal" });
    const slotOf = (p, i) => {
        if (!Number.isInteger(i) || i < 0 || i >= 36) return undefined;
        return {
            isValid: true,
            hasItem: () => !!p.inv[i],
            get typeId() { if (!p.inv[i]) throw new Error("The container slot is empty"); return p.inv[i].typeId; },
            get amount() { return p.inv[i]?.amount ?? 0; },
            set amount(v) { p.inv[i].amount = v; },
            get nameTag() { return p.inv[i]?.nameTag; },
            getDynamicProperty: (k) => p.inv[i]?.dp[k],
            setDynamicProperty: (k, v) => { p.inv[i].dp[k] = v; },
            setLore: (l) => { p.inv[i].lore = l; },
            setItem: (s) => { p.inv[i] = s ? { ...s, dp: { ...s.dp } } : null; },
        };
    };
    const typeOf = (s) => (s && s.hasItem() ? s.typeId : undefined);
    const ctx = {
        now: () => t.now,
        clock: () => (t.ms += t.msPerCall),
        later: (ticks, fn) => timers.push({ at: t.now + Math.max(0, Math.floor(ticks)), fn }),
        session: (p) => {
            let s = sessions.get(p.id);
            if (!s) sessions.set(p.id, (s = { c: {} }));
            return s;
        },
        valid: (p) => !!p && p.isValid !== false,
        error: (where, e) => errors.push([where, String(e)]),
        dbg: () => {},
        log: () => {},
        sound: (p, id, o = {}) => sounds.push({ p: p.id, id, o }),
        store,
        settings: { get: () => settings },
        prefs: { get: (p, n) => prefs.get(`${p.id}|${n}`), set: (p, n, v) => prefs.set(`${p.id}|${n}`, v) },
        playerById: (id) => players.get(id),
        actionbar: { progress: (p, content) => lines.push({ p: p.id, tick: t.now, content }) },
        queue: { jobs: () => jobs.slice() },
        items: {
            selected: (p) => p.selected,
            slot: slotOf,
            typeOf,
            readFilm: (s) => parseFilmData(s?.getDynamicProperty(FILM_DP)),
            readCam: (s) => parseCam(s?.getDynamicProperty(CAM_DP)),
            readSnapshot: (s) => ({ snap: s?.getDynamicProperty(SNAP_DP), pic: s?.getDynamicProperty(PIC_DP) }),
            findIndex: (p, typeId, match) => {
                for (let i = 0; i < 36; i++) {
                    const s = slotOf(p, i);
                    if (typeOf(s) === typeId && (!match || match(s, i))) return i;
                }
                return -1;
            },
        },
    };
    const w = {
        ctx, store, t, errors, sounds, prefs, players, jobs, lines,
        setSettings: (o) => { settings = Object.freeze({ ...settings, ...o }); },
        player(name = "Alex") {
            const p = { id: `id-${name}`, name, inv: Array(36).fill(null), selected: 0, isValid: true };
            players.set(p.id, p);
            return p;
        },
        /** Advance the fake clock tick by tick, running due timers, letting the flows' promises settle. */
        async tick(n = 1) {
            for (let k = 0; k < n; k++) {
                t.now += 1;
                for (const tm of timers.splice(0).sort((a, b) => a.at - b.at)) {
                    if (tm.at <= t.now) tm.fn();
                    else timers.push(tm);
                }
                await settle();
            }
        },
        pending: () => timers.length,
    };
    return w;
}
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

/** An exposed film with `frames` frames in the store, in slot `slot`. */
function giveFilm(w, p, o = {}) {
    const n = o.frames ?? 3;
    const modes = o.modes ?? ["plain", "night", "thermal"], zooms = o.zooms ?? [1, 1.5, 2];
    const roll = newRollId(w.store, () => 0.42 + 0.01 * w.store.rolls.size);
    let m = "";
    for (let i = 0; i < n; i++) {
        const mode = modes[i % modes.length], zoom = zooms[i % zooms.length];
        const frame = encodeStoreFrame(header({ mode, zoom, by: p.name, byId: p.id }), sceneWords(i));
        const r = commitStoreFrame(w.store, { roll, itemN: i, frame, by: p.name, byId: p.id, playerId: p.id, playerName: p.name, now: w.t.now });
        assert.ok(r.ok, "fixture frame stored");
        m += LETTER[mode] + zoomCode(zoom);
    }
    const film = { v: 1, roll, cap: FILM_CAP, shot: n, by: p.name, byId: p.id, t0: 1, t1: 2, fr: [...Array(n).keys()], m };
    p.inv[o.slot ?? 0] = { typeId: ITEM_EXPOSED, amount: 1, dp: { [FILM_DP]: serializeFilm(film) }, lore: filmLore(film) };
    return { roll, film };
}
/** A v0.1 DISPLAY256 picture of the scene (a P1 snapshot's indices: the section of its process). */
function p1Indices(process) {
    const start = { color: 0, bw: 128, night: 160, ir: 192 }[process];
    return Uint8Array.from({ length: W * H }, (_, i) => start + (process === "color" ? (i >> 6) % 128 : (i >> 6) % 32));
}
/** A 160×120 v0.2 picture: TC codes of the process's kind, 250 colours (a P2 palette holds them exactly). */
const bigCodes = (process) => Uint16Array.from({ length: 160 * 120 }, (_, i) => (process === "bw" ? TC_GREY : 0) + ((i >> 4) % 250) * (process === "bw" ? 1 : 16));
/**
 * A developed snapshot item in `slot`: a v0.2 P2 picture (the darkroom's: the 80×60 scene developed, or with big a
 * 160×120 one), or with p1 a v0.1 P1 picture.
 */
function giveSnapshot(w, p, o = {}) {
    const process = o.process ?? "color";
    const h = o.big ? { ...header({ mode: "plain", by: p.name, byId: p.id }), w: 160, h: 120 } : header({ mode: "plain", by: p.name, byId: p.id });
    const snapObj = snapshotSnap({ process, roll: "abcd1234", i: o.fr ?? 2, header: h, by: p.name, byId: p.id, day: 7 });
    let snap, pic, codes, indices;
    if (o.p1) {
        indices = p1Indices(process);
        ({ snap, pic } = encodeSnapshot(snapObj, indices));
    } else {
        codes = o.big ? bigCodes(process) : develop(sceneWords(1), h, process);
        ({ snap, pic } = encodeSnapshotP2(snapObj, codes));
    }
    checkSnapshotItem({ typeId: SNAPSHOT_IDS[process], snap, pic });
    p.inv[o.slot ?? 0] = { typeId: SNAPSHOT_IDS[process], amount: 1, dp: { [SNAP_DP]: snap, [PIC_DP]: o.pic ?? pic }, lore: snapLore(snapObj), nameTag: o.name };
    return { snap, pic, snapObj, codes, indices };
}
/**
 * A camera in `slot` whose film shot `shot` frames: the first `stored` of them in the store, dev marking some developed.
 * @returns {{ roll: string, camId: string, film: any }}
 */
function giveCamera(w, p, o = {}) {
    const shot = o.shot ?? 3, stored = o.stored ?? shot, dev = o.dev ?? [];
    const roll = newRollId(w.store, () => 0.31 + 0.01 * w.store.rolls.size);
    let m = "";
    for (let i = 0; i < shot; i++) {
        m += "p" + zoomCode(i % 2 ? 2 : 1);
        if (i >= stored || dev.includes(i)) continue;
        const frame = encodeStoreFrame(header({ mode: "plain", zoom: i % 2 ? 2 : 1, by: p.name, byId: p.id }), sceneWords(i));
        assert.ok(commitStoreFrame(w.store, { roll, itemN: i, frame, by: p.name, byId: p.id, playerId: p.id, playerName: p.name, now: w.t.now }).ok);
    }
    const film = { roll, n: shot, cap: FILM_CAP, by: p.name, byId: p.id, m, ...(dev.length ? { dev } : {}) };
    const camId = o.camId ?? "cam00001";
    p.inv[o.slot ?? 0] = { typeId: ITEM_CAMERA, amount: 1, dp: { [CAM_DP]: serializeCam({ v: 1, id: camId, mode: "plain", zoom: 1, film }) } };
    return { roll, camId, film };
}

/** Fake forms: records every page, answers with the next scripted answer (none = the player closed it). */
function fakeUi() {
    const ui = {
        shown: [],
        answers: [],
        actionForm: (title, body, buttons) => ({ kind: "action", title, body, buttons }),
        show: async (form) => {
            checkForm(form, "viewer form");
            ui.shown.push(form);
            const a = ui.answers.shift();
            return a ? a(form) : { canceled: true, cancelationReason: "UserClosed" };
        },
    };
    return ui;
}
function hasKey(m, key) {
    if (!m || typeof m !== "object") return false;
    if (m.translate === key) return true;
    if (Array.isArray(m)) return m.some((x) => hasKey(x, key));
    if (m.with && hasKey(m.with, key)) return true;
    return Array.isArray(m.rawtext) && m.rawtext.some((x) => hasKey(x, key));
}
const press = (key) => (form) => {
    const i = form.buttons.findIndex((b) => hasKey(b.text, key));
    return i < 0 ? { canceled: true } : { canceled: false, selection: i };
};
const buttonKeys = (form) => form.buttons.map((b) => b.text.translate);
/** The English text of a RawMessage built by our pages (only the keys these tests need). */
const EN = {
    "filmcam.viewer.title": "Frame %s/%s ∙ %s", "filmcam.msg.viewer.title_blank": "Frame %s/%s", "filmcam.process.color": "Full color",
    "filmcam.process.night": "Night enhancement", "filmcam.process.negative": "Negative", "filmcam.process.bw": "Black & White",
    "filmcam.process.ir": "Infrared", Snapshot: "Snapshot",
};
function render(m) {
    if (m === undefined || m === null) return "";
    if (typeof m === "string") return m;
    if (m.text !== undefined) return m.text;
    if (m.translate !== undefined) {
        const args = (m.with?.rawtext ?? []).map(render);
        let n = 0;
        return (EN[m.translate] ?? `⟦${m.translate}⟧`).replace(/%s/g, () => args[n++] ?? "");
    }
    return (m.rawtext ?? []).map(render).join("");
}
const press0 = (slot = 0) => ({ slot, tick: 1, source: "use", action: "negatives", kind: "exposed" });

// ── pure pages ─────────────────────────────────────────────────────────────────
test("tiers (v0.2): fine and text; the default is fine (one constant, R3 passed); v0.1's simple, unset and junk read the default; the cycle fine → text → fine", () => {
    assert.equal(DEFAULT_TIER, "fine");
    assert.deepEqual([...TIERS], ["fine", "text"]);
    for (const raw of [undefined, null, "", "sharp", 3, "Fine", "simple"]) assert.equal(effectiveTier(raw), "fine", String(raw));
    assert.equal(nextTier("fine"), "text");
    assert.equal(nextTier("text"), "fine");
    assert.equal(nextTier("simple"), "text", "a stored 'simple' is fine, so the next is text");
    assert.equal(nextTier(undefined), "text", "unset counts as the default");
    assert.deepEqual(pictureButton("simple").text, { translate: "filmcam.msg.menu.btn.picture", with: { rawtext: [{ translate: "filmcam.tier.fine" }] } });
    assert.deepEqual(pictureButton("text").text, { translate: "filmcam.msg.menu.btn.picture", with: { rawtext: [{ translate: "filmcam.tier.text" }] } });
});

test("titles: a snapshot is 'Snapshot' (or its anvil name, short), never 'Frame 3/12'; a negative 'Frame 3/12 ∙ 2×' — no mode, no process (R3: a long title reached the close X)", () => {
    assert.deepEqual(snapshotCaption(undefined), { translate: "Snapshot" }, "the item's own name («Снимок»)");
    assert.equal(render(snapshotCaption()), "Snapshot");
    for (const bad of ["", "   ", "§c§l", 42]) assert.deepEqual(snapshotCaption(/** @type {any} */ (bad)), { translate: "Snapshot" }, JSON.stringify(bad));
    assert.deepEqual(snapshotCaption("Gallery"), { text: "Gallery" }, "an anvil name");
    assert.deepEqual(snapshotCaption("  Gallery "), { text: "Gallery" });
    // a long name is cut to TITLE_NAME_MAX visible characters, the last one '…' (pixel font)
    assert.equal(TITLE_NAME_MAX, 18);
    assert.equal(shortName("Grandma's house by the lake"), "Grandma's house b…");
    assert.equal(shortName("Бабушкин дом у озера летом"), "Бабушкин дом у оз…");
    assert.equal(shortName("A sunny day in May"), "A sunny day in May", "exactly 18: kept");
    assert.equal(shortName("Our house in front "), "Our house in front", "trimmed first");
    assert.equal(shortName("Twelve snapshots: a new day"), "Twelve snapshots:…", "no space before the '…'");
    // formatting codes are kept and not counted ('§' + one character is not drawn)
    assert.equal(shortName("§cRed§r barn at sunset, day 4"), "§cRed§r barn at sunse…", "17 visible + '…'");
    assert.equal(shortName("§cRed barn"), "§cRed barn");
    // negatives and blank frames keep their titles
    assert.equal(render(negativeCaption(2, 12, "n2")), "Frame 3/12 ∙ 2×");
    assert.equal(render(negativeCaption(0, 12, "th")), "Frame 1/12 ∙ 1.5×");
    assert.equal(render(negativeCaption(4, 12, "--", { zoom: 2 })), "Frame 5/12 ∙ 2×", "an unknown code: the record's zoom");
    assert.equal(render(negativeCaption(4, 12, "--")), "Frame 5/12", "nothing known: the blank title");
    assert.equal(render(blankCaption(2, 12)), "Frame 3/12");
    assert.equal(zoomOf("p8"), 8);
    // the longest title any viewer can show: R3's 'Frame 3/12 ∙ Full color ∙ Plain view' (36 characters, ≈ 175 GUI px)
    // reached the X; 'Frame 12/12 ∙ Night enhancement' (31, ≈ 167 GUI px) would have been barely shorter
    const visible = (t) => t.replace(/§./g, "");
    const titles = [
        render(snapshotCaption()), render(snapshotCaption("x".repeat(50))), render(snapshotCaption("§a".repeat(30) + "y".repeat(40))),
        ...["p1", "ph", "n2", "t4", "p8", "--"].map((c) => render(negativeCaption(11, 12, c))),
    ].map(visible);
    const longest = titles.sort((a, b) => b.length - a.length)[0];
    assert.equal(longest.length, 18, longest);
    assert.ok(titles.every((t) => t.length <= 18), titles.join(" | "));
});

test("main page buttons, the ones the reader needs most first: negatives Next/Previous/Details/Picture (+ Darkroom Table last), a frame Take first, a snapshot Details/Picture", () => {
    const pic = { process: "color", header: header(), codes: new Uint16Array(W * H), w: W, h: H };
    const ids = (m) => mainPage(m).buttons.map((b) => b.id);
    const neg = { ...pic, process: "negative", codes: new Uint16Array(W * H).fill(0xfff) };
    assert.deepEqual(ids({ kind: "negative", tier: "fine", caption: "c", pic: neg, count: 3 }), ["next", "prev", "details", "picture"]);
    assert.deepEqual(ids({ kind: "negative", tier: "fine", caption: "c", pic: neg, count: 3, table: true }), ["next", "prev", "details", "picture", "table"]);
    assert.deepEqual(ids({ kind: "camera", tier: "fine", caption: "c", pic: neg, count: 3 }), ["next", "prev", "details", "picture"], "the camera's frames page like negatives");
    assert.deepEqual(ids({ kind: "negative", tier: "fine", caption: "c", pic: neg, count: 1 }), ["details", "picture"], "one frame: no Next/Previous");
    assert.deepEqual(ids({ kind: "camera", tier: "fine", caption: "c", pic: { process: "negative", developed: true }, count: 2 }), ["next", "prev", "picture"], "developed: no Details");
    assert.deepEqual(ids({ kind: "camera", tier: "fine", caption: "c", pic: { process: "negative", exposing: true }, count: 2 }), ["next", "prev", "again", "picture"], "being exposed: [Look again] where Details would be");
    assert.deepEqual(ids({ kind: "camera", tier: "text", caption: "c", pic: { process: "negative", exposing: true }, count: 1, table: true }), ["again", "picture", "table"],
        "one frame being exposed: [Look again] first — the page's only button was [Picture: …], which also switched the tier");
    assert.deepEqual(mainPage({ kind: "camera", tier: "fine", caption: "c", pic: { process: "negative", exposing: true }, count: 1 }).buttons[0].text, { translate: KEYS.again });
    assert.deepEqual(ids({ kind: "frame", tier: "fine", caption: "c", pic, canTake: true }), ["take", "details", "picture"]);
    assert.deepEqual(ids({ kind: "frame", tier: "fine", caption: "c", pic, canTake: false }), ["details", "picture"]);
    assert.deepEqual(ids({ kind: "snapshot", tier: "simple", caption: "c", pic }), ["details", "picture"], "v0.1's simple reads as fine");
    assert.deepEqual(ids({ kind: "snapshot", tier: "text", caption: "c", pic }), ["picture"], "text tier: the card is the body, no Details");
    assert.deepEqual(ids({ kind: "negative", tier: "fine", caption: "c", pic: { process: "negative", blank: true }, count: 3 }), ["next", "prev", "picture"], "blank: no Details");
    assert.deepEqual(ids({ kind: "snapshot", tier: "fine", caption: "c", pic: { process: "color", damaged: true } }), ["picture"], "damaged: no Details");
    for (const m of [{ kind: "snapshot", tier: "fine", caption: "c", pic }]) for (const b of mainPage(m).buttons) assert.ok(!JSON.stringify(b.text).includes("§"), "no colour codes on buttons");
});

test("main page bodies: fine = the width's marker title + the picture and nothing else (true colour or v0.1); text = the caption card; blank; damaged; developed; being exposed", () => {
    const h = header();
    const codes = develop(sceneWords(0), h, "color");
    const pic = { process: "color", header: h, codes, w: W, h: H };
    const fine = mainPage({ kind: "snapshot", tier: "fine", caption: { text: "Frame 1/12" }, pic });
    assert.deepEqual(fine.title, { rawtext: [{ text: `${PICTURE_MARKERS[80]}§r` }, { text: "Frame 1/12" }] });
    assert.equal(fine.body, tcText(codes, W, H), "the body is exactly the true-colour picture");
    // a 160×120 picture: the 160-wide marker (the RP draws it at 0.12)
    const big = bigCodes("color");
    const fine160 = mainPage({ kind: "snapshot", tier: "fine", caption: { text: "S" }, pic: { process: "color", header: { ...h, w: 160, h: 120 }, codes: big, w: 160, h: 120 } });
    assert.deepEqual(fine160.title, { rawtext: [{ text: `${PICTURE_MARKERS[160]}§r` }, { text: "S" }] });
    assert.equal(fine160.body, tcText(big, 160, 120));
    // a v0.1 P1 picture: page F5 at 80 wide; v0.1's simple tier reads as fine
    const old = mainPage({ kind: "snapshot", tier: "simple", caption: { text: "S" }, pic: { process: "night", header: h, indices: p1Indices("night"), w: W, h: H } });
    assert.equal(old.body, fineText(p1Indices("night"), W, H));
    assert.equal(old.title.rawtext[0].text, `${PICTURE_MARKERS[80]}§r`);
    // a width the RP has no label pair for: the caption card instead of a picture that would wrap
    const odd = mainPage({ kind: "snapshot", tier: "fine", caption: "c", pic: { process: "color", header: h, codes: new Uint16Array(100 * 75), w: 100, h: 75 } });
    assert.ok(hasKey(odd.body, "filmcam.msg.caption.where") && typeof odd.title === "string");
    const text = mainPage({ kind: "snapshot", tier: "text", caption: "c", pic, name: "Grandma's house" });
    assert.ok(hasKey(text.body, "filmcam.msg.caption.by") && hasKey(text.body, "filmcam.msg.caption.where") && hasKey(text.body, "filmcam.process.color"), JSON.stringify(text.body).slice(0, 200));
    assert.equal(text.body.rawtext[0].text, "Grandma's house", "an anvil name first");
    const blank = mainPage({ kind: "negative", tier: "fine", caption: "c", pic: { process: "negative", blank: true }, count: 2 });
    assert.deepEqual(blank.body, { translate: KEYS.blank });
    const bad = mainPage({ kind: "snapshot", tier: "fine", caption: "c", pic: { process: "color", damaged: true, header: h } });
    assert.ok(hasKey(bad.body, KEYS.damaged) && hasKey(bad.body, "filmcam.msg.caption.where"), "damaged + whatever caption is readable");
    // …and right under it, before the card: data this version can't read is most likely a later version's — keep the item
    assert.deepEqual(bad.body.rawtext.slice(0, 3), [{ translate: KEYS.damaged }, { text: "§r\n" }, { translate: KEYS.newer }]);
    for (const kind of ["negative", "camera"]) {
        const neg = mainPage({ kind, tier: "fine", caption: "c", pic: { process: "negative", damaged: true }, count: 1 });
        assert.deepEqual(neg.body, { rawtext: [{ translate: KEYS.frameDamaged }, { text: "§r\n" }, { translate: KEYS.newer }] }, kind);
    }
    assert.ok(!hasKey(blank.body, KEYS.newer) && !hasKey(fine.body, KEYS.newer) && !hasKey(text.body, KEYS.newer), "only a damaged page says it");
    assert.equal(typeof bad.title, "string", "never the fine marker without a picture");
    const dev = mainPage({ kind: "camera", tier: "fine", caption: "c", pic: { process: "negative", developed: true }, count: 2 });
    assert.deepEqual(dev.body, { translate: KEYS.developed });
    assert.equal(dev.title, "c");
    const exp = mainPage({ kind: "camera", tier: "fine", caption: "c", pic: { process: "negative", exposing: true }, count: 2 });
    assert.deepEqual(exp.body, { translate: KEYS.exposing });
});

test("details: the caption card (coordinates only while captionCoords is on) and [Back]", () => {
    const pic = { process: "negative", header: header() };
    const off = detailsPage({ caption: "c", pic, settings: { captionCoords: false } });
    const on = detailsPage({ caption: "c", pic, settings: { captionCoords: true } });
    assert.ok(!hasKey(off.body, "filmcam.msg.caption.coords") && hasKey(on.body, "filmcam.msg.caption.coords"));
    assert.ok(hasKey(on.body, "filmcam.process.negative"), "a negative's card names the Negative process");
    assert.deepEqual(off.buttons.map((b) => b.id), ["back"]);
    assert.deepEqual(off.buttons[0].text, { translate: "filmcam.viewer.back" });
});

test("pictureText builds the fine glyphs once; filmPages; cache keys tell data apart; the LRU evicts the oldest", () => {
    const pic = { process: "bw", codes: develop(sceneWords(0), header(), "bw"), w: W, h: H };
    const codes = pic.codes, a = pictureText(pic, "fine");
    assert.equal(pictureText(pic, "fine"), a);
    assert.equal(a, tcText(pic.codes, W, H));
    assert.equal(pic.texts.fine, a);
    assert.equal(pictureText(pic, "simple"), a, "v0.1's simple reads as fine");
    assert.equal(pictureText(pic, "text"), "");
    assert.equal(pictureText({ process: "bw", w: W, h: H }, "fine"), "", "no picture data");
    assert.deepEqual(filmPages([5, 2, 9], [0, 2, 7]), [0, 2, 5, 7, 9], "frames still to develop and developed ones, once each, in frame order");
    assert.deepEqual(filmPages([], []), []);
    assert.notEqual(snapshotKey("{\"a\":1}", "P1:x"), snapshotKey("{\"a\":1}", "P1:y"));
    assert.notEqual(snapshotKey("{\"a\":1}", "P1:x"), snapshotKey("{\"a\":2}", "P1:x"));
    assert.equal(negativeKey("abcd1234", 3), "n|abcd1234|3");
    const lru = createLru(2);
    lru.set("a", 1); lru.set("b", 2); lru.get("a"); lru.set("c", 3);
    assert.equal(lru.get("b"), undefined, "b was the least recent");
    assert.equal(lru.get("a"), 1);
    assert.equal(lru.size, 2);
    lru.delete("a");
    assert.ok(lru.size === 1 && lru.get("c") === 3);
    // what the render cache keeps: the body, without what it was built from; weighed by its pixels
    assert.equal(pixelsOf(pic), W * H);
    assert.equal(pixelsOf({ process: "bw", w: W, h: H }), 0, "a header alone weighs nothing");
    assert.deepEqual(Object.keys(textOnly(pic)).sort(), ["h", "process", "texts", "w"]);
    assert.equal(pictureText(pic, "fine"), tcText(codes, W, H), "the body stays");
    const heavy = createLru(4, 10, (/** @type {number} */ v) => v);
    heavy.set("a", 4); heavy.set("b", 4); heavy.set("c", 4);
    assert.ok(heavy.get("a") === undefined && heavy.size === 2 && heavy.weight === 8, "the room is in weight, not only in entries");
    heavy.set("c", 1);
    assert.equal(heavy.weight, 5, "an entry set again is weighed again");
    heavy.set("d", 99);
    assert.ok(heavy.size === 1 && heavy.get("d") === 99, "one heavier than the room stays alone: it was just asked for");
    heavy.clear();
    assert.ok(heavy.size === 0 && heavy.weight === 0);
    assert.equal(frameHeader("{bad"), undefined);
    assert.equal(frameHeader(JSON.stringify({ v: 2, h: header() })), undefined);
    assert.equal(frameHeader(JSON.stringify({ v: 1, h: header(), px: "W1:x" }))?.w, 80);
});

// ── the flows ──────────────────────────────────────────────────────────────────
test("negatives: Look opens frame 1 in fine — the marker title 'Frame 1/12 ∙ 1×', the 'negative' development as the body; Next / Previous wrap; Details and Back", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    const { roll } = giveFilm(w, p, { frames: 3 });
    ui.answers.push(press(KEYS.next), press(KEYS.prev), press(KEYS.prev), press(KEYS.details), press(KEYS.back));
    v.openNegatives(p, press0());
    await w.tick(80);
    assert.equal(ui.shown.length, 6, ui.shown.map((f) => render(f.title)).join(" | "));
    const titles = ui.shown.map((f) => render(f.title).replace(/§./g, ""));
    assert.deepEqual(titles, ["Frame 1/12 ∙ 1×", "Frame 2/12 ∙ 1.5×", "Frame 1/12 ∙ 1×", "Frame 3/12 ∙ 2×", "Frame 3/12 ∙ 2×", "Frame 3/12 ∙ 2×"]);
    assert.ok(render(ui.shown[0].title).startsWith(`${PICTURE_MARKERS[80]}§r`), "fine: the 80-wide marker, then a reset");
    const want = tcText(develop(sceneWords(0), header({ mode: "plain", zoom: 1, by: p.name, byId: p.id }), "negative"), W, H);
    assert.equal(ui.shown[0].body, want, "the body is the frame's negative in true colour, exactly");
    assert.deepEqual(buttonKeys(ui.shown[0]), [KEYS.next, KEYS.prev, KEYS.details, KEYS.picture]);
    assert.ok(hasKey(ui.shown[4].body, "filmcam.process.negative") && hasKey(ui.shown[4].body, "filmcam.mode.thermal"), "Details: the card of frame 3 (thermal)");
    assert.deepEqual(buttonKeys(ui.shown[4]), [KEYS.back]);
    assert.equal(rollInfo(w.store, roll).hold, p.id, "opening the negatives is a sighting (hold = the viewer)");
    assert.deepEqual(w.errors, []);
});

test("every viewer button plays the page-turn sound (item.book.page_turn) for the presser only — [Next] [Previous] [Details] [Back] [Picture] [Take the snapshot] [Darkroom Table]; closing plays nothing", async () => {
    assert.equal(SOUND_PAGE, "item.book.page_turn", "spec §13, the handbook's sound");
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player(), other = w.player("Blake");
    giveFilm(w, p, { frames: 3 });
    ui.answers.push(press(KEYS.next), press(KEYS.prev), press(KEYS.details), press(KEYS.back), press(KEYS.picture));
    v.openNegatives(p, press0());
    await w.tick(120);
    assert.equal(ui.shown.length, 6, "five presses, then the sixth page closed");
    assert.deepEqual(w.sounds, Array(5).fill({ p: p.id, id: SOUND_PAGE, o: {} }), "one per press, to the presser only; none for the close");
    assert.ok(!w.sounds.some((x) => x.p === other.id));
    // a frame's [Take the snapshot]
    const saved = ENGINE.frames.take;
    implement("frames", { take: () => true });
    try {
        const s = giveSnapshot(w, p, { process: "bw", slot: 5 });
        const record = { v: 1, id: SNAPSHOT_IDS.bw, snap: JSON.parse(s.snap), pic: s.pic, by: "Blake", byId: "-3" };
        ui.answers.push(press(KEYS.take));
        v.openFrame(p, { key: "filmcam:pf|minecraft:overworld|1|2|3", pos: { dim: "minecraft:overworld", x: 1, y: 2, z: 3 }, record, canTake: true });
        await w.tick(20);
    } finally {
        implement("frames", { take: saved });
    }
    assert.equal(w.sounds.length, 6, "[Take the snapshot]");
    assert.ok(w.sounds.every((x) => x.p === p.id && x.id === SOUND_PAGE));
    // the darkroom's way back (a fresh world: the fixture makes one roll per world)
    const w2 = fakeWorld(), ui2 = fakeUi(), v2 = createViewer(w2.ctx, ui2);
    const p2 = w2.player();
    const { roll } = giveFilm(w2, p2, { frames: 1, slot: 7 });
    ui2.answers.push(press(KEYS.table));
    v2.openNegativesOf(p2, { roll, slot: 7, table: () => {} });
    await w2.tick(30);
    assert.deepEqual(w2.sounds, [{ p: p2.id, id: SOUND_PAGE, o: {} }], "[Darkroom Table]");
});

test("negatives: a frame whose record is missing is blank ('Frame 2/12', 'This frame is blank', no Details); the text tier reads the header only (no development)", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    const { roll } = giveFilm(w, p, { frames: 3 });
    deleteFrames(w.store, roll, [1]);
    ui.answers.push(press(KEYS.next));
    v.openNegatives(p, press0());
    await w.tick(60);
    assert.equal(render(ui.shown[1].title), "Frame 2/12");
    assert.deepEqual(ui.shown[1].body, { translate: KEYS.blank });
    assert.deepEqual(buttonKeys(ui.shown[1]), [KEYS.next, KEYS.prev, KEYS.picture]);
    // text tier
    const w2 = fakeWorld(), ui2 = fakeUi(), v2 = createViewer(w2.ctx, ui2);
    const p2 = w2.player();
    giveFilm(w2, p2, { frames: 2 });
    w2.prefs.set(`${p2.id}|tier`, "text");
    v2.openNegatives(p2, press0());
    await w2.tick(20);
    assert.ok(hasKey(ui2.shown[0].body, "filmcam.msg.caption.by"), "the caption card");
    assert.deepEqual(buttonKeys(ui2.shown[0]), [KEYS.next, KEYS.prev, KEYS.picture]);
    assert.equal(v2.stats().renders, 0, "no development for the text tier");
});

test("negatives: a record that does not decode ({v:9,…}) — 'This frame is damaged', no Details, no engine error; cached as damaged (no second decode), logged for the darkroom, never deleted; the text tier too", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const damaged = createDamageLog();
    const v = createViewer(w.ctx, ui, { damaged });
    const p = w.player();
    const { roll } = giveFilm(w, p, { frames: 2 });
    const future = JSON.stringify({ v: 9, h: header(), px: "W9:a newer version's payload" });
    w.store.kv.set(frameKey(roll, 1), future);
    ui.answers.push(press(KEYS.next), press(KEYS.next), press(KEYS.next));
    v.openNegatives(p, press0());
    await w.tick(120);
    assert.equal(ui.shown.length, 4, "frame 1, frame 2, frame 1, frame 2");
    const bad = ui.shown[1];
    assert.equal(render(bad.title), "Frame 2/12 ∙ 1.5×", "the title from the film's per-frame code, no fine marker");
    assert.ok(hasKey(bad.body, KEYS.frameDamaged) && !hasKey(bad.body, KEYS.damaged), JSON.stringify(bad.body));
    assert.equal(render(bad.body), "⟦filmcam.viewer.frame_damaged⟧§r\n⟦filmcam.viewer.newer⟧", "the damaged line, 'a newer Film Camera version may show it', nothing else: no header is readable");
    assert.deepEqual(buttonKeys(bad), [KEYS.next, KEYS.prev, KEYS.picture], "no Details on a damaged page");
    assert.deepEqual(ui.shown[3].title, bad.title);
    assert.deepEqual(ui.shown[3].body, bad.body, "still damaged on the next visit");
    assert.equal(parsePicture(ui.shown[2].body)?.page, "tc", "frame 1 is unaffected");
    const st = v.stats();
    assert.deepEqual([st.renders, st.ahead], [1, 1], "frame 1 developed once, frame 2 looked at once (ahead, within the render gap): the revisits are cache hits");
    assert.ok(st.hits >= 2, `hits ${st.hits}`);
    assert.ok(damaged.has(roll, 1) && !damaged.has(roll, 0), "the damage log names frame 2 only (the darkroom reads it)");
    assert.equal(w.store.kv.get(frameKey(roll, 1)), future, "viewing never deletes a record (it may be a newer version's)");
    assert.deepEqual(w.errors, [], "a damaged record is no engine error");
    // the text tier reads the header alone: an unreadable header is damaged too
    const w2 = fakeWorld(), ui2 = fakeUi();
    const damaged2 = createDamageLog();
    const v2 = createViewer(w2.ctx, ui2, { damaged: damaged2 });
    const p2 = w2.player();
    const f2 = giveFilm(w2, p2, { frames: 2 });
    w2.store.kv.set(frameKey(f2.roll, 0), "{not json");
    w2.prefs.set(`${p2.id}|tier`, "text");
    ui2.answers.push(press(KEYS.next), press(KEYS.next));
    v2.openNegatives(p2, press0());
    await w2.tick(40);
    assert.equal(ui2.shown.length, 3);
    assert.ok(hasKey(ui2.shown[0].body, KEYS.frameDamaged) && hasKey(ui2.shown[2].body, KEYS.frameDamaged), "frame 1 damaged, twice");
    assert.ok(hasKey(ui2.shown[1].body, "filmcam.msg.caption.by"), "frame 2: the caption card");
    assert.deepEqual(buttonKeys(ui2.shown[0]), [KEYS.next, KEYS.prev, KEYS.picture]);
    assert.equal(v2.stats().renders, 0, "the text tier develops and decodes nothing");
    assert.ok(damaged2.has(f2.roll, 0));
    assert.deepEqual(w2.errors, []);
});

test("negatives: [Picture] cycles fine → text → fine, stores filmcam:pref.tier, and a tier switch develops nothing again; a stored 'simple' shows fine", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    giveFilm(w, p, { frames: 2 });
    w.prefs.set(`${p.id}|tier`, "simple"); // v0.1's retired tier
    ui.answers.push(press(KEYS.picture), press(KEYS.picture), press(KEYS.picture));
    v.openNegatives(p, press0());
    await w.tick(80);
    assert.equal(ui.shown.length, 4);
    assert.equal(parsePicture(ui.shown[0].body)?.page, "tc", "'simple' reads as fine");
    assert.ok(hasKey(ui.shown[1].body, "filmcam.msg.caption.where"), "text");
    assert.equal(parsePicture(ui.shown[2].body)?.page, "tc");
    assert.ok(hasKey(ui.shown[3].body, "filmcam.msg.caption.where"), "text");
    assert.deepEqual(ui.shown.map((f) => f.buttons.find((b) => hasKey(b.text, KEYS.picture)).text.with.rawtext[0].translate),
        ["filmcam.tier.fine", "filmcam.tier.text", "filmcam.tier.fine", "filmcam.tier.text"]);
    assert.equal(w.prefs.get(`${p.id}|tier`), "text", "stored after the third press");
    assert.equal(v.stats().renders, 1, "one development; the tier switch reuses it");
    assert.equal(v.tierOf(p), "text");
    assert.equal(v.cycleTier(p), "fine");
    assert.equal(w.prefs.get(`${p.id}|tier`), "fine");
});

test("the render cache and the rate limit: the same frame twice is one render; a quick [Next] waits out the 10-tick gap", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    giveFilm(w, p, { frames: 3 });
    w.jobs.push({ kind: "capture", data: { roll: "other", i: 0 } }); // the work queue has a job: nothing is prepared ahead
    ui.answers.push(press(KEYS.next), press(KEYS.prev), press(KEYS.next));
    v.openNegatives(p, press0());
    await w.tick(100);
    const st = v.stats();
    assert.equal(ui.shown.length, 4);
    assert.equal(st.renders, 2, "frames 1 and 2 developed once each");
    assert.ok(st.hits >= 2, `cache hits ${st.hits}`);
    const ticks = st.renderTicks.map((r) => r.tick);
    assert.ok(ticks[1] - ticks[0] >= RENDER_GAP_TICKS, `renders ${ticks}`);
    assert.ok(st.waits >= 1, "the second render waited");
});

test("the lane's budget: 20 ms a tick while the work queue is idle, 10 while it runs, 5 at captureLoad light, and at least one step a tick", async () => {
    assert.deepEqual(LANE_MS, { idle: 20, busy: 10, light: 5 });
    /** The slices one 80×60 negative takes when every clock read costs `ms` (a read after each step). @param {number} ms @param {(w: any) => void} [set] */
    const run = async (ms, set) => {
        const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
        set?.(w);
        const p = w.player();
        giveFilm(w, p, { frames: 1 });
        w.t.msPerCall = ms;
        v.openNegatives(p, press0());
        await w.tick(2);
        assert.equal(ui.shown.length, 0, "not shown before the development finished");
        await w.tick(120);
        assert.equal(ui.shown.length, 1);
        assert.deepEqual(w.errors, []);
        return v.stats();
    };
    // the record, the estimate, 60 rows, 3 pieces of the body, the end
    const steps = 1 + 1 + H + Math.ceil(H / 20) + 1;
    const idle = await run(1), busy = await run(1, (w) => w.jobs.push({ kind: "capture", data: { roll: "other", i: 0 } })), light = await run(1, (w) => w.setSettings({ captureLoad: "light" }));
    assert.deepEqual([idle.slices, busy.slices, light.slices], [20, 10, 5].map((n) => Math.ceil(steps / n)));
    assert.deepEqual([idle.sliceMsMax, busy.sliceMsMax, light.sliceMsMax], [20, 10, 5]);
    assert.equal(idle.sliceMs, steps);
    const slow = await run(30);
    assert.equal(slow.slices, steps, "steps of 30 ms: one a tick, never none");
});

test("snapshots: the fine body is the decoded picture; Details; a damaged picture falls back to the text tier with 'This snapshot is damaged'", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    const s = giveSnapshot(w, p, { process: "night" });
    ui.answers.push(press(KEYS.details), press(KEYS.back));
    v.openSnapshot(p, { slot: 0 });
    await w.tick(20);
    assert.equal(ui.shown.length, 3);
    assert.equal(render(ui.shown[0].title).replace(/§./g, ""), "Snapshot", "the item's name, not 'Frame 3/12'");
    assert.equal(ui.shown[0].body, tcText(decodeSnapshot(s.snap, s.pic).codes, W, H), "the P2 picture in true colour");
    assert.deepEqual(decodeSnapshot(s.snap, s.pic).codes, s.codes, "exact");
    assert.deepEqual(buttonKeys(ui.shown[0]), [KEYS.details, KEYS.picture]);
    assert.ok(hasKey(ui.shown[1].body, "filmcam.process.night"));
    // damaged
    const w2 = fakeWorld(), ui2 = fakeUi(), v2 = createViewer(w2.ctx, ui2);
    const p2 = w2.player();
    giveSnapshot(w2, p2, { pic: "P1:AAAA" });
    v2.openSnapshot(p2, { slot: 0 });
    await w2.tick(10);
    assert.ok(hasKey(ui2.shown[0].body, KEYS.damaged) && hasKey(ui2.shown[0].body, "filmcam.msg.caption.by"), JSON.stringify(ui2.shown[0].body).slice(0, 160));
    assert.deepEqual(buttonKeys(ui2.shown[0]), [KEYS.picture]);
    assert.deepEqual(w2.errors, [], "a damaged snapshot is no engine error");
    assert.deepEqual(ui2.shown[0].title, { translate: "Snapshot" }, "a damaged one is titled 'Snapshot' too");
    // a snapshot renamed in an anvil: its name is the title (short), the full name heads Details
    const w3 = fakeWorld(), ui3 = fakeUi(), v3 = createViewer(w3.ctx, ui3);
    const p3 = w3.player();
    giveSnapshot(w3, p3, { name: "Grandma's house by the lake" });
    ui3.answers.push(press(KEYS.details));
    v3.openSnapshot(p3, { slot: 0 });
    await w3.tick(20);
    assert.equal(render(ui3.shown[0].title).replace(/§./g, ""), "Grandma's house b…");
    assert.equal(ui3.shown[1].body.rawtext[0].text, "Grandma's house by the lake", "Details: the full name first");
});

test("a Photo Frame (area D's FrameView): [Take the snapshot] first when canTake → ENGINE.frames.take(player, key, the identity shown); not offered to view-only players", async () => {
    const calls = [];
    const saved = ENGINE.frames.take;
    implement("frames", { take: (player, key, ident) => { calls.push({ player: player.id, key, ident }); return true; } });
    try {
        const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
        const p = w.player();
        const s = giveSnapshot(w, p, { process: "bw" });
        const record = { v: 1, id: SNAPSHOT_IDS.bw, snap: JSON.parse(s.snap), pic: s.pic, by: "Blake", byId: "-3", name: "Gallery" };
        ui.answers.push(press(KEYS.take));
        v.openFrame(p, { key: "filmcam:pf|minecraft:overworld|1|2|3", pos: { dim: "minecraft:overworld", x: 1, y: 2, z: 3 }, record, canTake: true });
        await w.tick(10);
        assert.deepEqual(buttonKeys(ui.shown[0]), [KEYS.take, KEYS.details, KEYS.picture]);
        assert.equal(render(ui.shown[0].title).replace(/§./g, ""), "Gallery", "titled by the snapshot's name, not 'Frame 3/12'");
        assert.deepEqual(calls, [{ player: p.id, key: "filmcam:pf|minecraft:overworld|1|2|3", ident: { roll: "abcd1234", fr: 2, day: 7 } }]);
        v.openFrame(p, { key: "k", pos: { dim: "minecraft:overworld", x: 1, y: 2, z: 3 }, record: { ...record, name: undefined }, canTake: false });
        await w.tick(10);
        assert.deepEqual(buttonKeys(ui.shown[1]), [KEYS.details, KEYS.picture]);
        assert.deepEqual(ui.shown[1].title.rawtext?.at(-1) ?? ui.shown[1].title, { translate: "Snapshot" }, "no name: 'Snapshot'");
        assert.equal(calls.length, 1);
    } finally {
        implement("frames", { take: saved });
    }
});

test("one flow per player: a newer viewer ends the older one; a film that left the inventory ends its viewer; [Darkroom Table] calls back", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    giveFilm(w, p, { frames: 2, slot: 0 });
    const s = giveSnapshot(w, p, { slot: 1 });
    void s;
    let resolveFirst;
    const show = ui.show;
    ui.show = (form) => (ui.shown.length === 0 ? new Promise((r) => { ui.shown.push(form); resolveFirst = r; }) : show(form));
    v.openNegatives(p, press0(0));
    await w.tick(20);
    v.openSnapshot(p, { slot: 1 });
    await w.tick(10);
    resolveFirst({ canceled: false, selection: 0 }); // [Next] on the old negatives form, after the snapshot opened
    await w.tick(20);
    assert.equal(ui.shown.length, 2, "the old flow stopped instead of showing frame 2");
    // the film leaves the inventory
    const w2 = fakeWorld(), ui2 = fakeUi(), v2 = createViewer(w2.ctx, ui2);
    const p2 = w2.player();
    giveFilm(w2, p2, { frames: 2 });
    ui2.answers.push((f) => { p2.inv[0] = null; return press(KEYS.next)(f); });
    v2.openNegatives(p2, press0());
    await w2.tick(40);
    assert.equal(ui2.shown.length, 1, "no page for a film that is gone");
    // the darkroom's way back
    const w3 = fakeWorld(), ui3 = fakeUi(), v3 = createViewer(w3.ctx, ui3);
    const p3 = w3.player();
    const { roll } = giveFilm(w3, p3, { frames: 1 });
    let back = 0;
    ui3.answers.push(press(KEYS.table));
    v3.openNegativesOf(p3, { roll, slot: 0, table: () => { back += 1; } });
    await w3.tick(30);
    assert.deepEqual(buttonKeys(ui3.shown[0]), [KEYS.details, KEYS.picture, KEYS.table]);
    assert.equal(back, 1);
});

test("negatives: a film moved to another slot is found again by its roll; a film whose fr is empty shows 'All frames on this film are blank'", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    const { roll, film } = giveFilm(w, p, { frames: 2, slot: 4 });
    ui.answers.push((f) => { p.inv[9] = p.inv[4]; p.inv[4] = null; return press(KEYS.next)(f); });
    v.openNegatives(p, press0(4));
    await w.tick(40);
    assert.equal(ui.shown.length, 2);
    assert.equal(render(ui.shown[1].title).replace(/§./g, ""), "Frame 2/12 ∙ 1.5×");
    const w2 = fakeWorld(), ui2 = fakeUi(), v2 = createViewer(w2.ctx, ui2);
    const p2 = w2.player();
    p2.inv[0] = { typeId: ITEM_EXPOSED, amount: 1, dp: { [FILM_DP]: serializeFilm({ ...film, fr: [] }) } };
    v2.openNegatives(p2, press0());
    await w2.tick(5);
    assert.deepEqual(ui2.shown[0].body, { translate: KEYS.allBlank });
    void roll;
    void frameKey;
});

// ── v0.2: true-colour snapshots, the camera's frames, developed frames ────────
test("snapshots of both formats: a 160×120 P2 snapshot under the 160-wide marker (true colour); a v0.1 P1 snapshot on page F5 at 80 wide", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    const big = giveSnapshot(w, p, { process: "ir", big: true, slot: 0 });
    const old = giveSnapshot(w, p, { process: "night", p1: true, slot: 1 });
    v.openSnapshot(p, { slot: 0 });
    await w.tick(10);
    v.openSnapshot(p, { slot: 1 });
    await w.tick(20);
    assert.equal(ui.shown.length, 2);
    assert.ok(render(ui.shown[0].title).startsWith(`${PICTURE_MARKERS[160]}§r`), render(ui.shown[0].title));
    assert.equal(ui.shown[0].body, tcText(big.codes, 160, 120));
    assert.deepEqual({ ...parsePicture(ui.shown[0].body), values: undefined }, { page: "tc", w: 160, lines: 120, values: undefined });
    assert.ok(render(ui.shown[1].title).startsWith(`${PICTURE_MARKERS[80]}§r`));
    assert.equal(ui.shown[1].body, fineText(old.indices, W, H), "v0.1's DISPLAY256 picture, drawn with page F5");
    assert.deepEqual(w.errors, []);
});

test("an Exposed Film carrying dev marks (developed in the camera, carried at the rewind): those frames page as 'Developed', in frame order", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    const { roll, film } = giveFilm(w, p, { frames: 3 });
    deleteFrames(w.store, roll, [0]); // developed in the camera: its record is gone
    p.inv[0].dp[FILM_DP] = serializeFilm({ ...film, fr: [1, 2], dev: [0] });
    ui.answers.push(press(KEYS.next), press(KEYS.next), press(KEYS.next));
    v.openNegatives(p, press0());
    await w.tick(80);
    assert.equal(ui.shown.length, 4);
    assert.deepEqual(ui.shown[0].body, { translate: KEYS.developed });
    assert.equal(render(ui.shown[0].title), "Frame 1/12 ∙ 1×", "its title from the film's per-frame code");
    assert.deepEqual(buttonKeys(ui.shown[0]), [KEYS.next, KEYS.prev, KEYS.picture]);
    assert.equal(parsePicture(ui.shown[1].body)?.page, "tc", "frame 2: its negative");
    assert.equal(render(ui.shown[2].title).replace(/§./g, ""), "Frame 3/12 ∙ 2×");
    assert.deepEqual(ui.shown[3].body, { translate: KEYS.developed }, "Next wraps around to frame 1");
    assert.deepEqual(w.errors, []);
});

test("openCameraFrames (the camera menu's [View frames]): false without a camera, a film, an id or a frame; else the camera's frames", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    assert.equal(v.openCameraFrames(p), false, "an empty hand");
    p.inv[0] = { typeId: ITEM_CAMERA, amount: 1, dp: {} };
    assert.equal(v.openCameraFrames(p), false, "a fresh camera: no film");
    p.inv[0].dp[CAM_DP] = serializeCam({ v: 1, id: "cam00001", mode: "plain", zoom: 1, film: { roll: "r0ll0001", n: 0, cap: 12, by: p.name, byId: p.id, m: "" } });
    assert.equal(v.openCameraFrames(p), false, "a loaded film with no frame yet");
    p.inv[0].dp[CAM_DP] = serializeCam({ v: 1, id: "", mode: "plain", zoom: 1, film: { roll: "r0ll0001", n: 2, cap: 12, by: p.name, byId: p.id, m: "p1p1" } });
    assert.equal(v.openCameraFrames(p), false, "no id yet");
    p.selected = 3;
    giveCamera(w, p, { shot: 2, slot: 3 });
    assert.equal(v.openCameraFrames(p), true);
    await w.tick(30);
    assert.equal(ui.shown.length, 1);
    assert.equal(render(ui.shown[0].title).replace(/§./g, ""), "Frame 1/12 ∙ 1×");
    assert.equal(parsePicture(ui.shown[0].body)?.page, "tc", "the negative in true colour");
    assert.deepEqual(buttonKeys(ui.shown[0]), [KEYS.next, KEYS.prev, KEYS.details, KEYS.picture], "no [Darkroom Table] from the menu");
    assert.deepEqual(w.errors, []);
});

test("the camera's frames: stored → the negative, developed → 'Developed', no record while a capture of the roll runs → 'Being exposed…', else blank", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    // 4 shot frames: 0 developed, 1 stored, 2 stored, 3 not stored yet (its capture still running)
    const { roll } = giveCamera(w, p, { shot: 4, stored: 3, dev: [0] });
    w.jobs.push({ kind: "capture", data: { roll } }, { kind: "develop", data: { roll } }, { kind: "capture", data: { roll: "other001" } });
    ui.answers.push(press(KEYS.next), press(KEYS.next), press(KEYS.next), press(KEYS.next));
    assert.equal(v.openCameraFrames(p), true);
    await w.tick(120);
    assert.equal(ui.shown.length, 5);
    assert.deepEqual(ui.shown[0].body, { translate: KEYS.developed });
    assert.equal(render(ui.shown[0].title), "Frame 1/12 ∙ 1×");
    assert.equal(parsePicture(ui.shown[1].body)?.page, "tc");
    assert.equal(render(ui.shown[1].title).replace(/§./g, ""), "Frame 2/12 ∙ 2×");
    assert.equal(parsePicture(ui.shown[2].body)?.page, "tc");
    assert.deepEqual(ui.shown[3].body, { translate: KEYS.exposing });
    assert.equal(render(ui.shown[3].title), "Frame 4/12 ∙ 2×", "the per-frame code names its zoom");
    assert.deepEqual(buttonKeys(ui.shown[3]), [KEYS.next, KEYS.prev, KEYS.again, KEYS.picture], "no Details while it is exposed: [Look again] in its place");
    assert.deepEqual(ui.shown[4].body, { translate: KEYS.developed }, "wraps around");
    // the capture finished: the same frame without a record is blank now
    w.jobs.length = 0;
    ui.answers.push(press(KEYS.prev));
    v.openCameraFramesOf(p, { camId: "cam00001", roll, slot: 0, index: 3 });
    await w.tick(40);
    assert.deepEqual(ui.shown[5].body, { translate: KEYS.blank });
    assert.equal(render(ui.shown[5].title), "Frame 4/12");
    assert.equal(parsePicture(ui.shown[6].body)?.page, "tc", "[Previous]: frame 3");
    assert.deepEqual(w.errors, []);
});

test("the camera's frames: a capture job naming its reserved index (data.i) beyond n adds that page; the camera found again by id and roll; gone → the flow ends; [Darkroom Table]", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    const { roll, camId } = giveCamera(w, p, { shot: 2, slot: 2 });
    w.jobs.push({ kind: "capture", data: { roll, i: 2 } });
    p.selected = 2;
    ui.answers.push(press(KEYS.prev), (f) => { p.inv[8] = p.inv[2]; p.inv[2] = null; return press(KEYS.prev)(f); }, (f) => { p.inv[8] = null; return press(KEYS.next)(f); });
    assert.equal(v.openCameraFrames(p), true);
    await w.tick(120);
    assert.equal(ui.shown.length, 3, "frame 1, frame 3 (reserved, beyond n), frame 2 from slot 8, then the camera is gone");
    assert.deepEqual(ui.shown[1].body, { translate: KEYS.exposing });
    assert.equal(render(ui.shown[1].title), "Frame 3/12", "no per-frame code yet");
    assert.equal(render(ui.shown[2].title).replace(/§./g, ""), "Frame 2/12 ∙ 2×", "found again in slot 8");
    // another camera id (a copy) or another roll is not this view's camera
    const w2 = fakeWorld(), ui2 = fakeUi(), v2 = createViewer(w2.ctx, ui2);
    const p2 = w2.player();
    const c2 = giveCamera(w2, p2, { shot: 1, camId: "cam00002" });
    let back = 0;
    ui2.answers.push(press(KEYS.table));
    v2.openCameraFramesOf(p2, { camId, roll: c2.roll, slot: 0, table: () => { back += 1; } });
    await w2.tick(20);
    assert.equal(ui2.shown.length, 0, "a camera with another id: nothing shown");
    v2.openCameraFramesOf(p2, { camId: "cam00002", roll: c2.roll, slot: 0, table: () => { back += 1; } });
    await w2.tick(20);
    assert.deepEqual(buttonKeys(ui2.shown[0]), [KEYS.details, KEYS.picture, KEYS.table]);
    assert.equal(back, 1);
    assert.deepEqual([...w.errors, ...w2.errors], []);
});

test("a 'Being exposed…' page has a way forward: [Look again] builds the page anew — still 'Being exposed…' while the capture runs, the frame's negative once it is stored (the tier untouched, the page-turn sound); a lost frame reads blank", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    // the roll's only frame was just shot: reserved on the film (n 1), no record yet, its capture in the queue
    const { roll } = giveCamera(w, p, { shot: 1, stored: 0 });
    w.jobs.push({ kind: "capture", data: { roll, i: 0 } });
    const store = () => {
        assert.ok(commitStoreFrame(w.store, { roll, itemN: 0, frame: encodeStoreFrame(header({ by: p.name, byId: p.id }), sceneWords(0)), by: p.name, byId: p.id, playerId: p.id, playerName: p.name, now: w.t.now }).ok);
        w.jobs.length = 0;
    };
    ui.answers.push(press(KEYS.again), (f) => { store(); return press(KEYS.again)(f); });
    assert.equal(v.openCameraFrames(p), true);
    await w.tick(80);
    assert.equal(ui.shown.length, 3);
    assert.deepEqual(ui.shown[0].body, { translate: KEYS.exposing });
    assert.deepEqual(buttonKeys(ui.shown[0]), [KEYS.again, KEYS.picture], "one frame: [Look again] and [Picture: …] (no Next / Previous, no Details)");
    assert.deepEqual(ui.shown[1].body, { translate: KEYS.exposing }, "looked again too early: the same page");
    assert.equal(parsePicture(ui.shown[2].body)?.page, "tc", "the capture stored the frame: [Look again] shows its negative");
    assert.equal(render(ui.shown[2].title).replace(/§./g, ""), "Frame 1/12 ∙ 1×");
    assert.deepEqual(buttonKeys(ui.shown[2]), [KEYS.details, KEYS.picture]);
    assert.equal(v.tierOf(p), "fine", "the tier was never switched to get there");
    assert.equal(w.sounds.filter((x) => x.id === SOUND_PAGE).length, 2, "the button plays the page-turn sound like every viewer button");
    // the capture was lost instead (the watchdog, an error): no job, no record — the frame reads blank
    const w2 = fakeWorld(), ui2 = fakeUi(), v2 = createViewer(w2.ctx, ui2);
    const p2 = w2.player();
    const c2 = giveCamera(w2, p2, { shot: 1, stored: 0 });
    w2.jobs.push({ kind: "capture", data: { roll: c2.roll, i: 0 } });
    ui2.answers.push((f) => { w2.jobs.length = 0; return press(KEYS.again)(f); });
    assert.equal(v2.openCameraFrames(p2), true);
    await w2.tick(40);
    assert.deepEqual(ui2.shown[1].body, { translate: KEYS.blank });
    assert.deepEqual(buttonKeys(ui2.shown[1]), [KEYS.picture], "blank: nothing to look for again");
    assert.deepEqual([...w.errors, ...w2.errors], []);
});

// ── review round (v0.2): what the tests above could not catch ──────────────────
test("a damaged v0.2 snapshot (160×120, its P2 picture cut short) keeps its caption card: 'This snapshot is damaged' + who, where, when — a picture's header is no raw-frame header", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    const s = giveSnapshot(w, p, { big: true, pic: "P2:AAAA" });
    assert.equal(decodeSnapshot(s.snap, "P2:AAAA").ok, false, "the fixture is damaged");
    v.openSnapshot(p, { slot: 0 });
    await w.tick(10);
    assert.equal(ui.shown.length, 1);
    assert.ok(hasKey(ui.shown[0].body, KEYS.damaged), "says it is damaged");
    assert.ok(hasKey(ui.shown[0].body, "filmcam.msg.caption.by") && hasKey(ui.shown[0].body, "filmcam.msg.caption.where"),
        `the card of its 160×120 header: ${JSON.stringify(ui.shown[0].body).slice(0, 200)}`);
    assert.deepEqual(buttonKeys(ui.shown[0]), [KEYS.picture]);
    assert.deepEqual(w.errors, []);
});

test("the camera's frames, area S's rule: a frame without a record is 'Being exposed…' only for the capture job of its roll that names its index (data.i); a job naming another index, a develop job of the roll or another roll's capture leave it blank (a lost frame)", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    // 4 shot frames: 0 and 1 stored, 2 lost (no record, no job), 3 reserved by a capture that still runs
    const { roll } = giveCamera(w, p, { shot: 4, stored: 2 });
    w.jobs.push({ kind: "capture", data: { roll, i: 3 } });
    ui.answers.push(press(KEYS.next), press(KEYS.next), press(KEYS.next));
    assert.equal(v.openCameraFrames(p), true);
    await w.tick(120);
    assert.equal(ui.shown.length, 4);
    assert.deepEqual(ui.shown[2].body, { translate: KEYS.blank }, "frame 3: no record and no job names it — lost, not being exposed");
    assert.equal(render(ui.shown[2].title), "Frame 3/12");
    assert.deepEqual(ui.shown[3].body, { translate: KEYS.exposing }, "frame 4: the job's reserved index");
    // a develop job of the roll and captures of ANOTHER roll (one naming the same index): nothing of this roll is exposed
    w.jobs.length = 0;
    w.jobs.push({ kind: "develop", data: { roll } }, { kind: "capture", data: { roll: "other001" } }, { kind: "capture", data: { roll: "other001", i: 3 } });
    v.openCameraFramesOf(p, { camId: "cam00001", roll, slot: 0, index: 3 });
    await w.tick(40);
    assert.equal(ui.shown.length, 5);
    assert.deepEqual(ui.shown[4].body, { translate: KEYS.blank }, "frame 4 once its own capture is gone");
    assert.deepEqual(w.errors, []);
});

test("the camera's frames: the same camera with another film (rewound and reloaded while its frames were open) ends the view — the new film is never paged over the old roll's records", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    const old = giveCamera(w, p, { shot: 2 });
    // the reload: the same camera (its id), a new roll with three reserved frames and no record yet
    const reloaded = { roll: "r0ll0002", n: 3, cap: FILM_CAP, by: p.name, byId: p.id, m: "p1p1p1" };
    assert.notEqual(reloaded.roll, old.roll);
    ui.answers.push((f) => {
        p.inv[0].dp[CAM_DP] = serializeCam({ v: 1, id: old.camId, mode: "plain", zoom: 1, film: reloaded });
        return press(KEYS.next)(f);
    });
    assert.equal(v.openCameraFrames(p), true);
    await w.tick(60);
    assert.equal(ui.shown.length, 1, "no page after the film changed (frame 2 of the old roll is still in the store)");
    assert.equal(parseCam(p.inv[0].dp[CAM_DP]).film.roll, reloaded.roll);
    assert.deepEqual(w.errors, []);
});

test("negatives opened in the text tier, then [Picture] → fine: the frame is developed then — the text tier's header-only cache entry is no picture", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    const { roll } = giveFilm(w, p, { frames: 1 });
    w.prefs.set(`${p.id}|tier`, "text");
    ui.answers.push((f) => {
        assert.equal(v.stats().renders, 0, "the text tier developed nothing");
        return press(KEYS.picture)(f);
    });
    v.openNegatives(p, press0());
    await w.tick(60);
    assert.equal(ui.shown.length, 2);
    assert.ok(hasKey(ui.shown[0].body, "filmcam.msg.caption.where"), "the caption card first");
    const rec = decodeStoreFrame(w.store.kv.get(frameKey(roll, 0)));
    assert.equal(ui.shown[1].body, tcText(develop(rec.words, rec.header, "negative"), W, H), "fine: the frame's negative, developed now");
    assert.equal(v.stats().renders, 1);
    assert.deepEqual(w.errors, []);
});

// ── never destroy what this version cannot read (v0.2, 2026-12-17) ────────────────────────────────────────────────

test("a snapshot ITEM this version cannot read (a later picture format 'P9:…', snap \"v\":2, a header size it does not know, broken JSON): 'This snapshot is damaged' + 'A newer Film Camera version may show it: keep it', no picture, no Details — and the item's two properties stay byte for byte", async () => {
    const mk = () => {
        const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
        const p = w.player();
        const s = giveSnapshot(w, p, { big: true });
        return { w, ui, v, p, s };
    };
    const cases = /** @type {[string, (s: any) => { snap?: string, pic?: string }, boolean][]} */ ([
        ["a later picture format (pic 'P9:…')", (s) => ({ pic: "P9:" + s.pic.slice(3) }), true],
        ["a later snapshot version (snap \"v\":2)", (s) => ({ snap: JSON.stringify({ ...s.snapObj, v: 2 }) }), true],
        ["a header size this version does not know (320×240)", (s) => ({ snap: JSON.stringify({ ...s.snapObj, h: { ...s.snapObj.h, w: 320, h: 240 } }) }), false],
        ["a later header version (h.v 2)", (s) => ({ snap: JSON.stringify({ ...s.snapObj, h: { ...s.snapObj.h, v: 2 } }) }), false],
        ["broken JSON in the snap", (s) => ({ snap: s.snap.slice(0, 50) }), false],
        ["no picture property at all", () => ({ pic: undefined }), true],
    ]);
    for (const [label, change, card] of cases) {
        const { w, ui, v, p, s } = mk();
        const c = change(s);
        if ("snap" in c) p.inv[0].dp[SNAP_DP] = c.snap;
        if ("pic" in c) p.inv[0].dp[PIC_DP] = c.pic;
        const before = JSON.stringify(p.inv[0]);
        ui.answers.push(press(KEYS.picture), press(KEYS.picture));
        v.openSnapshot(p, { slot: 0 });
        await w.tick(30);
        assert.equal(ui.shown.length, 3, `${label}: the page in both tiers`);
        for (const page of ui.shown) {
            assert.deepEqual(page.body.rawtext.slice(0, 3), [{ translate: KEYS.damaged }, { text: "§r\n" }, { translate: KEYS.newer }], `${label}: ${JSON.stringify(page.body).slice(0, 160)}`);
            assert.equal(hasKey(page.body, "filmcam.msg.caption.by"), card, `${label}: the caption card when its header reads`);
            assert.deepEqual(buttonKeys(page), [KEYS.picture], `${label}: no Details`);
            assert.deepEqual(page.title, { translate: "Snapshot" }, `${label}: never the fine marker without a picture`);
        }
        assert.equal(JSON.stringify(p.inv[0]), before, `${label}: viewing changes nothing on the item`);
        assert.deepEqual(w.errors, [], label);
    }
});

test("a Photo Frame's viewer over a record whose picture does not decode (it passed the frame's light check): damaged + the newer-version line, and [Take the snapshot] still hands the take to area D with the identity shown", async () => {
    const calls = [];
    const orig = ENGINE.frames.take;
    ENGINE.frames.take = (player, key, ident) => { calls.push({ key, ident }); return true; };
    try {
        const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
        const p = w.player();
        const s = giveSnapshot(w, p, { big: true });
        const record = { v: 1, id: SNAPSHOT_IDS.color, snap: s.snapObj, pic: "P2:AAAA", by: "Alex", byId: p.id };
        ui.answers.push(press(KEYS.take));
        v.openFrame(p, { key: "filmcam:pf|minecraft:overworld|1|2|3", pos: { dim: "minecraft:overworld", x: 1, y: 2, z: 3 }, record, canTake: true });
        await w.tick(20);
        assert.equal(ui.shown.length, 1);
        assert.deepEqual(ui.shown[0].body.rawtext.slice(0, 3), [{ translate: KEYS.damaged }, { text: "§r\n" }, { translate: KEYS.newer }]);
        assert.deepEqual(buttonKeys(ui.shown[0]), [KEYS.take, KEYS.picture]);
        assert.deepEqual(calls, [{ key: "filmcam:pf|minecraft:overworld|1|2|3", ident: { roll: "abcd1234", fr: 2, day: 7 } }]);
        assert.deepEqual(w.errors, []);
    } finally {
        ENGINE.frames.take = orig;
    }
});

// ── v0.3: the new films (F1) and pictures (P3) in the lane ───────────────────────────────────────────────────────────
const PHOTO = JSON.parse(readFileSync(new URL("./fixtures/photo_v03.json", import.meta.url), "utf8"));
const TEXT = Object.fromEntries(PHOTO.texts.map((/** @type {any} */ t) => [t.name, t.pic]));
const P240 = TEXT["240x180, as drawn"];
/** One sign of a P3's body changed for another of its signs. @param {string} pic */
const spoil = (pic) => `${pic.slice(0, 30)}${pic[30] === "a" ? "b" : "a"}${pic.slice(31)}`;

/** An Exposed Film of `n` new frames (F1), as the camera of 0.3 stores them; o.films: other films than the fixture's first. */
function giveNewFilm(w, p, n = 3, o = {}) {
    const roll = newRollId(w.store, () => 0.71 + 0.01 * w.store.rolls.size), films = [];
    for (let i = 0; i < n; i++) {
        const f = (o.films ?? PHOTO.films)[i], h = { ...f.h, by: p.name, byId: p.id };
        assert.ok(commitStoreFrame(w.store, { roll, itemN: i, frame: encodeFilmRecord(h, f.px), by: p.name, byId: p.id, playerId: p.id, playerName: p.name, now: w.t.now }).ok);
        films.push({ h, px: f.px });
    }
    const film = { v: 1, roll, cap: FILM_CAP, shot: n, by: p.name, byId: p.id, t0: 1, t1: 2, fr: [...Array(n).keys()], m: ("p" + zoomCode(1)).repeat(n) };
    p.inv[o.slot ?? 0] = { typeId: ITEM_EXPOSED, amount: 1, dp: { [FILM_DP]: serializeFilm(film) }, lore: filmLore(film) };
    return { roll, films };
}
/** A snapshot item of a stored P3 text; its header says the size it was shot at (120×90), not the picture's. */
function giveP3(w, p, pic = P240, o = {}) {
    const h = { ...PHOTO.films[0].h, by: p.name, byId: p.id };
    const snap = snapshotSnap({ process: "color", roll: "abcd1234", i: o.fr ?? 2, header: h, by: p.name, byId: p.id, day: 7 });
    const s = encodeSnapshotP3(snap, pic);
    p.inv[o.slot ?? 0] = { typeId: SNAPSHOT_IDS.color, amount: 1, dp: { [SNAP_DP]: s.snap, [PIC_DP]: s.pic }, lore: snapLore(snap) };
    return s;
}
/**
 * core/photo as the lane sees it: a development of `steps` steps whose picture tells its film apart, an opening likewise.
 * @param {{ steps?: number, answer?: (px: string) => any, step?: (px: string) => void }} [o]
 */
function fakePhoto(o = {}) {
    const calls = [], opened = [], ended = [];
    let now = 0, most = 0; // works begun and not ended
    const picture = (/** @type {string} */ px, w, h) => ({ w, h, codes: new Uint16Array(w * h).fill(256 + (px.length % 3000)) });
    return {
        calls, opened, ended, picture, most: () => most,
        *developSteps(px, h, process, size) {
            calls.push({ px, h, process, size });
            most = Math.max(most, ++now);
            try {
                for (let i = 0; i < (o.steps ?? 3); i++) { o.step?.(px); yield; }
                return o.answer ? o.answer(px) : picture(px, size[0], size[1]);
            } finally { now--; ended.push(px); }
        },
        *openPictureSteps(pic) {
            opened.push(pic);
            most = Math.max(most, ++now);
            try {
                for (let i = 0; i < (o.steps ?? 3); i++) { o.step?.(pic); yield; }
                return o.answer ? o.answer(pic) : picture(pic, 240, 180);
            } finally { now--; }
        },
    };
}
const titleOf = (form) => render(form.title).replace(/§./g, "");
const lineText = (/** @type {any} */ c) => (c === null ? null : `${c.translate} ${c.with.rawtext.map(render).join()}`);

test("a new film's frame (F1): developed as a 'negative' at 160×120 whatever size it was shot at, its text as it is stored; Details keeps its caption; the header alone in the text tier", async () => {
    const w = fakeWorld(), ui = fakeUi(), photo = fakePhoto(), v = createViewer(w.ctx, ui, { photo });
    const p = w.player();
    const { films } = giveNewFilm(w, p, 1);
    ui.answers.push(press(KEYS.details), press(KEYS.back), press(KEYS.picture));
    v.openNegatives(p, press0());
    await w.tick(20);
    assert.equal(ui.shown.length, 4);
    assert.deepEqual(NEGATIVE_SIZE, [160, 120]);
    assert.equal(photo.calls.length, 1, "once: Details, the way back and the text tier develop nothing");
    assert.equal(photo.calls[0].px, films[0].px);
    assert.deepEqual([photo.calls[0].process, photo.calls[0].size, photo.calls[0].h.w, photo.calls[0].h.set], ["negative", NEGATIVE_SIZE, 120, films[0].h.set]);
    assert.ok(render(ui.shown[0].title).startsWith(`${PICTURE_MARKERS[160]}§r`));
    assert.equal(ui.shown[0].body, tcText(photo.picture(films[0].px, 160, 120).codes, 160, 120));
    assert.equal(ui.shown[2].body, ui.shown[0].body);
    for (const k of [1, 3]) assert.ok(hasKey(ui.shown[k].body, "filmcam.msg.caption.by"), "the caption card");
    assert.deepEqual(w.errors, []);
});

test("a new film that does not open: 'This frame is damaged' with its caption card, noted for the darkroom, looked at once, its record kept as it is; a failure of our own is an error, not a damaged film, and the next look tries again", async () => {
    const w = fakeWorld(), ui = fakeUi(), damaged = createDamageLog(), photo = fakePhoto({ answer: () => null }), v = createViewer(w.ctx, ui, { photo, damaged });
    const p = w.player();
    const { roll } = giveNewFilm(w, p, 1), kept = w.store.kv.get(frameKey(roll, 0));
    for (let k = 0; k < 2; k++) { v.openNegatives(p, press0()); await w.tick(20); }
    assert.equal(ui.shown.length, 2);
    for (const form of ui.shown) assert.ok(hasKey(form.body, KEYS.frameDamaged) && hasKey(form.body, "filmcam.msg.caption.by"), JSON.stringify(form.body).slice(0, 200));
    assert.equal(photo.calls.length, 1);
    assert.ok(damaged.has(roll, 0));
    assert.equal(w.store.kv.get(frameKey(roll, 0)), kept);
    assert.deepEqual(w.errors, []);

    const w2 = fakeWorld(), ui2 = fakeUi(), log2 = createDamageLog();
    let broken = true;
    const photo2 = fakePhoto({ step: () => { if (broken) throw new RangeError("the drawing broke"); } }), v2 = createViewer(w2.ctx, ui2, { photo: photo2, damaged: log2 });
    const q = w2.player();
    const f = giveNewFilm(w2, q, 1);
    v2.openNegatives(q, press0());
    await w2.tick(20);
    assert.ok(ui2.shown.length === 1 && hasKey(ui2.shown[0].body, KEYS.frameDamaged));
    assert.equal(w2.errors.length, 1);
    assert.ok(!log2.has(f.roll, 0), "the darkroom may still develop it");
    broken = false;
    v2.openNegatives(q, press0());
    await w2.tick(20);
    assert.ok(parsePicture(ui2.shown[1].body)?.w === 160, "drawn the next time");
});

test("a P3 snapshot: its stored text opened in the lane and drawn at its own size — 240×180 under the 240-wide marker, though its header says 120×90 —, each of the fixture's texts exactly", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    let n = 0;
    for (const t of PHOTO.texts) {
        const want = finish(openPictureSteps(t.pic));
        assert.ok(want);
        giveP3(w, p, t.pic, { fr: n });
        v.openSnapshot(p, { slot: 0 });
        await w.tick(60);
        const form = ui.shown[n++];
        assert.equal(ui.shown.length, n, t.name);
        assert.ok(render(form.title).startsWith(`${PICTURE_MARKERS[want.w]}§r`), t.name);
        assert.equal(form.body, tcText(want.codes, want.w, want.h), t.name);
    }
    assert.equal(v.stats().cachedPixels, PHOTO.texts.reduce((/** @type {number} */ sum, /** @type {any} */ t) => { const q = finish(openPictureSteps(t.pic)); return sum + (q ? q.w * q.h : 0); }, 0));
    assert.deepEqual(w.errors, []);
});

test("a P3 snapshot in the text tier and on its Details page is not opened; in the fine tier once", async () => {
    const w = fakeWorld(), ui = fakeUi(), photo = fakePhoto(), v = createViewer(w.ctx, ui, { photo });
    const p = w.player();
    giveP3(w, p);
    w.prefs.set(`${p.id}|tier`, "text");
    v.openSnapshot(p, { slot: 0 });
    await w.tick(30);
    assert.deepEqual([ui.shown.length, photo.opened.length, v.stats().renders], [1, 0, 0], "the caption card alone");
    ui.answers.push(press(KEYS.picture), press(KEYS.details), press(KEYS.back), press(KEYS.picture));
    v.openSnapshot(p, { slot: 0 });
    await w.tick(30);
    assert.equal(ui.shown.length, 6);
    assert.deepEqual(photo.opened, [P240]);
    for (const k of [2, 4]) assert.equal(parsePicture(ui.shown[k].body)?.w, 240);
    for (const k of [0, 1, 3, 5]) assert.ok(hasKey(ui.shown[k].body, "filmcam.msg.caption.by"));
});

test("a damaged P3 (one sign of it changed: the codec's look passes, the opening does not): 'This snapshot is damaged' with its caption card, the item and a Photo Frame's record left as they are, and nothing in the films' damage log", async () => {
    const w = fakeWorld(), ui = fakeUi(), damaged = createDamageLog(), v = createViewer(w.ctx, ui, { damaged });
    const p = w.player();
    const s = giveP3(w, p, spoil(P240));
    assert.equal(decodeSnapshot(s.snap, s.pic).ok, true, "only the opening finds it");
    ui.answers.push(undefined);
    v.openSnapshot(p, { slot: 0 });
    await w.tick(20);
    const record = { v: 1, id: SNAPSHOT_IDS.color, snap: JSON.parse(s.snap), pic: s.pic, by: "Blake", byId: "-3" };
    v.openFrame(p, { key: "k", pos: { dim: "minecraft:overworld", x: 1, y: 2, z: 3 }, record, canTake: true });
    await w.tick(20);
    assert.equal(ui.shown.length, 2);
    for (const form of ui.shown) for (const key of [KEYS.damaged, KEYS.newer, "filmcam.msg.caption.by", "filmcam.msg.caption.where"]) assert.ok(hasKey(form.body, key), key);
    assert.deepEqual(buttonKeys(ui.shown[1]), [KEYS.take, KEYS.picture], "it can still be taken down");
    assert.deepEqual([p.inv[0].dp[SNAP_DP], p.inv[0].dp[PIC_DP]], [s.snap, s.pic]);
    assert.equal(damaged.size, 0);
    assert.deepEqual(w.errors, []);
});

test("the next negative is prepared while one is open — one, only while the work queue is idle, let go when the view closes or the pictures are switched off; [Next] then shows it at once", async () => {
    const w = fakeWorld(), ui = fakeUi(), photo = fakePhoto({ steps: 30 }), v = createViewer(w.ctx, ui, { photo });
    w.t.msPerCall = 5; // four steps a tick
    const p = w.player();
    const { films } = giveNewFilm(w, p, 3);
    /** @type {(a: any) => void} */
    let answer = () => {};
    const wait = () => new Promise((resolve) => { answer = resolve; });
    ui.answers.push(wait, wait, wait, wait, wait);
    const developed = () => photo.calls.map((c) => films.findIndex((f) => f.px === c.px));
    v.openNegatives(p, press0());
    await w.tick(15);
    assert.deepEqual([ui.shown.length, developed(), v.stats().ahead], [1, [0, 1], 1], "frame 1 shown, frame 2 begun");
    await w.tick(60);
    assert.deepEqual([developed(), v.stats().lane, v.stats().cached], [[0, 1], 0, 2], "frame 2 ready, frame 3 not begun");
    answer(press(KEYS.next)(ui.shown[0]));
    await settle();
    assert.equal(ui.shown.length, 2, "shown in the tick of the press");
    assert.equal(titleOf(ui.shown[1]), "Frame 2/12 ∙ 1×");
    assert.deepEqual([v.stats().renders, v.stats().ahead], [1, 1]);
    // the queue has work: the next one waits; idle again, it goes on
    w.jobs.push({ kind: "capture", data: { roll: "other", i: 0 } });
    await w.tick(20);
    assert.deepEqual([developed(), v.stats().lane], [[0, 1], 1]);
    w.jobs.length = 0;
    await w.tick(3);
    assert.deepEqual(developed(), [0, 1, 2]);
    // closed: it is let go, half done
    const ended = photo.ended.length;
    answer({ canceled: true });
    await w.tick(3);
    assert.deepEqual([v.stats().lane, v.stats().cached, photo.ended.length], [0, 2, ended + 1]);
    assert.equal(w.pending(), 0, "nothing ticks on");
    // the text tier prepares nothing
    v.openNegatives(p, { ...press0(), slot: 0 });
    await settle();
    answer(press(KEYS.next)(ui.shown.at(-1)));
    await settle();
    await w.tick(2);
    assert.equal(developed().length, 4, "frame 3 again, ahead");
    v.cycleTier(p);
    await w.tick(3);
    assert.deepEqual([v.stats().lane, v.stats().cached], [0, 2]);
    assert.deepEqual(w.errors, []);
});

test("[Next] before the next negative is ready joins the work begun: developed once, no render gap to wait out", async () => {
    const w = fakeWorld(), ui = fakeUi(), photo = fakePhoto({ steps: 30 }), v = createViewer(w.ctx, ui, { photo });
    const p = w.player();
    giveNewFilm(w, p, 2);
    w.t.msPerCall = 0;
    ui.answers.push(async (/** @type {any} */ form) => { w.t.msPerCall = 10; await new Promise((r) => w.ctx.later(3, r)); return press(KEYS.next)(form); });
    v.openNegatives(p, press0());
    await w.tick(6);
    assert.deepEqual([ui.shown.length, photo.calls.length, v.stats().lane], [1, 2, 1], "frame 2 under way, asked for");
    await w.tick(40);
    assert.equal(ui.shown.length, 2);
    assert.deepEqual([photo.calls.length, v.stats().renders, v.stats().ahead, v.stats().waits], [2, 1, 1, 0]);
});

test("one list for all players, first come first served, one job at a time: a waiting player goes before a picture prepared ahead, two players at one picture share its work, and one who opened something else is not waited for", async () => {
    const w = fakeWorld(), ui = fakeUi(), order = [];
    const photo = fakePhoto({ steps: 20, step: (px) => { if (order.at(-1) !== px) order.push(px); } }), v = createViewer(w.ctx, ui, { photo });
    w.t.msPerCall = 5;
    const a = w.player("Ann"), b = w.player("Bob"), c = w.player("Cid");
    const A = giveNewFilm(w, a, 2), pics = [P240, TEXT["160x120"]];
    c.inv[0] = structuredClone(a.inv[0]); // a copy of Ann's film
    giveP3(w, b, pics[0], { slot: 0 });
    giveP3(w, b, pics[1], { slot: 1 });
    ui.answers.push(() => new Promise(() => {})); // Ann's page stays open
    v.openNegatives(a, press0());
    await w.tick(1);
    v.openNegatives(c, press0());
    v.openSnapshot(b, { slot: 0 });
    await w.tick(1);
    assert.equal(photo.opened.length, 0, "Bob waits for Ann's");
    v.openSnapshot(b, { slot: 1 }); // the first is not waited for any more
    await w.tick(80);
    const names = () => order.map((x) => ({ [A.films[0].px]: "frame 1", [A.films[1].px]: "frame 2", [pics[0]]: "large", [pics[1]]: "small" })[x]);
    assert.deepEqual(names(), ["frame 1", "frame 2", "small", "frame 2"], "Ann's (and Cid's) frame 1; frame 2 ahead for Ann while Bob waits out his render gap; Bob's second snapshot; frame 2 again");
    assert.equal(ui.shown.length, 3, "Ann's page, Cid's, Bob's");
    assert.ok(v.stats().dropped >= 1);
    // work ahead gives way: begun, it stops for a waiting player and begins again after them
    order.length = 0;
    v.clearCache();
    ui.answers.push(() => new Promise(() => {}));
    v.openNegatives(a, press0());
    await w.tick(9);
    assert.equal(names().at(-1), "frame 2", "is being prepared");
    v.openSnapshot(b, { slot: 0 });
    await w.tick(80);
    assert.deepEqual(names(), ["frame 1", "frame 2", "large", "frame 2"]);
    assert.equal(photo.most(), 1, "one picture's tables at a time: the one that gave way was ended");
    assert.deepEqual(w.errors, []);
});

test("a wait of more than ten ticks shows on the actionbar — 'Preparing the negative… N%', 'Opening the snapshot… N%' — and goes with the picture; a shorter one shows nothing, and the player's own development at the table keeps the line", async () => {
    const w = fakeWorld(), ui = fakeUi(), photo = fakePhoto({ steps: NEGATIVE_STEPS }), v = createViewer(w.ctx, ui, { photo });
    const a = w.player("Ann"), b = w.player("Bob");
    giveNewFilm(w, a, 1);
    giveP3(w, b);
    w.t.msPerCall = 20 / 85; // 85 steps a tick: twenty ticks
    v.openNegatives(a, press0());
    v.openSnapshot(b, { slot: 0 });
    await w.tick(LANE_LINE_TICKS);
    assert.deepEqual(w.lines, [], "ten ticks: nothing yet");
    await w.tick(1);
    const at = (/** @type {any} */ p) => w.lines.filter((l) => l.p === p.id).map((l) => lineText(l.content));
    assert.match(at(a)[0] ?? "", /^filmcam\.viewer\.preparing 5\d%$/);
    assert.equal(at(b)[0], "filmcam.viewer.opening 0%", "Bob's own words, though it is Ann's negative he waits for");
    await w.tick(60);
    const seen = at(a).slice(0, -1).map((t) => Number(/ (\d+)%$/.exec(String(t))?.[1]));
    assert.ok(seen.every((n, i) => n <= 99 && (!i || n >= seen[i - 1])) && (seen.at(-1) ?? 0) > 90, seen.join());
    for (const p of [a, b]) assert.ok(at(p).at(-1) === null && at(p).filter((x) => x === null).length === 1, "cleared once, at its end");
    assert.equal(ui.shown.length, 2);
    // the table's own line stays alone
    v.clearCache();
    w.lines.length = 0;
    w.jobs.push({ kind: "develop", playerId: a.id });
    v.openNegatives(a, press0());
    await w.tick(80);
    assert.deepEqual([w.lines, ui.shown.length], [[], 3]);
    // a player who leaves: the line is not written to them, the work goes
    w.jobs.length = 0;
    v.clearCache();
    v.openNegatives(a, press0());
    await w.tick(12);
    a.isValid = false;
    const told = w.lines.length;
    await w.tick(3);
    assert.deepEqual([w.lines.length, v.stats().lane, ui.shown.length], [told, 0, 3]);
    assert.deepEqual(w.errors, []);
});

test("thirty-two openings of large pictures: the cache keeps at most eight 240×180's worth of text, and none of the pictures' codes stay in memory", async () => {
    v8.setFlagsFromString("--expose-gc");
    const gc = vm.runInNewContext("gc"), held = [];
    const photo = fakePhoto({ answer: () => { const codes = new Uint16Array(240 * 180).fill(held.length); held.push(new WeakRef(codes)); return { codes, w: 240, h: 180 }; } });
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui, { photo });
    const p = w.player();
    for (let i = 0; i < 32; i++) {
        giveP3(w, p, P240, { fr: i });
        v.openSnapshot(p, { slot: 0 });
        await w.tick(12);
        assert.ok(v.stats().cachedPixels <= CACHE_PIXELS && v.stats().cached <= CACHE_SIZE, `after ${i + 1}`);
    }
    assert.equal(ui.shown.length, 32);
    assert.deepEqual([held.length, v.stats().cached, v.stats().cachedPixels], [32, 8, CACHE_PIXELS]);
    await settle();
    gc();
    assert.equal(held.filter((x) => x.deref()).length, 0, "no codes are held");
});

test("the lane alone: a job that throws fails its waiters and not the next one; put away, a job gives its tables back; bodySteps and an old frame's negative in steps equal the whole", async () => {
    const w = fakeWorld(), stats = { slices: 0, sliceMs: 0, sliceMsMax: 0, ahead: 0, dropped: 0 }, lane = createLane(/** @type {any} */ (w.ctx), /** @type {any} */ (stats));
    const p = w.player(), log = [];
    const job = (/** @type {string} */ key, /** @type {any} */ what) => ({ key, steps: 2, line: KEYS.preparing, *run() { try { yield; if (what instanceof Error) throw what; return what; } finally { log.push(key); } } });
    const all = Promise.allSettled([lane.wait(job("bad", new Error("no")), p, () => true, 0), lane.wait(job("good", 7), p, () => true, 0), lane.wait(job("gone", 8), p, () => false, 0)]);
    await w.tick(3);
    assert.deepEqual((await all).map((x) => (x.status === "fulfilled" ? x.value : String(x.reason))), ["Error: no", 7, undefined]);
    assert.deepEqual([log, lane.size, w.errors], [["bad", "good"], 0, []]);
    lane.ahead(job("odd", new Error("ahead")), p, () => true);
    await w.tick(3);
    assert.ok(w.errors.length === 1 && lane.size === 0, "nobody waits: an error of the engine, and gone");

    const h = header(), words = sceneWords(1), whole = develop(words, h, "negative");
    const old = finish(/** @type {any} */ (oldNegativeSteps(h, words)));
    assert.deepEqual(old, { codes: whole, w: W, h: H });
    for (const [bw, bh] of [[W, H], [96, 43]]) { const codes = Uint16Array.from({ length: bw * bh }, (_, i) => (i * 7) % 4096); assert.equal(finish(bodySteps(codes, bw, bh)), tcText(codes, bw, bh)); }
});

test("the lane with the real drawing: a film of the fixture through the store and the lane is its negative at 160×120", async () => {
    const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui);
    const p = w.player();
    const { films } = giveNewFilm(w, p, 1);
    v.openNegatives(p, press0());
    await w.tick(5);
    const want = finish(developSteps(films[0].px, films[0].h, "negative", [160, 120]));
    assert.ok(want && ui.shown.length === 1);
    assert.equal(ui.shown[0].body, tcText(want.codes, 160, 120));
    assert.deepEqual(w.errors, []);
    // a snapshot of it, packed as the darkroom will, opens to the picture that was packed
    const packed = finish(packSteps(want.codes, 160, 120, 11_000));
    const back = finish(openPictureSteps(packed.pic));
    assert.ok(back);
    giveP3(w, p, packed.pic);
    v.openSnapshot(p, { slot: 0 });
    await w.tick(20);
    assert.equal(ui.shown[1].body, tcText(back.codes, 160, 120));
});

test("the percentage's measure: the fixture's film of the most steps ends just under NEGATIVE_STEPS and the one of the fewest past two thirds of it; the largest picture's opening just under OPENING_STEPS", async () => {
    /** The steps a job took: every clock read costs 30 ms, so a tick holds one. @param {(w: any, v: any, p: any) => void} open */
    const steps = async (open) => {
        const w = fakeWorld(), ui = fakeUi(), v = createViewer(w.ctx, ui), p = w.player();
        w.t.msPerCall = 30;
        open(w, v, p);
        for (let k = 0; k < 40 && !ui.shown.length; k++) await w.tick(50);
        assert.deepEqual([ui.shown.length, w.errors], [1, []]);
        return v.stats().slices;
    };
    const film = (/** @type {string} */ view) => steps((w, v, p) => { giveNewFilm(w, p, 1, { films: PHOTO.films.filter((/** @type {any} */ f) => f.view === view) }); v.openNegatives(p, press0()); });
    const most = await film("m"), least = await film("torches"), opening = await steps((w, v, p) => { giveP3(w, p, TEXT["made simpler by the ladder"]); v.openSnapshot(p, { slot: 0 }); });
    assert.ok(most <= NEGATIVE_STEPS && most > 0.98 * NEGATIVE_STEPS, `${most} of ${NEGATIVE_STEPS}`);
    assert.ok(least < most && least > (2 / 3) * NEGATIVE_STEPS, `${least} of ${NEGATIVE_STEPS}`);
    assert.ok(opening <= OPENING_STEPS && opening > 0.95 * OPENING_STEPS, `${opening} of ${OPENING_STEPS}`);
});
