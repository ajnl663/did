from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from app.accreditation.service import resolve_trust_chain
from app.core.crypto import verify_signature
from app.core.enums import OrganisationStatus
from app.credentials.models import CredentialIssuance
from app.organisations.models import Organisation
from app.policies.models import VerificationPolicy
from app.verification.models import ProofRequest
from app.verification.schemas import PresentedCredential


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _eval_predicate(actual: float, op: str, threshold: float) -> bool:
    if op == ">=":
        return actual >= threshold
    if op == "<=":
        return actual <= threshold
    if op == ">":
        return actual > threshold
    if op == "<":
        return actual < threshold
    return False


def verify_online_presentation(
    db: Session,
    proof_req: ProofRequest,
    policy: VerificationPolicy,
    nonce: str,
    credentials: list[PresentedCredential],
) -> tuple[str, str | None, dict[str, Any], list[dict[str, Any]], list[str]]:
    now = datetime.now(timezone.utc)
    if proof_req.used:
        return "INVALID", "Proof request nonce has already been used (replay rejected)", {}, [], []
    if proof_req.nonce != nonce:
        return "INVALID", "Nonce mismatch", {}, [], []
    if _as_utc(proof_req.expires_at) < now:
        return "INVALID", "Proof request has expired", {}, [], []

    # Mark request as used immediately to prevent replay
    proof_req.used = True

    issuer_names: list[str] = []
    merged_disclosed: dict[str, Any] = {}
    verified_claims_list: list[dict[str, Any]] = []

    for cred in credentials:
        payload = cred.payload
        cred_id = payload.get("credential_id")
        issuer_org_id = payload.get("issuer_org_id")
        cred_type = payload.get("credential_type")
        if not cred_id or not issuer_org_id or cred_type != policy.credential_type:
            return "INVALID", "Credential type or metadata mismatch", {}, [], issuer_names

        issuer_org = db.get(Organisation, issuer_org_id)
        if not issuer_org or issuer_org.status != OrganisationStatus.APPROVED.value:
            return "INVALID", "Unknown or unapproved issuer organisation", {}, [], issuer_names
        if not issuer_org.public_key:
            return "INVALID", "Issuer public key missing", {}, [], issuer_names

        if not verify_signature(payload, cred.signature, issuer_org.public_key):
            return "INVALID", f"Invalid credential signature from {issuer_org.name}", {}, [], issuer_names

        if issuer_org.tier is None or issuer_org.tier > policy.min_issuer_tier:
            return (
                "INVALID",
                f"Issuer tier {issuer_org.tier} does not meet minimum tier {policy.min_issuer_tier}",
                {},
                [],
                issuer_names,
            )

        if (
            policy.accepted_issuer_categories
            and issuer_org.org_type not in policy.accepted_issuer_categories
        ):
            return (
                "INVALID",
                f"Issuer category '{issuer_org.org_type}' not accepted by policy",
                {},
                [],
                issuer_names,
            )

        chain = resolve_trust_chain(db, issuer_org.id)
        if not chain.valid:
            return "INVALID", f"Invalid issuer accreditation: {chain.reason}", {}, [], issuer_names
        if chain.depth > policy.max_chain_depth:
            return "INVALID", "Issuer trust-chain depth exceeds policy maximum", {}, [], issuer_names
        if policy.credential_type not in chain.effective_credential_types:
            return "INVALID", "Issuer is not accredited for this credential type", {}, [], issuer_names

        issuance = db.get(CredentialIssuance, cred_id)
        if not issuance:
            return "INVALID", "Credential issuance record not found", {}, [], issuer_names
        if issuance.status == "revoked":
            return "INVALID", "Credential has been revoked", {}, [], issuer_names
        if issuance.expires_at and _as_utc(issuance.expires_at) < now:
            return "INVALID", "Credential has expired", {}, [], issuer_names

        if (policy.co_attestation_required or chain.co_attestation_required) and not issuance.co_attested_by_org_id:
            return "INVALID", "Required co-attestation is missing", {}, [], issuer_names

        issuer_names.append(issuer_org.name)
        claims = payload.get("claims", {})
        verified_claims_list.append(claims)
        for attr in policy.required_attributes:
            if attr in cred.disclosed_attributes:
                merged_disclosed[attr] = cred.disclosed_attributes[attr]
            elif attr in claims:
                merged_disclosed[attr] = claims[attr]

    missing_attrs = [a for a in policy.required_attributes if a not in merged_disclosed]
    if missing_attrs:
        return (
            "INVALID",
            f"Missing required attributes: {', '.join(missing_attrs)}",
            merged_disclosed,
            [],
            issuer_names,
        )

    predicate_results: list[dict[str, Any]] = []
    for pred in policy.required_predicates:
        attr = pred["attribute"]
        op = pred["operator"]
        threshold = float(pred["value"])

        if policy.credential_type == "work_history" and attr == "months_of_experience":
            actual_val = sum(float(c.get(attr, 0) or 0) for c in verified_claims_list)
        else:
            raw = verified_claims_list[0].get(attr)
            if raw is None:
                return (
                    "INVALID",
                    f"Missing attribute '{attr}' for predicate evaluation",
                    merged_disclosed,
                    predicate_results,
                    issuer_names,
                )
            actual_val = float(raw)

        satisfied = _eval_predicate(actual_val, op, threshold)
        predicate_results.append(
            {
                "attribute": attr,
                "operator": op,
                "threshold": threshold,
                "satisfied": satisfied,
            }
        )
        if not satisfied:
            return (
                "INVALID",
                f"Predicate not satisfied: {attr} {op} {threshold}",
                merged_disclosed,
                predicate_results,
                issuer_names,
            )

    return "VALID", None, merged_disclosed, predicate_results, issuer_names
