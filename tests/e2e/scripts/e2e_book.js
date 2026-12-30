// E2E tests of area E — the Camera Handbook, the world settings and the /filmcam: commands (spec §11, §13, §14; P5).
// Owned by that area's agent (docs/engine-plan.md §9). Every test name starts with "book: " (filters: run-filter.sh
// "book:", E2E_FILTER="book:"); build and stand only in ZONES.book; leave nothing behind (sims, injections, settings and
// fixture rolls are reset by the harness after each test; Photo Frame records and the book flag are restored here).
// Engine failures (ctx.error) during a test fail it. The harness turns the automatic handbook off for every test
// (M.ctx.seams.autoBook = false); the auto-give test turns it on for itself and back off.
// Commands run by the script (runAs / cmd) bypass the engine's rights and cheats checks (verified): these tests prove
// the add-on's OWN guard and behaviour; what a real player may type with cheats off is the bots' part
// (tests/e2e/bot/bots_book.mjs, run.sh --bots). Other areas' ENGINE functions are spied (with canned answers) where a
// command only hands over to them (release, fix, frames n, prune): E's part is the routing, the validation and the
// answers; the plain stubs / the real implementations are exercised too where the outcome is the same either way.
import { CommandPermissionLevel, ItemStack, system, world } from "@minecraft/server";
import { REGISTERED as COMMAND_DEFS } from "./commands.js";
import { __book } from "./engine/book.js";
import { BOOK_FLAG, JOIN_DELAY, RETRY_TICKS } from "./engine/book_give.js";
import { FIX_GAP, FIX_KEYS } from "./engine/cmd_run.js";
import { PAGE_TURN, VF_FALLBACKS, TIERS } from "./engine/book_flow.js";
import { TIERS as VIEWER_TIERS } from "./engine/viewer_pages.js";
import { createSettingsWriter } from "./engine/settings_engine.js";
import { planStatus } from "./engine/registry.js";
import { defaults, SETTINGS_PROPERTY } from "./core/settings.js";
import { MAX_LINES, pageCount, CHAPTERS } from "./core/guide_content.js";
import { captionLines } from "./core/caption.js";
import { encodeFilmRecord, encodePhotoFrameRecord, encodeSnapshotP3, SNAPSHOT_IDS } from "./core/codec.js";
import { snapshotSnap } from "./core/darkroom.js";
import { F1_FILMS, P3_TEXTS } from "./e2e_photo_texts.js";
import { frameKey, frameCount, FRAME_MAX } from "./core/frames.js";
import { storedFrames, readFrame, deleteFrames, storeStatus, partKey, FILM_STORE_MAX, FILM_STORE_BYTES_MAX, FRAME_BYTES_EST, rollKey, rollInfo, frameKey as storeFrameKey } from "./core/film_store.js";
import { PLAYER_CAPTURES_MAX, CAPTURE_RAY_MS, CAPTURE_RAY_MS_LIGHT } from "./core/queue.js";
import { XRAY_SPAN, XRAY_RANGE, XRAY_PLAYERS } from "./core/thermal.js";
import {
    M, test, check, info, sleep, waitFor, cmd, ZONES, nocheats, spawnSim, removeSims, makeOperator, runAs, input, persist,
    scriptedStart, scriptedEnd, proveChat, chatWith, chats, forms, drive, press, confirmYes, confirmNo, close, busy, hasKey, findKey, CHAT,
    captureStart, captureEnd, proveCapture, captured, CAPTURE, spy,
} from "./e2e_harness.js";
import { loadedCamera, exposedFilm, snapshot, fillInventory, header } from "./e2e_fixtures.js";

const Z = ZONES.book;
const HANDBOOK = "filmcam:handbook";

// engine/ctx.js logs what the film store repaired at world load — once, before any test can run. This module is loaded
// before the world exists (e2e_entry.js), so the lines are collected from here on (the persistence test reads them).
const LOAD_LOG = { ok: false, lines: /** @type {string[]} */ ([]) };
try {
    const warn = console.warn;
    console.warn = (...args) => {
        try {
            if (typeof args[0] === "string" && args[0].includes("film store at load")) LOAD_LOG.lines.push(args[0]);
        } catch { /* never break a log line */ }
        return warn(...args);
    };
    LOAD_LOG.ok = true;
} catch { /* console.warn can't be wrapped here: the persistence test says so */ }
const STORY = ["camera", "film", "darkroom", "snapshots"];

// ── helpers ────────────────────────────────────────────────────────────────────
/** The i-th argument of the {translate: key} node in m, as text (a {text} part) or the node itself. */
function argOf(m, key, i) {
    const a = findKey(m, key)?.with?.rawtext?.[i];
    return a && typeof a.text === "string" ? a.text : a;
}
/** A form body's lines (lines() puts {text: "§r\n"} between them). */
const bodyLines = (body) => (body?.rawtext ?? []).filter((x) => x.text !== "§r\n");
/** Handbooks in a player's inventory. */
function handbooks(p) {
    let n = 0;
    try {
        const c = p.getComponent("minecraft:inventory").container;
        for (let i = 0; i < c.size; i++) if (c.getItem(i)?.typeId === HANDBOOK) n += c.getItem(i).amount;
    } catch { /* gone */ }
    return n;
}
/** Restore the world settings to their defaults (the harness does it after each test as well). */
function resetSettings() {
    const d = defaults(), cur = M.ctx.settings.get();
    if (Object.keys(d).some((k) => cur[k] !== d[k])) M.ctx.settings.save(d);
}
/** The budget probe's job owners (no real player: THE work queue takes any id; one id per probe — the queue refuses
 * a new job of the same id for 10 ticks after its last one, the shutter relock). */
const BUDGET_JOB = "filmcam_e2e_budget";
/**
 * Run a job that does nothing on THE work queue — kind "develop", whose slices read the clock after every step, so each
 * slice lasts exactly its time budget — and return the median slice length in ms: the budget the queue read from the
 * world settings (captureLoad) when this job STARTED (spec §11 "captureLoad on the next job").
 */
async function sliceMedianMs(tag, slices = 12) {
    const samples = [];
    const owner = `${BUDGET_JOB}_${tag}`;
    const r = M.ctx.queue.enqueue({
        playerId: owner, kind: "develop", data: { n: 0 },
        handlers: {
            wait(job) { job.data.n++; return false; }, // once per tick, before the slice
            step() { return 0; },
            done(job) { return job.data.n > slices; },
            finish() {},
        },
    });
    if (!r.ok) return { ok: false, reason: r.reason, samples };
    for (let t = 0; t < slices + 40 && M.ctx.queue.jobOf(owner); t++) {
        await sleep(1);
        const st = M.ctx.queue.status();
        if (st.active?.playerId === owner && st.active.age > 1) samples.push(st.lastTickMs);
    }
    const sorted = [...samples].sort((a, b) => a - b);
    return { ok: sorted.length >= 3, median: sorted[Math.floor(sorted.length / 2)], samples };
}
/** Run a command as p and give the deferred answer time to arrive. */
async function as(p, c, ticks = 3) {
    const n = runAs(p, c);
    await sleep(ticks);
    return n;
}
/** Chat lines of a player since `from` carrying key. */
const said = (from, p, key) => chatWith(from, p.name, key);
/** The commands' definitions by name. */
const def = (name) => COMMAND_DEFS.find((d) => d.name === name);
/**
 * A refusal answered in the player's chat reports Success WITHOUT a message (successCount 1): a Failure without one
 * reaches a real client as an empty red command_output line (engine/cmd_origin.js resultOf; the bots check that no
 * command_output arrives). So a refusal is proven by its chat line and by nothing changing, and its count is 1.
 */
const TOLD = 1;

// ── registration ───────────────────────────────────────────────────────────────
test("book: commands registered — eight GameDirectors commands and /filmcam:fix for everyone, none needs cheats; parameters per spec §11", async () => {
    const names = COMMAND_DEFS.map((d) => d.name).sort();
    check("the nine commands of spec §11", JSON.stringify(names) === JSON.stringify(["filmcam:book", "filmcam:debug", "filmcam:fix", "filmcam:frames", "filmcam:inspect", "filmcam:prune", "filmcam:release", "filmcam:set", "filmcam:status"]), names);
    check("all but /filmcam:fix need GameDirectors", COMMAND_DEFS.filter((d) => d.name !== "filmcam:fix").every((d) => d.permissionLevel === CommandPermissionLevel.GameDirectors),
        COMMAND_DEFS.map((d) => [d.name, d.permissionLevel]));
    check("/filmcam:fix is an Any command (F30: Members may use it)", def("filmcam:fix")?.permissionLevel === CommandPermissionLevel.Any, def("filmcam:fix")?.permissionLevel);
    check("none needs cheats (cheatsRequired false)", COMMAND_DEFS.every((d) => d.cheatsRequired === false));
    const p = (name, kind) => (def(name)?.[kind] ?? []).map((x) => [x.name, String(x.type)]);
    check("release <player> and book [player] take a PlayerSelector (a name or @s, F30)",
        JSON.stringify(p("filmcam:release", "mandatoryParameters")) === JSON.stringify([["player", "PlayerSelector"]]) &&
        JSON.stringify(p("filmcam:book", "optionalParameters")) === JSON.stringify([["player", "PlayerSelector"]]), { release: p("filmcam:release", "mandatoryParameters"), book: p("filmcam:book", "optionalParameters") });
    check("set [filmcam:setting filmcam:value] and debug <filmcam:onoff> are enums named like their enums",
        JSON.stringify(p("filmcam:set", "optionalParameters")) === JSON.stringify([["filmcam:setting", "Enum"], ["filmcam:value", "Enum"]]) &&
        JSON.stringify(p("filmcam:debug", "mandatoryParameters")) === JSON.stringify([["filmcam:onoff", "Enum"]]), { set: p("filmcam:set", "optionalParameters"), debug: p("filmcam:debug", "mandatoryParameters") });
    check("frames [n: Integer], prune [hours: Float]", JSON.stringify(p("filmcam:frames", "optionalParameters")) === JSON.stringify([["n", "Integer"]]) &&
        JSON.stringify(p("filmcam:prune", "optionalParameters")) === JSON.stringify([["hours", "Float"]]));
    const r = cmd("filmcam:status");
    check("the server console can run /filmcam:status (its English line is the result message)", (r?.successCount ?? 0) > 0, r?.successCount);
}, { nocheats: true });

