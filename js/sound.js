// sound.js
// Small sound effects made with the browser's Web Audio API, so the game needs
// no sound files. BL.Sound.play("slam") etc. Press M (or the Sound button) to mute.

window.BL = window.BL || {};

BL.Sound = {};

(function () {

let audio = null;           // created on the first click (browsers require a user action)
let muted = false;
const lastPlayed = {};      // name -> time, so very frequent sounds don't stack up

function getAudio() {
    if (!BL.CONFIG.feel.sound || muted) {
        return null;
    }
    if (!audio) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) {
            return null;
        }
        audio = new AudioContextClass();
    }
    if (audio.state === "suspended") {
        audio.resume();
    }
    return audio;
}

// One simple tone: a wave that slides from startFreq to endFreq and fades out
function tone(ctx, type, startFreq, endFreq, duration, volume, delay) {
    const start = ctx.currentTime + (delay || 0);
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(startFreq, start);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + duration);
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.02);
}

// A short burst of noise (impacts, whooshes)
function noise(ctx, duration, volume, lowpass) {
    const length = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / length);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = lowpass;
    const gain = ctx.createGain();
    gain.gain.value = volume;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    source.start();
}

// name -> how it sounds, and the minimum seconds between two plays
const SOUNDS = {
    hit:     { gap: 0.08, play: function (ctx) { noise(ctx, 0.06, 0.12, 2200); } },
    hurt:    { gap: 0.1,  play: function (ctx) { tone(ctx, "square", 220, 110, 0.08, 0.05); } },
    slam:    { gap: 0.15, play: function (ctx) { noise(ctx, 0.35, 0.35, 400); tone(ctx, "sine", 90, 40, 0.35, 0.25); } },
    cast:    { gap: 0.15, play: function (ctx) { tone(ctx, "sawtooth", 300, 700, 0.18, 0.04); } },
    charge:  { gap: 0.3,  play: function (ctx) { noise(ctx, 0.3, 0.2, 900); } },
    heal:    { gap: 0.25, play: function (ctx) { tone(ctx, "sine", 660, 990, 0.18, 0.05); } },
    revive:  { gap: 0.5,  play: function (ctx) { tone(ctx, "sine", 523, 523, 0.12, 0.08); tone(ctx, "sine", 784, 784, 0.25, 0.08, 0.12); } },
    death:   { gap: 0.3,  play: function (ctx) { tone(ctx, "triangle", 330, 80, 0.5, 0.12); } },
    phase:   { gap: 0.5,  play: function (ctx) { tone(ctx, "sawtooth", 110, 55, 0.6, 0.08); } },
    command: { gap: 0.2,  play: function (ctx) { tone(ctx, "square", 440, 660, 0.1, 0.05); } },
    win:     { gap: 1,    play: function (ctx) { tone(ctx, "triangle", 523, 523, 0.15, 0.1); tone(ctx, "triangle", 659, 659, 0.15, 0.1, 0.15); tone(ctx, "triangle", 784, 784, 0.4, 0.1, 0.3); } },
    lose:    { gap: 1,    play: function (ctx) { tone(ctx, "triangle", 392, 392, 0.2, 0.1); tone(ctx, "triangle", 330, 330, 0.2, 0.1, 0.2); tone(ctx, "triangle", 262, 196, 0.6, 0.1, 0.4); } },
    click:   { gap: 0.05, play: function (ctx) { tone(ctx, "square", 880, 880, 0.03, 0.03); } }
};

BL.Sound.play = function (name) {
    const sound = SOUNDS[name];
    if (!sound || typeof window.document === "undefined") {
        return;
    }
    const ctx = getAudio();
    if (!ctx) {
        return;
    }
    const now = ctx.currentTime;
    if (lastPlayed[name] !== undefined && now - lastPlayed[name] < sound.gap) {
        return;
    }
    lastPlayed[name] = now;
    sound.play(ctx);
};

BL.Sound.toggleMute = function () {
    muted = !muted;
    return muted;
};

BL.Sound.isMuted = function () {
    return muted;
};

})();
