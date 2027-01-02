"""HTTP routes, live updates and the access code. The rules are in service.py."""

import asyncio
import contextlib
import hashlib
import hmac
import logging
import mimetypes
import re
import secrets
import socket
import sys
import time
from dataclasses import asdict
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlsplit

import anyio
from fastapi import (
    APIRouter,
    Depends,
    FastAPI,
    Request,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import BaseModel, Field

from . import alerts, backup, bulletins, health, radio, regions, signs
from .alerts import pc_speaker
from .awake import pc_power
from .config import Config
from .db import SESSION_SECONDS, Database
from .devices import ADMIN, REPEATER
from .emergency import Emergency
from .fake_radio import DemoRadio
from .fake_town import TownRadio
from .groups import Groups
from .maps import Maps
from .photos import MOST_BYTES as PHOTO_BYTES
from .radio_setup import RadioSetup, open_windows_settings, usb_ports
from .radios import COLOURS, PRETEND, Radios
from .service import ChatService, Refused
from .updates import Updates, flasher_answers
from .version import version

log = logging.getLogger("meshy")

STATIC = Path(__file__).parent / "static"
# Windows can be set up to give these another type, and then browsers refuse them.
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
# A browser opens these for a month by itself.
KEPT = ("index.html", "story.html", "slides.html", "meshy.html")
LOGIN_TRIES = 5
LOGIN_WAIT = 60


class Pages:
    """The page's files as they were when Meshy started. An update changes the files on disk
    under a running copy, and a new page does not fit an old server."""

    def __init__(self, folder: Path):
        self.files = {
            file.relative_to(folder).as_posix(): file.read_bytes()
            for file in sorted(folder.rglob("*"))
            if file.is_file()
        }
        self.tags = {name: hashlib.sha256(data).hexdigest() for name, data in self.files.items()}
        # Too large to keep in memory for the few times that somebody plays it
        self.films = {name: folder / name for name in self.files if name.endswith(".mp4")}
        for name in self.films:
            del self.files[name]
        # Changes when any file does, so that an open page knows to load again.
        self.version = hashlib.sha256("".join(self.tags.values()).encode()).hexdigest()[:12]
        # The address of a file changes with the version, so a browser can keep it for good.
        for name in self.files:
            if name.endswith((".html", ".css")) and not name.startswith("vendor/"):
                text = self.files[name].decode()
                text = re.sub(r'"(/static/[\w./-]+)"', rf'"\1?v={self.version}"', text)
                text = text.replace("<html ", f'<html data-page="{self.version}" ', 1)
                self.files[name] = text.encode()
                self.tags[name] = hashlib.sha256(self.files[name]).hexdigest()

    def answer(self, name: str, request: Request) -> Response:
        if name in self.films:  # iPhones ask for parts
            return FileResponse(self.films[name], media_type="video/mp4")
        if name not in self.files:
            return Response(status_code=404)
        # These open without the PC, too (offline.js). A newer version is noticed by theme.js.
        keep = "no-cache"
        if name in KEPT:
            keep = "private, max-age=2592000"
        elif asked := request.query_params.get("v"):
            right = asked == self.version
            keep = "private, max-age=31536000, immutable" if right else "no-store"
        headers = {"ETag": f'"{self.tags[name]}"', "Cache-Control": keep}
        if request.headers.get("if-none-match") == headers["ETag"]:
            return Response(status_code=304, headers=headers)
        kind = mimetypes.guess_type(name)[0] or "application/octet-stream"
        return Response(self.files[name], media_type=kind, headers=headers)


class Hub:
    """Passes live updates to every open page."""

    def __init__(self):
        self.pages: set[asyncio.Queue] = set()

    def publish(self, kind: str, body: dict) -> None:
        for queue in list(self.pages):
            try:
                queue.put_nowait({"type": kind, "data": body})
            except asyncio.QueueFull:
                # This page stopped listening. It reloads everything when it reconnects.
                self.pages.discard(queue)
                while not queue.empty():
                    queue.get_nowait()
                queue.put_nowait(None)

    @contextlib.contextmanager
    def listen(self):
        queue: asyncio.Queue = asyncio.Queue(maxsize=500)
        self.pages.add(queue)
        try:
            yield queue
        finally:
            self.pages.discard(queue)


class Login(BaseModel):
    code: str = Field(max_length=100)


class NewMessage(BaseModel):
    client_id: str = Field(min_length=8, max_length=64)
    text: str = Field(max_length=2000)


class Read(BaseModel):
    message_id: int = Field(ge=0, lt=2**62)


class NewContact(BaseModel):
    """Either someone the radio has heard, or a link they shared."""

    public_key: str | None = Field(default=None, max_length=64)
    link: str | None = Field(default=None, max_length=2000)


class Several(BaseModel):
    public_keys: list[str] = Field(min_length=1, max_length=400)


class DeviceLogin(BaseModel):
    """Without a password, the one that worked last time is used."""

    password: str | None = Field(default=None, max_length=100)


class Nickname(BaseModel):
    name: str = Field(max_length=200)


class BackupFile(BaseModel):
    text: str = Field(max_length=backup.MOST_BYTES)


class RestoreFrom(BackupFile):
    whole: bool  # who the radio is as well, and not only its groups and people


class RadioColour(BaseModel):
    colour: Literal["", *COLOURS]


class NewChannel(BaseModel):
    kind: Literal["hashtag", "private"]
    name: str = Field(max_length=200)
    key: str | None = Field(default=None, max_length=200)


class Invite(BaseModel):
    public_key: str = Field(max_length=64)
    how: Literal["message", "qr"]
    client_id: str | None = Field(default=None, min_length=8, max_length=64)


class Place(BaseModel):
    hood: str = Field(max_length=100)
    city: str = Field(max_length=100)


class Area(BaseModel):
    """About where the home is: a town, for the maps. Not the place of the radio."""

    name: str = Field(max_length=100)
    lat: float = Field(ge=-85, le=85)
    lon: float = Field(ge=-180, le=180)


class Signs(BaseModel):
    """Which labels and pins the forms of this home offer."""

    set: Literal[(*signs.SETS, "own")]
    labels: list[Literal[tuple(signs.LABELS)]] = Field(max_length=40)
    pins: list[Literal[signs.PINS]] = Field(max_length=40)


class Marked(BaseModel):
    marked: bool


class Adding(BaseModel):
    """Whom a radio adds as contacts by itself. The bits of `adds` are in radio.py."""

    manual: bool
    adds: int | None = Field(default=None, ge=0, le=31)
    hops: int | None = Field(default=None, ge=0, le=64)


# What somebody says about the nest. "unsaved" takes back a backup that Meshy knows of.
PlanPart = Literal["phones", "paper", "backup", "unsaved", "rest", "hello"]


class Cleared(BaseModel):
    ids: list[int] = Field(max_length=1000)
    cleared: bool


class Minutes(BaseModel):
    minutes: int = Field(ge=1, le=5)


class NameMatch(BaseModel):
    """An empty key removes the match."""

    name: str = Field(max_length=200)
    public_key: str = Field(max_length=64)


class CheckIn(BaseModel):
    kind: Literal[(*signs.LABELS, "test")]
    name: str = Field(max_length=100)
    note: str = Field(max_length=500)
    client_id: str = Field(min_length=8, max_length=64)
    to: str | None = Field(default=None, max_length=100)  # or else the whole circle


class EmergencySettings(BaseModel):
    """Who is in one's circle, and after how many days to ask for another practice."""

    circle: list[Annotated[str, Field(max_length=100)]] | None = Field(default=None, max_length=50)
    decline: str | None = Field(default=None, max_length=100)  # who counts on us, and is not in it
    days: int | None = Field(default=None, ge=1, le=366)


class ReportValues(BaseModel):
    """`state` is for everything but the weather."""

    state: str | None = Field(default=None, max_length=20)
    title: str | None = Field(default=None, max_length=30)  # what a notice says
    symbol: Literal[bulletins.SYMBOLS] | None = None
    colour: Literal[bulletins.COLOURS] | None = None
    was: str | None = Field(default=None, max_length=30)  # its title before
    temperature: float | None = Field(default=None, ge=-60, le=60)
    sky: Literal[bulletins.SKIES] | None = None
    wind: int | None = Field(default=None, ge=0, le=400)
    wind_from: Literal[bulletins.WINDS] | None = None
    gusts: int | None = Field(default=None, ge=0, le=400)
    humidity: int | None = Field(default=None, ge=0, le=100)
    within: float | None = Field(default=None, ge=0.05, le=100)  # km that it reaches
    note: str = Field(default="", max_length=140)


class Report(BaseModel):
    kind: Literal[tuple(kind.lower() for kind in bulletins.KINDS if kind != "TELEMETRY")]
    place: str = Field(max_length=30)
    values: ReportValues
    valid: int | None = Field(default=None, ge=1, le=240)  # hours, or None if not known
    every: int | None = Field(default=None, ge=1, le=240)
    position: tuple[float, float] | None = None
    # Without these it only shows the text it would send.
    conversation_id: str | None = Field(default=None, max_length=80)
    client_id: str | None = Field(default=None, min_length=8, max_length=64)


class AutomaticReport(BaseModel):
    public_key: str = Field(max_length=64)
    conversation_id: str = Field(max_length=80)
    place: str = Field(max_length=30)
    every: int = Field(ge=1, le=48)  # hours: never more often than that
    position: tuple[float, float] | None = None


class RadioChoice(BaseModel):
    transport: Literal["ble", "serial"]
    where: str = Field(min_length=1, max_length=100)  # a Bluetooth address, or a port


class Pairing(BaseModel):
    address: str = Field(pattern=r"^([0-9A-F]{2}:){5}[0-9A-F]{2}$")
    pin: str = Field(max_length=20)


class GotIt(BaseModel):
    message_ids: list[int] = Field(min_length=1, max_length=50)
    client_id: str | None = Field(default=None, min_length=8, max_length=64)


class OwnPosition(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    share: bool


class Power(BaseModel):
    power: int = Field(ge=1, le=30)


class TelemetryChoice(BaseModel):
    """What the person wants to share about a message that they received."""

    hops: bool = True
    signal: bool = True
    route: bool = True
    km: float | None = Field(default=None, ge=0, le=20000)
    place: str = Field(default="", max_length=30)
    position: tuple[float, float] | None = None
    note: str = Field(default="", max_length=80)
    client_id: str | None = Field(default=None, min_length=8, max_length=64)


class RepeaterJob(BaseModel):
    job: str = Field(max_length=20)
    value: str = Field(default="", max_length=60)


class EndReport(BaseModel):
    client_id: str = Field(min_length=8, max_length=64)


class GotReport(BaseModel):
    """Without a client_id, nothing is sent: it asks what would be."""

    client_id: str | None = Field(default=None, min_length=8, max_length=64)


def database_path(config: Config) -> Path:
    """The simulated radio has its own file, so it never mixes with real history."""
    path = Path(config.data.path)
    fake = config.radio.transport == "fake"
    return path.with_name(f"{path.stem}-fake{path.suffix}") if fake else path


def maps_path(config: Config) -> Path:
    """Where the maps with streets are (maps.py): beside the database."""
    return Path(config.data.path).parent / "maps"


def make_radio_factory(setup: RadioSetup, id: int = 1, demos: dict | None = None):
    if setup.fake:
        demos = {} if demos is None else demos
        name = {PRETEND: "Simulated radio", 1: "Demo radio"}.get(id, f"Demo radio {id}")
        if id == PRETEND:  # new each time, with what its database remembers of it
            demos.pop(id, None)
        if id not in demos:
            demos[id] = TownRadio(name, setup.db) if id == PRETEND else DemoRadio(name)

        def pretend() -> radio.Radio:
            if setup.current() is None:
                raise radio.RadioLost("The simulated radio was removed.")
            return demos[id]

        return pretend

    def make() -> radio.Radio:
        chosen = setup.current()
        if chosen is None:
            raise radio.RadioLost("No radio has been chosen yet.")
        return radio.MeshCoreRadio(chosen)

    return make


def access_code(config: Config, db: Database) -> str:
    code = config.web.access_code or db.get("access_code")
    if not code:
        code = f"{secrets.randbelow(10**6):06}"
        db.set("access_code", code)
    return code


def phone_addresses(host: str, port: int) -> list[str]:
    """Where other devices on the network find Meshy, the likeliest first. Empty if the
    config keeps it to this PC."""
    if host != "0.0.0.0":
        return []
    names = []
    with contextlib.suppress(OSError), socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as trial:
        trial.connect(("192.0.2.1", 9))  # sends nothing, but shows which network is in use
        names.append(trial.getsockname()[0])
    with contextlib.suppress(OSError):
        found = socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)
        names += sorted({str(entry[4][0]) for entry in found})
    usable = [n for n in dict.fromkeys(names) if not n.startswith(("127.", "169.254.", "0."))]
    # This name stays the same when the router hands out another address. Most phones
    # understand it, but not all.
    return [f"http://{name}:{port}" for name in [*usable, f"{socket.gethostname().lower()}.local"]]


def print_welcome(code: str, host: str, port: int) -> None:
    print("\nOpen Meshy in a browser:")
    for address in [f"http://localhost:{port}", *phone_addresses(host, port)]:
        print(f"  {address}")
    print(f"Access code: {code}\n", flush=True)


def _on_this_pc(request: Request) -> bool:
    """Whether the page is open on the PC that Meshy runs on, and not on a phone."""
    return request.client is not None and request.client.host in ("127.0.0.1", "::1")


def same_origin(headers) -> bool:
    """Browsers name the page that sends a request. It must be one of ours."""
    origin = headers.get("origin")
    return origin is None or urlsplit(origin).netloc == headers.get("host")


def failure(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message}}, status)


