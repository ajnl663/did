import uuid
from datetime import datetime, timezone

from sqlalchemy import DateTime, JSON, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class CredentialSchema(Base):
    __tablename__ = "credential_schemas"
    __table_args__ = (UniqueConstraint("name", "version", name="uq_schema_name_version"),)

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid.uuid4())
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    version: Mapped[str] = mapped_column(String(30), nullable=False)
    credential_type: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    attributes: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    ledger_schema_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_by_user_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
