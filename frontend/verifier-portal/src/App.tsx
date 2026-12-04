import { FormEvent, useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import jsQR from "jsqr";
import {
  Building2,
  Camera,
  CheckCircle2,
  History,
  PackageCheck,
  QrCode,
  ShieldAlert,
  Wifi,
  WifiOff,
} from "lucide-react";
import { apiRequest, DirectoryItem, HealthResponse, User } from "./api";
import { AuthSplitScreen } from "./components/AuthSplitScreen";
import { SidebarShell } from "./components/SidebarShell";
import {
  VerificationResultCard,
  VerificationResultData,
} from "./components/VerificationResultCard";
import {
  authenticateBundleInBrowser,
  BrowserTrustBundle,
  verifyOfflineInBrowser,
} from "./browserOfflineVerifier";

const TOKEN_KEY = "didwork_verifier_token";
const BUNDLE_KEY = "didwork_local_trust_bundle";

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
  credo_exchange_id?: string | null;
  credo_state?: string | null;
  qr_payload: Record<string, unknown>;
}

interface VerificationResult {
  outcome: string;
  reason: string | null;
  issuer_names?: string[];
}

interface HistoryItem {
  id: string;
  credential_type: string;
  outcome: string;
  reason: string | null;
  mode: string;
  verified_at: string;
}

