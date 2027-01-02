"""A pretend radio for development, staging and tests. It never touches hardware."""

import asyncio
import hashlib
import hmac
import itertools
import random
from collections import deque
from collections.abc import Iterable
from dataclasses import replace

from . import bulletins, receipts
from .cards import channel_link
from .nearby import each_block, hashtag_secret
from .radio import (
    MAY_CHECK,
    Answer,
    Contact,
    Echo,
    EventHandler,
    GroupPacket,
    Heard,
    Incoming,
    Login,
    RadioError,
    RadioFull,
    RadioInfo,
    RadioLost,
    Sent,
    Telemetry,
)
from .regions import Region

PUBLIC_SECRET = bytes.fromhex("8b3387e9c5cdea6ac9e5edbaa115cd72")


def fake_key(name: str) -> str:
    return hashlib.sha256(f"fake {name}".encode()).hexdigest()


def group_packet(channel: str, text: str, timestamp: int = 1_767_000_000) -> bytes:
    """What the air carries for a message to a "#" channel."""
    secret = hashtag_secret(channel)
    plain = timestamp.to_bytes(4, "little") + b"\0" + text.encode()
    sealed = each_block(secret, plain + bytes(-len(plain) % 16), "encrypt")
    check = hmac.new(secret, sealed, hashlib.sha256).digest()[:2]
    return hashlib.sha256(secret).digest()[:1] + check + sealed


