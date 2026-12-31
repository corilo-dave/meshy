"""Keeping the PC awake. No test asks Windows for it: a pretend one stands in."""

import asyncio

from meshy import awake
from meshy.awake import Awake
from meshy.db import Database


class Pretend:
    def __init__(self):
        self.plug, self.agrees, self.asked = True, True, []

    def plugged_in(self):
        return self.plug

    def hold(self, wish):
        self.asked.append(wish)
        return self.agrees


def test_awake_while_plugged_in(tmp_path):
    home, power, told = Database(tmp_path / "m.db"), Pretend(), []
    keeper = Awake(home, lambda kind, body: told.append(body), power)
    keeper.look()
    keeper.look()
    assert power.asked == [True] and keeper.overview()["holding"]
    power.plug = False
    keeper.look()
    assert power.asked == [True, False] and not keeper.overview()["plugged_in"]
    assert told[-1] == keeper.overview()
    power.plug = True
    keeper.look()
    keeper.set_wanted(False)
    assert power.asked == [True, False, True, False] and not told[-1]["holding"]
    assert not Awake(home, print, power).overview()["wanted"]  # also after a restart
    home.close()


def test_it_never_claims_what_windows_refused(tmp_path):
    home, power = Database(tmp_path / "m.db"), Pretend()
    power.agrees = False
    keeper = Awake(home, lambda *_: None, power)
    keeper.look()
    assert not keeper.overview()["holding"]
    home.close()


def test_it_notices_the_plug_and_lets_go_at_the_end(tmp_path, monkeypatch):
    monkeypatch.setattr(awake, "LOOK_EVERY", 0.01)
    home, power = Database(tmp_path / "m.db"), Pretend()

    async def script():
        keeper = Awake(home, lambda *_: None, power)
        keeper.start()
        power.plug = False
        async with asyncio.timeout(10):
            while keeper.holding:
                await asyncio.sleep(0.01)
        power.plug = True
        async with asyncio.timeout(10):
            while not keeper.holding:
                await asyncio.sleep(0.01)
        keeper.close()

    asyncio.run(script())
    assert power.asked == [True, False, True, False]
    home.close()


def test_without_a_way_to_do_it(tmp_path):
    home = Database(tmp_path / "m.db")
    keeper = Awake(home, print, None)
    keeper.look()
    assert not keeper.overview()["can"] and not keeper.overview()["holding"]
    home.close()
