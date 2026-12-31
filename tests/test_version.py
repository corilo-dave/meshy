"""The name of this copy, on the settings page."""

from meshy import version


def test_a_download_carries_its_name(tmp_path):
    (tmp_path / "VERSION.txt").write_text("2026.12.30-27\n", "utf-8")
    assert version.read_version(tmp_path) == "2026.12.30-27"


def test_a_copy_of_the_repository_names_its_commit(tmp_path, monkeypatch):
    answers = {"log": "2026-12-30, 645e3cc", "branch": "staging", "status": ""}
    monkeypatch.setattr(version, "_git", lambda word, *rest: answers[word])
    assert version.read_version(tmp_path) == "Project folder: staging, 2026-12-30, 645e3cc"
    answers["status"] = " M README.md"
    assert version.read_version(tmp_path).endswith("645e3cc, with changes")


def test_without_git_it_says_so(tmp_path, monkeypatch):
    monkeypatch.setattr(version, "_git", lambda *words: "")
    assert version.read_version(tmp_path) == "Unknown version"
