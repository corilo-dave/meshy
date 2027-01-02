"""What the chat needs from a radio, and the loop that keeps one connected.

Only this file may import `meshcore`. docs/spec.md lists the library's traps. The
simulated radio is in fake_radio.py.
"""

import asyncio
import logging
import os
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any, Protocol

from Crypto.Cipher import AES
from meshcore import EventType, MeshCore
from meshcore.packets import BinaryReqType

from .config import RadioConfig
from .regions import Region

log = logging.getLogger("meshy")

RETRY_DELAYS = (1, 2, 4, 8, 16, 30)


class RadioError(Exception):
    """The radio refused a command or did not answer it."""


class RadioFull(RadioError):
    """The radio has no room for another contact."""


class RadioSilent(RadioError):
    """The radio did not answer in time. It may have done what was asked."""


class RadioLost(Exception):
    """There is no connection to the radio any more."""


def trouble(command: str, error: Exception) -> str:
    """What went wrong, for the person who waits for it. The log gets the radio's own words."""
    log.warning("The radio did not do %s: %s", command, error)
    if isinstance(error, RadioLost):
        return "The connection to the radio broke off. Try again once Meshy has it back."
    if isinstance(error, RadioSilent):
        return (
            "The radio did not answer in time. Try again in a minute. If it stays silent, "
            "turn it off and on, or unplug it and plug it in again."
        )
    return f"The radio refused it. {error}"


@dataclass(frozen=True)
class RadioInfo:
    name: str
    public_key: str
    max_channels: int
    manual_add_contacts: bool = False  # not every kind: then `auto_adds` says which
    auto_adds: int | None = None  # the bits of those, or None if the firmware has no such thing
    auto_add_hops: int | None = None  # only from so near: 0 is any distance, 1 is direct
    model: str = ""
    version: str = ""
    frequency: float = 0  # MHz
    bandwidth: float = 0  # kHz
    spreading: int = 0  # LoRa spreading factor, 7 to 12
    position: tuple[float, float] | None = None  # latitude, longitude
    coding: int = 0  # LoRa coding rate, 5 to 8
    power: int = 0  # dBm
    max_power: int = 0
    shares_position: bool = False  # in its announcements
    answers: int = 0  # who may ask for its battery: 0 nobody, 1 whoever is marked, 2 everyone


# What a radio still adds by itself although one chooses: one bit for each kind of contact
# (AUTO_ADD_... in MeshCore's companion_radio). The lowest is about something else.
ADDS_ANY = 0x1E

MAY_CHECK = 2  # in the flags of a contact: this one may ask for our battery


@dataclass(frozen=True)
class Contact:
    public_key: str
    name: str
    type: int  # 1 = person
    last_advert: int = 0
    hops: int | None = None  # repeaters on the known route to them; None = no route yet
    position: tuple[float, float] | None = None  # latitude, longitude, if they share it
    path: tuple[str, ...] = ()  # the repeaters on that route, from us to them
    flags: int = 0  # the MeshCore app's own marks, such as a favourite


@dataclass(frozen=True)
class Incoming:
    """One received message. `sender` is a key prefix for direct messages."""

    kind: str  # "dm", "channel" or "other"
    text: str = ""
    timestamp: int = 0
    text_type: int = 0  # 0 = plain, 1 = a reply to a command, 2 = passed on by a room
    sender: str = ""
    slot: int = -1
    snr: float | None = None  # dB, of the last leg only: from the nearest repeater to us
    hops: int | None = None  # repeaters it passed; None = the radio does not say
    path: tuple[str, ...] = ()  # those repeaters, from the sender to us, if known
    author: str = ""  # who wrote a room's post, by the first 8 characters of their key


@dataclass(frozen=True)
class Heard:
    """One transmission the radio picked up, from anyone."""

    snr: float | None = None  # dB
    rssi: int | None = None  # dBm
    hops: int | None = None


@dataclass(frozen=True)
class GroupPacket:
    """A message to some channel, still encrypted, from anyone in earshot."""

    data: bytes
    joined: bool  # the radio has this channel's key


@dataclass(frozen=True)
class Sent:
    ack: str
    timeout: float  # seconds
    flood: bool


