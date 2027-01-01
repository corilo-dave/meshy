"""Saying that a person has seen a message, and hearing a repeater pass one on."""

import pytest
from helpers import ALICE, DM, PUBLIC, dm, scenario, until

from meshy import receipts
from meshy.radio import Echo, Incoming, to_echo
from meshy.service import Refused


def said(text, second, name="Alice"):
    return Incoming("channel", f"{name}: {text}", second, slot=0)


def shown(chat, conversation=PUBLIC):
    return chat.service.with_receipts(conversation, chat.db.messages(conversation, None, 100))


def test_one_message_confirms_many():
    messages = [
        {"text": f"message {n}", "sender_ts": 1000 + n, "sender_name": "Alice"} for n in range(20)
    ]
    text = receipts.write(messages)
    assert text.startswith("GOT IT - 20 messages from Alice [") and len(text.encode()) < 130
    assert receipts.read(text) == [receipts.code(m) for m in messages]
    assert len(set(receipts.read(text))) == 20
    one = receipts.write([{**messages[0], "text": 'He said "go" [now]\n' + "é" * 40}])
    assert one.startswith('GOT IT - "He said go now ééé') and len(receipts.read(one)) == 1


@pytest.mark.parametrize(
    "text",
    ["GOT IT - thanks", "GOT IT - [abc]", 'GOT IT - "x" [abcu]', "I GOT IT - x [abcd]"],
)
def test_anything_else_is_an_ordinary_message(text):
    assert receipts.read(text) is None


@scenario
async def test_who_got_our_message(chat):
    async with chat.running():
        id = chat.send("Bring water", PUBLIC)
        await until(lambda: chat.status(id) == "sent")
        sent = chat.db.message(id)
        before = chat.service.conversation(PUBLIC)["unread"]
        got = receipts.write([{**sent, "sender_name": "Base"}])
        chat.radio.deliver(said(got, 5, "Bob"), said(got, 6, "Priya"), said(got, 7, "Bob"))
        await until(lambda: len(chat.texts(PUBLIC)) == 4)
        messages = shown(chat)
        assert messages[0]["got"] == ["Bob", "Priya"]
        assert [m.get("unknown") for m in messages[1:]] == [0, 0, 0]
        assert chat.service.conversation(PUBLIC)["unread"] == before
        chat.radio.deliver(said('GOT IT - "something else" [abcd]', 8, "Cy"))
        await until(lambda: len(chat.texts(PUBLIC)) == 5)
        assert shown(chat)[-1]["unknown"] == 1


@scenario
async def test_confirming_several_at_once(chat):
    async with chat.running():
        chat.radio.deliver(said("one", 1), said("two", 2, "Bob"), said("POWER - Hope: out | 1h", 3))
        await until(lambda: len(chat.texts(PUBLIC)) == 3)
        first, second, bulletin = (m["id"] for m in shown(chat))
        with pytest.raises(Refused):
            chat.service.confirm(PUBLIC, [first, bulletin], "client-wrong")
        with pytest.raises(Refused):
            chat.service.confirm(DM, [first], "client-other-chat")
        shown_first = chat.service.confirm(PUBLIC, [second, first], None)
        assert not chat.radio.calls("send_channel")  # that was only a look
        sent = chat.service.confirm(PUBLIC, [second, first], "client-got")
        assert shown_first == {"text": sent["text"]}
        assert sent["text"].startswith("GOT IT - 2 messages from Alice, Bob [")
        await until(lambda: chat.status(sent["id"]) == "sent")
        assert [m["i_got"] for m in shown(chat)[:2]] == ["sent", "sent"]
        with pytest.raises(Refused):
            chat.service.confirm(PUBLIC, [sent["id"]], "client-loop")


@scenario
async def test_both_sides_make_the_same_code(chat):
    async with chat.running():
        chat.radio.deliver(dm("Are you there?", 77))
        await until(lambda: chat.texts())
        theirs = {"text": "Are you there?", "sender_ts": 77}
        (message,) = chat.db.messages(DM, None, 10)
        assert receipts.code(message) == receipts.code(theirs)
        chat.radio.acks.extend([None, None, None])
        sent = chat.service.confirm(DM, [message["id"]], "client-dm")
        await until(lambda: chat.status(sent["id"]) == "failed")
        assert shown(chat, DM)[0]["i_got"] == "failed"  # so it is offered again


@scenario
async def test_a_repeater_passes_it_on(chat):
    async with chat.running():
        id = chat.send("Bring water", PUBLIC)
        await until(lambda: chat.status(id) == "sent")
        name, ts = chat.service.name, chat.db.message(id)["sender_ts"]
        chat.radio.emit("echo", Echo(("a1",), f"{name}: Bring water", ts))
        chat.radio.emit("echo", Echo(("a1", "b2"), f"{name}: Bring water", ts))
        assert chat.db.message(id)["passed"] == ["a1", "b2"]
        assert chat.db.message(id)["passed_snr"] == {}
        # Only the last of them is the one that was heard, and its best signal counts.
        for snr in (3, 7, 5):
            chat.radio.emit("echo", Echo(("a1", "b2"), f"{name}: Bring water", ts, snr=snr))
        assert chat.db.message(id)["passed_snr"] == {"b2": 7}
        told = len(chat.events)
        chat.radio.emit("echo", Echo(("a1",), f"{name}: Bring water", ts))
        chat.radio.emit("echo", Echo(("c3",), "Someone: Bring water", ts))
        chat.radio.emit("echo", Echo(("c3",), f"{name}: Bring water", ts + 1))
        assert chat.db.message(id)["passed"] == ["a1", "b2"] and len(chat.events) == told


@scenario
async def test_a_repeater_passes_on_a_private_message(chat):
    async with chat.running():
        chat.radio.acks.extend([None, None, None])
        id = chat.send("hello", DM)
        await until(lambda: chat.status(id) == "failed")
        ours = chat.db.get("radio_key")[:2]
        chat.radio.emit("echo", Echo(("d4",), ends=("00" if ALICE[:2] != "00" else "01", ours)))
        chat.radio.emit("echo", Echo(("d4",), ends=(ALICE[:2], "zz")))
        assert chat.db.message(id)["passed"] == []
        chat.radio.emit("echo", Echo(("",), ends=(ALICE[:2], ours)))
        assert chat.db.message(id)["passed"] == [""]


def test_what_is_an_echo():
    group = {"payload_type": 5, "pkt_payload": b"sealed", "path_hash_size": 1}
    group |= {"message": "Base: hi", "sender_timestamp": 9}
    flood = {"route_type": 1, "path_len": 2, "path": "a1B2"}
    assert to_echo(group | flood) == Echo(("a1", "b2"), "Base: hi", 9)
    assert to_echo(group | flood | {"path_len": 0, "path": ""}) is None  # straight from its sender
    private = {"payload_type": 2, "pkt_payload": b"\xaa\xbbxxsealed", "route_type": 2}
    assert to_echo(private) == Echo(("",), ends=("aa", "bb"))
    assert to_echo({"payload_type": 4, "pkt_payload": b"advert", **flood}) is None
