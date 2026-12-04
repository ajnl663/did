from sqlalchemy import select

from app.audit.models import AuditLog
from app.audit.service import verify_audit_chain
from app.core.database import get_db


def _register_and_login(client, email: str, full_name: str, password: str, role: str):
    reg_res = client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "full_name": full_name,
            "password": password,
            "role": role,
        },
    )
    assert reg_res.status_code == 201, reg_res.text
    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password},
    )
    assert login_res.status_code == 200, login_res.text
    return {"Authorization": f"Bearer {login_res.json()['access_token']}"}


def test_schemas_cred_defs_co_attested_issuance_and_audit_chain(client):
    admin_h = _register_and_login(
        client, "root@didwork.org", "Root Admin", "AdminPass123!", "governance_admin"
    )
    board_h = _register_and_login(
        client, "board@welfare.gov.in", "Welfare Board", "BoardPass123!", "tier1_authority"
    )
    ngo_h = _register_and_login(
        client, "coord@seva.org", "Seva NGO", "NgoPass123!", "tier2_issuer"
    )
    emp_h = _register_and_login(
        client, "hr@build.in", "BuildCorp", "EmpPass123!", "tier3_issuer"
    )
    worker_h = _register_and_login(
        client, "raju@worker.in", "Raju Mason", "WorkerPass123!", "worker"
    )

    # 1. Bootstrap default 4 schemas and verify immutability
    schemas_res = client.post("/api/v1/schemas/bootstrap-defaults", headers=admin_h)
    assert schemas_res.status_code == 200
    schemas = schemas_res.json()
    assert len(schemas) == 4
    work_schema = next(s for s in schemas if s["credential_type"] == "work_history")
    skill_schema = next(s for s in schemas if s["credential_type"] == "skill")

    dup_schema = client.post(
        "/api/v1/schemas",
        headers=admin_h,
        json={
            "name": "didwork_work_history",
            "version": "1.0",
            "credential_type": "work_history",
            "attributes": ["x"],
        },
    )
    assert dup_schema.status_code == 409

    # 2. Root -> Board -> NGO -> Employer
    client.post("/api/v1/accreditation/root/initialize", headers=admin_h, json={})
    board = client.post(
        "/api/v1/organisations",
        headers=board_h,
        json={"name": "Welfare Board", "org_type": "welfare_board", "tier": 1},
    ).json()
    ngo = client.post(
        "/api/v1/organisations",
        headers=ngo_h,
        json={"name": "Seva NGO", "org_type": "ngo", "tier": 2},
    ).json()
    emp = client.post(
        "/api/v1/organisations",
        headers=emp_h,
        json={"name": "BuildCorp", "org_type": "employer", "tier": 3},
    ).json()
    for org in (board, ngo, emp):
        client.patch(
            f"/api/v1/organisations/{org['id']}/status",
            headers=admin_h,
            json={"status": "approved"},
        )

    client.post(
        "/api/v1/accreditation",
        headers=admin_h,
        json={
            "child_org_id": board["id"],
            "permitted_credential_types": ["work_history"],
            "can_delegate": True,
        },
    )
    client.post(
        "/api/v1/accreditation",
        headers=board_h,
        json={
            "child_org_id": ngo["id"],
            "permitted_credential_types": ["work_history"],
            "can_delegate": True,
        },
    )
    client.post(
        "/api/v1/accreditation",
        headers=ngo_h,
        json={
            "child_org_id": emp["id"],
            "permitted_credential_types": ["work_history"],
            "can_delegate": False,
            "co_attestation_required": True,
        },
    )

    # 3. Employer cannot create cred-def for "skill" (not accredited for skill)
    forbidden_cd = client.post(
        "/api/v1/credential-definitions",
        headers=emp_h,
        json={"schema_id": skill_schema["id"], "tag": "mason"},
    )
    assert forbidden_cd.status_code == 403

    # Employer creates cred-def for "work_history"
    cd_res = client.post(
        "/api/v1/credential-definitions",
        headers=emp_h,
        json={"schema_id": work_schema["id"], "tag": "mason-v1"},
    )
    assert cd_res.status_code == 201
    cred_def_id = cd_res.json()["id"]

    # 4. Employer issues work_history offer -> starts in pending_co_attestation
    offer_res = client.post(
        "/api/v1/credentials/offers",
        headers=emp_h,
        json={
            "cred_def_id": cred_def_id,
            "worker_reference": "wrk-raju-001",
            "claims": {
                "employer_reference": "BuildCorp-MH",
                "employment_start": "2022-01-01",
                "employment_end": "2026-01-01",
                "work_category": "masonry",
                "months_of_experience": 48,
                "employment_claim": "Senior Mason",
            },
        },
    )
    assert offer_res.status_code == 201, offer_res.text
    envelope = offer_res.json()
    offer_id = envelope["issuance"]["id"]
    assert envelope["issuance"]["status"] == "pending_co_attestation"
    assert envelope["signed_credential_preview"]["signature"]

    # Worker cannot accept before NGO co-attestation
    premature = client.post(
        f"/api/v1/credentials/offers/{offer_id}/accept",
        headers=worker_h,
        json={"claims": {}},
    )
    assert premature.status_code == 400

    # NGO sees the pending co-attestation offer in its queue
    pending_res = client.get(
        "/api/v1/credentials/pending-co-attestation", headers=ngo_h
    )
    assert pending_res.status_code == 200
    assert any(item["id"] == offer_id for item in pending_res.json())

    # NGO co-attests -> offered
    co_res = client.post(
        f"/api/v1/credentials/offers/{offer_id}/co-attest", headers=ngo_h
    )
    assert co_res.status_code == 200
    assert co_res.json()["status"] == "offered"

    pending_after = client.get(
        "/api/v1/credentials/pending-co-attestation", headers=ngo_h
    )
    assert pending_after.status_code == 200
    assert not any(item["id"] == offer_id for item in pending_after.json())

    # Worker accepts -> issued
    accept_res = client.post(
        f"/api/v1/credentials/offers/{offer_id}/accept",
        headers=worker_h,
        json={"claims": {}},
    )
    assert accept_res.status_code == 200
    assert accept_res.json()["status"] == "issued"

    # 5. Bulk issuance (2 offers)
    bulk_res = client.post(
        "/api/v1/credentials/offers/bulk",
        headers=emp_h,
        json={
            "cred_def_id": cred_def_id,
            "items": [
                {
                    "cred_def_id": cred_def_id,
                    "worker_reference": "wrk-002",
                    "claims": {
                        "employer_reference": "BuildCorp-MH",
                        "employment_start": "2023-01-01",
                        "employment_end": "2025-01-01",
                        "work_category": "plumbing",
                        "months_of_experience": 24,
                        "employment_claim": "Plumber",
                    },
                },
                {
                    "cred_def_id": cred_def_id,
                    "worker_reference": "wrk-003",
                    "claims": {
                        "employer_reference": "BuildCorp-MH",
                        "employment_start": "2024-01-01",
                        "employment_end": "2025-06-01",
                        "work_category": "carpentry",
                        "months_of_experience": 17,
                        "employment_claim": "Carpenter",
                    },
                },
            ],
        },
    )
    assert bulk_res.status_code == 201
    assert len(bulk_res.json()) == 2

    # 6. Verify hash-chained audit log integrity
    verify_res = client.get("/api/v1/audit/verify", headers=admin_h)
    assert verify_res.status_code == 200
    verify_data = verify_res.json()
    assert verify_data["valid"] is True
    assert verify_data["total_records"] == 5

    # Tamper with an audit record directly in DB and verify detection
    override_gen = client.app.dependency_overrides[get_db]
    db = next(override_gen())
    try:
        first_log = db.scalar(select(AuditLog).order_by(AuditLog.sequence_number.asc()))
        first_log.result = "tampered"
        db.commit()
        tamper_check = verify_audit_chain(db)
        assert tamper_check["valid"] is False
        assert tamper_check["broken_at_sequence"] == 1
    finally:
        db.close()
