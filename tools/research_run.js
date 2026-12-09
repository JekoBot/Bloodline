// research_run.js
// Runs the game's genetic algorithms with no browser and saves the data for
// the research write-up (research/ga-experiments.md).
//
//   node tools/research_run.js            (from the project root)
//   node tools/research_run.js 5          (fewer seeds, for a quick check)
//
// It loads the real game files (config, party, boss, battle, ...), so the
// numbers come from the same code you play. Fights use the battle's headless
// mode (BL.Battle.simulateHeadless): same rules, no drawing.
//
// Two experiments, each with an EVOLVING boss and a FROZEN boss (the same
// starting patterns, but BL.Boss.evolve is never called). Both arms of a seed
// start from the same random seed, so they get the same party and boss.
//
//  1. Fixed party: the same starter party fights the same level again and
//     again, fully healed each time, with no breeding or training.
//     Question: does the boss's fitness rise against a party that stays the same?
//
//  2. Full runs: a scripted player plays whole runs (breeding, training,
//     rewards, cap upgrades). Question: does the evolving boss keep up with a
//     party that improves, compared with a boss that does not evolve?
//
// Output (research/data/):
//   fixed_party.csv   one row per fight of experiment 1
//   full_runs.csv     one row per fight of experiment 2
//   runs_summary.csv  one row per run of experiment 2
//   summary.json      averages used in the write-up, and the settings used

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const OUT_DIR = path.join(ROOT, "research", "data");

// ---------- Settings ----------
const SEEDS = Number(process.argv[2]) || 30;   // runs per arm
const FIXED_LEVEL = 2;                         // level used in experiment 1
const FIXED_GENERATIONS = 40;                  // fights per seed in experiment 1
const MAX_FIGHTS = 70;                         // a full run stops after this many fights
const ARMS = ["evolving", "frozen"];

