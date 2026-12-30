"""Viewfinder overlay textures (spec §2 "Overlay"; F4; the stage-0 spike's window()/vf43(), improved).

    textures/ui/filmcam/vf_mask.png     85 % black (alpha 217), the side fills of the 4:3 window
    textures/ui/filmcam/vf_plain.png    the 4:3 window of each live mode: transparent (plain), a green tint (night) or
    textures/ui/filmcam/vf_night.png    a blue tint (thermal); corner brackets, a centre cross, a focus box, and a
    textures/ui/filmcam/vf_thermal.png  rounded vignette that reaches the mask's 85 % black at the window's edge

ui/hud_screen.json (tools/assets/ui.py) lays them out as a horizontal stack [mask fill | window 133.33%y x 100% |
mask fill], one stack per mode, keep_ratio false everywhere (F4: otherwise the 20:9 edges stay uncovered).

Size: 289x217 texels (4:3 within 0.2 %; odd, so the centre cross sits on one texel). On a 1080-px phone at GUI scale 5
(F10) the window is 216 GUI px tall, so one texel is about one GUI px and the 1-texel lines look like vanilla UI lines.
Changes from the spike: the tint fades out under the vignette instead of glowing at the edge (stage-0 frame
docs/stage0/02: the green ring), the window's rounded edge meets the side masks with exactly their colour, a soft
shadow keeps the white marks readable on snow and sky, and the window art carries no mask of its own (the side
fills are a separate texture, so the overlay covers any screen aspect).
"""
import math
from pathlib import Path

from png import Img

W, H = 289, 217
ASPECT = (4, 3)
# JSON UI size of the window: CAPTURE_ASPECT x the screen height (spec §2: ['133.33%y', '100%']).
WINDOW_SIZE = [f"{100 * ASPECT[0] / ASPECT[1]:.2f}%y", "100%"]

MASK_ALPHA = 217  # 85 % of 255
MASK = (0, 0, 0, MASK_ALPHA)
MODES = ("plain", "night", "thermal")
# (r, g, b, a) washed over the window; the stage-0 values seen on retail (docs/stage0/02, 03).
TINT = {"plain": None, "night": (40, 255, 90, 60), "thermal": (10, 20, 90, 120)}

TEXTURES = {
    "mask": "textures/ui/filmcam/vf_mask",
    "plain": "textures/ui/filmcam/vf_plain",
    "night": "textures/ui/filmcam/vf_night",
    "thermal": "textures/ui/filmcam/vf_thermal",
}

INK = (238, 238, 238, 230)
SHADOW = (0, 0, 0, 96)
CORNER_RADIUS = 18  # the window's rounded corners
FALLOFF = 12  # vignette width inside the edge
BRACKET_MARGIN, BRACKET_ARM = 12, 24
FOCUS_HALF, FOCUS_ARM = (24, 18), 6
CROSS_GAP, CROSS_ARM = 3, 8  # centre cross: texels 3..8 from the centre on each side


def _rounded_rect_sd(px, py, cx, cy, hx, hy, r):
    """Signed distance from (px, py) to a rounded rectangle (negative inside)."""
    qx = abs(px - cx) - (hx - r)
    qy = abs(py - cy) - (hy - r)
    outside = math.hypot(max(qx, 0.0), max(qy, 0.0))
    inside = min(max(qx, qy), 0.0)
    return outside + inside - r


def _base(tint):
    """Tint + vignette: at the edge exactly MASK, inside the tint (or transparent)."""
    im = Img(W, H)
    cx, cy = W / 2, H / 2
    for y in range(H):
        for x in range(W):
            sd = _rounded_rect_sd(x + 0.5, y + 0.5, cx, cy, W / 2, H / 2, CORNER_RADIUS)
            t = min(1.0, max(0.0, (sd + FALLOFF) / FALLOFF))
            s = t * t * (3 - 2 * t)
            ab = MASK_ALPHA / 255 * s
            ta = (tint[3] / 255 * (1 - s)) if tint else 0.0
            oa = ab + ta * (1 - ab)
            if oa <= 0:
                continue
            k = ta * (1 - ab) / oa
            rgb = (round(tint[0] * k), round(tint[1] * k), round(tint[2] * k)) if tint else (0, 0, 0)
            im.put(x, y, rgb + (round(oa * 255),))
    return im


def _marks():
    """The texels of the corner brackets, the focus box and the centre cross."""
    pts = set()
    cx, cy = W // 2, H // 2

    def bracket(x, y, sx, sy, arm):
        for i in range(arm):
            pts.add((x + sx * i, y))
            pts.add((x, y + sy * i))

    m = BRACKET_MARGIN
    for x, y, sx, sy in ((m, m, 1, 1), (W - 1 - m, m, -1, 1), (m, H - 1 - m, 1, -1), (W - 1 - m, H - 1 - m, -1, -1)):
        bracket(x, y, sx, sy, BRACKET_ARM)
    fx, fy = FOCUS_HALF
    for x, y, sx, sy in ((cx - fx, cy - fy, 1, 1), (cx + fx, cy - fy, -1, 1), (cx - fx, cy + fy, 1, -1), (cx + fx, cy + fy, -1, -1)):
        bracket(x, y, sx, sy, FOCUS_ARM)
    for i in range(CROSS_GAP, CROSS_ARM + 1):
        pts.update({(cx + i, cy), (cx - i, cy), (cx, cy + i), (cx, cy - i)})
    return pts


def window(mode):
    im = _base(TINT[mode])
    pts = _marks()
    for x, y in sorted(pts):
        if (x + 1, y + 1) not in pts:
            im.blend(x + 1, y + 1, SHADOW)
    for x, y in sorted(pts):
        im.blend(x, y, INK)
    return im


def mask():
    return Img(4, 4, MASK)


def build(rp):
    rp = Path(rp)
    mask().png(rp / (TEXTURES["mask"] + ".png"))
    for mode in MODES:
        window(mode).png(rp / (TEXTURES[mode] + ".png"))
