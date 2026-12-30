// Film Camera — engine/kv.js: the key-value adapter over WORLD dynamic properties that core/film_store.js and
// core/frames.js run on (shape {get, set(k, undefined) = delete, ids} plus totalBytes for /filmcam:status).
// No @minecraft/server import: the world comes in as a parameter (ctx passes `world`; tests/unit/engine_kv.test.mjs
// passes a fake), so node:test can load it.
//
// Rules (spec §0, §7, §10; F17, F28):
//  * set() writes a string or deletes (undefined); any other value is a bug (the store keeps JSON only) → TypeError.
//  * A value over PROPERTY_MAX UTF-8 bytes would throw inside the engine: refused here first with a RangeError that
//    names the key (the core modules assert their own, smaller caps before they get here).
//  * Writes run in normal (non-restricted) context only — the callers defer them with system.run (one rule for every
//    before-event, F28), so the adapter itself never checks the context.
//  * ids() returns every world property id (the core loaders pick their own prefixes); the engine reads it once at
//    load, the indexes in memory answer everything else.

import { PROPERTY_MAX, utf8Bytes } from "../core/codec.js";

/**
 * @typedef {{
 *   getDynamicProperty(id: string): unknown,
 *   setDynamicProperty(id: string, value?: string): void,
 *   getDynamicPropertyIds(): string[],
 *   getDynamicPropertyTotalByteCount(): number,
 * }} WorldLike  the members of @minecraft/server World the adapter uses
 * @typedef {import("../core/film_store.js").KV & { totalBytes(): number }} WorldKV
 */

/**
 * The KV adapter over a world (or a fake with the same four members).
 * @param {WorldLike} w
 * @returns {WorldKV}
 */
export function worldKV(w) {
    return {
        get: (key) => w.getDynamicProperty(key),
        set: (key, value) => {
            if (value === undefined) {
                w.setDynamicProperty(key, undefined);
                return;
            }
            if (typeof value !== "string") throw new TypeError(`world property ${key}: only strings are stored (got ${typeof value})`);
            const bytes = utf8Bytes(value);
            if (bytes > PROPERTY_MAX) throw new RangeError(`world property ${key}: ${bytes} bytes, more than ${PROPERTY_MAX}`);
            w.setDynamicProperty(key, value);
        },
        ids: () => w.getDynamicPropertyIds(),
        totalBytes: () => w.getDynamicPropertyTotalByteCount(),
    };
}

/**
 * A Map-backed fake world for tests and tools: the four members with the engine's semantics (undefined deletes;
 * the total counts keys + values in UTF-8 bytes, as the engine documents it).
 * @param {Map<string, unknown>} [map]
 * @returns {WorldLike & { map: Map<string, unknown> }}
 */
export function fakeWorld(map = new Map()) {
    return {
        map,
        getDynamicProperty: (id) => map.get(id),
        setDynamicProperty: (id, value) => {
            if (value === undefined) map.delete(id);
            else map.set(id, value);
        },
        getDynamicPropertyIds: () => [...map.keys()],
        getDynamicPropertyTotalByteCount: () => {
            let n = 0;
            for (const [k, v] of map) n += utf8Bytes(k) + (typeof v === "string" ? utf8Bytes(v) : 8);
            return n;
        },
    };
}
