"""Who is in a private group: what the owner did, said and heard are kept apart."""

import asyncio

import pytest
from helpers import ALICE, BOB, DM, PUBLIC, group, scenario, until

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
