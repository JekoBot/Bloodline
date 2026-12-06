# make_arena.py
# Draws the Bloodline battle arena as pixel art at 1x (900x500), with Pillow.
# Re-runnable: python3 tools/make_arena.py  (from the project root)
#
# Output (all in assets/arena/):
#   background.png      floor, back wall, pillars, rune circle, vignette (opaque)
#   decor_front.png     transparent; pillar tops and rubble at the very edges,
#                       drawn ABOVE the units
#   torch_flame.png     horizontal sheet, 6 frames of 16x24
#   torch_flame.json    frame size, animation, and where each torch goes
#   crystal_glow.png    horizontal sheet, 6 frames of 24x28
#   crystal_glow.json   frame size, animation, and where each crystal goes
#   manifest.json       list of the arena files
#   preview.html        shows the layers together, with the flames animating
#
# Draw order in the game:
#   background -> crystal_glow -> torch_flame -> (telegraphs, boss, party,
#   projectiles) -> decor_front -> top HUD bar

import json
import math
import os
import random

from PIL import Image

WIDTH = 900
HEIGHT = 500
HUD_HEIGHT = 30          # the game draws its info text in this strip
WALL_BOTTOM = 52         # the back wall goes from HUD_HEIGHT to here
CIRCLE_X = 450           # centre of the runic circle
CIRCLE_Y = 272
OUTLINE = (20, 18, 26)   # #14121a, same outline colour as the sprites

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "assets", "arena")

# Floor colours: low contrast, desaturated grey with a hint of purple-brown,
# so the bright role colours and the red boss attacks stay readable.
STONE_BASE = (54, 50, 56)
MORTAR = (33, 30, 37)
CRACK = (36, 33, 39)
INLAY_DARK = (40, 30, 36)        # groove of the rune circle
INLAY_BLOOD = (88, 40, 48)       # old dried blood in the grooves

# Wall / pillar colours
WALL_DARK = (30, 27, 35)
WALL_MID = (42, 38, 47)
WALL_LIGHT = (58, 53, 62)

# Crystal colours
CRYSTAL_DARK = (92, 18, 34)
CRYSTAL_MID = (168, 30, 52)
CRYSTAL_LIGHT = (232, 74, 92)
CRYSTAL_SHINE = (255, 178, 186)

# Torch positions: the sconce is drawn in the background, the flame sheet is
# drawn with its frame's top-left corner at (x, y).
TORCHES = [(150, 22), (330, 22), (554, 22), (734, 22)]
# Crystal clusters: bottom edge, and on the back wall next to the top pillars.
CRYSTALS = [(24, 470), (852, 470), (438, 476), (26, 28), (850, 28)]


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------

def clamp(value, low, high):
    return max(low, min(high, value))


def shade(color, amount):
    # Make a colour lighter (amount > 0) or darker (amount < 0)
    return (clamp(color[0] + amount, 0, 255),
            clamp(color[1] + amount, 0, 255),
            clamp(color[2] + amount, 0, 255))


def mix(color_a, color_b, t):
    # Blend two colours, t = 0 gives color_a, t = 1 gives color_b
    return (int(color_a[0] + (color_b[0] - color_a[0]) * t),
            int(color_a[1] + (color_b[1] - color_a[1]) * t),
            int(color_a[2] + (color_b[2] - color_a[2]) * t))


# 4x4 ordered dither table, used so gradients stay crisp pixel steps
BAYER = [[0, 8, 2, 10],
         [12, 4, 14, 6],
         [3, 11, 1, 9],
         [15, 7, 13, 5]]


def dither_step(x, y, value, levels):
    # Turn a 0..1 value into one of "levels" whole steps, with ordered dither
    threshold = (BAYER[y % 4][x % 4] + 0.5) / 16
    scaled = value * (levels - 1)
    step = int(scaled)
    if scaled - step > threshold:
        step = step + 1
    return clamp(step, 0, levels - 1)


def put(pixels, x, y, color):
    if 0 <= x < WIDTH and 0 <= y < HEIGHT:
        pixels[x, y] = color


# ---------------------------------------------------------------------------
# Floor: staggered flagstones with worn edges and cracks
# ---------------------------------------------------------------------------

def make_flagstones(rng):
    # Returns a list of stones as (left, top, right, bottom, tone)
    stones = []
    y = WALL_BOTTOM
    while y < HEIGHT:
        row_height = rng.choice([28, 30, 32, 36])
        x = -rng.randint(0, 40)
        while x < WIDTH:
            stone_width = rng.randint(36, 78)
            tone = rng.randint(-5, 4)
            if rng.random() < 0.3:
                # Split this slab into an upper and lower stone, so the
                # floor does not read as a regular brick wall
                split = y + rng.randint(10, row_height - 10)
                stones.append((x, y, x + stone_width, split, tone))
                stones.append((x, split, x + stone_width, y + row_height, rng.randint(-5, 4)))
            else:
                stones.append((x, y, x + stone_width, y + row_height, tone))
            x = x + stone_width
        y = y + row_height
    return stones


