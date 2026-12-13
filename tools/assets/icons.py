"""Item icons, block textures and the two texture atlases of Film Camera, plus the owner's contact sheet
(tools/make-assets.py, hook "icons"; pure Python, deterministic).

    icons.build(rp)            # 12 item icons, 9 block textures, textures/item_texture.json, terrain_texture.json
    icons.contact_sheet(path)  # docs/p2/looks.png: every icon at 1x/2x/8x, the block textures, frame states, table faces

Every texture is a 16x16 RGBA sprite drawn as an ASCII grid with a legend (one function per asset, '.' = transparent).
The look (P2 design round, 2026-12-12: the "readable" set with the judge's fixes): light from the top left, a 1 px
dark outline in a deep shade of the object itself, 3-4 fill tones, the shared palettes P / WOOD / FRAME.

Contract (spec §1, §10; the BP items and blocks name these keys):
  item atlas    filmcam_<name>  -> textures/items/filmcam/<name>.png        (ITEM_NAMES)
  terrain atlas filmcam_dt_*    -> textures/blocks/filmcam/darkroom_table_<face>.png,
                filmcam_pf_*    -> textures/blocks/filmcam/photo_frame_<part>.png   (TERRAIN)
Block textures are opaque (binary alpha); item icons use partial alpha only for the developers' glass (>= 128, so an
alpha-tested hand render never holes the bottle). The photo-frame model (geometry.filmcam.photo_frame) shows pixels
1..14 of the front texture: every photo_frame_<pic>.png draws the SAME wooden ring there (pixels outside 3..12) and
differs only in the 10x10 inside.

Process colours (snapshots, frame pictures) are exact entries of tools/data/palettes_v1.json — GREY32, COLOR128,
NIGHT32, IRONBOW32 — read from its sections by index, so a picture always uses its process's palette (spec §9).
"""
import json
from pathlib import Path

from png import Img, write_json

DATA = Path(__file__).resolve().parent.parent / "data" / "palettes_v1.json"
NS = "filmcam"


# -- process palettes (tools/data/palettes_v1.json) ------------------------------------------------------------
def _palette_sections():
    doc = json.loads(DATA.read_text(encoding="utf-8"))
    display = [tuple(c) for c in doc["DISPLAY256"]]
    return {name: display[start:start + count] for name, (start, count) in doc["sections"].items()}


_SECTIONS = _palette_sections()
GREY32 = _SECTIONS["GREY32"]
NIGHT32 = _SECTIONS["NIGHT32"]
IRONBOW32 = _SECTIONS["IRONBOW32"]
COLOR128 = _SECTIONS["COLOR128"]
# the COLOR128 entries the pictures use (index in the COLOR128 section)
C128 = {name: COLOR128[i] for name, i in {
    "sky": 102, "sky_lo": 115, "sun": 123, "sun_hi": 125, "grass_hi": 103, "grass": 73, "grass_lo": 54,
    "leaf": 29, "leaf_hi": 46, "trunk": 33, "poppy": 40,
}.items()}

# -- shared palette (outlines, wood, the safelight red, paper) ----------------------------------------------------
P = {
    "ink": (22, 18, 20),          # item outline: the strongest edge on the slot grey #8B8B8B
    "frame_hi": (150, 98, 54),    # photo-frame walnut
    "frame": (112, 70, 38),
    "frame_lo": (78, 48, 26),
    "frame_dk": (46, 28, 16),
    "red_dk": (120, 18, 16),
    "red": (196, 36, 30),
    "red_hi": (240, 92, 70),
    "red_core": (255, 168, 140),
    "white": (250, 250, 246),
    "paper_lo": (212, 208, 198),
    "enamel": (238, 238, 234),    # the white enamel trays on the table top
    "amber": (176, 112, 40),      # developer liquid in the trays (table top and the table icon)
    "amber_lo": (140, 86, 30),    # ... in the shadow of the tray rim
}
WOOD = {"1": (172, 124, 74), "2": (142, 100, 58), "3": (112, 76, 42), "4": (84, 56, 30), "5": (58, 38, 20)}
FRAME = {"E": P["frame_dk"], "H": P["frame_hi"], "F": P["frame"], "f": P["frame_lo"], "W": P["white"],
         "w": P["paper_lo"]}

