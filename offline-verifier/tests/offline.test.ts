import crypto from "node:crypto";
import zlib from "node:zlib";
import { describe, it, expect } from "vitest";
import {
  authenticateTrustBundle,
  canonicalJson,
  type SignedTrustBundle,
} from "../trust-bundle/bundleValidator.js";
import { encodeToQrFrames } from "../qr-transport/qrFrames.js";
import { QrFrameReassembler } from "../reconstruction/frameReassembler.js";
import {
  LocalOfflineVerifier,
  type OfflinePresentation,
  type OfflineProofRequest,
} from "../verification-engine/offlineVerifier.js";

function generateEd25519Keypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const spki = publicKey.export({ format: "der", type: "spki" });
  const rawPub = spki.subarray(spki.length - 32).toString("base64url");
  return { rawPub, privateKey };
}

function signCanonical(payload: unknown, privateKey: crypto.KeyObject): string {
  return crypto.sign(null, canonicalJson(payload), privateKey).toString("base64url");
}

function buildOfflineFixture() {
  const rootKey = generateEd25519Keypair();
  const boardKey = generateEd25519Keypair();
  const ngoKey = generateEd25519Keypair();
  const empKey = generateEd25519Keypair();

  const now = new Date("2026-12-03T12:00:00Z");
  const validFrom = "2026-01-01T00:00:00Z";
  const validUntil = "2028-01-01T00:00:00Z";

  const acc1Payload = {
    accreditation_id: "acc-1",
    parent_org_id: "org-root",
    child_org_id: "org-board",
    accreditation_tier: 1,
    permitted_credential_types: ["work_history"],
    can_delegate: true,
    co_attestation_required: false,
    valid_from: validFrom,
    valid_until: validUntil,
  };
  const acc2Payload = {
    accreditation_id: "acc-2",
    parent_org_id: "org-board",
    child_org_id: "org-ngo",
    accreditation_tier: 2,
    permitted_credential_types: ["work_history"],
    can_delegate: true,
    co_attestation_required: false,
    valid_from: validFrom,
    valid_until: validUntil,
  };
  const acc3Payload = {
    accreditation_id: "acc-3",
    parent_org_id: "org-ngo",
    child_org_id: "org-emp",
    accreditation_tier: 3,
    permitted_credential_types: ["work_history"],
    can_delegate: false,
    co_attestation_required: true,
    valid_from: validFrom,
    valid_until: validUntil,
  };

  const bundlePayload: SignedTrustBundle["payload"] = {
    version: 1,
    generated_at: now.toISOString(),
    expires_at: "2026-12-10T12:00:00Z",
    root_authority: {
      id: "org-root",
      name: "DIDWORK Root",
      public_key: rootKey.rawPub,
    },
    organisations: [
      {
        id: "org-root",
        name: "DIDWORK Root",
        org_type: "root_authority",
        tier: 0,
        status: "approved",
        did: null,
        public_key: rootKey.rawPub,
      },
      {
        id: "org-board",
        name: "Welfare Board",
        org_type: "welfare_board",
        tier: 1,
        status: "approved",
        did: null,
        public_key: boardKey.rawPub,
      },
      {
        id: "org-ngo",
        name: "Seva NGO",
        org_type: "ngo",
        tier: 2,
        status: "approved",
        did: null,
        public_key: ngoKey.rawPub,
      },
      {
        id: "org-emp",
        name: "BuildCorp",
        org_type: "employer",
        tier: 3,
        status: "approved",
        did: null,
        public_key: empKey.rawPub,
      },
    ],
    accreditations: [
      {
        id: "acc-1",
        parent_org_id: "org-root",
        child_org_id: "org-board",
        accreditation_tier: 1,
        permitted_credential_types: ["work_history"],
        can_delegate: true,
        co_attestation_required: false,
        valid_from: validFrom,
        valid_until: validUntil,
        status: "active",
        parent_public_key: rootKey.rawPub,
        signature: signCanonical(acc1Payload, rootKey.privateKey),
      },
      {
        id: "acc-2",
        parent_org_id: "org-board",
        child_org_id: "org-ngo",
        accreditation_tier: 2,
        permitted_credential_types: ["work_history"],
        can_delegate: true,
        co_attestation_required: false,
        valid_from: validFrom,
        valid_until: validUntil,
        status: "active",
        parent_public_key: boardKey.rawPub,
        signature: signCanonical(acc2Payload, boardKey.privateKey),
      },
      {
        id: "acc-3",
        parent_org_id: "org-ngo",
        child_org_id: "org-emp",
        accreditation_tier: 3,
        permitted_credential_types: ["work_history"],
        can_delegate: false,
        co_attestation_required: true,
        valid_from: validFrom,
        valid_until: validUntil,
        status: "active",
        parent_public_key: ngoKey.rawPub,
        signature: signCanonical(acc3Payload, ngoKey.privateKey),
      },
    ],
    schemas: [],
    credential_definitions: [],
    revocation: { revoked_credential_ids: [] },
    policies: [
      {
        id: "pol-work",
        name: "Work History 36+",
        credential_type: "work_history",
        min_issuer_tier: 3,
        max_chain_depth: 3,
        co_attestation_required: true,
        revocation_mechanism: "accumulator",
        max_bundle_age_hours: 168,
        stale_behavior: "flag",
        required_attributes: ["work_category"],
        required_predicates: [
          { attribute: "months_of_experience", operator: ">=", value: 36 },
        ],
        accepted_issuer_categories: [],
      },
    ],
  };

  const bundle: SignedTrustBundle = {
    payload: bundlePayload,
    signature: signCanonical(bundlePayload, rootKey.privateKey),
  };

  const credPayload = {
    credential_id: "cred-1",
    issuer_org_id: "org-emp",
    issuer_tier: 3,
    issuer_public_key: empKey.rawPub,
    schema_id: "sc-work",
    cred_def_id: "cd-work",
    credential_type: "work_history",
    worker_reference: "wrk-raju",
    revocation_index: 0,
    claims: {
      employer_reference: "BuildCorp",
      work_category: "masonry",
      months_of_experience: 42,
    },
    issued_at: "2026-06-01T00:00:00Z",
    expires_at: null,
    co_attested_by_org_id: "org-ngo",
  };

  const presentation: OfflinePresentation = {
    requestId: "req-offline-1",
    nonce: "nonce-xyz-123",
    credentials: [
      {
        payload: credPayload,
        signature: signCanonical(credPayload, empKey.privateKey),
        disclosed_attributes: { work_category: "masonry" },
      },
    ],
  };

  const request: OfflineProofRequest = {
    requestId: "req-offline-1",
    policyId: "pol-work",
    credentialType: "work_history",
    nonce: "nonce-xyz-123",
    expiresAt: "2026-12-03T12:15:00Z",
  };

  return { rootKey, bundle, request, presentation, now };
}

