# DIDWORK Implementation Status Tracker

Last updated: 2026-12-04

## Runtime & Environment
- **VON Network**: Running at `/home/solo/von-network` (`http://localhost:9000`, validator nodes `9701-9708`, genesis saved to `infrastructure/indy-network/genesis.txn`).
- **PostgreSQL & Redis**: `didwork-postgres` (`5432`) and `didwork-redis` (`6379`) running; migration `001_add_credo_anoncreds_fields.py` applied.
- **Credo Identity Service**: `@credo-ts/*` `0.7.5` (`identity-service/`) with `LocalTailsFileService`, `IndyVdrPoolService` live health checks, DIDComm v2 AnonCreds issuance & proof protocols, and Indy revocation status list support.
- **FastAPI Backend**: Integrated via `backend/app/core/identity_client.py` across `schemas`, `credential_definitions`, `credentials`, `verification`, and `revocation`.
- **Offline Verifier & Mobile Wallet**: `offline-verifier/` (`didwork-offline-signed-v1` + `offlineLimitations`) and `mobile/bifold-wallet/src/wallet/credoHolderAgent.ts` (`@credo-ts/*` 0.7.5).

## Acceptance Criteria Tracker

| ID | Acceptance Criterion | Status | Files Changed | Tests Executed | Test Results | Remaining Issues |
|---|---|---|---|---|---|---|
| AC-01 | Credo agent starts and reports genuine VON ledger connectivity | Tested | `identity-service/src/agent/credoAgent.ts`, `identity-service/src/server.ts`, `identity-service/.env` | `tests/agent.test.ts`, `tests/von.e2e.test.ts` | Passed (`indyConfigured`, `indyReachable`, `ledgerReadSuccessful`, `ledgerWriteReady` all `true`) | None |
| AC-02 | An authorised issuer can register a schema on Indy | Tested | `identity-service/src/anoncreds/anoncredsRoutes.ts`, `backend/app/schemas/router.py` | `tests/von.e2e.test.ts`, `tests/test_credo_integration.py` | Passed (live VON + FastAPI integration) | None |
| AC-03 | An authorised issuer can register a credential definition | Tested | `identity-service/src/anoncreds/anoncredsRoutes.ts`, `identity-service/src/anoncreds/LocalTailsFileService.ts`, `backend/app/credential_definitions/router.py` | `tests/von.e2e.test.ts`, `tests/test_credo_integration.py` | Passed (revocation-enabled CredDef + RevReg + Tails) | None |
| AC-04 | The schema and credential definition can be resolved from the ledger | Tested | `identity-service/src/anoncreds/anoncredsRoutes.ts` | `tests/von.e2e.test.ts` | Passed (`verifiedOnLedger: true`) | None |
| AC-05 | Credo can create a genuine AnonCreds credential offer | Tested | `identity-service/src/didcomm/didcommRoutes.ts`, `backend/app/credentials/router.py` | `tests/von.e2e.test.ts`, `tests/test_credo_integration.py` | Passed | None |
| AC-06 | Holder can accept and store a genuine AnonCreds credential | Tested | `identity-service/src/didcomm/didcommRoutes.ts`, `mobile/bifold-wallet/src/wallet/credoHolderAgent.ts` | `tests/von.e2e.test.ts` | Passed (stored in Askar, state `done`) | None |
| AC-07 | Holder can receive a proof request | Tested | `identity-service/src/didcomm/didcommRoutes.ts`, `backend/app/verification/router.py` | `tests/von.e2e.test.ts` | Passed | None |
| AC-08 | Holder can selectively disclose approved attributes | Tested | `identity-service/src/didcomm/didcommRoutes.ts`, `mobile/bifold-wallet/src/wallet/credoHolderAgent.ts` | `tests/von.e2e.test.ts` | Passed (selective attr + predicate `>= 24`) | None |
| AC-09 | Verifier can cryptographically verify the presentation | Tested | `identity-service/src/didcomm/didcommRoutes.ts`, `backend/app/verification/router.py` | `tests/von.e2e.test.ts` | Passed (`isVerified: true`) | None |
| AC-10 | Altered or invalid presentations are rejected | Tested | `backend/app/verification/service.py`, `offline-verifier/verification-engine/offlineVerifier.ts` | `tests/test_policies_and_verification.py`, `tests/offline.test.ts`, `tests/von.e2e.test.ts` | Passed | None |
| AC-11 | Revocation is performed using the selected authoritative mechanism | Tested | `identity-service/src/anoncreds/anoncredsRoutes.ts`, `backend/app/revocation/router.py` | `tests/von.e2e.test.ts`, `tests/test_credo_integration.py` | Passed (Indy AnonCreds RevReg + failure safety) | None |
| AC-12 | Fresh verification rejects a revoked AnonCreds credential | Tested | `identity-service/src/anoncreds/anoncredsRoutes.ts`, `identity-service/src/didcomm/didcommRoutes.ts` | `tests/von.e2e.test.ts` | Passed (`isVerified: false` post-revocation) | None |
| AC-13 | Backend issuance records match actual Credo exchange states | Tested | `backend/app/credentials/models.py`, `backend/app/credentials/router.py`, `backend/migrations/001_add_credo_anoncreds_fields.py` | `tests/test_credo_integration.py` | Passed | None |
| AC-14 | Android wallet can complete the holder workflow | Implemented | `mobile/bifold-wallet/src/wallet/credoHolderAgent.ts`, `mobile/bifold-wallet/src/wallet/qrTransport.ts` | `tsc --noEmit`, `tests/wallet.test.ts` | Typecheck + 3 unit tests passed | Native Android APK build requires Android SDK + linked Bifold shell (`npx react-native run-android`) |
| AC-15 | Signed trust bundles can be generated and authenticated | Tested | `backend/app/trust_bundles/`, `offline-verifier/trust-bundle/bundleValidator.ts` | `tests/test_trust_bundle.py`, `tests/offline.test.ts` | Passed | None |
| AC-16 | Offline QR payloads can be reconstructed and validated | Tested | `offline-verifier/qr-transport/qrFrames.ts`, `mobile/bifold-wallet/src/wallet/qrTransport.ts` | `tests/offline.test.ts` | Passed | None |
| AC-17 | Stale trust/revocation data follows configured policy | Tested | `offline-verifier/verification-engine/offlineVerifier.ts` | `tests/offline.test.ts` | Passed (`didwork-offline-signed-v1` + `offlineLimitations`) | None |
| AC-18 | Admin, issuer, and verifier portals reflect actual backend state | Tested | `frontend/admin-portal/src/App.tsx`, `frontend/issuer-portal/src/App.tsx`, `frontend/verifier-portal/src/App.tsx` | `npm run build` (`tsc -b && vite build`) | Passed on all 3 portals | None |
| AC-19 | Automated tests cover the major success and failure paths | Tested | All test suites across `identity-service`, `backend`, `offline-verifier`, `mobile/bifold-wallet` | All unit + live VON E2E suites | Passed | None |
| AC-20 | A complete demonstration works without relying on mock credentials or fake verification results | Tested | `identity-service/tests/von.e2e.test.ts` + live VON + Postgres | Live VON E2E suite | Passed | None |
