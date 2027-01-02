"""Who is in a private group: what the owner did, said and heard are kept apart."""

import asyncio
import time

import pytest
from helpers import ALICE, BOB, DM, PUBLIC, Chat, dm, group, scenario, until

from meshy import circle, receipts
from meshy.cards import channel_link
from meshy.emergency import Emergency
from meshy.groups import Groups
from meshy.radio import Contact, Incoming
from meshy.service import Refused

ANN = "a7" * 32


def said(name, text="hi", second=1, **more):
    return Incoming("channel", f"{name}: {text}", second, slot=1, **more)


async def hear(chat, *messages):
    chat.radio.deliver(*messages)
    await until(lambda: not chat.radio.inbox)
    await asyncio.sleep(0.02)


@scenario
async def test_who_was_invited_and_has_not_shown_up(chat):
    async with chat.running():
        id, _ = await group(chat)
        groups = Groups(chat.service)
        groups.invite(id, ALICE, "qr")

        def seen():
            return groups.people(id)["invited"][0]["seen"]

        assert seen() is None
        groups.mark(id, ALICE, True)
        assert seen() == "marked"
        groups.mark(id, ALICE, False)
        chat.radio.deliver(Incoming("channel", "Alice: hello", 5, slot=1))
        await until(lambda: chat.texts(id))
        assert seen() == "name"  # likely, and the owner can match it to be sure
        groups.match(id, "Alice", ALICE)
        assert seen() == "matched"


@scenario
async def test_the_groups_of_one_person(chat):
    async with chat.running():
        first, _ = await group(chat)
        second = (await chat.service.join_channel("private", "Choir"))["id"]
        groups = Groups(chat.service)

        def states():
            return {one["id"]: one["state"] for one in groups.of_person(ALICE)}

        assert states() == {first: None, second: None}  # and no open channel
        groups.invite(first, ALICE, "qr")
        assert states() == {first: "invited", second: None}
        # In the second one, somebody else must have invited her.
        slot = chat.db.conversation(second)["channel_slot"]
        chat.radio.deliver(Incoming("channel", "Alice: hello", 5, slot=slot))
        await until(lambda: chat.texts(second))
        assert states() == {first: "invited", second: "name"}
        groups.match(second, "Alice", ALICE)
        groups.mark(first, ALICE, True)
        assert states() == {first: "in", second: "in"}
        with pytest.raises(Refused):
            groups.of_person(BOB)


@scenario
async def test_invitations_that_wait_for_an_answer(chat):
    async with chat.running():
        first, second = channel_link("Hikers", "a" * 32), channel_link("Choir", "b" * 32)
        chat.radio.deliver(dm(f"Join us {first}", 1), dm(first, 2), dm(second, 3))
        chat.radio.deliver(Incoming("channel", f"Eve: {channel_link('Trap', 'c' * 32)}", 4, slot=0))
        await until(lambda: len(chat.texts(DM)) == 3 and chat.texts(PUBLIC))
        choir, hikers = chat.service.open_invites()  # each once, and none from an open channel
        assert (choir["name"], hikers["name"], hikers["from"]) == ("Choir", "Hikers", "Alice")
        chat.service.decline_invite(choir["message"])
        await chat.service.accept(hikers["message"])
        assert chat.service.open_invites() == []
        assert [body for kind, body in chat.events if kind == "invites"][-1] == {"invites": []}
        chat.radio.deliver(dm(second, 9))  # asked again
        await until(lambda: len(chat.texts(DM)) == 4)
        assert [invite["name"] for invite in chat.service.open_invites()] == ["Choir"]


@scenario
async def test_an_invite_shows_what_was_done_and_not_that_they_joined(chat):
    async with chat.running():
        id, _ = await group(chat)
        groups = Groups(chat.service)
        chat.radio.acks.append(None)
        sent = groups.invite(id, ALICE, "message", "client-invite")["message"]["id"]
        await until(lambda: chat.status(sent) == "sent")
        (person,) = groups.people(id)["invited"]
        assert (person["how"], person["status"], person["marked_at"]) == ("message", "sent", None)
        await until(lambda: chat.status(sent) == "delivered")
        view = groups.people(id)
        assert view["invited"][0]["status"] == "delivered"
        assert view["you"] == "Test radio" and view["heard"] == []
        assert ("group", {"id": id}) in chat.events

        chat.events.clear()
        groups.mark(id, ALICE, True)
        assert groups.people(id)["invited"][0]["marked_at"]
        assert chat.events == [("group", {"id": id})]
        groups.mark(id, ALICE, False)
        assert groups.people(id)["invited"][0]["marked_at"] is None


