"""
make_assets.py - draws every Bloodline character sprite with code (Python + Pillow).

Run from the project root:
    python3 tools/make_assets.py
    python3 tools/make_assets.py --contact /tmp/contact.png   (also writes a 4x contact sheet)

What it makes:
    assets/sheets/<name>.png   horizontal sprite sheet, frames left to right
    assets/sheets/<name>.json  frame size + animation table (start, count, fps, loop)
    assets/sprites/<name>.png  single frame portrait (first idle frame) for UI cards
    assets/manifest.json       every asset with path, size and purpose
    assets/preview.html        shows every animation playing at 4x

Party members are 32x32 and face RIGHT. The boss is 64x64 and faces LEFT.
Roles and their colours are read from js/config.js. The drawing used for a role
is picked from its "ai" field (tank / melee / ranged / healer), so a new role in
the config gets a sprite in its own colour automatically.
"""

import json
import math
import os
import re
import sys

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")
SHEETS = os.path.join(ASSETS, "sheets")
SPRITES = os.path.join(ASSETS, "sprites")


# ---------------------------------------------------------------------------
# Colour helpers
# ---------------------------------------------------------------------------

def hex_rgb(text):
    """'#4f7cff' -> (79, 124, 255, 255)"""
    text = text.lstrip("#")
    return (int(text[0:2], 16), int(text[2:4], 16), int(text[4:6], 16), 255)


def mix(colour_a, colour_b, amount):
    """Blend colour_a toward colour_b. amount 0 = a, 1 = b."""
    result = []
    for i in range(3):
        result.append(int(round(colour_a[i] + (colour_b[i] - colour_a[i]) * amount)))
    result.append(255)
    return tuple(result)


WHITE = (255, 255, 255, 255)
BLACK = (0, 0, 0, 255)
OUTLINE = hex_rgb("#14121a")

# Shared colours used by more than one party member
SKIN = hex_rgb("#f0c29c")
SKIN_DARK = hex_rgb("#c98a68")
METAL = hex_rgb("#c9cfdc")
METAL_DARK = hex_rgb("#7c8399")
LEATHER = hex_rgb("#8a5a36")
LEATHER_DARK = hex_rgb("#5a3823")
CLOTH = hex_rgb("#f4f0e4")
CLOTH_DARK = hex_rgb("#c4bba6")
HAIR = hex_rgb("#4a2c22")


def role_palette(role_colour):
    """Main, light and dark versions of a role colour."""
    main = hex_rgb(role_colour)
    return {
        "main": main,
        "light": mix(main, WHITE, 0.45),
        "dark": mix(main, BLACK, 0.45),
    }


# ---------------------------------------------------------------------------
# Reading the roles out of js/config.js
# ---------------------------------------------------------------------------

def read_roles():
    """Returns a list of (role_key, label, colour, ai) from js/config.js."""
    path = os.path.join(ROOT, "js", "config.js")
    with open(path) as handle:
        text = handle.read()
    # only look inside the "roles: { ... }" block
    start = text.index("roles:")
    end = text.index("abilities", start)
    block = text[start:end]
    pattern = r'(\w+)\s*:\s*\{\s*label:\s*"([^"]+)",\s*color:\s*"(#[0-9a-fA-F]{6})",\s*ai:\s*"(\w+)"'
    roles = []
    for match in re.finditer(pattern, block):
        roles.append((match.group(1), match.group(2), match.group(3), match.group(4)))
    return roles


# ---------------------------------------------------------------------------
# Frame: one sprite frame being drawn
#   body layer -> everything that gets the 1px dark outline
#   fx layer   -> glows and sparks, drawn on top after the outline
# ---------------------------------------------------------------------------

class Frame:
    def __init__(self, size):
        self.size = size
        self.body = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        self.fx = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        self.draw = ImageDraw.Draw(self.body)
        self.fx_draw = ImageDraw.Draw(self.fx)

    def px(self, x, y, colour):
        if 0 <= x < self.size and 0 <= y < self.size:
            self.body.putpixel((int(x), int(y)), colour)

    def rect(self, x0, y0, x1, y1, colour):
        self.draw.rectangle([x0, y0, x1, y1], fill=colour)

    def ellipse(self, x0, y0, x1, y1, colour):
        self.draw.ellipse([x0, y0, x1, y1], fill=colour)

    def poly(self, points, colour):
        self.draw.polygon(points, fill=colour)

    def line(self, x0, y0, x1, y1, colour, width=1):
        self.draw.line([x0, y0, x1, y1], fill=colour, width=width)

    def fx_px(self, x, y, colour):
        if 0 <= x < self.size and 0 <= y < self.size:
            self.fx.putpixel((int(x), int(y)), colour)


def line_points(x0, y0, x1, y1):
    """Every pixel on a straight line (Bresenham)."""
    x0, y0, x1, y1 = int(round(x0)), int(round(y0)), int(round(x1)), int(round(y1))
    points = []
    dx = abs(x1 - x0)
    dy = -abs(y1 - y0)
    step_x = 1 if x0 < x1 else -1
    step_y = 1 if y0 < y1 else -1
    error = dx + dy
    while True:
        points.append((x0, y0))
        if x0 == x1 and y0 == y1:
            break
        e2 = 2 * error
        if e2 >= dy:
            error += dy
            x0 += step_x
        if e2 <= dx:
            error += dx
            y0 += step_y
    return points


def capsule(frame, x0, y0, x1, y1, r0, r1, colour):
    """A thick limb: a row of filled circles from (x0,y0) radius r0 to (x1,y1) radius r1."""
    length = max(1, int(math.hypot(x1 - x0, y1 - y0)))
    for i in range(length + 1):
        t = i / length
        x = x0 + (x1 - x0) * t
        y = y0 + (y1 - y0) * t
        r = r0 + (r1 - r0) * t
        frame.ellipse(round(x - r), round(y - r), round(x + r), round(y + r), colour)


def add_outline(image):
    """Every empty pixel that touches a filled pixel (up/down/left/right) becomes outline."""
    width, height = image.size
    source = image.load()
    result = image.copy()
    target = result.load()
    for y in range(height):
        for x in range(width):
            if source[x, y][3] != 0:
                continue
            for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                if 0 <= nx < width and 0 <= ny < height and source[nx, ny][3] != 0:
                    target[x, y] = OUTLINE
                    break
    return result


def tint(image, colour, amount):
    """Blend every visible pixel toward a colour (used for hurt flashes)."""
    result = image.copy()
    pixels = result.load()
    for y in range(result.size[1]):
        for x in range(result.size[0]):
            r, g, b, a = pixels[x, y]
            if a:
                c = mix((r, g, b, 255), colour, amount)
                pixels[x, y] = (c[0], c[1], c[2], a)
    return result


def luminance(colour):
    return 0.299 * colour[0] + 0.587 * colour[1] + 0.114 * colour[2]


def ramp_recolour(image, ramp):
    """Repaint every visible pixel with one colour from a short ramp (dark to light),
    chosen by brightness. Used for hurt flashes so they add only a few colours."""
    result = image.copy()
    pixels = result.load()
    for y in range(result.size[1]):
        for x in range(result.size[0]):
            r, g, b, a = pixels[x, y]
            if a:
                level = min(len(ramp) - 1, int(luminance((r, g, b)) / 256.0 * len(ramp)))
                c = ramp[level]
                pixels[x, y] = (c[0], c[1], c[2], a)
    return result


FLASH_RAMP = [hex_rgb("#c9c2d6"), hex_rgb("#ece8f4"), WHITE]
RED_RAMP = [hex_rgb("#7a1020"), hex_rgb("#c8283c"), hex_rgb("#ff6b6b"), hex_rgb("#ffb0a8")]


def shift(image, dx, dy):
    """Move a whole layer by whole pixels."""
    result = Image.new("RGBA", image.size, (0, 0, 0, 0))
    result.paste(image, (dx, dy))
    return result


def finish(frame):
    """Outline the body layer, then lay the fx layer on top."""
    image = add_outline(frame.body)
    image.alpha_composite(frame.fx)
    return image


# ---------------------------------------------------------------------------
# Shared animation builders for party members
# ---------------------------------------------------------------------------

GROUND = 29  # bottom row of the feet in a 32x32 party frame


def hurt_frames(draw_function, palette, base_pose):
    """2 frames: white flash with a 1px recoil, then red tint with a 2px recoil.
    Party members face right, so recoil moves them left."""
    frames = []
    for ramp, back in [(FLASH_RAMP, -1), (RED_RAMP, -2)]:
        frame = Frame(32)
        draw_function(frame, palette, base_pose)
        body = ramp_recolour(shift(frame.body, back, 0), ramp)
        frames.append(add_outline(body))
    return frames


def lay_down(body, angle, ground):
    """Rotate a body layer (positive = falls backward), then sit it on the ground, centred."""
    turned = body.rotate(angle, resample=Image.NEAREST, center=(16, 20), expand=False)
    box = turned.getbbox()
    if box is None:
        return turned
    centre_x = (box[0] + box[2]) // 2
    dx = 15 - centre_x
    dy = ground - (box[3] - 1)
    return shift(turned, dx, dy)


