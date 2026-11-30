"""Test bootstrap: isolated SQLite database + uploads dir, no third-party API keys."""
import os
import sys
import tempfile

_TMP = tempfile.mkdtemp(prefix="dor-tests-")

os.environ.update(
    {
        "ENVIRONMENT": "test",
        "DATABASE_URL": f"sqlite:///{_TMP}/test.db",
        "UPLOAD_DIR": f"{_TMP}/uploads",
        "RATE_LIMIT_ENABLED": "false",
        "LOG_LEVEL": "WARNING",
        "GEMINI_API_KEY": "",
        "OPENAI_API_KEY": "",
        "ELEVENLABS_API_KEY": "",
        "GOOGLE_CLOUD_API_KEY": "",
        "TWILIO_ACCOUNT_SID": "",
        "FAST2SMS_API_KEY": "",
        "WHATSAPP_ACCESS_TOKEN": "",
        "RAZORPAY_KEY_ID": "",
        "REDIS_URL": "",
        "SECRET_KEY": "test-secret-key-that-is-long-enough-for-hs256-signing",
    }
)

API_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "services", "api"))
if API_DIR not in sys.path:
    sys.path.insert(0, API_DIR)

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import models  # noqa: E402
import seed  # noqa: E402
from database import Base, SessionLocal, engine  # noqa: E402
from main import app  # noqa: E402

PARENT_PHONE = "+919999999999"
CHILD_PHONE = "+918888888888"
SIBLING_PHONE = "+917777777777"


@pytest.fixture(scope="session", autouse=True)
def _database():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        seed.seed_demo(db)
    finally:
        db.close()
    yield


@pytest.fixture(scope="session")
def client(_database):
    return TestClient(app)


def _login(client: TestClient, phone: str) -> dict:
    res = client.post("/auth/verify", json={"phone": phone, "otp": "123456"})
    assert res.status_code == 200, res.text
    data = res.json()
    return {"Authorization": f"Bearer {data['access_token']}", "_user": data}


@pytest.fixture(scope="session")
def parent(client):
    return _login(client, PARENT_PHONE)


@pytest.fixture(scope="session")
def child(client):
    return _login(client, CHILD_PHONE)


@pytest.fixture(scope="session")
def sibling(client):
    return _login(client, SIBLING_PHONE)


@pytest.fixture(scope="session")
def family_id(child):
    return child["_user"]["family_id"]


def auth_headers(session_user: dict) -> dict:
    return {"Authorization": session_user["Authorization"]}


class FakeResponse:
    def __init__(self, status_code=200, json_data=None, content=b"", text=""):
        self.status_code = status_code
        self._json = json_data if json_data is not None else {}
        self.content = content or b"{}"
        self.text = text or str(self._json)

    def json(self):
        return self._json

    def raise_for_status(self):
        import httpx

        if self.status_code >= 400:
            raise httpx.HTTPStatusError(
                "error", request=httpx.Request("POST", "http://fake"), response=httpx.Response(self.status_code)
            )


class Outbound:
    """Records every outbound HTTP call; tests can install a `responder(url, kwargs)`."""

    def __init__(self):
        self.calls = []
        self.responder = None

    def to(self, fragment):
        return [(u, kw) for u, kw in self.calls if fragment in u]

    def __call__(self, url, **kwargs):
        self.calls.append((url, kwargs))
        if self.responder:
            result = self.responder(url, kwargs)
            if result is not None:
                return result
        return FakeResponse(200, {"data": []})


@pytest.fixture(autouse=True)
def outbound(monkeypatch):
    """Block real network access: every httpx.post is captured."""
    import httpx

    fake = Outbound()
    monkeypatch.setattr(httpx, "post", fake)
    return fake
