"""Weather shared by itself, from a sensor. Everyone nearby shares the airtime, so this only
runs after the owner turned it on, at most once an hour, and never tries again early."""

import logging
import time

from . import bulletins
from .devices import SENSOR
from .errors import Refused
from .radio import RadioError

log = logging.getLogger("meshy")


class Automatic:
    def __init__(self, chat):
        self.chat = chat
        self.db = chat.db

    def overview(self) -> list[dict]:
        now = int(time.time())
        rows = []
        for job in self.db.automatic():
            device = self.db.contact(job["public_key"])
            chat = self.db.conversation(job["conversation_id"])
            rows.append(
                {
                    **job,
                    "sensor": device["name"] if device else "A removed sensor",
                    "chat": chat["title"] if chat else "",
                    "next_at": max(now, (job["tried_at"] or 0) + job["every"] * 3600),
                }
            )
        return rows

    def start(
        self,
        key: str,
        conversation: str,
        place: str,
        every: int,
        position: tuple[float, float] | None,
    ) -> None:
        device = self.db.contact(key)
        if not device or device["type"] != SENSOR or not self.db.login(key):
            raise Refused("no_sensor", "Log in to the sensor first.", 409)
        if not self.chat.conversation(conversation)["can_send"]:
            raise Refused("read_only", "You cannot write there.", 409)
        example = bulletins.write("weather", place, {"temperature": 0}, every, every, position)
        if not bulletins.read(example):
            raise Refused("bad_report", "Say where the sensor is.")
        self.db.save_automatic(key, conversation, place, every, position)
        self.chat.publish("services", {})

    def stop(self, id: int) -> None:
        self.db.delete_automatic(id)
        self.chat.publish("services", {})

    async def run_due(self) -> None:
        """Called every minute while the radio is connected."""
        now = int(time.time())
        for job in self.db.automatic():
            if now - (job["tried_at"] or 0) < job["every"] * 3600:
                continue
            # Noted first, so that a failure waits for its next turn like a success.
            self.db.tried_automatic(job["id"], now, None)
            try:
                await self._share(job)
            except (Refused, RadioError, TimeoutError) as error:
                problem = getattr(error, "message", "The sensor did not answer.")
                log.warning("An automatic report was not sent: %s", problem)
                self.db.tried_automatic(job["id"], now, problem)
            self.chat.publish("services", {})

    async def _share(self, job: dict) -> None:
        readings = await self.chat.devices.measure(job["public_key"])
        values = bulletins.weather_from(readings)
        if not values:
            raise Refused("no_weather", "The sensor measures no outside temperature.")
        if job["id"] not in [other["id"] for other in self.db.automatic()]:
            return  # stopped while the sensor was answering
        every = job["every"]
        # It holds for two turns, so that one lost message leaves no gap.
        text = bulletins.write("weather", job["place"], values, every * 2, every, job["position"])
        self.chat.report(job["conversation_id"], f"automatic-{time.time_ns()}", text)
