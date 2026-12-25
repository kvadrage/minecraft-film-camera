// E2E tests of area C — negatives and the snapshot viewer (spec §7, §9, P5). Owned by that area's agent (docs/engine-plan.md §9).
// Every test name starts with "viewer: " (filters: run-filter.sh "viewer:", E2E_FILTER="viewer:"); build and stand only
// in ZONES.viewer; leave nothing behind (remove placed blocks; sims, injections, settings and fixture rolls are reset by
// the harness after each test). Engine failures (ctx.error) during a test fail it.
// What these prove on BDS with simulated players and the scripted player (fake forms): a real Look (itemUse, and a tap
// on a block) reaches the viewers through the press router; the fine tier is the default (the picture width's marker
// title with the '§r' reset, the body = exactly the frame's true-colour development and nothing else; v0.2); Next /
// Previous wrap; Details and Back; a v0.1 P1 snapshot still drawn (page F5); the camera menu's [View frames]
// (ENGINE.viewer.openCameraFrames: 'Developed', 'Being exposed…'); the v0.2 picture sizes 160×120 and 120×90 in the
// engine (developed, P2, drawn under their width's marker; the costs of a 160×120 picture as an info line);
// the page-turn sound of every button; blank frames; a frame record that does not decode ('This frame is damaged',
// cached, logged for the darkroom); the [Picture: …] cycle stored in filmcam:pref.tier; the text tier; snapshots
// (titled 'Snapshot', or by their anvil name, short) and a damaged one; area D's frame viewer with [Take the
// snapshot] first; captionCoords; the render cache and its 10-tick gap; the lane (0.3): the pictures' work sliced over ticks
// by the budget of the moment, the next frame prepared ahead while the work queue is idle, the server kept at speed; 0.3's
// snapshots (P3: every size, damaged ones, the text tier) and films (F1); Look aimed at grass (cancelled, the viewer), at a whole door (left to vanilla: not
// cancelled, the door opens) and at our Photo Frame (area D's tap).
import { Direction, BlockPermutation, system, world } from "@minecraft/server";
import {
    M, test, check, info, waitFor, sleep, dim, Y, ZONES, spawnSim, scriptedStart, scriptedEnd, drive, press, hasKey, findKey, spy, forms as recordedForms,
    captureStart, captureEnd, proveCapture, captured, CAPTURE,
} from "./e2e_harness.js";
import { exposedFilm, snapshot } from "./e2e_fixtures.js";
import { F1_FILMS, P3_TEXTS } from "./e2e_photo_texts.js";
import { getViewer, damageLog } from "./engine/viewer_engine.js";
import { NEGATIVE_SIZE, SOUND_PAGE } from "./engine/viewer_flow.js";
import { developSteps } from "./core/photo/draw.js";
import { openPictureSteps } from "./core/photo/picture_text.js";
import { snapshotSnap } from "./core/darkroom.js";
import { decodeStoreFrame, decodeSnapshot, encodeFilmRecord, encodeSnapshotP2, encodeSnapshotP3, p3Size, SNAPSHOT_IDS } from "./core/codec.js";
import { readFrame, deleteFrames, rollInfo, frameKey } from "./core/film_store.js";
import { develop } from "./core/develop.js";
import { fineText, tcText, parsePicture } from "./core/glyphs.js";
import { FINE_MARKER, PICTURE_MARKERS } from "./core/ui_codes.js";
import { loadedCamera, sceneWordsAt, header } from "./e2e_fixtures.js";
import { defaults } from "./core/settings.js";

const Z = ZONES.viewer;
const K = {
    title: "filmcam.viewer.title", blankTitle: "filmcam.msg.viewer.title_blank", blank: "filmcam.msg.viewer.blank",
    damaged: "filmcam.msg.viewer.damaged", frameDamaged: "filmcam.viewer.frame_damaged", next: "filmcam.msg.viewer.btn.next",
    prev: "filmcam.msg.viewer.btn.prev", details: "filmcam.msg.viewer.btn.details", take: "filmcam.msg.viewer.btn.take",
    back: "filmcam.viewer.back", picture: "filmcam.msg.menu.btn.picture", snapshot: "Snapshot", newer: "filmcam.viewer.newer",
};
/** The caption node of a viewer title (inside the fine marker's rawtext, or the title itself). */
const captionOf = (title) => (title?.rawtext ? title.rawtext[title.rawtext.length - 1] : title);
/** The text arguments of a {translate, with} node. */
const argsOf = (node) => (node?.with?.rawtext ?? []).map((x) => x.text ?? x.translate);
const buttonKeys = (f) => (f?.buttons ?? []).map((b) => b.text?.translate);
/** A picture page: the title starts with a picture marker (every one starts with FINE_MARKER), then '§r'. */
const isFine = (f) => Object.values(PICTURE_MARKERS).some((m) => f?.title?.rawtext?.[0]?.text === `${m}§r`) && String(f?.title?.rawtext?.[0]?.text).startsWith(FINE_MARKER);
/** A simulated player with no stored picture tier (a crashed earlier run must not leave one behind). */
function freshSim(name, x, z) {
    const sim = spawnSim(name, x, z, 0);
    try { M.ctx.prefs.set(sim, "tier", undefined); } catch (e) { info("tier preference not cleared", String(e)); }
    return sim;
}
/** The 'negative' development of a stored frame as the fine body (what the viewer must show: true colour, v0.2). */
function negativeBody(roll, i) {
    const rec = decodeStoreFrame(readFrame(M.ctx.store, roll, i));
    return rec.ok ? tcText(develop(rec.words, rec.header, "negative"), rec.header.w, rec.header.h) : `bad record: ${rec.reason}`;
}

