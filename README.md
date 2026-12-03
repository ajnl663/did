# DIDWORK — Offline-Verifiable Self-Sovereign Identity Platform

DIDWORK is an offline-verifiable Self-Sovereign Identity (SSI) platform designed primarily for informal and migrant workers in India.

## Repository Structure

- `backend/` — FastAPI business backend, PostgreSQL/SQLAlchemy models, RBAC, governance, trust-bundle & audit services
- `frontend/` — React + TypeScript web portals:
  - `issuer-portal/` — Credential issuance & worker management
  - `verifier-portal/` — Policy configuration, online & offline QR verification
  - `admin-portal/` — Root governance, accreditation, trust bundles & audit logs
- `identity-service/` — Node.js + TypeScript Hyperledger Credo / AnonCreds / Indy VDR agent service
- `offline-verifier/` — Standalone offline trust-bundle, QR-frame transport, reconstruction, and verification engine
- `mobile/bifold-wallet/` — Customised OpenWallet Foundation Bifold mobile wallet
- `infrastructure/` — Docker Compose, PostgreSQL, Redis, and Indy development network configs
- `docs/` — Architecture, setup, API, security, and testing documentation
