# make_effects.py
# Draws every skill / attack effect for Bloodline as pixel-art sprite sheets.
#
#   python3 tools/make_effects.py            (run from the project root)
#
# Output (only inside assets/effects/):
#   assets/effects/<name>.png        horizontal sprite sheet, frames left to right
#   assets/effects/<name>.json       { frameWidth, frameHeight, frames, fps, loop, anchor }
#   assets/effects/icons/<ability>.png   16x16 ability icons
#   assets/effects/manifest.json     every effect with path, size and purpose
#   assets/effects/preview.html      shows every sheet animating at 4x
#
# Colour rule: party effects are warm / green / blue and bright,
# boss effects are blood-red + violet with a dark core, so the player can
# always tell "ours" from "theirs".
#
# Role colours and the ability list are read from js/config.js, so a new
# ability only needs its stat to have an entry in STAT_STYLES below.

import json
import math
import os
import re
import sys

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "assets", "effects")
ICON_DIR = os.path.join(OUT_DIR, "icons")

OUTLINE = (20, 18, 26, 255)       # #14121a, same outline as the character sprites
CLEAR = (0, 0, 0, 0)

# Every effect we make is recorded here, then written to manifest.json
manifest = []


# ---------------------------------------------------------------------------
# Reading js/config.js
# ---------------------------------------------------------------------------

def read_config():
    path = os.path.join(ROOT, "js", "config.js")
    with open(path, "r", encoding="utf-8") as f:
        text = f.read()

    roles = {}
    for match in re.finditer(r'(\w+):\s*\{\s*label:\s*"([^"]+)",\s*color:\s*"(#[0-9a-fA-F]{6})"', text):
        roles[match.group(1)] = {"label": match.group(2), "color": match.group(3)}

    abilities = {}
    for match in re.finditer(r'(\w+):\s*\{\s*label:\s*"([^"]+)",\s*stat:\s*"(\w+)"', text):
        abilities[match.group(1)] = {"label": match.group(2), "stat": match.group(3)}

    return roles, abilities


# ---------------------------------------------------------------------------
# Colour helpers
# ---------------------------------------------------------------------------

def hex_to_rgb(hex_text):
    hex_text = hex_text.lstrip("#")
    return (int(hex_text[0:2], 16), int(hex_text[2:4], 16), int(hex_text[4:6], 16))


def with_alpha(rgb, alpha=255):
    return (rgb[0], rgb[1], rgb[2], alpha)


def mix(color_a, color_b, amount):
    # amount 0 = color_a, 1 = color_b
    result = []
    for i in range(3):
        result.append(int(round(color_a[i] + (color_b[i] - color_a[i]) * amount)))
    return tuple(result)


def lighter(rgb, amount):
    return mix(rgb, (255, 255, 255), amount)


def darker(rgb, amount):
    return mix(rgb, (20, 18, 26), amount)


def ramp(rgb):
    # 4-step ramp from one base colour: dark, base, light, near-white
    return [darker(rgb, 0.45), rgb, lighter(rgb, 0.45), lighter(rgb, 0.8)]


# Boss palette (shared by every boss effect)
BOSS_CORE = (34, 8, 28)          # almost-black purple centre
BOSS_DARK = (110, 12, 40)        # dried blood
BOSS_RED = (214, 28, 56)         # blood red
BOSS_HOT = (255, 120, 140)       # hot pink-red highlight
BOSS_VIOLET = (150, 52, 220)     # violet rim
BOSS_VIOLET_LIGHT = (214, 150, 255)


# ---------------------------------------------------------------------------
# Pixel drawing helpers (everything is drawn at 1x, no smoothing)
# ---------------------------------------------------------------------------

def new_frame(width, height):
    return Image.new("RGBA", (width, height), CLEAR)


def put(img, x, y, color):
    x = int(round(x))
    y = int(round(y))
    if 0 <= x < img.width and 0 <= y < img.height:
        if len(color) == 3:
            color = with_alpha(color)
        img.putpixel((x, y), color)


def blend_put(img, x, y, color):
    # Paints colour over what is already there (used for soft glows)
    x = int(round(x))
    y = int(round(y))
    if not (0 <= x < img.width and 0 <= y < img.height):
        return
    if len(color) == 3:
        color = with_alpha(color)
    old = img.getpixel((x, y))
    a = color[3] / 255.0
    old_a = old[3] / 255.0
    out_a = a + old_a * (1 - a)
    if out_a <= 0:
        return
    rgb = []
    for i in range(3):
        rgb.append(int(round((color[i] * a + old[i] * old_a * (1 - a)) / out_a)))
    img.putpixel((x, y), (rgb[0], rgb[1], rgb[2], int(round(out_a * 255))))


def angle_of(dx, dy):
    # Screen angle in degrees: 0 = right, 90 = down, -90 = up
    return math.degrees(math.atan2(dy, dx))


