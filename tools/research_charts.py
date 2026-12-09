# research_charts.py
# Turns the data from tools/research_run.js into figures and statistics.
#
#   python3 tools/research_charts.py      (from the project root, after research_run.js)
#
# Reads  research/data/fixed_party.csv, research/data/runs_summary.csv
# Writes research/figures/*.png and research/data/stats.json
#
# Needs matplotlib, numpy and scipy (pip install matplotlib numpy scipy).

import csv
import json
import os

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.ticker
import numpy as np
from scipy import stats

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "research", "data")
FIGURES = os.path.join(ROOT, "research", "figures")

# Two arms: colour plus line style, so the figures also read in black and white
ARMS = {
    "evolving": {"label": "Evolving boss", "color": "#257de0", "style": "-", "marker": "o"},
    "frozen": {"label": "Frozen boss", "color": "#f47230", "style": "--", "marker": "s"},
}
TEXT = "#2b2b2b"
MUTED = "#6b6b6b"
GRID = "#e7e7e7"


def read_csv(name):
    with open(os.path.join(DATA, name)) as f:
        return list(csv.DictReader(f))


def style_axes(ax, title, ylabel, xlabel):
    ax.set_title(title, loc="left", fontsize=12, color=TEXT, pad=10)
    ax.set_ylabel(ylabel, color=MUTED)
    ax.set_xlabel(xlabel, color=MUTED)
    ax.grid(axis="y", color=GRID, linewidth=0.8)
    ax.set_axisbelow(True)
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    for side in ("left", "bottom"):
        ax.spines[side].set_color("#bdbdbd")
    ax.tick_params(colors=MUTED)


def mean_and_ci(values):
    # Mean and a 95% confidence interval (t distribution)
    values = np.array(values, dtype=float)
    mean = values.mean()
    if len(values) < 2:
        return mean, mean, mean
    half = stats.t.ppf(0.975, len(values) - 1) * values.std(ddof=1) / np.sqrt(len(values))
    return mean, mean - half, mean + half


def by_generation(rows, arm, column):
    generations = sorted({int(r["generation"]) for r in rows})
    means, lows, highs = [], [], []
    for generation in generations:
        values = [float(r[column]) for r in rows if r["arm"] == arm and int(r["generation"]) == generation]
        mean, low, high = mean_and_ci(values)
        means.append(mean)
        lows.append(low)
        highs.append(high)
    return generations, means, lows, highs


def line_chart(rows, column, title, ylabel, filename, percent=False):
    fig, ax = plt.subplots(figsize=(7.5, 4.2), dpi=200)
    for arm, info in ARMS.items():
        generations, means, lows, highs = by_generation(rows, arm, column)
        scale = 100 if percent else 1
        means = [m * scale for m in means]
        lows = [l * scale for l in lows]
        highs = [h * scale for h in highs]
        if percent:
            lows = [max(0, l) for l in lows]          # a rate can't go below 0% or above 100%
            highs = [min(100, h) for h in highs]
        ax.fill_between(generations, lows, highs,
                        color=info["color"], alpha=0.15, linewidth=0)
        ax.plot(generations, means, info["style"], color=info["color"], linewidth=2)
        # Direct label at the end of each line (no legend needed)
        ax.annotate(info["label"], (generations[-1], means[-1]), xytext=(6, 0), textcoords="offset points",
                    va="center", fontsize=9, color=TEXT)
    style_axes(ax, title, ylabel, "Boss generation (fights against the same party)")
    ax.set_xlim(1, max(int(r["generation"]) for r in rows) + 8)
    if percent:
        ax.set_ylim(0, 105)
    fig.text(0.01, 0.01, "Shaded band: 95% confidence interval of the mean across seeds.", fontsize=7.5, color=MUTED)
    fig.tight_layout(rect=(0, 0.03, 1, 1))
    fig.savefig(os.path.join(FIGURES, filename))
    plt.close(fig)


