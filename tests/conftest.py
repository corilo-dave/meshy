import pytest
from helpers import Chat


@pytest.fixture
def chat(tmp_path):
    return Chat(tmp_path)


@pytest.fixture
def client_factory(tmp_path):
    """A logged-in page of a Meshy with a simulated radio."""
    import contextlib

    from fastapi.testclient import TestClient

    from meshy.config import Config, DataConfig, RadioConfig, WebConfig
    from meshy.fake_radio import FakeRadio
    from meshy.web import create_app

    @contextlib.contextmanager
    def make():
        config = Config(
            radio=RadioConfig(transport="fake"),
            web=WebConfig(access_code="123456"),
            data=DataConfig(path=str(tmp_path / "chat.db")),
        )
        with TestClient(create_app(config, make_radio=FakeRadio)) as client:
            client.post("/api/login", json={"code": "123456"})
            yield client

    return make
