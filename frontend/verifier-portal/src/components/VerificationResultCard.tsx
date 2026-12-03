import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  ShieldX,
  XCircle,
} from "lucide-react";

export interface VerificationResultData {
  outcome: string;
  reason: string | null;
  issuer_names?: string[];
  disclosed_attributes?: Record<string, unknown>;
  predicate_results?: {
    attribute: string;
    operator: string;
    threshold: number;
    satisfied: boolean;
  }[];
  mode?: "online" | "offline";
}

interface VerificationResultCardProps {
  isVerifying: boolean;
  result: VerificationResultData | null;
  mode: "online" | "offline";
}

const PIPELINE_STEPS = [
  "Validating request nonce & replay protection",
  "Verifying Ed25519 issuer cryptographic signature",
  "Resolving tiered trust chain to Root Authority",
  "Checking revocation status & bundle freshness",
  "Evaluating selective disclosure & predicate rules",
];

export function VerificationResultCard({
  isVerifying,
  result,
  mode,
}: VerificationResultCardProps) {
  const [activeStep, setActiveStep] = useState(0);

  useEffect(() => {
    if (!isVerifying) {
      setActiveStep(PIPELINE_STEPS.length);
      return;
    }
    setActiveStep(0);
    const interval = setInterval(() => {
      setActiveStep((prev) =>
        prev < PIPELINE_STEPS.length - 1 ? prev + 1 : prev
      );
    }, 280);
    return () => clearInterval(interval);
  }, [isVerifying]);

  if (!isVerifying && !result) return null;

  if (isVerifying) {
    return (
      <div className="mt-6 rounded-2xl border border-blue-200 dark:border-blue-800 bg-blue-50/60 dark:bg-blue-950/30 p-6 shadow-sm">
        <div className="flex items-center gap-3 mb-4">
          <Loader2 className="h-6 w-6 text-blue-600 dark:text-blue-400 animate-spin" />
          <div>
            <h4 className="text-base font-bold text-slate-900 dark:text-zinc-50">
              Running {mode === "offline" ? "Local Offline" : "Online"} Verification Pipeline...
            </h4>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              {mode === "offline"
                ? "Zero network requests — validating against local Root-Signed Trust Bundle"
                : "Validating proof, trust chain, and revocation status"}
            </p>
          </div>
        </div>
        <div className="space-y-2.5">
          {PIPELINE_STEPS.map((label, idx) => {
            const done = idx < activeStep;
            const current = idx === activeStep;
            return (
              <div
                key={label}
                className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition ${
                  done
                    ? "bg-white dark:bg-zinc-900 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                    : current
                    ? "bg-white dark:bg-zinc-900 text-blue-700 dark:text-blue-300 border border-blue-300 dark:border-blue-700 font-medium shadow-sm"
                    : "text-slate-400 dark:text-zinc-500"
                }`}
              >
                {done ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                ) : current ? (
                  <Loader2 className="h-4 w-4 text-indigo-600 animate-spin shrink-0" />
                ) : (
                  <span className="h-4 w-4 rounded-full border border-slate-300 shrink-0" />
                )}
                <span>{label}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (!result) return null;

  const isValid = result.outcome === "VALID";
  const isStale = result.outcome === "STALE";

  const wrapperClass = isValid
    ? "border-emerald-300 dark:border-emerald-800 bg-gradient-to-br from-emerald-50 to-white dark:from-emerald-950/40 dark:to-zinc-900"
    : isStale
    ? "border-amber-300 dark:border-amber-800 bg-gradient-to-br from-amber-50 to-white dark:from-amber-950/40 dark:to-zinc-900"
    : "border-rose-300 dark:border-rose-800 bg-gradient-to-br from-rose-50 to-white dark:from-rose-950/40 dark:to-zinc-900";

  const iconBoxClass = isValid
    ? "bg-emerald-600 text-white"
    : isStale
    ? "bg-amber-500 text-white"
    : "bg-rose-600 text-white";

  const titleClass = isValid
    ? "text-emerald-900 dark:text-emerald-300"
    : isStale
    ? "text-amber-900 dark:text-amber-300"
    : "text-rose-900 dark:text-rose-300";

  return (
    <div className={`mt-6 rounded-2xl border-2 p-6 shadow-sm ${wrapperClass}`}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-zinc-800 dark:border-zinc-800/80">
        <div className="flex items-center gap-4">
          <div
            className={`h-12 w-12 rounded-2xl flex items-center justify-center shrink-0 shadow-sm ${iconBoxClass}`}
          >
            {isValid ? (
              <ShieldCheck className="h-7 w-7" />
            ) : isStale ? (
              <AlertTriangle className="h-7 w-7" />
            ) : (
              <ShieldX className="h-7 w-7" />
            )}
          </div>
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              Verification Verdict ({mode === "offline" ? "Offline Local Bundle" : "Online"})
            </div>
            <h4 className={`text-2xl font-extrabold tracking-tight ${titleClass}`}>
              {result.outcome}
            </h4>
            <p className="text-sm text-slate-600 dark:text-zinc-400 mt-0.5">
              {result.reason ??
                "Cryptographic proof, issuer accreditation chain, revocation status, and policy checks passed."}
            </p>
          </div>
        </div>
      </div>

      {/* Step summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 mt-4">
        {PIPELINE_STEPS.map((label, idx) => {
          const stepFailed = !isValid && !isStale && idx === PIPELINE_STEPS.length - 1;
          return (
            <div
              key={label}
              className="flex items-center gap-2 rounded-lg bg-white/80 dark:bg-zinc-900/80 border border-slate-200 dark:border-zinc-800 px-3 py-2 text-xs text-slate-700 dark:text-zinc-300"
            >
              {stepFailed ? (
                <XCircle className="h-4 w-4 text-rose-600 shrink-0" />
              ) : isValid ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              ) : isStale && idx === 3 ? (
                <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-slate-400 shrink-0" />
              )}
              <span className="truncate">{label}</span>
            </div>
          );
        })}
      </div>

      {/* Issuers, Disclosed Claims, Predicates */}
      {(result.issuer_names?.length ||
        (result.predicate_results && result.predicate_results.length > 0) ||
        (result.disclosed_attributes &&
          Object.keys(result.disclosed_attributes).length > 0)) && (
        <div className="mt-4 pt-4 border-t border-slate-200 dark:border-zinc-800 dark:border-zinc-800/80 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          {result.issuer_names && result.issuer_names.length > 0 && (
            <div className="rounded-lg bg-white dark:bg-zinc-900 p-3 border border-slate-200 dark:border-zinc-800">
              <div className="font-semibold text-slate-500 dark:text-zinc-400 uppercase mb-1">
                Verified Issuers
              </div>
              <div className="font-medium text-slate-900 dark:text-zinc-50">
                {result.issuer_names.join(", ")}
              </div>
            </div>
          )}
          {result.disclosed_attributes &&
            Object.keys(result.disclosed_attributes).length > 0 && (
              <div className="rounded-lg bg-white dark:bg-zinc-900 p-3 border border-slate-200 dark:border-zinc-800">
                <div className="font-semibold text-slate-500 dark:text-zinc-400 uppercase mb-1">
                  Disclosed Attributes
                </div>
                {Object.entries(result.disclosed_attributes).map(([k, v]) => (
                  <div key={k} className="text-slate-800 dark:text-zinc-200">
                    <span className="font-medium">{k}:</span> {String(v)}
                  </div>
                ))}
              </div>
            )}
          {result.predicate_results && result.predicate_results.length > 0 && (
            <div className="rounded-lg bg-white dark:bg-zinc-900 p-3 border border-slate-200 dark:border-zinc-800">
              <div className="font-semibold text-slate-500 dark:text-zinc-400 uppercase mb-1">
                Predicates
              </div>
              {result.predicate_results.map((p) => (
                <div key={p.attribute} className="flex items-center gap-1.5 text-slate-800 dark:text-zinc-200">
                  {p.satisfied ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 text-rose-600" />
                  )}
                  <span>
                    {p.attribute} {p.operator} {p.threshold}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
