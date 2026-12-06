// boss.js
// The boss population. Each "pattern" is one genome that controls how the boss
// moves, aims and picks targets. After every fight the patterns are evolved with
// a genetic algorithm, and the evolution is nudged ("guided") by what the boss
// observed about the player's party.

window.BL = window.BL || {};

BL.Boss = {};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

// Old saves may miss genes that were added later (like useHook): give those a random value
BL.Boss.fillMissingGenes = function (population) {
    for (let i = 0; i < population.length; i++) {
        for (const geneName in BL.CONFIG.bossGenes) {
            if (population[i].genes[geneName] === undefined) {
                const geneInfo = BL.CONFIG.bossGenes[geneName];
                population[i].genes[geneName] = BL.rand(geneInfo.min, geneInfo.max);
            }
        }
    }
};

// Make one random pattern. Every gene listed in CONFIG.bossGenes gets a random value.
function bossRandomPattern() {
    const genes = {};
    for (const geneName in BL.CONFIG.bossGenes) {
        const geneInfo = BL.CONFIG.bossGenes[geneName];
        genes[geneName] = BL.rand(geneInfo.min, geneInfo.max);
    }
    bossFixWholeNumbers(genes);

    return {
        id: BL.newId(),
        generation: 1,
        genes: genes,
        traits: [],          // boss traits this pattern carries (see CONFIG.bossTraits)
        fitness: 0,
        timeInControl: 0
    };
}

// How many boss traits a pattern may carry at this level
function bossTraitSlots(level) {
    let slots = 0;
    const steps = BL.CONFIG.boss.traitSlots;
    for (let i = 0; i < steps.length; i++) {
        if (level >= steps[i].level) {
            slots = steps[i].slots;
        }
    }
    return slots;
}

// Some genes only make sense as whole numbers (you can't fire 2.4 shots).
function bossFixWholeNumbers(genes) {
    if (genes.burstCount !== undefined) {
        genes.burstCount = Math.round(genes.burstCount);
    }
}

// Size of a gene's allowed range (max - min).
function bossGeneRange(geneName) {
    const geneInfo = BL.CONFIG.bossGenes[geneName];
    return geneInfo.max - geneInfo.min;
}

// Distance between two points.
function bossDistance(a, b) {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
}

// Format a number with a sensible amount of decimals for the gene's range.
function bossFormatAmount(value, range) {
    if (range <= 1) return value.toFixed(2);
    if (range <= 10) return value.toFixed(1);
    return value.toFixed(0);
}

// Put a "+" in front of positive numbers.
function bossSigned(text, value) {
    if (value > 0) return "+" + text;
    return text;
}

// ---------------------------------------------------------------------------
// createPopulation
// ---------------------------------------------------------------------------

BL.Boss.createPopulation = function (level) {
    const population = [];
    for (let i = 0; i < BL.CONFIG.boss.populationSize; i++) {
        population.push(bossRandomPattern());
    }
    return population;
};

// ---------------------------------------------------------------------------
// observe: turn a battle result into a few simple numbers about the player's style
// ---------------------------------------------------------------------------

