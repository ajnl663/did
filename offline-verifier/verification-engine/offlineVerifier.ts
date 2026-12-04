import zlib from "node:zlib";
import {
  authenticateTrustBundle,
  SignedTrustBundle,
  TrustBundleAccreditation,
  TrustBundleOrganisation,
  TrustBundlePolicy,
  TrustBundleStatusList,
  verifyEd25519Signature,
} from "../trust-bundle/bundleValidator.js";

export interface OfflineProofRequest {
  requestId: string;
  policyId: string;
  credentialType: string;
  nonce: string;
  expiresAt: string;
}

export interface OfflinePresentedCredential {
  payload: {
    credential_id: string;
    issuer_org_id: string;
    issuer_tier: number;
    issuer_public_key: string;
    schema_id: string;
    cred_def_id: string;
    credential_type: string;
    worker_reference: string;
    revocation_index: number;
    claims: Record<string, unknown>;
    issued_at: string;
    expires_at: string | null;
    co_attested_by_org_id?: string | null;
  };
  signature: string;
  disclosed_attributes: Record<string, unknown>;
}

export interface OfflinePresentation {
  requestId: string;
  nonce: string;
  credentials: OfflinePresentedCredential[];
}

export interface OfflineVerificationResult {
  outcome: "VALID" | "INVALID" | "STALE";
  reason: string;
  credentialFormat?: "didwork-offline-signed-v1";
  offlineLimitations?: string;
  staleAction?: "reject" | "flag" | "accept";
  disclosedAttributes: Record<string, unknown>;
  predicateResults: {
    attribute: string;
    operator: string;
    threshold: number;
    satisfied: boolean;
  }[];
  issuerNames: string[];
}

function resolveLocalTrustChain(
  issuerOrgId: string,
  bundle: SignedTrustBundle,
  nowMs: number,
  maxDepth: number
): {
  valid: boolean;
  depth: number;
  effectiveTypes: Set<string>;
  coAttestationRequired: boolean;
  reason?: string;
} {
  const orgMap = new Map<string, TrustBundleOrganisation>(
    bundle.payload.organisations.map((o) => [o.id, o])
  );
  const accsByChild = new Map<string, TrustBundleAccreditation[]>();
  for (const acc of bundle.payload.accreditations) {
    const list = accsByChild.get(acc.child_org_id) ?? [];
    list.push(acc);
    accsByChild.set(acc.child_org_id, list);
  }

  let currentOrg = orgMap.get(issuerOrgId);
  if (!currentOrg || currentOrg.status !== "approved") {
    return {
      valid: false,
      depth: 0,
      effectiveTypes: new Set(),
      coAttestationRequired: false,
      reason: "Unknown or unapproved issuer organisation",
    };
  }
  if (currentOrg.tier === 0) {
    return {
      valid: true,
      depth: 0,
      effectiveTypes: new Set([
        "identity",
        "work_history",
        "skill",
        "welfare_eligibility",
      ]),
      coAttestationRequired: false,
    };
  }

  let depth = 0;
  let effectiveTypes: Set<string> | null = null;
  let coAttestationRequired = false;
  const visited = new Set<string>([currentOrg.id]);

  while (depth < maxDepth) {
    const candidates = (accsByChild.get(currentOrg.id) ?? []).filter(
      (a) => a.status === "active"
    );
    const acc = candidates[0];
    if (!acc) {
      return {
        valid: false,
        depth,
        effectiveTypes: new Set(),
        coAttestationRequired,
        reason: `No active accreditation for ${currentOrg.name}`,
      };
    }

    const parentOrg = orgMap.get(acc.parent_org_id);
    if (!parentOrg || parentOrg.status !== "approved" || !parentOrg.public_key) {
      return {
        valid: false,
        depth,
        effectiveTypes: new Set(),
        coAttestationRequired,
        reason: "Parent organisation in trust chain is not approved",
      };
    }
    if (visited.has(parentOrg.id)) {
      return {
        valid: false,
        depth,
        effectiveTypes: new Set(),
        coAttestationRequired,
        reason: "Cycle detected in accreditation chain",
      };
    }
    visited.add(parentOrg.id);

    const validFrom = Date.parse(acc.valid_from);
    const validUntil = Date.parse(acc.valid_until);
    if (nowMs < validFrom || nowMs > validUntil) {
      return {
        valid: false,
        depth,
        effectiveTypes: new Set(),
        coAttestationRequired,
        reason: `Accreditation ${acc.id} is expired or not yet valid`,
      };
    }

    const signingPayload = {
      accreditation_id: acc.id,
      parent_org_id: acc.parent_org_id,
      child_org_id: acc.child_org_id,
      accreditation_tier: acc.accreditation_tier,
      permitted_credential_types: [...acc.permitted_credential_types].sort(),
      can_delegate: acc.can_delegate,
      co_attestation_required: acc.co_attestation_required,
      valid_from: acc.valid_from,
      valid_until: acc.valid_until,
    };
    if (!verifyEd25519Signature(signingPayload, acc.signature, parentOrg.public_key)) {
      return {
        valid: false,
        depth,
        effectiveTypes: new Set(),
        coAttestationRequired,
        reason: `Invalid signature on accreditation ${acc.id}`,
      };
    }

    depth += 1;
    const accTypes = new Set(acc.permitted_credential_types);
    if (effectiveTypes === null) {
      effectiveTypes = accTypes;
    } else {
      const prev: Set<string> = effectiveTypes;
      effectiveTypes = new Set(Array.from(prev).filter((t) => accTypes.has(t)));
    }
    if (acc.co_attestation_required) {
      coAttestationRequired = true;
    }

    if (parentOrg.tier === 0) {
      return {
        valid: true,
        depth,
        effectiveTypes,
        coAttestationRequired,
      };
    }
    currentOrg = parentOrg;
  }

  return {
    valid: false,
    depth,
    effectiveTypes: new Set(),
    coAttestationRequired,
    reason: `Trust chain exceeded maximum depth of ${maxDepth}`,
  };
}

