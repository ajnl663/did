import base64
import zlib
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.crypto import sign_payload
from app.credentials.models import CredentialIssuance
from app.organisations.models import Organisation, OrganisationKey
from app.revocation.models import SignedStatusList


def encode_compressed_bitstring(revoked_indices: set[int], total_entries: int) -> str:
    byte_len = max(1, (total_entries + 7) // 8)
    buf = bytearray(byte_len)
    for idx in revoked_indices:
        if 0 <= idx < total_entries:
            buf[idx // 8] |= 1 << (idx % 8)
    compressed = zlib.compress(bytes(buf), level=9)
    return base64.urlsafe_b64encode(compressed).decode("ascii")


def is_index_revoked(encoded_list: str, index: int) -> bool:
    if index < 0:
        return False
    compressed = base64.urlsafe_b64decode(encoded_list.encode("ascii"))
    raw = zlib.decompress(compressed)
    byte_idx = index // 8
    if byte_idx >= len(raw):
        return False
    return bool(raw[byte_idx] & (1 << (index % 8)))


def rebuild_issuer_status_list(db: Session, organisation_id: str) -> SignedStatusList | None:
    org = db.get(Organisation, organisation_id)
    org_key = db.scalar(
        select(OrganisationKey).where(OrganisationKey.organisation_id == organisation_id)
    )
    if not org or not org_key or not org.public_key:
        return None

    issuances = list(
        db.scalars(
            select(CredentialIssuance).where(
                CredentialIssuance.organisation_id == organisation_id
            )
        )
    )
    max_idx = max((i.revocation_index or 0 for i in issuances), default=-1)
    total_entries = max(8, max_idx + 1)
    revoked_indices = {
        i.revocation_index
        for i in issuances
        if i.status == "revoked" and i.revocation_index is not None
    }
    encoded_list = encode_compressed_bitstring(revoked_indices, total_entries)

    latest_ver = db.scalar(
        select(func.max(SignedStatusList.version)).where(
            SignedStatusList.organisation_id == organisation_id
        )
    )
    next_ver = (latest_ver + 1) if latest_ver is not None else 1
    now = datetime.now(timezone.utc)

    payload: dict[str, Any] = {
        "organisation_id": organisation_id,
        "version": next_ver,
        "total_entries": total_entries,
        "encoded_list": encoded_list,
        "issued_at": now.isoformat(),
    }
    signature = sign_payload(payload, org_key.encrypted_private_key)

    status_list = SignedStatusList(
        organisation_id=organisation_id,
        version=next_ver,
        total_entries=total_entries,
        encoded_list=encoded_list,
        signature=signature,
        issued_at=now,
    )
    db.add(status_list)
    return status_list
