"""Services: reports in a fixed shape that Meshy draws, and anyone else can still read.

    WEATHER - Deep Cove: 8C, rain, wind SW 20, river rising | 6h, every 3h @49.328,-122.953
    POWER - Lynn Valley: out, since noon | 12h
    POWER - Lynn Valley: out | for now
    POWER - Lynn Valley: out, within 2 km, since noon | 12h
    POWER - Lynn Valley: no longer applies | ended
    NOTICE - Map pin: Road closed | 24h @49.281,-123.120
    NOTICE - Main St: Store closed (shop), blue, back on Monday | for now
    NOTICE - Main St, Store closed: no longer applies | ended
    ALERT - Main St: Flooding (warning), within 1 km, move uphill | for now
    TELEMETRY - Stanley Park: heard @[Alice] at 15:26 (k3f9), 5 hops, SNR -5 dB,
        about 24 km, via 8e>a1>2c | 6h @49.297,-123.140
    GOT IT - POWER - Lynn Valley: thanks, Alice

The first word says what it is, and so how to draw it. After the bar come how long it holds,
when to expect the next one, and where it is about. "Within 2 km" is how far it reaches, as
its sender estimates. All but the place, one value and the time can be left out. A new kind
of service is a new entry in KINDS and a way to draw it.
A NOTICE is what Meshy's own form writes: a name on a pin, in the sender's own words. A symbol, a
colour, how far it reaches and more words can follow. There can be several at one place, so what it
says is a part of its name. One that gets another name says "formerly" and the one before, so
that it stays the same bulletin. Without a place in words it says "Map pin". An ALERT is the same,
but sounds an alarm at the homes that get it (alerts.py). The other kinds came before it. Meshy
still draws them, and sensors send WEATHER, but the form no longer offers them.
TELEMETRY tells someone how their message arrived. The four characters name that message, as in
receipts.py, and "via" has the repeaters on its way, by the start of their keys.
Like every message, it proves nothing about who sent it.
"""

import re
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .db import Database

SKIES = ("clear", "partly cloudy", "cloudy", "fog", "drizzle", "rain", "heavy rain")
SKIES += ("snow", "storm", "smoke")
# What people report about their surroundings: its possible states, and how good each is.
STATES = {
    "POWER": {"out": "bad", "flickering": "poor", "on": "good"},
    "WATER": {"out": "bad", "boil first": "poor", "on": "good"},
    "ROAD": {"closed": "bad", "difficult": "poor", "open": "good"},
    "PHONES": {"out": "bad", "weak": "poor", "working": "good"},
    "SHELTER": {"closed": "bad", "full": "poor", "open": "good"},
    "FOOD": {"none": "bad", "running low": "poor", "available": "good"},
    # For a protest. Every Meshy shows all of them, whichever set its own menu offers.
    "GATHERING": {"ended": "bad", "moving": "poor", "here": "good"},
    "POLICE": {"moving in": "bad", "blocking": "bad", "present": "poor", "gone": "good"},
    "SURVEILLANCE": {"ID checks": "bad", "cameras": "poor", "drone": "poor", "gone": "good"},
    "EXIT": {"blocked": "bad", "crowded": "poor", "clear": "good"},
    "MEDIC": {"needed": "bad", "gone": "poor", "here": "good"},
    "AIR": {"tear gas": "bad", "smoke": "poor", "clear": "good"},
}
# What a notice can show on the map. The page must offer the same ones.
SYMBOLS = ("pin", "warning", "info", "shop", "road", "bridge", "tree", "fire", "medical", "food")
SYMBOLS += ("people", "power", "water", "shelter", "phone", "police", "eye", "exit", "air")
SYMBOLS += ("weather", "heads", "risk", "update", "clear")  # which are offered: signs.py
COLOURS = ("red", "orange", "yellow", "green", "blue", "purple")
NO_PLACE = ("Map pin", "Somewhere")  # with a position, and without one
WINDS = ("N", "NE", "E", "SE", "S", "SW", "W", "NW")
OPEN_END = 24  # hours: "for now" is old news after this long without an update
SOON_OLD = 2  # the same, for what changes within the hour
FAST = ("GATHERING", "POLICE", "SURVEILLANCE", "EXIT", "MEDIC", "AIR")
KEPT = 24 * 3600  # an ended report stays listed this long
LOOK_BACK = 14 * 24 * 3600

