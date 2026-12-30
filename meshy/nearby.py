"""Finds open channels in use nearby, by listening.

MeshCore has no list of channels. But the key of a "#" channel is made from its name, so a
message can be tried against likely names, as every member's radio does. Only listening:
nothing is sent, and what the messages say is not kept. Private groups have random keys,
so they can never be found this way.
"""

import hashlib
import hmac
import time
from collections import deque
from collections.abc import Iterable
from pathlib import Path

from Crypto.Cipher import AES

from .db import Database

NAMES = Path(__file__).parent / "channel_names.txt"
LISTED_FOR = 30 * 24 * 3600


def each_block(secret: bytes, data: bytes, how: str) -> bytes:
    """Encrypts or decrypts every 16 bytes by themselves, as MeshCore does (ECB). It goes
    through CBC, because Windows' Smart App Control blocks the library's part for ECB."""
    blocks = (data[i : i + 16] for i in range(0, len(data), 16))
    return b"".join(getattr(AES.new(secret, AES.MODE_CBC, bytes(16)), how)(b) for b in blocks)


def hashtag_secret(name: str) -> bytes:
    return hashlib.sha256(name.encode()).digest()[:16]


def shipped_names() -> set[str]:
    lines = NAMES.read_text(encoding="utf-8").splitlines()
    return {f"#{word}" for line in lines if not line.startswith("#") for word in line.split()}


def opens(secret: bytes, packet: bytes) -> bool:
    """Whether a packet (key hash, 2-byte check, encrypted text) was made with this key.

    The hash and the check are 24 bits together, so with a thousand names a chance match
    comes up now and then. What is inside must therefore look like a message as well.
    """
    check, sealed = packet[1:3], packet[3:]
    if not sealed or len(sealed) % 16:
        return False
    if hmac.new(secret, sealed, hashlib.sha256).digest()[:2] != check:
        return False
    try:
        plain = each_block(secret, sealed, "decrypt")
    except OSError:  # Windows blocked this part too: do without, and keep the radio
        return False
    text = plain[5:].rstrip(b"\0")
    readable = text.decode("utf-8", "ignore")
    # The radio can cut the last character in half.
    whole = len(readable.encode()) >= len(text) - 3
    return plain[4] >> 2 == 0 and whole and ": " in readable


class Nearby:
    def __init__(self, db: Database):
        self.db = db
        self.since = int(time.time())
        self._keys: dict[int, list[tuple[str, bytes]]] = {}  # by the first byte of a packet
        self._names: set[str] = set()
        self._seen: deque[bytes] = deque(maxlen=500)  # repeaters send each packet again
        self._unknown: deque[tuple[bytes, int]] = deque(maxlen=300)  # for names added later
        self._learn(shipped_names() | set(db.listen_names()))

    def _learn(self, names: Iterable[str]) -> None:
        for name in names:
            if name not in self._names:
                self._names.add(name)
                secret = hashtag_secret(name)
                first = hashlib.sha256(secret).digest()[0]
                self._keys.setdefault(first, []).append((name, secret))

    def hear(self, packet: bytes, joined: bool) -> str | None:
        """Returns the channel's name if it was found. `joined`: the radio has its key."""
        if len(packet) < 19 or packet in self._seen:
            return None
        self._seen.append(packet)
        if joined:
            return None
        now = int(time.time())
        name = self._find(packet)
        if name:
            self.db.save_nearby(name, now)
        else:
            self._unknown.append((packet, now))
        return name

    def _find(self, packet: bytes) -> str | None:
        likely = self._keys.get(packet[0], [])
        return next((name for name, secret in likely if opens(secret, packet)), None)

    def listen_for(self, name: str) -> None:
        """Add a name, and try it on what was heard lately."""
        self._learn([name])
        self.db.add_listen_name(name)
        left = deque(maxlen=self._unknown.maxlen)
        for packet, at in self._unknown:
            if self._find(packet) == name:
                self.db.save_nearby(name, at)
            else:
                left.append((packet, at))
        self._unknown = left

    def overview(self) -> dict:
        joined = {channel["title"] for channel in self.db.active_channels()}
        found = self.db.nearby(int(time.time()) - LISTED_FOR)
        return {
            "active": [channel for channel in found if channel["name"] not in joined],
            # Channels are told apart by one byte here, so this is only about right.
            "unknown": len({packet[0] for packet, _ in self._unknown}),
            "names": len(self._names),
            "since": self.since,
        }
