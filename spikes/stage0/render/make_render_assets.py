#!/usr/bin/env python3
"""Stage-0 render spike assets (throwaway): writes a spike RP overlay into spikes/stage0/render/.build/rp_overlay/.

  font/glyph_E2.png   test sheet: row 0 = 16 full 16x16 squares (palette), row 1 = left-half 8x16 squares,
                      row 2 = squares with a dark 1-px border (shows gaps), cell 0x30 = empty
  font/glyph_E3.png   2 vertical pixels per glyph, HALF width: cell a*16+b = left 8 columns, top 8 rows colour a,
                      bottom 8 rows colour b, right half transparent (works only if the advance is trimmed)
  font/glyph_E4.png   2 vertical pixels per glyph, FULL width: top 16x8 colour a, bottom 16x8 colour b
  textures/ui/filmcam/vf_normal.png, vf_nv.png, vf_ir.png   viewfinder overlays (256x144, alpha)
  textures/particle/filmcam/heat.png + particles/filmcam_heat.json   a tinted, additive heat particle
  ui/hud_screen.json  three full-screen images, each visible while the title text equals its code
"""
import json
import struct
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / ".build" / "rp_overlay"

PALETTE16 = [
    (16, 16, 20), (70, 70, 75), (128, 128, 128), (190, 190, 190), (245, 245, 245), (120, 168, 255),
    (40, 90, 220), (40, 80, 30), (110, 170, 70), (110, 75, 45), (200, 170, 110), (200, 50, 40),
    (230, 140, 40), (240, 220, 60), (240, 160, 170), (130, 60, 170),
]


class Img:
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.px = [[(0, 0, 0, 0)] * w for _ in range(h)]

    def put(self, x, y, c):
        if 0 <= x < self.w and 0 <= y < self.h:
            self.px[y][x] = c if len(c) == 4 else (*c, 255)

    def rect(self, x, y, w, h, c):
        for j in range(y, y + h):
            for i in range(x, x + w):
                self.put(i, j, c)

    def png(self, path):
        raw = b"".join(b"\0" + b"".join(bytes(c) for c in row) for row in self.px)

        def chunk(t, d):
            return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)

        data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", self.w, self.h, 8, 6, 0, 0, 0))
        data += chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)


def sheet_e2():
    im = Img(256, 256)
    for i, c in enumerate(PALETTE16):
        im.rect(i * 16, 0, 16, 16, c)                       # row 0: full squares
        im.rect(i * 16, 16, 8, 16, c)                       # row 1: left-half squares
        im.rect(i * 16, 32, 16, 16, (0, 0, 0))              # row 2: bordered squares
        im.rect(i * 16 + 1, 33, 14, 14, c)
    return im


