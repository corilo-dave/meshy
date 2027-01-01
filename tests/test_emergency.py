"""Check-ins and practice, against the simulated radio."""

import asyncio
import time

import pytest
from helpers import BOB, DM, PUBLIC, dm, group, scenario, until

from meshy.emergency import DAY, Emergency, read_check_in
from meshy.radio import Incoming
from meshy.service import Refused


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("(Sam) [OK] all 3 fine", ("ok", "Sam")),
        ("[HELP]", ("help", "")),
        ("(Kit) [HEADS UP] smoke", ("heads", "Kit")),
        ("@[Ann] (Sam) [OK] fine", ("ok", "Sam")),
        ("(Sam) [WARNING] ice", None),  # a label, but not about how somebody is
        ("(Sam) [NONSENSE] ice", None),
        ("Is (Sam) [OK]?", None),
        # As Meshy wrote them until the end of 2026
        ("OK - Sam: all 3 fine", ("ok", "Sam")),
        ("NEED HELP - Ann", ("help", "Ann")),
        ("TEST - Bob Lee: practice", ("test", "Bob Lee")),
        ("HEADS UP - Kit: smoke", ("heads", "Kit")),
        ("OK", None),
        ("ok then - see you", None),
        ("We NEED HELP - Ann", None),
    ],
)
def test_reading_check_ins(text, expected):
    assert read_check_in(text) == expected


def age(chat, id, seconds):
    """Make a sent message older, and everything after it stay as it is."""
    chat.db.sql.execute(
        "UPDATE messages SET created_at = created_at - ?, sent_at = sent_at - ?,"
        " delivered_at = delivered_at - ? WHERE id = ?",
        (seconds, seconds, seconds, id),
    )


async def hear(chat, *messages):
    chat.radio.deliver(*messages)
    await until(lambda: not chat.radio.inbox)
    await asyncio.sleep(0.02)


def said(name, text, second=1):
    return Incoming("channel", f"{name}: {text}", second, slot=1)


async def ready(chat):
    id, _ = await group(chat)
    emergency = Emergency(chat.service)
    emergency.configure([id])
    return id, emergency


async def check(chat, emergency, kind="test", name="Sam", note=""):
    chat.ids += 1
    id = emergency.check_in(kind, name, note, f"check-in-{chat.ids}")[0]["id"]
    await until(lambda: chat.status(id) in ("sent", "delivered", "failed"))
    return id


@scenario
async def test_choosing_who_to_tell(chat):
    async with chat.running():
        emergency = Emergency(chat.service)
        assert emergency.overview()["circle"] == []
        with pytest.raises(Refused, match="choose who"):
            emergency.check_in("ok", "Sam", "", "client-1")
        emergency.configure([DM])  # someone never written to before
        assert emergency.overview()["circle"][0]["title"] == "Alice"
        for bad in (f"dm-{BOB}", "ch-none", "", PUBLIC):
            with pytest.raises(Refused):
                emergency.configure([bad])
        assert emergency.overview()["circle"][0]["id"] == DM


@scenario
async def test_a_check_in_is_a_plain_signed_message(chat):
    async with chat.running():
        id, emergency = await ready(chat)
        await check(chat, emergency, "help", "Sam: Lee", "  no water\n at home ")
        assert chat.texts(id) == ["(Sam Lee) [HELP] no water at home"]
        view = emergency.overview()
        assert (view["mine"]["status"], view["active"]) == ("waiting", True)
        with pytest.raises(Refused, match="too long"):
            emergency.check_in("ok", "Sam", "x" * 160, "client-2")


@scenario
async def test_without_a_name_a_check_in_comes_from_the_radio(chat):
    async with chat.running():
        id, emergency = await ready(chat)
        await check(chat, emergency, "ok", "  ", "")
        assert chat.texts(id) == ["[OK]"]


