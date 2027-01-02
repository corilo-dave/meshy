"""The simulated radio of "Look around": a neighbourhood that is well set up, with several
groups full of people, open channels, repeaters, a room and a sensor. Its people answer, confirm,
and now and then write by themselves, so that every screen has something to show.
"""

import asyncio
import itertools
import json
import time
from dataclasses import asdict, replace

from . import bulletins, receipts
from .db import Database
from .fake_radio import DemoRadio, fake_key
from .nearby import hashtag_secret
from .radio import Contact, EventHandler, Incoming, RadioInfo, Sent, Telemetry

# name, latitude, longitude, hops
PEOPLE = (
    ("Ann", 49.2712, -123.1571, 0),
    ("Ben", 49.2655, -123.1688, 0),
    ("Chloe", 49.2843, -123.1211, 1),
    ("Grandma June", 49.2411, -123.1132, 2),
    ("Oak Street 9", 49.2689, -123.1549, 0),
    ("Oak Street 14", 49.2683, -123.1541, 0),
    ("Marco", 49.2677, -123.1526, 0),
    ("Priya", 49.2699, -123.1533, 1),
    ("Sam", 49.2671, -123.1557, 1),
    ("Walter", 49.2666, -123.1502, 1),
    ("Ines", 49.2722, -123.1478, 1),
    ("Noah", 49.2931, -123.1377, 2),
    ("Fatima", 49.2487, -123.1005, 2),
    ("Liam", 49.2266, -123.0451, 3),
    ("Hiro", 49.3204, -123.0724, 2),
    ("Dana", 49.3367, -123.0412, 3),
    ("Zoe", 49.2799, -123.0998, 2),
    ("Tomas", 49.3411, -123.1588, 3),
)
FAMILY = "Family"
GROUPS = {  # who has written there. Our name is not in it.
    FAMILY: ("Ann", "Ben", "Chloe", "Grandma June"),
    "Oak Street": (
        *("Oak Street 9", "Oak Street 14", "Marco", "Priya", "Sam", "Walter", "Ines", "Ann"),
    ),
    "Search team": (
        *("Hiro", "Dana", "Tomas", "Liam", "Noah", "Fatima", "Zoe", "Marco", "Ines", "Ben"),
        *("Sam", "Priya"),
    ),
    "Book club": ("Zoe", "Walter", "Fatima"),
    "School parents": ("Ann", "Priya", "Noah", "Liam", "Ines"),
}
CIRCLE = (FAMILY, "Oak Street", "Hiro")  # ours. And those who have us in theirs:
COUNT_ON_US = {"Ann", "Ben", "Chloe", "Oak Street 9", "Marco", "Priya"}
NO_CHECKS = "Walter"  # never let us check that radio
SOMETIMES = "Grandma June"  # every second time, that radio is out of reach
SLOW = {"Grandma June", "Walter", "Tomas"}  # they do not press "Got it"
# Radios that several people share. They take turns to answer, and say who it is (writers.py).
SHARED = {"Oak Street 14": ("Omar", "Lina", "Yusuf"), "Ann": ("Ann", "Leo")}
IN_PRIVATE = (
    ("Oak Street 14", "(Omar) Thanks for the ladder, I bring it back tonight"),
    ("Oak Street 14", "(Lina) Yusuf has a cough, so no swimming today"),
    ("Oak Street 14", "(Yusuf) Can I borrow your football?"),
    ("Oak Street 14", "(Lina) [OK] All home now"),
    ("Ann", "(Leo) Mum asks if you have eggs"),
    ("Ann", "Can you call Grandma when the phones are back?"),
    ("Hiro", "Hi, new here!"),
)
OPEN = ("#weather", "#meshy", "#northshore", "#hiking")
TALK = (  # where, who, what. {me} is our radio.
    (FAMILY, "Ann", "Home by six, picking up bread"),
    (FAMILY, "Grandma June", "All well here. Kettle is on."),
    (FAMILY, "Chloe", "Practice went fine on my side"),
    (FAMILY, "Ben", "[OK] At work, all good (Kitsilano, Vancouver)"),
    ("Oak Street", "Oak Street 14", "(Omar) We have a generator if anyone needs to charge a phone"),
    ("Oak Street", "Sam", "Is the tap water brown for anyone else?"),
    ("Oak Street", "Priya", "[QUESTION] Who has the key to the shed?"),
    ("Oak Street", "Walter", "I have it. Come by any time."),
    ("Oak Street", "Ines", "Thanks Walter"),
    ("Oak Street", "Oak Street 9", "(Ruth) Street meeting on Thursday at 7, at our place"),
    ("Oak Street", "Ann", "(Leo) We will be there"),
    ("Oak Street", "Marco", "@[{me}] can you bring the folding table on Thursday?"),
    ("Search team", "Hiro", "[MEET] Trailhead at 8:30 at 49.35120,-123.02180"),
    ("Search team", "Dana", "[COMING] 20 minutes"),
    ("Search team", "Tomas", "Radio check from the ridge"),
    ("Search team", "Liam", "Loud and clear"),
    ("Search team", "Noah", "Same here, two hops"),
    ("Search team", "Fatima", "I bring the first aid kit"),
    ("Search team", "Zoe", "CAN HELP - Zoe: I have a spare battery"),
    ("Search team", "Marco", "Running late, start without me"),
    ("Search team", "Ines", "Map prints are in my car"),
    ("Search team", "Ben", "Copy"),
    ("Search team", "Sam", "Copy, on the lower trail"),
    ("Search team", "Priya", "Base is staffed until noon"),
    ("Book club", "Zoe", "Chapter 9 for next week?"),
    ("Book club", "Walter", "I am only at 4"),
    ("Book club", "Fatima", "Take your time, Walter"),
    ("School parents", "Noah", "Pick-up is at the north gate this week"),
    ("School parents", "Priya", "Thank you!"),
    ("School parents", "Liam", "Can someone take Mia on Friday?"),
    ("School parents", "Ann", "I can take her"),
    ("School parents", "Priya", "[TEST] Practice, please answer"),
    ("School parents", "Ines", "[UPDATE] School closes at 14:00 on Friday"),
    ("Public", "Zoe", "Good morning, mesh 👋"),
    ("Public", "Walter", "POWER - Kitsilano: out, within 2 km, since noon | 12h @49.268,-123.160"),
    ("Public", "Dana", "Anyone hearing the Seymour repeater today?"),
    ("#weather", "Tomas", "WEATHER - Lynn Valley: 7C, rain, wind SW 15 | 6h @49.337,-123.040"),
    ("#meshy", "Hiro", "HELLO - Hiro, Lonsdale, North Vancouver: New on Meshy, I have a repeater"),
    ("#meshy", "Fatima", "HELLO - Fatima, Mount Pleasant, Vancouver: Hello neighbours"),
    ("#northshore", "Dana", "Trail 12 is open again"),
    ("#hiking", "Liam", "Snow above 900 m, bring spikes"),
)  # fmt: skip
SMALL_TALK = (
    (FAMILY, "Ann", "(Leo) Still at the shop"),
    ("Oak Street", "Sam", "Water is clear again"),
    ("Search team", "Liam", "Battery at 60%"),
    ("Book club", "Zoe", "Tea at mine this time"),
    ("School parents", "Noah", "Found a blue scarf, whose is it?"),
    ("Public", "Dana", "Seymour is back"),
)
ANSWERS = ("Got your message, thanks", "Good to hear from you", "Copy, all clear here")