def sheet_pairs(half):
    im = Img(256, 256)
    for a in range(16):
        for b in range(16):
            n = a * 16 + b
            x, y = (n % 16) * 16, (n // 16) * 16
            w = 8 if half else 16
            im.rect(x, y, w, 8, PALETTE16[a])
            im.rect(x, y + 8, w, 8, PALETTE16[b])
    return im


def sheet_pairs_v2(cell, cw, ch):
    """Pairs a*16+b, cell px per glyph, content cw wide x ch tall (top half colour a, bottom half colour b)."""
    im = Img(cell * 16, cell * 16)
    for a in range(16):
        for b in range(16):
            n = a * 16 + b
            x, y = (n % 16) * cell, (n // 16) * cell
            im.rect(x, y, cw, ch // 2, PALETTE16[a])
            im.rect(x, y + ch // 2, cw, ch - ch // 2, PALETTE16[b])
    return im


GRAY4 = [(20, 20, 22), (95, 95, 100), (170, 170, 172), (240, 240, 240)]


def sheet_quads(cell, q):
    """2x2 pixels per glyph with 4 greys: index tl*64+tr*16+bl*4+br; each pixel q x q (content 2q x 2q)."""
    im = Img(cell * 16, cell * 16)
    for n in range(256):
        tl, tr, bl, br = (n >> 6) & 3, (n >> 4) & 3, (n >> 2) & 3, n & 3
        x, y = (n % 16) * cell, (n // 16) * cell
        im.rect(x, y, q, q, GRAY4[tl]); im.rect(x + q, y, q, q, GRAY4[tr])
        im.rect(x, y + q, q, q, GRAY4[bl]); im.rect(x + q, y + q, q, q, GRAY4[br])
    return im


def palette256():
    """6x6x6 colour cube (216) + 40 greys = 256 colours."""
    lv = [0, 51, 102, 153, 204, 255]
    pal = [(r, g, b) for r in lv for g in lv for b in lv]
    pal += [(round(8 + i * 6.2),) * 3 for i in range(40)]
    return pal


def sheet_single(pal, cw=10, ch=10):
    """One pixel per glyph: cell i = a cw x ch solid square of pal[i] (content fits the 10-texel line pitch)."""
    im = Img(256, 256)
    for i, c in enumerate(pal):
        im.rect((i % 16) * 16, (i // 16) * 16, cw, ch, c)
    return im


PAL16_SPEC = [(16, 16, 18), (64, 64, 68), (128, 128, 128), (192, 192, 192), (245, 245, 245), (34, 80, 30), (80, 150, 50),
              (150, 210, 90), (30, 50, 150), (120, 170, 250), (110, 75, 45), (215, 195, 140), (120, 50, 160), (190, 40, 40),
              (230, 130, 40), (240, 220, 60)]


def sheet_f5(pal):
    """Fine tier: 1 glyph = 1 pixel, ink 9x10 at the cell's top-left (advance 10 = pitch 10)."""
    im = Img(256, 256)
    for i, c in enumerate(pal):
        im.rect((i % 16) * 16, (i // 16) * 16, 9, 10, c)
    return im


def sheet_f6():
    """Simple tier: glyph = top*16 + bottom, ink 4x10 (two 4x5 pixels), advance 5."""
    im = Img(256, 256)
    for a in range(16):
        for b in range(16):
            n = a * 16 + b
            x, y = (n % 16) * 16, (n // 16) * 16
            im.rect(x, y, 4, 5, PAL16_SPEC[a]); im.rect(x, y + 5, 4, 5, PAL16_SPEC[b])
    return im


def window(tint):
    """4:3 viewfinder window (transparent centre, brackets, centre mark, optional tint); masks are separate images."""
    w, h = 160, 120
    im = Img(w, h)
    if tint:
        im.rect(0, 0, w, h, tint)
    white = (235, 235, 235, 235)
    m, L = 10, 14
    for (cx, cy, sx, sy) in ((m, m, 1, 1), (w - 1 - m, m, -1, 1), (m, h - 1 - m, 1, -1), (w - 1 - m, h - 1 - m, -1, -1)):
        for i in range(L):
            im.put(cx + sx * i, cy, white); im.put(cx, cy + sy * i, white)
    for i in range(-5, 6):
        if abs(i) > 1:
            im.put(w // 2 + i, h // 2, white); im.put(w // 2, h // 2 + i, white)
    return im


def viewfinder(tint):
    w, h = 256, 144
    im = Img(w, h)
    for y in range(h):
        for x in range(w):
            # vignette: dark towards the edges, a rounded-rectangle window in the middle
            dx = max(0, abs(x - w / 2 + 0.5) - (w / 2 - 22)) / 22
            dy = max(0, abs(y - h / 2 + 0.5) - (h / 2 - 16)) / 16
            d = min(1.0, (dx * dx + dy * dy) ** 0.5)
            a = int(235 * d ** 1.6)
            base = (0, 0, 0, a)
            if tint and a < 200:
                r, g, b, ta = tint
                base = (r, g, b, max(a, ta))
            im.put(x, y, base)
    white = (235, 235, 235, 230)
    m, L = 26, 14  # corner brackets
    for (cx, cy, sx, sy) in ((m, m - 10, 1, 1), (w - 1 - m, m - 10, -1, 1), (m, h - 1 - m + 10, 1, -1), (w - 1 - m, h - 1 - m + 10, -1, -1)):
        for i in range(L):
            im.put(cx + sx * i, cy, white)
            im.put(cx, cy + sy * i, white)
    for i in range(-5, 6):  # centre cross + a focus square
        if abs(i) > 1:
            im.put(w // 2 + i, h // 2, white)
            im.put(w // 2, h // 2 + i, white)
    for i in range(-18, 19):
        for (x, y) in ((w // 2 + i, h // 2 - 14), (w // 2 + i, h // 2 + 14)):
            if abs(i) > 12:
                im.put(x, y, white)
    for j in range(-14, 15):
        for (x, y) in ((w // 2 - 18, h // 2 + j), (w // 2 + 18, h // 2 + j)):
            if abs(j) > 8:
                im.put(x, y, white)
    return im


def heat_texture():
    im = Img(16, 16)
    for y in range(16):
        for x in range(16):
            d = ((x - 7.5) ** 2 + (y - 7.5) ** 2) ** 0.5 / 8
            if d < 1:
                im.put(x, y, (255, 255, 255, int(255 * (1 - d) ** 1.2)))
    return im


HUD = {
    "namespace": "hud",
    "root_panel": {
        "modifications": [
            {"array_name": "controls", "operation": "insert_back",
             "value": [{"filmcam_vf_normal@hud.filmcam_vf_normal": {}}, {"filmcam_vf_nv@hud.filmcam_vf_nv": {}},
                       {"filmcam_vf_ir@hud.filmcam_vf_ir": {}}]}
        ]
    },
}
for key, code in (("normal", "§f§c§1"), ("nv", "§f§c§2"), ("ir", "§f§c§3")):
    HUD[f"filmcam_vf_{key}"] = {
        "type": "image",
        "texture": f"textures/ui/filmcam/vf_{key}",
        "size": ["100%", "100%"],
        "layer": 1,
        "keep_ratio": False,
        "bindings": [
            {"binding_name": "#hud_title_text_string"},
            {"binding_type": "view", "source_property_name": f"(#hud_title_text_string = '{code}')",
             "target_property_name": "#visible"},
        ],
    }

def photo_panel(marker, scale):
    return {
        "type": "panel", "size": ["100%", "100%"], "layer": 30,
        "controls": [
            {"bg": {"type": "image", "texture": "textures/ui/filmcam/photo_bg", "size": ["100%", "100%"]}},
            {"pic": {"type": "label", "text": "#hud_title_text_string", "font_scale_factor": scale, "shadow": False,
                     "size": ["default", "default"], "max_size": ["100%", "100%"], "anchor_from": "center", "anchor_to": "center",
                     "color": [1, 1, 1], "bindings": [{"binding_name": "#hud_title_text_string"}]}},
        ],
        "bindings": [
            {"binding_name": "#hud_title_text_string"},
            {"binding_type": "view", "source_property_name": f"(('%.4s' * #hud_title_text_string) = '{marker}')",
             "target_property_name": "#visible"},
        ],
    }


def vf43(key, code):
    return {
        "type": "stack_panel", "orientation": "horizontal", "size": ["100%", "100%"], "layer": 1,
        "controls": [
            {"m1": {"type": "image", "texture": "textures/ui/filmcam/mask", "size": ["fill", "100%"], "keep_ratio": False}},
            {"win": {"type": "image", "texture": f"textures/ui/filmcam/win_{key}", "size": ["133.33%y", "100%"], "keep_ratio": False}},
            {"m2": {"type": "image", "texture": "textures/ui/filmcam/mask", "size": ["fill", "100%"], "keep_ratio": False}},
        ],
        "bindings": [{"binding_name": "#hud_title_text_string"},
                     {"binding_type": "view", "source_property_name": f"(#hud_title_text_string = '{code}')", "target_property_name": "#visible"}],
    }


HUD["root_panel"]["modifications"][0]["value"] += [{"filmcam_vf43_normal@hud.filmcam_vf43_normal": {}}, {"filmcam_vf43_nv@hud.filmcam_vf43_nv": {}}, {"filmcam_vf43_ir@hud.filmcam_vf43_ir": {}}]
HUD["filmcam_vf43_normal"] = vf43("normal", "§f§c§4")
HUD["filmcam_vf43_nv"] = vf43("nv", "§f§c§5")
HUD["filmcam_vf43_ir"] = vf43("ir", "§f§c§6")
_codes = ["§f§c§1", "§f§c§2", "§f§c§3", "§f§c§4", "§f§c§5", "§f§c§6"]
HUD["title_background"] = {"bindings": [{"binding_name": "#hud_title_text_string"},
    {"binding_type": "view", "source_property_name": "(not (" + " or ".join(f"(#hud_title_text_string = '{c}')" for c in _codes) + "))",
     "target_property_name": "#visible"}]}
HUD["root_panel"]["modifications"][0]["value"] += [{"filmcam_photo_q@hud.filmcam_photo_q": {}}, {"filmcam_photo_h@hud.filmcam_photo_h": {}}]
HUD["filmcam_photo_q"] = photo_panel("§p§q", 0.25)
HUD["filmcam_photo_h"] = photo_panel("§p§h", 0.5)

def pic_label(cond, scale):
    return {"type": "label", "text": "#form_text", "font_scale_factor": scale, "shadow": False, "size": ["100%", "default"],
            "offset": [2, 2], "color": [1, 1, 1],
            "bindings": [{"binding_name": "#form_text"}, {"binding_name": "#title_text"},
                         {"binding_type": "view", "source_property_name": cond, "target_property_name": "#visible"}]}


C1 = "(('%.6s' * #title_text) = '§f§c§p')"
C2 = "((('%.4s' * #title_text) = '§f§c') and not (('%.6s' * #title_text) = '§f§c§p'))"
C3 = "(('%.6s' * #form_text) = '§f§c§p')"
SERVER_FORM2 = {
    "namespace": "server_form",
    "long_form_scrolling_content": {"modifications": [{"array_name": "controls", "operation": "insert_front",
        "value": [{"filmcam_pic1@server_form.filmcam_pic1": {}}, {"filmcam_pic2@server_form.filmcam_pic2": {}}, {"filmcam_pic3@server_form.filmcam_pic3": {}}]}]},
    "filmcam_pic1": pic_label(C1, 0.24),
    "filmcam_pic2": pic_label(C2, 0.18),
    "filmcam_pic3": pic_label(C3, 0.30),
    "main_label": {"bindings": [{"binding_name": "#form_text"}, {"binding_name": "#title_text"},
        {"binding_type": "view", "source_property_name": f"(not ({C1} or {C2} or {C3}))", "target_property_name": "#visible"}]},
}
SERVER_FORM = {
    "namespace": "server_form",
    "long_form_scrolling_content": {"modifications": [{"array_name": "controls", "operation": "insert_front",
                                                         "value": [{"filmcam_photo@server_form.filmcam_photo_label": {}}]}]},
    "filmcam_photo_label": {
        "type": "label", "text": "#form_text", "font_scale_factor": 0.25, "shadow": False, "size": ["100%", "default"],
        "offset": [2, 2], "color": [1, 1, 1],
        "bindings": [{"binding_name": "#form_text"}, {"binding_name": "#title_text"},
                     {"binding_type": "view", "source_property_name": "(('%.4s' * #title_text) = '§p§q')", "target_property_name": "#visible"}],
    },
    "main_label": {
        "bindings": [{"binding_name": "#form_text"}, {"binding_name": "#title_text"},
                     {"binding_type": "view", "source_property_name": "(not (('%.4s' * #title_text) = '§p§q'))", "target_property_name": "#visible"}],
    },
}


PARTICLE = {
    "format_version": "1.10.0",
    "particle_effect": {
        "description": {"identifier": "filmcam:heat",
                        "basic_render_parameters": {"material": "particles_add", "texture": "textures/particle/filmcam/heat"}},
        "components": {
            "minecraft:emitter_rate_instant": {"num_particles": 1},
            "minecraft:emitter_lifetime_once": {"active_time": 0},
            "minecraft:emitter_shape_point": {},
            "minecraft:particle_lifetime_expression": {"max_lifetime": 0.3},
            "minecraft:particle_appearance_billboard": {
                "size": ["variable.size ?? 0.35", "variable.size ?? 0.35"], "facing_camera_mode": "rotate_xyz",
                "uv": {"texture_width": 16, "texture_height": 16, "uv": [0, 0], "uv_size": [16, 16]}},
            "minecraft:particle_appearance_tinting": {"color": ["variable.color.r", "variable.color.g", "variable.color.b", 1.0]},
        },
    },
}


def main():
    sheet_e2().png(OUT / "font" / "glyph_E2.png")
    sheet_pairs(True).png(OUT / "font" / "glyph_E3.png")
    sheet_pairs(False).png(OUT / "font" / "glyph_E4.png")
    sheet_pairs_v2(16, 16, 10).png(OUT / "font" / "glyph_E5.png")    # 256 sheet, content 16x10 (line pitch)
    sheet_pairs_v2(32, 32, 20).png(OUT / "font" / "glyph_E6.png")    # 512 sheet, content 32x20
    sheet_pairs_v2(64, 20, 40).png(OUT / "font" / "glyph_E7.png")    # 1024 sheet, square pixels 20x20, 2 per glyph
    sheet_quads(64, 20).png(OUT / "font" / "glyph_E8.png")           # 1024 sheet, 2x2 pixels, 4 greys
    sheet_single(palette256()).png(OUT / "font" / "glyph_E9.png")    # 1 pixel per glyph, 256 colours, 10x10
    sheet_f5(palette256()).png(OUT / "font" / "glyph_F5.png")          # fine tier (spec §9): ink 9x10
    sheet_f6().png(OUT / "font" / "glyph_F6.png")                      # simple tier: two 4x5 pixels per glyph
    (HERE / ".build" / "pal16spec.json").write_text(json.dumps(PAL16_SPEC))
    for key, tint in (("normal", None), ("nv", (40, 255, 90, 50)), ("ir", (10, 20, 110, 110))):
        window(tint).png(OUT / f"textures/ui/filmcam/win_{key}.png")
    mask = Img(4, 4); mask.rect(0, 0, 4, 4, (0, 0, 0, 217)); mask.png(OUT / "textures/ui/filmcam/mask.png")
    (HERE / ".build" / "palette256.json").write_text(json.dumps(palette256()))
    bg = Img(4, 4)
    bg.rect(0, 0, 4, 4, (12, 12, 14, 235))
    bg.png(OUT / "textures/ui/filmcam/photo_bg.png")
    (OUT / "ui" / "server_form.json").write_text(json.dumps(SERVER_FORM2, indent=2, ensure_ascii=False))
    viewfinder(None).png(OUT / "textures/ui/filmcam/vf_normal.png")
    viewfinder((40, 255, 90, 60)).png(OUT / "textures/ui/filmcam/vf_nv.png")
    viewfinder((10, 20, 90, 120)).png(OUT / "textures/ui/filmcam/vf_ir.png")
    heat_texture().png(OUT / "textures/particle/filmcam/heat.png")
    (OUT / "ui").mkdir(parents=True, exist_ok=True)
    (OUT / "ui" / "hud_screen.json").write_text(json.dumps(HUD, indent=2, ensure_ascii=False))
    (OUT / "particles").mkdir(parents=True, exist_ok=True)
    (OUT / "particles" / "filmcam_heat.json").write_text(json.dumps(PARTICLE, indent=2))
    (HERE / ".build" / "palette16.json").write_text(json.dumps(PALETTE16))
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
