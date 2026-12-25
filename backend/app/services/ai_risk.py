"""How far AI may go, in one place. Voice, chat, the save routes and the connection for ChatGPT and Claude all read this table.

free    a question: answered at once
low     saved by a spoken yes, easy to put right
middle  every must-have field, read back in full, then a spoken yes
high    the exact record is opened and what will happen is said: only a tap on the screen saves it
never   only by hand in the app: users, passwords, keys, settings, delete everything

An outside AI tool (ChatGPT, Claude) never saves at any level: everything it prepares waits for a tap. An action that is not in the table is
treated as "never", and a test fails when somebody adds one without a level."""
from __future__ import annotations

FREE, LOW, MIDDLE, HIGH, NEVER = "free", "low", "middle", "high", "never"

LEVELS: dict[str, str] = {
    "record_physical_count": LOW, "report_damage": LOW, "tell_owner": LOW,
    "create_purchase": MIDDLE, "create_item": MIDDLE, "create_supplier": MIDDLE, "create_broker": MIDDLE, "create_category": MIDDLE, "create_subcategory": MIDDLE,
    "edit_supplier": MIDDLE, "edit_broker": MIDDLE, "edit_item": MIDDLE, "receive_goods": MIDDLE,
    "adjust_stock": HIGH, "mark_purchase_arrived": HIGH, "supplier_payment": HIGH, "edit_purchase": HIGH, "cancel_purchase": HIGH,
    "delete_item": HIGH, "delete_supplier": HIGH, "delete_broker": HIGH, "delete_category": HIGH,
    "create_sale": HIGH, "record_sale_payment": HIGH,
    "prepare_bill": HIGH,  # a whole bill read by an AI tool outside
}
# Said when somebody asks for one of these.
BY_HAND = "Users, passwords, keys, settings and deleting everything are done by hand in Settings, never by AI."


def level(action: str) -> str:
    return LEVELS.get(action, NEVER)


def by_voice(action: str) -> bool:
    """May a spoken yes save it?"""
    return level(action) in (LOW, MIDDLE)


def by_tap(action: str) -> bool:
    """May AI fill it in for a tap?"""
    return level(action) in (LOW, MIDDLE, HIGH)
