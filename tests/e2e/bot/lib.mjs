// Real-client E2E bots for Film Camera: bedrock-protocol clients that join the test BDS like a player
// does — they type commands (the engine checks rights and cheats for real), get the real server-ui
// forms (as the client receives them) and answer them, read chat, use items. The scene is set and
// looked at through the add-on test build's hooks: console `scriptevent filmcam_test:bot {…}` →
// log line `FILMCAM_BOT {…}` (tests/e2e/scripts/e2e_harness.js, botHook).
import { createClient } from "bedrock-protocol";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
export const SERVER = {
    host: "127.0.0.1",
    port: Number(process.env.E2E_BOT_PORT ?? 19143),
    version: process.env.BOT_PROTOCOL ?? "1.26.60", // BDS 1.26.66.x (the default E2E build); 1.26.10 = BDS 1.26.13.x
    container: process.env.BDS_CONTAINER ?? "filmcam-bds",
};

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── server console + log ─────────────────────────────────────────────────────
export function consoleCmd(c) {
    execFileSync(join(HERE, "..", "bds-cmd.sh"), [c], { env: { ...process.env, BDS_CONTAINER: SERVER.container }, stdio: ["ignore", "ignore", "inherit"] });
}

class LogTail {
    constructor() {
        this.lines = [];
        this.waiters = new Set();
        this.proc = undefined;
    }
    start() {
        if (this.proc) return;
        this.proc = spawn("docker", ["logs", "-f", "--since", "1s", SERVER.container], { stdio: ["ignore", "pipe", "pipe"] });
        let buf = "";
        const onData = (d) => {
            buf += d.toString("utf8");
            let i;
            while ((i = buf.indexOf("\n")) >= 0) {
                const line = buf.slice(0, i);
                buf = buf.slice(i + 1);
                this.lines.push(line);
                for (const w of [...this.waiters]) if (w.test(line)) { this.waiters.delete(w); w.resolve(line); }
            }
        };
        this.proc.stdout.on("data", onData);
        this.proc.stderr.on("data", onData);
    }
    stop() {
        try { this.proc?.kill(); } catch { /* */ }
        this.proc = undefined;
    }
    /** Resolve with the first line (from now on) for which test(line) is true. */
    waitFor(test, ms = 15000) {
        return new Promise((resolve, reject) => {
            const w = { test, resolve };
            this.waiters.add(w);
            setTimeout(() => { if (this.waiters.delete(w)) reject(new Error(`log wait timed out (${ms} ms)`)); }, ms);
        });
    }
}
export const serverLog = new LogTail();

let hookSeq = Math.floor(Math.random() * 1e6) * 1000;
/** Ask the add-on test build to set the scene or look at it. */
export async function hook(op, args = {}, ms = 20000) {
    const id = ++hookSeq;
    const got = serverLog.waitFor((l) => l.includes(`FILMCAM_BOT {"id":${id},`) || l.includes(`FILMCAM_BOT {"id":${id}}`), ms);
    consoleCmd(`scriptevent filmcam_test:bot ${JSON.stringify({ id, op, ...args })}`);
    const line = await got;
    const r = JSON.parse(line.slice(line.indexOf("FILMCAM_BOT ") + "FILMCAM_BOT ".length).trim());
    if (r.error) throw new Error(`hook ${op}: ${r.error}`);
    return r;
}

// ── report (same line format as the in-server suite: run.sh parses it) ───────
export const results = [];
let currentTest = "bots";
export const setTest = (name) => {
    currentTest = name;
    out({ test: name, start: true });
};
export function out(obj) {
    // packet data carries BigInts (entity ids)
    process.stdout.write("FILMCAM_E2E " + JSON.stringify(obj, (k, v) => (typeof v === "bigint" ? String(v) : v)) + "\n");
}
export function check(name, cond, detail) {
    const r = { test: currentTest, check: name, pass: !!cond, detail };
    results.push(r);
    out(r);
    return !!cond;
}
export const info = (name, detail) => out({ test: currentTest, info: name, detail });

