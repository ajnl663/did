import fs from "node:fs";
import path from "node:path";
import {
  Agent,
  ConsoleLogger,
  DidsModule,
  KeyDidRegistrar,
  KeyDidResolver,
  LogLevel,
} from "@credo-ts/core";
import { AskarModule } from "@credo-ts/askar";
import { NativeAskar } from "@openwallet-foundation/askar-nodejs";
import { AnonCredsModule } from "@credo-ts/anoncreds";
import { NativeAnoncreds } from "@hyperledger/anoncreds-nodejs";
import {
  DidCommHttpOutboundTransport,
  DidCommModule,
} from "@credo-ts/didcomm";
import {
  IndyVdrAnonCredsRegistry,
  IndyVdrIndyDidRegistrar,
  IndyVdrIndyDidResolver,
  IndyVdrModule,
} from "@credo-ts/indy-vdr";
import { indyVdr } from "@hyperledger/indy-vdr-nodejs";
import {
  agentDependencies,
  DidCommHttpInboundTransport,
} from "@credo-ts/node";

export interface IdentityAgentContext {
  agent: Agent;
  indyConnected: boolean;
  indyNamespace: string;
}

function loadGenesisTransactions(): string | null {
  if (process.env.INDY_GENESIS_TXNS?.trim()) {
    return process.env.INDY_GENESIS_TXNS.trim();
  }
  const genesisPath = process.env.INDY_GENESIS_PATH;
  if (genesisPath) {
    const resolved = path.resolve(genesisPath);
    if (fs.existsSync(resolved)) {
      const content = fs.readFileSync(resolved, "utf-8").trim();
      if (content.length > 0) {
        return content;
      }
    }
  }
  return null;
}

export async function createIdentityAgent(options?: {
  walletId?: string;
  walletKey?: string;
  inMemory?: boolean;
  disableIndy?: boolean;
}): Promise<IdentityAgentContext> {
  const walletId =
    options?.walletId || process.env.WALLET_ID || "didwork-agent-wallet";
  const walletKey =
    options?.walletKey ||
    process.env.WALLET_KEY ||
    "dev-only-wallet-key-change-in-production";
  const indyNamespace = process.env.INDY_NAMESPACE || "bcovrin:test";
  const didcommPort = Number(process.env.DIDCOMM_PORT || 3101);
  const didcommEndpoint =
    process.env.DIDCOMM_ENDPOINT || `http://localhost:${didcommPort}`;
  const genesisTransactions = options?.disableIndy ? null : loadGenesisTransactions();
  const indyConnected = genesisTransactions !== null;

  const baseModules = {
    askar: new AskarModule({
      askar: NativeAskar,
      store: {
        id: walletId,
        key: walletKey,
        ...(options?.inMemory
          ? { database: { type: "sqlite", config: { inMemory: true } } }
          : {}),
      },
    }),
    dids: new DidsModule({
      registrars: indyConnected
        ? [new KeyDidRegistrar(), new IndyVdrIndyDidRegistrar()]
        : [new KeyDidRegistrar()],
      resolvers: indyConnected
        ? [new KeyDidResolver(), new IndyVdrIndyDidResolver()]
        : [new KeyDidResolver()],
    }),
    didcomm: new DidCommModule({
      endpoints: [didcommEndpoint],
      transports: {
        inbound: options?.inMemory
          ? []
          : [new DidCommHttpInboundTransport({ port: didcommPort })],
        outbound: [new DidCommHttpOutboundTransport()],
      },
    }),
    ...(indyConnected
      ? {
          indyVdr: new IndyVdrModule({
            indyVdr,
            networks: [
              {
                isProduction: false,
                indyNamespace,
                genesisTransactions,
                connectOnStartup: false,
              },
            ],
          }),
          anoncreds: new AnonCredsModule({
            anoncreds: NativeAnoncreds,
            registries: [new IndyVdrAnonCredsRegistry()],
          }),
        }
      : {}),
  };

  const agent = new Agent({
    config: {
      logger: new ConsoleLogger(LogLevel.Warn),
    },
    dependencies: agentDependencies,
    modules: baseModules,
  });

  await agent.initialize();
  return { agent, indyConnected, indyNamespace };
}
