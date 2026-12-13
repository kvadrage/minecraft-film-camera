// Film Camera — engine/dispatch.js: the shared event dispatcher and the periodic-task scheduler behind ctx.on() and
// ctx.every(). No @minecraft/server import: ctx.js hands in the event sources, node:test drives fakes
// (tests/unit/engine_dispatch.test.mjs).
//
// Dispatcher — one native subscription per event name, fanned out to every handler in registration order (= the
// install order of main.js), each in its own try/catch, so one area's bug never hides an event from another area.
//  * A name subscribes its source lazily at its first on(): events nobody listens to cost nothing. on() is called in
//    install() (early execution) or later in normal mode, never inside a before-event (subscribe is restricted).
//  * Events that arrive before ctx is ready (the world not loaded yet) are dropped: fail closed. An area whose
//    behaviour must not miss an early event (a spawn) also scans the online players in its onWorldLoad hook.
//  * Before-event handlers run synchronously in restricted mode: read, set ev.cancel, remember into memory, defer the
//    rest with ctx.run — no writes, no forms, no effects (F28).
//  * on() returns off(); an unknown name throws at install time (a typo is a startup error, not a silent no-op).
// Scheduler — periodic tasks of the main tick (main.js runs ctx.tick() every tick): every(n, tag, fn, offset) runs
// fn(now) on ticks where (now - offset) % n === 0, only while ready, in registration order, each in its own try/catch.

/**
 * @typedef {(...args: any[]) => void} Handler
 * @typedef {{ subscribe(dispatch: (...args: any[]) => void): void }} Source
 *   subscribe: wire the native signal once; call dispatch(...args) for each event.
 * @typedef {{ tag: string, fn: Handler }} Entry
 */

/**
 * @param {{
 *   resolve: (name: string) => Source | null,
 *   ready: () => boolean,
 *   onError: (where: string, err: unknown) => void,
 * }} o resolve: the source of an event name, or null for an unknown name
 */
export function createDispatcher(o) {
    /** @type {Map<string, Entry[]>} */
    const handlers = new Map();
    /** @param {string} name @param {any[]} args */
    function dispatch(name, args) {
        if (!o.ready()) return;
        const list = handlers.get(name);
        if (!list) return;
        for (const h of list.slice()) {
            try {
                h.fn(...args);
            } catch (e) {
                o.onError(`${name} (${h.tag})`, e);
            }
        }
    }
    return {
        /**
         * Listen to an event. Returns off().
         * @param {string} name
         * @param {Handler} fn
         * @param {string} [tag] the owner, for error logs ("A", "press" …)
         * @returns {() => void}
         */
        on(name, fn, tag = "?") {
            let list = handlers.get(name);
            if (!list) {
                const src = o.resolve(name);
                if (!src) throw new Error(`ctx.on: unknown event ${name}`);
                list = [];
                handlers.set(name, list);
                src.subscribe((...args) => dispatch(name, args));
            }
            const entry = { tag, fn };
            list.push(entry);
            return () => {
                const l = handlers.get(name);
                const i = l ? l.indexOf(entry) : -1;
                if (l && i >= 0) l.splice(i, 1);
            };
        },
        /**
         * Dispatch an event to its handlers now (synthetic events, E2E injections). Unknown names throw; a name that
         * has no handler yet is a no-op.
         * @param {string} name
         * @param {...any} args
         */
        emit(name, ...args) {
            if (!handlers.has(name) && !o.resolve(name)) throw new Error(`ctx.emit: unknown event ${name}`);
            dispatch(name, args);
        },
        /** Event names with at least one handler, and their tags (diagnostics). */
        listeners() {
            return [...handlers].map(([name, l]) => ({ name, tags: l.map((e) => e.tag) }));
        },
    };
}

/**
 * @param {{ onError: (where: string, err: unknown) => void }} o
 */
export function createScheduler(o) {
    /** @type {{ every: number, offset: number, tag: string, fn: (now: number) => void }[]} */
    const tasks = [];
    return {
        /**
         * Run fn(now) every `every` ticks (offset spreads tasks over the period).
         * @param {number} every ticks, ≥ 1
         * @param {string} tag owner + purpose, for error logs ("A rings")
         * @param {(now: number) => void} fn
         * @param {number} [offset]
         */
        every(every, tag, fn, offset = 0) {
            const n = Math.max(1, Math.floor(every));
            tasks.push({ every: n, offset: ((Math.floor(offset) % n) + n) % n, tag, fn });
        },
        /** Run the tasks due at `now`. @param {number} now */
        run(now) {
            for (const t of tasks) {
                if ((((now - t.offset) % t.every) + t.every) % t.every !== 0) continue;
                try {
                    t.fn(now);
                } catch (e) {
                    o.onError(t.tag, e);
                }
            }
        },
        /** @returns {{ tag: string, every: number }[]} */
        list() {
            return tasks.map((t) => ({ tag: t.tag, every: t.every }));
        },
    };
}