def disc(img, cx, cy, radius, color):
    for y in range(img.height):
        for x in range(img.width):
            if (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= radius * radius:
                put(img, x, y, color)


def ring(img, cx, cy, radius, thickness, color, dashes=0, dash_offset=0.0, dash_fill=0.5):
    # A ring of given radius (outer edge) and thickness.
    # dashes > 0 splits it into that many dashes; dash_fill = how much of each slot is drawn.
    for y in range(img.height):
        for x in range(img.width):
            d = math.hypot(x + 0.5 - cx, y + 0.5 - cy)
            if radius - thickness <= d <= radius:
                if dashes > 0:
                    a = (angle_of(x + 0.5 - cx, y + 0.5 - cy) + 360 + dash_offset) % 360
                    slot = 360.0 / dashes
                    if (a % slot) / slot > dash_fill:
                        continue
                put(img, x, y, color)


def plus_sign(img, x, y, size, color, outline=True):
    # A healing "+" centred on (x, y). size 1 = 3x3 plus, size 2 = 5x5 plus
    points = [(x, y)]
    for i in range(1, size + 1):
        points += [(x + i, y), (x - i, y), (x, y + i), (x, y - i)]
    if outline:
        for (px, py) in points:
            for (ox, oy) in [(1, 0), (-1, 0), (0, 1), (0, -1)]:
                if (px + ox, py + oy) not in points:
                    put(img, px + ox, py + oy, OUTLINE)
    for (px, py) in points:
        put(img, px, py, color)


def twinkle(img, x, y, size, color, core=(255, 255, 255)):
    # 4-point star sparkle: a bright centre with arms of length "size"
    for i in range(1, size + 1):
        arm = color if i < size else darker(color, 0.15)
        put(img, x + i, y, arm)
        put(img, x - i, y, arm)
        put(img, x, y + i, arm)
        put(img, x, y - i, arm)
    put(img, x, y, core)


def add_outline(img, color=OUTLINE, min_alpha=100):
    # 1px dark outline around every solid pixel (4-neighbours)
    src = img.copy()
    for y in range(img.height):
        for x in range(img.width):
            if src.getpixel((x, y))[3] >= min_alpha:
                continue
            for (ox, oy) in [(1, 0), (-1, 0), (0, 1), (0, -1)]:
                nx = x + ox
                ny = y + oy
                if 0 <= nx < img.width and 0 <= ny < img.height and src.getpixel((nx, ny))[3] >= min_alpha:
                    img.putpixel((x, y), color)
                    break


# 4x4 Bayer matrix used to dissolve pixels when an effect fades out
BAYER = [
    [0, 8, 2, 10],
    [12, 4, 14, 6],
    [3, 11, 1, 9],
    [15, 7, 13, 5],
]


def dissolve(img, amount):
    # Removes "amount" (0..1) of the pixels in a fixed dither pattern.
    # Fading this way keeps the pixels crisp instead of turning them muddy.
    for y in range(img.height):
        for x in range(img.width):
            if BAYER[y % 4][x % 4] / 16.0 < amount:
                img.putpixel((x, y), CLEAR)


def fade_alpha(img, keep):
    # Multiplies alpha by "keep" (0..1)
    for y in range(img.height):
        for x in range(img.width):
            p = img.getpixel((x, y))
            if p[3] > 0:
                img.putpixel((x, y), (p[0], p[1], p[2], int(p[3] * keep)))


# ---------------------------------------------------------------------------
# Saving sheets
# ---------------------------------------------------------------------------

def save_sheet(name, frames, fps, loop, anchor, purpose, folder=OUT_DIR):
    width = frames[0].width
    height = frames[0].height
    sheet = Image.new("RGBA", (width * len(frames), height), CLEAR)
    for i, frame in enumerate(frames):
        sheet.paste(frame, (i * width, 0))
    sheet.save(os.path.join(folder, name + ".png"))

    info = {
        "frameWidth": width,
        "frameHeight": height,
        "frames": len(frames),
        "fps": fps,
        "loop": loop,
        "anchor": {"x": anchor[0], "y": anchor[1]}
    }
    with open(os.path.join(folder, name + ".json"), "w") as f:
        json.dump(info, f, indent=2)

    rel = os.path.relpath(os.path.join(folder, name + ".png"), os.path.join(ROOT, "assets", "effects"))
    manifest.append({
        "name": name,
        "path": "assets/effects/" + rel.replace(os.sep, "/"),
        "json": "assets/effects/" + rel.replace(os.sep, "/").replace(".png", ".json"),
        "frameWidth": width,
        "frameHeight": height,
        "frames": len(frames),
        "fps": fps,
        "loop": loop,
        "anchor": {"x": anchor[0], "y": anchor[1]},
        "purpose": purpose
    })
    return sheet


# ---------------------------------------------------------------------------
# PARTY EFFECTS
# ---------------------------------------------------------------------------

def make_warrior_slash(role_rgb):
    # A crescent sword swipe that swings clockwise around the hand (the anchor),
    # from above the warrior, through the front (right), to below.
    # The game flips it horizontally when the warrior faces left.
    size = 48
    pivot = (10, 24)
    colors = ramp(role_rgb)
    # head = leading edge angle, tail = trailing end angle, per frame (degrees)
    heads = [-55, 0, 50, 80, 84, 86]
    tails = [-100, -100, -75, -20, 30, 60]
    outer = [20, 23, 24, 24, 23, 22]
    frames = []
    for f in range(6):
        img = new_frame(size, size)
        span = heads[f] - tails[f]
        for y in range(size):
            for x in range(size):
                dx = x + 0.5 - pivot[0]
                dy = y + 0.5 - pivot[1]
                d = math.hypot(dx, dy)
                a = angle_of(dx, dy)
                if a < tails[f] or a > heads[f]:
                    continue
                t = (a - tails[f]) / span          # 0 at tail, 1 at the leading edge
                thick = 2 + 9 * t                   # crescent: thin tail, fat head
                if f == 0:
                    thick = 2 + 4 * t
                if f >= 4:
                    thick = thick * 0.55
                if not (outer[f] - thick <= d <= outer[f]):
                    continue
                edge = (outer[f] - d) / max(thick, 1)    # 0 = outer edge, 1 = inner edge
                if t > 0.85 and f <= 3:
                    col = colors[3]                      # white-hot leading edge
                elif edge < 0.3:
                    col = colors[2]                      # bright outer rim (the blade path)
                elif t > 0.35:
                    col = colors[1]
                else:
                    col = colors[0]
                put(img, x, y, col)
        # Short speed lines behind the arc on the strong frames
        if f in (1, 2, 3):
            for k in range(3):
                a = math.radians(tails[f] + 6 + k * 8)
                r = outer[f] + 2
                put(img, pivot[0] + math.cos(a) * r, pivot[1] + math.sin(a) * r, colors[2])
        # A glint at the very tip of the swing
        if f in (1, 2):
            a = math.radians(heads[f])
            tip = (pivot[0] + math.cos(a) * (outer[f] - 2), pivot[1] + math.sin(a) * (outer[f] - 2))
            twinkle(img, tip[0], tip[1], 2, colors[3])
        add_outline(img)
        if f == 5:
            dissolve(img, 0.4)
        frames.append(img)
    save_sheet("warrior_slash", frames, 18, False, pivot,
               "Warrior melee swipe. Anchor = sword hand; flip horizontally when facing left.")


def make_tank_bash(role_rgb):
    # Shield impact: a hard white-blue starburst, then a "taunt shout"
    # ring that pushes outwards with little sound chevrons.
    size = 48
    c = (24, 24)
    colors = ramp(role_rgb)
    frames = []
    for f in range(6):
        img = new_frame(size, size)

        # Taunt ring (starts on frame 1 and expands)
        if f >= 1:
            r = 9 + (f - 1) * 3.6
            thick = 3 if f < 4 else 2
            ring(img, c[0], c[1], r, thick, colors[1])
            ring(img, c[0], c[1], r, 1, colors[2])
            # Shout chevrons ")" on both sides and "^" on top
            if f in (2, 3, 4):
                off = r + 3
                for i in range(-2, 3):
                    put(img, c[0] + off - abs(i) * 0.5, c[1] + i, colors[3])
                    put(img, c[0] - off + abs(i) * 0.5, c[1] + i, colors[3])
                    put(img, c[0] + i, c[1] - off + abs(i) * 0.5, colors[3])

        # Impact starburst (frames 0-2): 8 spikes, long ones on the axes
        if f <= 2:
            spike_len = [7, 10, 6][f]
            for k in range(8):
                a = math.radians(k * 45 + 22.5 * (f % 2))
                length = spike_len if k % 2 == 0 else spike_len * 0.6
                for s in range(int(length) + 1):
                    col = colors[3] if s < length * 0.5 else colors[2]
                    put(img, c[0] + math.cos(a) * s, c[1] + math.sin(a) * s, col)
            disc(img, c[0], c[1], [3.5, 4.5, 2.5][f], (255, 255, 255))

        # Shield-shaped flash on the hit frame (a small kite shield in the middle)
        if f == 1:
            for y in range(-5, 6):
                half = 4 if y < 1 else max(0, 4 - (y - 0))
                for x in range(-half, half + 1):
                    put(img, c[0] + x, c[1] + y, colors[3] if abs(x) < half else colors[1])

        # "!" taunt mark above the impact
        if f in (2, 3):
            top = 1
            for y in range(4):
                put(img, c[0], top + y, (255, 255, 255))
            put(img, c[0], top + 5, (255, 255, 255))

        add_outline(img)
        if f == 5:
            dissolve(img, 0.45)
        frames.append(img)
    save_sheet("tank_bash", frames, 16, False, c,
               "Tank shield bash impact + taunt shout ring. Anchor = impact point.")


def make_archer_arrow(role_rgb):
    # 16x8 arrow pointing right (game rotates it to the flight direction).
    colors = ramp(role_rgb)
    wood = (150, 98, 52)
    wood_light = (196, 140, 80)
    steel = (200, 210, 220)
    frames = []
    for f in range(2):
        img = new_frame(16, 8)
        # Shaft
        for x in range(3, 12):
            put(img, x, 4, wood)
            put(img, x, 3, wood_light)
        # Arrow head (triangle)
        put(img, 12, 2, steel)
        put(img, 12, 3, (255, 255, 255))
        put(img, 12, 4, steel)
        put(img, 12, 5, darker(steel, 0.3))
        put(img, 13, 3, (255, 255, 255))
        put(img, 13, 4, steel)
        put(img, 14, 3, steel if f == 0 else (255, 255, 255))
        put(img, 14, 4, darker(steel, 0.2))
        # Fletching in the archer's colour
        put(img, 1, 1, colors[1])
        put(img, 2, 2, colors[2])
        put(img, 3, 2, colors[1])
        put(img, 1, 6, colors[0])
        put(img, 2, 5, colors[1])
        put(img, 3, 5, colors[0])
        put(img, 2, 3, colors[2])
        put(img, 2, 4, colors[1])
        add_outline(img)
        # Shimmer: a short green streak behind the arrow on frame 1
        if f == 1:
            put(img, 0, 3, with_alpha(colors[2], 160))
            put(img, 0, 4, with_alpha(colors[1], 120))
        frames.append(img)
    save_sheet("archer_arrow", frames, 12, True, (8, 4),
               "Archer arrow projectile, points right; rotate to velocity.")


def make_arrow_hit(role_rgb):
    size = 24
    c = (12, 12)
    colors = ramp(role_rgb)
    frames = []
    for f in range(4):
        img = new_frame(size, size)
        # Splinter lines flying out (wood + green)
        lengths = [4, 7, 9, 10]
        for k in range(6):
            a = math.radians(k * 60 + 15)
            start = [0, 2, 5, 7][f]
            for s in range(start, lengths[f]):
                col = colors[2] if k % 2 == 0 else (196, 140, 80)
                put(img, c[0] + math.cos(a) * s, c[1] + math.sin(a) * s, col)
        # Bright core
        if f <= 1:
            twinkle(img, c[0], c[1], [3, 4][f], colors[3])
            disc(img, c[0], c[1], [2, 1.5][f], (255, 255, 255))
        if f == 2:
            ring(img, c[0], c[1], 5, 1, colors[2])
        add_outline(img)
        if f == 3:
            dissolve(img, 0.4)
        frames.append(img)
    save_sheet("arrow_hit", frames, 16, False, c, "Arrow impact spark on the boss.")


def make_healer_cast(role_rgb):
    # Staff glow: a pulsing golden orb with rotating twinkles and a green
    # inner light. Anchor = staff tip.
    size = 32
    c = (16, 16)
    gold = ramp(role_rgb)
    green = ramp((90, 230, 120))
    frames = []
    for f in range(4):
        img = new_frame(size, size)
        pulse = [0, 1, 2, 1][f]
        # Soft halo (low-alpha rings)
        ring(img, c[0], c[1], 8 + pulse, 1, gold[1], dashes=16, dash_fill=0.5, dash_offset=f * 11)
        ring(img, c[0], c[1], 6.5 + pulse, 1, gold[2], dashes=24, dash_fill=0.5, dash_offset=-f * 7)
        # Orb
        disc(img, c[0], c[1], 4.5 + pulse * 0.5, gold[1])
        disc(img, c[0] - 0.5, c[1] - 0.5, 3, gold[3])
        disc(img, c[0] - 1, c[1] - 1, 1.5, (255, 255, 255))
        put(img, c[0] + 1, c[1] + 1, green[2])
        # Rotating twinkles around it
        for k in range(4):
            a = math.radians(k * 90 + f * 22.5)
            r = 11 + pulse
            px = c[0] + math.cos(a) * r
            py = c[1] + math.sin(a) * r
            if k % 2 == 0:
                twinkle(img, px, py, 2, gold[2])
            else:
                twinkle(img, px, py, 1, green[2], core=green[3])
        frames.append(img)
    save_sheet("healer_cast", frames, 8, True, c,
               "Healer staff glow while casting. Anchor = staff tip.")


def make_heal_orb(role_rgb):
    # 16x16 healing orb projectile: gold shell, green core, white plus.
    size = 16
    c = (8, 8)
    gold = ramp(role_rgb)
    green = ramp((90, 230, 120))
    frames = []
    for f in range(4):
        img = new_frame(size, size)
        r = [4.5, 5, 5.5, 5][f]
        disc(img, c[0], c[1], r, gold[1])
        disc(img, c[0], c[1], r - 1.2, green[1])
        disc(img, c[0] - 0.5, c[1] - 0.5, r - 2.4, green[2])
        # White plus in the middle
        plus_sign(img, c[0], c[1], 1, (255, 255, 255), outline=False)
        # Top-left highlight
        put(img, c[0] - 3, c[1] - 2, gold[3])
        put(img, c[0] - 2, c[1] - 3, gold[3])
        add_outline(img)
        # One orbiting sparkle
        a = math.radians(f * 90 - 45)
        put(img, c[0] + math.cos(a) * 7, c[1] + math.sin(a) * 7, gold[3])
        frames.append(img)
    save_sheet("heal_orb", frames, 10, True, c, "Heal projectile from healer to ally.")


def make_heal_land(role_rgb):
    # Rising green-gold sparkles and plus signs on the healed ally.
    size = 32
    gold = ramp(role_rgb)
    green = ramp((90, 230, 120))
    anchor = (16, 24)      # the ally's feet / body centre sits here
    # (x, start_y, speed, kind, delay)   kind: 0 = plus, 1 = twinkle, 2 = dot
    risers = [
        (10, 26, 3.0, 0, 0),
        (21, 25, 3.5, 0, 1),
        (16, 22, 3.2, 0, 2),
        (6, 22, 2.5, 1, 0),
        (26, 21, 2.8, 1, 1),
        (13, 18, 2.2, 2, 0),
        (19, 18, 2.6, 2, 2),
        (24, 27, 3.0, 2, 1),
    ]
    frames = []
    for f in range(6):
        img = new_frame(size, size)
        # Ground ring under the ally (ellipse) on the first frames
        if f <= 3:
            rx = 9 + f * 2
            ry = 3 + f * 0.5
            col = green[2] if f < 2 else green[1]
            for step in range(90):
                a = math.radians(step * 4)
                put(img, anchor[0] + math.cos(a) * rx, anchor[1] + 3 + math.sin(a) * ry, col)
        # Risers
        for (x, start_y, speed, kind, delay) in risers:
            step = f - delay
            if step < 0:
                continue
            y = start_y - step * speed
            if y < 1:
                continue
            if kind == 0:
                col = green[2] if step < 2 else gold[2]
                plus_sign(img, x, y, 2 if step < 2 else 1, col)
                put(img, x, y, (255, 255, 255))
            elif kind == 1:
                twinkle(img, x, y, 2 if step < 3 else 1, gold[2], core=gold[3])
            else:
                put(img, x, y, gold[3])
        if f == 5:
            dissolve(img, 0.35)
        frames.append(img)
    save_sheet("heal_land", frames, 10, False, anchor,
               "Heal received: rising plus signs and sparkles. Anchor = ally centre-bottom.")


def make_hit_spark():
    # Generic neutral hit (contact damage, any melee hit). White / pale yellow.
    size = 24
    c = (12, 12)
    white = (255, 255, 255)
    pale = (255, 240, 180)
    warm = (255, 196, 90)
    frames = []
    for f in range(4):
        img = new_frame(size, size)
        if f == 0:
            disc(img, c[0], c[1], 3.5, white)
            twinkle(img, c[0], c[1], 6, pale)
        elif f == 1:
            # Big star with diagonal rays
            twinkle(img, c[0], c[1], 9, pale)
            for s in range(1, 6):
                for (sx, sy) in [(1, 1), (-1, 1), (1, -1), (-1, -1)]:
                    put(img, c[0] + sx * s, c[1] + sy * s, warm if s > 3 else pale)
            disc(img, c[0], c[1], 2.5, white)
        elif f == 2:
            ring(img, c[0], c[1], 8, 2, pale, dashes=8, dash_fill=0.55)
            for (sx, sy) in [(1, 1), (-1, 1), (1, -1), (-1, -1)]:
                put(img, c[0] + sx * 7, c[1] + sy * 7, warm)
        else:
            ring(img, c[0], c[1], 10, 1, warm, dashes=8, dash_fill=0.35, dash_offset=20)
        add_outline(img)
        frames.append(img)
    save_sheet("hit_spark", frames, 20, False, c, "Generic hit spark (melee hits, contact damage).")


def make_death_poof():
    # Smoke puff + a small soul wisp floating up. Neutral grey-lavender.
    size = 32
    c = (16, 18)
    smoke_dark = (98, 94, 112)
    smoke = (158, 154, 172)
    smoke_light = (214, 212, 224)
    soul = (230, 240, 255)
    # Puffs: (angle, distance per frame, radius)
    puffs = [(0, 1.8, 4), (60, 1.6, 3.5), (120, 1.8, 4), (180, 1.7, 4), (240, 1.6, 3.5), (300, 1.8, 4), (270, 2.2, 4.5)]
    frames = []
    for f in range(6):
        img = new_frame(size, size)
        if f == 0:
            disc(img, c[0], c[1], 5, smoke_light)
            disc(img, c[0], c[1], 3, (255, 255, 255))
        else:
            for (a_deg, speed, radius) in puffs:
                a = math.radians(a_deg)
                dist = 3 + speed * f * 1.4
                px = c[0] + math.cos(a) * dist
                py = c[1] + math.sin(a) * dist - f * 0.6       # smoke drifts up
                r = radius - max(0, f - 3) * 0.9
                if r <= 0.5:
                    continue
                disc(img, px, py, r, smoke_dark)
                disc(img, px - 0.7, py - 0.7, r - 1, smoke)
                disc(img, px - 1.2, py - 1.2, max(r - 2.5, 0.6), smoke_light)
        # Soul wisp rising from frame 2
        if f >= 2:
            wy = c[1] - 4 - (f - 2) * 3
            put(img, c[0], wy, soul)
            put(img, c[0] - 1, wy + 1, soul)
            put(img, c[0] + 1, wy + 1, soul)
            put(img, c[0], wy + 1, (255, 255, 255))
            put(img, c[0], wy + 2, smoke_light)
            put(img, c[0] + (1 if f % 2 else -1), wy + 3, smoke)
        add_outline(img)
        if f == 4:
            dissolve(img, 0.25)
        if f == 5:
            dissolve(img, 0.55)
        frames.append(img)
    save_sheet("death_poof", frames, 12, False, c, "Party member (or boss) death: smoke puff and soul wisp.")


# ---------------------------------------------------------------------------
# ABILITY AURAS AND ICONS
# ---------------------------------------------------------------------------
# One entry per stat. A new ability for one of these stats needs nothing new;
# a new stat needs a new entry here (colour + aura + icon function).

def aura_shield(img, f, colors, c):
    # hp: a hexagonal shield shell that snaps in around the fighter
    r = [8, 14, 18, 19, 19, 20][f]
    pts = []
    for k in range(6):
        a = math.radians(k * 60 - 90)
        pts.append((c[0] + math.cos(a) * r, c[1] + math.sin(a) * r))
    draw = ImageDraw.Draw(img)
    draw.line(pts + [pts[0]], fill=with_alpha(colors[1]), width=2)
    # Gold corner studs: a warm accent so the red shield reads as a party buff, not a boss attack
    for (px, py) in pts:
        put(img, px, py, (255, 214, 110))
        put(img, px + 1, py, (255, 214, 110))
    # Inner cross pattern on the middle frames (hex-cell look)
    if f in (2, 3):
        inner = []
        for k in range(6):
            a = math.radians(k * 60 - 90)
            inner.append((c[0] + math.cos(a) * r * 0.55, c[1] + math.sin(a) * r * 0.55))
        draw.line(inner + [inner[0]], fill=with_alpha(colors[2], 200), width=1)
    # Glint running along the top-left edge (top-left light source)
    if 1 <= f <= 3:
        a0 = pts[4]
        a1 = pts[5]
        for i in range(4):
            t = (f - 1) * 0.3 + i * 0.06
            put(img, a0[0] + (a1[0] - a0[0]) * t, a0[1] + (a1[1] - a0[1]) * t, (255, 255, 255))


def aura_flame(img, f, colors, c):
    # power: a ring of flame tongues licking upwards
    base_r = [9, 13, 15, 16, 16, 16][f]
    # Glowing ground ellipse the flames stand on
    for step in range(90):
        a = math.radians(step * 4)
        put(img, c[0] + math.cos(a) * base_r, c[1] + 4 + math.sin(a) * base_r * 0.55, colors[0])
    # Flame tongues; draw the back ones first so front ones overlap them
    tongues = []
    for k in range(8):
        a = math.radians(k * 45 + f * 9)
        tongues.append((math.sin(a), a, k))
    tongues.sort()
    for (_, a, k) in tongues:
        bx = c[0] + math.cos(a) * base_r
        by = c[1] + 4 + math.sin(a) * base_r * 0.55
        height = [3, 7, 10, 9, 7, 5][f] + ((k * 5 + f) % 3)
        for h in range(height):
            t = h / max(height - 1, 1)       # 0 at the base, 1 at the tip
            width = 3 if t < 0.4 else (2 if t < 0.75 else 1)
            wobble = math.sin(t * 3.0 + k + f * 1.3) * 1.2 * t
            for w in range(width):
                if t < 0.3:
                    col = colors[3] if w == 1 else colors[2]
                elif t < 0.7:
                    col = colors[2] if w == 0 else colors[1]
                else:
                    col = colors[1]
                put(img, bx + wobble + w - 1, by - h, col)
    # Embers rising
    for k in range(5):
        ex = c[0] - 14 + k * 7
        ey = c[1] + 8 - f * 4 - (k % 2) * 3
        if f >= 1:
            put(img, ex, ey, colors[3])


def aura_wind(img, f, colors, c):
    # speed: curved wind streaks circling the fighter
    for k in range(4):
        a0 = k * 90 + f * 40
        r = [9, 13, 16, 17, 18, 19][f] - (k % 2) * 2
        length = [30, 55, 70, 70, 55, 40][f]
        for s in range(int(length)):
            a = math.radians(a0 + s)
            t = s / length
            col = colors[3] if t > 0.75 else (colors[2] if t > 0.35 else colors[1])
            put(img, c[0] + math.cos(a) * r, c[1] + math.sin(a) * r * 0.8, col)
            if t > 0.3:
                put(img, c[0] + math.cos(a) * (r - 1), c[1] + math.sin(a) * (r - 1) * 0.8, darker(col, 0.15))
    # Horizontal speed dashes
    if 1 <= f <= 4:
        for k in range(3):
            y = c[1] - 6 + k * 6
            x0 = c[0] - 20 + ((f * 5 + k * 7) % 10)
            for s in range(5):
                put(img, x0 + s, y, colors[2] if s > 1 else colors[1])


def aura_reticle(img, f, colors, c):
    # range: a targeting reticle that closes in and locks on
    r = [20, 17, 14, 13, 13, 13][f]
    ring(img, c[0], c[1], r, 2, colors[1], dashes=4, dash_fill=0.6, dash_offset=f * 15 + 18)
    ring(img, c[0], c[1], r - 4, 1, colors[2], dashes=8, dash_fill=0.4, dash_offset=-f * 10)
    # Cross-hair ticks
    for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)]:
        for s in range(r - 1, r + 4):
            put(img, c[0] + dx * s, c[1] + dy * s, colors[3])
    # Corner brackets on the lock frames
    if f >= 3:
        k = r + 3
        for (sx, sy) in [(1, 1), (-1, 1), (1, -1), (-1, -1)]:
            for s in range(3):
                put(img, c[0] + sx * k - sx * s, c[1] + sy * k, colors[3])
                put(img, c[0] + sx * k, c[1] + sy * k - sy * s, colors[3])


