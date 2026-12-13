// Reader for the BDS vanilla pack archives (`behavior_packs/<pack>/__brarchive/<name>.brarchive`).
// Format (reverse-engineered, stage-1 research): u32 LE entry count at byte 8; from byte 16, one 256-byte record per
// entry (u8 name length, the UTF-8 name, ..., u32 LE data offset at +248, u32 LE size at +252); the data follows the
// records. Read-only, no dependencies. Used by tools/gen-data.mjs (--extract-entities) only; never shipped.
//
// CLI: node tools/brarchive.mjs <file.brarchive> --list | --get <name> | --grep <regexp>
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: node tools/brarchive.mjs <file.brarchive> --list | --get <name> | --grep <regexp>";

/**
 * Parses one .brarchive file.
 * @param {string} file path of the archive
 * @returns {Map<string, string>} entry name -> UTF-8 text
 */
export function readBrarchive(file) {
    const b = fs.readFileSync(file);
    const count = b.readUInt32LE(8);
    const dataStart = 16 + count * 256;
    /** @type {Map<string, string>} */
    const out = new Map();
    for (let i = 0; i < count; i++) {
        const base = 16 + i * 256;
        const len = b[base];
        const name = b.subarray(base + 1, base + 1 + len).toString("utf8");
        const off = b.readUInt32LE(base + 248);
        const size = b.readUInt32LE(base + 252);
        out.set(name, b.subarray(dataStart + off, dataStart + off + size).toString("utf8"));
    }
    return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
    const [, , file, cmd, arg] = process.argv;
    if (!file || !["--list", "--get", "--grep"].includes(cmd)) {
        console.error(USAGE);
        process.exitCode = 2;
    } else {
        const entries = readBrarchive(file);
        if (cmd === "--list") {
            for (const [n, t] of entries) console.log(`${n} ${Buffer.byteLength(t)}`);
        } else if (cmd === "--get") {
            console.log(entries.get(arg));
        } else {
            const re = new RegExp(arg);
            for (const [n, t] of entries) if (re.test(t)) console.log(n);
        }
    }
}
