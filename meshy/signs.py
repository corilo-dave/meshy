"""The core list: what a message can be labelled with and what a bulletin's pin can show.

    (Dave) [OK] Home by six
    (Dave) [HELP!] Tree on the house, two of us (Kitsilano, Vancouver)
    (Dave) [!] Come here now

Both draw from one list, and each entry has a word, a colour and a picture (signs.js). A home
chooses which of them its own forms offer. Every Meshy shows all of them, whoever sends them.
The exclamation mark sounds an alarm in the homes of one's circle (alerts.py), with any label or
none.
"""

import re

# For messages: the entry and its word in brackets. The first two are always offered.
LABELS = {
    "ok": "OK",
    "help": "HELP",
    "heads": "HEADS UP",
    "warning": "WARNING",
    "risk": "RISK",
    "clear": "CLEAR",
    "update": "UPDATE",
    "info": "NOTE",
    "can": "CAN HELP",
    "way": "COMING",
    "people": "MEET",
    "ask": "QUESTION",
    "medical": "MEDICAL",
    "fire": "FIRE",
    "power": "POWER",
    "water": "WATER",
    "food": "FOOD",
    "shelter": "SHELTER",
    "road": "ROAD",
    "weather": "WEATHER",
    "police": "POLICE",
    "exit": "WAY OUT",
    "air": "AIR",
}
ALWAYS = ("ok", "help")
TEST = "TEST"  # a practice. Nobody chooses it by hand
# For the pins of bulletins (bulletins.py). Most are in both lists.
PINS = ("pin", "heads", "warning", "risk", "clear", "update", "info", "people", "medical", "fire")
PINS += ("power", "water", "food", "shelter", "phone", "road", "bridge", "tree", "shop")
PINS += ("weather", "police", "eye", "exit", "air")

SETS = {
    "emergency": {
        "labels": ("ok", "help", "heads", "warning", "clear", "update", "can", "way"),
        "pins": ("pin", "warning", "info", "medical", "fire", "power", "water", "food", "shelter")
        + ("phone", "road", "bridge", "tree", "shop", "people", "weather"),
    },
    "protest": {
        "labels": ("ok", "help", "warning", "clear", "people", "medical", "police", "exit"),
        "pins": ("pin", "warning", "info", "people", "police", "eye", "exit", "medical", "air")
        + ("fire", "road", "shelter", "water", "food", "phone", "weather"),
    },
}

WORDS = {word: kind for kind, word in LABELS.items()} | {TEST: "test"}
LABELLED = re.compile(
    r"(?:@\[[^\]\n]{1,40}\]\s*)?(?:\(([^()\n]{1,30})\) )?\[([A-Z ]{2,10})?(!)?\](?:\s+(.*))?", re.S
)
# How Meshy wrote them until the end of 2026: "NEED HELP - Dave: Tree on the house"
BEFORE = {word: WORDS[word] for word in ("OK", "HEADS UP", "CAN HELP", "QUESTION", "UPDATE")}
BEFORE |= {"NEED HELP": "help", "ON MY WAY": "way", "MEET HERE": "people", TEST: "test"}
OLD = re.compile(rf"({'|'.join(BEFORE)}) - ([^:]+)(?:: *(.*))?", re.S)


def parse(text: str) -> tuple[str, str, bool] | None:
    """The label of a message, or "" for an alarm without one; who wrote it, or "" if that is
    only the radio; and whether it is an alarm."""
    found = LABELLED.fullmatch(text.strip())
    if found and (found[2] in WORDS or (not found[2] and found[3])):
        return WORDS.get(found[2], ""), (found[1] or "").strip(), bool(found[3])
    found = OLD.fullmatch(text.strip())
    if not found:
        return None
    kind = BEFORE[found[1]]
    return kind, found[2].strip(), kind == "help"  # then, every call for help was one


def read(text: str) -> tuple[str, str] | None:
    found = parse(text)
    return found and found[:2]


def write(kind: str, name: str, note: str) -> str:
    word = TEST if kind == "test" else LABELS[kind]
    return (f"({name}) " if name else "") + f"[{word}]" + (f" {note}" if note else "")


def tidy(labels: list[str], pins: list[str]) -> dict[str, list[str]]:
    """In the order of the list. Nobody can switch off how to call for help."""
    return {
        "labels": [kind for kind in LABELS if kind in labels or kind in ALWAYS],
        "pins": [kind for kind in PINS if kind in pins] or ["pin"],
    }