// ── /filmcam:status ────────────────────────────────────────────────────────────
test("book: player V1: an operator's /filmcam:status shows the full status page with the registry's numbers; a Member is refused", async () => {
    scriptedStart();
    const vf = spy("viewfinder", "status", { returns: { raised: 1, names: ["filmcam_host"], particlesPerSecond: 42 } });
    try {
        const host = spawnSim("filmcam_host", Z.x0 + 4, Z.z0 + 16), guest = spawnSim("filmcam_guest", Z.x0 + 8, Z.z0 + 16);
        await sleep(10);
        makeOperator(host);
        check("chat capture works (the chat checks below are real)", proveChat(host));
        check("isAdmin: the host yes, the guest (a Member) no", M.isAdmin(host) && !M.isAdmin(guest),
            { host: [host.playerPermissionLevel, host.commandPermissionLevel], guest: [guest.playerPermissionLevel, guest.commandPermissionLevel] });
        exposedFilm(host, { frames: 3, slot: 3, select: false });
        const r = await drive(async () => { runAs(host, "filmcam:status"); }, [press("gui.ok")]);
        const page = r.shown[0], b = page?.body;
        check("V1 the host sees the status page (title, body, [OK] — the game's own gui.ok)", r.shown.length === 1 && hasKey(page.title, "filmcam.status.title") &&
            page.buttons?.length === 1 && hasKey(page.buttons[0].text, "gui.ok"), r.shown);
        check("V1 every scripted answer reached its form; the real server-ui builders accept the content", r.left === 0 && r.errors.length === 0, { left: r.left, errors: r.errors });
        check("version and uptime", argOf(b, "filmcam.status.version", 0) === M.VERSION && hasKey(b, "filmcam.status.uptime"));
        check("raised players and particles per second from ENGINE.viewfinder.status()", vf.calls.length >= 1 && argOf(b, "filmcam.status.raised", 0) === "1" &&
            argOf(b, "filmcam.status.raised_by", 0) === "filmcam_host" && argOf(b, "filmcam.status.particles", 0) === "42", { raised: argOf(b, "filmcam.status.raised", 0), particles: argOf(b, "filmcam.status.particles", 0) });
        const store = [argOf(b, "filmcam.status.store", 0), argOf(b, "filmcam.status.store", 1), argOf(b, "filmcam.status.store", 2)];
        check("the film store: stored frames N/192 and rolls, as core storeStatus counts them (the fixture's 3 frames, 1 roll)",
            JSON.stringify(store) === JSON.stringify([String(storedFrames(M.ctx.store)), String(FILM_STORE_MAX), String(M.ctx.store.rolls.size)]) && store[0] === "3" && store[2] === "1", store);
        check("Photo Frames N/128", argOf(b, "filmcam.status.frames", 0) === String(frameCount(M.ctx.frames)) && argOf(b, "filmcam.status.frames", 1) === String(FRAME_MAX));
        check("the queue, the active job, capture / develop times, rays, unseen rolls, world bytes, settings, debug, failures are all there",
            ["filmcam.status.queue", "filmcam.status.captures", "filmcam.status.developments", "filmcam.status.rays", "filmcam.status.store_old", "filmcam.status.world",
                "filmcam.settings.caption_coords", "filmcam.settings.capture_load", "filmcam.status.debug", "filmcam.status.failures"].every((k) => hasKey(b, k)) &&
            (hasKey(b, "filmcam.status.active") || hasKey(b, "filmcam.status.active_none")), bodyLines(b).map((l) => l.translate ?? l.rawtext?.[1]?.translate));
        const last = [0, 1].map((i) => argOf(b, "filmcam.status.last_photo", i));
        check("0.3 'Last photo: shot …, development …' — each a time in ms, or '—' while there was none (never '?': both areas answer)", last.every((x) => x === "—" || /^\d+$/.test(String(argOf(x, "filmcam.status.ms", 0)))), last);
        // v0.2: the byte budget beside the frame caps (core storeStatus budgetBytes / bytesMax), and the frames still exposing
        const kb = (bytes) => String(Math.round(bytes / 102.4) / 10);
        const dataOf = (body) => argOf(findKey(body, "filmcam.status.store_old")?.with?.rawtext?.[2], "filmcam.status.kb", 0);
        const st = storeStatus(M.ctx.store, system.currentTick);
        check("v0.2 the film store's data is the byte budget 'used/allowed KB' (core storeStatus budgetBytes of FILM_STORE_BYTES_MAX): the fixture's 3 frames were committed in this session, so their real bytes — no estimate note, never 'about'",
            dataOf(b) === `${kb(st.budgetBytes)}/${kb(FILM_STORE_BYTES_MAX)}` && st.bytesMax === FILM_STORE_BYTES_MAX && st.budgetBytes > 0 && st.budgetBytes < 3 * FRAME_BYTES_EST &&
            !hasKey(b, "filmcam.status.store_est"), { shown: dataOf(b), budgetBytes: st.budgetBytes, bytesMax: st.bytesMax });
        info("v0.2 store bytes", { frames: st.frames, budgetBytes: st.budgetBytes, v01Estimate: st.bytes, note: "3 fixture frames (80×60, R1 records) on emulated BDS; v0.1 printed the estimate" });
        check("v0.2 'Frames being exposed: 0' — no capture job in the queue, so no time per tick beside it (idle, the queue reports what the next capture will get: 20 ms, 5 at captureLoad light)",
            argOf(b, "filmcam.status.exposing", 0) === "0" && !hasKey(b, "filmcam.status.capture_ms") &&
            M.ctx.queue.status().captureRayMs === (M.ctx.settings.get().captureLoad === "light" ? CAPTURE_RAY_MS_LIGHT : CAPTURE_RAY_MS[0]),
            { line: findKey(b, "filmcam.status.exposing"), queue: M.ctx.queue.status().captureRayMs });
        // as after a world load: the index knows the frames' keys, not their sizes — the budget counts them by estimate
        M.inject.reloadWorldStore();
        const held = M.ctx.queue.enqueue({ playerId: "filmcam_e2e_status", kind: "capture", reserve: 0, data: { roll: "zzzz0000", i: 0 }, handlers: { wait: () => true, step: () => 0, done: () => false, finish() {} } });
        try {
            await as(host, "filmcam:set captureLoad light");
            const r2 = await drive(async () => { runAs(host, "filmcam:status"); }, [press("gui.ok")]);
            const b2 = r2.shown[0]?.body;
            check("v0.2 after a reload of the store (as at world load) the 3 frames count by estimate: '78.1/4996.9 KB ∙ frames sized by estimate: 3' (3 × FRAME_BYTES_EST)",
                dataOf(b2) === `${kb(3 * FRAME_BYTES_EST)}/${kb(FILM_STORE_BYTES_MAX)}` && argOf(b2, "filmcam.status.store_est", 0) === "3", findKey(b2, "filmcam.status.store_old"));
            check("v0.2 a capture job in the queue: 'Frames being exposed: 1 ∙ capture time per tick: 5 ms' — with captureLoad light a capture gets 5 ms per tick",
                held.ok === true && argOf(b2, "filmcam.status.exposing", 0) === "1" && argOf(findKey(b2, "filmcam.status.capture_ms"), "filmcam.status.ms", 0) === String(CAPTURE_RAY_MS_LIGHT),
                bodyLines(b2).find((l) => hasKey(l, "filmcam.status.exposing")));
            const line = cmd("filmcam:status");
            check("v0.2 the console's line still answers", (line?.successCount ?? 0) > 0);
        } finally {
            if (held.ok) M.ctx.queue.cancel(held.job.jobId);
            resetSettings();
        }
        const stubs = planStatus().filter((x) => !x.implemented).map((x) => x.path);
        check("'Not ready yet' lists exactly the ENGINE functions still on their stubs (none after the merge)", hasKey(b, "filmcam.status.not_ready") === stubs.length > 0 &&
            (!stubs.length || argOf(b, "filmcam.status.not_ready", 0) === stubs.join(", ")), stubs);
        const c0 = chats.length, f0 = forms.length;
        const n = await as(guest, "filmcam:status", 5);
        check("V1 a Member's /filmcam:status is refused by the add-on's own check (script-run commands bypass the engine's): no form; the result is Success with no message (told in chat)", n === TOLD && forms.length === f0, n);
        if (CHAT.ok) check("V1 …and the Member is told «only operators»", said(c0, guest, "filmcam.cmd.no_access").length === 1, chats.slice(c0));
        if (nocheats()) info("V1 note", "cheats are OFF on this server; whether a REAL player can type the command needs a real client: run.sh --bots");
    } finally {
        vf.restore();
        scriptedEnd();
        removeSims();
    }
}, { nocheats: true });

// ── forms.js: the UserBusy retry (review R4) ───────────────────────────────────
test("book: a page answered 'busy' (the chat still open after a slash command, always on touch) is offered again every 5 ticks until it shows; 'Close the chat to see the page.' once", async () => {
    scriptedStart();
    try {
        const op = spawnSim("filmcam_busy_op", Z.x0 + 28, Z.z0 + 16);
        await sleep(10);
        makeOperator(op);
        check("chat capture works (the hint checks below are real)", proveChat(op));
        /** n busy answers, then [OK]; the tick of every offer */
        const run = async (n) => {
            const ticks = [];
            const at = (answer) => (rec) => { ticks.push(system.currentTick); return answer(rec); };
            const c0 = chats.length;
            const r = await drive(async () => { runAs(op, "filmcam:status"); }, [...Array.from({ length: n }, () => at(busy)), at(press("gui.ok"))], 10);
            const offered = r.shown.filter((f) => hasKey(f.title, "filmcam.status.title"));
            return { r, offered, ticks, gaps: ticks.slice(1).map((t, i) => t - ticks[i]), hints: said(c0, op, "filmcam.form.close_chat").length };
        };
        // forms.js: retry every 5 ticks (up to 60 s); the hint once, with the 7th busy answer (BUSY_HINT_AFTER 6)
        const many = await run(9);
        check("9 busy answers: the status page was offered 10 times, the same form each time, then it showed and [OK] was pressed",
            many.offered.length === 10 && many.r.shown.length === 10 && many.r.left === 0 && many.r.errors.length === 0 &&
            many.offered.every((f) => f.body === many.offered[0].body && hasKey(f.buttons?.[0]?.text, "gui.ok")), { offered: many.offered.length, left: many.r.left, errors: many.r.errors });
        check("…each offer 5 ticks after the last (forms.js sleeps 5 ticks between tries)", many.gaps.length === 9 && many.gaps.every((g) => g >= 5 && g <= 6), many.gaps);
        check("…'Close the chat to see the page.' sent once, not once per retry", many.hints === 1, many.hints);
        const few = await run(6);
        check("6 busy answers: the page shows at the 7th offer, and no hint yet (it comes only with the 7th busy answer)",
            few.offered.length === 7 && few.r.left === 0 && few.hints === 0, { offered: few.offered.length, left: few.r.left, hints: few.hints });
    } finally {
        scriptedEnd();
    }
}, { nocheats: true });

// ── rights ─────────────────────────────────────────────────────────────────────
test("book: a Member is refused every GameDirectors command by the add-on's own guard, an operator runs each (script-run commands bypass the engine's check)", async () => {
    scriptedStart();
    const rel = spy("viewfinder", "release", { returns: false }), pr = spy("film", "prune", { returns: { ok: true, dryRun: true, minAge: 288000, rolls: [], frames: 0 } });
    try {
        const op = spawnSim("filmcam_rights_op", Z.x0 + 4, Z.z0 + 4), m = spawnSim("filmcam_rights_m", Z.x0 + 8, Z.z0 + 4);
        await sleep(10);
        makeOperator(op);
        check("chat capture works", proveChat(m));
        const list = ["filmcam:status", `filmcam:release ${op.name}`, "filmcam:inspect", "filmcam:set captionCoords on", "filmcam:book", "filmcam:frames", "filmcam:prune", "filmcam:debug on"];
        for (const c of list) {
            const c0 = chats.length, f0 = forms.length;
            const n = await as(m, c, 4);
            check(`Member: /${c} refused ('Only operators can do this.'), no form, Success without a message`, n === TOLD && said(c0, m, "filmcam.cmd.no_access").length === 1 && forms.length === f0, { n, chat: chats.slice(c0).map((x) => x.message) });
        }
        check("…and nothing changed: settings, debug, no book, no release, no prune", M.ctx.settings.get().captionCoords === false && M.ctx.debug === false && handbooks(m) === 0 &&
            rel.calls.length === 0 && pr.calls.length === 0, { settings: M.ctx.settings.get(), debug: M.ctx.debug, books: handbooks(m), release: rel.calls.length, prune: pr.calls.length });
        for (const c of list) {
            const c0 = chats.length;
            const n = await as(op, c, 4);
            check(`operator: /${c} runs`, n > 0 && said(c0, op, "filmcam.cmd.no_access").length === 0, n);
        }
        await sleep(5);
        check("…each did its work: a release asked, captionCoords on, a book, a prune dry run, debug on", rel.calls.length === 1 && M.ctx.settings.get().captionCoords === true &&
            handbooks(op) === 1 && pr.calls.length === 1 && pr.calls[0].args[0] === null && M.ctx.debug === true, { release: rel.calls.length, settings: M.ctx.settings.get(), books: handbooks(op), prune: pr.calls.map((x) => x.args), debug: M.ctx.debug });
        const c1 = chats.length;
        m.commandPermissionLevel = CommandPermissionLevel.GameDirectors;
        await as(m, "filmcam:debug off");
        check("a simulated player raised to GameDirectors is an operator for the add-on", M.ctx.debug === false && said(c1, m, "filmcam.cmd.no_access").length === 0);
    } finally {
        rel.restore();
        pr.restore();
        M.ctx.debug = false;
        scriptedEnd();
    }
}, { nocheats: true });

