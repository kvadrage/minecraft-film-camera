// E2E tests of area C — the Darkroom Table (spec §8, P5). Owned by that area's agent (docs/engine-plan.md §9).
// Every test name starts with "darkroom: " (filters: run-filter.sh "darkroom:", E2E_FILTER="darkroom:"); build and stand only
// in ZONES.darkroom; leave nothing behind (remove placed blocks; sims, injections, settings and fixture rolls are reset by
// the harness after each test). Engine failures (ctx.error) during a test fail it.
// What these prove on BDS with simulated players and the scripted player: a real tap on the table (useItemInSlotOnBlock,
// any item) opens the darkroom; no film → the handbook's darkroom chapter; several films → the chooser; page D1's lines
// and buttons; the develop job in the shared queue with its progress line; the commit (exact ingredients consumed,
// snapshots with filmcam:snap + filmcam:pic (v0.2: a P2 true-colour picture, ≤ 12,000 bytes) that decode to the frames'
// development, lore, the last one in the emptied film's slot, the store records and the roll deleted, the done sound
// and chat); a film still in the camera developed where it is (v0.2: the camera keeps it, dev marks, 'Nothing to
// develop yet'); a partial develop through
// [Change process or frames]; the capacity limit; the one-tap fallbacks (Full color, Black & White) and their cost
// lines; the all-blank [Discard the film];
// Adventure and creative; the commit's re-validation; 'Camera busy'; [View negatives] and back; TPS during 12 frames;
// a frame record that does not decode (developed around, counted, then KEPT: no discard); another player's film taken from a
// chest, viewed and developed (snap.dev = the developer, the header = the photographer); a job waiting behind another
// player's job ('Developing… wait for the snapshots', D1 without develop buttons); the cursor read of a sim.
import { Direction, GameMode, system } from "@minecraft/server";
import {
    M, test, check, info, waitFor, sleep, dim, Y, ZONES, spawnSim, scriptedStart, scriptedEnd, drive, press, submit, hasKey,
    findKey, spy, captureStart, captureEnd, proveCapture, captured, actionbarWith, CAPTURE, proveChat, chatWith, chats, CHAT,
    worldStoreKeys,
} from "./e2e_harness.js";
import { exposedFilm, loadedCamera, give, fillInventory } from "./e2e_fixtures.js";
import { decodeStoreFrame, decodeSnapshot, utf8Bytes, SNAPSHOT_IDS } from "./core/codec.js";
import { readFrame, deleteFrames, rollInfo, frameKey } from "./core/film_store.js";
import { develop } from "./core/develop.js";
import { DONE_SOUND } from "./core/darkroom.js";
import { carriedCount } from "./engine/darkroom_engine.js";
import { damageLog } from "./engine/viewer_engine.js";

const Z = ZONES.darkroom;
const TABLE = "filmcam:darkroom_table";
const K = {
    title: "DarkroomTable", film: "filmcam.msg.dark.film", process: "filmcam.msg.dark.process", costs: "filmcam.msg.dark.costs",
    ok: "filmcam.msg.dark.ok", missing: "filmcam.msg.dark.missing", room: "filmcam.msg.dark.room", blank: "filmcam.msg.dark.blank",
    allBlank: "filmcam.msg.dark.all_blank", or: "filmcam.msg.dark.or", free: "filmcam.dark.free", choose: "filmcam.dark.choose",
    develop: "filmcam.msg.dark.btn.develop", bw: "filmcam.msg.dark.btn.bw", change: "filmcam.msg.dark.btn.change",
    negatives: "filmcam.msg.dark.btn.negatives", discard: "filmcam.msg.dark.btn.discard", developing: "filmcam.msg.dark.developing",
    changed: "filmcam.msg.dark.changed", done: "filmcam.msg.dark.done", discarded: "filmcam.dark.discarded", busy: "filmcam.msg.shot.busy",
    viewerTitle: "filmcam.viewer.title", damaged: "filmcam.dark.damaged", wait: "filmcam.dark.wait",
    color: "filmcam.msg.dark.btn.color", colorCosts: "filmcam.dark.color_costs", bwCosts: "filmcam.dark.bw_costs",
    processFrames: "filmcam.dark.process_frames",
};
const buttonKeys = (f) => (f?.buttons ?? []).map((b) => b.text?.translate);
const argsOf = (node) => (node?.with?.rawtext ?? []).map((x) => x.text ?? x.translate);
/** The body's lines that are one translate node of `key` (lines() joins RawMessages with "§r\n" text nodes). */
const linesOf = (body, key) => (Array.isArray(body?.rawtext) ? body.rawtext : [body]).filter((x) => hasKey(x, key));
/** The table, 2 blocks in front of where a test's sim stands (sims face +z). */
function placeTable(x, z) {
    const pos = { x, y: Y, z: z + 2 };
    dim.setBlockType(pos, TABLE);
    return pos;
}
const removeTable = (pos) => { try { dim.setBlockType(pos, "minecraft:air"); } catch { /* */ } };
/** A tap on the table with the item in `slot` (sims fire no empty-hand block event, S8). */
const tapTable = (sim, slot, pos) => sim.useItemInSlotOnBlock(slot, pos, Direction.North, { x: 0.5, y: 0.5, z: 0 });
/** The inventory: typeId → total amount. */
function counts(sim) {
    const c = sim.getComponent("minecraft:inventory").container;
    const out = {};
    for (let i = 0; i < c.size; i++) {
        const it = c.getItem(i);
        if (it) out[it.typeId] = (out[it.typeId] ?? 0) + it.amount;
    }
    return out;
}
/** The snapshot items of the inventory with their properties. */
function snapshotsOf(sim) {
    const c = sim.getComponent("minecraft:inventory").container;
    const out = [];
    for (let i = 0; i < c.size; i++) {
        const s = c.getSlot(i);
        if (!s.hasItem() || !s.typeId.startsWith("filmcam:snapshot_")) continue;
        out.push({ slot: i, typeId: s.typeId, snap: s.getDynamicProperty("filmcam:snap"), pic: s.getDynamicProperty("filmcam:pic"), lore: s.getRawLore() });
    }
    return out;
}
/** The developments a commit must deliver, computed now (the records are deleted by the commit). */
function expectedPictures(roll, frames) {
    const out = new Map();
    for (const [i, process] of frames) {
        const rec = decodeStoreFrame(readFrame(M.ctx.store, roll, i));
        if (rec.ok) out.set(i, develop(rec.words, rec.header, process));
    }
    return out;
}
const storeKeysOf = (roll) => worldStoreKeys().filter((k) => k.includes(`|${roll}`));
const jobDone = (sim) => waitFor(() => M.ctx.queue.status().size === 0 && !M.ctx.queue.isBusy(sim.id), 400, 2);

