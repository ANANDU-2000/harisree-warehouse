"""Old local SQLite files must gain catalog_items.updated_at (create_all never ALTERs)."""

from sqlalchemy import create_engine, inspect

from app import sqlite_bootstrap as sb


def test_legacy_catalog_items_gets_updated_at_and_is_idempotent():
    eng = create_engine("sqlite://")
    with eng.begin() as conn:
        conn.exec_driver_sql("CREATE TABLE catalog_items (id TEXT PRIMARY KEY, name TEXT)")
        sb._ensure_catalog_items_updated_at(conn)
        sb._ensure_catalog_items_updated_at(conn)  # second run must not fail
        cols = {c["name"] for c in inspect(conn).get_columns("catalog_items")}
    assert "updated_at" in cols
