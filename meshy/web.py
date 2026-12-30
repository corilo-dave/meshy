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
import time
from pathlib import Path
from typing import Literal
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
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import bulletins, radio
from .config import Config
from .db import SESSION_SECONDS, Database
from .emergency import Emergency
from .fake_radio import DemoRadio
from .groups import Groups
from .service import ChatService, Refused

log = logging.getLogger("meshy")

STATIC = Path(__file__).parent / "static"
# Windows can be set up to give these another type, and then browsers refuse them.
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
LOGIN_TRIES = 5
LOGIN_WAIT = 60
PHOTO_BYTES = 3_000_000


def page_version() -> str:
    """Changes when the page's own files do, so that an open page knows to load again."""
    files = sorted(file for file in STATIC.iterdir() if file.is_file())
    return hashlib.sha256(b"".join(file.read_bytes() for file in files)).hexdigest()[:12]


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


class DeviceLogin(BaseModel):
    """Without a password, the one that worked last time is used."""

    password: str | None = Field(default=None, max_length=100)


class Nickname(BaseModel):
    name: str = Field(max_length=200)


class NewChannel(BaseModel):
    kind: Literal["hashtag", "private"]
    name: str = Field(max_length=200)
    key: str | None = Field(default=None, max_length=200)


class Invite(BaseModel):
    public_key: str = Field(max_length=64)
    how: Literal["message", "qr"]
    client_id: str | None = Field(default=None, min_length=8, max_length=64)


class Marked(BaseModel):
    marked: bool


class NameMatch(BaseModel):
    """An empty key removes the match."""

    name: str = Field(max_length=200)
    public_key: str = Field(max_length=64)


class CheckIn(BaseModel):
    kind: Literal["ok", "help", "test"]
    name: str = Field(max_length=100)
    note: str = Field(max_length=500)
    client_id: str = Field(min_length=8, max_length=64)


class EmergencySettings(BaseModel):
    """Who check-ins go to, and after how many days to ask for another practice."""

    target: str | None = Field(default=None, max_length=80)
    days: int | None = Field(default=None, ge=1, le=366)


class ReportValues(BaseModel):
    """`state` is for everything but the weather."""

    state: str | None = Field(default=None, max_length=20)
    temperature: float | None = Field(default=None, ge=-60, le=60)
    sky: Literal[bulletins.SKIES] | None = None
    wind: int | None = Field(default=None, ge=0, le=400)
    wind_from: Literal[bulletins.WINDS] | None = None
    gusts: int | None = Field(default=None, ge=0, le=400)
    humidity: int | None = Field(default=None, ge=0, le=100)
    note: str = Field(default="", max_length=140)


class Report(BaseModel):
    kind: Literal["weather", "power", "water", "road", "phones", "shelter"]
    place: str = Field(max_length=30)
    values: ReportValues
    valid: int = Field(ge=1, le=240)  # hours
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


def database_path(config: Config) -> Path:
    """The simulated radio has its own file, so it never mixes with real history."""
    path = Path(config.data.path)
    fake = config.radio.transport == "fake"
    return path.with_name(f"{path.stem}-fake{path.suffix}") if fake else path


def photo_path(config: Config) -> Path:
    """A photo of the owner's radio, for the printed instructions."""
    database = database_path(config)
    return database.with_name(f"{database.stem}-radio.jpg")


def maps_path(config: Config) -> Path:
    """Where tools/get_maps.py puts the offline maps: beside the database."""
    return Path(config.data.path).parent / "maps"


def make_radio_factory(config: Config):
    if config.radio.transport == "fake":
        demo = DemoRadio()
        return lambda: demo
    return lambda: radio.MeshCoreRadio(config.radio)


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


def same_origin(headers) -> bool:
    """Browsers name the page that sends a request. It must be one of ours."""
    origin = headers.get("origin")
    return origin is None or urlsplit(origin).netloc == headers.get("host")


def failure(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message}}, status)


