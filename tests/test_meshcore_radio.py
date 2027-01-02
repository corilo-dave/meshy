"""How the real radio's answers are translated. The hardware itself is tried by hand."""

import asyncio

import pytest
from meshcore import EventType, MeshCore
from meshcore.events import Event

from meshy.config import RadioConfig
from meshy.radio import (
    Contact,
    GroupPacket,
    Heard,
    Incoming,
    Login,
    MeshCoreRadio,
    RadioError,
    RadioFull,
    RadioLost,
    RadioSilent,
    Sent,
    Telemetry,
    position,
    split_path,
    trouble,
)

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

    def set_decrypt_channel_logs(self, on):
        assert on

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
        info = await radio.connect(lambda *event: events is None or events.append(event))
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
                {"pubkey_prefix": KEY[:12], "txt_type": 0, "sender_timestamp": 5, "text": "hi"}
                | {"SNR": 3.5, "path_len": 255},
            ),
            Incoming("dm", "hi", 5, 0, KEY[:12], snr=3.5, hops=None),
        ),
        (
            Event(
                EventType.CHANNEL_MSG_RECV,
                {"channel_idx": 3, "txt_type": 0, "sender_timestamp": 5, "text": "Al: hi"}
                | {"SNR": -2, "path_len": 2, "path_hash_mode": 1, "path": "A1b2c3d4"},
            ),
            Incoming("channel", "Al: hi", 5, 0, slot=3, snr=-2, hops=2, path=("a1b2", "c3d4")),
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


def test_rooms_and_sensors(monkeypatch):
    async def script(radio, device):
        payload = {"expected_ack": b"\x01\x02\x03\x04", "suggested_timeout": 9000, "type": 0}
        device.answer = Event(EventType.MSG_SENT, payload)
        assert await radio.login(KEY, "hello") == Sent("", 9.0, flood=False)
        assert device.called[-1][:2] == ("send_login", (KEY, "hello"))
        assert (await radio.request_telemetry(KEY)).ack == "01020304"
        said = {"pubkey_prefix": KEY[:12], "permissions": 0, "acl_permissions": 2}
        device.handlers[EventType.LOGIN_SUCCESS](Event(EventType.LOGIN_SUCCESS, said))
        device.handlers[EventType.LOGIN_FAILED](Event(EventType.LOGIN_FAILED, {}))
        readings = [{"channel": 1, "type": "voltage", "value": 3.9}]
        answer = {"tag": "01020304", "lpp": readings}
        device.handlers[EventType.TELEMETRY_RESPONSE](Event(EventType.TELEMETRY_RESPONSE, answer))

    events = []
    use(monkeypatch, script, events)
    assert events[-3:] == [
        ("login", Login(KEY[:12], 2)),
        ("login", Login("", None)),
        ("telemetry", Telemetry("01020304", ({"channel": 1, "type": "voltage", "value": 3.9},))),
    ]


def test_who_may_ask_for_our_battery(monkeypatch):
    async def script(radio, device):
        device.self_info = {**INFO, "telemetry_mode_loc": 2}
        await radio.set_answers(True)
        # Nobody gets to know where it is because of this.
        assert [c[:2] for c in device.called[-2:]] == [
            ("set_telemetry_mode_base", (1,)),
            ("set_telemetry_mode_loc", (1,)),
        ]
        contact = {"public_key": KEY, "flags": 5, "out_path": "8ea1", "out_path_len": 2}
        device.answer = Event(EventType.NEXT_CONTACT, contact)
        await radio.mark_contact(KEY, True)
        assert device.called[-2:] == [
            ("get_contact_by_key", (bytes.fromhex(KEY),), {}),
            ("change_contact_flags", (contact, 7), {}),
        ]
        contact["flags"] = 7
        await radio.mark_contact(KEY, False)
        assert device.called[-1][1] == (contact, 5)

    use(monkeypatch, script)


def test_silence_is_not_a_refusal(monkeypatch):
    async def script(radio, device):
        device.answer = Event(EventType.ERROR, {"reason": "no_event_received"})
        with pytest.raises(RadioSilent) as silence:
            await radio.set_time(1)
        assert "did not answer" in trouble("set_time", silence.value)
        device.answer = Event(EventType.ERROR, {"error": "broken pipe"})
        with pytest.raises(RadioError, match="broken pipe") as refusal:
            await radio.set_time(1)
        assert "refused" in trouble("set_time", refusal.value)

    use(monkeypatch, script)


def test_refusal_is_not_a_lost_connection(monkeypatch):
    async def script(radio, device):
        device.answer = Event(EventType.ERROR, {"error_code": 6, "code_string": "ILLEGAL"})
        with pytest.raises(RadioError, match="ILLEGAL"):
            await radio.set_time(1)
        device.is_connected = False
        with pytest.raises(RadioLost):
            await radio.set_time(1)

    use(monkeypatch, script)


def test_adding_and_finding(monkeypatch):
    events = [None]

    async def script(radio, device):
        await radio.add_contact(Contact(KEY, "Al", 1, 7, position=(1.5, -2.5)))
        name, (details,), _ = device.called[-1]
        assert name == "add_contact"
        assert (details["out_path_len"], details["last_advert"]) == (-1, 7)
        # What the library hands out for someone new is the same shape as what it takes.
        device.handlers[EventType.NEW_CONTACT](Event(EventType.NEW_CONTACT, details))
        full = {"error_code": 3, "code_string": "ERR_CODE_TABLE_FULL"}
        device.answer = Event(EventType.ERROR, full)
        with pytest.raises(RadioFull):
            await radio.add_contact(Contact(KEY, "Al", 1))

    use(monkeypatch, script, events)
    assert ("found", Contact(KEY, "Al", 1, 7, position=(1.5, -2.5))) in events


def test_events(monkeypatch):
    events = [None]

    async def script(radio, device):
        device.handlers[EventType.ACK](Event(EventType.ACK, {"code": "01020304"}))
        device.handlers[EventType.MESSAGES_WAITING](Event(EventType.MESSAGES_WAITING, {}))
        for route in (1, 2):
            packet = {"snr": 1.5, "rssi": -99, "path_len": 3, "route_type": route}
            device.handlers[EventType.RX_LOG_DATA](Event(EventType.RX_LOG_DATA, packet))
        group = {"payload_type": 5, "pkt_payload": b"sealed", "path_len": 0, "route_type": 1}
        for more in ({}, {"chan_name": "Family"}):
            device.handlers[EventType.RX_LOG_DATA](Event(EventType.RX_LOG_DATA, group | more))
        device.handlers[EventType.DISCONNECTED](Event(EventType.DISCONNECTED, {}))

    use(monkeypatch, script, events)
    assert events[1:] == [
        ("ack", "01020304"),
        ("waiting", None),
        ("heard", Heard(1.5, -99, 3)),
        ("heard", Heard(1.5, -99, None)),  # its list is of repeaters still to come
        ("heard", Heard(None, None, 0)),
        ("group", GroupPacket(b"sealed", joined=False)),
        ("heard", Heard(None, None, 0)),
        ("group", GroupPacket(b"sealed", joined=True)),
        ("lost", None),
    ]


@pytest.mark.parametrize(
    ("lat", "lon", "expected"), [(49.5, -123.1, (49.5, -123.1)), (0, 0, None), (900, 1, None)]
)
def test_positions(lat, lon, expected):
    assert position({"adv_lat": lat, "adv_lon": lon}) == expected


@pytest.mark.parametrize(
    ("path", "hops", "mode", "expected"),
    [
        ("a1b2c3", 3, 0, ("a1", "b2", "c3")),
        ("a1b2c3", 1, 2, ("a1b2c3",)),
        ("a1b2c3", 2, 0, ()),  # another copy of the message, which came another way
        ("", 0, 0, ()),
        (None, 3, 0, ()),
        ("a1", None, -1, ()),
    ],
)
def test_paths(path, hops, mode, expected):
    assert split_path(path, hops, mode) == expected


def test_unreachable(monkeypatch):
    async def fails(**named):
        raise ConnectionError("Failed to connect to device")

    monkeypatch.setattr(MeshCore, "create_ble", fails)
    with pytest.raises(RadioLost, match="over Bluetooth"):
        asyncio.run(MeshCoreRadio(RadioConfig()).connect(lambda *event: None))


def test_asking_a_repeater(monkeypatch):
    events = []

    async def script(radio, device):
        payload = {"expected_ack": b"\x01\x02\x03\x04", "suggested_timeout": 2000, "type": 0}
        device.answer = Event(EventType.MSG_SENT, payload)
        assert (await radio.request_status(KEY)).ack == "01020304"
        assert (await radio.request_neighbours(KEY)).timeout == 2
        await radio.send_command(KEY, "ab|advert", 1000)
        name, values, named = device.called[-1]
        assert (name, values) == ("send_cmd", (KEY, "ab|advert"))
        assert named == {"timestamp": 1000, "dst_type": 2}
        _, _, named = device.called[-2]
        assert len(named["data"]) == 10 and named["context"] == {"pubkey_prefix_length": 4}
        status = Event(EventType.STATUS_RESPONSE, {"bat": 4100}, {"tag": "01020304"})
        device.handlers[EventType.STATUS_RESPONSE](status)

    use(monkeypatch, script, events)
    assert [(kind, value.tag, value.facts) for kind, value in events if kind == "answer"] == [
        ("answer", "01020304", {"bat": 4100})
    ]


def test_a_part_that_windows_blocks(monkeypatch):
    """Smart App Control can block one file of the encryption library."""

    def blocked(*_):
        raise OSError("An Application Control policy has blocked this file")

    monkeypatch.setattr("meshy.radio.AES.new", blocked)
    asked = []
    monkeypatch.setattr(Device, "set_decrypt_channel_logs", lambda self, on: asked.append(on))

    async def script(radio, device):
        assert not asked

    use(monkeypatch, script)


def test_the_key_of_the_radio(monkeypatch):
    async def script(radio, device):
        device.answer = Event(EventType.PRIVATE_KEY, {"private_key": b"k" * 64})
        assert await radio.private_key() == b"k" * 64
        device.answer = Event(EventType.DISABLED, {"reason": "private_key_export_disabled"})
        with pytest.raises(RadioError):
            await radio.private_key()
        device.answer = Event(EventType.OK, {})
        await radio.set_private_key(b"n" * 64)
        assert device.called[-1] == ("import_private_key", (b"n" * 64,), {})

    use(monkeypatch, script)


def test_whom_a_radio_adds_by_itself(monkeypatch):
    """Newer firmware has exceptions while one chooses, one for each kind of contact."""

    async def script(radio, device):
        def changes(name):
            return [values for called, values, _ in device.called if called == name]

        device.answer = Event(EventType.AUTOADD_CONFIG, {"config": 0b00111, "max_hops": 3})
        info = await radio._info(INFO)
        assert (info.manual_add_contacts, info.auto_adds, info.auto_add_hops) == (True, 7, 3)
        device.called.clear()
        await radio.set_manual_add(True)  # nobody, and what happens once it is full stays
        assert changes("set_autoadd_config") == [(1, None)]
        device.called.clear()
        await radio.set_manual_add(True, 4, 1)
        assert changes("set_autoadd_config") == [(4, 1)]
        device.called.clear()
        await radio.set_manual_add(False)
        assert changes("set_manual_add_contacts") == [(False,)]
        assert not changes("set_autoadd_config")
        device.answer = Event(EventType.ERROR, {})  # older firmware
        assert await radio._auto_adds() == {}

    use(monkeypatch, script)