@scenario
async def test_a_practice_with_a_group_needs_an_answer(chat):
    async with chat.running():
        id, emergency = await ready(chat)
        assert emergency.overview()["practice"]["due"]
        sent = await check(chat, emergency)
        age(chat, sent, 60)
        practice = emergency.overview()["practice"]
        assert practice["last_try"]["status"] == "waiting" and practice["last_success"] is None
        # Neither a practice of theirs nor this radio's own name is an answer.
        await hear(chat, said("Bob", "TEST - Bob: practice"), said("Test radio", "hi", 2))
        assert emergency.overview()["practice"]["last_success"] is None
        await hear(chat, said("Bob", "Got it", 3))
        practice = emergency.overview()["practice"]
        assert practice["last_success"]["by"] == "Bob" and not practice["due"]
        assert practice["last_try"]["status"] == "answered"
        assert not emergency.overview()["active"]  # practising is not an emergency


@scenario
async def test_what_came_before_it_was_sent_is_no_answer(chat):
    async with chat.running():
        id, emergency = await ready(chat)
        chat.radio.reachable = False
        chat.radio.drop()
        await until(lambda: not chat.service.connected)
        sent = emergency.check_in("test", "Sam", "", "client-1")[0]["id"]
        chat.db.sql.execute("UPDATE messages SET created_at = created_at - 60")
        assert emergency.overview()["practice"]["last_try"]["status"] == "queued"
        chat.radio.inbox.append(said("Bob", "earlier news"))
        chat.radio.reachable = True
        await until(lambda: chat.status(sent) == "sent")
        assert "earlier news" in chat.texts(id)
        assert emergency.overview()["practice"]["last_success"] is None


@scenario
async def test_a_practice_with_one_person_needs_their_radio(chat):
    async with chat.running():
        emergency = Emergency(chat.service)
        emergency.configure([DM])
        chat.radio.acks.extend([None, None, None])
        sent = await check(chat, emergency)
        await until(lambda: chat.status(sent) == "failed")
        assert emergency.overview()["practice"]["last_try"]["status"] == "failed"
        sent = await check(chat, emergency)
        await until(lambda: chat.status(sent) == "delivered")
        practice = emergency.overview()["practice"]
        assert practice["last_success"]["by"] == "Alice" and not practice["due"]


@scenario
async def test_reminder_after_the_chosen_time(chat):
    async with chat.running():
        emergency = Emergency(chat.service)
        emergency.configure([DM])
        sent = await check(chat, emergency)
        await until(lambda: chat.status(sent) == "delivered")
        age(chat, sent, 29 * DAY)
        assert emergency.overview()["practice"]["days"] == 30
        assert not emergency.overview()["practice"]["due"]
        emergency.configure(None, 14)  # "remind me in 14 days", so not now
        assert not emergency.overview()["practice"]["due"]
        chat.db.set("emergency_asked", str(int(time.time()) - 15 * DAY))
        assert emergency.overview()["practice"]["due"]
        # A later try that failed does not hide the last one that worked.
        chat.radio.acks.extend([None, None, None])
        failed = await check(chat, emergency)
        await until(lambda: chat.status(failed) == "failed")
        assert emergency.overview()["practice"]["last_success"]["by"] == "Alice"
        assert emergency.overview()["circle"][0]["id"] == DM  # kept


@scenario
async def test_someone_elses_check_in_does_not_answer_a_call_for_help(chat):
    async with chat.running():
        _, emergency = await ready(chat)
        age(chat, await check(chat, emergency, "help"), 60)
        await hear(chat, said("Zed", "NEED HELP - Zed"), said("Bob", "OK - Bob", 2))
        assert emergency.overview()["mine"]["status"] == "waiting"
        await hear(chat, said("Bob", "Coming to you now", 3))
        assert emergency.overview()["mine"]["answer"]["by"] == "Bob"


@scenario
async def test_an_answer_days_later_does_not_count(chat):
    async with chat.running():
        _, emergency = await ready(chat)
        age(chat, await check(chat, emergency), 3 * DAY)
        await hear(chat, said("Bob", "hello"))
        practice = emergency.overview()["practice"]
        assert practice["last_success"] is None
        assert practice["last_try"]["status"] == "unanswered"


