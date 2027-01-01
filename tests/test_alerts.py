"""The alarm for a call for help. No test makes a sound: a list stands in for the speaker."""

import time
import wave

from helpers import ALICE, DM, PUBLIC, dm, group, scenario, until

from meshy import alerts, bulletins, circle
from meshy.alerts import Alerts
from meshy.groups import Groups
from meshy.radio import Incoming


def listen(chat):
    """The alarm, with a list of what the speaker was told."""
    played = []
    alarm = Alerts(chat.db, lambda kind, body: chat.events.append((kind, body)), played.append)
    groups = Groups(chat.service)
    chat.service.alarm = lambda message, conversation: alarm.hear(
        message,
        conversation,
        lambda: groups.in_my_circle(conversation, message),
        groups.radio_of(conversation, message),
    )
    return alarm, played


def names(alarm):
    return [call["from"] for call in alarm.overview()["calls"]]


def now():
    return int(time.time())


@scenario
async def test_a_call_for_help_sounds_until_someone_saw_it(chat):
    async with chat.running():
        alarm, played = listen(chat)
        chat.radio.deliver(dm("How are you?", now()))
        chat.radio.deliver(dm("NEED HELP - Ann: at the hall", now() + 1))
        await until(lambda: names(alarm) == ["Ann"])
        assert played == [True] and alarm.overview()["calls"][0]["conversation_id"] == DM
        assert "alert" in [kind for kind, _ in chat.events]
        alarm.seen()
        assert played == [True, False] and not names(alarm)
        assert not chat.radio.calls("send_direct")  # nobody is told


@scenario
async def test_ok_from_the_same_person_ends_it(chat):
    async with chat.running():
        alarm, played = listen(chat)
        chat.radio.deliver(dm("NEED HELP - Ann", now()), dm("(Ben) [HELP!]", now() + 1))
        await until(lambda: len(names(alarm)) == 2)
        chat.radio.deliver(dm("OK - Ann: found my way", now() + 2))
        await until(lambda: names(alarm) == ["Ben"])
        assert played[-1] is True
        chat.radio.deliver(dm("(Ben) [OK]", now() + 3))
        await until(lambda: not names(alarm))
        assert played[-1] is False


@scenario
async def test_a_heads_up_is_silent_and_ends_nothing(chat):
    async with chat.running():
        alarm, played = listen(chat)
        chat.radio.deliver(dm("HEADS UP - Ann: smoke", now()), dm("(Ben) [HELP!]", now() + 1))
        await until(lambda: names(alarm) == ["Ben"])
        chat.radio.deliver(dm("HEADS UP - Ben: fire", now() + 2), dm("later", now() + 3))
        await until(lambda: "later" in chat.texts(DM))
        assert names(alarm) == ["Ben"] and played == [True]


@scenario
async def test_an_alert_about_anything(chat):
    async with chat.running():
        alarm, played = listen(chat)
        flood = "ALERT - Main St: Flooding (warning), within 1 km, {} | for now @49.270,-123.130"
        chat.radio.deliver(dm("NOTICE - Main St: Store closed (shop) | 3h", now()))
        chat.radio.deliver(dm(flood.format("move uphill"), now() + 1))
        await until(lambda: alarm.overview()["calls"])
        (call,) = alarm.overview()["calls"]
        assert (call["kind"], call["title"]) == ("alert", "Alert: Flooding")
        assert call["text"] == "Main St, move uphill" and played == [True]
        alarm.seen()
        chat.radio.deliver(dm(flood.format("still rising"), now() + 2))
        await until(lambda: len(chat.texts()) == 3)
        assert played == [True, False]  # an update of what we saw stays silent
        chat.radio.deliver(dm("ALERT - Oak St: Gas leak (fire) | 6h", now() + 3))
        await until(lambda: alarm.overview()["calls"])
        chat.radio.deliver(dm("ALERT - Oak St, Gas leak: no longer applies | ended", now() + 4))
        await until(lambda: not alarm.overview()["calls"])
        assert played == [True, False, True, False]
        listed = bulletins.overview(chat.db)
        assert {(s["kind"], s["values"]["title"]) for s in listed} == {
            ("alert", "Flooding"),
            ("notice", "Store closed"),
        }
        assert next(s for s in listed if s["kind"] == "alert")["values"]["within"] == 1


@scenario
async def test_someone_who_calls_again_is_heard_again(chat):
    async with chat.running():
        alarm, played = listen(chat)
        chat.radio.deliver(dm("NEED HELP - Ann", now()))
        await until(lambda: names(alarm))
        alarm.seen()
        chat.radio.deliver(dm("NEED HELP - Ann: hurry", now() + 1))
        await until(lambda: names(alarm))
        assert played == [True, False, True]


@scenario
async def test_strangers_and_old_calls_do_not_set_it_off(chat):
    async with chat.running():
        alarm, played = listen(chat)
        loud = "Mallory: NEED HELP - Mallory: wake up"
        chat.radio.deliver(Incoming("channel", loud, now(), slot=0))
        chat.radio.deliver(dm("NEED HELP - Ann", now() - 2 * 24 * 3600))
        chat.radio.deliver(dm("TEST - Ann", now()))
        await until(lambda: len(chat.texts()) == 2)
        assert not played and not names(alarm)
        chat.db.set("emergency_target", PUBLIC)  # as it could be until the end of 2026
        chat.radio.deliver(Incoming("channel", loud, now() + 1, slot=0))
        await until(lambda: len(chat.texts(PUBLIC)) == 2)
        assert not played


