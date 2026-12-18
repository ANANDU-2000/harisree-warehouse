import asyncio

import pytest

from app.services.tool_registry import Tool, ToolContext, ToolError, ToolRegistry


def run(coro):
    return asyncio.run(coro)


def _registry(clock=None):
    calls = []

    async def stock(ctx, args):
        return {"item": args["item"], "qty": 5, "purchase_rate": 40, "nested": {"selling_price": 9, "ok": 1}}

    async def adjust(ctx, args):
        calls.append(args)
        return {"adjusted": args["item"], "qty": args["qty"]}

    reg = ToolRegistry(clock=clock) if clock else ToolRegistry()
    reg.register(Tool("get_stock", "Stock of one item", {"item": str}, stock))
    reg.register(
        Tool(
            "adjust_stock",
            "Adjust stock",
            {"item": str, "qty": float},
            adjust,
            writes=True,
            permission="stock_adjust",
            summarize=lambda a: "Set " + a["item"] + " to " + str(a["qty"]),
        )
    )
    return reg, calls


OWNER = ToolContext("b1", "u1", "owner")
STAFF = ToolContext("b1", "u2", "staff", {"stock_adjust": True})
STAFF_NO_PERM = ToolContext("b1", "u3", "staff", {})


def _names(reg, ctx):
    return {t["name"] for t in reg.describe(ctx)}


def test_staff_read_is_redacted_owner_is_not():
    reg, _ = _registry()
    assert "purchase_rate" in run(reg.call_read("get_stock", {"item": "rice"}, OWNER))
    out = run(reg.call_read("get_stock", {"item": "rice"}, STAFF))
    assert "purchase_rate" not in out and out["qty"] == 5
    assert "selling_price" not in out["nested"] and out["nested"]["ok"] == 1


def test_write_never_runs_on_first_call():
    reg, calls = _registry()
    with pytest.raises(ToolError) as e:
        run(reg.call_read("adjust_stock", {"item": "rice", "qty": 3}, OWNER))
    assert e.value.code == "needs_confirm" and calls == []
    p = run(reg.propose("adjust_stock", {"item": "rice", "qty": 3}, OWNER))
    assert p["status"] == "needs_confirm" and p["summary"] == "Set rice to 3" and calls == []
    run(reg.confirm(p["confirm_token"], OWNER))
    assert calls == [{"item": "rice", "qty": 3}]


def test_token_is_single_use_and_bound_to_actor_and_business():
    reg, calls = _registry()
    tok = run(reg.propose("adjust_stock", {"item": "a", "qty": 1}, OWNER))["confirm_token"]
    with pytest.raises(ToolError):
        run(reg.confirm(tok, ToolContext("b2", "u1", "owner")))
    tok = run(reg.propose("adjust_stock", {"item": "a", "qty": 1}, OWNER))["confirm_token"]
    with pytest.raises(ToolError):
        run(reg.confirm(tok, STAFF))
    tok = run(reg.propose("adjust_stock", {"item": "a", "qty": 1}, OWNER))["confirm_token"]
    run(reg.confirm(tok, OWNER))
    with pytest.raises(ToolError):
        run(reg.confirm(tok, OWNER))
    assert len(calls) == 1


def test_token_expires():
    now = [0.0]
    reg, calls = _registry(clock=lambda: now[0])
    tok = run(reg.propose("adjust_stock", {"item": "a", "qty": 1}, OWNER))["confirm_token"]
    now[0] = 1000
    with pytest.raises(ToolError):
        run(reg.confirm(tok, OWNER))
    assert calls == []


def test_permission_and_listing():
    reg, _ = _registry()
    assert _names(reg, OWNER) == _names(reg, STAFF) == {"get_stock", "adjust_stock"}
    assert _names(reg, STAFF_NO_PERM) == {"get_stock"}
    with pytest.raises(ToolError) as e:
        run(reg.propose("adjust_stock", {"item": "a", "qty": 1}, STAFF_NO_PERM))
    assert e.value.code == "forbidden"


def test_argument_validation():
    reg, _ = _registry()
    cases = [({}, "missing_argument"), ({"item": 3}, "bad_argument"), ({"item": "a", "x": 1}, "unexpected_argument")]
    for args, code in cases:
        with pytest.raises(ToolError) as e:
            run(reg.call_read("get_stock", args, OWNER))
        assert e.value.code == code
    with pytest.raises(ToolError) as e:
        run(reg.propose("adjust_stock", {"item": "a", "qty": True}, OWNER))
    assert e.value.code == "bad_argument"
    with pytest.raises(ToolError):
        run(reg.call_read("nope", {}, OWNER))