// ── RawMessage helpers (forms and chat arrive as rawtext JSON) ───────────────
export function hasKey(m, key) {
    if (!m || typeof m !== "object") return false;
    if (m.translate === key) return true;
    if (m.with && hasKey(m.with, key)) return true;
    return Array.isArray(m.rawtext) && m.rawtext.some((x) => hasKey(x, key));
}
export function nodeOf(m, key) {
    if (!m || typeof m !== "object") return undefined;
    if (m.translate === key) return m;
    for (const x of [m.with, ...(Array.isArray(m.rawtext) ? m.rawtext : [])]) {
        const r = nodeOf(x, key);
        if (r) return r;
    }
    return undefined;
}
export function textOf(m) {
    if (!m || typeof m !== "object") return typeof m === "string" ? m : "";
    return (m.text ?? "") + (m.with ? textOf(m.with) : "") + (Array.isArray(m.rawtext) ? m.rawtext.map(textOf).join("") : "");
}
/** A durationRaw as "50 s" (units kept). */
export function durText(m) {
    const walk = (x) => {
        if (!x || typeof x !== "object") return "";
        if (typeof x.translate === "string" && x.translate.startsWith("filmcam.unit.")) return x.translate.slice("filmcam.unit.".length);
        return (x.text ?? "") + (Array.isArray(x.rawtext) ? x.rawtext.map(walk).join("") : "");
    };
    return walk(m).replace(/§./g, "").replace("✔", "").replace(/\u00a0/g, " ").trim(); // no-break space in durations
}
export const argOf = (m, key, i) => textOf(nodeOf(m, key)?.with?.rawtext?.[i]);
export const durArg = (m, key, i) => durText(nodeOf(m, key)?.with?.rawtext?.[i]);
export const lineCount = (m) => (textOf(m).match(/\n/g)?.length ?? 0) + 1;
/** Form strings are RawMessage JSON (or plain text). */
function raw(v) {
    if (v && typeof v === "object") return v;
    if (typeof v !== "string") return v;
    try {
        const o = JSON.parse(v);
        if (o && typeof o === "object") return o;
    } catch { /* plain text */ }
    return { text: v };
}

