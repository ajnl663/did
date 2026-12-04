import { Router } from "express";
import type { DidCommApi } from "@credo-ts/didcomm";
import type { IdentityAgentContext } from "../agent/credoAgent.js";

export function createDidCommRouter(ctx: IdentityAgentContext): Router {
  const router = Router();

  function getDidComm(): DidCommApi<any> {
    return (ctx.agent.modules as unknown as { didcomm: DidCommApi<any> }).didcomm;
  }

  function getPublicBaseUrl(): string {
    const port = process.env.PORT || 3100;
    return (process.env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/+$/, "");
  }

  // --- Connections & OOB Invitations ---

  router.get("/oob/:outOfBandId", async (req, res) => {
    try {
      const didcomm = getDidComm();
      const record = await didcomm.oob.findById(req.params.outOfBandId);
      if (!record) {
        res.status(404).json({ detail: "Out-of-band invitation not found" });
        return;
      }
      res.type("application/json").json(record.outOfBandInvitation.toJSON());
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.post("/invitations", async (req, res) => {
    try {
      const didcomm = getDidComm();
      const label = (req.body?.label as string) || "DIDWORK Issuer";
      const record = await didcomm.oob.createInvitation({
        label,
        handshake: true,
      });
      const domain = ctx.didcommEndpoint;
      const invitationUrl = record.outOfBandInvitation.toUrl({ domain });
      const shortInvitationUrl = `${getPublicBaseUrl()}/didcomm/oob/${record.id}`;
      res.status(201).json({
        outOfBandId: record.id,
        state: record.state,
        invitationUrl,
        shortInvitationUrl,
        invitation: record.outOfBandInvitation.toJSON(),
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.post("/invitations/receive", async (req, res) => {
    try {
      const didcomm = getDidComm();
      const { invitationUrl } = req.body ?? {};
      if (!invitationUrl) {
        res.status(400).json({ detail: "invitationUrl is required" });
        return;
      }
      const label = req.body?.label ? String(req.body.label) : "DIDWORK Agent";
      const { outOfBandRecord, connectionRecord } =
        await didcomm.oob.receiveInvitationFromUrl(String(invitationUrl), { label });
      res.status(201).json({
        outOfBandId: outOfBandRecord.id,
        connectionId: connectionRecord?.id ?? null,
        connectionState: connectionRecord?.state ?? null,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.get("/connections", async (_req, res) => {
    try {
      const didcomm = getDidComm();
      const connections = await didcomm.connections.getAll();
      res.json(
        connections.map((c: any) => ({
          id: c.id,
          state: c.state,
          theirLabel: c.theirLabel,
          theirDid: c.theirDid,
          did: c.did,
          outOfBandId: c.outOfBandId,
          createdAt: c.createdAt,
        }))
      );
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.get("/connections/:connectionId", async (req, res) => {
    try {
      const didcomm = getDidComm();
      const conn = await didcomm.connections.findById(req.params.connectionId);
      if (!conn) {
        res.status(404).json({ detail: "Connection not found" });
        return;
      }
      res.json({
        id: conn.id,
        state: conn.state,
        theirLabel: conn.theirLabel,
        theirDid: conn.theirDid,
        did: conn.did,
        outOfBandId: conn.outOfBandId,
        createdAt: conn.createdAt,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  // --- AnonCreds Credential Issuance (DIDComm v2) ---

  router.post("/credentials/offer", async (req, res) => {
    try {
      const didcomm = getDidComm();
      const {
        connectionId,
        credentialDefinitionId,
        attributes,
        revocationRegistryDefinitionId,
        revocationRegistryIndex,
        label,
      } = req.body ?? {};

      if (!credentialDefinitionId || !Array.isArray(attributes) || attributes.length === 0) {
        res.status(400).json({
          detail: "credentialDefinitionId and non-empty attributes[] ({name, value}) are required",
        });
        return;
      }

      const anoncredsOffer = {
        credentialDefinitionId: String(credentialDefinitionId),
        ...(revocationRegistryDefinitionId
          ? { revocationRegistryDefinitionId: String(revocationRegistryDefinitionId) }
          : {}),
        ...(revocationRegistryIndex !== undefined && revocationRegistryIndex !== null
          ? { revocationRegistryIndex: Number(revocationRegistryIndex) }
          : {}),
        attributes: attributes.map((a: any) => ({
          name: String(a.name),
          value: String(a.value),
        })),
      };

      if (connectionId) {
        const record = await didcomm.credentials.offerCredential({
          connectionId: String(connectionId),
          protocolVersion: "v2",
          credentialFormats: {
            anoncreds: anoncredsOffer,
          },
        });
        res.status(201).json({
          exchangeId: record.id,
          threadId: record.threadId,
          connectionId: record.connectionId,
          state: record.state,
          protocolVersion: record.protocolVersion,
          mode: "connected",
        });
        return;
      }

      // Connectionless OOB Credential Offer (for QR scan by holder wallet)
      const { message, credentialExchangeRecord } =
        await didcomm.credentials.createOffer({
          protocolVersion: "v2",
          credentialFormats: {
            anoncreds: anoncredsOffer,
          },
        });
      const oobRecord = await didcomm.oob.createInvitation({
        label: label ? String(label) : "DIDWORK Issuer",
        handshake: true,
        messages: [message],
      });
      const domain = ctx.didcommEndpoint;
      const invitationUrl = oobRecord.outOfBandInvitation.toUrl({ domain });
      const shortInvitationUrl = `${getPublicBaseUrl()}/didcomm/oob/${oobRecord.id}`;

      res.status(201).json({
        exchangeId: credentialExchangeRecord.id,
        threadId: credentialExchangeRecord.threadId,
        outOfBandId: oobRecord.id,
        state: credentialExchangeRecord.state,
        protocolVersion: credentialExchangeRecord.protocolVersion,
        mode: "oob",
        invitationUrl,
        shortInvitationUrl,
        invitation: oobRecord.outOfBandInvitation.toJSON(),
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.get("/credentials", async (_req, res) => {
    try {
      const didcomm = getDidComm();
      const records = await didcomm.credentials.getAll();
      res.json(
        records.map((r: any) => ({
          exchangeId: r.id,
          threadId: r.threadId,
          connectionId: r.connectionId,
          state: r.state,
          role: r.role,
          errorMessage: r.errorMessage,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
        }))
      );
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.get("/credentials/:exchangeId", async (req, res) => {
    try {
      const didcomm = getDidComm();
      const record = await didcomm.credentials.findById(req.params.exchangeId);
      if (!record) {
        res.status(404).json({ detail: "Credential exchange record not found" });
        return;
      }
      const formatData = await didcomm.credentials.getFormatData(record.id);
      let invitationUrl: string | null = null;
      let shortInvitationUrl: string | null = null;
      try {
        const oobRecords = await didcomm.oob.getAll();
        const matchedOob = oobRecords.find((o: any) =>
          o.outOfBandInvitation?.getRequests?.()?.some((r: any) =>
            JSON.stringify(r).includes(record.threadId)
          )
        );
        if (matchedOob) {
          invitationUrl = matchedOob.outOfBandInvitation.toUrl({
            domain: ctx.didcommEndpoint,
          });
          shortInvitationUrl = `${getPublicBaseUrl()}/didcomm/oob/${matchedOob.id}`;
        }
      } catch {
        // OOB lookup optional
      }
      res.json({
        exchangeId: record.id,
        threadId: record.threadId,
        connectionId: record.connectionId,
        state: record.state,
        role: record.role,
        errorMessage: record.errorMessage,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        invitationUrl,
        shortInvitationUrl,
        formatData,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.post("/credentials/:exchangeId/accept-offer", async (req, res) => {
    try {
      const didcomm = getDidComm();
      const record = await didcomm.credentials.acceptOffer({
        credentialExchangeRecordId: req.params.exchangeId,
        credentialFormats: {
          anoncreds: req.body?.linkSecretId
            ? { linkSecretId: String(req.body.linkSecretId) }
            : {},
        },
      });
      res.json({
        exchangeId: record.id,
        state: record.state,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.post("/credentials/:exchangeId/accept-request", async (req, res) => {
    try {
      const didcomm = getDidComm();
      const record = await didcomm.credentials.acceptRequest({
        credentialExchangeRecordId: req.params.exchangeId,
      });
      res.json({
        exchangeId: record.id,
        state: record.state,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.post("/credentials/:exchangeId/decline", async (req, res) => {
    try {
      const didcomm = getDidComm();
      const record = await didcomm.credentials.declineOffer({
        credentialExchangeRecordId: req.params.exchangeId,
      });
      res.json({
        exchangeId: record.id,
        state: record.state,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  // --- AnonCreds Proof Requests & Verification (DIDComm v2) ---

  router.post("/proofs/request", async (req, res) => {
    try {
      const didcomm = getDidComm();
      const {
        connectionId,
        name,
        version,
        requestedAttributes,
        requestedPredicates,
        nonRevoked,
        label,
      } = req.body ?? {};

      if (!requestedAttributes && !requestedPredicates) {
        res.status(400).json({
          detail: "At least one of requestedAttributes or requestedPredicates is required",
        });
        return;
      }

      const proofFormat = {
        name: name ? String(name) : "DIDWORK Verification Request",
        version: version ? String(version) : "1.0",
        ...(nonRevoked ? { non_revoked: nonRevoked } : {}),
        ...(requestedAttributes ? { requested_attributes: requestedAttributes } : {}),
        ...(requestedPredicates ? { requested_predicates: requestedPredicates } : {}),
      };

      if (connectionId) {
        const record = await didcomm.proofs.requestProof({
          connectionId: String(connectionId),
          protocolVersion: "v2",
          proofFormats: {
            anoncreds: proofFormat,
          },
        });
        res.status(201).json({
          exchangeId: record.id,
          threadId: record.threadId,
          connectionId: record.connectionId,
          state: record.state,
          isVerified: record.isVerified,
          mode: "connected",
        });
        return;
      }

      const { message, proofRecord } = await didcomm.proofs.createRequest({
        protocolVersion: "v2",
        proofFormats: {
          anoncreds: proofFormat,
        },
      });
      const oobRecord = await didcomm.oob.createInvitation({
        label: label ? String(label) : "DIDWORK Verifier",
        handshake: true,
        messages: [message],
      });
      const domain = ctx.didcommEndpoint;
      const invitationUrl = oobRecord.outOfBandInvitation.toUrl({ domain });
      const shortInvitationUrl = `${getPublicBaseUrl()}/didcomm/oob/${oobRecord.id}`;

      res.status(201).json({
        exchangeId: proofRecord.id,
        threadId: proofRecord.threadId,
        outOfBandId: oobRecord.id,
        state: proofRecord.state,
        isVerified: proofRecord.isVerified,
        mode: "oob",
        invitationUrl,
        shortInvitationUrl,
        invitation: oobRecord.outOfBandInvitation.toJSON(),
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.get("/proofs", async (_req, res) => {
    try {
      const didcomm = getDidComm();
      const records = await didcomm.proofs.getAll();
      res.json(
        records.map((r: any) => ({
          exchangeId: r.id,
          threadId: r.threadId,
          connectionId: r.connectionId,
          state: r.state,
          isVerified: r.isVerified,
          errorMessage: r.errorMessage,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
        }))
      );
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.get("/proofs/:exchangeId", async (req, res) => {
    try {
      const didcomm = getDidComm();
      const record = await didcomm.proofs.findById(req.params.exchangeId);
      if (!record) {
        res.status(404).json({ detail: "Proof exchange record not found" });
        return;
      }
      const formatData = await didcomm.proofs.getFormatData(record.id);
      res.json({
        exchangeId: record.id,
        threadId: record.threadId,
        connectionId: record.connectionId,
        state: record.state,
        isVerified: record.isVerified,
        errorMessage: record.errorMessage,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        formatData,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.post("/proofs/:exchangeId/accept-request", async (req, res) => {
    try {
      const didcomm = getDidComm();
      const selected = await didcomm.proofs.selectCredentialsForRequest({
        proofExchangeRecordId: req.params.exchangeId,
      });
      const record = await didcomm.proofs.acceptRequest({
        proofExchangeRecordId: req.params.exchangeId,
        proofFormats: selected.proofFormats,
      });
      res.json({
        exchangeId: record.id,
        state: record.state,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.post("/proofs/:exchangeId/accept-presentation", async (req, res) => {
    try {
      const didcomm = getDidComm();
      const record = await didcomm.proofs.acceptPresentation({
        proofExchangeRecordId: req.params.exchangeId,
      });
      res.json({
        exchangeId: record.id,
        state: record.state,
        isVerified: record.isVerified,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.post("/proofs/:exchangeId/decline", async (req, res) => {
    try {
      const didcomm = getDidComm();
      const record = await didcomm.proofs.declineRequest({
        proofExchangeRecordId: req.params.exchangeId,
      });
      res.json({
        exchangeId: record.id,
        state: record.state,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  return router;
}