def aura_generic(img, f, colors, c):
    # Fallback for a stat with no style yet: a plain expanding sparkle ring
    ring(img, c[0], c[1], 8 + f * 2.5, 2, colors[1])
    for k in range(6):
        a = math.radians(k * 60 + f * 10)
        twinkle(img, c[0] + math.cos(a) * (8 + f * 2.5), c[1] + math.sin(a) * (8 + f * 2.5), 1, colors[2])


def icon_shield(img, colors):
    # Heater shield with a heart-red cross
    for y in range(2, 14):
        if y < 9:
            half = 5
        else:
            half = 5 - (y - 8)
        for x in range(8 - half, 8 + half):
            put(img, x, y, colors[1])
    for y in range(3, 12):
        put(img, 7, y, colors[3])
        put(img, 8, y, colors[2])
    for x in range(4, 12):
        put(img, x, 6, colors[3])
    put(img, 4, 3, colors[3])
    put(img, 4, 4, colors[2])
    for y in range(9, 13):
        put(img, 11 - (y - 9), y, colors[0])


def icon_flame(img, colors):
    # Flame: outer orange, inner yellow, white heart
    shape = [
        "......o.........",
        "......oo........",
        ".....ooo........",
        ".....oyoo.......",
        "....ooyyo..o....",
        "...ooyyyoo.oo...",
        "...oyyyyyooo....",
        "..ooyywyyyoo....",
        "..oyywwwyyyo....",
        "..oyywwwwyyo....",
        "..ooywwwwyoo....",
        "...oyywwyyo.....",
        "....oyyyyo......",
        ".....oooo.......",
    ]
    pal = {"o": colors[1], "y": colors[2], "w": colors[3]}
    for y, row in enumerate(shape):
        for x, ch in enumerate(row):
            if ch in pal:
                put(img, x + 1, y + 1, pal[ch])


