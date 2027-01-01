"""Services: reports that Meshy draws and anyone can read."""

import re
import time
from pathlib import Path

import pytest
from helpers import ALICE, DM, PUBLIC, dm, scenario, until

from meshy import bulletins, signs
from meshy.radio import Incoming
from meshy.service import Refused

FULL = "WEATHER - Deep Cove: 8C, rain, wind SW 20, river rising | 6h, every 3h @49.328,-122.953"


def test_the_documented_example():
    assert bulletins.read(FULL) == {
        "kind": "weather",
        "place": "Deep Cove",
        "values": {
            "temperature": 8,
            "sky": "rain",
            "wind": 20,
            "wind_from": "SW",
            "note": "river rising",
        },
        "valid": 6,
        "every": 3,
        "position": [49.328, -122.953],
        "withdrawn": False,
    }


@pytest.mark.parametrize(
    ("text", "values"),
    [
        ("WEATHER - Hope: -3.5C | 1h", {"temperature": -3.5, "note": ""}),
        ("WEATHER - Hope: wind 0, humidity 100 | 12h", {"wind": 0, "wind_from": None}),
        ("WEATHER - Hope: smoke, stay in, 99C | 2h", {"sky": "smoke", "note": "stay in, 99C"}),
    ],
)
def test_parts_can_be_left_out(text, values):
    assert values.items() <= bulletins.read(text)["values"].items()


@pytest.mark.parametrize(
    "text",
    [
        "WEATHER - Hope: nice day | 3h",
        "WEATHER - Hope: 8C",
        "WEATHER - Hope: 8C | 0h",
        "WEATHER - Hope: 8C | 999h",
        "WEATHER - Hope: 8C | 3h @99.0,10.0",
        "WEATHER: 8C | 3h",
        "TRAFFIC - Hope: 8C | 3h",
        "The WEATHER - Hope: 8C | 3h",
        "weather in Hope?",
    ],
)
def test_anything_else_is_an_ordinary_message(text):
    assert bulletins.read(text) is None


def test_what_is_written_reads_back():
    values = {"temperature": 8.0, "sky": "heavy rain", "wind": 20, "wind_from": "SW"}
    values |= {"gusts": 45, "humidity": 90, "note": "road | closed @ km 4"}
    text = bulletins.write("weather", "Deep: Cove", values, 6, 3, (49.3281, -122.9534))
    report = bulletins.read(text)
    assert report["place"] == "Deep Cove" and report["position"] == [49.328, -122.953]
    assert report["values"] == {**values, "temperature": 8, "note": "road closed km 4"}


@scenario
async def test_only_the_sender_takes_a_report_back(chat):
    async with chat.running():
        power, over = "POWER - Hope: out | for now", "POWER - Hope: no longer applies | ended"
        chat.radio.deliver(said(power, 1), said(power, 2, "Bob"), said(over, 3, "Cy"))
        await until(lambda: len(chat.texts(PUBLIC)) == 3)
        assert {s["from"] for s in bulletins.overview(chat.db)} == {"Alice", "Bob"}
        chat.radio.deliver(said(over, 4, "Bob"))
        await until(lambda: len(chat.texts(PUBLIC)) == 4)
        assert [s["from"] for s in bulletins.overview(chat.db)] == ["Alice"]
        # They can report again afterwards.
        chat.radio.deliver(said("POWER - Hope: flickering | for now", 5, "Bob"))
        await until(lambda: len(chat.texts(PUBLIC)) == 5)
        assert [s["from"] for s in bulletins.overview(chat.db)] == ["Bob", "Alice"]


