// ui.js
// Draws the DOM screens. No game rules in here: main.js decides what happens,
// this file only shows it.

window.BL = window.BL || {};

BL.UI = {};

// How many lines the event log keeps
BL.UI.maxLogLines = 40;

// ---------- Small helpers ----------

// Remove every child from an element
BL.UI.clear = function (element) {
    while (element.firstChild) {
        element.removeChild(element.firstChild);
    }
};

// Make an element with an optional class and text
// Small pixel icon for a trait or skill (made by tools/make_effects.py).
// kind: "boss" (boss trait), "gene" (gene trait) or "skill" (class skill).
// If the image is missing it simply removes itself.
BL.UI.iconImage = function (kind, key) {
    const image = document.createElement("img");
    image.className = "trait-icon";
    image.alt = "";
    image.src = "assets/effects/icons/" + kind + "_" + key + ".png";
    image.onerror = function () {
        image.remove();
    };
    return image;
};

// A chip with an icon and a label
BL.UI.iconChip = function (className, kind, key, label) {
    const chip = BL.UI.makeElement("span", className);
    chip.appendChild(BL.UI.iconImage(kind, key));
    chip.appendChild(document.createTextNode(label));
    return chip;
};

BL.UI.makeElement = function (tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) {
        element.className = className;
    }
    if (text !== undefined && text !== null) {
        element.textContent = text;
    }
    return element;
};

// Round a number for display (one decimal, but whole numbers stay whole)
BL.UI.formatNumber = function (value) {
    if (typeof value !== "number" || isNaN(value)) {
        return "-";
    }
    const rounded = Math.round(value * 10) / 10;
    return String(rounded);
};

// Colour and label of a role, with a fallback if the role is unknown
BL.UI.roleColor = function (role) {
    const roleData = BL.CONFIG.roles[role];
    if (roleData) {
        return roleData.color;
    }
    return "#888888";
};

BL.UI.roleLabel = function (role) {
    const roleData = BL.CONFIG.roles[role];
    if (roleData) {
        return roleData.label;
    }
    return role;
};

// ---------- Screens and top bar ----------

// Show one screen and hide the others
BL.UI.show = function (screenId) {
    const screens = document.querySelectorAll(".screen");
    for (let i = 0; i < screens.length; i++) {
        screens[i].classList.remove("active");
    }
    const screen = document.getElementById(screenId);
    if (screen) {
        screen.classList.add("active");
    }
    // The animated title scene only runs while you can see it
    if (BL.Title) {
        if (screenId === "screen-title") {
            BL.Title.start();
        } else {
            BL.Title.stop();
        }
    }
};

BL.UI.setGold = function (amount) {
    document.getElementById("gold-value").textContent = amount;
    const breedingGold = document.getElementById("breeding-gold");
    if (breedingGold) {
        breedingGold.textContent = amount;
    }
};

BL.UI.setLevel = function (level) {
    document.getElementById("level-value").textContent = level;
};

BL.UI.setBest = function (level) {
    const best = document.getElementById("best-value");
    if (best) {
        best.textContent = level;
    }
};

// Add a line to the event log (newest at the top)
BL.UI.log = function (message) {
    const logList = document.getElementById("event-log");
    if (!logList) {
        return;
    }
    const line = BL.UI.makeElement("li", null, message);
    logList.insertBefore(line, logList.firstChild);

    // Drop old lines so the log does not grow forever
    while (logList.children.length > BL.UI.maxLogLines) {
        logList.removeChild(logList.lastChild);
    }
};

// ---------- Creature cards ----------

