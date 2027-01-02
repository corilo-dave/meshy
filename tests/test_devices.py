"""Room servers and sensors, against the simulated radio."""

import asyncio
import time

import pytest
from helpers import ALICE, PUBLIC, scenario, until

from meshy.devices import change
from meshy.fake_radio import fake_key
from meshy.radio import Contact, Incoming, Login, to_login
from meshy.service import Refused

ROOM, SENSOR = fake_key("Hill room"), fake_key("Creek")
CHAT = f"dm-{ROOM}"


def add(chat, password="hello", role=2):
    chat.radio.people += [Contact(ROOM, "Hill room", 3, 1000, 2), Contact(SENSOR, "Creek", 4)]
    chat.radio.passwords = {ROOM: (password, role), SENSOR: ("hello", 0)}


def post(author, text, written, second=None):
    return Incoming("dm", text, written, 2, ROOM[:12], author=author)


def device(chat, key=ROOM):
    return next(d for d in chat.service.devices.overview() if d["public_key"] == key)


async def finished(chat, key=ROOM):
    await until(lambda: device(chat, key)["doing"] is None)
    return device(chat, key)


@pytest.mark.parametrize(
    ("payload", "accepted", "role"),
    [
        ({"permissions": 0, "acl_permissions": 2}, True, 2),
        ({"permissions": 1, "acl_permissions": 0xC3}, True, 3),
        ({"permissions": 2}, True, 0),
        ({"permissions": 0}, True, 2),
        ({"permissions": 1}, True, 3),
        ({}, False, None),
    ],
)
def test_roles(payload, accepted, role):
    assert to_login({"pubkey_prefix": "ab", **payload}, accepted) == Login("ab", role)


@scenario
async def test_logging_in_and_posting(chat):
    add(chat)
    async with chat.running():
        assert (device(chat)["kind"], device(chat)["can_write"]) == ("room", False)
        with pytest.raises(Refused):
            chat.send("too early", CHAT)
        chat.service.devices.login(ROOM, "hello")
        assert device(chat)["doing"] == "login"
        with pytest.raises(Refused, match="Still waiting"):
            chat.service.devices.login(ROOM, "hello")
        view = await finished(chat)
        assert view["can_write"] and view["problem"] is None and view["role"] == 2
        room = chat.service.conversation(CHAT)
        assert (room["device"], room["can_send"], room["limit"]) == ("room", True, 150)
        id = chat.send("Hello room", CHAT)
        await until(lambda: chat.status(id) == "delivered")
        with pytest.raises(Refused, match="too long"):
            chat.send("x" * 151, CHAT)
        # The password works again without typing it, and is never told to a page.
        chat.service.devices.login(ROOM, None)
        await finished(chat)
        assert len(chat.radio.calls("login")) == 2
        assert "hello" not in str(chat.events).replace("Hello", "") + str(chat.service.people())


@scenario
async def test_a_wrong_password_gets_no_answer(chat):
    add(chat)
    async with chat.running():
        chat.service.devices.login(ROOM, "wrong")
        view = await finished(chat)
        assert "password is wrong" in view["problem"] and not view["can_write"]
        with pytest.raises(Refused, match="password first"):
            chat.service.devices.login(ROOM, None)
        assert chat.db.login(ROOM) is None


@scenario
async def test_read_only_rooms(chat):
    add(chat, role=1)
    async with chat.running():
        chat.service.devices.login(ROOM, "hello")
        view = await finished(chat)
        assert view["role"] == 1 and not view["can_write"]
        assert not chat.service.conversation(CHAT)["can_send"]


@scenario
async def test_posts_have_their_author_and_time(chat):
    add(chat)
    async with chat.running():
        hour_ago = int(time.time()) - 3600
        old = post(ALICE[:8], "Written an hour ago", hour_ago)
        chat.radio.deliver(old, old, post("deadbeef", "From a stranger", hour_ago + 5))
        await until(lambda: len(chat.texts(CHAT)) == 2)
        first, second = chat.db.messages(CHAT, None, 9)
        assert (first["sender_name"], first["created_at"]) == ("Alice", hour_ago)
        assert second["sender_name"] == "deadbeef"
        chat.service.rename(ALICE, "Al")
        assert chat.db.messages(CHAT, None, 9)[0]["sender_name"] == "Al"
        assert chat.service.conversation(CHAT)["unread"] == 2


@scenario
async def test_sensors(chat):
    add(chat)
    readings = ({"channel": 1, "type": "voltage", "value": 3.9},)
    async with chat.running():
        chat.service.devices.ask_readings(SENSOR)
        assert "No answer" in (await finished(chat, SENSOR))["problem"]
        chat.radio.readings[SENSOR] = readings
        for _ in range(2):
            chat.service.devices.ask_readings(SENSOR)
            view = await finished(chat, SENSOR)
        assert view["problem"] is None and view["latest"][0]["value"] == 3.9
        assert len(chat.service.devices.history(SENSOR)["readings"]) == 2
        # An alert is a plain message, and nobody can write back.
        chat.radio.deliver(Incoming("dm", "Water is high", 7, sender=SENSOR[:12]))
        await until(lambda: chat.texts(f"dm-{SENSOR}"))
        assert not chat.service.conversation(f"dm-{SENSOR}")["can_send"]


