"""The pages, clicked through in a real browser: the program itself runs, with the simulated radio.

Each test has a Meshy and a browser of its own, so none depends on another. It uses the Edge or
Chrome that is on the computer, and nothing is downloaded. Without either, these are skipped; on
GitHub they must run. Every test also fails if a script breaks, if anything is wider than the
screen, or if the page asks another host for something.

These are about what somebody does, and not about how it looks. When a fault of the page got
through, add what would have found it.
"""

import os
import re
import socket
import subprocess
import sys
import time
from pathlib import Path

import httpx
import pytest
from playwright.sync_api import Error, expect, sync_playwright

ROOT = Path(__file__).parent.parent
CODE = "111111"
WIDE, PHONE = (1300, 900), (390, 844)
BOTH = pytest.mark.parametrize("size", [WIDE, PHONE], ids=["wide", "phone"])
WAIT = 20_000  # ms: GitHub's machines can be slow
ORANGE = "rgb(240, 138, 36)"


@pytest.fixture(scope="module")
def browser():
    # Only for this file: while it runs, asyncio.run() of the other tests would not work.
    with sync_playwright() as tool:
        for channel in ("msedge", "chrome"):
            try:
                found = tool.chromium.launch(channel=channel)
            except Error:
                continue
            yield found
            found.close()
            return
        if os.environ.get("CI"):
            pytest.fail("There is no Edge or Chrome here, so the pages were not tried.")
        pytest.skip("This needs Edge or Chrome.")


def start(folder):
    with socket.socket() as free:
        free.bind(("127.0.0.1", 0))
        port = free.getsockname()[1]
    settings = f'[web]\nhost = "127.0.0.1"\nport = {port}\naccess_code = "{CODE}"\n'
    (folder / "config.toml").write_text(settings)
    env = {**os.environ, "PYTHONPATH": str(ROOT), "PYTHONUTF8": "1"}
    with (folder / "output.txt").open("w") as output:
        program = [sys.executable, "-m", "meshy", "--fake-radio"]
        running = subprocess.Popen(program, cwd=folder, env=env, stdout=output, stderr=output)
    return running, f"http://127.0.0.1:{port}"


@pytest.fixture(scope="module")
def spare(tmp_path_factory, browser):
    """Starting one takes some seconds. So the next one starts while a test still runs."""
    waiting = []

    def more():
        waiting.append(start(tmp_path_factory.mktemp("meshy")))

    def take():
        more()
        return waiting.pop(0)

    more()
    yield take
    for running, _ in waiting:
        running.kill()
        running.wait()


@pytest.fixture
def meshy(spare):
    """The address of a running Meshy with nothing in it but what the simulated radio has."""
    running, address = spare()
    try:
        for _ in range(300):
            try:
                httpx.get(address, trust_env=False)
                break
            except httpx.TransportError:
                time.sleep(0.1)
        yield address
    finally:
        running.kill()
        running.wait()


class Screen:
    """One device that has Meshy open."""

    def __init__(self, browser, address, size, level, **kept):
        self.address, self.problems = address, []
        width, height = size
        phone = size == PHONE
        self.context = browser.new_context(
            viewport={"width": width, "height": height}, has_touch=phone, locale="en-CA"
        )
        self.page = self.context.new_page()
        self.page.set_default_timeout(WAIT)
        self.page.on("pageerror", lambda error: self.problems.append(f"Script: {error.stack}"))
        self.page.on("request", self._only_meshy)
        # No test may depend on the internet, or on GitHub being there.
        self.context.route(lambda url: not url.startswith(address), lambda route: route.abort())
        self.page.route("**/api/maps", lambda route: route.fulfill(json={"base": 0, "areas": []}))
        self.page.goto(f"{address}/")
        kept = {"level": level, "welcomed": "yes", "knows advanced": "yes"} | kept
        self.page.evaluate("kept => Object.assign(localStorage, kept)", kept)
        self.page.goto(f"{address}/#code={CODE}")
        self.page.reload()
        self.ready()

    def _only_meshy(self, request):
        if not request.url.startswith((self.address, "data:", "blob:")):
            self.problems.append(f"Asked another host: {request.url}")

    def ready(self):
        self.page.wait_for_function(
            "() => typeof state !== 'undefined' && state?.radio?.status === 'connected'"
            " && typeof emergency !== 'undefined' && emergency"
        )

    def fits(self):
        wide = "() => document.documentElement.scrollWidth > innerWidth"
        assert not self.page.evaluate(wide), f"Wider than the screen: {self.page.url}"

    def shown(self, *ids):
        """Which of these parts one can see."""
        seen = "ids => ids.filter(id => document.getElementById(id).offsetParent !== null)"
        return self.page.evaluate(seen, list(ids))

    def button(self, name, inside=None):
        place = self.page.locator(inside) if inside else self.page
        return place.get_by_role("button", name=name).locator("visible=true").first


@pytest.fixture
def screen(browser, meshy):
    opened = []

    def show(size=WIDE, level="simple", **kept):
        opened.append(Screen(browser, meshy, size, level, **kept))
        return opened[-1]

    yield show
    problems = []
    for one in opened:
        if not one.page.is_closed():
            one.fits()
        problems += one.problems
        one.context.close()
    assert not problems


# What everybody comes for


@BOTH
def test_every_page_opens(screen, size):
    for level in ("simple", "advanced"):
        one = screen(size, level)
        for name in ("circle", "settings", "guide", "home", ""):
            one.page.evaluate("name => name ? openPage(name) : goHome()", name)
            one.page.wait_for_timeout(150)
            one.fits()
        for page in ("showMe()", "showMe('code')", "showShareMeshy()", "showTargets()"):
            one.page.evaluate(f"() => {{ {page} }}")
            one.page.wait_for_timeout(100)
            one.fits()
        people = one.page.evaluate("state.people.contacts.length")
        assert people == 3
        one.page.evaluate("() => showPerson(state.people.contacts[0])")
        expect(one.page.locator("#sheet-title")).to_have_text("About this person")