@dataclass(frozen=True)
class Login:
    """The answer of a room or sensor. `role` is None if it refused, or else 0 guest,
    1 read only, 2 read and write, 3 admin."""

    prefix: str  # the first 12 characters of its key, or "" from older firmware
    role: int | None


@dataclass(frozen=True)
class Telemetry:
    tag: str
    readings: tuple[dict, ...]  # each with channel, type and value


@dataclass(frozen=True)
class Answer:
    """What a repeater says about itself, or whom it hears."""

    tag: str
    facts: dict


@dataclass(frozen=True)
class Echo:
    """A message that a repeater passes on, and this radio overhears. Of a private one, only
    the first two characters of both keys can be read."""

    passed: tuple[str, ...]  # the repeaters so far; ("",) if it does not say
    text: str = ""  # in a channel, with the sender's name in front
    timestamp: int = 0
    ends: tuple[str, str] | None = None  # to whom and from whom, of a private message
    snr: float | None = None  # how well the last of those repeaters was heard


# Called with "waiting", "contacts" or "lost" and None, "ack" and a code, "heard" and
# a Heard, "found" and the Contact of someone new who announced themselves, or "group"
# and a GroupPacket. "login" and "telemetry" bring the answers of rooms and sensors,
# "answer" the Answer of a repeater, and "echo" an Echo.
EventHandler = Callable[[str, Any], None]


class Radio(Protocol):
    """Callers must finish one command before starting the next.

    Every command raises RadioError or RadioLost when it does not succeed.
    """

    async def connect(self, on_event: EventHandler) -> RadioInfo: ...
    async def close(self) -> None: ...
    async def read_info(self) -> RadioInfo: ...
    async def set_name(self, name: str) -> None: ...
    async def set_position(self, lat: float, lon: float, share: bool) -> None: ...
    async def set_power(self, dbm: int) -> None: ...
    async def set_region(self, region: Region) -> None: ...
    async def set_manual_add(
        self, on: bool, adds: int | None = None, hops: int | None = None
    ) -> None: ...
    async def private_key(self) -> bytes: ...
    async def set_private_key(self, key: bytes) -> None: ...
    async def set_time(self, now: int) -> None: ...
    async def battery(self) -> int: ...
    async def stats(self) -> dict: ...
    async def contacts(self) -> list[Contact]: ...
    async def add_contact(self, contact: Contact) -> None: ...
    async def remove_contact(self, key: str) -> None: ...
    async def set_answers(self, on: bool) -> None: ...
    async def mark_contact(self, key: str, on: bool) -> None: ...
    async def get_channel(self, slot: int) -> tuple[str, bytes]: ...
    async def set_channel(self, slot: int, name: str, secret: bytes) -> None: ...
    async def next_message(self) -> Incoming | None: ...
    async def send_direct(self, key: str, text: str, timestamp: int, attempt: int) -> Sent: ...
    async def send_channel(self, slot: int, text: str, timestamp: int) -> None: ...
    async def reset_path(self, key: str) -> None: ...
    async def advertise(self) -> None: ...
    async def login(self, key: str, password: str) -> Sent: ...
    async def request_telemetry(self, key: str) -> Sent: ...
    async def request_status(self, key: str) -> Sent: ...
    async def request_neighbours(self, key: str) -> Sent: ...
    async def send_command(self, key: str, text: str, timestamp: int) -> Sent: ...


class Session(Protocol):
    """The part of the chat service that the supervisor drives."""

    connected: bool
    stopping: bool  # it is being left, for another radio or for good

    async def run_session(self, radio: Radio) -> None: ...
    def set_status(self, status: str, detail: str = "") -> None: ...


