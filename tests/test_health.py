"""Help for someone with nobody to ask: what can be checked, and failing in plain words."""

import os
import re
import socket
import subprocess
import sys
from pathlib import Path

import pytest

from meshy import health

ROOT = Path(__file__).parent.parent


def test_the_pc_checks_itself(client_factory):
    with client_factory() as client:
        found = client.get("/api/health").json()
        assert found["free_mb"] > 0 and found["waiting"] == 0 and found["open_to_phones"]
        assert found["power"] is None or 0 <= found["power"]["percent"] <= 100
        client.cookies.clear()
        assert client.get("/api/health").status_code == 401


def test_power_never_fails():
    assert health.power() is None or set(health.power()) == {"plugged", "percent"}


def start(folder, *more):
    done = subprocess.run(
        [sys.executable, "-m", "meshy", "--fake-radio", *more],
        cwd=folder,
        env={**os.environ, "PYTHONPATH": str(ROOT), "PYTHONUTF8": "1"},
        capture_output=True,
        text=True,
        timeout=60,
    )
    return done.returncode, done.stdout + done.stderr


@pytest.mark.parametrize(
    ("text", "words"),
    [
        (None, "config.toml is missing"),
        ("[web\nport = 1", "config.toml has a mistake"),
        ("[web]\nprot = 1", "Unknown setting in [web]: prot"),
    ],
)
def test_a_broken_setting_is_explained(tmp_path, text, words):
    if text:
        (tmp_path / "config.toml").write_text(text)
    code, said = start(tmp_path)
    assert code == 1 and words in said and "Traceback" not in said


def test_a_damaged_history_is_explained(tmp_path):
    (tmp_path / "config.toml").write_text('[web]\nhost = "127.0.0.1"\nport = 1\n')
    (tmp_path / "data").mkdir()
    (tmp_path / "data" / "meshy-fake.db").write_bytes(b"not a database at all" * 500)
    code, said = start(tmp_path)
    assert code == 1 and "history is damaged" in said and "Traceback" not in said


def test_another_program_on_the_port_is_explained(tmp_path):
    with socket.socket() as other:
        other.bind(("127.0.0.1", 0))
        other.listen()
        port = other.getsockname()[1]
        (tmp_path / "config.toml").write_text(f'[web]\nhost = "127.0.0.1"\nport = {port}\n')
        code, said = start(tmp_path)
    assert code == 1 and "Another program" in said


def test_help_never_leads_to_a_missing_page():
    pages = [ROOT / "meshy" / "static" / f"{name}.js" for name in ("setup", "guide")]
    guide = "\n".join(page.read_text("utf-8") for page in pages)
    steps = set(re.findall(r"^  (\w+): (?:\{$|[A-Z_]+,)", guide, re.M))
    others = [ROOT / "meshy" / "static" / f"{n}.js" for n in ("app", "simple", "home")]
    text = guide + "".join(file.read_text("utf-8") for file in others)
    named = set(re.findall(r'(?:guideTo|showGuide)\("(\w+)"', text))
    named |= set(re.findall(r'add\([^;]*?, "(\w+)"(?:, "[^"]+")?\);', guide))
    assert named and named <= steps, named - steps


def test_help_works_offline():
    text = (ROOT / "help.txt").read_text("utf-8")
    assert text.isascii()  # Notepad shows it right on any Windows
    assert set(re.findall(r"https?://[^\s/]+", text)) <= {
        "http://localhost:8080",
        "http://192.168.",
        "http://10.",
    }


def test_the_battery_of_a_linux_laptop(tmp_path):
    def add(name, **about):
        (tmp_path / name).mkdir()
        for key, value in about.items():
            (tmp_path / name / key).write_text(f"{value}\n")

    add("AC", type="Mains", online=0)
    add("hid-mouse", type="Battery", scope="Device", capacity=5, status="Discharging")
    assert health.linux_power(tmp_path) is None
    add("BAT0", type="Battery", capacity=71, status="Discharging")
    assert health.linux_power(tmp_path) == {"plugged": False, "percent": 71}
    (tmp_path / "AC" / "online").write_text("1")
    assert health.linux_power(tmp_path) == {"plugged": True, "percent": 71}