BL.Boss.observe = function (battleResult) {
    const stats = battleResult.stats || {};
    const members = battleResult.members || {};
    const samples = battleResult.positionsSamples || [];

    // 1. Who dealt the most damage? Also add up totals for the shares below.
    let topDamageId = null;
    let topDamageRole = null;
    let topDamage = 0;
    let totalDamage = 0;
    let totalHealing = 0;
    let rangedDamage = 0;

    for (const id in stats) {
        const memberStats = stats[id];
        const damage = memberStats.damageDealt || 0;
        const healing = memberStats.healingDone || 0;
        totalDamage = totalDamage + damage;
        totalHealing = totalHealing + healing;

        const member = members[id];
        if (member && member.range > BL.CONFIG.rangedThreshold) {
            rangedDamage = rangedDamage + damage;
        }

        if (damage > topDamage) {
            topDamage = damage;
            topDamageId = id;
            topDamageRole = member ? member.role : null;
        }
    }

    // 2. Healer share: how much of the party's output was healing (0..1).
    let healerShare = 0;
    if (totalHealing + totalDamage > 0) {
        healerShare = totalHealing / (totalHealing + totalDamage);
    }

    // 3. Ranged share: how much of the damage came from long-range members (0..1).
    let rangedShare = 0;
    if (totalDamage > 0) {
        rangedShare = rangedDamage / totalDamage;
    }

    // 4. Party spread: average distance between every pair of alive members,
    //    averaged over all position samples. Samples with < 2 members are skipped.
    let distanceSum = 0;
    let pairCount = 0;
    for (let s = 0; s < samples.length; s++) {
        const sample = samples[s];
        if (!sample || sample.length < 2) continue;
        for (let i = 0; i < sample.length; i++) {
            for (let j = i + 1; j < sample.length; j++) {
                distanceSum = distanceSum + bossDistance(sample[i], sample[j]);
                pairCount = pairCount + 1;
            }
        }
    }
    let partySpread = 0;
    if (pairCount > 0) {
        partySpread = distanceSum / pairCount;
    }

    // 5. Survivors on low HP: fraction of surviving members below half HP (0..1).
    let survivors = 0;
    let lowHpSurvivors = 0;
    for (const id in members) {
        const member = members[id];
        const died = stats[id] ? stats[id].died : false;
        if (died || member.hpLeft <= 0) continue;
        survivors = survivors + 1;
        if (member.maxHp > 0 && member.hpLeft / member.maxHp < 0.5) {
            lowHpSurvivors = lowHpSurvivors + 1;
        }
    }
    let survivorsLowHp = 0;
    if (survivors > 0) {
        survivorsLowHp = lowHpSurvivors / survivors;
    }

    // 6. Tank share: how much of the boss's damage the tanks soaked (0..1).
    let tankTaken = 0;
    let totalTaken = 0;
    let warriorDamage = 0;
    let deaths = 0;
    for (const id in stats) {
        const member = members[id];
        const taken = stats[id].damageTaken || 0;
        totalTaken = totalTaken + taken;
        if (member && BL.CONFIG.roles[member.role] && BL.CONFIG.roles[member.role].ai === "tank") {
            tankTaken = tankTaken + taken;
        }
        if (member && BL.CONFIG.roles[member.role] && BL.CONFIG.roles[member.role].ai === "melee") {
            warriorDamage = warriorDamage + (stats[id].damageDealt || 0);
        }
        if (stats[id].died) {
            deaths = deaths + 1;
        }
    }
    let tankShare = 0;
    if (totalTaken > 0) {
        tankShare = tankTaken / totalTaken;
    }
    let meleeShare = 0;
    if (totalDamage > 0) {
        meleeShare = warriorDamage / totalDamage;
    }

    return {
        tankShare: tankShare,
        meleeShare: meleeShare,
        deaths: deaths,
        won: battleResult.won,
        duration: battleResult.duration || 0,
        skillStats: battleResult.skillStats || {},
        focusReport: battleResult.focusReport || null,
        topDamageRole: topDamageRole,
        topDamageId: topDamageId,
        partySpread: partySpread,
        healerShare: healerShare,
        rangedShare: rangedShare,
        survivorsLowHp: survivorsLowHp,
        // Extra (not required by the contract): kept so evolve() can fall back
        // on these numbers if the battle didn't write fitness onto the patterns.
        patternResults: battleResult.patternResults || []
    };
};

// ---------------------------------------------------------------------------
// Guided mutation bias rules
// ---------------------------------------------------------------------------
// Each rule looks at the observations and says "push this gene up (+) or
// down (-)". Bias values are between -1 and +1. This is the ONLY place where
// gene names are written by hand. Genes that are not in CONFIG.bossGenes are
// skipped, so the designer can remove genes safely.
//
//  Observation                       -> Gene bias
//  party stands close together       -> aoeSize +, targetClustered +
//  party stands far apart            -> aoeSize -, targetClustered -
//  lots of healing (healerShare)     -> targetHealer +
//  most damage is ranged             -> moveSpeed +, aggression +, preferredDistance -, projectileSpeed +
//  most damage is melee              -> preferredDistance +, targetNearest +
//  top damage dealer exists          -> targetHighDamage +  (targetHealer + if that role is a healer)
//  survivors left on low HP          -> targetLowHp +
//  most damage is ranged             -> useHook + (drag them in)
// ---------------------------------------------------------------------------

const BOSS_TIGHT_SPREAD = 200;   // px: average distance we call "neutral"
const BOSS_HEALER_NEUTRAL = 0.1; // healing share below this pushes targetHealer down

