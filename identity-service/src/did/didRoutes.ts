import { Router } from "express";
import type { IdentityAgentContext } from "../agent/credoAgent.js";

export function createDidRouter(ctx: IdentityAgentContext): Router {
  const router = Router();

  router.get("/", async (_req, res) => {
    try {
      const dids = await ctx.agent.dids.getCreatedDids();
      res.json(
        dids.map((d) => ({
          did: d.did,
          method: d.did.split(":")[1] ?? "unknown",
        }))
      );
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.post("/create", async (req, res) => {
    try {
      const method = (req.body?.method as string) || "key";
      if (method === "indy") {
        if (!ctx.indyConnected) {
          res.status(503).json({
            detail:
              "Indy network is not configured (missing genesis.txn). Use method='key' or start VON Network.",
          });
          return;
        }
        const seed = req.body?.seed as string | undefined;
        const result = await ctx.agent.dids.create({
          method: "indy",
          options: {
            endorserDid: req.body?.endorserDid,
            endorserMode: req.body?.endorserMode || "internal",
          },
          secret: seed ? { seed } : undefined,
        });
        if (result.didState.state !== "finished") {
          res.status(400).json({
            detail:
              result.didState.state === "failed"
                ? result.didState.reason
                : `DID creation state: ${result.didState.state}`,
          });
          return;
        }
        res.status(201).json({
          did: result.didState.did,
          method: "indy",
          didDocument: result.didState.didDocument,
        });
        return;
      }

      const result = await ctx.agent.dids.create({
        method: "key",
        options: {
          createKey: {
            type: { kty: "OKP", crv: "Ed25519" },
          },
        },
      });
      if (result.didState.state !== "finished") {
        res.status(400).json({
          detail:
            result.didState.state === "failed"
              ? result.didState.reason
              : `DID creation state: ${result.didState.state}`,
        });
        return;
      }
      res.status(201).json({
        did: result.didState.did,
        method: "key",
        didDocument: result.didState.didDocument,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  router.get("/resolve/:did", async (req, res) => {
    try {
      const result = await ctx.agent.dids.resolve(req.params.did);
      if (result.didResolutionMetadata.error) {
        res.status(404).json({
          detail: result.didResolutionMetadata.message || result.didResolutionMetadata.error,
        });
        return;
      }
      res.json({
        didDocument: result.didDocument,
        metadata: result.didDocumentMetadata,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  return router;
}
