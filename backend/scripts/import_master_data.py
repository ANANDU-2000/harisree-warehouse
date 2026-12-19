"""
One-off import of the client's master data (Tally exports) into the live DB.

  Products list.xlsx  -> item_categories + catalog_items  (same rules as POST /catalog-items)
  Customer List.csv   -> suppliers                         (no customers table exists)

Dry-run by default (everything in one transaction, rolled back). `--apply` commits.
Re-runnable: rows that already exist are skipped. Opening stock stays 0.

  cd backend
  .venv\\Scripts\\python -I scripts/import_master_data.py --products P.xlsx --customers C.csv [--apply]
"""

from __future__ import annotations

import argparse
import csv
import io
import os
import re
import sys
import uuid
from collections import Counter, defaultdict
from decimal import Decimal, InvalidOperation
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import create_engine, func, select  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.models.catalog import CatalogItem, CategoryType, ItemCategory  # noqa: E402
from app.models.contacts import Supplier  # noqa: E402

SKIP_PRODUCT_NAMES = {"FRIEGHT"}  # a freight ledger, not a product
JUNK_CATEGORY = re.compile(r"_X[0-9A-F]{4}_", re.I)  # Tally export artefact
FALLBACK_CATEGORY = "Uncategorised"
GST_RE = re.compile(r"^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$")
KG_RE = re.compile(r"(\d+(?:\.\d+)?)\s*kgs?\b", re.I)
EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")


def norm(s: str) -> str:
    return " ".join((s or "").lower().split())


def clean(s) -> str:
    return " ".join(str(s if s is not None else "").split())


def sync_url() -> str:
    raw = (os.getenv("DATABASE_URL") or "").strip()
    if not raw:
        from app.config import get_settings

        raw = get_settings().database_url
    raw = raw.replace("sqlite+aiosqlite", "sqlite")
    return raw.replace("postgresql+asyncpg://", "postgresql+psycopg2://").replace(
        "postgres+asyncpg://", "postgresql+psycopg2://"
    )


# ----------------------------------------------------------------------------- products


def read_products(path: Path) -> list[dict]:
    import openpyxl

    ws = openpyxl.load_workbook(path, data_only=True).active
    rows = list(ws.iter_rows(values_only=True))
    hdr = next(i for i, r in enumerate(rows) if r and clean(r[0]).lower() == "name")
    cols = {clean(c).lower(): i for i, c in enumerate(rows[hdr]) if c}
    out = []
    for r in rows[hdr + 1 :]:
        if not r or not clean(r[0]):
            continue
        out.append(
            {
                "name": clean(r[cols["name"]]),
                "code": clean(r[cols["code"]]),
                "category": clean(r[cols["category"]]),
                "hsn": clean(r[cols["hsn code"]]),
                "tax": r[cols["tax rate"]],
                "unit": clean(r[cols["unit"]]).upper(),
                "rate": r[cols["purchase rate"]],
            }
        )
    return out


def num(v) -> Decimal | None:
    if v in (None, ""):
        return None
    try:
        d = Decimal(str(v).strip().replace(",", ""))
    except InvalidOperation:
        return None
    return d


def hsn_text(v: str) -> str | None:
    v = clean(v)
    if not v:
        return None
    if re.fullmatch(r"\d+\.0+", v):
        v = v.split(".")[0]
    return v[:32]


def map_product(p: dict, flags: dict) -> dict | None:
    name = p["name"]
    if name.upper() in SKIP_PRODUCT_NAMES:
        flags["skipped_non_product"].append(name)
        return None
    cat = p["category"]
    if not cat or JUNK_CATEGORY.search(cat):
        flags["junk_category_items"].append(name)
        cat = FALLBACK_CATEGORY
    unit_raw = p["unit"]
    kg_m = KG_RE.search(name)
    kg = Decimal(kg_m.group(1)) if kg_m else None
    rate = num(p["rate"])
    if rate is not None and rate <= 0:
        rate = None
    if rate is None:
        flags["no_rate"].append(name)
    if unit_raw in ("KGS", "KG."):
        unit, per_bag = "kg", None
    elif unit_raw in ("PCS", "PIECES"):
        unit, per_bag = "piece", None
    elif unit_raw in ("BAG", "KG-BAG"):
        if kg:
            unit, per_bag = "bag", kg
            if rate is not None and unit_raw == "KG-BAG":
                rate = (rate * kg).quantize(Decimal("0.01"))  # Tally prices KG-BAG per kg
        else:
            unit, per_bag = "kg", None  # app requires kg/bag for bags; stock it loose
            flags["bag_without_kg"].append(f"{name} ({unit_raw})")
            if unit_raw == "BAG":  # that rate is per bag, which cannot be used as a per-kg cost
                if rate is not None:
                    flags["rate_dropped_bag_without_kg"].append(f"{name}: {rate}")
                rate = None
    else:
        unit, per_bag = "kg", None
        flags["unknown_unit"].append(f"{name} ({unit_raw})")
    tax = num(p["tax"])
    code = re.sub(r"\s+", "", p["code"].upper()) or None
    return {
        "name": name[:512],
        "category": cat[:255],
        "unit": unit,
        "per_bag": per_bag,
        "rate": rate,
        "tax": tax,
        "hsn": hsn_text(p["hsn"]),
        "code": code[:64] if code else None,
    }


