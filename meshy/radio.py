"""What the chat needs from a radio, and the loop that keeps one connected.

Only this file may import `meshcore`. The real radio is step 4 in docs/spec.md and is
not built yet, so for now only the simulated one in fake_radio.py works.
"""

import asyncio
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any, Protocol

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


# Called with "waiting", "contacts" or "lost" and None, or "ack" and a code.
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


def unavailable(transport: str) -> Radio:
    raise RadioError(f"Meshy cannot use a real radio yet (transport is {transport}).")
