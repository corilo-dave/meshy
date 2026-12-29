"""HTTP routes. The chat API in docs/spec.md is not built yet."""

import os
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .config import Config

STATIC = Path(__file__).parent / "static"


def version() -> str:
    """The commit this copy was deployed from, or "dev" in a checkout."""
    file = Path(__file__).parent.parent / "VERSION"
    return file.read_text(encoding="utf-8").strip() if file.exists() else "dev"


def create_app(config: Config) -> FastAPI:
    # The docs pages load files from a CDN, and this app must work offline.
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    running = version()

    @app.get("/healthz")
    def healthz(request: Request) -> dict:
        """Tells the deployment which copy is running. Only for this PC."""
        if request.client is None or request.client.host != "127.0.0.1":
            raise HTTPException(status_code=404)
        return {
            "status": "ok",
            "version": running,
            "environment": config.environment,
            "transport": config.radio.transport,
            "pid": os.getpid(),
        }

    @app.get("/")
    def index() -> FileResponse:
        return FileResponse(STATIC / "index.html")

    app.mount("/static", StaticFiles(directory=STATIC), name="static")
    return app
