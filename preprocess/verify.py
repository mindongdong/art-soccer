"""Verify build.py output against PLAN.md Phase 1 completion criteria.

Usage:
    python verify.py [--data ../web/public/data] [--out out_verify]

Checks:
  (a) keepers of both teams cluster in consistent halves per period
      -> keepers_by_period.png (visual) + numeric cluster report
  (b) goal times match the real match record
  (c) particles.bin < 1.5 MB

Also renders an overview scatter (nebula + ball spine) as a sanity check.
"""

from __future__ import annotations

import argparse
import json
import struct
import sys
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

VERSION = 1

PARTICLE_DTYPE = np.dtype([
    ("x", "<f4"), ("y", "<f4"), ("t", "<f4"),
    ("team", "u1"), ("flags", "u1"), ("reserved", "<u2"),
])
BALL_DTYPE = np.dtype([
    ("x", "<f4"), ("y", "<f4"), ("t", "<f4"),
    ("type", "u1"), ("reserved8", "u1"), ("xg", "<u2"),
    ("reserved32", "<u4"),
])

FLAG_KEEPER = 1 << 1
MAX_PARTICLES_BYTES = 1.5 * 1024 * 1024

# Real match record: regulation/ET goal minutes for match 3869685.
EXPECTED_GOAL_MINUTES = ["23'", "36'", "80'", "81'", "108'", "118'"]


def read_binary(path: Path, dtype: np.dtype) -> np.ndarray:
    raw = path.read_bytes()
    version = struct.unpack("<I", raw[:4])[0]
    if version != VERSION:
        sys.exit(f"error: {path} has version {version}, expected {VERSION}")
    body = raw[4:]
    if len(body) % dtype.itemsize != 0:
        sys.exit(f"error: {path} body size {len(body)} not a multiple of "
                 f"{dtype.itemsize}")
    return np.frombuffer(body, dtype=dtype)


def period_of(t: np.ndarray, periods: list[dict]) -> np.ndarray:
    result = np.zeros(len(t), dtype=int)
    for p in periods:
        mask = (t >= p["t0"]) & (t <= p["t1"] + 1e-6)
        result[mask] = p["period"]
    return result


def check_keepers(particles: np.ndarray, meta: dict, out_dir: Path) -> bool:
    """(a) Each team's keeper must stay in one half within each period."""
    keepers = particles[(particles["flags"] & FLAG_KEEPER) != 0]
    periods = [p for p in meta["periods"] if p["period"] <= 4]
    kp_period = period_of(keepers["t"], meta["periods"])
    colors = [meta["teams"][0]["color"], meta["teams"][1]["color"]]
    names = [meta["teams"][0]["name"], meta["teams"][1]["name"]]

    fig, axes = plt.subplots(1, len(periods), figsize=(5 * len(periods), 4),
                             squeeze=False)
    ok = True
    print("\n(a) keeper half consistency per period:")
    for i, p in enumerate(periods):
        ax = axes[0][i]
        sel = keepers[kp_period == p["period"]]
        for team in (0, 1):
            pts = sel[sel["team"] == team]
            ax.scatter(pts["x"], pts["y"], s=4, c=colors[team],
                       label=names[team], alpha=0.6)
            if len(pts) == 0:
                continue
            left = float(np.mean(pts["x"] < 60))
            side = "left" if left >= 0.5 else "right"
            frac = max(left, 1 - left)
            status = "OK" if frac >= 0.95 else "FAIL"
            if frac < 0.95:
                ok = False
            print(f"  period {p['period']} {names[team]:>10}: "
                  f"{side}-half fraction {frac:.3f} (n={len(pts)}) {status}")
        ax.set_title(f"period {p['period']}")
        ax.set_xlim(0, 120)
        ax.set_ylim(0, 80)
        ax.set_aspect("equal")
        ax.legend(fontsize=7)
    fig.suptitle("keeper positions by period (absolute coords)")
    fig.tight_layout()
    path = out_dir / "keepers_by_period.png"
    fig.savefig(path, dpi=110)
    plt.close(fig)
    print(f"  -> {path}")
    return ok