BL.Boss.computeBias = function (observations) {
    const bias = {};

    // Add an amount to a gene's bias (only if that gene exists in config).
    function push(geneName, amount) {
        if (BL.CONFIG.bossGenes[geneName] === undefined) return;
        if (bias[geneName] === undefined) bias[geneName] = 0;
        bias[geneName] = bias[geneName] + amount;
    }

    // Rule 1: party spread. tightness is +1 when everyone stands on one spot,
    // 0 at the neutral distance and -1 when spread twice as wide as neutral.
    if (observations.partySpread > 0) {
        const tightness = BL.clamp((BOSS_TIGHT_SPREAD - observations.partySpread) / BOSS_TIGHT_SPREAD, -1, 1);
        push("aoeSize", tightness);
        push("targetClustered", tightness);
    }

    // If the party dealt no damage and did no healing, rules 2 and 3 have
    // nothing to go on, so they are skipped (no fake "all melee" signal).
    const partyDidSomething = observations.topDamageRole || observations.healerShare > 0;

    // Rule 2: heavy healing -> go after the healers.
    if (partyDidSomething) {
        const healerPush = BL.clamp((observations.healerShare - BOSS_HEALER_NEUTRAL) / 0.3, -1, 1);
        push("targetHealer", healerPush);
    }

    // Rule 3: ranged vs melee damage. +1 = all ranged, -1 = all melee.
    if (observations.topDamageRole) {
        const rangedPush = BL.clamp((observations.rangedShare - 0.5) * 2, -1, 1);
        push("moveSpeed", rangedPush);
        push("aggression", rangedPush);
        push("projectileSpeed", rangedPush * 0.5);
        push("preferredDistance", -rangedPush);
        push("useHook", rangedPush);
        if (rangedPush < 0) {
            push("targetNearest", -rangedPush * 0.5);
        }
    }

    // Rule 4: someone stood out on damage -> raise the matching target weight.
    if (observations.topDamageRole) {
        push("targetHighDamage", 0.5);
        const roleInfo = BL.CONFIG.roles[observations.topDamageRole];
        if (roleInfo && roleInfo.ai === "healer") {
            push("targetHealer", 0.5);
        }
    }

    // Rule 5: wounded survivors -> finish them off next time.
    push("targetLowHp", observations.survivorsLowHp);

    // Rule 6: tanks soaked most hits -> stop chasing one unit, pick off weaker ones.
    if (observations.tankShare > 0.45) {
        const tankPush = BL.clamp((observations.tankShare - 0.45) / 0.3, 0, 1);
        push("persistence", -tankPush);
        push("targetLowHp", tankPush * 0.5);
    }

    // Rule 7: skills that landed many hits per cast get used more, weak ones less.
    const skillStats = observations.skillStats || {};
    let rateSum = 0;
    let rateCount = 0;
    for (const skillName in skillStats) {
        const info = skillStats[skillName];
        const skill = BL.CONFIG.bossSkills[skillName];
        if (!skill || !skill.gene || info.casts < 2 || skill.damage <= 0) continue;
        rateSum = rateSum + info.hits / info.casts;
        rateCount = rateCount + 1;
    }
    if (rateCount >= 2) {
        const averageRate = rateSum / rateCount;
        for (const skillName in skillStats) {
            const info = skillStats[skillName];
            const skill = BL.CONFIG.bossSkills[skillName];
            if (!skill || !skill.gene || info.casts < 2 || skill.damage <= 0) continue;
            const rate = info.hits / info.casts;
            push(skill.gene, BL.clamp((rate - averageRate) / Math.max(averageRate, 0.5), -1, 1));
        }
    }

    // Rule 8: if it hunted one role hard and that role barely fell, the hunt
    // failed: change tactics faster next time. If the hunt worked, keep at it.
    if (observations.focusReport) {
        if (observations.focusReport.failed) {
            push("adaptability", 0.6);
            push("persistence", -0.3);
        } else if (observations.focusReport.worked) {
            push("persistence", 0.4);
        }
    }

    // Rule 9: lots of ranged damage -> lead shots against moving archers.
    if (observations.topDamageRole && observations.rangedShare > 0.5) {
        push("leadShots", (observations.rangedShare - 0.5) * 2);
    }

    // Keep every bias between -1 and +1.
    for (const geneName in bias) {
        bias[geneName] = BL.clamp(bias[geneName], -1, 1);
    }
    return bias;
};

