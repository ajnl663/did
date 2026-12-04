from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select

from app.auth.dependencies import CurrentUserDep, DbDep, require_roles
from app.auth.schemas import UserResponse
from app.core.crypto import generate_ed25519_keypair
from app.core.enums import OrganisationStatus, UserRole
from app.core.security import hash_password
from app.organisations.models import Organisation, OrganisationKey
from app.organisations.schemas import (
    OrganisationCreateRequest,
    OrganisationDirectoryItem,
    OrganisationResponse,
    OrganisationStatusUpdateRequest,
    StaffCreateRequest,
)
from app.users.models import User

router = APIRouter(prefix="/organisations", tags=["Organisations"])

GovernanceAdminDep = Annotated[User, Depends(require_roles(UserRole.GOVERNANCE_ADMIN))]

_ROLE_RANK = {
    UserRole.WORKER.value: 0,
    UserRole.VERIFIER.value: 1,
    UserRole.TIER3_ISSUER.value: 2,
    UserRole.TIER2_ISSUER.value: 3,
    UserRole.TIER1_AUTHORITY.value: 4,
    UserRole.GOVERNANCE_ADMIN.value: 5,
}


def _ensure_org_access(current_user: User, org_id: str) -> None:
    if current_user.role == UserRole.GOVERNANCE_ADMIN.value:
        return
    if current_user.organisation_id != org_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cannot access another organisation's private resources",
        )


@router.post("", response_model=OrganisationResponse, status_code=status.HTTP_201_CREATED)
def create_organisation(
    payload: OrganisationCreateRequest,
    current_user: CurrentUserDep,
    db: DbDep,
) -> Organisation:
    existing = db.scalar(select(Organisation).where(Organisation.name == payload.name.strip()))
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Organisation with this name already exists",
        )

    is_admin = current_user.role == UserRole.GOVERNANCE_ADMIN.value
    if not is_admin and current_user.organisation_id is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="User already belongs to an organisation",
        )

    pub_b64, enc_priv = generate_ed25519_keypair()
    org = Organisation(
        name=payload.name.strip(),
        org_type=payload.org_type.value,
        tier=payload.tier,
        status=(
            OrganisationStatus.APPROVED.value
            if is_admin
            else OrganisationStatus.PENDING.value
        ),
        public_key=pub_b64,
        description=payload.description,
    )
    db.add(org)
    db.flush()
    db.add(OrganisationKey(organisation_id=org.id, encrypted_private_key=enc_priv))

    if not is_admin:
        current_user.organisation_id = org.id

    db.commit()
    db.refresh(org)
    return org


@router.get("", response_model=list[OrganisationResponse])
def list_organisations(current_user: CurrentUserDep, db: DbDep) -> list[Organisation]:
    if current_user.role == UserRole.GOVERNANCE_ADMIN.value:
        return list(db.scalars(select(Organisation).order_by(Organisation.created_at.desc())))

    if not current_user.organisation_id:
        return []
    org = db.get(Organisation, current_user.organisation_id)
    return [org] if org else []


@router.get("/directory", response_model=list[OrganisationDirectoryItem])
def list_approved_directory(current_user: CurrentUserDep, db: DbDep) -> list[Organisation]:
    _ = current_user
    return list(
        db.scalars(
            select(Organisation)
            .where(Organisation.status == OrganisationStatus.APPROVED.value)
            .order_by(Organisation.name.asc())
        )
    )


@router.get("/{org_id}", response_model=OrganisationResponse)
def get_organisation(
    org_id: str,
    current_user: CurrentUserDep,
    db: DbDep,
) -> Organisation:
    _ensure_org_access(current_user, org_id)
    org = db.get(Organisation, org_id)
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation not found")
    return org


@router.patch("/{org_id}/status", response_model=OrganisationResponse)
def update_organisation_status(
    org_id: str,
    payload: OrganisationStatusUpdateRequest,
    admin_user: GovernanceAdminDep,
    db: DbDep,
) -> Organisation:
    _ = admin_user
    org = db.get(Organisation, org_id)
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation not found")

    org.status = payload.status.value
    db.commit()
    db.refresh(org)
    return org


@router.post("/{org_id}/reapply", response_model=OrganisationResponse)
def reapply_organisation(
    org_id: str,
    current_user: CurrentUserDep,
    db: DbDep,
) -> Organisation:
    _ensure_org_access(current_user, org_id)
    org = db.get(Organisation, org_id)
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation not found")
    if org.status not in {OrganisationStatus.REVOKED.value, OrganisationStatus.SUSPENDED.value}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Only revoked or suspended organisations can re-apply (current status: {org.status})",
        )
    org.status = OrganisationStatus.PENDING.value
    db.commit()
    db.refresh(org)
    return org


@router.get("/{org_id}/staff", response_model=list[UserResponse])
def list_organisation_staff(
    org_id: str,
    current_user: CurrentUserDep,
    db: DbDep,
) -> list[User]:
    _ensure_org_access(current_user, org_id)
    org = db.get(Organisation, org_id)
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation not found")
    return list(db.scalars(select(User).where(User.organisation_id == org_id)))


@router.post("/{org_id}/staff", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
def add_organisation_staff(
    org_id: str,
    payload: StaffCreateRequest,
    current_user: CurrentUserDep,
    db: DbDep,
) -> User:
    _ensure_org_access(current_user, org_id)
    if current_user.role in {UserRole.WORKER.value, UserRole.VERIFIER.value}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Role cannot manage organisation staff",
        )
    if payload.role == UserRole.GOVERNANCE_ADMIN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cannot assign governance_admin role via organisation staff",
        )
    if _ROLE_RANK[payload.role.value] > _ROLE_RANK[current_user.role]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cannot assign a role higher than your own",
        )

    org = db.get(Organisation, org_id)
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation not found")

    existing = db.scalar(select(User).where(User.email == payload.email.lower()))
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email is already registered",
        )

    staff = User(
        email=payload.email.lower(),
        full_name=payload.full_name.strip(),
        hashed_password=hash_password(payload.password),
        role=payload.role.value,
        organisation_id=org.id,
    )
    db.add(staff)
    db.commit()
    db.refresh(staff)
    return staff
