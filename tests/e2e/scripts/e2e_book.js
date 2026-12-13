// E2E tests of area E — the Camera Handbook, settings and the /filmcam: commands (spec §11, P5). Owned by that area's
// agent (docs/engine-plan.md §9). The two command tests below came from the old e2e_tests.js; E extends them (the full
// status page, /filmcam:fix as an Any command, …).
// Every test name starts with "book: " (filters: run-filter.sh "book:", E2E_FILTER="book:"); build and stand only in
// ZONES.book; leave nothing behind (sims, injections, settings and fixture rolls are reset by the harness after each
// test). Engine failures (ctx.error) during a test fail it. The harness turns the automatic handbook off for every test
// (M.ctx.seams.autoBook = false); a test of the auto-give turns it on for itself.
import { CommandPermissionLevel } from "@minecraft/server";
import { REGISTERED as COMMAND_DEFS } from "./commands.js";
import {
    M, test, check, info, sleep, cmd, ZONES, nocheats, spawnSim, removeSims, makeOperator, runAs, scriptedStart, scriptedEnd,
    proveChat, chatWith, chats, forms, drive, press, hasKey, CHAT,
} from "./e2e_harness.js";

const Z = ZONES.book;

test("book: commands registered for operators, no cheats needed", async () => {
    check("every /filmcam: command needs GameDirectors and works without cheats", COMMAND_DEFS.length > 0 &&
        COMMAND_DEFS.every((d) => d.permissionLevel === CommandPermissionLevel.GameDirectors && d.cheatsRequired === false && d.name.startsWith("filmcam:")),
        COMMAND_DEFS.map((d) => [d.name, d.permissionLevel, d.cheatsRequired]));
    const r = cmd("filmcam:status");
    check("the server console can run /filmcam:status", (r?.successCount ?? 0) > 0, r?.successCount);
}, { nocheats: true });

test("book: player V1: an operator's /filmcam:status shows the status page; a Member is refused", async () => {
    scriptedStart();
    try {
        const host = spawnSim("filmcam_host", Z.x0 + 4, Z.z0 + 16), guest = spawnSim("filmcam_guest", Z.x0 + 8, Z.z0 + 16);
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
        if (nocheats()) info("V1 note", "cheats are OFF on this server; whether a REAL player can type the command needs a real client: run.sh --bots");
    } finally {
        scriptedEnd();
        removeSims();
    }
}, { nocheats: true });
