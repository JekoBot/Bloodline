# make_title.py
# Draws the Bloodline title screen as pixel art at 1x, with Pillow.
# Re-runnable: python3 tools/make_title.py  (from the project root)
#
# Output (all in assets/title/):
#   background.png   480x270, opaque: a dungeon gate at the end of a hall,
#                    brick walls, sconces, chains, bones, steps (no flames)
#   logo.png         the word BLOODLINE in carved stone with blood running down
#   title.json       where js/title.js puts the animated parts (torch flames,
#                    the eyes in the gate, the party) on top of background.png
#
# The game shows the 480x270 scene scaled up (2x on a normal screen) with
# image-rendering: pixelated, so every pixel here stays a crisp square.
# The torch flames reuse assets/arena/torch_flame.png, so run make_arena.py first.

import json
import math
import os
import random

from PIL import Image

WIDTH = 480
HEIGHT = 270
OUTLINE = (20, 18, 26)   # #14121a, same outline colour as the sprites

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "assets", "title")

# Same stone colours as the arena, so the title and the fights match
WALL_DARK = (30, 27, 35)
WALL_MID = (42, 38, 47)
WALL_LIGHT = (58, 53, 62)
MORTAR = (22, 20, 27)
STONE_BASE = (54, 50, 56)
FLOOR_MORTAR = (33, 30, 37)

IRON = (62, 60, 72)
IRON_LIGHT = (104, 102, 118)
IRON_DARK = (36, 34, 44)

BONE = (214, 202, 176)
BONE_DARK = (150, 138, 116)

BLOOD_DARK = (92, 14, 28)
BLOOD = (160, 26, 44)
BLOOD_LIGHT = (220, 60, 76)

GLOW_DEEP = (64, 10, 22)        # the light deep inside the gate
TORCH_LIGHT = (255, 170, 90)

# The gate: an arched opening in the middle of the back wall
GATE_X = 240                     # centre
GATE_HALF = 54                   # half the opening's width
GATE_SPRING = 142                # where the straight sides turn into the arch
GATE_BOTTOM = 204                # threshold (top of the first step)
ARCH_THICK = 13                  # the ring of big stones around the opening

FLOOR_TOP = 204                  # the back wall ends here
TORCHES = [(122, 124), (358, 124)]       # sconce cup centre (x, y)
EYES_Y = 172                     # the boss's eyes, deep in the gate


# ---------------------------------------------------------------------------
# Small helpers (same style as make_arena.py)
# ---------------------------------------------------------------------------

def clamp(value, low, high):
    return max(low, min(high, value))


def shade(color, amount):
    return (clamp(color[0] + amount, 0, 255),
            clamp(color[1] + amount, 0, 255),
            clamp(color[2] + amount, 0, 255))


def mix(color_a, color_b, t):
    t = clamp(t, 0, 1)
    return (int(color_a[0] + (color_b[0] - color_a[0]) * t),
            int(color_a[1] + (color_b[1] - color_a[1]) * t),
            int(color_a[2] + (color_b[2] - color_a[2]) * t))


BAYER = [[0, 8, 2, 10],
         [12, 4, 14, 6],
         [3, 11, 1, 9],
         [15, 7, 13, 5]]


def dither_on(x, y, value):
    # True for roughly "value" (0..1) of the pixels, in an even pattern
    return value > (BAYER[y % 4][x % 4] + 0.5) / 16


def dither_step(x, y, value, levels):
    threshold = (BAYER[y % 4][x % 4] + 0.5) / 16
    scaled = clamp(value, 0, 1) * (levels - 1)
    step = int(scaled)
    if scaled - step > threshold:
        step = step + 1
    return clamp(step, 0, levels - 1)


def put(pixels, x, y, color, width=WIDTH, height=HEIGHT):
    if 0 <= x < width and 0 <= y < height:
        pixels[x, y] = color


