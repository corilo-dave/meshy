"""Several radios of one owner, against simulated ones."""

import asyncio
import contextlib

import pytest
from helpers import until

from meshy.config import RadioConfig
from meshy.errors import Refused
from meshy.fake_radio import FakeRadio
from meshy.radio import Incoming, RadioLost, RadioSilent
from meshy.radios import PRETEND, Radios
from meshy.web import make_radio_factory

ONE, TWO, THREE = (f"AA:BB:CC:DD:EE:0{n}" for n in (1, 2, 3))


def run(tmp_path, script):
    """`found` says which radio is at each place, as the air around the PC would."""
    found = {ONE: FakeRadio("One"), TWO: FakeRadio("Two"), "COM7": FakeRadio("One")}
    events = []

    def factory(setup, id):
        def make():
            now = setup.current()
            place = now.ble_address if now.transport == "ble" else now.serial_port
            if place not in found:
                raise RadioLost("Nothing is there.")
            return found[place]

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
            assert radios.home.has_session(token) and "switched" in [kind for kind, _ in events]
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
            await radios.forget(2)  # the active one: the other takes over
            await using(radios, "One")
            assert names(radios) == [("One", True)]
            assert list(tmp_path.glob("*radio2*")) == []

    run(tmp_path, script)


def test_removing_the_first_radio_keeps_what_belongs_to_the_home(tmp_path):
    async def script(started, found, events):
        async with started() as radios:
            token = radios.home.new_session()
            radios.home.set("access_code", "secret")
            radios.set_place("Kitsilano", "Vancouver")
            radios.home.set("emergency_target", "ch-1")
            found[ONE].deliver(Incoming("channel", "Bob: for one", 1, slot=0))
            await until(lambda: radios.db.conversations()[0]["last_message"])
            await radios.add("ble", TWO)
            await radios.forget(1)  # not only when another is active
            await using(radios, "Two")
            assert names(radios) == [("Two", True)]
            kept = {row["key"] for row in radios.home._all("SELECT key FROM meta")}
            assert kept == {"access_code", "place", "radio_choice", "radio_now", "radios"}
            assert not radios.home.conversations() and not radios.home.people()
            assert radios.home.has_session(token) and radios.place()["hood"] == "Kitsilano"
        async with started() as radios:  # and it stays away, though config.toml names it
            assert names(radios) == [("Two", True)]
            await radios.choose("ble", ONE)
            await using(radios, "One")
            assert names(radios) == [("Two", False), ("One", True)]

    run(tmp_path, script)


@pytest.mark.parametrize("last", (1, 2))
def test_removing_the_only_radio(tmp_path, last):
    async def script(started, found, events):
        async with started() as radios:
            if last == 2:
                await radios.add("ble", TWO)
                await radios.forget(1)
                await using(radios, "Two")
            token = radios.home.new_session()
            calls = len(found[ONE].log)
            await radios.forget(last)
            assert [(e["id"], e["name"], e["key"]) for e in radios.overview()] == [(1, "", "")]
            assert radios.setup.current() is None and not radios.service.connected
            assert ("switched", {"simulation": False, "real": False}) in events
            changes = ("set_", "remove", "add_", "reboot", "clear")
            later = [entry[0] for entry in found[ONE].log[calls:]]
            assert not [name for name in later if name.startswith(changes)]
            assert not list(tmp_path.glob("*radio2*")) and radios.home.has_session(token)
            with pytest.raises(Refused):
                await radios.forget(5)
            await radios.look_around(True)  # as for anyone without a radio
            await radios.look_around(False)
            await radios.choose("ble", ONE)
            await using(radios, "One")
            assert names(radios) == [("One", True)]

    run(tmp_path, script)


