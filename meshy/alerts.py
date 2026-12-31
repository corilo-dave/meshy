"""An alarm for an alert or a call for help, so that nobody has to be looking at the screen.

An alert is a bulletin of the most serious kind, and can be about anything. A call for help is a
check-in (emergency.py). Both sound the same alarm.

The PC that runs Meshy sounds it by itself, with no page open: it is the one device that is
always on. Pages that are open show it and sound it too. It stops when someone at home says
that they saw it, when its sender takes it back or writes OK, or after a while.
"""

import asyncio
import logging
import sys
import time
from collections.abc import Callable
from pathlib import Path

from . import bulletins
from .db import Database
from .emergency import read_check_in

log = logging.getLogger("meshy")

SOUND = Path(__file__).parent / "static" / "alarm.wav"
SOUND_FOR = 5 * 60  # seconds. The page keeps showing it after that.
TRY_FOR = 4
TOO_OLD = 24 * 3600  # it waited on the radio while Meshy was off


def pc_speaker() -> Callable[[bool], None] | None:
    """Starts or stops the sound on this PC. None if Meshy does not know how."""
    if sys.platform != "win32":
        return None
    import winsound

    def play(on: bool) -> None:
        try:
            if on:
                how = winsound.SND_FILENAME | winsound.SND_ASYNC | winsound.SND_LOOP
                winsound.PlaySound(str(SOUND), how | winsound.SND_NODEFAULT)
            else:
                winsound.PlaySound(None, 0)
        except RuntimeError as error:  # no speaker, for example
            log.warning("The alarm could not sound on this PC: %s", error)

    return play


class Alerts:
    def __init__(
        self,
        home: Database,
        publish: Callable[[str, dict], None],
        play: Callable[[bool], None] | None,
    ):
        self.home = home
        self.publish = publish
        self.play = play
        self.calls: dict[tuple, dict] = {}  # by chat, and who or what it is
        self._loud: set[tuple] = set()  # what already sounded, so that an update does not
        self._end: asyncio.TimerHandle | None = None

    def overview(self) -> dict:
        return {
            "calls": list(self.calls.values()),
            "sound": self.home.get("alert_sound") != "no",
            "can_sound": self.play is not None,
        }

    def hear(self, message: dict, conversation: dict, target: str | None) -> None:
        """Every message that comes in. In an open channel strangers could set it off, so
        that only counts if the owner's own check-ins go there."""
        found = self._read(message)
        if not found:
            return
        key, over, facts = found
        id = conversation["id"]
        key = (id, *key)
        if over:
            self._loud.discard(key)
            if self.calls.pop(key, None):
                if not self.calls:
                    self._sound(False)
                self._changed()
            return
        known = conversation["kind"] == "dm" or conversation["channel_kind"] == "private"
        if not (known or id == target) or time.time() - message["sender_ts"] > TOO_OLD:
            return
        if key in self._loud and key not in self.calls:
            return  # an update of an alert that someone here has seen
        was = (message["service"] or {}).get("values", {}).get("was", "")
        for old in [one for one in self._loud if was and one[:3] == key[:3]]:
            if old[-1].endswith(f", {was.casefold()}"):  # the same alert under another name
                self._loud.discard(old)
                self._loud.add(key)
                if not self.calls.pop(old, None):
                    return  # someone here has seen it
        if facts["kind"] == "help" and not facts["from"]:  # a private message without a name
            facts = {**facts, "from": conversation["title"]}
            facts["title"] = f"{facts['from']} needs help"
        new = key not in self._loud
        self._loud.add(key)
        self.calls[key] = {
            **facts,
            "id": message["id"],
            "conversation_id": id,
            "chat": conversation["title"],
            "at": message["created_at"],
        }
        log.warning("An alert came in.")  # not from whom, or what it says
        if new:
            self._sound(True, SOUND_FOR)
        self._changed()

    @staticmethod
    def _read(message: dict) -> tuple[tuple, bool, dict] | None:
        """What it is, whether it is over, and what to show."""
        report = message["service"]
        if report and report["kind"] == "alert" and not report.get("receipt"):
            sender = message["sender_name"] or ""
            key = ("alert", sender, bulletins.name_of(report).casefold())
            if report["withdrawn"]:
                return key, True, {}
            values = report["values"]
            place = report["place"] if report["place"] not in bulletins.NO_PLACE else ""
            words = ", ".join(filter(None, (place, values["note"])))
            title = f"Alert: {values['title']}"
            return key, False, {"kind": "alert", "title": title, "text": words, "from": sender}
        if bulletins.is_report(report) and report["kind"] == "notice":
            # Its sender turned the alarm off. For any other notice there is nothing to end.
            name = bulletins.name_of(report).casefold()
            return ("alert", message["sender_name"] or "", name), True, {}
        check_in = read_check_in(message["text"])
        if not check_in or check_in[0] in ("test", "heads"):
            return None
        kind, name = check_in
        name = name or message["sender_name"] or ""
        words = {"kind": "help", "title": f"{name} needs help", "text": message["text"]}
        return ("help", name), kind == "ok", {**words, "from": name}

    def seen(self) -> None:
        """Someone at home saw it. Nobody else is told."""
        self.calls.clear()
        # Another call for help from the same person counts again. A new version of an alert
        # that someone saw does not.
        self._loud = {key for key in self._loud if key[1] == "alert"}
        self._sound(False)
        self._changed()

    def set_sound(self, on: bool) -> None:
        self.home.set("alert_sound", "yes" if on else "no")
        if not on:
            self._sound(False)
        self._changed()

    def try_it(self) -> None:
        if self.play and not self.calls:
            self._start(TRY_FOR)

    def close(self) -> None:
        self._sound(False)

    def _changed(self) -> None:
        self.publish("alert", self.overview())

    def _sound(self, on: bool, seconds: float = 0) -> None:
        if on and self.play and self.home.get("alert_sound") != "no":
            self._start(seconds)
        elif not on and self._end:
            self._end.cancel()
            self._end = None
            self.play(False)

    def _start(self, seconds: float) -> None:
        if self._end:
            self._end.cancel()
        self.play(True)
        self._end = asyncio.get_running_loop().call_later(seconds, self._sound, False)
