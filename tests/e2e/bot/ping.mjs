import dgram from "node:dgram";
const port = Number(process.argv[2] ?? 19143), host = process.argv[3] ?? "127.0.0.1";
const s = dgram.createSocket("udp4");
const MAGIC = Buffer.from("00ffff00fefefefefdfdfdfd12345678", "hex");
const b = Buffer.alloc(1 + 8 + 16 + 8);
b[0] = 0x01; b.writeBigInt64BE(BigInt(Date.now()), 1); MAGIC.copy(b, 9); b.writeBigInt64BE(2n, 25);
s.on("message", (m) => { console.log("PONG", m.length, m.slice(35).toString().slice(0, 120)); process.exit(0); });
s.send(b, port, host, (e) => e && console.log("send err", e));
setTimeout(() => { console.log("no pong from", host, port); process.exit(1); }, 3000);
