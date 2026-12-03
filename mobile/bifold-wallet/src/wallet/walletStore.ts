export type CredentialCategory =
  | "identity"
  | "work_history"
  | "skill"
  | "welfare_eligibility";

export interface StoredCredential {
  credentialId: string;
  credentialType: CredentialCategory;
  issuerOrgId: string;
  issuerName: string;
  issuerTier: number;
  issuerPublicKey: string;
  schemaId: string;
  credDefId: string;
  revocationIndex: number;
  claims: Record<string, string | number | boolean>;
  issuedAt: string;
  expiresAt: string | null;
  status: "active" | "revoked" | "expired";
  signature: string;
}

export interface ProofPredicate {
  attribute: string;
  operator: ">=" | "<=" | ">" | "<";
  value: number;
}

export interface ProofRequestPayload {
  requestId: string;
  verifierName: string;
  verifierOrgId: string;
  purpose?: string;
  credentialType: CredentialCategory;
  requestedAttributes: string[];
  requestedPredicates: ProofPredicate[];
  nonce: string;
  expiresAt: string;
}

export interface SelectiveDisclosureConsent {
  verifierName: string;
  purpose?: string;
  disclosedAttributes: Record<string, string | number | boolean>;
  predicateResults: {
    attribute: string;
    operator: string;
    threshold: number;
    satisfied: boolean;
  }[];
  matchedCredentialIds: string[];
}

export function validatePinFormat(pin: string): boolean {
  return /^\d{6}$/.test(pin);
}

export function summarizeCredentials(creds: StoredCredential[]): {
  total: number;
  byCategory: Record<CredentialCategory, number>;
} {
  const byCategory: Record<CredentialCategory, number> = {
    identity: 0,
    work_history: 0,
    skill: 0,
    welfare_eligibility: 0,
  };
  for (const c of creds) {
    byCategory[c.credentialType] += 1;
  }
  return {
    total: creds.length,
    byCategory,
  };
}

function evaluatePredicate(
  actual: unknown,
  operator: ProofPredicate["operator"],
  threshold: number
): boolean {
  const num = typeof actual === "number" ? actual : Number(actual);
  if (Number.isNaN(num)) return false;
  switch (operator) {
    case ">=":
      return num >= threshold;
    case "<=":
      return num <= threshold;
    case ">":
      return num > threshold;
    case "<":
      return num < threshold;
  }
}

export function buildConsentPreview(
  creds: StoredCredential[],
  request: ProofRequestPayload
): SelectiveDisclosureConsent {
  const matching = creds.filter(
    (c) => c.credentialType === request.credentialType && c.status === "active"
  );
  if (matching.length === 0) {
    throw new Error(`No active ${request.credentialType} credential in wallet`);
  }

  const primary = matching[0];
  const disclosedAttributes: Record<string, string | number | boolean> = {};
  for (const attr of request.requestedAttributes) {
    if (attr in primary.claims) {
      disclosedAttributes[attr] = primary.claims[attr];
    }
  }

  // Support aggregating numeric attributes (e.g. months_of_experience across work_history credentials)
  const predicateResults = request.requestedPredicates.map((pred) => {
    let valueToCheck: number;
    if (
      request.credentialType === "work_history" &&
      pred.attribute === "months_of_experience" &&
      matching.length > 1
    ) {
      valueToCheck = matching.reduce((sum, c) => {
        const val = Number(c.claims[pred.attribute] ?? 0);
        return sum + (Number.isNaN(val) ? 0 : val);
      }, 0);
    } else {
      valueToCheck = Number(primary.claims[pred.attribute]);
    }
    return {
      attribute: pred.attribute,
      operator: pred.operator,
      threshold: pred.value,
      satisfied: evaluatePredicate(valueToCheck, pred.operator, pred.value),
    };
  });

  return {
    verifierName: request.verifierName,
    purpose: request.purpose,
    disclosedAttributes,
    predicateResults,
    matchedCredentialIds: matching.map((c) => c.credentialId),
  };
}