async def supervise(
    make_radio: Callable[[], Radio],
    session: Session,
    delays: tuple[float, ...] = RETRY_DELAYS,
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
) -> None:
    """Connect, run until the connection ends, wait, and start again, until it is stopped."""
    failures = 0
    while True:
        session.set_status("connecting")
        radio = None
        was_connected = False
        try:
            radio = make_radio()
            await session.run_session(radio)
            reason = "The connection ended."
        except (RadioError, RadioLost) as error:
            reason = str(error)
        except Exception:
            log.exception("Unexpected problem with the radio")
            reason = "Something went wrong. See the server log."
        finally:
            was_connected = session.connected
            session.set_status("disconnected")
            if radio is not None:
                try:
                    await radio.close()
                except Exception:
                    log.warning("Closing the radio failed", exc_info=True)
        # Python can lose a cancellation that comes just while the connection ends. Then this
        # would go on beside the radio that took over.
        if session.stopping:
            return
        failures = 0 if was_connected else failures
        delay = delays[min(failures, len(delays) - 1)]
        failures += 1
        log.warning("Radio offline: %s Trying again in %s s.", reason, delay)
        session.set_status("disconnected", reason)
        await sleep(delay)


def position(details: dict) -> tuple[float, float] | None:
    """Radios that share no position send zeros. Others can send any number at all."""
    lat, lon = details.get("adv_lat", 0), details.get("adv_lon", 0)
    if (lat, lon) == (0, 0) or abs(lat) > 90 or abs(lon) > 180:
        return None
    return lat, lon


def split_path(path: str | None, hops: int | None, mode: int) -> tuple[str, ...]:
    """Each repeater is named by the first 1 to 3 bytes of its key, as `mode` says."""
    size = (mode + 1) * 2
    # The library can match a message to another copy of it, which came another way.
    if not path or not hops or mode < 0 or len(path) != hops * size:
        return ()
    return tuple(path[i : i + size].lower() for i in range(0, len(path), size))


def to_contact(details: dict) -> Contact:
    hops = details["out_path_len"] if details.get("out_path_len", -1) >= 0 else None
    return Contact(
        details["public_key"],
        details["adv_name"],
        details["type"],
        details["last_advert"],
        hops=hops,
        position=position(details),
        path=split_path(details.get("out_path"), hops, details.get("out_path_hash_mode", -1)),
        flags=details.get("flags", 0),
    )


FLOOD_ROUTES = (0, 1)
TRACE = 9
GROUP_TEXT = 5
PRIVATE_TEXT = 2


def heard(event) -> Heard:
    packet = event.payload
    # Only a flooded packet lists the repeaters it has passed. Others list those to come.
    passed = packet.get("route_type") in FLOOD_ROUTES and packet.get("payload_type") != TRACE
    return Heard(packet.get("snr"), packet.get("rssi"), packet.get("path_len") if passed else None)


def to_login(payload: dict, accepted: bool) -> Login:
    prefix = payload.get("pubkey_prefix", "")
    if not accepted:
        return Login(prefix, None)
    if "acl_permissions" in payload:
        return Login(prefix, payload["acl_permissions"] & 3)
    # Older rooms only say 1 for an admin and 2 for a guest.
    return Login(prefix, {1: 3, 2: 0}.get(payload.get("permissions", 0), 2))


def to_echo(packet: dict) -> Echo | None:
    """None if no repeater was involved, or if it is something else."""
    passed: tuple[str, ...] = ("",)
    if packet.get("route_type") in FLOOD_ROUTES:
        hops, size = packet.get("path_len"), packet.get("path_hash_size") or 1
        if not hops:
            return None
        passed = split_path(packet.get("path"), hops, size - 1) or passed
    snr = packet.get("snr")
    payload = bytes(packet.get("pkt_payload") or b"")
    if packet.get("payload_type") == PRIVATE_TEXT and len(payload) > 4:
        return Echo(passed, ends=(payload[:1].hex(), payload[1:2].hex()), snr=snr)
    if packet.get("payload_type") == GROUP_TEXT and packet.get("message"):
        return Echo(passed, packet["message"], packet.get("sender_timestamp", 0), snr=snr)
    return None


def can_unseal() -> bool:
    """Windows' Smart App Control can block the part that the library needs for this. Then the
    routes of channel messages are not known, but everything else works."""
    try:
        AES.new(bytes(16), AES.MODE_ECB)
    except OSError:
        log.warning("Windows blocked a part, so routes in channels are not shown.")
        return False
    return True


