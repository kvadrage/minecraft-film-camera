// End-to-end tests, run inside a headless BDS (tests/e2e/run.sh). One JSON line per result:
//   FILMCAM_E2E {"test":…,"check":…,"pass":…,"detail":…}   forms: {"test":…,"form":{…}}   and {"done":true,…} at the end.
// Triggered from the console: scriptevent filmcam_test:run [filter] | filmcam_test:run #nocheats [filter] |
// filmcam_test:persist_a | filmcam_test:persist_b | filmcam_test:smoke.
// `#nocheats` alone runs the tests registered with { nocheats: true } (run.sh --nocheats, a cheats-off server).
// The bot runner (tests/e2e/bot/run_bots.mjs) uses filmcam_test:bot {"id":N,"op":…} → FILMCAM_BOT {…}.
// Patterns and their reasons: skill bedrock-addon-pipeline, references/pipeline.md §10–§12.
import { world, system, GameMode, CommandPermissionLevel, Player, ItemTypes, BlockTypes, ItemStack, BlockPermutation, BlockStates } from "@minecraft/server";
import { ActionFormData as RealActionFormData, ModalFormData as RealModalFormData, MessageFormData as RealMessageFormData } from "@minecraft/server-ui";
import * as gt from "@minecraft/server-gametest";
import { __internals as M } from "./main.js";
import { useFormClasses } from "./forms.js";
import { REGISTERED as COMMAND_DEFS } from "./commands.js";
import { REGISTERED_BLOCK_COMPONENTS } from "./engine/blocks.js";

const out = (obj) => console.warn("FILMCAM_E2E " + JSON.stringify(obj));
const sleep = (t) => new Promise((r) => system.runTimeout(r, Math.max(1, t)));
const results = [];
let currentTest = "?";
let NOCHEATS = false;
function check(name, cond, detail) {
    const r = { test: currentTest, check: name, pass: !!cond, detail };
    results.push(r);
    out(r);
    return !!cond;
}
const info = (name, detail) => out({ test: currentTest, info: name, detail });
async function waitFor(fn, timeout, step = 2) {
    for (let t = 0; t <= timeout; t += step) {
        try { const v = fn(); if (v) return v; } catch { /* keep waiting */ }
        await sleep(step);
    }
    return undefined;
}
let dim;
function cmd(c) {
    try { return dim.runCommand(c); } catch (e) { info("command failed", `${c}: ${e}`); return undefined; }
}

const TESTS = [];
/** @param {string} name @param {() => Promise<void>} fn @param {{ nocheats?: boolean }} [opts] */
const test = (name, fn, opts = {}) => TESTS.push({ name, fn, ...opts });

// ── world ──────────────────────────────────────────────────────────────────────
const FLOOR_Y = -61; // the flat world's grass; players stand at y -60
const Y = FLOOR_Y + 1;
async function setupWorld() {
    dim = world.getDimension("overworld");
    // a loaded test area: x 0..95, z 0..31 (flat world)
    cmd("tickingarea add 0 -64 0 95 -40 31 e2e_area true");
    await waitFor(() => dim.getBlock({ x: 0, y: FLOOR_Y, z: 0 }) && dim.getBlock({ x: 95, y: FLOOR_Y, z: 31 }), 600, 10);
    cmd("gamerule domobspawning false");
    cmd("gamerule doDaylightCycle false");
    if (!await waitFor(() => M.isReady(), 100)) throw new Error("the add-on did not initialise (worldLoad)");
}

