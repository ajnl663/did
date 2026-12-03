import { FormEvent, useEffect, useState } from "react";
import { apiRequest, DirectoryItem, HealthResponse, User } from "./api";

const TOKEN_KEY = "didwork_verifier_token";

interface Policy {
  id: string;
  name: string;
  credential_type: string;
  min_issuer_tier: number;
  co_attestation_required: boolean;
  max_bundle_age_hours: number;
  stale_behavior: string;
  required_attributes: string[];
  required_predicates: { attribute: string; operator: string; value: number }[];
}

interface ProofRequestRes {
  id: string;
  nonce: string;
  credential_type: string;
  qr_payload: Record<string, unknown>;
}

interface VerificationResult {
  outcome: string;
  reason: string | null;
  credential_type: string;
  disclosed_attributes: Record<string, unknown>;
  predicate_results: { attribute: string; operator: string; threshold: number; satisfied: boolean }[];
  issuer_names: string[];
}

interface HistoryItem {
  id: string;
  credential_type: string;
  outcome: string;
  reason: string | null;
  mode: string;
  verified_at: string;
}

export default function App() {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem(TOKEN_KEY)
  );
  const [user, setUser] = useState<User | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [directory, setDirectory] = useState<DirectoryItem[]>([]);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [selectedPolicyId, setSelectedPolicyId] = useState("");
  const [activeRequest, setActiveRequest] = useState<ProofRequestRes | null>(null);
  const [presentationJson, setPresentationJson] = useState("[]");
  const [verifyResult, setVerifyResult] = useState<VerificationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");

  useEffect(() => {
    apiRequest<HealthResponse>("/health")
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  async function refreshAll(activeToken: string) {
    const me = await apiRequest<User>("/api/v1/auth/me", {}, activeToken);
    setUser(me);
    const [dir, pols, hist] = await Promise.all([
      apiRequest<DirectoryItem[]>("/api/v1/organisations/directory", {}, activeToken),
      apiRequest<Policy[]>("/api/v1/policies", {}, activeToken),
      apiRequest<HistoryItem[]>("/api/v1/verification/history", {}, activeToken),
    ]);
    setDirectory(dir);
    setPolicies(pols);
    setHistory(hist);
  }

  useEffect(() => {
    if (!token) {
      setUser(null);
      setDirectory([]);
      setPolicies([]);
      setHistory([]);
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
            role: "verifier",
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

  async function handleBootstrapPolicies() {
    if (!token) return;
    setError(null);
    try {
      await apiRequest("/api/v1/policies/bootstrap-defaults", { method: "POST" }, token);
      await refreshAll(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleCreateRequest(e: FormEvent) {
    e.preventDefault();
    if (!token || !selectedPolicyId) return;
    setError(null);
    setVerifyResult(null);
    try {
      const req = await apiRequest<ProofRequestRes>(
        "/api/v1/verification/requests",
        {
          method: "POST",
          body: JSON.stringify({ policy_id: selectedPolicyId }),
        },
        token
      );
      setActiveRequest(req);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleVerify(e: FormEvent) {
    e.preventDefault();
    if (!token || !activeRequest) return;
    setError(null);
    try {
      const credentials = JSON.parse(presentationJson);
      const res = await apiRequest<VerificationResult>(
        "/api/v1/verification/verify",
        {
          method: "POST",
          body: JSON.stringify({
            proof_request_id: activeRequest.id,
            nonce: activeRequest.nonce,
            credentials,
          }),
        },
        token
      );
      setVerifyResult(res);
      await refreshAll(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function logout() {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
  }

  return (
    <div className="container">
      <header className="header">
        <div>
          <h2 style={{ margin: 0 }}>DIDWORK — Verifier Portal</h2>
          <small style={{ color: "#c7d2fe" }}>
            Configurable Policies, Online & Offline Credential Verification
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
            {authMode === "login" ? "Verifier Sign In" : "Register Verifier Account"}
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
                {authMode === "login" ? "Sign In" : "Register Verifier"}
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  setAuthMode(authMode === "login" ? "register" : "login")
                }
              >
                {authMode === "login" ? "Register" : "Back to Sign In"}
              </button>
            </div>
          </form>
        </div>
      ) : (
        <>
          <div className="card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ margin: 0 }}>Verification Policies ({policies.length})</h3>
              <button className="secondary" onClick={handleBootstrapPolicies}>
                Load Default Policies
              </button>
            </div>
            <form onSubmit={handleCreateRequest} style={{ marginTop: 14, display: "flex", gap: 10 }}>
              <select
                value={selectedPolicyId}
                onChange={(e) => setSelectedPolicyId(e.target.value)}
                required
                style={{ flex: 1, padding: "9px 12px", borderRadius: 8, border: "1px solid #cbd5e1" }}
              >
                <option value="">Select a verification policy...</option>
                {policies.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.credential_type}, min Tier {p.min_issuer_tier})
                  </option>
                ))}
              </select>
              <button type="submit">Generate Proof Request</button>
            </form>
          </div>

          {activeRequest && (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Active Proof Request (Nonce: {activeRequest.nonce.slice(0, 12)}...)</h3>
              <pre
                style={{
                  background: "#0f172a",
                  color: "#e2e8f0",
                  padding: 12,
                  borderRadius: 8,
                  fontSize: 12,
                  overflowX: "auto",
                }}
              >
                {JSON.stringify(activeRequest.qr_payload, null, 2)}
              </pre>
              <form onSubmit={handleVerify}>
                <div className="field">
                  <label>Presented Credentials JSON (array of {"{ payload, signature, disclosed_attributes }"})</label>
                  <textarea
                    rows={5}
                    value={presentationJson}
                    onChange={(e) => setPresentationJson(e.target.value)}
                    style={{ fontFamily: "monospace", fontSize: 12, padding: 10, borderRadius: 8, border: "1px solid #cbd5e1" }}
                  />
                </div>
                <button type="submit">Verify Presentation Online</button>
              </form>
              {verifyResult && (
                <div style={{ marginTop: 14 }}>
                  <span
                    className={`badge ${
                      verifyResult.outcome === "VALID" ? "badge-ok" : "badge-err"
                    }`}
                  >
                    {verifyResult.outcome}
                  </span>{" "}
                  {verifyResult.reason && <span>— {verifyResult.reason}</span>}
                </div>
              )}
            </div>
          )}

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Verification History ({history.length})</h3>
            <table>
              <thead>
                <tr>
                  <th>Credential Type</th>
                  <th>Mode</th>
                  <th>Outcome</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id}>
                    <td>{h.credential_type}</td>
                    <td>{h.mode}</td>
                    <td>
                      <span className={`badge ${h.outcome === "VALID" ? "badge-ok" : "badge-err"}`}>
                        {h.outcome}
                      </span>
                    </td>
                    <td>{h.reason ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>
              Approved Trusted Organisations ({directory.length})
            </h3>
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Type</th>
                  <th>Tier</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {directory.map((org) => (
                  <tr key={org.id}>
                    <td>{org.name}</td>
                    <td>{org.org_type}</td>
                    <td>{org.tier !== null ? `Tier ${org.tier}` : "-"}</td>
                    <td>
                      <span className="badge badge-ok">{org.status}</span>
                    </td>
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