// Build one creature card.
// options.selectable: card can be clicked
// options.selected:   card is highlighted
// options.onSelect:   function(creature) called on click
BL.UI.createCreatureCard = function (creature, options) {
    options = options || {};

    const card = BL.UI.makeElement("div", "creature-card");
    if (!creature.alive) {
        card.classList.add("dead");
    }

    // Role colour stripe on the left
    const stripe = BL.UI.makeElement("div", "stripe");
    stripe.style.background = BL.UI.roleColor(creature.role);
    card.appendChild(stripe);

    // Name (and a dead marker)
    let nameText = creature.name;
    if (!creature.alive) {
        nameText = nameText + " (dead)";
    }
    card.appendChild(BL.UI.makeElement("div", "card-name", nameText));

    // Short stat line from party.js
    card.appendChild(BL.UI.makeElement("div", "card-describe", BL.Party.describe(creature)));

    // Abilities
    const abilityLabels = [];
    for (let i = 0; i < creature.abilities.length; i++) {
        const abilityKey = creature.abilities[i];
        const ability = BL.CONFIG.abilities[abilityKey];
        if (ability) {
            abilityLabels.push(ability.label);
        } else {
            abilityLabels.push(abilityKey);
        }
    }
    let abilityText = "No abilities";
    if (abilityLabels.length > 0) {
        abilityText = abilityLabels.join(", ");
    }
    const abilitiesLine = BL.UI.makeElement("div", "card-abilities", abilityText);
    BL.UI.addAbilityIcons(abilitiesLine, creature.abilities, abilityLabels);
    card.appendChild(abilitiesLine);

    // Chromosome bar (child cards show which parent each gene came from)
    card.appendChild(BL.UI.creatureChromosome(creature));
    if (creature.origin && creature.generation > 1 && options && options.showOrigin) {
        card.appendChild(BL.UI.makeElement("div", "origin-line",
            "A: " + creature.origin.parentA + "  x  B: " + creature.origin.parentB));
    }

    // Class skills
    const skills = creature.skills || [];
    if (skills.length > 0) {
        const skillLine = BL.UI.makeElement("div", "card-skills", "Skills: ");
        for (let i = 0; i < skills.length; i++) {
            skillLine.appendChild(BL.UI.iconChip("skill-chip", "skill", skills[i], BL.Party.skillLabel(skills[i])));
        }
        card.appendChild(skillLine);
    }

    // Genetic traits (shown ones by name, hidden ones only counted)
    const shown = BL.Party.shownGeneTraits(creature);
    const hiddenCount = BL.Party.hiddenGeneCount(creature);
    if (shown.length > 0 || hiddenCount > 0) {
        const traitLine = BL.UI.makeElement("div", "card-genes");
        for (let i = 0; i < shown.length; i++) {
            const info = BL.CONFIG.geneTraits[shown[i]];
            const chip = BL.UI.iconChip("gene-chip " + info.rarity, "gene", shown[i], info.label);
            chip.title = info.good + ". Cost: " + info.cost + ".";
            traitLine.appendChild(chip);
        }
        if (hiddenCount > 0) {
            const hiddenChip = BL.UI.makeElement("span", "gene-chip hidden-gene", hiddenCount + " hidden");
            hiddenChip.title = "Hidden (recessive) genes show only when a child gets a copy from both parents.";
            traitLine.appendChild(hiddenChip);
        }
        card.appendChild(traitLine);
    }

    // Generation and last fitness
    const metaText = "Gen " + creature.generation + "  |  Fitness " + BL.UI.formatNumber(creature.fitness);
    card.appendChild(BL.UI.makeElement("div", "card-meta", metaText));

    // Clicking
    if (options.selectable) {
        card.classList.add("selectable");
        card.addEventListener("click", function () {
            if (options.onSelect) {
                options.onSelect(creature);
            }
        });
    }
    if (options.selected) {
        card.classList.add("selected");
    }

    return card;
};

// Put a small pixel icon in front of each ability name, if the icon exists
// (paths come from BL.ASSET_DATA, made by tools/build_asset_index.py).
BL.UI.addAbilityIcons = function (line, abilityKeys, abilityLabels) {
    if (!BL.ASSET_DATA || abilityKeys.length === 0) {
        return;     // keep the plain text line
    }
    BL.UI.clear(line);
    for (let i = 0; i < abilityKeys.length; i++) {
        const icon = BL.ASSET_DATA.effects["icon_" + abilityKeys[i]];
        if (icon) {
            const image = BL.UI.makeElement("img", "ability-icon");
            image.src = icon.path;
            image.alt = "";
            image.onerror = function () {
                image.remove();
            };
            line.appendChild(image);
        }
        let label = abilityLabels[i];
        if (i < abilityKeys.length - 1) {
            label = label + ", ";
        }
        line.appendChild(document.createTextNode(label));
    }
};