// ── /filmcam:set ───────────────────────────────────────────────────────────────
test("book: /filmcam:set validates like the book — any letter case, 'Unknown word', telephoto hidden, no words lists; applied at once (a real job's slice budget); the console too", async () => {
    scriptedStart();
    try {
        const op = spawnSim("filmcam_set_op", Z.x0 + 12, Z.z0 + 4);
        await sleep(10);
        makeOperator(op);
        check("chat capture works", proveChat(op));
        let c0 = chats.length;
        await as(op, "filmcam:set");
        check("no words: the values, one chat line per listed setting (telephoto not listed)", said(c0, op, "filmcam.settings.caption_coords").length === 1 &&
            said(c0, op, "filmcam.settings.capture_load").length === 1 && said(c0, op, "filmcam.settings.telephoto").length === 0, chats.slice(c0).map((x) => x.message));
        c0 = chats.length;
        const n = await as(op, "filmcam:set CAPTIONCOORDS On");
        check("'CAPTIONCOORDS On' — any letter case — sets captionCoords (enum words are validated by the add-on, F30)", n > 0 && M.ctx.settings.get().captionCoords === true, { n, values: M.ctx.settings.get() });
        check("…confirmed in chat 'Coordinates on snapshots: On'", said(c0, op, "filmcam.settings.caption_coords").some((x) => hasKey(x.message, "filmcam.settings.on")), chats.slice(c0).map((x) => x.message));
        check("…stored as the world property, only non-defaults", world.getDynamicProperty(SETTINGS_PROPERTY) === '{"v":1,"captionCoords":true}', world.getDynamicProperty(SETTINGS_PROPERTY));
        const cap = captionLines(header({ eye: [10.5, -60, 20.5] }), { settings: M.ctx.settings.get() });
        check("stored at once: ctx.settings.get() — what C's viewer passes at render time — makes core captionLines add the coordinates (decision 15; the real Details page: the captionCoords test below)",
            hasKey(cap, "filmcam.msg.caption.coords"), cap);
        for (const [c, word] of [["filmcam:set captionCoords maybe", "maybe"], ["filmcam:set nope on", "nope"], ["filmcam:set telephoto on", "telephoto"], ["filmcam:set captureLoad on", "on"]]) {
            c0 = chats.length;
            const r = await as(op, c);
            const named = said(c0, op, "filmcam.msg.cmd.bad_word").some((x) => argOf(x.message, "filmcam.msg.cmd.bad_word", 0) === word);
            check(`/${c}: refused with 'Unknown word: ${word}' (in chat; Success without a message)`, r === TOLD && named, { r, chat: chats.slice(c0).map((x) => x.message) });
        }
        check("…and nothing changed by them", M.ctx.settings.get().captionCoords === true && M.ctx.settings.get().captureLoad === "normal");
        await as(op, "filmcam:set captureLoad light");
        const light = await sliceMedianMs("light");
        check(`captureLoad light: the work queue's next job runs ${CAPTURE_RAY_MS_LIGHT} ms slices (a real job on ctx.queue; median slice per tick in the detail)`,
            M.ctx.settings.get().captureLoad === "light" && light.ok && light.median >= CAPTURE_RAY_MS_LIGHT && light.median <= CAPTURE_RAY_MS_LIGHT + 1, light);
        c0 = chats.length;
        await as(op, "filmcam:set captureLoad");
        check("one word shows that setting's value ('Capture load: Light')", said(c0, op, "filmcam.settings.capture_load").some((x) => hasKey(x.message, "filmcam.settings.light")));
        await as(op, "filmcam:set captureLoad normal");
        const normal = await sliceMedianMs("normal");
        // the pacer's level depends on how fast this host ticks; its most careful one equals the light budget
        check(`captureLoad normal again: the next job's slices are the pacer's ${CAPTURE_RAY_MS.join(" / ")} ms`,
            M.ctx.settings.get().captureLoad === "normal" && normal.ok && CAPTURE_RAY_MS.some((ms) => normal.median >= ms && normal.median <= ms + 1), normal);
        const r1 = cmd("filmcam:set captionCoords off");
        await sleep(3);
        check("the console: /filmcam:set captionCoords off works", (r1?.successCount ?? 0) > 0 && M.ctx.settings.get().captionCoords === false, { r: r1?.successCount, values: M.ctx.settings.get() });
        const r2 = cmd("filmcam:set bogus on");
        await sleep(3);
        check("the console: an unknown word fails", (r2?.successCount ?? 0) === 0);
    } finally {
        resetSettings();
        scriptedEnd();
    }
}, { nocheats: true });

// ── /filmcam:release ───────────────────────────────────────────────────────────
test("book: /filmcam:release <name> lowers through ENGINE.viewfinder.release and names the player; @s works; an unknown name changes nothing; the console", async () => {
    scriptedStart();
    let lowered = true;
    const rel = spy("viewfinder", "release"), raised = spy("viewfinder", "isRaised");
    M.ENGINE.viewfinder.release = (p) => { rel.calls.push({ args: [p], tick: system.currentTick }); return lowered; };
    M.ENGINE.viewfinder.isRaised = () => lowered;
    try {
        const op = spawnSim("filmcam_rel_op", Z.x0 + 16, Z.z0 + 4), t = spawnSim("filmcam_rel_t", Z.x0 + 20, Z.z0 + 4);
        await sleep(10);
        makeOperator(op);
        check("chat capture works", proveChat(op));
        let c0 = chats.length;
        await as(op, `filmcam:release ${t.name}`);
        check("a raised player: ENGINE.viewfinder.release(that player) → 'filmcam_rel_t: camera lowered'", rel.calls.length === 1 && rel.calls[0].args[0]?.id === t.id &&
            said(c0, op, "filmcam.cmd.release.done").some((x) => argOf(x.message, "filmcam.cmd.release.done", 0) === t.name), { calls: rel.calls.length, chat: chats.slice(c0).map((x) => x.message) });
        lowered = false;
        c0 = chats.length;
        await as(op, `filmcam:release ${t.name}`);
        check("not raised: 'filmcam_rel_t: no camera raised'", said(c0, op, "filmcam.cmd.release.none").length === 1);
        c0 = chats.length;
        await as(op, "filmcam:release @s");
        check("@s names the operator", rel.calls.at(-1)?.args[0]?.id === op.id && said(c0, op, "filmcam.cmd.release.none").some((x) => argOf(x.message, "filmcam.cmd.release.none", 0) === op.name));
        c0 = chats.length;
        const calls = rel.calls.length;
        const n = await as(op, "filmcam:release filmcam_nobody_here");
        const noPlayer = said(c0, op, "filmcam.msg.cmd.no_player").length === 1;
        check("an unknown name: refused, nothing released ('No such player' in chat, or the engine's selector error)", rel.calls.length === calls && (noPlayer ? n === TOLD : n <= 0), { n, chat: chats.slice(c0).map((x) => x.message) });
        info("unknown name path", noPlayer ? "the callback got an empty array → 'No such player' (F30)" : "the engine's selector refused it before the callback");
        lowered = true;
        const r = cmd(`filmcam:release ${t.name}`);
        await sleep(3);
        check("the console can release a player by name", (r?.successCount ?? 0) > 0 && rel.calls.at(-1)?.args[0]?.id === t.id);
    } finally {
        rel.restore();
        raised.restore();
        scriptedEnd();
    }
}, { nocheats: true });

// ── /filmcam:fix ───────────────────────────────────────────────────────────────
test("book: /filmcam:fix works for a Member: restores through ENGINE.viewfinder.fix and answers, once per 20 ticks; the console is refused", async () => {
    scriptedStart();
    try {
        const m = spawnSim("filmcam_fix_m", Z.x0 + 24, Z.z0 + 4);
        await sleep(10);
        check("chat capture works", proveChat(m));
        check("a Member (no operator rights)", !M.isAdmin(m));
        let c0 = chats.length;
        let n = await as(m, "filmcam:fix");
        check("a Member who never raised a camera: 'Nothing to restore' (A's fix found no marker: only the title code is cleared)", n > 0 && said(c0, m, FIX_KEYS.title).length === 1, { n, chat: chats.slice(c0).map((x) => x.message) });
        await sleep(FIX_GAP);
        const fx = spy("viewfinder", "fix", { returns: "marker" });
        try {
            c0 = chats.length;
            n = await as(m, "filmcam:fix", 2);
            check("a stored marker restored: 'Your view is back to normal', ENGINE.viewfinder.fix(the caller)", n > 0 && fx.calls.length === 1 && fx.calls[0].args[0]?.id === m.id && said(c0, m, FIX_KEYS.marker).length === 1);
            c0 = chats.length;
            n = await as(m, "filmcam:fix", 2);
            check("again within 20 ticks: 'Wait a moment' (Success without a message: no empty red line for the PS5 Member), nothing restored", n === TOLD && fx.calls.length === 1 && said(c0, m, "filmcam.cmd.fix.wait").length === 1, { n, calls: fx.calls.length });
            await sleep(FIX_GAP);
            n = await as(m, "filmcam:fix", 2);
            check("after 20 ticks it works again", n > 0 && fx.calls.length === 2);
        } finally {
            fx.restore();
        }
        const r = cmd("filmcam:fix");
        check("the console can't fix anyone's view (a player command)", (r?.successCount ?? 0) === 0, r?.successCount);
    } finally {
        scriptedEnd();
    }
}, { nocheats: true });

// ── /filmcam:inspect ───────────────────────────────────────────────────────────
test("book: /filmcam:inspect shows the held item's data — a loaded camera's roll (stored, blank, holder), an exposed film, a snapshot, an empty hand", async () => {
    scriptedStart();
    try {
        const op = spawnSim("filmcam_insp", Z.x0 + 4, Z.z0 + 24);
        await sleep(10);
        makeOperator(op);
        const cam = loadedCamera(op, { shot: 3, slot: 0, modes: ["night"], zooms: [2] });
        deleteFrames(M.ctx.store, cam.roll, [1]); // frame 2 is blank now (pruned or developed from a copy)
        let r = await drive(async () => { runAs(op, "filmcam:inspect"); }, [close]);
        let b = r.shown[0]?.body;
        check("a camera: the inspect page with the camera's data", r.shown.length === 1 && hasKey(r.shown[0].title, "filmcam.cmd.inspect.title") && hasKey(b, "filmcam.cmd.inspect.camera"), r.shown[0]);
        check("…its film 3/12 and roll: 2 frames stored, frame 2 blank, held by the operator", argOf(b, "filmcam.cmd.inspect.film", 0) === "3" && argOf(b, "filmcam.cmd.inspect.film", 1) === "12" &&
            argOf(b, "filmcam.cmd.inspect.roll", 0) === cam.roll && argOf(b, "filmcam.cmd.inspect.roll", 1) === "2" && argOf(b, "filmcam.cmd.inspect.blank", 0) === "2" &&
            argOf(b, "filmcam.cmd.inspect.seen", 1) === op.name, bodyLines(b));
        const dataLines = (/** @type {any} */ body) => (Array.isArray(body?.rawtext) ? body.rawtext : []).filter((x) => x?.translate === "filmcam.cmd.inspect.data").map((x) => argOf(x, "filmcam.cmd.inspect.data", 0));
        check("…and its property with its schema version and bytes on a labelled line, 'Data: filmcam:cam v1 — 155 B' (v0.2 texts round: never a bare '∙ …' line under the item line)",
            JSON.stringify(dataLines(b)) === JSON.stringify(["filmcam:cam v1"]) && findKey(b, "filmcam.cmd.inspect.data")?.with?.rawtext?.[1]?.translate === "filmcam.status.bytes" &&
            !(b?.rawtext ?? []).some((x) => typeof x?.text === "string" && x.text.startsWith("∙")) && !(b?.rawtext ?? []).some((x) => x?.rawtext?.[0]?.text?.startsWith?.("∙")), bodyLines(b));
        // an offline holder (review R9): '%s (offline)' in the reader's language, '—' without a stored name, never the
        // raw player id. The holder is set in memory right before the command; a sweep pass (every 40 ticks) landing in
        // between re-stamps the operator, so that attempt is repeated.
        const GONE = "-77";
        const offlineHolder = async (name) => {
            for (let attempt = 0; attempt < 3; attempt++) {
                const e = M.ctx.store.rolls.get(cam.roll);
                if (!e) return { error: "no roll entry" };
                e.hold = GONE;
                e.holdName = name;
                const rr = await drive(async () => { runAs(op, "filmcam:inspect"); }, [close], 2);
                const holder = argOf(rr.shown[0]?.body, "filmcam.cmd.inspect.seen", 1);
                if (holder !== op.name) return { holder, raw: JSON.stringify(rr.shown[0]?.body ?? null) };
                info("offline holder", "a sweep re-stamped the holder before the page was built: repeated");
            }
            return { error: "the sweep raced three times" };
        };
        for (const [name, shown] of [["filmcam_gone", "filmcam_gone"], ["", "—"]]) {
            const o = await offlineHolder(name);
            check(`an offline holder ${name ? "with" : "without"} a stored name: 'Last seen … ∙ holder: ${shown} (offline)' through filmcam.cmd.inspect.offline, never the player id`,
                o.holder?.translate === "filmcam.cmd.inspect.offline" && argOf(o.holder, "filmcam.cmd.inspect.offline", 0) === shown && !o.raw?.includes(`"${GONE}`) && !/offline/i.test(o.raw?.replace(/filmcam\.cmd\.inspect\.offline/g, "") ?? "x"), o);
        }
        exposedFilm(op, { frames: 3, slot: 1 });
        r = await drive(async () => { runAs(op, "filmcam:inspect"); }, [close]);
        b = r.shown[0]?.body;
        check("an exposed film: frames to develop 3, shot 3, its roll with 3 stored, no blank frame", argOf(b, "filmcam.cmd.inspect.exposed", 0) === "3" && argOf(b, "filmcam.cmd.inspect.exposed", 1) === "3" &&
            argOf(b, "filmcam.cmd.inspect.roll", 1) === "3" && argOf(b, "filmcam.cmd.inspect.blank", 0) === "—", bodyLines(b));
        snapshot(op, { process: "night", slot: 2 });
        r = await drive(async () => { runAs(op, "filmcam:inspect"); }, [close]);
        b = r.shown[0]?.body;
        check("a snapshot: Night enhancement, an 80×60 picture that decodes, both properties with their bytes", hasKey(b, "filmcam.process.night") && argOf(b, "filmcam.cmd.inspect.picture", 0) === "80" &&
            argOf(b, "filmcam.cmd.inspect.picture", 1) === "60" && hasKey(b, "filmcam.cmd.inspect.readable") && JSON.stringify(dataLines(b).sort()) === JSON.stringify(["filmcam:pic", "filmcam:snap v1"]), { lines: bodyLines(b), data: dataLines(b) });
        op.selectedSlotIndex = 8;
        await sleep(2);
        r = await drive(async () => { runAs(op, "filmcam:inspect"); }, [close]);
        check("an empty hand: 'Nothing in your hand'", hasKey(r.shown[0]?.body, "filmcam.cmd.inspect.none"));
        check("every page built without builder errors", r.errors.length === 0, r.errors);
        const c = cmd("filmcam:inspect");
        check("the console has no hand: refused", (c?.successCount ?? 0) === 0);
    } finally {
        scriptedEnd();
    }
}, { nocheats: true });

