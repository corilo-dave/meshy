"""Whether somebody's radio is there: asking theirs, and letting one's circle ask ours.

MeshCore calls it a telemetry request. The other radio answers by itself, with its battery and
whatever else its owner allows. Radios only answer people they have marked, or nobody, or everyone.
Meshy marks the owner's circle, if the owner wants that, and only for the battery. A radio that may
not answer stays silent, just like one that is off. So no answer says nothing about a person.
"""

import asyncio
import json
import logging
import time
from typing import TYPE_CHECKING

from .errors import Refused
from .radio import MAY_CHECK, RadioError, RadioLost

if TYPE_CHECKING:
    from .service import ChatService

log = logging.getLogger("meshy")
OWN_CHANNEL = 1  # of the radio itself. Other channels are sensors on it
ONLY_MARKED = 1  # the firmware's word for "whoever is marked": 0 is nobody, 2 is everyone


class Checks:
    def __init__(self, chat: "ChatService"):
        self.chat = chat
        self.db = chat.db
        self._asking: set[str] = set()
        self._silent: dict[str, int] = {}  # when it last gave no answer, by public key
        self._marking = asyncio.Lock()

    # Asking theirs

    def ask(self, key: str) -> None:
        person = self.db.contact(key)
        if not person or person["type"] != 1:
            raise Refused("not_found", "Your radio does not know that one.", 404)
        if not self.chat.connected or not self.chat.tasks:
            raise Refused("offline", "The radio is offline. Try again when it is back.", 503)
        if key in self._asking:
            raise Refused("busy", "Still waiting for its last answer.", 409)
        self._asking.add(key)
        self._silent.pop(key, None)
        self._changed()
        self.chat.tasks.create_task(self._ask(person))

    async def _ask(self, person: dict) -> None:
        key = person["public_key"]
        try:
            answer = await self.chat.devices.request(person, "request_telemetry")
            own = [r for r in answer.readings if r["channel"] == OWN_CHANNEL]
            self.db.save_readings(key, [r for r in own if r["type"] in ("voltage", "gps")])
        except (TimeoutError, RadioError):
            self._silent[key] = int(time.time())
        finally:
            self._asking.discard(key)
            self._changed()

    def _changed(self) -> None:
        self.chat.people_changed()

    def of(self, key: str, readings: list[dict] | None = None) -> dict:
        """What is known of one radio: the last answer, and whether a later try got none."""
        if readings is None:
            readings = self.db.latest_readings(key)
        found = {r["type"]: r for r in readings}
        last = next(iter(found.values()), None)
        place = found["gps"]["value"] if "gps" in found else {}
        where = [place.get("latitude"), place.get("longitude")]
        return {
            "asking": key in self._asking,
            "silent_at": self._silent.get(key),
            "at": last["at"] if last else None,
            "battery": found["voltage"]["value"] if "voltage" in found else None,
            "position": where if all(where) else None,
        }

    # Letting them ask ours

    @property
    def allowed(self) -> bool:
        """The MeshCore app can change it, too. So the radio has the last word."""
        info = self.chat.info
        return bool(self.db.get("circle_checks") and info and info.answers == ONLY_MARKED)

    async def allow(self, on: bool) -> None:
        await self.chat.ask("set_answers", on, tries=2)
        self.db.set("circle_checks", "yes" if on else "")
        self.chat.info = await self.chat.ask("read_info", tries=2)
        self.chat.publish("radio", self.chat.radio_state())
        self.soon()

    def soon(self) -> None:
        """After the circle, the contacts or the choice changed."""
        if self.chat.connected and self.chat.tasks:
            self.chat.tasks.create_task(self._mark())

    def _circle(self) -> set[str]:
        """Everybody in it whom the radio knows, also those who were heard in one of its groups."""
        from .groups import Groups  # which needs the service, and that needs this

        people = [p for node in Groups(self.chat).circles()["mine"] for p in node["people"]]
        return {p["public_key"] for p in people if p["in"]} - {None}

    async def _mark(self) -> None:
        """Only takes back what Meshy gave: the owner may have marked others in the MeshCore app."""
        async with self._marking:
            ours = set(json.loads(self.db.get("circle_checks_given") or "[]"))
            wanted = self._circle() if self.allowed else set()
            marks = {c.public_key: bool(c.flags & MAY_CHECK) for c in self.chat.contacts}
            jobs = [(key, True) for key in wanted if marks.get(key) is False]
            jobs += [(key, False) for key in ours - wanted if marks.get(key)]
            for key, on in jobs:
                try:
                    await self.chat.command("mark_contact", key, on)
                except RadioError as error:
                    log.warning("Could not change who may check this radio: %s", error)
                    continue
                except RadioLost:
                    return  # it is done again once the radio is back
                ours = ours | {key} if on else ours - {key}
                self.db.set("circle_checks_given", json.dumps(sorted(ours)))
            if jobs:
                await self.chat.refresh_contacts()
