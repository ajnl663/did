"""
Idempotent demo data seeder for DIDWORK.
Run while the FastAPI backend is running on http://localhost:8000:
    cd backend && .venv/bin/python seed_demo.py
It populates users, organisations (Tier 0 -> 1 -> 2 -> 3), accreditations,
schemas, credential definitions, signed credentials, policies, and a signed
trust bundle, then writes ready-to-use test credentials to ../fake_credentials.md.
"""
import getpass
import json
import os
from pathlib import Path

import httpx

BASE_URL = "http://localhost:8000"

ACCOUNTS = [
    ("admin@didwork.org", "Root Admin", "AdminPass123!", "governance_admin"),
    ("board@welfare.gov.in", "MH Welfare Board", "BoardPass123!", "tier1_authority"),
    ("ngo@seva.org", "Seva NGO", "NgoPass123!", "tier2_issuer"),
    ("hr@buildcorp.in", "BuildCorp HR", "EmpPass123!", "tier3_issuer"),
    ("verifier@desk.in", "Welfare Desk Verifier", "VerPass123!", "verifier"),
    ("raju@worker.in", "Raju Mason", "WorkerPass123!", "worker"),
]


def reg_or_login(client: httpx.Client, email: str, name: str, pwd: str, role: str) -> dict:
    r = client.post(
        f"{BASE_URL}/api/v1/auth/register",
        json={"email": email, "full_name": name, "password": pwd, "role": role},
    )
    if r.status_code not in (201, 403, 409):
        raise RuntimeError(f"Register failed for {email}: {r.text}")

    login = client.post(
        f"{BASE_URL}/api/v1/auth/login",
        json={"email": email, "password": pwd},
    )
    login.raise_for_status()
    return {"Authorization": f"Bearer {login.json()['access_token']}"}


def ensure_org(client: httpx.Client, headers: dict, admin_h: dict, name: str, org_type: str, tier: int) -> dict:
    existing = client.get(f"{BASE_URL}/api/v1/organisations", headers=headers).json()
    if existing:
        org = existing[0]
    else:
        res = client.post(
            f"{BASE_URL}/api/v1/organisations",
            headers=headers,
            json={"name": name, "org_type": org_type, "tier": tier},
        )
        res.raise_for_status()
        org = res.json()

    if org["status"] != "approved":
        client.patch(
            f"{BASE_URL}/api/v1/organisations/{org['id']}/status",
            headers=admin_h,
            json={"status": "approved"},
        ).raise_for_status()
    return org