test("book: 0.3 /filmcam:inspect — a P3 snapshot: the format and the picture's own size, 'readable' only if its text opens; a film with 0.2's frames, 0.3's and one of a later version: how many of each format", async () => {
    scriptedStart();
    try {
        const op = spawnSim("filmcam_insp3", Z.x0 + 14, Z.z0 + 26);
        await sleep(10);
        makeOperator(op);
        const inspect = async () => {
            const r = await drive(async () => { runAs(op, "filmcam:inspect"); }, [close]);
            check("the page was built without errors", r.errors.length === 0 && r.shown.length === 1, r.errors);
            return r.shown[0]?.body;
        };
        const snapObj = snapshotSnap({ process: "color", roll: "e2ephoto", i: 0, header: header({ w: 120, h: 90, by: op.name, byId: op.id }), by: op.name, byId: op.id, day: 5 });
        for (const [k, size] of [["240", "180"], ["160", "120"], ["120", "90"]].entries()) {
            op.getComponent("minecraft:inventory").container.setItem(0, M.ctx.items.newSnapshot({ typeId: SNAPSHOT_IDS.color, ...encodeSnapshotP3(snapObj, P3_TEXTS[k].pic) }));
            op.selectedSlotIndex = 0;
            await sleep(3);
            const b = await inspect();
            check(`a P3 snapshot: 'Picture: ${size.join("×")} ∙ P3 ∙ readable' (shot at 120×90)`, JSON.stringify([0, 1, 2].map((i) => argOf(b, "filmcam.cmd.inspect.picture", i))) === JSON.stringify([...size, "P3"]) &&
                hasKey(b, "filmcam.cmd.inspect.readable"), findKey(b, "filmcam.cmd.inspect.picture"));
        }
        const pic = P3_TEXTS[2].pic, bad = pic.slice(0, 900) + (pic[900] === "a" ? "b" : "a") + pic.slice(901);
        M.ctx.items.slot(op, 0).setDynamicProperty("filmcam:pic", bad);
        await sleep(3);
        const d = await inspect();
        check("one sign changed: 'Its data is damaged', never 'readable'; the item is as it was", hasKey(d, "filmcam.cmd.inspect.damaged") && !hasKey(d, "filmcam.cmd.inspect.readable") &&
            M.ctx.items.slot(op, 0).getDynamicProperty("filmcam:pic") === bad, bodyLines(d));
        const old = exposedFilm(op, { frames: 1, slot: 2, select: false });
        const records = [readFrame(M.ctx.store, old.roll, 0), ...F1_FILMS.map((f) => encodeFilmRecord(f.h, f.px)), JSON.stringify({ v: 1, h: {}, px: "F9:abc" })];
        exposedFilm(op, { records, slot: 1, modes: ["plain"], zooms: [1] });
        await sleep(3);
        const f = await inspect();
        check("a film's frames by format: 'R1 ×1, F1 ×2, ? ×1'", String(argOf(f, "filmcam.cmd.inspect.formats", 0)).replace(/\u00a0/g, " ") === "R1 ×1, F1 ×2, ? ×1", argOf(f, "filmcam.cmd.inspect.formats", 0));
    } finally {
        scriptedEnd();
    }
}, { nocheats: true });

test("book: v0.2 /filmcam:inspect names every frame of the held camera's film — stored, developed in the camera (CamFilm.dev), being exposed (a capture job of the roll in THE work queue), lost — and of an Exposed Film carrying FilmData.dev", async () => {
    scriptedStart();
    /** @type {string | undefined} */
    let jobId;
    try {
        const op = spawnSim("filmcam_insp2", Z.x0 + 10, Z.z0 + 26);
        await sleep(10);
        makeOperator(op);
        // a camera whose film has 6 shot frames: 1 developed in the camera, 2–4 stored, 5 lost, 6 still exposing
        const cam = loadedCamera(op, { shot: 4, slot: 0 });
        deleteFrames(M.ctx.store, cam.roll, [0]); // the darkroom deleted frame 1's record when it developed it
        const w = M.ctx.items.updateCam(M.ctx.items.slot(op, 0), (c) => ({ ...c, film: { ...c.film, n: 6, m: `${c.film.m}p1p1`, dev: [0] } }));
        check("the fixture camera: 6 frames shot, frame 1 marked developed", w?.film?.n === 6 && JSON.stringify(w?.film?.dev) === JSON.stringify([0]), w?.film);
        // frame 6 is reserved by a capture job, as the shutter leaves it until the commit (engine/capture_area.js: kind
        // "capture", data.roll, data.i); the job is held (it never steps) and cancelled below
        const q = M.ctx.queue.enqueue({
            playerId: "filmcam_e2e_inspect", kind: "capture", reserve: 0, data: { roll: cam.roll, i: 5 },
            handlers: { wait: () => true, step: () => 0, done: () => false, finish() {} },
        });
        jobId = q.ok ? q.job.jobId : undefined;
        check("a capture job of the roll is in the work queue", q.ok === true && M.ctx.queue.jobs().some((j) => j.kind === "capture" && j.data?.roll === cam.roll && j.data?.i === 5), q);
        let r = await drive(async () => { runAs(op, "filmcam:inspect"); }, [close]);
        let b = r.shown[0]?.body;
        const four = (body) => ["kept", "dev", "exposing", "blank"].map((k) => argOf(body, `filmcam.cmd.inspect.${k}`, 0));
        check("the camera: film 6/12, 3 records in the store", argOf(b, "filmcam.cmd.inspect.film", 0) === "6" && argOf(b, "filmcam.cmd.inspect.roll", 1) === "3", bodyLines(b));
        check("…'Stored frames: 2, 3, 4', 'Developed frames: 1', 'Frames being exposed: 6', 'Lost frames (blank): 5' — the developed and the exposing frame no longer read as blank",
            JSON.stringify(four(b)) === JSON.stringify(["2, 3, 4", "1", "6", "5"]), four(b));
        const lines = bodyLines(b).map((l) => l.translate).filter((k) => /inspect\.(kept|dev|exposing|blank)$/.test(k ?? ""));
        check("…four lines, in that order", JSON.stringify(lines) === JSON.stringify(["filmcam.cmd.inspect.kept", "filmcam.cmd.inspect.dev", "filmcam.cmd.inspect.exposing", "filmcam.cmd.inspect.blank"]), lines);
        if (jobId) M.ctx.queue.cancel(jobId);
        jobId = undefined;
        await sleep(2);
        r = await drive(async () => { runAs(op, "filmcam:inspect"); }, [close]);
        check("the capture job gone without a record (cancelled: a lost frame): frame 6 reads lost too", JSON.stringify(four(r.shown[0]?.body)) === JSON.stringify(["2, 3, 4", "1", "—", "5, 6"]), four(r.shown[0]?.body));
        // an Exposed Film as the rewind makes it from such a camera: fr without the developed frame, FilmData.dev carried
        const f = exposedFilm(op, { frames: 3, slot: 1, select: false });
        deleteFrames(M.ctx.store, f.roll, [0, 1]); // frame 1 developed in the camera, frame 2 gone at the table: both records are gone
        M.ctx.items.slot(op, 1).setItem(M.ctx.items.newExposedFilm({ ...f.film, fr: [2], dev: [0] }));
        op.selectedSlotIndex = 1;
        await sleep(2);
        r = await drive(async () => { runAs(op, "filmcam:inspect"); }, [close]);
        b = r.shown[0]?.body;
        check("the Exposed Film: 1 frame to develop of 3 shot; 'Stored frames: 3', 'Developed frames: 1' (the camera's mark; frame 2 left the film at the table — developed there or dropped as blank, the item can't tell: no line claims it), nothing exposing or lost",
            argOf(b, "filmcam.cmd.inspect.exposed", 0) === "1" && argOf(b, "filmcam.cmd.inspect.exposed", 1) === "3" && JSON.stringify(four(b)) === JSON.stringify(["3", "1", "—", "—"]), bodyLines(b));
        check("every page built without builder errors", r.errors.length === 0, r.errors);
    } finally {
        if (jobId) try { M.ctx.queue.cancel(jobId); } catch { /* gone */ }
        scriptedEnd();
    }
}, { nocheats: true });

// ── /filmcam:book ──────────────────────────────────────────────────────────────
test("book: /filmcam:book [player] gives a Camera Handbook (yourself, a named Member, the console naming one); a full inventory waits and gets it when a slot frees", async () => {
    scriptedStart();
    try {
        const op = spawnSim("filmcam_book_op", Z.x0 + 8, Z.z0 + 24), m = spawnSim("filmcam_book_m", Z.x0 + 12, Z.z0 + 24);
        await sleep(10);
        makeOperator(op);
        check("chat capture works", proveChat(op));
        let c0 = chats.length;
        await as(op, "filmcam:book");
        check("/filmcam:book: the operator gets one, 'You got the Camera Handbook'", handbooks(op) === 1 && said(c0, op, "filmcam.book.got").length === 1);
        c0 = chats.length;
        await as(op, `filmcam:book ${m.name}`);
        check("/filmcam:book <Member>: the Member gets one and is told; the operator hears 'Camera Handbook given'", handbooks(m) === 1 && said(c0, m, "filmcam.book.got").length === 1 &&
            said(c0, op, "filmcam.cmd.book.done").some((x) => argOf(x.message, "filmcam.cmd.book.done", 0) === m.name));
        fillInventory(m);
        c0 = chats.length;
        await as(op, `filmcam:book ${m.name}`);
        check("a full inventory: nothing dropped, the Member is asked to make room, the operator told it follows", handbooks(m) === 1 && said(c0, m, "filmcam.book.waiting").length === 1 &&
            said(c0, op, "filmcam.cmd.book.waiting").length === 1 && __book.giver()?.pending().has(m.id) === true &&
            m.dimension.getEntities({ type: "minecraft:item", location: m.location, maxDistance: 6 }).length === 0);
        m.getComponent("minecraft:inventory").container.setItem(20, undefined);
        const got = await waitFor(() => handbooks(m) === 2, RETRY_TICKS + 20, 2);
        check("a slot frees: it arrives within the 40-tick retry", got === true && __book.giver()?.pending().has(m.id) === false, handbooks(m));
        const r1 = cmd(`filmcam:book ${op.name}`);
        await sleep(3);
        check("the console names a player: it works", (r1?.successCount ?? 0) > 0 && handbooks(op) === 2);
        const r2 = cmd("filmcam:book");
        check("the console without a name: refused", (r2?.successCount ?? 0) === 0);
    } finally {
        scriptedEnd();
    }
}, { nocheats: true });

