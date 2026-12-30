// E2E of a REAL upgrade and the way back: one world, first under the released version, then under this one, back, and
// again (tests/e2e/run-upgrade.sh). Not a part of the suite: run-upgrade.sh gives each version's test build an entry of
// its own (main.js, e2e_harness.js, this file), so this file imports only what BOTH versions export.
//
// Everything is made as play makes it: the camera, the camera menu, the Darkroom Table, taps on Photo Frames, a break.
// Two things a simulated player cannot do are done by the script: items go into and out of a chest whole
// (container.moveItem), and the Russian name is set as an anvil would set it (nameTag).
//   scriptevent filmcam_walk:step make|forward|back|again|lost    one step; its results, then {"done":true,"phase":…}
//   scriptevent filmcam_walk:dump <name>                     every world property, item and Photo Frame, in pieces
//   scriptevent filmcam_walk:bot {"id":…,"op":…,"name":…}    the hook of bot/upgrade_bot.mjs
// A dump is one JSON text cut into FILMCAM_DUMP lines, non-ASCII signs as \uXXXX; upgrade_report.mjs reads them.
import { world, system, Direction } from "@minecraft/server";
import {
    M, out, check, info, waitFor, sleep, dim, cmd, Y, FLOOR_Y, setupWorld, spawnSim, removeSims, makeOperator, runAs, input,
    scriptedStart, scriptedEnd, drive, press, confirmYes, close, hasKey, chats, chatWith, captureStart, captureEnd,
    proveCapture, actionbarWith, CAPTURE, engineErrorCount, engineErrorsSince,
} from "./e2e_harness.js";
import { give } from "./e2e_fixtures.js";
import { collapsePictureText } from "./e2e_picture.js";
import { modeStep } from "./core/viewfinder.js";
import { FRAME_BLOCK, frameKey } from "./core/frames.js";

const NAME = "SimKid";
const TABLE = "filmcam:darkroom_table", CAMERA = "filmcam:camera", FILM = "filmcam:film", EXPOSED = "filmcam:exposed_film";
const K = {
    mode: "filmcam.msg.menu.btn.mode", zoom: "filmcam.msg.menu.btn.zoom", frames: "filmcam.vf.menu_frames", eject: "filmcam.msg.menu.btn.eject",
    change: "filmcam.msg.dark.btn.change", develop: "filmcam.msg.dark.btn.develop", discard: "filmcam.msg.dark.btn.discard",
    next: "filmcam.msg.viewer.btn.next", details: "filmcam.msg.viewer.btn.details", take: "filmcam.msg.viewer.btn.take",
    coords: "filmcam.settings.caption_coords", newer: "filmcam.viewer.newer", damaged: "filmcam.msg.viewer.damaged",
    caption: "filmcam.msg.caption.where", frameDamaged: "filmcam.viewer.frame_damaged", unreadable: "filmcam.msg.frame.unreadable", kept: "filmcam.msg.frame.kept",
};
const AS_SHOT = 0, BW = 1, COLOR = 2;

// ── the place ──────────────────────────────────────────────────────────────────
const STAND = { x: 46, z: 35 }, AT_TABLE = { x: 36, z: 35 }, WALL_Z = 45;
const CHESTS = { shelf: { x: 60, y: Y, z: 58 }, bag: { x: 57, y: Y, z: 58 } }; // bag: what the real client carries
const spot = (k) => {
    const pos = { x: 66 + 2 * k, y: Y, z: WALL_Z - 1 };
    return { k, pos, wall: { ...pos, z: WALL_Z }, key: frameKey({ dim: "minecraft:overworld", ...pos }) };
};
const SPOTS = Array.from({ length: 8 }, (_, k) => spot(k));
/** What lies in which slot of the shelf from one step to the next. */
const SHELF = { half: 0, partCamera: 1, fullFilm: 2, partFilm: 3, snaps: 4, newCamera: 10, newFilm: 11, newSnap: 12, spare: 13, mixedFilm: 14, rewound: 15 };
/** Where the photographer looks, shot by shot: [yaw, pitch]. */
const VIEWS = [[0, 0], [12, 6], [-18, 4], [28, 14], [-30, 20], [6, -8], [180, 8], [120, 4], [-110, 10], [45, 35], [-8, 12], [20, 0]];
const RUSSIAN = "\u041b\u0435\u0442\u043e \u0443 \u0440\u0435\u043a\u0438"; // «Лето у реки»
const NEAR = { x: 0.5, y: 0.5, z: 0.5 };

function buildPlace() {
    const fill = (a, b, id) => cmd(`fill ${a.join(" ")} ${b.join(" ")} ${id}`);
    fill([34, Y, 48], [62, Y + 3, 48], "stone");
    fill([46, Y, 44], [47, Y + 1, 44], "white_wool");
    fill([40, Y, 43], [41, Y + 2, 43], "glass");
    fill([52, Y, 44], [52, Y + 2, 44], "oak_log");
    fill([47, FLOOR_Y, 41], [49, FLOOR_Y, 42], "water");
    for (const [x, z, id] of [[50, 45, "glowstone"], [43, 40, "short_grass"], [44, 42, "poppy"], [51, 40, "dandelion"], [49, 44, "fern"]]) cmd(`setblock ${x} ${Y} ${z} ${id}`);
    for (const [type, x, z] of [["minecraft:sheep", 43.5, 45.5], ["minecraft:cow", 50.5, 45.5], ["minecraft:chicken", 49.5, 38.5]]) {
        dim.spawnEntity(type, { x, y: Y, z }).addEffect("slowness", 72000, { amplifier: 255, showParticles: false });
    }
    fill([64, Y, WALL_Z], [82, Y + 2, WALL_Z], "stone");
    dim.setBlockType({ x: AT_TABLE.x, y: Y, z: AT_TABLE.z + 2 }, TABLE);
    for (const c of Object.values(CHESTS)) dim.setBlockType(c, "minecraft:chest");
}

