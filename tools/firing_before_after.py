"""One portrait page of before/after loose-patch firing rates in the calcium-imaging windows, from a run of
scripts/firing.ts (docs/firing-cohorts.md). Tony's layout of 2026-12-04.

usage: python tools/firing_before_after.py FIRING_OUTDIR OUT.pdf
       python tools/firing_before_after.py --version

FIRING_OUTDIR is what `node scripts/firing.ts ... -o FIRING_OUTDIR` wrote (windows.csv, slices.csv, run.json). The page:

- Rows: APV+CNQX then +GZ in pairs5 (both pairs); senktide and TTX in the 5-min windows (interface2 short_window_5,
  the published regime); senktide and TTX in the 20-min windows (long_window_20). Columns: DI, OVX, MALE, ORX (db4).
- Each recording is a line from its before window to its after window. Linear axis, a fine dashed line at 0.
- 0 Hz is red: filled for a measured 0 (no AP in a window inside the cell's first-to-last AP span), open with a dashed
  line for an inferred 0 (the window ends before the cell's first AP; the recording has APs later).
- A recording whose only APs are in high K+ gets an asterisk and a footnote naming the periods with no APs.
- Under each panel: "ephys n=X, with APs n=Y"; the title is "imaging: n=N".

Needs matplotlib (not in the repo's environments; any Python with it). Writes a PDF; a .png name gives a preview.
"""
import argparse
import csv
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tool_version import tool_version, version_line  # noqa: E402

GROUPS = ["DI", "OVX", "MALE", "ORX"]
P5 = ["base_last5", "t1_first5"]
LANES = [
    ("APV+CNQX then +GZ, pairs5 (5 min)", lambda c: c.startswith("APV+CNQX"), ["base_last5", "t1_first5", "t1_last5", "t2_first5"],
     [("base_last5", "t1_first5"), ("t1_last5", "t2_first5")], ["base\nlast 5", "A+C\nfirst 5", "A+C\nlast 5", "+GZ\nfirst 5"]),
    ("senktide, 5 min (short_window_5, as published)", lambda c: c == "treat1 senktide", P5, [tuple(P5)], ["baseline\nlast 5", "senktide\nfirst 5"]),
    ("TTX, 5 min (short_window_5)", lambda c: c == "treat1 TTX", P5, [tuple(P5)], ["baseline\nlast 5", "TTX\nfirst 5"]),
    ("senktide, 20 min (long_window_20)", lambda c: c == "treat1 senktide", ["baseline", "treat1"], [("baseline", "treat1")], ["baseline\nlast 20", "senktide\nfirst 20"]),
    ("TTX, 20 min (long_window_20)", lambda c: c == "treat1 TTX", ["baseline", "treat1"], [("baseline", "treat1")], ["baseline\nlast 20", "TTX\nfirst 20"]),
]
INFER = "not measurable: before first AP"


def read_csv(path):
    with open(path, encoding="utf-8") as f:
        return list(csv.DictReader(l for l in f if not l.startswith("#")))


def value(r):
    """(rate, kind): kind 'measured', 'inferred' (0 Hz: before the cell's first AP) or None."""
    if r is None:
        return None, None
    if r["status"] == "measured":
        return float(r["rate_hz"]), "measured"
    if r["status"] == INFER:
        return 0.0, "inferred"
    return None, None