def import_products(db: Session, bid: uuid.UUID, path: Path, report: list[str]) -> dict:
    from app.routers.catalog import _apply_canonical_unit_profile

    flags: dict[str, list] = defaultdict(list)
    mapped = [m for m in (map_product(p, flags) for p in read_products(path)) if m]

    cats: dict[str, ItemCategory] = {
        norm(c.name): c for c in db.execute(select(ItemCategory).where(ItemCategory.business_id == bid)).scalars()
    }
    existing_codes = {
        (c or "").upper() for (c,) in db.execute(select(CatalogItem.item_code).where(CatalogItem.business_id == bid))
    }
    existing_barcodes = {
        b for (b,) in db.execute(select(CatalogItem.barcode).where(CatalogItem.business_id == bid)) if b
    }
    existing_names = {
        (cid, norm(n))
        for cid, n in db.execute(
            select(CatalogItem.category_id, CatalogItem.name).where(
                CatalogItem.business_id == bid, CatalogItem.deleted_at.is_(None)
            )
        )
    }
    next_n = max(
        [int(m.group(1)) for c in existing_codes if (m := re.fullmatch(r"ITM-(\d+)", c))] or [0]
    )
    made_cats = inserted = skipped = 0
    seen_codes: set[str] = set()
    seen_names: set[tuple[str, str]] = set()
    for m in mapped:
        key = norm(m["category"])
        cat = cats.get(key)
        if cat is None:
            cat = ItemCategory(business_id=bid, name=m["category"], is_perishable=False)
            db.add(cat)
            db.flush()
            db.add(CategoryType(category_id=cat.id, name="General"))
            db.flush()
            cats[key] = cat
            made_cats += 1
        gen = db.execute(
            select(CategoryType.id).where(CategoryType.category_id == cat.id, func.lower(CategoryType.name) == "general")
        ).scalar_one_or_none()
        if gen is None:
            ct = CategoryType(category_id=cat.id, name="General")
            db.add(ct)
            db.flush()
            gen = ct.id
        nk = (str(cat.id), norm(m["name"]))
        if (cat.id, norm(m["name"])) in existing_names or nk in seen_names:
            skipped += 1
            flags["already_present_or_duplicate"].append(m["name"])
            continue
        code = m["code"]
        if code and (code in existing_codes or code in seen_codes or code in existing_barcodes):
            flags["code_clash_regenerated"].append(f"{m['name']} ({code})")
            code = None
        if not code:
            next_n += 1
            code = f"ITM-{next_n:04d}"
        seen_codes.add(code)
        seen_names.add(nk)
        i = CatalogItem(
            business_id=bid,
            category_id=cat.id,
            type_id=gen,
            name=m["name"],
            default_unit=m["unit"],
            default_kg_per_bag=m["per_bag"] if m["unit"] in ("bag", "piece") else None,
            default_purchase_unit=m["unit"],
            hsn_code=m["hsn"],
            item_code=code,
            barcode=code,
            tax_percent=m["tax"],
            default_landing_cost=m["rate"],
        )
        _apply_canonical_unit_profile(i, m["unit"])
        db.add(i)
        inserted += 1  # unit fields come from the canonical profile only (the name-guessing resolver is skipped)
    db.flush()
    report.append(
        f"PRODUCTS: file rows={len(mapped) + len(flags['skipped_non_product'])} mapped={len(mapped)} "
        f"inserted={inserted} skipped_existing={skipped} new_categories={made_cats}"
    )
    for k, v in flags.items():
        report.append(f"  {k}: {len(v)}")
        for x in v[:40]:
            report.append(f"    - {x}")
    unit_mix = Counter(m["unit"] for m in mapped)
    report.append(f"  units: {dict(unit_mix)}")
    return {"inserted": inserted}


# --------------------------------------------------------------------------- suppliers


def read_customers(path: Path) -> list[dict]:
    text = path.read_text(encoding="utf-8-sig")
    text = text.replace('NO.80/1,"B" BLOCK', 'NO.80/1,""B"" BLOCK')  # stray quote in the Tally export
    rows = [r for r in csv.reader(io.StringIO(text, newline="")) if r]
    hdr = [clean(h) for h in rows[0]]
    bad = [i for i, r in enumerate(rows[1:], 2) if len(r) != len(hdr)]
    if bad:
        raise SystemExit(f"customer CSV has malformed rows at record numbers {bad[:10]}; fix the file first")
    return [dict(zip(hdr, r)) for r in rows[1:]]


def phone_kind(raw: str) -> str | None:
    d = re.sub(r"\D", "", raw)
    if len(d) == 12 and d.startswith("91"):
        d = d[2:]
    if len(d) == 11 and d.startswith("0"):
        d = d[1:]
    return d if len(d) == 10 and d[0] in "6789" else None


