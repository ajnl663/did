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
    token = login_res.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}, reg_res.json()


def test_health_endpoint(client):
    res = client.get("/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "ok"
    assert data["database"] == "connected"


def test_governance_admin_bootstrap_and_privilege_escalation_blocked(client):
    admin_headers, admin_user = _register_and_login(
        client, "admin@didwork.org", "Root Admin", "AdminPass123!", "governance_admin"
    )
    assert admin_user["role"] == "governance_admin"

    # Second governance_admin registration must be rejected
    second_admin = client.post(
        "/api/v1/auth/register",
        json={
            "email": "attacker@didwork.org",
            "full_name": "Attacker",
            "password": "Password123!",
            "role": "governance_admin",
        },
    )
    assert second_admin.status_code == 403

    me_res = client.get("/api/v1/auth/me", headers=admin_headers)
    assert me_res.status_code == 200
    assert me_res.json()["email"] == "admin@didwork.org"


def test_organisation_isolation_and_approval_flow(client):
    admin_headers, _ = _register_and_login(
        client, "admin@didwork.org", "Root Admin", "AdminPass123!", "governance_admin"
    )
    ngo_headers, _ = _register_and_login(
        client, "ngo@seva.org", "Seva Lead", "NgoPass123!", "tier2_issuer"
    )
    emp_headers, _ = _register_and_login(
        client, "hr@buildcorp.in", "BuildCorp HR", "EmpPass123!", "tier3_issuer"
    )

    # NGO registers a pending org
    ngo_org_res = client.post(
        "/api/v1/organisations",
        headers=ngo_headers,
        json={"name": "Seva NGO", "org_type": "ngo", "tier": 2},
    )
    assert ngo_org_res.status_code == 201
    ngo_org = ngo_org_res.json()
    assert ngo_org["status"] == "pending"

    # Employer registers a pending org
    emp_org_res = client.post(
        "/api/v1/organisations",
        headers=emp_headers,
        json={"name": "BuildCorp", "org_type": "employer", "tier": 3},
    )
    assert emp_org_res.status_code == 201
    emp_org = emp_org_res.json()

    # Employer cannot access NGO's private org endpoint
    forbidden = client.get(f"/api/v1/organisations/{ngo_org['id']}", headers=emp_headers)
    assert forbidden.status_code == 403

    # Non-admin cannot approve an organisation
    approve_denied = client.patch(
        f"/api/v1/organisations/{ngo_org['id']}/status",
        headers=ngo_headers,
        json={"status": "approved"},
    )
    assert approve_denied.status_code == 403

    # Governance admin approves NGO
    approve_ok = client.patch(
        f"/api/v1/organisations/{ngo_org['id']}/status",
        headers=admin_headers,
        json={"status": "approved"},
    )
    assert approve_ok.status_code == 200
    assert approve_ok.json()["status"] == "approved"

    # Directory shows only approved organisations
    dir_res = client.get("/api/v1/organisations/directory", headers=emp_headers)
    assert dir_res.status_code == 200
    names = [o["name"] for o in dir_res.json()]
    assert "Seva NGO" in names
    assert "BuildCorp" not in names

    # NGO can add tier3 or tier2 staff, but cannot add tier1_authority
    bad_staff = client.post(
        f"/api/v1/organisations/{ngo_org['id']}/staff",
        headers=ngo_headers,
        json={
            "email": "board@seva.org",
            "full_name": "Board",
            "password": "StaffPass123!",
            "role": "tier1_authority",
        },
    )
    assert bad_staff.status_code == 403

    good_staff = client.post(
        f"/api/v1/organisations/{ngo_org['id']}/staff",
        headers=ngo_headers,
        json={
            "email": "issuer2@seva.org",
            "full_name": "Field Officer",
            "password": "StaffPass123!",
            "role": "tier2_issuer",
        },
    )
    assert good_staff.status_code == 201
    assert good_staff.json()["organisation_id"] == ngo_org["id"]
