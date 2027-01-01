"""What this PC can tell about itself, for "Check everything". Nothing here needs the
internet, and nothing is sent anywhere."""

import ctypes
import json
import shutil
import sys
import time
from pathlib import Path

from .db import Database


class _PowerStatus(ctypes.Structure):
    _fields_ = [
        ("plugged", ctypes.c_ubyte),
        ("flags", ctypes.c_ubyte),
        ("percent", ctypes.c_ubyte),
        ("saver", ctypes.c_ubyte),
        ("seconds_left", ctypes.c_ulong),
        ("seconds_full", ctypes.c_ulong),
    ]


def power() -> dict | None:
    """Whether the PC is plugged in, and its battery. None if it has no battery, or if this
    system cannot say."""
    if sys.platform == "linux":
        return linux_power(Path("/sys/class/power_supply"))
    if sys.platform != "win32":
        return None
    status = _PowerStatus()
    if not ctypes.windll.kernel32.GetSystemPowerStatus(ctypes.byref(status)):
        return None
    if status.flags & 128 or status.percent > 100 or status.plugged > 1:
        return None
    return {"plugged": status.plugged == 1, "percent": status.percent}


def linux_power(folder: Path) -> dict | None:
    """The battery of a laptop. A mouse or a phone on the cable has one too, and says so."""

    def read(file: Path) -> str:
        try:
            return file.read_text().strip()
        except OSError:
            return ""

    found = sorted(folder.glob("*"))
    mains = [read(one / "online") for one in found if read(one / "type") in ("Mains", "USB")]
    for one in found:
        percent = read(one / "capacity")
        if read(one / "type") == "Battery" and read(one / "scope") != "Device":
            if percent.isdigit() and int(percent) <= 100:
                plugged = "1" in mains or read(one / "status") in ("Charging", "Full")
                return {"plugged": plugged, "percent": int(percent)}
    return None


def _backup(db: Database) -> dict | None:
    """When the radio was last saved to a file, and how many groups are new since."""
    saved = json.loads(db.get("backup") or "null")
    if not saved:
        return None
    now = [c["id"] for c in db.active_channels()]
    return {"at": saved["at"], "new_groups": len(set(now) - set(saved["channels"]))}


def overview(db: Database, folder: Path, started: int, phones: list[str]) -> dict:
    day_ago = int(time.time()) - 24 * 3600
    return {
        "started_at": started,
        "power": power(),
        "free_mb": shutil.disk_usage(folder).free // 1_000_000,
        # Open to phones at all, and on a network where they could reach it. The last
        # address is only a name, which is there without any network.
        "open_to_phones": bool(phones),
        "network": len(phones) > 1,
        "backup": _backup(db),
        "waiting": db.count_sent("queued", day_ago),
        "failed": db.count_sent("failed", day_ago),
    }
