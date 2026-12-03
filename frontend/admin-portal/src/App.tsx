import { FormEvent, useEffect, useState } from "react";
import {
  apiRequest,
  HealthResponse,
  Organisation,
  User,
} from "./api";

const TOKEN_KEY = "didwork_admin_token";
const ALL_CRED_TYPES = [
  "identity",
  "work_history",
  "skill",
  "welfare_eligibility",
];

interface RootAuthority {
  id: string;
  name: string;
  public_key: string | null;
  status: string;
}

interface Accreditation {
  id: string;
  parent_org_id: string;
  child_org_id: string;
  accreditation_tier: number;
  permitted_credential_types: string[];
  can_delegate: boolean;
  co_attestation_required: boolean;
  valid_until: string;
  status: string;
  revocation_reason: string | null;
}

interface TrustChainResponse {
  valid: boolean;
  organisation_id: string;
  organisation_name: string;
  tier: number | null;
  depth: number;
  effective_credential_types: string[];
  co_attestation_required: boolean;
  reason: string | null;
  chain: {
    accreditation_id: string;
    parent_name: string;
    child_name: string;
    accreditation_tier: number;
    signature_valid: boolean;
  }[];
}

export default function App() {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem(TOKEN_KEY)
  );
  const [user, setUser] = useState<User | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [root, setRoot] = useState<RootAuthority | null>(null);
  const [orgs, setOrgs] = useState<Organisation[]>([]);
  const [accreditations, setAccreditations] = useState<Accreditation[]>([]);
  const [schemas, setSchemas] = useState<{ id: string; name: string; version: string; credential_type: string }[]>([]);
  const [bundles, setBundles] = useState<{ id: string; version: number; generated_at: string; expires_at: string; signature: string }[]>([]);
  const [auditLogs, setAuditLogs] = useState<{ id: string; sequence_number: number; action: string; credential_type: string | null; result: string; record_hash: string; created_at: string }[]>([]);
  const [auditStatus, setAuditStatus] = useState<{ valid: boolean; total_records: number } | null>(null);
  const [chainResult, setChainResult] = useState<TrustChainResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");

  // Auth form
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");

  // Org creation form
  const [orgName, setOrgName] = useState("");
  const [orgType, setOrgType] = useState("welfare_board");
  const [orgTier, setOrgTier] = useState("1");
  const [orgDesc, setOrgDesc] = useState("");

  // Accreditation form
  const [childOrgId, setChildOrgId] = useState("");
  const [selectedTypes, setSelectedTypes] = useState<string[]>([
    "work_history",
    "welfare_eligibility",
  ]);
  const [canDelegate, setCanDelegate] = useState(true);

  useEffect(() => {
    apiRequest<HealthResponse>("/health")
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  async function refreshAll(activeToken: string) {
    const me = await apiRequest<User>("/api/v1/auth/me", {}, activeToken);
    setUser(me);
    const [orgList, accList, schemaList, bundleList, logList] = await Promise.all([
      apiRequest<Organisation[]>("/api/v1/organisations", {}, activeToken),
      apiRequest<Accreditation[]>("/api/v1/accreditation", {}, activeToken),
      apiRequest<{ id: string; name: string; version: string; credential_type: string }[]>(
        "/api/v1/schemas",
        {},
        activeToken
      ),
      apiRequest<{ id: string; version: number; generated_at: string; expires_at: string; signature: string }[]>(
        "/api/v1/trust-bundles/history",
        {},
        activeToken
      ),
      apiRequest<{ id: string; sequence_number: number; action: string; credential_type: string | null; result: string; record_hash: string; created_at: string }[]>(
        "/api/v1/audit",
        {},
        activeToken
      ),
    ]);
    setOrgs(orgList);
    setAccreditations(accList);
    setSchemas(schemaList);
    setBundles(bundleList);
    setAuditLogs(logList);
    try {
      const rootData = await apiRequest<RootAuthority>(
        "/api/v1/accreditation/root",
        {},
        activeToken
      );
      setRoot(rootData);
    } catch {
      setRoot(null);
    }
  }

  useEffect(() => {
    if (!token) {
      setUser(null);
      setOrgs([]);
      setAccreditations([]);
      setRoot(null);
      return;
    }
    refreshAll(token).catch((err: Error) => {
      setError(err.message);
      localStorage.removeItem(TOKEN_KEY);
      setToken(null);
    });
  }, [token]);

  async function handleAuth(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      if (authMode === "register") {
        await apiRequest<User>("/api/v1/auth/register", {
          method: "POST",
          body: JSON.stringify({
            email,
            full_name: fullName,
            password,
            role: "governance_admin",
          }),
        });
      }
      const res = await apiRequest<{ access_token: string; user: User }>(
        "/api/v1/auth/login",
        {
          method: "POST",
          body: JSON.stringify({ email, password }),
        }
      );
      localStorage.setItem(TOKEN_KEY, res.access_token);
      setToken(res.access_token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleInitRoot() {
    if (!token) return;
    setError(null);
    try {
      await apiRequest<RootAuthority>(
        "/api/v1/accreditation/root/initialize",
        { method: "POST", body: JSON.stringify({}) },
        token
      );
      await refreshAll(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleCreateOrg(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setError(null);
    try {
      await apiRequest<Organisation>(
        "/api/v1/organisations",
        {
          method: "POST",
          body: JSON.stringify({
            name: orgName,
            org_type: orgType,
            tier: Number(orgTier),
            description: orgDesc || null,
          }),
        },
        token
      );
      setOrgName("");
      setOrgDesc("");
      await refreshAll(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleStatusChange(orgId: string, status: string) {
    if (!token) return;
    setError(null);
    try {
      await apiRequest<Organisation>(
        `/api/v1/organisations/${orgId}/status`,
        { method: "PATCH", body: JSON.stringify({ status }) },
        token
      );
      await refreshAll(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleAccreditTier1(e: FormEvent) {
    e.preventDefault();
    if (!token || !childOrgId) return;
    setError(null);
    try {
      await apiRequest<Accreditation>(
        "/api/v1/accreditation",
        {
          method: "POST",
          body: JSON.stringify({
            child_org_id: childOrgId,
            permitted_credential_types: selectedTypes,
            can_delegate: canDelegate,
            co_attestation_required: false,
            valid_days: 365,
          }),
        },
        token
      );
      await refreshAll(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleRevokeAccreditation(accId: string) {
    if (!token) return;
    setError(null);
    try {
      await apiRequest<Accreditation>(
        `/api/v1/accreditation/${accId}/revoke`,
        {
          method: "POST",
          body: JSON.stringify({ reason: "Revoked by governance administrator" }),
        },
        token
      );
      await refreshAll(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function inspectChain(orgId: string) {
    if (!token) return;
    setError(null);
    try {
      const chain = await apiRequest<TrustChainResponse>(
        `/api/v1/accreditation/chain/${orgId}`,
        {},
        token
      );
      setChainResult(chain);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleBootstrapSchemas() {
    if (!token) return;
    setError(null);
    try {
      await apiRequest("/api/v1/schemas/bootstrap-defaults", { method: "POST" }, token);
      await refreshAll(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handlePublishBundle() {
    if (!token) return;
    setError(null);
    try {
      await apiRequest("/api/v1/trust-bundles/publish", { method: "POST" }, token);
      await refreshAll(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleVerifyAudit() {
    if (!token) return;
    setError(null);
    try {
      const res = await apiRequest<{ valid: boolean; total_records: number }>(
        "/api/v1/audit/verify",
        {},
        token
      );
      setAuditStatus(res);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function toggleType(t: string) {
    setSelectedTypes((prev) =>
      prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]
    );
  }

  function logout() {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUser(null);
  }

  const tier1Approved = orgs.filter(
    (o) => o.tier === 1 && o.status === "approved"
  );
  const orgNameById = Object.fromEntries(orgs.map((o) => [o.id, o.name]));

  return (
    <div className="container">
      <header className="header">
        <div>
          <h2 style={{ margin: 0 }}>DIDWORK — Governance Admin Portal</h2>
          <small style={{ color: "#94a3b8" }}>
            Root of Trust, Tiered Accreditation & Trust-Chain Governance
          </small>
        </div>
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <span
            className={`badge ${health?.status === "ok" ? "badge-ok" : "badge-err"}`}
          >
            Backend: {health?.status === "ok" ? "Connected" : "Offline"}
          </span>
          {user && (
            <button className="secondary" onClick={logout}>
              Logout ({user.email})
            </button>
          )}
        </div>
      </header>

      {error && <div className="error-box">{error}</div>}

      {!user ? (
        <div className="card" style={{ maxWidth: 440, margin: "0 auto" }}>
          <h3 style={{ marginTop: 0 }}>
            {authMode === "login" ? "Admin Sign In" : "Bootstrap Root Admin"}
          </h3>
          <form onSubmit={handleAuth}>
            {authMode === "register" && (
              <div className="field">
                <label>Full Name</label>
                <input
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </div>
            )}
            <div className="field">
              <label>Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
              />
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <button type="submit">
                {authMode === "login" ? "Sign In" : "Register Admin"}
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  setAuthMode(authMode === "login" ? "register" : "login")
                }
              >
                {authMode === "login" ? "Bootstrap First Admin" : "Back to Sign In"}
              </button>
            </div>
          </form>
        </div>
      ) : (
        <>
          <div className="card">
            <h3 style={{ marginTop: 0 }}>Root of Trust (Tier 0)</h3>
            {root ? (
              <div style={{ fontSize: 14 }}>
                <p style={{ margin: "4px 0" }}>
                  <strong>{root.name}</strong>{" "}
                  <span className="badge badge-ok">{root.status}</span>
                </p>
                <p style={{ margin: "4px 0", fontFamily: "monospace", fontSize: 12 }}>
                  Pinned Ed25519 Public Key: {root.public_key}
                </p>
              </div>
            ) : (
              <div>
                <p style={{ color: "#475569", fontSize: 14 }}>
                  Root authority is not initialized yet.
                </p>
                <button onClick={handleInitRoot}>Initialize Root Authority</button>
              </div>
            )}
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Onboard Tiered Organisation</h3>
            <form onSubmit={handleCreateOrg} className="grid">
              <div className="field">
                <label>Organisation Name</label>
                <input
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  placeholder="e.g. Maharashtra Welfare Board"
                  required
                />
              </div>
              <div className="field">
                <label>Organisation Type</label>
                <select value={orgType} onChange={(e) => setOrgType(e.target.value)}>
                  <option value="welfare_board">Welfare Board</option>
                  <option value="government_authority">Government Authority</option>
                  <option value="ngo">NGO</option>
                  <option value="training_centre">Training Centre</option>
                  <option value="employer">Employer</option>
                  <option value="contractor">Contractor</option>
                  <option value="verifier_org">Verifier Organisation</option>
                </select>
              </div>
              <div className="field">
                <label>Trust Tier</label>
                <select value={orgTier} onChange={(e) => setOrgTier(e.target.value)}>
                  <option value="1">Tier 1 (Authority)</option>
                  <option value="2">Tier 2 (NGO / Training)</option>
                  <option value="3">Tier 3 (Employer / Contractor)</option>
                </select>
              </div>
              <div className="field">
                <label>Description</label>
                <input
                  value={orgDesc}
                  onChange={(e) => setOrgDesc(e.target.value)}
                  placeholder="Optional scope notes"
                />
              </div>
              <div style={{ alignSelf: "end", marginBottom: 12 }}>
                <button type="submit">Create & Approve Organisation</button>
              </div>
            </form>
          </div>

          {root && (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Accredit Tier 1 Authority</h3>
              <form onSubmit={handleAccreditTier1} className="grid">
                <div className="field">
                  <label>Tier 1 Organisation</label>
                  <select
                    value={childOrgId}
                    onChange={(e) => setChildOrgId(e.target.value)}
                    required
                  >
                    <option value="">Select approved Tier 1 org...</option>
                    {tier1Approved.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Permitted Credential Types</label>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {ALL_CRED_TYPES.map((t) => (
                      <label key={t} style={{ fontSize: 12, fontWeight: 400 }}>
                        <input
                          type="checkbox"
                          checked={selectedTypes.includes(t)}
                          onChange={() => toggleType(t)}
                        />{" "}
                        {t}
                      </label>
                    ))}
                  </div>
                </div>
                <div className="field">
                  <label>Delegation</label>
                  <label style={{ fontSize: 13, fontWeight: 400 }}>
                    <input
                      type="checkbox"
                      checked={canDelegate}
                      onChange={(e) => setCanDelegate(e.target.checked)}
                    />{" "}
                    Allow delegation to Tier 2
                  </label>
                </div>
                <div style={{ alignSelf: "end", marginBottom: 12 }}>
                  <button type="submit">Sign & Issue Accreditation</button>
                </div>
              </form>
            </div>
          )}

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Organisations ({orgs.length})</h3>
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Type</th>
                  <th>Tier</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {orgs
                  .filter((o) => o.tier !== 0)
                  .map((org) => (
                    <tr key={org.id}>
                      <td>{org.name}</td>
                      <td>{org.org_type}</td>
                      <td>{org.tier !== null ? `Tier ${org.tier}` : "-"}</td>
                      <td>
                        <span
                          className={`badge ${
                            org.status === "approved"
                              ? "badge-ok"
                              : org.status === "pending"
                              ? "badge-warn"
                              : "badge-err"
                          }`}
                        >
                          {org.status}
                        </span>
                      </td>
                      <td style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <button
                          className="success"
                          onClick={() => handleStatusChange(org.id, "approved")}
                        >
                          Approve
                        </button>
                        <button
                          className="secondary"
                          onClick={() => handleStatusChange(org.id, "suspended")}
                        >
                          Suspend
                        </button>
                        <button
                          className="danger"
                          onClick={() => handleStatusChange(org.id, "revoked")}
                        >
                          Revoke
                        </button>
                        <button
                          className="secondary"
                          onClick={() => inspectChain(org.id)}
                        >
                          Verify Chain
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>

          {chainResult && (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>
                Trust Chain: {chainResult.organisation_name}{" "}
                <span
                  className={`badge ${
                    chainResult.valid ? "badge-ok" : "badge-err"
                  }`}
                >
                  {chainResult.valid ? "VALID" : "INVALID"}
                </span>
              </h3>
              {chainResult.reason && (
                <p style={{ color: "#991b1b", fontSize: 14 }}>
                  Reason: {chainResult.reason}
                </p>
              )}
              <p style={{ fontSize: 13, color: "#475569" }}>
                Depth: {chainResult.depth} | Effective Types:{" "}
                {chainResult.effective_credential_types.join(", ") || "None"}
              </p>
              <ul>
                {chainResult.chain.map((link) => (
                  <li key={link.accreditation_id} style={{ fontSize: 13 }}>
                    {link.child_name} (Tier {link.accreditation_tier}) ← signed by{" "}
                    {link.parent_name} [sig:{" "}
                    {link.signature_valid ? "verified" : "INVALID"}]
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="card">
            <h3 style={{ marginTop: 0 }}>
              Accreditations ({accreditations.length})
            </h3>
            <table>
              <thead>
                <tr>
                  <th>Parent</th>
                  <th>Child</th>
                  <th>Tier</th>
                  <th>Permitted Types</th>
                  <th>Delegate</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {accreditations.map((a) => (
                  <tr key={a.id}>
                    <td>{orgNameById[a.parent_org_id] ?? a.parent_org_id}</td>
                    <td>{orgNameById[a.child_org_id] ?? a.child_org_id}</td>
                    <td>Tier {a.accreditation_tier}</td>
                    <td>{a.permitted_credential_types.join(", ")}</td>
                    <td>{a.can_delegate ? "Yes" : "No"}</td>
                    <td>
                      <span
                        className={`badge ${
                          a.status === "active" ? "badge-ok" : "badge-err"
                        }`}
                      >
                        {a.status}
                      </span>
                    </td>
                    <td>
                      {a.status === "active" && (
                        <button
                          className="danger"
                          onClick={() => handleRevokeAccreditation(a.id)}
                        >
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>Signed Trust Bundles ({bundles.length})</h3>
              <button onClick={handlePublishBundle}>Publish New Trust Bundle</button>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Version</th>
                  <th>Generated At</th>
                  <th>Expires At</th>
                  <th>Root Signature</th>
                </tr>
              </thead>
              <tbody>
                {bundles.map((b) => (
                  <tr key={b.id}>
                    <td><strong>v{b.version}</strong></td>
                    <td>{new Date(b.generated_at).toLocaleString()}</td>
                    <td>{new Date(b.expires_at).toLocaleString()}</td>
                    <td style={{ fontFamily: "monospace", fontSize: 12 }}>{b.signature.slice(0, 24)}...</td>
                  </tr>
                ))}
                {bundles.length === 0 && (
                  <tr>
                    <td colSpan={4} style={{ color: "#64748b" }}>No trust bundles published yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Credential Schemas ({schemas.length}) & Audit Integrity</h3>
            <div style={{ display: "flex", gap: 10, marginBottom: 12, flexWrap: "wrap", alignItems: "center" }}>
              <button onClick={handleBootstrapSchemas}>Bootstrap 4 Default Schemas</button>
              <button className="secondary" onClick={handleVerifyAudit}>
                Verify Hash-Chained Audit Log
              </button>
              {auditStatus && (
                <span className={`badge ${auditStatus.valid ? "badge-ok" : "badge-err"}`}>
                  Audit Chain: {auditStatus.valid ? "VALID" : "TAMPERED"} ({auditStatus.total_records} records)
                </span>
              )}
            </div>
            {schemas.length > 0 && (
              <ul style={{ margin: "0 0 14px", paddingLeft: 18, fontSize: 13 }}>
                {schemas.map((s) => (
                  <li key={s.id}>
                    <strong>{s.name}</strong> v{s.version} ({s.credential_type})
                  </li>
                ))}
              </ul>
            )}
            <h4 style={{ margin: "12px 0 8px" }}>Recent Audit Events ({auditLogs.length})</h4>
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Action</th>
                  <th>Type</th>
                  <th>Result</th>
                  <th>Hash</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.slice(0, 15).map((log) => (
                  <tr key={log.id}>
                    <td>{log.sequence_number}</td>
                    <td>{log.action}</td>
                    <td>{log.credential_type ?? "—"}</td>
                    <td>{log.result}</td>
                    <td style={{ fontFamily: "monospace", fontSize: 11 }}>{log.record_hash.slice(0, 16)}...</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
