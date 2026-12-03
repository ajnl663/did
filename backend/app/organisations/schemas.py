from datetime import datetime
from pydantic import BaseModel, ConfigDict, EmailStr, Field

from app.core.enums import OrganisationStatus, OrganisationType, UserRole


class OrganisationCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    org_type: OrganisationType
    tier: int | None = Field(default=None, ge=0, le=3)
    description: str | None = Field(default=None, max_length=1000)


class OrganisationStatusUpdateRequest(BaseModel):
    status: OrganisationStatus


class OrganisationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    org_type: str
    tier: int | None
    status: str
    did: str | None
    public_key: str | None
    description: str | None
    created_at: datetime
    updated_at: datetime


class OrganisationDirectoryItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    org_type: str
    tier: int | None
    status: str
    did: str | None


class StaffCreateRequest(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=2, max_length=200)
    password: str = Field(min_length=8, max_length=128)
    role: UserRole
