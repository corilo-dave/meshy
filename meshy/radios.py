"""The owner's radios. One is in use at a time, and each has its own messages, people and
groups, in a database of its own: they belong to that radio's key, so they never mix.

The first database is also the home of what is not about one radio: the logins of the pages, the
access code, and the list of radios.
"""

import asyncio
import contextlib
import json
import logging
import time
from collections.abc import Callable
from dataclasses import asdict, replace
from pathlib import Path

from . import backup, circle, radio, regions, signs
from .alerts import Alerts
from .awake import Awake, Power
from .config import RadioConfig
from .db import Database
from .devices import REPEATER
from .errors import Refused
from .fake_radio import fake_key
from .fake_town import CIRCLE, GROUPS, group_secret
from .groups import Groups
from .photos import Photos
from .radio_setup import NONE, RadioSetup
from .service import ChatService, channel_id, radio_change

log = logging.getLogger("meshy")

FIRST = 1
# The simulated radio. To look around for a moment, it comes and goes without a trace. Once it was
# added as a radio, it stays in the list and keeps what one tried with it.
PRETEND = 0
# To tell radios apart at a glance. The page has the shades. No red: that is for help.
BRIGHT = ("rose", "cyan", "orange", "purple", "yellow", "green", "magenta")  # in this order
COLOURS = (*BRIGHT, "blue", "teal", "violet", "rust", "grey")
REACH_SECONDS = 60  # Bluetooth can take a while
LOOK_SECONDS = 3600  # then a real radio takes its place back
VISIT_SECONDS = 60  # without a request, before Meshy lets go of a radio that is not in use


