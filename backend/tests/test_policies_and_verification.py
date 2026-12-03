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


def test_online_verification_with_selective_disclosure_predicates_and_replay_protection(client):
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
        client, "raju@worker.in", "Raju", "WorkerPass123!", "worker"
    )
    verifier_h = _register_and_login(
        client, "desk@welfare.gov.in", "Welfare Desk", "VerPass123!", "verifier"
    )

    # Setup schemas, root, 3-tier hierarchy, cred-def
    schemas = client.post("/api/v1/schemas/bootstrap-defaults", headers=admin_h).json()
    work_schema = next(s for s in schemas if s["credential_type"] == "work_history")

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

    cd_id = client.post(
        "/api/v1/credential-definitions",
        headers=emp_h,
        json={"schema_id": work_schema["id"], "tag": "mason"},
    ).json()["id"]

    # Issue two work_history credentials (20 + 18 = 38 months)
    envs = []
    for idx, months in enumerate((20, 18)):
        env = client.post(
            "/api/v1/credentials/offers",
            headers=emp_h,
            json={
                "cred_def_id": cd_id,
                "worker_reference": "wrk-raju",
                "claims": {
                    "employer_reference": f"BuildCorp-{idx}",
                    "employment_start": "2023-01-01",
                    "employment_end": "2024-09-01",
                    "work_category": "masonry",
                    "months_of_experience": months,
                    "employment_claim": "Mason",
                },
            },
        ).json()
        offer_id = env["issuance"]["id"]
        client.post(f"/api/v1/credentials/offers/{offer_id}/co-attest", headers=ngo_h)
        client.post(
            f"/api/v1/credentials/offers/{offer_id}/accept",
            headers=worker_h,
            json={"claims": {}},
        )
        envs.append(env["signed_credential_preview"])

    # Bootstrap default policies and select Work History 36+ Months
    pols = client.post("/api/v1/policies/bootstrap-defaults", headers=verifier_h).json()
    work_pol = next(p for p in pols if p["credential_type"] == "work_history")

    # 1. Valid multi-credential presentation (38 >= 36 months)
    req1 = client.post(
        "/api/v1/verification/requests",
        headers=verifier_h,
        json={"policy_id": work_pol["id"], "purpose": "Verify 36+ months"},
    ).json()
    ver1 = client.post(
        "/api/v1/verification/verify",
        headers=verifier_h,
        json={
            "proof_request_id": req1["id"],
            "nonce": req1["nonce"],
            "credentials": [
                {
                    "payload": envs[0]["payload"],
                    "signature": envs[0]["signature"],
                    "disclosed_attributes": {"work_category": "masonry"},
                },
                {
                    "payload": envs[1]["payload"],
                    "signature": envs[1]["signature"],
                    "disclosed_attributes": {"work_category": "masonry"},
                },
            ],
        },
    ).json()
    assert ver1["outcome"] == "VALID"
    assert ver1["predicate_results"][0]["satisfied"] is True

    # 2. Replay attack with same nonce -> INVALID
    replay = client.post(
        "/api/v1/verification/verify",
        headers=verifier_h,
        json={
            "proof_request_id": req1["id"],
            "nonce": req1["nonce"],
            "credentials": [
                {
                    "payload": envs[0]["payload"],
                    "signature": envs[0]["signature"],
                    "disclosed_attributes": {"work_category": "masonry"},
                }
            ],
        },
    ).json()
    assert replay["outcome"] == "INVALID"
    assert "replay" in replay["reason"].lower()

    # 3. Single credential with 20 months (< 36) -> INVALID
    req2 = client.post(
        "/api/v1/verification/requests",
        headers=verifier_h,
        json={"policy_id": work_pol["id"]},
    ).json()
    ver2 = client.post(
        "/api/v1/verification/verify",
        headers=verifier_h,
        json={
            "proof_request_id": req2["id"],
            "nonce": req2["nonce"],
            "credentials": [
                {
                    "payload": envs[0]["payload"],
                    "signature": envs[0]["signature"],
                    "disclosed_attributes": {"work_category": "masonry"},
                }
            ],
        },
    ).json()
    assert ver2["outcome"] == "INVALID"
    assert "Predicate not satisfied" in ver2["reason"]