// ── small helpers ──────────────────────────────────────────────────────────────
const inv = (p) => p.getComponent("minecraft:inventory").container;
const chest = (name) => dim.getBlock(CHESTS[name])?.getComponent("minecraft:inventory")?.container;
const items = () => M.ctx.items;
const camAt = (sim, slot = 0) => items().readCam(items().slot(sim, slot));
const filmAt = (sim, slot = 0) => items().readFilm(items().slot(sim, slot));
const quiet = (timeout = 2400) => waitFor(() => M.ctx.queue.status().size === 0, timeout, 1);
const settle = async () => { await quiet(); await sleep(14); };
const isUp = (sim) => M.ENGINE.viewfinder.isRaised(sim);
const slotsOf = (c, pred) => Array.from({ length: c.size }, (_, i) => i).filter((i) => { const it = c.getItem(i); return !!it && pred(it); });
const isSnapshot = (it) => it.typeId.startsWith("filmcam:snapshot_");
const picAt = (s) => { const b = dim.getBlock(s.pos); return b?.typeId === FRAME_BLOCK ? b.permutation.getState("filmcam:pic") : undefined; };
/** An item's identity: type, name and every dynamic property. */
const propsOf = (it) => Object.fromEntries(it.getDynamicPropertyIds().sort().map((id) => [id, it.getDynamicProperty(id)]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isP3 = (it) => String(it?.getDynamicProperty("filmcam:pic") ?? "").startsWith("P3:");
const frameKeys = (roll) => M.ctx.kv.ids().filter((k) => k.startsWith(`filmcam:fr|${roll}|`));
const storeOf = (roll) => Object.fromEntries(frameKeys(roll).map((k) => [k, M.ctx.kv.get(k)]));
/** Nothing of `before` changed or went, but for the frames named in `but`. */
function kept(before, but = []) {
    const gone = Object.keys(before).filter((k) => M.ctx.kv.get(k) !== before[k] && !but.includes(Number(k.split("|")[2])));
    return { ok: gone.length === 0, gone, of: Object.keys(before).length };
}

function store(sim, slot, name, to) {
    const c = chest(name);
    if (!inv(sim).getItem(slot)) { check(`there is an item in slot ${slot} to put away`, false); return; }
    if (c.getItem(to)) check(`the place ${name} ${to} is free`, false, c.getItem(to).typeId);
    inv(sim).moveItem(slot, to, c);
}
function fetch(sim, name, from, slot = 0) {
    if (inv(sim).getItem(slot)?.typeId === FRAME_BLOCK) inv(sim).setItem(slot, undefined); // a broken frame's item, picked up
    if (!chest(name).getItem(from)) { check(`the item ${name} ${from} is in its chest`, false); return false; }
    chest(name).moveItem(from, slot, inv(sim));
    sim.selectedSlotIndex = slot;
    return true;
}
async function stand(sim, at, yaw = 0, pitch = 0) {
    sim.teleport({ x: at.x + 0.5, y: Y, z: at.z + 0.5 }, { dimension: dim, rotation: { x: pitch, y: yaw } });
    await sleep(14);
}
function supplies(sim) {
    const list = [["minecraft:ink_sac", 32], ["minecraft:red_dye", 32], ["minecraft:yellow_dye", 32], ["minecraft:blue_dye", 32], ["filmcam:night_developer", 16], ["filmcam:ir_developer", 16]];
    list.forEach(([id, n], i) => give(sim, id, n, 27 + i));
}

/** What the darkroom may charge, as it lies in the inventory. */
const dyes = (sim) => slotsOf(inv(sim), (it) => /_dye$|ink_sac$|_developer$/.test(it.typeId)).map((i) => `${inv(sim).getItem(i).typeId} ${inv(sim).getItem(i).amount}`);

// ── what play does ─────────────────────────────────────────────────────────────
/** The harness's drive, waiting for each page as long as it takes to make (the released version's gives all answers 80 ticks). */
function play(start, script, settle = 10) {
    let used = 0;
    const counted = script.map((answer) => (rec) => { used++; return answer(rec); });
    return drive(async () => {
        await start();
        for (let last = used, idle = 0; used < script.length && idle < 120; idle++) { if (used !== last) { last = used; idle = 0; } await sleep(1); }
    }, counted, settle);
}
/** One frame through the real shutter, looking at view `v`; the camera is in slot 0. */
async function shoot(sim, v) {
    const [yaw, pitch] = VIEWS[v % VIEWS.length];
    await stand(sim, STAND, yaw, pitch);
    const n0 = camAt(sim)?.film?.n ?? 0;
    if (!isUp(sim)) {
        sim.useItemInSlot(0);
        await waitFor(() => isUp(sim), 20, 1);
        await sleep(14);
    }
    sim.useItemInSlot(0);
    await sleep(3);
    const film = camAt(sim)?.film;
    await quiet();
    await sleep(14);
    return film ? film.n === n0 + 1 || film.n === 1 : false;
}
async function shootAll(sim, views) {
    let taken = 0;
    for (const v of views) if (await shoot(sim, v)) taken++;
    if (isUp(sim)) { input.jump(sim); await sleep(6); }
    check(`${views.length} frames taken with the real shutter`, taken === views.length, { taken, film: camAt(sim)?.film });
}
/** The camera menu (Sneak + Aim with the lowered camera). */
async function menu(sim, answers) {
    input.sneaking(sim, true);
    await sleep(14);
    const r = await play(async () => { sim.useItemInSlot(0); }, answers);
    input.sneaking(sim, false);
    await sleep(14);
    return r;
}
async function setMode(sim, mode, zoom) {
    const cam = camAt(sim), answers = [];
    for (let m = cam.mode; m !== mode && answers.length < 3; m = modeStep(m, 1)) answers.push(press(K.mode));
    for (let z = cam.zoom; z !== zoom && answers.length < 6; z = z === 1 ? 1.5 : z === 1.5 ? 2 : 1) answers.push(press(K.zoom));
    if (answers.length) await menu(sim, [...answers, close]);
    check(`the camera menu set ${mode} ${zoom}`, camAt(sim)?.mode === mode && camAt(sim)?.zoom === zoom, camAt(sim));
}
/** [Change process or frames]: this choice, these frames of what the page offers. */
const choose = (choice, want) => (rec) => (rec.kind !== "modal" ? undefined
    : { canceled: false, formValues: [choice, ...rec.fields.slice(1).map((f) => want.includes(Number(f.label.with?.rawtext?.[0]?.text) - 1))] });
/** Develops frames of the film or camera in slot 0 at the real table; returns the slots of the new snapshots. */
async function develop(sim, choice, want) {
    await stand(sim, AT_TABLE);
    const had = slotsOf(inv(sim), isSnapshot);
    const r = await play(async () => { sim.useItemInSlotOnBlock(0, { x: AT_TABLE.x, y: Y, z: AT_TABLE.z + 2 }, Direction.North, { x: 0.5, y: 0.5, z: 0 }); },
        [press(K.change), choose(choice, want), press(K.develop)], 5);
    await settle();
    if (r.left || r.errors.length) check("the table answered every press", false, { left: r.left, errors: r.errors, last: r.shown.at(-1)?.body });
    return slotsOf(inv(sim), isSnapshot).filter((i) => !had.includes(i));
}
const pictures = (body) => (typeof body === "string" ? collapsePictureText(body) : body);
/** Opens what lies in slot 0 (a snapshot, an exposed film) and logs its pages for the report. */
async function look(sim, name, pages = 1) {
    sim.selectedSlotIndex = 0;
    await sleep(14);
    const r = await play(async () => { sim.useItemInSlot(0); }, [...Array.from({ length: pages - 1 }, () => press(K.next)), close]);
    return logPages(r, name);
}
function logPages(r, name) {
    const shown = r.shown.filter((x) => x.player === NAME);
    shown.forEach((f, i) => out({ page: name, i, title: f.title, body: pictures(f.body) }));
    if (r.errors.length) check(`${name}: no form error`, false, r.errors);
    return shown;
}
/** What a version shows of a newer one's picture: damaged, keep it, and the caption. */
const unreadablePage = (f, key) => hasKey(f?.body, key) && hasKey(f?.body, K.newer) && hasKey(f?.body, K.caption);
/** A tap with what lies in slot 0; a simulated player cannot tap with an empty hand (no event), so it holds a stick then. */
async function tapFrame(sim, s, answers = [close]) {
    await stand(sim, { x: s.pos.x, z: s.pos.z - 2 });
    const empty = !inv(sim).getItem(0);
    if (empty) give(sim, "minecraft:stick", 1, 0);
    sim.selectedSlotIndex = 0;
    const from = CAPTURE.calls.length, c0 = chats.length;
    const r = await play(async () => { sim.useItemInSlotOnBlock(0, s.pos, Direction.North, NEAR); }, answers, 14);
    if (empty) inv(sim).setItem(0, undefined);
    return { ...r, shown: r.shown.filter((x) => x.player === NAME), said: (key) => actionbarWith(from, NAME, key).length > 0 || chatWith(c0, NAME, key).length > 0 };
}
async function placeFrame(sim, s) {
    await stand(sim, { x: s.pos.x, z: s.pos.z - 2 });
    give(sim, FRAME_BLOCK, 1, 1);
    sim.selectedSlotIndex = 1;
    await sleep(3);
    sim.useItemInSlotOnBlock(1, s.wall, Direction.North, { x: 0.5, y: 0.5, z: 0 });
    await waitFor(() => picAt(s) !== undefined, 20, 1);
    await sleep(14);
    inv(sim).setItem(1, undefined);
    sim.selectedSlotIndex = 0;
    return dim.getBlock(s.pos)?.permutation.getState("minecraft:block_face") === "north";
}
/** Hangs the snapshot of slot 0 with a real tap. */
async function hang(sim, s) {
    const it = inv(sim).getItem(0), pic = it?.getDynamicProperty("filmcam:pic");
    await tapFrame(sim, s);
    await sleep(4);
    return !!pic && String(M.ctx.kv.get(s.key) ?? "").includes(JSON.stringify(pic).slice(1, -1)) && picAt(s) > 0 && !inv(sim).getItem(0);
}
async function breakFrame(sim, s) {
    const from = CAPTURE.calls.length;
    sim.teleport({ x: s.pos.x + 0.5, y: Y, z: s.pos.z - 2.5 });
    await sleep(14);
    sim.breakBlock(s.pos);
    await waitFor(() => dim.getBlock(s.pos)?.typeId === "minecraft:air", 80, 2);
    try { sim.stopBreakingBlock(); } catch { /* done */ }
    await sleep(6);
    return { gone: dim.getBlock(s.pos)?.typeId === "minecraft:air", said: (key) => actionbarWith(from, NAME, key).length > 0 };
}
const drops = (s, r = 3) => dim.getEntities({ type: "minecraft:item", location: { x: s.pos.x + 0.5, y: Y, z: s.pos.z }, maxDistance: r });

// ── the steps ──────────────────────────────────────────────────────────────────
const STEPS = {
    /** The released version: a world as its players leave it. */
    async make() {
        buildPlace();
        cmd("time set 4000");
        const sim = await kid();
        const r = await play(async () => { M.ENGINE.book.openChapter(sim, "settings"); }, [press(K.coords), close]);
        check("the handbook's settings page turned the coordinates on", r.left === 0 && M.ctx.settings.get().captionCoords === true, M.ctx.settings.get());

        let placed = 0;
        for (const s of SPOTS) if (await placeFrame(sim, s)) placed++;
        check("eight Photo Frames placed by hand", placed === 8, placed);

        give(sim, CAMERA, 1, 0);
        give(sim, FILM, 1, 8);
        await setMode(sim, "plain", 1);
        await shootAll(sim, [0, 1]);
        await setMode(sim, "night", 1.5);
        await shootAll(sim, [2, 3]);
        await setMode(sim, "thermal", 2);
        await shootAll(sim, [4]);
        check("a camera with a roll half shot: 5/12", camAt(sim)?.film?.n === 5, camAt(sim));
        store(sim, 0, "shelf", SHELF.half);

        give(sim, CAMERA, 1, 0);
        give(sim, FILM, 1, 8);
        for (const [mode, zoom, views] of [["plain", 1, [5, 6]], ["night", 1, [7, 8]], ["thermal", 1, [9, 10]]]) { await setMode(sim, mode, zoom); await shootAll(sim, views); }
        dump("make.shot1", true);
        let got = [...await develop(sim, BW, [0]), ...await develop(sim, COLOR, [1]), ...await develop(sim, AS_SHOT, [2, 4])];
        check("four snapshots developed in the camera, one of each process", got.length === 4 && same(camAt(sim)?.film?.dev, [0, 1, 2, 4]), { got, film: camAt(sim)?.film });
        got.forEach((slot, i) => store(sim, slot, "bag", i));
        store(sim, 0, "shelf", SHELF.partCamera);

        give(sim, CAMERA, 1, 0);
        for (const to of ["fullFilm", "partFilm"]) {
            give(sim, FILM, 1, 8);
            for (const [mode, views] of [["plain", [0, 1, 2, 3]], ["night", [4, 5, 6, 7]], ["thermal", [8, 9, 10, 11]]]) { await setMode(sim, mode, 1); await shootAll(sim, views); }
            const slot = await waitFor(() => slotsOf(inv(sim), (it) => it.typeId === EXPOSED)[0], 200, 2);
            check(`the full roll came out as an Exposed Film (${to})`, slot !== undefined && filmAt(sim, slot)?.fr.length === 12 && camAt(sim)?.film === null, { slot, cam: camAt(sim) });
            store(sim, slot, "shelf", SHELF[to]);
        }
        dump("make.shot2", true);
        inv(sim).setItem(0, undefined);
        fetch(sim, "shelf", SHELF.partFilm);
        got = [...await develop(sim, BW, [0, 1]), ...await develop(sim, COLOR, [2, 3]), ...await develop(sim, AS_SHOT, [4, 5, 8, 9])];
        check("eight snapshots of the third film, four frames left on it", got.length === 8 && same(filmAt(sim)?.fr, [6, 7, 10, 11]), { got, fr: filmAt(sim)?.fr });
        store(sim, 0, "shelf", SHELF.partFilm);

        // one of each process on the wall (the black & white one named in Russian), one of each on the shelf
        for (const [k, i] of [[0, 2], [1, 0], [2, 4], [3, 6]]) {
            inv(sim).moveItem(got[i], 0, inv(sim));
            if (k === 1) items().slot(sim, 0).nameTag = RUSSIAN;
            check(`frame ${k}: the snapshot hangs`, await hang(sim, SPOTS[k]), picAt(SPOTS[k]));
        }
        [1, 3, 5, 7].forEach((i, n) => store(sim, got[i], "shelf", SHELF.snaps + n));
        // the camera and the film the real client starts with
        give(sim, CAMERA, 1, 0);
        store(sim, 0, "bag", 4);
        give(sim, FILM, 2, 0);
        store(sim, 0, "bag", 5);
    },

    /** This version over that world. */
    async forward() {
        const sim = await kid();
        check("the changed setting is still there", M.ctx.settings.get().captionCoords === true, M.ctx.settings.get());
        fetch(sim, "shelf", SHELF.half);
        const c0 = camAt(sim), old = storeOf(c0.film.roll);
        await setMode(sim, "plain", 1);
        await shootAll(sim, [0, 3, 6]);
        const c1 = camAt(sim);
        check("the half-shot roll goes on: 8/12 of the same roll, its five codes kept", c1?.film?.roll === c0.film.roll && c1.film.n === 8 && c1.film.m.startsWith(c0.film.m), c1);
        check("the five old frames beside the new ones are untouched", kept(old).ok && Object.keys(old).length === 5 && frameKeys(c0.film.roll).length === 8, kept(old));
        const r = await menu(sim, [press(K.frames), ...Array.from({ length: 7 }, () => press(K.next)), close]);
        check("[View frames] shows eight negatives", logPages({ ...r, shown: r.shown.slice(1) }, "camera.forward").length === 8, r.shown.length);
        dump("forward.shot1", true);
        const got = await develop(sim, AS_SHOT, [0, 2, 4, 5]);
        check("old frames and a new one developed from the camera; the camera marks them", got.length === 4 && same(camAt(sim)?.film?.dev, [0, 2, 4, 5]), { got, film: camAt(sim)?.film });
        store(sim, 0, "shelf", SHELF.half);
        const mine = got.filter((i) => isP3(inv(sim).getItem(i)));
        check("one of the four is a picture of this version", mine.length === 1, got.map((i) => String(inv(sim).getItem(i)?.getDynamicProperty("filmcam:pic")).slice(0, 3)));
        got.filter((i) => !mine.includes(i)).forEach((slot, n) => store(sim, slot, "shelf", SHELF.spare + 3 + n));

        fetch(sim, "shelf", SHELF.fullFilm);
        await look(sim, "fullFilm.forward", 12);
        const each = [...await develop(sim, BW, [0, 4]), ...await develop(sim, COLOR, [1, 5]), ...await develop(sim, 3, [2, 6]), ...await develop(sim, 4, [3, 8])];
        check("eight frames of the old film developed, two in each process", each.length === 8 && same(filmAt(sim)?.fr, [7, 9, 10, 11]), { each, fr: filmAt(sim)?.fr });
        store(sim, 0, "shelf", SHELF.fullFilm);
        each.forEach((slot, n) => store(sim, slot, "shelf", SHELF.spare + 6 + n));

        for (let n = 0; n < 4; n++) {
            fetch(sim, "shelf", SHELF.snaps + n);
            const [page] = await look(sim, `snaps.${n}.forward`);
            check(`an old snapshot of the shelf opens (${n})`, !!page && !hasKey(page.body, K.damaged));
            store(sim, 0, "shelf", SHELF.snaps + n);
        }
        for (const s of SPOTS.slice(0, 4)) {
            const t = await tapFrame(sim, s);
            t.shown.forEach((f, i) => out({ page: `frame.${s.k}.forward`, i, title: f.title, body: pictures(f.body) }));
            check(`an old hung frame opens (${s.k})`, t.shown.length === 1 && !hasKey(t.shown[0].body, K.damaged));
        }

        // films of this version alone: one in a camera, one taken out of it
        give(sim, CAMERA, 1, 0);
        give(sim, FILM, 1, 8);
        await setMode(sim, "plain", 1);
        await shootAll(sim, [0, 1, 2, 3, 9, 10]);
        await menu(sim, [press(K.eject), confirmYes]);
        const slot = await waitFor(() => slotsOf(inv(sim), (it) => it.typeId === EXPOSED)[0], 100, 2);
        check("a film of this version taken out of the camera, six frames", filmAt(sim, slot ?? 0)?.fr.length === 6, slot);
        give(sim, FILM, 1, 8);
        await shootAll(sim, [4, 5]);
        store(sim, 0, "shelf", SHELF.newCamera);
        inv(sim).moveItem(slot, 0, inv(sim));
        dump("forward.shot2", true);
        const fresh = await develop(sim, AS_SHOT, [0, 1, 2, 3]);
        check("four snapshots of this version, two frames left on the film", fresh.length === 4 && fresh.every((i) => isP3(inv(sim).getItem(i))) && same(filmAt(sim)?.fr, [4, 5]), filmAt(sim)?.fr);
        store(sim, 0, "shelf", SHELF.newFilm);
        for (const [k, from] of [[4, mine[0]], [5, fresh[0]], [6, fresh[1]]]) {
            inv(sim).moveItem(from, 0, inv(sim));
            check(`a new snapshot hangs on an old frame (${k})`, await hang(sim, SPOTS[k]), picAt(SPOTS[k]));
            const t = await tapFrame(sim, SPOTS[k]);
            t.shown.forEach((f, i) => out({ page: `frame.${k}.forward`, i, title: f.title, body: pictures(f.body) }));
            check(`…and opens (${k})`, t.shown.length === 1 && !hasKey(t.shown[0].body, K.damaged));
        }
        store(sim, fresh[2], "shelf", SHELF.newSnap);
        store(sim, fresh[3], "bag", 6); // for the real client's inventory
    },

    /** The released version again, over a world that holds this version's films and snapshots. */
    async back() {
        const sim = await kid();
        check("the setting is still there", M.ctx.settings.get().captionCoords === true, M.ctx.settings.get());
        const raws = Object.fromEntries(SPOTS.map((s) => [s.key, M.ctx.kv.get(s.key)]));

        // its own things work as before
        fetch(sim, "shelf", SHELF.snaps + 1);
        check("its own snapshot opens", (await look(sim, "snaps.1.back")).length === 1);
        const own = propsOf(inv(sim).getItem(0));
        let t = await tapFrame(sim, SPOTS[4]);
        check("a tap with a snapshot on a frame that holds a newer one: 'needs a newer version', nothing hung over it, the snapshot stays in the hand",
            t.said(K.unreadable) && M.ctx.kv.get(SPOTS[4].key) === raws[SPOTS[4].key] && same(propsOf(inv(sim).getItem(0)), own), { shown: t.shown.length, unreadable: t.said(K.unreadable) });
        store(sim, 0, "shelf", SHELF.snaps + 1);
        const f2 = SPOTS[2];
        const r2 = await tapFrame(sim, f2, [press(K.take)]);
        logPages(r2, "frame.2.back");
        const down = slotsOf(inv(sim), isSnapshot)[0];
        check("its own hung snapshot opens and is taken down", r2.left === 0 && down !== undefined && M.ctx.kv.get(f2.key) === undefined, { left: r2.left, down });
        if (down !== undefined && down !== 0) inv(sim).moveItem(down, 0, inv(sim));
        check("…and hung again", await hang(sim, f2), picAt(f2));

        // a snapshot of this version
        fetch(sim, "shelf", SHELF.newSnap);
        const snap = propsOf(inv(sim).getItem(0));
        const [page] = await look(sim, "newSnap.back");
        check("a newer snapshot: 'damaged' and 'a newer version may show it: keep it'", unreadablePage(page, K.damaged), page?.body);
        t = await tapFrame(sim, SPOTS[7]);
        check("…is not hung on an empty frame, it stays in the hand, whole", M.ctx.kv.get(SPOTS[7].key) === undefined && picAt(SPOTS[7]) === 0 && same(propsOf(inv(sim).getItem(0)), snap) && t.said(K.damaged), t.said(K.damaged));
        store(sim, 0, "shelf", SHELF.newSnap);

        // Photo Frames with a snapshot of this version: looked at, broken, broken and placed again
        t = await tapFrame(sim, SPOTS[4]);
        check("a frame with a newer snapshot, no snapshot in the hand: 'needs a newer version', no page", t.said(K.unreadable) && t.shown.length === 0, t.shown.length);
        for (const k of [5, 6]) {
            const b = await breakFrame(sim, SPOTS[k]);
            check(`such a frame broken (${k}): the breaker reads that the snapshot stays, its record is whole, no snapshot drops`, b.gone && b.said(K.kept) && M.ctx.kv.get(SPOTS[k].key) === raws[SPOTS[k].key] &&
                !drops(SPOTS[k]).some((e) => isSnapshot(e.getComponent("minecraft:item").itemStack)), { gone: b.gone, said: b.said(K.kept) });
        }
        check("a frame placed there again", await placeFrame(sim, SPOTS[5]), picAt(SPOTS[5]));
        fetch(sim, "shelf", SHELF.snaps + 1);
        t = await tapFrame(sim, SPOTS[5]);
        check("…refuses another snapshot: 'needs a newer version'", t.said(K.unreadable) && same(propsOf(inv(sim).getItem(0)), own), t.said(K.unreadable));
        store(sim, 0, "shelf", SHELF.snaps + 1);
        await sleep(100);
        check("two polls later the three records are whole", [4, 5, 6].every((k) => M.ctx.kv.get(SPOTS[k].key) === raws[SPOTS[k].key]));
        const from = chats.length;
        const list = await play(async () => { runAs(sim, "filmcam:frames"); }, [close], 20);
        info("the frames list", [...list.shown.map((f) => f.body), ...chats.slice(from).map((c) => c.message)]);

        // the film of both versions, in the camera that started it
        fetch(sim, "shelf", SHELF.half);
        const c0 = camAt(sim), roll = c0.film.roll, mixed = storeOf(roll);
        const r = await menu(sim, [press(K.frames), ...Array.from({ length: 7 }, () => press(K.next)), close]);
        const pages = logPages({ ...r, shown: r.shown.slice(1) }, "camera.back");
        check("[View frames]: the newer frames read 'damaged … keep it', eight pages", pages.length === 8 && [6, 7].every((i) => unreadablePage(pages[i], K.frameDamaged)), pages.length);
        await shootAll(sim, [11]);
        const c1 = camAt(sim);
        check("it shoots on: 9/12, the developed marks kept", c1?.film?.n === 9 && same(c1.film.dev, c0.film.dev) && kept(mixed).ok, c1);
        const got = await develop(sim, AS_SHOT, [1, 3, 6, 7]);
        check("the table develops the old frames among them and leaves the newer ones", got.length === 2 && same(camAt(sim)?.film?.dev, [0, 1, 2, 3, 4, 5]) && kept(mixed, [1, 3]).ok, { got, film: camAt(sim)?.film, kept: kept(mixed, [1, 3]) });
        got.forEach((s, n) => store(sim, s, "bag", 10 + n));
        await menu(sim, [press(K.eject), confirmYes]);
        let slot = await waitFor(() => slotsOf(inv(sim), (it) => it.typeId === EXPOSED)[0], 100, 2);
        check("the film taken out of the camera still lists the newer frames", same(filmAt(sim, slot ?? 0)?.fr, [6, 7, 8]) && kept(mixed, [1, 3]).ok, { slot, film: slot === undefined ? null : filmAt(sim, slot) });
        inv(sim).setItem(0, undefined);
        if (slot !== undefined) store(sim, slot, "shelf", SHELF.mixedFilm);

        // a film of this version alone: looked at, at the table, thrown away?
        fetch(sim, "shelf", SHELF.newFilm);
        const film = propsOf(inv(sim).getItem(0)), newRoll = filmAt(sim).roll, all = storeOf(newRoll);
        // twice: before this version has tried to read a frame of it, and after
        const table = async () => {
            await stand(sim, AT_TABLE);
            const r = await play(async () => { sim.useItemInSlotOnBlock(0, { x: AT_TABLE.x, y: Y, z: AT_TABLE.z + 2 }, Direction.North, { x: 0.5, y: 0.5, z: 0 }); }, [press(K.develop)], 20);
            await settle();
            return r.shown.filter((f) => f.player === NAME);
        };
        const stock = dyes(sim);
        const shown = await table();
        const neg = await look(sim, "newFilm.back", 2);
        check("a newer film's negatives: 'damaged … keep it' on each page", neg.length === 2 && neg.every((f) => unreadablePage(f, K.frameDamaged)), neg.map((f) => f.body));
        shown.push(...await table());
        info("the table with a newer film", shown.map((f) => ({ body: f.body, buttons: f.buttons?.map((b) => b.text?.translate) })));
        check("the table offers no [Discard the film]; the film and its frames are whole, no dye is taken", stock.length > 0 && same(dyes(sim), stock) && shown.length > 1 && !shown.some((f) => f.buttons?.some((b) => hasKey(b.text, K.discard))) &&
            same(propsOf(inv(sim).getItem(0)), film) && kept(all).ok, { pages: shown.length, kept: kept(all), stock, dyes: dyes(sim) });
        store(sim, 0, "shelf", SHELF.newFilm);

        // a camera whose film holds only frames of this version: shot on, then rewound
        fetch(sim, "shelf", SHELF.newCamera);
        const camRoll = camAt(sim).film.roll, two = storeOf(camRoll);
        await shootAll(sim, [6]);
        await menu(sim, [press(K.eject), confirmYes]);
        slot = await waitFor(() => slotsOf(inv(sim), (it) => it.typeId === EXPOSED)[0], 100, 2);
        check("a camera with a newer film shoots on and gives the film out whole", same(filmAt(sim, slot ?? 0)?.fr, [0, 1, 2]) && kept(two).ok && Object.keys(two).length === 2, { slot, kept: kept(two) });
        inv(sim).setItem(0, undefined);
        if (slot !== undefined) store(sim, slot, "shelf", SHELF.rewound);
    },

    /** This version once more: what the other left alone reads and develops as before. */
    async again() {
        // the snapshot of the frame that was broken and not placed again: while nobody is near, then with a player at the wall
        const lost = SPOTS[6];
        await sleep(200);
        const waits = M.ctx.kv.get(lost.key) !== undefined;
        check("the snapshot of a frame broken under the older version waits in its record while nobody is near", waits, { record: waits, onGround: drops(lost, 6).map((e) => e.getComponent("minecraft:item").itemStack).filter(isP3).length });
        const sim = await kid();
        await stand(sim, { x: lost.pos.x, z: lost.pos.z - 4 });
        await sleep(200);
        const found = [...drops(lost, 6).map((e) => e.getComponent("minecraft:item").itemStack), ...slotsOf(inv(sim), isSnapshot).map((i) => inv(sim).getItem(i))].filter(isP3);
        info("the snapshot of a frame broken under the older version", { recordAtStart: waits, recordNow: M.ctx.kv.get(lost.key) !== undefined, found: found.length, onGround: drops(lost, 6).length });
        check("the snapshot of a frame broken under the older version goes to the player who comes: in the inventory, once, its record gone", found.length === 1 && slotsOf(inv(sim), isSnapshot).length === 1 && M.ctx.kv.get(lost.key) === undefined,
            { found: found.length, carried: slotsOf(inv(sim), isSnapshot).length });
        for (const i of slotsOf(inv(sim), isSnapshot)) store(sim, i, "bag", 20);
        const re = await tapFrame(sim, SPOTS[5]);
        re.shown.forEach((f, i) => out({ page: "frame.5.again", i, title: f.title, body: pictures(f.body) }));
        check("the frame placed there again shows its snapshot", re.shown.length === 1 && !hasKey(re.shown[0].body, K.damaged) && picAt(SPOTS[5]) > 0, picAt(SPOTS[5]));
        const f4 = await tapFrame(sim, SPOTS[4]);
        f4.shown.forEach((f, i) => out({ page: "frame.4.again", i, title: f.title, body: pictures(f.body) }));
        check("the frame nobody broke shows its snapshot", f4.shown.length === 1 && !hasKey(f4.shown[0].body, K.damaged));
        fetch(sim, "shelf", SHELF.newSnap);
        const [page] = await look(sim, "newSnap.again");
        check("the newer snapshot of the shelf opens", !!page && !hasKey(page.body, K.damaged));
        check("…and hangs", await hang(sim, SPOTS[7]), picAt(SPOTS[7]));
        for (const [name, frames] of [["mixedFilm", [6, 7, 8]], ["newFilm", [4, 5]], ["rewound", [0, 1, 2]], ["fullFilm", [7, 9, 10, 11]], ["partFilm", [6, 7, 10, 11]]]) {
            if (!fetch(sim, "shelf", SHELF[name])) continue;
            // the pages of an exposed film: the frames developed in the camera ('Developed', no picture) and those still to develop
            const pages = await look(sim, `${name}.again`, frames.length + (filmAt(sim).dev?.length ?? 0));
            check(`${name}: a negative of every frame still to develop`, pages.filter((f) => String(pictures(f.body)).startsWith("[picture tc ")).length === frames.length, pages.map((f) => pictures(f.body)));
            const got = await develop(sim, AS_SHOT, frames);
            check(`${name}: every frame develops, the emptied film is gone`, got.length === frames.length || (got.length === frames.length - 1 && isSnapshot(inv(sim).getItem(0) ?? { typeId: "" })), { got, left: inv(sim).getItem(0)?.typeId });
            for (const i of slotsOf(inv(sim), isSnapshot)) {
                const to = Array.from({ length: 27 }, (_, n) => n).find((n) => !chest("bag").getItem(n));
                if (to === undefined) dim.spawnItem(inv(sim).getItem(i), { x: 58.5, y: Y, z: 56.5 }); else store(sim, i, "bag", to);
            }
            inv(sim).setItem(0, undefined);
        }
        fetch(sim, "shelf", SHELF.partCamera);
        await shootAll(sim, [1]);
        check("the camera partly developed under the older version shoots on", camAt(sim)?.film?.n === 7 && same(camAt(sim).film.dev, [0, 1, 2, 4]), camAt(sim)?.film);
        store(sim, 0, "shelf", SHELF.partCamera);
    },

    /** Not one of the four: `again` with nobody near the frame that was broken under the older version, for five minutes. */
    async lost() {
        const there = () => ({ record: M.ctx.kv.get(SPOTS[6].key) !== undefined, onGround: drops(SPOTS[6], 6).filter((e) => isP3(e.getComponent("minecraft:item").itemStack)).length });
        await sleep(200);
        info("ten seconds after the load", there());
        await sleep(6100);
        const t = there();
        check("the snapshot of a frame broken under the older version waits in its record for five minutes with nobody near", t.record && t.onGround === 0, t);
    },
};

/** The photographer of every step: an operator with the ingredients. */
async function kid() {
    const sim = spawnSim(NAME, STAND.x, STAND.z);
    makeOperator(sim);
    supplies(sim);
    await sleep(20);
    if (!proveCapture(sim)) info("the action bar is not captured on this server");
    return sim;
}

async function run(step) {
    const e0 = engineErrorCount();
    let fails = 0;
    const bad = (e) => { fails++; check("no exception", false, `${e}\n${e?.stack ?? ""}`); };
    try {
        await setupWorld();
        dump(`${step}.start`);
        await sleep(60);
        scriptedStart();
        captureStart();
        await STEPS[step]();
        await settle();
    } catch (e) { bad(e); }
    captureEnd();
    scriptedEnd();
    M.inject.clear();
    removeSims();
    await sleep(10);
    check("the add-on reported no errors (ctx.error)", engineErrorCount() === e0, engineErrorsSince(e0));
    out({ done: true, phase: step, version: M.VERSION, exceptions: fails });
}

// ── dumps ──────────────────────────────────────────────────────────────────────
const itemOf = (it) => ({ typeId: it.typeId, amount: it.amount, nameTag: it.nameTag, lore: it.getRawLore ? it.getRawLore() : it.getLore(), props: propsOf(it) });
const contents = (c) => Object.fromEntries(slotsOf(c, () => true).map((i) => [i, itemOf(c.getItem(i))]));
/** @param {string} name @param {boolean} [records] the world properties alone (before a development deletes frames) */
function dump(name, records = false) {
    const d = { name, version: M.VERSION, world: {}, chests: {}, players: {}, frames: {}, ground: [] };
    if (!records) for (const p of world.getAllPlayers()) {
        d.players[p.name] = { props: Object.fromEntries(p.getDynamicPropertyIds().sort().map((id) => [id, p.getDynamicProperty(id)])), items: contents(inv(p)) };
    }
    if (!name.endsWith(".bot")) {
        for (const id of world.getDynamicPropertyIds().sort()) d.world[id] = world.getDynamicProperty(id);
    }
    if (!name.endsWith(".bot") && !records) {
        for (const k of Object.keys(CHESTS)) d.chests[k] = chest(k) ? contents(chest(k)) : {};
        for (const s of SPOTS) { const b = dim.getBlock(s.pos); d.frames[s.k] = { key: s.key, typeId: b?.typeId, states: b?.permutation.getAllStates() }; }
        d.ground = dim.getEntities({ type: "minecraft:item" }).map((e) => itemOf(e.getComponent("minecraft:item").itemStack)).filter((i) => i.typeId.startsWith("filmcam:"));
    }
    const text = JSON.stringify(d).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
    const n = Math.ceil(text.length / 6000);
    for (let i = 0; i < n; i++) console.warn(`FILMCAM_DUMP ${name} ${i + 1}/${n} |${text.slice(6000 * i, 6000 * (i + 1))}|`);
    console.warn(`FILMCAM_WALK ${JSON.stringify({ dumped: name, signs: text.length })}`);
}

// ── the real client's hook (bot/upgrade_bot.mjs) ─────────────────────────────────
async function bot(req) {
    const p = world.getPlayers({ name: req.name })[0];
    if (!p) return { error: `no player ${req.name}` };
    if (req.op === "place") {
        p.teleport({ x: STAND.x + 0.5, y: Y, z: STAND.z + 0.5 }, { dimension: dim, rotation: { x: 0, y: 0 } });
        await sleep(20);
    } else if (req.op === "bag") {
        for (const i of slotsOf(chest("bag"), () => true)) if (i < 9) chest("bag").moveItem(i, i, inv(p));
        await sleep(10);
    } else if (req.op === "lower") {
        M.inject.button(p, "jump");
        await sleep(6);
        M.inject.clear();
    } else if (req.op === "wait") await settle();
    const film = camAt(p, 4)?.film;
    return { up: isUp(p), film: film && { roll: film.roll, n: film.n }, items: Object.fromEntries(slotsOf(inv(p), () => true).map((i) => [i, inv(p).getItem(i).typeId])) };
}

system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id === "filmcam_walk:step") run(ev.message.trim());
    else if (ev.id === "filmcam_walk:dump") { setDim(); dump(ev.message.trim()); } else if (ev.id === "filmcam_walk:bot") {
        const req = JSON.parse(ev.message);
        bot(req).catch((e) => ({ error: String(e) })).then((r) => console.warn("FILMCAM_BOT " + JSON.stringify({ id: req.id, ...r })));
    }
});
/** The harness sets `dim` in setupWorld; a dump always follows a step of the same server start. */
function setDim() {
    if (!dim) throw new Error("a dump before any step");
}