class Radios:
    def __init__(
        self,
        config: RadioConfig,
        path: Path,
        publish: Callable[[str, dict], None],
        factory: Callable[[RadioSetup, int], Callable[[], radio.Radio]],
        speaker: Callable[[bool], None] | None = None,
        power: Power | None = None,
    ):
        self.config = config
        self.path = path
        self._tell = publish
        self._factory = factory
        self.home = Database(path)
        self.alerts = Alerts(self.home, publish, speaker)
        self.awake = Awake(self.home, publish, power)
        self._task: asyncio.Task | None = None
        self._later: set[asyncio.Task] = set()
        self._lock = asyncio.Lock()  # one change at a time
        # A radio that is not in use, while it is being set up: its id, itself and its facts
        self._visited: tuple[int, radio.Radio, radio.RadioInfo] | None = None
        self._leaving: asyncio.Task | None = None
        self._looking: asyncio.Task | None = None  # ends the simulation
        # Entries whose radio has become another one of the list, from a backup
        self._replaced: set[int] = set()
        self._links: dict[int, tuple[str, str] | None] = {}  # how the others are connected
        self.restoring: dict | None = None  # how far it is, or how the last one ended
        known = json.loads(self.home.get("radios") or "[]")
        self.known: dict[int, dict] = {entry["id"]: entry for entry in known}
        if not self.known:  # the first one can have been removed
            name, key = self.home.get("radio_name") or "", self.home.get("radio_key") or ""
            self.known[FIRST] = {"id": FIRST, "name": name, "key": key}
        self.photos = Photos(path.with_name(f"{path.stem}-photos"))
        self._old_photo = path.with_name(f"{path.stem}-radio.jpg")
        if FIRST in self.known:
            self.photos.adopt(self._old_photo, self.known[FIRST]["key"])
        now = int(self.home.get("radio_now") or FIRST)
        self._real = now if now in self.known else min(self.known)  # after looking around
        kept = json.loads(self.home.get("simulated") or "null")
        if kept:
            self.known[PRETEND] = {"id": PRETEND, "name": kept["name"], "key": kept["key"]}
        self._open(self._real)
        # A real radio comes first after a start. Without one, it goes on where it was.
        if kept and kept["active"] and self.setup.current() is None:
            self._open(PRETEND)

    def _file(self, id: int) -> Path:
        extra = "" if id == FIRST else f"-radio{id}"
        return self.path.with_name(f"{self.path.stem}{extra}{self.path.suffix}")

    def _open(self, id: int) -> None:
        self.now = id
        self.db = self.home if id == FIRST else Database(self._file(id))
        self.setup = RadioSetup(self._config_of(id), self.db)
        self.service = ChatService(self.db, lambda kind, body: self._publish(id, kind, body))
        self.service.radio_chosen = lambda setup=self.setup: setup.current() is not None
        self.service.is_known_elsewhere = lambda key: self._is_elsewhere(id, key)
        if id != PRETEND:
            self.service.country = self._country
        if id != PRETEND:  # nobody may be alarmed by pretend people
            groups = Groups(self.service)
            self.service.alarm = lambda message, chat: self.alerts.hear(
                message,
                chat,
                lambda: groups.in_my_circle(chat, message),
                groups.radio_of(chat, message),
            )

    def start(self) -> None:
        work = radio.supervise(
            self._factory(self.setup, self.now), self.service, sleep=self.service.nap
        )
        self._task = asyncio.create_task(work)

    async def close(self) -> None:
        self.alerts.close()
        self.awake.close()
        await self._leave()
        self.service.stopping = True
        for task in [*self._later, self._looking, self._task]:
            if task:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
        if self.db is not self.home:
            self.db.close()
        self.home.close()

    def overview(self) -> list[dict]:
        """Without the place of a first radio that is not there yet, unless it is waited for."""
        entries = [self._entry(id) for id in self.known]
        return [e for e in entries if e["now"] or e["key"] or e["link"] or e["simulated"]]

    def _colour(self, id: int) -> str:
        """The one that was chosen, or else the first that is free."""
        if id == PRETEND:  # it has stripes
            return ""
        chosen = {i: entry["colour"] for i, entry in self.known.items() if "colour" in entry}
        if id in chosen:
            return chosen[id]
        free = [colour for colour in COLOURS if colour not in chosen.values()] or COLOURS
        waiting = [i for i in self._ours() if i not in chosen]
        return free[waiting.index(id) % len(free)]

    def paint(self, id: int, colour: str) -> None:
        """An empty colour means none."""
        self._must_know(id)
        for other in self._ours():  # so that the others keep the one that they have now
            self.known[other] = {**self.known[other], "colour": self._colour(other)}
        self.known[id] = {**self.known[id], "colour": colour}
        self._save()
        self._tell("radios", {"radios": self.overview()})

    def _ours(self) -> list[int]:
        return [id for id in self.known if id != PRETEND]

    def _save(self) -> None:
        real = [self.known[id] for id in self._ours()]
        if self.keeps_simulated:
            entry = self.known[PRETEND]
            kept = {"name": entry["name"], "key": entry["key"], "active": self.looking_around}
            self.home.set("simulated", json.dumps(kept))
        self.home.set("radios", json.dumps(real))
        self.home.set("radio_now", str(self._real if self.looking_around else self.now))

    def _publish(self, id: int, kind: str, body: dict) -> None:
        if id != self.now:
            return  # the last words of the one that was just left
        entry = self.known[id]
        if kind == "radio" and body["public_key"]:
            now = {**entry, "name": body["name"], "key": body["public_key"]}
            if now != entry:
                self.known[id] = now
                self._save()
                self._tell("radios", {"radios": self.overview()})
                if id == FIRST and self.photos.adopt(self._old_photo, now["key"]):
                    self._photos_changed()
        self._tell(kind, body)

    # Setting up a radio that is not in use. Its messages are left alone: they wait on it.

    async def add(self, transport: str, where: str) -> dict:
        """Get to know a radio, without using it. Returns its place in the list."""
        self._must_be_real()
        RadioSetup.check(transport, where)
        async with self._lock:
            id = max(self.known) + 1
            fresh = Database(self._file(id))
            setup = RadioSetup(self._config_of(id), fresh)
            setup.choose(transport, where)
            keep = False
            try:
                info = await self._visit(id, setup)
                keys = {entry["key"]: entry["id"] for entry in self.known.values()}
                same = keys.get(info.public_key)
                if same:  # we know it, but not that it is reached this way
                    await self._leave()
                    await self._set_where(same, transport, where)
                    return self._entry(same)
                keep = True
                self.known[id] = {"id": id, "name": info.name, "key": info.public_key}
                self._save()
            finally:
                fresh.close()
                if not keep:
                    self._delete(id)
            self._tell("radios", {"radios": self.overview()})
            return self._entry(id)

    async def settings(self, id: int) -> dict:
        async with self._lock:
            self._must_know(id)
            if id == self.now:
                info = self.service.info
                if not info or not self.service.connected:
                    message = "The radio is offline. Try again when it is back."
                    raise Refused("offline", message, 503)
                return {**asdict(info), "id": id}
            return {**asdict(await self._visit(id)), "id": id}

    async def configure(self, id: int, change: str, **values) -> None:
        async with self._lock:
            self._must_know(id)
            if id == self.now:
                return await self.service.configure(change, **values)
            command, arguments = radio_change(change, values, await self._visit(id))
            other = self._visited[1]
            try:
                await getattr(other, command)(*arguments)
                info = await other.read_info()
            except (radio.RadioError, radio.RadioLost) as error:
                await self._leave()
                message = radio.trouble(command, error)
                raise Refused("radio_error", message, 502) from error
            self._visited = (id, other, info)
            if info.name != self.known[id]["name"]:
                self.known[id] = {**self.known[id], "name": info.name}
                self._save()
            self._tell("radios", {"radios": self.overview()})

    # The household's plan: what only a person can say is done. The rest shows by itself.

    def plan(self) -> list[str]:
        return json.loads(self.home.get("plan") or "[]")

    def mark_plan(self, part: str, done: bool) -> None:
        self._must_be_real()
        others = [one for one in self.plan() if one != part]
        self.home.set("plan", json.dumps([*others, part] if done else others))
        self._tell("plan", {"plan": self.plan()})

    # Where the home is, in words: a neighbourhood and its city, for everyone who writes here.

    def place(self) -> dict[str, str]:
        return json.loads(self.home.get("place") or '{"hood": "", "city": ""}')

    def set_place(self, hood: str, city: str) -> None:
        self._must_be_real()

        def tidy(words: str) -> str:
            # Commas and colons part the words of a message.
            words = "".join(c if c.isprintable() and c not in ",:()" else " " for c in words)
            return " ".join(words.split())[:30].strip()

        self.home.set("place", json.dumps({"hood": tidy(hood), "city": tidy(city)}))
        self._tell("place", {"place": self.place()})

    # About where that is: a town, so that the map begins there and the right one can be
    # downloaded. It stays in Meshy, and is not the place of the radio, which others can see.

    def area(self) -> dict | None:
        return json.loads(self.home.get("area") or "null")

    def set_area(self, name: str, lat: float, lon: float) -> None:
        self._must_be_real()
        named = " ".join("".join(c if c.isprintable() else " " for c in name).split())
        area = {"name": named, "lat": round(lat, 2), "lon": round(lon, 2)}
        area["country"] = regions.country_of(lat, lon)
        self.home.set("area", json.dumps(area))
        self._tell("area", {"area": self.area()})
        self._tell("radio", self.service.radio_state())  # its region may not fit there

    def _country(self) -> str:
        area = self.area()
        if not area:
            return ""
        if "country" not in area:  # saved by an earlier version
            area["country"] = regions.country_of(area["lat"], area["lon"])
            self.home.set("area", json.dumps(area))
        return area["country"]

    # Which labels and pins the forms offer, for everyone at home (signs.py)

    def signs(self) -> dict:
        saved = json.loads(self.home.get("signs") or "{}") or {"set": "emergency"}
        chosen = signs.SETS.get(saved["set"]) or saved  # a set of ours may grow
        lists = signs.tidy(chosen["labels"], chosen["pins"])
        sets = {name: signs.tidy(one["labels"], one["pins"]) for name, one in signs.SETS.items()}
        fixed = {"words": signs.LABELS, "all_pins": signs.PINS, "sets": sets}
        return {"set": saved["set"], **lists, **fixed}

    def set_signs(self, name: str, labels: list[str], pins: list[str]) -> None:
        lists = signs.tidy(labels, pins)
        same = (key for key, one in self.signs()["sets"].items() if one == lists)
        self.home.set("signs", json.dumps({"set": next(same, "own"), **lists}))
        self._tell("signs", {"signs": self.signs()})

    # Photos, of one's radios and of the repeaters that one logged in to (photos.py)

    def _photos_changed(self) -> None:
        self._tell("photos", {"photos": self.photos.overview()})

    def _repeaters(self, db: Database) -> list[str]:
        return [device["public_key"] for device in db.devices() if device["type"] == REPEATER]

    def save_photo(self, key: str, data: bytes) -> None:
        self._must_be_real()
        if key not in [*(e["key"] for e in self.known.values()), *self._repeaters(self.db)]:
            raise Refused("not_found", "There is no such radio.", 404)
        self.photos.save(key, data)
        self._photos_changed()

    def remove_photo(self, key: str) -> None:
        self.photos.remove(key)
        self._photos_changed()

    # A radio in a file (backup.py)

    async def _use(self, id: int, command: str, *values):
        """One command, to the radio in use or to the one that is visited."""
        if id == self.now:
            return await self.service.ask(command, *values)
        try:
            return await getattr(self._visited[1], command)(*values)
        except radio.RadioFull:
            raise
        except (radio.RadioError, radio.RadioLost) as error:
            await self._leave()
            message = radio.trouble(command, error)
            raise Refused("radio_error", message, 502) from error

    async def _reach(self, id: int) -> radio.RadioInfo:
        self._must_know(id)
        if id != self.now:
            await self._visit(id)
        elif not self.service.connected:
            message = "The radio is offline. Try again when it is back."
            raise Refused("offline", message, 503)
        return await self._use(id, "read_info")

    async def _channels_of(self, id: int, info: radio.RadioInfo) -> list[tuple[str, bytes]]:
        return [await self._use(id, "get_channel", slot) for slot in range(info.max_channels)]

    def _is_idle(self) -> None:
        self._must_be_real()
        if self.restoring and self.restoring["running"]:
            raise Refused("busy", "A backup is being restored. Wait until it is done.", 409)

    async def back_up(self, id: int) -> dict:
        """Everything is read from the radio, and nothing of it is kept here but the date."""
        self._is_idle()
        async with self._lock:
            info = await self._reach(id)
            try:
                key = await self._use(id, "private_key")
            except Refused:
                log.warning("The radio did not give its key, so the backup is without it.")
                key = b""
                info = await self._reach(id)
            channels = [c for c in await self._channels_of(id, info) if c[0]]
            contacts = await self._use(id, "contacts")
            with self._database(id) as db:
                owned = [info.public_key, *self._repeaters(db)]
                photos = {k: photo for k in owned if (photo := self.photos.get(k))}
                file = backup.write(info, key, channels, contacts, db.nicknames(), photos)
                if key:
                    seen = [channel_id(secret) for _, secret in channels]
                    db.set("backup", json.dumps({"at": int(time.time()), "channels": seen}))
            if id == self.now:
                self._tell("radio", self.service.radio_state())
            return file

    def inspect(self, file: backup.Backup) -> dict:
        """What the page shows before anything is changed. No keys."""
        known = next((e for e in self.known.values() if e["key"] == file.public_key), None)
        return {
            "name": file.name,
            "public_key": file.public_key,
            "has_identity": bool(file.private_key),
            "known": known["id"] if known and file.public_key else None,
            "region": asdict(file.region) if file.region else None,
            "groups": [name for name, _ in file.channels],
            "contacts": len(file.contacts),
            "made_at": file.made_at,
            "photos": len(file.photos),
        }

    def restore(self, id: int, file: backup.Backup, whole: bool) -> None:
        """Starts it. With 350 people it takes a minute, and a phone may fall asleep meanwhile."""
        self._is_idle()
        self._must_know(id)
        if whole and not file.private_key:
            raise Refused("no_identity", "That file does not say who the radio is.")
        self._progress(running=True, done=0, total=1, error=None, added=None)
        task = asyncio.create_task(self._restore(id, file, whole))
        self._later.add(task)
        task.add_done_callback(self._later.discard)

    def _progress(self, **facts) -> None:
        self.restoring = {**(self.restoring or {}), **facts}
        self._tell("restore", self.restoring)

    async def _restore(self, id: int, file: backup.Backup, whole: bool) -> None:
        error = "Something went wrong. See the server log."
        try:
            async with self._lock:
                added = await self._write(id, file, whole)
            return self._progress(running=False, added=added)
        except asyncio.CancelledError:
            raise
        except Refused as problem:
            error = problem.message
        except Exception:
            log.exception("Restoring a backup failed")
        self._progress(running=False, error=error)

    async def _write(self, id: int, file: backup.Backup, whole: bool) -> dict:
        """What is on the radio already stays there. So it can simply be done again if the
        connection is lost half-way."""
        info = await self._reach(id)
        new_key = None
        try:
            # First, because the radio then reads its contacts from its memory again.
            if whole and file.public_key != info.public_key:
                await self._use(id, "set_private_key", file.private_key)
                now = (await self._use(id, "read_info")).public_key
                if now != info.public_key:
                    new_key = now
                    self.photos.move(info.public_key, now)  # it shows the box, not who it was
                    self._rebind(id, now)
            steps = self._settings_of(file, info, whole)
            there = await self._channels_of(id, info)
            secrets = {secret for name, secret in there if name}
            free = [slot for slot, (name, _) in enumerate(there) if not name]
            channels = [c for c in dict.fromkeys(file.channels) if c[1] not in secrets]
            on_it = {person.public_key for person in await self._use(id, "contacts")}
            on_it.add(new_key or info.public_key)
            people = [person for person in file.contacts if person.public_key not in on_it]
            steps += [
                ("set_channel", slot, *channel)
                for slot, channel in zip(free, channels, strict=False)
            ]
            groups, added = min(len(free), len(channels)), 0
            total = len(steps) + len(people)
            for done, step in enumerate(steps):
                self._progress(done=done, total=total)
                await self._use(id, *step)
            for person in people:
                try:
                    await self._use(id, "add_contact", person)
                except radio.RadioFull:
                    break
                added += 1
                if added % 5 == 0:
                    self._progress(done=len(steps) + added, total=total)
            with self._database(id) as db:
                ours = db.nicknames()
                for key, name in file.nicknames.items():
                    if key not in ours:
                        db.set_nickname(key, name)
                if whole and id not in self._replaced:
                    seen = [channel_id(secret) for _, secret in file.channels]
                    at = file.made_at or int(time.time())
                    db.set("backup", json.dumps({"at": at, "channels": seen}))
            for key, photo in file.photos.items():
                # Only a radio that takes its place looks like it. One that is here stays.
                if (whole or key != file.public_key) and not self.photos.get(key):
                    self.photos.save(key, photo)
            self._photos_changed()
            left = len(channels) - groups + len(people) - added
            return {"groups": groups, "contacts": added, "left_out": left}
        finally:
            await self._settle(id, new_key)

    @staticmethod
    def _settings_of(file: backup.Backup, info: radio.RadioInfo, whole: bool) -> list[tuple]:
        steps: list[tuple] = []
        if whole and file.name:
            steps.append(("set_name", file.name))
        if whole and file.position:
            steps.append(("set_position", *file.position, file.shares_position))
        if whole and file.power:
            steps.append(("set_power", min(file.power, info.max_power or 22)))
        if whole and file.manual_add_contacts is not None:
            steps.append(("set_manual_add", file.manual_add_contacts))
        if file.region:
            steps.append(("set_region", file.region))
        return steps

    def _rebind(self, id: int, key: str) -> None:
        """This radio is another one from now on. If the list has that one, its own entry takes
        over (_settle). If not, this entry goes on under the new key."""
        if any(entry["key"] == key for entry in self.known.values()):
            self._replaced.add(id)
            return
        with self._database(id) as db:
            db.set("radio_key", key)
        self.known[id] = {**self.known[id], "key": key}
        self._save()

    async def _settle(self, id: int, new_key: str | None) -> None:
        """Reads everything from the radio again, and lets go of an entry it has outgrown."""
        if id == self.now:
            # Connecting again shows which one it is now, and _merge does the rest.
            self.service.radio_changed()
            return
        await self._leave()
        if new_key and id in self._replaced:
            other = next(e["id"] for e in self.known.values() if e["key"] == new_key)
            if where := self._where(id):
                await self._set_where(other, *where)
            with self._database(id) as db:
                leftover = self._is_leftover(id, db)
            if leftover:
                self.known.pop(id)
                self._delete(id)
            self._save()
            if other == self.now:
                self.service.radio_changed()
        self._tell("radios", {"radios": self.overview()})

    def _is_leftover(self, id: int, db: Database) -> bool:
        """Its radio is another one now, and nothing was ever written with it."""
        return id != FIRST and id in self._replaced and not db.has_messages()

    @contextlib.contextmanager
    def _database(self, id: int):
        if id in (FIRST, self.now):
            yield self.home if id == FIRST else self.db
            return
        db = Database(self._file(id))
        try:
            yield db
        finally:
            db.close()

    def _entry(self, id: int) -> dict:
        link, port = self._link(id)
        facts = {"now": id == self.now, "colour": self._colour(id), "link": link, "port": port}
        facts["simulated"] = id == PRETEND
        return {**self.known[id], **facts}

    def _link(self, id: int) -> tuple[str | None, str]:
        """How it is connected: "bluetooth", or "usb" with its port. The databases of the others
        are only opened once for it."""
        if self.config.transport == "fake" or id == PRETEND:
            return None, ""
        if id == self.now:
            now = self.setup.current()
            where = (now.transport, now.serial_port) if now else None
        else:
            if id not in self._links:
                self._links[id] = self._where(id)
            where = self._links[id]
        if not where:
            return None, ""
        return ("usb", where[1]) if where[0] == "serial" else ("bluetooth", "")

    def _must_know(self, id: int) -> None:
        if id not in self.known:
            raise Refused("not_found", "Meshy does not know that radio.", 404)

    def _config_of(self, id: int) -> RadioConfig:
        """config.toml is about the first radio. The others were chosen on the page."""
        if id == PRETEND:
            return replace(self.config, transport="fake")
        if id == FIRST or self.config.transport == "fake":
            return self.config
        return replace(self.config, transport="ask")

    async def _visit(self, id: int, setup: RadioSetup | None = None) -> radio.RadioInfo:
        """Connects beside the radio in use, or keeps the connection of a moment ago."""
        if id == PRETEND:
            raise Refused("simulation", "Activate the simulated radio first.", 409)
        if self._visited and self._visited[0] != id:
            await self._leave()
        if not self._visited:
            db = None
            if setup is None:
                db = self.home if id == FIRST else Database(self._file(id))
                setup = RadioSetup(self._config_of(id), db)
            other = None
            try:
                other = self._factory(setup, id)()
                info = await asyncio.wait_for(other.connect(lambda *_: None), REACH_SECONDS)
            except (radio.RadioError, radio.RadioLost, TimeoutError) as error:
                log.warning("Could not reach a radio to set it up: %s", error)
                if other:
                    await self._hang_up(other)
                message = "Meshy could not reach it. Is it on, close by, and not used by a phone?"
                raise Refused("not_reached", message, 502) from error
            finally:
                if db is not None and db is not self.home:
                    db.close()
            self._visited = (id, other, info)
        if self._leaving:
            self._leaving.cancel()
        self._leaving = asyncio.create_task(self._leave_later())
        return self._visited[2]

    async def _leave_later(self) -> None:
        await asyncio.sleep(VISIT_SECONDS)
        self._leaving = None
        async with self._lock:
            await self._leave()

    async def _leave(self) -> None:
        if self._leaving:
            self._leaving.cancel()
            self._leaving = None
        if self._visited:
            other, self._visited = self._visited[1], None
            await self._hang_up(other)

    @staticmethod
    async def _hang_up(other: radio.Radio) -> None:
        try:
            await other.close()
        except Exception:
            log.warning("Closing a radio failed", exc_info=True)

    async def _set_where(self, id: int, transport: str, where: str) -> None:
        self._links.pop(id, None)
        if id == self.now:
            self.setup.choose(transport, where)
            return
        db = self.home if id == FIRST else Database(self._file(id))
        RadioSetup(self.config, db).choose(transport, where)
        if db is not self.home:
            db.close()

    # Changing radios

    async def choose(self, transport: str, where: str) -> None:
        """Use the radio that is found there: one we know, or a new one. Which of the two it
        is shows for certain once it is connected and says its key."""
        self._must_be_real()
        async with self._lock:
            for id in self._ours():
                if self._where(id) == (transport, where):
                    if id != self.now:
                        await self._switch(id)
                    else:
                        self.service.radio_changed()
                    return
            if self.known[self.now]["key"]:
                RadioSetup.check(transport, where)
                id = max(self.known) + 1
                self.known[id] = {"id": id, "name": "", "key": ""}
                fresh = Database(self._file(id))
                RadioSetup(self.config, fresh).choose(transport, where)
                fresh.close()
                await self._switch(id)
            else:
                self.setup.choose(transport, where)
                self.service.radio_changed()

    @property
    def looking_around(self) -> bool:
        return self.now == PRETEND

    @property
    def keeps_simulated(self) -> bool:
        return bool(self.home.get("simulated"))

    async def add_simulated(self) -> dict:
        """One that stays in the list, like any other, to learn and to try things with."""
        async with self._lock:
            if not self.keeps_simulated:
                if not self.looking_around:  # or else what is open now is kept
                    self._delete(PRETEND)
                    self.known[PRETEND] = {"id": PRETEND, "name": "Simulated radio", "key": ""}
                self.home.set("simulated", "{}")
                self._save()
                self._tell("radios", {"radios": self.overview()})
            return self._entry(PRETEND)

    async def _forget_simulated(self) -> None:
        if not self.keeps_simulated:
            raise Refused("not_found", "Meshy does not know that radio.", 404)
        self.home.set("simulated", "")
        if self.looking_around:
            return await self.look_around(False)
        async with self._lock:
            self.known.pop(PRETEND)
            self._delete(PRETEND)
        self._tell("radios", {"radios": self.overview()})

    def _must_be_real(self) -> None:
        if self.looking_around:
            raise Refused("simulation", "This is a simulation. Leave it first.", 409)

    async def look_around(self, on: bool) -> None:
        """A simulated radio with pretend people, to see what Meshy does. Everyone at home sees
        it, and a real radio is not connected meanwhile. So that one comes back by itself, after
        a while and after a restart. Nothing of the simulation is kept, unless it was added."""
        if on and self.restoring and self.restoring["running"]:
            raise Refused("busy", "A backup is being restored. Wait until it is done.", 409)
        async with self._lock:
            if on == self.looking_around:
                return
            if on:
                self._real = self.now
                if not self.keeps_simulated:
                    self._delete(PRETEND)
                    self.known[PRETEND] = {"id": PRETEND, "name": "Simulated radio", "key": ""}
                await self._switch(PRETEND)
                if not self.db.get("town"):  # new: with a circle, as in a home that is set up
                    ids = [
                        channel_id(group_secret(one)) if one in GROUPS else f"dm-{fake_key(one)}"
                        for one in CIRCLE
                    ]
                    circle.save(self.service, ids)
                if self.known[self._real]["key"]:
                    self._looking = asyncio.create_task(self._look_no_longer())
            else:
                if self._looking and self._looking is not asyncio.current_task():
                    self._looking.cancel()
                self._looking = None
                await self._switch(self._real)
                if not self.keeps_simulated:
                    self.known.pop(PRETEND)
                    self._delete(PRETEND)
                self._tell("radios", {"radios": self.overview()})

    async def _look_no_longer(self) -> None:
        await asyncio.sleep(LOOK_SECONDS)
        await self.look_around(False)

    async def use(self, id: int) -> None:
        self._must_know(id)
        if id == PRETEND:
            return await self.look_around(True)
        if self.looking_around:
            self._real = id
            return await self.look_around(False)
        async with self._lock:
            self._must_know(id)
            if id != self.now:
                await self._switch(id)

    async def forget(self, id: int) -> None:
        """Deletes what this PC keeps for a radio. The radio itself is not touched, and need
        not be in reach. If it is the active one, another takes over, or none is left."""
        if id == PRETEND:
            return await self._forget_simulated()
        self._is_idle()
        async with self._lock:
            self._must_know(id)
            await self._leave()
            photos = self._photos_of(id)
            others = [other for other in self._ours() if other != id]
            for other in others:
                photos -= self._photos_of(other)
            if id == self.now:
                self.alerts.seen()  # nobody could answer them any more
                if not others and id != FIRST:
                    self.known[FIRST] = {"id": FIRST, "name": "", "key": ""}
                    others = [FIRST]
                if others:
                    await self._switch(others[0])
            if others:
                self.known.pop(id)
                self._save()
            if id == FIRST:
                await self._empty_first(alone=not others)
            else:
                self._delete(id)
            for key in photos:
                self.photos.remove(key)
            self._photos_changed()
            self._tell("radios", {"radios": self.overview()})
            if not others:
                self._tell("switched", {"simulation": False, "real": False})

    def _photos_of(self, id: int) -> set[str]:
        """Of the radio, and of the repeaters that one looks after with it."""
        with self._database(id) as db:
            return {key for key in (self.known[id]["key"], *self._repeaters(db)) if key}

    async def _empty_first(self, alone: bool) -> None:
        """Its database stays, because it is also the home of what is not about one radio."""
        if alone:
            self.service.stopping = True
            if self._task:
                self._task.cancel()
                await asyncio.gather(self._task, return_exceptions=True)
        self.home.forget_radio()
        RadioSetup(self.config, self.home).choose_none()
        if alone:
            others = {id: self.known[id] for id in self.known if id == PRETEND}
            self.known = {FIRST: {"id": FIRST, "name": "", "key": ""}, **others}
            self._open(FIRST)
            self._save()
            self.start()

    def _delete(self, id: int) -> None:
        file = self._file(id)
        for path in (file, Path(f"{file}-wal"), Path(f"{file}-shm")):
            path.unlink(missing_ok=True)

    def _where(self, id: int) -> tuple[str, str] | None:
        """How a radio was last reached."""
        if id == self.now:
            saved = self.db.get("radio_choice")
        elif id == FIRST:
            saved = self.home.get("radio_choice")
        else:
            other = Database(self._file(id))
            saved = other.get("radio_choice")
            other.close()
        if saved == NONE:
            return None
        if not saved:
            # The first one can also come from config.toml.
            at = {"ble": self.config.ble_address, "serial": self.config.serial_port}
            kind = self.config.transport
            return (kind, at[kind]) if id == FIRST and at.get(kind) else None
        choice = json.loads(saved)
        return choice["transport"], choice.get("ble_address") or choice.get("serial_port", "")

    async def _switch(self, id: int) -> None:
        """The new one takes over first, so that a page never asks a closed database. Then the
        old connection ends, because two radios can be the same one by another way."""
        await self._leave()
        task, db = self._task, self.db
        self.service.stopping = True
        self._links.clear()
        self._open(id)
        self._save()
        if task:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        if db is not self.home:
            db.close()
        self.start()
        self._tell("switched", {"simulation": id == PRETEND, "real": self.known[id]["key"] != ""})

    def _is_elsewhere(self, id: int, key: str) -> bool:
        """Called when a radio says its key. If we know it already, go to its own history."""
        other = next((e["id"] for e in self.known.values() if e["key"] == key), None)
        if other is None or other == id:
            return False
        task = asyncio.create_task(self._merge(id, other))
        self._later.add(task)
        task.add_done_callback(self._later.discard)
        return True

    async def _merge(self, new: int, known: int) -> None:
        async with self._lock:
            if new not in self.known or self.now != new:
                return  # already done
            where = self._where(new)
            fresh = not self.known[new]["key"] or self._is_leftover(new, self.db)
            await self._switch(known)
            if where:
                self.setup.choose(*where)  # it is reached this way now
            if fresh and new != FIRST:
                self.known.pop(new)
                self._delete(new)
                self._save()
            self._tell("radios", {"radios": self.overview()})
