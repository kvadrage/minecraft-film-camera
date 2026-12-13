// src/behavior_pack/scripts/core/actionbar.js — run: node --test tests/unit/actionbar.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    MESSAGE_HOLD_TICKS, REFRESH_TICKS, PROGRESS_TTL_TICKS,
    createActionbar, postMessage, setProgress, setStatus, clearAll, visible, render,
} from "../../src/behavior_pack/scripts/core/actionbar.js";

const status = (zoom) => ({ translate: "filmcam.msg.vf.status", with: { rawtext: [{ text: zoom }] } });

/** Every tick from `from` to `to` inclusive: the ticks where something was sent, with what. */
function sends(s, from, to) {
    const out = [];
    for (let t = from; t <= to; t++) {
        const c = render(s, t);
        if (c !== undefined) out.push([t, c]);
    }
    return out;
}

test("the spec's constants: messages held 60 ticks, refresh every 40, progress lives at most the job watchdog", () => {
    assert.equal(MESSAGE_HOLD_TICKS, 60);
    assert.equal(REFRESH_TICKS, 40);
    assert.equal(PROGRESS_TTL_TICKS, 400);
    assert.ok(REFRESH_TICKS < 60, "refresh before the ~3 s fade");
});

test("nothing to show → nothing sent", () => {
    const s = createActionbar();
    assert.equal(render(s, 0), undefined);
    assert.equal(visible(s, 0), null);
});

test("priority: message > progress > status", () => {
    const s = createActionbar();
    setStatus(s, "status");
    assert.equal(render(s, 0), "status");
    setProgress(s, "Exposing 10%", 1);
    assert.equal(render(s, 1), "Exposing 10%");
    postMessage(s, "Click!", 2);
    assert.equal(render(s, 2), "Click!");
    assert.equal(visible(s, 3)?.kind, "msg");
    // changes under a held message are remembered, never sent
    setProgress(s, "Exposing 50%", 10);
    setStatus(s, "status 2x");
    assert.deepEqual(sends(s, 3, 2 + MESSAGE_HOLD_TICKS - 1), [[42, "Click!"]], "only the message's own refresh");
});

test("a message is held exactly MESSAGE_HOLD_TICKS, then the next line is sent on the same tick", () => {
    const s = createActionbar();
    setStatus(s, "status");
    render(s, 0);
    postMessage(s, "Stand still to aim", 100);
    assert.equal(render(s, 100), "Stand still to aim");
    assert.equal(visible(s, 159)?.kind, "msg");
    assert.equal(render(s, 160), "status", "expired at 100 + 60, status at once");
    assert.equal(s.msg, null);
});

test("a shorter hold is raised to 60; a longer hold is kept and refreshed", () => {
    const s = createActionbar();
    postMessage(s, "m", 0, 5);
    assert.equal(visible(s, 59)?.kind, "msg");
    assert.equal(visible(s, 60), null);
    const s2 = createActionbar();
    postMessage(s2, "long", 0, 100);
    assert.deepEqual(sends(s2, 0, 120), [[0, "long"], [40, "long"], [80, "long"]]);
    const s3 = createActionbar();
    postMessage(s3, "nan", 0, NaN);
    assert.equal(visible(s3, 59)?.kind, "msg");
    assert.equal(visible(s3, 60), null);
});

test("a newer message replaces the held one and restarts the hold; the same text posted again is re-sent", () => {
    const s = createActionbar();
    postMessage(s, "a", 0);
    assert.equal(render(s, 0), "a");
    postMessage(s, "b", 30);
    assert.equal(render(s, 30), "b");
    assert.equal(visible(s, 89)?.content, "b");
    assert.equal(visible(s, 90), null);
    postMessage(s, "b", 100);
    assert.equal(render(s, 100), "b");
    postMessage(s, "b", 101);
    assert.equal(render(s, 101), "b", "a re-post is a new message even with the same text");
});

test("null messages are ignored", () => {
    const s = createActionbar();
    setStatus(s, "status");
    postMessage(s, undefined, 0);
    postMessage(s, null, 0);
    assert.equal(render(s, 0), "status");
});

test("the status re-renders at once on a change and refreshes every 40 ticks when unchanged", () => {
    const s = createActionbar();
    setStatus(s, status("1x"));
    assert.deepEqual(sends(s, 0, 100), [[0, status("1x")], [40, status("1x")], [80, status("1x")]]);
    setStatus(s, status("1x")); // an equal object is no change
    assert.equal(render(s, 101), undefined);
    setStatus(s, status("2x"));
    assert.deepEqual(render(s, 102), status("2x"), "zoom change → at once");
    assert.equal(render(s, 103), undefined);
    assert.deepEqual(render(s, 142), status("2x"));
});