class MeshCoreRadio:
    """The real radio, over Bluetooth or USB. See `Radio` for what each command does."""

    EVENTS = {
        EventType.MESSAGES_WAITING: "waiting",
        EventType.ADVERTISEMENT: "contacts",
        EventType.NEW_CONTACT: "contacts",
        EventType.PATH_UPDATE: "contacts",
        EventType.DISCONNECTED: "lost",
    }

    def __init__(self, config: RadioConfig):
        self.config = config
        self._device: MeshCore | None = None

    async def connect(self, on_event: EventHandler) -> RadioInfo:
        # The supervisor does every reconnect, so the library must not.
        config = self.config
        try:
            if config.transport == "serial":
                where = config.serial_port
                device = await MeshCore.create_serial(
                    config.serial_port, config.serial_baud, auto_reconnect=False
                )
            else:
                where = "Bluetooth"
                device = await MeshCore.create_ble(
                    address=config.ble_address or None, auto_reconnect=False
                )
        except Exception as error:
            raise RadioLost(f"Could not reach the radio over {where} ({error}).") from error
        if device is None:
            raise RadioLost("The radio did not answer. Does it run companion firmware?")
        self._device = device
        # This adds the path to channel messages. It stays inside the library's memory.
        if can_unseal():
            device.set_decrypt_channel_logs(True)

        for event_type, kind in self.EVENTS.items():
            device.subscribe(event_type, lambda event, kind=kind: on_event(kind, None))
        device.subscribe(EventType.ACK, lambda event: on_event("ack", event.payload.get("code")))

        def overheard(event) -> None:
            on_event("heard", heard(event))
            packet = event.payload
            if packet.get("payload_type") == GROUP_TEXT and packet.get("pkt_payload"):
                joined = bool(packet.get("chan_name"))
                on_event("group", GroupPacket(bytes(packet["pkt_payload"]), joined))
            if echo := to_echo(packet):
                on_event("echo", echo)

        device.subscribe(EventType.RX_LOG_DATA, overheard)

        device.subscribe(
            EventType.LOGIN_SUCCESS, lambda event: on_event("login", to_login(event.payload, True))
        )
        device.subscribe(
            EventType.LOGIN_FAILED, lambda event: on_event("login", to_login(event.payload, False))
        )
        device.subscribe(
            EventType.TELEMETRY_RESPONSE,
            lambda event: on_event(
                "telemetry", Telemetry(event.payload.get("tag", ""), tuple(event.payload["lpp"]))
            ),
        )
        for kind in (EventType.STATUS_RESPONSE, EventType.NEIGHBOURS_RESPONSE):
            device.subscribe(
                kind,
                lambda event: on_event(
                    "answer", Answer(event.attributes.get("tag", ""), dict(event.payload))
                ),
            )
        device.subscribe(
            EventType.NEW_CONTACT, lambda event: on_event("found", to_contact(event.payload))
        )

        return await self._info(device.self_info)

    async def _info(self, info: dict) -> RadioInfo:
        details = await self._ask(self._device.commands.send_device_query())
        adds = await self._auto_adds()
        return RadioInfo(
            name=info["name"],
            public_key=info["public_key"],
            max_channels=details.get("max_channels", 0),
            manual_add_contacts=bool(info.get("manual_add_contacts")),
            auto_adds=adds.get("config"),
            auto_add_hops=adds.get("max_hops"),
            model=details.get("model", ""),
            version=details.get("ver", ""),
            frequency=info.get("radio_freq", 0),
            bandwidth=info.get("radio_bw", 0),
            spreading=info.get("radio_sf", 0),
            position=position(info),
            coding=info.get("radio_cr", 0),
            power=info.get("tx_power", 0),
            max_power=info.get("max_tx_power", 0),
            shares_position=bool(info.get("adv_loc_policy")),
            answers=info.get("telemetry_mode_base", 0),
        )

    async def read_info(self) -> RadioInfo:
        return await self._info(await self._ask(self._device.commands.send_appstart()))

    async def set_name(self, name: str) -> None:
        await self._ask(self._device.commands.set_name(name))

    async def set_position(self, lat: float, lon: float, share: bool) -> None:
        await self._ask(self._device.commands.set_coords(lat, lon))
        await self._ask(self._device.commands.set_advert_loc_policy(int(share)))

    async def set_power(self, dbm: int) -> None:
        await self._ask(self._device.commands.set_tx_power(dbm))

    async def set_region(self, region: Region) -> None:
        values = (region.frequency, region.bandwidth, region.spreading, region.coding)
        await self._ask(self._device.commands.set_radio(*values))

    async def _auto_adds(self) -> dict:
        try:
            return await self._ask(self._device.commands.get_autoadd_config())
        except RadioError:  # older firmware only knows all or nobody
            return {}

    async def set_manual_add(
        self, on: bool, adds: int | None = None, hops: int | None = None
    ) -> None:
        """Whether it adds everybody it hears, or only what one chooses. `adds` are the kinds it
        still adds by itself, and what it does once its list is full. Without them, nobody is added
        any more, and the rest stays as it is."""
        await self._ask(self._device.commands.set_manual_add_contacts(on))
        before = (await self._auto_adds()).get("config")
        if before is None:
            return
        wanted = adds if adds is not None else before & ~ADDS_ANY if on else before
        if wanted != before or hops is not None:
            await self._ask(self._device.commands.set_autoadd_config(wanted, hops))

    async def private_key(self) -> bytes:
        """64 bytes: with them, any radio is this one."""
        event = await self._reply(self._device.commands.export_private_key())
        if event.type != EventType.PRIVATE_KEY:
            raise RadioError("This radio's firmware does not give its key.")
        return bytes(event.payload["private_key"])

    async def set_private_key(self, key: bytes) -> None:
        """The radio then loads its contacts from its memory again. It saves new ones there
        only after a few seconds, so this has to come before adding any."""
        await self._ask(self._device.commands.import_private_key(key))

    async def close(self) -> None:
        if self._device:
            await self._device.disconnect()

    async def _reply(self, command: Awaitable):
        event = await command
        if event.is_error():
            if not self._device.is_connected:
                raise RadioLost("The connection to the radio was lost.")
            said = event.payload
            reason = said.get("code_string") or said.get("reason") or said.get("error") or "unknown"
            if reason in ("no_event_received", "timeout"):
                raise RadioSilent("No answer came in time.")
            if reason == "ERR_CODE_TABLE_FULL":
                raise RadioFull("The radio is full.")
            raise RadioError(f"The radio did not accept a command ({reason}).")
        return event

    async def _ask(self, command: Awaitable) -> Any:
        return (await self._reply(command)).payload

    async def set_time(self, now: int) -> None:
        await self._ask(self._device.commands.set_time(now))

    async def battery(self) -> int:
        return (await self._ask(self._device.commands.get_bat())).get("level", 0)

    async def stats(self) -> dict:
        commands = self._device.commands
        core = await self._ask(commands.get_stats_core())
        air = await self._ask(commands.get_stats_radio())
        packets = await self._ask(commands.get_stats_packets())
        return {
            "battery_mv": core["battery_mv"],
            "uptime": core["uptime_secs"],
            "noise_floor": air["noise_floor"],
            "sending_seconds": air["tx_air_secs"],
            "received": packets["recv"],
            "sent": packets["sent"],
        }

    async def contacts(self) -> list[Contact]:
        found = await self._ask(self._device.commands.get_contacts(lastmod=0))
        return [to_contact(details) for details in found.values()]

    async def add_contact(self, contact: Contact) -> None:
        lat, lon = contact.position or (0, 0)
        details = {
            "public_key": contact.public_key,
            "adv_name": contact.name,
            "type": contact.type,
            "flags": contact.flags,
            # No route yet: the first message goes everywhere, and the reply shows the way.
            "out_path": "",
            "out_path_len": -1,
            "out_path_hash_mode": -1,
            "last_advert": contact.last_advert,
            "adv_lat": lat,
            "adv_lon": lon,
        }
        await self._ask(self._device.commands.add_contact(details))

    async def set_answers(self, on: bool) -> None:
        """Whoever is marked may ask for the battery, or nobody. If everyone could ask where it
        is, that ends, too: then only those whom the owner marked for it in the MeshCore app."""
        commands = self._device.commands
        await self._ask(commands.set_telemetry_mode_base(int(on)))
        if (self._device.self_info or {}).get("telemetry_mode_loc") == 2:
            await self._ask(commands.set_telemetry_mode_loc(1))

    async def mark_contact(self, key: str, on: bool) -> None:
        """Reads the contact first, because this writes all of it, with its present route."""
        contact = await self._ask(self._device.commands.get_contact_by_key(bytes.fromhex(key)))
        flags = contact["flags"] | MAY_CHECK if on else contact["flags"] & ~MAY_CHECK
        await self._ask(self._device.commands.change_contact_flags(contact, flags))

    async def remove_contact(self, key: str) -> None:
        await self._ask(self._device.commands.remove_contact(key))

    async def get_channel(self, slot: int) -> tuple[str, bytes]:
        channel = await self._ask(self._device.commands.get_channel(slot))
        return channel["channel_name"], channel["channel_secret"]

    async def set_channel(self, slot: int, name: str, secret: bytes) -> None:
        await self._ask(self._device.commands.set_channel(slot, name, secret))

    async def next_message(self) -> Incoming | None:
        event = await self._reply(self._device.commands.get_msg())
        message = event.payload
        if event.type == EventType.NO_MORE_MSGS:
            return None
        if event.type not in (EventType.CONTACT_MSG_RECV, EventType.CHANNEL_MSG_RECV):
            return Incoming("other")
        direct = event.type == EventType.CONTACT_MSG_RECV
        # 255 means it came by a set route, and then the radio does not count hops.
        hops = message["path_len"] if message.get("path_len", 255) != 255 else None
        return Incoming(
            kind="dm" if direct else "channel",
            text=message["text"],
            timestamp=message["sender_timestamp"],
            text_type=message["txt_type"],
            sender=message["pubkey_prefix"] if direct else "",
            slot=-1 if direct else message["channel_idx"],
            snr=message.get("SNR"),
            hops=hops,
            path=split_path(message.get("path"), hops, message.get("path_hash_mode", -1)),
            author=message.get("signature", ""),
        )

    async def send_direct(self, key: str, text: str, timestamp: int, attempt: int) -> Sent:
        sent = await self._ask(
            self._device.commands.send_msg(key, text, timestamp=timestamp, attempt=attempt)
        )
        timeout = sent["suggested_timeout"] / 1000
        return Sent(sent["expected_ack"].hex(), timeout, flood=sent["type"] == 1)

    async def send_channel(self, slot: int, text: str, timestamp: int) -> None:
        await self._ask(self._device.commands.send_chan_msg(slot, text, timestamp=timestamp))

    async def reset_path(self, key: str) -> None:
        await self._ask(self._device.commands.reset_path(key))

    async def advertise(self) -> None:
        await self._ask(self._device.commands.send_advert(flood=True))

    async def login(self, key: str, password: str) -> Sent:
        """Only sends it. The library's own wait would keep every other command out."""
        sent = await self._ask(self._device.commands.send_login(key, password))
        return Sent("", sent["suggested_timeout"] / 1000, flood=sent["type"] == 1)

    async def request_telemetry(self, key: str) -> Sent:
        return await self._request(key, BinaryReqType.TELEMETRY)

    async def request_status(self, key: str) -> Sent:
        return await self._request(key, BinaryReqType.STATUS)

    async def request_neighbours(self, key: str) -> Sent:
        """The latest that it heard directly, as many as fit in one answer."""
        newest, prefix = 0, 4
        data = bytes([0, 255, 0, 0, newest, prefix]) + os.urandom(4)
        context = {"pubkey_prefix_length": prefix}
        return await self._request(key, BinaryReqType.NEIGHBOURS, data=data, context=context)

    async def send_command(self, key: str, text: str, timestamp: int) -> Sent:
        """To a repeater that this radio logged in to. The answer comes as a message."""
        sent = await self._ask(
            self._device.commands.send_cmd(key, text, timestamp=timestamp, dst_type=2)
        )
        return Sent("", sent["suggested_timeout"] / 1000, flood=sent["type"] == 1)

    async def _request(self, key: str, what: BinaryReqType, **more) -> Sent:
        sent = await self._ask(
            self._device.commands.send_binary_req(key, what, min_timeout=120, **more)
        )
        timeout = sent["suggested_timeout"] / 1000
        return Sent(sent["expected_ack"].hex(), timeout, flood=sent["type"] == 1)
