"""Downloading a map, without GitHub: its list and files are made here."""

import asyncio
import hashlib
import io
import json
import zipfile

import pytest

from meshy import maps
from meshy.errors import Refused


class Answer(io.BytesIO):
    status = 200


def facts(name, data):
    return {"file": name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


@pytest.fixture
def github(monkeypatch):
    """What GitHub has. `breaks` is after how many bytes a connection ends, once for each."""
    letters = io.BytesIO()
    with zipfile.ZipFile(letters, "w") as archive:
        archive.writestr("Noto Sans Regular/0-255.pbf", "abc")
        archive.writestr("../out.pbf", "x")
    files = {
        "world-1.pmtiles": b"w" * 1000,
        "letters-1.zip": letters.getvalue(),
        "town-1.pmtiles": bytes(range(256)) * 20,
    }
    area = {"id": "town", "name": "Town", "where": "State", "lat": 1, "lon": 2}
    area |= {"box": [1, 0, 3, 2], "made": "2027-01-01"}
    listed = {
        "base": [facts(n, files[n]) for n in ("world-1.pmtiles", "letters-1.zip")],
        "areas": [{**area, **facts("town-1.pmtiles", files["town-1.pmtiles"])}],
    }
    files["maps.json"] = listed
    files["breaks"] = []

    def give(name, start=0):
        if name not in files:
            raise OSError("no internet")
        data = files[name]
        data = json.dumps(data).encode() if isinstance(data, dict) else data
        answer = Answer(data[start:])
        answer.status = 206 if start else 200
        if name.startswith("town") and files["breaks"]:
            answer = Answer(data[start : start + files["breaks"].pop()])
            answer.status = 206 if start else 200
        return answer

    monkeypatch.setattr(maps, "_open", give)
    monkeypatch.setattr(maps, "SPARE", 0)
    return files


@pytest.fixture
def mine(tmp_path):
    told = []
    made = maps.Maps(tmp_path / "maps", lambda kind, body: told.append(body))
    made.told = told
    return made


def get(mine, id="town"):
    async def go():
        await mine.download(id)
        await mine._work

    asyncio.run(go())
    return mine.overview()


def test_the_first_map_brings_what_all_of_them_need(mine, github, tmp_path):
    offered = asyncio.run(mine.available())
    assert offered["base"] > 1000 and offered["areas"][0]["name"] == "Town"
    now = get(mine)
    assert now["world"] and now["fonts"] and not now["doing"] and not now["problem"]
    assert [a["id"] for a in now["areas"]] == ["town"]
    assert mine.file("town").read_bytes() == github["town-1.pmtiles"]
    assert not list(tmp_path.rglob("out.pbf")) and not list(tmp_path.rglob("*.part"))
    assert asyncio.run(mine.available())["base"] == 0


def test_a_broken_connection_goes_on_where_it_was(mine, github, monkeypatch):
    monkeypatch.setattr(mine._stop, "wait", lambda *_: False)  # only its own: threads use them, too
    github["breaks"] = [700, 1000]
    assert get(mine)["areas"]
    assert mine.file("town").read_bytes() == github["town-1.pmtiles"]


def test_a_wrong_file_changes_nothing(mine, github):
    get(mine)
    good = mine.file("town").read_bytes()
    newer = github["maps.json"]["areas"][0]
    github["town-2.pmtiles"] = good[:-1] + b"?"
    newer |= facts("town-2.pmtiles", good)
    mine._list = None
    now = get(mine)
    assert "did not arrive" in now["problem"]
    assert mine.file("town").read_bytes() == good


def test_a_newer_one_takes_its_place(mine, github, tmp_path):
    get(mine)
    github["town-2.pmtiles"] = b"new"
    github["maps.json"]["areas"][0] |= {**facts("town-2.pmtiles", b"new"), "made": "2027-04-01"}
    mine._list = None
    assert [a["made"] for a in get(mine)["areas"]] == ["2027-04-01"]
    assert [f.name for f in (tmp_path / "maps").glob("town*")] == ["town-2.pmtiles"]


def test_stopping_leaves_nothing_behind(mine, github, tmp_path):
    async def go():
        await mine.download("town")
        mine.stop()
        await mine._work

    asyncio.run(go())
    now = mine.overview()
    assert not now["areas"] and not now["doing"] and not now["problem"]
    assert not list(tmp_path.rglob("*.part"))


def test_without_internet_it_says_so(mine, github):
    del github["maps.json"]
    with pytest.raises(Refused, match="Is there internet"):
        asyncio.run(mine.available())


def test_a_full_disk_is_refused_first(mine, github, monkeypatch):
    monkeypatch.setattr(maps, "SPARE", 10**18)
    with pytest.raises(Refused, match="not enough room"):
        get(mine)


def test_a_map_can_be_removed_and_only_a_map(mine, github):
    get(mine)
    for name in ("world", "../x", "areas.json"):
        with pytest.raises(Refused):
            mine.remove(name)
    mine.remove("town")
    assert not mine.overview()["areas"] and mine.file("town") is None


def test_a_list_with_paths_in_it_is_not_used(github):
    github["maps.json"]["areas"][0]["file"] = "../town.pmtiles"
    assert maps.read_list()["areas"] == []
    github["maps.json"]["base"][0]["file"] = "../world.pmtiles"
    with pytest.raises(ValueError):
        maps.read_list()
