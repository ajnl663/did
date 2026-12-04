import { Router } from "express";
import type { AnonCredsApi } from "@credo-ts/anoncreds";
import type { IdentityAgentContext } from "../agent/credoAgent.js";

export function createAnonCredsRouter(ctx: IdentityAgentContext): Router {
  const router = Router();

  function getAnonCreds(): AnonCredsApi | null {
    if (!ctx.indyConnected) return null;
    return (ctx.agent.modules as { anoncreds?: AnonCredsApi }).anoncreds ?? null;
  }

  router.post("/schemas", async (req, res) => {
    const anoncreds = getAnonCreds();
    if (!anoncreds) {
      res.status(503).json({
        detail: "Indy network is not connected; cannot register schema on ledger",
      });
      return;
    }
    try {
      const issuerId = (req.body?.issuerId as string | undefined) || ctx.endorserDid;
      const endorserDid =
        (req.body?.endorserDid as string | undefined) || issuerId || ctx.endorserDid;
      const { name, version, attrNames } = req.body ?? {};

      if (!issuerId || !name || !version || !Array.isArray(attrNames) || attrNames.length === 0) {
        res.status(400).json({
          detail: "issuerId, name, version, and non-empty attrNames[] are required",
        });
        return;
      }
      if (!endorserDid) {
        res.status(400).json({
          detail: "endorserDid is required to write schema to Indy ledger",
        });
        return;
      }

      const result = await anoncreds.registerSchema({
        schema: {
          issuerId,
          name: String(name),
          version: String(version),
          attrNames: attrNames.map(String),
        },
        options: {
          endorserMode: "internal",
          endorserDid,
        },
      });
      if (result.schemaState.state !== "finished") {
        res.status(400).json({
          detail:
            result.schemaState.state === "failed"
              ? result.schemaState.reason
              : `Schema state: ${result.schemaState.state}`,
        });
        return;
      }

      const schemaId = result.schemaState.schemaId;
      const verified = await anoncreds.getSchema(schemaId);
      if (verified.resolutionMetadata.error || !verified.schema) {
        res.status(502).json({
          detail: `Schema registered (${schemaId}) but ledger resolution failed: ${
            verified.resolutionMetadata.message || verified.resolutionMetadata.error
          }`,
        });
        return;
      }

      res.status(201).json({
        schemaId,
        schema: verified.schema,
        verifiedOnLedger: true,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.get("/schemas/:schemaId", async (req, res) => {
    const anoncreds = getAnonCreds();
    if (!anoncreds) {
      res.status(503).json({ detail: "Indy network is not connected" });
      return;
    }
    try {
      const result = await anoncreds.getSchema(decodeURIComponent(req.params.schemaId));
      if (result.resolutionMetadata.error) {
        res.status(404).json({
          detail: result.resolutionMetadata.message || result.resolutionMetadata.error,
        });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.post("/credential-definitions", async (req, res) => {
    const anoncreds = getAnonCreds();
    if (!anoncreds) {
      res.status(503).json({
        detail: "Indy network is not connected; cannot register credential definition on ledger",
      });
      return;
    }
    try {
      const issuerId = (req.body?.issuerId as string | undefined) || ctx.endorserDid;
      const endorserDid =
        (req.body?.endorserDid as string | undefined) || issuerId || ctx.endorserDid;
      const { schemaId, tag, supportRevocation, maxCredNum } = req.body ?? {};

      if (!issuerId || !schemaId) {
        res.status(400).json({ detail: "issuerId and schemaId are required" });
        return;
      }
      if (!endorserDid) {
        res.status(400).json({
          detail: "endorserDid is required to write credential definition to Indy ledger",
        });
        return;
      }

      // Confirm schema exists on ledger before creating credDef
      const schemaRes = await anoncreds.getSchema(String(schemaId));
      if (schemaRes.resolutionMetadata.error || !schemaRes.schema) {
        res.status(404).json({
          detail: `Schema ${schemaId} not found on Indy ledger: ${
            schemaRes.resolutionMetadata.message || schemaRes.resolutionMetadata.error
          }`,
        });
        return;
      }

      const revEnabled = Boolean(supportRevocation);
      const resolvedTag = tag ? String(tag).trim() : "default";
      const existingCredDefs = await anoncreds.getCreatedCredentialDefinitions({
        issuerId,
        schemaId: String(schemaId),
        tag: resolvedTag,
      });
      if (existingCredDefs.length > 0) {
        res.status(409).json({
          detail: `Credential definition with tag '${resolvedTag}' already exists for this issuer and schema (${existingCredDefs[0].credentialDefinitionId}). Please use a unique tag (e.g. '${resolvedTag}-v2').`,
        });
        return;
      }

      const result = await anoncreds.registerCredentialDefinition({
        credentialDefinition: {
          issuerId,
          schemaId: String(schemaId),
          tag: resolvedTag,
        },
        options: {
          supportRevocation: revEnabled,
          endorserMode: "internal",
          endorserDid,
        },
      });
      if (result.credentialDefinitionState.state !== "finished") {
        res.status(400).json({
          detail:
            result.credentialDefinitionState.state === "failed"
              ? result.credentialDefinitionState.reason
              : `CredDef state: ${result.credentialDefinitionState.state}`,
        });
        return;
      }

      const credentialDefinitionId = result.credentialDefinitionState.credentialDefinitionId;
      const verified = await anoncreds.getCredentialDefinition(credentialDefinitionId);
      if (verified.resolutionMetadata.error || !verified.credentialDefinition) {
        res.status(502).json({
          detail: `CredDef registered (${credentialDefinitionId}) but ledger resolution failed`,
        });
        return;
      }

      // Optionally initialize a revocation registry if supportRevocation=true and autoCreateRevReg !== false
      let revocationRegistryDefinitionId: string | null = null;
      if (revEnabled && req.body?.autoCreateRevReg !== false) {
        const revRegRes = await anoncreds.registerRevocationRegistryDefinition({
          revocationRegistryDefinition: {
            issuerId,
            credentialDefinitionId,
            tag: `${resolvedTag}-rev-${Date.now()}`,
            maximumCredentialNumber: Number(maxCredNum || 100),
          },
          options: {
            endorserMode: "internal",
            endorserDid,
          },
        });
        if (revRegRes.revocationRegistryDefinitionState.state !== "finished") {
          res.status(502).json({
            detail:
              revRegRes.revocationRegistryDefinitionState.state === "failed"
                ? `CredDef created (${credentialDefinitionId}) but RevReg failed: ${revRegRes.revocationRegistryDefinitionState.reason}`
                : `RevReg state: ${revRegRes.revocationRegistryDefinitionState.state}`,
          });
          return;
        }
        revocationRegistryDefinitionId =
          revRegRes.revocationRegistryDefinitionState.revocationRegistryDefinitionId;

        const statusListRes = await anoncreds.registerRevocationStatusList({
          revocationStatusList: {
            issuerId,
            revocationRegistryDefinitionId,
          },
          options: {
            endorserMode: "internal",
            endorserDid,
          },
        });
        if (statusListRes.revocationStatusListState.state !== "finished") {
          res.status(502).json({
            detail:
              statusListRes.revocationStatusListState.state === "failed"
                ? `RevReg created (${revocationRegistryDefinitionId}) but initial status list failed: ${statusListRes.revocationStatusListState.reason}`
                : `RevStatusList state: ${statusListRes.revocationStatusListState.state}`,
          });
          return;
        }
      }

      res.status(201).json({
        credentialDefinitionId,
        credentialDefinition: verified.credentialDefinition,
        revocationRegistryDefinitionId,
        verifiedOnLedger: true,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.get("/credential-definitions/:credDefId", async (req, res) => {
    const anoncreds = getAnonCreds();
    if (!anoncreds) {
      res.status(503).json({ detail: "Indy network is not connected" });
      return;
    }
    try {
      const result = await anoncreds.getCredentialDefinition(
        decodeURIComponent(req.params.credDefId)
      );
      if (result.resolutionMetadata.error) {
        res.status(404).json({
          detail: result.resolutionMetadata.message || result.resolutionMetadata.error,
        });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.post("/revocation-registries", async (req, res) => {
    const anoncreds = getAnonCreds();
    if (!anoncreds) {
      res.status(503).json({ detail: "Indy network is not connected" });
      return;
    }
    try {
      const issuerId = (req.body?.issuerId as string | undefined) || ctx.endorserDid;
      const endorserDid =
        (req.body?.endorserDid as string | undefined) || issuerId || ctx.endorserDid;
      const { credentialDefinitionId, tag, maximumCredentialNumber } = req.body ?? {};
      if (!issuerId || !credentialDefinitionId || !endorserDid) {
        res.status(400).json({
          detail: "issuerId, credentialDefinitionId, and endorserDid are required",
        });
        return;
      }

      const revRegRes = await anoncreds.registerRevocationRegistryDefinition({
        revocationRegistryDefinition: {
          issuerId,
          credentialDefinitionId: String(credentialDefinitionId),
          tag: tag ? String(tag) : `rev-${Date.now()}`,
          maximumCredentialNumber: Number(maximumCredentialNumber || 100),
        },
        options: { endorserMode: "internal", endorserDid },
      });
      if (revRegRes.revocationRegistryDefinitionState.state !== "finished") {
        res.status(400).json({
          detail:
            revRegRes.revocationRegistryDefinitionState.state === "failed"
              ? revRegRes.revocationRegistryDefinitionState.reason
              : `RevReg state: ${revRegRes.revocationRegistryDefinitionState.state}`,
        });
        return;
      }
      const revocationRegistryDefinitionId =
        revRegRes.revocationRegistryDefinitionState.revocationRegistryDefinitionId;

      const statusListRes = await anoncreds.registerRevocationStatusList({
        revocationStatusList: {
          issuerId,
          revocationRegistryDefinitionId,
        },
        options: { endorserMode: "internal", endorserDid },
      });
      if (statusListRes.revocationStatusListState.state !== "finished") {
        res.status(502).json({
          detail:
            statusListRes.revocationStatusListState.state === "failed"
              ? statusListRes.revocationStatusListState.reason
              : `StatusList state: ${statusListRes.revocationStatusListState.state}`,
        });
        return;
      }

      res.status(201).json({
        revocationRegistryDefinitionId,
        revocationRegistryDefinition:
          revRegRes.revocationRegistryDefinitionState.revocationRegistryDefinition,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.post("/revocation-status-lists/revoke", async (req, res) => {
    const anoncreds = getAnonCreds();
    if (!anoncreds) {
      res.status(503).json({ detail: "Indy network is not connected" });
      return;
    }
    try {
      const revRegIdStr = String(req.body?.revocationRegistryDefinitionId || "");
      const ownerDidFromId = revRegIdStr.includes("/") ? revRegIdStr.split("/")[0] : undefined;
      const endorserDid =
        (req.body?.endorserDid as string | undefined) ||
        (req.body?.issuerId as string | undefined) ||
        ownerDidFromId ||
        ctx.endorserDid;
      const { revocationRegistryDefinitionId, revocationIndexes } = req.body ?? {};
      if (
        !revocationRegistryDefinitionId ||
        !Array.isArray(revocationIndexes) ||
        revocationIndexes.length === 0 ||
        !endorserDid
      ) {
        res.status(400).json({
          detail:
            "revocationRegistryDefinitionId, non-empty revocationIndexes[], and endorserDid are required",
        });
        return;
      }

      const updateRes = await anoncreds.updateRevocationStatusList({
        revocationStatusList: {
          revocationRegistryDefinitionId: String(revocationRegistryDefinitionId),
          revokedCredentialIndexes: revocationIndexes.map(Number),
        },
        options: {
          endorserMode: "internal",
          endorserDid,
        },
      });
      if (updateRes.revocationStatusListState.state !== "finished") {
        res.status(400).json({
          detail:
            updateRes.revocationStatusListState.state === "failed"
              ? updateRes.revocationStatusListState.reason
              : `Revocation update state: ${updateRes.revocationStatusListState.state}`,
        });
        return;
      }

      res.json({
        revocationRegistryDefinitionId,
        revokedCredentialIndexes: revocationIndexes.map(Number),
        state: updateRes.revocationStatusListState.state,
        revocationStatusList: updateRes.revocationStatusListState.revocationStatusList,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.get("/revocation-status-lists/:revRegId", async (req, res) => {
    const anoncreds = getAnonCreds();
    if (!anoncreds) {
      res.status(503).json({ detail: "Indy network is not connected" });
      return;
    }
    try {
      const timestamp = Number(req.query.timestamp || Math.floor(Date.now() / 1000));
      const result = await anoncreds.getRevocationStatusList(
        decodeURIComponent(req.params.revRegId),
        timestamp
      );
      if (result.resolutionMetadata.error) {
        res.status(404).json({
          detail: result.resolutionMetadata.message || result.resolutionMetadata.error,
        });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  return router;
}