@BOTH
def test_telling_the_circle_that_one_is_ok(screen, size):
    one = screen(size)
    page = one.page
    page.evaluate("() => showGuide('checkins')")
    page.locator("#guide-body").get_by_label(re.compile("Alice")).check()
    page.locator("#guide-body").get_by_label(re.compile("Bob")).check()
    expect(page.locator(".picked-circle")).to_contain_text("Alice and Bob")
    # Said once, and it goes to the radio when one goes on.
    allow = page.locator("#guide-body .let-check")
    expect(allow).to_contain_text("You can turn this off in Settings")
    one.button("Continue", "#guide-body").click()
    page.wait_for_function("() => state.radio.circle_checks")
    page.evaluate("() => { showGuide('checkins'); }")
    expect(allow).to_have_count(0)
    page.evaluate("() => { goHome(); showCircle(); startWriting(); }")
    one.button("Label", "#tell-box").click()
    one.button(re.compile("I’m OK"), "#tell-labels").click()
    expect(page.locator("#tell-label")).to_have_text("I’m OK")
    page.locator("#tell-text").fill("All at home")
    one.button(re.compile("^Send"), "#tell-box").click()
    page.wait_for_function("() => myNodes.length === 2 && myNodes.every(n => n.people[0].got)")
    sent = page.evaluate("() => myNodes.map(n => n.message.text)")
    assert sent == ["[OK] All at home"] * 2
    # In the chat, the label is the heading of its message
    page.evaluate("() => openChat(myNodes[0].id)")
    message = page.locator("#messages .bubble.labelled").last
    expect(message.locator(".label-head")).to_have_text("I’m OK")
    expect(message.locator(".typed")).to_have_text("All at home")
    one.fits()


@BOTH
def test_a_message_to_one_person(screen, size):
    one = screen(size)
    one.page.evaluate("() => startDirect(state.people.contacts.find(p => p.name === 'Bob'))")
    one.page.locator("#text").fill("Home by six")
    one.button("Send", "#chat").click()
    expect(one.page.locator("#messages")).to_contain_text("Home by six")
    done = (
        "() => [...shown.values()].some(m => m.text === 'Home by six' && m.status === 'delivered')"
    )
    one.page.wait_for_function(done)


# Setting up


@BOTH
def test_setting_up_a_radio(screen, size):
    one = screen(size)
    page = one.page
    page.evaluate("() => showGuide('names', {}, true)")
    page.get_by_label("Your radio’s name").fill("Oak Street 12")
    page.get_by_label("Your first name (optional)").fill("Ann")
    page.get_by_label(re.compile("Your town")).fill("Vancouver, BC")
    page.locator(".town-part .choice").first.click()
    one.button(re.compile("^Continue"), "#guide-body").click()
    title = page.locator("#guide-title")
    expect(title).to_have_text("A map for your area")
    expect(page.locator("#guide-body")).to_contain_text("There is no map with streets")
    one.button("Skip this").click()
    # The simulated radio has a place already, and people. So the circle comes next.
    expect(title).to_have_text("Who would you check on first?")
    assert page.evaluate("[state.area.name, localStorage['my name']]") == ["Vancouver", "Ann"]
    page.wait_for_function("() => state.radio.name === 'Oak Street 12'")


def test_the_place_of_the_radio(screen):
    one = screen(PHONE)
    page = one.page
    area = {"name": "Vancouver", "lat": 49.25, "lon": -123.12}
    page.evaluate("area => api('PUT', '/area', area).then(reload)", area)
    page.evaluate("() => showGuide('place', {}, true)")
    page.evaluate("() => { const r = state.radio; r.position = null; drawGuide(); }")
    save = one.button("Save and continue")
    expect(save).to_be_disabled()
    box = page.locator(".place-map canvas").first.bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    save.click()
    expect(page.locator("#guide-title")).not_to_have_text("Where is your radio?")
    lat, lon = page.evaluate("state.radio.position")
    assert abs(lat - 49.25) < 0.05 and abs(lon + 123.12) < 0.05


def test_without_people_the_nest_leads_to_somebody_first(screen):
    one = screen(**{"my name": ""})  # asked already, and left empty
    page = one.page
    page.evaluate(
        "() => { state.people.contacts = [];"
        " state.conversations = state.conversations.filter(c => c.channel_kind === 'public');"
        " showGuide('plan'); }"
    )
    expect(page.locator(".next-egg")).to_contain_text("Add your first person or group")
    page.locator(".part", has_text="A practice that worked").click()
    expect(page.locator("#guide-title")).to_have_text("Find your people")


# The two screens


@BOTH
def test_holding_the_pigeon_changes_the_screen(screen, size):
    """Both ways, also right after one got there: an animation that was left over once kept the
    disc from shrinking."""
    one = screen(size)
    page = one.page
    disc = (
        "() => { const bird = [...document.querySelectorAll('.pigeon-button')]"
        ".find(b => b.offsetParent);"
        " const m = new DOMMatrix(getComputedStyle(bird, '::before').transform); return m.a; }"
    )

    def press(seconds):
        box = page.locator(".pigeon-button:visible").first.bounding_box()
        page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        page.mouse.down()
        page.wait_for_timeout(300)
        early = page.evaluate(disc)
        page.wait_for_timeout(600)
        late = page.evaluate(disc)
        if seconds > 1:
            # In between, the page loads again.
            page.wait_for_function(
                "was => typeof LEVEL !== 'undefined' && LEVEL !== was", arg=level
            )
        page.mouse.up()
        return early, late

    level = "simple"
    press(0.9)
    expect(page.locator("#toast")).to_contain_text("Hold the pigeon")
    assert page.evaluate("LEVEL") == "simple"
    early, late = press(2)
    assert early < late
    one.ready()
    assert page.evaluate("LEVEL") == "advanced"
    level = "advanced"
    early, late = press(2)
    assert early > late
    one.ready()
    assert page.evaluate("LEVEL") == "simple"


