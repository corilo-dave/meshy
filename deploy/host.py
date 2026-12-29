"""Runs and updates the copies of Meshy on the PC. Standard library only.

    host.py run ENV        keep ENV's server running (started at sign-in)
    host.py deploy ENV     install the code in this checkout and switch to it
    host.py rollback ENV   go back to the release before this one
    host.py pause ENV      stop the server, which also frees the radio
    host.py resume ENV     start it again
    host.py status         show what is running

ENV is "staging" or "production". Each has its own folder, settings and
history under C:\\ProgramData\\Meshy (or MESHY_HOME):

    config.toml    settings; deployments never change it
    data/          message history; deployments never change it
    current        the release that should be running
    previous       the release before it
    releases/      one folder per release, with its own Python packages
    server.log     output of the server

A deployment only writes files. "run" watches `current` and does the restart,
so the deployment does not need rights over the server's process.
"""

import argparse
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import tomllib
import urllib.request
from pathlib import Path

HOME = Path(
    os.environ.get("MESHY_HOME")
    or Path(os.environ.get("PROGRAMDATA", Path.home())) / "Meshy"
)
ENVIRONMENTS = ("staging", "production")
WINDOWS = os.name == "nt"
KEEP_RELEASES = 5
START_TIMEOUT = float(os.environ.get("MESHY_START_TIMEOUT", 60))
MAX_LOG_BYTES = 5_000_000
# Never send requests for this PC through a proxy.
LOCAL = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class DeployError(Exception):
    pass


