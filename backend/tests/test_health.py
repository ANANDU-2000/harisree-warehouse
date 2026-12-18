"""Smoke tests — require a valid DATABASE_URL (see backend/README.md)."""

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_live_ok():
    response = client.get("/health/live")
    assert response.status_code == 200
    assert response.json().get("alive") is True


def test_health_ok():
    response = client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data.get("status") == "ok"
    assert "ai_provider" in data
    assert "ai_ready" in data
    assert "intent_llm_active" in data
    assert "ai_status" in data
    assert "assistant_ready" in data
    assert "redis_url_set" in data


def test_health_ready_sqlite_reports_schema_ok():
    from fastapi.testclient import TestClient

    from app.main import app

    r = TestClient(app).get("/health/ready")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["schema"]["delivery_pipeline"] is True
    assert body["schema"]["received_qty_column"] is True
    assert body["schema_ok"] is True
    assert body["stock_sync_ready"] is True


def test_app_version_is_public_and_shaped_for_the_update_check():
    r = client.get("/health/app-version")
    assert r.status_code == 200, r.text
    body = r.json()
    assert set(body) == {"latest", "min_supported", "android_apk_url"}
    assert body["latest"] and body["min_supported"]
