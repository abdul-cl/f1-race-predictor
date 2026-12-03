"""OpenF1 API: session-level data from 2023 on (practice laps, drivers, team colours).

Docs: https://openf1.org/  (free tier: historical data, 3 req/s, 30 req/min)
"""

from __future__ import annotations

import statistics
from datetime import datetime

from .http import openf1_client

PRACTICE_NAMES = {"Practice 1": "fp1", "Practice 2": "fp2", "Practice 3": "fp3"}


def parse_time(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def meetings(year: int, max_age: float | None = None) -> list[dict]:
    return openf1_client.get("meetings", {"year": year}, max_age=max_age) or []


def sessions(year: int, max_age: float | None = None) -> list[dict]:
    return openf1_client.get("sessions", {"year": year}, max_age=max_age) or []


def drivers(session_key: int, max_age: float | None = None) -> list[dict]:
    return openf1_client.get("drivers", {"session_key": session_key}, max_age=max_age) or []


def laps(session_key: int, max_age: float | None = None) -> list[dict]:
    return openf1_client.get("laps", {"session_key": session_key}, max_age=max_age) or []


def practice_pace(lap_rows: list[dict]) -> dict[int, dict]:
    """Per driver number: best lap and a long-run (race-sim) pace estimate, in seconds.

    Long run = median lap of the best stint with 5+ consecutive representative laps
    (pit out-laps and laps slower than 107% of the driver's best are dropped).
    """
    by_driver: dict[int, list[dict]] = {}
    for lap in lap_rows:
        if lap.get("driver_number") is None:
            continue
        by_driver.setdefault(int(lap["driver_number"]), []).append(lap)

    out: dict[int, dict] = {}
    for number, rows in by_driver.items():
        rows.sort(key=lambda r: r.get("lap_number") or 0)
        timed = [r for r in rows if r.get("lap_duration") and not r.get("is_pit_out_lap")]
        if not timed:
            continue
        best = min(float(r["lap_duration"]) for r in timed)
        cutoff = best * 1.07
        stints: list[list[float]] = []
        current: list[float] = []
        for r in rows:
            dur = r.get("lap_duration")
            if r.get("is_pit_out_lap") or not dur or float(dur) > cutoff:
                if len(current) >= 5:
                    stints.append(current)
                current = []
                continue
            current.append(float(dur))
        if len(current) >= 5:
            stints.append(current)
        long_run = min((statistics.median(s) for s in stints), default=None)
        out[number] = {"best_s": best, "long_run_s": long_run, "laps": len(timed)}
    return out
