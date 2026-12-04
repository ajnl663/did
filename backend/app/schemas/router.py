from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select

from app.auth.dependencies import CurrentUserDep, DbDep, require_roles
from app.core.enums import CredentialType, UserRole
from app.core.identity_client import IdentityServiceClient, IdentityServiceError
from app.schemas.models import CredentialSchema
from app.schemas.schemas import SchemaCreateRequest, SchemaResponse
from app.users.models import User

router = APIRouter(prefix="/schemas", tags=["Credential Schemas"])

GovernanceAdminDep = Annotated[User, Depends(require_roles(UserRole.GOVERNANCE_ADMIN))]

DEFAULT_SCHEMAS = [
    {
        "name": "didwork_identity",
        "version": "1.0",
        "credential_type": CredentialType.IDENTITY.value,
        "attributes": ["worker_reference", "name", "date_of_birth", "identity_claim"],
    },
    {
        "name": "didwork_work_history",
        "version": "1.0",
        "credential_type": CredentialType.WORK_HISTORY.value,
        "attributes": [
            "employer_reference",
            "employment_start",
            "employment_end",
            "work_category",
            "months_of_experience",
            "employment_claim",
        ],
    },
    {
        "name": "didwork_skill",
        "version": "1.0",
        "credential_type": CredentialType.SKILL.value,
        "attributes": [
            "skill_name",
            "skill_level",
            "training_provider",
            "certification_date",
        ],
    },
    {
        "name": "didwork_welfare_eligibility",
        "version": "1.0",
        "credential_type": CredentialType.WELFARE_ELIGIBILITY.value,
        "attributes": [
            "eligibility_category",
            "eligibility_period",
            "issuing_authority",
            "eligibility_claim",
        ],
    },
]


@router.post("/bootstrap-defaults", response_model=list[SchemaResponse])
def bootstrap_default_schemas(
    admin_user: GovernanceAdminDep,
    db: DbDep,
) -> list[CredentialSchema]:
    created_or_existing: list[CredentialSchema] = []
    for item in DEFAULT_SCHEMAS:
        existing = db.scalar(
            select(CredentialSchema).where(
                CredentialSchema.name == item["name"],
                CredentialSchema.version == item["version"],
            )
        )
        if existing:
            created_or_existing.append(existing)
            continue
        schema = CredentialSchema(
            name=item["name"],
            version=item["version"],
            credential_type=item["credential_type"],
            attributes=item["attributes"],
            created_by_user_id=admin_user.id,
        )
        db.add(schema)
        db.flush()
        created_or_existing.append(schema)
    db.commit()
    return created_or_existing


@router.post("", response_model=SchemaResponse, status_code=status.HTTP_201_CREATED)
def create_schema(
    payload: SchemaCreateRequest,
    admin_user: GovernanceAdminDep,
    db: DbDep,
) -> CredentialSchema:
    existing = db.scalar(
        select(CredentialSchema).where(
            CredentialSchema.name == payload.name.strip(),
            CredentialSchema.version == payload.version.strip(),
        )
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Schema name and version already exist; register a new version instead",
        )

    ledger_schema_id = payload.ledger_schema_id
    if payload.publish_to_ledger and not ledger_schema_id:
        try:
            res = IdentityServiceClient().register_schema(
                issuer_id=payload.issuer_did,
                name=payload.name.strip(),
                version=payload.version.strip(),
                attr_names=[a.strip() for a in payload.attributes if a.strip()],
            )
            ledger_schema_id = res["schemaId"]
        except IdentityServiceError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    schema = CredentialSchema(
        name=payload.name.strip(),
        version=payload.version.strip(),
        credential_type=payload.credential_type.value,
        attributes=[a.strip() for a in payload.attributes if a.strip()],
        ledger_schema_id=ledger_schema_id,
        created_by_user_id=admin_user.id,
    )
    db.add(schema)
    db.commit()
    db.refresh(schema)
    return schema


@router.post("/{schema_id}/publish", response_model=SchemaResponse)
def publish_schema_to_ledger(
    schema_id: str,
    admin_user: GovernanceAdminDep,
    db: DbDep,
    issuer_did: str | None = None,
) -> CredentialSchema:
    _ = admin_user
    schema = db.get(CredentialSchema, schema_id)
    if not schema:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Schema not found"
        )
    if schema.ledger_schema_id:
        return schema
    try:
        res = IdentityServiceClient().register_schema(
            issuer_id=issuer_did,
            name=schema.name,
            version=schema.version,
            attr_names=schema.attributes,
        )
    except IdentityServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    schema.ledger_schema_id = res["schemaId"]
    db.commit()
    db.refresh(schema)
    return schema


@router.get("", response_model=list[SchemaResponse])
def list_schemas(current_user: CurrentUserDep, db: DbDep) -> list[CredentialSchema]:
    _ = current_user
    return list(
        db.scalars(select(CredentialSchema).order_by(CredentialSchema.created_at.desc()))
    )


@router.get("/{schema_id}", response_model=SchemaResponse)
def get_schema(
    schema_id: str, current_user: CurrentUserDep, db: DbDep
) -> CredentialSchema:
    _ = current_user
    schema = db.get(CredentialSchema, schema_id)
    if not schema:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Schema not found")
    return schema
