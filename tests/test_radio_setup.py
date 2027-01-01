"""Choosing the radio on the page. Nothing here may look for a real one."""

import asyncio
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from meshy import radio_setup
from meshy.config import Config, DataConfig, RadioConfig, WebConfig
from meshy.db import Database
from meshy.errors import Refused
from meshy.fake_radio import FakeRadio
from meshy.radio_setup import RadioSetup
from meshy.web import create_app

ADDRESS = "AA:BB:CC:DD:EE:FF"


@pytest.fixture
def db(tmp_path):
    db = Database(tmp_path / "a.db")
    yield db
    db.close()


def test_the_choice_comes_before_the_file(db):
    setup = RadioSetup(RadioConfig(transport="ask"), db)
    assert setup.current() is None and not setup.overview()["chosen"]
    setup.choose("ble", ADDRESS)
    assert (setup.current().transport, setup.current().ble_address) == ("ble", ADDRESS)
    setup.choose("serial", "COM7")
    assert (setup.current().transport, setup.current().serial_port) == ("serial", "COM7")
    # An older file that names the radio still works, until another one is chosen.
    assert RadioSetup(RadioConfig(transport="ble"), db).current().transport == "serial"
    with pytest.raises(Refused):
        setup.choose("ble", "somewhere")


def test_a_simulated_radio_stays_simulated(db, monkeypatch):
    def never(*_):
        raise AssertionError("looked for a real radio")

    monkeypatch.setattr(radio_setup, "_bluetooth_radios", never)
    monkeypatch.setattr(radio_setup, "usb_ports", never)
    monkeypatch.setattr(radio_setup, "_pair_windows", never)
    setup = RadioSetup(RadioConfig(transport="fake"), db)
    assert asyncio.run(setup.find())["radios"]
    asyncio.run(setup.pair(ADDRESS, "123456"))
    setup.choose("ble", ADDRESS)
    assert setup.current().transport == "fake"


@pytest.mark.parametrize(
    ("status", "problem"),
    [
        ("PAIRED", None),
        ("ALREADY_PAIRED", None),
        ("AUTHENTICATION_FAILURE", "did not accept that number"),
        ("HARDWARE_FAILURE", "Windows could not pair"),
    ],
)
def test_pairing(db, monkeypatch, status, problem):
    asked = []

    async def pair(address, pin):
        asked.append((address, pin))
        return status

    monkeypatch.setattr(radio_setup, "_pair_windows", pair)
    monkeypatch.setattr(radio_setup.sys, "platform", "win32")
    setup = RadioSetup(RadioConfig(transport="ask"), db)
    with pytest.raises(Refused, match="six digits"):
        asyncio.run(setup.pair(ADDRESS, "12"))
    if problem:
        with pytest.raises(Refused, match=problem):
            asyncio.run(setup.pair(ADDRESS, "012345"))
    else:
        asyncio.run(setup.pair(ADDRESS, "012345"))
    assert asked == [(ADDRESS, "012345")]


def test_a_radio_is_found_even_if_its_name_was_missed():
    service = [radio_setup.SERVICE.upper()]
    assert radio_setup.radio_name("MeshCore-Oak", ADDRESS, []) == "MeshCore-Oak"
    assert radio_setup.radio_name("", ADDRESS, service) == "Radio EE:FF"
    assert radio_setup.radio_name("Oak", ADDRESS, service) == "Oak"
    assert radio_setup.radio_name("Headphones", ADDRESS, []) is None


def test_typing_the_number_replaces_an_old_pairing(monkeypatch):
    pytest.importorskip("winrt.windows.devices.enumeration")
    steps = []

    class Custom:
        def add_pairing_requested(self, answer):
            return 1

        def remove_pairing_requested(self, token):
            pass

        async def pair_async(self, kinds):
            steps.append("pair")
            return SimpleNamespace(status=SimpleNamespace(name="PAIRED"))

    class Pairing:
        custom = Custom()
        is_paired = True

        async def unpair_async(self):
            steps.append("unpair")
            self.is_paired = False

    device = SimpleNamespace(pairing=Pairing())

    async def find(address):
        return device

    monkeypatch.setattr(radio_setup, "_windows_device", find)
    assert asyncio.run(radio_setup._pair_windows(ADDRESS, "123456")) == "PAIRED"
    assert steps == ["unpair", "pair"]


def test_no_bluetooth_is_explained(db, monkeypatch):
    async def broken():
        raise OSError("no adapter")

    monkeypatch.setattr(radio_setup, "_bluetooth_radios", broken)
    monkeypatch.setattr(radio_setup, "usb_ports", lambda: [])
    found = asyncio.run(RadioSetup(RadioConfig(transport="ask"), db).find())
    assert "switched on" in found["problem"] and found["radios"] == []


def test_connects_as_soon_as_one_is_chosen(tmp_path, monkeypatch):
    made = []

    def make(config):
        made.append(config.ble_address)
        return FakeRadio()

    monkeypatch.setattr("meshy.radio.MeshCoreRadio", make)
    config = Config(
        radio=RadioConfig(transport="ask"),
        web=WebConfig(access_code="123456"),
        data=DataConfig(path=str(tmp_path / "chat.db")),
    )
    with TestClient(create_app(config)) as client:
        assert client.get("/api/radio").status_code == 401
        client.post("/api/login", json={"code": "123456"})
        time.sleep(0.1)
        radio = client.get("/api/state").json()["radio"]
        assert (radio["chosen"], radio["status"]) == (False, "disconnected") and made == []
        # The test client is not this PC, so it may not open windows on it.
        assert client.get("/api/radio").json()["here"] is False
        assert client.post("/api/radio/windows").status_code == 409
        body = {"transport": "ble", "where": ADDRESS}
        assert client.put("/api/radio", json=body).status_code == 204
        for _ in range(200):
            radio = client.get("/api/state").json()["radio"]
            if radio["status"] == "connected":
                break
            time.sleep(0.01)
        assert radio["chosen"] and radio["status"] == "connected" and made == [ADDRESS]
