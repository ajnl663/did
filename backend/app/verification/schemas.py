from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class ProofRequestCreate(BaseModel):
    policy_id: str
    purpose: str | None = Field(default=None, max_length=300)
    expires_in_minutes: int = Field(default=15, ge=1, le=1440)
    connection_id: str | None = None
    create_credo_request: bool = False


class ProofRequestResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    policy_id: str
    credential_type: str
    nonce: str
    purpose: str | None
    required_attributes: list[str]
    required_predicates: list[dict[str, Any]]
    expires_at: datetime
    credo_exchange_id: str | None = None
    credo_state: str | None = None
    qr_payload: dict[str, Any]


class PresentedCredential(BaseModel):
    payload: dict[str, Any]
    signature: str
    disclosed_attributes: dict[str, Any] = Field(default_factory=dict)


class VerifyPresentationRequest(BaseModel):
    proof_request_id: str
    nonce: str
    credentials: list[PresentedCredential] = Field(min_length=1)


class VerificationResultResponse(BaseModel):
    outcome: str
    reason: str | None
    credential_type: str
    policy_id: str
    disclosed_attributes: dict[str, Any]
    predicate_results: list[dict[str, Any]]
    issuer_names: list[str]
    verified_at: datetime


class VerificationHistoryItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    proof_request_id: str
    policy_id: str
    credential_type: str
    outcome: str
    reason: str | None
    mode: str
    verified_at: datetime
