// Area E's real-client checks (tests/e2e/run.sh --bots; run_bots.mjs calls bookBots after the foundation's own test):
// every /filmcam: command typed by a real Member and a real Operator with cheats OFF (the engine's own rights check,
// F30), /filmcam:fix for a Member, names and @s (and @a refused), enum words validated by the add-on, the console's
// English status line, and the Camera Handbook used like a real client (the item, the settings page as an Operator
// and as a Member, the first operator's automatic book). The scene is read through the test build's hook
// `scriptevent filmcam_test:book {…}` → `FILMCAM_BOT {…}` (tests/e2e/scripts/e2e_book.js).
import { consoleCmd, serverLog, check, info, out, setTest, sleep, hasKey, argOf } from "./lib.mjs";
import { selectSlot, useItem } from "./items.mjs";

let seq = Math.floor(Math.random() * 1e6) * 1000 + 500;
/** Ask area E's hook (the harness's own hook answers only filmcam_test:bot). */
async function book(op, args = {}, ms = 20000) {
    const id = ++seq;
    const got = serverLog.waitFor((l) => l.includes(`FILMCAM_BOT {"id":${id},`), ms);
    consoleCmd(`scriptevent filmcam_test:book ${JSON.stringify({ id, op, ...args })}`);
    const line = await got;
    const r = JSON.parse(line.slice(line.indexOf("FILMCAM_BOT ") + "FILMCAM_BOT ".length).trim());
    if (r.error) throw new Error(`book hook ${op}: ${r.error}`);
    return r;
}

/** Log a received form in the renderer's format (tests/e2e/render_forms.mjs). */
function logForm(test, player, f) {
    if (f) out({ test, form: { kind: f.kind, player, title: f.title, body: f.body, buttons: f.buttons, fields: f.fields, b1: f.b1, b2: f.b2, real: true } });
}
let TEST = "";
const T = (name) => { TEST = name; setTest(name); };
async function form(bot, ms) {
    const f = await bot.nextForm(ms);
    logForm(TEST, bot.name, f);
    return f;
}
/** The engine refused it as a Member's command (permission level). */
const refused = (r) => !r.ok && r.ids.includes("commands.generic.error.permissions");
/** Our commands answer in chat or a form, not in command_output: "no engine error" is what a bot can see. */
const ran = (r) => !r.ids.some((id) => /error|disabled|permission|selector/i.test(id));
/**
 * No command_output at all: our refusals answer in chat and report Success without a message (engine/cmd_origin.js —
 * BDS sends a Failure without a message as an output with an empty message_id: an empty red line on a real client).
 */
const silent = (r) => r.timeout === true && r.ids.length === 0;
/** Wait for a chat line with key (since index from). */
async function chatLine(bot, from, key, ms = 3000) {
    for (let t = 0; t < ms; t += 100) {
        const m = bot.chatWith(from, key);
        if (m.length) return m;
        await sleep(100);
    }
    return [];
}

/**
 * @param {{ host: any, guest: any }} bots the foundation's BotHost (a real Operator by now) and BotGuest (a Member)
 */
