#!/usr/bin/env node
// Stage-1 spikes with real clients (bedrock-protocol bots, BDS 1.26.66.1 only, cheats off): S3 wire sizes, S7 packets,
// S8 real taps on custom blocks, S9 command rights, S10 form body size.
//   node spikes/stage1/bot/s1_bots.mjs [s9,s10,s3,s7,s8]    (server: BOTS=1 spikes/stage1/run.sh)
// Reuses tests/e2e/bot/lib.mjs (Bot, serverLog, consoleCmd) and items.mjs (blockHash, selectSlot) — read-only imports.
import { Bot, consoleCmd, serverLog, sleep, hasKey } from "../../../tests/e2e/bot/lib.mjs";
import { blockHash, selectSlot } from "../../../tests/e2e/bot/items.mjs";
import { deflateRawSync } from "node:zlib";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const LOG = join(HERE, "..", "logs", "bots-1.26.66.1.jsonl");
mkdirSync(dirname(LOG), { recursive: true });
const J = (o) => JSON.stringify(o, (k, v) => (typeof v === "bigint" ? String(v) : v));
function rec(spike, what, data) {
    const line = J({ spike, what, data, at: new Date().toISOString() });
    appendFileSync(LOG, line + "\n");
    process.stdout.write(line.slice(0, 1500) + (line.length > 1500 ? "…" : "") + "\n");
}

let seq = Math.floor(Math.random() * 1e5) * 100;
/** a stage-1 spike op through the server console → FILMCAM_S1 answer */
async function op(o, ms = 30000) {
    const id = ++seq;
    const got = serverLog.waitFor((l) => l.includes(`FILMCAM_S1 {"id":${id},`), ms);
    consoleCmd(`scriptevent filmcam_s1:op ${JSON.stringify({ id, ...o })}`);
    const line = await got;
    return JSON.parse(line.slice(line.indexOf("FILMCAM_S1 ") + 11));
}
const lines = (re, from) => serverLog.lines.slice(from).filter((l) => re.test(l));

/** packet recorder on a bot: name → [{size, wire, t, params?}] */
function recorder(bot, names) {
    const pk = [];
    let wire = 0;
    const c = bot.client;
    const origHandle = c.handle.bind(c);
    c.handle = (buf) => { wire = buf.length; return origHandle(buf); };
    // raw capture of camera_instruction (id 300): bedrock-protocol's 1.26.60 layout mis-decodes BDS 1.26.66's fov/fade
    const origRead = c.readPacket.bind(c);
    c.readPacket = (buf) => {
        let id = 0, shift = 0, i = 0;
        for (; i < 5; i++) { const b = buf[i]; id |= (b & 0x7f) << shift; shift += 7; if (!(b & 0x80)) break; }
        if ((id & 0x3ff) === 300) pk.push({ name: "raw_camera_instruction", size: buf.length, t: Date.now(), params: { hex: buf.toString("hex") } });
        return origRead(buf);
    };
    c.on("packet", (p) => {
        const n = p.data?.name;
        if (!names.includes(n) || n === "camera_instruction") return; // camera_instruction: raw only
        const size = p.buffer?.length ?? p.metadata?.size;
        let deflated;
        try { deflated = p.buffer ? deflateRawSync(p.buffer).length : undefined; } catch { /* */ }
        pk.push({ name: n, size, deflated, batchWire: wire, t: Date.now(), params: p.data.params });
    });
    return {
        pk,
        mark() { return pk.length; },
        since(i, keep = () => undefined) { return pk.slice(i).map((x) => ({ name: x.name, size: x.size, deflated: x.deflated, batchWire: x.batchWire, ...keep(x) })); },
    };
}
async function connect(name) {
    const b = new Bot(name);
    const p = b.connect(45000);
    return { b, ready: p };
}
const tp = (name, x, y, z, yaw = 0, pitch = 0) => consoleCmd(`tp ${name} ${x} ${y} ${z} ${yaw} ${pitch}`);