function evalPredicate(actual: number, op: string, threshold: number): boolean {
  switch (op) {
    case ">=":
      return actual >= threshold;
    case "<=":
      return actual <= threshold;
    case ">":
      return actual > threshold;
    case "<":
      return actual < threshold;
    default:
      return false;
  }
}

export class LocalOfflineVerifier {
  private readonly usedNonces = new Set<string>();

  constructor(private readonly pinnedRootPublicKey: string) {}

  verify(params: {
    bundle: SignedTrustBundle;
    request: OfflineProofRequest;
    presentation: OfflinePresentation;
    now?: Date;
  }): OfflineVerificationResult {
    const { bundle, request, presentation } = params;
    const nowMs = (params.now ?? new Date()).getTime();

    // 1. Authenticate trust bundle against pinned root key
    const auth = authenticateTrustBundle(bundle, this.pinnedRootPublicKey);
    if (!auth.authenticated) {
      return {
        outcome: "INVALID",
        reason: auth.reason || "Untrusted bundle",
        disclosedAttributes: {},
        predicateResults: [],
        issuerNames: [],
      };
    }

    // 2. Request nonce & expiry & replay check
    if (this.usedNonces.has(request.nonce)) {
      return {
        outcome: "INVALID",
        reason: "Proof request nonce already used (replay rejected)",
        disclosedAttributes: {},
        predicateResults: [],
        issuerNames: [],
      };
    }
    if (
      presentation.requestId !== request.requestId ||
      presentation.nonce !== request.nonce
    ) {
      return {
        outcome: "INVALID",
        reason: "Presentation requestId or nonce does not match request",
        disclosedAttributes: {},
        predicateResults: [],
        issuerNames: [],
      };
    }
    if (Date.parse(request.expiresAt) < nowMs) {
      return {
        outcome: "INVALID",
        reason: "Verification request has expired",
        disclosedAttributes: {},
        predicateResults: [],
        issuerNames: [],
      };
    }
    this.usedNonces.add(request.nonce);

    // 3. Locate policy inside the signed bundle
    const policy: TrustBundlePolicy | undefined = bundle.payload.policies.find(
      (p) => p.id === request.policyId
    );
    if (!policy) {
      return {
        outcome: "INVALID",
        reason: "Verification policy not found in trust bundle",
        disclosedAttributes: {},
        predicateResults: [],
        issuerNames: [],
      };
    }

    if (!presentation.credentials || presentation.credentials.length === 0) {
      return {
        outcome: "INVALID",
        reason: "No credentials included in presentation",
        disclosedAttributes: {},
        predicateResults: [],
        issuerNames: [],
      };
    }

    const orgMap = new Map(
      bundle.payload.organisations.map((o) => [o.id, o])
    );
    const revokedSet = new Set(bundle.payload.revocation.revoked_credential_ids);
    const statusListsByOrg = new Map<string, TrustBundleStatusList>(
      (bundle.payload.revocation.status_lists ?? []).map((sl) => [
        sl.organisation_id,
        sl,
      ])
    );
    const issuerNames: string[] = [];
    const mergedDisclosed: Record<string, unknown> = {};
    const verifiedClaimsList: Record<string, unknown>[] = [];

    for (const cred of presentation.credentials) {
      const p = cred.payload;
      if (p.credential_type !== policy.credential_type) {
        return {
          outcome: "INVALID",
          reason: `Expected credential type '${policy.credential_type}', got '${p.credential_type}'`,
          disclosedAttributes: {},
          predicateResults: [],
          issuerNames,
        };
      }

      const issuerOrg = orgMap.get(p.issuer_org_id);
      if (!issuerOrg || issuerOrg.status !== "approved" || !issuerOrg.public_key) {
        return {
          outcome: "INVALID",
          reason: "Unknown or unapproved issuer in local trust bundle",
          disclosedAttributes: {},
          predicateResults: [],
          issuerNames,
        };
      }

      if (!verifyEd25519Signature(p, cred.signature, issuerOrg.public_key)) {
        return {
          outcome: "INVALID",
          reason: `Invalid cryptographic signature from ${issuerOrg.name}`,
          disclosedAttributes: {},
          predicateResults: [],
          issuerNames,
        };
      }

      if (issuerOrg.tier === null || issuerOrg.tier > policy.min_issuer_tier) {
        return {
          outcome: "INVALID",
          reason: `Issuer tier ${issuerOrg.tier} does not meet minimum tier ${policy.min_issuer_tier}`,
          disclosedAttributes: {},
          predicateResults: [],
          issuerNames,
        };
      }

      if (
        policy.accepted_issuer_categories.length > 0 &&
        !policy.accepted_issuer_categories.includes(issuerOrg.org_type)
      ) {
        return {
          outcome: "INVALID",
          reason: `Issuer category '${issuerOrg.org_type}' not accepted by policy`,
          disclosedAttributes: {},
          predicateResults: [],
          issuerNames,
        };
      }

      const chain = resolveLocalTrustChain(
        issuerOrg.id,
        bundle,
        nowMs,
        policy.max_chain_depth
      );
      if (!chain.valid) {
        return {
          outcome: "INVALID",
          reason: chain.reason || "Invalid issuer accreditation chain",
          disclosedAttributes: {},
          predicateResults: [],
          issuerNames,
        };
      }
      if (!chain.effectiveTypes.has(policy.credential_type)) {
        return {
          outcome: "INVALID",
          reason: "Issuer is not accredited for this credential type",
          disclosedAttributes: {},
          predicateResults: [],
          issuerNames,
        };
      }

      if (
        (policy.co_attestation_required || chain.coAttestationRequired) &&
        !p.co_attested_by_org_id
      ) {
        return {
          outcome: "INVALID",
          reason: "Required co-attestation is missing",
          disclosedAttributes: {},
          predicateResults: [],
          issuerNames,
        };
      }

      if (policy.revocation_mechanism === "status_list") {
        const sl = statusListsByOrg.get(issuerOrg.id);
        if (sl) {
          const slPayload = {
            organisation_id: sl.organisation_id,
            version: sl.version,
            total_entries: sl.total_entries,
            encoded_list: sl.encoded_list,
            issued_at: sl.issued_at,
          };
          if (!verifyEd25519Signature(slPayload, sl.signature, issuerOrg.public_key)) {
            return {
              outcome: "INVALID",
              reason: `Invalid issuer signature on status list for ${issuerOrg.name}`,
              disclosedAttributes: {},
              predicateResults: [],
              issuerNames,
            };
          }
          const rawBits = zlib.inflateSync(Buffer.from(sl.encoded_list, "base64url"));
          const byteIdx = Math.floor(p.revocation_index / 8);
          const bitMask = 1 << (p.revocation_index % 8);
          if (byteIdx < rawBits.length && (rawBits[byteIdx] & bitMask) !== 0) {
            return {
              outcome: "INVALID",
              reason: "Credential has been revoked (signed status list)",
              disclosedAttributes: {},
              predicateResults: [],
              issuerNames,
            };
          }
        }
      }

      if (revokedSet.has(p.credential_id)) {
        return {
          outcome: "INVALID",
          reason: "Credential has been revoked",
          disclosedAttributes: {},
          predicateResults: [],
          issuerNames,
        };
      }

      if (p.expires_at && Date.parse(p.expires_at) < nowMs) {
        return {
          outcome: "INVALID",
          reason: "Credential has expired",
          disclosedAttributes: {},
          predicateResults: [],
          issuerNames,
        };
      }

      issuerNames.push(issuerOrg.name);
      verifiedClaimsList.push(p.claims);
      for (const attr of policy.required_attributes) {
        if (attr in cred.disclosed_attributes) {
          mergedDisclosed[attr] = cred.disclosed_attributes[attr];
        } else if (attr in p.claims) {
          mergedDisclosed[attr] = p.claims[attr];
        }
      }
    }

    // 4. Required attributes & predicates
    const missing = policy.required_attributes.filter(
      (a) => !(a in mergedDisclosed)
    );
    if (missing.length > 0) {
      return {
        outcome: "INVALID",
        reason: `Missing required attributes: ${missing.join(", ")}`,
        disclosedAttributes: mergedDisclosed,
        predicateResults: [],
        issuerNames,
      };
    }

    const predicateResults: OfflineVerificationResult["predicateResults"] = [];
    for (const pred of policy.required_predicates) {
      let actualVal: number;
      if (
        policy.credential_type === "work_history" &&
        pred.attribute === "months_of_experience"
      ) {
        actualVal = verifiedClaimsList.reduce(
          (sum, c) => sum + Number(c[pred.attribute] ?? 0),
          0
        );
      } else {
        actualVal = Number(verifiedClaimsList[0][pred.attribute]);
      }

      const satisfied =
        !Number.isNaN(actualVal) &&
        evalPredicate(actualVal, pred.operator, pred.value);
      predicateResults.push({
        attribute: pred.attribute,
        operator: pred.operator,
        threshold: pred.value,
        satisfied,
      });
      if (!satisfied) {
        return {
          outcome: "INVALID",
          reason: `Predicate not satisfied: ${pred.attribute} ${pred.operator} ${pred.value}`,
          disclosedAttributes: mergedDisclosed,
          predicateResults,
          issuerNames,
        };
      }
    }

    // 5. Bundle freshness check (never silently convert STALE to VALID)
    const generatedAtMs = Date.parse(bundle.payload.generated_at);
    const ageHours = (nowMs - generatedAtMs) / (1000 * 60 * 60);
    if (
      ageHours > policy.max_bundle_age_hours ||
      Date.parse(bundle.payload.expires_at) < nowMs
    ) {
      return {
        outcome: "STALE",
        credentialFormat: "didwork-offline-signed-v1",
        offlineLimitations: `Trust bundle generated at ${bundle.payload.generated_at} has exceeded freshness limits; revocations after that time cannot be detected offline.`,
        staleAction: policy.stale_behavior,
        reason: `Trust bundle age (${ageHours.toFixed(1)}h) exceeds policy limit (${policy.max_bundle_age_hours}h); policy action: ${policy.stale_behavior}`,
        disclosedAttributes: mergedDisclosed,
        predicateResults,
        issuerNames,
      };
    }

    return {
      outcome: "VALID",
      credentialFormat: "didwork-offline-signed-v1",
      offlineLimitations: `Verified against offline trust bundle generated at ${bundle.payload.generated_at}; revocations published after this timestamp cannot be known until online sync.`,
      reason: "Proof, issuer accreditation chain, revocation status, and bundle freshness verified locally",
      disclosedAttributes: mergedDisclosed,
      predicateResults,
      issuerNames,
    };
  }
}
