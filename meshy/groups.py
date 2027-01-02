"""Who is in a private group, as far as anyone can tell.

MeshCore has no member list: a group is only a name and a key. So this keeps three
kinds of fact apart: what the owner did (invites), what the owner said (marks and
matches), and what was heard (names, which anyone can make up). None of them may
change a contact, or who a message is shown as coming from.
"""

import json
import time
from types import EllipsisType

from . import circle, receipts, signs
from .service import ChatService, Refused

ASKED_FOR = 3 * 24 * 3600  # seconds in which one still waits for people to say that they got it

LATELY = 60 * 24 * 3600  # seconds after which a sign that somebody counts on us is history


class Groups:
    def __init__(self, chat: ChatService):
        self.chat = chat
        self.db = chat.db

    def _changed(self, id: str) -> None:
        self.chat.publish("group", {"id": id})

    def _contact(self, key: str) -> dict:
        person = self.db.contact(key)
        if not person or person["type"] != 1:
            raise Refused("not_found", "That person is not in your contacts.", 404)
        return person

    def invite(self, id: str, key: str, how: str, client_id: str | None = None) -> dict:
        """Send someone an invite, or note that they were shown the group's code."""
        group = self.chat.describe(self.chat.private_group(id))
        person = self._contact(key)
        if how == "qr":
            self.db.save_invited(id, person, "qr")
            self._changed(id)
            return {"message": None, "conversation": None}
        if not client_id:
            raise Refused("invalid", "That request is not valid.", 422)
        message = self.db.message_by_client(client_id)
        if not message:
            if not group["invite_fits"]:
                text = "This group’s name makes the link too long to send. Show the QR code."
                raise Refused("too_long", text)
            message = self.chat.send_invite(id, group["title"], person, client_id)
        chat = self.chat.conversation(message["conversation_id"])
        return {"message": message, "conversation": chat}

    def people(self, id: str) -> dict:
        self.chat.private_group(id)
        contacts = {person["public_key"]: person for person in self.db.people()}
        matches = self.db.matches(id)
        names = {row["name"] for row in self.db.names_heard(id)}
        invited = [self._invited(row, contacts, matches) for row in self.db.invited(id)]
        for person in invited:
            person["seen"] = self._seen(person, contacts, names)
        return {
            "id": id,
            "you": self.chat.name,
            "invited": invited,
            "heard": [
                {
                    **self._heard(row, contacts, matches),
                    "writers": self.chat.writers.there(id, row["name"]),
                }
                for row in self.db.names_heard(id)
            ],
        }

    def circles(self) -> dict:
        """Every private group as a circle: who is in it, who got our latest message there, and
        what is new. "in" means that they were heard there, or that the owner said so. Somebody
        who was only invited may never have come, so nobody has to wait for them. "mine" has the
        groups and people of the owner's own circle, with the last message to all of it."""
        found = {
            group["id"]: self._circle(self.chat.describe(group))
            for group in self.db.conversations()
            if group["channel_kind"] == "private" and group["active"]
        }
        nodes = circle.members(self.chat)
        sent = self._sent_to_circle(nodes)
        mine = []
        for node in nodes:
            message = sent.get(node["id"]) if len(nodes) > 1 else self._asked(node["id"])
            if node["kind"] == "dm":
                mine.append(self._one_person(node, message))
            else:
                mine.append(self._circle(self.chat.conversation(node["id"]), message))
        asks = self._asks(nodes, found)
        return {
            "groups": list(found.values()),
            "mine": mine,
            "asks": asks,
            "wrote": self._wrote(nodes),
        }

    def _wrote(self, nodes: list[dict]) -> list[dict]:
        """What people in the circle wrote to us lately, the newest first, with what we answered.
        A call for help, or whatever plays a sound, is only answered by "Got it": a later message
        of ours may have been about something else."""
        found = []
        for node in nodes:
            id, read_to = node["id"], self.db.read_to(node["id"])
            sent = [m["id"] for m in self.db.sent_in(id, 20) if self._is_reply(m)]
            latest = [
                m
                for m in self.db.latest_incoming(id, 30)
                if receipts.can_be_confirmed(m) and time.time() - m["created_at"] < ASKED_FOR
            ]
            for message in receipts.annotate(self.db, id, latest, False):
                label = signs.parse(message["text"])
                urgent = bool(label and (label[0] == "help" or label[2]))
                found.append(
                    {
                        "id": message["id"],
                        "conversation_id": id,
                        "title": node["title"],
                        "sender": message["sender_name"] or "",
                        "text": message["text"],
                        "at": message["created_at"],
                        "unread": message["id"] > read_to,
                        "urgent": urgent,
                        "i_got": message["i_got"],
                        "replied": not urgent and message["id"] < max(sent, default=0),
                    }
                )
        return sorted(found, key=lambda m: (-m["at"], -m["id"]))[:30]

    @staticmethod
    def _is_reply(message: dict) -> bool:
        label = signs.parse(message["text"])
        return receipts.can_be_confirmed(message) and not (label and label[0] == "test")

    def _sent_to_circle(self, nodes: list[dict]) -> dict[str, dict]:
        sent = json.loads(self.db.get("circle_sent") or "{}")
        found = {}
        for node in nodes:
            message = self.db.message(sent.get(node["id"]))
            if message and time.time() - message["created_at"] < ASKED_FOR:
                found[node["id"]] = receipts.annotate(self.db, node["id"], [message], False)[0]
        return found

    # Who counts on this home

    def _counting(self, id: str) -> dict[str, int]:
        """Who showed that this chat is in their circle, by the name of their radio, and when. A
        practice and an alarm only go to one's circle, and "Got it" can say so. It is a hint: it
        may have changed since, and whoever never showed it may still have us in theirs."""
        found: dict[str, int] = {}
        for message in self.db.maybe_counting(id):
            label = signs.parse(message["text"])
            if receipts.counts(message["text"]) or (label and (label[0] == "test" or label[2])):
                found.setdefault(message["sender_name"] or "", message["created_at"])
        return found

    def _asks(self, nodes: list[dict], groups: dict[str, dict]) -> list[dict]:
        """Groups and people that have us in their circle and are not in ours, so that their
        alarm would stay silent here. Meshy only says so, and never adds anybody by itself."""
        if not nodes:
            return []  # then everybody's alarm sounds
        ours = {node["id"] for node in nodes} | set((self.db.get("circle_declined") or "").split())
        since = time.time() - LATELY
        keys, _ = self._belonging()
        asks = []
        for group in groups.values():
            if group["id"] in ours:
                continue
            who = {n: at for n, at in self._counting(group["id"]).items() if at > since}
            who.pop(self.chat.name, None)
            if who:
                facts = {"id": group["id"], "title": group["title"], "kind": "channel"}
                asks.append({**facts, "who": list(who), "at": max(who.values())})
        for chat in self.db.conversations():
            key = chat["public_key"]
            if chat["kind"] != "dm" or chat["id"] in ours or key in keys:
                continue
            at = max(self._counting(chat["id"]).values(), default=0)
            if at > since and circle.find(self.chat, chat["id"]):
                facts = {"id": chat["id"], "title": chat["title"], "kind": "dm"}
                asks.append({**facts, "who": [chat["title"]], "at": at})
        return asks

    def _belonging(self) -> tuple[set[str], set[str]]:
        """Everybody in our circle, in person or by a group: their keys and radio names."""
        keys, names = set(), set()
        for node in circle.members(self.chat):
            if node["kind"] == "dm":
                key = node["id"].removeprefix("dm-")
                keys.add(key)
                names.add(self.db.contact(key)["name"])
                continue
            for person in self._members(node["id"]):
                if person["in"]:
                    names |= person["names"]
                    keys |= {person["public_key"]} - {None}
        return keys, names

    def in_my_circle(self, conversation: dict, message: dict) -> bool:
        """Whether an alarm is for this home: it comes from somebody in our circle, in person or
        by a group, through a group or in private. That it reached us shows that we are in
        theirs. A home that has not chosen a circle yet hears its private groups and contacts,
        and nobody ever hears an open channel."""
        private = conversation["channel_kind"] == "private"
        if conversation["kind"] != "dm" and not private:
            return False
        nodes = circle.members(self.chat)
        if not nodes or conversation["id"] in [node["id"] for node in nodes]:
            return True
        keys, names = self._belonging()
        if private:
            return message["sender_name"] in names
        return conversation["public_key"] in keys

    def radio_of(self, conversation: dict, message: dict) -> str:
        """The name of the sender's radio, the same in private and in a group."""
        contact = self.db.contact(conversation["public_key"] or "")
        return contact["name"] if contact else message["sender_name"] or ""

    def _one_person(self, node: dict, message: dict | None) -> dict:
        """Their radio confirms a message by itself. "seen" is when they pressed "Got it", too."""
        chat = self.db.conversation(node["id"])  # none before the first message
        seen = bool(message) and bool(message["got"])
        got = seen or (bool(message) and message["status"] == "delivered")
        key = node["id"].removeprefix("dm-")
        at = max(self._counting(node["id"]).values(), default=None)
        one = {"public_key": key, "name": node["title"], "in": True, "got": got, "seen": seen}
        return {
            "id": node["id"],
            "title": node["title"],
            "can_send": True,
            "unread": chat["unread"] if chat else 0,
            "mentioned_at": None,
            "message": self._short(message),
            "people": [{**one, "counts_at": at}],
        }

    @staticmethod
    def _short(message: dict | None) -> dict | None:
        return message and {
            "text": message["text"],
            "at": message["created_at"],
            "status": message["status"],
        }

    def _members(self, id: str) -> list[dict]:
        found = self.people(id)
        people: dict[str, dict] = {}
        for one in found["invited"]:
            names = {one["radio_name"], *one["matched"]} if one["seen"] else set()
            key = one["public_key"]
            people[key] = {"public_key": key, "name": one["name"], "in": bool(one["seen"])}
            people[key]["names"] = names
        for one in found["heard"]:
            if one["yours"]:
                continue
            known = one["match"] or one["maybe"]
            id = known["public_key"] if known else one["name"]
            start = {"public_key": known and known["public_key"], "names": set()}
            person = people.setdefault(id, {**start, "name": known["name"] if known else id})
            person["in"] = True
            person["names"].add(one["name"])
        # Everybody keeps their place, whoever wrote last.
        return sorted(people.values(), key=lambda p: p["name"].casefold())

    def _circle(self, group: dict, message: dict | None | EllipsisType = ...) -> dict:
        if message is ...:
            message = self._asked(group["id"])
        counting = self._counting(group["id"])
        got = set(message["got"]) if message else set()
        new = self.db.latest_incoming(group["id"], group["unread"]) if group["unread"] else []
        called = [m["created_at"] for m in new if f"@[{self.chat.name}]" in m["text"]]
        return {
            "id": group["id"],
            "title": group["title"],
            "can_send": group["can_send"],
            "unread": group["unread"],
            "mentioned_at": max(called, default=None),
            "message": self._short(message),
            "people": [
                {key: person[key] for key in ("public_key", "name", "in")}
                | {
                    "got": bool(got & person["names"]),
                    "counts_at": max((counting.get(n, 0) for n in person["names"]), default=0)
                    or None,
                }
                for person in self._members(group["id"])
            ],
        }

    def _asked(self, id: str) -> dict | None:
        """Our latest message there that somebody can confirm."""
        for message in self.db.sent_in(id, 20):
            if receipts.can_be_confirmed(message):
                fresh = time.time() - message["created_at"] < ASKED_FOR
                return receipts.annotate(self.db, id, [message], False)[0] if fresh else None
        return None

    def _invited(self, row: dict, contacts: dict, matches: list[dict]) -> dict:
        known = contacts.get(row["public_key"])
        message = self.db.message(row["message_id"])
        return {
            "public_key": row["public_key"],
            "name": known["name"] if known else row["name"],
            "radio_name": known["radio_name"] if known else row["radio_name"],
            "contact": known is not None,
            "how": row["how"],
            "invited_at": row["invited_at"],
            "status": message["status"] if message else None,
            "marked_at": row["marked_at"],
            "matched": [m["sender_name"] for m in matches if m["public_key"] == row["public_key"]],
            "last_heard": known["last_heard"] if known else None,
            "hops": known["hops"] if known else None,
            "shares_position": bool(known) and known["lat"] is not None,
        }

    def of_person(self, key: str) -> list[dict]:
        """Our private groups, with what is known about this contact in each. `state` is "in" if
        the owner said so, "name" if somebody writes there under their radio's name, "invited" if
        nothing shows that they came, and None if we know of nothing."""
        self._contact(key)
        found = []
        for group in self.db.conversations():
            if group["channel_kind"] != "private" or not group["active"]:
                continue
            people = self.people(group["id"])
            invited = next((p for p in people["invited"] if p["public_key"] == key), None)
            state, at = None, None
            if invited:
                state = {"marked": "in", "matched": "in", "name": "name"}.get(invited["seen"])
                state, at = state or "invited", invited["invited_at"]
            for name in people["heard"]:  # also someone whom another person invited
                if name["match"] and name["match"]["public_key"] == key:
                    state = "in"
                elif name["maybe"] and name["maybe"]["public_key"] == key and state != "in":
                    state = "name"
            found.append({"id": group["id"], "title": group["title"], "state": state, "at": at})
        return found

    @staticmethod
    def _seen(person: dict, contacts: dict, names: set[str]) -> str | None:
        """Why we think that someone we invited came in. MeshCore never says, so None only means
        that nothing shows it: they may be reading along."""
        if person["marked_at"]:
            return "marked"
        if person["matched"]:
            return "matched"
        same = [p for p in contacts.values() if p["radio_name"] == person["radio_name"]]
        return "name" if person["radio_name"] in names and len(same) == 1 else None

    def _heard(self, row: dict, contacts: dict, matches: list[dict]) -> dict:
        yours = row["name"] == self.chat.name
        match = next((m for m in matches if m["sender_name"] == row["name"]), None)
        same = [p for p in contacts.values() if p["radio_name"] == row["name"]]
        # Only offered. The same name proves nothing, so the owner has to say yes.
        maybe = same[0] if len(same) == 1 and not match and not yours else None
        return {
            **row,
            "yours": yours,
            "match": match and {"public_key": match["public_key"], "name": match["name"]},
            "maybe": maybe and {"public_key": maybe["public_key"], "name": maybe["name"]},
        }

    def mark(self, id: str, key: str, marked: bool) -> None:
        self._change_invited(id, key, lambda: self.db.mark_invited(id, key, marked))

    def forget(self, id: str, key: str) -> None:
        """Remove the owner's note. The person can still read the group."""
        self._change_invited(id, key, lambda: self.db.forget_invited(id, key))

    def _change_invited(self, id: str, key: str, change) -> None:
        self.chat.private_group(id)
        if key not in [row["public_key"] for row in self.db.invited(id)]:
            raise Refused("not_found", "That person is not on this list.", 404)
        change()
        self._changed(id)

    def match(self, id: str, name: str, key: str) -> None:
        """Note that a name heard here is a certain contact. An empty key undoes it."""
        self.chat.private_group(id)
        if name not in [row["name"] for row in self.db.names_heard(id)]:
            raise Refused("not_found", "That name has not been heard here.", 404)
        if key:
            self._contact(key)
        self.db.set_match(id, name, key)
        self._changed(id)
