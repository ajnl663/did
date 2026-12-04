import uuid
from datetime import datetime, timedelta, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import or_, select

from app.accreditation.models import Accreditation
from app.accreditation.schemas import (
    AccreditationCreateRequest,
    AccreditationResponse,
    AccreditationRevokeRequest,
    RootAuthorityInitRequest,
    RootAuthorityResponse,
    TrustChainResponse,
)
from app.accreditation.service import (
    build_accreditation_signing_payload,
    resolve_trust_chain,
)
from app.auth.dependencies import CurrentUserDep, DbDep, require_roles
from app.core.crypto import generate_ed25519_keypair, sign_payload
from app.core.enums import (
    AccreditationStatus,
    OrganisationStatus,
    OrganisationType,
    UserRole,
)
from app.organisations.models import Organisation, OrganisationKey
from app.users.models import User

router = APIRouter(prefix="/accreditation", tags=["Governance & Accreditation"])

GovernanceAdminDep = Annotated[User, Depends(require_roles(UserRole.GOVERNANCE_ADMIN))]
AccreditorDep = Annotated[
    User,
    Depends(
        require_roles(
            UserRole.GOVERNANCE_ADMIN,
            UserRole.TIER1_AUTHORITY,
            UserRole.TIER2_ISSUER,
        )
    ),
]


def _get_root_org(db: DbDep) -> Organisation | None:
    return db.scalar(
        select(Organisation).where(
            Organisation.org_type == OrganisationType.ROOT_AUTHORITY.value,
            Organisation.tier == 0,
        )
    )


@router.post("/root/initialize", response_model=RootAuthorityResponse)
def initialize_root_authority(
    payload: RootAuthorityInitRequest,
    admin_user: GovernanceAdminDep,
    db: DbDep,
) -> Organisation:
    _ = admin_user
    existing = _get_root_org(db)
    if existing:
        return existing

    pub_b64, enc_priv = generate_ed25519_keypair()
    root = Organisation(
        name=payload.name.strip(),
        org_type=OrganisationType.ROOT_AUTHORITY.value,
        tier=0,
        status=OrganisationStatus.APPROVED.value,
        public_key=pub_b64,
        description=payload.description,
    )
    db.add(root)
    db.flush()
    db.add(OrganisationKey(organisation_id=root.id, encrypted_private_key=enc_priv))
    db.commit()
    db.refresh(root)
    return root


@router.get("/root", response_model=RootAuthorityResponse)
def get_root_authority(current_user: CurrentUserDep, db: DbDep) -> Organisation:
    _ = current_user
    root = _get_root_org(db)
    if not root:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Root authority has not been initialized",
        )
    return root