SHAPE = re.compile(
    r"(?P<kind>[A-Z]+) - (?P<place>[^:|@]{1,30}): (?P<body>[^|]{1,140})"
    r"\| (?:(?P<valid>\d{1,3})h|for now)(?:, every (?P<every>\d{1,3})h)?"
    r"(?: @(?P<lat>-?\d{1,2}(?:\.\d{1,5})?),(?P<lon>-?\d{1,3}(?:\.\d{1,5})?))?"
)


# A message cannot be unsent, so the sender says that their report is over.
END = re.compile(r"(?P<kind>[A-Z]+) - (?P<place>[^:|@]{1,62}): no longer applies \| ended")
# Someone says that they got a report. The name is that of its sender, for where many write.
GOT = re.compile(r"GOT IT - (?P<kind>[A-Z]+) - (?P<place>[^:|@]{1,62}): thanks(?:, (?P<to>.+))?")
REACH = re.compile(r"within (\d{1,3}(?:\.\d{1,2})?) (km|m)")
FORMERLY = re.compile(r"formerly (.{1,30})")
UNSENT = ("queued", "failed")
PINS = ("notice", "alert")  # one bulletin can be either: sounding an alarm is an option
VERSIONS = 20  # of one bulletin, that the page is told about


@dataclass(frozen=True)
class Kind:
    read: Callable[[str], dict | None]
    write: Callable[[dict], str]
    chart: str | None = None  # the value to draw over time


def _number(pattern: str, text: str, low: float, high: float) -> float | None:
    found = re.fullmatch(pattern, text)
    value = float(found[1]) if found else None
    if value is None or not low <= value <= high:
        return None
    return int(value) if value == int(value) else value


def _reach(parts: list[str]) -> tuple[float | None, list[str]]:
    """How far it reaches, in km, and the parts that say something else."""
    for i, part in enumerate(parts):
        found = REACH.fullmatch(part)
        km = float(found[1]) / (1 if found[2] == "km" else 1000) if found else 0
        if 0.05 <= km <= 100:
            return km, parts[:i] + parts[i + 1 :]
    return None, parts


def _reach_words(values: dict) -> str:
    km = values.get("within")
    if not km:
        return ""
    return f"within {km:g} km" if km >= 1 else f"within {km * 1000:.0f} m"


def read_weather(body: str) -> dict | None:
    values: dict = {}
    notes = []
    within, parts = _reach([part.strip() for part in body.split(",")])
    for part in parts:
        wind = re.fullmatch(rf"wind (?:({'|'.join(WINDS)}) )?(\d{{1,3}})", part)
        numbers = {
            "temperature": _number(r"(-?\d{1,2}(?:\.\d)?)C", part, -60, 60),
            "gusts": _number(r"gusts (\d{1,3})", part, 0, 400),
            "humidity": _number(r"humidity (\d{1,3})", part, 0, 100),
        }
        number = next(((k, v) for k, v in numbers.items() if v is not None), None)
        if number:
            values.setdefault(*number)
        elif part in SKIES:
            values.setdefault("sky", part)
        elif wind and int(wind[2]) <= 400:
            values.setdefault("wind", int(wind[2]))
            values.setdefault("wind_from", wind[1])
        elif part:
            notes.append(part)
    if not values:
        return None  # only words, so it is just a message
    if within:
        values["within"] = within
    return {**values, "note": ", ".join(notes)}


def write_weather(values: dict) -> str:
    parts = []
    if values.get("temperature") is not None:
        parts.append(f"{values['temperature']:g}C")
    if values.get("sky"):
        parts.append(values["sky"])
    if values.get("wind") is not None:
        parts.append(" ".join(filter(None, ("wind", values.get("wind_from"), str(values["wind"])))))
    for name in ("gusts", "humidity"):
        if values.get(name) is not None:
            parts.append(f"{name} {values[name]}")
    if values.get("within"):
        parts.append(_reach_words(values))
    if values.get("note"):
        parts.append(_clean(values["note"]))
    return ", ".join(parts)


def status(states: dict[str, str]) -> Kind:
    """A kind of report that starts with one of a few states. The rest is a note."""

    def read_status(body: str) -> dict | None:
        state, *parts = (part.strip() for part in body.split(","))
        within, notes = _reach(parts)
        level = states.get(state)
        if not level:
            return None
        values = {"state": state, "level": level, "note": ", ".join(notes)}
        return {**values, "within": within} if within else values

    def write_status(values: dict) -> str:
        parts = (values.get("state"), _reach_words(values), _clean(values.get("note") or ""))
        return ", ".join(filter(None, parts))

    return Kind(read_status, write_status)


