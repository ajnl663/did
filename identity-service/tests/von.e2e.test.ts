import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createApp } from "../src/server.js";
import { createIdentityAgent, type IdentityAgentContext } from "../src/agent/credoAgent.js";
import type { Server } from "node:http";
import type { DidCommApi } from "@credo-ts/didcomm";

const runLive = process.env.RUN_LIVE_VON === "true";

describe.skipIf(!runLive)("Live VON + Credo AnonCreds E2E", () => {
  let issuerCtx: IdentityAgentContext;
  let holderCtx: IdentityAgentContext;
  let server: Server;
  let baseUrl: string;

  let issuerDid: string;
  let schemaId: string;
  let credDefId: string;
  let revRegId: string;
  let connectionId: string;
  let credExchangeId: string;
  const revIndex = 1;

  beforeAll(async () => {
    process.env.INDY_GENESIS_PATH = "../infrastructure/indy-network/genesis.txn";
    process.env.INDY_NAMESPACE = "bcovrin:test";
    process.env.INDY_ENDORSER_SEED = "000000000000000000000000Trustee1";
    const created = await createApp({
      walletId: `didwork-e2e-issuer-${Date.now()}`,
      walletKey: "e2e-issuer-key",
      inMemory: false, // use HTTP inbound transport on 3191
      connectOnStartup: true,
      didcommPort: 3191,
      didcommEndpoint: "http://localhost:3191",
      tailsBaseUrl: "http://localhost:3190/tails",
    });
    issuerCtx = created.ctx;
    await new Promise<void>((resolve) => {
      server = created.app.listen(3190, () => {
        baseUrl = "http://localhost:3190";
        resolve();
      });
    });

    // Holder agent on DIDComm port 3192
    holderCtx = await createIdentityAgent({
      walletId: `didwork-e2e-holder-${Date.now()}`,
      walletKey: "e2e-holder-key",
      inMemory: false,
      endorserSeed: "",
      connectOnStartup: true,
      didcommPort: 3192,
      didcommEndpoint: "http://localhost:3192",
    });
  }, 60000);

  afterAll(async () => {
    await holderCtx?.agent.shutdown().catch(() => {});
    await issuerCtx?.agent.shutdown().catch(() => {});
    server?.close();
  });

  it("AC-01: reports genuine VON ledger connectivity on /health and /ready", async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.indyConfigured).toBe(true);
    expect(body.indyReachable).toBe(true);
    expect(body.ledgerReadSuccessful).toBe(true);
    expect(body.ledgerWriteReady).toBe(true);
    expect(body.indyConnected).toBe(true);

    const ready = await fetch(`${baseUrl}/ready`);
    expect(ready.status).toBe(200);
  });

  it("AC-02/03/04: creates Indy DID, registers Schema + revocation-enabled CredDef, and resolves from VON", async () => {
    const didRes = await fetch(`${baseUrl}/dids/create`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ method: "indy", alias: "E2E Issuer", role: "ENDORSER" }),
    });
    expect(didRes.status).toBe(201);
    const didBody = await didRes.json();
    issuerDid = didBody.did;
    expect(issuerDid).toMatch(/^did:indy:bcovrin:test:/);

    const uniqueVer = `1.${Math.floor(Date.now() / 1000)}`;
    const schemaRes = await fetch(`${baseUrl}/anoncreds/schemas`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        issuerId: issuerDid,
        name: "didwork_work_history",
        version: uniqueVer,
        attrNames: ["worker_reference", "work_category", "months_of_experience"],
      }),
    });
    const schemaBody = await schemaRes.json();
    if (schemaRes.status !== 201) {
      console.error("Schema registration failed:", schemaRes.status, schemaBody);
    }
    expect(schemaRes.status).toBe(201);
    schemaId = schemaBody.schemaId;
    expect(schemaBody.verifiedOnLedger).toBe(true);

    const credDefRes = await fetch(`${baseUrl}/anoncreds/credential-definitions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        issuerId: issuerDid,
        schemaId,
        tag: "e2e-rev-v1",
        supportRevocation: true,
        maxCredNum: 50,
      }),
    });
    const credDefBody = await credDefRes.json();
    if (credDefRes.status !== 201) {
      console.error("CredDef registration failed:", credDefRes.status, credDefBody);
    }
    expect(credDefRes.status).toBe(201);
    credDefId = credDefBody.credentialDefinitionId;
    revRegId = credDefBody.revocationRegistryDefinitionId;
    expect(credDefId).toBeTruthy();
    expect(revRegId).toBeTruthy();
    expect(credDefBody.verifiedOnLedger).toBe(true);
  }, 60000);

  it("AC-05/06/07/08/09/10: issues real AnonCreds credential, verifies selective disclosure + predicate, then rejects after revocation (AC-11/12)", async () => {
    const holderDidComm = (holderCtx.agent.modules as unknown as { didcomm: DidCommApi<any> }).didcomm;
    const issuerDidComm = (issuerCtx.agent.modules as unknown as { didcomm: DidCommApi<any> }).didcomm;

    // 1. Connect Issuer <-> Holder
    const invRes = await fetch(`${baseUrl}/didcomm/invitations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "E2E Issuer" }),
    });
    expect(invRes.status).toBe(201);
    const invBody = await invRes.json();

    const { connectionRecord: holderConn } = await holderDidComm.oob.receiveInvitationFromUrl(
      invBody.invitationUrl,
      { label: "Worker Holder" }
    );
    expect(holderConn).toBeTruthy();

    // Wait for connection to complete on issuer side
    let issuerConnId: string | undefined;
    for (let i = 0; i < 30; i++) {
      const conns = await issuerDidComm.connections.findAllByOutOfBandId(invBody.outOfBandId);
      if (conns.length > 0 && conns[0].state === "completed") {
        issuerConnId = conns[0].id;
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    expect(issuerConnId).toBeTruthy();
    connectionId = issuerConnId!;

    // 2. Issuer offers real AnonCreds credential with revocationIndex=1
    const offerRes = await fetch(`${baseUrl}/didcomm/credentials/offer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        connectionId,
        credentialDefinitionId: credDefId,
        revocationRegistryDefinitionId: revRegId,
        revocationRegistryIndex: revIndex,
        attributes: [
          { name: "worker_reference", value: "WRK-IND-9001" },
          { name: "work_category", value: "Masonry" },
          { name: "months_of_experience", value: "36" },
        ],
      }),
    });
    expect(offerRes.status).toBe(201);
    const offerBody = await offerRes.json();
    credExchangeId = offerBody.exchangeId;

    // 3. Wait for Holder to receive offer, then accept
    let holderOfferId: string | undefined;
    for (let i = 0; i < 30; i++) {
      const recs = await holderDidComm.credentials.getAll();
      const found = recs.find((r: any) => r.threadId === offerBody.threadId && r.state === "offer-received");
      if (found) {
        holderOfferId = found.id;
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    expect(holderOfferId).toBeTruthy();

    await holderDidComm.credentials.acceptOffer({
      credentialExchangeRecordId: holderOfferId!,
    });

    // 4. Wait for Issuer to receive request, then acceptRequest to issue credential
    for (let i = 0; i < 30; i++) {
      const rec = await issuerDidComm.credentials.getById(credExchangeId);
      if (rec.state === "request-received") {
        await issuerDidComm.credentials.acceptRequest({ credentialExchangeRecordId: credExchangeId });
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }

    // 5. Wait for Holder to receive credential and store it in Askar
    for (let i = 0; i < 30; i++) {
      const rec = await holderDidComm.credentials.getById(holderOfferId!);
      if (rec.state === "credential-received") {
        await holderDidComm.credentials.acceptCredential({ credentialExchangeRecordId: holderOfferId! });
        break;
      }
      if (rec.state === "done") break;
      await new Promise((r) => setTimeout(r, 250));
    }

    const holderRecFinal = await holderDidComm.credentials.getById(holderOfferId!);
    expect(holderRecFinal.state).toBe("done");

    // 6. Send AnonCreds Proof Request (selective disclosure: only work_category + predicate months_of_experience >= 24)
    const nowSec = Math.floor(Date.now() / 1000);
    const proofReqRes = await fetch(`${baseUrl}/didcomm/proofs/request`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        connectionId,
        name: "Masonry Experience Check",
        version: "1.0",
        nonRevoked: { from: nowSec, to: nowSec },
        requestedAttributes: {
          attr_cat: {
            name: "work_category",
            restrictions: [{ cred_def_id: credDefId }],
          },
        },
        requestedPredicates: {
          pred_exp: {
            name: "months_of_experience",
            p_type: ">=",
            p_value: 24,
            restrictions: [{ cred_def_id: credDefId }],
          },
        },
      }),
    });
    expect(proofReqRes.status).toBe(201);
    const proofReqBody = await proofReqRes.json();

    // Holder receives proof request, selects credentials, and presents
    let holderProofId: string | undefined;
    for (let i = 0; i < 30; i++) {
      const recs = await holderDidComm.proofs.getAll();
      const found = recs.find((r: any) => r.threadId === proofReqBody.threadId && r.state === "request-received");
      if (found) {
        holderProofId = found.id;
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    expect(holderProofId).toBeTruthy();

    const selected = await holderDidComm.proofs.selectCredentialsForRequest({
      proofExchangeRecordId: holderProofId!,
    });
    await holderDidComm.proofs.acceptRequest({
      proofExchangeRecordId: holderProofId!,
      proofFormats: selected.proofFormats,
    });

    // Verifier receives presentation -> verify isVerified === true
    let verifiedState: any;
    for (let i = 0; i < 30; i++) {
      const rec = await issuerDidComm.proofs.getById(proofReqBody.exchangeId);
      if (rec.state === "presentation-received" || rec.state === "done") {
        if (rec.state === "presentation-received") {
          verifiedState = await issuerDidComm.proofs.acceptPresentation({
            proofExchangeRecordId: proofReqBody.exchangeId,
          });
        } else {
          verifiedState = rec;
        }
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    expect(verifiedState?.isVerified).toBe(true);

    // 7. Revoke credential on Indy Revocation Registry
    const revokeRes = await fetch(`${baseUrl}/anoncreds/revocation-status-lists/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        revocationRegistryDefinitionId: revRegId,
        revocationIndexes: [revIndex],
      }),
    });
    expect(revokeRes.status).toBe(200);

    // 8. Fresh Proof Request after revocation MUST fail (isVerified === false)
    const postRevSec = Math.floor(Date.now() / 1000) + 5;
    const proofReq2Res = await fetch(`${baseUrl}/didcomm/proofs/request`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        connectionId,
        name: "Post-Revocation Check",
        version: "1.0",
        nonRevoked: { from: postRevSec, to: postRevSec },
        requestedAttributes: {
          attr_cat: {
            name: "work_category",
            restrictions: [{ cred_def_id: credDefId }],
          },
        },
      }),
    });
    expect(proofReq2Res.status).toBe(201);
    const proofReq2Body = await proofReq2Res.json();

    let holderProof2Id: string | undefined;
    for (let i = 0; i < 30; i++) {
      const recs = await holderDidComm.proofs.getAll();
      const found = recs.find((r: any) => r.threadId === proofReq2Body.threadId && r.state === "request-received");
      if (found) {
        holderProof2Id = found.id;
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    expect(holderProof2Id).toBeTruthy();

    // Note: filterByNonRevocationRequirements=false lets holder build presentation even if revoked, so verifier sees cryptographic revocation failure
    const selected2 = await holderDidComm.proofs.selectCredentialsForRequest({
      proofExchangeRecordId: holderProof2Id!,
      proofFormats: { anoncreds: { filterByNonRevocationRequirements: false } },
    });
    await holderDidComm.proofs.acceptRequest({
      proofExchangeRecordId: holderProof2Id!,
      proofFormats: selected2.proofFormats,
    });

    let postRevRec: any;
    for (let i = 0; i < 30; i++) {
      const rec = await issuerDidComm.proofs.getById(proofReq2Body.exchangeId);
      if (rec.state === "presentation-received" || rec.state === "done" || rec.state === "abandoned") {
        postRevRec = rec;
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    expect(postRevRec?.isVerified).toBe(false);
  }, 90000);
});
