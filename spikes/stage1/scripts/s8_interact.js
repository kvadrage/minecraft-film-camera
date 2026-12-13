// S8 interactions and frame removal (§2 press routing, §8 table, §10 frames): before-event fields, cancel, placement,
// the pic state swap, pistons, explosions, support removal, /setblock replace vs destroy.
import { world, system, ItemStack, BlockPermutation, Direction, GameMode } from "@minecraft/server";
import { OPS, dim, err, mustPlayer, tryIt, sleep, fill, vec, Y, FLOOR_Y, EVENTS, CANCEL, inv } from "./s1_core.js";
import { FRAME_LOG } from "./s1_startup.js";

const S8 = { door: { x: 24, y: Y, z: 4 }, grass: { x: 26, y: FLOOR_Y, z: 4 }, table: { x: 28, y: Y, z: 4 }, wall: { x: 32, y: Y + 1, z: 6 }, frame: { x: 32, y: Y + 1, z: 5 } };
const framePerm = (face = "north", pic = 0) => BlockPermutation.resolve("filmcam:photo_frame", { "minecraft:block_face": face, "filmcam:pic": pic });
const drain = (kinds) => { const out = EVENTS.filter((e) => kinds.some((k) => e.kind.includes(k))); EVENTS.length = 0; return out; };
const frameLog = () => FRAME_LOG.splice(0);
const drops = (at, r = 3) => dim().getEntities({ type: "minecraft:item", location: at, maxDistance: r }).map((e) => { const s = e.getComponent("minecraft:item")?.itemStack; const id = s?.typeId; try { e.remove(); } catch { /* */ } return id; });

/** a fresh photo frame on a fresh stone wall at column x (frame faces north at z = 5, wall at z = 6) */
async function freshFrame(x, pic = 0) {
    const d = dim();
    fill(d, { x: x - 1, y: Y, z: 3 }, { x: x + 1, y: Y + 3, z: 7 }, "minecraft:air");
    fill(d, { x, y: Y, z: 6 }, { x, y: Y + 2, z: 6 }, "minecraft:stone");
    d.getBlock({ x, y: Y + 1, z: 5 }).setPermutation(framePerm("north", pic));
    await sleep(3);
    drops({ x: x + 0.5, y: Y + 1, z: 5.5 }, 4);
    frameLog();
    return { frame: { x, y: Y + 1, z: 5 }, wall: { x, y: Y + 1, z: 6 } };
}
const state = (loc) => { const b = dim().getBlock(loc); return b ? { type: b.typeId, states: b.typeId === "filmcam:photo_frame" ? b.permutation.getAllStates() : undefined } : null; };