def fade(image, alpha_scale):
    result = image.copy()
    pixels = result.load()
    for y in range(result.size[1]):
        for x in range(result.size[0]):
            r, g, b, a = pixels[x, y]
            if a:
                pixels[x, y] = (r, g, b, int(a * alpha_scale))
    return result


def death_frames(draw_function, palette, base_pose):
    """4 frames: stagger back, drop to a knee, fall flat, fade out.
    The rotation happens before the outline so the outline stays 1px and clean."""
    frames = []
    steps = [
        # (angle, sink, tint amount, alpha)
        (12, 0, 0.30, 1.0),
        (40, 2, 0.20, 1.0),
        (90, 0, 0.15, 1.0),
        (90, 0, 0.35, 0.45),
    ]
    for angle, sink, tint_amount, alpha in steps:
        frame = Frame(32)
        draw_function(frame, palette, dict(base_pose, dead=True))
        body = lay_down(frame.body, angle, GROUND + sink if sink == 0 else GROUND)
        image = add_outline(body)
        if alpha < 1.0:
            image = fade(image, alpha)
        frames.append(image)
    return frames


# ---------------------------------------------------------------------------
# TANK  (ai "tank"): broad armoured knight with a tower shield and a mace
# pose keys: up (upper body y offset), lean (upper body x offset),
#            shield_x / shield_y (extra shield offset), mace (handle angle in degrees)
# ---------------------------------------------------------------------------

def draw_tank(frame, pal, pose):
    u = pose.get("lean", 0)
    v = pose.get("up", 0)
    sx = u + pose.get("shield_x", 0)
    sy = v + pose.get("shield_y", 0)
    mace_angle = math.radians(pose.get("mace", 105))

    # mace held in the back hand (drawn first so the body covers the grip)
    hand_x, hand_y = 9 + u, 20 + v
    head_x = round(hand_x + math.cos(mace_angle) * 11)
    head_y = round(hand_y - math.sin(mace_angle) * 11)
    frame.line(hand_x, hand_y, head_x, head_y, LEATHER)
    frame.ellipse(head_x - 2, head_y - 2, head_x + 2, head_y + 2, METAL_DARK)
    frame.px(head_x - 1, head_y - 1, METAL)
    frame.px(head_x, head_y - 3, METAL_DARK)                  # flanges sticking out of the mace head
    frame.px(head_x - 3, head_y, METAL_DARK)
    frame.px(head_x + 3, head_y, METAL_DARK)

    # legs: armoured greaves, fixed to the ground
    frame.rect(10, 24, 13, GROUND, METAL_DARK)
    frame.rect(16, 24, 19, GROUND, METAL_DARK)
    frame.rect(10, 24, 11, GROUND - 2, METAL)
    frame.rect(16, 24, 17, GROUND - 2, METAL)
    frame.rect(9, GROUND - 1, 13, GROUND, pal["dark"])      # back boot
    frame.rect(16, GROUND - 1, 20, GROUND, pal["dark"])     # front boot

    # torso: big breastplate in the role colour
    frame.rect(9 + u, 14 + v, 20 + u, 24 + v, pal["main"])
    frame.rect(10 + u, 15 + v, 11 + u, 20 + v, pal["light"])   # light from top-left
    frame.rect(19 + u, 15 + v, 20 + u, 24 + v, pal["dark"])    # shade on the right
    frame.rect(9 + u, 23 + v, 20 + u, 24 + v, METAL_DARK)      # belt
    frame.px(14 + u, 23 + v, METAL)                           # buckle

    # big round pauldron on the back shoulder
    frame.ellipse(6 + u, 12 + v, 13 + u, 18 + v, pal["main"])
    frame.ellipse(7 + u, 13 + v, 10 + u, 15 + v, pal["light"])
    frame.rect(10 + u, 17 + v, 13 + u, 18 + v, pal["dark"])
    frame.px(8 + u, 13 + v, WHITE)

    # helmet: rounded top, visor slit, short crest
    frame.ellipse(10 + u, 4 + v, 19 + u, 12 + v, METAL)
    frame.rect(10 + u, 8 + v, 19 + u, 14 + v, METAL)
    frame.rect(17 + u, 6 + v, 19 + u, 14 + v, METAL_DARK)      # helmet shade
    frame.rect(14 + u, 9 + v, 19 + u, 10 + v, OUTLINE)         # visor slit
    frame.px(11 + u, 6 + v, WHITE)                            # shine
    frame.rect(11 + u, 2 + v, 16 + u, 3 + v, pal["main"])      # crest
    frame.rect(10 + u, 3 + v, 11 + u, 5 + v, pal["main"])
    frame.px(12 + u, 2 + v, pal["light"])

    # tower shield in front: metal rim, role colour face, light chevron emblem
    frame.rect(19 + sx, 11 + sy, 27 + sx, 26 + sy, METAL_DARK)
    frame.rect(20 + sx, 12 + sy, 26 + sx, 25 + sy, pal["main"])
    frame.rect(20 + sx, 12 + sy, 21 + sx, 25 + sy, pal["light"])
    frame.rect(25 + sx, 13 + sy, 26 + sx, 25 + sy, pal["dark"])
    for i in range(3):                                         # chevron emblem
        frame.px(21 + i + sx, 16 + i + sy, METAL)
        frame.px(25 - i + sx, 16 + i + sy, METAL)
        frame.px(21 + i + sx, 17 + i + sy, METAL)
        frame.px(25 - i + sx, 17 + i + sy, METAL)
    frame.px(23 + sx, 19 + sy, METAL)
    frame.px(23 + sx, 20 + sy, METAL)
    frame.px(19 + sx, 11 + sy, METAL)                          # rim shine


def tank_animations(pal):
    idle = []
    for up in [0, 0, 1, 1]:
        frame = Frame(32)
        draw_tank(frame, pal, {"up": up})
        idle.append(finish(frame))

    attack = []
    attack_poses = [
        {"lean": -1, "shield_x": -2, "mace": 75},            # wind-up: shield pulled in, mace raised
        {"lean": 1, "shield_x": 2, "mace": 130},             # strike: shield bash forward
        {"lean": 1, "shield_x": 1, "up": 1, "mace": 125},    # follow-through
        {"lean": 0, "shield_x": 0, "up": 1, "mace": 110},    # recover
    ]
    for pose in attack_poses:
        frame = Frame(32)
        draw_tank(frame, pal, pose)
        if pose["shield_x"] == 2:                           # impact sparks at the shield edge
            for x, y in [(30, 13), (30, 18), (30, 23), (31, 16), (31, 21)]:
                frame.fx_px(x, y, WHITE)
        attack.append(finish(frame))

    return {
        "idle": idle,
        "attack": attack,
        "hurt": hurt_frames(draw_tank, pal, {}),
        "death": death_frames(draw_tank, pal, {}),
    }


# ---------------------------------------------------------------------------
# WARRIOR  (ai "melee"): bare-headed fighter with a bandana and a long sword
# pose keys: up, lean, hand (x, y), sword (angle in degrees, 90 = straight up)
# ---------------------------------------------------------------------------

def draw_sword(frame, hand_x, hand_y, angle_degrees):
    """Grip behind the hand, crossguard, then a 2px wide blade."""
    angle = math.radians(angle_degrees)
    dir_x = math.cos(angle)
    dir_y = -math.sin(angle)
    # pommel and grip
    frame.line(hand_x - dir_x * 2, hand_y - dir_y * 2, hand_x, hand_y, LEATHER_DARK)
    # crossguard, perpendicular to the blade
    guard_x = hand_x + dir_x * 1
    guard_y = hand_y + dir_y * 1
    frame.line(guard_x - dir_y * 2, guard_y + dir_x * 2, guard_x + dir_y * 2, guard_y - dir_x * 2, LEATHER)
    # blade: one light row and one darker row beside it
    start_x, start_y = hand_x + dir_x * 2, hand_y + dir_y * 2
    end_x, end_y = hand_x + dir_x * 11, hand_y + dir_y * 11
    side_x = round(dir_y)    # one step to the "lower" side of the blade
    side_y = round(-dir_x)
    if side_x == 0 and side_y == 0:
        side_y = 1
    for x, y in line_points(start_x, start_y, end_x - dir_x, end_y - dir_y):
        frame.px(x + side_x, y + side_y, METAL_DARK)
    for x, y in line_points(start_x, start_y, end_x, end_y):
        frame.px(x, y, METAL)
    frame.px(round(end_x), round(end_y), WHITE)


