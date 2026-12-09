// config.js
// All tunable game data lives here, so the designer can add roles, traits,
// abilities, skills and boss genes without touching the game code.

window.BL = window.BL || {};

BL.CONFIG = {
    partySize: 4,
    reserveSize: 2,         // retired heroes wait in the reserve (see README: The reserve)
    rangedThreshold: 120,       // a creature with range above this counts as "ranged"

    // Endless boss rush: there is no final level. The boss keeps growing,
    // and your best level is saved in the browser.
    endless: {
        saveKey: "bloodline.endless.v1",
        bestKey: "bloodline.endless.best"
    },

    // Traits every creature has. Mutation noise is scaled by (max - min).
    // "max" is the starting cap. Gold raises a cap by "capStep" each purchase.
    traits: {
        hp:    { min: 40,  max: 260, capStep: 40, label: "HP" },
        power: { min: 3,   max: 30,  capStep: 5,  label: "PWR" },
        speed: { min: 40,  max: 125, capStep: 8,  label: "SPD" },   // pixels per second (see speedSoftCap)
        range: { min: 30,  max: 260, capStep: 25, label: "RNG" },   // pixels
        dodge: { min: 0,   max: 10,  capStep: 2,  label: "DGE" }    // reaction time to boss telegraphs
    },

    // Speed above this only counts for half in battle, so very fast units
    // can't outrun the boss forever (SPD 140 moves like 120)
    speedSoftCap: 100,

    // Boss skills that stun a hero they hit (seconds). A stunned hero can't
    // move, attack, heal or dodge. Afterwards it can't be stunned again for
    // stunImmunity seconds, so it is never locked down forever.
    // Resilient Lineage halves stuns like it halves slows.
    stuns: { slam: 1.0, charge: 1.2, quake: 0.7, meteor: 0.6 },
    stunImmunity: 2.5,
    stunLevel: 3,           // bosses only stun from this level on

    // Roles. "ai" picks which behaviour the battle uses.
    // "fitness" weights turn fight stats into a role-relative score.
    // "base" is the starting trait values for a fresh creature of this role.
    roles: {
        tank: {
            label: "Tank", color: "#4f7cff", ai: "tank",
            base: { hp: 220, power: 6, speed: 70, range: 40, dodge: 3 },
            fitness: { damageTaken: 1.0, aggroTime: 1.5, timeAlive: 1.0, damageDealt: 0.3 }
        },
        warrior: {
            label: "Warrior", color: "#ff8a3d", ai: "melee",
            base: { hp: 140, power: 16, speed: 100, range: 45, dodge: 5 },
            fitness: { damageDealt: 1.0, timeAlive: 1.0 }
        },
        archer: {
            label: "Archer", color: "#3ddc84", ai: "ranged",
            base: { hp: 90, power: 12, speed: 90, range: 220, dodge: 6 },
            fitness: { damageDealt: 1.0, timeAlive: 1.5 }
        },
        healer: {
            label: "Healer", color: "#f2d544", ai: "healer",
            base: { hp: 100, power: 10, speed: 85, range: 180, dodge: 5 },
            fitness: { healingDone: 1.0, timeAlive: 2.0 }
        }
    },

    // Abilities: simple passive modifiers applied at the start of a fight.
    maxAbilities: 2,
    abilityGainChance: 0.15,
    abilityLoseChance: 0.10,
    abilities: {
        thickHide:  { label: "Thick Hide",  stat: "hp",    multiplier: 1.2 },
        fury:       { label: "Fury",        stat: "power", multiplier: 1.2 },
        quickFeet:  { label: "Quick Feet",  stat: "speed", multiplier: 1.25 },
        longReach:  { label: "Long Reach",  stat: "range", multiplier: 1.2 }
    },

    // Class skills. Buy a skill with gold to unlock it; after that it can appear
    // in children by mutation, and parents pass it on (only to roles listed).
    maxSkills: 2,
    skillGainChance: 0.2,       // chance a child gains an unlocked skill that suits its role
    awakenChance: 0.35,         // after a win, chance each survivor awakens an unlocked skill that suits its role
    skills: {
        taunt:     { label: "Taunt",         roles: ["tank"],                      cost: 40, text: "The boss aims at this unit 2.5x as often" },
        bulwark:   { label: "Bulwark",       roles: ["tank", "warrior"],           cost: 50, text: "Below half HP, takes 40% less damage" },
        strike:    { label: "Power Strike",  roles: ["warrior", "tank", "archer"], cost: 45, text: "Every 3rd attack hits 2.2x as hard" },
        lifesteal: { label: "Lifesteal",     roles: ["warrior", "archer"],         cost: 60, text: "Heals itself for 35% of the damage it deals" },
        poison:    { label: "Poison Tip",    roles: ["archer"],                    cost: 50, text: "Hits poison the boss, stacking up to 6 times" },
        sidestep:  { label: "Sidestep",      roles: ["archer", "healer", "warrior"], cost: 40, text: "Reacts to boss telegraphs much faster" },
        revive:    { label: "Revive",        roles: ["healer"],                    cost: 70, text: "Once per fight, raises a fallen ally at 40% HP" },
        aura:      { label: "Mending Aura",  roles: ["healer", "tank"],            cost: 50, text: "Slowly heals every ally nearby" },
        tumble:    { label: "Tumble",        roles: ["archer", "healer"],          cost: 45, text: "When cornered, rolls out to open ground (every 6 s)" }
    },

    // Genetic traits: inherited markers with a benefit AND a trade-off.
    // A trait can be "hidden" (recessive): it only shows when a child gets a
    // copy from both parents. Traits in each other's "conflicts" never show together.
    maxGeneTraits: 3,           // copies a creature can carry (shown + hidden)
    maxShownGeneTraits: 2,
    geneTraitWeights: { common: 55, uncommon: 30, rare: 15 },
    geneTraits: {
        iron:   { label: "Iron Blood",          rarity: "common",   good: "Takes 12% less damage",                 cost: "Moves 8% slower",                  conflicts: ["reflex"] },
        zerk:   { label: "Berserker Gene",      rarity: "uncommon", good: "Up to +45% power at low health",        cost: "-15% power above 70% health",      conflicts: ["regen"] },
        reflex: { label: "Swift Reflexes",      rarity: "common",   good: "Reacts 30% faster to telegraphs",       cost: "-12% maximum health",              conflicts: ["iron"] },
        regen:  { label: "Regenerative Tissue", rarity: "uncommon", good: "Restores 3.5% of max health per second", cost: "-12% power",                      conflicts: ["zerk"] },
        pred:   { label: "Predatory Instinct",  rarity: "rare",     good: "+30% damage to a boss below half health", cost: "-15% damage to a boss above 80% health", conflicts: ["resil"] },
        resil:  { label: "Resilient Lineage",   rarity: "rare",     good: "Slows and hexes are half as strong and short", cost: "-10% power",         conflicts: ["pred"] }
    },

    // Breeding strategies change the inheritance odds. Each one has a cost.
    strategies: {
        open:     { label: "Open breeding",        text: "Balanced odds, no trade-off" },
        preserve: { label: "Trait Preservation",   text: "Parent A passes its traits 85% of the time, but new traits appear half as often" },
        mutate:   { label: "Controlled Mutation",  text: "2.5x new-trait chance and wilder stats, less predictable" },
        special:  { label: "Class Specialization", text: "85% to keep Parent A's role, but little variety in stats and traits" }
    },

    // Player-side genetics
    mutationStrength: 0.08,     // noise = gaussian * (max - min) * strength
    roleMutationChance: 0.05,
    newGeneTraitChance: 0.14,   // chance a child gets a brand-new genetic trait

    // Training is hands-on: fights earn training points, and you spend them
    // on the breeding screen on the heroes and traits you choose.
    training: {
        pointsPerWin: 4,        // one per party slot: "Train" on everyone matches the old automatic training
        pointsPerLoss: 2,       // only if someone survived
        campPoints: 4,          // the "Training camp" reward
        allRoundRate: 0.12,     // "Train": every trait moves this share of the way to its cap
        drillRate: 0.3,         // "Drill": one trait moves this share of the way to its cap
        youngSessions: 3,       // a bred child's first sessions count double, so new generations catch up
        youngBonus: 2,
        mentorBonus: 1.5        // a child whose parent is still in the party learns faster
    },

    // Gold limits how many gene changes the player can make
    gold: {
        start: 30,
        perWin: 40,
        perWinPerLevel: 4,      // later levels pay more
        speedBonusMax: 20,      // extra gold for a quick win
        speedBonusTime: 90,     // seconds; no speed bonus after this
        perLoss: 20,
        breedBase: 15,
        perGeneration: 3,
        rerollMutation: 8,
        surge: 20,              // Mutation Surge: wilder child for one breeding
        capBase: 30,            // raising a trait cap: capBase + capPerUpgrade * upgrades so far
        capPerUpgrade: 20
    },

    // Boss genes. Each pattern genome has one value per gene.
    bossGenes: {
        aimSpread:        { min: 0,    max: 0.6, label: "Aim spread" },        // radians of random spread
        projectileSpeed:  { min: 120,  max: 420, label: "Projectile speed" },
        attackRate:       { min: 0.4,  max: 1.6, label: "Attacks per second" },
        burstCount:       { min: 1,    max: 3,   label: "Shots per attack" },
        aoeSize:          { min: 0,    max: 140, label: "Area attack size" },
        aggression:       { min: 0,    max: 1,   label: "Aggression" },
        moveSpeed:        { min: 20,   max: 140, label: "Move speed" },
        preferredDistance:{ min: 40,   max: 300, label: "Preferred distance" },
        leadShots:        { min: 0,    max: 1,   label: "Leads moving targets" },
        persistence:      { min: 0,    max: 1,   label: "Sticks with a target" },
        adaptability:     { min: 0,    max: 1,   label: "Changes tactics mid-fight" },
        targetLowHp:      { min: 0,    max: 1,   label: "Targets low HP" },
        targetHighDamage: { min: 0,    max: 1,   label: "Targets top damage" },
        targetHealer:     { min: 0,    max: 1,   label: "Targets healers" },
        targetClustered:  { min: 0,    max: 1,   label: "Targets groups" },
        targetNearest:    { min: 0,    max: 1,   label: "Targets nearest" },
        // How much each pattern likes each skill (only skills in the kit are used)
        useSlam:          { min: 0.3,  max: 2,   label: "Uses Slam" },
        useMeteor:        { min: 0.3,  max: 2,   label: "Uses Meteor" },
        useCharge:        { min: 0.3,  max: 2,   label: "Uses Charge" },
        useBlink:         { min: 0.3,  max: 2,   label: "Uses Blink" },
        useRetreat:       { min: 0.3,  max: 2,   label: "Uses Retreat" },
        useQuake:         { min: 0.3,  max: 2,   label: "Uses Quake" },
        useLance:         { min: 0.3,  max: 2,   label: "Uses Lance" },
        useSiphon:        { min: 0.3,  max: 2,   label: "Uses Siphon" },
        useSeekers:       { min: 0.3,  max: 2,   label: "Uses Seekers" },
        useBarrier:       { min: 0.3,  max: 2,   label: "Uses Barrier" },
        useHook:          { min: 0.3,  max: 2,   label: "Uses Chain Hook" }
    },

    // The boss adapts to a party that is stronger than expected for its level.
    // It only matches part of the extra (share), so buying stats always helps:
    // with share 0.8, a party with 50% more power than expected faces a boss
    // with 40% more health. Expected power comes from test runs at each level.
    //   offense = total PWR of the party, defense = total HP of the party
    adapt: {
        share: 0.8,
        maxBonus: 1.5,          // the boss never gains more than +150%
        offenseBase: 44, offensePerLevel: 10.5,
        defenseBase: 550, defensePerLevel: 70
    },

    boss: {
        populationSize: 6,
        patternDuration: 4,     // seconds each pattern controls the boss
        mutationStrength: 0.18,
        mutationRate: 0.3,      // chance each gene of a child mutates
        guidedBias: 1.0,        // how strongly observations lean the mutation mean
        tournamentSize: 2,
        baseHp: 600,
        hpPerLevel: 115,
        hpGrowth: 10,           // extra HP per level, squared, so late levels keep climbing
        projectileDamage: 6,
        damagePerLevel: 2.2,
        contactDamage: 5,       // damage of the basic Sweep
        size: 46,
        names: ["Gutterling", "Warden", "Thornback", "Hexmaw", "Ashen Choir", "Voidtooth", "Carrion King", "The Last Gene"],
        traitSlots: [ { level: 3, slots: 1 }, { level: 5, slots: 2 }, { level: 10, slots: 3 } ],
        traitMutationChance: 0.25,
        conditionalPhaseLevel: 3,   // Bloodied / Unleashed start at this level
        advancedPhaseLevel: 4,      // Carapace / Scatter / Duel start at this level
        tacticsLevel: 2,            // the boss starts changing tactics mid-fight
        finisherLevel: 3,           // the boss starts hunting wounded units
        executeLevel: 4,            // and hits them harder from here
        enrageTime: 60,             // seconds; after this the boss attacks faster
        // Fury: once enraged, the boss gains a stack every furyInterval seconds.
        // Each stack makes it hit harder and makes your healing weaker, so
        // every fight ends without needing a timer.
        furyInterval: 10,           // seconds between stacks
        furyDamage: 0.015,          // +1.5% boss damage per stack
        furyHealing: 0.015,         // -1.5% party healing per stack
        furyMinHealing: 0.25,       // healing never drops below 25%
        // Combo chains: from comboLevel the boss sometimes strings skills together,
        // each one still telegraphed, with only a short gap between them
        comboLevel: 5,
        comboChance: 0.2,           // chance a skill starts a combo
        comboChancePerPhase: 0.1,   // more likely in phase 2 and 3
        comboGap: 0.35,             // seconds between skills in a combo
        comboLongLevel: 10,         // from here a combo can be 3 skills long
        // Stagger: deal a burst of damage and the boss is stunned for a moment
        staggerThreshold: 0.12,     // fill the meter with 12% of its max HP...
        staggerDecay: 0.012,        // ...while it drains 1.2% of max HP per second
        staggerTime: 2,             // seconds stunned
        staggerImmunity: 8          // seconds after a stagger before the meter fills again
    },

    // The boss's skills. "level" is the first level that has it.
    // cooldown is in seconds; damage is a multiple of the boss's projectile damage.
    bossSkills: {
        sweep:   { label: "Sweep",     level: 1, cooldown: 2.0, damage: 1.6, gene: null },
        slam:    { label: "Slam",      level: 1, cooldown: 6,   damage: 2.6, gene: "useSlam" },
        retreat: { label: "Retreat",   level: 2, cooldown: 7,   damage: 0,   gene: "useRetreat" },
        charge:  { label: "Charge",    level: 3, cooldown: 7,   damage: 2.2, gene: "useCharge" },
        hook:    { label: "Chain Hook", level: 3, cooldown: 8,  damage: 0.8, gene: "useHook" },
        meteor:  { label: "Meteor",    level: 4, cooldown: 7,   damage: 2.0, gene: "useMeteor" },
        blink:   { label: "Blink",     level: 5, cooldown: 7,   damage: 1.8, gene: "useBlink" },
        quake:   { label: "Quake",     level: 5, cooldown: 9,   damage: 1.4, gene: "useQuake" },
        lance:   { label: "Lance",     level: 6, cooldown: 7,   damage: 1.8, gene: "useLance" },
        siphon:  { label: "Siphon",    level: 7, cooldown: 8,   damage: 1.3, gene: "useSiphon" },
        seekers: { label: "Seekers",   level: 8, cooldown: 8,   damage: 1.1, gene: "useSeekers" },
        barrier: { label: "Barrier",   level: 9, cooldown: 15,  damage: 0,   gene: "useBarrier" }
    },

    // Boss traits live in each pattern's genome. Each has a benefit and a cost.
    bossTraits: {
        thick:     { label: "Thick Hide",  good: "takes 20% less damage from ranged attacks", cost: "its cooldowns run 10% slower" },
        rend:      { label: "Rend",        good: "deals 25% more damage to Tanks",            cost: "its Slam and Sweep cooldowns are 15% longer" },
        hex:       { label: "Hex",         good: "its spells silence healing and skills and cut damage for 2.5 s", cost: "its spells deal 15% less damage" },
        blood:     { label: "Bloodthirst", good: "heals when it hits wounded units or finishes one off", cost: "it takes 8% more damage" },
        thorns:    { label: "Thorns",      good: "melee attackers take reflected damage",     cost: "its cooldowns run 10% slower" },
        overclock: { label: "Overclock",   good: "under 33% health its cooldowns are 25% shorter", cost: "it takes 15% more damage at that point" }
    },

    // Commands you can give during a fight (buttons or keys 1 and 2)
    commands: {
        fallBack: { label: "Fall back", key: "1", duration: 2.5, cooldown: 15,
                    text: "Everyone reacts instantly to telegraphs and backs away from the boss" },
        focus:    { label: "Focus",     key: "2", duration: 5,   cooldown: 20, damage: 1.35, attackSpeed: 1.4,
                    text: "35% more damage and 40% faster attacks for a few seconds" }
    },

    // Every 5th level is an Apex boss with one special rule, more health and a bigger reward
    apex: {
        every: 5,
        hpMultiplier: 1.4,
        goldMultiplier: 2,
        rules: {
            shrink: { label: "Shrinking Arena", text: "The walls close in as the fight goes on" },
            frenzy: { label: "Frenzy",          text: "Every 15 s it goes berserk for 5 s: much faster, but it takes 25% more damage" },
            moon:   { label: "Blood Moon",      text: "All healing is halved, but the boss takes 15% more damage" }
        },
        order: ["shrink", "frenzy", "moon"]
    },

    // Treasure floor: after every few wins, a timed fight against a Gilded Hoarder.
    // It never attacks, it only runs and blinks away. Damage it before time runs out
    // for gold; kill it to upgrade that floor's reward choices.
    treasure: {
        every: 3,               // wins between treasure floors
        timeLimit: 30,          // seconds
        hpMultiplier: 0.75,     // of the level's boss health
        goldBase: 40,
        goldPerLevel: 10,
        killBonus: 1.5          // gold multiplier for a kill (otherwise gold = share of health taken)
    },

    // After every win you pick one of three rewards
    rewards: {
        choices: 3,
        goldBase: 40,
        goldPerLevel: 6
    },

    // Game feel
    feel: {
        shake: true,            // screen shake on big impacts
        hitStop: 0.06,          // seconds the fight freezes on a big hit (0 turns it off)
        sound: true             // synthesized sound effects (press M to mute)
    },

    battle: {
        width: 900,
        height: 500,
        safetyLimit: 900        // seconds; only a safety net so a fight can never run forever
    }
};