def group_secret(name: str) -> bytes:
    return bytes.fromhex(fake_key(f"group {name}")[:32])


class TownRadio(DemoRadio):
    """With a database, it is the same radio the next time: its name, settings, people and
    channels are kept there, as a real one keeps them in itself."""

    def __init__(self, name: str = "Simulated radio", memory: Database | None = None):
        super().__init__(name)
        self.memory = memory
        self.delay = 0.01
        now = int(time.time())
        devices = [
            replace(person, last_advert=now - 900) for person in self.people if person.type != 1
        ]
        self.people = devices + [
            Contact(fake_key(who), who, 1, now - 600 * (i + 1), hops, (lat, lon))
            for i, (who, lat, lon, hops) in enumerate(PEOPLE)
        ]
        public = self.channels[0]
        self.channels = [public, *((name, hashtag_secret(name)) for name in OPEN)]
        self.channels += [(name, group_secret(name)) for name in GROUPS]
        self.slots = {name: slot for slot, (name, _) in enumerate(self.channels)}
        self.channels += [("", bytes(16))] * (20 - len(self.channels))
        self.info = replace(self.info, max_channels=len(self.channels))
        self.inbox.clear()
        for i, (where, who, text) in enumerate(TALK):
            self.inbox.append(self._said(where, who, text, now - 60 * (len(TALK) - i)))
        self.asked: dict[str, int] = {}  # how often, by public key
        self.turns = {name: itertools.cycle(people) for name, people in SHARED.items()}
        for i, (who, text) in enumerate(IN_PRIVATE):
            sender = fake_key(who)[:12]
            self.inbox.append(Incoming("dm", text, now - 50 + i, sender=sender, snr=8, hops=0))
        if memory and (saved := memory.get("town")):
            self._recall(json.loads(saved))

    def _remember(self) -> None:
        if self.memory:
            town = {
                "info": asdict(self.info),
                "people": [asdict(person) for person in self.people],
                "channels": [(name, secret.hex()) for name, secret in self.channels],
            }
            self.memory.set("town", json.dumps(town))

    def _recall(self, town: dict) -> None:
        def spot(of: dict) -> tuple | None:
            return tuple(of["position"]) if of["position"] else None

        self.info = RadioInfo(**{**town["info"], "position": spot(town["info"])})
        heard = {person.public_key: person.last_advert for person in self.people}  # lately again
        self.people = [
            Contact(
                **{
                    **person,
                    "position": spot(person),
                    "path": tuple(person["path"]),
                    "last_advert": heard.get(person["public_key"], person["last_advert"]),
                }
            )
            for person in town["people"]
        ]
        self.channels = [(name, bytes.fromhex(secret)) for name, secret in town["channels"]]
        self.inbox.clear()  # all of it was read the first time

    def _said(self, where: str, who: str, text: str, when: int) -> Incoming:
        hops = next(person[3] for person in PEOPLE if person[0] == who)
        words = f"{who}: {text.replace('{me}', self.info.name)}"
        path = self.far[-hops:] if hops else ()
        signal = {"snr": 9 - 3 * hops, "hops": hops, "path": path}
        return Incoming("channel", words, when, slot=self.slots[where], **signal)

    def _by(self, name: str, text: str) -> str:
        return f"({next(self.turns[name])}) {text}" if name in self.turns else text

    async def connect(self, on_event: EventHandler) -> RadioInfo:
        info = await super().connect(on_event)
        self._talk = asyncio.create_task(self._keep_talking())
        self._remember()
        return info

    async def close(self) -> None:
        self._talk.cancel()
        self._remember()
        await super().close()

    async def _keep_talking(self) -> None:
        for where, who, text in SMALL_TALK * 20:
            await asyncio.sleep(self.random.uniform(60, 150))
            if self.channels[self.slots[where]][0] == where:  # or one left it
                self.deliver(self._said(where, who, text, int(time.time())))

    async def request_telemetry(self, key: str) -> Sent:
        """Slow enough to be watched, and not everybody answers."""
        who = next((name for name, *_ in PEOPLE if fake_key(name) == key), None)
        if not who:
            return await super().request_telemetry(key)
        await self._command("request_telemetry", key)
        tag = f"tag {len(self.log)}"
        self.asked[key] = self.asked.get(key, 0) + 1
        if who != NO_CHECKS and not (who == SOMETIMES and self.asked[key] % 2 == 0):
            volts = round(self.random.uniform(3.45, 4.1), 2)
            answer = Telemetry(tag, ({"channel": 1, "type": "voltage", "value": volts},))
            wait = self.random.uniform(0.5, 1.2)
            asyncio.get_running_loop().call_later(wait, self.emit, "telemetry", answer)
        return Sent(tag, 1.5, flood=True)

    def _answer_channel(self, slot: int, text: str, timestamp: int) -> None:
        """In a group, one after the other says "Got it", and somebody writes back."""
        name = self.channels[slot][0]
        members = GROUPS.get(name)
        if not members or receipts.read(text):
            return super()._answer_channel(slot, text, timestamp)
        report = bulletins.read(text)
        if bulletins.is_report(report):
            got = sure = bulletins.write_got(report, self.info.name)
        else:
            ours = {"text": text, "sender_ts": timestamp, "sender_name": self.info.name}
            got = receipts.write([ours])
            sure = receipts.write([ours], circle=True)
        wait = 1.5
        for who in members:
            if who in SLOW and name != FAMILY:
                continue
            wait += self.random.uniform(0.8, 2.5)
            words = sure if who in COUNT_ON_US else got
            self._later(wait, [self._said(name, who, words, timestamp + int(wait))])
        words = self.random.choice(ANSWERS)
        self._later(wait + 1.5, [self._said(name, members[0], words, timestamp + int(wait) + 2)])
