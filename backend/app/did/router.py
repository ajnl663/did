import httpx
from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel

from app.auth.dependencies import CurrentUserDep, DbDep
from app.core.config import get_settings
from app.core.enums import UserRole
from app.organisations.models import Organisation

router = APIRouter(prefix="/did", tags=["DID Management"])


class DidCreateRequest(BaseModel):
    method: str = "key"


@router.get("/status")
async def identity_service_status(current_user: CurrentUserDep) -> dict:
    _ = current_user
    settings = get_settings()
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            res = await client.get(f"{settings.identity_service_url}/health")
            res.raise_for_status()
            return res.json()
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Identity service unreachable: {exc}",
        ) from exc


@router.post("/organisations/{org_id}/create", status_code=status.HTTP_201_CREATED)
async def create_organisation_did(
    org_id: str,
    payload: DidCreateRequest,
    current_user: CurrentUserDep,
    db: DbDep,
) -> dict:
    if (
        current_user.role != UserRole.GOVERNANCE_ADMIN.value
        and current_user.organisation_id != org_id
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to manage DID for this organisation",
        )

    org = db.get(Organisation, org_id)
    if not org:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Organisation not found"
        )

    settings = get_settings()
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            res = await client.post(
                f"{settings.identity_service_url}/dids/create",
                json={"method": payload.method},
            )
            if res.status_code >= 400:
                detail = res.json().get("detail", res.text)
                raise HTTPException(status_code=res.status_code, detail=detail)
            data = res.json()
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Identity service unreachable: {exc}",
        ) from exc

    org.did = data["did"]
    db.commit()
    db.refresh(org)
    return {"organisation_id": org.id, "did": org.did, "didDocument": data.get("didDocument")}


@router.get("/resolve/{did:path}")
async def resolve_did(did: str, current_user: CurrentUserDep) -> dict:
    _ = current_user
    settings = get_settings()
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            res = await client.get(f"{settings.identity_service_url}/dids/resolve/{did}")
            if res.status_code >= 400:
                detail = res.json().get("detail", res.text)
                raise HTTPException(status_code=res.status_code, detail=detail)
            return res.json()
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Identity service unreachable: {exc}",
        ) from exc