// A row of small buttons for a card. Each action: { label, onClick, disabled, title }
BL.UI.makeActionRow = function (actions) {
    const row = BL.UI.makeElement("div", "card-actions");
    for (let j = 0; j < actions.length; j++) {
        const action = actions[j];
        const button = BL.UI.makeElement("button", "card-action", action.label);
        button.disabled = Boolean(action.disabled);
        if (action.title) button.title = action.title;
        button.addEventListener("click", function (event) {
            event.stopPropagation();     // don't also pick it as a parent
            action.onClick();
        });
        row.appendChild(button);
    }
    return row;
};

// Fill a container with creature cards.
// options.selectable, options.onSelect: see createCreatureCard
// options.selectedIds: array of creature ids to highlight
BL.UI.renderPartyList = function (container, party, options) {
    options = options || {};
    BL.UI.clear(container);

    const selectedIds = options.selectedIds || [];

    for (let i = 0; i < party.length; i++) {
        const creature = party[i];
        const card = BL.UI.createCreatureCard(creature, {
            selectable: options.selectable,
            onSelect: options.onSelect,
            selected: selectedIds.indexOf(creature.id) !== -1
        });
        // Optional buttons under the card (Retire, Recall, Dismiss, Train)
        if (options.actions) {
            const actions = options.actions(creature);
            if (actions.length > 0) card.appendChild(BL.UI.makeActionRow(actions));
        }
        container.appendChild(card);
    }

    if (party.length === 0) {
        container.appendChild(BL.UI.makeElement("p", "hint", "No creatures."));
    }
};

// ---------- Lists of change strings ----------

// Simple bullet list of strings (used for boss changes and mutation changes)
BL.UI.renderChangeList = function (container, changes, emptyText) {
    BL.UI.clear(container);
    const list = BL.UI.makeElement("ul", "change-list");

    if (!changes || changes.length === 0) {
        list.classList.add("empty");
        list.appendChild(BL.UI.makeElement("li", null, emptyText || "No changes."));
    } else {
        for (let i = 0; i < changes.length; i++) {
            list.appendChild(BL.UI.makeElement("li", null, changes[i]));
        }
    }

    container.appendChild(list);
};

BL.UI.renderBossChanges = function (container, changes) {
    BL.UI.renderChangeList(container, changes, "The boss did not change much.");
};

// ---------- Results table ----------

// Per creature stats table. Reads fitness from the creature objects in party,
// so main.js must score fitness before calling this.
BL.UI.renderResults = function (container, result, party) {
    BL.UI.clear(container);

    const table = BL.UI.makeElement("table", "results");

    // Header row
    const headers = ["Name", "Role", "Damage dealt", "Damage taken", "Healing", "Time alive", "Aggro time", "HP left", "Fitness"];
    const headRow = document.createElement("tr");
    for (let i = 0; i < headers.length; i++) {
        headRow.appendChild(BL.UI.makeElement("th", null, headers[i]));
    }
    const thead = document.createElement("thead");
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");

    // One row per creature that started the fight
    const memberIds = Object.keys(result.members);
    for (let i = 0; i < memberIds.length; i++) {
        const id = memberIds[i];
        const member = result.members[id];
        const stats = result.stats[id] || {};

        // Find the creature object to read its fitness
        let creature = null;
        for (let j = 0; j < party.length; j++) {
            if (party[j].id === id) {
                creature = party[j];
            }
        }

        const row = document.createElement("tr");
        if (stats.died) {
            row.className = "dead";
        }

        // Name cell (with dead marker)
        let nameText = member.name;
        if (stats.died) {
            nameText = nameText + " (died)";
        }
        row.appendChild(BL.UI.makeElement("td", null, nameText));

        // Role cell with a coloured dot
        const roleCell = document.createElement("td");
        const dot = BL.UI.makeElement("span", "role-dot");
        dot.style.background = BL.UI.roleColor(member.role);
        roleCell.appendChild(dot);
        roleCell.appendChild(document.createTextNode(BL.UI.roleLabel(member.role)));
        row.appendChild(roleCell);

        row.appendChild(BL.UI.makeElement("td", null, BL.UI.formatNumber(stats.damageDealt)));
        row.appendChild(BL.UI.makeElement("td", null, BL.UI.formatNumber(stats.damageTaken)));
        row.appendChild(BL.UI.makeElement("td", null, BL.UI.formatNumber(stats.healingDone)));
        row.appendChild(BL.UI.makeElement("td", null, BL.UI.formatNumber(stats.timeAlive) + "s"));
        row.appendChild(BL.UI.makeElement("td", null, BL.UI.formatNumber(stats.aggroTime) + "s"));

        const hpText = BL.UI.formatNumber(member.hpLeft) + " / " + BL.UI.formatNumber(member.maxHp);
        row.appendChild(BL.UI.makeElement("td", null, hpText));

        let fitnessText = "-";
        if (creature) {
            fitnessText = BL.UI.formatNumber(creature.fitness);
        }
        row.appendChild(BL.UI.makeElement("td", null, fitnessText));

        tbody.appendChild(row);
    }

    table.appendChild(tbody);
    container.appendChild(table);
};

