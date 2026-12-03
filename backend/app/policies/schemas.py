from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.core.enums import CredentialType


class PredicateRule(BaseModel):
    attribute: str = Field(min_length=1, max_length=100)
    operator: Literal[">=", "<=", ">", "<"]
    value: float


class PolicyCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    credential_type: CredentialType
    min_issuer_tier: int = Field(default=3, ge=1, le=3)
    max_chain_depth: int = Field(default=3, ge=1, le=3)
    co_attestation_required: bool = False
    revocation_mechanism: Literal["accumulator", "status_list"] = "accumulator"
    max_bundle_age_hours: int = Field(default=168, ge=1, le=8760)
    stale_behavior: Literal["reject", "flag", "accept"] = "flag"
    required_attributes: list[str] = Field(default_factory=list)
    required_predicates: list[PredicateRule] = Field(default_factory=list)
    accepted_issuer_categories: list[str] = Field(default_factory=list)


class PolicyUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    min_issuer_tier: int | None = Field(default=None, ge=1, le=3)
    max_chain_depth: int | None = Field(default=None, ge=1, le=3)
    co_attestation_required: bool | None = None
    revocation_mechanism: Literal["accumulator", "status_list"] | None = None
    max_bundle_age_hours: int | None = Field(default=None, ge=1, le=8760)
    stale_behavior: Literal["reject", "flag", "accept"] | None = None
    required_attributes: list[str] | None = None
    required_predicates: list[PredicateRule] | None = None
    accepted_issuer_categories: list[str] | None = None
    is_active: bool | None = None


class PolicyResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    organisation_id: str | None
    credential_type: str
    min_issuer_tier: int
    max_chain_depth: int
    co_attestation_required: bool
    revocation_mechanism: str
    max_bundle_age_hours: int
    stale_behavior: str
    required_attributes: list[str]
    required_predicates: list[dict]
    accepted_issuer_categories: list[str]
    is_active: bool
    created_at: datetime