@scenario
async def test_removing_and_hiding(chat):
    async with chat.running():
        mine = chat.service.report(PUBLIC, "client-mine", "POWER - Hope: out | for now")["id"]
        chat.radio.deliver(said("ROAD - Hope: closed | for now", 1))
        await until(lambda: len(bulletins.overview(chat.db)) == 2)
        theirs = next(s["id"] for s in bulletins.overview(chat.db) if not s["mine"])
        with pytest.raises(Refused):
            chat.service.end_report(theirs, "client-theirs")
        chat.service.hide_report(theirs)
        assert [s["id"] for s in bulletins.overview(chat.db)] == [mine]
        assert len(chat.radio.calls("send_channel")) == 1  # hiding tells nobody
        assert [s["removed"] for s in bulletins.everything(chat.db)] == ["here", None]
        chat.service.unhide_report(theirs)
        assert len(bulletins.overview(chat.db)) == 2
        chat.service.hide_report(theirs)
        chat.radio.deliver(said("ROAD - Hope: open | for now", 2))
        await until(lambda: len(bulletins.overview(chat.db)) == 2)
        ended = chat.service.end_report(mine, "client-end")["id"]
        await until(lambda: chat.status(ended) == "sent")
        sent = chat.radio.calls("send_channel")[-1][2]
        assert sent == "POWER - Hope: no longer applies | ended"
        assert [s["mine"] for s in bulletins.overview(chat.db)] == [False]
        (gone,) = [s for s in bulletins.everything(chat.db) if s["removed"]]
        assert (gone["id"], gone["removed"]) == (mine, "sender")


@scenario
async def test_a_removal_counts_here_at_once(chat):
    async with chat.running():
        text = "POWER - Hope: out | for now"
        id = chat.service.report(DM, "client-dm", text)["id"]
        await until(lambda: chat.status(id) == "delivered")
        chat.radio.acks.extend([None, None, None])
        ended = chat.service.end_report(id, "client-end")["id"]
        await until(lambda: chat.status(ended) == "failed")
        assert not bulletins.overview(chat.db)
        (report,) = bulletins.everything(chat.db)  # it may still be on their screen
        assert (report["removed"], report["removal"]) == ("sender", "failed")
        again = chat.service.end_report(id, "client-again")["id"]
        await until(lambda: chat.status(again) == "delivered")
        assert bulletins.everything(chat.db)[0]["removal"] is None


def test_nobody_knows_how_long():
    text = bulletins.write("power", "Oak St", {"state": "out", "note": ""}, None, None, None)
    assert text == "POWER - Oak St: out | for now"
    assert bulletins.read(text)["valid"] is None
    later = bulletins.write("power", "Oak St", {"state": "out"}, None, 3, (49.3, -123.1))
    assert later == "POWER - Oak St: out | for now, every 3h @49.300,-123.100"
    assert (bulletins.read(later)["valid"], bulletins.read(later)["every"]) == (None, 3)


@scenario
async def test_an_open_end_is_old_news_after_a_day(chat):
    async with chat.running():
        chat.radio.deliver(said("POWER - Hope: out | for now", 1))
        await until(lambda: chat.texts(PUBLIC))
        for hours, ended in ((23, False), (25, True)):
            at = int(time.time()) - hours * 3600
            chat.db.sql.execute("UPDATE messages SET created_at = ?", (at,))
            assert bulletins.overview(chat.db)[0]["ended"] is ended


@pytest.mark.parametrize("word", bulletins.STATES)
def test_every_state_reads_back(word):
    for state, level in bulletins.STATES[word].items():
        values = {"state": state, "note": "since noon, whole street"}
        text = bulletins.write(word.lower(), "Oak St", values, 12, None, None)
        assert text == f"{word} - Oak St: {state}, since noon, whole street | 12h"
        report = bulletins.read(text)
        assert report["values"] == {**values, "level": level} and report["kind"] == word.lower()


def test_a_state_nobody_knows_is_an_ordinary_message():
    assert bulletins.read("POWER - Oak St: wobbly | 12h") is None
    assert bulletins.read("ROAD - Oak St: out | 12h") is None


def said(text, second, name="Alice"):
    return Incoming("channel", f"{name}: {text}", second, slot=0)


