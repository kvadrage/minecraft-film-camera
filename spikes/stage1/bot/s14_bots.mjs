#!/usr/bin/env node
// S14 with a real client (bedrock-protocol bot, BDS 1.26.66.1 only, cheats off): a bot stands within 8 blocks of the
// spike area and records EVERY packet (name, decompressed size) for a baseline window, during one spike op (the world
// property writes: s14_fill / s14_cycles), and for a tail window. Expected: nothing extra, world properties are
// server-side. Summaries per window → logs/bots-1.26.66.1-s14.jsonl; the op's answer → logs/ops-1.26.66.1-s14.jsonl.
//   BOTS=1 S1_LEVEL=filmcam-s14 RUN_TAG=s14 spikes/stage1/run.sh
//   BOT_PROTOCOL=1.26.60 node spikes/stage1/bot/s14_bots.mjs '{"op":"s14_fill"}' [baseline-s=20] [tail-s=15] [label]
// Reuses tests/e2e/bot/lib.mjs (read-only import).
import { Bot, consoleCmd, serverLog, sleep } from "../../../tests/e2e/bot/lib.mjs";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const LOG = join(HERE, "..", "logs", "bots-1.26.66.1-s14.jsonl");
const OPS = join(HERE, "..", "logs", "ops-1.26.66.1-s14.jsonl");
mkdirSync(dirname(LOG), { recursive: true });
const J = (o) => JSON.stringify(o, (k, v) => (typeof v === "bigint" ? String(v) : v));
function rec(what, data) {
    const line = J({ spike: "S14", what, data, at: new Date().toISOString() });
    appendFileSync(LOG, line + "\n");
    process.stdout.write(line.slice(0, 3000) + (line.length > 3000 ? "…" : "") + "\n");
}
const [opJson = '{"op":"ping"}', baseS = "20", tailS = "15", label = "op"] = process.argv.slice(2);

let seq = Math.floor(Math.random() * 1e5) * 100;
async function op(o, ms, doneOp) {
    const id = ++seq;
    const got = serverLog.waitFor((l) => l.includes(`FILMCAM_S1 {"id":${id},`), ms);
    const done = doneOp ? serverLog.waitFor((l) => l.includes(`FILMCAM_S1 {"id":${id},"op":"${doneOp}"`), ms) : null;
    consoleCmd(`scriptevent filmcam_s1:op ${JSON.stringify({ id, ...o })}`);
    const first = await got;
    const a = first.slice(first.indexOf("FILMCAM_S1 ") + 11);
    appendFileSync(OPS, a + "\n");
    const parsed = JSON.parse(a);
    if (done && parsed.result?.started) {
        const line = await done;
        const b = line.slice(line.indexOf("FILMCAM_S1 ") + 11);
        appendFileSync(OPS, b + "\n");
        return JSON.parse(b);
    }
    return parsed;
}

/** every packet the bot receives: [t, name, size] */
function recorder(bot) {
    const pk = [];
    bot.client.on("packet", (p) => pk.push([Date.now(), p.data?.name ?? "?", p.buffer?.length ?? p.metadata?.size ?? -1]));
    return {
        pk,
        window(from, to) {
            const by = {};
            let n = 0, bytes = 0;
            const big = [];
            for (const [t, name, size] of pk) {
                if (t < from || t > to) continue;
                const e = (by[name] ??= { n: 0, bytes: 0, max: 0 });
                e.n++; e.bytes += size; e.max = Math.max(e.max, size); n++; bytes += size;
                if (size >= 2048) big.push([new Date(t).toISOString().slice(11, 23), name, size]);
            }
            return { seconds: Math.round((to - from) / 100) / 10, packets: n, bytes, bytesPerSec: Math.round(bytes / Math.max(0.1, (to - from) / 1000)), byName: by, packetsOver2KB: big.slice(0, 20) };
        },
    };
}

async function main() {
    serverLog.start();
    await sleep(500);
    const bot = new Bot("S14Bot");
    let r;
    try {
        const joined = bot.connect(45000); // the client exists once connect() is called
        r = recorder(bot);
        await joined;
        await sleep(1500);
        consoleCmd(`tp ${bot.name} 6.5 -60 10.5 -90 0`); // 4.5 blocks from the S14A sim at (2.5, 10.5), facing the stage
        await sleep(15000); // chunk streaming after join/teleport settles
        const o = JSON.parse(opJson);
        const tB = Date.now();
        await sleep(Number(baseS) * 1000);
        const t0 = Date.now();
        const isCycles = o.op === "s14_cycles";
        const res = await op(o, isCycles ? 3600000 : 600000, isCycles ? "s14_cycles_done" : undefined);
        const t1 = Date.now();
        await sleep(Number(tailS) * 1000);
        const t2 = Date.now();
        const digest = res.error ? { error: res.error } : { writes: res.result?.writes ?? res.result?.cycles, bytesAfter: res.result?.bytesAfter ?? res.result?.bytesLast, wallMs: res.result?.wallMs };
        rec(`${label}: packets to a bot 4.5 blocks away`, {
            op: o, result: digest, botPos: bot.pos,
            baseline: r.window(tB, t0), during: r.window(t0, t1), tail: r.window(t1, t2),
        });
    } catch (e) {
        rec("error", { error: String(e), stack: e?.stack });
    } finally {
        bot.close();
        await sleep(500);
        serverLog.stop();
        process.exit(0);
    }
}
main();
