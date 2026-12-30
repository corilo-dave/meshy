"""Room servers and sensors: radios that run by themselves. For the advanced level.

Both only talk to radios that logged in. An answer can take a minute over many repeaters,
and a wrong password gets no answer at all, so a request runs in the background and the
page is told when something changes. Nothing is asked again without the owner.
"""

import asyncio
import logging
import time

from .errors import Refused
from .radio import Login, RadioError, RadioLost, Telemetry

log = logging.getLogger("meshy")

ROOM, SENSOR = 3, 4
KINDS = {ROOM: "room", SENSOR: "sensor"}
ROOM_TEXT_BYTES = 150  # a room cuts longer posts without saying so
CAN_WRITE = 2  # roles: 0 guest, 1 read only, 2 read and write, 3 admin


class Devices:
    def __init__(self, chat):
        self.chat = chat
        self.db = chat.db
        self._doing: dict[str, str] = {}  # by public key: "login" or "readings"
        self._problems: dict[str, str] = {}
        self._waiting: dict[str, asyncio.Future] = {}
        self._early: dict[str, list] = {}  # answers that came before we knew their tag

    def overview(self) -> list[dict]:
        return [
            {
                **device,
                "kind": KINDS[device["type"]],
                "can_write": self.can_write(device["public_key"]),
                "doing": self._doing.get(device["public_key"]),
                "problem": self._problems.get(device["public_key"]),
            }
            for device in self.db.devices()
        ]

    def can_write(self, key: str) -> bool:
        login = self.db.login(key)
        contact = self.db.contact(key)
        room = contact is not None and contact["type"] == ROOM
        return room and login is not None and login["role"] >= CAN_WRITE

    def history(self, key: str) -> dict:
        self._device(key)
        return {"readings": self.db.readings(key)}

    def _device(self, key: str) -> dict:
        contact = self.db.contact(key)
        if not contact or contact["type"] not in KINDS:
            raise Refused("not_found", "Your radio does not know that room or sensor.", 404)
        return contact

    def _changed(self) -> None:
        self.chat.publish("devices", {"devices": self.overview()})

    # What the owner asks for

    def login(self, key: str, password: str | None) -> None:
        """Without a password, use the one that worked last time."""
        device = self._device(key)
        if password is None:
            saved = self.db.login(key)
            if not saved:
                raise Refused("no_password", "Log in with its password first.", 409)
            password = saved["password"]
        if len(password.encode()) > 15:
            raise Refused("bad_password", "A password has at most 15 letters.")
        self._start(key, "login", self._login(device, password))

    def ask_readings(self, key: str) -> None:
        self._start(key, "readings", self._read(self._device(key)))

    async def measure(self, key: str) -> list[dict]:
        """Ask for readings and wait for them. For a report that is shared by itself."""
        device = self._device(key)
        if key in self._doing:
            raise Refused("busy", "The sensor was busy.", 409)
        self._doing[key] = "readings"
        self._changed()
        try:
            return await self._read(device)
        finally:
            self._doing.pop(key, None)
            self._changed()

    def _start(self, key: str, what: str, work) -> None:
        if not self.chat.connected or not self.chat.tasks:
            work.close()
            raise Refused("offline", "The radio is offline. Try again when it is back.", 503)
        if key in self._doing:
            work.close()
            raise Refused("busy", "Still waiting for its last answer.", 409)
        self._doing[key] = what
        self._problems.pop(key, None)
        self._changed()
        self.chat.tasks.create_task(self._run(key, work))

    async def _run(self, key: str, work) -> None:
        try:
            await work
        except TimeoutError:
            self._problems[key] = "No answer. It may be out of reach, or the password is wrong."
        except Refused as error:
            self._problems[key] = error.message
        except RadioError:
            self._problems[key] = "The radio refused. Try again."
        except RadioLost:
            self._problems[key] = "The radio was disconnected."
            raise
        finally:
            self._doing.pop(key, None)
            self._changed()

    async def _ask(self, device: dict, command: str, *values, tag: str = ""):
        """Send, and wait without holding up other commands. If a known route brings no
        answer, it may be out of date, so the second try goes everywhere."""
        key = device["public_key"]
        for attempt in range(2):
            waiter = asyncio.get_running_loop().create_future()
            if tag:
                self._waiting[tag] = waiter
            sent = await self.chat.command(command, key, *values)
            own_tag = tag or sent.ack
            self._waiting[own_tag] = waiter
            if own_tag in self._early and not waiter.done():
                waiter.set_result(self._early.pop(own_tag)[1])
            try:
                return await asyncio.wait_for(waiter, sent.timeout * 1.5)
            except TimeoutError:
                if sent.flood or attempt:
                    raise
                await self.chat.command("reset_path", key)
            finally:
                self._waiting.pop(own_tag, None)

    async def _login(self, device: dict, password: str) -> None:
        key = device["public_key"]
        answer = await self._ask(device, "login", password, tag=f"login {key[:12]}")
        if answer.role is None:
            raise Refused("refused", "It did not accept that password.")
        self.db.save_login(key, password, answer.role)
        self.db.open_dm(device)
        self.chat.conversation_changed(f"dm-{key}")

    async def _read(self, device: dict) -> list[dict]:
        answer = await self._ask(device, "request_telemetry")
        if not answer.readings:
            raise Refused("nothing", "It answered, but shares no readings with you.")
        self.db.save_readings(device["public_key"], answer.readings)
        return list(answer.readings)

    # What the radio reports

    def on_login(self, login: Login) -> None:
        tag = f"login {login.prefix}"
        if not login.prefix:  # older firmware does not say who answered
            tag = next((t for t in self._waiting if t.startswith("login ")), tag)
        self._answer(tag, login)

    def on_telemetry(self, telemetry: Telemetry) -> None:
        self._answer(telemetry.tag, telemetry)

    def _answer(self, tag: str, value) -> None:
        waiter = self._waiting.get(tag)
        if waiter and not waiter.done():
            waiter.set_result(value)
        elif not waiter and not tag.startswith("login "):
            now = time.monotonic()
            self._early = {t: v for t, v in self._early.items() if now - v[0] < 60}
            self._early[tag] = (now, value)

    def lost(self) -> None:
        """The connection ended, and with it every request."""
        for waiter in self._waiting.values():
            waiter.cancel()
        self._waiting.clear()
        self._doing.clear()
