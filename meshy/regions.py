"""The radio settings that MeshCore's community uses in each region.

Copied on 30 December 2026 from the list that the MeshCore app offers
(https://api.meshcore.nz/api/v1/config), without the ones it calls deprecated. Radios only hear
each other if all four numbers are the same. There is no way to type others: a mistake makes a
radio deaf, and may be against the law.
"""

from dataclasses import dataclass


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
