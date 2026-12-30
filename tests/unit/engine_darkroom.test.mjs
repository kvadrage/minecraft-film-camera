// engine/darkroom_pages.js + darkroom_job.js + darkroom_flow.js — the Darkroom Table (spec §8, §11), driven through
// a fake ctx (a fake inventory with the ctx.items semantics, the real core film store over a memory KV, a fake work
// queue that runs a job's handlers on demand) and fake forms.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { d1Body, d1Buttons, processLines, needList, alternatives, changePage, chooserPage, zoomLabel, KEYS } from "../../src/behavior_pack/scripts/engine/darkroom_pages.js";
import {
    developData, developStep, developDone, developPercent, commitDevelop, developHandlers, readInventory, createDamageLog, KEY_DAMAGED,
    REFUSE_SOUND, DAMAGE_LOG_MAX, developProgress, KEY_DEVELOPING, KEY_DEVELOPING_PAUSED, DRAW_STEPS, STORE_STEPS,
} from "../../src/behavior_pack/scripts/engine/darkroom_job.js";
import { createDarkroom, KEY_BUSY, KEY_DISCARDED, KEY_WAIT, KEY_NOTHING, WAIT_HOLD_TICKS, DEVELOP_PER_PLAYER } from "../../src/behavior_pack/scripts/engine/darkroom_flow.js";
import { ENGINE, implement, setStubLogger } from "../../src/behavior_pack/scripts/engine/registry.js";
import { memoryKV, loadStore, newRollId, commitStoreFrame, FILM_CAP, deleteFrames, rollInfo, hasFrame, frameKey } from "../../src/behavior_pack/scripts/core/film_store.js";
import { encodeStoreFrame, encodeFilmRecord, decodeSnapshot, P3_ROOM, SNAPSHOT_IDS, utf8Bytes } from "../../src/behavior_pack/scripts/core/codec.js";
import { develop } from "../../src/behavior_pack/scripts/core/develop.js";
import { planDarkroom, MSG as DARK_MSG, DONE_SOUND } from "../../src/behavior_pack/scripts/core/darkroom.js";
import { packPixel, hazeWord, depthCode, SKY_WORD, KIND_BLOCK, FACE_UP, FACE_NS, HEAT_ORGANIC, HEAT_AMBIENT, FLAG_FOLIAGE } from "../../src/behavior_pack/scripts/core/pixel.js";
import {
    parseFilmData, serializeFilm, filmLore, FILM_DP, SNAP_DP, PIC_DP, CAM_DP, ITEM_EXPOSED, ITEM_CAMERA, snapLore,
    parseCam, serializeCam, camLore, checkSnapshotItem,
} from "../../src/behavior_pack/scripts/core/item_data.js";
import { zoomCode } from "../../src/behavior_pack/scripts/core/zoom.js";
import { checkKeyArgs, checkForm, assertLangArgs } from "./lang_args.mjs";
import { settingOf } from "../../src/behavior_pack/scripts/core/photo/settings.js";
import { developSteps } from "../../src/behavior_pack/scripts/core/photo/draw.js";
import { packSteps, openPictureSteps } from "../../src/behavior_pack/scripts/core/photo/picture_text.js";
import { createQueueEngine } from "../../src/behavior_pack/scripts/engine/queue_engine.js";
import { DEVELOP_PATIENCE_TICKS } from "../../src/behavior_pack/scripts/core/queue.js";
import { createActionbar, postMessage, setProgress, render as renderActionbar, MESSAGE_HOLD_TICKS } from "../../src/behavior_pack/scripts/core/actionbar.js";
import { tr } from "../../src/behavior_pack/scripts/text.js";
import { ACTIONBAR_MAX, lineWidth, renderLine } from "./actionbar_width.mjs";

afterEach(assertLangArgs); // every engine-built {translate} has its %s count of arguments (lang_args.mjs, review R8)

setStubLogger(() => {});

// ── a fake world (the same semantics as ctx.items) ─────────────────────────────
const W = 80, H = 60;
const LETTER = { plain: "p", night: "n", thermal: "t" };
const NAMES = {
    "minecraft:ink_sac": "item.dye.black.name", "minecraft:black_dye": "item.dye.black_new.name", "minecraft:red_dye": "item.dye.red.name",
    "minecraft:yellow_dye": "item.dye.yellow.name", "minecraft:blue_dye": "item.dye.blue_new.name", "minecraft:lapis_lazuli": "item.dye.blue.name",
    "filmcam:night_developer": "NightDeveloper", "filmcam:ir_developer": "InfraredDeveloper",
};
const nameOf = (id) => NAMES[id] ?? id;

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
        by: o.by ?? "Alex", byId: o.byId ?? "-7", at: 1, tick: 77, reach: 96, top: [["tile.grass.name", 2400]], mobs: [], who: [], ms: 1200, av: "0.1.1",
    };
}

function fakeWorld() {
    const store = loadStore(memoryKV(), 0).store;
    const t = { now: 5000 };
    const sessions = new Map(), players = new Map();
    const errors = [], msgs = [], chats = [], sounds = [], queued = [];
    /** the queue's jobs not run yet, and the active one (another player's when blockQueue() was called) */
    const pending = [];
    let active = null;
    /** capture jobs still in the queue (frames being exposed): the queue runs them before every develop job */
    const captures = [];
    let queueOk = true;
    let seed = 12345;
    const rng = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const slotOf = (p, i) => {
        if (!Number.isInteger(i) || i < 0 || i >= 36) return undefined;
        return {
            isValid: true,
            hasItem: () => !!p.inv[i],
            get typeId() { if (!p.inv[i]) throw new Error("The container slot is empty"); return p.inv[i].typeId; },
            get amount() { return p.inv[i]?.amount ?? 0; },
            set amount(v) { p.inv[i].amount = v; },
            getDynamicProperty: (k) => p.inv[i]?.dp[k],
            setDynamicProperty: (k, v) => { p.inv[i].dp[k] = v; },
            setLore: (l) => { p.inv[i].lore = l; },
            setItem: (s) => { p.inv[i] = s ? { ...s, dp: { ...s.dp } } : null; },
        };
    };
    const typeOf = (s) => (s && s.hasItem() ? s.typeId : undefined);
    const ctx = {
        now: () => t.now,
        session: (p) => {
            let s = sessions.get(p.id);
            if (!s) sessions.set(p.id, (s = { c: {} }));
            return s;
        },
        valid: (p) => !!p && p.isValid !== false,
        playerById: (id) => players.get(id),
        error: (where, e) => errors.push([where, String(e)]),
        log: () => {},
        dbg: () => {},
        store,
        isCreative: (p) => p.mode === "creative",
        isVisitor: (p) => p.visitor === true,
        isSpectator: (p) => p.mode === "spectator",
        msg: (p, key, args = [], opts = {}) => { checkKeyArgs(key, args, "darkroom msg"); msgs.push({ p: p.id, key, args, opts }); },
        chat: (p, key, args = []) => { checkKeyArgs(key, args, "darkroom chat"); chats.push({ p: p.id, key, args }); },
        sound: (p, id) => sounds.push({ p: p.id, id }),
        queue: {
            enqueue: (spec) => {
                if (!queueOk) return { ok: false, reason: "full" };
                // core/queue.js enqueue: at most perKind jobs of this kind of the player, this one included (without it:
                // one job of any kind)
                const mine = ctx.queue.jobsOf(spec.playerId);
                const refused = Number.isInteger(spec.perKind) && spec.perKind >= 1 ? mine.filter((j) => j.kind === spec.kind).length >= spec.perKind : mine.length >= 1;
                if (refused) return { ok: false, reason: "player" };
                const job = { jobId: `j${queued.length + 1}`, playerId: spec.playerId, kind: spec.kind, data: spec.data };
                queued.push({ job, handlers: spec.handlers, perKind: spec.perKind, perPlayer: spec.perPlayer });
                pending.push(job);
                return { ok: true, job };
            },
            jobs: () => [...(active ? [active] : []), ...captures, ...pending],
            jobsOf: (id) => ctx.queue.jobs().filter((j) => j.playerId === id),
            jobOf: (id) => ctx.queue.jobs().find((j) => j.playerId === id),
            status: () => ({ waiting: captures.length + pending.length - (active || !captures.length ? 0 : 1), active: active ? { jobId: active.jobId } : captures.length ? { jobId: captures[0].jobId } : null }),
        },
        items: {
            selected: (p) => p.selected,
            slot: slotOf,
            typeOf,
            scan: (p, keys = []) => p.inv.map((it, i) => (it ? { index: i, typeId: it.typeId, amount: it.amount, dp: Object.fromEntries(keys.map((k) => [k, it.dp[k]])) } : null)),
            readFilm: (s) => parseFilmData(s?.getDynamicProperty(FILM_DP)),
            writeFilm: (s, film) => { s.setDynamicProperty(FILM_DP, serializeFilm(film)); s.setLore(filmLore(film)); },
            readCam: (s) => parseCam(s?.getDynamicProperty(CAM_DP)),
            updateCam: (s, fn) => {
                if (typeOf(s) !== ITEM_CAMERA) return null;
                const cur = parseCam(s.getDynamicProperty(CAM_DP));
                if (!cur) return null;
                const next = fn({ ...cur, film: cur.film ? { ...cur.film } : null });
                if (!next) return null;
                s.setDynamicProperty(CAM_DP, serializeCam(next));
                s.setLore(camLore(next));
                return next;
            },
            newSnapshot: (item) => {
                const snap = checkSnapshotItem(item);
                return { typeId: item.typeId, amount: 1, dp: { [SNAP_DP]: item.snap, [PIC_DP]: item.pic }, lore: snapLore(snap) };
            },
            give: (p, stack) => {
                const k = p.inv.findIndex((x) => !x);
                if (k < 0) return false;
                p.inv[k] = { ...stack, dp: { ...stack.dp } };
                return true;
            },
            clearSlot: (p, i, expect) => {
                const s = slotOf(p, i);
                if (!s || !typeOf(s) || !expect(s)) return false;
                s.setItem(undefined);
                return true;
            },
            replaceSlot: (p, i, expect, stack) => {
                const s = slotOf(p, i);
                if (!s || !typeOf(s) || !expect(s)) return false;
                s.setItem(stack);
                return true;
            },
        },
    };
    return {
        ctx, store, t, errors, msgs, chats, sounds, queued, players, rng,
        refuseQueue: () => { queueOk = false; },
        /** Another player's job holds the one active slot (ours would wait behind it). */
        blockQueue: () => { active = { jobId: "other", playerId: "id-other", kind: "capture" }; },
        unblockQueue: () => { active = null; },
        /** A capture of `player` still in the queue: frame i of the roll is being exposed (v0.2, the instant shutter). */
        exposing(player, roll, i) {
            const job = { jobId: `c${captures.length + 1}`, playerId: player.id, kind: "capture", data: { roll, i } };
            captures.push(job);
            return job;
        },
        /** The captures left the queue (their frames stored by the test, or lost). */
        exposed: () => { captures.length = 0; },
        player(name = "Alex", o = {}) {
            const p = { id: `id-${name}`, name, inv: Array(36).fill(null), selected: 0, isValid: true, mode: "survival", ...o };
            players.set(p.id, p);
            return p;
        },
        /** Run the queued job's handlers to the end (start, every step, finish, released). */
        runJob(entry = queued[queued.length - 1]) {
            const { job, handlers } = entry;
            const k = pending.indexOf(job);
            if (k >= 0) pending.splice(k, 1);
            handlers.start?.(job);
            let steps = 0;
            const progress = [];
            while (!handlers.done(job)) {
                handlers.step(job);
                steps += 1;
                if (steps % 20 === 0) progress.push(handlers.progress(job));
                if (steps > 100000) throw new Error("runaway job");
            }
            const r = handlers.finish?.(job);
            handlers.released?.(job, "done");
            return { steps, progress, finish: r };
        },
    };
}
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

function giveFilm(w, p, o = {}) {
    const n = o.frames ?? 3;
    const modes = o.modes ?? ["plain", "night", "thermal"], zooms = o.zooms ?? [1, 1.5, 2];
    const roll = newRollId(w.store, w.rng);
    let m = "";
    for (let i = 0; i < n; i++) {
        const mode = modes[i % modes.length], zoom = zooms[i % zooms.length];
        const frame = encodeStoreFrame(header({ mode, zoom, by: p.name, byId: p.id }), sceneWords(i));
        assert.ok(commitStoreFrame(w.store, { roll, itemN: i, frame, by: p.name, byId: p.id, playerId: p.id, playerName: p.name, now: w.t.now }).ok);
        m += LETTER[mode] + zoomCode(zoom);
    }
    const film = { v: 1, roll, cap: FILM_CAP, shot: n, by: p.name, byId: p.id, t0: 1, t1: 2, fr: [...Array(n).keys()], m };
    p.inv[o.slot ?? 0] = { typeId: ITEM_EXPOSED, amount: 1, dp: { [FILM_DP]: serializeFilm(film) }, lore: filmLore(film) };
    return { roll, film };
}
/**
 * A camera in `slot` whose film shot `shot` frames: the first `stored` of them in the store (the rest still being
 * exposed), dev marking some developed already (their records gone).
 */
