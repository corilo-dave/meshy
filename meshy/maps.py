"""Maps to use without the internet: which there are, and downloading them when somebody asks.

The outline of the world is a part of the page. This is about the maps with streets. They are ready
made, and lie on GitHub beside the download of Meshy: one file for each area, and two that all of
them need, the world in little detail and the lettering (tools/map_packs.py). Nothing is asked of
GitHub until somebody opens the page for it, and where one lives is never sent: the whole list
comes, and the page chooses from it.

A new file only takes its place once it is complete and its SHA-256 is right. So whatever goes
wrong, the maps that were there still work.
"""

import asyncio
import contextlib
import hashlib
import http.client
import json
import logging
import re
import shutil
import threading
import time
import urllib.error
import urllib.request
import zipfile
from collections.abc import Callable
from pathlib import Path

from .errors import Refused

log = logging.getLogger("meshy")

SOURCE = "https://github.com/corilo-dave/meshy/releases/download/maps"
MOST_BYTES = 2_000_000_000
SPARE = 500_000_000  # never fill the disk: messages need room, too
TRIES = 5
LIST_SECONDS = 600
ID = re.compile(r"[a-z0-9-]{1,60}")
FILE = re.compile(r"[a-z0-9-]{1,80}\.(pmtiles|zip)")
LETTERS = re.compile(r"[A-Za-z ]{1,40}/\d+-\d+\.pbf")


class Stopped(Exception):
    pass


def _open(name: str, start: int = 0):
    headers = {"User-Agent": "Meshy"} | ({"Range": f"bytes={start}-"} if start else {})
    return urllib.request.urlopen(
        urllib.request.Request(f"{SOURCE}/{name}", headers=headers), timeout=20
    )


def _good(one: dict, kind: str) -> bool:
    return bool(
        FILE.fullmatch(one["file"])
        and one["file"].endswith(kind)
        and re.fullmatch(r"[0-9a-f]{64}", one["sha256"])
        and 0 < one["bytes"] <= MOST_BYTES
    )


def read_list() -> dict:
    with _open("maps.json") as answer:
        found = json.loads(answer.read(5_000_000))
    world, letters = found["base"]
    if not _good(world, ".pmtiles") or not _good(letters, ".zip"):
        raise ValueError("The list of maps is not as expected.")
    areas = [a for a in found["areas"] if ID.fullmatch(a["id"]) and _good(a, ".pmtiles")]
    return {"world": world, "letters": letters, "areas": areas}