// Which boss trait the observations call for (or null). Mutation favours it,
// but selection still decides whether patterns carrying it survive.
BL.Boss.preferredTrait = function (observations) {
    const options = [];
    if (observations.topDamageRole && observations.rangedShare > 0.55) options.push({ id: "thick", strength: observations.rangedShare });
    if (observations.tankShare > 0.5) options.push({ id: "rend", strength: observations.tankShare });
    if (observations.healerShare > 0.25) options.push({ id: "hex", strength: observations.healerShare * 2 });
    if (observations.meleeShare > 0.4) options.push({ id: "thorns", strength: observations.meleeShare });
    if (observations.deaths >= 2) options.push({ id: "blood", strength: 0.4 + observations.deaths * 0.1 });
    if (observations.won === true && observations.deaths === 0 && observations.duration < 40) options.push({ id: "overclock", strength: 0.6 });
    if (options.length === 0) return null;
    options.sort(function (a, b) { return b.strength - a.strength; });
    return options[0].id;
};

// ---------------------------------------------------------------------------
// GA steps
// ---------------------------------------------------------------------------

// Fitness: damage per second while in control, so short turns are fair.
function bossScore(pattern) {
    return pattern.fitness / Math.max(pattern.timeInControl, 1);
}

// If the battle reported pattern results but did not write them onto the
// patterns themselves, copy them over so the scores are correct.
function bossApplyPatternResults(population, patternResults) {
    if (!patternResults || patternResults.length === 0) return;
    for (let i = 0; i < population.length; i++) {
        const pattern = population[i];
        if (pattern.timeInControl > 0) continue;   // battle already filled it in
        for (let r = 0; r < patternResults.length; r++) {
            if (patternResults[r].id === pattern.id) {
                pattern.fitness = patternResults[r].damage || 0;
                pattern.timeInControl = patternResults[r].time || 0;
            }
        }
    }
}

// Tournament selection: pick a few random patterns, the best one wins.
function bossTournament(pool) {
    const size = Math.max(1, BL.CONFIG.boss.tournamentSize);
    let winner = BL.pick(pool);
    for (let i = 1; i < size; i++) {
        const challenger = BL.pick(pool);
        if (bossScore(challenger) > bossScore(winner)) {
            winner = challenger;
        }
    }
    return winner;
}

// Uniform crossover: each gene is copied from parent A or parent B (50/50).
function bossCrossover(parentA, parentB) {
    const genes = {};
    for (const geneName in BL.CONFIG.bossGenes) {
        if (BL.chance(0.5)) {
            genes[geneName] = parentA.genes[geneName];
        } else {
            genes[geneName] = parentB.genes[geneName];
        }
    }
    // Boss traits: a trait both parents carry is almost always passed on,
    // a trait only one parent carries passes half the time.
    const traitsA = parentA.traits || [];
    const traitsB = parentB.traits || [];
    const traits = [];
    const allTraits = traitsA.concat(traitsB);
    for (let i = 0; i < allTraits.length; i++) {
        const id = allTraits[i];
        if (traits.indexOf(id) !== -1) continue;
        const both = traitsA.indexOf(id) !== -1 && traitsB.indexOf(id) !== -1;
        if (BL.chance(both ? 0.9 : 0.5)) {
            traits.push(id);
        }
    }

    return {
        id: BL.newId(),
        generation: Math.max(parentA.generation, parentB.generation) + 1,
        genes: genes,
        traits: traits,
        fitness: 0,
        timeInControl: 0
    };
}

// Boss trait mutation: sometimes a new trait appears. The trait the boss's
// observations call for is the likeliest one, but any trait can appear.
// A pattern never carries more traits than the level allows.
function bossMutateTraits(pattern, preferredTrait, level) {
    const slots = bossTraitSlots(level);
    if (slots === 0) {
        pattern.traits = [];
        return;
    }
    if (BL.chance(BL.CONFIG.boss.traitMutationChance)) {
        const missing = [];
        for (const id in BL.CONFIG.bossTraits) {
            if (pattern.traits.indexOf(id) === -1) missing.push(id);
        }
        if (missing.length > 0) {
            let newTrait = BL.pick(missing);
            if (preferredTrait && missing.indexOf(preferredTrait) !== -1 && BL.chance(0.7)) {
                newTrait = preferredTrait;
            }
            pattern.traits.push(newTrait);
        }
    }
    // Too many: drop random ones until it fits
    while (pattern.traits.length > slots) {
        pattern.traits.splice(BL.randInt(0, pattern.traits.length - 1), 1);
    }
}

