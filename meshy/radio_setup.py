"""Finding, pairing and choosing the radio, so that nobody has to edit a file.

The choice is kept in the database and comes before config.toml. Pairing happens on this
PC, whichever phone asks for it. The Bluetooth library cannot give Windows the radio's
number, so that part talks to Windows itself.
"""

import asyncio
import json
import logging
import os
import re
import sys
from dataclasses import replace

from .config import RadioConfig
from .db import Database
from .errors import Refused

log = logging.getLogger("meshy")

NAME = "MeshCore"
NONE = "none"  # in place of a choice
SCAN_SECONDS = 8
PAIR_SECONDS = 60
# Makers of the USB chips on radio boards. Other ports are listed after these.
USB_MAKERS = {0x10C4, 0x1A86, 0x303A, 0x239A, 0x2886, 0x0403}


class RadioSetup:
    def __init__(self, config: RadioConfig, db: Database):
        self.config = config
        self.db = db
        self.fake = config.transport == "fake"
        self._busy = asyncio.Lock()  # one search or pairing at a time

    def current(self) -> RadioConfig | None:
        """How to reach the radio, or None if nobody has said so yet."""
        saved = self.db.get("radio_choice")
        if saved == NONE:
            return None
        if saved and not self.fake:
            return replace(self.config, **json.loads(saved))
        return None if self.config.transport == "ask" else self.config

    def overview(self) -> dict:
        now = self.current()
        return {
            "chosen": now is not None,
            "transport": now.transport if now else None,
            "where": {"ble": now.ble_address, "serial": now.serial_port}.get(now.transport, "")
            if now
            else "",
            "windows": sys.platform == "win32",
        }

    @staticmethod
    def check(transport: str, where: str) -> None:
        if transport == "ble" and not re.fullmatch(r"([0-9A-F]{2}:){5}[0-9A-F]{2}", where):
            raise Refused("bad_address", "That is not a Bluetooth address.")

    def choose(self, transport: str, where: str) -> None:
        self.check(transport, where)
        field = "ble_address" if transport == "ble" else "serial_port"
        self.db.set("radio_choice", json.dumps({"transport": transport, field: where}))

    def choose_none(self) -> None:
        """Also if config.toml names one: the owner removed it."""
        self.db.set("radio_choice", NONE)

    async def find(self) -> dict:
        if self.fake:  # never looks for a real one
            await asyncio.sleep(0.5)
            radios = [
                {"name": "MeshCore-Demo", "address": "00:00:00:00:00:01", "signal": -50},
                {"name": "MeshCore-Second", "address": "00:00:00:00:00:02", "signal": -70},
            ]
            found = [{**radio, "paired": False} for radio in radios]
            return {"radios": found, "ports": [], "problem": None}
        if self._busy.locked():
            raise Refused("busy", "Already looking. Wait a moment.", 409)
        async with self._busy:
            radios, problem = [], None
            try:
                radios = await _bluetooth_radios()
            except Exception as error:  # no Bluetooth, or it is switched off
                log.warning("Could not search over Bluetooth: %s", error)
                problem = "Bluetooth does not work on this computer. Is it switched on?"
            return {"radios": radios, "ports": usb_ports(), "problem": problem}

    async def pair(self, address: str, pin: str) -> None:
        if not re.fullmatch(r"\d{6}", pin):
            raise Refused("bad_pin", "The number has six digits.")
        if self.fake:
            await asyncio.sleep(0.5)
            if pin != "123456":
                raise Refused("wrong_pin", "The radio did not accept that number.", 409)
            return
        if sys.platform != "win32":
            raise Refused("not_here", "Pair it in this computer's Bluetooth settings.", 409)
        async with self._busy:
            try:
                status = await asyncio.wait_for(_pair_windows(address, pin), PAIR_SECONDS)
            except TimeoutError:
                status = "AUTHENTICATION_TIMEOUT"
            except OSError as error:
                log.warning("Windows could not pair: %s", error)
                status = "FAILED"
        if status not in ("PAIRED", "ALREADY_PAIRED"):
            log.warning("Windows did not pair the radio: %s", status)
            raise Refused("not_paired", PROBLEMS.get(status, PROBLEMS["FAILED"]), 409)


PROBLEMS = {
    "AUTHENTICATION_FAILURE": "The radio did not accept that number. Look at its screen again.",
    "AUTHENTICATION_TIMEOUT": "The radio did not answer in time. Bring it closer and try again.",
    "CONNECTION_REJECTED": "The radio refused. Is a phone connected to it?",
    "NOT_READY_TO_PAIR": "The radio is not ready. Is a phone connected to it?",
    "FAILED": "Windows could not pair it. Try again, or do it in the Windows settings.",
}


async def _bluetooth_radios() -> list[dict]:
    from bleak import BleakScanner

    found = await BleakScanner.discover(timeout=SCAN_SECONDS, return_adv=True)
    radios = []
    for device, advert in found.values():
        name = advert.local_name or device.name or ""
        if name.startswith(NAME):
            paired = await _is_paired(device.address)
            signal = advert.rssi
            radios.append(
                {"name": name, "address": device.address, "signal": signal, "paired": paired}
            )
    return sorted(radios, key=lambda radio: -radio["signal"])


def usb_ports() -> list[dict]:
    from serial.tools import list_ports

    ports = [
        {"port": p.device, "name": p.description, "likely": p.vid in USB_MAKERS}
        for p in list_ports.comports()
    ]
    return sorted(ports, key=lambda port: not port["likely"])


async def _windows_device(address: str):
    from winrt.windows.devices.bluetooth import BluetoothLEDevice

    number = int(address.replace(":", ""), 16)
    device = await BluetoothLEDevice.from_bluetooth_address_async(number)
    return device.device_information if device else None


async def _is_paired(address: str) -> bool:
    if sys.platform != "win32":
        return True  # nothing here can tell, so let connecting decide
    device = await _windows_device(address)
    return bool(device and device.pairing.is_paired)


async def _pair_windows(address: str, pin: str) -> str:
    from winrt.windows.devices.enumeration import DevicePairingKinds

    device = await _windows_device(address)
    if not device:
        return "NOT_READY_TO_PAIR"
    if device.pairing.is_paired:
        return "ALREADY_PAIRED"
    custom = device.pairing.custom

    def answer(sender, request) -> None:
        if request.pairing_kind == DevicePairingKinds.PROVIDE_PIN:
            request.accept_with_pin(pin)

    token = custom.add_pairing_requested(answer)
    try:
        result = await custom.pair_async(DevicePairingKinds.PROVIDE_PIN)
        return result.status.name
    finally:
        custom.remove_pairing_requested(token)


def open_windows_settings() -> None:
    if sys.platform != "win32":
        raise Refused("not_here", "Open this computer's Bluetooth settings yourself.", 409)
    os.startfile("ms-settings:bluetooth")
