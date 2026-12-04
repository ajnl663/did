import uuid
from datetime import datetime, timedelta, timezone
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select

from app.accreditation.service import resolve_trust_chain
from app.audit.service import record_audit_event
from app.auth.dependencies import CurrentUserDep, DbDep, require_roles
from app.core.crypto import sign_payload
from app.core.enums import UserRole
from app.core.identity_client import IdentityServiceClient, IdentityServiceError
from app.credential_definitions.models import CredentialDefinition
from app.credentials.models import CredentialIssuance
from app.credentials.schemas import (
    BulkCredentialOfferRequest,
    CredentialIssuanceResponse,
    CredentialOfferAcceptRequest,
    CredentialOfferCreateRequest,
    CredentialOfferEnvelopeResponse,
)
from app.organisations.models import Organisation, OrganisationKey
from app.schemas.models import CredentialSchema
from app.users.models import User

router = APIRouter(prefix="/credentials", tags=["Credential Issuance"])

IssuerDep = Annotated[
    User,
    Depends(
        require_roles(
            UserRole.TIER1_AUTHORITY,
            UserRole.TIER2_ISSUER,
            UserRole.TIER3_ISSUER,
        )
    ),
]


def _create_single_offer(
    *,
    db: DbDep,
    issuer: User,
    payload: CredentialOfferCreateRequest,
) -> CredentialOfferEnvelopeResponse:
    if not issuer.organisation_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Issuer user is not linked to an organisation",
        )

    cred_def = db.get(CredentialDefinition, payload.cred_def_id)
    if not cred_def or cred_def.organisation_id != issuer.organisation_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Credential definition not found for this organisation",
        )
    if cred_def.status != "active":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Credential definition is not active",
        )

    schema = db.get(CredentialSchema, cred_def.schema_id)
    if not schema:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Schema not found"
        )

    chain = resolve_trust_chain(db, issuer.organisation_id)
    if not chain.valid or schema.credential_type not in chain.effective_credential_types:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Organisation is not currently accredited for this credential type",
        )

    missing = [attr for attr in schema.attributes if attr not in payload.claims]
    if missing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Missing required schema attributes: {', '.join(missing)}",
        )

    org = db.get(Organisation, issuer.organisation_id)
    org_key = db.scalar(
        select(OrganisationKey).where(
            OrganisationKey.organisation_id == issuer.organisation_id
        )
    )
    if not org or not org_key or not org.public_key:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Issuer signing key is not configured",
        )

    now = datetime.now(timezone.utc)
    expires_at = (
        now + timedelta(days=payload.valid_days) if payload.valid_days else None
    )
    issuance_id = str(uuid.uuid4())

    max_idx = db.scalar(
        select(func.max(CredentialIssuance.revocation_index)).where(
            CredentialIssuance.organisation_id == issuer.organisation_id
        )
    )
    rev_index = (max_idx + 1) if max_idx is not None else 1

    credo_exchange_id: str | None = None
    credo_thread_id: str | None = None
    credo_state: str | None = None
    didcomm_invitation_url: str | None = None
    if payload.use_credo and cred_def.ledger_cred_def_id:
        try:
            credo_res = IdentityServiceClient().create_credential_offer(
                cred_def_id=cred_def.ledger_cred_def_id,
                attributes=[
                    {"name": k, "value": str(payload.claims[k])}
                    for k in schema.attributes
                ],
                connection_id=payload.connection_id,
                rev_reg_id=cred_def.rev_reg_id,
                rev_index=rev_index if cred_def.rev_reg_id else None,
                label=org.name,
            )
            credo_exchange_id = credo_res.get("exchangeId")
            credo_thread_id = credo_res.get("threadId")
            credo_state = credo_res.get("state")
            didcomm_invitation_url = credo_res.get("invitationUrl")
        except IdentityServiceError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    credential_payload: dict[str, Any] = {
        "credential_id": issuance_id,
        "issuer_org_id": org.id,
        "issuer_tier": org.tier,
        "issuer_public_key": org.public_key,
        "schema_id": schema.id,
        "cred_def_id": cred_def.id,
        "credential_type": schema.credential_type,
        "worker_reference": payload.worker_reference,
        "revocation_index": rev_index,
        "claims": {k: payload.claims[k] for k in schema.attributes},
        "issued_at": now.isoformat(),
        "expires_at": expires_at.isoformat() if expires_at else None,
    }
    signature = sign_payload(credential_payload, org_key.encrypted_private_key)

    initial_status = (
        "pending_co_attestation" if chain.co_attestation_required else "offered"
    )
    issuance = CredentialIssuance(
        id=issuance_id,
        organisation_id=org.id,
        issuer_user_id=issuer.id,
        cred_def_id=cred_def.id,
        schema_id=schema.id,
        credential_type=schema.credential_type,
        worker_reference=payload.worker_reference,
        supporting_evidence_ref=payload.supporting_evidence_ref,
        status=initial_status,
        co_attestation_required=chain.co_attestation_required,
        revocation_index=rev_index,
        offer_signature=signature,
        credo_exchange_id=credo_exchange_id,
        credo_thread_id=credo_thread_id,
        credo_state=credo_state,
        rev_reg_id=cred_def.rev_reg_id,
        revocation_state="active",
        expires_at=expires_at,
        created_at=now,
    )
    db.add(issuance)
    record_audit_event(
        db,
        actor_user_id=issuer.id,
        actor_org_id=org.id,
        action="credential_offer_created",
        credential_type=schema.credential_type,
        reference_id=issuance.id,
        result=initial_status,
    )
    db.commit()
    db.refresh(issuance)

    qr_invitation = {
        "type": "didwork/credential-offer/v1",
        "offer_id": issuance.id,
        "issuer_org_id": org.id,
        "issuer_name": org.name,
        "credential_type": schema.credential_type,
        "schema_name": schema.name,
        "schema_version": schema.version,
        "status": issuance.status,
        "credo_exchange_id": credo_exchange_id,
        "didcomm_invitation_url": didcomm_invitation_url,
    }
    return CredentialOfferEnvelopeResponse(
        issuance=CredentialIssuanceResponse.model_validate(issuance),
        qr_invitation=qr_invitation,
        signed_credential_preview={
            "format": "didwork-offline-preview-v1",
            "payload": credential_payload,
            "signature": signature,
        },
    )


