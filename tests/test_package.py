"""The download that others get."""

import subprocess

from tools import package


def test_only_public_files_go_in():
    names = package.tracked()
    assert {"start.bat", "allow-phones.bat", "help.txt"} <= set(names)
    assert "meshy/__main__.py" in names and "meshy/static/index.html" in names
    assert not [n for n in names if n == "config.toml" or n.startswith(("data", "tests"))]
    ignored = subprocess.run(
        ["git", "check-ignore", "config.toml", "data/meshy.db", "dist/Meshy-Windows.zip"],
        cwd=package.ROOT,
        capture_output=True,
        text=True,
    )
    assert len(ignored.stdout.split()) == 3


def test_each_system_gets_its_own_files():
    linux = package.tracked(package.LINUX_FILES)
    assert {"start.sh", "install.sh", "launcher.py"} <= set(linux)
    assert not [n for n in linux if n.endswith(".bat")]
    assert not [n for n in package.tracked() if n.endswith(".sh") or n == "launcher.py"]
