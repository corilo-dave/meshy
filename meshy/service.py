"""The chat rules: receiving, sending, retries, channels and unread counts."""

import asyncio
import hashlib
import json
import logging
import re
import secrets
import time
from collections import deque
from collections.abc import Callable
from dataclasses import asdict

from . import bulletins, circle, receipts, regions, replies
from .automatic import Automatic
from .cards import LINK, BadLink, ChannelLink, channel_link, read_link, short_name
from .checks import Checks
from .db import Database
from .devices import KINDS, REPEATER, ROOM, ROOM_TEXT_BYTES, SENSOR, Devices
from .errors import Refused
from .nearby import Nearby, hashtag_secret
from .radio import (
    Contact,
    Echo,
    GroupPacket,
    Heard,
    Incoming,
    Radio,
    RadioError,
    RadioFull,
    RadioInfo,
    RadioLost,
    RadioSilent,
    trouble,
)
from .writers import Writers

log = logging.getLogger("meshy")

TEXT_BYTES = 160
TELEMETRY_HOURS = 6  # on the map
ECHO_TIME = 180  # seconds in which a repeater can still pass on a private message
CHANNEL_NAME_BYTES = 31
PUBLIC_SECRET = bytes.fromhex("8b3387e9c5cdea6ac9e5edbaa115cd72")


def channel_id(secret: bytes) -> str:
    return f"ch-{hashlib.sha256(secret).hexdigest()[:16]}"


def hashtag_name(name: str) -> str:
    name = "#" + name.strip().lstrip("#")
    if name == "#" or not name.isprintable() or any(c.isspace() for c in name):
        raise Refused("bad_name", "Give the channel a name without spaces.")
    if len(name.encode()) > CHANNEL_NAME_BYTES:
        raise Refused("bad_name", "That name is too long for the radio.")
    return name


def radio_change(change: str, values: dict, info: RadioInfo | None) -> tuple[str, tuple]:
    """The command for one setting of a radio, once it is certain that it makes sense."""
    if change == "name":
        name = values["name"].strip()
        if not name or not name.isprintable() or ":" in name:
            raise Refused("bad_name", "Give it a name, without a colon.")
        if len(name.encode()) > 31:
            raise Refused("bad_name", "That name is too long for the radio.")
        return "set_name", (name,)
    if change == "position":
        return "set_position", (values["lat"], values["lon"], values["share"])
    if change == "power":
        most = (info.max_power if info else 0) or 22
        if not 1 <= values["power"] <= most:
            raise Refused("bad_power", f"This radio takes 1 to {most} dBm.")
        return "set_power", (values["power"],)
    if change == "adding":
        return "set_manual_add", (values["manual"], values.get("adds"), values.get("hops"))
    region = regions.find(values["region"])
    if not region:
        raise Refused("bad_region", "Meshy does not know that region.")
    return "set_region", (region,)


def channel_kind(name: str, secret: bytes) -> str:
    if secret == PUBLIC_SECRET:
        return "public"
    if name.startswith("#") and secret == hashtag_secret(name):
        return "hashtag"
    return "private"


def take_invite(text: str) -> tuple[str, dict | None, str]:
    """The text to save, the group it invites the owner to if any, and that group's key.
    A private group's link is replaced, so that its key is not kept in the history."""
    invite = read_invite(text)
    if not invite or invite["kind"] != "private":
        return text, invite, ""
    key = read_link(text).key.lower()
    # The group's ID is always the same, so a repeat of this message is still recognised.
    return LINK.sub(f"meshcore://channel/{invite['group']}", text, count=1), invite, key


def read_invite(text: str) -> dict | None:
    try:
        link = read_link(text)
    except BadLink:
        return None
    if not isinstance(link, ChannelLink) or not re.fullmatch(r"[0-9a-fA-F]{32}", link.key):
        return None
    name, secret = link.name.strip(), bytes.fromhex(link.key)
    if not name or not name.isprintable() or len(name.encode()) > CHANNEL_NAME_BYTES:
        return None
    kind = channel_kind(name, secret)
    if secret == bytes(16) or (kind == "private" and name.startswith("#")):
        return None
    return {"group": channel_id(secret), "name": name, "kind": kind, "region": bool(link.region)}


