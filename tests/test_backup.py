"""A radio in a file, and back on a radio, against simulated ones."""

import json

import pytest
from helpers import until
from test_radios import ONE, TWO, names, run, using

from meshy import backup
from meshy.errors import Refused
from meshy.fake_radio import FakeRadio, fake_key
from meshy.radio import Contact, Incoming

GROUP = ("Family", bytes(range(16)))


async def restored(radios, id, file, whole):
    radios.restore(id, backup.read(json.dumps(file)), whole)
    await until(lambda: not radios.restoring["running"])
    assert radios.restoring["error"] is None, radios.restoring
    return radios.restoring["added"]


async def filled(radios, found):
    """The first radio, with a group, a person, a name of ours and a region. In a file."""
    await radios.service.ask("set_channel", 3, *GROUP)
    await radios.service.ask("add_contact", Contact(fake_key("Bob"), "Bob", 1, 5, flags=1))
    await radios.configure(1, "region", region="Canada")
    await radios.configure(1, "position", lat=49.3, lon=-123.1, share=True)
    radios.db.set_nickname(fake_key("Bob"), "Uncle Bob")
    return await radios.back_up(1)


def test_a_file_like_that_of_the_app(tmp_path):
    async def script(started, found, events):
        async with started() as radios:
            file = await filled(radios, found)
            settings = {"frequency": 910525, "bandwidth": 62500}
            assert file["radio_settings"].items() >= settings.items()
            assert {"name": "Family", "secret": GROUP[1].hex()} in file["channels"]
            assert bytes.fromhex(file["private_key"]) == found[ONE].secret
            read = backup.read(json.dumps(file))
            assert (read.region.frequency, read.region.bandwidth) == (910.525, 62.5)
            assert read.position == (49.3, -123.1) and read.shares_position
            assert GROUP in read.channels and read.contacts[-1].flags == 1
            assert read.nicknames == {fake_key("Bob"): "Uncle Bob"}
            seen = radios.inspect(read)
            assert seen["known"] == 1 and seen["contacts"] == 2 and seen["has_identity"]
            assert GROUP[1].hex() not in json.dumps(seen)
            assert file["private_key"] not in json.dumps(seen)
            # Only the date and what the groups are called by stays here.
            assert GROUP[1].hex() not in radios.db.get("backup")

    run(tmp_path, script)


def test_a_new_radio_takes_the_place_of_a_broken_one(tmp_path):
    async def script(started, found, events):
        async with started() as radios:
            file = await filled(radios, found)
            found[ONE].deliver(Incoming("channel", "Bob: before", 1, slot=0))
            await until(lambda: radios.db.has_messages())
            broken = found.pop(ONE)
            broken.reachable = False
            broken.drop()
            new = (await radios.add("ble", TWO))["id"]
            added = await restored(radios, new, file, True)
            assert added == {"groups": 1, "contacts": 1, "left_out": 0}
            await until(lambda: radios.service.connected)
            # The same one as before, with its history, and no second entry
            assert names(radios) == [("One", True)] and radios.setup.current().ble_address == TWO
            assert radios.db.has_messages()
            assert found[TWO].info.public_key == broken.info.public_key
            assert found[TWO].info.frequency == 910.525 and GROUP in found[TWO].channels
            assert not list(tmp_path.glob("*radio2*"))

    run(tmp_path, script)


def test_the_active_radio_becomes_one_that_is_in_the_list(tmp_path):
    async def script(started, found, events):
        async with started() as radios:
            file = await filled(radios, found)
            await radios.choose("ble", TWO)
            await using(radios, "Two")
            await restored(radios, 2, file, True)
            await until(lambda: radios.now == 1 and radios.service.connected)
            assert names(radios) == [("One", True)]
            assert radios.setup.current().ble_address == TWO

    run(tmp_path, script)


