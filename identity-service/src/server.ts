import "dotenv/config";
import express from "express";
import { checkIndyConnectivity, createIdentityAgent } from "./agent/credoAgent.js";
import { createDidRouter } from "./did/didRoutes.js";
import { createAnonCredsRouter } from "./anoncreds/anoncredsRoutes.js";
import { createDidCommRouter } from "./didcomm/didcommRoutes.js";

export async function createApp(options?: {
  walletId?: string;
  walletKey?: string;
  inMemory?: boolean;
  disableIndy?: boolean;
  endorserSeed?: string;
  connectOnStartup?: boolean;
  didcommPort?: number;
  didcommEndpoint?: string;
  tailsBaseUrl?: string;
  tailsDirectoryPath?: string;
}) {
  const ctx = await createIdentityAgent(options);
  const app = express();
  app.use(express.json());
  app.use("/tails", express.static(ctx.tailsDirectoryPath));

  app.get("/", (_req, res) => {
    res.json({
      service: "didwork-identity-service",
      status: "running",
      health: "/health",
      ready: "/ready",
    });
  });

  app.get("/health", async (_req, res) => {
    const indyStatus = await checkIndyConnectivity(ctx);
    ctx.indyConnected = indyStatus.indyConnected;
    res.json({
      status: "ok",
      service: "didwork-identity-service",
      ...indyStatus,
    });
  });

  app.get("/ready", async (_req, res) => {
    const indyStatus = await checkIndyConnectivity(ctx);
    ctx.indyConnected = indyStatus.indyConnected;
    const isReady =
      indyStatus.agentInitialized &&
      (!indyStatus.indyConfigured || (indyStatus.indyReachable && indyStatus.ledgerReadSuccessful));
    res.status(isReady ? 200 : 503).json({
      status: isReady ? "ready" : "not_ready",
      service: "didwork-identity-service",
      ...indyStatus,
    });
  });

  app.use("/dids", createDidRouter(ctx));
  app.use("/anoncreds", createAnonCredsRouter(ctx));
  app.use("/didcomm", createDidCommRouter(ctx));

  return { app, ctx };
}

const isMain = process.argv[1]?.endsWith("server.ts") || process.argv[1]?.endsWith("server.js");
if (isMain) {
  const port = Number(process.env.PORT || 3100);
  createApp()
    .then(({ app }) => {
      app.listen(port, () => {
        console.log(`DIDWORK identity-service listening on http://localhost:${port}`);
      });
    })
    .catch((err) => {
      console.error("Failed to start identity-service:", err);
      process.exit(1);
    });
}
