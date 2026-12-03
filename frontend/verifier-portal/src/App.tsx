import { FormEvent, useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import jsQR from "jsqr";
import { apiRequest, DirectoryItem, HealthResponse, User } from "./api";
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

export default function App() {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem(TOKEN_KEY)
  );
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
  const [verifyResult, setVerifyResult] = useState<VerificationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");

  const [scanningCam, setScanningCam] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");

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
    if (!activeRequest) return;
    setError(null);
    try {
      const parsed = JSON.parse(presentationJson);
      const creds = Array.isArray(parsed) ? parsed : [parsed];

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
      const res = await apiRequest<VerificationResult>(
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

  const displayedPolicies = offlineMode
    ? offlineBundle?.payload.policies ?? []
    : policies;

  return (
    <div className="container">
      <header className="header">
        <div>
          <h2 style={{ margin: 0 }}>DIDWORK — Verifier Portal</h2>
          <small style={{ color: "#c7d2fe" }}>
            Configurable Policies, Online & Offline Credential Verification
          </small>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <span
            className={`badge ${health?.status === "ok" ? "badge-ok" : "badge-err"}`}
          >
            Backend: {health?.status === "ok" ? "Connected" : "Offline"}
          </span>
          <button
            className="secondary"
            onClick={() => setOfflineMode((prev) => !prev)}
          >
            Mode: {offlineMode ? "OFFLINE (Local Bundle)" : "ONLINE"}
          </button>
          {user && (
            <button className="secondary" onClick={logout}>
              Logout
            </button>
          )}
        </div>
      </header>

      {error && <div className="error-box">{error}</div>}

      {!user && !offlineMode ? (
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
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
              <div>
                <h3 style={{ margin: 0 }}>Local Signed Trust Bundle (Offline Provisioning)</h3>
                {offlineBundle ? (
                  <p style={{ margin: "6px 0 0", fontSize: 13, color: "#475569" }}>
                    Version <strong>v{offlineBundle.version}</strong> | Synced:{" "}
                    {new Date(offlineBundle.generated_at).toLocaleString()} | Root Sig:{" "}
                    <span className={`badge ${bundleAuthenticated ? "badge-ok" : "badge-err"}`}>
                      {bundleAuthenticated ? "AUTHENTICATED" : "UNTRUSTED"}
                    </span>
                  </p>
                ) : (
                  <p style={{ margin: "6px 0 0", fontSize: 13, color: "#475569" }}>
                    No bundle cached locally yet. Download while online to enable offline verification.
                  </p>
                )}
              </div>
              {token && (
                <button onClick={handleDownloadBundle}>
                  Sync Latest Trust Bundle
                </button>
              )}
            </div>
          </div>

          <div className="card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ margin: 0 }}>Verification Policies ({displayedPolicies.length})</h3>
              {!offlineMode && token && (
                <button className="secondary" onClick={handleBootstrapPolicies}>
                  Load Default Policies
                </button>
              )}
            </div>
            <form onSubmit={handleCreateRequest} style={{ marginTop: 14, display: "flex", gap: 10 }}>
              <select
                value={selectedPolicyId}
                onChange={(e) => setSelectedPolicyId(e.target.value)}
                required
                style={{ flex: 1, padding: "9px 12px", borderRadius: 8, border: "1px solid #cbd5e1" }}
              >
                <option value="">Select a verification policy...</option>
                {displayedPolicies.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.credential_type}, min Tier {p.min_issuer_tier})
                  </option>
                ))}
              </select>
              <button type="submit">Generate Proof Request QR</button>
            </form>
          </div>

          {activeRequest && (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>
                Active Proof Request ({offlineMode ? "OFFLINE" : "ONLINE"} — Nonce: {activeRequest.nonce.slice(0, 10)}...)
              </h3>
              <div style={{ display: "flex", gap: 20, flexWrap: "wrap", alignItems: "flex-start", marginBottom: 14 }}>
                <div style={{ background: "#ffffff", padding: 12, borderRadius: 12, border: "1px solid #cbd5e1", textAlign: "center" }}>
                  <QRCodeSVG value={JSON.stringify(activeRequest.qr_payload)} size={180} />
                  <div style={{ fontSize: 12, color: "#475569", marginTop: 6 }}>
                    Request QR Code
                  </div>
                </div>
                <pre
                  style={{
                    flex: 1,
                    minWidth: 260,
                    background: "#0f172a",
                    color: "#e2e8f0",
                    padding: 12,
                    borderRadius: 8,
                    fontSize: 11,
                    overflowX: "auto",
                    margin: 0,
                  }}
                >
                  {JSON.stringify(activeRequest.qr_payload, null, 2)}
                </pre>
              </div>

              <div style={{ marginBottom: 12, display: "flex", gap: 10 }}>
                {!scanningCam ? (
                  <button type="button" className="secondary" onClick={startWebcamScan}>
                    Scan Worker QR via Webcam
                  </button>
                ) : (
                  <button type="button" className="secondary" onClick={stopWebcamScan}>
                    Stop Camera
                  </button>
                )}
              </div>

              {scanningCam && (
                <div style={{ marginBottom: 12 }}>
                  <video ref={videoRef} style={{ width: 280, borderRadius: 8 }} muted />
                  <canvas ref={canvasRef} style={{ display: "none" }} />
                </div>
              )}

              <form onSubmit={handleVerify}>
                <div className="field">
                  <label>Presented Credentials JSON (paste signed credential preview or scan QR)</label>
                  <textarea
                    rows={5}
                    value={presentationJson}
                    onChange={(e) => setPresentationJson(e.target.value)}
                    style={{ fontFamily: "monospace", fontSize: 12, padding: 10, borderRadius: 8, border: "1px solid #cbd5e1" }}
                  />
                </div>
                <button type="submit">
                  {offlineMode ? "Verify Offline (Local Bundle)" : "Verify Presentation Online"}
                </button>
              </form>

              {verifyResult && (
                <div style={{ marginTop: 14, padding: 12, borderRadius: 8, background: "#f1f5f9" }}>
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

          {!offlineMode && (
            <>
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
        </>
      )}
    </div>
  );
}