// ── simulated players (need BDS >= 1.21.120 for world-level spawning; --smoke skips them) ──────
const sims = [];
function spawnSim(name, x, z, yaw = 0, mode = GameMode.Survival) {
    const sim = gt.spawnSimulatedPlayer({ x: x + 0.5, y: Y, z: z + 0.5, dimension: dim }, name, mode);
    sim.teleport({ x: x + 0.5, y: Y, z: z + 0.5 }, { dimension: dim, rotation: { x: 0, y: yaw } });
    sims.push(sim);
    return sim;
}
function removeSims() {
    for (const s of sims.splice(0)) {
        try { s.remove(); } catch { /* already gone */ }
    }
}
/** A script's /op does NOT make a simulated player an Operator (verified): give it GameDirectors rights. */
function makeOperator(p) {
    p.commandPermissionLevel = CommandPermissionLevel.GameDirectors;
}
/** A command run BY THE SCRIPT as player p — it bypasses p's rights and the cheats setting (verified). */
const runAs = (p, c) => {
    try {
        return p.runCommand(c)?.successCount ?? 0;
    } catch (e) {
        info("command refused", `${p.name}: ${c}: ${e}`);
        return -1;
    }
};

// ── the scripted player: recording form fakes + chat capture ─────────────────────────
const forms = [], formErrors = [], chats = [];
let answers = [], missedAnswers = 0;
/** Does RawMessage m contain {translate: key} anywhere? */
function hasKey(m, key) {
    if (!m || typeof m !== "object") return false;
    if (m.translate === key) return true;
    if (m.with && hasKey(m.with, key)) return true;
    return Array.isArray(m.rawtext) && m.rawtext.some((x) => hasKey(x, key));
}
function recordForm(kind, f, player) {
    const rec = { kind, player: player?.name, title: f._title, body: f._body, buttons: f._buttons, fields: f._fields, b1: f._b1, b2: f._b2 };
    forms.push(rec);
    out({ test: currentTest, form: rec }); // tests/e2e/render_forms.mjs turns these into forms-*.md
    // the real show() can't run in read-only mode (before-events, command callbacks): a write tells
    try {
        world.setDynamicProperty("filmcam_test:rw", system.currentTick);
    } catch (e) {
        formErrors.push(`show() of ${kind} called in read-only mode: ${e}`);
    }
    // texts the engine would reject when showing (RawMessageError): the action bar parses them too
    for (const m of [rec.title, rec.body, ...(rec.buttons ?? []).map((b) => b.text), rec.b1, rec.b2, ...(rec.fields ?? []).map((x) => x.label)]) {
        if (m === undefined) continue;
        try {
            player.onScreenDisplay.setActionBar(m);
        } catch (e) {
            formErrors.push(`RawMessage rejected: ${JSON.stringify(m).slice(0, 160)}: ${e}`);
        }
    }
    const a = answers.shift();
    let r;
    try {
        r = a ? a(rec) : undefined;
    } catch (e) {
        info("form answer failed", String(e));
    }
    if (a && r === undefined) missedAnswers++;
    return Promise.resolve(r ?? { canceled: true, cancelationReason: "UserClosed" });
}
/** The same builder call on the real class (never shown): catches content the real builders reject. */
function shadow(f, method, args) {
    try {
        f._real[method](...args);
    } catch (e) {
        formErrors.push(`${method}(${JSON.stringify(args).slice(0, 200)}): ${e}`);
    }
}
class FakeAction {
    constructor() { this._buttons = []; this._real = new RealActionFormData(); }
    title(t) { shadow(this, "title", [t]); this._title = t; return this; }
    body(b) { shadow(this, "body", [b]); this._body = b; return this; }
    button(text, icon) { shadow(this, "button", icon === undefined ? [text] : [text, icon]); this._buttons.push({ text, icon }); return this; }
    show(p) { return recordForm("action", this, p); }
}
class FakeModal {
    constructor() { this._fields = []; this._real = new RealModalFormData(); }
    title(t) { shadow(this, "title", [t]); this._title = t; return this; }
    textField(label, placeholder, o) {
        shadow(this, "textField", o === undefined ? [label, placeholder] : [label, placeholder, o]);
        this._fields.push({ type: "text", label, placeholder, def: o?.defaultValue });
        return this;
    }
    toggle(label, o) { shadow(this, "toggle", o === undefined ? [label] : [label, o]); this._fields.push({ type: "toggle", label }); return this; }
    submitButton(t) { shadow(this, "submitButton", [t]); return this; }
    show(p) { return recordForm("modal", this, p); }
}
class FakeMessage {
    constructor() { this._real = new RealMessageFormData(); }
    title(t) { shadow(this, "title", [t]); this._title = t; return this; }
    body(b) { shadow(this, "body", [b]); this._body = b; return this; }
    button1(t) { shadow(this, "button1", [t]); this._b1 = t; return this; }
    button2(t) { shadow(this, "button2", [t]); this._b2 = t; return this; }
    show(p) { return recordForm("message", this, p); }
}
const FAKE_UI = { ActionFormData: FakeAction, ModalFormData: FakeModal, MessageFormData: FakeMessage };

