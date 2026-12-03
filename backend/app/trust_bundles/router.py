from datetime import datetime, timedelta, timezone
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict
from sqlalchemy import func, select

from app.accreditation.models import Accreditation
from app.audit.service import record_audit_event
from app.auth.dependencies import CurrentUserDep, DbDep, require_roles
from app.core.crypto import sign_payload
from app.core.enums import OrganisationType, UserRole
from app.credential_definitions.models import CredentialDefinition
from app.credentials.models import CredentialIssuance
from app.organisations.models import Organisation, OrganisationKey
from app.policies.models import VerificationPolicy
from app.revocation.models import SignedStatusList
from app.schemas.models import CredentialSchema
from app.trust_bundles.models import TrustBundle
from app.users.models import User

router = APIRouter(prefix="/trust-bundles", tags=["Trust Bundles"])

GovernanceAdminDep = Annotated[User, Depends(require_roles(UserRole.GOVERNANCE_ADMIN))]


class TrustBundleResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    version: int
    root_org_id: str
    root_public_key: str
    payload: dict[str, Any]
    signature: str
    generated_at: datetime
    expires_at: datetime


@router.post(
    "/publish", response_model=TrustBundleResponse, status_code=status.HTTP_201_CREATED
)
def publish_trust_bundle(
    admin_user: GovernanceAdminDep,
    db: DbDep,
    valid_days: int = 7,
) -> TrustBundle:
    root = db.scalar(
        select(Organisation).where(
            Organisation.org_type == OrganisationType.ROOT_AUTHORITY.value,
            Organisation.tier == 0,
        )
    )
    if not root or not root.public_key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Root authority must be initialized before publishing a trust bundle",
        )
    root_key = db.scalar(
        select(OrganisationKey).where(OrganisationKey.organisation_id == root.id)
    )
    if not root_key:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Root authority signing key missing",
        )

    max_version = db.scalar(select(func.max(TrustBundle.version)))
    next_version = (max_version + 1) if max_version is not None else 1
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(days=valid_days)

    orgs = list(db.scalars(select(Organisation)))
    accs = list(db.scalars(select(Accreditation)))
    schemas = list(db.scalars(select(CredentialSchema)))
    cred_defs = list(db.scalars(select(CredentialDefinition)))
    policies = list(
        db.scalars(select(VerificationPolicy).where(VerificationPolicy.is_active.is_(True)))
    )
    revoked_creds = list(
        db.scalars(
            select(CredentialIssuance.id).where(CredentialIssuance.status == "revoked")
        )
    )
    all_status_lists = list(
        db.scalars(select(SignedStatusList).order_by(SignedStatusList.version.desc()))
    )
    latest_status_lists: dict[str, dict[str, Any]] = {}
    for sl in all_status_lists:
        if sl.organisation_id not in latest_status_lists:
            latest_status_lists[sl.organisation_id] = {
                "organisation_id": sl.organisation_id,
                "version": sl.version,
                "total_entries": sl.total_entries,
                "encoded_list": sl.encoded_list,
                "issued_at": (
                    sl.issued_at.replace(tzinfo=timezone.utc)
                    if sl.issued_at.tzinfo is None
                    else sl.issued_at.astimezone(timezone.utc)
                ).isoformat(),
                "signature": sl.signature,
            }

    bundle_payload: dict[str, Any] = {
        "version": next_version,
        "generated_at": now.isoformat(),
        "expires_at": expires_at.isoformat(),
        "root_authority": {
            "id": root.id,
            "name": root.name,
            "public_key": root.public_key,
        },
        "organisations": [
            {
                "id": o.id,
                "name": o.name,
                "org_type": o.org_type,
                "tier": o.tier,
                "status": o.status,
                "did": o.did,
                "public_key": o.public_key,
            }
            for o in orgs
        ],
        "accreditations": [
            {
                "id": a.id,
                "parent_org_id": a.parent_org_id,
                "child_org_id": a.child_org_id,
                "accreditation_tier": a.accreditation_tier,
                "permitted_credential_types": sorted(a.permitted_credential_types),
                "can_delegate": a.can_delegate,
                "co_attestation_required": a.co_attestation_required,
                "valid_from": (
                    a.valid_from.replace(tzinfo=timezone.utc)
                    if a.valid_from.tzinfo is None
                    else a.valid_from.astimezone(timezone.utc)
                ).isoformat(),
                "valid_until": (
                    a.valid_until.replace(tzinfo=timezone.utc)
                    if a.valid_until.tzinfo is None
                    else a.valid_until.astimezone(timezone.utc)
                ).isoformat(),
                "status": a.status,
                "parent_public_key": a.parent_public_key,
                "signature": a.signature,
            }
            for a in accs
        ],
        "schemas": [
            {
                "id": s.id,
                "name": s.name,
                "version": s.version,
                "credential_type": s.credential_type,
                "attributes": s.attributes,
            }
            for s in schemas
        ],
        "credential_definitions": [
            {
                "id": cd.id,
                "organisation_id": cd.organisation_id,
                "schema_id": cd.schema_id,
                "tag": cd.tag,
                "support_revocation": cd.support_revocation,
                "status": cd.status,
            }
            for cd in cred_defs
        ],
        "revocation": {
            "revoked_credential_ids": revoked_creds,
            "status_lists": list(latest_status_lists.values()),
        },
        "policies": [
            {
                "id": p.id,
                "name": p.name,
                "credential_type": p.credential_type,
                "min_issuer_tier": p.min_issuer_tier,
                "max_chain_depth": p.max_chain_depth,
                "co_attestation_required": p.co_attestation_required,
                "revocation_mechanism": p.revocation_mechanism,
                "max_bundle_age_hours": p.max_bundle_age_hours,
                "stale_behavior": p.stale_behavior,
                "required_attributes": p.required_attributes,
                "required_predicates": p.required_predicates,
                "accepted_issuer_categories": p.accepted_issuer_categories,
            }
            for p in policies
        ],
    }

    signature = sign_payload(bundle_payload, root_key.encrypted_private_key)
    bundle = TrustBundle(
        version=next_version,
        root_org_id=root.id,
        root_public_key=root.public_key,
        payload=bundle_payload,
        signature=signature,
        generated_at=now,
        expires_at=expires_at,
    )
    db.add(bundle)
    record_audit_event(
        db,
        actor_user_id=admin_user.id,
        actor_org_id=root.id,
        action="trust_bundle_published",
        reference_id=f"v{next_version}",
        result="published",
    )
    db.commit()
    db.refresh(bundle)
    return bundle


@router.get("/latest", response_model=TrustBundleResponse)
def get_latest_trust_bundle(
    current_user: CurrentUserDep, db: DbDep
) -> TrustBundle:
    _ = current_user
    bundle = db.scalar(
        select(TrustBundle).order_by(TrustBundle.version.desc()).limit(1)
    )
    if not bundle:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No trust bundle has been published yet",
        )
    return bundle


@router.get("/history", response_model=list[TrustBundleResponse])
def list_trust_bundles(
    admin_user: GovernanceAdminDep, db: DbDep
) -> list[TrustBundle]:
    _ = admin_user
    return list(
        db.scalars(select(TrustBundle).order_by(TrustBundle.version.desc()).limit(50))
    )
