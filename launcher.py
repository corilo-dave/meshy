"""Starts Meshy on Linux, and puts a new version in its place: start.sh runs this.

Meshy can't replace itself, and a helper that it starts would end together with the service. So this
small program stays, and Meshy is its child:

1. Meshy downloads and tries a new version (updates.py), leaves the note "update/ready", and stops.
2. This moves the old files to "update/old" and the new ones in their place.
3. It starts the new version and waits for its page. Without an answer, the old files come back.

On a box without a screen nobody can repair anything, and the power can go at any moment. So each
stage is written to "update/stage" first, and the next start finishes or undoes what was left. Files
are only renamed, which takes no time and no room. start.sh and this file are never missing, not for
a moment; "python" can be, and then start.sh takes the one in "update/old".

Only the standard library, all of it imported here: the files of this Python move while it runs.
On Windows, swap.py does this.
"""

import encodings.idna  # noqa: F401  (loaded late by sockets otherwise)
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

KEEP = {"config.toml", "data", "update"}  # never in a download, but be sure
PATIENCE = 120  # seconds for the new version to answer. A Raspberry Pi is slow
FOLDER = Path(__file__).resolve().parent
sync = getattr(os, "sync", lambda: None)


def say(words: str) -> None:
    print(words, flush=True)


def write(file: Path, what: dict) -> None:
    """On the disk, and not only on its way there, when this returns."""
    part = file.with_suffix(".part")
    with part.open("w", encoding="utf-8") as out:
        json.dump(what, out)
        out.flush()
        os.fsync(out.fileno())
    os.replace(part, file)
    sync()


def read(file: Path) -> dict | None:
    try:
        return json.loads(file.read_text("utf-8"))
    except (OSError, ValueError):
        return None


def remove(item: Path) -> None:
    if item.is_dir() and not item.is_symlink():
        shutil.rmtree(item, ignore_errors=True)
    else:
        item.unlink(missing_ok=True)


class Update:
    """The files of one update, in FOLDER/update."""

    def __init__(self, folder: Path):
        self.folder = folder
        self.place = folder / "update"
        self.new = self.place / "new" / "Meshy"
        self.old = self.place / "old"
        self.ready = self.place / "ready"
        self.stage = self.place / "stage"

    def swap(self) -> None:
        items = sorted(item.name for item in self.new.iterdir() if item.name not in KEEP)
        # What was not there before has to go again if this is undone.
        added = [name for name in items if not (self.folder / name).exists()]
        write(self.stage, {"stage": "swapping", "added": added})
        self.ready.unlink(missing_ok=True)
        self.old.mkdir(exist_ok=True)
        for name in items:
            here, new, old = self.folder / name, self.new / name, self.old / name
            if here.is_dir():
                here.rename(old)
            elif here.exists():
                shutil.copy2(here, old)  # and the new one takes its place in one step
            os.replace(new, here)
        write(self.stage, {"stage": "trying", "added": added})

    def undo(self) -> None:
        """Can be cut off itself, and then simply runs again."""
        bad = self.place / "bad"
        bad.mkdir(exist_ok=True)
        for old in sorted(self.old.iterdir()) if self.old.exists() else []:
            here = self.folder / old.name
            if here.is_dir():
                remove(bad / old.name)
                here.rename(bad / old.name)
            os.replace(old, here)
        for name in (read(self.stage) or {}).get("added", []):
            remove(self.folder / name)
        (self.place / "failed").touch()  # so that the old one can say so
        sync()
        self.done()

    def done(self) -> None:
        self.stage.unlink(missing_ok=True)
        self.ready.unlink(missing_ok=True)
        sync()

    def at(self) -> str:
        """What is left to do: "", "ready", "swapping" or "trying"."""
        if self.stage.exists():
            return (read(self.stage) or {}).get("stage", "swapping")
        return "ready" if self.ready.exists() and self.new.is_dir() else ""


def port_of(folder: Path) -> int:
    """Written by Meshy itself whenever it starts an update."""
    return int((read(folder / "update" / "port") or {}).get("port", 8080))


def answers(port: int) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=3) as page:
            page.sendall(b"GET / HTTP/1.0\r\nHost: localhost\r\n\r\n")
            page.settimeout(3)
            text = b""
            while len(text) < 5000 and (part := page.recv(4096)):
                text += part
            return b"<title>Meshy</title>" in text
    except OSError:
        return False


class Launcher:
    def __init__(self, folder: Path, words: list[str]):
        self.folder = folder
        self.words = words
        self.update = Update(folder)
        self.child: subprocess.Popen | None = None
        self.stopping = False

    def stop(self, *_) -> None:
        self.stopping = True
        if self.child and self.child.poll() is None:
            self.child.terminate()

    def start(self, updated: bool = False) -> None:
        python = self.folder / "python" / "bin" / "python3"
        about = {**os.environ, "MESHY_LAUNCHER": "1"}
        about.pop("MESHY_UPDATED", None)
        if updated:  # the page is still open and finds it again
            about["MESHY_UPDATED"] = "1"
        words = [str(python), "-m", "meshy", *self.words]
        self.child = subprocess.Popen(words, cwd=self.folder, env=about)
        if self.stopping:  # asked to just before
            self.child.terminate()

    def end(self) -> None:
        self.child.terminate()
        try:
            self.child.wait(10)
        except subprocess.TimeoutExpired:
            self.child.kill()
            self.child.wait()

    def try_new(self) -> None:
        """Starts the new version. Afterwards one of the two is running, or this is stopping."""
        say("Starting the new version...")
        self.start(updated=True)
        port = port_of(self.folder)
        end = time.monotonic() + PATIENCE
        while time.monotonic() < end and not self.stopping and self.child.poll() is None:
            if answers(port):
                self.update.done()
                say("The new version works.")
                return
            time.sleep(0.5)
        if self.stopping:  # not its fault: the next start tries it again
            return
        say("The new version does not start. The old one comes back.")
        self.end()
        self.update.undo()
        self.start(updated=True)

    def go_on(self) -> bool:
        """What an update left to do. False if there is nothing, and Meshy has yet to start."""
        at = self.update.at()
        if at == "ready":
            say("Putting the new version in place...")
            try:
                self.update.swap()
            except OSError as error:
                say(f"That did not work ({error}). The old version starts again.")
                self.update.undo()
                return False
        elif at == "swapping":
            say("An update was cut off. The old version comes back.")
            self.update.undo()
            return False
        elif not at:
            return False
        self.try_new()
        return True

    def run(self) -> int:
        while not self.stopping:
            if not self.go_on():
                self.start()
            code = self.child.wait()
            if self.update.at() != "ready":
                return 0 if self.stopping else code
        return 0


def main() -> int:
    import fcntl  # not on Windows, where the tests run, too

    os.chdir(FOLDER)
    if not (FOLDER / "config.toml").exists():
        shutil.copyfile(FOLDER / "config.example.toml", FOLDER / "config.toml")
    launcher = Launcher(FOLDER, sys.argv[1:])
    signal.signal(signal.SIGTERM, launcher.stop)
    signal.signal(signal.SIGINT, launcher.stop)
    lock = os.open(FOLDER, os.O_RDONLY)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:  # it runs already, perhaps as a service. Meshy says so, and opens its page
        launcher.start()
        return launcher.child.wait()
    return launcher.run()


if __name__ == "__main__":
    sys.exit(main())
