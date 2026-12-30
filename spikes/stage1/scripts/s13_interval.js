// S13 How the runInterval slice fails (§6 work queue + slice): a throwing callback, clearRun from inside, an interval
// started inside an after-event, a callback longer than a tick. Answers go through the usual ops; the content-log
// lines of the throws are grepped by the shell (marker S13_BOOM).
import { world, system } from "@minecraft/server";
import { OPS, err, sleep, live, mustPlayer, inv } from "./s1_core.js";

const now = () => Date.now();
const busy = (ms) => { const t = now() + ms; let x = 0; while (now() < t) x++; return x; };

/** per-tick observer: [{tick, t}] while armed, to see skipped / burst ticks around long callbacks */
function observer() {
    const ticks = [];
    const h = system.runInterval(() => ticks.push({ tick: system.currentTick, t: now() }), 1);
    return { ticks, stop() { system.clearRun(h); return ticks; } };
}
const gaps = (list) => list.slice(1).map((x, i) => ({ dTick: x.tick - list[i].tick, dMs: x.t - list[i].t }));

// ── after-event starts (scriptEventReceive is a system after-event; playerHotbarSelectedSlotChange a world one) ──
const AE = { armedSlot: false, results: [] };
function startFromEvent(kind, extra) {
    const r = { kind, ...extra, handlerTick: system.currentTick, handlerT: now(), interval: [], run: undefined, timeout1: undefined, timeout0: undefined };
    AE.results.push(r);
    let n = 0;
    const h = system.runInterval(() => {
        r.interval.push({ tick: system.currentTick, dMs: now() - r.handlerT });
        if (++n >= 3) system.clearRun(h);
    }, 1);
    system.run(() => { r.run = { tick: system.currentTick, dMs: now() - r.handlerT }; });
    system.runTimeout(() => { r.timeout1 = { tick: system.currentTick, dMs: now() - r.handlerT }; }, 1);
    system.runTimeout(() => { r.timeout0 = { tick: system.currentTick, dMs: now() - r.handlerT }; }, 0);
    r.handlerEndT = now();
}
system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "filmcam_s13:start") return;
    startFromEvent("system.afterEvents.scriptEventReceive", { message: ev.message, source: ev.sourceType });
});
world.afterEvents.playerHotbarSelectedSlotChange.subscribe((ev) => {
    if (!AE.armedSlot) return;
    AE.armedSlot = false;
    startFromEvent("world.afterEvents.playerHotbarSelectedSlotChange", { from: ev.previousSlotSelected, to: ev.newSlotSelected, setTick: AE.setTick });
});

