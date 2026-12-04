import fs from "node:fs";
import path from "node:path";
import { BasicTailsFileService, type AnonCredsRevocationRegistryDefinition } from "@credo-ts/anoncreds";
import type { AgentContext } from "@credo-ts/core";

/**
 * TailsFileService that stores tails files locally on disk and serves them
 * via the identity-service HTTP `/tails/:tailsHash` endpoint.
 */
export class LocalTailsFileService extends BasicTailsFileService {
  private readonly tailsBaseUrl: string;
  private readonly directoryPath: string;

  constructor(options?: { tailsDirectoryPath?: string; tailsBaseUrl?: string }) {
    const dir = options?.tailsDirectoryPath
      ? path.resolve(options.tailsDirectoryPath)
      : path.resolve(process.env.TAILS_DIR || "./tails");
    fs.mkdirSync(dir, { recursive: true });
    super({ tailsDirectoryPath: dir });
    this.directoryPath = dir;
    const port = process.env.PORT || 3100;
    this.tailsBaseUrl =
      options?.tailsBaseUrl || process.env.TAILS_BASE_URL || `http://localhost:${port}/tails`;
  }

  getDirectoryPath(): string {
    return this.directoryPath;
  }

  override async getTailsBasePath(_agentContext: AgentContext): Promise<string> {
    return this.directoryPath;
  }

  override async uploadTailsFile(
    agentContext: AgentContext,
    options: {
      revocationRegistryDefinition: AnonCredsRevocationRegistryDefinition;
      revocationRegistryDefinitionId?: string;
    }
  ): Promise<{ tailsFileUrl: string }> {
    const tailsHash = options.revocationRegistryDefinition.value.tailsHash;
    const expectedPath = await this.getTailsFilePath(agentContext, tailsHash);
    if (!fs.existsSync(expectedPath)) {
      throw new Error(`Expected tails file not found at ${expectedPath}`);
    }
    return {
      tailsFileUrl: `${this.tailsBaseUrl}/${encodeURIComponent(tailsHash)}`,
    };
  }
}