@router.post(
    "/offers",
    response_model=CredentialOfferEnvelopeResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_credential_offer(
    payload: CredentialOfferCreateRequest,
    issuer: IssuerDep,
    db: DbDep,
) -> CredentialOfferEnvelopeResponse:
    return _create_single_offer(db=db, issuer=issuer, payload=payload)


@router.post(
    "/offers/bulk",
    response_model=list[CredentialOfferEnvelopeResponse],
    status_code=status.HTTP_201_CREATED,
)
def create_bulk_credential_offers(
    payload: BulkCredentialOfferRequest,
    issuer: IssuerDep,
    db: DbDep,
) -> list[CredentialOfferEnvelopeResponse]:
    results: list[CredentialOfferEnvelopeResponse] = []
    for item in payload.items:
        item_req = CredentialOfferCreateRequest(
            cred_def_id=payload.cred_def_id,
            worker_reference=item.worker_reference,
            claims=item.claims,
            supporting_evidence_ref=item.supporting_evidence_ref,
            valid_days=item.valid_days,
        )
        results.append(_create_single_offer(db=db, issuer=issuer, payload=item_req))
    return results


@router.post("/offers/{offer_id}/co-attest", response_model=CredentialIssuanceResponse)
def co_attest_offer(
    offer_id: str,
    co_attestor: Annotated[
        User, Depends(require_roles(UserRole.TIER1_AUTHORITY, UserRole.TIER2_ISSUER))
    ],
    db: DbDep,
) -> CredentialIssuance:
    issuance = db.get(CredentialIssuance, offer_id)
    if not issuance:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Credential offer not found"
        )
    if issuance.status != "pending_co_attestation":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Offer is in '{issuance.status}' state, not pending co-attestation",
        )
    if not co_attestor.organisation_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="No organisation linked"
        )

    chain = resolve_trust_chain(db, issuance.organisation_id)
    parent_ids = {link.parent_org_id for link in chain.chain}
    if not chain.valid or co_attestor.organisation_id not in parent_ids:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only an accredited parent organisation in the issuer's trust chain may co-attest",
        )

    issuance.status = "offered"
    issuance.co_attested_by_org_id = co_attestor.organisation_id
    record_audit_event(
        db,
        actor_user_id=co_attestor.id,
        actor_org_id=co_attestor.organisation_id,
        action="credential_co_attested",
        credential_type=issuance.credential_type,
        reference_id=issuance.id,
        result="offered",
    )
    db.commit()
    db.refresh(issuance)
    return issuance


