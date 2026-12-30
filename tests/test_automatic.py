"""Weather that a sensor shares by itself."""

import pytest
from helpers import ALICE, PUBLIC, scenario, until

from meshy.bulletins import weather_from
from meshy.fake_radio import fake_key
from meshy.radio import Contact
from meshy.service import Refused

SENSOR = fake_key("Creek")
OUTSIDE = (
    {"channel": 1, "type": "voltage", "value": 3.9},
    {"channel": 1, "type": "temperature", "value": 31.0},
    {"channel": 2, "type": "temperature", "value": 7.44},
    {"channel": 2, "type": "humidity", "value": 81.6},
)


def test_the_chip_is_not_the_weather():
    assert weather_from(list(OUTSIDE)) == {"temperature": 7.4, "humidity": 82}
    assert weather_from(list(OUTSIDE[:2])) is None


async def ready(chat, readings=OUTSIDE, every=3):
    chat.db.save_login(SENSOR, "hello", 0)
    if readings:
        chat.radio.readings[SENSOR] = readings
    chat.service.automatic.start(SENSOR, PUBLIC, "Lynn Creek", every, (49.337, -123.04))


def add(chat):
    chat.radio.people.append(Contact(SENSOR, "Creek", 4))


def sent(chat):
    return [call[2] for call in chat.radio.calls("send_channel")]


def later(chat, hours):
    chat.db.sql.execute("UPDATE automatic SET tried_at = tried_at - ?", (int(hours * 3600),))


@scenario
async def test_shares_on_time_and_no_more_often(chat):
    add(chat)
    async with chat.running():
        await ready(chat)
        automatic = chat.service.automatic
        await automatic.run_due()
        await until(lambda: len(sent(chat)) == 1)
        text = "WEATHER - Lynn Creek: 7.4C, humidity 82 | 6h, every 3h @49.337,-123.040"
        assert sent(chat) == [text]
        await automatic.run_due()
        later(chat, 2.9)
        await automatic.run_due()
        assert len(chat.radio.calls("request_telemetry")) == 1
        later(chat, 0.2)
        await automatic.run_due()
        await until(lambda: len(sent(chat)) == 2)
        (job,) = automatic.overview()
        assert (job["sensor"], job["chat"], job["problem"]) == ("Creek", "Public", None)
        automatic.stop(job["id"])
        later(chat, 9)
        await automatic.run_due()
        assert automatic.overview() == [] and len(sent(chat)) == 2


@scenario
async def test_runs_by_itself(chat):
    add(chat)
    chat.report_interval = 0.02
    async with chat.running():
        await ready(chat)
        await until(lambda: sent(chat))
        chat.radio.drop()
        await until(lambda: not chat.service.connected)
        await until(lambda: chat.service.connected)
        assert len(sent(chat)) == 1


@pytest.mark.parametrize(
    ("readings", "problem"), [(None, "did not answer"), (OUTSIDE[:2], "no outside temperature")]
)
def test_a_failure_waits_for_its_next_turn(chat, readings, problem):
    add(chat)

    async def run():
        async with chat.running():
            await ready(chat, readings)
            for _ in range(3):
                await chat.service.automatic.run_due()
            assert problem in chat.service.automatic.overview()[0]["problem"]
            assert len(chat.radio.calls("request_telemetry")) == 1 and sent(chat) == []

    import asyncio

    asyncio.run(run())


@scenario
async def test_needs_a_sensor_you_are_logged_in_to(chat):
    add(chat)
    async with chat.running():
        start = chat.service.automatic.start
        for key in (SENSOR, ALICE, "ab" * 32):
            with pytest.raises(Refused, match="Log in"):
                start(key, PUBLIC, "Creek", 3, None)
        chat.db.save_login(SENSOR, "hello", 0)
        with pytest.raises(Refused, match="where the sensor is"):
            start(SENSOR, PUBLIC, " ", 3, None)
        start(SENSOR, PUBLIC, "Creek", 3, None)
        start(SENSOR, PUBLIC, "Creek", 6, None)  # replaces it
        assert [job["every"] for job in chat.service.automatic.overview()] == [6]