def create_app(config: Config, make_radio=None, welcome: tuple[str, int] | None = None) -> FastAPI:
    """`make_radio` replaces the configured radio in tests."""

    @contextlib.asynccontextmanager
    async def lifespan(app: FastAPI):
        db = Database(database_path(config))
        app.state.db = db
        app.state.code = access_code(config, db)
        app.state.service = ChatService(db, hub.publish)
        if welcome:
            print_welcome(app.state.code, *welcome)
        radio_task = asyncio.create_task(
            radio.supervise(make_radio or make_radio_factory(config), app.state.service)
        )
        yield
        radio_task.cancel()
        await asyncio.gather(radio_task, return_exceptions=True)
        db.close()

    # The docs pages load files from a CDN, and this app must work offline.
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    hub = app.state.hub = Hub()
    maps = maps_path(config)
    page = page_version()
    # Browsers share cookies between ports, and one PC can run two copies.
    cookie = f"meshy_{re.sub('[^a-z0-9]', '_', config.environment.lower())}"
    wrong_codes: dict[str, list[float]] = {}

    def logged_in(connection: Request | WebSocket) -> bool:
        return app.state.db.has_session(connection.cookies.get(cookie, ""))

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
        response.headers["Content-Security-Policy"] = (
            f"default-src 'self'; connect-src 'self'{sockets}; img-src 'self' data:;"
            " frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
        )
        response.headers["X-Content-Type-Options"] = "nosniff"
        api = request.url.path.startswith("/api/")
        response.headers["Cache-Control"] = "no-store" if api else "no-cache"
        return response

    @app.exception_handler(Refused)
    async def refused(request: Request, error: Refused):
        return failure(error.status, error.code, error.message)

    @app.exception_handler(RequestValidationError)
    async def invalid(request: Request, error: RequestValidationError):
        return failure(422, "invalid", "That request is not valid.")

    @app.get("/")
    def index() -> FileResponse:
        return FileResponse(STATIC / "index.html")

    @app.get("/card")
    def card_page() -> FileResponse:
        return FileResponse(STATIC / "card.html")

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
        token = app.state.db.new_session()
        response.set_cookie(
            cookie, token, max_age=SESSION_SECONDS, httponly=True, samesite="lax"
        )
        return response

    api = APIRouter(prefix="/api", dependencies=[Depends(require_login)])

    def chat() -> ChatService:
        return app.state.service

    def groups() -> Groups:
        return Groups(chat())

    @api.get("/state")
    async def state() -> dict:
        return {
            "radio": chat().radio_state(),
            "environment": config.environment,
            "page": page,
            "simulated": config.radio.transport == "fake",
            "conversations": chat().conversations(),
            "people": chat().people(),
            "signals": list(chat().signals),
            "maps": {
                "world": (maps / "world.pmtiles").is_file(),
                "region": (maps / "region.pmtiles").is_file(),
                "fonts": (maps / "fonts").is_dir(),
            },
        }

    def emergency() -> Emergency:
        return Emergency(chat())

    @api.get("/emergency")
    async def overview() -> dict:
        return emergency().overview()

    @api.put("/emergency")
    async def configure(body: EmergencySettings) -> dict:
        emergency().configure(body.target, body.days)
        return emergency().overview()

    @api.post("/emergency/check-in", status_code=202)
    async def check_in(body: CheckIn) -> dict:
        return emergency().check_in(body.kind, body.name, body.note, body.client_id)

    @api.get("/card")
    async def card() -> dict:
        """For letting someone in. This shows the access code on purpose."""
        host, port = welcome or (config.web.host, config.web.port)
        return {
            "address": f"http://localhost:{port}",
            "phones": phone_addresses(host, port),
            "access_code": app.state.code,
            "usb": config.radio.transport == "serial",
            "photo": photo_path(config).is_file(),
        }

    @api.get("/card/photo")
    async def photo() -> FileResponse:
        if not photo_path(config).is_file():
            raise Refused("not_found", "There is no photo yet.", 404)
        return FileResponse(photo_path(config), media_type="image/jpeg")

    @api.put("/card/photo", status_code=204)
    async def save_photo(request: Request) -> None:
        """The page makes it a small JPEG first, which also drops the place it was taken."""
        data = bytearray()
        async for part in request.stream():
            data += part
            if len(data) > PHOTO_BYTES:
                raise Refused("too_large", "That photo is too large.", 413)
        if not data.startswith(b"\xff\xd8\xff"):
            raise Refused("bad_photo", "That is not a photo Meshy can use.")
        photo_path(config).write_bytes(data)

    @api.delete("/card/photo", status_code=204)
    async def remove_photo() -> None:
        photo_path(config).unlink(missing_ok=True)

    @api.get("/contacts")
    async def contacts() -> dict:
        return chat().people()

    @api.post("/contacts")
    async def add_contact(body: NewContact) -> dict:
        if body.public_key:
            return {"person": await chat().add_found(body.public_key)}
        return await chat().open_link(body.link or "")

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

    @api.put("/contacts/{key}/nickname")
    async def rename(key: str, body: Nickname) -> dict:
        return chat().rename(key, body.name)

    @api.get("/contacts/{key}/names")
    async def names(key: str) -> dict:
        return {"changes": app.state.db.name_changes(key)}

    @api.delete("/contacts/{key}", status_code=204)
    async def remove_contact(key: str) -> None:
        await chat().remove_person(key)

    @api.get("/conversations/{id}/messages")
    async def messages(id: str, before: int | None = None, limit: int = 50) -> dict:
        chat().conversation(id)
        return {"messages": app.state.db.messages(id, before, max(1, min(limit, 200)))}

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

    @api.delete("/messages/{id}", status_code=204)
    async def cancel(id: int) -> None:
        chat().cancel(id)

    @api.post("/channels")
    async def join(body: NewChannel) -> dict:
        return await chat().join_channel(body.kind, body.name, body.key)

    @api.get("/services")
    async def services() -> dict:
        found = bulletins.overview(app.state.db)
        return {
            "services": found,
            "summary": bulletins.summary(found),
            "automatic": chat().automatic.overview(),
        }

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
        text = bulletins.write(
            body.kind, body.place, values, body.valid, body.every, body.position
        )
        if not body.conversation_id or not body.client_id:
            return {"text": text, "bytes": len(text.encode()), "ok": bool(bulletins.read(text))}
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

    @api.post("/advert", status_code=204)
    async def advert() -> None:
        await chat().announce()

    app.include_router(api)

    # The page asks for small parts of these large files, with Range headers.
    @app.get("/maps/{name}.pmtiles", dependencies=[Depends(require_login)])
    async def map_file(name: Literal["world", "region"]) -> FileResponse:
        file = maps / f"{name}.pmtiles"
        if not file.is_file():
            raise Refused("not_found", "That map is not on this PC.", 404)
        return FileResponse(file, media_type="application/octet-stream")

    @app.get("/maps/fonts/{font}/{part}.pbf", dependencies=[Depends(require_login)])
    async def map_font(font: str, part: str) -> FileResponse:
        file = maps / "fonts" / font / f"{part}.pbf"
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

    app.mount("/static", StaticFiles(directory=STATIC), name="static")
    return app