def draw_warrior(frame, pal, pose):
    u = pose.get("lean", 0)
    v = pose.get("up", 0)
    hand_x, hand_y = pose.get("hand", (21, 19))
    hand_x += u
    hand_y += v

    # bandana tails fluttering behind the head
    frame.rect(10 + u, 8 + v, 11 + u, 9 + v, pal["dark"])
    frame.px(10 + u, 10 + v, pal["dark"])
    frame.px(9 + u, 11 + v, pal["dark"])

    # back arm (bare skin)
    frame.rect(11 + u, 16 + v, 12 + u, 21 + v, SKIN_DARK)

    # legs: dark trousers and leather boots, wide stance
    frame.rect(11, 23, 13, GROUND, pal["dark"])
    frame.rect(17, 23, 19, GROUND, pal["dark"])
    frame.rect(10, GROUND - 2, 13, GROUND, LEATHER_DARK)
    frame.rect(17, GROUND - 2, 20, GROUND, LEATHER_DARK)

    # torso: tunic in the role colour with a leather belt
    frame.rect(12 + u, 15 + v, 19 + u, 24 + v, pal["main"])
    frame.rect(12 + u, 15 + v, 13 + u, 22 + v, pal["light"])
    frame.rect(18 + u, 16 + v, 19 + u, 24 + v, pal["dark"])
    frame.rect(12 + u, 21 + v, 19 + u, 22 + v, LEATHER)
    frame.px(16 + u, 21 + v, METAL)

    # metal shoulder guard on the sword arm
    frame.ellipse(15 + u, 15 + v, 20 + u, 18 + v, LEATHER)
    frame.px(16 + u, 15 + v, pal["light"])
    frame.rect(18 + u, 17 + v, 20 + u, 18 + v, LEATHER_DARK)

    # head: face, spiky hair, bandana band across the forehead
    frame.rect(13 + u, 7 + v, 19 + u, 14 + v, SKIN)
    frame.rect(13 + u, 12 + v, 14 + u, 14 + v, SKIN_DARK)      # jaw shade at the back
    frame.rect(12 + u, 5 + v, 18 + u, 8 + v, HAIR)
    frame.rect(12 + u, 8 + v, 14 + u, 12 + v, HAIR)            # hair at the back of the head
    frame.px(13 + u, 4 + v, HAIR)                             # spikes
    frame.px(15 + u, 4 + v, HAIR)
    frame.px(17 + u, 4 + v, HAIR)
    frame.rect(12 + u, 8 + v, 19 + u, 8 + v, pal["main"])      # bandana band
    frame.px(17 + u, 10 + v, OUTLINE)                         # eye
    frame.px(19 + u, 13 + v, SKIN_DARK)                       # mouth corner

    # sword, then the front arm on top so the hand grips it
    draw_sword(frame, hand_x, hand_y, pose.get("sword", 70))
    for x, y in line_points(18 + u, 16 + v, hand_x, hand_y):
        frame.px(x, y, SKIN)
        frame.px(x, y + 1, SKIN_DARK)
    frame.px(hand_x, hand_y, SKIN)


def warrior_animations(pal):
    idle = []
    for up in [0, 0, 1, 1]:
        frame = Frame(32)
        draw_warrior(frame, pal, {"up": up, "hand": (21, 19), "sword": 62})
        idle.append(finish(frame))

    attack = []
    attack_poses = [
        {"lean": -1, "hand": (15, 10), "sword": 150},   # wind-up: sword raised back over the head
        {"lean": 1, "hand": (22, 14), "sword": 10},     # strike: horizontal slash forward
        {"lean": 1, "up": 1, "hand": (21, 20), "sword": -45},  # follow-through: blade low
        {"lean": 0, "up": 1, "hand": (21, 19), "sword": 30},   # recover
    ]
    for index, pose in enumerate(attack_poses):
        frame = Frame(32)
        draw_warrior(frame, pal, pose)
        if index == 1:   # a thin slash arc in front of the blade
            for x, y in [(24, 5), (26, 6), (28, 8), (29, 10), (30, 12)]:
                frame.fx_px(x, y, pal["light"])
            for x, y in [(27, 7), (29, 9), (30, 11)]:
                frame.fx_px(x, y, WHITE)
        attack.append(finish(frame))

    return {
        "idle": idle,
        "attack": attack,
        "hurt": hurt_frames(draw_warrior, pal, {"hand": (21, 19), "sword": 62}),
        "death": death_frames(draw_warrior, pal, {"hand": (21, 19), "sword": 62}),
    }


# ---------------------------------------------------------------------------
# ARCHER  (ai "ranged"): hooded ranger with a tall bow and a quiver
# pose keys: up, lean, pull (how far the string is drawn back),
#            arrow ("none" / "nocked" / "flying"), hand_rest (draw hand at the chest)
# ---------------------------------------------------------------------------

def draw_archer(frame, pal, pose):
    u = pose.get("lean", 0)
    v = pose.get("up", 0)
    pull = pose.get("pull", 0)
    arrow = pose.get("arrow", "none")

    bow_x = 22 + u
    bow_top = 7 + v
    bow_bottom = 27 + v
    bow_mid = 17 + v

    # cloak hanging behind the body
    frame.poly([(12 + u, 13 + v), (15 + u, 14 + v), (13, 25), (10, 25)], pal["dark"])

    # quiver on the back with two arrow fletchings sticking out
    frame.rect(9 + u, 11 + v, 11 + u, 19 + v, LEATHER)
    frame.rect(9 + u, 17 + v, 11 + u, 19 + v, LEATHER_DARK)
    frame.rect(8 + u, 8 + v, 9 + u, 10 + v, CLOTH)
    frame.rect(11 + u, 7 + v, 11 + u, 10 + v, CLOTH)
    frame.px(8 + u, 10 + v, CLOTH_DARK)

    # legs: slim, leather boots
    frame.rect(12, 23, 13, GROUND, LEATHER_DARK)
    frame.rect(16, 23, 17, GROUND, LEATHER_DARK)
    frame.rect(11, GROUND - 1, 13, GROUND, LEATHER)
    frame.rect(16, GROUND - 1, 18, GROUND, LEATHER)

    # torso: green jerkin
    frame.rect(12 + u, 14 + v, 17 + u, 23 + v, pal["main"])
    frame.rect(12 + u, 14 + v, 13 + u, 21 + v, pal["light"])
    frame.rect(12 + u, 21 + v, 17 + u, 21 + v, LEATHER)

    # hood: pointed at the back, opening at the front for the face
    frame.ellipse(11 + u, 5 + v, 19 + u, 14 + v, pal["main"])
    frame.poly([(12 + u, 6 + v), (7 + u, 12 + v), (12 + u, 12 + v)], pal["main"])
    frame.rect(12 + u, 6 + v, 14 + u, 8 + v, pal["light"])
    frame.rect(15 + u, 9 + v, 18 + u, 13 + v, SKIN)            # face
    frame.rect(15 + u, 9 + v, 18 + u, 9 + v, SKIN_DARK)        # hood shadow on the brow
    frame.px(17 + u, 10 + v, OUTLINE)                         # eye
    frame.rect(18 + u, 7 + v, 19 + u, 8 + v, pal["dark"])      # hood rim

    # bow: curved stave bulging forward
    half = (bow_bottom - bow_top) / 2.0
    for y in range(bow_top, bow_bottom + 1):
        t = (y - bow_mid) / half
        bulge = round(3 * (1 - t * t))
        frame.px(bow_x + bulge, y, LEATHER)
        if abs(t) < 0.75:
            frame.px(bow_x + bulge - 1, y, LEATHER_DARK)
    frame.px(bow_x, bow_top, CLOTH)
    frame.px(bow_x, bow_bottom, CLOTH)

    # string: from the tips to the pull point
    pull_x = bow_x - pull
    for x, y in line_points(bow_x, bow_top + 1, pull_x, bow_mid) + line_points(pull_x, bow_mid, bow_x, bow_bottom - 1):
        frame.px(x, y, CLOTH_DARK)

    # arrow
    if arrow == "nocked":
        for x, y in line_points(pull_x, bow_mid, bow_x + 6, bow_mid):
            frame.px(x, y, LEATHER)
        frame.px(bow_x + 6, bow_mid, METAL)
        frame.px(bow_x + 7, bow_mid, WHITE)
        frame.px(pull_x - 1, bow_mid - 1, CLOTH)              # fletching
        frame.px(pull_x - 1, bow_mid + 1, CLOTH)
    elif arrow == "flying":
        for x in range(bow_x + 4, 30):
            frame.px(x, bow_mid, LEATHER)
        frame.px(30, bow_mid, WHITE)

    # bow arm reaching forward to grip the bow
    for x, y in line_points(16 + u, 16 + v, bow_x + 2, bow_mid):
        frame.px(x, y, pal["main"])
    frame.px(bow_x + 2, bow_mid, SKIN)
    frame.px(bow_x + 3, bow_mid, SKIN)

    # drawing arm: hand on the string, or resting at the chest
    if pull > 0:
        for x, y in line_points(14 + u, 16 + v, pull_x, bow_mid):
            frame.px(x, y, pal["dark"])
        frame.px(pull_x, bow_mid, SKIN)
    else:
        frame.rect(14 + u, 16 + v, 15 + u, 18 + v, pal["dark"])
        frame.px(15 + u, 18 + v, SKIN)