// ── /filmcam:frames ────────────────────────────────────────────────────────────
test("book: /filmcam:frames lists the Photo Frame records (n, dimension, x y z, hanger, size); n takes line n OF THE LIST SHOWN (never a frame that moved up); refusals", async () => {
    scriptedStart();
    const keys = [];
    let take = { ok: true, outcome: "taken" };
    const at = spy("frames", "adminTake");
    M.ENGINE.frames.adminTake = (p, key) => { at.calls.push({ args: [p, key], tick: system.currentTick }); return take; };
    /** A Photo Frame record far outside the loaded area (the frames area's poll skips unloaded chunks). */
    const record = (s, x, z, by, byId) => {
        const key = frameKey({ dim: "minecraft:overworld", x, y: 64, z });
        M.ctx.kv.set(key, encodePhotoFrameRecord({ v: 1, id: s.typeId, snap: JSON.parse(s.snap), pic: s.pic, by, byId }));
        if (!keys.includes(key)) keys.push(key);
        return key;
    };
    try {
        const op = spawnSim("filmcam_frames_op", Z.x0 + 16, Z.z0 + 24);
        await sleep(10);
        makeOperator(op);
        check("chat capture works", proveChat(op));
        const s = snapshot(op, { process: "bw", slot: 5, select: false });
        for (const [x, z] of [[30020, 30008], [30002, 30008]]) record(s, x, z, op.name, op.id);
        M.inject.reloadWorldStore();
        const sorted = [...keys].sort();
        let c0 = chats.length;
        let n = await as(op, "filmcam:frames 1");
        check("n before any list was shown: 'List the Photo Frames first', nothing taken", n === TOLD && at.calls.length === 0 && said(c0, op, "filmcam.cmd.frames.list_first").length === 1, { n, chat: chats.slice(c0).map((x) => x.message) });
        let r = await drive(async () => { runAs(op, "filmcam:frames"); }, [close]);
        const b = r.shown[0]?.body;
        check("the list page: 'Photo Frames with a snapshot: 2/128'", hasKey(r.shown[0]?.title, "filmcam.cmd.frames.title") && argOf(b, "filmcam.cmd.frames.head", 0) === "2" &&
            argOf(b, "filmcam.cmd.frames.head", 1) === String(FRAME_MAX), bodyLines(b));
        const lines = bodyLines(b).filter((l) => l.translate === "filmcam.cmd.frames.line");
        const pos = (k) => k.split("|").slice(2).join(" ");
        check("one line per record in key order: n, the dimension's vanilla name, x y z, the hanger, the size", lines.length === 2 && lines[0].with.rawtext[0].text === "1" &&
            lines[0].with.rawtext[2].text === pos(sorted[0]) && hasKey(lines[0], "dimension.dimensionName0") && lines[0].with.rawtext[3].text === op.name && hasKey(lines[0], "filmcam.status.kb"), lines);
        check("…and how to take one", hasKey(b, "filmcam.cmd.frames.hint"));
        c0 = chats.length;
        await as(op, "filmcam:frames 2");
        check("/filmcam:frames 2 → ENGINE.frames.adminTake(operator, line 2's key) → 'Snapshot taken from Photo Frame 2'", at.calls.length === 1 && at.calls[0].args[0]?.id === op.id &&
            at.calls[0].args[1] === sorted[1] && said(c0, op, "filmcam.cmd.frames.taken").length === 1, at.calls.map((x) => x.args[1]));
        // the world changes after the list was read: line 1's frame empties, a new frame would be number 1 in a fresh list
        M.ctx.kv.set(sorted[0], undefined);
        const newer = record(s, 30001, 30008, op.name, op.id);
        M.inject.reloadWorldStore();
        c0 = chats.length;
        await as(op, "filmcam:frames 1");
        check("line 1 emptied since the list: 'That Photo Frame holds no snapshot now', and NOT the frame that is number 1 now (spec §0: a stale answer does nothing)",
            at.calls.length === 1 && said(c0, op, "filmcam.cmd.frames.empty").length === 1, { calls: at.calls.map((x) => x.args[1]), newer });
        record(s, Number(sorted[1].split("|")[2]), 30008, "filmcam_someone_else", "-77"); // line 2's frame re-hung by someone else
        M.inject.reloadWorldStore();
        c0 = chats.length;
        await as(op, "filmcam:frames 2");
        check("line 2 re-hung with another snapshot since the list: 'Photo Frame 2 changed since the list', nothing taken", at.calls.length === 1 &&
            said(c0, op, "filmcam.cmd.frames.changed").some((x) => argOf(x.message, "filmcam.cmd.frames.changed", 0) === "2"), chats.slice(c0).map((x) => x.message));
        r = await drive(async () => { runAs(op, "filmcam:frames"); }, [close]);
        check("a fresh list numbers what is there now (the new frame first)", bodyLines(r.shown[0]?.body).filter((l) => l.translate === "filmcam.cmd.frames.line")[0]?.with.rawtext[2].text === pos(newer));
        take = { ok: false, outcome: "empty", msg: { key: "filmcam.msg.frame.empty" } };
        c0 = chats.length;
        await as(op, "filmcam:frames 1");
        check("the frames area's outcomes are mapped: 'empty' → 'That Photo Frame holds no snapshot now'", at.calls.at(-1)?.args[1] === newer && said(c0, op, "filmcam.cmd.frames.empty").length === 1);
        take = { ok: false, outcome: "rights" };
        c0 = chats.length;
        await as(op, "filmcam:frames 1");
        check("…'rights' (D re-checks isAdmin) → 'Only operators can do this.'", said(c0, op, "filmcam.cmd.no_access").length === 1);
        c0 = chats.length;
        n = await as(op, "filmcam:frames 7");
        check("a number that isn't listed: 'There is no Photo Frame number 7'", n === TOLD && said(c0, op, "filmcam.cmd.frames.bad").some((x) => argOf(x.message, "filmcam.cmd.frames.bad", 0) === "7"));
        fillInventory(op);
        const calls = at.calls.length;
        c0 = chats.length;
        await as(op, "filmcam:frames 1");
        check("a full inventory: refused before anything is taken (decision 14), 'Make room in your inventory' in chat like the command's other answers (review R6)",
            at.calls.length === calls && said(c0, op, "filmcam.msg.inv.full").length === 1, chats.slice(c0).map((x) => x.message));
        const rc = cmd("filmcam:frames 1");
        check("from the console: refused (the snapshot needs an inventory)", (rc?.successCount ?? 0) === 0 && at.calls.length === calls);
        check("the console's list works", (cmd("filmcam:frames")?.successCount ?? 0) > 0);
        // the real frames area (its stub before the merge): an answer either way, no engine failure
        at.restore();
        op.getComponent("minecraft:inventory").container.setItem(20, undefined);
        c0 = chats.length;
        await as(op, "filmcam:frames 1", 5);
        check("with the real ENGINE.frames.adminTake: 'Snapshot taken…' (area D) or 'holds no snapshot now' (the stub)",
            said(c0, op, "filmcam.cmd.frames.taken").length + said(c0, op, "filmcam.cmd.frames.empty").length === 1, chats.slice(c0).map((x) => x.message));
    } finally {
        at.restore();
        for (const k of keys) try { M.ctx.kv.set(k, undefined); } catch { /* */ }
        M.inject.reloadWorldStore();
        scriptedEnd();
    }
}, { nocheats: true });

// ── /filmcam:prune ─────────────────────────────────────────────────────────────
test("book: /filmcam:prune — a dry run page and hours through ENGINE.film.prune ('Pruned rolls: … ∙ frames: …'); under 0.25 h refused before the film area is asked", async () => {
    scriptedStart();
    const entry = { roll: "abcd1234", by: "Ann", byId: "1", frames: 12, unseenTicks: 360000, unseenHours: 5, hold: "", holdName: "" };
    let result = { ok: true, dryRun: true, minAge: 288000, rolls: [entry], frames: 12 };
    const pr = spy("film", "prune");
    M.ENGINE.film.prune = (hours) => { pr.calls.push({ args: [hours], tick: system.currentTick }); return result; };
    try {
        const op = spawnSim("filmcam_prune_op", Z.x0 + 20, Z.z0 + 24);
        await sleep(10);
        makeOperator(op);
        check("chat capture works", proveChat(op));
        let r = await drive(async () => { runAs(op, "filmcam:prune"); }, [close]);
        const b = r.shown[0]?.body;
        check("no hours: ENGINE.film.prune(null), a dry-run page: 'Rolls unseen for 4 h: 1 ∙ frames: 12', the roll, how to delete", pr.calls.length === 1 && pr.calls[0].args[0] === null &&
            hasKey(r.shown[0]?.title, "filmcam.cmd.prune.title") && argOf(b, "filmcam.cmd.prune.dry", 1) === "1" && argOf(b, "filmcam.cmd.prune.dry", 2) === "12" &&
            hasKey(b, "filmcam.cmd.prune.entry") && hasKey(b, "filmcam.cmd.prune.how"), bodyLines(b));
        check("…'Delete them: /filmcam:prune 4' — the page's own age, never '<hours>' (a smaller number deletes more)", argOf(b, "filmcam.cmd.prune.how", 0) === "4", findKey(b, "filmcam.cmd.prune.how"));
        result = { ok: true, dryRun: false, minAge: 108000, rolls: [entry, { ...entry, roll: "efgh5678" }], frames: 24 };
        let c0 = chats.length;
        await as(op, "filmcam:prune 1.5");
        check("hours 1.5: ENGINE.film.prune(1.5) → 'Pruned rolls: 2 ∙ frames: 24'", pr.calls.at(-1)?.args[0] === 1.5 &&
            said(c0, op, "filmcam.msg.cmd.pruned").some((x) => argOf(x.message, "filmcam.msg.cmd.pruned", 0) === "2" && argOf(x.message, "filmcam.msg.cmd.pruned", 1) === "24"));
        c0 = chats.length;
        const calls = pr.calls.length;
        const n = await as(op, "filmcam:prune 0.1");
        check("0.1 h: 'The age must be at least 15 min', the film area never asked", n === TOLD && pr.calls.length === calls && said(c0, op, "filmcam.cmd.prune.min").length === 1, n);
        const rc = cmd("filmcam:prune 2");
        await sleep(3);
        check("the console: /filmcam:prune 2 (the result goes to the log)", (rc?.successCount ?? 0) > 0 && pr.calls.at(-1)?.args[0] === 2);
    } finally {
        pr.restore();
        scriptedEnd();
    }
    // the real film area (or its stub before the merge): a dry run never deletes anything and shows the page
    scriptedStart();
    try {
        const op = spawnSim("filmcam_prune_op2", Z.x0 + 24, Z.z0 + 24);
        await sleep(10);
        makeOperator(op);
        const f = exposedFilm(op, { frames: 2, slot: 0 });
        const r = await drive(async () => { runAs(op, "filmcam:prune"); }, [close]);
        check("with the real film area: the dry-run page, and the film in an online inventory keeps its frames", hasKey(r.shown[0]?.title, "filmcam.cmd.prune.title") &&
            M.ctx.store.rolls.get(f.roll)?.frames.size === 2, r.shown.length);
    } finally {
        scriptedEnd();
    }
}, { nocheats: true });

// ── /filmcam:debug ─────────────────────────────────────────────────────────────
test("book: /filmcam:debug on|off switches the debug log in memory (ctx.debug); a bad word is named; the console too", async () => {
    scriptedStart();
    try {
        const op = spawnSim("filmcam_debug_op", Z.x0 + 28, Z.z0 + 24);
        await sleep(10);
        makeOperator(op);
        check("chat capture works", proveChat(op));
        let c0 = chats.length;
        await as(op, "filmcam:debug ON");
        check("'ON' (any case): ctx.debug on, 'Debug log: On'", M.ctx.debug === true && said(c0, op, "filmcam.status.debug").some((x) => hasKey(x.message, "filmcam.settings.on")));
        await as(op, "filmcam:debug off");
        check("off", M.ctx.debug === false);
        c0 = chats.length;
        const n = await as(op, "filmcam:debug maybe");
        check("'maybe': 'Unknown word: maybe', unchanged", n === TOLD && M.ctx.debug === false && said(c0, op, "filmcam.msg.cmd.bad_word").length === 1, { n, chat: chats.slice(c0).map((x) => x.message) });
        const r = cmd("filmcam:debug on");
        check("the console: debug on", (r?.successCount ?? 0) > 0 && M.ctx.debug === true);
        check("it is not a world setting (memory only, nothing stored)", world.getDynamicProperty(SETTINGS_PROPERTY) === undefined || !String(world.getDynamicProperty(SETTINGS_PROPERTY)).includes("debug"));
    } finally {
        M.ctx.debug = false;
        scriptedEnd();
    }
}, { nocheats: true });