@scenario
async def test_without_sound_it_is_still_shown(chat):
    async with chat.running():
        alarm, played = listen(chat)
        alarm.set_sound(False)
        chat.radio.deliver(dm("NEED HELP - Ann", now()))
        await until(lambda: names(alarm))
        assert not played and not alarm.overview()["sound"]
        alarm.seen()
        alarm.try_it()
        assert played == [True]  # asked for by hand
        alarm.close()
        assert played == [True, False] and ALICE


def test_the_sound_is_there():
    with wave.open(str(alerts.SOUND)) as sound:
        assert 1.5 < sound.getnframes() / sound.getframerate() < 6


@scenario
async def test_an_alert_that_changes(chat):
    async with chat.running():
        alarm, played = listen(chat)
        chat.radio.deliver(dm("ALERT - Map pin: Flood | 6h", now()))
        await until(lambda: len(alarm.overview()["calls"]) == 1)
        alarm.seen()
        # Under another name it is still the one that somebody here has seen.
        chat.radio.deliver(dm("ALERT - Map pin: Big flood, formerly Flood | 6h", now() + 1))
        await until(lambda: len(chat.texts(DM)) == 2)
        assert played == [True, False] and not alarm.overview()["calls"]
        chat.radio.deliver(dm("ALERT - Map pin: Fire | 6h", now() + 2))
        await until(lambda: len(alarm.overview()["calls"]) == 1)
        chat.radio.deliver(dm("NOTICE - Map pin: Fire | 6h", now() + 3))  # no alarm any more
        await until(lambda: not alarm.overview()["calls"])
        assert played == [True, False, True, False]


@scenario
async def test_the_sender_turns_the_alarm_on_and_no_label_does(chat):
    async with chat.running():
        alarm, played = listen(chat)
        chat.radio.deliver(dm("(Ann) [HELP] no hurry", now()), dm("(Ann) [WARNING] ice", now() + 1))
        await until(lambda: len(chat.texts(DM)) == 2)
        assert not played
        chat.radio.deliver(dm("(Ann) [WARNING!] ice on the bridge", now() + 2))
        await until(lambda: names(alarm) == ["Ann"])
        assert alarm.overview()["calls"][0]["title"] == "Message from Ann: WARNING"
        chat.radio.deliver(dm("(Ann) [CLEAR]", now() + 3), dm("[!] come here", now() + 4))
        await until(lambda: names(alarm) == ["Alice"])  # without a name, it is the contact
        assert alarm.overview()["calls"][0]["title"] == "Message from Alice"


@scenario
async def test_only_ones_own_circle_sounds_it(chat):
    async with chat.running():
        alarm, played = listen(chat)
        id, _ = await group(chat)
        slot = chat.db.conversation(id)["channel_slot"]
        other, _ = await group(chat, "Street")
        circle.save(chat.service, [other])  # the circle is somebody else now
        chat.radio.deliver(Incoming("channel", "Alice: [HELP!] one", now(), slot=slot))
        chat.radio.deliver(dm("[HELP!] two", now() + 1), dm("ALERT - Oak St: Gas | 6h", now() + 2))
        await until(lambda: len(chat.texts(DM)) == 2)
        assert not played
        circle.save(chat.service, [other, id])
        chat.radio.deliver(Incoming("channel", "Alice: [HELP!] three", now() + 3, slot=slot))
        await until(lambda: names(alarm) == ["Alice"])
        alarm.seen()
        # She belongs to it, so she can also call in private.
        Groups(chat.service).match(id, "Alice", ALICE)
        chat.radio.deliver(dm("[HELP!] four", now() + 4))
        await until(lambda: names(alarm) == ["Alice"])


@scenario
async def test_somebody_of_the_circle_calls_through_another_group(chat):
    async with chat.running():
        alarm, played = listen(chat)
        id, _ = await group(chat)
        slot = chat.db.conversation(id)["channel_slot"]
        circle.save(chat.service, [DM])
        chat.radio.deliver(Incoming("channel", "Zoe: [HELP!] one", now(), slot=slot))
        await until(lambda: len(chat.texts(id)) == 1)
        assert not played
        chat.radio.deliver(Incoming("channel", "Alice: [HELP!] two", now() + 1, slot=slot))
        await until(lambda: names(alarm) == ["Alice"])


@scenario
async def test_the_same_alarm_by_two_ways_sounds_once(chat):
    async with chat.running():
        alarm, played = listen(chat)
        id, _ = await group(chat)
        slot = chat.db.conversation(id)["channel_slot"]
        circle.save(chat.service, [id, DM])
        chat.radio.deliver(Incoming("channel", "Alice: [HELP!] flood", now(), slot=slot))
        await until(lambda: names(alarm) == ["Alice"])
        alarm.seen()
        chat.radio.deliver(dm("[HELP!] flood", now() + 5))
        await until(lambda: len(chat.texts(DM)) == 1)
        assert played == [True, False] and not names(alarm)
        chat.radio.deliver(dm("[HELP!] now the cellar", now() + 6))
        await until(lambda: names(alarm) == ["Alice"])
        chat.radio.deliver(Incoming("channel", "Alice: [OK] all fine", now() + 7, slot=slot))
        await until(lambda: not names(alarm))  # wherever she says so


def test_what_a_first_press_plays_is_silent():
    with wave.open(str(alerts.SOUND.with_name("silence.wav"))) as sound:
        assert not any(sound.readframes(sound.getnframes()))


@scenario
async def test_each_home_chooses_how_long_it_plays(chat):
    async with chat.running():
        alarm, played = listen(chat)
        assert alarm.overview()["minutes"] == 3
        alarm.set_minutes(5)
        assert alarm.overview()["minutes"] == 5
        long = []
        alarm._start = long.append
        chat.radio.deliver(dm("(Ann) [HELP!]", now()))
        await until(lambda: names(alarm) == ["Ann"])
        assert long == [300]
