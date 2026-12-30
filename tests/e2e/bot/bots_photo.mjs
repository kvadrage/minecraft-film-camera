// What a real client receives of the photos (tests/e2e/run.sh --bots; run_bots.mjs calls photoBots last): item data travel
// with every inventory packet, and 0.3's picture is a longer text than 0.2.1's. Bytes and packets of ONE inventory change
// with 0, 12 and 36 snapshots in the inventory, and of the commit of a film of twelve developed at a real table — each for
// 0.2.1's frames (the same stage through its capture core, developed on the path 0.2.1 took) and for today's films.
// The scene is set through the test build's hook `scriptevent filmcam_test:photo {…}` (tests/e2e/scripts/e2e_photo.js).
import { consoleCmd, serverLog, check, info, setTest, sleep, hasKey } from "./lib.mjs";
import { selectSlot, useItemOn } from "./items.mjs";

let seq = Math.floor(Math.random() * 1e6) * 1000 + 700;
async function photo(op, args = {}, ms = 60000) {
    const id = ++seq;
    const got = serverLog.waitFor((l) => l.includes(`FILMCAM_BOT {"id":${id},`), ms);
    consoleCmd(`scriptevent filmcam_test:photo ${JSON.stringify({ id, op, ...args })}`);
    const line = await got;
    const r = JSON.parse(line.slice(line.indexOf("FILMCAM_BOT ") + "FILMCAM_BOT ".length).trim());
    if (r.error) throw new Error(`photo hook ${op}: ${r.error}`);
    return r;
}

/** Packets that carry items. */
const ITEMS = /^(inventory_|mob_equipment|player_hotbar|item_stack_response|container_|add_item_entity)/;

/** Count what reaches this client: each packet's unpacked bytes by name, and the bytes on the wire (compressed batches). */
function meter(bot) {
    /** @type {{ at: number, name: string, bytes: number }[]} */
    let seen = [];
    let wire = [];
    const client = bot.client, handle = client.handle;
    const onPacket = (pk) => seen.push({ at: Date.now(), name: pk.data?.name, bytes: (pk.fullBuffer ?? pk.buffer)?.length ?? 0 });
    client.on("packet", onPacket);
    client.handle = function (buffer) { wire.push({ at: Date.now(), bytes: buffer.length }); return handle.call(this, buffer); };
    return {
        start() { seen = []; wire = []; },
        /** What came since start(): item packets by name, and the most that came within any 100 ms. */
        read() {
            const items = seen.filter((p) => ITEMS.test(p.name)), sum = (l) => l.reduce((n, p) => n + p.bytes, 0);
            const burst = (l) => l.reduce((most, p) => Math.max(most, sum(l.filter((q) => q.at >= p.at && q.at < p.at + 100))), 0);
            const by = {};
            for (const p of items) { const b = (by[p.name] ??= { packets: 0, bytes: 0 }); b.packets++; b.bytes += p.bytes; }
            return { packets: items.length, bytes: sum(items), by, wireBytes: sum(wire), burst: { bytes: burst(items), wireBytes: burst(wire) } };
        },
        stop() { client.off("packet", onPacket); client.handle = handle; },
    };
}

/** @param {{ guest: any }} bots a Member in Survival */
export async function photoBots({ guest }) {
    setTest("bot photo: what a real client receives — one inventory change with 0, 12 and 36 snapshots, the commit of a film of twelve; 0.2.1's frames and today's films");
    const m = meter(guest);
    const table = {};
    try {
        for (const kind of ["old", "film"]) {
            const rec = await photo("records", { kind }, 120000);
            // the client learns the table's network id from its update_block, which it gets only once it has the chunk: without it the tap names a guessed block and the server drops it
            let at, known = false;
            for (let n = 0; n < 3 && !known; n++) {
                at = (await photo("load", { name: guest.name, kind })).table;
                for (let i = 0; i < 10 && !known; i++) { await sleep(500); known = guest.blocks.has(`${at.x},${at.y},${at.z}`); }
            }
            await sleep(3000);
            const held = await selectSlot(guest, 0);
            m.start();
            await useItemOn(guest, at, 2);
            const f = await guest.nextForm();
            const pressed = guest.press(f, "filmcam.msg.dark.btn.develop");
            if (!check(`${kind}: the table opens for a real client with the camera in hand, [Develop] is there`, held && hasKey(f?.title, "DarkroomTable") && pressed >= 0, { held, known, title: f?.title, buttons: f?.buttons })) continue;
            let st = { jobs: 1, snapshots: 0 };
            for (let i = 0; i < 180 && !(st.snapshots === 12 && st.jobs === 0); i++) { await sleep(1000); st = await photo("state", { name: guest.name, keep: kind }); }
            await sleep(1500);
            const commit = m.read(), size = st.bytes ?? [], total = size.reduce((a, b) => a + b, 0);
            check(`${kind}: twelve snapshots developed, all twelve in the client's own inventory`, st.snapshots === 12 && guest.inv.filter((it) => it && String(guest.nameOf(it)).startsWith("filmcam:snapshot")).length === 12, { st, inv: guest.inv.map((it) => it && guest.nameOf(it)) });
            table[kind] = { recordBytes: rec.bytes, snapshotBytes: { least: Math.min(...size), most: Math.max(...size), twelve: total }, commit };
            for (const n of [0, 12, 36]) {
                const got = await photo("fill", { name: guest.name, kind, n });
                await sleep(2500);
                m.start();
                await photo("touch", { name: guest.name });
                await sleep(1500);
                table[kind][`change${n}`] = m.read();
                check(`${kind}: one change with ${n} snapshots reached the client`, got.snapshots === n && table[kind][`change${n}`].packets > 0, { got, change: table[kind][`change${n}`] });
            }
        }
        info("bytes and packets a client received (bytes: unpacked item packets; wireBytes: everything, compressed)", table);
        if (table.film?.change36) {
            const ratio = (k) => Math.round((table.film[k].bytes / table.old[k].bytes) * 100) / 100;
            info("today's films over 0.2.1's frames", { commit: ratio("commit"), change12: ratio("change12"), change36: ratio("change36"), snapshots: Math.round((table.film.snapshotBytes.twelve / table.old.snapshotBytes.twelve) * 100) / 100 });
        }
    } finally {
        m.stop();
        await photo("end", { name: guest.name }).catch(() => undefined);
    }
}