// ── S9 command rights ───────────────────────────────────────────────────────────────────────────────
async function s9(host, guest) {
    const S = "S9";
    const mine = (guest.commands ?? []).filter((c) => c.name.startsWith("filmcam:"));
    rec(S, "available_commands (as the Member sees them)", mine.map((c) => ({ name: c.name, level: c.permission_level, overloads: c.overloads?.map((o) => o.parameters?.map((p) => `${p.parameter_name}:${p.value_type ?? p.enum_type ?? JSON.stringify(p.type ?? "")}`)) })));
    const hostMine = (host.commands ?? []).filter((c) => c.name.startsWith("filmcam:"));
    rec(S, "available_commands (as the Operator sees them)", hostMine.map((c) => ({ name: c.name, level: c.permission_level })));
    rec(S, "abilities", { host: host.abilities, guest: guest.abilities });
    const cmds = ["/time set 1000", "/filmcam:status", "/filmcam:release S1Guest", "/filmcam:release @a", "/filmcam:release @s", "/filmcam:release @p", "/filmcam:release NoSuchPlayer",
        "/filmcam:release", "/filmcam:inspect", "/filmcam:set telephoto off", "/filmcam:set capture light", "/filmcam:set telephoto light", "/filmcam:set nope on",
        "/filmcam:debug on", "/filmcam:fix"];
    for (const who of [guest, host]) {
        for (const c of cmds) {
            const from = serverLog.lines.length, chat0 = who.chat.length;
            const r = await who.cmd(c, 2500);
            await sleep(300);
            const ev = lines(/FILMCAM_S1_EVENT cmd /, from).map((l) => JSON.parse(l.slice(l.indexOf("cmd ") + 4)));
            const forms = await who.nextForm(300);
            if (forms) who.answer(forms, "close");
            rec(S, `${who.name} ${c}`, { ok: r.ok, count: r.count, ids: r.ids, output: r.output?.map((o) => ({ id: o.message_id, params: o.parameters })), timeout: r.timeout, script: ev, chat: who.chat.slice(chat0).map((m) => m.message), form: forms ? forms.title : undefined });
        }
    }
    // console: no player source
    const from = serverLog.lines.length;
    consoleCmd("filmcam:release S1Guest");
    consoleCmd("filmcam:fix");
    await sleep(800);
    rec(S, "console", lines(/filmcam|FILMCAM_S1_EVENT cmd/, from).map((l) => l.slice(0, 300)));
}

// ── S10 form body size ──────────────────────────────────────────────────────────────────────────────
function fnv(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, "0");
}
async function s10(bot) {
    const S = "S10";
    const sizes = [[4800, 80, "pua"], [4800, 0, "pua"], [21846, 0, "pua"], [43691, 0, "pua"], [87382, 0, "pua"], [174763, 0, "pua"], [349526, 0, "pua"], [65536, 0, "ascii"], [262144, 0, "ascii"], [1048576, 0, "ascii"]];
    for (const [n, row, kind] of sizes) {
        while (bot.forms.length) bot.forms.shift();
        const from = serverLog.lines.length;
        const pending = op({ op: "s10_form", name: bot.name, n, row, kind }, 60000).catch((e) => ({ error: String(e) }));
        const f = await bot.nextForm(20000);
        let got;
        if (f) {
            const content = f.data?.content ?? "";
            got = { chars: content.length, hash: fnv(content), buttons: f.buttons?.length };
            bot.answer(f, 0);
        }
        const r = await pending;
        const sent = lines(/FILMCAM_S1_EVENT s10 /, from).map((l) => JSON.parse(l.slice(l.indexOf("s10 ") + 4)))[0];
        rec(S, `body ${kind} n=${n} row=${row}`, { sent, received: got ?? "no modal_form_request within 20 s", intact: !!(got && sent && got.hash === sent.hash && got.chars === sent.chars), answer: r.result ?? r.error ?? r, kicked: bot.kicked, error: bot.error });
        if (bot.kicked || bot.error) break;
        await sleep(500);
    }
}