class FakeRadio:
    """Keeps its state between connections, as a real radio does.

    `acks` scripts the answer to each direct message in turn: "late" (after send_direct
    returns), "early" (before it returns) or None (never). When it runs out, `default_ack`
    applies.
    """

    def __init__(self, name: str = "Test radio", max_channels: int = 8, delay: float = 0):
        self.info = RadioInfo(name, fake_key(name), max_channels, model="Simulated radio")
        self.secret = f"fake {name}".encode().ljust(64, b"\0")  # what fake_key hashes
        self.people = [Contact(fake_key("Alice"), "Alice", 1, 1_767_000_000)]
        self.channels = [("", bytes(16))] * max_channels
        self.channels[0] = ("Public", PUBLIC_SECRET)
        self.inbox: deque[Incoming] = deque()
        self.delay = delay
        self.ack_timeout = 0.05
        self.max_contacts = 350
        self.acks: deque[str | None] = deque()
        self.default_ack: str | None = "late"
        self.errors: dict[str, int] = {}  # command name: how many times to refuse it
        self.lose_during: str | None = None  # drop the connection inside this command
        self.reachable = True
        self.online = False
        self.log: list[tuple] = []
        self.sent_codes: list[str] = []
        self.passwords: dict[str, tuple[str, int]] = {}  # by key: its password and role
        self.readings: dict[str, tuple[dict, ...]] = {}
        self.settings: dict[str, dict] = {}  # of repeaters, by key
        self._busy = False
        self._handler: EventHandler = lambda kind, value: None

    # What tests and the demo do to the radio

    def emit(self, kind: str, value=None) -> None:
        if self.online:
            self._handler(kind, value)

    def deliver(self, *messages: Incoming) -> None:
        self.inbox.extend(messages)
        for message in messages:
            self.emit("heard", Heard(message.snr, -90, message.hops))
        self.emit("waiting")

    def drop(self) -> None:
        self.emit("lost")
        self.online = False

    def calls(self, name: str) -> list[tuple]:
        return [entry for entry in self.log if entry[0] == name]

    # The Radio interface

    async def _command(self, name: str, *details) -> None:
        # Replies carry no request ID, so overlapping commands would mix up answers.
        assert not self._busy, f"{name} overlaps another command"
        self._busy = True
        try:
            if not self.online:
                raise RadioLost("The radio is not connected.")
            self.log.append((name, *details))
            await asyncio.sleep(self.delay)
            if self.lose_during == name:
                self.lose_during = None
                self.drop()
            if not self.online:
                raise RadioLost("The connection to the radio was lost.")
            if self.errors.get(name, 0) > 0:
                self.errors[name] -= 1
                raise RadioError("The radio refused.")
        finally:
            self._busy = False

    async def connect(self, on_event: EventHandler) -> RadioInfo:
        await asyncio.sleep(self.delay)
        if not self.reachable:
            raise RadioLost("The radio cannot be reached.")
        self._handler = on_event
        self.online = True
        return self.info

    async def close(self) -> None:
        self.online = False

    async def set_time(self, now: int) -> None:
        await self._command("set_time")

    async def battery(self) -> int:
        await self._command("battery")
        return 4100

    async def stats(self) -> dict:
        await self._command("stats")
        return {
            "battery_mv": 4020,
            "uptime": 93_600,
            "noise_floor": -112,
            "sending_seconds": 74,
            "received": 1840,
            "sent": 126,
        }

    async def contacts(self) -> list[Contact]:
        await self._command("contacts")
        return list(self.people)

    async def add_contact(self, contact: Contact) -> None:
        await self._command("add_contact", contact.name)
        if len(self.people) >= self.max_contacts:
            raise RadioFull("The radio is full.")
        self.people.append(contact)

    async def set_answers(self, on: bool) -> None:
        await self._command("set_answers", on)
        self.info = replace(self.info, answers=int(on))

    async def mark_contact(self, key: str, on: bool) -> None:
        await self._command("mark_contact", key, on)
        self.people = [
            replace(c, flags=c.flags | MAY_CHECK if on else c.flags & ~MAY_CHECK)
            if c.public_key == key
            else c
            for c in self.people
        ]

    async def remove_contact(self, key: str) -> None:
        await self._command("remove_contact", key)
        self.people = [c for c in self.people if c.public_key != key]

    async def get_channel(self, slot: int) -> tuple[str, bytes]:
        await self._command("get_channel", slot)
        return self.channels[slot]

    async def set_channel(self, slot: int, name: str, secret: bytes) -> None:
        await self._command("set_channel", slot, name)
        self.channels[slot] = (name, secret)

    async def next_message(self) -> Incoming | None:
        await self._command("next_message")
        return self.inbox.popleft() if self.inbox else None

    async def send_direct(self, key: str, text: str, timestamp: int, attempt: int) -> Sent:
        await self._command("send_direct", key, text, timestamp, attempt)
        code = hashlib.sha256(f"{key}{text}{timestamp}{attempt}".encode()).hexdigest()[:8]
        self.sent_codes.append(code)
        answer = self.acks.popleft() if self.acks else self.default_ack
        if answer == "early":
            self.emit("ack", code)
        elif answer == "late":
            wait = self.ack_timeout * 0.4
            asyncio.get_running_loop().call_later(wait, self.emit, "ack", code)
        return Sent(code, self.ack_timeout, flood=attempt == 2)

    async def send_channel(self, slot: int, text: str, timestamp: int) -> None:
        await self._command("send_channel", slot, text, timestamp)

    async def reset_path(self, key: str) -> None:
        await self._command("reset_path", key)

    async def advertise(self) -> None:
        await self._command("advertise")

    async def login(self, key: str, password: str) -> Sent:
        await self._command("login", key)
        right, role = self.passwords.get(key, (None, 0))
        if password == right:  # a wrong one gets no answer
            self._soon("login", Login(key[:12], role))
        return Sent("", self.ack_timeout, flood=True)

    async def request_telemetry(self, key: str) -> Sent:
        await self._command("request_telemetry", key)
        tag = f"tag {len(self.log)}"
        if key in self.readings:
            self._soon("telemetry", Telemetry(tag, self.readings[key]))
        return Sent(tag, self.ack_timeout, flood=True)

    async def read_info(self) -> RadioInfo:
        await self._command("read_info")
        return self.info

    async def set_name(self, name: str) -> None:
        await self._command("set_name", name)
        self.info = replace(self.info, name=name)

    async def set_position(self, lat: float, lon: float, share: bool) -> None:
        await self._command("set_position", lat, lon, share)
        self.info = replace(self.info, position=(lat, lon), shares_position=share)

    async def set_power(self, dbm: int) -> None:
        await self._command("set_power", dbm)
        self.info = replace(self.info, power=dbm)

    async def set_region(self, region: Region) -> None:
        await self._command("set_region", region)
        values = {k: getattr(region, k) for k in ("frequency", "bandwidth", "spreading", "coding")}
        self.info = replace(self.info, **values)

    async def set_manual_add(
        self, on: bool, adds: int | None = None, hops: int | None = None
    ) -> None:
        await self._command("set_manual_add", on)
        before = self.info
        kinds = adds if adds is not None else (before.auto_adds or 0) & ~0x1E
        far = before.auto_add_hops if hops is None else hops
        self.info = replace(before, manual_add_contacts=on, auto_adds=kinds, auto_add_hops=far)

    async def private_key(self) -> bytes:
        await self._command("private_key")
        return self.secret

    async def set_private_key(self, key: bytes) -> None:
        await self._command("set_private_key")
        self.secret = key
        self.info = replace(self.info, public_key=hashlib.sha256(key.rstrip(b"\0")).hexdigest())

    async def request_status(self, key: str) -> Sent:
        await self._command("request_status", key)
        status = {"bat": 4110, "uptime": 266_400, "noise_floor": -114, "last_snr": 6.25}
        status |= {"nb_recv": 48_211, "nb_sent": 20_954, "airtime": 5120, "rx_airtime": 17_300}
        return self._answers(key, status | {"tx_queue_len": 0, "last_rssi": -92})

    async def request_neighbours(self, key: str) -> Sent:
        await self._command("request_neighbours", key)
        heard = [("Seymour", 140, 7.5), ("Burnaby", 2900, -3.25), ("Alice", 86_000, 11)]
        near = [{"pubkey": fake_key(n)[:8], "secs_ago": s, "snr": snr} for n, s, snr in heard]
        return self._answers(key, {"neighbours_count": 3, "neighbours": near})

    def _answers(self, key: str, facts: dict) -> Sent:
        tag = f"tag {len(self.log)}"
        if key in self.passwords:
            self._soon("answer", Answer(tag, facts))
        return Sent(tag, self.ack_timeout, flood=True)

    async def send_command(self, key: str, text: str, timestamp: int) -> Sent:
        """A repeater repeats the mark before the command in its answer."""
        await self._command("send_command", key, text, timestamp)
        mark, command = text[:3], text[3:]
        config = self.settings.setdefault(key, {"name": "Hill", "repeat": "on", "tx": "20"})
        config.setdefault("radio", "910.525,62.5,7,5")
        config.setdefault("guest.password", "hello")
        config.setdefault("allow.read.only", "off")
        reply = "OK"
        if command.startswith("get "):
            reply = f"> {config[command[4:]]}"
        elif command.startswith("set "):
            name, _, value = command[4:].partition(" ")
            config[name] = value
        elif command == "ver":
            reply = "v1.14.1 (Build: 02-Dec-2026)"
        elif command == "clock sync" and config.get("ahead"):
            reply = "ERR: clock cannot go backwards"
        if self.passwords.get(key, (None, 0))[1] == 3 and command != "reboot":
            answer = Incoming("dm", mark + reply, timestamp, sender=key[:12], text_type=1)
            wait = self.ack_timeout * 0.4
            asyncio.get_running_loop().call_later(wait, self.deliver, answer)
        return Sent("", self.ack_timeout, flood=True)

    def _soon(self, kind: str, value) -> None:
        asyncio.get_running_loop().call_later(self.ack_timeout * 0.4, self.emit, kind, value)


