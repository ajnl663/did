import { describe, it, expect } from "vitest";
import { getTranslations } from "../src/i18n/translations.js";
import {
  buildConsentPreview,
  summarizeCredentials,
  validatePinFormat,
  type StoredCredential,
} from "../src/wallet/walletStore.js";

describe("DIDWORK Bifold Worker Wallet", () => {
  it("provides complete translations for English, Hindi, and Marathi", () => {
    for (const lang of ["en", "hi", "mr"] as const) {
      const t = getTranslations(lang);
      expect(t.welcomeTitle.length).toBeGreaterThan(0);
      expect(t.consentTitle.length).toBeGreaterThan(0);
      expect(t.approve.length).toBeGreaterThan(0);
      expect(t.reject.length).toBeGreaterThan(0);
    }
  });

  it("validates 6-digit PIN format", () => {
    expect(validatePinFormat("123456")).toBe(true);
    expect(validatePinFormat("12345")).toBe(false);
    expect(validatePinFormat("abcdef")).toBe(false);
  });

  it("summarizes credentials by category and evaluates selective disclosure + multi-credential predicates", () => {
    const creds: StoredCredential[] = [
      {
        credentialId: "c1",
        credentialType: "work_history",
        issuerOrgId: "org-emp-1",
        issuerName: "BuildCorp",
        issuerTier: 3,
        issuerPublicKey: "pk1",
        schemaId: "sc1",
        credDefId: "cd1",
        revocationIndex: 0,
        claims: {
          employer_reference: "BuildCorp",
          work_category: "masonry",
          months_of_experience: 24,
        },
        issuedAt: "2025-01-01T00:00:00Z",
        expiresAt: null,
        status: "active",
        signature: "sig1",
      },
      {
        credentialId: "c2",
        credentialType: "work_history",
        issuerOrgId: "org-emp-2",
        issuerName: "MetroSite",
        issuerTier: 3,
        issuerPublicKey: "pk2",
        schemaId: "sc1",
        credDefId: "cd2",
        revocationIndex: 1,
        claims: {
          employer_reference: "MetroSite",
          work_category: "masonry",
          months_of_experience: 18,
        },
        issuedAt: "2026-01-01T00:00:00Z",
        expiresAt: null,
        status: "active",
        signature: "sig2",
      },
    ];

    const summary = summarizeCredentials(creds);
    expect(summary.total).toBe(2);
    expect(summary.byCategory.work_history).toBe(2);

    const consent = buildConsentPreview(creds, {
      requestId: "req-1",
      verifierName: "Maharashtra Welfare Desk",
      verifierOrgId: "ver-1",
      purpose: "Verify 36+ months construction experience",
      credentialType: "work_history",
      requestedAttributes: ["work_category"],
      requestedPredicates: [
        { attribute: "months_of_experience", operator: ">=", value: 36 },
      ],
      nonce: "nonce-123",
      expiresAt: "2027-01-01T00:00:00Z",
    });

    expect(consent.disclosedAttributes).toEqual({ work_category: "masonry" });
    expect(consent.predicateResults[0].satisfied).toBe(true);
    expect(consent.matchedCredentialIds).toEqual(["c1", "c2"]);
  });
});
