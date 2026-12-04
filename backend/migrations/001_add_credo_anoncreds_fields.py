"""Idempotent migration to add Credo/AnonCreds tracking columns to existing tables.

Run with:
    .venv/bin/python migrations/001_add_credo_anoncreds_fields.py
"""

from sqlalchemy import inspect, text

from app.core.database import engine


def _add_column_if_missing(table: str, column: str, ddl_type: str) -> None:
    inspector = inspect(engine)
    existing = {col["name"] for col in inspector.get_columns(table)}
    if column in existing:
        print(f"  [skip] {table}.{column} already exists")
        return
    with engine.begin() as conn:
        conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {ddl_type}"))
    print(f"  [add]  {table}.{column} ({ddl_type})")


def run_migration() -> None:
    print("Applying migration 001_add_credo_anoncreds_fields...")
    _add_column_if_missing("credential_definitions", "rev_reg_id", "VARCHAR(255)")

    _add_column_if_missing("credential_issuances", "credo_exchange_id", "VARCHAR(64)")
    _add_column_if_missing("credential_issuances", "credo_thread_id", "VARCHAR(64)")
    _add_column_if_missing("credential_issuances", "credo_state", "VARCHAR(40)")
    _add_column_if_missing("credential_issuances", "rev_reg_id", "VARCHAR(255)")
    _add_column_if_missing("credential_issuances", "revocation_state", "VARCHAR(40)")
    _add_column_if_missing("credential_issuances", "revoked_at", "TIMESTAMP WITH TIME ZONE")
    _add_column_if_missing("credential_issuances", "revocation_reason", "VARCHAR(300)")

    _add_column_if_missing("proof_requests", "credo_exchange_id", "VARCHAR(64)")
    _add_column_if_missing("proof_requests", "credo_state", "VARCHAR(40)")
    print("Migration 001 complete.")


if __name__ == "__main__":
    run_migration()