function giveCamera(w, p, o = {}) {
    const shot = o.shot ?? 3, stored = o.stored ?? shot, dev = o.dev ?? [];
    const roll = newRollId(w.store, w.rng);
    let m = "";
    for (let i = 0; i < shot; i++) {
        m += "p" + zoomCode(1);
        if (i >= stored || dev.includes(i)) continue;
        const frame = encodeStoreFrame(header({ mode: "plain", zoom: 1, by: p.name, byId: p.id }), sceneWords(i));
        assert.ok(commitStoreFrame(w.store, { roll, itemN: i, frame, by: p.name, byId: p.id, playerId: p.id, playerName: p.name, now: w.t.now }).ok);
    }
    const film = { roll, n: shot, cap: FILM_CAP, by: p.name, byId: p.id, m, ...(dev.length ? { dev } : {}) };
    const camId = o.camId ?? "cam00001";
    p.inv[o.slot ?? 0] = { typeId: ITEM_CAMERA, amount: 1, dp: { [CAM_DP]: serializeCam({ v: 1, id: camId, mode: "plain", zoom: 1, film }) } };
    return { roll, camId, film };
}
const camOf = (p, slot = 0) => parseCam(p.inv[slot]?.dp[CAM_DP]);
const item = (typeId, amount = 1) => ({ typeId, amount, dp: {} });
function fakeUi() {
    const ui = {
        shown: [],
        answers: [],
        actionForm: (title, body, buttons) => ({ kind: "action", title, body, buttons }),
        modalForm: (title, fields) => ({ kind: "modal", title, fields }),
        show: async (form) => {
            checkForm(form, "darkroom form");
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
    const i = (form.buttons ?? []).findIndex((b) => hasKey(b.text, key));
    return i < 0 ? { canceled: true } : { canceled: false, selection: i };
};
const submit = (values) => (form) => (form.kind === "modal" ? { canceled: false, formValues: values } : { canceled: true });
const EN = {
    "filmcam.msg.dark.film": "Exposed Film ∙ frames: %s ∙ %s", "filmcam.msg.dark.process": "Process: %s", "filmcam.msg.dark.costs": "Costs: %s",
    "filmcam.msg.dark.ok": "You have everything.", "filmcam.msg.dark.missing": "Missing: %s", "filmcam.msg.dark.room": "Room for snapshots: %s",
    "filmcam.msg.dark.blank": "Blank frames: %s", "filmcam.msg.dark.all_blank": "All frames on this film are blank", "filmcam.msg.dark.or": "%s or %s",
    "filmcam.process.as_shot": "As shot", "filmcam.process.bw": "Black & White", "filmcam.process.color": "Full color",
    "filmcam.process.night": "Night enhancement", "filmcam.process.ir": "Infrared", "filmcam.dark.free": "Creative mode: developing is free",
    "filmcam.msg.dark.frame": "Frame %s ∙ %s ∙ %s", "filmcam.mode.plain": "Plain view", "filmcam.mode.night": "Night view", "filmcam.mode.thermal": "Thermal view",
    "item.dye.black.name": "Ink Sac", "item.dye.black_new.name": "Black Dye", "item.dye.red.name": "Red Dye", "item.dye.yellow.name": "Yellow Dye",
    "item.dye.blue_new.name": "Blue Dye", "item.dye.blue.name": "Lapis Lazuli", NightDeveloper: "Night Developer", InfraredDeveloper: "Infrared Developer",
    "filmcam.dark.damaged": "Damaged frames: %s", "filmcam.dark.wait": "Developing… wait for the snapshots",
    "filmcam.dark.color_costs": "In Full color: %s", "filmcam.dark.bw_costs": "In Black & White: %s",
    "filmcam.dark.process_frames": "%s — frames: %s",
    "filmcam.dark.cam_film": "Film in the camera ∙ frames: %s ∙ %s", "filmcam.dark.nothing": "Nothing to develop yet",
    "filmcam.dark.kept": "They stay on the film: a newer Film Camera version may develop them",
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
const bodyLines = (body) => render(body).split("§r\n");
const btnIds = (page) => d1Buttons(page).map((b) => b.id);
const pageOf = (w, p, o = {}) => {
    const slots = readInventory(w.ctx, p);
    const film = parseFilmData(slots[o.slot ?? 0].film);
    return planDarkroom({ film, filmSlot: o.slot ?? 0, hasFrame: (i) => hasFrame(w.store, film.roll, i), slots, creative: p.mode === "creative", visitor: p.visitor === true, choice: o.choice });
};
const COLOR_SET = () => [item("minecraft:red_dye", 2), item("minecraft:yellow_dye", 2), item("minecraft:blue_dye", 2)];

// ── pages ──────────────────────────────────────────────────────────────────────
test("D1 lines: the film, 'Process: As shot' and one line per process with its frames, the costs with alternatives, 'Missing: …' — and no develop button until everything is there", () => {
    const w = fakeWorld();
    const p = w.player();
    giveFilm(w, p, { frames: 3 });
    const page = pageOf(w, p);
    assert.deepEqual(bodyLines(d1Body(page, nameOf)), [
        "Exposed Film ∙ frames: 3 ∙ Alex",
        "Process: As shot",
        "∙ Full color — frames: 1",
        "∙ Night enhancement — frames: 1",
        "∙ Infrared — frames: 1",
        "Costs: Red Dye ×1, Yellow Dye ×1, Blue Dye or Lapis Lazuli ×1, Night Developer ×1, Infrared Developer ×1",
        "Missing: Red Dye ×1, Yellow Dye ×1, Blue Dye or Lapis Lazuli ×1, Night Developer ×1, Infrared Developer ×1",
    ]);
    assert.deepEqual(btnIds(page), ["change", "negatives"]);
    p.inv.splice(1, 5, ...COLOR_SET(), item("filmcam:night_developer"), item("filmcam:ir_developer"));
    const ok = pageOf(w, p);
    assert.equal(bodyLines(d1Body(ok, nameOf))[6], "You have everything.");
    assert.deepEqual(btnIds(ok), ["develop", "change", "negatives"]);
    assert.equal(render(d1Buttons(ok)[0].text), "⟦filmcam.msg.dark.btn.develop⟧".replace("⟦filmcam.msg.dark.btn.develop⟧", render(d1Buttons(ok)[0].text)));
    assert.deepEqual(d1Buttons(ok)[0].text, { translate: KEYS.btnDevelop, with: { rawtext: [{ text: "3" }] } });
});

test("D1: Room for snapshots when the capacity limits the plan; blank frames counted, never charged; the all-blank film offers only [Discard the film]", () => {
    const w = fakeWorld();
    const p = w.player();
    const { roll } = giveFilm(w, p, { frames: 3, modes: ["plain"] });
    p.inv.splice(1, 3, ...COLOR_SET());
    for (let i = 4; i < 36; i++) p.inv[i] = item("minecraft:dirt", 64);
    p.inv[35] = null; // one free slot
    const page = pageOf(w, p);
    const lines = bodyLines(d1Body(page, nameOf));
    assert.ok(lines.includes("Room for snapshots: 1"), lines.join(" | "));
    assert.deepEqual(d1Buttons(page)[0].text.with.rawtext, [{ text: "1" }], "[Develop snapshots: 1]");
    deleteFrames(w.store, roll, [1]);
    const withBlank = pageOf(w, p);
    assert.ok(bodyLines(d1Body(withBlank, nameOf)).includes("Blank frames: 1"));
    assert.deepEqual(bodyLines(d1Body(withBlank, nameOf)).slice(1, 3), ["Process: As shot", "∙ Full color — frames: 2"], "the blank frame is never planned");
    deleteFrames(w.store, roll, [0, 2]);
    const blank = pageOf(w, p);
    assert.deepEqual(bodyLines(d1Body(blank, nameOf)), ["Exposed Film ∙ frames: 3 ∙ Alex", "All frames on this film are blank"]);
    assert.deepEqual(btnIds(blank), ["discard"]);
});

test("D1: the Black & White shortcut when 'As shot' is unaffordable and B/W is; creative is free; a Visitor only views negatives", () => {
    const w = fakeWorld();
    const p = w.player();
    giveFilm(w, p, { frames: 3 });
    p.inv[1] = item("minecraft:ink_sac", 1);
    assert.deepEqual(btnIds(pageOf(w, p)), ["bw", "change", "negatives"]);
    const c = w.player("Cora", { mode: "creative" });
    giveFilm(w, c, { frames: 2 });
    const free = pageOf(w, c);
    assert.ok(bodyLines(d1Body(free, nameOf)).includes("Creative mode: developing is free"));
    assert.deepEqual(btnIds(free), ["develop", "change", "negatives"]);
    const v = w.player("Vic", { visitor: true });
    giveFilm(w, v, { frames: 2 });
    v.inv.splice(1, 3, ...COLOR_SET());
    assert.deepEqual(btnIds(pageOf(w, v)), ["negatives"]);
});

test("names: alternatives joined with dark.or, nested for more; 'Name ×N' always with its count; the process line for another choice", () => {
    assert.equal(render(alternatives(["minecraft:ink_sac", "minecraft:black_dye"], nameOf)), "Ink Sac or Black Dye");
    assert.equal(render(alternatives(["a", "b", "c"], (id) => id)), "⟦a⟧ or ⟦b⟧ or ⟦c⟧".replace(/⟦(\w)⟧/g, "⟦$1⟧"));
    assert.equal(render(needList([{ ids: ["minecraft:ink_sac", "minecraft:black_dye"], count: 1 }], nameOf)), "Ink Sac or Black Dye ×1");
    assert.equal(render(needList([{ ids: ["minecraft:red_dye"], count: 3 }, { ids: ["minecraft:yellow_dye"], count: 3 }], nameOf)), "Red Dye ×3, Yellow Dye ×3");
    const w = fakeWorld();
    const p = w.player();
    giveFilm(w, p, { frames: 3 });
    assert.deepEqual(processLines(pageOf(w, p, { choice: { process: "bw", frames: null } })).map(render), ["Process: Black & White", "∙ Black & White — frames: 3"]);
    assert.deepEqual(processLines(pageOf(w, p, { choice: { process: "as_shot", frames: [] } })).map(render), ["Process: As shot"], "no frames chosen: no count lines");
    assert.equal(zoomLabel("n2"), "2×");
    assert.equal(zoomLabel("--"), "—");
});

test("the process lines count frames as 'Name — frames: N' (battery 2026-12-13: '×N' is for the costs' items, no two colons in a row), each process on a line of its own under 'Process: <choice>' — the retail walk saw 'Process: As shot (Full color — frames:' / '3)' and «кадров: 12)» alone on a line — rendered with the add-on's own lang files", () => {
    /** key → value of src/resource_pack/texts/<code>.lang */
    const langOf = (code) => new Map(readFileSync(new URL(`../../src/resource_pack/texts/${code}.lang`, import.meta.url), "utf8").split("\n")
        .filter((l) => l && !l.startsWith("##")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
    const renderIn = (lang, m) => {
        if (typeof m === "string") return m;
        if (m.text !== undefined) return m.text;
        if (m.translate !== undefined) {
            const args = (m.with?.rawtext ?? []).map((x) => renderIn(lang, x));
            let n = 0;
            return (lang.get(m.translate) ?? `⟦${m.translate}⟧`).replace(/%s/g, () => args[n++] ?? "");
        }
        return (m.rawtext ?? []).map((x) => renderIn(lang, x)).join("");
    };
    const w = fakeWorld();
    const p = w.player();
    giveFilm(w, p, { frames: 3 }); // plain, night, thermal
    const asShot = processLines(pageOf(w, p));
    const bw = processLines(pageOf(w, p, { choice: { process: "bw", frames: [0, 2] } }));
    const en = langOf("en_US"), gb = langOf("en_GB"), ru = langOf("ru_RU");
    const N = "\u00a0"; // 'frames:' and its number never part on a wrap, nor 'Process:' and its choice (the colon rule, 0.2.1)
    const lines = (lang, ls) => ls.map((m) => renderIn(lang, m));
    assert.deepEqual(lines(en, asShot), [`Process:${N}As shot`, `∙ Full color — frames:${N}1`, `∙ Night enhancement — frames:${N}1`, `∙ Infrared — frames:${N}1`]);
    assert.deepEqual(lines(gb, asShot), [`Process:${N}As shot`, `∙ Full colour — frames:${N}1`, `∙ Night enhancement — frames:${N}1`, `∙ Infrared — frames:${N}1`]);
    assert.deepEqual(lines(ru, asShot), [`Процесс:${N}Как снято`, `∙ Цветной — кадров:${N}1`, `∙ Ночное усиление — кадров:${N}1`, `∙ Инфракрасный — кадров:${N}1`]);
    assert.deepEqual(lines(en, bw), [`Process:${N}Black & White`, `∙ Black & White — frames:${N}2`]);
    assert.deepEqual(lines(ru, bw), [`Процесс:${N}Чёрно-белый`, `∙ Чёрно-белый — кадров:${N}2`]);
    for (const line of [asShot, bw].flatMap((m) => [...lines(en, m), ...lines(ru, m)])) {
        assert.ok(!line.includes("×"), `no '×N' for frames: ${line}`);
        assert.ok(!/^[^:]*:[^:(—]*:/.test(line), `no second colon right after 'Process:' (the old 'Process: As shot: …'): ${line}`);
        // a line short enough for the form body (≈ 34 pixel-font characters at the iPad's and the phone's width): the
        // widest count line, 'Night enhancement' with 12 frames, stays on one line in both languages
        assert.ok([...line.replace(/1$|2$/, "12")].length <= 32, `"${line}" stays one line`);
    }
    assert.ok(/^[^:]*:[^:(—]*:/.test("Процесс: Как снято: Цветной ×1"), "the colon check bites on the old line");
});

test("[Change process or frames]: one dropdown (As shot first) and one toggle per remaining frame 'Frame 2 ∙ Night view ∙ 1.5×'", () => {
    const w = fakeWorld();
    const p = w.player();
    giveFilm(w, p, { frames: 3 });
    const c = changePage(pageOf(w, p));
    assert.equal(c.fields.length, 4);
    assert.equal(c.fields[0].type, "dropdown");
    assert.deepEqual(c.fields[0].items.map(render), ["As shot", "Black & White", "Full color", "Night enhancement", "Infrared"]);
    assert.equal(c.fields[0].default, 0);
    assert.deepEqual(c.fields.slice(1).map((f) => [f.type, render(f.label), f.default]), [
        ["toggle", "Frame 1 ∙ Plain view ∙ 1×", true], ["toggle", "Frame 2 ∙ Night view ∙ 1.5×", true], ["toggle", "Frame 3 ∙ Thermal view ∙ 2×", true],
    ]);
    const chooser = chooserPage([{ slot: 3, frames: 9, by: "Alex" }, { slot: 7, frames: 2, by: "" }]);
    assert.deepEqual(chooser.buttons.map((b) => [b.slot, render(b.text)]), [[3, "Exposed Film ∙ frames: 9 ∙ Alex"], [7, "Exposed Film ∙ frames: 2 ∙ —"]]);
});

test("D1: dyes but no developers for a plain / night / thermal film → [Develop in Full color] (then [Develop in Black & White]) with what each fallback costs; pressing it develops every frame in colour", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 8 });
    const p = w.player();
    const { roll } = giveFilm(w, p, { frames: 3, slot: 0 });
    p.inv.splice(1, 4, item("minecraft:red_dye", 1), item("minecraft:yellow_dye", 1), item("minecraft:lapis_lazuli", 1), item("minecraft:ink_sac", 1));
    const page = pageOf(w, p);
    assert.deepEqual(bodyLines(d1Body(page, nameOf)), [
        "Exposed Film ∙ frames: 3 ∙ Alex",
        "Process: As shot",
        "∙ Full color — frames: 1",
        "∙ Night enhancement — frames: 1",
        "∙ Infrared — frames: 1",
        "Missing: Night Developer ×1, Infrared Developer ×1",
        "In Full color: Red Dye ×1, Yellow Dye ×1, Blue Dye or Lapis Lazuli ×1",
        "In Black & White: Ink Sac or Black Dye ×1",
    ]);
    assert.deepEqual(btnIds(page), ["color", "bw", "change", "negatives"], "colour first");
    assert.deepEqual(d1Buttons(page)[0].text, { translate: KEYS.btnColor });
    assert.deepEqual(d1Buttons(page)[1].text, { translate: KEYS.btnBw });
    // without the ink sac only the colour fallback (and its line) is left
    const noInk = pageOf(w, { ...p, inv: p.inv.map((x, k) => (k === 4 ? null : x)) });
    assert.deepEqual(btnIds(noInk), ["color", "change", "negatives"]);
    assert.ok(!bodyLines(d1Body(noInk, nameOf)).some((l) => l.startsWith("In Black & White")));
    // press [Develop in Full color]
    ui.answers.push(press(KEYS.btnColor));
    dark.open(p, { slot: 0 });
    await settle();
    assert.equal(w.queued.length, 1);
    assert.deepEqual(w.queued[0].job.data.frames, [{ i: 0, process: "color" }, { i: 1, process: "color" }, { i: 2, process: "color" }]);
    w.runJob();
    const snaps = p.inv.filter((x) => x && x.typeId.startsWith("filmcam:snapshot_"));
    assert.deepEqual(snaps.map((s) => s.typeId), Array(3).fill(SNAPSHOT_IDS.color), "three colour snapshots");
    assert.deepEqual(["minecraft:red_dye", "minecraft:yellow_dye", "minecraft:lapis_lazuli", "minecraft:ink_sac"].map((id) => p.inv.reduce((n, x) => n + (x?.typeId === id ? x.amount : 0), 0)),
        [0, 0, 0, 1], "one colour portion used, the ink sac kept");
    assert.ok(!p.inv.some((x) => x?.typeId === ITEM_EXPOSED), "the emptied film is gone");
    assert.equal(rollInfo(w.store, roll), undefined);
    assert.deepEqual(w.errors, []);
});

test("D1 (re-walk 2026-12-13, a Russian phone): with a fallback offered the As shot 'Costs' line is left out — 'Missing' names what As shot lacks, the fallbacks their own costs; without a fallback, or when As shot is affordable, the costs stay", () => {
    const w = fakeWorld();
    const p = w.player();
    giveFilm(w, p, { frames: 3 }); // plain, night and thermal frames, no developers
    const costsLines = (page) => bodyLines(d1Body(page, nameOf)).filter((l) => l.startsWith("Costs:"));
    // dyes and an ink sac: both fallbacks
    p.inv.splice(1, 4, item("minecraft:red_dye", 1), item("minecraft:yellow_dye", 1), item("minecraft:blue_dye", 1), item("minecraft:ink_sac", 1));
    const both = pageOf(w, p);
    assert.ok(both.color && both.bw && !both.affordable, "As shot unaffordable, both fallbacks offered");
    assert.deepEqual(costsLines(both), [], "no As shot costs next to the fallbacks");
    const lines = bodyLines(d1Body(both, nameOf));
    assert.ok(lines.includes("Missing: Night Developer ×1, Infrared Developer ×1"), lines.join(" | "));
    assert.ok(lines.some((l) => l.startsWith("In Full color: ")) && lines.some((l) => l.startsWith("In Black & White: ")), lines.join(" | "));
    assert.equal(lines.length, 8, "film, process and its three count lines, missing and the two fallbacks");
    // an ink sac only: the B/W fallback alone — still no As shot costs; 'Missing' lists everything As shot lacks
    p.inv.splice(1, 4, item("minecraft:ink_sac", 1), null, null, null);
    const bwOnly = pageOf(w, p);
    assert.ok(!bwOnly.color && bwOnly.bw, "the B/W fallback alone");
    assert.deepEqual(costsLines(bwOnly), []);
    assert.ok(bodyLines(d1Body(bwOnly, nameOf)).includes("Missing: Red Dye ×1, Yellow Dye ×1, Blue Dye or Lapis Lazuli ×1, Night Developer ×1, Infrared Developer ×1"));
    // nothing at all: no fallback, so the costs say what As shot needs
    p.inv[1] = null;
    const none = pageOf(w, p);
    assert.ok(!none.color && !none.bw);
    assert.deepEqual(costsLines(none), ["Costs: Red Dye ×1, Yellow Dye ×1, Blue Dye or Lapis Lazuli ×1, Night Developer ×1, Infrared Developer ×1"]);
    // everything there: the costs and 'You have everything.'
    p.inv.splice(1, 5, ...COLOR_SET(), item("filmcam:night_developer"), item("filmcam:ir_developer"));
    const all = pageOf(w, p);
    assert.ok(all.affordable && !all.color && !all.bw);
    assert.equal(costsLines(all).length, 1);
    assert.ok(bodyLines(d1Body(all, nameOf)).includes("You have everything."));
});

// ── the develop job and the commit ─────────────────────────────────────────────
test("the develop job: one record read, one row or one encode per step (never a whole frame), progress rises to 100 %", () => {
    const w = fakeWorld();
    const p = w.player();
    const { roll } = giveFilm(w, p, { frames: 2 });
    const d = developData({ roll, filmSlot: 0, frames: [{ i: 0, process: "color" }, { i: 1, process: "bw" }] }, { by: p.name, byId: p.id, day: 9 });
    const pct = [];
    let steps = 0;
    while (!developDone(d)) {
        assert.equal(developStep(w.ctx, d), 0, "a develop step casts no ray");
        steps += 1;
        pct.push(developPercent(d));
    }
    assert.equal(steps, 2 * (1 + H + 1), "per frame: the record, 60 rows, the encode");
    assert.ok(pct.every((v, k) => k === 0 || v >= pct[k - 1]) && pct.at(-1) === 100, "progress never goes back and ends at 100");
    const r0 = d.results.get(0), r1 = d.results.get(1);
    assert.ok("pic" in r0 && "pic" in r1);
    const want0 = develop(sceneWords(0), header({ mode: "plain", zoom: 1, by: p.name, byId: p.id }), "color");
    const got0 = decodeSnapshot(r0.snap, r0.pic);
    assert.ok(got0.ok && got0.format === "P2", "a v0.2 true-colour picture (P2)");
    assert.deepEqual(got0.codes, want0, "the snapshot's picture is the frame's development, exactly");
    const want1 = develop(sceneWords(1), header({ mode: "night", zoom: 1.5, by: p.name, byId: p.id }), "bw");
    assert.deepEqual(decodeSnapshot(r1.snap, r1.pic).codes, want1, "B/W: the fine grey ramp");
    assert.deepEqual(JSON.parse(r0.snap).dev, { by: p.name, byId: p.id, day: 9 });
    assert.ok(utf8Bytes(r0.snap) + r0.pic.length <= 8000, "a typical picture is well under the cap");
});

test("develop and commit: exact ingredients consumed, three snapshots (the last one into the film's slot), the emptied film and its roll gone, sound + chat", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 12 });
    const p = w.player();
    const { roll } = giveFilm(w, p, { frames: 3, slot: 0 });
    p.inv.splice(1, 5, ...COLOR_SET(), item("filmcam:night_developer", 3), item("filmcam:ir_developer", 1));
    ui.answers.push(press(KEYS.btnDevelop));
    dark.open(p, { slot: 0 });
    await settle();
    assert.equal(ui.shown.length, 1);
    assert.equal(w.queued.length, 1, "one develop job queued");
    assert.equal(w.queued[0].job.kind, "develop");
    assert.equal(w.queued[0].job.data.roll, roll, "data.roll: the prune never touches it");
    const run = w.runJob();
    assert.ok(run.progress.every((pr) => pr.translate === "filmcam.msg.dark.developing"));
    // the inventory now
    const snaps = p.inv.filter((x) => x && x.typeId.startsWith("filmcam:snapshot_"));
    assert.deepEqual(snaps.map((s) => s.typeId).sort(), [SNAPSHOT_IDS.color, SNAPSHOT_IDS.ir, SNAPSHOT_IDS.night].sort());
    assert.equal(p.inv[0]?.typeId.startsWith("filmcam:snapshot_"), true, "the last snapshot took the film's slot");
    assert.ok(!p.inv.some((x) => x?.typeId === ITEM_EXPOSED), "the emptied film is gone");
    const count = (id) => p.inv.reduce((n, x) => n + (x?.typeId === id ? x.amount : 0), 0);
    assert.deepEqual(["minecraft:red_dye", "minecraft:yellow_dye", "minecraft:blue_dye", "filmcam:night_developer", "filmcam:ir_developer"].map(count), [1, 1, 1, 2, 0],
        "one colour portion, one night developer, one IR developer");
    assert.equal(p.inv[5]?.typeId.startsWith("filmcam:snapshot_"), true, "the IR developer's emptied slot took a snapshot");
    for (const s of snaps) {
        const d = decodeSnapshot(s.dp[SNAP_DP], s.dp[PIC_DP]);
        assert.ok(d.ok, "each snapshot decodes");
        assert.equal(SNAPSHOT_IDS[d.snap.p], s.typeId);
        assert.equal(d.snap.dev.day, 12);
        assert.ok(utf8Bytes(s.dp[SNAP_DP]) + utf8Bytes(s.dp[PIC_DP]) <= 12000);
        assert.equal(d.format, "P2");
        assert.ok(Array.isArray(s.lore) && s.lore.length >= 1, "lore from the snap");
    }
    assert.equal(rollInfo(w.store, roll), undefined, "the roll and its frames are deleted");
    assert.equal(w.store.kv.get(frameKey(roll, 0)), undefined);
    assert.deepEqual(w.sounds, [{ p: p.id, id: DONE_SOUND }]);
    assert.deepEqual(w.chats, [{ p: p.id, key: DARK_MSG.done, args: ["3"] }]);
    assert.deepEqual(w.msgs, [{ p: p.id, key: DARK_MSG.done, args: ["3"], opts: {} }], "the same line on the actionbar (it replaces 'Developing… N%')");
    assert.deepEqual(w.errors, []);
});

test("a partial develop (Change: Black & White, frame 2 off): two B/W snapshots, the film keeps frame 2 ('--' codes for the others), their records deleted, frame 2's kept", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 3 });
    const p = w.player();
    const { roll } = giveFilm(w, p, { frames: 3, slot: 0 });
    p.inv[1] = item("minecraft:black_dye", 1);
    ui.answers.push(press(KEYS.btnChange), submit([1, true, false, true]), press(KEYS.btnDevelop));
    dark.open(p, { slot: 0 });
    await settle();
    assert.equal(ui.shown.length, 3, "D1, the change form, D1 again");
    assert.equal(ui.shown[1].kind, "modal");
    assert.ok(bodyLines(ui.shown[2].body).join(" | ").includes("Process: Black & White | ∙ Black & White — frames: 2"), bodyLines(ui.shown[2].body).join(" | "));
    w.runJob();
    const snaps = p.inv.filter((x) => x && x.typeId.startsWith("filmcam:snapshot_"));
    assert.deepEqual(snaps.map((s) => s.typeId), [SNAPSHOT_IDS.bw, SNAPSHOT_IDS.bw]);
    assert.deepEqual(snaps.map((s) => JSON.parse(s.dp[SNAP_DP]).fr).sort(), [0, 2]);
    const film = parseFilmData(p.inv[0].dp[FILM_DP]);
    assert.deepEqual(film.fr, [1]);
    assert.equal(film.m, "--nh--", "m stays indexed by frame index");
    assert.ok(JSON.stringify(p.inv[0].lore).includes('"1"'), "the film's lore counts one frame");
    assert.ok(!p.inv.some((x) => x?.typeId === "minecraft:black_dye"), "the black dye was used");
    assert.deepEqual([...rollInfo(w.store, roll).frames], [1]);
    assert.equal(rollInfo(w.store, roll).hold, p.id, "the commit is our own access (a sighting)");
});