def archer_animations(pal):
    idle = []
    for up in [0, 0, 1, 1]:
        frame = Frame(32)
        draw_archer(frame, pal, {"up": up})
        idle.append(finish(frame))

    attack = []
    attack_poses = [
        {"pull": 2, "arrow": "nocked"},               # wind-up: nock and start the draw
        {"pull": 6, "arrow": "nocked", "lean": -1},   # full draw
        {"pull": 0, "arrow": "flying", "lean": -1},   # release: arrow leaves, string snaps back
        {"pull": 0, "arrow": "none", "up": 1},        # recover
    ]
    for index, pose in enumerate(attack_poses):
        frame = Frame(32)
        draw_archer(frame, pal, pose)
        if index == 2:   # string vibration lines
            frame.fx_px(19, 12, pal["light"])
            frame.fx_px(19, 22, pal["light"])
        attack.append(finish(frame))

    return {
        "idle": idle,
        "attack": attack,
        "hurt": hurt_frames(draw_archer, pal, {}),
        "death": death_frames(draw_archer, pal, {}),
    }


# ---------------------------------------------------------------------------
# HEALER  (ai "healer"): robed cleric with a white veil and a tall orb staff
# pose keys: up, lean, staff (top_x, top_y, bottom_x, bottom_y), glow (0-3)
# ---------------------------------------------------------------------------

def draw_healer(frame, pal, pose):
    u = pose.get("lean", 0)
    v = pose.get("up", 0)
    top_x, top_y, bottom_x, bottom_y = pose.get("staff", (23, 5, 23, GROUND))
    top_x += u
    bottom_x += u
    top_y += v

    # veil hanging down the back
    frame.poly([(12 + u, 7 + v), (9 + u, 19 + v), (13 + u, 19 + v)], CLOTH_DARK)

    # robe: wide at the hem, in the role colour, with white trim
    frame.poly([(12 + u, 14 + v), (18 + u, 14 + v), (21, GROUND), (9, GROUND)], pal["main"])
    frame.poly([(12 + u, 14 + v), (13 + u, 14 + v), (11, GROUND), (9, GROUND)], pal["light"])
    frame.poly([(17 + u, 14 + v), (18 + u, 14 + v), (21, GROUND), (19, GROUND)], pal["dark"])
    frame.rect(9, GROUND - 1, 21, GROUND, CLOTH)              # hem trim
    frame.rect(15 + u, 15 + v, 15 + u, 18 + v, CLOTH)         # healer's cross on the chest
    frame.rect(14 + u, 16 + v, 16 + u, 16 + v, CLOTH)
    frame.rect(12 + u, 19 + v, 18 + u, 19 + v, CLOTH_DARK)    # sash

    # head: face framed by the veil, gold circlet
    frame.ellipse(11 + u, 5 + v, 19 + u, 14 + v, CLOTH)
    frame.rect(11 + u, 9 + v, 13 + u, 14 + v, CLOTH_DARK)
    frame.rect(15 + u, 8 + v, 18 + u, 13 + v, SKIN)
    frame.px(15 + u, 13 + v, SKIN_DARK)
    frame.px(17 + u, 10 + v, OUTLINE)                         # eye
    frame.rect(13 + u, 7 + v, 18 + u, 7 + v, pal["main"])      # circlet
    frame.px(18 + u, 7 + v, pal["light"])

    # staff: wooden shaft with a crescent cradle and orb on top
    for x, y in line_points(bottom_x, bottom_y, top_x, top_y + 2):
        frame.px(x, y, LEATHER)
    frame.px(top_x - 2, top_y, LEATHER_DARK)                 # crescent prongs
    frame.px(top_x + 2, top_y, LEATHER_DARK)
    frame.px(top_x - 2, top_y + 1, LEATHER_DARK)
    frame.px(top_x + 2, top_y + 1, LEATHER_DARK)
    frame.rect(top_x - 1, top_y + 2, top_x + 1, top_y + 2, LEATHER_DARK)
    frame.rect(top_x - 1, top_y - 1, top_x + 1, top_y + 1, pal["light"])   # orb
    frame.px(top_x - 1, top_y - 1, WHITE)

    # front arm in a wide sleeve, hand gripping the staff
    hand_t = 0.45
    hand_x = round(top_x + (bottom_x - top_x) * hand_t)
    hand_y = round(top_y + (bottom_y - top_y) * hand_t)
    for x, y in line_points(16 + u, 16 + v, hand_x - 1, hand_y):
        frame.px(x, y, pal["main"])
        frame.px(x, y + 1, pal["dark"])
    frame.px(hand_x, hand_y, SKIN)
    frame.px(hand_x, hand_y + 1, SKIN_DARK)


def healer_glow(frame, pal, top_x, top_y, level):
    """Healing light around the orb, drawn on the fx layer (no outline)."""
    if level <= 0:
        return
    soft = pal["light"]
    radius = level + 1
    for angle_step in range(16):
        angle = angle_step * math.pi / 8
        x = round(top_x + math.cos(angle) * radius)
        y = round(top_y + math.sin(angle) * radius)
        frame.fx_px(x, y, soft if angle_step % 2 else WHITE)
    if level >= 2:   # cross-shaped flare
        for d in range(1, radius + 3):
            frame.fx_px(top_x + d, top_y, WHITE if d < radius else soft)
            frame.fx_px(top_x - d, top_y, soft)
            frame.fx_px(top_x, top_y - d, WHITE if d < radius else soft)
    frame.fx_px(top_x, top_y, WHITE)


def healer_animations(pal):
    idle = []
    for index, up in enumerate([0, 0, 1, 1]):
        frame = Frame(32)
        draw_healer(frame, pal, {"up": up})
        if index == 1:   # tiny twinkle on the orb so the idle feels alive
            frame.fx_px(22, 4, WHITE)
        idle.append(finish(frame))

    attack = []
    attack_poses = [
        ({"staff": (22, 3, 21, 26), "lean": -1}, 1),        # wind-up: staff lifted, light gathers
        ({"staff": (26, 6, 20, GROUND), "lean": 1}, 3),     # cast: staff thrust forward, bright flare
        ({"staff": (25, 6, 21, GROUND), "lean": 1}, 2),     # follow-through: glow fading
        ({"staff": (23, 5, 23, GROUND), "up": 1}, 0),       # recover
    ]
    for pose, glow in attack_poses:
        frame = Frame(32)
        draw_healer(frame, pal, pose)
        top_x = pose["staff"][0] + pose.get("lean", 0)
        top_y = pose["staff"][1] + pose.get("up", 0)
        healer_glow(frame, pal, top_x, top_y, glow)
        attack.append(finish(frame))

    return {
        "idle": idle,
        "attack": attack,
        "hurt": hurt_frames(draw_healer, pal, {}),
        "death": death_frames(draw_healer, pal, {}),
    }


# ---------------------------------------------------------------------------
# BOSS: "The Blood Warden" - a hunched horned brute of dark crimson flesh with
# obsidian spines and glowing blood veins. 64x64, faces LEFT.
# pose keys: up, lean, arm (elbow_x, elbow_y, hand_x, hand_y) for the near arm,
#            back_arm (same for the far arm), glow (0-3 vein brightness),
#            jaw (0 closed / 1 open), orb (0 = none, otherwise radius of the area-attack orb)
# ---------------------------------------------------------------------------

BOSS_FLESH_DARK = hex_rgb("#3e0f1d")
BOSS_FLESH = hex_rgb("#6f1b2d")
BOSS_FLESH_LIGHT = hex_rgb("#a8324a")
BOSS_BONE = hex_rgb("#e8dcc2")
BOSS_BONE_DARK = hex_rgb("#a69676")
BOSS_STONE = hex_rgb("#2c2438")
BOSS_STONE_LIGHT = hex_rgb("#544766")
BOSS_GLOW = hex_rgb("#ff3d6e")
BOSS_GLOW_HOT = hex_rgb("#ffc4d3")
BOSS_GROUND = 60


def bezier(p0, p1, p2, t):
    x = (1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0]
    y = (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1]
    return x, y


def boss_horn(frame, base, bend, tip, base_radius, colour, shade):
    """A curved, tapering horn along a bezier curve, with its own outline so it
    stays readable where it crosses the body."""
    steps = 30
    for layer_colour, extra in ((OUTLINE, 1), (colour, 0)):
        for i in range(steps + 1):
            t = i / steps
            x, y = bezier(base, bend, tip, t)
            r = base_radius * (1 - t) ** 1.2 + extra
            if extra == 0 and r < 0.6:
                frame.px(round(x), round(y), colour)
                continue
            frame.ellipse(round(x - r), round(y - r), round(x + r), round(y + r), layer_colour)
    # ridges across the horn near the base
    for t in (0.15, 0.3, 0.45):
        x, y = bezier(base, bend, tip, t)
        frame.px(round(x), round(y), shade)
        frame.px(round(x) - 1, round(y), shade)


