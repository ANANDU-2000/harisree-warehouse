"""Rate-limit key must not be spoofable via X-Forwarded-For."""

from types import SimpleNamespace

from app.config import get_settings
from app.middleware.rate_limit import client_ip


def _req(xff: str | None, peer: str = "10.0.0.9"):
    headers = {"x-forwarded-for": xff} if xff is not None else {}
    return SimpleNamespace(headers=headers, client=SimpleNamespace(host=peer))


def _with(monkeypatch, env: str, count):
    st = get_settings()
    monkeypatch.setattr(st, "app_env", env, raising=False)
    monkeypatch.setattr(st, "trusted_proxy_count", count, raising=False)


def test_dev_ignores_header(monkeypatch):
    _with(monkeypatch, "development", None)
    assert client_ip(_req("1.2.3.4")) == "10.0.0.9"


def test_prod_uses_rightmost_hop_not_client_supplied_leftmost(monkeypatch):
    _with(monkeypatch, "production", None)
    # attacker sends X-Forwarded-For: 6.6.6.6 ; the proxy appends the real peer.
    assert client_ip(_req("6.6.6.6, 203.0.113.7")) == "203.0.113.7"
    # rotating the spoofed value does not change the key
    assert client_ip(_req("7.7.7.7, 203.0.113.7")) == "203.0.113.7"


def test_missing_header_falls_back_to_peer(monkeypatch):
    _with(monkeypatch, "production", 1)
    assert client_ip(_req(None)) == "10.0.0.9"


def test_two_proxies(monkeypatch):
    _with(monkeypatch, "production", 2)
    assert client_ip(_req("6.6.6.6, 203.0.113.7, 10.1.1.1")) == "203.0.113.7"
