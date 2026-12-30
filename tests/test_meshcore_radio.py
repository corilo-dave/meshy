"""How the real radio's answers are translated. The hardware itself is tried by hand."""

import asyncio

import pytest
from meshcore import EventType, MeshCore
from meshcore.events import Event

from meshy.config import RadioConfig
from meshy.radio import Incoming, MeshCoreRadio, RadioError, RadioLost, Sent

KEY = "a1" * 32
INFO = {"name": "Base", "public_key": KEY, "manual_add_contacts": True}


class Device:
    """Stands in for the library's MeshCore object. Every command gives `answer`."""

    def __init__(self):
        self.self_info = INFO
        self.is_connected = True
        self.handlers = {}
        self.commands = self
        self.called = []
        self.answer = Event(EventType.DEVICE_INFO, {"max_channels": 40, "model": "V3", "ver": "1"})

    def subscribe(self, event_type, handler):
        self.handlers[event_type] = handler

    def __getattr__(self, name):
        async def command(*values, **named):
            self.called.append((name, values, named))
            return self.answer

        return command


def use(monkeypatch, script, events=None):
    """Connect to a pretend device, then run the script with it."""
    device = Device()
    options = {}

    async def create(**named):
        options.update(named)
        return device

    monkeypatch.setattr(MeshCore, "create_ble", create)

    async def run():
        radio = MeshCoreRadio(RadioConfig(transport="ble"))
        info = await radio.connect(lambda *event: (events or []).append(event))
        assert (info.name, info.max_channels, info.manual_add_contacts) == ("Base", 40, True)
        # An empty address must mean "any", and only the supervisor reconnects.
        assert options == {"address": None, "auto_reconnect": False}
        return await script(radio, device)

    return asyncio.run(run())


@pytest.mark.parametrize(
    ("event", "expected"),
    [
        (Event(EventType.NO_MORE_MSGS, {}), None),
        (Event(EventType.CHANNEL_DATA_RECV, {}), Incoming("other")),
        (
            Event(
                EventType.CONTACT_MSG_RECV,
                {"pubkey_prefix": KEY[:12], "txt_type": 0, "sender_timestamp": 5, "text": "hi"},
            ),
            Incoming("dm", "hi", 5, 0, KEY[:12]),
        ),
        (
            Event(
                EventType.CHANNEL_MSG_RECV,
                {"channel_idx": 3, "txt_type": 0, "sender_timestamp": 5, "text": "Al: hi"},
            ),
            Incoming("channel", "Al: hi", 5, 0, slot=3),
        ),
    ],
)
def test_messages(monkeypatch, event, expected):
    async def script(radio, device):
        device.answer = event
        return await radio.next_message()

    assert use(monkeypatch, script) == expected


def test_sending(monkeypatch):
    async def script(radio, device):
        payload = {"expected_ack": b"\x01\x02\x03\x04", "suggested_timeout": 2500, "type": 1}
        device.answer = Event(EventType.MSG_SENT, payload)
        sent = await radio.send_direct(KEY, "hi", 99, 2)
        assert device.called[-1] == ("send_msg", (KEY, "hi"), {"timestamp": 99, "attempt": 2})
        return sent

    assert use(monkeypatch, script) == Sent("01020304", 2.5, flood=True)


def test_refusal_is_not_a_lost_connection(monkeypatch):
    async def script(radio, device):
        device.answer = Event(EventType.ERROR, {"error_code": 6, "code_string": "ILLEGAL"})
        with pytest.raises(RadioError, match="ILLEGAL"):
            await radio.set_time(1)
        device.is_connected = False
        with pytest.raises(RadioLost):
            await radio.set_time(1)

    use(monkeypatch, script)


def test_events(monkeypatch):
    events = [None]

    async def script(radio, device):
        device.handlers[EventType.ACK](Event(EventType.ACK, {"code": "01020304"}))
        device.handlers[EventType.MESSAGES_WAITING](Event(EventType.MESSAGES_WAITING, {}))
        device.handlers[EventType.DISCONNECTED](Event(EventType.DISCONNECTED, {}))

    use(monkeypatch, script, events)
    assert events[1:] == [("ack", "01020304"), ("waiting", None), ("lost", None)]


def test_unreachable(monkeypatch):
    async def fails(**named):
        raise ConnectionError("Failed to connect to device")

    monkeypatch.setattr(MeshCore, "create_ble", fails)
    with pytest.raises(RadioLost, match="over Bluetooth"):
        asyncio.run(MeshCoreRadio(RadioConfig()).connect(lambda *event: None))
