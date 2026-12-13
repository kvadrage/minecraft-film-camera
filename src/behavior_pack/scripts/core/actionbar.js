// Actionbar arbiter — pure (no Minecraft imports), unit-tested in tests/unit/actionbar.test.mjs. Spec §2.
//
// One writer per player: the engine keeps one state per player and never calls setActionBar itself except
// with what render() returns. Priority: an alert beats a short message (kept MESSAGE_HOLD_TICKS unless the caller
// asks for another hold, at least BRIEF_HOLD_TICKS), which beats capture / development progress, which beats the
// status + hint line.
//  * A message is sent at once; a newer message replaces it and restarts the hold; posting the same text
//    again re-sends it. While it is held, progress and status changes are only remembered.
//  * An alert (postMessage(…, alert = true): a refusal the player must see, 'Camera busy, try again') is a message
//    that no ordinary message replaces while it is held (beta walk 2026-12-13: a second tap's 'Camera busy' was
//    overwritten a few ticks later by the commit's 'Click! Frames left: N', so the tap seemed to do nothing). An
//    ordinary message posted meanwhile waits and shows its whole hold once the alert is gone (a newer one replaces
//    it as usual); one already showing when the alert came keeps its own window. A newer alert replaces the alert.
//    endAlert() ends it early once its cause is gone: the shutter calls it when the camera takes a press again, so a
//    stale 'Camera busy' never covers that press's own 'Click!' (a child tapping fast heard the shot and read 'busy').
//  * Whatever is visible is re-sent when its content changes (the status re-renders at once on any zoom,
//    mode or film change) and every REFRESH_TICKS: the actionbar fades after ~3 s even with the HUD hidden
//    (verified), so a line that should stay is refreshed before that.
//  * When a message expires (or progress ends), the next visible line is sent on the same render.
//  * Progress expires by itself after its TTL (default: the job watchdog's 400 ticks), so a progress line
//    never outlives a job that died without clearing it.
//  * A soft message (postMessage(…, soft = true): the selection hints of spec §3) is shown like any message, but
//    the next status or progress line set after it replaces it at once instead of waiting out the hold — selecting
//    the camera and raising it within 3 s shows the viewfinder's status, not 'Film Camera: look through …'.
// Contents are opaque (strings or RawMessages); they are compared by their JSON.

/** A message is kept this long unless its caller asks for another hold (spec §2). */
export const MESSAGE_HOLD_TICKS = 60;
/** The shortest hold a caller may ask for ('Click!', then the exposure's progress: beta walk 2026-12-13). */
export const BRIEF_HOLD_TICKS = 20;
/** Visible lines are re-sent this often (the client fades the actionbar after ~3 s = 60 ticks). */
export const REFRESH_TICKS = 40;
/** A progress line not updated for this long is dropped (the work queue's job watchdog, §6). */
export const PROGRESS_TTL_TICKS = 400;

/**
 * @typedef {{ content: any, sig: string, until: number, seq: number, soft?: boolean, wait?: number }} MessageSlot
 *   wait: posted under a held alert — its hold, counted from when the alert is gone (until is Infinity meanwhile)
 * @typedef {{ content: any, sig: string, until: number }} ProgressSlot
 * @typedef {{ content: any, sig: string }} StatusSlot
 * @typedef {"msg" | "progress" | "status"} Kind
 * @typedef {{ key: string, tick: number }} Shown
 * @typedef {{ msg: MessageSlot | null, alert?: MessageSlot | null, progress: ProgressSlot | null, status: StatusSlot | null, shown: Shown | null, seq: number }} ActionbarState
 *   alert: the held alert (a refusal no ordinary message replaces); absent in states made before alerts existed
 */

/** @param {any} content */
const sigOf = (content) => JSON.stringify(content) ?? "";

/** A fresh per-player state. @returns {ActionbarState} */
export function createActionbar() {
    return { msg: null, alert: null, progress: null, status: null, shown: null, seq: 0 };
}

/**
 * Post a short message (refusal, 'Click!', 'Film loaded', …). Held MESSAGE_HOLD_TICKS, or `hold` ticks (at least
 * BRIEF_HOLD_TICKS). null is ignored.
 * @param {ActionbarState} s
 * @param {any} content
 * @param {number} now current tick
 * @param {number} [hold] ticks, raised to BRIEF_HOLD_TICKS (a non-finite hold = MESSAGE_HOLD_TICKS)
 * @param {boolean} [soft] the next setStatus / setProgress with content replaces it (a hint, not news; not for alerts)
 * @param {boolean} [alert] a refusal the player must see: no ordinary message replaces it while it is held
 */