# One scene "developed" four ways: the same legend keys in every process (s/S sky, u/U sun or moon, h/H/g ground,
# t/T leaves, b trunk, f/F accents: poppies, stars, the warm figure).
SCENE = {
    "bw": {"s": GREY32[21], "S": GREY32[18], "u": GREY32[31], "U": GREY32[29], "h": GREY32[9], "H": GREY32[13],
           "g": GREY32[5], "t": GREY32[1], "T": GREY32[4], "b": GREY32[2], "f": GREY32[17], "F": GREY32[29]},
    "color": {"s": C128["sky"], "S": C128["sky_lo"], "u": C128["sun"], "U": C128["sun_hi"], "h": C128["grass"],
              "H": C128["grass_hi"], "g": C128["grass_lo"], "t": C128["leaf"], "T": C128["leaf_hi"],
              "b": C128["trunk"], "f": C128["poppy"], "F": C128["sun"]},
    "night": {"s": NIGHT32[2], "S": NIGHT32[5], "u": NIGHT32[31], "U": NIGHT32[29], "h": NIGHT32[20],
              "H": NIGHT32[24], "g": NIGHT32[16], "t": NIGHT32[9], "T": NIGHT32[13], "b": NIGHT32[8],
              "f": NIGHT32[26], "F": NIGHT32[27]},
    "ir": {"s": IRONBOW32[2], "S": IRONBOW32[4], "h": IRONBOW32[7], "H": IRONBOW32[9], "g": IRONBOW32[5],
           "f": IRONBOW32[17], "F": IRONBOW32[24], "u": IRONBOW32[29], "U": IRONBOW32[31],
           "t": IRONBOW32[3], "T": IRONBOW32[5], "b": IRONBOW32[4]},
}


# -- sprite helpers -----------------------------------------------------------------------------------------------
def grid(rows, legend):
    """16 strings of 16 characters -> a 16x16 Img; '.' stays transparent, every other character is a legend key."""
    assert len(rows) == 16 and all(len(r) == 16 for r in rows), rows
    img = Img(16, 16)
    return paste(img, rows, legend, 0, 0)


def paste(img, rows, legend, x0, y0):
    """Draw a small ASCII patch with its top left at (x0, y0); '.' keeps what is below."""
    for j, row in enumerate(rows):
        for i, ch in enumerate(row):
            if ch != ".":
                img.put(x0 + i, y0 + j, legend[ch])
    return img


# == ITEMS ========================================================================================================
def camera():
    """Front view: black leather body, bright silver top plate + prism hump, a big ringed lens, red shutter."""
    L = {"K": P["ink"], "H": (232, 234, 238), "S": (182, 186, 194), "s": (124, 128, 138),
         "L": (58, 54, 62), "l": (72, 68, 78), "r": (226, 44, 36), "q": (150, 22, 20),
         "R": (214, 218, 226), "e": (132, 136, 146), "G": (26, 44, 92), "g": (60, 104, 178),
         "W": (240, 248, 255), "w": (36, 52, 80)}
    return grid([
        "................",
        "................",
        "..KK..KKKK..KK..",
        ".KSsKKHHHHKKrqK.",
        ".KKKKSSwwSSKKKK.",
        "KHHHHHHHHHHHHHHK",
        "KSwwSSKKKKSSSrSK",
        "KLlLLKRRRRKLlLLK",
        "KLLLKRRWgRRKLLlK",   # the glint arc of the lens: W (7,8), g (8,8), g (6,9)
        "KlLLKRgGGGeKlLLK",
        "KLLlKeGGGGeKLLLK",
        "KLlLKeeGGeeKLlLK",   # (8,11) dark glass, not a second glint (no "blue cross" at 8x)
        "KlLLLKeeeeKLLLlK",
        "KLLLlLKKKKLlLLLK",
        ".KKKKKKKKKKKKKK.",
        "................",
    ], L)


def film():
    """Fresh roll: an UPRIGHT bright-yellow 35 mm canister, black caps, the film leader sticking out right ("P")."""
    L = {"K": (28, 22, 18), "k": (60, 60, 66), "c": (150, 152, 160), "C": (74, 74, 82), "d": (46, 46, 52),
         "y": (255, 238, 120), "Y": (246, 202, 40), "O": (204, 140, 18), "B": (36, 28, 24),
         "F": (122, 78, 42), "h": (156, 104, 58), "f": (58, 36, 22), "o": (240, 214, 160), "N": (18, 14, 12)}
    return grid([
        "....KK..........",
        "...KkkK.........",
        ".KKKKKKKK.......",
        ".KcCCCCdK.......",
        ".KdddddKK.......",
        ".KyYYYOOKKKKKKK.",
        ".KyYYYOONofofoK.",
        ".KyYYYOONhhhhhK.",
        ".KyYYYOONFFFFFK.",
        ".KBBBBBBNFFFFFK.",
        ".KyYYYOONofofoK.",
        ".KyYYYOOKKKKKKK.",
        ".KcCCCCdK.......",
        ".KdddddKK.......",
        ".KKKKKKKK.......",
        "................",
    ], L)


def exposed_film():
    """Finished roll: the canister LYING DOWN with a RED label; a strip of orange negatives hangs from it ("T")."""
    L = {"K": (30, 16, 14), "k": (60, 60, 66), "c": (150, 152, 160), "C": (74, 74, 82), "d": (46, 46, 52),
         "p": (246, 116, 96), "R": (204, 40, 34), "q": (132, 20, 18), "S": (16, 10, 8),
         "A": (236, 146, 58), "N": (176, 92, 32), "n": (252, 206, 140), "E": (44, 28, 20), "o": (255, 236, 196)}
    return grid([
        "................",
        ".KKKKKKKKKKKKKK.",
        ".KccppppppppccK.",
        "kKCCRRRRRRRRCCK.",
        "kKCCRRRRRRRRCCK.",
        ".KddqqqqqqqqddK.",
        ".KKKSSSSSSSSKKK.",
        "...KoEEEEEEoK...",
        "...KEAAAAAAEK...",
        "...KoAAnAAAoK...",
        "...KENNNNNNEK...",
        "...KoEEEEEEoK...",
        "...KEAAAAnAEK...",
        "...KoAAAAAAoK...",
        "...KENNNNNNEK...",
        "...KKKKKKKKKK...",
    ], L)


