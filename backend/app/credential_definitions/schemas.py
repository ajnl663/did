from datetime import datetime
from pydantic import BaseModel, ConfigDict, Field


class CredentialDefinitionCreateRequest(BaseModel):
    schema_id: str
    tag: str = Field(default="default", min_length=1, max_length=80)
    support_revocation: bool = True
    ledger_cred_def_id: str | None = None


class CredentialDefinitionStatusUpdateRequest(BaseModel):
    status: str = Field(pattern="^(active|revoked)$")


class CredentialDefinitionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    organisation_id: str
    schema_id: str
    tag: str
    support_revocation: bool
    ledger_cred_def_id: str | None
    status: str
    created_at: datetime
