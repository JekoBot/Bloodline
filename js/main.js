// main.js
// Game flow: title -> fight -> results -> breeding -> fight ... -> end.
// Endless boss rush: there is no last level. The run ends when the party can
// no longer breed (fewer than 2 survivors after a loss). Your best level is saved.
// Holds the game state and decides what happens between screens.

window.BL = window.BL || {};

// Everything is wrapped in a function so these names do not clash
// with names in the other script files.
(function () {

    // The whole game state
    const state = {
        level: 1,
        gold: 0,
        party: [],              // creatures the player owns
        bossPopulation: [],     // boss attack patterns (kept across levels so the boss keeps learning)
        lastChanges: [],        // boss changes from the last evolve
        lastResult: null,       // result object from the last fight
        lastGoldEarned: 0,
        runOver: false,         // true when the party can no longer continue
        caps: {},               // gold-bought cap upgrades per trait (shared with BL.Party.caps)
        unlockedSkills: [],     // class skills bought with gold (shared with BL.Party.unlockedSkills)
        history: [],            // one entry per fight, for the run history
        lastReport: [],         // battle report lines for the results screen
        lastTraining: [],       // training points earned and skills awakened after a fight
        trainingPoints: 0,      // spent on the breeding screen to train or drill heroes
        bestLevel: 0,           // best level ever cleared (saved in the browser)
        speed: 2,               // battle speed multiplier (2x by default)
        pendingRewards: [],     // the reward choices after a win (pick one)
        freeSurges: 0,          // Mutation Surges won as a reward (no extra gold)
        lastStrategy: "open",   // new slots start with the strategy you used last
        unlockedCommands: [],   // fight commands won as rewards (Fall back, Focus)
        winsSinceTreasure: 0,
        reserve: [],            // retired heroes: parents, recallable, and step in after a wipe   // a treasure floor comes after every CONFIG.treasure.every wins
        survivors: [],          // creatures that can be parents on the breeding screen
        breedingSlots: []       // one entry per empty party slot
    };

    // ---------- Starting a run ----------

    function startNewRun() {
        state.level = 1;
        state.gold = BL.CONFIG.gold.start;
        state.caps = {};
        state.unlockedSkills = [];
        BL.Party.caps = state.caps;
        BL.Party.unlockedSkills = state.unlockedSkills;
        state.party = BL.Party.starterParty();
        state.bossPopulation = BL.Boss.createPopulation(state.level);
        state.lastChanges = [];
        state.lastResult = null;
        state.runOver = false;
        state.history = [];
        state.pendingRewards = [];
        state.freeSurges = 0;
        state.trainingPoints = 0;
        state.lastStrategy = "open";
        state.unlockedCommands = [];
        state.reserve = [];
        state.winsSinceTreasure = 0;

        BL.UI.setGold(state.gold);
        BL.UI.setLevel(state.level);
        BL.UI.log("A new bloodline begins.");

        startFight();
    }

    // ---------- Fight ----------

    function startFight() {
        BL.UI.setLevel(state.level);
        BL.UI.show("screen-fight");

        // Party sidebar
        const sidebar = document.getElementById("fight-party-list");
        BL.UI.renderPartyList(sidebar, state.party, { selectable: false });

        // Canvas size comes from config
        const canvas = document.getElementById("battle-canvas");
        canvas.width = BL.CONFIG.battle.width;
        canvas.height = BL.CONFIG.battle.height;

        BL.UI.log("Level " + state.level + ": " + BL.Boss.bossName(state.level) + ".");

        // Live feed: every skill the boss or your party uses shows up beside the battle
        BL.UI.clearFeed();
        BL.Battle.setFeedListener(BL.UI.addFeedLine);

        BL.Battle.start(canvas, state.party, state.bossPopulation, state.level, onFightEnd);
        BL.Battle.setSpeed(state.speed);
        highlightSpeedButton();
        startCommandButtons();
    }

    // ---------- Commands during a fight (buttons, or keys 1 and 2) ----------

    let commandTimer = null;

    function useCommand(name) {
        if (state.unlockedCommands.indexOf(name) === -1) {
            return;     // not unlocked yet: commands are won as victory rewards
        }
        if (BL.Battle.useCommand(name)) {
            updateCommandButtons();
        }
    }

    // Show "ready", "active" or the seconds left on each command button
    function updateCommandButtons() {
        const status = BL.Battle.commandStatus();
        document.getElementById("command-label").textContent =
            state.unlockedCommands.length > 0 ? "Commands:" : "Commands: win them as rewards";
        for (const name in BL.CONFIG.commands) {
            const button = document.getElementById("command-" + name);
            if (!button) {
                continue;
            }
            // Locked commands stay hidden until a reward unlocks them
            const unlocked = state.unlockedCommands.indexOf(name) !== -1;
            button.style.display = unlocked ? "" : "none";
            const command = BL.CONFIG.commands[name];
            let text = command.label + " [" + command.key + "]";
            if (status[name].active) {
                text = command.label + ": active!";
            } else if (status[name].secondsLeft > 0) {
                text = command.label + " (" + Math.ceil(status[name].secondsLeft) + "s)";
            }
            button.textContent = text;
            button.disabled = status[name].secondsLeft > 0 && !status[name].active;
            button.classList.toggle("command-active", status[name].active);
        }
    }

    function startCommandButtons() {
        if (commandTimer) {
            clearInterval(commandTimer);
        }
        updateCommandButtons();
        commandTimer = setInterval(updateCommandButtons, 200);
    }

    function setupCommandButtons() {
        for (const name in BL.CONFIG.commands) {
            const button = document.getElementById("command-" + name);
            button.title = BL.CONFIG.commands[name].text;
            button.addEventListener("click", function () {
                useCommand(name);
            });
        }
        // Keyboard: 1 and 2 for commands, M to mute
        document.addEventListener("keydown", function (event) {
            if (event.key === "m" || event.key === "M") {
                toggleSound();
                return;
            }
            if (!document.getElementById("screen-fight").classList.contains("active")) {
                return;
            }
            for (const name in BL.CONFIG.commands) {
                if (event.key === BL.CONFIG.commands[name].key) {
                    useCommand(name);
                }
            }
        });
    }

    function toggleSound() {
        const muted = BL.Sound.toggleMute();
        document.getElementById("sound-button").textContent = muted ? "Sound: off" : "Sound: on";
    }

    // Called by battle.js when the fight is over
    function onFightEnd(result) {
        state.lastResult = result;
        if (commandTimer) {
            clearInterval(commandTimer);
            commandTimer = null;
        }
        BL.Sound.play(result.won ? "win" : "lose");

        // 1. Score every creature that fought (role-relative fitness)
        for (let i = 0; i < state.party.length; i++) {
            const creature = state.party[i];
            const stats = result.stats[creature.id];
            if (stats) {
                BL.Party.scoreFitness(creature, stats, result.duration);
                creature.fights = (creature.fights || 0) + 1;
            }
        }

        // 2. The boss evolves after every fight, win or lose.
        //    It looks at how the party fought, then breeds new patterns.
        const observations = BL.Boss.observe(result);
        const evolved = BL.Boss.evolve(state.bossPopulation, observations, state.level);
        state.bossPopulation = evolved.population;
        state.lastChanges = evolved.changes;
        state.lastEvolution = evolved.report;

        // 3. Gold and win / lose rules
        const survivorCount = countAlive(state.party);
        let goldEarned = 0;

        state.lastTraining = [];
        if (result.won) {
            goldEarned = BL.CONFIG.gold.perWin + BL.CONFIG.gold.perWinPerLevel * (state.level - 1) + speedBonus(result.duration);
            // Apex bosses pay more, and offer one extra reward to choose from
            const apex = BL.Boss.apexRule(state.level);
            if (apex) {
                goldEarned = Math.round(goldEarned * BL.CONFIG.apex.goldMultiplier);
            }
            state.pendingRewards = makeRewards(apex ? BL.CONFIG.rewards.choices + 1 : BL.CONFIG.rewards.choices);
            state.winsSinceTreasure = state.winsSinceTreasure + 1;
            BL.UI.log("Level " + state.level + " cleared in " + Math.round(result.duration) + "s.");

            // Training points: you spend them on the breeding screen (learning, not evolution)
            addTrainingPoints(BL.CONFIG.training.pointsPerWin);

            for (let i = 0; i < state.party.length; i++) {
                const creature = state.party[i];
                if (!creature.alive) {
                    continue;
                }
                // Survivors can awaken a skill you have unlocked
                const awakened = BL.Party.awaken(creature);
                if (awakened) {
                    state.lastTraining.push(creature.name + " awakened " + BL.Party.skillLabel(awakened) + "!");
                }
            }

            // Best level ever cleared, kept in the browser
            if (state.level > state.bestLevel) {
                state.bestLevel = state.level;
                saveBest();
                BL.UI.log("New best: level " + state.level + "!");
            }
        } else {
            if (survivorCount > 0) {
                goldEarned = BL.CONFIG.gold.perLoss;
                addTrainingPoints(BL.CONFIG.training.pointsPerLoss);
            }
            BL.UI.log("Lost level " + state.level + ". Survivors: " + survivorCount + ".");

            // Need at least 2 heroes to go on; the reserve counts too
            if (survivorCount + state.reserve.length < 2) {
                state.runOver = true;
            }
        }

        state.gold = state.gold + goldEarned;
        state.lastGoldEarned = goldEarned;
        BL.UI.setGold(state.gold);

        // Battle report and history
        state.lastReport = BL.Report.buildLines(result, state.party);
        state.history.push(BL.Report.historyEntry(result, state.party, state.lastChanges, state.lastTraining, state.lastEvolution));

        showResults();
    }

    function addTrainingPoints(points) {
        state.trainingPoints = state.trainingPoints + points;
        state.lastTraining.push("+" + points + " training points (" + state.trainingPoints + " to spend on the breeding screen).");
    }

    // Extra gold for winning quickly: full bonus at 0s, nothing after speedBonusTime
    function speedBonus(duration) {
        const bonusTime = BL.CONFIG.gold.speedBonusTime;
        let fraction = 1 - duration / bonusTime;
        fraction = BL.clamp(fraction, 0, 1);
        return Math.round(BL.CONFIG.gold.speedBonusMax * fraction);
    }

    function countAlive(creatures) {
        let count = 0;
        for (let i = 0; i < creatures.length; i++) {
            if (creatures[i].alive) {
                count = count + 1;
            }
        }
        return count;
    }

    // ---------- Results ----------

    function showResults() {
        const result = state.lastResult;

        const title = document.getElementById("results-title");
        if (result.won) {
            title.textContent = "Victory! Level " + state.level + " cleared";
            title.className = "won-title";
        } else {
            title.textContent = "Defeat on level " + state.level;
            title.className = "lost-title";
        }

        const goldLine = document.getElementById("results-gold");
        BL.UI.clear(goldLine);
        goldLine.appendChild(document.createTextNode("Gold earned: "));
        const goldNumber = document.createElement("strong");
        goldNumber.textContent = "+" + state.lastGoldEarned;
        goldLine.appendChild(goldNumber);
        goldLine.appendChild(document.createTextNode("   (total " + state.gold + ")"));

        // The table still includes creatures that died this fight
        BL.UI.renderResults(document.getElementById("results-table"), result, state.party);
        BL.UI.renderChangeList(document.getElementById("battle-report"), state.lastReport, "Nothing notable happened.");
        BL.UI.renderChangeList(document.getElementById("training-list"), state.lastTraining, "No training points this time (a wipe earns none).");
        BL.UI.renderBossChanges(document.getElementById("boss-changes"), state.lastChanges);
        BL.UI.renderEvolution(document.getElementById("boss-evolution"), state.lastEvolution);

        BL.UI.show("screen-results");
    }

    // "Continue" on the results screen
    function onResultsContinue() {
        if (state.runOver) {
            showEnd();
            return;
        }

        // Winning moves to the next level. Losing retries the same level
        // against the boss that just evolved.
        if (state.lastResult.won) {
            state.level = state.level + 1;
            BL.UI.setLevel(state.level);
            BL.UI.log("Next up: level " + state.level + ".");
        } else {
            BL.UI.log("Retrying level " + state.level + ".");
        }

        // Dead creatures leave the party before breeding
        const survivors = [];
        for (let i = 0; i < state.party.length; i++) {
            if (state.party[i].alive) {
                survivors.push(state.party[i]);
            }
        }
        state.party = survivors;

        // Party (nearly) wiped: the reserve steps in so the bloodline goes on
        if (state.party.length < 2 && state.reserve.length > 0) {
            const names = [];
            while (state.reserve.length > 0 && state.party.length < BL.CONFIG.partySize) {
                const hero = state.reserve.shift();
                hero.alive = true;
                state.party.push(hero);
                names.push(hero.name);
            }
            BL.UI.log("The reserve steps in: " + names.join(", ") + ".");
        }

        // Every few wins, a treasure floor comes before breeding
        if (state.lastResult.won && state.winsSinceTreasure >= BL.CONFIG.treasure.every && state.party.length > 0) {
            state.winsSinceTreasure = 0;
            startTreasure();
            return;
        }

        startBreeding();
    }

    // ---------- Treasure floor ----------
    // A timed fight against a Gilded Hoarder that never attacks; it runs and blinks.
    // Gold for every bit of health you take; kill it to upgrade the reward choices.

    function treasurePatterns() {
        const patterns = BL.Boss.createPopulation(state.level);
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

    function treasurePot() {
        return BL.CONFIG.treasure.goldBase + BL.CONFIG.treasure.goldPerLevel * state.level;
    }

    function startTreasure() {
        BL.UI.show("screen-fight");
        BL.UI.renderPartyList(document.getElementById("fight-party-list"), state.party, { selectable: false });
        const canvas = document.getElementById("battle-canvas");
        BL.UI.log("Treasure floor! A Gilded Hoarder appears with about " + treasurePot() + " gold.");
        BL.UI.clearFeed();
        BL.Battle.setFeedListener(BL.UI.addFeedLine);
        BL.Battle.start(canvas, state.party, treasurePatterns(), state.level, onTreasureEnd, { treasure: true });
        BL.Battle.setSpeed(state.speed);
        highlightSpeedButton();
        startCommandButtons();
    }

    function onTreasureEnd(result) {
        if (commandTimer) {
            clearInterval(commandTimer);
            commandTimer = null;
        }
        // Nobody can die on a treasure floor, but keep everyone alive just in case
        for (let i = 0; i < state.party.length; i++) {
            state.party[i].alive = true;
        }

        const share = 1 - result.bossHpLeft / result.bossMaxHp;
        let gold = 0;
        let text = "";
        if (result.won) {
            gold = Math.round(treasurePot() * BL.CONFIG.treasure.killBonus);
            // Upgrade this floor's reward choices, and add one more
            for (let i = 0; i < state.pendingRewards.length; i++) {
                state.pendingRewards[i].upgraded = true;
            }
            const extra = makeRewards(1);
            if (extra.length > 0) {
                extra[0].upgraded = true;
                state.pendingRewards.push(extra[0]);
            }
            text = "You slew the Gilded Hoarder in " + Math.round(result.duration) + " s! +" + gold +
                " gold, and your reward choices are upgraded (marked with a star).";
            BL.Sound.play("win");
        } else {
            gold = Math.round(treasurePot() * share);
            text = "The Gilded Hoarder escaped with " + Math.round(result.bossHpLeft / result.bossMaxHp * 100) +
                "% of its health. You grabbed " + gold + " gold from the " + Math.round(share * 100) + "% you took.";
            BL.Sound.play("click");
        }
        state.gold = state.gold + gold;
        BL.UI.setGold(state.gold);
        BL.UI.log("Treasure floor: +" + gold + " gold.");

        document.getElementById("treasure-title").textContent = result.won ? "Hoarder slain!" : "It got away";
        document.getElementById("treasure-text").textContent = text;
        BL.UI.show("screen-treasure");
    }

    // ---------- Breeding ----------

    function startBreeding() {
        // Survivors are kept (elitism) and are the only possible parents.
        // Heroes in the reserve can be parents too.
        state.survivors = state.party.slice().concat(state.reserve);

        // One slot per missing party member
        state.breedingSlots = [];
        const emptyCount = BL.CONFIG.partySize - state.party.length;
        for (let i = 0; i < emptyCount; i++) {
            state.breedingSlots.push({
                parentA: null,
                parentB: null,
                child: null,
                changes: [],
                rerolled: false,
                strategy: state.lastStrategy,
                surge: false
            });
        }

        BL.UI.show("screen-breeding");
        renderBreeding();
        saveRun();
    }

    // The first slot that has no child yet. Clicking a survivor card fills this one.
    function getActiveSlot() {
        for (let i = 0; i < state.breedingSlots.length; i++) {
            if (!state.breedingSlots[i].child) {
                return state.breedingSlots[i];
            }
        }
        return null;
    }

    function findSurvivor(id) {
        for (let i = 0; i < state.survivors.length; i++) {
            if (state.survivors[i].id === id) {
                return state.survivors[i];
            }
        }
        return null;
    }

    // Clicking a survivor card: fill parent A, then parent B, then start over
    function onSurvivorClicked(creature) {
        const slot = getActiveSlot();
        if (!slot) {
            return;
        }

        if (slot.parentA === null) {
            slot.parentA = creature.id;
        } else if (slot.parentB === null && creature.id !== slot.parentA) {
            slot.parentB = creature.id;
        } else if (creature.id === slot.parentA) {
            // Clicking parent A again un-selects it
            slot.parentA = slot.parentB;
            slot.parentB = null;
        } else if (creature.id === slot.parentB) {
            slot.parentB = null;
        } else {
            // Both picked already: start a new pair with this creature
            slot.parentA = creature.id;
            slot.parentB = null;
        }

        renderBreeding();
    }

    // Can this slot be bred right now? Returns the cost, or -1 if parents are not ready
    function slotCost(slot) {
        if (slot.parentA === null || slot.parentB === null) {
            return -1;
        }
        if (slot.parentA === slot.parentB) {
            return -1;
        }
        const parentA = findSurvivor(slot.parentA);
        const parentB = findSurvivor(slot.parentB);
        let cost = BL.Party.breedCost(parentA, parentB);
        if (slot.surge && state.freeSurges <= 0) {
            cost = cost + BL.CONFIG.gold.surge;
        }
        return cost;
    }

    // Options passed to BL.Party.breed for a slot
    function breedOptions(slot) {
        return {
            strategy: slot.strategy,
            surge: slot.surge,
            rosterCounts: BL.Party.countRoles(state.party)
        };
    }

    function breedSlot(slot) {
        const cost = slotCost(slot);
        if (cost < 0 || state.gold < cost) {
            return;
        }

        const parentA = findSurvivor(slot.parentA);
        const parentB = findSurvivor(slot.parentB);
        const bred = BL.Party.breed(parentA, parentB, breedOptions(slot));
        if (slot.surge && state.freeSurges > 0) {
            state.freeSurges = state.freeSurges - 1;     // used a free surge from a reward
        }

        state.gold = state.gold - cost;
        BL.UI.setGold(state.gold);

        slot.child = bred.child;
        slot.changes = bred.changes;
        state.party.push(bred.child);

        BL.UI.log("Bred " + bred.child.name + " from " + parentA.name + " and " + parentB.name + " (-" + cost + " gold).");
        renderBreeding();
        saveRun();
    }

    // Re-roll: breed again from the same parents and replace the child (once per child)
    function rerollSlot(slot) {
        if (!slot.child || slot.rerolled) {
            return;
        }
        const cost = BL.Party.rerollCost(slot.child);
        if (state.gold < cost) {
            return;
        }

        const parentA = findSurvivor(slot.parentA);
        const parentB = findSurvivor(slot.parentB);
        const bred = BL.Party.breed(parentA, parentB, breedOptions(slot));

        state.gold = state.gold - cost;
        BL.UI.setGold(state.gold);

        // Swap the old child for the new one in the party
        const oldChild = slot.child;
        const index = state.party.indexOf(oldChild);
        if (index !== -1) {
            state.party[index] = bred.child;
        }

        slot.child = bred.child;
        slot.changes = bred.changes;
        slot.rerolled = true;

        // Training spent on the old child comes back
        state.trainingPoints = state.trainingPoints + (oldChild.trainingSessions || 0);

        BL.UI.log("Re-rolled " + oldChild.name + " into " + bred.child.name + " (-" + cost + " gold).");
        renderBreeding();
        saveRun();
    }

    // ---------- Victory rewards (pick one of three) ----------

    // Build the reward choices. Each reward type appears at most once.
    function makeRewards(count) {
        const options = [];
        const level = state.level;

        options.push({ type: "gold", amount: BL.CONFIG.rewards.goldBase + BL.CONFIG.rewards.goldPerLevel * level });

        // A rare or uncommon gene for one survivor
        const alive = [];
        for (let i = 0; i < state.party.length; i++) {
            if (state.party[i].alive) alive.push(state.party[i]);
        }
        if (alive.length > 0) {
            const creature = BL.pick(alive);
            const shown = BL.Party.shownGeneTraits(creature);
            const genes = [];
            for (const key in BL.CONFIG.geneTraits) {
                const info = BL.CONFIG.geneTraits[key];
                if (info.rarity === "common" || shown.indexOf(key) !== -1) continue;
                let clashes = false;
                for (let k = 0; k < shown.length; k++) {
                    if (BL.CONFIG.geneTraits[shown[k]].conflicts.indexOf(key) !== -1) clashes = true;
                }
                if (!clashes) genes.push(key);
            }
            if (genes.length > 0) {
                options.push({ type: "gene", creatureId: creature.id, creatureName: creature.name, gene: BL.pick(genes) });
            }
            options.push({ type: "train" });
        }

        options.push({ type: "surge" });

        const locked = [];
        for (const key in BL.CONFIG.skills) {
            if (state.unlockedSkills.indexOf(key) === -1) locked.push(key);
        }
        if (locked.length > 0) {
            options.push({ type: "skill", skill: BL.pick(locked) });
        }

        const traitKeys = Object.keys(BL.CONFIG.traits);
        options.push({ type: "cap", trait: BL.pick(traitKeys) });

        // A fight command you don't have yet
        const lockedCommands = [];
        for (const name in BL.CONFIG.commands) {
            if (state.unlockedCommands.indexOf(name) === -1) lockedCommands.push(name);
        }
        if (lockedCommands.length > 0) {
            options.push({ type: "command", command: BL.pick(lockedCommands) });
        }

        // Recruit: only useful if someone died
        if (alive.length < BL.CONFIG.partySize) {
            const counts = BL.Party.countRoles(alive);
            let role = null;
            for (const key in BL.CONFIG.roles) {
                if (role === null || (counts[key] || 0) < (counts[role] || 0)) role = key;
            }
            options.push({ type: "recruit", role: role });
        }

        // Shuffle and keep "count"
        for (let i = options.length - 1; i > 0; i--) {
            const j = BL.randInt(0, i);
            const swap = options[i];
            options[i] = options[j];
            options[j] = swap;
        }
        return options.slice(0, count);
    }

    // Readable title and text for a reward card
    function describeReward(reward) {
        const info = describeRewardBasic(reward);
        if (reward.upgraded) {
            info.title = "\u2605 " + info.title;
            info.text = info.text + " " + upgradeText(reward);
        }
        return info;
    }

    // What the treasure-floor upgrade adds to each reward type
    function upgradeText(reward) {
        if (reward.type === "gold") return "Upgraded: double gold.";
        if (reward.type === "cap") return "Upgraded: raised twice.";
        if (reward.type === "train") return "Upgraded: double points.";
        if (reward.type === "surge") return "Upgraded: two free Surges.";
        if (reward.type === "skill") return "Upgraded: unlocks a second skill too.";
        if (reward.type === "command") return "Upgraded: unlocks every command.";
        if (reward.type === "recruit") return "Upgraded: the recruit arrives trained.";
        if (reward.type === "gene") return "Upgraded: they also train once.";
        return "";
    }

    function describeRewardBasic(reward) {
        if (reward.type === "gold") return { title: reward.amount + " gold", text: "Spend it on breeding, caps or skills." };
        if (reward.type === "gene") {
            const info = BL.CONFIG.geneTraits[reward.gene];
            return { title: info.label + " for " + reward.creatureName, text: info.good + ". Cost: " + info.cost + ". It can pass to children." };
        }
        if (reward.type === "train") return { title: "Training camp", text: "+" + BL.CONFIG.training.campPoints + " training points to spend on your heroes." };
        if (reward.type === "surge") return { title: "Free Mutation Surge", text: "Your next Surge costs no extra gold." };
        if (reward.type === "skill") {
            const skill = BL.CONFIG.skills[reward.skill];
            return { title: "Unlock " + skill.label, text: skill.text + " (normally " + skill.cost + " gold)." };
        }
        if (reward.type === "cap") {
            const trait = BL.CONFIG.traits[reward.trait];
            return { title: trait.label + " cap +" + trait.capStep, text: "Raises how high " + trait.label + " can go, for free." };
        }
        if (reward.type === "recruit") return { title: "Recruit a " + BL.CONFIG.roles[reward.role].label, text: "A fresh creature fills an empty slot." };
        if (reward.type === "command") {
            const command = BL.CONFIG.commands[reward.command];
            return { title: "Learn command: " + command.label, text: command.text + ". Use it in fights with key " + command.key + "." };
        }
        return { title: reward.type, text: "" };
    }

    function takeReward(index) {
        const reward = state.pendingRewards[index];
        if (!reward) {
            return;
        }
        const times = reward.upgraded ? 2 : 1;
        if (reward.type === "gold") {
            state.gold = state.gold + reward.amount * times;
        } else if (reward.type === "gene") {
            const creature = findSurvivor(reward.creatureId);
            if (creature) {
                // Shows right away; if the creature already shows two traits, the new one replaces the first
                const shownCopies = [];
                for (let i = 0; i < creature.geneTraits.length; i++) {
                    if (!creature.geneTraits[i].hidden) shownCopies.push(i);
                }
                if (shownCopies.length >= BL.CONFIG.maxShownGeneTraits || creature.geneTraits.length >= BL.CONFIG.maxGeneTraits) {
                    creature.geneTraits.splice(shownCopies.length > 0 ? shownCopies[0] : 0, 1);
                }
                creature.geneTraits.push({ id: reward.gene, hidden: false });
                if (reward.upgraded) {
                    BL.Party.train(creature);
                }
            }
        } else if (reward.type === "train") {
            state.trainingPoints = state.trainingPoints + BL.CONFIG.training.campPoints * times;
        } else if (reward.type === "surge") {
            state.freeSurges = state.freeSurges + times;
        } else if (reward.type === "skill") {
            if (state.unlockedSkills.indexOf(reward.skill) === -1) {
                state.unlockedSkills.push(reward.skill);
            }
            if (reward.upgraded) {
                const locked = [];
                for (const key in BL.CONFIG.skills) {
                    if (state.unlockedSkills.indexOf(key) === -1) locked.push(key);
                }
                if (locked.length > 0) {
                    const second = BL.pick(locked);
                    state.unlockedSkills.push(second);
                    BL.UI.log("Bonus skill unlocked: " + BL.CONFIG.skills[second].label + ".");
                }
            }
        } else if (reward.type === "cap") {
            state.caps[reward.trait] = (state.caps[reward.trait] || 0) + times;
        } else if (reward.type === "command") {
            if (state.unlockedCommands.indexOf(reward.command) === -1) {
                state.unlockedCommands.push(reward.command);
            }
            if (reward.upgraded) {
                for (const name in BL.CONFIG.commands) {
                    if (state.unlockedCommands.indexOf(name) === -1) state.unlockedCommands.push(name);
                }
            }
        } else if (reward.type === "recruit") {
            const recruit = BL.Party.randomCreature(reward.role);
            let generation = 1;
            for (let i = 0; i < state.survivors.length; i++) {
                generation = Math.max(generation, state.survivors[i].generation);
            }
            recruit.generation = generation;
            if (reward.upgraded) {
                for (let t = 0; t < 3; t++) BL.Party.train(recruit);
            }
            state.party.push(recruit);
            state.survivors.push(recruit);
            // One empty slot is now filled
            for (let i = state.breedingSlots.length - 1; i >= 0; i--) {
                if (!state.breedingSlots[i].child) {
                    state.breedingSlots.splice(i, 1);
                    break;
                }
            }
        }
        BL.UI.log("Reward: " + describeReward(reward).title + ".");
        BL.Sound.play("click");
        state.pendingRewards = [];
        renderBreeding();
        saveRun();
    }
    BL.describeReward = describeReward;     // ui.js uses this for the cards

    // ---------- Gold upgrades: trait caps and class skills ----------

    function buyCapUpgrade(traitKey) {
        const cost = BL.Party.capUpgradeCost(traitKey);
        if (state.gold < cost) {
            return;
        }
        state.gold = state.gold - cost;
        state.caps[traitKey] = (state.caps[traitKey] || 0) + 1;
        BL.UI.log(BL.CONFIG.traits[traitKey].label + " cap raised to " + BL.Party.capOf(traitKey) + " (-" + cost + " gold).");
        renderBreeding();
        saveRun();
    }

    function buySkill(skillKey) {
        const skill = BL.CONFIG.skills[skillKey];
        if (state.unlockedSkills.indexOf(skillKey) !== -1 || state.gold < skill.cost) {
            return;
        }
        state.gold = state.gold - skill.cost;
        state.unlockedSkills.push(skillKey);
        BL.UI.log("Unlocked " + skill.label + ". Children of a matching role can now gain it (-" + skill.cost + " gold).");
        renderBreeding();
        saveRun();
    }

    // Fill the active slot with the two suggested parents
    function suggestParents() {
        const slot = getActiveSlot();
        if (!slot || state.survivors.length < 2) {
            return;
        }
        const ranked = BL.Party.recommend(state.survivors);
        slot.parentA = ranked[0].creature.id;
        slot.parentB = ranked[1].creature.id;
        const reasons = [];
        for (let i = 0; i < 2; i++) {
            let text = ranked[i].creature.name;
            if (ranked[i].reasons.length > 0) {
                text = text + " (" + ranked[i].reasons.join(", ") + ")";
            }
            reasons.push(text);
        }
        BL.UI.log("Suggested parents: " + reasons.join(" and ") + ".");
        renderBreeding();
    }

    // Redraw the whole breeding screen from state
    function renderBreeding() {
        BL.UI.setGold(state.gold);

        // Survivor cards (highlight the parents of the slot being filled)
        const activeSlot = getActiveSlot();
        const selectedIds = [];
        if (activeSlot) {
            if (activeSlot.parentA !== null) {
                selectedIds.push(activeSlot.parentA);
            }
            if (activeSlot.parentB !== null) {
                selectedIds.push(activeSlot.parentB);
            }
        }

        const canBreed = state.survivors.length >= 2;

        // Scouting report for the next boss, and the reward to pick after a win
        const scoutLines = BL.Boss.scout(state.bossPopulation, state.level);
        const adapt = BL.Boss.adaptToParty(state.party, state.level);
        if (adapt.hpMultiplier > 1.01) {
            scoutLines.push("Your party hits " + Math.round(adapt.offenseExtra * 100) + "% harder than expected: the boss adapts with +" +
                Math.round((adapt.hpMultiplier - 1) * 100) + "% health.");
        }
        if (adapt.damageMultiplier > 1.01) {
            scoutLines.push("Your party is " + Math.round(adapt.defenseExtra * 100) + "% tougher than expected: the boss adapts with +" +
                Math.round((adapt.damageMultiplier - 1) * 100) + "% damage.");
        }
        const winsLeft = BL.CONFIG.treasure.every - state.winsSinceTreasure;
        if (winsLeft === 1) {
            scoutLines.push("Win this one and a treasure floor follows.");
        } else {
            scoutLines.push("Treasure floor in " + winsLeft + " wins.");
        }
        BL.UI.renderScouting(document.getElementById("scout-panel"), state.level, BL.Boss.bossName(state.level), scoutLines);
        BL.UI.renderRewards(document.getElementById("reward-panel"), state.pendingRewards, takeReward);
        const nextButton = document.getElementById("next-fight-button");
        nextButton.disabled = state.pendingRewards.length > 0;
        nextButton.textContent = state.pendingRewards.length > 0 ? "Pick a reward first" : "Next fight: level " + state.level;

        // Gold upgrades and skills
        BL.UI.renderCapUpgrades(document.getElementById("breeding-upgrades"), state.gold, buyCapUpgrade);
        BL.UI.renderSkillShop(document.getElementById("breeding-skills"), state.gold, state.unlockedSkills, buySkill);
        BL.UI.renderHistory(document.getElementById("history-list"), state.history);
        BL.UI.renderArmsRace(document.getElementById("arms-race"), state.history);
        document.getElementById("suggest-button").disabled = !(canBreed && activeSlot !== null);

        // Survivors still in the party (with a Retire button), then the reserve
        const inParty = [];
        for (let i = 0; i < state.survivors.length; i++) {
            if (state.party.indexOf(state.survivors[i]) !== -1) {
                inParty.push(state.survivors[i]);
            }
        }
        BL.UI.renderPartyList(document.getElementById("breeding-survivors"), inParty, {
            selectable: canBreed && activeSlot !== null,
            selectedIds: selectedIds,
            onSelect: onSurvivorClicked,
            actions: function (creature) {
                const full = state.reserve.length >= BL.CONFIG.reserveSize;
                return [{
                    label: "Retire",
                    disabled: full,
                    title: full ? "The reserve is full: dismiss someone there first." : "Move to the reserve and free a slot for a child.",
                    onClick: function () { retireHero(creature); }
                }].concat(trainingActions(creature));
            }
        });
        document.getElementById("training-points").textContent = state.trainingPoints;
        BL.UI.renderPartyList(document.getElementById("breeding-reserve"), state.reserve, {
            selectable: canBreed && activeSlot !== null,
            selectedIds: selectedIds,
            onSelect: onSurvivorClicked,
            actions: function (creature) {
                return [
                    {
                        label: "Recall",
                        disabled: getActiveSlot() === null,
                        title: "Bring back into an empty party slot.",
                        onClick: function () { recallHero(creature); }
                    },
                    {
                        label: "Dismiss",
                        title: "Let them go for good (frees reserve space).",
                        onClick: function () { dismissHero(creature); }
                    }
                ];
            }
        });

        // Slots
        const slotsContainer = document.getElementById("breeding-slots");
        BL.UI.clear(slotsContainer);

        if (state.breedingSlots.length === 0) {
            slotsContainer.appendChild(BL.UI.makeElement("p", "hint", "Your party is full."));
        } else if (!canBreed) {
            slotsContainer.appendChild(BL.UI.makeElement("p", "hint", "You need at least 2 survivors to breed."));
        } else {
            for (let i = 0; i < state.breedingSlots.length; i++) {
                const slot = state.breedingSlots[i];
                const isActive = slot === activeSlot;
                slotsContainer.appendChild(buildSlotElement(slot, i, isActive));
            }
        }
    }

    // One slot box: either the parent pickers, or the finished child
    function buildSlotElement(slot, slotIndex, isActive) {
        const box = BL.UI.makeElement("div", "breed-slot");
        if (isActive) {
            box.classList.add("active-slot");
        }
        box.appendChild(BL.UI.makeElement("h3", null, "Slot " + (slotIndex + 1)));

        if (slot.child) {
            // Finished child
            box.classList.add("filled");
            const childCard = BL.UI.createCreatureCard(slot.child, { showOrigin: true });
            childCard.appendChild(BL.UI.makeActionRow(trainingActions(slot.child)));
            box.appendChild(childCard);

            const changesBox = document.createElement("div");
            BL.UI.renderChangeList(changesBox, slot.changes, "No mutations.");
            box.appendChild(changesBox);

            const rerollCost = BL.Party.rerollCost(slot.child);
            const rerollButton = BL.UI.makeElement("button", null, "Re-roll mutation (" + rerollCost + " gold)");
            if (slot.rerolled) {
                rerollButton.textContent = "Already re-rolled";
                rerollButton.disabled = true;
            } else if (state.gold < rerollCost) {
                rerollButton.disabled = true;
            }
            rerollButton.addEventListener("click", function () {
                rerollSlot(slot);
            });
            box.appendChild(rerollButton);
            return box;
        }

        // Parent pickers
        box.appendChild(buildParentSelect("Parent A", slot, "parentA"));
        box.appendChild(buildParentSelect("Parent B", slot, "parentB"));

        // Breeding strategy and Mutation Surge
        box.appendChild(buildStrategySelect(slot));
        let surgeText = " Mutation Surge (+" + BL.CONFIG.gold.surge + " gold, wilder child)";
        if (state.freeSurges > 0) {
            surgeText = " Mutation Surge (free: " + state.freeSurges + " left, wilder child)";
        }
        const surgeLabel = BL.UI.makeElement("label", "surge-label", surgeText);
        const surgeBox = document.createElement("input");
        surgeBox.type = "checkbox";
        surgeBox.checked = slot.surge;
        surgeBox.addEventListener("change", function () {
            slot.surge = surgeBox.checked;
            renderBreeding();
        });
        surgeLabel.insertBefore(surgeBox, surgeLabel.firstChild);
        box.appendChild(surgeLabel);

        // Preview of what this pair is likely to produce
        if (slot.parentA !== null && slot.parentB !== null && slot.parentA !== slot.parentB) {
            const info = BL.Party.preview(findSurvivor(slot.parentA), findSurvivor(slot.parentB), slot.strategy, slot.surge, state.party);
            box.appendChild(BL.UI.buildPreview(info));
        }

        const cost = slotCost(slot);
        let costText = "Choose two different parents";
        if (cost >= 0) {
            costText = "Cost: " + cost + " gold";
        }
        box.appendChild(BL.UI.makeElement("div", "cost", costText));

        const breedButton = BL.UI.makeElement("button", null, "Breed");
        if (cost < 0 || state.gold < cost) {
            breedButton.disabled = true;
        }
        breedButton.addEventListener("click", function () {
            breedSlot(slot);
        });
        box.appendChild(breedButton);

        return box;
    }

    // A dropdown listing the survivors. key is "parentA" or "parentB".
    function buildParentSelect(labelText, slot, key) {
        const label = BL.UI.makeElement("label", null, labelText + " ");
        const select = document.createElement("select");

        const emptyOption = BL.UI.makeElement("option", null, "-- choose --");
        emptyOption.value = "";
        select.appendChild(emptyOption);

        for (let i = 0; i < state.survivors.length; i++) {
            const creature = state.survivors[i];
            const option = BL.UI.makeElement("option", null, creature.name + " (" + BL.UI.roleLabel(creature.role) + ")");
            option.value = creature.id;
            select.appendChild(option);
        }

        if (slot[key] !== null) {
            select.value = slot[key];
        }

        select.addEventListener("change", function () {
            if (select.value === "") {
                slot[key] = null;
            } else {
                slot[key] = select.value;
            }
            renderBreeding();
        });

        label.appendChild(select);
        return label;
    }

    // Dropdown for the breeding strategy
    function buildStrategySelect(slot) {
        const label = BL.UI.makeElement("label", "strategy-label", "Strategy ");
        const select = document.createElement("select");
        for (const key in BL.CONFIG.strategies) {
            const option = BL.UI.makeElement("option", null, BL.CONFIG.strategies[key].label);
            option.value = key;
            select.appendChild(option);
        }
        select.value = slot.strategy;
        select.addEventListener("change", function () {
            slot.strategy = select.value;
            state.lastStrategy = select.value;      // remembered for the next slots
            renderBreeding();
        });
        label.appendChild(select);
        label.appendChild(BL.UI.makeElement("div", "hint", BL.CONFIG.strategies[slot.strategy].text));
        return label;
    }

    // ---------- Training ----------
    // Each button costs one training point.
    // "Train" moves every trait a little; a drill moves one trait a lot.

    // Is one of this hero's parents still in the party? Then it learns faster.
    function hasMentor(creature) {
        const parents = creature.parents || [];
        for (let i = 0; i < state.party.length; i++) {
            const other = state.party[i];
            if (other !== creature && parents.indexOf(other.id) !== -1) {
                return true;
            }
        }
        return false;
    }

    function trainingActions(creature) {
        const noPoints = state.trainingPoints <= 0;
        let note = "";
        if (BL.Party.isYoung(creature)) {
            note = note + " Young: counts double.";
        }
        if (hasMentor(creature)) {
            note = note + " A parent is in the party: faster.";
        }

        const actions = [];
        let anyTrainable = false;
        for (const key in BL.CONFIG.traits) {
            const canTrain = BL.Party.canTrainTrait(creature, key);
            if (canTrain) {
                anyTrainable = true;
            }
            actions.push({
                label: "+" + BL.Party.traitLabel(key),
                disabled: noPoints || !canTrain,
                title: canTrain ? "1 point: drill " + BL.Party.traitLabel(key) + " a lot closer to its cap." + note : "Already at its cap (or no use for this role).",
                onClick: function () { trainHero(creature, key); }
            });
        }
        actions.unshift({
            label: "Train",
            disabled: noPoints || !anyTrainable,
            title: anyTrainable ? "1 point: every trait moves a little toward its cap." + note : "Every trait is at its cap.",
            onClick: function () { trainHero(creature, null); }
        });
        return actions;
    }

    function trainHero(creature, focusKey) {
        if (state.trainingPoints <= 0) {
            return;
        }
        let multiplier = 1;
        if (hasMentor(creature)) {
            multiplier = BL.CONFIG.training.mentorBonus;
        }
        const gains = BL.Party.train(creature, focusKey, multiplier);
        state.trainingPoints = state.trainingPoints - 1;
        if (gains.length > 0) {
            BL.UI.log(creature.name + " trained: " + gains.join(", ") + ".");
        } else {
            BL.UI.log(creature.name + " trained, but is already at the caps.");
        }
        BL.Sound.play("click");
        renderBreeding();
        saveRun();
    }

    // "Next fight" works even with empty slots
    function onNextFight() {
        startFight();
    }

    // ---------- The reserve ----------
    // Retire: leave the party (frees a breeding slot) and wait in the reserve.
    function retireHero(creature) {
        if (state.reserve.length >= BL.CONFIG.reserveSize) {
            return;
        }
        state.party.splice(state.party.indexOf(creature), 1);
        state.reserve.push(creature);
        state.breedingSlots.push({
            parentA: null,
            parentB: null,
            child: null,
            changes: [],
            rerolled: false,
            strategy: state.lastStrategy,
            surge: false
        });
        BL.UI.log(creature.name + " retired to the reserve.");
        renderBreeding();
        saveRun();
    }

    // Recall: back into the party, using up one empty slot
    function recallHero(creature) {
        const slot = getActiveSlot();
        if (!slot) {
            return;
        }
        state.breedingSlots.splice(state.breedingSlots.indexOf(slot), 1);
        state.reserve.splice(state.reserve.indexOf(creature), 1);
        state.party.push(creature);
        BL.UI.log(creature.name + " was recalled from the reserve.");
        renderBreeding();
        saveRun();
    }

    // Dismiss: gone for good. They stay a possible parent until you leave this screen.
    function dismissHero(creature) {
        state.reserve.splice(state.reserve.indexOf(creature), 1);
        BL.UI.log(creature.name + " left the bloodline.");
        renderBreeding();
        saveRun();
    }

    // ---------- End ----------

    function showEnd() {
        const title = document.getElementById("end-title");
        const text = document.getElementById("end-text");

        const levelsCleared = state.level - 1;
        title.textContent = "Run over";
        title.className = "lost-title";
        BL.UI.log("The bloodline has ended.");

        text.textContent = "You fell on level " + state.level + " (" + BL.Boss.bossName(state.level) + "). Levels cleared: " +
            levelsCleared + ". Best ever: level " + state.bestLevel + ".";
        BL.UI.renderHistory(document.getElementById("end-history"), state.history);
        clearSave();
        BL.UI.show("screen-end");
    }

    // ---------- Saving (browser storage; the game still works if it is blocked) ----------

    function saveRun() {
        const data = {
            version: 1,
            nextId: BL.nextIdNumber,
            level: state.level,
            gold: state.gold,
            party: state.party,
            bossPopulation: state.bossPopulation,
            caps: state.caps,
            unlockedSkills: state.unlockedSkills,
            history: state.history,
            lastChanges: state.lastChanges,
            pendingRewards: state.pendingRewards,
            freeSurges: state.freeSurges,
            trainingPoints: state.trainingPoints,
            lastStrategy: state.lastStrategy,
            unlockedCommands: state.unlockedCommands,
            reserve: state.reserve,
            winsSinceTreasure: state.winsSinceTreasure
        };
        try {
            localStorage.setItem(BL.CONFIG.endless.saveKey, JSON.stringify(data));
        } catch (error) {
            // Storage blocked (private window etc.): the run just isn't saved
        }
    }

    function loadRun() {
        let data = null;
        try {
            data = JSON.parse(localStorage.getItem(BL.CONFIG.endless.saveKey));
        } catch (error) {
            return false;
        }
        if (!data || data.version !== 1 || !data.party) {
            return false;
        }
        BL.nextIdNumber = data.nextId || BL.nextIdNumber;
        state.level = data.level;
        state.gold = data.gold;
        state.party = data.party;
        state.bossPopulation = data.bossPopulation;
        BL.Boss.fillMissingGenes(state.bossPopulation);
        state.caps = data.caps || {};
        state.unlockedSkills = data.unlockedSkills || [];
        state.history = data.history || [];
        state.lastChanges = data.lastChanges || [];
        state.pendingRewards = data.pendingRewards || [];
        state.freeSurges = data.freeSurges || 0;
        state.trainingPoints = data.trainingPoints || 0;
        state.lastStrategy = data.lastStrategy || "open";
        state.unlockedCommands = data.unlockedCommands || [];
        state.reserve = data.reserve || [];
        state.winsSinceTreasure = data.winsSinceTreasure || 0;
        state.runOver = false;
        BL.Party.caps = state.caps;
        BL.Party.unlockedSkills = state.unlockedSkills;
        // Creatures saved before a trait existed get their role's base value
        for (let i = 0; i < state.party.length; i++) {
            const creature = state.party[i];
            for (const key in BL.CONFIG.traits) {
                if (creature.traits[key] === undefined) {
                    creature.traits[key] = BL.CONFIG.roles[creature.role].base[key];
                }
            }
            creature.skills = creature.skills || [];
            creature.geneTraits = creature.geneTraits || [];
        }
        return true;
    }

    function clearSave() {
        try {
            localStorage.removeItem(BL.CONFIG.endless.saveKey);
        } catch (error) {
            // nothing to do
        }
    }

    function hasSave() {
        try {
            return Boolean(localStorage.getItem(BL.CONFIG.endless.saveKey));
        } catch (error) {
            return false;
        }
    }

    function saveBest() {
        try {
            localStorage.setItem(BL.CONFIG.endless.bestKey, String(state.bestLevel));
        } catch (error) {
            // nothing to do
        }
        BL.UI.setBest(state.bestLevel);
    }

    function loadBest() {
        try {
            state.bestLevel = Number(localStorage.getItem(BL.CONFIG.endless.bestKey)) || 0;
        } catch (error) {
            state.bestLevel = 0;
        }
        BL.UI.setBest(state.bestLevel);
    }

    // "Continue run" on the title screen
    function continueRun() {
        if (!loadRun()) {
            startNewRun();
            return;
        }
        BL.UI.setGold(state.gold);
        BL.UI.setLevel(state.level);
        BL.UI.log("Run resumed at level " + state.level + ".");
        startBreeding();
    }

    // ---------- Speed buttons ----------

    function highlightSpeedButton() {
        const buttons = document.querySelectorAll(".speed-button");
        for (let i = 0; i < buttons.length; i++) {
            const buttonSpeed = Number(buttons[i].getAttribute("data-speed"));
            if (buttonSpeed === state.speed) {
                buttons[i].classList.add("selected");
            } else {
                buttons[i].classList.remove("selected");
            }
        }
    }

    function setupSpeedButtons() {
        const buttons = document.querySelectorAll(".speed-button");
        for (let i = 0; i < buttons.length; i++) {
            const button = buttons[i];
            button.addEventListener("click", function () {
                state.speed = Number(button.getAttribute("data-speed"));
                BL.Battle.setSpeed(state.speed);
                highlightSpeedButton();
            });
        }
    }

    // ---------- Setup ----------

    function setupButtons() {
        document.getElementById("start-button").addEventListener("click", startNewRun);
        document.getElementById("results-continue-button").addEventListener("click", onResultsContinue);
        document.getElementById("next-fight-button").addEventListener("click", onNextFight);
        document.getElementById("restart-button").addEventListener("click", startNewRun);
        document.getElementById("continue-button").addEventListener("click", continueRun);
        document.getElementById("treasure-continue-button").addEventListener("click", startBreeding);
        document.getElementById("suggest-button").addEventListener("click", suggestParents);
        document.getElementById("sound-button").addEventListener("click", toggleSound);
        setupSpeedButtons();
        setupCommandButtons();
        setupTabs();
    }

    // Breeding screen tabs: Breed / Upgrades / History
    function setupTabs() {
        const tabs = document.querySelectorAll(".tab-button");
        for (let i = 0; i < tabs.length; i++) {
            tabs[i].addEventListener("click", function () {
                showTab(tabs[i].getAttribute("data-tab"));
            });
        }
        showTab("tab-breed");
    }

    function showTab(tabId) {
        const panels = document.querySelectorAll(".tab-panel");
        for (let i = 0; i < panels.length; i++) {
            panels[i].style.display = panels[i].id === tabId ? "" : "none";
        }
        const tabs = document.querySelectorAll(".tab-button");
        for (let i = 0; i < tabs.length; i++) {
            tabs[i].classList.toggle("selected", tabs[i].getAttribute("data-tab") === tabId);
        }
    }

    setupButtons();

    // Start loading the pixel art right away. Until an image is ready the
    // battle simply draws its old shapes, so nothing has to wait for this.
    if (BL.Assets) {
        BL.Assets.load();
    }

    BL.UI.setGold(BL.CONFIG.gold.start);
    BL.UI.setLevel(1);
    loadBest();
    document.getElementById("continue-button").style.display = hasSave() ? "" : "none";
    BL.UI.show("screen-title");

    // Only for automated tests: lets a test script look at the game state
    BL.Main = { state: state };
})();