test("viewer: Look with an exposed film opens its negatives — fine by default (marker + '§r' title, the frame's negative and nothing else), Next / Previous wrap, Details and Back; every button plays the page-turn sound for the presser", async () => {
    const sim = freshSim("fc_neg", Z.x0 + 4, Z.z0 + 4);
    await sleep(10);
    const f = exposedFilm(sim, { frames: 3, slot: 0 });
    scriptedStart();
    captureStart();
    try {
        check("the harness observes the sim's sounds", proveCapture(sim), CAPTURE.calls.slice(-3));
        const s0 = CAPTURE.calls.length;
        const r = await drive(async () => { sim.useItemInSlot(0); }, [press(K.next), press(K.prev), press(K.prev), press(K.details), press(K.back)], 60);
        const shown = r.shown.filter((x) => x.player === sim.name);
        check("six pages, every answer used, no form errors", shown.length === 6 && r.left === 0 && r.errors.length === 0, { shown: shown.length, left: r.left, errors: r.errors });
        const caps = shown.map((x) => argsOf(captionOf(x.title)));
        check("titles: frame 1, 2, 1 (wrapped back), 3 (wrapped), 3, 3 — 'Frame i/12 ∙ zoom', no mode", JSON.stringify(caps) === JSON.stringify([
            ["1", "12", "1×"], ["2", "12", "1.5×"], ["1", "12", "1×"], ["3", "12", "2×"], ["3", "12", "2×"], ["3", "12", "2×"],
        ]) && captionOf(shown[0].title)?.translate === K.title, caps);
        check("the default tier is fine: the marker, then a reset, then the caption", isFine(shown[0]) && isFine(shown[1]), shown[0].title);
        check("the fine body is exactly frame 1's 'negative' development in true colour (80×60 glyphs, nothing else)", shown[0].body === negativeBody(f.roll, 0),
            { got: parsePicture(shown[0].body) && { ...parsePicture(shown[0].body), values: undefined } });
        check("…under the 80-wide picture marker", shown[0].title?.rawtext?.[0]?.text === `${PICTURE_MARKERS[80]}§r`, shown[0].title);
        check("…and frame 2's on the next page", shown[1].body === negativeBody(f.roll, 1));
        check("buttons: [Next] [Previous] [Details] [Picture: Fine]", JSON.stringify(buttonKeys(shown[0])) === JSON.stringify([K.next, K.prev, K.details, K.picture]) &&
            hasKey(shown[0].buttons[3].text, "filmcam.tier.fine"), buttonKeys(shown[0]));
        const det = shown[4];
        check("Details: the caption card of frame 3 — photographer, where, 'Negative ∙ Thermal view ∙ 2×' — and [Back]",
            hasKey(det.body, "filmcam.msg.caption.by") && hasKey(det.body, "filmcam.msg.caption.where") && hasKey(det.body, "filmcam.process.negative") &&
            hasKey(det.body, "filmcam.mode.thermal") && JSON.stringify(buttonKeys(det)) === JSON.stringify([K.back]) && !isFine(det), det.body);
        check("Back shows the picture again", isFine(shown[5]) && shown[5].body === negativeBody(f.roll, 2));
        check("viewing the negatives is a sighting: the roll's holder is the viewer", rollInfo(M.ctx.store, f.roll)?.hold === sim.id, rollInfo(M.ctx.store, f.roll));
        const turns = captured(s0, sim.name, "sound").filter((x) => x.value === SOUND_PAGE);
        check("five buttons pressed ([Next] [Previous] [Previous] [Details] [Back]): five page-turn sounds (item.book.page_turn) for that player, none for the close",
            turns.length === 5, captured(s0, sim.name, "sound").map((x) => x.value));
    } finally {
        captureEnd();
        scriptedEnd();
    }
}, { nocheats: true });

test("viewer: a blank frame (its store record gone) — 'Frame 2/12', 'This frame is blank', no Details; the text tier shows the caption card and develops nothing", async () => {
    const sim = freshSim("fc_blank", Z.x0 + 8, Z.z0 + 4);
    await sleep(10);
    const f = exposedFilm(sim, { frames: 3, slot: 0 });
    deleteFrames(M.ctx.store, f.roll, [1]);
    scriptedStart();
    try {
        const r = await drive(async () => { sim.useItemInSlot(0); }, [press(K.next)], 40);
        const page = r.shown.filter((x) => x.player === sim.name)[1];
        check("the blank page's title is 'Frame 2/12'", page?.title?.translate === K.blankTitle && JSON.stringify(argsOf(page.title)) === '["2","12"]', page?.title);
        check("its body says 'This frame is blank', no picture", page?.body?.translate === K.blank, page?.body);
        check("buttons: [Next] [Previous] [Picture] (no Details)", JSON.stringify(buttonKeys(page)) === JSON.stringify([K.next, K.prev, K.picture]), buttonKeys(page));
        // the text tier
        M.ctx.prefs.set(sim, "tier", "text");
        const renders0 = getViewer()?.stats().renders ?? 0;
        await sleep(12);
        const r2 = await drive(async () => { sim.useItemInSlot(0); }, [], 20);
        const t = r2.shown.filter((x) => x.player === sim.name)[0];
        check("text tier: the body is the caption card (Negative ∙ Plain view ∙ 1×), no marker", t && !isFine(t) && hasKey(t.body, "filmcam.msg.caption.by") &&
            hasKey(t.body, "filmcam.process.negative") && hasKey(t.body, "filmcam.mode.plain"), t?.body);
        check("text tier: [Next] [Previous] [Picture: Text] — the card is the body, no Details", JSON.stringify(buttonKeys(t)) === JSON.stringify([K.next, K.prev, K.picture]) &&
            hasKey(t.buttons[2].text, "filmcam.tier.text"), buttonKeys(t));
        check("text tier: no development was made", (getViewer()?.stats().renders ?? 0) === renders0, getViewer()?.stats());
    } finally {
        M.ctx.prefs.set(sim, "tier", undefined);
        scriptedEnd();
    }
}, { nocheats: true });

test("viewer: a frame record that does not decode ({v:9,…}: a newer version's) — 'This frame is damaged', no Details, no engine error; still damaged on the next visit (cached), the record kept, the darkroom's damage log knows it", async () => {
    const sim = freshSim("fc_dmg", Z.x0 + 16, Z.z0 + 10);
    await sleep(10);
    const f = exposedFilm(sim, { frames: 2, slot: 0 });
    const future = JSON.stringify({ v: 9, h: {}, px: "W9:" });
    M.ctx.store.kv.set(frameKey(f.roll, 1), future);
    const s0 = getViewer().stats();
    scriptedStart();
    try {
        const r = await drive(async () => { sim.useItemInSlot(0); }, [press(K.next), press(K.next), press(K.next)], 60);
        const shown = r.shown.filter((x) => x.player === sim.name);
        check("four pages (frames 1, 2, 1, 2), every answer used", shown.length === 4 && r.left === 0 && r.errors.length === 0, { shown: shown.length, left: r.left, errors: r.errors });
        const bad = shown[1];
        check("frame 2: 'Frame 2/12 ∙ 1.5×' without the fine marker, 'This frame is damaged'", bad && !isFine(bad) && bad.title?.translate === K.title &&
            JSON.stringify(argsOf(bad.title)) === '["2","12","1.5×"]' && hasKey(bad.body, K.frameDamaged), { title: bad?.title, body: bad?.body });
        check("no [Details] on the damaged page: [Next] [Previous] [Picture]", JSON.stringify(buttonKeys(bad)) === JSON.stringify([K.next, K.prev, K.picture]), buttonKeys(bad));
        check("frame 1 is unaffected (fine)", isFine(shown[0]) && isFine(shown[2]));
        check("still damaged on the next visit", JSON.stringify(shown[3]?.body) === JSON.stringify(bad?.body));
        const s1 = getViewer().stats();
        check("two pictures' work for four pages (asked for, or prepared ahead): the damaged record was decoded once (cached)", s1.renders + s1.ahead - s0.renders - s0.ahead === 2,
            { renders: s1.renders - s0.renders, ahead: s1.ahead - s0.ahead, hits: s1.hits - s0.hits });
        check("the record is kept (viewing never deletes; it may be a newer version's)", M.ctx.store.kv.get(frameKey(f.roll, 1)) === future);
        check("the damage log shared with the darkroom names frame 2", damageLog.has(f.roll, 1) && !damageLog.has(f.roll, 0));
    } finally {
        scriptedEnd();
    }
}, { nocheats: true });

