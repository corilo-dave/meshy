"""New versions: looking for one, and installing it when somebody asks.

Only a download can update itself, not a copy of the repository. Meshy asks GitHub for the
latest release, a while after it starts and then once a day, and tells GitHub nothing about this
home. Without internet nothing happens, and nothing is said. The rest only happens after a press
on "Update now":

1. Download the ZIP and compare its SHA-256 with the one that GitHub states.
2. Unpack it beside the old one, into the folder "update", and see whether it can start.
3. Copy the message databases, in case the new version spoils them.
4. Start swap.py with the Python of the new version, and stop. It replaces the files, starts the
   new version, and puts the old one back if that does not answer.
"""

import asyncio
import contextlib
import hashlib
import json
import logging
import os
import re
import shutil
import signal
import sqlite3
import subprocess
import sys
import time
import urllib.request
import zipfile
from collections.abc import Callable
from pathlib import Path

from .db import Database
from .errors import Refused
from .version import read_version

log = logging.getLogger("meshy")

LATEST = "https://api.github.com/repos/corilo-dave/meshy/releases/latest"
FILE = "Meshy-Windows.zip"
FIRST_LOOK = 15  # seconds after the start: the radio comes first, but someone may be waiting
EVERY = 24 * 3600
MOST_BYTES = 200_000_000
ROOT = Path(__file__).parent.parent
VERSION = re.compile(r"(\d{4})\.(\d\d)\.(\d\d)-(\d+)")


def number(name: str) -> tuple[int, ...] | None:
    """The version of a release as numbers, or None for a preview or a copy of the repository."""
    found = VERSION.fullmatch(name.strip().removeprefix("v"))
    return tuple(map(int, found.groups())) if found else None


def can_update(root: Path = ROOT) -> bool:
    """Whether this is a download that start.bat started, as it came from GitHub."""
    return (
        sys.platform == "win32"
        and number(read_version(root / "meshy")) is not None
        and Path(sys.executable).resolve().is_relative_to((root / "python").resolve())
        and Path.cwd().resolve() == root.resolve()
    )


def _open(url: str):
    if not url.startswith("https://"):
        raise ValueError("Only over a secure connection.")
    request = urllib.request.Request(url, headers={"User-Agent": "Meshy"})
    return urllib.request.urlopen(request, timeout=20)


FLASHER = "https://flasher.meshcore.io"


def flasher_answers() -> bool:
    """Whether the page that puts MeshCore on a radio can be reached. Only asked when somebody
    is about to use it."""
    try:
        with _open(FLASHER) as answer:
            return answer.status == 200
    except OSError:
        return False


def latest(url: str = LATEST) -> dict | None:
    """The newest release: its version, file and SHA-256. None if it cannot be used."""
    with _open(url) as answer:
        release = json.loads(answer.read(1_000_000))
    version = release["tag_name"].removeprefix("v")
    for asset in release["assets"]:
        digest = (asset.get("digest") or "").removeprefix("sha256:")
        if asset["name"] == FILE and re.fullmatch(r"[0-9a-f]{64}", digest) and number(version):
            return {"version": version, "url": asset["browser_download_url"], "sha256": digest}
    return None


def download(release: dict, to: Path) -> None:
    seen, size = hashlib.sha256(), 0
    with _open(release["url"]) as answer, to.open("wb") as file:
        while part := answer.read(1 << 16):
            size += len(part)
            if size > MOST_BYTES:
                raise ValueError("The download is far too large.")
            seen.update(part)
            file.write(part)
    if seen.hexdigest() != release["sha256"]:
        raise ValueError("The download is not what GitHub says it should be.")


def unpack(file: Path, to: Path, version: str) -> Path:
    """The new folder "Meshy". Nothing in the ZIP may land anywhere else."""
    with zipfile.ZipFile(file) as archive:
        for name in archive.namelist():
            if not (to / name).resolve().is_relative_to((to / "Meshy").resolve()):
                raise ValueError("The download has a file in a wrong place.")
        archive.extractall(to)
    folder = to / "Meshy"
    if read_version(folder / "meshy") != version:
        raise ValueError("The download is another version than it says.")
    return folder


def try_it(folder: Path) -> None:
    """Whether the new Python can load the new Meshy on this PC."""
    words = [str(folder / "python" / "python.exe"), "-c", "import meshy.web, meshy.swap"]
    done = subprocess.run(
        words, cwd=folder, capture_output=True, timeout=120, creationflags=NO_WINDOW
    )
    if done.returncode:
        raise ValueError("The new version does not start on this computer.")


NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
NEW_WINDOW = getattr(subprocess, "CREATE_NEW_CONSOLE", 0)