ROWS = [
    "equipment",
    "me",
    "circle",
    "bulletins",
    "people",
    "groups",
    "channels",
    "rooms",
    "sensors",
]


def open_rows(one):
    rows = "() => [...document.querySelectorAll('#side-list > .fold[open]')].map(f => f.id)"
    return [id.removesuffix("-fold") for id in one.page.evaluate(rows)]


@BOTH
def test_the_rows_of_the_sidebar(screen, size):
    """In this order, one open at a time, and the last one comes back."""
    one = screen(size, "advanced")
    page = one.page
    ids = "() => [...document.querySelectorAll('#side-list > .fold')].map(f => f.id)"
    assert page.evaluate(ids) == [f"{name}-fold" for name in [*ROWS, "left"]]
    assert open_rows(one) == ["equipment"]  # the first time
    for name in ("me", "circle", "bulletins", "people", "channels", "rooms", "sensors"):
        page.locator(f"#{name}-fold > summary h2").click()
        assert open_rows(one) == [name]
        one.fits()
    page.locator("#people-fold > summary h2").click()
    page.reload()
    one.ready()
    page.wait_for_timeout(300)
    assert open_rows(one) == ["people"]
    page.locator("#people-list .conversation").first.click()
    expect(page.locator("#text")).to_be_visible()


@BOTH
def test_the_cards_of_the_sidebar(screen, size):
    """Pressing one opens what it is about, and its gear the settings."""
    one = screen(size, "advanced")
    page = one.page
    title = page.locator("#sheet-title")

    def row(name):
        page.evaluate("name => { goHome(); openRow(name); }", name)
        return page.locator(f"#{name}-fold")

    row("me").locator(".link").click()
    expect(title).to_have_text("Me")
    row("me").locator(".gear").click()
    at(one, "settings")
    assert row("circle").locator(".ring svg").count() == 1
    row("circle").locator(".link").click()
    at(one, "circle")
    row("circle").locator(".gear").click()
    expect(title).to_have_text("Who is in your circle?")
    radio = row("equipment").locator(".radio-card")
    expect(radio).to_have_count(1)
    radio.locator(".link").click()
    at(one, "home")
    expect(page.locator("#active-radio")).to_be_visible()
    row("equipment").locator(".radio-card .gear").click()
    expect(title).to_have_text("Settings of Demo radio")
    # With a repeater, there is a card for each
    login(one)
    repeater = row("equipment").locator(".device-card")
    expect(repeater).to_have_count(1)
    repeater.locator(".link").click()
    place = ".chosen-name"
    expect(page.locator(place)).to_have_text("Hilltop repeater")
    row("equipment").locator(".device-card .gear").click()
    expect(title).to_have_text("Settings of Hilltop repeater")
    # Rooms and sensors are no equipment
    expect(page.locator("#equipment-fold")).not_to_contain_text("Ridge room")
    for name, device in (("rooms", "Ridge room"), ("sensors", "Creek sensor")):
        row(name).locator(".link", has_text=device).click()
        expect(page.locator(place)).to_have_text(device)


@BOTH
def test_a_room_is_a_place_to_talk(screen, size):
    """Once one is logged in, its card opens what is said there."""
    one = screen(size, "advanced")
    page = one.page
    page.evaluate("() => showDevice(state.people.devices.find(d => d.kind === 'room').public_key)")
    page.locator("input[type=password]:visible").fill("hello")
    one.button("Log in").click()
    page.wait_for_function("() => state.conversations.some(c => c.device === 'room')")
    page.evaluate("() => { goHome(); openRow('rooms'); }")
    page.locator("#rooms-list .link").click()
    expect(page.locator("#chat-title")).to_have_text("Ridge room")
    expect(page.locator("#messages")).to_contain_text("Trail is clear")
    expect(page.locator("#channels-list")).not_to_contain_text("Ridge room")


def test_the_header_is_pressed_only_for_a_call_for_help(screen):
    page = screen(WIDE, "advanced").page
    assert page.locator(".status-panel button.words").count() == 0
    page.evaluate(
        "() => { emergency.people.push({ name: 'Ann', help: { text: 'Help', at: 1 } });"
        " drawStatusPanels(); }"
    )
    expect(page.locator("#list .status-panel button.words")).to_contain_text("Ann needs help")


@BOTH
def test_the_name_of_the_radio_leads_to_its_settings(screen, size):
    for level in ("simple", "advanced"):
        one = screen(size, level)
        one.button("Demo radio", "#list .status-panel, #plain .status-panel").first.click()
        expect(one.page.locator("#sheet-title")).to_have_text("Settings of Demo radio")