test("viewer: [Picture: …] cycles fine → text → fine and stores filmcam:pref.tier (v0.2: the simple tier is retired, a stored 'simple' reads as fine); the camera menu's tierOf / cycleTier agree", async () => {
    const sim = freshSim("fc_tier", Z.x0 + 12, Z.z0 + 4);
    await sleep(10);
    exposedFilm(sim, { frames: 1, slot: 0 });
    scriptedStart();
    try {
        check("no stored tier yet: ENGINE.viewer.tierOf reads the default 'fine'", sim.getDynamicProperty("filmcam:pref.tier") === undefined && M.ENGINE.viewer.tierOf(sim) === "fine");
        M.ctx.prefs.set(sim, "tier", "simple"); // v0.1's retired tier, as a beta tester's world may hold it
        check("a stored 'simple' reads as fine", M.ENGINE.viewer.tierOf(sim) === "fine");
        const r = await drive(async () => { sim.useItemInSlot(0); }, [press(K.picture), press(K.picture), press(K.picture)], 40);
        const shown = r.shown.filter((x) => x.player === sim.name);
        const pages = shown.map((x) => (isFine(x) ? "fine" : parsePicture(typeof x.body === "string" ? x.body : "")?.page ?? (hasKey(x.body, "filmcam.msg.caption.where") ? "text" : "?")));
        check("pages: fine, text, fine, text", JSON.stringify(pages) === JSON.stringify(["fine", "text", "fine", "text"]), pages);
        check("the fine page is true colour (pages E2–F2)", parsePicture(shown[0]?.body)?.page === "tc", parsePicture(shown[0]?.body)?.page);
        const labels = shown.map((x) => findKey(x.buttons.find((b) => hasKey(b.text, K.picture))?.text, K.picture)?.with?.rawtext?.[0]?.translate);
        check("the button names the current tier: Fine, Text, Fine, Text", JSON.stringify(labels) === JSON.stringify(["filmcam.tier.fine", "filmcam.tier.text", "filmcam.tier.fine", "filmcam.tier.text"]), labels);
        check("the choice is stored in the player property filmcam:pref.tier", sim.getDynamicProperty("filmcam:pref.tier") === "text", sim.getDynamicProperty("filmcam:pref.tier"));
        const next = M.ENGINE.viewer.cycleTier(sim);
        check("ENGINE.viewer.cycleTier (the camera menu's [Picture: …]) stores and returns the next tier", next === "fine" && sim.getDynamicProperty("filmcam:pref.tier") === "fine" && M.ENGINE.viewer.tierOf(sim) === "fine");
    } finally {
        M.ctx.prefs.set(sim, "tier", undefined);
        scriptedEnd();
    }
}, { nocheats: true });

test("viewer: Look with a snapshot — the fine body is the snapshot's own picture, the title 'Snapshot' (the frame and process are in Details), Details; a damaged picture → the text tier with 'This snapshot is damaged'; a renamed one is titled by its name, short", async () => {
    const sim = freshSim("fc_snap", Z.x0 + 16, Z.z0 + 4);
    await sleep(10);
    const s = snapshot(sim, { process: "night", slot: 0 });
    scriptedStart();
    try {
        const r = await drive(async () => { sim.useItemInSlot(0); }, [press(K.details), press(K.back)], 30);
        const shown = r.shown.filter((x) => x.player === sim.name);
        check("three pages: picture, Details, picture", shown.length === 3 && r.errors.length === 0, { shown: shown.length, errors: r.errors });
        check("the title: 'Snapshot' (the item's name) after the fine marker — not 'Frame 1/12', which read like a 12-picture album", isFine(shown[0]) &&
            captionOf(shown[0].title)?.translate === K.snapshot && !captionOf(shown[0].title)?.with, shown[0]?.title);
        const d = decodeSnapshot(s.snap, s.pic);
        check("the body is the snapshot's decoded P2 picture, exactly (true colour)", d.ok === true && d.format === "P2" && shown[0].body === tcText(d.codes, 80, 60));
        check("buttons: [Details] [Picture: Fine]", JSON.stringify(buttonKeys(shown[0])) === JSON.stringify([K.details, K.picture]), buttonKeys(shown[0]));
        check("Details: the card names Night enhancement and the photographer", hasKey(shown[1].body, "filmcam.process.night") && hasKey(shown[1].body, "filmcam.msg.caption.by"), shown[1]?.body);
        // damage the picture
        M.ctx.items.slot(sim, 0).setDynamicProperty("filmcam:pic", "P1:AAAA");
        await sleep(12);
        const r2 = await drive(async () => { sim.useItemInSlot(0); }, [], 20);
        const bad = r2.shown.filter((x) => x.player === sim.name)[0];
        check("damaged: 'This snapshot is damaged' and the readable caption, no picture, no marker", bad && hasKey(bad.body, K.damaged) && hasKey(bad.body, "filmcam.msg.caption.where") && !isFine(bad), bad?.body);
        check("damaged: only [Picture]", JSON.stringify(buttonKeys(bad)) === JSON.stringify([K.picture]), buttonKeys(bad));
        check("damaged: titled 'Snapshot' too", bad?.title?.translate === K.snapshot, bad?.title);
        // renamed in an anvil: the name is the title, cut to 18 visible characters; Details starts with the full name
        snapshot(sim, { process: "color", slot: 1, select: true, name: "Grandma's house by the lake" });
        await sleep(12);
        const r3 = await drive(async () => { sim.useItemInSlot(1); }, [press(K.details)], 30);
        const named = r3.shown.filter((x) => x.player === sim.name);
        check("named: the title is the name, short ('Grandma's house b…'), after the fine marker", isFine(named[0]) && captionOf(named[0].title)?.text === "Grandma's house b…",
            named[0]?.title);
        check("named: Details starts with the full name", named[1]?.body?.rawtext?.[0]?.text === "Grandma's house by the lake", named[1]?.body?.rawtext?.[0]);
    } finally {
        scriptedEnd();
    }
}, { nocheats: true });

