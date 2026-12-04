from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select

from app.accreditation.service import resolve_trust_chain
from app.auth.dependencies import CurrentUserDep, DbDep, require_roles
from app.core.enums import UserRole
from app.core.identity_client import IdentityServiceClient, IdentityServiceError
from app.credential_definitions.models import CredentialDefinition
from app.credential_definitions.schemas import (
    CredentialDefinitionCreateRequest,
    CredentialDefinitionResponse,
    CredentialDefinitionStatusUpdateRequest,
)
from app.organisations.models import Organisation
from app.schemas.models import CredentialSchema
from app.users.models import User

router = APIRouter(prefix="/credential-definitions", tags=["Credential Definitions"])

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


@router.post(
    "", response_model=CredentialDefinitionResponse, status_code=status.HTTP_201_CREATED
)
def create_credential_definition(
    payload: CredentialDefinitionCreateRequest,
    issuer: IssuerDep,
    db: DbDep,
) -> CredentialDefinition:
    if not issuer.organisation_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Issuer user is not linked to an organisation",
        )

    schema = db.get(CredentialSchema, payload.schema_id)
    if not schema:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Schema not found"
        )

    chain = resolve_trust_chain(db, issuer.organisation_id)
    if not chain.valid:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Organisation is not accredited: {chain.reason}",
        )
    if schema.credential_type not in chain.effective_credential_types:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Organisation is not accredited for credential type '{schema.credential_type}'",
        )

    ledger_cred_def_id = payload.ledger_cred_def_id
    rev_reg_id: str | None = None
    if payload.publish_to_ledger and not ledger_cred_def_id:
        if not schema.ledger_schema_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Schema must be published to the Indy ledger before publishing a credential definition",
            )
        org = db.get(Organisation, issuer.organisation_id)
        issuer_did = org.did if (org and org.did and org.did.startswith("did:indy:")) else None
        try:
            res = IdentityServiceClient().register_credential_definition(
                issuer_id=issuer_did,
                schema_id=schema.ledger_schema_id,
                tag=payload.tag.strip(),
                support_revocation=payload.support_revocation,
                max_cred_num=payload.max_cred_num,
            )
            ledger_cred_def_id = res["credentialDefinitionId"]
            rev_reg_id = res.get("revocationRegistryDefinitionId")
        except IdentityServiceError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    cred_def = CredentialDefinition(
        organisation_id=issuer.organisation_id,
        schema_id=schema.id,
        tag=payload.tag.strip(),
        support_revocation=payload.support_revocation,
        ledger_cred_def_id=ledger_cred_def_id,
        rev_reg_id=rev_reg_id,
    )
    db.add(cred_def)
    db.commit()
    db.refresh(cred_def)
    return cred_def


@router.post("/{cred_def_id}/publish", response_model=CredentialDefinitionResponse)
def publish_credential_definition(
    cred_def_id: str,
    issuer: IssuerDep,
    db: DbDep,
    max_cred_num: int = 100,
) -> CredentialDefinition:
    cred_def = db.get(CredentialDefinition, cred_def_id)
    if not cred_def or cred_def.organisation_id != issuer.organisation_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Credential definition not found for this organisation",
        )
    if cred_def.ledger_cred_def_id:
        return cred_def
    schema = db.get(CredentialSchema, cred_def.schema_id)
    if not schema or not schema.ledger_schema_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Parent schema must be published to Indy ledger first",
        )
    org = db.get(Organisation, issuer.organisation_id)
    issuer_did = org.did if (org and org.did and org.did.startswith("did:indy:")) else None
    try:
        res = IdentityServiceClient().register_credential_definition(
            issuer_id=issuer_did,
            schema_id=schema.ledger_schema_id,
            tag=cred_def.tag,
            support_revocation=cred_def.support_revocation,
            max_cred_num=max_cred_num,
        )
    except IdentityServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    cred_def.ledger_cred_def_id = res["credentialDefinitionId"]
    cred_def.rev_reg_id = res.get("revocationRegistryDefinitionId")
    db.commit()
    db.refresh(cred_def)
    return cred_def


@router.get("", response_model=list[CredentialDefinitionResponse])
def list_credential_definitions(
    current_user: CurrentUserDep, db: DbDep
) -> list[CredentialDefinition]:
    if current_user.role in {
        UserRole.GOVERNANCE_ADMIN.value,
        UserRole.VERIFIER.value,
    }:
        return list(
            db.scalars(
                select(CredentialDefinition).order_by(
                    CredentialDefinition.created_at.desc()
                )
            )
        )
    if not current_user.organisation_id:
        return []
    return list(
        db.scalars(
            select(CredentialDefinition)
            .where(
                CredentialDefinition.organisation_id == current_user.organisation_id
            )
            .order_by(CredentialDefinition.created_at.desc())
        )
    )


@router.get("/{cred_def_id}", response_model=CredentialDefinitionResponse)
def get_credential_definition(
    cred_def_id: str, current_user: CurrentUserDep, db: DbDep
) -> CredentialDefinition:
    _ = current_user
    cred_def = db.get(CredentialDefinition, cred_def_id)
    if not cred_def:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Credential definition not found",
        )
    return cred_def


@router.patch("/{cred_def_id}/status", response_model=CredentialDefinitionResponse)
def update_cred_def_status(
    cred_def_id: str,
    payload: CredentialDefinitionStatusUpdateRequest,
    current_user: CurrentUserDep,
    db: DbDep,
) -> CredentialDefinition:
    cred_def = db.get(CredentialDefinition, cred_def_id)
    if not cred_def:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Credential definition not found",
        )
    if (
        current_user.role != UserRole.GOVERNANCE_ADMIN.value
        and current_user.organisation_id != cred_def.organisation_id
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to update this credential definition",
        )
    cred_def.status = payload.status
    db.commit()
    db.refresh(cred_def)
    return cred_def
