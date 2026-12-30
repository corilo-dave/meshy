"""A running chat with a simulated radio, for the tests."""

import asyncio
import contextlib

from meshy.db import Database
from meshy.fake_radio import FakeRadio, fake_key
from meshy.radio import Incoming, supervise
from meshy.service import ChatService, channel_id

ALICE = fake_key("Alice")
DM = f"dm-{ALICE}"
BOB = fake_key("Bob")
PUBLIC = channel_id(bytes.fromhex("8b3387e9c5cdea6ac9e5edbaa115cd72"))


def dm(text, second=1, sender=ALICE[:12], **more):
    return Incoming("dm", text, second, sender=sender, **more)


async def until(condition):
    """The limit is long because GitHub's Windows machines can write to disk very slowly."""
    async with asyncio.timeout(30):
        while not condition():
            await asyncio.sleep(0.002)


class Chat:
    """A running service with a simulated radio and a real database file."""

    def __init__(self, folder):
        self.path = folder / "chat.db"
        self.radio = FakeRadio()
        self.events = []
        self.ids = 0
        self.battery_interval = 60
        self.report_interval = 60

    @contextlib.asynccontextmanager
    async def running(self, connected=True):
        self.db = Database(self.path)
        self.service = ChatService(self.db, lambda kind, body: self.events.append((kind, body)))
        self.service.read_retry_delay = 0
        self.service.battery_interval = self.battery_interval
        self.service.report_interval = self.report_interval
        task = asyncio.create_task(
            supervise(lambda: self.radio, self.service, delays=(0.01,))
        )
        try:
            if connected:
                await until(lambda: self.service.connected)
            yield self
            assert not task.done(), "the supervisor must never end"
        finally:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            self.db.close()

    def send(self, text="hello", conversation=DM):
        self.ids += 1
        return self.service.send(conversation, f"client-{self.ids}", text)["id"]

    def status(self, id):
        return self.db.message(id)["status"]

    def texts(self, conversation=DM):
        return [m["text"] for m in self.db.messages(conversation, None, 100)]

    def statuses(self, id):
        """Every status the page was told about, in order."""
        return [b["status"] for k, b in self.events if k == "message_status" and b["id"] == id]


def scenario(function):
    """Run an async test."""

    def wrapper(chat):
        asyncio.run(function(chat))

    wrapper.__name__ = function.__name__
    return wrapper


async def group(chat, name="Family"):
    made = await chat.service.join_channel("private", name)
    return made["id"], await chat.service.channel_key(made["id"])
