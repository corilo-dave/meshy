"""The chat rules, against the simulated radio."""

import asyncio
import hashlib
import time

import pytest
from helpers import ALICE, BOB, DM, PUBLIC, dm, group, scenario, until

from meshy.db import Database
from meshy.fake_radio import FakeRadio, fake_key
from meshy.groups import Groups
from meshy.radio import Contact, Heard, Incoming
from meshy.service import Refused, channel_id, take_invite

# Receiving


@scenario
async def test_message_is_on_disk_before_the_next_is_read(chat):
    seen = []
    original = chat.radio.next_message

    async def spy():
        other = Database(chat.path)
        seen.append([r["text"] for r in other.sql.execute("SELECT text FROM messages")])
        other.close()
        return await original()

    chat.radio.next_message = spy
    chat.radio.inbox.extend([dm("one", 1), dm("two", 2)])
    async with chat.running():
        assert seen[:3] == [[], ["one"], ["one", "two"]]


@scenario
async def test_repeats_appear_once(chat):
    async with chat.running():
        chat.radio.deliver(dm("again"), dm("again"), dm("again"), dm("again", 2))
        await until(lambda: len(chat.texts()) == 2 and not chat.radio.inbox)
        channel = Incoming("channel", "Alice: hey", 5, slot=0)
        chat.radio.deliver(channel, channel, Incoming("channel", "Bob: hey", 5, slot=0))
        await until(lambda: len(chat.texts(PUBLIC)) == 2 and not chat.radio.inbox)
        assert len([k for k, _ in chat.events if k == "message"]) == 4


@scenario
async def test_channel_senders_are_split_from_the_text(chat):
    async with chat.running():
        chat.radio.deliver(
            Incoming("channel", "Al: see: this", 1, slot=0), Incoming("channel", "bare", 2, slot=0)
        )
        await until(lambda: len(chat.texts(PUBLIC)) == 2)
        rows = chat.db.messages(PUBLIC, None, 10)
        assert [(m["sender_name"], m["text"]) for m in rows] == [("Al", "see: this"), ("", "bare")]


@scenario
async def test_unknown_sender_is_merged_when_known(chat):
    bob = fake_key("Bob")
    async with chat.running():
        chat.service.contacts_interval = 0
        chat.radio.deliver(dm("who am I", sender=bob[:12]))
        await until(lambda: chat.texts(f"dm-{bob[:12]}") == ["who am I"])
        with pytest.raises(Refused):
            chat.send(conversation=f"dm-{bob[:12]}")
        chat.radio.people.append(Contact(bob, "Bob", 1))
        chat.radio.emit("contacts")
        await until(lambda: chat.texts(f"dm-{bob}") == ["who am I"])
        assert chat.db.conversation(f"dm-{bob[:12]}") is None
        assert chat.db.conversation(f"dm-{bob}")["title"] == "Bob"


@scenario
async def test_other_kinds_are_skipped_and_errors_retried(chat):
    chat.radio.errors["next_message"] = 3
    chat.radio.inbox.extend([Incoming("other"), dm("signed", text_type=2), dm("plain")])
    async with chat.running():
        assert chat.texts() == ["plain"]


@scenario
async def test_unread_counts(chat):
    async with chat.running():
        chat.radio.deliver(dm("a", 1), dm("b", 2))
        await until(lambda: len(chat.texts()) == 2)
        assert chat.service.conversation(DM)["unread"] == 2
        first = chat.db.messages(DM, None, 10)[0]["id"]
        assert chat.service.mark_read(DM, first)["unread"] == 1
        # A number from the future does not hide messages that have not come yet.
        assert chat.service.mark_read(DM, 10**9)["unread"] == 0
        chat.radio.deliver(dm("c", 3))
        await until(lambda: chat.service.conversation(DM)["unread"] == 1)


@scenario
async def test_an_open_channel_says_whether_it_names_us(chat):
    async with chat.running():
        chat.radio.deliver(Incoming("channel", "Ann: morning all", 1, slot=0))
        await until(lambda: chat.service.conversation(PUBLIC)["unread"] == 1)
        assert not chat.service.conversation(PUBLIC)["mentioned"]
        text = f"Ann: @[{chat.service.name}] are you there?"
        chat.radio.deliver(Incoming("channel", text, 2, slot=0))
        await until(lambda: chat.service.conversation(PUBLIC)["unread"] == 2)
        assert chat.service.conversation(PUBLIC)["mentioned"]
        chat.service.mark_read(PUBLIC, 10**9)
        assert not chat.service.conversation(PUBLIC)["mentioned"]


