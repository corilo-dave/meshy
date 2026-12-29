"""The radio check, against a pretend radio. The real one is tried by hand."""

import asyncio
import json

import pytest
from meshcore import EventType
from meshcore.events import Event

from tools import radio_check

ALICE = "a1" * 32
SECRET = bytes(range(16))


def direct(text):
    payload = {"pubkey_prefix": ALICE[:12], "txt_type": 0, "sender_timestamp": 1, "text": text}
    return Event(EventType.CONTACT_MSG_RECV, payload)


class PretendRadio:
    """Hands out the given replies to get_msg(), then says the radio is empty."""

    def __init__(self, replies=(), on_read=None):
        self.self_info = {"name": "Base", "manual_add_contacts": False}
        self.commands = self
        self.replies = list(replies)
        self.on_read = on_read
        self.empty = asyncio.Event()
        self.callbacks = {}

    def subscribe(self, event_type, callback):
        self.callbacks[event_type] = callback

    async def send_device_query(self):
        payload = {"model": "Heltec V3", "ver": "v1.9", "max_channels": 3, "ble_pin": 987654}
        return Event(EventType.DEVICE_INFO, payload)

    async def get_contacts(self, lastmod):
        contact = {"public_key": ALICE, "adv_name": "Alice\x1b[2J", "type": 1}
        return Event(EventType.CONTACTS, {ALICE: contact})

    async def get_channel(self, slot):
        if slot == 2:
            return Event(EventType.ERROR, {"error_code": 2})
        name = "Public" if slot == 0 else ""
        return Event(EventType.CHANNEL_INFO, {"channel_name": name, "channel_secret": SECRET})

    async def get_msg(self):
        if self.on_read:
            await self.on_read()
        if self.replies:
            return self.replies.pop(0)
        self.empty.set()
        return Event(EventType.NO_MORE_MSGS, {})


def saved(file):
    if not file.exists():
        return []
    return [json.loads(line)["text"] for line in file.read_text(encoding="utf-8").splitlines()]


def test_describes_the_radio_without_secrets(capsys):
    async def run():
        return await radio_check.describe(PretendRadio())

    _, channels = asyncio.run(run())
    shown = capsys.readouterr().out
    for expected in ("Base", "Heltec V3", "v1.9", "Alice", "0: Public", "Could not read slots 2"):
        assert expected in shown
    assert channels == {0: "Public"}
    assert SECRET.hex() not in shown and str(SECRET) not in shown
    assert "987654" not in shown
    assert "\x1b" not in shown


def test_each_message_is_saved_before_the_next_is_read(tmp_path, capsys):
    file = tmp_path / "messages.jsonl"
    on_disk = []

    async def on_read():
        on_disk.append(saved(file))

    async def run():
        error = Event(EventType.ERROR, {"reason": "no_event_received"})
        radio = PretendRadio([direct("one"), error, direct("two 👋")], on_read)
        task = asyncio.create_task(radio_check.listen(radio, file, {}, {}))
        await radio.empty.wait()
        # A notice from the radio makes it look again at once.
        radio.replies.append(direct("three"))
        radio.empty.clear()
        radio.callbacks[EventType.MESSAGES_WAITING](None)
        await asyncio.wait_for(radio.empty.wait(), 5)
        radio.callbacks[EventType.DISCONNECTED](None)
        with pytest.raises(radio_check.CheckFailed, match="lost"):
            await task

    asyncio.run(run())
    assert on_disk[:4] == [[], ["one"], ["one"], ["one", "two 👋"]]
    assert saved(file) == ["one", "two 👋", "three"]
    assert f"[unknown {ALICE[:12]}]  one" in capsys.readouterr().out


def test_stopping_keeps_a_message_that_is_on_its_way(tmp_path):
    file = tmp_path / "messages.jsonl"

    async def run():
        asked, answer = asyncio.Event(), asyncio.Event()

        async def on_read():
            asked.set()
            await answer.wait()

        radio = PretendRadio([direct("late")], on_read)
        task = asyncio.create_task(radio_check.listen(radio, file, {}, {}))
        await asked.wait()
        task.cancel()
        await asyncio.sleep(0)
        answer.set()
        with pytest.raises(asyncio.CancelledError):
            await task

    asyncio.run(run())
    assert saved(file) == ["late"]


def test_gives_up_when_the_radio_stops_answering(tmp_path, monkeypatch):
    real_sleep = asyncio.sleep
    monkeypatch.setattr(asyncio, "sleep", lambda _seconds: real_sleep(0))

    async def run():
        radio = PretendRadio([Event(EventType.ERROR, {"reason": "timeout"})] * 6)
        await radio_check.listen(radio, tmp_path / "messages.jsonl", {}, {})

    with pytest.raises(radio_check.CheckFailed, match="stopped answering"):
        asyncio.run(run())
