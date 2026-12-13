// Item use for the bots, as a real client does it (verified on BDS 1.26.13.1 by the bot research,
// tests/e2e/bot/research/): select the hotbar slot (mob_equipment), then an inventory_transaction
// "item_use" with the held item exactly as the server sent it. For a click on a block, block_runtime_id
// must be the network id of the CLICKED block (the world uses hashed ids: FNV-1a 32 over the
// little-endian NBT {name, states with sorted keys}); with 0 the server rejects the click (but the
// add-on's beforeEvents.playerInteractWithBlock still fires). A placed block's facing comes from the yaw
// sent in EARLIER player_auth_input packets — look first and wait ≥ 2 ticks.
import { createRequire } from "node:module";
import { sleep } from "./lib.mjs";

const nbt = createRequire(import.meta.url)("prismarine-nbt");
const AIR = { network_id: 0 };

/** Block network id (hashed ids): blockHash("minecraft:stone"), blockHash("minecraft:chest", {"minecraft:cardinal_direction": "north"}). */
export function blockHash(name, states = {}) {
    const v = {};
    for (const k of Object.keys(states).sort()) {
        const x = states[k];
        v[k] = typeof x === "string" ? { type: "string", value: x } : typeof x === "boolean" ? { type: "byte", value: +x } : { type: "int", value: x };
    }
    const buf = nbt.writeUncompressed({ type: "compound", name: "", value: { name: { type: "string", value: name }, states: { type: "compound", value: v } } }, "little");
    let h = 0x811c9dc5;
    for (const b of buf) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
    return h | 0;
}

/** Kept for older callers: the inventory is tracked from the moment the bot connects (lib.mjs). */
export function attachInventory() {}

/** Select a hotbar slot like a real client (the server must know which item is held). */
export async function selectSlot(bot, slot, ms = 3000) {
    if (slot === undefined || slot < 0 || slot > 8) return false;
    for (let t = 0; t < ms && !bot.inv[slot]; t += 50) await sleep(50); // the item may still be on its way
    if (!bot.inv[slot]) return false;
    bot.client.queue("mob_equipment", { runtime_entity_id: bot.runtimeId, item: bot.inv[slot], slot, selected_slot: slot, window_id: "inventory" });
    bot.selected = slot;
    await sleep(150);
    return true;
}

function lookAt(bot, t) {
    const dx = t.x - bot.pos.x, dy = t.y - bot.pos.y, dz = t.z - bot.pos.z;
    bot.yaw = (-Math.atan2(dx, dz) * 180) / Math.PI;
    bot.pitch = (-Math.atan2(dy, Math.hypot(dx, dz)) * 180) / Math.PI;
}

function useData(bot, action, block = { x: 0, y: 0, z: 0 }, face = 255, clickPos = { x: 0, y: 0, z: 0 }, rid = 0) {
    return {
        action_type: action, trigger_type: "player_input", block_position: block, face, hotbar_slot: bot.selected,
        held_item: bot.inv[bot.selected] ?? AIR, player_pos: { ...bot.pos }, click_pos: clickPos, block_runtime_id: rid >>> 0,
        client_prediction: "success", client_cooldown_state: "off",
    };
}
const send = (bot, d) => bot.client.queue("inventory_transaction", { transaction: { legacy: { legacy_request_id: 0 }, transaction_type: "item_use", actions: [], transaction_data: d } });

/** Use the held item in the air (→ world.afterEvents.itemUse). */
export async function useItem(bot) {
    if (!bot.inv[bot.selected]) return false;
    send(bot, useData(bot, "click_air"));
    return true;
}

const FACES = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]]; // 0 down 1 up 2 -z 3 +z 4 -x 5 +x
const CHEST_NORTH = blockHash("minecraft:chest", { "minecraft:cardinal_direction": "north" });
const STONE = blockHash("minecraft:stone");

/**
 * Use the held item on a block face (tap a chest, place a block on the floor). rid: the clicked
 * block's network id — taken from update_block when the bot saw one, else `opts.rid`, else a guess
 * for this test world (a north-facing chest at y -60, stone at y -61).
 */
export async function useItemOn(bot, block, face, opts = {}) {
    if (!bot.inv[bot.selected]) return false;
    const o = FACES[face];
    const clickPos = opts.clickPos ?? { x: 0.5 + o[0] / 2, y: 0.5 + o[1] / 2, z: 0.5 + o[2] / 2 };
    lookAt(bot, { x: block.x + clickPos.x, y: block.y + clickPos.y, z: block.z + clickPos.z });
    await sleep(opts.settle ?? 300);
    const rid = opts.rid ?? bot.blocks.get(`${block.x},${block.y},${block.z}`) ?? (block.y === -61 ? STONE : CHEST_NORTH);
    send(bot, useData(bot, "click_block", block, face, clickPos, rid));
    return true;
}
