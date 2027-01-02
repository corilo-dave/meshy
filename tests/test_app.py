import json
import os
import re
import socket
import subprocess
import sys
import time
from collections import Counter
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from meshy import __main__ as program
from meshy import config, web
from meshy.regions import REGIONS
from meshy.web import create_app

ROOT = Path(__file__).parent.parent
STATIC = ROOT / "meshy" / "static"


def client():
    return TestClient(create_app(config.Config()))


def test_example_config():
    loaded = config.load(ROOT / "config.example.toml")
    assert (loaded.radio.transport, loaded.web.port) == ("ask", 8080)


def test_the_real_program_starts(tmp_path):
    """With the command in the README, and never the real radio."""
    (tmp_path / "config.toml").write_text('[radio]\ntransport = "ble"\n[web]\nhost = "127.0.0.1"\n')
    with socket.socket() as free:
        free.bind(("127.0.0.1", 0))
        port = free.getsockname()[1]
    program = [sys.executable, "-m", "meshy", "--fake-radio", "--port", str(port)]
    env = {**os.environ, "PYTHONPATH": str(ROOT), "PYTHONUTF8": "1"}
    said, log = "", tmp_path / "output.txt"
    with log.open("w") as output:
        running = subprocess.Popen(program, cwd=tmp_path, env=env, stdout=output, stderr=output)
        try:
            for _ in range(150):
                time.sleep(0.2)
                said = log.read_text(encoding="utf-8")
                if "INFO Connected to Demo radio" in said:
                    break
            assert "INFO Connected to Demo radio" in said and "Access code: " in said
            assert "Meshy" in httpx.get(f"http://127.0.0.1:{port}/", trust_env=False).text
        finally:
            running.kill()
            running.wait()


@pytest.mark.parametrize(
    "text", ['[radio]\ntransport = "wifi"', "[web]\nprot = 1", '[web]\nport = "80"', "colour = 1"]
)
def test_bad_config_is_refused(tmp_path, text):
    file = tmp_path / "config.toml"
    file.write_text(text)
    with pytest.raises(ValueError):
        config.load(file)


def test_page_is_served():
    response = client().get("/")
    assert response.status_code == 200
    assert "Meshy" in response.text
    assert client().get("/static/app.css").status_code == 200


def test_a_changed_page_has_another_version(tmp_path):
    (tmp_path / "app.js").write_text("one")
    before = web.Pages(tmp_path)
    assert web.Pages(tmp_path).version == before.version
    (tmp_path / "app.js").write_text("two")
    assert web.Pages(tmp_path).version != before.version


def test_a_running_copy_keeps_the_page_it_started_with(tmp_path, monkeypatch):
    monkeypatch.setattr(web, "STATIC", tmp_path)
    (tmp_path / "index.html").write_text("Meshy")
    (tmp_path / "app.js").write_text("one")
    running = client()
    (tmp_path / "app.js").write_text("two, which needs a newer server")
    first = running.get("/static/app.js")
    assert first.text == "one" and first.headers["content-type"].startswith("text/javascript")
    again = running.get("/static/app.js", headers={"If-None-Match": first.headers["etag"]})
    assert again.status_code == 304
    for outside in ("../web.py", "%2e%2e/web.py", "none.js"):
        assert running.get(f"/static/{outside}").status_code == 404


def test_a_browser_keeps_the_page_for_when_the_pc_is_off(tmp_path, monkeypatch):
    monkeypatch.setattr(web, "STATIC", tmp_path)
    (tmp_path / "index.html").write_text('<html lang="en"><script src="/static/app.js"></script>')
    (tmp_path / "card.html").write_text("Meshy")
    (tmp_path / "app.js").write_text("one")
    running = client()
    version = running.get("/page").text
    page = running.get("/")
    assert "max-age=2592000" in page.headers["cache-control"]
    assert f'data-page="{version}"' in page.text and f'"/static/app.js?v={version}"' in page.text
    assert "immutable" in running.get(f"/static/app.js?v={version}").headers["cache-control"]
    # An old page that asks for its files must not keep the new ones under their old address.
    assert running.get("/static/app.js?v=old").headers["cache-control"] == "no-store"
    assert running.get("/page").headers["cache-control"] == "no-store"
    assert running.get("/card").headers["cache-control"] == "no-cache"  # it shows the access code


def test_docs_pages_are_off():
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client().get(path).status_code == 404


def test_map_data_is_shipped():
    land = json.loads((STATIC / "land.json").read_text(encoding="utf-8"))
    west, south, east, north = land["box"]
    assert west < east and south < north
    assert land["shapes"]


OUTSIDE_PLACES = {
    "WEB_PAGE": "https://corilo-dave.github.io/meshy/",
    "REPOSITORY": "https://github.com/corilo-dave/meshy",
    "FLASHER": "https://flasher.meshcore.io",
}
OUTSIDE = r'<a href="https://[^"]+" target="_blank" rel="noopener noreferrer">'


def test_pages_use_no_other_host():
    # The vendored map libraries mention addresses in messages. The content security
    # policy, tested in test_web.py, stops every page from loading anything elsewhere.
    for file in STATIC.glob("*"):
        if file.suffix in {".html", ".css", ".js"}:
            text = file.read_text(encoding="utf-8")
            # Links to press and codes to scan, never loaded
            for name, address in OUTSIDE_PLACES.items():
                text = text.replace(f'const {name} = "{address}";', "")
            text = re.sub(OUTSIDE, "<a>", text)
            assert not re.search(r"(https?:)?//[a-z0-9-]+\.[a-z]", text), file.name


