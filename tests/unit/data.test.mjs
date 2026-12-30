// Generated data tables (tools/gen-data.mjs → src/behavior_pack/scripts/data/*) — run: node --test tests/unit/data.test.mjs
// v0.1-SPEC §2 (INTERACTIVE_V1), §5 (heat classes), §6 (block colours, ALBEDO_V1), §9 (DISPLAY256, PAL16).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MinecraftBlockTypes, MinecraftEntityTypes } from "@minecraft/vanilla-data";
import { blockColor, blockIdsV1, BLOCK_COUNT_V1 } from "../../src/behavior_pack/scripts/data/block_colors_v1.js";
import { INTERACTIVE_V1, isInteractiveV1 } from "../../src/behavior_pack/scripts/data/interactive_v1.js";
import {
    ALBEDO_V1, nearestAlbedo, ALBEDO_MAP_COUNT, ALBEDO_TINT_START, ALBEDO_TINT_COUNT, ALBEDO_WATER_START,
    ALBEDO_WATER_COUNT, ALBEDO_ENTITY_START, ALBEDO_ENTITY_COUNT,
} from "../../src/behavior_pack/scripts/data/albedo_v1.js";
import {
    DISPLAY256, PAL16, PAL16_NAMES, PALETTE_SECTIONS, COLOR128_START, GREY32_START, NIGHT32_START, IRONBOW32_START,
    AMBER32_START,
} from "../../src/behavior_pack/scripts/data/palettes_v1.js";
import {
    entityColor, entityIdsV1, HEAT_CLASSES, HEAT_WORD, HEAT_MARKER_RGB, DEFAULT_ENTITY_COLOR, ALBEDO_DYE_START,
    ALBEDO_ARMOR, ALBEDO_PLAYER_START, ALBEDO_PLAYER_COUNT, MOB_COLOR_KEYS, ALBEDO_MOB_START,
} from "../../src/behavior_pack/scripts/data/entity_colors_v1.js";
import { OUTPUTS, FAMILIES_FILE } from "../../tools/gen-data.mjs";
import { EXTRA_HEX } from "../../src/behavior_pack/scripts/data/photo_palette_v1.js";
import { SKIES } from "../../src/behavior_pack/scripts/data/photo_skies_v1.js";
import { codeRgb, EXTRA_COUNT, extraCode } from "../../src/behavior_pack/scripts/core/photo/palette.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
const BLOCKS = readJson("tools/blockcolors/blocks.json");
const MAPCOLORS = readJson("tools/blockcolors/mapcolors.json");
const FAMILIES = readJson(FAMILIES_FILE).families;
const VANILLA_BLOCKS = Object.values(MinecraftBlockTypes).sort();
const VANILLA_ENTITIES = Object.values(MinecraftEntityTypes).sort();
const sha256 = (rows) => createHash("sha256").update(Uint8Array.from(rows.flat())).digest("hex");
const luma = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const isRgb = (c) => c.length === 3 && c.every((v) => Number.isInteger(v) && v >= 0 && v <= 255);
/** HSV hue (degrees) and saturation of an RGB colour. */
function hueSat(c) {
    const [r, g, b] = c.map((v) => v / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (d === 0) return { h: 0, s: 0 };
    let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
    return { h, s: d / max };
}

// ---------------------------------------------------------------------------------------------------------------
// Block colours (§6)

test("blocks: every one of the 1,466 vanilla block ids resolves, and nothing else is in the table", () => {
    assert.equal(VANILLA_BLOCKS.length, 1466);
    assert.equal(BLOCK_COUNT_V1, 1466);
    for (const id of VANILLA_BLOCKS) assert.ok(blockColor(id), id);
    assert.deepEqual(blockIdsV1().sort(), VANILLA_BLOCKS);
});

test("blocks: every entry equals tools/blockcolors/blocks.json (albedo = c, kind, hot, top, biome, tint)", () => {
    for (const id of VANILLA_BLOCKS) {
        const src = BLOCKS[id];
        const want = { albedo: src.c, kind: src.kind, hot: src.hot };
        if (src.top !== undefined) want.top = src.top;
        if (src.biome !== undefined) want.biome = src.biome;
        if (src.tint !== undefined) want.tint = src.tint;
        assert.deepEqual({ ...blockColor(id) }, want, id);
        assert.ok(Object.isFrozen(blockColor(id)), id);
    }
});

test("blocks: known samples", () => {
    assert.deepEqual({ ...blockColor("minecraft:grass_block") }, { albedo: 1, kind: "solid", hot: false, biome: "grass" });
    assert.deepEqual({ ...blockColor("minecraft:stone") }, { albedo: 11, kind: "solid", hot: false });
    assert.deepEqual({ ...blockColor("minecraft:glass") }, { albedo: 0, kind: "glass", hot: false, tint: false });
    assert.equal(blockColor("minecraft:white_stained_glass").tint, true);
    assert.equal(blockColor("minecraft:glass_pane").kind, "glass");
    assert.deepEqual({ ...blockColor("minecraft:lava") }, { albedo: 4, kind: "liquid", hot: true });
    assert.deepEqual({ ...blockColor("minecraft:water") }, { albedo: 12, kind: "liquid", hot: false, biome: "water" });
    assert.equal(blockColor("minecraft:oak_leaves").biome, "foliage");
    for (let i = 0; i <= 15; i++) assert.equal(blockColor(`minecraft:light_block_${i}`).kind, "invisible", `light_block_${i}`);
    assert.equal(blockColor("minecraft:air").kind, "invisible");
    assert.equal(blockColor("minecraft:barrier").kind, "invisible");
    assert.deepEqual({ ...blockColor("minecraft:oak_log") }, { albedo: BLOCKS["minecraft:oak_log"].c, kind: "solid", hot: false, top: 13 });
    assert.deepEqual({ ...blockColor("minecraft:glowstone") }, { albedo: 2, kind: "emissive", hot: true });
    assert.equal(blockColor("minecraft:torch").kind, "emissive");
    assert.equal(blockColor("minecraft:short_grass").kind, "plant");
    // tint exists only on glass kinds; top/biome only where the source has them
    for (const id of VANILLA_BLOCKS) {
        const e = blockColor(id);
        assert.equal(e.tint !== undefined, e.kind === "glass", id);
        assert.ok(e.albedo >= 0 && e.albedo < ALBEDO_MAP_COUNT, id);
    }
});

test("blocks: ids outside the vanilla table are unknown (custom blocks use their map_color)", () => {
    assert.equal(blockColor("stone"), undefined); // the namespace is required
    assert.equal(blockColor("filmcam:darkroom_table"), undefined);
    assert.equal(blockColor("minecraft:no_such_block"), undefined);
    assert.equal(blockColor(""), undefined);
    assert.equal(blockColor("minecraft:"), undefined);
});

// ---------------------------------------------------------------------------------------------------------------
// INTERACTIVE_V1 (§2)

// The snapshot: a change of the generated set must change this list (reviewed by hand).
const INTERACTIVE_SNAPSHOT = `
acacia_button acacia_door acacia_fence_gate acacia_hanging_sign acacia_shelf acacia_standing_sign acacia_trapdoor
acacia_wall_sign anvil bamboo_button bamboo_door bamboo_fence_gate bamboo_hanging_sign bamboo_shelf
bamboo_standing_sign bamboo_trapdoor bamboo_wall_sign barrel beacon bed bell birch_button birch_door birch_fence_gate
birch_hanging_sign birch_shelf birch_standing_sign birch_trapdoor birch_wall_sign black_candle_cake black_shulker_box
blast_furnace blue_candle_cake blue_shulker_box brewing_stand brown_candle_cake brown_shulker_box cake candle_cake
cartography_table cave_vines_body_with_berries cave_vines_head_with_berries chain_command_block cherry_button
cherry_door cherry_fence_gate cherry_hanging_sign cherry_shelf cherry_standing_sign cherry_trapdoor cherry_wall_sign
chest chipped_anvil chiseled_bookshelf command_block composter compound_creator copper_chest copper_door
copper_trapdoor crafter crafting_table crimson_button crimson_door crimson_fence_gate crimson_hanging_sign
crimson_shelf crimson_standing_sign crimson_trapdoor crimson_wall_sign cyan_candle_cake cyan_shulker_box
damaged_anvil dark_oak_button dark_oak_door dark_oak_fence_gate dark_oak_hanging_sign dark_oak_shelf
dark_oak_trapdoor darkoak_standing_sign darkoak_wall_sign daylight_detector daylight_detector_inverted decorated_pot
dispenser dragon_egg dropper element_constructor enchanting_table ender_chest exposed_copper_chest
exposed_copper_door exposed_copper_trapdoor fence_gate flower_pot frame furnace glow_frame gray_candle_cake
gray_shulker_box green_candle_cake green_shulker_box grindstone hopper jigsaw jukebox jungle_button jungle_door
jungle_fence_gate jungle_hanging_sign jungle_shelf jungle_standing_sign jungle_trapdoor jungle_wall_sign lab_table
lectern lever light_blue_candle_cake light_blue_shulker_box light_gray_candle_cake light_gray_shulker_box
lime_candle_cake lime_shulker_box lit_blast_furnace lit_furnace lit_smoker loom magenta_candle_cake
magenta_shulker_box mangrove_button mangrove_door mangrove_fence_gate mangrove_hanging_sign mangrove_shelf
mangrove_standing_sign mangrove_trapdoor mangrove_wall_sign material_reducer noteblock oak_hanging_sign oak_shelf
orange_candle_cake orange_shulker_box oxidized_copper_chest oxidized_copper_door oxidized_copper_trapdoor
pale_oak_button pale_oak_door pale_oak_fence_gate pale_oak_hanging_sign pale_oak_shelf pale_oak_standing_sign
pale_oak_trapdoor pale_oak_wall_sign pink_candle_cake pink_shulker_box polished_blackstone_button poplar_button
poplar_door poplar_fence_gate poplar_hanging_sign poplar_shelf poplar_standing_sign poplar_trapdoor poplar_wall_sign
powered_comparator powered_repeater purple_candle_cake purple_shulker_box red_candle_cake red_shulker_box
repeating_command_block respawn_anchor smithing_table smoker spruce_button spruce_door spruce_fence_gate
spruce_hanging_sign spruce_shelf spruce_standing_sign spruce_trapdoor spruce_wall_sign standing_sign stone_button
stonecutter_block structure_block sweet_berry_bush trapdoor trapped_chest undyed_shulker_box unpowered_comparator
unpowered_repeater wall_sign warped_button warped_door warped_fence_gate warped_hanging_sign warped_shelf
warped_standing_sign warped_trapdoor warped_wall_sign waxed_copper_chest waxed_copper_door waxed_copper_trapdoor
waxed_exposed_copper_chest waxed_exposed_copper_door waxed_exposed_copper_trapdoor waxed_oxidized_copper_chest
waxed_oxidized_copper_door waxed_oxidized_copper_trapdoor waxed_weathered_copper_chest waxed_weathered_copper_door
waxed_weathered_copper_trapdoor weathered_copper_chest weathered_copper_door weathered_copper_trapdoor
white_candle_cake white_shulker_box wooden_button wooden_door yellow_candle_cake yellow_shulker_box
`.trim().split(/\s+/).map((id) => `minecraft:${id}`);

test("INTERACTIVE_V1: snapshot of the generated set", () => {
    assert.deepEqual([...INTERACTIVE_V1].sort(), INTERACTIVE_SNAPSHOT);
    assert.equal(INTERACTIVE_V1.size, 223);
});

test("INTERACTIVE_V1: only vanilla ids; doors, containers and controls in; look-alikes and item-only blocks out", () => {
    const vanilla = new Set(VANILLA_BLOCKS);
    for (const id of INTERACTIVE_V1) assert.ok(vanilla.has(id), id);
    for (const id of ["chest", "barrel", "wooden_door", "spruce_trapdoor", "fence_gate", "stone_button", "lever",
        "crafting_table", "furnace", "lit_smoker", "bed", "frame", "glow_frame", "standing_sign", "oak_hanging_sign",
        "oak_shelf", "chiseled_bookshelf", "cake", "red_candle_cake", "noteblock", "unpowered_repeater",
        "white_shulker_box", "undyed_shulker_box", "waxed_oxidized_copper_door", "copper_chest", "ender_chest"]) {
        assert.ok(isInteractiveV1(`minecraft:${id}`), id);
    }
    // The spec's named exclusions (§2) and the look-alikes the family rules must not catch
    for (const id of ["bookshelf", "bedrock", "iron_door", "iron_trapdoor", "end_portal_frame", "shelf_mushroom",
        "stone", "grass_block", "air", "glass", "candle", "red_candle", "cauldron", "beehive", "campfire", "tnt",
        "mob_spawner", "vault", "trial_spawner", "lodestone", "pumpkin", "stone_pressure_plate", "light_block_15",
        "straw_bed", "detector_rail", "copper_golem_statue", "disc_press"]) {
        assert.ok(vanilla.has(`minecraft:${id}`), `${id} is a vanilla id`);
        assert.ok(!isInteractiveV1(`minecraft:${id}`), id);
    }
    assert.equal(isInteractiveV1("chest"), false); // namespace required
    assert.equal(isInteractiveV1("filmcam:darkroom_table"), false);
});

test("INTERACTIVE_V1: every door, trapdoor, fence gate, button, sign and shulker box family member is in", () => {
    for (const id of VANILLA_BLOCKS) {
        const bare = id.slice("minecraft:".length);
        const family = /_door$|(^|_)trapdoor$|(^|_)fence_gate$|_button$|(^|_)(standing|wall|hanging)_sign$|_shulker_box$/;
        if (!family.test(bare)) continue;
        assert.equal(isInteractiveV1(id), !bare.startsWith("iron_"), id);
    }
});

// ---------------------------------------------------------------------------------------------------------------
// ALBEDO_V1 (§6)

test("ALBEDO_V1: 256 RGB entries; 0-61 are the 62 map base colours exactly; reserved slots are black", () => {
    assert.equal(ALBEDO_V1.length, 256);
    for (const c of ALBEDO_V1) assert.ok(isRgb(c), JSON.stringify(c));
    assert.equal(MAPCOLORS.length, 62);
    assert.equal(ALBEDO_MAP_COUNT, 62);
    for (const m of MAPCOLORS) assert.deepEqual([...ALBEDO_V1[m.id]], m.rgb, m.name);
    for (const i of [62, 63]) assert.deepEqual([...ALBEDO_V1[i]], [0, 0, 0]);
    for (let i = 224; i < 256; i++) assert.deepEqual([...ALBEDO_V1[i]], [0, 0, 0]);
    assert.ok(Object.isFrozen(ALBEDO_V1) && Object.isFrozen(ALBEDO_V1[1]));
});

test("ALBEDO_V1: section layout (64-127 tints, 128-159 water, 160-223 entities)", () => {
    assert.deepEqual([ALBEDO_TINT_START, ALBEDO_TINT_COUNT, ALBEDO_WATER_START, ALBEDO_WATER_COUNT, ALBEDO_ENTITY_START,
        ALBEDO_ENTITY_COUNT], [64, 64, 128, 32, 160, 64]);
    for (let i = 64; i < 128; i++) {
        const { h, s } = hueSat(ALBEDO_V1[i]);
        assert.ok(h >= 49 && h <= 141 && s > 0.2, `tint ${i} hue ${h.toFixed(1)}`);
    }
    for (let i = 128; i < 160; i++) {
        const { h, s } = hueSat(ALBEDO_V1[i]);
        assert.ok(h >= 159 && h <= 236 && s > 0.35, `water ${i} hue ${h.toFixed(1)}`);
    }
    const distinct = new Set(ALBEDO_V1.slice(64, 224).map((c) => c.join(",")));
    assert.equal(distinct.size, 160, "tint, water and entity colours are all distinct");
});

test("ALBEDO_V1: nearestAlbedo finds exact colours, honours the range and breaks ties to the lower index", () => {
    for (const i of [1, 11, 61, 64, 100, 127, 128, 159, 160, 223]) assert.equal(nearestAlbedo(...ALBEDO_V1[i]), i);
    assert.equal(nearestAlbedo(0, 0, 0), 0); // 0, 62, 63, 224.. are all black → the lowest
    assert.equal(nearestAlbedo(0, 0, 0, 62, 63), 62);
    // a plains grass tint (#91BD59) lands in the tint grid on a green-yellow hue, never on a map colour
    const g = nearestAlbedo(0x91, 0xbd, 0x59, ALBEDO_TINT_START, ALBEDO_TINT_START + ALBEDO_TINT_COUNT - 1);
    assert.ok(g >= 64 && g <= 127);
    assert.ok(dist(ALBEDO_V1[g], [0x91, 0xbd, 0x59]) < 30, `plains grass → ${ALBEDO_V1[g]}`);
    const w = nearestAlbedo(0x44, 0xaf, 0xf5, ALBEDO_WATER_START, ALBEDO_WATER_START + ALBEDO_WATER_COUNT - 1);
    assert.ok(w >= 128 && w <= 159);
    assert.ok(dist(ALBEDO_V1[w], [0x44, 0xaf, 0xf5]) < 40, `water → ${ALBEDO_V1[w]}`);
});

test("ALBEDO_V1 is frozen: SHA-256 of the 768 RGB bytes is pinned", () => {
    assert.equal(sha256(ALBEDO_V1), "49513c32779b7a6e72bebba1a0a7e3ec562e0189ae404fc2b0f33145147b73cf");
});

// ---------------------------------------------------------------------------------------------------------------
// DISPLAY256 and PAL16 (§9)

test("DISPLAY256: sections COLOR128 / GREY32 / NIGHT32 / IRONBOW32 / AMBER32", () => {
    assert.equal(DISPLAY256.length, 256);
    for (const c of DISPLAY256) assert.ok(isRgb(c), JSON.stringify(c));
    assert.deepEqual([COLOR128_START, GREY32_START, NIGHT32_START, IRONBOW32_START, AMBER32_START], [0, 128, 160, 192, 224]);
    assert.deepEqual(Object.fromEntries(Object.entries(PALETTE_SECTIONS).map(([k, v]) => [k, [...v]])),
        { COLOR128: [0, 128], GREY32: [128, 32], NIGHT32: [160, 32], IRONBOW32: [192, 32], AMBER32: [224, 32] });
    assert.ok(Object.isFrozen(DISPLAY256) && Object.isFrozen(DISPLAY256[0]));
});

test("COLOR128: 128 distinct colours sorted by luma, black and white included, close to every lit albedo", () => {
    const c128 = DISPLAY256.slice(0, 128);
    assert.equal(new Set(c128.map((c) => c.join(","))).size, 128);
    for (let i = 1; i < 128; i++) assert.ok(luma(c128[i]) >= luma(c128[i - 1]), `luma order at ${i}`);
    assert.deepEqual([...c128[0]], [0, 0, 0]);
    assert.deepEqual([...c128[127]], [255, 255, 255]);
    // quality: every non-reserved albedo at every light level of the develop step (b = (L/15)^0.8, floor 0.06)
    // and face shade has a COLOR128 colour within reach (dithering mixes neighbours)
    let max = 0, sum = 0, n = 0;
    ALBEDO_V1.forEach((a, i) => {
        if (i === 0 || i === 62 || i === 63 || i >= 224) return;
        for (let L = 0; L <= 15; L++) {
            const b = Math.max(0.06, L / 15) ** 0.8;
            for (const f of [1, 0.8, 0.65, 0.5]) {
                const c = a.map((v) => Math.round(v * b * f));
                const d = Math.min(...c128.map((p) => dist(p, c)));
                max = Math.max(max, d); sum += d; n++;
            }
        }
    });
    assert.ok(max < 60, `max nearest error ${max.toFixed(1)}`);
    assert.ok(sum / n < 15, `mean nearest error ${(sum / n).toFixed(2)}`);
});

test("GREY32 / NIGHT32 / IRONBOW32 / AMBER32 are ramps: luma rises strictly from dark to light", () => {
    const grey = DISPLAY256.slice(128, 160);
    assert.ok(grey.every((c) => c[0] === c[1] && c[1] === c[2]));
    assert.deepEqual([...grey[0]], [0, 0, 0]);
    assert.deepEqual([...grey[31]], [255, 255, 255]);
    for (const start of [128, 160, 192, 224]) {
        for (let i = start + 1; i < start + 32; i++) {
            assert.ok(luma(DISPLAY256[i]) > luma(DISPLAY256[i - 1]), `ramp ${start} at ${i}`);
        }
    }
    for (let i = 160; i < 192; i++) assert.ok(DISPLAY256[i][1] >= DISPLAY256[i][0] && DISPLAY256[i][1] >= DISPLAY256[i][2], `night ${i} is green`);
    assert.deepEqual([...DISPLAY256[192]], [0, 0, 0]); // ironbow starts black
    for (let i = 224; i < 256; i++) assert.ok(DISPLAY256[i][0] >= DISPLAY256[i][1] && DISPLAY256[i][1] >= DISPLAY256[i][2], `amber ${i}`);
});

test("PAL16: the spec's 16 colours in order", () => {
    assert.deepEqual([...PAL16_NAMES], ["black", "dark grey", "grey", "light grey", "white", "dark green", "green",
        "light green", "dark blue", "sky blue", "brown", "sand", "purple", "red", "orange", "yellow"]);
    assert.equal(PAL16.length, 16);
    for (const c of PAL16) assert.ok(isRgb(c));
    assert.deepEqual([...PAL16[0]], [0, 0, 0]);
    assert.deepEqual([...PAL16[4]], [255, 255, 255]);
    assert.ok(luma(PAL16[0]) < luma(PAL16[1]) && luma(PAL16[1]) < luma(PAL16[2]) && luma(PAL16[2]) < luma(PAL16[3]) && luma(PAL16[3]) < luma(PAL16[4]));
    assert.equal(new Set(PAL16.map((c) => c.join(","))).size, 16);
});

test("DISPLAY256 and PAL16 are frozen: SHA-256 pinned", () => {
    assert.equal(sha256(DISPLAY256), "7ab00412f7cecd8db8842acb4a43031cb14ab8915cf82ff85a23dbbf09314516");
    assert.equal(sha256(PAL16), "47add52302973fa90211ada8893c1f83a2dfc3ef8213e068eb5a14cec91716be");
});

test("tools/data/palettes_v1.json holds exactly the module's palettes (for tools/make-assets.py)", () => {
    const json = readJson(OUTPUTS.palettesJson);
    assert.equal(json.v, 1);
    assert.deepEqual(json.DISPLAY256, DISPLAY256.map((c) => [...c]));
    assert.deepEqual(json.PAL16, PAL16.map((c) => [...c]));
    assert.deepEqual(json.PAL16_NAMES, [...PAL16_NAMES]);
    assert.deepEqual(json.sections, Object.fromEntries(Object.entries(PALETTE_SECTIONS).map(([k, v]) => [k, [...v]])));
});

// ---------------------------------------------------------------------------------------------------------------
// Entity colours and heat classes (§5, §6)

// The snapshot of the heat classes (§5: warm mob, player, hot, undead and golems cold; lifeless none).
const HEAT_SNAPSHOT = {
    player: "player",
    hot: "blaze dragon_fireball ender_crystal fireball lightning_bolt magma_cube small_fireball strider",
    cold: "allay bogged breeze camel_husk copper_golem creaking drowned frostbite husk iron_golem parched phantom " +
        "skeleton skeleton_horse snow_golem stray vex wither wither_skeleton zoglin zombie zombie_horse " +
        "zombie_nautilus zombie_pigman zombie_villager zombie_villager_v2",
    none: "agent area_effect_cloud armor_stand arrow boat breeze_wind_charge_projectile chest_boat chest_minecart " +
        "command_block_minecart cushion egg ender_pearl eye_of_ender_signal fireworks_rocket fishing_hook " +
        "hopper_minecart ice_ball lingering_potion llama_spit minecart ominous_item_spawner shulker_bullet snowball " +
        "splash_potion thrown_trident tnt tnt_minecart tripod_camera wind_charge_projectile wither_skull " +
        "wither_skull_dangerous xp_bottle xp_orb",
};

test("entities: every vanilla entity type resolves; heat classes match the snapshot (the rest are warm)", () => {
    assert.equal(VANILLA_ENTITIES.length, 131);
    assert.deepEqual(entityIdsV1().sort(), VANILLA_ENTITIES);
    const want = {};
    for (const [heat, ids] of Object.entries(HEAT_SNAPSHOT)) for (const id of ids.split(" ")) want[`minecraft:${id}`] = heat;
    for (const id of Object.keys(want)) assert.ok(VANILLA_ENTITIES.includes(id), id);
    for (const id of VANILLA_ENTITIES) {
        const e = entityColor(id);
        assert.ok(e, id);
        assert.equal(e.heat, want[id] ?? "warm", id);
        assert.ok(HEAT_CLASSES.includes(e.heat));
        assert.ok(e.albedo >= ALBEDO_ENTITY_START && e.albedo < ALBEDO_ENTITY_START + ALBEDO_ENTITY_COUNT, id);
        assert.ok(Object.isFrozen(e));
    }
    for (const id of ["cow", "pig", "sheep", "villager_v2", "wolf", "enderman", "creeper", "warden", "cod", "goat"]) {
        assert.equal(entityColor(`minecraft:${id}`).heat, "warm", id);
    }
});

test("entities: the families rule — every undead and every golem is cold, every lifeless type none", () => {
    for (const id of VANILLA_ENTITIES) {
        const fams = FAMILIES[id] ?? [];
        const heat = entityColor(id).heat;
        if (heat === "hot") continue;
        if (fams.includes("inanimate") || fams.includes("projectile")) assert.equal(heat, "none", id);
        else if (fams.includes("undead") || fams.some((f) => ["irongolem", "snowgolem", "copper_golem"].includes(f))) {
            assert.equal(heat, "cold", id);
        }
    }
    assert.ok(FAMILIES["minecraft:zombie"].includes("undead"), "the families snapshot is the vanilla one");
});

test("entities: colour keys — dyeable bodies, players, mob keys, unknown types", () => {
    assert.deepEqual({ ...entityColor("minecraft:sheep") }, { albedo: ALBEDO_DYE_START + 0, heat: "warm", dye: true });
    assert.deepEqual({ ...entityColor("minecraft:shulker") }, { albedo: ALBEDO_DYE_START + 10, heat: "warm", dye: true });
    assert.deepEqual({ ...entityColor("minecraft:player") }, { albedo: ALBEDO_PLAYER_START, heat: "player", dye: false });
    assert.equal(entityColor("minecraft:cow").dye, false);
    assert.equal(entityColor("minecraft:creeper").albedo, ALBEDO_MOB_START + MOB_COLOR_KEYS.indexOf("creeper"));
    assert.equal(entityColor("minecraft:skeleton").albedo, ALBEDO_MOB_START + MOB_COLOR_KEYS.indexOf("bone"));
    assert.equal(entityColor("cow"), undefined);
    assert.equal(entityColor("minecraft:no_such_mob"), undefined);
    assert.equal(entityColor("toString"), undefined);
    assert.equal(entityColor("minecraft:__proto__"), undefined);
    assert.deepEqual({ ...DEFAULT_ENTITY_COLOR }, { albedo: ALBEDO_MOB_START + MOB_COLOR_KEYS.indexOf("grey"), heat: "warm", dye: false });
    // layout: 16 dyes, 8 armour materials, 8 player clothes, 32 mob keys
    assert.equal(ALBEDO_DYE_START, 160);
    assert.deepEqual(Object.values(ALBEDO_ARMOR), [176, 177, 178, 179, 180, 181, 182, 183]);
    assert.deepEqual([ALBEDO_PLAYER_START, ALBEDO_PLAYER_COUNT, ALBEDO_MOB_START, MOB_COLOR_KEYS.length], [184, 8, 192, 32]);
    assert.deepEqual([...ALBEDO_V1[ALBEDO_DYE_START]], [249, 255, 254]); // white dye
    assert.deepEqual([...ALBEDO_V1[ALBEDO_DYE_START + 15]], [29, 29, 33]); // black dye
});

test("entities: heat words follow the pixel word (§6) and marker colours follow §5", () => {
    assert.deepEqual([...HEAT_CLASSES], ["none", "cold", "warm", "player", "hot"]);
    assert.deepEqual({ ...HEAT_WORD }, { none: 2, cold: 1, warm: 4, player: 4, hot: 6 });
    assert.equal(HEAT_MARKER_RGB.none, null);
    assert.deepEqual([...HEAT_MARKER_RGB.warm], [1, 0.45, 0.05]);
    assert.deepEqual([...HEAT_MARKER_RGB.player], [1, 0.95, 0.8]);
    const hot = HEAT_MARKER_RGB.hot, cold = HEAT_MARKER_RGB.cold;
    assert.ok(hot[0] === 1 && hot[1] >= 0.9 && hot[2] > 0.3, "hot is yellow-white");
    assert.ok(cold[2] > cold[1] && cold[0] > cold[1] && Math.max(...cold) < 0.8, "cold is a dim violet");
    // IR develops monotonic in heat: cold < none (ambient) < warm = player (body) < hot
    assert.ok(HEAT_WORD.cold < HEAT_WORD.none && HEAT_WORD.none < HEAT_WORD.warm && HEAT_WORD.warm < HEAT_WORD.hot);
});

// ---------------------------------------------------------------------------------------------------------------
// 0.3's photo: the added colours and the ready-made skies (their own generator: `node tools/build-photo-palette.mjs --check`, about 11 s, not run here)

test("photo palette: the 1,280 added colours frozen: SHA-256 pinned; five whole pages, all different, none a colour of 0.2's codes", () => {
    assert.equal(createHash("sha256").update(EXTRA_HEX).digest("hex"), "d44a797082b4281f72391de0a71563c5363737c909bc178bb9f3aababa2f20cc");
    assert.match(EXTRA_HEX, /^([0-9a-f]{6})+$/); assert.equal(EXTRA_COUNT, 1280); assert.equal(EXTRA_COUNT % 256, 0);
    const old = new Set(Array.from({ length: 4352 }, (_, c) => codeRgb(c).join())), added = Array.from({ length: EXTRA_COUNT }, (_, i) => codeRgb(extraCode(i)).join());
    assert.equal(new Set(added).size, EXTRA_COUNT); for (const c of added) assert.ok(!old.has(c), c);
});

test("photo skies: frozen: SHA-256 pinned; [horizon r g b, zenith r g b, offset toward the sun]", () => {
    assert.equal(createHash("sha256").update(JSON.stringify(SKIES)).digest("hex"), "94111d8071650dc013544b35ed18f0f70ea478b8973e16b87d58c930d186e29f");
    for (const s of SKIES) assert.ok(s.length === 7 && s.every((x) => Number.isFinite(x) && x >= 0 && x <= 255), s.join());
});

// ---------------------------------------------------------------------------------------------------------------
// The generator

test("generator: idempotent — regenerating into temp dirs yields the committed files byte for byte", () => {
    const dirs = [fs.mkdtempSync(path.join(os.tmpdir(), "filmcam-gen-a-")), fs.mkdtempSync(path.join(os.tmpdir(), "filmcam-gen-b-"))];
    try {
        for (const dir of dirs) execFileSync(process.execPath, [path.join(ROOT, "tools/gen-data.mjs"), "--out", dir], { stdio: "pipe" });
        for (const rel of Object.values(OUTPUTS)) {
            const committed = fs.readFileSync(path.join(ROOT, rel));
            for (const dir of dirs) assert.ok(fs.readFileSync(path.join(dir, rel)).equals(committed), `${rel} differs from a fresh run`);
        }
    } finally {
        for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("generator: the generated modules are pure (no imports, no clock, no randomness)", () => {
    for (const [key, rel] of Object.entries(OUTPUTS)) {
        if (key === "palettesJson") continue;
        const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
        assert.ok(text.startsWith("// GENERATED by tools/gen-data.mjs"), rel);
        assert.ok(!/^\s*(import|export\s.*\sfrom)\b/m.test(text) && !/\bimport\s*\(|\brequire\s*\(/.test(text), `${rel} imports nothing`);
        assert.ok(!/Date\.|Math\.random|globalThis|process\./.test(text), `${rel} has no clock, randomness or globals`);
    }
});

test("generator: rejects unknown arguments", () => {
    assert.throws(() => execFileSync(process.execPath, [path.join(ROOT, "tools/gen-data.mjs"), "--bogus"], { stdio: "pipe" }));
});
