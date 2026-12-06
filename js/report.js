// report.js
// Turns a fight result into readable lines for the "Battle report", and keeps
// a short history of the run. No game rules in here.

window.BL = window.BL || {};

BL.Report = {};

(function () {

function roleLabel(role) {
    const roleData = BL.CONFIG.roles[role];
    return roleData ? roleData.label : role;
}

function skillLabel(skillName) {
    if (skillName === "shockwave") return "Area attack";
    const skill = BL.CONFIG.bossSkills[skillName];
    return skill ? skill.label : skillName;
}

function round(value) {
    return Math.round(value);
}

// Lines for the battle report, built only from what actually happened
BL.Report.buildLines = function (result, party) {
    const lines = [];

    // Who did the most (fitness is role-relative, so it is fair across roles)
    let mvp = null;
    for (let i = 0; i < party.length; i++) {
        if (result.members[party[i].id] && (!mvp || party[i].fitness > mvp.fitness)) {
            mvp = party[i];
        }
    }
    if (mvp) {
        lines.push("Best performer: " + mvp.name + " (" + roleLabel(mvp.role) + "), fitness " + mvp.fitness + ".");
    }

    // How the fight ended
    if (!result.won) {
        lines.push("Your party was wiped with the boss on " + round(result.bossHpLeft / result.bossMaxHp * 100) + "% health.");
    }

    // Deaths, in order
    const deaths = [];
    for (const id in result.stats) {
        if (result.stats[id].died) {
            deaths.push({ name: result.members[id].name, role: result.members[id].role, time: result.stats[id].timeAlive });
        }
    }
    deaths.sort(function (a, b) { return a.time - b.time; });
    for (let i = 0; i < deaths.length; i++) {
        lines.push(deaths[i].name + " (" + roleLabel(deaths[i].role) + ") fell at " + round(deaths[i].time) + " s.");
    }

    // Boss events (phases, finisher, tactic changes, revives)
    const events = result.events || [];
    for (let i = 0; i < events.length; i++) {
        lines.push("At " + events[i].time + " s: " + events[i].text + ".");
    }

    // Who the boss focused, and whether it paid off
    const focus = result.focusReport;
    if (focus) {
        let verdict = "";
        if (focus.failed) verdict = " It did not pay off: they survived most of the fight.";
        if (focus.worked) verdict = " It paid off: they fell early.";
        lines.push("The boss spent " + round(focus.share * 100) + "% of its attention on your " + roleLabel(focus.role) + "s." + verdict);
    }

    // Boss skills
    const skillParts = [];
    for (const skillName in result.skillStats) {
        const info = result.skillStats[skillName];
        if (info.casts > 0) {
            skillParts.push(skillLabel(skillName) + " x" + info.casts + " (" + info.hits + " hits)");
        }
    }
    if (skillParts.length > 0) {
        lines.push("Boss skills: " + skillParts.join(", ") + ".");
    }

    // Boss traits that did something
    const effects = result.traitEffects || {};
    const traitNames = BL.CONFIG.bossTraits;
    if (effects.thick > 1) lines.push(traitNames.thick.label + " absorbed " + round(effects.thick) + " ranged damage.");
    if (effects.rend > 1) lines.push(traitNames.rend.label + " added " + round(effects.rend) + " damage against your Tanks.");
    if (effects.hex > 0) lines.push(traitNames.hex.label + " silenced your units " + effects.hex + " times.");
    if (effects.blood > 1) lines.push(traitNames.blood.label + " healed the boss for " + round(effects.blood) + ".");
    if (effects.thorns > 1) lines.push(traitNames.thorns.label + " reflected " + round(effects.thorns) + " damage to your melee units.");
    if (effects.overclock > 0.5) lines.push(traitNames.overclock.label + " was active for " + effects.overclock.toFixed(1) + " s.");
    if (effects.barrier > 1) lines.push("Its shields absorbed " + round(effects.barrier) + " damage.");
    if (effects.siphon > 1) lines.push("Siphon restored " + round(effects.siphon) + " health to the boss.");
    if (effects.execute > 1) lines.push("Its finishing pressure added " + round(effects.execute) + " damage against wounded units.");

    // Combos and staggers
    if (result.combos > 0) lines.push("The boss chained " + result.combos + " combo(s).");
    if (result.stuns > 0) lines.push("Your heroes were stunned " + result.stuns + " time(s).");
    if (result.hooks > 0) lines.push("Chain Hook dragged your units in " + result.hooks + " time(s).");
    if (result.staggers > 0) lines.push("Your burst damage staggered the boss " + result.staggers + " time(s).");

    // Your skills
    const partySkills = result.partySkillEvents || {};
    if (partySkills.revive > 0) lines.push("Revive brought back " + partySkills.revive + " unit(s).");
    if (partySkills.strike > 0) lines.push("Power Strike landed " + partySkills.strike + " times.");
    if (partySkills.lifesteal > 1) lines.push("Lifesteal healed " + round(partySkills.lifesteal) + ".");
    if (partySkills.poison > 1) lines.push("Poison Tip dealt " + round(partySkills.poison) + " damage.");
    if (partySkills.aura > 1) lines.push("Mending Aura healed " + round(partySkills.aura) + ".");
    if (partySkills.bulwark > 0) lines.push("Bulwark softened " + partySkills.bulwark + " hits.");

    // Dodging
    let dodges = 0;
    let bestDodger = null;
    let bestDodges = 0;
    for (const id in result.stats) {
        const count = result.stats[id].dodges || 0;
        dodges += count;
        if (count > bestDodges) {
            bestDodges = count;
            bestDodger = result.members[id].name;
        }
    }
    if (dodges > 0) {
        lines.push("Your party stepped out of " + dodges + " telegraphs (" + bestDodger + " most often, " + bestDodges + ").");
    }

    return lines;
};

// Numbers for the arms-race chart: how fit each side was this fight, and where
// a few boss genes stand (0..1 of their range) after it evolved
function armsRacePoint(result, party, evolution) {
    let fitnessSum = 0;
    let fought = 0;
    for (let i = 0; i < party.length; i++) {
        if (result.members[party[i].id]) {
            fitnessSum += party[i].fitness;
            fought += 1;
        }
    }
    const point = { partyFitness: fought > 0 ? fitnessSum / fought : 0, bossFitness: 0, genes: {} };
    if (evolution && evolution.before.length > 0) {
        point.bossFitness = evolution.before[0].fitness;
        const tracked = ["targetHealer", "targetLowHp", "aggression", "aoeSize"];
        for (let t = 0; t < tracked.length; t++) {
            const geneName = tracked[t];
            const info = BL.CONFIG.bossGenes[geneName];
            let sum = 0;
            for (let i = 0; i < evolution.after.length; i++) {
                sum += (evolution.after[i].genes[geneName] - info.min) / (info.max - info.min);
            }
            point.genes[geneName] = sum / evolution.after.length;
        }
    }
    return point;
}

// One history entry per fight
BL.Report.historyEntry = function (result, party, bossChanges, trainingLines, evolution) {
    const fell = [];
    for (const id in result.stats) {
        if (result.stats[id].died) {
            fell.push(result.members[id].name);
        }
    }
    let highestGeneration = 1;
    for (let i = 0; i < party.length; i++) {
        highestGeneration = Math.max(highestGeneration, party[i].generation);
    }
    return {
        level: result.level,
        bossName: result.bossName,
        won: result.won,
        duration: Math.round(result.duration),
        fell: fell,
        generation: highestGeneration,
        bossChanges: (bossChanges || []).slice(0, 3),
        training: trainingLines || [],
        arms: armsRacePoint(result, party, evolution)
    };
};

})();
