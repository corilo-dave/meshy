"""Puts a new version in the place of the old one: python -m meshy.swap FOLDER PORT PID

updates.py starts this from the new version, in "FOLDER/update/new/Meshy", and then stops. It only
touches what a download brings. The settings, the messages and anything else stay as they are.
"""

import ctypes
import os
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

NEW = Path(__file__).parent.parent
KEEP = {"config.toml", "data", "update"}  # never in a download, but be sure
PATIENCE = 90  # seconds, for the old one to stop and for the new one to answer


def answers(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=3) as page:
            return b"<title>Meshy</title>" in page.read(5000)
    except (OSError, ValueError):
        return False


def wait(until, seconds: float = PATIENCE) -> bool:
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if until():
            return True
        time.sleep(0.5)
    return False


def ended(pid: int, seconds: int = PATIENCE) -> bool:
    """Waits for the old Meshy to be really gone, with its files closed."""
    kernel = ctypes.windll.kernel32
    process = kernel.OpenProcess(0x100000, False, pid)  # only to wait for it
    return not process or kernel.WaitForSingleObject(process, seconds * 1000) == 0


def move(source: Path, to: Path, tries: int = 40) -> None:
    """Windows lets go of the files of a program a moment after it ended."""
    for left in reversed(range(tries)):
        try:
            source.rename(to)
            return
        except PermissionError:
            if not left:
                raise
            time.sleep(0.5)


def put_back(folder: Path, old: Path) -> None:
    for item in old.iterdir():
        place = folder / item.name
        if place.is_dir():
            shutil.rmtree(place, ignore_errors=True)
        else:
            place.unlink(missing_ok=True)
        move(item, place)


def swap(new: Path, folder: Path, old: Path) -> None:
    """All of it or nothing."""
    old.mkdir(parents=True)
    try:
        for item in new.iterdir():
            if item.name in KEEP:
                continue
            if (folder / item.name).exists():
                move(folder / item.name, old / item.name)
            if item.is_dir():
                shutil.copytree(item, folder / item.name)
            else:
                shutil.copy2(item, folder / item.name)
    except OSError:
        put_back(folder, old)
        raise


def start(folder: Path) -> subprocess.Popen:
    words = ["cmd", "/c", str(folder / "start.bat")]  # some PCs do not look in the folder itself
    # The page is still open and finds it again, so it need not open another.
    updated = {**os.environ, "MESHY_UPDATED": "1"}
    new = subprocess.CREATE_NEW_CONSOLE
    return subprocess.Popen(words, cwd=folder, env=updated, creationflags=new)


def main() -> None:
    folder, port, pid = Path(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3])
    old = folder / "update" / "old"
    print("Meshy is being updated. This window closes by itself.", flush=True)
    if not ended(pid):
        print("The old version did not stop, so nothing was changed.")
        time.sleep(20)
        return
    time.sleep(2)  # its start.bat ends a moment later
    try:
        swap(NEW, folder, old)
    except OSError as error:
        print(f"That did not work ({error}). The old version starts again.", flush=True)
        start(folder)
        time.sleep(20)
        return
    running = start(folder)
    wait(lambda: answers(port) or running.poll() is not None)
    if answers(port):
        return
    print("The new version does not start. The old one comes back.", flush=True)
    subprocess.run(["taskkill", "/F", "/T", "/PID", str(running.pid)], capture_output=True)
    time.sleep(2)
    put_back(folder, old)
    (folder / "update" / "failed").touch()  # so that the old one can say so
    start(folder)
    time.sleep(10)


if __name__ == "__main__":
    main()
