from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import or_, select

from app.auth.dependencies import CurrentUserDep, DbDep, require_roles
from app.core.enums import CredentialType, UserRole
from app.policies.models import VerificationPolicy
from app.policies.schemas import (
    PolicyCreateRequest,
    PolicyResponse,
    PolicyUpdateRequest,
)
from app.users.models import User

router = APIRouter(prefix="/policies", tags=["Verifier Policies"])

PolicyEditorDep = Annotated[
    User, Depends(require_roles(UserRole.GOVERNANCE_ADMIN, UserRole.VERIFIER))
]

DEFAULT_POLICIES = [
    {
        "name": "Welfare Eligibility (Table III)",
        "credential_type": CredentialType.WELFARE_ELIGIBILITY.value,
        "min_issuer_tier": 1,
        "max_chain_depth": 3,
        "co_attestation_required": False,
        "revocation_mechanism": "accumulator",
        "max_bundle_age_hours": 24,
        "stale_behavior": "flag",
        "required_attributes": ["eligibility_category"],
        "required_predicates": [],
        "accepted_issuer_categories": ["welfare_board", "government_authority"],
    },
    {
        "name": "Work History 36+ Months (Table III)",
        "credential_type": CredentialType.WORK_HISTORY.value,
        "min_issuer_tier": 3,
        "max_chain_depth": 3,
        "co_attestation_required": True,
        "revocation_mechanism": "accumulator",
        "max_bundle_age_hours": 168,
        "stale_behavior": "accept",
        "required_attributes": ["work_category"],
        "required_predicates": [
            {"attribute": "months_of_experience", "operator": ">=", "value": 36}
        ],
        "accepted_issuer_categories": [],
    },
    {
        "name": "Skill Level 3+ (Table III)",
        "credential_type": CredentialType.SKILL.value,
        "min_issuer_tier": 2,
        "max_chain_depth": 3,
        "co_attestation_required": False,
        "revocation_mechanism": "status_list",
        "max_bundle_age_hours": 168,
        "stale_behavior": "accept",
        "required_attributes": ["skill_name"],
        "required_predicates": [
            {"attribute": "skill_level", "operator": ">=", "value": 3}
        ],
        "accepted_issuer_categories": [],
    },
    {
        "name": "Identity Verification (Table III)",
        "credential_type": CredentialType.IDENTITY.value,
        "min_issuer_tier": 2,
        "max_chain_depth": 3,
        "co_attestation_required": False,
        "revocation_mechanism": "accumulator",
        "max_bundle_age_hours": 168,
        "stale_behavior": "accept",
        "required_attributes": ["worker_reference"],
        "required_predicates": [],
        "accepted_issuer_categories": [],
    },
]


@router.post("/bootstrap-defaults", response_model=list[PolicyResponse])
def bootstrap_default_policies(
    user: PolicyEditorDep, db: DbDep
) -> list[VerificationPolicy]:
    _ = user
    result: list[VerificationPolicy] = []
    for item in DEFAULT_POLICIES:
        existing = db.scalar(
            select(VerificationPolicy).where(
                VerificationPolicy.name == item["name"],
                VerificationPolicy.organisation_id.is_(None),
            )
        )
        if existing:
            result.append(existing)
            continue
        policy = VerificationPolicy(organisation_id=None, **item)
        db.add(policy)
        db.flush()
        result.append(policy)
    db.commit()
    return result


@router.post("", response_model=PolicyResponse, status_code=status.HTTP_201_CREATED)
def create_policy(
    payload: PolicyCreateRequest,
    user: PolicyEditorDep,
    db: DbDep,
) -> VerificationPolicy:
    policy = VerificationPolicy(
        name=payload.name.strip(),
        organisation_id=user.organisation_id,
        credential_type=payload.credential_type.value,
        min_issuer_tier=payload.min_issuer_tier,
        max_chain_depth=payload.max_chain_depth,
        co_attestation_required=payload.co_attestation_required,
        revocation_mechanism=payload.revocation_mechanism,
        max_bundle_age_hours=payload.max_bundle_age_hours,
        stale_behavior=payload.stale_behavior,
        required_attributes=payload.required_attributes,
        required_predicates=[p.model_dump() for p in payload.required_predicates],
        accepted_issuer_categories=payload.accepted_issuer_categories,
    )
    db.add(policy)
    db.commit()
    db.refresh(policy)
    return policy


@router.get("", response_model=list[PolicyResponse])
def list_policies(
    current_user: CurrentUserDep, db: DbDep
) -> list[VerificationPolicy]:
    if current_user.role == UserRole.GOVERNANCE_ADMIN.value:
        return list(
            db.scalars(
                select(VerificationPolicy).order_by(VerificationPolicy.created_at.desc())
            )
        )
    return list(
        db.scalars(
            select(VerificationPolicy)
            .where(
                or_(
                    VerificationPolicy.organisation_id.is_(None),
                    VerificationPolicy.organisation_id == current_user.organisation_id,
                )
            )
            .order_by(VerificationPolicy.created_at.desc())
        )
    )


@router.patch("/{policy_id}", response_model=PolicyResponse)
def update_policy(
    policy_id: str,
    payload: PolicyUpdateRequest,
    user: PolicyEditorDep,
    db: DbDep,
) -> VerificationPolicy:
    policy = db.get(VerificationPolicy, policy_id)
    if not policy:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Policy not found"
        )
    if (
        user.role != UserRole.GOVERNANCE_ADMIN.value
        and policy.organisation_id != user.organisation_id
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to modify this policy",
        )

    updates = payload.model_dump(exclude_unset=True)
    if "required_predicates" in updates and updates["required_predicates"] is not None:
        updates["required_predicates"] = [
            p if isinstance(p, dict) else p.model_dump()
            for p in updates["required_predicates"]
        ]
    for key, val in updates.items():
        setattr(policy, key, val)

    db.commit()
    db.refresh(policy)
    return policy