@router.post("/offers/{offer_id}/sync-credo", response_model=CredentialIssuanceResponse)
def sync_credential_offer_with_credo(
    offer_id: str,
    current_user: CurrentUserDep,
    db: DbDep,
) -> CredentialIssuance:
    issuance = db.get(CredentialIssuance, offer_id)
    if not issuance:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Credential offer not found"
        )
    if not issuance.credo_exchange_id:
        return issuance
    try:
        credo_data = IdentityServiceClient().get_credential_exchange(
            issuance.credo_exchange_id
        )
    except IdentityServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    credo_state = credo_data.get("state")
    issuance.credo_state = credo_state
    if credo_state == "done" and issuance.status == "offered":
        issuance.status = "issued"
        issuance.issued_at = datetime.now(timezone.utc)
        record_audit_event(
            db,
            actor_user_id=current_user.id,
            actor_org_id=issuance.organisation_id,
            action="credential_issued",
            credential_type=issuance.credential_type,
            reference_id=issuance.id,
            result="issued",
        )
    elif credo_state == "abandoned" and issuance.status == "offered":
        issuance.status = "rejected"
        record_audit_event(
            db,
            actor_user_id=current_user.id,
            actor_org_id=issuance.organisation_id,
            action="credential_rejected",
            credential_type=issuance.credential_type,
            reference_id=issuance.id,
            result="rejected",
        )
    db.commit()
    db.refresh(issuance)
    return issuance


@router.post("/offers/{offer_id}/accept", response_model=CredentialIssuanceResponse)
def accept_credential_offer(
    offer_id: str,
    payload: CredentialOfferAcceptRequest,
    current_user: CurrentUserDep,
    db: DbDep,
) -> CredentialIssuance:
    _ = payload
    issuance = db.get(CredentialIssuance, offer_id)
    if not issuance:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Credential offer not found"
        )
    if issuance.status != "offered":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Offer cannot be accepted in status '{issuance.status}'",
        )

    issuance.status = "issued"
    issuance.issued_at = datetime.now(timezone.utc)
    record_audit_event(
        db,
        actor_user_id=current_user.id,
        actor_org_id=issuance.organisation_id,
        action="credential_issued",
        credential_type=issuance.credential_type,
        reference_id=issuance.id,
        result="issued",
    )
    db.commit()
    db.refresh(issuance)
    return issuance


