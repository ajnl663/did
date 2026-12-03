from app.core.crypto import verify_signature


def _register_and_login(client, email: str, full_name: str, password: str, role: str):
    client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "full_name": full_name,
            "password": password,
            "role": role,
        },
    )
    res = client.post(
        "/api/v1/auth/login", json={"email": email, "password": password}
    )
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_publish_and_authenticate_signed_trust_bundle(client):
    admin_h = _register_and_login(
        client, "root@didwork.org", "Root Admin", "AdminPass123!", "governance_admin"
    )
    verifier_h = _register_and_login(
        client, "ver@desk.in", "Verifier", "VerPass123!", "verifier"
    )

    root = client.post(
        "/api/v1/accreditation/root/initialize", headers=admin_h, json={}
    ).json()
    client.post("/api/v1/schemas/bootstrap-defaults", headers=admin_h)
    client.post("/api/v1/policies/bootstrap-defaults", headers=admin_h)

    pub_res = client.post("/api/v1/trust-bundles/publish", headers=admin_h)
    assert pub_res.status_code == 201, pub_res.text
    bundle = pub_res.json()
    assert bundle["version"] == 1
    assert bundle["root_public_key"] == root["public_key"]

    latest_res = client.get("/api/v1/trust-bundles/latest", headers=verifier_h)
    assert latest_res.status_code == 200
    latest = latest_res.json()
    assert verify_signature(
        latest["payload"], latest["signature"], root["public_key"]
    )