def icon_wind(img, colors):
    # Three swoosh lines + a winged dash
    lines = [(3, 4, 9), (2, 8, 11), (4, 12, 8)]
    for (x0, y, length) in lines:
        for s in range(length):
            put(img, x0 + s, y, colors[2] if s < length - 2 else colors[3])
        # curl at the end of each line
        put(img, x0 + length, y - 1, colors[1])
        put(img, x0 + length + 1, y - 2, colors[1])
        put(img, x0 + length, y - 3, colors[1])
    put(img, 1, 8, colors[1])


def icon_reticle(img, colors):
    ring(img, 8, 8, 6.5, 1.5, colors[1])
    for s in range(1, 5):
        put(img, 8, s - 1 + 0, colors[2])
        put(img, 8, 16 - s, colors[2])
        put(img, s - 1, 8, colors[2])
        put(img, 16 - s, 8, colors[2])
    put(img, 8, 8, colors[3])
    put(img, 7, 8, colors[2])
    put(img, 9, 8, colors[2])
    put(img, 8, 7, colors[2])
    put(img, 8, 9, colors[2])


def icon_generic(img, colors):
    twinkle(img, 8, 8, 5, colors[1], core=colors[3])
    disc(img, 8, 8, 2, colors[2])


STAT_STYLES = {
    "hp":    {"color": (236, 52, 78),   "aura": aura_shield,  "icon": icon_shield,  "look": "red shield shell"},
    "power": {"color": (255, 130, 40),  "aura": aura_flame,   "icon": icon_flame,   "look": "orange flames"},
    "speed": {"color": (70, 220, 240),  "aura": aura_wind,    "icon": icon_wind,    "look": "cyan wind lines"},
    "range": {"color": (196, 110, 255), "aura": aura_reticle, "icon": icon_reticle, "look": "purple target reticle"},
}
GENERIC_STYLE = {"color": (230, 230, 240), "aura": aura_generic, "icon": icon_generic, "look": "white sparkle ring"}


def make_ability_effects(abilities):
    for key, ability in abilities.items():
        style = STAT_STYLES.get(ability["stat"], GENERIC_STYLE)
        colors = ramp(style["color"])
        c = (24, 24)
        frames = []
        for f in range(6):
            img = new_frame(48, 48)
            style["aura"](img, f, colors, c)
            add_outline(img)
            if f == 4:
                dissolve(img, 0.25)
            if f == 5:
                dissolve(img, 0.55)
            frames.append(img)
        save_sheet("aura_" + key, frames, 10, False, c,
                   ability["label"] + " (" + ability["stat"] + ") activation aura at fight start: " + style["look"] + ".")

        icon = new_frame(16, 16)
        style["icon"](icon, colors)
        add_outline(icon)
        icon.save(os.path.join(ICON_DIR, key + ".png"))
        manifest.append({
            "name": "icon_" + key,
            "path": "assets/effects/icons/" + key + ".png",
            "frameWidth": 16,
            "frameHeight": 16,
            "frames": 1,
            "purpose": ability["label"] + " ability icon (" + ability["stat"] + ")."
        })


# ---------------------------------------------------------------------------
# BOSS EFFECTS (blood-red + violet, dark core)
# ---------------------------------------------------------------------------

def make_boss_bolt():
    # Round so it needs no rotation: dark core, red shell, flickering violet spikes.
    size = 16
    c = (8, 8)
    frames = []
    for f in range(4):
        img = new_frame(size, size)
        # Violet flicker spikes (rotate 45 degrees per frame)
        for k in range(4):
            a = math.radians(k * 90 + f * 22.5)
            for s in range(4, 8):
                col = BOSS_VIOLET if s < 6 else BOSS_VIOLET_LIGHT
                put(img, c[0] + math.cos(a) * s, c[1] + math.sin(a) * s, col)
        disc(img, c[0], c[1], 4.6, BOSS_RED)
        disc(img, c[0], c[1], 3, BOSS_DARK)
        disc(img, c[0], c[1], 1.6, BOSS_CORE)
        # Hot highlight (top-left light)
        put(img, c[0] - 3, c[1] - 2, BOSS_HOT)
        put(img, c[0] - 2, c[1] - 3, BOSS_HOT)
        put(img, c[0] - 2, c[1] - 2, (255, 200, 210))
        add_outline(img)
        frames.append(img)
    save_sheet("boss_bolt", frames, 12, True, c, "Boss projectile (round, no rotation needed).")


def make_boss_bolt_hit():
    size = 32
    c = (16, 16)
    frames = []
    for f in range(4):
        img = new_frame(size, size)
        # Jagged shards (triangles pointing out)
        reach = [6, 11, 14, 15][f]
        start = [0, 3, 8, 11][f]
        for k in range(7):
            a = math.radians(k * (360 / 7) + 10)
            for s in range(start, reach):
                col = BOSS_RED if s < reach - 3 else BOSS_VIOLET
                put(img, c[0] + math.cos(a) * s, c[1] + math.sin(a) * s, col)
                if s < reach - 4:
                    put(img, c[0] + math.cos(a + 0.12) * s, c[1] + math.sin(a + 0.12) * s, BOSS_DARK)
        # Dark core splash
        if f <= 1:
            disc(img, c[0], c[1], [5, 6][f], BOSS_RED)
            disc(img, c[0], c[1], [3.5, 4][f], BOSS_CORE)
            if f == 0:
                disc(img, c[0], c[1], 1.5, BOSS_HOT)
        if f == 2:
            ring(img, c[0], c[1], 9, 2, BOSS_VIOLET, dashes=7, dash_fill=0.6)
        add_outline(img)
        if f == 3:
            dissolve(img, 0.45)
        frames.append(img)
    save_sheet("boss_bolt_hit", frames, 16, False, c, "Boss projectile impact on a party member.")


def make_shockwave_telegraph():
    # Ground warning circle that fills up over the 0.6s telegraph (6 frames @ 10fps).
    # Drawn at radius 62 inside 128x128; the game scales it to 2*aoeSize.
    # Thick dashes so it still reads when shrunk to 0.3x.
    size = 128
    c = (64, 64)
    outer = 62
    frames = []
    for f in range(6):
        img = new_frame(size, size)
        progress = (f + 1) / 6.0
        # Low-alpha fill across the whole circle (danger zone)
        disc(img, c[0], c[1], outer - 2, with_alpha(BOSS_RED, 38))
        # Brighter fill that grows from the centre as the hit comes closer
        fill_r = (outer - 6) * progress
        disc(img, c[0], c[1], fill_r, with_alpha(BOSS_RED, 60 + int(45 * progress)))
        # Edge of the growing fill
        if f < 5:
            ring(img, c[0], c[1], fill_r, 2, with_alpha(BOSS_HOT, 170))
        # Thick dashed outer ring, dashes creep round; solid on the last frame
        ring_col = BOSS_RED if f < 4 else BOSS_HOT
        if f < 5:
            ring(img, c[0], c[1], outer, 7, with_alpha(OUTLINE, 220), dashes=12, dash_fill=0.62, dash_offset=f * 5)
            ring(img, c[0], c[1], outer - 1, 5, ring_col, dashes=12, dash_fill=0.58, dash_offset=f * 5 + 0.6)
        else:
            ring(img, c[0], c[1], outer, 7, with_alpha(OUTLINE, 220))
            ring(img, c[0], c[1], outer - 1, 5, BOSS_HOT)
        # Violet inner guide ring
        ring(img, c[0], c[1], outer - 9, 2, with_alpha(BOSS_VIOLET, 200), dashes=24, dash_fill=0.5, dash_offset=-f * 4)
        # Warning chevrons at the 4 points, pointing inward
        for k in range(4):
            a = math.radians(k * 90 + 45)
            mx = c[0] + math.cos(a) * (outer - 18)
            my = c[1] + math.sin(a) * (outer - 18)
            for s in range(-4, 5):
                # a "V" pointing at the centre
                perp = a + math.pi / 2
                back = 3 - abs(s) * 0.75
                px = mx + math.cos(perp) * s + math.cos(a) * back
                py = my + math.sin(perp) * s + math.sin(a) * back
                for w in range(3):
                    put(img, px - math.cos(a) * w, py - math.sin(a) * w, BOSS_HOT if f % 2 == 0 else BOSS_VIOLET_LIGHT)
        frames.append(img)
    save_sheet("shockwave_telegraph", frames, 10, False, c,
               "Boss shockwave warning circle, 0.6s. Scale the frame to (2*aoeSize)/124 (circle radius is 62px).")


