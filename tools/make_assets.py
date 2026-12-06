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
        if x1 < x0 or y1 < y0:
            return      # nothing to draw (e.g. legs fully folded in a kneel)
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
#
# Every animation is a list of frames. timed(frames, durations) also gives each
# frame its own length in seconds, so an impact frame can be held longer than
# the wind-up around it. save_character writes those as "durations" in the json.
# ---------------------------------------------------------------------------

GROUND = 29  # bottom row of the feet in a 32x32 party frame


class TimedFrames(list):
    """A list of frames that also remembers how long each frame is shown."""
    durations = None


def timed(frames, durations):
    result = TimedFrames(frames)
    result.durations = list(durations)
    return result


def squash_body(body, scale_x, scale_y):
    """Squash and stretch: resize the body around the middle of the feet, keeping
    the feet on the ground. scale_y < 1 squashes (landing), > 1 stretches (jump)."""
    box = body.getbbox()
    if box is None or (scale_x == 1 and scale_y == 1):
        return body
    part = body.crop(box)
    new_w = max(1, int(round(part.size[0] * scale_x)))
    new_h = max(1, int(round(part.size[1] * scale_y)))
    part = part.resize((new_w, new_h), Image.NEAREST)
    result = Image.new("RGBA", body.size, (0, 0, 0, 0))
    centre_x = (box[0] + box[2]) // 2
    result.paste(part, (centre_x - new_w // 2, box[3] - new_h), part)
    return result


def finish_pose(frame, squash=(1, 1), lift=0):
    """finish() with optional squash/stretch and a whole-sprite lift (for jumps)."""
    body = squash_body(frame.body, squash[0], squash[1])
    image = add_outline(body)
    image.alpha_composite(frame.fx)
    if lift:
        image = shift(image, 0, -lift)
    return image


def pose_frames(draw_function, pal, poses, fx=None):
    """Draw one frame per pose. A pose may carry "squash": (sx, sy) and "lift": px.
    fx(frame, index, pose) can add sparks and glows on the fx layer."""
    frames = []
    for index, pose in enumerate(poses):
        frame = Frame(32)
        draw_function(frame, pal, pose)
        if fx is not None:
            fx(frame, index, pose)
        frames.append(finish_pose(frame, pose.get("squash", (1, 1)), pose.get("lift", 0)))
    return frames


def hurt_frames(draw_function, palette, base_pose):
    """3 frames: white flash with a 1px recoil, red with a 2px recoil, then
    half-red while settling back. Party members face right, so recoil is left."""
    frames = []
    for ramp, back, amount in [(FLASH_RAMP, -1, 1.0), (RED_RAMP, -2, 1.0), (RED_RAMP, -1, 0.45)]:
        frame = Frame(32)
        draw_function(frame, palette, dict(base_pose, lean=base_pose.get("lean", 0) - 1, up=1))
        moved = shift(frame.body, back, 0)
        if amount >= 1.0:
            body = ramp_recolour(moved, ramp)
        else:
            body = tint(moved, ramp[1], amount)
        frames.append(add_outline(body))
    return timed(frames, [0.05, 0.08, 0.1])


def lay_down(body, angle, ground):
    """Rotate a body layer (positive = falls backward, negative = forward),
    then sit it on the ground, centred."""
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


def death_sequence(draw_function, pal, steps, ground_item=None):
    """Role-specific collapse. Each step is (pose, angle, tint_amount, fx).
    angle 0 = drawn standing/kneeling as posed, otherwise the body is rotated and
    laid on the ground (rotation before outline keeps the outline clean).
    ground_item(frame) draws the dropped weapon lying on the floor in later frames.
    Every frame stays solid: the battle already dims a dead unit."""
    frames = []
    for pose, angle, tint_amount, fx in steps:
        frame = Frame(32)
        draw_function(frame, pal, dict(pose, dead=True))
        body = frame.body
        if angle != 0:
            body = lay_down(body, angle, GROUND)
        if tint_amount > 0:
            body = tint(body, RED_RAMP[0], tint_amount * 0.55)
        floor = Frame(32)
        if ground_item is not None and pose.get("dropped"):
            ground_item(floor)
        floor.body.alpha_composite(body)
        image = add_outline(floor.body)
        if fx is not None:
            fx_frame = Frame(32)
            fx(fx_frame)
            image.alpha_composite(fx_frame.fx)
        frames.append(image)
    return frames


def dust_puff(frame, spread, colour=None):
    """Little dust clouds at the feet (landing, stomping)."""
    if colour is None:
        colour = CLOTH_DARK
    for x in (15 - spread, 16 + spread):
        frame.fx_px(x, GROUND, colour)
        frame.fx_px(x + (1 if x > 16 else -1), GROUND - 1, colour)
    if spread > 3:
        frame.fx_px(15 - spread - 2, GROUND - 2, CLOTH)
        frame.fx_px(16 + spread + 2, GROUND - 2, CLOTH)


def flash_star(frame, x, y, size):
    """A 4-point white impact star (crits, big hits)."""
    frame.fx_px(x, y, WHITE)
    for d in range(1, size + 1):
        colour = WHITE if d < size else hex_rgb("#ffe8a8")
        frame.fx_px(x + d, y, colour)
        frame.fx_px(x - d, y, colour)
        frame.fx_px(x, y + d, colour)
        frame.fx_px(x, y - d, colour)
    frame.fx_px(x + 1, y + 1, hex_rgb("#ffe8a8"))
    frame.fx_px(x - 1, y - 1, hex_rgb("#ffe8a8"))


# Walking: (front foot x, front foot lift, back foot x, back foot lift, body bob)
WALK_STEPS = [
    (2, 0, -2, 0, 0),     # contact: legs apart
    (1, 0, -1, 1, 1),     # down: weight on the front foot
    (0, 0, 0, 2, 0),      # passing: back foot swings through
    (-2, 0, 2, 0, 0),     # contact, other leg in front
    (-1, 1, 1, 0, 1),
    (0, 2, 0, 0, 0),
]
BACKSTEP = [
    (-1, 0, 1, 0, 0),
    (-2, 1, 0, 0, 1),
    (1, 0, -1, 0, 0),
    (0, 0, -2, 1, 1),
]


def walk_poses(base, flutter_key=None):
    poses = []
    for index, (fx_, fl, bx, bl, bob) in enumerate(WALK_STEPS):
        pose = dict(base, step=(fx_, fl, bx, bl), up=base.get("up", 0) + bob, lean=base.get("lean", 0) + 1)
        if flutter_key:
            pose[flutter_key] = index % 3
        poses.append(pose)
    return poses


def backstep_poses(base, flutter_key=None):
    poses = []
    for index, (fx_, fl, bx, bl, bob) in enumerate(BACKSTEP):
        pose = dict(base, step=(fx_, fl, bx, bl), up=base.get("up", 0) + bob, lean=base.get("lean", 0) - 1)
        if flutter_key:
            pose[flutter_key] = 2 - index % 3
        poses.append(pose)
    return poses


def spawn_frames(draw_function, pal, base, flutter_key=None):
    """Drop in from above: stretched in the air, squash on landing with dust, settle."""
    steps = [
        # lift, squash (x, y), crouch, dust
        (10, (0.9, 1.15), 0, 0),
        (5, (0.92, 1.12), 0, 0),
        (0, (1.2, 0.78), 3, 4),
        (0, (1.08, 0.9), 2, 6),
        (1, (0.97, 1.05), 0, 0),
        (0, (1, 1), 0, 0),
    ]
    frames = []
    for index, (lift, squash, crouch, dust) in enumerate(steps):
        pose = dict(base, up=base.get("up", 0) + crouch, squash=squash, lift=lift)
        if flutter_key:
            pose[flutter_key] = 2 if lift else index % 3
        frame = Frame(32)
        draw_function(frame, pal, pose)
        if dust:
            dust_puff(frame, dust)
        image = finish_pose(frame, squash, lift)
        if index == 0:
            image = fade(image, 0.75)
        frames.append(image)
    return timed(frames, [0.06, 0.05, 0.1, 0.08, 0.08, 0.12])


def legs_with_step(pose):
    """(front x shift, front lift, back x shift, back lift, kneel) from a pose."""
    front_x, front_lift, back_x, back_lift = pose.get("step", (0, 0, 0, 0))
    return front_x, front_lift, back_x, back_lift, pose.get("kneel", 0)


IDLE_TIMES = [0.24, 0.14, 0.18, 0.24, 0.14, 0.18]


# ---------------------------------------------------------------------------
# TANK  (ai "tank"): broad armoured knight with a tower shield and a mace
# pose keys: up (upper body y offset), lean (upper body x offset),
#            shield_x / shield_y (extra shield offset), mace (handle angle in degrees),
#            mace_front + mace_hand (x, y): swing the mace in front of the body,
#            step / kneel (legs), plume (0-2 flutter), no_mace / no_shield (dropped)
# ---------------------------------------------------------------------------

def draw_mace(frame, hand_x, hand_y, angle_degrees):
    mace_angle = math.radians(angle_degrees)
    head_x = round(hand_x + math.cos(mace_angle) * 11)
    head_y = round(hand_y - math.sin(mace_angle) * 11)
    frame.line(hand_x, hand_y, head_x, head_y, LEATHER)
    frame.ellipse(head_x - 2, head_y - 2, head_x + 2, head_y + 2, METAL_DARK)
    frame.px(head_x - 1, head_y - 1, METAL)
    frame.px(head_x, head_y - 3, METAL_DARK)                  # flanges sticking out of the mace head
    frame.px(head_x - 3, head_y, METAL_DARK)
    frame.px(head_x + 3, head_y, METAL_DARK)
    return head_x, head_y


def draw_tank(frame, pal, pose):
    kneel = pose.get("kneel", 0)
    u = pose.get("lean", 0)
    v = pose.get("up", 0) + kneel
    sx = u + pose.get("shield_x", 0)
    sy = v + pose.get("shield_y", 0)
    front_x, front_lift, back_x, back_lift, _ = legs_with_step(pose)

    # mace held in the back hand (drawn first so the body covers the grip)
    if not pose.get("no_mace") and not pose.get("mace_front"):
        draw_mace(frame, 9 + u, 20 + v, pose.get("mace", 105))

    # plume on the helmet, fluttering behind (secondary motion)
    plume = pose.get("plume", 0)
    frame.rect(8 + u, 3 + v, 10 + u, 4 + v, pal["main"])
    frame.px(7 + u, 4 + v + (plume == 1), pal["main"])
    frame.px(6 + u, 4 + v + plume, pal["dark"])
    frame.px(7 + u, 5 + v + (plume == 2), pal["dark"])

    # legs: armoured greaves; a step moves a foot, a kneel shortens the legs
    top = 24 + kneel
    frame.rect(10 + back_x, top, 13 + back_x, GROUND - back_lift, METAL_DARK)
    frame.rect(16 + front_x, top, 19 + front_x, GROUND - front_lift, METAL_DARK)
    frame.rect(10 + back_x, top, 11 + back_x, GROUND - 2 - back_lift, METAL)
    frame.rect(16 + front_x, top, 17 + front_x, GROUND - 2 - front_lift, METAL)
    frame.rect(9 + back_x, GROUND - 1 - back_lift, 13 + back_x, GROUND - back_lift, pal["dark"])      # back boot
    frame.rect(16 + front_x, GROUND - 1 - front_lift, 20 + front_x, GROUND - front_lift, pal["dark"])  # front boot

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
    if not pose.get("no_shield"):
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

    # mace swung in front of the body (big overhead smash)
    if not pose.get("no_mace") and pose.get("mace_front"):
        hand_x, hand_y = pose.get("mace_hand", (20, 16))
        draw_mace(frame, hand_x + u, hand_y + v, pose.get("mace", 105))
        frame.rect(hand_x + u - 1, hand_y + v - 1, hand_x + u, hand_y + v, METAL_DARK)   # gauntlet


def tank_shield_sparks(frame, x, y_top, y_bottom, bright):
    for y in range(y_top, y_bottom + 1, 3):
        frame.fx_px(x, y, WHITE if bright else METAL)
        frame.fx_px(x + 1, y + 1, hex_rgb("#ffe8a8"))
    frame.fx_px(x + 2, (y_top + y_bottom) // 2, WHITE)


def tank_animations(pal):
    idle_poses = []
    for index, up in enumerate([0, 0, 1, 1, 1, 0]):
        idle_poses.append({"up": up, "plume": index % 3, "shield_y": 1 if up and index == 3 else 0})
    idle = timed(pose_frames(draw_tank, pal, idle_poses), IDLE_TIMES)

    move = timed(pose_frames(draw_tank, pal, walk_poses({}, "plume")), [0.1] * 6)
    back = timed(pose_frames(draw_tank, pal, backstep_poses({"shield_x": 1}, "plume")), [0.11] * 4)

    # Shield bash: coil back, slam the shield forward (held), follow through, settle
    attack_poses = [
        {"lean": -2, "up": 1, "shield_x": -3, "mace": 95, "plume": 0},
        {"lean": -2, "up": 2, "shield_x": -2, "mace": 90, "plume": 1, "squash": (1.05, 0.95)},
        {"lean": 2, "up": 0, "shield_x": 3, "mace": 125, "plume": 2, "squash": (1.08, 0.97)},
        {"lean": 2, "up": 0, "shield_x": 2, "mace": 125, "plume": 2},
        {"lean": 1, "up": 1, "shield_x": 1, "mace": 115, "plume": 1},
        {"lean": 0, "up": 0, "shield_x": 0, "mace": 105, "plume": 0},
    ]

    def bash_fx(frame, index, pose):
        if index == 2:
            tank_shield_sparks(frame, 30, 12, 24, True)
            dust_puff(frame, 5)
        if index == 3:
            tank_shield_sparks(frame, 30, 14, 22, False)

    attack = timed(pose_frames(draw_tank, pal, attack_poses, bash_fx), [0.08, 0.07, 0.12, 0.08, 0.08, 0.1])

    # Crit: overhead mace smash in front of the shield, white flash on impact
    crit_poses = [
        {"lean": -1, "up": 1, "mace": 150, "plume": 0},
        {"lean": -2, "up": 2, "mace": 175, "plume": 1, "squash": (1.06, 0.94)},
        {"lean": -1, "up": -1, "mace_front": True, "mace_hand": (16, 9), "mace": 80, "plume": 2,
         "shield_x": -3, "squash": (0.95, 1.06)},
        {"lean": 2, "up": 2, "mace_front": True, "mace_hand": (19, 12), "mace": -45, "plume": 2,
         "shield_x": -4, "shield_y": 3, "squash": (1.08, 0.94)},
        {"lean": 2, "up": 2, "mace_front": True, "mace_hand": (19, 13), "mace": -50, "plume": 1, "shield_x": -4, "shield_y": 3},
        {"lean": 1, "up": 1, "mace_front": True, "mace_hand": (19, 13), "mace": -10, "plume": 0, "shield_x": -2},
        {"lean": 1, "up": 1, "mace": 90, "plume": 1},
        {"lean": 0, "up": 0, "mace": 105, "plume": 0},
    ]

    def smash_fx(frame, index, pose):
        if index == 3:
            flash_star(frame, 29, 23, 3)
            dust_puff(frame, 7)
            for x in range(23, 32, 2):
                frame.fx_px(x, GROUND, hex_rgb("#ffe8a8"))
        if index == 4:
            dust_puff(frame, 9)

    crit = pose_frames(draw_tank, pal, crit_poses, smash_fx)
    crit[3] = flash_body(crit[3], 0.2)
    crit = timed(crit, [0.08, 0.08, 0.05, 0.15, 0.09, 0.08, 0.08, 0.1])

    # Block / brace: crouch behind the shield, take the hit (sparks), hold, push back
    block_poses = [
        {"up": 2, "shield_x": 1, "shield_y": -1, "plume": 0, "squash": (1.04, 0.96)},
        {"lean": -1, "up": 2, "shield_x": 0, "shield_y": -1, "plume": 2},
        {"lean": -1, "up": 2, "shield_x": 0, "shield_y": -1, "plume": 1},
        {"lean": 0, "up": 1, "shield_x": 1, "plume": 0},
        {"up": 0, "plume": 0},
    ]

    def block_fx(frame, index, pose):
        if index == 1:
            tank_shield_sparks(frame, 29, 11, 23, True)
        if index == 2:
            tank_shield_sparks(frame, 29, 13, 21, False)

    block = timed(pose_frames(draw_tank, pal, block_poses, block_fx), [0.05, 0.1, 0.12, 0.08, 0.1])

    # Victory: crouch, hop with the mace raised, land, hold
    raised = {"mace_front": True, "mace_hand": (16, 13), "mace": 65}
    victory_poses = [
        {"up": 2, "mace": 110, "plume": 0, "squash": (1.06, 0.94)},
        dict(raised, up=-1, plume=2, lift=3, squash=(0.95, 1.06), shield_y=-2),
        dict(raised, up=-1, plume=1, lift=4, shield_y=-2),
        dict(raised, up=2, plume=2, squash=(1.08, 0.92)),
        dict(raised, up=0, plume=0, shield_y=-1),
        dict(raised, up=0, plume=1, shield_y=-1),
    ]

    def victory_fx(frame, index, pose):
        if index in (2, 4):
            flash_star(frame, 22, 2, 1)
        if index == 3:
            dust_puff(frame, 5)

    victory = timed(pose_frames(draw_tank, pal, victory_poses, victory_fx), [0.08, 0.07, 0.1, 0.08, 0.16, 0.4])

    # Death: drops to one knee, plants the shield, mace falls, slumps forward onto the shield
    def dropped_mace(floor):
        floor.line(3, GROUND, 12, GROUND, LEATHER)
        floor.ellipse(1, GROUND - 3, 5, GROUND, METAL_DARK)
        floor.px(2, GROUND - 2, METAL)

    def dropped_mace_and_shield(floor):
        dropped_mace(floor)
        floor.rect(19, GROUND - 2, 31, GROUND, METAL_DARK)       # shield lying flat
        floor.rect(20, GROUND - 2, 30, GROUND - 1, pal["main"])
        floor.rect(20, GROUND - 2, 30, GROUND - 2, pal["light"])

    death_steps = [
        ({"lean": -2, "up": 0, "mace": 120}, 0, 0.3, None),
        ({"kneel": 3, "shield_y": 2, "mace": 140, "plume": 2}, 0, 0.2, None),
        ({"kneel": 5, "shield_x": 1, "shield_y": 3, "no_mace": True, "dropped": True, "plume": 1}, 0, 0.15, None),
        ({"kneel": 5, "lean": 2, "shield_x": 0, "shield_y": 3, "no_mace": True, "dropped": True}, 0, 0.15, None),
        ({"kneel": 5, "lean": 2, "no_mace": True, "dropped": True}, -30, 0.2, None),
    ]
    death = death_sequence(draw_tank, pal, death_steps, dropped_mace)
    # last two frames: the shield slides away flat and the knight falls face down beside it
    late_steps = [
        ({"kneel": 5, "lean": 1, "no_mace": True, "no_shield": True, "dropped": True}, -70, 0.25, None),
        ({"kneel": 5, "no_mace": True, "no_shield": True, "dropped": True}, -90, 0.3, None),
    ]
    death += death_sequence(draw_tank, pal, late_steps, dropped_mace_and_shield)
    death = timed(death, [0.08, 0.12, 0.12, 0.14, 0.08, 0.08, 0.5])

    return {
        "idle": idle,
        "move": move,
        "return": back,
        "attack": attack,
        "crit": crit,
        "block": block,
        "hurt": hurt_frames(draw_tank, pal, {}),
        "death": death,
        "victory": victory,
        "spawn": spawn_frames(draw_tank, pal, {}, "plume"),
    }


def flash_body(image, amount):
    """Blend a finished frame toward white (the crit impact flash)."""
    return tint(image, WHITE, amount)


# ---------------------------------------------------------------------------
# WARRIOR  (ai "melee"): bare-headed fighter with a bandana and a long sword
# pose keys: up, lean, hand (x, y), sword (angle in degrees, 90 = straight up),
#            step / kneel, flutter (bandana tails 0-2), no_sword (dropped)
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
    kneel = pose.get("kneel", 0)
    u = pose.get("lean", 0)
    v = pose.get("up", 0) + kneel
    hand_x, hand_y = pose.get("hand", (21, 19))
    hand_x += u
    hand_y += v
    front_x, front_lift, back_x, back_lift, _ = legs_with_step(pose)
    flutter = pose.get("flutter", 0)

    # bandana tails fluttering behind the head (secondary motion)
    frame.rect(10 + u, 8 + v, 11 + u, 9 + v, pal["dark"])
    frame.px(10 + u - (flutter == 2), 10 + v - (flutter == 2), pal["dark"])
    frame.px(9 + u - (flutter >= 1), 11 + v - flutter, pal["dark"])
    frame.px(8 + u - flutter, 11 + v - flutter, pal["main"])

    # back arm (bare skin)
    frame.rect(11 + u, 16 + v, 12 + u, 21 + v, SKIN_DARK)

    # legs: dark trousers and leather boots, wide stance
    top = 23 + kneel
    frame.rect(11 + back_x, top, 13 + back_x, GROUND - back_lift, pal["dark"])
    frame.rect(17 + front_x, top, 19 + front_x, GROUND - front_lift, pal["dark"])
    frame.rect(10 + back_x, GROUND - 2 - back_lift, 13 + back_x, GROUND - back_lift, LEATHER_DARK)
    frame.rect(17 + front_x, GROUND - 2 - front_lift, 20 + front_x, GROUND - front_lift, LEATHER_DARK)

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
    frame.px(13 + u - (flutter == 1), 4 + v, HAIR)            # spikes (bounce a little)
    frame.px(15 + u, 4 + v, HAIR)
    frame.px(17 + u, 4 + v - (flutter == 2), HAIR)
    frame.rect(12 + u, 8 + v, 19 + u, 8 + v, pal["main"])      # bandana band
    frame.px(17 + u, 10 + v, OUTLINE)                         # eye
    frame.px(19 + u, 13 + v, SKIN_DARK)                       # mouth corner

    # sword, then the front arm on top so the hand grips it
    if not pose.get("no_sword"):
        draw_sword(frame, hand_x, hand_y, pose.get("sword", 70))
    for x, y in line_points(18 + u, 16 + v, hand_x, hand_y):
        frame.px(x, y, SKIN)
        frame.px(x, y + 1, SKIN_DARK)
    frame.px(hand_x, hand_y, SKIN)


def slash_arc(frame, pal, points, bright):
    """A slash trail: light pixels with a white core on the leading part."""
    for index, (x, y) in enumerate(points):
        frame.fx_px(x, y, pal["light"])
        if bright and index >= len(points) // 2:
            frame.fx_px(x, y, WHITE)
            frame.fx_px(x - 1, y, pal["light"])


def warrior_animations(pal):
    idle_poses = []
    for index, up in enumerate([0, 0, 1, 1, 1, 0]):
        idle_poses.append({"up": up, "hand": (21, 19), "sword": 62 + (index in (2, 3)) * 3, "flutter": index % 3})
    idle = timed(pose_frames(draw_warrior, pal, idle_poses), IDLE_TIMES)

    base = {"hand": (21, 19), "sword": 55}
    move = timed(pose_frames(draw_warrior, pal, walk_poses(base, "flutter")), [0.09] * 6)
    back = timed(pose_frames(draw_warrior, pal, backstep_poses(dict(base, sword=70), "flutter")), [0.1] * 4)

    # Slash: crouch + raise the sword back (anticipation), whip it forward (held),
    # drag it low (follow-through), settle back to the guard
    attack_poses = [
        {"lean": -1, "up": 1, "hand": (16, 12), "sword": 140, "flutter": 0, "squash": (1.04, 0.96)},
        {"lean": -2, "up": 1, "hand": (15, 9), "sword": 160, "flutter": 1},
        {"lean": 2, "up": 0, "hand": (23, 15), "sword": 5, "flutter": 2, "squash": (1.06, 0.98), "step": (1, 0, -1, 0)},
        {"lean": 2, "up": 1, "hand": (22, 20), "sword": -50, "flutter": 2, "step": (1, 0, -1, 0)},
        {"lean": 1, "up": 1, "hand": (21, 21), "sword": -35, "flutter": 1},
        {"lean": 0, "up": 0, "hand": (21, 19), "sword": 25, "flutter": 0},
        {"lean": 0, "up": 0, "hand": (21, 19), "sword": 55, "flutter": 0},
    ]

    def slash_fx(frame, index, pose):
        if index == 2:
            slash_arc(frame, pal, [(23, 4), (25, 5), (27, 7), (29, 9), (30, 11), (31, 14)], True)
        if index == 3:
            slash_arc(frame, pal, [(29, 12), (30, 15), (30, 18), (29, 21)], False)

    attack = timed(pose_frames(draw_warrior, pal, attack_poses, slash_fx), [0.08, 0.06, 0.12, 0.07, 0.08, 0.08, 0.08])

    # Combo: down-slash, reverse, rising slash, settle
    combo_poses = [
        {"lean": -1, "up": 1, "hand": (16, 11), "sword": 150, "flutter": 0},
        {"lean": 2, "hand": (23, 15), "sword": 0, "flutter": 2, "step": (1, 0, -1, 0)},
        {"lean": 2, "up": 1, "hand": (22, 21), "sword": -55, "flutter": 2, "step": (1, 0, -1, 0)},
        {"lean": 1, "up": 2, "hand": (21, 23), "sword": -80, "flutter": 1, "step": (2, 0, -1, 0), "squash": (1.05, 0.95)},
        {"lean": 3, "up": -1, "hand": (23, 12), "sword": 75, "flutter": 0, "step": (2, 0, -1, 0), "squash": (0.96, 1.05)},
        {"lean": 2, "up": -1, "hand": (20, 9), "sword": 115, "flutter": 2},
        {"lean": 1, "up": 0, "hand": (21, 15), "sword": 70, "flutter": 1},
        {"lean": 0, "up": 0, "hand": (21, 19), "sword": 55, "flutter": 0},
    ]

    def combo_fx(frame, index, pose):
        if index == 1:
            slash_arc(frame, pal, [(24, 5), (26, 6), (28, 8), (30, 11), (31, 14)], True)
        if index == 4:
            slash_arc(frame, pal, [(29, 24), (30, 21), (31, 17), (30, 13), (29, 9), (27, 6)], True)

    combo = timed(pose_frames(draw_warrior, pal, combo_poses, combo_fx), [0.07, 0.09, 0.05, 0.06, 0.1, 0.07, 0.08, 0.08])

    # Crit / heavy: deep crouch, sword straight up (stretch), chop down with a white flash
    crit_poses = [
        {"lean": -1, "up": 2, "hand": (14, 10), "sword": 165, "flutter": 0, "squash": (1.06, 0.94)},
        {"lean": -1, "up": -1, "hand": (16, 6), "sword": 95, "flutter": 1, "squash": (0.95, 1.06)},
        {"lean": -2, "up": -1, "hand": (15, 6), "sword": 120, "flutter": 2},
        {"lean": 2, "up": 2, "hand": (21, 17), "sword": -50, "flutter": 2, "step": (2, 0, -1, 0), "squash": (1.1, 0.93)},
        {"lean": 2, "up": 2, "hand": (21, 18), "sword": -58, "flutter": 1, "step": (2, 0, -1, 0)},
        {"lean": 2, "up": 1, "hand": (22, 20), "sword": -20, "flutter": 0, "step": (1, 0, 0, 0)},
        {"lean": 1, "up": 0, "hand": (21, 19), "sword": 30, "flutter": 1},
        {"lean": 0, "up": 0, "hand": (21, 19), "sword": 55, "flutter": 0},
    ]

    def heavy_fx(frame, index, pose):
        if index == 3:
            slash_arc(frame, pal, [(18, 2), (22, 2), (26, 4), (29, 7), (31, 11), (31, 16), (31, 21)], True)
            flash_star(frame, 29, 27, 3)
            dust_puff(frame, 7)
        if index == 4:
            dust_puff(frame, 9)

    crit = pose_frames(draw_warrior, pal, crit_poses, heavy_fx)
    crit[3] = flash_body(crit[3], 0.2)
    crit = timed(crit, [0.1, 0.07, 0.05, 0.16, 0.09, 0.08, 0.08, 0.1])

    victory_poses = [
        {"up": 2, "hand": (20, 17), "sword": 70, "flutter": 0, "squash": (1.06, 0.94)},
        {"up": -1, "hand": (21, 8), "sword": 90, "flutter": 2, "lift": 3, "squash": (0.95, 1.06)},
        {"up": -1, "hand": (21, 7), "sword": 90, "flutter": 1, "lift": 4},
        {"up": 2, "hand": (21, 9), "sword": 90, "flutter": 2, "squash": (1.08, 0.92)},
        {"up": 0, "hand": (21, 8), "sword": 90, "flutter": 0},
        {"up": 0, "hand": (21, 8), "sword": 90, "flutter": 1},
    ]

    def victory_fx(frame, index, pose):
        if index in (2, 4):
            flash_star(frame, 21, 0 + (index == 4) * 1, 1)
        if index == 3:
            dust_puff(frame, 5)

    victory = timed(pose_frames(draw_warrior, pal, victory_poses, victory_fx), [0.08, 0.07, 0.1, 0.08, 0.16, 0.4])

    # Death: knocked back, sword flies out of the hand, falls flat on the back
    def dropped_sword(floor):
        draw_sword(floor, 4, GROUND, 0)

    def flying_sword(frame):
        draw_sword(frame, 6, 6, 140)

    def flying_sword_fx(fx_frame):
        temp = Frame(32)
        flying_sword(temp)
        fx_frame.fx.alpha_composite(add_outline(temp.body))

    death_steps = [
        ({"lean": -2, "up": 1, "hand": (19, 12), "sword": 130, "flutter": 2}, 0, 0.3, None),
        ({"lean": -3, "up": 1, "hand": (17, 10), "no_sword": True, "flutter": 2}, 0, 0.2, flying_sword_fx),
        ({"lean": -3, "up": 2, "hand": (19, 18), "no_sword": True, "flutter": 1, "dropped": True}, 0, 0.2, None),
        ({"hand": (19, 18), "no_sword": True, "dropped": True}, 25, 0.2, None),
        ({"hand": (19, 18), "no_sword": True, "dropped": True}, 60, 0.25, None),
        ({"hand": (19, 18), "no_sword": True, "dropped": True}, 85, 0.3, None),
        ({"hand": (19, 18), "no_sword": True, "dropped": True}, 90, 0.3, None),
    ]
    death = timed(death_sequence(draw_warrior, pal, death_steps, dropped_sword),
                  [0.07, 0.09, 0.1, 0.07, 0.07, 0.08, 0.5])

    return {
        "idle": idle,
        "move": move,
        "return": back,
        "attack": attack,
        "combo": combo,
        "crit": crit,
        "hurt": hurt_frames(draw_warrior, pal, {"hand": (21, 19), "sword": 62}),
        "death": death,
        "victory": victory,
        "spawn": spawn_frames(draw_warrior, pal, base, "flutter"),
    }


# ---------------------------------------------------------------------------
# ARCHER  (ai "ranged"): hooded ranger with a tall bow and a quiver
# pose keys: up, lean, pull (how far the string is drawn back),
#            arrow ("none" / "nocked" / "flying"), wobble (string vibration -1/0/1),
#            charge (0-3 glow on the arrow tip), cloak (0-2 sway), cheer (fist raised),
#            step / kneel, no_bow (dropped)
# ---------------------------------------------------------------------------

def draw_archer(frame, pal, pose):
    kneel = pose.get("kneel", 0)
    u = pose.get("lean", 0)
    v = pose.get("up", 0) + kneel
    pull = pose.get("pull", 0)
    arrow = pose.get("arrow", "none")
    wobble = pose.get("wobble", 0)
    cloak = pose.get("cloak", 0)
    front_x, front_lift, back_x, back_lift, _ = legs_with_step(pose)
    has_bow = not pose.get("no_bow")

    bow_x = 22 + u
    bow_top = 7 + v
    bow_bottom = 27 + v
    bow_mid = 17 + v

    # cloak hanging behind the body; the hem sways (secondary motion)
    frame.poly([(12 + u, 13 + v), (15 + u, 14 + v), (13 - cloak // 2, 25), (10 - cloak, 25)], pal["dark"])
    frame.px(10 - cloak, 24, pal["dark"])

    # quiver on the back with two arrow fletchings sticking out
    frame.rect(9 + u, 11 + v, 11 + u, 19 + v, LEATHER)
    frame.rect(9 + u, 17 + v, 11 + u, 19 + v, LEATHER_DARK)
    frame.rect(8 + u, 8 + v, 9 + u, 10 + v, CLOTH)
    frame.rect(11 + u, 7 + v, 11 + u, 10 + v, CLOTH)
    frame.px(8 + u, 10 + v, CLOTH_DARK)

    # legs: slim, leather boots
    top = 23 + kneel
    frame.rect(12 + back_x, top, 13 + back_x, GROUND - back_lift, LEATHER_DARK)
    frame.rect(16 + front_x, top, 17 + front_x, GROUND - front_lift, LEATHER_DARK)
    frame.rect(11 + back_x, GROUND - 1 - back_lift, 13 + back_x, GROUND - back_lift, LEATHER)
    frame.rect(16 + front_x, GROUND - 1 - front_lift, 18 + front_x, GROUND - front_lift, LEATHER)

    # torso: green jerkin
    frame.rect(12 + u, 14 + v, 17 + u, 23 + v, pal["main"])
    frame.rect(12 + u, 14 + v, 13 + u, 21 + v, pal["light"])
    frame.rect(12 + u, 21 + v, 17 + u, 21 + v, LEATHER)

    # hood: pointed at the back, opening at the front for the face
    frame.ellipse(11 + u, 5 + v, 19 + u, 14 + v, pal["main"])
    frame.poly([(12 + u, 6 + v), (7 + u - cloak // 2, 12 + v), (12 + u, 12 + v)], pal["main"])
    frame.rect(12 + u, 6 + v, 14 + u, 8 + v, pal["light"])
    frame.rect(15 + u, 9 + v, 18 + u, 13 + v, SKIN)            # face
    frame.rect(15 + u, 9 + v, 18 + u, 9 + v, SKIN_DARK)        # hood shadow on the brow
    frame.px(17 + u, 10 + v, OUTLINE)                         # eye
    frame.rect(18 + u, 7 + v, 19 + u, 8 + v, pal["dark"])      # hood rim

    if has_bow:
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

        # string: from the tips to the pull point (vibrates after a release)
        pull_x = bow_x - pull
        string_mid = bow_mid
        string_x = pull_x + wobble
        for x, y in line_points(bow_x, bow_top + 1, string_x, string_mid) + line_points(string_x, string_mid, bow_x, bow_bottom - 1):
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

    # drawing arm: hand on the string, raised in a cheer, or resting at the chest
    if pose.get("cheer"):
        frame.line(15 + u, 15 + v, 17 + u, 9 + v, pal["dark"])
        frame.rect(17 + u, 7 + v, 18 + u, 8 + v, SKIN)
    elif pull > 0 and has_bow:
        pull_x = bow_x - pull
        for x, y in line_points(14 + u, 16 + v, pull_x, bow_mid):
            frame.px(x, y, pal["dark"])
        frame.px(pull_x, bow_mid, SKIN)
    else:
        frame.rect(14 + u, 16 + v, 15 + u, 18 + v, pal["dark"])
        frame.px(15 + u, 18 + v, SKIN)


def arrow_charge_glow(frame, pal, x, y, level):
    """Light gathering on a drawn arrow tip (charged shot)."""
    if level <= 0:
        return
    frame.fx_px(x, y, WHITE)
    for d in range(1, level + 1):
        frame.fx_px(x + d, y, pal["light"] if d > 1 else WHITE)
        frame.fx_px(x, y - d, pal["light"])
        frame.fx_px(x, y + d, pal["light"])
    if level >= 3:
        frame.fx_px(x - 2, y - 2, WHITE)
        frame.fx_px(x + 2, y + 2, pal["light"])
        frame.fx_px(x - 2, y + 2, pal["light"])


def archer_animations(pal):
    idle_poses = []
    for index, up in enumerate([0, 0, 1, 1, 1, 0]):
        idle_poses.append({"up": up, "cloak": [0, 1, 2, 1, 0, 0][index]})
    idle = timed(pose_frames(draw_archer, pal, idle_poses), IDLE_TIMES)

    move = timed(pose_frames(draw_archer, pal, walk_poses({}, "cloak")), [0.08] * 6)
    back = timed(pose_frames(draw_archer, pal, backstep_poses({"arrow": "nocked", "pull": 2}, "cloak")), [0.09] * 4)

    # Normal shot: nock, draw, aim (held), release with recoil, string vibrates, settle
    attack_poses = [
        {"pull": 1, "arrow": "nocked", "cloak": 0},
        {"pull": 3, "arrow": "nocked", "cloak": 0, "up": 1},
        {"pull": 6, "arrow": "nocked", "lean": -1, "cloak": 1, "up": 1},
        {"pull": 0, "arrow": "flying", "lean": -2, "wobble": 2, "cloak": 2, "squash": (1.04, 0.97)},
        {"pull": 0, "arrow": "none", "lean": -1, "wobble": -1, "cloak": 1},
        {"pull": 0, "arrow": "none", "wobble": 1, "cloak": 0},
        {"pull": 0, "arrow": "none", "up": 1, "cloak": 0},
    ]

    def shot_fx(frame, index, pose):
        if index == 3:
            frame.fx_px(19, 12, pal["light"])
            frame.fx_px(19, 22, pal["light"])
            frame.fx_px(31, 17, WHITE)

    attack = timed(pose_frames(draw_archer, pal, attack_poses, shot_fx), [0.07, 0.07, 0.12, 0.06, 0.06, 0.07, 0.08])

    # Quick draw: snap-shot, no aiming hold
    quick_poses = [
        {"pull": 4, "arrow": "nocked", "cloak": 1},
        {"pull": 6, "arrow": "nocked", "lean": -1, "cloak": 2},
        {"pull": 0, "arrow": "flying", "lean": -2, "wobble": 2, "cloak": 2},
        {"pull": 0, "wobble": -1, "lean": -1, "cloak": 1},
        {"pull": 0, "cloak": 0},
    ]

    def quick_fx(frame, index, pose):
        if index == 2:
            frame.fx_px(31, 17, WHITE)
            frame.fx_px(20, 13, pal["light"])

    quickdraw = timed(pose_frames(draw_archer, pal, quick_poses, quick_fx), [0.05, 0.05, 0.06, 0.05, 0.06])

    # Charged shot (crit): kneel, draw past full, light gathers, big release with a flash
    charged_poses = [
        {"pull": 2, "arrow": "nocked", "up": 1, "cloak": 0},
        {"pull": 4, "arrow": "nocked", "kneel": 2, "cloak": 1, "squash": (1.04, 0.96)},
        {"pull": 7, "arrow": "nocked", "kneel": 2, "lean": -1, "charge": 1, "cloak": 1},
        {"pull": 7, "arrow": "nocked", "kneel": 2, "lean": -1, "charge": 2, "cloak": 2},
        {"pull": 7, "arrow": "nocked", "kneel": 2, "lean": -1, "charge": 3, "cloak": 2},
        {"pull": 0, "arrow": "flying", "kneel": 2, "lean": -3, "wobble": 2, "cloak": 2, "squash": (1.06, 0.95)},
        {"pull": 0, "kneel": 1, "lean": -2, "wobble": -1, "cloak": 1},
        {"pull": 0, "cloak": 0},
    ]

    def charged_fx(frame, index, pose):
        if pose.get("charge"):
            tip_x = 22 + pose.get("lean", 0) + 7
            tip_y = 17 + pose.get("kneel", 0)
            arrow_charge_glow(frame, pal, tip_x, tip_y, pose["charge"])
        if index == 5:
            for x in range(20, 32):
                frame.fx_px(x, 18, pal["light"] if x % 2 else WHITE)
                frame.fx_px(x, 20, pal["light"])
            flash_star(frame, 29, 19, 2)

    charged = pose_frames(draw_archer, pal, charged_poses, charged_fx)
    charged[5] = flash_body(charged[5], 0.18)
    charged = timed(charged, [0.07, 0.08, 0.1, 0.1, 0.12, 0.12, 0.08, 0.1])

    victory_poses = [
        {"up": 2, "cloak": 0, "squash": (1.06, 0.94)},
        {"up": -1, "cloak": 2, "cheer": True, "lift": 3, "squash": (0.95, 1.06)},
        {"up": -1, "cloak": 1, "cheer": True, "lift": 4},
        {"up": 2, "cloak": 2, "cheer": True, "squash": (1.08, 0.92)},
        {"up": 0, "cloak": 0, "cheer": True},
        {"up": 0, "cloak": 1, "cheer": True},
    ]

    def victory_fx(frame, index, pose):
        if index in (2, 4):
            frame.fx_px(18, 5, WHITE)
        if index == 3:
            dust_puff(frame, 5)

    victory = timed(pose_frames(draw_archer, pal, victory_poses, victory_fx), [0.08, 0.07, 0.1, 0.08, 0.16, 0.4])

    # Death: hit spins them around, bow slips, knees buckle, falls on the back
    def dropped_bow(floor):
        for x in range(3, 13):
            floor.px(x, GROUND - (1 if 5 < x < 11 else 0), LEATHER)
        floor.line(3, GROUND, 12, GROUND, CLOTH_DARK)

    death_steps = [
        ({"lean": 1, "up": 1, "cloak": 2}, 0, 0.3, None),
        ({"lean": -1, "up": 2, "cloak": 2, "no_bow": True, "dropped": True}, 0, 0.2, None),
        ({"kneel": 3, "cloak": 1, "no_bow": True, "dropped": True}, 0, 0.2, None),
        ({"kneel": 5, "lean": -1, "no_bow": True, "dropped": True}, 0, 0.2, None),
        ({"kneel": 5, "no_bow": True, "dropped": True}, 40, 0.25, None),
        ({"kneel": 5, "no_bow": True, "dropped": True}, 80, 0.3, None),
        ({"kneel": 5, "no_bow": True, "dropped": True}, 90, 0.3, None),
    ]
    death = death_sequence(draw_archer, pal, death_steps, dropped_bow)
    death[1] = death[1].transpose(Image.FLIP_LEFT_RIGHT)       # spun round by the hit
    death = timed(death, [0.07, 0.08, 0.1, 0.12, 0.07, 0.08, 0.5])

    return {
        "idle": idle,
        "move": move,
        "return": back,
        "attack": attack,
        "quickdraw": quickdraw,
        "charged": charged,
        "hurt": hurt_frames(draw_archer, pal, {}),
        "death": death,
        "victory": victory,
        "spawn": spawn_frames(draw_archer, pal, {}, "cloak"),
    }


# ---------------------------------------------------------------------------
# HEALER  (ai "healer"): robed cleric with a white veil and a tall orb staff
# pose keys: up, lean, staff (top_x, top_y, bottom_x, bottom_y), glow (0-3),
#            veil (0-2 sway), step / kneel, no_staff (dropped)
# ---------------------------------------------------------------------------

def draw_healer(frame, pal, pose):
    kneel = pose.get("kneel", 0)
    u = pose.get("lean", 0)
    v = pose.get("up", 0) + kneel
    top_x, top_y, bottom_x, bottom_y = pose.get("staff", (23, 5, 23, GROUND))
    top_x += u
    bottom_x += u
    top_y += v
    veil = pose.get("veil", 0)
    front_x, front_lift, back_x, back_lift, _ = legs_with_step(pose)
    hem = GROUND - kneel // 2

    # veil hanging down the back; its tip sways (secondary motion)
    frame.poly([(12 + u, 7 + v), (9 + u - veil, 19 + v), (13 + u, 19 + v)], CLOTH_DARK)

    # feet peeking out under the robe when walking
    if pose.get("step"):
        frame.rect(11 + back_x, GROUND - back_lift, 13 + back_x, GROUND - back_lift, LEATHER_DARK)
        frame.rect(17 + front_x, GROUND - front_lift, 19 + front_x, GROUND - front_lift, LEATHER_DARK)

    # robe: wide at the hem, in the role colour, with white trim
    hem_shift = (front_x + back_x) // 2
    frame.poly([(12 + u, 14 + v), (18 + u, 14 + v), (21 + hem_shift, hem - 1), (9 + hem_shift, hem - 1)], pal["main"])
    frame.poly([(12 + u, 14 + v), (13 + u, 14 + v), (11 + hem_shift, hem - 1), (9 + hem_shift, hem - 1)], pal["light"])
    frame.poly([(17 + u, 14 + v), (18 + u, 14 + v), (21 + hem_shift, hem - 1), (19 + hem_shift, hem - 1)], pal["dark"])
    frame.rect(9 + hem_shift, hem - 1, 21 + hem_shift, hem, CLOTH)    # hem trim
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

    if pose.get("no_staff"):
        frame.rect(17 + u, 16 + v, 18 + u, 18 + v, pal["main"])   # empty hands clasped
        frame.px(18 + u, 18 + v, SKIN)
        return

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

    # orb glow (fx layer, no outline)
    healer_glow(frame, pal, top_x, top_y, pose.get("glow", 0))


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


def healer_motes(frame, pal, top_x, top_y, phase):
    """Three motes orbiting the orb while channelling."""
    for k in range(3):
        angle = phase * math.pi / 3 + k * 2 * math.pi / 3
        x = round(top_x + math.cos(angle) * 4)
        y = round(top_y + math.sin(angle) * 3)
        frame.fx_px(x, y, WHITE if k == 0 else pal["light"])


def heal_ring(frame, pal, cx, cy, radius, bright):
    for angle_step in range(24):
        angle = angle_step * math.pi / 12
        x = round(cx + math.cos(angle) * radius)
        y = round(cy + math.sin(angle) * radius * 0.8)
        frame.fx_px(x, y, WHITE if bright and angle_step % 2 == 0 else pal["light"])


def healer_animations(pal):
    idle_poses = []
    for index, up in enumerate([0, 0, 1, 1, 1, 0]):
        idle_poses.append({"up": up, "veil": [0, 1, 2, 1, 0, 0][index], "glow": 1 if index == 1 else 0})
    idle = timed(pose_frames(draw_healer, pal, idle_poses), IDLE_TIMES)

    move = timed(pose_frames(draw_healer, pal, walk_poses({}, "veil")), [0.1] * 6)
    back = timed(pose_frames(draw_healer, pal, backstep_poses({}, "veil")), [0.11] * 4)

    # Cast (single heal or staff bolt): lift the staff, gather light, thrust (held), fade
    attack_poses = [
        {"staff": (22, 4, 21, 26), "lean": -1, "glow": 1, "veil": 0},
        {"staff": (21, 2, 21, 25), "lean": -1, "up": -1, "glow": 2, "veil": 1, "squash": (0.97, 1.03)},
        {"staff": (26, 6, 20, GROUND), "lean": 1, "glow": 3, "veil": 2, "squash": (1.04, 0.98)},
        {"staff": (26, 6, 20, GROUND), "lean": 1, "glow": 2, "veil": 2},
        {"staff": (25, 6, 21, GROUND), "lean": 1, "glow": 1, "veil": 1},
        {"staff": (24, 5, 22, GROUND), "glow": 0, "veil": 0},
        {"staff": (23, 5, 23, GROUND), "up": 1, "veil": 0},
    ]
    attack = timed(pose_frames(draw_healer, pal, attack_poses), [0.08, 0.08, 0.12, 0.07, 0.07, 0.08, 0.08])

    # Channel (loops): staff held up and forward, the orb pulses, motes orbit
    channel_poses = []
    for index, glow in enumerate([1, 2, 3, 2, 1, 2]):
        channel_poses.append({"staff": (24, 4, 22, GROUND), "glow": glow, "veil": index % 3, "up": [0, 0, 1, 1, 0, 0][index]})

    def channel_fx(frame, index, pose):
        healer_motes(frame, pal, 24, 4 + pose["up"], index)

    channel = timed(pose_frames(draw_healer, pal, channel_poses, channel_fx), [0.1] * 6)

    # Burst heal (big heal / revive): kneel and gather, rise with the staff high, a ring of light bursts out
    burst_poses = [
        {"staff": (22, 7, 22, GROUND), "kneel": 2, "glow": 1, "veil": 0, "squash": (1.04, 0.96)},
        {"staff": (22, 6, 22, GROUND), "kneel": 2, "glow": 2, "veil": 1},
        {"staff": (22, 5, 22, GROUND), "kneel": 1, "glow": 3, "veil": 2},
        {"staff": (23, 0, 22, 24), "up": -1, "glow": 3, "veil": 2, "squash": (0.95, 1.06)},
        {"staff": (23, 0, 22, 24), "up": -1, "glow": 3, "veil": 1},
        {"staff": (23, 1, 22, 25), "glow": 2, "veil": 1},
        {"staff": (23, 3, 23, 27), "glow": 1, "veil": 0},
        {"staff": (23, 5, 23, GROUND), "glow": 0, "veil": 0},
    ]

    def burst_fx(frame, index, pose):
        if index == 4:
            heal_ring(frame, pal, 16, 16, 12, True)
            flash_star(frame, 23, 0, 2)
        if index == 5:
            heal_ring(frame, pal, 16, 16, 14, False)
        if index == 6:
            for x, y in ((3, 10), (29, 12), (6, 24), (27, 25)):
                frame.fx_px(x, y, pal["light"])

    burst = pose_frames(draw_healer, pal, burst_poses, burst_fx)
    burst[4] = flash_body(burst[4], 0.15)
    burst = timed(burst, [0.08, 0.08, 0.08, 0.06, 0.14, 0.09, 0.08, 0.1])

    victory_poses = [
        {"up": 2, "veil": 0, "squash": (1.06, 0.94)},
        {"up": -1, "staff": (23, 0, 22, 24), "veil": 2, "glow": 1, "lift": 2, "squash": (0.95, 1.06)},
        {"up": -1, "staff": (23, 0, 22, 24), "veil": 1, "glow": 2, "lift": 3},
        {"up": 1, "staff": (23, 1, 22, 26), "veil": 2, "glow": 2, "squash": (1.06, 0.94)},
        {"up": 0, "staff": (23, 0, 22, 24), "veil": 0, "glow": 2},
        {"up": 0, "staff": (23, 0, 22, 24), "veil": 1, "glow": 1},
    ]
    victory = timed(pose_frames(draw_healer, pal, victory_poses), [0.08, 0.07, 0.1, 0.08, 0.16, 0.4])

    # Death: sinks to the knees, staff topples, folds forward; the orb's light rises away
    def dropped_staff(floor):
        floor.line(2, GROUND, 13, GROUND, LEATHER)
        floor.rect(1, GROUND - 1, 3, GROUND, pal["dark"])

    def wisp(fx_frame):
        fx_frame.fx_px(20, 12, pal["light"])
        fx_frame.fx_px(20, 11, WHITE)
        fx_frame.fx_px(21, 9, pal["light"])

    death_steps = [
        ({"lean": -1, "up": 1, "veil": 2, "glow": 0}, 0, 0.3, None),
        ({"kneel": 3, "staff": (24, 6, 23, GROUND), "veil": 1}, 0, 0.2, None),
        ({"kneel": 5, "staff": (26, 9, 22, GROUND), "veil": 0}, 0, 0.2, None),
        ({"kneel": 5, "no_staff": True, "dropped": True, "veil": 0}, 0, 0.2, wisp),
        ({"kneel": 6, "lean": 2, "no_staff": True, "dropped": True}, 0, 0.25, None),
        ({"kneel": 6, "lean": 1, "no_staff": True, "dropped": True}, -55, 0.3, None),
        ({"kneel": 6, "no_staff": True, "dropped": True}, -90, 0.3, None),
    ]
    death = timed(death_sequence(draw_healer, pal, death_steps, dropped_staff),
                  [0.08, 0.12, 0.12, 0.14, 0.1, 0.08, 0.5])

    return {
        "idle": idle,
        "move": move,
        "return": back,
        "attack": attack,
        "channel": channel,
        "burst": burst,
        "hurt": hurt_frames(draw_healer, pal, {}),
        "death": death,
        "victory": victory,
        "spawn": spawn_frames(draw_healer, pal, {}, "veil"),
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


def boss_frames(poses, fx=None):
    """One 64x64 frame per pose. A pose may carry "squash": (sx, sy) to squash or
    stretch the body around its feet. fx(frame, index, pose) adds glows/sparks."""
    frames = []
    for index, pose in enumerate(poses):
        frame = Frame(64)
        draw_boss(frame, pose)
        if fx is not None:
            fx(frame, index, pose)
        squash = pose.get("squash", (1, 1))
        body = boss_squash(frame.body, squash[0], squash[1])
        image = add_outline(body)
        image.alpha_composite(frame.fx)
        frames.append(image)
    return frames


def boss_squash(body, scale_x, scale_y):
    """Squash/stretch the boss around the middle of its feet (feet stay on BOSS_GROUND)."""
    if scale_x == 1 and scale_y == 1:
        return body
    box = body.getbbox()
    part = body.crop(box)
    new_w = max(1, int(round(part.size[0] * scale_x)))
    new_h = max(1, int(round(part.size[1] * scale_y)))
    part = part.resize((new_w, new_h), Image.NEAREST)
    result = Image.new("RGBA", body.size, (0, 0, 0, 0))
    centre_x = (box[0] + box[2]) // 2
    result.paste(part, (centre_x - new_w // 2, box[3] - new_h), part)
    return result


def boss_swipe_arc(frame, points, hot):
    for index, (x, y) in enumerate(points):
        frame.fx_px(x, y, BOSS_GLOW_HOT if hot and index % 2 == 0 else BOSS_GLOW)
        frame.fx_px(x, y + 1, BOSS_GLOW)


def boss_dust(frame, spread):
    for x in (30 - spread, 34 + spread, 26 - spread // 2, 38 + spread // 2):
        frame.fx_px(x, BOSS_GROUND, BOSS_BONE_DARK)
        frame.fx_px(x, BOSS_GROUND - 1, BOSS_BONE_DARK)
    frame.fx_px(30 - spread - 2, BOSS_GROUND - 3, BOSS_BONE)
    frame.fx_px(34 + spread + 2, BOSS_GROUND - 3, BOSS_BONE)


def boss_roar_lines(frame, strength):
    """Shout lines coming out of the open mouth (to the left, the way it faces)."""
    for k, dy in enumerate((-6, 0, 6)):
        for d in range(strength):
            x = 4 - d * 2 - abs(dy) // 3
            y = 33 + dy + (dy // 6) * d
            if 0 <= x:
                frame.fx_px(x, y, BOSS_GLOW_HOT if d == 0 else BOSS_GLOW)


def boss_aura(frame, radius, hot):
    """A clean ring of blood light around the body (transform / roar)."""
    ry = int(radius * 0.8)
    frame.fx_draw.ellipse([33 - radius, 34 - ry, 33 + radius, 34 + ry], outline=BOSS_GLOW)
    if hot:
        frame.fx_draw.ellipse([33 - radius + 2, 34 - ry + 2, 33 + radius - 2, 34 + ry - 2], outline=BOSS_GLOW_HOT)


def boss_animations():
    # Idle (loops): slow heavy breathing, veins pulse, the far arm sways
    idle_steps = [(0, 1, 53), (1, 1, 53), (2, 2, 52), (2, 2, 52), (1, 1, 53), (0, 1, 53)]
    idle_poses = []
    for up, glow, back_hand in idle_steps:
        idle_poses.append({"up": up, "glow": glow, "arm": (18, 44, 12, 53 - up), "back_arm": (54, 42, 52, back_hand + up // 2)})
    idle = timed(boss_frames(idle_poses), [0.26, 0.16, 0.2, 0.26, 0.16, 0.2])

    # Enraged idle (low HP, loops): hunched lower and forward, jaw hanging open,
    # veins white-hot, quick ragged breaths, sparks rising off the back
    rage_poses = []
    for index, up in enumerate([2, 3, 4, 3, 2, 3]):
        rage_poses.append({"up": up, "lean": -1, "glow": 3, "jaw": 1 if index % 2 == 0 else 0,
                           "arm": (17, 45, 10, 54), "back_arm": (55, 41, 54, 52)})

    def rage_fx(frame, index, pose):
        for k in range(3):
            y = 14 - ((index * 3 + k * 5) % 12)
            frame.fx_px(40 + k * 6, y, BOSS_GLOW_HOT if k == index % 3 else BOSS_GLOW)

    idle_enraged = timed(boss_frames(rage_poses, rage_fx), [0.1, 0.08, 0.12, 0.1, 0.08, 0.12])

    # Attack 1, overhead smash: rear back with the fist high (anticipation), slam it
    # down in front (held impact with dust), the body follows through, recover
    attack_poses = [
        {"lean": 2, "up": 1, "arm": (20, 26, 16, 14), "jaw": 0},
        {"lean": 4, "up": 2, "arm": (22, 18, 14, 7), "jaw": 1, "arm_front": True, "squash": (1.04, 0.96)},
        {"lean": 3, "up": -1, "arm": (22, 16, 15, 4), "jaw": 1, "arm_front": True, "squash": (0.97, 1.03)},
        {"lean": -3, "up": 3, "arm": (14, 38, 7, 50), "jaw": 1, "arm_front": True, "glow": 2, "squash": (1.05, 0.95)},
        {"lean": -3, "up": 3, "arm": (14, 44, 8, 54), "glow": 2},
        {"lean": -2, "up": 2, "arm": (15, 44, 9, 54)},
        {"lean": -1, "up": 1, "arm": (17, 44, 11, 53)},
        {"lean": 0, "up": 0, "arm": (18, 44, 12, 53)},
    ]

    def smash_fx(frame, index, pose):
        if index == 3:
            boss_swipe_arc(frame, [(6, 10), (3, 16), (2, 23), (2, 30), (3, 37), (5, 44)], True)
            boss_dust(frame, 6)
        if index == 4:
            boss_dust(frame, 10)
            for x, y in [(1, 58), (3, 56), (12, 57), (14, 59)]:
                frame.fx_px(x, y, BOSS_BONE_DARK)

    attack = timed(boss_frames(attack_poses, smash_fx), [0.1, 0.1, 0.06, 0.14, 0.1, 0.08, 0.08, 0.1])

    # Attack 2, horizontal swipe: the claw swings round from behind the body,
    # rakes flat across the front (held), and crosses over low
    swipe_poses = [
        {"lean": 3, "up": 1, "arm": (32, 36, 38, 30), "back_arm": (55, 38, 58, 46)},
        {"lean": 4, "up": 2, "arm": (36, 34, 44, 28), "jaw": 1, "back_arm": (56, 38, 59, 44), "squash": (1.03, 0.97)},
        {"lean": -2, "up": 1, "arm": (16, 32, 4, 31), "jaw": 1, "arm_front": True, "glow": 2},
        {"lean": -4, "up": 2, "arm": (14, 36, 3, 38), "jaw": 1, "arm_front": True, "glow": 2, "squash": (1.04, 0.97)},
        {"lean": -3, "up": 2, "arm": (20, 44, 14, 50), "arm_front": True},
        {"lean": -1, "up": 1, "arm": (18, 44, 12, 52)},
        {"lean": 0, "up": 0, "arm": (18, 44, 12, 53)},
    ]

    def swipe_fx(frame, index, pose):
        if index == 2:
            boss_swipe_arc(frame, [(14, 24), (10, 25), (6, 27), (3, 29), (1, 31)], False)
        if index == 3:
            boss_swipe_arc(frame, [(18, 26), (13, 28), (9, 30), (5, 33), (2, 36), (1, 40)], True)
            boss_swipe_arc(frame, [(16, 31), (11, 33), (7, 36), (4, 40)], False)

    swipe = timed(boss_frames(swipe_poses, swipe_fx), [0.09, 0.09, 0.05, 0.14, 0.09, 0.08, 0.1])

    # area-attack wind-up: crouch, both arms spread, orb grows, veins and ring brighten
    windup = []
    windup_steps = [
        # up, front arm, back arm, orb radius, glow, ring width
        (1, (17, 45, 8, 50), (55, 40, 57, 50), 2, 1, 12),
        (2, (16, 44, 6, 47), (56, 40, 58, 47), 4, 2, 18),
        (3, (16, 43, 5, 44), (56, 39, 58, 44), 6, 3, 24),
        (3, (16, 42, 5, 42), (56, 38, 58, 42), 8, 3, 29),
        (4, (16, 42, 5, 41), (56, 38, 58, 41), 9, 3, 30),
        (3, (16, 42, 5, 42), (56, 38, 58, 42), 8, 3, 31),
    ]
    for up, arm, back_arm, orb, glow, ring in windup_steps:
        frame = Frame(64)
        draw_boss(frame, {"up": up, "arm": arm, "back_arm": back_arm, "glow": glow, "jaw": 1 if glow >= 2 else 0})
        boss_area_orb(frame, 38, 9, orb)
        boss_ground_ring(frame, ring, BOSS_GLOW_HOT if glow >= 3 else BOSS_GLOW)
        windup.append(finish(frame))
    windup = timed(windup, [0.15, 0.15, 0.15, 0.15, 0.12, 0.12])

    # hurt: white flash, red tint, then half-red while settling (recoils right, away from the party)
    hurt = []
    for ramp, back, amount in [(FLASH_RAMP, 2, 1.0), (RED_RAMP, 3, 1.0), (RED_RAMP, 1, 0.4)]:
        frame = Frame(64)
        draw_boss(frame, {"jaw": 1, "lean": 1})
        moved = shift(frame.body, back, 0)
        if amount >= 1.0:
            body = ramp_recolour(moved, ramp)
        else:
            body = tint(moved, ramp[1], amount)
        hurt.append(add_outline(body))
    hurt = timed(hurt, [0.05, 0.08, 0.1])

    # Stagger (a burst of damage stuns it): knocked back, head snaps up,
    # sways dazed with the arms hanging, then shakes it off
    stagger_poses = [
        {"lean": 6, "up": -2, "jaw": 1, "glow": 0, "arm": (26, 38, 26, 48), "back_arm": (57, 44, 60, 54), "squash": (0.94, 1.06)},
        {"lean": 4, "up": 2, "jaw": 1, "glow": 0, "arm": (22, 46, 18, 55), "back_arm": (55, 46, 56, 55)},
        {"lean": 2, "up": 3, "jaw": 1, "glow": 0, "arm": (20, 46, 16, 55), "back_arm": (54, 46, 55, 55)},
        {"lean": 4, "up": 3, "jaw": 0, "glow": 0, "arm": (22, 46, 18, 55), "back_arm": (55, 46, 56, 55)},
        {"lean": 2, "up": 2, "jaw": 0, "glow": 1, "arm": (20, 45, 15, 54)},
        {"lean": 0, "up": 0, "glow": 1},
    ]
    stagger = timed(boss_frames(stagger_poses), [0.06, 0.12, 0.16, 0.16, 0.12, 0.1])

    # Transform (phase / pattern switch): curls up, veins blaze, then flings the
    # arms wide with a roar and a ring of blood light
    transform_poses = [
        {"up": 3, "lean": 1, "glow": 2, "arm": (24, 40, 22, 34), "back_arm": (50, 40, 46, 34), "squash": (1.04, 0.96)},
        {"up": 5, "lean": 2, "glow": 3, "arm": (26, 40, 26, 32), "back_arm": (50, 40, 44, 32), "squash": (1.06, 0.93)},
        {"up": 5, "lean": 2, "glow": 3, "arm": (26, 40, 26, 32), "back_arm": (50, 40, 44, 32), "squash": (1.06, 0.93)},
        {"up": -2, "lean": -1, "glow": 3, "jaw": 1, "arm": (14, 28, 4, 20), "back_arm": (56, 28, 60, 18), "squash": (0.96, 1.05)},
        {"up": -2, "lean": -1, "glow": 3, "jaw": 1, "arm": (14, 28, 4, 20), "back_arm": (56, 28, 60, 18)},
        {"up": 0, "lean": 0, "glow": 2, "jaw": 1, "arm": (16, 36, 8, 34), "back_arm": (55, 34, 58, 30)},
        {"up": 1, "lean": 0, "glow": 2, "arm": (18, 42, 12, 50)},
        {"up": 0, "glow": 1},
    ]

    def transform_fx(frame, index, pose):
        if index in (1, 2):
            for x, y in ((30, 30), (36, 36), (44, 32), (40, 42)):
                frame.fx_px(x + index, y, BOSS_GLOW_HOT)
        if index == 3:
            boss_aura(frame, 22, True)
            boss_roar_lines(frame, 3)
        if index == 4:
            boss_aura(frame, 28, False)
            boss_roar_lines(frame, 2)
        if index == 5:
            boss_aura(frame, 31, False)

    transform = timed(boss_frames(transform_poses, transform_fx), [0.1, 0.12, 0.1, 0.08, 0.14, 0.1, 0.1, 0.1])

    # Spawn / roar intro: rises out of a crouch, throws the arms wide, roars, settles
    spawn_poses = [
        {"up": 8, "lean": 2, "glow": 0, "arm": (20, 50, 14, 56), "back_arm": (52, 50, 50, 56), "squash": (1.08, 0.88)},
        {"up": 6, "lean": 1, "glow": 1, "arm": (20, 48, 14, 55), "back_arm": (52, 48, 50, 55), "squash": (1.05, 0.93)},
        {"up": 2, "lean": 0, "glow": 2, "arm": (18, 42, 12, 50), "squash": (0.97, 1.03)},
        {"up": -2, "lean": 2, "glow": 3, "jaw": 1, "arm": (16, 30, 6, 22), "back_arm": (56, 30, 60, 20), "squash": (0.95, 1.05)},
        {"up": -2, "lean": 2, "glow": 3, "jaw": 1, "arm": (16, 30, 6, 22), "back_arm": (56, 30, 60, 20)},
        {"up": -1, "lean": 1, "glow": 3, "jaw": 1, "arm": (16, 32, 6, 24), "back_arm": (56, 32, 60, 22)},
        {"up": 1, "lean": 0, "glow": 2, "arm": (18, 42, 12, 50)},
        {"up": 0, "glow": 1},
    ]

    def spawn_fx(frame, index, pose):
        if index == 0:
            boss_dust(frame, 8)
        if index in (3, 4, 5):
            boss_roar_lines(frame, 4 - (index - 3))
        if index == 4:
            boss_aura(frame, 26, True)

    spawn = timed(boss_frames(spawn_poses, spawn_fx), [0.14, 0.1, 0.08, 0.1, 0.3, 0.2, 0.12, 0.14])

    # death: reels back, knees buckle, slumps forward, the body sinks and melts
    # into a pool of blood until only the bone mask and horns are left in it.
    # Every frame is solid (no dither noise).
    death = []
    death_steps = [
        # (pose, squash height, widen, pool width, veins)
        ({"lean": 3, "up": -1, "jaw": 1, "glow": 2}, 1.00, 1.00, 0),
        ({"lean": 1, "up": 4, "jaw": 1, "glow": 1, "arm": (20, 48, 16, 56)}, 0.94, 1.02, 6),
        ({"lean": -2, "up": 7, "jaw": 1, "glow": 1, "arm": (16, 50, 10, 57)}, 0.86, 1.05, 12),
        ({"lean": -3, "up": 9, "jaw": 1, "glow": 0, "arm": (16, 52, 8, 58)}, 0.72, 1.10, 18),
        ({"lean": -3, "up": 9, "jaw": 1, "glow": 0, "arm": (16, 52, 8, 58)}, 0.56, 1.16, 23),
        ({"lean": -3, "up": 9, "jaw": 1, "glow": 0, "arm": (16, 52, 8, 58)}, 0.42, 1.2, 27),
        ({"lean": -3, "up": 9, "jaw": 1, "glow": 0, "arm": (16, 52, 8, 58)}, 0.30, 1.22, 29),
        ({"lean": -3, "up": 9, "jaw": 1, "glow": 0, "arm": (16, 52, 8, 58)}, 0.22, 1.22, 30),
    ]
    for index, (pose, height, widen, pool) in enumerate(death_steps):
        frame = Frame(64)
        draw_boss(frame, pose)
        body = frame.body
        if height < 1.0:
            body = boss_squash(body, widen, height)
        if index >= 4:
            body = tint(body, BOSS_FLESH_DARK, 0.25 + 0.1 * (index - 4))
        if pool:
            pool_layer = Frame(64)
            pool_layer.ellipse(32 - pool, BOSS_GROUND - 2, 32 + pool, BOSS_GROUND + 2, BOSS_FLESH_DARK)
            pool_layer.ellipse(32 - pool + 4, BOSS_GROUND - 1, 32 + pool - 8, BOSS_GROUND + 1, BOSS_FLESH)
            pool_layer.body.alpha_composite(body)
            body = pool_layer.body
        image = add_outline(body)
        if index in (1, 2):
            for x, y in ((24, 30), (40, 34)):
                fx = Frame(64)
                fx.fx_px(x, y - index * 2, BOSS_GLOW)
                image.alpha_composite(fx.fx)
        death.append(image)
    death = timed(death, [0.1, 0.12, 0.12, 0.1, 0.1, 0.12, 0.14, 0.6])

    return {
        "idle": idle,
        "idleEnraged": idle_enraged,
        "attack": attack,
        "swipe": swipe,
        "areaWindup": windup,
        "hurt": hurt,
        "stagger": stagger,
        "transform": transform,
        "spawn": spawn,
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

# Default speed for animations without their own per-frame timing
ANIMATION_FPS = {"idle": 5, "attack": 10, "areaWindup": 6, "hurt": 10, "death": 8}
# Animations that loop; every other animation plays once and holds its last frame
LOOPING = ["idle", "idleEnraged", "move", "return", "channel"]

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
        animation_frames = animations[animation]
        count = len(animation_frames)
        entry = {
            "start": len(frames),
            "count": count,
            "fps": ANIMATION_FPS.get(animation, 10),
            "loop": animation in LOOPING,
        }
        # Per-frame timing (seconds). fps is kept as the average, for older readers.
        durations = getattr(animation_frames, "durations", None)
        if durations:
            entry["durations"] = [round(d, 3) for d in durations]
            entry["fps"] = round(count / sum(durations), 2)
        table[animation] = entry
        frames.extend(animation_frames)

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
        box.appendChild(document.createTextNode(name + " (" + anim.count + " frames" + (anim.loop ? ", loop" : "") + ")"));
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
        // per-frame timing when the animation has "durations"; non-looping
        // animations hold their last frame for half a second, then replay
        var durations = p.anim.durations;
        if (!durations) {
            durations = [];
            for (var i = 0; i < p.anim.count; i++) durations.push(1 / p.anim.fps);
        }
        var total = 0;
        durations.forEach(function (d) { total += d; });
        var cycle = total + (p.anim.loop ? 0 : 0.5);
        var t = (time / 1000) % cycle;
        var index = p.anim.count - 1;
        for (var k = 0; k < durations.length; k++) {
            t -= durations[k];
            if (t < 0) { index = k; break; }
        }
        var frame = p.anim.start + index;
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
