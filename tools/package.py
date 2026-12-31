"""Builds the download: a folder with Meshy and its own Python, as one ZIP for Windows.

    python -m tools.package

It needs the internet, and runs on Windows. GitHub does this: see .github/workflows/package.yml.
Only files that are in the repository go in, so no message, key or access code can.
MESHY_VERSION is the name that its settings page shows.
"""

import hashlib
import io
import os
import shutil
import subprocess
import sys
import urllib.request
import zipfile
from datetime import date
from pathlib import Path

ROOT = Path(__file__).parent.parent
BUILD = ROOT / "dist"
PYTHON = "3.13.17"
PYTHON_SHA256 = "9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38"
# What a household needs. Tests and the owner's notes stay behind.
FILES = ("meshy", "tools/get_maps.py", "start.bat", "allow-phones.bat", "get-maps.bat")
FILES += ("help.txt", "README.md", "LICENSE", "config.example.toml")


def tracked() -> list[str]:
    listed = subprocess.run(
        ["git", "ls-files", "-z", *FILES], cwd=ROOT, check=True, capture_output=True
    )
    return [name for name in listed.stdout.decode().split("\0") if name]


def add_python(folder: Path) -> None:
    url = f"https://www.python.org/ftp/python/{PYTHON}/python-{PYTHON}-embed-amd64.zip"
    with urllib.request.urlopen(url, timeout=300) as response:
        content = response.read()
    if hashlib.sha256(content).hexdigest() != PYTHON_SHA256:
        raise SystemExit("The Python download is not the expected one.")
    zipfile.ZipFile(io.BytesIO(content)).extractall(folder)
    short = "".join(PYTHON.split(".")[:2])
    # Where this Python looks for code. ".." is the folder that holds Meshy.
    lines = (f"python{short}.zip", ".", "packages", "..")
    (folder / f"python{short}._pth").write_text("\n".join(lines) + "\n")
    version = ".".join(PYTHON.split(".")[:2])
    pip = [sys.executable, "-m", "pip", "install", "--quiet", "--disable-pip-version-check"]
    pip += ["--target", str(folder / "packages"), "--only-binary=:all:", "--no-compile"]
    pip += ["--platform", "win_amd64", "--python-version", version]
    subprocess.run([*pip, "-r", str(ROOT / "requirements.txt")], check=True)


def main() -> None:
    if sys.platform != "win32":
        raise SystemExit("Build this on Windows: the Bluetooth parts depend on it.")
    shutil.rmtree(BUILD, ignore_errors=True)
    folder = BUILD / "Meshy"
    for name in tracked():
        (folder / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / name, folder / name)
    name = os.environ.get("MESHY_VERSION") or f"Own build, {date.today()}"
    (folder / "meshy" / "VERSION.txt").write_text(name + "\n", "utf-8")
    add_python(folder / "python")
    print(shutil.make_archive(str(BUILD / "Meshy-Windows"), "zip", BUILD, "Meshy"))


if __name__ == "__main__":
    main()
