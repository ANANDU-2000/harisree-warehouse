"""What every record must have, in one list. Voice, chat, photo and ChatGPT or Claude ask for all that is missing in one go; the server still checks it."""
from __future__ import annotations

# action: (field on the form, what it is called, the question when it is missing)
MUST: dict[str, tuple[tuple[str, str, str], ...]] = {
    "create_purchase": (("supplier", "supplier", "Which supplier?"), ("item", "item", "Which item?"), ("qty", "quantity with its unit", "How many?"), ("rate", "purchase rate, for a kg or for a bag", "What is the purchase rate?")),
    "create_item": (("name", "name", "What is the item called?"), ("unit", "unit, with the kg in a bag", "Is it a bag, box, tin, piece or kg?"), ("type", "subcategory", "Which subcategory?")),
    "create_supplier": (("name", "name", "What is the supplier's name?"), ("place", "place", "Which place?")),
    "create_broker": (("name", "name", "What is the broker's name?"),),
    "create_category": (("name", "name", "What is the category called?"),),
    "create_subcategory": (("category", "category", "Which category?"), ("name", "name", "What is the subcategory called?")),
    "edit_supplier": (("supplier", "supplier", "Which supplier?"),),
    "edit_broker": (("broker", "broker", "Which broker?"),),
    "edit_item": (("item", "item", "Which item?"),),
    "receive_goods": (("bill", "bill number or supplier", "Which bill? Give its number or the supplier."), ("lines", "quantity received of each item", "How much was received?")),
    "report_damage": (("bill", "bill number or supplier", "Which bill? Give its number or the supplier."), ("qty", "damaged quantity", "How much is damaged?"), ("reason", "reason", "What is wrong with it?")),
    "tell_owner": (("message", "what to say", "What should I tell the owner?"),),
    "supplier_payment": (("bill", "bill number or supplier", "Which bill? Give its number or the supplier."), ("amount", "amount paid", "How much was paid?")),
    "edit_purchase": (("bill", "bill number or supplier", "Which bill? Give its number or the supplier."),),
    "cancel_purchase": (("bill", "bill number or supplier", "Which bill? Give its number or the supplier."), ("reason", "reason", "Why is it cancelled?")),
    "delete_item": (("item", "item", "Which item?"),),
    "delete_supplier": (("supplier", "supplier", "Which supplier?"),),
    "delete_broker": (("broker", "broker", "Which broker?"),),
    "delete_category": (("category", "category", "Which category?"),),
}


def _said(field: str, v: dict) -> bool:
    if field == "lines":
        return bool(v.get("lines") or v.get("all_received") or any(k.startswith("got:") for k in v))
    if field == "amount" and v.get("full"):
        return True
    return v.get(field) not in (None, "")


def missing(action: str, values: dict) -> list[tuple[str, str]]:
    """[(field, question)] for everything nobody said yet."""
    return [(f, q) for f, _name, q in MUST.get(action, ()) if not _said(f, values)]


def words(action: str) -> str:
    return ", ".join(name for _f, name, _q in MUST.get(action, ()))