class ChatService:
    # Seconds. Tests shorten these.
    pump_interval = 30.0
    battery_interval = 60.0
    contacts_interval = 10.0
    people_delay = 0.4  # so that a burst of news about people is told once
    read_retry_delay = 0.5
    report_interval = 60.0

    def __init__(self, db: Database, publish: Callable[[str, dict], None]):
        self.db = db
        self.publish = publish
        self.status, self.detail = "disconnected", ""
        self.stopping = False
        self.info: RadioInfo | None = None
        # Since this copy started, as Unix seconds
        self.heard_at: int | None = None
        self.heard_count = 0
        self.checked_at: int | None = None
        self.signals: deque[dict] = deque(maxlen=200)
        self.stats: dict | None = None
        self.nearby = Nearby(db)
        self.radio_chosen: Callable[[], bool] = lambda: True
        self.is_known_elsewhere: Callable[[str], bool] = lambda key: False
        self.country: Callable[[], str] = lambda: ""  # where the home is, such as "CA"
        self.alarm: Callable[[dict, dict], None] = lambda *_: None
        self._wake = asyncio.Event()
        self.contacts: list[Contact] = []  # as the radio last gave them
        self._telling: asyncio.TimerHandle | None = None
        self.devices = Devices(self)
        self.checks = Checks(self)
        self.writers = Writers(db)
        self.automatic = Automatic(self)
        self._radio: Radio | None = None
        self._lock = asyncio.Lock()  # one radio command at a time
        self._channel_lock = asyncio.Lock()  # one channel change at a time
        self.tasks: asyncio.TaskGroup | None = None
        self._senders: set[str] = set()
        self._recent_acks: dict[str, float] = {}
        self._ack_waiters: dict[int, asyncio.Event] = {}
        self._waiting = asyncio.Event()
        self._contacts_changed = asyncio.Event()
        self._lost = asyncio.Event()
        db.fail_unfinished()
        for message in db.raw_links():  # saved by an earlier version
            db.replace_link(message["id"], *take_invite(message["text"]))

    # Status

    @property
    def connected(self) -> bool:
        return self.status == "connected"

    def set_status(self, status: str, detail: str = "") -> None:
        self.status, self.detail = status, detail
        self.publish("radio", self.radio_state())

    def radio_state(self) -> dict:
        return {
            "status": self.status,
            "chosen": self.radio_chosen(),  # False until someone says which radio is theirs
            "detail": self.detail,
            "name": self.name,
            "public_key": self.db.get("radio_key") or "",
            "model": self.info.model if self.info else "",
            "version": self.info.version if self.info else "",
            "manual_add_contacts": bool(self.info and self.info.manual_add_contacts),
            "auto_adds": self.info.auto_adds if self.info else None,
            "auto_add_hops": self.info.auto_add_hops if self.info else None,
            "adding_kept": self.db.get("adding_kept") is not None,
            "now": int(time.time()),  # a phone's clock can differ from this PC's
            "heard_at": self.heard_at,
            "heard_count": self.heard_count,
            "checked_at": self.checked_at,
            "announced_at": int(self.db.get("announced_at") or 0) or None,
            "frequency": self.info.frequency if self.info else 0,
            "bandwidth": self.info.bandwidth if self.info else 0,
            "spreading": self.info.spreading if self.info else 0,
            "coding": self.info.coding if self.info else 0,
            "region_doubt": self.region_doubt(),
            "power": self.info.power if self.info else 0,
            "max_power": self.info.max_power if self.info else 0,
            "shares_position": bool(self.info and self.info.shares_position),
            "circle_checks": self.checks.allowed,
            "circle_checks_chosen": self.db.get("circle_checks") is not None,
            "answers": self.info.answers if self.info else 0,
            "backed_up": self.db.get("backup") is not None,
            "last_delivery": self.db.last_delivery(),
            "stats": self.stats,
            "position": self.info.position if self.info else None,
        }

    def _region_numbers(self) -> tuple:
        info = self.info
        return (info.frequency, info.bandwidth, info.spreading, info.coding) if info else (0,) * 4

    def region_doubt(self) -> str:
        """Why the region of the radio looks wrong (regions.py), until somebody says it is right."""
        numbers = self._region_numbers()
        if self.db.get("region_kept") == str(numbers):
            return ""
        return regions.doubt(*numbers, self.country())

    def keep_region(self) -> None:
        self.db.set("region_kept", str(self._region_numbers()))
        self.publish("radio", self.radio_state())

    def keep_adding(self) -> None:
        """Somebody wants the radio to add everyone it hears, so do not suggest otherwise."""
        self.db.set("adding_kept", "yes")
        self.publish("radio", self.radio_state())

    def _on_heard(self, heard: Heard) -> None:
        self.heard_at = int(time.time())
        self.heard_count += 1
        signal = {"at": self.heard_at, **asdict(heard)}
        self.signals.append(signal)
        self.publish("heard", {"signal": signal, "heard_count": self.heard_count})

    def _on_echo(self, echo: Echo) -> None:
        """A repeater passed on a message of ours: proof that it got out, at no airtime."""
        if echo.ends:
            to, sender = echo.ends
            if not (self.db.get("radio_key") or "").startswith(sender):
                return
            id = self.db.sent_lately_to(to, int(time.time()) - ECHO_TIME)
        else:
            name, _, text = echo.text.partition(": ")
            id = self.db.sent_to_channel(text, echo.timestamp) if name == self.name else None
        if id is not None and self.db.add_passed_on(id, echo.passed, echo.snr):
            self.publish("message_status", self.db.message(id))

    # “Got it”

    def _is_room(self, conversation: dict) -> bool:
        contact = self.db.contact(conversation["public_key"] or "")
        return bool(contact) and contact["type"] == ROOM

    def with_receipts(self, id: str, messages: list[dict]) -> list[dict]:
        """With who got each message, and what it answers."""
        receipts.annotate(self.db, id, messages, self._is_room(self.conversation(id)))
        return replies.annotate(self.db, messages, self.name)

    def messages_from(self, id: str, name: str) -> list[dict]:
        """The latest that somebody of this name wrote there."""
        self.conversation(id)
        own = name.casefold() == self.name.casefold()
        found = self.db.latest_from(id, name.strip(), own, None, 20)
        return [message for message in found if replies.is_post(message)][:5]

    def confirm(self, id: str, message_ids: list[int], client_id: str | None) -> dict:
        """Say in one message that a person here has seen all of these. Without a client_id it
        only shows the text."""
        conversation = self.conversation(id)
        messages = [self.db.message(one) for one in sorted(set(message_ids))]
        if not messages or not all(
            m
            and m["conversation_id"] == id
            and m["direction"] == "in"
            and receipts.can_be_confirmed(m)
            for m in messages
        ):
            raise Refused("not_found", "One of those cannot be confirmed.", 404)
        if len(messages) > receipts.MOST:
            raise Refused("too_many", f"At most {receipts.MOST} at once.")
        for message in messages:
            message["sender_name"] = self.db.signed_as(message)
        room = self._is_room(conversation)
        ours = id in [one["id"] for one in circle.members(self)]
        for names, tell in ((True, ours), (False, ours), (False, False)):
            text = receipts.write(messages, room, names, tell)
            if len(text.encode()) <= conversation["limit"]:
                break
        return self.send(id, client_id, text) if client_id else {"text": text}

    def _on_group_packet(self, packet: GroupPacket) -> None:
        if self.nearby.hear(packet.data, packet.joined):
            self.publish("nearby", {})

    def listen_for(self, name: str) -> dict:
        """Add a channel name to listen for."""
        self.nearby.listen_for(hashtag_name(name))
        return self.nearby.overview()

    def _on_found(self, person: Contact) -> None:
        if person.type == 1 and short_name(person.name):
            self.db.save_found(person)
            self.people_changed()
            return
        if person.type in (ROOM, SENSOR) and short_name(person.name):
            self.db.save_found(person)
            self.people_changed()
        if person.type in (2, 3):
            self.db.save_repeater(person)

    def people_changed(self) -> None:
        """Tells every page, with all that it needs, so that none has to ask. On a busy mesh this
        comes in bursts, so it waits a moment and then says it once."""
        if self._telling is None:
            loop = asyncio.get_running_loop()
            self._telling = loop.call_later(self.people_delay, self._tell_people)

    def _tell_people(self) -> None:
        self._telling = None
        if not self.stopping:  # or its database may be closed already
            news = {"people": self.people(), "conversations": self.conversations()}
            self.publish("people", news)

    def people(self) -> dict:
        readings = self.db.latest_of_all()
        contacts = self.db.people()
        writers = self.writers.by_radio(contacts)
        for p in contacts:
            key = p["public_key"]
            p["check"] = self.checks.of(key, readings.get(key, []))
            p["writers"] = writers.get(key, [])
        return {
            "contacts": contacts,
            "checked": self.checks.circle(),
            "found": self.db.found(),
            "devices": self.devices.overview(),
            "others": self.db.other_contacts(),
            "places": self.db.places(),
            "repeaters": self.db.repeaters(),
            "manageable": self.db.manageable(),
        }

    @property
    def name(self) -> str:
        return self.db.get("radio_name") or ""

    # Connection

    async def nap(self, seconds: float) -> None:
        """Between tries to connect. Ends early when another radio is chosen, and there is
        nothing to try before the first one is."""
        self._wake.clear()
        wait = seconds if self.radio_chosen() else None
        try:
            await asyncio.wait_for(self._wake.wait(), wait)
        except TimeoutError:
            pass

    def radio_changed(self) -> None:
        self._lost.set()  # ends the connection to the old one, if there is one
        self._wake.set()
        self.publish("radio", self.radio_state())

    async def command(self, name: str, *values):
        async with self._lock:
            if self._radio is None or self._lost.is_set():
                raise RadioLost("The connection to the radio was lost.")
            return await getattr(self._radio, name)(*values)

    def _on_event(self, kind: str, value) -> None:
        if kind == "ack":
            self._on_ack(value)
        elif kind == "waiting":
            self._waiting.set()
        elif kind == "contacts":
            self._contacts_changed.set()
        elif kind == "found":
            self._on_found(value)
        elif kind == "heard":
            self._on_heard(value)
        elif kind == "login":
            self.devices.on_login(value)
        elif kind == "telemetry":
            self.devices.on_telemetry(value)
        elif kind == "answer":
            self.devices.on_answer(value)
        elif kind == "echo":
            self._on_echo(value)
        elif kind == "group":
            self._on_group_packet(value)
        elif kind == "lost":
            self._lost.set()

    async def run_session(self, radio: Radio) -> None:
        """Use one connection until it is lost. Always ends by raising."""
        for flag in (self._waiting, self._contacts_changed, self._lost):
            flag.clear()
        self._recent_acks.clear()
        self._radio = radio
        try:
            info = await radio.connect(self._on_event)
            self._check_identity(info)
            self.info = info
            try:
                await self.command("set_time", int(time.time()))
            except RadioError:
                log.info("The radio's clock is ahead of this PC. Left as it is.")
            await self.refresh_contacts()
            await self._read_channels()
            await self._pump()
            async with asyncio.TaskGroup() as self.tasks:
                self.set_status("connected")
                log.info("Connected to %s.", info.name)
                self.checks.soon()
                for conversation in self.db.queued_conversations():
                    self._start_sender(conversation)
                self.tasks.create_task(self._watch_connection())
                self.tasks.create_task(self._keep_pumping())
                self.tasks.create_task(self._keep_contacts())
                self.tasks.create_task(self._check_battery())
                self.tasks.create_task(self._keep_reporting())
        except ExceptionGroup as group:
            expected = group.subgroup((RadioLost, RadioError))
            if not expected or len(expected.exceptions) != len(group.exceptions):
                raise  # a bug, so keep the whole traceback
            raise RadioLost(str(expected.exceptions[0])) from None
        finally:
            self.tasks = None
            self._radio = None
            self._senders.clear()
            self.devices.lost()
            for message in self.db.fail_unfinished():
                self._changed(message)

    def _check_identity(self, info: RadioInfo) -> None:
        if self.is_known_elsewhere(info.public_key):
            raise RadioError("Meshy knows this radio, and goes to its own messages.")
        owner = self.db.get("radio_key")
        if owner and owner != info.public_key:
            raise RadioError(
                f"This is a different radio ({info.name}). The history here belongs to"
                f" {self.name}. Add it as another radio."
            )
        self.db.set("radio_key", info.public_key)
        self.db.set("radio_name", info.name)

    async def _watch_connection(self) -> None:
        await self._lost.wait()
        raise RadioLost("The connection to the radio was lost.")

    async def _check_battery(self) -> None:
        failures = 0
        while True:
            # Older firmware has no statistics, so their failure means nothing.
            try:
                self.stats = await self.command("stats")
                self.publish("radio", self.radio_state())
            except RadioError:
                self.stats = None
            await asyncio.sleep(self.battery_interval)
            try:
                await self.command("battery")
                failures = 0
            except RadioError:
                failures += 1
                if failures == 2:
                    raise RadioLost("The radio stopped answering.") from None

    async def _keep_reporting(self) -> None:
        while True:
            await asyncio.sleep(self.report_interval)
            await self.automatic.run_due()

    # Receiving

    async def _keep_pumping(self) -> None:
        while True:
            try:
                await asyncio.wait_for(self._waiting.wait(), self.pump_interval)
            except TimeoutError:
                pass  # look anyway, in case a notice was missed
            await self._pump()

    async def _pump(self) -> None:
        """Read until the radio has no more messages."""
        self._waiting.clear()
        errors = 0
        while True:
            # Reading deletes the message from the radio, so once started, a read must
            # reach the database even if this task is being stopped.
            read = asyncio.create_task(self._read_one())
            try:
                more = await asyncio.shield(read)
                errors = 0
            except RadioError:
                errors += 1
                if errors > 5:
                    log.warning("Reading messages keeps failing. Trying again later.")
                    return
                await asyncio.sleep(self.read_retry_delay)
                continue
            except asyncio.CancelledError:
                await asyncio.gather(read, return_exceptions=True)
                raise
            if not more:
                self.checked_at = int(time.time())
                return

    async def _read_one(self) -> bool:
        message = await self.command("next_message")
        if message is None:
            return False
        self._save_incoming(message)
        return True

    def _save_incoming(self, message: Incoming) -> None:
        contact = self.db.contact_by_prefix(message.sender) if message.kind == "dm" else None
        kind = contact["type"] if contact else 1
        expected = 2 if kind == ROOM else 0
        if kind in (REPEATER, ROOM) and message.text_type == 1:
            self.devices.on_reply(contact["public_key"], message.text)
            return
        readable = kind in (1, ROOM, SENSOR) and message.text_type == expected
        if message.kind == "other" or not readable:
            log.warning(
                "Skipped a message that Meshy cannot show (%s, type %s). The radio let go of it.",
                message.kind,
                message.text_type,
            )
            return
        sender, text = "", message.text
        if message.kind == "dm":
            if contact:
                conversation = self.db.open_dm(contact)
            else:
                conversation = self.db.open_unknown_dm(message.sender)
                self._contacts_changed.set()
        else:
            channels = {c["channel_slot"]: c["id"] for c in self.db.active_channels()}
            if message.slot not in channels:
                log.warning("Skipped a message for unused channel slot %s", message.slot)
                return
            conversation = channels[message.slot]
            # The name is only text that the sender chose. Never match it to a contact.
            before, separator, after = text.partition(": ")
            if separator:
                sender, text = before, after
        invite = None
        if message.kind == "dm":
            text, invite, key = take_invite(text)
            if key:
                self.db.keep_key(invite["group"], key)
        saved = self.db.add_incoming(
            conversation,
            sender,
            text,
            message.timestamp,
            message.snr,
            message.hops,
            message.path,
            invite,
            message.author if kind == ROOM else "",
        )
        if saved:
            self.publish("message", self.with_receipts(conversation, [saved])[0])
            if saved["invite"]:
                self.publish("invites", {"invites": self.open_invites()})
            self.alarm(saved, self.db.conversation(conversation))
            if saved["service"]:
                self.publish("services", {})
            self.conversation_changed(conversation)
            if self.writers.read():
                self.people_changed()
            if sender:
                self.publish("group", {"id": conversation})  # a name was heard there

    async def refresh_contacts(self) -> None:
        self._contacts_changed.clear()
        self.contacts = await self.command("contacts")
        self.db.save_contacts(self.contacts)
        self.people_changed()

    async def _keep_contacts(self) -> None:
        while True:
            await self._contacts_changed.wait()
            try:
                await self.refresh_contacts()
                self.checks.soon()
            except RadioError:
                log.warning("Could not refresh contacts")
            await asyncio.sleep(self.contacts_interval)

    # Adding and removing people

    async def add_found(self, key: str) -> dict:
        """Add a person, room or sensor whose announcement the radio has heard."""
        person = next((p for p in self.db.found() if p["public_key"] == key), None)
        if not person:
            return self._known(key)
        position = (person["lat"], person["lon"]) if person["lat"] is not None else None
        name, heard = short_name(person["radio_name"]), person["last_advert"]
        return await self._add(Contact(key, name, person["type"], heard, position=position))

    async def open_link(self, text: str) -> dict:
        """Add the person, or join the channel, that a MeshCore link is for."""
        try:
            link = read_link(text)
        except BadLink as error:
            raise Refused("bad_link", str(error)) from None
        if isinstance(link, ChannelLink):
            return {"channel": await self._join_link(link), "region": bool(link.region)}
        if link.public_key == self.db.get("radio_key"):
            raise Refused("own_link", "That is your own link. Send it to someone else.")
        # Without the time of an announcement, the radio takes the next one as news.
        return {"person": await self._add(link)}

    async def accept(self, id: int) -> dict:
        """Join the channel that a received message invites the owner to."""
        joined = await self._accept(id)
        self.publish("invites", {"invites": self.open_invites()})
        return joined

    def open_invites(self) -> list[dict]:
        """What others invited us to, and nobody has answered yet: one for each group."""
        declined = json.loads(self.db.get("invites_declined") or "[]")
        found: dict[str, dict] = {}
        for message in self.db.invites_received():
            invite = message["invite"]
            group = invite["group"]
            known = self.db.conversation(group)
            if group in found or message["id"] in declined or (known and known["active"]):
                continue
            # After leaving a group, only a new invitation counts.
            if known and message["id"] < self.db.latest_id(group):
                continue
            if invite["kind"] == "private" and not self.db.kept_key(group):
                continue  # used before
            found[group] = {
                "message": message["id"],
                "group": group,
                "name": invite["name"],
                "kind": invite["kind"],
                "from": self.db.conversation(message["conversation_id"])["title"],
                "at": message["created_at"],
            }
        return list(found.values())

    def decline_invite(self, id: int) -> None:
        """Nobody is told. The message stays, with its button."""
        declined = json.loads(self.db.get("invites_declined") or "[]")
        self.db.set("invites_declined", json.dumps([*declined, id][-200:]))
        self.publish("invites", {"invites": self.open_invites()})

    async def _accept(self, id: int) -> dict:
        message = self.db.message(id)
        invite = message and message["invite"]
        if not invite:
            raise Refused("not_found", "That message is not an invite.", 404)
        if invite["kind"] == "hashtag":
            return await self.join_channel("hashtag", invite["name"])
        existing = self.db.conversation(invite["group"])
        if existing and existing["active"]:
            return self.describe(existing)
        public = PUBLIC_SECRET.hex() if invite["kind"] == "public" else None
        key = public or self.db.kept_key(invite["group"])
        if not key:
            raise Refused("used", "This invite was already used. Ask for a new one.", 409)
        return await self.join_channel("private", invite["name"], key)

    async def _join_link(self, link: ChannelLink) -> dict:
        if link.name.startswith("#"):
            if link.key.lower() != hashtag_secret(link.name).hex():
                raise Refused("bad_link", "That channel link has the wrong key for its name.")
            return await self.join_channel("hashtag", link.name)
        if not link.key:
            raise Refused("bad_link", "That channel link has no key in it.")
        return await self.join_channel("private", link.name, link.key)

    def _known(self, key: str) -> dict:
        known = self.db.people() + self.db.devices()
        person = next((p for p in known if p["public_key"] == key), None)
        if not person:
            raise Refused("not_found", "Meshy has not heard that person.", 404)
        return person

    def rename(self, key: str, name: str) -> dict:
        """Set the owner's own name for a person. An empty one brings back their radio's."""
        self._known(key)
        name = "".join(c for c in name if c.isprintable()).strip()[:60]
        self.db.set_nickname(key, name)
        self.people_changed()
        return self._known(key)

    async def _add(self, person: Contact) -> dict:
        if not self.db.contact(person.public_key):
            try:
                await self.ask("add_contact", person)
            except RadioFull:
                message = "Your radio’s contact list is full. Remove someone first."
                raise Refused("full", message, 409) from None
            self.db.set(f"added {person.public_key}", str(int(time.time())))
            await self._reload_contacts()
        return self._known(person.public_key)

    async def remove_person(self, key: str) -> None:
        self._known(key)
        await self.ask("remove_contact", key)
        self.db.forget_login(key)
        await self._reload_contacts()

    async def add_several(self, keys: list[str]) -> dict:
        """Some of those the radio has heard. It reads the list again only once, at the end."""
        heard = {p["public_key"]: p for p in self.db.found()}
        return await self._one_by_one([heard[key] for key in keys if key in heard], self._add_one)

    async def remove_several(self, keys: list[str]) -> dict:
        known = {p["public_key"]: p for p in self.db.people()}
        people = [known[key] for key in keys if key in known]
        return await self._one_by_one(people, self._remove_one)

    async def _one_by_one(self, people: list[dict], change: Callable) -> dict:
        """What was done before something went wrong stays done, so say how many that were."""
        done, problem = 0, ""
        for person in people:
            try:
                await change(person)
            except RadioFull:
                problem = "Your radio’s contact list is full. Remove someone first."
                break
            except (Refused, RadioError, RadioLost) as error:
                problem = str(error)
                break
            done += 1
        if done:
            await self._reload_contacts()
        return {"done": done, "problem": problem}

    async def _add_one(self, person: dict) -> None:
        key, heard = person["public_key"], person["last_advert"]
        position = (person["lat"], person["lon"]) if person["lat"] is not None else None
        name = short_name(person["radio_name"])
        await self.ask("add_contact", Contact(key, name, person["type"], heard, position=position))
        self.db.set(f"added {key}", str(int(time.time())))

    async def _remove_one(self, person: dict) -> None:
        await self.ask("remove_contact", person["public_key"])
        self.db.forget_login(person["public_key"])

    async def _reload_contacts(self) -> None:
        try:
            await self.refresh_contacts()
        except (RadioError, RadioLost):
            message = "The radio did not confirm the change. Look again in a moment."
            raise Refused("radio_error", message, 502) from None

    # Conversations

    def describe(self, conversation: dict) -> dict:
        channel = conversation["kind"] == "channel"
        used = len(self.name.encode()) + 2 if channel else 0  # "<node name>: "
        contact = self.db.contact(conversation["public_key"]) if not channel else None
        device = KINDS.get(contact["type"]) if contact else None
        known = channel or self._person(conversation["public_key"]) is not None
        if device:
            known = self.devices.can_write(conversation["public_key"])
            used = TEXT_BYTES - ROOM_TEXT_BYTES
        invite = channel_link(conversation["title"], "0" * 32)
        return {
            **{k: v for k, v in conversation.items() if k not in ("last_read_id", "channel_slot")},
            "read_to": conversation["last_read_id"],  # the page marks what is newer
            "active": bool(conversation["active"]),
            "can_send": bool(conversation["active"]) and known,
            "limit": TEXT_BYTES - used,
            "mentioned": self._is_mentioned(conversation),
            "device": device,  # a "room" or "sensor", or None for a person or channel
            # Whether an invite to this group fits in one message
            "invite_fits": len(invite) <= TEXT_BYTES,
        }

    def _is_mentioned(self, conversation: dict) -> bool:
        """Whether something new there names this radio."""
        if not conversation["unread"]:
            return False
        new = self.db.latest_incoming(conversation["id"], conversation["unread"])
        return any(f"@[{self.name}]" in message["text"] for message in new)

    def conversations(self) -> list[dict]:
        return [self.describe(c) for c in self.db.conversations()]

    def conversation(self, id: str) -> dict:
        found = self.db.conversation(id)
        if not found:
            raise Refused("not_found", "That conversation does not exist.", 404)
        return self.describe(found)

    def _person(self, key: str | None) -> dict | None:
        contact = self.db.contact(key) if key else None
        return contact if contact and contact["type"] == 1 else None

    def conversation_changed(self, id: str) -> None:
        self.publish("conversation", self.conversation(id))

    def mark_read(self, id: str, message_id: int) -> dict:
        self.conversation(id)
        self.db.mark_read(id, message_id)
        self.conversation_changed(id)
        return self.conversation(id)

    # Sending

    def send(self, conversation_id: str, client_id: str, text: str) -> dict:
        """Save a message and send it in the background."""
        earlier = self.db.message_by_client(client_id)
        if earlier:
            return earlier
        if not self.db.conversation(conversation_id):
            contact = self._person(conversation_id.removeprefix("dm-"))
            if not contact:
                raise Refused("not_found", "The radio does not know that person.", 404)
            self.db.open_dm(contact)
        conversation = self.conversation(conversation_id)
        if not conversation["can_send"]:
            raise Refused("read_only", "You can only read this conversation.", 409)
        text = text.replace("\0", "")
        if not text.strip():
            raise Refused("empty", "Write something first.")
        size = len(text.encode())
        if size > conversation["limit"]:
            over = size - conversation["limit"]
            raise Refused("too_long", f"The message is {over} bytes too long for the radio.")
        return self._queue(self.db.add_outgoing(conversation_id, text, client_id))

    def _queue(self, message: dict) -> dict:
        self.publish("message", self.with_receipts(message["conversation_id"], [message])[0])
        self.conversation_changed(message["conversation_id"])
        self._start_sender(message["conversation_id"])
        if message["invite_to"]:
            self.publish("group", {"id": message["invite_to"]})
        return message

    def send_invite(self, group: str, title: str, person: dict, client_id: str) -> dict:
        chat = self.db.open_dm(person)
        text = f"Invitation to {title}"
        message = self.db.add_outgoing(chat, text, client_id, invite_to=group)
        self.db.save_invited(group, person, "message", message["id"])
        return self._queue(message)

    async def _invite_link(self, id: str) -> str:
        """Made from the radio's key each time it is sent, so the key is never stored here."""
        group = self.db.conversation(id)
        if group and group["active"]:
            name, secret = await self.command("get_channel", group["channel_slot"])
            if channel_id(secret) == id:
                link = channel_link(name, secret.hex())
                if len(link) > TEXT_BYTES:
                    raise Refused("too_long", "The group’s name is now too long for an invite.")
                return link
        raise Refused("left", "You are no longer in that group, so its invite was not sent.")

    def retry(self, id: int) -> dict:
        message = self._outgoing(id)
        if message["status"] != "failed":
            raise Refused("not_failed", "Only a message that failed can be sent again.", 409)
        if not self.conversation(message["conversation_id"])["can_send"]:
            raise Refused("read_only", "You can only read this conversation.", 409)
        self.db.requeue(message)
        self._changed(self.db.message(id))
        self._start_sender(message["conversation_id"])
        return self.db.message(id)

    def cancel(self, id: int) -> None:
        message = self._outgoing(id)
        if message["status"] != "queued":
            raise Refused("already_sent", "It is too late to cancel this message.", 409)
        self.db.delete_message(id)
        self._changed({**message, "status": "cancelled"})

    def report(self, conversation: str, client_id: str, text: str) -> dict:
        """Share a report. It must read back as one, or nobody's Meshy would draw it."""
        if not bulletins.is_report(bulletins.read(text)):
            raise Refused("bad_report", "Say where it is, and what you see.")
        return self.send(conversation, client_id, text)

    def telemetry(self, id: int, wanted: dict, client_id: str | None) -> dict:
        """Tell the sender of a message how it arrived here. What is in `wanted` was chosen by
        the person: nothing about this place goes out by itself. Without a client_id it only
        shows the text."""
        message = self.db.message(id)
        if not message or message["direction"] != "in" or message["receipt"]:
            raise Refused("not_found", "That is not someone's message.", 404)
        chat = self.conversation(message["conversation_id"])
        room = self._is_room(self.db.conversation(chat["id"]))
        name = self.db.signed_as(message) or chat.get("radio_name") or chat["title"]
        heard = time.strftime("%H:%M", time.localtime(message["created_at"]))
        values = {"about": name, "heard_at": heard, "code": receipts.code(message, room)}
        if wanted["hops"]:
            values["hops"] = message["hops"]
        if wanted["signal"]:
            values["snr"] = message["snr"]
        path = (message["path"] or "").split()
        if wanted["route"] and len(path) == message["hops"]:
            values["via"] = path
        values |= {"km": wanted["km"], "note": wanted["note"]}
        place, position = wanted["place"] or "Somewhere", wanted["position"]

        def text() -> str:
            return bulletins.write("telemetry", place, values, TELEMETRY_HOURS, None, position)

        if len(text().encode()) > chat["limit"] and "via" in values:
            values["via"] = [key[:2] for key in path]  # usually still enough to tell them apart
        if len(text().encode()) > chat["limit"]:
            values.pop("via", None)  # the hops still say how many
        size = len(text().encode())
        if not client_id:
            return {"text": text(), "bytes": size, "limit": chat["limit"]}
        return {"message": self.report(chat["id"], client_id, text())}

    def end_report(self, id: int, client_id: str) -> dict:
        """Tell everyone who got a report of ours that it is over."""
        message = self._outgoing(id)
        report = message["service"]
        if not bulletins.is_report(report):
            raise Refused("not_found", "That is not a report.", 404)
        text = bulletins.write_end(report)
        return self.send(message["conversation_id"], client_id, text)

    def confirm_report(self, id: int, client_id: str | None) -> dict:
        """Tell the sender of a report that a person here has seen it. Without a client_id it
        only shows the text."""
        message = self.db.message(id)
        report = message["service"] if message else None
        if not bulletins.is_report(report) or message["direction"] != "in":
            raise Refused("not_found", "That is not someone's report.", 404)
        # A private message has one reader. Anywhere else, say whose report it was.
        text = bulletins.write_got(report, self.db.signed_as(message))
        if not client_id:
            return {"text": text}
        return self.send(message["conversation_id"], client_id, text)

    def hide_report(self, id: int) -> None:
        """Take a report off this household's screens. Nothing is sent. A newer one from the
        same sender is shown again."""
        message = self.db.message(id)
        if not message or not message["service"]:
            raise Refused("not_found", "That is not a report.", 404)
        self.db.hide_report(id)
        self.publish("services", {})

    def clear_removed(self, ids: list[int], cleared: bool) -> None:
        """Off the list of the removed ones, or back on it. In the chat, the words stay."""
        self.db.clear_reports(ids, cleared)
        self.publish("services", {})

    def unhide_report(self, id: int) -> None:
        self.db.unhide_report(id)
        self.publish("services", {})

    def _outgoing(self, id: int) -> dict:
        message = self.db.message(id)
        if not message or message["direction"] != "out":
            raise Refused("not_found", "That message does not exist.", 404)
        return message

    def _changed(self, message: dict) -> None:
        self.publish("message_status", message)
        if message["service"]:
            self.publish("services", {})
        if message["invite_to"]:
            self.publish("group", {"id": message["invite_to"]})
        self.conversation_changed(message["conversation_id"])

    def _set(self, id: int, status: str, error: str | None = None) -> None:
        self.db.set_status(id, status, error)
        self._changed(self.db.message(id))

    def _start_sender(self, conversation: str) -> None:
        """Each conversation sends in order, without holding up the others."""
        if self.tasks and self.connected and conversation not in self._senders:
            self._senders.add(conversation)
            self.tasks.create_task(self._send_queued(conversation))

    async def _send_queued(self, id: str) -> None:
        while message := self.db.next_queued(id):
            conversation = self.db.conversation(id)
            self._set(message["id"], "sending")
            try:
                if conversation["kind"] == "dm":
                    await self._send_direct(message, conversation["public_key"])
                elif conversation["active"]:
                    values = (conversation["channel_slot"], message["text"], message["sender_ts"])
                    await self.command("send_channel", *values)
                    self._set(message["id"], "sent")
                else:
                    self._set(message["id"], "failed", "You left this channel.")
            except RadioError:
                if not self._is_delivered(message["id"]):
                    self._set(message["id"], "failed", "The radio refused it.")
            except Refused as error:
                self._set(message["id"], "failed", error.message)
        self._senders.discard(id)

    async def _send_direct(self, message: dict, key: str) -> None:
        id, text = message["id"], message["text"]
        if message["invite_to"]:
            text = await self._invite_link(message["invite_to"])
        delivered = self._ack_waiters[id] = asyncio.Event()
        flooded = False
        try:
            for attempt in range(3):
                if attempt == 2:
                    if flooded:
                        break  # the earlier tries already went everywhere
                    await self.command("reset_path", key)
                sent = await self.command("send_direct", key, text, message["sender_ts"], attempt)
                flooded = sent.flood
                self.db.add_ack_code(sent.ack, id)
                if self._recent_acks.pop(sent.ack, None) is not None:
                    self._on_ack(sent.ack)
                if delivered.is_set():
                    return
                if attempt == 0:
                    self._set(id, "sent")
                try:
                    await asyncio.wait_for(delivered.wait(), sent.timeout * 1.2)
                    return
                except TimeoutError:
                    pass
            self._set(id, "failed", "No confirmation came back.")
        finally:
            self._ack_waiters.pop(id, None)

    def _is_delivered(self, id: int) -> bool:
        return self.db.message(id)["status"] == "delivered"

    def _on_ack(self, code: str) -> None:
        now = time.monotonic()
        self._recent_acks = {c: t for c, t in self._recent_acks.items() if now - t < 60}
        message = self.db.message_for_ack(code)
        if not message:
            self._recent_acks[code] = now  # it can come before send_direct returns
            return
        if message["status"] != "delivered":
            self._set(message["id"], "delivered")
            self.publish("radio", self.radio_state())
            self.people_changed()
        if message["id"] in self._ack_waiters:
            self._ack_waiters[message["id"]].set()

    # Channels and announcing

    async def ask(self, name: str, *values, tries: int = 1):
        """A command a person is waiting for. More tries only for what can safely be sent twice."""
        if not self.connected:
            raise Refused("offline", "The radio is offline. Try again when it is back.", 503)
        try:
            return await self.command(name, *values)
        except RadioFull:
            raise
        except (RadioError, RadioLost) as error:
            if isinstance(error, RadioSilent) and tries > 1:
                return await self.ask(name, *values, tries=tries - 1)
            raise Refused("radio_error", trouble(name, error), 502) from error

    async def _read_channels(self) -> None:
        self.slots: list[str | None] = []
        found = set()
        complete = True
        for slot in range(self.info.max_channels):
            try:
                name, secret = await self.command("get_channel", slot)
            except RadioError:
                self.slots.append(None)  # unknown, so never treated as free
                complete = False
                continue
            self.slots.append(name)
            if name:
                self.db.save_channel(channel_id(secret), name, slot, channel_kind(name, secret))
                found.add(channel_id(secret))
        for channel in self.db.active_channels():
            if channel["id"] not in found and complete:
                self.db.leave_channel(channel["id"])
        for conversation in self.db.conversations():
            if conversation["kind"] == "channel":
                self.publish("conversation", self.describe(conversation))

    async def join_channel(self, kind: str, name: str, key: str | None = None) -> dict:
        name = name.strip()
        if kind == "hashtag":
            name = hashtag_name(name)
            secret = hashtag_secret(name)
        else:
            if name.startswith("#"):
                raise Refused("bad_name", "A private group's name cannot start with #.")
            try:
                secret = bytes.fromhex(key.strip()) if key else secrets.token_bytes(16)
            except ValueError:
                secret = b""
            if len(secret) != 16 or secret == bytes(16):
                raise Refused("bad_key", "The key must be 32 characters, using 0-9 and a-f.")
        if not name or not name.isprintable():
            raise Refused("bad_name", "Give the channel a name.")
        if len(name.encode()) > CHANNEL_NAME_BYTES:
            raise Refused("bad_name", "That name is too long for the radio.")

        id = channel_id(secret)
        async with self._channel_lock:
            existing = self.db.conversation(id)
            if existing and existing["active"]:
                return self.describe(existing)
            if not self.connected:
                raise Refused("offline", "The radio is offline. Try again when it is back.", 503)
            if "" not in self.slots:
                raise Refused("full", "The radio has no free channels. Leave one first.", 409)
            slot = self.slots.index("")
            await self.ask("set_channel", slot, name, secret)
            self.slots[slot] = name
            self.db.save_channel(id, name, slot, channel_kind(name, secret))
        self.conversation_changed(id)
        return self.conversation(id)

    def _channel(self, id: str) -> dict:
        channel = self.db.conversation(id)
        if not channel or channel["kind"] != "channel" or not channel["active"]:
            raise Refused("not_found", "You are not in that channel.", 404)
        return channel

    def private_group(self, id: str) -> dict:
        channel = self._channel(id)
        if channel["channel_kind"] != "private":
            raise Refused("not_private", "Only private groups have invites.")
        return channel

    async def leave_channel(self, id: str) -> None:
        async with self._channel_lock:
            slot = self._channel(id)["channel_slot"]
            await self.ask("set_channel", slot, "", bytes(16))
            self.slots[slot] = ""
            self.db.leave_channel(id)
        self.conversation_changed(id)

    def delete_history(self, id: str) -> None:
        """Only for a channel that was left: the radio would fill any other again."""
        conversation = self.conversation(id)
        if conversation["kind"] != "channel" or conversation["active"]:
            raise Refused("still_open", "Leave it first.", 409)
        self.db.delete_conversation(id)
        self.publish("gone", {"id": id})
        self.publish("services", {})

    async def channel_key(self, id: str) -> str:
        """Read from the radio each time, so the key is never stored here."""
        channel = self.private_group(id)
        _, secret = await self.ask("get_channel", channel["channel_slot"])
        if channel_id(secret) != id:
            raise Refused("radio_error", "The radio's channels changed. Try again.", 409)
        return secret.hex()

    async def configure(self, change: str, **values) -> None:
        """Change one setting of the radio in use, and read back what it took."""
        command, arguments = radio_change(change, values, self.info)
        await self.ask(command, *arguments, tries=2)
        self.info = await self.ask("read_info", tries=2)
        self.db.set("radio_name", self.info.name)
        self.publish("radio", self.radio_state())

    async def announce(self) -> None:
        await self.ask("advertise")
        self.db.set("announced_at", str(int(time.time())))
        self.publish("radio", self.radio_state())
