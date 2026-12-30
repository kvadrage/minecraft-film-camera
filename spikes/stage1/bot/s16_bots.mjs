#!/usr/bin/env node
// Stage-1 spike S16 with a real client (bedrock-protocol bot, BDS 1.26.66.1 only, cheats off): which events a real
// container open fires (simulated players fire no playerInteractWithBlock on chests), the ender chest and the cursor slot
// as a player fills them (item_stack_request), an anvil rename, and a held item tapped into a decorated pot / a shelf.
// The scene and the byte-for-byte checks are the script ops of scripts/s16_storage.js (s16_open_scene, s16_give,
// s16_check, s16_open_log, s16_near); every step goes to logs/bots-1.26.66.1-s16.jsonl.
//   BOT_PROTOCOL=1.26.60 node spikes/stage1/bot/s16_bots.mjs [open,ender,cursor,anvil,pot]   (server: BOTS=1 run.sh)
import { Bot, consoleCmd, serverLog, sleep } from "../../../tests/e2e/bot/lib.mjs";
import { blockHash, selectSlot } from "../../../tests/e2e/bot/items.mjs";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const LOG = join(HERE, "..", "logs", "bots-1.26.66.1-s16.jsonl");
mkdirSync(dirname(LOG), { recursive: true });
const J = (o) => JSON.stringify(o, (k, v) => (typeof v === "bigint" ? String(v) : v));
function rec(what, data) {
    const line = J({ spike: "S16", what, data, at: new Date().toISOString() });
    appendFileSync(LOG, line + "\n");
    process.stdout.write(line.slice(0, 1800) + (line.length > 1800 ? "…" : "") + "\n");
}
let seq = Math.floor(Math.random() * 1e5) * 100;
async function op(o, ms = 30000) {
    const id = ++seq;
    const got = serverLog.waitFor((l) => l.includes(`FILMCAM_S1 {"id":${id},`), ms);
    consoleCmd(`scriptevent filmcam_s1:op ${JSON.stringify({ id, ...o })}`);
    const line = await got;
    const r = JSON.parse(line.slice(line.indexOf("FILMCAM_S1 ") + 11));
    return r.result ?? { error: r.error };
}
const NAME = "S16Bot";
const AIR = { network_id: 0 };
const tp = (x, y, z, yaw = 0, pitch = 0) => consoleCmd(`tp ${NAME} ${x} ${y} ${z} ${yaw} ${pitch}`);
function lookAt(bot, t) {
    const dx = t.x - bot.pos.x, dy = t.y - bot.pos.y, dz = t.z - bot.pos.z;
    bot.yaw = (-Math.atan2(dx, dz) * 180) / Math.PI;
    bot.pitch = (-Math.atan2(dy, Math.hypot(dx, dz)) * 180) / Math.PI;
}
/** a real tap on a block face (inventory_transaction item_use click_block), empty-handed or with the held item */
async function tap(bot, block, face, clickPos, rid, held) {
    lookAt(bot, { x: block.x + clickPos.x, y: block.y + clickPos.y, z: block.z + clickPos.z });
    await sleep(350);
    bot.client.queue("inventory_transaction", {
        transaction: {
            legacy: { legacy_request_id: 0 }, transaction_type: "item_use", actions: [],
            transaction_data: {
                action_type: "click_block", trigger_type: "player_input", block_position: block, face, hotbar_slot: bot.selected, hand: "main_hand",
                held_item: held ?? bot.inv[bot.selected] ?? AIR, player_pos: { ...bot.pos }, click_pos: clickPos, block_runtime_id: rid >>> 0,
                client_prediction: "success", client_cooldown_state: "off",
            },
        },
    });
}

