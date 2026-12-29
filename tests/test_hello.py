"""Hello world, against a pretend radio."""

import asyncio

import pytest
from meshcore import EventType
from meshcore.events import Event

from tools import hello
from tools.radio_check import CheckFailed

CONTACTS = {
    key: {"public_key": key, "adv_name": name, "type": kind}
    for key, name, kind in [("a1" * 32, "Alice", 1), ("b2" * 32, "Hilltop", 2)]
}


class PretendRadio:
    def __init__(self, ack=None, early=False):
        self.commands = self
        self.ack, self.early = ack, early
        self.sent = []

    def subscribe(self, event_type, callback):
        assert event_type == EventType.ACK
        self.on_ack = callback

    async def get_contacts(self, lastmod):
        return Event(EventType.CONTACTS, CONTACTS)

    async def send_msg(self, key, text, timestamp, attempt):
        self.sent.append((key, text, attempt))
        if self.ack:
            event = Event(EventType.ACK, {"code": self.ack})
            if self.early:
                self.on_ack(event)
            else:
                asyncio.get_running_loop().call_later(0.01, self.on_ack, event)
        payload = {"expected_ack": b"\x01\x02\x03\x04", "suggested_timeout": 100, "type": 0}
        return Event(EventType.MSG_SENT, payload)


@pytest.mark.parametrize("early", [True, False])
def test_delivered(early, capsys):
    radio = PretendRadio("01020304", early)
    asyncio.run(hello.say(radio, "alice", "Hello world"))
    assert radio.sent == [("a1" * 32, "Hello world", 0)]
    assert "Delivered" in capsys.readouterr().out


@pytest.mark.parametrize("ack", [None, "ffffffff"])
def test_only_the_right_confirmation_counts(ack, capsys):
    with pytest.raises(CheckFailed, match="Not confirmed"):
        asyncio.run(hello.say(PretendRadio(ack), "Alice", "Hello world"))
    assert "Delivered" not in capsys.readouterr().out


def test_sends_nothing_to_strangers_or_repeaters():
    radio = PretendRadio()
    for name in ("Bob", "Hilltop"):
        with pytest.raises(CheckFailed, match="does not know"):
            asyncio.run(hello.say(radio, name, "Hello world"))
    assert radio.sent == []


def test_person_can_be_chosen_by_key():
    assert hello.find_person(CONTACTS, "a1a1a1")["adv_name"] == "Alice"