@scenario
async def test_waiting_for_an_answer_holds_nothing_up(chat):
    add(chat)
    async with chat.running():
        chat.radio.ack_timeout = 0.5
        chat.service.devices.login(ROOM, "wrong")
        await until(lambda: chat.radio.calls("login"))
        await chat.service.announce()
        assert device(chat)["doing"] == "login"


@scenario
async def test_losing_the_radio_while_waiting(chat):
    add(chat)
    async with chat.running():
        chat.radio.ack_timeout = 5
        chat.service.devices.login(ROOM, "hello")
        await until(lambda: chat.radio.calls("login"))
        chat.radio.ack_timeout = 0.05
        chat.radio.drop()
        await until(lambda: not chat.service.connected)
        await until(lambda: chat.service.connected)
        chat.service.devices.login(ROOM, "hello")
        assert (await finished(chat))["can_write"]


@scenario
async def test_finding_and_removing_a_room(chat):
    async with chat.running():
        chat.radio.emit("found", Contact(ROOM, "Hill room", 3, 1000))
        await asyncio.sleep(0)
        assert chat.db.found()[0]["type"] == 3
        assert (await chat.service.add_found(ROOM))["type"] == 3
        chat.radio.passwords[ROOM] = ("hello", 2)
        chat.service.devices.login(ROOM, "hello")
        await finished(chat)
        await chat.service.remove_person(ROOM)
        assert chat.service.devices.overview() == [] and chat.db.login(ROOM) is None
        with pytest.raises(Refused):
            chat.service.devices.login(ALICE, "hello")


HILL = fake_key("Hill")


async def managed(chat, role=3):
    """A repeater that we are logged in to."""
    chat.radio.people += [Contact(HILL, "Hill", 2, 1000, 1)]
    chat.radio.passwords = {HILL: ("secret", role)}
    chat.radio.emit("contacts", None)
    await until(lambda: chat.db.contact(HILL))
    chat.service.devices.login(HILL, "secret")
    return await finished(chat, HILL)


def told(chat):
    return [call[2][3:] for call in chat.radio.calls("send_command")]


@scenario
async def test_a_repeater_is_listed_once_logged_in(chat):
    async with chat.running():
        assert await managed(chat)
        hill = device(chat, HILL)
        assert (hill["kind"], hill["role"]) == ("repeater", 3)
        assert "secret" not in str(chat.service.devices.overview()) + str(chat.events)
        assert f"dm-{HILL}" not in [c["id"] for c in chat.service.conversations()]
        chat.service.devices.forget(HILL)
        assert HILL not in [d["public_key"] for d in chat.service.devices.overview()]


@scenario
async def test_what_a_repeater_says(chat):
    async with chat.running():
        await managed(chat)
        for job in ("status", "neighbours", "settings"):
            chat.service.devices.manage(HILL, job, "")
            assert not (await finished(chat, HILL))["problem"]
        facts = device(chat, HILL)["facts"]
        assert facts["status"]["bat"] == 4110 and len(facts["neighbours"]["neighbours"]) == 3
        assert facts["settings"]["tx"] == "20" and facts["settings"]["version"].startswith("v1")
        assert facts["repeat"]["repeat"] == "on"
        settings = ["get name", "get repeat", "get tx", "get radio", "ver"]
        # Logging in and checking on it both ask whether it repeats.
        assert told(chat) == ["get repeat", "get repeat", *settings]
        stamps = [call[3] for call in chat.radio.calls("send_command")]
        assert stamps == sorted(set(stamps))  # it ignores a command that is not newer


@scenario
async def test_changing_a_repeater(chat):
    async with chat.running():
        await managed(chat)
        chat.service.devices.manage(HILL, "settings", "")
        await finished(chat, HILL)
        before = len(told(chat))
        for job, value in (("announce", ""), ("tx", "14"), ("position", "49.3,-123.1")):
            chat.service.devices.manage(HILL, job, value)
            assert (await finished(chat, HILL))["news"]
        assert told(chat)[before:] == [
            "advert",
            "set tx 14",
            "set lat 49.30000",
            "set lon -123.10000",
        ]
        assert device(chat, HILL)["facts"]["settings"]["tx"] == "14"
        chat.radio.settings[HILL]["ahead"] = True
        chat.service.devices.manage(HILL, "clock", "")
        assert "ahead" in (await finished(chat, HILL))["problem"]


@scenario
async def test_a_restart_is_sent_once(chat):
    async with chat.running():
        await managed(chat)
        chat.service.devices.manage(HILL, "restart", "")
        assert "minute" in (await finished(chat, HILL))["news"]
        assert [call[2] for call in chat.radio.calls("send_command")][1:] == ["reboot"]