@BOTH
def test_a_simulated_radio_beside_ones_own(screen, size):
    one = screen(size)
    page = one.page
    there = "() => typeof state !== 'undefined' && state?.radio?.status === 'connected'"
    page.evaluate("() => showRadioSettings()")
    one.button("Add another radio").click()
    one.button(re.compile("^A simulated radio"), "#guide-body").click()
    one.button("Add it", "#guide-body").click()
    expect(page.locator("#sheet-body .warning")).to_contain_text("your own radio is not connected")
    page.evaluate("() => { closeSheet(); openPage('settings'); }")
    cards = page.locator("#settings-body .radio-card")
    expect(cards).to_have_count(2)
    one.fits()
    cards.last.get_by_role("button", name="Activate").click()
    one.button("Activate", "#sheet-body").click()
    page.wait_for_function(f"{there} && state.looking_around")
    page.evaluate("() => openPage('settings')")
    expect(cards.first).to_contain_text("Simulated radio")
    one.fits()
    cards.last.get_by_role("button", name="Activate").click()
    page.wait_for_function(f"{there} && !state.looking_around")
    assert page.evaluate("() => state.radios.map(r => r.simulated)") == [False, True]


def test_news_that_comes_while_the_page_loads_is_not_lost(screen):
    """The answer with everything can be older than the news that overtook it."""
    page = screen(WIDE).page
    page.evaluate(
        """async () => {
          const ask = window.fetch;
          window.fetch = async (...all) => {
            const answer = await ask(...all);
            if (!String(all[0]).endsWith("/state")) return answer;
            const old = await answer.json();
            old.radio.status = "connecting";
            const news = { type: "radio", data: { ...old.radio, status: "connected" } };
            socket.onmessage({ data: JSON.stringify(news) });
            return new Response(JSON.stringify(old));
          };
          await reload();
          window.fetch = ask;
        }"""
    )
    assert page.evaluate("() => state.radio.status") == "connected"


@BOTH
def test_sharing(screen, size):
    """My code is beside Me, and Meshy itself in Help."""
    for level in ("simple", "advanced"):
        one = screen(size, level)
        page = one.page
        page.evaluate("() => chooseMe()")
        one.button("My code", ".sheet-tabs").click()
        expect(page.locator("#sheet-body")).to_contain_text("They scan it in the MeshCore app")
        page.evaluate("() => { closeSheet(); showGuide(); }")
        one.button("Share Meshy", "#guide-body").click()
        expect(page.locator("#sheet-body textarea")).to_have_value(re.compile("github.io/meshy"))


# The equipment


def login(one):
    """To the repeater of the simulated radio, from its page."""
    page = one.page
    page.evaluate("() => openPage('home')")
    page.evaluate(
        "() => showDevice(state.people.manageable.find(r => /Hill/.test(r.name)).public_key)"
    )
    page.locator("input[type=password]:visible").fill("hello")
    one.button("Log in").click()
    expect(page.locator(".repeat-panel:visible b")).to_have_text("Repeating")


@BOTH
def test_a_repeater_that_does_not_repeat_says_so(screen, size):
    one = screen(size, "advanced")
    page = one.page
    login(one)
    page.locator(".repeat-panel input").click()
    panel = page.locator(".repeat-panel")
    expect(panel.locator("b")).to_have_text("Not repeating")
    expect(panel).to_have_css("background-color", ORANGE)
    page.evaluate("() => { goHome(); openRow('equipment'); }")
    pill = page.locator("#repeaters-list .needs-you")
    expect(pill).to_have_text("Not repeating")
    sign = page.locator("#equipment-fold > summary .sign")
    page.evaluate("() => { goHome(); openRow('equipment'); }")
    expect(sign).to_be_hidden()
    page.evaluate("() => openRow('me')")
    expect(sign).to_have_text("Not repeating")


@BOTH
def test_settings_are_one_step_deeper_than_the_page(screen, size):
    one = screen(size, "advanced")
    page = one.page
    title, back = page.locator("#sheet-title"), page.locator("#sheet-back")
    page.evaluate("() => openPage('home')")
    one.button("Edit settings", "#radio-stored").click()
    expect(title).to_have_text("Settings of Demo radio")
    page.locator("#sheet-body .choice", has_text="Name").first.click()
    page.locator("#sheet-body input").fill("Oak")
    one.button("Change the name").click()
    expect(title).to_have_text("Settings of Oak")
    back.click()
    expect(page.locator("#sheet")).to_be_hidden()
    expect(page.locator("#radio-stored dd").first).to_have_text("Oak")
    login(one)
    its_page = "#chosen-device"
    one.button("Edit settings", its_page).click()
    expect(title).to_have_text("Settings of Hilltop repeater")
    page.locator("#sheet-body .choice", has_text="Transmit power").click()
    page.locator("#sheet-body input[type=number]").fill("14")
    one.button("Change the power").click()
    expect(title).to_have_text("Settings of Hilltop repeater")
    expect(page.locator("#sheet-body .settings-of")).to_contain_text("14 dBm")
    back.click()
    expect(page.locator(f"{its_page} .settings-to-read")).to_contain_text("14 dBm")


def test_the_last_choice_of_the_equipment_comes_back(screen):
    one = screen(WIDE, "advanced")
    page = one.page
    page.evaluate("() => openPage('home')")
    expect(page.locator("#active-radio")).to_be_visible()
    page.evaluate("() => openRow('rooms')")
    page.locator(".device-card", has_text="Ridge room").click()
    expect(page.locator(".chosen-name")).to_have_text("Ridge room")
    page.reload()
    one.ready()
    expect(page.locator(".chosen-name")).to_have_text("Ridge room")
    expect(page.locator("#active-radio")).to_be_hidden()


# What is between people


@BOTH
def test_checking_somebodys_radio(screen, size):
    one = screen(size)
    page = one.page
    about = "name => showPerson(state.people.contacts.find(p => p.name.startsWith(name)))"
    page.evaluate(about, "Alice")
    one.button("Check their radio").click()
    expect(
        page.locator(".radio-answer").get_by_role("img", name=re.compile("Battery"))
    ).to_be_visible()
    page.evaluate("() => $('sheet').close()")
    page.evaluate(about, "Carol")
    one.button("Check their radio").click()
    expect(page.locator(".radio-check")).to_contain_text("That says nothing about them.")
    one.button("Ask them to allow it").click()
    expect(page.locator("#text")).to_have_value(re.compile("May I check your radio"))