def outlined_capsule(frame, x0, y0, x1, y1, r0, r1, colour):
    """Thick limb with a 1px dark edge, so limbs read where they overlap the body."""
    capsule(frame, x0, y0, x1, y1, r0 + 1, r1 + 1, OUTLINE)
    capsule(frame, x0, y0, x1, y1, r0, r1, colour)


def outlined_ellipse(frame, x0, y0, x1, y1, colour):
    frame.ellipse(x0 - 1, y0 - 1, x1 + 1, y1 + 1, OUTLINE)
    frame.ellipse(x0, y0, x1, y1, colour)


def boss_claws(frame, hand_x, hand_y, direction):
    """Three hooked bone claws under a fist. direction -1 = pointing left, +1 = right."""
    for offset in (-3, 0, 3):
        x = hand_x + offset
        y = hand_y + 4
        frame.px(x, y, BOSS_BONE)
        frame.px(x, y + 1, BOSS_BONE)
        frame.px(x + direction, y + 2, BOSS_BONE_DARK)


def boss_arm(frame, shoulder, elbow, hand, colour, light, vein):
    outlined_capsule(frame, shoulder[0], shoulder[1], elbow[0], elbow[1], 6, 5, colour)
    outlined_capsule(frame, elbow[0], elbow[1], hand[0], hand[1], 5, 4, colour)
    capsule(frame, shoulder[0], shoulder[1], elbow[0], elbow[1], 6, 5, colour)   # hide the elbow seam
    if light is not None:
        capsule(frame, shoulder[0] - 2, shoulder[1] - 2, elbow[0] - 1, elbow[1] - 2, 2, 1, light)
    if vein is not None:
        mid_x = (elbow[0] + hand[0]) // 2
        mid_y = (elbow[1] + hand[1]) // 2
        frame.line(elbow[0], elbow[1], mid_x + 1, mid_y, vein)
    # obsidian fist
    outlined_ellipse(frame, hand[0] - 5, hand[1] - 4, hand[0] + 5, hand[1] + 4, BOSS_STONE)
    frame.ellipse(hand[0] - 4, hand[1] - 3, hand[0], hand[1], BOSS_STONE_LIGHT)
    boss_claws(frame, hand[0], hand[1], -1 if hand[0] < 32 else 1)


def draw_boss(frame, pose):
    u = pose.get("lean", 0)
    v = pose.get("up", 0)
    glow = pose.get("glow", 1)
    vein = BOSS_GLOW_HOT if glow >= 3 else BOSS_GLOW
    elbow_x, elbow_y, hand_x, hand_y = pose.get("arm", (18, 44, 12, 53))
    back_elbow_x, back_elbow_y, back_hand_x, back_hand_y = pose.get("back_arm", (54, 42, 52, 53))
    arm_in_front = pose.get("arm_front", False)

    look = BOSS_LOOK

    # far horn (behind everything, darker)
    if look["horns"] == "curved":
        boss_horn(frame, (28 + u, 19 + v), (47 + u, 15 + v), (45 + u, 3 + v), 3, BOSS_BONE_DARK, BOSS_STONE_LIGHT)
    else:
        boss_type_horn(frame, look["horns"], False, u, v)

    # far arm (behind the body)
    boss_arm(frame, (46 + u, 30 + v), (back_elbow_x + u, back_elbow_y + v), (back_hand_x + u, back_hand_y + v),
             BOSS_FLESH_DARK, None, None)

    # legs: short and thick, fixed to the ground
    capsule(frame, 45, 46, 46, 56, 6, 5, BOSS_FLESH_DARK)       # far leg
    frame.rect(40, 56, 52, BOSS_GROUND, BOSS_FLESH_DARK)
    capsule(frame, 33, 46, 31, 56, 7, 5, BOSS_FLESH)            # near leg
    frame.rect(25, 56, 37, BOSS_GROUND, BOSS_FLESH)
    for x in (25, 29, 33):                                       # toe claws
        frame.rect(x - 1, BOSS_GROUND - 1, x, BOSS_GROUND, BOSS_BONE)

    # torso: big hunched mass, lit from the top-left
    frame.ellipse(20 + u, 18 + v, 59 + u, 52 + v, BOSS_FLESH)
    frame.ellipse(24 + u, 19 + v, 46 + u, 34 + v, BOSS_FLESH_LIGHT)
    frame.ellipse(27 + u, 23 + v, 54 + u, 50 + v, BOSS_FLESH)
    frame.ellipse(38 + u, 36 + v, 59 + u, 52 + v, BOSS_FLESH_DARK)    # shaded belly and back

    # obsidian spines along the back
    if look["spines"] == "spines":
        for base_x, height in ((34, 8), (41, 11), (48, 10), (54, 6)):
            bx = base_x + u
            by = 22 + v + (base_x - 34) // 3
            frame.poly([(bx - 3, by + 2), (bx + 3, by + 2), (bx + 2, by - height)], BOSS_STONE)
            frame.line(bx - 1, by + 1, bx + 1, by - height + 3, BOSS_STONE_LIGHT)
    else:
        boss_type_back(frame, look["spines"], u, v, vein)

    # glowing blood veins: branching cracks across chest and belly
    cracks = [
        [(33, 35), (35, 39), (33, 43), (36, 47)],
        [(35, 39), (38, 40)],
        [(44, 31), (46, 35), (44, 39), (47, 43)],
        [(46, 35), (49, 36)],
    ]
    for crack in cracks:
        for (x0, y0), (x1, y1) in zip(crack, crack[1:]):
            frame.line(x0 + u, y0 + v, x1 + u, y1 + v, vein)

    def near_arm():
        boss_arm(frame, (30 + u, 34 + v), (elbow_x + u, elbow_y + v), (hand_x + u, hand_y + v),
                 BOSS_FLESH, BOSS_FLESH_LIGHT, vein)

    if not arm_in_front:
        near_arm()

    if "hood" in look["extras"]:
        boss_type_extra(frame, "hood", u, v, vein)

    # head: low and forward. Flesh jaw underneath, bone skull-mask on top.
    jaw_open = pose.get("jaw", 0)
    jaw_y = 31 + v + jaw_open * 3
    outlined_ellipse(frame, 7 + u, jaw_y - 3, 25 + u, jaw_y + 5, BOSS_FLESH_DARK)    # lower jaw
    if jaw_open:
        frame.rect(9 + u, 30 + v, 21 + u, jaw_y, BOSS_STONE)            # open mouth
        frame.rect(10 + u, 31 + v, 19 + u, jaw_y - 1, vein)            # glowing throat
    for tx in (10, 14, 18):                                            # lower teeth
        frame.px(tx + u, jaw_y - 1, BOSS_BONE)
        frame.px(tx + u, jaw_y - 2, BOSS_BONE)
    outlined_ellipse(frame, 8 + u, 17 + v, 27 + u, 31 + v, BOSS_BONE)     # skull mask
    frame.ellipse(18 + u, 18 + v, 27 + u, 31 + v, BOSS_BONE_DARK)       # mask shade (right side)
    frame.ellipse(9 + u, 18 + v, 22 + u, 30 + v, BOSS_BONE)
    frame.rect(8 + u, 28 + v, 22 + u, 31 + v, BOSS_BONE)               # flat snout edge
    for tx in (9, 12, 15, 18, 21):                                     # upper teeth
        frame.px(tx + u, 32 + v, BOSS_BONE)
    frame.rect(8 + u, 29 + v, 9 + u, 34 + v + jaw_open, BOSS_BONE)    # tusk
    frame.px(13 + u, 29 + v, BOSS_BONE_DARK)                           # nostril slits
    frame.px(16 + u, 29 + v, BOSS_BONE_DARK)
    # eye sockets with glowing eyes; brighter when charging
    for ex in (10, 17):
        frame.rect(ex + u, 22 + v, ex + 3 + u, 25 + v, BOSS_STONE)
        frame.rect(ex + 1 + u, 23 + v, ex + 2 + u, 24 + v, vein)
        frame.px(ex + 1 + u, 23 + v, BOSS_GLOW_HOT)
    frame.line(9 + u, 20 + v, 14 + u, 22 + v, BOSS_STONE)             # angry brows slanting
    frame.line(21 + u, 20 + v, 16 + u, 22 + v, BOSS_STONE)             # down toward the snout
    frame.line(18 + u, 26 + v, 20 + u, 28 + v, BOSS_BONE_DARK)         # crack in the mask
    frame.px(12 + u, 19 + v, WHITE)                                    # shine

    # near horn: thick at the skull, sweeping back then hooking up and forward
    if look["horns"] == "curved":
        boss_horn(frame, (22 + u, 19 + v), (39 + u, 14 + v), (31 + u, 2 + v), 4, BOSS_BONE, BOSS_BONE_DARK)
    else:
        boss_type_horn(frame, look["horns"], True, u, v)

    for extra in look["extras"]:
        if extra != "hood":
            boss_type_extra(frame, extra, u, v, vein)

    if arm_in_front:
        near_arm()


