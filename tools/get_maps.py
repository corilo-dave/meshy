"""Downloads a map for a place that has no ready-made one. Most people never need this: in Meshy,
*Settings*, *Your area and maps* does it (meshy/maps.py). Run once, while online:

    python -m tools.get_maps --box west,south,east,north

It takes about 500 MB: the whole world in little detail, and one region in full. Give
--box for another region. The files go in data/maps. Copy that folder to use them on
another PC, beside its message database.

The maps are made by Protomaps from OpenStreetMap data. Their server sees which region
is asked for, and nothing else.
"""

import argparse
import datetime
import hashlib
import io
import os
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

BUILDS = "https://build.protomaps.com"
TOOL = (
    "https://github.com/protomaps/go-pmtiles/releases/download/v1.31.2/"
    "go-pmtiles_1.31.2_Windows_x86_64.zip"
)
TOOL_SHA256 = "a658baa4d7e55020aef6ca17bd9ff9faa1582671266b36f58c52db0ac8e785a1"
FONTS_COMMIT = "028c18f713baecad011301ff7a69acc39bcc2ae7"
FONTS = f"https://codeload.github.com/protomaps/basemaps-assets/zip/{FONTS_COMMIT}"
FONT_NAMES = ("Noto Sans Regular", "Noto Sans Medium", "Noto Sans Italic")
# From Tacoma to Whistler, and from Nanaimo to the Cascades
BOX = "-125.4,47.2,-120.8,50.4"


def fetch(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "map-download"})
    with urllib.request.urlopen(request, timeout=300) as response:
        return response.read()


def latest_build() -> str:
    """Builds are daily, and each is kept for a week."""
    today = datetime.datetime.now(datetime.UTC).date()
    for age in range(7):
        url = f"{BUILDS}/{today - datetime.timedelta(days=age):%Y%m%d}.pmtiles"
        request = urllib.request.Request(
            url, headers={"User-Agent": "map-download", "Range": "bytes=0-6"}
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                if response.read() == b"PMTiles":
                    return url
        except urllib.error.HTTPError:
            continue
    raise SystemExit("No recent Protomaps build was found. Try again tomorrow.")


def get_tool(folder: Path) -> Path:
    if sys.platform != "win32":
        raise SystemExit("Give --tool: the pmtiles program for this system.")
    data = fetch(TOOL)
    if hashlib.sha256(data).hexdigest() != TOOL_SHA256:
        raise SystemExit("The downloaded pmtiles program is not the expected one. Stopped.")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        return Path(archive.extract("pmtiles.exe", folder))


def get_fonts(folder: Path) -> None:
    with zipfile.ZipFile(io.BytesIO(fetch(FONTS))) as archive:
        for name in archive.namelist():
            parts = name.split("/")
            if len(parts) == 4 and parts[1] == "fonts" and parts[2] in FONT_NAMES and parts[3]:
                target = folder / parts[2] / Path(parts[3]).name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(archive.read(name))


def main() -> None:
    parser = argparse.ArgumentParser(description="Download the offline maps.")
    parser.add_argument("--folder", type=Path, default=Path("data/maps"))
    parser.add_argument("--box", default=BOX, help="west,south,east,north (default %(default)s)")
    parser.add_argument("--tool", type=Path, help="the pmtiles program, if you have it")
    args = parser.parse_args()
    args.folder.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory() as scratch:
        tool = args.tool or get_tool(Path(scratch))
        build = latest_build()
        for name, options in (
            ("world", ["--maxzoom=6"]),
            ("region", [f"--bbox={args.box}", "--maxzoom=15"]),
        ):
            print(f"Downloading the {name} map ...", flush=True)
            part = args.folder / f"{name}.part"
            subprocess.run([tool, "extract", build, part, *options], check=True)
            os.replace(part, args.folder / f"{name}.pmtiles")
    print("Downloading the lettering ...", flush=True)
    get_fonts(args.folder / "fonts")
    print(f"Done. The maps are in {args.folder.resolve()}")


if __name__ == "__main__":
    main()
