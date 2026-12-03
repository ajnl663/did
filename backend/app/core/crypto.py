import base64
import hashlib
import json
from typing import Any

from cryptography.exceptions import InvalidSignature
from cryptography.fernet import Fernet
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)

from app.core.config import get_settings


def _get_fernet() -> Fernet:
    secret = get_settings().jwt_secret_key.encode("utf-8")
    digest = hashlib.sha256(secret).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def generate_ed25519_keypair() -> tuple[str, str]:
    """Return (public_key_b64, encrypted_private_key_b64)."""
    private_key = Ed25519PrivateKey.generate()
    public_key = private_key.public_key()

    pub_bytes = public_key.public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw,
    )
    priv_bytes = private_key.private_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PrivateFormat.Raw,
        encryption_algorithm=serialization.NoEncryption(),
    )

    pub_b64 = base64.urlsafe_b64encode(pub_bytes).decode("ascii")
    encrypted_priv = _get_fernet().encrypt(priv_bytes).decode("ascii")
    return pub_b64, encrypted_priv


def canonical_json(payload: dict[str, Any]) -> bytes:
    return json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")


def sign_payload(payload: dict[str, Any], encrypted_private_key: str) -> str:
    priv_bytes = _get_fernet().decrypt(encrypted_private_key.encode("ascii"))
    private_key = Ed25519PrivateKey.from_private_bytes(priv_bytes)
    sig = private_key.sign(canonical_json(payload))
    return base64.urlsafe_b64encode(sig).decode("ascii")


def verify_signature(
    payload: dict[str, Any], signature_b64: str, public_key_b64: str
) -> bool:
    try:
        pub_bytes = base64.urlsafe_b64decode(public_key_b64.encode("ascii"))
        sig_bytes = base64.urlsafe_b64decode(signature_b64.encode("ascii"))
        public_key = Ed25519PublicKey.from_public_bytes(pub_bytes)
        public_key.verify(sig_bytes, canonical_json(payload))
        return True
    except (InvalidSignature, ValueError):
        return False