export function postMessage(s, content, now, hold = MESSAGE_HOLD_TICKS, soft = false, alert = false) {
    if (content === null || content === undefined) return;
    const h = Number.isFinite(hold) ? Math.max(BRIEF_HOLD_TICKS, Math.floor(hold)) : MESSAGE_HOLD_TICKS;
    s.seq += 1;
    /** @type {MessageSlot} */
    const m = { content, sig: sigOf(content), until: now + h, seq: s.seq };
    if (alert === true) {
        s.alert = m;
        return;
    }
    if (soft === true) m.soft = true;
    if (s.alert && now < s.alert.until) { // under a held alert: wait, then the whole hold
        m.until = Infinity;
        m.wait = h;
    }
    s.msg = m;
}

/**
 * End a held alert now — its cause is gone (the camera takes presses again). A message that waited behind it starts its
 * whole hold now; without an alert nothing changes. Nothing is sent here (render shows what is visible).
 * @param {ActionbarState} s
 */
export function endAlert(s) {
    s.alert = null;
}

/** A soft message gives way to a status or progress line set after it. @param {ActionbarState} s */
function yieldSoft(s) {
    if (s.msg && s.msg.soft) s.msg = null;
}

/**
 * Set or clear the progress line ('Exposing… 40%'). null clears it.
 * @param {ActionbarState} s
 * @param {any} content
 * @param {number} now current tick
 * @param {number} [ttl] ticks until it expires unless updated again
 */
export function setProgress(s, content, now, ttl = PROGRESS_TTL_TICKS) {
    if (content === null || content === undefined) {
        s.progress = null;
        return;
    }
    yieldSoft(s);
    const t = Number.isFinite(ttl) && ttl > 0 ? Math.floor(ttl) : PROGRESS_TTL_TICKS;
    s.progress = { content, sig: sigOf(content), until: now + t };
}

/**
 * Set or clear the status + hint line (while the camera is raised). null clears it.
 * @param {ActionbarState} s
 * @param {any} content
 */
export function setStatus(s, content) {
    if (content === null || content === undefined) {
        s.status = null;
        return;
    }
    yieldSoft(s);
    s.status = { content, sig: sigOf(content) };
}

/** Forget everything (lower, leave). Nothing is sent: the client fades the last line by itself. @param {ActionbarState} s */
export function clearAll(s) {
    s.msg = null;
    s.alert = null;
    s.progress = null;
    s.status = null;
    s.shown = null;
}

/**
 * What should be on the actionbar now (drops expired messages and progress).
 * @param {ActionbarState} s
 * @param {number} now
 * @returns {{ kind: Kind, content: any, key: string } | null}
 */
export function visible(s, now) {
    if (s.alert && now >= s.alert.until) s.alert = null;
    if (!s.alert && s.msg && s.msg.wait !== undefined) { // the alert is gone: a message that waited behind it starts now
        s.msg.until = now + s.msg.wait;
        delete s.msg.wait;
    }
    if (s.msg && now >= s.msg.until) s.msg = null;
    if (s.progress && now >= s.progress.until) s.progress = null;
    if (s.alert) return { kind: "msg", content: s.alert.content, key: `msg#${s.alert.seq}` };
    if (s.msg) return { kind: "msg", content: s.msg.content, key: `msg#${s.msg.seq}` };
    if (s.progress) return { kind: "progress", content: s.progress.content, key: `progress:${s.progress.sig}` };
    if (s.status) return { kind: "status", content: s.status.content, key: `status:${s.status.sig}` };
    return null;
}

/**
 * The content to send with setActionBar now, or undefined (nothing new and no refresh due).
 * Call it after every change and from the per-tick loop.
 * @param {ActionbarState} s
 * @param {number} now current tick
 * @returns {any}
 */
export function render(s, now) {
    const v = visible(s, now);
    if (!v) {
        s.shown = null;
        return undefined;
    }
    const sh = s.shown;
    const due = !sh || sh.key !== v.key || now < sh.tick || now - sh.tick >= REFRESH_TICKS;
    if (!due) return undefined;
    s.shown = { key: v.key, tick: now };
    return v.content;
}
