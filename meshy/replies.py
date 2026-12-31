"""What a message that starts with "@[Bob]" answers.

MeshCore sends only the name, never which message was meant. So this is a guess: the latest that
Bob wrote there before it. The page says so. If our radio missed that one, the guess is wrong.
"""

import re
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .db import Database

REPLY = re.compile(r"\s*@\[([^\]\n]{1,40})\]")
LONGEST = 200  # characters of the earlier message: enough to know it again
OLDEST = 3 * 24 * 3600  # after this long, it is hardly an answer to that


def answered_name(message: dict) -> str | None:
    """Who a message answers. A name further on in the text is only a mention."""
    found = REPLY.match(message["text"])
    return found[1].strip() if found and not message["service"] and not message["receipt"] else None


def is_post(message: dict) -> bool:
    """Not a confirmation, nor telemetry: those are about messages, and nobody answers them."""
    kind = (message["service"] or {}).get("kind")
    return not message["receipt"] and kind != "telemetry"


def annotate(db: "Database", messages: list[dict], own_name: str) -> list[dict]:
    for message in messages:
        if message["author"]:
            message["signed"] = db.signed_as(message)  # as others write it in a mention
        name = answered_name(message)
        if not name or message["conversation_id"].startswith("dm-"):
            continue
        own = name.casefold() == own_name.casefold()
        earlier = db.latest_from(message["conversation_id"], name, own, message["id"], 5)
        for found in filter(is_post, earlier):
            if message["created_at"] - found["created_at"] <= OLDEST:
                message["answers"] = {
                    "id": found["id"],
                    "name": name,
                    "text": found["text"][:LONGEST],
                    "created_at": found["created_at"],
                }
            break
    return messages