test("the commit re-validates: an ingredient gone after the press → 'Something changed', nothing consumed, no snapshot, the records kept", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 3 });
    const p = w.player();
    const { roll } = giveFilm(w, p, { frames: 2, modes: ["plain"] });
    p.inv.splice(1, 3, ...COLOR_SET());
    ui.answers.push(press(KEYS.btnDevelop));
    dark.open(p, { slot: 0 });
    await settle();
    p.inv[2] = null; // the yellow dye leaves while the job runs
    w.runJob();
    assert.deepEqual(w.msgs.map((m) => m.key), [DARK_MSG.changed]);
    assert.deepEqual(w.msgs[0].opts, { sound: "random.click", pitch: 0.6 });
    assert.ok(!p.inv.some((x) => x?.typeId.startsWith("filmcam:snapshot_")));
    assert.deepEqual(p.inv[1], item("minecraft:red_dye", 2), "nothing consumed");
    assert.equal(rollInfo(w.store, roll).frames.size, 2);
    assert.deepEqual(parseFilmData(p.inv[0].dp[FILM_DP]).fr, [0, 1]);
});

test("the commit: a frame developed from a copy meanwhile (its record gone) is dropped as blank and not charged; a film moved to another slot is found by its roll", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 3 });
    const p = w.player();
    const { roll } = giveFilm(w, p, { frames: 3, modes: ["plain"], slot: 0 });
    p.inv.splice(1, 3, ...COLOR_SET());
    ui.answers.push(press(KEYS.btnDevelop));
    dark.open(p, { slot: 0 });
    await settle();
    const { job, handlers } = w.queued[0];
    handlers.start(job);
    while (!handlers.done(job)) handlers.step(job);
    deleteFrames(w.store, roll, [1]); // another copy of the roll developed frame 1 meanwhile
    p.inv[20] = p.inv[0];
    p.inv[0] = null; // and the film moved
    handlers.finish(job);
    const snaps = p.inv.filter((x) => x && x.typeId.startsWith("filmcam:snapshot_"));
    assert.deepEqual(snaps.map((s) => JSON.parse(s.dp[SNAP_DP]).fr).sort(), [0, 2]);
    assert.ok(!p.inv.some((x) => x?.typeId === ITEM_EXPOSED), "frame 1 was blank: the film emptied and is gone");
    assert.deepEqual(p.inv.slice(1, 4).map((x) => x && x.amount), [1, 1, 1], "one colour portion for two frames");
    assert.equal(rollInfo(w.store, roll), undefined);
});

test("the commit: a record that does not decode is skipped and kept (never deleted); the others are developed", async () => {
    const w = fakeWorld();
    const p = w.player();
    const { roll } = giveFilm(w, p, { frames: 2, modes: ["plain"] });
    w.store.kv.set(frameKey(roll, 1), JSON.stringify({ v: 9, h: {}, px: "W1:" }));
    p.inv.splice(1, 3, ...COLOR_SET());
    const d = developData({ roll, filmSlot: 0, frames: [{ i: 0, process: "color" }, { i: 1, process: "color" }] }, { by: p.name, byId: p.id, day: 1 });
    while (!developDone(d)) developStep(w.ctx, d);
    assert.equal(d.results.get(1).skip, "damaged");
    const r = commitDevelop(w.ctx, p, d);
    assert.ok(r.ok && JSON.stringify(r.developed) === "[0]", JSON.stringify(r));
    assert.deepEqual(parseFilmData(p.inv[0].dp[FILM_DP]).fr, [1], "the damaged frame stays on the film");
    assert.equal(typeof w.store.kv.get(frameKey(roll, 1)), "string", "and in the store");
});

test("Visitor and Spectator: a Visitor's D1 offers only [View negatives] and a Visitor's commit is refused; a Spectator gets nothing", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 3 });
    const v = w.player("Vic", { visitor: true });
    giveFilm(w, v, { frames: 1, modes: ["plain"] });
    v.inv.splice(1, 3, ...COLOR_SET());
    dark.open(v, { slot: 0 });
    await settle();
    assert.deepEqual(ui.shown[0].buttons.map((b) => b.text.translate), [KEYS.btnNegatives]);
    const p = w.player("Pat");
    const { roll } = giveFilm(w, p, { frames: 1, modes: ["plain"] });
    p.inv.splice(1, 3, ...COLOR_SET());
    const d = developData({ roll, filmSlot: 0, frames: [{ i: 0, process: "color" }] }, { by: p.name, byId: p.id, day: 1 });
    while (!developDone(d)) developStep(w.ctx, d);
    p.visitor = true;
    assert.equal(commitDevelop(w.ctx, p, d).ok, false);
    const s = w.player("Sid", { mode: "spectator" });
    giveFilm(w, s, { frames: 1 });
    const before = ui.shown.length;
    dark.open(s, { slot: 0 });
    await settle();
    assert.equal(ui.shown.length, before, "a Spectator sees no form");
});

test("no film → the handbook's darkroom chapter (ENGINE.book.openChapter); several films → the chooser; the queue refusing → 'Camera busy, try again'", async () => {
    const calls = [];
    const saved = ENGINE.book.openChapter;
    implement("book", { openChapter: (player, chapter) => calls.push([player.id, chapter]) });
    try {
        const w = fakeWorld(), ui = fakeUi();
        const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 3 });
        const p = w.player();
        dark.open(p, { slot: 0 });
        await settle();
        assert.deepEqual(calls, [[p.id, "darkroom"]]);
        assert.equal(ui.shown.length, 0);
        giveFilm(w, p, { frames: 2, slot: 3 });
        giveFilm(w, p, { frames: 1, slot: 7 });
        p.selected = 0;
        ui.answers.push((f) => ({ canceled: false, selection: 1 }));
        dark.open(p, { slot: 0 });
        await settle();
        assert.equal(ui.shown.length, 2, "the chooser, then D1 of the chosen film");
        assert.deepEqual(ui.shown[0].buttons.map((b) => render(b.text)), ["Exposed Film ∙ frames: 2 ∙ Alex", "Exposed Film ∙ frames: 1 ∙ Alex"]);
        assert.equal(bodyLines(ui.shown[1].body)[0], "Exposed Film ∙ frames: 1 ∙ Alex");
        // the queue refuses
        const w2 = fakeWorld(), ui2 = fakeUi();
        const dark2 = createDarkroom(w2.ctx, ui2, { viewer: () => undefined, nameOf, day: () => 3 });
        const q = w2.player();
        giveFilm(w2, q, { frames: 1, modes: ["plain"] });
        q.inv.splice(1, 3, ...COLOR_SET());
        w2.refuseQueue();
        ui2.answers.push(press(KEYS.btnDevelop));
        dark2.open(q, { slot: 0 });
        await settle();
        assert.deepEqual(w2.msgs.map((m) => m.key), [KEY_BUSY]);
    } finally {
        implement("book", { openChapter: saved });
    }
});