// ---------- Gold upgrades ----------

// One button per trait: raise its cap
BL.UI.renderCapUpgrades = function (container, gold, onBuy) {
    BL.UI.clear(container);
    for (const key in BL.CONFIG.traits) {
        const trait = BL.CONFIG.traits[key];
        const cost = BL.Party.capUpgradeCost(key);
        const now = BL.Party.capOf(key);
        const button = BL.UI.makeElement("button", "upgrade-button",
            trait.label + " cap " + now + " -> " + (now + trait.capStep) + "  (" + cost + " gold)");
        button.disabled = gold < cost;
        button.addEventListener("click", function () {
            onBuy(key);
        });
        container.appendChild(button);
    }
};

// Class skills: buy to unlock, then children of a matching role can gain them
BL.UI.renderSkillShop = function (container, gold, unlocked, onBuy) {
    BL.UI.clear(container);
    for (const key in BL.CONFIG.skills) {
        const skill = BL.CONFIG.skills[key];
        const roleNames = [];
        for (let i = 0; i < skill.roles.length; i++) {
            roleNames.push(BL.UI.roleLabel(skill.roles[i]));
        }
        const row = BL.UI.makeElement("div", "skill-row");
        row.appendChild(BL.UI.iconImage("skill", key));
        const button = BL.UI.makeElement("button", "upgrade-button", skill.label + " (" + skill.cost + " gold)");
        if (unlocked.indexOf(key) !== -1) {
            button.textContent = skill.label + ": unlocked";
            button.disabled = true;
            row.classList.add("unlocked");
        } else {
            button.disabled = gold < skill.cost;
            button.addEventListener("click", function () {
                onBuy(key);
            });
        }
        row.appendChild(button);
        row.appendChild(BL.UI.makeElement("span", "hint", " " + roleNames.join(" / ") + ": " + skill.text));
        container.appendChild(row);
    }
};

// ---------- Breeding preview ----------

function percent(value) {
    return Math.round(value * 100) + "%";
}

BL.UI.buildPreview = function (info) {
    const box = BL.UI.makeElement("div", "preview");
    box.appendChild(BL.UI.makeElement("div", "preview-title", "Likely child"));

    // Role odds
    const roleParts = [];
    for (const role in info.roleOdds) {
        if (info.roleOdds[role] >= 0.01) {
            roleParts.push(BL.UI.roleLabel(role) + " " + percent(info.roleOdds[role]));
        }
    }
    box.appendChild(BL.UI.makeElement("div", null, "Role: " + roleParts.join(", ")));

    // Stat ranges
    const statParts = [];
    for (const key in info.statRanges) {
        const range = info.statRanges[key];
        let text = BL.CONFIG.traits[key].label + " " + BL.UI.formatNumber(range.low);
        if (range.high !== range.low) {
            text = text + "-" + BL.UI.formatNumber(range.high);
        }
        statParts.push(text + " (cap " + range.cap + ")");
    }
    box.appendChild(BL.UI.makeElement("div", null, "Stats before mutation: " + statParts.join(", ")));
    box.appendChild(BL.UI.makeElement("div", "hint", "Each stat has a " + percent(info.statRanges.hp.mutationChance) + " chance to mutate."));

    // Genetic traits
    const traitParts = [];
    for (const id in info.traitOdds) {
        const odds = info.traitOdds[id];
        let text = BL.CONFIG.geneTraits[id].label + ": shows " + percent(odds.shows);
        if (odds.hidden > 0.005) {
            text = text + ", carried hidden " + percent(odds.hidden);
        }
        traitParts.push(text);
    }
    if (traitParts.length > 0) {
        box.appendChild(BL.UI.makeElement("div", null, "Traits: " + traitParts.join("; ")));
    }
    box.appendChild(BL.UI.makeElement("div", null, "New trait by mutation: " + percent(info.newTraitChance)));

    for (let i = 0; i < info.warnings.length; i++) {
        box.appendChild(BL.UI.makeElement("div", "warning", info.warnings[i]));
    }
    return box;
};

