import {
  Agent,
  ConsoleLogger,
  DidsModule,
  KeyDidRegistrar,
  KeyDidResolver,
  LogLevel,
  type AgentDependencies,
} from "@credo-ts/core";
import { AskarModule } from "@credo-ts/askar";
import {
  AnonCredsDidCommCredentialFormatService,
  AnonCredsDidCommProofFormatService,
  AnonCredsModule,
  type AnonCredsApi,
  type AnonCredsCredentialInfo,
  type NativeAnoncredsLike,
} from "@credo-ts/anoncreds";
import {
  DidCommCredentialV2Protocol,
  DidCommHttpOutboundTransport,
  DidCommModule,
  DidCommProofV2Protocol,
  type DidCommApi,
  type DidCommConnectionRecord,
  type DidCommCredentialExchangeRecord,
  type DidCommProofExchangeRecord,
} from "@credo-ts/didcomm";
import {
  IndyVdrAnonCredsRegistry,
  IndyVdrIndyDidResolver,
  IndyVdrModule,
} from "@credo-ts/indy-vdr";
import type { Askar } from "@openwallet-foundation/askar-shared";
import type { IndyVdr } from "@hyperledger/indy-vdr-shared";

export interface HolderNativeBindings {
  agentDependencies: AgentDependencies;
  askar: { instance: Askar };
  anoncreds: NativeAnoncredsLike;
  indyVdr: IndyVdr;
}

export interface HolderAgentInitOptions {
  walletId: string;
  walletKey: string;
  indyNamespace: string;
  genesisTransactions: string;
  bindings: HolderNativeBindings;
}

export interface HolderProofConsentDetails {
  proofExchangeId: string;
  requestedAttributes: string[];
  requestedPredicates: string[];
  selectedCredentialIds: string[];
  proofFormats: unknown;
}

/**
 * Initialize a Credo 0.7.5 holder agent for the Bifold-based Android wallet.
 * Requires native React Native JSI bindings (Askar, AnonCreds, IndyVDR);
 * cannot run inside Expo Go.
 */
export async function createHolderAgent(options: HolderAgentInitOptions): Promise<Agent> {
  const { walletId, walletKey, indyNamespace, genesisTransactions, bindings } = options;

  const agent = new Agent({
    config: {
      logger: new ConsoleLogger(LogLevel.Warn),
    },
    dependencies: bindings.agentDependencies,
    modules: {
      askar: new AskarModule({
        askar: bindings.askar,
        store: {
          id: walletId,
          key: walletKey,
        },
      }),
      dids: new DidsModule({
        registrars: [new KeyDidRegistrar()],
        resolvers: [new KeyDidResolver(), new IndyVdrIndyDidResolver()],
      }),
      didcomm: new DidCommModule({
        connections: {
          autoAcceptConnections: true,
        },
        transports: {
          outbound: [new DidCommHttpOutboundTransport()],
        },
        credentials: {
          credentialProtocols: [
            new DidCommCredentialV2Protocol({
              credentialFormats: [new AnonCredsDidCommCredentialFormatService()],
            }),
          ],
        },
        proofs: {
          proofProtocols: [
            new DidCommProofV2Protocol({
              proofFormats: [new AnonCredsDidCommProofFormatService()],
            }),
          ],
        },
      }),
      indyVdr: new IndyVdrModule({
        indyVdr: bindings.indyVdr,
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
        anoncreds: bindings.anoncreds,
        registries: [new IndyVdrAnonCredsRegistry()],
      }),
    },
  });

  await agent.initialize();

  // Ensure default link secret exists for AnonCreds holder credential requests
  const anoncreds = (agent.modules as { anoncreds: AnonCredsApi }).anoncreds;
  const linkSecrets = await anoncreds.getLinkSecretIds();
  if (linkSecrets.length === 0) {
    await anoncreds.createLinkSecret({ setAsDefault: true });
  }

  return agent;
}

