import secrets

# Readable passwords (no 0/O, 1/l/I confusion).
_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz"


def generate_readable_password(full_name: str | None = None, length: int = 10) -> str:
    """Random readable password. full_name is accepted for compatibility but never used:
    name@NNN passwords had only 1000 guesses per user."""
    # Password rules need at least one digit: force one at a random position.
    chars = [secrets.choice(_ALPHABET) for _ in range(max(length, 10))]
    chars[secrets.randbelow(len(chars))] = secrets.choice("23456789")
    return "".join(chars)
