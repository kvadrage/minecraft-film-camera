// The resource pack's sounds (v0.2 wish 4, docs/v0.2-PLAN.md S; spikes/stage2/sound) — run: node --test tests/unit/rp_sounds.test.mjs
// BDS validates nothing in the RP (spike: a broken sound_definitions.json loads the same) and a sound a client doesn't
// know is silent, so these checks are the only guard before a device listens: the events the script plays exist, name
// files that exist and are Ogg Vorbis, the distances are written as floats (integers are ignored, wiki.bedrock.dev).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
/** The events (built, never a quoted "filmcam." literal: the lang tests would take it for a key). */
const SHUTTER_SOUND = ["filmcam", "camera", "shutter"].join("."), WINDER_SOUND = ["filmcam", "camera", "winder"].join(".");

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const RP = join(ROOT, "src/resource_pack");
const DEFS = join(RP, "sounds/sound_definitions.json");
const text = readFileSync(DEFS, "utf8");
const defs = JSON.parse(text);

test("sound_definitions.json: format 1.20.20; the shutter (category player, 2.0–16.0 blocks) and the winder (1.0–8.0), three takes each", () => {
    assert.equal(defs.format_version, "1.20.20");
    const sd = defs.sound_definitions;
    assert.deepEqual(Object.keys(sd).sort(), [SHUTTER_SOUND, WINDER_SOUND].sort(), "exactly the shutter and the winder");
    assert.deepEqual([sd[SHUTTER_SOUND].category, sd[SHUTTER_SOUND].min_distance, sd[SHUTTER_SOUND].max_distance], ["player", 2, 16]);
    assert.deepEqual([sd[WINDER_SOUND].category, sd[WINDER_SOUND].min_distance, sd[WINDER_SOUND].max_distance], ["player", 1, 8]);
    assert.deepEqual(sd[SHUTTER_SOUND].sounds.map((x) => x.name), [1, 2, 3].map((k) => `sounds/filmcam/shutter_${k}`));
    assert.deepEqual(sd[WINDER_SOUND].sounds.map((x) => x.name), [1, 2, 3].map((k) => `sounds/filmcam/winder_${k}`));
    for (const e of Object.values(sd)) for (const x of e.sounds) assert.equal(x.volume, 1);
    // the distances must be floats in the file: an integer is ignored by the game
    for (const k of ["min_distance", "max_distance"]) {
        const written = [...text.matchAll(new RegExp(`"${k}":\\s*([0-9.]+)`, "g"))].map((m) => m[1]);
        assert.equal(written.length, 2);
        for (const v of written) assert.match(v, /^\d+\.\d+$/, `${k} ${v} is written with a decimal point`);
    }
});

test("every file a sound names exists as Ogg Vorbis under sounds/filmcam/ (the spike's variant A takes and the lever winder), and nothing else is there", () => {
    const named = new Set();
    for (const e of Object.values(defs.sound_definitions)) for (const x of e.sounds) named.add(x.name);
    for (const n of named) {
        const p = join(RP, `${n}.ogg`);
        assert.ok(existsSync(p), `${n}.ogg`);
        const b = readFileSync(p);
        assert.equal(b.subarray(0, 4).toString("latin1"), "OggS", `${n}.ogg is an Ogg stream`);
        assert.ok(b.includes(Buffer.from("vorbis", "latin1")), `${n}.ogg carries Vorbis`);
        assert.ok(b.length > 4000 && b.length < 64000, `${n}.ogg: ${b.length} bytes`);
    }
    const files = readdirSync(join(RP, "sounds/filmcam")).sort();
    assert.deepEqual(files, [...named].map((n) => n.slice("sounds/filmcam/".length) + ".ogg").sort(), "no stray files");
});