@BOTH
def test_checking_the_radios_of_the_circle(screen, size):
    """In the simulation: one of its people never lets us."""
    one = screen(size)
    page = one.page
    page.evaluate("() => void api('PUT', '/look-around', { marked: true })")
    page.wait_for_function("() => typeof myNodes !== 'undefined' && myNodes.length === 3")
    page.evaluate("() => showCircle()")
    everybody = page.locator(".recipients")
    expect(everybody.locator("summary")).to_contain_text("12 people")
    # Basic says how it is, and the switch is in the settings
    note = page.locator("#main-circle .let-check")
    expect(note).to_contain_text("can’t check")
    expect(note.locator("input")).to_have_count(0)
    one.button("Allow it", "#main-circle").click()
    expect(note).to_contain_text("People in your circle can check your radio status.")
    one.button("Check all radios", ".recipients").click()
    expect(everybody).to_contain_text("Asking their radio…")
    expect(everybody).to_contain_text("Waiting…")
    expect(everybody.locator(".checked")).to_contain_text(
        "11 of 12 radios answered", timeout=60_000
    )
    walter = everybody.get_by_role("button", name=re.compile("^Walter"))
    expect(walter).to_contain_text("No answer")
    expect(walter).to_contain_text("Never answered yet")
    one.fits()
    # It can be stopped
    one.button("Check all radios", ".recipients").click()
    one.button("Stop", ".recipients").click()
    expect(one.button("Check all radios", ".recipients")).to_be_visible()
    one.button("Choose my circle", ".recipients").click()
    expect(page.locator("#sheet-title")).to_have_text("Who is in your circle?")
    page.evaluate("() => closeSheet()")
    one.button("Turn this off in Settings").click()
    expect(page.get_by_label(re.compile("Allow my circle to check"))).to_be_checked()
    page.get_by_label(re.compile("Allow my circle to check")).uncheck()
    page.wait_for_function("() => !state.radio.circle_checks")


@BOTH
def test_a_bulletin_with_a_place(screen, size):
    one = screen(size, "advanced")
    page = one.page
    page.evaluate("() => addBulletin({})")
    page.get_by_label("What is it?").fill("Road closed")
    page.locator(".where-fold summary").click()
    canvas = page.locator(".where-fold canvas").first
    canvas.scroll_into_view_if_needed()
    page.wait_for_timeout(300)
    box = canvas.bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    expect(page.locator(".small-pin.named")).to_be_visible()
    one.button("Send", "#sheet-body").click()
    expect(page.locator("#toast")).to_have_text(re.compile("on its way"))
    page.wait_for_function(
        "() => services.some(s => s.values.title === 'Road closed' && s.position)"
    )


def test_what_failed_looks_different_and_is_read_aloud(screen):
    for level in ("simple", "advanced"):
        one = screen(PHONE, level)
        one.page.evaluate("() => toastFailed(new Error('The radio was silent.'))")
        toast = one.page.locator("#toast")
        expect(toast).to_have_class(re.compile("failed"))
        aloud = "box => [...box.children].filter(c => c.getAttribute('aria-hidden') !== 'true')"
        assert toast.evaluate(f"{aloud}.map(c => c.textContent)") == ["The radio was silent."]


def test_news_about_people_asks_for_nothing_again(screen):
    """The news has all that it takes. Before, every page asked for everything, each time."""
    one = screen(WIDE, "advanced")
    page = one.page
    page.wait_for_timeout(1500)  # what comes with the start
    asked = []
    page.on("request", lambda request: asked.append(request.url.split("/api/")[-1]))
    page.evaluate(
        "() => { const p = state.people.contacts.find(p => p.name === 'Alice');"
        " return api('POST', `/contacts/${p.public_key}/check`); }"
    )
    page.wait_for_function(
        "() => state.people.contacts.find(p => p.name === 'Alice').check.battery !== null"
    )
    page.wait_for_timeout(500)
    assert "state" not in asked
    # Another name is news for the chats, too.
    page.evaluate(
        "() => { const p = state.people.contacts.find(p => p.name === 'Alice');"
        " return api('PUT', `/contacts/${p.public_key}/nickname`, { name: 'Ally' }); }"
    )
    expect(page.locator("#people-list")).to_contain_text("Ally")
    page.wait_for_function("() => state.conversations.some(c => c.title === 'Ally')")
    assert "state" not in asked


@BOTH
def test_a_radio_that_is_set_for_another_part_of_the_world_says_so(screen, size):
    """The owner's second radio heard nobody, and only the small print told why."""
    for level in ("simple", "advanced"):
        one = screen(size, level)
        page = one.page
        region = "name => api('PUT', `/radios/${activeRadio().id}/region`, { name })"
        page.evaluate(region, "EU/UK (Narrow)")
        area = {"name": "Vancouver", "lat": 49.25, "lon": -123.12}
        page.evaluate("area => api('PUT', '/area', area)", area)
        news = one.button(re.compile("region doesn’t fit Vancouver"))
        news.click()
        sheet = page.locator("#sheet-body")
        expect(sheet.get_by_label("Region")).to_have_value("Canada")
        one.fits()
        one.button("Use this region", "#sheet-body").click()
        expect(page.locator(".line", has_text="region doesn’t fit")).to_have_count(0)
        # In the setup, it is asked again, with what is usual there
        page.evaluate(region, "EU/UK (Narrow)")
        page.evaluate("() => showGuide('names', {}, true)")
        one.button("Continue with Canada", "#guide-body").wait_for()
        expect(page.locator(".region-part .warning")).to_contain_text("hear nobody here")
        # Somebody who knows better is asked once
        page.evaluate("() => { goHome(); fixRegion(); }")
        one.button("It is right as it is", "#sheet-body").click()
        expect(page.locator(".line", has_text="region doesn’t fit")).to_have_count(0)
        page.evaluate(region, "Canada")
        page.evaluate("() => api('POST', '/radio/region/keep')")