// ── S3 item data on the wire ────────────────────────────────────────────────────────────────────────
const WIRE = ["inventory_content", "inventory_slot", "inventory_transaction", "mob_equipment", "add_item_entity", "take_item_entity", "player_hotbar", "item_stack_response", "creative_content"];
function sizesOnly(list) { return list.map((x) => `${x.name}:${x.size}${x.deflated ? "/" + x.deflated + "z" : ""}`); }
async function s3(holder, observer, rH, rO) {
    const S = "S3";
    tp(holder.name, 10.5, -60, 20.5, 0, 0);
    tp(observer.name, 12.5, -60, 20.5, 90, 0);
    await sleep(1500);
    await op({ op: "s3_clear", name: holder.name });
    await sleep(500);
    for (const frames of [0, 12]) {
        const tag = `${frames} frames (${frames ? "≈320 KB" : "0 KB"})`;
        let a = rH.mark(), b = rO.mark();
        const g = await op({ op: "s3_give", name: holder.name, frames, slot: 0 });
        await sleep(1500);
        rec(S, `${tag}: script setItem(slot 0) + selectedSlotIndex`, { script: g.result, holder: sizesOnly(rH.since(a)), observer: sizesOnly(rO.since(b)) });
        if (frames) {
            a = rH.mark(); b = rO.mark();
            const t = await op({ op: "s3_touch", name: holder.name });
            await sleep(1500);
            rec(S, `${tag}: one small property change on the held camera (ContainerSlot.setDynamicProperty)`, { script: t.result, holder: sizesOnly(rH.since(a)), observer: sizesOnly(rO.since(b)) });
            a = rH.mark(); b = rO.mark();
            await op({ op: "s3_touch", name: holder.name, lore: true });
            await sleep(1500);
            rec(S, `${tag}: property + setLore`, { holder: sizesOnly(rH.since(a)), observer: sizesOnly(rO.since(b)) });
        }
        // client-side slot switches (mob_equipment from the client, re-broadcast to others)
        await sleep(300);
        holder.inv[1] = holder.inv[1] ?? null;
        a = rH.mark(); b = rO.mark();
        const dirt = await op({ op: "cmd", c: `give ${holder.name} dirt 1` });
        await sleep(800);
        const a2 = rH.mark(), b2 = rO.mark();
        await selectSlot(holder, 1);
        await sleep(800);
        await selectSlot(holder, 0);
        await sleep(1500);
        rec(S, `${tag}: client hotbar 0 → 1 → 0 (mob_equipment)`, { holder: sizesOnly(rH.since(a2)), observer: sizesOnly(rO.since(b2)), giveDirt: sizesOnly(rH.since(a).slice(0, rH.since(a).length - rH.since(a2).length)) });
        a = rH.mark(); b = rO.mark();
        await op({ op: "s3_select", name: holder.name, slot: 1 });
        await sleep(800);
        await op({ op: "s3_select", name: holder.name, slot: 0 });
        await sleep(1500);
        rec(S, `${tag}: script selectedSlotIndex 1 → 0`, { holder: sizesOnly(rH.since(a)), observer: sizesOnly(rO.since(b)) });
        a = rH.mark(); b = rO.mark();
        await sleep(5000);
        rec(S, `${tag}: 5 s idle`, { holder: sizesOnly(rH.since(a)), observer: sizesOnly(rO.since(b)) });
        // an item entity with data next to the holder (picked up)
        a = rH.mark(); b = rO.mark();
        const sp = await op({ op: "s3_spawn", name: holder.name, frames });
        await sleep(4000);
        const inv = await op({ op: "s3_inv", name: holder.name });
        rec(S, `${tag}: spawnItem at the holder's feet → pickup`, { script: sp.result, inv: inv.result, holder: sizesOnly(rH.since(a)), observer: sizesOnly(rO.since(b)) });
        await op({ op: "s3_clear", name: holder.name });
        await sleep(1000);
    }
    // a late joiner sees the holder's camera: observer reconnects while the holder holds a 12-frame camera
    await op({ op: "s3_give", name: holder.name, frames: 12, slot: 0 });
    await sleep(1000);
    return true;
}

