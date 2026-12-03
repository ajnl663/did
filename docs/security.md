# DIDWORK Security & Privacy Design

## Privacy-by-Design Controls
1. **No Worker PII on Shared Ledger or Trust Bundles**: Trust bundles and Indy metadata contain only public keys, schemas, credential definitions, accreditations, and revocation indices/IDs.
2. **No Plaintext Private Keys in API Responses or Logs**: Organisation Ed25519 private keys are encrypted at rest with Fernet (`OrganisationKey` table); worker wallet keys remain in mobile secure storage.
3. **Selective Disclosure & Predicates**: Verifiers request only required attributes and numeric predicates (e.g. `months_of_experience >= 36`).
4. **Tamper-Evident Audit Log**: `AuditLog` links every event via `prev_hash -> SHA-256 -> record_hash`; `GET /api/v1/audit/verify` detects historical tampering.

## Known Limitations
- **Offline Revocation Staleness Window**: An offline verifier accepts a revoked credential until its next trust-bundle synchronization, bounded by `max_bundle_age_hours` and `stale_behavior` (`reject`, `flag`, or `accept`).
- **Indy Ledger & Native Mobile Build**: Local VON Network and Android/iOS native Bifold builds require Docker and Android SDK/Xcode respectively.
- **Legal Compliance**: No claim of DPDP Act compliance is made without an independent legal assessment.