# the snapshot picture (10 x 8, at (3, 3) of the print): sky, the sun or moon, a tree on a hill
SCENE_DAY = [
    "ssssssssss",
    "ssssssuUss",
    "sTTsssuuss",
    "TtTTssssss",
    "TtTtSSSSSS",
    "HbHHHHSShh",
    "hbhhHHHhhh",
    "hhhghhhhgg",
]


def _snapshot(proc, scene_rows):
    """A photo print: white border (wider at the bottom, polaroid style), a 10x8 picture in the process colours."""
    L = {"K": (54, 50, 48), "W": P["white"], "w": P["paper_lo"]}
    img = grid([
        "................",
        ".KKKKKKKKKKKKKK.",
        ".KWWWWWWWWWWWWK.",
        ".KW..........wK.",
        ".KW..........wK.",
        ".KW..........wK.",
        ".KW..........wK.",
        ".KW..........wK.",
        ".KW..........wK.",
        ".KW..........wK.",
        ".KW..........wK.",
        ".KWWWWWWWWWWWwK.",
        ".KWWWWWWWWWWWwK.",
        ".KwwwwwwwwwwwwK.",
        ".KKKKKKKKKKKKKK.",
        "................",
    ], L)
    return paste(img, scene_rows, SCENE[proc], 3, 3)


def snapshot_bw():
    return _snapshot("bw", SCENE_DAY)


def snapshot_color():
    rows = list(SCENE_DAY)
    rows[6] = "hbhfHHHhfh"  # poppies: a red accent only the colour print has
    return _snapshot("color", rows)


def snapshot_night():
    return _snapshot("night", [
        "sssFssssss",
        "Fsssssuuss",
        "sTTsssuUsF",
        "TTtTssssss",
        "TtTtSSSSSS",
        "HbHHHHSShh",
        "hbhhHHHhhh",
        "hhhghhhhgg",
    ])


def snapshot_ir():
    """Ironbow: a cold violet sky, sun-warmed ground, a hot humanoid with a red halo."""
    return _snapshot("ir", [
        "ssssffssss",
        "sssfFFfsss",
        "sssfuUfsss",
        "ssfFFFFfss",
        "SSFFuuFFSS",
        "hhFfuufFhh",
        "hhhfFFfhhh",
        "gggFggFggg",
    ])


def night_developer():
    """A SQUARE chemical bottle, black screw cap, glowing NIGHT32 green liquid, a navy label: thin moon + a star."""
    L = {"K": (16, 30, 20), "c": (70, 70, 76), "C": (36, 36, 40), "g": (210, 236, 236, 140),
         "G": (255, 255, 255, 200), "1": NIGHT32[30], "2": NIGHT32[25], "3": NIGHT32[20], "4": NIGHT32[14],
         "n": (28, 36, 84), "m": (250, 246, 200)}
    return grid([
        "................",
        ".....KKKKKK.....",
        ".....KcCCCK.....",
        ".....KKKKKK.....",
        "......KggK......",
        "....KKKggKKK....",
        "...KGggggggGK...",
        "...K11111112K...",
        "...K12222233K...",
        "...K12nmmn33K...",
        "...K12mnnm34K...",
        "...K12mnnn34K...",
        "...K12nmmn34K...",
        "...K22333444K...",
        "...KKKKKKKKKK...",
        "................",
    ], L)


def ir_developer():
    """A CONICAL flask (triangle silhouette), cork stopper, glowing IRONBOW32 orange liquid with a hot core."""
    L = {"K": (40, 12, 10), "c": (176, 128, 80), "C": (128, 88, 50), "g": (230, 236, 240, 140),
         "G": (255, 255, 255, 200), "1": IRONBOW32[30], "2": IRONBOW32[27], "3": IRONBOW32[23],
         "4": IRONBOW32[19], "5": IRONBOW32[15]}
    return grid([
        "................",
        "......KKKK......",
        "......KccK......",
        "......KCCK......",
        "......KggK......",
        "......KGgK......",
        ".....KGggK......",
        ".....KgggGK.....",
        "....KGgggggK....",
        "....K233333K....",
        "...K23122334K...",
        "...K23112344K...",
        "..K2331223445K..",
        "..K3334444455K..",
        "..KKKKKKKKKKKK..",
        "................",
    ], L)