// ── containers as the client sees them: window → slots (with stack ids), responses by request id ───────────────────
const W = { open: [], windows: new Map(), responses: new Map(), closes: [] };
function watch(bot) {
    bot.client.on("container_open", (p) => { W.open.push({ ...p, at: Date.now() }); });
    bot.client.on("container_close", (p) => { W.closes.push({ ...p, at: Date.now() }); });
    bot.client.on("inventory_content", (p) => {
        const w = String(p.window_id);
        if (w === "inventory") return;
        W.windows.set(w, { items: p.input.map((it) => (it.network_id ? it : null)), container: p.container });
    });
    bot.client.on("inventory_slot", (p) => {
        const w = String(p.window_id);
        if (w === "inventory") return;
        const win = W.windows.get(w) ?? { items: [] };
        win.items[p.slot] = p.item?.network_id ? p.item : null;
        W.windows.set(w, win);
    });
    bot.client.on("item_stack_response", (p) => { for (const r of p.responses ?? []) W.responses.set(r.request_id, r); });
}
let reqId = -1;
const slotInfo = (container, slot, stackId = 0) => ({ slot_type: { container_id: container, dynamic_container_id: undefined }, slot, stack_id: stackId });
const LEGACY = { take: 0, place: 1, swap: 2, drop: 3, destroy: 4, consume: 5, create: 6, optional: 13 };
/** send one item_stack_request and wait for its response */
async function request(bot, actions, { customNames = [], cause = "chat_public", ms = 3000 } = {}) {
    const id = reqId;
    reqId -= 2; // a real client counts down by 2
    const acts = actions.map((a) => ({ legacy_type_id: LEGACY[a.type_id], ...a }));
    bot.client.queue("item_stack_request", { requests: [{ request_id: id, actions: acts, custom_names: customNames, cause }] });
    for (let t = 0; t < ms; t += 50) {
        if (W.responses.has(id)) return { id, ...W.responses.get(id) };
        await sleep(50);
    }
    return { id, timeout: true };
}
const brief = (r) => ({ id: r.id, status: r.status, timeout: r.timeout, containers: r.containers?.map((c) => ({ c: c.slot_type?.container_id, slots: c.slots?.map((s) => ({ slot: s.slot, count: s.count, stack: s.item_stack_id, name: s.custom_name || undefined })) })) });
const stackOf = (bot, slot) => bot.inv[slot]?.stack_id ?? 0;
async function waitFor(test, ms = 3000) { for (let t = 0; t < ms; t += 50) { const v = test(); if (v) return v; await sleep(50); } return test(); }
/** the clicked block's network id: as the server sent it (update_block), else a hash of the states without the legacy
 * aliases that getAllStates() also lists (chests: facing_direction; shulker boxes: color) */
function ridOf(bot, b) {
    const seen = bot.blocks.get(`${b.at.x},${b.at.y},${b.at.z}`);
    if (seen !== undefined) return seen;
    const st = { ...(b.states ?? {}) };
    if ("minecraft:cardinal_direction" in st) delete st.facing_direction;
    if (b.id.endsWith("_shulker_box")) delete st.color;
    return blockHash(b.id, st);
}
// the network state names per block (minecraft-data 1.26.60): getAllStates() also lists legacy aliases (chests:
// facing_direction, shulker boxes: color, anvils: direction + damage) that are not part of the hashed network id
const require = createRequire(import.meta.url);
const NET_STATES = (() => {
    const m = new Map();
    try {
        const p = require.resolve("minecraft-data/minecraft-data/data/bedrock/1.26.60/blockStates.json", { paths: [join(HERE, "../../../tests/e2e/bot")] });
        for (const s of JSON.parse(readFileSync(p, "utf8"))) if (!m.has(s.name)) m.set(s.name, Object.keys(s.states ?? {}));
    } catch (e) { process.stdout.write("no blockStates.json: " + e + "\n"); }
    return m;
})();
function netStates(b) {
    const keys = NET_STATES.get(b.id.replace("minecraft:", ""));
    if (!keys) return b.states ?? {};
    return Object.fromEntries(Object.entries(b.states ?? {}).filter(([k]) => keys.includes(k)));
}
/** candidate network ids: from the network state names, the server's, then the other guesses */
function ridCandidates(bot, b) {
    const out = [blockHash(b.id, netStates(b)), ridOf(bot, b)];
    const st = b.states ?? {};
    for (const k of Object.keys(st)) { const s2 = { ...st }; delete s2[k]; out.push(blockHash(b.id, s2)); }
    out.push(blockHash(b.id, st));
    return [...new Set(out)];
}
async function openBlock(bot, b, face = 2) {
    for (const rid of ridCandidates(bot, b)) {
        const before = W.open.length;
        await tap(bot, b.at, face, { x: 0.5, y: 0.5, z: face === 2 ? 0 : 0.5 }, rid);
        const o = await waitFor(() => W.open.length > before && W.open[W.open.length - 1], 2000);
        if (o) { RID[b.id] = rid; await waitFor(() => W.windows.get(String(o.window_id)), 1500); return o; }
        await sleep(400);
    }
    return undefined;
}
const RID = {};
async function close(bot, o) {
    if (!o) return;
    bot.client.queue("container_close", { window_id: o.window_id, window_type: o.window_type, server: false });
    await sleep(400);
    W.windows.delete(String(o.window_id)); // a reopen may reuse the window id: wait for its own inventory_content
}
const winItems = (o) => (W.windows.get(String(o?.window_id))?.items ?? []).map((it, i) => (it ? `${i}:${bot0?.nameOf(it)}#${it.stack_id}` : null)).filter(Boolean);
let bot0;