Object.assign(OPS, {
    s8_scene() {
        const d = dim();
        fill(d, { x: 22, y: Y, z: 2 }, { x: 36, y: Y + 3, z: 8 }, "minecraft:air");
        const door = tryIt(() => {
            d.getBlock(S8.door).setPermutation(BlockPermutation.resolve("minecraft:wooden_door", { upper_block_bit: false, "minecraft:cardinal_direction": "north", open_bit: false, door_hinge_bit: false }));
            d.getBlock({ ...S8.door, y: Y + 1 }).setPermutation(BlockPermutation.resolve("minecraft:wooden_door", { upper_block_bit: true, "minecraft:cardinal_direction": "north", open_bit: false, door_hinge_bit: false }));
            return d.getBlock(S8.door).permutation.getAllStates();
        });
        d.setBlockType(S8.table, "filmcam:darkroom_table");
        fill(d, { x: 31, y: Y, z: 6 }, { x: 33, y: Y + 2, z: 6 }, "minecraft:stone");
        d.getBlock(S8.frame).setPermutation(framePerm("north", 0));
        return { door, table: d.getBlock(S8.table).typeId, frame: state(S8.frame) };
    },

    /** itemUse from useItemInSlot (looking at the sky) */
    async s8_use(o) {
        const p = mustPlayer(o.player);
        inv(p).setItem(0, new ItemStack(o.item ?? "filmcam:camera"));
        p.selectedSlotIndex = 0;
        p.teleport(p.location, { rotation: { x: -60, y: 0 } });
        await sleep(3);
        drain(["itemUse", "interact"]);
        const r = tryIt(() => p.useItemInSlot(0));
        await sleep(3);
        return { use: r, events: drain(["itemUse", "interact"]) };
    },

    /** useItemInSlotOnBlock with the held item on a target (door / grass / table / frame); cancel optional */
    async s8_useon(o) {
        const p = mustPlayer(o.player);
        const loc = S8[o.target];
        inv(p).setItem(0, o.item === "none" ? undefined : new ItemStack(o.item ?? "filmcam:camera"));
        p.selectedSlotIndex = 0;
        p.teleport({ x: loc.x + 0.5, y: Y, z: 1.5 }, { rotation: { x: 10, y: 0 } });
        await sleep(3);
        CANCEL.interact = o.cancel ? "all" : null;
        drain(["itemUse", "interact", "place", "break"]); frameLog();
        const face = o.face ?? (o.target === "grass" ? Direction.Up : Direction.North);
        const before = state(loc);
        const r = tryIt(() => (o.item === "none" ? p.interactWithBlock(loc, face) : p.useItemInSlotOnBlock(0, loc, face, o.faceLocation ?? { x: 0.5, y: 0.5, z: 0.5 })));
        await sleep(5);
        CANCEL.interact = null;
        const doorAfter = o.target === "door" ? dim().getBlock(S8.door).permutation.getAllStates() : undefined;
        if (o.target === "door" && doorAfter?.open_bit) { dim().getBlock(S8.door).setPermutation(dim().getBlock(S8.door).permutation.withState("open_bit", false)); }
        return { target: o.target, item: o.item ?? "filmcam:camera", cancel: !!o.cancel, call: r, before: before?.type, door: doorAfter, events: drain(["itemUse", "interact", "place"]), frame: frameLog() };
    },

    /** place the photo frame item on a wall face vs the floor (placement_filter side) */
    async s8_place(o) {
        const p = mustPlayer(o.player);
        const d = dim();
        const x = o.x ?? 35;
        fill(d, { x: x - 1, y: Y, z: 3 }, { x: x + 1, y: Y + 3, z: 7 }, "minecraft:air");
        fill(d, { x, y: Y, z: 6 }, { x, y: Y + 2, z: 6 }, "minecraft:stone");
        const c = inv(p);
        c.setItem(0, new ItemStack("filmcam:photo_frame", 4));
        p.selectedSlotIndex = 0;
        p.teleport({ x: x + 0.5, y: Y, z: 2.5 }, { rotation: { x: 10, y: 0 } });
        await sleep(3);
        drain(["place", "interact"]);
        const res = {};
        res.wall = tryIt(() => p.useItemInSlotOnBlock(0, { x, y: Y + 1, z: 6 }, Direction.North, { x: 0.5, y: 0.5, z: 0 }));
        await sleep(3);
        res.wallResult = state({ x, y: Y + 1, z: 5 });
        res.floor = tryIt(() => p.useItemInSlotOnBlock(0, { x, y: FLOOR_Y, z: 3 }, Direction.Up, { x: 0.5, y: 1, z: 0.5 }));
        await sleep(3);
        res.floorResult = state({ x, y: Y, z: 3 });
        res.side2 = tryIt(() => p.useItemInSlotOnBlock(0, { x, y: Y + 2, z: 6 }, Direction.North, { x: 0.5, y: 0.5, z: 0 }));
        await sleep(3);
        res.side2Result = state({ x, y: Y + 2, z: 5 });
        res.countLeft = c.getItem(0)?.amount ?? 0;
        res.events = drain(["place", "interact"]);
        return res;
    },

    /** the pic state swap keeps block_face; onBreak/onBlockStateChange must not fire */
    async s8_pic() {
        const f = await freshFrame(22, 0);
        const b = dim().getBlock(f.frame);
        const out = [];
        for (const pic of [1, 2, 3, 4, 0]) {
            const r = tryIt(() => { b.setPermutation(BlockPermutation.resolve("filmcam:photo_frame", { ...b.permutation.getAllStates(), "filmcam:pic": pic })); return b.permutation.getAllStates(); });
            out.push(r.v ?? r.error);
        }
        const withState = tryIt(() => { b.setPermutation(b.permutation.withState("filmcam:pic", 3)); return b.permutation.getAllStates(); });
        return { out, withState, frameLog: frameLog() };
    },

    /** pistons: one pushing into the frame, one pushing the frame's support block sideways */
    async s8_piston() {
        const d = dim();
        const res = {};
        // 1) a piston behind... in front of the frame (north of it) pushing south into it
        const a = await freshFrame(24);
        d.getBlock({ x: 24, y: Y + 1, z: 4 }).setPermutation(BlockPermutation.resolve("minecraft:piston", { facing_direction: 2 })); // piston 2 = south (+z), see s8_pistonmap
        d.setBlockType({ x: 24, y: Y + 1, z: 3 }, "minecraft:redstone_block");
        await sleep(10);
        res.intoFrame = { frame: state(a.frame), pistonHead: d.getBlock({ x: 24, y: Y + 1, z: 5 })?.typeId, piston: d.getBlock({ x: 24, y: Y + 1, z: 4 })?.permutation.getAllStates(), log: frameLog(), drops: drops({ x: 24.5, y: Y + 1, z: 5.5 }) };
        // 2) a piston east of the wall block pushing it west (the frame loses its support)
        const b = await freshFrame(28);
        d.getBlock({ x: 29, y: Y + 1, z: 6 }).setPermutation(BlockPermutation.resolve("minecraft:piston", { facing_direction: 5 })); // piston 5 = west (-x)
        d.setBlockType({ x: 30, y: Y + 1, z: 6 }, "minecraft:redstone_block");
        await sleep(10);
        res.supportPushed = { frame: state(b.frame), wallCell: d.getBlock(b.wall)?.typeId, movedTo: d.getBlock({ x: 27, y: Y + 1, z: 6 })?.typeId, log: frameLog(), drops: drops({ x: 28.5, y: Y + 1, z: 5.5 }) };
        // 3) a piston pulling? a sticky piston below the frame cell can't grab it: push up from below
        const c = await freshFrame(36);
        d.getBlock({ x: 36, y: Y, z: 5 }).setPermutation(BlockPermutation.resolve("minecraft:piston", { facing_direction: 1 })); // 1 = up
        d.setBlockType({ x: 36, y: Y, z: 4 }, "minecraft:redstone_block");
        await sleep(10);
        res.fromBelow = { frame: state(c.frame), above: d.getBlock({ x: 36, y: Y + 2, z: 5 })?.typeId, log: frameLog(), drops: drops({ x: 36.5, y: Y + 1, z: 5.5 }) };
        return res;
    },

    /** explosions: next to the frame (it is not destructible) and one that removes its support */
    async s8_tnt(o) {
        const d = dim();
        const res = {};
        const a = await freshFrame(o.x ?? 26);
        d.setBlockType({ x: a.wall.x, y: Y, z: 6 }, "minecraft:air");
        d.setBlockType({ x: a.wall.x, y: Y + 2, z: 6 }, "minecraft:air");
        const n0 = EVENTS.length;
        res.explode = tryIt(() => d.createExplosion({ x: a.frame.x + 0.5, y: a.frame.y + 0.5, z: a.frame.z - 1 }, o.radius ?? 3, { breaksBlocks: true }));
        await sleep(10);
        res.after = { frame: state(a.frame), wall: d.getBlock(a.wall)?.typeId, log: frameLog(), drops: drops({ x: a.frame.x + 0.5, y: a.frame.y, z: a.frame.z + 0.5 }, 5), blockExplode: EVENTS.slice(n0).filter((e) => e.kind === "after.blockExplode").length };
        // real TNT entity
        const b = await freshFrame((o.x ?? 26) + 4);
        res.tnt = tryIt(() => d.spawnEntity("minecraft:tnt", { x: b.frame.x + 0.5, y: Y, z: b.frame.z - 1.5 }).typeId);
        await sleep(100);
        res.afterTnt = { frame: state(b.frame), wall: d.getBlock(b.wall)?.typeId, log: frameLog(), drops: drops({ x: b.frame.x + 0.5, y: b.frame.y, z: b.frame.z + 0.5 }, 6) };
        return res;
    },

    /** remove the support block: /setblock replace, /setblock destroy, script setType, a creative player breaking it */
    async s8_support(o) {
        const d = dim();
        const f = await freshFrame(o.x ?? 30);
        const w = f.wall;
        let r;
        if (o.mode === "replace") r = tryIt(() => d.runCommand(`setblock ${w.x} ${w.y} ${w.z} air replace`).successCount);
        else if (o.mode === "destroy") r = tryIt(() => d.runCommand(`setblock ${w.x} ${w.y} ${w.z} air destroy`).successCount);
        else if (o.mode === "script") r = tryIt(() => d.setBlockType(w, "minecraft:air"));
        else if (o.mode === "player") {
            const p = mustPlayer(o.player);
            p.setGameMode(GameMode.Creative);
            p.teleport({ x: w.x + 0.5, y: Y, z: w.z + 2.5 }, { rotation: { x: 10, y: 180 } }); // south of the wall, facing north
            await sleep(3);
            r = tryIt(() => p.breakBlock(w, Direction.South));
            await sleep(5);
            p.setGameMode(GameMode.Survival);
        }
        await sleep(o.wait ?? 10);
        const res = { mode: o.mode, call: r, wall: d.getBlock(w)?.typeId, frame: state(f.frame), log: frameLog(), drops: drops({ x: f.frame.x + 0.5, y: f.frame.y, z: f.frame.z + 0.5 }, 4) };
        // a neighbour update afterwards (place a block next to it): does the frame re-check its support?
        d.setBlockType({ x: f.frame.x + 1, y: f.frame.y, z: f.frame.z }, "minecraft:stone");
        await sleep(5);
        res.afterNeighbourUpdate = { frame: state(f.frame), log: frameLog() };
        return res;
    },

    /** remove the frame itself: /setblock replace vs destroy, /fill, script setType, a player breaking it */
    async s8_setblock(o) {
        const d = dim();
        const f = await freshFrame(o.x ?? 34, 2);
        const l = f.frame;
        let r;
        if (o.mode === "replace") r = tryIt(() => d.runCommand(`setblock ${l.x} ${l.y} ${l.z} air replace`).successCount);
        else if (o.mode === "destroy") r = tryIt(() => d.runCommand(`setblock ${l.x} ${l.y} ${l.z} air destroy`).successCount);
        else if (o.mode === "fill") r = tryIt(() => d.runCommand(`fill ${l.x} ${l.y} ${l.z} ${l.x} ${l.y} ${l.z} air`).successCount);
        else if (o.mode === "filldestroy") r = tryIt(() => d.runCommand(`fill ${l.x} ${l.y} ${l.z} ${l.x} ${l.y} ${l.z} air destroy`).successCount);
        else if (o.mode === "script") r = tryIt(() => d.setBlockType(l, "minecraft:air"));
        else if (o.mode === "perm") r = tryIt(() => d.getBlock(l).setPermutation(BlockPermutation.resolve("minecraft:stone")));
        else if (o.mode === "clone") r = tryIt(() => d.runCommand(`clone ${l.x} ${l.y + 2} ${l.z} ${l.x} ${l.y + 2} ${l.z} ${l.x} ${l.y} ${l.z} replace`).successCount);
        else if (o.mode === "water") r = tryIt(() => d.setBlockType(l, "minecraft:water"));
        else if (o.mode === "player" || o.mode === "survival") {
            const p = mustPlayer(o.player);
            if (o.mode === "player") p.setGameMode(GameMode.Creative);
            p.teleport({ x: l.x + 0.5, y: Y, z: l.z - 2.5 }, { rotation: { x: 10, y: 0 } });
            await sleep(3);
            drain(["break"]);
            r = tryIt(() => p.breakBlock(l, Direction.North));
            await sleep(o.mode === "survival" ? 40 : 5);
            p.setGameMode(GameMode.Survival);
        }
        await sleep(5);
        return { mode: o.mode, call: r, frame: state(l), log: frameLog(), drops: drops({ x: l.x + 0.5, y: l.y, z: l.z + 0.5 }, 4), events: drain(["break"]) };
    },
});

