import logging
import uuid
from typing import Any

import httpx

from app.core.config import get_settings

logger = logging.getLogger("didwork.identity_client")


class IdentityServiceError(Exception):
    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


class IdentityServiceClient:
    """Reusable HTTP client for communicating with the Credo Identity Service."""

    def __init__(
        self,
        base_url: str | None = None,
        timeout: float = 20.0,
        correlation_id: str | None = None,
    ) -> None:
        settings = get_settings()
        self.base_url = (base_url or settings.identity_service_url).rstrip("/")
        self.timeout = timeout
        self.correlation_id = correlation_id or str(uuid.uuid4())

    def _request(
        self,
        method: str,
        path: str,
        *,
        json: dict[str, Any] | None = None,
        timeout: float | None = None,
    ) -> dict[str, Any]:
        url = f"{self.base_url}{path}"
        headers = {"X-Correlation-Id": self.correlation_id}
        try:
            with httpx.Client(timeout=timeout or self.timeout) as client:
                res = client.request(method, url, json=json, headers=headers)
        except httpx.HTTPError as exc:
            logger.warning(
                "Identity service unreachable (%s %s) corr=%s: %s",
                method,
                path,
                self.correlation_id,
                exc,
            )
            raise IdentityServiceError(
                503, f"Identity service unreachable: {exc}"
            ) from exc

        if res.status_code >= 400:
            try:
                detail = res.json().get("detail", res.text)
            except Exception:
                detail = res.text
            logger.warning(
                "Identity service error (%s %s) status=%s corr=%s detail=%s",
                method,
                path,
                res.status_code,
                self.correlation_id,
                detail,
            )
            raise IdentityServiceError(res.status_code, str(detail))

        return res.json()

    def health(self) -> dict[str, Any]:
        return self._request("GET", "/health", timeout=5.0)

    def get_endorser(self) -> dict[str, Any]:
        return self._request("GET", "/dids/endorser", timeout=5.0)

    def create_did(
        self,
        *,
        method: str = "indy",
        alias: str | None = None,
        role: str | None = None,
        endorser_did: str | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"method": method}
        if alias:
            payload["alias"] = alias
        if role:
            payload["role"] = role
        if endorser_did:
            payload["endorserDid"] = endorser_did
        return self._request("POST", "/dids/create", json=payload, timeout=20.0)

    def register_schema(
        self,
        *,
        issuer_id: str | None,
        name: str,
        version: str,
        attr_names: list[str],
        endorser_did: str | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "name": name,
            "version": version,
            "attrNames": attr_names,
        }
        if issuer_id:
            payload["issuerId"] = issuer_id
        if endorser_did:
            payload["endorserDid"] = endorser_did
        return self._request("POST", "/anoncreds/schemas", json=payload, timeout=25.0)

    def register_credential_definition(
        self,
        *,
        issuer_id: str | None,
        schema_id: str,
        tag: str = "default",
        support_revocation: bool = True,
        max_cred_num: int = 100,
        endorser_did: str | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "schemaId": schema_id,
            "tag": tag,
            "supportRevocation": support_revocation,
            "maxCredNum": max_cred_num,
        }
        if issuer_id:
            payload["issuerId"] = issuer_id
        if endorser_did:
            payload["endorserDid"] = endorser_did
        return self._request(
            "POST", "/anoncreds/credential-definitions", json=payload, timeout=30.0
        )

    def create_credential_offer(
        self,
        *,
        cred_def_id: str,
        attributes: list[dict[str, str]],
        connection_id: str | None = None,
        rev_reg_id: str | None = None,
        rev_index: int | None = None,
        label: str | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "credentialDefinitionId": cred_def_id,
            "attributes": attributes,
        }
        if connection_id:
            payload["connectionId"] = connection_id
        if rev_reg_id:
            payload["revocationRegistryDefinitionId"] = rev_reg_id
        if rev_index is not None:
            payload["revocationRegistryIndex"] = rev_index
        if label:
            payload["label"] = label
        return self._request("POST", "/didcomm/credentials/offer", json=payload)

    def get_credential_exchange(self, exchange_id: str) -> dict[str, Any]:
        return self._request("GET", f"/didcomm/credentials/{exchange_id}")

    def revoke_anoncreds(
        self,
        *,
        rev_reg_id: str,
        revocation_indexes: list[int],
        endorser_did: str | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "revocationRegistryDefinitionId": rev_reg_id,
            "revocationIndexes": revocation_indexes,
        }
        if endorser_did:
            payload["endorserDid"] = endorser_did
        return self._request(
            "POST", "/anoncreds/revocation-status-lists/revoke", json=payload, timeout=25.0
        )

    def create_proof_request(
        self,
        *,
        name: str,
        requested_attributes: dict[str, Any] | None = None,
        requested_predicates: dict[str, Any] | None = None,
        connection_id: str | None = None,
        non_revoked: dict[str, int] | None = None,
        label: str | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "name": name,
            "version": "1.0",
        }
        if requested_attributes:
            payload["requestedAttributes"] = requested_attributes
        if requested_predicates:
            payload["requestedPredicates"] = requested_predicates
        if connection_id:
            payload["connectionId"] = connection_id
        if non_revoked:
            payload["nonRevoked"] = non_revoked
        if label:
            payload["label"] = label
        return self._request("POST", "/didcomm/proofs/request", json=payload)

    def get_proof_exchange(self, exchange_id: str) -> dict[str, Any]:
        return self._request("GET", f"/didcomm/proofs/{exchange_id}")