class Maps:
    def __init__(self, folder: Path, publish: Callable[[str, dict], None]):
        self.folder = folder
        self._tell = publish
        self._list: dict | None = None
        self._listed_at = 0.0
        self._doing: dict | None = None  # {id, name, done, total}
        self._problem = ""
        self._stop = threading.Event()
        self._work: asyncio.Task | None = None
        for part in folder.glob("*.part"):  # Meshy was closed meanwhile
            with contextlib.suppress(OSError):
                part.unlink()

    async def close(self) -> None:
        self._stop.set()
        if self._work:
            await asyncio.wait([self._work], timeout=5)

    # What is here

    def _have(self) -> list[dict]:
        try:
            listed = json.loads((self.folder / "areas.json").read_text("utf-8"))
        except (OSError, ValueError):
            return []
        return [one for one in listed if (self.folder / one["file"]).is_file()]

    def _keep(self, areas: list[dict]) -> None:
        part = self.folder / "areas.json.part"
        part.write_text(json.dumps(areas, ensure_ascii=False), "utf-8")
        part.replace(self.folder / "areas.json")

    def file(self, name: str) -> Path | None:
        """Only one that Meshy knows, whatever is asked for."""
        known = {"world": "world.pmtiles", "region": "region.pmtiles"}
        known |= {one["id"]: one["file"] for one in self._have()}
        file = self.folder / known[name] if name in known else None
        return file if file and file.is_file() else None

    def overview(self) -> dict:
        region = self.folder / "region.pmtiles"
        return {
            "world": (self.folder / "world.pmtiles").is_file(),
            # From tools/get_maps.py, or an older Meshy
            "region": region.stat().st_size if region.is_file() else None,
            "fonts": (self.folder / "fonts").is_dir(),
            "areas": self._have(),
            "doing": self._doing,
            "problem": self._problem,
        }

    def _changed(self) -> None:
        self._tell("maps", {"maps": self.overview()})

    # What there is to download

    async def available(self) -> dict:
        if not self._list or time.monotonic() - self._listed_at > LIST_SECONDS:
            try:
                self._list = await asyncio.to_thread(read_list)
            except Exception as error:
                log.info("Could not get the list of maps (%s)", type(error).__name__)
                words = "The list of maps could not be reached. Is there internet?"
                raise Refused("no_internet", words, 503) from None
            self._listed_at = time.monotonic()
        base = sum(one["bytes"] for one in self._missing())
        fields = ("id", "name", "where", "lat", "lon", "box", "bytes", "made")
        return {"base": base, "areas": [{f: a[f] for f in fields} for a in self._list["areas"]]}

    def _missing(self) -> list[dict]:
        """What every area needs and is not here yet."""
        here = self.overview()
        needed = [] if here["world"] else [self._list["world"]]
        return needed + ([] if here["fonts"] else [self._list["letters"]])

    # Downloading

    async def download(self, id: str) -> None:
        if self._doing:
            raise Refused("busy", "Another map is being downloaded. Wait for it, or stop it.", 409)
        await self.available()
        area = next((a for a in self._list["areas"] if a["id"] == id), None)
        if not area:
            raise Refused("not_found", "That map is not on the list.", 404)
        if self._doing:  # somebody else was quicker
            return
        files = [*self._missing(), area]
        total = sum(one["bytes"] for one in files)
        self.folder.mkdir(parents=True, exist_ok=True)
        if shutil.disk_usage(self.folder).free < total + SPARE:
            raise Refused("disk_full", "There is not enough room on the computer for it.", 409)
        self._stop.clear()
        self._problem = ""
        self._doing = {"id": id, "name": area["name"], "done": 0, "total": total}
        self._changed()
        self._work = asyncio.create_task(self._download(area, files))

    def stop(self) -> None:
        self._stop.set()

    async def _download(self, area: dict, files: list[dict]) -> None:
        loop = asyncio.get_running_loop()
        doing = self._doing
        told = 0.0

        def more(size: int) -> None:
            nonlocal told
            doing["done"] += size
            if time.monotonic() - told > 0.5:
                told = time.monotonic()
                loop.call_soon_threadsafe(self._changed)

        try:
            for one in files:
                await asyncio.to_thread(self._fetch, one, more)
                if one is not area:
                    await asyncio.to_thread(self._put_base, one)
            self._put_area(area)
        except Stopped:
            pass
        except ValueError as error:
            self._problem = str(error)
        except Exception as error:
            log.warning("The map did not download: %s", error)
            self._problem = "The download stopped. Is there internet? Nothing was changed."
        finally:
            for part in self.folder.glob("*.part"):
                with contextlib.suppress(OSError):
                    part.unlink()
            self._doing = None
            self._changed()

    def _fetch(self, one: dict, more: Callable[[int], None]) -> None:
        """Goes on where it was when the connection breaks, a few times."""
        seen, size, tries = hashlib.sha256(), 0, 0
        with (self.folder / f"{one['file']}.part").open("wb") as file:
            while size < one["bytes"]:
                if self._stop.is_set():
                    raise Stopped
                before = size
                try:
                    with _open(one["file"], size) as answer:
                        if size and answer.status != 206:
                            raise ValueError("The download can’t go on where it was. Try again.")
                        while part := answer.read(1 << 17):
                            if self._stop.is_set():
                                raise Stopped
                            size += len(part)
                            if size > one["bytes"]:
                                raise ValueError("The map is larger than it should be.")
                            seen.update(part)
                            file.write(part)
                            more(len(part))
                    if size == before:
                        raise OSError("nothing came")
                except urllib.error.HTTPError as error:
                    if error.code == 404:  # it was replaced by a newer one just now
                        self._list = None
                    raise
                except (OSError, http.client.HTTPException):
                    tries = 1 if size > before else tries + 1
                    if tries >= TRIES:
                        raise
                    self._stop.wait(2 * tries)
        if seen.hexdigest() != one["sha256"]:
            raise ValueError("The map did not arrive as it should. Nothing was changed. Try again.")

    def _put_base(self, one: dict) -> None:
        part = self.folder / f"{one['file']}.part"
        if one["file"].endswith(".pmtiles"):
            part.replace(self.folder / "world.pmtiles")
            return
        new = self.folder / "fonts.new"
        shutil.rmtree(new, ignore_errors=True)
        with zipfile.ZipFile(part) as archive:
            for name in archive.namelist():
                if LETTERS.fullmatch(name):
                    (new / name).parent.mkdir(parents=True, exist_ok=True)
                    (new / name).write_bytes(archive.read(name))
        new.replace(self.folder / "fonts")
        part.unlink()

    def _put_area(self, area: dict) -> None:
        (self.folder / f"{area['file']}.part").replace(self.folder / area["file"])
        others = [one for one in self._have() if one["id"] != area["id"]]
        older = [one["file"] for one in self._have() if one["id"] == area["id"]]
        fields = ("id", "name", "box", "bytes", "made", "file")
        self._keep([*others, {name: area[name] for name in fields}])
        for file in older:
            if file != area["file"]:
                with contextlib.suppress(OSError):  # a page is reading it
                    (self.folder / file).unlink()

    def remove(self, id: str) -> None:
        file = self.file(id) if id != "world" else None
        if not file:
            raise Refused("not_found", "That map is not here.", 404)
        try:
            file.unlink()
        except OSError:
            words = "The map is in use just now. Close the map on other screens and try again."
            raise Refused("busy", words, 409) from None
        if id != "region":
            self._keep([one for one in self._have() if one["id"] != id])
        self._changed()