// chat: wrap Player.prototype.sendMessage (SimulatedPlayer extends Player); proven by a probe
const CHAT = { ok: false, orig: undefined };
function captureChat(on) {
    try {
        if (on && !CHAT.orig) {
            const orig = Player.prototype.sendMessage;
            Player.prototype.sendMessage = function (m) {
                try { chats.push({ player: this.name, message: m, test: currentTest }); } catch { /* */ }
                return orig.call(this, m);
            };
            CHAT.orig = orig;
            CHAT.ok = false;
        } else if (!on && CHAT.orig) {
            Player.prototype.sendMessage = CHAT.orig;
            CHAT.orig = undefined;
        }
    } catch (e) {
        info("chat capture not possible", String(e));
        CHAT.ok = false;
    }
}
function proveChat(p) {
    const n = chats.length;
    try { p.sendMessage({ translate: "filmcam_test.probe" }); } catch { /* */ }
    CHAT.ok = chats.length === n + 1;
    return CHAT.ok;
}
const chatWith = (from, name, key) => chats.slice(from).filter((c) => c.player === name && hasKey(c.message, key));
function scriptedStart() {
    useFormClasses(FAKE_UI);
    captureChat(true);
}
function scriptedEnd() {
    useFormClasses(undefined);
    captureChat(false);
}

// answers to the forms, in order
const press = (key) => (rec) => {
    const i = (rec.buttons ?? []).findIndex((b) => hasKey(b.text, key));
    return i < 0 ? undefined : { canceled: false, selection: i };
};
const pressAt = (i) => (rec) => (rec.kind === "action" && i < rec.buttons.length ? { canceled: false, selection: i } : undefined);
const typeIn = (text) => (rec) => (rec.kind === "modal" ? { canceled: false, formValues: [text] } : undefined);
const confirmYes = (rec) => (rec.kind === "message" ? { canceled: false, selection: 1 } : undefined); // button2
const busy = () => ({ canceled: true, cancelationReason: "UserBusy" });
/** Start something that opens forms, answer them in order, return what was shown; left = answers not used. */
async function drive(start, script) {
    answers = [...script];
    const from = forms.length, errs = formErrors.length, missed0 = missedAnswers;
    await start();
    await waitFor(() => answers.length === 0, 80, 1);
    await sleep(10);
    const left = answers.length + (missedAnswers - missed0);
    answers = [];
    return { shown: forms.slice(from), left, errors: formErrors.slice(errs) };
}
void pressAt; void typeIn; void confirmYes; void busy; // used by the add-on's own tests later

// ── tests ──────────────────────────────────────────────────────────────────────
test("startup", async () => {
    check("add-on initialised", M.isReady());
    info("dimension id", dim.id);
}, { nocheats: true });

test("commands: registered for operators, no cheats needed", async () => {
    check("every /filmcam: command needs GameDirectors and works without cheats", COMMAND_DEFS.length > 0 &&
        COMMAND_DEFS.every((d) => d.permissionLevel === CommandPermissionLevel.GameDirectors && d.cheatsRequired === false && d.name.startsWith("filmcam:")),
        COMMAND_DEFS.map((d) => [d.name, d.permissionLevel, d.cheatsRequired]));
    const r = cmd("filmcam:status");
    check("the server console can run /filmcam:status", (r?.successCount ?? 0) > 0, r?.successCount);
}, { nocheats: true });

