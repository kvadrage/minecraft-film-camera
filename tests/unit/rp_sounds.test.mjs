// The resource pack's sounds (v0.2 wish 4, docs/v0.2-PLAN.md S; spikes/stage2/sound) — run: node --test tests/unit/rp_sounds.test.mjs
// BDS validates nothing in the RP (spike: a broken sound_definitions.json loads the same) and a sound a client doesn't
// know is silent, so these checks are the only guard before a device listens: the events the script plays exist, name
// files that exist and are MONO 16-bit PCM WAV, the distances are written as floats (integers are ignored,
// wiki.bedrock.dev). Why WAV and mono: a sound is placed in the world (other players hear the shutter at the
// photographer's head) only from a one-channel file, and this Mac's ffmpeg can't write mono Ogg Vorbis (its native
// encoder is two-channel only: the spike's OGGs were dual mono). WAV is one of the three formats the game documents
// (.wav, .ogg, .fsb) and the synthesized takes are WAV to begin with — nothing is re-encoded.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { SHUTTER_SOUND, WINDER_SOUND } from "../../src/behavior_pack/scripts/engine/capture_area.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const RP = join(ROOT, "src/resource_pack");
const DEFS = join(RP, "sounds/sound_definitions.json");
const text = readFileSync(DEFS, "utf8");
const defs = JSON.parse(text);

test("sound_definitions.json: format 1.20.20; the shutter (category player, 2.0–16.0 blocks) and the winder (1.0–8.0), three takes each, the events the capture plays", () => {
    assert.equal(defs.format_version, "1.20.20");
    const sd = defs.sound_definitions;
    assert.deepEqual(Object.keys(sd).sort(), [SHUTTER_SOUND, WINDER_SOUND].sort(), "exactly the events engine/capture_area.js plays");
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

test("every file a sound names exists as a mono 16-bit 48 kHz PCM WAV under sounds/filmcam/ (the spike's variant A takes and the lever winder), and nothing else is there", () => {
    const named = new Set();
    for (const e of Object.values(defs.sound_definitions)) for (const x of e.sounds) named.add(x.name);
    for (const n of named) {
        const p = join(RP, `${n}.wav`);
        assert.ok(existsSync(p), `${n}.wav`);
        assert.ok(!existsSync(join(RP, `${n}.ogg`)), `${n}: one file per name (no .ogg beside the .wav)`);
        const b = readFileSync(p);
        assert.equal(b.subarray(0, 4).toString("latin1"), "RIFF", `${n}.wav is a RIFF file`);
        assert.equal(b.subarray(8, 16).toString("latin1"), "WAVEfmt ", `${n}.wav: WAVE with the fmt chunk first`);
        assert.equal(b.readUInt32LE(4), b.length - 8, `${n}.wav: the RIFF size is the file's`);
        assert.equal(b.readUInt16LE(20), 1, `${n}.wav: plain PCM`);
        assert.equal(b.readUInt16LE(22), 1, `${n}.wav: ONE channel (a two-channel file is not placed in the world)`);
        assert.equal(b.readUInt32LE(24), 48000, `${n}.wav: 48 kHz`);
        assert.equal(b.readUInt16LE(34), 16, `${n}.wav: 16 bits`);
        assert.equal(b.subarray(36, 40).toString("latin1"), "data", `${n}.wav: the data chunk follows`);
        const data = b.readUInt32LE(40);
        assert.equal(data, b.length - 44, `${n}.wav: the data chunk is the rest of the file`);
        const seconds = data / 2 / 48000;
        assert.ok(seconds >= 0.15 && seconds <= 0.5, `${n}.wav: ${seconds} s`);
        // not silence and not clipped: the peak sits between −12 and −1 dBFS; the take starts and ends at zero
        let peak = 0;
        for (let k = 44; k + 1 < b.length; k += 2) peak = Math.max(peak, Math.abs(b.readInt16LE(k)));
        assert.ok(peak > 32768 * 0.25 && peak < 32768 * 0.9, `${n}.wav: peak ${peak}`);
        assert.equal(b.readInt16LE(44), 0, `${n}.wav starts at zero`);
        assert.equal(b.readInt16LE(b.length - 2), 0, `${n}.wav ends at zero`);
    }
    const files = readdirSync(join(RP, "sounds/filmcam")).sort();
    assert.deepEqual(files, [...named].map((n) => n.slice("sounds/filmcam/".length) + ".wav").sort(), "no stray files");
});