def handbook():
    """A book: deep-blue cover with a silver camera pictogram (red shutter, dark lens), cream page block."""
    L = {"K": (14, 18, 34), "B": (40, 74, 140), "b": (28, 52, 104), "h": (70, 108, 182), "s": (20, 34, 70),
         "P": (238, 230, 204), "p": (196, 184, 150),
         "C": (214, 218, 226), "c": (150, 156, 168), "o": (22, 26, 40), "O": (60, 104, 178), "r": (226, 44, 36)}
    return grid([
        "................",
        "..KKKKKKKKKKK...",
        ".KshhhhhhhhhhK..",
        ".KsBBBBBBBBBBKK.",
        ".KsBBBBBBBBBBKPK",
        ".KsBBBCCBBBBBKPK",
        ".KsBBCCCCrCBBKPK",
        ".KsBBCcoOCcBBKPK",
        ".KsBBCcooCcBBKPK",
        ".KsBBccccccBBKPK",
        ".KsBBBBBBBBBBKPK",
        ".KsbbbbbbbbbbKPK",
        ".KsbbbbbbbbbbKpK",
        ".KKKKKKKKKKKKKpK",
        "..KPPPPPPPPPPPpK",
        "...KKKKKKKKKKKK.",
    ], L)


def darkroom_table():
    """Front-oblique bench: two trays on the top (amber developer, fixer), the red safelight in front, a drawer."""
    L = {"K": P["ink"], "t": (198, 152, 96), "W": (240, 240, 236), "w": (196, 196, 192), "D": P["amber"],
         "E": (78, 98, 122), "a": (188, 140, 86), "A": (156, 112, 66), "n": (62, 40, 22), "l": (140, 96, 56),
         "L": (112, 76, 42), "f": (74, 48, 26), "R": (218, 50, 40), "c": (255, 156, 124), "e": (166, 118, 70),
         "k": (222, 208, 172), "b": (140, 100, 60), "d": (100, 66, 36), "B": (80, 52, 28), "r": (178, 36, 30),
         "q": (236, 98, 74)}
    return grid([
        "....KKKKKKKKKKKK",
        "...KtWWWWtWWWWtK",
        "..KtWDDWtWEEWtbK",
        ".KtwwwwtwwwwtbbK",
        "KaaaaaaaaaaabbnK",
        "KAAAAAAAAAAAbndK",
        "KnnnnnnnnnnnnfdK",
        "KlfffffffflefrdK",
        "KlfRRRRRRflerqdK",
        "KlfRRccRRflerrdK",
        "KlfRRRRRRflerfdK",
        "KlfffffffflefddK",
        "KlllllllllleddBK",
        "KllllkklllledBK.",
        "KLLLLLLLLLLeBK..",
        "KKKKKKKKKKKKK...",
    ], L)


def photo_frame():
    """A walnut frame hung on a nail by a string, white mat, a colour photo inside (FRAME palette of the block)."""
    L = {"K": (30, 18, 10), "n": (150, 150, 158), "x": (90, 90, 96), "H": P["frame_hi"], "F": P["frame"],
         "f": P["frame_lo"], "W": P["white"], "w": P["paper_lo"]}
    img = grid([
        ".......nn.......",
        "......x..x......",
        ".....x....x.....",
        ".KKKKKKKKKKKKKK.",
        ".KHHHHHHHHHHHFK.",
        ".KHWWWWWWWWWWfK.",
        ".KHW........WfK.",
        ".KHW........WfK.",
        ".KHW........WfK.",
        ".KHW........WfK.",
        ".KHW........WfK.",
        ".KHW........WfK.",
        ".KHWWWWWWWWWWfK.",
        ".KFfffffffffffK.",
        ".KKKKKKKKKKKKKK.",
        "................",
    ], L)
    return paste(img, [
        "ssssssuU",
        "sTTsssuu",
        "TtTTssss",
        "TtTtSSSS",
        "HbHHHSSh",
        "hbhfHhfh",
    ], SCENE["color"], 4, 6)


# == BLOCKS (opaque) ==============================================================================================
def darkroom_table_side():
    """Bench side ("*"): thick tabletop edge, dark cabinet frame, a glowing red safelight pane, a drawer below."""
    L = dict(WOOD, r=P["red"], R=P["red_hi"], c=P["red_core"], q=P["red_dk"], k=(206, 196, 176))
    return grid([
        "1111111111111111",
        "2222122222212222",
        "5555555555555555",
        "4333333333333334",
        "4355555555555534",
        "435qqqqqqqqqq534",
        "435qrrrRRrrrq534",
        "435qrRRccRRrq534",
        "435qrRRccRRrq534",
        "435qrrrRRrrrq534",
        "435qqqqqqqqqq534",
        "4355555555555534",
        "4352222kk2222534",
        "4353333333333534",
        "4355555555555534",
        "4444444444444444",
    ], L)


