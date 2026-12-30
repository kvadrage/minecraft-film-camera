#!/usr/bin/env node
// S15 with a real client (bedrock-protocol bot, BDS 1.26.66.1 only, cheats off): the CLIENT changes its hotbar slot
// (mob_equipment, as the wheel / number keys / bumpers would), the add-on's playerHotbarSelectedSlotChange handler sets
// selectedSlotIndex back (op s15_arm in scripts/s12_s15_slots.js). Logged: the server-side events and set-backs, what the
// client receives (mob_equipment / player_hotbar and their selected slot), and the server's selectedSlotIndex after.
//   BOTS=1 RUN_TAG=s15 spikes/stage1/run.sh;  BOT_PROTOCOL=1.26.60 node spikes/stage1/bot/s15_bots.mjs
// Reuses tests/e2e/bot/lib.mjs (read-only import). Log: logs/bots-1.26.66.1-s15.jsonl.
import { Bot, consoleCmd, serverLog, sleep } from "../../../tests/e2e/bot/lib.mjs";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const LOG = join(HERE, "..", "logs", "bots-1.26.66.1-s15.jsonl");
mkdirSync(dirname(LOG), { recursive: true });
const J = (o) => JSON.stringify(o, (k, v) => (typeof v === "bigint" ? String(v) : v));
function rec(spike, what, data) {
    const line = J({ spike, what, data, at: new Date().toISOString() });
    appendFileSync(LOG, line + "\n");
    process.stdout.write(line.slice(0, 2000) + (line.length > 2000 ? "…" : "") + "\n");
}
let seq = Math.floor(Math.random() * 1e5) * 100;
async function op(o, ms = 30000) {
    const id = ++seq;
    const got = serverLog.waitFor((l) => l.includes(`FILMCAM_S1 {"id":${id},`), ms);
    consoleCmd(`scriptevent filmcam_s1:op ${JSON.stringify({ id, ...o })}`);
    const line = await got;
    return JSON.parse(line.slice(line.indexOf("FILMCAM_S1 ") + 11)).result;
}
const AIR = { network_id: 0 };
/** a client-side hotbar change, also to an empty slot (items.mjs selectSlot needs an item there) */
function selectRaw(bot, slot) {
    bot.client.queue("mob_equipment", { runtime_entity_id: bot.runtimeId, item: bot.inv[slot] ?? AIR, slot, selected_slot: slot, window_id: "inventory" });
    bot.selected = slot;
}
/** packets about the hotbar that reach the bot */
function hotbarRecorder(bot) {
    const pk = [];
    bot.packetHooks.push((n, p) => {
        if (n === "player_hotbar") pk.push({ n, selected: p.selected_slot, select: p.select_slot, window: p.window_id, t: Date.now() });
        else if (n === "mob_equipment" && BigInt(p.runtime_entity_id) === BigInt(bot.runtimeId)) pk.push({ n, slot: p.slot, selected: p.selected_slot, window: p.window_id, item: p.item?.network_id, t: Date.now() });
        else if (n === "inventory_slot" || n === "inventory_content") pk.push({ n, window: p.window_id, slot: p.slot, t: Date.now() });
    });
    return { mark: () => pk.length, since: (i) => pk.slice(i).map((x) => ({ ...x, t: undefined })) };
}

async function step(bot, r, label, slots, gapMs = 1000) {
    const a = r.mark();
    for (const s of slots) { selectRaw(bot, s); await sleep(gapMs < 200 ? gapMs : 50); }
    await sleep(gapMs < 200 ? 1000 : gapMs);
    const log = await op({ op: "s15_log", player: bot.name });
    rec("S15", label, { clientSent: slots, server: log, clientGot: r.since(a), botSelectedAfter: bot.selected });
}

async function main() {
    serverLog.start();
    await sleep(500);
    const bot = new Bot("S15Bot");
    const r = hotbarRecorder(bot);
    await bot.connect(45000);
    await sleep(1500);
    consoleCmd(`tp ${bot.name} 56.5 -60 30.5 0 0`);
    try {
        const hb = await op({ op: "s15_hotbar", player: bot.name });
        await sleep(1500);
        rec("S15", "setup: camera in slot 0, items in 1–8, script selectedSlotIndex = 0", { hb, inv: bot.inv.slice(0, 9).map((x) => x?.network_id ?? 0), clientGot: r.since(0) });
        // baseline, nothing pinned: does a client change fire the event?
        await op({ op: "s15_arm", player: "__nobody__", slot: 0 }); // logging on, pin for nobody
        await step(bot, r, "unpinned: client 0 → 1", [1]);
        await step(bot, r, "unpinned: client 1 → 0", [0]);
        // pin 0
        await op({ op: "s15_arm", player: bot.name, slot: 0 });
        await step(bot, r, "pin 0, synchronous set-back: client 0 → 1", [1]);
        await step(bot, r, "pin 0: client wraps 0 → 8", [8]);
        await step(bot, r, "pin 0: client 1, 2, 3 within 150 ms", [1, 2, 3], 50);
        // pin 8 (the bot is at 0 after the set-backs; move it to 8 unpinned first)
        await op({ op: "s15_arm", player: "__nobody__", slot: 0 });
        await step(bot, r, "unpinned: client 0 → 8", [8]);
        await op({ op: "s15_arm", player: bot.name, slot: 8 });
        await step(bot, r, "pin 8: client wraps 8 → 0", [0]);
        // deferred set-back (system.run)
        await op({ op: "s15_arm", player: bot.name, slot: 0, deferred: true });
        await step(bot, r, "pin 0, deferred set-back: client 8 → 7 (the bot still thinks 8 after the server's set-back?)", [7]);
        await step(bot, r, "pin 0, deferred: client → 1", [1]);
        const fin = await op({ op: "s15_log", player: bot.name, unpin: true });
        rec("S15", "end", fin);
    } catch (e) {
        rec("error", String(e), e?.stack);
    } finally {
        bot.close();
        await sleep(500);
        serverLog.stop();
        process.exit(0);
    }
}
main();
