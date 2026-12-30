"""Links shared by MeshCore apps."""

import pytest

from meshy.cards import BadLink, ChannelLink, read_link, short_name
from meshy.radio import Contact

KEY = "9cd8fcf22a47333b591d96a2b848b73f457b1bb1a3ea2453a885f9e5787765b1"


def test_the_documented_examples():
    link = f"meshcore://contact/add?name=Example+Contact&public_key={KEY}&type=1"
    assert read_link(link) == Contact(KEY, "Example Contact", 1)
    secret = "8b3387e9c5cdea6ac9e5edbaa115cd72"
    link = f"meshcore://channel/add?name=Public&secret={secret}"
    assert read_link(link) == ChannelLink("Public", secret)


@pytest.mark.parametrize("position", [b"", bytes(8)])
def test_business_card(position):
    flags = 0x81 | (0x10 if position else 0)
    details = bytes([flags]) + position + "Zoë".encode()
    card = b"\x11\x00" + bytes.fromhex(KEY) + bytes(4 + 64) + details
    assert read_link(f"meshcore://{card.hex()}") == Contact(KEY, "Zoë", 1)


@pytest.mark.parametrize(
    "text",
    [
        "",
        "Tyson",
        "https://example.com",
        "meshcore://zz",
        "meshcore://1100",
        "meshcore://contact/add?name=Al&public_key=abc&type=1",
        f"meshcore://contact/add?name=Hill&public_key={KEY}&type=2",
        f"meshcore://contact/add?public_key={KEY}&type=1",
        f"meshcore://contact/add?name=Al&public_key={KEY}&type=x",
    ],
)
def test_bad_links(text):
    with pytest.raises(BadLink):
        read_link(text)


def test_names_fit_the_radio():
    assert short_name("a" * 40) == "a" * 31
    assert short_name("👋" * 10) == "👋" * 7
    assert short_name(" A\x1b\nl ") == "Al"
