"""StatsBomb 360 -> Time Tower binary preprocessor.

Usage:
    python build.py [match_id] [--competition 43] [--season 106] [--out ../web/public/data]

Downloads (with local cache) the StatsBomb open-data files for one match,
joins 360 freeze frames with events, converts everything to absolute pitch
coordinates and continuous match time, then writes:

    particles.bin / particles_lq.bin / ball.bin / meta.json

Binary layouts are documented in PLAN.md §4. All files are little-endian and
start with a uint32 version field (= VERSION).
"""

from __future__ import annotations

import argparse
import json
import struct
import sys
from pathlib import Path

import numpy as np
import requests

VERSION = 1
BASE_URL = "https://raw.githubusercontent.com/statsbomb/open-data/master/data"
CACHE_DIR = Path(__file__).parent / "cache"

PITCH_X = 120.0
PITCH_Y = 80.0

# Fraction of 360 frames kept in the low-quality particle file.
LQ_FRAME_RATIO = 0.4

# Particle flags.
FLAG_ACTOR = 1 << 0
FLAG_KEEPER = 1 << 1

# ball.bin event type codes.
BALL_TYPE_OTHER = 0
BALL_TYPE_PASS = 1
BALL_TYPE_CARRY = 2
BALL_TYPE_SHOT = 3
BALL_TYPE_GOAL = 4

# Event types whose `location` tracks the ball (Pressure etc. are the
# presser's position, not the ball's, so they are excluded).
BALL_EVENT_TYPES = {
    "Pass", "Ball Receipt*", "Carry", "Shot", "Dribble", "Clearance",
    "Interception", "Ball Recovery", "Miscontrol", "Goal Keeper", "Block",
    "Duel", "Foul Won",
}

# Display names for scorers (fallback: last token of the full name).
SCORER_NICKNAMES = {
    "Lionel Andrés Messi Cuccittini": "Messi",
    "Ángel Fabián Di María Hernández": "Di María",
    "Kylian Mbappé Lottin": "Mbappé",
    "Paulo Bruno Exequiel Dybala": "Dybala",
    "Leandro Daniel Paredes": "Paredes",
    "Gonzalo Ariel Montiel": "Montiel",
    "Randal Kolo Muani": "Kolo Muani",
    # Hispanic double surnames + common display names (last-token fallback
    # picks the maternal surname, which nobody uses).
    "Daniel Olmo Carvajal": "Olmo",
    "Marco Asensio Willemsen": "Asensio",
    "Ferrán Torres García": "F. Torres",
    "Pablo Martín Páez Gavira": "Gavi",
    "Carlos Soler Barragán": "Soler",
    "Álvaro Borja Morata Martín": "Morata",
    "Achraf Hakimi Mouh": "Hakimi",
    "Vincent Paté Aboubakar": "Aboubakar",
    "Gue-Sung Cho": "Cho Gue-sung",
}

# Curated per-team hues (dark background, additive blending). The only hard
# requirement is contrast WITHIN each match; hues stay loosely iconic.
TEAM_COLORS = {
    "Argentina": "#6EC5E9",
    "France": "#FF6B4A",
    "Spain": "#FF5340",
    "Costa Rica": "#5B8CFF",
    "Morocco": "#3EDC81",
    "South Korea": "#FF3D5A",
    "Ghana": "#FFC94D",
    "Japan": "#4D7CFE",
    "Germany": "#E6E6EB",
    "Cameroon": "#37D27E",
    "Serbia": "#FF5D5D",
}
DEFAULT_HOME_COLOR = "#6EC5E9"
DEFAULT_AWAY_COLOR = "#FF6B4A"

# Match-identity profile (PLAN §9): per-band tempo/territory, band in seconds.
PROFILE_BAND_SECONDS = 60.0
PROFILE_SMOOTH_WINDOW = 3  # moving-average width, in bands (odd)


