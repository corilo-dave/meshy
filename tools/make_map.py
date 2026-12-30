"""Makes meshy/static/land.json, the shoreline behind the map. The page draws it offline.

    python -m tools.make_map gshhg-bin-2.3.7.zip --west -124.4 --east -120.6 \\
        --south 48.0 --north 50.2

Needed only to cover another area. The data is GSHHG, "full" resolution, from
https://www.soest.hawaii.edu/pwessel/gshhg/ (Wessel and Smith, 1996; LGPL).
"""

import argparse
import json
import struct
import zipfile
from pathlib import Path

OUTPUT = Path(__file__).parent.parent / "meshy" / "static" / "land.json"
HEADER = struct.Struct(">11i")
SCALE = 10_000  # stored as whole ten-thousandths of a degree, about 10 m


def polygons(data: bytes, box: tuple[int, int, int, int]):
    """Yield (level, points) for each shoreline that may touch the box, in microdegrees."""
    west, south, east, north = box
    at = 0
    while at < len(data):
        _, count, flag, w, e, s, n, *_ = HEADER.unpack_from(data, at)
        at += HEADER.size
        # Longitudes run from 0 to 360 in the file, so try both ways round.
        for shift in (0, -360_000_000):
            if w + shift <= east and e + shift >= west and s <= north and n >= south:
                flat = struct.unpack_from(f">{count * 2}i", data, at)
                pairs = zip(flat[::2], flat[1::2], strict=True)
                yield flag & 255, [(x + shift, y) for x, y in pairs]
        at += count * 8


def clip(points: list, box: tuple[int, int, int, int]) -> list:
    """Cut a polygon to the box, one side at a time (Sutherland and Hodgman)."""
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


def shrink(points: list) -> list[int]:
    """Round, drop repeats, and store as one start and then steps, which are short."""
    flat, last = [], None
    for x, y in points:
        point = (round(x * SCALE / 1e6), round(y * SCALE / 1e6))
        if point != last:
            flat += point if last is None else (point[0] - last[0], point[1] - last[1])
            last = point
    return flat


def main() -> None:
    parser = argparse.ArgumentParser(description="Make the shoreline behind the map.")
    parser.add_argument("archive", type=Path, help="gshhg-bin-2.3.7.zip")
    for side in ("west", "south", "east", "north"):
        parser.add_argument(f"--{side}", type=float, required=True, help="in degrees")
    args = parser.parse_args()
    degrees = (args.west, args.south, args.east, args.north)
    box = tuple(round(side * 1e6) for side in degrees)

    with zipfile.ZipFile(args.archive) as archive:
        name = next(n for n in archive.namelist() if n.endswith("gshhs_f.b"))
        data = archive.read(name)
    shapes = []
    for level, points in polygons(data, box):
        if level > 4:
            continue  # two other outlines of Antarctica
        flat = shrink(clip(points, box))
        if len(flat) >= 6:
            shapes.append([level, flat])
    shapes.sort(key=lambda shape: shape[0])  # land, then lakes on it, then their islands
    result = {"source": "GSHHG 2.3.7", "scale": SCALE, "box": degrees, "shapes": shapes}
    OUTPUT.write_text(json.dumps(result, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(shapes)} shapes, {OUTPUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