// ── S7 packets ──────────────────────────────────────────────────────────────────────────────────────
const S7P = ["raw_camera_instruction", "update_client_input_locks", "set_hud", "camera_instruction", "set_title", "mob_effect", "play_sound", "spawn_particle_effect", "set_entity_motion", "camera_presets", "level_sound_event", "update_abilities"];
async function s7(viewer, other, rV, rO) {
    const S = "S7";
    const keep = (x) => ({ params: x.params });
    tp(viewer.name, 20.5, -60, 20.5, 0, 0);
    tp(other.name, 22.5, -60, 20.5, 0, 0);
    await sleep(1500);
    const presets = rV.pk.filter((x) => x.name === "camera_presets").map((x) => x.params?.presets?.map((p) => ({ name: p.name, parent: p.parent, player_effects: p.player_effects, listener: p.listener ?? p.audio_listener })));
    rec(S, "camera_presets received at join", presets);
    for (const [label, o] of [["raise+restore (§2)", { op: "s7_raise", player: viewer.name, hold: 20 }], ["fov ladder + clear", { op: "s7_fov", player: viewer.name }],
        ["fade 0.1/0.05/0.35", { op: "s7_fade", player: viewer.name }], ["title codes", { op: "s7_title", player: viewer.name }], ["clearVelocity", { op: "s7_velocity", player: viewer.name }],
        ["particle for the viewer only (+ a dimension particle)", { op: "s7_particle", player: viewer.name, dimToo: true }], ["sounds via dimension.playSound", { op: "s7_sound", player: viewer.name }],
        ["sounds via player.playSound", { op: "s7_sound", player: viewer.name, mode: "player", sounds: ["camera.take_picture", "item.spyglass.use"] }],
        ["telephoto preset", { op: "s1_preset", player: viewer.name }]]) {
        const a = rV.mark(), b = rO.mark();
        const r = await op(o, 30000);
        await sleep(1500);
        rec(S, label, { script: r.result ?? r.error, viewer: rV.since(a, keep), other: rO.since(b, keep).map((x) => ({ name: x.name, params: x.name === "play_sound" || x.name === "spawn_particle_effect" ? x.params : undefined })) });
    }
}