test("player V1: an operator's /filmcam:status shows the status page; a Member is refused", async () => {
    scriptedStart();
    try {
        const host = spawnSim("filmcam_host", 4, 16), guest = spawnSim("filmcam_guest", 8, 16);
        await sleep(10);
        makeOperator(host);
        check("chat capture works (the chat checks below are real)", proveChat(host));
        check("isAdmin: the host yes, the guest (a Member) no", M.isAdmin(host) && !M.isAdmin(guest),
            { host: [host.playerPermissionLevel, host.commandPermissionLevel], guest: [guest.playerPermissionLevel, guest.commandPermissionLevel] });
        const r = await drive(async () => { runAs(host, "filmcam:status"); }, [press("filmcam.status.ok")]);
        check("V1 the host sees the status page", r.shown.length === 1 && hasKey(r.shown[0].title, "filmcam.status.title") &&
            hasKey(r.shown[0].body, "filmcam.status.version") && hasKey(r.shown[0].body, "filmcam.status.uptime"), r.shown);
        check("V1 every scripted answer reached its form", r.left === 0, r.left);
        check("V1 the real server-ui builders accept the content, shown outside read-only mode", r.errors.length === 0, r.errors);
        const c0 = chats.length, f0 = forms.length;
        const n = runAs(guest, "filmcam:status");
        await sleep(5);
        check("V1 a Member's /filmcam:status is refused by the add-on's own check (script-run commands bypass the engine's)", n <= 0 && forms.length === f0, n);
        if (CHAT.ok) check("V1 …and the Member is told «only operators»", chatWith(c0, guest.name, "filmcam.cmd.no_access").length === 1, chats.slice(c0));
        if (NOCHEATS) info("V1 note", "cheats are OFF on this server; whether a REAL player can type the command needs a real client: run.sh --bots");
    } finally {
        scriptedEnd();
        removeSims();
    }
}, { nocheats: true });

// ── content (P2, spec §1): item and block types, the frame's 20 permutations, script placement ─────────────────
// No cheats needed (script calls only). The frame's pic clamp and its record logic are the frame engine's (P5).
/** id → [display_name key (= localizationKey, F15), max stack] */
const CONTENT_ITEMS = {
    "filmcam:camera": ["FilmCamera", 1], "filmcam:film": ["FilmRoll", 16], "filmcam:exposed_film": ["ExposedFilm", 1],
    "filmcam:snapshot_bw": ["Snapshot", 1], "filmcam:snapshot_color": ["Snapshot", 1], "filmcam:snapshot_night": ["Snapshot", 1],
    "filmcam:snapshot_ir": ["Snapshot", 1], "filmcam:night_developer": ["NightDeveloper", 16],
    "filmcam:ir_developer": ["InfraredDeveloper", 16], "filmcam:darkroom_table": ["DarkroomTable", 64],
    "filmcam:photo_frame": ["PhotoFrame", 16], "filmcam:handbook": ["CameraHandbook", 1],
};
const TABLE_ID = "filmcam:darkroom_table", FRAME_ID = "filmcam:photo_frame";
const FRAME_FACES = ["north", "west", "south", "east"];
/** The block a frame hangs on = its position minus the normal of its block_face (spec §10). */
const SUPPORT_OFFSET = { north: { x: 0, z: 1 }, south: { x: 0, z: -1 }, west: { x: 1, z: 0 }, east: { x: -1, z: 0 } };
const CONTENT_AREA = { x: 40, z: 26 }; // inside e2e_area, away from the simulated players' spots
const near = (a, b) => typeof a === "number" && Math.abs(a - b) < 0.01;
const statesOf = (b) => { try { return b ? { type: b.typeId, states: b.permutation.getAllStates() } : undefined; } catch (e) { return String(e); } };
/** The face a ray from in front of a frame (coming toward its wall) hits first. */
const FRONT_FACE = { north: "North", south: "South", west: "West", east: "East" };
/**
 * Does the frame's selection box turn with the permutation's minecraft:transformation? (assumed by tools/gen-content.mjs:
 * one selection_box = the plate at the south edge for rotation 0; Bedrock Wiki: the transformation applies to the
 * geometry, collision box and selection box; unverified for west/south/east until this check and the retail walk.)
 * A ray from 1.25 blocks in front of the frame's centre straight toward its wall must hit the frame at the plate's front,
 * 1/16 from the wall. An unturned box misses it (west/east: the ray passes beside the box into the wall; south: it hits
 * the box's back at the far edge). The north frame (rotation 0) is the control: if it misses, the ray does not use the
 * selection box and nothing is said about the rotation.
 * @returns {{ ok: boolean, detail: any }}
 */