Object.assign(OPS, {
    /** which neighbour gets the piston arm for each facing_direction value (Bedrock's piston mapping) */
    async s8_pistonmap() {
        const d = dim();
        const out = {};
        for (let f = 0; f < 6; f++) {
            const P = { x: 4 + f * 4, y: Y + 2, z: 34 > 31 ? 30 : 30 };
            fill(d, { x: P.x - 1, y: P.y - 1, z: P.z - 1 }, { x: P.x + 1, y: P.y + 2, z: P.z + 1 }, "minecraft:air");
            d.getBlock(P).setPermutation(BlockPermutation.resolve("minecraft:piston", { facing_direction: f }));
            d.setBlockType({ x: P.x, y: P.y + (f === 1 ? -1 : 1), z: P.z }, "minecraft:redstone_block");
            await sleep(6);
            const n = {};
            for (const [k, v] of Object.entries({ down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] })) {
                const t = d.getBlock({ x: P.x + v[0], y: P.y + v[1], z: P.z + v[2] })?.typeId;
                if (t && t !== "minecraft:air") n[k] = t.replace("minecraft:", "");
            }
            out[f] = n;
            fill(d, { x: P.x - 1, y: P.y - 1, z: P.z - 1 }, { x: P.x + 1, y: P.y + 2, z: P.z + 1 }, "minecraft:air");
        }
        return out;
    },
});