def inside_opening(x, y):
    # Is (x, y) inside the dark gate opening?
    if y > GATE_BOTTOM:
        return False
    dx = x - GATE_X
    if abs(dx) > GATE_HALF:
        return False
    if y >= GATE_SPRING:
        return True
    return dx * dx + (y - GATE_SPRING) ** 2 <= GATE_HALF * GATE_HALF


def inside_arch_ring(x, y):
    # The ring of big stones around the opening (not the opening itself)
    if y > GATE_BOTTOM or inside_opening(x, y):
        return False
    dx = x - GATE_X
    outer = GATE_HALF + ARCH_THICK
    if abs(dx) > outer:
        return False
    if y >= GATE_SPRING:
        return True
    return dx * dx + (y - GATE_SPRING) ** 2 <= outer * outer


# ---------------------------------------------------------------------------
# Back wall: brick courses, darker toward the ceiling and the edges
# ---------------------------------------------------------------------------

def draw_wall(pixels, rng):
    tones = [WALL_DARK, WALL_MID, WALL_LIGHT]
    row_height = 9
    y = 0
    row = 0
    while y < FLOOR_TOP:
        x = -rng.randint(0, 20) if row % 2 == 0 else -rng.randint(10, 28)
        while x < WIDTH:
            brick_width = rng.randint(20, 30)
            tone = rng.uniform(-0.15, 0.15)
            for by in range(y, min(y + row_height, FLOOR_TOP)):
                for bx in range(x, x + brick_width):
                    if not (0 <= bx < WIDTH):
                        continue
                    # Mortar: last row and last column of each brick
                    if by == y + row_height - 1 or bx == x + brick_width - 1:
                        put(pixels, bx, by, MORTAR)
                        continue
                    # Light from below (the torches and the gate), dark up top
                    height_light = by / FLOOR_TOP
                    edge = abs(bx - WIDTH / 2) / (WIDTH / 2)
                    value = 0.25 + 0.55 * height_light - 0.35 * edge + tone
                    # Top edge of each brick catches a little light
                    if by == y:
                        value = value + 0.18
                    put(pixels, bx, by, tones[dither_step(bx, by, value, 3)])
            # A few chipped corners and cracks
            if rng.random() < 0.18:
                cx = rng.randint(x + 2, x + brick_width - 3)
                for step in range(rng.randint(2, 5)):
                    put(pixels, cx + step // 2, y + 1 + step, MORTAR)
            x = x + brick_width
        y = y + row_height
        row = row + 1


def draw_ceiling_shadow(pixels):
    # The top of the hall fades into black
    for y in range(0, 60):
        darkness = (1 - y / 60) ** 1.4
        for x in range(WIDTH):
            if dither_on(x, y, darkness):
                pixels[x, y] = mix(pixels[x, y], (8, 7, 11), 0.75)


# ---------------------------------------------------------------------------
# The gate: arch stones, dark opening, raised portcullis
# ---------------------------------------------------------------------------

def draw_arch_ring(pixels):
    # Big wedge stones (voussoirs). The angle around the arch centre decides
    # which stone a pixel belongs to; the straight sides use stacked blocks.
    stone_count = 13
    for y in range(GATE_SPRING - GATE_HALF - ARCH_THICK - 1, GATE_BOTTOM + 1):
        for x in range(GATE_X - GATE_HALF - ARCH_THICK - 1, GATE_X + GATE_HALF + ARCH_THICK + 2):
            if not inside_arch_ring(x, y):
                continue
            dx = x - GATE_X
            if y < GATE_SPRING:
                angle = math.atan2(GATE_SPRING - y, dx)          # 0 (right) .. pi (left)
                slot = angle / math.pi * stone_count
                stone = int(slot)
                joint = slot - stone < 0.06
                distance = math.sqrt(dx * dx + (y - GATE_SPRING) ** 2)
                depth = (distance - GATE_HALF) / ARCH_THICK     # 0 inner .. 1 outer
                keystone = stone == stone_count // 2
            else:
                stone = (y - GATE_SPRING) // 13
                joint = (y - GATE_SPRING) % 13 == 12
                depth = (abs(dx) - GATE_HALF) / ARCH_THICK
                keystone = False
            if joint:
                put(pixels, x, y, MORTAR)
                continue
            # Inner edge lit by the red glow, outer edge in shadow
            value = 0.75 - 0.5 * depth + (0.08 if stone % 2 else -0.04)
            if keystone:
                value = value + 0.1
            color = [WALL_DARK, WALL_MID, WALL_LIGHT, (74, 68, 78)][dither_step(x, y, value, 4)]
            if depth < 0.16:
                color = mix(color, BLOOD_DARK, 0.45)
            put(pixels, x, y, color)
    # Outline around the ring
    for y in range(0, GATE_BOTTOM + 1):
        for x in range(GATE_X - GATE_HALF - ARCH_THICK - 2, GATE_X + GATE_HALF + ARCH_THICK + 3):
            if inside_arch_ring(x, y) and (not inside_arch_ring(x - 1, y) and not inside_opening(x - 1, y)
                                           or not inside_arch_ring(x + 1, y) and not inside_opening(x + 1, y)
                                           or not inside_arch_ring(x, y - 1) and not inside_opening(x, y - 1)):
                put(pixels, x, y, OUTLINE)


def draw_keystone_skull(pixels):
    # A small carved skull on the keystone
    top = GATE_SPRING - GATE_HALF - ARCH_THICK + 2
    skull = [
        "..XXXXX..",
        ".XXXXXXX.",
        "XXXXXXXXX",
        "XX..X..XX",
        "XX..X..XX",
        "XXXX.XXXX",
        ".XXX.XXX.",
        "..X.X.X..",
    ]
    left = GATE_X - 4
    for row in range(len(skull)):
        for col in range(len(skull[row])):
            if skull[row][col] == "X":
                light = row < 3
                put(pixels, left + col, top + row, BONE if light else BONE_DARK)
            elif 2 < row < 6 and 0 < col < 8:
                put(pixels, left + col, top + row, BLOOD_DARK)


def draw_opening(pixels):
    # Near black at the top, a deep red glow rising from below
    for y in range(GATE_SPRING - GATE_HALF, GATE_BOTTOM + 1):
        for x in range(GATE_X - GATE_HALF, GATE_X + GATE_HALF + 1):
            if not inside_opening(x, y):
                continue
            depth = (y - (GATE_SPRING - GATE_HALF)) / (GATE_BOTTOM - (GATE_SPRING - GATE_HALF))
            centre = 1 - abs(x - GATE_X) / GATE_HALF
            glow = depth ** 2.2 * (0.55 + 0.45 * centre)
            colors = [(7, 6, 10), (16, 8, 14), (34, 9, 18), GLOW_DEEP, (98, 18, 32)]
            put(pixels, x, y, colors[dither_step(x, y, glow, len(colors))])
    # A faint far doorway deep inside: a second, darker arch shape
    for y in range(160, GATE_BOTTOM + 1):
        for x in range(GATE_X - 16, GATE_X + 17):
            dx = x - GATE_X
            if y < 176 and dx * dx + (y - 176) ** 2 > 16 * 16:
                continue
            if abs(dx) == 16 or (y < 176 and abs(dx * dx + (y - 176) ** 2 - 256) < 20):
                put(pixels, x, y, (52, 10, 20))


def draw_portcullis(pixels):
    # Raised iron grate: bars from the top of the arch down to a spiked edge
    bottom = 156
    for x in range(GATE_X - GATE_HALF + 4, GATE_X + GATE_HALF - 2, 11):
        for y in range(GATE_SPRING - GATE_HALF, bottom + 1):
            for dx in range(3):
                if inside_opening(x + dx, y):
                    put(pixels, x + dx, y, [IRON_LIGHT, IRON, IRON_DARK][dx])
        # Spike tip
        put(pixels, x + 1, bottom + 1, IRON)
        put(pixels, x + 1, bottom + 2, IRON_DARK)
    for y in range(GATE_SPRING - GATE_HALF + 10, bottom, 14):
        for x in range(GATE_X - GATE_HALF, GATE_X + GATE_HALF + 1):
            if inside_opening(x, y):
                put(pixels, x, y, IRON_LIGHT)
            if inside_opening(x, y + 1):
                put(pixels, x, y + 1, IRON_DARK)


# ---------------------------------------------------------------------------
# Wall props: sconces, chains, cobwebs, banners
# ---------------------------------------------------------------------------

def draw_light_pool(pixels, centre_x, centre_y, radius, color, strength):
    # Warm (or red) light on nearby stone, dithered into whole pixels
    for y in range(centre_y - radius, centre_y + radius):
        for x in range(centre_x - radius, centre_x + radius):
            if not (0 <= x < WIDTH and 0 <= y < HEIGHT):
                continue
            if inside_opening(x, y):
                continue
            distance = math.sqrt((x - centre_x) ** 2 + ((y - centre_y) * 1.2) ** 2) / radius
            if distance >= 1:
                continue
            amount = (1 - distance) ** 1.3 * strength
            level = dither_step(x, y, amount, 5)
            if level > 0:
                pixels[x, y] = mix(pixels[x, y], color, level * 0.07)


def draw_sconce(pixels, x, y):
    # Iron cup on a bracket; the flame sprite is drawn above it in the game
    for dx in range(-4, 5):
        put(pixels, x + dx, y, IRON_LIGHT if dx < 0 else IRON)
    for dx in range(-3, 4):
        put(pixels, x + dx, y + 1, IRON)
    for dx in range(-2, 3):
        put(pixels, x + dx, y + 2, IRON_DARK)
    for dy in range(3, 9):
        put(pixels, x, y + dy, IRON_DARK)
    for dx in range(-3, 4):
        put(pixels, x + dx, y + 9, IRON)
    put(pixels, x - 5, y, OUTLINE)
    put(pixels, x + 5, y, OUTLINE)


def draw_chain(pixels, x, top, length):
    # Alternating oval and side-on links
    y = top
    link = 0
    while y < top + length:
        if link % 2 == 0:
            for dy in range(4):
                put(pixels, x - 1, y + dy, IRON_LIGHT)
                put(pixels, x + 1, y + dy, IRON_DARK)
            put(pixels, x, y, IRON)
            put(pixels, x, y + 3, IRON)
        else:
            for dy in range(4):
                put(pixels, x, y + dy, IRON)
        y = y + 3
        link = link + 1
    # A shackle at the end
    for dx in range(-2, 3):
        put(pixels, x + dx, y, IRON)
    put(pixels, x - 2, y + 1, IRON_DARK)
    put(pixels, x + 2, y + 1, IRON_DARK)


def draw_cobweb(pixels, corner_x, corner_y, size, flip):
    direction = -1 if flip else 1
    web = (88, 84, 96)
    # Spokes
    for spoke in range(5):
        angle = spoke / 4 * (math.pi / 2)
        for r in range(size):
            x = corner_x + direction * int(math.cos(angle) * r)
            y = corner_y + int(math.sin(angle) * r)
            if r % 2 == 0 or r < 4:
                put(pixels, x, y, web)
    # Rings
    for ring in range(6, size, 7):
        for step in range(ring * 2):
            angle = step / (ring * 2) * (math.pi / 2)
            sag = math.sin(angle * 4) * 1.5
            x = corner_x + direction * int(math.cos(angle) * (ring - sag))
            y = corner_y + int(math.sin(angle) * (ring - sag))
            if step % 3 != 0:
                put(pixels, x, y, web)


def draw_banner(pixels, centre_x, top, length):
    # A torn red banner hanging from a rod
    for dx in range(-10, 11):
        put(pixels, centre_x + dx, top, IRON_LIGHT)
        put(pixels, centre_x + dx, top + 1, IRON_DARK)
    for y in range(top + 2, top + length):
        for dx in range(-8, 9):
            # Ragged bottom edge: a V cut and a few torn strips
            rag = length - 6 + abs(dx) // 2 + (3 if dx in (-5, 4) else 0)
            if y - top > rag:
                continue
            fold = (dx + 8) % 6
            color = BLOOD if fold in (1, 2) else BLOOD_DARK
            if fold == 0:
                color = (64, 10, 22)
            if y < top + 5:
                color = mix(color, (12, 8, 12), 0.35)
            put(pixels, centre_x + dx, y, color)
    # A faded emblem: a drop of blood inside a ring
    cy = top + 16
    for angle_step in range(24):
        angle = angle_step / 24 * math.pi * 2
        put(pixels, centre_x + int(round(math.cos(angle) * 5)), cy + int(round(math.sin(angle) * 5)), (190, 150, 90))
    for dy in range(-3, 4):
        half = 0 if dy < -1 else (1 if dy < 2 else 0)
        for dx in range(-half, half + 1):
            put(pixels, centre_x + dx, cy + dy, (190, 150, 90))


# ---------------------------------------------------------------------------
# Floor: steps up to the gate and flagstones toward the viewer
# ---------------------------------------------------------------------------

def draw_floor(pixels, rng):
    # Rows get taller toward the bottom of the screen (a hint of depth)
    y = FLOOR_TOP
    row_height = 6
    row = 0
    while y < HEIGHT:
        x = -rng.randint(0, 30)
        while x < WIDTH:
            stone_width = rng.randint(26, 46) + row * 4
            tone = rng.uniform(-0.12, 0.12)
            for sy in range(y, min(y + row_height, HEIGHT)):
                for sx in range(x, x + stone_width):
                    if not (0 <= sx < WIDTH):
                        continue
                    if sy == y + row_height - 1 or sx == x + stone_width - 1:
                        put(pixels, sx, sy, FLOOR_MORTAR)
                        continue
                    edge = abs(sx - WIDTH / 2) / (WIDTH / 2)
                    value = 0.55 - 0.45 * edge + tone - (sy - FLOOR_TOP) / 200
                    colors = [WALL_DARK, shade(STONE_BASE, -12), STONE_BASE]
                    put(pixels, sx, sy, colors[dither_step(sx, sy, value, 3)])
            x = x + stone_width
        y = y + row_height
        row_height = row_height + 2
        row = row + 1


def draw_steps(pixels):
    # Three steps in front of the gate, each wider and lower than the last
    steps = [(GATE_HALF + 18, 204, 5), (GATE_HALF + 30, 209, 5), (GATE_HALF + 42, 214, 6)]
    for half, top, height in steps:
        for y in range(top, top + height):
            for x in range(GATE_X - half, GATE_X + half + 1):
                if y == top:
                    color = (80, 74, 84)          # lit tread edge
                elif y == top + height - 1:
                    color = OUTLINE
                else:
                    color = [WALL_MID, WALL_LIGHT][dither_step(x, y, 0.45 - (y - top) / 12, 2)]
                put(pixels, x, y, color)
        put(pixels, GATE_X - half, top, OUTLINE)
        put(pixels, GATE_X + half, top, OUTLINE)


def draw_red_spill(pixels):
    # The glow from the gate spills onto the steps and floor in front of it
    for y in range(FLOOR_TOP, HEIGHT):
        for x in range(GATE_X - 110, GATE_X + 111):
            if not (0 <= x < WIDTH):
                continue
            dx = (x - GATE_X) / 110
            dy = (y - FLOOR_TOP) / 60
            amount = max(0, 1 - math.sqrt(dx * dx + dy * dy))
            if dither_on(x, y, amount * 0.9):
                pixels[x, y] = mix(pixels[x, y], (150, 30, 46), 0.18)


def draw_skull(pixels, x, y, turned):
    shape = [
        ".XXXX.",
        "XXXXXX",
        "X..X..",
        "XXXXXX",
        ".X.X.X",
    ]
    for row in range(len(shape)):
        for col in range(len(shape[row])):
            c = shape[row][5 - col] if turned else shape[row][col]
            px = x + col
            if c == "X":
                put(pixels, px, y + row, BONE if row < 2 else BONE_DARK)
            elif row == 2:
                put(pixels, px, y + row, OUTLINE)
    for col in range(-1, 7):
        put(pixels, x + col, y + 5, OUTLINE)


def draw_bone(pixels, x, y, length, slope):
    for i in range(length):
        put(pixels, x + i, y + int(i * slope), BONE if i % 5 else BONE_DARK)
        put(pixels, x + i, y + int(i * slope) + 1, BONE_DARK)
    for end_x in (x, x + length - 1):
        end_y = y + int((end_x - x) * slope)
        put(pixels, end_x, end_y - 1, BONE)
        put(pixels, end_x, end_y + 2, BONE_DARK)


def draw_floor_props(pixels, rng):
    draw_skull(pixels, 404, 240, True)
    draw_bone(pixels, 416, 248, 12, 0.15)
    draw_bone(pixels, 392, 252, 9, -0.2)
    draw_skull(pixels, 330, 226, False)
    draw_bone(pixels, 40, 236, 11, 0.1)
    draw_bone(pixels, 54, 240, 8, -0.3)
    draw_skull(pixels, 20, 250, False)
    # Rubble against the walls
    for _ in range(26):
        side = rng.choice([rng.randint(0, 50), rng.randint(430, 479)])
        rx = side
        ry = rng.randint(FLOOR_TOP, FLOOR_TOP + 12)
        size = rng.randint(1, 3)
        for dy in range(size):
            for dx in range(size + 1):
                put(pixels, rx + dx, ry + dy, WALL_LIGHT if dy == 0 else WALL_DARK)
        put(pixels, rx, ry + size, OUTLINE)


def draw_blood_trail(pixels, rng):
    # Old drag marks leading up the steps into the gate
    for i in range(70):
        t = i / 70
        x = int(GATE_X + 18 + math.sin(t * 5) * 6 - t * 10)
        y = int(HEIGHT - 4 - t * (HEIGHT - FLOOR_TOP - 4))
        if rng.random() < 0.75:
            for dx in range(-1, 2):
                if rng.random() < 0.7:
                    pixels_xy = (x + dx, y)
                    if 0 <= pixels_xy[0] < WIDTH and 0 <= pixels_xy[1] < HEIGHT:
                        pixels[pixels_xy] = mix(pixels[pixels_xy], BLOOD_DARK, 0.55)


def apply_vignette(pixels):
    for y in range(HEIGHT):
        for x in range(WIDTH):
            dx = (x - WIDTH / 2) / (WIDTH / 2)
            dy = (y - HEIGHT * 0.55) / (HEIGHT * 0.7)
            distance = math.sqrt(dx * dx + dy * dy)
            amount = clamp((distance - 0.62) / 0.5, 0, 1)
            if dither_on(x, y, amount):
                pixels[x, y] = mix(pixels[x, y], (6, 5, 9), 0.55)


def make_background():
    rng = random.Random(7)
    image = Image.new("RGB", (WIDTH, HEIGHT), WALL_DARK)
    pixels = image.load()

    draw_wall(pixels, rng)
    draw_floor(pixels, rng)
    draw_ceiling_shadow(pixels)
    for torch_x, torch_y in TORCHES:
        draw_light_pool(pixels, torch_x, torch_y - 12, 64, TORCH_LIGHT, 0.9)
    draw_banner(pixels, 60, 52, 60)
    draw_banner(pixels, 420, 52, 60)
    draw_opening(pixels)
    draw_portcullis(pixels)
    draw_arch_ring(pixels)
    draw_keystone_skull(pixels)
    draw_steps(pixels)
    draw_red_spill(pixels)
    draw_blood_trail(pixels, rng)
    for torch_x, torch_y in TORCHES:
        draw_sconce(pixels, torch_x, torch_y)
    draw_chain(pixels, 160, 0, 70)
    draw_chain(pixels, 322, 0, 52)
    draw_chain(pixels, 18, 0, 30)
    draw_cobweb(pixels, 0, 0, 34, False)
    draw_cobweb(pixels, WIDTH - 1, 0, 28, True)
    draw_floor_props(pixels, rng)
    apply_vignette(pixels)
    return image


# ---------------------------------------------------------------------------
# Logo: BLOODLINE in blocky carved stone, with blood running down
# ---------------------------------------------------------------------------

# 7 wide x 10 tall glyphs, drawn at 2x and then shaded
GLYPHS = {
    "B": ["XXXXXX.",
          "XX...XX",
          "XX...XX",
          "XX..XX.",
          "XXXXX..",
          "XX..XX.",
          "XX...XX",
          "XX...XX",
          "XX...XX",
          "XXXXXX."],
    "L": ["XX.....",
          "XX.....",
          "XX.....",
          "XX.....",
          "XX.....",
          "XX.....",
          "XX.....",
          "XX.....",
          "XX....X",
          "XXXXXXX"],
    "O": [".XXXXX.",
          "XX...XX",
          "XX...XX",
          "XX...XX",
          "XX...XX",
          "XX...XX",
          "XX...XX",
          "XX...XX",
          "XX...XX",
          ".XXXXX."],
    "D": ["XXXXX..",
          "XX..XX.",
          "XX...XX",
          "XX...XX",
          "XX...XX",
          "XX...XX",
          "XX...XX",
          "XX...XX",
          "XX..XX.",
          "XXXXX.."],
    "I": ["XXXXXX.",
          "..XX...",
          "..XX...",
          "..XX...",
          "..XX...",
          "..XX...",
          "..XX...",
          "..XX...",
          "..XX...",
          "XXXXXX."],
    "N": ["XX...XX",
          "XXX..XX",
          "XXX..XX",
          "XX.X.XX",
          "XX.X.XX",
          "XX..XXX",
          "XX..XXX",
          "XX...XX",
          "XX...XX",
          "XX...XX"],
    "E": ["XXXXXXX",
          "XX.....",
          "XX.....",
          "XX.....",
          "XXXXXX.",
          "XX.....",
          "XX.....",
          "XX.....",
          "XX.....",
          "XXXXXXX"],
}

LOGO_SCALE = 3
LOGO_PAD = 3
LOGO_DRIP_ROOM = 14

STONE_RAMP = [(70, 64, 76), (104, 96, 108), (142, 134, 144), (186, 178, 184)]


def make_logo():
    word = "BLOODLINE"
    rng = random.Random(3)
    glyph_w = 7 * LOGO_SCALE
    glyph_h = 10 * LOGO_SCALE
    gap = 3
    # The I is narrower than the rest
    widths = [(6 if letter == "I" else 7) * LOGO_SCALE for letter in word]
    width = sum(widths) + gap * (len(word) - 1) + LOGO_PAD * 2 + 2
    height = glyph_h + LOGO_PAD * 2 + LOGO_DRIP_ROOM
    mask = [[False] * width for _ in range(height)]

    left = LOGO_PAD
    letter_left = []
    for index, letter in enumerate(word):
        letter_left.append(left)
        rows = GLYPHS[letter]
        for gy in range(10):
            for gx in range(7):
                if rows[gy][gx] != "X":
                    continue
                for sy in range(LOGO_SCALE):
                    for sx in range(LOGO_SCALE):
                        mask[LOGO_PAD + gy * LOGO_SCALE + sy][left + gx * LOGO_SCALE + sx] = True
        left = left + widths[index] + gap

    def filled(x, y):
        return 0 <= x < width and 0 <= y < height and mask[y][x]

    image = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    pixels = image.load()
    top = LOGO_PAD
    for y in range(height):
        for x in range(width):
            if not mask[y][x]:
                continue
            # Stone face: lighter at the top, with a chiselled bevel
            value = 0.85 - (y - top) / glyph_h * 0.7
            if not filled(x, y - 1):
                value = 1.0                       # top edge catches the light
            elif not filled(x - 1, y):
                value = value + 0.2
            if not filled(x, y + 1) or not filled(x + 1, y):
                value = 0.05                      # bottom/right edge in shadow
            pixels[x, y] = STONE_RAMP[dither_step(x, y, value, len(STONE_RAMP))] + (255,)

    # Cracks through a few letters
    for letter_index in (1, 4, 7):
        x = letter_left[letter_index] + rng.randint(1, 3)
        y = top + rng.randint(2, 6)
        for _ in range(rng.randint(5, 9)):
            if filled(x, y):
                pixels[x, y] = (48, 42, 54, 255)
            x = x + rng.choice([0, 1])
            y = y + 1

    # Blood: pooled on the top edges, running down the faces and dripping off
    for x in range(width):
        for y in range(height):
            if filled(x, y) and not filled(x, y - 1) and rng.random() < 0.5:
                pixels[x, y] = BLOOD_LIGHT + (255,)
                if rng.random() < 0.5 and filled(x, y + 1):
                    pixels[x, y + 1] = BLOOD + (255,)
    drips = [(0, 1), (1, 9), (2, 12), (3, 3), (4, 8), (6, 2), (7, 5), (8, 11)]
    for letter_index, offset in drips:
        x = letter_left[letter_index] + offset % widths[letter_index]
        # Find the bottom of the letter in this column
        bottom = None
        for y in range(height - 1, -1, -1):
            if filled(x, y):
                bottom = y
                break
        if bottom is None:
            continue
        run = rng.randint(3, LOGO_DRIP_ROOM - 2)
        # Streak down the face first
        for y in range(bottom - rng.randint(4, 9), bottom + 1):
            if filled(x, y):
                pixels[x, y] = BLOOD + (255,)
        for y in range(bottom + 1, bottom + run):
            pixels[x, y] = (BLOOD if y < bottom + run - 2 else BLOOD_LIGHT) + (255,)
        # Round drop at the end
        drop = bottom + run
        if drop + 1 < height:
            pixels[x, drop] = BLOOD_LIGHT + (255,)
            if x + 1 < width:
                pixels[x + 1, drop] = BLOOD + (255,)
            pixels[x, drop + 1] = BLOOD_DARK + (255,)

    # Dark outline and a drop shadow, so it reads on any background
    final = Image.new("RGBA", (width + 2, height + 2), (0, 0, 0, 0))
    final_pixels = final.load()
    for y in range(height):
        for x in range(width):
            if pixels[x, y][3] == 0:
                continue
            for ox, oy in ((2, 2), (1, 2), (2, 1)):
                if final_pixels[x + ox, y + oy][3] == 0:
                    final_pixels[x + ox, y + oy] = (0, 0, 0, 170)
    for y in range(height):
        for x in range(width):
            if pixels[x, y][3] == 0:
                continue
            for ox, oy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                nx = x + ox
                ny = y + oy
                inside = 0 <= nx < width and 0 <= ny < height and pixels[nx, ny][3] != 0
                if not inside and final_pixels[nx + 1, ny + 1][3] != 255:
                    final_pixels[nx + 1, ny + 1] = OUTLINE + (255,)
    for y in range(height):
        for x in range(width):
            if pixels[x, y][3] != 0:
                final_pixels[x + 1, y + 1] = pixels[x, y]
    return final


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    background = make_background()
    background.save(os.path.join(OUT_DIR, "background.png"))
    logo = make_logo()
    logo.save(os.path.join(OUT_DIR, "logo.png"))

    # Where the animated parts go (js/title.js reads this as BL.TITLE_DATA)
    layout = {
        "width": WIDTH,
        "height": HEIGHT,
        "background": "assets/title/background.png",
        "logo": "assets/title/logo.png",
        "logoSize": [logo.width, logo.height],
        "torches": [{"x": x, "y": y} for x, y in TORCHES],
        "gate": {"x": GATE_X, "halfWidth": GATE_HALF, "spring": GATE_SPRING, "bottom": GATE_BOTTOM},
        "eyesY": EYES_Y,
        "floorTop": FLOOR_TOP,
    }
    with open(os.path.join(OUT_DIR, "title.json"), "w") as f:
        json.dump(layout, f, indent=2)
    print("Wrote assets/title/background.png, logo.png and title.json")


if __name__ == "__main__":
    main()
