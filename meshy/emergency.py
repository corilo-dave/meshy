"""Check-ins for an emergency, and practising them.

A check-in is an ordinary message with a label (signs.py), so people using other
MeshCore apps can read it, and write one by hand. Nothing here proves who wrote it.
"""

import json
import time

from . import circle, signs
from .service import ChatService, Refused

KINDS = ("ok", "heads", "help", "test")  # any other label only says what a message is about
DAY = 24 * 3600
PRACTISE_EVERY = 30  # days, until the owner chooses something else
ANSWER_WITHIN = DAY  # a later message is probably about something else
HELP_FOR = 7 * DAY  # after this, an old call for help is history
TOGETHER = 600  # seconds in which the same words went to the whole circle
ACTIVE_FOR = 2 * DAY  # a real check-in puts practice reminders aside for this long


def read_check_in(text: str) -> tuple[str, str] | None:
    """The kind of check-in and who wrote it, if it is one. "" if that is only the radio."""
    found = signs.read(text)
    return found if found and found[0] in KINDS else None


class Emergency:
    def __init__(self, chat: ChatService):
        self.chat = chat
        self.db = chat.db

    # Settings

    def configure(
        self, ids: list[str] | None, days: int | None = None, decline: str | None = None
    ) -> None:
        if ids is not None:
            if len(set(ids)) > circle.MOST:
                raise Refused("too_many", f"A circle has at most {circle.MOST} groups and people.")
            if not all(circle.find(self.chat, id) for id in ids):
                text = "Only private groups and your contacts can be in your circle."
                raise Refused("not_found", text, 404)
            circle.save(self.chat, ids)
        if decline:  # somebody counts on this home, and the owner does not want to add them
            before = (self.db.get("circle_declined") or "").split()
            self.db.set("circle_declined", " ".join(dict.fromkeys([*before, decline])))
        if days is not None:
            self.db.set("emergency_days", str(days))
            self.db.set("emergency_asked", str(int(time.time())))  # "in 2 weeks", from now

    # Checking in

    def send(self, client_id: str, text: str, to: str | None = None) -> list[dict]:
        """The same words to every group and person of the circle, or to one of them."""
        nodes = [n for n in circle.members(self.chat) if to in (None, n["id"])]
        if not nodes:
            raise Refused("no_target", "First choose who is in your circle.", 409)
        over = len(text.encode()) - min(node["limit"] for node in nodes)
        if over > 0:  # before anything goes out
            raise Refused("too_long", f"The message is {over} bytes too long for the radio.")
        sent = {n["id"]: self.chat.send(n["id"], f"{client_id} {n['id']}", text) for n in nodes}
        # The page shows who got the last one, and other messages in those chats do not count.
        before = json.loads(self.db.get("circle_sent") or "{}") if to else {}
        self.db.set("circle_sent", json.dumps(before | {id: m["id"] for id, m in sent.items()}))
        return list(sent.values())

    def check_in(
        self, kind: str, name: str, note: str, client_id: str, to: str | None = None
    ) -> list[dict]:
        # Several people may share the radio, and say who they are. They need not.
        name = " ".join(name.translate(str.maketrans(":()", "   ")).split())
        name = "" if name == self.chat.name else name
        return self.send(client_id, signs.write(kind, name, " ".join(note.split())), to)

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

    @staticmethod
    def _together(outcomes: list[dict]) -> dict | None:
        """What became of a message to the whole circle. It is answered once every group and
        person answered, and one answer is enough for a group."""
        if not outcomes:
            return None
        newest = max(outcomes, key=lambda one: one["created_at"])
        open_ = {one["status"] for one in outcomes if not one["answer"]}
        order = ("waiting", "sending", "queued", "unanswered", "failed")
        last = max((o["answer"] for o in outcomes if o["answer"]), key=lambda a: a["at"], default=0)
        return {
            "text": newest["text"],
            "created_at": newest["created_at"],
            "status": next((status for status in order if status in open_), "answered"),
            "answer": last if not open_ else None,
            "parts": outcomes,
        }

    def _practice(self, nodes: list[dict]) -> dict:
        """For each group and person: a practice with one says nothing about the others."""
        tries = [m for m in self.db.sent_labelled(signs.TEST) if read_check_in(m["text"])]
        days = int(self.db.get("emergency_days") or PRACTISE_EVERY)
        parts = []
        for node in nodes:
            there = [m for m in tries if m["conversation_id"] == node["id"]]
            answers = (self._answer(message) for message in there)
            parts.append(
                {
                    "id": node["id"],
                    "title": node["title"],
                    "last_try": self._outcome(there[0]) if there else None,
                    "last_success": next((answer for answer in answers if answer), None),
                }
            )
        worked = [part["last_success"] for part in parts]
        success = min(worked, key=lambda one: one["at"]) if worked and all(worked) else None
        asked = int(self.db.get("emergency_asked") or 0)
        since = max(success["at"] if success else 0, asked)
        remind_at = since + days * DAY if since else None
        return {
            "days": days,
            "parts": parts,
            "last_try": self._together([p["last_try"] for p in parts if p["last_try"]]),
            "last_success": success,
            "remind_at": remind_at,
            "due": not remind_at or time.time() > remind_at,
        }

    def _people(self, nodes: list[dict]) -> list[dict]:
        """The latest from everyone who wrote in the circle, calls for help first. Somebody who
        is in it twice, by a group and in person, is one person here."""
        found = []
        for node in nodes:
            radio = None
            if node["kind"] == "dm":
                radio = self.db.contact(node["id"].removeprefix("dm-"))[
                    "name"
                ]  # not what we call them
            for message in self.db.latest_incoming(node["id"], 500):
                if writer := self._writer(message):
                    found.append((message, writer, radio or writer))
        people: dict[str, dict] = {}
        settled = set()
        for message, writer, radio in sorted(found, key=lambda one: -one[0]["id"]):
            checked = read_check_in(message["text"])
            if radio not in people:
                people[radio] = {
                    "name": writer,
                    "text": message["text"],
                    "at": message["created_at"],
                    "conversation_id": message["conversation_id"],
                    "kind": checked[0] if checked else None,
                    "help": None,
                }
            if not checked or checked[0] in ("test", "heads"):
                continue  # a warning does not say that they are fine now
            # One radio can serve a household, so only the same person can say they are OK now.
            person = (radio, (checked[1] or radio).casefold())
            recent = time.time() - message["created_at"] < HELP_FOR
            if person not in settled and checked[0] == "help" and recent:
                people[radio]["help"] = people[radio]["help"] or {
                    "text": message["text"],
                    "at": message["created_at"],
                    "conversation_id": message["conversation_id"],
                }
            settled.add(person)
        return sorted(people.values(), key=lambda p: (p["help"] is None, -p["at"]))

    def _mine(self, nodes: list[dict]) -> dict | None:
        """Our last check-in, everywhere it went."""
        sent = []
        for node in nodes:
            for message in self.db.sent_in(node["id"], 100):
                checked = read_check_in(message["text"])
                if checked and checked[0] != "test":
                    sent.append(message)
        if not sent:
            return None
        newest = max(sent, key=lambda m: m["id"])
        same: dict[str, dict] = {}
        for message in sent:
            near = newest["created_at"] - message["created_at"] < TOGETHER
            if near and message["text"] == newest["text"]:
                same.setdefault(message["conversation_id"], message)
        return self._together([self._outcome(message) for message in same.values()])

    def overview(self) -> dict:
        nodes = circle.members(self.chat)
        people = self._people(nodes)
        mine = self._mine(nodes)
        latest = [mine["created_at"]] if mine else []
        latest += [p["at"] for p in people if p["kind"] in ("ok", "heads", "help") or p["help"]]
        return {
            "circle": nodes,
            "mine": mine,
            "people": people,
            "practice": self._practice(nodes),
            "active": bool(latest) and time.time() - max(latest) < ACTIVE_FOR,
        }
