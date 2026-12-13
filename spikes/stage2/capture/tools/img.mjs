// Stage-2 capture spike — a tiny RGB image + PNG writer + the 3×5 pixel font of tools/assets/icons.py (no deps).
import zlib from "node:zlib";
import fs from "node:fs";

export class Img {
    constructor(w, h, bg = [0, 0, 0]) {
        this.w = w; this.h = h; this.d = new Uint8Array(3 * w * h);
        if (bg) this.rect(0, 0, w, h, bg);
    }
    set(x, y, c) {
        if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
        const k = 3 * (y * this.w + x);
        this.d[k] = c[0]; this.d[k + 1] = c[1]; this.d[k + 2] = c[2];
    }
    get(x, y) { const k = 3 * (y * this.w + x); return [this.d[k], this.d[k + 1], this.d[k + 2]]; }
    rect(x, y, w, h, c) { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, c); }
    /** draw src scaled by integer k (nearest neighbour) at (x, y) */
    blit(src, x, y, k = 1) {
        for (let j = 0; j < src.h; j++) for (let i = 0; i < src.w; i++) {
            const c = src.get(i, j);
            for (let b = 0; b < k; b++) for (let a = 0; a < k; a++) this.set(x + i * k + a, y + j * k + b, c);
        }
    }
    /** draw src scaled to exactly tw×th (nearest neighbour) */
    blitTo(src, x, y, tw, th) {
        for (let j = 0; j < th; j++) {
            const sj = Math.min(src.h - 1, Math.floor((j * src.h) / th));
            for (let i = 0; i < tw; i++) this.set(x + i, y + j, src.get(Math.min(src.w - 1, Math.floor((i * src.w) / tw)), sj));
        }
    }
    png(path) { fs.writeFileSync(path, encodePng(this.w, this.h, this.d)); return path; }
}

export function fromRgb(w, h, rgb /* (r,g,b) 0..255 per pixel, any array-like */) {
    const im = new Img(w, h, null);
    for (let i = 0; i < 3 * w * h; i++) im.d[i] = rgb[i];
    return im;
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
}
export function encodePng(w, h, rgb) {
    const raw = Buffer.alloc((3 * w + 1) * h);
    for (let y = 0; y < h; y++) { raw[y * (3 * w + 1)] = 0; Buffer.from(rgb.buffer, rgb.byteOffset + 3 * w * y, 3 * w).copy(raw, y * (3 * w + 1) + 1); }
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

/** Reads an 8-bit RGB/RGBA PNG (no interlace) → Img. */
export function readPng(path) {
    const d = fs.readFileSync(path);
    let i = 8, w = 0, h = 0, ct = 0;
    const idat = [];
    while (i < d.length) {
        const n = d.readUInt32BE(i), t = d.toString("ascii", i + 4, i + 8), c = d.subarray(i + 8, i + 8 + n);
        i += 12 + n;
        if (t === "IHDR") { w = c.readUInt32BE(0); h = c.readUInt32BE(4); ct = c[9]; }
        else if (t === "IDAT") idat.push(c);
    }
    const raw = zlib.inflateSync(Buffer.concat(idat));
    const bpp = ct === 6 ? 4 : 3, st = w * bpp;
    const im = new Img(w, h, null);
    let prev = Buffer.alloc(st), p = 0;
    for (let y = 0; y < h; y++) {
        const f = raw[p], line = Buffer.from(raw.subarray(p + 1, p + 1 + st)); p += 1 + st;
        for (let x = 0; x < st; x++) {
            const a = x >= bpp ? line[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
            if (f === 1) line[x] = (line[x] + a) & 255;
            else if (f === 2) line[x] = (line[x] + b) & 255;
            else if (f === 3) line[x] = (line[x] + ((a + b) >> 1)) & 255;
            else if (f === 4) { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); line[x] = (line[x] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255; }
        }
        prev = line;
        for (let x = 0; x < w; x++) im.set(x, y, [line[x * bpp], line[x * bpp + 1], line[x * bpp + 2]]);
    }
    return im;
}

// 3×5 font (tools/assets/icons.py _GLYPHS): five rows of three bits (4 = left, 2 = middle, 1 = right)
const GL = {
    A: "25755", B: "65656", C: "34443", D: "65556", E: "74647", F: "74644", G: "34553", H: "55755", I: "72227", J: "11152",
    K: "55655", L: "44447", M: "57755", N: "65555", O: "25552", P: "65644", Q: "25563", R: "65655", S: "34216", T: "72222",
    U: "55557", V: "55552", W: "55775", X: "55255", Y: "55222", Z: "71247", 0: "75557", 1: "26227", 2: "61247", 3: "61216",
    4: "55711", 5: "74616", 6: "34757", 7: "71222", 8: "25252", 9: "75716", " ": "00000", _: "00007", "-": "00700",
    ".": "00002", ",": "00024", ":": "02020", "/": "11244", "(": "12221", ")": "42224", "=": "07070", x: "00525", "+": "02720",
    "?": "61202", "<": "12421", ">": "42124", ";": "02024", '"': "55000", "%": "51245", "'": "22000",
};
const WIDE = { "#": [".#.#.", "#####", ".#.#.", "#####", ".#.#."], "*": ["..#..", "#.#.#", ".###.", "#.#.#", "..#.."] };
function glyph(ch) {
    if (WIDE[ch]) return WIDE[ch];
    const dg = GL[ch] ?? GL[ch.toUpperCase()] ?? GL["?"];
    return [...dg].map((d) => [0, 1, 2].map((i) => (Number(d) & (4 >> i) ? "#" : ".")).join(""));
}
export function textWidth(s, k = 2) { let x = 0; for (const ch of s) x += (glyph(ch)[0].length + 1) * k; return x - k; }
export function text(img, s, x, y, k = 2, color = [232, 232, 226]) {
    for (const ch of s) {
        const rows = glyph(ch);
        rows.forEach((row, j) => [...row].forEach((c, i) => { if (c === "#") img.rect(x + i * k, y + j * k, k, k, color); }));
        x += (rows[0].length + 1) * k;
    }
    return x;
}