class DemoRadio(FakeRadio):
    """A small pretend neighbourhood that answers, for trying the screens."""

    OUT_OF_RANGE = "Carol (out of range)"

    def __init__(self, name: str = "Demo radio"):
        super().__init__(name, delay=0.05)
        self.ack_timeout = 2.0
        self.info = replace(self.info, frequency=910.525, bandwidth=62.5, spreading=7, coding=5)
        self.info = replace(self.info, power=20, max_power=22, shares_position=True)
        self.info = replace(self.info, position=(49.2965, -123.14), manual_add_contacts=True)
        self.info = replace(self.info, auto_adds=0, auto_add_hops=0)
        self.random = random.Random(7)
        self.answers = itertools.cycle(
            ("OK, thanks for telling me", "Good to hear from you", "Got it, all fine here")
        )
        names = ("Alice", "Bob", self.OUT_OF_RANGE)
        self.people = [
            Contact(fake_key(name), name, 1, 1_767_000_000 + i, hops=(0, 2, None)[i])
            for i, name in enumerate(names)
        ]
        spots = [(49.327, -123.07), (49.263, -123.23), (49.38, -123.33)]
        self.people = [
            replace(person, position=spot) for person, spot in zip(self.people, spots, strict=True)
        ]
        ridge = [
            ("Seymour", 49.366, -122.948),
            ("Burnaby", 49.28, -122.92),
            ("Surrey", 49.19, -122.85),
        ]
        self.people += [
            Contact(fake_key(name), f"{name} repeater", 2, 1_767_000_000, position=(lat, lon))
            for name, lat, lon in ridge
        ]
        hill = Contact(fake_key("Hilltop"), "Hilltop repeater", 2, 1_767_000_000, 1)
        self.people.append(replace(hill, position=(49.37, -123.08)))
        for kind, name, spot in ((3, "Ridge room", (49.35, -123.1)), (4, "Creek sensor", None)):
            self.people.append(Contact(fake_key(name), name, kind, 1_767_000_000, 2, spot))
        self.passwords = {
            fake_key("Ridge room"): ("hello", 2),
            fake_key("Creek sensor"): ("hello", 0),
            fake_key("Hilltop"): ("hello", 3),
        }
        far = tuple(fake_key(name)[:4] for name in ("Surrey", "Burnaby", "Seymour", "Hilltop"))
        self.far = (*far[:2], "0000", *far[2:])
        self.channels[1] = ("#weather", hashlib.sha256(b"#weather").digest()[:16])
        # Fixed times, so a restart does not add these again.
        hello, weather = "Bob: Good morning, mesh 👋", "Alice: Clear skies on the ridge"
        group = channel_link("Ridge hikers", fake_key("Ridge hikers")[:32])
        for second, report in ((5, "9C, cloudy, wind W 8"), (6, "7C, rain, wind SW 15, gusts 40")):
            text = f"Alice: WEATHER - Lynn Valley: {report} | 6h, every 3h @49.337,-123.040"
            when = 1_767_000_000 + second
            self.inbox.append(Incoming("channel", text, when, slot=1, snr=4, hops=1))
        for second, text in (
            (7, "Bob: POWER - Kitsilano: out, within 2 km, since noon | 12h @49.268,-123.160"),
            (8, "Priya: POWER - kitsilano: out | 12h"),
            (9, "Kit house: POWER - Kitsilano: on, back at 2 | 12h"),
        ):
            when = 1_767_000_000 + second
            self.inbox.append(Incoming("channel", text, when, slot=0, snr=2, hops=2))
        self.inbox.extend(
            [
                self._from("Bob", f"Come and join us {group}", 4),
                self._from("Alice", "Hi! This is a simulated radio. Send me something.", 1),
                Incoming("channel", hello, 1_767_000_002, slot=0, snr=2.25, hops=2, path=far[2:]),
                Incoming("channel", weather, 1_767_000_003, slot=1, snr=-5, hops=5, path=self.far),
            ]
        )

    async def connect(self, on_event: EventHandler) -> RadioInfo:
        info = await super().connect(on_event)
        for _ in range(30):
            self._overhear()
        for name in ("Tyson", "Priya"):
            self.emit("found", Contact(fake_key(name), name, 1, 1_767_000_010))
        for channel in ("#hiking", "#hiking", "#northshore", "#secret-picnic"):
            words = f"Dana: message {self.random.random()}"
            self.emit("group", GroupPacket(group_packet(channel, words), False))
        self._chatter = asyncio.create_task(self._keep_overhearing())
        return info

    async def close(self) -> None:
        self._chatter.cancel()
        await super().close()

    def _overhear(self) -> None:
        """Pretend traffic between other people."""
        hops = self.random.choice([0, 1, 1, 2, 2, 2, 3, 3, 4, 6, None])
        snr = round(self.random.uniform(-6, 12) * 4) / 4
        self.emit("heard", Heard(snr, round(-108 + snr * 2), hops))

    async def _keep_overhearing(self) -> None:
        while True:
            await asyncio.sleep(self.random.uniform(2, 9))
            self._overhear()

    @staticmethod
    def _from(name: str, text: str, second: int) -> Incoming:
        when = 1_767_000_000 + second
        return Incoming("dm", text, when, sender=fake_key(name)[:12], snr=9.5, hops=0)

    def _later(self, seconds: float, messages: Iterable[Incoming]) -> None:
        asyncio.get_running_loop().call_later(seconds, self.deliver, *messages)

    async def login(self, key: str, password: str) -> Sent:
        if key == fake_key("Ridge room"):  # its other password is for its admin
            self.passwords[key] = ("admin", 3) if password == "admin" else ("hello", 2)
        sent = await super().login(key, password)
        if key == fake_key("Ridge room") and password == "hello":
            posts = (("Alice", "Trail is clear up to the lookout"), ("Zoe", "Bridge out at km 4"))
            self._later(
                2,
                [
                    Incoming("dm", text, 1_767_000_100 + i, 2, key[:12], author=fake_key(who)[:8])
                    for i, (who, text) in enumerate(posts)
                ],
            )
        return sent

    async def request_telemetry(self, key: str) -> Sent:
        some = self.random.uniform
        person = next((c for c in self.people if c.public_key == key and c.type == 1), None)
        if person:
            volts = {"channel": 1, "type": "voltage", "value": round(some(3.7, 4.1), 2)}
            self.readings[key] = (volts,)
            if person.name == self.OUT_OF_RANGE:
                del self.readings[key]
            return await super().request_telemetry(key)
        self.readings[key] = (
            {"channel": 1, "type": "voltage", "value": round(some(3.7, 4.1), 2)},
            {"channel": 2, "type": "temperature", "value": round(some(2, 9), 1)},
            {"channel": 2, "type": "humidity", "value": round(some(60, 95), 1)},
        )
        return await super().request_telemetry(key)

    async def send_direct(self, key: str, text: str, timestamp: int, attempt: int) -> Sent:
        name = next((c.name for c in self.people if c.public_key == key), "")
        self.default_ack = None if name == self.OUT_OF_RANGE else "late"
        sent = await super().send_direct(key, text, timestamp, attempt)
        # Nobody answers a "Got it", and nobody repeats what you said: that looked like your words.
        quiet = key == fake_key("Ridge room") or text.startswith(receipts.START)
        if self.default_ack and not quiet:
            answer = next(self.answers)
            if text.startswith("meshcore://channel/"):
                answer = "Thanks for the invite!"  # never repeat a key
            reply = Incoming("dm", self._by(name, answer), timestamp, sender=key[:12], snr=8)
            self._later(2.5, [reply])
        return sent

    def _by(self, name: str, text: str) -> str:
        """Here nobody shares a radio. In the town (fake_town.py) some do."""
        return text

    async def send_channel(self, slot: int, text: str, timestamp: int) -> None:
        await super().send_channel(slot, text, timestamp)
        echo = f"{self.info.name}: {text}"
        for wait, path in ((0.6, self.far[-1:]), (1.1, self.far[-2:])):
            loop = asyncio.get_running_loop()
            loop.call_later(wait, self.emit, "echo", Echo(path, echo, timestamp, snr=6.5))
        if not text.startswith(receipts.START):
            self._answer_channel(slot, text, timestamp)

    def _answer_channel(self, slot: int, text: str, timestamp: int) -> None:
        words = "Bob: Heard you here"
        report = bulletins.read(text)
        if bulletins.is_report(report):
            words = f"Bob: {bulletins.write_got(report, self.info.name)}"
        if text.lower().endswith("please confirm"):
            ours = {"text": text, "sender_ts": timestamp, "sender_name": self.info.name}
            words = f"Bob: {receipts.write([ours])}"
        reply = Incoming("channel", words, timestamp, slot=slot, snr=1.5, hops=5)
        reply = replace(reply, path=self.far)
        self._later(2.5, [reply])
