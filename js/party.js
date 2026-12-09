// party.js
// The player's population of creatures, and the genetic algorithm (GA) parts
// the player uses to breed them: crossover, mutation and fitness.
// Everything (roles, traits, abilities, gold) is read from BL.CONFIG.

window.BL = window.BL || {};

// Everything is inside this wrapper function so our helper names
// (makeName, roundTrait, ...) stay private and cannot clash with
// helpers of the same name in other script files.
(function () {

BL.Party = {};

// Gold-bought cap upgrades per trait, e.g. { hp: 2 } = HP cap raised twice.
// main.js owns this object and keeps it in the save.
BL.Party.caps = {};

// Skills the player has unlocked with gold. Only these can appear by mutation.
BL.Party.unlockedSkills = [];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

// Syllables used to build simple random names like "Torvak" or "Milaru"
const NAME_SYLLABLES = [
    "ka", "to", "ri", "mo", "la", "vek", "dra", "zu", "ne", "sha",
    "gor", "mi", "tha", "bru", "el", "or", "fin", "ash", "ru", "ven"
];

// Make a random name from 2 or 3 syllables, first letter in capitals
function makeName() {
    const syllableCount = BL.randInt(2, 3);
    let name = "";
    for (let i = 0; i < syllableCount; i++) {
        name = name + BL.pick(NAME_SYLLABLES);
    }
    return name.charAt(0).toUpperCase() + name.slice(1);
}

// List of role keys from the config, e.g. ["tank", "warrior", "archer", "healer"]
function getRoleKeys() {
    return Object.keys(BL.CONFIG.roles);
}

// List of trait keys from the config, e.g. ["hp", "power", "speed", "range"]
function getTraitKeys() {
    return Object.keys(BL.CONFIG.traits);
}

// List of ability keys from the config
function getAbilityKeys() {
    return Object.keys(BL.CONFIG.abilities);
}

// Readable name of a role, e.g. "warrior" -> "Warrior"
function roleLabel(roleKey) {
    const role = BL.CONFIG.roles[roleKey];
    if (role && role.label) {
        return role.label;
    }
    return roleKey;
}

// Readable name of a trait, e.g. "power" -> "PWR"
function traitLabel(traitKey) {
    const trait = BL.CONFIG.traits[traitKey];
    if (trait && trait.label) {
        return trait.label;
    }
    return traitKey;
}

// Readable name of an ability, e.g. "fury" -> "Fury"
function abilityLabel(abilityKey) {
    const ability = BL.CONFIG.abilities[abilityKey];
    if (ability && ability.label) {
        return ability.label;
    }
    return abilityKey;
}

// Round a trait value. hp/power/speed/range are whole numbers in this game.
// If a designer adds a trait with a small range (for example 0..1),
// we keep 2 decimals instead so it does not get rounded away.
function roundTrait(traitKey, value) {
    const trait = BL.CONFIG.traits[traitKey];
    const size = trait.max - trait.min;
    if (size >= 10) {
        return Math.round(value);
    }
    return Math.round(value * 100) / 100;
}

// The highest a trait can go right now: its starting cap plus every gold upgrade
function capOf(traitKey) {
    const trait = BL.CONFIG.traits[traitKey];
    const upgrades = BL.Party.caps[traitKey] || 0;
    const step = trait.capStep || 0;
    return trait.max + step * upgrades;
}

// Clamp a trait to its min..cap, then round it
function fixTrait(traitKey, value) {
    const trait = BL.CONFIG.traits[traitKey];
    const clamped = BL.clamp(value, trait.min, capOf(traitKey));
    return roundTrait(traitKey, clamped);
}

// Readable names for skills and genetic traits
function skillLabel(skillKey) {
    const skill = BL.CONFIG.skills[skillKey];
    if (skill && skill.label) {
        return skill.label;
    }
    return skillKey;
}

function geneTraitLabel(traitKey) {
    const geneTrait = BL.CONFIG.geneTraits[traitKey];
    if (geneTrait && geneTrait.label) {
        return geneTrait.label;
    }
    return traitKey;
}

// Can a creature of this role use this skill?
function skillSuitsRole(skillKey, role) {
    const skill = BL.CONFIG.skills[skillKey];
    return Boolean(skill && skill.roles.indexOf(role) !== -1);
}

// Make a new creature object with all the fields from the contract
// skills: list of skill keys. geneTraits: list of { id, hidden } copies.
function makeCreatureObject(role, traits, abilities, generation, parents, skills, geneTraits) {
    return {
        id: BL.newId(),
        name: makeName(),
        role: role,
        traits: traits,
        abilities: abilities,
        skills: skills || [],
        geneTraits: geneTraits || [],
        generation: generation,
        parents: parents,
        fitness: 0,
        fights: 0,
        alive: true
    };
}

// ---------------------------------------------------------------------------
// Creating creatures
// ---------------------------------------------------------------------------

// A fresh creature: starts from the role's "base" traits with a little
// random variation, so two starter creatures of the same role are not identical.
// role is optional: if it is missing we pick a random role.
function randomCreature(role) {
    if (!role) {
        role = BL.pick(getRoleKeys());
    }
    const roleData = BL.CONFIG.roles[role];
    const base = roleData.base || {};
    const traitKeys = getTraitKeys();

    const traits = {};
    for (let i = 0; i < traitKeys.length; i++) {
        const key = traitKeys[i];
        const trait = BL.CONFIG.traits[key];

        // Start from the role's base value, or the middle of the range if the role has none
        let value = base[key];
        if (value === undefined) {
            value = (trait.min + trait.max) / 2;
        }

        // Small random variation, same size as one mutation step
        const noise = BL.gaussian() * (trait.max - trait.min) * BL.CONFIG.mutationStrength;
        traits[key] = fixTrait(key, value + noise);
    }

    // Some starters already carry a genetic trait, and some carry a hidden one
    const geneTraits = [];
    if (BL.chance(0.4)) {
        geneTraits.push({ id: randomGeneTrait([]), hidden: false });
    }
    if (BL.chance(0.3)) {
        const held = geneTraits.map(function (copy) { return copy.id; });
        const hiddenId = randomGeneTrait(held);
        if (hiddenId) {
            geneTraits.push({ id: hiddenId, hidden: true });
        }
    }

    return makeCreatureObject(role, traits, [], 1, [], [], geneTraits);
}

// The starting party: CONFIG.partySize creatures, one per role in config order.
// If partySize is bigger than the number of roles, we wrap around the role list.
function starterParty() {
    const roleKeys = getRoleKeys();
    const party = [];
    for (let i = 0; i < BL.CONFIG.partySize; i++) {
        const role = roleKeys[i % roleKeys.length];
        party.push(randomCreature(role));
    }
    return party;
}

// ---------------------------------------------------------------------------
// Genetic traits (inherited markers with a benefit and a trade-off)
// ---------------------------------------------------------------------------

// Ids of the traits a creature shows (hidden copies are left out)
function shownGeneTraits(creature) {
    const ids = [];
    const copies = creature.geneTraits || [];
    for (let i = 0; i < copies.length; i++) {
        if (!copies[i].hidden && ids.indexOf(copies[i].id) === -1) {
            ids.push(copies[i].id);
        }
    }
    return ids;
}

// How many hidden (recessive) copies a creature carries
function hiddenGeneCount(creature) {
    let count = 0;
    const copies = creature.geneTraits || [];
    for (let i = 0; i < copies.length; i++) {
        if (copies[i].hidden) {
            count = count + 1;
        }
    }
    return count;
}

// Would showing "traitKey" clash with one of the traits already shown?
function geneTraitClashes(shownIds, traitKey) {
    for (let i = 0; i < shownIds.length; i++) {
        const other = shownIds[i];
        if (other === traitKey) {
            continue;
        }
        if (BL.CONFIG.geneTraits[other].conflicts.indexOf(traitKey) !== -1) {
            return true;
        }
        if (BL.CONFIG.geneTraits[traitKey].conflicts.indexOf(other) !== -1) {
            return true;
        }
    }
    return false;
}

// Pick a random genetic trait the creature does not have yet.
// Rarity sets the odds: common traits show up more often than rare ones.
// Rare does not mean stronger: every trait has a cost.
function randomGeneTrait(excludeIds) {
    const options = [];
    let totalWeight = 0;
    for (const key in BL.CONFIG.geneTraits) {
        if (excludeIds.indexOf(key) !== -1) {
            continue;
        }
        const weight = BL.CONFIG.geneTraitWeights[BL.CONFIG.geneTraits[key].rarity] || 1;
        options.push({ key: key, weight: weight });
        totalWeight = totalWeight + weight;
    }
    if (options.length === 0) {
        return null;
    }
    let roll = Math.random() * totalWeight;
    for (let i = 0; i < options.length; i++) {
        roll = roll - options[i].weight;
        if (roll <= 0) {
            return options[i].key;
        }
    }
    return options[options.length - 1].key;
}

// ---------------------------------------------------------------------------
// Breeding strategies: they change the odds used by crossover and mutation
// ---------------------------------------------------------------------------
//   passA / passB   chance each parent passes each of its trait copies
//   newTrait        chance of a brand-new genetic trait
//   statChance      chance each stat mutates, statStrength = size of that mutation
//   roleChange      chance the role mutates (weighted toward roles you are short on)
//   keepRoleA       chance the child simply keeps Parent A's role
function breedParams(strategy, surge) {
    const params = {
        passA: 0.5,
        passB: 0.5,
        newTrait: BL.CONFIG.newGeneTraitChance,
        statChance: 0.4,
        statStrength: BL.CONFIG.mutationStrength,
        roleChange: BL.CONFIG.roleMutationChance,
        keepRoleA: 0
    };

    // Mutation Surge: a paid, much wilder breeding
    if (surge) {
        params.newTrait = 0.38;
        params.statChance = 0.8;
        params.statStrength = params.statStrength * 2;
        params.roleChange = 0.45;
    }

    if (strategy === "preserve") {
        params.passA = 0.85;
        params.passB = 0.4;
        params.newTrait = params.newTrait * 0.5;
    } else if (strategy === "mutate") {
        params.newTrait = Math.min(0.85, params.newTrait * 2.5);
        params.statChance = Math.min(1, params.statChance * 1.5);
        params.statStrength = params.statStrength * 1.5;
    } else if (strategy === "special") {
        params.keepRoleA = 0.85;
        params.roleChange = params.roleChange * 0.2;
        params.statChance = params.statChance * 0.4;
        params.newTrait = params.newTrait * 0.5;
    }
    return params;
}

// Pass genetic traits from both parents to a child.
// A trait copy shows only if the child gets it from both parents, or if a
// parent passed a shown copy. A single hidden copy stays hidden.
// Conflicting traits never show together: the second one goes dormant (hidden).
function inheritGeneTraits(parentA, parentB, params) {
    const received = {};    // id -> { copies, allHidden }

    const parents = [parentA, parentB];
    for (let p = 0; p < parents.length; p++) {
        const parent = parents[p];
        const passChance = (p === 0) ? params.passA : params.passB;
        const copies = parent.geneTraits || [];
        for (let i = 0; i < copies.length; i++) {
            if (!BL.chance(passChance)) {
                continue;
            }
            const id = copies[i].id;
            if (!received[id]) {
                received[id] = { copies: 0, allHidden: true };
            }
            received[id].copies = received[id].copies + 1;
            received[id].allHidden = received[id].allHidden && copies[i].hidden;
        }
    }

    const kept = [];
    const ids = Object.keys(received);
    for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        // Two copies always show; one copy shows only if it was shown in the parent
        let hidden = received[id].copies >= 2 ? false : received[id].allHidden;

        const shownSoFar = [];
        for (let k = 0; k < kept.length; k++) {
            if (!kept[k].hidden) {
                shownSoFar.push(kept[k].id);
            }
        }
        if (!hidden && (geneTraitClashes(shownSoFar, id) || shownSoFar.length >= BL.CONFIG.maxShownGeneTraits)) {
            hidden = true;      // goes dormant instead of stacking
        }
        if (kept.length < BL.CONFIG.maxGeneTraits) {
            kept.push({ id: id, hidden: hidden });
        }
    }

    // New trait by mutation (it never clashes with what is already shown)
    let newTrait = null;
    if (BL.chance(params.newTrait)) {
        const shown = [];
        const held = [];
        for (let k = 0; k < kept.length; k++) {
            held.push(kept[k].id);
            if (!kept[k].hidden) {
                shown.push(kept[k].id);
            }
        }
        const blocked = held.slice();
        for (const key in BL.CONFIG.geneTraits) {
            if (geneTraitClashes(shown, key)) {
                blocked.push(key);
            }
        }
        const id = randomGeneTrait(blocked);
        if (id) {
            newTrait = id;
            const copy = { id: id, hidden: false };
            if (kept.length >= BL.CONFIG.maxGeneTraits || shown.length >= BL.CONFIG.maxShownGeneTraits) {
                // Replace a shown trait so the new one can show
                let replaceIndex = 0;
                for (let k = 0; k < kept.length; k++) {
                    if (!kept[k].hidden) {
                        replaceIndex = k;
                        break;
                    }
                }
                kept[replaceIndex] = copy;
            } else {
                kept.push(copy);
            }
        }
    }

    return { geneTraits: kept, newTrait: newTrait };
}

// ---------------------------------------------------------------------------
// GA step 1: CROSSOVER
// Uniform crossover: for every gene we flip a coin to decide which parent
// it comes from. Role is one gene, each trait is one gene, and the whole
// ability list counts as one gene (so abilities stay together as a set).
// Skills are passed one by one (50% each) if they suit the child's role.
// ---------------------------------------------------------------------------
function crossover(parentA, parentB, params) {
    if (!params) {
        params = breedParams("open", false);
    }

    // Role (Class Specialization keeps Parent A's role most of the time)
    let role = parentA.role;
    if (params.keepRoleA > 0 && BL.chance(params.keepRoleA)) {
        role = parentA.role;
    } else if (BL.chance(0.5)) {
        role = parentB.role;
    }

    // Traits, one coin flip each
    const traitKeys = getTraitKeys();
    const traits = {};
    for (let i = 0; i < traitKeys.length; i++) {
        const key = traitKeys[i];
        let value = parentA.traits[key];
        if (BL.chance(0.5)) {
            value = parentB.traits[key];
        }
        if (value === undefined) {
            value = BL.CONFIG.roles[role].base[key];      // trait added after the parent was born
        }
        traits[key] = fixTrait(key, value);
    }

    // Abilities: copy the whole list from one parent
    let abilities = parentA.abilities.slice();
    if (BL.chance(0.5)) {
        abilities = parentB.abilities.slice();
    }

    // Skills: each parent skill has a 50% chance to pass, if it suits the role
    const skills = [];
    const parentSkills = (parentA.skills || []).concat(parentB.skills || []);
    for (let i = 0; i < parentSkills.length; i++) {
        const skillKey = parentSkills[i];
        if (skills.indexOf(skillKey) !== -1 || skills.length >= BL.CONFIG.maxSkills) {
            continue;
        }
        if (skillSuitsRole(skillKey, role) && BL.chance(0.5)) {
            skills.push(skillKey);
        }
    }

    // Genetic traits, with hidden copies and conflicts
    const inherited = inheritGeneTraits(parentA, parentB, params);

    // The child is one generation after the older parent
    const generation = Math.max(parentA.generation, parentB.generation) + 1;

    const child = makeCreatureObject(role, traits, abilities, generation, [parentA.id, parentB.id], skills, inherited.geneTraits);
    child.newGeneTrait = inherited.newTrait;
    return child;
}

// ---------------------------------------------------------------------------
// GA step 2: MUTATION
// Changes the creature IN PLACE and returns a list of readable changes.
//  - each trait may get Gaussian noise: gaussian * (max - min) * strength
//  - small chance to switch role, weighted toward roles the roster is short on
//  - small chance to gain a new ability or lose one it has
//  - chance to gain an unlocked skill that suits its role
// params and rosterCounts are optional (rosterCounts: { tank: 1, ... }).
// ---------------------------------------------------------------------------
function mutate(creature, strength, params, rosterCounts) {
    if (strength === undefined) {
        strength = BL.CONFIG.mutationStrength;
    }
    let statChance = 1;
    let roleChance = BL.CONFIG.roleMutationChance;
    if (params) {
        strength = params.statStrength;
        statChance = params.statChance;
        roleChance = params.roleChange;
    }
    const changes = [];

    // Traits
    const traitKeys = getTraitKeys();
    for (let i = 0; i < traitKeys.length; i++) {
        const key = traitKeys[i];
        if (!BL.chance(statChance)) {
            continue;
        }
        const trait = BL.CONFIG.traits[key];
        const oldValue = creature.traits[key];
        const noise = BL.gaussian() * (trait.max - trait.min) * strength;
        const newValue = fixTrait(key, oldValue + noise);
        creature.traits[key] = newValue;

        // Only report changes that are visible after rounding
        const difference = roundTrait(key, newValue - oldValue);
        if (difference > 0) {
            changes.push(traitLabel(key) + " +" + difference);
        } else if (difference < 0) {
            changes.push(traitLabel(key) + " " + difference);
        }
    }

    // Role change (rare). Roles the roster has few of are more likely,
    // which keeps every role in the gene pool.
    const roleKeys = getRoleKeys();
    if (roleKeys.length > 1 && BL.chance(roleChance)) {
        const otherRoles = [];
        const weights = [];
        let totalWeight = 0;
        for (let i = 0; i < roleKeys.length; i++) {
            if (roleKeys[i] !== creature.role) {
                otherRoles.push(roleKeys[i]);
                let count = 0;
                if (rosterCounts && rosterCounts[roleKeys[i]]) {
                    count = rosterCounts[roleKeys[i]];
                }
                const weight = 1 / (1 + count);
                weights.push(weight);
                totalWeight = totalWeight + weight;
            }
        }
        let roll = Math.random() * totalWeight;
        let newRole = otherRoles[otherRoles.length - 1];
        for (let i = 0; i < otherRoles.length; i++) {
            roll = roll - weights[i];
            if (roll <= 0) {
                newRole = otherRoles[i];
                break;
            }
        }
        const oldRole = creature.role;
        creature.role = newRole;
        changes.push("role " + roleLabel(oldRole) + " -> " + roleLabel(creature.role));

        // Skills that do not suit the new role are lost
        const keptSkills = [];
        for (let i = 0; i < creature.skills.length; i++) {
            if (skillSuitsRole(creature.skills[i], creature.role)) {
                keptSkills.push(creature.skills[i]);
            } else {
                changes.push("lost " + skillLabel(creature.skills[i]) + " (wrong role)");
            }
        }
        creature.skills = keptSkills;
    }

    // Gain an ability (only if there is room and something new to learn)
    if (creature.abilities.length < BL.CONFIG.maxAbilities && BL.chance(BL.CONFIG.abilityGainChance)) {
        const allAbilities = getAbilityKeys();
        const newOptions = [];
        for (let i = 0; i < allAbilities.length; i++) {
            if (creature.abilities.indexOf(allAbilities[i]) === -1) {
                newOptions.push(allAbilities[i]);
            }
        }
        if (newOptions.length > 0) {
            const gained = BL.pick(newOptions);
            creature.abilities.push(gained);
            changes.push("gained " + abilityLabel(gained));
        }
    }

    // Lose an ability
    if (creature.abilities.length > 0 && BL.chance(BL.CONFIG.abilityLoseChance)) {
        const index = BL.randInt(0, creature.abilities.length - 1);
        const lost = creature.abilities[index];
        creature.abilities.splice(index, 1);
        changes.push("lost " + abilityLabel(lost));
    }

    // Gain an unlocked skill that suits the role
    if (creature.skills.length < BL.CONFIG.maxSkills && BL.chance(BL.CONFIG.skillGainChance)) {
        const options = [];
        for (let i = 0; i < BL.Party.unlockedSkills.length; i++) {
            const skillKey = BL.Party.unlockedSkills[i];
            if (creature.skills.indexOf(skillKey) === -1 && skillSuitsRole(skillKey, creature.role)) {
                options.push(skillKey);
            }
        }
        if (options.length > 0) {
            const gained = BL.pick(options);
            creature.skills.push(gained);
            changes.push("learned " + skillLabel(gained));
        }
    }

    return changes;
}

// ---------------------------------------------------------------------------
// Breeding = crossover, then mutation
// options (all optional): strategy ("open", "preserve", "mutate", "special"),
// surge (true for a Mutation Surge), rosterCounts (roles you already have)
// ---------------------------------------------------------------------------
function breed(parentA, parentB, options) {
    options = options || {};
    const params = breedParams(options.strategy || "open", Boolean(options.surge));
    const child = crossover(parentA, parentB, params);

    // Remember where each gene came from (for the chromosome bars in the UI)
    const sources = { role: child.role === parentA.role ? "A" : "B" };
    const traitKeys = getTraitKeys();
    for (let i = 0; i < traitKeys.length; i++) {
        const key = traitKeys[i];
        sources[key] = child.traits[key] === parentA.traits[key] ? "A" : "B";
    }
    const beforeMutation = Object.assign({ role: child.role }, child.traits);

    const changes = mutate(child, params.statStrength, params, options.rosterCounts);

    const mutated = [];
    if (child.role !== beforeMutation.role) {
        mutated.push("role");
    }
    for (let i = 0; i < traitKeys.length; i++) {
        if (child.traits[traitKeys[i]] !== beforeMutation[traitKeys[i]]) {
            mutated.push(traitKeys[i]);
        }
    }
    child.origin = { parentA: parentA.name, parentB: parentB.name, sources: sources, mutated: mutated };

    // Describe the genetic traits the child got
    if (child.newGeneTrait) {
        changes.push("new trait by mutation: " + geneTraitLabel(child.newGeneTrait));
    }
    delete child.newGeneTrait;
    const shown = shownGeneTraits(child);
    for (let i = 0; i < shown.length; i++) {
        const fromBoth = hiddenGeneCount(parentA) + hiddenGeneCount(parentB) > 0;
        const parentShown = shownGeneTraits(parentA).indexOf(shown[i]) !== -1 || shownGeneTraits(parentB).indexOf(shown[i]) !== -1;
        if (fromBoth && !parentShown) {
            changes.push("hidden gene expressed: " + geneTraitLabel(shown[i]));
        }
    }
    return { child: child, changes: changes };
}

// ---------------------------------------------------------------------------
// Training: a hero moves part of the way toward its caps.
// This is learning within a lifetime, not evolution, and it is what lets the
// party keep up with an endless boss once gold has raised the caps.
//  - focusKey (optional): a "drill" on one trait, which moves it further
//  - multiplier (optional): extra speed, for example a mentor bonus
// A bred child's first few sessions count double (see CONFIG.training.youngSessions),
// so children of fully trained parents can catch up.
// Returns a list of readable changes.
// ---------------------------------------------------------------------------
function canTrainTrait(creature, key) {
    // Melee roles have no use for more range
    if (key === "range" && (creature.role === "tank" || creature.role === "warrior")) {
        return false;
    }
    return capOf(key) - creature.traits[key] > 0;
}

// Young = a bred child (not a starter or recruit) with few sessions so far
function isYoung(creature) {
    const bred = Boolean(creature.parents && creature.parents.length > 0);
    return bred && (creature.trainingSessions || 0) < BL.CONFIG.training.youngSessions;
}

function train(creature, focusKey, multiplier) {
    const settings = BL.CONFIG.training;
    if (multiplier === undefined) {
        multiplier = 1;
    }
    if (isYoung(creature)) {
        multiplier = multiplier * settings.youngBonus;
    }
    let rate = settings.allRoundRate;
    if (focusKey) {
        rate = settings.drillRate;
    }
    rate = Math.min(1, rate * multiplier);

    const changes = [];
    const traitKeys = getTraitKeys();
    for (let i = 0; i < traitKeys.length; i++) {
        const key = traitKeys[i];
        if (focusKey && key !== focusKey) {
            continue;
        }
        if (!canTrainTrait(creature, key)) {
            continue;
        }
        const oldValue = creature.traits[key];
        const gap = capOf(key) - oldValue;
        const newValue = fixTrait(key, oldValue + gap * rate);
        creature.traits[key] = newValue;
        const difference = roundTrait(key, newValue - oldValue);
        if (difference > 0) {
            changes.push(traitLabel(key) + " +" + difference);
        }
    }
    creature.trainingSessions = (creature.trainingSessions || 0) + 1;
    return changes;
}

// ---------------------------------------------------------------------------
// Awakening: a survivor (not just a child) can develop a skill you have
// unlocked, if it suits its role and it has room. Returns the skill key or null.
// ---------------------------------------------------------------------------
function awaken(creature) {
    if (creature.skills.length >= BL.CONFIG.maxSkills || !BL.chance(BL.CONFIG.awakenChance)) {
        return null;
    }
    const options = [];
    for (let i = 0; i < BL.Party.unlockedSkills.length; i++) {
        const skillKey = BL.Party.unlockedSkills[i];
        if (creature.skills.indexOf(skillKey) === -1 && skillSuitsRole(skillKey, creature.role)) {
            options.push(skillKey);
        }
    }
    if (options.length === 0) {
        return null;
    }
    const skillKey = BL.pick(options);
    creature.skills.push(skillKey);
    return skillKey;
}

// ---------------------------------------------------------------------------
// Breeding preview ("lab"): the odds for a pair, from the same rules breed() uses.
// survivors is used for the role odds (role mutation favours roles you lack).
// ---------------------------------------------------------------------------
function preview(parentA, parentB, strategy, surge, survivors) {
    const params = breedParams(strategy, surge);

    // Chance the child SHOWS each trait, and chance it only CARRIES it hidden
    const traitOdds = {};
    const ids = [];
    const copiesA = parentA.geneTraits || [];
    const copiesB = parentB.geneTraits || [];
    for (let i = 0; i < copiesA.length; i++) {
        if (ids.indexOf(copiesA[i].id) === -1) ids.push(copiesA[i].id);
    }
    for (let i = 0; i < copiesB.length; i++) {
        if (ids.indexOf(copiesB[i].id) === -1) ids.push(copiesB[i].id);
    }
    for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        let copyA = null;
        let copyB = null;
        for (let k = 0; k < copiesA.length; k++) if (copiesA[k].id === id) copyA = copiesA[k];
        for (let k = 0; k < copiesB.length; k++) if (copiesB[k].id === id) copyB = copiesB[k];
        const pa = copyA ? params.passA : 0;
        const pb = copyB ? params.passB : 0;
        let shows = pa * pb;
        let carried = 0;
        if (copyA && !copyA.hidden) shows = shows + pa * (1 - pb); else if (copyA) carried = carried + pa * (1 - pb);
        if (copyB && !copyB.hidden) shows = shows + pb * (1 - pa); else if (copyB) carried = carried + pb * (1 - pa);
        traitOdds[id] = { shows: shows, hidden: carried };
    }

    // Role odds: crossover, then the chance of a role mutation toward short roles
    const roleOdds = {};
    const roleKeys = getRoleKeys();
    for (let i = 0; i < roleKeys.length; i++) {
        roleOdds[roleKeys[i]] = 0;
    }
    if (params.keepRoleA > 0) {
        roleOdds[parentA.role] += params.keepRoleA + (1 - params.keepRoleA) * 0.5;
        roleOdds[parentB.role] += (1 - params.keepRoleA) * 0.5;
    } else {
        roleOdds[parentA.role] += 0.5;
        roleOdds[parentB.role] += 0.5;
    }
    const counts = countRoles(survivors || []);
    let weightSum = 0;
    const weights = {};
    for (let i = 0; i < roleKeys.length; i++) {
        weights[roleKeys[i]] = 1 / (1 + (counts[roleKeys[i]] || 0));
        weightSum = weightSum + weights[roleKeys[i]];
    }
    for (let i = 0; i < roleKeys.length; i++) {
        const key = roleKeys[i];
        roleOdds[key] = (1 - params.roleChange) * roleOdds[key] + params.roleChange * weights[key] / weightSum;
    }

    // Stat ranges: a child starts between the parents, then may mutate
    const statRanges = {};
    const traitKeys = getTraitKeys();
    for (let i = 0; i < traitKeys.length; i++) {
        const key = traitKeys[i];
        const trait = BL.CONFIG.traits[key];
        const low = Math.min(parentA.traits[key], parentB.traits[key]);
        const high = Math.max(parentA.traits[key], parentB.traits[key]);
        statRanges[key] = {
            low: low,
            high: high,
            cap: capOf(key),
            mutationChance: params.statChance,
            spread: (trait.max - trait.min) * params.statStrength
        };
    }

    // Warnings
    const warnings = [];
    const shownIds = shownGeneTraits(parentA).concat(shownGeneTraits(parentB));
    for (let i = 0; i < shownIds.length; i++) {
        for (let j = i + 1; j < shownIds.length; j++) {
            if (shownIds[i] !== shownIds[j] && geneTraitClashes([shownIds[i]], shownIds[j])) {
                warnings.push(geneTraitLabel(shownIds[i]) + " and " + geneTraitLabel(shownIds[j]) + " conflict: a child shows only one, the other goes dormant.");
            }
        }
    }
    for (let i = 0; i < copiesA.length; i++) {
        for (let k = 0; k < copiesB.length; k++) {
            if (copiesA[i].hidden && copiesB[k].hidden && copiesA[i].id === copiesB[k].id) {
                warnings.push("Both parents carry hidden " + geneTraitLabel(copiesA[i].id) + ". A child that gets both copies will show it.");
            }
        }
    }
    if (parentA.role === parentB.role) {
        warnings.push("Both parents share one role, so the child will almost surely be a " + roleLabel(parentA.role) + ".");
    }

    return {
        params: params,
        traitOdds: traitOdds,
        roleOdds: roleOdds,
        statRanges: statRanges,
        newTraitChance: params.newTrait,
        warnings: warnings
    };
}