def darkroom_table_top():
    """Bench top ("up"): three white enamel trays — amber developer with a half-developed print (the rim's shadow
    on the top and left of the liquid), stop bath, fixer — and a print drying on the wood."""
    L = dict(WOOD, W=P["enamel"], w=(176, 176, 174), D=P["amber"], a=P["amber_lo"], p=(248, 248, 244),
             g=(150, 150, 150), Y=(150, 132, 52), y=(184, 166, 78), E=(70, 86, 104), e=(98, 116, 136),
             m=(212, 190, 120), s=C128["sky"], u=C128["sun"], h=C128["grass"])
    return grid([
        "2222222222222222",
        "2WWWWWWW2WWWWWW2",
        "2Waaaaaw2WYYYYw2",
        "3WapppDw3WYYYYw3",
        "3WaggpDw3WYyYYw3",
        "2WagmpDw2WYYYyw2",
        "2WaDDDDw2WYYYYw2",
        "2wwwwwww2wwwwww2",
        "4444444444444444",
        "2WWWWWWWWW2WWWw2",
        "2WEEEEEEEw2Wsuw2",
        "3WEEeEEEEw3Wssw3",
        "3WEEEEEeEw3Whhw3",
        "2WEEEEEEEw2wwww2",
        "2wwwwwwwww222222",
        "4444444444444444",
    ], L)


def darkroom_table_bottom():
    """Plain dark planks ("down"): four boards with staggered knots, in the tone of the cabinet."""
    return grid([
        "3333333333333333",
        "3332333333334333",
        "3333333343333333",
        "5555555555555555",
        "3333334333333333",
        "3433333333332333",
        "3333333335333333",
        "5555555555555555",
        "3333333333333333",
        "3332333333343333",
        "3333334333333333",
        "5555555555555555",
        "3333333333333333",
        "3343333332333333",
        "3333333333333433",
        "5555555555555555",
    ], WOOD)


def photo_frame_border():
    """Walnut for the plate's back and edges ("*"): column 0 and rows 0/15 feed the edges (tone F), the back
    (pixels 1..14) shows vertical boards with four nails."""
    L = dict(FRAME, b=(96, 60, 32), B=(84, 52, 28), n=(150, 150, 158))
    return grid([
        "FFFFFFFFFFFFFFFF",
        "FbbbBbbbbBbbbBbF",
        "FbbbBbbbbBbbbBbF",
        "FbnbBbbbbBbbnBbF",
        "FbbbBbbbbBbbbBbF",
        "FbbbBbbbbBbbbBbF",
        "FbbbBbbbbBbbbBbF",
        "FbbbBbbbbBbbbBbF",
        "FbbbBbbbbBbbbBbF",
        "FbbbBbbbbBbbbBbF",
        "FbbbBbbbbBbbbBbF",
        "FbbbBbbbbBbbbBbF",
        "FbnbBbbbbBbbnBbF",
        "FbbbBbbbbBbbbBbF",
        "FbbbBbbbbBbbbBbF",
        "FFFFFFFFFFFFFFFF",
    ], L)


def _frame_front(inner_rows, legend):
    """The ring, identical in all five fronts: pixel 1 = dark edge, pixel 2 = bevelled walnut (lit top/left,
    shaded bottom/right); the 10x10 inside at 3..12."""
    img = grid([
        "FFFFFFFFFFFFFFFF",
        "FEEEEEEEEEEEEEEF",
        "FEHHHHHHHHHHHfEF",
        "FEH..........fEF",
        "FEH..........fEF",
        "FEH..........fEF",
        "FEH..........fEF",
        "FEH..........fEF",
        "FEH..........fEF",
        "FEH..........fEF",
        "FEH..........fEF",
        "FEH..........fEF",
        "FEH..........fEF",
        "FEffffffffffffEF",
        "FEEEEEEEEEEEEEEF",
        "FFFFFFFFFFFFFFFF",
    ], FRAME)
    return paste(img, inner_rows, legend, 3, 3)


def photo_frame_empty():
    """Empty mount: dark slate felt (inner shadow top/left) with four cream photo corners waiting for a print."""
    L = {"v": (62, 68, 86), "V": (44, 48, 62), "k": (232, 226, 210)}
    return _frame_front([
        "VVVVVVVVVV",
        "Vkkvvvvkkv",
        "Vkvvvvvvkv",
        "Vvvvvvvvvv",
        "Vvvvvvvvvv",
        "Vvvvvvvvvv",
        "Vvvvvvvvvv",
        "Vkvvvvvvkv",
        "Vkkvvvvkkv",
        "Vvvvvvvvvv",
    ], L)


# the frame picture (8 x 8 inside a 1 px white mat)
SCENE8_DAY = [
    "ssssssUu",
    "sTTsssuu",
    "TtTTssss",
    "TtTtSSSS",
    "HbHHHSSh",
    "hbhhHHhh",
    "hhhhhhhh",
    "hhghhhgg",
]


def _frame_pic(proc, scene8):
    rows = ["WWWWWWWWWW"] + ["W" + r + "W" for r in scene8] + ["WWWWWWWWWW"]
    return _frame_front(rows, dict(SCENE[proc], W=P["white"]))


def photo_frame_bw():
    return _frame_pic("bw", SCENE8_DAY)


def photo_frame_color():
    rows = list(SCENE8_DAY)
    rows[5] = "hbhfHHfh"
    return _frame_pic("color", rows)


def photo_frame_night():
    return _frame_pic("night", [
        "ssFsssss",
        "sTTssuus",
        "TTtTsuUs",
        "TtTtSSSS",
        "HbHHHSSh",
        "hbhhHHhh",
        "hhhhhhhh",
        "hhghhhgg",
    ])


