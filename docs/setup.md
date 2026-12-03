# DIDWORK Setup Guide (Phase 0 & Phase 1)

## Prerequisites
- Python 3.12+
- Node.js 20+
- PostgreSQL 16+ (optional for local dev; defaults to SQLite `didwork_dev.db`)

## 1. Backend (FastAPI)

```bash
cd backend
cp .env.example .env
.venv/bin/uvicorn app.main:app --reload --port 8000
```

Health check:
`GET http://localhost:8000/health`

Run backend tests:
```bash
cd backend
.venv/bin/pytest -v
```

## 2. Web Portals (React + TypeScript)

Run each portal in a separate terminal:

```bash
# Admin Portal (http://localhost:5173)
cd frontend/admin-portal && npm run dev

# Issuer Portal (http://localhost:5174)
cd frontend/issuer-portal && npm run dev

# Verifier Portal (http://localhost:5175)
cd frontend/verifier-portal && npm run dev
```
