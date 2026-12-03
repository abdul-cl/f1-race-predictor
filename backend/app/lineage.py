"""Team identities across rebrands, and fallback team colours.

Constructor ids change when a team is renamed (Toro Rosso -> AlphaTauri -> RB).
Form should carry over a rename, so features are computed per *lineage*.
"""

from __future__ import annotations

LINEAGE = {
    "renault": "enstone", "lotus_f1": "enstone", "alpine": "enstone",
    "force_india": "silverstone", "racing_point": "silverstone", "aston_martin": "silverstone",
    "toro_rosso": "faenza", "alphatauri": "faenza", "rb": "faenza",
    "sauber": "hinwil", "alfa": "hinwil", "audi": "hinwil",
    "virgin": "marussia", "marussia": "marussia", "manor": "marussia",
    "lotus_racing": "caterham", "caterham": "caterham",
}


def lineage_of(constructor_id: str) -> str:
    return LINEAGE.get(constructor_id, constructor_id)


# Used when OpenF1 has no colour for a team (seasons before 2023).
FALLBACK_COLOURS = {
    "red_bull": "3671C6", "mercedes": "27F4D2", "ferrari": "E8002D", "mclaren": "FF8000",
    "williams": "1868DB", "haas": "B6BABD", "alpine": "0093CC", "renault": "FFF500",
    "lotus_f1": "B8A000", "aston_martin": "229971", "racing_point": "F596C8", "force_india": "F596C8",
    "rb": "6692FF", "alphatauri": "5E8FAA", "toro_rosso": "469BFF", "sauber": "52E252",
    "alfa": "C92D4B", "audi": "F50537", "cadillac": "AAAAAD", "caterham": "005030",
    "lotus_racing": "005030", "marussia": "6E0000", "manor": "6E0000", "virgin": "C80000",
    "hrt": "B2945E",
}


def fallback_colour(constructor_id: str) -> str:
    return FALLBACK_COLOURS.get(constructor_id, "8A8F98")