function plateHit(pos, face) {
    const off = SUPPORT_OFFSET[face];
    const o = { x: pos.x + 0.5 - 1.25 * off.x, y: pos.y + 0.5, z: pos.z + 0.5 - 1.25 * off.z };
    let h;
    try {
        h = dim.getBlockFromRay(o, { x: off.x, y: 0, z: off.z }, { maxDistance: 3, includePassableBlocks: true, includeLiquidBlocks: false });
    } catch (e) {
        return { ok: false, detail: { face, error: String(e) } };
    }
    if (!h) return { ok: false, detail: { face, hit: null, origin: dim.getBlock(o)?.typeId } };
    const loc = h.block.location;
    // faceLocation is relative to the block's corner (S6); an absolute value is converted just in case
    const rel = (v, c) => (v >= -0.001 && v <= 1.001 ? v : v - c);
    const fl = { x: rel(h.faceLocation.x, loc.x), y: rel(h.faceLocation.y, loc.y), z: rel(h.faceLocation.z, loc.z) };
    const axis = off.x !== 0 ? "x" : "z", want = (off.x || off.z) > 0 ? 15 / 16 : 1 / 16;
    const ok = h.block.typeId === FRAME_ID && loc.x === pos.x && loc.y === pos.y && loc.z === pos.z && h.face === FRONT_FACE[face] && near(fl[axis], want);
    return { ok, detail: { face, type: h.block.typeId, at: loc, hitFace: h.face, faceLocation: fl, want: { [axis]: want, face: FRONT_FACE[face] } } };
}

test("content: every item id has an ItemType and a stack with its max amount and name key", async () => {
    for (const [id, [key, max]] of Object.entries(CONTENT_ITEMS)) {
        const t = ItemTypes.get(id);
        check(`${id}: ItemTypes.get finds it`, t?.id === id, t?.id);
        let s, err;
        try { s = new ItemStack(id); } catch (e) { err = String(e); }
        check(`${id}: new ItemStack works, maxAmount ${max}`, s?.maxAmount === max, s ? s.maxAmount : err);
        check(`${id}: stackable only when max > 1`, s !== undefined && s.isStackable === (max > 1), s?.isStackable);
        check(`${id}: localizationKey is the lang key ${key}`, s?.localizationKey === key, s?.localizationKey);
    }
}, { nocheats: true });

test("content: both block types exist and the 20 photo-frame permutations resolve with their states", async () => {
    check("the photo-frame component was registered at startup (else the block would not load, F16)", REGISTERED_BLOCK_COMPONENTS.includes(FRAME_ID), REGISTERED_BLOCK_COMPONENTS);
    for (const id of [TABLE_ID, FRAME_ID]) check(`${id}: BlockTypes.get finds it`, BlockTypes.get(id)?.id === id, BlockTypes.get(id)?.id);
    let table;
    try { table = BlockPermutation.resolve(TABLE_ID); } catch (e) { info("table resolve failed", String(e)); }
    check("the table resolves with no states", table !== undefined && Object.keys(table.getAllStates()).length === 0, table?.getAllStates());
    const pic = BlockStates.get("filmcam:pic");
    check("the state filmcam:pic has exactly the values 0..4", JSON.stringify(pic?.validValues) === "[0,1,2,3,4]", pic?.validValues);
    const bad = [];
    let ok = 0;
    for (const face of FRAME_FACES) {
        for (let p = 0; p <= 4; p++) {
            try {
                const perm = BlockPermutation.resolve(FRAME_ID, { "minecraft:block_face": face, "filmcam:pic": p });
                if (perm.getState("minecraft:block_face") === face && perm.getState("filmcam:pic") === p) ok++;
                else bad.push({ face, p, states: perm.getAllStates() });
            } catch (e) {
                bad.push({ face, p, error: String(e) });
            }
        }
    }
    check("all 20 face × pic permutations resolve and hold their states", ok === 20 && bad.length === 0, bad);
}, { nocheats: true });

