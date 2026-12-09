# Bloodline – GA experiments (simulation data)

- **Date:** 2026-12-09
- **Question:** Does the boss's genetic algorithm actually adapt to the player's party? Does an evolving boss stay harder than one that does not evolve?
- **Data:** `research/data/` · **Figures:** `research/figures/` · **Code:** `tools/research_run.js`, `tools/research_charts.py`

These runs use the game's own code (`js/config.js`, `party.js`, `boss.js`, `battle.js`, `bossKit.js`) in headless mode (`BL.Battle.simulateHeadless`). The rules are the same as in play, only nothing is drawn. Every run is seeded, so the same command gives the same numbers.

## Method

Each experiment has two **arms** that start from the same random seed, so both get the same starting party and the same starting boss population:

- **Evolving boss:** after every fight, `BL.Boss.observe` and `BL.Boss.evolve` run as in the game: elitism, tournament selection from the top half, uniform crossover, and guided Gaussian mutation.
- **Frozen boss (control):** the boss keeps its starting patterns, and `evolve` is never called. Everything else is the same, including boss scaling by level and `CONFIG.adapt`.

**Experiment 1 – fixed party.** The same starter party fights the same boss level (level 2) 40 times in a row. It is fully healed before every fight and never breeds or trains. Because the party doesn't change, any change in the results comes from the boss. This experiment uses 30 seeds per arm, which makes 2,400 fights.

**Experiment 2 – full runs.** A scripted player plays whole runs until the party is wiped or a 70-fight limit is reached. Its choices are the same in both arms:

- breed every empty slot from the two parents the game suggests (`BL.Party.recommend`)
- spend all training points on *Train*
- take the first available reward in a fixed order (recruit, train, cap, gold, ...)
- buy the cheapest cap upgrade with spare gold

This experiment also uses 30 seeds per arm.

Settings used: boss population 6, mutation rate and strength from `CONFIG.boss`, `adapt.share` 0.8. The full list is in `data/summary.json`.

## Results

### Experiment 1: the boss adapts to a fixed party

| Measure (mean of 30 seeds) | Generation 1 | Evolving, gen 40 | Frozen, gen 40 | Wilcoxon p (gen 40, paired) |
|---|---|---|---|---|
| Boss damage per second | 15.1 | **26.0** | 15.0 | 1.7 × 10⁻⁶ |
| Party win rate | 93% | **10%** | 93% | 5.7 × 10⁻⁷ |
| Party deaths per fight (of 4) | 0.70 | **3.73** | 0.63 | 3.2 × 10⁻⁶ |
| Boss gene diversity | 0.259 | **0.081** | 0.259 | 1.9 × 10⁻⁹ |

![Boss damage per second](figures/fixed_boss_dps.png)
![Party win rate](figures/fixed_win_rate.png)

- **The evolving boss's fitness rises steadily.** Its damage per second is up about 33% by generation 5 and about 70% by generation 40. The frozen boss stays flat, as a control should.
- **The party goes from winning almost every fight to losing almost every one.** Win rate falls from 93% to about 50% within 3 generations and to about 10% by generation 40, while the party itself is identical.
- **Most of the gain comes early,** within about 15 generations, and then levels off.
- **What it learned** (gene means, generation 1 → 40):
  - attacks per second: 0.98 → 1.50, near the maximum of 1.6
  - targets healers: 0.47 → 0.82
  - targets nearest: 0.51 → 0.62
  - aggression and preferred distance barely changed

  Against this party, the GA found "attack faster and kill the healer".

![Boss gene diversity](figures/fixed_diversity.png)

- **The boss population converges quickly.** Gene diversity drops by about two thirds within 10 generations, then stays low. This is selection doing its job, but it also means the boss can lock into one plan. See *Things to watch* below.

### Experiment 2: full runs with an improving party

| Measure (30 runs per arm) | Evolving boss | Frozen boss |
|---|---|---|
| Mean best level cleared | **5.3** | 9.6 |
| Median best level cleared | **4** | 9 |
| Range | 1 – 14 | 3 – 18 |
| Children bred (all runs) | 29 | 59 |

![Best level per run](figures/full_best_level.png)

- **The scripted player went further against the frozen boss in 25 of 30 seeds.** The evolving boss came out ahead in 4 seeds, and 1 was a tie (paired Wilcoxon p = 4.9 × 10⁻⁵).
- **Even though the party improves** through breeding, training and cap upgrades, the evolving boss reaches the run-ending fight about twice as early.
- **Fewer children were bred against the evolving boss** because those runs were shorter, so there were fewer chances to breed.

## What this supports

- **Within these settings, the boss GA adapts to the party it faces.** Against an unchanging party its fitness (damage per second) rises and the party's win rate collapses. The non-evolving control shows neither change. This is direct evidence for research question 1 in the RRL: *does boss fitness rise against a fixed party?*
- **Against an improving party, the evolving boss is clearly harder than a frozen one.** This partly answers research question 2 (*does it keep pace?*). The scripted player is not a human player, so this shows the GA adds difficulty, not that it matches a person's improvement.
- **This fits the arms-race framing in the RRL.** EvoMan (de Araújo & de França, 2016) found that coevolution against bosses can stall. Here the boss side clearly makes progress, but only the boss side was evolving with real selection pressure: the scripted player's breeding is fixed, not strategic.

## Limits of this data (say these in the paper)

- **The player is a script, not a person.** It never uses fight commands, retire/reserve, drills or surges, and it picks rewards by a fixed order. Real players will go further and adapt back. Treat Experiment 2 as a *relative* comparison between bosses, not a prediction of how far people get.
- **Most scripted runs end on the first loss** with fewer than 2 survivors. A stronger script would give longer runs and a better test of "keeping pace".
- **One fixed level (2) and one party per seed in Experiment 1.** Other levels may differ. At level 3 the starter party already loses about 85% of fights, which leaves little room to measure.
- **Fast convergence (low diversity) is a design risk.** Benford & Lehre (2025) argue that diverse opponents speed up coevolution. If players report that the boss becomes predictable, look at diversity first, for example a higher mutation rate or a diversity bonus.
- **Simulated results say nothing about player experience.** Robb & Zhang (2022) found that adaptive difficulty did not by itself change flow or enjoyment. Pair this data with the miniPXI playtest described in the RRL.

## How to reproduce

From the project root:

```
node tools/research_run.js        # 30 seeds per arm, about 20 seconds; writes research/data/
python3 tools/research_charts.py  # figures and research/data/stats.json (needs matplotlib, numpy, scipy)
```

`node tools/research_run.js 5` runs a quick 5-seed check. Change `FIXED_LEVEL`, `FIXED_GENERATIONS` or `MAX_FIGHTS` at the top of `research_run.js` to try other settings. If you change `js/config.js` or the GA code, run both scripts again: the data is only valid for the code version it came from.

## Files

| File | What it holds |
|---|---|
| `data/fixed_party.csv` | Experiment 1, one row per fight: seed, arm, generation, win, duration, deaths, boss HP left, boss DPS, best/mean pattern DPS, gene diversity, and the mean of six tracked genes |
| `data/full_runs.csv` | Experiment 2, one row per fight: level, win, duration, party size, deaths, boss DPS, party PWR/HP totals, mean and max generation, diversity, gold |
| `data/runs_summary.csv` | Experiment 2, one row per run: best level cleared, fights, losses, children bred, how it ended |
| `data/summary.json` | Settings used and per-generation averages |
| `data/stats.json` | The numbers and p-values quoted above |
| `figures/*.png` | The charts above, at 200 dpi, for the paper |
