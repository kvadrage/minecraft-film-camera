// S1 content load: type lookups, item stacks, the 20 photo-frame permutations, the camera preset, recipe ids.
import { world, system, ItemTypes, BlockTypes, ItemStack, BlockPermutation, BlockStates } from "@minecraft/server";
import { OPS, dim, err, mustPlayer, vec, tryIt, Y, FLOOR_Y } from "./s1_core.js";
import { ITEM_IDS, BLOCK_IDS } from "./s1_noexp.js";

Object.assign(OPS, {
    s1_types() {
        const items = {}, blocks = {};
        for (const id of ITEM_IDS) {
            const t = ItemTypes.get(id);
            let stack;
            try {
                const s = new ItemStack(id);
                stack = { key: s.localizationKey, max: s.maxAmount, stackable: s.isStackable, comps: s.getComponents().map((c) => c.typeId) };
            } catch (e) { stack = "error: " + err(e); }
            items[id] = { type: t ? t.id : null, stack };
        }
        for (const id of BLOCK_IDS) {
            const t = BlockTypes.get(id);
            let perm;
            try { const p = BlockPermutation.resolve(id); perm = { states: p.getAllStates(), key: p.localizationKey }; } catch (e) { perm = "error: " + err(e); }
            blocks[id] = { type: t ? t.id : null, perm };
        }
        const pic = BlockStates.get("filmcam:pic");
        return { items, blocks, picState: pic ? { id: pic.id, values: pic.validValues } : null };
    },

    /** every block_face × pic permutation resolves and reads back; also what a placement on 'up' would hold */
    s1_frameperm(o) {
        const d = dim();
        const base = { x: o.x ?? 60, y: Y + 1, z: o.z ?? 4 };
        d.setBlockType({ x: base.x, y: base.y, z: base.z + 1 }, "minecraft:stone"); // a wall south of the frame cell
        const out = [];
        for (const face of ["north", "west", "south", "east", "up", "down"]) {
            for (let pic = 0; pic <= 4; pic++) {
                const r = tryIt(() => {
                    const p = BlockPermutation.resolve("filmcam:photo_frame", { "minecraft:block_face": face, "filmcam:pic": pic });
                    d.getBlock(base).setPermutation(p);
                    return d.getBlock(base).permutation.getAllStates();
                });
                out.push({ face, pic, ok: r.ok, back: r.v, error: r.error });
            }
        }
        const bad = tryIt(() => BlockPermutation.resolve("filmcam:photo_frame", { "filmcam:pic": 5 }));
        const comp = tryIt(() => {
            const b = d.getBlock(base);
            const c = b.getComponent("filmcam:photo_frame");
            return { has: !!c, params: c?.customComponentParameters?.params, map: b.getComponent("minecraft:map_color")?.color };
        });
        d.setBlockType(base, "minecraft:air");
        return { all: out.filter((x) => x.ok).length, failed: out.filter((x) => !x.ok), pic5: bad, component: comp, sample: out[7] };
    },

    /** the camera preset: setCamera with the custom id vs an unknown id; then clear */
    s1_preset(o) {
        const p = mustPlayer(o.player);
        const h = p.getHeadLocation(), v = p.getViewDirection(), r = p.getRotation();
        const loc = { x: h.x + v.x * 3, y: h.y + v.y * 3, z: h.z + v.z * 3 };
        const res = {
            tele: tryIt(() => p.camera.setCamera("filmcam:telephoto", { location: loc, rotation: { x: r.x, y: r.y }, easeOptions: { easeTime: 0.1, easeType: "Linear" } })),
            unknown: tryIt(() => p.camera.setCamera("filmcam:does_not_exist", { location: loc, rotation: { x: r.x, y: r.y } })),
            free: tryIt(() => p.camera.setCamera("minecraft:free", { location: loc, rotation: { x: r.x, y: r.y } })),
            fov30underPreset: tryIt(() => { p.camera.setCamera("filmcam:telephoto", { location: loc, rotation: { x: r.x, y: r.y } }); p.camera.setFov({ fov: 30 }); }),
            clear: tryIt(() => p.camera.clear()),
            cmdSet: tryIt(() => p.runCommand("camera @s set filmcam:telephoto pos ~ ~5 ~").successCount),
            cmdUnknown: tryIt(() => p.runCommand("camera @s set filmcam:nope pos ~ ~5 ~").successCount),
            cmdClear: tryIt(() => p.runCommand("camera @s clear").successCount),
        };
        return res;
    },

    /** /recipe give|take <player> <id> as an existence check of each recipe identifier */
    s1_recipes(o) {
        const p = mustPlayer(o.player);
        const ids = ["filmcam:camera_recipe", "filmcam:film_recipe", "filmcam:darkroom_table_recipe", "filmcam:photo_frame_recipe",
            "filmcam:night_developer_recipe", "filmcam:ir_developer_recipe", "filmcam:ir_developer_coal_recipe", "filmcam:no_such_recipe",
            "minecraft:crafting_table"];
        const out = {};
        for (const id of ids) {
            out[id] = {
                take: tryIt(() => dim().runCommand(`recipe take "${p.name}" ${id}`).successCount),
                give: tryIt(() => dim().runCommand(`recipe give "${p.name}" ${id}`).successCount),
            };
        }
        return out;
    },

    /** place both blocks by script and read them back (map_color component on a custom block) */
    s1_blocks(o) {
        const d = dim();
        const t = { x: o.x ?? 62, y: Y, z: o.z ?? 4 };
        d.setBlockType(t, "filmcam:darkroom_table");
        const b = d.getBlock(t);
        const mc = b.getComponent("minecraft:map_color");
        const res = { table: { type: b.typeId, map: mc ? { color: mc.color, tinted: mc.tintedColor, tint: mc.tintMethod } : null, light: tryIt(() => d.getLightLevel({ x: t.x, y: t.y + 1, z: t.z })) } };
        d.setBlockType(t, "minecraft:air");
        return res;
    },
});
