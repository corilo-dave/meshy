"""Says hello to another MeshCore radio. Run it by hand, from the project folder:

    python -m tools.hello --serial COM3 --announce            let others discover this radio
    python -m tools.hello --serial COM3 --to "Friend's name"  send "Hello world" to one person

Leave out --serial to use Bluetooth. It sets the radio's clock from this PC and
changes no other setting. It never reads messages, so none are lost.
"""

import argparse
import asyncio
import logging
import sys
import time

from meshcore import EventType

from tools.radio_check import CheckFailed, add_link_options, clean, connect

PERSON = 1
MAX_BYTES = 160


def find_person(contacts: dict, wanted: str) -> dict:
    """One person by name, or by the start of their key."""
    people = [c for c in contacts.values() if c["type"] == PERSON]
    found = [c for c in people if c["adv_name"].strip().lower() == wanted.strip().lower()]
    if not found and len(wanted) >= 6:
        found = [c for c in people if c["public_key"].startswith(wanted.lower())]
    if len(found) == 1:
        return found[0]
    if found:
        keys = ", ".join(c["public_key"][:12] for c in found)
        raise CheckFailed(f"Several people are called {wanted}. Use one of these keys: {keys}")
    known = "\n".join(f"  {clean(c['adv_name'])}" for c in people) or "  nobody yet"
    raise CheckFailed(
        f"This radio does not know {wanted}. It knows:\n{known}\n"
        "Ask them to announce their radio while yours is on, then try again."
    )


async def announce(radio) -> None:
    result = await radio.commands.send_advert(flood=True)
    if result.is_error():
        raise CheckFailed(f"The radio refused to announce itself: {result.payload}")
    print(f"Announced as {clean(radio.self_info['name'])}.")


async def say(radio, wanted: str, text: str) -> None:
    contacts = await radio.commands.get_contacts(lastmod=0)
    if contacts.is_error():
        raise CheckFailed(f"Could not read the contacts: {contacts.payload}")
    person = find_person(contacts.payload, wanted)

    # Listen before sending: the confirmation can come before send_msg returns.
    codes: set[str] = set()
    arrived = asyncio.Event()

    def on_ack(event) -> None:
        codes.add(event.payload.get("code"))
        arrived.set()

    radio.subscribe(EventType.ACK, on_ack)
    sent = await radio.commands.send_msg(
        person["public_key"], text, timestamp=int(time.time()), attempt=0
    )
    if sent.is_error():
        raise CheckFailed(f"The radio refused the message: {sent.payload}")
    print(f"Sent to {clean(person['adv_name'])}: {clean(text)}")

    expected = sent.payload["expected_ack"].hex()
    try:
        async with asyncio.timeout(sent.payload["suggested_timeout"] / 1000 * 1.2):
            while expected not in codes:
                arrived.clear()
                await arrived.wait()
    except TimeoutError:
        raise CheckFailed(
            "Not confirmed. It may still have arrived, so ask them before sending again."
        ) from None
    print("Delivered: their radio confirmed it.")


async def hello(args: argparse.Namespace) -> None:
    radio = await connect(args)
    try:
        # Refused when the radio's clock is already ahead, which is harmless.
        await radio.commands.set_time(int(time.time()))
        if args.announce:
            await announce(radio)
        if args.to:
            await say(radio, args.to, args.text)
    finally:
        await radio.disconnect()


def main() -> int:
    parser = argparse.ArgumentParser(description="Say hello to another MeshCore radio.")
    add_link_options(parser)
    parser.add_argument("--announce", action="store_true", help="let others discover this radio")
    parser.add_argument("--to", metavar="NAME", help="who to send to: their radio's name")
    parser.add_argument("--text", default="Hello world", help='default "%(default)s"')
    args = parser.parse_args()
    if not (args.announce or args.to):
        parser.error("say what to do: --announce, --to NAME, or both")
    if not args.text or len(args.text.encode("utf-8")) > MAX_BYTES:
        parser.error(f"the text must be 1 to {MAX_BYTES} bytes long")

    sys.stdout.reconfigure(errors="replace")
    logging.basicConfig(level=logging.WARNING, format="%(message)s")
    try:
        asyncio.run(hello(args))
    except KeyboardInterrupt:
        print("Stopped.")
        return 1
    except CheckFailed as error:
        print(f"\n{error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