// ── S8 real taps on our blocks ──────────────────────────────────────────────────────────────────────
const AIR = { network_id: 0 };
function tapData(bot, block, face, clickPos, rid, held) {
    return {
        action_type: "click_block", trigger_type: "player_input", block_position: block, face, hotbar_slot: bot.selected,
        held_item: held ?? bot.inv[bot.selected] ?? AIR, player_pos: { ...bot.pos }, click_pos: clickPos, block_runtime_id: rid >>> 0,
        client_prediction: "success", client_cooldown_state: "off",
    };
}
function lookAt(bot, t) {
    const dx = t.x - bot.pos.x, dy = t.y - bot.pos.y, dz = t.z - bot.pos.z;
    bot.yaw = (-Math.atan2(dx, dz) * 180) / Math.PI;
    bot.pitch = (-Math.atan2(dy, Math.hypot(dx, dz)) * 180) / Math.PI;
}
async function tap(bot, block, face, clickPos, rid) {
    lookAt(bot, { x: block.x + clickPos.x, y: block.y + clickPos.y, z: block.z + clickPos.z });
    await sleep(300);
    bot.client.queue("inventory_transaction", { transaction: { legacy: { legacy_request_id: 0 }, transaction_type: "item_use", actions: [], transaction_data: tapData(bot, block, face, clickPos, rid) } });
}
async function s8(bot) {
    const S = "S8";
    await op({ op: "s8_scene" });
    await op({ op: "clearEvents" });
    await op({ op: "frameLog" });
    const TABLE = { x: 28, y: -60, z: 4 }, FRAME = { x: 32, y: -59, z: 5 }, DOOR = { x: 24, y: -60, z: 4 };
    const ridTable = blockHash("filmcam:darkroom_table");
    const ridFrame = blockHash("filmcam:photo_frame", { "filmcam:pic": 0, "minecraft:block_face": "north" });
    const cases = [["table", TABLE, 2, { x: 0.5, y: 0.5, z: 0 }, ridTable], ["frame", FRAME, 2, { x: 0.5, y: 0.5, z: 0.9375 }, ridFrame], ["door", DOOR, 2, { x: 0.5, y: 0.5, z: 0.8 }, 0]];
    for (const hand of ["empty", "camera"]) {
        await op({ op: "s3_clear", name: bot.name });
        if (hand === "camera") { await op({ op: "s3_give", name: bot.name, frames: 0, slot: 0 }); await sleep(800); await selectSlot(bot, 0); }
        for (const [label, blk, face, cp, rid] of cases) {
            tp(bot.name, blk.x + 0.5, -60, 1.5, 0, 0);
            await sleep(1200);
            await op({ op: "clearEvents" });
            await tap(bot, blk, face, cp, rid);
            await sleep(800);
            const ev = await op({ op: "events" });
            const fl = await op({ op: "frameLog" });
            rec(S, `bot tap, ${hand} hand, on the ${label}`, { events: ev.result, frameHooks: fl.result });
        }
    }
    // the photo frame item placed on a wall face and on the floor by a real client
    await op({ op: "s3_clear", name: bot.name });
    await op({ op: "cmd", c: `give ${bot.name} filmcam:photo_frame 4` });
    await sleep(1000);
    const slot = bot.inv.findIndex((it, i) => i < 9 && it && bot.nameOf(it) === "filmcam:photo_frame");
    await selectSlot(bot, slot);
    tp(bot.name, 33.5, -60, 2.5, 0, 0);
    await sleep(1200);
    await op({ op: "clearEvents" });
    await tap(bot, { x: 33, y: -59, z: 6 }, 2, { x: 0.5, y: 0.5, z: 0 }, blockHash("minecraft:stone"));
    await sleep(800);
    await tap(bot, { x: 33, y: -61, z: 3 }, 1, { x: 0.5, y: 1, z: 0.5 }, blockHash("minecraft:grass_block"));
    await sleep(800);
    const ev = await op({ op: "events" });
    rec(S, "bot places the frame item: wall face, then floor", { events: ev.result.filter((e) => /place|interact/.test(e.kind)) });
}

async function probe(bot) {
    const S = "S8probe";
    await op({ op: "cancel", probeMore: true });
    await op({ op: "s8_scene" });
    await op({ op: "s3_clear", name: bot.name });
    await op({ op: "s3_give", name: bot.name, frames: 0, slot: 0 });
    await sleep(800); await selectSlot(bot, 0);
    tp(bot.name, 28.5, -60, 1.5, 0, 0);
    await sleep(1200);
    await op({ op: "clearEvents" });
    await tap(bot, { x: 28, y: -60, z: 4 }, 2, { x: 0.5, y: 0.5, z: 0 }, blockHash("filmcam:darkroom_table"));
    await sleep(800);
    // a use in the air (itemUse before-event)
    bot.pitch = -60;
    await sleep(300);
    bot.client.queue("inventory_transaction", { transaction: { legacy: { legacy_request_id: 0 }, transaction_type: "item_use", actions: [], transaction_data: tapData(bot, { x: 0, y: 0, z: 0 }, 255, { x: 0, y: 0, z: 0 }, 0) } });
    await sleep(800);
    const ev = await op({ op: "events" });
    rec(S, "restricted-mode probe in before-events, real client", ev.result.map((e) => ({ kind: e.kind, block: e.block, restricted: e.restricted })));
    await op({ op: "cancel", probeMore: false });
}

