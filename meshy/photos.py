"""Photos of the owner's radios and repeaters, so that anyone at home can recognise them.

Each belongs to the key of a radio, so it stays with it under another name or on another place in
the list. They are files beside the messages, on this PC only: nothing here ever goes to a radio.
The page makes them small, and draws them again, which leaves out what a phone adds, such as the
place. That is done here once more, because a photo can also come out of a backup.
"""

import re
from pathlib import Path

from .errors import Refused

MOST_BYTES = 3_000_000
START, SCAN, END = b"\xff\xd8", 0xDA, b"\xff\xd9"
STANDALONE = {0x01, *range(0xD0, 0xD8)}  # markers without a length


def clean(data: bytes) -> bytes:
    """A JPEG without notes: where and when it was taken, by which camera, or a preview."""
    bad = Refused("bad_photo", "That is not a photo Meshy can use.")
    if len(data) > MOST_BYTES:
        raise Refused("too_large", "That photo is too large.", 413)
    if not data.startswith(START):
        raise bad
    kept, at = [START], 2
    while at + 4 <= len(data) and data[at] == 0xFF:
        kind = data[at + 1]
        if kind == 0xFF:  # filling
            at += 1
            continue
        if kind in STANDALONE:
            at += 2
            continue
        size = int.from_bytes(data[at + 2 : at + 4], "big")
        if kind == SCAN:  # the picture itself. Nothing after its end: phones hide things there
            end = data.rfind(END)
            if end < at:
                raise bad
            return b"".join([*kept, data[at : end + 2]])
        if size < 2:
            raise bad
        # APP1 to APP15 and comments. APP0 only says how large a dot is.
        if not (0xE1 <= kind <= 0xEF or kind == 0xFE):
            kept.append(data[at : at + 2 + size])
        at += 2 + size
    raise bad


class Photos:
    def __init__(self, folder: Path):
        self.folder = folder

    def _file(self, key: str) -> Path:
        if not re.fullmatch(r"[0-9a-f]{64}", key):
            raise Refused("not_found", "There is no such radio.", 404)
        return self.folder / f"{key}.jpg"

    def overview(self) -> dict[str, int]:
        """By key, with a number that changes when the photo does."""
        return {file.stem: file.stat().st_mtime_ns // 1_000_000 for file in self._all()}

    def _all(self) -> list[Path]:
        return sorted(self.folder.glob("*.jpg")) if self.folder.is_dir() else []

    def path(self, key: str) -> Path:
        file = self._file(key)
        if not file.is_file():
            raise Refused("not_found", "There is no photo yet.", 404)
        return file

    def get(self, key: str) -> bytes | None:
        file = self._file(key)
        return file.read_bytes() if file.is_file() else None

    def save(self, key: str, data: bytes) -> None:
        file, data = self._file(key), clean(data)
        self.folder.mkdir(parents=True, exist_ok=True)
        # Never half a photo, also if the PC loses power.
        fresh = file.with_suffix(".new")
        fresh.write_bytes(data)
        fresh.replace(file)

    def remove(self, key: str) -> None:
        self._file(key).unlink(missing_ok=True)

    def move(self, key: str, to: str) -> None:
        """The same radio under another key."""
        if self._file(key).is_file():
            self._file(key).replace(self._file(to))

    def adopt(self, old: Path, key: str) -> bool:
        """The one photo from before each radio had its own."""
        if not key or not old.is_file():
            return False
        if not self._file(key).is_file():
            self.folder.mkdir(parents=True, exist_ok=True)
            old.replace(self._file(key))
            return True
        return False