@scenario
async def test_the_latest_of_each_service(chat):
    async with chat.running():
        hope, cove = "WEATHER - Hope: {}C | 6h, every 3h", "WEATHER - Cove: 5C | 1h"
        chat.radio.deliver(said(hope.format(4), 1), said(hope.format(7), 2), said(cove, 3))
        chat.radio.deliver(said(hope.format(9), 4, "Bob"), said("Lovely weather", 5))
        await until(lambda: len(chat.texts(PUBLIC)) == 5)
        services = bulletins.overview(chat.db)
        assert [(s["from"], s["place"]) for s in services] == [
            ("Bob", "Hope"),
            ("Alice", "Cove"),
            ("Alice", "Hope"),
        ]
        alice = services[2]
        assert [point["value"] for point in alice["history"]] == [4, 7]
        assert not alice["ended"] and not alice["late"] and not alice["mine"]
        assert ("services", {}) in chat.events


@scenario
async def test_late_ended_and_gone(chat):
    async with chat.running():
        chat.radio.deliver(said("WEATHER - Hope: 4C | 6h, every 3h", 1))
        await until(lambda: chat.texts(PUBLIC))

        def after(hours):
            at = int(time.time()) - int(hours * 3600)
            chat.db.sql.execute("UPDATE messages SET created_at = ?", (at,))
            found = bulletins.overview(chat.db)
            return (found[0]["late"], found[0]["ended"]) if found else None

        assert after(4) == (False, False)
        assert after(5) == (True, False)
        assert after(7) == (True, True)
        assert after(31) is None


@scenario
async def test_sharing_one(chat):
    async with chat.running():
        sent = chat.service.report(PUBLIC, "client-report", FULL)
        await until(lambda: chat.status(sent["id"]) == "sent")
        assert chat.radio.calls("send_channel")[0][2] == FULL  # what the MeshCore app shows
        (mine,) = bulletins.overview(chat.db)
        assert mine["mine"] and mine["due"] - mine["at"] == 3 * 3600
        with pytest.raises(Refused, match="Say where"):
            chat.service.report(PUBLIC, "client-other", "WEATHER - Hope: | 3h")
        assert ALICE not in str(mine)


def test_the_page_still_draws_every_older_state():
    script = (Path(bulletins.__file__).parent / "static" / "services.js").read_text("utf-8")
    for word, states in bulletins.STATES.items():
        assert re.search(rf"^  {word.lower()}: {{ title.*$", script, re.M), word
        for state in states:
            assert re.search(rf'{word.lower()}: {{[^}}]*"?{state}"?: "', script), (word, state)


@scenario
async def test_what_several_people_say_about_a_place(chat):
    async with chat.running():
        power = "POWER - {}: {} | 12h"
        chat.radio.deliver(
            said(power.format("Lynn Valley", "out"), 1),
            said(power.format("lynn-valley", "out"), 2, "Bob"),
            said(power.format("Lynn Valley.", "on"), 3, "Cy"),
            said(power.format("Hope", "out"), 4),
            said("ROAD - Lynn Valley: open | 12h", 5),
        )
        await until(lambda: len(chat.texts(PUBLIC)) == 5)
        (group,) = bulletins.summary(bulletins.overview(chat.db))
        assert (group["kind"], len(group["ids"])) == ("power", 3)
        counts = {c["state"]: c["count"] for c in group["counts"]}
        assert counts == {"out": 2, "on": 1}
        # A new report replaces that person's earlier one, in any conversation.
        text = power.format("Lynn Valley", "on")
        chat.radio.deliver(said(text, 6, "Bob"))
        await until(lambda: len(chat.texts(PUBLIC)) == 6)
        (group,) = bulletins.summary(bulletins.overview(chat.db))
        assert {c["state"]: c["count"] for c in group["counts"]} == {"out": 1, "on": 2}