test("[Develop] re-validates at the press: the page changed since it was shown → 'Something changed', no job", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 3 });
    const p = w.player();
    giveFilm(w, p, { frames: 2, modes: ["plain"] });
    p.inv.splice(1, 3, ...COLOR_SET());
    ui.answers.push((f) => { p.inv[1] = null; return press(KEYS.btnDevelop)(f); });
    dark.open(p, { slot: 0 });
    await settle();
    assert.equal(w.queued.length, 0);
    assert.deepEqual(w.msgs.map((m) => m.key), [DARK_MSG.changed]);
});

test("[Discard the film] on an all-blank film: re-validated, the film item removed, its roll deleted, a confirmation", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 3 });
    const p = w.player();
    const { roll } = giveFilm(w, p, { frames: 2, slot: 5 });
    p.selected = 5;
    deleteFrames(w.store, roll, [0, 1]);
    // the roll record outlives its frames until the discard (copies: their frames were developed elsewhere)
    ui.answers.push(press(KEYS.btnDiscard));
    dark.open(p, { slot: 5 });
    await settle();
    assert.equal(p.inv[5], null);
    assert.equal(rollInfo(w.store, roll), undefined);
    assert.deepEqual(w.msgs.map((m) => m.key), [KEY_DISCARDED]);
});

test("[View negatives] hands the film to the viewers with a way back to D1 ([Darkroom Table])", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const opened = [];
    const viewer = {
        openNegativesOf: (player, o) => opened.push({ player: player.id, ...o }),
        claim: (player) => { const c = w.ctx.session(player).c; c.flow = (c.flow ?? 0) + 1; return c.flow; },
        alive: (player, token) => w.ctx.session(player).c.flow === token,
    };
    const dark = createDarkroom(w.ctx, ui, { viewer: () => viewer, nameOf, day: () => 3 });
    const p = w.player();
    const { roll } = giveFilm(w, p, { frames: 2, slot: 2 });
    p.selected = 2;
    ui.answers.push(press(KEYS.btnNegatives));
    dark.open(p, { slot: 2 });
    await settle();
    assert.equal(opened.length, 1);
    assert.equal(opened[0].roll, roll);
    assert.equal(opened[0].slot, 2);
    opened[0].table();
    await settle();
    assert.equal(ui.shown.length, 2, "D1 again");
    assert.equal(bodyLines(ui.shown[1].body)[0], "Exposed Film ∙ frames: 2 ∙ Alex");
});

test("the job's handlers: released with an error or by the watchdog → 'Something changed'; a player who left gets nothing committed", () => {
    const w = fakeWorld();
    const p = w.player();
    const h = developHandlers(w.ctx);
    for (const reason of ["watchdog", "left", "done"]) h.released({ playerId: p.id, data: {} }, reason);
    assert.deepEqual(w.msgs.map((m) => m.key), [DARK_MSG.changed]);
    const { roll } = giveFilm(w, p, { frames: 1, modes: ["plain"] });
    const job = { playerId: "nobody", data: developData({ roll, filmSlot: 0, frames: [{ i: 0, process: "color" }] }, { by: "x", byId: "y", day: 1 }) };
    h.start(job);
    while (!h.done(job)) h.step(job);
    h.finish(job);
    assert.equal(rollInfo(w.store, roll).frames.size, 1, "nothing committed for a player who is gone");
    assert.deepEqual(h.progress(job), { translate: "filmcam.msg.dark.developing", with: { rawtext: [{ text: "100%" }] } });
});

test("the commit's last actionbar line is 'Snapshots developed: 3' — 'Developing… N%' no longer stays until it fades (the real work queue and actionbar arbiter)", async () => {
    const w = fakeWorld(), ui = fakeUi();
    // the player's actionbar as main.js drives it: one arbiter state; whatever render() returns is sent to the client
    const ab = createActionbar();
    const sent = [];
    const t = { tick: 5000, ms: 0 };
    const send = () => {
        const c = renderActionbar(ab, t.tick);
        if (c !== undefined) sent.push(c);
    };
    const intervals = new Map(), deferred = [];
    let nextId = 1;
    const q = createQueueEngine({
        now: () => t.tick,
        clock: () => (t.ms += 1), // every clock read costs 1 ms: the 20 ms slice ends after ~20 rows, the job spans ticks
        runInterval: (fn) => { const id = nextId++; intervals.set(id, fn); return id; },
        clearRun: (id) => intervals.delete(id),
        run: (fn) => deferred.push(fn),
        error: (where, e) => w.errors.push([where, String(e)]),
        dbg: () => {},
        settings: { get: () => ({ captureLoad: "normal" }) },
        actionbar: { progress: (_p, content) => { setProgress(ab, content, t.tick); send(); } },
        playerById: (id) => w.players.get(id),
        on: () => () => {},
        queue: undefined,
    });
    w.ctx.queue = q;
    w.ctx.now = () => t.tick;
    w.ctx.msg = (pl, key, args = [], opts = {}) => {
        w.msgs.push({ p: pl.id, key, args, opts });
        postMessage(ab, tr(key, ...args), t.tick, opts.hold, opts.soft === true);
        send();
    };
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 2 });
    const p = w.player();
    giveFilm(w, p, { frames: 3, modes: ["plain"], slot: 0 });
    p.inv.splice(1, 3, ...COLOR_SET());
    ui.answers.push(press(KEYS.btnDevelop));
    dark.open(p, { slot: 0 });
    await settle();
    assert.equal(q.jobOf(p.id)?.kind, "develop");
    let ticks = 0;
    while (q.running() && ticks < 400) {
        t.tick += 1;
        ticks += 1;
        for (const fn of [...intervals.values()]) fn();
        while (deferred.length) deferred.shift()();
        send(); // main.js renders every player's actionbar every tick
    }
    assert.equal(q.running(), false, "the job finished");
    assert.equal(snapsOf(p).length, 3);
    const progress = sent.filter((c) => c?.translate === "filmcam.msg.dark.developing");
    assert.ok(progress.length >= 3 && ticks >= 3, `the progress line showed over several ticks (${progress.length} lines, ${ticks} ticks)`);
    assert.deepEqual(sent.at(-1), tr(DARK_MSG.done, "3"), "the last line the client got: 'Snapshots developed: 3'");
    // later ticks: the message is held, refreshed, then left to fade — no progress line ever comes back
    const n = sent.length;
    for (let k = 0; k <= MESSAGE_HOLD_TICKS + 60; k++) {
        t.tick += 1;
        send();
    }
    assert.ok(sent.slice(n).every((c) => JSON.stringify(c) === JSON.stringify(tr(DARK_MSG.done, "3"))), JSON.stringify(sent.slice(n)));
    assert.deepEqual(w.chats.map((c) => [c.key, c.args]), [[DARK_MSG.done, ["3"]]], "and in chat as before");
    assert.deepEqual(w.errors, []);
});

// ── review fixes: damaged records, another player's film, a job still queued, the cursor ───────────────────────
const snapsOf = (p) => p.inv.filter((x) => x && x.typeId.startsWith("filmcam:snapshot_"));
const btnKeys = (form) => form.buttons.map((b) => b.text.translate);
const count = (p, id) => p.inv.reduce((n, x) => n + (x?.typeId === id ? x.amount : 0), 0);

test("the damage log: add / has / forget a roll; the oldest entries go first beyond its size", () => {
    const log = createDamageLog(3);
    log.add("aaaaaaaa", 1);
    log.add("aaaaaaaa", 4);
    log.add("bbbbbbbb", 0);
    assert.ok(log.has("aaaaaaaa", 1) && log.has("aaaaaaaa", 4) && log.has("bbbbbbbb", 0) && !log.has("aaaaaaaa", 0));
    log.forget("aaaaaaaa");
    assert.ok(!log.has("aaaaaaaa", 1) && !log.has("aaaaaaaa", 4) && log.has("bbbbbbbb", 0));
    for (let i = 0; i < 5; i++) log.add("cccccccc", i);
    assert.equal(log.size, 3);
    assert.ok(!log.has("bbbbbbbb", 0) && log.has("cccccccc", 4), "the oldest went first");
    assert.ok(DAMAGE_LOG_MAX >= 192, "never smaller than the film store (FILM_STORE_MAX 192 frames)");
});

test("a record that does not decode: the job skips and logs it, the commit develops the rest and says 'Damaged frames: 1'; D1 then never plans or charges it and, once it is all that is left, KEEPS it — 'They stay on the film…' and [View negatives] alone, no [Discard the film]", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const damaged = createDamageLog();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 4, damaged });
    const p = w.player();
    const { roll } = giveFilm(w, p, { frames: 3, modes: ["plain"], slot: 0 });
    const future = JSON.stringify({ v: 9, h: {}, px: "W9:" });
    w.store.kv.set(frameKey(roll, 1), future);
    p.inv.splice(1, 3, ...COLOR_SET());
    ui.answers.push(press(KEYS.btnDevelop));
    dark.open(p, { slot: 0 });
    await settle();
    assert.deepEqual(ui.shown[0].buttons[0].text, { translate: KEYS.btnDevelop, with: { rawtext: [{ text: "3" }] } }, "nothing known yet: the plan reads no record");
    w.runJob();
    assert.deepEqual(snapsOf(p).map((s) => JSON.parse(s.dp[SNAP_DP]).fr).sort(), [0, 2]);
    assert.deepEqual(parseFilmData(p.inv[0].dp[FILM_DP]).fr, [1], "the film keeps the damaged frame (in its own slot: it did not empty)");
    assert.equal(w.store.kv.get(frameKey(roll, 1)), future, "the record is kept: it may be a newer version's");
    assert.ok(damaged.has(roll, 1), "logged for the next plan");
    assert.deepEqual(w.chats.map((c) => [c.key, c.args]), [[DARK_MSG.done, ["2"]], [KEY_DAMAGED, ["1"]]]);
    assert.deepEqual(w.msgs.map((m) => [m.key, m.args]), [[DARK_MSG.done, ["2"]]], "no 'Something changed': the actionbar says 'Snapshots developed: 2'");
    // D1 again: the damaged frame is all that is left — its record exists, so the film is kept (v0.1.2 offered
    // [Discard the film] as the only button here, and it deleted a newer version's frames with the roll)
    ui.answers.push(press(KEYS.btnDiscard)); // there is no such button: the press closes the form
    dark.open(p, { slot: 0 });
    await settle();
    assert.deepEqual(bodyLines(ui.shown[1].body), ["Exposed Film ∙ frames: 1 ∙ Alex", "Damaged frames: 1", "They stay on the film: a newer Film Camera version may develop them"]);
    assert.deepEqual(btnKeys(ui.shown[1]), [KEYS.btnNegatives]);
    assert.deepEqual(parseFilmData(p.inv[0].dp[FILM_DP]).fr, [1], "the film is still there with its frame");
    assert.deepEqual([...rollInfo(w.store, roll).frames], [1], "the roll too");
    assert.equal(w.store.kv.get(frameKey(roll, 1)), future, "and the record, byte for byte");
    assert.equal(damaged.has(roll, 1), true);
    assert.deepEqual(w.msgs.map((m) => m.key), [DARK_MSG.done], "the develop's 'Snapshots developed: 2' and nothing else");
    assert.deepEqual(w.errors, []);
});

test("a damaged frame the viewers found first is never planned or charged and keeps the film; a film whose only frame turns out damaged in the job → 'Damaged frames: 1' (not 'Something changed'), nothing consumed, then the film is kept: [View negatives] alone", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const damaged = createDamageLog();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 4, damaged });
    const p = w.player();
    const { roll } = giveFilm(w, p, { frames: 3, modes: ["plain"], slot: 0 });
    damaged.add(roll, 1); // the negatives viewer could not decode it
    p.inv.splice(1, 3, ...COLOR_SET());
    ui.answers.push(press(KEYS.btnDevelop));
    dark.open(p, { slot: 0 });
    await settle();
    assert.deepEqual(bodyLines(ui.shown[0].body), [
        "Exposed Film ∙ frames: 3 ∙ Alex", "Process: As shot", "∙ Full color — frames: 2", "Costs: Red Dye ×1, Yellow Dye ×1, Blue Dye or Lapis Lazuli ×1",
        "You have everything.", "Damaged frames: 1",
    ]);
    assert.deepEqual(ui.shown[0].buttons[0].text.with.rawtext, [{ text: "2" }], "[Develop snapshots: 2]");
    assert.deepEqual(w.queued[0].job.data.frames.map((f) => f.i), [0, 2]);
    w.runJob();
    assert.deepEqual(snapsOf(p).map((s) => JSON.parse(s.dp[SNAP_DP]).fr).sort(), [0, 2]);
    assert.deepEqual(parseFilmData(p.inv[0].dp[FILM_DP]).fr, [1], "the last snapshot did not replace the film: frame 2 is still on it");
    assert.deepEqual([...rollInfo(w.store, roll).frames], [1]);
    // the job finds the damage itself (after a restart the log is empty)
    const w2 = fakeWorld(), ui2 = fakeUi();
    const damaged2 = createDamageLog();
    const dark2 = createDarkroom(w2.ctx, ui2, { viewer: () => undefined, nameOf, day: () => 4, damaged: damaged2 });
    const q = w2.player();
    const f2 = giveFilm(w2, q, { frames: 1, modes: ["plain"] });
    w2.store.kv.set(frameKey(f2.roll, 0), "{broken");
    q.inv.splice(1, 3, ...COLOR_SET());
    ui2.answers.push(press(KEYS.btnDevelop));
    dark2.open(q, { slot: 0 });
    await settle();
    w2.runJob();
    assert.deepEqual(w2.msgs.map((m) => [m.key, m.args, m.opts]), [[KEY_DAMAGED, ["1"], REFUSE_SOUND]]);
    assert.deepEqual(q.inv[1], item("minecraft:red_dye", 2), "nothing consumed");
    assert.equal(snapsOf(q).length, 0);
    assert.deepEqual(parseFilmData(q.inv[0].dp[FILM_DP]).fr, [0]);
    dark2.open(q, { slot: 0 });
    await settle();
    assert.deepEqual(bodyLines(ui2.shown[1].body), ["Exposed Film ∙ frames: 1 ∙ Alex", "Damaged frames: 1", "They stay on the film: a newer Film Camera version may develop them"]);
    assert.deepEqual(btnKeys(ui2.shown[1]), [KEYS.btnNegatives], "no [Discard the film]: the record exists");
    assert.equal(w2.store.kv.get(frameKey(f2.roll, 0)), "{broken", "kept byte for byte");
    assert.deepEqual(w2.errors, []);
});

test("another player's film (spec §14 film store): player 2 develops player 1's frames — snap.dev names the developer, the header the photographer", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 21 });
    const alex = w.player("Alex"), blake = w.player("Blake");
    const { roll } = giveFilm(w, alex, { frames: 2, modes: ["plain"], slot: 0 });
    blake.inv[4] = alex.inv[0]; // handed over (a chest, a drop): the frames follow the roll id
    alex.inv[0] = null;
    blake.selected = 4;
    blake.inv.splice(5, 3, ...COLOR_SET());
    ui.answers.push(press(KEYS.btnDevelop));
    dark.open(blake, { slot: 4 });
    await settle();
    assert.equal(bodyLines(ui.shown[0].body)[0], "Exposed Film ∙ frames: 2 ∙ Alex", "the film names its photographer");
    w.runJob();
    const snaps = snapsOf(blake);
    assert.equal(snaps.length, 2);
    for (const s of snaps) {
        const d = decodeSnapshot(s.dp[SNAP_DP], s.dp[PIC_DP]);
        assert.ok(d.ok);
        assert.deepEqual(d.snap.dev, { by: "Blake", byId: blake.id, day: 21 }, "developed by Blake");
        assert.equal(d.snap.h.by, "Alex", "shot by Alex");
        assert.equal(d.snap.h.byId, alex.id);
    }
    assert.equal(rollInfo(w.store, roll), undefined, "the emptied film's roll is deleted");
    assert.deepEqual(w.errors, []);
});

