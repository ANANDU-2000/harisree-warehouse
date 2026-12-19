"""Refresh tokens are single-use: a replay after the grace window is rejected and revokes all sessions."""
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)
H = {"X-Requested-With": "harisree-app"}


def _login(tag: str) -> dict:
    email = f"reuse-{tag}@example.test"
    client.post("/v1/auth/register", json={"email": email, "username": f"reuse{tag}", "password": "Reuse-Pass1x", "name": "R"}, headers=H)
    r = client.post("/v1/auth/login", json={"email": email, "password": "Reuse-Pass1x"}, headers=H)
    assert r.status_code == 200, r.text
    return r.json()


def test_rotation_works_and_reuse_after_grace_revokes(monkeypatch):
    import app.routers.auth as auth

    t = _login("a1")
    r1 = client.post("/v1/auth/refresh", json={"refresh_token": t["refresh_token"]}, headers=H)
    assert r1.status_code == 200
    new = r1.json()
    # inside the grace window a retry is tolerated (lost response / two tabs)
    assert client.post("/v1/auth/refresh", json={"refresh_token": t["refresh_token"]}, headers=H).status_code == 200
    # after the grace window the same token is treated as stolen
    monkeypatch.setattr(auth, "_REFRESH_REUSE_GRACE", timedelta(seconds=-1))
    bad = client.post("/v1/auth/refresh", json={"refresh_token": t["refresh_token"]}, headers=H)
    assert bad.status_code == 401 and bad.json()["detail"] == "Token reused"
    # every session of that user is revoked, including the freshly issued token
    assert client.post("/v1/auth/refresh", json={"refresh_token": new["refresh_token"]}, headers=H).status_code == 401
