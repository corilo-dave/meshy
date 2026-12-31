"""“Got it”: a person says that they have seen some messages. One can confirm many.

    GOT IT - "Bring water to the hall" [k3f9]
    GOT IT - 3 messages from Alice, Bob [k3f9a2bq07xw]

Anyone else can read it. In the brackets, every four characters name one message. Both sides
make them from the text and the time that its sender gave it, so they need no extra message.
Like a name in a channel, it proves nothing. If the chat is in the circle of whoever confirms
(circle.py), it says so before the brackets: "(you are in my circle)".
"""

import hashlib
import re
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .db import Database

LETTERS = "0123456789abcdefghjkmnpqrstvwxyz"  # without i, l, o and u, which are misread
MOST = 20  # messages in one confirmation
SHAPE = re.compile(rf"GOT IT - .+ \[((?:[{LETTERS}]{{4}}){{1,{MOST}}})\]", re.S)
START = "GOT IT - "
# For whoever wrote to somebody in a chat of their own circle. Nobody says that it is not in it.
COUNTS = " (you are in my circle)"
LOOK_BACK = 14 * 24 * 3600


def code(message: dict, room: bool = False) -> str:
    """A room gives a post its own time, so there only the text counts."""
    when = "" if room else message["sender_ts"]
    digest = hashlib.sha256(f"{when}\n{message['text']}".encode()).digest()
    number = int.from_bytes(digest[:4], "big")
    return "".join(LETTERS[(number >> shift) & 31] for shift in (15, 10, 5, 0))


def read(text: str) -> list[str] | None:
    """The codes in a confirmation, or None if it is another message."""
    found = SHAPE.fullmatch(text.strip())
    return re.findall("....", found[1]) if found else None


def counts(text: str) -> bool:
    """Whether a confirmation says that its writer has this chat in their circle. The words of
    the message it is about end in a quotation mark, so they cannot be mistaken for it."""
    return read(text) is not None and text[: text.rindex(" [")].endswith(COUNTS)


def write(
    messages: list[dict], room: bool = False, names: bool = True, circle: bool = False
) -> str:
    codes = "".join(code(message, room) for message in messages)
    if len(messages) == 1:
        words = " ".join(re.sub(r'[\[\]"|]', " ", messages[0]["text"]).split())
        short = words
        while len(short.encode()) > 40:
            short = short[:-1]
        about = f'"{short}…"' if short != words else f'"{words}"'
    else:
        about = f"{len(messages)} messages"
        who = list(dict.fromkeys(m["sender_name"] for m in messages if m["sender_name"]))
        listed = ", ".join(re.sub(r"[\[\]]", " ", name) for name in who)
        if names and listed and len(listed.encode()) <= 40:
            about += f" from {listed}"
    return f"{START}{about}{COUNTS if circle else ''} [{codes}]"


def can_be_confirmed(message: dict) -> bool:
    """Bulletins have their own way, and nobody confirms a confirmation."""
    return not (message["receipt"] or message["service"] or message["invite"])


def annotate(db: "Database", conversation: str, messages: list[dict], room: bool) -> list[dict]:
    """Adds who got each message, and what became of our own confirmation of it."""
    recent = db.lately_in(conversation, LOOK_BACK)
    got: dict[str, list[str]] = {}
    ours: dict[str, str] = {}
    for message in recent:  # the oldest first, so that the latest of our tries counts
        for name in message["receipt"] or ():
            if message["direction"] == "out":
                ours[name] = message["status"]
            elif message["sender_name"] not in got.setdefault(name, []):
                got[name].append(message["sender_name"] or "")
    known = {code(m, room) for m in recent if can_be_confirmed(m)}
    for message in messages:
        if message["receipt"]:
            # What we do not have, or no longer have, is still worth a line in the chat.
            message["unknown"] = sum(name not in known for name in message["receipt"])
        elif can_be_confirmed(message):
            name = message["code"] = code(message, room)
            message["got"] = got.get(name, [])
            message["i_got"] = ours.get(name) if message["direction"] == "in" else None
    return messages