test("content: the table and a frame on each wall face, placed by script, read back (a ray finds each frame's plate at its wall) and are removed", async () => {
    const at = (dx, dz) => ({ x: CONTENT_AREA.x + dx, y: Y, z: CONTENT_AREA.z + dz });
    const placed = [];
    try {
        const tPos = at(0, 0);
        dim.setBlockType(tPos, TABLE_ID);
        placed.push(tPos);
        const tb = dim.getBlock(tPos);
        check("the table reads back after setBlockType", tb?.typeId === TABLE_ID, tb?.typeId);
        const mc = tb?.getComponent("minecraft:map_color")?.color;
        check("the table's map colour is #7A2A2A", !!mc && near(mc.red, 0x7a / 255) && near(mc.green, 0x2a / 255) && near(mc.blue, 0x2a / 255), mc);
        let i = 0;
        for (const face of FRAME_FACES) {
            const pos = at(4 + 4 * i, 0), off = SUPPORT_OFFSET[face];
            const sup = { x: pos.x + off.x, y: pos.y, z: pos.z + off.z };
            dim.setBlockType(sup, "minecraft:stone"); // the wall it hangs on
            placed.push(sup);
            const pic = i + 1; // bw, color, night, ir
            dim.getBlock(pos)?.setPermutation(BlockPermutation.resolve(FRAME_ID, { "minecraft:block_face": face, "filmcam:pic": pic }));
            placed.push(pos);
            const b = dim.getBlock(pos);
            check(`frame on the ${face} face reads back with block_face ${face} and pic ${pic}`, b?.typeId === FRAME_ID &&
                b.permutation.getState("minecraft:block_face") === face && b.permutation.getState("filmcam:pic") === pic, statesOf(b));
            check(`frame on the ${face} face carries the filmcam:photo_frame component`, !!b?.getComponent(FRAME_ID), b?.typeId);
            const ray = plateHit(pos, face);
            check(face === "north" ? "control: a ray toward the wall hits the north frame's plate (rays see the selection box)"
                : `the ${face} frame's selection box turned with its transformation: a ray hits its plate at the wall`, ray.ok, ray.detail);
            i++;
        }
        // a pic change keeps the face (S8): what the frame engine does on hang and take
        const f0 = dim.getBlock(at(4, 0));
        f0?.setPermutation(f0.permutation.withState("filmcam:pic", 0));
        const f1 = dim.getBlock(at(4, 0));
        check("setting pic 0 keeps block_face", f1?.permutation.getState("filmcam:pic") === 0 && f1.permutation.getState("minecraft:block_face") === FRAME_FACES[0], statesOf(f1));
    } finally {
        for (const p of [...placed].reverse()) {
            try { dim.setBlockType(p, "minecraft:air"); } catch (e) { info("cleanup failed", `${JSON.stringify(p)}: ${e}`); }
        }
    }
    await sleep(2); // onBreak runs deferred (F29); the P2 stub does nothing
    const left = placed.filter((p) => dim.getBlock(p)?.typeId !== "minecraft:air");
    check("everything placed was removed", placed.length === 9 && left.length === 0, { placed: placed.length, left: left.map((p) => statesOf(dim.getBlock(p))) });
}, { nocheats: true });