def make_shockwave_blast():
    # Expanding ring explosion, 6 frames at 20fps = 0.3s (matches the ring visuals in battle.js).
    size = 128
    c = (64, 64)
    frames = []
    radii = [18, 32, 44, 53, 59, 62]
    thick = [14, 12, 10, 7, 5, 3]
    for f in range(6):
        img = new_frame(size, size)
        r = radii[f]
        t = thick[f]
        # Ground flash on the first frames
        if f == 0:
            disc(img, c[0], c[1], r, with_alpha(BOSS_HOT, 230))
            disc(img, c[0], c[1], r * 0.5, (255, 230, 240))
        # Ring with a hot inner edge, red body and violet outer edge
        for y in range(size):
            for x in range(size):
                d = math.hypot(x + 0.5 - c[0], y + 0.5 - c[1])
                if r - t <= d <= r:
                    e = (r - d) / t          # 0 outer edge .. 1 inner edge
                    if e < 0.22:
                        col = BOSS_VIOLET_LIGHT if f < 3 else BOSS_VIOLET
                    elif e < 0.45:
                        col = BOSS_HOT if f < 3 else BOSS_RED
                    elif e < 0.8:
                        col = BOSS_RED
                    else:
                        col = BOSS_DARK
                    put(img, x, y, col)
        # Debris chunks thrown outward
        if 1 <= f <= 4:
            for k in range(12):
                a = math.radians(k * 30 + 9)
                dist = r + 2 + (k % 3) * 2
                for (ox, oy) in [(0, 0), (1, 0), (0, 1), (1, 1)]:
                    put(img, c[0] + math.cos(a) * dist + ox, c[1] + math.sin(a) * dist + oy,
                        BOSS_DARK if (k % 2) else BOSS_VIOLET)
        add_outline(img)
        if f == 4:
            dissolve(img, 0.25)
        if f == 5:
            dissolve(img, 0.55)
        frames.append(img)
    save_sheet("shockwave_blast", frames, 20, False, c,
               "Boss shockwave explosion, 0.3s. Same scale rule as shockwave_telegraph.")


# Small 5x5 rune glyphs for the pattern-switch circle ("#" = pixel)
RUNES = [
    ["#...#", ".#.#.", "..#..", ".#.#.", "#...#"],
    ["###..", "#....", "####.", "...#.", "..##."],
    ["..#..", ".###.", "#.#.#", "..#..", ".#.#."],
    ["#.#.#", "#.#.#", "#####", "..#..", "..#.."],
    [".###.", "#...#", "#.#.#", "#...#", ".#.#."],
    ["#....", "##...", "#.#..", "#..#.", "#####"],
]


def draw_rune(img, x, y, rune, color):
    for ry, row in enumerate(rune):
        for rx, ch in enumerate(row):
            if ch == "#":
                put(img, x + rx - 2, y + ry - 2, color)


def make_boss_pattern_switch():
    # Flash + rune circle shown when the boss changes pattern (evolution made visible).
    size = 96
    c = (48, 48)
    frames = []
    for f in range(5):
        img = new_frame(size, size)
        if f == 0:
            # Bright violet flash with a dark heart
            disc(img, c[0], c[1], 18, with_alpha(BOSS_VIOLET, 200))
            disc(img, c[0], c[1], 12, BOSS_VIOLET_LIGHT)
            disc(img, c[0], c[1], 6, (255, 240, 255))
            for k in range(8):
                a = math.radians(k * 45)
                for s in range(18, 30 if k % 2 == 0 else 24):
                    put(img, c[0] + math.cos(a) * s, c[1] + math.sin(a) * s, BOSS_VIOLET_LIGHT)
        else:
            r = [0, 30, 38, 42, 44][f]
            spin = f * 12
            # Double ring
            ring(img, c[0], c[1], r, 3, BOSS_RED)
            ring(img, c[0], c[1], r - 1, 1, BOSS_HOT)
            ring(img, c[0], c[1], r - 10, 2, BOSS_VIOLET, dashes=16, dash_fill=0.6, dash_offset=-spin)
            # Six runes riding between the two rings
            for k in range(6):
                a = math.radians(k * 60 + spin)
                rx = c[0] + math.cos(a) * (r - 6)
                ry = c[1] + math.sin(a) * (r - 6)
                draw_rune(img, rx, ry, RUNES[k], BOSS_VIOLET_LIGHT if f < 3 else BOSS_VIOLET)
            # Hexagram lines inside on the middle frames
            if f in (1, 2, 3):
                draw = ImageDraw.Draw(img)
                for start in (0, 1):
                    pts = []
                    for k in range(3):
                        a = math.radians(-90 + spin + (k * 2 + start) * 60)
                        pts.append((c[0] + math.cos(a) * (r - 12), c[1] + math.sin(a) * (r - 12)))
                    draw.line(pts + [pts[0]], fill=with_alpha(BOSS_RED, 230), width=1)
        add_outline(img)
        if f == 4:
            dissolve(img, 0.5)
        frames.append(img)
    save_sheet("boss_pattern_switch", frames, 12, False, c,
               "Rune burst over the boss when its attack pattern changes.")


# ---------------------------------------------------------------------------
# BOSS SKILL EFFECTS: one animation per boss skill (same blood-red + violet
# palette, so "theirs" still reads as theirs). Sizes follow the existing rule:
# circle effects are 128x128 with a 62px radius so the game can scale them.
# ---------------------------------------------------------------------------

ROCK = (92, 78, 96)
ROCK_LIGHT = (150, 132, 150)
ROCK_DARK = (52, 42, 58)
DUST = (176, 160, 150)
DUST_DARK = (120, 106, 100)


def jagged_rock(img, cx, cy, radius, seed, light=ROCK_LIGHT, mid=ROCK, dark=ROCK_DARK):
    # A lumpy rock: a disc with a bumpy edge, lit from the top-left
    for y in range(int(cy - radius - 2), int(cy + radius + 3)):
        for x in range(int(cx - radius - 2), int(cx + radius + 3)):
            a = math.atan2(y + 0.5 - cy, x + 0.5 - cx)
            r = radius * (0.85 + 0.15 * math.sin(a * 3 + seed) + 0.08 * math.sin(a * 7 + seed * 2))
            d = math.hypot(x + 0.5 - cx, y + 0.5 - cy)
            if d <= r:
                lit = (x - cx) + (y - cy)
                col = light if lit < -radius * 0.5 else (dark if lit > radius * 0.6 else mid)
                put(img, x, y, col)


def make_meteor_fall():
    # A burning rock dropping in from the top-left. Anchor = landing spot (bottom middle).
    # 6 frames @ 15fps = 0.4s; the game plays it so the last frame lands on the hit.
    w, h = 64, 96
    anchor = (32, 88)
    frames = []
    for f in range(6):
        img = new_frame(w, h)
        t = f / 5.0
        x = anchor[0] - 22 * (1 - t)
        y = 8 + (anchor[1] - 5 - 8) * t
        # Flame trail behind the rock
        for k in range(1, 12):
            tx = x - k * 1.6
            ty = y - k * 3.2
            r = max(0.8, 5 - k * 0.4)
            col = BOSS_HOT if k < 3 else (BOSS_RED if k < 7 else BOSS_VIOLET)
            disc(img, tx, ty, r, with_alpha(col, 255 - k * 14))
        disc(img, x, y, 7.5, with_alpha(BOSS_HOT, 200))
        jagged_rock(img, x, y, 6, f)
        put(img, x - 2, y - 3, (255, 240, 230))
        # Shadow on the ground grows as it gets close
        sr = 3 + 9 * t
        for yy in range(-2, 3):
            for xx in range(int(-sr), int(sr) + 1):
                if (xx / max(sr, 1)) ** 2 + (yy / 2.5) ** 2 <= 1:
                    blend_put(img, anchor[0] + xx, anchor[1] + yy, (0, 0, 0, 90))
        add_outline(img)
        frames.append(img)
    save_sheet("meteor_fall", frames, 15, False, anchor,
               "Meteor dropping onto its circle (0.4s). Play it 0.4s before the Meteor telegraph resolves.")


def make_meteor_impact():
    # Crater flash, flying rock chunks and a ring of dust. 7 frames @ 18fps.
    size = 128
    c = (64, 64)
    frames = []
    for f in range(7):
        img = new_frame(size, size)
        r = [16, 30, 42, 50, 56, 60, 62][f]
        # Scorched crater
        disc(img, c[0], c[1] + 2, min(26, 10 + f * 4), with_alpha(BOSS_CORE, 200))
        disc(img, c[0], c[1] + 2, min(18, 6 + f * 3), with_alpha(BOSS_DARK, 230))
        if f < 2:
            disc(img, c[0], c[1], [20, 14][f], BOSS_HOT)
            disc(img, c[0], c[1], [12, 7][f], (255, 235, 225))
        # Dust ring
        ring(img, c[0], c[1], r, 4 if f < 4 else 2, with_alpha(DUST, 220 - f * 20), dashes=14, dash_fill=0.7, dash_offset=f * 7)
        # Rock chunks flying out
        if 1 <= f <= 5:
            for k in range(8):
                a = math.radians(k * 45 + 20)
                dist = r * 0.75
                jagged_rock(img, c[0] + math.cos(a) * dist, c[1] + math.sin(a) * dist - (3 - abs(f - 3)) * 2, 2.5, k)
        # Embers
        if 1 <= f <= 4:
            for k in range(10):
                a = math.radians(k * 36 + f * 11)
                put(img, c[0] + math.cos(a) * (r - 8), c[1] + math.sin(a) * (r - 8), BOSS_HOT if k % 2 else BOSS_VIOLET_LIGHT)
        add_outline(img)
        if f == 5:
            dissolve(img, 0.35)
        if f == 6:
            dissolve(img, 0.65)
        frames.append(img)
    save_sheet("meteor_impact", frames, 18, False, c,
               "Meteor landing: crater, rocks and dust. Scale like shockwave_blast (radius 62px).")


