"""Makes the maps that people can download in Meshy, and puts them on the release "maps".

    python -m tools.map_packs [--all] [--only ID]

GitHub runs this (.github/workflows/maps.yml) when map_areas.json changes, and a few times a year
with --all for fresh maps. It needs the program gh, and runs on Linux. To add an area, add a line to
map_areas.json: everything within 80 km of that place is in its map.

The maps are cut out of the daily file that Protomaps makes from OpenStreetMap data. Protomaps asks
others to pass on copies of their own, instead of sending everybody to its server. These are ours.

Meshy reads maps.json (meshy/maps.py). It is replaced last, and old files go only after that, so
there is always a complete set.
"""

import argparse
import hashlib
import json
import math
import os
import shutil
import subprocess
import tarfile
import tempfile
import zipfile
from pathlib import Path

from .get_maps import fetch, get_fonts, latest_build

AREAS = Path(__file__).with_name("map_areas.json")
TAG = "maps"
REACH_KM = 80
DETAIL = 14  # every street and its name. One level more is twice the size
WORLD_DETAIL = 5
TOOL = (
    "https://github.com/protomaps/go-pmtiles/releases/download/v1.31.2/"
    "go-pmtiles_1.31.2_Linux_x86_64.tar.gz"
)
TOOL_SHA256 = "3ed7dbf4ec2e6dfe5e25b6f70d1ffc932729f93c86db353bf514dd71010a312f"
NOTES = """Maps for Meshy, to use without the internet. **You don't need this page:** in Meshy,
go to *Settings*, *Your area and maps*, and it downloads the right one.

Made from [OpenStreetMap](https://www.openstreetmap.org/copyright) data (ODbL) by
[Protomaps](https://protomaps.com). The lettering is Noto Sans (SIL Open Font License).
"""


def box(area: dict) -> list[float]:
    """West, south, east, north."""
    up = REACH_KM / 111.2
    side = up / math.cos(math.radians(area["lat"]))
    lat, lon = area["lat"], area["lon"]
    return [round(n, 3) for n in (lon - side, lat - up, lon + side, lat + up)]


def get_tool(folder: Path) -> Path:
    data = fetch(TOOL)
    if hashlib.sha256(data).hexdigest() != TOOL_SHA256:
        raise SystemExit("The downloaded pmtiles program is not the expected one. Stopped.")
    (folder / "tool.tar.gz").write_bytes(data)
    with tarfile.open(folder / "tool.tar.gz") as archive:
        archive.extract("pmtiles", folder, filter="data")
    return folder / "pmtiles"


def gh(*words: str, check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(["gh", *words], check=check, capture_output=True, text=True)


def about(file: Path) -> dict:
    with file.open("rb") as content:
        digest = hashlib.file_digest(content, "sha256").hexdigest()
    return {"file": file.name, "bytes": file.stat().st_size, "sha256": digest}


def main() -> None:
    parser = argparse.ArgumentParser(description="Make the maps to download.")
    parser.add_argument("--all", action="store_true", help="also those that are there already")
    parser.add_argument("--only", help="the ID of one area, to try it")
    args = parser.parse_args()
    areas = [a for a in json.loads(AREAS.read_text("utf-8")) if args.only in (None, a["id"])]

    with tempfile.TemporaryDirectory() as scratch:
        folder = Path(scratch)
        if gh("release", "view", TAG, check=False).returncode:
            words = ("--prerelease", "--latest=false", "--title", "Maps for Meshy")
            gh("release", "create", TAG, *words, "--notes", NOTES)
        gh("release", "download", TAG, "-p", "maps.json", "-D", str(folder), check=False)
        old = folder / "maps.json"
        before = json.loads(old.read_text("utf-8")) if old.exists() else {"base": [], "areas": []}
        known = {} if args.all else {a["id"]: a for a in before["areas"]}

        tool, build = get_tool(folder), latest_build()
        made = f"{build[-16:-12]}-{build[-12:-10]}-{build[-10:-8]}"

        def publish(file: Path) -> dict:
            facts = about(file)
            gh("release", "upload", TAG, str(file), "--clobber")
            file.unlink()
            print(f"{facts['file']}: {facts['bytes'] / 1e6:.0f} MB", flush=True)
            return facts

        def extract(name: str, *options: str) -> dict:
            file = folder / f"{name}-{made}.pmtiles"
            subprocess.run([tool, "extract", build, file, *options], check=True)
            subprocess.run([tool, "verify", file], check=True)
            return publish(file)

        base = before["base"]
        if args.all or not base:
            get_fonts(folder / "fonts")
            letters = folder / f"lettering-{made}.zip"
            with zipfile.ZipFile(letters, "w", zipfile.ZIP_DEFLATED) as archive:
                for file in sorted((folder / "fonts").rglob("*.pbf")):
                    archive.write(file, file.relative_to(folder / "fonts").as_posix())
            shutil.rmtree(folder / "fonts")
            base = [extract("world", f"--maxzoom={WORLD_DETAIL}"), publish(letters)]

        found = []
        for area in areas:
            limits = box(area)
            facts = known.get(area["id"])
            if not facts or facts["box"] != limits:
                edges = ",".join(map(str, limits))
                facts = extract(area["id"], f"--bbox={edges}", f"--maxzoom={DETAIL}")
                facts |= {"made": made}
            kept = {name: facts[name] for name in ("file", "bytes", "sha256", "made")}
            found.append({**area, "box": limits, **kept})
        if args.only:  # a try leaves the others as they are
            found += [a for a in before["areas"] if a["id"] != args.only]

        old.write_text(json.dumps({"base": base, "areas": found}, ensure_ascii=False), "utf-8")
        gh("release", "upload", TAG, str(old), "--clobber")
        wanted = {"maps.json", *(one["file"] for one in [*base, *found])}
        listed = json.loads(gh("release", "view", TAG, "--json", "assets").stdout)["assets"]
        for asset in listed:
            if asset["name"] not in wanted:
                gh("release", "delete-asset", TAG, asset["name"], "--yes")
        total = sum(one["bytes"] for one in [*base, *found])
        print(f"{len(found)} areas, {total / 1e9:.1f} GB", flush=True)
        if os.environ.get("GITHUB_STEP_SUMMARY"):
            rows = "\n".join(f"| {a['name']} | {a['bytes'] / 1e6:.0f} MB |" for a in found)
            Path(os.environ["GITHUB_STEP_SUMMARY"]).write_text(
                f"| Area | Size |\n|---|---|\n{rows}\n", "utf-8"
            )


if __name__ == "__main__":
    main()
