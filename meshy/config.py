"""Reads config.toml. Missing settings take the defaults below."""

import tomllib
from dataclasses import dataclass, field, fields
from pathlib import Path

TRANSPORTS = ("ask", "ble", "serial", "fake")


@dataclass(frozen=True)
class RadioConfig:
    transport: str = "ble"
    ble_address: str = ""
    serial_port: str = "COM3"
    serial_baud: int = 115200


@dataclass(frozen=True)
class WebConfig:
    host: str = "0.0.0.0"
    port: int = 8000
    access_code: str = ""


@dataclass(frozen=True)
class DataConfig:
    path: str = "data/meshy.db"


@dataclass(frozen=True)
class Config:
    environment: str = "development"
    radio: RadioConfig = field(default_factory=RadioConfig)
    web: WebConfig = field(default_factory=WebConfig)
    data: DataConfig = field(default_factory=DataConfig)


def _section(cls, values: dict, name: str):
    known = {f.name: f.type for f in fields(cls)}
    for key, value in values.items():
        if key not in known:
            raise ValueError(f"Unknown setting in [{name}]: {key}")
        if type(value) is not known[key]:
            raise ValueError(f"[{name}] {key} must be of type {known[key].__name__}")
    return cls(**values)


def load(path: Path) -> Config:
    raw = tomllib.loads(path.read_text(encoding="utf-8"))
    unknown = set(raw) - {"environment", "radio", "web", "data"}
    if unknown:
        raise ValueError(f"Unknown settings: {', '.join(sorted(unknown))}")
    config = Config(
        environment=raw.get("environment", "development"),
        radio=_section(RadioConfig, raw.get("radio", {}), "radio"),
        web=_section(WebConfig, raw.get("web", {}), "web"),
        data=_section(DataConfig, raw.get("data", {}), "data"),
    )
    if config.radio.transport not in TRANSPORTS:
        raise ValueError(f"[radio] transport must be one of {', '.join(TRANSPORTS)}")
    return config