// How many creatures of each role
function countRoles(creatures) {
    const counts = {};
    for (let i = 0; i < creatures.length; i++) {
        const role = creatures[i].role;
        counts[role] = (counts[role] || 0) + 1;
    }
    return counts;
}

// ---------------------------------------------------------------------------
// Parent suggestions: role-relative performance, genetic value, and what the
// roster is short on. Fitness only recommends; the player still chooses.
// Returns [{ creature, score, reasons }] best first.
// ---------------------------------------------------------------------------
function recommend(survivors) {
    const roleCounts = countRoles(survivors);
    const traitCounts = {};
    for (let i = 0; i < survivors.length; i++) {
        const shown = shownGeneTraits(survivors[i]);
        for (let k = 0; k < shown.length; k++) {
            traitCounts[shown[k]] = (traitCounts[shown[k]] || 0) + 1;
        }
    }

    // Average fitness per role, so each creature is compared with its own role
    const roleTotals = {};
    for (let i = 0; i < survivors.length; i++) {
        const role = survivors[i].role;
        if (!roleTotals[role]) {
            roleTotals[role] = { sum: 0, count: 0 };
        }
        roleTotals[role].sum += survivors[i].fitness;
        roleTotals[role].count += 1;
    }

    const list = [];
    for (let i = 0; i < survivors.length; i++) {
        const creature = survivors[i];
        const reasons = [];

        let performance = 0.5;
        const average = roleTotals[creature.role].sum / roleTotals[creature.role].count;
        if (creature.fights > 0 && average > 0) {
            performance = BL.clamp(creature.fitness / average, 0, 2) / 2;
        }
        if (creature.fights > 0 && performance >= 0.58) {
            reasons.push("top " + roleLabel(creature.role) + " performer");
        }

        let geneticValue = hiddenGeneCount(creature) * 0.15;
        const shown = shownGeneTraits(creature);
        for (let k = 0; k < shown.length; k++) {
            geneticValue = geneticValue + 0.32 / traitCounts[shown[k]];
        }
        geneticValue = Math.min(1, geneticValue);
        if (geneticValue >= 0.3) {
            reasons.push("carries a trait few others have");
        }
        if (hiddenGeneCount(creature) > 0) {
            reasons.push("hidden gene carrier");
        }

        const need = 1 / (1 + (roleCounts[creature.role] || 0));
        if (need >= 0.5) {
            reasons.push("fills a thin role");
        }

        const score = 0.4 * performance + 0.35 * geneticValue + 0.25 * need;
        list.push({ creature: creature, score: score, reasons: reasons });
    }

    list.sort(function (a, b) {
        return b.score - a.score;
    });
    return list;
}