# ---------------------------------------------------------------------------
# BOSS TYPES: one look per boss name in CONFIG.boss.names (plus the treasure
# Hoarder). Each type swaps the boss colours and picks a horn style, what grows
# on its back, and a few extras. The Warden keeps the original look.
#   horns:  curved / stub / straight / ram / forward / double / none
#   spines: spines / thorns / plates / crystals / ribs / helix / sack / bumps / none
#   extras: third_eye, runes, halo, hood, tusks, crown, coins
# ---------------------------------------------------------------------------

# The look draw_boss uses right now (boss_type_animations swaps it)
BOSS_LOOK = {"horns": "curved", "spines": "spines", "extras": []}

BOSS_TYPES = [
    # sheet name, label, colours (flesh dark, flesh, flesh light, bone, bone dark,
    # stone, stone light, glow, glow hot), horns, spines, extras
    ("boss_gutterling", "Gutterling",
     ("#2d3a1f", "#4f6b2e", "#7d9a45", "#d8d3a8", "#9a9468", "#2a2a22", "#4d4b3a", "#b6ff3d", "#eaffb0"),
     "stub", "bumps", []),
    ("boss_warden", "Warden",
     ("#3e0f1d", "#6f1b2d", "#a8324a", "#e8dcc2", "#a69676", "#2c2438", "#544766", "#ff3d6e", "#ffc4d3"),
     "curved", "spines", []),
    ("boss_thornback", "Thornback",
     ("#3b2414", "#6b4223", "#9a6a3a", "#e6d2a0", "#a8946a", "#1f2a1a", "#4a6a3a", "#ff8a2a", "#ffd39a"),
     "straight", "thorns", []),
    ("boss_hexmaw", "Hexmaw",
     ("#241536", "#43266b", "#6c45a3", "#d9d0f0", "#9a8fbf", "#15122b", "#3a3466", "#4de8ff", "#c8f8ff"),
     "ram", "plates", ["third_eye", "runes"]),
    ("boss_ashen_choir", "Ashen Choir",
     ("#2e2b2b", "#5a5552", "#8a837d", "#f2efe6", "#b8b2a4", "#1c1a1a", "#3c3836", "#ffb03a", "#fff0c0"),
     "none", "none", ["hood", "halo"]),
    ("boss_voidtooth", "Voidtooth",
     ("#0e1226", "#1e2850", "#33437a", "#cfe0ff", "#8a9cc4", "#070912", "#252b45", "#5a7bff", "#d0dcff"),
     "forward", "crystals", ["tusks"]),
    ("boss_carrion_king", "Carrion King",
     ("#2a1a24", "#4d3040", "#7a5068", "#efe6d0", "#b0a488", "#1a1418", "#3a3036", "#d8e04a", "#f8ffc0"),
     "curved", "ribs", ["crown"]),
    ("boss_last_gene", "The Last Gene",
     ("#0f2a2a", "#1f5252", "#3a8080", "#e8fff8", "#9ccfc4", "#081818", "#1f3d3d", "#3dffd0", "#d8fff4"),
     "double", "helix", ["third_eye"]),
    ("boss_hoarder", "Gilded Hoarder",
     ("#5a3a0a", "#a8741a", "#e0b040", "#fff4c0", "#c9a860", "#3a2a10", "#6a5428", "#ffe14a", "#fffbd0"),
     "stub", "sack", ["crown", "coins"]),
]

GOLD = hex_rgb("#ffd34a")
GOLD_DARK = hex_rgb("#b8862a")


def boss_type_horn(frame, style, near, u, v):
    """Horn styles other than the Warden's curved ones. near = the front horn."""
    colour = BOSS_BONE if near else BOSS_BONE_DARK
    shade = BOSS_BONE_DARK if near else BOSS_STONE_LIGHT
    dx = 0 if near else 6      # the far horn sits a little further back
    size = 4 if near else 3
    if style == "stub":
        boss_horn(frame, (22 + dx + u, 19 + v), (26 + dx + u, 14 + v), (24 + dx + u, 10 + v), size, colour, shade)
    elif style == "straight":
        boss_horn(frame, (22 + dx + u, 19 + v), (34 + dx + u, 14 + v), (47 + dx + u, 7 + v), size, colour, shade)
    elif style == "ram":
        boss_horn(frame, (22 + dx + u, 18 + v), (40 + dx + u, 4 + v), (32 + dx + u, 24 + v), size + 1, colour, shade)
    elif style == "forward":
        boss_horn(frame, (20 + dx + u, 19 + v), (14 + dx + u, 5 + v), (3 + dx + u, 4 + v), size, colour, shade)
    elif style == "double":
        boss_horn(frame, (22 + dx + u, 19 + v), (36 + dx + u, 14 + v), (32 + dx + u, 3 + v), size, colour, shade)
        boss_horn(frame, (18 + dx + u, 19 + v), (16 + dx + u, 12 + v), (20 + dx + u, 8 + v), size - 1, colour, shade)


def boss_type_back(frame, style, u, v, vein):
    """What grows on the boss's back, instead of the Warden's obsidian spines."""
    if style == "thorns":
        for base_x, height in ((31, 9), (36, 13), (41, 16), (46, 15), (51, 12), (56, 8)):
            bx = base_x + u
            by = 22 + v + (base_x - 31) // 3
            frame.poly([(bx - 2, by + 2), (bx + 2, by + 2), (bx + 1, by - height)], BOSS_STONE)
            frame.line(bx, by + 1, bx + 1, by - height + 2, BOSS_STONE_LIGHT)
            frame.px(bx + 1, by - height, BOSS_BONE)
    elif style == "plates":
        for base_x, height in ((34, 5), (42, 7), (50, 6)):
            bx = base_x + u
            by = 22 + v + (base_x - 34) // 3
            frame.poly([(bx - 4, by + 2), (bx + 4, by + 2), (bx + 3, by - height), (bx - 2, by - height)], BOSS_STONE)
            frame.line(bx - 2, by - height + 1, bx + 2, by - height + 1, BOSS_STONE_LIGHT)
            frame.px(bx, by - 1, vein)
    elif style == "crystals":
        for base_x, height in ((35, 10), (43, 15), (51, 9)):
            bx = base_x + u
            by = 22 + v + (base_x - 35) // 3
            frame.poly([(bx - 3, by + 2), (bx + 3, by + 2), (bx + 2, by - height + 3), (bx, by - height), (bx - 2, by - height + 3)], BOSS_STONE_LIGHT)
            frame.line(bx, by, bx, by - height + 2, vein)
            frame.px(bx - 1, by - height + 3, BOSS_GLOW_HOT)
    elif style == "ribs":
        for base_x in (34, 40, 46, 52):
            bx = base_x + u
            by = 24 + v + (base_x - 34) // 3
            frame.line(bx, by, bx + 2, by - 6, BOSS_BONE)
            frame.line(bx + 2, by - 6, bx + 5, by - 7, BOSS_BONE)
            frame.px(bx + 1, by - 3, BOSS_BONE_DARK)
    elif style == "helix":
        for i in range(14):
            t = i / 13.0
            x = 32 + 24 * t + u
            y = 22 + 10 * t * t + v
            wave = math.sin(t * math.pi * 3) * 3
            frame.px(round(x), round(y - 3 + wave), BOSS_GLOW_HOT if i % 3 == 0 else vein)
            frame.px(round(x), round(y - 3 - wave), BOSS_STONE_LIGHT)
    elif style == "sack":
        # A bulging sack of loot strapped to the back
        sack = hex_rgb("#6a3f1e")
        sack_light = hex_rgb("#9a6232")
        frame.ellipse(37 + u, 7 + v, 61 + u, 31 + v, OUTLINE)
        frame.ellipse(38 + u, 8 + v, 60 + u, 30 + v, sack)
        frame.ellipse(40 + u, 9 + v, 53 + u, 22 + v, sack_light)
        frame.rect(44 + u, 5 + v, 50 + u, 9 + v, sack)
        frame.line(43 + u, 9 + v, 51 + u, 9 + v, GOLD_DARK)
        frame.line(49 + u, 14 + v, 51 + u, 18 + v, sack)      # a patch stitch
        for cx, cy in ((47, 4), (52, 5), (44, 3)):
            frame.ellipse(cx - 2 + u, cy - 1 + v, cx + 2 + u, cy + 1 + v, GOLD)
    elif style == "bumps":
        for bx, by in ((36, 21), (43, 22), (50, 25), (55, 29)):
            frame.ellipse(bx - 3 + u, by - 3 + v, bx + 3 + u, by + 2 + v, BOSS_FLESH_LIGHT)
            frame.px(bx + u, by - 2 + v, vein)