// ── scenarios ───────────────────────────────────────────────────────────────────────────────────────────────────────
async function scene() {
    const s = await op({ op: "s16_open_scene" });
    if (!Array.isArray(s)) throw new Error("scene: " + J(s));
    return Object.fromEntries(s.map((b) => [b.id.replace("minecraft:", ""), b]));
}
const standBefore = (b) => tp(b.at.x + 0.5, -60, b.at.z - 1.5, 0, 20);

/** a real client opens each container: container_open on the client, and which script events fire (+ the 1-tick scan) */
async function open(bot, S) {
    consoleCmd(`clear ${NAME}`);
    await sleep(600);
    for (const key of ["chest", "barrel", "white_shulker_box", "ender_chest", "trapped_chest", "copper_chest", "hopper", "decorated_pot", "oak_shelf"]) {
        const b = S[key];
        standBefore(b);
        await sleep(1200);
        await op({ op: "s16_open_log" }); // clears the log
        const o = await openBlock(bot, b);
        await sleep(500);
        const log = await op({ op: "s16_open_log" });
        rec(`open ${key} empty-handed`, { rid: ridOf(bot, b), fromServer: bot.blocks.get(`${b.at.x},${b.at.y},${b.at.z}`) ?? null, hashAllStates: blockHash(b.id, b.states ?? {}), states: b.states, containerOpen: o ? { window: o.window_id, type: o.window_type, at: o.coordinates } : "none", clientWindow: o ? winItems(o) : undefined, script: log.log });
        await close(bot, o);
        await sleep(300);
        const closeLog = await op({ op: "s16_open_log" });
        if (closeLog.log?.length) rec(`close ${key}`, { script: closeLog.log });
    }
    // once more with an item in hand (the exposed film): does a held item change what fires?
    await op({ op: "s16_give", player: NAME, tag: "bopen" });
    await sleep(800);
    await selectSlot(bot, 1);
    const b = S.chest;
    standBefore(b);
    await sleep(1000);
    await op({ op: "s16_open_log" });
    const o = await openBlock(bot, b);
    await sleep(500);
    rec("open chest holding the exposed film", { containerOpen: o ? { window: o.window_id, type: o.window_type } : "none", script: (await op({ op: "s16_open_log" })).log });
    await close(bot, o);
}

/** the ender chest as a player fills it: hotbar 0 (snapshot) → ender slot 0, script reads it there, then back to hotbar 5 */
async function ender(bot, S) {
    const tag = "bend";
    await op({ op: "s16_give", player: NAME, tag });
    await sleep(1000);
    await waitFor(() => bot.inv[0] && bot.inv[2], 3000);
    rec("ender: hotbar as the client sees it", { inv: bot.inv.slice(0, 9).map((it, i) => (it ? `${i}:${bot.nameOf(it)}#${it.stack_id}` : null)).filter(Boolean) });
    const b = S.ender_chest;
    standBefore(b);
    await sleep(1200);
    let o = await openBlock(bot, b);
    rec("ender: open", { containerOpen: o ? { window: o.window_id, type: o.window_type } : "none", window: winItems(o), container: W.windows.get(String(o?.window_id))?.container });
    if (!o) return;
    let r;
    for (const ct of ["container", "inventory"]) { // which slot type the server takes for the ender chest
        r = await request(bot, [{ type_id: "place", count: 1, source: slotInfo("hotbar", 0, stackOf(bot, 0)), destination: slotInfo(ct, 0, 0) }]);
        rec(`ender: place hotbar 0 → ${ct} 0`, brief(r));
        if (r.status === "ok") break;
    }
    const placedStack = r.containers?.find((c) => c.slot_type?.container_id === "container")?.slots?.[0]?.item_stack_id ?? 0;
    await sleep(400);
    rec("ender: script view while inside (ender_inventory + player inventory)", { ender: await op({ op: "s16_check", player: NAME, tag, where: "ender" }), inv: await op({ op: "s16_check", player: NAME, tag, where: "inv" }) });
    const c0 = W.closes.length;
    await close(bot, o);
    await sleep(1500);
    await op({ op: "s16_open_log" });
    o = await openBlock(bot, b);
    if (!o) { await sleep(1000); o = await openBlock(bot, b); }
    rec("ender: reopen", { window: winItems(o), opened: !!o, serverCloses: W.closes.slice(c0), script: (await op({ op: "s16_open_log" })).log?.map((e) => e.ev) });
    if (!o) return;
    const inside = W.windows.get(String(o.window_id))?.items?.[0];
    r = await request(bot, [{ type_id: "place", count: 1, source: slotInfo("container", 0, inside?.stack_id ?? placedStack), destination: slotInfo("hotbar", 5, 0) }]);
    rec("ender: place container 0 → hotbar 5", brief(r));
    await close(bot, o);
    await sleep(600);
    rec("ender: final (byte for byte, back in the inventory)", await op({ op: "s16_check", player: NAME, tag, where: "inv" }));
}