def read(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8").strip()
    except FileNotFoundError:
        return ""


def write(path: Path, text: str) -> None:
    """Replace a file in one step, so a reader never sees half of it."""
    temporary = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    temporary.write_text(text, encoding="utf-8")
    for attempt in range(20):
        try:
            os.replace(temporary, path)
            return
        except PermissionError:  # Windows, while another process has it open
            if attempt == 19:
                raise
            time.sleep(0.1)


def python_in(release: Path) -> Path:
    return release / "venv" / ("Scripts/python.exe" if WINDOWS else "bin/python")


def server(release: Path, config: Path, *extra: str) -> list[str]:
    return [str(python_in(release)), "-m", "meshy", "--config", str(config), *extra]


def start(command: list[str], release: Path, cwd: Path, log) -> subprocess.Popen:
    return subprocess.Popen(
        command,
        cwd=cwd,
        env={**os.environ, "PYTHONPATH": str(release), "PYTHONUNBUFFERED": "1"},
        stdin=subprocess.DEVNULL,
        stdout=log,
        stderr=subprocess.STDOUT,
        creationflags=subprocess.CREATE_NO_WINDOW if WINDOWS else 0,
    )


def stop(process: subprocess.Popen) -> None:
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def health(port: int) -> dict | None:
    try:
        with LOCAL.open(f"http://127.0.0.1:{port}/healthz", timeout=2) as response:
            return json.load(response)
    except (OSError, ValueError):
        return None


def port_of(folder: Path) -> int:
    settings = tomllib.loads((folder / "config.toml").read_text(encoding="utf-8"))
    return settings.get("web", {}).get("port", 8000)


def wait_for(port: int, version: str, process: subprocess.Popen | None = None) -> bool:
    deadline = time.monotonic() + START_TIMEOUT
    while time.monotonic() < deadline:
        if (health(port) or {}).get("version") == version:
            return True
        if process and process.poll() is not None:
            return False
        time.sleep(0.5)
    return False


# --- run: the long-lived process, one for each environment ---


def run(folder: Path) -> None:
    child, running, started, delay, retry_at = None, "", 0.0, 1, 0.0
    log_path = folder / "server.log"
    try:
        while True:
            write(folder / "heartbeat", str(time.time()))
            wanted = "" if (folder / "paused").exists() else read(folder / "current")
            if child and child.poll() is not None:
                # It stopped by itself. Try again, more slowly each time.
                delay = 1 if time.monotonic() - started > 60 else min(delay * 2, 30)
                retry_at, child = time.monotonic() + delay, None
            if wanted != running:
                if child:
                    stop(child)
                child, running, delay, retry_at = None, wanted, 1, 0.0
            if running and not child and time.monotonic() >= retry_at:
                if log_path.exists() and log_path.stat().st_size > MAX_LOG_BYTES:
                    os.replace(log_path, log_path.with_suffix(".old.log"))
                release = folder / "releases" / running
                with log_path.open("ab") as log:
                    log.write(f"--- starting {running} at {time.ctime()}\n".encode())
                    log.flush()
                    started = time.monotonic()
                    try:
                        child = start(
                            server(release, folder / "config.toml"), release, folder, log
                        )
                    except OSError as error:
                        log.write(f"could not start: {error}\n".encode())
                        delay = min(delay * 2, 30)
                        retry_at = time.monotonic() + delay
            time.sleep(0.5)
    finally:
        if child:
            stop(child)


def is_supervised(folder: Path) -> bool:
    beat = read(folder / "heartbeat")
    return bool(beat) and time.time() - float(beat) < 15


# --- deploy ---


def install(source: Path, release: Path, version: str) -> None:
    if (release / "READY").exists():
        print(f"Release {version} is already installed")
        return
    if release.exists():
        shutil.rmtree(release)  # left over from an interrupted deployment
    release.mkdir(parents=True)
    ignore = shutil.ignore_patterns("__pycache__")
    shutil.copytree(source / "meshy", release / "meshy", ignore=ignore)
    shutil.copy2(source / "requirements.txt", release)
    write(release / "VERSION", version)
    print("Installing the Python packages", flush=True)
    subprocess.run([sys.executable, "-m", "venv", str(release / "venv")], check=True)
    subprocess.run(
        [str(python_in(release)), "-m", "pip", "install", "--quiet",
         "--disable-pip-version-check", "-r", str(release / "requirements.txt")],
        check=True,
    )


def try_out(folder: Path, release: Path, version: str) -> None:
    """Start the release beside the live one: spare port, fake radio, empty data."""
    with socket.socket() as spare:
        spare.bind(("127.0.0.1", 0))
        port = spare.getsockname()[1]
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as scratch:
        config = Path(scratch) / "config.toml"
        shutil.copy2(folder / "config.toml", config)
        output = Path(scratch) / "output.log"
        with output.open("wb") as log:
            command = server(
                release, config, "--host", "127.0.0.1", "--port", str(port), "--fake-radio"
            )
            process = start(command, release, Path(scratch), log)
            try:
                healthy = wait_for(port, version, process)
            finally:
                stop(process)
        if not healthy:
            print(output.read_text(encoding="utf-8", errors="replace"))
            raise DeployError("The new release does not start. Nothing was changed.")


def switch(folder: Path, version: str) -> None:
    """Make a release the running one, or go back if it does not come up."""
    before = read(folder / "current")
    write(folder / "current", version)
    if (folder / "paused").exists():
        print("This environment is paused. The release starts when you resume it.")
    elif not wait_for(port_of(folder), version):
        if before and before != version:
            write(folder / "current", before)
            back = wait_for(port_of(folder), before)
            result = f"{before} is running again" if back else f"{before} did not start either"
        else:
            result = "There was no earlier release to go back to"
        raise DeployError(f"{version} did not come up. {result}. See {folder / 'server.log'}")
    if before != version:
        write(folder / "previous", before)


def prune(folder: Path) -> None:
    keep = {read(folder / "current"), read(folder / "previous")}
    releases = [r for r in (folder / "releases").iterdir() if r.name not in keep]
    releases.sort(key=lambda r: r.stat().st_mtime, reverse=True)
    for old in releases[max(KEEP_RELEASES - len(keep), 0):]:
        shutil.rmtree(old, ignore_errors=True)


def deploy(folder: Path, source: Path, version: str) -> None:
    if not re.fullmatch(r"[0-9A-Za-z][0-9A-Za-z._-]*", version):
        raise DeployError(f"Not a usable version name: {version!r}")
    if not is_supervised(folder):
        raise DeployError(
            f"Nothing is keeping {folder.name} running on this PC. Sign in to Windows "
            "(or run deploy\\setup-pc.ps1 if this is a new PC), then run this job again."
        )
    release = folder / "releases" / version
    install(source, release, version)
    try_out(folder, release, version)
    write(release / "READY", "")
    switch(folder, version)
    prune(folder)
    print(f"{folder.name} now has {version}")


def rollback(folder: Path) -> None:
    previous = read(folder / "previous")
    if not previous:
        raise DeployError("There is no earlier release to go back to.")
    switch(folder, previous)
    print(f"{folder.name} is back on {previous}")


def status() -> None:
    for name in ENVIRONMENTS:
        folder = HOME / name
        if not (folder / "config.toml").exists():
            print(f"{name}: not set up")
            continue
        port = port_of(folder)
        answer = health(port)
        if answer:
            state = f"running {answer['version']}, radio: {answer['transport']}"
        elif (folder / "paused").exists():
            state = "paused"
        else:
            state = "not running"
        print(f"{name}: {state}, port {port}")


def main() -> int:
    parser = argparse.ArgumentParser(prog="host.py")
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("run", "deploy", "rollback", "pause", "resume"):
        command = commands.add_parser(name)
        command.add_argument("environment", choices=ENVIRONMENTS)
        if name == "deploy":
            command.add_argument("--source", type=Path, default=Path(__file__).parent.parent)
            command.add_argument("--version", required=True)
    commands.add_parser("status")
    args = parser.parse_args()

    if args.command == "status":
        status()
        return 0
    folder = HOME / args.environment
    if not (folder / "config.toml").exists():
        print(f"{folder} is not set up. Run deploy\\setup-pc.ps1 first.", file=sys.stderr)
        return 1
    try:
        if args.command == "run":
            run(folder)
        elif args.command == "deploy":
            deploy(folder, args.source.resolve(), args.version)
        elif args.command == "rollback":
            rollback(folder)
        elif args.command == "pause":
            (folder / "paused").touch()
        else:
            (folder / "paused").unlink(missing_ok=True)
    except (DeployError, subprocess.CalledProcessError) as error:
        print(f"Failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
