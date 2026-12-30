"""Reads the links that MeshCore apps share for people and channels.

The formats are in docs/qr_codes.md of the MeshCore firmware, plus the older "business
card", which is a whole announcement written as hexadecimal.
"""

import re
from dataclasses import dataclass
from urllib.parse import parse_qs, quote, urlsplit

from .radio import Contact

NAME_BYTES = 31
LINK = re.compile(r"meshcore://\S+", re.IGNORECASE)


class BadLink(ValueError):
    """With a message a person can read."""


@dataclass(frozen=True)
class ChannelLink:
    name: str
    key: str
    region: str = ""  # some repeaters only pass on messages marked with theirs


def channel_link(name: str, key: str) -> str:
    return f"meshcore://channel/add?name={quote(name, safe='')}&secret={key}"


def short_name(name: str) -> str:
    """What fits in the radio, without cutting a character in half."""
    printable = "".join(c for c in name if c.isprintable()).strip()
    return printable.encode()[:NAME_BYTES].decode("utf-8", "ignore").strip()


def read_link(text: str) -> Contact | ChannelLink:
    # People paste whole messages, so find the link among other words.
    found = LINK.search(text)
    if not found:
        raise BadLink("That is not a MeshCore link. It should start with meshcore://")
    link = found.group()
    try:
        parts = urlsplit(link)
    except ValueError:
        raise BadLink("That MeshCore link cannot be read. Ask for a new one.") from None
    values = {key: value[0] for key, value in parse_qs(parts.query).items()}
    kind = (parts.netloc.lower(), parts.path.rstrip("/").lower())
    if kind == ("channel", "/add"):
        return ChannelLink(
            values.get("name", ""), values.get("secret", ""), values.get("region_scope", "")
        )
    if kind == ("contact", "/add"):
        contact = Contact(
            public_key=values.get("public_key", "").lower(),
            name=short_name(values.get("name", "")),
            type={"1": 1, "": 1, "3": 3, "4": 4}.get(values.get("type", ""), 0),
        )
    else:
        contact = _business_card(link[len("meshcore://") :])
    if not re.fullmatch(r"[0-9a-f]{64}", contact.public_key):
        raise BadLink("That link is not complete. Copy all of it and try again.")
    if contact.type not in (1, 3, 4):
        raise BadLink("That link is for a repeater, which nobody can write to.")
    if not contact.name:
        raise BadLink("That link has no name in it.")
    return contact


def _business_card(text: str) -> Contact:
    """header, path length, path, key (32), time (4), signature (64), flags, details."""
    try:
        data = bytes.fromhex(text.strip("/"))
        path = (data[1] & 63) * ((data[1] >> 6) + 1)
        packet = data[2 + path :]
        flags = packet[100]
        at = 101 + (8 if flags & 0x10 else 0) + (2 if flags & 0x20 else 0)
        at += 2 if flags & 0x40 else 0
        if data[0] >> 2 & 15 != 4 or data[0] & 3 not in (1, 2) or not flags & 0x80:
            raise ValueError
        name = packet[at:].split(b"\0")[0].decode("utf-8", "ignore")
        return Contact(packet[:32].hex(), short_name(name), flags & 15)
    except (ValueError, IndexError):
        raise BadLink("That MeshCore link cannot be read. Ask for a new one.") from None
