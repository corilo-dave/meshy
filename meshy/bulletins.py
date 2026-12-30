"""Services: reports in a fixed shape that Meshy draws, and anyone else can still read.

    WEATHER - Deep Cove: 8C, rain, wind SW 20, river rising | 6h, every 3h @49.328,-122.953
    POWER - Lynn Valley: out, since noon | 12h
    POWER - Lynn Valley: out | for now
    POWER - Lynn Valley: no longer applies | ended

The first word says what it is, and so how to draw it. After the bar come how long it holds,
when to expect the next one, and where it is about. All but the place, one value and the
time can be left out. A new kind of service is a new entry in KINDS and a way to draw it.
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
}
WINDS = ("N", "NE", "E", "SE", "S", "SW", "W", "NW")
OPEN_END = 24  # hours: "for now" is old news after this long without an update
KEPT = 24 * 3600  # an ended report stays listed this long
LOOK_BACK = 14 * 24 * 3600

SHAPE = re.compile(
    r"(?P<kind>[A-Z]+) - (?P<place>[^:|@]{1,30}): (?P<body>[^|]{1,140})"
    r"\| (?:(?P<valid>\d{1,3})h|for now)(?:, every (?P<every>\d{1,3})h)?"
    r"(?: @(?P<lat>-?\d{1,2}(?:\.\d{1,5})?),(?P<lon>-?\d{1,3}(?:\.\d{1,5})?))?"
)


# A message cannot be unsent, so the sender says that their report is over.
END = re.compile(r"(?P<kind>[A-Z]+) - (?P<place>[^:|@]{1,30}): no longer applies \| ended")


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


def read_weather(body: str) -> dict | None:
    values: dict = {}
    notes = []
    for part in (part.strip() for part in body.split(",")):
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
    if values.get("note"):
        parts.append(_clean(values["note"]))
    return ", ".join(parts)


def status(states: dict[str, str]) -> Kind:
    """A kind of report that starts with one of a few states. The rest is a note."""

    def read_status(body: str) -> dict | None:
        state, _, note = (part.strip() for part in body.partition(","))
        level = states.get(state)
        return {"state": state, "level": level, "note": note} if level else None

    def write_status(values: dict) -> str:
        return ", ".join(filter(None, (values.get("state"), _clean(values.get("note") or ""))))

    return Kind(read_status, write_status)


KINDS = {"WEATHER": Kind(read_weather, write_weather, "temperature")}
KINDS |= {word: status(states) for word, states in STATES.items()}


def _clean(text: str) -> str:
    """Leaves out what would break the shape."""
    printable = "".join(c for c in text if c.isprintable())
    return " ".join(re.sub(r"[|@]", " ", printable).split())


def read(text: str) -> dict | None:
    """What a message reports, or None if it is an ordinary message."""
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
    text = f"{kind.upper()} - {place}: {KINDS[kind.upper()].write(values)} | "
    text += f"{valid}h" if valid else "for now"
    if every:
        text += f", every {every}h"
    if position:
        text += f" @{position[0]:.3f},{position[1]:.3f}"  # about 100 m
    return text


def write_end(kind: str, place: str) -> str:
    return f"{kind.upper()} - {place}: no longer applies | ended"


def overview(db: "Database") -> list[dict]:
    """The latest report of each service, the newest first, with how its value changed.

    Only the sender can take a report back, so the same sender, conversation and place have
    to match. A private message and a room prove who that is. In a group or channel it is only
    a name, and somebody could use another's."""
    now = int(time.time())
    hidden = db.hidden_reports()
    withdrawn = set()
    services: dict[tuple, dict] = {}
    words = [f"{word} - " for word in KINDS]
    for message in db.starting_with(words, now - LOOK_BACK):  # the newest first
        report = message["service"]
        if not report or message["status"] in ("queued", "failed"):
            continue
        mine = message["direction"] == "out"
        author = "" if mine else message["sender_name"]
        chat = message["conversation_id"]
        key = (chat, mine, author, report["kind"], report["place"].casefold())
        if report["withdrawn"] and key not in services:
            withdrawn.add(key)
        if key in withdrawn or report["withdrawn"]:
            continue
        chart = KINDS[report["kind"].upper()].chart
        value = report["values"].get(chart) if chart else None
        point = {"at": message["created_at"], "value": value}
        if key in services:
            services[key]["history"].insert(0, point)
            continue
        until = message["created_at"] + (report["valid"] or OPEN_END) * 3600
        every = report["every"] and report["every"] * 3600
        due = message["created_at"] + every if every else None
        services[key] = {
            **report,
            "id": message["id"],
            "conversation_id": chat,
            "mine": mine,
            "from": author,
            "at": message["created_at"],
            "until": until,
            "due": due,
            "ended": now > until,
            # Half as long again, because a message can be lost on the way.
            "late": bool(due) and now > due + every / 2,
            "history": [point],
        }
    shown = [s for s in services.values() if s["id"] not in hidden]
    return [s for s in shown if now < max(s["until"], s["due"] or 0) + KEPT]


def same_place(place: str) -> str:
    """So that "Lynn Valley" and "lynn-valley." are one place."""
    return " ".join(re.sub(r"[^\w]+", " ", place.casefold()).split())


def summary(services: list[dict]) -> list[dict]:
    """What several people say about one place: how many report each state. Everyone counts
    once, with their latest report, wherever they sent it."""
    places: dict[tuple, dict[str, dict]] = {}
    for service in services:  # the newest first
        if service["ended"] or "state" not in service["values"]:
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