def make_slam_impact():
    # Ground cracks shooting out from the boss's fists plus a dust ring. 6 frames @ 16fps.
    size = 128
    c = (64, 64)
    frames = []
    cracks = []
    for k in range(9):
        a = math.radians(k * 40 + (k % 2) * 13)
        points = [(0.0, 0.0)]
        for s in range(1, 7):
            wobble = math.radians(((k * 7 + s * 13) % 11 - 5) * 4)
            dist = s * 10
            points.append((math.cos(a + wobble) * dist, math.sin(a + wobble) * dist))
        cracks.append(points)
    for f in range(6):
        img = new_frame(size, size)
        reach = [2, 4, 6, 6, 6, 6][f]
        draw = ImageDraw.Draw(img)
        for points in cracks:
            pts = [(c[0] + x, c[1] + y) for x, y in points[:reach + 1]]
            draw.line(pts, fill=BOSS_CORE, width=3)
            glow = BOSS_HOT if f < 3 else BOSS_RED
            draw.line(pts, fill=glow, width=1)
        r = [14, 26, 38, 48, 55, 60][f]
        ring(img, c[0], c[1], r, 3, with_alpha(DUST, 230 - f * 25), dashes=18, dash_fill=0.65, dash_offset=f * 5)
        if f == 0:
            disc(img, c[0], c[1], 12, BOSS_HOT)
            disc(img, c[0], c[1], 6, (255, 235, 225))
        add_outline(img)
        if f == 4:
            dissolve(img, 0.3)
        if f == 5:
            dissolve(img, 0.6)
        frames.append(img)
    save_sheet("slam_impact", frames, 16, False, c,
               "Slam: glowing ground cracks and a dust ring. Scale like shockwave_blast (radius 62px).")


def make_quake_wave():
    # Two rolling rings of broken ground with rocks popping up. 8 frames @ 16fps.
    size = 128
    c = (64, 64)
    frames = []
    for f in range(8):
        img = new_frame(size, size)
        for lag in (0, 3):
            step = f - lag
            if step < 0:
                continue
            r = 12 + step * 10
            if r > 62:
                continue
            ring(img, c[0], c[1], r, 5, with_alpha(ROCK_DARK, 230))
            ring(img, c[0], c[1], r - 1, 2, BOSS_VIOLET if lag == 0 else BOSS_RED)
            # Rocks pushed up along the ring
            for k in range(10):
                a = math.radians(k * 36 + lag * 18 + f * 3)
                jagged_rock(img, c[0] + math.cos(a) * (r - 3), c[1] + math.sin(a) * (r - 3), 2.2, k + lag)
        add_outline(img)
        if f >= 6:
            dissolve(img, 0.3 + 0.3 * (f - 6))
        frames.append(img)
    save_sheet("quake_wave", frames, 16, False, c,
               "Quake: two rolling rings of broken ground. Scale like shockwave_blast (radius 62px).")


def make_dust_puff():
    # Dust kicked up by Charge and Retreat. 5 frames @ 14fps, 32x32.
    size = 32
    c = (16, 20)
    frames = []
    for f in range(5):
        img = new_frame(size, size)
        for k in range(5):
            a = math.radians(180 + k * 45)
            dist = 3 + f * 2.5
            r = 4.5 - f * 0.6 + (k % 2)
            x = c[0] + math.cos(a) * dist
            y = c[1] + math.sin(a) * dist * 0.6 - f
            disc(img, x, y, r, DUST_DARK)
            disc(img, x - 1, y - 1, r - 1.2, DUST)
        add_outline(img)
        if f >= 3:
            dissolve(img, 0.3 + 0.3 * (f - 3))
        frames.append(img)
    save_sheet("dust_puff", frames, 14, False, c, "Dust puff behind the boss when it Charges or Retreats.")


def make_blink_flash():
    # Violet implosion where the boss leaves, burst where it arrives. 6 frames @ 16fps, 64x64.
    size = 64
    c = (32, 36)
    frames = []
    for f in range(6):
        img = new_frame(size, size)
        if f < 3:
            # Collapsing ring with streaks pulled inward
            r = [26, 16, 7][f]
            ring(img, c[0], c[1], r, 3, BOSS_VIOLET)
            ring(img, c[0], c[1], r - 1, 1, BOSS_VIOLET_LIGHT)
            for k in range(8):
                a = math.radians(k * 45 + f * 15)
                for s in range(r + 2, r + 8):
                    put(img, c[0] + math.cos(a) * s, c[1] + math.sin(a) * s, BOSS_VIOLET_LIGHT if s < r + 5 else BOSS_VIOLET)
        else:
            # Burst outward
            r = [8, 18, 28][f - 3]
            disc(img, c[0], c[1], max(2, 10 - (f - 3) * 4), BOSS_VIOLET_LIGHT)
            ring(img, c[0], c[1], r, 3, BOSS_VIOLET if f < 5 else BOSS_RED)
            for k in range(6):
                a = math.radians(k * 60 + 30)
                twinkle(img, c[0] + math.cos(a) * r, c[1] + math.sin(a) * r, 2, BOSS_VIOLET_LIGHT)
        add_outline(img)
        if f == 5:
            dissolve(img, 0.4)
        frames.append(img)
    save_sheet("blink_flash", frames, 16, False, c,
               "Blink: violet implosion (frames 0-2) then burst (frames 3-5). Play at the old and the new spot.")


def make_lance_flare():
    # Bright flare at both ends of the Lance beam. 5 frames @ 18fps, 48x48.
    size = 48
    c = (24, 24)
    frames = []
    for f in range(5):
        img = new_frame(size, size)
        r = [9, 13, 11, 8, 5][f]
        disc(img, c[0], c[1], r, BOSS_RED)
        disc(img, c[0], c[1], r * 0.65, BOSS_HOT)
        disc(img, c[0], c[1], r * 0.3, (255, 240, 235))
        for k in range(4):
            a = math.radians(k * 90 + 45 * (f % 2))
            for s in range(r, r + 8 - f):
                put(img, c[0] + math.cos(a) * s, c[1] + math.sin(a) * s, BOSS_HOT if s < r + 3 else BOSS_VIOLET_LIGHT)
        add_outline(img)
        if f >= 3:
            dissolve(img, 0.3 * (f - 2))
        frames.append(img)
    save_sheet("lance_flare", frames, 18, False, c, "Lance: flare at the boss and at the far end of the beam.")


def make_siphon_drain():
    # Blood wisps pulled up out of the victim. 6 frames @ 12fps, 32x48, anchor at the feet.
    w, h = 32, 48
    anchor = (16, 40)
    frames = []
    for f in range(6):
        img = new_frame(w, h)
        for k in range(3):
            phase = f * 0.9 + k * 2.1
            for s in range(10):
                y = anchor[1] - 4 - s * 3 - f * 2
                x = anchor[0] + math.sin(phase + s * 0.6) * (3 + k)
                if y < 0:
                    continue
                col = BOSS_RED if s < 5 else BOSS_HOT
                if s == 9:
                    col = (255, 220, 225)
                disc(img, x, y, 1.6 if s < 6 else 1.1, col)
        # Pool of blood at the feet
        for xx in range(-7, 8):
            for yy in range(-2, 3):
                if (xx / 7.0) ** 2 + (yy / 2.5) ** 2 <= 1:
                    put(img, anchor[0] + xx, anchor[1] + yy, BOSS_DARK if abs(xx) > 4 else BOSS_RED)
        add_outline(img)
        if f >= 4:
            dissolve(img, 0.3 * (f - 3))
        frames.append(img)
    save_sheet("siphon_drain", frames, 12, False, anchor, "Siphon: blood wisps rising out of the drained unit.")


def make_seeker_orb():
    # Homing orb, looping. 4 frames @ 10fps, 16x16.
    size = 16
    c = (8, 8)
    frames = []
    for f in range(4):
        img = new_frame(size, size)
        ring(img, c[0], c[1], 7, 1, BOSS_VIOLET, dashes=4, dash_fill=0.5, dash_offset=f * 22)
        disc(img, c[0], c[1], 4.5, BOSS_VIOLET)
        disc(img, c[0], c[1], 3, BOSS_VIOLET_LIGHT)
        disc(img, c[0], c[1], 1.5, (250, 235, 255))
        put(img, c[0] + [2, 1, -2, -1][f], c[1] + [-1, 2, 1, -2][f], BOSS_HOT)
        add_outline(img)
        frames.append(img)
    save_sheet("seeker_orb", frames, 10, True, c, "Seekers: slow violet homing orb (loops).")


def make_barrier_up():
    # Hex shield snapping on around the boss. 6 frames @ 14fps, 96x96.
    size = 96
    c = (48, 48)
    frames = []
    for f in range(6):
        img = new_frame(size, size)
        r = [16, 30, 40, 44, 44, 44][f]
        draw = ImageDraw.Draw(img)
        pts = []
        for k in range(6):
            a = math.radians(k * 60 - 90)
            pts.append((c[0] + math.cos(a) * r, c[1] + math.sin(a) * r))
        draw.line(pts + [pts[0]], fill=BOSS_VIOLET_LIGHT if f < 4 else BOSS_VIOLET, width=3)
        inner = [(c[0] + (x - c[0]) * 0.7, c[1] + (y - c[1]) * 0.7) for x, y in pts]
        if f >= 2:
            draw.line(inner + [inner[0]], fill=with_alpha(BOSS_VIOLET, 200), width=1)
            for k in range(6):
                draw.line([pts[k], inner[k]], fill=with_alpha(BOSS_VIOLET, 200), width=1)
        if f == 3:
            for x, y in pts:
                twinkle(img, x, y, 3, BOSS_VIOLET_LIGHT)
        add_outline(img)
        if f == 5:
            dissolve(img, 0.5)
        frames.append(img)
    save_sheet("barrier_up", frames, 14, False, c, "Barrier: hex shield snapping on around the boss.")


