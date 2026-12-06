// assets.js
// Loads the pixel-art images listed in BL.ASSET_DATA (made by
// tools/build_asset_index.py) and draws single frames from them.
//
// Every image is a horizontal strip: frame 0 on the left, frame 1 next to it, ...
// If an image fails to load, get(name) returns null and drawFrame returns false,
// so the battle can fall back to its old simple shapes.

window.BL = window.BL || {};

BL.Assets = {};

(function () {

// name -> { image, info, loaded }
const entries = {};
let finishedLoading = false;

// Put every sheet, effect and arena layer into one lookup table by name.
// Names: "tank", "boss", "hit_spark", "icon_fury", "background", "torch_flame", ...
function buildEntries() {
    const data = BL.ASSET_DATA;
    if (!data) {
        return;
    }

    for (const name in data.sheets) {
        const sheet = data.sheets[name];
        // Total frames in a sheet = the end of its last animation
        let frameCount = 1;
        for (const animationName in sheet.animations) {
            const animation = sheet.animations[animationName];
            frameCount = Math.max(frameCount, animation.start + animation.count);
        }
        entries[name] = { image: null, loaded: false, info: {
            path: sheet.path,
            frameWidth: sheet.frameWidth,
            frameHeight: sheet.frameHeight,
            frames: frameCount,
            facing: sheet.facing,
            animations: sheet.animations
        } };
    }

    for (const name in data.effects) {
        entries[name] = { image: null, loaded: false, info: data.effects[name] };
    }

    for (const name in data.arena.layers) {
        entries[name] = { image: null, loaded: false, info: data.arena.layers[name] };
    }
}

// Preload every image, then call onDone(). A missing image is not an error:
// it just stays unloaded and the game draws the fallback shape instead.
BL.Assets.load = function (onDone) {
    buildEntries();

    const names = Object.keys(entries);
    let waiting = names.length;

    // Not in a browser (e.g. node tests) or nothing to load
    if (typeof Image === "undefined" || waiting === 0) {
        finishedLoading = true;
        if (onDone) {
            onDone();
        }
        return;
    }

    function oneFinished() {
        waiting--;
        if (waiting === 0) {
            finishedLoading = true;
            if (onDone) {
                onDone();
            }
        }
    }

    for (let i = 0; i < names.length; i++) {
        const entry = entries[names[i]];
        const image = new Image();
        image.onload = function () {
            entry.loaded = true;
            oneFinished();
        };
        image.onerror = function () {
            console.warn("Bloodline: could not load " + entry.info.path + " (using simple shapes)");
            oneFinished();
        };
        entry.image = image;
        image.src = entry.info.path;
    }
};

BL.Assets.isLoaded = function () {
    return finishedLoading;
};

// Returns { image, info } for a loaded image, or null if it is missing
BL.Assets.get = function (name) {
    const entry = entries[name];
    if (!entry || !entry.loaded) {
        return null;
    }
    return { image: entry.image, info: entry.info };
};

// Draw one frame of an image so that its anchor point lands on (x, y).
// options (all optional):
//   scale    1 = original size
//   flipX    mirror left/right around the anchor
//   rotation radians, around the anchor
//   alpha    0..1
//   anchor   { x, y } in frame pixels; default: the asset's anchor, or the frame centre
// Returns true if something was drawn, false if the image is missing.
BL.Assets.drawFrame = function (ctx, name, frameIndex, x, y, options) {
    const asset = BL.Assets.get(name);
    if (!asset) {
        return false;
    }
    options = options || {};
    const info = asset.info;
    const frameWidth = info.frameWidth;
    const frameHeight = info.frameHeight;

    let anchor = options.anchor || info.anchor;
    if (!anchor) {
        anchor = { x: frameWidth / 2, y: frameHeight / 2 };
    }
    let scale = 1;
    if (options.scale !== undefined) {
        scale = options.scale;
    }
    let alpha = 1;
    if (options.alpha !== undefined) {
        alpha = options.alpha;
    }

    const frames = info.frames || 1;
    const frame = BL.clamp(Math.floor(frameIndex), 0, frames - 1);

    ctx.save();
    ctx.imageSmoothingEnabled = false;      // keep the pixels sharp
    ctx.globalAlpha = ctx.globalAlpha * alpha;
    // Whole pixels keep 1x sprites crisp (no half-pixel blur)
    ctx.translate(Math.round(x), Math.round(y));
    if (options.rotation) {
        ctx.rotate(options.rotation);
    }
    if (options.flipX) {
        ctx.scale(-scale, scale);
    } else {
        ctx.scale(scale, scale);
    }
    ctx.drawImage(asset.image,
        frame * frameWidth, 0, frameWidth, frameHeight,
        -anchor.x, -anchor.y, frameWidth, frameHeight);
    ctx.restore();
    return true;
};

// ---------------------------------------------------------------------------
// Tiny animation helpers
// ---------------------------------------------------------------------------

// Which frame (0..count-1) to show after "elapsed" seconds.
// A looping animation wraps around; a one-shot one stays on its last frame.
BL.Assets.frameAt = function (elapsed, fps, count, loop) {
    let frame = Math.floor(Math.max(elapsed, 0) * fps);
    if (loop) {
        return frame % count;
    }
    return Math.min(frame, count - 1);
};

// How many seconds a one-shot animation lasts
BL.Assets.duration = function (fps, count) {
    return count / fps;
};

// How long one play of a sheet animation lasts, in seconds. Animations with
// "durations" (seconds per frame, written by tools/make_assets.py) use those,
// so an impact frame can be held longer than the frames around it.
function animationSeconds(animation) {
    if (animation.durations) {
        let total = 0;
        for (let i = 0; i < animation.durations.length; i++) {
            total += animation.durations[i];
        }
        return total;
    }
    return animation.count / animation.fps;
}

// Which frame (0..count-1) of an animation to show after "elapsed" seconds
function animationFrame(animation, elapsed) {
    if (!animation.durations) {
        return BL.Assets.frameAt(elapsed, animation.fps, animation.count, animation.loop);
    }
    let time = Math.max(elapsed, 0);
    const total = animationSeconds(animation);
    if (animation.loop) {
        time = time % total;
    }
    for (let i = 0; i < animation.durations.length; i++) {
        time -= animation.durations[i];
        if (time < 0) {
            return i;
        }
    }
    return animation.count - 1;      // one-shot: hold the last frame
}

// True if a sheet has an animation with this name
BL.Assets.hasAnimation = function (sheetName, animationName) {
    const entry = entries[sheetName];
    return Boolean(entry && entry.info.animations && entry.info.animations[animationName]);
};

// Seconds one play of a sheet animation lasts (0 if unknown)
BL.Assets.sheetAnimationLength = function (sheetName, animationName) {
    const entry = entries[sheetName];
    if (!entry || !entry.info.animations || !entry.info.animations[animationName]) {
        return 0;
    }
    return animationSeconds(entry.info.animations[animationName]);
};

// Frame inside a character sheet for a named animation (idle, attack, ...).
// Returns the absolute frame index in the sheet, or 0 if unknown.
BL.Assets.sheetFrame = function (sheetName, animationName, elapsed) {
    const entry = entries[sheetName];
    if (!entry || !entry.info.animations) {
        return 0;
    }
    const animation = entry.info.animations[animationName] || entry.info.animations.idle;
    if (!animation) {
        return 0;
    }
    return animation.start + animationFrame(animation, elapsed);
};

// True once a one-shot sheet animation has played through
BL.Assets.sheetAnimationDone = function (sheetName, animationName, elapsed) {
    const entry = entries[sheetName];
    if (!entry || !entry.info.animations || !entry.info.animations[animationName]) {
        return true;
    }
    const animation = entry.info.animations[animationName];
    if (animation.loop) {
        return false;
    }
    return elapsed >= animationSeconds(animation);
};

// Frame of an effect / arena layer after "elapsed" seconds
BL.Assets.effectFrame = function (name, elapsed) {
    const entry = entries[name];
    if (!entry) {
        return 0;
    }
    const info = entry.info;
    return BL.Assets.frameAt(elapsed, info.fps || 10, info.frames || 1, info.loop);
};

// How long a one-shot effect plays, in seconds (Infinity for looping ones)
BL.Assets.effectDuration = function (name) {
    const entry = entries[name];
    if (!entry) {
        return 0.4;
    }
    const info = entry.info;
    if (info.loop) {
        return Infinity;
    }
    return (info.frames || 1) / (info.fps || 10);
};

})();
