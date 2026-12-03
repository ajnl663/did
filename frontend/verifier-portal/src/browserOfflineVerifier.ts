import * as ed from "@noble/ed25519";

function b64UrlToBytes(b64url: string): Uint8Array {
  const pad = "=".repeat((4 - (b64url.length % 4)) % 4);
  const b64 = (b64url + pad).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function canonicalJsonString(value: unknown): string {
  if (Array.isArray(value)) {
    return "[" + value.map(canonicalJsonString).join(",") + "]";
  }
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return (
      "{" +
      keys.map((k) => `${JSON.stringify(k)}:${canonicalJsonString(obj[k])}`).join(",") +
      "}"
    );
  }
  return JSON.stringify(value);
}

export async function verifyEd25519Browser(
  payload: unknown,
  signatureB64Url: string,
  publicKeyB64Url: string
): Promise<boolean> {
  try {
    const msg = new TextEncoder().encode(canonicalJsonString(payload));
    const sig = b64UrlToBytes(signatureB64Url);
    const pub = b64UrlToBytes(publicKeyB64Url);
    return await ed.verifyAsync(sig, msg, pub);
  } catch {
    return false;
  }
}

export interface BrowserTrustBundle {
  version: number;
  root_public_key: string;
  generated_at: string;
  expires_at: string;
  signature: string;
  payload: {
    version: number;
    generated_at: string;
    expires_at: string;
    root_authority: { id: string; name: string; public_key: string };
    organisations: {
      id: string;
      name: string;
      org_type: string;
      tier: number | null;
      status: string;
      public_key: string | null;
    }[];
    accreditations: {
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
      signature: string;
    }[];
    revocation: {
      revoked_credential_ids: string[];
    };
    policies: {
      id: string;
      name: string;
      credential_type: string;
      min_issuer_tier: number;
      max_chain_depth: number;
      co_attestation_required: boolean;
      max_bundle_age_hours: number;
      stale_behavior: string;
      required_attributes: string[];
      required_predicates: { attribute: string; operator: string; value: number }[];
      accepted_issuer_categories: string[];
    }[];
  };
}

export async function authenticateBundleInBrowser(
  bundle: BrowserTrustBundle
): Promise<boolean> {
  const rootKey = bundle.payload?.root_authority?.public_key;
  if (!rootKey || rootKey !== bundle.root_public_key) return false;
  return verifyEd25519Browser(bundle.payload, bundle.signature, rootKey);
}

export async function verifyOfflineInBrowser(params: {
  bundle: BrowserTrustBundle;
  policyId: string;
  credentials: {
    payload: Record<string, unknown>;
    signature: string;
    disclosed_attributes?: Record<string, unknown>;
  }[];
}): Promise<{
  outcome: "VALID" | "INVALID" | "STALE";
  reason: string;
  issuerNames: string[];
}> {
  const { bundle, policyId, credentials } = params;
  const authOk = await authenticateBundleInBrowser(bundle);
  if (!authOk) {
    return {
      outcome: "INVALID",
      reason: "Trust bundle root Ed25519 signature failed",
      issuerNames: [],
    };
  }

  const policy = bundle.payload.policies.find((p) => p.id === policyId);
  if (!policy) {
    return { outcome: "INVALID", reason: "Policy not found in local bundle", issuerNames: [] };
  }
  if (!credentials || credentials.length === 0) {
    return { outcome: "INVALID", reason: "No credentials provided", issuerNames: [] };
  }

  const orgMap = new Map(bundle.payload.organisations.map((o) => [o.id, o]));
  const revoked = new Set(bundle.payload.revocation.revoked_credential_ids);
  const issuerNames: string[] = [];
  const claimsList: Record<string, unknown>[] = [];

  for (const cred of credentials) {
    const p = cred.payload;
    const issuerId = String(p.issuer_org_id || "");
    const credId = String(p.credential_id || "");
    const credType = String(p.credential_type || "");

    if (credType !== policy.credential_type) {
      return {
        outcome: "INVALID",
        reason: `Expected ${policy.credential_type}, got ${credType}`,
        issuerNames,
      };
    }
    const org = orgMap.get(issuerId);
    if (!org || org.status !== "approved" || !org.public_key) {
      return {
        outcome: "INVALID",
        reason: "Unknown or unapproved issuer in trust bundle",
        issuerNames,
      };
    }
    const sigValid = await verifyEd25519Browser(p, cred.signature, org.public_key);
    if (!sigValid) {
      return {
        outcome: "INVALID",
        reason: `Invalid Ed25519 signature from ${org.name}`,
        issuerNames,
      };
    }
    if (org.tier === null || org.tier > policy.min_issuer_tier) {
      return {
        outcome: "INVALID",
        reason: `Issuer tier ${org.tier} does not meet minimum Tier ${policy.min_issuer_tier}`,
        issuerNames,
      };
    }
    if (revoked.has(credId)) {
      return {
        outcome: "INVALID",
        reason: "Credential is revoked in local trust bundle",
        issuerNames,
      };
    }
    issuerNames.push(org.name);
    claimsList.push((p.claims as Record<string, unknown>) || {});
  }

  for (const pred of policy.required_predicates) {
    const actual =
      policy.credential_type === "work_history" && pred.attribute === "months_of_experience"
        ? claimsList.reduce((s, c) => s + Number(c[pred.attribute] ?? 0), 0)
        : Number(claimsList[0][pred.attribute]);

    const ok =
      (pred.operator === ">=" && actual >= pred.value) ||
      (pred.operator === "<=" && actual <= pred.value) ||
      (pred.operator === ">" && actual > pred.value) ||
      (pred.operator === "<" && actual < pred.value);

    if (!ok) {
      return {
        outcome: "INVALID",
        reason: `Predicate not satisfied: ${pred.attribute} ${pred.operator} ${pred.value}`,
        issuerNames,
      };
    }
  }

  const ageHours =
    (Date.now() - Date.parse(bundle.payload.generated_at)) / (1000 * 60 * 60);
  if (ageHours > policy.max_bundle_age_hours) {
    return {
      outcome: "STALE",
      reason: `Trust bundle age (${ageHours.toFixed(1)}h) exceeds ${policy.max_bundle_age_hours}h limit (action: ${policy.stale_behavior})`,
      issuerNames,
    };
  }

  return {
    outcome: "VALID",
    reason: "Verified 100% offline against root-authenticated trust bundle",
    issuerNames,
  };
}
