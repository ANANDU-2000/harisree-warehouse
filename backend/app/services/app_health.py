"""App health for the owner: faults of the app and the server, the last backup and the last update.

A fault is kept as its kind and its place in the code. What people typed, names, amounts, phone numbers and keys never
come here: words in quotes, numbers and addresses are taken out of an app message, and of a server fault only the
type and the place are kept.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import traceback
import uuid
from collections import deque
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Business
from app.models.app_error import AppError
from app.models.owner_ops import BackupLog

ROOT = Path(__file__).resolve().parents[3]
UPDATE_FILE = ROOT / "logs" / "update.json"  # written by deploy/windows/update.ps1
KEEP_DAYS, KEEP_KINDS = 30, 500

_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.I)
_PLAIN = [
    (re.compile(r"https?://[^\s)]+"), "…"),
    (re.compile(r"\S+@\S+"), "…"),
    (re.compile(r"\"[^\"]*\"?|“[^”]*”?|`[^`]*`?"), "…"),
    (re.compile(r"(?<!reading )(?<!property )'[^']*'"), "…"),
    (re.compile(r"[₹$]?\d[\d,.:]*"), "#"),
    (re.compile(r"[^\x20-\x7e…]+"), "…"),  # a name in Malayalam
]


def plain(message: str) -> str:
    """An app message without anything a person typed."""
    out = message[:1000]
    for find, put in _PLAIN:
        out = find.sub(put, out)
    return " ".join(out.split())[:300] or "Unknown fault"


def page_of(path: str) -> str:
    """The page without its ids, search words or shop data."""
    p = _UUID.sub(":id", path.split("?")[0].split("#")[0])
    return "/".join(x if re.fullmatch(r":id|[a-z][a-z_-]*|v1", x) or not x else ":id" for x in p.split("/"))[:200]


_PLACE = re.compile(r"((?:assets|src)/[\w./-]+?\.(?:js|ts|tsx)):(\d+):(\d+)")


def places(stack: str) -> str:
    """Of a stack only the places in our own code."""
    return "\n".join(f"{f}:{a}:{b}" for f, a, b in _PLACE.findall(stack[:8000])[:12])


def _aware(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


async def record(db: AsyncSession, *, kind: str, message: str, page: str | None = None, detail: str | None = None, version: str | None = None,
                 role: str | None = None, business_id: uuid.UUID | None = None, times: int = 1) -> bool:
    """True = new, or back after it was marked fixed."""
    now = datetime.now(timezone.utc)
    # a new version moves the code: the same fault is known by its words and page, not by its place in a file
    mark = hashlib.sha256(f"{kind}|{business_id or ''}|{message}|{page or ''}".encode()).hexdigest()
    for _ in range(2):
        row = (await db.execute(select(AppError).where(AppError.fingerprint == mark))).scalar_one_or_none()
        if row is not None:
            back = row.fixed_at is not None
            row.times, row.last_at, row.fixed_at = row.times + times, now, None
            row.version, row.detail, row.role = version or row.version, detail or row.detail, role or row.role
            await db.commit()
            return back
        db.add(AppError(business_id=business_id, fingerprint=mark, kind=kind, message=message[:300], page=page, detail=detail, version=version, role=role, times=times, first_at=now, last_at=now))
        try:
            await db.commit()
            return True
        except IntegrityError:
            await db.rollback()
    return False


class FaultCatcher(logging.Handler):
    """Every fault the server writes to its log is also kept for App health. Only its type and place, never its text."""

    def __init__(self) -> None:
        super().__init__(level=logging.WARNING)
        self.waiting: deque[dict[str, Any]] = deque(maxlen=200)

    def emit(self, record: logging.LogRecord) -> None:
        try:
            if not record.exc_info or not record.exc_info[1] or record.name == __name__:
                return
            e = record.exc_info[1]
            if type(e).__name__ in ("IntegrityError", "CancelledError"):  # answered with "already there"; a normal stop
                return
            ours = [f for f in traceback.extract_tb(e.__traceback__) if "site-packages" not in f.filename and "app" in Path(f.filename).parts]
            at = ours[-1] if ours else None
            place = f"{Path(at.filename).name}, {at.name}" if at else record.name
            path = next((a for a in (record.args if isinstance(record.args, tuple) else ()) if isinstance(a, str) and a.startswith("/")), None)
            self.waiting.append({
                "message": f"{type(e).__name__} in {place}"[:300], "page": page_of(path) if path else None,
                "detail": "\n".join(f"{Path(f.filename).name}:{f.lineno} {f.name}" for f in ours[-12:]),
            })
        except Exception:  # noqa: BLE001 - the log itself must never fail
            pass


catcher = FaultCatcher()


async def keep_faults(db: AsyncSession) -> int:
    """Writes what the catcher holds. If the database is away it waits for the next time."""
    got: dict[tuple, dict[str, Any]] = {}
    while catcher.waiting:
        f = catcher.waiting.popleft()
        got.setdefault((f["message"], f["page"]), {**f, "times": 0})["times"] += 1
    new = 0
    for f in got.values():
        try:
            new += await record(db, kind="server", version=(last_update() or {}).get("version"), **f)
        except Exception:  # noqa: BLE001
            await db.rollback()
            catcher.waiting.extend([{k: v for k, v in f.items() if k != "times"}] * min(f["times"], 5))
            return new
    return new


async def tidy(db: AsyncSession) -> None:
    await db.execute(delete(AppError).where(AppError.last_at < datetime.now(timezone.utc) - timedelta(days=KEEP_DAYS)))
    old = (await db.execute(select(AppError.id).order_by(AppError.last_at.desc()).offset(KEEP_KINDS))).scalars().all()
    if old:
        await db.execute(delete(AppError).where(AppError.id.in_(old)))
    await db.commit()


def last_update() -> dict[str, Any] | None:
    """{ok, version, at, step} of the last automatic update, or None on a computer that never had one."""
    try:
        d = json.loads(UPDATE_FILE.read_text(encoding="utf-8-sig"))
        return {"ok": bool(d.get("ok")), "version": str(d.get("version") or "")[:12] or None, "at": str(d.get("at") or "")[:40] or None, "step": str(d.get("step") or "")[:80] or None}
    except (OSError, ValueError, AttributeError):
        return None


async def warn_owner(db: AsyncSession, new_faults: int) -> int:
    """One alert a day for server faults, one for each failed update or backup."""
    from app.services import notification_emitter as N

    up, told = last_update(), 0
    since = datetime.now(timezone.utc) - timedelta(days=1)
    bad = {b.business_id: b for b in (await db.execute(select(BackupLog).where(BackupLog.created_at > since).order_by(BackupLog.created_at))).scalars()}  # the newest one of each shop
    bad = {k: b for k, b in bad.items() if b.status != "success"}
    if not new_faults and not bad and not (up and not up["ok"]):
        return 0
    for bid in (await db.execute(select(Business.id))).scalars().all():
        owners = await N.recipient_user_ids_for_business(db, bid, target_roles=["owner"])
        say: dict[str, Any] = {"business_id": bid, "user_ids": owners, "kind": "app_problem", "priority": N.PRIORITY_HIGH, "category": N.CATEGORY_SYSTEM, "action_route": "/settings/app-health"}
        if new_faults:
            told += await N.emit_notification(db, title="The app had a problem", body="The work goes on. Open App health to see it.", say={"en": "The app had a problem. The work goes on.", "ml": "ആപ്പിൽ ഒരു പ്രശ്നം ഉണ്ടായി. പണി തുടരാം."}, dedupe_key=f"app_problem:{datetime.now(timezone.utc):%Y-%m-%d}", **say)
        if up and not up["ok"]:
            told += await N.emit_notification(db, title="The last update did not go through", body="The old version keeps running. Nothing is lost.", say={"en": "The last update did not go through. The old version keeps running.", "ml": "അവസാനത്തെ അപ്ഡേറ്റ് നടന്നില്ല. പഴയത് തന്നെ പ്രവർത്തിക്കുന്നു."}, dedupe_key=f"app_update:{up['at']}", **say)
        if bid in bad:
            told += await N.emit_notification(db, title="The backup did not work", body="Open App health. Make a backup by hand in Settings, Data.", say={"en": "The backup did not work.", "ml": "ബാക്കപ്പ് നടന്നില്ല."}, dedupe_key=f"app_backup:{bad[bid].id}", **say)
    await db.commit()
    return told


async def view(db: AsyncSession, business_id: uuid.UUID) -> dict[str, Any]:
    rows = (await db.execute(select(AppError).where((AppError.business_id == business_id) | (AppError.business_id.is_(None))).order_by(AppError.last_at.desc()).limit(100))).scalars().all()
    backup = (await db.execute(select(BackupLog).where(BackupLog.business_id == business_id).order_by(BackupLog.created_at.desc()).limit(1))).scalar_one_or_none()
    return {
        "errors": [{
            "id": str(r.id), "kind": r.kind, "message": r.message, "page": r.page, "detail": r.detail, "version": r.version, "role": r.role, "times": r.times,
            "first_at": _aware(r.first_at).isoformat(), "last_at": _aware(r.last_at).isoformat(), "fixed": r.fixed_at is not None,
        } for r in rows],
        "backup": {"ok": backup.status == "success", "at": _aware(backup.created_at).isoformat()} if backup else None,
        "update": last_update(),
        "parts": await parts(db, business_id),
    }


async def parts(db: AsyncSession, business_id: uuid.UUID) -> list[dict[str, Any]]:
    """What must be set up to work."""
    from app.models.owner_ops import WhatsAppDeliveryLog as Log
    from app.services import whatsapp_po_delivery as W
    from app.services.push_sender import alert_keys

    on = await alert_keys(db, business_id) is not None
    out = [{"name": "Phone alerts", "ok": on, "say": "Ready" if on else "Not switched on for this server yet"}]
    if await W.keys(db, business_id) is None:
        return [*out, {"name": "WhatsApp orders", "ok": None, "say": "Not set up. It is optional: Settings, Connections."}]
    last = (await db.execute(select(Log).where(Log.business_id == business_id, Log.status.notin_(("waiting", "sending", "stopped"))).order_by(Log.created_at.desc()).limit(1))).scalar_one_or_none()
    bad = last is not None and last.status == "failed"
    return [*out, {"name": "WhatsApp orders", "ok": not bad, "say": (last.error_message or "The last one failed") if bad else "Ready"}]
