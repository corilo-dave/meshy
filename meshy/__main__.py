"""Start the server: python -m meshy --config config.toml"""

import argparse
import json
import logging
import os
import socket
import sqlite3
import sys
import threading
import time
import tomllib
import urllib.request
import webbrowser
from dataclasses import replace
from pathlib import Path

import uvicorn

from .config import load
from .web import create_app, database_path

ALREADY_RUNNING = 3  # start.bat then keeps its window open, so that this can be read


def answers(port: int) -> bool:
    with socket.socket() as trial:
        trial.settimeout(1)
        return trial.connect_ex(("127.0.0.1", port)) == 0


def is_meshy(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=5) as page:
            return b"<title>Meshy</title>" in page.read(5000)
    except (OSError, ValueError):
        return False


def running_copy(port: int) -> dict:
    """Which copy answers there: its version and folder. Older ones do not say."""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/running", timeout=5) as answer:
            return json.loads(answer.read(5000))
    except (OSError, ValueError):
        return {}


def give_up(*words: str) -> None:
    """For someone with nobody to ask: what is wrong, and what to do, in plain words."""
    print("\n" + "\n".join(words) + "\n", flush=True)
    sys.exit(1)


def check_history(path: Path) -> None:
    """A PC that loses power can damage a file. Say so, rather than fail with a riddle."""
    if not path.exists():
        return
    try:
        with sqlite3.connect(path) as history:
            sound = history.execute("PRAGMA quick_check(1)").fetchone()[0] == "ok"
        history.close()
    except sqlite3.DatabaseError:
        sound = False
    if not sound:
        give_up(
            f"The message history is damaged: {path}",
            f"Rename that file to {path.stem}-old{path.suffix} and start Meshy again.",
            "Your people and groups are safe on the radio. The access code will be new.",
        )


def open_when_ready(port: int) -> None:
    for _ in range(120):
        if answers(port):
            webbrowser.open(f"http://localhost:{port}/")
            return
        time.sleep(0.5)


def main() -> None:
    parser = argparse.ArgumentParser(prog="meshy")
    parser.add_argument("--config", type=Path, default=Path("config.toml"))
    parser.add_argument("--host", help="use this address instead of the one in the config")
    parser.add_argument("--port", type=int, help="use this port instead of the one in the config")
    parser.add_argument("--fake-radio", action="store_true", help="never touch the real radio")
    parser.add_argument("--open", action="store_true", help="open the page in a browser")
    args = parser.parse_args()

    # Only Meshy's own notes: the radio library's could contain messages or keys.
    logging.basicConfig(format="%(asctime)s %(levelname)s %(message)s", datefmt="%Y-%m-%d %H:%M:%S")
    logging.getLogger("meshy").setLevel(logging.INFO)

    try:
        config = load(args.config)
    except FileNotFoundError:
        give_up(f"{args.config} is missing.", "Copy config.example.toml to that name.")
    except (tomllib.TOMLDecodeError, ValueError, UnicodeDecodeError) as error:
        give_up(
            f"{args.config} has a mistake: {error}",
            "Rename it to config-old.toml and start again. Meshy makes a new one.",
        )
    if args.fake_radio:
        config = replace(config, radio=replace(config.radio, transport="fake"))
    # One process, one worker: the radio accepts one owner.
    host, port = args.host or config.web.host, args.port or config.web.port
    if answers(port):
        if not is_meshy(port):
            give_up(
                f"Another program on this computer uses port {port}.",
                "Restart the computer, or write another number after port in config.toml.",
            )
        other = running_copy(port)
        if other.get("folder") == str(Path.cwd()):
            print("\nMeshy is already running, in another window. Its page is opening.\n")
        else:
            which = f": version {other['version']}, in {other['folder']}" if other else ""
            print(f"\nAnother copy of Meshy is already running on this computer{which}.")
            print("Its page is opening now, and not that of this copy.")
            print("To use this one, close the window of the other. Then start this one again.\n")
        if args.open:  # started twice: show the copy that is already running
            webbrowser.open(f"http://localhost:{port}/")
        sys.exit(ALREADY_RUNNING)
    check_history(database_path(config))
    if args.open and "MESHY_UPDATED" not in os.environ:
        threading.Thread(target=open_when_ready, args=(port,), daemon=True).start()
    # Do not wait for open pages when stopping: their live connections never end.
    uvicorn.run(
        create_app(config, welcome=(host, port)),
        host=host,
        port=port,
        timeout_graceful_shutdown=3,
        access_log=False,  # every request would bury the notes that matter
    )


if __name__ == "__main__":
    main()