test("viewer: area D's frame viewer — [Take the snapshot] first when the player may take it; it calls ENGINE.frames.take with the frame's key and the identity shown; not offered to view-only players", async () => {
    const sim = freshSim("fc_frame", Z.x0 + 20, Z.z0 + 4);
    await sleep(10);
    const s = snapshot(sim, { process: "bw", slot: 5, select: false, roll: "e2eview1", fr: 4 });
    const take = spy("frames", "take", { returns: true });
    scriptedStart();
    try {
        const record = { v: 1, id: "filmcam:snapshot_bw", snap: JSON.parse(s.snap), pic: s.pic, by: sim.name, byId: sim.id, name: "Gallery" };
        const pos = { dim: "minecraft:overworld", x: Z.x0 + 20, y: Y, z: Z.z0 + 8 };
        const key = `filmcam:pf|minecraft:overworld|${pos.x}|${pos.y}|${pos.z}`;
        const r = await drive(async () => { M.ENGINE.viewer.openFrame(sim, { key, pos, record, canTake: true }); }, [press(K.take)], 20);
        const page = r.shown.filter((x) => x.player === sim.name)[0];
        check("buttons: [Take the snapshot] [Details] [Picture]", JSON.stringify(buttonKeys(page)) === JSON.stringify([K.take, K.details, K.picture]), buttonKeys(page));
        check("the frame's picture, fine, titled by the snapshot's name 'Gallery' (not 'Frame 5/12')", isFine(page) && captionOf(page.title)?.text === "Gallery", page?.title);
        const c = take.calls[0];
        check("[Take the snapshot] → ENGINE.frames.take(player, key, {roll, fr, day})", take.calls.length === 1 && c.args[0]?.id === sim.id && c.args[1] === key &&
            JSON.stringify(c.args[2]) === JSON.stringify({ roll: "e2eview1", fr: 4, day: 5 }), c && { player: c.args[0]?.name, key: c.args[1], ident: c.args[2] });
        const r2 = await drive(async () => { M.ENGINE.viewer.openFrame(sim, { key, pos, record, canTake: false }); }, [press(K.details)], 20);
        const ro = r2.shown.filter((x) => x.player === sim.name);
        check("view-only (Adventure / Visitor): no [Take the snapshot]; Details shows the name 'Gallery' first", JSON.stringify(buttonKeys(ro[0])) === JSON.stringify([K.details, K.picture]) &&
            ro[1]?.body?.rawtext?.[0]?.text === "Gallery" && take.calls.length === 1, { buttons: buttonKeys(ro[0]), details: ro[1]?.body?.rawtext?.[0] });
    } finally {
        take.restore();
        scriptedEnd();
    }
}, { nocheats: true });

test("viewer: captionCoords — Details shows 'Coordinates: x y z' only while the world setting is on (read at viewing time)", async () => {
    const sim = freshSim("fc_coords", Z.x0 + 24, Z.z0 + 4);
    await sleep(10);
    snapshot(sim, { process: "color", slot: 0 });
    scriptedStart();
    try {
        const r = await drive(async () => { sim.useItemInSlot(0); }, [press(K.details)], 20);
        const off = r.shown.filter((x) => x.player === sim.name)[1];
        check("off (the default): no coordinates", off && !hasKey(off.body, "filmcam.msg.caption.coords") && hasKey(off.body, "filmcam.msg.caption.where"), off?.body);
        M.ctx.settings.save({ ...defaults(), captionCoords: true });
        await sleep(12);
        const r2 = await drive(async () => { sim.useItemInSlot(0); }, [press(K.details)], 20);
        const on = r2.shown.filter((x) => x.player === sim.name)[1];
        const node = findKey(on?.body, "filmcam.msg.caption.coords");
        check("on: 'Coordinates: 40 -59 40' (the shot's eye, floored)", !!node && argsOf(node)[0] === "40 -59 40", node);
    } finally {
        scriptedEnd();
    }
}, { nocheats: true });

test("viewer: the render cache, the rate limit and the lane — while the work queue has a job nothing is prepared ahead: a revisited frame is not developed again, new renders are ≥ 10 ticks apart; idle, the next frame is prepared ahead; the work is sliced over ticks (over more of them at captureLoad light) and the server keeps its speed", async () => {
    const sim = freshSim("fc_cache", Z.x0 + 28, Z.z0 + 4);
    await sleep(10);
    exposedFilm(sim, { frames: 3, slot: 0, w: 160, h: 120 });
    const v = getViewer();
    /** Look, answer the pages; what the viewers' numbers grew by. */
    const look = async (script) => {
        v.clearCache();
        await sleep(12);
        const s0 = v.stats(), t0 = system.currentTick, ms0 = Date.now();
        const r = await drive(async () => { sim.useItemInSlot(0); }, script, 60);
        const ticks = system.currentTick - t0, secs = Math.max(0.05, (Date.now() - ms0) / 1000), s1 = v.stats();
        const grew = Object.fromEntries(["renders", "ahead", "hits", "slices", "sliceMs", "dropped"].map((k) => [k, s1[k] - s0[k]]));
        return { pages: r.shown.filter((x) => x.player === sim.name).length, tps: Math.round((10 * ticks) / secs) / 10, ...grew,
            at: s1.renderTicks.filter((x) => x.player === sim.name && x.tick >= t0).map((x) => x.tick) };
    };
    scriptedStart();
    /** @type {string | undefined} */
    let jobId;
    try {
        // a capture job of nobody's roll that never works: the queue is not idle
        const held = M.ctx.queue.enqueue({ playerId: "filmcam_e2e_viewer", kind: "capture", reserve: 0, data: { roll: "zzzz0000", i: 0 }, handlers: { wait: () => true, step: () => 0, done: () => false, finish() {} } });
        jobId = held.ok ? held.job.jobId : undefined;
        const busy = await look([press(K.next), press(K.prev), press(K.next), press(K.next)]);
        check("five pages shown (1, 2, 1, 2, 3)", held.ok === true && busy.pages === 5, busy);
        check("three developments for five pages: frames 1 and 2 came from the cache the second time; nothing prepared ahead while the queue has a job", busy.renders === 3 && busy.ahead === 0 && busy.hits >= 2, busy);
        check("new renders at least 10 ticks apart", busy.at.length === 3 && busy.at.every((t, k) => k === 0 || t - busy.at[k - 1] >= 10), busy.at);
        check("the server kept ≥ 18 TPS while the negatives were developed", busy.tps >= 18, busy);
        if (jobId) M.ctx.queue.cancel(jobId);
        jobId = undefined;
        await sleep(2);
        const idle = await look([press(K.next), press(K.next)]);
        check("the queue idle: three pictures' work for three pages, one of it at least prepared ahead", idle.pages === 3 && idle.renders + idle.ahead === 3 && idle.ahead >= 1 && idle.dropped === 0, idle);
        check("…the server kept ≥ 18 TPS at the lane's largest budget (20 ms a tick)", idle.tps >= 18, idle);
        M.ctx.settings.save({ ...defaults(), captureLoad: "light" });
        const light = await look([press(K.next), press(K.next)]);
        check("the same at captureLoad light (5 ms a tick), over more ticks", light.pages === 3 && light.renders + light.ahead === 3 && light.slices > idle.slices && light.slices >= 6, { idle: idle.slices, light: light.slices });
        info("viewer: three 160×120 negatives of 0.2's frames", { busy, idle, light });
    } finally {
        if (jobId) try { M.ctx.queue.cancel(jobId); } catch { /* gone */ }
        scriptedEnd();
    }
}, { nocheats: true });

