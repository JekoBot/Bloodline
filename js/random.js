// random.js
// Small helper functions for randomness, used by the genetic algorithms.

window.BL = window.BL || {};

// Random float between min and max
BL.rand = function (min, max) {
    return min + Math.random() * (max - min);
};

// Random whole number between min and max (both included)
BL.randInt = function (min, max) {
    return Math.floor(min + Math.random() * (max - min + 1));
};

// Random item from an array
BL.pick = function (array) {
    return array[Math.floor(Math.random() * array.length)];
};

// Standard normal random number (mean 0, std 1), Box-Muller method
BL.gaussian = function () {
    let u = 0;
    let v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
};

// Keep a value inside a range
BL.clamp = function (value, min, max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
};

// True with probability p (0..1)
BL.chance = function (p) {
    return Math.random() < p;
};

// Unique id for creatures and patterns
BL.nextIdNumber = 1;
BL.newId = function () {
    const id = "id" + BL.nextIdNumber;
    BL.nextIdNumber = BL.nextIdNumber + 1;
    return id;
};