def test_setting_up_a_radio_that_is_not_in_use(tmp_path):
    async def script(started, found, events):
        async with started() as radios:
            found[TWO].deliver(Incoming("channel", "Bob: for two", 1, slot=0))
            added = await radios.add("ble", TWO)
            assert (added["id"], added["name"], added["now"]) == (2, "Two", False)
            assert names(radios) == [("One", True), ("Two", False)]
            await radios.configure(2, "name", name="Cabin")
            await radios.configure(2, "region", region="Canada")
            assert (await radios.settings(2))["frequency"] == 910.525
            assert found[TWO].info.name == "Cabin" and found[ONE].info.name == "One"
            assert radios.service.connected and radios.service.name == "One"
            assert names(radios) == [("One", True), ("Cabin", False)]
            assert len(found[TWO].inbox) == 1  # its message still waits there
            assert not found[TWO].calls("next_message")
            with pytest.raises(Refused, match="colon"):
                await radios.configure(2, "name", name="a: b")
            await radios.configure(1, "name", name="Home")  # the one in use, the same way
            assert radios.service.name == "Home"
            await radios.use(2)
            await using(radios, "Cabin")
            await until(lambda: not found[TWO].inbox)

    run(tmp_path, script)


def test_adding_does_not_leave_anything_behind(tmp_path):
    async def script(started, found, events):
        async with started() as radios:
            with pytest.raises(Refused, match="could not reach"):
                await radios.add("ble", THREE)
            same = await radios.add("serial", "COM7")  # the first one, on a cable
            assert same["id"] == 1 and names(radios) == [("One", True)]
            assert radios.setup.current().transport == "serial"
            assert list(tmp_path.glob("*radio2*")) == []
            assert radios.service.connected  # and it was never disturbed

    run(tmp_path, script)


def test_each_radio_has_its_colour(tmp_path):
    def colours(radios):
        return [entry["colour"] for entry in radios.overview()]

    async def script(started, found, events):
        async with started() as radios:
            assert colours(radios) == ["rose"]
            two = (await radios.add("ble", TWO))["id"]
            assert colours(radios) == ["rose", "cyan"]
            radios.paint(1, "green")
            assert colours(radios) == ["green", "cyan"]  # the other keeps its own
            radios.paint(two, "")
            assert events[-1][0] == "radios"
            await radios.use(two)
            await using(radios, "Two")
        async with started() as radios:
            assert colours(radios) == ["green", ""]  # also after a restart
            with pytest.raises(Refused):
                radios.paint(9, "cyan")

    run(tmp_path, script)


def test_looking_around(tmp_path, monkeypatch):
    """A simulation, of which nothing stays."""
    real = FakeRadio("Real")
    events = []

    def factory(setup, id):
        def make():
            now = setup.current()
            if id == PRETEND:
                assert now.transport == "fake"
                return FakeRadio("Simulated radio")
            if now is None:
                raise RadioLost("None was chosen.")
            return real

        return make

    def start():
        config = RadioConfig(transport="ask")
        radios = Radios(config, tmp_path / "m.db", lambda *event: events.append(event), factory)
        radios.start()
        return radios

    async def script():
        radios = start()
        token = radios.home.new_session()
        await radios.look_around(True)
        await using(radios, "Simulated radio")
        assert radios.looking_around and radios.setup.fake
        assert radios.home.has_session(token)  # still logged in
        for refused in (radios.add("ble", ONE), radios.choose("ble", ONE), radios.back_up(PRETEND)):
            with pytest.raises(Refused, match="simulation"):
                await refused
        with pytest.raises(Refused, match="simulation"):
            radios.mark_plan("paper", True)
        await radios.close()

        radios = start()  # a restart ends it
        assert not radios.looking_around and [r["id"] for r in radios.overview()] == [1]
        await radios.look_around(True)
        await using(radios, "Simulated radio")
        await radios.look_around(False)
        assert events[-2] == ("switched", {"simulation": False, "real": False})
        assert not list(tmp_path.glob("*radio0*")) and radios.setup.current() is None
        await radios.choose("ble", ONE)
        await using(radios, "Real")

        # Also with a radio, which comes back by itself.
        monkeypatch.setattr("meshy.radios.LOOK_SECONDS", 2)
        await radios.look_around(True)
        await using(radios, "Simulated radio")
        assert not real.online
        await using(radios, "Real")
        assert not radios.looking_around and not list(tmp_path.glob("*radio0*"))
        await radios.close()

    asyncio.run(script())