def map_customer(rec: dict, flags: dict) -> dict | None:
    name = clean(rec.get("Name"))
    if not name:
        flags["blank_name"].append("(row)")
        return None
    notes: list[str] = []
    gst_raw = clean(rec.get("GSTIN")).upper().replace(" ", "")
    gst = None
    if gst_raw:
        if GST_RE.match(gst_raw):
            gst = gst_raw
        else:
            notes.append(f"GSTIN as in Tally (invalid): {gst_raw}")
            flags["invalid_gst"].append(f"{name}: {gst_raw}")
    parts = [clean(p) for p in re.split(r"[,;/\n]+", rec.get("PhoneNumbers") or "")]
    parts = [p for p in parts if re.sub(r"\D", "", p)]
    mobiles = [phone_kind(p) for p in parts]
    mob = [m for m in mobiles if m]
    if mob:
        phone = mob[0]
        extra = [p for p, m in zip(parts, mobiles) if m != phone]
    elif parts:
        phone = parts[0][:32]
        extra = parts[1:]
        flags["no_valid_mobile"].append(name)
    else:
        phone, extra = None, []
    if extra:
        notes.append("Other phones: " + ", ".join(dict.fromkeys(extra)))
    emails = list(dict.fromkeys(EMAIL_RE.findall(rec.get("Emails") or "")))
    if emails:
        notes.append("Email: " + ", ".join(emails))
    addr_lines = [clean(x) for x in (rec.get("Address") or "").splitlines()]
    address = ", ".join(x for x in addr_lines if x) or None
    return {
        "name": name[:255],
        "gst": gst,
        "phone": phone,
        "address": address,
        "notes": " | ".join(notes) or None,
    }


def import_suppliers(db: Session, bid: uuid.UUID, path: Path, report: list[str]) -> dict:
    flags: dict[str, list] = defaultdict(list)
    recs = [m for m in (map_customer(r, flags) for r in read_customers(path)) if m]
    existing = [
        (norm(n), re.sub(r"\D", "", p or "")[-10:])
        for n, p in db.execute(select(Supplier.name, Supplier.phone).where(Supplier.business_id == bid))
    ]
    have = set(existing)
    gst_seen: dict[str, list[str]] = defaultdict(list)
    inserted = skipped = 0
    for m in recs:
        key = (norm(m["name"]), re.sub(r"\D", "", m["phone"] or "")[-10:])
        if key in have:
            skipped += 1
            flags["already_present_or_duplicate"].append(m["name"])
            continue
        have.add(key)
        if m["gst"]:
            gst_seen[m["gst"]].append(m["name"])
        db.add(
            Supplier(
                business_id=bid,
                name=m["name"],
                phone=m["phone"],
                gst_number=m["gst"],
                address=m["address"],
                notes=m["notes"],
            )
        )
        inserted += 1
    db.flush()
    for g, names in gst_seen.items():
        if len(names) > 1:
            flags["same_gst_different_names"].append(" / ".join(names))
    named = Counter(norm(m["name"]) for m in recs)
    for n, c in named.items():
        if c > 1:
            flags["same_name_repeated_in_file"].append(f"{n} x{c}")
    report.append(f"SUPPLIERS (from Customer List): file records={len(recs)} inserted={inserted} skipped_existing={skipped}")
    for k, v in flags.items():
        report.append(f"  {k}: {len(v)}")
        for x in v[:60]:
            report.append(f"    - {x}")
    return {"inserted": inserted}


# ------------------------------------------------------------------------------- main


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--products", type=Path)
    ap.add_argument("--customers", type=Path)
    ap.add_argument("--business-id")
    ap.add_argument("--apply", action="store_true", help="commit (default: dry run, rolled back)")
    ap.add_argument("--report", type=Path)
    a = ap.parse_args()
    engine = create_engine(sync_url(), future=True)
    report: list[str] = []
    with Session(engine) as db:
        if a.business_id:
            bid = uuid.UUID(a.business_id)
        else:
            from app.models.business import Business

            ids = list(db.execute(select(Business.id)).scalars())
            if len(ids) != 1:
                raise SystemExit(f"expected exactly 1 business, found {len(ids)}; pass --business-id")
            bid = ids[0]
        report.append(f"MODE: {'APPLY' if a.apply else 'DRY-RUN (rolled back)'}  business={bid}")
        try:
            if a.products:
                import_products(db, bid, a.products, report)
            if a.customers:
                import_suppliers(db, bid, a.customers, report)
            if a.apply:
                db.commit()
            else:
                db.rollback()
        except Exception:
            db.rollback()
            raise
        n_items = db.execute(select(func.count()).select_from(CatalogItem).where(CatalogItem.business_id == bid)).scalar_one()
        n_sup = db.execute(select(func.count()).select_from(Supplier).where(Supplier.business_id == bid)).scalar_one()
        n_cat = db.execute(select(func.count()).select_from(ItemCategory).where(ItemCategory.business_id == bid)).scalar_one()
        report.append(f"DB NOW: items={n_items} suppliers={n_sup} categories={n_cat}")
    text = "\n".join(report)
    print(text)
    if a.report:
        a.report.write_text(text, encoding="utf-8")


if __name__ == "__main__":
    main()
