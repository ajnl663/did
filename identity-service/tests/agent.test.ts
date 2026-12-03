import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { Server } from "node:http";
import { createApp } from "../src/server.js";

describe("DIDWORK Credo Identity Service", () => {
  let server: Server;
  let baseUrl: string;
  let shutdownAgent: () => Promise<void>;

  beforeAll(async () => {
    const { app, ctx } = await createApp({
      walletId: "test-wallet",
      walletKey: "test-wallet-key",
      inMemory: true,
      disableIndy: true,
    });
    shutdownAgent = async () => {
      await ctx.agent.shutdown();
    };
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address();
        if (addr && typeof addr === "object") {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await shutdownAgent();
  });

  it("returns health status with accurate Indy connection flag", async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; indyConnected: boolean };
    expect(body.status).toBe("ok");
    expect(body.indyConnected).toBe(false);
  });

  it("creates and resolves a real Ed25519 did:key via Credo + Askar", async () => {
    const createRes = await fetch(`${baseUrl}/dids/create`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ method: "key" }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      did: string;
      method: string;
      didDocument: { id: string };
    };
    expect(created.did).toMatch(/^did:key:z/);
    expect(created.didDocument.id).toBe(created.did);

    const resolveRes = await fetch(
      `${baseUrl}/dids/resolve/${encodeURIComponent(created.did)}`
    );
    expect(resolveRes.status).toBe(200);
    const resolved = (await resolveRes.json()) as { didDocument: { id: string } };
    expect(resolved.didDocument.id).toBe(created.did);
  });

  it("creates a real Credo DIDComm Out-of-Band invitation URL", async () => {
    const res = await fetch(`${baseUrl}/didcomm/invitations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "Seva NGO Issuer" }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { outOfBandId: string; invitationUrl: string };
    expect(body.outOfBandId).toBeTruthy();
    expect(body.invitationUrl).toContain("oob=");
  });

  it("returns 503 for Indy schema registration when ledger is not connected", async () => {
    const res = await fetch(`${baseUrl}/anoncreds/schemas`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        issuerId: "did:indy:bcovrin:test:123",
        name: "work_history",
        version: "1.0",
        attrNames: ["employer_reference", "months_of_experience"],
      }),
    });
    expect(res.status).toBe(503);
  });
});
