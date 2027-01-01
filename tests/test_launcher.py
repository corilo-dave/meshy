"""The update on Linux: the power can go at any moment, and nobody can repair anything."""

import json

import pytest

import launcher


@pytest.fixture
def box(tmp_path):
    """An installed copy with a new version waiting, and what each should look like."""
    folder = tmp_path / "Meshy"
    for place, text in ((folder, "old"), (folder / "update" / "new" / "Meshy", "new")):
        for name in ("meshy/app.py", "python/bin/python3", "start.sh", "launcher.py"):
            (place / name).parent.mkdir(parents=True, exist_ok=True)
            (place / name).write_text(text)
    (folder / "meshy" / "gone.py").write_text("old")
    (folder / "update" / "new" / "Meshy" / "extra.txt").write_text("new")
    (folder / "update" / "new" / "Meshy" / "config.toml").write_text("not mine")
    (folder / "config.toml").write_text("mine")
    (folder / "data").mkdir()
    (folder / "data" / "meshy.db").write_text("mine")
    (folder / "update" / "ready").touch()
    return folder


def files(folder):
    return {
        p.relative_to(folder).as_posix(): p.read_text()
        for p in folder.rglob("*")
        if p.is_file() and "update" not in p.relative_to(folder).parts
    }


def test_the_new_one_takes_its_place_and_can_go_back(box):
    before = files(box)
    update = launcher.Update(box)
    assert update.at() == "ready"
    update.swap()
    now = files(box)
    assert update.at() == "trying"
    assert now["meshy/app.py"] == now["start.sh"] == now["extra.txt"] == "new"
    assert now["config.toml"] == now["data/meshy.db"] == "mine" and "meshy/gone.py" not in now
    update.undo()
    assert files(box) == before and update.at() == "" and (box / "update" / "failed").exists()


class PowerCut(BaseException):
    pass


def cut_after(monkeypatch, steps):
    """Everything that changes a file counts as a step, and after so many the power is out."""
    left = [steps]

    def counted(real):
        def go(*args, **more):
            if not left[0]:
                raise PowerCut
            left[0] -= 1
            return real(*args, **more)

        return go

    paths = type(launcher.FOLDER)
    for where, names in ((launcher.os, ("replace",)), (launcher.shutil, ("copy2", "rmtree"))):
        for name in names:
            monkeypatch.setattr(where, name, counted(getattr(where, name)))
    for name in ("rename", "unlink", "mkdir", "touch"):
        monkeypatch.setattr(paths, name, counted(getattr(paths, name)))


@pytest.mark.parametrize("steps", range(45))
def test_a_power_cut_at_any_step_leaves_one_whole_version(box, steps):
    """Also a second one, while the first is being undone."""
    before = files(box)
    for more in (steps, steps // 3):
        with pytest.MonkeyPatch.context() as patch:
            cut_after(patch, more)
            try:
                update = launcher.Update(box)
                at = update.at()
                if at == "ready":
                    update.swap()
                elif at == "swapping":
                    update.undo()
            except PowerCut:
                pass
        # start.sh is always there, and finds a Python
        assert (box / "start.sh").exists() and (box / "launcher.py").exists()
        pythons = [box / "python", box / "update" / "old" / "python"]
        assert any((python / "bin" / "python3").exists() for python in pythons)
    update = launcher.Update(box)
    if update.at() == "swapping":
        update.undo()
    if update.at() == "ready":
        assert files(box) == before
        update.swap()
    now = files(box)
    if update.at() == "trying":
        assert now["meshy/app.py"] == now["python/bin/python3"] == now["extra.txt"] == "new"
        update.undo()
        now = files(box)
    assert now == before


def test_a_note_that_was_cut_off_counts_as_a_swap_to_undo(box):
    before = files(box)
    (box / "update" / "stage").write_text('{"stage": "swa')
    update = launcher.Update(box)
    assert update.at() == "swapping"
    update.undo()
    assert files(box) == before


def test_the_port_is_the_one_that_meshy_used(box):
    assert launcher.port_of(box) == 8080
    (box / "update" / "port").write_text(json.dumps({"port": 9000}))
    assert launcher.port_of(box) == 9000
