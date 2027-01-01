"""Updating, without GitHub: the release and its file are made here."""

import asyncio
import hashlib
import io
import json
import sqlite3
import tarfile
import zipfile

import pytest

from meshy import swap, updates
from meshy.db import Database
from meshy.errors import Refused

NEW = "2027.01.05-60"


def zipped(names: dict[str, str]) -> bytes:
    made = io.BytesIO()
    with zipfile.ZipFile(made, "w") as archive:
        for name, text in names.items():
            archive.writestr(name, text)
    return made.getvalue()


GOOD = {"Meshy/meshy/VERSION.txt": NEW, "Meshy/meshy/app.py": "new", "Meshy/start.bat": "new"}


@pytest.fixture(autouse=True)
def on_windows(monkeypatch):
    """These run on Linux, too. What is different there has tests of its own."""
    monkeypatch.setattr(updates, "WINDOWS", True)


@pytest.fixture
def github(monkeypatch):
    """What GitHub answers. Take something away to see what happens then."""
    file = zipped(GOOD)
    asset = {
        "name": updates.FILE,
        "digest": "sha256:" + hashlib.sha256(file).hexdigest(),
        "browser_download_url": "https://github.example/file",
    }
    answers = {updates.LATEST: {"tag_name": f"v{NEW}", "assets": [asset]}, "file": file}

    def give(url):
        if url not in answers and not url.endswith("/file"):
            raise OSError("no internet")
        found = answers.get(url, answers["file"])
        return io.BytesIO(found if isinstance(found, bytes) else json.dumps(found).encode())

    monkeypatch.setattr(updates, "_open", give)
    return answers


def test_versions_are_compared_as_numbers():
    assert updates.number("v2026.12.31-46") < updates.number("2026.12.31-100")
    assert updates.number("2026.12.31-46") < updates.number("2027.01.02-3")
    assert updates.number("2027.01.02-3") < updates.number("Preview 2027.01.02-4")
    assert updates.number("Preview 2027.01.02-4") < updates.number("2027.01.02-5")
    assert updates.number("Preview, 2026-12-30 10:00 UTC") is None
    assert updates.number("Project folder: staging, 2026-12-30, abc1234") is None


def test_a_copy_of_the_repository_never_looks():
    assert not updates.can_update()


def test_only_a_file_with_the_right_sum_is_used(github, tmp_path):
    release = updates.latest()
    assert release["version"] == NEW
    updates.download(release, tmp_path / "a.zip")
    github["file"] = zipped({**GOOD, "Meshy/meshy/app.py": "somebody else's"})
    with pytest.raises(ValueError, match="not what GitHub says"):
        updates.download(release, tmp_path / "b.zip")


def test_a_release_without_a_sum_is_not_offered(github):
    del github[updates.LATEST]["assets"][0]["digest"]
    assert updates.latest() is None


def test_only_secure_addresses():
    with pytest.raises(ValueError):
        updates._open("http://github.com/")


@pytest.mark.parametrize("name", ["Meshy/../../out.txt", "../out.txt", "other/file.txt"])
def test_nothing_is_unpacked_elsewhere(tmp_path, name):
    (tmp_path / "a.zip").write_bytes(zipped({**GOOD, name: "x"}))
    with pytest.raises(ValueError, match="wrong place"):
        updates.unpack(tmp_path / "a.zip", tmp_path / "new", NEW)
    assert not (tmp_path / "new").exists()


@pytest.fixture
def meshy(tmp_path, monkeypatch):
    """An installed copy of an older version."""
    (tmp_path / "meshy").mkdir()
    (tmp_path / "meshy" / "VERSION.txt").write_text("2026.12.31-46")
    (tmp_path / "data").mkdir()
    monkeypatch.setattr(updates, "can_update", lambda root: True)
    home = Database(tmp_path / "data" / "meshy.db")
    told = []
    made = updates.Updates(
        home, lambda kind, body: told.append(body), tmp_path / "data" / "meshy.db", 8080, tmp_path
    )
    made.told = told
    yield made
    home.close()


def test_it_says_when_there_is_a_newer_one(meshy, github):
    asyncio.run(meshy.look())
    assert meshy.overview()["new"] == NEW
    assert meshy.told[-1]["new"] == NEW
    assert meshy.told[0]["looking"] and not meshy.told[-1]["looking"]
    assert meshy.told[-1]["looked_at"] and meshy.told[-1]["answered"]
    meshy.set_wanted(False)
    assert meshy.overview()["new"] is None and not meshy.wanted


def test_the_same_or_an_older_one_is_no_news(meshy, github):
    github[updates.LATEST]["tag_name"] = "v2026.12.31-46"
    asyncio.run(meshy.look())
    assert meshy.overview()["new"] is None and meshy.overview()["answered"]