def read_notice(body: str) -> dict | None:
    title, *parts = (part.strip() for part in body.split(","))
    within, notes = _reach(parts)
    found = re.fullmatch(rf"(.+) \(({'|'.join(SYMBOLS)})\)", title)
    title, symbol = found.groups() if found else (title, "pin")
    if not 1 <= len(title) <= 30:
        return None
    colour = next((part for part in notes if part in COLOURS), None)
    if colour:
        notes.remove(colour)
    was = next((part for part in notes if FORMERLY.fullmatch(part)), None)
    if was:
        notes.remove(was)
    values = {"title": title, "symbol": symbol, "note": ", ".join(notes)}
    if was:
        values["was"] = FORMERLY.fullmatch(was)[1]
    if colour:
        values["colour"] = colour
    return {**values, "within": within} if within else values


def read_alert(body: str) -> dict | None:
    values = read_notice(body)
    return values and {**values, "level": "bad"}


def write_notice(values: dict) -> str:
    title = _clean(re.sub(r"[,()]", " ", values.get("title") or ""))
    if not title:
        return ""
    if (values.get("symbol") or "pin") != "pin":
        title += f" ({values['symbol']})"
    note = _clean(values.get("note") or "")
    was = _clean(re.sub(r"[,()]", " ", values.get("was") or ""))
    parts = (title, values.get("colour"), _reach_words(values), was and f"formerly {was}", note)
    return ", ".join(filter(None, parts))


HEARD = re.compile(r"heard @\[([^\]]{1,40})\](?: at (\d{1,2}:\d{2}))?(?: \(([0-9a-z]{4})\))?")
VIA = re.compile(r"via ((?:[0-9a-f]{2}){1,3}(?:>(?:[0-9a-f]{2}){1,3})*)")


def read_telemetry(body: str) -> dict | None:
    first, *parts = (part.strip() for part in body.split(","))
    heard = HEARD.fullmatch(first)
    if not heard:
        return None
    values: dict = {"about": heard[1], "heard_at": heard[2], "code": heard[3]}
    notes = []
    for part in parts:
        hops = re.fullmatch(r"(\d{1,2}) hops?", part)
        snr = _number(r"SNR (-?\d{1,2}(?:\.\d{1,2})?) dB", part, -40, 40)
        km = _number(r"about (\d{1,5}(?:\.\d)?) km", part, 0, 20000)
        via = VIA.fullmatch(part)
        if part == "direct":
            values.setdefault("hops", 0)
        elif hops:
            values.setdefault("hops", int(hops[1]))
        elif snr is not None:
            values.setdefault("snr", snr)
        elif km is not None:
            values.setdefault("km", km)
        elif via:
            values.setdefault("via", via[1].split(">"))
        elif part:
            notes.append(part)
    return {**values, "note": ", ".join(notes)}


def write_telemetry(values: dict) -> str:
    # A name goes in as its radio writes it, because other apps look for just that.
    name = re.sub(r"[\[\],|]", " ", values.get("about") or "").strip()
    if not name:
        return ""
    first = f"heard @[{name}]"
    if values.get("heard_at"):
        first += f" at {values['heard_at']}"
    if values.get("code"):
        first += f" ({values['code']})"
    parts = [first]
    hops = values.get("hops")
    if hops is not None:
        parts.append("direct" if hops == 0 else f"{hops} hop{'' if hops == 1 else 's'}")
    if values.get("snr") is not None:
        parts.append(f"SNR {values['snr']:g} dB")
    if values.get("km"):
        parts.append(f"about {values['km']:g} km")
    if values.get("via"):
        parts.append("via " + ">".join(values["via"]))
    return ", ".join([*parts, *filter(None, [_clean(values.get("note") or "")])])


KINDS = {"WEATHER": Kind(read_weather, write_weather, "temperature")}
KINDS["NOTICE"] = Kind(read_notice, write_notice)
KINDS["ALERT"] = Kind(read_alert, write_notice)
KINDS["TELEMETRY"] = Kind(read_telemetry, write_telemetry)
KINDS |= {word: status(states) for word, states in STATES.items()}


def _clean(text: str) -> str:
    """Leaves out what would break the shape."""
    printable = "".join(c for c in text if c.isprintable())
    return " ".join(re.sub(r"[|@]", " ", printable).split())


