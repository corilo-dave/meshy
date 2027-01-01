"""Builds the download: a folder with Meshy and its own Python, as one ZIP for Windows, or as
one .tar.gz for Linux, on the same kind of processor as this one.

    python -m tools.package

It needs the internet. GitHub does this: see .github/workflows/package.yml.
Only files that are in the repository go in, so no message, key or access code can.
MESHY_VERSION is the name that its settings page shows.
"""

import hashlib
import io
import os
import platform
import shutil
import struct
import subprocess
import sys
import tarfile
import urllib.request
import zipfile
from datetime import date
from pathlib import Path

ROOT = Path(__file__).parent.parent
BUILD = ROOT / "dist"
PYTHON = "3.13.17"
PYTHON_SHA256 = "9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38"
# What a household needs. Tests and the owner's notes stay behind.
FILES = ("meshy", "tools/get_maps.py", "help.txt", "README.md", "LICENSE", "config.example.toml")
WINDOWS_FILES = (*FILES, "start.bat", "allow-phones.bat")
LINUX_FILES = (*FILES, "start.sh", "install.sh", "launcher.py")
STANDALONE = "https://github.com/astral-sh/python-build-standalone/releases/download"
LINUX_BUILD = "20261215"
LINUX_PYTHON = "3.13.18"
LINUX_SHA256 = {
    "x86_64": "ff74eb4cbfedf13968cb04545b4626bbcd1c05bf976f7dbaa625cb5143ef44b7",
    "aarch64": "6ba18019c976442543df14609e3c8d32943a85dff417900cea3fc9290a61748d",
}


def tracked(files: tuple[str, ...] = WINDOWS_FILES) -> list[str]:
    listed = subprocess.run(
        ["git", "ls-files", "-z", *files], cwd=ROOT, check=True, capture_output=True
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


def add_icon(folder: Path) -> None:
    """For the shortcut. An .ico file is a short header and then, since Windows Vista, a PNG."""
    picture = (ROOT / "meshy" / "static" / "icon.png").read_bytes()
    width, height = struct.unpack(">II", picture[16:24])
    sizes = (width % 256, height % 256)  # 0 means 256
    header = struct.pack("<HHH", 0, 1, 1)
    header += struct.pack("<BBBBHHII", *sizes, 0, 0, 1, 32, len(picture), 22)
    (folder / "meshy.ico").write_bytes(header + picture)


def add_linux_python(folder: Path) -> None:
    """One that runs from any folder, with what Meshy needs inside. It comes from the project that
    also supplies the Python of uv, because python.org has none for Linux."""
    name = f"cpython-{LINUX_PYTHON}+{LINUX_BUILD}-{platform.machine()}-unknown-linux-gnu"
    url = f"{STANDALONE}/{LINUX_BUILD}/{name}-install_only_stripped.tar.gz".replace("+", "%2B")
    with urllib.request.urlopen(url, timeout=300) as response:
        content = response.read()
    if hashlib.sha256(content).hexdigest() != LINUX_SHA256[platform.machine()]:
        raise SystemExit("The Python download is not the expected one.")
    with tarfile.open(fileobj=io.BytesIO(content)) as archive:
        archive.extractall(folder.parent, filter="data")  # its folder is called python, too
    version = ".".join(LINUX_PYTHON.split(".")[:2])
    library = folder / "lib" / f"python{version}"
    pip = [str(folder / "bin" / "python3"), "-m", "pip", "install", "--quiet"]
    pip += ["--disable-pip-version-check", "--target", str(library / "site-packages")]
    pip += ["--only-binary=:all:", "--no-compile", "--python-version", version]
    # Nothing that needs a newer system than Debian 10 or Ubuntu 20.04
    for age in ("manylinux_2_28", "manylinux_2_17", "manylinux2014", "manylinux_2_5", "manylinux1"):
        pip += ["--platform", f"{age}_{platform.machine()}"]
    subprocess.run([*pip, "-r", str(ROOT / "requirements.txt")], check=True)
    for part in ("idlelib", "tkinter", "turtledemo", "ensurepip", "test", "lib2to3"):
        shutil.rmtree(library / part, ignore_errors=True)
    for part in ("include", "share"):
        shutil.rmtree(folder / part, ignore_errors=True)
    for cache in folder.rglob("__pycache__"):
        shutil.rmtree(cache, ignore_errors=True)


def main() -> None:
    windows = sys.platform == "win32"
    if not windows and (sys.platform != "linux" or platform.machine() not in LINUX_SHA256):
        raise SystemExit("Build this on Windows, or on 64-bit Linux: each makes its own download.")
    shutil.rmtree(BUILD, ignore_errors=True)
    folder = BUILD / "Meshy"
    for name in tracked(WINDOWS_FILES if windows else LINUX_FILES):
        (folder / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / name, folder / name)
        if name.endswith(".sh"):
            (folder / name).chmod(0o755)
    name = os.environ.get("MESHY_VERSION") or f"Own build, {date.today()}"
    (folder / "meshy" / "VERSION.txt").write_text(name + "\n", "utf-8")
    if windows:
        add_python(folder / "python")
        add_icon(folder)
        print(shutil.make_archive(str(BUILD / "Meshy-Windows"), "zip", BUILD, "Meshy"))
        return
    add_linux_python(folder / "python")
    kind = {"aarch64": "arm64"}.get(platform.machine(), platform.machine())
    # A tar file keeps the links, and what may be run. A ZIP would lose both.
    print(shutil.make_archive(str(BUILD / f"Meshy-Linux-{kind}"), "gztar", BUILD, "Meshy"))


if __name__ == "__main__":
    main()