def boss_type_extra(frame, extra, u, v, vein):
    if extra == "third_eye":
        frame.rect(14 + u, 18 + v, 16 + u, 20 + v, BOSS_STONE)
        frame.px(15 + u, 19 + v, vein)
        frame.fx_px(15 + u, 18 + v, BOSS_GLOW_HOT)
    elif extra == "runes":
        for x, y in ((40, 40), (42, 38), (44, 40), (37, 44), (39, 46)):
            frame.px(x + u, y + v, vein)
    elif extra == "halo":
        # A burning ring floating over the head (fx layer, no outline)
        frame.fx_draw.ellipse([9 + u, 8 + v, 27 + u, 13 + v], outline=vein)
        frame.fx_draw.arc([9 + u, 8 + v, 27 + u, 13 + v], 200, 340, fill=BOSS_GLOW_HOT)
    elif extra == "hood":
        # A ragged hood behind the skull mask
        frame.poly([(5 + u, 33 + v), (9 + u, 9 + v), (22 + u, 6 + v), (35 + u, 13 + v), (37 + u, 31 + v)], OUTLINE)
        frame.poly([(6 + u, 32 + v), (10 + u, 10 + v), (22 + u, 7 + v), (34 + u, 14 + v), (36 + u, 30 + v)], BOSS_STONE_LIGHT)
        frame.line(11 + u, 11 + v, 22 + u, 8 + v, BOSS_FLESH_LIGHT)
        for x in (8, 13, 18, 30, 35):
            frame.px(x + u, 33 + v, BOSS_STONE)
    elif extra == "tusks":
        for x in (10, 21):
            frame.line(x + u, 31 + v, x - 2 + u, 38 + v, BOSS_BONE)
            frame.line(x + 1 + u, 31 + v, x - 1 + u, 38 + v, BOSS_BONE_DARK)
            frame.px(x - 3 + u, 39 + v, BOSS_BONE)
    elif extra == "crown":
        frame.rect(10 + u, 14 + v, 23 + u, 17 + v, GOLD_DARK)
        frame.rect(10 + u, 14 + v, 23 + u, 15 + v, GOLD)
        for x in (10, 15, 20):
            frame.poly([(x + u, 14 + v), (x + 3 + u, 14 + v), (x + 1 + u, 10 + v)], GOLD)
        frame.px(16 + u, 16 + v, vein)
    elif extra == "coins":
        for x, y in ((6, 59), (12, 61), (50, 61), (56, 59)):
            frame.fx_draw.ellipse([x - 2, y - 1, x + 2, y + 1], fill=GOLD)
            frame.fx_px(x - 1, y - 1, WHITE)


def boss_type_animations(colours, horns, spines, extras):
    """Draw the full boss animation set with another look, then put the Warden back."""
    names = ["BOSS_FLESH_DARK", "BOSS_FLESH", "BOSS_FLESH_LIGHT", "BOSS_BONE", "BOSS_BONE_DARK",
             "BOSS_STONE", "BOSS_STONE_LIGHT", "BOSS_GLOW", "BOSS_GLOW_HOT"]
    saved_colours = [globals()[name] for name in names]
    saved_look = globals()["BOSS_LOOK"]
    for name, colour in zip(names, colours):
        globals()[name] = hex_rgb(colour)
    globals()["BOSS_LOOK"] = {"horns": horns, "spines": spines, "extras": extras}
    animations = boss_animations()
    for name, colour in zip(names, saved_colours):
        globals()[name] = colour
    globals()["BOSS_LOOK"] = saved_look
    return animations