// ---------------------------------------------------------------------------
// GA step 3: FITNESS
// Each role has its own weights in CONFIG.roles[role].fitness, so a tank is
// scored on soaking damage and a healer on healing. To make the scores of
// different roles comparable, every stat is first turned into a number
// that is usually around 0..1:
//
//   damageTaken  / creature's max HP        (1.0 = took one full health bar)
//   timeAlive    / fight duration           (1.0 = alive the whole fight)
//   aggroTime    / fight duration           (1.0 = held the boss the whole fight)
//   damageDealt  / fight duration / max PWR (damage per second compared to
//   healingDone  / fight duration / max PWR  the best possible power trait)
//
// fightDuration (seconds) is optional. If it is missing we use
// 60 seconds. Max HP includes abilities that boost "hp"
// (like Thick Hide), or stats.maxHp if the battle passed it in.
// The result is rounded to 2 decimals and stored on creature.fitness.
// ---------------------------------------------------------------------------

// Max HP of a creature including any hp-boosting abilities
function effectiveMaxHp(creature) {
    let hp = creature.traits.hp;
    for (let i = 0; i < creature.abilities.length; i++) {
        const ability = BL.CONFIG.abilities[creature.abilities[i]];
        if (ability && ability.stat === "hp") {
            hp = hp * ability.multiplier;
        }
    }
    return hp;
}