def test_how_far_it_reaches():
    for km, words in ((2, "within 2 km"), (0.5, "within 500 m"), (1.5, "within 1.5 km")):
        values = {"state": "out", "note": "since noon, whole street", "within": km}
        text = bulletins.write("power", "Oak St", values, 12, None, None)
        assert text == f"POWER - Oak St: out, {words}, since noon, whole street | 12h"
        assert bulletins.read(text)["values"] == {**values, "level": "bad"}
    storm = bulletins.read("WEATHER - Hope: storm, within 20 km | 3h")["values"]
    assert storm == {"sky": "storm", "within": 20, "note": ""}
    # Anything unlikely is only a note.
    far = bulletins.read("POWER - Hope: out, within 900 km | 3h")["values"]
    assert far["note"] == "within 900 km" and "within" not in far


@scenario
async def test_who_got_our_report(chat):
    async with chat.running():
        text = "POWER - Hope: out | for now"
        name = chat.service.radio_state()["name"]
        first = chat.service.report(PUBLIC, "client-first", text)["id"]
        await until(lambda: chat.status(first) == "sent")
        got = f"GOT IT - POWER - hope: thanks, {name}"
        other = "GOT IT - POWER - Hope: thanks, Someone else"
        chat.radio.deliver(said(got, 1, "Bob"), said(got, 2, "Bob"), said(other, 3, "Cy"))
        await until(lambda: len(chat.texts(PUBLIC)) == 4)
        (mine,) = bulletins.overview(chat.db)
        assert mine["got"] == ["Bob"]
        # What they confirmed was the earlier version.
        second = chat.service.report(PUBLIC, "client-second", text)["id"]
        await until(lambda: chat.status(second) == "sent")
        assert bulletins.overview(chat.db)[0]["got"] == []


@scenario
async def test_saying_that_we_got_one(chat):
    async with chat.running():
        chat.radio.deliver(said("POWER - Hope: out | for now", 1))
        chat.radio.deliver(said("POWER - Hope: out | for now", 2, "Bob"))
        await until(lambda: len(bulletins.overview(chat.db)) == 2)
        alice = next(s["id"] for s in bulletins.overview(chat.db) if s["from"] == "Alice")
        shown = chat.service.confirm_report(alice, None)
        sent = chat.service.confirm_report(alice, "client-got")["id"]
        assert shown == {"text": chat.db.message(sent)["text"]}
        await until(lambda: chat.status(sent) == "sent")
        words = chat.radio.calls("send_channel")[-1][2]
        assert words == "GOT IT - POWER - Hope: thanks, Alice"
        confirmed = {s["from"]: s["confirmed"] for s in bulletins.overview(chat.db)}
        assert confirmed == {"Alice": "sent", "Bob": None}
        with pytest.raises(Refused):
            chat.service.confirm_report(sent, "client-again")


@scenario
async def test_our_report_stays_listed_when_it_fails(chat):
    async with chat.running():
        chat.radio.acks.extend([None, None, None])
        id = chat.service.report(DM, "client-dm", "POWER - Hope: out | for now")["id"]
        await until(lambda: chat.status(id) == "failed")
        (mine,) = bulletins.overview(chat.db)
        assert (mine["id"], mine["status"]) == (id, "failed") and mine["error"]
        chat.service.retry(id)
        await until(lambda: chat.status(id) == "delivered")
        assert bulletins.overview(chat.db)[0]["status"] == "delivered"
        # In a private message, no name is needed.
        chat.radio.deliver(dm("GOT IT - POWER - Hope: thanks", 9))
        await until(lambda: bulletins.overview(chat.db)[0]["got"])


def test_the_page_has_the_same_colours_and_times():
    script = (Path(bulletins.__file__).parent / "static" / "services.js").read_text("utf-8")
    colours = re.search(r"const PIN_COLOURS = {(.*)}", script)[1]
    assert tuple(re.findall(r"(\w+): ", colours)) == bulletins.COLOURS
    fast = re.search(r"const FAST = \[(.*)\];", script)[1]
    assert tuple(re.findall(r'"(\w+)"', fast.upper())) == bulletins.FAST


