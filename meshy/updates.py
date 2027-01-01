"""New versions: looking for one, and installing it when somebody asks.

Only a download can update itself, not a copy of the repository. Meshy asks GitHub for the
latest release, a while after it starts and then once a day, and tells GitHub nothing about this
home. Without internet nothing happens, and nothing is said. The rest only happens after a press
on "Update now":

1. Download the ZIP and compare its SHA-256 with the one that GitHub states.
2. Unpack it beside the old one, into the folder "update", and see whether it can start.
3. Copy the message databases, in case the new version spoils them.
4. On Windows, start swap.py with the Python of the new version, and stop. It replaces the files,
   starts the new version, and puts the old one back if that does not answer. On Linux, leave a
   note and stop: launcher.py, which started Meshy, then does the same.

Whoever wants previews gets whichever is newer, the preview or the release: both are numbered in
one sequence. Without previews again, a home keeps the one it has until a newer release comes. It
can also go back to the latest release at once, which is an older version.
"""

import asyncio
import contextlib
import hashlib
import json
import logging
import os
import platform
import re
import shutil
import signal
import sqlite3
import subprocess
import sys
import tarfile
import time
import urllib.request
import zipfile
from collections.abc import Callable
from pathlib import Path

from .db import Database
from .errors import Refused
from .version import read_version

log = logging.getLogger("meshy")

RELEASES = "https://api.github.com/repos/corilo-dave/meshy/releases"
LATEST = f"{RELEASES}/latest"
PREVIEW = f"{RELEASES}/tags/preview"
WINDOWS = sys.platform == "win32"
# Every copy out there looks for exactly these names, so they can never change.
if WINDOWS:
    FILE, PREVIEW_FILE = "Meshy-Windows.zip", "Meshy-Preview.zip"
    PYTHON = Path("python", "python.exe")
else:
    KIND = {"aarch64": "arm64"}.get(platform.machine(), platform.machine())
    FILE, PREVIEW_FILE = f"Meshy-Linux-{KIND}.tar.gz", f"Meshy-Preview-Linux-{KIND}.tar.gz"
    PYTHON = Path("python", "bin", "python3")
FIRST_LOOK = 15  # seconds after the start: the radio comes first, but someone may be waiting
EVERY = 24 * 3600
MOST_BYTES = 200_000_000
ROOT = Path(__file__).parent.parent
VERSION = re.compile(r"(?:Preview )?(\d{4})\.(\d\d)\.(\d\d)-(\d+)")


def number(name: str) -> tuple[int, ...] | None:
    """The version as numbers, or None for a copy of the repository or a preview from before
    1 January 2027, which had only its time."""
    found = VERSION.fullmatch(name.strip().removeprefix("v"))
    return tuple(map(int, found.groups())) if found else None


def is_preview(name: str) -> bool:
    return name.startswith("Preview")