def draw_floor(pixels, rng):
    stones = make_flagstones(rng)
    for (left, top, right, bottom, tone) in stones:
        base = shade(STONE_BASE, tone)
        for y in range(top, min(bottom, HEIGHT)):
            for x in range(max(left, 0), min(right, WIDTH)):
                # 1px mortar line on the right and bottom of each stone
                if x == right - 1 or y == bottom - 1:
                    put(pixels, x, y, MORTAR)
                    continue
                # Top-left light source: light rim on the top/left edge,
                # dark rim on the bottom/right edge
                if y == top or x == left:
                    color = shade(base, 6)
                elif y == bottom - 2 or x == right - 2:
                    color = shade(base, -5)
                else:
                    # Grainy surface: a few close shades, no noisy contrast
                    grain = rng.random()
                    if grain < 0.07:
                        color = shade(base, -3)
                    elif grain < 0.11:
                        color = shade(base, 3)
                    else:
                        color = base
                put(pixels, x, y, color)
        # Chip a corner off some stones (worn floor)
        if rng.random() < 0.3:
            corner_x = left if rng.random() < 0.5 else right - 4
            corner_y = top if rng.random() < 0.5 else bottom - 4
            for dy in range(3):
                for dx in range(3 - dy):
                    cx = corner_x + (dx if corner_x == left else 2 - dx)
                    cy = corner_y + (dy if corner_y == top else 2 - dy)
                    put(pixels, cx, cy, MORTAR)