test("progress: sent on change, refreshed, cleared → status at once, expires after its TTL", () => {
    const s = createActionbar();
    setStatus(s, "status");
    render(s, 0);
    setProgress(s, "0%", 1);
    assert.equal(render(s, 1), "0%");
    setProgress(s, "0%", 2);
    assert.equal(render(s, 2), undefined, "same text, no resend");
    setProgress(s, "40%", 3);
    assert.equal(render(s, 3), "40%");
    assert.equal(render(s, 43), "40%", "refresh");
    setProgress(s, null, 50);
    assert.equal(render(s, 50), "status");
    // TTL
    const t = createActionbar();
    setStatus(t, "status");
    setProgress(t, "stuck 30%", 0, 20);
    assert.equal(render(t, 0), "stuck 30%");
    assert.equal(visible(t, 19)?.kind, "progress");
    assert.equal(render(t, 20), "status", "a progress line never outlives its TTL");
    const u = createActionbar();
    setProgress(u, "p", 0);
    assert.equal(visible(u, PROGRESS_TTL_TICKS - 1)?.kind, "progress");
    assert.equal(visible(u, PROGRESS_TTL_TICKS), null);
    const w = createActionbar();
    setProgress(w, "p", 0, -5);
    assert.equal(visible(w, PROGRESS_TTL_TICKS - 1)?.kind, "progress", "a bad TTL falls back to the default");
});

test("after nothing was visible, the next line is sent immediately", () => {
    const s = createActionbar();
    postMessage(s, "m", 0);
    render(s, 0);
    assert.equal(render(s, 60), undefined, "message expired, nothing else");
    setStatus(s, "status");
    assert.equal(render(s, 61), "status");
});

test("clearAll forgets everything; a tick going backwards forces a send", () => {
    const s = createActionbar();
    setStatus(s, "status");
    setProgress(s, "p", 0);
    postMessage(s, "m", 0);
    clearAll(s);
    assert.equal(render(s, 1), undefined);
    setStatus(s, "status");
    assert.equal(render(s, 1000), "status");
    assert.equal(render(s, 10), "status", "clock went back: re-send rather than go silent");
});

test("a raised camera with one shot: the exact send schedule", () => {
    const s = createActionbar();
    setStatus(s, "1x");
    const log = [];
    for (let t = 0; t <= 200; t++) {
        if (t === 50) postMessage(s, "Click!", t);
        if (t >= 51 && t < 130) setProgress(s, `${Math.floor((t - 51) / 20) * 25}%`, t);
        if (t === 130) {
            setProgress(s, null, t);
            postMessage(s, "Click! Frames left: 11", t);
        }
        const c = render(s, t);
        if (c !== undefined) log.push([t, c]);
    }
    assert.deepEqual(log, [
        [0, "1x"], [40, "1x"],          // status and its refresh
        [50, "Click!"], [90, "Click!"], // the message and its refresh; progress waits underneath
        [110, "50%"],                   // message expired: the current progress at once
        [111, "75%"],                   // progress changed
        [130, "Click! Frames left: 11"], [170, "Click! Frames left: 11"],
        [190, "1x"],                    // back to the status
    ]);
});

test("a soft message (a selection hint) gives way to the next status or progress line; a normal message does not", () => {
    // spec §3: selecting the camera shows 'Film Camera: look through the viewfinder'; raising it 1 s later must show
    // the viewfinder's status line at once, not after the 60-tick hold
    const s = createActionbar();
    postMessage(s, "Film Camera: look through the viewfinder", 0, undefined, true);
    assert.equal(render(s, 0), "Film Camera: look through the viewfinder");
    assert.equal(s.msg?.soft, true);
    setStatus(s, status("1×"));
    assert.equal(s.msg, null, "the status replaced the soft hint");
    assert.deepEqual(render(s, 20), status("1×"), "sent at once, long before the hold would end");
    // progress replaces a soft hint too; clearing a line (null) does not touch it
    postMessage(s, "hint", 30, undefined, true);
    setStatus(s, null);
    setProgress(s, null, 31);
    assert.equal(visible(s, 31)?.content, "hint", "a cleared line is no news: the hint stays");
    setProgress(s, "Developing 10%", 32);
    assert.equal(visible(s, 32)?.content, "Developing 10%");
    // a hard message (a refusal, 'Click!') still holds its 60 ticks over status and progress
    postMessage(s, "Stand still to aim", 40);
    assert.equal(s.msg?.soft, undefined, "normal messages carry no soft flag");
    setStatus(s, status("2×"));
    setProgress(s, "Developing 20%", 41);
    assert.equal(visible(s, 99)?.content, "Stand still to aim");
    assert.equal(visible(s, 100)?.content, "Developing 20%");
    // a newer message replaces a soft one as usual (and is itself hard)
    postMessage(s, "soft", 110, undefined, true);
    postMessage(s, "Click!", 111);
    setStatus(s, status("1.5×"));
    assert.equal(visible(s, 112)?.content, "Click!");
});
