"""Several radios of one owner, against simulated ones."""

import asyncio
import contextlib

import pytest
from helpers import until

from meshy.config import RadioConfig
from meshy.errors import Refused
from meshy.fake_radio import FakeRadio
from meshy.radio import Incoming
from meshy.radios import Radios

ONE, TWO, THREE = (f"AA:BB:CC:DD:EE:0{n}" for n in (1, 2, 3))


def run(tmp_path, script):
    """`found` says which radio is at each place, as the air around the PC would."""
    found = {ONE: FakeRadio("One"), TWO: FakeRadio("Two"), "COM7": FakeRadio("One")}
    events = []

    def factory(setup, id):
        def make():
            now = setup.current()
            return found[now.ble_address if now.transport == "ble" else now.serial_port]

        return make

    @contextlib.asynccontextmanager
    async def started():
        config = RadioConfig(transport="ble", ble_address=ONE)
        radios = Radios(config, tmp_path / "m.db", lambda *event: events.append(event), factory)
        radios.start()
        try:
            await until(lambda: radios.service.connected)
            yield radios
        finally:
            await radios.close()

    asyncio.run(script(started, found, events))


async def using(radios, name):
    await until(lambda: radios.service.connected and radios.service.name == name)


def names(radios):
    return [(r["name"], r["now"]) for r in radios.overview()]


def test_each_radio_keeps_its_own_messages(tmp_path):
    async def script(started, found, events):
        async with started() as radios:
            token = radios.home.new_session()
            found[ONE].deliver(Incoming("channel", "Bob: for one", 1, slot=0))
            await until(lambda: radios.db.conversations()[0]["last_message"])
            await radios.choose("ble", TWO)
            await using(radios, "Two")
            assert names(radios) == [("One", False), ("Two", True)]
            assert not any(c["last_message"] for c in radios.db.conversations())
            assert radios.home.has_session(token) and ("switched", {}) in events
            await radios.use(1)
            await using(radios, "One")
            texts = [c["last_message"]["text"] for c in radios.db.conversations()]
            assert texts == ["for one"]
            await radios.choose("ble", TWO)  # known by its place: no third one
            await using(radios, "Two")
            assert len(radios.known) == 2
        async with started() as radios:  # the same one after a restart
            assert names(radios) == [("One", False), ("Two", True)]

    run(tmp_path, script)


def test_a_radio_we_know_reached_another_way(tmp_path):
    async def script(started, found, events):
        async with started() as radios:
            await radios.choose("serial", "COM7")
            await until(lambda: radios.now == 1 and radios.service.connected)
            await until(lambda: names(radios) == [("One", True)])
            assert radios.setup.current().transport == "serial"
            assert [p.name for p in tmp_path.glob("*radio2*")] == []

    run(tmp_path, script)


def test_one_that_does_not_answer_is_no_dead_end(tmp_path):
    async def script(started, found, events):
        async with started() as radios:
            with pytest.raises(Refused):
                await radios.choose("ble", "nonsense")
            assert len(radios.known) == 1
            await radios.choose("ble", THREE)  # nothing is there
            await until(lambda: radios.service.detail)
            assert names(radios) == [("One", False), ("", True)]
            with pytest.raises(Refused):
                await radios.forget(2)  # in use
            await radios.use(1)
            await using(radios, "One")
            await radios.forget(2)
            assert names(radios) == [("One", True)]
            assert list(tmp_path.glob("*radio2*")) == []
            with pytest.raises(Refused):
                await radios.forget(1)  # it holds the logins

    run(tmp_path, script)
