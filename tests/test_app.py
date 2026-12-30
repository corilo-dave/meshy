import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from meshy import config
from meshy.web import create_app

ROOT = Path(__file__).parent.parent
STATIC = ROOT / "meshy" / "static"


def client(address="127.0.0.1"):
    return TestClient(create_app(config.Config()), client=(address, 50000))


@pytest.mark.parametrize(
    ("file", "environment", "transport", "port"),
    [
        ("config.example.toml", "development", "fake", 8080),
        ("deploy/staging.toml", "staging", "fake", 8001),
        ("deploy/production.toml", "production", "ble", 8000),
    ],
)
def test_shipped_configs(file, environment, transport, port):
    loaded = config.load(ROOT / file)
    assert loaded.environment == environment
    assert loaded.radio.transport == transport
    assert loaded.web.port == port


@pytest.mark.parametrize(
    "text", ['[radio]\ntransport = "wifi"', "[web]\nprot = 1", '[web]\nport = "80"', "colour = 1"]
)
def test_bad_config_is_refused(tmp_path, text):
    file = tmp_path / "config.toml"
    file.write_text(text)
    with pytest.raises(ValueError):
        config.load(file)


def test_page_is_served():
    response = client().get("/")
    assert response.status_code == 200
    assert "Meshy" in response.text
    assert client().get("/static/app.css").status_code == 200


def test_health_is_only_for_this_pc():
    assert client().get("/healthz").json()["status"] == "ok"
    assert client("192.168.1.20").get("/healthz").status_code == 404


def test_docs_pages_are_off():
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client().get(path).status_code == 404


def test_map_data_is_shipped():
    land = json.loads((STATIC / "land.json").read_text(encoding="utf-8"))
    west, south, east, north = land["box"]
    assert west < east and south < north
    assert land["shapes"]


def test_pages_use_no_other_host():
    # The vendored map libraries mention addresses in messages. The content security
    # policy, tested in test_web.py, stops every page from loading anything elsewhere.
    for file in STATIC.glob("*"):
        if file.suffix in {".html", ".css", ".js"}:
            text = file.read_text(encoding="utf-8")
            assert not re.search(r"(https?:)?//[a-z0-9-]+\.[a-z]", text), file.name
