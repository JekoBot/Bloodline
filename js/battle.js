// battle.js
// The real-time fight. The party fights automatically (the player's input is
// breeding, not micro). The boss is driven by one "pattern" genome at a time and
// cycles through its whole population, so every pattern gets tested in the fight.
//
// The simulation (stepBattle) is kept separate from drawing (drawBattle), so the
// same fight can also run "headless" without a canvas, for testing and balancing.

window.BL = window.BL || {};

BL.Battle = {};

// Everything below is wrapped in a function so our helper names
// (like distanceBetween) can't clash with names in the other script files.
(function () {

// ---------------------------------------------------------------------------
// Settings used only by the battle (everything tunable lives in BL.CONFIG)
// ---------------------------------------------------------------------------

const BATTLE_DT = 1 / 60;            // fixed simulation step in seconds
const TOP_BAR_HEIGHT = 30;           // space for the info text at the top
const MEMBER_RADIUS = 14;            // size of a party member circle
const ATTACK_COOLDOWN = 1.0;         // seconds between party attacks
const HEAL_COOLDOWN = 1.2;           // seconds between heals
const ARROW_SPEED = 420;             // speed of the archers' projectiles
const BOSS_RETARGET_TIME = 0.5;      // boss re-picks its target this often
const BURST_SHOT_DELAY = 0.08;       // seconds between shots in one burst
const BOSS_PROJECTILE_RADIUS = 5;
const CLUSTER_RADIUS = 80;           // "clustered" = allies within this distance
const TANK_TAUNT_BONUS = 0.5;       // tanks draw aggro: small bonus to the boss's target score
const AOE_TELEGRAPH_TIME = 0.6;      // warning circle shown before a shockwave hits
const AOE_MIN_SIZE = 20;             // aoeSize must be above this to use shockwaves
const AOE_DAMAGE_MULTIPLIER = 1.5;   // shockwave damage = projectile damage * this
const CONTACT_INTERVAL = 0.5;        // touching the boss hurts this often
const SAMPLE_INTERVAL = 0.5;         // how often party positions are recorded

// Visual-only settings (they never change the fight's outcome)
const HURT_ANIMATION_COOLDOWN = 0.6; // don't replay a member's "hurt" flash more often than this
const BOSS_HURT_COOLDOWN = 1.5;      // the boss is hit all the time, so it flashes less often
const MAX_EFFECTS = 80;              // cap on effect instances so nothing piles up
const AURA_STAGGER = 0.5;            // second ability aura starts a bit after the first
const SHOCKWAVE_ART_RADIUS = 62;     // circle radius (px) inside the shockwave frames
const MELEE_EFFECT_ALPHA = 0.6;      // sheets already show a small swing / spark, so effects are softer
const DEAD_ALPHA = 0.45;             // fallen party members stay on the floor, faded

// Variables for the visible (canvas) battle
let currentState = null;
let currentCanvas = null;
let currentContext = null;
let animationFrameId = null;
let lastFrameTime = 0;
let timeAccumulator = 0;
let speedMultiplier = 1;
let endCallback = null;
let feedListener = null;     // main.js shows the live feed with this (see BL.Battle.setFeedListener)

// ---------------------------------------------------------------------------
// Small math helpers
// ---------------------------------------------------------------------------

function distanceBetween(x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    return Math.sqrt(dx * dx + dy * dy);
}

// Distance from a point to the edge of the (square) boss. 0 if inside.
function distanceToBossEdge(boss, x, y) {
    const half = boss.size / 2;
    const dx = Math.max(Math.abs(x - boss.x) - half, 0);
    const dy = Math.max(Math.abs(y - boss.y) - half, 0);
    return Math.sqrt(dx * dx + dy * dy);
}

// Move an object (with x, y) toward a point, at most "maxStep" pixels
function moveToward(object, targetX, targetY, maxStep) {
    const dist = distanceBetween(object.x, object.y, targetX, targetY);
    if (dist < 0.001) {
        return;
    }
    const step = Math.min(dist, maxStep);
    object.x = object.x + (targetX - object.x) / dist * step;
    object.y = object.y + (targetY - object.y) / dist * step;
}

// Keep a circle inside the arena
// How far the walls have closed in (Apex "Shrinking Arena"), in pixels
let arenaInset = 0;

function keepInArena(object, radius) {
    const width = BL.CONFIG.battle.width;
    const height = BL.CONFIG.battle.height;
    const insetY = arenaInset * 0.6;
    object.x = BL.clamp(object.x, arenaInset + radius, width - arenaInset - radius);
    object.y = BL.clamp(object.y, TOP_BAR_HEIGHT + insetY + radius, height - insetY - radius);
}

// ---------------------------------------------------------------------------
// Boss numbers for a level (uses BL.Boss.bossStats if that module is loaded)
// ---------------------------------------------------------------------------

function getBossStats(level) {
    if (BL.Boss && BL.Boss.bossStats) {
        return BL.Boss.bossStats(level);
    }
    const settings = BL.CONFIG.boss;
    return {
        maxHp: settings.baseHp + settings.hpPerLevel * (level - 1),
        contactDamage: settings.contactDamage + (level - 1),
        projectileDamage: settings.projectileDamage + settings.damagePerLevel * (level - 1)
    };
}

// ---------------------------------------------------------------------------
// Setting up a fight
// ---------------------------------------------------------------------------

// Turn a creature into a fighter: traits with ability multipliers applied
function createFighter(creature, index, aliveCount) {
    const traits = {};
    for (const traitName in BL.CONFIG.traits) {
        traits[traitName] = creature.traits[traitName];
    }

    // Abilities are passive modifiers, e.g. "fury" = power * 1.2
    for (let i = 0; i < creature.abilities.length; i++) {
        const ability = BL.CONFIG.abilities[creature.abilities[i]];
        if (ability && traits[ability.stat] !== undefined) {
            traits[ability.stat] = traits[ability.stat] * ability.multiplier;
        }
    }

    // Genetic traits with a stat cost (see CONFIG.geneTraits)
    const geneTraits = BL.Party.shownGeneTraits(creature);
    if (geneTraits.indexOf("iron") !== -1) traits.speed = traits.speed * 0.92;

    // Speed soft cap: every point above it counts for half
    const softCap = BL.CONFIG.speedSoftCap;
    if (traits.speed > softCap) {
        traits.speed = softCap + (traits.speed - softCap) * 0.5;
    }
    if (geneTraits.indexOf("reflex") !== -1) traits.hp = traits.hp * 0.88;
    if (geneTraits.indexOf("regen") !== -1) traits.power = traits.power * 0.88;
    if (geneTraits.indexOf("resil") !== -1) traits.power = traits.power * 0.9;

    // Reaction time to boss telegraphs: higher Dodge reacts sooner
    let dodge = traits.dodge;
    if (dodge === undefined) dodge = 5;
    let reactionDelay = Math.max(0.08, 0.6 - 0.045 * dodge);
    const skills = (creature.skills || []).slice();
    if (skills.indexOf("sidestep") !== -1) reactionDelay = reactionDelay * 0.45;
    if (geneTraits.indexOf("reflex") !== -1) reactionDelay = reactionDelay * 0.7;

    const roleInfo = BL.CONFIG.roles[creature.role];
    const arenaHeight = BL.CONFIG.battle.height - TOP_BAR_HEIGHT;
    const startY = TOP_BAR_HEIGHT + arenaHeight * (index + 1) / (aliveCount + 1);

    return {
        id: creature.id,
        name: creature.name,
        role: creature.role,
        ai: roleInfo.ai,
        color: roleInfo.color,
        creature: creature,
        x: 110,
        y: startY,
        hp: traits.hp,
        maxHp: traits.hp,
        power: traits.power,
        speed: traits.speed,
        range: traits.range,
        moveSpeed: traits.speed,            // speed after slows, updated every step
        reactionDelay: reactionDelay,
        skills: skills,
        geneTraits: geneTraits,
        slowTimer: 0,
        slowAmount: 0,
        hexTimer: 0,
        attackNumber: 0,                    // counts attacks for Power Strike
        reviveUsed: false,
        deathTime: -1,
        dodging: false,
        alive: true,
        attackTimer: Math.random() * 0.5,   // small random start so they don't all hit at once
        contactTimer: 0,
        // Visual state only: which sprite sheet, which animation, which way it faces
        sheet: creature.role,
        animation: { name: "idle", startTime: 0, endTime: 0 },
        lastHurtTime: -10,
        hurtCooldown: HURT_ANIMATION_COOLDOWN,
        facingLeft: false,
        stats: {
            damageDealt: 0,
            damageTaken: 0,
            healingDone: 0,
            timeAlive: 0,
            aggroTime: 0,
            died: false,
            dodges: 0,
            skillUses: 0
        }
    };
}

// options (optional): { treasure: true } for a treasure floor (see CONFIG.treasure)
function createBattleState(party, bossPopulation, level, options) {
    options = options || {};
    const aliveCreatures = [];
    for (let i = 0; i < party.length; i++) {
        if (party[i].alive) {
            aliveCreatures.push(party[i]);
        }
    }

    const fighters = [];
    for (let i = 0; i < aliveCreatures.length; i++) {
        fighters.push(createFighter(aliveCreatures[i], i, aliveCreatures.length));
    }

    // Each pattern starts the fight with a clean score
    const patternResults = [];
    for (let i = 0; i < bossPopulation.length; i++) {
        bossPopulation[i].fitness = 0;
        bossPopulation[i].timeInControl = 0;
        patternResults.push({ id: bossPopulation[i].id, damage: 0, time: 0 });
    }

    const bossStats = getBossStats(level);
    // The boss adapts to a party stronger than expected (only partly, see CONFIG.adapt)
    const adapt = BL.Boss.adaptToParty(aliveCreatures, level);
    bossStats.maxHp = Math.round(bossStats.maxHp * adapt.hpMultiplier);
    bossStats.projectileDamage = bossStats.projectileDamage * adapt.damageMultiplier;
    bossStats.contactDamage = bossStats.contactDamage * adapt.damageMultiplier;
    const boss = {
        x: BL.CONFIG.battle.width - 150,
        y: TOP_BAR_HEIGHT + (BL.CONFIG.battle.height - TOP_BAR_HEIGHT) / 2,
        size: BL.CONFIG.boss.size,
        hp: bossStats.maxHp,
        maxHp: bossStats.maxHp,
        projectileDamage: bossStats.projectileDamage,
        contactDamage: bossStats.contactDamage,
        patternIndex: 0,
        target: null,
        retargetTimer: 0,
        shiftCheckTimer: 0,  // smarter target shifts are checked twice a second
        targetSince: 0,      // when the boss locked onto its current target
        targetStartHp: 1,    // that target's health share at the time
        gaveUpOn: null,      // a target it gave up on (no progress), less interesting for a while
        gaveUpUntil: 0,
        attackTimer: 0,
        attackCount: 0,
        shotsLeft: 0,        // shots still to fire in the current burst
        shotTimer: 0,
        // Visual state only
        sheet: bossSheetFor(level, options),
        animation: { name: "idle", startTime: 0, endTime: 0 },
        lastHurtTime: -10,
        hurtCooldown: BOSS_HURT_COOLDOWN,
        facingLeft: true,
        // Ported boss systems (bossKit.js)
        name: BL.Boss && BL.Boss.bossName ? BL.Boss.bossName(level) : "Boss",
        kit: BL.Boss && BL.Boss.kit ? BL.Boss.kit(level) : [],
        skillTimers: {},     // seconds until each skill is ready
        globalCooldown: 1.5,
        action: null,        // { type: "charge" | "retreat" | "channel", ... } while the boss is busy
        traits: [],          // traits of the pattern in control
        shield: null,        // { hp, until } from Barrier or Carapace
        hpPhase: 0,          // 0, 1, 2 as the boss drops below 66% and 33% health
        fury: 0,             // Fury stacks once enraged (see CONFIG.boss.furyInterval)
        nextFuryAt: 0,
        phases: { bloodied: false, unleashed: false, duel: false, carapace: 0, scatterUntil: -99, enraged: false },
        clusterTime: 0,
        damageLog: [],       // recent damage taken, to notice bursts
        staggerMeter: 0,     // fills with damage, drains over time (see CONFIG.boss.staggerThreshold)
        staggerUntil: -99,   // stunned until this time
        staggerImmuneUntil: 0,
        comboLeft: 0,        // skills left in the current combo
        burstDamage: 0,
        bloodHealed: 0,
        poison: [],          // poison stacks from Poison Tip
        roleBias: {},        // mid-fight tactic changes: role -> multiplier
        roleBiasTime: {},
        finisherTarget: null,
        lockedUntil: 0
    };
    for (const roleName in BL.CONFIG.roles) {
        boss.roleBias[roleName] = 1;
        boss.roleBiasTime[roleName] = -99;
    }
    for (let i = 0; i < boss.kit.length; i++) {
        // Skills start partly charged so the first few seconds are not empty
        boss.skillTimers[boss.kit[i]] = BL.CONFIG.bossSkills[boss.kit[i]].cooldown * BL.rand(0.4, 0.8);
    }

    boss.traits = bossPopulation.length > 0 ? (bossPopulation[0].traits || []).slice() : [];

    // Treasure floor: a fleeing Gilded Hoarder that never attacks
    if (options.treasure) {
        boss.maxHp = Math.round(boss.maxHp * BL.CONFIG.treasure.hpMultiplier);
        boss.hp = boss.maxHp;
        boss.projectileDamage = 0;
        boss.contactDamage = 0;
        boss.name = "Gilded Hoarder";
        boss.traits = [];
        boss.kit = ["retreat", "blink"];
        boss.skillTimers = { retreat: 1, blink: 2 };
    }

    const state = {
        level: level,
        time: 0,
        finished: false,
        won: false,
        fighters: fighters,
        boss: boss,
        patterns: bossPopulation,
        patternResults: patternResults,
        bossProjectiles: [],
        arrows: [],
        telegraphs: [],      // shockwave warnings
        rings: [],           // shockwave visuals after they hit
        floatingTexts: [],
        effects: [],         // visual effect instances (sparks, auras, ...), drawing only
        positionsSamples: [],
        sampleTimer: 0,
        seekers: [],         // homing orbs from the Seekers skill
        events: [],          // things worth telling the player in the battle report
        feed: [],            // live feed lines (skills used in real time)
        apex: BL.Boss && BL.Boss.apexRule ? BL.Boss.apexRule(level) : null,
        frenzyOn: false,
        commands: { fallBack: { activeUntil: -1, readyAt: 0 }, focus: { activeUntil: -1, readyAt: 0 } },
        shake: 0,            // screen shake strength in pixels
        hitStop: 0,          // seconds left of a short freeze on a big hit
        lastHitStop: -9,
        fx: [],              // short procedural effects for boss skills (beams, slashes, drains)
        headless: false,
        treasure: Boolean(options.treasure),
        timeLimit: options.treasure ? BL.CONFIG.treasure.timeLimit : 0,    // 0 = no timer (regular fights)
        feedTimes: {},       // last time each feed key was shown
        skillStats: {},      // boss skill -> { casts, hits }
        traitEffects: { thick: 0, rend: 0, hex: 0, blood: 0, thorns: 0, overclock: 0, barrier: 0, siphon: 0, execute: 0 },
        partySkillEvents: { revive: 0, strike: 0, lifesteal: 0, poison: 0, aura: 0, bulwark: 0 },
        focusWindow: null,   // data for the mid-fight tactic check
        tacticTimer: 6,
        hadHealer: false
    };
    for (let i = 0; i < fighters.length; i++) {
        if (fighters[i].ai === "healer") state.hadHealer = true;
    }

    // Ability auras flash on each creature as the fight starts
    for (let i = 0; i < fighters.length; i++) {
        const fighter = fighters[i];
        for (let j = 0; j < fighter.creature.abilities.length; j++) {
            addEffect(state, "aura_" + fighter.creature.abilities[j], fighter.x, fighter.y, {
                follow: fighter,
                delay: j * AURA_STAGGER
            });
        }
    }

    // Entrances (visual only): the party drops in one after another, the boss roars
    for (let i = 0; i < fighters.length; i++) {
        playAnimation(state, fighters[i], "spawn");
        fighters[i].animation.startTime += i * 0.12;
        fighters[i].animation.endTime += i * 0.12;
    }
    playAnimation(state, state.boss, "spawn");

    return state;
}

// ---------------------------------------------------------------------------
// Visual state (set by the simulation when things happen, read by drawBattle).
// Only uses BL.ASSET_DATA (plain data), so it also works headless in node.
// ---------------------------------------------------------------------------

// Seconds a one-shot sheet animation lasts (looping ones: 0, they never "end")
function animationLength(sheetName, animationName) {
    const data = BL.ASSET_DATA;
    if (!data || !data.sheets[sheetName]) {
        return 0.4;
    }
    const animation = data.sheets[sheetName].animations[animationName];
    if (!animation || animation.loop) {
        return 0;
    }
    if (animation.durations) {
        let total = 0;
        for (let i = 0; i < animation.durations.length; i++) {
            total += animation.durations[i];
        }
        return total;
    }
    return animation.count / animation.fps;
}

// True if this sheet has the animation (older art may not have the newer ones)
function sheetHasAnimation(sheetName, animationName) {
    const data = BL.ASSET_DATA;
    return Boolean(data && data.sheets[sheetName] && data.sheets[sheetName].animations[animationName]);
}

// Which special attack animation each role plays on a critical hit (Power Strike)
const CRIT_ANIMATION = { tank: "crit", melee: "crit", ranged: "charged", healer: "burst" };

// Seconds a one-shot effect lasts
function effectLength(effectName) {
    const data = BL.ASSET_DATA;
    if (!data || !data.effects[effectName]) {
        return 0.5;
    }
    const effect = data.effects[effectName];
    return effect.frames / effect.fps;
}

// Start an animation (attack, hurt, death, ...) on a fighter or the boss
function playAnimation(state, unit, animationName) {
    const current = unit.animation;
    if (current.name === "death") {
        return;     // dead units stay down
    }
    // Older sheets may not have the newer animations: use the closest one
    if (!sheetHasAnimation(unit.sheet, animationName) && BL.ASSET_DATA && BL.ASSET_DATA.sheets[unit.sheet]) {
        if (animationName === "block") {
            animationName = "hurt";
        } else if (animationName === "victory" || animationName === "spawn" || animationName === "transform") {
            return;
        } else if (animationName !== "idle") {
            animationName = "attack";
        }
    }
    if (animationName === "hurt" || animationName === "block") {
        // A short hurt flash never cuts off an attack that is still playing,
        // and is not replayed on every single hit
        const stillPlaying = state.time < current.endTime;
        if (stillPlaying || state.time - unit.lastHurtTime < unit.hurtCooldown) {
            return;
        }
        unit.lastHurtTime = state.time;
    }
    unit.animation = {
        name: animationName,
        startTime: state.time,
        endTime: state.time + animationLength(unit.sheet, animationName)
    };
}

// Add a visual effect at (x, y).
// options: follow (a unit to stick to), offsetX, offsetY, scale, alpha, flipX,
//          rotation, delay (seconds before it shows), lifetime (seconds)
function addEffect(state, effectName, x, y, options) {
    options = options || {};
    if (state.effects.length >= MAX_EFFECTS) {
        state.effects.shift();
    }
    const startTime = state.time + (options.delay || 0);
    let lifetime = effectLength(effectName);
    if (options.lifetime !== undefined) {
        lifetime = options.lifetime;
    }
    state.effects.push({
        name: effectName,
        x: x,
        y: y,
        follow: options.follow || null,
        offsetX: options.offsetX || 0,
        offsetY: options.offsetY || 0,
        scale: options.scale || 1,
        alpha: options.alpha || 1,
        flipX: options.flipX || false,
        rotation: options.rotation || 0,
        startTime: startTime,
        endTime: startTime + lifetime
    });
}

// Drop effects that have finished playing
function updateEffects(state) {
    const stillPlaying = [];
    for (let i = 0; i < state.effects.length; i++) {
        if (state.time < state.effects[i].endTime) {
            stillPlaying.push(state.effects[i]);
        }
    }
    state.effects = stillPlaying;
}

// The point on the boss square closest to (x, y): where melee hits land
function closestPointOnBoss(boss, x, y) {
    const half = boss.size / 2;
    return {
        x: BL.clamp(x, boss.x - half, boss.x + half),
        y: BL.clamp(y, boss.y - half, boss.y + half)
    };
}

// ---------------------------------------------------------------------------
// Damage and healing (all stat tracking happens here)
// ---------------------------------------------------------------------------

function addFloatingText(state, x, y, text, color) {
    // Keep the list short so it never slows the game
    if (state.floatingTexts.length > 40) {
        state.floatingTexts.shift();
    }
    state.floatingTexts.push({ x: x, y: y, text: text, color: color, timer: 0.8 });
}

// Does the pattern in control carry this boss trait?
function hasBossTrait(state, traitName) {
    return state.boss.traits.indexOf(traitName) !== -1;
}

// Below this share of HP a unit counts as "wounded" for the boss's finisher
function finisherThreshold(state) {
    if (state.boss.phases.unleashed) {
        return 0.45;
    }
    return 0.3;
}

// Hunting: below this much health a unit becomes prey for the finisher.
// It grows with the targetLowHp gene, so a boss that evolves to hunt the
// wounded starts going for them much earlier (30% up to 60%).
function huntThreshold(state, genes) {
    let threshold = 0.3 + 0.3 * (genes.targetLowHp || 0);
    if (state.boss.phases.unleashed) {
        threshold += 0.15;
    }
    return Math.min(0.75, threshold);
}

// Remember something for the battle report
function addEvent(state, text) {
    state.events.push({ time: Math.round(state.time), text: text });
    addFeed(state, text, "phase");
    sound(state, "phase");
}

// Live feed: a short line every time a skill fires, shown beside the battle.
// kind: "boss", "party", "phase" or "death" (sets the colour).
// key (optional): the same key is shown at most once every "every" seconds,
// so frequent skills like Power Strike don't flood the feed.
function addFeed(state, text, kind, key, every) {
    if (key) {
        const last = state.feedTimes[key];
        if (last !== undefined && state.time - last < (every || 3)) {
            return;
        }
        state.feedTimes[key] = state.time;
    }
    const entry = { time: Math.round(state.time), text: text, kind: kind };
    state.feed.push(entry);
    if (feedListener) {
        feedListener(entry);
    }
}

// Sound effect (skipped in headless simulations)
function sound(state, name) {
    if (!state.headless && BL.Sound) {
        BL.Sound.play(name);
    }
}

// Screen shake and a short freeze on big moments (see CONFIG.feel)
function addShake(state, amount) {
    if (BL.CONFIG.feel.shake) {
        state.shake = Math.min(12, Math.max(state.shake, amount));
    }
}

function addHitStop(state) {
    if (BL.CONFIG.feel.hitStop > 0 && state.time - state.lastHitStop > 0.4) {
        state.hitStop = BL.CONFIG.feel.hitStop;
        state.lastHitStop = state.time;
    }
}

// Is a command (Fall back / Focus) running right now?
function commandActive(state, name) {
    return state.time < state.commands[name].activeUntil;
}

// Apex Frenzy: every 15 s (from 10 s in) the boss goes berserk for 5 s
function frenzyActive(state) {
    return state.apex === "frenzy" && state.time >= 10 && (state.time - 10) % 15 < 5;
}

// Apex Blood Moon halves all healing
function healingMultiplier(state) {
    let value = state.apex === "moon" ? 0.5 : 1;
    // Fury: every stack weakens healing a bit more
    const fury = state.boss.fury || 0;
    if (fury > 0) {
        const settings = BL.CONFIG.boss;
        value = value * Math.max(settings.furyMinHealing, 1 - settings.furyHealing * fury);
    }
    return value;
}

// A word that pops up above whoever used a skill, e.g. "Slam!"
function addCallout(state, unit, text, color) {
    addFloatingText(state, unit.x, unit.y - 34, text, color);
}

// Count a boss skill cast or hit (for fitness hints and the report)
function countSkill(state, skillName, field) {
    if (!state.skillStats[skillName]) {
        state.skillStats[skillName] = { casts: 0, hits: 0 };
    }
    state.skillStats[skillName][field] += 1;
}

// Slow a party member. Resilient Lineage halves slows.
function slowFighter(fighter, seconds, amount) {
    if (fighter.geneTraits.indexOf("resil") !== -1) {
        seconds = seconds / 2;
        amount = amount / 2;
    }
    fighter.slowTimer = Math.max(fighter.slowTimer, seconds);
    fighter.slowAmount = Math.max(fighter.slowAmount, amount);
}

// Stun a party member (see CONFIG.stuns). Not while immune after the last one.
function stunFighter(state, fighter, seconds) {
    if (state.level < BL.CONFIG.stunLevel || state.time < (fighter.stunImmuneUntil || 0)) {
        return;
    }
    if (fighter.geneTraits.indexOf("resil") !== -1) {
        seconds = seconds / 2;
    }
    fighter.stunTimer = seconds;
    fighter.stunImmuneUntil = state.time + seconds + BL.CONFIG.stunImmunity;
    fighter.tumble = null;
    state.stunCount = (state.stunCount || 0) + 1;
    addCallout(state, fighter, "Stunned!", "#ffd75a");
    addFeed(state, fighter.name + " was stunned", "boss", "stun" + fighter.id, 3);
}

function isStunned(fighter) {
    return (fighter.stunTimer || 0) > 0;
}

// The boss hurts a party member. Damage goes to the active pattern's fitness.
// source (optional): { skill, spell, slow: { time, amount } }
function damageFighter(state, fighter, amount, source) {
    if (!fighter.alive) {
        return;
    }
    source = source || {};
    const boss = state.boss;
    let damage = amount;

    // Chain Hook: a hooked (rooted) unit is exposed and takes 25% more damage
    if (fighter.hook) {
        damage = damage * 1.25;
    }
    // Fury: the longer the fight drags on, the harder the boss hits
    if (boss.fury > 0) {
        damage = damage * (1 + BL.CONFIG.boss.furyDamage * boss.fury);
    }
    // Boss trait Rend: Tanks take more
    if (fighter.ai === "tank" && hasBossTrait(state, "rend")) {
        state.traitEffects.rend += damage * 0.25;
        damage = damage * 1.25;
    }
    // Finishing pressure: wounded units take a little more from later bosses
    if (state.level >= BL.CONFIG.boss.executeLevel && fighter.hp < fighter.maxHp * finisherThreshold(state)) {
        state.traitEffects.execute += damage * 0.07;
        damage = damage * 1.07;
    }
    // Party defences
    if (fighter.geneTraits.indexOf("iron") !== -1) {
        damage = damage * 0.88;
    }
    if (fighter.skills.indexOf("bulwark") !== -1 && fighter.hp < fighter.maxHp * 0.5) {
        damage = damage * 0.6;
        state.partySkillEvents.bulwark += 1;
        addFeed(state, fighter.name + "'s Bulwark softened a hit", "party", "bulwark" + fighter.id, 6);
    }

    const realDamage = Math.min(damage, fighter.hp);
    fighter.hp = fighter.hp - realDamage;
    fighter.stats.damageTaken += realDamage;

    const pattern = state.patterns[state.boss.patternIndex];
    if (pattern) {
        pattern.fitness += realDamage;
        state.patternResults[state.boss.patternIndex].damage += realDamage;
    }

    addFloatingText(state, fighter.x, fighter.y - 20, Math.round(realDamage), "#ff6b6b");
    // Visual only: the Tank braces behind its shield for small hits
    if (fighter.ai === "tank" && realDamage < fighter.maxHp * 0.15) {
        playAnimation(state, fighter, "block");
    } else {
        playAnimation(state, fighter, "hurt");
    }
    sound(state, "hurt");
    if (realDamage > fighter.maxHp * 0.18) {
        addHitStop(state);
        addShake(state, 3);
    }

    if (source.skill) {
        countSkill(state, source.skill, "hits");
    }
    if (source.slow) {
        slowFighter(fighter, source.slow.time, source.slow.amount);
    }
    if (source.stun) {
        stunFighter(state, fighter, source.stun);
    }
    // Boss trait Hex: spells silence healing and cut damage
    if (source.spell && hasBossTrait(state, "hex")) {
        let hexTime = 2.5;
        if (fighter.geneTraits.indexOf("resil") !== -1) {
            hexTime = hexTime / 2;
        }
        fighter.hexTimer = Math.max(fighter.hexTimer, hexTime);
        state.traitEffects.hex += 1;
    }

    // Boss trait Bloodthirst: feeding on wounded units (capped per fight)
    if (hasBossTrait(state, "blood") && boss.bloodHealed < 0.12 * boss.maxHp && fighter.hp < fighter.maxHp * 0.5) {
        let heal = 0.012 * boss.maxHp;
        if (fighter.hp <= 0) {
            heal = 0.03 * boss.maxHp;
        }
        heal = Math.min(heal, boss.maxHp - boss.hp);
        boss.hp = boss.hp + heal;
        boss.bloodHealed += heal;
        state.traitEffects.blood += heal;
    }

    if (fighter.hp <= 0) {
        fighter.hp = 0;
        fighter.alive = false;
        fighter.stats.died = true;
        fighter.deathTime = state.time;
        playAnimation(state, fighter, "death");
        sound(state, "death");
        addHitStop(state);
        addShake(state, 5);
        addFeed(state, fighter.name + " (" + BL.CONFIG.roles[fighter.role].label + ") fell!", "death");
        addEffect(state, "death_poof", fighter.x, fighter.y);
    }
}

// How hard a party member hits right now (genetic traits and hex)
function fighterDamageMultiplier(state, fighter) {
    let multiplier = 1;
    if (fighter.hexTimer > 0) {
        multiplier = multiplier * 0.8;
    }
    const hpFraction = fighter.hp / fighter.maxHp;
    if (fighter.geneTraits.indexOf("zerk") !== -1) {
        if (hpFraction > 0.7) {
            multiplier = multiplier * 0.85;
        } else {
            multiplier = multiplier * (1 + 0.45 * (0.7 - hpFraction) / 0.7);
        }
    }
    if (commandActive(state, "focus")) {
        multiplier = multiplier * BL.CONFIG.commands.focus.damage;
    }
    const bossFraction = state.boss.hp / state.boss.maxHp;
    if (fighter.geneTraits.indexOf("pred") !== -1) {
        if (bossFraction < 0.5) {
            multiplier = multiplier * 1.3;
        } else if (bossFraction > 0.8) {
            multiplier = multiplier * 0.85;
        }
    }
    return multiplier;
}

// Stagger: a burst of damage fills the meter. When it is full the boss is
// stunned for a moment (no moving, no attacks, no skills).
function addStagger(state, damage) {
    const boss = state.boss;
    const settings = BL.CONFIG.boss;
    if (state.treasure || state.time < boss.staggerImmuneUntil) {
        return;
    }
    boss.staggerMeter += damage;
    if (boss.staggerMeter >= boss.maxHp * settings.staggerThreshold) {
        boss.staggerMeter = 0;
        boss.staggerUntil = state.time + settings.staggerTime;
        boss.staggerImmuneUntil = boss.staggerUntil + settings.staggerImmunity;
        boss.comboLeft = 0;
        // A wind-up or channel is interrupted; telegraphs already on the ground still land
        if (boss.action && boss.action.type !== "charge") {
            boss.action = null;
        }
        state.staggerCount = (state.staggerCount || 0) + 1;
        playAnimation(state, boss, "stagger");
        addShake(state, 6);
        addCallout(state, boss, "Staggered!", "#ffd75a");
        addFeed(state, "The boss is staggered!", "party");
        sound(state, "command");
    }
}

function isStaggered(state) {
    return state.time < state.boss.staggerUntil;
}

// A party member hurts the boss.
// options.raw: skip the attacker's modifiers (used for poison ticks)
function damageBoss(state, fighter, amount, options) {
    options = options || {};
    const boss = state.boss;
    let damage = amount;
    if (!options.raw) {
        damage = damage * fighterDamageMultiplier(state, fighter);
    }

    // Boss traits
    if (fighter.range > BL.CONFIG.rangedThreshold && hasBossTrait(state, "thick")) {
        state.traitEffects.thick += damage * 0.2;
        damage = damage * 0.8;
    }
    if (hasBossTrait(state, "blood")) {
        damage = damage * 1.08;
    }
    if (hasBossTrait(state, "overclock") && boss.hp < boss.maxHp * 0.33) {
        damage = damage * 1.15;
    }
    if (frenzyActive(state)) {
        damage = damage * 1.25;
    }
    if (state.apex === "moon") {
        damage = damage * 1.15;
    }
    boss.damageLog.push({ time: state.time, amount: damage });
    addStagger(state, damage);

    // A shield (Barrier or Carapace) soaks damage first
    if (boss.shield && boss.shield.hp > 0 && state.time < boss.shield.until) {
        const absorbed = Math.min(boss.shield.hp, damage);
        boss.shield.hp -= absorbed;
        state.traitEffects.barrier += absorbed;
        damage = damage - absorbed;
    }

    const realDamage = Math.min(damage, boss.hp);
    boss.hp = boss.hp - realDamage;
    fighter.stats.damageDealt += realDamage;
    if (realDamage >= 1) {
        addFloatingText(state, boss.x + BL.rand(-15, 15), boss.y - boss.size / 2 - 8, Math.round(realDamage), "#ffffff");
    }
    playAnimation(state, boss, "hurt");
    if (!options.raw) {
        sound(state, "hit");
    }

    // Lifesteal skill
    if (!options.raw && fighter.alive && fighter.skills.indexOf("lifesteal") !== -1) {
        const heal = Math.min(realDamage * 0.35 * healingMultiplier(state), fighter.maxHp - fighter.hp);
        fighter.hp += heal;
        state.partySkillEvents.lifesteal += heal;
    }
}

function healFighter(state, healer, target, amount) {
    const realHeal = Math.min(amount * healingMultiplier(state), target.maxHp - target.hp);
    if (realHeal >= 1) {
        sound(state, "heal");
    }
    target.hp = target.hp + realHeal;
    healer.stats.healingDone += realHeal;
    if (realHeal >= 1) {
        addFloatingText(state, target.x, target.y - 20, "+" + Math.round(realHeal), "#7dff9b");
    }
}

// ---------------------------------------------------------------------------
// Party AI
// ---------------------------------------------------------------------------

// Tank and melee: walk up to the boss and hit it
function updateMeleeFighter(state, fighter, dt) {
    const boss = state.boss;
    const edgeDistance = distanceToBossEdge(boss, fighter.x, fighter.y);

    if (edgeDistance > fighter.range * 0.8) {
        moveToward(fighter, boss.x, boss.y, fighter.moveSpeed * dt);
    }

    if (edgeDistance <= fighter.range && fighter.attackTimer <= 0) {
        playAnimation(state, fighter, "attack");
        addMeleeEffects(state, fighter);
        damageBoss(state, fighter, fighter.power * strikeMultiplier(state, fighter));
        fighter.attackTimer = ATTACK_COOLDOWN;
        // Visual only: Power Strike plays the role's crit animation; warriors
        // alternate their normal slash with a two-hit combo
        if (fighter.lastStrikeTime === state.time) {
            playAnimation(state, fighter, CRIT_ANIMATION[fighter.ai] || "attack");
        } else if (fighter.ai === "melee" && fighter.attackNumber % 2 === 0) {
            playAnimation(state, fighter, "combo");
        }

        // Boss trait Thorns: hitting it in melee hurts
        if (hasBossTrait(state, "thorns")) {
            const reflected = state.boss.projectileDamage * 0.4;
            state.traitEffects.thorns += reflected;
            damageFighter(state, fighter, reflected);
        }
    }
}

// Power Strike: every 3rd attack hits 2.2x as hard
function strikeMultiplier(state, fighter) {
    fighter.attackNumber += 1;
    if (fighter.skills.indexOf("strike") !== -1 && fighter.hexTimer <= 0 && fighter.attackNumber % 3 === 0) {
        state.partySkillEvents.strike += 1;
        addFeed(state, fighter.name + " landed a Power Strike", "party", "strike" + fighter.id, 4);
        addCallout(state, fighter, "Strike!", "#ffcf8a");
        fighter.lastStrikeTime = state.time;     // for the crit animation (visual only)
        return 2.2;
    }
    return 1;
}

// Swing / bash effects for a melee hit. The sprite sheets already draw a small
// arc (warrior) or spark (tank) in their attack frames, so these are softer.
function addMeleeEffects(state, fighter) {
    const impact = closestPointOnBoss(state.boss, fighter.x, fighter.y);
    if (fighter.ai === "tank") {
        // The bash ring is the impact, so no extra spark for the tank
        addEffect(state, "tank_bash", impact.x, impact.y, { alpha: MELEE_EFFECT_ALPHA });
    } else {
        // Slash anchored at the sword hand (a little in front of the warrior)
        let handOffset = 6;
        if (fighter.facingLeft) {
            handOffset = -6;
        }
        addEffect(state, "warrior_slash", fighter.x, fighter.y, {
            follow: fighter,
            offsetX: handOffset,
            alpha: MELEE_EFFECT_ALPHA,
            flipX: fighter.facingLeft
        });
        addEffect(state, "hit_spark", impact.x, impact.y);
    }
}

// Ranged: keep about "range" away from the boss and shoot arrows
function updateRangedFighter(state, fighter, dt) {
    const boss = state.boss;
    const edgeDistance = distanceToBossEdge(boss, fighter.x, fighter.y);

    if (edgeDistance < fighter.range * 0.7) {
        // Too close: step away from the boss (kiting), sliding along walls
        // instead of getting stuck in a corner
        const retreat = findRetreatPoint(state, fighter, 80);
        moveToward(fighter, retreat.x, retreat.y, fighter.moveSpeed * dt);
    } else if (edgeDistance > fighter.range * 0.95) {
        moveToward(fighter, boss.x, boss.y, fighter.moveSpeed * dt);
    }

    if (edgeDistance <= fighter.range && fighter.attackTimer <= 0) {
        const dist = distanceBetween(fighter.x, fighter.y, boss.x, boss.y);
        state.arrows.push({
            x: fighter.x,
            y: fighter.y,
            vx: (boss.x - fighter.x) / dist * ARROW_SPEED,
            vy: (boss.y - fighter.y) / dist * ARROW_SPEED,
            damage: fighter.power * strikeMultiplier(state, fighter),
            poison: fighter.skills.indexOf("poison") !== -1 && fighter.hexTimer <= 0,
            owner: fighter
        });
        // Visual only: charged shot on a Power Strike, snap shot while on the move
        if (fighter.lastStrikeTime === state.time) {
            playAnimation(state, fighter, CRIT_ANIMATION[fighter.ai] || "attack");
        } else if (isMoving(fighter)) {
            playAnimation(state, fighter, "quickdraw");
        } else {
            playAnimation(state, fighter, "attack");
        }
        fighter.attackTimer = ATTACK_COOLDOWN;
    }
}

// How far a point is from the nearest wall (walls move in during Shrinking Arena)
function wallDistance(x, y) {
    const width = BL.CONFIG.battle.width;
    const height = BL.CONFIG.battle.height;
    const insetY = arenaInset * 0.6;
    return Math.min(x - arenaInset, width - arenaInset - x, y - (TOP_BAR_HEIGHT + insetY), height - insetY - y);
}

// Where to step when backing away from the boss. Walking straight away gets
// stuck against a wall or in a corner, so try 16 directions and pick the one
// that ends up farthest from the boss, is not blocked, and stays off the walls.
function findRetreatPoint(state, fighter, stepLength) {
    const boss = state.boss;
    let best = null;
    let bestScore = -Infinity;
    for (let i = 0; i < 16; i++) {
        const angle = i / 16 * Math.PI * 2;
        const point = {
            x: fighter.x + Math.cos(angle) * stepLength,
            y: fighter.y + Math.sin(angle) * stepLength
        };
        keepInArena(point, MEMBER_RADIUS);

        const moved = distanceBetween(fighter.x, fighter.y, point.x, point.y);
        let score = distanceBetween(point.x, point.y, boss.x, boss.y) + moved * 0.5;
        const wall = wallDistance(point.x, point.y);
        if (wall < 50) {
            score = score - (50 - wall) * 1.2;
        }
        // Keep going the same way as last time, so it does not wobble
        if (fighter.retreatAngle !== undefined) {
            let difference = Math.abs(angle - fighter.retreatAngle);
            if (difference > Math.PI) {
                difference = Math.PI * 2 - difference;
            }
            if (difference < 0.8) {
                score = score + 10;
            }
        }
        if (score > bestScore) {
            bestScore = score;
            best = point;
            best.angle = angle;
        }
    }
    fighter.retreatAngle = best.angle;
    return best;
}

// Tumble skill: when the boss has a unit pinned near a wall, it rolls out to
// open ground (it may pass right beside the boss). Every 6 seconds at most.
function tryTumble(state, fighter) {
    if (fighter.skills.indexOf("tumble") === -1 || fighter.hexTimer > 0 || fighter.hook || state.time < (fighter.tumbleReadyAt || 0)) {
        return;
    }
    const edgeDistance = distanceToBossEdge(state.boss, fighter.x, fighter.y);
    if (edgeDistance > 70 || wallDistance(fighter.x, fighter.y) > 55) {
        return;     // not cornered
    }
    const spot = findRetreatPoint(state, fighter, 150);
    fighter.tumble = { x: spot.x, y: spot.y, timeLeft: 0.22 };
    fighter.tumbleReadyAt = state.time + 6;
    addCallout(state, fighter, "Tumble!", "#9ee7a8");
    addFeed(state, fighter.name + " tumbled out of the corner", "party");
    sound(state, "command");
}

// Move along an active tumble. Returns true while rolling.
function updateTumble(state, fighter, dt) {
    if (!fighter.tumble) {
        return false;
    }
    const remaining = distanceBetween(fighter.x, fighter.y, fighter.tumble.x, fighter.tumble.y);
    const speed = remaining / Math.max(dt, fighter.tumble.timeLeft);
    moveToward(fighter, fighter.tumble.x, fighter.tumble.y, speed * dt);
    keepInArena(fighter, MEMBER_RADIUS);
    fighter.tumble.timeLeft -= dt;
    if (fighter.tumble.timeLeft <= 0) {
        fighter.tumble = null;
    }
    return true;
}

// Healer: heal the ally with the lowest HP fraction, otherwise stay back
function updateHealer(state, fighter, dt) {
    const boss = state.boss;

    // Find the most hurt ally (by HP fraction), including the healer itself
    let mostHurt = null;
    let lowestFraction = 1;
    for (let i = 0; i < state.fighters.length; i++) {
        const ally = state.fighters[i];
        if (!ally.alive) {
            continue;
        }
        const fraction = ally.hp / ally.maxHp;
        if (fraction < lowestFraction) {
            lowestFraction = fraction;
            mostHurt = ally;
        }
    }

    let allyDistance = 0;
    if (mostHurt) {
        allyDistance = distanceBetween(fighter.x, fighter.y, mostHurt.x, mostHurt.y);
    }

    if (mostHurt && allyDistance > fighter.range * 0.9) {
        // Walk toward the hurt ally until they are in range
        moveToward(fighter, mostHurt.x, mostHurt.y, fighter.moveSpeed * dt);
    } else {
        // Stay behind: keep a safe distance from the boss
        const safeDistance = Math.max(fighter.range * 0.8, 120);
        const edgeDistance = distanceToBossEdge(boss, fighter.x, fighter.y);
        if (edgeDistance < safeDistance) {
            const retreat = findRetreatPoint(state, fighter, 80);
            moveToward(fighter, retreat.x, retreat.y, fighter.moveSpeed * dt);
        } else if (edgeDistance > safeDistance + 40) {
            moveToward(fighter, boss.x, boss.y, fighter.moveSpeed * dt);
        }
    }

    // Revive: once per fight, raise an ally that fell a moment ago
    if (fighter.skills.indexOf("revive") !== -1 && !fighter.reviveUsed && fighter.hexTimer <= 0) {
        for (let i = 0; i < state.fighters.length; i++) {
            const fallen = state.fighters[i];
            if (!fallen.alive && fallen.deathTime >= 0 && state.time - fallen.deathTime > 1.5) {
                fighter.reviveUsed = true;
                fallen.alive = true;
                fallen.stats.died = false;
                fallen.hp = fallen.maxHp * 0.4;
                fallen.animation = { name: "idle", startTime: state.time, endTime: state.time };
                playAnimation(state, fallen, "spawn");       // gets back up (visual only)
                playAnimation(state, fighter, "burst");
                addEffect(state, "heal_land", fallen.x, fallen.y, { follow: fallen, offsetY: 8 });
                addFloatingText(state, fallen.x, fallen.y - 24, "Revived", "#7dff9b");
                state.partySkillEvents.revive += 1;
                addEvent(state, fighter.name + " revived " + fallen.name);
                addCallout(state, fighter, "Revive!", "#7dff9b");
                sound(state, "revive");
                break;
            }
        }
    }

    // A hexed healer cannot heal
    // Nobody needs healing: throw a weak staff bolt at the boss instead,
    // so a party of only healers can still win (slowly)
    const nobodyHurt = !mostHurt || lowestFraction > 0.9;
    const bossDistance = distanceToBossEdge(boss, fighter.x, fighter.y);
    if (nobodyHurt && bossDistance <= fighter.range && fighter.attackTimer <= 0) {
        const dist = Math.max(1, distanceBetween(fighter.x, fighter.y, boss.x, boss.y));
        state.arrows.push({
            x: fighter.x,
            y: fighter.y,
            vx: (boss.x - fighter.x) / dist * ARROW_SPEED,
            vy: (boss.y - fighter.y) / dist * ARROW_SPEED,
            damage: fighter.power * 0.4,
            poison: false,
            owner: fighter
        });
        playAnimation(state, fighter, "attack");
        fighter.attackTimer = HEAL_COOLDOWN;
        return;
    }

    if (mostHurt && allyDistance <= fighter.range && fighter.attackTimer <= 0 && fighter.hexTimer <= 0) {
        healFighter(state, fighter, mostHurt, fighter.power);
        // Visual only: a heal that restores a big share of the ally's health is a burst
        if (fighter.power >= mostHurt.maxHp * 0.3) {
            playAnimation(state, fighter, "burst");
        } else {
            playAnimation(state, fighter, "attack");
        }
        // Staff glow (soft, the sheet already has a sparkle) and the heal landing on the ally
        let staffOffset = 7;
        if (fighter.facingLeft) {
            staffOffset = -7;
        }
        addEffect(state, "healer_cast", fighter.x, fighter.y, {
            follow: fighter,
            offsetX: staffOffset,
            offsetY: -11,
            alpha: MELEE_EFFECT_ALPHA,
            lifetime: 0.5
        });
        addEffect(state, "heal_land", mostHurt.x, mostHurt.y, { follow: mostHurt, offsetY: 8 });
        fighter.attackTimer = HEAL_COOLDOWN;
    }
}

function updateFighters(state, dt) {
    for (let i = 0; i < state.fighters.length; i++) {
        const fighter = state.fighters[i];
        if (!fighter.alive) {
            continue;
        }
        // Remember where it was, so the boss can lead its shots
        fighter.lastX = fighter.x;
        fighter.lastY = fighter.y;

        // Stunned: does nothing at all until it wears off
        if (isStunned(fighter)) {
            fighter.stunTimer = Math.max(0, fighter.stunTimer - dt);
            fighter.stats.timeAlive += dt;
            updateFighterStatus(state, fighter, dt);
            fighter.dodging = false;
            continue;
        }
        // Focus command: attacks come faster
        if (commandActive(state, "focus")) {
            fighter.attackTimer -= dt * BL.CONFIG.commands.focus.attackSpeed;
        } else {
            fighter.attackTimer -= dt;
        }
        fighter.stats.timeAlive += dt;
        updateFighterStatus(state, fighter, dt);

        // Dodging: step out of boss telegraphs once the unit has reacted.
        // While dodging it does not walk anywhere else, but it can still attack.
        // Tumble (skill): roll out of a corner. While rolling it does nothing else.
        tryTumble(state, fighter);
        if (updateTumble(state, fighter, dt)) {
            continue;
        }

        fighter.dodging = dodgeTelegraphs(state, fighter, dt);
        if (fighter.dodging) {
            fighter.moveSpeed = 0;
        } else {
            fighter.wasDodging = false;
        }

        // Fall back command: back away from the boss (attacks still happen in range)
        if (commandActive(state, "fallBack") && !fighter.dodging) {
            const boss = state.boss;
            const bossDistance = distanceBetween(fighter.x, fighter.y, boss.x, boss.y);
            if (bossDistance < 190) {
                const awayX = fighter.x + (fighter.x - boss.x) / Math.max(1, bossDistance) * 60;
                const awayY = fighter.y + (fighter.y - boss.y) / Math.max(1, bossDistance) * 60;
                moveToward(fighter, awayX, awayY, fighter.moveSpeed * 1.2 * dt);
                keepInArena(fighter, MEMBER_RADIUS);
            }
            fighter.moveSpeed = 0;
        }

        if (fighter.ai === "tank" || fighter.ai === "melee") {
            updateMeleeFighter(state, fighter, dt);
        } else if (fighter.ai === "ranged") {
            updateRangedFighter(state, fighter, dt);
        } else if (fighter.ai === "healer") {
            updateHealer(state, fighter, dt);
        }

        // Visual only: everyone faces the boss
        fighter.facingLeft = state.boss.x < fighter.x;
    }
}

// How fast each fighter moved this step (pixels per second)
function updateVelocities(state, dt) {
    for (let i = 0; i < state.fighters.length; i++) {
        const fighter = state.fighters[i];
        if (fighter.lastX === undefined) {
            continue;
        }
        fighter.velocityX = (fighter.x - fighter.lastX) / dt;
        fighter.velocityY = (fighter.y - fighter.lastY) / dt;
    }
}

// Slows, hexes, regeneration and Mending Aura
function updateFighterStatus(state, fighter, dt) {
    fighter.slowTimer = Math.max(0, fighter.slowTimer - dt);
    if (fighter.slowTimer === 0) {
        fighter.slowAmount = 0;
    }
    fighter.hexTimer = Math.max(0, fighter.hexTimer - dt);
    fighter.moveSpeed = fighter.speed * (1 - fighter.slowAmount);

    // Regenerative Tissue
    if (fighter.geneTraits.indexOf("regen") !== -1 && fighter.hp < fighter.maxHp) {
        fighter.hp = Math.min(fighter.maxHp, fighter.hp + fighter.maxHp * 0.035 * dt * healingMultiplier(state));
    }

    // Mending Aura: slowly heal allies nearby (not while hexed or stunned)
    if (fighter.skills.indexOf("aura") !== -1 && fighter.hexTimer <= 0 && !isStunned(fighter)) {
        for (let i = 0; i < state.fighters.length; i++) {
            const ally = state.fighters[i];
            if (ally.alive && ally.hp < ally.maxHp && distanceBetween(fighter.x, fighter.y, ally.x, ally.y) < 120) {
                const heal = Math.min(fighter.power * 0.25 * dt * healingMultiplier(state), ally.maxHp - ally.hp);
                ally.hp += heal;
                fighter.stats.healingDone += heal;
                state.partySkillEvents.aura += heal;
            }
        }
    }
}

// Step out of any boss telegraph the unit is standing in, but only after its
// reaction delay (Dodge trait, Sidestep, Swift Reflexes). Returns true while dodging.
function dodgeTelegraphs(state, fighter, dt) {
    let pushX = 0;
    let pushY = 0;
    let dodgedSkill = null;
    for (let i = 0; i < state.telegraphs.length; i++) {
        const telegraph = state.telegraphs[i];
        const age = telegraph.total - telegraph.timer;
        if (age < fighter.reactionDelay && !commandActive(state, "fallBack")) {
            continue;
        }
        const point = BL.BossKit.nearestPoint(telegraph, fighter.x, fighter.y);
        const dist = distanceBetween(point.x, point.y, fighter.x, fighter.y);
        if (BL.BossKit.isInside(telegraph, fighter.x, fighter.y, MEMBER_RADIUS + 8)) {
            dodgedSkill = telegraph.skill;
            if (dist < 0.5) {
                // Standing right on the centre line: pick a side
                pushX += 1;
                pushY += 0.3;
            } else {
                pushX += (fighter.x - point.x) / dist;
                pushY += (fighter.y - point.y) / dist;
            }
        }
    }
    if (pushX === 0 && pushY === 0) {
        return false;
    }
    const length = Math.sqrt(pushX * pushX + pushY * pushY);
    fighter.x += pushX / length * fighter.moveSpeed * 1.3 * dt;
    fighter.y += pushY / length * fighter.moveSpeed * 1.3 * dt;
    keepInArena(fighter, MEMBER_RADIUS);
    if (!fighter.wasDodging) {
        fighter.stats.dodges += 1;
        let skillName = "an attack";
        if (dodgedSkill === "shockwave") {
            skillName = "an Area attack";
        } else if (dodgedSkill && BL.CONFIG.bossSkills[dodgedSkill]) {
            skillName = BL.CONFIG.bossSkills[dodgedSkill].label;
        }
        addFeed(state, fighter.name + " dodged " + skillName, "party", "dodge" + fighter.id, 4);
    }
    fighter.wasDodging = true;
    return true;
}

// Push party members apart so they don't stand on top of each other,
// and push them out of the boss square
function separateFighters(state) {
    const minDistance = MEMBER_RADIUS * 2 + 4;
    for (let i = 0; i < state.fighters.length; i++) {
        const a = state.fighters[i];
        if (!a.alive) {
            continue;
        }
        for (let j = i + 1; j < state.fighters.length; j++) {
            const b = state.fighters[j];
            if (!b.alive) {
                continue;
            }
            let dist = distanceBetween(a.x, a.y, b.x, b.y);
            if (dist < minDistance) {
                if (dist < 0.001) {
                    // Exactly on top of each other: pick any direction
                    b.x += 1;
                    dist = 1;
                }
                const push = (minDistance - dist) / 2;
                const nx = (b.x - a.x) / dist;
                const ny = (b.y - a.y) / dist;
                a.x -= nx * push;
                a.y -= ny * push;
                b.x += nx * push;
                b.y += ny * push;
            }
        }
    }

    const boss = state.boss;
    const half = boss.size / 2;
    for (let i = 0; i < state.fighters.length; i++) {
        const fighter = state.fighters[i];
        if (!fighter.alive) {
            continue;
        }
        const edgeDistance = distanceToBossEdge(boss, fighter.x, fighter.y);
        if (edgeDistance < MEMBER_RADIUS) {
            // Push straight away from the boss centre
            const dist = Math.max(distanceBetween(fighter.x, fighter.y, boss.x, boss.y), 0.001);
            const wanted = half + MEMBER_RADIUS;
            if (dist < wanted) {
                fighter.x = boss.x + (fighter.x - boss.x) / dist * wanted;
                fighter.y = boss.y + (fighter.y - boss.y) / dist * wanted;
            }
        }
        keepInArena(fighter, MEMBER_RADIUS);
    }
}

// ---------------------------------------------------------------------------
// Boss AI (driven by the active pattern's genes)
// ---------------------------------------------------------------------------

function countAliveFighters(state) {
    let count = 0;
    for (let i = 0; i < state.fighters.length; i++) {
        if (state.fighters[i].alive) {
            count++;
        }
    }
    return count;
}

// Score every alive member with the pattern's target weights and pick the best.
// Each feature is scaled to 0..1 so the gene weights are comparable.
function chooseBossTarget(state, genes) {
    const boss = state.boss;
    const aliveCount = countAliveFighters(state);

    // Finisher: from finisherLevel on, the boss sometimes goes for a wounded unit
    // (chance grows with its targetLowHp gene). The most useful wounded unit is picked.
    if (state.level >= BL.CONFIG.boss.finisherLevel) {
        const wounded = [];
        for (let i = 0; i < state.fighters.length; i++) {
            const fighter = state.fighters[i];
            if (fighter.alive && fighter.hp < fighter.maxHp * huntThreshold(state, genes)) {
                wounded.push(fighter);
            }
        }
        let finishChance = 0.2 + 0.4 * genes.targetLowHp;
        if (boss.phases.duel) {
            finishChance += 0.15;
        }
        if (wounded.length > 0 && Math.random() < finishChance) {
            let best = wounded[0];
            let bestValue = -1;
            for (let i = 0; i < wounded.length; i++) {
                const fighter = wounded[i];
                const usefulness = fighter.stats.damageDealt + fighter.stats.healingDone + 1;
                const value = usefulness * (1.3 - fighter.hp / fighter.maxHp);
                if (value > bestValue) {
                    bestValue = value;
                    best = fighter;
                }
            }
            if (!boss.finisherTarget) {
                addEvent(state, "The boss went for the kill on " + best.name + " (" + BL.CONFIG.roles[best.role].label + ") once it dropped below " + Math.round(huntThreshold(state, genes) * 100) + "% health");
            }
            boss.finisherTarget = best;
            return best;
        }
    }
    const arenaDiagonal = distanceBetween(0, 0, BL.CONFIG.battle.width, BL.CONFIG.battle.height);

    // Highest damage dealt so far, used to scale "targetHighDamage"
    let maxDamage = 0;
    for (let i = 0; i < state.fighters.length; i++) {
        if (state.fighters[i].alive) {
            maxDamage = Math.max(maxDamage, state.fighters[i].stats.damageDealt);
        }
    }

    let bestFighter = null;
    let bestScore = -Infinity;
    for (let i = 0; i < state.fighters.length; i++) {
        const fighter = state.fighters[i];
        if (!fighter.alive) {
            continue;
        }

        const lowHpScore = 1 - fighter.hp / fighter.maxHp;

        let highDamageScore = 0;
        if (maxDamage > 0) {
            highDamageScore = fighter.stats.damageDealt / maxDamage;
        }

        let healerScore = 0;
        if (fighter.ai === "healer") {
            healerScore = 1;
        }

        let alliesNearby = 0;
        for (let j = 0; j < state.fighters.length; j++) {
            const other = state.fighters[j];
            if (other !== fighter && other.alive) {
                if (distanceBetween(fighter.x, fighter.y, other.x, other.y) < CLUSTER_RADIUS) {
                    alliesNearby++;
                }
            }
        }
        let clusteredScore = 0;
        if (aliveCount > 1) {
            clusteredScore = alliesNearby / (aliveCount - 1);
        }

        const dist = distanceBetween(boss.x, boss.y, fighter.x, fighter.y);
        const nearestScore = 1 - dist / arenaDiagonal;

        let score = 0;
        score += genes.targetLowHp * lowHpScore;
        score += genes.targetHighDamage * highDamageScore;
        score += genes.targetHealer * healerScore;
        score += genes.targetClustered * clusteredScore;
        score += genes.targetNearest * nearestScore;
        if (fighter.ai === "tank") {
            score += TANK_TAUNT_BONUS;
        }
        // Mid-fight tactic changes lower or raise interest in whole roles
        score = score * (boss.roleBias[fighter.role] || 1);
        // A target it just gave up on is less interesting for a few seconds
        if (fighter === boss.gaveUpOn && state.time < boss.gaveUpUntil) {
            score = score * 0.3;
        }
        // Taunt skill pulls the boss's attention
        if (fighter.skills.indexOf("taunt") !== -1 && fighter.hexTimer <= 0) {
            score = score * 2.5;
        }
        score += Math.random() * 0.01;   // tiny tie-breaker

        if (score > bestScore) {
            bestScore = score;
            bestFighter = fighter;
        }
    }
    return bestFighter;
}

// Aggression blends between "stay at preferredDistance" and "chase the target"
function moveBoss(state, genes, dt) {
    const boss = state.boss;
    const target = boss.target;
    if (!target || boss.action) {
        return;      // a skill (charge, retreat, wind-up) is moving the boss instead
    }

    const dist = Math.max(distanceBetween(target.x, target.y, boss.x, boss.y), 0.001);

    // Point at preferredDistance from the target, on the boss's side
    const keepAwayX = target.x + (boss.x - target.x) / dist * genes.preferredDistance;
    const keepAwayY = target.y + (boss.y - target.y) / dist * genes.preferredDistance;

    // Blend: aggression 0 = keep distance, aggression 1 = chase
    const wantedX = keepAwayX + (target.x - keepAwayX) * genes.aggression;
    const wantedY = keepAwayY + (target.y - keepAwayY) * genes.aggression;

    if (distanceBetween(boss.x, boss.y, wantedX, wantedY) > 2) {
        moveToward(boss, wantedX, wantedY, genes.moveSpeed * dt);
    }
    keepInArena(boss, boss.size / 2);
}

function fireBossProjectile(state, genes) {
    const boss = state.boss;
    const target = boss.target;
    if (!target || !target.alive) {
        return;
    }
    // Lead the target: aim where it will be when the shot arrives
    let aimX = target.x;
    let aimY = target.y;
    if (genes.leadShots !== undefined && target.lastX !== undefined) {
        const travelTime = distanceBetween(boss.x, boss.y, target.x, target.y) / genes.projectileSpeed;
        aimX = target.x + target.velocityX * travelTime * genes.leadShots;
        aimY = target.y + target.velocityY * travelTime * genes.leadShots;
    }
    const baseAngle = Math.atan2(aimY - boss.y, aimX - boss.x);
    const angle = baseAngle + BL.rand(-genes.aimSpread, genes.aimSpread);
    state.bossProjectiles.push({
        x: boss.x,
        y: boss.y,
        vx: Math.cos(angle) * genes.projectileSpeed,
        vy: Math.sin(angle) * genes.projectileSpeed,
        damage: boss.projectileDamage
    });
}

function updateBossAttacks(state, genes, dt) {
    const boss = state.boss;

    // Shots left over from the current burst
    if (boss.shotsLeft > 0) {
        boss.shotTimer -= dt;
        if (boss.shotTimer <= 0) {
            fireBossProjectile(state, genes);
            boss.shotsLeft--;
            boss.shotTimer = BURST_SHOT_DELAY;
        }
    }

    boss.attackTimer += dt;
    const attackInterval = BL.BossKit.tempo(state) / genes.attackRate;
    if (boss.attackTimer >= attackInterval && boss.target) {
        boss.attackTimer = 0;
        boss.attackCount++;

        // Start a burst of projectiles (burstCount can be a decimal gene)
        boss.shotsLeft = Math.max(1, Math.round(genes.burstCount));
        boss.shotTimer = 0;
        playAnimation(state, boss, "attack");

        // Every 3rd attack is also a shockwave, if this pattern has big enough aoe
        if (genes.aoeSize > AOE_MIN_SIZE && boss.attackCount % 3 === 0) {
            playAnimation(state, boss, "areaWindup");
            addFeed(state, "Boss used an Area attack on " + boss.target.name, "boss");
            state.telegraphs.push({
                shape: "circle",
                x: boss.target.x,
                y: boss.target.y,
                radius: genes.aoeSize,
                timer: AOE_TELEGRAPH_TIME,
                total: AOE_TELEGRAPH_TIME,
                damage: boss.projectileDamage * AOE_DAMAGE_MULTIPLIER,
                skill: "shockwave",
                spell: true
            });
        }
    }
}

// Touching the boss hurts
function updateContactDamage(state, dt) {
    const boss = state.boss;
    for (let i = 0; i < state.fighters.length; i++) {
        const fighter = state.fighters[i];
        if (!fighter.alive) {
            continue;
        }
        fighter.contactTimer -= dt;
        const touching = distanceToBossEdge(boss, fighter.x, fighter.y) <= MEMBER_RADIUS + 1;
        if (touching && fighter.contactTimer <= 0) {
            const contactPoint = closestPointOnBoss(boss, fighter.x, fighter.y);
            addEffect(state, "hit_spark", (contactPoint.x + fighter.x) / 2, (contactPoint.y + fighter.y) / 2);
            damageFighter(state, fighter, boss.contactDamage);
            fighter.contactTimer = CONTACT_INTERVAL;
        }
    }
}

function updateBoss(state, dt) {
    const boss = state.boss;
    if (state.patterns.length === 0) {
        return;
    }

    // Which pattern is in control? They take turns of patternDuration seconds.
    const turnNumber = Math.floor(state.time / BL.CONFIG.boss.patternDuration);
    const newIndex = turnNumber % state.patterns.length;
    if (newIndex !== boss.patternIndex) {
        boss.patternIndex = newIndex;
        boss.traits = (state.patterns[newIndex].traits || []).slice();
        boss.retargetTimer = 0;      // new pattern picks its own target right away
        boss.shotsLeft = 0;
        addEffect(state, "boss_pattern_switch", boss.x, boss.y, { follow: boss });
        playAnimation(state, boss, "transform");
        if (boss.traits.length > 0) {
            const traitNames = [];
            for (let i = 0; i < boss.traits.length; i++) {
                traitNames.push(BL.CONFIG.bossTraits[boss.traits[i]].label);
            }
            addFeed(state, "Pattern " + (newIndex + 1) + " took control: " + traitNames.join(", "), "boss");
        }
    }

    const pattern = state.patterns[boss.patternIndex];
    const genes = pattern.genes;
    pattern.timeInControl += dt;
    state.patternResults[boss.patternIndex].time += dt;

    // Pick a target now and then (or right away if the old one died).
    // The persistence gene makes it stick with a target for longer.
    boss.retargetTimer -= dt;
    let retargetNow = boss.retargetTimer <= 0 || !boss.target || !boss.target.alive;

    // Smarter target shifts (checked twice a second):
    boss.shiftCheckTimer -= dt;
    if (boss.target && boss.target.alive && boss.shiftCheckTimer <= 0) {
        boss.shiftCheckTimer = 0.5;
        const target = boss.target;
        const hpNow = target.hp / target.maxHp;

        // 1. Opportunity: someone else just got low enough to hunt. A boss with a
        //    high targetLowHp gene jumps on them without waiting for its lock to end.
        if (state.level >= BL.CONFIG.boss.finisherLevel) {
            for (let i = 0; i < state.fighters.length; i++) {
                const fighter = state.fighters[i];
                if (fighter.alive && fighter !== target && fighter.hp < fighter.maxHp * huntThreshold(state, genes) &&
                    hpNow > fighter.hp / fighter.maxHp + 0.2 && Math.random() < 0.15 * genes.targetLowHp) {
                    retargetNow = true;
                    break;
                }
            }
        }

        // 2. Frustration: after 4 s on the same target with no progress (healed or
        //    too tanky), the boss gives up on it and looks for someone else.
        //    Taunt still holds it: that is the Tank's job.
        const lockedFor = state.time - boss.targetSince;
        const taunting = target.skills.indexOf("taunt") !== -1 && target.hexTimer <= 0;
        if (!taunting && lockedFor > 4 && hpNow >= boss.targetStartHp - 0.05 && countAliveFighters(state) > 1) {
            boss.gaveUpOn = target;
            boss.gaveUpUntil = state.time + 5;
            boss.giveUps = (boss.giveUps || 0) + 1;
            addFeed(state, "The boss gave up on " + target.name + ": it was not making progress", "boss", "giveup" + target.id, 6);
            if (boss.giveUps === 1) {
                addEvent(state, "The boss gave up on " + target.name + " (" + BL.CONFIG.roles[target.role].label + ") after making no progress and switched targets");
            }
            retargetNow = true;
        }
    }

    if (retargetNow) {
        const oldTarget = boss.target;
        boss.target = chooseBossTarget(state, genes);
        if (boss.target !== oldTarget && boss.target) {
            boss.targetSince = state.time;
            boss.targetStartHp = boss.target.hp / boss.target.maxHp;
        }
        if (boss.target && boss.target.skills.indexOf("taunt") !== -1 && boss.target.hexTimer <= 0) {
            addFeed(state, boss.target.name + " taunted the boss", "party", "taunt" + boss.target.id, 8);
        }
        let lockTime = BOSS_RETARGET_TIME;
        if (genes.persistence !== undefined) {
            lockTime = lockTime + 2.5 * genes.persistence;
        }
        boss.retargetTimer = lockTime;
    }

    if (boss.target) {
        boss.target.stats.aggroTime += dt;
        boss.facingLeft = boss.target.x < boss.x;     // visual only
    }

    // Stagger meter drains over time
    boss.staggerMeter = Math.max(0, boss.staggerMeter - boss.maxHp * BL.CONFIG.boss.staggerDecay * dt);

    // While staggered the boss does nothing but its passive effects (poison, phases)
    if (isStaggered(state)) {
        BL.BossKit.update(state, genes, dt, true);
        return;
    }

    moveBoss(state, genes, dt);
    // Projectiles pause while the boss is busy with a skill
    if (!boss.action && !state.treasure) {
        updateBossAttacks(state, genes, dt);
    }
    // Ported systems: phases, skills (Sweep replaces contact damage), seekers,
    // poison and the mid-fight tactic check all live in bossKit.js
    BL.BossKit.update(state, genes, dt);
}

// ---------------------------------------------------------------------------
// Projectiles, shockwaves and effects
// ---------------------------------------------------------------------------

function isOutsideArena(x, y) {
    return x < -20 || y < -20 || x > BL.CONFIG.battle.width + 20 || y > BL.CONFIG.battle.height + 20;
}

function updateArrows(state, dt) {
    const boss = state.boss;
    const stillFlying = [];
    for (let i = 0; i < state.arrows.length; i++) {
        const arrow = state.arrows[i];
        arrow.x += arrow.vx * dt;
        arrow.y += arrow.vy * dt;

        if (distanceToBossEdge(boss, arrow.x, arrow.y) <= 0) {
            addEffect(state, "arrow_hit", arrow.x, arrow.y);
            damageBoss(state, arrow.owner, arrow.damage);
            // Poison Tip: add a stack (up to 6), each lasts 6 seconds
            if (arrow.poison) {
                const poison = state.boss.poison;
                if (poison.length >= 6) {
                    poison.shift();
                }
                poison.push({ owner: arrow.owner, until: state.time + 6 });
                addFeed(state, arrow.owner.name + "'s Poison Tip: " + poison.length + " stack" + (poison.length > 1 ? "s" : "") + " on the boss", "party", "poison", 5);
            }
        } else if (!isOutsideArena(arrow.x, arrow.y)) {
            stillFlying.push(arrow);
        }
    }
    state.arrows = stillFlying;
}

function updateBossProjectiles(state, dt) {
    const stillFlying = [];
    const hitDistance = MEMBER_RADIUS + BOSS_PROJECTILE_RADIUS;
    for (let i = 0; i < state.bossProjectiles.length; i++) {
        const shot = state.bossProjectiles[i];
        shot.x += shot.vx * dt;
        shot.y += shot.vy * dt;

        // Hits the first party member it touches (not only the target)
        let hit = false;
        for (let j = 0; j < state.fighters.length; j++) {
            const fighter = state.fighters[j];
            if (fighter.alive && distanceBetween(shot.x, shot.y, fighter.x, fighter.y) < hitDistance) {
                addEffect(state, "boss_bolt_hit", shot.x, shot.y);
                damageFighter(state, fighter, shot.damage);
                hit = true;
                break;
            }
        }

        if (!hit && !isOutsideArena(shot.x, shot.y)) {
            stillFlying.push(shot);
        }
    }
    state.bossProjectiles = stillFlying;
}

function updateShockwaves(state, dt) {
    // Every telegraph (circle, line or arc) is resolved by bossKit.js
    BL.BossKit.updateTelegraphs(state, dt);

    // Ring visuals expand and fade over 0.3 seconds
    const activeRings = [];
    for (let i = 0; i < state.rings.length; i++) {
        state.rings[i].age += dt;
        if (state.rings[i].age < 0.3) {
            activeRings.push(state.rings[i]);
        }
    }
    state.rings = activeRings;
}

function updateFloatingTexts(state, dt) {
    const visible = [];
    for (let i = 0; i < state.floatingTexts.length; i++) {
        const text = state.floatingTexts[i];
        text.timer -= dt;
        text.y -= 30 * dt;
        if (text.timer > 0) {
            visible.push(text);
        }
    }
    state.floatingTexts = visible;
}

function samplePositions(state, dt) {
    state.sampleTimer -= dt;
    if (state.sampleTimer > 0) {
        return;
    }
    state.sampleTimer = SAMPLE_INTERVAL;

    const sample = [];
    for (let i = 0; i < state.fighters.length; i++) {
        const fighter = state.fighters[i];
        if (fighter.alive) {
            sample.push({ id: fighter.id, x: fighter.x, y: fighter.y, role: fighter.role, range: fighter.range });
        }
    }
    state.positionsSamples.push(sample);
}

// ---------------------------------------------------------------------------
// One simulation step (no drawing here, so it can run headless)
// ---------------------------------------------------------------------------

function stepBattle(state, dt) {
    if (state.finished) {
        return;
    }

    // Apex rules
    if (state.apex === "shrink") {
        arenaInset = Math.min(110, Math.max(0, (state.time - 10) * 1.6));
        for (let i = 0; i < state.fighters.length; i++) {
            keepInArena(state.fighters[i], MEMBER_RADIUS);
        }
        keepInArena(state.boss, state.boss.size / 2);
    } else {
        arenaInset = 0;
    }
    const frenzyNow = frenzyActive(state);
    if (frenzyNow && !state.frenzyOn) {
        addFeed(state, "The Apex boss went into a Frenzy: faster, but it takes more damage", "phase");
        addCallout(state, state.boss, "FRENZY!", "#ff5a5a");
        sound(state, "phase");
        addShake(state, 4);
    }
    state.frenzyOn = frenzyNow;

    samplePositions(state, dt);
    updateFighters(state, dt);
    separateFighters(state);
    updateVelocities(state, dt);
    updateBoss(state, dt);
    updateArrows(state, dt);
    updateBossProjectiles(state, dt);
    updateShockwaves(state, dt);
    updateFloatingTexts(state, dt);
    updateEffects(state);

    state.time += dt;

    // Check if the fight is over
    if (state.boss.hp <= 0) {
        state.finished = true;
        state.won = true;
        addShake(state, 10);
    } else if (countAliveFighters(state) === 0) {
        state.finished = true;
        state.won = false;
    } else if (state.timeLimit > 0 && state.time >= state.timeLimit) {
        state.finished = true;
        state.won = false;      // the treasure got away
    } else if (state.time >= BL.CONFIG.battle.safetyLimit) {
        state.finished = true;
        state.won = false;      // safety net only, Fury should end every fight long before this
    }
}

// Build the result object described in CONTRACT.md
function buildResult(state) {
    const members = {};
    const stats = {};
    for (let i = 0; i < state.fighters.length; i++) {
        const fighter = state.fighters[i];
        members[fighter.id] = {
            name: fighter.name,
            role: fighter.role,
            range: fighter.range,
            maxHp: fighter.maxHp,
            hpLeft: fighter.hp
        };
        stats[fighter.id] = {
            damageDealt: fighter.stats.damageDealt,
            damageTaken: fighter.stats.damageTaken,
            healingDone: fighter.stats.healingDone,
            timeAlive: fighter.stats.timeAlive,
            aggroTime: fighter.stats.aggroTime,
            died: fighter.stats.died,
            deathTime: fighter.deathTime,
            dodges: fighter.stats.dodges
        };
    }

    return {
        won: state.won,
        level: state.level,
        duration: state.time,
        members: members,
        stats: stats,
        positionsSamples: state.positionsSamples,
        patternResults: state.patternResults,
        bossName: state.boss.name,
        treasure: state.treasure,
        bossHpLeft: state.boss.hp,
        bossMaxHp: state.boss.maxHp,
        skillStats: state.skillStats,
        traitEffects: state.traitEffects,
        partySkillEvents: state.partySkillEvents,
        staggers: state.staggerCount || 0,
        hooks: state.hookCount || 0,
        stuns: state.stunCount || 0,
        combos: state.comboCount || 0,
        events: state.events,
        focusReport: BL.BossKit.focusReport(state)
    };
}

// Mark the dead creatures and make the result
function finishBattle(state) {
    for (let i = 0; i < state.fighters.length; i++) {
        const fighter = state.fighters[i];
        if (!fighter.alive) {
            fighter.creature.alive = false;
        }
    }
    return buildResult(state);
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

function drawHpBar(ctx, x, y, width, fraction) {
    ctx.fillStyle = "#3a3a46";
    ctx.fillRect(x, y, width, 4);
    if (fraction > 0.5) {
        ctx.fillStyle = "#5ee36a";
    } else if (fraction > 0.25) {
        ctx.fillStyle = "#f2c744";
    } else {
        ctx.fillStyle = "#ff5a5a";
    }
    ctx.fillRect(x, y, width * fraction, 4);
}

// ---- Sprite helpers (drawing only). If BL.Assets or an image is missing,
// ---- these return false and the old simple shapes are drawn instead.

function hasAsset(name) {
    return Boolean(BL.Assets && BL.Assets.get(name));
}

// Each boss type has its own sheet; the treasure floor has the Hoarder.
// Falls back to the original "boss" sheet if the art is missing.
function bossSheetFor(level, options) {
    let sheet = BL.Boss.bossSheet(level);
    if (options && options.treasure) {
        sheet = "boss_hoarder";
    }
    if (!hasAsset(sheet)) {
        sheet = "boss";
    }
    return sheet;
}

// Frame of an effect or arena layer after "elapsed" seconds (0 if no assets)
function effectFrameAt(name, elapsed) {
    if (!BL.Assets) {
        return 0;
    }
    return BL.Assets.effectFrame(name, elapsed);
}

function drawAsset(ctx, name, frameIndex, x, y, options) {
    if (!BL.Assets) {
        return false;
    }
    return BL.Assets.drawFrame(ctx, name, frameIndex, x, y, options);
}

// Which sheet frame a fighter or the boss shows right now.
// One-shot animations (attack, hurt) fall back to idle when they finish;
// death stays on its last frame.
function currentSheetFrame(state, unit) {
    let animationName = unit.animation.name;
    let elapsed = state.time - unit.animation.startTime;
    if (animationName !== "death" && state.time >= unit.animation.endTime) {
        animationName = baseAnimation(state, unit);
        elapsed = state.time;
    }
    return BL.Assets.sheetFrame(unit.sheet, animationName, elapsed);
}

// Did this unit move during the last step? (lastX/lastY are set before it moves)
function isMoving(unit) {
    if (unit.lastX === undefined) {
        return false;
    }
    return Math.abs(unit.x - unit.lastX) + Math.abs(unit.y - unit.lastY) > 0.15;
}

// The looping animation a unit shows when nothing else is playing:
//   boss: idle, or a hunched enraged idle once it is low or enraged
//   party: walking forward, stepping back (facing the boss), channelling (Healer
//   with a hurt ally nearby), or idle. Visual only.
function baseAnimation(state, unit) {
    let name = "idle";
    if (unit === state.boss) {
        const enraged = unit.phases && unit.phases.enraged;
        if (enraged || unit.hp < unit.maxHp * 0.33) {
            name = "idleEnraged";
        }
    } else if (isMoving(unit)) {
        // Moving the way it faces = walking forward, otherwise backing away
        const movingLeft = unit.x < unit.lastX;
        name = movingLeft === Boolean(unit.facingLeft) ? "move" : "return";
    } else if (unit.ai === "healer") {
        for (let i = 0; i < state.fighters.length; i++) {
            const ally = state.fighters[i];
            if (ally.alive && ally.hp < ally.maxHp * 0.7) {
                name = "channel";
                break;
            }
        }
    }
    if (!sheetHasAnimation(unit.sheet, name)) {
        name = "idle";
    }
    return name;
}

// Arena layers that go under the units: floor, crystals, torches.
// "clock" is real time in seconds, so the room keeps flickering at any speed.
function drawArenaBack(ctx, clock) {
    const width = BL.CONFIG.battle.width;
    const height = BL.CONFIG.battle.height;
    const topLeft = { x: 0, y: 0 };

    if (!drawAsset(ctx, "background", 0, 0, 0, { anchor: topLeft })) {
        ctx.fillStyle = "#14141b";
        ctx.fillRect(0, 0, width, height);
    }

    const layerNames = ["crystal_glow", "torch_flame"];
    for (let i = 0; i < layerNames.length; i++) {
        if (!hasAsset(layerNames[i])) {
            continue;
        }
        const layer = BL.Assets.get(layerNames[i]);
        if (!layer.info.positions) {
            continue;
        }
        const positions = layer.info.positions;
        for (let j = 0; j < positions.length; j++) {
            // Small time offset per copy so they don't all flicker in step
            const frame = effectFrameAt(layerNames[i], clock + j * 0.37);
            drawAsset(ctx, layerNames[i], frame, positions[j].x, positions[j].y, { anchor: topLeft });
        }
    }
}

// One party member: sprite (or the old circle if the sheet is missing)
function drawFighterBody(ctx, state, fighter) {
    let alpha = 1;
    if (!fighter.alive && state.time >= fighter.animation.endTime) {
        alpha = DEAD_ALPHA;
    }
    // Party sheets face right, so flip when facing left
    const drawn = hasAsset(fighter.sheet) && drawAsset(ctx, fighter.sheet, currentSheetFrame(state, fighter),
        fighter.x, fighter.y, { flipX: fighter.facingLeft, alpha: alpha });
    if (drawn) {
        return;
    }
    ctx.beginPath();
    ctx.arc(fighter.x, fighter.y, MEMBER_RADIUS, 0, Math.PI * 2);
    if (fighter.alive) {
        ctx.fillStyle = fighter.color;
    } else {
        ctx.fillStyle = "#3a3a46";
    }
    ctx.fill();
}

// The boss: sprite (or the old square if the sheet is missing)
function drawBossBody(ctx, state, boss) {
    // The boss sheet faces left, so flip when facing right
    const drawn = hasAsset(boss.sheet) && drawAsset(ctx, boss.sheet, currentSheetFrame(state, boss),
        boss.x, boss.y, { flipX: !boss.facingLeft });
    if (drawn) {
        return;
    }
    const half = boss.size / 2;
    ctx.fillStyle = "#b23a48";
    ctx.fillRect(boss.x - half, boss.y - half, boss.size, boss.size);
    ctx.strokeStyle = "#ff8fa0";
    ctx.lineWidth = 2;
    ctx.strokeRect(boss.x - half, boss.y - half, boss.size, boss.size);
}

function drawBattle(ctx, state) {
    const width = BL.CONFIG.battle.width;
    const height = BL.CONFIG.battle.height;
    const boss = state.boss;
    const clock = performance.now() / 1000;

    ctx.imageSmoothingEnabled = false;      // crisp pixel art

    // Screen shake: nudge everything except the top bar, then let it settle
    ctx.save();
    if (state.shake > 0.2) {
        ctx.translate(BL.rand(-state.shake, state.shake), BL.rand(-state.shake, state.shake));
        state.shake = state.shake * 0.85;
    } else {
        state.shake = 0;
    }

    // Arena: floor, crystals, torches
    drawArenaBack(ctx, clock);

    // Shockwave warnings: the warning sprite (scaled to the aoe size), or a
    // faint circle that gets stronger as it is about to hit
    for (let i = 0; i < state.telegraphs.length; i++) {
        const telegraph = state.telegraphs[i];
        if (telegraph.shape && telegraph.shape !== "circle") {
            continue;       // lines and arcs are drawn by bossKit.js below
        }
        const progress = 1 - telegraph.timer / (telegraph.total || AOE_TELEGRAPH_TIME);
        const telegraphFrame = Math.floor(progress * 6);
        const drawn = drawAsset(ctx, "shockwave_telegraph", telegraphFrame, telegraph.x, telegraph.y,
            { scale: telegraph.radius / SHOCKWAVE_ART_RADIUS });
        if (drawn) {
            continue;
        }
        ctx.beginPath();
        ctx.arc(telegraph.x, telegraph.y, telegraph.radius, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255, 70, 70, " + (0.05 + 0.15 * progress) + ")";
        ctx.fill();
        ctx.strokeStyle = "rgba(255, 70, 70, " + (0.3 + 0.5 * progress) + ")";
        ctx.lineWidth = 1;
        ctx.stroke();
    }

    BL.BossKit.drawTelegraphs(ctx, state);

    // Shockwave rings: expand out and fade (only when the blast sprite is missing)
    if (!hasAsset("shockwave_blast")) {
        for (let i = 0; i < state.rings.length; i++) {
            const ring = state.rings[i];
            const progress = ring.age / 0.3;
            ctx.beginPath();
            ctx.arc(ring.x, ring.y, ring.radius * (0.5 + 0.5 * progress), 0, Math.PI * 2);
            ctx.strokeStyle = "rgba(255, 140, 90, " + (1 - progress) + ")";
            ctx.lineWidth = 4;
            ctx.stroke();
        }
    }

    // Line from boss to its current target
    if (boss.target && boss.target.alive) {
        ctx.beginPath();
        ctx.moveTo(boss.x, boss.y);
        ctx.lineTo(boss.target.x, boss.target.y);
        ctx.strokeStyle = "rgba(255, 90, 90, 0.15)";
        ctx.lineWidth = 1;
        ctx.stroke();
    }

    // Bodies: fallen party members first (they lie on the floor), then everyone
    // else from top to bottom so lower units overlap the ones behind them
    const bodies = [];
    for (let i = 0; i < state.fighters.length; i++) {
        bodies.push(state.fighters[i]);
    }
    bodies.push(boss);
    bodies.sort(function (a, b) {
        const aDead = (a !== boss && !a.alive);
        const bDead = (b !== boss && !b.alive);
        if (aDead && !bDead) {
            return -1;
        }
        if (bDead && !aDead) {
            return 1;
        }
        return a.y - b.y;
    });
    for (let i = 0; i < bodies.length; i++) {
        if (bodies[i] === boss) {
            drawBossBody(ctx, state, boss);
        } else {
            drawFighterBody(ctx, state, bodies[i]);
        }
    }

    // Effects (sparks, slashes, auras, heals, ...)
    for (let i = 0; i < state.effects.length; i++) {
        const effect = state.effects[i];
        if (state.time < effect.startTime) {
            continue;       // delayed effect, not started yet
        }
        let x = effect.x;
        let y = effect.y;
        if (effect.follow) {
            x = effect.follow.x;
            y = effect.follow.y;
        }
        x += effect.offsetX;
        y += effect.offsetY;
        const frame = effectFrameAt(effect.name, state.time - effect.startTime);
        drawAsset(ctx, effect.name, frame, x, y, {
            scale: effect.scale,
            alpha: effect.alpha,
            flipX: effect.flipX,
            rotation: effect.rotation
        });
    }

    // Arrows from the party, pointing the way they fly
    ctx.fillStyle = "#c8ffd8";
    for (let i = 0; i < state.arrows.length; i++) {
        const arrow = state.arrows[i];
        const arrowFrame = effectFrameAt("archer_arrow", state.time);
        const drawn = drawAsset(ctx, "archer_arrow", arrowFrame, arrow.x, arrow.y,
            { rotation: Math.atan2(arrow.vy, arrow.vx) });
        if (!drawn) {
            ctx.fillRect(arrow.x - 2, arrow.y - 2, 4, 4);
        }
    }

    // Boss projectiles
    ctx.fillStyle = "#ff6b6b";
    for (let i = 0; i < state.bossProjectiles.length; i++) {
        const shot = state.bossProjectiles[i];
        const boltFrame = effectFrameAt("boss_bolt", state.time + i * 0.1);
        if (!drawAsset(ctx, "boss_bolt", boltFrame, shot.x, shot.y)) {
            ctx.beginPath();
            ctx.arc(shot.x, shot.y, BOSS_PROJECTILE_RADIUS, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    // HP bars and names on top of the sprites and effects so they stay readable
    const bossHalf = boss.size / 2;
    drawHpBar(ctx, boss.x - bossHalf, boss.y - bossHalf - 16, boss.size, boss.hp / boss.maxHp);

    ctx.textAlign = "center";
    ctx.font = "11px sans-serif";
    for (let i = 0; i < state.fighters.length; i++) {
        const fighter = state.fighters[i];
        if (fighter.alive) {
            drawHpBar(ctx, fighter.x - 16, fighter.y - MEMBER_RADIUS - 8, 32, fighter.hp / fighter.maxHp);
        }
        ctx.fillStyle = "#d8d8e0";
        ctx.fillText(fighter.name, fighter.x, fighter.y + MEMBER_RADIUS + 14);
    }

    // Floating damage / heal numbers
    ctx.font = "bold 12px sans-serif";
    for (let i = 0; i < state.floatingTexts.length; i++) {
        const text = state.floatingTexts[i];
        ctx.globalAlpha = Math.min(1, text.timer / 0.4);
        ctx.fillStyle = text.color;
        ctx.fillText(text.text, text.x, text.y);
    }
    ctx.globalAlpha = 1;

    // Seekers, shield, slows, hexes, the finisher mark and phase labels
    BL.BossKit.drawExtras(ctx, state);

    // Front decoration (ledge, chains) over the units, under the HUD
    drawAsset(ctx, "decor_front", 0, 0, 0, { anchor: { x: 0, y: 0 } });

    // Apex Shrinking Arena: darken what the walls have taken
    if (arenaInset > 0) {
        const insetY = arenaInset * 0.6;
        ctx.fillStyle = "rgba(8, 4, 6, 0.75)";
        ctx.fillRect(0, TOP_BAR_HEIGHT, arenaInset, height - TOP_BAR_HEIGHT);
        ctx.fillRect(width - arenaInset, TOP_BAR_HEIGHT, arenaInset, height - TOP_BAR_HEIGHT);
        ctx.fillRect(arenaInset, TOP_BAR_HEIGHT, width - arenaInset * 2, insetY);
        ctx.fillRect(arenaInset, height - insetY, width - arenaInset * 2, insetY);
        ctx.strokeStyle = "#c0392b";
        ctx.lineWidth = 2;
        ctx.strokeRect(arenaInset, TOP_BAR_HEIGHT + insetY, width - arenaInset * 2, height - TOP_BAR_HEIGHT - insetY * 2);
    }
    ctx.restore();

    // Top bar
    ctx.fillStyle = "#0b0b10";
    ctx.fillRect(0, 0, width, TOP_BAR_HEIGHT);
    ctx.fillStyle = "#e8e8f0";
    ctx.font = "14px sans-serif";
    ctx.textAlign = "left";
    const patternText = "Pattern " + (boss.patternIndex + 1) + "/" + state.patterns.length;
    const bossHpText = "Boss HP " + Math.ceil(boss.hp) + "/" + boss.maxHp;
    let timeText = "Time " + state.time.toFixed(1) + "s";
    if (state.timeLimit > 0) {
        timeText = timeText + " / " + state.timeLimit + "s";
    }
    ctx.fillText("Level " + state.level + ": " + boss.name + "    " + bossHpText + "    " + patternText + "    " + timeText, 10, 20);
    ctx.textAlign = "right";
    ctx.fillText("Speed x" + speedMultiplier, width - 10, 20);

    // Result message
    if (state.finished) {
        ctx.textAlign = "center";
        ctx.font = "bold 36px sans-serif";
        if (state.won) {
            ctx.fillStyle = "#7dff9b";
            ctx.fillText("VICTORY", width / 2, height / 2);
        } else {
            ctx.fillStyle = "#ff6b6b";
            ctx.fillText("DEFEAT", width / 2, height / 2);
        }
    }
}

// ---------------------------------------------------------------------------
// Game loop (requestAnimationFrame with a fixed time step)
// ---------------------------------------------------------------------------

const OUTRO_SECONDS = 1.6;

// Victory poses for the survivors and the boss's death (or its roar if it won)
function startOutro(state) {
    state.outroLeft = OUTRO_SECONDS;
    if (state.won) {
        if (!state.treasure) {
            playAnimation(state, state.boss, "death");
        }
        for (let i = 0; i < state.fighters.length; i++) {
            const fighter = state.fighters[i];
            if (fighter.alive) {
                fighter.lastX = fighter.x;
                fighter.lastY = fighter.y;
                // a small delay per member so they don't all jump in step
                playAnimation(state, fighter, "victory");
                fighter.animation.startTime += i * 0.08;
                fighter.animation.endTime += i * 0.08;
            }
        }
    } else {
        playAnimation(state, state.boss, "transform");
    }
}

function gameLoop(timestamp) {
    if (!currentState) {
        return;
    }

    // Real seconds since last frame (capped so a background tab doesn't jump ahead)
    let frameSeconds = (timestamp - lastFrameTime) / 1000;
    lastFrameTime = timestamp;
    if (frameSeconds > 0.1) {
        frameSeconds = 0.1;
    }

    // Hit-stop: freeze the fight for a moment on a big hit (drawing continues)
    if (currentState.hitStop > 0) {
        currentState.hitStop -= frameSeconds;
        frameSeconds = 0;
    }

    // Faster speed = more fixed steps per frame
    timeAccumulator += frameSeconds * speedMultiplier;
    while (timeAccumulator >= BATTLE_DT && !currentState.finished) {
        stepBattle(currentState, BATTLE_DT);
        timeAccumulator -= BATTLE_DT;
    }

    // Outro (visual only): the result is already decided and saved; let the
    // victory poses or the boss's death play for a moment before the results screen
    if (currentState.finished && currentState.outroLeft !== undefined) {
        currentState.time += frameSeconds;
        currentState.outroLeft -= frameSeconds;
    }

    drawBattle(currentContext, currentState);

    if (currentState.finished && currentState.outroLeft === undefined) {
        currentState.finalResult = finishBattle(currentState);
        startOutro(currentState);
    }

    if (currentState.finished && currentState.outroLeft <= 0) {
        const result = currentState.finalResult;
        const callback = endCallback;
        animationFrameId = null;
        currentState = null;
        endCallback = null;
        if (callback) {
            callback(result);
        }
        return;
    }

    animationFrameId = requestAnimationFrame(gameLoop);
}

// ---------------------------------------------------------------------------
// Public functions
// ---------------------------------------------------------------------------

BL.Battle.start = function (canvas, party, bossPopulation, level, onEnd, options) {
    BL.Battle.stop();

    canvas.width = BL.CONFIG.battle.width;
    canvas.height = BL.CONFIG.battle.height;

    currentCanvas = canvas;
    currentContext = canvas.getContext("2d");
    currentState = createBattleState(party, bossPopulation, level, options);
    endCallback = onEnd;
    timeAccumulator = 0;
    lastFrameTime = performance.now();

    drawBattle(currentContext, currentState);
    animationFrameId = requestAnimationFrame(gameLoop);
};

BL.Battle.stop = function () {
    if (animationFrameId !== null) {
        cancelAnimationFrame(animationFrameId);
    }
    animationFrameId = null;
    currentState = null;
    endCallback = null;
};

// Player commands during a fight. Returns true if it was used.
BL.Battle.useCommand = function (name) {
    const state = currentState;
    const command = BL.CONFIG.commands[name];
    if (!state || state.finished || !command || state.time < state.commands[name].readyAt) {
        return false;
    }
    state.commands[name].activeUntil = state.time + command.duration;
    state.commands[name].readyAt = state.time + command.cooldown;
    addFeed(state, "You ordered " + command.label + "!", "party");
    sound(state, "command");
    for (let i = 0; i < state.fighters.length; i++) {
        if (state.fighters[i].alive && i === 0) {
            addCallout(state, state.fighters[i], command.label + "!", "#9ee7a8");
        }
    }
    return true;
};

// For the command buttons: { name: { active, secondsLeft } }
BL.Battle.commandStatus = function () {
    const status = {};
    for (const name in BL.CONFIG.commands) {
        if (!currentState) {
            status[name] = { active: false, secondsLeft: 0 };
            continue;
        }
        status[name] = {
            active: commandActive(currentState, name),
            secondsLeft: Math.max(0, currentState.commands[name].readyAt - currentState.time)
        };
    }
    return status;
};

// main.js passes a function that receives each live feed entry ({ time, text, kind })
BL.Battle.setFeedListener = function (listener) {
    feedListener = listener;
};

BL.Battle.setSpeed = function (speed) {
    speedMultiplier = speed;
};

// Run a whole fight instantly without drawing. Returns the same result object
// that onEnd receives. Useful for testing and balancing.
// Helpers shared with bossKit.js (the ported boss skills and phases)
BL.BattleHelpers = {
    MEMBER_RADIUS: MEMBER_RADIUS,
    TOP_BAR_HEIGHT: TOP_BAR_HEIGHT,
    SHOCKWAVE_ART_RADIUS: SHOCKWAVE_ART_RADIUS,
    distanceBetween: distanceBetween,
    distanceToBossEdge: distanceToBossEdge,
    moveToward: moveToward,
    keepInArena: keepInArena,
    countAliveFighters: countAliveFighters,
    addEffect: addEffect,
    addFloatingText: addFloatingText,
    addEvent: addEvent,
    addFeed: addFeed,
    addCallout: addCallout,
    sound: sound,
    addShake: addShake,
    frenzyActive: frenzyActive,
    playAnimation: playAnimation,
    damageFighter: damageFighter,
    damageBoss: damageBoss,
    hasBossTrait: hasBossTrait,
    countSkill: countSkill,
    finisherThreshold: finisherThreshold,
    chooseBossTarget: chooseBossTarget,
    isStaggered: isStaggered,
    hasAsset: hasAsset,
    drawAsset: drawAsset,
    effectFrameAt: effectFrameAt
};

BL.Battle.simulateHeadless = function (party, bossPopulation, level, options) {
    const state = createBattleState(party, bossPopulation, level, options);
    state.headless = true;
    const maxSteps = Math.ceil(BL.CONFIG.battle.safetyLimit / BATTLE_DT) + 10;
    let steps = 0;
    while (!state.finished && steps < maxSteps) {
        stepBattle(state, BATTLE_DT);
        steps++;
    }
    return finishBattle(state);
};

})();