function OutcomeBadge({ outcome }: { outcome: string }) {
  const styles =
    outcome === "VALID"
      ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
      : outcome === "STALE"
      ? "bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800"
      : "bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800";
  return (
    <span className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-bold ${styles}`}>
      {outcome}
    </span>
  );
}

export default function App() {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem(TOKEN_KEY)
  );
  const [activeTab, setActiveTab] = useState("verify");
  const [offlineBundle, setOfflineBundle] = useState<BrowserTrustBundle | null>(() => {
    const raw = localStorage.getItem(BUNDLE_KEY);
    return raw ? (JSON.parse(raw) as BrowserTrustBundle) : null;
  });
  const [bundleAuthenticated, setBundleAuthenticated] = useState<boolean>(false);
  const [offlineMode, setOfflineMode] = useState<boolean>(false);

  const [user, setUser] = useState<User | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [directory, setDirectory] = useState<DirectoryItem[]>([]);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [selectedPolicyId, setSelectedPolicyId] = useState("");
  const [activeRequest, setActiveRequest] = useState<ProofRequestRes | null>(null);
  const [presentationJson, setPresentationJson] = useState("[]");
  const [isVerifying, setIsVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<VerificationResultData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");

  const [scanningCam, setScanningCam] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");

  const [showCustomPolicy, setShowCustomPolicy] = useState(false);
  const [customPolicyName, setCustomPolicyName] = useState("");
  const [customCredType, setCustomCredType] = useState("work_history");
  const [customMinTier, setCustomMinTier] = useState("3");
  const [customCoAttest, setCustomCoAttest] = useState(false);
  const [customReqAttrs, setCustomReqAttrs] = useState("work_category");
  const [customPredAttr, setCustomPredAttr] = useState("");
  const [customPredOp, setCustomPredOp] = useState(">=");
  const [customPredVal, setCustomPredVal] = useState("12");
  const [customStaleBehavior, setCustomStaleBehavior] = useState("flag");
  const [useCredoRequest, setUseCredoRequest] = useState(false);
  const [bundleSyncMsg, setBundleSyncMsg] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<HealthResponse>("/health")
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  useEffect(() => {
    if (offlineBundle) {
      authenticateBundleInBrowser(offlineBundle).then(setBundleAuthenticated);
    } else {
      setBundleAuthenticated(false);
    }
  }, [offlineBundle]);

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

  async function handleDownloadBundle() {
    if (!token) return;
    setError(null);
    setBundleSyncMsg(null);
    try {
      const bundle = await apiRequest<BrowserTrustBundle>(
        "/api/v1/trust-bundles/latest",
        {},
        token
      );
      const valid = await authenticateBundleInBrowser(bundle);
      if (!valid) {
        throw new Error("Downloaded trust bundle failed root Ed25519 signature check!");
      }
      localStorage.setItem(BUNDLE_KEY, JSON.stringify(bundle));
      setOfflineBundle(bundle);
      setBundleAuthenticated(true);
      setBundleSyncMsg(`Synced Trust Bundle v${bundle.version} (${bundle.payload.organisations.length} organisations).`);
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

  async function handleCreateCustomPolicy(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setError(null);
    const required_attributes = customReqAttrs
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const required_predicates = customPredAttr.trim()
      ? [
          {
            attribute: customPredAttr.trim(),
            operator: customPredOp,
            value: Number(customPredVal || 0),
          },
        ]
      : [];
    try {
      const created = await apiRequest<Policy>(
        "/api/v1/policies",
        {
          method: "POST",
          body: JSON.stringify({
            name: customPolicyName.trim(),
            credential_type: customCredType,
            min_issuer_tier: Number(customMinTier),
            max_chain_depth: 3,
            co_attestation_required: customCoAttest,
            revocation_mechanism: "accumulator",
            max_bundle_age_hours: 168,
            stale_behavior: customStaleBehavior,
            required_attributes,
            required_predicates,
            accepted_issuer_categories: [],
          }),
        },
        token
      );
      setCustomPolicyName("");
      setShowCustomPolicy(false);
      await refreshAll(token);
      setSelectedPolicyId(created.id);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleCreateRequest(e: FormEvent) {
    e.preventDefault();
    if (!selectedPolicyId) return;
    setError(null);
    setVerifyResult(null);

    if (offlineMode && offlineBundle) {
      const pol = offlineBundle.payload.policies.find((p) => p.id === selectedPolicyId);
      if (!pol) {
        setError("Selected policy not found in offline bundle");
        return;
      }
      const nonce = crypto.randomUUID();
      setActiveRequest({
        id: `offline-${nonce}`,
        nonce,
        credential_type: pol.credential_type,
        qr_payload: {
          type: "didwork/proof-request/v1",
          mode: "offline",
          policyId: pol.id,
          credentialType: pol.credential_type,
          requestedAttributes: pol.required_attributes,
          requestedPredicates: pol.required_predicates,
          nonce,
          expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
        },
      });
      return;
    }

    if (!token) return;
    try {
      const req = await apiRequest<ProofRequestRes>(
        "/api/v1/verification/requests",
        {
          method: "POST",
          body: JSON.stringify({
            policy_id: selectedPolicyId,
            create_credo_request: useCredoRequest,
          }),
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
    if (!activeRequest) return;
    setError(null);
    setVerifyResult(null);
    setIsVerifying(true);
    try {
      const parsed = JSON.parse(presentationJson);
      const creds = Array.isArray(parsed) ? parsed : [parsed];

      // Allow the step-by-step verification animation to visibly progress
      await new Promise((r) => setTimeout(r, 1500));

      if (offlineMode) {
        if (!offlineBundle) {
          throw new Error("Download a Signed Trust Bundle before offline verification");
        }
        const res = await verifyOfflineInBrowser({
          bundle: offlineBundle,
          policyId: selectedPolicyId,
          credentials: creds,
        });
        setVerifyResult({
          outcome: res.outcome,
          reason: res.reason,
          issuer_names: res.issuerNames,
        });
        return;
      }

      if (!token) return;
      const res = await apiRequest<VerificationResultData>(
        "/api/v1/verification/verify",
        {
          method: "POST",
          body: JSON.stringify({
            proof_request_id: activeRequest.id,
            nonce: activeRequest.nonce,
            credentials: creds,
          }),
        },
        token
      );
      setVerifyResult(res);
      await refreshAll(token);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setIsVerifying(false);
    }
  }

  async function startWebcamScan() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      setScanningCam(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play();
          requestAnimationFrame(scanFrameLoop);
        }
      }, 100);
    } catch (err) {
      setError(`Camera unavailable: ${(err as Error).message}`);
    }
  }

  function stopWebcamScan() {
    const stream = videoRef.current?.srcObject as MediaStream | null;
    stream?.getTracks().forEach((t) => t.stop());
    setScanningCam(false);
  }

  function scanFrameLoop() {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.readyState !== video.HAVE_ENOUGH_DATA) {
      if (video?.srcObject) requestAnimationFrame(scanFrameLoop);
      return;
    }
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imgData.data, imgData.width, imgData.height);
      if (code?.data) {
        setPresentationJson(code.data);
        stopWebcamScan();
        return;
      }
    }
    if (video.srcObject) requestAnimationFrame(scanFrameLoop);
  }

  function logout() {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
  }

  if (!user && !offlineMode) {
    return (
      <AuthSplitScreen
        portalName="Verifier Portal"
        portalTagline="Verify worker credentials online or 100% offline using root-authenticated trust bundles, selective disclosure, and predicates."
        accentGradient="bg-gradient-to-br from-violet-950 via-indigo-900 to-slate-900"
        accentButton="bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600"
        highlights={[
          "Policy-driven verification (min tier, co-attestation, staleness)",
          "Single-use 256-bit nonce replay protection",
          "Browser-native Ed25519 offline verification (zero backend calls)",
          "Built-in webcam QR scanner & Proof Request QR generator",
        ]}
        authMode={authMode}
        onToggleMode={() =>
          setAuthMode(authMode === "login" ? "register" : "login")
        }
        registerLabel="Register Verifier Account"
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

  const displayedPolicies = offlineMode
    ? offlineBundle?.payload.policies ?? []
    : policies;

  const navItems = [
    { id: "verify", label: "Verify Credentials", icon: <QrCode className="h-4 w-4" /> },
    { id: "bundle", label: "Offline Trust Bundle", icon: <PackageCheck className="h-4 w-4" />, badge: offlineBundle ? `v${offlineBundle.version}` : "None" },
    { id: "history", label: "Verification History", icon: <History className="h-4 w-4" />, badge: history.length },
    { id: "directory", label: "Trusted Directory", icon: <Building2 className="h-4 w-4" />, badge: directory.length },
  ];

  return (
    <SidebarShell
      portalTitle="Verifier Portal"
      portalSubtitle="Configurable Policies, Online & Offline Credential Verification"
      brandColorClass="bg-blue-600"
      navItems={navItems}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      userEmail={user?.email ?? "Offline Verifier"}
      userRole={offlineMode ? "OFFLINE MODE" : user?.role ?? "verifier"}
      onLogout={logout}
      backendOnline={health?.status === "ok"}
      headerRight={
        <button
          type="button"
          onClick={() => setOfflineMode((prev) => !prev)}
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold border transition ${
            offlineMode
              ? "bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800"
              : "bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200 border-slate-200 dark:border-zinc-700 hover:bg-slate-200 dark:hover:bg-zinc-700"
          }`}
        >
          {offlineMode ? <WifiOff className="h-3.5 w-3.5" /> : <Wifi className="h-3.5 w-3.5" />}
          {offlineMode ? "Offline Mode" : "Online Mode"}
        </button>
      }
    >
      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-700 flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-5 shadow-sm">
          <div className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Verification Mode</div>
          <div className="mt-2 text-xl font-bold text-slate-900 dark:text-zinc-50">
            {offlineMode ? "Offline (Local Bundle)" : "Online (Live API)"}
          </div>
        </div>
        <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-5 shadow-sm">
          <div className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Cached Trust Bundle</div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-xl font-bold text-slate-900 dark:text-zinc-50">
              {offlineBundle ? `v${offlineBundle.version}` : "Not Synced"}
            </span>
            <CheckCircle2 className={`h-5 w-5 ${bundleAuthenticated ? "text-emerald-600" : "text-slate-300"}`} />
          </div>
        </div>
        <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-5 shadow-sm">
          <div className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Active Policies</div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-zinc-50">{displayedPolicies.length}</div>
        </div>
      </div>

      {activeTab === "verify" && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
                1. Select Verification Policy ({displayedPolicies.length})
              </h3>
              {!offlineMode && token && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCustomPolicy(!showCustomPolicy)}
                    className="rounded-lg bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    {showCustomPolicy ? "Close Custom Policy" : "+ Create Custom Policy"}
                  </button>
                  <button
                    onClick={handleBootstrapPolicies}
                    className="rounded-lg border border-slate-300 bg-white hover:bg-slate-50 dark:bg-zinc-950 dark:hover:bg-zinc-800/60 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-zinc-300"
                  >
                    Load Default Policies
                  </button>
                </div>
              )}
            </div>
            {!offlineMode && showCustomPolicy && (
              <form onSubmit={handleCreateCustomPolicy} className="mb-4 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-3">
                  <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1">Policy Name</label>
                  <input
                    className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-slate-900 dark:text-zinc-100"
                    placeholder="e.g. Site Mason 12m+"
                    value={customPolicyName}
                    onChange={(e) => setCustomPolicyName(e.target.value)}
                    required
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1">Credential Type</label>
                  <select
                    className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-slate-900 dark:text-zinc-100"
                    value={customCredType}
                    onChange={(e) => setCustomCredType(e.target.value)}
                  >
                    <option value="identity">identity</option>
                    <option value="work_history">work_history</option>
                    <option value="skill">skill</option>
                    <option value="welfare_eligibility">welfare_eligibility</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1">Max Issuer Tier</label>
                  <select
                    className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-slate-900 dark:text-zinc-100"
                    value={customMinTier}
                    onChange={(e) => setCustomMinTier(e.target.value)}
                  >
                    <option value="1">Tier 1 Only</option>
                    <option value="2">Up to Tier 2</option>
                    <option value="3">Up to Tier 3</option>
                  </select>
                </div>
                <div className="md:col-span-3">
                  <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1">Required Attributes (csv)</label>
                  <input
                    className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-slate-900 dark:text-zinc-100"
                    value={customReqAttrs}
                    onChange={(e) => setCustomReqAttrs(e.target.value)}
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1">Stale Policy</label>
                  <select
                    className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-slate-900 dark:text-zinc-100"
                    value={customStaleBehavior}
                    onChange={(e) => setCustomStaleBehavior(e.target.value)}
                  >
                    <option value="reject">reject</option>
                    <option value="flag">flag</option>
                    <option value="accept">accept</option>
                  </select>
                </div>
                <div className="md:col-span-4">
                  <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1">Optional Predicate Attribute</label>
                  <input
                    className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-slate-900 dark:text-zinc-100"
                    placeholder="e.g. months_of_experience (leave blank for none)"
                    value={customPredAttr}
                    onChange={(e) => setCustomPredAttr(e.target.value)}
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1">Operator</label>
                  <select
                    className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-slate-900 dark:text-zinc-100"
                    value={customPredOp}
                    onChange={(e) => setCustomPredOp(e.target.value)}
                  >
                    <option value=">=">&gt;=</option>
                    <option value=">">&gt;</option>
                    <option value="<=">&lt;=</option>
                    <option value="<">&lt;</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1">Threshold</label>
                  <input
                    type="number"
                    className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-slate-900 dark:text-zinc-100"
                    value={customPredVal}
                    onChange={(e) => setCustomPredVal(e.target.value)}
                  />
                </div>
                <div className="md:col-span-2 flex items-center gap-2 text-xs text-slate-700 dark:text-zinc-300 pb-2">
                  <input
                    type="checkbox"
                    checked={customCoAttest}
                    onChange={(e) => setCustomCoAttest(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>Require Co-Attest</span>
                </div>
                <div className="md:col-span-2">
                  <button
                    type="submit"
                    className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-2 text-sm font-semibold text-white"
                  >
                    Save Policy
                  </button>
                </div>
              </form>
            )}
            <form onSubmit={handleCreateRequest} className="flex flex-col sm:flex-row gap-3">
              <select
                className="flex-1 rounded-lg border border-slate-300 dark:border-zinc-700 px-3 py-2 text-sm bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100"
                value={selectedPolicyId}
                onChange={(e) => setSelectedPolicyId(e.target.value)}
                required
              >
                <option value="">Select a verification policy...</option>
                {displayedPolicies.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.credential_type}, min Tier {p.min_issuer_tier})
                  </option>
                ))}
              </select>
              {!offlineMode && (
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-zinc-300 px-2">
                  <input
                    type="checkbox"
                    checked={useCredoRequest}
                    onChange={(e) => setUseCredoRequest(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>Credo DIDComm</span>
                </label>
              )}
              <button
                type="submit"
                className="rounded-lg bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 px-5 py-2 text-sm font-semibold text-white"
              >
                Generate Proof Request QR
              </button>
            </form>
          </div>

          {activeRequest && (
            <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-6 shadow-sm space-y-5">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
                  2. Active Proof Request ({offlineMode ? "OFFLINE" : "ONLINE"})
                </h3>
                <span className="font-mono text-xs text-slate-500 dark:text-zinc-400">
                  Nonce: {activeRequest.nonce.slice(0, 14)}...
                </span>
              </div>

              <div className="flex flex-wrap gap-6 items-start">
                <div className="bg-white p-4 rounded-xl border border-slate-200 dark:border-zinc-800 shadow-sm text-center">
                  {(() => {
                    const shortUrl =
                      typeof activeRequest.qr_payload.short_invitation_url === "string"
                        ? activeRequest.qr_payload.short_invitation_url
                        : null;
                    if (shortUrl) {
                      return <QRCodeSVG value={shortUrl} size={180} level="L" />;
                    }
                    const qrCopy = { ...activeRequest.qr_payload };
                    if (
                      typeof qrCopy.didcomm_invitation_url === "string" &&
                      JSON.stringify(qrCopy).length > 1800
                    ) {
                      delete qrCopy.didcomm_invitation_url;
                    }
                    const qrVal = JSON.stringify(qrCopy);
                    return qrVal.length <= 2000 ? (
                      <QRCodeSVG value={qrVal} size={180} level="L" />
                    ) : (
                      <div className="w-[180px] h-[180px] flex items-center justify-center rounded-lg bg-slate-100 text-xs text-slate-600 p-3">
                        Request QR too large ({qrVal.length} chars); use JSON payload.
                      </div>
                    );
                  })()}
                  <div className="text-xs text-slate-500 dark:text-zinc-400 mt-2 font-medium">
                    Request QR Code
                  </div>
                </div>
                <pre className="flex-1 min-w-[260px] rounded-xl bg-slate-950 text-slate-100 p-4 text-xs overflow-x-auto max-h-52">
                  {JSON.stringify(activeRequest.qr_payload, null, 2)}
                </pre>
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-zinc-800 dark:border-zinc-800">
                <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
                  <span className="text-sm font-semibold text-slate-800 dark:text-zinc-200">
                    3. Verify Worker Presentation
                  </span>
                  <div className="flex items-center gap-2">
                    {!offlineMode && token && activeRequest.credo_exchange_id && (
                      <button
                        type="button"
                        onClick={async () => {
                          setError(null);
                          setIsVerifying(true);
                          try {
                            const res = await apiRequest<VerificationResultData>(
                              `/api/v1/verification/requests/${activeRequest.id}/sync-credo`,
                              { method: "POST" },
                              token
                            );
                            setVerifyResult(res);
                            await refreshAll(token);
                          } catch (err) {
                            setError((err as Error).message);
                          } finally {
                            setIsVerifying(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Sync Credo Proof
                      </button>
                    )}
                    {!scanningCam ? (
                    <button
                      type="button"
                      onClick={startWebcamScan}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 dark:bg-zinc-950 dark:hover:bg-zinc-800/60 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-zinc-300"
                    >
                      <Camera className="h-3.5 w-3.5" />
                      Scan Worker QR via Webcam
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopWebcamScan}
                      className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      Stop Camera
                    </button>
                  )}
                  </div>
                </div>

                {scanningCam && (
                  <div className="mb-4">
                    <video ref={videoRef} className="w-72 rounded-xl border border-slate-300" muted />
                    <canvas ref={canvasRef} className="hidden" />
                  </div>
                )}

                <form onSubmit={handleVerify} className="space-y-3">
                  <textarea
                    rows={5}
                    className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 dark:text-zinc-100 p-3 font-mono text-xs"
                    value={presentationJson}
                    onChange={(e) => setPresentationJson(e.target.value)}
                    placeholder="Paste signed credential JSON or scan via webcam..."
                  />
                  <button
                    type="submit"
                    disabled={isVerifying}
                    className="rounded-lg bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 disabled:opacity-60 px-5 py-2.5 text-sm font-semibold text-white"
                  >
                    {isVerifying
                      ? "Verifying..."
                      : offlineMode
                      ? "Verify Offline (Local Bundle)"
                      : "Verify Presentation Online"}
                  </button>
                </form>

                <VerificationResultCard
                  isVerifying={isVerifying}
                  result={verifyResult}
                  mode={offlineMode ? "offline" : "online"}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === "bundle" && (
        <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 p-6 shadow-sm flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
              Local Signed Trust Bundle (Offline Provisioning)
            </h3>
            {offlineBundle ? (
              <div className="mt-2 space-y-1 text-sm text-slate-600 dark:text-zinc-400">
                <div>
                  Version: <strong>v{offlineBundle.version}</strong> • Synced:{" "}
                  {new Date(offlineBundle.generated_at).toLocaleString()}
                </div>
                <div className="flex items-center gap-2">
                  Root Ed25519 Signature:{" "}
                  <OutcomeBadge outcome={bundleAuthenticated ? "VALID" : "INVALID"} />
                </div>
              </div>
            ) : (
              <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">
                No trust bundle cached locally yet. Sync while online to verify credentials offline.
              </p>
            )}
          </div>
          {token && (
            <div className="flex flex-col items-end gap-2">
              <button
                onClick={handleDownloadBundle}
                className="rounded-lg bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 px-4 py-2 text-sm font-semibold text-white"
              >
                Sync Latest Trust Bundle
              </button>
              {bundleSyncMsg && (
                <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  {bundleSyncMsg}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {activeTab === "history" && (
        <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-zinc-800 dark:border-zinc-800">
            <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
              Verification History ({history.length})
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-zinc-950 dark:bg-zinc-950 text-xs uppercase text-slate-500 dark:text-zinc-400 dark:text-zinc-400">
                <tr>
                  <th className="px-6 py-3">Credential Type</th>
                  <th className="px-6 py-3">Mode</th>
                  <th className="px-6 py-3">Outcome</th>
                  <th className="px-6 py-3">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-zinc-800">
                {history.map((h) => (
                  <tr key={h.id}>
                    <td className="px-6 py-3 font-medium">{h.credential_type}</td>
                    <td className="px-6 py-3 text-slate-600 dark:text-zinc-400">{h.mode}</td>
                    <td className="px-6 py-3"><OutcomeBadge outcome={h.outcome} /></td>
                    <td className="px-6 py-3 text-slate-600 dark:text-zinc-400">{h.reason ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === "directory" && (
        <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 dark:border-zinc-800 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-zinc-800 dark:border-zinc-800">
            <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
              Approved Trusted Organisations ({directory.length})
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
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-zinc-800">
                {directory.map((org) => (
                  <tr key={org.id}>
                    <td className="px-6 py-3 font-medium">{org.name}</td>
                    <td className="px-6 py-3 text-slate-600 dark:text-zinc-400">{org.org_type}</td>
                    <td className="px-6 py-3">{org.tier !== null ? `Tier ${org.tier}` : "-"}</td>
                    <td className="px-6 py-3">
                      <OutcomeBadge outcome={org.status === "approved" ? "VALID" : "INVALID"} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </SidebarShell>
  );
}