@scenario
async def test_calls_for_help_stay_until_that_person_is_ok(chat):
    async with chat.running():
        _, emergency = await ready(chat)
        await hear(chat, said("Zed", "hello"), said("Oak St", "NEED HELP - Ann: hurt leg", 2))
        await hear(chat, said("Oak St", "OK - Sam: fine", 3), said("Zed", "TEST - Zed", 4))
        first, second = emergency.overview()["people"]
        assert first["name"] == "Oak St" and first["help"]["text"].endswith("hurt leg")
        assert first["kind"] == "ok"  # their latest, from someone else in the house
        assert second["name"] == "Zed" and second["help"] is None
        await hear(chat, said("Oak St", "(ann) [OK] better now", 5))
        assert all(person["help"] is None for person in emergency.overview()["people"])


def test_nobody_else_is_told_who_was_chosen(chat):
    async def run():
        async with chat.running():
            Emergency(chat.service).configure([DM], 7)
            assert chat.radio.calls("send_direct") == []

    asyncio.run(run())


@scenario
async def test_a_heads_up_is_a_warning_and_not_a_call_for_help(chat):
    async with chat.running():
        id, emergency = await ready(chat)
        (sent,) = emergency.check_in("heads", "Sam", "smoke", "client-1")
        assert sent["text"] == "(Sam) [HEADS UP] smoke"
        assert emergency.overview()["mine"]["text"].startswith("(Sam) [HEADS UP]")
        await hear(chat, said("Bob", "NEED HELP - Bob", 1), said("Bob", "HEADS UP - Bob: fire", 2))
        (bob,) = emergency.overview()["people"]
        assert bob["kind"] == "heads"
        assert bob["help"]["text"] == "NEED HELP - Bob"  # it still stands


@scenario
async def test_telling_only_a_part_of_the_circle(chat):
    async with chat.running():
        id, emergency = await ready(chat)
        emergency.configure([DM, id])
        emergency.check_in("ok", "Sam", "", "client-1", DM)
        assert chat.texts(DM) == ["(Sam) [OK]"] and chat.texts(id) == []
        assert emergency.overview()["circle"][0]["id"] == id
        with pytest.raises(Refused):
            emergency.check_in("ok", "Sam", "", "client-2", "ch-none")


@scenario
async def test_a_circle_of_a_group_and_a_person(chat):
    async with chat.running():
        id, _ = await group(chat)
        emergency = Emergency(chat.service)
        emergency.configure([DM, id, DM])
        assert [one["id"] for one in emergency.overview()["circle"]] == [id, DM]  # groups first
        with pytest.raises(Refused, match="too long"):
            emergency.send("client-1", "x" * 155)  # fits in private only, so nobody gets it
        assert not chat.texts(id) and not chat.texts(DM)
        sent = emergency.check_in("test", "Sam", "", "client-2")
        assert len(sent) == 2 and emergency.check_in("test", "Sam", "", "client-2") == [
            chat.db.message(one["id"]) for one in sent
        ]  # pressed twice, sent once
        await until(lambda: {chat.status(m["id"]) for m in sent} == {"sent", "delivered"})
        practice = emergency.overview()["practice"]
        assert [bool(part["last_success"]) for part in practice["parts"]] == [False, True]
        assert practice["last_success"] is None and practice["due"]
        assert practice["last_try"]["status"] == "waiting"
        for message in sent:
            age(chat, message["id"], 60)
        await hear(chat, said("Bob", "Got it"))  # one of the group is enough
        practice = emergency.overview()["practice"]
        assert practice["last_success"] and not practice["due"]
        assert practice["last_try"]["status"] == "answered"


@scenario
async def test_who_is_in_the_circle_twice_is_one_person(chat):
    async with chat.running():
        id, emergency = await ready(chat)
        emergency.configure([id, DM])
        await hear(chat, said("Alice", "[HELP] flood"))
        assert emergency.overview()["people"][0]["help"]["conversation_id"] == id
        await hear(chat, dm("[OK] never mind", 2))
        (alice,) = emergency.overview()["people"]
        assert alice["help"] is None and alice["conversation_id"] == DM


@scenario
async def test_a_group_that_one_left_is_no_longer_in_the_circle(chat):
    async with chat.running():
        id, emergency = await ready(chat)
        await chat.service.leave_channel(id)
        assert emergency.overview()["circle"] == []