@scenario
async def test_names_heard(chat):
    async with chat.running():
        id, _ = await group(chat)
        await hear(chat, said("Zed", "one", 1, snr=3, hops=1), said("Zed", "two", 2, snr=5, hops=4))
        await hear(chat, said("Test radio", "it is me"), Incoming("channel", "no name", 9, slot=1))
        impostor, zed = Groups(chat.service).people(id)["heard"]
        assert (impostor["name"], impostor["yours"]) == ("Test radio", True)
        assert (zed["name"], zed["messages"], zed["hops"], zed["snr"]) == ("Zed", 2, 4, 5)
        assert zed["first_at"] <= zed["last_at"]
        assert not zed["yours"] and zed["match"] is None and zed["maybe"] is None


@scenario
async def test_a_contacts_name_is_offered_but_never_matched_by_itself(chat):
    async with chat.running():
        id, _ = await group(chat)
        groups = Groups(chat.service)
        before = chat.service._known(ALICE)
        await hear(chat, said("Alice"))
        chat.service.rename(ALICE, "Al from work")
        (heard,) = groups.people(id)["heard"]
        assert heard["match"] is None
        assert heard["maybe"] == {"public_key": ALICE, "name": "Al from work"}

        groups.match(id, "Alice", ALICE)
        groups.invite(id, ALICE, "qr")
        view = groups.people(id)
        assert view["heard"][0]["match"]["name"] == "Al from work"
        assert view["heard"][0]["maybe"] is None
        assert view["invited"][0]["matched"] == ["Alice"]
        # It is only a label on this list.
        assert chat.service._known(ALICE)["last_heard"] == before["last_heard"]
        assert chat.db.messages(id, None, 1)[0]["sender_name"] == "Alice"

        groups.match(id, "Alice", "")
        view = groups.people(id)
        assert view["heard"][0]["match"] is None and view["invited"][0]["matched"] == []


@scenario
async def test_two_contacts_with_one_name_are_not_offered(chat):
    chat.radio.people += [Contact(ANN, "Ann", 1), Contact(BOB, "Ann", 1)]
    async with chat.running():
        id, _ = await group(chat)
        await hear(chat, said("Ann"))
        assert Groups(chat.service).people(id)["heard"][0]["maybe"] is None


@scenario
async def test_taking_someone_off_the_list(chat):
    async with chat.running():
        id, _ = await group(chat)
        groups = Groups(chat.service)
        groups.invite(id, ALICE, "qr")
        await chat.service.remove_person(ALICE)
        (person,) = groups.people(id)["invited"]  # kept, though no longer a contact
        assert (person["name"], person["contact"], person["last_heard"]) == ("Alice", False, None)
        groups.forget(id, ALICE)
        assert groups.people(id)["invited"] == []
        with pytest.raises(Refused, match="not on this list"):
            groups.mark(id, ALICE, True)


@scenario
async def test_refused(chat):
    async with chat.running():
        id, _ = await group(chat)
        groups = Groups(chat.service)
        hashtag = (await chat.service.join_channel("hashtag", "hikers"))["id"]
        for other in (PUBLIC, hashtag, DM, "ch-none"):
            for change in (
                lambda other=other: groups.people(other),
                lambda other=other: groups.mark(other, ALICE, True),
                lambda other=other: groups.forget(other, ALICE),
                lambda other=other: groups.match(other, "Alice", ALICE),
            ):
                with pytest.raises(Refused):
                    change()
        with pytest.raises(Refused, match="not been heard"):
            groups.match(id, "Alice", ALICE)
        await hear(chat, said("Alice"))
        with pytest.raises(Refused, match="contacts"):
            groups.match(id, "Alice", BOB)


def test_a_group_as_a_circle(tmp_path):
    """Who is in it, who got our latest message, and who called us."""
    chat = Chat(tmp_path)

    async def script():
        async with chat.running():
            home = (await chat.service.join_channel("private", "Family"))["id"]
            slot = chat.db.conversation(home)["channel_slot"]
            groups = Groups(chat.service)
            groups.invite(home, ALICE, "qr")

            def circle():
                (found,) = groups.circles()["groups"]
                return found, {p["name"]: (p["in"], p["got"]) for p in found["people"]}

            def hear(text, second):
                chat.radio.deliver(Incoming("channel", text, second, slot=slot))

            assert circle()[1] == {"Alice": (False, False)}  # invited, and never heard
            id = chat.send("Water at the hall", home)
            await until(lambda: chat.status(id) == "sent")
            hear("Alice: hello", 1)
            hear("Zoe: hi", 2)
            await until(lambda: len(chat.db.names_heard(home)) == 2)
            assert circle()[1] == {"Alice": (True, False), "Zoe": (True, False)}
            code = receipts.code(chat.db.message(id))
            hear(f'Alice: GOT IT - "Water at the hall" [{code}]', 3)
            await until(lambda: circle()[1]["Alice"][1])
            found, people = circle()
            assert people == {"Alice": (True, True), "Zoe": (True, False)}
            assert found["message"]["text"] == "Water at the hall"
            assert found["mentioned_at"] is None and found["unread"]
            hear(f"Zoe: @[{chat.service.name}] which hall?", 4)
            await until(lambda: circle()[0]["mentioned_at"])
            # A newer message of ours starts a new round.
            again = chat.send("At the church", home)
            await until(lambda: chat.status(again) == "sent")
            assert not any(got for _, got in circle()[1].values())
            await chat.service.leave_channel(home)
            assert groups.circles()["groups"] == []

    asyncio.run(script())