describe("Offline QR Transport & Local Verification Engine", () => {
  it("encodes, reassembles out-of-order/duplicate QR frames, and verifies locally as VALID", () => {
    const { rootKey, bundle, request, presentation, now } = buildOfflineFixture();

    // Split into small ~180B QR frames to force multi-frame animated QR
    const frames = encodeToQrFrames(presentation, "sess-1", 180);
    expect(frames.length).toBeGreaterThan(2);

    const reassembler = new QrFrameReassembler();
    // Deliver out of order + with duplicates
    const shuffled = [frames[frames.length - 1], frames[0], frames[0], ...frames.slice(1, -1)];
    for (const f of shuffled) {
      const res = reassembler.addFrame(f);
      expect(res.accepted).toBe(true);
    }
    expect(reassembler.isComplete()).toBe(true);
    const reconstructed = reassembler.reassemble<OfflinePresentation>();

    const verifier = new LocalOfflineVerifier(rootKey.rawPub);
    const result = verifier.verify({
      bundle,
      request,
      presentation: reconstructed,
      now,
    });
    expect(result.outcome).toBe("VALID");
    expect(result.disclosedAttributes).toEqual({ work_category: "masonry" });
    expect(result.predicateResults[0].satisfied).toBe(true);
  });

  it("detects missing frames and rejects checksum-corrupted QR frames", () => {
    const { presentation } = buildOfflineFixture();
    const frames = encodeToQrFrames(presentation, "sess-2", 180);
    const reassembler = new QrFrameReassembler();

    reassembler.addFrame(frames[0]);
    expect(reassembler.isComplete()).toBe(false);
    expect(reassembler.missingIndices().length).toBe(frames.length - 1);

    const corrupted = JSON.parse(frames[1]);
    corrupted.data = "tampered_data";
    const badRes = reassembler.addFrame(JSON.stringify(corrupted));
    expect(badRes.accepted).toBe(false);
    expect(badRes.reason).toContain("checksum");
  });

  it("rejects tampered trust bundle, revoked credential, and stale bundle", () => {
    const { rootKey, bundle, request, presentation, now } = buildOfflineFixture();
    const verifier = new LocalOfflineVerifier(rootKey.rawPub);

    // 1. Tampered trust bundle
    const tamperedBundle: SignedTrustBundle = JSON.parse(JSON.stringify(bundle));
    tamperedBundle.payload.version = 999;
    expect(authenticateTrustBundle(tamperedBundle, rootKey.rawPub).authenticated).toBe(
      false
    );

    // 2. Revoked credential
    const revokedBundle: SignedTrustBundle = JSON.parse(JSON.stringify(bundle));
    revokedBundle.payload.revocation.revoked_credential_ids.push("cred-1");
    revokedBundle.signature = signCanonical(revokedBundle.payload, rootKey.privateKey);
    const revResult = verifier.verify({
      bundle: revokedBundle,
      request,
      presentation,
      now,
    });
    expect(revResult.outcome).toBe("INVALID");
    expect(revResult.reason).toContain("revoked");

    // 3. Stale trust bundle (> 168h old) -> returns STALE, never VALID
    const staleVerifier = new LocalOfflineVerifier(rootKey.rawPub);
    const eightDaysLater = new Date(now.getTime() + 170 * 60 * 60 * 1000);
    const staleResult = staleVerifier.verify({
      bundle,
      request: { ...request, expiresAt: new Date(eightDaysLater.getTime() + 60000).toISOString() },
      presentation,
      now: eightDaysLater,
    });
    expect(staleResult.outcome).toBe("STALE");
    expect(staleResult.staleAction).toBe("flag");
  });

  it("rejects revoked credential via issuer-signed compressed status list (Mechanism B)", () => {
    const { rootKey, bundle, request, presentation, now } = buildOfflineFixture();
    const empOrg = bundle.payload.organisations.find((o) => o.id === "org-emp")!;
    // Re-generate an issuer keypair for empOrg and sign both cred and status list
    const freshEmp = generateEd25519Keypair();
    empOrg.public_key = freshEmp.rawPub;

    const credPayload = presentation.credentials[0].payload;
    credPayload.issuer_public_key = freshEmp.rawPub;
    presentation.credentials[0].signature = signCanonical(credPayload, freshEmp.privateKey);

    // Bit 0 set to 1 (revocation_index = 0)
    const bitBuf = Buffer.from([0b00000001]);
    const encodedList = zlib.deflateSync(bitBuf).toString("base64url");
    const slPayload = {
      organisation_id: "org-emp",
      version: 1,
      total_entries: 8,
      encoded_list: encodedList,
      issued_at: now.toISOString(),
    };

    const slBundle: SignedTrustBundle = JSON.parse(JSON.stringify(bundle));
    slBundle.payload.policies[0].revocation_mechanism = "status_list";
    slBundle.payload.revocation.status_lists = [
      { ...slPayload, signature: signCanonical(slPayload, freshEmp.privateKey) },
    ];
    slBundle.signature = signCanonical(slBundle.payload, rootKey.privateKey);

    const verifier = new LocalOfflineVerifier(rootKey.rawPub);
    const res = verifier.verify({ bundle: slBundle, request, presentation, now });
    expect(res.outcome).toBe("INVALID");
    expect(res.reason).toContain("signed status list");
  });
});