def make_sweep_claws():
    # Three claw marks raking across, drawn pointing right (rotate in game). 5 frames @ 20fps, 64x64.
    size = 64
    c = (20, 32)
    frames = []
    for f in range(5):
        img = new_frame(size, size)
        reach = [0.35, 0.7, 1.0, 1.0, 1.0][f]
        for k, offset in enumerate((-9, 0, 9)):
            for s in range(int(40 * reach)):
                t = s / 40.0
                x = c[0] + 4 + s
                y = c[1] + offset + math.sin(t * math.pi) * -6 + offset * t * 0.4
                width = 1 if t < 0.15 or t > 0.85 else 2
                for w in range(width):
                    put(img, x, y + w, (255, 240, 235) if f < 2 else BOSS_HOT)
                put(img, x, y + width, BOSS_RED)
        add_outline(img)
        if f >= 3:
            dissolve(img, 0.35 * (f - 2))
        frames.append(img)
    save_sheet("sweep_claws", frames, 20, False, c, "Sweep: three claw marks, pointing right (rotate to the swing angle).")


def make_stagger_stars():
    # Little stars circling the boss's head while it is staggered (loops). 6 frames @ 10fps, 40x20.
    w, h = 40, 20
    c = (20, 10)
    frames = []
    for f in range(6):
        img = new_frame(w, h)
        for k in range(3):
            a = math.radians(f * 20 + k * 120)
            x = c[0] + math.cos(a) * 14
            y = c[1] + math.sin(a) * 4
            twinkle(img, x, y, 2, (255, 215, 90), core=(255, 250, 220))
        add_outline(img)
        frames.append(img)
    save_sheet("stagger_stars", frames, 10, True, c, "Stagger: stars circling the boss's head (loops).")


# ---------------------------------------------------------------------------
# TRAIT AND SKILL ICONS (16x16)
# Boss traits have a red frame, gene traits a green frame, class skills a blue
# frame, so the player can tell at a glance where a trait came from.
# Glyphs are 12x12 pixel maps:  a = dark, b = main, c = light, w = white, r = accent
# ---------------------------------------------------------------------------

ICON_FRAMES = {
    "boss":  ((70, 14, 30), (130, 30, 50)),
    "gene":  ((14, 52, 30), (40, 130, 70)),
    "skill": ((16, 32, 70), (50, 90, 170)),
}

ICON_GLYPHS = {
    # Boss traits
    "thick": ((150, 120, 90), [
        "............",
        "...aaaaaa...",
        "..abbcbbba..",
        ".abcbbcbbba.",
        ".abbbabbbba.",
        ".abcbbbcbba.",
        ".abbbabbbba.",
        ".abcbbbcbba.",
        "..abbbbbba..",
        "...abbbba...",
        "....abba....",
        ".....aa.....",
    ]),
    "rend": ((230, 60, 70), [
        ".a....a....a",
        ".ba...ba...b",
        "..bc...bc..b",
        "..bc...bc..c",
        "...bc...bc.c",
        "...bc...bc.c",
        "....bc...bcc",
        "....bc...bc.",
        ".....bc...b.",
        ".....bc...b.",
        "......b.....",
        "............",
    ]),
    "hex": ((170, 90, 240), [
        ".....aa.....",
        "....abba....",
        "...abccba...",
        "...ab..ba...",
        "..ab.ww.ba..",
        "..abwrrwba..",
        ".ab.wrrw.ba.",
        ".ab..ww..ba.",
        "ab........ba",
        "abbbbbbbbbba",
        "aaaaaaaaaaaa",
        "............",
    ]),
    "blood": ((214, 28, 56), [
        ".....a......",
        ".....ba.....",
        "....abba....",
        "....abba....",
        "...abbbba...",
        "..abwbbbba..",
        "..abwbbbba..",
        ".abwbbbbbba.",
        ".abbbbbbbba.",
        ".abbbbbbbaa.",
        "..abbbbbba..",
        "...aaaaaa...",
    ]),
    "thorns": ((90, 150, 60), [
        "c.........c.",
        ".b...c...b..",
        ".ab..b..ba..",
        "..ab.b.ba...",
        "...abbba....",
        "cbbbbabbbbbc",
        "...abbba....",
        "..ab.b.ba...",
        ".ab..b..ba..",
        ".b...c...b..",
        "c.........c.",
        "............",
    ]),
    "overclock": ((255, 170, 40), [
        "....a..a....",
        "..aabbbbaa..",
        "..abbccbba..",
        ".abba.wbbba.",
        "aabba.wwbbaa",
        ".bba.www.bb.",
        ".bba.ww..bb.",
        "aabbww.abbaa",
        ".abbw.abbba.",
        "..abbbbbba..",
        "..aabbbbaa..",
        "....a..a....",
    ]),
    # Gene traits
    "iron": ((180, 190, 210), [
        ".....a......",
        ".....ba.....",
        "....abba....",
        "....abca....",
        "...abccba...",
        "..abwccbba..",
        "..abwcbbba..",
        ".abwcbbbbba.",
        ".abccbbbbba.",
        ".abbbbbbaa..",
        "..abbbbba...",
        "...aaaaa....",
    ]),
    "zerk": ((255, 110, 50), [
        "..r....r....",
        ".rr...rr..r.",
        ".rr..rrr.rr.",
        "..aaaaaaaa..",
        ".abbcbbcbba.",
        ".abbbbbbbba.",
        ".abcbbcbbca.",
        ".abbbbbbbba.",
        "..abbbbbba..",
        "..abbbbbba..",
        "...abbbba...",
        "...aaaaaa...",
    ]),
    "reflex": ((90, 230, 255), [
        "......aaa...",
        ".....abba...",
        "....abba....",
        "...abba.....",
        "..abbbaaa...",
        "..awwwbba...",
        "....abba....",
        "...abba.....",
        "...aba......",
        "..aba.......",
        "..aa........",
        "............",
    ]),
    "regen": ((80, 220, 110), [
        "............",
        "....aaaa....",
        "....awwa....",
        "....awwa....",
        ".aaaabbaaaa.",
        ".awwbbbbwwa.",
        ".awwbbbbwwa.",
        ".aaaabbaaaa.",
        "....abba....",
        "....abba....",
        "....aaaa....",
        "............",
    ]),
    "pred": ((240, 200, 70), [
        "............",
        "............",
        "..aaaaaaaa..",
        ".abbbbbbbba.",
        "abbbcaacbbba",
        "abbcbaabcbba",
        "abbcbaabcbba",
        "abbbcaacbbba",
        ".abbbbbbbba.",
        "..aaaaaaaa..",
        "............",
        "............",
    ]),
    "resil": ((120, 200, 255), [
        ".b........c.",
        "..b......c..",
        "...bwwwwc...",
        "....b..c....",
        ".....cb.....",
        "....c..b....",
        "...cwwwwb...",
        "..c......b..",
        "..c......b..",
        "...cwwwwb...",
        "....c..b....",
        ".....cb.....",
    ]),
    # Class skills
    "taunt": ((255, 200, 70), [
        "..aaaaaaaa..",
        ".abbbbbbbba.",
        "abbbbaabbbba",
        "abbbbaabbbba",
        "abbbbaabbbba",
        "abbbbaabbbba",
        "abbbbbbbbbba",
        "abbbbaabbbba",
        ".abbbbbbbba.",
        "..aaabaaaa..",
        "....aba.....",
        ".....a......",
    ]),
    "bulwark": ((150, 170, 220), [
        "aaaaaaaaaaaa",
        "abbbbbbbbbba",
        "abcccbbbbbba",
        "abcbbbbbbbba",
        "abcbbaabbbba",
        "abbbbaabbbba",
        "abbaaaaaabba",
        "abbaaaaaabba",
        "abbbbaabbbba",
        ".abbbaabbba.",
        "..abbbbbba..",
        "...aaaaaa...",
    ]),
    "strike": ((255, 150, 60), [
        "..........w.",
        "..r.....wcw.",
        "...r...wcw..",
        "r.....wcw...",
        ".r...wcw....",
        "....wcw.....",
        "...wcw..r...",
        ".aawcw...r..",
        "..aaw.......",
        "..baa.......",
        ".bb.a.......",
        "bb..........",
    ]),
    "lifesteal": ((214, 40, 70), [
        "............",
        "..wwwwwwww..",
        "..wcwwwwcw..",
        "...wc..cw...",
        "...wc..cw...",
        "....w..w....",
        "............",
        ".....a......",
        "....aba.....",
        "...abbba....",
        "...abbba....",
        "....aaa.....",
    ]),
    "poison": ((120, 230, 70), [
        "...aaaaaa...",
        "....abba....",
        "....abba....",
        "...abbbba...",
        "..abbbbbba..",
        ".abcbbbbbba.",
        ".abbbwbbbba.",
        ".abbwwwbbba.",
        ".abbbwbbbba.",
        ".abbbbbbbba.",
        "..abbbbbba..",
        "...aaaaaa...",
    ]),
    "sidestep": ((120, 220, 255), [
        "............",
        "...aa.......",
        "..abba......",
        "..abba..c...",
        "...aa...cc..",
        ".......cccc.",
        "........cc..",
        "....aa..c...",
        "...abba.....",
        "...abba.....",
        "....aa......",
        "............",
    ]),
    "revive": ((255, 220, 110), [
        "....aaaa....",
        "...abbbba...",
        "..abwaaaba..",
        "..aba..aba..",
        "..abba.ba...",
        "...abbba....",
        "aaaaabbaaaaa",
        "abbbbbbbbbba",
        "aaaaabbaaaaa",
        "....abba....",
        "....abba....",
        "....aaaa....",
    ]),
    "aura": ((140, 240, 160), [
        "...cccccc...",
        "..c......c..",
        ".c...aa...c.",
        "c...abba...c",
        "c.aaabbaaa.c",
        "c.abbbbbba.c",
        "c.abbbbbba.c",
        "c.aaabbaaa.c",
        "c...abba...c",
        ".c...aa...c.",
        "..c......c..",
        "...cccccc...",
    ]),
    "tumble": ((180, 210, 255), [
        "....aaaa....",
        "..aabbbbaa..",
        ".abba..abba.",
        ".aba....aba.",
        "aba......aba",
        "aba......aba",
        "aba....a.aba",
        ".aba..abbbbb",
        ".abba..abba.",
        "..aabb..ba..",
        "....aa......",
        "............",
    ]),
}


