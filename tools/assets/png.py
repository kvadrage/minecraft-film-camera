"""A tiny RGBA image, a deterministic PNG writer/reader and the output sink of tools/make-assets.py (pure Python).

    from png import Img, mix, rgba, read_png, write_json

Img: put / get / blend / rect / disc / line / blit / scale / flip_x / png(path). Colours are (r, g, b) or
(r, g, b, a) tuples of ints 0..255; an RGB colour is opaque.

Output: every file the generator writes goes through emit() (Img.png and write_json call it). emit() writes a file
only when its content differs, so a second run changes nothing (not even mtimes). begin(check=True) turns emit() into
a comparison: nothing is written and report() lists the files that would change (`make-assets.py --check`).
The PNG encoding is fixed (8-bit, filter 0 on every row, zlib level 9, no ancillary chunks), so the same picture
gives the same bytes with the same zlib build. Another deflate implementation (zlib-ng in some CPython builds and
Linux distros) emits other, equally valid IDAT bytes for the same pixels, so for a .png emit() compares the decoded
picture (IHDR + pixel bytes, same_png()) when the bytes differ: such a machine neither fails --check nor rewrites the
committed PNGs.
"""
import json
import struct
import zlib
from pathlib import Path

# -- colours -------------------------------------------------------------------------------------------


def rgba(c):
    """(r, g, b) or (r, g, b, a) -> (r, g, b, a)."""
    return tuple(c) if len(c) == 4 else (c[0], c[1], c[2], 255)


def hexc(s, a=255):
    """'#7A2A2A' -> (122, 42, 42, a)."""
    s = s.lstrip("#")
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), a)


def mix(a, b, t):
    """Linear mix of two colours (alpha of a, or 255), t in 0..1."""
    out = tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))
    return out + ((a[3] if len(a) == 4 else 255),)


def shade(c, f):
    """Scale the RGB of a colour by f (clamped), alpha kept."""
    c = rgba(c)
    return tuple(max(0, min(255, round(v * f))) for v in c[:3]) + (c[3],)


def over(dst, src):
    """Source-over compositing of two RGBA colours (straight alpha), rounded to ints."""
    sa = src[3] / 255
    da = dst[3] / 255
    oa = sa + da * (1 - sa)
    if oa <= 0:
        return (0, 0, 0, 0)
    rgb = tuple(round((src[i] * sa + dst[i] * da * (1 - sa)) / oa) for i in range(3))
    return rgb + (round(oa * 255),)


# -- image ---------------------------------------------------------------------------------------------