test("a develop job waiting behind another player's job says 'Developing… wait for the snapshots' (soft) at once; D1 meanwhile says the same and offers only [View negatives]; afterwards D1 is back to normal", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 4 });
    const p = w.player();
    giveFilm(w, p, { frames: 1, modes: ["plain"], slot: 0 });
    giveFilm(w, p, { frames: 1, modes: ["plain"], slot: 6 });
    p.inv.splice(1, 3, ...COLOR_SET());
    w.blockQueue();
    ui.answers.push(press(KEYS.btnDevelop));
    dark.open(p, { slot: 0 });
    await settle();
    assert.equal(w.queued.length, 1, "queued behind the other job");
    assert.deepEqual(w.msgs.map((m) => [m.key, m.opts]), [[KEY_WAIT, { soft: true, hold: WAIT_HOLD_TICKS }]]);
    assert.equal(WAIT_HOLD_TICKS >= 400, true, "the hint stands at least 20 s (longer waits: page D1 says the same line)");
    // the table again while the job waits: no develop button that would only say 'Camera busy'
    dark.open(p, { slot: 0 });
    await settle();
    assert.deepEqual(bodyLines(ui.shown[1].body), ["Exposed Film ∙ frames: 1 ∙ Alex", "Developing… wait for the snapshots"]);
    assert.deepEqual(btnKeys(ui.shown[1]), [KEYS.btnNegatives]);
    w.unblockQueue();
    w.runJob();
    assert.equal(snapsOf(p).length, 1);
    dark.open(p, { slot: 0 });
    await settle();
    assert.equal(ui.shown.length, 3);
    assert.deepEqual(btnKeys(ui.shown[2]), [KEYS.btnDevelop, KEYS.btnChange, KEYS.btnNegatives], "the other film (slot 6): D1 as usual");
    // nobody ahead: no hint (the job's progress line comes on the next tick)
    const w2 = fakeWorld(), ui2 = fakeUi();
    const dark2 = createDarkroom(w2.ctx, ui2, { viewer: () => undefined, nameOf, day: () => 4 });
    const q = w2.player();
    giveFilm(w2, q, { frames: 1, modes: ["plain"] });
    q.inv.splice(1, 3, ...COLOR_SET());
    ui2.answers.push(press(KEYS.btnDevelop));
    dark2.open(q, { slot: 0 });
    await settle();
    assert.equal(w2.queued.length, 1);
    assert.deepEqual(w2.msgs, []);
});

test("the cursor: an item carried there keeps a slot free at the commit — with room for exactly the snapshots the commit is refused, nothing consumed; an empty or unreadable cursor counts 0", () => {
    const setup = () => {
        const w = fakeWorld();
        const p = w.player();
        const { roll } = giveFilm(w, p, { frames: 2, modes: ["plain"], slot: 0 });
        p.inv.splice(1, 3, ...COLOR_SET()); // one portion: no stack empties
        for (let i = 4; i < 36; i++) p.inv[i] = item("minecraft:dirt", 64);
        p.inv[35] = null; // one free slot + the film's own slot = room for two
        const d = developData({ roll, filmSlot: 0, frames: [{ i: 0, process: "color" }, { i: 1, process: "color" }] }, { by: p.name, byId: p.id, day: 1 });
        while (!developDone(d)) developStep(w.ctx, d);
        return { w, p, d };
    };
    const a = setup();
    const r = commitDevelop(a.w.ctx, a.p, a.d, { carried: () => 1 });
    assert.deepEqual(r, { ok: false, reason: "capacity" });
    assert.deepEqual(a.w.msgs.map((m) => m.key), [DARK_MSG.changed]);
    assert.equal(snapsOf(a.p).length, 0, "nothing delivered");
    assert.equal(count(a.p, "minecraft:red_dye"), 2, "nothing consumed");
    const b = setup();
    assert.equal(commitDevelop(b.w.ctx, b.p, b.d, { carried: () => 0 }).ok, true);
    assert.equal(snapsOf(b.p).length, 2);
    const c = setup();
    const rc = commitDevelop(c.w.ctx, c.p, c.d, { carried: () => { throw new Error("no cursor component"); } });
    assert.equal(rc.ok, true, "an unreadable cursor counts as empty (as before)");
    assert.deepEqual(c.w.errors, [], "no engine error for it");
    // through the handlers, as the engine wires them
    const e = setup();
    const h = developHandlers(e.w.ctx, { carried: () => 1 });
    h.finish({ playerId: e.p.id, data: e.d });
    assert.deepEqual(e.w.msgs.map((m) => m.key), [DARK_MSG.changed]);
});

// ── v0.2: a film still in the camera ───────────────────────────────────────────
const camPress = (slot = 0) => ({ slot, tick: 1, source: "block", action: "table", kind: "camera" });

test("a held camera's film (v0.2): D1 for its shot frames; the snapshots are added, the camera keeps the film and its next frame, the frames are marked developed, the roll stays", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 4 });
    const p = w.player();
    const { roll, camId, film } = giveCamera(w, p, { shot: 3, slot: 0 });
    p.inv.splice(1, 3, ...COLOR_SET());
    ui.answers.push(press(KEYS.btnDevelop));
    dark.open(p, camPress(0));
    await settle();
    assert.equal(ui.shown.length, 1);
    const lines = bodyLines(ui.shown[0].body);
    assert.equal(lines[0], "Film in the camera ∙ frames: 3 ∙ Alex");
    assert.deepEqual(lines.slice(1, 3), ["Process: As shot", "∙ Full color — frames: 3"], lines.join(" | "));
    assert.equal(w.queued.length, 1);
    assert.equal(w.queued[0].job.data.camId, camId, "the job knows the camera");
    assert.equal(w.queued[0].job.data.roll, roll);
    w.runJob();
    const snaps = p.inv.filter((x) => x && x.typeId.startsWith("filmcam:snapshot_"));
    assert.equal(snaps.length, 3);
    assert.ok(snaps.every((sn) => decodeSnapshot(sn.dp[SNAP_DP], sn.dp[PIC_DP]).format === "P2"));
    assert.deepEqual(snaps.map((sn) => JSON.parse(sn.dp[SNAP_DP]).fr).sort(), [0, 1, 2]);
    assert.equal(p.inv[0].typeId, ITEM_CAMERA, "the camera stays in its slot");
    const cam = camOf(p);
    assert.deepEqual({ ...cam.film }, { ...film, dev: [0, 1, 2] }, "the film stays loaded: n (the next frame) and m unchanged, dev set");
    assert.ok(rollInfo(w.store, roll), "the roll stays: the camera keeps shooting onto it");
    assert.deepEqual([...rollInfo(w.store, roll).frames], [], "the developed records are deleted");
    assert.equal(rollInfo(w.store, roll).next, 3, "the next frame index stays 3");
    assert.deepEqual(["minecraft:red_dye", "minecraft:yellow_dye", "minecraft:blue_dye"].map((id) => p.inv.reduce((n, x) => n + (x?.typeId === id ? x.amount : 0), 0)), [1, 1, 1]);
    assert.deepEqual(w.chats, [{ p: p.id, key: DARK_MSG.done, args: ["3"] }]);
    assert.deepEqual(w.sounds, [{ p: p.id, id: DONE_SOUND }]);
    assert.deepEqual(w.errors, []);
    // tapping again: nothing left → 'Nothing to develop yet', no form
    dark.open(p, camPress(0));
    await settle();
    assert.equal(ui.shown.length, 1);
    assert.deepEqual(w.msgs.at(-1), { p: p.id, key: KEY_NOTHING, args: [], opts: REFUSE_SOUND });
});

test("a camera's film: developed frames are never planned; a frame with neither a record nor a capture is blank — counted ('Blank frames: 1'), never planned; nothing to develop → 'Nothing to develop yet'; the film never empties into a snapshot", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 1 });
    const p = w.player("Cam", { mode: "creative" });
    // frames 0 developed, 1 and 2 stored, 3 lost (no record, no capture job)
    giveCamera(w, p, { shot: 4, stored: 3, dev: [0], slot: 2 });
    p.selected = 2;
    ui.answers.push(press(KEYS.btnDevelop));
    dark.open(p, camPress(2));
    await settle();
    const lines = bodyLines(ui.shown[0].body);
    assert.equal(lines[0], "Film in the camera ∙ frames: 3 ∙ Cam", "frames not developed yet: 1, 2, 3");
    assert.deepEqual(lines.slice(1, 3), ["Process: As shot", "∙ Full color — frames: 2"], "only the stored ones: " + lines.join(" | "));
    assert.ok(lines.includes("Blank frames: 1"), "the page says why 3 frames give 2 snapshots (v0.1.x counted the lost frame with no explanation): " + lines.join(" | "));
    assert.deepEqual(w.queued[0].job.data.frames.map((f) => f.i), [1, 2]);
    w.runJob();
    assert.deepEqual(camOf(p, 2).film.dev, [0, 1, 2]);
    assert.equal(camOf(p, 2).film.n, 4);
    // frame 3 has no record and nothing exposes it: nothing to develop
    dark.open(p, camPress(2));
    await settle();
    assert.equal(ui.shown.length, 1);
    assert.equal(w.msgs.at(-1).key, KEY_NOTHING);
    // a camera with no frame at all: the same message
    const w2 = fakeWorld(), ui2 = fakeUi();
    const dark2 = createDarkroom(w2.ctx, ui2, { viewer: () => undefined, nameOf, day: () => 1 });
    const p2 = w2.player();
    giveCamera(w2, p2, { shot: 0 });
    dark2.open(p2, camPress(0));
    await settle();
    assert.equal(ui2.shown.length, 0);
    assert.equal(w2.msgs.at(-1).key, KEY_NOTHING);
});

test("v0.2 [Develop] while the player's own captures are still exposing (a child shoots and runs to the table): no 'Camera busy' — the frames being exposed are planned and charged with the rest, the develop job is queued beside the captures (perKind 1: the queue runs them first) and says 'Developing… wait for the snapshots'; stored by then they are developed, a lost one is dropped and not charged", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 1 });
    const p = w.player("Kid");
    // five frames shot: 0 and 1 stored, 2–4 still being exposed (three capture jobs of the player in the queue)
    const { roll } = giveCamera(w, p, { shot: 5, stored: 2, slot: 0 });
    for (const i of [2, 3, 4]) w.exposing(p, roll, i);
    p.inv.splice(1, 3, item("minecraft:red_dye", 2), item("minecraft:yellow_dye", 2), item("minecraft:blue_dye", 2));
    ui.answers.push(press(KEYS.btnDevelop));
    dark.open(p, camPress(0));
    await settle();
    assert.deepEqual(bodyLines(ui.shown[0].body).slice(0, 4), [
        "Film in the camera ∙ frames: 5 ∙ Kid", "Process: As shot", "∙ Full color — frames: 5", "Costs: Red Dye\u00a0×2, Yellow Dye\u00a0×2, Blue Dye or Lapis Lazuli\u00a0×2",
    ], "all five frames, two portions: the frames still exposing count");
    assert.ok(!bodyLines(ui.shown[0].body).some((l) => l.startsWith("Blank frames")), "a frame being exposed is not blank");
    assert.deepEqual([ui.shown[0].buttons[0].text.translate, render(ui.shown[0].buttons[0].text.with)], [KEYS.btnDevelop, "5"], "[Develop snapshots: 5]");
    assert.equal(w.queued.length, 1, "the develop job is queued — the old one-job-per-player enqueue was refused: 'Camera busy, try again'");
    assert.deepEqual([w.queued[0].perKind, w.queued[0].perPlayer], [DEVELOP_PER_PLAYER, undefined], "asked per kind: the player's captures do not count against their development");
    assert.equal(DEVELOP_PER_PLAYER, 1, "one develop job per player, beside up to 3 captures");
    assert.deepEqual(w.queued[0].job.data.frames.map((f) => f.i), [0, 1, 2, 3, 4]);
    assert.deepEqual(w.msgs.map((m) => [m.key, m.opts]), [[KEY_WAIT, { soft: true, hold: WAIT_HOLD_TICKS }]], "behind the captures: the wait line, never 'Camera busy'");
    // the table again meanwhile: 'Developing… wait' and no second develop job (the captures are ahead of the develop job:
    // jobOf alone would name a capture)
    dark.open(p, camPress(0));
    await settle();
    assert.deepEqual(bodyLines(ui.shown[1].body), ["Film in the camera ∙ frames: 5 ∙ Kid", "Developing… wait for the snapshots"]);
    assert.deepEqual(btnKeys(ui.shown[1]), [KEYS.btnNegatives]);
    assert.equal(w.queued.length, 1);
    // the captures finish first (the queue runs captures before developments): frames 2 and 3 are stored, frame 4 was lost
    for (const i of [2, 3]) {
        assert.ok(commitStoreFrame(w.store, { roll, itemN: i, frame: encodeStoreFrame(header({ by: p.name, byId: p.id }), sceneWords(i)), by: p.name, byId: p.id, playerId: p.id, playerName: p.name, now: w.t.now }).ok);
    }
    w.exposed();
    w.runJob();
    assert.equal(snapsOf(p).length, 4, "frames 0–3 developed");
    assert.deepEqual(camOf(p).film.dev, [0, 1, 2, 3]);
    assert.equal(camOf(p).film.n, 5);
    assert.deepEqual([p.inv[1]?.amount, p.inv[2]?.amount, p.inv[3]?.amount], [1, 1, 1], "four frames: one portion — the lost frame is not charged");
    assert.equal(w.chats.at(-1).key, DARK_MSG.done);
    assert.deepEqual(w.chats.at(-1).args, ["4"]);
    assert.deepEqual(w.errors, []);
    // an Exposed Film on the table while the player's captures (of the roll in their camera) still expose: queued too
    const w2 = fakeWorld(), ui2 = fakeUi();
    const dark2 = createDarkroom(w2.ctx, ui2, { viewer: () => undefined, nameOf, day: () => 1 });
    const q = w2.player("Kid");
    const f2 = giveFilm(w2, q, { frames: 2, modes: ["plain"] });
    deleteFrames(w2.store, f2.roll, [1]); // frame 2 of this film is blank…
    q.inv.splice(1, 3, ...COLOR_SET());
    for (const i of [0, 1, 2]) w2.exposing(q, "0therr0ll", i); // …and a capture of ANOTHER roll at the same index changes nothing
    ui2.answers.push(press(KEYS.btnDevelop));
    dark2.open(q, { slot: 0 });
    await settle();
    assert.ok(bodyLines(ui2.shown[0].body).includes("Blank frames: 1"), "only captures of this roll count: " + bodyLines(ui2.shown[0].body).join(" | "));
    assert.equal(w2.queued.length, 1);
    assert.deepEqual(w2.queued[0].job.data.frames.map((f) => f.i), [0]);
    assert.deepEqual(w2.msgs.map((m) => m.key), [KEY_WAIT]);
});

