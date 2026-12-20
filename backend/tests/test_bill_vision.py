import base64

from app.services import bill_vision as bv

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 32


def test_sniff_and_decode():
    assert bv.sniff_image_mime(JPEG) == "image/jpeg"
    assert bv.sniff_image_mime(b"RIFF\x00\x00\x00\x00WEBPxxxx") == "image/webp"
    assert bv.sniff_image_mime(b"RIFF\x00\x00\x00\x00WAVExxxx") is None
    b64 = base64.b64encode(JPEG).decode()
    assert bv.decode_image(b64) == (JPEG, "image/jpeg")
    assert bv.decode_image("data:image/jpeg;base64," + b64) == (JPEG, "image/jpeg")
    assert bv.decode_image(base64.b64encode(b"plain invoice text").decode()) is None
    assert bv.decode_image("") is None


def test_clean_bill_drops_junk_and_normalises():
    out = bv.clean_bill(
        {
            "supplier_name": " Sri Traders ",
            "confidence": 7,
            "lines": [
                {"item_name": "Sona Masoori", "qty": "10", "unit": "Bags", "rate": "1,250.50"},
                {"item_name": "", "qty": 5, "unit": "kg", "rate": 10},
                {"item_name": "Dal", "qty": 0, "unit": "kg", "rate": 10},
                "garbage",
                {"item_name": "Oil", "qty": 2, "unit": "tin", "rate": None},
            ],
        }
    )
    assert out["supplier_name"] == "Sri Traders" and out["confidence"] == 1.0
    assert [ln["item_name"] for ln in out["lines"]] == ["Sona Masoori", "Oil"]
    assert out["lines"][0] == {"item_name": "Sona Masoori", "qty": 10.0, "unit": "bag", "landing_cost": 1250.5}
    assert out["lines"][1]["landing_cost"] == 0.0
    assert bv.clean_bill(None)["lines"] == []


def test_ocr_endpoint_uses_vision_for_a_photo(monkeypatch):
    from tests.test_agent_tools_router import _owner_and_business, client

    async def fake(raw, mime, *, settings, keys):
        return (
            {"lines": [{"item_name": "Rice", "qty": 3.0, "unit": "bag", "landing_cost": 900.0}],
             "supplier_name": "ABC", "bill_no": "12", "confidence": 0.9},
            {"provider_used": "gemini", "vision": True},
        )

    monkeypatch.setattr(bv, "read_bill_image", fake)
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "google_ai_api_key", "k")
    h, bid = _owner_and_business()
    r = client.post(f"/v1/businesses/{bid}/media/ocr", headers=h, json={"image_base64": base64.b64encode(JPEG).decode()})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["items"][0]["item_name"] == "Rice" and j["supplier_name"] == "ABC"
    assert j["requires_user_confirmation"] is True and j["auto_save_allowed"] is False