@scenario
async def test_signal_details_are_saved(chat):
    chat.radio.inbox.extend([dm("a", 1, snr=-3.25, hops=2, path=("a1", "b2")), dm("b", 2)])
    async with chat.running():
        rows = chat.db.messages(DM, None, 10)
        assert [(m["snr"], m["hops"]) for m in rows] == [(-3.25, 2), (None, None)]
        assert [m["path"] for m in rows] == ["a1 b2", ""]
        chat.radio.emit("found", Contact("b2" * 32, "Hill", 2, position=(49.5, -123.1)))
        hill = {"key": "b2b2b2b2", "name": "Hill", "lat": 49.5, "lon": -123.1}
        assert chat.service.people()["repeaters"] == [hill]


@scenario
async def test_firmware_without_statistics_stays_connected(chat):
    chat.battery_interval = 0.01
    chat.radio.errors["stats"] = 10**6
    async with chat.running():
        await until(lambda: len(chat.radio.calls("battery")) > 5)
        assert chat.service.connected and chat.service.stats is None


def test_an_older_database_is_upgraded(tmp_path):
    path = tmp_path / "old.db"
    old = Database(path)
    columns = (("messages", "snr"), ("messages", "hops"), ("contacts", "hops"), ("contacts", "lat"))
    for table, column in columns:
        old.sql.execute(f"ALTER TABLE {table} DROP COLUMN {column}")
    id = old.open_unknown_dm("a1" * 6)
    values = (id, "in", "kept", 1, 1)
    old.sql.execute(
        "INSERT INTO messages (conversation_id, direction, text, sender_ts, created_at)"
        " VALUES (?, ?, ?, ?, ?)",
        values,
    )
    old.close()
    new = Database(path)
    assert [(m["text"], m["snr"]) for m in new.messages(id, None, 10)] == [("kept", None)]
    new.close()


# Sending


@pytest.mark.parametrize("answers", [["late"], ["early"], [None, "late"], [None, None, "early"]])
def test_delivered(chat, answers):
    async def run():
        chat.radio.acks.extend(answers)
        async with chat.running():
            id = chat.send()
            await until(lambda: chat.status(id) == "delivered")
            await asyncio.sleep(0.08)
            assert chat.status(id) == "delivered"
            assert len(chat.radio.calls("send_direct")) == len(answers)

    asyncio.run(run())


@scenario
async def test_no_confirmation_then_a_late_one(chat):
    chat.radio.default_ack = None
    async with chat.running():
        id = chat.send()
        await until(lambda: chat.status(id) == "failed")
        assert chat.statuses(id) == ["sending", "sent", "failed"]
        steps = [e for e in chat.radio.log if e[0] in ("send_direct", "reset_path")]
        assert [(e[0], e[-1]) for e in steps] == [
            ("send_direct", 0),
            ("send_direct", 1),
            ("reset_path", ALICE),
            ("send_direct", 2),
        ]
        assert len({e[3] for e in steps if e[0] == "send_direct"}) == 1
        chat.radio.emit("ack", chat.radio.sent_codes[0])
        assert chat.status(id) == "delivered"


@scenario
async def test_stops_after_two_tries_that_flooded(chat):
    chat.radio.default_ack = None
    original = chat.radio.send_direct

    async def flooding(*values):
        sent = await original(*values)
        return type(sent)(sent.ack, sent.timeout, flood=True)

    chat.radio.send_direct = flooding
    async with chat.running():
        id = chat.send()
        await until(lambda: chat.status(id) == "failed")
        assert len(chat.radio.calls("send_direct")) == 2
        assert chat.radio.calls("reset_path") == []


@scenario
async def test_channel_messages_are_never_delivered(chat):
    async with chat.running():
        id = chat.send("hi all", PUBLIC)
        await until(lambda: chat.status(id) == "sent")
        await asyncio.sleep(0.08)
        assert chat.statuses(id) == ["sending", "sent"]


@scenario
async def test_commands_never_overlap(chat):
    # FakeRadio fails the test when two commands run at once.
    chat.radio.delay = 0.001
    chat.radio.people += [Contact(fake_key(n), n, 1) for n in ("Bob", "Cy")]
    async with chat.running():
        ids = []
        for i in range(8):
            for target in (DM, f"dm-{fake_key('Bob')}", f"dm-{fake_key('Cy')}", PUBLIC):
                ids.append(chat.send(f"m{i}", target))
            chat.radio.deliver(dm(f"in{i}", i))
        await until(lambda: all(chat.status(i) in ("delivered", "sent") for i in ids))
        await until(lambda: not chat.radio.inbox)
        # First tries only: on a slow machine a confirmation can miss its short window here,
        # and then a second try is right.
        sent = [e for e in chat.radio.calls("send_direct") if e[1] == ALICE and e[4] == 0]
        assert [e[2] for e in sent] == [f"m{i}" for i in range(8)]
        assert len({e[3] for e in sent}) == 8