test("darkroom: no film → the handbook's darkroom chapter (ENGINE.book.openChapter, the help page with the costs)", async () => {
    const sim = spawnSim("fd_none", Z.x0 + 2, Z.z0 + 22, 0);
    const pos = placeTable(Z.x0 + 2, Z.z0 + 22);
    const chapter = spy("book", "openChapter");
    try {
        await sleep(10);
        give(sim, "minecraft:red_dye", 1, 0);
        sim.selectedSlotIndex = 0;
        await sleep(12);
        tapTable(sim, 0, pos);
        await sleep(5);
        check("one call: openChapter(the player, 'darkroom')", chapter.calls.length === 1 && chapter.calls[0].args[0]?.id === sim.id && chapter.calls[0].args[1] === "darkroom",
            chapter.calls.map((c) => [c.args[0]?.name, c.args[1]]));
    } finally {
        chapter.restore();
        removeTable(pos);
    }
}, { nocheats: true });

test("darkroom: page D1 for a film shot in plain / night / thermal — 'As shot' counts, costs with alternatives, what is missing; [Develop snapshots: 3] once everything is there", async () => {
    const sim = spawnSim("fd_page", Z.x0 + 6, Z.z0 + 22, 0);
    const pos = placeTable(Z.x0 + 6, Z.z0 + 22);
    scriptedStart();
    try {
        await sleep(10);
        exposedFilm(sim, { frames: 3, slot: 0 });
        await sleep(12);
        const r = await drive(async () => { tapTable(sim, 0, pos); }, [], 10);
        const d1 = r.shown.filter((x) => x.player === sim.name)[0];
        check("D1: title Darkroom Table", d1?.title?.translate === K.title, d1?.title);
        const film = findKey(d1?.body, K.film);
        check("'Exposed Film ∙ frames: 3 ∙ <photographer>'", JSON.stringify(argsOf(film)) === JSON.stringify(["3", sim.name]), argsOf(film));
        const proc = findKey(d1?.body, K.process);
        const counts = linesOf(d1?.body, K.processFrames).map((l) => argsOf(findKey(l, K.processFrames)));
        check("'Process: As shot', then a line per process: '∙ Full color — frames: 1', '∙ Night enhancement — frames: 1', '∙ Infrared — frames: 1' (v0.2 texts round: the count never wraps alone); dark.process_frames, no '×'",
            JSON.stringify(argsOf(proc)) === JSON.stringify(["filmcam.process.as_shot"]) &&
            JSON.stringify(counts) === JSON.stringify([["filmcam.process.color", "1"], ["filmcam.process.night", "1"], ["filmcam.process.ir", "1"]]) &&
            linesOf(d1?.body, K.processFrames).every((l) => !JSON.stringify(l).includes("×")), { proc: JSON.stringify(proc).slice(0, 200), counts });
        const costs = findKey(d1?.body, K.costs);
        check("costs name the alternatives: 'Blue Dye or Lapis Lazuli ×1' (dark.or)", hasKey(costs, K.or) && JSON.stringify(costs).includes("NightDeveloper") && JSON.stringify(costs).includes("InfraredDeveloper"),
            JSON.stringify(costs).slice(0, 400));
        check("'Missing: …' and no develop button", hasKey(d1?.body, K.missing) && JSON.stringify(buttonKeys(d1)) === JSON.stringify([K.change, K.negatives]), buttonKeys(d1));
        info("cost item keys (ItemStack.localizationKey)", JSON.stringify(costs).match(/"translate":"[^"]+"/g));
        give(sim, "minecraft:red_dye", 1, 1);
        give(sim, "minecraft:yellow_dye", 1, 2);
        give(sim, "minecraft:lapis_lazuli", 1, 3);
        give(sim, "filmcam:night_developer", 1, 4);
        give(sim, "filmcam:ir_developer", 1, 5);
        await sleep(12);
        const r2 = await drive(async () => { tapTable(sim, 0, pos); }, [], 10);
        const ok = r2.shown.filter((x) => x.player === sim.name)[0];
        check("with everything: 'You have everything.' and [Develop snapshots: 3] first", hasKey(ok?.body, K.ok) && !hasKey(ok?.body, K.missing) &&
            JSON.stringify(buttonKeys(ok)) === JSON.stringify([K.develop, K.change, K.negatives]) && argsOf(ok.buttons[0].text)[0] === "3", { buttons: buttonKeys(ok), n: argsOf(ok?.buttons?.[0]?.text) });
    } finally {
        scriptedEnd();
        removeTable(pos);
    }
}, { nocheats: true });

test("darkroom: develop → the job in the shared queue ('Developing… N%'), then the commit: exact items consumed, three snapshots that decode to the frames' development (P2, ≤ 12,000 bytes, lore), the film and its roll gone, the done sound and chat", async () => {
    const sim = spawnSim("fd_dev", Z.x0 + 10, Z.z0 + 22, 0);
    const pos = placeTable(Z.x0 + 10, Z.z0 + 22);
    scriptedStart();
    captureStart();
    try {
        await sleep(10);
        check("the harness observes the sim's actionbar and sounds", proveCapture(sim), CAPTURE.calls.slice(-3));
        check("…and its chat", proveChat(sim));
        const f = exposedFilm(sim, { frames: 3, slot: 0 });
        give(sim, "minecraft:red_dye", 2, 1);
        give(sim, "minecraft:yellow_dye", 2, 2);
        give(sim, "minecraft:lapis_lazuli", 2, 3);
        give(sim, "filmcam:night_developer", 3, 4);
        give(sim, "filmcam:ir_developer", 1, 5);
        const want = expectedPictures(f.roll, [[0, "color"], [1, "night"], [2, "ir"]]);
        await sleep(12);
        const from = CAPTURE.calls.length, chat0 = chats.length;
        const r = await drive(async () => { tapTable(sim, 0, pos); }, [press(K.develop)], 5);
        check("D1 shown and [Develop snapshots: 3] pressed", r.left === 0 && r.errors.length === 0, { left: r.left, errors: r.errors });
        await jobDone(sim);
        const prog = actionbarWith(from, sim.name, K.developing);
        check("the progress line 'Developing… N%' was on the actionbar", prog.length >= 1, prog.length);
        const bar = captured(from, sim.name, "actionbar");
        check("…and the last actionbar line is 'Snapshots developed: 3' (not 'Developing… 99%' left to fade)", hasKey(bar.at(-1)?.value, K.done) &&
            argsOf(findKey(bar.at(-1)?.value, K.done))[0] === "3", bar.slice(-3).map((x) => JSON.stringify(x.value).slice(0, 90)));
        const c = counts(sim);
        check("exactly one colour portion (red, yellow, lapis as the blue), one Night Developer, one Infrared Developer consumed",
            c["minecraft:red_dye"] === 1 && c["minecraft:yellow_dye"] === 1 && c["minecraft:lapis_lazuli"] === 1 && c["filmcam:night_developer"] === 2 && !c["filmcam:ir_developer"], c);
        const snaps = snapshotsOf(sim);
        check("three snapshots: color, night, ir", JSON.stringify(snaps.map((s) => s.typeId).sort()) === JSON.stringify([SNAPSHOT_IDS.color, SNAPSHOT_IDS.ir, SNAPSHOT_IDS.night].sort()), snaps.map((s) => s.typeId));
        check("the last one took the emptied film's slot (0); the film is gone", snaps.some((s) => s.slot === 0) && !c["filmcam:exposed_film"], snaps.map((s) => s.slot));
        for (const s of snaps) {
            const d = decodeSnapshot(s.snap, s.pic);
            const fr = d.ok ? d.snap.fr : -1;
            const exp = want.get(fr);
            check(`snapshot of frame ${fr}: decodes as P2, ≤ 12,000 bytes, its picture is the frame's true-colour development exactly, lore set`,
                d.ok === true && d.format === "P2" && utf8Bytes(s.snap) + utf8Bytes(s.pic) <= 12000 && !!exp && d.codes.length === exp.length && d.codes.every((v, k) => v === exp[k]) && SNAPSHOT_IDS[d.snap.p] === s.typeId &&
                d.snap.dev?.by === sim.name && Array.isArray(s.lore) && s.lore.length >= 1, d.ok ? { p: d.snap.p, bytes: utf8Bytes(s.snap) + utf8Bytes(s.pic), lore: s.lore.length } : d);
        }
        check("the roll, its frames and its record are deleted from the world store", !rollInfo(M.ctx.store, f.roll) && storeKeysOf(f.roll).length === 0, storeKeysOf(f.roll));
        check("the done sound ui.cartography_table.take_result", captured(from, sim.name, "sound").some((x) => x.value === DONE_SOUND), captured(from, sim.name, "sound").map((x) => x.value));
        const done = chatWith(chat0, sim.name, K.done);
        check("chat: 'Snapshots developed: 3'", CHAT.ok && done.length === 1 && argsOf(findKey(done[0].message, K.done))[0] === "3", done.map((x) => x.message));
    } finally {
        captureEnd();
        scriptedEnd();
        removeTable(pos);
    }
}, { nocheats: true });

test("darkroom: [Change process or frames] → Black & White with frame 2 off: two B/W snapshots, the film keeps frame 2, frames 1 and 3 deleted from the store, frame 2's record kept", async () => {
    const sim = spawnSim("fd_part", Z.x0 + 14, Z.z0 + 22, 0);
    const pos = placeTable(Z.x0 + 14, Z.z0 + 22);
    scriptedStart();
    try {
        await sleep(10);
        const f = exposedFilm(sim, { frames: 3, slot: 0, modes: ["plain"], zooms: [1] });
        give(sim, "minecraft:ink_sac", 2, 1);
        await sleep(12);
        const r = await drive(async () => { tapTable(sim, 0, pos); }, [press(K.change), submit([1, true, false, true]), press(K.develop)], 5);
        const shown = r.shown.filter((x) => x.player === sim.name);
        check("D1, the change form (a dropdown + three toggles), D1 again", shown.length === 3 && shown[1]?.kind === "modal" &&
            JSON.stringify(shown[1].fields.map((x) => x.type)) === JSON.stringify(["dropdown", "toggle", "toggle", "toggle"]), shown.map((x) => x.kind));
        const procAgain = findKey(shown[2]?.body, K.process);
        const countsAgain = linesOf(shown[2]?.body, K.processFrames).map((l) => argsOf(findKey(l, K.processFrames)));
        check("D1 again: 'Process: Black & White' and '∙ Black & White — frames: 2', [Develop snapshots: 2]", JSON.stringify(argsOf(procAgain)) === JSON.stringify(["filmcam.process.bw"]) &&
            JSON.stringify(countsAgain) === JSON.stringify([["filmcam.process.bw", "2"]]) &&
            argsOf(shown[2]?.buttons?.[0]?.text)[0] === "2", { buttons: buttonKeys(shown[2]), proc: JSON.stringify(procAgain).slice(0, 200), countsAgain });
        await jobDone(sim);
        const snaps = snapshotsOf(sim);
        check("two B/W snapshots of frames 1 and 3", snaps.length === 2 && snaps.every((s) => s.typeId === SNAPSHOT_IDS.bw) &&
            JSON.stringify(snaps.map((s) => JSON.parse(s.snap).fr).sort()) === "[0,2]", snaps.map((s) => [s.typeId, JSON.parse(s.snap).fr]));
        const film = M.ctx.items.readFilm(M.ctx.items.slot(sim, 0));
        check("the film keeps frame 2 (fr [1]); m stays indexed ('--p1--')", JSON.stringify(film?.fr) === "[1]" && film?.m === "--p1--", film);
        check("one ink sac used (one portion per 4 frames)", counts(sim)["minecraft:ink_sac"] === 1, counts(sim));
        const roll = rollInfo(M.ctx.store, f.roll);
        check("the store: frame 2's record kept, frames 1 and 3 deleted, the roll kept", JSON.stringify([...(roll?.frames ?? [])]) === "[1]", roll && [...roll.frames]);
    } finally {
        scriptedEnd();
        removeTable(pos);
    }
}, { nocheats: true });

test("darkroom: capacity — with one free slot (and dyes that don't run out) only one snapshot is developed ('Room for snapshots: 1'); the other frames stay on the film", async () => {
    const sim = spawnSim("fd_room", Z.x0 + 18, Z.z0 + 22, 0);
    const pos = placeTable(Z.x0 + 18, Z.z0 + 22);
    scriptedStart();
    try {
        await sleep(10);
        exposedFilm(sim, { frames: 3, slot: 0, modes: ["plain"] });
        give(sim, "minecraft:red_dye", 16, 1);
        give(sim, "minecraft:yellow_dye", 16, 2);
        give(sim, "minecraft:blue_dye", 16, 3);
        fillInventory(sim);
        sim.getComponent("minecraft:inventory").container.setItem(35, undefined); // exactly one free slot
        await sleep(12);
        const r = await drive(async () => { tapTable(sim, 0, pos); }, [press(K.develop)], 5);
        const d1 = r.shown.filter((x) => x.player === sim.name)[0];
        check("'Room for snapshots: 1' and [Develop snapshots: 1]", argsOf(findKey(d1?.body, K.room))[0] === "1" && argsOf(d1?.buttons?.[0]?.text)[0] === "1", { room: argsOf(findKey(d1?.body, K.room)), btn: argsOf(d1?.buttons?.[0]?.text) });
        await jobDone(sim);
        check("one snapshot developed, the film keeps two frames", snapshotsOf(sim).length === 1 && M.ctx.items.readFilm(M.ctx.items.slot(sim, 0))?.fr.length === 2,
            { snaps: snapshotsOf(sim).length, fr: M.ctx.items.readFilm(M.ctx.items.slot(sim, 0))?.fr });
    } finally {
        scriptedEnd();
        removeTable(pos);
    }
}, { nocheats: true });

test("darkroom: the Black & White shortcut — no dyes or developers but an ink sac: [Develop in Black & White] develops every frame in B/W", async () => {
    const sim = spawnSim("fd_bw", Z.x0 + 22, Z.z0 + 22, 0);
    const pos = placeTable(Z.x0 + 22, Z.z0 + 22);
    scriptedStart();
    try {
        await sleep(10);
        exposedFilm(sim, { frames: 3, slot: 0 });
        give(sim, "minecraft:ink_sac", 1, 1);
        await sleep(12);
        const r = await drive(async () => { tapTable(sim, 0, pos); }, [press(K.bw)], 5);
        const d1 = r.shown.filter((x) => x.player === sim.name)[0];
        check("D1: [Develop in Black & White] first (no [Develop snapshots], no colour fallback without dyes)", JSON.stringify(buttonKeys(d1)) === JSON.stringify([K.bw, K.change, K.negatives]), buttonKeys(d1));
        const bwLine = findKey(d1?.body, K.bwCosts);
        check("D1 says what the fallback costs: 'In Black & White: Ink Sac or Black Dye ×1'", !!bwLine && hasKey(bwLine, K.or) && !hasKey(d1?.body, K.colorCosts),
            JSON.stringify(bwLine).slice(0, 300));
        check("no As shot 'Costs' line next to the fallback (re-walk 2026-12-13): 'Missing' says what As shot lacks", !hasKey(d1?.body, K.costs) && hasKey(d1?.body, K.missing),
            JSON.stringify(d1?.body).slice(0, 300));
        await jobDone(sim);
        const snaps = snapshotsOf(sim);
        check("three B/W snapshots, the ink sac used, the film gone", snaps.length === 3 && snaps.every((s) => s.typeId === SNAPSHOT_IDS.bw) && !counts(sim)["minecraft:ink_sac"] &&
            !counts(sim)["filmcam:exposed_film"], { snaps: snaps.map((s) => s.typeId), inv: counts(sim) });
    } finally {
        scriptedEnd();
        removeTable(pos);
    }
}, { nocheats: true });

test("darkroom: the Full color fallback — a plain / night / thermal film with dyes and an ink sac but no developers: [Develop in Full color] first, then [Develop in Black & White], each fallback's costs in the body; it develops every frame in colour", async () => {
    const sim = spawnSim("fd_color", Z.x0 + 2, Z.z0 + 18, 0);
    const pos = placeTable(Z.x0 + 2, Z.z0 + 18);
    scriptedStart();
    try {
        await sleep(10);
        const f = exposedFilm(sim, { frames: 3, slot: 0 });
        give(sim, "minecraft:red_dye", 1, 1);
        give(sim, "minecraft:yellow_dye", 1, 2);
        give(sim, "minecraft:lapis_lazuli", 1, 3);
        give(sim, "minecraft:ink_sac", 1, 4);
        await sleep(12);
        const r = await drive(async () => { tapTable(sim, 0, pos); }, [press(K.color)], 5);
        const d1 = r.shown.filter((x) => x.player === sim.name)[0];
        check("D1: 'Missing: …' (the developers) and the buttons [Develop in Full color] [Develop in Black & White] [Change…] [View negatives]",
            hasKey(d1?.body, K.missing) && JSON.stringify(buttonKeys(d1)) === JSON.stringify([K.color, K.bw, K.change, K.negatives]), buttonKeys(d1));
        const missing = findKey(d1?.body, K.missing);
        check("no As shot 'Costs' line next to the fallbacks (re-walk 2026-12-13): 'Missing' names the two developers", !hasKey(d1?.body, K.costs) &&
            JSON.stringify(missing).includes("NightDeveloper") && JSON.stringify(missing).includes("InfraredDeveloper"), JSON.stringify(missing).slice(0, 300));
        const colorLine = findKey(d1?.body, K.colorCosts), bwLine = findKey(d1?.body, K.bwCosts);
        check("the body names each fallback's costs: 'In Full color: Red Dye ×1, Yellow Dye ×1, Blue Dye or Lapis Lazuli ×1' and 'In Black & White: Ink Sac or Black Dye ×1'",
            !!colorLine && hasKey(colorLine, K.or) && !JSON.stringify(colorLine).includes("Developer") && !!bwLine && hasKey(bwLine, K.or),
            { color: JSON.stringify(colorLine).slice(0, 300), bw: JSON.stringify(bwLine).slice(0, 200) });
        check("…and the colour line comes before the B/W line", JSON.stringify(d1?.body).indexOf(K.colorCosts) < JSON.stringify(d1?.body).indexOf(K.bwCosts));
        await jobDone(sim);
        const snaps = snapshotsOf(sim);
        check("three colour snapshots (frames shot in plain, night and thermal view)", snaps.length === 3 && snaps.every((s) => s.typeId === SNAPSHOT_IDS.color) &&
            JSON.stringify(snaps.map((s) => JSON.parse(s.snap).fr).sort()) === "[0,1,2]", snaps.map((s) => s.typeId));
        const c = counts(sim);
        check("one colour portion used (red, yellow, lapis as the blue); the ink sac kept; the film gone", !c["minecraft:red_dye"] && !c["minecraft:yellow_dye"] &&
            !c["minecraft:lapis_lazuli"] && c["minecraft:ink_sac"] === 1 && !c["filmcam:exposed_film"] && !rollInfo(M.ctx.store, f.roll), c);
    } finally {
        scriptedEnd();
        removeTable(pos);
    }
}, { nocheats: true });

test("darkroom: an all-blank film offers only [Discard the film]; discarding removes the film item and deletes its roll", async () => {
    const sim = spawnSim("fd_blank", Z.x0 + 26, Z.z0 + 22, 0);
    const pos = placeTable(Z.x0 + 26, Z.z0 + 22);
    scriptedStart();
    captureStart();
    try {
        await sleep(10);
        proveCapture(sim);
        const f = exposedFilm(sim, { frames: 2, slot: 0 });
        deleteFrames(M.ctx.store, f.roll, [0, 1]); // developed from a copy: blank here, the roll record left
        await sleep(12);
        const from = CAPTURE.calls.length;
        const r = await drive(async () => { tapTable(sim, 0, pos); }, [press(K.discard)], 5);
        const d1 = r.shown.filter((x) => x.player === sim.name)[0];
        check("'All frames on this film are blank' and only [Discard the film]", hasKey(d1?.body, K.allBlank) && JSON.stringify(buttonKeys(d1)) === JSON.stringify([K.discard]), buttonKeys(d1));
        await sleep(3);
        check("the film item is gone, its roll deleted, 'The film was discarded'", !counts(sim)["filmcam:exposed_film"] && !rollInfo(M.ctx.store, f.roll) &&
            actionbarWith(from, sim.name, K.discarded).length >= 1, { inv: counts(sim), roll: rollInfo(M.ctx.store, f.roll) });
    } finally {
        captureEnd();
        scriptedEnd();
        removeTable(pos);
    }
}, { nocheats: true });

test("darkroom: Adventure players develop (spec §11); in creative developing is free and consumes nothing", async () => {
    const adv = spawnSim("fd_adv", Z.x0 + 2, Z.z0 + 26, 0, GameMode.Adventure);
    const cre = spawnSim("fd_cre", Z.x0 + 6, Z.z0 + 26, 0, GameMode.Creative);
    const pos1 = placeTable(Z.x0 + 2, Z.z0 + 26), pos2 = placeTable(Z.x0 + 6, Z.z0 + 26);
    scriptedStart();
    try {
        await sleep(10);
        exposedFilm(adv, { frames: 1, slot: 0, modes: ["plain"] });
        give(adv, "minecraft:red_dye", 1, 1);
        give(adv, "minecraft:yellow_dye", 1, 2);
        give(adv, "minecraft:blue_dye", 1, 3);
        await sleep(12);
        await drive(async () => { tapTable(adv, 0, pos1); }, [press(K.develop)], 5);
        await jobDone(adv);
        check("Adventure: the snapshot was developed and the dyes used", snapshotsOf(adv).length === 1 && !counts(adv)["minecraft:red_dye"], counts(adv));
        exposedFilm(cre, { frames: 2, slot: 0 });
        await sleep(12);
        const r = await drive(async () => { tapTable(cre, 0, pos2); }, [press(K.develop)], 5);
        const d1 = r.shown.filter((x) => x.player === cre.name)[0];
        check("creative: 'Creative mode: developing is free', [Develop snapshots: 2] with no ingredients", hasKey(d1?.body, K.free) && !hasKey(d1?.body, K.missing) &&
            argsOf(d1?.buttons?.[0]?.text)[0] === "2", buttonKeys(d1));
        await jobDone(cre);
        check("creative: two snapshots", snapshotsOf(cre).length === 2, counts(cre));
    } finally {
        scriptedEnd();
        removeTable(pos1);
        removeTable(pos2);
    }
}, { nocheats: true });

test("darkroom: the commit re-validates — an ingredient taken away while the job waits in the queue → 'Something changed: nothing was developed', nothing consumed, the frames kept; [Develop] while the player's own capture runs (v0.2) → no 'Camera busy': the job waits behind it ('Developing… wait for the snapshots') and commits after it", async () => {
    const sim = spawnSim("fd_reval", Z.x0 + 10, Z.z0 + 26, 0);
    const pos = placeTable(Z.x0 + 10, Z.z0 + 26);
    scriptedStart();
    captureStart();
    try {
        await sleep(10);
        proveCapture(sim);
        const f = exposedFilm(sim, { frames: 2, slot: 0, modes: ["plain"] });
        give(sim, "minecraft:red_dye", 1, 1);
        give(sim, "minecraft:yellow_dye", 1, 2);
        give(sim, "minecraft:blue_dye", 1, 3);
        await sleep(12);
        // another player's long job holds the one active slot: ours waits behind it
        const until = system.currentTick + 60;
        const blocker = M.ctx.queue.enqueue({ playerId: "e2e-blocker", kind: "develop", data: {}, handlers: { step: () => 0, done: () => system.currentTick >= until } });
        check("a blocker job holds the queue", blocker.ok, blocker);
        const from = CAPTURE.calls.length;
        await drive(async () => { tapTable(sim, 0, pos); }, [press(K.develop)], 3);
        check("our develop job is queued behind it", M.ctx.queue.jobOf(sim.id)?.kind === "develop", M.ctx.queue.status());
        M.ctx.items.slot(sim, 2).setItem(undefined); // the yellow dye leaves
        await jobDone(sim);
        check("'Something changed: nothing was developed' on the actionbar", actionbarWith(from, sim.name, K.changed).length >= 1, captured(from, sim.name, "actionbar").map((x) => JSON.stringify(x.value).slice(0, 80)));
        check("nothing consumed, nothing developed, both frames still on the film and in the store", counts(sim)["minecraft:red_dye"] === 1 && counts(sim)["minecraft:blue_dye"] === 1 &&
            snapshotsOf(sim).length === 0 && rollInfo(M.ctx.store, f.roll)?.frames.size === 2 && M.ctx.items.readFilm(M.ctx.items.slot(sim, 0))?.fr.length === 2, counts(sim));
        // v0.2 (the instant shutter): the player's own capture still exposing does not refuse the development — the job
        // queues behind it (v0.1.x: one job per player → 'Camera busy, try again'; a develop job of theirs hides
        // [Develop] instead — the queued-job test below)
        give(sim, "minecraft:yellow_dye", 1, 2);
        const until2 = system.currentTick + 40;
        M.ctx.queue.enqueue({ playerId: sim.id, kind: "capture", perPlayer: 3, data: {}, handlers: { step: () => 1, done: () => system.currentTick >= until2 } });
        await sleep(12);
        const from2 = CAPTURE.calls.length;
        const r2 = await drive(async () => { tapTable(sim, 0, pos); }, [press(K.develop)], 3);
        check("D1 offers [Develop] while the player's capture runs", buttonKeys(r2.shown.filter((x) => x.player === sim.name)[0])[0] === K.develop);
        const mine = M.ctx.queue.jobsOf(sim.id).map((j) => j.kind);
        check("the develop job is queued behind the player's own capture (no 'Camera busy')", JSON.stringify(mine) === '["capture","develop"]' && actionbarWith(from2, sim.name, K.busy).length === 0,
            { mine, busy: actionbarWith(from2, sim.name, K.busy).length });
        check("…and says 'Developing… wait for the snapshots' at once", actionbarWith(from2, sim.name, K.wait).length >= 1, captured(from2, sim.name, "actionbar").map((x) => JSON.stringify(x.value).slice(0, 80)));
        await jobDone(sim);
        check("after the capture it commits: both frames developed, one colour portion used, the film and its roll gone", snapshotsOf(sim).length === 2 && !counts(sim)["minecraft:red_dye"] &&
            !counts(sim)["filmcam:exposed_film"] && !rollInfo(M.ctx.store, f.roll), counts(sim));
    } finally {
        captureEnd();
        scriptedEnd();
        removeTable(pos);
    }
}, { nocheats: true });

test("darkroom: [View negatives] opens the negatives of the film on the table; [Darkroom Table] returns to D1; several films and none in hand → the chooser", async () => {
    const sim = spawnSim("fd_neg", Z.x0 + 14, Z.z0 + 26, 0);
    M.ctx.prefs.set(sim, "tier", undefined);
    const pos = placeTable(Z.x0 + 14, Z.z0 + 26);
    scriptedStart();
    try {
        await sleep(10);
        exposedFilm(sim, { frames: 1, slot: 0 });
        await sleep(12);
        const r = await drive(async () => { tapTable(sim, 0, pos); }, [press(K.negatives), press(K.title)], 30);
        const shown = r.shown.filter((x) => x.player === sim.name);
        const neg = shown[1];
        check("D1 → the negatives viewer (frame 1) with [Darkroom Table] as the last button", findKey(neg?.title, K.viewerTitle) && buttonKeys(neg).at(-1) === K.title, { title: neg?.title, buttons: buttonKeys(neg) });
        check("[Darkroom Table] → D1 again", shown[2]?.title?.translate === K.title && hasKey(shown[2]?.body, K.film), shown[2]?.title);
        // the chooser
        exposedFilm(sim, { frames: 2, slot: 3, select: false });
        exposedFilm(sim, { frames: 1, slot: 7, select: false });
        sim.getComponent("minecraft:inventory").container.setItem(0, undefined);
        give(sim, "minecraft:stick", 1, 0);
        sim.selectedSlotIndex = 0;
        await sleep(12);
        const r2 = await drive(async () => { tapTable(sim, 0, pos); }, [(rec) => (rec.kind === "action" ? { canceled: false, selection: 1 } : undefined)], 10);
        const s2 = r2.shown.filter((x) => x.player === sim.name);
        check("the chooser: 'Which film do you want to develop?' with one button per film", s2[0]?.body?.translate === K.choose && s2[0].buttons.length === 2 &&
            s2[0].buttons.every((b) => b.text?.translate === K.film), s2[0] && buttonKeys(s2[0]));
        check("…the second button → D1 of the film in slot 7 (frames: 1)", argsOf(findKey(s2[1]?.body, K.film))[0] === "1", argsOf(findKey(s2[1]?.body, K.film)));
    } finally {
        scriptedEnd();
        removeTable(pos);
    }
}, { nocheats: true });

test("darkroom: a 12-frame film develops in the shared slice — progress rises, twelve snapshots, the server keeps ≥ 18 TPS", async () => {
    const sim = spawnSim("fd_tps", Z.x0 + 18, Z.z0 + 26, 0);
    const pos = placeTable(Z.x0 + 18, Z.z0 + 26);
    scriptedStart();
    captureStart();
    try {
        await sleep(10);
        proveCapture(sim);
        const f = exposedFilm(sim, { frames: 12, slot: 0, modes: ["plain"] });
        give(sim, "minecraft:red_dye", 3, 1);
        give(sim, "minecraft:yellow_dye", 3, 2);
        give(sim, "minecraft:blue_dye", 3, 3);
        await sleep(12);
        const from = CAPTURE.calls.length;
        const t0 = system.currentTick, ms0 = Date.now();
        await drive(async () => { tapTable(sim, 0, pos); }, [press(K.develop)], 1);
        await jobDone(sim);
        const ticks = system.currentTick - t0, secs = (Date.now() - ms0) / 1000;
        const pct = actionbarWith(from, sim.name, K.developing).map((x) => parseInt(argsOf(findKey(x.value, K.developing))[0], 10));
        check("the progress line rose over several ticks", pct.length >= 3 && pct.every((v, k) => k === 0 || v >= pct[k - 1]), pct);
        check("twelve snapshots, the dyes used (three portions), the roll gone", snapshotsOf(sim).length === 12 && !counts(sim)["minecraft:red_dye"] && !rollInfo(M.ctx.store, f.roll), counts(sim));
        const tps = ticks / Math.max(0.05, secs);
        check("the server kept ≥ 18 TPS during the development", tps >= 18, { ticks, secs, tps: Math.round(tps * 10) / 10 });
        info("queue stats after the development", M.ctx.queue.status().stats.develop);
    } finally {
        captureEnd();
        scriptedEnd();
        removeTable(pos);
    }
}, { nocheats: true });

test("darkroom: a frame record that does not decode ({v:9,…}) — the job develops the other frame and says 'Damaged frames: 1' (kept on the film and in the store); D1 then counts it, says it stays on the film and offers [View negatives] alone — no [Discard the film]: the film, the roll and the record stay", async () => {
    const sim = spawnSim("fd_dmg", Z.x0 + 22, Z.z0 + 26, 0);
    const pos = placeTable(Z.x0 + 22, Z.z0 + 26);
    scriptedStart();
    captureStart();
    try {
        await sleep(10);
        proveCapture(sim);
        check("the harness observes the sim's chat", proveChat(sim));
        const f = exposedFilm(sim, { frames: 2, slot: 0, modes: ["plain"] });
        const future = JSON.stringify({ v: 9, h: {}, px: "W9:" });
        M.ctx.store.kv.set(frameKey(f.roll, 1), future);
        give(sim, "minecraft:red_dye", 1, 1);
        give(sim, "minecraft:yellow_dye", 1, 2);
        give(sim, "minecraft:blue_dye", 1, 3);
        await sleep(12);
        const chat0 = chats.length;
        const r = await drive(async () => { tapTable(sim, 0, pos); }, [press(K.develop)], 5);
        check("D1 planned both frames (a plan reads no record): [Develop snapshots: 2]", argsOf(r.shown.filter((x) => x.player === sim.name)[0]?.buttons?.[0]?.text)[0] === "2");
        await jobDone(sim);
        const snaps = snapshotsOf(sim);
        check("one snapshot: frame 1", snaps.length === 1 && JSON.parse(snaps[0].snap).fr === 0, snaps.map((s) => JSON.parse(s.snap).fr));
        check("the film keeps frame 2 (fr [1]) and the record is kept (a newer version's, maybe)", JSON.stringify(M.ctx.items.readFilm(M.ctx.items.slot(sim, 0))?.fr) === "[1]" &&
            M.ctx.store.kv.get(frameKey(f.roll, 1)) === future, M.ctx.items.readFilm(M.ctx.items.slot(sim, 0)));
        const dmg = chatWith(chat0, sim.name, K.damaged);
        check("chat: 'Snapshots developed: 1' and 'Damaged frames: 1'", CHAT.ok && chatWith(chat0, sim.name, K.done).length === 1 && dmg.length === 1 &&
            argsOf(findKey(dmg[0].message, K.damaged))[0] === "1", chats.slice(chat0).map((c) => c.message));
        check("the damage log names it", damageLog.has(f.roll, 1));
        await sleep(12);
        const from = CAPTURE.calls.length;
        // v0.1.2 offered [Discard the film] as the only button here — one tap deleted a newer version's frames with the roll
        const r2 = await drive(async () => { tapTable(sim, 0, pos); }, [press(K.discard)], 5); // no such button: the press closes the form
        const d1 = r2.shown.filter((x) => x.player === sim.name)[0];
        check("D1: 'Damaged frames: 1', 'They stay on the film: a newer Film Camera version may develop them', and only [View negatives]", argsOf(findKey(d1?.body, K.damaged))[0] === "1" &&
            hasKey(d1?.body, "filmcam.dark.kept") && JSON.stringify(buttonKeys(d1)) === JSON.stringify([K.negatives]), { body: d1?.body, buttons: buttonKeys(d1) });
        await sleep(3);
        check("nothing was discarded: the film item with its frame, the roll and the record byte for byte, no 'The film was discarded'", counts(sim)["filmcam:exposed_film"] === 1 &&
            JSON.stringify(M.ctx.items.readFilm(M.ctx.items.slot(sim, 0))?.fr) === "[1]" && !!rollInfo(M.ctx.store, f.roll) && M.ctx.store.kv.get(frameKey(f.roll, 1)) === future &&
            actionbarWith(from, sim.name, K.discarded).length === 0 && damageLog.has(f.roll, 1), { inv: counts(sim), keys: storeKeysOf(f.roll) });
    } finally {
        captureEnd();
        scriptedEnd();
        removeTable(pos);
    }
}, { nocheats: true });

test("darkroom: another player's film (spec §14) — put in a chest by its photographer and taken by a second player, who views its negatives and develops it: the snapshots name the developer (snap.dev) and the photographer (the header)", async () => {
    const alex = spawnSim("fd_alex", Z.x0 + 26, Z.z0 + 26, 0);
    const blake = spawnSim("fd_blake", Z.x0 + 28, Z.z0 + 26, 0);
    const pos = placeTable(Z.x0 + 28, Z.z0 + 26);
    const chestPos = { x: Z.x0 + 30, y: Y, z: Z.z0 + 28 };
    scriptedStart();
    try {
        dim.setBlockType(chestPos, "minecraft:chest");
        await sleep(10);
        const f = exposedFilm(alex, { frames: 2, slot: 0, modes: ["plain"] });
        const chest = dim.getBlock(chestPos)?.getComponent("minecraft:inventory")?.container;
        const ac = alex.getComponent("minecraft:inventory").container, bc = blake.getComponent("minecraft:inventory").container;
        chest.setItem(4, ac.getItem(0));
        ac.setItem(0, undefined);
        bc.setItem(0, chest.getItem(4));
        chest.setItem(4, undefined);
        blake.selectedSlotIndex = 0;
        check("the film moved through the chest with its data", M.ctx.items.readFilm(M.ctx.items.slot(blake, 0))?.roll === f.roll && !counts(alex)["filmcam:exposed_film"]);
        give(blake, "minecraft:red_dye", 1, 1);
        give(blake, "minecraft:yellow_dye", 1, 2);
        give(blake, "minecraft:lapis_lazuli", 1, 3);
        await sleep(12);
        const r = await drive(async () => { blake.useItemInSlot(0); }, [], 20);
        const neg = r.shown.filter((x) => x.player === blake.name)[0];
        check("the second player views the photographer's negatives (frame 1, 'Frame 1/12 ∙ 1×')", !!findKey(neg?.title, K.viewerTitle) &&
            JSON.stringify(argsOf(findKey(neg?.title, K.viewerTitle))) === '["1","12","1×"]', neg?.title);
        check("…which is a sighting: the roll's holder is now the viewer", rollInfo(M.ctx.store, f.roll)?.hold === blake.id, rollInfo(M.ctx.store, f.roll));
        await sleep(12);
        const r2 = await drive(async () => { tapTable(blake, 0, pos); }, [press(K.develop)], 5);
        const d1 = r2.shown.filter((x) => x.player === blake.name)[0];
        check("D1 names the photographer: 'Exposed Film ∙ frames: 2 ∙ <photographer>'", JSON.stringify(argsOf(findKey(d1?.body, K.film))) === JSON.stringify(["2", alex.name]), argsOf(findKey(d1?.body, K.film)));
        await jobDone(blake);
        const snaps = snapshotsOf(blake);
        check("two snapshots in the developer's inventory, none in the photographer's", snaps.length === 2 && snapshotsOf(alex).length === 0, snaps.map((s) => s.slot));
        for (const s of snaps) {
            const d = decodeSnapshot(s.snap, s.pic);
            check(`snapshot of frame ${d.ok ? d.snap.fr : "?"}: snap.dev = the developer, the header = the photographer`, d.ok === true &&
                d.snap.dev?.by === blake.name && d.snap.dev?.byId === blake.id && d.snap.h.by === alex.name && d.snap.h.byId === alex.id,
                d.ok ? { dev: d.snap.dev, by: d.snap.h.by, byId: d.snap.h.byId } : d);
        }
        check("the emptied film's roll is deleted", !rollInfo(M.ctx.store, f.roll) && storeKeysOf(f.roll).length === 0, storeKeysOf(f.roll));
    } finally {
        scriptedEnd();
        removeTable(pos);
        try { dim.getBlock(chestPos)?.getComponent("minecraft:inventory")?.container?.clearAll(); } catch { /* */ }
        try { dim.setBlockType(chestPos, "minecraft:air"); } catch { /* */ }
    }
}, { nocheats: true });

test("darkroom: a develop job waiting behind another player's job — 'Developing… wait for the snapshots' on the actionbar at once; the table meanwhile shows that line and only [View negatives] (never 'Camera busy'); then the job commits; a sim's cursor reads empty", async () => {
    const sim = spawnSim("fd_wait", Z.x0 + 14, Z.z0 + 18, 0);
    const pos = placeTable(Z.x0 + 14, Z.z0 + 18);
    scriptedStart();
    captureStart();
    try {
        await sleep(10);
        proveCapture(sim);
        check("the inventory cursor of a simulated player reads (minecraft:cursor_inventory) and is empty", carriedCount(sim) === 0);
        exposedFilm(sim, { frames: 1, slot: 0, modes: ["plain"] });
        give(sim, "minecraft:red_dye", 1, 1);
        give(sim, "minecraft:yellow_dye", 1, 2);
        give(sim, "minecraft:blue_dye", 1, 3);
        await sleep(12);
        const until = system.currentTick + 100;
        const blocker = M.ctx.queue.enqueue({ playerId: "e2e-blocker", kind: "develop", data: {}, handlers: { step: () => 0, done: () => system.currentTick >= until } });
        check("a blocker job of another player holds the queue", blocker.ok, blocker);
        await waitFor(() => M.ctx.queue.status().active?.playerId === "e2e-blocker", 20, 1);
        const from = CAPTURE.calls.length;
        await drive(async () => { tapTable(sim, 0, pos); }, [press(K.develop)], 3);
        check("our develop job waits behind it", M.ctx.queue.jobOf(sim.id)?.kind === "develop" && M.ctx.queue.status().active?.playerId === "e2e-blocker", M.ctx.queue.status());
        check("'Developing… wait for the snapshots' on the actionbar at once", actionbarWith(from, sim.name, K.wait).length >= 1,
            captured(from, sim.name, "actionbar").map((x) => JSON.stringify(x.value).slice(0, 80)));
        await sleep(12);
        const r = await drive(async () => { tapTable(sim, 0, pos); }, [], 5);
        const d1 = r.shown.filter((x) => x.player === sim.name)[0];
        check("the table meanwhile: the line and only [View negatives]", hasKey(d1?.body, K.wait) && JSON.stringify(buttonKeys(d1)) === JSON.stringify([K.negatives]),
            { body: d1?.body, buttons: buttonKeys(d1) });
        check("…no 'Camera busy' anywhere", actionbarWith(from, sim.name, K.busy).length === 0);
        await jobDone(sim);
        // (one small old frame may be developed within its job's first slice, before a progress line)
        const ran = { progress: actionbarWith(from, sim.name, K.developing).length, done: actionbarWith(from, sim.name, K.done).length, snaps: snapshotsOf(sim).length };
        check("then the job ran: its progress line or 'Snapshots developed: 1' replaced the hint, one snapshot", ran.progress + ran.done >= 1 && ran.snaps === 1, ran);
    } finally {
        captureEnd();
        scriptedEnd();
        removeTable(pos);
    }
}, { nocheats: true });

test("darkroom: a film still in the camera (v0.2) — a tap with the camera: D1 'Film in the camera ∙ frames: 3'; develop → three snapshots added, the camera keeps its film (n 3, dev [0,1,2]), the records deleted, the roll kept; a second tap → 'Nothing to develop yet'", async () => {
    const sim = spawnSim("fd_cam", Z.x0 + 22, Z.z0 + 18, 0);
    const pos = placeTable(Z.x0 + 22, Z.z0 + 18);
    scriptedStart();
    captureStart();
    try {
        await sleep(10);
        const observed = proveCapture(sim);
        const c = loadedCamera(sim, { shot: 3, slot: 0, select: true });
        give(sim, "minecraft:red_dye", 1, 1);
        give(sim, "minecraft:yellow_dye", 1, 2);
        give(sim, "minecraft:blue_dye", 1, 3);
        const want = expectedPictures(c.roll, [[0, "color"], [1, "color"], [2, "color"]]);
        await sleep(12);
        const r = await drive(async () => { tapTable(sim, 0, pos); }, [press(K.develop)], 5);
        const d1 = r.shown.filter((x) => x.player === sim.name)[0];
        const first = d1?.body?.rawtext?.[0];
        check("D1 for the camera's film: 'Film in the camera ∙ frames: 3 ∙ <name>' and [Develop snapshots: 3]", first?.translate === "filmcam.dark.cam_film" &&
            argsOf(first)[0] === "3" && argsOf(d1?.buttons?.[0]?.text)[0] === "3" && r.left === 0, { first, buttons: buttonKeys(d1) });
        await jobDone(sim);
        const snaps = snapshotsOf(sim);
        check("three colour snapshots of frames 1–3, each the frame's development (P2)", snaps.length === 3 && snaps.every((s) => {
            const d = decodeSnapshot(s.snap, s.pic);
            const exp = d.ok ? want.get(d.snap.fr) : undefined;
            return d.ok === true && d.format === "P2" && !!exp && d.codes.every((v, k) => v === exp[k]);
        }), snaps.map((s) => s.typeId));
        const cam = M.ctx.items.readCam(M.ctx.items.slot(sim, 0));
        check("the camera is still in slot 0 with its film: n 3 (the next frame stays 4), dev [0,1,2], m kept", cam?.id === c.camId && cam?.film?.roll === c.roll &&
            cam.film.n === 3 && JSON.stringify(cam.film.dev) === "[0,1,2]" && cam.film.m === "p1p1p1", cam?.film);
        const roll = rollInfo(M.ctx.store, c.roll);
        check("the developed records are deleted; the roll stays (the camera shoots on), next 3", !!roll && roll.frames.size === 0 && roll.next === 3, roll && { frames: [...roll.frames], next: roll.next });
        check("one colour portion consumed", !counts(sim)["minecraft:red_dye"] && !counts(sim)["minecraft:yellow_dye"] && !counts(sim)["minecraft:blue_dye"], counts(sim));
        // again: nothing left to develop
        await sleep(12);
        const from = CAPTURE.calls.length;
        const r2 = await drive(async () => { tapTable(sim, 0, pos); }, [], 10);
        check("a second tap opens no form", r2.shown.filter((x) => x.player === sim.name).length === 0, r2.shown.map((x) => x.title));
        if (observed) check("…and says 'Nothing to develop yet' on the actionbar", actionbarWith(from, sim.name, "filmcam.dark.nothing").length >= 1, captured(from, sim.name, "actionbar").map((x) => JSON.stringify(x.value).slice(0, 80)));
    } finally {
        captureEnd();
        scriptedEnd();
        removeTable(pos);
    }
}, { nocheats: true });