// ---------- Run history ----------

BL.UI.renderHistory = function (container, history) {
    if (!container) {
        return;
    }
    BL.UI.clear(container);
    if (!history || history.length === 0) {
        container.appendChild(BL.UI.makeElement("p", "hint", "No fights yet."));
        return;
    }
    const list = BL.UI.makeElement("ul", "history");
    // Newest first
    for (let i = history.length - 1; i >= 0; i--) {
        const entry = history[i];
        let text = "Level " + entry.level + " (" + entry.bossName + "): " + (entry.won ? "won" : "lost") +
            " in " + entry.duration + "s, gen " + entry.generation;
        if (entry.fell.length > 0) {
            text = text + ", fell: " + entry.fell.join(", ");
        }
        const item = BL.UI.makeElement("li", entry.won ? "won" : "lost", text);
        if (entry.bossChanges.length > 0) {
            item.appendChild(BL.UI.makeElement("div", "hint", "Boss: " + entry.bossChanges.join("; ")));
        }
        list.appendChild(item);
    }
    container.appendChild(list);
};

// ---------- Live feed (skills used during the fight) ----------

BL.UI.maxFeedLines = 9;

BL.UI.clearFeed = function () {
    const feed = document.getElementById("fight-feed");
    if (feed) {
        BL.UI.clear(feed);
    }
};

// entry: { time, text, kind } where kind is "boss", "party", "phase" or "death"
BL.UI.addFeedLine = function (entry) {
    const feed = document.getElementById("fight-feed");
    if (!feed) {
        return;
    }
    const line = BL.UI.makeElement("li", "feed-" + entry.kind);
    line.appendChild(BL.UI.makeElement("span", "feed-time", entry.time + "s "));
    line.appendChild(document.createTextNode(entry.text));
    feed.insertBefore(line, feed.firstChild);
    while (feed.children.length > BL.UI.maxFeedLines) {
        feed.removeChild(feed.lastChild);
    }
};

// ---------- Scouting report and victory rewards ----------

BL.UI.renderScouting = function (container, level, bossName, lines) {
    BL.UI.clear(container);
    // Portrait of this boss type, if its art exists
    const title = BL.UI.makeElement("div", "scout-title");
    const portrait = document.createElement("img");
    portrait.className = "scout-portrait";
    portrait.alt = "";
    portrait.src = "assets/sprites/" + BL.Boss.bossSheet(level) + ".png";
    portrait.onerror = function () {
        portrait.remove();
    };
    title.appendChild(portrait);
    title.appendChild(document.createTextNode("Scouting: level " + level + ", " + bossName));
    container.appendChild(title);
    const list = BL.UI.makeElement("ul", "scout-list");
    for (let i = 0; i < lines.length; i++) {
        let className = null;
        if (lines[i].indexOf("APEX") === 0) className = "scout-apex";
        if (lines[i].indexOf("New skill") === 0) className = "scout-new";
        list.appendChild(BL.UI.makeElement("li", className, lines[i]));
    }
    container.appendChild(list);
};

// rewards: list from main.js; onPick(index) is called when a card is clicked
BL.UI.renderRewards = function (container, rewards, onPick) {
    BL.UI.clear(container);
    if (!rewards || rewards.length === 0) {
        return;
    }
    container.appendChild(BL.UI.makeElement("h2", null, "Victory reward: pick one"));
    const row = BL.UI.makeElement("div", "reward-row");
    for (let i = 0; i < rewards.length; i++) {
        const info = BL.describeReward(rewards[i]);
        const card = BL.UI.makeElement("button", "reward-card reward-" + rewards[i].type);
        const title = BL.UI.makeElement("div", "reward-title");
        if (rewards[i].type === "gene") title.appendChild(BL.UI.iconImage("gene", rewards[i].gene));
        if (rewards[i].type === "skill") title.appendChild(BL.UI.iconImage("skill", rewards[i].skill));
        title.appendChild(document.createTextNode(info.title));
        card.appendChild(title);
        card.appendChild(BL.UI.makeElement("div", "reward-text", info.text));
        card.addEventListener("click", function () {
            onPick(i);
        });
        row.appendChild(card);
    }
    container.appendChild(row);
};

