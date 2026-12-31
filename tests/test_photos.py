"""Photos of radios and repeaters: whose they are, what is left out of them, and backups."""

import json
from base64 import b64decode, b64encode

import pytest
from helpers import until
from test_backup import restored
from test_radios import ONE, TWO, names, run, using

from meshy import backup
from meshy.errors import Refused
from meshy.fake_radio import fake_key
from meshy.photos import MOST_BYTES, Photos, clean
from meshy.radio import Contact

HILL = fake_key("Hill")


def part(kind, data):
    return bytes([0xFF, kind]) + (len(data) + 2).to_bytes(2, "big") + data


def jpeg(word, *extra):
    """The parts of a photo. What the picture shows is only `word`."""
    shape, picture = part(0xC0, b"8 by 8"), part(0xDA, b"scan") + word.encode() + b"\xff\xd9"
    return b"\xff\xd8" + part(0xE0, b"JFIF") + b"".join(extra) + shape + picture


async def look_after(radios, found):
    """The first radio is admin of a repeater."""
    await radios.service.ask("add_contact", Contact(HILL, "Hill", 2, 5))
    found[ONE].emit("contacts", None)
    await until(lambda: radios.db.contact(HILL))
    radios.db.save_login(HILL, "secret", 3)


def test_what_a_phone_adds_is_left_out():
    place = part(0xE1, b"Exif GPS 49.28") + part(0xE2, b"preview") + part(0xFE, b"by Ann")
    assert clean(jpeg("box", place) + b"a film after the photo") == jpeg("box")
    assert clean(clean(jpeg("box"))) == jpeg("box")


@pytest.mark.parametrize(
    "data",
    [b"", b"<svg onload=x>", b"\xff\xd8\xff", b"\xff\xd8" + part(0xE0, b"JFIF"), jpeg("x")[:-2]],
)
def test_other_files(data):
    with pytest.raises(Refused):
        clean(data)


def test_only_keys_are_names_of_files(tmp_path):
    photos = Photos(tmp_path / "photos")
    for key in ("../../config", "AB" * 32, "", "a" * 63):
        for ask in (photos.path, photos.get, photos.remove, lambda k: photos.save(k, jpeg("x"))):
            with pytest.raises(Refused):
                ask(key)


def test_the_photo_from_before_goes_to_the_first_radio(tmp_path):
    old = tmp_path / "m-radio.jpg"
    old.write_bytes(jpeg("old"))

    async def script(started, found, events):
        one = fake_key("One")
        async with started() as radios:  # it says its key for the first time
            await until(lambda: radios.photos.overview())
            assert radios.photos.get(one) == jpeg("old") and not old.exists()
            assert "photos" in [kind for kind, _ in events]
            await radios.choose("ble", TWO)
            await using(radios, "Two")
            assert list(radios.photos.overview()) == [one]  # and not to the active one
        old.write_bytes(jpeg("older"))
        async with started() as radios:
            assert radios.photos.get(one) == jpeg("old")

    run(tmp_path, script)


def test_whose_photo_can_be_kept(tmp_path):
    async def script(started, found, events):
        async with started() as radios:
            two = (await radios.add("ble", TWO))["id"]
            with pytest.raises(Refused):
                radios.save_photo(HILL, jpeg("hill"))  # not logged in to it
            await look_after(radios, found)
            for key, word in ((fake_key("One"), "one"), (fake_key("Two"), "two"), (HILL, "hill")):
                radios.save_photo(key, jpeg(word))
            assert len(radios.photos.overview()) == 3
            with pytest.raises(Refused, match="no such radio"):
                radios.save_photo(fake_key("Alice"), jpeg("Alice"))
            await radios.forget(two)
            assert radios.photos.get(fake_key("Two")) is None
            # None of it ever went to a radio.
            assert "hill" not in str(found[ONE].log) and "photo" not in str(found[ONE].log)

    run(tmp_path, script)


def test_photos_in_a_backup(tmp_path):
    async def script(started, found, events):
        one, two = fake_key("One"), fake_key("Two")
        async with started() as radios:
            await look_after(radios, found)
            await radios.add("ble", TWO)
            for key, word in ((one, "one"), (two, "two"), (HILL, "hill")):
                radios.save_photo(key, jpeg(word))
            file = await radios.back_up(1)
            inside = {k: b64decode(v) for k, v in file["meshy"]["photos"].items()}
            assert inside == {one: jpeg("one"), HILL: jpeg("hill")}  # not of another radio
            assert radios.inspect(backup.read(json.dumps(file)))["photos"] == 2
            # What is here stays. What is gone comes back, but the second radio is not the first.
            radios.remove_photo(HILL)
            radios.remove_photo(one)
            await restored(radios, 2, file, False)
            assert radios.photos.get(HILL) == jpeg("hill")
            assert radios.photos.get(one) is None and radios.photos.get(two) == jpeg("two")

    run(tmp_path, script)


def test_a_radio_that_takes_the_place_of_another_keeps_its_looks(tmp_path):
    async def script(started, found, events):
        one, two = fake_key("One"), fake_key("Two")
        async with started() as radios:
            radios.save_photo(one, jpeg("old box"))
            file = await radios.back_up(1)
            broken = found.pop(ONE)
            broken.reachable = False
            broken.drop()
            new = (await radios.add("ble", TWO))["id"]
            radios.save_photo(two, jpeg("new box"))
            await restored(radios, new, file, True)
            await until(lambda: radios.service.connected)
            assert names(radios) == [("One", True)]
            assert radios.photos.get(one) == jpeg("new box") and radios.photos.get(two) is None

    run(tmp_path, script)


def test_a_backup_brings_no_place_and_nothing_else():
    photo = jpeg("box", part(0xE1, b"Exif GPS 49.28"))
    photos = {
        HILL: b64encode(photo).decode(),
        fake_key("A"): "not a photo",
        fake_key("B"): b64encode(b"<svg onload=x>").decode(),
        fake_key("C"): b64encode(jpeg("x") + bytes(MOST_BYTES)).decode(),
        fake_key("D"): 7,
        "../config": b64encode(photo).decode(),
    }
    file = {"channels": [{"name": "ok", "secret": "ab" * 16}], "meshy": {"photos": photos}}
    assert backup.read(json.dumps(file)).photos == {HILL: jpeg("box")}