def photo_frame_ir():
    return _frame_pic("ir", [
        "sssffsss",
        "ssfFFfss",
        "ssfuUfss",
        "sfFFFFfs",
        "SFFuuFFS",
        "hFfuufFh",
        "hhfFFfhh",
        "ggFggFgg",
    ])


# == the contract ==================================================================================================
ITEMS = {
    "camera": camera,
    "film": film,
    "exposed_film": exposed_film,
    "snapshot_bw": snapshot_bw,
    "snapshot_color": snapshot_color,
    "snapshot_night": snapshot_night,
    "snapshot_ir": snapshot_ir,
    "night_developer": night_developer,
    "ir_developer": ir_developer,
    "handbook": handbook,
    "darkroom_table": darkroom_table,
    "photo_frame": photo_frame,
}
ITEM_NAMES = list(ITEMS)
GLASS_ITEMS = ("night_developer", "ir_developer")  # the only icons with partial alpha (glass, >= 128)

BLOCKS = {
    "darkroom_table_side": darkroom_table_side,
    "darkroom_table_top": darkroom_table_top,
    "darkroom_table_bottom": darkroom_table_bottom,
    "photo_frame_border": photo_frame_border,
    "photo_frame_empty": photo_frame_empty,
    "photo_frame_bw": photo_frame_bw,
    "photo_frame_color": photo_frame_color,
    "photo_frame_night": photo_frame_night,
    "photo_frame_ir": photo_frame_ir,
}
# terrain atlas key -> file under textures/blocks/filmcam/ (filmcam:pic 0..4 = empty, bw, color, night, ir)
TERRAIN = {
    "filmcam_dt_side": "darkroom_table_side",
    "filmcam_dt_top": "darkroom_table_top",
    "filmcam_dt_bottom": "darkroom_table_bottom",
    "filmcam_pf_border": "photo_frame_border",
    "filmcam_pf_empty": "photo_frame_empty",
    "filmcam_pf_bw": "photo_frame_bw",
    "filmcam_pf_color": "photo_frame_color",
    "filmcam_pf_night": "photo_frame_night",
    "filmcam_pf_ir": "photo_frame_ir",
}
FRAME_FRONTS = ["photo_frame_empty", "photo_frame_bw", "photo_frame_color", "photo_frame_night", "photo_frame_ir"]
ITEM_DIR = f"textures/items/{NS}"
BLOCK_DIR = f"textures/blocks/{NS}"


def _in_ring(x, y):
    return not (3 <= x <= 12 and 3 <= y <= 12)


def render():
    """{name: Img} for every item and block texture, checked against the contract (raises on a violation)."""
    out = {}
    for name, fn in list(ITEMS.items()) + list(BLOCKS.items()):
        img = fn()
        assert (img.w, img.h) == (16, 16), name
        alphas = {px[3] for row in img.px for px in row}
        if name in BLOCKS:
            assert alphas == {255}, f"{name}: block textures are opaque"
        elif name in GLASS_ITEMS:
            assert all(a in (0, 255) or a >= 128 for a in alphas), f"{name}: glass alpha must stay >= 128"
        else:
            assert alphas <= {0, 255}, f"{name}: item alpha must be 0 or 255"
        out[name] = img
    ring = [[out[FRAME_FRONTS[0]].get(x, y) for x in range(16)] for y in range(16)]
    for name in FRAME_FRONTS[1:]:
        for y in range(16):
            for x in range(16):
                if _in_ring(x, y):
                    assert out[name].get(x, y) == ring[y][x], f"{name}: the ring differs at ({x}, {y})"
    return out


def build(rp):
    """Write every item icon and block texture of the contract and the two atlases under the resource pack `rp`."""
    rp = Path(rp)
    images = render()
    for name in ITEM_NAMES:
        images[name].png(rp / ITEM_DIR / f"{name}.png")
    for file in TERRAIN.values():
        images[file].png(rp / BLOCK_DIR / f"{file}.png")
    write_json(rp / "textures" / "item_texture.json", {
        "resource_pack_name": NS,
        "texture_name": "atlas.items",
        "texture_data": {f"{NS}_{name}": {"textures": f"{ITEM_DIR}/{name}"} for name in ITEM_NAMES},
    })
    write_json(rp / "textures" / "terrain_texture.json", {
        "resource_pack_name": NS,
        "texture_name": "atlas.terrain",
        "padding": 8,
        "num_mip_levels": 4,
        "texture_data": {key: {"textures": f"{BLOCK_DIR}/{file}"} for key, file in TERRAIN.items()},
    })
    return images


