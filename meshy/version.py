"""Which Meshy this is, for the settings page.

A download carries its name in VERSION.txt, which tools/package.py writes. A copy of the
repository has none, so there it is the branch and the last commit.
"""

import functools
import subprocess
from pathlib import Path

HERE = Path(__file__).parent


def _git(*words: str) -> str:
    try:
        done = subprocess.run(["git", *words], cwd=HERE, capture_output=True, timeout=5)
    except (OSError, subprocess.TimeoutExpired):  # git may not be there
        return ""
    return done.stdout.decode(errors="replace").strip() if done.returncode == 0 else ""


def read_version(folder: Path = HERE) -> str:
    file = folder / "VERSION.txt"
    if file.is_file():
        return file.read_text("utf-8").strip()
    commit = _git("log", "-1", "--format=%cs, %h")
    if not commit:
        return "Unknown version"
    branch = _git("branch", "--show-current") or "no branch"
    changed = ", with changes" if _git("status", "--porcelain") else ""
    return f"Project folder: {branch}, {commit}{changed}"


@functools.cache
def version() -> str:
    """As it was at the start: the files may change while it runs."""
    return read_version()
