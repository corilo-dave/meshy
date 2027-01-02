"""Room servers, sensors and repeaters: radios that run by themselves. For the advanced level.

All only talk to radios that logged in. An answer can take a minute over many repeaters,
and a wrong password gets no answer at all, so a request runs in the background and the
page is told when something changes. Nothing is asked again without the owner.

A repeater or room with its admin password takes commands as text. What could put it out of reach
for good is left out on purpose: its frequency, its password, and switching it off.
"""

import asyncio
import contextlib
import logging
import re
import secrets
import time

from .errors import Refused
from .radio import Answer, Login, RadioError, RadioLost, Telemetry

log = logging.getLogger("meshy")

REPEATER, ROOM, SENSOR = 2, 3, 4
KINDS = {REPEATER: "repeater", ROOM: "room", SENSOR: "sensor"}
ADMIN = 3
HEARD_FOR = 7 * 86400  # seconds that a repeater counts as heard by another
ROOM_TEXT_BYTES = 150  # a room cuts longer posts without saying so
MANAGED = (REPEATER, ROOM)
ROOM_JOBS = ("guest", "readonly")
CAN_WRITE = 2  # roles: 0 guest, 1 read only, 2 read and write, 3 admin


class Devices:
    def __init__(self, chat):
        self.chat = chat
        self.db = chat.db
        self._doing: dict[str, str] = {}  # by public key: "login" or "readings"
        self._problems: dict[str, str] = {}
        self._waiting: dict[str, asyncio.Future] = {}
        self._news: dict[str, str] = {}  # what the last job did
        self._stamp = 0
        self._early: dict[str, list] = {}  # answers that came before we knew their tag

    def overview(self) -> list[dict]:
        return [
            {
                **device,
                "kind": KINDS[device["type"]],
                "can_write": self.can_write(device["public_key"]),
                "doing": self._doing.get(device["public_key"]),
                "problem": self._problems.get(device["public_key"]),
                "news": self._news.get(device["public_key"]),
            }
            for device in self._listed()
        ]

    def _listed(self) -> list[dict]:
        rows = self.db.devices()
        known = {row["public_key"] for row in rows}
        # A repeater that we are logging in to, or that did not answer
        for key in [*self._doing, *self._problems]:
            contact = self.db.contact(key) if key not in known else None
            if contact and contact["type"] == REPEATER:
                known.add(key)
                rows.append({**contact, "role": None, "logged_in_at": None, "latest": []})
                rows[-1]["facts"] = {}
        return rows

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
            raise Refused("not_found", "Your radio does not know that one.", 404)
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

    def forget(self, key: str) -> None:
        self._device(key)
        self.db.forget_login(key)
        self._problems.pop(key, None)
        self._news.pop(key, None)
        self._changed()
        if self.db.conversation(f"dm-{key}"):
            self.chat.conversation_changed(f"dm-{key}")  # one can no longer write there

    def manage(self, key: str, job: str, value: str) -> None:
        """One job on a repeater or room that the owner is an admin of."""
        device = self._device(key)
        login = self.db.login(key)
        kind = KINDS[device["type"]]
        if device["type"] not in MANAGED or not login:
            raise Refused("no_login", f"Log in to the {kind} first.", 409)
        looking = {"status": self._status}
        if device["type"] == REPEATER:  # a room does not say whom it hears
            looking["neighbours"] = self._neighbours
        if job in looking:
            return self._start(key, job, looking[job](device))
        if login["role"] != ADMIN:
            raise Refused("no_admin", f"This needs the {kind}'s admin password.", 409)
        if job in ROOM_JOBS and device["type"] != ROOM:
            raise Refused("bad_job", "That is not possible.")
        if job == "settings":
            return self._start(key, job, self._settings(device))
        self._start(key, job, self._change(device, *change(job, value)))

    async def _status(self, device: dict) -> None:
        answer = await self.request(device, "request_status")
        facts = answer.facts
        if device["type"] == ROOM:
            # The library reads it as a repeater's, whose time of listening is where a room has
            # two counts: of posts, and of posts that it passed on.
            facts = {**facts, "posts": facts.get("rx_airtime", 0) & 0xFFFF}
        self.db.save_repeater_facts(device["public_key"], "status", facts)
        login = self.db.login(device["public_key"])
        if device["type"] == REPEATER and login and login["role"] == ADMIN:
            await self._repeats(device)

    async def _repeats(self, device: dict) -> None:
        """Whether it passes messages on at all: one that does not looks just like one that does."""
        with contextlib.suppress(TimeoutError):  # what was asked before this has worked
            says = (await self._tell(device, "get repeat")).removeprefix("> ").strip()
            if says in ("on", "off"):
                self.db.save_repeater_facts(device["public_key"], "repeat", {"repeat": says})

    async def _neighbours(self, device: dict) -> None:
        """It forgets them when it restarts. So those of earlier answers stay for a week."""
        key = device["public_key"]
        answer = await self.request(device, "request_neighbours")
        before = self.db.repeater_facts(key).get("neighbours") or {"neighbours": [], "at": 0}
        now = int(time.time())
        new = answer.facts.get("neighbours") or []
        known = {n["pubkey"] for n in new}
        passed = now - before["at"]
        old = [
            {**n, "secs_ago": n["secs_ago"] + passed, "earlier": True}
            for n in before["neighbours"] or []
            if n["pubkey"] not in known and n["secs_ago"] + passed < HEARD_FOR
        ]
        facts = {"neighbours_count": answer.facts.get("neighbours_count"), "neighbours": new + old}
        self.db.save_repeater_facts(key, "neighbours", facts)

    async def _settings(self, device: dict) -> None:
        facts = {}
        names = ("name", "repeat", "tx", "radio")
        if device["type"] == ROOM:
            names += ("guest.password", "allow.read.only")
        for name in names:
            facts[name] = (await self._tell(device, f"get {name}")).removeprefix("> ")
        facts["version"] = await self._tell(device, "ver")
        self.db.save_repeater_facts(device["public_key"], "settings", facts)
        self.db.save_repeater_facts(device["public_key"], "repeat", {"repeat": facts["repeat"]})

    async def _change(self, device: dict, commands: list[str], done: str, now: dict) -> None:
        key = device["public_key"]
        if commands == ["reboot"]:  # it never answers this, so it must not be sent twice
            await self.chat.command("send_command", key, "reboot", self._next_stamp())
            self._news[key] = done
            return
        for command in commands:
            answer = await self._tell(device, command)
            if "backwards" in answer:
                raise Refused("clock", "Its clock is ahead, and cannot be set back from here.")
            if not answer.startswith("OK"):
                raise Refused("no", f"It said: {answer[:120]}")
        self._news[key] = done
        settings = self.db.repeater_facts(key).get("settings")
        if now and settings:
            self.db.save_repeater_facts(key, "settings", {**settings, **now})
        if "repeat" in now:
            self.db.save_repeater_facts(key, "repeat", now)

    def _next_stamp(self) -> int:
        """A repeater ignores a command that is not newer than the last."""
        self._stamp = max(self._stamp + 1, int(time.time()))
        return self._stamp

    async def _tell(self, device: dict, command: str) -> str:
        """It repeats the first three characters, so that we know what it answers."""
        mark = f"{secrets.token_hex(1)}|"
        tag = f"reply {device['public_key']} {mark}"
        text = mark + command
        return await self.request(device, "send_command", text, self._next_stamp, tag=tag, extra=5)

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
        self._news.pop(key, None)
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

    async def request(
        self,
        device: dict,
        command: str,
        *values,
        tag: str = "",
        extra: float = 0,
        insist: bool = True,
    ):
        """Send, and wait without holding up other commands. If a known route brings no
        answer, it may be out of date, so the second try goes everywhere. That forgets the route:
        whoever does not `insist` has one try."""
        key = device["public_key"]
        for attempt in range(2):
            waiter = asyncio.get_running_loop().create_future()
            if tag:
                self._waiting[tag] = waiter
            now = [value() if callable(value) else value for value in values]
            sent = await self.chat.command(command, key, *now)
            own_tag = tag or sent.ack
            self._waiting[own_tag] = waiter
            if own_tag in self._early and not waiter.done():
                waiter.set_result(self._early.pop(own_tag)[1])
            try:
                return await asyncio.wait_for(waiter, sent.timeout * 1.5 + extra)
            except TimeoutError:
                if sent.flood or attempt or not insist:
                    raise
                await self.chat.command("reset_path", key)
            finally:
                self._waiting.pop(own_tag, None)

    async def _login(self, device: dict, password: str) -> None:
        key = device["public_key"]
        answer = await self.request(device, "login", password, tag=f"login {key[:12]}")
        if answer.role is None:
            raise Refused("refused", "It did not accept that password.")
        self.db.save_login(key, password, answer.role)
        if device["type"] == REPEATER:
            if answer.role == ADMIN:
                await self._repeats(device)
            return  # it has no chat
        self.db.open_dm(device)
        self.chat.conversation_changed(f"dm-{key}")

    async def _read(self, device: dict) -> list[dict]:
        answer = await self.request(device, "request_telemetry")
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

    def on_answer(self, answer: Answer) -> None:
        self._answer(answer.tag, answer)

    def on_reply(self, key: str, text: str) -> None:
        self._answer(f"reply {key} {text[:3]}", text[3:].strip())

    def _answer(self, tag: str, value) -> None:
        waiter = self._waiting.get(tag)
        if waiter and not waiter.done():
            waiter.set_result(value)
        elif not waiter and not tag.startswith(("login ", "reply ")):
            now = time.monotonic()
            self._early = {t: v for t, v in self._early.items() if now - v[0] < 60}
            self._early[tag] = (now, value)

    def lost(self) -> None:
        """The connection ended, and with it every request."""
        for waiter in self._waiting.values():
            waiter.cancel()
        self._waiting.clear()
        self._doing.clear()


