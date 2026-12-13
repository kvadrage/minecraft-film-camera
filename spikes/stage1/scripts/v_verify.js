// Verification pass over S11–S16 (2026-12-13): independent checks next to the spike agents' own ops (which are re-run
// unchanged). Ops (filmcam_s1:op, see README):
//   v_bc                     getDynamicPropertyTotalByteCount with a non-ASCII KEY (chars vs UTF-8 bytes of the key)
//   v_dp_write {set,n,bytes,seed}  n world properties of exactly `bytes` UTF-8 bytes of mixed 1/2/3/4-byte characters
//                            (deterministic from seed), keys with Cyrillic; read back at once; a marker with the time
//   v_dp_check {set,n,bytes,seed}  regenerate and compare with EXACT string equality (no hash, no manifest)
//   v_dp_clear               delete every filmcam_v: key
//   v_r1                     R1 round trip (s14_codec encodeR1 → decodeR1) on every real W1 store frame in the world,
//                            plus the R1 length of noise frames (the worst case)
//   v_ender {player}         the ender inventory: ContainerSlot vs getItem on an empty and a filled slot (vs the inventory)
import { world, system, ItemStack } from "@minecraft/server";
import { OPS, err, tryIt, mustPlayer, inv, utf8len, sleep, payload, spawnSim, Y } from "./s1_core.js";
import * as C from "./s14_codec.js";

const VP = "filmcam_v:";

/** deterministic string of exactly `bytes` UTF-8 bytes: random mix of ASCII, Cyrillic (2 B), PUA (3 B), 4-byte */
function gen(bytes, seed) {
    let s = (seed >>> 0) || 1;
    const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
    const out = [];
    let left = bytes;
    while (left > 0) {
        let k = rnd() % 4;
        if (k + 1 > left) k = 0;
        if (k === 0) out.push(String.fromCharCode(0x21 + (rnd() % 94)));
        else if (k === 1) out.push(String.fromCharCode(0x410 + (rnd() % 64)));
        else if (k === 2) out.push(String.fromCharCode(0xe000 + (rnd() % 0x1900)));
        else out.push(String.fromCodePoint(0x1f300 + (rnd() % 0x300)));
        left -= k + 1;
    }
    return out.join("");
}
const keyOf = (set, i) => `${VP}${set}|${i}|ключ`;