// Gaussian mutation with a guided mean.
//   noise std  = gene range * mutationStrength
//   noise mean = bias * gene range * mutationStrength * guidedBias
// So a full bias (+1) with guidedBias 0.5 shifts the average step by half a
// standard deviation: a steady lean, but selection still decides who survives.
function bossMutate(pattern, bias) {
    const strength = BL.CONFIG.boss.mutationStrength;
    const guided = BL.CONFIG.boss.guidedBias;

    for (const geneName in BL.CONFIG.bossGenes) {
        const geneInfo = BL.CONFIG.bossGenes[geneName];
        const range = geneInfo.max - geneInfo.min;

        let value = pattern.genes[geneName];
        if (value === undefined) value = BL.rand(geneInfo.min, geneInfo.max); // gene added later

        // Each gene only mutates with probability mutationRate, so a child keeps
        // most of what it inherited and a mutation is a visible, separate event.
        if (!BL.chance(BL.CONFIG.boss.mutationRate)) {
            pattern.genes[geneName] = value;
            continue;
        }

        let geneBias = 0;
        if (bias[geneName] !== undefined) geneBias = bias[geneName];

        const mean = geneBias * range * strength * guided;
        const noise = BL.gaussian() * range * strength;

        value = value + mean + noise;
        pattern.genes[geneName] = BL.clamp(value, geneInfo.min, geneInfo.max);
    }
    bossFixWholeNumbers(pattern.genes);
}

// Average value of each gene over the whole population.
function bossAverageGenes(population) {
    const averages = {};
    for (const geneName in BL.CONFIG.bossGenes) {
        let sum = 0;
        let count = 0;
        for (let i = 0; i < population.length; i++) {
            const value = population[i].genes[geneName];
            if (value === undefined) continue;
            sum = sum + value;
            count = count + 1;
        }
        averages[geneName] = count > 0 ? sum / count : 0;
    }
    return averages;
}

// How many patterns carry each boss trait
function bossTraitCounts(population) {
    const counts = {};
    for (let i = 0; i < population.length; i++) {
        const traits = population[i].traits || [];
        for (let k = 0; k < traits.length; k++) {
            counts[traits[k]] = (counts[traits[k]] || 0) + 1;
        }
    }
    return counts;
}
BL.Boss.traitCounts = bossTraitCounts;

// ---------------------------------------------------------------------------
// Readable change summary
// ---------------------------------------------------------------------------

// Friendly words for the target weight genes.
function bossTargetDescription(geneName) {
    if (geneName === "targetHealer") {
        // Use the role label from config, e.g. "Healers".
        for (const roleName in BL.CONFIG.roles) {
            if (BL.CONFIG.roles[roleName].ai === "healer") {
                return "your " + BL.CONFIG.roles[roleName].label + "s";
            }
        }
        return "your healers";
    }
    if (geneName === "targetLowHp") return "your wounded members";
    if (geneName === "targetHighDamage") return "your top damage dealer";
    if (geneName === "targetClustered") return "your grouped-up members";
    if (geneName === "targetNearest") return "whoever is closest";
    return null;
}

function bossDescribeChange(geneName, difference) {
    const geneInfo = BL.CONFIG.bossGenes[geneName];
    const range = geneInfo.max - geneInfo.min;
    const amount = bossSigned(bossFormatAmount(difference, range), difference);

    const target = bossTargetDescription(geneName);
    if (target !== null) {
        const moreOrLess = difference > 0 ? "more" : "less";
        return "Boss now focuses " + target + " " + moreOrLess + " (" + amount + ")";
    }

    const upOrDown = difference > 0 ? "went up" : "went down";
    return geneInfo.label + " " + upOrDown + " (" + amount + ")";
}

function bossDescribeChanges(oldAverages, newAverages) {
    const list = [];
    for (const geneName in BL.CONFIG.bossGenes) {
        const difference = newAverages[geneName] - oldAverages[geneName];
        const relative = Math.abs(difference) / bossGeneRange(geneName);
        if (relative < 0.02) continue;   // ignore tiny drifts
        list.push({ geneName: geneName, difference: difference, relative: relative });
    }

    // Biggest relative change first.
    list.sort(function (a, b) {
        return b.relative - a.relative;
    });

    const changes = [];
    for (let i = 0; i < list.length && i < 5; i++) {
        changes.push(bossDescribeChange(list[i].geneName, list[i].difference));
    }
    if (changes.length === 0) {
        changes.push("The boss barely changed its tactics.");
    }
    return changes;
}