// ---------- Chromosome bars: one coloured block per gene ----------
// Darker = low value, brighter = high value (relative to the gene's range).
// Under a child's block: blue = from Parent A, orange = from Parent B.
// A glowing yellow outline = the mutation changed that gene.

function geneColor(value01) {
    const v = BL.clamp(value01, 0, 1);
    return "hsl(" + Math.round(200 - 170 * v) + ", 70%, " + Math.round(22 + 40 * v) + "%)";
}

// blocks: [{ label, value (0..1), color (optional), source ("A" / "B" / null), mutated }]
BL.UI.buildChromosome = function (blocks, small) {
    const bar = BL.UI.makeElement("div", small ? "chromosome small" : "chromosome");
    for (let i = 0; i < blocks.length; i++) {
        const block = blocks[i];
        let className = "gene-block";
        if (block.source === "A") className += " src-a";
        if (block.source === "B") className += " src-b";
        if (block.mutated) className += " mutated";
        const cell = BL.UI.makeElement("span", className);
        cell.style.background = block.color || geneColor(block.value);
        let tip = block.label;
        if (block.text) tip += ": " + block.text;
        if (block.source) tip += " (from Parent " + block.source + ")";
        if (block.mutated) tip += " - mutated";
        cell.title = tip;
        bar.appendChild(cell);
    }
    return bar;
};

// A creature's chromosome: role, then each trait (relative to its current cap)
BL.UI.creatureChromosome = function (creature) {
    const origin = creature.origin || null;
    const blocks = [{
        label: "Role",
        text: BL.UI.roleLabel(creature.role),
        color: BL.CONFIG.roles[creature.role].color,
        source: origin ? origin.sources.role : null,
        mutated: origin ? origin.mutated.indexOf("role") !== -1 : false
    }];
    for (const key in BL.CONFIG.traits) {
        const trait = BL.CONFIG.traits[key];
        const value = creature.traits[key];
        blocks.push({
            label: trait.label,
            text: BL.UI.formatNumber(value),
            value: (value - trait.min) / (BL.Party.capOf(key) - trait.min),
            source: origin ? origin.sources[key] : null,
            mutated: origin ? origin.mutated.indexOf(key) !== -1 : false
        });
    }
    return BL.UI.buildChromosome(blocks, false);
};

// A boss pattern's chromosome: every gene in CONFIG.bossGenes
function patternChromosome(genes, sources, mutated) {
    const blocks = [];
    for (const geneName in BL.CONFIG.bossGenes) {
        const info = BL.CONFIG.bossGenes[geneName];
        blocks.push({
            label: info.label,
            text: Number(genes[geneName]).toFixed(2),
            value: (genes[geneName] - info.min) / (info.max - info.min),
            source: sources ? sources[geneName] : null,
            mutated: mutated ? mutated.indexOf(geneName) !== -1 : false
        });
    }
    return BL.UI.buildChromosome(blocks, true);
}

function chromosomeLegend(withSources) {
    const legend = BL.UI.makeElement("div", "chromosome-legend");
    legend.appendChild(BL.UI.makeElement("span", null, "Each block is one gene: dark = low, bright = high. "));
    if (withSources) {
        legend.appendChild(BL.UI.makeElement("span", "legend-a", "From Parent A "));
        legend.appendChild(BL.UI.makeElement("span", "legend-b", "From Parent B "));
        legend.appendChild(BL.UI.makeElement("span", "legend-m", "Mutated"));
    }
    return legend;
}

// ---------- Boss evolution view (results screen) ----------