def can_update(root: Path = ROOT) -> bool:
    """Whether this is a download that start.bat or launcher.py started, as it came from GitHub."""
    return (
        (WINDOWS or (sys.platform == "linux" and "MESHY_LAUNCHER" in os.environ))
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
    """The newest release, or the preview: its version, file and SHA-256. None if it cannot be
    used. The preview always has the same tag, so its version is in its title."""
    preview = url == PREVIEW
    with _open(url) as answer:
        release = json.loads(answer.read(1_000_000))
    file = PREVIEW_FILE if preview else FILE
    version = release["name"] if preview else release["tag_name"].removeprefix("v")
    for asset in release["assets"]:
        digest = (asset.get("digest") or "").removeprefix("sha256:")
        if asset["name"] == file and re.fullmatch(r"[0-9a-f]{64}", digest) and number(version):
            return {"version": version, "url": asset["browser_download_url"], "sha256": digest} | {
                "bytes": asset.get("size", 0)
            }
    return None


def newest(previews: bool) -> tuple[dict | None, dict | None]:
    """What to offer, and the latest release. Without a preview there is still the release."""
    release, preview = latest(), None
    if previews:
        try:
            preview = latest(PREVIEW)
        except Exception as error:  # it is being replaced, for example
            log.info("Could not look for a preview (%s)", type(error).__name__)
    both = [one for one in (release, preview) if one]
    return max(both, key=lambda one: number(one["version"]), default=None), release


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
    """The new folder "Meshy". Nothing in the file may land anywhere else, and no link in it may
    lead anywhere else."""
    inside = (to / "Meshy").resolve()

    def check(*names: str) -> None:
        if not all((to / name).resolve().is_relative_to(inside) for name in names):
            raise ValueError("The download has a file in a wrong place.")

    if zipfile.is_zipfile(file):
        with zipfile.ZipFile(file) as archive:
            check(*archive.namelist())
            archive.extractall(to)
    else:
        with tarfile.open(file, "r:gz") as archive:
            for one in archive:
                check(one.name)
                if one.issym():  # from where it is, and a hard link from the top
                    check(str(Path(one.name).parent / one.linkname))
                elif one.islnk():
                    check(one.linkname)
            archive.extractall(to, filter="data")
    folder = to / "Meshy"
    if read_version(folder / "meshy") != version:
        raise ValueError("The download is another version than it says.")
    return folder


def try_it(folder: Path) -> None:
    """Whether the new Python can load the new Meshy on this PC."""
    words = [str(folder / PYTHON), "-c", "import meshy.__main__, meshy.swap"]
    done = subprocess.run(
        words, cwd=folder, capture_output=True, timeout=120, creationflags=NO_WINDOW
    )
    if done.returncode:
        log.warning("It said: %s", done.stderr.decode(errors="replace").strip()[-500:])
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


def leave_note(place: Path, port: int) -> None:
    """For launcher.py: the new version is complete, and really on the disk. The note is last."""
    (place / "port").write_text(json.dumps({"port": port}), "utf-8")
    os.sync()
    (place / "ready").touch()
    os.sync()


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
        self._release: dict | None = None  # the latest, also if it is older than this one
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

    @property
    def mine(self) -> str:
        return read_version(self.root / "meshy") if self.root else ""

    @property
    def previews(self) -> bool:
        """Until somebody chooses, whoever downloaded a preview gets the next one too."""
        return (self.home.get("previews") or ("yes" if is_preview(self.mine) else "no")) == "yes"

    async def set_previews(self, on: bool) -> None:
        self.home.set("previews", "yes" if on else "no")
        self._found = None
        self._changed()
        if self.root:
            await self.look()

    def _back(self) -> dict | None:
        """The release that one can go back to from a preview."""
        if self.previews or not self._release or not is_preview(self.mine):
            return None
        older = number(self._release["version"]) < number(self.mine)
        return self._release if older else None

    def overview(self) -> dict:
        back = self._back()
        return {
            "previews": self.previews,
            "on_preview": is_preview(self.mine),
            "back": back["version"] if back else None,
            "can": self.root is not None,
            "wanted": self.wanted,
            "new": self._found["version"] if self._found else None,
            "doing": self._doing,
            "problem": self._problem,
            "bytes": (self._found or back or {}).get("bytes", 0),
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
        # What the last update left. By now nobody needs to go back to it, unless launcher.py has
        # not seen the page of this version yet.
        if (
            not self._doing and not (self.root / "update" / "stage").exists()
        ):  # or else an update that somebody started at once would lose its files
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
        found, answered, previews = None, False, self.previews
        try:
            found, self._release = await asyncio.to_thread(newest, previews)
            answered = True
        except Exception as error:  # no internet, or an answer that is not what it was
            log.info("Could not look for a new version (%s)", type(error).__name__)
        finally:
            self._looking = False
        self._looked = (int(time.time()), answered)
        if previews != self.previews:  # changed meanwhile, so this is the wrong answer
            return await self.look()
        mine = number(self.mine)
        if answered:
            self._found = found if found and mine and number(found["version"]) > mine else None
        self._changed()

    def install(self, back: bool = False) -> None:
        release = (self._back() if back else self._found) if self.root else None
        if not release:
            raise Refused("no_update", "There is no new version to install.", 409)
        if self._doing:
            return
        self._changed(doing="downloading", problem="")
        self._work = asyncio.create_task(self._install(release))

    async def _install(self, release: dict) -> None:
        place = self.root / "update"
        try:
            await asyncio.to_thread(shutil.rmtree, place, True)
            place.mkdir()
            if is_preview(release["version"]):  # only the newest one is still there
                release = await asyncio.to_thread(latest, PREVIEW) or release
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
        try:
            if WINDOWS:
                words = [str(folder / PYTHON), "-m", "meshy.swap", str(self.root)]
                words += [str(self.port), str(os.getpid())]
                subprocess.Popen(words, cwd=folder, creationflags=NEW_WINDOW)
            else:
                await asyncio.to_thread(leave_note, place, self.port)
        except OSError as error:
            log.warning("The update did not work: %s", error)
            self._changed(doing="", problem="The new version could not be put in place.")
            return
        stop_meshy()