test("a camera's film: shooting goes on between the press and the commit — the commit marks dev on the camera as it is now (n and m kept)", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 1 });
    const p = w.player("Cam", { mode: "creative" });
    const { roll } = giveCamera(w, p, { shot: 2 });
    ui.answers.push(press(KEYS.btnDevelop));
    dark.open(p, camPress(0));
    await settle();
    // a new frame is committed meanwhile (area S: n + 1, m extended), and the camera moves to slot 7
    const frame = encodeStoreFrame(header({ mode: "night", zoom: 2, by: p.name, byId: p.id }), sceneWords(2));
    assert.ok(commitStoreFrame(w.store, { roll, itemN: 2, frame, by: p.name, byId: p.id, playerId: p.id, playerName: p.name, now: w.t.now }).ok);
    const cam = camOf(p);
    p.inv[0].dp[CAM_DP] = serializeCam({ ...cam, film: { ...cam.film, n: 3, m: cam.film.m + "n2" } });
    p.inv[7] = p.inv[0];
    p.inv[0] = null;
    w.runJob();
    const now = camOf(p, 7);
    assert.equal(now.film.n, 3, "the new frame is kept");
    assert.equal(now.film.m, "p1p1n2");
    assert.deepEqual(now.film.dev, [0, 1], "the two developed frames marked; the new one is not");
    assert.deepEqual([...rollInfo(w.store, roll).frames], [2], "only the developed records deleted");
    assert.equal(p.inv.filter((x) => x?.typeId.startsWith("filmcam:snapshot_")).length, 2);
    assert.deepEqual(w.errors, []);
});

test("a camera's film: the camera gone before the commit → 'Something changed', nothing consumed, nothing marked, the records kept; capacity counts no film slot", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 1 });
    const p = w.player();
    const { roll } = giveCamera(w, p, { shot: 2 });
    p.inv.splice(1, 3, ...COLOR_SET());
    ui.answers.push(press(KEYS.btnDevelop));
    dark.open(p, camPress(0));
    await settle();
    const gone = p.inv[0];
    p.inv[0] = null;
    w.runJob();
    assert.equal(w.msgs.at(-1).key, DARK_MSG.changed);
    assert.equal(p.inv.filter((x) => x?.typeId.startsWith("filmcam:snapshot_")).length, 0);
    assert.equal(p.inv[1].amount, 2, "nothing consumed");
    assert.deepEqual([...rollInfo(w.store, roll).frames], [0, 1]);
    assert.ok(!parseCam(gone.dp[CAM_DP]).film.dev, "nothing marked");
    // capacity: 3 frames, the inventory full but for 2 slots → 'Room for snapshots: 2' (an Exposed Film would give its own slot)
    const w2 = fakeWorld(), ui2 = fakeUi();
    const dark2 = createDarkroom(w2.ctx, ui2, { viewer: () => undefined, nameOf, day: () => 1 });
    const p2 = w2.player("Full", { mode: "creative" });
    giveCamera(w2, p2, { shot: 3 });
    for (let k = 3; k < 36; k++) p2.inv[k] = item("minecraft:dirt", 64);
    dark2.open(p2, camPress(0));
    await settle();
    const lines = bodyLines(ui2.shown[0].body);
    assert.ok(lines.includes("Room for snapshots: 2"), lines.join(" | "));
    assert.deepEqual(d1Buttons(planDarkroom({ film: { v: 1, roll: "r0ll0001", cap: 12, shot: 3, by: "", byId: "", fr: [0, 1, 2], m: "" }, filmSlot: 0, hasFrame: () => true, slots: p2.inv.map((x) => (x ? { typeId: x.typeId, amount: x.amount } : null)), creative: true, camera: true })).map((b) => b.text.with?.rawtext?.[0]?.text).filter(Boolean), ["2"], "[Develop snapshots: 2]");
});

test("a held camera with nothing to develop now: an Exposed Film in the inventory is developed instead (v0.1's table); without one 'Nothing to develop yet', never the handbook", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const chapter = [];
    const saved = ENGINE.book.openChapter;
    implement("book", { openChapter: (pl, c) => chapter.push(c) });
    try {
        const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 1 });
        const p = w.player("Cam", { mode: "creative" });
        giveCamera(w, p, { shot: 2, dev: [0, 1] }); // everything developed already
        giveFilm(w, p, { frames: 2, slot: 6 });
        dark.open(p, camPress(0));
        await settle();
        assert.equal(ui.shown.length, 1);
        assert.equal(bodyLines(ui.shown[0].body)[0], "Exposed Film ∙ frames: 2 ∙ Cam", "the Exposed Film's D1");
        p.inv[6] = null;
        dark.open(p, camPress(0));
        await settle();
        assert.equal(ui.shown.length, 1, "no form");
        assert.equal(w.msgs.at(-1).key, KEY_NOTHING);
        assert.deepEqual(chapter, [], "the handbook is for a table tapped without any film");
    } finally {
        implement("book", { openChapter: saved });
    }
});

test("a camera without a film keeps v0.1's table (the exposed film, or the handbook); [View negatives] for a camera's film opens its frames with a way back", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const opened = [];
    const viewer = { openNegativesOf: (pl, o) => opened.push(["negatives", o]), openCameraFramesOf: (pl, o) => opened.push(["camera", o]), claim: () => 1, alive: () => true };
    const dark = createDarkroom(w.ctx, ui, { viewer: () => viewer, nameOf, day: () => 1 });
    const p = w.player("Cam", { mode: "creative" });
    p.inv[0] = { typeId: ITEM_CAMERA, amount: 1, dp: {} }; // no film
    const { roll: filmRoll } = giveFilm(w, p, { frames: 2, slot: 4 });
    dark.open(p, camPress(0));
    await settle();
    assert.equal(bodyLines(ui.shown[0].body)[0], "Exposed Film ∙ frames: 2 ∙ Cam", "the only exposed film, as in v0.1");
    // a camera with a film: [View negatives] → its frames
    const { roll, camId } = giveCamera(w, p, { shot: 1, slot: 0 });
    ui.answers.push(press(KEYS.btnNegatives));
    dark.open(p, camPress(0));
    await settle();
    assert.equal(opened.length, 1);
    assert.equal(opened[0][0], "camera");
    assert.deepEqual({ ...opened[0][1], table: typeof opened[0][1].table }, { camId, roll, slot: 0, table: "function" });
    opened[0][1].table(); // [Darkroom Table]: back to the camera's D1
    await settle();
    assert.equal(bodyLines(ui.shown.at(-1).body)[0], "Film in the camera ∙ frames: 1 ∙ Cam");
    void filmRoll;
});

test("the darkroom's actionbar lines fit the iPad's width (≤ 48 characters in EN and RU), 'Nothing to develop yet' included", () => {
    const lines = [
        tr(KEY_NOTHING), tr(KEY_BUSY), tr(DARK_MSG.changed), tr(DARK_MSG.done, "12"), tr(KEY_DAMAGED, "12"), tr(KEY_WAIT),
        tr("filmcam.msg.dark.developing", "100%"), tr(KEY_DISCARDED),
    ];
    for (const line of lines) {
        for (const code of /** @type {const} */ (["en_US", "ru_RU"])) {
            assert.ok(lineWidth(line, code) <= ACTIONBAR_MAX, `${line.translate} ${code}: "${renderLine(line, code)}" is ${lineWidth(line, code)} characters`);
        }
    }
    assert.equal(renderLine(tr(KEY_NOTHING), "en_US"), "Nothing to develop yet");
});

// ── review round (v0.2): what the tests above could not catch ──────────────────
test("a camera's D1 with nothing to develop (back from its frames by [Darkroom Table], or the frames went meanwhile): 'Nothing to develop yet', the damaged count, only [View negatives]", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const damaged = createDamageLog();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 1, damaged });
    const p = w.player("Cam", { mode: "creative" });
    // three shot frames: 0 developed, 1 stored but known damaged, 2 lost (no record, nothing exposes it)
    const { roll, camId } = giveCamera(w, p, { shot: 3, stored: 2, dev: [0] });
    dark.reopen(p, { slot: 0, roll, camId }, null); // what the viewer's [Darkroom Table] calls
    await settle();
    assert.equal(ui.shown.length, 1, "D1 is shown (a tap on the table would not: it says so on the actionbar)");
    assert.deepEqual(bodyLines(ui.shown[0].body), ["Film in the camera ∙ frames: 2 ∙ Cam", "Process: As shot", "∙ Full color — frames: 1", "Creative mode: developing is free", "Blank frames: 1"],
        "frame 2 has a record: it can be developed; the lost frame 3 is counted as blank");
    damaged.add(roll, 1);
    dark.reopen(p, { slot: 0, roll, camId }, null);
    await settle();
    assert.deepEqual(bodyLines(ui.shown[1].body), ["Film in the camera ∙ frames: 2 ∙ Cam", "Nothing to develop yet", "Blank frames: 1", "Damaged frames: 1", "They stay on the film: a newer Film Camera version may develop them"]);
    assert.deepEqual(btnKeys(ui.shown[1]), [KEYS.btnNegatives], "no develop button, no [Discard the film]: the film is in the camera");
    // every frame developed: the page says so too, without a damaged line
    const w2 = fakeWorld(), ui2 = fakeUi();
    const dark2 = createDarkroom(w2.ctx, ui2, { viewer: () => undefined, nameOf, day: () => 1 });
    const p2 = w2.player();
    const c2 = giveCamera(w2, p2, { shot: 2, dev: [0, 1] });
    dark2.reopen(p2, { slot: 0, roll: c2.roll, camId: c2.camId }, null);
    await settle();
    assert.deepEqual(bodyLines(ui2.shown[0].body), ["Film in the camera ∙ frames: 0 ∙ Alex", "Nothing to develop yet"]);
    assert.deepEqual(btnKeys(ui2.shown[0]), [KEYS.btnNegatives]);
    assert.deepEqual([...w.errors, ...w2.errors], []);
});

test("the dev marks are a read-modify-write of the camera AS IT IS at the write (area S's rule for every camera write): fields this build doesn't know, on the camera and on its film, survive it", async () => {
    const w = fakeWorld(), ui = fakeUi();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 1 });
    const p = w.player("Cam", { mode: "creative" });
    giveCamera(w, p, { shot: 2 });
    // ctx.items.updateCam hands the writer the parsed camera; a later build's parser may hand it more
    const real = w.ctx.items.updateCam;
    /** @type {any[]} */
    const wrote = [];
    w.ctx.items.updateCam = (s, fn) => real(s, (c) => {
        const next = fn({ ...c, later: 7, film: { ...c.film, extra: "x" } });
        wrote.push(next);
        return next;
    });
    ui.answers.push(press(KEYS.btnDevelop));
    dark.open(p, camPress(0));
    await settle();
    w.runJob();
    assert.equal(wrote.length, 1, "one camera write");
    assert.equal(wrote[0].later, 7, "an unknown camera field is kept");
    assert.equal(wrote[0].film.extra, "x", "an unknown film field is kept");
    assert.deepEqual(wrote[0].film.dev, [0, 1]);
    assert.deepEqual({ n: wrote[0].film.n, m: wrote[0].film.m }, { n: 2, m: "p1p1" }, "n and m untouched");
    assert.deepEqual(camOf(p).film.dev, [0, 1]);
    assert.deepEqual(w.errors, []);
});

// ── v0.2: captures before developments — the develop job set aside and resumed (the REAL work queue) ─────────────────
/**
 * A fake world whose ctx.queue is the real queue engine and whose actionbar is the real arbiter (one player's): a tick
 * runs the queue's interval, the deferred calls and the actionbar render, as main.js does.
 */
function realQueueWorld() {
    const w = fakeWorld();
    const ab = createActionbar();
    const sent = [];
    const t = Object.assign(w.t, { tick: w.t.now, ms: 0 }); // t.now (the fixtures' clock) follows t.tick
    const send = () => {
        const c = renderActionbar(ab, t.tick);
        if (c !== undefined) sent.push({ tick: t.tick, c });
    };
    const intervals = new Map(), deferred = [];
    let nextId = 1;
    const q = createQueueEngine({
        now: () => t.tick,
        clock: () => (t.ms += w.stepMs), // every clock read costs 1 ms: a 20-ms develop slice is ~20 steps, an 80×60 frame ~3 ticks
        runInterval: (fn) => { const id = nextId++; intervals.set(id, fn); return id; },
        clearRun: (id) => intervals.delete(id),
        run: (fn) => deferred.push(fn),
        error: (where, e) => w.errors.push([where, String(e)]),
        dbg: () => {},
        settings: { get: () => ({ captureLoad: "normal" }) },
        actionbar: { progress: (pl, content) => { if (pl?.id === w.watch) { setProgress(ab, content, t.tick); send(); } } },
        playerById: (id) => w.players.get(id),
        on: () => () => {},
        queue: undefined,
    });
    w.ctx.queue = q;
    w.ctx.now = () => t.tick;
    w.ctx.msg = (pl, key, args = [], opts = {}) => {
        w.msgs.push({ p: pl.id, key, args, opts });
        if (pl.id !== w.watch) return;
        postMessage(ab, tr(key, ...args), t.tick, opts.hold, opts.soft === true);
        send();
    };
    const tick = () => {
        t.tick += 1;
        t.now = t.tick;
        for (const fn of [...intervals.values()]) fn();
        while (deferred.length) deferred.shift()();
        send();
    };
    /** A capture job of `ticks` ticks (20 ms a tick at 1 ms per clock read every 16 rays: 20 units a tick). */
    const capture = (player, ticks, log) => {
        let done = 0;
        return q.enqueue({
            playerId: player.id, kind: "capture", reserve: 1, perKind: 3, keepOnLeave: true, data: { roll: "0therr0ll", i: 0 },
            handlers: { step: () => { done += 1; return 16; }, done: () => done >= 20 * ticks, finish() {}, released: (j, reason) => log.push([t.tick, j.jobId, reason]) },
        });
    };
    return Object.assign(w, { q, tick, sent, capture, watch: "", stepMs: 1 });
}

