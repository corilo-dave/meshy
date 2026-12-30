"""The owner's radios. One is in use at a time, and each has its own messages, people and
groups, in a database of its own: they belong to that radio's key, so they never mix.

The first database is also the home of what is not about one radio: the logins of the pages, the
access code, and the list of radios.
"""

import asyncio
import json
import logging
from collections.abc import Callable
from dataclasses import replace
from pathlib import Path

from . import radio
from .config import RadioConfig
from .db import Database
from .errors import Refused
from .radio_setup import RadioSetup
from .service import ChatService

log = logging.getLogger("meshy")

FIRST = 1


class Radios:
    def __init__(
        self,
        config: RadioConfig,
        path: Path,
        publish: Callable[[str, dict], None],
        factory: Callable[[RadioSetup, int], Callable[[], radio.Radio]],
    ):
        self.config = config
        self.path = path
        self._tell = publish
        self._factory = factory
        self.home = Database(path)
        self._task: asyncio.Task | None = None
        self._later: set[asyncio.Task] = set()
        self._lock = asyncio.Lock()  # one change at a time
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
        # config.toml is about the first radio. The others were chosen on the page.
        config = self.config
        if id != FIRST and config.transport != "fake":
            config = replace(config, transport="ask")
        self.setup = RadioSetup(config, self.db)
        self.service = ChatService(self.db, lambda kind, body: self._publish(id, kind, body))
        self.service.radio_chosen = lambda setup=self.setup: setup.current() is not None
        self.service.is_known_elsewhere = lambda key: self._is_elsewhere(id, key)

    def start(self) -> None:
        work = radio.supervise(
            self._factory(self.setup, self.now), self.service, sleep=self.service.nap
        )
        self._task = asyncio.create_task(work)

    async def close(self) -> None:
        for task in [*self._later, self._task]:
            if task:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
        if self.db is not self.home:
            self.db.close()
        self.home.close()

    def overview(self) -> list[dict]:
        return [{**entry, "now": entry["id"] == self.now} for entry in self.known.values()]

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