BL.UI.renderEvolution = function (container, report) {
    BL.UI.clear(container);
    if (!report) {
        return;
    }
    let bestFitness = 0.0001;
    for (let i = 0; i < report.before.length; i++) {
        bestFitness = Math.max(bestFitness, report.before[i].fitness);
    }

    // Last generation, best first, with what selection did to each
    container.appendChild(BL.UI.makeElement("div", "evo-heading", "1. Selection: how each pattern scored (damage per second while in control)"));
    const oldRow = BL.UI.makeElement("div", "evo-row");
    for (let i = 0; i < report.before.length; i++) {
        const pattern = report.before[i];
        const card = BL.UI.makeElement("div", "evo-card status-" + pattern.status);
        let statusText = "Can breed";
        if (pattern.status === "elite") statusText = "Best: kept unchanged";
        if (pattern.status === "culled") statusText = "Culled";
        card.appendChild(BL.UI.makeElement("div", "evo-title", pattern.label));
        card.appendChild(BL.UI.makeElement("div", "evo-status", statusText));
        const bar = BL.UI.makeElement("div", "fitness-bar");
        const fill = BL.UI.makeElement("div", "fitness-fill");
        fill.style.width = Math.round(pattern.fitness / bestFitness * 100) + "%";
        bar.appendChild(fill);
        card.appendChild(bar);
        card.appendChild(BL.UI.makeElement("div", "evo-number", "Fitness " + pattern.fitness.toFixed(1)));
        card.appendChild(patternChromosome(pattern.genes, null, null));
        oldRow.appendChild(card);
    }
    container.appendChild(oldRow);

    // New generation: the elite, then children with their parents and mutations
    container.appendChild(BL.UI.makeElement("div", "evo-heading", "2. Crossover and 3. mutation: the next generation"));
    const newRow = BL.UI.makeElement("div", "evo-row");
    for (let i = 0; i < report.after.length; i++) {
        const pattern = report.after[i];
        const card = BL.UI.makeElement("div", "evo-card " + (pattern.kind === "elite" ? "status-elite" : "status-child"));
        card.appendChild(BL.UI.makeElement("div", "evo-title", "New pattern " + (i + 1)));
        if (pattern.kind === "elite") {
            card.appendChild(BL.UI.makeElement("div", "evo-status", "Copy of " + pattern.parents[0] + " (elitism)"));
        } else {
            card.appendChild(BL.UI.makeElement("div", "evo-status",
                "A: " + pattern.parents[0] + "  x  B: " + pattern.parents[1]));
            card.appendChild(BL.UI.makeElement("div", "evo-number", pattern.mutated.length + " gene(s) mutated"));
        }
        card.appendChild(patternChromosome(pattern.genes, pattern.kind === "child" ? pattern.sources : null, pattern.mutated));
        if (pattern.traits.length > 0) {
            const traitLine = BL.UI.makeElement("div", "evo-traits", "Traits: ");
            for (let t = 0; t < pattern.traits.length; t++) {
                const traitName = pattern.traits[t];
                traitLine.appendChild(BL.UI.iconChip("boss-chip", "boss", traitName, BL.CONFIG.bossTraits[traitName].label));
            }
            card.appendChild(traitLine);
        }
        newRow.appendChild(card);
    }
    container.appendChild(newRow);
    container.appendChild(chromosomeLegend(true));
};

// ---------- Arms-race chart (History tab) ----------
// Two small line charts drawn on canvases: each side's fitness per fight, and
// how a few boss genes drift as it adapts to you.

