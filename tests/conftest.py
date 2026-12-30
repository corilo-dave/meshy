import pytest
from helpers import Chat


@pytest.fixture
def chat(tmp_path):
    return Chat(tmp_path)
