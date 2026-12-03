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


def _setup_hierarchy_orgs(client):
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

    root_res = client.post(
        "/api/v1/accreditation/root/initialize", headers=admin_h, json={}
    )
    assert root_res.status_code == 200
    root = root_res.json()
    assert root["public_key"]
    assert "encrypted_private_key" not in root

    board = client.post(
        "/api/v1/organisations",
        headers=board_h,
        json={"name": "Maharashtra Welfare Board", "org_type": "welfare_board", "tier": 1},
    ).json()
    ngo = client.post(
        "/api/v1/organisations",
        headers=ngo_h,
        json={"name": "Seva NGO", "org_type": "ngo", "tier": 2},
    ).json()
    emp = client.post(
        "/api/v1/organisations",
        headers=emp_h,
        json={"name": "BuildCorp Construction", "org_type": "employer", "tier": 3},
    ).json()

    for org in (board, ngo, emp):
        res = client.patch(
            f"/api/v1/organisations/{org['id']}/status",
            headers=admin_h,
            json={"status": "approved"},
        )
        assert res.status_code == 200

    return admin_h, board_h, ngo_h, emp_h, board, ngo, emp


def test_full_three_tier_accreditation_and_revocation_cascade(client):
    admin_h, board_h, ngo_h, emp_h, board, ngo, emp = _setup_hierarchy_orgs(client)

    # 1. Root -> Tier 1 Welfare Board
    acc1 = client.post(
        "/api/v1/accreditation",
        headers=admin_h,
        json={
            "child_org_id": board["id"],
            "permitted_credential_types": ["work_history", "welfare_eligibility"],
            "can_delegate": True,
            "co_attestation_required": False,
        },
    )
    assert acc1.status_code == 201, acc1.text

    # 2. Tier 1 -> Tier 2 NGO (subset of types)
    acc2 = client.post(
        "/api/v1/accreditation",
        headers=board_h,
        json={
            "child_org_id": ngo["id"],
            "permitted_credential_types": ["work_history"],
            "can_delegate": True,
            "co_attestation_required": False,
        },
    )
    assert acc2.status_code == 201, acc2.text
    acc2_id = acc2.json()["id"]

    # 3. Tier 2 -> Tier 3 Employer
    acc3 = client.post(
        "/api/v1/accreditation",
        headers=ngo_h,
        json={
            "child_org_id": emp["id"],
            "permitted_credential_types": ["work_history"],
            "can_delegate": False,
            "co_attestation_required": True,
        },
    )
    assert acc3.status_code == 201, acc3.text

    # 4. Resolve Tier 3 trust chain -> valid, depth 3, all signatures verified
    chain_res = client.get(f"/api/v1/accreditation/chain/{emp['id']}", headers=emp_h)
    assert chain_res.status_code == 200
    chain = chain_res.json()
    assert chain["valid"] is True
    assert chain["depth"] == 3
    assert chain["effective_credential_types"] == ["work_history"]
    assert chain["co_attestation_required"] is True
    assert all(link["signature_valid"] for link in chain["chain"])

    # 5. Revoking Tier 1 -> Tier 2 invalidates Tier 2 AND downstream Tier 3
    rev_res = client.post(
        f"/api/v1/accreditation/{acc2_id}/revoke",
        headers=board_h,
        json={"reason": "Audit non-compliance"},
    )
    assert rev_res.status_code == 200
    assert rev_res.json()["status"] == "revoked"

    broken_chain = client.get(
        f"/api/v1/accreditation/chain/{emp['id']}", headers=emp_h
    ).json()
    assert broken_chain["valid"] is False


def test_delegation_scope_and_tier3_restrictions(client):
    admin_h, board_h, ngo_h, emp_h, board, ngo, emp = _setup_hierarchy_orgs(client)

    client.post(
        "/api/v1/accreditation",
        headers=admin_h,
        json={
            "child_org_id": board["id"],
            "permitted_credential_types": ["work_history"],
            "can_delegate": True,
        },
    )

    # Tier 1 cannot grant "welfare_eligibility" since it only has "work_history"
    out_of_scope = client.post(
        "/api/v1/accreditation",
        headers=board_h,
        json={
            "child_org_id": ngo["id"],
            "permitted_credential_types": ["welfare_eligibility"],
            "can_delegate": True,
        },
    )
    assert out_of_scope.status_code == 403

    # Tier 3 cannot accredit itself or anyone else
    tier3_attempt = client.post(
        "/api/v1/accreditation",
        headers=emp_h,
        json={
            "child_org_id": emp["id"],
            "permitted_credential_types": ["work_history"],
            "can_delegate": False,
        },
    )
    assert tier3_attempt.status_code == 403