// ---------- Seeded random numbers ----------
// The game uses Math.random everywhere, so we swap it for a seeded generator
// (mulberry32). Same seed = same run, every time.
let randomState = 1;
function seedRandom(seed) {
    randomState = seed >>> 0;
}
Math.random = function () {
    randomState = (randomState + 0x6D2B79F5) >>> 0;
    let t = randomState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// ---------- Load the game ----------
global.window = global;
const GAME_FILES = ["config", "random", "party", "boss", "assets_data", "assets", "battle", "bossKit", "report"];
for (let i = 0; i < GAME_FILES.length; i++) {
    const file = path.join(ROOT, "js", GAME_FILES[i] + ".js");
    vm.runInThisContext(fs.readFileSync(file, "utf8"), { filename: file });
}
const BL = global.BL;

// ---------- Small helpers ----------

function round(value, places) {
    const factor = Math.pow(10, places);
    return Math.round(value * factor) / factor;
}

function average(list) {
    if (list.length === 0) return 0;
    let sum = 0;
    for (let i = 0; i < list.length; i++) sum += list[i];
    return sum / list.length;
}

function countAlive(party) {
    let count = 0;
    for (let i = 0; i < party.length; i++) {
        if (party[i].alive) count++;
    }
    return count;
}

function totalTrait(party, key) {
    let sum = 0;
    for (let i = 0; i < party.length; i++) sum += party[i].traits[key];
    return sum;
}

// Damage per second the boss dealt this fight (the boss GA's own fitness signal)
function bossDps(result) {
    let damage = 0;
    for (const id in result.stats) damage += result.stats[id].damageTaken;
    return damage / Math.max(result.duration, 1);
}

// Best and mean damage per second of the patterns that took control
function patternScores(result) {
    const scores = [];
    for (let i = 0; i < result.patternResults.length; i++) {
        const pattern = result.patternResults[i];
        if (pattern.time > 1) scores.push(pattern.damage / pattern.time);
    }
    if (scores.length === 0) return { best: 0, mean: 0 };
    return { best: Math.max.apply(null, scores), mean: average(scores) };
}

// How different the boss patterns are from each other: the average, over all
// genes, of the standard deviation scaled to the gene's range (0 = all the same)
function geneDiversity(population) {
    const spreads = [];
    for (const geneName in BL.CONFIG.bossGenes) {
        const info = BL.CONFIG.bossGenes[geneName];
        const values = [];
        for (let i = 0; i < population.length; i++) {
            values.push((population[i].genes[geneName] - info.min) / (info.max - info.min));
        }
        const mean = average(values);
        let variance = 0;
        for (let i = 0; i < values.length; i++) variance += (values[i] - mean) * (values[i] - mean);
        spreads.push(Math.sqrt(variance / values.length));
    }
    return average(spreads);
}

function geneMean(population, geneName) {
    const values = [];
    for (let i = 0; i < population.length; i++) values.push(population[i].genes[geneName]);
    return average(values);
}

// The genes we follow over time in the CSVs
const TRACKED_GENES = ["aggression", "attackRate", "preferredDistance", "targetHealer", "targetLowHp", "targetNearest"];

function toCsv(rows) {
    if (rows.length === 0) return "";
    const columns = Object.keys(rows[0]);
    const lines = [columns.join(",")];
    for (let i = 0; i < rows.length; i++) {
        const cells = [];
        for (let c = 0; c < columns.length; c++) cells.push(rows[i][columns[c]]);
        lines.push(cells.join(","));
    }
    return lines.join("\n") + "\n";
}

// Reset the shared party state a new run needs (main.js does this in startNewRun)
function resetRunGlobals(caps, skills) {
    BL.Party.caps = caps;
    BL.Party.unlockedSkills = skills;
    BL.nextIdNumber = 1;
}

// ---------------------------------------------------------------------------
// Experiment 1: fixed party, same level, many generations
// ---------------------------------------------------------------------------

function runFixedParty(seed, arm) {
    seedRandom(seed * 1000 + 17);
    resetRunGlobals({}, []);
    const party = BL.Party.starterParty();
    let population = BL.Boss.createPopulation(FIXED_LEVEL);
    const rows = [];

    for (let generation = 1; generation <= FIXED_GENERATIONS; generation++) {
        // Everyone fully healed: the party never changes
        for (let i = 0; i < party.length; i++) party[i].alive = true;

        const diversity = geneDiversity(population);
        const geneValues = {};
        for (let g = 0; g < TRACKED_GENES.length; g++) {
            geneValues["gene_" + TRACKED_GENES[g]] = round(geneMean(population, TRACKED_GENES[g]), 3);
        }

        const result = BL.Battle.simulateHeadless(party, population, FIXED_LEVEL);
        const scores = patternScores(result);
        rows.push(Object.assign({
            seed: seed,
            arm: arm,
            generation: generation,
            won: result.won ? 1 : 0,
            duration: round(result.duration, 2),
            party_deaths: party.length - countAlive(party),
            boss_hp_left: round(result.bossHpLeft / result.bossMaxHp, 3),
            boss_dps: round(bossDps(result), 2),
            best_pattern_dps: round(scores.best, 2),
            mean_pattern_dps: round(scores.mean, 2),
            diversity: round(diversity, 4)
        }, geneValues));

        if (arm === "evolving") {
            const observations = BL.Boss.observe(result);
            population = BL.Boss.evolve(population, observations, FIXED_LEVEL).population;
        }
    }
    return rows;
}

// ---------------------------------------------------------------------------
// Experiment 2: full runs with a scripted player
// The player's choices are simple and the same in both arms:
//  - breed every empty slot from the two parents the game suggests (BL.Party.recommend)
//  - spend every training point on "Train" (all-round), round robin
//  - take the first reward in REWARD_ORDER that is offered
//  - spend spare gold on the cheapest cap upgrade, keeping enough for breeding
//  - fight commands are never used (headless fights have no player input)
// ---------------------------------------------------------------------------

const REWARD_ORDER = ["recruit", "train", "cap", "gold", "skill", "gene", "surge", "command"];

function makeRewards(run) {
    // A simpler copy of makeRewards in main.js: the choices that change the numbers
    const options = [{ type: "gold", amount: BL.CONFIG.rewards.goldBase + BL.CONFIG.rewards.goldPerLevel * run.level }];
    options.push({ type: "train" });
    options.push({ type: "cap", trait: BL.pick(Object.keys(BL.CONFIG.traits)) });
    const locked = [];
    for (const key in BL.CONFIG.skills) {
        if (run.skills.indexOf(key) === -1) locked.push(key);
    }
    if (locked.length > 0) options.push({ type: "skill", skill: BL.pick(locked) });
    if (countAlive(run.party) < BL.CONFIG.partySize) options.push({ type: "recruit" });
    // Shuffle and keep "choices", like the game
    for (let i = options.length - 1; i > 0; i--) {
        const j = BL.randInt(0, i);
        const swap = options[i];
        options[i] = options[j];
        options[j] = swap;
    }
    return options.slice(0, BL.CONFIG.rewards.choices);
}

function takeReward(run, rewards) {
    let chosen = null;
    for (let k = 0; k < REWARD_ORDER.length && !chosen; k++) {
        for (let i = 0; i < rewards.length; i++) {
            if (rewards[i].type === REWARD_ORDER[k]) {
                chosen = rewards[i];
                break;
            }
        }
    }
    if (!chosen) return;
    if (chosen.type === "gold") run.gold += chosen.amount;
    if (chosen.type === "train") run.trainingPoints += BL.CONFIG.training.campPoints;
    if (chosen.type === "cap") run.caps[chosen.trait] = (run.caps[chosen.trait] || 0) + 1;
    if (chosen.type === "skill") run.skills.push(chosen.skill);
    if (chosen.type === "recruit") {
        const counts = BL.Party.countRoles(run.party);
        let role = null;
        for (const key in BL.CONFIG.roles) {
            if (role === null || (counts[key] || 0) < (counts[role] || 0)) role = key;
        }
        run.recruitNext = role;    // joins after the dead are removed
    }
}

function treasurePatterns(level) {
    // Same as treasurePatterns in main.js
    const patterns = BL.Boss.createPopulation(level);
    for (let i = 0; i < patterns.length; i++) {
        patterns[i].traits = [];
        patterns[i].genes.aggression = 0;
        patterns[i].genes.preferredDistance = 300;
        patterns[i].genes.moveSpeed = 140;
        patterns[i].genes.useRetreat = 2;
        patterns[i].genes.useBlink = 2;
    }
    return patterns;
}

function hasMentor(party, creature) {
    const parents = creature.parents || [];
    for (let i = 0; i < party.length; i++) {
        if (party[i] !== creature && parents.indexOf(party[i].id) !== -1) return true;
    }
    return false;
}

function spendTrainingPoints(run) {
    let index = 0;
    let wasted = 0;
    while (run.trainingPoints > 0 && run.party.length > 0 && wasted < run.party.length) {
        const creature = run.party[index % run.party.length];
        index++;
        let canTrain = false;
        for (const key in BL.CONFIG.traits) {
            if (BL.Party.canTrainTrait(creature, key)) canTrain = true;
        }
        if (!canTrain) {
            wasted++;
            continue;
        }
        const multiplier = hasMentor(run.party, creature) ? BL.CONFIG.training.mentorBonus : 1;
        BL.Party.train(creature, null, multiplier);
        run.trainingPoints--;
    }
}

function breedEmptySlots(run) {
    let bred = 0;
    while (run.party.length < BL.CONFIG.partySize && run.party.length >= 2) {
        const ranked = BL.Party.recommend(run.party);
        const parentA = ranked[0].creature;
        const parentB = ranked[1].creature;
        const cost = BL.Party.breedCost(parentA, parentB);
        if (run.gold < cost) break;
        run.gold -= cost;
        const result = BL.Party.breed(parentA, parentB, { strategy: "open", surge: false, rosterCounts: BL.Party.countRoles(run.party) });
        run.party.push(result.child);
        bred++;
    }
    return bred;
}

function buyCaps(run) {
    // Keep enough gold to breed two children next time
    const keep = (BL.CONFIG.gold.breedBase + BL.CONFIG.gold.perGeneration * 4) * 2;
    for (let tries = 0; tries < 20; tries++) {
        let cheapest = null;
        for (const key in BL.CONFIG.traits) {
            if (cheapest === null || BL.Party.capUpgradeCost(key) < BL.Party.capUpgradeCost(cheapest)) cheapest = key;
        }
        const cost = BL.Party.capUpgradeCost(cheapest);
        if (run.gold - cost < keep) break;
        run.gold -= cost;
        run.caps[cheapest] = (run.caps[cheapest] || 0) + 1;
    }
}

function runFull(seed, arm) {
    seedRandom(seed * 1000 + 91);
    const run = {
        level: 1,
        gold: BL.CONFIG.gold.start,
        caps: {},
        skills: [],
        trainingPoints: 0,
        winsSinceTreasure: 0,
        recruitNext: null,
        party: null
    };
    resetRunGlobals(run.caps, run.skills);
    run.party = BL.Party.starterParty();
    let population = BL.Boss.createPopulation(1);
    const rows = [];
    let bestLevel = 0;
    let fights = 0;
    let totalBred = 0;

    while (fights < MAX_FIGHTS) {
        fights++;
        const diversity = geneDiversity(population);
        const result = BL.Battle.simulateHeadless(run.party, population, run.level);

        // Score the party (role-relative fitness), as onFightEnd does
        for (let i = 0; i < run.party.length; i++) {
            const stats = result.stats[run.party[i].id];
            if (stats) {
                BL.Party.scoreFitness(run.party[i], stats, result.duration);
                run.party[i].fights = (run.party[i].fights || 0) + 1;
            }
        }

        let maxGeneration = 0;
        let generationSum = 0;
        for (let i = 0; i < run.party.length; i++) {
            maxGeneration = Math.max(maxGeneration, run.party[i].generation);
            generationSum += run.party[i].generation;
        }
        const alive = countAlive(run.party);
        rows.push({
            seed: seed,
            arm: arm,
            fight: fights,
            level: run.level,
            won: result.won ? 1 : 0,
            duration: round(result.duration, 2),
            party_size: run.party.length,
            party_deaths: run.party.length - alive,
            boss_dps: round(bossDps(result), 2),
            boss_hp_left: round(result.bossHpLeft / result.bossMaxHp, 3),
            party_power: totalTrait(run.party, "power"),
            party_hp: totalTrait(run.party, "hp"),
            mean_generation: round(generationSum / Math.max(1, run.party.length), 2),
            max_generation: maxGeneration,
            diversity: round(diversity, 4),
            gold: run.gold
        });

        if (arm === "evolving") {
            const observations = BL.Boss.observe(result);
            population = BL.Boss.evolve(population, observations, run.level).population;
        }

        let runOver = false;
        if (result.won) {
            bestLevel = Math.max(bestLevel, run.level);
            // Win gold (the fast-win bonus and the apex bonus are left out to keep it simple)
            run.gold += BL.CONFIG.gold.perWin + BL.CONFIG.gold.perWinPerLevel * (run.level - 1);
            run.trainingPoints += BL.CONFIG.training.pointsPerWin;
            run.winsSinceTreasure++;
            for (let i = 0; i < run.party.length; i++) {
                if (run.party[i].alive) BL.Party.awaken(run.party[i]);
            }
            takeReward(run, makeRewards(run));
            run.level++;
        } else {
            if (alive > 0) {
                run.gold += BL.CONFIG.gold.perLoss;
                run.trainingPoints += BL.CONFIG.training.pointsPerLoss;
            }
            if (alive < 2) runOver = true;
        }
        if (runOver) break;

        // The dead leave; a recruit from a reward joins
        const survivors = [];
        for (let i = 0; i < run.party.length; i++) {
            if (run.party[i].alive) survivors.push(run.party[i]);
        }
        run.party = survivors;
        if (run.recruitNext && run.party.length < BL.CONFIG.partySize) {
            const recruit = BL.Party.randomCreature(run.recruitNext);
            let generation = 1;
            for (let i = 0; i < run.party.length; i++) generation = Math.max(generation, run.party[i].generation);
            recruit.generation = generation;
            run.party.push(recruit);
        }
        run.recruitNext = null;

        // Treasure floor every few wins (gold only)
        if (result.won && run.winsSinceTreasure >= BL.CONFIG.treasure.every) {
            run.winsSinceTreasure = 0;
            const treasure = BL.Battle.simulateHeadless(run.party, treasurePatterns(run.level), run.level, { treasure: true });
            for (let i = 0; i < run.party.length; i++) run.party[i].alive = true;
            const pot = BL.CONFIG.treasure.goldBase + BL.CONFIG.treasure.goldPerLevel * run.level;
            if (treasure.won) run.gold += Math.round(pot * BL.CONFIG.treasure.killBonus);
            else run.gold += Math.round(pot * (1 - treasure.bossHpLeft / treasure.bossMaxHp));
        }

        totalBred += breedEmptySlots(run);
        spendTrainingPoints(run);
        buyCaps(run);
    }

    const summary = {
        seed: seed,
        arm: arm,
        best_level_cleared: bestLevel,
        fights: fights,
        losses: fights - bestLevel,
        children_bred: totalBred,
        ended: fights >= MAX_FIGHTS ? "fight_limit" : "party_wiped"
    };
    return { rows: rows, summary: summary };
}

// ---------------------------------------------------------------------------
// Run everything and write the files
// ---------------------------------------------------------------------------

function main() {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const started = Date.now();

    const fixedRows = [];
    for (let seed = 1; seed <= SEEDS; seed++) {
        for (let a = 0; a < ARMS.length; a++) {
            const rows = runFixedParty(seed, ARMS[a]);
            for (let i = 0; i < rows.length; i++) fixedRows.push(rows[i]);
        }
        console.log("Experiment 1 (fixed party): seed " + seed + "/" + SEEDS + " done");
    }

    const fullRows = [];
    const runSummaries = [];
    for (let seed = 1; seed <= SEEDS; seed++) {
        for (let a = 0; a < ARMS.length; a++) {
            const run = runFull(seed, ARMS[a]);
            for (let i = 0; i < run.rows.length; i++) fullRows.push(run.rows[i]);
            runSummaries.push(run.summary);
        }
        console.log("Experiment 2 (full runs): seed " + seed + "/" + SEEDS + " done");
    }

    fs.writeFileSync(path.join(OUT_DIR, "fixed_party.csv"), toCsv(fixedRows));
    fs.writeFileSync(path.join(OUT_DIR, "full_runs.csv"), toCsv(fullRows));
    fs.writeFileSync(path.join(OUT_DIR, "runs_summary.csv"), toCsv(runSummaries));

    // Averages for the write-up
    const summary = {
        settings: {
            seeds: SEEDS,
            fixed_level: FIXED_LEVEL,
            fixed_generations: FIXED_GENERATIONS,
            max_fights: MAX_FIGHTS,
            boss_population: BL.CONFIG.boss.populationSize,
            boss_mutation_rate: BL.CONFIG.boss.mutationRate,
            boss_mutation_strength: BL.CONFIG.boss.mutationStrength,
            boss_guided_bias: BL.CONFIG.boss.guidedBias,
            adapt_share: BL.CONFIG.adapt.share
        },
        fixed_party: {},
        full_runs: {},
        seconds_taken: Math.round((Date.now() - started) / 1000)
    };

    for (let a = 0; a < ARMS.length; a++) {
        const arm = ARMS[a];
        const byGeneration = [];
        for (let generation = 1; generation <= FIXED_GENERATIONS; generation++) {
            const rows = fixedRows.filter(function (row) { return row.arm === arm && row.generation === generation; });
            byGeneration.push({
                generation: generation,
                boss_dps: round(average(rows.map(function (r) { return r.boss_dps; })), 2),
                party_win_rate: round(average(rows.map(function (r) { return r.won; })), 3),
                party_deaths: round(average(rows.map(function (r) { return r.party_deaths; })), 2),
                duration: round(average(rows.map(function (r) { return r.duration; })), 1),
                diversity: round(average(rows.map(function (r) { return r.diversity; })), 4)
            });
        }
        summary.fixed_party[arm] = byGeneration;

        const runs = runSummaries.filter(function (row) { return row.arm === arm; });
        const levels = runs.map(function (r) { return r.best_level_cleared; });
        summary.full_runs[arm] = {
            mean_best_level: round(average(levels), 2),
            min_best_level: Math.min.apply(null, levels),
            max_best_level: Math.max.apply(null, levels),
            mean_fights: round(average(runs.map(function (r) { return r.fights; })), 1),
            mean_losses: round(average(runs.map(function (r) { return r.losses; })), 2),
            runs_hitting_fight_limit: runs.filter(function (r) { return r.ended === "fight_limit"; }).length
        };
    }
    fs.writeFileSync(path.join(OUT_DIR, "summary.json"), JSON.stringify(summary, null, 2));
    console.log("Wrote research/data/ in " + summary.seconds_taken + " s");
}

main();
