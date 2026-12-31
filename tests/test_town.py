"""The neighbourhood of the simulated radio."""

from helpers import Chat, scenario, until

from meshy.fake_town import FAMILY, GROUPS, OPEN, TALK, TownRadio, group_secret
from meshy.groups import Groups
from meshy.service import channel_id


@scenario
async def test_the_town_is_full_and_answers(chat: Chat):
    chat.radio = town = TownRadio()
    async with chat.running():
        await until(lambda: not town.inbox)
        titles = {c["title"] for c in chat.db.conversations() if c["kind"] == "channel"}
        assert titles == {"Public", *OPEN, *GROUPS}
        circles = {c["title"]: c for c in Groups(chat.service).circles()["groups"]}
        for name, members in GROUPS.items():
            assert {p["name"] for p in circles[name]["people"]} == set(members), name
        assert circles["Oak Street"]["mentioned_at"]
        assert len(TALK) > 35

        town.random.uniform = lambda low, high: 0.01  # nobody has to wait for them
        id = channel_id(group_secret(FAMILY))
        chat.service.send(id, "client-1", "Home soon")

        def everyone():
            circles = Groups(chat.service).circles()["groups"]
            family = next(c for c in circles if c["title"] == FAMILY)
            return all(p["got"] for p in family["people"])

        await until(everyone)
