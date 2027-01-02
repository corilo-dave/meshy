"""The web API, against the simulated radio."""

import re
import time
from dataclasses import replace

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from test_photos import jpeg

from meshy.config import Config, DataConfig, RadioConfig, WebConfig
from meshy.fake_radio import FakeRadio, fake_key
from meshy.radio import Incoming
from meshy.web import STATIC, create_app, database_path, phone_addresses

DM = f"dm-{fake_key('Alice')}"
SCRIPT = "<script>alert(1)</script>"


class Site:
    def __init__(self, folder):
        self.config = Config(
            radio=RadioConfig(transport="fake"),
            web=WebConfig(access_code="123456"),
            data=DataConfig(path=str(folder / "chat.db")),
        )
        self.radio = FakeRadio()
        self.radio.inbox.append(Incoming("dm", SCRIPT, 1, sender=fake_key("Alice")[:12]))
        self.app = create_app(self.config, make_radio=lambda: self.radio)

    def login(self, client):
        assert client.post("/api/login", json={"code": "123456"}).status_code == 200


@pytest.fixture
def site(tmp_path):
    return Site(tmp_path)


@pytest.fixture
def client(site):
    with TestClient(site.app) as client:
        site.login(client)
        for _ in range(200):
            if client.get("/api/state").json()["radio"]["status"] == "connected":
                break
            time.sleep(0.01)
        yield client


def test_everything_needs_a_login(site):
    with TestClient(site.app) as client:
        for method, path in [
            ("GET", "/api/state"),
            ("GET", "/api/contacts"),
            ("POST", "/api/contacts"),
            ("DELETE", "/api/contacts/x"),
            ("PUT", "/api/contacts/x/nickname"),
            ("GET", "/api/contacts/x/names"),
            ("GET", f"/api/conversations/{DM}/messages"),
            ("POST", f"/api/conversations/{DM}/messages"),
            ("POST", f"/api/conversations/{DM}/read"),
            ("POST", "/api/messages/1/retry"),
            ("DELETE", "/api/messages/1"),
            ("POST", "/api/channels"),
            ("DELETE", "/api/channels/x"),
            ("GET", "/api/channels/x/key"),
            ("POST", "/api/advert"),
        ]:
            response = client.request(method, path)
            assert response.status_code == 401, path
            assert response.json()["error"]["code"] == "login"
        with pytest.raises(WebSocketDisconnect), client.websocket_connect("/ws") as page:
            page.receive_json()


def test_wrong_codes_are_limited(site):
    with TestClient(site.app) as client:
        for _ in range(5):
            assert client.post("/api/login", json={"code": "000000"}).status_code == 401
        assert client.post("/api/login", json={"code": "123456"}).status_code == 429


def test_cookie_is_protected_and_survives_a_restart(site):
    with TestClient(site.app) as client:
        header = client.post("/api/login", json={"code": "123456"}).headers["set-cookie"]
        assert "HttpOnly" in header and "samesite=lax" in header.lower()
        cookies = dict(client.cookies)
    with TestClient(site.app, cookies=cookies) as client:
        assert client.get("/api/state").status_code == 200


def test_other_sites_cannot_use_the_login(client):
    for origin in ("http://evil.example", "null"):
        assert client.post("/api/advert", headers={"Origin": origin}).status_code == 403
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect("/ws", headers={"Origin": origin}) as page:
                page.receive_json()
    assert client.post("/api/advert", headers={"Origin": "http://testserver"}).status_code == 204


def test_sending_with_live_updates(client):
    with client.websocket_connect("/ws") as page:
        body = {"client_id": "a-client-id", "text": "hello"}
        sent = client.post(f"/api/conversations/{DM}/messages", json=body)
        assert sent.status_code == 202
        statuses = []
        while "delivered" not in statuses:
            update = page.receive_json()
            if update["type"] == "message_status":
                assert update["data"]["id"] == sent.json()["id"]
                statuses.append(update["data"]["status"])
        assert statuses == ["sending", "sent", "delivered"]
    again = client.post(f"/api/conversations/{DM}/messages", json=body)
    assert again.json()["id"] == sent.json()["id"]
    state = client.get("/api/state").json()["conversations"][0]
    assert state["last_message"]["status"] == "delivered"


def test_history_pages_and_plain_text(client):
    ids = []
    for i in range(3):
        body = {"client_id": f"client-{i}", "text": str(i)}
        ids.append(client.post(f"/api/conversations/{DM}/messages", json=body).json()["id"])
    path = f"/api/conversations/{DM}/messages"
    assert [m["text"] for m in client.get(path).json()["messages"]] == [SCRIPT, "0", "1", "2"]
    page = client.get(path, params={"before": ids[2], "limit": 2}).json()["messages"]
    assert [m["text"] for m in page] == ["0", "1"]