/** A generator of small steps to its end, about 15 ms a tick. @param {Generator<any, any>} steps */
async function finish(steps) {
    for (let t0 = Date.now(); ;) {
        const r = steps.next();
        if (r.done) return r.value;
        if (Date.now() - t0 >= 15) {
            await sleep(1);
            t0 = Date.now();
        }
    }
}
/** A 0.3 snapshot with a stored picture text, in a slot (the header's size is the shot's 120×90, never the picture's). */
function snapshotP3(sim, pic, o = {}) {
    const snapObj = snapshotSnap({ process: "color", roll: "e2ephoto", i: o.fr ?? 0, header: header({ w: 120, h: 90, by: sim.name, byId: sim.id }), by: sim.name, byId: sim.id, day: 5 });
    const s = encodeSnapshotP3(snapObj, pic);
    sim.getComponent("minecraft:inventory").container.setItem(0, M.ctx.items.newSnapshot({ typeId: SNAPSHOT_IDS.color, ...s }));
    sim.selectedSlotIndex = 0;
    return s;
}

test("viewer: a 0.3 snapshot (P3), one of each size — the page is under the marker of the text's OWN width (240, 160, 120) and its body is the opened picture, exactly; a second look opens nothing; the text tier opens nothing; a damaged text → 'This snapshot is damaged' with its caption, the item's data kept byte for byte", async () => {
    const sim = freshSim("fc_p3", Z.x0 + 20, Z.z0 + 10);
    const v = getViewer();
    await sleep(10);
    scriptedStart();
    try {
        const cost = {};
        for (const [fr, t] of P3_TEXTS.entries()) {
            const { w, h } = p3Size(t.pic) ?? { w: 0, h: 0 };
            const p = await finish(openPictureSteps(t.pic));
            snapshotP3(sim, t.pic, { fr });
            await sleep(12);
            const s0 = v.stats();
            const r = await drive(async () => { sim.useItemInSlot(0); }, [press(K.details), press(K.back)], 10);
            const shown = r.shown.filter((x) => x.player === sim.name), s1 = v.stats();
            check(`${w}×${h}: three pages (picture, Details, picture), no form errors`, shown.length === 3 && r.left === 0 && r.errors.length === 0, { shown: shown.length, left: r.left, errors: r.errors });
            check(`${w}×${h}: under the ${w}-wide marker`, shown[0]?.title?.rawtext?.[0]?.text === `${PICTURE_MARKERS[w]}§r`, shown[0]?.title);
            check(`${w}×${h}: the body is the stored picture and nothing else`, !!p && p.w === w && p.h === h && shown[0]?.body === tcText(p.codes, w, h) && shown[2]?.body === shown[0]?.body, { chars: shown[0]?.body?.length });
            check(`${w}×${h}: Details shows the caption card`, hasKey(shown[1]?.body, "filmcam.process.color") && !isFine(shown[1]), shown[1]?.body);
            check(`${w}×${h}: opened once, by the lane`, s1.renders - s0.renders === 1 && s1.slices > s0.slices && s1.lane === 0, { renders: s1.renders - s0.renders, slices: s1.slices - s0.slices, lane: s1.lane });
            cost[`${w}x${h}`] = { ticks: s1.slices - s0.slices, ms: s1.sliceMs - s0.sliceMs };
            await sleep(12);
        }
        info("viewer: a P3 picture opened and its body built (the lane's ticks and ms)", { ...cost, sliceMsMax: v.stats().sliceMsMax });
        // the text tier: the caption, no work (another picture's text, from an empty cache)
        const good = snapshotP3(sim, P3_TEXTS[0].pic, { fr: 7 });
        v.clearCache();
        M.ctx.prefs.set(sim, "tier", "text");
        await sleep(12);
        const s2 = v.stats();
        const r2 = await drive(async () => { sim.useItemInSlot(0); }, [], 20);
        const card = r2.shown.filter((x) => x.player === sim.name)[0];
        check("text tier: the caption card, nothing opened", !!card && !isFine(card) && hasKey(card.body, "filmcam.msg.caption.by") && v.stats().slices === s2.slices && v.stats().renders === s2.renders, card?.body);
        M.ctx.prefs.set(sim, "tier", undefined);
        // damaged: the codec's look passes it, the opening finds it
        const at = 2000, pic = good.pic.slice(0, at) + (good.pic[at] === "a" ? "b" : "a") + good.pic.slice(at + 1);
        const slot = M.ctx.items.slot(sim, 0);
        slot.setDynamicProperty("filmcam:pic", pic);
        check("damaged: the codec's look passes it (one sign other)", decodeSnapshot(good.snap, pic).ok === true);
        await sleep(12);
        const r3 = await drive(async () => { sim.useItemInSlot(0); }, [press(K.picture)], 20);
        const bad = r3.shown.filter((x) => x.player === sim.name);
        check("damaged: 'This snapshot is damaged', 'A newer version may show it: keep it', the caption, no picture, only [Picture: …], in both tiers", bad.length === 2 && r3.errors.length === 0 &&
            bad.every((f) => hasKey(f.body, K.damaged) && hasKey(f.body, K.newer) && hasKey(f.body, "filmcam.msg.caption.where") && !isFine(f) && JSON.stringify(buttonKeys(f)) === JSON.stringify([K.picture])), { shown: bad.length, body: bad[0]?.body });
        const st = sim.getComponent("minecraft:inventory").container.getItem(0);
        check("damaged: the item's data is kept byte for byte", st?.getDynamicProperty("filmcam:snap") === good.snap && st?.getDynamicProperty("filmcam:pic") === pic);
    } finally {
        M.ctx.prefs.set(sim, "tier", undefined);
        scriptedEnd();
    }
}, { nocheats: true });