def change(job: str, value: str) -> tuple[list[str], str, dict]:
    """The commands of a job, what to say when it is done, and the settings it changes."""
    value = value.strip()
    if job == "announce":
        return ["advert"], "It announced itself.", {}
    if job == "clock":
        return ["clock sync"], "Its clock is right.", {}
    if job == "restart":
        return ["reboot"], "Told to restart. It does not answer that, so check it in a minute.", {}
    if job == "repeat" and value in ("on", "off"):
        words = "It repeats messages." if value == "on" else "It no longer repeats messages."
        return [f"set repeat {value}"], words, {"repeat": value}
    if job == "guest":
        # Anything else would be cut or changed without a word.
        if not re.fullmatch(r"[!-~]{1,15}", value):
            message = "Use 1 to 15 letters, numbers or signs, without spaces or accents."
            raise Refused("bad_password", message)
        done = "It has a new password. Those who are in already stay in."
        return [f"set guest.password {value}"], done, {"guest.password": value}
    if job == "readonly" and value in ("on", "off"):
        words = "Anyone can read it now." if value == "on" else "Reading it needs a password now."
        return [f"set allow.read.only {value}"], words, {"allow.read.only": value}
    if job == "tx" and value.isdecimal() and 1 <= int(value) <= 22:
        return [f"set tx {int(value)}"], f"It now sends with {int(value)} dBm.", {"tx": value}
    if job == "name":
        if not value or not value.isprintable() or re.search(r"[\[\]\\:,?*]", value):
            raise Refused("bad_name", "A name cannot have [ ] \\ : , ? or *.")
        if len(value.encode()) > 23:  # what fits in an announcement with a position
            raise Refused("bad_name", "That name is too long. It has at most 23 letters.")
        done = "It has a new name. Announce it, so others know."
        return [f"set name {value}"], done, {"name": value}
    if job == "position":
        found = re.fullmatch(r"(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)", value)
        if found and abs(float(found[1])) <= 90 and abs(float(found[2])) <= 180:
            lat, lon = (f"{float(n):.5f}" for n in found.groups())
            done = "It has a new place. Announce it, so others know."
            return [f"set lat {lat}", f"set lon {lon}"], done, {}
    raise Refused("bad_job", "That is not possible.")