// ---------------------------------------------------------------------------
// evolve: make the next generation of boss patterns
// ---------------------------------------------------------------------------

BL.Boss.evolve = function (population, observations, level) {
    observations = observations || {};
    bossApplyPatternResults(population, observations.patternResults);

    const oldAverages = bossAverageGenes(population);
    const bias = BL.Boss.computeBias(observations);

    // Step 1: sort best first (highest damage per second).
    const sorted = population.slice();
    sorted.sort(function (a, b) {
        return bossScore(b) - bossScore(a);
    });

    const newPopulation = [];

    // Step 2: elitism. The best pattern survives unchanged.
    const best = sorted[0];
    newPopulation.push({
        id: best.id,
        generation: best.generation,
        genes: Object.assign({}, best.genes),
        traits: (best.traits || []).slice(),
        fitness: 0,
        timeInControl: 0
    });
    const preferredTrait = BL.Boss.preferredTrait(observations);

    // Step 3: parents come only from the top half.
    const topHalf = sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 2)));

    // A record of this generation for the "Boss evolution" view: who was kept,
    // who could breed, who was culled, and where every child gene came from.
    // Patterns are named by their slot in the fight ("Pattern 3" = the 3rd to take control).
    const labelOf = function (pattern) {
        return "Pattern " + (population.indexOf(pattern) + 1);
    };
    const report = { before: [], after: [] };
    for (let rank = 0; rank < sorted.length; rank++) {
        let status = "culled";
        if (rank === 0) status = "elite";
        else if (rank < topHalf.length) status = "parent";
        report.before.push({
            label: labelOf(sorted[rank]),
            fitness: bossScore(sorted[rank]),
            genes: Object.assign({}, sorted[rank].genes),
            traits: (sorted[rank].traits || []).slice(),
            status: status
        });
    }
    report.after.push({ kind: "elite", parents: [labelOf(best)], genes: Object.assign({}, best.genes),
        traits: (best.traits || []).slice(), sources: {}, mutated: [] });

    // Step 4: fill the rest with children (tournament -> crossover -> guided mutation).
    const targetSize = BL.CONFIG.boss.populationSize;
    while (newPopulation.length < targetSize) {
        const parentA = bossTournament(topHalf);
        let parentB = bossTournament(topHalf);
        // Try not to cross a pattern with itself
        for (let tries = 0; tries < 3 && parentB === parentA && topHalf.length > 1; tries++) {
            parentB = bossTournament(topHalf);
        }
        const child = bossCrossover(parentA, parentB);

        // Which parent each gene came from, then which genes the mutation moved
        const sources = {};
        for (const geneName in child.genes) {
            sources[geneName] = child.genes[geneName] === parentA.genes[geneName] ? "A" : "B";
        }
        const beforeMutation = Object.assign({}, child.genes);

        bossMutate(child, bias);
        bossMutateTraits(child, preferredTrait, (level || 1) + 1);
        newPopulation.push(child);

        const mutated = [];
        for (const geneName in child.genes) {
            const info = BL.CONFIG.bossGenes[geneName];
            if (Math.abs(child.genes[geneName] - beforeMutation[geneName]) > (info.max - info.min) * 0.03) {
                mutated.push(geneName);
            }
        }
        report.after.push({ kind: "child", parents: [labelOf(parentA), labelOf(parentB)], genes: Object.assign({}, child.genes),
            traits: child.traits.slice(), sources: sources, mutated: mutated });
    }

    // Step 5: describe what changed, for the results screen.
    const newAverages = bossAverageGenes(newPopulation);
    const changes = bossDescribeChanges(oldAverages, newAverages);

    // Traits that spread or died out
    const oldCounts = bossTraitCounts(population);
    const newCounts = bossTraitCounts(newPopulation);
    for (const id in BL.CONFIG.bossTraits) {
        const before = oldCounts[id] || 0;
        const after = newCounts[id] || 0;
        const label = BL.CONFIG.bossTraits[id].label;
        if (before === 0 && after > 0) {
            changes.unshift("New trait: " + label + " (" + BL.CONFIG.bossTraits[id].good + ", but " + BL.CONFIG.bossTraits[id].cost + ") in " + after + " of " + newPopulation.length + " patterns");
        } else if (after > before) {
            changes.push(label + " spread to " + after + " of " + newPopulation.length + " patterns");
        } else if (before > 0 && after === 0) {
            changes.push(label + " died out");
        }
    }
    if (preferredTrait && (newCounts[preferredTrait] || 0) === 0 && bossTraitSlots((level || 1) + 1) > 0) {
        changes.push("Mutations now lean toward " + BL.CONFIG.bossTraits[preferredTrait].label + ", if selection lets it survive");
    }
    if (changes.length > 1 && changes[changes.length - 1] === "The boss barely changed its tactics.") {
        changes.pop();
    }

    return { population: newPopulation, changes: changes, report: report };
};

