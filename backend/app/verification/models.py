import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class ProofRequest(Base):
    __tablename__ = "proof_requests"

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid.uuid4())
    )
    verifier_user_id: Mapped[str] = mapped_column(String(36), nullable=False)
    verifier_org_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    policy_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("verification_policies.id", ondelete="CASCADE"), nullable=False
    )
    nonce: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    purpose: Mapped[str | None] = mapped_column(String(300), nullable=True)
    used: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    credo_exchange_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    credo_state: Mapped[str | None] = mapped_column(String(40), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class VerificationRecord(Base):
    __tablename__ = "verification_records"

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid.uuid4())
    )
    proof_request_id: Mapped[str] = mapped_column(String(36), nullable=False)
    verifier_user_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    verifier_org_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    policy_id: Mapped[str] = mapped_column(String(36), nullable=False)
    credential_type: Mapped[str] = mapped_column(String(50), nullable=False)
    outcome: Mapped[str] = mapped_column(String(20), nullable=False)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    mode: Mapped[str] = mapped_column(String(20), nullable=False, default="online")
    verified_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
