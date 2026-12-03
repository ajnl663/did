import crypto from "node:crypto";

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export function canonicalJson(value: unknown): Buffer {
  if (Array.isArray(value)) {
    return Buffer.from(
      "[" + value.map((v) => canonicalJson(v).toString("utf-8")).join(",") + "]",
      "utf-8"
    );
  }
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    const entries = keys.map(
      (k) => `${JSON.stringify(k)}:${canonicalJson(obj[k]).toString("utf-8")}`
    );
    return Buffer.from(`{${entries.join(",")}}`, "utf-8");
  }
  return Buffer.from(JSON.stringify(value), "utf-8");
}

export function verifyEd25519Signature(
  payload: unknown,
  signatureB64Url: string,
  publicKeyB64Url: string
): boolean {
  try {
    const rawPub = Buffer.from(publicKeyB64Url, "base64url");
    if (rawPub.length !== 32) return false;
    const spkiDer = Buffer.concat([ED25519_SPKI_PREFIX, rawPub]);
    const keyObj = crypto.createPublicKey({
      key: spkiDer,
      format: "der",
      type: "spki",
    });
    const sigBytes = Buffer.from(signatureB64Url, "base64url");
    return crypto.verify(null, canonicalJson(payload), keyObj, sigBytes);
  } catch {
    return false;
  }
}

export interface TrustBundleOrganisation {
  id: string;
  name: string;
  org_type: string;
  tier: number | null;
  status: string;
  did: string | null;
  public_key: string | null;
}

export interface TrustBundleAccreditation {
  id: string;
  parent_org_id: string;
  child_org_id: string;
  accreditation_tier: number;
  permitted_credential_types: string[];
  can_delegate: boolean;
  co_attestation_required: boolean;
  valid_from: string;
  valid_until: string;
  status: string;
  parent_public_key: string;
  signature: string;
}

export interface TrustBundlePolicy {
  id: string;
  name: string;
  credential_type: string;
  min_issuer_tier: number;
  max_chain_depth: number;
  co_attestation_required: boolean;
  revocation_mechanism: "accumulator" | "status_list";
  max_bundle_age_hours: number;
  stale_behavior: "reject" | "flag" | "accept";
  required_attributes: string[];
  required_predicates: {
    attribute: string;
    operator: ">=" | "<=" | ">" | "<";
    value: number;
  }[];
  accepted_issuer_categories: string[];
}

export interface TrustBundleStatusList {
  organisation_id: string;
  version: number;
  total_entries: number;
  encoded_list: string;
  issued_at: string;
  signature: string;
}

export interface SignedTrustBundle {
  payload: {
    version: number;
    generated_at: string;
    expires_at: string;
    root_authority: {
      id: string;
      name: string;
      public_key: string;
    };
    organisations: TrustBundleOrganisation[];
    accreditations: TrustBundleAccreditation[];
    schemas: unknown[];
    credential_definitions: unknown[];
    revocation: {
      revoked_credential_ids: string[];
      status_lists?: TrustBundleStatusList[];
    };
    policies: TrustBundlePolicy[];
  };
  signature: string;
}

export function authenticateTrustBundle(
  bundle: SignedTrustBundle,
  pinnedRootPublicKey: string
): { authenticated: boolean; reason?: string } {
  if (!bundle?.payload || !bundle.signature) {
    return { authenticated: false, reason: "Missing bundle payload or signature" };
  }
  if (bundle.payload.root_authority?.public_key !== pinnedRootPublicKey) {
    return {
      authenticated: false,
      reason: "Bundle root public key does not match pinned root key",
    };
  }
  const sigValid = verifyEd25519Signature(
    bundle.payload,
    bundle.signature,
    pinnedRootPublicKey
  );
  if (!sigValid) {
    return { authenticated: false, reason: "Invalid root signature on trust bundle" };
  }
  return { authenticated: true };
}