async function late(holder) {
    const S = "S3late";
    tp(holder.name, 10.5, -60, 20.5, 0, 0);
    await sleep(1000);
    await op({ op: "s3_clear", name: holder.name });
    await op({ op: "s3_give", name: holder.name, frames: 12, slot: 0 });
    await sleep(1500);
    const L = await connect("S1Late");
    const rL = recorder(L.b, [...WIRE, "add_player", "player_list", "set_actor_data"]);
    await L.ready;
    tp("S1Late", 12.5, -60, 20.5, 90, 0);
    await sleep(4000);
    rec(S, "a player joining while another holds a 12-frame camera (≈320 KB)", sizesOnly(rL.pk));
    // the holder re-joins carrying the camera (own inventory at login)
    L.b.close();
    return true;
}

async function s7cam(viewer, rV) {
    const S = "S7cam";
    for (const [label, o] of [["setFov 70 ease 0.15 Linear", { op: "s7_fov", player: viewer.name, fovs: [70], gap: 6 }], ["setFov ladder 50.05/38.59/30/110", { op: "s7_fov", player: viewer.name, fovs: [50.05, 38.59, 30, 110], gap: 6 }],
        ["fade 0.1/0.05/0.35", { op: "s7_fade", player: viewer.name }], ["telephoto preset", { op: "s1_preset", player: viewer.name }]]) {
        const a = rV.mark();
        const r = await op(o, 30000);
        await sleep(1500);
        rec(S, label, { script: r.result ?? r.error, raw: rV.since(a, (x) => ({ hex: x.params?.hex })).filter((x) => x.name === "raw_camera_instruction") });
    }
}

async function main() {
    const want = (process.argv[2] ?? "s9,s10,s3,s7,s8").split(",");
    serverLog.start();
    await sleep(500);
    const guestC = await connect("S1Guest");
    const rG = recorder(guestC.b, [...new Set([...WIRE, ...S7P])]);
    await guestC.ready;
    const hostC = await connect("S1Host");
    const rH = recorder(hostC.b, [...new Set([...WIRE, ...S7P])]);
    await hostC.ready;
    const guest = guestC.b, host = hostC.b;
    consoleCmd(`op ${host.name}`);
    for (let i = 0; i < 40 && host.abilities?.perm !== "operator"; i++) await sleep(100);
    rec("setup", "joined", { guest: guest.abilities, host: host.abilities, joinPackets: { guest: sizesOnly(rG.pk.filter((x) => WIRE.includes(x.name))) } });
    try {
        if (want.includes("s9")) await s9(host, guest);
        if (want.includes("s10")) await s10(guest);
        if (want.includes("s3")) await s3(guest, host, rG, rH);
        if (want.includes("s3")) {
            // the observer re-joins while the holder holds a 12-frame camera
            host.close();
            await sleep(1500);
            const h2 = await connect("S1Host");
            const rH2 = recorder(h2.b, WIRE);
            await h2.ready;
            await sleep(3000);
            rec("S3", "late joiner: packets naming the holder's item", sizesOnly(rH2.pk));
            h2.b.close();
        }
        if (want.includes("s7")) { const h3 = await connect("S1Other"); const r3 = recorder(h3.b, S7P); await h3.ready; await s7(guest, h3.b, rG, r3); h3.b.close(); }
        if (want.includes("s8")) await s8(guest);
        if (want.includes("s7cam")) await s7cam(guest, rG);
        if (want.includes("probe")) await probe(guest);
        if (want.includes("late")) await late(guest);
    } catch (e) {
        rec("error", String(e), e?.stack);
    } finally {
        guest.close();
        try { host.close(); } catch { /* */ }
        await sleep(500);
        serverLog.stop();
        process.exit(0);
    }
}
main();
