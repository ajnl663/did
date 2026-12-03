import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, Integer, JSON, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class VerificationPolicy(Base):
    __tablename__ = "verification_policies"

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid.uuid4())
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    organisation_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    credential_type: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    min_issuer_tier: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    max_chain_depth: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    co_attestation_required: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    revocation_mechanism: Mapped[str] = mapped_column(
        String(30), nullable=False, default="accumulator"
    )
    max_bundle_age_hours: Mapped[int] = mapped_column(Integer, nullable=False, default=168)
    stale_behavior: Mapped[str] = mapped_column(String(20), nullable=False, default="flag")
    required_attributes: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    required_predicates: Mapped[list[dict]] = mapped_column(JSON, nullable=False, default=list)
    accepted_issuer_categories: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, default=list
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
