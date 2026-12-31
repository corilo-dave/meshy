"""The owner's radios. One is in use at a time, and each has its own messages, people and
groups, in a database of its own: they belong to that radio's key, so they never mix.

The first database is also the home of what is not about one radio: the logins of the pages, the
access code, and the list of radios.
"""

import asyncio
import json
import logging
from collections.abc import Callable
from dataclasses import asdict, replace
from pathlib import Path

from . import radio
from .alerts import Alerts
from .awake import Awake, Power
from .config import RadioConfig
from .db import Database
from .errors import Refused
from .radio_setup import RadioSetup
from .service import ChatService, radio_change

log = logging.getLogger("meshy")

FIRST = 1
# To tell radios apart at a glance. The page has the shades. No red: that is for help.
COLOURS = ("cyan", "orange", "purple", "yellow", "green", "magenta")
OLD_COLOURS = {"blue": "cyan", "teal": "green", "grey": "magenta"}  # chosen on 30 December 2026
REACH_SECONDS = 60  # Bluetooth can take a while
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
        known = json.loads(self.home.get("radios") or "[]")
        self.known: dict[int, dict] = {entry["id"]: entry for entry in known}
        if FIRST not in self.known:
            name, key = self.home.get("radio_name") or "", self.home.get("radio_key") or ""
            self.known[FIRST] = {"id": FIRST, "name": name, "key": key}
        now = int(self.home.get("radio_now") or FIRST)
        self._open(now if now in self.known else FIRST)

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
        self.service.alarm = self.alerts.hear

    def start(self) -> None:
        work = radio.supervise(
            self._factory(self.setup, self.now), self.service, sleep=self.service.nap
        )
        self._task = asyncio.create_task(work)

    async def close(self) -> None:
        self.alerts.close()
        self.awake.close()
        await self._leave()
        for task in [*self._later, self._task]:
            if task:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
        if self.db is not self.home:
            self.db.close()
        self.home.close()

    def overview(self) -> list[dict]:
        return [self._entry(id) for id in self.known]

    def _colour(self, id: int) -> str:
        """The one that was chosen, or with several radios, the first that is free. One radio
        alone has none until somebody wants it."""
        chosen = {
            i: OLD_COLOURS.get(entry["colour"], entry["colour"])
            for i, entry in self.known.items()
            if "colour" in entry
        }
        if id in chosen or len(self.known) == 1:
            return chosen.get(id, "")
        free = [colour for colour in COLOURS if colour not in chosen.values()] or COLOURS
        waiting = [i for i in self.known if i not in chosen]
        return free[waiting.index(id) % len(free)]

    def paint(self, id: int, colour: str) -> None:
        """An empty colour means none."""
        self._must_know(id)
        for other in self.known:  # so that the others keep the one that they have now
            if len(self.known) > 1:
                self.known[other] = {**self.known[other], "colour": self._colour(other)}
        self.known[id] = {**self.known[id], "colour": colour}
        self._save()
        self._tell("radios", {"radios": self.overview()})

    def _save(self) -> None:
        self.home.set("radios", json.dumps(list(self.known.values())))
        self.home.set("radio_now", str(self.now))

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
        self._tell(kind, body)

    # Setting up a radio that is not in use. Its messages are left alone: they wait on it.

    async def add(self, transport: str, where: str) -> dict:
        """Get to know a radio, without using it. Returns its place in the list."""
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
                message = "The radio did not do that. Try again."
                raise Refused("radio_error", message, 502) from error
            self._visited = (id, other, info)
            if info.name != self.known[id]["name"]:
                self.known[id] = {**self.known[id], "name": info.name}
                self._save()
            self._tell("radios", {"radios": self.overview()})

    def _entry(self, id: int) -> dict:
        return {**self.known[id], "now": id == self.now, "colour": self._colour(id)}

    def _must_know(self, id: int) -> None:
        if id not in self.known:
            raise Refused("not_found", "Meshy does not know that radio.", 404)

    def _config_of(self, id: int) -> RadioConfig:
        """config.toml is about the first radio. The others were chosen on the page."""
        if id == FIRST or self.config.transport == "fake":
            return self.config
        return replace(self.config, transport="ask")

    async def _visit(self, id: int, setup: RadioSetup | None = None) -> radio.RadioInfo:
        """Connects beside the radio in use, or keeps the connection of a moment ago."""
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
        async with self._lock:
            for id in self.known:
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

    async def use(self, id: int) -> None:
        async with self._lock:
            if id not in self.known:
                raise Refused("not_found", "Meshy does not know that radio.", 404)
            if id != self.now:
                await self._switch(id)

    async def forget(self, id: int) -> None:
        """Deletes what this PC keeps for a radio. The radio itself is not touched."""
        async with self._lock:
            if id == FIRST or id == self.now:
                raise Refused("in_use", "Meshy still needs that one.", 409)
            await self._leave()
            if not self.known.pop(id, None):
                raise Refused("not_found", "Meshy does not know that radio.", 404)
            self._save()
            self._delete(id)
            self._tell("radios", {"radios": self.overview()})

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
        self._open(id)
        self._save()
        if task:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        if db is not self.home:
            db.close()
        self.start()
        self._tell("switched", {})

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
            fresh = not self.known[new]["key"]
            await self._switch(known)
            if where:
                self.setup.choose(*where)  # it is reached this way now
            if fresh and new != FIRST:
                self.known.pop(new)
                self._delete(new)
                self._save()
            self._tell("radios", {"radios": self.overview()})