@scenario
async def test_a_circle_can_be_one_person(chat):
    async with chat.running():
        groups = Groups(chat.service)
        chat.db.set("emergency_target", f"dm-{ALICE}")
        (one,) = groups.circles()["mine"]  # before the first message
        assert (one["title"], one["message"], one["people"][0]["got"]) == ("Alice", None, False)
        chat.service.send(f"dm-{ALICE}", "client-1", "Home soon")
        # Nobody has to press anything: the radio confirms it.
        await until(lambda: groups.circles()["mine"][0]["people"][0]["got"])
        assert groups.circles()["mine"][0]["message"]["status"] == "delivered"


@scenario
async def test_who_counts_on_us(chat):
    async with chat.running():
        family, _ = await group(chat)
        street, _ = await group(chat, "Street")
        slots = {id: chat.db.conversation(id)["channel_slot"] for id in (family, street)}
        groups = Groups(chat.service)
        circle.save(chat.service, [family, DM])
        assert groups.circles()["asks"] == []
        # A practice only goes to one's circle, so the street is in Zoe's.
        chat.radio.deliver(
            Incoming("channel", "Zoe: [TEST] please answer", int(time.time()), slot=slots[street])
        )
        await until(lambda: groups.circles()["asks"])
        (ask,) = groups.circles()["asks"]
        assert (ask["title"], ask["who"], ask["kind"]) == ("Street", ["Zoe"], "channel")
        # Our answer says whether the chat is in our circle, and only when it is.
        (theirs,) = chat.db.latest_incoming(street, 1)
        assert "circle" not in chat.service.confirm(street, [theirs["id"]], None)["text"]
        chat.radio.deliver(Incoming("channel", "Zoe: Hi", int(time.time()), slot=slots[family]))
        await until(lambda: chat.db.latest_incoming(family, 1))
        (theirs,) = chat.db.latest_incoming(family, 1)
        text = chat.service.confirm(family, [theirs["id"]], None)["text"]
        assert receipts.counts(text) and receipts.read(text)
        assert not receipts.counts('GOT IT - "(you are in my circle)" [k3f9]')
        chat.radio.deliver(
            Incoming("channel", f"Zoe: {text}", int(time.time()), slot=slots[family])
        )
        await until(lambda: groups.circles()["mine"][0]["people"][0]["counts_at"])
        Emergency(chat.service).configure(None, None, street)
        assert groups.circles()["asks"] == []


@scenario
async def test_the_rings_show_the_last_message_to_all_of_the_circle(chat):
    async with chat.running():
        family, _ = await group(chat)
        groups = Groups(chat.service)
        circle.save(chat.service, [family, DM])
        Emergency(chat.service).send("client-1", "Home by six")
        await until(lambda: groups.circles()["mine"][1]["people"][0]["got"])
        chat.service.send(family, "client-2", "Bring bread")  # only for them
        mine = groups.circles()["mine"]
        assert [node["message"]["text"] for node in mine] == ["Home by six"] * 2
        assert not mine[1]["people"][0]["seen"]  # it arrived, and that is all that is known
        assert groups.circles()["groups"][0]["message"]["text"] == "Bring bread"


@scenario
async def test_what_the_circle_wrote_and_what_we_answered(chat):
    async with chat.running():
        groups = Groups(chat.service)
        chat.db.set("emergency_target", DM)

        def wrote():
            facts = ("text", "unread", "urgent", "i_got", "replied")
            return [tuple(m[key] for key in facts) for m in groups.circles()["wrote"]]

        await hear(chat, dm("Home by six", 1), dm("[HELP!] Tree on the road", 2))
        call, words = wrote()  # the newest first
        assert call == ("[HELP!] Tree on the road", True, True, None, False)
        assert words == ("Home by six", True, False, None, False)
        # An ordinary message of ours answers what is ordinary. A practice answers nothing.
        chat.service.send(DM, "client-1", "[TEST] Practice, please answer")
        assert not any(replied for *_, replied in wrote())
        chat.service.send(DM, "client-2", "Good, see you")
        assert [replied for *_, replied in wrote()] == [False, True]
        newest = groups.circles()["wrote"][0]["id"]
        chat.service.confirm(DM, [newest], "client-3")
        assert groups.circles()["wrote"][0]["i_got"]
        # What they only confirmed is no message to read
        await hear(chat, dm('GOT IT - "Good, see you" [2222]', 3))
        assert len(wrote()) == 2
        chat.service.mark_read(DM, newest)
        assert not any(unread for _, unread, *_ in wrote())