@router.post("", response_model=AccreditationResponse, status_code=status.HTTP_201_CREATED)
def create_accreditation(
    payload: AccreditationCreateRequest,
    accreditor: AccreditorDep,
    db: DbDep,
) -> Accreditation:
    child_org = db.get(Organisation, payload.child_org_id)
    if not child_org:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Child organisation not found"
        )
    if child_org.status != OrganisationStatus.APPROVED.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Child organisation must be approved before accreditation",
        )

    now = datetime.now(timezone.utc)
    requested_types = [t.value for t in payload.permitted_credential_types]
    valid_until = now + timedelta(days=payload.valid_days)

    if accreditor.role == UserRole.GOVERNANCE_ADMIN.value:
        parent_org = _get_root_org(db)
        if not parent_org:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Initialize root authority before accrediting Tier 1 organisations",
            )
        if child_org.tier != 1:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Root authority can only accredit Tier 1 organisations",
            )
        can_delegate = payload.can_delegate
    else:
        if not accreditor.organisation_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Accreditor is not linked to an organisation",
            )
        parent_org = db.get(Organisation, accreditor.organisation_id)
        if not parent_org or parent_org.status != OrganisationStatus.APPROVED.value:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Parent organisation is not approved",
            )
        if parent_org.id == child_org.id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="An organisation cannot accredit itself",
            )
        if parent_org.tier not in (1, 2):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only Tier 1 or Tier 2 organisations may delegate accreditation",
            )
        if child_org.tier != parent_org.tier + 1:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Tier {parent_org.tier} can only accredit Tier {parent_org.tier + 1} organisations",
            )

        chain = resolve_trust_chain(db, parent_org.id)
        if not chain.valid or not chain.chain:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Parent organisation does not have a valid trust chain: {chain.reason}",
            )
        parent_link = chain.chain[0]
        if not parent_link.can_delegate:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Parent organisation does not have delegation permission",
            )
        if not set(requested_types).issubset(set(chain.effective_credential_types)):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Requested credential types exceed parent's permitted scope",
            )
        if valid_until > parent_link.valid_until:
            valid_until = parent_link.valid_until
        can_delegate = False if child_org.tier == 3 else payload.can_delegate

    parent_key = db.scalar(
        select(OrganisationKey).where(OrganisationKey.organisation_id == parent_org.id)
    )
    if not parent_key or not parent_org.public_key:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Parent organisation signing key not configured",
        )

    acc_id = str(uuid.uuid4())
    signing_payload = build_accreditation_signing_payload(
        accreditation_id=acc_id,
        parent_org_id=parent_org.id,
        child_org_id=child_org.id,
        accreditation_tier=child_org.tier,
        permitted_credential_types=requested_types,
        can_delegate=can_delegate,
        co_attestation_required=payload.co_attestation_required,
        valid_from=now,
        valid_until=valid_until,
    )
    signature = sign_payload(signing_payload, parent_key.encrypted_private_key)

    acc = Accreditation(
        id=acc_id,
        parent_org_id=parent_org.id,
        child_org_id=child_org.id,
        accreditation_tier=child_org.tier,
        permitted_credential_types=sorted(requested_types),
        can_delegate=can_delegate,
        co_attestation_required=payload.co_attestation_required,
        valid_from=now,
        valid_until=valid_until,
        status=AccreditationStatus.ACTIVE.value,
        parent_public_key=parent_org.public_key,
        signature=signature,
    )
    db.add(acc)
    db.commit()
    db.refresh(acc)
    return acc


@router.get("", response_model=list[AccreditationResponse])
def list_accreditations(current_user: CurrentUserDep, db: DbDep) -> list[Accreditation]:
    if current_user.role == UserRole.GOVERNANCE_ADMIN.value:
        return list(db.scalars(select(Accreditation).order_by(Accreditation.created_at.desc())))
    if not current_user.organisation_id:
        return []
    return list(
        db.scalars(
            select(Accreditation)
            .where(
                or_(
                    Accreditation.parent_org_id == current_user.organisation_id,
                    Accreditation.child_org_id == current_user.organisation_id,
                )
            )
            .order_by(Accreditation.created_at.desc())
        )
    )


@router.get("/chain/{org_id}", response_model=TrustChainResponse)
def get_trust_chain(
    org_id: str, current_user: CurrentUserDep, db: DbDep
) -> TrustChainResponse:
    _ = current_user
    return resolve_trust_chain(db, org_id)


@router.post("/{accreditation_id}/revoke", response_model=AccreditationResponse)
def revoke_accreditation(
    accreditation_id: str,
    payload: AccreditationRevokeRequest,
    accreditor: AccreditorDep,
    db: DbDep,
) -> Accreditation:
    acc = db.get(Accreditation, accreditation_id)
    if not acc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Accreditation not found"
        )

    is_admin = accreditor.role == UserRole.GOVERNANCE_ADMIN.value
    if not is_admin and accreditor.organisation_id != acc.parent_org_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only governance admin or the issuing parent may revoke this accreditation",
        )

    if acc.status == AccreditationStatus.REVOKED.value:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Accreditation is already revoked",
        )

    acc.status = AccreditationStatus.REVOKED.value
    acc.revoked_at = datetime.now(timezone.utc)
    acc.revocation_reason = payload.reason.strip()
    db.commit()
    db.refresh(acc)
    return acc
