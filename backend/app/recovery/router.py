import hashlib
from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from app.audit.service import record_audit_event
from app.auth.dependencies import CurrentUserDep, DbDep, require_roles
from app.core.enums import UserRole
from app.credentials.models import CredentialIssuance
from app.recovery.models import EncryptedWalletBackup, RecoveryRequest
from app.revocation.service import rebuild_issuer_status_list
from app.users.models import User

router = APIRouter(prefix="/recovery", tags=["Wallet Backup & Recovery"])

IssuerOrAdminDep = Annotated[
    User,
    Depends(
        require_roles(
            UserRole.GOVERNANCE_ADMIN,
            UserRole.TIER1_AUTHORITY,
            UserRole.TIER2_ISSUER,
        )
    ),
]


class BackupUploadRequest(BaseModel):
    worker_reference: str = Field(min_length=2, max_length=120)
    encrypted_blob: str = Field(min_length=16)
    ngo_delegate_org_id: str | None = None


class BackupResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    worker_reference: str
    encrypted_blob: str
    checksum_sha256: str
    ngo_delegate_org_id: str | None
    updated_at: datetime


class RecoveryCreateRequest(BaseModel):
    worker_reference: str = Field(min_length=2, max_length=120)
    old_credential_ids: list[str] = Field(default_factory=list)


class RecoveryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    worker_reference: str
    assisting_org_id: str | None
    old_credential_ids: list[str]
    status: str
    created_at: datetime
    completed_at: datetime | None


@router.post("/backups", response_model=BackupResponse, status_code=status.HTTP_201_CREATED)
def upload_encrypted_backup(
    payload: BackupUploadRequest,
    current_user: CurrentUserDep,
    db: DbDep,
) -> EncryptedWalletBackup:
    checksum = hashlib.sha256(payload.encrypted_blob.encode("utf-8")).hexdigest()
    existing = db.scalar(
        select(EncryptedWalletBackup).where(
            EncryptedWalletBackup.worker_reference == payload.worker_reference
        )
    )
    if existing:
        if existing.user_id != current_user.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not authorized to overwrite this wallet backup",
            )
        existing.encrypted_blob = payload.encrypted_blob
        existing.checksum_sha256 = checksum
        existing.ngo_delegate_org_id = payload.ngo_delegate_org_id
        backup = existing
    else:
        backup = EncryptedWalletBackup(
            user_id=current_user.id,
            worker_reference=payload.worker_reference,
            encrypted_blob=payload.encrypted_blob,
            checksum_sha256=checksum,
            ngo_delegate_org_id=payload.ngo_delegate_org_id,
        )
        db.add(backup)

    record_audit_event(
        db,
        actor_user_id=current_user.id,
        actor_org_id=current_user.organisation_id,
        action="wallet_backup_stored",
        reference_id=payload.worker_reference,
        result="stored",
    )
    db.commit()
    db.refresh(backup)
    return backup


@router.get("/backups/{worker_reference}", response_model=BackupResponse)
def get_encrypted_backup(
    worker_reference: str,
    current_user: CurrentUserDep,
    db: DbDep,
) -> EncryptedWalletBackup:
    backup = db.scalar(
        select(EncryptedWalletBackup).where(
            EncryptedWalletBackup.worker_reference == worker_reference
        )
    )
    if not backup:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Encrypted backup not found"
        )
    is_owner = backup.user_id == current_user.id
    is_delegate = (
        backup.ngo_delegate_org_id is not None
        and backup.ngo_delegate_org_id == current_user.organisation_id
    )
    if not is_owner and not is_delegate:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to access this encrypted backup",
        )
    return backup


@router.post("/requests", response_model=RecoveryResponse, status_code=status.HTTP_201_CREATED)
def create_recovery_request(
    payload: RecoveryCreateRequest,
    current_user: CurrentUserDep,
    db: DbDep,
) -> RecoveryRequest:
    req = RecoveryRequest(
        worker_reference=payload.worker_reference,
        requested_by_user_id=current_user.id,
        old_credential_ids=payload.old_credential_ids,
    )
    db.add(req)
    record_audit_event(
        db,
        actor_user_id=current_user.id,
        actor_org_id=current_user.organisation_id,
        action="recovery_requested",
        reference_id=payload.worker_reference,
        result="pending",
    )
    db.commit()
    db.refresh(req)
    return req


@router.post("/requests/{request_id}/complete", response_model=RecoveryResponse)
def complete_recovery_request(
    request_id: str,
    assistant: IssuerOrAdminDep,
    db: DbDep,
) -> RecoveryRequest:
    req = db.get(RecoveryRequest, request_id)
    if not req:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Recovery request not found"
        )
    if req.status != "pending":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Recovery request is already {req.status}",
        )

    affected_orgs: set[str] = set()
    for cred_id in req.old_credential_ids:
        issuance = db.get(CredentialIssuance, cred_id)
        if issuance and issuance.status != "revoked":
            issuance.status = "revoked"
            affected_orgs.add(issuance.organisation_id)

    for org_id in affected_orgs:
        rebuild_issuer_status_list(db, org_id)

    req.status = "completed"
    req.assisting_org_id = assistant.organisation_id
    req.completed_at = datetime.now(timezone.utc)
    record_audit_event(
        db,
        actor_user_id=assistant.id,
        actor_org_id=assistant.organisation_id,
        action="recovery_completed_and_old_credentials_revoked",
        reference_id=req.id,
        result="completed",
    )
    db.commit()
    db.refresh(req)
    return req