def names(xs):
    return xs[0] if len(xs) == 1 else ", ".join(xs[:-1]) + ", or " + xs[-1]


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("firing_outdir", nargs="?")
    ap.add_argument("out", nargs="?")
    ap.add_argument("--version", action="store_true")
    a = ap.parse_args()
    me = tool_version()
    if a.version:
        print(version_line(me, "cerebro tools/firing_before_after.py"))
        return
    if not a.firing_outdir or not a.out:
        ap.error("give FIRING_OUTDIR and OUT.pdf")

    import matplotlib
    matplotlib.use("pdf" if a.out.endswith(".pdf") else "agg")
    import matplotlib.pyplot as plt

    rows = read_csv(os.path.join(a.firing_outdir, "windows.csv"))
    slices = read_csv(os.path.join(a.firing_outdir, "slices.csv"))
    with open(os.path.join(a.firing_outdir, "run.json"), encoding="utf-8") as f:
        run = json.load(f)
    data_ver = (rows[0]["cerebro_version"], rows[0]["cerebro_version_date"], rows[0]["cerebro_born"])
    # Recordings whose only APs are in high K+ (Tony, 2026-12-04: "that needs an asterisk").
    hik_only = {r["slice"]: r for r in slices if re.search("hi", r["first_ap_period"], re.I)}
    # The periods before high K+, by name, from the regions file the run read.
    inputs = {i["role"]: i for i in run["inputs"]}
    before = {}
    reg = inputs.get("senk-ttx regions")
    if reg:
        for r in read_csv(reg["path"]):
            if not re.search("hi", r["label"], re.I):
                before.setdefault(r["slice_id"], []).append(r["label"])

    fig, axes = plt.subplots(len(LANES), 4, figsize=(8.5, 11))
    fig.subplots_adjust(left=0.085, right=0.985, top=0.855, bottom=0.115, wspace=0.38, hspace=1.15)
    for ci, g in enumerate(GROUPS):
        pos = axes[0, ci].get_position()
        fig.text((pos.x0 + pos.x1) / 2, 0.902, g, ha="center", fontsize=12, weight="bold")

    for ri, (title, match, wins, pairs, xl) in enumerate(LANES):
        crows = [r for r in rows if match(r["cohort"]) and r["window"] in wins]
        ymax = max([float(r["rate_hz"]) for r in crows if r["status"] == "measured"] + [0.1])
        x = {w: i for i, w in enumerate(wins)}
        for ci, g in enumerate(GROUPS):
            ax = axes[ri, ci]
            by = {}
            for r in crows:
                if r["db4_group"].upper() == g:
                    by.setdefault(r["slice"], {})[r["window"]] = r
            if not by:
                ax.axis("off")
                ax.text(0.5, 0.5, "no recordings\nin this cohort", ha="center", va="center", fontsize=8, color="0.5", transform=ax.transAxes)
                continue
            for s in sorted(by):
                for wa, wb in pairs:
                    (va, ka), (vb, kb) = value(by[s].get(wa)), value(by[s].get(wb))
                    if ka and kb:
                        dashed = "inferred" in (ka, kb)
                        ax.plot([x[wa], x[wb]], [va, vb], ls="--" if dashed else "-", color="0.45" if dashed else "0.15", lw=0.8)
                    for w, v, k, partner in ((wa, va, ka, kb), (wb, vb, kb, ka)):
                        if k == "measured":
                            c = "red" if v == 0 else "0.15"
                            ax.plot([x[w]], [v], "o", ms=3, mfc=c if partner else "white", mec=c, zorder=3)
                        elif k == "inferred":
                            ax.plot([x[w]], [v], "o", ms=3, mfc="white", mec="red", zorder=3)
                    if s in hik_only and (ka or kb):
                        xs, ys = (x[wb], vb) if kb else (x[wa], va)
                        ax.text(xs + 0.07, ys + 0.04 * ymax, "*", fontsize=11, weight="bold", va="bottom")
            ax.axhline(0, color="0.6", lw=0.5, ls=(0, (2, 2)), zorder=0)
            ax.set_xlim(-0.4, len(wins) - 0.6)
            ax.set_ylim(-0.04 * ymax, ymax * 1.08)
            ax.set_xticks(range(len(wins)), xl, fontsize=6.3 if len(wins) > 2 else 7)
            ax.tick_params(axis="y", labelsize=7)
            if len(pairs) == 2:
                ax.axvline(1.5, color="0.8", lw=0.6, ls=":")
            if ci == 0:
                ax.set_ylabel("rate (Hz)", fontsize=8)
            n = len(by)
            no_ephys = sum(1 for s in by if all(r["status"].startswith("not analysed") for r in by[s].values()))
            empty = sum(1 for s in by if any(r["status"] == "not measurable: no APs" for r in by[s].values()))
            star = "*" if any(s in hik_only for s in by) else ""
            ax.set_title(f"imaging: n={n}", fontsize=8.5)
            ax.text(0.5, -0.42 if len(wins) > 2 else -0.40, f"ephys n={n - no_ephys}, with APs n={n - no_ephys - empty}{star}",
                    transform=ax.transAxes, ha="center", va="top", fontsize=7.5)
        fig.text(0.01, axes[ri, 0].get_position().y1 + 0.024, title, fontsize=10, weight="bold")

    fig.suptitle("Loose-patch firing rate before and after, in the calcium-imaging windows", fontsize=12, y=0.992)
    fig.text(0.5, 0.968,
             "Solid line: both windows measured. Red: 0 Hz. Filled red: measured 0 Hz (no AP in a window inside the cell's first-to-last AP span). Open red with a dashed line:\n"
             "inferred 0 Hz (the window ends before the cell's first AP; the recording has APs later). Open black: measured, its partner not measurable (after the last AP).\n"
             "Rate = events / recorded time in the window, cut to the cell's first-to-last AP span, gaps between series removed.\n"
             "Treatment windows start 2 min after the solution change. A+C = APV+CNQX.",
             ha="center", fontsize=6.3, va="top")
    stars = []
    for s, r in sorted(hik_only.items()):
        prev = before.get(s, [])
        after = f" after {prev[-1]}" if prev else ""
        stars.append(f"* {s} ({r['cohort'].replace('treat1 ', '')}): no APs in {names(prev) if prev else 'any period before high K+'}. "
                     f"Only APs in high K+{after}: {r['events']} APs, {float(r['first_ap_s']) / 60:.1f}-{float(r['last_ap_s']) / 60:.1f} min. "
                     "Its 0 Hz windows are inferred from these alone.")
    if stars:
        fig.text(0.01, 0.068, "\n".join(stars), fontsize=6.3, va="top")
    src = lambda role: (os.path.basename(inputs[role]["path"]) + f" sha256 {inputs[role]['sha256'][:8]}") if role in inputs else "none"
    fig.text(0.01, 0.050,
             "imaging: recordings on the imaging roster (fireflies/bugarach). ephys: with a loose-patch recording. with APs: ephys recordings with at least one AP after review.\n"
             f"Windows: senktide/TTX 20 min, interface2 long_window_20 ({src('senk-ttx regions')}); 5 min, interface2 short_window_5 computed by cerebro from db4\n"
             "(window durations agree with the published 2026-05-23 export for all 29 senktide slices); APV+CNQX then +GZ, interface2 pairs5 (20261202).",
             fontsize=5.8, va="top")
    me_line = f"{me['version']} ({me['versionDate']})" if me["version"] else "version unknown"
    fig.text(0.01, 0.01, f"data: cerebro scripts/firing.ts {data_ver[0]} ({data_ver[1]}), run {run.get('created', '')} · "
             f"page: cerebro tools/firing_before_after.py {me_line} · born {data_ver[2]}", fontsize=5.8, color="0.35")
    meta = {"Title": "Loose-patch firing before/after", "Creator": f"cerebro tools/firing_before_after.py {me_line}, born {me['born']}"}
    fig.savefig(a.out, metadata=meta if a.out.endswith(".pdf") else None)
    print("wrote", a.out)


if __name__ == "__main__":
    main()
