import { Router } from "express";
import type { DidCommApi } from "@credo-ts/didcomm";
import type { IdentityAgentContext } from "../agent/credoAgent.js";

export function createDidCommRouter(ctx: IdentityAgentContext): Router {
  const router = Router();

  function getDidComm(): DidCommApi<any> {
    return (ctx.agent.modules as unknown as { didcomm: DidCommApi<any> }).didcomm;
  }

  router.post("/invitations", async (req, res) => {
    try {
      const didcomm = getDidComm();
      const label = (req.body?.label as string) || "DIDWORK Issuer";
      const record = await didcomm.oob.createInvitation({
        label,
        handshake: true,
      });
      const domain =
        process.env.DIDCOMM_ENDPOINT || "http://localhost:3101";
      const invitationUrl = record.outOfBandInvitation.toUrl({ domain });
      res.status(201).json({
        outOfBandId: record.id,
        invitationUrl,
        invitation: record.outOfBandInvitation.toJSON(),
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
          createdAt: c.createdAt,
        }))
      );
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message });
    }
  });

  return router;
}