test("v0.2 captures before developments at the table (the REAL work queue and actionbar): frames shot while a film develops — the developer's own and another player's — are finished at once, the development stands aside in the middle of a frame and goes on where it stopped: its snapshots are byte-identical to an undisturbed development's, the ingredients are taken once, 'Developing… N%' stays on the actionbar meanwhile and never goes back, never 'Something changed'", async () => {
    /** [Develop] on a camera's five frames; `shots`: at which of the job's own ticks captures are enqueued. */
    const run = async (shots) => {
        const w = realQueueWorld(), ui = fakeUi();
        const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 3 });
        const p = w.player("Kid"), other = w.player("Guest");
        w.watch = p.id;
        const { roll } = giveCamera(w, p, { shot: 5, slot: 0 });
        p.inv.splice(1, 3, ...COLOR_SET());
        ui.answers.push(press(KEYS.btnDevelop));
        dark.open(p, camPress(0));
        await settle();
        const job = w.q.jobOf(p.id);
        assert.equal(job?.kind, "develop");
        const d = job.data;
        const clog = [], seen = [];
        let ticks = 0, devTicks = 0;
        const snap = () => JSON.stringify([d.k, d.cur ? d.cur.n : -1, d.results.size]);
        while (w.q.running() && ticks < 600) {
            const due = shots[devTicks];
            if (due && !due.done) {
                due.done = true;
                // mid-frame: a frame is half developed when the shutter comes
                seen.push({ at: devTicks, k: d.k, row: d.cur?.n, results: d.results.size });
                for (const who of due.who) {
                    const r = w.capture(who === "kid" ? p : other, due.ticks, clog);
                    assert.equal(r.ok, true, `a capture of ${who} is accepted while the film develops`);
                }
            }
            const before = snap();
            const activeBefore = w.q.status().active?.kind;
            w.tick();
            ticks += 1;
            const st = w.q.status();
            if (snap() !== before) devTicks += 1;
            else if (activeBefore || st.active) {
                // a tick in which the development did nothing: a capture had the slot, the development stood aside or waited
                assert.ok(st.active?.kind === "capture" || clog.some((x) => x[0] === w.t.tick), `tick ${ticks}: the development stood still without a capture running`);
            }
            // standing aside: a capture has the slot (or has just left it: the development gets it back on the next tick)
            if (st.aside) assert.deepEqual([st.aside.jobId, st.aside.kind, st.active?.kind ?? "capture"], [job.jobId, "develop", "capture"]);
        }
        assert.equal(w.q.running(), false, "everything finished");
        return { w, p, roll, clog, seen, ticks, devTicks, snaps: snapsOf(p).map((x) => [x.typeId, x.dp[SNAP_DP], x.dp[PIC_DP]]) };
    };
    const plain = await run({});
    assert.equal(plain.snaps.length, 5);
    assert.ok(plain.devTicks >= 10, `the undisturbed development spans ticks (${plain.devTicks})`);
    // shots at its 2nd, 5th and 9th tick: the developer's own, the guest's, and both at once (three ticks each)
    const shot = await run({ 2: { who: ["kid"], ticks: 3 }, 5: { who: ["guest"], ticks: 3 }, 9: { who: ["kid", "guest", "kid"], ticks: 3 } });
    assert.deepEqual(shot.seen.map((x) => x.results).every((n) => n < 5), true);
    assert.ok(shot.seen.some((x) => x.row > 0 && x.row < H), `at least one shot came in the middle of a frame (${JSON.stringify(shot.seen)})`);
    assert.deepEqual(shot.clog.map((x) => x[2]), ["done", "done", "done", "done", "done"], "every frame shot meanwhile was finished");
    assert.equal(shot.devTicks, plain.devTicks, "the development did the same work in the same number of its own ticks");
    assert.equal(shot.ticks, plain.ticks + 5 * 3, "…and ended later by exactly the captures' ticks: it never ran beside one, never repeated a step");
    assert.deepEqual(shot.snaps, plain.snaps, "the same five snapshots, byte for byte: nothing was started again");
    const p = shot.p;
    assert.deepEqual(["minecraft:red_dye", "minecraft:yellow_dye", "minecraft:blue_dye"].map((id) => count(p, id)), [0, 0, 0], "two portions taken, once");
    assert.deepEqual(camOf(p).film.dev, [0, 1, 2, 3, 4]);
    assert.deepEqual(shot.w.chats.map((c) => [c.key, c.args]), [[DARK_MSG.done, ["5"]]]);
    assert.ok(!shot.w.msgs.some((m) => m.key === DARK_MSG.changed), "never 'Something changed'");
    assert.deepEqual(shot.w.errors, []);
    // the actionbar: 'Developing… N%' from the job's first tick to its commit — the number never goes back and the line
    // never drops out while the job stands aside (it is the only line until 'Snapshots developed: 5'); standing aside it
    // reads 'Developing… N% ∙ paused while frames finish' at the number it stopped at (v0.2 texts round: the retail
    // walk's child on the host would think the table stuck while the guest shoots), and the plain line again once resumed
    const DEV = ["filmcam.msg.dark.developing", "filmcam.dark.developing_paused"];
    const progOf = (/** @type {any} */ run) => run.w.sent.map((x) => x.c).filter((c) => DEV.includes(c?.translate))
        .map((c) => ({ paused: c.translate === DEV[1], v: parseInt(c.with.rawtext[0].text, 10) }));
    const lines = shot.w.sent.map((x) => x.c);
    const prog = progOf(shot), pct = prog.map((x) => x.v);
    assert.ok(pct.length >= 5 && pct.every((v, k) => k === 0 || v >= pct[k - 1]), `rising: ${pct}`);
    assert.deepEqual(lines.at(-1), tr(DARK_MSG.done, "5"));
    assert.ok(lines.every((c) => DEV.includes(c?.translate) || JSON.stringify(c) === JSON.stringify(tr(DARK_MSG.done, "5"))), "no other line, no empty bar");
    const resumed = prog.filter((x, k) => k > 0 && !x.paused && prog[k - 1].paused).length;
    assert.equal(resumed, 3, `three stretches aside (the shots at its 2nd, 5th and 9th tick), each paused, then the plain line again: ${JSON.stringify(prog)}`);
    assert.ok(prog.every((x, k) => !x.paused || (k > 0 && x.v === prog[k - 1].v)), "paused at the number it had reached: it stands still");
    assert.equal(prog.at(-1)?.paused, false, "the last progress line before 'Snapshots developed' is the running one");
    assert.ok(!progOf(plain).some((x) => x.paused), "an undisturbed development never reads 'paused'");
});

test("v0.2 the invariant at the table (the REAL work queue): [Develop] while three of the player's frames still expose and the other player keeps shooting — the development does not take its first step before the three captures enqueued before it are released and their frames stored, however long it waited (far past its patience); every frame shot meanwhile is finished too", async () => {
    const w = realQueueWorld(), ui = fakeUi();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 3 });
    const p = w.player("Kid"), other = w.player("Guest");
    w.watch = p.id;
    const { roll } = giveCamera(w, p, { shot: 5, stored: 2, slot: 0 });
    p.inv.splice(1, 3, ...COLOR_SET());
    // three captures of the player's frames 2–4 are in the queue; each stores its frame when it is done (85 ticks each:
    // 255 ticks, longer than a development's patience)
    const clog = [];
    const mine = [2, 3, 4].map((i) => {
        let done = 0;
        return w.q.enqueue({
            playerId: p.id, kind: "capture", reserve: 1, perKind: 3, data: { roll, i },
            handlers: {
                step: () => { done += 1; return 16; }, done: () => done >= 20 * 85,
                finish() { assert.ok(commitStoreFrame(w.store, { roll, itemN: i, frame: encodeStoreFrame(header({ by: p.name, byId: p.id }), sceneWords(i)), by: p.name, byId: p.id, playerId: p.id, playerName: p.name, now: w.t.tick }).ok); },
                released: (j, reason) => clog.push([w.t.tick, `mine${i}`, reason]),
            },
        });
    });
    assert.ok(mine.every((r) => r.ok));
    w.tick();
    ui.answers.push(press(KEYS.btnDevelop));
    dark.open(p, camPress(0));
    await settle();
    const job = w.q.jobsOf(p.id).find((j) => j.kind === "develop");
    assert.ok(job, "the development is accepted beside the three captures");
    assert.deepEqual(job.data.frames.map((f) => f.i), [0, 1, 2, 3, 4], "it planned the frames still being exposed");
    assert.deepEqual(w.msgs.map((m) => m.key), [KEY_WAIT]);
    let firstStep, shots = 0;
    const glog = [];
    const t0 = w.t.tick;
    for (let k = 0; k < 400 && w.q.running(); k++) {
        if (k % 80 === 5 && k < 200) {
            assert.ok(w.capture(other, 4, glog).ok, `the guest's shot at tick ${k} is accepted`);
            shots += 1;
        }
        const before = job.data.k + (job.data.cur ? 1 : 0) + job.data.results.size;
        w.tick();
        if (firstStep === undefined && job.data.k + (job.data.cur ? 1 : 0) + job.data.results.size !== before) {
            firstStep = w.t.tick;
            assert.deepEqual(clog.map((x) => x[1]), ["mine2", "mine3", "mine4"], "its first step: the three captures enqueued before it are released");
            assert.ok([2, 3, 4].every((i) => hasFrame(w.store, roll, i)), "…and their frames are in the store");
        }
    }
    assert.ok(firstStep !== undefined && firstStep > clog[2][0], "it started after them");
    assert.ok(firstStep - t0 > DEVELOP_PATIENCE_TICKS, `it had waited ${firstStep - t0} ticks: past its patience, and still not before those three`);
    assert.ok(shots >= 3 && glog.length === shots && glog.every((x) => x[2] === "done"), `the guest's ${shots} frames were all finished (${glog.map((x) => x[2])})`);
    assert.equal(w.q.running(), false);
    assert.equal(snapsOf(p).length, 5, "five snapshots: the three frames it waited for among them");
    assert.deepEqual(camOf(p).film.dev, [0, 1, 2, 3, 4]);
    assert.ok(!w.msgs.some((m) => m.key === DARK_MSG.changed));
    assert.deepEqual(w.errors, []);
});

test("the percentage of a development: nine tenths of a frame for its drawing, the last for its text, 100 only when no frame is left — also of a picture that takes more steps than counted on", () => {
    const at = (/** @type {number} */ k, /** @type {any} */ cur, n = 1) => developPercent(/** @type {any} */ ({ frames: Array(n).fill({}), k, cur }));
    const draw = (/** @type {number} */ n) => ({ stage: "draw", n, size: DRAW_STEPS }), store = (/** @type {number} */ n) => ({ stage: "store", n, size: STORE_STEPS });
    assert.deepEqual([at(0, null), at(0, draw(0)), at(0, draw(DRAW_STEPS / 2)), at(0, draw(DRAW_STEPS)), at(0, draw(9 * DRAW_STEPS))], [0, 0, 45, 89, 89]);
    assert.deepEqual([at(0, store(0)), at(0, store(STORE_STEPS / 2)), at(0, store(9 * STORE_STEPS)), at(1, null)], [90, 95, 99, 100]);
    assert.deepEqual([at(3, null, 12), at(3, draw(DRAW_STEPS), 12), at(3, store(0), 12), at(11, store(9 * STORE_STEPS), 12), at(0, null, 0)], [25, 32, 32, 99, 100]);
});

test("v0.2 texts round: the develop job's progress line — 'Developing… 40%' while it runs, 'Developing… 40% ∙ paused while frames finish' while it stands aside for captures (core/queue.js isAside: asideTick set), the same number; ≤ 48 characters in both languages", () => {
    const data = { frames: [{ i: 0 }, { i: 1 }], k: 0, cur: null, results: new Map(), n: 2 };
    const job = /** @type {any} */ ({ jobId: "j", playerId: "p", kind: "develop", asideTick: undefined, data });
    const run = developProgress(job);
    assert.equal(run.translate, KEY_DEVELOPING);
    job.asideTick = 120;
    const paused = developProgress(job);
    assert.equal(paused.translate, KEY_DEVELOPING_PAUSED);
    assert.deepEqual(paused.with, run.with, "the same number: it stands still");
    job.asideTick = undefined; // resumed (core/queue.js resume clears asideTick)
    assert.equal(developProgress(job).translate, KEY_DEVELOPING, "the plain line again");
    // the handlers the queue calls use it
    assert.equal(developHandlers(/** @type {any} */ ({})).progress?.({ ...job, asideTick: 5 })?.translate, KEY_DEVELOPING_PAUSED);
    for (const code of /** @type {const} */ (["en_US", "ru_RU"])) {
        const at = (/** @type {string} */ pct) => ({ translate: KEY_DEVELOPING_PAUSED, with: { rawtext: [{ text: pct }] } });
        assert.ok(lineWidth(at("100%"), code) <= ACTIONBAR_MAX, `${code}: "${renderLine(at("100%"), code)}"`);
    }
    assert.equal(renderLine({ translate: KEY_DEVELOPING_PAUSED, with: { rawtext: [{ text: "40%" }] } }, "en_US"), "Developing… 40% ∙ paused while frames finish");
    assert.equal(renderLine({ translate: KEY_DEVELOPING_PAUSED, with: { rawtext: [{ text: "40%" }] } }, "ru_RU"), "Проявка… 40% ∙ пауза, пока кадры готовятся");
});

// ── v0.3: films of the new drawing (F1) at the table ─────────────────────────────────────────────────────────────────
/** Recorded films (photo_golden.mjs says what they are): { view, h, px }. */
const PHOTOS = JSON.parse(readFileSync(new URL("./fixtures/photo_v03.json", import.meta.url), "utf8")).films;
const photoOf = (view) => PHOTOS.find((f) => f.view === view);
const runSteps = (steps) => { for (;;) { const s = steps.next(); if (s.done) return s.value; } };
/** An Exposed Film whose frames are recorded films of 0.3, frame i that of views[i] (`px`: another text for a frame; `modes`: how each was shot; `header`: other fields of its header). */
function givePhotos(w, p, views, o = {}) {
    const roll = newRollId(w.store, w.rng);
    let m = "";
    views.forEach((view, i) => {
        const f = photoOf(view), mode = o.modes?.[i] ?? "plain";
        const frame = encodeFilmRecord({ ...f.h, ...o.header, mode }, o.px?.[i] ?? f.px);
        assert.ok(commitStoreFrame(w.store, { roll, itemN: i, frame, by: p.name, byId: p.id, playerId: p.id, playerName: p.name, now: w.t.now }).ok);
        m += LETTER[mode] + zoomCode(1);
    });
    const film = { v: 1, roll, cap: FILM_CAP, shot: views.length, by: p.name, byId: p.id, t0: 1, t1: 2, fr: [...views.keys()], m };
    p.inv[o.slot ?? 0] = { typeId: ITEM_EXPOSED, amount: 1, dp: { [FILM_DP]: serializeFilm(film) }, lore: filmLore(film) };
    return { roll, film };
}
const picOf = (s) => ({ snap: s.dp[SNAP_DP], pic: s.dp[PIC_DP] });
const byFrame = (p) => new Map(snapsOf(p).map((s) => [JSON.parse(s.dp[SNAP_DP]).fr, s]));

test("v0.3 a film of the new drawing: a step of its drawing or of its text at a time, 90 % for the drawing and 10 for the text; the snapshot holds the P3 picture that core/photo makes of that film in the room the snapshot's own fields leave", () => {
    const w = fakeWorld(), p = w.player();
    const { roll } = givePhotos(w, p, ["pond", "forest"]);
    const d = developData({ roll, filmSlot: 0, frames: [{ i: 0, process: "color" }, { i: 1, process: "color" }] }, { by: p.name, byId: p.id, day: 9 });
    const costs = [], stages = new Set();
    let ms = 100, last = 0, stored = 0;
    while (!developDone(d)) {
        ms += 0.5;
        w.t.now += 1;
        assert.equal(developStep(w.ctx, d, { measured: (c) => costs.push(c) }, () => ms), 0, "a develop step casts no ray");
        const pct = developPercent(d), inFrame = pct * 2 - 100 * d.k;
        assert.ok(pct >= last, `${last} % then ${pct} %`);
        last = pct;
        if (d.cur) {
            stages.add(d.cur.stage);
            assert.ok(d.cur.stage === "draw" ? inFrame <= 91 : inFrame >= 89 && inFrame < 101, `${d.cur.stage}: ${inFrame} % of its frame`);
            if (d.cur.stage === "store") stored += 1;
        }
    }
    assert.deepEqual([...stages], ["draw", "store"]);
    assert.ok(stored > 100, `the text too is written in steps (${stored})`);
    assert.equal(last, 100);
    for (const [i, view] of ["pond", "forest"].entries()) {
        const r = d.results.get(i), f = photoOf(view), got = decodeSnapshot(r.snap, r.pic);
        assert.ok(got.ok && got.format === "P3", view);
        assert.deepEqual(JSON.parse(r.snap).h, f.h, "the film's own header, its size and its setting with it");
        assert.deepEqual(JSON.parse(r.snap).dev, { by: p.name, byId: p.id, day: 9 });
        const drawn = runSteps(developSteps(f.px, f.h, "color")), size = settingOf(f.h.set).picture;
        assert.deepEqual([drawn.w, drawn.h], [...size]);
        const room = P3_ROOM - utf8Bytes(r.snap);
        assert.equal(r.pic, runSteps(packSteps(drawn.codes, drawn.w, drawn.h, room)).pic, "that picture, packed into that room");
        assert.ok(utf8Bytes(r.snap) + r.pic.length <= P3_ROOM);
        assert.equal(runSteps(openPictureSteps(r.pic)).w, size[0]);
    }
    assert.equal(costs.length, 2, "what each picture cost, for the status page");
    for (const c of costs) assert.ok(c.developTicks > 1000 && c.developMs === c.developTicks / 2, JSON.stringify(c));
    assert.deepEqual(w.errors, []);
});