test("viewer: a 0.3 film (F1) — the text tier shows its frames' captions without a development; its negatives are core/photo's 'negative' at 160×120, sliced by the lane with a line of percent; a damaged frame is said, noted for the darkroom and kept", async () => {
    const sim = freshSim("fc_f1", Z.x0 + 28, Z.z0 + 10);
    await sleep(10);
    const records = F1_FILMS.map((f) => encodeFilmRecord({ ...f.h, by: sim.name, byId: sim.id }, f.px));
    const last = F1_FILMS[0], at = last.px.length - 60;
    records.push(encodeFilmRecord(last.h, last.px.slice(0, at) + (last.px[at] === "a" ? "b" : "a") + last.px.slice(at + 1)));
    const f = exposedFilm(sim, { records, slot: 0, modes: ["plain"], zooms: [1] });
    scriptedStart();
    captureStart();
    try {
        const obs = proveCapture(sim);
        M.ctx.prefs.set(sim, "tier", "text");
        const s0 = getViewer().stats();
        const r = await drive(async () => { sim.useItemInSlot(0); }, [press(K.next)], 20);
        const cards = r.shown.filter((x) => x.player === sim.name);
        check("text tier: the caption cards of frames 1 and 2, nothing developed", cards.length === 2 && cards.every((x) => hasKey(x.body, "filmcam.msg.caption.by") && !isFine(x)) && getViewer().stats().slices === s0.slices, cards[0]?.body);
        M.ctx.prefs.set(sim, "tier", undefined);
        // core/photo/draw.js has the process 'negative' only since area C
        let known = true;
        try { developSteps(last.px, last.h, "negative", NEGATIVE_SIZE).next(); } catch { known = false; }
        if (!known) {
            info("viewer: F1 negatives NOT CHECKED", "core/photo/draw.js has no process 'negative' in this build");
            return;
        }
        const bodies = [];
        for (const rec of records.slice(0, 2)) {
            const d = decodeStoreFrame(rec);
            const p = d.ok && "film" in d ? await finish(developSteps(d.film, d.header, "negative", NEGATIVE_SIZE)) : null;
            bodies.push(p && tcText(p.codes, p.w, p.h));
        }
        M.ctx.settings.save({ ...defaults(), captureLoad: "light" }); // 5 ms a tick: long enough for the line
        await sleep(12);
        const from = CAPTURE.calls.length, s1 = getViewer().stats();
        const r2 = await drive(async () => {
            sim.useItemInSlot(0);
            await waitFor(() => recordedForms.at(-1)?.player === sim.name && isFine(recordedForms.at(-1)), 400, 1);
        }, [press(K.next), press(K.next)], 200);
        const shown = r2.shown.filter((x) => x.player === sim.name), s2 = getViewer().stats();
        check("frames 1 and 2: exactly the negatives, under the 160-wide marker", shown.length === 3 && [0, 1].every((k) => !!bodies[k] && shown[k].body === bodies[k] && shown[k].title?.rawtext?.[0]?.text === `${PICTURE_MARKERS[160]}§r`),
            { shown: shown.length, errors: r2.errors });
        check("frame 3, a sign changed: 'This frame is damaged', noted for the darkroom, its record kept", hasKey(shown[2]?.body, K.frameDamaged) && damageLog.has(f.roll, 2) && readFrame(M.ctx.store, f.roll, 2) === records[2], shown[2]?.body);
        const lines = captured(from, sim.name, "actionbar").filter((c) => hasKey(c.value, "filmcam.viewer.preparing"));
        if (obs) check("a wait of more than ten ticks shows 'Preparing the negative… N%'", s2.slices - s1.slices < 24 || lines.length > 0, { slices: s2.slices - s1.slices, lines: lines.length });
        info("viewer: two F1 negatives at 5 ms a tick", { slices: s2.slices - s1.slices, ms: s2.sliceMs - s1.sliceMs, sliceMsMax: s2.sliceMsMax });
    } finally {
        M.ctx.prefs.set(sim, "tier", undefined);
        captureEnd();
        scriptedEnd();
    }
}, { nocheats: true });

test("viewer: Look aimed at blocks — on grass an exposed film opens the negatives (the tap cancelled); on a whole door an exposed film and a snapshot are left to vanilla (not cancelled, no viewer, the door opens and closes); on our Photo Frame both go to ENGINE.frames.tap", async () => {
    const sim = freshSim("fc_aim", Z.x0 + 4, Z.z0 + 14);
    const grass = { x: Z.x0 + 4, y: Y - 1, z: Z.z0 + 16 };
    const door = { x: Z.x0 + 6, y: Y, z: Z.z0 + 16 }, doorTop = { x: door.x, y: Y + 1, z: door.z };
    const wall = { x: Z.x0 + 8, y: Y, z: Z.z0 + 17 }, frame = { x: Z.x0 + 8, y: Y, z: Z.z0 + 16 };
    const tap = spy("frames", "tap");
    const placed = [doorTop, door, frame, wall];
    // the block before-event as its LAST subscriber sees it: after the press router (the add-on's dispatcher
    // subscribed at startup) has set or left ev.cancel — reads only (restricted mode)
    const taps = [];
    const onTap = world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
        try {
            if (ev.player.name === sim.name) taps.push({ typeId: ev.block.typeId, cancel: ev.cancel, item: ev.itemStack?.typeId });
        } catch { /* a read failed: the checks below see no entry */ }
    });
    const tapsOn = (from, typeId) => taps.slice(from).filter((t) => t.typeId === typeId);
    const openBit = () => dim.getBlock(door)?.permutation.getState("open_bit");
    const viewerForms = (from) => recordedForms.slice(from).filter((x) => x.player === sim.name);
    scriptedStart();
    try {
        // the slot's world persists between runs: the floor cell this test taps is set to grass here (a run on
        // 2026-12-17 found it turned to dirt by an earlier run, and the tap was seen on 'minecraft:dirt')
        const above = { x: grass.x, y: Y, z: grass.z };
        const was = { grass: dim.getBlock(grass)?.typeId, above: dim.getBlock(above)?.typeId };
        if (was.grass !== "minecraft:grass_block" || was.above !== "minecraft:air") info("the tapped floor cell as the world left it (set back to grass, air above)", was);
        dim.setBlockType(above, "minecraft:air");
        dim.setBlockType(grass, "minecraft:grass_block");
        dim.setBlockType(wall, "minecraft:stone");
        dim.getBlock(frame)?.setPermutation(BlockPermutation.resolve("filmcam:photo_frame", { "minecraft:block_face": "north", "filmcam:pic": 0 }));
        // a whole door: the lower half, then the upper (a lone lower half ignores a tap: the old test's door never opened)
        dim.getBlock(door)?.setPermutation(BlockPermutation.resolve("minecraft:wooden_door", { upper_block_bit: false, open_bit: false }));
        dim.getBlock(doorTop)?.setPermutation(BlockPermutation.resolve("minecraft:wooden_door", { upper_block_bit: true, open_bit: false }));
        await sleep(10);
        check("a whole door stands (both halves), closed", dim.getBlock(door)?.typeId === "minecraft:wooden_door" && dim.getBlock(doorTop)?.typeId === "minecraft:wooden_door" &&
            dim.getBlock(doorTop)?.permutation.getState("upper_block_bit") === true && openBit() === false, { lower: dim.getBlock(door)?.typeId, upper: dim.getBlock(doorTop)?.typeId });
        exposedFilm(sim, { frames: 1, slot: 0 });
        // 1. grass: a plain block — cancelled, then as in the air
        let t0 = taps.length;
        const r = await drive(async () => { sim.useItemInSlotOnBlock(0, grass, Direction.Up, { x: 0.5, y: 1, z: 0.5 }); }, [], 30);
        const neg = r.shown.filter((x) => x.player === sim.name)[0];
        check("exposed film on grass: the negatives open", neg && captionOf(neg.title)?.translate === K.title, neg?.title);
        check("…and the press router cancelled that tap (the observation works: a cancel is seen)", tapsOn(t0, "minecraft:grass_block").some((t) => t.cancel === true), taps.slice(t0));
        // 2. the door with the exposed film
        await sleep(12);
        t0 = taps.length;
        let f0 = recordedForms.length;
        sim.useItemInSlotOnBlock(0, door, Direction.North, { x: 0.5, y: 0.5, z: 0 });
        await sleep(15);
        const filmOnDoor = tapsOn(t0, "minecraft:wooden_door");
        check("exposed film on a door: the tap reached the door and was not cancelled", filmOnDoor.length >= 1 && filmOnDoor.every((t) => t.cancel === false), filmOnDoor);
        check("…no negatives viewer", viewerForms(f0).length === 0, viewerForms(f0).map((x) => x.title));
        check("…the door opened (vanilla acted)", openBit() === true, { open: openBit() });
        // 3. our Photo Frame with the exposed film
        await sleep(12);
        sim.useItemInSlotOnBlock(0, frame, Direction.North, { x: 0.5, y: 0.5, z: 0.9375 });
        await sleep(5);
        // 4. the door with a snapshot
        snapshot(sim, { process: "color", slot: 1, select: true });
        await sleep(12);
        t0 = taps.length;
        f0 = recordedForms.length;
        sim.useItemInSlotOnBlock(1, door, Direction.North, { x: 0.5, y: 0.5, z: 0 });
        await sleep(15);
        const snapOnDoor = tapsOn(t0, "minecraft:wooden_door");
        check("snapshot on a door: not cancelled, no viewer, the door closed again", snapOnDoor.length >= 1 && snapOnDoor.every((t) => t.cancel === false) &&
            viewerForms(f0).length === 0 && openBit() === false, { taps: snapOnDoor, forms: viewerForms(f0).length, open: openBit() });
        // 5. our Photo Frame with the snapshot
        await sleep(12);
        sim.useItemInSlotOnBlock(1, frame, Direction.North, { x: 0.5, y: 0.5, z: 0.9375 });
        await sleep(5);
        check("our Photo Frame: an exposed film and a snapshot both go to ENGINE.frames.tap (area D) with the frame's block",
            tap.calls.length === 2 && JSON.stringify(tap.calls.map((c) => c.args[1]?.kind)) === '["exposed","snapshot"]' &&
            tap.calls.every((c) => c.args[1]?.block?.typeId === "filmcam:photo_frame" && c.args[0]?.id === sim.id), tap.calls.map((c) => [c.args[1]?.action, c.args[1]?.kind]));
        check("…both taps cancelled (our block)", tapsOn(0, "filmcam:photo_frame").length >= 2 && tapsOn(0, "filmcam:photo_frame").every((t) => t.cancel === true), tapsOn(0, "filmcam:photo_frame"));
    } finally {
        world.beforeEvents.playerInteractWithBlock.unsubscribe(onTap);
        tap.restore();
        scriptedEnd();
        for (const p of placed) try { dim.setBlockType(p, "minecraft:air"); } catch { /* */ }
    }
}, { nocheats: true });

