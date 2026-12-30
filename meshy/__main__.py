"""Start the server: python -m meshy --config config.toml"""

import argparse
import logging
from dataclasses import replace
from pathlib import Path

import uvicorn

from .config import load
from .web import create_app


def main() -> None:
    parser = argparse.ArgumentParser(prog="meshy")
    parser.add_argument("--config", type=Path, default=Path("config.toml"))
    parser.add_argument("--host", help="use this address instead of the one in the config")
    parser.add_argument("--port", type=int, help="use this port instead of the one in the config")
    parser.add_argument("--fake-radio", action="store_true", help="never touch the real radio")
    args = parser.parse_args()

    # Only Meshy's own notes: the radio library's could contain messages or keys.
    logging.basicConfig(format="%(asctime)s %(levelname)s %(message)s", datefmt="%Y-%m-%d %H:%M:%S")
    logging.getLogger("meshy").setLevel(logging.INFO)

    config = load(args.config)
    if args.fake_radio:
        config = replace(config, radio=replace(config.radio, transport="fake"))
    # One process, one worker: the radio accepts one owner.
    host, port = args.host or config.web.host, args.port or config.web.port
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
