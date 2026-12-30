"""What the chat needs from a radio, and the loop that keeps one connected.

Only this file may import `meshcore`. docs/spec.md lists the library's traps. The
simulated radio is in fake_radio.py.
"""

import asyncio
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any, Protocol

from meshcore import EventType, MeshCore

from .config import RadioConfig

log = logging.getLogger("meshy")

RETRY_DELAYS = (1, 2, 4, 8, 16, 30)


class RadioError(Exception):
    """The radio refused a command or did not answer it."""


class RadioLost(Exception):
    """There is no connection to the radio any more."""


@dataclass(frozen=True)
class RadioInfo:
    name: str
    public_key: str
    max_channels: int
    manual_add_contacts: bool = False
    model: str = ""
    version: str = ""


@dataclass(frozen=True)
class Contact:
    public_key: str
    name: str
    type: int  # 1 = person
    last_advert: int = 0


@dataclass(frozen=True)
class Incoming:
    """One received message. `sender` is a key prefix for direct messages."""

    kind: str  # "dm", "channel" or "other"
    text: str = ""
    timestamp: int = 0
    text_type: int = 0
    sender: str = ""
    slot: int = -1


@dataclass(frozen=True)
class Sent:
    ack: str
    timeout: float  # seconds
    flood: bool


# Called with "waiting", "contacts", "heard" or "lost" and None, or "ack" and a code.
# "heard" means the radio picked up any transmission, from anyone.
EventHandler = Callable[[str, Any], None]


class Radio(Protocol):
    """Callers must finish one command before starting the next.

    Every command raises RadioError or RadioLost when it does not succeed.
    """

    async def connect(self, on_event: EventHandler) -> RadioInfo: ...
    async def close(self) -> None: ...
    async def set_time(self, now: int) -> None: ...
    async def battery(self) -> int: ...
    async def contacts(self) -> list[Contact]: ...
    async def get_channel(self, slot: int) -> tuple[str, bytes]: ...
    async def set_channel(self, slot: int, name: str, secret: bytes) -> None: ...
    async def next_message(self) -> Incoming | None: ...
    async def send_direct(self, key: str, text: str, timestamp: int, attempt: int) -> Sent: ...
    async def send_channel(self, slot: int, text: str, timestamp: int) -> None: ...
    async def reset_path(self, key: str) -> None: ...
    async def advertise(self) -> None: ...


class Session(Protocol):
    """The part of the chat service that the supervisor drives."""

    connected: bool

    async def run_session(self, radio: Radio) -> None: ...
    def set_status(self, status: str, detail: str = "") -> None: ...


async def supervise(
    make_radio: Callable[[], Radio],
    session: Session,
    delays: tuple[float, ...] = RETRY_DELAYS,
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
) -> None:
    """Connect, run until the connection ends, wait, and start again. Never returns."""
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
        failures = 0 if was_connected else failures
        delay = delays[min(failures, len(delays) - 1)]
        failures += 1
        log.warning("Radio offline: %s Trying again in %s s.", reason, delay)
        session.set_status("disconnected", reason)
        await sleep(delay)


class MeshCoreRadio:
    """The real radio, over Bluetooth or USB. See `Radio` for what each command does."""

    EVENTS = {
        EventType.MESSAGES_WAITING: "waiting",
        EventType.ADVERTISEMENT: "contacts",
        EventType.NEW_CONTACT: "contacts",
        EventType.PATH_UPDATE: "contacts",
        EventType.RX_LOG_DATA: "heard",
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

        for event_type, kind in self.EVENTS.items():
            device.subscribe(event_type, lambda event, kind=kind: on_event(kind, None))
        device.subscribe(EventType.ACK, lambda event: on_event("ack", event.payload.get("code")))

        details = await self._ask(device.commands.send_device_query())
        info = device.self_info
        return RadioInfo(
            name=info["name"],
            public_key=info["public_key"],
            max_channels=details.get("max_channels", 0),
            manual_add_contacts=info.get("manual_add_contacts", False),
            model=details.get("model", ""),
            version=details.get("ver", ""),
        )

    async def close(self) -> None:
        if self._device:
            await self._device.disconnect()

    async def _reply(self, command: Awaitable):
        event = await command
        if event.is_error():
            if not self._device.is_connected:
                raise RadioLost("The connection to the radio was lost.")
            reason = event.payload.get("code_string") or event.payload.get("reason") or "unknown"
            raise RadioError(f"The radio did not accept a command ({reason}).")
        return event

    async def _ask(self, command: Awaitable) -> Any:
        return (await self._reply(command)).payload

    async def set_time(self, now: int) -> None:
        await self._ask(self._device.commands.set_time(now))

    async def battery(self) -> int:
        return (await self._ask(self._device.commands.get_bat())).get("level", 0)

    async def contacts(self) -> list[Contact]:
        found = await self._ask(self._device.commands.get_contacts(lastmod=0))
        return [
            Contact(key, c["adv_name"], c["type"], c["last_advert"]) for key, c in found.items()
        ]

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
        return Incoming(
            kind="dm" if direct else "channel",
            text=message["text"],
            timestamp=message["sender_timestamp"],
            text_type=message["txt_type"],
            sender=message["pubkey_prefix"] if direct else "",
            slot=-1 if direct else message["channel_idx"],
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
