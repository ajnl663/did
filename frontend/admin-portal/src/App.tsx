import { FormEvent, useEffect, useState } from "react";
import {
  Building2,
  FileCheck2,
  KeyRound,
  LayoutDashboard,
  PackageCheck,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { apiRequest, HealthResponse, Organisation, User } from "./api";
import { AuthSplitScreen } from "./components/AuthSplitScreen";
import { CheckboxTile } from "./components/CheckboxTile";
import { SidebarShell } from "./components/SidebarShell";
import { TrustTreeView } from "./components/TrustTreeView";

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

function StatusBadge({ status }: { status: string }) {
  const styles =
    status === "approved" || status === "active" || status === "VALID"
      ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
      : status === "pending"
      ? "bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800"
      : "bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800";
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${styles}`}>
      {status}
    </span>
  );
}

export default function App() {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem(TOKEN_KEY)
  );
  const [activeTab, setActiveTab] = useState("overview");
  const [user, setUser] = useState<User | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [root, setRoot] = useState<RootAuthority | null>(null);
  const [orgs, setOrgs] = useState<Organisation[]>([]);
  const [accreditations, setAccreditations] = useState<Accreditation[]>([]);
  const [schemas, setSchemas] = useState<
    { id: string; name: string; version: string; credential_type: string; ledger_schema_id?: string | null }[]
  >([]);
  const [bundles, setBundles] = useState<
    { id: string; version: number; generated_at: string; expires_at: string; signature: string }[]
  >([]);
  const [auditLogs, setAuditLogs] = useState<
    {
      id: string;
      sequence_number: number;
      action: string;
      credential_type: string | null;
      result: string;
      record_hash: string;
      created_at: string;
    }[]
  >([]);
  const [auditStatus, setAuditStatus] = useState<{
    valid: boolean;
    total_records: number;
  } | null>(null);
  const [chainResult, setChainResult] = useState<TrustChainResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");

  const [orgName, setOrgName] = useState("");
  const [orgType, setOrgType] = useState("welfare_board");
  const [orgTier, setOrgTier] = useState("1");
  const [orgDesc, setOrgDesc] = useState("");

  const [childOrgId, setChildOrgId] = useState("");
  const [selectedTypes, setSelectedTypes] = useState<string[]>([
    "work_history",
    "welfare_eligibility",
  ]);
  const [canDelegate, setCanDelegate] = useState(true);

  const [schemaName, setSchemaName] = useState("");
  const [schemaVersion, setSchemaVersion] = useState("1.0");
  const [schemaCredType, setSchemaCredType] = useState("work_history");
  const [schemaAttrs, setSchemaAttrs] = useState("worker_reference, work_category, months_of_experience");
  const [schemaPublishIndy, setSchemaPublishIndy] = useState(false);
  const [schemaSuccess, setSchemaSuccess] = useState<string | null>(null);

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
      apiRequest<
        { id: string; name: string; version: string; credential_type: string }[]
      >("/api/v1/schemas", {}, activeToken),
      apiRequest<
        {
          id: string;
          version: number;
          generated_at: string;
          expires_at: string;
          signature: string;
        }[]
      >("/api/v1/trust-bundles/history", {}, activeToken),
      apiRequest<
        {
          id: string;
          sequence_number: number;
          action: string;
          credential_type: string | null;
          result: string;
          record_hash: string;
          created_at: string;
        }[]
      >("/api/v1/audit", {}, activeToken),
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
    setSchemaSuccess(null);
    try {
      await apiRequest("/api/v1/schemas/bootstrap-defaults", { method: "POST" }, token);
      await refreshAll(token);
      setSchemaSuccess("Default schemas bootstrapped.");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleCreateSchema(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setError(null);
    setSchemaSuccess(null);
    const attributes = schemaAttrs
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (attributes.length === 0) {
      setError("Enter at least one comma-separated attribute name");
      return;
    }
    try {
      const created = await apiRequest<{ name: string; version: string; ledger_schema_id?: string | null }>(
        "/api/v1/schemas",
        {
          method: "POST",
          body: JSON.stringify({
            name: schemaName.trim(),
            version: schemaVersion.trim(),
            credential_type: schemaCredType,
            attributes,
            publish_to_ledger: schemaPublishIndy,
          }),
        },
        token
      );
      setSchemaName("");
      await refreshAll(token);
      setSchemaSuccess(
        created.ledger_schema_id
          ? `Schema '${created.name} v${created.version}' created & published to Indy (${created.ledger_schema_id}).`
          : `Schema '${created.name} v${created.version}' created.`
      );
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

  if (!user) {
    return (
      <AuthSplitScreen
        portalName="Governance Admin Portal"
        portalTagline="Manage the Root of Trust, accredit Tier 1 authorities, publish signed offline trust bundles, and audit system integrity."
        accentGradient="bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900"
        accentButton="bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600"
        highlights={[
          "Ed25519 Root-of-Trust keypair management",
          "Tier 0 → Tier 1 → Tier 2 → Tier 3 delegation governance",
          "Signed Trust Bundle publishing for offline verifiers",
          "Tamper-evident SHA-256 hash-chained audit logs",
        ]}
        authMode={authMode}
        onToggleMode={() =>
          setAuthMode(authMode === "login" ? "register" : "login")
        }
        registerLabel="Bootstrap First Admin"
        onSubmit={handleAuth}
        email={email}
        setEmail={setEmail}
        password={password}
        setPassword={setPassword}
        fullName={fullName}
        setFullName={setFullName}
        error={error}
        backendOnline={health?.status === "ok"}
      />
    );
  }

  const tier1Approved = orgs.filter(
    (o) => o.tier === 1 && o.status === "approved"
  );
  const nonRootOrgs = orgs.filter((o) => o.tier !== 0);
  const orgNameById = Object.fromEntries(orgs.map((o) => [o.id, o.name]));

  const navItems = [
    { id: "overview", label: "Overview & Root", icon: <LayoutDashboard className="h-4 w-4" /> },
    { id: "organisations", label: "Organisations", icon: <Building2 className="h-4 w-4" />, badge: nonRootOrgs.length },
    { id: "accreditations", label: "Accreditations", icon: <KeyRound className="h-4 w-4" />, badge: accreditations.length },
    { id: "bundles", label: "Trust Bundles", icon: <PackageCheck className="h-4 w-4" />, badge: bundles.length },
    { id: "audit", label: "Schemas & Audit", icon: <FileCheck2 className="h-4 w-4" />, badge: auditLogs.length },
  ];

  return (
    <SidebarShell
      portalTitle="Admin Portal"
      portalSubtitle="Root of Trust, Tiered Accreditation & Trust-Bundle Governance"
      brandColorClass="bg-blue-600"
      navItems={navItems}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      userEmail={user.email}
      userRole={user.role}
      onLogout={logout}
      backendOnline={health?.status === "ok"}
    >
      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-700 flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-5 shadow-sm">
          <div className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Root Authority</div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-xl font-bold text-slate-900 dark:text-zinc-50">
              {root ? "Initialized" : "Pending"}
            </span>
            <ShieldCheck className={`h-5 w-5 ${root ? "text-emerald-600" : "text-amber-500"}`} />
          </div>
        </div>
        <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-5 shadow-sm">
          <div className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Organisations</div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-zinc-50">{nonRootOrgs.length}</div>
          <div className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
            {nonRootOrgs.filter((o) => o.status === "approved").length} approved
          </div>
        </div>
        <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-5 shadow-sm">
          <div className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Active Accreditations</div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-zinc-50">
            {accreditations.filter((a) => a.status === "active").length}
          </div>
        </div>
        <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-5 shadow-sm">
          <div className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Published Bundles</div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-zinc-50">
            {bundles.length > 0 ? `v${bundles[0].version}` : "None"}
          </div>
        </div>
      </div>

      {activeTab === "overview" && (
        <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-6 shadow-sm">
          <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50 mb-3">
            Root of Trust (Tier 0)
          </h3>
          {root ? (
            <div className="space-y-2 text-sm">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-slate-900 dark:text-zinc-50">{root.name}</span>
                <StatusBadge status={root.status} />
              </div>
              <div className="rounded-lg bg-slate-900 text-slate-100 p-3 font-mono text-xs break-all">
                Pinned Ed25519 Public Key: {root.public_key}
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <p className="text-sm text-slate-500 dark:text-zinc-400">
                Initialize the Root Authority Ed25519 keypair to begin accrediting Tier 1 organisations and signing trust bundles.
              </p>
              <button
                onClick={handleInitRoot}
                className="rounded-lg bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 px-4 py-2 text-sm font-semibold text-white"
              >
                Initialize Root Authority
              </button>
            </div>
          )}
        </div>
      )}

      {(activeTab === "overview" || activeTab === "organisations") && (
        <>
          <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-6 shadow-sm">
            <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50 mb-4">
              Onboard Tiered Organisation
            </h3>
            <form onSubmit={handleCreateOrg} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-400 mb-1">Organisation Name</label>
                <input
                  className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100 px-3 py-2 text-sm"
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  placeholder="e.g. Maharashtra Welfare Board"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-400 mb-1">Type</label>
                <select
                  className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 px-3 py-2 text-sm bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100"
                  value={orgType}
                  onChange={(e) => setOrgType(e.target.value)}
                >
                  <option value="welfare_board">Welfare Board</option>
                  <option value="government_authority">Government Authority</option>
                  <option value="ngo">NGO</option>
                  <option value="training_centre">Training Centre</option>
                  <option value="employer">Employer</option>
                  <option value="contractor">Contractor</option>
                  <option value="verifier_org">Verifier Organisation</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-400 mb-1">Trust Tier</label>
                <select
                  className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 px-3 py-2 text-sm bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100"
                  value={orgTier}
                  onChange={(e) => setOrgTier(e.target.value)}
                >
                  <option value="1">Tier 1 (Authority)</option>
                  <option value="2">Tier 2 (NGO / Training)</option>
                  <option value="3">Tier 3 (Employer / Contractor)</option>
                </select>
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  className="w-full rounded-lg bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 px-4 py-2 text-sm font-semibold text-white"
                >
                  Create & Approve
                </button>
              </div>
            </form>
          </div>

          <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-zinc-800 dark:border-zinc-800">
              <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
                Registered Organisations ({nonRootOrgs.length})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 dark:bg-zinc-950 dark:bg-zinc-950 text-xs uppercase text-slate-500 dark:text-zinc-400 dark:text-zinc-400">
                  <tr>
                    <th className="px-6 py-3">Name</th>
                    <th className="px-6 py-3">Type</th>
                    <th className="px-6 py-3">Tier</th>
                    <th className="px-6 py-3">Status</th>
                    <th className="px-6 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-zinc-800">
                  {nonRootOrgs.map((org) => (
                    <tr key={org.id} className="hover:bg-slate-50 dark:bg-zinc-950 dark:hover:bg-zinc-800/60">
                      <td className="px-6 py-3.5 font-medium text-slate-900 dark:text-zinc-50">{org.name}</td>
                      <td className="px-6 py-3.5 text-slate-600 dark:text-zinc-400">{org.org_type}</td>
                      <td className="px-6 py-3.5 text-slate-600 dark:text-zinc-400">
                        {org.tier !== null ? `Tier ${org.tier}` : "-"}
                      </td>
                      <td className="px-6 py-3.5">
                        <StatusBadge status={org.status} />
                      </td>
                      <td className="px-6 py-3.5">
                        <div className="flex flex-wrap gap-1.5">
                          {org.status !== "approved" && (
                            <button
                              onClick={() => handleStatusChange(org.id, "approved")}
                              className="rounded-md bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white"
                            >
                              Approve
                            </button>
                          )}
                          {org.status === "approved" && (
                            <button
                              onClick={() => handleStatusChange(org.id, "suspended")}
                              className="rounded-md bg-slate-200 hover:bg-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-800"
                            >
                              Suspend
                            </button>
                          )}
                          {(org.status === "approved" || org.status === "suspended") && (
                            <button
                              onClick={() => handleStatusChange(org.id, "revoked")}
                              className="rounded-md bg-rose-600 hover:bg-rose-700 px-2.5 py-1 text-xs font-semibold text-white"
                            >
                              Revoke
                            </button>
                          )}
                          <button
                            onClick={() => inspectChain(org.id)}
                            className="rounded-md border border-slate-300 bg-white hover:bg-slate-50 dark:bg-zinc-950 dark:hover:bg-zinc-800/60 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-zinc-300"
                          >
                            Verify Chain
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {nonRootOrgs.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-6 py-6 text-center text-slate-500 dark:text-zinc-400">
                        No organisations registered yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {chainResult && (
            <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-6 shadow-sm">
              <div className="flex items-center gap-2 mb-2">
                <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
                  Trust Chain: {chainResult.organisation_name}
                </h3>
                <StatusBadge status={chainResult.valid ? "VALID" : "INVALID"} />
              </div>
              {chainResult.reason && (
                <p className="text-sm text-rose-600 mb-2">Reason: {chainResult.reason}</p>
              )}
              <p className="text-xs text-slate-500 dark:text-zinc-400 mb-3">
                Depth: {chainResult.depth} | Effective Types:{" "}
                {chainResult.effective_credential_types.join(", ") || "None"}
              </p>
              <ul className="space-y-1.5 text-sm text-slate-700 dark:text-zinc-300">
                {chainResult.chain.map((link) => (
                  <li key={link.accreditation_id} className="rounded-lg bg-slate-50 dark:bg-zinc-950 px-3 py-2 border border-slate-200 dark:border-zinc-800">
                    {link.child_name} (Tier {link.accreditation_tier}) ← signed by{" "}
                    <strong>{link.parent_name}</strong> ({link.signature_valid ? "Signature Verified" : "INVALID"})
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {activeTab === "accreditations" && (
        <>
          <TrustTreeView
            title="Live Trust Hierarchy (Tier 0 → Tier 3)"
            organisations={orgs}
            accreditations={accreditations}
            onRevoke={handleRevokeAccreditation}
            onInspectChain={inspectChain}
          />
          {chainResult && (
            <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 p-6 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
                  Trust Chain: {chainResult.organisation_name}
                </h3>
                <div className="flex items-center gap-2">
                  <StatusBadge status={chainResult.valid ? "VALID" : "INVALID"} />
                  <button
                    type="button"
                    onClick={() => setChainResult(null)}
                    className="rounded-md border border-slate-300 dark:border-zinc-700 px-2 py-0.5 text-xs text-slate-600 dark:text-zinc-300"
                  >
                    Close
                  </button>
                </div>
              </div>
              {chainResult.reason && (
                <p className="text-sm text-rose-600 mb-2">Reason: {chainResult.reason}</p>
              )}
              <p className="text-xs text-slate-500 dark:text-zinc-400 mb-3">
                Depth: {chainResult.depth} | Effective Types:{" "}
                {chainResult.effective_credential_types.join(", ") || "None"}
              </p>
              <div className="space-y-2">
                {chainResult.chain.map((link) => (
                  <div
                    key={link.accreditation_id}
                    className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-3 text-xs text-slate-700 dark:text-zinc-300"
                  >
                    {link.parent_name} → {link.child_name} (Tier {link.accreditation_tier}) |{" "}
                    Signature: {link.signature_valid ? "Valid" : "Invalid"}
                  </div>
                ))}
              </div>
            </div>
          )}

          {root && (
            <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-6 shadow-sm">
              <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50 mb-4">
                Accredit Tier 1 Authority
              </h3>
              <form onSubmit={handleAccreditTier1} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-400 mb-1">Tier 1 Organisation</label>
                  <select
                    className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 px-3 py-2 text-sm bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100"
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
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-400 mb-1">Permitted Credential Types</label>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {ALL_CRED_TYPES.map((t) => (
                      <CheckboxTile
                        key={t}
                        compact
                        checked={selectedTypes.includes(t)}
                        onChange={() => toggleType(t)}
                        label={t}
                      />
                    ))}
                  </div>
                </div>
                <div className="flex flex-col justify-between gap-2">
                  <CheckboxTile
                    compact
                    checked={canDelegate}
                    onChange={() => setCanDelegate(!canDelegate)}
                    label="Allow delegation to Tier 2"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 px-4 py-2 text-sm font-semibold text-white"
                  >
                    Sign & Issue Accreditation
                  </button>
                </div>
              </form>
            </div>
          )}

          <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-zinc-800 dark:border-zinc-800">
              <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
                Accreditations ({accreditations.length})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 dark:bg-zinc-950 dark:bg-zinc-950 text-xs uppercase text-slate-500 dark:text-zinc-400 dark:text-zinc-400">
                  <tr>
                    <th className="px-6 py-3">Parent</th>
                    <th className="px-6 py-3">Child</th>
                    <th className="px-6 py-3">Tier</th>
                    <th className="px-6 py-3">Types</th>
                    <th className="px-6 py-3">Status</th>
                    <th className="px-6 py-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-zinc-800">
                  {accreditations.map((a) => (
                    <tr key={a.id}>
                      <td className="px-6 py-3.5">{orgNameById[a.parent_org_id] ?? a.parent_org_id}</td>
                      <td className="px-6 py-3.5 font-medium">{orgNameById[a.child_org_id] ?? a.child_org_id}</td>
                      <td className="px-6 py-3.5">Tier {a.accreditation_tier}</td>
                      <td className="px-6 py-3.5 text-slate-600 dark:text-zinc-400">{a.permitted_credential_types.join(", ")}</td>
                      <td className="px-6 py-3.5"><StatusBadge status={a.status} /></td>
                      <td className="px-6 py-3.5">
                        {a.status === "active" && (
                          <button
                            onClick={() => handleRevokeAccreditation(a.id)}
                            className="rounded-md bg-rose-600 hover:bg-rose-700 px-2.5 py-1 text-xs font-semibold text-white"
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
          </div>
        </>
      )}

      {activeTab === "bundles" && (
        <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-zinc-800 dark:border-zinc-800 flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
              Signed Trust Bundles ({bundles.length})
            </h3>
            <button
              onClick={handlePublishBundle}
              className="rounded-lg bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 px-4 py-2 text-sm font-semibold text-white"
            >
              Publish New Trust Bundle
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-zinc-950 dark:bg-zinc-950 text-xs uppercase text-slate-500 dark:text-zinc-400 dark:text-zinc-400">
                <tr>
                  <th className="px-6 py-3">Version</th>
                  <th className="px-6 py-3">Generated At</th>
                  <th className="px-6 py-3">Expires At</th>
                  <th className="px-6 py-3">Root Signature</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-zinc-800">
                {bundles.map((b) => (
                  <tr key={b.id}>
                    <td className="px-6 py-3.5 font-bold">v{b.version}</td>
                    <td className="px-6 py-3.5">{new Date(b.generated_at).toLocaleString()}</td>
                    <td className="px-6 py-3.5">{new Date(b.expires_at).toLocaleString()}</td>
                    <td className="px-6 py-3.5 font-mono text-xs text-slate-500 dark:text-zinc-400">
                      {b.signature.slice(0, 28)}...
                    </td>
                  </tr>
                ))}
                {bundles.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-6 py-6 text-center text-slate-500 dark:text-zinc-400">
                      No trust bundles published yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === "audit" && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
                Credential Schemas ({schemas.length})
              </h3>
              <button
                onClick={handleBootstrapSchemas}
                className="rounded-lg bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 px-4 py-2 text-sm font-semibold text-white"
              >
                Bootstrap 4 Default Schemas
              </button>
            </div>
            {schemaSuccess && (
              <div className="mb-4 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 px-4 py-2.5 text-sm text-emerald-700 dark:text-emerald-300">
                {schemaSuccess}
              </div>
            )}
            <form onSubmit={handleCreateSchema} className="mb-4 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1">Schema Name</label>
                <input
                  className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-slate-900 dark:text-zinc-100"
                  placeholder="e.g. didwork_safety_cert"
                  value={schemaName}
                  onChange={(e) => setSchemaName(e.target.value)}
                  required
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1">Version</label>
                <input
                  className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-slate-900 dark:text-zinc-100"
                  placeholder="1.0"
                  value={schemaVersion}
                  onChange={(e) => setSchemaVersion(e.target.value)}
                  required
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1">Category</label>
                <select
                  className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-slate-900 dark:text-zinc-100"
                  value={schemaCredType}
                  onChange={(e) => setSchemaCredType(e.target.value)}
                >
                  <option value="identity">identity</option>
                  <option value="work_history">work_history</option>
                  <option value="skill">skill</option>
                  <option value="welfare_eligibility">welfare_eligibility</option>
                </select>
              </div>
              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1">Attributes (comma-separated)</label>
                <input
                  className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-slate-900 dark:text-zinc-100"
                  value={schemaAttrs}
                  onChange={(e) => setSchemaAttrs(e.target.value)}
                  required
                />
              </div>
              <div className="md:col-span-2 flex flex-col gap-2">
                <CheckboxTile
                  compact
                  checked={schemaPublishIndy}
                  onChange={() => setSchemaPublishIndy(!schemaPublishIndy)}
                  label="Publish to Indy"
                />
                <button
                  type="submit"
                  className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-2 text-sm font-semibold text-white"
                >
                  Create Schema
                </button>
              </div>
            </form>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {schemas.map((s) => (
                <div key={s.id} className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-3 text-sm flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-zinc-50">{s.name}</div>
                    <div className="text-xs text-slate-500 dark:text-zinc-400">
                      v{s.version} • {s.credential_type}
                    </div>
                    {s.ledger_schema_id && (
                      <div className="mt-1 font-mono text-[11px] text-emerald-700 dark:text-emerald-400 break-all">
                        Indy: {s.ledger_schema_id}
                      </div>
                    )}
                  </div>
                  {!s.ledger_schema_id && (
                    <button
                      onClick={async () => {
                        if (!token) return;
                        setError(null);
                        setSchemaSuccess(null);
                        try {
                          await apiRequest(`/api/v1/schemas/${s.id}/publish`, { method: "POST" }, token);
                          await refreshAll(token);
                          setSchemaSuccess(`Schema '${s.name} v${s.version}' published to Indy ledger.`);
                        } catch (err) {
                          setError((err as Error).message);
                        }
                      }}
                      className="shrink-0 rounded-md bg-blue-600 hover:bg-blue-700 px-2.5 py-1 text-xs font-semibold text-white"
                    >
                      Publish to Indy
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-zinc-800 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
                  Hash-Chained Audit Log ({auditLogs.length})
                </h3>
                {auditStatus && (
                  <StatusBadge status={auditStatus.valid ? "VALID" : "TAMPERED"} />
                )}
              </div>
              <button
                onClick={handleVerifyAudit}
                className="rounded-lg border border-slate-300 bg-white hover:bg-slate-50 dark:bg-zinc-950 dark:hover:bg-zinc-800/60 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-zinc-300"
              >
                Verify Chain Integrity
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 dark:bg-zinc-950 dark:bg-zinc-950 text-xs uppercase text-slate-500 dark:text-zinc-400 dark:text-zinc-400">
                  <tr>
                    <th className="px-6 py-3">#</th>
                    <th className="px-6 py-3">Action</th>
                    <th className="px-6 py-3">Type</th>
                    <th className="px-6 py-3">Result</th>
                    <th className="px-6 py-3">SHA-256 Hash</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-zinc-800">
                  {auditLogs.slice(0, 20).map((log) => (
                    <tr key={log.id}>
                      <td className="px-6 py-3 font-mono text-xs">{log.sequence_number}</td>
                      <td className="px-6 py-3 font-medium">{log.action}</td>
                      <td className="px-6 py-3 text-slate-600 dark:text-zinc-400">{log.credential_type ?? "—"}</td>
                      <td className="px-6 py-3">{log.result}</td>
                      <td className="px-6 py-3 font-mono text-xs text-slate-500 dark:text-zinc-400">
                        {log.record_hash.slice(0, 18)}...
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </SidebarShell>
  );
}