def test_errors_are_readable(client):
    body = {"client_id": "a-client-id", "text": "x" * 161}
    error = client.post(f"/api/conversations/{DM}/messages", json=body).json()["error"]
    assert error["code"] == "too_long" and "1 bytes" in error["message"]
    assert client.post("/api/channels", json={"kind": "odd"}).json()["error"]["code"] == "invalid"
    assert client.get("/api/conversations/none/messages").status_code == 404


def test_keys_are_only_in_the_key_route(client):
    made = client.post("/api/channels", json={"kind": "private", "name": "Family"}).json()
    key = client.get(f"/api/channels/{made['id']}/key").json()["key"]
    assert len(key) == 32
    assert key not in client.get("/api/state").text + str(made)
    assert client.delete(f"/api/channels/{made['id']}").status_code == 204


def test_page_can_only_load_from_here(client):
    policy = client.get("/").headers["content-security-policy"]
    assert "default-src 'self'" in policy
    assert "http" not in policy.replace("ws://testserver", "")


def test_simulated_radio_has_its_own_history(site):
    real = replace(site.config, radio=RadioConfig(transport="ble"))
    assert database_path(real) != database_path(site.config)


def test_maps_are_served_in_parts(site, tmp_path):
    fonts = tmp_path / "maps" / "fonts" / "Noto Sans Regular"
    fonts.mkdir(parents=True)
    (fonts / "0-255.pbf").write_bytes(b"letters")
    (tmp_path / "maps" / "world.pmtiles").write_bytes(b"0123456789")
    with TestClient(site.app) as client:
        assert client.get("/maps/world.pmtiles").status_code == 401
        assert client.get("/maps/fonts/Noto Sans Regular/0-255.pbf").status_code == 401
        site.login(client)
        part = client.get("/maps/world.pmtiles", headers={"Range": "bytes=2-4"})
        assert (part.status_code, part.content) == (206, b"234")
        assert client.get("/maps/region.pmtiles").status_code == 404
        assert client.get("/maps/chat.pmtiles").status_code == 404
        assert client.get("/maps/fonts/Noto Sans Regular/0-255.pbf").content == b"letters"
        assert client.get("/maps/fonts/..%2F..%2F/0-255.pbf").status_code == 404
        maps = client.get("/api/state").json()["maps"]
        assert (maps["world"], maps["region"], maps["fonts"]) == (True, None, True)
        assert maps["areas"] == [] and maps["doing"] is None


def test_the_area_is_kept_and_is_a_place_on_earth(site):
    with TestClient(site.app) as client:
        site.login(client)
        area = {"name": "Squamish", "lat": 49.704, "lon": -123.16}
        assert client.get("/api/state").json()["area"] is None
        assert client.put("/api/area", json={**area, "lat": 95}).status_code == 422
        assert client.put("/api/area", json=area).status_code == 204
        assert client.get("/api/state").json()["area"] == {**area, "lat": 49.7, "country": "CA"}


