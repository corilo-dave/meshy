"""Makes the outline of the whole world and its towns, which come with Meshy:
meshy/static/world.json and meshy/static/cities.json.

    python -m tools.make_world FOLDER

Needed only to make them anew. FOLDER holds these files, downloaded before:

- from https://github.com/nvkelso/natural-earth-vector, in geojson (public domain):
  ne_10m_land, ne_10m_minor_islands, ne_10m_lakes, ne_10m_admin_0_boundary_lines_land,
  ne_10m_admin_1_states_provinces_lines, ne_50m_land, ne_50m_lakes and
  ne_50m_admin_0_boundary_lines_land
- from https://download.geonames.org/export/dump/ (CC BY 4.0):
  cities15000.zip, and admin1CodesASCII.txt as admin1.txt

The outline is there twice: whole and coarse for looking from far away, and finer in cells of ten
degrees, so that the page only draws those that are in sight.
"""

import argparse
import io
import json
import zipfile
from collections.abc import Iterator
from pathlib import Path

STATIC = Path(__file__).parent.parent / "meshy" / "static"
CELL = 10
SCALE = 1000  # stored as whole thousandths of a degree, about 100 m
OVERLAP = 0.02  # cells reach a little into each other, or a line of water shows between them
NEAR, FAR = 0.004, 0.06  # how far a line may be from the real one, in degrees

Point = tuple[float, float]


def simpler(points: list[Point], most: float) -> list[Point]:
    """Leaves out what hardly changes the line (Douglas and Peucker)."""
    if len(points) < 3:
        return points
    keep = {0, len(points) - 1}
    todo = [(0, len(points) - 1)]
    while todo:
        a, b = todo.pop()
        (ax, ay), (bx, by) = points[a], points[b]
        dx, dy = bx - ax, by - ay
        length = dx * dx + dy * dy
        worst, at = most * most, None
        for i in range(a + 1, b):
            x, y = points[i][0] - ax, points[i][1] - ay
            t = max(0, min(1, (x * dx + y * dy) / length)) if length else 0
            off = (x - t * dx) ** 2 + (y - t * dy) ** 2
            if off > worst:
                worst, at = off, i
        if at is not None:
            keep.add(at)
            todo += [(a, at), (at, b)]
    return [points[i] for i in sorted(keep)]


def cut(points: list[Point], box: tuple[float, float, float, float]) -> list[Point]:
    """A ring, cut to the box one side at a time (Sutherland and Hodgman)."""
    west, south, east, north = box
    for axis, limit, sign in ((0, west, 1), (0, east, -1), (1, south, 1), (1, north, -1)):
        kept = []
        for a, b in zip(points[-1:] + points[:-1], points, strict=True):
            a_in, b_in = (a[axis] - limit) * sign >= 0, (b[axis] - limit) * sign >= 0
            if a_in != b_in:
                part = (limit - a[axis]) / (b[axis] - a[axis])
                other = a[1 - axis] + part * (b[1 - axis] - a[1 - axis])
                kept.append((limit, other) if axis == 0 else (other, limit))
            if b_in:
                kept.append(b)
        points = kept
        if not points:
            break
    return points


def stored(points: list[Point]) -> list[int]:
    """One start and then steps, which are short."""
    flat, last = [], None
    for x, y in points:
        point = (round(x * SCALE), round(y * SCALE))
        if point != last:
            flat += point if last is None else (point[0] - last[0], point[1] - last[1])
            last = point
    return flat


def rings(path: Path) -> Iterator[tuple[list[Point], bool]]:
    """Every outline in the file, and whether it is a hole in the one before."""
    for feature in json.loads(path.read_text("utf-8"))["features"]:
        shape = feature["geometry"]
        many = [shape["coordinates"]] if shape["type"] == "Polygon" else shape["coordinates"]
        for polygon in many:
            for i, ring in enumerate(polygon):
                yield [(p[0], p[1]) for p in ring[:-1]], i > 0


def lines(path: Path) -> Iterator[list[Point]]:
    for feature in json.loads(path.read_text("utf-8"))["features"]:
        shape = feature["geometry"]
        if shape:
            many = shape["coordinates"]
            for line in [many] if shape["type"] == "LineString" else many:
                yield [(p[0], p[1]) for p in line]


def simpler_ring(points: list[Point], most: float) -> list[Point]:
    """In two halves, because a ring ends where it begins."""
    middle = len(points) // 2
    first = simpler(points[: middle + 1], most)
    return first[:-1] + simpler([*points[middle:], points[0]], most)[:-1]


