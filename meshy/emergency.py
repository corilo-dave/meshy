"""Check-ins for an emergency, and practising them.

A check-in is an ordinary message that starts with fixed words, so people using other
MeshCore apps can read it, and write one by hand. Nothing here proves who wrote it.
"""

import re
import time

from .service import ChatService, Refused

WORDS = {"ok": "OK", "heads": "HEADS UP", "help": "NEED HELP", "test": "TEST"}
KINDS = {word: kind for kind, word in WORDS.items()}
# Labels that only say what a message is about. It is an ordinary one in every other way: it can
# answer somebody, and says nothing about whether its writer is well.
NOTES = {
    "can": "CAN HELP",
    "way": "ON MY WAY",
    "meet": "MEET HERE",
    "ask": "QUESTION",
    "news": "UPDATE",
}
CHECK_IN = re.compile(r"(OK|HEADS UP|NEED HELP|TEST) - ([^:]+)(?:: *(.*))?", re.DOTALL)
DAY = 24 * 3600
PRACTISE_EVERY = 30  # days, until the owner chooses something else
ANSWER_WITHIN = DAY  # a later message is probably about something else
HELP_FOR = 7 * DAY  # after this, an old call for help is history
ACTIVE_FOR = 2 * DAY  # a real check-in puts practice reminders aside for this long


def read_check_in(text: str) -> tuple[str, str] | None:
    """The kind of check-in and who signed it, if it is one."""
    found = CHECK_IN.fullmatch(text.strip())
    return (KINDS[found[1]], found[2].strip()) if found else None