def test_page_never_builds_html_from_text():
    from meshy.web import STATIC

    script = "".join(file.read_text(encoding="utf-8") for file in sorted(STATIC.glob("*.js")))
    for unsafe in ("innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "randomUUID"):
        assert unsafe not in script.replace("crypto.randomUUID() needs", "")


def plain(page):
    """As it is on disk: only the version is added, so that a browser can keep it."""
    return re.sub(r'(\?v=\w{12}(?="))|( data-page="\w{12}")', "", page)


def test_printed_instructions(client, site):
    assert client.get("/card").status_code == 200
    card = client.get("/api/card").json()
    assert card["access_code"] == "123456" and card["usb"] is False
    assert card["address"] == "http://localhost:8000"
    assert card["phones"] and all(a.endswith(":8000") for a in card["phones"])
    assert not any(part in str(card["phones"]) for part in ("127.0.0.1", "169.254.", "localhost"))
    assert phone_addresses("127.0.0.1", 8000) == []
    client.cookies.clear()
    assert client.get("/api/card").status_code == 401
    # The page itself holds nothing of this household. It is filled in after logging in.
    assert plain(client.get("/card").text) == (STATIC / "card.html").read_text(encoding="utf-8")


@pytest.mark.parametrize(
    ("address", "file", "count"),
    [("/story", "story.html", 7), ("/slides", "slides.html", 13), ("/meshy", "meshy.html", 12)],
)
def test_slideshow(client, site, address, file, count):
    """It holds nothing of this household, so anyone at home can open it without the code."""
    client.cookies.clear()
    page = client.get(address).text
    assert plain(page) == (STATIC / file).read_text(encoding="utf-8")
    for part in re.findall(r'(?:src|href)="(/static/[^"]+)"', page):
        assert client.get(part).status_code == 200, part
    # The content security policy would drop a style in the page without a word.
    assert not re.search(r"\sstyle=|<style", page)
    slides = re.findall(r"<section .*?</section>", page, re.S)
    # On a phone, each shows only a part of its drawing (slides.js).
    parts = re.findall(r'<section [^>]*data-phone="(\d+ \d+ \d+ \d+)"', page)
    assert len(parts) == count
    assert len(slides) == count and all('<div class="words">' in slide for slide in slides)
    # For many people, a radio only plays music (the owner's wish): so first, and most of the time.
    words = re.sub(r"<[^>]*>", "", page.split("</header>")[1])
    clear = [bool(two) for two in re.findall(r"(?i)(two-way )?\bradios?\b", words)]
    assert clear[0] and sum(clear) >= 0.8 * len(clear)
    drawn = set(re.findall(r'<symbol id="([\w-]+)"', page))
    assert drawn == set(re.findall(r'<use href="#([\w-]+)"', page))


def test_photo_of_a_radio(client_factory):
    with client_factory() as client:
        state = client.get("/api/state").json()
        key = state["radios"][0]["key"]
        path = f"/api/photos/{key}"
        assert state["photos"] == {} and client.get(path).status_code == 404
        assert client.put(path, content=jpeg("box")).status_code == 204
        stamp = client.get("/api/state").json()["photos"][key]
        shown = client.get(f"{path}?{stamp}")
        assert shown.content == jpeg("box") and shown.headers["content-type"] == "image/jpeg"
        assert shown.headers["cache-control"].startswith("private")
        for bad, status in ((b"<svg onload=x>", 400), (jpeg("x") + bytes(3_000_000), 413)):
            assert client.put(path, content=bad).status_code == status
        assert client.put(f"/api/photos/{'ab' * 32}", content=jpeg("x")).status_code == 404
        assert client.get(path).content == jpeg("box")
        assert client.get("/api/card").json()["repeaters"] == []
        assert client.delete(path).status_code == 204
        assert client.get("/api/state").json()["photos"] == {}
        client.cookies.clear()
        for ask in (client.get, client.delete):
            assert ask(path).status_code == 401


def test_inviting(client, site):
    made = client.post("/api/channels", json={"kind": "private", "name": "Family"}).json()
    path = f"/api/channels/{made['id']}/invites"
    alice = fake_key("Alice")
    body = {"public_key": alice, "how": "message", "client_id": "an-invite"}
    sent = client.post(path, json=body).json()
    assert sent["message"]["invite_to"] == made["id"]
    assert sent["conversation"]["id"] == DM
    assert client.post(path, json={"public_key": alice, "how": "qr"}).status_code == 200
    assert client.post(path, json={"public_key": alice, "how": "message"}).status_code == 422
    link = f"meshcore://channel/add?name=Hikers&secret={'ab' * 16}"
    client.portal.call(site.radio.deliver, Incoming("dm", link, 9, sender=alice[:12]))
    for _ in range(200):
        history = client.get(f"/api/conversations/{DM}/messages").json()["messages"]
        if history[-1]["invite"]:
            break
        time.sleep(0.01)
    assert history[-1]["invite"]["name"] == "Hikers"
    assert "ab" * 16 not in str(history)
    joined = client.post(f"/api/messages/{history[-1]['id']}/join").json()
    assert joined["title"] == "Hikers" and joined["can_send"]


def test_people_in_a_group(client):
    made = client.post("/api/channels", json={"kind": "private", "name": "Family"}).json()
    path, alice = f"/api/channels/{made['id']}", fake_key("Alice")
    client.post(f"{path}/invites", json={"public_key": alice, "how": "qr"})
    assert client.put(f"{path}/people/{alice}", json={"marked": True}).status_code == 204
    view = client.get(f"{path}/people").json()
    assert view["invited"][0]["marked_at"] and view["heard"] == []
    body = {"name": "Nobody", "public_key": alice}
    assert client.put(f"{path}/names", json=body).status_code == 404
    assert client.delete(f"{path}/people/{alice}").status_code == 204
    assert client.get(f"{path}/people").json()["invited"] == []


def test_sharing_weather(client):
    body = {"kind": "weather", "place": "Hope", "values": {"temperature": 8}, "valid": 6}
    shown = client.post("/api/services", json=body).json()
    assert shown == {"text": "WEATHER - Hope: 8C | 6h", "bytes": 23, "ok": True}
    assert client.get("/api/services").json()["services"] == []  # only shown, not sent
    public = next(
        c for c in client.get("/api/state").json()["conversations"] if c["title"] == "Public"
    )
    body |= {"conversation_id": public["id"], "client_id": "a-report"}
    assert client.post("/api/services", json=body).json()["message"]["service"]["place"] == "Hope"
    body |= {"kind": "power", "values": {"state": "out", "note": "since noon"}, "client_id": None}
    assert client.post("/api/services", json=body).json()["text"].startswith("POWER - Hope: out,")
    body["values"] = {"sky": "raining frogs"}
    assert client.post("/api/services", json=body).status_code == 422


def test_the_plan_is_the_same_on_every_device(client_factory):
    with client_factory() as client:
        assert client.get("/api/state").json()["plan"] == []
        for part, marked in (("paper", True), ("phones", True), ("paper", False)):
            assert client.put(f"/api/plan/{part}", json={"marked": marked}).status_code == 204
        assert client.get("/api/state").json()["plan"] == ["phones"]
        assert client.put("/api/plan/radio", json={"marked": True}).status_code == 422


def test_choosing_labels_and_pins(client):
    first = client.get("/api/state").json()["signs"]
    assert first["set"] == "emergency" and first["labels"][:2] == ["ok", "help"]
    # Nobody can switch off how to call for help, and a bulletin needs some pin.
    assert client.put("/api/signs", json={"set": "own", "labels": ["risk"], "pins": []}).is_success
    own = client.get("/api/state").json()["signs"]
    assert (own["set"], own["labels"], own["pins"]) == ("own", ["ok", "help", "risk"], ["pin"])
    protest = {"set": "own", **first["sets"]["protest"]}  # chosen one by one, it is still that set
    client.put("/api/signs", json=protest)
    assert client.get("/api/state").json()["signs"]["set"] == "protest"
    assert client.put("/api/signs", json={**protest, "labels": ["nonsense"]}).status_code == 422


def test_the_neighbourhood_is_that_of_the_home(client_factory):
    with client_factory() as client:
        assert client.get("/api/state").json()["place"] == {"hood": "", "city": ""}
        words = {"hood": " Mount  Pleasant,: (east)\n", "city": "V" * 60}
        assert client.put("/api/place", json=words).status_code == 204
        # What parts the words of a message is not in it, so that a hello can be read again.
        place = client.get("/api/state").json()["place"]
        assert place == {"hood": "Mount Pleasant east", "city": "V" * 30}
        assert client.put("/api/plan/hello", json={"marked": True}).status_code == 204


def test_no_two_files_of_the_page_use_the_same_name():
    """They share one space for names, and a second one of the same name stops its whole file."""
    page = (STATIC / "index.html").read_text(encoding="utf-8")
    seen = {}
    for file in re.findall(r'<script src="/static/([\w.]+)"', page):
        script = (STATIC / file).read_text(encoding="utf-8")
        names = re.findall(r"^(?:async )?(?:const|let|function\*?|class) ([\w$]+)", script, re.M)
        for several in re.findall(r"^(?:const|let) [\[{]([^=]*)[\]}] =", script, re.M):
            names += re.findall(r"[\w$]+", several)
        for name in names:
            assert name not in seen, f"{name} is in {seen.get(name)} and in {file}"
            seen[name] = file


def test_a_sound_plays_from_one_to_five_minutes(site):
    with TestClient(site.app) as client:
        site.login(client)
        for wrong in (0, 6):
            answer = client.put("/api/alert/minutes", json={"minutes": wrong})
            assert answer.status_code == 422
        assert client.put("/api/alert/minutes", json={"minutes": 2}).status_code == 204
        assert client.get("/api/state").json()["alert"]["minutes"] == 2


def test_an_egg_can_be_marked_and_taken_back(site):
    with TestClient(site.app) as client:
        site.login(client)
        for marked, plan in ((True, ["backup"]), (True, ["backup"]), (False, [])):
            answer = client.put("/api/plan/backup", json={"marked": marked})
            assert answer.status_code == 204
            assert client.get("/api/state").json()["plan"] == plan
        assert client.put("/api/plan/other", json={"marked": True}).status_code == 422


def test_the_film_is_served_in_parts(site):
    client = TestClient(site.app)
    part = client.get("/static/story.mp4", headers={"Range": "bytes=4-7"})
    assert (part.status_code, part.content) == (206, b"ftyp")
    assert part.headers["content-type"] == "video/mp4"
