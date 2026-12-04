import secrets
from datetime import datetime, timedelta, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select

from app.audit.service import record_audit_event
from app.auth.dependencies import CurrentUserDep, DbDep, require_roles
from app.core.enums import UserRole
from app.core.identity_client import IdentityServiceClient, IdentityServiceError
from app.policies.models import VerificationPolicy
from app.users.models import User
from app.verification.models import ProofRequest, VerificationRecord
from app.verification.schemas import (
    ProofRequestCreate,
    ProofRequestResponse,
    VerificationHistoryItem,
    VerificationResultResponse,
    VerifyPresentationRequest,
)
from app.verification.service import verify_online_presentation

router = APIRouter(prefix="/verification", tags=["Online Verification"])

VerifierDep = Annotated[
    User, Depends(require_roles(UserRole.VERIFIER, UserRole.GOVERNANCE_ADMIN))
]


@router.post(
    "/requests", response_model=ProofRequestResponse, status_code=status.HTTP_201_CREATED
)
def create_proof_request(
    payload: ProofRequestCreate,
    verifier: VerifierDep,
    db: DbDep,
) -> ProofRequestResponse:
    policy = db.get(VerificationPolicy, payload.policy_id)
    if not policy or not policy.is_active:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Active verification policy not found",
        )

    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(minutes=payload.expires_in_minutes)
    nonce = secrets.token_urlsafe(32)

    credo_exchange_id: str | None = None
    credo_state: str | None = None
    didcomm_invitation_url: str | None = None
    short_invitation_url: str | None = None
    if payload.create_credo_request or payload.connection_id:
        now_sec = int(now.timestamp())
        req_attrs = {
            f"attr_{attr}": {"name": attr}
            for attr in policy.required_attributes
        }
        req_preds = {
            f"pred_{idx}_{pred['attribute']}": {
                "name": pred["attribute"],
                "p_type": pred["operator"],
                "p_value": int(pred["value"]),
            }
            for idx, pred in enumerate(policy.required_predicates)
        }
        try:
            credo_res = IdentityServiceClient().create_proof_request(
                name=policy.name,
                requested_attributes=req_attrs or None,
                requested_predicates=req_preds or None,
                connection_id=payload.connection_id,
                non_revoked={"from": now_sec, "to": now_sec},
                label=verifier.full_name,
            )
            credo_exchange_id = credo_res.get("exchangeId")
            credo_state = credo_res.get("state")
            didcomm_invitation_url = credo_res.get("invitationUrl")
            short_invitation_url = credo_res.get("shortInvitationUrl")
        except IdentityServiceError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    req = ProofRequest(
        verifier_user_id=verifier.id,
        verifier_org_id=verifier.organisation_id,
        policy_id=policy.id,
        nonce=nonce,
        purpose=payload.purpose,
        credo_exchange_id=credo_exchange_id,
        credo_state=credo_state,
        expires_at=expires_at,
    )
    db.add(req)
    db.commit()
    db.refresh(req)

    qr_payload = {
        "type": "didwork/proof-request/v1",
        "requestId": req.id,
        "verifierOrgId": verifier.organisation_id or verifier.id,
        "verifierName": verifier.full_name,
        "credentialType": policy.credential_type,
        "requestedAttributes": policy.required_attributes,
        "requestedPredicates": policy.required_predicates,
        "nonce": nonce,
        "purpose": payload.purpose,
        "expiresAt": expires_at.isoformat(),
        "credo_exchange_id": credo_exchange_id,
        "didcomm_invitation_url": didcomm_invitation_url,
        "short_invitation_url": short_invitation_url,
    }
    return ProofRequestResponse(
        id=req.id,
        policy_id=policy.id,
        credential_type=policy.credential_type,
        nonce=nonce,
        purpose=payload.purpose,
        required_attributes=policy.required_attributes,
        required_predicates=policy.required_predicates,
        expires_at=expires_at,
        credo_exchange_id=credo_exchange_id,
        credo_state=credo_state,
        qr_payload=qr_payload,
    )


