"""Asking whether somebody's radio is there, and letting one's circle ask ours."""

from dataclasses import replace

import pytest
from helpers import DM, scenario, until

from meshy.checks import Checks
from meshy.emergency import Emergency
from meshy.fake_radio import fake_key
from meshy.radio import MAY_CHECK, Contact
from meshy.service import Refused

ALICE, BOB = fake_key("Alice"), fake_key("Bob")


def marked(chat):
    return {c.name for c in chat.radio.people if c.flags & MAY_CHECK}


@scenario
async def test_asking_a_radio(chat):
    async with chat.running():
        checks = chat.service.checks
        assert checks.of(ALICE)["at"] is None
        checks.ask(ALICE)
        assert checks.of(ALICE)["asking"]
        with pytest.raises(Refused, match="last answer"):
            checks.ask(ALICE)
        await until(lambda: not checks.of(ALICE)["asking"])
        assert checks.of(ALICE)["silent_at"] and checks.of(ALICE)["at"] is None
        chat.radio.readings[ALICE] = (
            {"channel": 1, "type": "voltage", "value": 3.92},
            {"channel": 1, "type": "temperature", "value": 41},  # of its chip: no use to anybody
            {"channel": 1, "type": "gps", "value": {"latitude": 49.3, "longitude": -123.1}},
        )
        checks.ask(ALICE)
        await until(lambda: not checks.of(ALICE)["asking"])
        found = checks.of(ALICE)
        assert (found["battery"], found["position"]) == (3.92, [49.3, -123.1])
        assert found["silent_at"] is None
        (alice,) = (p for p in chat.service.people()["contacts"] if p["public_key"] == ALICE)
        assert alice["last_heard"] == alice["check"]["at"] == found["at"]
        assert len(chat.db.readings(ALICE)) == 2
        with pytest.raises(Refused):
            checks.ask(BOB)


@scenario
async def test_the_circle_may_ask_ours(chat):
    chat.radio.people += [
        Contact(BOB, "Bob", 1, flags=1),
        Contact(fake_key("Cy"), "Cy", 1, flags=2),
    ]
    async with chat.running():
        checks = chat.service.checks
        Emergency(chat.service).configure([DM])
        checks.soon()
        assert not checks.allowed and marked(chat) == {"Cy"}
        await checks.allow(True)
        await until(lambda: marked(chat) == {"Alice", "Cy"})
        assert checks.allowed and chat.service.radio_state()["circle_checks"]
        Emergency(chat.service).configure([f"dm-{BOB}"])
        checks.soon()
        await until(lambda: marked(chat) == {"Bob", "Cy"})  # Cy was marked in another app
        assert next(c for c in chat.radio.people if c.name == "Bob").flags == 3
        await checks.allow(False)
        await until(lambda: marked(chat) == {"Cy"})
        assert not checks.allowed and chat.service.info.answers == 0


VOLTS = ({"channel": 1, "type": "voltage", "value": 3.92},)


@scenario
async def test_asking_the_whole_circle(chat):
    chat.radio.people += [Contact(BOB, "Bob", 1), Contact(fake_key("Cy"), "Cy", 1)]
    async with chat.running():
        checks = chat.service.checks
        with pytest.raises(Refused, match="Nobody"):
            checks.ask_circle()
        Emergency(chat.service).configure([DM, f"dm-{BOB}"])
        chat.radio.readings[ALICE] = VOLTS
        checks.ask_circle()
        assert checks.circle()["doing"] == {"done": 0, "of": 2}
        assert checks.of(ALICE)["waiting"] and checks.of(BOB)["waiting"]
        with pytest.raises(Refused, match="already"):
            checks.ask_circle()
        await until(lambda: not checks.circle()["doing"])
        # One after the other, and Cy is not in the circle
        assert [c[1] for c in chat.radio.calls("request_telemetry")] == [ALICE, BOB]
        last = checks.circle()["last"]
        assert (last["answered"], last["of"]) == (1, 2)
        assert checks.of(ALICE)["battery"] == 3.92 and checks.of(BOB)["silent_at"]
        # What failed does not hide when it last worked, and is still known after a start
        chat.radio.readings.clear()
        checks.ask_circle()
        await until(lambda: not checks.circle()["doing"])
        again = Checks(chat.service)
        assert again.of(ALICE)["at"] and again.of(ALICE)["silent_at"]
        assert again.circle()["last"]["answered"] == 0


@scenario
async def test_checking_the_circle_can_be_stopped(chat):
    chat.radio.people += [Contact(BOB, "Bob", 1)]
    async with chat.running():
        checks = chat.service.checks
        Emergency(chat.service).configure([DM, f"dm-{BOB}"])
        checks.ask_circle()
        await until(lambda: checks.of(ALICE)["asking"])
        checks.stop()
        await until(lambda: not checks.circle()["doing"])
        assert checks.circle()["last"]["of"] == 1 and checks.of(BOB)["silent_at"] is None


@scenario
async def test_checking_the_circle_keeps_the_way_to_who_never_answered(chat):
    """A second try forgets it, and most of them only never allowed it."""
    ask = chat.radio.request_telemetry

    async def along_a_route(key):
        return replace(await ask(key), flood=False)

    chat.radio.request_telemetry = along_a_route
    async with chat.running():
        checks = chat.service.checks
        Emergency(chat.service).configure([DM])
        checks.ask_circle()
        await until(lambda: not checks.circle()["doing"])
        assert not chat.radio.calls("reset_path")
        chat.db.save_readings(ALICE, VOLTS)
        checks.ask_circle()
        await until(lambda: not checks.circle()["doing"])
        assert len(chat.radio.calls("reset_path")) == 1
