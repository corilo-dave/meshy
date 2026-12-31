"""Who is in a private group, as far as anyone can tell.

MeshCore has no member list: a group is only a name and a key. So this keeps three
kinds of fact apart: what the owner did (invites), what the owner said (marks and
matches), and what was heard (names, which anyone can make up). None of them may
change a contact, or who a message is shown as coming from.
"""

import time

from . import receipts
from .service import ChatService, Refused

ASKED_FOR = 3 * 24 * 3600  # seconds in which one still waits for people to say that they got it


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
            "heard": [self._heard(row, contacts, matches) for row in self.db.names_heard(id)],
        }

    def circles(self) -> list[dict]:
        """Every private group as a circle: who is in it, who got our latest message there, and
        what is new. The owner's own circle can also be one person. "in" means that they were
        heard there, or that the owner said so. Somebody who was only invited may never have
        come, so nobody has to wait for them."""
        groups = [
            self._circle(self.chat.describe(group))
            for group in self.db.conversations()
            if group["channel_kind"] == "private" and group["active"]
        ]
        target = self.db.get("emergency_target") or ""
        person = target.startswith("dm-") and self.db.contact(target.removeprefix("dm-"))
        return [self._circle_of_one(target, person), *groups] if person else groups

    def in_my_circle(self, conversation: dict) -> bool:
        """Whether an alarm that comes in there is for this home: from the chat that is its
        circle, or in private from somebody who belongs to that group. A home that has not
        chosen a circle yet hears its private groups and contacts, and never strangers."""
        target = self.db.get("emergency_target") or ""
        if conversation["id"] == target:
            return True
        chosen = self.db.conversation(target)
        if not (chosen and chosen["active"]) and not target.startswith("dm-"):
            return conversation["kind"] == "dm" or conversation["channel_kind"] == "private"
        if conversation["kind"] != "dm" or not chosen or chosen["channel_kind"] != "private":
            return False
        key = conversation["id"].removeprefix("dm-")
        people = self._circle(self.chat.describe(chosen))["people"]
        return any(p["in"] and p["public_key"] == key for p in people)

    def _circle_of_one(self, id: str, person: dict) -> dict:
        """Their radio confirms a message by itself, so nobody has to press "Got it"."""
        chat = self.db.conversation(id)  # none before the first message
        message = self._asked(id) if chat else None
        got = bool(message) and (message["status"] == "delivered" or bool(message["got"]))
        one = {"public_key": person["public_key"], "name": person["name"], "in": True, "got": got}
        return {
            "id": id,
            "title": person["name"],
            "can_send": True,
            "unread": chat["unread"] if chat else 0,
            "mentioned_at": None,
            "message": self._short(message),
            "people": [one],
        }

    @staticmethod
    def _short(message: dict | None) -> dict | None:
        return message and {
            "text": message["text"],
            "at": message["created_at"],
            "status": message["status"],
        }

    def _circle(self, group: dict) -> dict:
        found = self.people(group["id"])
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
        message = self._asked(group["id"])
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
                | {"got": bool(got & person["names"])}
                # Everybody keeps their place, whoever wrote last.
                for person in sorted(people.values(), key=lambda p: p["name"].casefold())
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
