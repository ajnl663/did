from datetime import datetime
from pydantic import BaseModel, ConfigDict, Field


class CredentialDefinitionCreateRequest(BaseModel):
    schema_id: str
    tag: str = Field(default="default", min_length=1, max_length=80)
    support_revocation: bool = True
    ledger_cred_def_id: str | None = None
    publish_to_ledger: bool = False
    max_cred_num: int = Field(default=100, ge=5, le=10000)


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
    rev_reg_id: str | None = None
    status: str
    created_at: datetime
