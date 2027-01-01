"""Makes the maps that people can download in Meshy, and puts them on the release "maps".

    python -m tools.map_packs [--all] [--only ID]

GitHub runs this (.github/workflows/maps.yml) when map_areas.json changes, when somebody asks for an
area, and a few times a year with --all for fresh maps. It needs the program gh, and runs on Linux.
Everything within 80 km of a place is in its map.

The list begins short and grows by itself. Whoever finds no map of their area in Meshy can press a
button there, which opens a filled-in request on GitHub: an issue called "Map request" with a place
in it. Anybody can write one. So nothing of it is used but two numbers: the name comes from our own
list of towns, and there is a limit to how many areas there can be. An area that somebody asked for
stays in maps.json, and the next one who lives there finds it.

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
import re
import shutil
import subprocess
import tarfile
import tempfile
import unicodedata
import zipfile
from pathlib import Path

from .get_maps import fetch, get_fonts, latest_build

CITIES = Path(__file__).parent.parent / "meshy" / "static" / "cities.json"
AREAS = Path(__file__).with_name("map_areas.json")
TAG = "maps"
REACH_KM = 80
DETAIL = 14  # every street and its name. One level more is twice the size
WORLD_DETAIL = 5
MOST_AREAS = 300
NEAR_ENOUGH_KM = 45  # from the middle of a map that is there already
REQUEST = "Map request"
PLACE = re.compile(r"^Place: (-?\d{1,2}(?:\.\d{1,4})?), ?(-?\d{1,3}(?:\.\d{1,4})?)\s*$", re.M)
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


def distance(a: dict, b: dict) -> float:
    """In kilometres."""
    la, lb = math.radians(a["lat"]), math.radians(b["lat"])
    east = math.radians(a["lon"] - b["lon"])
    h = math.sin((la - lb) / 2) ** 2 + math.cos(la) * math.cos(lb) * math.sin(east / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


def asked_for(text: str, areas: list[dict], towns: list[list]) -> tuple[dict | None, str]:
    """A new area for what somebody wrote, if there has to be one, and the answer to them."""
    found = PLACE.search(text or "")
    place = {"lat": float(found[1]), "lon": float(found[2])} if found else None
    if not place or abs(place["lat"]) > 80 or abs(place["lon"]) > 180:
        return None, "There is no place in this request that I can read. Ask again from Meshy."
    close = min(areas, key=lambda a: distance(a, place), default=None)
    if close and distance(close, place) <= NEAR_ENOUGH_KM:
        return None, f"There is a map for this already: **{close['name']}**. Look again in Meshy."
    if len(areas) >= MOST_AREAS:
        return None, "The list of maps is full for now, so somebody has to look at this first."
    named = [{"name": n, "where": w, "lat": la, "lon": lo} for n, w, _, la, lo in towns]
    # The largest one nearby, as people there would say it. The list has the largest first.
    nearby = next((t for t in named if distance(t, place) <= 25), None)
    town = nearby or min(named, key=lambda t: distance(t, place))
    far = distance(town, place) > NEAR_ENOUGH_KM
    area = {**town, **place, "name": f"Around {town['name']}"} if far else town
    plain = unicodedata.normalize("NFKD", f"{area['name']} {area['where']}")
    id = re.sub("[^a-z0-9]+", "-", plain.encode("ascii", "ignore").decode().lower()).strip("-")
    taken = {a["id"] for a in areas}
    id = id[:40] or "area"
    if id in taken:
        id += f"-{len(taken)}"
    words = f"The map **{area['name']}** is ready. Look again in Meshy, under *Your area and maps*."
    return {"id": id, **area, "asked": True}, words


def requests() -> list[dict]:
    words = ("--state", "open", "--search", f'"{REQUEST}" in:title', "--limit", "10")
    listed = gh("issue", "list", *words, "--json", "number,title,body").stdout
    return [one for one in json.loads(listed) if one["title"].startswith(REQUEST)]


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
        areas += [a for a in before["areas"] if a.get("asked") and not args.only]
        answers = []
        if not args.only:
            towns = json.loads(CITIES.read_text("utf-8"))
            for one in requests():
                new, words = asked_for(one["body"], areas, towns)
                areas += [new] if new else []
                answers.append((one["number"], words))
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
            plain = {name: area[name] for name in ("id", "name", "where", "lat", "lon")}
            plain |= {"asked": True} if area.get("asked") else {}
            found.append({**plain, "box": limits, **kept})
        if args.only:  # a try leaves the others as they are
            found += [a for a in before["areas"] if a["id"] != args.only]

        old.write_text(json.dumps({"base": base, "areas": found}, ensure_ascii=False), "utf-8")
        gh("release", "upload", TAG, str(old), "--clobber")
        for number, words in answers:  # once it is really there
            gh("issue", "close", str(number), "--comment", words)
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