def fetch_json(rel_path: str, cache_name: str) -> object:
    """Download a JSON file (or reuse the local cache) and parse it."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_file = CACHE_DIR / cache_name
    if not cache_file.exists():
        url = f"{BASE_URL}/{rel_path}"
        print(f"downloading {url}")
        resp = requests.get(url, timeout=120)
        if resp.status_code != 200:
            raise RuntimeError(f"download failed ({resp.status_code}): {url}")
        cache_file.write_bytes(resp.content)
    with open(cache_file, encoding="utf-8") as f:
        return json.load(f)


def parse_timestamp(ts: str) -> float:
    """'HH:MM:SS.mmm' (resets each period) -> seconds within the period."""
    hours, minutes, seconds = ts.split(":")
    return int(hours) * 3600 + int(minutes) * 60 + float(seconds)


def build_period_offsets(events: list[dict]) -> tuple[dict[int, float], list[dict]]:
    """Continuous-time offsets per period (gaps between periods removed).

    Returns (offset_by_period, periods_meta). t = offset[period] + timestamp.
    """
    durations: dict[int, float] = {}
    for e in events:
        sec = parse_timestamp(e["timestamp"])
        durations[e["period"]] = max(durations.get(e["period"], 0.0), sec)

    offsets: dict[int, float] = {}
    periods_meta: list[dict] = []
    cursor = 0.0
    for period in sorted(durations):
        offsets[period] = cursor
        periods_meta.append({
            "period": period,
            "t0": round(cursor, 3),
            "t1": round(cursor + durations[period], 3),
        })
        cursor += durations[period]
    return offsets, periods_meta


def attacks_right_map(home_id: int, away_id: int) -> dict[int, int | None]:
    """Absolute-orientation convention: which team attacks toward x=120.

    StatsBomb coordinates are normalized so the acting team always attacks
    toward x=120 (verified on real data: own keeper x~10, opponent keeper
    x~110 for every event team). Absolute orientation is therefore a free
    convention: home attacks right in periods 1/3, away in 2/4 (mimicking
    real end swaps). Period 5 (shootout) is None: all kicks happen at one
    goal in reality, so the normalized frame is kept as-is for every team.
    """
    return {1: home_id, 2: away_id, 3: home_id, 4: away_id, 5: None}


def event_needs_flip(event: dict,
                     attacks_right: dict[int, int | None]) -> bool:
    """True when this event's coordinate frame must be rotated 180°.

    Periods 1-4: flip events of the team attacking left (standard
    normalization). Period 5 (shootout): every kick physically happens at ONE
    goal, but defending-side events (Goal Keeper saves) are recorded at the
    keeper's own goal (x~0) in his team's frame -> flip anything located in
    the left half so the whole shootout converges on the x=120 goal.
    """
    right_team = attacks_right.get(event["period"])
    if right_team is None:
        location = event.get("location")
        return bool(location) and location[0] < PITCH_X / 2
    return event["team"]["id"] != right_team


def flip_xy(x: float, y: float) -> tuple[float, float]:
    return PITCH_X - x, PITCH_Y - y


# If actor-vs-event-location distances differ by less than this margin the
# actor signal is ambiguous (ball near pitch center) -> use keeper votes.
MIRROR_MARGIN = 3.0


def frame_is_mirrored(frame: dict, event: dict) -> bool:
    """Detect freeze frames recorded in the OPPONENT's attacking frame.

    For passive halves of paired events (Foul Won, Dispossessed, Dribbled
    Past, some Duels) the 360 freeze frame is shared with the opponent's
    active event and keeps that orientation, while event['location'] is in
    the event team's own frame (verified on real data: the actor position
    matches the 180°-mirror of the event location for those frames).
    Detection is per-frame, not per-type, because e.g. Duels appear in both
    orientations. teammate/keeper flags stay relative to the event team.
    """
    actor = next((p for p in frame["freeze_frame"] if p["actor"]), None)
    if actor is not None and "location" in event:
        ax, ay = actor["location"]
        ex, ey = event["location"]
        direct = abs(ax - ex) + abs(ay - ey)
        mirror = abs((PITCH_X - ax) - ex) + abs((PITCH_Y - ay) - ey)
        if abs(direct - mirror) > MIRROR_MARGIN:
            return mirror < direct
    # Ambiguous (ball near center / no actor): vote with visible keepers,
    # who should stand in their own half of the event team's frame.
    votes = 0
    for p in frame["freeze_frame"]:
        if not p["keeper"]:
            continue
        in_own_half = p["location"][0] < PITCH_X / 2
        looks_direct = in_own_half if p["teammate"] else not in_own_half
        votes += -1 if looks_direct else 1
    return votes > 0


# Keeper points closer to a goal line than this are team-corrected by
# position (the CV-derived teammate flag is demonstrably noisy: ~13 keeper
# points per half sit at the WRONG goal mouth with a wrong teammate flag).
KEEPER_GOAL_ZONE = 30.0


def correct_keeper_team(abs_x: float, abs_team: int, period: int,
                        home_id: int, away_id: int,
                        attacks_right: dict[int, int | None]) -> int:
    """A keeper standing at a goal mouth defends it: override noisy flags."""
    right_team = attacks_right.get(period)
    if right_team is None:
        return abs_team
    left_defender = right_team
    right_defender = away_id if right_team == home_id else home_id
    if abs_x < KEEPER_GOAL_ZONE:
        return left_defender
    if abs_x > PITCH_X - KEEPER_GOAL_ZONE:
        return right_defender
    return abs_team


def build_particles(frames: list[dict], ev_by_id: dict[str, dict],
                    offsets: dict[int, float], home_id: int, away_id: int,
                    attacks_right: dict[int, int | None]) -> np.ndarray:
    """One structured row per freeze-frame player."""
    dtype = np.dtype([
        ("x", "<f4"), ("y", "<f4"), ("t", "<f4"),
        ("team", "u1"), ("flags", "u1"), ("reserved", "<u2"),
    ])
    rows = []
    skipped = 0
    mirrored_count = 0
    for frame in frames:
        event = ev_by_id.get(frame["event_uuid"])
        if event is None:
            skipped += 1
            continue
        period = event["period"]
        event_team = event["team"]["id"]
        other_team = away_id if event_team == home_id else home_id
        t = offsets[period] + parse_timestamp(event["timestamp"])
        mirrored = frame_is_mirrored(frame, event)
        mirrored_count += mirrored
        flip = event_needs_flip(event, attacks_right)
        for player in frame["freeze_frame"]:
            abs_team = event_team if player["teammate"] else other_team
            x, y = player["location"][0], player["location"][1]
            if mirrored:
                x, y = flip_xy(x, y)
            if flip:
                x, y = flip_xy(x, y)
            if player["keeper"]:
                abs_team = correct_keeper_team(x, abs_team, period,
                                               home_id, away_id, attacks_right)
            flags = (FLAG_ACTOR if player["actor"] else 0) | \
                    (FLAG_KEEPER if player["keeper"] else 0)
            rows.append((x, y, t, 0 if abs_team == home_id else 1, flags, 0))
    if skipped:
        print(f"warning: {skipped} frames had no matching event")
    print(f"mirrored freeze frames corrected: {mirrored_count}/{len(frames)}")
    particles = np.array(rows, dtype=dtype)
    return particles[np.argsort(particles["t"], kind="stable")]


def downsample_frames(frames: list[dict], ratio: float) -> list[dict]:
    """Uniformly keep ~ratio of frames (frame-level, order preserved)."""
    count = max(1, round(len(frames) * ratio))
    keep = np.unique(np.linspace(0, len(frames) - 1, count).round().astype(int))
    return [frames[i] for i in keep]


def ball_type_code(event: dict) -> int:
    name = event["type"]["name"]
    if name == "Shot":
        outcome = event.get("shot", {}).get("outcome", {}).get("name")
        return BALL_TYPE_GOAL if outcome == "Goal" else BALL_TYPE_SHOT
    if name == "Pass":
        return BALL_TYPE_PASS
    if name == "Carry":
        return BALL_TYPE_CARRY
    return BALL_TYPE_OTHER


def build_ball(events: list[dict], offsets: dict[int, float],
               attacks_right: dict[int, int | None]) -> np.ndarray:
    """One row per ball-tracking event, sorted by t."""
    dtype = np.dtype([
        ("x", "<f4"), ("y", "<f4"), ("t", "<f4"),
        ("type", "u1"), ("reserved8", "u1"), ("xg", "<u2"),
        ("reserved32", "<u4"),
    ])
    rows = []
    for e in events:
        if e["type"]["name"] not in BALL_EVENT_TYPES or "location" not in e:
            continue
        x, y = e["location"][0], e["location"][1]
        if event_needs_flip(e, attacks_right):
            x, y = flip_xy(x, y)
        t = offsets[e["period"]] + parse_timestamp(e["timestamp"])
        xg = e.get("shot", {}).get("statsbomb_xg", 0.0)
        rows.append((x, y, t, ball_type_code(e), 0,
                     min(65535, round(xg * 10000)), 0))
    ball = np.array(rows, dtype=dtype)
    return ball[np.argsort(ball["t"], kind="stable")]


def scorer_display_name(full_name: str) -> str:
    return SCORER_NICKNAMES.get(full_name, full_name.split()[-1])


def build_goals(events: list[dict], offsets: dict[int, float],
                home_id: int) -> list[dict]:
    goals = []
    for e in events:
        is_shot_goal = (e["type"]["name"] == "Shot" and
                        e.get("shot", {}).get("outcome", {}).get("name") == "Goal")
        is_own_goal = e["type"]["name"] == "Own Goal For"
        if not (is_shot_goal or is_own_goal):
            continue
        period = e["period"]
        scorer = scorer_display_name(e["player"]["name"]) if "player" in e else "OG"
        goals.append({
            "t": round(offsets[period] + parse_timestamp(e["timestamp"]), 3),
            "scorer": scorer,
            "team": 0 if e["team"]["id"] == home_id else 1,
            "minute": "SO" if period == 5 else f"{e['minute'] + 1}'",
            "period": period,
        })
    return sorted(goals, key=lambda g: g["t"])


def build_score_string(goals: list[dict]) -> str:
    regulation = [g for g in goals if g["period"] <= 4]
    shootout = [g for g in goals if g["period"] == 5]
    home = sum(1 for g in regulation if g["team"] == 0)
    away = sum(1 for g in regulation if g["team"] == 1)
    score = f"{home}-{away}"
    if shootout:
        so_home = sum(1 for g in shootout if g["team"] == 0)
        so_away = sum(1 for g in shootout if g["team"] == 1)
        score += f" (pens {so_home}-{so_away})"
    return score


def smooth(values: np.ndarray, window: int) -> np.ndarray:
    """Centered moving average with edge clamping."""
    if len(values) < 2 or window <= 1:
        return values
    kernel = np.ones(window) / window
    padded = np.pad(values, window // 2, mode="edge")
    return np.convolve(padded, kernel, mode="valid")[: len(values)]


def build_profile(particles: np.ndarray, events: list[dict],
                  offsets: dict[int, float],
                  attacks_right: dict[int, int | None],
                  home_id: int, duration: float) -> dict:
    """Per-band match-identity profile (PLAN §9).

    density: freeze-frame particle count per band, normalized to the busiest
    band (0..1) -> drives the tower's radial tempo modulation.
    territory: signed mean over ball events of "played in the home team's
    attacking half" (+1 home dominant .. -1 away dominant) -> drives the
    nebula's team-color weighting. Shoot-out bands stay 0 (one goal only).
    """
    bands = max(1, int(np.ceil(duration / PROFILE_BAND_SECONDS)))
    density = np.zeros(bands)
    terr_sum = np.zeros(bands)
    terr_count = np.zeros(bands)

    band_index = np.minimum(
        (particles["t"] / PROFILE_BAND_SECONDS).astype(int), bands - 1)
    np.add.at(density, band_index, 1.0)

    for e in events:
        if e["type"]["name"] not in BALL_EVENT_TYPES or "location" not in e:
            continue
        right_team = attacks_right.get(e["period"])
        if right_team is None:  # shootout: territory is meaningless
            continue
        x = e["location"][0]
        if event_needs_flip(e, attacks_right):
            x = PITCH_X - x
        t = offsets[e["period"]] + parse_timestamp(e["timestamp"])
        band = min(int(t / PROFILE_BAND_SECONDS), bands - 1)
        # Home attacks toward x=120 when it is the right_team of this period.
        in_home_attacking_half = (x > PITCH_X / 2) == (right_team == home_id)
        terr_sum[band] += 1.0 if in_home_attacking_half else -1.0
        terr_count[band] += 1.0

    territory = np.divide(terr_sum, terr_count,
                          out=np.zeros(bands), where=terr_count > 0)
    density = smooth(density, PROFILE_SMOOTH_WINDOW)
    territory = smooth(territory, PROFILE_SMOOTH_WINDOW)
    peak = density.max()
    if peak > 0:
        density = density / peak

    return {
        "band_seconds": PROFILE_BAND_SECONDS,
        "density": [round(float(v), 4) for v in density],
        "territory": [round(float(v), 4) for v in territory],
    }


def update_index(out_root: Path) -> None:
    """Rebuild matches.json from every <match_id>/meta.json under out_root."""
    entries = []
    for meta_path in sorted(out_root.glob("*/meta.json")):
        with open(meta_path, encoding="utf-8") as f:
            meta = json.load(f)
        entries.append({
            "match_id": meta["match_id"],
            "teams": meta["teams"],
            "score": meta["score"],
            "stage": meta.get("stage", ""),
            "date": meta.get("date", ""),
            "duration": meta["duration"],
            "goal_count": len([g for g in meta["goals"] if g["period"] < 5]),
        })
    entries.sort(key=lambda e: (e["date"], e["match_id"]))
    index_path = out_root / "matches.json"
    index_path.write_text(json.dumps(entries, ensure_ascii=False, indent=2),
                          encoding="utf-8")
    print(f"wrote {index_path} ({len(entries)} matches)")


def write_binary(path: Path, records: np.ndarray) -> None:
    with open(path, "wb") as f:
        f.write(struct.pack("<I", VERSION))
        f.write(records.tobytes())
    print(f"wrote {path} ({path.stat().st_size / 1024:.1f} KB, "
          f"{len(records)} records)")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("match_id", nargs="?", type=int, default=3869685)
    parser.add_argument("--competition", type=int, default=43)
    parser.add_argument("--season", type=int, default=106)
    parser.add_argument("--out", type=Path,
                        default=Path(__file__).parent / ".." / "web" / "public" / "data")
    args = parser.parse_args()

    matches = fetch_json(f"matches/{args.competition}/{args.season}.json",
                         f"matches_{args.competition}_{args.season}.json")
    match = next((m for m in matches if m["match_id"] == args.match_id), None)
    if match is None:
        sys.exit(f"error: match {args.match_id} not found in "
                 f"competition {args.competition}/{args.season}")

    events = fetch_json(f"events/{args.match_id}.json",
                        f"{args.match_id}_events.json")
    frames = fetch_json(f"three-sixty/{args.match_id}.json",
                        f"{args.match_id}_360.json")
    if not frames:
        sys.exit(f"error: no 360 frames for match {args.match_id}")

    home_id = match["home_team"]["home_team_id"]
    away_id = match["away_team"]["away_team_id"]
    home_name = match["home_team"]["home_team_name"]
    away_name = match["away_team"]["away_team_name"]
    print(f"match {args.match_id}: {home_name} (home) vs {away_name} (away)")

    ev_by_id = {e["id"]: e for e in events}
    offsets, periods_meta = build_period_offsets(events)
    attacks_right = attacks_right_map(home_id, away_id)

    particles_hq = build_particles(frames, ev_by_id, offsets,
                                   home_id, away_id, attacks_right)
    frames_lq = downsample_frames(frames, LQ_FRAME_RATIO)
    particles_lq = build_particles(frames_lq, ev_by_id, offsets,
                                   home_id, away_id, attacks_right)
    ball = build_ball(events, offsets, attacks_right)
    goals = build_goals(events, offsets, home_id)
    duration = periods_meta[-1]["t1"]
    profile = build_profile(particles_hq, events, offsets, attacks_right,
                            home_id, duration)

    meta = {
        "match_id": args.match_id,
        "teams": [
            {"id": 0, "name": home_name,
             "color": TEAM_COLORS.get(home_name, DEFAULT_HOME_COLOR)},
            {"id": 1, "name": away_name,
             "color": TEAM_COLORS.get(away_name, DEFAULT_AWAY_COLOR)},
        ],
        "score": build_score_string(goals),
        "stage": match["competition_stage"]["name"],
        "date": match["match_date"],
        "duration": duration,
        "periods": periods_meta,
        "goals": goals,
        "profile": profile,
        "particle_count": {"hq": len(particles_hq), "lq": len(particles_lq)},
    }

    out_root = args.out.resolve()
    out_dir = out_root / str(args.match_id)
    out_dir.mkdir(parents=True, exist_ok=True)
    write_binary(out_dir / "particles.bin", particles_hq)
    write_binary(out_dir / "particles_lq.bin", particles_lq)
    write_binary(out_dir / "ball.bin", ball)
    meta_path = out_dir / "meta.json"
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2),
                         encoding="utf-8")
    print(f"wrote {meta_path}")
    print(f"score: {meta['score']}, duration: {meta['duration']:.0f}s, "
          f"goals: {len(goals)}")
    update_index(out_root)


if __name__ == "__main__":
    main()
