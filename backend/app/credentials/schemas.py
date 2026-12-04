from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class CredentialOfferCreateRequest(BaseModel):
    cred_def_id: str
    worker_reference: str = Field(min_length=2, max_length=120)
    claims: dict[str, Any]
    supporting_evidence_ref: str | None = Field(default=None, max_length=500)
    valid_days: int | None = Field(default=365, ge=1, le=3650)
    connection_id: str | None = None
    use_credo: bool = True


class BulkCredentialOfferRequest(BaseModel):
    cred_def_id: str
    items: list[CredentialOfferCreateRequest] = Field(min_length=1, max_length=100)


class CredentialOfferAcceptRequest(BaseModel):
    claims: dict[str, Any]


class CredentialIssuanceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    organisation_id: str
    issuer_user_id: str
    cred_def_id: str
    schema_id: str
    credential_type: str
    worker_reference: str
    supporting_evidence_ref: str | None
    status: str
    co_attestation_required: bool
    co_attested_by_org_id: str | None
    revocation_index: int | None
    offer_signature: str
    credo_exchange_id: str | None = None
    credo_thread_id: str | None = None
    credo_state: str | None = None
    rev_reg_id: str | None = None
    revocation_state: str | None = None
    revoked_at: datetime | None = None
    revocation_reason: str | None = None
    expires_at: datetime | None
    created_at: datetime
    issued_at: datetime | None


class CredentialOfferEnvelopeResponse(BaseModel):
    issuance: CredentialIssuanceResponse
    qr_invitation: dict[str, Any]
    signed_credential_preview: dict[str, Any]
