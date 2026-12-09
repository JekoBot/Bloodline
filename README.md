# Bloodline (prototype)

An endless coevolution boss rush. You breed an RPG party between fights; the boss evolves its
attack and behaviour patterns with a genetic algorithm after every fight. Gold limits
how much breeding you can do. There is no last level: see how far your bloodline gets.
Your best level is saved in the browser, and a run in progress can be continued.

## How to run

- Double-click `index.html` (it works straight from the file system, no server needed), or
- Open the folder in VS Code and use the Live Server extension ("Open with Live Server").

No build step, no libraries.

## How a run works

1. **Fight**: the party fights the boss on its own. Use the 1x / 2x / 4x buttons to speed it up.
2. **Results**: stats and fitness for every creature (including the ones who died), gold earned,
   and "How the boss adapted" (what the boss's genetic algorithm changed).
3. **Breeding**: dead creatures are gone. Survivors stay. For each empty slot, pick two survivor
   parents (click their cards or use the dropdowns) and pay gold to breed a child. You can pay
   once per child to re-roll its mutation. "Next fight" works even with empty slots.
   Use **Suggest parents** for a pick based on performance, rare traits and thin roles, choose a
   **strategy** (Trait Preservation, Controlled Mutation, Class Specialization) and see the odds in
   the preview. Spend gold to **raise trait caps** and **unlock class skills** (children can gain them by mutation, and
   survivors can awaken them after a win).
   **Train your heroes by hand:** fights earn training points (4 per win, 2 per loss with survivors).
   On a card, **Train** (1 point) moves every trait a little toward its cap, and a drill such as **+PWR**
   (1 point) moves one trait a lot. A bred child's first 3 sessions count double, and it learns faster
   while one of its parents is still in the party, so new generations can catch up. New children can
   be trained right in their slot (a re-roll gives the points back).
4. Win to move to the next level; lose and you retry the
   same level (if at least 2 creatures survived). The run ends when fewer than 2 survive a loss.
   The boss keeps the same population for the whole run, so it keeps learning.

## During a fight

- **Commands:** press **1** (Fall back: everyone reacts instantly and backs off) or **2** (Focus: more damage
  and faster attacks for a few seconds). Each has a cooldown. You start without them: each one is
  unlocked by picking it as a victory reward.
- **Live feed** beside the arena shows every skill as it happens. Press **M** to mute the sound.
- Every 5th level is an **Apex** boss with a special rule (Shrinking Arena, Frenzy, Blood Moon),
  more health and a bigger reward.

## No timer, but Fury

Regular fights have no time limit. After 60 seconds the boss becomes enraged and gains a Fury stack
every 10 seconds: each stack makes it hit 1.5% harder and makes your healing 1.5% weaker (never below 25%).
Long fights always end, so kill it before Fury piles up. Treasure floors keep their 30 s timer.

## Chain Hook (boss skill, level 3+)

When the boss can't reach its target (usually your ranged units kiting it), it throws a chain: a quick
line telegraph (0.5 s, aimed where the unit is heading). A hit drags the unit most of the way to the boss,
roots them for 1.4 s (no walking, no Tumble) and they take 25% more damage while hooked. Its Sweep is ready
the moment they land. Good Dodge gets you out of the way. Bosses facing ranged-heavy parties evolve to use it more.

## Stuns (level 3+)

Some boss skills stun the heroes they hit: Slam 1.0 s, Charge 1.2 s, Quake 0.7 s, Meteor 0.6 s. A stunned
hero can't move, attack, heal or dodge (stars spin over its head), so a combo can follow up on it. After a
stun a hero can't be stunned again for 2.5 seconds. Resilient Lineage halves stuns.

## The boss adapts to strong parties

Each level has an expected party strength (total PWR and total HP). If your party is above it, the boss
matches 80% of the extra: more PWR gives it more health, more HP gives it more damage (up to +150%).
It never matches all of it, so buying stats always pays off, just not runaway. Scouting shows the numbers.
Speed, range and Dodge are not counted. Tune it in CONFIG.adapt.

## Combos and stagger

- **Combo chains (level 5+):** the boss sometimes strings 2 skills together (3 from level 10), with only a
  short gap between them. Every skill is still telegraphed. Combos get more likely in phase 2 and 3.
- **Stagger:** the thin yellow bar under the boss fills with damage and drains over time. Deal 12% of its
  max HP quickly and it is stunned for 2 seconds (no moving, no attacks, wind-ups interrupted). After that
  the meter is locked for 8 seconds.
- Bosses also hit harder per level but have less health, so fights are shorter and sharper.

## Research data

`node tools/research_run.js` runs the boss GA with no browser (evolving vs frozen boss, 30 seeds each)
and saves the data in `research/data/`. `python3 tools/research_charts.py` makes the figures and
statistics. The results and their limits are written up in `research/ga-experiments.md`.

## Art

All art is drawn by code (Python + Pillow), so it can be changed and regenerated:

    python3 tools/make_assets.py        # party, the Blood Warden and every boss type
    python3 tools/make_effects.py       # attack and skill effects, ability, trait and skill icons
    python3 tools/make_title.py         # title screen: dungeon gate background and the logo
    python3 tools/build_asset_index.py  # always run this last (writes js/assets_data.js)

- **Title screen:** a dungeon gate drawn at 480x270 and scaled up. `js/title.js` animates it: torch
  flames, the red glow and the boss's blinking eyes in the gate, embers, fog and the party waiting
  at the steps.
- **Boss types:** each boss name has its own look (Gutterling, Warden, Thornback, Hexmaw, Ashen Choir,
  Voidtooth, Carrion King, The Last Gene) and the treasure floor has the Gilded Hoarder. Sheets are
  `assets/sheets/boss_<name>.png`; a missing sheet falls back to `boss.png`.
- **Boss skill effects:** meteor_fall / meteor_impact, slam_impact, quake_wave, dust_puff (Charge,
  Retreat), blink_flash, lance_flare, siphon_drain, seeker_orb, barrier_up, sweep_claws, stagger_stars.
- **Icons:** `assets/effects/icons/boss_<trait>.png` (red frame), `gene_<trait>.png` (green frame) and
  `skill_<skill>.png` (blue frame). They show on cards, rewards, the skill shop and the boss evolution view.

## The reserve

You no longer have to wait for someone to die to breed. On the breeding screen, **Retire** a survivor:
they leave the party, which frees a slot for a child, and wait in the reserve (up to 2 heroes).
Heroes in the reserve:
- can still be picked as parents,
- can be **Recalled** into an empty party slot,
- **step in if your party is wiped** (or fewer than 2 survive), so the run goes on and you retry the level.
**Dismiss** lets one go for good to make room.

## Treasure floors

After every 3 wins you reach a treasure floor: a timed fight (30 s) against a Gilded Hoarder that never
attacks and only runs and blinks away. You get gold for the share of its health you take. Kill it and your
reward choices for that floor are upgraded (double gold, two cap raises, a second skill, and so on).
Focus is great here.

## Between fights

- After a win you **pick one of three rewards** (gold, a rare gene, a free Mutation Surge, a skill,
  a cap raise, a recruit, a training camp or a fight command). Apex wins offer four.
- The **scouting report** shows the next boss: new skills, its favourite skill, who it will hunt and its traits.
- The breeding screen has tabs: Breed, Upgrades and History.

## Seeing the genetic algorithm

- **Chromosome bars:** every creature card shows one coloured block per gene (dark = low, bright = high).
  On a child, the line under each block shows which parent it came from (blue = A, orange = B), and a
  glowing yellow outline marks a gene the mutation changed.
- **Boss evolution** (results screen): the 6 patterns ranked by fitness, the best kept unchanged, the
  bottom half culled, and each new pattern with its two parents and its mutated genes.
- **Arms race** (History tab): both sides' fitness per fight, and how a few boss genes drift as it adapts.

## What evolves

- **Your creatures:** role, traits (HP, PWR, SPD, RNG, DGE = reaction time to boss telegraphs),
  abilities, class skills, and genetic traits with a benefit and a cost. Some genetic traits are
  hidden and only show when a child gets a copy from both parents; conflicting traits go dormant.
- **The boss:** 6 patterns take turns controlling it. Each pattern's genes set its aim, movement,
  targeting, how much it likes each skill, and which boss traits it carries (Thick Hide, Rend, Hex,
  Bloodthirst, Thorns, Overclock). After each fight the best pattern is kept, the rest are bred from
  the top half, and what the boss observed nudges which way mutations lean (guided mutation).
- **Boss skills** unlock by level: Sweep, Slam, Retreat, Charge, Meteor, Blink, Quake, Lance, Siphon,
  Seekers, Barrier. Every attack is telegraphed. It also enters phases (Bloodied, Unleashed,
  Carapace, Scatter, Duel), finishes off wounded units, and changes tactics mid-fight when hunting
  one role is not working.

## Files

| File | What it does |
|------|--------------|
| `index.html` | Page layout and the five screens (title, fight, results, breeding, end). |
| `style.css` | Dark UI styling. |
| `js/config.js` | **All tunable numbers**: roles, traits, abilities, boss genes, gold, battle size. |
| `js/random.js` | Random helpers (`BL.rand`, `BL.gaussian`, ...). |
| `js/party.js` | Player creatures: create, crossover, mutate, breed, fitness, costs. |
| `js/boss.js` | Boss pattern population: observe the fight, evolve with guided mutation. |
| `js/battle.js` | Real-time fight on the canvas with automatic party AI. |
| `js/bossKit.js` | Boss skills, telegraphs, phases and mid-fight tactics. |
| `js/report.js` | Battle report lines and run history. |
| `js/sound.js` | Small synthesized sound effects (no sound files). |
| `js/ui.js` | Draws screens, cards, tables and the log (no game rules). |
| `js/main.js` | Game flow and state: fight -> results -> breeding -> next fight -> end. Saves the run. |
| `CONTRACT.md` | How the modules talk to each other. |

## Tweaking

Change numbers in `js/config.js`. For example:

- `gold` - starting gold, gold per win/loss, breeding and re-roll costs.
- `mutationStrength`, `roleMutationChance` - how wild player children are.
- `boss` - boss HP, damage, population size, how long each pattern stays in control.
- `bossSkills` - which level each boss skill unlocks at, cooldowns and damage.
- `boss.hpPerLevel`, `boss.hpGrowth`, `boss.damagePerLevel` - how fast the endless boss grows.
- `traits[...].capStep`, `gold.capBase`, `training` - how fast your party can grow.
- Add a new entry to `roles`, `abilities` or `bossGenes` and the game picks it up.