class Emergency:
    def __init__(self, chat: ChatService):
        self.chat = chat
        self.db = chat.db

    # Settings

    def _target(self, id: str | None = None) -> dict | None:
        """Who the check-ins go to: a group, a channel or one person. Or another one, for
        just one message."""
        id = id or self.db.get("emergency_target") or ""
        saved = self.db.conversation(id)
        if saved:
            found = self.chat.describe(saved)
        else:
            person = self.db.contact(id.removeprefix("dm-"))
            if not person:
                return None
            found = {"id": id, "title": person["name"], "kind": "dm", "channel_kind": None}
            found |= {"limit": 160, "can_send": person["type"] == 1}
        keep = ("id", "title", "kind", "channel_kind", "limit", "can_send")
        return {key: found[key] for key in keep}

    def configure(self, target: str | None, days: int | None) -> None:
        if target is not None:
            before = self.db.get("emergency_target") or ""
            self.db.set("emergency_target", target)
            found = self._target()
            if not found or not found["can_send"]:
                self.db.set("emergency_target", before)
                raise Refused("not_found", "You cannot write to them. Choose someone else.", 404)
        if days is not None:
            self.db.set("emergency_days", str(days))
            self.db.set("emergency_asked", str(int(time.time())))  # "in 2 weeks", from now

    # Checking in

    def check_in(
        self, kind: str, name: str, note: str, client_id: str, to: str | None = None
    ) -> dict:
        target = self._target(to)
        if not target:
            raise Refused("no_target", "First choose who your check-ins go to.", 409)
        name = " ".join(name.replace(":", " ").split())
        # Several people may share the radio, and say who they are. They need not.
        name = name or " ".join(self.chat.name.replace(":", " ").split())
        note = " ".join(note.split())
        text = f"{(WORDS | NOTES)[kind]} - {name}" + (f": {note}" if note else "")
        return self.chat.send(target["id"], client_id, text)

    # What is known

    def _answer(self, message: dict) -> dict | None:
        """The first sign that it arrived: their radio confirmed it, or someone wrote back."""
        if message["status"] == "delivered":
            title = self.db.conversation(message["conversation_id"])["title"]
            return {"how": "delivered", "by": title, "at": message["delivered_at"]}
        if not message["sent_at"]:
            return None
        practice = read_check_in(message["text"])[0] == "test"
        latest = message["sent_at"] + ANSWER_WITHIN
        for reply in self.db.replies(message, latest):
            person = self._writer(reply)
            checked = read_check_in(reply["text"])
            # Someone's own check-in says nothing about ours: they may be calling for help
            # too. Only "OK" may answer a practice.
            if person and (not checked or (practice and checked[0] == "ok")):
                return {"how": "wrote", "by": person, "at": reply["created_at"]}
        return None

    def _writer(self, message: dict) -> str | None:
        """None if nobody can tell, or if it carries this radio's own name."""
        if message["conversation_id"].startswith("dm-"):
            return self.db.conversation(message["conversation_id"])["title"]
        name = message["sender_name"]
        return name if name != self.chat.name else None

    def _outcome(self, message: dict) -> dict:
        answer = self._answer(message)
        if answer:
            status = "answered"
        elif message["status"] in ("queued", "sending", "failed"):
            status = message["status"]
        else:
            late = time.time() - (message["sent_at"] or message["created_at"]) > ANSWER_WITHIN
            status = "unanswered" if late else "waiting"
        chat = self.db.conversation(message["conversation_id"])["title"]
        kept = {key: message[key] for key in ("id", "text", "created_at", "conversation_id")}
        return {**kept, "to": chat, "status": status, "answer": answer}

    def _practice(self) -> dict:
        # A practice with another circle says nothing about this one.
        target = self.db.get("emergency_target")
        tries = self.db.sent_starting_with("TEST - ")
        tries = [m for m in tries if not target or m["conversation_id"] == target]
        days = int(self.db.get("emergency_days") or PRACTISE_EVERY)
        success = None
        for message in tries:
            answer = self._answer(message)
            if answer:
                success = answer
                break
        asked = int(self.db.get("emergency_asked") or 0)
        since = max(success["at"] if success else 0, asked)
        remind_at = since + days * DAY if since else None
        return {
            "days": days,
            "last_try": self._outcome(tries[0]) if tries else None,
            "last_success": success,
            "remind_at": remind_at,
            "due": not remind_at or time.time() > remind_at,
        }

    def _people(self, target: dict) -> list[dict]:
        """The latest from everyone who wrote there, calls for help first."""
        people: dict[str, dict] = {}
        settled = set()
        for message in self.db.latest_incoming(target["id"], 500):  # the newest first
            writer = self._writer(message)
            if not writer:
                continue
            checked = read_check_in(message["text"])
            if writer not in people:
                people[writer] = {
                    "name": writer,
                    "text": message["text"],
                    "at": message["created_at"],
                    "kind": checked[0] if checked else None,
                    "help": None,
                }
            if not checked or checked[0] in ("test", "heads"):
                continue  # a warning does not say that they are fine now
            # One radio can serve a household, so only the same person can say they are OK now.
            person = (writer, checked[1].casefold())
            recent = time.time() - message["created_at"] < HELP_FOR
            if person not in settled and checked[0] == "help" and recent:
                people[writer]["help"] = people[writer]["help"] or {
                    "text": message["text"],
                    "at": message["created_at"],
                }
            settled.add(person)
        return sorted(people.values(), key=lambda p: (p["help"] is None, -p["at"]))

    def overview(self) -> dict:
        target = self._target()
        people = self._people(target) if target else []
        mine = None
        if target:
            for message in self.db.sent_in(target["id"], 100):
                checked = read_check_in(message["text"])
                if checked and checked[0] != "test":
                    mine = self._outcome(message)
                    break
        latest = [mine["created_at"]] if mine else []
        latest += [p["at"] for p in people if p["kind"] in ("ok", "heads", "help") or p["help"]]
        return {
            "target": target,
            "words": WORDS | NOTES,
            "mine": mine,
            "people": people,
            "practice": self._practice(),
            "active": bool(latest) and time.time() - max(latest) < ACTIVE_FOR,
        }