@pytest.mark.parametrize("answer", [None, b"<html>Sorry</html>", {"message": "rate limit"}])
def test_without_github_nothing_happens(meshy, github, answer):
    if answer is None:
        del github[updates.LATEST]
    else:
        github[updates.LATEST] = answer
    asyncio.run(meshy.look())
    now = meshy.overview()
    assert now["answered"] is False and not (now["new"] or now["problem"] or now["looking"])


def installed(meshy, monkeypatch, works=True):
    started, stopped = [], []

    def try_it(folder):
        if not works:
            raise ValueError("The new version does not start on this computer.")

    monkeypatch.setattr(updates, "try_it", try_it)
    monkeypatch.setattr(updates.subprocess, "Popen", lambda words, **_: started.append(words))
    monkeypatch.setattr(updates, "stop_meshy", lambda: stopped.append(True))

    async def script():
        await meshy.look()
        meshy.install()
        meshy.install()  # pressed twice
        await meshy._work

    asyncio.run(script())
    return started, stopped


def test_installing_starts_the_swap_and_stops(meshy, github, monkeypatch):
    meshy.home.set("kept", "yes")
    started, stopped = installed(meshy, monkeypatch)
    assert len(started) == len(stopped) == 1
    assert started[0][1:3] == ["-m", "meshy.swap"]
    assert [one["doing"] for one in meshy.told if one["doing"]] == [
        "downloading",
        "checking",
        "restarting",
    ]
    copy = sqlite3.connect(meshy.root / "data" / "before-update" / "meshy.db")
    assert copy.execute("SELECT value FROM meta WHERE key = 'kept'").fetchone() == ("yes",)
    copy.close()


def test_a_new_version_that_does_not_run_changes_nothing(meshy, github, monkeypatch):
    started, stopped = installed(meshy, monkeypatch, works=False)
    assert not started and not stopped
    assert "Nothing was changed" in meshy.overview()["problem"]
    assert not meshy.overview()["doing"] and not (meshy.root / "update").exists()


def preview(github, version):
    """Puts a preview on GitHub. Its tag never changes, so the title says which one it is."""
    file = zipped({**GOOD, "Meshy/meshy/VERSION.txt": version})
    asset = {
        "name": updates.PREVIEW_FILE,
        "digest": "sha256:" + hashlib.sha256(file).hexdigest(),
        "browser_download_url": "https://github.example/preview/file",
    }
    github[updates.PREVIEW] = {"tag_name": "preview", "name": version, "assets": [asset]}
    github[asset["browser_download_url"]] = file


def have(meshy, version):
    (meshy.root / "meshy" / "VERSION.txt").write_text(version)


def test_previews_only_for_whoever_wants_them(meshy, github):
    preview(github, "Preview 2027.01.05-61")
    asyncio.run(meshy.look())
    assert meshy.overview()["new"] == NEW and not meshy.overview()["previews"]
    asyncio.run(meshy.set_previews(True))  # looks at once
    assert meshy.overview()["new"] == "Preview 2027.01.05-61"
    asyncio.run(meshy.set_previews(False))
    assert meshy.overview()["new"] == NEW


def test_with_previews_a_newer_release_comes_first(meshy, github):
    have(meshy, "Preview 2027.01.05-58")
    preview(github, "Preview 2027.01.05-59")
    assert meshy.overview()["previews"]  # whoever downloaded one gets the next, too
    asyncio.run(meshy.look())
    assert meshy.overview()["new"] == NEW


def test_without_a_preview_there_is_still_the_release(meshy, github):
    asyncio.run(meshy.set_previews(True))
    assert meshy.overview()["new"] == NEW and meshy.overview()["answered"]


def test_from_a_preview_one_waits_or_goes_back(meshy, github, monkeypatch):
    have(meshy, "Preview 2027.01.05-61")
    asyncio.run(meshy.look())
    assert meshy.overview()["back"] is None  # not while one wants previews
    asyncio.run(meshy.set_previews(False))
    now = meshy.overview()
    assert now["new"] is None and now["back"] == NEW and now["on_preview"]
    with pytest.raises(Refused):
        meshy.install()  # an older one is never an update
    monkeypatch.setattr(updates, "try_it", lambda folder: None)
    started = []
    monkeypatch.setattr(updates.subprocess, "Popen", lambda words, **_: started.append(words))
    monkeypatch.setattr(updates, "stop_meshy", lambda: None)

    async def script():
        meshy.install(back=True)
        await meshy._work

    asyncio.run(script())
    assert started and (meshy.root / "data" / "before-update" / "meshy.db").exists()


def test_nobody_goes_back_from_a_release(meshy, github):
    have(meshy, "2027.01.05-70")
    asyncio.run(meshy.look())
    assert meshy.overview()["back"] is None
    with pytest.raises(Refused):
        meshy.install(back=True)