def test_a_simulated_radio_stays_in_the_list(tmp_path, monkeypatch):
    real = FakeRadio("Real")
    config = RadioConfig(transport="ask")

    def start():
        def factory(setup, id):
            return make_radio_factory(setup, id) if setup.fake else lambda: real_one(setup)

        radios = Radios(config, tmp_path / "m.db", lambda *event: None, factory)
        radios.start()
        return radios

    def real_one(setup):
        if setup.current() is None:
            raise RadioLost("No radio was chosen yet.")
        return real

    def listed(radios):
        return [(r["id"], r["now"], r["simulated"]) for r in radios.overview()]

    async def script():
        # Without a radio of one's own, it is all there is, also after a start.
        radios = start()
        await radios.add_simulated()
        await radios.use(PRETEND)
        await using(radios, "Simulated radio")
        assert listed(radios) == [(PRETEND, True, True)]
        await until(lambda: radios.db.has_messages())
        await radios.configure(PRETEND, "name", name="Trial")
        people = len(radios.service.contacts)
        await radios.service.ask("remove_contact", radios.service.contacts[-1].public_key)
        await radios.close()
        radios = start()
        await using(radios, "Trial")
        assert len(radios.service.contacts) == people - 1
        messages = radios.db.sql.execute("SELECT count(*) FROM messages").fetchone()[0]

        # A real one comes first, and is never mixed with it.
        await radios.look_around(False)
        await radios.choose("ble", ONE)
        await using(radios, "Real")
        assert listed(radios) == [(1, True, False), (PRETEND, False, True)]
        with pytest.raises(Refused, match="Activate"):
            await radios.settings(PRETEND)
        monkeypatch.setattr("meshy.radios.LOOK_SECONDS", 2)
        await radios.use(PRETEND)
        await using(radios, "Trial")
        # What was said before is there, and was not said again
        assert radios.db.sql.execute("SELECT count(*) FROM messages").fetchone()[0] == messages
        await using(radios, "Real")  # by itself
        assert listed(radios)[1] == (PRETEND, False, True)
        await radios.use(PRETEND)
        await radios.close()
        radios = start()  # and after a start
        await using(radios, "Real")
        await radios.use(PRETEND)
        await radios.use(1)
        await using(radios, "Real")

        # Without the real one, the simulated one does not take its place by itself.
        await radios.forget(1)
        assert radios.now == 1 and [r["id"] for r in radios.overview()] == [1, PRETEND]
        await radios.use(PRETEND)
        await radios.forget(PRETEND)
        assert radios.now == 1 and [r["id"] for r in radios.overview()] == [1]
        assert not list(tmp_path.glob("*radio0*"))
        await radios.close()

    asyncio.run(script())


def test_a_setting_is_sent_again_if_the_radio_is_silent(tmp_path):
    async def script(started, found, events):
        async with started() as radios:
            device, silent = found[ONE], [True, False]
            set_name = device.set_name

            async def slow(name):
                if silent.pop(0):
                    raise RadioSilent("No answer came in time.")
                await set_name(name)

            device.set_name = slow
            await radios.configure(1, "name", name="Oak")
            assert radios.service.info.name == "Oak" and not silent
            silent += [True, True]
            with pytest.raises(Refused, match="did not answer in time"):
                await radios.configure(1, "name", name="Elm")

    run(tmp_path, script)


def test_how_each_is_connected(tmp_path):
    async def script(started, found, events):
        async with started() as radios:
            assert [(e["link"], e["port"]) for e in radios.overview()] == [("bluetooth", "")]
            two = (await radios.add("serial", "COM7"))["id"]
            # That is the first one again, by its cable.
            assert two == 1 and radios.overview()[0]["link"] == "usb"
            assert radios.overview()[0]["port"] == "COM7"

    run(tmp_path, script)
