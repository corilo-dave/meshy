import json

from helpers import ALICE, BOB, DM, PUBLIC, dm, scenario, until

from meshy.groups import Groups
from meshy.radio import Contact, Incoming
from meshy.writers import writer_of


def names(chat, key=ALICE):
    person = next(p for p in chat.service.people()["contacts"] if p["public_key"] == key)
    return [(one["name"], one["messages"]) for one in person["writers"]]


def test_who_wrote_a_message():
    assert writer_of("(Ann) Home by six") == "Ann"
    assert writer_of("@[Oak Street] (Ben) [OK] All fine") == "Ben"
    assert writer_of("NEED HELP - Dave: Tree on the house") == writer_of("OK - Dave") == "Dave"
    assert writer_of("HELLO - Hiro, Lonsdale: New here") == "Hiro"
    for text in ("Home by six", "Home (late) by six", "(Ann)", "(a\nb) c", "GOT IT - 3 messages"):
        assert writer_of(text) == ""


@scenario
async def test_the_people_of_one_radio(chat):
    async with chat.running():
        for n, text in enumerate(("(Ann) Hi", "No name", "(Ben) Hello", "(ann) Me again")):
            chat.radio.deliver(dm(text, n + 1))
        chat.radio.deliver(dm("HELLO - Alice: this is only the radio", 9))
        await until(lambda: len(chat.db.messages(DM, None, 50)) == 5)
        assert sorted(names(chat)) == [("Ben", 1), ("ann", 2)]
        # In a private group, too, as long as only one contact has the name of that radio
        group = await chat.service.join_channel("private", "Family")
        slot = chat.db.conversation(group["id"])["channel_slot"]
        for n, text in enumerate(("Alice: (Cleo) Hi all", "Stranger: (Eve) Hi", "No sender")):
            chat.radio.deliver(Incoming("channel", text, 20 + n, slot=slot))
        await until(lambda: len(chat.db.messages(group["id"], None, 50)) == 3)
        assert sorted(names(chat)) == [("Ben", 1), ("Cleo", 1), ("ann", 2)]
        heard = {n["name"]: n["writers"] for n in Groups(chat.service).people(group["id"])["heard"]}
        assert heard["Stranger"] == ["Eve"] and json.dumps(heard)
        # Whom the owner matched a name to counts more than the name
        chat.db.set_match(group["id"], "Stranger", ALICE)
        assert ("Eve", 1) in names(chat)
        # An open channel proves too little
        chat.radio.deliver(Incoming("channel", "Alice: (Mallory) Hi", 40, slot=0))
        await until(lambda: chat.db.messages(PUBLIC, None, 50))
        assert "Mallory" not in dict(names(chat))
    async with chat.running():  # and it is the same after a restart
        assert ("Ben", 1) in names(chat)


@scenario
async def test_adding_and_removing_several(chat):
    async with chat.running():
        for n, key in enumerate((BOB, "c3" * 32, "d4" * 32)):
            chat.radio.emit("found", Contact(key, f"New {n}", 1, 1_767_000_010))
        await until(lambda: len(chat.db.found()) == 3)
        chat.radio.max_contacts = 3
        result = await chat.service.add_several([BOB, "c3" * 32, "d4" * 32, "e5" * 32])
        assert result["done"] == 2 and "full" in result["problem"]
        assert len(chat.service.people()["contacts"]) == 3
        result = await chat.service.remove_several([BOB, "c3" * 32, "ff" * 32])
        assert result == {"done": 2, "problem": ""}
        assert [p["public_key"] for p in chat.service.people()["contacts"]] == [ALICE]