def draw_trait_icon(kind, glyph_name):
    colour, rows = ICON_GLYPHS[glyph_name]
    frame_dark, frame_light = ICON_FRAMES[kind]
    img = new_frame(16, 16)
    # Rounded square frame
    for y in range(16):
        for x in range(16):
            corner = (x in (0, 15)) and (y in (0, 15))
            if corner:
                continue
            edge = x in (0, 15) or y in (0, 15)
            if edge:
                put(img, x, y, OUTLINE)
            elif x == 1 or y == 1:
                put(img, x, y, frame_light)
            else:
                put(img, x, y, frame_dark)
    palette = {
        "a": darker(colour, 0.55),
        "b": colour,
        "c": lighter(colour, 0.45),
        "w": (255, 255, 255),
        "r": lighter(colour, 0.25) if kind != "boss" else (255, 200, 90),
    }
    for y, row in enumerate(rows):
        for x, ch in enumerate(row):
            if ch in palette:
                put(img, x + 2, y + 2, palette[ch])
    return img


def make_trait_icons():
    groups = [
        ("boss", ["thick", "rend", "hex", "blood", "thorns", "overclock"], "Boss trait icon"),
        ("gene", ["iron", "zerk", "reflex", "regen", "pred", "resil"], "Gene trait icon"),
        ("skill", ["taunt", "bulwark", "strike", "lifesteal", "poison", "sidestep", "revive", "aura", "tumble"], "Class skill icon"),
    ]
    for kind, names, purpose in groups:
        for name in names:
            img = draw_trait_icon(kind, name)
            file_name = kind + "_" + name + ".png"
            img.save(os.path.join(ICON_DIR, file_name))
            manifest.append({
                "name": "icon_" + kind + "_" + name,
                "path": "assets/effects/icons/" + file_name,
                "frameWidth": 16,
                "frameHeight": 16,
                "frames": 1,
                "purpose": purpose + ": " + name + "."
            })


# ---------------------------------------------------------------------------
# Preview page
# ---------------------------------------------------------------------------

def write_preview():
    items = [m for m in manifest if m.get("frames", 1) > 1 or m["name"].startswith("icon_")]
    html = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Bloodline effects preview</title>
<style>
body { background:#1a1820; color:#ddd; font-family:monospace; margin:20px; }
.toggle { margin-bottom:16px; }
.grid { display:flex; flex-wrap:wrap; gap:18px; }
.card { background:#24212c; padding:10px; border-radius:6px; }
.card.stone { background:#6e6a66; }
canvas { image-rendering:pixelated; display:block; }
.name { margin-top:6px; font-size:12px; }
.info { font-size:11px; color:#999; max-width:520px; }
</style></head><body>
<h2>Bloodline effects (4x)</h2>
<div class="toggle"><button onclick="toggleBg()">toggle dark / stone background</button></div>
<div class="grid" id="grid"></div>
<script>
const ITEMS = __ITEMS__;
const SCALE = 4;
const cards = [];
function toggleBg() { cards.forEach(c => c.classList.toggle("stone")); }
ITEMS.forEach(item => {
    const card = document.createElement("div");
    card.className = "card";
    const canvas = document.createElement("canvas");
    canvas.width = item.frameWidth * SCALE;
    canvas.height = item.frameHeight * SCALE;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    const img = new Image();
    img.src = "../../" + item.path;
    item.img = img; item.ctx = ctx; item.frame = 0; item.timer = 0; item.wait = 0;
    card.appendChild(canvas);
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = item.name + (item.frames > 1 ? "  (" + item.frames + "f @ " + item.fps + "fps" + (item.loop ? ", loop" : "") + ")" : "");
    card.appendChild(name);
    const info = document.createElement("div");
    info.className = "info";
    info.textContent = item.purpose;
    card.appendChild(info);
    document.getElementById("grid").appendChild(card);
    cards.push(card);
});
let last = performance.now();
function tick(now) {
    const dt = (now - last) / 1000; last = now;
    ITEMS.forEach(item => {
        const ctx = item.ctx;
        ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
        if (!item.img.complete) return;
        const frames = item.frames || 1;
        if (frames > 1) {
            if (item.wait > 0) { item.wait -= dt; }
            else {
                item.timer += dt;
                if (item.timer >= 1 / item.fps) {
                    item.timer = 0;
                    item.frame++;
                    if (item.frame >= frames) { item.frame = 0; if (!item.loop) item.wait = 0.5; }
                }
            }
        }
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(item.img, item.frame * item.frameWidth, 0, item.frameWidth, item.frameHeight,
                      0, 0, item.frameWidth * SCALE, item.frameHeight * SCALE);
        if (item.anchor) {
            ctx.fillStyle = "rgba(255,255,255,0.35)";
            ctx.fillRect(item.anchor.x * SCALE - 1, item.anchor.y * SCALE - 1, 2, 2);
        }
    });
    requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
</script></body></html>
"""
    html = html.replace("__ITEMS__", json.dumps(items, indent=1))
    with open(os.path.join(OUT_DIR, "preview.html"), "w") as f:
        f.write(html)


# ---------------------------------------------------------------------------
# Contact sheet (for checking the art; written to /tmp, not to assets)
# ---------------------------------------------------------------------------

def stone_background(width, height):
    # Mid-grey stone with a few darker flagstone cracks
    img = Image.new("RGBA", (width, height), (110, 106, 102, 255))
    seed = 1
    for y in range(0, height, 4):
        for x in range(0, width, 4):
            seed = (seed * 1103515245 + 12345) & 0x7fffffff
            v = (seed >> 16) % 13 - 6
            col = (110 + v, 106 + v, 102 + v, 255)
            for yy in range(4):
                for xx in range(4):
                    if x + xx < width and y + yy < height:
                        img.putpixel((x + xx, y + yy), col)
    draw = ImageDraw.Draw(img)
    for y in range(0, height, 96):
        draw.line([(0, y), (width, y)], fill=(84, 80, 78, 255), width=4)
    return img


def make_contact_sheet(path, scale=4):
    sheets = [m for m in manifest if m.get("frames", 1) > 1]
    icons = [m for m in manifest if m["name"].startswith("icon_")]
    pad = 8
    label_h = 18
    width = 0
    height = 0
    for m in sheets:
        width = max(width, m["frameWidth"] * m["frames"] * scale + pad * 2)
        height += m["frameHeight"] * scale + label_h + pad
    height += 16 * scale + label_h + pad * 2
    # Two columns: dark and stone
    total = Image.new("RGBA", (width * 2, height), (0, 0, 0, 255))
    dark = Image.new("RGBA", (width, height), (26, 24, 32, 255))
    stone = stone_background(width, height)
    for bg_index, bg in enumerate([dark, stone]):
        draw = ImageDraw.Draw(bg)
        y = pad
        for m in sheets:
            sheet = Image.open(os.path.join(ROOT, m["path"]))
            big = sheet.resize((sheet.width * scale, sheet.height * scale), Image.NEAREST)
            draw.text((pad, y), m["name"] + "  " + str(m["frames"]) + "f " + str(m["fps"]) + "fps",
                      fill=(255, 255, 255, 255))
            y += label_h
            # frame separators
            for i in range(m["frames"] + 1):
                x = pad + i * m["frameWidth"] * scale
                draw.line([(x, y), (x, y + big.height)], fill=(60, 60, 70, 255))
            bg.alpha_composite(big, (pad, y))
            y += big.height + pad
        draw.text((pad, y), "ability icons", fill=(255, 255, 255, 255))
        y += label_h
        for i, m in enumerate(icons):
            icon = Image.open(os.path.join(ROOT, m["path"]))
            big = icon.resize((16 * scale, 16 * scale), Image.NEAREST)
            bg.alpha_composite(big, (pad + i * (16 * scale + pad), y))
        total.paste(bg, (bg_index * width, 0))
    total.save(path)
    return path


# ---------------------------------------------------------------------------

def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(ICON_DIR, exist_ok=True)
    roles, abilities = read_config()

    def role_color(name, fallback):
        if name in roles:
            return hex_to_rgb(roles[name]["color"])
        return fallback

    make_warrior_slash(role_color("warrior", (255, 138, 61)))
    make_tank_bash(role_color("tank", (79, 124, 255)))
    make_archer_arrow(role_color("archer", (61, 220, 132)))
    make_arrow_hit(role_color("archer", (61, 220, 132)))
    make_healer_cast(role_color("healer", (242, 213, 68)))
    make_heal_orb(role_color("healer", (242, 213, 68)))
    make_heal_land(role_color("healer", (242, 213, 68)))
    make_hit_spark()
    make_death_poof()
    make_ability_effects(abilities)
    make_boss_bolt()
    make_boss_bolt_hit()
    make_shockwave_telegraph()
    make_shockwave_blast()
    make_boss_pattern_switch()
    make_meteor_fall()
    make_meteor_impact()
    make_slam_impact()
    make_quake_wave()
    make_dust_puff()
    make_blink_flash()
    make_lance_flare()
    make_siphon_drain()
    make_seeker_orb()
    make_barrier_up()
    make_sweep_claws()
    make_stagger_stars()
    make_trait_icons()

    with open(os.path.join(OUT_DIR, "manifest.json"), "w") as f:
        json.dump({"effects": manifest}, f, indent=2)
    write_preview()

    contact_path = sys.argv[1] if len(sys.argv) > 1 else "/tmp/bloodline_effects_contact.png"
    make_contact_sheet(contact_path)
    print("made", len(manifest), "assets; contact sheet:", contact_path)


if __name__ == "__main__":
    main()