// ── the bot ──────────────────────────────────────────────────────────────────
export class Bot {
    /** @param {string} name @param {object} [options] more createClient options (skinData with fixed ids: a player whose data persists, F69) */
    constructor(name, options = {}) {
        this.name = name;
        this.options = options;
        this.forms = []; // received, not yet answered
        this.formWaiters = [];
        this.allForms = [];
        this.chat = [];
        this.outputs = []; // command_output packets in arrival order (BDS doesn't echo our request_id)
        this.abilities = undefined;
        this.commands = undefined; // available_commands command_data
        this.sounds = [];
        this.containers = [];
        this.packetHooks = [];
        this.seq = 0;
        // world + inventory as the server describes them (items.mjs uses these)
        this.runtimeId = 0n;
        this.items = new Map(); // network id → identifier (item_registry)
        this.inv = Array(36).fill(null); // 0–8 hotbar, as the server sent each item
        this.blocks = new Map(); // "x,y,z" → block network id (update_block)
        this.selected = 0;
        this.pos = { x: 0, y: 0, z: 0 }; // eye position
        this.yaw = 0;
        this.pitch = 0;
        this.tick = 0n;
        this.teleported = false;
    }
    connect(ms = 30000) {
        return new Promise((resolve, reject) => {
            const c = (this.client = createClient({
                host: SERVER.host, port: SERVER.port, username: this.name, offline: true, version: SERVER.version,
                raknetBackend: "jsp-raknet", skipPing: true, connectTimeout: ms, ...this.options,
            }));
            const t = setTimeout(() => reject(new Error(`${this.name}: no spawn within ${ms} ms`)), ms + 5000);
            c.on("error", (e) => { this.error = String(e); });
            c.on("kick", (k) => { this.kicked = k; });
            c.on("start_game", (p) => {
                this.runtimeId = p.runtime_entity_id;
                this.uniqueId = p.entity_id;
                this.pos = { ...p.player_position };
                this.tick = BigInt(p.current_tick?.[1] ?? 0);
            });
            c.on("item_registry", (p) => { for (const s of p.itemstates) this.items.set(s.runtime_id, s.name); });
            c.on("move_player", (p) => {
                if (BigInt(p.runtime_id) !== BigInt(this.runtimeId)) return;
                this.pos = { ...p.position };
                if (p.mode === "teleport" || p.mode === "reset") this.teleported = true;
            });
            c.on("correct_player_move_prediction", (p) => { if (p.prediction_type === "player") this.pos = { ...p.position }; });
            c.on("player_hotbar", (p) => { if (p.select_slot) this.selected = p.selected_slot; });
            c.on("update_block", (p) => { if (p.layer === 0) this.blocks.set(`${p.position.x},${p.position.y},${p.position.z}`, p.block_runtime_id); });
            c.on("inventory_content", (p) => { if (String(p.window_id) === "inventory") this.inv = p.input.map((it) => (it.network_id ? it : null)); });
            c.on("inventory_slot", (p) => { if (String(p.window_id) === "inventory") this.inv[p.slot] = p.item?.network_id ? p.item : null; });
            c.on("inventory_transaction", (p) => { // a /give or a script setItem may arrive here before inventory_content
                for (const a of p.transaction?.actions ?? []) {
                    // 1.26.10: inventory_id "inventory"; 1.26.60: window_id 0 (and no inventory_content follows)
                    const w = a.inventory_id ?? a.window_id;
                    if (a.source_type === "container" && (String(w) === "inventory" || w === 0)) this.inv[a.slot] = a.new_item?.network_id ? a.new_item : null;
                }
            });
            c.on("spawn", () => {
                clearTimeout(t);
                this.spawned = true;
                // A real client says "loading screen done" and streams player_auth_input every tick: without
                // both, BDS ignores hotbar selection and rejects item use (verified on BDS 1.26.13.1).
                c.queue("serverbound_loading_screen", { type: 2 });
                this.authTimer = setInterval(() => this.sendAuthInput(), 50);
                resolve(this);
            });
            // update_abilities is sent to everyone for every player: keep only our own
            c.on("update_abilities", (p) => {
                if (this.uniqueId !== undefined && BigInt(p.entity_unique_id) !== BigInt(this.uniqueId)) return;
                this.abilities = { perm: p.permission_level, cmd: p.command_permission };
            });
            c.on("available_commands", (p) => { this.commands = p.command_data; });
            c.on("text", (p) => {
                let m = p.message;
                if (p.type === "json" || p.type === "json_whisper" || p.type === "json_announcement") m = raw(String(p.message).trim());
                this.chat.push({ type: p.type, message: m, parameters: p.parameters, at: Date.now() });
            });
            c.on("command_output", (p) => this.outputs.push(p));
            c.on("modal_form_request", (p) => {
                let data;
                try { data = JSON.parse(p.data); } catch { data = { raw: p.data }; }
                const f = this.parseForm(p.form_id, data);
                this.allForms.push(f);
                const w = this.formWaiters.shift();
                if (w) w(f);
                else this.forms.push(f);
            });
            c.on("packet", (pk) => {
                const n = pk.data?.name;
                // script sounds (dimension.playSound) arrive as play_sound {name, coordinates ×8}; vanilla ones as level_sound_event
                if (n === "play_sound") {
                    const q = pk.data.params;
                    this.sounds.push({ kind: n, name: q.name, x: q.coordinates.x / 8, y: q.coordinates.y / 8, z: q.coordinates.z / 8, volume: q.volume, at: Date.now() });
                } else if (n === "level_sound_event") this.sounds.push({ kind: n, name: pk.data.params.sound_id, ...pk.data.params.position, at: Date.now() });
                if (n === "container_open") this.containers.push({ ...pk.data.params, at: Date.now() });
                for (const h of this.packetHooks) h(n, pk.data?.params);
            });
        });
    }
    sendAuthInput() {
        this.tick++;
        const flags = {};
        if (this.teleported) { flags.handled_teleport = true; this.teleported = false; }
        this.client.queue("player_auth_input", {
            pitch: this.pitch, yaw: this.yaw, position: this.pos, move_vector: { x: 0, z: 0 }, head_yaw: this.yaw, input_data: flags,
            input_mode: "mouse", play_mode: "normal", interaction_model: "crosshair", interact_rotation: { x: this.pitch, z: this.yaw },
            tick: this.tick, delta: { x: 0, y: 0, z: 0 }, analogue_move_vector: { x: 0, z: 0 }, camera_orientation: { x: 0, y: 0, z: 1 },
            raw_move_vector: { x: 0, z: 0 },
        });
    }
    nameOf(it) {
        return it?.network_id ? this.items.get(it.network_id) : undefined;
    }
    /** Hotbar slot holding item `id`, or -1. */
    findSlot(id) {
        return this.inv.findIndex((it, i) => i < 9 && it && this.nameOf(it) === id);
    }
    close() {
        clearInterval(this.authTimer);
        try { this.client?.disconnect(); } catch { try { this.client?.close(); } catch { /* */ } }
    }
    parseForm(id, d) {
        const f = { id, type: d.type, data: d, title: raw(d.title), at: Date.now() };
        if (d.type === "form") {
            f.kind = "action";
            f.body = raw(d.content);
            f.buttons = (d.buttons ?? d.elements?.filter((e) => e.type === "button") ?? []).map((b) => ({ text: raw(b.text), icon: b.image?.data, iconType: b.image?.type }));
            f.elements = d.elements;
        } else if (d.type === "custom_form") {
            f.kind = "modal";
            f.fields = (d.content ?? []).map((e) => ({ type: e.type, label: raw(e.text), placeholder: raw(e.placeholder), def: e.default }));
        } else if (d.type === "modal") {
            f.kind = "message";
            f.body = raw(d.content);
            f.b1 = raw(d.button1);
            f.b2 = raw(d.button2);
        }
        return f;
    }
    /** The next form (already received or arriving within ms). */
    nextForm(ms = 8000) {
        if (this.forms.length) return Promise.resolve(this.forms.shift());
        return new Promise((resolve) => {
            const w = (f) => resolve(f);
            this.formWaiters.push(w);
            setTimeout(() => {
                const i = this.formWaiters.indexOf(w);
                if (i >= 0) { this.formWaiters.splice(i, 1); resolve(undefined); }
            }, ms);
        });
    }
    /** No form arrives within ms. */
    async noForm(ms = 1500) {
        const f = await this.nextForm(ms);
        if (f) this.forms.unshift(f);
        return !f;
    }
    /** Answer a form: number = button (action form) / button index for message forms, array = custom form values, "close", "busy". */
    answer(form, value) {
        const base = { form_id: form.id };
        let p;
        // protocol enum names (1.26.10): "closed" / "busy"; message forms: "true" = button1, "false" = button2
        if (value === "close") p = { ...base, has_response_data: false, has_cancel_reason: true, cancel_reason: "closed" };
        else if (value === "busy") p = { ...base, has_response_data: false, has_cancel_reason: true, cancel_reason: "busy" };
        else if (form.kind === "message") p = { ...base, has_response_data: true, data: value === 0 ? "true" : "false", has_cancel_reason: false };
        else p = { ...base, has_response_data: true, data: JSON.stringify(value), has_cancel_reason: false };
        this.client.queue("modal_form_response", p);
    }
    /** Press the button whose label contains lang key `key`; returns the index or -1. */
    press(form, key) {
        const i = (form?.buttons ?? []).findIndex((b) => hasKey(b.text, key));
        if (i >= 0) this.answer(form, i);
        return i;
    }
    /** Type a command like a player and wait for its output. */
    /**
     * Type a command. BDS answers with command_output only when the command returns a message (our commands
     * answer players in translated chat instead), so `ms` can be short when no output is expected.
     */
    async cmd(text, ms = 6000) {
        // one command at a time: its output is the next command_output that arrives
        const n = this.outputs.length;
        this.client.queue("command_request", {
            command: text.startsWith("/") ? text : `/${text}`,
            origin: { type: "player", uuid: this.client.profile.uuid, request_id: "", player_entity_id: 0n },
            internal: false, version: "latest",
        });
        for (let t = 0; t < ms; t += 50) {
            if (this.outputs.length > n) {
                const o = this.outputs[n];
                return { ok: o.success_count > 0, count: o.success_count, ids: (o.output ?? []).map((x) => x.message_id), output: o.output };
            }
            await sleep(50);
        }
        return { ok: false, timeout: true, ids: [] };
    }
    /** Chat messages since index `from` containing lang key `key`. */
    chatWith(from, key) {
        return this.chat.slice(from).filter((c) => hasKey(c.message, key));
    }
}
