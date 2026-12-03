# DIDWORK Architecture Overview

DIDWORK is an offline-verifiable Self-Sovereign Identity (SSI) platform designed for informal and migrant workers, implementing the architecture in `Major_Project_RP_v4.pdf`.

## Components

1. **FastAPI Backend (`backend/`)**:
   - Auth & RBAC (`governance_admin`, `tier1_authority`, `tier2_issuer`, `tier3_issuer`, `verifier`, `worker`).
   - Root Authority & Ed25519 Tiered Accreditation (`0 -> 1 -> 2 -> 3`, max depth 3).
   - Schema Management (`didwork_identity`, `didwork_work_history`, `didwork_skill`, `didwork_welfare_eligibility`), Credential Definitions, Co-Attested Issuance, and Bulk Offers.
   - Configurable Verifier Policy Engine & Online Verification with nonce replay protection.
   - Root-Signed Trust Bundle publisher, Compressed Signed Status List revocation, Encrypted Wallet Backup & NGO-Assisted Recovery, and SHA-256 Hash-Chained Audit Logging.
2. **Hyperledger Credo Identity Service (`identity-service/`)**:
   - Node.js + TypeScript service using `@credo-ts/*@0.7.5`, `@openwallet-foundation/askar-nodejs`, `@hyperledger/anoncreds-nodejs`, and `@hyperledger/indy-vdr-nodejs`.
   - Connects to local VON Network (`infrastructure/indy-network/`) when `genesis.txn` is present.
3. **Standalone Offline Verifier (`offline-verifier/`)**:
   - Zero-network, zero-backend verification engine (`LocalOfflineVerifier`) with pinned-root Trust Bundle authentication, `DIDWORK-QR/v1` animated QR-frame encoder & out-of-order reassembler, local trust-chain resolution, Mechanism A (`accumulator`) & Mechanism B (`status_list`) revocation checks, and `VALID | INVALID | STALE` outcomes.
4. **Web Portals (`frontend/`)**:
   - `admin-portal` (5173), `issuer-portal` (5174), `verifier-portal` (5175) in React + TypeScript.
5. **Worker Mobile Wallet (`mobile/bifold-wallet/`)**:
   - Customised Bifold React Native wallet with English, Hindi (`hi`), and Marathi (`mr`) support, 6-digit PIN/biometrics, credential dashboard, and selective-disclosure consent screens.