def save_messages(database: Path, to: Path) -> None:
    """A copy of every radio's database, also while it is in use."""
    to.mkdir(parents=True, exist_ok=True)
    for path in database.parent.glob(f"{database.stem}*{database.suffix}"):
        with (
            contextlib.closing(sqlite3.connect(path)) as source,
            contextlib.closing(sqlite3.connect(to / path.name)) as copy,
        ):
            source.backup(copy)


def stop_meshy() -> None:
    """As Ctrl+C does it, so that the radio is let go of properly."""
    signal.raise_signal(signal.SIGINT)


class Updates:
    def __init__(
        self,
        home: Database,
        publish: Callable[[str, dict], None],
        database: Path,
        port: int,
        root: Path | None = ROOT,
    ):
        """Without a root, it never looks and cannot install."""
        self.home = home
        self.database = database
        self.port = port
        self.root = root if root and can_update(root) else None
        self._tell = publish
        self._found: dict | None = None
        self._doing = ""  # "downloading", "checking" or "restarting"
        self._problem = ""
        self._looking = False
        self._looked: tuple[int, bool] | None = None  # when, and whether GitHub answered
        self._task: asyncio.Task | None = None
        self._work: asyncio.Task | None = None

    def start(self) -> None:
        if self.root:
            if (self.root / "update" / "failed").exists():
                self._problem = "The new version did not start here, so the old one is back."
            self._task = asyncio.create_task(self._keep_looking())

    def close(self) -> None:
        for task in (self._task, self._work):
            if task:
                task.cancel()

    @property
    def wanted(self) -> bool:
        return self.home.get("look_for_updates") != "no"

    def set_wanted(self, on: bool) -> None:
        self.home.set("look_for_updates", "yes" if on else "no")
        if not on:
            self._found = None
        self._changed()

    def overview(self) -> dict:
        return {
            "can": self.root is not None,
            "wanted": self.wanted,
            "new": self._found["version"] if self._found else None,
            "doing": self._doing,
            "problem": self._problem,
            "looking": self._looking,
            "looked_at": self._looked[0] if self._looked else None,
            "answered": self._looked[1] if self._looked else None,
        }

    def _changed(self, **now: str) -> None:
        self._doing = now.get("doing", self._doing)
        self._problem = now.get("problem", self._problem)
        self._tell("update", self.overview())

    async def _keep_looking(self) -> None:
        await asyncio.sleep(FIRST_LOOK)
        # What the last update left. By now nobody needs to go back to it.
        await asyncio.to_thread(shutil.rmtree, self.root / "update", True)
        while True:
            if self.wanted and not self._doing:
                await self.look()
            await asyncio.sleep(EVERY)

    async def look(self) -> None:
        """Never a problem for anyone: this app is for when the internet is gone. The settings
        say how it went, for whoever wants to know."""
        if not self.root:
            raise Refused("no_update", "This copy of Meshy is not updated from here.", 409)
        if self._looking or self._doing:
            return
        self._looking = True
        self._changed()
        found, answered = None, False
        try:
            found = await asyncio.to_thread(latest)
            answered = True
        except Exception as error:  # no internet, or an answer that is not what it was
            log.info("Could not look for a new version (%s)", type(error).__name__)
        finally:
            self._looking = False
        self._looked = (int(time.time()), answered)
        mine = number(read_version(self.root / "meshy"))
        if found and mine and number(found["version"]) > mine:
            self._found = found
        self._changed()

    def install(self) -> None:
        if not self.root or not self._found:
            raise Refused("no_update", "There is no new version to install.", 409)
        if self._doing:
            return
        self._changed(doing="downloading", problem="")
        self._work = asyncio.create_task(self._install(self._found))

    async def _install(self, release: dict) -> None:
        place = self.root / "update"
        try:
            await asyncio.to_thread(shutil.rmtree, place, True)
            place.mkdir()
            await asyncio.to_thread(download, release, place / FILE)
            self._changed(doing="checking")
            args = (place / FILE, place / "new", release["version"])
            folder = await asyncio.to_thread(unpack, *args)
            await asyncio.to_thread(try_it, folder)
            backup = self.database.parent / "before-update"
            await asyncio.to_thread(save_messages, self.database, backup)
        except Exception as error:
            log.warning("The update did not work: %s", error)
            shutil.rmtree(place, ignore_errors=True)
            words = str(error) if isinstance(error, ValueError) else "The download did not work."
            self._changed(doing="", problem=f"{words} Nothing was changed. Try again later.")
            return
        self._changed(doing="restarting")
        await asyncio.sleep(1)  # so that the pages hear of it
        words = [str(folder / "python" / "python.exe"), "-m", "meshy.swap", str(self.root)]
        words += [str(self.port), str(os.getpid())]
        subprocess.Popen(words, cwd=folder, creationflags=NEW_WINDOW)
        stop_meshy()
