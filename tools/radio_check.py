"""Checks that this PC can talk to the MeshCore radio. Run it by hand:

    python tools/radio_check.py                  over Bluetooth
    python tools/radio_check.py --serial COM3    over USB

It shows the radio's name, model, firmware, contacts and channels, then prints
messages as they arrive. It changes no settings on the radio.
"""

import argparse
import asyncio
import json
import logging
import os
import sys
import time
from pathlib import Path

from meshcore import EventType, MeshCore

CONTACT_TYPES = {1: "person", 2: "repeater", 3: "room", 4: "sensor"}
MESSAGES = (EventType.CONTACT_MSG_RECV, EventType.CHANNEL_MSG_RECV, EventType.CHANNEL_DATA_RECV)

WARNING = """\
Reading messages REMOVES them from the radio. The official app will not show them
afterwards. Each one is saved to this file as it is read:

    {file}
"""

BLUETOOTH_HELP = """\
Could not connect over Bluetooth. Check that:
  - the radio is on, near this PC, and runs the Bluetooth companion firmware;
  - it is paired in Windows Settings (the PIN is on its screen, or 123456);
  - the MeshCore app on every phone is disconnected from it.
If several radios are near, choose one with --address."""

SERIAL_HELP = """\
Could not connect over USB. Check that:
  - the port is right (Device Manager, under Ports);
  - the radio runs the USB companion firmware, not the Bluetooth one;
  - no other program is using the port."""


class CheckFailed(Exception):
    """Something the owner should read, without a traceback."""


def clean(text: str) -> str:
    """Anyone on the mesh can send any text, so keep control codes off the screen."""
    return "".join(c if c.isprintable() else " " for c in text)


def add_link_options(parser: argparse.ArgumentParser) -> None:
    link = parser.add_mutually_exclusive_group()
    link.add_argument("--serial", metavar="PORT", help="use USB on this port, such as COM3")
    link.add_argument("--address", help="Bluetooth address, if more than one radio is near")
    parser.add_argument("--baud", type=int, default=115200, help="USB speed (default 115200)")


async def connect(args: argparse.Namespace) -> MeshCore:
    try:
        if args.serial:
            print(f"Connecting to {args.serial} ...")
            radio = await MeshCore.create_serial(args.serial, args.baud)
        else:
            print("Connecting over Bluetooth. This can take half a minute ...")
            radio = await MeshCore.create_ble(address=args.address)
    except Exception as error:
        help_text = SERIAL_HELP if args.serial else BLUETOOTH_HELP
        raise CheckFailed(f"{help_text}\n\nDetails: {type(error).__name__}: {error}") from error
    if radio is None:
        raise CheckFailed(
            "Connected, but the radio did not answer. It may not be running companion firmware."
        )
    return radio


async def describe(radio) -> tuple[dict, dict]:
    """Print what the radio knows. Returns its contacts and its channel names by slot."""
    info = radio.self_info
    device = await radio.commands.send_device_query()
    if device.is_error():
        raise CheckFailed(f"The radio did not describe itself: {device.payload}")
    print(f"\nName:      {clean(info['name'])}")
    print(f"Model:     {clean(device.payload.get('model', 'unknown'))}")
    print(f"Firmware:  {clean(device.payload.get('ver', 'unknown'))}")
    if info.get("manual_add_contacts"):
        print("New people must be approved in the official app (manual add is on).")

    result = await radio.commands.get_contacts(lastmod=0)
    if result.is_error():
        raise CheckFailed(f"Could not read the contacts: {result.payload}")
    contacts = result.payload
    print(f"\nContacts: {len(contacts)}")
    for contact in sorted(contacts.values(), key=lambda c: c["adv_name"].lower()):
        kind = CONTACT_TYPES.get(contact["type"], f"type {contact['type']}")
        print(f"  {clean(contact['adv_name'])}  ({kind}, {contact['public_key'][:12]})")

    # Only names are shown. The keys come with them and must stay off the screen.
    slots = device.payload.get("max_channels", 0)
    channels = {}
    unreadable = []
    for slot in range(slots):
        channel = await radio.commands.get_channel(slot)
        if channel.is_error():
            unreadable.append(slot)
        elif channel.payload["channel_name"]:
            channels[slot] = channel.payload["channel_name"]
    print(f"\nChannels: {len(channels)} of {slots} slots used")
    for slot, name in channels.items():
        print(f"  {slot}: {clean(name)}")
    if unreadable:
        print(f"  Could not read slots {', '.join(map(str, unreadable))}")
    return contacts, channels


