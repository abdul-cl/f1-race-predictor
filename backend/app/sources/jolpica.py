"""Jolpica F1 API (the Ergast successor): schedules, race / qualifying / sprint results.

Docs: https://github.com/jolpica/jolpica-f1/tree/main/docs
"""

from __future__ import annotations

from typing import Any

from .http import jolpica_client

PAGE = 100  # Jolpica's maximum page size

SESSION_KEYS = {
    "FirstPractice": "fp1",
    "SecondPractice": "fp2",
    "ThirdPractice": "fp3",
    "Qualifying": "quali",
    "Sprint": "sprint",
    "SprintQualifying": "sprint_quali",
    "SprintShootout": "sprint_quali",
}


def _iso(block: dict | None, fallback_time: str = "12:00:00Z") -> str | None:
    if not block or not block.get("date"):
        return None
    t = block.get("time") or fallback_time
    return f"{block['date']}T{t if t.endswith('Z') else t + 'Z'}"


def _paged(path: str, list_key: str, max_age: float | None) -> list[dict]:
    """Fetch every page of a season endpoint and merge the races split across pages."""
    races: dict[int, dict] = {}
    offset = 0
    while True:
        data = jolpica_client.get(path, {"limit": PAGE, "offset": offset}, max_age=max_age)
        if not data:
            break
        mr = data["MRData"]
        for race in mr["RaceTable"]["Races"]:
            rnd = int(race["round"])
            if rnd not in races:
                races[rnd] = {k: v for k, v in race.items() if k != list_key}
                races[rnd][list_key] = []
            races[rnd][list_key].extend(race.get(list_key, []))
        total = int(mr["total"])
        offset += PAGE
        if offset >= total:
            break
    return [races[k] for k in sorted(races)]


def _num(value: Any) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _lap_ms(text: str | None) -> float | None:
    """'1:18.518' -> 78518.0 ms. Empty or malformed -> None."""
    if not text:
        return None
    try:
        if ":" in text:
            m, s = text.split(":")
            return (int(m) * 60 + float(s)) * 1000
        return float(text) * 1000
    except ValueError:
        return None


def schedule(season: int, max_age: float | None = None) -> list[dict]:
    data = jolpica_client.get(f"{season}.json", {"limit": PAGE}, max_age=max_age)
    if not data:
        return []
    rows = []
    for race in data["MRData"]["RaceTable"]["Races"]:
        circuit = race["Circuit"]
        loc = circuit.get("Location", {})
        row = {
            "season": season,
            "round": int(race["round"]),
            "race_name": race["raceName"],
            "circuit_id": circuit["circuitId"],
            "circuit_name": circuit["circuitName"],
            "locality": loc.get("locality"),
            "country": loc.get("country"),
            "lat": _num(loc.get("lat")),
            "lng": _num(loc.get("long")),
            "date": race["date"],
            "race_start": _iso(race, "13:00:00Z"),
            "fp1": None, "fp2": None, "fp3": None, "quali": None, "sprint": None, "sprint_quali": None,
        }
        for key, col in SESSION_KEYS.items():
            if key in race:
                row[col] = _iso(race[key])
        row["has_sprint"] = row["sprint"] is not None
        rows.append(row)
    return rows


def _driver(d: dict) -> dict:
    return {
        "driver_id": d["driverId"],
        "code": d.get("code"),
        "permanent_number": d.get("permanentNumber"),
        "given_name": d.get("givenName"),
        "family_name": d.get("familyName"),
        "dob": d.get("dateOfBirth"),
        "nationality": d.get("nationality"),
    }


def _constructor(c: dict) -> dict:
    return {"constructor_id": c["constructorId"], "constructor_name": c["name"], "constructor_nationality": c.get("nationality")}


def results(season: int, max_age: float | None = None) -> tuple[list[dict], list[dict], list[dict]]:
    """Race results rows, plus the drivers and constructors seen in them."""
    rows, drivers, constructors = [], [], []
    for race in _paged(f"{season}/results.json", "Results", max_age):
        rnd = int(race["round"])
        for r in race["Results"]:
            pos_text = r.get("positionText", "")
            fl = r.get("FastestLap") or {}
            rows.append({
                "season": season,
                "round": rnd,
                "driver_id": r["Driver"]["driverId"],
                "constructor_id": r["Constructor"]["constructorId"],
                "number": int(r["number"]) if str(r.get("number", "")).isdigit() else None,
                "grid": int(r["grid"]) if str(r.get("grid", "")).lstrip("-").isdigit() else None,
                "position_order": int(r["position"]),
                "position_text": pos_text,
                "classified": pos_text.isdigit(),
                "points": float(r.get("points") or 0),
                "laps": int(r["laps"]) if str(r.get("laps", "")).isdigit() else 0,
                "status": r.get("status", ""),
                "time_ms": _num((r.get("Time") or {}).get("millis")),
                "fastest_lap_rank": int(fl["rank"]) if str(fl.get("rank", "")).isdigit() else None,
                "fastest_lap_ms": _lap_ms((fl.get("Time") or {}).get("time")),
            })
            drivers.append(_driver(r["Driver"]))
            constructors.append(_constructor(r["Constructor"]))
    return rows, drivers, constructors


def qualifying(season: int, max_age: float | None = None) -> list[dict]:
    rows = []
    for race in _paged(f"{season}/qualifying.json", "QualifyingResults", max_age):
        rnd = int(race["round"])
        for q in race["QualifyingResults"]:
            rows.append({
                "season": season,
                "round": rnd,
                "driver_id": q["Driver"]["driverId"],
                "constructor_id": q["Constructor"]["constructorId"],
                "number": int(q["number"]) if str(q.get("number", "")).isdigit() else None,
                "position": int(q["position"]) if str(q.get("position", "")).isdigit() else None,
                "q1_ms": _lap_ms(q.get("Q1")),
                "q2_ms": _lap_ms(q.get("Q2")),
                "q3_ms": _lap_ms(q.get("Q3")),
            })
    return rows


def sprints(season: int, max_age: float | None = None) -> list[dict]:
    if season < 2021:
        return []
    rows = []
    for race in _paged(f"{season}/sprint.json", "SprintResults", max_age):
        rnd = int(race["round"])
        for r in race["SprintResults"]:
            pos_text = r.get("positionText", "")
            rows.append({
                "season": season,
                "round": rnd,
                "driver_id": r["Driver"]["driverId"],
                "constructor_id": r["Constructor"]["constructorId"],
                "grid": int(r["grid"]) if str(r.get("grid", "")).lstrip("-").isdigit() else None,
                "position_order": int(r["position"]),
                "position_text": pos_text,
                "classified": pos_text.isdigit(),
                "points": float(r.get("points") or 0),
                "status": r.get("status", ""),
            })
    return rows