def test_on_another_computer(tmp_path):
    """Meshy does not know the radio of the file, so its present entry goes on as that one."""

    async def script(started, found, events):
        other = FakeRadio("Old")
        other.online = True
        people = await other.contacts()
        file = backup.write(other.info, other.secret, [GROUP], people, {})
        async with started() as radios:
            await restored(radios, 1, file, True)
            await using(radios, "Old")
            assert names(radios) == [("Old", True)]
            assert radios.db.get("radio_key") == other.info.public_key
            assert json.loads(radios.db.get("backup"))["channels"]
        async with started() as radios:
            await using(radios, "Old")

    run(tmp_path, script)


def test_only_the_groups_and_people(tmp_path):
    async def script(started, found, events):
        async with started() as radios:
            file = await filled(radios, found)
            two = (await radios.add("ble", TWO))["id"]
            assert (await restored(radios, two, file, False))["groups"] == 1
            again = await restored(radios, two, file, False)  # nothing twice
            assert again == {"groups": 0, "contacts": 0, "left_out": 0}
            assert found[TWO].info.public_key == fake_key("Two")
            assert names(radios) == [("One", True), ("Two", False)]
            assert found[TWO].channels.count(GROUP) == 1

    run(tmp_path, script)


def test_a_full_radio_and_a_lost_one(tmp_path):
    async def script(started, found, events):
        async with started() as radios:
            file = await filled(radios, found)
            two = (await radios.add("ble", TWO))["id"]
            found[TWO].max_contacts = 1
            assert (await restored(radios, two, file, False))["left_out"] == 1
            found[TWO].max_contacts = 9
            found[TWO].lose_during = "add_contact"
            radios.restore(two, backup.read(json.dumps(file)), True)
            with pytest.raises(Refused):
                radios.restore(two, backup.read(json.dumps(file)), True)  # one at a time
            await until(lambda: not radios.restoring["running"])
            assert "did not do that" in radios.restoring["error"]
            # Its key had changed already, so it is the first one from now on.
            assert [name for name, _ in names(radios)] == ["One"]

    run(tmp_path, script)


def test_without_its_key(tmp_path):
    async def script(started, found, events):
        async with started() as radios:
            found[ONE].errors["private_key"] = 1
            file = await radios.back_up(1)
            assert "private_key" not in file and radios.db.get("backup") is None
            with pytest.raises(Refused, match="does not say who"):
                radios.restore(1, backup.read(json.dumps(file)), True)

    run(tmp_path, script)


@pytest.mark.parametrize("text", ["", "[]", "{}", "[" * 9000, '{"name": "Hill", "radio": "1,2"}'])
def test_other_files(text):
    with pytest.raises(Refused):
        backup.read(text)


def test_a_damaged_file():
    good, empty = {"name": "ok", "secret": "ab" * 16}, {"name": "x", "secret": "00" * 16}
    person = {"public_key": "ab" * 32, "name": "A", "type": 1}
    damaged = {
        "name": 7,
        "private_key": "zz",
        "radio_settings": {"frequency": "NaN", "bandwidth": 1, "tx_power": 99},
        "position_settings": {"latitude": "999", "longitude": None},
        "channels": [None, empty, good],
        "contacts": [3, {"public_key": "ab"}, person],
    }
    file = backup.read(json.dumps(damaged))
    assert file.region is None and file.power is None and file.position is None
    assert file.private_key == b"" and [name for name, _ in file.channels] == ["ok"]
    assert [person.name for person in file.contacts] == ["A"]


def test_the_page_saves_and_reads_it(client_factory):
    with client_factory() as client:
        file = client.post("/api/radios/1/backup").json()
        seen = client.post("/api/backup/read", json={"text": json.dumps(file)}).json()
        assert seen["name"] == "Test radio" and "private_key" not in seen
        assert client.get("/api/health").json()["backup"]["new_groups"] == 0
        body = {"text": json.dumps(file), "whole": True}
        assert client.post("/api/radios/1/restore", json=body).status_code == 202
        assert client.get("/api/restore").json()["restore"]
        assert client.get("/api/radio/ports").json()["ports"]
        assert client.get("/api/radio/online").json() == {"online": True}
        client.cookies.clear()
        assert client.post("/api/radios/1/backup").status_code == 401