export async function bookBots({ host, guest }) {
    // ── commands ─────────────────────────────────────────────────────────────
    T("bot E: every /filmcam: command typed by a real Member and a real Operator, cheats off");
    await book("reset");
    const mine = (guest.commands ?? []).filter((c) => c.name.startsWith("filmcam:"));
    check("the client gets the nine /filmcam: commands: fix for everyone (any), the eight others operator-only (gamedirectors)", mine.length === 9 &&
        mine.every((c) => (c.name === "filmcam:fix" ? c.permission_level === "any" : c.permission_level === "gamedirectors")), mine.map((c) => [c.name, c.permission_level]));
    for (const c of ["/filmcam:status", `/filmcam:release ${host.name}`, "/filmcam:inspect", "/filmcam:set captionCoords on", "/filmcam:book", "/filmcam:frames", "/filmcam:prune", "/filmcam:debug on"]) {
        const r = await guest.cmd(c);
        check(`Member: the engine refuses ${c.split(" ")[0]}`, refused(r), r.ids);
    }
    let st = await book("state");
    let g = await book("player", { name: guest.name });
    check("…nothing changed, no form, no book", st.settings.captionCoords === false && st.debug === false && g.books === 0 && (await guest.noForm(800)), { st, g });
    let c0 = guest.chat.length;
    let r = await guest.cmd("/filmcam:fix", 1200);
    let fixed = await chatLine(guest, c0, "filmcam.cmd.fix.title");
    check("a real Member's /filmcam:fix works with cheats off: 'Nothing to restore' (no marker)", ran(r) && fixed.length === 1, { r, chat: guest.chat.slice(c0).map((x) => x.message) });
    await sleep(1200);
    c0 = guest.chat.length;
    await guest.cmd("/filmcam:fix", 50);
    const second = await guest.cmd("/filmcam:fix", 1500);
    const wait = await chatLine(guest, c0, "filmcam.cmd.fix.wait");
    check("…twice within a second: the second answers 'Wait a moment'", wait.length === 1 && guest.chatWith(c0, "filmcam.cmd.fix.title").length === 1, guest.chat.slice(c0).map((x) => x.message));
    check("…and that refusal sends no command_output (no empty red line next to the answer)", silent(second), second);

    // the Operator, each command
    r = await host.cmd("/filmcam:status", 1500);
    let f = await form(host);
    check("Operator: /filmcam:status → the status page, as the client receives it", ran(r) && hasKey(f?.title, "filmcam.status.title") && hasKey(f?.body, "filmcam.status.store") && hasKey(f?.body, "filmcam.status.version"), f?.title);
    if (f) host.answer(f, "close");
    c0 = host.chat.length;
    r = await host.cmd(`/filmcam:release ${guest.name}`, 1200);
    let lines = await chatLine(host, c0, "filmcam.cmd.release.none");
    check("Operator: /filmcam:release BotGuest (a name) → 'BotGuest: no camera raised'", ran(r) && lines.length === 1 && argOf(lines[0].message, "filmcam.cmd.release.none", 0) === guest.name, { r, chat: host.chat.slice(c0).map((x) => x.message) });
    c0 = host.chat.length;
    r = await host.cmd("/filmcam:release @s", 1200);
    lines = await chatLine(host, c0, "filmcam.cmd.release.none");
    check("Operator: /filmcam:release @s works (F30)", ran(r) && lines.length === 1 && argOf(lines[0].message, "filmcam.cmd.release.none", 0) === host.name, r);
    c0 = host.chat.length;
    r = await host.cmd("/filmcam:release @a", 2000);
    await sleep(500);
    check("Operator: /filmcam:release @a is refused by the engine with cheats off (F30), our callback never runs", !r.ok && host.chatWith(c0, "filmcam.cmd.release.none").length === 0, r);
    info("@a refusal ids", r.ids);
    r = await host.cmd("/filmcam:inspect", 1500);
    f = await form(host);
    check("Operator: /filmcam:inspect → the held item page", ran(r) && hasKey(f?.title, "filmcam.cmd.inspect.title"), f?.title);
    if (f) host.answer(f, "close");
    c0 = host.chat.length;
    r = await host.cmd("/filmcam:set", 1200);
    lines = await chatLine(host, c0, "filmcam.settings.capture_load");
    check("Operator: /filmcam:set → the values in chat", ran(r) && host.chatWith(c0, "filmcam.settings.caption_coords").length === 1 && lines.length === 1, host.chat.slice(c0).map((x) => x.message));
    c0 = host.chat.length;
    r = await host.cmd("/filmcam:set captionCoords on", 1200);
    await chatLine(host, c0, "filmcam.settings.caption_coords");
    st = await book("state");
    check("Operator: /filmcam:set captionCoords on → saved (the world property) and confirmed", ran(r) && st.settings.captionCoords === true && st.stored === '{"v":1,"captionCoords":true}' &&
        host.chatWith(c0, "filmcam.settings.caption_coords").some((x) => hasKey(x.message, "filmcam.settings.on")), { r, st });
    r = await host.cmd("/filmcam:set CaptionCoords OFF", 1200);
    await sleep(500);
    st = await book("state");
    check("Operator: 'CaptionCoords OFF' — any letter case, through a real client", st.settings.captionCoords === false, { r, st });
    c0 = host.chat.length;
    r = await host.cmd("/filmcam:set nope on", 1500);
    lines = await chatLine(host, c0, "filmcam.msg.cmd.bad_word");
    if (lines.length) {
        check("Operator: an unknown setting word reaches the add-on (enum values not enforced, F30) → 'Unknown word: nope'", argOf(lines[0].message, "filmcam.msg.cmd.bad_word", 0) === "nope", lines);
        check("…answered only in chat: no command_output (no empty red line)", silent(r), r);
    } else check("Operator: an unknown setting word is refused (by the engine's parser on this build)", !r.ok, r);
    info("unknown enum word", { ids: r.ids, toAddon: lines.length > 0 });
    c0 = guest.chat.length;
    const c1 = host.chat.length;
    r = await host.cmd(`/filmcam:book ${guest.name}`, 1200);
    await chatLine(guest, c0, "filmcam.book.got");
    g = await book("player", { name: guest.name });
    check("Operator: /filmcam:book BotGuest → the Member gets a handbook and is told; the operator too", ran(r) && g.books === 1 && guest.chatWith(c0, "filmcam.book.got").length === 1 &&
        host.chatWith(c1, "filmcam.cmd.book.done").length === 1, { r, g });
    r = await host.cmd("/filmcam:book @s", 1200);
    await sleep(500);
    let h = await book("player", { name: host.name });
    check("Operator: /filmcam:book @s → a handbook for the operator", ran(r) && h.books >= 1, h);
    r = await host.cmd("/filmcam:frames", 1500);
    f = await form(host);
    check("Operator: /filmcam:frames → the Photo Frame list", ran(r) && hasKey(f?.title, "filmcam.cmd.frames.title"), f?.title);
    if (f) host.answer(f, "close");
    r = await host.cmd("/filmcam:prune", 1500);
    f = await form(host);
    check("Operator: /filmcam:prune → the dry-run page of the film store", ran(r) && hasKey(f?.title, "filmcam.cmd.prune.title"), f?.title);
    if (f) host.answer(f, "close");
    c0 = host.chat.length;
    r = await host.cmd("/filmcam:prune 0.1", 1500);
    lines = await chatLine(host, c0, "filmcam.cmd.prune.min");
    check("Operator: /filmcam:prune 0.1 (a Float) → 'The age must be at least 15 min', in chat only (no command_output)", lines.length === 1 && silent(r), { r, chat: host.chat.slice(c0).map((x) => x.message) });
    r = await host.cmd("/filmcam:debug on", 1200);
    await sleep(400);
    st = await book("state");
    const debugOn = st.debug;
    await host.cmd("/filmcam:debug off", 1200);
    await sleep(400);
    st = await book("state");
    check("Operator: /filmcam:debug on, then off (memory only)", debugOn === true && st.debug === false, { debugOn, st });
    c0 = host.chat.length;
    r = await host.cmd("/filmcam:fix", 1200);
    check("Operator: /filmcam:fix works too", ran(r) && (await chatLine(host, c0, "filmcam.cmd.fix.title")).length === 1, r);
    // the console: one English line in the server log
    const logLine = serverLog.waitFor((l) => /Film Camera v\d+\.\d+\.\d+; running /.test(l), 15000).catch(() => undefined);
    consoleCmd("filmcam:status");
    const line = await logLine;
    check("the server console: /filmcam:status answers one English line", !!line && /store frames \d+\/192/.test(line) && /captionCoords=(on|off)/.test(line), line?.replace(/^.*INFO\] /, "").slice(0, 300));

    // ── the handbook as a real client ────────────────────────────────────────
    T("bot E: the Camera Handbook used by a real client — the Operator's settings page, the Member's, the first operator's automatic book");
    for (let i = 0; i < 30 && host.findSlot("filmcam:handbook") < 0; i++) await sleep(100);
    const hs = host.findSlot("filmcam:handbook");
    let used = hs >= 0 && (await selectSlot(host, hs)) && (await useItem(host));
    f = used ? await form(host, 6000) : undefined;
    check("the Operator uses the handbook (a real item use) → the main page with the five chapters", hasKey(f?.title, "CameraHandbook") && f?.buttons?.length === 5 &&
        hasKey(f.buttons[4].text, "filmcam.book.settings"), { used, title: f?.title, buttons: f?.buttons?.map((b) => b.text) });
    if (f) {
        host.press(f, "filmcam.book.settings");
        f = await form(host);
        check("the Operator's settings page: a button per setting, Reset, Back", f?.buttons?.length === 4 && hasKey(f.buttons[0].text, "filmcam.settings.caption_coords") &&
            hasKey(f.buttons[2].text, "filmcam.settings.reset"), f?.buttons?.map((b) => b.text));
        c0 = host.chat.length;
        host.press(f, "filmcam.settings.caption_coords");
        f = await form(host);
        st = await book("state");
        check("[Coordinates on snapshots: Off] pressed on a real client → On (saved, the page back with On, confirmed in chat)", st.settings.captionCoords === true &&
            hasKey(f?.buttons?.[0]?.text, "filmcam.settings.on") && host.chatWith(c0, "filmcam.settings.caption_coords").length === 1, { st, button: f?.buttons?.[0]?.text });
        if (f) {
            host.press(f, "filmcam.settings.reset");
            const m = await form(host);
            check("[Reset to defaults] asks with a real message form (Cancel / Reset)", m?.kind === "message" && hasKey(m.b1, "gui.cancel") && hasKey(m.b2, "filmcam.settings.reset"), m);
            if (m) host.answer(m, 1);
            f = await form(host);
            st = await book("state");
            check("Reset → the defaults", st.settings.captionCoords === false && st.settings.captureLoad === "normal", st.settings);
            if (f) host.answer(f, "close");
        }
    }
    for (let i = 0; i < 30 && guest.findSlot("filmcam:handbook") < 0; i++) await sleep(100);
    const gs = guest.findSlot("filmcam:handbook");
    used = gs >= 0 && (await selectSlot(guest, gs)) && (await useItem(guest));
    f = used ? await form(guest, 6000) : undefined;
    if (f) {
        guest.press(f, "filmcam.book.settings");
        f = await form(guest);
    }
    check("the Member's settings page as the client gets it: the values, 'Only operators…', only [Back]", f?.buttons?.length === 1 && hasKey(f.buttons[0].text, "filmcam.book.back") &&
        hasKey(f?.body, "filmcam.settings.only_ops") && hasKey(f?.body, "filmcam.settings.caption_coords"), { used, body: f?.body, buttons: f?.buttons?.map((b) => b.text) });
    if (f) guest.answer(f, "close");
    // the automatic book: the flag cleared, the Operator online for long → given at the next 40-tick check
    await book("clearbooks", { name: host.name });
    await book("autobook", { clear: true, on: true });
    h = { books: 0 };
    for (let i = 0; i < 40 && h.books === 0; i++) {
        await sleep(200);
        h = await book("player", { name: host.name });
    }
    st = await book("state");
    g = await book("player", { name: guest.name });
    check("the first operator's automatic book reaches a real Operator (the flag set), the Member gets none", h.books === 1 && typeof st.flag === "string" && JSON.parse(st.flag).to === host.name && g.books === 1,
        { host: h, flag: st.flag, guestBooks: g.books });
    await book("autobook", { on: false });
    await book("reset");
}
