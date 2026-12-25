#!/usr/bin/env node
// Real-client checks (tests/e2e/run.sh --bots): bedrock-protocol bots join the cheats-off test BDS like players.
// Extend with the add-on's own checks; the skill's assets/examples/tests/run_bots.mjs is a full V1–V10 run.
// Bot protocol: bedrock-protocol 3.61.0 knows up to 1.26.60 — BDS 1.26.13.x and 1.26.66.x are verified, 1.26.70.x isn't.
import { Bot, hook, consoleCmd, serverLog, check, out, setTest, results, sleep, hasKey } from "./lib.mjs";
import { bookBots } from "./bots_book.mjs"; // area E: every command as a real Member / Operator, the handbook
import { photoBots } from "./bots_photo.mjs"; // v0.3: the bytes a client receives of the photos

/** Log a received form in the renderer's format (tests/e2e/render_forms.mjs). */
function logForm(test, player, f) {
    if (f) out({ test, form: { kind: f.kind, player, title: f.title, body: f.body, buttons: f.buttons, fields: f.fields, b1: f.b1, b2: f.b2, real: true } });
}

async function main() {
    serverLog.start();
    await sleep(500);
    const host = new Bot("BotHost"), guest = new Bot("BotGuest");
    try {
        const T = "bot: rights, commands and a real form as real clients";
        setTest(T);
        await hook("setup");
        await guest.connect();
        check("a joining player is a Member", guest.abilities?.perm === "member" && guest.abilities?.cmd === "normal", guest.abilities);
        await host.connect();
        consoleCmd(`op ${host.name}`);
        for (let i = 0; i < 40 && host.abilities?.perm !== "operator"; i++) await sleep(100);
        check("op from the console makes a real Operator", host.abilities?.perm === "operator", host.abilities);
        let r = await host.cmd("/time set 1000");
        check("cheats are off (control: /time set is disabled)", !r.ok && r.ids.includes("commands.generic.disabled"), r);
        const mine = (guest.commands ?? []).filter((c) => c.name.startsWith("filmcam:"));
        check("the add-on's commands are sent to clients as operator-only, /filmcam:fix for everyone (spec §11)", mine.length > 0 &&
            mine.every((c) => c.permission_level === (c.name === "filmcam:fix" ? "any" : "gamedirectors")), mine.map((c) => [c.name, c.permission_level]));
        r = await host.cmd("/filmcam:status", 1500);
        const f = await host.nextForm();
        logForm(T, host.name, f);
        check("a real Operator types /filmcam:status with cheats off and gets the status form", hasKey(f?.title, "filmcam.status.title"), { r, title: f?.title });
        if (f) host.answer(f, 0);
        r = await guest.cmd("/filmcam:status");
        check("the engine refuses a Member's /filmcam:status", !r.ok && r.ids.includes("commands.generic.error.permissions"), r.ids);
        check("…and the Member gets no form", await guest.noForm(), guest.forms.length);
        await bookBots({ host, guest });
        await photoBots({ guest });
    } catch (e) {
        check("no exception", false, `${e}\n${e?.stack ?? ""}`);
    } finally {
        host.close();
        guest.close();
        await sleep(500);
        serverLog.stop();
        const failed = results.filter((x) => !x.pass);
        out({ done: true, phase: "bots", passed: results.length - failed.length, failed: failed.length });
        process.exit(0);
    }
}
main();
