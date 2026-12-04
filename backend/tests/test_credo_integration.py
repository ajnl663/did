from unittest.mock import patch

from fastapi.testclient import TestClient

from app.core.identity_client import IdentityServiceError


def _register_and_login(
    client: TestClient, email: str, full_name: str, password: str, role: str
) -> dict[str, str]:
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


def _setup_approved_issuer(client: TestClient):
    admin_h = _register_and_login(
        client, "admin_credo@didwork.in", "Admin", "StrongPass1!", "governance_admin"
    )
    issuer_h = _register_and_login(
        client, "issuer_credo@didwork.in", "Issuer", "StrongPass1!", "tier1_authority"
    )
    root_res = client.post(
        "/api/v1/accreditation/root/initialize", headers=admin_h, json={}
    )
    assert root_res.status_code in (200, 201), root_res.text
    root_org = root_res.json()

    issuer_org = client.post(
        "/api/v1/organisations",
        headers=issuer_h,
        json={"name": "Indy Issuer Org", "org_type": "welfare_board", "tier": 1},
    ).json()
    client.patch(
        f"/api/v1/organisations/{issuer_org['id']}/status",
        headers=admin_h,
        json={"status": "approved"},
    )
    acc_res = client.post(
        "/api/v1/accreditation",
        headers=admin_h,
        json={
            "parent_org_id": root_org["id"],
            "child_org_id": issuer_org["id"],
            "permitted_credential_types": ["work_history"],
            "can_delegate": True,
            "co_attestation_required": False,
            "valid_days": 365,
        },
    )
    assert acc_res.status_code in (200, 201), acc_res.text
    return admin_h, issuer_h, issuer_org


def test_credo_schema_creddef_issuance_verification_and_revocation_safety(
    client: TestClient,
):
    admin_h, issuer_h, _ = _setup_approved_issuer(client)

    with patch("app.schemas.router.IdentityServiceClient") as mock_schema_cli:
        mock_schema_cli.return_value.register_schema.return_value = {
            "schemaId": "did:indy:bcovrin:test:V4/anoncreds/v0/SCHEMA/didwork_work_history/1.0",
            "verifiedOnLedger": True,
        }
        schema_res = client.post(
            "/api/v1/schemas",
            headers=admin_h,
            json={
                "name": "didwork_work_history",
                "version": "1.0",
                "credential_type": "work_history",
                "attributes": ["work_category", "months_of_experience"],
                "publish_to_ledger": True,
            },
        )
        assert schema_res.status_code == 201, schema_res.text
        schema = schema_res.json()
        assert schema["ledger_schema_id"].startswith("did:indy:")

    with patch("app.credential_definitions.router.IdentityServiceClient") as mock_cd_cli:
        mock_cd_cli.return_value.register_credential_definition.return_value = {
            "credentialDefinitionId": "did:indy:bcovrin:test:V4/anoncreds/v0/CLAIM_DEF/12/default",
            "revocationRegistryDefinitionId": "did:indy:bcovrin:test:V4/anoncreds/v0/REV_REG_DEF/12/default/rev-1",
            "verifiedOnLedger": True,
        }
        cd_res = client.post(
            "/api/v1/credential-definitions",
            headers=issuer_h,
            json={
                "schema_id": schema["id"],
                "tag": "default",
                "support_revocation": True,
                "publish_to_ledger": True,
            },
        )
        assert cd_res.status_code == 201, cd_res.text
        cd = cd_res.json()
        assert cd["ledger_cred_def_id"].startswith("did:indy:")
        assert cd["rev_reg_id"].startswith("did:indy:")

    with patch("app.credentials.router.IdentityServiceClient") as mock_cred_cli:
        mock_cred_cli.return_value.create_credential_offer.return_value = {
            "exchangeId": "exch-123",
            "threadId": "thread-123",
            "state": "offer-sent",
            "invitationUrl": "http://localhost:3101?oob=eyJ...",
        }
        offer_res = client.post(
            "/api/v1/credentials/offers",
            headers=issuer_h,
            json={
                "cred_def_id": cd["id"],
                "worker_reference": "WRK-101",
                "claims": {"work_category": "Carpentry", "months_of_experience": 30},
            },
        )
        assert offer_res.status_code == 201, offer_res.text
        offer = offer_res.json()
        issuance_id = offer["issuance"]["id"]
        assert offer["issuance"]["credo_exchange_id"] == "exch-123"
        assert offer["qr_invitation"]["didcomm_invitation_url"].startswith("http://")

        mock_cred_cli.return_value.get_credential_exchange.return_value = {
            "exchangeId": "exch-123",
            "state": "done",
        }
        sync_res = client.post(
            f"/api/v1/credentials/offers/{issuance_id}/sync-credo",
            headers=issuer_h,
        )
        assert sync_res.status_code == 200
        assert sync_res.json()["status"] == "issued"
        assert sync_res.json()["credo_state"] == "done"

    # Ledger revocation failure MUST NOT mark credential revoked in DB
    with patch("app.revocation.router.IdentityServiceClient") as mock_rev_cli:
        mock_rev_cli.return_value.revoke_anoncreds.side_effect = IdentityServiceError(
            503, "Indy ledger unreachable"
        )
        fail_rev = client.post(
            f"/api/v1/revocation/credentials/{issuance_id}/revoke",
            headers=issuer_h,
            json={"reason": "Test failure"},
        )
        assert fail_rev.status_code == 503

    # Verify DB still says 'issued'
    hist = client.get("/api/v1/credentials", headers=issuer_h).json()
    assert hist[0]["status"] == "issued"

    # Now succeed ledger revocation
    with patch("app.revocation.router.IdentityServiceClient") as mock_rev_cli:
        mock_rev_cli.return_value.revoke_anoncreds.return_value = {"state": "finished"}
        ok_rev = client.post(
            f"/api/v1/revocation/credentials/{issuance_id}/revoke",
            headers=issuer_h,
            json={"reason": "Credential superseded"},
        )
        assert ok_rev.status_code == 200
        assert ok_rev.json()["ledger_revoked"] is True
        assert ok_rev.json()["status"] == "revoked"

    # Duplicate revocation is rejected with 409
    dup_rev = client.post(
        f"/api/v1/revocation/credentials/{issuance_id}/revoke",
        headers=issuer_h,
        json={"reason": "Duplicate"},
    )
    assert dup_rev.status_code == 409
