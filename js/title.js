// title.js
// The animated dungeon on the title screen. The still picture comes from
// assets/title/background.png and logo.png (made by tools/make_title.py);
// this file adds what moves: torch flames, the glow in the gate, the boss's
// eyes in the dark, rising embers, drifting fog and the party waiting at the door.
//
// BL.Title.start() when the title screen is shown, BL.Title.stop() when it is
// left, so the animation only runs while you can see it.

window.BL = window.BL || {};

BL.Title = {};

(function () {

const WIDTH = 480;              // the scene is drawn at 1x and scaled up by CSS
const HEIGHT = 270;

// The party waiting at the foot of the steps: sheet name, x, y (feet)
const PARTY = [
    { sheet: "healer", x: 70, y: 244 },
    { sheet: "archer", x: 98, y: 252 },
    { sheet: "warrior", x: 130, y: 246 },
    { sheet: "tank", x: 160, y: 238 }
];
const FEET = { x: 16, y: 29 };   // where the feet are in a 32x32 party frame

let canvas = null;
let ctx = null;
let layout = null;
let background = null;
let logo = null;
let running = false;
let startTime = 0;
let lastTime = 0;
let embers = [];
let nextBlink = 3;
let blinkUntil = 0;

function loadImage(path) {
    const image = new Image();
    image.src = path;
    return image;
}

function ready(image) {
    return image && image.complete && image.naturalWidth > 0;
}

function setup() {
    if (canvas) {
        return true;
    }
    canvas = document.getElementById("title-canvas");
    if (!canvas || !BL.ASSET_DATA || !BL.ASSET_DATA.title) {
        canvas = null;
        return false;
    }
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    ctx = canvas.getContext("2d");
    layout = BL.ASSET_DATA.title;
    background = loadImage(layout.background);
    logo = loadImage(layout.logo);
    return true;
}

// ---------- Embers: tiny sparks rising from the torches and the gate ----------

function spawnEmber() {
    let x;
    let y;
    let color;
    if (Math.random() < 0.6) {
        // From the red glow at the bottom of the gate
        x = layout.gate.x + (Math.random() - 0.5) * layout.gate.halfWidth * 1.6;
        y = layout.gate.bottom - Math.random() * 10;
        color = Math.random() < 0.5 ? "#ff4d5e" : "#c8283c";
    } else {
        // From a torch
        const torch = layout.torches[Math.floor(Math.random() * layout.torches.length)];
        x = torch.x + (Math.random() - 0.5) * 6;
        y = torch.y - 14;
        color = Math.random() < 0.5 ? "#ffb35a" : "#ffe08a";
    }
    embers.push({
        x: x,
        y: y,
        speed: 8 + Math.random() * 14,
        sway: Math.random() * Math.PI * 2,
        life: 0,
        maxLife: 2 + Math.random() * 3,
        color: color
    });
}

function updateEmbers(dt) {
    if (embers.length < 40 && Math.random() < dt * 14) {
        spawnEmber();
    }
    const alive = [];
    for (let i = 0; i < embers.length; i++) {
        const ember = embers[i];
        ember.life += dt;
        ember.y -= ember.speed * dt;
        ember.x += Math.sin(ember.sway + ember.life * 2) * 6 * dt;
        if (ember.life < ember.maxLife) {
            alive.push(ember);
        }
    }
    embers = alive;
}

function drawEmbers() {
    for (let i = 0; i < embers.length; i++) {
        const ember = embers[i];
        ctx.globalAlpha = 1 - ember.life / ember.maxLife;
        ctx.fillStyle = ember.color;
        ctx.fillRect(Math.round(ember.x), Math.round(ember.y), 1, 1);
    }
    ctx.globalAlpha = 1;
}

// ---------- The gate: a pulsing glow and a pair of eyes ----------

function gatePath() {
    const gate = layout.gate;
    ctx.beginPath();
    ctx.moveTo(gate.x - gate.halfWidth, gate.bottom);
    ctx.lineTo(gate.x - gate.halfWidth, gate.spring);
    ctx.arc(gate.x, gate.spring, gate.halfWidth, Math.PI, 0);
    ctx.lineTo(gate.x + gate.halfWidth, gate.bottom);
    ctx.closePath();
}

function drawGateGlow(time) {
    const gate = layout.gate;
    const pulse = 0.5 + 0.5 * Math.sin(time * 1.3);
    ctx.save();
    gatePath();
    ctx.clip();
    const glow = ctx.createRadialGradient(gate.x, gate.bottom + 10, 4, gate.x, gate.bottom + 10, 90);
    glow.addColorStop(0, "rgba(255, 40, 70, " + (0.18 + pulse * 0.14) + ")");
    glow.addColorStop(1, "rgba(255, 40, 70, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(gate.x - gate.halfWidth, gate.spring - gate.halfWidth, gate.halfWidth * 2, gate.bottom);
    ctx.restore();
}

function drawEyes(time) {
    // Blink every few seconds
    if (time > nextBlink) {
        blinkUntil = time + 0.14;
        nextBlink = time + 2.5 + Math.random() * 4;
    }
    if (time < blinkUntil) {
        return;
    }
    const gate = layout.gate;
    const drift = Math.round(Math.sin(time * 0.4) * 3);      // it is watching you
    const glow = 0.65 + 0.35 * Math.sin(time * 2.1);
    const y = layout.eyesY;
    const eyes = [gate.x - 8 + drift, gate.x + 5 + drift];
    for (let i = 0; i < eyes.length; i++) {
        ctx.globalAlpha = 0.35 * glow;
        ctx.fillStyle = "#ff3d6e";
        ctx.fillRect(eyes[i] - 1, y - 1, 5, 4);           // soft halo
        ctx.globalAlpha = 1;
        ctx.fillStyle = "#ff3d6e";
        ctx.fillRect(eyes[i], y, 3, 2);
        ctx.fillStyle = "#ffc4d3";
        ctx.fillRect(eyes[i] + 1, y, 1, 1);               // hot centre
    }
    ctx.globalAlpha = 1;
}

// ---------- Torches and fog ----------

function drawTorches(time) {
    for (let i = 0; i < layout.torches.length; i++) {
        const torch = layout.torches[i];
        const frame = BL.Assets.frameAt(time + i * 0.23, 10, 6, true);
        BL.Assets.drawFrame(ctx, "torch_flame", frame, torch.x, torch.y + 1, { anchor: { x: 8, y: 24 } });

        // Flickering warm light on the wall
        const flicker = 0.75 + 0.25 * Math.sin(time * 9 + i) * Math.sin(time * 5.3 + i * 2);
        const light = ctx.createRadialGradient(torch.x, torch.y - 10, 2, torch.x, torch.y - 10, 46);
        light.addColorStop(0, "rgba(255, 170, 90, " + (0.16 * flicker) + ")");
        light.addColorStop(1, "rgba(255, 170, 90, 0)");
        ctx.fillStyle = light;
        ctx.fillRect(torch.x - 46, torch.y - 56, 92, 92);
    }
}

function drawFog(time) {
    // Thin bands of mist drifting over the floor, in whole-pixel rows
    for (let band = 0; band < 3; band++) {
        const y = layout.floorTop + 10 + band * 18;
        const offset = (time * (6 + band * 3)) % WIDTH;
        for (let row = 0; row < 6; row++) {
            ctx.globalAlpha = 0.05 * (1 - Math.abs(row - 2.5) / 3);
            ctx.fillStyle = "#8a7f96";
            for (let k = -1; k < 2; k++) {
                const x = Math.round(k * WIDTH + offset + band * 90);
                const width = 150 + band * 40 + Math.round(Math.sin(time * 0.5 + band + row) * 20);
                ctx.fillRect(x, y + row, width, 1);
                ctx.fillRect(x + 240, y + row + 2, width - 60, 1);
            }
        }
    }
    ctx.globalAlpha = 1;
}

// ---------- The party ----------

function drawParty(time) {
    for (let i = 0; i < PARTY.length; i++) {
        const hero = PARTY[i];
        // Dark shadow under the feet
        ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
        ctx.fillRect(hero.x - 7, hero.y, 14, 2);
        ctx.fillRect(hero.x - 5, hero.y + 2, 10, 1);
        const frame = BL.Assets.sheetFrame(hero.sheet, "idle", time + i * 0.37);
        BL.Assets.drawFrame(ctx, hero.sheet, frame, hero.x, hero.y, { anchor: FEET });
    }
}

// ---------- Main loop ----------

function draw(time) {
    ctx.imageSmoothingEnabled = false;
    if (ready(background)) {
        ctx.drawImage(background, 0, 0);
    } else {
        ctx.fillStyle = "#15171c";
        ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
    drawGateGlow(time);
    drawEyes(time);
    drawTorches(time);
    drawFog(time);
    drawParty(time);
    drawEmbers();
    if (ready(logo)) {
        ctx.drawImage(logo, Math.round((WIDTH - logo.width) / 2), 10);
    }
}

function frame(now) {
    if (!running) {
        return;
    }
    const time = (now - startTime) / 1000;
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    updateEmbers(dt);
    draw(time);
    requestAnimationFrame(frame);
}

BL.Title.start = function () {
    if (running || !setup()) {
        return;
    }
    running = true;
    startTime = performance.now();
    lastTime = startTime;
    requestAnimationFrame(frame);
};

BL.Title.stop = function () {
    running = false;
};

})();
