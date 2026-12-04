import { FormEvent, useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  BadgeCheck,
  Building2,
  FilePlus2,
  GitBranch,
  History,
  LayoutDashboard,
  ShieldAlert,
  Users,
} from "lucide-react";
import { apiRequest, HealthResponse, Organisation, User } from "./api";
import { AuthSplitScreen } from "./components/AuthSplitScreen";
import { CheckboxTile } from "./components/CheckboxTile";
import { SidebarShell } from "./components/SidebarShell";
import { TrustTreeView } from "./components/TrustTreeView";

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

function StatusBadge({ status }: { status: string }) {
  const styles =
    status === "approved" || status === "active" || status === "issued"
      ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
      : status === "pending" || status === "offered" || status === "pending_co_attestation"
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
  const [myOrg, setMyOrg] = useState<Organisation | null>(null);
  const [staff, setStaff] = useState<User[]>([]);
  const [directory, setDirectory] = useState<DirectoryItem[]>([]);
  const [accreditations, setAccreditations] = useState<Accreditation[]>([]);
  const [chain, setChain] = useState<TrustChainResponse | null>(null);
  const [schemas, setSchemas] = useState<
    { id: string; name: string; version: string; credential_type: string; attributes: string[]; ledger_schema_id?: string | null }[]
  >([]);
  const [credDefs, setCredDefs] = useState<
    { id: string; schema_id: string; tag: string; status: string; ledger_cred_def_id?: string | null; rev_reg_id?: string | null }[]
  >([]);
  const [issuances, setIssuances] = useState<
    { id: string; credential_type: string; worker_reference: string; status: string; credo_exchange_id?: string | null; credo_state?: string | null; created_at: string }[]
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

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState("tier2_issuer");

  const [orgName, setOrgName] = useState("");
  const [orgType, setOrgType] = useState("ngo");
  const [orgTier, setOrgTier] = useState("2");

  const [staffEmail, setStaffEmail] = useState("");
  const [staffName, setStaffName] = useState("");
  const [staffPassword, setStaffPassword] = useState("");
  const [staffRole, setStaffRole] = useState("tier2_issuer");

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
      apiRequest<DirectoryItem[]>("/api/v1/organisations/directory", {}, activeToken),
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
        apiRequest<User[]>(`/api/v1/organisations/${org.id}/staff`, {}, activeToken),
        apiRequest<TrustChainResponse>(`/api/v1/accreditation/chain/${org.id}`, {}, activeToken),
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
      const selectedSchema = schemas.find((s) => s.id === selectedSchemaId);
      await apiRequest(
        "/api/v1/credential-definitions",
        {
          method: "POST",
          body: JSON.stringify({
            schema_id: selectedSchemaId,
            tag: cdTag,
            support_revocation: true,
            publish_to_ledger: Boolean(selectedSchema?.ledger_schema_id),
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

  if (!user) {
    return (
      <AuthSplitScreen
        portalName="Issuer Portal"
        portalTagline="Issue signed work-history, skill, identity, and welfare credentials to workers with tiered trust delegation."
        accentGradient="bg-gradient-to-br from-teal-950 via-emerald-900 to-slate-900"
        accentButton="bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600"
        highlights={[
          "Tier 1 Authorities, Tier 2 NGOs & Training Centres, Tier 3 Employers",
          "Ed25519-signed Credential Offers with scannable QR codes",
          "Parent co-attestation & compressed status-list revocation",
          "Strict organisation-level data isolation",
        ]}
        authMode={authMode}
        onToggleMode={() =>
          setAuthMode(authMode === "login" ? "register" : "login")
        }
        registerLabel="Register Issuer Account"
        onSubmit={handleAuth}
        email={email}
        setEmail={setEmail}
        password={password}
        setPassword={setPassword}
        fullName={fullName}
        setFullName={setFullName}
        extraRegisterFields={
          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
              Issuer Role
            </label>
            <select
              className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 px-3 py-2 text-sm bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100"
              value={role}
              onChange={(e) => setRole(e.target.value)}
            >
              <option value="tier1_authority">Tier 1 Authority</option>
              <option value="tier2_issuer">Tier 2 Issuer (NGO / Training)</option>
              <option value="tier3_issuer">Tier 3 Issuer (Employer)</option>
            </select>
          </div>
        }
        error={error}
        backendOnline={health?.status === "ok"}
      />
    );
  }

  const eligibleChildren =
    myOrg && myOrg.tier !== null
      ? directory.filter((d) => d.tier === (myOrg.tier ?? 0) + 1)
      : [];
  const dirNames = Object.fromEntries(directory.map((d) => [d.id, d.name]));

  const navItems = [
    { id: "overview", label: "Organisation & Trust", icon: <LayoutDashboard className="h-4 w-4" /> },
    { id: "issue", label: "Issue Credentials", icon: <FilePlus2 className="h-4 w-4" />, badge: credDefs.length },
    { id: "delegation", label: "Delegation & Co-Attest", icon: <GitBranch className="h-4 w-4" />, badge: accreditations.length },
    { id: "history", label: "Issuance History", icon: <History className="h-4 w-4" />, badge: issuances.length },
    { id: "staff", label: "Staff Management", icon: <Users className="h-4 w-4" />, badge: staff.length },
  ];

  return (
    <SidebarShell
      portalTitle="Issuer Portal"
      portalSubtitle="Authorities, NGOs, Training Centres & Employers"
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

      {!myOrg ? (
        <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-6 shadow-sm max-w-2xl">
          <div className="flex items-center gap-2 mb-2">
            <Building2 className="h-5 w-5 text-blue-600 dark:text-blue-400" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
              Register Your Issuer Organisation
            </h3>
          </div>
          <p className="text-sm text-slate-500 dark:text-zinc-400 mb-4">
            Your account ({user.role}) is not yet linked to an organisation. Submit details for Governance Admin approval.
          </p>
          <form onSubmit={handleCreateOrg} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-400 mb-1">Organisation Name</label>
              <input
                className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100 px-3 py-2 text-sm"
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="e.g. Shramik Seva NGO"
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
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-400 mb-1">Tier</label>
              <select
                className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 px-3 py-2 text-sm bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100"
                value={orgTier}
                onChange={(e) => setOrgTier(e.target.value)}
              >
                <option value="1">Tier 1</option>
                <option value="2">Tier 2</option>
                <option value="3">Tier 3</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <button
                type="submit"
                className="rounded-lg bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 px-4 py-2 text-sm font-semibold text-white"
              >
                Submit Organisation
              </button>
            </div>
          </form>
        </div>
      ) : (
        <>
          {/* KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-5 shadow-sm">
              <div className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Trust Status</div>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-lg font-bold text-slate-900 dark:text-zinc-50">
                  {chain?.valid ? "Verified to Root" : "Pending Chain"}
                </span>
                <BadgeCheck className={`h-5 w-5 ${chain?.valid ? "text-emerald-600" : "text-amber-500"}`} />
              </div>
            </div>
            <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-5 shadow-sm">
              <div className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Issuer Tier</div>
              <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-zinc-50">
                Tier {myOrg.tier ?? "-"}
              </div>
              <div className="text-xs text-slate-500 dark:text-zinc-400 mt-1">{myOrg.org_type}</div>
            </div>
            <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-5 shadow-sm">
              <div className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Credential Definitions</div>
              <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-zinc-50">{credDefs.length}</div>
            </div>
            <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-5 shadow-sm">
              <div className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Total Offers / Issued</div>
              <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-zinc-50">{issuances.length}</div>
            </div>
          </div>

          {activeTab === "overview" && (
            <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-6 shadow-sm space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h3 className="text-lg font-bold text-slate-900 dark:text-zinc-50">{myOrg.name}</h3>
                <StatusBadge status={myOrg.status} />
              </div>
              {chain && (
                <div className="text-sm text-slate-600 dark:text-zinc-400">
                  Permitted Credential Types:{" "}
                  <span className="font-medium text-slate-900 dark:text-zinc-50">
                    {chain.effective_credential_types.join(", ") || "None (awaiting accreditation)"}
                  </span>
                </div>
              )}
              <div className="rounded-lg bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 p-3 flex items-center justify-between gap-3 flex-wrap">
                <span className="font-mono text-xs text-slate-700 dark:text-zinc-300 break-all">
                  DID: {myOrg.did ?? "Not registered yet"}
                </span>
                {!myOrg.did && (
                  <button
                    onClick={handleCreateDid}
                    className="rounded-md bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    Create DID
                  </button>
                )}
              </div>
            </div>
          )}

          {activeTab === "issue" && (
            chain?.valid ? (
              <div className="space-y-6">
                <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-6 shadow-sm">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50 mb-4">
                    Register Credential Definition ({credDefs.length})
                  </h3>
                  <form onSubmit={handleCreateCredDef} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-400 mb-1">Schema</label>
                      <select
                        className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 px-3 py-2 text-sm bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100"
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
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-400 mb-1">Tag</label>
                      <input
                        className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100 px-3 py-2 text-sm"
                        value={cdTag}
                        onChange={(e) => setCdTag(e.target.value)}
                        required
                      />
                    </div>
                    <div className="flex items-end">
                      <button
                        type="submit"
                        className="w-full rounded-lg bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 px-4 py-2 text-sm font-semibold text-white"
                      >
                        Register Credential Definition
                      </button>
                    </div>
                  </form>
                </div>

                <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-6 shadow-sm">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50 mb-4">
                    Issue Signed Credential Offer
                  </h3>
                  <form onSubmit={handleIssueOffer} className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-400 mb-1">Credential Definition</label>
                      <select
                        className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 px-3 py-2 text-sm bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100"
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
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-400 mb-1">Worker Reference</label>
                      <input
                        className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100 px-3 py-2 text-sm"
                        value={workerRef}
                        onChange={(e) => setWorkerRef(e.target.value)}
                        placeholder="e.g. wrk-mason-001"
                        required
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-400 mb-1">Claims JSON</label>
                      <textarea
                        rows={5}
                        className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100 p-3 font-mono text-xs"
                        value={claimsJson}
                        onChange={(e) => setClaimsJson(e.target.value)}
                      />
                    </div>
                    <div className="md:col-span-2">
                      <button
                        type="submit"
                        className="rounded-lg bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white"
                      >
                        Create & Sign Credential Offer
                      </button>
                    </div>
                  </form>

                  {lastOfferJson && (
                    <div className="mt-6 pt-6 border-t border-slate-200 dark:border-zinc-800 dark:border-zinc-800 flex flex-wrap gap-6 items-start">
                      <div className="bg-white p-4 rounded-xl border border-slate-200 dark:border-zinc-800 shadow-sm text-center">
                        <QRCodeSVG value={lastOfferJson} size={200} />
                        <div className="text-xs text-slate-500 dark:text-zinc-400 mt-2 font-medium">
                          Scan with Worker Wallet
                        </div>
                      </div>
                      {lastSignedCredJson && (
                        <div className="flex-1 min-w-[260px]">
                          <div className="flex items-center justify-between mb-2">
                            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                              Signed Credential Envelope
                            </span>
                            <button
                              type="button"
                              onClick={() => navigator.clipboard?.writeText(lastSignedCredJson)}
                              className="rounded-md border border-slate-300 bg-white hover:bg-slate-50 dark:bg-zinc-950 dark:hover:bg-zinc-800/60 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-zinc-300"
                            >
                              Copy JSON
                            </button>
                          </div>
                          <pre className="rounded-xl bg-slate-950 text-slate-100 p-4 text-xs overflow-x-auto max-h-56">
                            {lastSignedCredJson}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-6 text-sm text-amber-800">
                Your organisation must be approved and accredited in the trust chain before issuing credentials.
              </div>
            )
          )}

          {activeTab === "delegation" && (
            <div className="space-y-6">
              <TrustTreeView
                title={`Delegation Subtree (${myOrg.name})`}
                rootOrgId={myOrg.id}
                ownOrgId={myOrg.id}
                organisations={directory.some((d) => d.id === myOrg.id) ? directory : [myOrg, ...directory]}
                accreditations={accreditations}
                onRevoke={handleRevoke}
              />

              {chain?.valid && (myOrg.tier === 1 || myOrg.tier === 2) && (
                <>
                  <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-6 shadow-sm">
                    <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50 mb-4">
                      Delegate Accreditation to Tier {(myOrg.tier ?? 0) + 1}
                    </h3>
                    <form onSubmit={handleDelegate} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-400 mb-1">Child Organisation</label>
                        <select
                          className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 px-3 py-2 text-sm bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100"
                          value={childOrgId}
                          onChange={(e) => setChildOrgId(e.target.value)}
                          required
                        >
                          <option value="">Select Tier {(myOrg.tier ?? 0) + 1} org...</option>
                          {eligibleChildren.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} ({c.org_type})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-400 mb-1">Permitted Types</label>
                        <div className="flex flex-wrap gap-2 pt-1">
                          {chain.effective_credential_types.map((t) => (
                            <CheckboxTile
                              key={t}
                              compact
                              checked={delegateTypes.includes(t)}
                              onChange={() =>
                                setDelegateTypes((prev) =>
                                  prev.includes(t)
                                    ? prev.filter((x) => x !== t)
                                    : [...prev, t]
                                )
                              }
                              label={t}
                            />
                          ))}
                        </div>
                      </div>
                      <div className="flex flex-col justify-between gap-2">
                        {myOrg.tier === 1 && (
                          <CheckboxTile
                            compact
                            checked={canDelegateChild}
                            onChange={() => setCanDelegateChild(!canDelegateChild)}
                            label="Allow delegation to Tier 3"
                          />
                        )}
                        {myOrg.tier === 2 && (
                          <CheckboxTile
                            compact
                            checked={coAttest}
                            onChange={() => setCoAttest(!coAttest)}
                            label="Require NGO co-attestation"
                          />
                        )}
                        <button
                          type="submit"
                          className="rounded-lg bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 px-4 py-2 text-sm font-semibold text-white"
                        >
                          Sign & Delegate
                        </button>
                      </div>
                    </form>
                  </div>

                  <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-6 shadow-sm">
                    <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50 mb-3">
                      Co-Attest Child Issuer Offer
                    </h3>
                    <form onSubmit={handleCoAttest} className="flex gap-3">
                      <input
                        className="flex-1 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100 px-3 py-2 text-sm"
                        value={coAttestOfferId}
                        onChange={(e) => setCoAttestOfferId(e.target.value)}
                        placeholder="Paste Tier 3 Credential Offer ID..."
                        required
                      />
                      <button
                        type="submit"
                        className="rounded-lg bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 px-4 py-2 text-sm font-semibold text-white"
                      >
                        Approve Co-Attestation
                      </button>
                    </form>
                  </div>
                </>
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
                          <td className="px-6 py-3">{dirNames[a.parent_org_id] ?? a.parent_org_id}</td>
                          <td className="px-6 py-3 font-medium">{dirNames[a.child_org_id] ?? a.child_org_id}</td>
                          <td className="px-6 py-3">Tier {a.accreditation_tier}</td>
                          <td className="px-6 py-3">{a.permitted_credential_types.join(", ")}</td>
                          <td className="px-6 py-3"><StatusBadge status={a.status} /></td>
                          <td className="px-6 py-3">
                            {a.status === "active" && a.parent_org_id === myOrg.id && (
                              <button
                                onClick={() => handleRevoke(a.id)}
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
            </div>
          )}

          {activeTab === "history" && (
            <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 dark:border-zinc-800 dark:border-zinc-800 flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
                  Issuance History ({issuances.length})
                </h3>
                <button
                  onClick={() => token && refreshDashboard(token)}
                  className="rounded-lg border border-slate-300 bg-white hover:bg-slate-50 dark:bg-zinc-950 dark:hover:bg-zinc-800/60 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-zinc-300"
                >
                  Refresh Status
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 dark:bg-zinc-950 dark:bg-zinc-950 text-xs uppercase text-slate-500 dark:text-zinc-400 dark:text-zinc-400">
                    <tr>
                      <th className="px-6 py-3">Offer ID</th>
                      <th className="px-6 py-3">Worker Ref</th>
                      <th className="px-6 py-3">Type</th>
                      <th className="px-6 py-3">Status</th>
                      <th className="px-6 py-3">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-zinc-800">
                    {issuances.map((item) => (
                      <tr key={item.id}>
                        <td className="px-6 py-3 font-mono text-xs">{item.id}</td>
                        <td className="px-6 py-3 font-medium">{item.worker_reference}</td>
                        <td className="px-6 py-3">{item.credential_type}</td>
                        <td className="px-6 py-3">
                          <div className="flex items-center gap-2">
                            <StatusBadge status={item.status} />
                            {item.credo_state && (
                              <span className="text-xs font-mono text-slate-500 dark:text-zinc-400">
                                ({item.credo_state})
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-3 flex items-center gap-2">
                          {item.status === "offered" && item.credo_exchange_id && (
                            <button
                              onClick={async () => {
                                if (!token) return;
                                try {
                                  await apiRequest(
                                    `/api/v1/credentials/offers/${item.id}/sync-credo`,
                                    { method: "POST" },
                                    token
                                  );
                                  await refreshDashboard(token);
                                } catch (err) {
                                  setError((err as Error).message);
                                }
                              }}
                              className="rounded-md bg-blue-600 hover:bg-blue-700 px-2.5 py-1 text-xs font-semibold text-white"
                            >
                              Sync Credo
                            </button>
                          )}
                          {item.status === "issued" && (
                            <button
                              onClick={() => handleRevokeCredential(item.id)}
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
          )}

          {activeTab === "staff" && (
            <div className="space-y-6">
              <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-6 shadow-sm">
                <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50 mb-4">
                  Add Staff Member
                </h3>
                <form onSubmit={handleAddStaff} className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <input
                    className="rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100 px-3 py-2 text-sm"
                    value={staffName}
                    onChange={(e) => setStaffName(e.target.value)}
                    placeholder="Full Name"
                    required
                  />
                  <input
                    type="email"
                    className="rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100 px-3 py-2 text-sm"
                    value={staffEmail}
                    onChange={(e) => setStaffEmail(e.target.value)}
                    placeholder="Email"
                    required
                  />
                  <input
                    type="password"
                    className="rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100 px-3 py-2 text-sm"
                    value={staffPassword}
                    onChange={(e) => setStaffPassword(e.target.value)}
                    placeholder="Temp Password (8+ chars)"
                    required
                    minLength={8}
                  />
                  <div className="flex gap-2">
                    <select
                      className="flex-1 rounded-lg border border-slate-300 dark:border-zinc-700 px-3 py-2 text-sm bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100"
                      value={staffRole}
                      onChange={(e) => setStaffRole(e.target.value)}
                    >
                      <option value="tier1_authority">Tier 1 Authority</option>
                      <option value="tier2_issuer">Tier 2 Issuer</option>
                      <option value="tier3_issuer">Tier 3 Issuer</option>
                    </select>
                    <button
                      type="submit"
                      className="rounded-lg bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 px-4 py-2 text-sm font-semibold text-white"
                    >
                      Add
                    </button>
                  </div>
                </form>
              </div>

              <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 shadow-sm overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 dark:border-zinc-800 dark:border-zinc-800">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
                    Organisation Staff ({staff.length})
                  </h3>
                </div>
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 dark:bg-zinc-950 dark:bg-zinc-950 text-xs uppercase text-slate-500 dark:text-zinc-400 dark:text-zinc-400">
                    <tr>
                      <th className="px-6 py-3">Name</th>
                      <th className="px-6 py-3">Email</th>
                      <th className="px-6 py-3">Role</th>
                      <th className="px-6 py-3">Active</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-zinc-800">
                    {staff.map((m) => (
                      <tr key={m.id}>
                        <td className="px-6 py-3 font-medium">{m.full_name}</td>
                        <td className="px-6 py-3 text-slate-600 dark:text-zinc-400">{m.email}</td>
                        <td className="px-6 py-3">{m.role}</td>
                        <td className="px-6 py-3">{m.is_active ? "Yes" : "No"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </SidebarShell>
  );
}