Object.assign(OPS, {
    /** an interval callback that throws on run `throwAt` (every run from there on with "every":true) */
    async s13_throw(o) {
        const throwAt = o.throwAt ?? 3, total = o.runs ?? 8, every = !!o.every, interval = o.interval ?? 1, kind = o.kind ?? "error";
        const runs = [];
        const start = system.currentTick;
        let n = 0, handle;
        handle = system.runInterval(() => {
            n++;
            runs.push(system.currentTick - start);
            if (n >= total) { system.clearRun(handle); return; }
            if (n === throwAt || (every && n > throwAt)) {
                if (kind === "string") throw `S13_BOOM string run ${n}`; // eslint-disable-line no-throw-literal
                if (kind === "type") { const u = undefined; return u.nope; }
                throw new Error(`S13_BOOM Error run ${n}`);
            }
        }, interval);
        await sleep(total * interval + 20);
        system.clearRun(handle);
        return { start, handle, throwAt, every, kind, interval, runs: runs.length, runTicksSinceStart: runs, keptFiring: runs.length > throwAt, reachedEnd: n >= total };
    },

    /** clearRun from inside the callback (self), with a throw after it, twice, an unknown id, cross-interval in the same tick, restart from inside */
    async s13_clear(o) {
        const res = {};
        const start = system.currentTick;
        // A: clearRun(self) on run 2, code after it keeps running (it's plain JS) — is there a run 3?
        {
            const runs = []; let n = 0, after = false; let h;
            h = system.runInterval(() => { n++; runs.push(system.currentTick - start); if (n === 2) { system.clearRun(h); after = true; } }, 1);
            await sleep(8);
            res.selfClear = { runs, codeAfterClearRan: after };
        }
        // B: clearRun(self) then throw in the same run
        {
            const runs = []; let n = 0; let h;
            h = system.runInterval(() => { n++; runs.push(system.currentTick); if (n === 2) { system.clearRun(h); throw new Error("S13_BOOM after clearRun"); } }, 1);
            await sleep(8);
            res.clearThenThrow = { runs: runs.length };
        }
        // C: clearRun twice, an unknown id, a runTimeout handle after it fired
        {
            const h = system.runInterval(() => {}, 1);
            res.clearTwice = [ (() => { try { system.clearRun(h); return "ok"; } catch (e) { return "threw " + err(e); } })(),
                (() => { try { system.clearRun(h); return "ok"; } catch (e) { return "threw " + err(e); } })() ];
            res.clearUnknown = (() => { try { system.clearRun(987654321); return "ok"; } catch (e) { return "threw " + err(e); } })();
            const t = system.runTimeout(() => {}, 1);
            await sleep(3);
            res.clearFiredTimeout = (() => { try { system.clearRun(t); return "ok"; } catch (e) { return "threw " + err(e); } })();
        }
        // D: interval A (created first) clears interval B (created second) on A's run 2 — does B still run in that tick?
        //    and B clears A on B's run 2 (A already ran in that tick)
        {
            const a = [], b = [], order = []; let na = 0; let hA, hB;
            hA = system.runInterval(() => { na++; a.push(system.currentTick); order.push("A" + system.currentTick % 100); if (na === 2) system.clearRun(hB); }, 1);
            hB = system.runInterval(() => { b.push(system.currentTick); order.push("B" + system.currentTick % 100); }, 1);
            await sleep(6);
            system.clearRun(hA);
            res.firstClearsSecond = { a, b, order, clearTick: a[1], bRanInClearTick: b.includes(a[1]) };
            const a2 = [], b2 = [], order2 = []; let nb = 0; let hA2, hB2;
            hA2 = system.runInterval(() => { a2.push(system.currentTick); order2.push("A" + system.currentTick % 100); }, 1);
            hB2 = system.runInterval(() => { nb++; b2.push(system.currentTick); order2.push("B" + system.currentTick % 100); if (nb === 2) system.clearRun(hA2); }, 1);
            await sleep(6);
            system.clearRun(hB2);
            res.secondClearsFirst = { a: a2, b: b2, order: order2, clearTick: b2[1], aRunsAfter: a2.filter((t) => t > b2[1]).length };
        }
        // D2: three intervals; the middle one clears the last in its run 2 — order within a tick and whether the last still runs
        {
            const order = []; let nb = 0; let hA, hB, hC;
            hA = system.runInterval(() => order.push("A" + system.currentTick % 100), 1);
            hB = system.runInterval(() => { order.push("B" + system.currentTick % 100); if (++nb === 2) { system.clearRun(hC); order.push("B-cleared-C"); } }, 1);
            hC = system.runInterval(() => order.push("C" + system.currentTick % 100), 1);
            await sleep(5);
            system.clearRun(hA); system.clearRun(hB); system.clearRun(hC);
            res.middleClearsLast = order;
        }
        // E: clearRun(self) and start a new interval inside the callback (queue: release, next job) — first run tick of the new one
        {
            const log = []; let h1;
            h1 = system.runInterval(() => {
                const t = system.currentTick;
                log.push({ who: "old", tick: t });
                system.clearRun(h1);
                const h2 = system.runInterval(() => { log.push({ who: "new", tick: system.currentTick, sinceRestart: system.currentTick - t }); if (log.filter((x) => x.who === "new").length >= 2) system.clearRun(h2); }, 1);
            }, 1);
            await sleep(8);
            res.restartInside = log;
        }
        return res;
    },

    /** baseline: start an interval / run / runTimeout from an op (a system.run callback) */
    async s13_start_baseline() {
        const r = { from: "op (system.run callback)", startTick: system.currentTick, t0: now(), interval: [] };
        let n = 0;
        const h = system.runInterval(() => { r.interval.push({ tick: system.currentTick, dMs: now() - r.t0 }); if (++n >= 3) system.clearRun(h); }, 1);
        system.run(() => { r.run = { tick: system.currentTick, dMs: now() - r.t0 }; });
        system.runTimeout(() => { r.timeout1 = { tick: system.currentTick, dMs: now() - r.t0 }; }, 1);
        system.runTimeout(() => { r.timeout0 = { tick: system.currentTick, dMs: now() - r.t0 }; }, 0);
        await sleep(6);
        return r;
    },
    /** arm the world after-event start, then change the player's slot from the script */
    async s13_slot_start(o) {
        const p = mustPlayer(o.player);
        AE.armedSlot = true;
        AE.setTick = system.currentTick;
        const to = (p.selectedSlotIndex + 1) % 9;
        p.selectedSlotIndex = to;
        await sleep(8);
        return { setTick: AE.setTick, to, results: AE.results.filter((x) => x.kind.includes("Hotbar")) };
    },
    /** fire the system after-event from a script command (dimension.runCommand('scriptevent …')) */
    async s13_cmd_start() {
        const t = system.currentTick;
        const r = dim0().runCommand("scriptevent filmcam_s13:start from-script");
        await sleep(8);
        return { cmdTick: t, success: r.successCount, results: AE.results.filter((x) => x.message === "from-script") };
    },
    /** results of the console-triggered starts (console: scriptevent filmcam_s13:start console) */
    s13_results(o) {
        const out = AE.results.slice();
        if (o.clear !== false) AE.results.length = 0;
        return out;
    },

    /** a callback that runs longer than a tick: does the interval skip runs, queue them, or stretch the tick? */
    async s13_long(o) {
        const ms = o.ms ?? 120, runs = o.runs ?? 8, interval = o.interval ?? 1, after = o.after ?? 40;
        const obs = observer();
        await sleep(10); // baseline ticks
        const calls = [];
        let n = 0, h;
        const t0 = now(), tick0 = system.currentTick;
        h = system.runInterval(() => {
            n++;
            calls.push({ n, tick: system.currentTick - tick0, t: now() - t0 });
            busy(ms);
            if (n >= runs) system.clearRun(h);
        }, interval);
        // wait until done (the ticks themselves are slow) + `after` ticks of recovery
        while (n < runs) await sleep(1);
        const endTick = system.currentTick, endT = now();
        await sleep(after);
        const ticks = obs.stop();
        const g = gaps(ticks);
        const longIdx = ticks.findIndex((x) => x.tick >= tick0);
        const during = g.slice(Math.max(0, longIdx - 1), longIdx + runs * interval + 1);
        const rec = g.slice(-after);
        return {
            ms, runs, interval,
            calls: calls.map((c) => [c.n, c.tick, c.t]),
            callTickGaps: calls.slice(1).map((c, i) => c.tick - calls[i].tick),
            longPhase: { ticks: endTick - tick0, ms: endT - t0, msPerTick: Math.round((endT - t0) / Math.max(1, endTick - tick0)) },
            observerDuring: during.map((x) => [x.dTick, x.dMs]),
            observerSkippedTicks: g.filter((x) => x.dTick !== 1).length,
            recoveryMsPerTick: rec.length ? Math.round(rec.reduce((s, x) => s + x.dMs, 0) / rec.length) : undefined,
            recoveryFastTicks: rec.filter((x) => x.dMs < 40).length,
            recoveryGaps: rec.slice(0, 12).map((x) => x.dMs),
        };
    },
});

const dim0 = () => world.getDimension("overworld");