// Fitness used for selection (damage per second while in control), for the UI
BL.Boss.score = function (pattern) {
    return bossScore(pattern);
};

// ---------------------------------------------------------------------------
// bossStats and describePattern
// ---------------------------------------------------------------------------

BL.Boss.bossStats = function (level) {
    const boss = BL.CONFIG.boss;
    const levelsAboveOne = Math.max(0, level - 1);
    let maxHp = boss.baseHp + boss.hpPerLevel * levelsAboveOne + boss.hpGrowth * levelsAboveOne * levelsAboveOne;
    if (BL.Boss.apexRule(level)) {
        maxHp = maxHp * BL.CONFIG.apex.hpMultiplier;
    }
    return {
        maxHp: Math.round(maxHp),
        contactDamage: boss.contactDamage + boss.damagePerLevel * levelsAboveOne,
        projectileDamage: boss.projectileDamage + boss.damagePerLevel * levelsAboveOne
    };
};

// Every CONFIG.apex.every levels the boss is an Apex with one special rule.
// Returns the rule's key ("shrink", "frenzy", "moon") or null.
BL.Boss.apexRule = function (level) {
    const apex = BL.CONFIG.apex;
    if (level % apex.every !== 0) {
        return null;
    }
    const index = (level / apex.every - 1) % apex.order.length;
    return apex.order[index];
};

// The boss's name for a level. After the list runs out the names come back
// with a number: "Gutterling II", "Warden II", ...
BL.Boss.bossName = function (level) {
    const names = BL.CONFIG.boss.names;
    const index = (level - 1) % names.length;
    const round = Math.floor((level - 1) / names.length) + 1;
    const numerals = ["", "", " II", " III", " IV", " V", " VI", " VII", " VIII", " IX", " X"];
    let suffix = " " + round;
    if (round < numerals.length) {
        suffix = numerals[round];
    }
    let name = names[index] + suffix;
    if (BL.Boss.apexRule(level)) {
        name = "Apex " + name;
    }
    return name;
};

// Which sprite sheet a level's boss uses: "boss_" + its name in lower case
// (e.g. "Carrion King" -> "boss_carrion_king"). The art is made by
// tools/make_assets.py; if a sheet is missing the battle uses "boss".
BL.Boss.bossSheet = function (level) {
    const names = BL.CONFIG.boss.names;
    let name = names[(level - 1) % names.length].toLowerCase();
    if (name.indexOf("the ") === 0) {
        name = name.slice(4);
    }
    return "boss_" + name.replace(/ /g, "_");
};

// How the boss adapts to the party's stats (see CONFIG.adapt).
// Extra offense (PWR) gives the boss more health, extra defense (HP) gives it
// more damage. Returns { hpMultiplier, damageMultiplier, offenseExtra, defenseExtra }.
BL.Boss.adaptToParty = function (party, level) {
    const settings = BL.CONFIG.adapt;
    let offense = 0;
    let defense = 0;
    for (let i = 0; i < party.length; i++) {
        if (party[i].alive === false) continue;
        offense = offense + party[i].traits.power;
        defense = defense + party[i].traits.hp;
    }
    const expectedOffense = settings.offenseBase + settings.offensePerLevel * (level - 1);
    const expectedDefense = settings.defenseBase + settings.defensePerLevel * (level - 1);
    const offenseExtra = Math.max(0, offense / expectedOffense - 1);
    const defenseExtra = Math.max(0, defense / expectedDefense - 1);
    return {
        offenseExtra: offenseExtra,
        defenseExtra: defenseExtra,
        hpMultiplier: 1 + Math.min(settings.maxBonus, offenseExtra * settings.share),
        damageMultiplier: 1 + Math.min(settings.maxBonus, defenseExtra * settings.share)
    };
};