@scenario
async def test_whether_it_repeats(chat):
    async with chat.running():
        await managed(chat)
        assert device(chat, HILL)["facts"]["repeat"]["repeat"] == "on"
        chat.service.devices.manage(HILL, "repeat", "off")
        assert "no longer" in (await finished(chat, HILL))["news"]
        assert device(chat, HILL)["facts"]["repeat"]["repeat"] == "off"
        chat.radio.settings[HILL]["repeat"] = "on"  # from somewhere else
        chat.service.devices.manage(HILL, "status", "")
        assert (await finished(chat, HILL))["facts"]["repeat"]["repeat"] == "on"


@scenario
async def test_whom_it_heard_before(chat):
    async with chat.running():
        await managed(chat)
        now = int(time.time())
        old = [
            {"pubkey": "0badcafe", "secs_ago": 60, "snr": 5},
            {"pubkey": "0ddba110", "secs_ago": 7 * 86400, "snr": 5},
            {"pubkey": fake_key("Seymour")[:8], "secs_ago": 60, "snr": 1},
        ]
        chat.db.save_repeater_facts(HILL, "neighbours", {"neighbours": old})
        chat.db.sql.execute("UPDATE repeater_facts SET at = ?", (now - 3600,))
        chat.service.devices.manage(HILL, "neighbours", "")
        found = (await finished(chat, HILL))["facts"]["neighbours"]["neighbours"]
        assert len(found) == 4 and found[0]["snr"] == 7.5
        assert found[3]["pubkey"] == "0badcafe" and found[3]["secs_ago"] >= 3660


@scenario
async def test_whom_the_messages_show_it_hears(chat):
    async with chat.running():
        await managed(chat)
        ways = [
            ("aabb", "9effdd", HILL[:6]),
            ("9eff", HILL[:4]),
            (HILL[:4], "1234"),  # it heard the sender itself
            ("77", HILL[:2]),  # one byte could be another one
        ]
        for n, way in enumerate(ways):
            heard = Incoming("channel", f"Alice: {n}", n + 1, slot=0, hops=len(way), path=way)
            chat.radio.deliver(heard)
        await until(lambda: len(chat.texts(PUBLIC)) == 4)
        (one,) = device(chat, HILL)["brought"]
        assert (one["start"], one["messages"]) == ("9effdd", 2)


@scenario
async def test_only_an_admin_changes_a_repeater(chat):
    async with chat.running():
        await managed(chat, role=0)
        with pytest.raises(Refused, match="admin"):
            chat.service.devices.manage(HILL, "announce", "")
        chat.service.devices.manage(HILL, "status", "")
        assert (await finished(chat, HILL))["facts"]["status"]


@pytest.mark.parametrize(
    ("job", "value"),
    [
        ("name", "a:b"),
        ("name", "x" * 24),
        ("name", "two\nlines"),
        ("tx", "23"),
        ("tx", "-1"),
        ("repeat", "off; reboot"),
        ("position", "91,0"),
        ("position", "49.3,-123.1 erase"),
        ("set freq", "915"),
        ("poweroff", ""),
        ("guest", ""),
        ("guest", "two words"),
        ("guest", "x" * 16),
        ("guest", "Straße"),
        ("readonly", "maybe"),
    ],
)
def test_nothing_else_reaches_a_repeater(job, value):
    with pytest.raises(Refused):
        change(job, value)


@scenario
async def test_looking_after_a_room(chat):
    add(chat, role=3)
    async with chat.running():
        rooms = chat.service.devices
        rooms.login(ROOM, "hello")
        assert (await finished(chat))["can_write"]  # an admin still writes there
        for job in ("status", "settings"):
            rooms.manage(ROOM, job, "")
            assert not (await finished(chat))["problem"]
        facts = device(chat)["facts"]
        assert facts["status"]["posts"] == 17_300
        assert facts["settings"]["guest.password"] == "hello"
        for job, value in (("guest", "Oak-Street_7"), ("readonly", "on"), ("name", "Block 5")):
            rooms.manage(ROOM, job, value)
            assert (await finished(chat))["news"]
        assert told(chat)[-3:] == [
            "set guest.password Oak-Street_7",
            "set allow.read.only on",
            "set name Block 5",
        ]
        settings = device(chat)["facts"]["settings"]
        assert (settings["guest.password"], settings["allow.read.only"]) == ("Oak-Street_7", "on")
        with pytest.raises(Refused):
            rooms.manage(ROOM, "neighbours", "")
        rooms.forget(ROOM)
        assert not device(chat)["can_write"] and device(chat)["facts"] == {}
        assert not chat.service.conversation(CHAT)["can_send"]


@scenario
async def test_only_a_room_has_a_guest_password(chat):
    async with chat.running():
        await managed(chat)
        with pytest.raises(Refused):
            chat.service.devices.manage(HILL, "guest", "hello")
