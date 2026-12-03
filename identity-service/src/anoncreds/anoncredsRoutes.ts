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
      const { issuerId, name, version, attrNames } = req.body;
      const result = await anoncreds.registerSchema({
        schema: { issuerId, name, version, attrNames },
        options: {},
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
      res.status(201).json({
        schemaId: result.schemaState.schemaId,
        schema: result.schemaState.schema,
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
        res.status(404).json({ detail: result.resolutionMetadata.message || result.resolutionMetadata.error });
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
      const { issuerId, schemaId, tag, supportRevocation } = req.body;
      const result = await anoncreds.registerCredentialDefinition({
        credentialDefinition: { issuerId, schemaId, tag: tag || "default" },
        options: { supportRevocation: Boolean(supportRevocation) },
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
      res.status(201).json({
        credentialDefinitionId: result.credentialDefinitionState.credentialDefinitionId,
        credentialDefinition: result.credentialDefinitionState.credentialDefinition,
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
        res.status(404).json({ detail: result.resolutionMetadata.message || result.resolutionMetadata.error });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  return router;
}
