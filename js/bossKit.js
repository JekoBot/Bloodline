// bossKit.js
// The boss's skills, phases and mid-fight tactics. battle.js runs the fight;
// this file decides WHICH skill the boss uses, casts it, and resolves the
// telegraphs (warning shapes) when they go off.
//
// How the boss picks a skill:
//   1. Only skills in its kit (unlocked by level, see CONFIG.bossSkills) that are off cooldown.
//   2. Each one gets a "want" score from the situation (crowded? clustered? someone wounded?).
//   3. That score is multiplied by the pattern's gene for the skill (useSlam, useMeteor, ...),
//      so evolution decides how much each pattern likes each skill.
//
// Every attack is telegraphed: a circle, a line or an arc appears first, and party
// members step out once they react (their Dodge trait sets how fast).

window.BL = window.BL || {};

(function () {

BL.BossKit = {};

const H = function () { return BL.BattleHelpers; };   // helpers from battle.js

const SEEKER_SPEED = 110;           // pixels per second
const SEEKER_TURN = 3;              // how quickly seekers steer toward their target
const CHARGE_SPEED = 520;
const GLOBAL_SKILL_COOLDOWN = 1.2;  // seconds between two skills
const TACTIC_INTERVAL = 6;          // seconds between mid-fight tactic checks

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function aliveFighters(state) {
    const list = [];
    for (let i = 0; i < state.fighters.length; i++) {
        if (state.fighters[i].alive) {
            list.push(state.fighters[i]);
        }
    }
    return list;
}

// Party members standing right next to the boss
function crowdCount(state) {
    let count = 0;
    const alive = aliveFighters(state);
    for (let i = 0; i < alive.length; i++) {
        if (H().distanceToBossEdge(state.boss, alive[i].x, alive[i].y) < 40) {
            count = count + 1;
        }
    }
    return count;
}

// The tightest group: the most party members within 60px of one member
function biggestCluster(state) {
    const alive = aliveFighters(state);
    let best = { count: 0, x: 0, y: 0 };
    for (let i = 0; i < alive.length; i++) {
        let count = 0;
        let sumX = 0;
        let sumY = 0;
        for (let j = 0; j < alive.length; j++) {
            if (H().distanceBetween(alive[i].x, alive[i].y, alive[j].x, alive[j].y) < 60) {
                count = count + 1;
                sumX = sumX + alive[j].x;
                sumY = sumY + alive[j].y;
            }
        }
        if (count > best.count) {
            best = { count: count, x: sumX / count, y: sumY / count };
        }
    }
    return best;
}

function lowestHpFighter(state) {
    let lowest = null;
    const alive = aliveFighters(state);
    for (let i = 0; i < alive.length; i++) {
        if (!lowest || alive[i].hp / alive[i].maxHp < lowest.hp / lowest.maxHp) {
            lowest = alive[i];
        }
    }
    return lowest;
}

function anyoneBelow(state, fraction) {
    const alive = aliveFighters(state);
    for (let i = 0; i < alive.length; i++) {
        if (alive[i].hp < alive[i].maxHp * fraction) {
            return true;
        }
    }
    return false;
}

// Back-line members: archers and healers (anyone with long range)
function backLine(state) {
    const list = [];
    const alive = aliveFighters(state);
    for (let i = 0; i < alive.length; i++) {
        if (alive[i].range > BL.CONFIG.rangedThreshold) {
            list.push(alive[i]);
        }
    }
    return list;
}

function shieldUp(state) {
    const shield = state.boss.shield;
    return Boolean(shield && shield.hp > 0 && state.time < shield.until);
}

// Damage of a boss spell: projectile damage times the skill's multiplier.
// Hex makes spells weaker (its cost).
function spellDamage(state, skillName) {
    let damage = state.boss.projectileDamage * BL.CONFIG.bossSkills[skillName].damage;
    if (H().hasBossTrait(state, "hex")) {
        damage = damage * 0.85;
    }
    return damage;
}

// ---------------------------------------------------------------------------
// Tempo: one number that scales every boss cooldown (lower = faster).
// Health phases, conditional phases, enrage and traits all change it.
// ---------------------------------------------------------------------------
function tempo(state) {
    const boss = state.boss;
    let value = 1 - 0.12 * boss.hpPhase;
    if (boss.phases.enraged) value = value * 0.75;
    if (boss.phases.bloodied) value = value * 0.94;
    if (boss.phases.unleashed) value = value * 0.94;
    if (boss.phases.duel) value = value * 0.9;
    if (H().hasBossTrait(state, "overclock") && boss.hp < boss.maxHp * 0.33) value = value * 0.75;
    if (H().hasBossTrait(state, "thick")) value = value * 1.1;
    if (H().hasBossTrait(state, "thorns")) value = value * 1.1;
    if (H().frenzyActive(state)) value = value * 0.55;      // Apex Frenzy
    if (state.level <= 4) value = value * 1.15;    // the first bosses are a little gentler
    return value;
}

// ---------------------------------------------------------------------------
// Telegraph shapes: circle, line (start to end, with a width) and arc (a wedge)
// ---------------------------------------------------------------------------

function addTelegraph(state, telegraph) {
    telegraph.timer = telegraph.total;
    state.telegraphs.push(telegraph);
}

// The point of the shape closest to (x, y): units step away from it
function nearestPoint(telegraph, x, y) {
    if (telegraph.shape === "line") {
        const dx = telegraph.x2 - telegraph.x;
        const dy = telegraph.y2 - telegraph.y;
        const lengthSquared = dx * dx + dy * dy || 1;
        const along = BL.clamp(((x - telegraph.x) * dx + (y - telegraph.y) * dy) / lengthSquared, 0, 1);
        return { x: telegraph.x + dx * along, y: telegraph.y + dy * along };
    }
    return { x: telegraph.x, y: telegraph.y };
}

// Is (x, y) inside the shape? padding grows the shape (unit size)
function isInside(telegraph, x, y, padding) {
    if (telegraph.shape === "line") {
        const point = nearestPoint(telegraph, x, y);
        return H().distanceBetween(point.x, point.y, x, y) <= telegraph.width / 2 + padding;
    }
    const dist = H().distanceBetween(telegraph.x, telegraph.y, x, y);
    if (dist > telegraph.radius + padding) {
        return false;
    }
    if (telegraph.shape === "arc") {
        let difference = Math.atan2(y - telegraph.y, x - telegraph.x) - telegraph.angle;
        while (difference > Math.PI) difference -= Math.PI * 2;
        while (difference < -Math.PI) difference += Math.PI * 2;
        return Math.abs(difference) <= telegraph.spread;
    }
    return true;
}

// Count down every telegraph and hit whoever is still inside when it goes off
function updateTelegraphs(state, dt) {
    const waiting = [];
    for (let i = 0; i < state.telegraphs.length; i++) {
        const telegraph = state.telegraphs[i];
        if (telegraph.total === undefined) {
            telegraph.total = telegraph.timer;
        }
        telegraph.timer -= dt;
        if (telegraph.timer > 0) {
            waiting.push(telegraph);
            continue;
        }
        resolveTelegraph(state, telegraph);
    }
    state.telegraphs = waiting;
}

function resolveTelegraph(state, telegraph) {
    const boss = state.boss;
    const shape = telegraph.shape || "circle";

    // Blink: the boss appears at the circle first, then the blast hits
    if (telegraph.blink) {
        boss.x = telegraph.x;
        boss.y = telegraph.y;
        H().keepInArena(boss, boss.size / 2);
    }

    if (telegraph.damage > 0) {
        for (let j = 0; j < state.fighters.length; j++) {
            const fighter = state.fighters[j];
            if (!fighter.alive || !isInside(telegraph, fighter.x, fighter.y, H().MEMBER_RADIUS)) {
                continue;
            }
            H().damageFighter(state, fighter, telegraph.damage, {
                skill: telegraph.skill,
                spell: telegraph.spell !== false,
                slow: telegraph.slow,
                stun: BL.CONFIG.stuns[telegraph.skill]
            });
            if (telegraph.knockback) {
                const dist = Math.max(1, H().distanceBetween(telegraph.x, telegraph.y, fighter.x, fighter.y));
                fighter.x += (fighter.x - telegraph.x) / dist * 50;
                fighter.y += (fighter.y - telegraph.y) / dist * 50;
                H().keepInArena(fighter, H().MEMBER_RADIUS);
            }
            if (telegraph.hook) {
                hookFighter(state, fighter);
            }
            if (telegraph.siphon) {
                H().addEffect(state, "siphon_drain", fighter.x, fighter.y, { follow: fighter, offsetY: 8 });
                const heal = Math.min(0.02 * boss.maxHp, boss.maxHp - boss.hp);
                boss.hp += heal;
                state.traitEffects.siphon += heal;
            }
        }
    }

    // Visuals, shake and sound
    if (shape === "circle") {
        state.rings.push({ x: telegraph.x, y: telegraph.y, radius: telegraph.radius, age: 0 });
        // Each skill has its own impact art; anything else uses the shockwave
        let impact = "shockwave_blast";
        if (telegraph.skill === "slam") impact = "slam_impact";
        if (telegraph.skill === "meteor") impact = "meteor_impact";
        if (telegraph.skill === "quake") impact = "quake_wave";
        if (telegraph.blink) {
            H().addEffect(state, "blink_flash", telegraph.x, telegraph.y);
        }
        if (!H().hasAsset(impact)) {
            impact = "shockwave_blast";
        }
        H().addEffect(state, impact, telegraph.x, telegraph.y, {
            scale: telegraph.radius / H().SHOCKWAVE_ART_RADIUS
        });
        if (telegraph.radius >= 60) {
            H().addShake(state, telegraph.radius / 14);
            H().sound(state, "slam");
        } else {
            H().sound(state, "hit");
        }
        if (telegraph.siphon) {
            // Drain: a red stream from the spot back to the boss
            state.fx.push({ type: "drain", x: telegraph.x, y: telegraph.y, age: 0, life: 0.5 });
        }
    } else if (shape === "line" && telegraph.damage > 0) {
        H().addEffect(state, "boss_bolt_hit", telegraph.x2, telegraph.y2);
        H().addEffect(state, "lance_flare", telegraph.x, telegraph.y);
        state.fx.push({ type: "beam", x: telegraph.x, y: telegraph.y, x2: telegraph.x2, y2: telegraph.y2, width: telegraph.width, age: 0, life: 0.35 });
        H().addShake(state, 3);
        H().sound(state, "slam");
    } else if (shape === "arc") {
        state.fx.push({ type: "slash", x: telegraph.x, y: telegraph.y, radius: telegraph.radius, angle: telegraph.angle, spread: telegraph.spread, age: 0, life: 0.2 });
        H().addEffect(state, "sweep_claws", telegraph.x + Math.cos(telegraph.angle) * 14, telegraph.y + Math.sin(telegraph.angle) * 14,
            { rotation: telegraph.angle });
        H().sound(state, "hit");
    }
}

// Age the procedural effects (called every step)
function updateFx(state, dt) {
    const kept = [];
    for (let i = 0; i < state.fx.length; i++) {
        state.fx[i].age += dt;
        if (state.fx[i].age < state.fx[i].life) {
            kept.push(state.fx[i]);
        }
    }
    state.fx = kept;
}

// ---------------------------------------------------------------------------
// Chain Hook: drags a far-away unit to the boss and roots them for a moment,
// so ranged units can't just kite forever. Dodgeable like every telegraph.
// ---------------------------------------------------------------------------
const HOOK_RANGE = 430;       // px the chain reaches
const HOOK_MIN_DISTANCE = 190; // only worth it on units further than this
const HOOK_ROOT_TIME = 1.4;   // seconds the hooked unit cannot move
const HOOK_PULL = 0.6;        // pulled this share of the way to the boss
const HOOK_WINDUP = 0.5;      // seconds of warning: much quicker than other skills

// Who to hook: units it can't reach, preferring the back line (ranged and
// healers) and its current target. Tanks and melee are rarely worth it.
function hookTarget(state) {
    const boss = state.boss;
    const back = backLine(state);
    let best = null;
    let bestScore = 0;
    for (let i = 0; i < state.fighters.length; i++) {
        const fighter = state.fighters[i];
        if (!fighter.alive) continue;
        const dist = H().distanceBetween(boss.x, boss.y, fighter.x, fighter.y);
        if (dist < HOOK_MIN_DISTANCE || dist > HOOK_RANGE) continue;
        let score = dist / HOOK_RANGE;
        if (back.indexOf(fighter) !== -1) score += 1;
        if (fighter === boss.target) score += 0.6;
        if (score > bestScore) {
            bestScore = score;
            best = fighter;
        }
    }
    return best;
}

// The chain hit: root the unit and pull it in, and make it the boss's target
function hookFighter(state, fighter) {
    const boss = state.boss;
    const dist = H().distanceBetween(boss.x, boss.y, fighter.x, fighter.y);
    const stopAt = boss.size / 2 + H().MEMBER_RADIUS + 20;
    const pullDistance = Math.max(0, Math.min((dist - stopAt) * HOOK_PULL, dist - stopAt));
    fighter.hook = {
        x: fighter.x + (boss.x - fighter.x) / dist * pullDistance,
        y: fighter.y + (boss.y - fighter.y) / dist * pullDistance,
        pullLeft: 0.3,
        rootUntil: state.time + HOOK_ROOT_TIME
    };
    fighter.tumble = null;
    fighter.slowTimer = Math.max(fighter.slowTimer, HOOK_ROOT_TIME);
    fighter.slowAmount = 1;               // rooted: cannot walk away
    boss.target = fighter;
    boss.retargetTimer = HOOK_ROOT_TIME + 0.5;
    // Follow-up: its Sweep is ready the moment they arrive
    boss.skillTimers.sweep = 0;
    boss.chaseTime = 0;
    state.hookCount = (state.hookCount || 0) + 1;
    H().addCallout(state, fighter, "Hooked!", "#c9b8ff");
    H().addFeed(state, "The boss hooked " + fighter.name + " and dragged them in", "boss");
}

// Pull hooked units along the chain; also time how long the boss has been
// unable to reach its target (makes Chain Hook more wanted)
function updateHooks(state, dt) {
    const boss = state.boss;
    for (let i = 0; i < state.fighters.length; i++) {
        const fighter = state.fighters[i];
        if (!fighter.hook) continue;
        if (!fighter.alive || state.time > fighter.hook.rootUntil) {
            fighter.hook = null;
            continue;
        }
        if (fighter.hook.pullLeft > 0) {
            const remaining = H().distanceBetween(fighter.x, fighter.y, fighter.hook.x, fighter.hook.y);
            const speed = remaining / Math.max(dt, fighter.hook.pullLeft);
            H().moveToward(fighter, fighter.hook.x, fighter.hook.y, speed * dt);
            H().keepInArena(fighter, H().MEMBER_RADIUS);
            fighter.hook.pullLeft -= dt;
        }
    }
    const target = boss.target;
    if (target && target.alive) {
        const dist = H().distanceBetween(boss.x, boss.y, target.x, target.y);
        const reach = boss.size / 2 + 60;
        if (dist > reach + 120) {
            boss.chaseTime = (boss.chaseTime || 0) + dt;
        } else {
            boss.chaseTime = Math.max(0, (boss.chaseTime || 0) - dt * 2);
        }
    }
}

// ---------------------------------------------------------------------------
// Which skills make sense right now ("okay"), and how much the boss wants each
// ---------------------------------------------------------------------------

function skillAllowed(state, skillName) {
    const crowd = crowdCount(state);
    if (skillName === "retreat") return crowd >= (state.treasure ? 1 : 2);
    if (skillName === "quake") return crowd >= 2;
    if (skillName === "lance") return backLine(state).length > 0;
    if (skillName === "hook") return hookTarget(state) !== null;
    if (skillName === "siphon" || skillName === "seekers") return anyoneBelow(state, 0.7);
    if (skillName === "barrier") return !shieldUp(state) && state.boss.hp < state.boss.maxHp * 0.85;
    return true;
}

// Higher = better fit for the situation. Multiplied by the pattern's skill gene.
function skillWant(state, skillName, genes) {
    const boss = state.boss;
    const crowd = crowdCount(state);
    const cluster = biggestCluster(state).count;
    const wounded = anyoneBelow(state, 0.4);
    const scatter = state.time < boss.phases.scatterUntil;
    const aoe = (genes.aoeSize || 0) / 140;            // 0..1
    const mobility = ((genes.moveSpeed || 80) - 20) / 120;
    const aggression = genes.aggression || 0.5;
    const precision = 1 - (genes.aimSpread || 0.3) / 0.6;

    let want = 1;
    if (skillName === "slam") want = 0.8 + 0.9 * crowd + aoe;
    if (skillName === "meteor") want = 0.7 + (cluster >= 2 ? 0.8 * cluster : 0) + aoe * 1.5 + (scatter ? 1.5 : 0);
    if (skillName === "charge") want = 0.7 + 1.4 * aggression + (wounded ? 1.2 : 0) + (boss.phases.duel ? 1 : 0);
    if (skillName === "blink") want = 0.6 + 1.4 * mobility + (wounded ? 1 : 0);
    if (skillName === "retreat") want = 0.5 + 1.6 * (1 - aggression);
    if (skillName === "quake") want = 0.5 + 1.1 * crowd + (scatter ? 1.2 : 0);
    if (skillName === "lance") want = 0.4 + 0.5 * backLine(state).length * (0.4 + precision);
    // Hook: the longer it has been unable to reach its target, the more it wants to drag them in
    if (skillName === "hook") want = 0.5 + 0.8 * aggression + Math.min(2.5, (boss.chaseTime || 0) / 1.5);
    if (skillName === "siphon") want = 0.3 + (wounded ? 2 : 0) + (boss.hp < boss.maxHp * 0.6 ? 0.8 : 0);
    if (skillName === "seekers") want = 0.5 + (wounded ? 1.4 : 0) + 0.5 * (genes.leadShots || 0);
    if (skillName === "barrier") want = 0.4 + (boss.burstDamage > 0.08 * boss.maxHp ? 2.5 : 0);

    const geneName = BL.CONFIG.bossSkills[skillName].gene;
    if (geneName && genes[geneName] !== undefined) {
        want = want * genes[geneName];
    }
    return want;
}

// Weighted random pick
function pickWeighted(names, weights) {
    let total = 0;
    for (let i = 0; i < weights.length; i++) total += weights[i];
    let roll = Math.random() * total;
    for (let i = 0; i < names.length; i++) {
        roll -= weights[i];
        if (roll <= 0) return names[i];
    }
    return names[names.length - 1];
}

// ---------------------------------------------------------------------------
// Casting skills
// ---------------------------------------------------------------------------

function castSkill(state, skillName, genes) {
    const boss = state.boss;
    const info = BL.CONFIG.bossSkills[skillName];
    const pace = tempo(state);
    const aoe = (genes.aoeSize || 0);
    let target = boss.target;
    if (!target || !target.alive) {
        target = H().chooseBossTarget(state, genes);
    }
    if (!target) {
        return;
    }

    H().countSkill(state, skillName, "casts");
    announceSkill(state, skillName, target);
    let cooldown = info.cooldown * pace;
    boss.globalCooldown = GLOBAL_SKILL_COOLDOWN * pace;

    // Combo chains: the next skill follows quickly
    const settings = BL.CONFIG.boss;
    if (boss.comboLeft > 0) {
        boss.comboLeft -= 1;
        if (boss.comboLeft > 0) {
            boss.globalCooldown = settings.comboGap;
        }
    } else if (!state.treasure && state.level >= settings.comboLevel && skillName !== "retreat" && skillName !== "barrier") {
        const chance = settings.comboChance + settings.comboChancePerPhase * boss.hpPhase;
        if (Math.random() < chance) {
            boss.comboLeft = state.level >= settings.comboLongLevel && Math.random() < 0.5 ? 2 : 1;
            boss.globalCooldown = settings.comboGap;
            state.comboCount = (state.comboCount || 0) + 1;
            H().addFeed(state, "The boss started a combo!", "boss");
        }
    }

    if (skillName === "slam") {
        if (H().hasBossTrait(state, "rend")) cooldown = cooldown * 1.15;
        const radius = 80 * (0.8 + aoe / 350);
        addTelegraph(state, { shape: "circle", x: boss.x, y: boss.y, radius: radius, total: 0.9,
            damage: spellDamage(state, "slam"), skill: "slam", slow: { time: 2, amount: 0.4 } });
        boss.action = { type: "channel", timeLeft: 1.1 };
        H().playAnimation(state, boss, "areaWindup");
    } else if (skillName === "meteor") {
        let count = 1 + boss.hpPhase + (state.level >= 6 ? 1 : 0) + (aoe > 70 ? 1 : 0);
        if (state.time < boss.phases.scatterUntil) count = count + 1;
        const alive = aliveFighters(state);
        const cluster = biggestCluster(state);
        for (let i = 0; i < count; i++) {
            let spot = BL.pick(alive);
            let x = spot.x;
            let y = spot.y;
            if (i === 0 && cluster.count >= 2) {
                x = cluster.x;
                y = cluster.y;
            } else if (i === 0) {
                x = target.x;
                y = target.y;
            }
            const fallTime = 1.1 + i * 0.15;
            addTelegraph(state, { shape: "circle", x: x, y: y, radius: 42 * (0.8 + aoe / 300), total: fallTime,
                damage: spellDamage(state, "meteor"), skill: "meteor", slow: { time: 1.5, amount: 0.35 } });
            // The rock drops in so it lands right when the circle goes off
            H().addEffect(state, "meteor_fall", x, y, { delay: Math.max(0, fallTime - 0.4) });
        }
        H().playAnimation(state, boss, "areaWindup");
    } else if (skillName === "charge") {
        const dist = Math.max(1, H().distanceBetween(boss.x, boss.y, target.x, target.y));
        const dirX = (target.x - boss.x) / dist;
        const dirY = (target.y - boss.y) / dist;
        const length = dist + 80;
        addTelegraph(state, { shape: "line", x: boss.x, y: boss.y, x2: boss.x + dirX * length, y2: boss.y + dirY * length,
            width: 26, total: 0.6, damage: 0, skill: "charge" });
        boss.action = { type: "chargeWindup", timeLeft: 0.6, dirX: dirX, dirY: dirY, length: length };
        H().addEffect(state, "dust_puff", boss.x, boss.y + boss.size / 2 - 6, { delay: 0.5, flipX: dirX > 0 });
        boss.facingLeft = dirX < 0;
    } else if (skillName === "blink") {
        let spotUnit = target;
        const wounded = [];
        const alive = aliveFighters(state);
        for (let i = 0; i < alive.length; i++) {
            if (alive[i].hp < alive[i].maxHp * 0.3) wounded.push(alive[i]);
        }
        if (wounded.length > 0 && Math.random() < 0.4 + 0.5 * mobilityOf(genes)) {
            spotUnit = BL.pick(wounded);
        }
        const height = BL.CONFIG.battle.height;
        const x = BL.clamp(spotUnit.x + BL.rand(-50, 50), 40, BL.CONFIG.battle.width - 40);
        const y = BL.clamp(spotUnit.y - 70, H().TOP_BAR_HEIGHT + 30, height - 40);
        addTelegraph(state, { shape: "circle", x: x, y: y, radius: 55 * (0.85 + aoe / 400), total: 0.55,
            damage: spellDamage(state, "blink"), skill: "blink", blink: true, slow: { time: 1.5, amount: 0.35 } });
        boss.action = { type: "channel", timeLeft: 0.6 };
        H().addEffect(state, "blink_flash", boss.x, boss.y, { delay: 0.2 });
    } else if (skillName === "retreat") {
        boss.action = { type: "retreat", timeLeft: 1.2, speed: (genes.moveSpeed || 80) * 1.8 + 40 };
        H().addEffect(state, "dust_puff", boss.x, boss.y + boss.size / 2 - 6);
    } else if (skillName === "quake") {
        addTelegraph(state, { shape: "circle", x: boss.x, y: boss.y, radius: 115, total: 0.85,
            damage: spellDamage(state, "quake"), skill: "quake", knockback: true, slow: { time: 1.8, amount: 0.35 } });
        boss.action = { type: "channel", timeLeft: 1 };
        H().playAnimation(state, boss, "areaWindup");
    } else if (skillName === "lance") {
        const back = backLine(state);
        const precision = 1 - (genes.aimSpread || 0.3) / 0.6;
        let lanceTarget = target;
        if (back.length > 0 && Math.random() < 0.5 + 0.5 * precision) {
            lanceTarget = BL.pick(back);
        }
        const angle = Math.atan2(lanceTarget.y - boss.y, lanceTarget.x - boss.x);
        addTelegraph(state, { shape: "line", x: boss.x, y: boss.y, x2: boss.x + Math.cos(angle) * 560, y2: boss.y + Math.sin(angle) * 560,
            width: 32, total: 0.9, damage: spellDamage(state, "lance"), skill: "lance", slow: { time: 1.3, amount: 0.3 } });
        boss.action = { type: "channel", timeLeft: 1 };
    } else if (skillName === "hook") {
        // Throw a chain at a far-away unit (its current target if far, else the farthest in reach)
        const victim = hookTarget(state);
        // A fast throw (hard to dodge), aimed where the victim is heading (leadShots gene)
        let aimX = victim.x;
        let aimY = victim.y;
        if (victim.velocityX !== undefined) {
            aimX = victim.x + victim.velocityX * HOOK_WINDUP * (genes.leadShots || 0);
            aimY = victim.y + victim.velocityY * HOOK_WINDUP * (genes.leadShots || 0);
        }
        const angle = Math.atan2(aimY - boss.y, aimX - boss.x);
        addTelegraph(state, { shape: "line", x: boss.x, y: boss.y,
            x2: boss.x + Math.cos(angle) * HOOK_RANGE, y2: boss.y + Math.sin(angle) * HOOK_RANGE,
            width: 30, total: HOOK_WINDUP, damage: spellDamage(state, "hook"), skill: "hook", hook: true });
        boss.action = { type: "channel", timeLeft: HOOK_WINDUP + 0.1 };
        boss.hookVictim = victim;
    } else if (skillName === "siphon") {
        const lowest = lowestHpFighter(state);
        addTelegraph(state, { shape: "circle", x: lowest.x, y: lowest.y, radius: 34, total: 0.7,
            damage: spellDamage(state, "siphon"), skill: "siphon", siphon: true, slow: { time: 1, amount: 0.3 } });
    } else if (skillName === "seekers") {
        const count = 2 + (state.level >= 9 ? 1 : 0);
        const lowest = lowestHpFighter(state);
        const healers = [];
        const alive = aliveFighters(state);
        for (let i = 0; i < alive.length; i++) {
            if (alive[i].ai === "healer") healers.push(alive[i]);
        }
        for (let i = 0; i < count; i++) {
            let seekerTarget = target;
            if (i === 0) seekerTarget = lowest;
            if (i === 1 && healers.length > 0) seekerTarget = BL.pick(healers);
            state.seekers.push({ x: boss.x, y: boss.y, vx: (i - 0.5) * 60, vy: -40, target: seekerTarget,
                life: 6, damage: spellDamage(state, "seekers") });
        }
    } else if (skillName === "barrier") {
        boss.shield = { hp: 0.06 * boss.maxHp, until: state.time + 6 };
        H().addEffect(state, "barrier_up", boss.x, boss.y, { follow: boss });
    }

    boss.skillTimers[skillName] = cooldown;
}

// Live feed line and a callout over the boss for every skill it uses
function announceSkill(state, skillName, target) {
    const label = BL.CONFIG.bossSkills[skillName].label;
    let text = "Boss used " + label;
    if (skillName === "hook" && state.boss.hookVictim) {
        text = text + " at " + state.boss.hookVictim.name;
    } else if (skillName === "charge" || skillName === "lance" || skillName === "blink") {
        text = text + " toward " + target.name;
    } else if (skillName === "siphon") {
        text = text + " on " + lowestHpFighter(state).name;
    } else if (skillName === "barrier") {
        text = "Boss raised a Barrier";
    } else if (skillName === "retreat") {
        text = "Boss retreated from the crowd";
    }
    H().addFeed(state, text, "boss");
    H().addCallout(state, state.boss, label + "!", "#ff9b6b");
    H().sound(state, skillName === "charge" ? "charge" : "cast");
}

function mobilityOf(genes) {
    return ((genes.moveSpeed || 80) - 20) / 120;
}

// Sweep: a very quick arc at whoever is hugging the boss
function castSweep(state, genes) {
    const boss = state.boss;
    let closest = null;
    let closestDistance = 9999;
    const alive = aliveFighters(state);
    for (let i = 0; i < alive.length; i++) {
        const distance = H().distanceToBossEdge(boss, alive[i].x, alive[i].y);
        if (distance < closestDistance) {
            closestDistance = distance;
            closest = alive[i];
        }
    }
    if (!closest || closestDistance > 34) {
        return false;
    }
    H().countSkill(state, "sweep", "casts");
    const angle = Math.atan2(closest.y - boss.y, closest.x - boss.x);
    addTelegraph(state, { shape: "arc", x: boss.x, y: boss.y, radius: boss.size / 2 + 42, angle: angle, spread: 1.2, total: 0.25,
        damage: boss.contactDamage * BL.CONFIG.bossSkills.sweep.damage,
        skill: "sweep", spell: false, slow: { time: 0.9, amount: 0.3 } });
    let cooldown = BL.CONFIG.bossSkills.sweep.cooldown * tempo(state);
    if (H().hasBossTrait(state, "rend")) cooldown = cooldown * 1.15;
    boss.skillTimers.sweep = cooldown;
    H().playAnimation(state, boss, "swipe");       // its claw swipe, distinct from the overhead smash
    return true;
}

// ---------------------------------------------------------------------------
// Boss actions that take a moment: charge, retreat, standing still to cast
// ---------------------------------------------------------------------------

function updateAction(state, dt) {
    const boss = state.boss;
    const action = boss.action;
    if (!action) {
        return;
    }
    action.timeLeft -= dt;

    if (action.type === "chargeWindup" && action.timeLeft <= 0) {
        // Wind-up over: dash along the line that was shown
        boss.action = { type: "charge", timeLeft: action.length / CHARGE_SPEED, dirX: action.dirX, dirY: action.dirY, hit: [] };
        return;
    }
    if (action.type === "charge") {
        // Afterimages along the dash
        action.trailTimer = (action.trailTimer || 0) - dt;
        if (action.trailTimer <= 0) {
            state.fx.push({ type: "afterimage", x: boss.x, y: boss.y, size: boss.size, age: 0, life: 0.3 });
            action.trailTimer = 0.04;
        }
        boss.x += action.dirX * CHARGE_SPEED * dt;
        boss.y += action.dirY * CHARGE_SPEED * dt;
        H().keepInArena(boss, boss.size / 2);
        for (let i = 0; i < state.fighters.length; i++) {
            const fighter = state.fighters[i];
            if (!fighter.alive || action.hit.indexOf(fighter) !== -1) continue;
            if (H().distanceToBossEdge(boss, fighter.x, fighter.y) < H().MEMBER_RADIUS) {
                action.hit.push(fighter);
                H().addShake(state, 4);
                H().damageFighter(state, fighter, spellDamage(state, "charge"), {
                    skill: "charge", spell: false, slow: { time: 1.5, amount: 0.5 },
                    stun: BL.CONFIG.stuns.charge
                });
            }
        }
    }
    if (action.type === "retreat") {
        // Move away from the members crowding it
        let sumX = 0;
        let sumY = 0;
        let count = 0;
        const alive = aliveFighters(state);
        for (let i = 0; i < alive.length; i++) {
            if (H().distanceBetween(boss.x, boss.y, alive[i].x, alive[i].y) < 160) {
                sumX += alive[i].x;
                sumY += alive[i].y;
                count += 1;
            }
        }
        if (count > 0) {
            const awayX = boss.x + (boss.x - sumX / count) * 3;
            const awayY = boss.y + (boss.y - sumY / count) * 3;
            H().moveToward(boss, awayX, awayY, action.speed * dt);
            H().keepInArena(boss, boss.size / 2);
        }
    }
    if (boss.action && boss.action.timeLeft <= 0) {
        boss.action = null;
    }
}

// ---------------------------------------------------------------------------
// Seekers: slow homing orbs that chase wounded units and healers
// ---------------------------------------------------------------------------

function updateSeekers(state, dt) {
    const kept = [];
    for (let i = 0; i < state.seekers.length; i++) {
        const seeker = state.seekers[i];
        seeker.life -= dt;
        if (seeker.target && seeker.target.alive) {
            const dist = Math.max(1, H().distanceBetween(seeker.x, seeker.y, seeker.target.x, seeker.target.y));
            const wantX = (seeker.target.x - seeker.x) / dist * SEEKER_SPEED;
            const wantY = (seeker.target.y - seeker.y) / dist * SEEKER_SPEED;
            seeker.vx += (wantX - seeker.vx) * Math.min(1, SEEKER_TURN * dt);
            seeker.vy += (wantY - seeker.vy) * Math.min(1, SEEKER_TURN * dt);
        }
        seeker.x += seeker.vx * dt;
        seeker.y += seeker.vy * dt;
        seeker.trail = seeker.trail || [];
        seeker.trail.push({ x: seeker.x, y: seeker.y });
        if (seeker.trail.length > 10) {
            seeker.trail.shift();
        }

        let hit = false;
        for (let j = 0; j < state.fighters.length; j++) {
            const fighter = state.fighters[j];
            if (fighter.alive && H().distanceBetween(seeker.x, seeker.y, fighter.x, fighter.y) < H().MEMBER_RADIUS + 5) {
                H().damageFighter(state, fighter, seeker.damage, { skill: "seekers", spell: true });
                H().addEffect(state, "boss_bolt_hit", seeker.x, seeker.y);
                hit = true;
                break;
            }
        }
        if (!hit && seeker.life > 0) {
            kept.push(seeker);
        }
    }
    state.seekers = kept;
}

// ---------------------------------------------------------------------------
// Phases: health phases plus conditional ones (Bloodied, Unleashed, Carapace,
// Scatter, Duel) and an enrage after enrageTime
// ---------------------------------------------------------------------------

function updatePhases(state, dt) {
    const boss = state.boss;
    const phases = boss.phases;
    const settings = BL.CONFIG.boss;

    // Health phases
    let hpPhase = 0;
    if (boss.hp < boss.maxHp * 0.66) hpPhase = 1;
    if (boss.hp < boss.maxHp * 0.33) hpPhase = 2;
    if (hpPhase > boss.hpPhase) {
        boss.hpPhase = hpPhase;
        H().addEvent(state, "The boss entered phase " + (hpPhase + 1) + " and attacks faster");
        H().playAnimation(state, boss, "transform");
    }

    if (!state.treasure && !phases.enraged && state.time > settings.enrageTime) {
        phases.enraged = true;
        boss.fury = 1;
        boss.nextFuryAt = state.time + settings.furyInterval;
        H().addEvent(state, "The fight dragged on, so the boss became enraged");
    }
    // Fury keeps stacking while enraged
    if (phases.enraged && state.time >= boss.nextFuryAt) {
        boss.fury = boss.fury + 1;
        boss.nextFuryAt = state.time + settings.furyInterval;
        if (boss.fury % 3 === 0) {
            H().addEvent(state, "Fury x" + boss.fury + ": the boss hits " + Math.round(settings.furyDamage * boss.fury * 100) + "% harder");
        }
    }

    // Recent damage (last 5 seconds), checked a few times per second
    boss.damageLog = boss.damageLog.filter(function (entry) { return entry.time > state.time - 5; });
    let burst = 0;
    for (let i = 0; i < boss.damageLog.length; i++) burst += boss.damageLog[i].amount;
    boss.burstDamage = burst;

    if (state.level < settings.conditionalPhaseLevel) {
        return;
    }
    const alive = aliveFighters(state);

    if (!phases.bloodied) {
        for (let i = 0; i < state.fighters.length; i++) {
            if (state.fighters[i].stats.died) {
                phases.bloodied = true;
                H().addEvent(state, "The boss became Bloodied after your first unit fell, so its attacks come faster");
                break;
            }
        }
    }
    if (!phases.unleashed && state.hadHealer) {
        let healerAlive = false;
        for (let i = 0; i < alive.length; i++) {
            if (alive[i].ai === "healer") healerAlive = true;
        }
        if (!healerAlive) {
            phases.unleashed = true;
            H().addEvent(state, "The boss became Unleashed after your last Healer fell, so it goes for the kill earlier");
        }
    }

    if (state.level < settings.advancedPhaseLevel) {
        return;
    }

    const carapaceLimit = state.level >= 8 ? 2 : 1;
    if (phases.carapace < carapaceLimit && burst > 0.15 * boss.maxHp && !shieldUp(state)) {
        phases.carapace += 1;
        boss.shield = { hp: 0.06 * boss.maxHp, until: state.time + 6 };
        H().addEvent(state, "The boss raised a Carapace after losing " + Math.round(burst / boss.maxHp * 100) + "% of its health in 5 s");
    }

    if (biggestCluster(state).count >= 3) {
        boss.clusterTime += dt;
    } else {
        boss.clusterTime = 0;
    }
    if (boss.clusterTime > 4 && state.time > phases.scatterUntil + 25) {
        phases.scatterUntil = state.time + 10;
        boss.clusterTime = 0;
        H().addEvent(state, "The boss switched to Scatter after your party stayed clustered, so it favours area attacks");
    }

    if (!phases.duel && state.fighters.length >= 3 && alive.length > 0 && alive.length <= 2) {
        phases.duel = true;
        H().addEvent(state, "The boss entered a Duel with " + alive.length + " of your units left and commits to the kill");
    }
}

// Names of the active phases and traits, shown on the battle screen
function activeLabels(state) {
    const boss = state.boss;
    const labels = [];
    if (state.treasure) labels.push("Treasure floor: hit it before it escapes!");
    if (state.apex) labels.push("Apex: " + BL.CONFIG.apex.rules[state.apex].label);
    if (H().frenzyActive(state)) labels.push("FRENZY");
    if (boss.hpPhase > 0) labels.push("Phase " + (boss.hpPhase + 1));
    if (H().isStaggered(state)) labels.push("STAGGERED");
    if (boss.comboLeft > 0) labels.push("Combo");
    if (boss.phases.enraged) labels.push("Enraged, Fury x" + boss.fury);
    if (boss.phases.bloodied) labels.push("Bloodied");
    if (boss.phases.unleashed) labels.push("Unleashed");
    if (boss.phases.duel) labels.push("Duel");
    if (state.time < boss.phases.scatterUntil) labels.push("Scatter");
    if (shieldUp(state)) labels.push("Shielded");
    for (let i = 0; i < boss.traits.length; i++) {
        labels.push(BL.CONFIG.bossTraits[boss.traits[i]].label);
    }
    return labels;
}

// ---------------------------------------------------------------------------
// Mid-fight tactics: if the boss has been pounding one role and it is not
// working (nobody of that role fell and their damage did not drop), it turns
// its attention elsewhere. The adaptability gene decides whether it bothers.
// ---------------------------------------------------------------------------

function roleDamage(state, roleName) {
    let total = 0;
    for (let i = 0; i < state.fighters.length; i++) {
        if (state.fighters[i].role === roleName) {
            total += state.fighters[i].stats.damageDealt + state.fighters[i].stats.healingDone;
        }
    }
    return total;
}

function startFocusWindow(state) {
    const window = { start: state.time, aggro: {}, output: {}, deaths: {} };
    for (const roleName in BL.CONFIG.roles) {
        window.aggro[roleName] = 0;
        window.output[roleName] = roleDamage(state, roleName);
        window.deaths[roleName] = 0;
        for (let i = 0; i < state.fighters.length; i++) {
            if (state.fighters[i].role === roleName && state.fighters[i].stats.died) window.deaths[roleName] += 1;
        }
    }
    state.focusWindow = window;
}

function checkTactics(state, genes) {
    const window = state.focusWindow;
    const boss = state.boss;
    if (!window || state.time < 8 || state.level < BL.CONFIG.boss.tacticsLevel ||
        (genes.adaptability !== undefined && genes.adaptability < 0.15)) {
        return;
    }
    let totalAggro = 0;
    for (const roleName in window.aggro) totalAggro += window.aggro[roleName];
    if (totalAggro <= 0) return;

    for (const roleName in window.aggro) {
        const share = window.aggro[roleName] / totalAggro;
        if (share <= 0.4 || state.time < boss.roleBiasTime[roleName] + 12) continue;

        let deathsNow = 0;
        let aliveOfRole = 0;
        for (let i = 0; i < state.fighters.length; i++) {
            const fighter = state.fighters[i];
            if (fighter.role !== roleName) continue;
            if (fighter.stats.died) deathsNow += 1;
            if (fighter.alive) aliveOfRole += 1;
        }
        const windowLength = state.time - window.start;
        const priorRate = window.output[roleName] / Math.max(6, window.start);
        const windowRate = (roleDamage(state, roleName) - window.output[roleName]) / Math.max(1, windowLength);
        const notWorking = deathsNow === window.deaths[roleName] && aliveOfRole > 0 && priorRate > 0 && windowRate >= 0.9 * priorRate;
        if (!notWorking) continue;

        // Shift toward the most productive other role still standing
        let alternative = null;
        let bestOutput = -1;
        for (const otherRole in BL.CONFIG.roles) {
            if (otherRole === roleName) continue;
            let alive = false;
            for (let i = 0; i < state.fighters.length; i++) {
                if (state.fighters[i].role === otherRole && state.fighters[i].alive) alive = true;
            }
            const output = roleDamage(state, otherRole);
            if (alive && output > bestOutput) {
                bestOutput = output;
                alternative = otherRole;
            }
        }
        boss.roleBias[roleName] = Math.max(0.45, boss.roleBias[roleName] * 0.7);
        if (alternative) boss.roleBias[alternative] = Math.min(1.8, boss.roleBias[alternative] * 1.35);
        boss.roleBiasTime[roleName] = state.time;
        boss.retargetTimer = 0;
        let toward = "other targets";
        if (alternative) toward = "your " + BL.CONFIG.roles[alternative].label + "s";
        H().addEvent(state, "The boss changed tactics: attacks on your " + BL.CONFIG.roles[roleName].label + "s (" + Math.round(share * 100) + "% of its attention) were not slowing them down, so it shifted toward " + toward);
    }
}

// After the fight: did hunting its favourite role work? Used by the boss's
// guided mutation (boss.js) and shown in the report.
function focusReport(state) {
    const aggro = {};
    let total = 0;
    for (let i = 0; i < state.fighters.length; i++) {
        const fighter = state.fighters[i];
        aggro[fighter.role] = (aggro[fighter.role] || 0) + fighter.stats.aggroTime;
        total += fighter.stats.aggroTime;
    }
    if (total <= 0) return null;
    let topRole = null;
    for (const roleName in aggro) {
        if (!topRole || aggro[roleName] > aggro[topRole]) topRole = roleName;
    }
    let survival = 0;
    let count = 0;
    const duration = Math.max(1, state.time);
    for (let i = 0; i < state.fighters.length; i++) {
        const fighter = state.fighters[i];
        if (fighter.role !== topRole) continue;
        survival += fighter.stats.died ? fighter.stats.timeAlive / duration : 1;
        count += 1;
    }
    survival = count > 0 ? survival / count : 1;
    const share = aggro[topRole] / total;
    return {
        role: topRole,
        share: share,
        survival: survival,
        failed: share > 0.35 && survival > 0.8,
        worked: share > 0.35 && survival < 0.6
    };
}

// ---------------------------------------------------------------------------
// Called by battle.js every simulation step
// ---------------------------------------------------------------------------

// staggered = true: only passive things run (phases, poison, seekers, effects)
function update(state, genes, dt, staggered) {
    const boss = state.boss;

    if (!state.treasure) {
        updatePhases(state, dt);
    }

    // Poison Tip stacks
    boss.poison = boss.poison.filter(function (stack) { return stack.until > state.time; });
    for (let i = 0; i < boss.poison.length; i++) {
        const owner = boss.poison[i].owner;
        const amount = owner.power * 0.15 * dt;
        H().damageBoss(state, owner, amount, { raw: true });
        state.partySkillEvents.poison += amount;
    }

    if (H().hasBossTrait(state, "overclock") && boss.hp < boss.maxHp * 0.33) {
        state.traitEffects.overclock += dt;
    }
    if (boss.shield && state.time >= boss.shield.until) {
        boss.shield = null;
    }

    if (!staggered) {
        updateAction(state, dt);
    }
    updateSeekers(state, dt);
    updateHooks(state, dt);
    updateFx(state, dt);
    if (staggered) {
        return;
    }

    // Cooldowns
    for (const skillName in boss.skillTimers) {
        boss.skillTimers[skillName] -= dt;
    }
    boss.globalCooldown -= dt;

    // Sweep is the basic melee: quick and only at units hugging the boss
    if (!boss.action && boss.kit.indexOf("sweep") !== -1 && boss.skillTimers.sweep <= 0) {
        castSweep(state, genes);
    }

    // Pick a skill that fits the situation
    if (!boss.action && boss.globalCooldown <= 0 && H().countAliveFighters(state) > 0) {
        const ready = [];
        const weights = [];
        for (let i = 0; i < boss.kit.length; i++) {
            const skillName = boss.kit[i];
            if (skillName === "sweep" || boss.skillTimers[skillName] > 0 || !skillAllowed(state, skillName)) continue;
            ready.push(skillName);
            weights.push(skillWant(state, skillName, genes));
        }
        if (ready.length > 0) {
            castSkill(state, pickWeighted(ready, weights), genes);
        }
    }

    // Mid-fight tactics
    if (!state.focusWindow) {
        startFocusWindow(state);
    }
    if (boss.target && boss.target.alive) {
        state.focusWindow.aggro[boss.target.role] += dt;
    }
    state.tacticTimer -= dt;
    if (state.tacticTimer <= 0) {
        checkTactics(state, genes);
        startFocusWindow(state);
        state.tacticTimer = TACTIC_INTERVAL;
    }
}

// ---------------------------------------------------------------------------
// Drawing the extra things (called by battle.js drawBattle)
// ---------------------------------------------------------------------------

// Lines and arcs (circles are drawn by battle.js with the warning sprite)
function drawTelegraphs(ctx, state) {
    for (let i = 0; i < state.telegraphs.length; i++) {
        const telegraph = state.telegraphs[i];
        const progress = 1 - telegraph.timer / telegraph.total;
        if (telegraph.shape === "line") {
            ctx.lineCap = "round";
            ctx.strokeStyle = "rgba(255, 70, 70, " + (0.15 + 0.4 * progress) + ")";
            ctx.lineWidth = telegraph.width * (0.3 + 0.7 * progress);
            ctx.beginPath();
            ctx.moveTo(telegraph.x, telegraph.y);
            ctx.lineTo(telegraph.x2, telegraph.y2);
            ctx.stroke();
            ctx.lineCap = "butt";
        } else if (telegraph.shape === "arc") {
            ctx.fillStyle = "rgba(255, 90, 60, " + (0.15 + 0.35 * progress) + ")";
            ctx.beginPath();
            ctx.moveTo(telegraph.x, telegraph.y);
            ctx.arc(telegraph.x, telegraph.y, telegraph.radius, telegraph.angle - telegraph.spread, telegraph.angle + telegraph.spread);
            ctx.closePath();
            ctx.fill();
        }
    }
}

// Beams (Lance), slashes (Sweep), drains (Siphon) and charge afterimages
function drawFx(ctx, state) {
    const boss = state.boss;
    for (let i = 0; i < state.fx.length; i++) {
        const fx = state.fx[i];
        const fade = 1 - fx.age / fx.life;
        if (fx.type === "beam") {
            ctx.lineCap = "round";
            ctx.strokeStyle = "rgba(255, 80, 60, " + (0.6 * fade) + ")";
            ctx.lineWidth = fx.width * (1 + 0.5 * (1 - fade));
            ctx.beginPath();
            ctx.moveTo(fx.x, fx.y);
            ctx.lineTo(fx.x2, fx.y2);
            ctx.stroke();
            ctx.strokeStyle = "rgba(255, 240, 220, " + fade + ")";
            ctx.lineWidth = Math.max(2, fx.width * 0.25 * fade);
            ctx.beginPath();
            ctx.moveTo(fx.x, fx.y);
            ctx.lineTo(fx.x2, fx.y2);
            ctx.stroke();
            ctx.lineCap = "butt";
        } else if (fx.type === "slash") {
            ctx.strokeStyle = "rgba(255, 220, 200, " + fade + ")";
            ctx.lineWidth = 3;
            const sweep = fx.spread * 2 * Math.min(1, fx.age / fx.life * 2);
            ctx.beginPath();
            ctx.arc(fx.x, fx.y, fx.radius, fx.angle - fx.spread, fx.angle - fx.spread + sweep);
            ctx.stroke();
            ctx.strokeStyle = "rgba(255, 120, 90, " + (0.5 * fade) + ")";
            ctx.lineWidth = 8;
            ctx.beginPath();
            ctx.arc(fx.x, fx.y, fx.radius - 6, fx.angle - fx.spread, fx.angle - fx.spread + sweep);
            ctx.stroke();
        } else if (fx.type === "drain") {
            const progress = fx.age / fx.life;
            for (let k = 0; k < 6; k++) {
                const t = (progress + k / 6) % 1;
                const px = fx.x + (boss.x - fx.x) * t;
                const py = fx.y + (boss.y - fx.y) * t + Math.sin(t * 9 + k) * 6;
                ctx.fillStyle = "rgba(220, 40, 60, " + (0.8 * fade) + ")";
                ctx.beginPath();
                ctx.arc(px, py, 3, 0, Math.PI * 2);
                ctx.fill();
            }
        } else if (fx.type === "afterimage") {
            ctx.fillStyle = "rgba(200, 40, 60, " + (0.35 * fade) + ")";
            ctx.beginPath();
            ctx.arc(fx.x, fx.y, fx.size / 2, 0, Math.PI * 2);
            ctx.fill();
        }
    }
}

// Seekers, the boss shield, statuses on units, the finisher mark and labels
function drawExtras(ctx, state) {
    const boss = state.boss;

    drawFx(ctx, state);

    for (let i = 0; i < state.seekers.length; i++) {
        const seeker = state.seekers[i];
        // Fading trail
        const trail = seeker.trail || [];
        for (let k = 0; k < trail.length; k++) {
            ctx.fillStyle = "rgba(210, 140, 255, " + (0.05 + 0.3 * k / trail.length) + ")";
            ctx.beginPath();
            ctx.arc(trail[k].x, trail[k].y, 2 + 3 * k / trail.length, 0, Math.PI * 2);
            ctx.fill();
        }
        // The orb sprite, or a plain circle if the art is missing
        if (H().drawAsset(ctx, "seeker_orb", H().effectFrameAt("seeker_orb", state.time), seeker.x, seeker.y)) {
            continue;
        }
        ctx.fillStyle = "#d28cff";
        ctx.beginPath();
        ctx.arc(seeker.x, seeker.y, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "rgba(210, 140, 255, 0.4)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(seeker.x, seeker.y, 8, 0, Math.PI * 2);
        ctx.stroke();
    }

    // Stunned heroes: stars spinning over their heads
    for (let i = 0; i < state.fighters.length; i++) {
        const fighter = state.fighters[i];
        if (!fighter.alive || !(fighter.stunTimer > 0)) continue;
        const headY = fighter.y - 22;
        if (!H().drawAsset(ctx, "stagger_stars", H().effectFrameAt("stagger_stars", state.time), fighter.x, headY, { scale: 0.6 })) {
            ctx.fillStyle = "#ffd75a";
            for (let k = 0; k < 3; k++) {
                const angle = state.time * 6 + k * Math.PI * 2 / 3;
                ctx.beginPath();
                ctx.arc(fighter.x + Math.cos(angle) * 9, headY + Math.sin(angle) * 3, 2, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }

    // Chain Hook: a chain from the boss to each hooked unit while they are rooted
    for (let i = 0; i < state.fighters.length; i++) {
        const fighter = state.fighters[i];
        if (!fighter.hook || !fighter.alive) continue;
        const dist = Math.max(1, H().distanceBetween(boss.x, boss.y, fighter.x, fighter.y));
        const links = Math.floor(dist / 9);
        ctx.strokeStyle = "#8a7fa8";
        ctx.lineWidth = 2;
        for (let k = 0; k < links; k++) {
            const t = (k + 0.5) / links;
            const x = boss.x + (fighter.x - boss.x) * t;
            const y = boss.y + (fighter.y - boss.y) * t;
            ctx.beginPath();
            ctx.ellipse(x, y, k % 2 === 0 ? 4 : 2, k % 2 === 0 ? 2 : 4, Math.atan2(fighter.y - boss.y, fighter.x - boss.x), 0, Math.PI * 2);
            ctx.stroke();
        }
        // Root ring at their feet
        ctx.strokeStyle = "rgba(201, 184, 255, 0.8)";
        ctx.beginPath();
        ctx.ellipse(fighter.x, fighter.y + 10, 14, 5, 0, 0, Math.PI * 2);
        ctx.stroke();
    }

    // Stagger meter: a thin yellow bar under the boss
    if (!state.treasure) {
        const barWidth = boss.size + 10;
        const barX = boss.x - barWidth / 2;
        const barY = boss.y + boss.size / 2 + 6;
        let fill = boss.staggerMeter / (boss.maxHp * BL.CONFIG.boss.staggerThreshold);
        if (H().isStaggered(state)) fill = 1;
        if (state.time < boss.staggerImmuneUntil && !H().isStaggered(state)) fill = 0;
        ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
        ctx.fillRect(barX, barY, barWidth, 4);
        ctx.fillStyle = H().isStaggered(state) ? "#fff2a8" : "#ffd75a";
        ctx.fillRect(barX, barY, barWidth * Math.min(1, fill), 4);
    }
    // Stunned: little stars spinning over its head
    const starsY = boss.y - boss.size / 2 - 8;
    if (H().isStaggered(state) && H().drawAsset(ctx, "stagger_stars", H().effectFrameAt("stagger_stars", state.time), boss.x, starsY)) {
        // drawn with the sprite
    } else if (H().isStaggered(state)) {
        ctx.fillStyle = "#ffd75a";
        for (let i = 0; i < 3; i++) {
            const angle = state.time * 5 + i * Math.PI * 2 / 3;
            ctx.beginPath();
            ctx.arc(boss.x + Math.cos(angle) * 18, boss.y - boss.size / 2 - 8 + Math.sin(angle) * 5, 3, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    // Treasure floor: a golden glow around the Hoarder
    if (state.treasure) {
        const pulse = 0.5 + 0.5 * Math.sin(state.time * 6);
        ctx.strokeStyle = "rgba(255, 210, 90, " + (0.4 + 0.5 * pulse) + ")";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(boss.x, boss.y, boss.size / 2 + 8 + 3 * pulse, 0, Math.PI * 2);
        ctx.stroke();
    }

    if (shieldUp(state)) {
        // Hexagon shield that pulses, thinner as it is used up
        const strength = boss.shield.hp / (0.06 * boss.maxHp);
        const pulse = 0.6 + 0.4 * Math.sin(state.time * 8);
        ctx.strokeStyle = "rgba(127, 227, 255, " + (0.35 + 0.5 * pulse * strength) + ")";
        ctx.fillStyle = "rgba(127, 227, 255, " + (0.08 * strength) + ")";
        ctx.lineWidth = 1 + 2 * strength;
        const radius = boss.size / 2 + 12;
        ctx.beginPath();
        for (let k = 0; k <= 6; k++) {
            const angle = Math.PI / 6 + k * Math.PI / 3;
            const px = boss.x + Math.cos(angle) * radius;
            const py = boss.y + Math.sin(angle) * radius;
            if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.fill();
        ctx.stroke();
    }

    for (let i = 0; i < state.fighters.length; i++) {
        const fighter = state.fighters[i];
        if (!fighter.alive) continue;
        const radius = H().MEMBER_RADIUS;
        if (fighter.slowTimer > 0) {
            ctx.strokeStyle = "#6ec1ff";
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(fighter.x, fighter.y, radius + 4, 0, Math.PI * 2);
            ctx.stroke();
        }
        if (fighter.hexTimer > 0) {
            ctx.strokeStyle = "#c58cff";
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(fighter.x, fighter.y, radius + 7, 0, Math.PI * 2);
            ctx.stroke();
        }
    }

    const marked = boss.finisherTarget;
    if (marked && marked.alive && marked.hp < marked.maxHp * 0.45) {
        ctx.strokeStyle = "#ff5a5a";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(marked.x, marked.y, H().MEMBER_RADIUS + 10, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
    }

    const labels = activeLabels(state);
    if (labels.length > 0) {
        ctx.font = "bold 11px sans-serif";
        ctx.textAlign = "left";
        ctx.fillStyle = "rgba(11, 11, 16, 0.75)";
        const text = labels.join("  /  ");
        ctx.fillRect(6, H().TOP_BAR_HEIGHT + 4, ctx.measureText(text).width + 10, 16);
        ctx.fillStyle = "#ffd27a";
        ctx.fillText(text, 11, H().TOP_BAR_HEIGHT + 16);
    }
}

// ---------------------------------------------------------------------------
// Public functions
// ---------------------------------------------------------------------------
BL.BossKit.tempo = tempo;
BL.BossKit.update = update;
BL.BossKit.updateTelegraphs = updateTelegraphs;
BL.BossKit.nearestPoint = nearestPoint;
BL.BossKit.isInside = isInside;
BL.BossKit.focusReport = focusReport;
BL.BossKit.activeLabels = activeLabels;
BL.BossKit.drawTelegraphs = drawTelegraphs;
BL.BossKit.drawExtras = drawExtras;

})();