@BOTH
def test_a_whole_chat_as_it_was_sent(screen, size):
    one = screen(size)
    page = one.page
    page.evaluate("() => startDirect(state.people.contacts.find(p => p.name === 'Bob'))")
    for words in ("[OK] All at home", "(Ann) Back by six"):
        page.locator("#text").fill(words)
        one.button("Send", "#chat").click()
        expect(page.locator("#messages .out")).to_have_count(1 if "OK" in words else 2)
    messages = page.locator("#messages")
    expect(messages).not_to_contain_text("[OK]")
    page.locator("#as-text").click()
    expect(messages).to_contain_text("[OK] All at home")
    expect(messages).to_contain_text("(Ann) Back by six")
    page.reload()  # it stays so, in this chat
    one.ready()
    expect(messages).to_contain_text("[OK] All at home")
    page.locator("#as-text").click()
    expect(messages).not_to_contain_text("[OK]")


@BOTH
def test_choosing_whom_to_add(screen, size):
    """The owner's second radio added every stranger it heard."""
    one = screen(size)
    page = one.page
    adding = "manual => api('PUT', `/radios/${activeRadio().id}/adding`, { manual })"
    news = page.locator(".line", has_text="adds everyone it hears")
    expect(news).to_have_count(0)
    page.evaluate(adding, False)
    news.click()
    one.button("I choose whom to add", "#sheet-body").click()
    expect(news).to_have_count(0)
    page.wait_for_function("() => choosesPeople(state.radio)")
    # When setting up, it is ticked already
    page.evaluate(adding, False)
    page.wait_for_function("() => !choosesPeople(state.radio)")
    page.evaluate("() => showGuide('names', {}, true)")
    expect(page.get_by_label(re.compile("I choose whom to add"))).to_be_checked()
    one.button("Continue", "#guide-body").click()
    page.wait_for_function("() => choosesPeople(state.radio)")
    # Whoever likes it so is not asked again
    page.evaluate(adding, False)
    page.evaluate("() => { closeGuide(); changeRadio(activeRadio(), 'adding'); }")
    sheet = page.locator("#sheet-body")
    expect(sheet.get_by_label("Repeaters")).to_be_checked()
    sheet.get_by_label("Repeaters").uncheck()
    one.fits()
    one.button("Save to the radio", "#sheet-body").click()
    page.wait_for_function("() => state.radio.adding_kept")
    words = page.evaluate("() => addingWords(state.radio)")
    assert words == "It adds people, rooms, and sensors by itself"
    expect(news).to_have_count(0)


@BOTH
def test_an_empty_row_is_like_the_others(screen, size):
    one = screen(size, "advanced")
    page = one.page
    groups, people = page.locator("#groups-fold"), page.locator("#people-fold")
    expect(groups.locator("> summary")).to_contain_text("none yet")
    expect(people.locator("> summary")).to_contain_text("3")
    look = (
        "row => { const s = row.querySelector('summary');"
        " const h = getComputedStyle(s.firstElementChild);"
        " const mark = getComputedStyle(s, '::before');"
        " return [getComputedStyle(s).backgroundColor, s.offsetHeight, h.fontSize, h.color,"
        " h.fontWeight, mark.visibility]; }"
    )
    assert groups.evaluate(look) == people.evaluate(look)
    groups.locator("> summary h2").click()
    assert open_rows(one) == ["groups"]
    page.reload()
    one.ready()
    assert open_rows(one) == ["groups"]
    groups.locator(".nothing button").click()
    expect(page.locator("#sheet-title")).to_have_text("Groups")


def test_choosing_two_people_at_once_loses_nobody(screen):
    one = screen()
    page = one.page

    def slowly(route):
        time.sleep(0.3)
        route.continue_()

    page.route("**/api/emergency", slowly)
    page.evaluate("() => showGuide('checkins')")
    page.evaluate(
        "() => { for (const box of [...document.querySelectorAll('.pick-rows input')].slice(0, 2))"
        " box.click(); }"
    )
    page.wait_for_function("() => myCircle().length === 2")


@BOTH
def test_who_writes_from_a_radio(screen, size):
    """In the simulation, three people share one radio."""
    one = screen(size)
    page = one.page
    page.evaluate("() => void api('PUT', '/look-around', { marked: true })")
    shared = "state.people.contacts.find(p => p.name === 'Oak Street 14')"
    page.wait_for_function(
        f"() => typeof state !== 'undefined' && state && {shared}?.writers"
        ".reduce((sum, one) => sum + one.messages, 0) === 5"  # one is in a group
    )
    page.evaluate(f"() => startDirect({shared})")
    expect(page.locator("#chat-about")).to_contain_text("Yusuf")
    expect(page.locator("#messages .by-writer")).to_have_count(4)
    one.fits()
    page.evaluate(f"() => showPerson({shared})")
    writers = page.locator("#sheet-body .writers li")
    expect(writers).to_have_count(3)
    expect(writers.filter(has_text="Lina")).to_contain_text("2 messages")


