"""One's circle: the few groups and people that hear one's check-ins, and whose alarms sound here.

Every home chooses its own, and keeps it to itself. Nothing is synchronized: an alarm that comes
in through a group, or in private, shows by itself that this home is in the sender's circle.
Open channels cannot be in it, because then any stranger could set off the alarm.
"""

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .service import ChatService

SETTING = "emergency_target"  # it held one id until the end of 2026, and now several, with spaces
MOST = 10  # each is another transmission


def find(chat: "ChatService", id: str) -> dict | None:
    """A private group that we are in, or a person whom the radio knows. None for the rest."""
    saved = chat.db.conversation(id)
    if saved and saved["kind"] == "channel":
        if saved["channel_kind"] != "private" or not saved["active"]:
            return None
        found = chat.describe(saved)
    else:
        person = chat.db.contact(id.removeprefix("dm-")) if id.startswith("dm-") else None
        if not person or person["type"] != 1:
            return None
        name = chat.db.nicknames().get(person["public_key"], person["name"])
        found = {"id": id, "title": name, "kind": "dm", "limit": 160}
        if saved:
            found["limit"] = chat.describe(saved)["limit"]
    return {key: found[key] for key in ("id", "title", "kind", "limit")}


def members(chat: "ChatService") -> list[dict]:
    """Groups first: one transmission there reaches the most people."""
    ids = (chat.db.get(SETTING) or "").split()
    found = [one for one in (find(chat, id) for id in ids) if one]
    return sorted(found, key=lambda one: one["kind"] == "dm")


def save(chat: "ChatService", ids: list[str]) -> None:
    chat.db.set(SETTING, " ".join(dict.fromkeys(ids)))
