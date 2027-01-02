"""The radio settings that MeshCore's community uses in each region.

Copied on 30 December 2026 from the list that the MeshCore app offers
(https://api.meshcore.nz/api/v1/config), without the ones it calls deprecated. Radios only hear
each other if all four numbers are the same. There is no way to type others: a mistake makes a
radio deaf, and may be against the law.
"""

import json
from dataclasses import dataclass
from math import cos, radians
from pathlib import Path


@dataclass(frozen=True)
class Region:
    title: str
    frequency: float  # MHz
    bandwidth: float  # kHz
    spreading: int
    coding: int


REGIONS = (
    Region("Australia", 915.8, 250.0, 10, 5),
    Region("Australia (Narrow)", 916.575, 62.5, 7, 7),
    Region("Australia (Mid)", 915.075, 125.0, 9, 5),
    Region("Australia: SA, WA", 923.125, 62.5, 8, 8),
    Region("Australia: QLD", 923.125, 62.5, 8, 5),
    Region("Brazil", 923.125, 62.5, 8, 8),
    Region("Canada", 910.525, 62.5, 7, 5),
    Region("Costa Rica", 910.525, 125.0, 11, 5),
    Region("EU/UK (Narrow)", 869.618, 62.5, 8, 8),
    Region("Czech Republic (Narrow)", 869.432, 62.5, 7, 5),
    Region("EU 433MHz (Long Range)", 433.65, 250.0, 11, 5),
    Region("EU 433MHz (Narrow)", 433.65, 62.5, 8, 8),
    Region("Hungary", 869.618, 62.5, 7, 5),
    Region("Netherlands", 869.618, 62.5, 7, 5),
    Region("Netherlands (Limburg)", 869.618, 62.5, 8, 8),
    Region("New Zealand (Narrow)", 917.375, 62.5, 7, 5),
    Region("New Zealand (Gisborne)", 917.375, 250.0, 11, 5),
    Region("Portugal 433", 433.375, 62.5, 9, 6),
    Region("Portugal 868", 869.618, 62.5, 7, 6),
    Region("Slovakia", 869.618, 62.5, 7, 5),
    Region("Switzerland", 869.618, 62.5, 8, 8),
    Region("Thailand", 921.0, 62.5, 7, 5),
    Region("USA", 910.525, 62.5, 7, 5),
    Region("USA - Southern California", 927.875, 62.5, 7, 5),
    Region("Vietnam (Narrow)", 920.25, 62.5, 8, 5),
)


def find(title: str) -> Region | None:
    return next((region for region in REGIONS if region.title == title), None)


# A radio that is set for another part of the world hears nobody, and nothing says why. So Meshy
# says it, but only where it is certain: a wrong warning is worse than none.

AROUND_869 = frozenset(
    "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE"
    " GB NO IS LI CH MC SM AD VA".split()
)
AROUND_915 = frozenset("CA US AU NZ BR CR TH VN".split())


def country_of(lat: float, lon: float) -> str:
    """That of the nearest town, such as "CA". It reads the whole list, so keep the answer."""
    towns = json.loads((Path(__file__).parent / "static/cities.json").read_text("utf-8"))
    narrow = cos(radians(lat))

    def far(town: list) -> float:
        across = abs(town[4] - lon)
        return (town[3] - lat) ** 2 + (min(across, 360 - across) * narrow) ** 2

    return min(towns, key=far)[2]


def doubt(frequency: float, bandwidth: float, spreading: int, coding: int, country: str) -> str:
    """Why these numbers look wrong: "elsewhere" if nobody in that country uses such a frequency,
    "unknown" if they are in no list, or nothing. Another region of the same kind is no reason:
    neighbours may have agreed on it. Nor is 433 MHz, which some use in many countries."""
    if not frequency:
        return ""
    if country in AROUND_915 and 868 <= frequency <= 870:
        return "elsewhere"
    if country in AROUND_869 and 902 <= frequency <= 928:
        return "elsewhere"
    listed = any(
        abs(r.frequency - frequency) < 0.01
        and abs(r.bandwidth - bandwidth) < 0.01
        and (r.spreading, r.coding) == (spreading, coding)
        for r in REGIONS
    )
    return "" if listed else "unknown"