def create_app(config: Config, make_radio=None, welcome: tuple[str, int] | None = None) -> FastAPI:
    """`make_radio` replaces the configured radio in tests. Neither they nor a simulated radio
    ever sound the alarm on this PC, or keep it awake."""

    @contextlib.asynccontextmanager
    async def lifespan(app: FastAPI):
        pretend = make_radio or config.radio.transport == "fake"
        speaker, power = (None, None) if pretend else (pc_speaker(), pc_power())
        demos: dict[int, DemoRadio] = {}  # the simulated radios remember what they were told

        def factory(setup: RadioSetup, id: int):
            return make_radio or make_radio_factory(setup, id, demos)

        app.state.radios = radios = Radios(
            config.radio, database_path(config), hub.publish, factory, speaker, power
        )
        app.state.code = access_code(config, radios.home)
        if welcome:
            print_welcome(app.state.code, *welcome)
        radios.start()
        radios.awake.start()
        port = welcome[1] if welcome else config.web.port
        path = database_path(config)
        updates = {} if not pretend else {"root": None}
        app.state.updates = Updates(radios.home, hub.publish, path, port, **updates)
        app.state.updates.start()
        yield
        app.state.updates.close()
        await maps.close()
        await radios.close()

    # The docs pages load files from a CDN, and this app must work offline.
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    hub = app.state.hub = Hub()
    maps = app.state.maps = Maps(maps_path(config), hub.publish)
    pages = Pages(STATIC)
    version()  # now, before the files can change
    started = int(time.time())
    # Browsers share cookies between ports, and one PC can run two copies.
    cookie = f"meshy_{re.sub('[^a-z0-9]', '_', config.environment.lower())}"
    wrong_codes: dict[str, list[float]] = {}

    def logged_in(connection: Request | WebSocket) -> bool:
        return app.state.radios.home.has_session(connection.cookies.get(cookie, ""))

    # Async, so that it runs on the same thread as the database.
    async def require_login(request: Request) -> None:
        if not logged_in(request):
            raise Refused("login", "Enter the access code.", 401)

    @app.middleware("http")
    async def protect(request: Request, call_next):
        if request.method not in ("GET", "HEAD") and not same_origin(request.headers):
            return failure(403, "origin", "That request came from another site.")
        response = await call_next(request)
        # Older Safari does not count WebSockets as 'self', so name them.
        host = request.headers.get("host", "")
        sockets = f" ws://{host}" if re.fullmatch(r"[\w.:\[\]-]+", host) else ""
        # Meshy itself opens the slideshows out of sight, so that the browser keeps them.
        framed = "'self'" if request.url.path in ("/story", "/slides", "/meshy") else "'none'"
        response.headers["Content-Security-Policy"] = (
            f"default-src 'self'; connect-src 'self'{sockets}; img-src 'self' data:;"
            f" frame-ancestors {framed}; base-uri 'none'; form-action 'self'"
        )
        response.headers["X-Content-Type-Options"] = "nosniff"
        api = request.url.path.startswith("/api/")
        if api:
            response.headers["Cache-Control"] = "no-store"
        else:
            response.headers.setdefault("Cache-Control", "no-cache")
        photo = request.url.path.startswith("/api/photos/") and request.url.query
        if photo and response.status_code == 200:
            # Its address changes with it, so a list that is drawn again need not load it again.
            response.headers["Cache-Control"] = "private, max-age=31536000, immutable"
        return response

    @app.exception_handler(Refused)
    async def refused(request: Request, error: Refused):
        return failure(error.status, error.code, error.message)

    @app.exception_handler(RequestValidationError)
    async def invalid(request: Request, error: RequestValidationError):
        return failure(422, "invalid", "That request is not valid.")

    @app.get("/")
    def index(request: Request) -> Response:
        return pages.answer("index.html", request)

    @app.get("/static/{name:path}")
    def page_file(name: str, request: Request) -> Response:
        return pages.answer(name, request)

    @app.get("/page")
    def page_version() -> Response:
        """For a page that the browser kept: whether there is a newer one."""
        return Response(
            pages.version, media_type="text/plain", headers={"Cache-Control": "no-store"}
        )

    @app.get("/alarm.wav")
    def alarm() -> Response:
        return FileResponse(alerts.SOUND, media_type="audio/wav")  # iPhones ask for parts

    @app.get("/silence.wav")
    def silence() -> Response:
        return FileResponse(alerts.SOUND.with_name("silence.wav"), media_type="audio/wav")

    @app.get("/card")
    def card_page(request: Request) -> Response:
        return pages.answer("card.html", request)

    @app.get("/story")
    def story_page(request: Request) -> Response:
        return pages.answer("story.html", request)

    @app.get("/slides")
    def slides_page(request: Request) -> Response:
        return pages.answer("slides.html", request)

    @app.get("/meshy")
    def meshy_page(request: Request) -> Response:
        return pages.answer("meshy.html", request)

    @app.get("/api/running")
    async def running(request: Request) -> dict:
        """For a second copy that is started on this PC, to say which one is in its way."""
        if not _on_this_pc(request):
            raise Refused("elsewhere", "Do this at the computer.", 409)
        return {"version": version(), "folder": str(Path.cwd())}

    @app.post("/api/login")
    async def login(body: Login, request: Request) -> Response:
        address = request.client.host if request.client else ""
        now = time.monotonic()
        recent = [t for t in wrong_codes.get(address, []) if now - t < LOGIN_WAIT]
        if len(recent) >= LOGIN_TRIES:
            raise Refused("wait", "Too many wrong codes. Wait a minute and try again.", 429)
        if not hmac.compare_digest(body.code.strip().encode(), app.state.code.encode()):
            wrong_codes[address] = [*recent, now]
            raise Refused("wrong_code", "That code is not right.", 401)
        wrong_codes.pop(address, None)
        response = JSONResponse({"ok": True})
        token = app.state.radios.home.new_session()
        response.set_cookie(cookie, token, max_age=SESSION_SECONDS, httponly=True, samesite="lax")
        return response

    api = APIRouter(prefix="/api", dependencies=[Depends(require_login)])

    def chat() -> ChatService:
        return app.state.radios.service

    def groups() -> Groups:
        return Groups(chat())

    @api.get("/state")
    async def state(request: Request) -> dict:
        return {
            "alert": app.state.radios.alerts.overview(),
            "awake": app.state.radios.awake.overview(),
            "update": app.state.updates.overview(),
            "plan": app.state.radios.plan(),
            "photos": app.state.radios.photos.overview(),
            "place": app.state.radios.place(),
            "signs": app.state.radios.signs(),
            "on_pc": _on_this_pc(request),
            "windows": sys.platform == "win32",
            "radio": chat().radio_state(),
            "radios": app.state.radios.overview(),
            "utc_offset": time.localtime().tm_gmtoff // 60,
            "environment": config.environment,
            "page": pages.version,
            "version": version(),
            "simulated": app.state.radios.setup.fake,
            "looking_around": app.state.radios.looking_around,
            "conversations": chat().conversations(),
            "people": chat().people(),
            "invites": chat().open_invites(),
            "signals": list(chat().signals),
            "area": app.state.radios.area(),
            "maps": maps.overview(),
        }

    @api.post("/alert/seen", status_code=204)
    async def alert_seen() -> None:
        app.state.radios.alerts.seen()

    @api.post("/alert/try", status_code=204)
    async def try_alert() -> None:
        app.state.radios.alerts.try_it()

    @api.put("/alert/sound", status_code=204)
    async def set_alert_sound(body: Marked) -> None:
        app.state.radios.alerts.set_sound(body.marked)

    @api.put("/alert/minutes", status_code=204)
    async def set_alert_minutes(body: Minutes) -> None:
        app.state.radios.alerts.set_minutes(body.minutes)

    @api.put("/awake", status_code=204)
    async def set_awake(body: Marked) -> None:
        app.state.radios.awake.set_wanted(body.marked)

    @api.put("/plan/{part}", status_code=204)
    async def mark_plan(part: PlanPart, body: Marked) -> None:
        app.state.radios.mark_plan(part, body.marked)

    @api.put("/update", status_code=204)
    async def look_for_updates(body: Marked) -> None:
        app.state.updates.set_wanted(body.marked)

    @api.put("/update/previews", status_code=204)
    async def want_previews(body: Marked) -> None:
        await app.state.updates.set_previews(body.marked)

    @api.post("/update/look")
    async def look_for_update() -> dict:
        await app.state.updates.look()
        return app.state.updates.overview()

    @api.post("/update", status_code=202)
    async def install_update() -> dict:
        app.state.updates.install()
        return app.state.updates.overview()

    @api.post("/update/back", status_code=202)
    async def back_to_release() -> dict:
        app.state.updates.install(back=True)
        return app.state.updates.overview()

    @api.get("/health")
    async def check() -> dict:
        phones = phone_addresses(*(welcome or (config.web.host, config.web.port)))
        return health.overview(app.state.radios.db, database_path(config).parent, started, phones)

    # Choosing the radio
    @api.get("/radio")
    async def radio_setup(request: Request) -> dict:
        return {**app.state.radios.setup.overview(), "here": _on_this_pc(request)}

    @api.post("/radio/find")
    async def find_radios() -> dict:
        return await app.state.radios.setup.find()

    @api.post("/radio/pair", status_code=204)
    async def pair_radio(body: Pairing) -> None:
        await app.state.radios.setup.pair(body.address, body.pin.replace(" ", ""))

    @api.put("/place", status_code=204)
    async def set_place(body: Place) -> None:
        app.state.radios.set_place(body.hood, body.city)

    @api.put("/area", status_code=204)
    async def set_area(body: Area) -> None:
        app.state.radios.set_area(body.name, body.lat, body.lon)

    @api.get("/maps")
    async def maps_to_download() -> dict:
        return await maps.available()

    @api.post("/maps/stop", status_code=204)
    async def stop_map() -> None:
        maps.stop()

    @api.post("/maps/{id}", status_code=202)
    async def download_map(id: str) -> dict:
        await maps.download(id)
        return maps.overview()

    @api.delete("/maps/{id}", status_code=204)
    async def remove_map(id: str) -> None:
        maps.remove(id)

    @api.put("/signs", status_code=204)
    async def set_signs(body: Signs) -> None:
        app.state.radios.set_signs(body.set, body.labels, body.pins)

    @api.put("/look-around", status_code=204)
    async def look_around(body: Marked) -> None:
        await app.state.radios.look_around(body.marked)

    @api.get("/radio/ports")
    async def radio_ports(request: Request) -> dict:
        """What is on a USB cable now. A cable without data shows nothing."""
        pretend = app.state.radios.setup.fake
        ports = [{"port": "COM0", "name": "Simulated radio", "likely": True}]
        return {"ports": ports if pretend else usb_ports(), "here": _on_this_pc(request)}

    @api.get("/radio/online")
    async def flasher_online() -> dict:
        if app.state.radios.setup.fake:
            return {"online": True}
        return {"online": await asyncio.to_thread(flasher_answers)}

    @api.put("/radio", status_code=204)
    async def choose_radio(body: RadioChoice) -> None:
        await app.state.radios.choose(body.transport, body.where)

    @api.post("/radios/{id}/use", status_code=204)
    async def use_radio(id: int) -> None:
        await app.state.radios.use(id)

    @api.delete("/radios/{id}", status_code=204)
    async def forget_radio(id: int) -> None:
        await app.state.radios.forget(id)

    @api.post("/radio/windows", status_code=204)
    async def windows_settings(request: Request) -> None:
        if not _on_this_pc(request):
            raise Refused("elsewhere", "Do this at the computer.", 409)
        if not app.state.radios.setup.fake:
            open_windows_settings()

    def emergency() -> Emergency:
        return Emergency(chat())

    @api.get("/emergency")
    async def overview() -> dict:
        return emergency().overview()

    @api.put("/emergency")
    async def configure(body: EmergencySettings) -> dict:
        emergency().configure(body.circle, body.days, body.decline)
        chat().checks.soon()
        return emergency().overview()

    @api.put("/circle/checks", status_code=204)
    async def let_circle_check(body: Marked) -> None:
        await chat().checks.allow(body.marked)

    @api.post("/circle/check", status_code=202)
    async def check_circle() -> None:
        chat().checks.ask_circle()

    @api.delete("/circle/check", status_code=204)
    async def stop_checking() -> None:
        chat().checks.stop()

    @api.post("/contacts/{key}/check", status_code=202)
    async def check_radio(key: str) -> None:
        chat().checks.ask(key)

    @api.post("/emergency/check-in", status_code=202)
    async def check_in(body: CheckIn) -> dict:
        return {"messages": emergency().check_in(**body.model_dump())}

    @api.post("/emergency/messages", status_code=202)
    async def tell_circle(body: NewMessage) -> dict:
        return {"messages": emergency().send(body.client_id, body.text)}

    @api.get("/card")
    async def card() -> dict:
        """For letting someone in. This shows the access code on purpose."""
        host, port = welcome or (config.web.host, config.web.port)
        return {
            "address": f"http://localhost:{port}",
            "phones": phone_addresses(host, port),
            "access_code": app.state.code,
            "usb": config.radio.transport == "serial",
            # Those that the owner is an admin of. Who only looks at one cannot do much with it.
            "repeaters": [
                {key: device[key] for key in ("public_key", "name", "lat", "lon")}
                for device in chat().db.devices()
                if device["type"] == REPEATER and device["role"] == ADMIN
            ],
        }

    @api.get("/photos/{key}")
    async def photo(key: str) -> FileResponse:
        return FileResponse(app.state.radios.photos.path(key), media_type="image/jpeg")

    @api.put("/photos/{key}", status_code=204)
    async def save_photo(key: str, request: Request) -> None:
        """The page makes it a small JPEG first, which also drops the place it was taken."""
        data = bytearray()
        async for part in request.stream():
            data += part
            if len(data) > PHOTO_BYTES:
                raise Refused("too_large", "That photo is too large.", 413)
        app.state.radios.save_photo(key, bytes(data))

    @api.delete("/photos/{key}", status_code=204)
    async def remove_photo(key: str) -> None:
        app.state.radios.remove_photo(key)

    @api.get("/contacts")
    async def contacts() -> dict:
        return chat().people()

    @api.post("/contacts")
    async def add_contact(body: NewContact) -> dict:
        if body.public_key:
            return {"person": await chat().add_found(body.public_key)}
        return await chat().open_link(body.link or "")

    @api.post("/contacts/add")
    async def add_contacts(body: Several) -> dict:
        return await chat().add_several(body.public_keys)

    @api.post("/contacts/remove")
    async def remove_contacts(body: Several) -> dict:
        return await chat().remove_several(body.public_keys)

    # Rooms and sensors. The answers come later, as a "devices" update.
    @api.get("/devices/{key}")
    async def device(key: str) -> dict:
        return chat().devices.history(key)

    @api.post("/devices/{key}/login", status_code=202)
    async def device_login(key: str, body: DeviceLogin) -> dict:
        chat().devices.login(key, body.password)
        return {}

    @api.post("/devices/{key}/readings", status_code=202)
    async def device_readings(key: str) -> dict:
        chat().devices.ask_readings(key)
        return {}

    @api.post("/devices/{key}/manage", status_code=202)
    async def manage_repeater(key: str, body: RepeaterJob) -> dict:
        chat().devices.manage(key, body.job, body.value)
        return {}

    @api.delete("/devices/{key}/login", status_code=204)
    async def forget_login(key: str) -> None:
        chat().devices.forget(key)

    @api.put("/contacts/{key}/nickname")
    async def rename(key: str, body: Nickname) -> dict:
        return chat().rename(key, body.name)

    @api.get("/contacts/{key}/names")
    async def names(key: str) -> dict:
        return {"changes": app.state.radios.db.name_changes(key)}

    @api.delete("/contacts/{key}", status_code=204)
    async def remove_contact(key: str) -> None:
        await chat().remove_person(key)

    @api.delete("/conversations/{id}", status_code=204)
    async def delete_history(id: str) -> None:
        chat().delete_history(id)

    @api.get("/conversations/{id}/messages")
    async def messages(
        id: str, before: int | None = None, limit: int = 50, find: str | None = None
    ) -> dict:
        """A page of them, or with `find`, the latest that match in the whole history."""
        chat().conversation(id)
        if find is not None:
            found = app.state.radios.db.find_messages(id, find[:100], max(1, min(limit, 500)))
            return {"messages": chat().with_receipts(id, found)}
        page = app.state.radios.db.messages(id, before, max(1, min(limit, 200)))
        return {"messages": chat().with_receipts(id, page)}

    @api.get("/conversations/{id}/from")
    async def messages_from(id: str, name: str) -> dict:
        return {"messages": chat().messages_from(id, name[:40])}

    @api.post("/conversations/{id}/got", status_code=202)
    async def got(id: str, body: GotIt) -> dict:
        return chat().confirm(id, body.message_ids, body.client_id)

    @api.post("/conversations/{id}/messages", status_code=202)
    async def send(id: str, body: NewMessage) -> dict:
        return chat().send(id, body.client_id, body.text)

    @api.post("/conversations/{id}/read")
    async def read(id: str, body: Read) -> dict:
        return chat().mark_read(id, body.message_id)

    @api.post("/messages/{id}/retry", status_code=202)
    async def retry(id: int) -> dict:
        return chat().retry(id)

    @api.post("/messages/{id}/join")
    async def accept(id: int) -> dict:
        return await chat().accept(id)

    @api.post("/messages/{id}/decline", status_code=204)
    async def decline(id: int) -> None:
        chat().decline_invite(id)

    @api.delete("/messages/{id}", status_code=204)
    async def cancel(id: int) -> None:
        chat().cancel(id)

    @api.post("/channels")
    async def join(body: NewChannel) -> dict:
        return await chat().join_channel(body.kind, body.name, body.key)

    @api.get("/services")
    async def services() -> dict:
        everything = bulletins.everything(app.state.radios.db)
        found = [service for service in everything if not service["removed"]]
        return {
            "services": found,
            "removed": [service for service in everything if service["removed"]],
            "summary": bulletins.summary(found),
            "automatic": chat().automatic.overview(),
        }

    @api.post("/messages/{id}/telemetry")
    async def send_telemetry(id: int, body: TelemetryChoice) -> dict:
        return chat().telemetry(id, body.model_dump(exclude={"client_id"}), body.client_id)

    @api.post("/services/{id}/end")
    async def end_report(id: int, body: EndReport) -> dict:
        return {"message": chat().end_report(id, body.client_id)}

    @api.post("/services/{id}/got")
    async def confirm_report(id: int, body: GotReport) -> dict:
        return {"message": chat().confirm_report(id, body.client_id)}

    @api.put("/services/cleared", status_code=204)
    async def clear_removed(body: Cleared) -> None:
        chat().clear_removed(body.ids, body.cleared)

    @api.post("/services/{id}/hide", status_code=204)
    async def hide_report(id: int) -> None:
        chat().hide_report(id)

    @api.delete("/services/{id}/hide", status_code=204)
    async def unhide_report(id: int) -> None:
        chat().unhide_report(id)

    @api.post("/automatic", status_code=204)
    async def start_automatic(body: AutomaticReport) -> None:
        chat().automatic.start(
            body.public_key, body.conversation_id, body.place, body.every, body.position
        )

    @api.delete("/automatic/{id}", status_code=204)
    async def stop_automatic(id: int) -> None:
        chat().automatic.stop(id)

    @api.post("/services")
    async def report(body: Report) -> dict:
        values = body.values.model_dump()
        text = bulletins.write(body.kind, body.place, values, body.valid, body.every, body.position)
        if not body.conversation_id or not body.client_id:
            ok = bulletins.is_report(bulletins.read(text))
            return {"text": text, "bytes": len(text.encode()), "ok": ok}
        return {"message": chat().report(body.conversation_id, body.client_id, text)}

    @api.get("/nearby")
    async def nearby() -> dict:
        return chat().nearby.overview()

    @api.post("/nearby")
    async def listen_for(body: Nickname) -> dict:
        return chat().listen_for(body.name)

    @api.delete("/channels/{id}", status_code=204)
    async def leave(id: str) -> None:
        await chat().leave_channel(id)

    @api.get("/channels/{id}/key")
    async def key(id: str) -> dict:
        return {"key": await chat().channel_key(id)}

    @api.post("/channels/{id}/invites")
    async def invite(id: str, body: Invite) -> dict:
        return groups().invite(id, body.public_key, body.how, body.client_id)

    @api.get("/circles")
    async def circles() -> dict:
        return groups().circles()

    @api.get("/contacts/{key}/groups")
    async def groups_of_person(key: str) -> dict:
        return {"groups": groups().of_person(key)}

    @api.get("/channels/{id}/people")
    async def group_people(id: str) -> dict:
        return groups().people(id)

    @api.put("/channels/{id}/people/{key}", status_code=204)
    async def mark(id: str, key: str, body: Marked) -> None:
        groups().mark(id, key, body.marked)

    @api.delete("/channels/{id}/people/{key}", status_code=204)
    async def forget(id: str, key: str) -> None:
        groups().forget(id, key)

    @api.put("/channels/{id}/names", status_code=204)
    async def match(id: str, body: NameMatch) -> None:
        groups().match(id, body.name, body.public_key)

    @api.get("/radio/regions")
    async def list_regions() -> dict:
        return {"regions": [asdict(region) for region in regions.REGIONS]}

    # Any radio in the list can be set up. Only one is in use, and only that one's messages
    # are fetched.
    @api.post("/radios")
    async def add_radio(body: RadioChoice) -> dict:
        return {"radio": await app.state.radios.add(body.transport, body.where)}

    @api.post("/radios/simulated")
    async def add_simulated_radio() -> dict:
        return {"radio": await app.state.radios.add_simulated()}

    @api.get("/radios/{id}/settings")
    async def radio_settings(id: int) -> dict:
        return await app.state.radios.settings(id)

    @api.put("/radios/{id}/name", status_code=204)
    async def set_radio_name(id: int, body: Nickname) -> None:
        await app.state.radios.configure(id, "name", name=body.name)

    @api.put("/radios/{id}/colour", status_code=204)
    async def set_radio_colour(id: int, body: RadioColour) -> None:
        app.state.radios.paint(id, body.colour)

    @api.put("/radios/{id}/position", status_code=204)
    async def set_radio_position(id: int, body: OwnPosition) -> None:
        await app.state.radios.configure(id, "position", **body.model_dump())

    @api.put("/radios/{id}/power", status_code=204)
    async def set_radio_power(id: int, body: Power) -> None:
        await app.state.radios.configure(id, "power", power=body.power)

    @api.put("/radios/{id}/region", status_code=204)
    async def set_radio_region(id: int, body: Nickname) -> None:
        await app.state.radios.configure(id, "region", region=body.name)

    @api.put("/radios/{id}/adding", status_code=204)
    async def set_radio_adding(id: int, body: Adding) -> None:
        """Whether it adds everyone it hears as a contact, or only whom somebody chooses."""
        await app.state.radios.configure(id, "adding", **body.model_dump())

    @api.post("/radio/adding/keep", status_code=204)
    async def keep_adding() -> None:
        app.state.radios.service.keep_adding()

    @api.post("/radio/region/keep", status_code=204)
    async def keep_region() -> None:
        """Somebody says that the region of the radio is right, though it looks wrong to us."""
        app.state.radios.service.keep_region()

    # A POST, though it changes nothing on the radio: the answer has its keys.
    @api.post("/radios/{id}/backup")
    async def back_up_radio(id: int) -> dict:
        return await app.state.radios.back_up(id)

    @api.post("/backup/read")
    async def read_backup(body: BackupFile) -> dict:
        return app.state.radios.inspect(backup.read(body.text))

    @api.post("/radios/{id}/restore", status_code=202)
    async def restore_radio(id: int, body: RestoreFrom) -> dict:
        app.state.radios.restore(id, backup.read(body.text), body.whole)
        return app.state.radios.restoring

    @api.get("/restore")
    async def restore_progress() -> dict:
        return {"restore": app.state.radios.restoring}

    @api.post("/advert", status_code=204)
    async def advert() -> None:
        await chat().announce()

    app.include_router(api)

    # The page asks for small parts of these large files, with Range headers.
    @app.get("/maps/{name}.pmtiles", dependencies=[Depends(require_login)])
    async def map_file(name: str) -> FileResponse:
        file = maps.file(name)
        if not file:
            raise Refused("not_found", "That map is not on this PC.", 404)
        return FileResponse(file, media_type="application/octet-stream")

    @app.get("/maps/fonts/{font}/{part}.pbf", dependencies=[Depends(require_login)])
    async def map_font(font: str, part: str) -> FileResponse:
        file = maps.folder / "fonts" / font / f"{part}.pbf"
        safe = re.fullmatch(r"[A-Za-z ]+", font) and re.fullmatch(r"\d+-\d+", part)
        if not safe or not file.is_file():
            raise Refused("not_found", "That lettering is not on this PC.", 404)
        return FileResponse(file, media_type="application/x-protobuf")

    @app.websocket("/ws")
    async def live(page: WebSocket) -> None:
        if not same_origin(page.headers) or not logged_in(page):
            await page.close(code=1008)
            return
        await page.accept()
        with hub.listen() as queue:
            # A task group stops both cleanly. Cancelling them by hand and waiting with
            # gather() left a stray cancellation on Windows with Python 3.13.
            async with anyio.create_task_group() as tasks:

                async def forward() -> None:
                    # The browser can vanish while an update is on its way to it.
                    with contextlib.suppress(WebSocketDisconnect):
                        while (update := await queue.get()) is not None:
                            await page.send_json(update)
                    tasks.cancel_scope.cancel()

                async def until_closed() -> None:
                    while (await page.receive())["type"] != "websocket.disconnect":
                        pass
                    tasks.cancel_scope.cancel()

                tasks.start_soon(forward)
                tasks.start_soon(until_closed)
        with contextlib.suppress(RuntimeError, WebSocketDisconnect):
            await page.close()

    return app