test("viewer: the camera menu's [View frames] (ENGINE.viewer.openCameraFrames) — the held camera's frames: a negative in true colour, a developed one 'Developed', one without a record while a capture of the roll runs 'Being exposed…'; false without a film", async () => {
    const sim = freshSim("fc_camfr", Z.x0 + 8, Z.z0 + 10);
    await sleep(10);
    check("an empty hand: false, nothing opened", M.ENGINE.viewer.openCameraFrames(sim) === false);
    const c = loadedCamera(sim, { shot: 3, slot: 0, select: true });
    // frame 1 developed in the camera (record deleted, dev marked); frame 3's record gone while a capture of the roll runs
    deleteFrames(M.ctx.store, c.roll, [0, 2]);
    M.ctx.items.updateCam(M.ctx.items.slot(sim, 0), (cam) => ({ ...cam, film: { ...cam.film, dev: [0] } }));
    const jobs = M.ctx.queue.jobs;
    M.ctx.queue.jobs = () => [...jobs(), { kind: "capture", data: { roll: c.roll } }];
    scriptedStart();
    try {
        await sleep(2);
        let opened;
        const r = await drive(async () => { opened = M.ENGINE.viewer.openCameraFrames(sim); }, [press(K.next), press(K.next), press(K.next)], 40);
        const shown = r.shown.filter((x) => x.player === sim.name);
        check("opened: true; four pages (frames 1, 2, 3, 1)", opened === true && shown.length === 4 && r.errors.length === 0, { opened, shown: shown.length, errors: r.errors });
        check("frame 1: 'Developed' (no Details)", hasKey(shown[0]?.body, "filmcam.viewer.developed") && !isFine(shown[0]) &&
            JSON.stringify(buttonKeys(shown[0])) === JSON.stringify([K.next, K.prev, K.picture]), { body: shown[0]?.body, buttons: buttonKeys(shown[0]) });
        check("frame 2: its negative in true colour under the 80-wide marker", isFine(shown[1]) && shown[1].body === negativeBody(c.roll, 1), shown[1]?.title);
        check("frame 3: 'Being exposed…' (a capture of the roll is in the queue)", hasKey(shown[2]?.body, "filmcam.viewer.exposing"), shown[2]?.body);
        check("Next wraps to frame 1", hasKey(shown[3]?.body, "filmcam.viewer.developed"));
    } finally {
        M.ctx.queue.jobs = jobs;
        scriptedEnd();
    }
}, { nocheats: true });

test("viewer: a v0.1 snapshot (a P1 picture) still opens — drawn with page F5 at 80 wide under the 80-wide marker", async () => {
    const sim = freshSim("fc_p1", Z.x0 + 12, Z.z0 + 10);
    await sleep(10);
    const s = snapshot(sim, { process: "bw", slot: 0, p1: true });
    scriptedStart();
    try {
        const r = await drive(async () => { sim.useItemInSlot(0); }, [], 20);
        const page = r.shown.filter((x) => x.player === sim.name)[0];
        const d = decodeSnapshot(s.snap, s.pic);
        check("decodes as P1 and the body is its DISPLAY256 picture on page F5", d.ok === true && d.format === "P1" && page?.body === fineText(d.indices, 80, 60), parsePicture(page?.body)?.page);
        check("the 80-wide marker, Details and Picture", page?.title?.rawtext?.[0]?.text === `${PICTURE_MARKERS[80]}§r` && JSON.stringify(buttonKeys(page)) === JSON.stringify([K.details, K.picture]), page?.title);
    } finally {
        scriptedEnd();
    }
}, { nocheats: true });