def levels_chart(runs, filename):
    # Paired runs: one line per seed from the frozen result to the evolving result
    seeds = sorted({int(r["seed"]) for r in runs})
    level = {(int(r["seed"]), r["arm"]): int(r["best_level_cleared"]) for r in runs}
    fig, ax = plt.subplots(figsize=(5.2, 4.6), dpi=200)
    jitter = np.linspace(-0.06, 0.06, len(seeds))
    for k, seed in enumerate(seeds):
        ax.plot([0 + jitter[k], 1 + jitter[k]], [level[(seed, "frozen")], level[(seed, "evolving")]],
                color="#c9c9c9", linewidth=1, zorder=1)
    for position, arm in ((0, "frozen"), (1, "evolving")):
        info = ARMS[arm]
        values = [level[(seed, arm)] for seed in seeds]
        ax.scatter(position + jitter, values, s=28, color=info["color"], marker=info["marker"],
                   edgecolor="white", linewidth=1, zorder=2)
        median = float(np.median(values))
        ax.plot([position - 0.18, position + 0.18], [median, median], color=TEXT, linewidth=2, zorder=3)
        ax.annotate("median " + ("%g" % median), (position + 0.2, median), va="center", fontsize=8.5, color=TEXT)
    ax.set_xticks([0, 1])
    ax.set_xticklabels([ARMS["frozen"]["label"], ARMS["evolving"]["label"]])
    ax.set_xlim(-0.4, 1.6)
    ax.yaxis.set_major_locator(matplotlib.ticker.MaxNLocator(integer=True))
    style_axes(ax, "Best level cleared per run", "Level", "")
    fig.text(0.01, 0.01, "Each grey line joins the two runs that share a seed.", fontsize=7.5, color=MUTED)
    fig.tight_layout(rect=(0, 0.03, 1, 1))
    fig.savefig(os.path.join(FIGURES, filename))
    plt.close(fig)


def main():
    os.makedirs(FIGURES, exist_ok=True)
    fixed = read_csv("fixed_party.csv")
    runs = read_csv("runs_summary.csv")
    last = max(int(r["generation"]) for r in fixed)

    line_chart(fixed, "boss_dps", "Boss damage per second against an unchanging party",
               "Damage per second", "fixed_boss_dps.png")
    line_chart(fixed, "won", "Party win rate against the same boss level",
               "Party wins (%)", "fixed_win_rate.png", percent=True)
    line_chart(fixed, "party_deaths", "Party members killed per fight (of 4)",
               "Deaths per fight", "fixed_deaths.png")
    line_chart(fixed, "diversity", "Diversity of the boss population",
               "Mean gene spread (0 = all patterns alike)", "fixed_diversity.png")
    levels_chart(runs, "full_best_level.png")

    # ---------- Statistics ----------
    def column(arm, generation, name):
        return [float(r[name]) for r in fixed if r["arm"] == arm and int(r["generation"]) == generation]

    result = {"fixed_party": {}, "full_runs": {}}
    for name in ("boss_dps", "won", "party_deaths", "diversity"):
        evolving_first = column("evolving", 1, name)
        evolving_last = column("evolving", last, name)
        frozen_last = column("frozen", last, name)
        entry = {
            "evolving_generation_1": round(float(np.mean(evolving_first)), 3),
            "evolving_generation_%d" % last: round(float(np.mean(evolving_last)), 3),
            "frozen_generation_%d" % last: round(float(np.mean(frozen_last)), 3),
        }
        # Paired by seed: evolving vs frozen at the last generation
        if np.any(np.array(evolving_last) != np.array(frozen_last)):
            test = stats.wilcoxon(evolving_last, frozen_last)
            entry["wilcoxon_last_generation_p"] = float("%.3g" % test.pvalue)
        result["fixed_party"][name] = entry

    seeds = sorted({int(r["seed"]) for r in runs})
    level = {(int(r["seed"]), r["arm"]): int(r["best_level_cleared"]) for r in runs}
    evolving = [level[(s, "evolving")] for s in seeds]
    frozen = [level[(s, "frozen")] for s in seeds]
    test = stats.wilcoxon(evolving, frozen)
    result["full_runs"] = {
        "runs_per_arm": len(seeds),
        "evolving_mean_level": round(float(np.mean(evolving)), 2),
        "frozen_mean_level": round(float(np.mean(frozen)), 2),
        "evolving_median_level": float(np.median(evolving)),
        "frozen_median_level": float(np.median(frozen)),
        "seeds_frozen_went_further": sum(1 for e, f in zip(evolving, frozen) if f > e),
        "seeds_evolving_went_further": sum(1 for e, f in zip(evolving, frozen) if e > f),
        "seeds_tied": sum(1 for e, f in zip(evolving, frozen) if e == f),
        "wilcoxon_p": float("%.3g" % test.pvalue),
    }
    with open(os.path.join(DATA, "stats.json"), "w") as f:
        json.dump(result, f, indent=2)
    print(json.dumps(result, indent=2))
    print("Wrote research/figures/ and research/data/stats.json")


if __name__ == "__main__":
    main()