def read(text: str) -> dict | None:
    """What a message reports, or None if it is an ordinary message."""
    got = GOT.fullmatch(text.strip())
    if got and got["kind"] in KINDS:
        about = {"kind": got["kind"].lower(), "place": got["place"].strip()}
        return {**about, "to": got["to"], "receipt": True}
    over = END.fullmatch(text.strip())
    if over and over["kind"] in KINDS:
        return {"kind": over["kind"].lower(), "place": over["place"].strip(), "withdrawn": True}
    found = SHAPE.fullmatch(text.strip())
    kind = KINDS.get(found["kind"]) if found else None
    values = kind.read(found["body"]) if kind else None
    valid = int(found["valid"]) if found and found["valid"] else None
    if not values or (valid is not None and not 1 <= valid <= 240):
        return None
    position = None
    if found["lat"]:
        position = [float(found["lat"]), float(found["lon"])]
        if abs(position[0]) > 90 or abs(position[1]) > 180:
            return None
    return {
        "kind": found["kind"].lower(),
        "place": found["place"].strip(),
        "values": values,
        "valid": valid,  # hours, or None if nobody knows how long it will last
        "every": int(found["every"]) or None if found["every"] else None,
        "position": position,
        "withdrawn": False,
    }


def write(
    kind: str,
    place: str,
    values: dict,
    valid: int | None,
    every: int | None,
    position: tuple[float, float] | None,
) -> str:
    place = _clean(place.replace(":", " "))
    if not place and kind.upper() in ("NOTICE", "ALERT"):
        place = NO_PLACE[0] if position else NO_PLACE[1]
    text = f"{kind.upper()} - {place}: {KINDS[kind.upper()].write(values)} | "
    text += f"{valid}h" if valid else "for now"
    if every:
        text += f", every {every}h"
    if position:
        text += f" @{position[0]:.3f},{position[1]:.3f}"  # about 100 m
    return text


def open_end(kind: str) -> int:
    return SOON_OLD if kind.upper() in FAST else OPEN_END


def name_of(report: dict) -> str:
    """What a report is about. A notice needs more than its place, and telemetry its message."""
    values = report.get("values", {})
    title = values.get("title") or values.get("code")
    return f"{report['place']}, {_clean(title.replace(':', ' '))}" if title else report["place"]


def write_end(report: dict) -> str:
    return f"{report['kind'].upper()} - {name_of(report)}: no longer applies | ended"


def write_got(report: dict, to: str | None) -> str:
    name = _clean(to or "")
    thanks = f"thanks, {name}" if name else "thanks"
    return f"GOT IT - {report['kind'].upper()} - {name_of(report)}: {thanks}"


def is_report(service: dict | None) -> bool:
    return bool(service) and not service.get("receipt") and not service["withdrawn"]


def overview(db: "Database") -> list[dict]:
    return [service for service in everything(db) if not service["removed"]]


def family(kind: str) -> str:
    """A notice that turns into an alert is still the same bulletin."""
    return "pin" if kind in PINS else kind