function drawLineChart(canvas, series, xLabels, title, note) {
    const ctx = canvas.getContext("2d");
    const width = canvas.width;
    const height = canvas.height;
    const left = 36;
    const right = 10;
    const top = 44;
    const bottom = 22;
    ctx.fillStyle = "#151820";
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = "#d8d8e0";
    ctx.font = "bold 12px sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(title, 8, 16);
    if (note) {
        ctx.fillStyle = "#7d8292";
        ctx.font = "11px sans-serif";
        ctx.textAlign = "right";
        ctx.fillText(note, width - 8, 16);
    }

    // Grid: 0, 50%, 100%
    ctx.strokeStyle = "#262a35";
    ctx.lineWidth = 1;
    ctx.fillStyle = "#7d8292";
    ctx.font = "10px sans-serif";
    ctx.textAlign = "right";
    for (let g = 0; g <= 2; g++) {
        const y = top + (height - top - bottom) * (1 - g / 2);
        ctx.beginPath();
        ctx.moveTo(left, y);
        ctx.lineTo(width - right, y);
        ctx.stroke();
        ctx.fillText((g * 50) + "%", left - 4, y + 3);
    }

    const count = xLabels.length;
    const xAt = function (i) {
        if (count <= 1) return left + (width - left - right) / 2;
        return left + (width - left - right) * i / (count - 1);
    };
    // X labels (level of each fight), thinned out if there are many
    ctx.textAlign = "center";
    const step = Math.max(1, Math.ceil(count / 12));
    for (let i = 0; i < count; i += step) {
        ctx.fillText(xLabels[i], xAt(i), height - 6);
    }

    // Lines, with a dot on each point, and a legend
    let legendX = left;
    for (let s = 0; s < series.length; s++) {
        const line = series[s];
        ctx.strokeStyle = line.color;
        ctx.fillStyle = line.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i < line.values.length; i++) {
            const y = top + (height - top - bottom) * (1 - BL.clamp(line.values[i], 0, 1));
            if (i === 0) ctx.moveTo(xAt(i), y); else ctx.lineTo(xAt(i), y);
        }
        ctx.stroke();
        for (let i = 0; i < line.values.length; i++) {
            const y = top + (height - top - bottom) * (1 - BL.clamp(line.values[i], 0, 1));
            ctx.beginPath();
            ctx.arc(xAt(i), y, 2.5, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    // Legend below the title
    ctx.font = "11px sans-serif";
    ctx.textAlign = "left";
    for (let s = 0; s < series.length; s++) {
        ctx.fillStyle = series[s].color;
        ctx.fillRect(legendX, 27, 10, 3);
        ctx.fillText(series[s].label, legendX + 14, 32);
        legendX += ctx.measureText(series[s].label).width + 30;
    }
}

BL.UI.renderArmsRace = function (container, history) {
    if (!container) {
        return;
    }
    BL.UI.clear(container);
    const points = [];
    const labels = [];
    for (let i = 0; i < history.length; i++) {
        if (history[i].arms) {
            points.push(history[i].arms);
            labels.push("L" + history[i].level + (history[i].won ? "" : "x"));
        }
    }
    if (points.length < 2) {
        container.appendChild(BL.UI.makeElement("p", "hint", "Fight a few more times to see the arms race."));
        return;
    }

    // Each fitness line is scaled to its own best fight, so both fit on one chart
    let partyBest = 0.0001;
    let bossBest = 0.0001;
    for (let i = 0; i < points.length; i++) {
        partyBest = Math.max(partyBest, points[i].partyFitness);
        bossBest = Math.max(bossBest, points[i].bossFitness);
    }
    const partyLine = [];
    const bossLine = [];
    for (let i = 0; i < points.length; i++) {
        partyLine.push(points[i].partyFitness / partyBest);
        bossLine.push(points[i].bossFitness / bossBest);
    }
    const fitnessCanvas = document.createElement("canvas");
    fitnessCanvas.width = 640;
    fitnessCanvas.height = 220;
    fitnessCanvas.className = "chart";
    drawLineChart(fitnessCanvas, [
        { label: "Your party (avg fitness)", color: "#3ddc84", values: partyLine },
        { label: "Boss (best pattern)", color: "#ff6b6b", values: bossLine }
    ], labels, "Fitness per fight", "each line as % of its own best");
    container.appendChild(fitnessCanvas);

    const geneLines = [
        { gene: "targetHealer", label: "Targets healers", color: "#f2d544" },
        { gene: "targetLowHp", label: "Targets low HP", color: "#ff9b8a" },
        { gene: "aggression", label: "Aggression", color: "#ff8a3d" },
        { gene: "aoeSize", label: "Area size", color: "#c58cff" }
    ];
    const series = [];
    for (let g = 0; g < geneLines.length; g++) {
        const values = [];
        for (let i = 0; i < points.length; i++) {
            values.push(points[i].genes[geneLines[g].gene] || 0);
        }
        series.push({ label: geneLines[g].label, color: geneLines[g].color, values: values });
    }
    const geneCanvas = document.createElement("canvas");
    geneCanvas.width = 640;
    geneCanvas.height = 220;
    geneCanvas.className = "chart";
    drawLineChart(geneCanvas, series, labels, "Boss genes after each fight (population average)", "% of each gene's range");
    container.appendChild(geneCanvas);
    container.appendChild(BL.UI.makeElement("p", "hint", "x = level of the fight (an x after it means you lost). When one side climbs, the other has to answer: that is coevolution."));
};