class Img:
    def __init__(self, w, h, fill=(0, 0, 0, 0)):
        self.w, self.h = w, h
        fill = rgba(fill)
        self.px = [[fill] * w for _ in range(h)]

    def get(self, x, y):
        return self.px[y][x]

    def put(self, x, y, c):
        """Set one pixel (outside the image: ignored)."""
        if 0 <= x < self.w and 0 <= y < self.h:
            self.px[y][x] = c if len(c) == 4 else (*c, 255)

    def blend(self, x, y, c):
        """Composite a colour over one pixel (source-over)."""
        if 0 <= x < self.w and 0 <= y < self.h:
            self.px[y][x] = over(self.px[y][x], rgba(c))

    def rect(self, x, y, w, h, c, blend=False):
        f = self.blend if blend else self.put
        for j in range(y, y + h):
            for i in range(x, x + w):
                f(i, j, c)

    def disc(self, cx, cy, r, c):
        for j in range(int(cy - r - 1), int(cy + r + 2)):
            for i in range(int(cx - r - 1), int(cx + r + 2)):
                if (i + 0.5 - cx) ** 2 + (j + 0.5 - cy) ** 2 <= r * r:
                    self.put(i, j, c)

    def line(self, x0, y0, x1, y1, c, blend=False):
        """A 1-pixel Bresenham line, both ends included."""
        f = self.blend if blend else self.put
        dx, dy = abs(x1 - x0), -abs(y1 - y0)
        sx, sy = (1 if x0 < x1 else -1), (1 if y0 < y1 else -1)
        err = dx + dy
        while True:
            f(x0, y0, c)
            if x0 == x1 and y0 == y1:
                return
            e2 = 2 * err
            if e2 >= dy:
                err += dy
                x0 += sx
            if e2 <= dx:
                err += dx
                y0 += sy

    def blit(self, src, x, y, blend=True):
        """Draw another Img with its top-left at (x, y); blend=False copies pixels (transparent ones too)."""
        for j in range(src.h):
            for i in range(src.w):
                c = src.px[j][i]
                if blend:
                    if c[3]:
                        self.blend(x + i, y + j, c)
                else:
                    self.put(x + i, y + j, c)

    def scale(self, k):
        """A new image k times larger (nearest neighbour)."""
        out = Img(self.w * k, self.h * k)
        out.px = [[self.px[y // k][x // k] for x in range(self.w * k)] for y in range(self.h * k)]
        return out

    scaled = scale

    def flip_x(self):
        out = Img(self.w, self.h)
        out.px = [list(reversed(row)) for row in self.px]
        return out

    def copy(self):
        out = Img(self.w, self.h)
        out.px = [list(row) for row in self.px]
        return out

    def encode(self, rgb=False):
        """PNG bytes: colour type 6 (RGBA) or 2 (RGB, alpha dropped), 8 bits, filter 0, zlib level 9."""
        rows = []
        for row in self.px:
            line = bytearray([0])
            for c in row:
                line += bytes(c[:3] if rgb else c)
            rows.append(bytes(line))
        raw = b"".join(rows)

        def chunk(tag, data):
            return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

        color_type = 2 if rgb else 6
        ihdr = struct.pack(">IIBBBBB", self.w, self.h, 8, color_type, 0, 0, 0)
        return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")

    def png(self, path, rgb=False):
        """Write the image as a PNG through emit() (only if the file holds another picture)."""
        return emit(path, self.encode(rgb))


def read_png(src):
    """Decode a non-interlaced 8-bit RGB/RGBA PNG (a path or bytes) into an Img."""
    ihdr, bpp, rows = _decode(src)
    w, h = ihdr[0], ihdr[1]
    img = Img(w, h)
    for y, cur in enumerate(rows):
        for x in range(w):
            px = tuple(cur[x * bpp:(x + 1) * bpp])
            img.px[y][x] = px if bpp == 4 else px + (255,)
    return img


def same_png(a, b):
    """True if two PNG files (bytes) hold the same picture: equal IHDR (size, depth, colour type) and equal
    unfiltered pixel bytes, whatever the deflate stream, the row filters or the IDAT split. Not a PNG → False."""
    try:
        ia, _, ra = _decode(a)
        ib, _, rb = _decode(b)
    except (ValueError, TypeError, IndexError, struct.error, zlib.error):
        return False
    return ia == ib and ra == rb


def _decode(src):
    """(ihdr tuple, bytes per pixel, [unfiltered row bytes]) of a non-interlaced 8-bit RGB/RGBA PNG."""
    data = src if isinstance(src, (bytes, bytearray)) else Path(src).read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("not a PNG")
    pos, idat, ihdr = 8, b"", None
    while pos < len(data):
        (n,) = struct.unpack(">I", data[pos:pos + 4])
        tag = data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + n]
        if tag == b"IHDR":
            ihdr = struct.unpack(">IIBBBBB", body)
        elif tag == b"IDAT":
            idat += body
        elif tag == b"IEND":
            break
        pos += 12 + n
    if ihdr is None:
        raise ValueError("no IHDR")
    w, h, depth, ctype, _, _, interlace = ihdr
    if depth != 8 or ctype not in (2, 6) or interlace:
        raise ValueError(f"unsupported PNG: depth {depth}, colour type {ctype}, interlace {interlace}")
    bpp = 4 if ctype == 6 else 3
    raw = zlib.decompress(idat)
    stride = w * bpp
    if len(raw) != h * (stride + 1):
        raise ValueError(f"IDAT holds {len(raw)} bytes, {h * (stride + 1)} expected")
    prev = bytearray(stride)
    rows = []
    for y in range(h):
        f = raw[y * (stride + 1)]
        cur = bytearray(raw[y * (stride + 1) + 1:(y + 1) * (stride + 1)])
        if f > 4:
            raise ValueError(f"filter type {f}")
        for i in range(stride if f else 0):
            a = cur[i - bpp] if i >= bpp else 0
            b = prev[i]
            c = prev[i - bpp] if i >= bpp else 0
            if f == 1:
                cur[i] = (cur[i] + a) & 255
            elif f == 2:
                cur[i] = (cur[i] + b) & 255
            elif f == 3:
                cur[i] = (cur[i] + (a + b) // 2) & 255
            elif f == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                cur[i] = (cur[i] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        rows.append(bytes(cur))
        prev = cur
    return ihdr, bpp, rows


# -- output sink ---------------------------------------------------------------------------------------

_STATE = {"check": False, "files": []}  # files: [(path, status)] with status "new" | "changed" | "same"


def begin(check=False):
    """Start a run: check=True compares instead of writing."""
    _STATE["check"] = bool(check)
    _STATE["files"] = []


def emit(path, data):
    """Write `data` to `path` unless the file already holds these bytes — or, for a .png, the same picture in other
    bytes (another zlib build, see the module docstring). Returns the status."""
    path = Path(path)
    old = path.read_bytes() if path.exists() else None
    if old is None:
        status = "new"
    elif old == data or (path.suffix.lower() == ".png" and same_png(old, data)):
        status = "same"
    else:
        status = "changed"
    if status != "same" and not _STATE["check"]:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    _STATE["files"].append((path, status))
    return status


def json_bytes(obj):
    """The JSON text of the generated files: 2-space indent, UTF-8 (no \\u escapes for '§'), a final newline."""
    return (json.dumps(obj, indent=2, ensure_ascii=False) + "\n").encode("utf-8")


def write_json(path, obj):
    return emit(path, json_bytes(obj))


def report():
    """[(path, status)] of this run, in emit order."""
    return list(_STATE["files"])