def far_away(folder: Path) -> dict:
    found = {}
    for kind in ("land", "lakes"):
        made = [
            stored(simpler_ring(ring, FAR))
            for ring, hole in rings(folder / f"ne_50m_{kind}.geojson")
            if not hole
        ]
        found[kind] = [flat for flat in made if len(flat) >= 6]
    borders = lines(folder / "ne_50m_admin_0_boundary_lines_land.geojson")
    found["borders"] = [stored(simpler(line, FAR)) for line in borders]
    return found


def cells(folder: Path) -> dict[str, dict[str, list]]:
    """By the south-west corner of each cell, as "-130,40"."""
    found: dict[str, dict[str, list]] = {}

    def add(kind: str, ring: list[Point]) -> None:
        xs, ys = [x for x, _ in ring], [y for _, y in ring]
        for west in range(int(min(xs) // CELL) * CELL, int(max(xs)) + CELL, CELL):
            for south in range(int(min(ys) // CELL) * CELL, int(max(ys)) + CELL, CELL):
                box = (west, south, west + CELL, south + CELL)
                wide = (box[0] - OVERLAP, box[1] - OVERLAP, box[2] + OVERLAP, box[3] + OVERLAP)
                flat = stored(cut(ring, wide))
                if len(flat) >= 6:
                    found.setdefault(f"{west},{south}", {}).setdefault(kind, []).append(flat)

    for name in ("land", "minor_islands"):
        for ring, hole in rings(folder / f"ne_10m_{name}.geojson"):
            add("lakes" if hole else "land", simpler_ring(ring, NEAR))
    for ring, hole in rings(folder / "ne_10m_lakes.geojson"):
        add("islands" if hole else "lakes", simpler_ring(ring, NEAR))
    for kind, name in (
        ("borders", "admin_0_boundary_lines_land"),
        ("states", "admin_1_states_provinces_lines"),
    ):
        for line in lines(folder / f"ne_10m_{name}.geojson"):
            part: list[Point] = []
            at = None
            for point in simpler(line, NEAR * (1 if kind == "borders" else 2)):
                cell = (int(point[0] // CELL) * CELL, int(point[1] // CELL) * CELL)
                part.append(point)
                if at is not None and cell != at:  # the piece that crosses belongs to the old one
                    keep = found.setdefault(f"{at[0]},{at[1]}", {}).setdefault(kind, [])
                    keep.append(stored(part))
                    part = [point]
                at = cell
            if len(part) > 1:
                keep = found.setdefault(f"{at[0]},{at[1]}", {}).setdefault(kind, [])
                keep.append(stored(part))
    return found


def cities(folder: Path) -> list[list]:
    """Name, state or province, country, latitude, longitude; the largest first."""
    states = {}
    for line in (folder / "admin1.txt").read_text("utf-8").splitlines():
        code, name, *_ = line.split("\t")
        states[code] = name
    with zipfile.ZipFile(folder / "cities15000.zip") as archive:
        text = io.TextIOWrapper(archive.open("cities15000.txt"), "utf-8")
        rows = [line.rstrip("\n").split("\t") for line in text]
    # PPLX is a part of a city. Those that are no longer there have codes of their own.
    rows = [r for r in rows if r[7] not in ("PPLX", "PPLH", "PPLQ", "PPLW", "PPLCH")]
    rows.sort(key=lambda r: -int(r[14]))
    return [
        [
            r[1],
            states.get(f"{r[8]}.{r[10]}", ""),
            r[8],
            round(float(r[4]), 2),
            round(float(r[5]), 2),
        ]
        for r in rows
    ]


def write(name: str, what: object) -> None:
    text = json.dumps(what, separators=(",", ":"), ensure_ascii=False)
    (STATIC / name).write_text(text + "\n", encoding="utf-8", newline="\n")
    print(f"{name}: {(STATIC / name).stat().st_size // 1024} KB")


def main() -> None:
    parser = argparse.ArgumentParser(description="Make the outline of the world.")
    parser.add_argument("folder", type=Path)
    folder = parser.parse_args().folder
    world = {"source": "Natural Earth 5.1.2", "scale": SCALE, "cell": CELL, "overlap": OVERLAP}
    write("world.json", {**world, "far": far_away(folder), "cells": cells(folder)})
    write("cities.json", cities(folder))


if __name__ == "__main__":
    main()