def test_page_files_do_not_share_names():
    """They load into one page, so a function with the same name would replace the other."""
    found = {}
    index = (STATIC / "index.html").read_text(encoding="utf-8")
    for file in re.findall(r'<script src="/static/(\w+\.js)"', index):
        script = (STATIC / file).read_text(encoding="utf-8")
        for name in re.findall(r"^(?:async )?(?:function|const|let|class) (\w+)", script, re.M):
            assert name not in found, f"{name} is in both {found.get(name)} and {file}"
            found[name] = file
    assert len(found) > 100


def test_nothing_on_the_page_is_left_over():
    """Every function and value is used somewhere, and every element that is asked for exists."""
    index = (STATIC / "index.html").read_text(encoding="utf-8")
    files = re.findall(r'<script src="/static/(\w+\.js)"', index)
    scripts = "\n".join((STATIC / file).read_text(encoding="utf-8") for file in files)
    code = re.sub(r"/\*.*?\*/|^\s*//[^\n]*|(?<=[;{}),]) //[^\n]*", "", scripts, flags=re.S | re.M)
    words = Counter(re.findall(r"[\w$]+", code))
    names = re.findall(r"^(?:async )?(?:function|const|let|class) (\w+)", code, re.M)
    assert [name for name in names if words[name] < 2] == []
    ids = set(re.findall(r'\bid="([\w-]+)"', index)) | set(re.findall(r'\bid: "([\w-]+)"', scripts))
    assert set(re.findall(r'\$\("([\w-]+)"\)', code)) - ids == set()


def test_every_step_of_the_guide_has_a_name_of_its_own():
    """Of two steps with one name, the later one would silently win."""
    guide = (STATIC / "guide.js").read_text(encoding="utf-8")
    radio = (STATIC / "setup.js").read_text(encoding="utf-8")
    found = guide[guide.index("const STEPS") :] + radio[radio.index("const RADIO_STEPS") :]
    names = re.findall(r"^  (\w+): \{$", found, re.M)
    assert len(names) > 30 and len(names) == len(set(names))


def test_a_second_copy_says_which_one_is_running(tmp_path, monkeypatch, capsys):
    monkeypatch.chdir(tmp_path)
    (tmp_path / "config.toml").write_text("")
    monkeypatch.setattr(sys, "argv", ["meshy"])
    monkeypatch.setattr(program, "answers", lambda port: True)
    monkeypatch.setattr(program, "is_meshy", lambda port: True)
    for other, words in (
        ({"version": "1", "folder": "C:\\Other"}, "version 1, in C:\\Other"),
        ({"version": "1", "folder": str(tmp_path)}, "in another window"),
        ({}, "Another copy"),  # an older one
    ):
        monkeypatch.setattr(program, "running_copy", lambda port, other=other: other)
        with pytest.raises(SystemExit) as end:
            program.main()
        assert end.value.code == program.ALREADY_RUNNING
        assert words in capsys.readouterr().out
    # start.bat keeps the window open for that number, before it looks for any other problem.
    script = (ROOT / "start.bat").read_text("utf-8")
    assert script.index(f"if errorlevel {program.ALREADY_RUNNING} (") < script.index("because of")


def test_only_this_pc_hears_which_copy_runs():
    app = create_app(config.Config())
    assert TestClient(app).get("/api/running").status_code == 409
    here = TestClient(app, client=("127.0.0.1", 5000)).get("/api/running").json()
    assert here["folder"] == str(Path.cwd()) and here["version"]


def test_the_regions_that_a_town_suggests_exist():
    script = (STATIC / "area.js").read_text(encoding="utf-8")
    part = script[script.index("const REGIONS_OF") : script.index("const oneOf")]
    # Not the states that it compares with
    part = re.sub(r'=== "[^"]+"|\["South Australia", "Western Australia"\]', "", part)
    named = set(re.findall(r'"([^"]+)"', part))
    assert len(named) > 15 and named <= {region.title for region in REGIONS}


def test_every_part_that_a_script_names_is_there():
    """A button that was taken out must not leave a line that stops the whole page."""
    index = (STATIC / "index.html").read_text("utf-8")
    files = re.findall(r'<script src="/static/(\w+\.js)"', index)
    scripts = "".join((STATIC / file).read_text("utf-8") for file in files)
    there = set(re.findall(r'\bid="([\w-]+)"', index))
    there |= set(re.findall(r'\bid: "([\w-]+)"', scripts))
    assert not set(re.findall(r'\$\("([\w-]+)"\)', scripts)) - there


def test_only_one_file_knows_where_one_is():
    """Each part did it in its own way once, and the phone's back gesture opened old pages."""
    own = re.compile(
        r"history\.(push|replace)State|history\.go|onpopstate|sheetsBelow|dataset\.at\b"
        r"|\$\(\"sheet\"\)\.(close|show)\(|toggle\(\"(on-me|on-page|map-wide)\""
    )
    index = (STATIC / "index.html").read_text(encoding="utf-8")
    for name in re.findall(r'src="/static/(\w+)\.js"', index):
        if name in ("nav", "theme"):  # the theme is there before anything else
            continue
        script = (STATIC / f"{name}.js").read_text(encoding="utf-8")
        if name == "app":  # the access code goes out of the address
            script = script.replace(
                'if (given || !location.hash) history.replaceState(null, "", "/");', ""
            )
        assert not own.search(script), name