def check_goals(meta: dict) -> bool:
    """(b) Goals must match the real match record.

    The final (3869685) checks exact minute labels against the known record;
    other matches check regulation goal count against meta's score string
    (itself derived from events, so this catches split/duplication bugs).
    """
    minutes = [g["minute"] for g in meta["goals"] if g["period"] <= 4]
    print("\n(b) goal times vs match record:")
    if meta.get("match_id") == 3869685:
        ok = minutes == EXPECTED_GOAL_MINUTES
        print(f"  expected: {EXPECTED_GOAL_MINUTES}")
        print(f"  actual:   {minutes}  {'OK' if ok else 'FAIL'}")
    else:
        home, away = meta["score"].split(" ")[0].split("-")
        expected_count = int(home) + int(away)
        ok = len(minutes) == expected_count
        print(f"  regulation goals: {len(minutes)} "
              f"(score says {expected_count})  {'OK' if ok else 'FAIL'}")
    for g in meta["goals"]:
        print(f"  t={g['t']:8.1f}s period={g['period']} {g['minute']:>4} "
              f"{g['scorer']:<12} ({meta['teams'][g['team']]['name']})")
    return ok


def check_size(data_dir: Path) -> bool:
    """(c) particles.bin must be < 1.5 MB."""
    size = (data_dir / "particles.bin").stat().st_size
    ok = size < MAX_PARTICLES_BYTES
    print(f"\n(c) particles.bin size: {size / 1024:.1f} KB "
          f"(< 1536 KB) {'OK' if ok else 'FAIL'}")
    return ok


def render_overview(particles: np.ndarray, ball: np.ndarray, meta: dict,
                    out_dir: Path) -> None:
    """Sanity plots: pitch-plane nebula and the time tower side view."""
    colors = [meta["teams"][0]["color"], meta["teams"][1]["color"]]
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(16, 6))
    fig.patch.set_facecolor("#0b0e1a")
    for ax in (ax1, ax2):
        ax.set_facecolor("#0b0e1a")
        ax.tick_params(colors="white")
    for team in (0, 1):
        pts = particles[particles["team"] == team]
        ax1.scatter(pts["x"], pts["y"], s=0.3, c=colors[team], alpha=0.12)
        ax2.scatter(pts["x"], pts["t"], s=0.3, c=colors[team], alpha=0.10)
    ax1.set_title("pitch plane (all particles)", color="white")
    ax1.set_xlim(0, 120)
    ax1.set_ylim(0, 80)
    ax1.set_aspect("equal")
    ax2.plot(ball["x"], ball["t"], color="white", lw=0.3, alpha=0.6)
    for p in meta["periods"]:
        ax2.axhline(p["t0"], color="gray", lw=0.5, ls="--", alpha=0.5)
    for g in meta["goals"]:
        ax2.axhline(g["t"], color="yellow", lw=0.6, alpha=0.8)
    ax2.set_title("time tower side view (x vs t, ball spine + goals)",
                  color="white")
    fig.tight_layout()
    path = out_dir / "overview.png"
    fig.savefig(path, dpi=110)
    plt.close(fig)
    print(f"\noverview -> {path}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path,
                        default=Path(__file__).parent / ".." / "web" / "public" / "data")
    parser.add_argument("--out", type=Path,
                        default=Path(__file__).parent / "out_verify")
    args = parser.parse_args()

    data_dir = args.data.resolve()
    out_dir = args.out.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    meta = json.loads((data_dir / "meta.json").read_text(encoding="utf-8"))
    particles = read_binary(data_dir / "particles.bin", PARTICLE_DTYPE)
    particles_lq = read_binary(data_dir / "particles_lq.bin", PARTICLE_DTYPE)
    ball = read_binary(data_dir / "ball.bin", BALL_DTYPE)

    print(f"particles hq={len(particles)} lq={len(particles_lq)} "
          f"ball={len(ball)} duration={meta['duration']:.0f}s")
    if not np.all(np.diff(particles["t"]) >= 0):
        sys.exit("error: particles t not monotonically increasing")
    if not np.all(np.diff(ball["t"]) >= 0):
        sys.exit("error: ball t not monotonically increasing")

    results = [
        check_keepers(particles, meta, out_dir),
        check_goals(meta),
        check_size(data_dir),
    ]
    render_overview(particles, ball, meta, out_dir)

    if all(results):
        print("\nALL CHECKS PASSED")
    else:
        sys.exit("\nSOME CHECKS FAILED")


if __name__ == "__main__":
    main()
