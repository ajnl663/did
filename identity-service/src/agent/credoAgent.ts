import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  Agent,
  ConsoleLogger,
  DidsModule,
  KeyDidRegistrar,
  KeyDidResolver,
  LogLevel,
  TypedArrayEncoder,
} from "@credo-ts/core";
import { AskarModule } from "@credo-ts/askar";
import { NativeAskar } from "@openwallet-foundation/askar-nodejs";
import {
  AnonCredsDidCommCredentialFormatService,
  AnonCredsDidCommProofFormatService,
  AnonCredsModule,
} from "@credo-ts/anoncreds";
import { LocalTailsFileService } from "../anoncreds/LocalTailsFileService.js";
import { NativeAnoncreds } from "@hyperledger/anoncreds-nodejs";
import {
  DidCommAutoAcceptCredential,
  DidCommAutoAcceptProof,
  DidCommCredentialV2Protocol,
  DidCommHttpOutboundTransport,
  DidCommModule,
  DidCommProofV2Protocol,
} from "@credo-ts/didcomm";
import {
  IndyVdrAnonCredsRegistry,
  IndyVdrIndyDidRegistrar,
  IndyVdrIndyDidResolver,
  IndyVdrModule,
  IndyVdrPoolService,
} from "@credo-ts/indy-vdr";
import { indyVdr } from "@hyperledger/indy-vdr-nodejs";
import {
  agentDependencies,
  DidCommHttpInboundTransport,
} from "@credo-ts/node";

export interface IdentityAgentContext {
  agent: Agent;
  indyConfigured: boolean;
  indyConnected: boolean;
  indyNamespace: string;
  endorserDid: string | null;
  didcommEndpoint: string;
  tailsDirectoryPath: string;
}