# == contact sheet (docs/p2/looks.png, for the owner) ==============================================================
# A 3x5 pixel font: each glyph is five rows of three bits (4 = left, 2 = middle, 1 = right), one digit per row.
# '8' is the round 8 (B keeps the straight spine: "#8B8B8B" must read as such), '"' quotes material instances.
_GLYPHS = {
    "A": "25755", "B": "65656", "C": "34443", "D": "65556", "E": "74647", "F": "74644", "G": "34553",
    "H": "55755", "I": "72227", "J": "11152", "K": "55655", "L": "44447", "M": "57755", "N": "65555",
    "O": "25552", "P": "65644", "Q": "25563", "R": "65655", "S": "34216", "T": "72222", "U": "55557",
    "V": "55552", "W": "55775", "X": "55255", "Y": "55222", "Z": "71247",
    "0": "75557", "1": "26227", "2": "61247", "3": "61216", "4": "55711", "5": "74616", "6": "34757",
    "7": "71222", "8": "25252", "9": "75716",
    " ": "00000", "_": "00007", "-": "00700", ".": "00002", ",": "00024", ":": "02020", "/": "11244",
    "(": "12221", ")": "42224", "=": "07070", "x": "00525",  # x = "times"
    "+": "02720", "?": "61202", "<": "12421", ">": "42124", ";": "02024", '"': "55000",
}
# Glyphs that need five columns: a real hash sign and a six-armed asterisk (in three columns '#' drew an H and '*'
# the times sign one row higher).
_WIDE = {
    "#": (".#.#.", "#####", ".#.#.", "#####", ".#.#."),
    "*": ("..#..", "#.#.#", ".###.", "#.#.#", "..#.."),
}
SHEET_BG = (34, 34, 38)
INK = (232, 232, 226)
INK_DIM = (160, 160, 168)
SLOT = (139, 139, 139)      # inventory slot grey #8B8B8B
HOTBAR = (49, 49, 49)       # hotbar grey #313131


def _glyph(ch):
    """The rows of one glyph as strings of '#' (ink) and '.' (lowercase 'x' is the multiplication sign)."""
    if ch in _WIDE:
        return _WIDE[ch]
    digits = _GLYPHS.get(ch) or _GLYPHS.get(ch.upper()) or _GLYPHS["?"]
    return tuple("".join("#" if int(d) & (4 >> i) else "." for i in range(3)) for d in digits)


def _check_font():
    """Every glyph has five rows of equal width, and no two glyphs share a shape unless it sits at least two rows
    apart ('-' / '_'): a shape one row higher or sideways is unreadable (the old '*' was 'x' one row up)."""
    shapes = {}
    for ch in list(_GLYPHS) + list(_WIDE):
        rows = _glyph(ch)
        assert len(rows) == 5 and len({len(r) for r in rows}) == 1, ch
        cells = [(i, j) for j, r in enumerate(rows) for i, c in enumerate(r) if c == "#"]
        if not cells:
            continue
        x0, y0 = min(i for i, _ in cells), min(j for _, j in cells)
        shape = tuple(sorted((i - x0, j - y0) for i, j in cells))
        for other, (other_y0, other_x0) in shapes.get(shape, []):
            assert abs(y0 - other_y0) >= 2 and x0 == other_x0, f"glyphs {ch!r} and {other!r} look alike"
        shapes.setdefault(shape, []).append((ch, (y0, x0)))


def _text(img, s, x, y, k=2, color=INK):
    """Draw text with the pixel font at scale k (lowercase 'x' is the multiplication sign); one blank column after
    every glyph."""
    for ch in s:
        rows = _glyph(ch)
        for j, row in enumerate(rows):
            for i, c in enumerate(row):
                if c == "#":
                    img.rect(x + i * k, y + j * k, k, k, color)
        x += (len(rows[0]) + 1) * k
    assert x - k <= img.w, f"text runs off the sheet: {s!r}"
    return x


def _stamp(dst, src, x, y, k=1, box=(0, 0, 16, 16)):
    """Draw the part `box` (x0, y0, x1, y1) of src scaled k times with its top left at (x, y); alpha is
    composited over what is below (transparent pixels keep it)."""
    x0, y0, x1, y1 = box
    for j in range(y0, y1):
        for i in range(x0, x1):
            c = src.get(i, j)
            if c[3] == 0:
                continue
            px, py = x + (i - x0) * k, y + (j - y0) * k
            dst.rect(px, py, k, k, c, blend=c[3] < 255)


def _wall(dst, x, y, k, n=16):
    """An n x n patch of a light stone wall (deterministic speckle) at scale k: the background of the frames."""
    for j in range(n):
        for i in range(n):
            v = 118 + ((i * 5 + j * 3 + (i * j) % 7) % 4) * 6
            dst.rect(x + i * k, y + j * k, k, k, (v, v, v - 4))


