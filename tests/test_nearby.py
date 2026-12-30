"""Finding open channels by listening. Nothing may be sent, and no text kept."""

import os

import pytest
from helpers import group, scenario

from meshy.fake_radio import group_packet
from meshy.nearby import Nearby, each_block, hashtag_secret, opens, shipped_names
from meshy.radio import GroupPacket
from meshy.service import Refused


def test_a_packet_made_by_the_real_library_is_read(monkeypatch):
    """Our own maker and reader could share a mistake, so ask meshcore's parser too."""
    import asyncio

    from meshcore.meshcore_parser import MeshcorePacketParser

    packet = group_packet("#hiking", "Dana: up at noon")
    parser = MeshcorePacketParser()
    parser.decrypt_channels = True

    async def run():
        await parser.newChannel(
            {
                "channel_idx": 1,
                "channel_name": "#hiking",
                "channel_secret": hashtag_secret("#hiking"),
                "channel_hash": packet[:1].hex(),
            }
        )
        return await parser.parsePacketPayload(bytes([0x15, 0x00]) + packet, {})

    log = asyncio.run(run())
    assert (log["chan_name"], log["message"]) == ("#hiking", "Dana: up at noon")
    assert opens(hashtag_secret("#hiking"), packet)


def test_only_the_right_name_opens_a_packet():
    packet = group_packet("#hiking", "Dana: hello 👋")
    assert not opens(hashtag_secret("#Hiking"), packet)
    assert not opens(hashtag_secret("#hiking"), packet[:-1] + bytes([packet[-1] ^ 1]))
    # Made with the right key, but nothing a person wrote.
    assert not opens(hashtag_secret("#hiking"), group_packet("#hiking", "no sender"))
    assert not opens(hashtag_secret("#hiking"), packet[:3])


def test_noise_finds_nothing(tmp_path):
    from meshy.db import Database

    db = Database(tmp_path / "a.db")
    nearby = Nearby(db)
    assert all(nearby.hear(os.urandom(35), False) is None for _ in range(20000))
    db.close()


def test_shipped_names_fit_the_radio():
    names = shipped_names()
    assert "#vancouver" in names and len(names) > 400
    assert all(len(name.encode()) <= 31 and name == name.lower() for name in names)


@scenario
async def test_active_near_you(chat):
    async with chat.running():
        nearby = chat.service.nearby
        packet = group_packet("#hiking", "Dana: secret spot at the lake")
        for data in (packet, packet, group_packet("#hiking", "Dana: two")):  # one repeated
            chat.radio.emit("group", GroupPacket(data, False))
        (found,) = nearby.overview()["active"]
        assert (found["name"], found["messages"]) == ("#hiking", 2)
        assert ("nearby", {}) in chat.events
        assert "secret spot" not in "\n".join(chat.db.sql.iterdump()) + str(chat.events)
        assert not chat.radio.calls("send_channel") + chat.radio.calls("set_channel")

        await chat.service.join_channel("hashtag", "hiking")
        assert nearby.overview()["active"] == []


@scenario
async def test_a_name_added_later_is_tried_on_what_was_heard(chat):
    async with chat.running():
        nearby = chat.service.nearby
        chat.radio.emit("group", GroupPacket(group_packet("#Our-Picnic", "Dana: hi"), False))
        assert (nearby.overview()["active"], nearby.overview()["unknown"]) == ([], 1)
        view = chat.service.listen_for(" Our-Picnic ")
        assert view["active"][0]["name"] == "#Our-Picnic" and view["unknown"] == 0
        for bad in ("", "#", "two words", "x" * 40):
            with pytest.raises(Refused):
                chat.service.listen_for(bad)
    async with chat.running():  # remembered after a restart
        assert chat.service.nearby.overview()["active"][0]["name"] == "#Our-Picnic"
        assert "#Our-Picnic" in chat.db.listen_names()


@scenario
async def test_groups_you_are_in_are_not_counted_as_unknown(chat):
    async with chat.running():
        await group(chat)
        chat.radio.emit("group", GroupPacket(group_packet("#whatever-it-is", "A: b"), True))
        assert chat.service.nearby.overview()["unknown"] == 0


def test_blocks_are_sealed_as_meshcore_does():
    # The published AES-128 example (FIPS 197), twice: equal blocks look equal, as in ECB.
    secret = bytes(range(16))
    plain = bytes.fromhex("00112233445566778899aabbccddeeff") * 2
    sealed = each_block(secret, plain, "encrypt")
    assert sealed.hex() == "69c4e0d86a7b0430d8cdb78070b4c55a" * 2
    assert each_block(secret, sealed, "decrypt") == plain
