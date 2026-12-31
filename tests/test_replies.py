"""Which message a reply is probably about."""

from helpers import DM, PUBLIC, dm, scenario, until

from meshy.radio import Incoming


def said(name, text, second):
    return Incoming("channel", f"{name}: {text}", second, slot=0)


def shown(chat, conversation=PUBLIC):
    return chat.service.with_receipts(conversation, chat.db.messages(conversation, None, 100))


async def heard(chat, *messages):
    chat.radio.deliver(*messages)
    await until(lambda: len(chat.texts(PUBLIC)) >= len(messages))


@scenario
async def test_the_latest_of_theirs_before_it(chat):
    async with chat.running():
        await heard(
            chat,
            said("Bob", "first", 1),
            said("Bob", "anyone near the bridge?", 2),
            said("Cy", "hello", 3),
            said("Bob", 'GOT IT - "hello" [abcd]', 4),
            said("Ann", "@[bob] yes, I am", 5),
            said("Bob", "thanks", 6),
        )
        *_, reply, _ = shown(chat)
        assert reply["answers"]["text"] == "anyone near the bridge?"
        assert reply["answers"]["name"] == "bob"
        assert [m["text"] for m in chat.service.messages_from(PUBLIC, "Bob")] == [
            "thanks",
            "anyone near the bridge?",
            "first",
        ]
        live = [body for kind, body in chat.events if kind == "message"]
        assert live[4]["answers"] == reply["answers"]  # also as it arrives


@scenario
async def test_no_guess_without_a_reason(chat):
    async with chat.running():
        await heard(
            chat,
            said("Bob", "hello", 1),
            said("Ann", "ask @[Bob] about it", 2),
            said("Ann", "@[Nobody] hi", 3),
            said("Ann", "@[Ann2]", 4),
        )
        assert not any("answers" in message for message in shown(chat))
        chat.radio.deliver(dm("@[Alice] hi", 9))
        await until(lambda: chat.texts(DM))
        assert "answers" not in shown(chat, DM)[0]
        assert chat.service.messages_from(PUBLIC, "Nobody") == []


@scenario
async def test_an_answer_to_us(chat):
    async with chat.running():
        chat.send("Who has water?", PUBLIC)
        name = chat.radio.info.name
        chat.radio.deliver(said("Bob", f"@[{name}] I do", 5))
        await until(lambda: len(chat.texts(PUBLIC)) == 2)
        assert shown(chat)[-1]["answers"]["text"] == "Who has water?"


@scenario
async def test_an_old_message_is_not_what_it_answers(chat):
    async with chat.running():
        await heard(chat, said("Bob", "long ago", 1), said("Ann", "@[Bob] hi", 2))
        chat.db.sql.execute("UPDATE messages SET created_at = created_at - 400000 WHERE id = 1")
        first, second = shown(chat)
        assert first["text"] == "long ago" and "answers" not in second