def everything(db: "Database") -> list[dict]:
    """The latest report of each service, the newest first, with its earlier versions.

    Only the sender can take a report back, so the same sender, conversation and place have
    to match. A private message and a room prove who that is. In a group or channel it is only
    a name, and somebody could use another's.

    A report of ours is listed even if it did not get through, with its status. `got` says
    who confirmed the latest version of a report, and `confirmed` what became of our own
    confirmation. `removed` is "sender" if they took it back, or "here" if it is hidden.
    `first` is the message that it began with, which stays the same through every change.
    What was cleared from the list of the removed ones is left out. A new message about it is not.
    One of ours counts as removed at once, and `removal` says if others may not know yet."""
    now = int(time.time())
    hidden = db.hidden_reports()
    withdrawn = set()
    removals: dict[tuple, str] = {}  # of ours, that did not get through (yet)
    receipts: list[dict] = []
    services: dict[tuple, dict] = {}
    renamed: dict[tuple, tuple] = {}  # an earlier title, and the bulletin that it became
    words = ["GOT IT - ", *(f"{word} - " for word in KINDS)]
    for message in db.starting_with(words, now - LOOK_BACK):  # the newest first
        report = message["service"]
        if not report:
            continue
        mine = message["direction"] == "out"
        if report.get("receipt"):
            kind = family(report["kind"])
            about = (message["conversation_id"], kind, report["place"].casefold())
            receipts.append({"about": about, "mine": mine, "to": report["to"], **_who(message)})
            continue
        author = "" if mine else message["sender_name"]
        chat = message["conversation_id"]
        kind = family(report["kind"])
        key = (chat, mine, author, kind, name_of(report).casefold())
        if report["withdrawn"] and key not in services and key not in withdrawn:
            withdrawn.add(key)
            # Only a private message is confirmed, so in a channel "sent" is the end of it.
            waiting = ("sending", "sent") if chat.startswith("dm-") else ("sending",)
            if mine and message["status"] in (*UNSENT, *waiting):
                removals[key] = "sending" if message["status"] in waiting else message["status"]
        if report["withdrawn"]:
            continue
        chart = KINDS[report["kind"].upper()].chart
        value = report["values"].get(chart) if chart else None
        point = {"id": message["id"], "at": message["created_at"], "value": value}
        point |= {name: report[name] for name in ("kind", "place", "values", "valid", "position")}
        # The newest come first, so whoever named this title last is what it became.
        title = report["values"].get("title", "").casefold() if kind == "pin" else ""
        key = renamed.get((chat, mine, author, title), key) if title else key
        was = report["values"].get("was", "").casefold()
        if was:
            renamed[chat, mine, author, was] = key
        if key in services:
            services[key]["first"] = message["id"]
            if len(services[key]["history"]) < VERSIONS:
                services[key]["history"].insert(0, point)
            continue
        until = message["created_at"] + (report["valid"] or open_end(report["kind"])) * 3600
        every = report["every"] and report["every"] * 3600
        due = message["created_at"] + every if every else None
        # The newest come first, so these were all written after this report.
        signed = _clean(db.get("radio_name") or "" if mine else db.signed_as(message))
        about = (chat, kind, name_of(report).casefold())
        got = [r for r in receipts if r["about"] == about and r["to"] in (None, signed)]
        ours = next((r["status"] for r in got if r["mine"]), None)
        gone = "sender" if key in withdrawn else "here" if message["id"] in hidden else None
        services[key] = {
            **report,
            "id": message["id"],
            "first": message["id"],  # until an earlier version turns up: this one never changes
            "conversation_id": chat,
            "mine": mine,
            "from": author,
            "status": message["status"] if mine else None,
            "error": message["error"] if mine else None,
            "removal": removals.get(key),
            "removed": gone,
            "got": list(dict.fromkeys(r["who"] for r in got if not r["mine"])),
            "confirmed": None if mine else ours,
            "at": message["created_at"],
            "until": until,
            "due": due,
            "ended": now > until,
            # Half as long again, because a message can be lost on the way.
            "late": bool(due) and now > due + every / 2,
            "history": [point],
        }
    cleared = db.cleared_reports()
    return [
        s
        for s in services.values()
        if now < max(s["until"], s["due"] or 0) + KEPT
        # A removal of ours that others may not know of stays, until they do.
        and not (s["removed"] and not s["removal"] and s["id"] in cleared)
    ]


def _who(message: dict) -> dict:
    return {"who": message["sender_name"] or "", "status": message["status"]}


def same_place(place: str) -> str:
    """So that "Lynn Valley" and "lynn-valley." are one place."""
    return " ".join(re.sub(r"[^\w]+", " ", place.casefold()).split())


def summary(services: list[dict]) -> list[dict]:
    """What several people say about one place: how many report each state. Everyone counts
    once, with their latest report, wherever they sent it."""
    places: dict[tuple, dict[str, dict]] = {}
    for service in services:  # the newest first
        if service["ended"] or service["status"] in UNSENT or "state" not in service["values"]:
            continue
        key = (service["kind"], same_place(service["place"]))
        who = "" if service["mine"] else service["from"] or f"unknown {service['id']}"
        places.setdefault(key, {}).setdefault(who, service)
    groups = []
    for (kind, _), people in places.items():
        reports = list(people.values())
        if len(reports) < 2:
            continue
        counts = []
        for state, level in STATES[kind.upper()].items():
            number = sum(report["values"]["state"] == state for report in reports)
            if number:
                counts.append({"state": state, "level": level, "count": number})
        groups.append(
            {
                "kind": kind,
                "place": reports[0]["place"],
                "counts": counts,
                "at": reports[0]["at"],
                "ids": [report["id"] for report in reports],
            }
        )
    return groups


def weather_from(readings: list[dict]) -> dict | None:
    """What a sensor's readings say about the weather. Channel 1 is the radio itself, and its
    temperature is that of its chip, so only other channels count."""
    outside = {r["type"]: r["value"] for r in readings if r["channel"] != 1}
    if not isinstance(outside.get("temperature"), (int, float)):
        return None
    values = {"temperature": round(outside["temperature"], 1)}
    if isinstance(outside.get("humidity"), (int, float)):
        values["humidity"] = min(100, max(0, round(outside["humidity"])))
    return values
