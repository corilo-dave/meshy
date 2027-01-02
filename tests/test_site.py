"""The page on the web (tools/make_site.py)."""

import re
from html import unescape

from tools import make_site
from tools.help_pictures import STATIC


def words(html):
    return " ".join(unescape(re.sub(r"<[^>]+>", "", html)).split())


def test_it_says_the_same_as_help():
    page = (make_site.SITE / "index.html").read_text("utf-8")
    meshy = "".join((STATIC / name).read_text("utf-8") for name in ("help.js", "setup.js"))
    shared = re.findall(r"<(\w+)[^>]* data-help>(.*?)</\1>", page, re.S)
    assert len(shared) > 20
    assert not [text for _, text in shared if words(text) not in meshy]
    help_ = (STATIC / "help.js").read_text("utf-8")
    titles = re.findall(r'^    feature\(.*\), "([^"]+)",', help_, re.M)
    assert len(titles) == 6 and not [title for title in titles if title not in page]


def test_every_address_of_it_is_there(tmp_path, monkeypatch):
    monkeypatch.setattr(make_site, "OUT", tmp_path / "site")
    make_site.main()
    out = make_site.OUT
    for file in [*out.glob("*.html"), *out.rglob("*.css")]:
        text = file.read_text("utf-8")
        links = re.findall(r'(?:href|src|data-onward)="([^"#]+)"|url\("([^"]+)"\)', text)
        for link in (a or b for a, b in links):
            if link.startswith("https://"):
                continue
            assert not link.startswith("/"), (file.name, link)  # it is in a folder on the web
            assert (file.parent / link).is_file(), (file.name, link)
        assert "data-help" not in text
