"""A radio in a file: who it is, its settings, groups and people.

The shape is the one that the MeshCore app writes and reads, as other projects describe it
(MeckExport.h of pelgraine/Meck), so that a file can go either way. "meshy" is
ours, with the photos, and others skip it. Frequencies are in kHz and bandwidths in Hz there, and
positions are text.

The file holds the private key and the keys of the groups. Whoever has it can write as this radio
and read along, so it is never kept here or logged: the page saves it where the person wants.
"""

import contextlib
import json
import re
import time
from base64 import b64decode, b64encode
from dataclasses import dataclass

from .cards import short_name
from .errors import Refused
from .photos import clean
from .radio import Contact, RadioInfo
from .regions import Region

MOST_BYTES = 30_000_000  # with photos. Without, one hardly has 100 kB
MOST_PHOTOS = 30
KINDS = (1, 2, 3, 4)  # person, repeater, room, sensor


@dataclass(frozen=True)
class Backup:
    name: str
    public_key: str
    private_key: bytes  # empty if the file has none
    region: Region | None
    power: int | None
    position: tuple[float, float] | None
    shares_position: bool
    manual_add_contacts: bool | None
    channels: tuple[tuple[str, bytes], ...]
    contacts: tuple[Contact, ...]
    nicknames: dict[str, str]
    made_at: int | None
    photos: dict[str, bytes]  # by key: of this radio, and of repeaters


def write(
    info: RadioInfo,
    private_key: bytes,
    channels: list[tuple[str, bytes]],
    contacts: list[Contact],
    nicknames: dict[str, str],
    photos: dict[str, bytes] | None = None,
) -> dict:
    lat, lon = info.position or (0, 0)
    return {
        "name": info.name,
        "public_key": info.public_key,
        **({"private_key": private_key.hex()} if private_key else {}),
        "radio_settings": {
            "frequency": round(info.frequency * 1000),
            "bandwidth": round(info.bandwidth * 1000),
            "spreading_factor": info.spreading,
            "coding_rate": info.coding,
            "tx_power": info.power,
        },
        "position_settings": {"latitude": str(lat), "longitude": str(lon)},
        "other_settings": {
            "manual_add_contacts": int(info.manual_add_contacts),
            "advert_location_policy": int(info.shares_position),
        },
        "channels": [{"name": name, "secret": secret.hex()} for name, secret in channels],
        "contacts": [
            {
                "type": person.type,
                "name": person.name,
                "custom_name": nicknames.get(person.public_key),
                "public_key": person.public_key,
                "flags": person.flags,
                "latitude": str((person.position or (0, 0))[0]),
                "longitude": str((person.position or (0, 0))[1]),
                "last_advert": person.last_advert,
                "last_modified": person.last_advert,
                "out_path": "",
            }
            for person in contacts
        ],
        "meshy": {
            "made_at": int(time.time()),
            "model": info.model,
            "photos": {k: b64encode(photo).decode() for k, photo in (photos or {}).items()},
        },
    }


def _hex(value, size: int) -> str:
    """Bytes as text, or as a list of numbers. Empty if it is anything else."""
    if isinstance(value, list) and all(type(n) is int and 0 <= n < 256 for n in value):
        value = bytes(value).hex()
    good = isinstance(value, str) and re.fullmatch(rf"[0-9a-fA-F]{{{size * 2}}}", value.strip())
    return value.strip().lower() if good else ""


def _number(value) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if abs(number) < 1e12 else None  # also refuses "nan" and "inf"


def _part(data: dict, name: str) -> dict:
    return data[name] if isinstance(data.get(name), dict) else {}


def _list(data: dict, name: str) -> list[dict]:
    found = data.get(name)
    return [one for one in found if isinstance(one, dict)] if isinstance(found, list) else []