@router.post("/offers/{offer_id}/sync-credo", response_model=CredentialIssuanceResponse)
def sync_credential_offer_with_credo(
    offer_id: str,
    current_user: CurrentUserDep,
    db: DbDep,
) -> CredentialIssuance:
    issuance = db.get(CredentialIssuance, offer_id)
    if not issuance:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Credential offer not found"
        )
    if not issuance.credo_exchange_id:
        return issuance
    try:
        credo_data = IdentityServiceClient().get_credential_exchange(
            issuance.credo_exchange_id
        )
    except IdentityServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    credo_state = credo_data.get("state")
    issuance.credo_state = credo_state
    if credo_state == "done" and issuance.status == "offered":
        issuance.status = "issued"
        issuance.issued_at = datetime.now(timezone.utc)
        record_audit_event(
            db,
            actor_user_id=current_user.id,
            actor_org_id=issuance.organisation_id,
            action="credential_issued",
            credential_type=issuance.credential_type,
            reference_id=issuance.id,
            result="issued",
        )
    elif credo_state == "abandoned" and issuance.status == "offered":
        issuance.status = "rejected"
        record_audit_event(
            db,
            actor_user_id=current_user.id,
            actor_org_id=issuance.organisation_id,
            action="credential_rejected",
            credential_type=issuance.credential_type,
            reference_id=issuance.id,
            result="rejected",
        )
    db.commit()
    db.refresh(issuance)
    return issuance


@router.post("/offers/{offer_id}/reject", response_model=CredentialIssuanceResponse)
def reject_credential_offer(
    offer_id: str,
    current_user: CurrentUserDep,
    db: DbDep,
) -> CredentialIssuance:
    issuance = db.get(CredentialIssuance, offer_id)
    if not issuance:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Credential offer not found"
        )
    if issuance.status not in ("offered", "pending_co_attestation"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Offer cannot be rejected in status '{issuance.status}'",
        )

    issuance.status = "rejected"
    record_audit_event(
        db,
        actor_user_id=current_user.id,
        actor_org_id=issuance.organisation_id,
        action="credential_rejected",
        credential_type=issuance.credential_type,
        reference_id=issuance.id,
        result="rejected",
    )
    db.commit()
    db.refresh(issuance)
    return issuance


@router.post("/offers/{offer_id}/sync-credo", response_model=CredentialIssuanceResponse)
def sync_credential_offer_with_credo(
    offer_id: str,
    current_user: CurrentUserDep,
    db: DbDep,
) -> CredentialIssuance:
    issuance = db.get(CredentialIssuance, offer_id)
    if not issuance:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Credential offer not found"
        )
    if not issuance.credo_exchange_id:
        return issuance
    try:
        credo_data = IdentityServiceClient().get_credential_exchange(
            issuance.credo_exchange_id
        )
    except IdentityServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    credo_state = credo_data.get("state")
    issuance.credo_state = credo_state
    if credo_state == "done" and issuance.status == "offered":
        issuance.status = "issued"
        issuance.issued_at = datetime.now(timezone.utc)
        record_audit_event(
            db,
            actor_user_id=current_user.id,
            actor_org_id=issuance.organisation_id,
            action="credential_issued",
            credential_type=issuance.credential_type,
            reference_id=issuance.id,
            result="issued",
        )
    elif credo_state == "abandoned" and issuance.status == "offered":
        issuance.status = "rejected"
        record_audit_event(
            db,
            actor_user_id=current_user.id,
            actor_org_id=issuance.organisation_id,
            action="credential_rejected",
            credential_type=issuance.credential_type,
            reference_id=issuance.id,
            result="rejected",
        )
    db.commit()
    db.refresh(issuance)
    return issuance


@router.get("", response_model=list[CredentialIssuanceResponse])
def list_issuance_history(
    current_user: CurrentUserDep, db: DbDep
) -> list[CredentialIssuance]:
    if current_user.role == UserRole.GOVERNANCE_ADMIN.value:
        return list(
            db.scalars(
                select(CredentialIssuance).order_by(CredentialIssuance.created_at.desc())
            )
        )
    if not current_user.organisation_id:
        return []
    return list(
        db.scalars(
            select(CredentialIssuance)
            .where(CredentialIssuance.organisation_id == current_user.organisation_id)
            .order_by(CredentialIssuance.created_at.desc())
        )
    )
