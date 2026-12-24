"""Connects a pretend Claude to a shop, the way the real one does it."""
import base64
import hashlib
from urllib.parse import parse_qs, urlsplit

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)
BACK = "https://claude.ai/api/mcp/auth_callback"
VERIFIER = "v" * 64
CHALLENGE = base64.urlsafe_b64encode(hashlib.sha256(VERIFIER.encode()).digest()).decode().rstrip("=")
RESOURCE = "http://testserver/mcp"


def register(back=BACK):
    r = client.post("/oauth/register", json={"client_name": "x", "redirect_uris": [back]})
    assert r.status_code == 201, r.text
    return r.json()["client_id"]


def ask(cid, **change):
    return {"client_id": cid, "redirect_uri": BACK, "response_type": "code", "code_challenge": CHALLENGE, "code_challenge_method": "S256", "state": "s 1&2", "resource": RESOURCE, **change}


def switch(h, bid, on=True):
    assert client.put(f"/v1/businesses/{bid}/connected-ai", headers=h, json={"on": on}).status_code == 200


def allow(h, bid, cid, **change):
    """(code, all that comes back in the address)"""
    r = client.post(f"/v1/businesses/{bid}/connected-ai/allow", headers=h, json=ask(cid, **change))
    assert r.status_code == 200, r.text
    q = {k: v[0] for k, v in parse_qs(urlsplit(r.json()["to"]).query).items()}
    return q["code"], q


def token(**f):
    return client.post("/oauth/token", data=f)


def swap(cid, code, **change):
    return token(**{"grant_type": "authorization_code", "client_id": cid, "code": code, "redirect_uri": BACK, "code_verifier": VERIFIER, "resource": RESOURCE, **change})


def connect(h, bid, back=BACK):
    """(client id, both keys) of a connected AI tool."""
    switch(h, bid)
    cid = register(back)
    code, _ = allow(h, bid, cid, redirect_uri=back)
    r = swap(cid, code, redirect_uri=back)
    assert r.status_code == 200, r.text
    return cid, r.json()


def ai(h, bid):
    """The header the AI tool sends."""
    return {"Authorization": f"Bearer {connect(h, bid)[1]['access_token']}"}
