from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from app.audit.service import record_audit_event
from app.auth.dependencies import CurrentUserDep, DbDep, require_roles
from app.core.enums import UserRole
from app.core.identity_client import IdentityServiceClient, IdentityServiceError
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

    if issuance.status == "revoked":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Credential is already revoked",
        )

    ledger_revoked = False
    if issuance.rev_reg_id and issuance.revocation_index is not None:
        try:
            IdentityServiceClient().revoke_anoncreds(
                rev_reg_id=issuance.rev_reg_id,
                revocation_indexes=[issuance.revocation_index],
            )
            ledger_revoked = True
        except IdentityServiceError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    issuance.status = "revoked"
    issuance.revocation_state = "revoked"
    issuance.revoked_at = datetime.now(timezone.utc)
    issuance.revocation_reason = payload.reason
    status_list = rebuild_issuer_status_list(db, issuance.organisation_id)
    record_audit_event(
        db,
        actor_user_id=revoker.id,
        actor_org_id=revoker.organisation_id,
        action="credential_revoked",
        credential_type=issuance.credential_type,
        reference_id=issuance.id,
        result="revoked_ledger" if ledger_revoked else "revoked_status_list",
    )
    db.commit()
    return {
        "credential_id": issuance.id,
        "status": issuance.status,
        "revocation_state": issuance.revocation_state,
        "ledger_revoked": ledger_revoked,
        "rev_reg_id": issuance.rev_reg_id,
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