def test_a_preview_that_was_replaced_meanwhile_still_installs(meshy, github, monkeypatch):
    preview(github, "Preview 2027.01.05-61")
    asyncio.run(meshy.set_previews(True))
    preview(github, "Preview 2027.01.05-62")
    started = []
    monkeypatch.setattr(updates, "try_it", lambda folder: None)
    monkeypatch.setattr(updates.subprocess, "Popen", lambda words, **_: started.append(words))
    monkeypatch.setattr(updates, "stop_meshy", lambda: None)

    async def script():
        meshy.install()
        await meshy._work

    asyncio.run(script())
    assert started and not meshy.overview()["problem"]


def test_tidying_up_leaves_an_update_alone_that_just_began(meshy, github, monkeypatch):
    monkeypatch.setattr(updates, "FIRST_LOOK", 0)
    (meshy.root / "update").mkdir()

    async def script(doing):
        meshy._doing = doing
        task = asyncio.create_task(meshy._keep_looking())
        await asyncio.sleep(0.3)
        task.cancel()

    asyncio.run(script("downloading"))
    assert (meshy.root / "update").exists()
    asyncio.run(script(""))
    assert not (meshy.root / "update").exists()


def test_nothing_to_install(meshy):
    with pytest.raises(Refused):
        meshy.install()


def folders(tmp_path):
    old, new = tmp_path / "Meshy", tmp_path / "new"
    for folder, text in ((old, "old"), (new, "new")):
        (folder / "meshy").mkdir(parents=True)
        (folder / "meshy" / "app.py").write_text(text)
        (folder / "start.bat").write_text(text)
    (old / "meshy" / "gone.py").write_text("old")
    (old / "config.toml").write_text("mine")
    (old / "data").mkdir()
    (old / "data" / "meshy.db").write_text("mine")
    (new / "config.toml").write_text("not mine")
    return old, new


def everything(folder):
    return {
        str(p.relative_to(folder).as_posix()): p.read_text()
        for p in folder.rglob("*")
        if p.is_file() and "update" not in p.parts
    }


def test_the_swap_leaves_settings_and_messages_alone(tmp_path):
    old, new = folders(tmp_path)
    before = everything(old)
    swap.swap(new, old, old / "update" / "old")
    assert everything(old) == {
        "meshy/app.py": "new",
        "start.bat": "new",
        "config.toml": "mine",
        "data/meshy.db": "mine",
    }
    swap.put_back(old, old / "update" / "old")
    assert everything(old) == before


def test_a_swap_that_fails_halfway_is_undone(tmp_path, monkeypatch):
    old, new = folders(tmp_path)
    before = everything(old)

    def full(*_):
        raise OSError("The disk is full.")

    monkeypatch.setattr(swap.shutil, "copy2", full)
    monkeypatch.setattr(swap.shutil, "copytree", full)
    with pytest.raises(OSError):
        swap.swap(new, old, old / "update" / "old")
    assert everything(old) == before


def tarred(path, *more):
    with tarfile.open(path, "w:gz") as archive:
        for name, text in GOOD.items():
            one = tarfile.TarInfo(name)
            one.size = len(text)
            archive.addfile(one, io.BytesIO(text.encode()))
        for name, kind, target in more:
            one = tarfile.TarInfo(name)
            one.type, one.linkname = kind, target
            archive.addfile(one)


def test_the_linux_file_is_unpacked_as_well(tmp_path):
    tarred(tmp_path / "a.tar.gz")
    folder = updates.unpack(tmp_path / "a.tar.gz", tmp_path / "new", NEW)
    assert (folder / "meshy" / "app.py").read_text() == "new"


@pytest.mark.parametrize(
    "wrong",
    [
        ("Meshy/../../out", tarfile.REGTYPE, ""),
        ("other/file", tarfile.REGTYPE, ""),
        ("Meshy/link", tarfile.SYMTYPE, "../../out"),
        ("Meshy/link", tarfile.SYMTYPE, "/etc/passwd"),
        ("Meshy/link", tarfile.LNKTYPE, "other/file"),
    ],
)
def test_no_file_or_link_of_the_linux_one_leads_elsewhere(tmp_path, wrong):
    tarred(tmp_path / "a.tar.gz", wrong)
    with pytest.raises(ValueError, match="wrong place"):
        updates.unpack(tmp_path / "a.tar.gz", tmp_path / "new", NEW)
    assert not (tmp_path / "new").exists()


def test_on_linux_it_leaves_a_note_for_the_launcher(meshy, github, monkeypatch):
    monkeypatch.setattr(updates, "WINDOWS", False)
    monkeypatch.setattr(updates.os, "sync", lambda: None, raising=False)
    started, stopped = installed(meshy, monkeypatch)
    place = meshy.root / "update"
    assert not started and stopped and (place / "ready").exists()
    assert json.loads((place / "port").read_text()) == {"port": 8080}
    assert (place / "new" / "Meshy" / "meshy" / "app.py").exists()