export async function createHolderDid(agent: Agent): Promise<string> {
  const created = await agent.dids.getCreatedDids({ method: "key" });
  if (created.length > 0) {
    return created[0].did;
  }
  const result = await agent.dids.create({
    method: "key",
    options: {
      createKey: { type: { kty: "OKP", crv: "Ed25519" } },
    },
  });
  if (result.didState.state !== "finished") {
    throw new Error(
      result.didState.state === "failed"
        ? result.didState.reason
        : `Holder DID creation failed: ${result.didState.state}`
    );
  }
  return result.didState.did;
}

function getDidComm(agent: Agent): DidCommApi<any> {
  return (agent.modules as unknown as { didcomm: DidCommApi<any> }).didcomm;
}

export async function receiveInvitationUrl(
  agent: Agent,
  invitationUrl: string,
  holderLabel = "DIDWORK Worker Wallet"
): Promise<{ outOfBandId: string; connectionRecord?: DidCommConnectionRecord }> {
  const didcomm = getDidComm(agent);
  const res = await didcomm.oob.receiveInvitationFromUrl(invitationUrl, {
    label: holderLabel,
  });
  return {
    outOfBandId: res.outOfBandRecord.id,
    connectionRecord: res.connectionRecord,
  };
}

export async function acceptCredentialOffer(
  agent: Agent,
  credentialExchangeRecordId: string
): Promise<DidCommCredentialExchangeRecord> {
  const didcomm = getDidComm(agent);
  return didcomm.credentials.acceptOffer({
    credentialExchangeRecordId,
  });
}

export async function declineCredentialOffer(
  agent: Agent,
  credentialExchangeRecordId: string
): Promise<DidCommCredentialExchangeRecord> {
  const didcomm = getDidComm(agent);
  return didcomm.credentials.declineOffer({
    credentialExchangeRecordId,
  });
}

export async function listStoredAnonCreds(
  agent: Agent
): Promise<AnonCredsCredentialInfo[]> {
  const anoncreds = (agent.modules as { anoncreds: AnonCredsApi }).anoncreds;
  return anoncreds.getCredentials({});
}

export async function prepareProofConsent(
  agent: Agent,
  proofExchangeRecordId: string
): Promise<HolderProofConsentDetails> {
  const didcomm = getDidComm(agent);
  const selected = await didcomm.proofs.selectCredentialsForRequest({
    proofExchangeRecordId,
  });
  const formatData = await didcomm.proofs.getFormatData(proofExchangeRecordId);
  const req = (formatData?.request?.anoncreds ?? {}) as Record<string, any>;
  const requestedAttributes = Object.values(req.requested_attributes ?? {}).map(
    (a: any) => String(a.name || a.names?.join(", ") || "")
  );
  const requestedPredicates = Object.values(req.requested_predicates ?? {}).map(
    (p: any) => `${p.name} ${p.p_type} ${p.p_value}`
  );
  const selectedCreds = (selected?.proofFormats?.anoncreds ?? {}) as Record<string, any>;
  const ids = new Set<string>();
  for (const attr of Object.values(selectedCreds.attributes ?? {}) as any[]) {
    if (attr?.credentialId) ids.add(String(attr.credentialId));
  }
  for (const pred of Object.values(selectedCreds.predicates ?? {}) as any[]) {
    if (pred?.credentialId) ids.add(String(pred.credentialId));
  }

  return {
    proofExchangeId: proofExchangeRecordId,
    requestedAttributes,
    requestedPredicates,
    selectedCredentialIds: Array.from(ids),
    proofFormats: selected.proofFormats,
  };
}

export async function approveProofRequest(
  agent: Agent,
  proofExchangeRecordId: string,
  proofFormats?: unknown
): Promise<DidCommProofExchangeRecord> {
  const didcomm = getDidComm(agent);
  const formats =
    proofFormats ??
    (
      await didcomm.proofs.selectCredentialsForRequest({
        proofExchangeRecordId,
      })
    ).proofFormats;
  return didcomm.proofs.acceptRequest({
    proofExchangeRecordId,
    proofFormats: formats,
  });
}

export async function declineProofRequest(
  agent: Agent,
  proofExchangeRecordId: string
): Promise<DidCommProofExchangeRecord> {
  const didcomm = getDidComm(agent);
  return didcomm.proofs.declineRequest({
    proofExchangeRecordId,
  });
}
