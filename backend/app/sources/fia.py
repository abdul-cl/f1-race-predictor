"""FIA "Car Presentation Submissions": each team's declared car upgrades, published for every race
weekend (2024 onwards) before the cars run. One PDF per event, one table per team: the updated
component and the primary reason for the update (performance, circuit-specific or reliability).

Public documents on fia.com. PDFs are cached in data/cache/fia/, parsed rows go in the snapshot.
"""

from __future__ import annotations

import logging
import re
import time
import unicodedata
from pathlib import Path
from urllib.parse import quote

import httpx

from .. import config

log = logging.getLogger(__name__)

CACHE = config.CACHE_DIR / "fia"
FIRST_SEASON = 2023
_last_request = 0.0

# names the FIA uses where the race calendar says something else
ALIASES = {
    "São Paulo Grand Prix": ["Sao Paulo Grand Prix", "São Paulo Grand Prix", "Brazilian Grand Prix"],
    "Brazilian Grand Prix": ["Sao Paulo Grand Prix", "Brazilian Grand Prix", "São Paulo Grand Prix"],
    "Barcelona Grand Prix": ["Barcelona Catalunya Grand Prix", "Barcelona-Catalunya Grand Prix", "Barcelona Grand Prix",
                             "Spanish Grand Prix"],
    "Spanish Grand Prix": ["Spanish Grand Prix", "Madrid Grand Prix"],
    "Bahrain Grand Prix in Malaysia": ["Bahrain Grand Prix", "Malaysian Grand Prix"],
}

# team names as printed by the FIA -> team lineage (see lineage.py), checked in this order
TEAMS = [
    ("racing bulls", "faenza"), ("visa cash app", "faenza"), ("vcarb", "faenza"), ("alphatauri", "faenza"),
    ("red bull", "red_bull"), ("mclaren", "mclaren"), ("ferrari", "ferrari"), ("mercedes", "mercedes"),
    ("aston", "silverstone"), ("alpine", "enstone"), ("haas", "haas"), ("sauber", "hinwil"),
    ("kick", "hinwil"), ("stake", "hinwil"), ("audi", "hinwil"), ("williams", "williams"), ("cadillac", "cadillac"),
]


def _ascii(s: str) -> str:
    return unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()


def candidate_urls(season: int, race_name: str) -> list[str]:
    urls = []
    for name in dict.fromkeys(ALIASES.get(race_name, []) + [race_name]):
        for n in dict.fromkeys([name, _ascii(name)]):
            slug = n.lower().replace(" ", "_")
            urls.append(f"https://www.fia.com/system/files/decision-document/{season}_{slug}_-_car_presentation_submissions.pdf")
            urls.append(f"https://www.fia.com/sites/default/files/decision-document/{season} {n} - Car Presentation Submissions.pdf")
    return urls


class RateLimited(RuntimeError):
    """fia.com asked us to slow down (HTTP 429): stop for now and try again later."""


SITE = "https://www.fia.com"
SEASON_PAGES = {2023: "season-2023-2042", 2024: "season-2024-2043", 2025: "season-2025-2071", 2026: "season-2026-2072"}
GAP_S = 3.0  # seconds between requests: fia.com rate-limits anything faster


def _get(client: httpx.Client, url: str) -> httpx.Response:
    global _last_request
    time.sleep(max(0.0, GAP_S - (time.monotonic() - _last_request)))
    _last_request = time.monotonic()
    resp = client.get(url)
    if resp.status_code == 429:
        raise RateLimited(url)
    return resp


def listed_urls(client: httpx.Client, season: int, event: str) -> list[str]:
    """The event's car presentation PDF links, as listed on the FIA's documents page."""
    page = SEASON_PAGES.get(season)
    if not page:
        return []
    url = f"{SITE}/documents/championships/fia-formula-one-world-championship-14/season/{page}/event/{quote(event)}"
    resp = _get(client, url)
    if resp.status_code != 200:
        return []
    hrefs = re.findall(r'href="([^"]+\.pdf)"', resp.text)
    return [h if h.startswith("http") else SITE + h for h in hrefs if re.search(r"car[_ %-]*presentation", h, re.I)]