@router.post("/requests/{proof_request_id}/sync-credo", response_model=VerificationResultResponse)
def sync_credo_proof_verification(
    proof_request_id: str,
    verifier: VerifierDep,
    db: DbDep,
) -> VerificationResultResponse:
    proof_req = db.get(ProofRequest, proof_request_id)
    if not proof_req:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Proof request not found"
        )
    if not proof_req.credo_exchange_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Proof request was not created with a Credo exchange",
        )
    policy = db.get(VerificationPolicy, proof_req.policy_id)
    if not policy:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Policy not found"
        )

    try:
        credo_data = IdentityServiceClient().get_proof_exchange(
            proof_req.credo_exchange_id
        )
    except IdentityServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    state = credo_data.get("state")
    is_verified = credo_data.get("isVerified")
    proof_req.credo_state = state

    if state not in ("presentation-received", "done"):
        db.commit()
        return VerificationResultResponse(
            outcome="PENDING",
            reason=f"Awaiting holder presentation (Credo state: {state})",
            credential_type=policy.credential_type,
            policy_id=policy.id,
            disclosed_attributes={},
            predicate_results=[],
            issuer_names=[],
            verified_at=datetime.now(timezone.utc),
        )

    disclosed: dict[str, Any] = {}
    pres = credo_data.get("formatData", {}).get("presentation", {})
    revealed = pres.get("requested_proof", {}).get("revealed_attrs", {})
    for key, val in revealed.items():
        attr_name = key.removeprefix("attr_")
        if isinstance(val, dict) and "raw" in val:
            disclosed[attr_name] = val["raw"]

    outcome = "VALID" if is_verified is True else "INVALID"
    reason = (
        "AnonCreds cryptographic presentation and non-revocation verified via Credo"
        if outcome == "VALID"
        else credo_data.get("errorMessage") or "AnonCreds presentation failed cryptographic or revocation verification"
    )
    now = datetime.now(timezone.utc)
    record = VerificationRecord(
        proof_request_id=proof_req.id,
        verifier_user_id=verifier.id,
        verifier_org_id=verifier.organisation_id,
        policy_id=policy.id,
        credential_type=policy.credential_type,
        outcome=outcome,
        reason=reason,
        mode="online-credo",
        verified_at=now,
    )
    db.add(record)
    record_audit_event(
        db,
        actor_user_id=verifier.id,
        actor_org_id=verifier.organisation_id,
        action="online_credo_verification",
        credential_type=policy.credential_type,
        reference_id=proof_req.id,
        policy_id=policy.id,
        result=outcome,
    )
    db.commit()

    return VerificationResultResponse(
        outcome=outcome,
        reason=reason,
        credential_type=policy.credential_type,
        policy_id=policy.id,
        disclosed_attributes=disclosed,
        predicate_results=[],
        issuer_names=[],
        verified_at=now,
    )


@router.post("/verify", response_model=VerificationResultResponse)
def verify_presentation(
    payload: VerifyPresentationRequest,
    verifier: VerifierDep,
    db: DbDep,
) -> VerificationResultResponse:
    proof_req = db.get(ProofRequest, payload.proof_request_id)
    if not proof_req:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Proof request not found"
        )
    policy = db.get(VerificationPolicy, proof_req.policy_id)
    if not policy:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Policy not found"
        )

    outcome, reason, disclosed, pred_results, issuer_names = verify_online_presentation(
        db=db,
        proof_req=proof_req,
        policy=policy,
        nonce=payload.nonce,
        credentials=payload.credentials,
    )
    now = datetime.now(timezone.utc)
    record = VerificationRecord(
        proof_request_id=proof_req.id,
        verifier_user_id=verifier.id,
        verifier_org_id=verifier.organisation_id,
        policy_id=policy.id,
        credential_type=policy.credential_type,
        outcome=outcome,
        reason=reason,
        mode="online",
        verified_at=now,
    )
    db.add(record)
    record_audit_event(
        db,
        actor_user_id=verifier.id,
        actor_org_id=verifier.organisation_id,
        action="online_verification",
        credential_type=policy.credential_type,
        reference_id=proof_req.id,
        policy_id=policy.id,
        result=outcome,
    )
    db.commit()

    return VerificationResultResponse(
        outcome=outcome,
        reason=reason,
        credential_type=policy.credential_type,
        policy_id=policy.id,
        disclosed_attributes=disclosed,
        predicate_results=pred_results,
        issuer_names=issuer_names,
        verified_at=now,
    )


@router.get("/history", response_model=list[VerificationHistoryItem])
def get_verification_history(
    current_user: CurrentUserDep, db: DbDep
) -> list[VerificationRecord]:
    if current_user.role == UserRole.GOVERNANCE_ADMIN.value:
        return list(
            db.scalars(
                select(VerificationRecord)
                .order_by(VerificationRecord.verified_at.desc())
                .limit(100)
            )
        )
    return list(
        db.scalars(
            select(VerificationRecord)
            .where(VerificationRecord.verifier_user_id == current_user.id)
            .order_by(VerificationRecord.verified_at.desc())
            .limit(100)
        )
    )