def test_every_sign_can_be_drawn():
    """The page has a picture and a colour for each, and a pin is one of the symbols."""
    script = (Path(signs.__file__).parent / "static" / "signs.js").read_text("utf-8")
    drawn = re.findall(r'(\w+): \["[^"]+", "#[0-9a-f]{6}"', script)
    assert set(drawn) == {*signs.LABELS, *signs.PINS, "test"}
    icons = script[script.index("const LABEL_ICONS") : script.index("/** Title, colour")]
    assert {*signs.LABELS} <= {*re.findall(r'(\w+): "M', icons), *bulletins.SYMBOLS}
    assert set(signs.PINS) == set(bulletins.SYMBOLS)
    for chosen in signs.SETS.values():
        assert set(chosen["labels"]) <= set(signs.LABELS) and set(chosen["pins"]) <= set(signs.PINS)


@scenario
async def test_what_changes_fast_is_old_sooner(chat):
    async with chat.running():
        chat.radio.deliver(said("POLICE - Main St: moving in, from the east | for now", 1))
        chat.radio.deliver(said("POWER - Main St: out | for now", 2))
        await until(lambda: len(bulletins.overview(chat.db)) == 2)
        at = int(time.time()) - 3 * 3600
        chat.db.sql.execute("UPDATE messages SET created_at = ?", (at,))
        ended = {s["kind"]: s["ended"] for s in bulletins.overview(chat.db)}
        assert ended == {"police": True, "power": False}


def test_a_notice_in_ones_own_words():
    values = {"title": "Lane out, (south)", "symbol": "bridge", "note": "use Cambie"}
    text = bulletins.write("notice", "Main St", values, None, None, (49.27, -123.13))
    words = "NOTICE - Main St: Lane out south (bridge), use Cambie"
    assert text == f"{words} | for now @49.270,-123.130"
    read = bulletins.read(text)
    assert read["values"] == {"title": "Lane out south", "symbol": "bridge", "note": "use Cambie"}
    # A symbol that only a newer Meshy knows stays readable.
    newer = bulletins.read("NOTICE - Main St: Loose dog (dog) | 3h")["values"]
    assert (newer["title"], newer["symbol"]) == ("Loose dog (dog)", "pin")
    empty = bulletins.write("notice", "Main St", {"title": " "}, None, None, None)
    assert bulletins.read(empty) is None


@scenario
async def test_two_notices_at_one_place(chat):
    async with chat.running():
        text = "NOTICE - Main St: {} | for now"
        store = chat.service.report(PUBLIC, "client-store", text.format("Store closed (shop)"))
        chat.service.report(PUBLIC, "client-lane", text.format("Lane out (road)"))
        await until(lambda: len(chat.radio.calls("send_channel")) == 2)

        def titles():
            return {s["values"]["title"] for s in bulletins.overview(chat.db)}

        assert titles() == {"Store closed", "Lane out"}
        name = chat.service.radio_state()["name"]
        got = f"GOT IT - NOTICE - Main St, Lane out: thanks, {name}"
        chat.radio.deliver(said(got, 1, "Bob"))
        await until(lambda: any(s["got"] for s in bulletins.overview(chat.db)))
        assert [s["got"] for s in bulletins.overview(chat.db)] == [["Bob"], []]
        ended = chat.service.end_report(store["id"], "client-end")
        assert ended["text"] == "NOTICE - Main St, Store closed: no longer applies | ended"
        assert titles() == {"Lane out"}


def test_the_page_offers_the_same_symbols():
    script = (Path(bulletins.__file__).parent / "static" / "services.js").read_text("utf-8")
    block = script[script.index("const SYMBOLS") : script.index("/** One shade each")]
    assert re.findall(r'(\w+): \["', block) == list(bulletins.SYMBOLS)


def test_a_name_on_a_pin_is_enough():
    values = {"title": "Road closed", "symbol": "pin", "colour": None, "note": ""}
    text = bulletins.write("notice", "", values, 24, None, (49.281, -123.12))
    assert text == "NOTICE - Map pin: Road closed | 24h @49.281,-123.120"
    read = bulletins.read(text)
    assert read["values"] == {"title": "Road closed", "symbol": "pin", "note": ""}
    end = bulletins.write_end(read)
    assert end == "NOTICE - Map pin, Road closed: no longer applies | ended"
    assert bulletins.read(end)["withdrawn"]
    assert bulletins.write("notice", "", values, None, None, None).startswith("NOTICE - Somewhere:")


