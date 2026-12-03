from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from app.accreditation.router import router as accreditation_router
from app.audit.router import router as audit_router
from app.auth.router import router as auth_router
from app.core.config import get_settings
from app.core.database import Base, SessionLocal, engine
from app.credential_definitions.router import router as cred_def_router
from app.credentials.router import router as credentials_router
from app.did.router import router as did_router
from app.organisations.router import router as organisations_router
from app.policies.router import router as policies_router
from app.recovery.router import router as recovery_router
from app.revocation.router import router as revocation_router
from app.schemas.router import router as schemas_router
from app.trust_bundles.router import router as trust_bundles_router
from app.verification.router import router as verification_router

settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    yield


app = FastAPI(
    title=settings.app_name,
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/", tags=["Health"])
def root() -> dict[str, str]:
    return {
        "service": settings.app_name,
        "status": "running",
        "health": "/health",
        "docs": "/docs",
    }


@app.get("/health", tags=["Health"])
def health_check() -> dict[str, str]:
    with SessionLocal() as db:
        db.execute(text("SELECT 1"))
    return {
        "status": "ok",
        "service": settings.app_name,
        "environment": settings.environment,
        "database": "connected",
    }


app.include_router(auth_router, prefix="/api/v1")
app.include_router(organisations_router, prefix="/api/v1")
app.include_router(accreditation_router, prefix="/api/v1")
app.include_router(did_router, prefix="/api/v1")
app.include_router(schemas_router, prefix="/api/v1")
app.include_router(cred_def_router, prefix="/api/v1")
app.include_router(credentials_router, prefix="/api/v1")
app.include_router(audit_router, prefix="/api/v1")
app.include_router(policies_router, prefix="/api/v1")
app.include_router(verification_router, prefix="/api/v1")
app.include_router(trust_bundles_router, prefix="/api/v1")
app.include_router(revocation_router, prefix="/api/v1")
app.include_router(recovery_router, prefix="/api/v1")