def main() -> None:
    with httpx.Client(timeout=15.0) as client:
        health = client.get(f"{BASE_URL}/health")
        health.raise_for_status()

        tokens = {}
        for email, name, pwd, role in ACCOUNTS:
            try:
                tokens[email] = reg_or_login(client, email, name, pwd, role)
            except httpx.HTTPStatusError as exc:
                if role == "governance_admin" and exc.response.status_code == 401:
                    print("A governance_admin already exists in the database.")
                    existing_email = os.environ.get("ADMIN_EMAIL") or input("Enter existing governance_admin email: ").strip()
                    existing_pwd = os.environ.get("ADMIN_PASSWORD") or getpass.getpass("Enter existing governance_admin password: ")
                    login = client.post(
                        f"{BASE_URL}/api/v1/auth/login",
                        json={"email": existing_email, "password": existing_pwd},
                    )
                    login.raise_for_status()
                    tokens[email] = {"Authorization": f"Bearer {login.json()['access_token']}"}
                else:
                    raise
        admin_h = tokens["admin@didwork.org"]
        board_h = tokens["board@welfare.gov.in"]
        ngo_h = tokens["ngo@seva.org"]
        emp_h = tokens["hr@buildcorp.in"]
        ver_h = tokens["verifier@desk.in"]
        worker_h = tokens["raju@worker.in"]

        # 1. Root Authority & Schemas
        client.post(f"{BASE_URL}/api/v1/accreditation/root/initialize", headers=admin_h, json={}).raise_for_status()
        schemas = client.post(f"{BASE_URL}/api/v1/schemas/bootstrap-defaults", headers=admin_h).json()
        work_schema = next(s for s in schemas if s["credential_type"] == "work_history")
        skill_schema = next(s for s in schemas if s["credential_type"] == "skill")

        # 2. Organisations
        board = ensure_org(client, board_h, admin_h, "Maharashtra Welfare Board", "welfare_board", 1)
        ngo = ensure_org(client, ngo_h, admin_h, "Seva NGO", "ngo", 2)
        emp = ensure_org(client, emp_h, admin_h, "BuildCorp Construction", "employer", 3)

        # 3. Accreditations (0 -> 1 -> 2 -> 3)
        existing_accs = client.get(f"{BASE_URL}/api/v1/accreditation", headers=admin_h).json()
        child_ids = {a["child_org_id"] for a in existing_accs if a["status"] == "active"}
        if board["id"] not in child_ids:
            client.post(
                f"{BASE_URL}/api/v1/accreditation",
                headers=admin_h,
                json={
                    "child_org_id": board["id"],
                    "permitted_credential_types": ["work_history", "skill", "welfare_eligibility", "identity"],
                    "can_delegate": True,
                },
            ).raise_for_status()
        if ngo["id"] not in child_ids:
            client.post(
                f"{BASE_URL}/api/v1/accreditation",
                headers=board_h,
                json={
                    "child_org_id": ngo["id"],
                    "permitted_credential_types": ["work_history", "skill", "identity"],
                    "can_delegate": True,
                },
            ).raise_for_status()
        if emp["id"] not in child_ids:
            client.post(
                f"{BASE_URL}/api/v1/accreditation",
                headers=ngo_h,
                json={
                    "child_org_id": emp["id"],
                    "permitted_credential_types": ["work_history"],
                    "can_delegate": False,
                    "co_attestation_required": True,
                },
            ).raise_for_status()

        # 4. Credential Definitions & Sample Signed Credentials
        emp_cds = client.get(f"{BASE_URL}/api/v1/credential-definitions", headers=emp_h).json()
        if emp_cds:
            work_cd_id = emp_cds[0]["id"]
        else:
            work_cd_id = client.post(
                f"{BASE_URL}/api/v1/credential-definitions",
                headers=emp_h,
                json={"schema_id": work_schema["id"], "tag": "mason-v1"},
            ).json()["id"]

        ngo_cds = client.get(f"{BASE_URL}/api/v1/credential-definitions", headers=ngo_h).json()
        if ngo_cds:
            skill_cd_id = ngo_cds[0]["id"]
        else:
            skill_cd_id = client.post(
                f"{BASE_URL}/api/v1/credential-definitions",
                headers=ngo_h,
                json={"schema_id": skill_schema["id"], "tag": "masonry-skill-v1"},
            ).json()["id"]

        # Issue & accept a 48-month work history credential
        work_offer = client.post(
            f"{BASE_URL}/api/v1/credentials/offers",
            headers=emp_h,
            json={
                "cred_def_id": work_cd_id,
                "worker_reference": "wrk-raju-001",
                "claims": {
                    "employer_reference": "BuildCorp-Mumbai",
                    "employment_start": "2022-01-01",
                    "employment_end": "2026-01-01",
                    "work_category": "masonry",
                    "months_of_experience": 48,
                    "employment_claim": "Senior Construction Mason",
                },
            },
        ).json()
        work_id = work_offer["issuance"]["id"]
        client.post(f"{BASE_URL}/api/v1/credentials/offers/{work_id}/co-attest", headers=ngo_h).raise_for_status()
        client.post(f"{BASE_URL}/api/v1/credentials/offers/{work_id}/accept", headers=worker_h, json={"claims": {}}).raise_for_status()

        # Issue & accept a Level 4 Skill credential
        skill_offer = client.post(
            f"{BASE_URL}/api/v1/credentials/offers",
            headers=ngo_h,
            json={
                "cred_def_id": skill_cd_id,
                "worker_reference": "wrk-raju-001",
                "claims": {
                    "skill_name": "Masonry",
                    "skill_level": 4,
                    "training_provider": "Seva NGO Training Centre",
                    "certification_date": "2025-05-10",
                },
            },
        ).json()
        skill_id = skill_offer["issuance"]["id"]
        client.post(f"{BASE_URL}/api/v1/credentials/offers/{skill_id}/accept", headers=worker_h, json={"claims": {}}).raise_for_status()

        # 5. Policies & Signed Trust Bundle
        client.post(f"{BASE_URL}/api/v1/policies/bootstrap-defaults", headers=ver_h).raise_for_status()
        bundle = client.post(f"{BASE_URL}/api/v1/trust-bundles/publish", headers=admin_h).json()

        out_path = Path(__file__).resolve().parent.parent / "fake_credentials.md"
        out_path.write_text(
            f"""# DIDWORK — Demo Accounts & Fake Credentials for Testing

Generated by `backend/seed_demo.py` (Signed Trust Bundle `v{bundle['version']}`).

---

## 1. Portal Login Accounts

| Portal | URL | Role | Email | Password |
| :--- | :--- | :--- | :--- | :--- |
| **Admin Portal** | `http://localhost:5173` | `governance_admin` | `admin@didwork.org` | `AdminPass123!` |
| **Issuer Portal (Tier 1)** | `http://localhost:5174` | `tier1_authority` | `board@welfare.gov.in` | `BoardPass123!` |
| **Issuer Portal (Tier 2 NGO)** | `http://localhost:5174` | `tier2_issuer` | `ngo@seva.org` | `NgoPass123!` |
| **Issuer Portal (Tier 3 Employer)** | `http://localhost:5174` | `tier3_issuer` | `hr@buildcorp.in` | `EmpPass123!` |
| **Verifier Portal** | `http://localhost:5175` | `verifier` | `verifier@desk.in` | `VerPass123!` |
| **Worker Account** | API / Wallet | `worker` | `raju@worker.in` | `WorkerPass123!` |

---

## 2. Ready-to-Paste Signed Work History Credential (48 Months)
Paste this JSON array into **Verifier Portal → Verify Credentials** (works in both **Online** and **Offline** modes using the *Work History 36+ Months* policy):

```json
{json.dumps([work_offer["signed_credential_preview"]], indent=2)}
```

---

## 3. Ready-to-Paste Signed Skill Credential (Level 4)
Use with the **Skill Level 3+** policy in **Verifier Portal**:

```json
{json.dumps([skill_offer["signed_credential_preview"]], indent=2)}
```
""",
            encoding="utf-8",
        )
        print(f"Seeded demo data successfully! Saved {out_path}")


if __name__ == "__main__":
    main()