export interface IndyHealthStatus {
  serviceRunning: boolean;
  agentInitialized: boolean;
  indyConfigured: boolean;
  indyReachable: boolean;
  ledgerReadSuccessful: boolean;
  ledgerWriteReady: boolean;
  indyConnected: boolean;
  indyNamespace: string;
  endorserDid: string | null;
  error?: string;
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

/**
 * Derive an Ed25519 JWK + Indy DID from a 32-byte ASCII/raw seed using Node crypto.
 * Matches Hyperledger Indy's deterministic DID = base58(verkey[0..16]) derivation.
 */
function deriveIndyDidFromSeed(seedStr: string, namespace: string): {
  did: string;
  privateJwk: { kty: "OKP"; crv: "Ed25519"; x: string; d: string };
} {
  const seedBytes = Buffer.from(seedStr, "utf-8");
  if (seedBytes.length !== 32) {
    throw new Error(`Indy seed must be exactly 32 bytes (got ${seedBytes.length})`);
  }
  // PKCS#8 Ed25519 private key prefix (RFC 8410)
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
  const pubRaw = Buffer.from(jwk.x, "base64url");
  const shortId = TypedArrayEncoder.toBase58(pubRaw.subarray(0, 16));
  return {
    did: `did:indy:${namespace}:${shortId}`,
    privateJwk: { kty: "OKP", crv: "Ed25519", x: jwk.x, d: jwk.d },
  };
}

async function importEndorserDidIfConfigured(
  agent: Agent,
  indyNamespace: string,
  endorserSeed?: string
): Promise<string | null> {
  const seed = endorserSeed?.trim();
  if (!seed) return null;

  const { did, privateJwk } = deriveIndyDidFromSeed(seed, indyNamespace);
  const existing = await agent.dids.getCreatedDids({ did });
  if (existing.length > 0) {
    return did;
  }

  const importedKey = await agent.kms.importKey({ privateJwk });
  const resolved = await agent.dids.resolve(did);
  if (resolved.didResolutionMetadata.error || !resolved.didDocument) {
    throw new Error(
      `Failed to resolve endorser DID ${did} on ledger: ${
        resolved.didResolutionMetadata.message || resolved.didResolutionMetadata.error || "not found"
      }`
    );
  }

  await agent.dids.import({
    did,
    didDocument: resolved.didDocument,
    keys: [
      {
        kmsKeyId: importedKey.keyId,
        didDocumentRelativeKeyId: "#verkey",
      },
    ],
    overwrite: true,
  });

  return did;
}

export async function checkIndyConnectivity(
  ctx: IdentityAgentContext
): Promise<IndyHealthStatus> {
  const base: IndyHealthStatus = {
    serviceRunning: true,
    agentInitialized: ctx.agent.isInitialized,
    indyConfigured: ctx.indyConfigured,
    indyReachable: false,
    ledgerReadSuccessful: false,
    ledgerWriteReady: Boolean(ctx.endorserDid),
    indyConnected: false,
    indyNamespace: ctx.indyNamespace,
    endorserDid: ctx.endorserDid,
  };

  if (!ctx.indyConfigured) {
    return {
      ...base,
      error: "Indy genesis transactions are not configured",
    };
  }

  try {
    const poolService = ctx.agent.dependencyManager.resolve(IndyVdrPoolService);
    const pool = poolService.getPoolForNamespace(ctx.indyNamespace);
    await pool.refreshConnection();
    base.indyReachable = true;

    // Verify genuine ledger read against Genesis Steward NYM
    const stewardDid = `did:indy:${ctx.indyNamespace}:Th7MpTaRZVRYnPiabds81Y`;
    const resolved = await ctx.agent.dids.resolve(stewardDid, { useCache: false });
    if (resolved.didResolutionMetadata.error || !resolved.didDocument) {
      return {
        ...base,
        error:
          resolved.didResolutionMetadata.message ||
          resolved.didResolutionMetadata.error ||
          "Ledger read failed for genesis steward DID",
      };
    }
    base.ledgerReadSuccessful = true;
    base.indyConnected = true;
    return base;
  } catch (err) {
    return {
      ...base,
      error: (err as Error).message,
    };
  }
}

export async function createIdentityAgent(options?: {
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
}): Promise<IdentityAgentContext> {
  const walletId =
    options?.walletId || process.env.WALLET_ID || "didwork-agent-wallet";
  const walletKey =
    options?.walletKey ||
    process.env.WALLET_KEY ||
    "dev-only-wallet-key-change-in-production";
  const indyNamespace = process.env.INDY_NAMESPACE || "bcovrin:test";
  const didcommPort = options?.didcommPort ?? Number(process.env.DIDCOMM_PORT || 3101);
  const didcommEndpoint =
    options?.didcommEndpoint ||
    process.env.DIDCOMM_ENDPOINT ||
    `http://localhost:${didcommPort}`;
  const genesisTransactions = options?.disableIndy ? null : loadGenesisTransactions();
  const indyConfigured = genesisTransactions !== null;

  const anoncredsCredentialFormat = new AnonCredsDidCommCredentialFormatService();
  const anoncredsProofFormat = new AnonCredsDidCommProofFormatService();
  const tailsFileService = new LocalTailsFileService({
    tailsBaseUrl: options?.tailsBaseUrl,
    tailsDirectoryPath: options?.tailsDirectoryPath,
  });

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
      registrars: indyConfigured
        ? [new KeyDidRegistrar(), new IndyVdrIndyDidRegistrar()]
        : [new KeyDidRegistrar()],
      resolvers: indyConfigured
        ? [new KeyDidResolver(), new IndyVdrIndyDidResolver()]
        : [new KeyDidResolver()],
    }),
    didcomm: new DidCommModule({
      endpoints: [didcommEndpoint],
      connections: {
        autoAcceptConnections: true,
      },
      transports: {
        inbound: options?.inMemory
          ? []
          : [new DidCommHttpInboundTransport({ port: didcommPort })],
        outbound: [new DidCommHttpOutboundTransport()],
      },
      credentials: {
        autoAcceptCredentials: DidCommAutoAcceptCredential.ContentApproved,
        credentialProtocols: [
          new DidCommCredentialV2Protocol({
            credentialFormats: [anoncredsCredentialFormat],
          }),
        ],
      },
      proofs: {
        autoAcceptProofs: DidCommAutoAcceptProof.ContentApproved,
        proofProtocols: [
          new DidCommProofV2Protocol({
            proofFormats: [anoncredsProofFormat],
          }),
        ],
      },
    }),
    ...(indyConfigured
      ? {
          indyVdr: new IndyVdrModule({
            indyVdr,
            networks: [
              {
                isProduction: false,
                indyNamespace,
                genesisTransactions,
                connectOnStartup: options?.connectOnStartup ?? true,
              },
            ],
          }),
          anoncreds: new AnonCredsModule({
            anoncreds: NativeAnoncreds,
            registries: [new IndyVdrAnonCredsRegistry()],
            tailsFileService,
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

  let indyConnected = false;
  let endorserDid: string | null = null;
  const ctx: IdentityAgentContext = {
    agent,
    indyConfigured,
    indyConnected,
    indyNamespace,
    endorserDid,
    didcommEndpoint,
    tailsDirectoryPath: tailsFileService.getDirectoryPath(),
  };

  if (indyConfigured) {
    const health = await checkIndyConnectivity(ctx);
    ctx.indyConnected = health.indyConnected;
    if (ctx.indyConnected) {
      const seed = options?.endorserSeed ?? process.env.INDY_ENDORSER_SEED;
      if (seed?.trim()) {
        try {
          ctx.endorserDid = await importEndorserDidIfConfigured(
            agent,
            indyNamespace,
            seed
          );
        } catch (err) {
          console.warn(
            `Warning: failed to import endorser DID on startup: ${(err as Error).message}`
          );
        }
      }
    }
  }

  return ctx;
}