@BOTH
def test_adding_and_removing_several_people(screen, size):
    one = screen(size)
    page = one.page
    page.wait_for_function("() => canAdd().length > 1")
    before = page.evaluate("() => [state.people.contacts.length, canAdd().length]")
    page.evaluate("() => showManage('people')")
    one.button("Add several", "#sheet-body").click()
    one.button(re.compile("^Tick all"), "#sheet-body").click()
    one.fits()
    one.button(re.compile(r"^Add \d"), "#sheet-body").click()
    expect(page.locator("#sheet-title")).to_have_text("People")
    page.wait_for_function("n => state.people.contacts.length === n", arg=sum(before))
    one.button("Remove several", "#sheet-body").click()
    # Whoever there is a chat with is not on the list, so no one is removed by mistake.
    people = page.locator("#sheet-body .pick-rows label")
    assert "Alice" not in "".join(people.all_inner_texts())
    people.nth(0).click()
    people.nth(1).click()
    hold = one.button(re.compile("^Press and hold to remove 2 contacts"), "#sheet-body")
    hold.scroll_into_view_if_needed()
    box = hold.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    page.wait_for_function("n => state.people.contacts.length === n", arg=sum(before) - 2)
    page.mouse.up()


# Moving between pages (nav.js)

SHOWN = """() => {
    const seen = id => document.getElementById(id).offsetParent !== null;
    const sheet = document.getElementById('sheet');
    if (sheet.open) return document.getElementById('sheet-title').textContent;
    const pages = ['guide', 'settings', 'home', 'bulletin'];
    const open = pages.find(seen) ?? (seen('open-chat') ? 'chat' : '');
    return open || (location.hash === '#circle' ? 'circle' : 'list');
}"""


def at(one, place):
    """Which page one sees. Going back takes the browser a moment."""
    expect.set_options(timeout=5_000)
    one.page.wait_for_function(f"place => ({SHOWN})() === place", arg=place)
    one.fits()


WAYS = {
    # where one goes, and the button there that leads back to the list
    "settings": ("openPage('settings')", "#close-settings"),
    "guide": ("showGuide('silence')", "#close-guide"),
    "home": ("openPage('home')", "#leave-home"),
    "circle": ("openPage('circle')", "#leave-circle"),
    "chat": ("startDirect(state.people.contacts.find(p => p.name === 'Bob'))", "#back"),
}


@pytest.mark.parametrize("name", WAYS)
def test_every_page_leads_back_to_the_list(screen, name):
    """By its button and by the phone's gesture, and then one is really there: the next time back
    leaves Meshy, and does not open the page again."""
    one = screen(PHONE, "advanced")
    page = one.page
    open_, button = WAYS[name]
    before = page.evaluate("history.length")
    for leave in (lambda: page.locator(button).click(), page.go_back):
        page.evaluate(f"() => {{ {open_} }}")
        at(one, name)
        leave()
        at(one, "list")
        assert page.evaluate("location.hash") == ""
        assert page.evaluate("history.length") <= before + 1  # it does not grow each time
        assert not page.evaluate("history.state?.deep")


def test_a_page_on_top_goes_back_to_what_was_below(screen):
    one = screen(PHONE, "advanced")
    page = one.page
    page.evaluate("() => openPage('settings')")
    page.evaluate("() => showManage('people')")
    page.evaluate("() => showPerson(state.people.contacts[0])")
    at(one, "About this person")
    page.go_back()
    at(one, "People")
    page.go_back()
    at(one, "settings")
    page.evaluate("() => showManage('people')")
    page.locator("#close-sheet").click()
    at(one, "settings")
    page.locator("#close-settings").click()
    at(one, "list")


def test_the_steps_of_the_guide_go_back_one_by_one(screen):
    one = screen(PHONE)
    page = one.page
    page.evaluate("() => showGuide('silence')")
    title = page.locator("#guide-title")
    page.evaluate("() => guideTo('card')")
    page.evaluate("() => guideTo('unheard')")
    expect(title).to_have_text("When you hear nobody")
    page.go_back()
    expect(title).not_to_have_text("When you hear nobody")
    page.go_back()
    expect(title).to_have_text("When nobody answers")
    page.locator("#close-guide").click()
    at(one, "list")
    # And from another page, back to that one
    page.evaluate("() => showGuide('silence', { from: () => openPage('settings') })")
    page.locator("#guide-back").click()
    at(one, "settings")


def test_from_page_to_page_and_back_to_the_list(screen):
    """One page takes the place of the other, so that going back is never a long way."""
    one = screen(PHONE, "advanced")
    page = one.page
    for name in ("settings", "circle", "home", "chat"):
        page.evaluate(f"() => {{ {WAYS[name][0]} }}")
        at(one, name)
    page.go_back()
    at(one, "list")


@BOTH
def test_only_one_page_is_open(screen, size):
    one = screen(size, "advanced")
    page = one.page
    pages = ["guide", "settings", "home", "bulletin", "plain-home", "open-chat"]
    for name in [*WAYS, *reversed(WAYS)]:
        page.evaluate(f"() => {{ {WAYS[name][0]} }}")
        at(one, name)
        assert len(one.shown(*pages)) == 1, name


def test_a_page_opened_by_its_address(screen):
    one = screen(PHONE, "advanced")
    page = one.page
    for address, name in (("#settings", "settings"), ("#home", "home"), ("#map", "home")):
        page.evaluate("address => { location.hash = address; }", address)
        at(one, name)
        page.reload()
        one.ready()
        at(one, name)
    page.evaluate("() => { location.hash = '#nobody-has-this'; }")
    at(one, "list")


