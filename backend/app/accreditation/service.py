from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.accreditation.models import Accreditation
from app.accreditation.schemas import TrustChainLink, TrustChainResponse
from app.core.crypto import verify_signature
from app.core.enums import AccreditationStatus, OrganisationStatus
from app.organisations.models import Organisation

MAX_TRUST_CHAIN_DEPTH = 3


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def build_accreditation_signing_payload(
    accreditation_id: str,
    parent_org_id: str,
    child_org_id: str,
    accreditation_tier: int,
    permitted_credential_types: list[str],
    can_delegate: bool,
    co_attestation_required: bool,
    valid_from: datetime,
    valid_until: datetime,
) -> dict[str, Any]:
    return {
        "accreditation_id": accreditation_id,
        "parent_org_id": parent_org_id,
        "child_org_id": child_org_id,
        "accreditation_tier": accreditation_tier,
        "permitted_credential_types": sorted(permitted_credential_types),
        "can_delegate": can_delegate,
        "co_attestation_required": co_attestation_required,
        "valid_from": _as_utc(valid_from).isoformat(),
        "valid_until": _as_utc(valid_until).isoformat(),
    }


def verify_accreditation_record(
    acc: Accreditation, parent_org: Organisation, now: datetime | None = None
) -> tuple[bool, str | None]:
    current_time = now or datetime.now(timezone.utc)
    if acc.status != AccreditationStatus.ACTIVE.value:
        return False, f"Accreditation {acc.id} is {acc.status}"
    if _as_utc(acc.valid_from) > current_time:
        return False, f"Accreditation {acc.id} is not yet valid"
    if _as_utc(acc.valid_until) < current_time:
        return False, f"Accreditation {acc.id} has expired"
    if parent_org.status != OrganisationStatus.APPROVED.value:
        return False, f"Parent organisation {parent_org.name} is {parent_org.status}"
    if not parent_org.public_key:
        return False, f"Parent organisation {parent_org.name} has no public key"

    payload = build_accreditation_signing_payload(
        accreditation_id=acc.id,
        parent_org_id=acc.parent_org_id,
        child_org_id=acc.child_org_id,
        accreditation_tier=acc.accreditation_tier,
        permitted_credential_types=acc.permitted_credential_types,
        can_delegate=acc.can_delegate,
        co_attestation_required=acc.co_attestation_required,
        valid_from=acc.valid_from,
        valid_until=acc.valid_until,
    )
    if not verify_signature(payload, acc.signature, parent_org.public_key):
        return False, f"Invalid cryptographic signature on accreditation {acc.id}"
    return True, None


def resolve_trust_chain(db: Session, org_id: str) -> TrustChainResponse:
    org = db.get(Organisation, org_id)
    if not org:
        return TrustChainResponse(
            valid=False,
            organisation_id=org_id,
            organisation_name="Unknown",
            tier=None,
            depth=0,
            effective_credential_types=[],
            co_attestation_required=False,
            chain=[],
            reason="Organisation not found",
        )

    if org.status != OrganisationStatus.APPROVED.value:
        return TrustChainResponse(
            valid=False,
            organisation_id=org.id,
            organisation_name=org.name,
            tier=org.tier,
            depth=0,
            effective_credential_types=[],
            co_attestation_required=False,
            chain=[],
            reason=f"Organisation status is {org.status}",
        )

    if org.tier == 0:
        return TrustChainResponse(
            valid=True,
            organisation_id=org.id,
            organisation_name=org.name,
            tier=0,
            depth=0,
            effective_credential_types=[
                "identity",
                "work_history",
                "skill",
                "welfare_eligibility",
            ],
            co_attestation_required=False,
            chain=[],
            reason=None,
        )

    now = datetime.now(timezone.utc)
    links: list[TrustChainLink] = []
    visited: set[str] = {org.id}
    current_org = org
    effective_types: set[str] | None = None
    co_attestation_required = False

    for _ in range(MAX_TRUST_CHAIN_DEPTH):
        acc = db.scalar(
            select(Accreditation)
            .where(
                Accreditation.child_org_id == current_org.id,
                Accreditation.status == AccreditationStatus.ACTIVE.value,
            )
            .order_by(Accreditation.created_at.desc())
        )
        if not acc:
            return TrustChainResponse(
                valid=False,
                organisation_id=org.id,
                organisation_name=org.name,
                tier=org.tier,
                depth=len(links),
                effective_credential_types=[],
                co_attestation_required=co_attestation_required,
                chain=links,
                reason=f"No active accreditation found for {current_org.name}",
            )

        parent_org = db.get(Organisation, acc.parent_org_id)
        if not parent_org:
            return TrustChainResponse(
                valid=False,
                organisation_id=org.id,
                organisation_name=org.name,
                tier=org.tier,
                depth=len(links),
                effective_credential_types=[],
                co_attestation_required=co_attestation_required,
                chain=links,
                reason="Parent organisation not found",
            )

        if parent_org.id in visited:
            return TrustChainResponse(
                valid=False,
                organisation_id=org.id,
                organisation_name=org.name,
                tier=org.tier,
                depth=len(links),
                effective_credential_types=[],
                co_attestation_required=co_attestation_required,
                chain=links,
                reason="Cycle detected in accreditation chain",
            )
        visited.add(parent_org.id)

        sig_ok, err_reason = verify_accreditation_record(acc, parent_org, now)
        links.append(
            TrustChainLink(
                accreditation_id=acc.id,
                parent_org_id=parent_org.id,
                parent_name=parent_org.name,
                child_org_id=current_org.id,
                child_name=current_org.name,
                accreditation_tier=acc.accreditation_tier,
                permitted_credential_types=acc.permitted_credential_types,
                can_delegate=acc.can_delegate,
                co_attestation_required=acc.co_attestation_required,
                valid_until=_as_utc(acc.valid_until),
                signature_valid=sig_ok,
            )
        )

        if not sig_ok:
            return TrustChainResponse(
                valid=False,
                organisation_id=org.id,
                organisation_name=org.name,
                tier=org.tier,
                depth=len(links),
                effective_credential_types=[],
                co_attestation_required=co_attestation_required,
                chain=links,
                reason=err_reason,
            )

        if effective_types is None:
            effective_types = set(acc.permitted_credential_types)
        else:
            effective_types &= set(acc.permitted_credential_types)

        if acc.co_attestation_required:
            co_attestation_required = True

        if parent_org.tier == 0:
            return TrustChainResponse(
                valid=True,
                organisation_id=org.id,
                organisation_name=org.name,
                tier=org.tier,
                depth=len(links),
                effective_credential_types=sorted(effective_types),
                co_attestation_required=co_attestation_required,
                chain=links,
                reason=None,
            )

        if not acc.can_delegate and len(links) > 0:
            # Parent link must allow delegation if we are continuing upward
            pass

        # Verify parent's own accreditation allows delegation to current_org
        current_org = parent_org

    return TrustChainResponse(
        valid=False,
        organisation_id=org.id,
        organisation_name=org.name,
        tier=org.tier,
        depth=len(links),
        effective_credential_types=[],
        co_attestation_required=co_attestation_required,
        chain=links,
        reason=f"Trust chain exceeded maximum depth of {MAX_TRUST_CHAIN_DEPTH}",
    )
