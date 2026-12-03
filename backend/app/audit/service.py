import hashlib
import json
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit.models import AuditLog

GENESIS_HASH = "0" * 64


def _as_utc_iso(dt: datetime) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    return dt.isoformat()


def _compute_record_hash(
    sequence_number: int,
    actor_user_id: str | None,
    actor_org_id: str | None,
    action: str,
    credential_type: str | None,
    reference_id: str | None,
    result: str,
    policy_id: str | None,
    prev_hash: str,
    created_at: datetime,
) -> str:
    payload = {
        "sequence_number": sequence_number,
        "actor_user_id": actor_user_id,
        "actor_org_id": actor_org_id,
        "action": action,
        "credential_type": credential_type,
        "reference_id": reference_id,
        "result": result,
        "policy_id": policy_id,
        "prev_hash": prev_hash,
        "created_at": _as_utc_iso(created_at),
    }
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def record_audit_event(
    db: Session,
    *,
    actor_user_id: str | None,
    actor_org_id: str | None,
    action: str,
    result: str,
    credential_type: str | None = None,
    reference_id: str | None = None,
    policy_id: str | None = None,
) -> AuditLog:
    latest = db.scalar(
        select(AuditLog).order_by(AuditLog.sequence_number.desc()).limit(1)
    )
    seq = (latest.sequence_number + 1) if latest else 1
    prev_hash = latest.record_hash if latest else GENESIS_HASH
    now = datetime.now(timezone.utc)
    rec_hash = _compute_record_hash(
        sequence_number=seq,
        actor_user_id=actor_user_id,
        actor_org_id=actor_org_id,
        action=action,
        credential_type=credential_type,
        reference_id=reference_id,
        result=result,
        policy_id=policy_id,
        prev_hash=prev_hash,
        created_at=now,
    )
    entry = AuditLog(
        sequence_number=seq,
        actor_user_id=actor_user_id,
        actor_org_id=actor_org_id,
        action=action,
        credential_type=credential_type,
        reference_id=reference_id,
        result=result,
        policy_id=policy_id,
        prev_hash=prev_hash,
        record_hash=rec_hash,
        created_at=now,
    )
    db.add(entry)
    return entry


def verify_audit_chain(db: Session) -> dict:
    logs = list(db.scalars(select(AuditLog).order_by(AuditLog.sequence_number.asc())))
    expected_prev = GENESIS_HASH
    expected_seq = 1

    for entry in logs:
        if entry.sequence_number != expected_seq:
            return {
                "valid": False,
                "total_records": len(logs),
                "broken_at_sequence": entry.sequence_number,
                "reason": f"Expected sequence {expected_seq}, got {entry.sequence_number}",
            }
        if entry.prev_hash != expected_prev:
            return {
                "valid": False,
                "total_records": len(logs),
                "broken_at_sequence": entry.sequence_number,
                "reason": "prev_hash mismatch (chain broken)",
            }
        recomputed = _compute_record_hash(
            sequence_number=entry.sequence_number,
            actor_user_id=entry.actor_user_id,
            actor_org_id=entry.actor_org_id,
            action=entry.action,
            credential_type=entry.credential_type,
            reference_id=entry.reference_id,
            result=entry.result,
            policy_id=entry.policy_id,
            prev_hash=entry.prev_hash,
            created_at=entry.created_at,
        )
        if recomputed != entry.record_hash:
            return {
                "valid": False,
                "total_records": len(logs),
                "broken_at_sequence": entry.sequence_number,
                "reason": "record_hash mismatch (record tampered)",
            }
        expected_prev = entry.record_hash
        expected_seq += 1

    return {
        "valid": True,
        "total_records": len(logs),
        "broken_at_sequence": None,
        "reason": None,
    }
