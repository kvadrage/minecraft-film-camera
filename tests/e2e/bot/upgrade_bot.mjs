// The real client of run-upgrade.sh: one player whose INVENTORY lives through all four steps (a simulated player's goes with
// it). `node upgrade_bot.mjs make|forward|back|again`. The name and the ids are fixed: BDS keys an offline client's data by
// its SelfSignedId (CLAUDE.md F69). It opens a snapshot of its own and takes one frame with its own camera in every step.
import { Bot, check, consoleCmd, hasKey, info, out, results, serverLog, setTest, sleep, textOf } from "./lib.mjs";
import { selectSlot, useItem } from "./items.mjs";
import { collapsePictureText } from "../scripts/e2e_picture.js";

const step = process.argv[2];
const NAME = "BetaKid";
const SAVED = { SelfSignedId: "0f11ca30-0000-4000-8000-00000000be7a", DeviceId: "0f11ca30-0000-4000-8000-0000000de71c" };
let seq = Date.now() % 1e9;
async function walk(op, ms = 180000) {
    const id = ++seq;
    const got = serverLog.waitFor((l) => l.includes(`FILMCAM_BOT {"id":${id},`), ms);
    consoleCmd(`scriptevent filmcam_walk:bot ${JSON.stringify({ id, op, name: NAME })}`);
    const line = await got, r = JSON.parse(line.slice(line.indexOf("FILMCAM_BOT ") + "FILMCAM_BOT ".length).trim());
    if (r.error) throw new Error(`${op}: ${r.error}`);
    return r;
}
async function dump(name) {
    const got = serverLog.waitFor((l) => l.includes(`FILMCAM_WALK {"dumped":"${name}"`), 60000);
    consoleCmd(`scriptevent filmcam_walk:dump ${name}`);
    await got;
}

setTest(`upgrade bot: ${step}`);
serverLog.start();
const bot = new Bot(NAME, { skinData: SAVED });
try {
    await bot.connect(60000);
    await sleep(4000);
    let s = await walk("place");
    if (step !== "make") await dump(`${step}.join.bot`);
    if (step === "make" || step === "forward") s = await walk("bag");
    await sleep(2000);
    check("four snapshots, a camera and film rolls lie in the client's inventory", [0, 1, 2, 3].every((i) => s.items[i]?.startsWith("filmcam:snapshot_")) && s.items[4] === "filmcam:camera", s.items);
    const mine = step === "make" ? [0, 1, 2, 3] : [0, 1, 2, 3, 6]; // slot 6: a snapshot of the newer version, from `forward` on
    for (const i of mine) {
        await selectSlot(bot, i);
        await useItem(bot);
        const f = await bot.nextForm(20000);
        const body = collapsePictureText(textOf(f?.body)), damaged = hasKey(f?.body, "filmcam.msg.viewer.damaged");
        if (i === 6 && step === "back") check("a newer version's snapshot in the inventory: 'damaged … keep it'", damaged && hasKey(f.body, "filmcam.viewer.newer"), { title: f?.title });
        else check(`snapshot ${i} opens for the client with its picture`, !damaged && body.startsWith("[picture tc "), { title: f?.title, body: body.slice(0, 200) });
        if (!damaged) out({ page: `bot.${i}.${step}`, i: 0, title: f?.title, body });
        if (f) bot.answer(f, "close");
        await sleep(1200);
    }
    const n0 = s.film?.n ?? 0;
    await selectSlot(bot, 4);
    await sleep(1200);
    await useItem(bot);
    await sleep(1500);
    s = await walk("state");
    check("the client's press raises its camera", s.up === true, s.up);
    await useItem(bot);
    await sleep(1000);
    s = await walk("wait");
    check(`the client's camera took frame ${n0 + 1} of its roll`, s.film?.n === n0 + 1, s.film);
    await walk("lower");
    await dump(`${step}.bot`);
} catch (e) {
    check("no exception", false, String(e?.stack ?? e));
}
info("done", { passed: results.filter((r) => r.pass).length, failed: results.filter((r) => !r.pass).length, kicked: bot.kicked });
bot.close();
await sleep(2500);
serverLog.stop();
process.exit(0);
