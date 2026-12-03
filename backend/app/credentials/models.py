import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class CredentialIssuance(Base):
    __tablename__ = "credential_issuances"

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid.uuid4())
    )
    organisation_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organisations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    issuer_user_id: Mapped[str] = mapped_column(String(36), nullable=False)
    cred_def_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("credential_definitions.id", ondelete="CASCADE"), nullable=False
    )
    schema_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("credential_schemas.id", ondelete="CASCADE"), nullable=False
    )
    credential_type: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    worker_reference: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    supporting_evidence_ref: Mapped[str | None] = mapped_column(String(500), nullable=True)
    status: Mapped[str] = mapped_column(String(40), nullable=False, default="offered")
    co_attestation_required: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    co_attested_by_org_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    revocation_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    offer_signature: Mapped[str] = mapped_column(Text, nullable=False)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    issued_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
