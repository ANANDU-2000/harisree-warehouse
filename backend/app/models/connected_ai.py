import uuid
from datetime import date, datetime, timezone

from sqlalchemy import JSON, Date, DateTime, ForeignKey, Integer, String, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


def _now() -> datetime:
    return datetime.now(timezone.utc)


class ConnectedAI(Base):
    """An AI tool (Claude, ChatGPT) the owner allowed to ask questions and prepare changes. Deleting the row disconnects it."""

    __tablename__ = "connected_ai"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    business_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("businesses.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    used_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    used_count: Mapped[int] = mapped_column(Integer, default=0)


class ConnectedAIKey(Base):
    """A one-time code, an access key or a renewal key of a connected AI tool. Only its hash is kept."""

    __tablename__ = "connected_ai_keys"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    connected_ai_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("connected_ai.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(16))  # code, access, refresh
    key_hash: Mapped[str] = mapped_column(String(64), unique=True)
    data: Mapped[dict] = mapped_column(JSON().with_variant(JSONB, "postgresql"), default=dict)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