def test_everything_that_can_be_added_to_it():
    values = {"title": "Flood", "symbol": "water", "colour": "red", "within": 1, "note": "go up"}
    text = bulletins.write("alert", "Main St", values, 6, None, None)
    assert text == "ALERT - Main St: Flood (water), red, within 1 km, go up | 6h"
    read = bulletins.read(text)
    assert read["values"] == {**values, "level": "bad"} and read["kind"] == "alert"


@scenario
async def test_one_bulletin_through_all_its_changes(chat):
    async with chat.running():
        for second, text in enumerate(
            (
                "NOTICE - Map pin: Road closed | 24h @49.281,-123.120",
                "ALERT - Map pin: Road closed, within 1 km | 24h @49.281,-123.120",
                "NOTICE - Main St: Road open, formerly Road closed, one lane | 6h @49.281,-123.120",
                "NOTICE - Map pin: Free soup | 24h",
                "NOTICE - Map pin: Road closed | 3h @49.300,-123.000",
            ),
            1,
        ):
            chat.radio.deliver(said(text, second))
        await until(lambda: len(chat.texts(PUBLIC)) == 5)
        second_road, soup, road = bulletins.overview(chat.db)
        titles = [v["values"]["title"] for v in road["history"]]
        assert titles == ["Road closed", "Road closed", "Road open"]
        # It stays the same bulletin, so that a page that shows it can follow it.
        assert road["first"] == road["history"][0]["id"] != road["id"]
        assert [v["kind"] for v in road["history"]] == ["notice", "alert", "notice"]
        assert road["values"]["was"] == "Road closed" and road["values"]["note"] == "one lane"
        # A later one of the old name is another bulletin.
        assert len(second_road["history"]) == len(soup["history"]) == 1
        chat.radio.deliver(said("NOTICE - Main St, Road open: no longer applies | ended", 9))
        await until(lambda: len(chat.texts(PUBLIC)) == 6)
        assert [s["values"]["title"] for s in bulletins.overview(chat.db)] == [
            "Road closed",
            "Free soup",
        ]


def test_a_new_name_says_what_it_was():
    values = {"title": "Road open", "was": "Road closed", "note": "one lane"}
    text = bulletins.write("notice", "", values, 6, None, None)
    assert text == "NOTICE - Somewhere: Road open, formerly Road closed, one lane | 6h"


@scenario
async def test_the_removed_ones_can_be_cleared(chat):
    def gone():
        return [s["id"] for s in bulletins.everything(chat.db) if s["removed"]]

    async with chat.running():
        chat.radio.deliver(said("ROAD - Hope: closed | for now", 1))
        chat.radio.deliver(said("WATER - Yale: unsafe | for now", 2))
        await until(lambda: len(bulletins.overview(chat.db)) == 2)
        ids = [s["id"] for s in bulletins.overview(chat.db)]
        for id in ids:
            chat.service.hide_report(id)
        chat.service.clear_removed(ids, True)
        assert not gone() and not bulletins.overview(chat.db)
        chat.service.clear_removed(ids, False)  # Undo
        assert sorted(gone()) == sorted(ids)
        chat.service.clear_removed(ids, True)
        # Something new about the same road shows again.
        chat.radio.deliver(said("ROAD - Hope: open | for now", 3))
        await until(lambda: len(bulletins.overview(chat.db)) == 1)
        # Ours, which others have not heard is over, stays in sight.
        mine = chat.service.report(DM, "client-mine", "POWER - Hope: out | for now")["id"]
        await until(lambda: chat.status(mine) == "delivered")
        chat.radio.acks.extend([None, None, None])
        ended = chat.service.end_report(mine, "client-end")["id"]
        await until(lambda: chat.status(ended) == "failed")
        chat.service.clear_removed([mine], True)
        assert gone() == [mine]