def save(file: Path, event) -> None:
    """Put one message safely on disk. The radio no longer has it."""
    record = {"received_at": int(time.time()), "kind": event.type.value, **event.payload}
    line = json.dumps(
        record, ensure_ascii=False, default=lambda v: v.hex() if isinstance(v, bytes) else str(v)
    )
    with file.open("a", encoding="utf-8") as out:
        out.write(line + "\n")
        out.flush()
        os.fsync(out.fileno())


def show(event, contacts: dict, channels: dict) -> None:
    message = event.payload
    if event.type == EventType.CONTACT_MSG_RECV:
        prefix = message["pubkey_prefix"]
        names = [c["adv_name"] for key, c in contacts.items() if key.startswith(prefix)]
        source = names[0] if names else f"unknown {prefix}"
    elif event.type == EventType.CHANNEL_MSG_RECV:
        slot = message["channel_idx"]
        source = f"channel {channels.get(slot, slot)}"
    else:
        source = "channel data"
    print(f"{time.strftime('%H:%M:%S')}  [{clean(source)}]  {clean(message.get('text', ''))}")


async def receive(
    radio, file: Path, contacts: dict, channels: dict, stop: asyncio.Event, wake: asyncio.Event
) -> None:
    """Read messages until told to stop. Each is saved before the next is asked for."""
    errors = 0
    while not stop.is_set():
        wake.clear()
        event = await radio.commands.get_msg()
        if event.type in MESSAGES:
            errors = 0
            save(file, event)
            show(event, contacts, channels)
        elif event.type == EventType.NO_MORE_MSGS:
            errors = 0
            try:
                await asyncio.wait_for(wake.wait(), timeout=30)
            except TimeoutError:
                pass  # look again anyway, in case a notice was missed
        else:
            errors += 1
            if errors > 5:
                raise CheckFailed(f"The radio stopped answering: {event.payload}")
            await asyncio.sleep(0.5)


async def listen(radio, file: Path, contacts: dict, channels: dict) -> None:
    stop, wake, lost = asyncio.Event(), asyncio.Event(), asyncio.Event()

    def on_disconnect(_event) -> None:
        for flag in (lost, stop, wake):
            flag.set()

    radio.subscribe(EventType.MESSAGES_WAITING, lambda _event: wake.set())
    radio.subscribe(EventType.DISCONNECTED, on_disconnect)
    print("\nWaiting for messages. Press Ctrl+C to stop.\n")
    reading = asyncio.create_task(receive(radio, file, contacts, channels, stop, wake))
    try:
        await asyncio.shield(reading)
    except asyncio.CancelledError:
        # Ctrl+C. A message may be on its way and already gone from the radio, so
        # let the current read finish.
        print("Stopping ...")
        stop.set()
        wake.set()
        await reading
        raise
    if lost.is_set():
        raise CheckFailed("The connection to the radio was lost.")


async def check(args: argparse.Namespace, read_messages: bool) -> None:
    radio = await connect(args)
    try:
        contacts, channels = await describe(radio)
        if read_messages:
            await listen(radio, args.file, contacts, channels)
    finally:
        await radio.disconnect()


def main() -> int:
    parser = argparse.ArgumentParser(description="Check the connection to the MeshCore radio.")
    add_link_options(parser)
    parser.add_argument(
        "--file",
        type=Path,
        default=Path("data/radio-check-messages.jsonl"),
        help="where received messages are saved (default %(default)s)",
    )
    args = parser.parse_args()

    # Names can hold emoji, which a redirected Windows console cannot always print.
    sys.stdout.reconfigure(errors="replace")
    logging.basicConfig(level=logging.WARNING, format="%(message)s")

    print(WARNING.format(file=args.file.resolve()))
    try:
        answer = input("Read messages too? Type yes, or press Enter to only look: ")
    except EOFError:
        answer = ""
    read_messages = answer.strip().lower() in ("y", "yes")

    try:
        if read_messages:
            # Fail now rather than after a message has left the radio.
            args.file.parent.mkdir(parents=True, exist_ok=True)
            args.file.open("a", encoding="utf-8").close()
        asyncio.run(check(args, read_messages))
    except KeyboardInterrupt:
        print("Stopped.")
    except (CheckFailed, OSError) as error:
        print(f"\n{error}", file=sys.stderr)
        return 1
    else:
        print("\nThe radio check passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