// Turn one raw stat into a normalised value (see the table above)
function normaliseStat(statName, rawValue, maxHp, duration) {
    const maxPower = BL.CONFIG.traits.power ? BL.CONFIG.traits.power.max : 1;

    if (statName === "damageTaken") {
        return rawValue / maxHp;
    }
    if (statName === "timeAlive" || statName === "aggroTime") {
        return rawValue / duration;
    }
    if (statName === "damageDealt" || statName === "healingDone") {
        return rawValue / duration / maxPower;
    }
    // Unknown stat added later by a designer: use it as it is
    return rawValue;
}

function scoreFitness(creature, stats, fightDuration) {
    const weights = BL.CONFIG.roles[creature.role].fitness || {};

    let duration = fightDuration;
    if (!duration || duration <= 0) {
        duration = 60;
    }

    let maxHp = effectiveMaxHp(creature);
    if (stats && stats.maxHp) {
        maxHp = stats.maxHp;
    }
    if (maxHp <= 0) {
        maxHp = 1;
    }

    let score = 0;
    const statNames = Object.keys(weights);
    for (let i = 0; i < statNames.length; i++) {
        const statName = statNames[i];
        let rawValue = 0;
        if (stats && typeof stats[statName] === "number") {
            rawValue = stats[statName];
        }
        score = score + weights[statName] * normaliseStat(statName, rawValue, maxHp, duration);
    }

    score = Math.round(score * 100) / 100;
    creature.fitness = score;
    return score;
}