def contact_sheet(path):
    """docs/p2/looks.png: items at 8x on the slot grey with 1x/2x on the slot grey and the hotbar grey, the block
    textures at 8x, the photo-frame front as the model shows it (pixels 1..14) in its five states on a wall at
    8x/2x/1x, and the darkroom table's three faces at 8x and tiled 2x2 at 2x."""
    _check_font()
    images = render()
    pad, gap = 16, 16
    item_w, item_cols = 152, 6
    width = pad * 2 + item_cols * item_w + (item_cols - 1) * gap
    item_h = 14 + 136 + 6 + 44
    block_w, block_cols = 176, 5
    block_h = 26 + 128
    frame_w = 168
    height = (pad + 20 + 24                      # title
              + 18 + 2 * item_h + gap            # items
              + 18 + 2 * block_h + gap + gap     # block textures
              + 18 + 14 + 128 + 8 + 40 + gap     # frame fronts
              + 18 + 14 + 128 + gap + pad)       # table faces
    sheet = Img(width, height, SHEET_BG)
    y = pad
    _text(sheet, "FILM CAMERA - ITEM ICONS AND BLOCK TEXTURES", pad, y, 3)
    y += 20
    _text(sheet, "TOOLS/MAKE-ASSETS.PY (TOOLS/ASSETS/ICONS.PY). ALL 16x16 RGBA; PROCESS COLOURS FROM PALETTES_V1",
          pad, y, 2, INK_DIM)
    y += 24

    # items
    _text(sheet, "ITEMS: 8x ON THE SLOT GREY #8B8B8B; BELOW 1x AND 2x ON THE SLOT GREY AND ON THE HOTBAR #313131",
          pad, y, 2)
    y += 18
    for n, name in enumerate(ITEM_NAMES):
        cx = pad + (n % item_cols) * (item_w + gap)
        cy = y + (n // item_cols) * item_h
        _text(sheet, name.upper(), cx, cy, 2)
        sheet.rect(cx, cy + 14, 136, 136, SLOT)
        _stamp(sheet, images[name], cx + 4, cy + 18, 8)
        sy = cy + 14 + 136 + 6
        sheet.rect(cx, sy, 68, 44, SLOT)
        sheet.rect(cx + 68, sy, 68, 44, HOTBAR)
        for bx in (cx, cx + 68):
            _stamp(sheet, images[name], bx + 6, sy + 14, 1)
            _stamp(sheet, images[name], bx + 28, sy + 6, 2)
    y += 2 * item_h + gap

    # block textures
    _text(sheet, "BLOCK TEXTURES 8x (TEXTURES/BLOCKS/FILMCAM/<FILE>.PNG, TERRAIN ATLAS KEY BELOW THE NAME)", pad, y, 2)
    y += 18
    keys = {file: key for key, file in TERRAIN.items()}
    for n, file in enumerate(TERRAIN.values()):
        cx = pad + (n % block_cols) * (block_w + gap)
        cy = y + (n // block_cols) * (block_h + gap)
        _text(sheet, file.upper(), cx, cy, 2)
        _text(sheet, keys[file].upper(), cx, cy + 12, 2, INK_DIM)
        _stamp(sheet, images[file], cx, cy + 26, 8)
    y += 2 * (block_h + gap) + gap

    # photo-frame fronts on a wall: the plate covers pixels 1..14 of its cell, its front shows texels 1..14
    _text(sheet, "PHOTO FRAME FRONT AS THE MODEL SHOWS IT (TEXELS 1..14 ON A 16x16 WALL CELL): 8x, 2x, 1x - "
                 "FILMCAM:PIC 0..4", pad, y, 2)
    y += 18
    for n, file in enumerate(FRAME_FRONTS):
        cx = pad + n * (frame_w + gap)
        _text(sheet, f"{n} {file.replace('photo_frame_', '').upper()}", cx, y, 2)
        _wall(sheet, cx, y + 14, 8)
        _stamp(sheet, images[file], cx + 8, y + 22, 8, (1, 1, 15, 15))
        sy = y + 14 + 128 + 8
        _wall(sheet, cx, sy, 2)
        _stamp(sheet, images[file], cx + 2, sy + 2, 2, (1, 1, 15, 15))
        _wall(sheet, cx + 40, sy + 8, 1)
        _stamp(sheet, images[file], cx + 41, sy + 9, 1, (1, 1, 15, 15))
    y += 14 + 128 + 8 + 40 + gap

    # the darkroom table's three faces, and the side and top tiled 2x2 at 2x (neighbouring tables)
    _text(sheet, 'DARKROOM TABLE FACES 8x (MATERIAL INSTANCES: "*" = ALL FOUR SIDES, "UP", "DOWN"); '
                 'SIDE AND TOP TILED 2x2 AT 2x', pad, y, 2)
    y += 18
    for n, (label, file) in enumerate((('SIDES "*"', "darkroom_table_side"), ('TOP "UP"', "darkroom_table_top"),
                                       ('BOTTOM "DOWN"', "darkroom_table_bottom"))):
        cx = pad + n * (128 + gap)
        _text(sheet, label, cx, y, 2)
        _stamp(sheet, images[file], cx, y + 14, 8)
    tx = pad + 3 * (128 + gap) + gap
    for n, file in enumerate(("darkroom_table_side", "darkroom_table_top")):
        cx = tx + n * (64 + gap)
        _text(sheet, "2x2", cx, y, 2)
        for j in range(2):
            for i in range(2):
                _stamp(sheet, images[file], cx + i * 32, y + 14 + j * 32, 2)
    # the table item icon next to its faces, at 8x on the slot grey
    ix = tx + 2 * (64 + gap) + gap
    _text(sheet, "ITEM ICON", ix, y, 2)
    sheet.rect(ix, y + 14, 136, 128, SLOT)
    _stamp(sheet, images["darkroom_table"], ix + 4, y + 14, 8)
    return sheet.png(path)
