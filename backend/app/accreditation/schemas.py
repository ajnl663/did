from datetime import datetime
from pydantic import BaseModel, ConfigDict, Field

from app.core.enums import CredentialType


class RootAuthorityInitRequest(BaseModel):
    name: str = Field(default="DIDWORK Root Governance Authority", min_length=2, max_length=200)
    description: str | None = Field(
        default="Pinned root of trust for the DIDWORK tiered issuer hierarchy"
    )


class RootAuthorityResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    org_type: str
    tier: int | None
    status: str
    public_key: str | None
    description: str | None


class AccreditationCreateRequest(BaseModel):
    child_org_id: str
    permitted_credential_types: list[CredentialType] = Field(min_length=1)
    can_delegate: bool = False
    co_attestation_required: bool = False
    valid_days: int = Field(default=365, ge=1, le=3650)


class AccreditationRevokeRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class AccreditationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    parent_org_id: str
    child_org_id: str
    accreditation_tier: int
    permitted_credential_types: list[str]
    can_delegate: bool
    co_attestation_required: bool
    valid_from: datetime
    valid_until: datetime
    status: str
    parent_public_key: str
    signature: str
    revoked_at: datetime | None
    revocation_reason: str | None
    created_at: datetime


class TrustChainLink(BaseModel):
    accreditation_id: str
    parent_org_id: str
    parent_name: str
    child_org_id: str
    child_name: str
    accreditation_tier: int
    permitted_credential_types: list[str]
    can_delegate: bool
    co_attestation_required: bool
    valid_until: datetime
    signature_valid: bool


class TrustChainResponse(BaseModel):
    valid: bool
    organisation_id: str
    organisation_name: str
    tier: int | None
    depth: int
    effective_credential_types: list[str]
    co_attestation_required: bool
    chain: list[TrustChainLink]
    reason: str | None = None