// Scouting report for the next fight: what the boss population looks like now.
// Returns readable lines. Uses population averages, so it is a forecast, not a promise.
BL.Boss.scout = function (population, level) {
    const lines = [];
    const stats = BL.Boss.bossStats(level);
    lines.push("Health " + stats.maxHp + ", shots hit for about " + Math.round(stats.projectileDamage) + ".");

    const apex = BL.Boss.apexRule(level);
    if (apex) {
        const rule = BL.CONFIG.apex.rules[apex];
        lines.push("APEX: " + rule.label + ". " + rule.text + ".");
    }

    // New skills this level
    const kit = BL.Boss.kit(level);
    const newSkills = [];
    for (let i = 0; i < kit.length; i++) {
        if (BL.CONFIG.bossSkills[kit[i]].level === level) {
            newSkills.push(BL.CONFIG.bossSkills[kit[i]].label);
        }
    }
    if (newSkills.length > 0) {
        lines.push("New skill: " + newSkills.join(", ") + ".");
    }

    // Average genes across the population
    const averages = bossAverageGenes(population);

    // Favourite skill in its kit
    let favourite = null;
    for (let i = 0; i < kit.length; i++) {
        const gene = BL.CONFIG.bossSkills[kit[i]].gene;
        if (gene && averages[gene] !== undefined && (!favourite || averages[gene] > averages[favourite.gene])) {
            favourite = { name: kit[i], gene: gene };
        }
    }
    if (favourite && averages[favourite.gene] > 1.05) {
        lines.push("Favours " + BL.CONFIG.bossSkills[favourite.name].label + " (" + averages[favourite.gene].toFixed(2) + "x as likely).");
    }

    // Who it is likely to hunt
    const targets = [
        { gene: "targetHealer", text: "your Healers" },
        { gene: "targetLowHp", text: "wounded units" },
        { gene: "targetHighDamage", text: "your top damage dealer" },
        { gene: "targetClustered", text: "grouped-up units" },
        { gene: "targetNearest", text: "whoever is closest" }
    ];
    let hunt = targets[0];
    for (let i = 1; i < targets.length; i++) {
        if ((averages[targets[i].gene] || 0) > (averages[hunt.gene] || 0)) {
            hunt = targets[i];
        }
    }
    lines.push("Likely to hunt " + hunt.text + ".");

    // Aim and area
    if (averages.leadShots !== undefined && averages.leadShots > 0.55) {
        lines.push("Leads its shots: keep moving targets unpredictable.");
    }
    if (averages.aoeSize !== undefined && averages.aoeSize > 80) {
        lines.push("Big area attacks: spread out.");
    }

    // Traits in the population
    const counts = bossTraitCounts(population);
    const traitParts = [];
    for (const id in counts) {
        traitParts.push(BL.CONFIG.bossTraits[id].label + " (" + counts[id] + "/" + population.length + ")");
    }
    if (traitParts.length > 0) {
        lines.push("Traits: " + traitParts.join(", ") + ".");
    }
    return lines;
};

// The skills the boss can use at this level
BL.Boss.kit = function (level) {
    const kit = [];
    for (const skillName in BL.CONFIG.bossSkills) {
        if (level >= BL.CONFIG.bossSkills[skillName].level) {
            kit.push(skillName);
        }
    }
    return kit;
};

BL.Boss.traitSlots = bossTraitSlots;

BL.Boss.describePattern = function (pattern) {
    const genes = pattern.genes;
    const parts = ["G" + pattern.generation];

    if (genes.attackRate !== undefined) parts.push("rate " + genes.attackRate.toFixed(1) + "/s");
    if (genes.burstCount !== undefined) parts.push("burst " + genes.burstCount);
    if (genes.aoeSize !== undefined) parts.push("aoe " + genes.aoeSize.toFixed(0));

    // Which target weight is strongest?
    let bestTarget = null;
    let bestWeight = -1;
    for (const geneName in genes) {
        if (bossTargetDescription(geneName) === null) continue;
        if (genes[geneName] > bestWeight) {
            bestWeight = genes[geneName];
            bestTarget = geneName;
        }
    }
    if (bestTarget !== null) {
        parts.push("focus: " + BL.CONFIG.bossGenes[bestTarget].label.toLowerCase());
    }

    return parts.join("  ");
};
