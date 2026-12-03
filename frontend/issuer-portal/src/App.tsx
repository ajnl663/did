import { FormEvent, useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { apiRequest, HealthResponse, Organisation, User } from "./api";

const TOKEN_KEY = "didwork_issuer_token";

interface DirectoryItem {
  id: string;
  name: string;
  org_type: string;
  tier: number | null;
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
  status: string;
}

interface TrustChainResponse {
  valid: boolean;
  depth: number;
  effective_credential_types: string[];
  co_attestation_required: boolean;
  reason: string | null;
}

export default function App() {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem(TOKEN_KEY)
  );
  const [user, setUser] = useState<User | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [myOrg, setMyOrg] = useState<Organisation | null>(null);
  const [staff, setStaff] = useState<User[]>([]);
  const [directory, setDirectory] = useState<DirectoryItem[]>([]);
  const [accreditations, setAccreditations] = useState<Accreditation[]>([]);
  const [chain, setChain] = useState<TrustChainResponse | null>(null);
  const [schemas, setSchemas] = useState<
    { id: string; name: string; version: string; credential_type: string; attributes: string[] }[]
  >([]);
  const [credDefs, setCredDefs] = useState<
    { id: string; schema_id: string; tag: string; status: string }[]
  >([]);
  const [issuances, setIssuances] = useState<
    { id: string; credential_type: string; worker_reference: string; status: string; created_at: string }[]
  >([]);
  const [lastOfferJson, setLastOfferJson] = useState<string | null>(null);
  const [lastSignedCredJson, setLastSignedCredJson] = useState<string | null>(null);
  const [coAttestOfferId, setCoAttestOfferId] = useState("");
  const [selectedSchemaId, setSelectedSchemaId] = useState("");
  const [cdTag, setCdTag] = useState("default");
  const [selectedCredDefId, setSelectedCredDefId] = useState("");
  const [workerRef, setWorkerRef] = useState("");
  const [claimsJson, setClaimsJson] = useState("{}");
  const [error, setError] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");

  // Auth form
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState("tier2_issuer");

  // Org form
  const [orgName, setOrgName] = useState("");
  const [orgType, setOrgType] = useState("ngo");
  const [orgTier, setOrgTier] = useState("2");

  // Staff form
  const [staffEmail, setStaffEmail] = useState("");
  const [staffName, setStaffName] = useState("");
  const [staffPassword, setStaffPassword] = useState("");
  const [staffRole, setStaffRole] = useState("tier2_issuer");

  // Delegation form
  const [childOrgId, setChildOrgId] = useState("");
  const [delegateTypes, setDelegateTypes] = useState<string[]>(["work_history"]);
  const [canDelegateChild, setCanDelegateChild] = useState(false);
  const [coAttest, setCoAttest] = useState(true);

  useEffect(() => {
    apiRequest<HealthResponse>("/health")
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  async function refreshDashboard(activeToken: string) {
    const me = await apiRequest<User>("/api/v1/auth/me", {}, activeToken);
    setUser(me);
    const [orgs, dir, accs, schemaList, cdList, historyList] = await Promise.all([
      apiRequest<Organisation[]>("/api/v1/organisations", {}, activeToken),
      apiRequest<DirectoryItem[]>(
        "/api/v1/organisations/directory",
        {},
        activeToken
      ),
      apiRequest<Accreditation[]>("/api/v1/accreditation", {}, activeToken),
      apiRequest<
        { id: string; name: string; version: string; credential_type: string; attributes: string[] }[]
      >("/api/v1/schemas", {}, activeToken),
      apiRequest<{ id: string; schema_id: string; tag: string; status: string }[]>(
        "/api/v1/credential-definitions",
        {},
        activeToken
      ),
      apiRequest<
        { id: string; credential_type: string; worker_reference: string; status: string; created_at: string }[]
      >("/api/v1/credentials", {}, activeToken),
    ]);
    const org = orgs[0] ?? null;
    setMyOrg(org);
    setDirectory(dir);
    setAccreditations(accs);
    setSchemas(schemaList);
    setCredDefs(cdList);
    setIssuances(historyList);

    if (org) {
      const [members, chainRes] = await Promise.all([
        apiRequest<User[]>(
          `/api/v1/organisations/${org.id}/staff`,
          {},
          activeToken
        ),
        apiRequest<TrustChainResponse>(
          `/api/v1/accreditation/chain/${org.id}`,
          {},
          activeToken
        ),
      ]);
      setStaff(members);
      setChain(chainRes);
      if (chainRes.effective_credential_types.length > 0) {
        setDelegateTypes(chainRes.effective_credential_types);
      }
    } else {
      setStaff([]);
      setChain(null);
    }
  }

  useEffect(() => {
    if (!token) {
      setUser(null);
      setMyOrg(null);
      setStaff([]);
      return;
    }
    refreshDashboard(token).catch((err: Error) => {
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
            role,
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
          }),
        },
        token
      );
      setOrgName("");
      await refreshDashboard(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleAddStaff(e: FormEvent) {
    e.preventDefault();
    if (!token || !myOrg) return;
    setError(null);
    try {
      await apiRequest<User>(
        `/api/v1/organisations/${myOrg.id}/staff`,
        {
          method: "POST",
          body: JSON.stringify({
            email: staffEmail,
            full_name: staffName,
            password: staffPassword,
            role: staffRole,
          }),
        },
        token
      );
      setStaffEmail("");
      setStaffName("");
      setStaffPassword("");
      await refreshDashboard(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleDelegate(e: FormEvent) {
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
            permitted_credential_types: delegateTypes,
            can_delegate: canDelegateChild,
            co_attestation_required: coAttest,
            valid_days: 365,
          }),
        },
        token
      );
      setChildOrgId("");
      await refreshDashboard(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleRevoke(accId: string) {
    if (!token) return;
    setError(null);
    try {
      await apiRequest<Accreditation>(
        `/api/v1/accreditation/${accId}/revoke`,
        {
          method: "POST",
          body: JSON.stringify({ reason: "Revoked by parent issuer" }),
        },
        token
      );
      await refreshDashboard(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleCreateCredDef(e: FormEvent) {
    e.preventDefault();
    if (!token || !selectedSchemaId) return;
    setError(null);
    try {
      await apiRequest(
        "/api/v1/credential-definitions",
        {
          method: "POST",
          body: JSON.stringify({
            schema_id: selectedSchemaId,
            tag: cdTag,
            support_revocation: true,
          }),
        },
        token
      );
      await refreshDashboard(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleIssueOffer(e: FormEvent) {
    e.preventDefault();
    if (!token || !selectedCredDefId) return;
    setError(null);
    try {
      const parsedClaims = JSON.parse(claimsJson);
      const res = await apiRequest<{
        qr_invitation: unknown;
        signed_credential_preview: unknown;
      }>(
        "/api/v1/credentials/offers",
        {
          method: "POST",
          body: JSON.stringify({
            cred_def_id: selectedCredDefId,
            worker_reference: workerRef,
            claims: parsedClaims,
          }),
        },
        token
      );
      setLastOfferJson(JSON.stringify(res.qr_invitation));
      setLastSignedCredJson(JSON.stringify(res.signed_credential_preview, null, 2));
      setWorkerRef("");
      await refreshDashboard(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleCreateDid() {
    if (!token || !myOrg) return;
    setError(null);
    try {
      await apiRequest(
        `/api/v1/did/organisations/${myOrg.id}/create`,
        { method: "POST", body: JSON.stringify({ method: "key" }) },
        token
      );
      await refreshDashboard(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleCoAttest(e: FormEvent) {
    e.preventDefault();
    if (!token || !coAttestOfferId.trim()) return;
    setError(null);
    try {
      await apiRequest(
        `/api/v1/credentials/offers/${coAttestOfferId.trim()}/co-attest`,
        { method: "POST" },
        token
      );
      setCoAttestOfferId("");
      await refreshDashboard(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleRevokeCredential(issuanceId: string) {
    if (!token) return;
    setError(null);
    try {
      await apiRequest(
        `/api/v1/revocation/credentials/${issuanceId}/revoke`,
        {
          method: "POST",
          body: JSON.stringify({ reason: "Revoked via Issuer Portal" }),
        },
        token
      );
      await refreshDashboard(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function logout() {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
  }

  const eligibleChildren =
    myOrg && myOrg.tier !== null
      ? directory.filter((d) => d.tier === (myOrg.tier ?? 0) + 1)
      : [];
  const dirNames = Object.fromEntries(directory.map((d) => [d.id, d.name]));

  return (
    <div className="container">
      <header className="header">
        <div>
          <h2 style={{ margin: 0 }}>DIDWORK — Issuer Portal</h2>
          <small style={{ color: "#94a3b8" }}>
            Authorities, NGOs, Training Centres & Employers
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
        <div className="card" style={{ maxWidth: 460, margin: "0 auto" }}>
          <h3 style={{ marginTop: 0 }}>
            {authMode === "login" ? "Issuer Sign In" : "Register Issuer Account"}
          </h3>
          <form onSubmit={handleAuth}>
            {authMode === "register" && (
              <>
                <div className="field">
                  <label>Full Name</label>
                  <input
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label>Issuer Role</label>
                  <select value={role} onChange={(e) => setRole(e.target.value)}>
                    <option value="tier1_authority">Tier 1 Authority</option>
                    <option value="tier2_issuer">Tier 2 Issuer (NGO / Training)</option>
                    <option value="tier3_issuer">Tier 3 Issuer (Employer)</option>
                  </select>
                </div>
              </>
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
                {authMode === "login" ? "Sign In" : "Create Account"}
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
      ) : !myOrg ? (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Register Your Issuer Organisation</h3>
          <p style={{ color: "#475569", fontSize: 14 }}>
            Your account ({user.role}) is not yet linked to an organisation. Submit
            your organisation details for Governance Admin approval.
          </p>
          <form onSubmit={handleCreateOrg} className="grid">
            <div className="field">
              <label>Organisation Name</label>
              <input
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="e.g. Shramik Seva NGO"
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
              </select>
            </div>
            <div className="field">
              <label>Tier</label>
              <select value={orgTier} onChange={(e) => setOrgTier(e.target.value)}>
                <option value="1">Tier 1</option>
                <option value="2">Tier 2</option>
                <option value="3">Tier 3</option>
              </select>
            </div>
            <div style={{ alignSelf: "end", marginBottom: 12 }}>
              <button type="submit">Submit Organisation</button>
            </div>
          </form>
        </div>
      ) : (
        <>
          <div className="card">
            <h3 style={{ marginTop: 0 }}>{myOrg.name}</h3>
            <p style={{ margin: "4px 0", fontSize: 14 }}>
              Type: <strong>{myOrg.org_type}</strong> | Tier:{" "}
              <strong>{myOrg.tier ?? "-"}</strong> | Org Status:{" "}
              <span
                className={`badge ${
                  myOrg.status === "approved"
                    ? "badge-ok"
                    : myOrg.status === "pending"
                    ? "badge-warn"
                    : "badge-err"
                }`}
              >
                {myOrg.status}
              </span>
            </p>
            <p style={{ margin: "6px 0 0", fontSize: 12, fontFamily: "monospace" }}>
              DID: {myOrg.did ?? "Not registered yet"}{" "}
              {!myOrg.did && (
                <button
                  className="secondary"
                  style={{ marginLeft: 8, padding: "4px 10px", fontSize: 12 }}
                  onClick={handleCreateDid}
                >
                  Create DID
                </button>
              )}
            </p>
            {chain && (
              <p style={{ margin: "8px 0 0", fontSize: 13, color: "#475569" }}>
                Trust Chain:{" "}
                <span className={`badge ${chain.valid ? "badge-ok" : "badge-err"}`}>
                  {chain.valid ? "VERIFIED TO ROOT" : "NOT ACCREDITED"}
                </span>{" "}
                {chain.valid
                  ? `| Permitted: ${chain.effective_credential_types.join(", ")}`
                  : chain.reason
                  ? `(${chain.reason})`
                  : ""}
              </p>
            )}
          </div>

          {chain?.valid && (myOrg.tier === 1 || myOrg.tier === 2) && (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>
                Delegate Accreditation to Tier {(myOrg.tier ?? 0) + 1}
              </h3>
              <form onSubmit={handleDelegate} className="grid">
                <div className="field">
                  <label>Child Organisation</label>
                  <select
                    value={childOrgId}
                    onChange={(e) => setChildOrgId(e.target.value)}
                    required
                  >
                    <option value="">Select approved Tier {(myOrg.tier ?? 0) + 1} org...</option>
                    {eligibleChildren.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.org_type})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Permitted Types (within your scope)</label>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {chain.effective_credential_types.map((t) => (
                      <label key={t} style={{ fontSize: 12, fontWeight: 400 }}>
                        <input
                          type="checkbox"
                          checked={delegateTypes.includes(t)}
                          onChange={() =>
                            setDelegateTypes((prev) =>
                              prev.includes(t)
                                ? prev.filter((x) => x !== t)
                                : [...prev, t]
                            )
                          }
                        />{" "}
                        {t}
                      </label>
                    ))}
                  </div>
                </div>
                {myOrg.tier === 1 && (
                  <div className="field">
                    <label>Delegation</label>
                    <label style={{ fontSize: 13, fontWeight: 400 }}>
                      <input
                        type="checkbox"
                        checked={canDelegateChild}
                        onChange={(e) => setCanDelegateChild(e.target.checked)}
                      />{" "}
                      Allow delegation to Tier 3
                    </label>
                  </div>
                )}
                {myOrg.tier === 2 && (
                  <div className="field">
                    <label>Co-Attestation</label>
                    <label style={{ fontSize: 13, fontWeight: 400 }}>
                      <input
                        type="checkbox"
                        checked={coAttest}
                        onChange={(e) => setCoAttest(e.target.checked)}
                      />{" "}
                      Require NGO co-attestation
                    </label>
                  </div>
                )}
                <div style={{ alignSelf: "end", marginBottom: 12 }}>
                  <button type="submit">Sign & Delegate</button>
                </div>
              </form>
            </div>
          )}

          {accreditations.length > 0 && (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Accreditations</h3>
              <table>
                <thead>
                  <tr>
                    <th>Parent</th>
                    <th>Child</th>
                    <th>Tier</th>
                    <th>Types</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {accreditations.map((a) => (
                    <tr key={a.id}>
                      <td>{dirNames[a.parent_org_id] ?? a.parent_org_id}</td>
                      <td>{dirNames[a.child_org_id] ?? a.child_org_id}</td>
                      <td>Tier {a.accreditation_tier}</td>
                      <td>{a.permitted_credential_types.join(", ")}</td>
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
                        {a.status === "active" &&
                          a.parent_org_id === myOrg.id && (
                            <button
                              className="secondary"
                              onClick={() => handleRevoke(a.id)}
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
          )}

          {chain?.valid && (
            <>
              <div className="card">
                <h3 style={{ marginTop: 0 }}>Credential Definitions ({credDefs.length})</h3>
                <form onSubmit={handleCreateCredDef} className="grid">
                  <div className="field">
                    <label>Schema</label>
                    <select
                      value={selectedSchemaId}
                      onChange={(e) => setSelectedSchemaId(e.target.value)}
                      required
                    >
                      <option value="">Select schema...</option>
                      {schemas
                        .filter((s) =>
                          chain.effective_credential_types.includes(s.credential_type)
                        )
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} v{s.version} ({s.credential_type})
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Tag</label>
                    <input value={cdTag} onChange={(e) => setCdTag(e.target.value)} required />
                  </div>
                  <div style={{ alignSelf: "end", marginBottom: 12 }}>
                    <button type="submit">Register Credential Definition</button>
                  </div>
                </form>
              </div>

              <div className="card">
                <h3 style={{ marginTop: 0 }}>Issue Credential Offer</h3>
                <form onSubmit={handleIssueOffer} className="grid">
                  <div className="field">
                    <label>Credential Definition</label>
                    <select
                      value={selectedCredDefId}
                      onChange={(e) => {
                        const id = e.target.value;
                        setSelectedCredDefId(id);
                        const cd = credDefs.find((c) => c.id === id);
                        const sc = schemas.find((s) => s.id === cd?.schema_id);
                        if (sc) {
                          const template = Object.fromEntries(
                            sc.attributes.map((a) => [a, ""])
                          );
                          setClaimsJson(JSON.stringify(template, null, 2));
                        }
                      }}
                      required
                    >
                      <option value="">Select credential definition...</option>
                      {credDefs.map((cd) => (
                        <option key={cd.id} value={cd.id}>
                          {cd.tag} ({cd.id.slice(0, 8)}...)
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Worker Reference</label>
                    <input
                      value={workerRef}
                      onChange={(e) => setWorkerRef(e.target.value)}
                      placeholder="e.g. wrk-mason-001"
                      required
                    />
                  </div>
                  <div className="field" style={{ gridColumn: "1 / -1" }}>
                    <label>Claims JSON</label>
                    <textarea
                      rows={5}
                      value={claimsJson}
                      onChange={(e) => setClaimsJson(e.target.value)}
                      style={{ fontFamily: "monospace", fontSize: 12 }}
                    />
                  </div>
                  <div>
                    <button type="submit">Create & Sign Credential Offer</button>
                  </div>
                </form>
                {lastOfferJson && (
                  <div style={{ display: "flex", gap: 20, marginTop: 16, flexWrap: "wrap", alignItems: "flex-start" }}>
                    <div style={{ background: "#ffffff", padding: 14, borderRadius: 12, border: "1px solid #cbd5e1", textAlign: "center" }}>
                      <QRCodeSVG value={lastOfferJson} size={200} />
                      <div style={{ fontSize: 12, color: "#475569", marginTop: 8 }}>
                        Scan with Worker Wallet
                      </div>
                    </div>
                    {lastSignedCredJson && (
                      <div style={{ flex: 1, minWidth: 280 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                          <strong style={{ fontSize: 13 }}>Signed Credential Envelope</strong>
                          <button
                            type="button"
                            className="secondary"
                            style={{ padding: "4px 10px", fontSize: 12 }}
                            onClick={() => navigator.clipboard?.writeText(lastSignedCredJson)}
                          >
                            Copy JSON
                          </button>
                        </div>
                        <pre
                          style={{
                            background: "#0f172a",
                            color: "#e2e8f0",
                            padding: 12,
                            borderRadius: 8,
                            fontSize: 11,
                            overflowX: "auto",
                            maxHeight: 220,
                            margin: 0,
                          }}
                        >
                          {lastSignedCredJson}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {(myOrg.tier === 1 || myOrg.tier === 2) && (
                <div className="card">
                  <h3 style={{ marginTop: 0 }}>Co-Attest Child Issuer Offer</h3>
                  <form onSubmit={handleCoAttest} style={{ display: "flex", gap: 10 }}>
                    <input
                      value={coAttestOfferId}
                      onChange={(e) => setCoAttestOfferId(e.target.value)}
                      placeholder="Paste Tier 3 Credential Offer ID..."
                      style={{ flex: 1, padding: "9px 12px", borderRadius: 8, border: "1px solid #cbd5e1" }}
                      required
                    />
                    <button type="submit">Approve Co-Attestation</button>
                  </form>
                </div>
              )}

              <div className="card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <h3 style={{ margin: 0 }}>Issuance History ({issuances.length})</h3>
                  <button className="secondary" onClick={() => token && refreshDashboard(token)}>
                    Refresh Status
                  </button>
                </div>
                <table>
                  <thead>
                    <tr>
                      <th>Offer ID</th>
                      <th>Worker Ref</th>
                      <th>Type</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {issuances.map((item) => (
                      <tr key={item.id}>
                        <td style={{ fontFamily: "monospace", fontSize: 11 }}>{item.id}</td>
                        <td>{item.worker_reference}</td>
                        <td>{item.credential_type}</td>
                        <td>
                          <span
                            className={`badge ${
                              item.status === "issued"
                                ? "badge-ok"
                                : item.status === "revoked" || item.status === "rejected"
                                ? "badge-err"
                                : "badge-warn"
                            }`}
                          >
                            {item.status}
                          </span>
                        </td>
                        <td>
                          {item.status === "issued" && (
                            <button
                              className="secondary"
                              style={{ padding: "4px 10px", fontSize: 12 }}
                              onClick={() => handleRevokeCredential(item.id)}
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
            </>
          )}

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Add Staff Member</h3>
            <form onSubmit={handleAddStaff} className="grid">
              <div className="field">
                <label>Full Name</label>
                <input
                  value={staffName}
                  onChange={(e) => setStaffName(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label>Email</label>
                <input
                  type="email"
                  value={staffEmail}
                  onChange={(e) => setStaffEmail(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label>Temporary Password</label>
                <input
                  type="password"
                  value={staffPassword}
                  onChange={(e) => setStaffPassword(e.target.value)}
                  required
                  minLength={8}
                />
              </div>
              <div className="field">
                <label>Role</label>
                <select
                  value={staffRole}
                  onChange={(e) => setStaffRole(e.target.value)}
                >
                  <option value="tier1_authority">Tier 1 Authority</option>
                  <option value="tier2_issuer">Tier 2 Issuer</option>
                  <option value="tier3_issuer">Tier 3 Issuer</option>
                </select>
              </div>
              <div style={{ alignSelf: "end", marginBottom: 12 }}>
                <button type="submit">Add Staff</button>
              </div>
            </form>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Organisation Staff ({staff.length})</h3>
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Active</th>
                </tr>
              </thead>
              <tbody>
                {staff.map((m) => (
                  <tr key={m.id}>
                    <td>{m.full_name}</td>
                    <td>{m.email}</td>
                    <td>{m.role}</td>
                    <td>{m.is_active ? "Yes" : "No"}</td>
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