// ── the Camera Handbook ────────────────────────────────────────────────────────
test("book: the handbook item opens the main page; every chapter page by page (Next / Back, ≤ 6 lines, 'chapter ∙ i/n'); the page-turn sound for the reader only", async () => {
    scriptedStart();
    captureStart();
    try {
        const reader = spawnSim("filmcam_reader", Z.x0 + 4, Z.z0 + 10), other = spawnSim("filmcam_other", Z.x0 + 6, Z.z0 + 10);
        await sleep(10);
        check("the harness observes the reader's sounds", proveCapture(reader));
        reader.getComponent("minecraft:inventory").container.setItem(0, new ItemStack(HANDBOOK, 1));
        reader.selectedSlotIndex = 0;
        await sleep(12);
        const rules = __book.book()?.rules();
        const counts = STORY.map((ch) => pageCount(ch, { rules }));
        // answers: main → chapter; Next to its last page; Back to its first page and on to the main page; finally close
        let backing = false, next = 0;
        const walker = (rec) => {
            const at = (k) => (rec.buttons ?? []).findIndex((b) => hasKey(b.text, k));
            if (hasKey(rec.title, "CameraHandbook")) {
                backing = false;
                if (next >= STORY.length) return { canceled: true, cancelationReason: "UserClosed" };
                return { canceled: false, selection: at(`filmcam.book.${STORY[next++]}`) };
            }
            if (!backing && at("filmcam.book.next") >= 0) return { canceled: false, selection: at("filmcam.book.next") };
            backing = true;
            return { canceled: false, selection: at("filmcam.book.back") };
        };
        const answers = 1 + counts.reduce((s, p) => s + 2 * p, 0);
        const s0 = CAPTURE.calls.length;
        const r = await drive(async () => { reader.useItemInSlot(0); }, Array.from({ length: answers }, () => walker), 15);
        check("the handbook in the air opens the main page: its name, one intro line, the five chapters", hasKey(r.shown[0]?.title, "CameraHandbook") && bodyLines(r.shown[0]?.body).length === 1 &&
            JSON.stringify(r.shown[0]?.buttons?.map((b) => b.text.translate)) === JSON.stringify(CHAPTERS.map((c) => c.title)), r.shown[0]);
        check("every answer reached its form; no builder errors", r.left === 0 && r.errors.length === 0, { left: r.left, errors: r.errors, shown: r.shown.length });
        for (const [i, ch] of STORY.entries()) {
            const pages = r.shown.filter((f) => findKey(f.title, "filmcam.book.page") && hasKey(f.title, `filmcam.book.${ch}`));
            const idx = [...new Set(pages.map((f) => argOf(f.title, "filmcam.book.page", 1)))].sort();
            check(`${ch}: all ${counts[i]} pages reached ('${ch} ∙ i/${counts[i]}'), each 1–6 lines`, idx.length === counts[i] &&
                pages.every((f) => argOf(f.title, "filmcam.book.page", 2) === String(counts[i]) && bodyLines(f.body).length >= 1 && bodyLines(f.body).length <= MAX_LINES),
            pages.map((f) => [argOf(f.title, "filmcam.book.page", 1), bodyLines(f.body).length]));
        }
        const turns = captured(s0, reader.name, "sound").filter((x) => x.value === PAGE_TURN);
        check("one page-turn sound per button pressed, for the reader (player.playSound reaches only them, F27)", turns.length === answers - 1, { turns: turns.length, presses: answers - 1 });
        check("…none for anyone else", captured(s0, other.name, "sound").length === 0);
        check("nobody else was shown a page", r.shown.every((f) => f.player === reader.name));
    } finally {
        captureEnd();
        scriptedEnd();
    }
}, { nocheats: true });

test("book: the camera chapter starts with the reader's controls (Gamepad → controller); [Other controls] cycles touch → keyboard and mouse → controller", async () => {
    scriptedStart();
    try {
        const reader = spawnSim("filmcam_ctl", Z.x0 + 8, Z.z0 + 10);
        await sleep(10);
        input.mode(reader, "Gamepad");
        const r = await drive(async () => { M.ENGINE.book.openChapter(reader, "camera"); },
            [press("filmcam.book.other_controls"), press("filmcam.book.other_controls"), press("filmcam.book.other_controls"), close]);
        const kinds = r.shown.map((f) => bodyLines(f.body)[0]?.with?.rawtext?.[0]?.translate);
        check("controller first, then touch, keyboard and mouse, controller", JSON.stringify(kinds) === JSON.stringify(["filmcam.guide.kind.controller", "filmcam.guide.kind.touch", "filmcam.guide.kind.keyboard", "filmcam.guide.kind.controller"]), kinds);
        const ctl = r.shown[0], touch = r.shown[1], kb = r.shown[2];
        check("the controller page names the left stick and the vanilla Sneak / Jump", hasKey(ctl.body, "filmcam.guide.ctl.controller.zoom") && hasKey(ctl.body, "hudScreen.tooltip.basic.sneak") && hasKey(ctl.body, "hudScreen.tooltip.basic.jump"));
        const lowerWords = (page) => (findKey(bodyLines(page?.body).find((l) => hasKey(l, "filmcam.guide.act.lower")), "filmcam.guide.ctl.either")?.with?.rawtext ?? []).map((x) => x.translate);
        check("touch lowers with 'Jump or Sneak' (Jump first: the touch Sneak button is a toggle), the controller with 'Sneak or Jump'",
            JSON.stringify(lowerWords(touch)) === JSON.stringify(["hudScreen.tooltip.basic.jump", "hudScreen.tooltip.basic.sneak"]) &&
            JSON.stringify(lowerWords(ctl)) === JSON.stringify(["hudScreen.tooltip.basic.sneak", "hudScreen.tooltip.basic.jump"]), { touch: lowerWords(touch), controller: lowerWords(ctl) });
        check("the keyboard page names the keys", hasKey(kb.body, "filmcam.guide.ctl.keyboard.zoom") && hasKey(kb.body, "filmcam.guide.ctl.keyboard.lower"));
        check("five control lines under the header", bodyLines(ctl.body).length === 6);
        // the camera menu as the build has it (A's R5 fallback MENU_ZOOM: [Zoom: …] in the menu, kept for the next raise)
        const zoomLine = bodyLines(ctl.body).find((l) => hasKey(l, "filmcam.guide.act.zoom"));
        check(`the zoom line ${VF_FALLBACKS.menuZoom ? "adds 'or the camera menu'" : "names only the stick"} (the build's menu zoom: ${VF_FALLBACKS.menuZoom})`,
            hasKey(zoomLine, "filmcam.book.ctl.or_menu") === VF_FALLBACKS.menuZoom, zoomLine);
        const modeLines = r.shown.slice(0, 3).map((f) => bodyLines(f.body).find((l) => hasKey(l, "filmcam.guide.act.mode")));
        check("the mode line adds 'or the camera menu' on every input kind (the menu's [Mode: …] is in every build)", modeLines.every((l) => hasKey(l, "filmcam.book.ctl.or_menu")), modeLines);
        const end = await drive(async () => { __book.book()?.openChapter(reader, "camera", 2).catch((e) => info("camera page 3", String(e))); }, [close]);
        const menuLines = bodyLines(end.shown[0]?.body);
        check(`the camera's last page lists the camera menu ${VF_FALLBACKS.menuZoom ? "with [Zoom: …] and says the zoom is kept for the next raise" : "without a zoom"}`,
            VF_FALLBACKS.menuZoom ? hasKey(menuLines, "filmcam.book.menu_zoom") && hasKey(menuLines, "filmcam.book.menu_keeps") && !hasKey(menuLines, "filmcam.guide.camera.menu")
                : hasKey(menuLines, "filmcam.guide.camera.menu") && !hasKey(menuLines, "filmcam.book.menu_zoom"), menuLines);
    } finally {
        scriptedEnd();
    }
}, { nocheats: true });

test("book: ENGINE.book.openChapter opens one chapter without the item (A's [Help] → camera, C's table without film → darkroom); an unknown chapter → the main page", async () => {
    scriptedStart();
    try {
        const reader = spawnSim("filmcam_chap", Z.x0 + 12, Z.z0 + 10);
        await sleep(10);
        let r = await drive(async () => { M.ENGINE.book.openChapter(reader, "darkroom"); }, [press("filmcam.book.next"), close]);
        check("darkroom: 'Darkroom ∙ 1/n', then its cost page (one line per process of the darkroom's cost table)", hasKey(r.shown[0]?.title, "filmcam.book.darkroom") &&
            argOf(r.shown[0]?.title, "filmcam.book.page", 1) === "1" && bodyLines(r.shown[1]?.body).filter((l) => hasKey(l, "filmcam.guide.dark.cost")).length === 4, r.shown.map((f) => f.title));
        const cl = bodyLines(r.shown[1]?.body);
        check("…headed by 'Frames per portion: 4 ∙ one portion costs:' with the cost lines right under it", hasKey(cl[0], "filmcam.guide.dark.portion") && argOf(cl[0], "filmcam.guide.dark.portion", 0) === "4" &&
            hasKey(cl[1], "filmcam.guide.dark.cost"), cl);
        r = await drive(async () => { M.ENGINE.book.openChapter(reader, "camera"); }, [press("filmcam.book.back"), close]);
        check("camera: page 1, and [Back] leads to the main page", hasKey(r.shown[0]?.title, "filmcam.book.camera") && hasKey(r.shown[1]?.title, "CameraHandbook"));
        r = await drive(async () => { M.ENGINE.book.openChapter(reader, "settings"); }, [close]);
        check("settings: the settings page", hasKey(r.shown[0]?.title, "filmcam.book.settings") && hasKey(r.shown[0]?.body, "filmcam.settings.caption_coords"));
        r = await drive(async () => { M.ENGINE.book.openChapter(reader, "nonsense"); }, [close]);
        check("an unknown chapter: the main page", hasKey(r.shown[0]?.title, "CameraHandbook"));
    } finally {
        scriptedEnd();
    }
}, { nocheats: true });

test("book: v0.2 — the handbook tells the game as it is: the instant shutter (frames finishing at once = the queue's limit), raising in Creative flight, [View frames], the table with the camera in hand, the thermal view's limits, Fine and Text only", async () => {
    scriptedStart();
    try {
        const reader = spawnSim("filmcam_v02", Z.x0 + 14, Z.z0 + 12);
        await sleep(10);
        const nextAll = [press("filmcam.book.next"), press("filmcam.book.next"), press("filmcam.book.next"), close];
        /** the numbers (text arguments) of the body line carrying key */
        const argsOf = (ls, key) => (findKey(ls.find((l) => hasKey(l, key)), key)?.with?.rawtext ?? []).map((a) => a.text ?? a.translate);
        let r = await drive(async () => { M.ENGINE.book.openChapter(reader, "camera"); }, nextAll);
        const cam = r.shown.filter((f) => hasKey(f.title, "filmcam.book.camera")).map((f) => bodyLines(f.body));
        check("the camera chapter has four pages (controls, raising it, the shot and the menu, the thermal view), each 1–6 lines", cam.length === 4 && cam.every((p) => p.length >= 1 && p.length <= MAX_LINES) && r.errors.length === 0,
            { pages: cam.map((p) => p.length), errors: r.errors });
        check("page 2: 'Stand still …' and, right under it, the Creative flight line (core/standing.js supported() allows a creative flyer)",
            hasKey(cam[1]?.[1], "filmcam.guide.camera.still") && hasKey(cam[1]?.[2], "filmcam.guide.camera.fly"), cam[1]);
        check(`page 3: the instant shutter, 'Frames finishing at a time: up to ${PLAYER_CAPTURES_MAX}' (core/queue.js PLAYER_CAPTURES_MAX), then the camera menu`,
            hasKey(cam[2]?.[0], "filmcam.guide.camera.instant") && JSON.stringify(argsOf(cam[2] ?? [], "filmcam.guide.camera.pending")) === JSON.stringify([String(PLAYER_CAPTURES_MAX)]) &&
            (hasKey(cam[2], "filmcam.book.menu_zoom") || hasKey(cam[2], "filmcam.guide.camera.menu")), cam[2]);
        check(`page 4: the thermal view through walls 'thickness up to ${XRAY_SPAN}, distance up to ${XRAY_RANGE}' (core/thermal.js XRAY_SPAN / XRAY_RANGE), the players' rule (${XRAY_PLAYERS}), water`,
            hasKey(cam[3], "filmcam.guide.camera.thermal") && JSON.stringify(argsOf(cam[3] ?? [], "filmcam.guide.camera.xray")) === JSON.stringify([String(XRAY_SPAN), String(XRAY_RANGE)]) &&
            hasKey(cam[3], "filmcam.guide.camera.xray_sneak") === (XRAY_PLAYERS === "notSneaking") && hasKey(cam[3], "filmcam.guide.camera.xray_never") === (XRAY_PLAYERS === "never") &&
            hasKey(cam[3], "filmcam.guide.camera.water"), cam[3]);
        const all = cam.flat();
        check("no page of the chapter says 'Exposing…' or 'wait'", !all.some((l) => /exposing|wait/.test(JSON.stringify(l))), all.length);
        r = await drive(async () => { M.ENGINE.book.openChapter(reader, "film"); }, [press("filmcam.book.next"), close]);
        const film = bodyLines(r.shown[1]?.body);
        check("the film chapter: under the Exposed Film's negatives, the film still in the camera — the camera menu's [View frames] by its own label",
            hasKey(film[0], "filmcam.guide.film.negatives") && hasKey(film[1], "filmcam.guide.film.cam_frames") && hasKey(film[1], "filmcam.vf.menu_frames") && film.length <= MAX_LINES, film);
        r = await drive(async () => { M.ENGINE.book.openChapter(reader, "darkroom"); }, [close]);
        const dark = bodyLines(r.shown[0]?.body);
        check("the darkroom chapter: an Exposed Film — or the camera in hand, whose film stays in it", hasKey(dark[0], "filmcam.guide.dark.table") && hasKey(dark[1], "filmcam.guide.dark.camera") && dark.length <= MAX_LINES, dark);
        r = await drive(async () => { M.ENGINE.book.openChapter(reader, "snapshots"); }, [close]);
        const tiers = bodyLines(r.shown[0]?.body).find((l) => hasKey(l, "filmcam.guide.snap.tiers"));
        check("the snapshot chapter lists the viewers' tiers — Fine and Text; the Simple tier is retired",
            JSON.stringify(TIERS) === JSON.stringify([...VIEWER_TIERS]) && JSON.stringify(TIERS) === JSON.stringify(["fine", "text"]) &&
            hasKey(tiers, "filmcam.tier.fine") && hasKey(tiers, "filmcam.tier.text") && !hasKey(tiers, "filmcam.tier.simple"), { TIERS, tiers });
    } finally {
        scriptedEnd();
    }
}, { nocheats: true });