// ---------------------------------------------------------------------------
// Gold costs
// ---------------------------------------------------------------------------

// Breeding gets more expensive the further a bloodline has been bred
function breedCost(parentA, parentB) {
    const gold = BL.CONFIG.gold;
    const highestGeneration = Math.max(parentA.generation, parentB.generation);
    return gold.breedBase + gold.perGeneration * highestGeneration;
}

// Cost to re-roll a child's mutation once
function rerollCost(creature) {
    return BL.CONFIG.gold.rerollMutation;
}

// Cost to raise one trait's cap again (gets pricier each time)
function capUpgradeCost(traitKey) {
    const upgrades = BL.Party.caps[traitKey] || 0;
    return BL.CONFIG.gold.capBase + BL.CONFIG.gold.capPerUpgrade * upgrades;
}

// ---------------------------------------------------------------------------
// Short text for the UI, e.g. "Warrior G2  HP 120  PWR 14  SPD 98  RNG 40"
// ---------------------------------------------------------------------------
function describe(creature) {
    let text = roleLabel(creature.role) + " G" + creature.generation;
    const traitKeys = getTraitKeys();
    for (let i = 0; i < traitKeys.length; i++) {
        const key = traitKeys[i];
        text = text + "  " + traitLabel(key) + " " + creature.traits[key];
    }
    return text;
}

// ---------------------------------------------------------------------------
// Public functions
// ---------------------------------------------------------------------------
BL.Party.randomCreature = randomCreature;
BL.Party.starterParty = starterParty;
BL.Party.crossover = crossover;
BL.Party.mutate = mutate;
BL.Party.breed = breed;
BL.Party.scoreFitness = scoreFitness;
BL.Party.breedCost = breedCost;
BL.Party.rerollCost = rerollCost;
BL.Party.describe = describe;
BL.Party.capOf = capOf;
BL.Party.capUpgradeCost = capUpgradeCost;
BL.Party.train = train;
BL.Party.canTrainTrait = canTrainTrait;
BL.Party.isYoung = isYoung;
BL.Party.traitLabel = traitLabel;
BL.Party.awaken = awaken;
BL.Party.preview = preview;
BL.Party.recommend = recommend;
BL.Party.countRoles = countRoles;
BL.Party.shownGeneTraits = shownGeneTraits;
BL.Party.hiddenGeneCount = hiddenGeneCount;
BL.Party.skillLabel = skillLabel;
BL.Party.geneTraitLabel = geneTraitLabel;
BL.Party.skillSuitsRole = skillSuitsRole;

})();
