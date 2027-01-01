"""Tries the Linux download as somebody would have it, on a machine that may be thrown away:

    python tools/try_linux.py dist/Meshy-Linux-x86_64.tar.gz

GitHub runs this (.github/workflows/package.yml). It sets Meshy up as a service, really updates it
over its own page, gives it a version that does not start, kills it in the middle, and goes back
from a preview to a release. In the place of GitHub there is a small server here, so the copies that
it installs are changed in one thing: where they look for a new version.
"""

import hashlib
import http.cookiejar
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = "http://127.0.0.1:8099"
MESHY = "http://127.0.0.1:8080"
CODE = "246810"
releases: dict[str, dict] = {}
files: dict[str, Path] = {}
browser = urllib.request.build_opener(
    urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
)


class GitHub(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path in files:
            body = files[self.path].read_bytes()
        elif self.path in releases:
            body = json.dumps(releases[self.path]).encode()
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


def run(*words: str, check: bool = True) -> str:
    return subprocess.run(words, check=check, capture_output=True, text=True).stdout


def ask(method: str, path: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/json"}
    request = urllib.request.Request(MESHY + path, data, headers, method=method)
    with browser.open(request, timeout=10) as answer:
        return json.loads(answer.read() or b"{}")


def until(words: str, check, seconds: int = 180):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        try:
            if found := check():
                print(f"  ok: {words}", flush=True)
                return found
        except OSError:
            pass
        time.sleep(0.5)
    print(run("sudo", "journalctl", "-u", "meshy", "-n", "80", "-o", "cat", check=False))
    raise SystemExit(f"FAILED: {words}")


def running() -> str:
    return ask("GET", "/api/running")["version"]


def make(source: Path, version: str, preview: bool = False, spoil: str = "") -> None:
    """Puts a version on the pretend GitHub."""
    with tempfile.TemporaryDirectory() as scratch:
        folder = Path(scratch) / "Meshy"
        shutil.copytree(source, folder, symlinks=True)
        (folder / "meshy" / "VERSION.txt").write_text(version)
        if spoil:
            start = folder / "meshy" / "__main__.py"
            start.write_text(
                start.read_text().replace("def main() -> None:\n", f"def main():\n    {spoil}\n")
            )
        number = len(files)
        file = source.parent / f"{number}.tar.gz"
        with tarfile.open(file, "w:gz", compresslevel=1) as archive:
            archive.add(folder, "Meshy")
    files[f"/file/{number}"] = file
    kind = re.search(r"Linux-\w+", sys.argv[1])[0]
    asset = {
        "name": f"Meshy-{'Preview-' if preview else ''}{kind}.tar.gz",
        "size": file.stat().st_size,
        "digest": "sha256:" + hashlib.sha256(file.read_bytes()).hexdigest(),
        "browser_download_url": f"{HERE}/file/{number}",
    }
    path = "/releases/tags/preview" if preview else "/releases/latest"
    tag = "preview" if preview else f"v{version}"
    releases[path] = {"tag_name": tag, "name": version, "assets": [asset]}


def update(version: str, back: bool = False) -> None:
    found = ask("POST", "/api/update/look")
    if found["back" if back else "new"] != version:
        raise SystemExit(f"FAILED: it offers {found}, and not {version}")
    ask("POST", "/api/update/back" if back else "/api/update")


def main() -> None:
    threading.Thread(
        target=ThreadingHTTPServer(("", 8099), GitHub).serve_forever, daemon=True
    ).start()
    place = Path(tempfile.mkdtemp(prefix="try me "))  # with a space, as in "My Documents"
    with tarfile.open(sys.argv[1]) as archive:
        archive.extractall(place, filter="data")
    home = place / "Meshy"
    updates = home / "meshy" / "updates.py"
    text = updates.read_text()
    text = text.replace("https://api.github.com/repos/corilo-dave/meshy", HERE)
    text = text.replace('if not url.startswith("https://"):', "if False:")
    assert HERE in text and "if False:" in text
    updates.write_text(text)
    source = place / "source"
    shutil.copytree(home, source, symlinks=True)

    print("Setting it up as a service", flush=True)
    (home / "meshy" / "VERSION.txt").write_text("2027.01.01-1")
    config = (home / "config.example.toml").read_text()
    mine = config.replace('access_code = ""', f'access_code = "{CODE}"') + "# mine\n"
    (home / "config.toml").write_text(mine)
    print(subprocess.run([home / "install.sh"], check=True, capture_output=True, text=True).stdout)
    until("it runs", lambda: running() == "2027.01.01-1")
    main_one = run("systemctl", "show", "-p", "MainPID", "--value", "meshy").strip()
    owner = run("ps", "-o", "user=", "-p", main_one).split()
    assert owner and owner != ["root"], owner
    ask("POST", "/api/login", {"code": CODE})
    ask("PUT", "/api/area", {"name": "Kept", "lat": 1, "lon": 2})
    until("it can update itself", lambda: ask("GET", "/api/state")["update"]["can"])

    print("A crash", flush=True)
    run("sudo", "systemctl", "kill", "-s", "KILL", "meshy")
    time.sleep(1)
    until("it is back after a crash", lambda: running() == "2027.01.01-1")

    print("An update", flush=True)
    make(source, "2027.01.02-2")
    update("2027.01.02-2")
    until("the new version runs", lambda: running() == "2027.01.02-2")
    until("it was accepted", lambda: not (home / "update" / "stage").exists())
    until("what is left is tidied up", lambda: not (home / "update").exists())

    print("A version that does not start", flush=True)
    make(source, "2027.01.03-3", spoil="raise SystemExit(1)")
    update("2027.01.03-3")
    until("it was tried", lambda: (home / "update" / "failed").exists())
    until("the old version is back", lambda: running() == "2027.01.02-2")
    until("it says so", lambda: "did not start" in ask("GET", "/api/state")["update"]["problem"])

    print("The power goes while a new version starts", flush=True)
    make(source, "2027.01.04-4", spoil="time.sleep(15)")
    update("2027.01.04-4")
    stage = home / "update" / "stage"
    until("it is being tried", lambda: stage.exists() and "trying" in stage.read_text())
    run("sudo", "systemctl", "kill", "-s", "KILL", "meshy")
    until("it goes on after that", lambda: running() == "2027.01.04-4")

    print("The power goes while files are moved", flush=True)
    until("that one is settled", lambda: not (home / "update").exists())
    run("sudo", "systemctl", "stop", "meshy")
    old = home / "update" / "old"
    old.mkdir(parents=True)
    (home / "python").rename(old / "python")
    (home / "meshy").rename(old / "meshy")
    shutil.copytree(source / "meshy", home / "meshy")
    (home / "update" / "stage").write_text('{"stage": "swapping", "added": []}')
    run("sudo", "systemctl", "start", "meshy")
    until("the old version is whole again", lambda: running() == "2027.01.04-4")

    print("To a preview, and back", flush=True)
    time.sleep(20)  # for the tidying up after the start
    make(source, "Preview 2027.01.05-5", preview=True)
    ask("PUT", "/api/update/previews", {"marked": True})
    update("Preview 2027.01.05-5")
    until("the preview runs", lambda: running() == "Preview 2027.01.05-5")
    until("it is settled", lambda: not (home / "update").exists())
    ask("PUT", "/api/update/previews", {"marked": False})
    update("2027.01.04-4", back=True)
    until("the release is back", lambda: running() == "2027.01.04-4")

    print("What is mine", flush=True)
    assert (home / "config.toml").read_text() == mine
    assert ask("GET", "/api/state")["area"]["name"] == "Kept"
    print("  ok: settings and history are as they were", flush=True)
    for words in (["-c", "pass"], ["-c", "import meshy.__main__"]):
        began = time.monotonic()
        subprocess.run([home / "python" / "bin" / "python3", *words], check=True, cwd=home)
        print(f"  {words[1]}: {time.monotonic() - began:.1f} s", flush=True)
    probe = "import faulthandler, runpy, sys; faulthandler.dump_traceback_later(3, exit=True);"
    probe += "sys.argv = ['meshy']; runpy.run_module('meshy', run_name='__main__')"
    python = home / "python" / "bin" / "python3"
    print(subprocess.run([python, "-c", probe], cwd=home, capture_output=True, text=True).stderr)
    second = subprocess.run([home / "start.sh"], capture_output=True, text=True, timeout=60)
    assert second.returncode == 3 and "already running" in second.stdout, second
    print("  ok: a second start says that it runs already", flush=True)
    subprocess.run([home / "install.sh", "--remove"], check=True, env={**os.environ})
    assert "meshy" not in run("systemctl", "list-unit-files", "meshy.service", check=False)
    assert (home / "data" / "meshy.db").exists()
    print("All of it works.", flush=True)


if __name__ == "__main__":
    main()
