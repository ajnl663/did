import crypto from "node:crypto";
import { Router } from "express";
import type { IdentityAgentContext } from "../agent/credoAgent.js";

export function createDidRouter(ctx: IdentityAgentContext): Router {
  const router = Router();

  router.get("/endorser", (_req, res) => {
    res.json({
      endorserDid: ctx.endorserDid,
      indyNamespace: ctx.indyNamespace,
      indyConnected: ctx.indyConnected,
    });
  });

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
              "Indy network is not connected. Verify VON Network is running and /health reports ledgerReadSuccessful=true.",
          });
          return;
        }
        const endorserDid = (req.body?.endorserDid as string | undefined) || ctx.endorserDid;
        if (!endorserDid) {
          res.status(400).json({
            detail:
              "No endorserDid provided and no default INDY_ENDORSER_SEED configured on identity-service",
          });
          return;
        }

        let keyId: string | undefined;
        const seed = req.body?.seed as string | undefined;
        if (seed) {
          const seedBytes = Buffer.from(seed, "utf-8");
          if (seedBytes.length !== 32) {
            res.status(400).json({ detail: "Indy seed must be exactly 32 bytes" });
            return;
          }
          const pkcs8Prefix = Buffer.from("302e020100300506032b657004220420", "hex");
          const privKeyObj = crypto.createPrivateKey({
            key: Buffer.concat([pkcs8Prefix, seedBytes]),
            format: "der",
            type: "pkcs8",
          });
          const jwk = privKeyObj.export({ format: "jwk" }) as {
            kty: "OKP";
            crv: "Ed25519";
            x: string;
            d: string;
          };
          const imported = await ctx.agent.kms.importKey({
            privateJwk: { kty: "OKP", crv: "Ed25519", x: jwk.x, d: jwk.d },
          });
          keyId = imported.keyId;
        }

        const result = await ctx.agent.dids.create({
          method: "indy",
          options: {
            endorserDid,
            endorserMode: "internal",
            ...(keyId ? { keyId } : {}),
            ...(req.body?.alias ? { alias: String(req.body.alias) } : {}),
            ...(req.body?.role ? { role: req.body.role } : {}),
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
      const result = await ctx.agent.dids.resolve(decodeURIComponent(req.params.did));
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
