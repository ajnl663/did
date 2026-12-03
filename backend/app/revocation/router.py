from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from app.audit.service import record_audit_event
from app.auth.dependencies import CurrentUserDep, DbDep, require_roles
from app.core.enums import UserRole
from app.credentials.models import CredentialIssuance
from app.revocation.models import SignedStatusList
from app.revocation.service import rebuild_issuer_status_list
from app.users.models import User

router = APIRouter(prefix="/revocation", tags=["Revocation"])

RevokerDep = Annotated[
    User,
    Depends(
        require_roles(
            UserRole.GOVERNANCE_ADMIN,
            UserRole.TIER1_AUTHORITY,
            UserRole.TIER2_ISSUER,
            UserRole.TIER3_ISSUER,
        )
    ),
]


class RevokeCredentialRequest(BaseModel):
    reason: str = Field(default="Revoked by issuer", min_length=2, max_length=300)


class StatusListResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    organisation_id: str
    version: int
    total_entries: int
    encoded_list: str
    signature: str
    issued_at: datetime


@router.post("/credentials/{issuance_id}/revoke")
def revoke_credential(
    issuance_id: str,
    payload: RevokeCredentialRequest,
    revoker: RevokerDep,
    db: DbDep,
) -> dict:
    issuance = db.get(CredentialIssuance, issuance_id)
    if not issuance:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Credential issuance not found"
        )
    if (
        revoker.role != UserRole.GOVERNANCE_ADMIN.value
        and revoker.organisation_id != issuance.organisation_id
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the issuing organisation or governance admin may revoke this credential",
        )

    issuance.status = "revoked"
    status_list = rebuild_issuer_status_list(db, issuance.organisation_id)
    record_audit_event(
        db,
        actor_user_id=revoker.id,
        actor_org_id=revoker.organisation_id,
        action="credential_revoked",
        credential_type=issuance.credential_type,
        reference_id=issuance.id,
        result="revoked",
    )
    db.commit()
    return {
        "credential_id": issuance.id,
        "status": issuance.status,
        "reason": payload.reason,
        "status_list_version": status_list.version if status_list else None,
    }


@router.get("/status-list/{organisation_id}", response_model=StatusListResponse)
def get_latest_status_list(
    organisation_id: str,
    current_user: CurrentUserDep,
    db: DbDep,
) -> SignedStatusList:
    _ = current_user
    sl = db.scalar(
        select(SignedStatusList)
        .where(SignedStatusList.organisation_id == organisation_id)
        .order_by(SignedStatusList.version.desc())
        .limit(1)
    )
    if not sl:
        sl = rebuild_issuer_status_list(db, organisation_id)
        if not sl:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Status list not available for organisation",
            )
        db.commit()
        db.refresh(sl)
    return sl
