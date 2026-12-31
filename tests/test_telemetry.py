"""Telling someone how their message arrived."""

import pytest
from helpers import PUBLIC, scenario, until

from meshy import bulletins, receipts
from meshy.radio import Incoming
from meshy.service import Refused

ALL = {"hops": True, "signal": True, "route": True, "km": 24, "place": "Stanley Park"}
ALL |= {"position": (49.297, -123.14), "note": ""}


def heard(text, second, **more):
    return Incoming("channel", f"Alice: {text}", second, slot=0, **more)


@scenario
async def test_what_it_says(chat):
    async with chat.running():
        chat.radio.deliver(heard("anyone?", 7, snr=-5.25, hops=3, path=("8e", "a1", "2c")))
        await until(lambda: chat.texts(PUBLIC))
        (message,) = chat.db.messages(PUBLIC, None, 10)
        shown = chat.service.telemetry(message["id"], ALL, None)
        code = receipts.code(message)
        assert shown["text"].startswith("TELEMETRY - Stanley Park: heard @[Alice] at ")
        end = f"({code}), 3 hops, SNR -5.25 dB, about 24 km, via 8e>a1>2c | 6h @49.297,-123.140"
        assert shown["text"].endswith(end) and shown["bytes"] <= shown["limit"]
        assert not chat.radio.calls("send_channel")  # that was only a look
        values = bulletins.read(shown["text"])["values"]
        assert (values["about"], values["hops"], values["snr"]) == ("Alice", 3, -5.25)
        assert (values["code"], values["via"], values["km"]) == (code, ["8e", "a1", "2c"], 24)
        chat.service.telemetry(message["id"], ALL, "client-tele")
        await until(lambda: chat.radio.calls("send_channel"))
        (listed,) = bulletins.overview(chat.db)
        assert listed["kind"] == "telemetry" and listed["mine"]
        ended = chat.service.end_report(listed["id"], "client-end")
        assert ended["text"] == f"TELEMETRY - Stanley Park, {code}: no longer applies | ended"


@scenario
async def test_only_what_was_chosen_goes_out(chat):
    async with chat.running():
        chat.radio.deliver(heard("hi", 1, snr=9, hops=0))
        await until(lambda: chat.texts(PUBLIC))
        (message,) = chat.db.messages(PUBLIC, None, 10)
        none = dict.fromkeys(("hops", "signal", "route"), False)
        none |= {"km": None, "position": None, "place": "", "note": ""}
        text = chat.service.telemetry(message["id"], none, None)["text"]
        assert text.endswith(f"({receipts.code(message)}) | 6h") and "@49" not in text
        text = chat.service.telemetry(message["id"], {**none, "hops": True}, None)["text"]
        assert ", direct | 6h" in text and bulletins.read(text)["values"]["hops"] == 0


@scenario
async def test_a_long_way_leaves_out_the_repeaters(chat):
    async with chat.running():
        path = tuple(f"{n:06x}" for n in range(12))
        chat.radio.deliver(heard("far", 1, snr=1, hops=12, path=path))
        await until(lambda: chat.texts(PUBLIC))
        (message,) = chat.db.messages(PUBLIC, None, 10)
        shown = chat.service.telemetry(message["id"], ALL, None)
        assert "12 hops" in shown["text"] and "via" not in shown["text"]
        assert shown["bytes"] <= shown["limit"]


@scenario
async def test_long_keys_of_repeaters_are_shortened_first(chat):
    async with chat.running():
        path = ("36bcaa", "896abb", "0000cc", "9833dd", "8e38ee")
        chat.radio.deliver(heard("far", 1, snr=-5, hops=5, path=path))
        await until(lambda: chat.texts(PUBLIC))
        (message,) = chat.db.messages(PUBLIC, None, 10)
        shown = chat.service.telemetry(message["id"], {**ALL, "note": "On the roof"}, None)
        assert "via 36>89>00>98>8e" in shown["text"] and shown["bytes"] <= shown["limit"]


@scenario
async def test_two_messages_two_reports_and_not_about_our_own(chat):
    async with chat.running():
        chat.radio.deliver(heard("one", 1, snr=1, hops=1), heard("two", 2, snr=2, hops=1))
        await until(lambda: len(chat.texts(PUBLIC)) == 2)
        for message in chat.db.messages(PUBLIC, None, 10):
            chat.service.telemetry(message["id"], ALL, f"client-{message['id']}")
        assert len(bulletins.overview(chat.db)) == 2
        with pytest.raises(Refused):
            chat.service.telemetry(chat.send("mine", PUBLIC), ALL, None)
