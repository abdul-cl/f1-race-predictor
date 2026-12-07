"""Paths, data ranges and settings. Every setting can be overridden with an env var."""

from __future__ import annotations

import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent

DATA_DIR = Path(os.environ.get("GRIDCAST_DATA_DIR", BACKEND_DIR / "data"))
SNAPSHOT_DIR = DATA_DIR / "snapshot"   # normalized CSV tables, committed to git
CACHE_DIR = DATA_DIR / "cache"         # raw API responses, git-ignored
MODELS_DIR = Path(os.environ.get("GRIDCAST_MODELS_DIR", BACKEND_DIR / "models"))

# History used for features and training. 2010 is the start of today's 25-18-15 points system.
FIRST_SEASON = int(os.environ.get("GRIDCAST_FIRST_SEASON", "2010"))
# First season we report out-of-sample (walk-forward) results for.
FIRST_EVAL_SEASON = int(os.environ.get("GRIDCAST_FIRST_EVAL_SEASON", "2014"))
# OpenF1 has session-level data (practice laps, team colours) from 2023 on.
OPENF1_FIRST_SEASON = 2023

JOLPICA_BASE = "https://api.jolpi.ca/ergast/f1"
OPENF1_BASE = "https://api.openf1.org/v1"
# Jolpica asks clients for an app name + version; keep it generic.
USER_AGENT = "f1-predictor-client/2.0"

# Serverless hosting (Vercel sets VERCEL=1): the filesystem is read-only and nothing runs between
# requests, so the API only serves. New data and predictions arrive by redeploy, committed by the
# GitHub Action in .github/workflows/refresh.yml.
SERVERLESS = bool(os.environ.get("VERCEL")) or os.environ.get("GRIDCAST_SERVERLESS") == "1"
READ_ONLY = SERVERLESS or os.environ.get("GRIDCAST_READ_ONLY") == "1"

# Background refresh of the current season (minutes, 0 = off). Off when serverless.
REFRESH_INTERVAL_MIN = int(os.environ.get("GRIDCAST_REFRESH_MIN", "0" if SERVERLESS else "60"))
# Fetch OpenF1 practice laps during refreshes (slow: the free tier allows 30 requests a minute).
OPENF1_ENABLED = os.environ.get("GRIDCAST_OPENF1", "1") != "0"

ALLOWED_ORIGINS = [
    o.strip()
    for o in os.environ.get(
        "GRIDCAST_ALLOWED_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173",
    ).split(",")
    if o.strip()
]

# Monte Carlo sizes
RACE_SAMPLES = int(os.environ.get("GRIDCAST_RACE_SAMPLES", "20000"))
SIM_MAX = 20000

# Seasons that started a new set of technical regulations: carry-over form is weaker.
NEW_REGULATION_SEASONS = {2014, 2017, 2022, 2026}

# The next season's opening race as announced, for the homepage countdown in the months before its
# calendar reaches the data (Jolpica publishes it later). The refresh already fetches next season's
# calendar as soon as it exists, and then that takes over. Bahrain opens 2027 (formula1.com, 2027
# calendar: 12-14 March); the start time is Bahrain's usual evening race until the data confirms it.
ANNOUNCED_OPENERS: dict[int, dict] = {
    2027: {"race_name": "Bahrain Grand Prix", "circuit_id": "bahrain", "date": "2027-03-14",
           "race_start": "2027-03-14T15:00:00Z"},
}
