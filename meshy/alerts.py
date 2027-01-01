"""An alarm for an alert or a call for help, so that nobody has to be looking at the screen.

An alarm is rare and serious. Its sender turns it on for one message or bulletin to their circle,
whatever it is about: no label or kind sounds one by itself (signs.py). And a home only sounds it
for whoever is in its own circle, in person or by a group (circle.py).

The PC that runs Meshy sounds it by itself, with no page open: it is the one device that is
always on. Pages that are open show it and sound it too. It stops when someone at home says
that they saw it, when its sender takes it back or writes OK or CLEAR, or after a while.
"""

import asyncio
import logging
import sys
import time
from collections.abc import Callable
from pathlib import Path

from . import bulletins, signs
from .db import Database

log = logging.getLogger("meshy")

SOUND = Path(__file__).parent / "static" / "alarm.wav"
MINUTES = 3  # unless the home chose another, from 1 to 5. The page keeps showing it after that.
TRY_FOR = 4
TWICE = 15 * 60  # seconds in which the same words from the same radio are one alarm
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
        self._came: dict[tuple, tuple] = {}  # radio and words: through which chat, and when
        self._end: asyncio.TimerHandle | None = None

    @property
    def minutes(self) -> int:
        return int(self.home.get("alert_minutes") or MINUTES)

    def overview(self) -> dict:
        return {
            "calls": list(self.calls.values()),
            "sound": self.home.get("alert_sound") != "no",
            "can_sound": self.play is not None,
            "minutes": self.minutes,
        }

    def hear(
        self, message: dict, conversation: dict, in_circle: Callable[[], bool], radio: str = ""
    ) -> None:
        """Every message that comes in. Only one's own circle can set it off. `radio` is its
        sender's, because the same alarm can come through a group and in private."""
        found = self._read(message, radio)
        if not found:
            return
        key, over, facts = found
        id = conversation["id"]
        key = (id, *key)
        if over:
            here = {key}
            if any(one[1:] == key[1:] for one in self.calls) and in_circle():
                here |= {one for one in self.calls if one[1:] == key[1:]}  # the other ways it came
            self._loud -= here
            if [one for one in here if self.calls.pop(one, None)]:
                if not self.calls:
                    self._sound(False)
                self._changed()
            return
        if time.time() - message["sender_ts"] > TOO_OLD or not in_circle():
            return
        twin = (radio, message["text"])
        way, at = self._came.get(twin, (id, 0))
        if way != id and abs(message["sender_ts"] - at) < TWICE:
            return  # one alarm for whoever is in the sender's circle twice
        self._came[twin] = (id, message["sender_ts"])
        if key in self._loud and key not in self.calls:
            return  # an update of an alert that someone here has seen
        was = (message["service"] or {}).get("values", {}).get("was", "")
        for old in [one for one in self._loud if was and one[:3] == key[:3]]:
            if old[-1].endswith(f", {was.casefold()}"):  # the same alert under another name
                self._loud.discard(old)
                self._loud.add(key)
                if not self.calls.pop(old, None):
                    return  # someone here has seen it
        if facts["kind"] != "alert":  # a private message may be without a name
            who = facts["from"] or conversation["title"]
            facts = {**facts, "from": who, "title": facts["title"].format(who)}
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
            self._sound(True, self.minutes * 60)
        self._changed()

    @staticmethod
    def _read(message: dict, radio: str = "") -> tuple[tuple, bool, dict] | None:
        """What it is, whether it is over, and what to show."""
        report = message["service"]
        if report and report["kind"] == "alert" and not report.get("receipt"):
            sender = message["sender_name"] or ""
            key = ("alert", sender or radio, bulletins.name_of(report).casefold())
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
            return ("alert", message["sender_name"] or radio, name), True, {}
        found = signs.parse(message["text"])
        if not found:
            return None
        kind, name, loud = found
        over = kind in ("ok", "clear") and not loud
        if not (over or loud):
            return None
        name = name or message["sender_name"] or ""
        word = signs.LABELS.get(kind, "")
        title = "{} needs help" if kind == "help" else "Message from {}" + (word and f": {word}")
        words = {"kind": "help" if kind == "help" else "alarm", "title": title}
        return ("help", name or radio), over, {**words, "text": message["text"], "from": name}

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

    def set_minutes(self, minutes: int) -> None:
        self.home.set("alert_minutes", str(minutes))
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