test("book: settings page — a Member sees every value and 'Only operators can change these.', no setting buttons (telephoto hidden)", async () => {
    scriptedStart();
    try {
        const m = spawnSim("filmcam_set_m", Z.x0 + 16, Z.z0 + 10);
        await sleep(10);
        m.getComponent("minecraft:inventory").container.setItem(0, new ItemStack(HANDBOOK, 1));
        m.selectedSlotIndex = 0;
        await sleep(12);
        const r = await drive(async () => { m.useItemInSlot(0); }, [press("filmcam.book.settings"), close]);
        const page = r.shown[1];
        check("the values and the note", hasKey(page?.body, "filmcam.settings.caption_coords") && hasKey(page?.body, "filmcam.settings.capture_load") && hasKey(page?.body, "filmcam.settings.only_ops"), page);
        const sl = bodyLines(page?.body);
        const load = sl.filter((l) => hasKey(l, "filmcam.settings.capture_load") || hasKey(l, "filmcam.settings.capture_load_hint"));
        check("…and what Light means, in parentheses on the capture load line itself ('Capture load: Normal (Light: frames and snapshots are ready later and photos have no far land, the game stays smoother)'), not a line of its own",
            load.length === 1 && hasKey(load[0], "filmcam.settings.capture_load") && hasKey(load[0], "filmcam.settings.capture_load_hint"), sl);
        check("no setting buttons: only [Back]", JSON.stringify(page?.buttons?.map((b) => b.text.translate)) === JSON.stringify(["filmcam.book.back"]));
        check("telephoto is not listed (FEATURES.telephoto false)", !hasKey(page?.body, "filmcam.settings.telephoto"));
    } finally {
        scriptedEnd();
    }
}, { nocheats: true });

test("book: settings page — an operator toggles captionCoords (saved, confirmed, stored for the next render), cycles captureLoad, resets after a confirmation (Cancel keeps)", async () => {
    scriptedStart();
    try {
        const op = spawnSim("filmcam_set_op2", Z.x0 + 20, Z.z0 + 10);
        await sleep(10);
        makeOperator(op);
        check("chat capture works", proveChat(op));
        op.getComponent("minecraft:inventory").container.setItem(0, new ItemStack(HANDBOOK, 1));
        op.selectedSlotIndex = 0;
        await sleep(12);
        const seen = [];
        /** an answer that first notes what the world has at the moment this page is shown */
        const note = (then) => (rec) => {
            seen.push({ values: M.ctx.settings.get(), coords: hasKey(captionLines(header({ eye: [10.5, -60, 20.5] }), { settings: M.ctx.settings.get() }), "filmcam.msg.caption.coords") });
            return then(rec);
        };
        const c0 = chats.length;
        const r = await drive(async () => { op.useItemInSlot(0); }, [
            press("filmcam.book.settings"), note(press("filmcam.settings.caption_coords")), note(press("filmcam.settings.capture_load")), note(press("filmcam.settings.reset")),
            confirmNo, note(press("filmcam.settings.reset")), confirmYes, note(close),
        ]);
        check("every answer reached its form", r.left === 0 && r.errors.length === 0, { left: r.left, errors: r.errors });
        const first = r.shown[1];
        check("the operator's page: a button per listed option, then Reset and Back", JSON.stringify(first?.buttons?.map((b) => b.text.translate)) ===
            JSON.stringify(["filmcam.settings.caption_coords", "filmcam.settings.capture_load", "filmcam.settings.reset", "filmcam.book.back"]), first?.buttons);
        check("[Coordinates on snapshots: Off] → On: saved at once (ctx.settings.get() makes core captionLines add the coordinates; the real Details page: the captionCoords test)",
            seen[1]?.values.captionCoords === true && seen[1]?.coords === true && seen[0]?.coords === false, seen);
        check("…the page came back with the button reading On", hasKey(r.shown[2]?.buttons?.[0]?.text, "filmcam.settings.on"));
        check("[Capture load: Normal] → Light", seen[2]?.values.captureLoad === "light");
        const msg = r.shown.find((f) => f.kind === "message");
        check("[Reset to defaults] asks first: Cancel (vanilla) first, Reset second", hasKey(msg?.b1, "gui.cancel") && hasKey(msg?.b2, "filmcam.settings.reset"), msg);
        check("Cancel kept the values", seen[3]?.values.captionCoords === true && seen[3]?.values.captureLoad === "light");
        check("Reset restored the defaults", JSON.stringify(seen[4]?.values) === JSON.stringify(defaults()) && JSON.stringify(M.ctx.settings.get()) === JSON.stringify(defaults()), seen[4]);
        check("each change confirmed in chat: coordinates On, capture load Light, settings reset", said(c0, op, "filmcam.settings.caption_coords").length === 1 &&
            said(c0, op, "filmcam.settings.capture_load").length === 1 && said(c0, op, "filmcam.settings.reset_done").length === 1, chats.slice(c0).map((x) => x.message));
    } finally {
        resetSettings();
        scriptedEnd();
    }
}, { nocheats: true });

test("book: the settings page re-checks the rights before every write — an operator demoted while the page is open changes nothing", async () => {
    scriptedStart();
    try {
        const op = spawnSim("filmcam_demoted", Z.x0 + 24, Z.z0 + 10);
        await sleep(10);
        makeOperator(op);
        check("chat capture works", proveChat(op));
        const c0 = chats.length;
        const r = await drive(async () => { M.ENGINE.book.openChapter(op, "settings"); }, [
            (rec) => { op.commandPermissionLevel = CommandPermissionLevel.Any; return press("filmcam.settings.caption_coords")(rec); },
            close,
        ]);
        check("the page was the operator's (with the toggle)", hasKey(r.shown[0]?.buttons?.[0]?.text, "filmcam.settings.caption_coords"));
        check("nothing saved; 'Only operators can do this.'", M.ctx.settings.get().captionCoords === false && said(c0, op, "filmcam.cmd.no_access").length === 1);
        check("the page came back as a Member's", JSON.stringify(r.shown[1]?.buttons?.map((b) => b.text.translate)) === JSON.stringify(["filmcam.book.back"]));
    } finally {
        resetSettings();
        scriptedEnd();
    }
}, { nocheats: true });

// ── captionCoords at the next render ───────────────────────────────────────────
test("book: captionCoords is applied at the next render — a snapshot's Details (area C's viewer) shows the coordinates only while it is on", async () => {
    scriptedStart();
    try {
        const op = spawnSim("filmcam_caption_op", Z.x0 + 28, Z.z0 + 10);
        await sleep(10);
        makeOperator(op);
        if (planStatus().find((x) => x.path === "viewer.openSnapshot")?.implemented !== true) {
            // before the merge the viewer is a stub: the setting reaches core captionLines, which C's Details renders with
            const lineWith = () => hasKey(captionLines(header({ eye: [10.5, -60, 20.5] }), { settings: M.ctx.settings.get() }), "filmcam.msg.caption.coords");
            await as(op, "filmcam:set captionCoords on");
            const on = lineWith();
            await as(op, "filmcam:set captionCoords off");
            check("C's viewer is still a stub here: the stored setting switches core captionLines' coordinates line on and off (the Details page itself after the merge)", on && !lineWith());
            info("captionCoords", "ENGINE.viewer.openSnapshot is a stub on this branch: run this test after merging area C to see the real Details page");
            return;
        }
        snapshot(op, { process: "color", slot: 0 }); // the fixture header has eye coordinates
        await sleep(25); // past the selection hint and the press debounce
        /** Open the snapshot like a player (the item in the air); [Details] when the page has it, then close. */
        const view = async () => drive(async () => { op.useItemInSlot(0); }, [(rec) => press("filmcam.msg.viewer.btn.details")(rec) ?? close(rec), close], 15);
        const coords = (r) => r.shown.some((f) => hasKey(f.body, "filmcam.msg.caption.coords"));
        const card = (r) => r.shown.some((f) => hasKey(f.body, "filmcam.msg.caption.by"));
        await as(op, "filmcam:set captionCoords on");
        const on = await view();
        await sleep(10);
        await as(op, "filmcam:set captionCoords off");
        const off = await view();
        check("C's viewer showed the caption card both times", card(on) && card(off), { on: on.shown.map((f) => f.title), off: off.shown.map((f) => f.title) });
        check("captionCoords on: the Details page has 'Coordinates: x y z'; off right after: gone (no restart, no cache)", coords(on) && !coords(off),
            { on: on.shown.map((f) => bodyLines(f.body).map((l) => l.translate)), off: off.shown.map((f) => bodyLines(f.body).map((l) => l.translate)) });
        check("no builder errors", on.errors.length === 0 && off.errors.length === 0, [...on.errors, ...off.errors]);
    } finally {
        resetSettings();
        scriptedEnd();
    }
}, { nocheats: true });