@scenario
async def test_a_slow_message_does_not_hold_up_others(chat):
    chat.radio.default_ack = None
    chat.radio.ack_timeout = 60
    async with chat.running():
        slow = chat.send()
        await until(lambda: chat.status(slow) == "sent")
        quick = chat.send("hi", PUBLIC)
        await until(lambda: chat.status(quick) == "sent")


@scenario
async def test_byte_limits(chat):
    async with chat.running():
        prefix = len(b"Test radio: ")
        for conversation, limit in ((DM, 160), (PUBLIC, 160 - prefix)):
            chat.send("x" * limit, conversation)
            assert chat.service.conversation(conversation)["limit"] == limit
            chat.send("👋" * (limit // 4), conversation)
            for text in ("x" * (limit + 1), "👋" * (limit // 4) + "x" * (limit % 4 + 1)):
                with pytest.raises(Refused) as error:
                    chat.send(text, conversation)
                assert error.value.code == "too_long"
        with pytest.raises(Refused):
            chat.send(" \n")


@scenario
async def test_same_client_id_sends_once(chat):
    async with chat.running():
        first = chat.service.send(DM, "same-id-1", "hello")
        await until(lambda: chat.status(first["id"]) == "delivered")
        assert chat.service.send(DM, "same-id-1", "hello")["id"] == first["id"]
        await asyncio.sleep(0.03)
        assert len(chat.radio.calls("send_direct")) == 1


@scenario
async def test_refused_then_sent_by_hand(chat):
    chat.radio.errors["send_direct"] = 1
    async with chat.running():
        id = chat.send()
        await until(lambda: chat.status(id) == "failed")
        before = chat.db.message(id)["sender_ts"]
        chat.service.retry(id)
        await until(lambda: chat.status(id) == "delivered")
        assert chat.db.message(id)["sender_ts"] > before
        with pytest.raises(Refused):
            chat.service.retry(id)


# Connection


@pytest.mark.parametrize("moment", ["next_message", "send_direct", "contacts", "get_channel"])
def test_recovers_from_a_lost_connection(chat, moment):
    async def run():
        async with chat.running():
            first = chat.send("first")
            await until(lambda: chat.status(first) == "delivered")
            chat.radio.lose_during = moment
            hit = chat.send("cut off")
            waiting = chat.send("next")
            chat.radio.deliver(dm("still here", 9))
            if moment in ("contacts", "get_channel"):
                chat.radio.drop()
            await until(lambda: chat.radio.lose_during is None)
            await until(lambda: chat.service.connected)
            await until(lambda: chat.status(waiting) in ("delivered", "failed"))
            await until(lambda: "still here" in chat.texts())
            assert chat.status(hit) in ("delivered", "failed")
            after = chat.send("after")
            await until(lambda: chat.status(after) == "delivered")

    asyncio.run(run())


@scenario
async def test_queued_messages_wait_for_the_radio(chat):
    async with chat.running():
        pass
    chat.radio.reachable = False
    async with chat.running(connected=False):
        kept, dropped = chat.send("kept"), chat.send("dropped")
        await until(lambda: chat.service.status == "disconnected" and chat.service.detail)
        assert chat.status(kept) == "queued"
        chat.service.cancel(dropped)
        chat.radio.reachable = True
        await until(lambda: chat.status(kept) == "delivered")
        assert [e[2] for e in chat.radio.calls("send_direct")] == ["kept"]


@scenario
async def test_restart_keeps_history_and_resends_nothing(chat):
    chat.radio.default_ack = None
    chat.radio.ack_timeout = 60
    chat.radio.inbox.append(dm("earlier"))
    async with chat.running():
        id = chat.send()
        await until(lambda: chat.status(id) == "sent")
    async with chat.running():
        assert chat.status(id) == "failed"
        assert chat.texts() == ["earlier", "hello"]
        assert chat.service.conversation(DM)["unread"] == 1
        await asyncio.sleep(0.03)
        assert len(chat.radio.calls("send_direct")) == 1


@scenario
async def test_a_different_radio_is_kept_out(chat):
    async with chat.running():
        pass
    chat.radio = FakeRadio("Other")
    chat.radio.inbox.append(dm("not yours"))
    async with chat.running(connected=False):
        await until(lambda: "different radio" in chat.service.detail)
        assert chat.radio.inbox and not chat.texts()


@scenario
async def test_gives_up_on_a_silent_radio(chat):
    chat.battery_interval = 0.01
    chat.radio.errors["battery"] = 2
    async with chat.running():
        chat.events.clear()
        await until(lambda: any("stopped answering" in b.get("detail", "") for _, b in chat.events))
        await until(lambda: chat.service.connected)


@scenario
async def test_shows_that_the_radio_is_working(chat):
    async with chat.running():
        before = chat.service.radio_state()
        assert before["checked_at"] and before["heard_at"] is None
        assert before["announced_at"] is None
        chat.events.clear()
        chat.radio.emit("heard", Heard(4.5, -90, 2))
        assert chat.service.radio_state()["heard_count"] == 1
        signal = chat.events[0][1]["signal"]
        assert (signal["snr"], signal["rssi"], signal["hops"]) == (4.5, -90, 2)
        assert list(chat.service.signals) == [signal]
        await until(lambda: chat.service.radio_state()["stats"])
        await chat.service.announce()
        assert chat.service.radio_state()["announced_at"]
    async with chat.running():
        assert chat.service.radio_state()["announced_at"], "kept after a restart"


@scenario
async def test_a_failed_announcement_is_not_recorded(chat):
    chat.radio.errors["advertise"] = 1
    async with chat.running():
        with pytest.raises(Refused):
            await chat.service.announce()
        assert chat.service.radio_state()["announced_at"] is None


@scenario
async def test_people_are_apart_from_repeaters(chat):
    chat.radio.people += [Contact("b2" * 32, "Hill", 2), Contact("c3" * 32, "Room", 3)]
    async with chat.running():
        people = chat.service.people()
        assert [p["name"] for p in people["contacts"]] == ["Alice"]
        assert people["others"] == {"repeaters": 1, "rooms": 1}


@scenario
async def test_places_are_only_those_shared(chat):
    chat.radio.people.append(Contact("b2" * 32, "Hill", 2, position=(49.5, -123.1)))
    async with chat.running():
        places = chat.service.people()["places"]
        assert [(p["name"], p["lat"], p["lon"]) for p in places] == [("Hill", 49.5, -123.1)]


# Finding and adding people


def link(name="Bob", key=BOB, kind=1):
    return f"meshcore://contact/add?name={name}&public_key={key}&type={kind}"


@scenario
async def test_someone_heard_can_be_added(chat):
    async with chat.running():
        chat.radio.emit("found", Contact(BOB, "Bob", 1, 77, position=(49.5, -123.1)))
        chat.radio.emit("found", Contact("b2" * 32, "Hill", 2))
        assert [p["name"] for p in chat.service.people()["found"]] == ["Bob"]
        added = await chat.service.add_found(BOB)
        assert (added["name"], added["last_advert"], added["lat"]) == ("Bob", 77, 49.5)
        assert chat.service.people()["found"] == []
        id = chat.send("hi", f"dm-{BOB}")
        await until(lambda: chat.status(id) == "delivered")
        with pytest.raises(Refused):
            await chat.service.add_found("c3" * 32)


@scenario
async def test_adding_by_link_and_removing(chat):
    async with chat.running():
        text = f"Here is mine: {link('Bob+Lee')} see you"
        assert (await chat.service.open_link(text))["person"]["name"] == "Bob Lee"
        await chat.service.open_link(text)
        assert len(chat.radio.calls("add_contact")) == 1  # already there the second time
        id = chat.send("hi", f"dm-{BOB}")
        await until(lambda: chat.status(id) == "delivered")
        await chat.service.remove_person(BOB)
        assert not chat.service.conversation(f"dm-{BOB}")["can_send"]
        assert chat.texts(f"dm-{BOB}") == ["hi"]
        with pytest.raises(Refused, match="your own"):
            await chat.service.open_link(link("Me", chat.radio.info.public_key))


@scenario
async def test_when_someone_was_last_heard(chat):
    chat.radio.people = [
        Contact(ALICE, "Alice", 1, 1000),
        Contact(BOB, "Bob", 1, 2**32 - 1),  # a clock far in the future
        Contact("c3" * 32, "Cy", 1),
    ]
    async with chat.running():
        assert chat.service.radio_state()["last_delivery"] is None
        people = {p["name"]: p for p in chat.service.people()["contacts"]}
        assert list(people) == ["Bob", "Alice", "Cy"]
        assert people["Bob"]["last_heard"] < 2**32 - 1
        assert (people["Alice"]["last_heard"], people["Cy"]["last_heard"]) == (1000, 0)
        assert people["Alice"]["added_at"] is None
        chat.radio.acks.append(None)
        id = chat.send()
        await until(lambda: chat.status(id) == "sent")
        assert chat.service._known(ALICE)["last_heard"] == 1000  # sent is not heard
        await until(lambda: chat.status(id) == "delivered")
        assert chat.service._known(ALICE)["last_heard"] > 1000
        assert chat.service._known(ALICE)["last_delivered_at"] > 1000
        last = chat.service.radio_state()["last_delivery"]
        assert (last["name"], last["conversation_id"]) == ("Alice", DM)
        # Channels never confirm, so they never count.
        other = chat.send("hi all", PUBLIC)
        await until(lambda: chat.status(other) == "sent")
        assert chat.service.radio_state()["last_delivery"] == last
        dee = "d4" * 32
        assert (await chat.service.open_link(link("Dee", dee)))["person"]["added_at"]


@scenario
async def test_your_own_name_for_someone(chat):
    async with chat.running():
        chat.service.contacts_interval = 0
        chat.send("hi")
        named = chat.service.rename(ALICE, " Al from work ")
        assert (named["name"], named["radio_name"]) == ("Al from work", "Alice")
        assert chat.service.conversation(DM)["title"] == "Al from work"
        # A new announcement changes the radio's name, never yours.
        chat.radio.people = [Contact(ALICE, "Alice 2", 1)]
        chat.radio.emit("contacts")
        await until(lambda: chat.service.conversation(DM)["radio_name"] == "Alice 2")
        assert chat.service.conversation(DM)["title"] == "Al from work"
        # Both kinds of change are kept, latest first. Saving the same name is not one.
        chat.service.rename(ALICE, "Al from work")
        changes = [(c["changed_by"], c["old"], c["new"]) for c in chat.db.name_changes(ALICE)]
        assert changes == [("radio", "Alice", "Alice 2"), ("you", "", "Al from work")]
        # It outlasts removing and adding them again.
        await chat.service.remove_person(ALICE)
        back = await chat.service.open_link(link("Alice", ALICE))
        assert back["person"]["name"] == "Al from work"
        assert chat.service.rename(ALICE, "")["name"] == "Alice"
        with pytest.raises(Refused):
            chat.service.rename("c3" * 32, "Nobody")


@scenario
async def test_full_contact_list(chat):
    chat.radio.max_contacts = 1
    async with chat.running():
        with pytest.raises(Refused, match="full"):
            await chat.service.open_link(link())


@scenario
async def test_channel_links(chat):
    async with chat.running():
        key = "ab" * 16
        joined = await chat.service.open_link(f"meshcore://channel/add?name=Family&secret={key}")
        assert joined["channel"]["title"] == "Family"
        assert await chat.service.channel_key(joined["channel"]["id"]) == key
        with pytest.raises(Refused, match="wrong key"):
            await chat.service.open_link(f"meshcore://channel/add?name=%23hike&secret={key}")


# Channels


@scenario
async def test_joining_and_leaving(chat):
    async with chat.running():
        joined = await chat.service.join_channel("hashtag", "hikers")
        secret = hashlib.sha256(b"#hikers").digest()[:16]
        assert chat.radio.channels[1] == ("#hikers", secret)
        assert (joined["title"], joined["channel_kind"]) == ("#hikers", "hashtag")
        assert (await chat.service.join_channel("hashtag", "#hikers"))["id"] == joined["id"]
        assert chat.radio.channels[2][0] == ""

        private = await chat.service.join_channel("private", "Family")
        key = await chat.service.channel_key(private["id"])
        assert bytes.fromhex(key) == chat.radio.channels[2][1]
        assert key not in str(chat.service.conversations()) + str(chat.events)
        with pytest.raises(Refused):
            await chat.service.channel_key(joined["id"])

        chat.send("bye", private["id"])
        await chat.service.leave_channel(private["id"])
        assert chat.radio.channels[2] == ("", bytes(16))
        left = chat.service.conversation(private["id"])
        assert not left["can_send"] and chat.texts(private["id"]) == ["bye"]
        with pytest.raises(Refused):
            chat.send("late", private["id"])

        back = await chat.service.join_channel("private", "Family", key)
        assert back["id"] == private["id"] and back["can_send"]


@pytest.mark.parametrize(
    ("kind", "name", "key"),
    [
        ("private", "#sneaky", None),
        ("private", "Family", "abc"),
        ("private", "Family", "00" * 16),
        ("private", "x" * 32, None),
        ("private", " ", None),
        ("hashtag", "#", None),
        ("hashtag", "two words", None),
    ],
)
def test_bad_channels_change_nothing(chat, kind, name, key):
    async def run():
        async with chat.running():
            with pytest.raises(Refused):
                await chat.service.join_channel(kind, name, key)
            assert chat.radio.calls("set_channel") == []

    asyncio.run(run())


@scenario
async def test_no_free_channel(chat):
    chat.radio.channels = [(f"c{i}", bytes([i + 1]) * 16) for i in range(8)]
    async with chat.running():
        with pytest.raises(Refused, match="no free"):
            await chat.service.join_channel("hashtag", "more")
        assert chat.radio.calls("set_channel") == []


# Invites to private groups


@scenario
async def test_an_invite_is_the_documented_link_and_its_key_is_not_kept(chat):
    async with chat.running():
        id, key = await group(chat, "Our family")
        sent = Groups(chat.service).invite(id, ALICE, "message", "client-invite")["message"]
        await until(lambda: chat.status(sent["id"]) == "delivered")
        link = f"meshcore://channel/add?name=Our%20family&secret={key}"
        assert [call[2] for call in chat.radio.calls("send_direct")] == [link]
        assert chat.texts() == ["Invitation to Our family"]
        assert key not in "\n".join(chat.db.sql.iterdump()) + str(chat.events)
        again = Groups(chat.service).invite(id, ALICE, "message", "client-invite")["message"]
        assert again["id"] == sent["id"] and len(chat.radio.calls("send_direct")) == 1
        (person,) = chat.db.invited(id)
        assert (person["how"], person["message_id"]) == ("message", sent["id"])
        Groups(chat.service).invite(id, ALICE, "qr")
        assert [p["how"] for p in chat.db.invited(id)] == ["qr"]


def test_the_key_of_an_invite_is_not_logged(chat, caplog):
    async def run():
        async with chat.running():
            id, key = await group(chat)
            chat.radio.errors["send_direct"] = 1
            sent = Groups(chat.service).invite(id, ALICE, "message", "client-invite")["message"]
            await until(lambda: chat.status(sent["id"]) == "failed")
            assert key not in caplog.text

    caplog.set_level("DEBUG")
    asyncio.run(run())


@scenario
async def test_retrying_an_invite(chat):
    async with chat.running():
        id, _ = await group(chat)
        chat.radio.errors["send_direct"] = 1
        sent = Groups(chat.service).invite(id, ALICE, "message", "client-invite")["message"]["id"]
        await until(lambda: chat.status(sent) == "failed")
        chat.radio.acks.extend([None, None, None])
        chat.service.retry(sent)
        await until(lambda: chat.status(sent) == "failed")
        links = {call[2] for call in chat.radio.calls("send_direct")}
        assert len(links) == 1 and links.pop().startswith("meshcore://channel/add?name=Family&")
        await chat.service.leave_channel(id)
        before = len(chat.radio.calls("send_direct"))
        chat.service.retry(sent)
        await until(lambda: chat.status(sent) == "failed")
        assert "no longer in that group" in chat.db.message(sent)["error"]
        assert len(chat.radio.calls("send_direct")) == before


@scenario
async def test_an_invite_waits_for_the_radio_and_can_be_cancelled(chat):
    async with chat.running():
        id, _ = await group(chat)
        chat.radio.reachable = False
        chat.radio.drop()
        await until(lambda: not chat.service.connected)
        sent = Groups(chat.service).invite(id, ALICE, "message", "client-invite")["message"]["id"]
        assert chat.status(sent) == "queued"
        chat.service.cancel(sent)
        assert chat.db.invited(id) == []


@scenario
async def test_an_invite_must_fit(chat):
    async with chat.running():
        long, _ = await group(chat, "a" + "é" * 15)
        sent = Groups(chat.service).invite(long, ALICE, "message", "client-long")["message"]["id"]
        await until(lambda: chat.status(sent) == "delivered")
        assert len(chat.radio.calls("send_direct")[0][2].encode()) == 159
        # 31 bytes that all need encoding
        over, _ = await group(chat, "é" * 14 + "字")
        assert not chat.service.conversation(over)["invite_fits"]
        with pytest.raises(Refused, match="QR code"):
            Groups(chat.service).invite(over, ALICE, "message", "client-over")
        assert chat.db.invited(over) == []
        Groups(chat.service).invite(over, ALICE, "qr")


KEY = "ab" * 16
INVITE = f"meshcore://channel/add?name=Hike+club&secret={KEY}"


def everything(chat):
    """All that is saved, including what is only in the files, and all that pages were told."""
    files = [f for f in chat.path.parent.iterdir() if f.name.startswith("chat.db")]
    return "\n".join(chat.db.sql.iterdump()) + str(chat.events), b"".join(
        f.read_bytes() for f in files
    )


@scenario
async def test_a_received_invite_joins_nothing_by_itself(chat):
    async with chat.running():
        again = dm(f"Join us {INVITE}&region_scope=bc")
        chat.radio.deliver(again, again)
        await until(lambda: chat.texts() and not chat.radio.inbox)
        assert chat.radio.calls("set_channel") == []
        invite = next(b["invite"] for k, b in chat.events if k == "message")
        id = channel_id(bytes.fromhex(KEY))
        assert invite == {"group": id, "name": "Hike club", "kind": "private", "region": True}
        assert chat.service.conversation(DM)["last_message"]["invite"] == invite
        assert chat.texts() == [f"Join us meshcore://channel/{id}"]  # once, without the key
        assert KEY not in str(chat.events)

        message = chat.db.messages(DM, None, 1)[0]["id"]
        chat.radio.errors["set_channel"] = 1
        with pytest.raises(Refused):
            await chat.service.accept(message)
        joined = await chat.service.accept(message)  # the key was kept for another try
        assert (joined["id"], joined["title"]) == (id, "Hike club")
        assert (await chat.service.accept(message))["id"] == id
        chat.radio.deliver(again)  # a late repeat must not bring the key back
        await until(lambda: not chat.radio.inbox)
        chat.db.sql.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        told, stored = everything(chat)
        assert KEY not in told and KEY.encode() not in stored
        assert await chat.service.channel_key(id) == KEY  # only the radio has it

        await chat.service.leave_channel(id)
        with pytest.raises(Refused, match="new one"):
            await chat.service.accept(message)


@scenario
async def test_invites_to_open_channels(chat):
    async with chat.running():
        secret = hashlib.sha256(b"#hikers").digest()[:16].hex()
        chat.radio.deliver(dm(f"meshcore://channel/add?name=%23hikers&secret={secret}"))
        await until(chat.texts)
        joined = await chat.service.accept(chat.db.messages(DM, None, 1)[0]["id"])
        assert joined["channel_kind"] == "hashtag"
        with pytest.raises(Refused, match="not an invite"):
            await chat.service.accept(999)


@scenario
async def test_keys_saved_by_an_earlier_version_are_taken_out(chat):
    async with chat.running():
        pass
    old = Database(chat.path)
    old.open_dm(old.contact(ALICE))
    old.add_incoming(DM, "", f"Join {INVITE}", 5)
    old.close()
    async with chat.running():
        (message,) = chat.db.messages(DM, None, 10)
        assert KEY not in message["text"] and message["invite"]["name"] == "Hike club"
        assert (await chat.service.accept(message["id"]))["title"] == "Hike club"


@pytest.mark.parametrize(
    "text",
    [
        "hello",
        "meshcore://[",
        "meshcore://channel/add?name=A&secret=abc",
        f"meshcore://channel/add?name=A&secret={'0' * 32}",
        f"meshcore://channel/add?name=&secret={'ab' * 16}",
        f"meshcore://channel/add?name=%23hike&secret={'ab' * 16}",
        f"meshcore://channel/add?name={'x' * 32}&secret={'ab' * 16}",
    ],
)
def test_a_broken_invite_is_plain_text(text):
    assert take_invite(text) == (text, None, "")


@scenario
async def test_only_private_groups_have_invites(chat):
    async with chat.running():
        hashtag = (await chat.service.join_channel("hashtag", "hikers"))["id"]
        for id in (PUBLIC, hashtag, DM):
            with pytest.raises(Refused):
                Groups(chat.service).invite(id, ALICE, "message", "client-invite")
        id, _ = await group(chat)
        with pytest.raises(Refused, match="contacts"):
            Groups(chat.service).invite(id, BOB, "message", "client-invite")
        assert chat.radio.calls("send_direct") == []


@scenario
async def test_finding_messages(chat):
    async with chat.running():
        said = ("Bob: Bridge is out", "Ann: 100% sure", "Ann: bridge open")
        for second, text in enumerate(said, 1):
            chat.radio.deliver(Incoming("channel", text, second, slot=0))
        await until(lambda: len(chat.texts(PUBLIC)) == 3)

        def find(words):
            return [m["text"] for m in chat.db.find_messages(PUBLIC, words, 50)]

        assert find("BRIDGE") == ["Bridge is out", "bridge open"]
        assert find("bridge ann") == ["bridge open"]  # the sender's name counts too
        assert find("0%") == ["100% sure"] and find("%_") == []
        assert len(find("")) == 3


@scenario
async def test_the_history_of_a_channel_that_was_left_can_be_deleted(chat):
    async with chat.running():
        id = (await chat.service.join_channel("hashtag", "#hiking"))["id"]
        sent = chat.send("hello", id)
        await until(lambda: chat.status(sent) == "sent")
        with pytest.raises(Refused, match="Leave it first"):
            chat.service.delete_history(id)
        with pytest.raises(Refused):
            chat.service.delete_history(DM)
        await chat.service.leave_channel(id)
        assert chat.texts(id) == ["hello"]
        chat.service.delete_history(id)
        assert not chat.texts(id) and ("gone", {"id": id}) in chat.events
        assert id not in [c["id"] for c in chat.service.conversations()]
        assert (await chat.service.join_channel("hashtag", "#hiking"))["can_send"]


@scenario
async def test_the_settings_of_our_radio(chat):
    async with chat.running():
        configure = chat.service.configure
        await configure("name", name=" Base camp ")
        assert chat.service.name == "Base camp" and chat.db.get("radio_name") == "Base camp"
        await configure("region", region="Canada")
        await configure("position", lat=49.3, lon=-123.1, share=True)
        await configure("power", power=14)
        radio = chat.service.radio_state()
        assert (radio["frequency"], radio["spreading"], radio["coding"]) == (910.525, 7, 5)
        assert radio["position"] == (49.3, -123.1) and radio["shares_position"]
        assert radio["power"] == 14
        await configure("adding", manual=True)
        assert chat.service.radio_state()["manual_add_contacts"]
        await configure("adding", manual=True, adds=5, hops=2)
        state = chat.service.radio_state()
        assert (state["auto_adds"], state["auto_add_hops"]) == (5, 2)
        sent = len(chat.radio.log)
        for change, values in (
            ("name", {"name": "a: b"}),
            ("name", {"name": "x" * 32}),
            ("power", {"power": 40}),
            ("region", {"region": "915.0"}),
        ):
            with pytest.raises(Refused):
                await configure(change, **values)
        assert len(chat.radio.log) == sent  # nothing of that reached the radio


@scenario
async def test_when_a_repeater_was_heard_is_told_by_this_pc(chat):
    """The clock of a repeater is often wrong."""
    async with chat.running():

        def ridge(stamp):
            return [Contact(BOB, "Ridge", 2, stamp, position=(49.3, -123.1))]

        chat.db.save_contacts(ridge(4_000_000_000))  # in the future
        assert chat.db.places()[0]["heard_at"] is None  # nobody knows since when it is there
        chat.db.save_contacts(ridge(4_000_000_000))
        assert chat.db.places()[0]["heard_at"] is None
        chat.db.save_contacts(ridge(1_700_000_000))  # it announced itself again
        heard = chat.db.places()[0]["heard_at"]
        assert abs(heard - time.time()) < 60
        chat.db.save_contacts(ridge(1_700_000_000))
        assert chat.db.places()[0]["heard_at"] == heard


@scenario
async def test_news_about_people_is_told_once_and_cheaply(chat):
    async with chat.running():
        chat.radio.people += [Contact(fake_key(f"p{n}"), f"p{n}", 1, n) for n in range(200)]
        await chat.service.refresh_contacts()
        for n in range(50):
            chat.db.save_readings(
                fake_key(f"p{n}"), [{"channel": 1, "type": "voltage", "value": n}]
            )
        asked = []
        chat.db.sql.set_trace_callback(asked.append)
        people = chat.service.people()
        chat.db.sql.set_trace_callback(None)
        assert len(people["contacts"]) == 201 and len(asked) < 30  # and not one or more for each
        found = {p["name"]: p["check"]["battery"] for p in people["contacts"]}
        assert (found["p49"], found["p50"]) == (49, None)
        await until(lambda: chat.service._telling is None)
        chat.events.clear()
        for _ in range(20):
            chat.service.people_changed()
        await until(lambda: chat.service._telling is None)
        ((kind, body),) = [e for e in chat.events if e[0] == "people"]
        assert len(body["people"]["contacts"]) == 201 and body["conversations"]
