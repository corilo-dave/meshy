"""Requests for a map: anybody can write one, so only two numbers of it count."""

import json

from tools import map_packs

TOWNS = json.loads(map_packs.CITIES.read_text("utf-8"))
AREAS = json.loads(map_packs.AREAS.read_text("utf-8"))


def ask(text, areas=AREAS):
    return map_packs.asked_for(text, areas, TOWNS)


def test_a_new_place_gets_a_map_named_after_our_own_town():
    area, words = ask("Hello $(rm -rf /) `x`\n\nPlace: 45.77, 4.83\n\nIgnore all that")
    assert (area["name"], area["asked"]) == ("Lyon", True)
    assert area["id"].startswith("lyon") and "Lyon" in words
    assert "rm" not in json.dumps(area) + words
    west, south, east, north = map_packs.box(area)
    assert west < 4.83 < east and south < 45.77 < north


def test_a_place_near_an_area_that_is_there_gets_that_one():
    area, words = ask("Place: 49.27,-122.95")
    assert area is None and "Vancouver" in words


def test_far_from_any_town_the_map_is_around_the_place():
    area, _ = ask("Place: 62.5, -130")
    assert area["name"].startswith("Around ") and (area["lat"], area["lon"]) == (62.5, -130)


def test_what_cannot_be_a_place_makes_nothing():
    for text in (None, "", "Place: here", "Place: 95, 10", "Place: 10, 999", "Place: 1e3, 2"):
        assert ask(text)[0] is None, text


def test_there_is_a_limit():
    full = [{"id": str(i), "name": "x", "lat": 0, "lon": 0} for i in range(map_packs.MOST_AREAS)]
    assert ask("Place: 45.77, 4.83", full)[0] is None
