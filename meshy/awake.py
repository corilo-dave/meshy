"""Keeps the PC from going to sleep while Meshy runs, because then no alarm would sound.

Only while it is plugged in. On battery, a modern Windows PC ignores such a wish after about
five minutes, so there the page warns instead of promising anything. The screen may turn off, and
closing the lid or pressing the power button still does what the owner set in Windows.
"""

import asyncio
import ctypes
import logging
import sys
from collections.abc import Callable
from typing import Protocol

from .db import Database

log = logging.getLogger("meshy")

LOOK_EVERY = 20  # seconds: the plug can be pulled at any time


class Power(Protocol):
    def plugged_in(self) -> bool: ...

    def hold(self, awake: bool) -> bool:
        """True if Windows agreed."""


class WindowsPower:
    """`powercfg /requests` shows the wish, and why."""

    REASON = "Meshy is listening for messages and alarms"
    SYSTEM_REQUIRED = 1

    def __init__(self):
        from ctypes import wintypes

        class Detailed(ctypes.Structure):
            _fields_ = (
                ("module", wintypes.HMODULE),
                ("id", wintypes.ULONG),
                ("count", wintypes.ULONG),
                ("strings", ctypes.POINTER(wintypes.LPWSTR)),
            )

        class Reason(ctypes.Union):
            _fields_ = (("detailed", Detailed), ("simple", wintypes.LPWSTR))

        class Context(ctypes.Structure):
            _fields_ = (
                ("version", wintypes.ULONG),
                ("flags", wintypes.DWORD),
                ("reason", Reason),
            )

        class Status(ctypes.Structure):
            _fields_ = (
                ("ac_line", wintypes.BYTE),
                ("battery", wintypes.BYTE),
                ("percent", wintypes.BYTE),
                ("saver", wintypes.BYTE),
                ("left", wintypes.DWORD),
                ("full", wintypes.DWORD),
            )

        self._status = Status
        self._windows = ctypes.WinDLL("kernel32", use_last_error=True)
        self._windows.PowerCreateRequest.restype = wintypes.HANDLE
        self._windows.PowerCreateRequest.argtypes = (ctypes.POINTER(Context),)
        for call in (self._windows.PowerSetRequest, self._windows.PowerClearRequest):
            call.argtypes = (wintypes.HANDLE, ctypes.c_int)
        reason = Context(0, 1, Reason(simple=self.REASON))
        self._request = self._windows.PowerCreateRequest(ctypes.byref(reason))
        if self._request in (None, wintypes.HANDLE(-1).value):
            raise OSError(ctypes.get_last_error(), "Windows gave no power request")

    def plugged_in(self) -> bool:
        status = self._status()
        # 0 is battery, 1 is plugged in, and -1 not known: a desktop PC, most likely.
        known = self._windows.GetSystemPowerStatus(ctypes.byref(status))
        return not known or status.ac_line != 0

    def hold(self, awake: bool) -> bool:
        change = self._windows.PowerSetRequest if awake else self._windows.PowerClearRequest
        return bool(change(self._request, self.SYSTEM_REQUIRED))


def pc_power() -> Power | None:
    """None if Meshy does not know how to do it here."""
    if sys.platform != "win32":
        return None
    try:
        return WindowsPower()
    except (OSError, AttributeError) as error:
        log.warning("Meshy cannot keep this PC awake: %s", error)
        return None


class Awake:
    def __init__(self, home: Database, publish: Callable[[str, dict], None], power: Power | None):
        self.home = home
        self.publish = publish
        self.power = power
        self.holding = False
        self.plugged_in = True
        self._task: asyncio.Task | None = None

    def overview(self) -> dict:
        return {
            "can": self.power is not None,
            "wanted": self.home.get("keep_awake") != "no",
            "plugged_in": self.plugged_in,
            "holding": self.holding,
        }

    def look(self) -> None:
        """Does what is wanted now, and tells the pages if that changed anything."""
        if not self.power:
            return
        before = self.overview()
        self.plugged_in = self.power.plugged_in()
        want = self.overview()["wanted"] and self.plugged_in
        if want != self.holding:
            done = self.power.hold(want)
            if done:
                self.holding = want
            else:
                log.warning("Windows did not let Meshy keep this PC awake.")
        if self.overview() != before:
            self.publish("awake", self.overview())

    def set_wanted(self, wanted: bool) -> None:
        self.home.set("keep_awake", "yes" if wanted else "no")
        self.look()
        self.publish("awake", self.overview())

    def start(self) -> None:
        if self.power:
            self.look()
            self._task = asyncio.create_task(self._watch())

    async def _watch(self) -> None:
        while True:
            await asyncio.sleep(LOOK_EVERY)
            self.look()

    def close(self) -> None:
        if self._task:
            self._task.cancel()
        if self.power and self.holding:
            self.power.hold(False)
            self.holding = False
