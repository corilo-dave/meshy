"""Start the server: python -m meshy --config config.toml"""

import argparse
import logging
import socket
import threading
import time
import webbrowser
from dataclasses import replace
from pathlib import Path

import uvicorn

from .config import load
from .web import create_app


def answers(port: int) -> bool:
    with socket.socket() as trial:
        trial.settimeout(1)
        return trial.connect_ex(("127.0.0.1", port)) == 0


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

    config = load(args.config)
    if args.fake_radio:
        config = replace(config, radio=replace(config.radio, transport="fake"))
    # One process, one worker: the radio accepts one owner.
    host, port = args.host or config.web.host, args.port or config.web.port
    if args.open:
        if answers(port):  # started twice: show the copy that is already running
            print("Meshy is already running. Opening its page.")
            webbrowser.open(f"http://localhost:{port}/")
            return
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
