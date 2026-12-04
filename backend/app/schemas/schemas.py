from datetime import datetime
from pydantic import BaseModel, ConfigDict, Field

from app.core.enums import CredentialType


class SchemaCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    version: str = Field(min_length=1, max_length=30, pattern=r"^\d+\.\d+(\.\d+)?$")
    credential_type: CredentialType
    attributes: list[str] = Field(min_length=1)
    ledger_schema_id: str | None = None
    publish_to_ledger: bool = False
    issuer_did: str | None = None


class SchemaResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    version: str
    credential_type: str
    attributes: list[str]
    ledger_schema_id: str | None
    created_at: datetime