def test_sheets_leave_nothing_behind(screen):
    """One that closes for something else cannot go back in the history at once. What it
    leaves is used again."""
    one = screen(PHONE, "advanced")
    page = one.page
    before = page.evaluate("history.length")
    for _ in range(3):
        page.evaluate("() => { showManage('people'); closeSheet(); }")
    page.evaluate("() => { showManage('people'); openPage('settings'); }")
    at(one, "settings")
    assert page.evaluate("history.length") <= before + 1
    page.evaluate(
        "() => { showManage('people'); closeSheet(); openPage('circle'); showManage('people'); }"
    )
    page.go_back()
    at(one, "circle")
    page.locator("#leave-circle").click()
    at(one, "list")
    # And what is covered can be reached again
    assert page.evaluate("() => [...document.getElementById('app').children].every(p => !p.inert)")


def test_escape_closes_what_is_on_top(screen):
    one = screen(WIDE, "advanced")
    page = one.page
    page.evaluate("() => { openPage('settings'); showManage('people'); }")
    page.keyboard.press("Escape")
    at(one, "settings")
    page.evaluate("() => showPanel('map')")  # which the settings have no room for
    assert page.evaluate("() => [where.page, mapOpen()]") == ["", True]


# What one's circle wrote


@BOTH
def test_reading_and_answering_on_the_page_of_the_circle(screen, size):
    """In the simulation, whose circle has written a lot."""
    one = screen(size)
    page = one.page
    page.evaluate("() => void api('PUT', '/look-around', { marked: true })")
    page.wait_for_function("() => typeof wrote !== 'undefined' && wrote.length > 5")
    page.evaluate("() => showCircle()")
    cards = page.locator(".wrote-here .wrote")
    expect(cards).to_have_count(1 if size == PHONE else 2)
    one.fits()
    # The first time it says what will go out
    answered = "() => wrote.filter(m => m.i_got).length"
    cards.first.get_by_role("button", name="Got it").click()
    expect(cards.first.locator(".got-preview")).to_contain_text("GOT IT - ")
    assert page.evaluate(answered) == 0
    one.fits()
    one.button("Send “Got it”", ".wrote-here").click()
    page.wait_for_function(f"n => ({answered})() === n", arg=1)
    # And from then on it goes at once. The middle of the circle has all of them.
    middle = page.locator(".circle .middle")
    expect(middle).to_contain_text("Read")
    middle.click()
    expect(page.locator("#sheet-title")).to_have_text("From your circle")
    got = page.locator(".wrote-all .wrote").get_by_role("button", name="Got it")
    got.first.click()
    page.wait_for_function(f"n => ({answered})() === n", arg=2)
    one.fits()
    # Writing to all is one step further
    one.button("Write to everyone", "#sheet-body").click()
    expect(page.locator("#tell-text")).to_be_focused()


def test_the_tips_come_back(screen):
    one = screen(PHONE, "advanced")
    page = one.page
    page.evaluate("() => openPage('settings')")
    one.button(re.compile("^Show the tips again"), "#settings").click()
    assert not page.evaluate("() => TIPS.some(knows)")
    page.evaluate("() => goHome()")
    expect(page.locator("#level-note")).to_be_visible()


def test_got_it_in_a_chat_explains_itself_once(screen):
    one = screen(WIDE)
    page = one.page
    page.evaluate("() => startDirect(state.people.contacts.find(p => p.name === 'Alice'))")
    got = page.locator("#messages").get_by_role("button", name="Got it")
    got.click()
    expect(page.locator("#picked .once-only input")).to_be_checked()
    page.locator("#send-picked").click()
    expect(page.locator("#messages")).to_contain_text("Got by you")
    assert page.evaluate("() => knows('got it')")


@BOTH
def test_the_radio_is_first_in_the_settings(screen, size):
    for level in ("simple", "advanced"):
        one = screen(size, level)
        page = one.page
        page.evaluate("() => openPage('settings')")
        first = page.locator("#settings-body section").first
        expect(first).to_contain_text("Demo radio")
        # One is enough for most homes, so Basic only has it at the end of its settings
        expect(first.get_by_role("button", name="Add a radio")).to_have_count(
            int(level == "advanced")
        )
        expect(first.get_by_role("button", name=re.compile("photo"))).to_have_count(0)
        one.fits()
        first.get_by_role("button", name=re.compile("^Set up")).click()
        expect(page.locator(".radio-facts")).to_contain_text("Battery")
        expect(page.locator(".radio-facts .avatar")).to_be_visible()
        another = page.get_by_role("button", name="Add another radio")
        expect(another).to_have_count(int(level == "simple"))
        one.fits()
        one.button(re.compile("^New contacts"), "#sheet-body").click()
        expect(page.locator("#sheet-body")).to_contain_text("you choose whom to add")
        page.go_back()
        expect(page.locator("#sheet-title")).to_have_text("Settings of Demo radio")
        page.go_back()
        expect(page.locator("#settings-body")).to_be_visible()


@BOTH
def test_a_radio_and_a_repeater_open_in_the_same_way(screen, size):
    """On a phone, a repeater had a cross where a radio had an arrow."""
    one = screen(size, "advanced")
    page = one.page
    buttons = ["leave-home", "sheet-back", "close-sheet"]
    login(one)
    ways = []
    for card in ("#radio-list", "#repeaters-list"):
        page.evaluate("() => { goHome(); openRow('equipment'); }")
        page.locator(f"{card} .link").click()
        at(one, "home")
        way = [one.shown(*buttons)]
        one.button("Edit settings", "#home-page").click()
        expect(page.locator("#sheet")).to_be_visible()
        way.append(one.shown(*buttons[1:]))  # the page is still below it
        page.locator("#sheet-back").click()
        at(one, "home")
        if size == PHONE:
            page.locator("#leave-home").click()
            at(one, "list")
        ways.append(way)
    assert ways[0] == ways[1] == [["leave-home"] if size == PHONE else [], ["sheet-back"]]
