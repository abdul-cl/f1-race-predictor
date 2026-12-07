"""DataStore: pulls F1 data from Jolpica + OpenF1 into tidy pandas tables.

The tables are saved as CSV in data/snapshot/ (committed to git), so the app
starts instantly and works offline. `refresh()` only re-downloads what can
have changed: the current season and practice sessions not seen yet.
"""

from __future__ import annotations

import json
import logging
import threading
from datetime import datetime, timedelta, timezone

import pandas as pd

from . import config
from .sources import jolpica, openf1

log = logging.getLogger(__name__)

TABLES = ["races", "results", "qualifying", "sprints", "drivers", "constructors", "fp_pace", "openf1_drivers",
          "upgrades"]


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def parse_ts(value) -> datetime | None:
    if value is None or (isinstance(value, float) and pd.isna(value)) or value == "":
        return None
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None


class DataStore:
    def __init__(self, snapshot_dir=None):
        self.snapshot_dir = snapshot_dir or config.SNAPSHOT_DIR
        self.lock = threading.RLock()
        self.version = 0  # bumped on every change, so caches can tell
        self.meta: dict = {}
        self.races = pd.DataFrame()
        self.results = pd.DataFrame()
        self.qualifying = pd.DataFrame()
        self.sprints = pd.DataFrame()
        self.drivers = pd.DataFrame()
        self.constructors = pd.DataFrame()
        self.fp_pace = pd.DataFrame()
        self.openf1_drivers = pd.DataFrame()
        self.upgrades = pd.DataFrame()  # FIA car presentation submissions: parts declared per team per event

    # ------------------------------------------------------------------ io
    def load(self) -> bool:
        path = self.snapshot_dir
        if not (path / "races.csv").exists():
            return False
        with self.lock:
            for name in TABLES:
                f = path / f"{name}.csv"
                try:
                    df = pd.read_csv(f) if f.exists() else pd.DataFrame()
                except pd.errors.EmptyDataError:
                    df = pd.DataFrame()
                setattr(self, name, df)
            meta_file = path / "meta.json"
            self.meta = json.loads(meta_file.read_text()) if meta_file.exists() else {}
            self._normalize()
            self.version += 1
        return True

    def save(self) -> None:
        path = self.snapshot_dir
        path.mkdir(parents=True, exist_ok=True)
        with self.lock:
            for name in TABLES:
                df: pd.DataFrame = getattr(self, name)
                df.to_csv(path / f"{name}.csv", index=False)
            (path / "meta.json").write_text(json.dumps(self.meta, indent=2))

    def _normalize(self) -> None:
        if not self.races.empty:
            self.races["has_sprint"] = self.races["has_sprint"].astype(bool)
            self.races = self.races.sort_values(["season", "round"]).reset_index(drop=True)
        for name in ("results", "sprints"):
            df = getattr(self, name)
            if not df.empty:
                df["classified"] = df["classified"].astype(bool)

    # ------------------------------------------------------------- refresh
    def refresh(self, full: bool = False, openf1_enabled: bool | None = None, progress=None) -> dict:
        """Download what's missing or may have changed. Returns a small report."""
        say = progress or (lambda msg: log.info(msg))
        now = utcnow()
        this_year = now.year
        have = set(self.races["season"].unique()) if not self.races.empty else set()
        new_tables: dict[str, list[pd.DataFrame]] = {k: [] for k in ("races", "results", "qualifying", "sprints")}
        drivers_rows, constructors_rows = [], []
        refetched = []

        for season in range(config.FIRST_SEASON, this_year + 2):
            is_future = season > this_year
            is_live = season >= this_year - (1 if now.month <= 2 else 0) and not is_future
            if season in have and not (full or is_live or is_future):
                continue
            max_age = 600 if (is_live or is_future) else None  # live data: at most 10 minutes old
            sched = jolpica.schedule(season, max_age=max_age)
            if not sched:
                continue
            say(f"Jolpica: season {season}")
            new_tables["races"].append(pd.DataFrame(sched))
            if not is_future:
                res, drv, con = jolpica.results(season, max_age=max_age)
                new_tables["results"].append(pd.DataFrame(res))
                drivers_rows += drv
                constructors_rows += con
                new_tables["qualifying"].append(pd.DataFrame(jolpica.qualifying(season, max_age=max_age)))
                new_tables["sprints"].append(pd.DataFrame(jolpica.sprints(season, max_age=max_age)))
            refetched.append(season)

        with self.lock:
            for name, frames in new_tables.items():
                frames = [f for f in frames if not f.empty]
                if not frames:
                    continue
                fresh = pd.concat(frames, ignore_index=True)
                old: pd.DataFrame = getattr(self, name)
                if not old.empty:
                    old = old[~old["season"].isin(fresh["season"].unique())]
                    fresh = pd.concat([old, fresh], ignore_index=True)
                setattr(self, name, fresh.sort_values(["season", "round"]).reset_index(drop=True))
            if drivers_rows:
                d = pd.DataFrame(drivers_rows)
                self.drivers = (pd.concat([self.drivers, d]) if not self.drivers.empty else d).drop_duplicates(
                    "driver_id", keep="last").reset_index(drop=True)
            if constructors_rows:
                c = pd.DataFrame(constructors_rows)
                self.constructors = (pd.concat([self.constructors, c]) if not self.constructors.empty else c).drop_duplicates(
                    "constructor_id", keep="last").reset_index(drop=True)
            self._normalize()

        use_openf1 = config.OPENF1_ENABLED if openf1_enabled is None else openf1_enabled
        openf1_new = 0
        if use_openf1:
            try:
                openf1_new = self._refresh_openf1(now, say)
            except Exception as exc:  # OpenF1 is optional: never fail a refresh because of it
                log.warning("OpenF1 refresh failed: %s", exc)

        with self.lock:
            self.meta["last_refresh"] = now.isoformat()
            self.meta["seasons"] = [int(self.races["season"].min()), int(self.races["season"].max())]
            self.meta["latest_result"] = self.latest_completed()
            self.version += 1
        return {"refetched_seasons": refetched, "openf1_sessions_added": openf1_new}

    def _refresh_openf1(self, now: datetime, say) -> int:
        """Practice pace + driver info (colours, headshots) for 2023+ weekends."""
        added = 0
        known = set()
        if not self.fp_pace.empty:
            known = set(zip(self.fp_pace["season"], self.fp_pace["round"], self.fp_pace["session"]))
        known_drivers = set()
        if not self.openf1_drivers.empty:
            known_drivers = set(zip(self.openf1_drivers["season"], self.openf1_drivers["round"]))
        pace_rows, driver_rows = [], []

        for season in range(config.OPENF1_FIRST_SEASON, now.year + 1):
            races = self.races[self.races["season"] == season]
            if races.empty:
                continue
            finished_season = season < now.year
            sess = openf1.sessions(season, max_age=None if finished_season else 1800)
            round_by_meeting = self._match_meetings(sess, races)
            for s in sess:
                rnd = round_by_meeting.get(s.get("meeting_key"))
                if rnd is None:
                    continue
                end = openf1.parse_time(s.get("date_end"))
                if not end or end > now - timedelta(minutes=30):
                    continue  # not finished yet
                name = s.get("session_name")
                number_map = self._number_map(season, rnd)
                if name in openf1.PRACTICE_NAMES:
                    key = (season, rnd, openf1.PRACTICE_NAMES[name])
                    if key in known:
                        continue
                    say(f"OpenF1: {season} round {rnd} {name}")
                    pace = openf1.practice_pace(openf1.laps(s["session_key"]))
                    for number, p in pace.items():
                        pace_rows.append({
                            "season": season, "round": rnd, "session": key[2],
                            "session_start": s.get("date_start"),
                            "driver_id": number_map.get(number), "number": number,
                            "best_s": p["best_s"], "long_run_s": p["long_run_s"], "laps": p["laps"],
                        })
                    if not pace:  # remember empty sessions too (e.g. cancelled / wet)
                        pace_rows.append({"season": season, "round": rnd, "session": key[2],
                                          "session_start": s.get("date_start"), "driver_id": None,
                                          "number": None, "best_s": None, "long_run_s": None, "laps": 0})
                    known.add(key)
                    added += 1
                elif name in ("Race", "Qualifying") and (season, rnd) not in known_drivers:
                    say(f"OpenF1: {season} round {rnd} drivers")
                    for d in openf1.drivers(s["session_key"]):
                        num = d.get("driver_number")
                        driver_rows.append({
                            "season": season, "round": rnd,
                            "driver_id": number_map.get(int(num)) if num is not None else None,
                            "number": num, "acronym": d.get("name_acronym"),
                            "full_name": d.get("full_name"), "team_name": d.get("team_name"),
                            "team_colour": d.get("team_colour"), "headshot_url": d.get("headshot_url"),
                        })
                    known_drivers.add((season, rnd))

        with self.lock:
            if pace_rows:
                df = pd.DataFrame(pace_rows)
                self.fp_pace = pd.concat([self.fp_pace, df], ignore_index=True) if not self.fp_pace.empty else df
            if driver_rows:
                df = pd.DataFrame(driver_rows)
                self.openf1_drivers = (pd.concat([self.openf1_drivers, df], ignore_index=True)
                                       if not self.openf1_drivers.empty else df)
        return added

    def _match_meetings(self, sessions: list[dict], races: pd.DataFrame) -> dict:
        """OpenF1 meeting_key -> championship round, matched on the race date."""
        race_dates = {str(r.date): int(r.round) for r in races.itertuples()}
        out = {}
        for s in sessions:
            if s.get("session_name") != "Race" or s.get("session_type") not in (None, "Race"):
                continue
            start = openf1.parse_time(s.get("date_start"))
            if not start:
                continue
            for delta in (0, -1, 1):
                day = (start + timedelta(days=delta)).date().isoformat()
                if day in race_dates:
                    out[s["meeting_key"]] = race_dates[day]
                    break
        return out

    def _number_map(self, season: int, rnd: int) -> dict[int, str]:
        """Car number -> driver_id for a weekend (falls back to the latest numbers that season)."""
        mapping: dict[int, str] = {}
        for df in (self.results, self.qualifying):
            if df.empty:
                continue
            sub = df[(df["season"] == season) & (df["round"] <= rnd)].sort_values("round")
            for r in sub.itertuples():
                if pd.notna(r.number):
                    mapping[int(r.number)] = r.driver_id
        return mapping

    # ----------------------------------------------------------- accessors
    def latest_completed(self) -> dict | None:
        if self.results.empty:
            return None
        last = self.results.sort_values(["season", "round"]).iloc[-1]
        return {"season": int(last["season"]), "round": int(last["round"])}

    def seasons(self) -> list[int]:
        return sorted(int(s) for s in self.results["season"].unique())

    def season_races(self, season: int) -> pd.DataFrame:
        return self.races[self.races["season"] == season].sort_values("round")

    def race(self, season: int, rnd: int) -> dict | None:
        r = self.races[(self.races["season"] == season) & (self.races["round"] == rnd)]
        return None if r.empty else r.iloc[0].to_dict()

    def has_results(self, season: int, rnd: int) -> bool:
        return bool(((self.results["season"] == season) & (self.results["round"] == rnd)).any())

    def next_race(self, now: datetime | None = None) -> dict | None:
        """The first race without results whose start is not long past."""
        now = now or utcnow()
        done = set(zip(self.results["season"], self.results["round"]))
        for r in self.races.sort_values(["season", "round"]).itertuples():
            if (r.season, r.round) in done:
                continue
            start = parse_ts(r.race_start)
            if start and start < now - timedelta(days=3):
                continue  # cancelled or results never published
            return self.race(int(r.season), int(r.round))
        return None

    def current_season(self) -> int:
        nxt = self.next_race()
        if nxt and self.has_any_results(int(nxt["season"])):
            return int(nxt["season"])
        latest = self.latest_completed()
        return latest["season"] if latest else utcnow().year

    def has_any_results(self, season: int) -> bool:
        return bool((self.results["season"] == season).any())

    def driver_info(self) -> dict[str, dict]:
        out = {}
        for r in self.drivers.itertuples():
            out[r.driver_id] = {
                "driver_id": r.driver_id,
                "code": r.code if isinstance(r.code, str) else r.family_name[:3].upper(),
                "name": f"{r.given_name} {r.family_name}",
                "given_name": r.given_name,
                "family_name": r.family_name,
                "nationality": r.nationality,
                "number": int(r.permanent_number) if pd.notna(r.permanent_number) else None,
            }
        return out

    def constructor_names(self) -> dict[str, str]:
        return dict(zip(self.constructors["constructor_id"], self.constructors["constructor_name"]))
