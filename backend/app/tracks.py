"""Circuit outlines for the website's mini race, traced from real car positions.

For every circuit raced since 2023, OpenF1's location data for one clean race lap (the fastest
lap, so no pit stops) gives a few hundred (x, y) points around the track. They are rotated so
the circuit sits landscape, resampled at even spacing, lightly smoothed and scaled to fit a
1000-unit-wide box. The first point is the start/finish line and the order is the direction
of travel.

    python -m app.cli tracks     -> frontend/src/data/tracks.json
"""

from __future__ import annotations

import json
import logging
from pathlib import Path

import numpy as np

from . import config
from .sources import openf1
from .sources.http import openf1_client
from .store import DataStore

log = logging.getLogger(__name__)

OUT = config.BACKEND_DIR.parent / "frontend" / "src" / "data" / "tracks.json"
# the API keeps its own copy, for the link previews it draws (it's deployed without the frontend)
API_COPY = config.BACKEND_DIR / "app" / "assets" / "tracks.json"
N_POINTS = 300
WIDTH = 1000.0
PAD = 40.0


def _lap_points(session_key: int) -> np.ndarray | None:
    laps = [l for l in openf1.laps(session_key) if l.get("lap_duration") and not l.get("is_pit_out_lap")
            and (l.get("lap_number") or 0) > 1 and l.get("date_start")]
    laps.sort(key=lambda l: l["lap_duration"])
    for lap in laps[:4]:  # fastest laps first; fall back if the position data has gaps
        start = openf1.parse_time(lap["date_start"])
        if start is None:
            continue
        end = start.timestamp() + float(lap["lap_duration"])
        from datetime import datetime, timezone
        end_iso = datetime.fromtimestamp(end, tz=timezone.utc).isoformat().replace("+00:00", "")
        start_iso = start.isoformat().replace("+00:00", "")
        rows = openf1_client.get("location", {"session_key": session_key, "driver_number": lap["driver_number"],
                                              "date>": start_iso, "date<": end_iso}) or []
        pts = np.array([(r["x"], r["y"]) for r in sorted(rows, key=lambda r: r["date"])
                        if r.get("x") is not None and r.get("y") is not None], dtype=float)
        if len(pts) < 120:
            continue
        span = np.ptp(pts, axis=0).max()
        if span <= 0 or np.linalg.norm(pts[0] - pts[-1]) > 0.08 * span:  # the lap must close
            continue
        return pts
    return None


def _normalize(pts: np.ndarray) -> dict:
    pts = pts.copy()
    pts[:, 1] *= -1  # screen y points down; flipping keeps the real direction of travel
    # drop repeated samples (car stationary)
    keep = np.r_[True, np.linalg.norm(np.diff(pts, axis=0), axis=1) > 1e-6]
    pts = pts[keep]
    # rotate so the longest axis is horizontal (no mirroring)
    centred = pts - pts.mean(0)
    _, vecs = np.linalg.eigh(np.cov(centred.T))
    major = vecs[:, -1]
    angle = np.arctan2(major[1], major[0])
    c, s = np.cos(-angle), np.sin(-angle)
    rot = centred @ np.array([[c, -s], [s, c]]).T
    # resample at even spacing around the closed loop
    loop = np.vstack([rot, rot[:1]])
    seg = np.linalg.norm(np.diff(loop, axis=0), axis=1)
    dist = np.r_[0, np.cumsum(seg)]
    targets = np.linspace(0, dist[-1], N_POINTS, endpoint=False)
    xs = np.interp(targets, dist, loop[:, 0])
    ys = np.interp(targets, dist, loop[:, 1])
    res = np.stack([xs, ys], axis=1)
    # light circular smoothing removes position-sensor jitter
    k = np.array([1, 2, 3, 2, 1], dtype=float)
    k /= k.sum()
    res = np.stack([np.convolve(np.r_[res[-2:, i], res[:, i], res[:2, i]], k, mode="valid") for i in range(2)], axis=1)
    # scale into the box
    lo, hi = res.min(0), res.max(0)
    scale = (WIDTH - 2 * PAD) / (hi[0] - lo[0])
    res = (res - lo) * scale + PAD
    height = float((hi[1] - lo[1]) * scale + 2 * PAD)
    return {"width": WIDTH, "height": round(height, 1), "points": [[round(float(x), 1), round(float(y), 1)] for x, y in res]}


def build_tracks(out: Path = OUT) -> dict:
    store = DataStore()
    store.load()
    tracks: dict[str, dict] = {}
    for season in range(store.latest_completed()["season"], config.OPENF1_FIRST_SEASON - 1, -1):
        races = store.season_races(season)
        sessions = openf1.sessions(season)
        rounds = store._match_meetings(sessions, races)
        for s in sessions:
            if s.get("session_name") != "Race" or s.get("meeting_key") not in rounds:
                continue
            race = store.race(season, rounds[s["meeting_key"]])
            if not race or race["circuit_id"] in tracks:
                continue
            pts = _lap_points(s["session_key"])
            if pts is None:
                log.warning("no clean lap for %s %s", season, race["circuit_id"])
                continue
            tracks[race["circuit_id"]] = {
                "name": race["circuit_name"], "race_name": race["race_name"], "locality": race["locality"],
                "country": race["country"], "season": season, **_normalize(pts),
            }
            log.info("track %s (%s %s): %d points", race["circuit_id"], season, race["race_name"], len(pts))
    for path in (out, API_COPY):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(tracks, separators=(",", ":")))
    return tracks
