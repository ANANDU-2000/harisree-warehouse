"""Generated passwords must always pass the strength rules (no flaky 500 on reset)."""

import pytest

from app.services.passwords import validate_password_strength
from app.services.readable_password import generate_readable_password


@pytest.mark.parametrize("name", [None, "", "A", "x y", "Krishna Kumar"])
def test_generated_password_always_valid(name):
    for _ in range(300):
        validate_password_strength(generate_readable_password(name))


def test_password_never_derived_from_name():
    for _ in range(200):
        pw = generate_readable_password("Krishna Kumar")
        assert "krishna" not in pw.lower() and "@" not in pw and len(pw) >= 10