def fetch(season: int, rnd: int, race_name: str, refetch_missing: bool = False) -> Path | None:
    """The event's PDF (downloaded once, then cached), or None if the FIA has none for it.
    Raises RateLimited when fia.com says to slow down; nothing is marked missing then."""
    path = CACHE / f"{season}_{rnd:02d}.pdf"
    missing = CACHE / f"{season}_{rnd:02d}.missing"
    if path.exists():
        return path
    if missing.exists() and not refetch_missing:
        return None
    CACHE.mkdir(parents=True, exist_ok=True)
    tried: set[str] = set()
    with httpx.Client(timeout=60, headers={"User-Agent": config.USER_AGENT}, follow_redirects=True) as client:

        def first_pdf(urls: list[str]) -> bool:
            for url in urls:
                if url in tried:
                    continue
                tried.add(url)
                try:
                    resp = _get(client, url)
                except httpx.HTTPError as exc:
                    log.warning("FIA %s: %s", url, exc)
                    continue
                if resp.status_code == 200 and resp.content[:4] == b"%PDF":
                    path.write_bytes(resp.content)
                    missing.unlink(missing_ok=True)
                    return True
            return False

        if first_pdf(candidate_urls(season, race_name)):  # the usual file name first
            return path
        for name in dict.fromkeys(ALIASES.get(race_name, []) + [race_name]):  # then the FIA's own listing
            if first_pdf(listed_urls(client, season, name)):
                return path
    missing.write_text(race_name)
    return None


REASONS = {
    "performance": re.compile(r"Performance\s*[-–]\s*[A-Z]"),
    "circuit": re.compile(r"Circuit[ -]specific", re.I),
    "reliability": re.compile(r"\bReliability\b"),
}
ROW = re.compile(r"(?:^|\s)(\d{1,2})\s+[A-Z][a-z]+(?:[ -][A-Za-z/&]+){0,4}", re.M)


def team_lineage(name: str) -> str | None:
    low = name.lower()
    return next((lin for key, lin in TEAMS if key in low), None)


def parse(path: Path) -> list[dict]:
    """Per team: how many parts were declared, and how many for performance, the circuit, reliability.

    Each team starts on a new page that opens with its name (2025 on: under a "Car Presentation"
    heading); a page that doesn't open with a team name continues the previous team's table."""
    from pypdf import PdfReader  # only needed when building the snapshot

    teams: dict[str, dict] = {}
    current = None
    for page in PdfReader(str(path)).pages[1:]:  # page 0 is the FIA cover sheet
        lines = [ln.strip().strip("*").strip() for ln in (page.extract_text() or "").splitlines()]
        lines = [ln for ln in lines if ln]
        if lines and re.match(r"Car Presentation\s*[–-]", lines[0], re.I):
            lines = lines[1:]
        if not lines:
            continue
        lin = team_lineage(lines[0]) if len(lines[0]) <= 60 and not lines[0][0].isdigit() else None
        if lin is not None:
            current = teams.setdefault(lin, {"team": lines[0], "lineage": lin, "parts": 0, "performance": 0,
                                             "circuit": 0, "reliability": 0})
            lines = lines[1:]
        if current is None:
            continue
        body = "\n".join(lines)
        if re.search(r"No updates? (?:were )?submitted", body, re.I):
            continue
        rows = [int(m.group(1)) for m in ROW.finditer(body) if 1 <= int(m.group(1)) <= 30]
        current["parts"] = max(current["parts"], max(rows, default=0))
        for key, rx in REASONS.items():
            current[key] += len(rx.findall(body))
    for t in teams.values():  # a part with no readable row number still counts once
        t["parts"] = max(t["parts"], t["performance"] + t["circuit"] + t["reliability"])
    return list(teams.values())


def upgrade_rows(races, refetch_missing: bool = False, progress=None, cached_only: bool = False) -> list[dict]:
    """Rows for the snapshot's upgrades table, one per team per event with a document."""
    out = []
    for r in races.itertuples():
        if int(r.season) < FIRST_SEASON:
            continue
        cached = CACHE / f"{int(r.season)}_{int(r.round):02d}.pdf"
        if cached_only:
            path = cached if cached.exists() else None
        else:
            path = fetch(int(r.season), int(r.round), r.race_name, refetch_missing=refetch_missing)
        if path is None:
            continue
        teams = parse(path)
        if progress:
            progress(f"FIA upgrades: {r.season} round {r.round}, {len(teams)} teams")
        out += [{"season": int(r.season), "round": int(r.round), **t} for t in teams]
    return out