test("viewer: the v0.2 picture sizes in the engine — a 160×120 snapshot (the default capture size) and a 120×90 one: P2 of exactly the development, the page under that width's picture marker (the RP's 0.12 / 0.16 labels), the body = its rows of true-colour glyphs; what a 160×120 picture costs", async () => {
    const sim = freshSim("fc_size", Z.x0 + 16, Z.z0 + 10);
    await sleep(10);
    scriptedStart();
    try {
        for (const [w, h] of [[160, 120], [120, 90]]) {
            const s = snapshot(sim, { process: "color", slot: 0, w, h, fr: 1 });
            const d = decodeSnapshot(s.snap, s.pic);
            check(`${w}×${h}: the snapshot decodes as P2 into exactly the developed codes (≤ 12,000 bytes)`, d.ok === true && d.format === "P2" && d.codes.length === w * h &&
                d.codes.every((v, k) => v === s.codes[k]) && s.snap.length + s.pic.length <= 12000, d.ok ? { chars: s.snap.length + s.pic.length } : d);
            const r = await drive(async () => { sim.useItemInSlot(0); }, [press(K.details)], 30);
            const shown = r.shown.filter((x) => x.player === sim.name);
            const pp = parsePicture(typeof shown[0]?.body === "string" ? shown[0].body : "");
            check(`${w}×${h}: the page is under the ${w}-wide picture marker`, shown[0]?.title?.rawtext?.[0]?.text === `${PICTURE_MARKERS[w]}§r` && r.errors.length === 0, { title: shown[0]?.title, errors: r.errors });
            check(`${w}×${h}: the body is the picture and nothing else: ${h} lines of ${w} true-colour glyphs`, d.ok === true && shown[0]?.body === tcText(d.codes, w, h) &&
                pp?.page === "tc" && pp.w === w && pp.lines === h, pp && { page: pp.page, w: pp.w, lines: pp.lines });
            check(`${w}×${h}: Details shows the caption card`, hasKey(shown[1]?.body, "filmcam.process.color") && !isFine(shown[1]), shown[1]?.body);
            await sleep(12);
        }
        // what a 160×120 picture costs in this engine (three runs each, one run per tick; ms): the develop job and the
        // negatives viewer slice these over ticks — never a whole frame in one
        const words = sceneWordsAt(160, 120, 1), hd = header({ w: 160, h: 120, by: sim.name, byId: sim.id });
        const cost = {};
        const time = async (name, fn) => {
            let best = Infinity, sum = 0;
            for (let k = 0; k < 3; k++) {
                await sleep(1);
                const t0 = Date.now();
                fn();
                const ms = Date.now() - t0;
                best = Math.min(best, ms);
                sum += ms;
            }
            cost[name] = { best, mean: Math.round(sum / 3) };
        };
        const out = {};
        for (const p of ["color", "bw", "night", "ir", "negative"]) await time(`develop ${p}`, () => { out[p] = develop(words, hd, p); });
        const snapObj = { v: 1, p: "color", roll: "e2esize0", fr: 0, dev: { by: sim.name, byId: sim.id, day: 5 }, h: hd };
        let enc;
        await time("encode P2", () => { enc = encodeSnapshotP2(snapObj, out.color); });
        await time("decode P2", () => { decodeSnapshot(enc.snap, enc.pic); });
        await time("glyph body", () => { tcText(out.negative, 160, 120); });
        info("a 160×120 picture in this engine (ms: best and mean of 3)", cost);
        check("a 160×120 development is far below a second, its P2 encode and its glyph body far below 100 ms (a sanity bound, not a budget)",
            Object.entries(cost).every(([k, v]) => v.best < (k.startsWith("develop") ? 1000 : 100)), cost);
    } finally {
        scriptedEnd();
    }
}, { nocheats: true });

// ── never destroy what this version cannot read (v0.2, 2026-12-17) ────────────────────────────────────────────────
test("viewer: a snapshot this version cannot read (a later picture format 'P9:…', a later snapshot version \"v\":2, a picture size it does not know) — Look says 'This snapshot is damaged' and 'A newer Film Camera version may show it: keep it', no picture; a Photo Frame takes nothing of it; the item's data stays byte for byte through all of it", async () => {
    const sim = freshSim("fc_later", Z.x0 + 24, Z.z0 + 10);
    const frame = { x: Z.x0 + 24, y: Y, z: Z.z0 + 12 }, wall = { x: frame.x, y: Y, z: frame.z + 1 };
    const frameKeyOf = `filmcam:pf|minecraft:overworld|${frame.x}|${frame.y}|${frame.z}`;
    await sleep(10);
    scriptedStart();
    captureStart();
    try {
        dim.setBlockType(wall, "minecraft:stone");
        dim.getBlock(frame)?.setPermutation(BlockPermutation.resolve("filmcam:photo_frame", { "minecraft:block_face": "north", "filmcam:pic": 0 }));
        const obs = proveCapture(sim);
        const good = snapshot(sim, { process: "color", slot: 0, w: 160, h: 120 });
        const snapObj = JSON.parse(good.snap);
        const later = {
            "pic 'P9:…'": { snap: good.snap, pic: "P9:" + good.pic.slice(3) },
            "snap \"v\":2": { snap: JSON.stringify({ ...snapObj, v: 2 }), pic: good.pic },
            "a 320×240 picture": { snap: JSON.stringify({ ...snapObj, h: { ...snapObj.h, w: 320, h: 240 } }), pic: good.pic },
        };
        for (const [label, it] of Object.entries(later)) {
            const slot = M.ctx.items.slot(sim, 0);
            slot.setDynamicProperty("filmcam:snap", it.snap);
            slot.setDynamicProperty("filmcam:pic", it.pic);
            const same = () => { const st = sim.getComponent("minecraft:inventory").container.getItem(0); return st?.getDynamicProperty("filmcam:snap") === it.snap && st?.getDynamicProperty("filmcam:pic") === it.pic; };
            check(`${label}: this version cannot decode it`, decodeSnapshot(it.snap, it.pic).ok === false);
            await sleep(12);
            // Look in the air: the viewer, in both tiers
            const r = await drive(async () => { sim.useItemInSlot(0); }, [press(K.picture)], 20);
            const shown = r.shown.filter((x) => x.player === sim.name);
            check(`${label}: the viewer says 'This snapshot is damaged' and 'A newer Film Camera version may show it: keep it' (fine and text tier), no picture, only [Picture: …]`, shown.length === 2 && r.errors.length === 0 &&
                shown.every((f) => hasKey(f.body, K.damaged) && hasKey(f.body, K.newer) && !isFine(f) && JSON.stringify(buttonKeys(f)) === JSON.stringify([K.picture]) && f.title?.translate === K.snapshot),
                { shown: shown.length, errors: r.errors, body: shown[0]?.body, buttons: buttonKeys(shown[0]) });
            check(`${label}: viewing changed nothing on the item`, same());
            M.ctx.prefs.set(sim, "tier", undefined);
            // a real tap on an empty Photo Frame: nothing is hung, the item stays
            await sleep(12);
            const from = CAPTURE.calls.length;
            sim.useItemInSlotOnBlock(0, frame, Direction.North, { x: 0.5, y: 0.5, z: 0.5 });
            await sleep(5);
            check(`${label}: a Photo Frame takes nothing of it — no record, the frame stays empty, the item is in the hand byte for byte`, M.ctx.kv.get(frameKeyOf) === undefined &&
                dim.getBlock(frame)?.permutation.getState("filmcam:pic") === 0 && same(), { record: M.ctx.kv.get(frameKeyOf) !== undefined, same: same() });
            if (obs) check(`${label}: …with 'This snapshot is damaged' on the actionbar`, captured(from, sim.name, "actionbar").some((c) => hasKey(c.value, K.damaged)),
                captured(from, sim.name, "actionbar").map((c) => JSON.stringify(c.value).slice(0, 80)));
        }
    } finally {
        captureEnd();
        scriptedEnd();
        try { if (M.ctx.kv.get(frameKeyOf) !== undefined) M.ctx.kv.set(frameKeyOf, undefined); } catch { /* none */ }
        M.inject.reloadWorldStore();
        for (const p of [frame, wall]) { try { dim.setBlockType(p, "minecraft:air"); } catch { /* */ } }
        await sleep(3);
        for (const e of dim.getEntities({ type: "minecraft:item", location: frame, maxDistance: 4 })) { try { e.remove(); } catch { /* gone */ } }
    }
}, { nocheats: true });
