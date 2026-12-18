"""G4: every business-scoped route needs a bearer token; only known public routes may skip it.

Uses the generated OpenAPI document: get_current_user is built on HTTPBearer, so any
operation that depends on it (directly, or through require_membership / permission
dependencies) carries a `security` requirement. This stays correct when FastAPI wraps
included routers.
"""

from app.main import app

HTTP_METHODS = {"get", "post", "put", "patch", "delete"}

# Intentionally reachable without a bearer token (login flow, health probes, client log sink).
PUBLIC_ALLOWED_PREFIXES = (
    "/health",
    "/v1/auth/",
    "/v1/client-errors",
    "/public/items/",  # QR label pages: stock/location only, no money, rate-limited 60/min/IP
)
PUBLIC_ALLOWED_EXACT = {"/"}  # root banner


def _operations():
    spec = app.openapi()
    for path, item in spec["paths"].items():
        for method, op in item.items():
            if method in HTTP_METHODS:
                yield path, method.upper(), op


def test_the_audit_sees_the_real_api():
    ops = list(_operations())
    assert len(ops) > 150, f"only {len(ops)} operations found; the audit would be vacuous"
    assert any("/agent/chat" in p for p, _, _ in ops)


def test_every_business_scoped_operation_requires_a_bearer_token():
    open_ops = [
        f"{m} {p}"
        for p, m, op in _operations()
        if "{business_id}" in p and not op.get("security")
    ]
    assert not open_ops, "business routes without auth:\n" + "\n".join(open_ops)


def test_only_known_routes_are_public():
    public = [
        f"{m} {p}"
        for p, m, op in _operations()
        if not op.get("security") and not p.startswith(PUBLIC_ALLOWED_PREFIXES) and p not in PUBLIC_ALLOWED_EXACT
    ]
    assert not public, (
        "routes reachable without a token (add to PUBLIC_ALLOWED_PREFIXES only if intentional):\n"
        + "\n".join(public)
    )
