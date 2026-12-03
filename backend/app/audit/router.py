from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select

from app.audit.models import AuditLog
from app.audit.service import verify_audit_chain
from app.auth.dependencies import CurrentUserDep, DbDep, require_roles
from app.core.enums import UserRole
from app.users.models import User

router = APIRouter(prefix="/audit", tags=["Audit Logging"])

GovernanceAdminDep = Annotated[User, Depends(require_roles(UserRole.GOVERNANCE_ADMIN))]


class AuditLogResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    sequence_number: int
    actor_user_id: str | None
    actor_org_id: str | None
    action: str
    credential_type: str | None
    reference_id: str | None
    result: str
    policy_id: str | None
    prev_hash: str
    record_hash: str
    created_at: datetime


@router.get("", response_model=list[AuditLogResponse])
def list_audit_logs(current_user: CurrentUserDep, db: DbDep) -> list[AuditLog]:
    if current_user.role == UserRole.GOVERNANCE_ADMIN.value:
        return list(
            db.scalars(select(AuditLog).order_by(AuditLog.sequence_number.desc()).limit(200))
        )
    if not current_user.organisation_id:
        return []
    return list(
        db.scalars(
            select(AuditLog)
            .where(AuditLog.actor_org_id == current_user.organisation_id)
            .order_by(AuditLog.sequence_number.desc())
            .limit(200)
        )
    )


@router.get("/verify")
def verify_audit_integrity(admin_user: GovernanceAdminDep, db: DbDep) -> dict:
    _ = admin_user
    return verify_audit_chain(db)
