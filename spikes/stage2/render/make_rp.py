#!/usr/bin/env python3
"""make_rp.py <src_rp> <out_rp> <out_bp_scripts> — the v0.2 render spike's resource pack (throwaway).

A copy of src/resource_pack plus:
  font/glyph_E2.png … glyph_F1.png   12-bit true colour: code point U+E200 + (r << 8 | g << 4 | b), r g b = 0..15;
                                     page = E2 + r, glyph g·16 + b at cell (col b, row g). Like F5 (tools/assets/
                                     sheets.py): 256×256, 16×16 cells, a solid 9×10 ink square at the cell's top-left
                                     (advance 9 + 1 = 10 = the line pitch), colour (17r, 17g, 17b), the rest transparent.
  font/glyph_F2.png                  alpha-threshold test: row k = glyphs whose ink is 9×10 opaque plus a 10th column of
                                     alpha ALPHAS[k] (col 0 grey, col 1 red, col 2 a full 10-wide opaque ink,
                                     col 3 a full 16-wide opaque ink) — does a faint column widen the advance, or fill
                                     the 1-texel gap?
  font/glyph_F3.png, F4, F7, F8      page-mixing test pages (F5-like ink, one hue ramp each)
  ui/server_form.json                the shipped modifications (fine viewer: marker '§f§c§p', F5, 0.24) and VARIANTS:
                                     one backing image + one or two scaled labels each, visible while the form title
                                     starts with the variant's 12-byte marker '§f§c§u§<code>'; "big" variants sit in
                                     main_screen_content (over the dialog), the others in front of the form body. The
                                     body label is hidden for every title that starts with '§f§c' (6 bytes, '%.6s').
  <out_bp_scripts>/r2_variants.js    the same table for the probe script.
'Double' variants draw the body twice, the second label shifted right by dx GUI px, so each label's 1-texel advance
gaps (F10) fall on the other label's ink. Everything here is a spike: spikes/stage2/render/FINDINGS.md.
"""
import json
import shutil
import struct
import sys
import zlib
from pathlib import Path

PAGE_BASE = 0xE2  # colour pages E2..F1
INK_W, INK_H, CELL = 9, 10, 16
ALPHAS = [0, 1, 4, 8, 16, 32, 48, 64, 96, 120, 127, 128, 136, 160, 200, 255]
MIX_PAGES = {0xF3: (1, 1, 1), 0xF4: (1, 0.35, 0.1), 0xF7: (0.2, 1, 0.3), 0xF8: (0.3, 0.5, 1)}


def png(path, w, h, px):
    """px: bytearray w*h*4 RGBA -> PNG file (colour type 6)."""
    raw = b"".join(b"\0" + bytes(px[y * w * 4:(y + 1) * w * 4]) for y in range(h))

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)

    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
    data += chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_bytes(data)


def rect(px, x, y, w, h, c, W=256):
    r, g, b = c[:3]
    a = c[3] if len(c) == 4 else 255
    for j in range(y, y + h):
        for i in range(x, x + w):
            o = (j * W + i) * 4
            px[o:o + 4] = bytes((r, g, b, a))


def colour_page(r):
    px = bytearray(256 * 256 * 4)
    for g in range(16):
        for b in range(16):
            rect(px, b * CELL, g * CELL, INK_W, INK_H, (17 * r, 17 * g, 17 * b))
    return px


def alpha_page():
    px = bytearray(256 * 256 * 4)
    for k, a in enumerate(ALPHAS):
        y = k * CELL
        for col, c in ((0, (200, 200, 200)), (1, (220, 40, 40))):
            rect(px, col * CELL, y, INK_W, INK_H, c)
            if a:
                rect(px, col * CELL + INK_W, y, 1, INK_H, (*c, a))
        rect(px, 2 * CELL, y, 10, INK_H, (60, 160, 230))  # 10-wide opaque ink
        rect(px, 3 * CELL, y, 16, INK_H, (240, 200, 40))  # full-cell-wide opaque ink
    return px


