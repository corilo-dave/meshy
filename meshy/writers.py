"""Who writes from each radio. Several people can share one, and Meshy puts the name of whoever
writes in front of the message, in parentheses (me.js). So the list grows by itself, out of the
messages that are kept anyway. A name is only what somebody typed: it proves nothing.
"""

import re

from .db import Database

# The same forms as in me.js: as Meshy writes it, as it wrote labels until the end of 2026, and a
# hello. In a reply, the mention comes first.
SIGNED = re.compile(r"(?:@\[[^\]\n]{1,40}\]\s*)?\(([^()\n]{1,30})\) (?=\S)")
OLD_LABEL = re.compile(
    r"(?:OK|HEADS UP|NEED HELP|TEST|CAN HELP|ON MY WAY|MEET HERE|QUESTION|UPDATE)"
    r" - ([^:\n]{1,30})(?::|$)"
)
HELLO = re.compile(r"HELLO - ([^,:\n]{1,30})(?:[,:]|$)")


def writer_of(text: str) -> str:
    found = SIGNED.match(text) or OLD_LABEL.match(text) or HELLO.match(text)
    return " ".join(found[1].split()) if found else ""


class Writers:
    """Reads each message once, because on a busy mesh the page is told about people often."""

    def __init__(self, db: Database):
        self.db = db
        self._start()

    def _start(self) -> None:
        self._read_to, self._moves = 0, self.db.moves
        # By conversation and the name of the radio there (none in private), then by the name
        self._found: dict[tuple[str, str], dict[str, dict]] = {}

    def read(self) -> bool:
        """Whether one of the new messages says who wrote it."""
        if self._moves != self.db.moves:
            self._start()
        news = False
        for row in self.db.maybe_signed(self._read_to):
            self._read_to = row["id"]
            name, radio = writer_of(row["text"]), row["sender_name"] or ""
            if not name or name.casefold() == (radio or row["radio"] or "").casefold():
                continue
            news = True
            names = self._found.setdefault((row["conversation_id"], radio), {})
            one = names.setdefault(name.casefold(), {"messages": 0, "last_at": 0})
            one["messages"] += 1
            one["last_at"] = max(one["last_at"], row["created_at"])
            one["name"] = name
        return news

    def there(self, conversation: str, radio: str) -> list[str]:
        """Who wrote under the name of this radio in a group, the latest first."""
        self.read()
        names = self._found.get((conversation, radio), {}).values()
        return [one["name"] for one in sorted(names, key=lambda one: -one["last_at"])]

    def by_radio(self, people: list[dict]) -> dict[str, list[dict]]:
        """For the key of each person: who writes from their radio, in private and in private
        groups. There it is theirs if the owner said so, or if only one contact has that name."""
        self.read()
        named: dict[str, list[str]] = {}
        for person in people:
            named.setdefault(person["radio_name"], []).append(person["public_key"])
        matches = self.db.all_matches()
        found: dict[str, dict[str, dict]] = {}
        for (conversation, radio), names in self._found.items():
            if radio:
                same = named.get(radio, [])
                key = matches.get((conversation, radio)) or (same[0] if len(same) == 1 else "")
            else:
                key = conversation.removeprefix("dm-")
            for id, one in names.items() if key else ():
                before = found.setdefault(key, {}).get(id, {"messages": 0, "last_at": 0})
                latest = max(before, one, key=lambda each: each["last_at"])
                total = before["messages"] + one["messages"]
                found[key][id] = {**latest, "messages": total}
        return {
            key: sorted(names.values(), key=lambda one: -one["last_at"])
            for key, names in found.items()
        }