Object.assign(OPS, {
    v_bc() {
        const bc = () => world.getDynamicPropertyTotalByteCount();
        const delta = (key, v) => { world.setDynamicProperty(key, undefined); const b = bc(); world.setDynamicProperty(key, v); const d = bc() - b; world.setDynamicProperty(key, undefined); return d; };
        const k1 = VP + "abcd", k2 = VP + "ключ"; // 14 chars each; UTF-8 14 vs 18 bytes
        return {
            asciiKey: { key: k1, chars: k1.length, utf8: utf8len(k1), delta1000: delta(k1, "a".repeat(1000)) },
            cyrKey: { key: k2, chars: k2.length, utf8: utf8len(k2), delta1000: delta(k2, "a".repeat(1000)) },
            emojiValue: { key: k1, valueChars: "\u{1F600}".repeat(10).length, valueUtf8: 40, delta: delta(k1, "\u{1F600}".repeat(10)) },
        };
    },

    v_dp_write(o) {
        const set = o.set ?? "A", n = o.n ?? 8, bytes = o.bytes ?? 32767, seed = o.seed ?? 77;
        const res = { set, n, bytes, seed, ok: 0, readBackExact: 0, errors: [] };
        const t0 = Date.now();
        for (let i = 0; i < n; i++) {
            const v = gen(bytes, seed * 1000 + i);
            if (utf8len(v) !== bytes) { res.errors.push(`gen ${i}: ${utf8len(v)} B`); continue; }
            const w = tryIt(() => world.setDynamicProperty(keyOf(set, i), v));
            if (!w.ok) { res.errors.push(`write ${i}: ${w.error}`); continue; }
            res.ok++;
            if (world.getDynamicProperty(keyOf(set, i)) === v) res.readBackExact++;
            if (i === 0) res.sample = { chars: v.length, utf8: utf8len(v), head: [...v.slice(0, 12)].map((c) => c.codePointAt(0).toString(16)) };
        }
        res.writeMs = Date.now() - t0;
        const mark = { set, t: Date.now(), iso: new Date().toISOString(), tick: system.currentTick };
        world.setDynamicProperty(`${VP}mark|${set}`, JSON.stringify(mark));
        res.mark = mark;
        res.totalBytes = world.getDynamicPropertyTotalByteCount();
        return res;
    },

    v_dp_check(o) {
        const set = o.set ?? "A", n = o.n ?? 8, bytes = o.bytes ?? 32767, seed = o.seed ?? 77;
        const res = { set, n, exact: 0, mismatched: [], missing: 0 };
        const t0 = Date.now();
        for (let i = 0; i < n; i++) {
            const got = world.getDynamicProperty(keyOf(set, i));
            if (got === undefined) { res.missing++; continue; }
            const want = gen(bytes, seed * 1000 + i);
            if (got === want) res.exact++;
            else {
                let at = 0;
                while (at < want.length && got.charCodeAt?.(at) === want.charCodeAt(at)) at++;
                res.mismatched.push({ i, type: typeof got, gotChars: got.length, wantChars: want.length, gotUtf8: typeof got === "string" ? utf8len(got) : null, firstDiffAt: at });
            }
        }
        res.checkMs = Date.now() - t0;
        res.mark = world.getDynamicProperty(`${VP}mark|${set}`) ?? null;
        res.nowIso = new Date().toISOString();
        res.tick = system.currentTick;
        res.totalBytes = world.getDynamicPropertyTotalByteCount();
        return res;
    },

    v_dp_clear() {
        const ids = world.getDynamicPropertyIds().filter((k) => k.startsWith(VP));
        for (const k of ids) world.setDynamicProperty(k, undefined);
        return { deleted: ids.length, totalBytes: world.getDynamicPropertyTotalByteCount() };
    },

    async v_r1(o) {
        const keys = world.getDynamicPropertyIds().filter((k) => k.startsWith("filmcam:fr|") && !k.startsWith("filmcam:fr|cy")).sort();
        const res = { frames: keys.length, decodedW1: 0, r1RoundTripExact: 0, bad: [], r1Chars: [], recordIfR1: [] };
        for (let q = 0; q < keys.length; q++) {
            const json = String(world.getDynamicProperty(keys[q]));
            const dec = C.decodeStoreFrame(json);
            if (dec.ok !== true) { res.bad.push({ key: keys[q], why: "W1 decode " + JSON.stringify(dec).slice(0, 80) }); continue; }
            res.decodedW1++;
            const e = C.encodeR1(dec.words);
            const back = C.decodeR1(e.payload);
            let same = !!back && back.length === dec.words.length;
            if (same) for (let i = 0; i < back.length; i++) if (back[i] !== dec.words[i]) { same = false; break; }
            if (same) res.r1RoundTripExact++; else res.bad.push({ key: keys[q], why: back ? "words differ" : "decodeR1 null" });
            res.r1Chars.push(e.payload.length);
            const w1Start = json.indexOf("\"W1:");
            if (w1Start >= 0) {
                const w1End = json.indexOf("\"", w1Start + 1);
                res.recordIfR1.push(C.utf8Bytes(json) - (w1End - w1Start - 1) + e.payload.length);
            }
            if (q % 16 === 15) await sleep(1);
        }
        const st = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? { min: s[0], med: s[Math.floor(s.length / 2)], max: s[s.length - 1], sum: s.reduce((x, y) => x + y, 0) } : null; };
        res.r1Chars = st(res.r1Chars);
        res.recordIfR1 = st(res.recordIfR1);
        res.bad = res.bad.slice(0, 5);
        // worst case: noise frames (every byte random) and a 2-colour checkerboard of noise
        let s = 12345;
        const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
        const noise = [];
        for (let k = 0; k < 4; k++) {
            const w = new Uint32Array(C.W * C.H);
            for (let i = 0; i < w.length; i++) w[i] = rnd() >>> 0;
            const e = C.encodeR1(w);
            const back = C.decodeR1(e.payload);
            noise.push({ chars: e.payload.length, roundTrip: !!back && back.every((x, i) => x === w[i]) });
        }
        res.noise = noise;
        return res;
    },

    /** a REAL filled shulker box ITEM (placed box with a film → /setblock destroy → item entity → a sim's inventory → a
     *  chest): does the item expose its contents through ItemInventoryComponent? (inside the e2e ticking area) */
    async v_shulker_break() {
        const d = world.getDimension("overworld");
        const S = { x: 30, y: Y, z: 20 };
        d.runCommand(`fill 27 ${Y} 17 33 ${Y + 2} 23 air`);
        for (const e of d.getEntities({ type: "minecraft:item", location: { x: 30.5, y: Y, z: 20.5 }, maxDistance: 8 })) tryIt(() => e.remove());
        const FILM = "{\"v\":1,\"roll\":\"vshulk01\",\"pad\":\"" + payload(200, 4242) + "\"}";
        const film = new ItemStack("filmcam:exposed_film", 1);
        film.setDynamicProperty("filmcam:film", FILM);
        d.setBlockType(S, "minecraft:white_shulker_box");
        await sleep(2);
        const res = {};
        const bcont = d.getBlock(S).getComponent("minecraft:inventory").container;
        bcont.setItem(4, film);
        res.placedSlot4 = tryIt(() => bcont.getItem(4)?.getDynamicProperty("filmcam:film") === FILM).v;
        res.destroy = tryIt(() => d.runCommand(`setblock ${S.x} ${S.y} ${S.z} air destroy`).successCount).v;
        await sleep(6);
        const ent = d.getEntities({ type: "minecraft:item", location: { x: 30.5, y: Y, z: 20.5 }, maxDistance: 8 })
            .find((e) => tryIt(() => e.getComponent("minecraft:item").itemStack.typeId).v === "minecraft:white_shulker_box");
        if (!ent) return { ...res, error: "no shulker box item entity" };
        const read = (it, where) => {
            const comp = tryIt(() => it.getComponent("minecraft:inventory"));
            if (!comp.ok) return `${where}: getComponent throws ${comp.error}`;
            if (!comp.v) return `${where}: no ItemInventoryComponent`;
            const c = comp.v.container;
            const x = tryIt(() => c.getItem(4));
            if (!x.ok) return `${where}: getItem throws ${x.error}`;
            return { where, size: tryIt(() => c.size).v, slot4: x.v?.typeId ?? null, exact: x.v?.getDynamicProperty("filmcam:film") === FILM };
        };
        const entItemStack = ent.getComponent("minecraft:item").itemStack;
        res.entity = read(entItemStack, "item entity");
        const sim = spawnSim("SVB", 30, 16);
        await sleep(4);
        const c = inv(sim);
        c.clearAll();
        c.setItem(0, entItemStack);
        const held = c.getItem(0);
        res.inventory = read(held, "sim inventory");
        d.setBlockType({ x: 32, y: Y, z: 20 }, "minecraft:chest");
        const chest = d.getBlock({ x: 32, y: Y, z: 20 }).getComponent("minecraft:inventory").container;
        chest.setItem(0, held);
        const inChest = chest.getItem(0);
        res.chest = read(inChest, "chest");
        tryIt(() => ent.remove());
        d.runCommand(`fill 27 ${Y} 17 33 ${Y + 2} 23 air`);
        tryIt(() => sim.remove());
        return res;
    },

    v_ender(o) {
        const p = mustPlayer(o.player ?? "S16A");
        const ec = p.getComponent("minecraft:ender_inventory")?.container;
        if (!ec) return { error: "no ender_inventory" };
        const c = inv(p);
        const mk = () => { const it = new ItemStack("filmcam:exposed_film", 1); it.setDynamicProperty("filmcam:film", "{\"v\":1,\"roll\":\"vender01\"}"); return it; };
        const probe = (cont, i) => {
            const sl = tryIt(() => cont.getSlot(i));
            if (!sl.ok) return { getSlot: "throws " + sl.error };
            const r = { isValid: tryIt(() => sl.v.isValid).v };
            const h = tryIt(() => sl.v.hasItem()); r.hasItem = h.ok ? h.v : "throws " + h.error.slice(0, 70);
            const t = tryIt(() => sl.v.typeId); r.typeId = t.ok ? t.v : "throws " + t.error.slice(0, 70);
            const g = tryIt(() => sl.v.getItem()?.typeId ?? null); r.slotGetItem = g.ok ? g.v : "throws " + g.error.slice(0, 70);
            const d = tryIt(() => sl.v.getDynamicProperty("filmcam:film")); r.slotDP = d.ok ? d.v ?? null : "throws " + d.error.slice(0, 70);
            const gi = tryIt(() => cont.getItem(i)); r.containerGetItem = gi.ok ? gi.v?.typeId ?? null : "throws " + gi.error.slice(0, 70);
            r.containerGetItemDP = tryIt(() => cont.getItem(i)?.getDynamicProperty("filmcam:film")).v ?? null;
            return r;
        };
        ec.clearAll();
        const sv = tryIt(() => ec.setItem(3, mk()));
        const savedInv = [c.getItem(3), c.getItem(4)];
        c.setItem(3, mk()); c.setItem(4, undefined);
        const res = {
            player: p.name, enderSize: ec.size, enderSetItem: sv.ok ? "ok" : sv.error,
            ender: { filled3: probe(ec, 3), empty4: probe(ec, 4) },
            inventory: { filled3: probe(c, 3), empty4: probe(c, 4) },
        };
        // a slot write through the ender ContainerSlot (setItem on the slot)
        const sw = tryIt(() => ec.getSlot(5).setItem(mk()));
        res.enderSlotSetItem = sw.ok ? "ok" : "throws " + sw.error.slice(0, 70);
        res.enderAfterSlotWrite = tryIt(() => ec.getItem(5)?.typeId ?? null).v;
        ec.clearAll();
        c.setItem(3, savedInv[0]); c.setItem(4, savedInv[1]);
        return res;
    },
});