// ── the first operator's automatic book ────────────────────────────────────────
test("book: the first operator gets the Camera Handbook once per world (the flag only when it is in the inventory); a Member none; a full inventory waits for room — for that operator only, until they leave", async () => {
    scriptedStart();
    const giver = __book.giver();
    const flag0 = M.ctx.kv.get(BOOK_FLAG);
    try {
        check("the giver is installed", !!giver);
        M.ctx.kv.set(BOOK_FLAG, undefined);
        giver.reload();
        const op1 = spawnSim("filmcam_auto_op1", Z.x0 + 4, Z.z0 + 30), mem = spawnSim("filmcam_auto_m", Z.x0 + 8, Z.z0 + 30);
        await sleep(5);
        makeOperator(op1);
        check("chat capture works", proveChat(op1));
        const c0 = chats.length;
        M.ctx.seams.autoBook = true;
        const got = await waitFor(() => handbooks(op1) === 1, JOIN_DELAY + 2 * RETRY_TICKS + 20, 2);
        check("the first operator gets one within the join delay and a check", got === true, handbooks(op1));
        const flag = M.ctx.kv.get(BOOK_FLAG);
        check("the world flag filmcam:book_given names them", typeof flag === "string" && JSON.parse(flag).to === op1.name, flag);
        check("'You got the Camera Handbook…' once; the Member gets none", said(c0, op1, "filmcam.book.got").length === 1 && handbooks(mem) === 0);
        const op2 = spawnSim("filmcam_auto_op2", Z.x0 + 12, Z.z0 + 30);
        await sleep(2);
        makeOperator(op2);
        await sleep(JOIN_DELAY + 2 * RETRY_TICKS);
        check("a second operator gets none: once per world", handbooks(op2) === 0 && handbooks(op1) === 1);
        // a full inventory: nothing given, no flag, one 'Make room…' line; a free slot → the book and the flag
        M.ctx.kv.set(BOOK_FLAG, undefined);
        giver.reload();
        op1.commandPermissionLevel = CommandPermissionLevel.Any; // already carries one: no longer an operator for this part
        op2.commandPermissionLevel = CommandPermissionLevel.Any;
        const op3 = spawnSim("filmcam_auto_op3", Z.x0 + 16, Z.z0 + 30);
        await sleep(2);
        fillInventory(op3);
        makeOperator(op3);
        const c1 = chats.length;
        await sleep(JOIN_DELAY + 2 * RETRY_TICKS + 10);
        check("a full inventory: no book, no flag, one 'Make room in your inventory: a Camera Handbook is waiting'", handbooks(op3) === 0 && M.ctx.kv.get(BOOK_FLAG) === undefined &&
            said(c1, op3, "filmcam.book.waiting").length === 1 && op3.dimension.getEntities({ type: "minecraft:item", location: op3.location, maxDistance: 6 }).length === 0,
            { books: handbooks(op3), flag: M.ctx.kv.get(BOOK_FLAG), told: said(c1, op3, "filmcam.book.waiting").length });
        op3.getComponent("minecraft:inventory").container.setItem(30, undefined);
        const later = await waitFor(() => handbooks(op3) === 1, RETRY_TICKS + 20, 2);
        check("a slot frees: the book arrives at the next 40-tick check, and only now the flag", later === true && typeof M.ctx.kv.get(BOOK_FLAG) === "string");
        // tied to the first operator: a later operator with room gets nothing while the first one (full) is online
        M.ctx.kv.set(BOOK_FLAG, undefined);
        giver.reload();
        op3.commandPermissionLevel = CommandPermissionLevel.Any;
        const op4 = spawnSim("filmcam_auto_op4", Z.x0 + 20, Z.z0 + 30);
        await sleep(2);
        fillInventory(op4);
        makeOperator(op4);
        await sleep(RETRY_TICKS + 5); // a check sees op4 first: the book waits for op4
        const op5 = spawnSim("filmcam_auto_op5", Z.x0 + 24, Z.z0 + 30);
        await sleep(2);
        makeOperator(op5);
        const c2 = chats.length;
        await sleep(JOIN_DELAY + 2 * RETRY_TICKS + 10);
        check("the first operator (op4, full) keeps the book waiting: the second operator with room (op5) gets none, no flag",
            giver.target() === op4.id && handbooks(op5) === 0 && handbooks(op4) === 0 && M.ctx.kv.get(BOOK_FLAG) === undefined && said(c2, op5, "filmcam.book.got").length === 0,
            { target: giver.target(), op4: op4.id, books5: handbooks(op5), flag: M.ctx.kv.get(BOOK_FLAG) });
        op4.remove(); // the first operator leaves: the book moves on
        const moved = await waitFor(() => handbooks(op5) === 1, 2 * RETRY_TICKS + 20, 2);
        const flag5 = M.ctx.kv.get(BOOK_FLAG);
        check("…the first operator leaves: the next operator (op5) gets it at the next check, the flag names op5", moved === true && typeof flag5 === "string" && JSON.parse(flag5).to === op5.name,
            { books5: handbooks(op5), flag: flag5 });
    } finally {
        M.ctx.seams.autoBook = false;
        try { M.ctx.kv.set(BOOK_FLAG, typeof flag0 === "string" ? flag0 : undefined); } catch { /* */ }
        giver?.reload();
        scriptedEnd();
    }
}, { nocheats: true });

// ── persistence ────────────────────────────────────────────────────────────────
persist("book: the world settings and the first operator's book flag survive a restart; /filmcam:debug does not", {
    async a() {
        const w = createSettingsWriter(M.ctx);
        const r = w.words(undefined, "captureLoad", "light"); // captureLoad only changes speed: harmless for the other areas' phase B
        const flag = M.ctx.kv.get(BOOK_FLAG);
        world.setDynamicProperty("filmcam_test:book", JSON.stringify({ stored: world.getDynamicProperty(SETTINGS_PROPERTY) ?? null, flag: typeof flag === "string" ? flag : null }));
        M.ctx.kv.set(BOOK_FLAG, JSON.stringify({ v: 1, to: "filmcam_persist", t: system.currentTick }));
        M.ctx.debug = true;
        check("captureLoad light saved", r.ok && M.ctx.settings.get().captureLoad === "light" && world.getDynamicProperty(SETTINGS_PROPERTY) === '{"v":1,"captureLoad":"light"}', world.getDynamicProperty(SETTINGS_PROPERTY));
    },
    async b() {
        const saved = JSON.parse(String(world.getDynamicProperty("filmcam_test:book") ?? "null"));
        check("phase A's note is there", !!saved);
        check("after the restart the loader read captureLoad light back", M.ctx.settings.get().captureLoad === "light" && M.ctx.settings.get().captionCoords === false, M.ctx.settings.get());
        check("the stored property is unchanged", world.getDynamicProperty(SETTINGS_PROPERTY) === saved?.stored, { now: world.getDynamicProperty(SETTINGS_PROPERTY), before: saved?.stored });
        check("the debug log is memory only: off after the restart", M.ctx.debug === false);
        const flag = M.ctx.kv.get(BOOK_FLAG);
        check("the book flag survived: the restarted giver counts the first operator's book as given (once per world)", __book.giver()?.given() === true &&
            typeof flag === "string" && JSON.parse(flag).to === "filmcam_persist", flag);
        M.ctx.kv.set(BOOK_FLAG, saved?.flag ?? undefined);
        __book.giver()?.reload();
        createSettingsWriter(M.ctx).reset(undefined);
        world.setDynamicProperty("filmcam_test:book", undefined);
        check("reset to the defaults and the earlier flag afterwards", JSON.stringify(M.ctx.settings.get()) === JSON.stringify(defaults()) && (M.ctx.kv.get(BOOK_FLAG) ?? null) === (saved?.flag ?? null));
    },
});

// ── the film store's load findings (engine/ctx.js, v0.2: orphan parts of multi-part frame records) ─────────────────
/** Part 1 of a frame whose part 0 never made it (a frame's parts k ≥ 1 are written first, part 0 last: core/film_store.js). */
const ORPHAN_PART = partKey("orph0001", 4, 1);
persist("book: v0.2 — a frame part left without its frame (a crash between the writes of one multi-part record) is deleted at the next world load, and the load says so once in the log", {
    async a() {
        M.ctx.kv.set(ORPHAN_PART, "x");
        check("the orphan part is in the world before the restart", M.ctx.kv.get(ORPHAN_PART) === "x" && ORPHAN_PART === "filmcam:fr|orph0001|4|1", ORPHAN_PART);
    },
    async b() {
        check("the log is observed from before the world load (console.warn wrapped when this module loaded)", LOAD_LOG.ok);
        check("the part is gone after the restart (core loadStore deleted it)", M.ctx.kv.get(ORPHAN_PART) === undefined, M.ctx.kv.get(ORPHAN_PART));
        const lines = LOAD_LOG.lines.filter((l) => l.includes(ORPHAN_PART));
        check("ctx logged it once at load: 'film store at load: frame parts without their frame deleted: filmcam:fr|orph0001|4|1'",
            lines.length === 1 && lines[0].includes("film store at load: frame parts without their frame deleted: ") && !/Error/.test(lines[0]), LOAD_LOG.lines);
    },
});

// ── a roll record this version cannot read (v0.2 texts round: 'never destroy what this version cannot read') ──────
/** A newer version's roll record ("v":2): v0.2 used to replace it at load by a fresh record (by '', seen = now). */
const NEWER_ROLL = JSON.stringify({ v: 2, by: "Future", byId: "-7", next: 9, seen: 77, hold: "", holdName: "", album: ["kept"] });
const NEWER_ROLLS = ["newr0001", "newr0002"]; // the first with a frame under it, the second with none
persist("book: v0.2 — a roll record this version cannot read (a newer version's) survives the world load byte for byte, with or without frames: indexed as opaque, its frame counted, never rewritten", {
    async a() {
        for (const r of NEWER_ROLLS) M.ctx.kv.set(rollKey(r), NEWER_ROLL);
        M.ctx.kv.set(storeFrameKey(NEWER_ROLLS[0], 2), '{"v":1,"px":"x"}');
        check("the records are in the world before the restart", NEWER_ROLLS.every((r) => M.ctx.kv.get(rollKey(r)) === NEWER_ROLL));
    },
    async b() {
        try {
            check("both records are byte-identical after the load (the old load recreated the first and deleted the second)",
                NEWER_ROLLS.every((r) => M.ctx.kv.get(rollKey(r)) === NEWER_ROLL), NEWER_ROLLS.map((r) => M.ctx.kv.get(rollKey(r))));
            const e = rollInfo(M.ctx.store, NEWER_ROLLS[0]), e2 = rollInfo(M.ctx.store, NEWER_ROLLS[1]);
            check("indexed as opaque: the first with its frame 2 (counted in the store), the second with none", e?.opaque === true && JSON.stringify([...(e?.frames ?? [])]) === "[2]" &&
                e2?.opaque === true && e2.frames.size === 0, { e: e && { opaque: e.opaque, frames: [...e.frames] }, e2: e2 && { opaque: e2.opaque, frames: [...e2.frames] } });
            check("the log is observed from before the world load", LOAD_LOG.ok);
            // ctx's own lines (the harness's FILMCAM_E2E lines can quote the collected log in an earlier check's detail)
            const lines = LOAD_LOG.lines.filter((l) => !l.includes("FILMCAM_E2E") && NEWER_ROLLS.every((r) => l.includes(r)));
            check("ctx named them once at load ('film store at load: roll records …: newr0001, newr0002')", lines.length === 1 && lines[0].includes("film store at load: roll records ") && !/Error/.test(lines[0]), LOAD_LOG.lines);
        } finally {
            for (const r of NEWER_ROLLS) M.ctx.kv.set(rollKey(r), undefined);
            M.ctx.kv.set(storeFrameKey(NEWER_ROLLS[0], 2), undefined);
            M.inject.reloadWorldStore();
            check("cleaned up: no planted record left, none indexed", NEWER_ROLLS.every((r) => M.ctx.kv.get(rollKey(r)) === undefined && !rollInfo(M.ctx.store, r)));
        }
    },
});

// ── hooks for the real-client bots (tests/e2e/bot/bots_book.mjs) ───────────────
// The runner sends `scriptevent filmcam_test:book {"id":N,"op":…}` through the console; the answer is a log line
// FILMCAM_BOT {"id":N,…} (the same format as the harness's own bot hook, which ignores this event id).
const botReply = (id, obj) => console.warn("FILMCAM_BOT " + JSON.stringify({ id, ...obj }));
async function bookHook(req) {
    const p = req.name ? world.getPlayers({ name: req.name })[0] : undefined;
    if (req.name && !p) return { error: `no player ${req.name}` };
    switch (req.op) {
        case "state":
            return { settings: M.ctx.settings.get(), stored: world.getDynamicProperty(SETTINGS_PROPERTY) ?? null, debug: M.ctx.debug, flag: M.ctx.kv.get(BOOK_FLAG) ?? null, autoBook: M.ctx.seams.autoBook };
        case "player":
            return { books: handbooks(p), admin: M.isAdmin(p), perm: p.playerPermissionLevel, cmd: p.commandPermissionLevel, slot: p.selectedSlotIndex };
        case "autobook": {
            if (req.clear) {
                M.ctx.kv.set(BOOK_FLAG, undefined);
                __book.giver()?.reload();
            }
            if (typeof req.on === "boolean") M.ctx.seams.autoBook = req.on;
            return { ok: true, flag: M.ctx.kv.get(BOOK_FLAG) ?? null, autoBook: M.ctx.seams.autoBook };
        }
        case "reset":
            resetSettings();
            M.ctx.debug = false;
            M.ctx.seams.autoBook = false;
            return { ok: true };
        case "clearbooks": {
            const c = p.getComponent("minecraft:inventory").container;
            for (let i = 0; i < c.size; i++) if (c.getItem(i)?.typeId === HANDBOOK) c.setItem(i, undefined);
            return { ok: true };
        }
        default:
            return { error: `unknown op ${req.op}` };
    }
}
system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "filmcam_test:book") return;
    let req;
    try { req = JSON.parse(ev.message ?? "{}"); } catch (e) { botReply(-1, { error: String(e) }); return; }
    bookHook(req).then((r) => botReply(req.id, r)).catch((e) => botReply(req.id, { error: String(e) }));
});