def draw_crack(pixels, rng, x, y, length):
    # A 1px crack that wanders, with a lighter pixel under it (chipped edge)
    direction = rng.uniform(0, math.pi * 2)
    for step in range(length):
        put(pixels, int(x), int(y), CRACK)
        put(pixels, int(x), int(y) + 1, shade(STONE_BASE, 5))
        direction = direction + rng.uniform(-0.6, 0.6)
        x = x + math.cos(direction)
        y = y + math.sin(direction)
        # Sometimes split into a small branch
        if rng.random() < 0.04 and length > 12:
            draw_crack(pixels, rng, x, y, length // 3)
        if y < WALL_BOTTOM + 2:
            break


def draw_cracks(pixels, rng):
    for i in range(38):
        x = rng.randint(10, WIDTH - 10)
        y = rng.randint(WALL_BOTTOM + 6, HEIGHT - 10)
        draw_crack(pixels, rng, x, y, rng.randint(8, 30))


def draw_blood_stains(pixels, rng):
    # A few faint old stains: just a slight warm tint, never bright red
    for i in range(7):
        centre_x = rng.randint(120, WIDTH - 120)
        centre_y = rng.randint(WALL_BOTTOM + 30, HEIGHT - 30)
        radius = rng.randint(8, 18)
        for y in range(centre_y - radius, centre_y + radius):
            for x in range(centre_x - radius * 2, centre_x + radius * 2):
                if not (0 <= x < WIDTH and 0 <= y < HEIGHT):
                    continue
                dist = math.hypot((x - centre_x) / 2.0, y - centre_y) / radius
                dist = dist + rng.uniform(-0.25, 0.25)
                if dist < 1:
                    r, g, b = pixels[x, y]
                    pixels[x, y] = (r + 4, max(g - 2, 0), max(b - 1, 0))


# ---------------------------------------------------------------------------
# Runic circle inlaid in the centre of the floor
# ---------------------------------------------------------------------------

# Tiny 5x7 rune shapes (original glyphs). "#" = groove pixel.
RUNES = [
    ["..#..", ".###.", "#.#.#", "..#..", "..#..", ".#.#.", "#...#"],
    ["#...#", ".#.#.", "..#..", "..#..", "..#..", ".#.#.", "#...#"],
    ["####.", "#..#.", "####.", "#.#..", "#..#.", "#...#", "#...."],
    ["..#..", ".#.#.", "#...#", ".#.#.", "..#..", "..#..", "..#.."],
    ["#.#.#", "#.#.#", "#####", "..#..", "..#..", "..#..", ".###."],
    ["..##.", ".#...", "#....", "#####", "....#", "...#.", ".##.."],
    ["#....", "##...", "#.#..", "#..#.", "#...#", "#....", "#...."],
    [".###.", "#...#", "....#", "..##.", "....#", "#...#", ".###."],
]


def groove(pixels, x, y, color):
    # One inlaid pixel: the groove itself plus a light chipped pixel below it
    # (light from the top-left, so the lower lip of the groove catches light)
    put(pixels, x, y, color)
    if 0 <= x < WIDTH and 0 <= y + 1 < HEIGHT:
        below = pixels[x, y + 1]
        if below != INLAY_DARK and below != INLAY_BLOOD:
            pixels[x, y + 1] = shade(below, 4)


def draw_ring(pixels, radius, color, squash):
    # Circle outline, squashed vertically a little to suggest a floor plane
    steps = int(radius * 8)
    for i in range(steps):
        angle = i / steps * math.pi * 2
        x = int(round(CIRCLE_X + math.cos(angle) * radius))
        y = int(round(CIRCLE_Y + math.sin(angle) * radius * squash))
        groove(pixels, x, y, color)


def draw_line(pixels, x1, y1, x2, y2, color):
    steps = int(max(abs(x2 - x1), abs(y2 - y1))) + 1
    for i in range(steps + 1):
        t = i / steps
        x = int(round(x1 + (x2 - x1) * t))
        y = int(round(y1 + (y2 - y1) * t))
        groove(pixels, x, y, color)


def draw_rune_circle(pixels, rng):
    squash = 0.8
    outer = 122
    # The circle is a round dais made of wedge-shaped slabs, which breaks up
    # the flagstone grid and marks the centre of the arena
    wedge_count = 12
    dais_base = shade(STONE_BASE, -3)
    for y in range(CIRCLE_Y - outer - 1, CIRCLE_Y + outer + 2):
        for x in range(CIRCLE_X - outer - 1, CIRCLE_X + outer + 2):
            dist = math.hypot(x - CIRCLE_X, (y - CIRCLE_Y) / squash)
            if dist > outer + 1:
                continue
            angle = math.atan2((y - CIRCLE_Y) / squash, x - CIRCLE_X) % (math.pi * 2)
            wedge = int(angle / (math.pi * 2) * wedge_count)
            tone = [0, -2, 1, -1, 2, -2, 0, 1, -1, 2, -2, 1][wedge]
            color = shade(dais_base, tone)
            grain = rng.random()
            if grain < 0.06:
                color = shade(color, -3)
            elif grain < 0.09:
                color = shade(color, 3)
            # Seams between the wedges (only in the outer rune band and
            # between the star and the inner seal)
            # how many pixels (along the arc) we are from the nearest seam
            wedge_size = math.pi * 2 / wedge_count
            seam_offset = min(angle % wedge_size, wedge_size - angle % wedge_size) * dist
            if seam_offset < 0.6 and dist > 22:
                color = shade(dais_base, -9)
            elif seam_offset < 1.4 and dist > 22:
                color = shade(dais_base, 3)     # lit lip beside the seam
            pixels[x, y] = color
    # Soft rim shadow just outside the dais (it is slightly sunken)
    steps = int(outer * 8)
    for i in range(steps):
        angle = i / steps * math.pi * 2
        if math.sin(angle) < 0.2:
            x = int(round(CIRCLE_X + math.cos(angle) * (outer + 2)))
            y = int(round(CIRCLE_Y + math.sin(angle) * (outer + 2) * squash))
            put(pixels, x, y, shade(STONE_BASE, -8))

    # Two outer rings with a band of runes between them
    draw_ring(pixels, outer, INLAY_DARK, squash)
    draw_ring(pixels, outer - 2, INLAY_BLOOD, squash)
    draw_ring(pixels, outer - 18, INLAY_BLOOD, squash)
    draw_ring(pixels, outer - 20, INLAY_DARK, squash)

    # Runes around the band
    rune_count = 20
    for i in range(rune_count):
        angle = i / rune_count * math.pi * 2 + 0.08
        centre_x = CIRCLE_X + math.cos(angle) * (outer - 10)
        centre_y = CIRCLE_Y + math.sin(angle) * (outer - 10) * squash
        rune = RUNES[i % len(RUNES)]
        for row in range(7):
            for col in range(5):
                if rune[row][col] == "#":
                    x = int(centre_x) - 2 + col
                    y = int(centre_y) - 3 + row
                    # Some rune pixels have worn away
                    if rng.random() < 0.88:
                        groove(pixels, x, y, INLAY_BLOOD)

    # Inner seven-pointed star (one point per generation of the bloodline)
    inner = outer - 26
    points = []
    for i in range(7):
        angle = -math.pi / 2 + i / 7 * math.pi * 2
        points.append((CIRCLE_X + math.cos(angle) * inner,
                       CIRCLE_Y + math.sin(angle) * inner * squash))
    for i in range(7):
        x1, y1 = points[i]
        x2, y2 = points[(i + 3) % 7]
        draw_line(pixels, x1, y1, x2, y2, (34, 26, 32))

    # Small centre circle with a drop shape (the bloodline seal)
    draw_ring(pixels, 20, INLAY_BLOOD, squash)
    draw_ring(pixels, 9, INLAY_DARK, squash)
    for row, line in enumerate(["..#..", ".###.", "#####", "#####", ".###."]):
        for col in range(5):
            if line[col] == "#":
                put(pixels, CIRCLE_X - 2 + col, CIRCLE_Y - 3 + row, INLAY_BLOOD)

    # Wear: break the grooves here and there by restoring floor colour
    for i in range(60):
        angle = rng.uniform(0, math.pi * 2)
        radius = rng.choice([outer, outer - 2, outer - 18, outer - 20])
        x = int(round(CIRCLE_X + math.cos(angle) * radius))
        y = int(round(CIRCLE_Y + math.sin(angle) * radius * squash))
        for dx in range(rng.randint(2, 4)):
            put(pixels, x + dx, y, shade(STONE_BASE, -2))


# ---------------------------------------------------------------------------
# Back wall (just below the HUD strip) and edge gutter
# ---------------------------------------------------------------------------

def draw_hud_strip(pixels):
    # Very dark carved lintel behind the HUD text, with a trim line at the bottom
    for y in range(HUD_HEIGHT):
        for x in range(WIDTH):
            color = (14, 13, 19)
            if y == HUD_HEIGHT - 3:
                color = (40, 34, 44)
            elif y == HUD_HEIGHT - 2:
                color = (26, 22, 30)
            elif y == HUD_HEIGHT - 1:
                color = OUTLINE
            pixels[x, y] = color


def draw_back_wall(pixels, rng):
    # Rows of small bricks between the HUD and the floor
    brick_height = 7
    row = 0
    for top in range(HUD_HEIGHT, WALL_BOTTOM - 4, brick_height):
        offset = (row % 2) * 9
        x = -offset
        while x < WIDTH:
            brick_width = 18
            tone = rng.randint(-3, 3)
            base = shade(WALL_MID, tone)
            for y in range(top, min(top + brick_height, WALL_BOTTOM - 4)):
                for px in range(max(x, 0), min(x + brick_width, WIDTH)):
                    if px == x + brick_width - 1 or y == top + brick_height - 1:
                        color = WALL_DARK
                    elif y == top:
                        color = shade(base, 7)
                    else:
                        color = base
                    pixels[px, y] = color
            x = x + brick_width
        row = row + 1
    # Arched niches between the torches (dark burial alcoves)
    for niche_x in range(60, WIDTH - 60, 90):
        if any(abs(niche_x - (tx + 8)) < 30 for (tx, ty) in TORCHES):
            continue
        draw_niche(pixels, niche_x, HUD_HEIGHT + 3)
    # Wall foot: a dark shadow line, then a worn step down onto the floor
    for x in range(WIDTH):
        pixels[x, WALL_BOTTOM - 4] = WALL_DARK
        pixels[x, WALL_BOTTOM - 3] = shade(WALL_LIGHT, -4)
        pixels[x, WALL_BOTTOM - 2] = shade(WALL_MID, -2)
        pixels[x, WALL_BOTTOM - 1] = OUTLINE
        # Shadow cast by the wall onto the first floor rows
        for y in range(WALL_BOTTOM, WALL_BOTTOM + 5):
            if dither_step(x, y, (WALL_BOTTOM + 5 - y) / 5.0, 2) == 1:
                pixels[x, y] = shade(pixels[x, y], -8)


def draw_niche(pixels, centre_x, top):
    # A small arch 12 wide and 15 tall, dark inside, lit rim on the top-left
    for y in range(top, top + 15):
        for x in range(centre_x - 6, centre_x + 6):
            dx = x - centre_x + 0.5
            dy = y - (top + 6)
            if dy < 0 and dx * dx + dy * dy * 1.0 > 36:
                continue
            inside = dy >= 0 or dx * dx + dy * dy * 1.0 < 20
            if inside and abs(dx) < 5:
                color = (16, 14, 20) if dx > -3 else (22, 19, 26)
            else:
                color = WALL_LIGHT if dx < 0 else WALL_DARK
            pixels[x, y] = color
    # Sill under the niche
    for x in range(centre_x - 7, centre_x + 7):
        pixels[x, top + 15] = WALL_LIGHT
        pixels[x, top + 16] = OUTLINE


def draw_edge_gutter(pixels):
    # A darker drain channel along the left, right and bottom edges
    for y in range(WALL_BOTTOM, HEIGHT):
        for x in range(WIDTH):
            edge = min(x, WIDTH - 1 - x, HEIGHT - 1 - y)
            if edge < 4:
                pixels[x, y] = shade(MORTAR, -4 + edge)
            elif edge == 4:
                pixels[x, y] = OUTLINE


def draw_side_walls(pixels, rng):
    # Low broken walls along the left and right edges, 8px thick, with
    # half-buried pillar bases every so often. They stay inside the outer
    # 12px, where unit centres can never be.
    for y in range(WALL_BOTTOM, HEIGHT):
        block = (y - WALL_BOTTOM) // 12
        for side in (0, 1):
            for i in range(8):
                x = i if side == 0 else WIDTH - 1 - i
                inner_edge = (i == 7)
                if inner_edge:
                    color = OUTLINE
                elif (y - WALL_BOTTOM) % 12 == 0:
                    color = WALL_DARK                     # joint between blocks
                elif i == 6:
                    color = WALL_LIGHT if side == 0 else WALL_DARK
                else:
                    color = shade(WALL_MID, ((block * 7 + side * 3) % 5) - 2)
                pixels[x, y] = color
    # Broken gaps: a few blocks have fallen, showing dark floor behind
    for side in (0, 1):
        for i in range(3):
            gap_top = WALL_BOTTOM + 12 * rng.randint(3, 34)
            for y in range(gap_top + 1, min(gap_top + 12, HEIGHT)):
                for i2 in range(3, 8):
                    x = i2 if side == 0 else WIDTH - 1 - i2
                    pixels[x, y] = shade(MORTAR, -4) if i2 < 7 else OUTLINE
    # Pillar bases sticking out of the side walls
    for y in range(WALL_BOTTOM + 70, HEIGHT - 60, 110):
        for side in (0, 1):
            for py in range(y, y + 18):
                for i in range(12):
                    x = i if side == 0 else WIDTH - 1 - i
                    if i == 11 or py == y or py == y + 17:
                        color = OUTLINE
                    elif py == y + 1:
                        color = WALL_LIGHT
                    elif i >= 9:
                        color = WALL_LIGHT if side == 0 else WALL_DARK
                    else:
                        color = WALL_MID
                    pixels[x, py] = color
            # shadow on the floor below the base
            for i in range(12):
                x = i if side == 0 else WIDTH - 1 - i
                pixels[x, y + 18] = shade(pixels[x, y + 18], -10)


def draw_sconce(pixels, x, y):
    # Iron torch holder on the back wall; the flame sheet is drawn above it.
    # x, y is the top-left of the 16x24 flame frame.
    centre = x + 8
    for py in range(y + 17, y + 26):
        put(pixels, centre - 1, py, (24, 22, 28))
        put(pixels, centre, py, (52, 46, 50))
    # cup
    for px in range(centre - 3, centre + 4):
        put(pixels, px, y + 17, (64, 56, 58))
        put(pixels, px, y + 18, (34, 30, 36))
    put(pixels, centre - 4, y + 16, (34, 30, 36))
    put(pixels, centre + 4, y + 16, (34, 30, 36))
    # warm light splash on the wall around the sconce
    for py in range(y + 8, WALL_BOTTOM - 4):
        for px in range(centre - 16, centre + 17):
            dist = math.hypot(px - centre, (py - (y + 14)) * 1.4) / 18.0
            if dist < 1 and dither_step(px, py, 1 - dist, 3) > 0:
                r, g, b = pixels[px, py]
                pixels[px, py] = (min(r + 14, 255), min(g + 6, 255), b)


def draw_torch_light_pool(pixels, x):
    # Faint warm light on the floor below each torch
    centre = x + 8
    for py in range(WALL_BOTTOM, WALL_BOTTOM + 30):
        for px in range(centre - 40, centre + 41):
            if not (0 <= px < WIDTH):
                continue
            dist = math.hypot((px - centre) / 40.0, (py - WALL_BOTTOM) / 30.0)
            if dist < 1 and dither_step(px, py, 1 - dist, 3) > 0:
                r, g, b = pixels[px, py]
                pixels[px, py] = (min(r + 6, 255), min(g + 3, 255), b)


# ---------------------------------------------------------------------------
# Broken pillars in the four corners (background part)
# ---------------------------------------------------------------------------

def draw_pillar(pixels, rng, left, top, width, height, broken):
    # A round column seen from the front: shaded left-to-right
    for y in range(top, top + height):
        for x in range(left, left + width):
            t = (x - left) / (width - 1)
            if x == left or x == left + width - 1:
                color = OUTLINE
            elif t < 0.3:
                color = WALL_LIGHT
            elif t < 0.7:
                color = WALL_MID
            else:
                color = WALL_DARK
            # vertical fluting lines
            if (x - left) % 5 == 0 and 0 < x - left < width - 1:
                color = shade(color, -6)
            put(pixels, x, y, color)
    # Jagged broken top
    if broken:
        for x in range(left, left + width):
            bite = rng.randint(0, 5)
            for y in range(top, top + bite):
                put(pixels, x, y, pixels_floor(pixels, x, y))
            put(pixels, x, top + bite, OUTLINE if x in (left, left + width - 1) else WALL_LIGHT)
    # Base plinth
    for y in range(top + height, top + height + 5):
        for x in range(left - 3, left + width + 3):
            if y == top + height + 4 or x in (left - 3, left + width + 2):
                color = OUTLINE
            elif y == top + height:
                color = WALL_LIGHT
            else:
                color = WALL_MID
            put(pixels, x, y, color)


def pixels_floor(pixels, x, y):
    # Colour to show where a pillar top has broken away: the wall behind
    if y < WALL_BOTTOM:
        return WALL_MID
    return shade(STONE_BASE, -6)


def draw_rubble(pixels, rng, centre_x, centre_y, count, spread):
    # Small fallen stones lying on the floor
    for i in range(count):
        x = centre_x + rng.randint(-spread, spread)
        y = centre_y + rng.randint(-spread // 2, spread // 2)
        size = rng.randint(2, 4)
        for dy in range(size):
            for dx in range(size + 1):
                if dy == 0:
                    color = WALL_LIGHT
                elif dy == size - 1 or dx == size:
                    color = OUTLINE
                else:
                    color = WALL_MID
                put(pixels, x + dx, y + dy, color)


def draw_corner_pillars(pixels, rng):
    # Top corners: tall pillars standing against the back wall
    draw_pillar(pixels, rng, 6, 18, 16, 58, True)
    draw_pillar(pixels, rng, WIDTH - 22, 18, 16, 58, True)
    # Bottom corners: pillar stumps
    draw_pillar(pixels, rng, 6, HEIGHT - 34, 16, 26, True)
    draw_pillar(pixels, rng, WIDTH - 22, HEIGHT - 34, 16, 26, True)
    # Fallen bits around the stumps
    draw_rubble(pixels, rng, 34, HEIGHT - 14, 6, 10)
    draw_rubble(pixels, rng, WIDTH - 38, HEIGHT - 14, 6, 10)


def draw_crystal_sockets(pixels):
    # Dark cracked ground where each crystal cluster grows out of the floor
    for (x, y) in CRYSTALS:
        centre_x = x + 12
        base_y = y + 25
        for py in range(base_y - 2, base_y + 3):
            for px in range(centre_x - 11, centre_x + 12):
                dist = math.hypot((px - centre_x) / 11.0, (py - base_y) / 3.0)
                if dist < 1:
                    put(pixels, px, py, mix(MORTAR, (60, 20, 30), 0.4))


# ---------------------------------------------------------------------------
# Vignette: darker toward the edges, in dithered steps
# ---------------------------------------------------------------------------

def apply_vignette(pixels):
    for y in range(HUD_HEIGHT, HEIGHT):
        for x in range(WIDTH):
            nx = (x - WIDTH / 2) / (WIDTH / 2)
            ny = (y - (HUD_HEIGHT + HEIGHT) / 2) / ((HEIGHT - HUD_HEIGHT) / 2)
            dist = math.sqrt(nx * nx * 0.8 + ny * ny * 0.9)
            amount = clamp((dist - 0.45) / 0.6, 0, 1)
            step = dither_step(x, y, amount, 5)     # 0..4 darkness steps
            if step > 0:
                r, g, b = pixels[x, y]
                factor = 1 - step * 0.11
                pixels[x, y] = (int(r * factor), int(g * factor), int(b * factor + step))


# ---------------------------------------------------------------------------
# Layer 1: background.png
# ---------------------------------------------------------------------------

def make_background():
    rng = random.Random(1717)
    image = Image.new("RGB", (WIDTH, HEIGHT), STONE_BASE)
    pixels = image.load()
    draw_floor(pixels, rng)
    draw_cracks(pixels, rng)
    draw_blood_stains(pixels, rng)
    draw_rune_circle(pixels, rng)
    draw_hud_strip(pixels)
    draw_back_wall(pixels, rng)
    for (x, y) in TORCHES:
        draw_torch_light_pool(pixels, x)
    draw_edge_gutter(pixels)
    draw_side_walls(pixels, rng)
    apply_vignette(pixels)
    draw_corner_pillars(pixels, rng)
    draw_crystal_sockets(pixels)
    for (x, y) in TORCHES:
        draw_sconce(pixels, x, y)
    draw_hud_strip(pixels)          # keep the HUD strip clean on top of it all
    return image


# ---------------------------------------------------------------------------
# Layer 3: decor_front.png (above units, only at the edges)
# ---------------------------------------------------------------------------

def make_decor_front():
    rng = random.Random(99)
    image = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    pixels = image.load()

    # Bottom lip of the arena: a broken stone ledge only 6px tall
    for x in range(WIDTH):
        lip = 6 if rng.random() > 0.08 else 4
        for y in range(HEIGHT - lip, HEIGHT):
            if y == HEIGHT - lip:
                color = WALL_LIGHT
            elif y == HEIGHT - lip + 1:
                color = WALL_MID
            else:
                color = WALL_DARK
            if (x + 3) % 22 == 0:      # joints between ledge blocks
                color = OUTLINE
            pixels[x, y] = color + (255,)

    # Front pillar stubs at the two bottom corners (stick up above the ledge)
    for left in (0, WIDTH - 12):
        for y in range(HEIGHT - 16, HEIGHT):
            for x in range(left, left + 12):
                t = (x - left) / 11.0
                if y == HEIGHT - 16 or x in (left, left + 11):
                    color = OUTLINE
                elif y == HEIGHT - 15:
                    color = WALL_LIGHT
                elif t < 0.4:
                    color = WALL_LIGHT if y < HEIGHT - 8 else WALL_MID
                else:
                    color = WALL_DARK
                pixels[x, y] = color + (255,)

    # Hanging chains from the top corners, thin so they never hide a unit
    for chain_x in (28, WIDTH - 30):
        for y in range(HUD_HEIGHT, HUD_HEIGHT + 22):
            if (y // 2) % 2 == 0:
                pixels[chain_x, y] = (70, 64, 70, 255)
                pixels[chain_x + 1, y] = (34, 30, 36, 255)
            else:
                pixels[chain_x, y] = (34, 30, 36, 255)
                pixels[chain_x + 1, y] = (70, 64, 70, 255)
    return image


# ---------------------------------------------------------------------------
# Layer 2a: torch_flame sheet (6 frames, 16x24)
# ---------------------------------------------------------------------------

FLAME_W = 16
FLAME_H = 24
FLAME_FRAMES = 6


def draw_flame_frame(image, frame_left, frame):
    pixels = image.load()
    centre = frame_left + 8
    # Each frame sways the tip and changes its height a bit
    sway = [0, 1, 1, 0, -1, -1][frame]
    height = [12, 13, 11, 13, 12, 11][frame]
    base_y = 17
    # Soft glow halo (semi-transparent, dithered rings)
    for y in range(0, FLAME_H):
        for x in range(FLAME_W):
            dist = math.hypot(x - 8, (y - 11) * 0.8) / 9.0
            glow = 1 - dist + [0, 0.05, -0.04, 0.06, 0, -0.05][frame]
            if glow > 0:
                alpha = dither_step(x, y + frame, glow, 3) * 26
                if alpha > 0:
                    pixels[frame_left + x, y] = (255, 140, 60, alpha)
    # Flame body: layers from outer dark red to white-yellow core.
    # Teardrop profile: widest a third of the way up, rounded at the bottom,
    # thin curling tip.
    layers = [((190, 54, 30), 1.0, 0), ((240, 120, 40), 0.75, 0),
              ((255, 200, 90), 0.5, 1), ((255, 244, 200), 0.28, 1)]
    for color, scale, lift in layers:
        layer_height = max(3, int(round(height * scale)))
        for i in range(layer_height):
            y = base_y - lift - i
            t = i / layer_height
            if t < 0.3:
                profile = math.sqrt(t / 0.3) * 0.6 + 0.4    # rounded bottom
            else:
                profile = (1 - t) / 0.7                     # taper to the tip
            half_width = profile * 3.6 * (0.45 + scale * 0.55)
            lean = sway * t * t * 2.5
            left = int(round(centre + lean - half_width))
            right = int(round(centre + lean + half_width))
            for x in range(left, right + 1):
                pixels[x, y] = color + (255,)
    # A spark above the flame on some frames
    if frame in (1, 4):
        pixels[centre + sway * 2, base_y - height - 2] = (255, 200, 90, 255)


def make_torch_sheet():
    image = Image.new("RGBA", (FLAME_W * FLAME_FRAMES, FLAME_H), (0, 0, 0, 0))
    for frame in range(FLAME_FRAMES):
        draw_flame_frame(image, frame * FLAME_W, frame)
    info = {
        "frameWidth": FLAME_W,
        "frameHeight": FLAME_H,
        "animations": {"burn": {"start": 0, "count": FLAME_FRAMES, "fps": 10}},
        "placement": "x, y = top-left corner where each frame is drawn on the 900x500 canvas",
        "positions": [{"x": x, "y": y} for (x, y) in TORCHES],
    }
    return image, info


# ---------------------------------------------------------------------------
# Layer 2b: crystal_glow sheet (6 frames, 24x28): blood-red crystal cluster
# that pulses brighter and dimmer
# ---------------------------------------------------------------------------

CRYSTAL_W = 24
CRYSTAL_H = 28
CRYSTAL_FRAMES = 6

# Each shard: (base x, base y, tip x, tip y, half width at base)
SHARDS = [(12, 25, 12, 4, 4), (6, 25, 3, 12, 3), (18, 25, 21, 11, 3),
          (9, 26, 8, 17, 2), (15, 26, 16, 16, 2)]


def draw_shard(pixels, frame_left, shard, brightness):
    base_x, base_y, tip_x, tip_y, half = shard
    length = base_y - tip_y
    for i in range(length + 1):
        t = i / length
        y = base_y - i
        x_mid = base_x + (tip_x - base_x) * t
        width = half * (1 - t) + 0.5
        left = int(round(x_mid - width))
        right = int(round(x_mid + width))
        for x in range(left, right + 1):
            if x == left or x == right:
                color = OUTLINE if i < length - 1 else CRYSTAL_DARK
            elif x - left <= (right - left) // 2 - 1:
                color = CRYSTAL_LIGHT      # lit face (top-left light)
            elif x - left <= (right - left) // 2:
                color = CRYSTAL_MID
            else:
                color = CRYSTAL_DARK       # shaded face
            if color != OUTLINE:
                # dim frames are darker; the brightest frame is a touch hotter
                if brightness > 0.8:
                    color = mix(color, (255, 140, 150), (brightness - 0.8) * 0.8)
                else:
                    color = mix((10, 4, 8), color, 0.55 + brightness * 0.45)
            pixels[frame_left + x, y] = color + (255,)
    # Shine pixel near the tip on the lit side
    pixels[frame_left + int(tip_x), tip_y + 2] = mix(CRYSTAL_LIGHT, CRYSTAL_SHINE, brightness) + (255,)


def make_crystal_sheet():
    image = Image.new("RGBA", (CRYSTAL_W * CRYSTAL_FRAMES, CRYSTAL_H), (0, 0, 0, 0))
    pixels = image.load()
    brightness_per_frame = [0.55, 0.7, 0.85, 1.0, 0.85, 0.7]
    for frame in range(CRYSTAL_FRAMES):
        frame_left = frame * CRYSTAL_W
        brightness = brightness_per_frame[frame]
        # Red glow halo behind the crystals
        for y in range(CRYSTAL_H):
            for x in range(CRYSTAL_W):
                dist = math.hypot(x - 12, (y - 17) * 1.1) / 13.0
                glow = (1 - dist) * brightness
                if glow > 0:
                    alpha = dither_step(x, y, glow, 4) * 22
                    if alpha > 0:
                        pixels[frame_left + x, y] = (220, 40, 60, alpha)
        for shard in SHARDS:
            draw_shard(pixels, frame_left, shard, brightness)
    info = {
        "frameWidth": CRYSTAL_W,
        "frameHeight": CRYSTAL_H,
        "animations": {"pulse": {"start": 0, "count": CRYSTAL_FRAMES, "fps": 6}},
        "placement": "x, y = top-left corner where each frame is drawn on the 900x500 canvas",
        "positions": [{"x": x, "y": y} for (x, y) in CRYSTALS],
    }
    return image, info


# ---------------------------------------------------------------------------
# Manifest and preview page
# ---------------------------------------------------------------------------

PREVIEW_HTML = """<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Bloodline arena preview</title>
<style>
  body { background: #0b0b10; color: #d8d8e0; font-family: sans-serif; }
  canvas { image-rendering: pixelated; border: 1px solid #333; }
  label { margin-right: 16px; }
</style>
</head>
<body>
<h2>Bloodline arena (layers composited, flames and crystals animating)</h2>
<p>
  <label><input type="checkbox" id="showUnits" checked> placeholder units</label>
  <label><input type="checkbox" id="showFront" checked> decor_front</label>
  <label>zoom <select id="zoom"><option>1</option><option selected>2</option></select></label>
</p>
<canvas id="view" width="900" height="500"></canvas>
<script>
const names = ["background", "decor_front", "torch_flame", "crystal_glow"];
const images = {};
let loaded = 0;
let torch = null;
let crystal = null;

for (const name of names) {
    images[name] = new Image();
    images[name].onload = function () { loaded++; };
    images[name].src = name + ".png";
}
fetch("torch_flame.json").then(r => r.json()).then(j => { torch = j; });
fetch("crystal_glow.json").then(r => r.json()).then(j => { crystal = j; });

const canvas = document.getElementById("view");
const ctx = canvas.getContext("2d");
document.getElementById("zoom").onchange = function () {
    canvas.style.width = (900 * this.value) + "px";
};
canvas.style.width = "1800px";

function drawSheet(image, info, name, time) {
    const anim = info.animations[name];
    const frame = anim.start + Math.floor(time * anim.fps) % anim.count;
    for (const p of info.positions) {
        ctx.drawImage(image, frame * info.frameWidth, 0, info.frameWidth, info.frameHeight,
                      p.x, p.y, info.frameWidth, info.frameHeight);
    }
}

function drawUnits() {
    const colors = ["#4f7cff", "#ff8a3d", "#3ddc84", "#f2d544"];
    for (let i = 0; i < 4; i++) {
        const y = 30 + 470 * (i + 1) / 5;
        ctx.beginPath();
        ctx.arc(110, y, 14, 0, Math.PI * 2);
        ctx.fillStyle = colors[i];
        ctx.fill();
    }
    ctx.fillStyle = "#b23a48";
    ctx.fillRect(750 - 32, 265 - 32, 64, 64);
    ctx.fillStyle = "#ff6b6b";
    for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.arc(650 - i * 70, 265 - i * 12, 5, 0, Math.PI * 2);
        ctx.fill();
    }
}

function loop(now) {
    ctx.imageSmoothingEnabled = false;
    if (loaded === names.length && torch && crystal) {
        const time = now / 1000;
        ctx.drawImage(images.background, 0, 0);
        drawSheet(images.crystal_glow, crystal, "pulse", time);
        drawSheet(images.torch_flame, torch, "burn", time);
        if (document.getElementById("showUnits").checked) { drawUnits(); }
        if (document.getElementById("showFront").checked) { ctx.drawImage(images.decor_front, 0, 0); }
    }
    requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
</script>
</body>
</html>
"""


def main():
    os.makedirs(OUT_DIR, exist_ok=True)

    background = make_background()
    background.save(os.path.join(OUT_DIR, "background.png"))

    decor_front = make_decor_front()
    decor_front.save(os.path.join(OUT_DIR, "decor_front.png"))

    torch_sheet, torch_info = make_torch_sheet()
    torch_sheet.save(os.path.join(OUT_DIR, "torch_flame.png"))
    with open(os.path.join(OUT_DIR, "torch_flame.json"), "w") as f:
        json.dump(torch_info, f, indent=2)

    crystal_sheet, crystal_info = make_crystal_sheet()
    crystal_sheet.save(os.path.join(OUT_DIR, "crystal_glow.png"))
    with open(os.path.join(OUT_DIR, "crystal_glow.json"), "w") as f:
        json.dump(crystal_info, f, indent=2)

    manifest = {
        "drawOrder": ["background", "crystal_glow", "torch_flame",
                      "(game: telegraphs, boss, party, projectiles, text)",
                      "decor_front", "(game: top HUD bar, 30px)"],
        "assets": [
            {"path": "assets/arena/background.png", "size": [WIDTH, HEIGHT],
             "purpose": "Opaque arena floor, back wall, corner pillars, rune circle, vignette. Draw first."},
            {"path": "assets/arena/crystal_glow.png", "size": [CRYSTAL_W * CRYSTAL_FRAMES, CRYSTAL_H],
             "frames": CRYSTAL_FRAMES, "data": "assets/arena/crystal_glow.json",
             "purpose": "Pulsing blood-red crystal clusters at the edges. Draw after background."},
            {"path": "assets/arena/torch_flame.png", "size": [FLAME_W * FLAME_FRAMES, FLAME_H],
             "frames": FLAME_FRAMES, "data": "assets/arena/torch_flame.json",
             "purpose": "Animated wall torch flames over the sconces. Draw after background."},
            {"path": "assets/arena/decor_front.png", "size": [WIDTH, HEIGHT],
             "purpose": "Transparent edge ledge, corner stubs and chains. Draw above units, below the HUD bar."},
        ],
    }
    with open(os.path.join(OUT_DIR, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=2)

    with open(os.path.join(OUT_DIR, "preview.html"), "w") as f:
        f.write(PREVIEW_HTML)

    print("Arena written to", OUT_DIR)


if __name__ == "__main__":
    main()