def boss_area_orb(frame, x, y, radius):
    """The area-attack telegraph: a pulsing blood orb above the head (fx layer)."""
    if radius <= 0:
        return
    frame.fx_draw.ellipse([x - radius - 1, y - radius - 1, x + radius + 1, y + radius + 1], fill=OUTLINE)
    frame.fx_draw.ellipse([x - radius, y - radius, x + radius, y + radius], fill=BOSS_GLOW)
    inner = max(1, radius - 2)
    frame.fx_draw.ellipse([x - inner, y - inner, x + inner, y + inner], fill=BOSS_GLOW_HOT)
    frame.fx_px(x - inner // 2, y - inner // 2, WHITE)


def boss_ground_ring(frame, width, colour):
    """Ellipse on the ground under the boss that grows during the wind-up."""
    if width <= 0:
        return
    cx = 33
    frame.fx_draw.ellipse([cx - width, BOSS_GROUND - 1, cx + width, BOSS_GROUND + 3], outline=colour)


def boss_animations():
    idle = []
    for index, up in enumerate([0, 1, 2, 1]):
        frame = Frame(64)
        draw_boss(frame, {"up": up, "glow": 2 if index == 2 else 1, "arm": (18, 44, 12, 53 - up)})
        idle.append(finish(frame))

    attack = []
    attack_poses = [
        {"lean": 3, "arm": (22, 18, 14, 7), "jaw": 1, "arm_front": True},   # wind-up: fist raised high
        {"lean": -2, "up": 2, "arm": (14, 36, 7, 48), "jaw": 1, "arm_front": True},  # strike: smash forward and down
        {"lean": -2, "up": 3, "arm": (14, 44, 8, 53)},                      # follow-through: fist on the ground
        {"lean": 0, "up": 1, "arm": (17, 44, 11, 53)},                      # recover
    ]
    for index, pose in enumerate(attack_poses):
        frame = Frame(64)
        draw_boss(frame, pose)
        if index == 1:   # swipe arc
            for x, y in [(4, 12), (2, 18), (1, 25), (1, 32), (2, 39)]:
                frame.fx_px(x, y, BOSS_GLOW_HOT)
            for x, y in [(5, 15), (3, 22), (3, 29), (3, 36)]:
                frame.fx_px(x, y, BOSS_GLOW)
        if index == 2:   # impact dust
            for x, y in [(1, 58), (3, 56), (12, 57), (14, 59)]:
                frame.fx_px(x, y, BOSS_BONE_DARK)
        attack.append(finish(frame))

    # area-attack wind-up: crouch, both arms spread, orb grows, veins and ring brighten
    windup = []
    windup_steps = [
        # up, front arm, back arm, orb radius, glow, ring width
        (1, (17, 45, 8, 50), (55, 40, 57, 50), 2, 1, 12),
        (2, (16, 44, 6, 47), (56, 40, 58, 47), 4, 2, 18),
        (3, (16, 43, 5, 44), (56, 39, 58, 44), 6, 3, 24),
        (3, (16, 42, 5, 42), (56, 38, 58, 42), 8, 3, 29),
    ]
    for up, arm, back_arm, orb, glow, ring in windup_steps:
        frame = Frame(64)
        draw_boss(frame, {"up": up, "arm": arm, "back_arm": back_arm, "glow": glow, "jaw": 1 if glow >= 2 else 0})
        boss_area_orb(frame, 38, 9, orb)
        boss_ground_ring(frame, ring, BOSS_GLOW_HOT if glow >= 3 else BOSS_GLOW)
        windup.append(finish(frame))

    # hurt: white flash then red tint, recoiling to the right (away from the party)
    hurt = []
    for ramp, back in [(FLASH_RAMP, 2), (RED_RAMP, 3)]:
        frame = Frame(64)
        draw_boss(frame, {"jaw": 1})
        body = ramp_recolour(shift(frame.body, back, 0), ramp)
        hurt.append(add_outline(body))

    # death: stagger, then the body slumps and melts into a pool of blood, then dissolves
    death = []
    death_steps = [
        # (squash height, widen, pool width, dissolve amount)
        (1.00, 1.00, 0, 0.0),
        (0.86, 1.04, 10, 0.0),
        (0.70, 1.10, 18, 0.0),
        (0.52, 1.16, 24, 0.0),
        (0.40, 1.20, 27, 0.45),
        (0.28, 1.22, 29, 0.8),
    ]
    for index, (height, widen, pool, dissolve) in enumerate(death_steps):
        frame = Frame(64)
        draw_boss(frame, {"lean": 2 if index == 0 else 0, "jaw": 1, "glow": 0 if index > 2 else 1})
        body = frame.body
        if height < 1.0:
            box = body.getbbox()
            part = body.crop(box)
            new_w = int(part.size[0] * widen)
            new_h = max(1, int(part.size[1] * height))
            part = part.resize((new_w, new_h), Image.NEAREST)
            body = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
            body.paste(part, (32 - new_w // 2, BOSS_GROUND + 1 - new_h), part)
        if pool:
            pool_layer = Frame(64)
            pool_layer.ellipse(32 - pool, BOSS_GROUND - 2, 32 + pool, BOSS_GROUND + 2, BOSS_FLESH_DARK)
            pool_layer.ellipse(32 - pool + 4, BOSS_GROUND - 1, 32 + pool - 8, BOSS_GROUND + 1, BOSS_FLESH)
            pool_layer.body.alpha_composite(body)
            body = pool_layer.body
        image = add_outline(body)
        if dissolve > 0:
            image = dissolve_image(image, dissolve, index)
        death.append(image)

    return {
        "idle": idle,
        "attack": attack,
        "areaWindup": windup,
        "hurt": hurt,
        "death": death,
    }


def dissolve_image(image, amount, seed):
    """Remove pixels in an ordered-dither pattern so the body breaks apart, top first."""
    bayer = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]
    result = image.copy()
    pixels = result.load()
    height = result.size[1]
    for y in range(height):
        # higher rows dissolve more than the pool at the bottom
        local = amount * (1.3 - y / height)
        for x in range(result.size[0]):
            if pixels[x, y][3] and bayer[y % 4][(x + seed) % 4] / 16.0 < local:
                pixels[x, y] = (0, 0, 0, 0)
    return result


# ---------------------------------------------------------------------------
# Writing sheets, json, portraits, manifest and preview
# ---------------------------------------------------------------------------

ANIMATION_FPS = {"idle": 5, "attack": 10, "areaWindup": 6, "hurt": 10, "death": 8}
ANIMATION_LOOPS = {"idle": True, "attack": False, "areaWindup": False, "hurt": False, "death": False}

DRAWERS = {
    "tank": tank_animations,
    "melee": warrior_animations,
    "ranged": archer_animations,
    "healer": healer_animations,
}


def save_character(name, animations, frame_size, facing, purpose, manifest):
    order = list(animations.keys())
    frames = []
    table = {}
    for animation in order:
        table[animation] = {
            "start": len(frames),
            "count": len(animations[animation]),
            "fps": ANIMATION_FPS[animation],
            "loop": ANIMATION_LOOPS[animation],
        }
        frames.extend(animations[animation])

    sheet = Image.new("RGBA", (frame_size * len(frames), frame_size), (0, 0, 0, 0))
    for index, image in enumerate(frames):
        sheet.paste(image, (index * frame_size, 0))
    sheet_path = os.path.join(SHEETS, name + ".png")
    sheet.save(sheet_path)

    data = {
        "frameWidth": frame_size,
        "frameHeight": frame_size,
        "facing": facing,
        "animations": table,
    }
    with open(os.path.join(SHEETS, name + ".json"), "w") as handle:
        json.dump(data, handle, indent=2)

    portrait_path = os.path.join(SPRITES, name + ".png")
    animations["idle"][0].save(portrait_path)

    most_colours = 0
    for image in frames:
        colours = set(colour[:3] for count, colour in image.getcolors(100000) if colour[3])
        most_colours = max(most_colours, len(colours))
    print("  %-8s %2d frames, at most %2d colours in one frame" % (name, len(frames), most_colours))

    manifest.append({
        "path": "assets/sheets/" + name + ".png",
        "width": sheet.size[0], "height": sheet.size[1],
        "frameWidth": frame_size, "frameHeight": frame_size,
        "data": "assets/sheets/" + name + ".json",
        "purpose": purpose + " sprite sheet (" + ", ".join(order) + "), faces " + facing,
    })
    manifest.append({
        "path": "assets/sprites/" + name + ".png",
        "width": frame_size, "height": frame_size,
        "purpose": purpose + " portrait for UI cards (first idle frame)",
    })
    return {"name": name, "size": frame_size, "frames": frames, "table": table}


PREVIEW_HTML = """<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Bloodline asset preview</title>
<style>
  body { background: #1d1b26; color: #e8e4f0; font-family: sans-serif; margin: 20px; }
  h2 { margin: 24px 0 8px; font-size: 18px; }
  .row { display: flex; flex-wrap: wrap; gap: 16px; align-items: flex-end; }
  .anim { text-align: center; font-size: 12px; color: #a9a3b8; }
  canvas { background: #3a3648; image-rendering: pixelated; display: block; margin-bottom: 4px; }
  label { font-size: 13px; }
</style>
</head>
<body>
<h1>Bloodline characters</h1>
<label><input type="checkbox" id="light"> light background</label>
<div id="list"></div>
<script>
// Sheet data is written in by tools/make_assets.py so this page works from file://
var SHEETS = __SHEETS__;
var SCALE = 4;
var players = [];

SHEETS.forEach(function (sheet) {
    var title = document.createElement("h2");
    title.textContent = sheet.name + "  (" + sheet.size + "x" + sheet.size + ")";
    document.getElementById("list").appendChild(title);
    var row = document.createElement("div");
    row.className = "row";
    document.getElementById("list").appendChild(row);

    var image = new Image();
    image.src = "sheets/" + sheet.name + ".png";

    Object.keys(sheet.animations).forEach(function (name) {
        var anim = sheet.animations[name];
        var box = document.createElement("div");
        box.className = "anim";
        var canvas = document.createElement("canvas");
        canvas.width = sheet.size * SCALE;
        canvas.height = sheet.size * SCALE;
        box.appendChild(canvas);
        box.appendChild(document.createTextNode(name + " (" + anim.count + " @ " + anim.fps + "fps)"));
        row.appendChild(box);
        players.push({ canvas: canvas, image: image, sheet: sheet, anim: anim });
    });
});

document.getElementById("light").onchange = function () {
    var colour = this.checked ? "#c9c4d6" : "#3a3648";
    players.forEach(function (p) { p.canvas.style.background = colour; });
};

function tick(time) {
    players.forEach(function (p) {
        var ctx = p.canvas.getContext("2d");
        ctx.imageSmoothingEnabled = false;
        ctx.clearRect(0, 0, p.canvas.width, p.canvas.height);
        // non-looping animations hold their last frame for a moment, then replay
        var length = p.anim.count + (p.anim.loop ? 0 : 4);
        var step = Math.floor(time / 1000 * p.anim.fps) % length;
        var frame = p.anim.start + Math.min(step, p.anim.count - 1);
        var s = p.sheet.size;
        ctx.drawImage(p.image, frame * s, 0, s, s, 0, 0, s * SCALE, s * SCALE);
    });
    requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
</script>
</body>
</html>
"""


def write_preview(saved):
    data = []
    for item in saved:
        data.append({"name": item["name"], "size": item["size"], "animations": item["table"]})
    html = PREVIEW_HTML.replace("__SHEETS__", json.dumps(data, indent=2))
    with open(os.path.join(ASSETS, "preview.html"), "w") as handle:
        handle.write(html)


def write_contact_sheet(saved, path):
    """One row per animation: every frame at 4x on a grey tile, then the same frames at 1x."""
    scale = 4
    gap = 4
    label_w = 0
    rows = []
    for item in saved:
        for name, anim in item["table"].items():
            rows.append((item, name, anim))
    most = max(anim["count"] for item, name, anim in rows)
    big_w = max(most * (item["size"] * scale + gap) for item, name, anim in rows)
    small_w = max(anim["count"] * (item["size"] + 2) for item, name, anim in rows)
    total_w = gap + big_w + 24 + small_w + gap
    total_h = gap + sum(item["size"] * scale + gap for item, name, anim in rows)
    sheet = Image.new("RGBA", (total_w, total_h), (60, 56, 74, 255))
    y = gap
    for item, name, anim in rows:
        size = item["size"]
        x = gap
        for index in range(anim["start"], anim["start"] + anim["count"]):
            sheet.paste((110, 106, 128, 255), (x, y, x + size * scale, y + size * scale))
            big = item["frames"][index].resize((size * scale, size * scale), Image.NEAREST)
            sheet.alpha_composite(big, (x, y))
            x += size * scale + gap
        x = gap + big_w + 24
        for index in range(anim["start"], anim["start"] + anim["count"]):
            sheet.paste((110, 106, 128, 255), (x, y, x + size, y + size))
            sheet.alpha_composite(item["frames"][index], (x, y))
            x += size + 2
        y += size * scale + gap
    sheet.save(path)
    print("contact sheet:", path)


def main():
    os.makedirs(SHEETS, exist_ok=True)
    os.makedirs(SPRITES, exist_ok=True)
    manifest = []
    saved = []

    print("Drawing party:")
    for role, label, colour, ai in read_roles():
        drawer = DRAWERS.get(ai)
        if drawer is None:
            print("  warning: no drawing for ai '%s' (role %s), using the warrior body" % (ai, role))
            drawer = warrior_animations
        animations = drawer(role_palette(colour))
        saved.append(save_character(role, animations, 32, "right", label + " party member", manifest))

    print("Drawing boss:")
    saved.append(save_character("boss", boss_animations(), 64, "left", "Boss (The Blood Warden)", manifest))

    print("Drawing boss types:")
    for sheet_name, label, colours, horns, spines, extras in BOSS_TYPES:
        animations = boss_type_animations(colours, horns, spines, extras)
        saved.append(save_character(sheet_name, animations, 64, "left", "Boss type: " + label, manifest))

    manifest.append({"path": "assets/preview.html", "purpose": "open in a browser to see every animation at 4x"})
    with open(os.path.join(ASSETS, "manifest.json"), "w") as handle:
        json.dump({"generatedBy": "tools/make_assets.py", "assets": manifest}, handle, indent=2)
    write_preview(saved)

    if "--contact" in sys.argv:
        write_contact_sheet(saved, sys.argv[sys.argv.index("--contact") + 1])


if __name__ == "__main__":
    main()