test("v0.3 the room a picture has is counted in bytes: Cyrillic names take two a letter", () => {
    const w = fakeWorld(), p = w.player(), by = "Фотограф Александр", rooms = [];
    const { roll } = givePhotos(w, p, ["forest"], { header: { by, who: [["Екатерина", 900], ["Константин", 500]] } });
    const d = developData({ roll, filmSlot: 0, frames: [{ i: 0, process: "color" }] }, { by, byId: p.id, day: 9 });
    const pack = function* (codes, pw, ph, room) { rooms.push(room); return yield* packSteps(codes, pw, ph, room); };
    while (!developDone(d)) developStep(w.ctx, d, { pack });
    const { snap, pic } = d.results.get(0);
    assert.ok(utf8Bytes(snap) > snap.length + 50, "a snapshot whose letters and bytes differ");
    assert.deepEqual(rooms, [P3_ROOM - utf8Bytes(snap)]);
    assert.ok(utf8Bytes(snap) + pic.length <= P3_ROOM);
    assert.deepEqual(w.errors, []);
});

test("v0.3 twelve films of the new drawing through the real table and work queue on a slow host: the job names its twelve frames (units), so the watchdog gives each its time — 2,400 ticks for all would end it —, and every picture is that of its film; status() tells the last one's cost", async () => {
    const w = realQueueWorld(), ui = fakeUi();
    w.stepMs = 2.5; // a 20-ms slice is 8 steps
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 3 });
    assert.deepEqual(dark.status(), { last: null });
    const p = w.player("Kid");
    w.watch = p.id;
    const views = ["pond", "made", "torches", "pond", "cave", "blocks", "pond", "c", "made", "shore", "torches", "pond"];
    const { roll } = givePhotos(w, p, views);
    p.inv.splice(1, 3, ...[item("minecraft:red_dye", 3), item("minecraft:yellow_dye", 3), item("minecraft:blue_dye", 3)]);
    ui.answers.push(press(KEYS.btnDevelop));
    dark.open(p, { slot: 0 });
    await settle();
    assert.deepEqual(w.q.jobs().map((j) => [j.kind, j.units]), [["develop", 12]]);
    let ticks = 0;
    while (w.q.running() && ticks < 20000) { w.tick(); ticks += 1; }
    assert.ok(ticks > 2400, `longer than one frame may take (${ticks} ticks)`);
    const got = byFrame(p);
    assert.deepEqual([...got.keys()].sort((a, b) => a - b), views.map((_v, i) => i));
    const alone = new Map();
    for (const [i, view] of views.entries()) {
        const { snap, pic } = picOf(got.get(i));
        if (!alone.has(view)) { const f = photoOf(view), c = runSteps(developSteps(f.px, f.h, "color")); alone.set(view, runSteps(packSteps(c.codes, c.w, c.h, P3_ROOM - utf8Bytes(snap))).pic); }
        assert.equal(pic, alone.get(view), `frame ${i}, ${view}`);
    }
    assert.equal(rollInfo(w.store, roll), undefined, "the emptied film's records are gone");
    assert.equal(count(p, "minecraft:red_dye"), 0, "three portions");
    const { last } = dark.status();
    assert.ok(last && last.developTicks > 100 && last.developTicks < 400, JSON.stringify(last));
    assert.ok(last.developMs > last.developTicks * 15 && last.developMs < last.developTicks * 25, `script time of a job that fills its 20 ms a tick: ${JSON.stringify(last)}`);
    assert.deepEqual(w.errors, []);
});

test("v0.3 a development of a new film set aside for captures goes on in the middle of its drawing: the same picture, no step twice", async () => {
    const run = async (shots) => {
        const w = realQueueWorld(), ui = fakeUi();
        const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 3 });
        const p = w.player("Kid"), other = w.player("Guest");
        givePhotos(w, p, ["torches", "pond"]);
        p.inv.splice(1, 3, ...COLOR_SET());
        ui.answers.push(press(KEYS.btnDevelop));
        dark.open(p, { slot: 0 });
        await settle();
        const d = w.q.jobOf(p.id).data, log = [], cut = [];
        let ticks = 0;
        while (w.q.running() && ticks < 2000) {
            if (shots.includes(ticks)) { cut.push([d.k, d.cur?.stage]); assert.ok(w.capture(other, 4, log).ok); }
            w.tick();
            ticks += 1;
        }
        assert.deepEqual(w.errors, []);
        return { ticks, cut, log, snaps: snapsOf(p).map(picOf) };
    };
    const plain = await run([]);
    const cut = await run([30, 90, plain.ticks - 40, plain.ticks + 11]);
    assert.equal(plain.snaps.length, 2);
    assert.equal(cut.log.length, 4);
    assert.ok(cut.cut.filter(([, stage]) => stage === "draw").length >= 3, JSON.stringify(cut.cut));
    assert.deepEqual(cut.snaps, plain.snaps);
    assert.equal(cut.ticks, plain.ticks + 4 * 4, "later by the captures' own ticks alone");
});

test("v0.3 a damaged film of the new drawing goes into the damage log and stays: its record, its place on the film, nothing paid for it; the others are developed", async () => {
    const w = fakeWorld(), ui = fakeUi(), damaged = createDamageLog();
    const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 4, damaged });
    const p = w.player();
    const px = photoOf("made").px, broken = px.slice(0, 300) + (px[300] === "a" ? "b" : "a") + px.slice(301);
    const { roll } = givePhotos(w, p, ["pond", "made"], { px: { 1: broken } });
    const kept = w.store.kv.get(frameKey(roll, 1));
    p.inv.splice(1, 3, ...COLOR_SET());
    ui.answers.push(press(KEYS.btnDevelop));
    dark.open(p, { slot: 0 });
    await settle();
    w.runJob();
    assert.deepEqual([...byFrame(p).keys()], [0]);
    assert.ok(damaged.has(roll, 1) && !damaged.has(roll, 0));
    assert.deepEqual(parseFilmData(p.inv[0].dp[FILM_DP]).fr, [1], "it stays on the film");
    assert.equal(w.store.kv.get(frameKey(roll, 1)), kept, "and in the store as it was");
    assert.deepEqual(w.chats.map((c) => [c.key, c.args]), [[DARK_MSG.done, ["1"]], [KEY_DAMAGED, ["1"]]]);
    assert.deepEqual(w.errors, [], "a damaged film is no error of ours");
    // a film all of whose frames are damaged: said so, nothing taken
    const w2 = fakeWorld(), p2 = w2.player();
    const { roll: r2 } = givePhotos(w2, p2, ["made"], { px: { 0: broken } });
    p2.inv.splice(1, 3, ...COLOR_SET());
    const d = developData({ roll: r2, filmSlot: 0, frames: [{ i: 0, process: "color" }] }, { by: "x", byId: "y", day: 1 });
    while (!developDone(d)) developStep(w2.ctx, d);
    assert.deepEqual(commitDevelop(w2.ctx, p2, d), { ok: false, reason: "damaged" });
    assert.equal(count(p2, "minecraft:red_dye"), 2);
    assert.ok(hasFrame(w2.store, r2, 0));
});

test("v0.3 a frame whose picture can't be made — a process the drawing does not know (a RangeError from developSteps), any other throw — stays on the film unpaid, is no damaged frame, and the next one is developed", () => {
    const w = fakeWorld(), p = w.player(), damaged = createDamageLog();
    const { roll } = givePhotos(w, p, ["pond", "pond", "pond"], { modes: ["plain", "night", "thermal"] });
    p.inv.splice(1, 5, ...COLOR_SET(), item("filmcam:night_developer", 1), item("filmcam:ir_developer", 1));
    const d = developData({ roll, filmSlot: 0, frames: [{ i: 1, process: "night" }, { i: 2, process: "ir" }, { i: 0, process: "color" }] }, { by: p.name, byId: p.id, day: 1 });
    const draw = function* (px, h, process, size) {
        if (process === "night") throw new RangeError("developSteps: night");
        if (process === "ir") { yield; yield; throw new TypeError("in the middle"); }
        return yield* developSteps(px, h, process, size);
    };
    while (!developDone(d)) developStep(w.ctx, d, { damaged, draw });
    assert.deepEqual([1, 2].map((i) => d.results.get(i).skip), ["encode", "encode"]);
    assert.equal(w.errors.length, 2, "both are logged");
    assert.ok(w.errors[0][0].includes("(night)") && w.errors[0][1].includes("developSteps: night"), JSON.stringify(w.errors[0]));
    const r = commitDevelop(w.ctx, p, d, { damaged });
    assert.ok(r.ok && JSON.stringify(r.developed) === "[0]", JSON.stringify(r));
    assert.deepEqual(parseFilmData(p.inv[0].dp[FILM_DP]).fr, [1, 2]);
    assert.ok([1, 2].every((i) => hasFrame(w.store, roll, i) && !damaged.has(roll, i)));
    assert.deepEqual(["minecraft:red_dye", "filmcam:night_developer", "filmcam:ir_developer"].map((id) => count(p, id)), [1, 1, 1]);
});

test("v0.3 the commit makes every item before it takes anything: the third one throws → its developer stays, its frame stays on the film, the other two are given; every one throws → nothing is taken", () => {
    const setup = (bad) => {
        const w = fakeWorld(), p = w.player(), { newSnapshot } = w.ctx.items, order = [];
        const { roll } = giveFilm(w, p, { frames: 3, zooms: [1] }); // plain, night, thermal
        p.inv.splice(1, 5, ...COLOR_SET(), item("filmcam:night_developer", 1), item("filmcam:ir_developer", 1));
        w.ctx.items.newSnapshot = (it) => {
            order.push(["made", count(p, "minecraft:red_dye")]);
            if (bad.includes(it.typeId)) throw new RangeError("no such item");
            return newSnapshot(it);
        };
        const d = developData({ roll, filmSlot: 0, frames: [{ i: 0, process: "color" }, { i: 1, process: "night" }, { i: 2, process: "ir" }] }, { by: p.name, byId: p.id, day: 1 });
        while (!developDone(d)) developStep(w.ctx, d);
        return { w, p, roll, order, r: commitDevelop(w.ctx, p, d) };
    };
    const DYES = ["minecraft:red_dye", "minecraft:yellow_dye", "minecraft:blue_dye", "filmcam:night_developer", "filmcam:ir_developer"];
    const a = setup([SNAPSHOT_IDS.ir]);
    assert.ok(a.r.ok && JSON.stringify(a.r.developed) === "[0,1]", JSON.stringify(a.r));
    assert.deepEqual(DYES.map((id) => count(a.p, id)), [1, 1, 1, 0, 1], "colour and night paid, the infrared developer kept");
    assert.deepEqual(a.order.map((x) => x[1]), [2, 2, 2], "each item was made with every dye still there");
    assert.deepEqual(snapsOf(a.p).map((s) => s.typeId).sort(), [SNAPSHOT_IDS.color, SNAPSHOT_IDS.night].sort());
    assert.deepEqual(parseFilmData(a.p.inv[0].dp[FILM_DP]).fr, [2], "the film is still in its slot, with that frame");
    assert.ok(hasFrame(a.w.store, a.roll, 2));
    assert.deepEqual(a.w.errors.map((e) => e[1]), ["RangeError: no such item"]);
    const b = setup([SNAPSHOT_IDS.color, SNAPSHOT_IDS.night, SNAPSHOT_IDS.ir]);
    assert.equal(b.r.ok, false);
    assert.deepEqual(DYES.map((id) => count(b.p, id)), [2, 2, 2, 1, 1]);
    assert.deepEqual(parseFilmData(b.p.inv[0].dp[FILM_DP]).fr, [0, 1, 2]);
    assert.equal(snapsOf(b.p).length, 0);
});

test("a snapshot that cannot be given, refused or by an error: it and those after it stay on the film and in the store, the one before it is developed", () => {
    for (const how of ["refused", "throws"]) {
        const w = fakeWorld(), p = w.player(), { give } = w.ctx.items;
        const { roll } = giveFilm(w, p, { frames: 4, modes: ["plain"], zooms: [1] });
        p.inv.splice(1, 3, ...COLOR_SET());
        const d = developData({ roll, filmSlot: 0, frames: [0, 1, 2].map((i) => ({ i, process: "color" })) }, { by: p.name, byId: p.id, day: 1 });
        while (!developDone(d)) developStep(w.ctx, d);
        let calls = 0;
        w.ctx.items.give = (/** @type {any} */ to, /** @type {any} */ stack) => {
            calls += 1;
            if (calls !== 2) return give(to, stack);
            if (how === "throws") throw new Error("no room");
            return false;
        };
        const r = commitDevelop(w.ctx, p, d);
        assert.ok(r.ok && JSON.stringify(r.developed) === "[0]", `${how}: ${JSON.stringify(r)}`);
        assert.equal(calls, 2, `${how}: the third is not tried`);
        assert.deepEqual([...byFrame(p).keys()], [0], how);
        assert.deepEqual(parseFilmData(p.inv[0].dp[FILM_DP]).fr, [1, 2, 3], how);
        assert.deepEqual([0, 1, 2, 3].map((i) => hasFrame(w.store, roll, i)), [false, true, true, true], how);
        assert.deepEqual(w.chats.map((c) => [c.key, c.args]), [[DARK_MSG.done, ["1"]]], how);
        assert.equal(w.errors.length, how === "throws" ? 1 : 0, how);
    }
});

test("v0.3 the world closes in the middle of a development: nothing was taken and nothing is lost — opened again, the film develops from its start to the same pictures", async () => {
    const start = async (w) => {
        const ui = fakeUi(), p = [...w.players.values()][0];
        const dark = createDarkroom(w.ctx, ui, { viewer: () => undefined, nameOf, day: () => 3 });
        ui.answers.push(press(KEYS.btnDevelop));
        dark.open(p, { slot: 0 });
        await settle();
        return p;
    };
    const w = realQueueWorld(), p0 = w.player("Kid");
    const { roll } = givePhotos(w, p0, ["pond", "made"]);
    p0.inv.splice(1, 3, ...COLOR_SET());
    const before = JSON.stringify(p0.inv), records = () => [0, 1].map((i) => w.store.kv.get(frameKey(roll, i)));
    const kept = records();
    await start(w);
    const d = w.q.jobOf(p0.id).data;
    for (let k = 0; k < 100; k++) w.tick();
    assert.ok(d.k === 1 && d.cur && d.results.size === 1, "one picture is made, the second in work");
    assert.equal(JSON.stringify(p0.inv), before);
    assert.deepEqual(records(), kept);
    // the game starts again: a new queue, the same world and player
    const again = realQueueWorld(), p1 = again.player("Kid");
    p1.inv = JSON.parse(before);
    again.ctx.store = loadStore(w.store.kv, w.t.now).store;
    await start(again);
    for (let k = 0; k < 1000 && again.q.running(); k++) again.tick();
    const got = byFrame(p1);
    assert.deepEqual([...got.keys()].sort(), [0, 1]);
    assert.equal(picOf(got.get(0)).pic, d.results.get(0).pic, "the picture made before the world closed");
    assert.equal(count(p1, "minecraft:red_dye"), 1, "paid once");
    assert.deepEqual(again.errors, []);
});

test("v0.3 a picture in work is let go when its job ends, whatever ends it", () => {
    const w = fakeWorld(), p = w.player();
    const { roll } = givePhotos(w, p, ["pond"]);
    const h = developHandlers(w.ctx);
    const job = { jobId: "j", playerId: p.id, data: developData({ roll, filmSlot: 0, frames: [{ i: 0, process: "color" }] }, { by: "x", byId: "y", day: 1 }) };
    h.start(job);
    for (let k = 0; k < 50; k++) h.step(job);
    const { steps } = job.data.cur;
    h.released(job, "watchdog");
    assert.equal(job.data.cur, null);
    assert.equal(steps.next().done, true, "its steps were ended, not only forgotten (core/photo/draw.js lets go of its tables then)");
});