/** the cursor slot: with a chest open, take the film (hotbar 1) into the cursor; the script reads cursor_inventory; put it back */
async function cursor(bot, S) {
    const tag = "bcur";
    await op({ op: "s16_give", player: NAME, tag });
    await sleep(1000);
    await waitFor(() => bot.inv[1], 3000);
    const b = S.chest;
    standBefore(b);
    await sleep(1200);
    const o = await openBlock(bot, b);
    if (!o) { rec("cursor: chest did not open", {}); return; }
    let r = await request(bot, [{ type_id: "take", count: 1, source: slotInfo("hotbar", 1, stackOf(bot, 1)), destination: slotInfo("cursor", 0, 0) }]);
    rec("cursor: take hotbar 1 → cursor", brief(r));
    await sleep(300);
    rec("cursor: script view (cursor_inventory + inventory)", { cursor: await op({ op: "s16_check", player: NAME, tag, where: "cursor" }), inv: await op({ op: "s16_check", player: NAME, tag, where: "inv" }) });
    const cs = r.containers?.find((c) => c.slot_type?.container_id === "cursor")?.slots?.[0]?.item_stack_id ?? 0;
    // the film from the cursor into the open chest (slot 5): a player storing it in a chest by hand
    r = await request(bot, [{ type_id: "place", count: 1, source: slotInfo("cursor", 0, cs), destination: slotInfo("container", 5, 0) }]);
    rec("cursor: place cursor → chest 5", brief(r));
    await sleep(300);
    rec("cursor: after placing into the chest", { cursor: await op({ op: "s16_check", player: NAME, tag, where: "cursor" }), chest: await op({ op: "s16_check", tag, where: "block", at: b.at }) });
    // and leave the cursor holding the snapshot when the screen closes: where does it go?
    r = await request(bot, [{ type_id: "take", count: 1, source: slotInfo("hotbar", 0, stackOf(bot, 0)), destination: slotInfo("cursor", 0, 0) }]);
    rec("cursor: take hotbar 0 (snapshot) → cursor, then close the chest with it", brief(r));
    await sleep(300);
    const mid = await op({ op: "s16_check", player: NAME, tag, where: "cursor" });
    await close(bot, o);
    await sleep(800);
    rec("cursor: after closing with the snapshot in the cursor", { beforeClose: mid, cursor: await op({ op: "s16_check", player: NAME, tag, where: "cursor" }), inv: await op({ op: "s16_check", player: NAME, tag, where: "inv" }), near: await op({ op: "s16_near", at: { x: b.at.x, y: -60, z: b.at.z - 1 }, r: 4 }) });
}

