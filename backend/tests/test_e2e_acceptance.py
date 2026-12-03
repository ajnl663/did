from app.core.crypto import verify_signature
from app.revocation.service import is_index_revoked


def _reg_login(client, email: str, full_name: str, password: str, role: str):
    r1 = client.post(
        "/api/v1/auth/register",
        json={"email": email, "full_name": full_name, "password": password, "role": role},
    )
    assert r1.status_code == 201, r1.text
    r2 = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert r2.status_code == 200, r2.text
    return {"Authorization": f"Bearer {r2.json()['access_token']}"}


def test_end_to_end_didwork_acceptance_scenario(client):
    # 1. Governance admin, Tier 1, Tier 2, Tier 3, Worker, Verifier
    admin_h = _reg_login(client, "root@didwork.org", "Root Admin", "AdminPass123!", "governance_admin")
    board_h = _reg_login(client, "board@mh.gov.in", "MH Welfare Board", "BoardPass123!", "tier1_authority")
    ngo_h = _reg_login(client, "ngo@seva.org", "Seva NGO", "NgoPass123!", "tier2_issuer")
    emp_h = _reg_login(client, "hr@build.in", "BuildCorp", "EmpPass123!", "tier3_issuer")
    worker_h = _reg_login(client, "raju@worker.in", "Raju", "WorkerPass123!", "worker")
    verifier_h = _reg_login(client, "desk@welfare.in", "Welfare Desk", "VerPass123!", "verifier")

    # 2. Root Authority & Default Schemas
    root = client.post("/api/v1/accreditation/root/initialize", headers=admin_h, json={}).json()
    schemas = client.post("/api/v1/schemas/bootstrap-defaults", headers=admin_h).json()
    work_schema = next(s for s in schemas if s["credential_type"] == "work_history")

    # 3. Tiered Organisations & Accreditations (0 -> 1 -> 2 -> 3)
    board = client.post(
        "/api/v1/organisations",
        headers=board_h,
        json={"name": "MH Welfare Board", "org_type": "welfare_board", "tier": 1},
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
        json={"child_org_id": board["id"], "permitted_credential_types": ["work_history"], "can_delegate": True},
    )
    client.post(
        "/api/v1/accreditation",
        headers=board_h,
        json={"child_org_id": ngo["id"], "permitted_credential_types": ["work_history"], "can_delegate": True},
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

    # 4. Employer creates cred-def and issues 48-month work_history credential
    cd_id = client.post(
        "/api/v1/credential-definitions",
        headers=emp_h,
        json={"schema_id": work_schema["id"], "tag": "mason-v1"},
    ).json()["id"]

    offer_env = client.post(
        "/api/v1/credentials/offers",
        headers=emp_h,
        json={
            "cred_def_id": cd_id,
            "worker_reference": "wrk-raju-001",
            "claims": {
                "employer_reference": "BuildCorp",
                "employment_start": "2022-01-01",
                "employment_end": "2026-01-01",
                "work_category": "masonry",
                "months_of_experience": 48,
                "employment_claim": "Mason",
            },
        },
    ).json()
    cred_id = offer_env["issuance"]["id"]
    rev_idx = offer_env["issuance"]["revocation_index"]

    client.post(f"/api/v1/credentials/offers/{cred_id}/co-attest", headers=ngo_h)
    client.post(f"/api/v1/credentials/offers/{cred_id}/accept", headers=worker_h, json={"claims": {}})

    # 5. Policy & Trust Bundle v1
    pols = client.post("/api/v1/policies/bootstrap-defaults", headers=verifier_h).json()
    work_pol = next(p for p in pols if p["credential_type"] == "work_history")
    req = client.post("/api/v1/verification/requests", headers=verifier_h, json={"policy_id": work_pol["id"]}).json()
    ver_res = client.post(
        "/api/v1/verification/verify",
        headers=verifier_h,
        json={
            "proof_request_id": req["id"],
            "nonce": req["nonce"],
            "credentials": [
                {
                    "payload": offer_env["signed_credential_preview"]["payload"],
                    "signature": offer_env["signed_credential_preview"]["signature"],
                    "disclosed_attributes": {"work_category": "masonry"},
                }
            ],
        },
    ).json()
    assert ver_res["outcome"] == "VALID"

    b1 = client.post("/api/v1/trust-bundles/publish", headers=admin_h).json()
    assert verify_signature(b1["payload"], b1["signature"], root["public_key"])

    # 6. Worker Encrypted Backup & NGO-Assisted Recovery (revokes old cred & updates status list)
    backup_res = client.post(
        "/api/v1/recovery/backups",
        headers=worker_h,
        json={
            "worker_reference": "wrk-raju-001",
            "encrypted_blob": "ENC_AES_GCM_BLOB_BASE64_DATA_1234567890",
            "ngo_delegate_org_id": ngo["id"],
        },
    )
    assert backup_res.status_code == 201
    rec_req = client.post(
        "/api/v1/recovery/requests",
        headers=worker_h,
        json={"worker_reference": "wrk-raju-001", "old_credential_ids": [cred_id]},
    ).json()
    rec_done = client.post(
        f"/api/v1/recovery/requests/{rec_req['id']}/complete", headers=ngo_h
    ).json()
    assert rec_done["status"] == "completed"

    # 7. Trust Bundle v2 contains compressed signed status list marking rev_idx as revoked
    b2 = client.post("/api/v1/trust-bundles/publish", headers=admin_h).json()
    assert cred_id in b2["payload"]["revocation"]["revoked_credential_ids"]
    sl_list = b2["payload"]["revocation"]["status_lists"]
    assert len(sl_list) == 1
    assert is_index_revoked(sl_list[0]["encoded_list"], rev_idx) is True

    # 8. Audit Chain Integrity verified across entire lifecycle
    audit_verify = client.get("/api/v1/audit/verify", headers=admin_h).json()
    assert audit_verify["valid"] is True
    assert audit_verify["total_records"] >= 7