def _place(data: dict) -> tuple[float, float] | None:
    lat, lon = _number(data.get("latitude")), _number(data.get("longitude"))
    if lat is None or lon is None or (lat, lon) == (0, 0) or abs(lat) > 90 or abs(lon) > 180:
        return None
    return lat, lon


def _region(data: dict) -> Region | None:
    """All four numbers, within what a radio can do, or nothing at all."""
    frequency, bandwidth = _number(data.get("frequency")), _number(data.get("bandwidth"))
    spreading, coding = _number(data.get("spreading_factor")), _number(data.get("coding_rate"))
    if None in (frequency, bandwidth, spreading, coding):
        return None
    frequency = frequency / 1000 if frequency > 10_000 else frequency
    bandwidth = bandwidth / 1000 if bandwidth > 1000 else bandwidth
    possible = 150 <= frequency <= 2500 and 7 <= bandwidth <= 500
    if not possible or not 5 <= spreading <= 12 or not 5 <= coding <= 8:
        return None
    return Region("", frequency, bandwidth, int(spreading), int(coding))


def _contact(data: dict) -> Contact | None:
    key, kind = _hex(data.get("public_key"), 32), _number(data.get("type"))
    name = data.get("name")
    name = short_name(name) if isinstance(name, str) else ""
    if not key or not name or kind not in KINDS:
        return None
    seen, flags = _number(data.get("last_advert")) or 0, _number(data.get("flags")) or 0
    return Contact(
        key,
        name,
        int(kind),
        int(seen) if 0 < seen < 2**32 else 0,
        position=_place(data),
        flags=int(flags) if 0 < flags < 256 else 0,
    )


def _photos(data: dict) -> dict[str, bytes]:
    """Those that are photos. A damaged one is no reason to refuse the rest."""
    found = {}
    for key, text in list(_part(data, "photos").items())[:MOST_PHOTOS]:
        if not _hex(key, 32) or not isinstance(text, str):
            continue
        with contextlib.suppress(Refused, ValueError):
            found[_hex(key, 32)] = clean(b64decode(text, validate=True))
    return found


def read(text: str) -> Backup:
    try:
        data = json.loads(text)
    except (ValueError, RecursionError):
        data = None
    if not isinstance(data, dict):
        raise Refused("bad_file", "That is not a backup of a radio.")
    name = data.get("name")
    region = _region(_part(data, "radio_settings"))
    channels = []
    for one in _list(data, "channels"):
        title, secret = one.get("name"), _hex(one.get("secret"), 16)
        title = short_name(title) if isinstance(title, str) else ""
        if title and secret and int(secret, 16):
            channels.append((title, bytes.fromhex(secret)))
    pairs = [(one, _contact(one)) for one in _list(data, "contacts")]
    contacts = {person.public_key: person for _, person in pairs if person}
    key = _hex(data.get("private_key"), 64)
    if not (key or region or channels or contacts):
        message = "That is not a backup of a radio like yours. One of a repeater does not fit."
        raise Refused("bad_file", message)
    power = _number(_part(data, "radio_settings").get("tx_power"))
    others = _part(data, "other_settings")
    manual = _number(others.get("manual_add_contacts"))
    made = _number(_part(data, "meshy").get("made_at"))
    return Backup(
        name=short_name(name).replace(":", "") if isinstance(name, str) else "",
        public_key=_hex(data.get("public_key"), 32),
        private_key=bytes.fromhex(key),
        region=region,
        power=int(power) if power is not None and 1 <= power <= 30 else None,
        position=_place(_part(data, "position_settings")),
        shares_position=bool(_number(others.get("advert_location_policy"))),
        manual_add_contacts=None if manual is None else bool(manual),
        channels=tuple(channels),
        contacts=tuple(contacts.values()),
        nicknames={
            person.public_key: one["custom_name"].strip()[:60]
            for one, person in pairs
            if person and isinstance(one.get("custom_name"), str) and one["custom_name"].strip()
        },
        made_at=int(made) if made else None,
        photos=_photos(_part(data, "meshy")),
    )