def mix_page(tint):
    px = bytearray(256 * 256 * 4)
    for i in range(256):
        v = 40 + i * 215 // 255
        c = tuple(min(255, round(v * t)) for t in tint)
        rect(px, (i % 16) * CELL, (i // 16) * CELL, INK_W, INK_H, c)
    return px


# -- the UI variants ---------------------------------------------------------------------------------------------------
# code: scale, double, dx (GUI px; None = half the advance), big (over the dialog: the picture's GUI width)
VARIANTS = [
    ("0", 0.24, True, None, None, "80x60 192x144 double"),
    ("1", 0.20, True, None, None, "80x60 160x120 double"),
    ("2", 0.16, False, None, None, "120x90 192x144 single"),
    ("3", 0.16, True, None, None, "120x90 192x144 double"),
    ("4", 0.40 / 3, True, None, None, "120x90 160x120 double (fractional pitch)"),
    ("5", 0.12, False, None, None, "160x120 192x144 single"),
    ("6", 0.12, True, None, None, "160x120 192x144 double"),
    ("7", 0.10, True, None, None, "160x120 160x120 double"),
    ("8", 0.12, True, 0.12, None, "160x120 192x144 double, dx = the gap"),
    ("9", 0.18, True, None, 288, "160x120 big 288x216 double"),
    ("a", 0.24, True, None, 288, "120x90 big 288x216 double"),
    ("b", 0.36, True, None, 288, "80x60 big 288x216 double"),
    ("c", 1.00, False, None, None, "scale 1 single (geometry tests)"),
    ("d", 0.50, False, None, None, "scale 0.5 single"),
    ("e", 0.24, False, None, None, "80x60 192x144 single (new pages, shipped geometry)"),
    ("f", 0.08, True, None, None, "240x180 192x144 double (beyond 160x120: the limit test)"),
]
MARKER_PREFIX = "§f§c§u"
PREFIX6 = "§f§c"


def marker(code):
    return f"{MARKER_PREFIX}§{code}"


def nbytes(s):
    return len(s.encode("utf-8"))


def visible_when(expr):
    return {"binding_type": "view", "source_property_name": expr, "target_property_name": "#visible"}


def starts_with(code_str):
    return f"(('%.{nbytes(code_str)}s' * #title_text) = '{code_str}')"


def label(scale, layer, offset=None):
    lab = {
        "type": "label",
        "text": "#form_text",
        "font_scale_factor": round(scale, 6),
        "shadow": False,
        "size": ["100%", "default"],
        "color": [1, 1, 1],
        "text_alignment": "center",
        "layer": layer,
        "bindings": [{"binding_name": "#form_text"}],
    }
    if offset:
        lab["offset"] = offset
    return lab


def server_form(shipped):
    ui = json.loads(shipped)
    # the body label: hidden for every title of ours ('§f§c…'), not only the shipped marker
    ui["long_form_scrolling_content/label_offset_panel/main_label"] = {"modifications": [{
        "array_name": "bindings", "operation": "insert_back",
        "value": [{"binding_name": "#title_text"}, visible_when(f"(not {starts_with(PREFIX6)})")],
    }]}
    front, big = [], []
    for code, scale, double, dx, bigw, _ in VARIANTS:
        name = f"r2_v{code}"
        adv = 10 * scale
        if dx is None:
            dx = adv / 2
        kids = [{f"{name}_a": label(scale, 1)}]
        if double:
            # label B sits in a zero-height holder: the backing's "100%c" height adds up its children (retail: two
            # labels made it twice as tall, the picture centred in it), so only label A counts
            lb = label(scale, 1, [round(dx, 4), 0])
            lb.update({"anchor_from": "top_left", "anchor_to": "top_left"})
            kids.append({f"{name}_bh": {"type": "panel", "size": ["100%", 0], "layer": 2,
                                        "anchor_from": "top_left", "anchor_to": "top_left", "controls": [{f"{name}_b": lb}]}})
        ctl = {
            "type": "image",
            "texture": "textures/ui/filmcam/pic_back",
            "keep_ratio": False,
            "controls": kids,
            "bindings": [{"binding_name": "#title_text"}, visible_when(starts_with(marker(code)))],
        }
        if bigw:
            # the holder sits at the top middle of long_form_panel = 77 GUI px above the screen centre (the 200-px dialog is
            # centred; panel_indent is offset 23): centre the picture on the screen
            # (retail: a stack panel puts the holder at its top LEFT, 104.5 GUI px left of the centre: offset x too)
            ctl.update({"size": [bigw + 2, "100%c"], "layer": 30, "anchor_from": "center", "anchor_to": "center", "offset": [104.5, 77]})
            big.append({f"{name}@server_form.{name}": {}})
        else:
            ctl.update({"size": ["100%", "100%c"], "offset": [2, 2]})
            front.append({f"{name}@server_form.{name}": {}})
        ui[name] = ctl
    mods = ui["long_form_scrolling_content"]["modifications"]
    mods.append({"array_name": "controls", "operation": "insert_front", "value": front})
    ui["r2_bigholder"] = {"type": "panel", "size": [0, 0], "anchor_from": "top_middle", "anchor_to": "top_middle", "layer": 30, "controls": big}
    ui["long_form_panel"] = {"modifications": [{"array_name": "controls", "operation": "insert_front",
                                                "value": [{"r2_bigholder@server_form.r2_bigholder": {}}]}]}
    return ui


HUD_MARKER = "§f§c§u§h"
HUD_SCALE, HUD_W = 0.18, 288


def hud_screen(shipped):
    """The shipped overlay + a HUD photo: a picture label bound to the HUD title text, visible while the title starts
    with HUD_MARKER (the title is marker + '§r' + the glyph rows); the vanilla title box and label hide for it too."""
    ui = json.loads(shipped)
    hide = f"({starts_with(HUD_MARKER).replace('#title_text', '#hud_title_text_string')})"
    for key in ("hud_title_text/title_frame/title_background", "hud_title_text/title_frame/title"):
        for mod in ui[key]["modifications"]:
            for b in mod["value"]:
                if b.get("target_property_name") == "#visible":
                    inner = b["source_property_name"]
                    assert inner.startswith("(not ")
                    b["source_property_name"] = f"(not ({inner[5:-1]} or {hide}))"
    def lab(offset=None, top=False):
        lb = {"type": "label", "text": "#hud_title_text_string", "font_scale_factor": HUD_SCALE, "shadow": False,
              "size": ["100%", "default"], "color": [1, 1, 1], "text_alignment": "center", "layer": 1,
              "bindings": [{"binding_name": "#hud_title_text_string"}]}
        if offset:
            lb["offset"] = offset
        if top:
            lb.update({"anchor_from": "top_left", "anchor_to": "top_left"})
        return lb
    # a full-screen opaque backing (it also covers the vanilla title, which renders the same text at extra_large size:
    # its hide binding did not take on retail), the picture centred in it
    ui["filmcam_hp"] = {
        "type": "image", "texture": "textures/ui/filmcam/pic_back", "keep_ratio": False, "size": ["100%", "100%"],
        "layer": 40, "anchor_from": "center", "anchor_to": "center",
        "controls": [{"filmcam_hp_in": {
            "type": "panel", "size": [HUD_W + 2, "100%c"], "anchor_from": "center", "anchor_to": "center", "layer": 1,
            "controls": [{"filmcam_hp_a": lab()},
                         {"filmcam_hp_bh": {"type": "panel", "size": ["100%", 0], "layer": 2, "anchor_from": "top_left", "anchor_to": "top_left",
                                            "controls": [{"filmcam_hp_b": lab([round(5 * HUD_SCALE, 4), 0], True)}]}}]}}],
        "bindings": [{"binding_name": "#hud_title_text_string"},
                     visible_when(starts_with(HUD_MARKER).replace("#title_text", "#hud_title_text_string"))],
    }
    ui["root_panel"]["modifications"][0]["value"].append({"filmcam_hp@hud.filmcam_hp": {}})
    return ui


def main():
    src, out, bp_scripts = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    shutil.rmtree(out, ignore_errors=True)
    shutil.copytree(src, out)
    for r in range(16):
        png(out / f"font/glyph_{PAGE_BASE + r:02X}.png", 256, 256, colour_page(r))
    png(out / "font/glyph_F2.png", 256, 256, alpha_page())
    for page, tint in MIX_PAGES.items():
        png(out / f"font/glyph_{page:02X}.png", 256, 256, mix_page(tint))
    ui = server_form((src / "ui/server_form.json").read_text(encoding="utf-8"))
    (out / "ui/server_form.json").write_text(json.dumps(ui, ensure_ascii=False, indent=2), encoding="utf-8")
    hud = hud_screen((src / "ui/hud_screen.json").read_text(encoding="utf-8"))
    (out / "ui/hud_screen.json").write_text(json.dumps(hud, ensure_ascii=False, indent=2), encoding="utf-8")
    table = {code: {"marker": marker(code), "scale": round(scale, 6), "double": double,
                    "dx": round(dx if dx is not None else 5 * scale, 4), "big": bigw, "note": note}
             for code, scale, double, dx, bigw, note in VARIANTS}
    table["h"] = {"marker": HUD_MARKER, "scale": HUD_SCALE, "double": True, "dx": round(5 * HUD_SCALE, 4), "big": HUD_W, "note": "HUD photo (title text)"}
    table["p"] = {"marker": "§f§c§p", "scale": 0.24, "double": False, "dx": 0, "big": None, "note": "shipped fine viewer (F5, COLOR128)"}
    bp_scripts.mkdir(parents=True, exist_ok=True)
    (bp_scripts / "r2_variants.js").write_text(
        "// GENERATED by spikes/stage2/render/make_rp.py\nexport const VARIANTS = " + json.dumps(table, ensure_ascii=False, indent=1) + ";\n"
        + f"export const ALPHAS = {json.dumps(ALPHAS)};\nexport const MIX_PAGES = {json.dumps([f'{p:02X}' for p in MIX_PAGES])};\n",
        encoding="utf-8")
    print(f"rp {out}: 16 colour pages E2..F1, F2 alpha test, mix pages {[hex(p) for p in MIX_PAGES]}, {len(VARIANTS)} variants")


if __name__ == "__main__":
    main()