async function runAll(filter) {
    results.length = 0;
    NOCHEATS = !!filter?.startsWith("#nocheats");
    if (NOCHEATS) filter = filter.slice("#nocheats".length).trim() || undefined; // run.sh --nocheats
    try {
        await setupWorld();
    } catch (e) {
        out({ test: "setup", check: "setup", pass: false, detail: String(e) });
        out({ done: true, passed: 0, failed: 1 });
        return;
    }
    let ran = 0;
    for (const t of TESTS) {
        if (filter ? !filter.split(",").some((f) => t.name.includes(f.trim())) : NOCHEATS && !t.nocheats) continue;
        ran++;
        currentTest = t.name;
        out({ test: t.name, start: true, tick: system.currentTick });
        try { await t.fn(); } catch (e) { check("no exception", false, `${e}\n${e?.stack ?? ""}`); }
    }
    removeSims();
    if (!ran) {
        currentTest = "selection";
        check("at least one test matched the selection", false, { filter, nocheats: NOCHEATS });
    }
    const failed = results.filter((r) => !r.pass);
    out({ done: true, passed: results.length - failed.length, failed: failed.length, failures: failed.map((f) => `${f.test} :: ${f.check}`) });
}

// Persistence across a server restart (run.sh restarts the container between A and B).
const PERSIST = "filmcam_test:persist";
async function persistA() {
    results.length = 0;
    currentTest = "persist (before restart)";
    await setupWorld();
    world.setDynamicProperty(PERSIST, JSON.stringify({ tick: system.currentTick }));
    check("state saved", true);
    out({ done: true, phase: "A", passed: results.filter((r) => r.pass).length, failed: results.filter((r) => !r.pass).length });
}
async function persistB() {
    results.length = 0;
    currentTest = "persist (after restart)";
    dim = world.getDimension("overworld");
    const saved = JSON.parse(String(world.getDynamicProperty(PERSIST) ?? "null"));
    check("phase A data present", saved);
    check("system.currentTick continued after the restart", saved && system.currentTick > saved.tick, { saved, now: system.currentTick });
    out({ done: true, phase: "B", passed: results.filter((r) => r.pass).length, failed: results.filter((r) => !r.pass).length });
}
async function smoke() {
    results.length = 0;
    currentTest = "smoke";
    await setupWorld();
    check("add-on initialised", M.isReady());
    check("commands registered", COMMAND_DEFS.length > 0, COMMAND_DEFS.map((d) => d.name));
    out({ done: true, phase: "smoke", passed: results.filter((r) => r.pass).length, failed: results.filter((r) => !r.pass).length });
}

// ── hooks for the real-client bots ────────────────────────────────────────────
const botReply = (id, obj) => console.warn("FILMCAM_BOT " + JSON.stringify({ id, ...obj }));
async function botHook(req) {
    dim = world.getDimension("overworld");
    const p = req.name ? world.getPlayers({ name: req.name })[0] : undefined;
    if (req.name && !p) return { error: `no player ${req.name}` };
    switch (req.op) {
        case "setup": await setupWorld(); return { ok: true };
        case "player": return { perm: p.playerPermissionLevel, cmd: p.commandPermissionLevel, loc: p.location, admin: M.isAdmin(p) };
        case "wait": await sleep(req.ticks ?? 20); return { tick: system.currentTick };
        default: return { error: `unknown op ${req.op}` };
    }
}

system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id === "filmcam_test:bot") {
        let req;
        try { req = JSON.parse(ev.message ?? "{}"); } catch (e) { botReply(-1, { error: String(e) }); return; }
        botHook(req).then((r) => botReply(req.id, r)).catch((e) => botReply(req.id, { error: String(e) }));
    } else if (ev.id === "filmcam_test:run") runAll(ev.message?.trim() || undefined);
    else if (ev.id === "filmcam_test:persist_a") persistA().catch((e) => out({ error: String(e) }));
    else if (ev.id === "filmcam_test:persist_b") persistB().catch((e) => out({ error: String(e) }));
    else if (ev.id === "filmcam_test:smoke") smoke().catch((e) => out({ error: String(e) }));
});

console.warn("FILMCAM_E2E_LOADED");