/** an anvil rename by a real client (needs XP levels in survival) */
async function anvil(bot, S) {
    const tag = "banv";
    await op({ op: "s16_give", player: NAME, tag });
    consoleCmd(`xp 30L ${NAME}`);
    await sleep(1000);
    await waitFor(() => bot.inv[0], 3000);
    const b = S.anvil;
    standBefore(b);
    await sleep(1200);
    const o = await openBlock(bot, b);
    rec("anvil: open", { containerOpen: o ? { window: o.window_id, type: o.window_type } : "none", rid: RID[b.id], candidates: ridCandidates(bot, b), states: b.states });
    if (!o) return;
    let r = await request(bot, [{ type_id: "place", count: 1, source: slotInfo("hotbar", 0, stackOf(bot, 0)), destination: slotInfo("anvil_input", 1, 0) }]);
    rec("anvil: place hotbar 0 → anvil_input 1", brief(r));
    const inStack = r.containers?.find((c) => c.slot_type?.container_id === "anvil_input")?.slots?.[0]?.item_stack_id ?? 0;
    const NEW = "S16 renamed";
    const variant = process.env.ANVIL_VARIANT ?? "cursor";   // "hotbar" | "cursor" | "none" (control: take it back, no rename)
    if (variant === "none") {
        r = await request(bot, [{ type_id: "place", count: 1, source: slotInfo("anvil_input", 1, inStack), destination: slotInfo("hotbar", 0, 0) }]);
        rec("anvil (control): place anvil_input 1 → hotbar 0, no rename", brief(r));
        await close(bot, o);
        await sleep(600);
        rec("anvil (control): final", await op({ op: "s16_check", player: NAME, tag, where: "inv" }));
        return;
    }
    r = await request(bot, [
        { type_id: "optional", recipe_network_id: 0, filtered_string_index: 0 },
        { type_id: "consume", count: 1, source: slotInfo("anvil_input", 1, inStack) },
        { type_id: variant === "cursor" ? "take" : "place", count: 1, source: slotInfo("creative_output", 50, reqId), destination: variant === "cursor" ? slotInfo("cursor", 0, 0) : slotInfo("hotbar", 0, 0) },
    ], { customNames: [NEW], cause: "anvil_text" });
    rec(`anvil: rename request (optional + consume + ${variant === "cursor" ? "take created output → cursor" : "place created output → hotbar 0"})`, brief(r));
    if (variant === "cursor" && r.status === "ok") {
        const cs = r.containers?.find((c) => c.slot_type?.container_id === "cursor")?.slots?.[0]?.item_stack_id ?? 0;
        rec("anvil: place cursor → hotbar 0", brief(await request(bot, [{ type_id: "place", count: 1, source: slotInfo("cursor", 0, cs), destination: slotInfo("hotbar", 0, 0) }])));
    }
    await sleep(500);
    await close(bot, o);
    await sleep(600);
    rec("anvil: final (byte for byte; nameTag expected)", { renamed: await op({ op: "s16_check", player: NAME, tag, where: "inv", expectName: NEW }), xpLevel: (await op({ op: "cmd", c: `testfor @a[name=${NAME},lm=29]` })) });
}

/** a held camera / film tapped into a decorated pot and onto a shelf by a real client */
async function pot(bot, S) {
    for (const [key, slot, kind] of [["decorated_pot", 2, "cam"], ["oak_shelf", 1, "film"]]) {
        const tag = "bp" + key[0];
        await op({ op: "s16_give", player: NAME, tag });
        await sleep(900);
        await waitFor(() => bot.inv[slot], 3000);
        await selectSlot(bot, slot);
        const b = S[key];
        standBefore(b);
        await sleep(1200);
        await op({ op: "s16_open_log" });
        await tap(bot, b.at, 2, { x: 0.5, y: 0.5, z: 0 }, blockHash(b.id, netStates(b)));
        await sleep(800);
        const after = { log: (await op({ op: "s16_open_log" })).log, inv: await op({ op: "s16_check", player: NAME, tag, where: "inv" }), block: await op({ op: "s16_check", tag, where: "block", at: b.at }) };
        const destroy = await op({ op: "cmd", c: `setblock ${b.at.x} ${b.at.y} ${b.at.z} air destroy` });
        await sleep(700);
        rec(`pot: ${kind} tapped into ${key} by a real client, then the block destroyed`, { ...after, destroy, drops: await op({ op: "s16_check", tag, where: "near", at: b.at, r: 3 }) });
    }
}

async function main() {
    const want = (process.argv[2] ?? "open,ender,cursor,anvil,pot").split(",");
    serverLog.start();
    await sleep(500);
    const bot = (bot0 = new Bot(NAME));
    await bot.connect(45000);
    watch(bot);
    bot.client.on("kick", (k) => rec("kicked", k));
    bot.client.on("close", () => rec("connection closed", { kicked: bot.kicked ?? null, error: bot.error ?? null }));
    rec("setup", { joined: bot.abilities, want });
    // where an item left in the cursor at the last disconnect ended up (cursor scenario leaves the snapshot there)
    await sleep(1500);
    rec("on join: the cursor scenario's snapshot after the previous disconnect", { cursor: await op({ op: "s16_check", player: NAME, tag: "bcur", where: "cursor" }), inv: await op({ op: "s16_check", player: NAME, tag: "bcur", where: "inv" }) });
    try {
        tp(66.5, -60, 26.5, 0, 20);
        await sleep(2500);
        const S = await scene();
        rec("scene", Object.fromEntries(Object.entries(S).map(([k, v]) => [k, { at: v.at, states: v.states, items: v.items }])));
        if (want.includes("open")) await open(bot, S);
        if (want.includes("ender")) await ender(bot, S);
        if (want.includes("cursor")) await cursor(bot, S);
        if (want.includes("anvil")) await anvil(bot, S);
        if (want.includes("pot")) await pot(bot, await scene());
    } catch (e) {
        rec("error", { e: String(e), stack: e?.stack });
    } finally {
        bot.close();
        await sleep(500);
        serverLog.stop();
        process.exit(0);
    }
}
main();
