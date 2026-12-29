"""Deploys real copies of the server with deploy/host.py. Takes about a minute."""

import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import pytest

ROOT = Path(__file__).parent.parent
HOST = ROOT / "deploy" / "host.py"
LOCAL = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class Pc:
    """A pretend PC with staging set up in a temporary folder."""

    def __init__(self, folder: Path):
        with socket.socket() as spare:
            spare.bind(("127.0.0.1", 0))
            self.port = spare.getsockname()[1]
        self.home = folder / "home"
        self.staging = self.home / "staging"
        self.staging.mkdir(parents=True)
        config = (ROOT / "deploy" / "staging.toml").read_text(encoding="utf-8")
        config = config.replace("8001", str(self.port)).replace("0.0.0.0", "127.0.0.1")
        (self.staging / "config.toml").write_text(config, encoding="utf-8")
        self.source = folder / "source"
        self.source.mkdir()
        shutil.copytree(ROOT / "meshy", self.source / "meshy")
        shutil.copy2(ROOT / "requirements.txt", self.source)
        self.env = {**os.environ, "MESHY_HOME": str(self.home), "MESHY_START_TIMEOUT": "20"}

    def host(self, *args: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, str(HOST), *args], env=self.env, capture_output=True, text=True
        )

    def deploy(self, version: str) -> subprocess.CompletedProcess:
        return self.host("deploy", "staging", "--source", str(self.source), "--version", version)

    def health(self) -> dict | None:
        try:
            with LOCAL.open(f"http://127.0.0.1:{self.port}/healthz", timeout=2) as response:
                return json.load(response)
        except OSError:
            return None

    def wait(self, version: str | None) -> bool:
        for _ in range(60):
            if (self.health() or {}).get("version") == version:
                return True
            time.sleep(0.5)
        return False


@pytest.fixture
def pc(tmp_path):
    return Pc(tmp_path)


def test_refuses_when_nothing_would_run_it(pc):
    result = pc.deploy("one")
    assert result.returncode == 1
    assert "Sign in to Windows" in result.stderr


def test_life_of_a_deployment(pc):
    supervisor = subprocess.Popen([sys.executable, str(HOST), "run", "staging"], env=pc.env)
    try:
        for _ in range(40):
            if (pc.staging / "heartbeat").exists():
                break
            time.sleep(0.25)

        first = pc.deploy("one")
        assert first.returncode == 0, first.stdout + first.stderr
        assert pc.health()["environment"] == "staging"
        assert pc.health()["transport"] == "fake"
        (pc.staging / "data").mkdir(exist_ok=True)
        (pc.staging / "data" / "meshy.db").write_text("history")

        # A release that cannot start never replaces the running one.
        main = pc.source / "meshy" / "__main__.py"
        good = main.read_text(encoding="utf-8")
        pid = pc.health()["pid"]
        main.write_text("raise SystemExit('broken')\n", encoding="utf-8")
        broken = pc.deploy("two")
        assert broken.returncode == 1
        assert "Nothing was changed" in broken.stderr
        assert pc.health()["pid"] == pid

        # One that passes its trial but fails for real is undone.
        main.write_text(
            "import sys\nif '--fake-radio' not in sys.argv: raise SystemExit('no radio')\n" + good,
            encoding="utf-8",
        )
        undone = pc.deploy("three")
        assert undone.returncode == 1
        assert "one is running again" in undone.stderr
        assert pc.health()["version"] == "one"

        # A good update, then back again. History survives both.
        main.write_text(good, encoding="utf-8")
        update = pc.deploy("four")
        assert update.returncode == 0, update.stdout + update.stderr
        assert pc.health()["version"] == "four"
        assert pc.host("rollback", "staging").returncode == 0
        assert pc.health()["version"] == "one"
        assert (pc.staging / "data" / "meshy.db").read_text() == "history"

        # Pausing stops the server, which frees the radio.
        pc.host("pause", "staging")
        assert pc.wait(None)
        assert "staging: paused" in pc.host("status").stdout
        pc.host("resume", "staging")
        assert pc.wait("one")
    finally:
        supervisor.terminate()
        supervisor.wait(timeout=20)
        # Windows ends the supervisor without a chance to stop its server.
        left = pc.health()
        if left:
            os.kill(left["pid"], 9)
