import { FormEvent, ReactNode } from "react";
import { ShieldCheck, Lock, Mail, User as UserIcon } from "lucide-react";
import { ThemeToggle } from "./ThemeToggle";

interface AuthSplitScreenProps {
  portalName: string;
  portalTagline: string;
  accentGradient?: string;
  accentButton?: string;
  highlights: string[];
  authMode: "login" | "register";
  onToggleMode: () => void;
  registerLabel: string;
  onSubmit: (e: FormEvent) => void;
  email: string;
  setEmail: (v: string) => void;
  password: string;
  setPassword: (v: string) => void;
  fullName: string;
  setFullName: (v: string) => void;
  extraRegisterFields?: ReactNode;
  error: string | null;
  backendOnline: boolean;
}

export function AuthSplitScreen({
  portalName,
  portalTagline,
  highlights,
  authMode,
  onToggleMode,
  registerLabel,
  onSubmit,
  email,
  setEmail,
  password,
  setPassword,
  fullName,
  setFullName,
  extraRegisterFields,
  error,
  backendOnline,
}: AuthSplitScreenProps) {
  return (
    <div className="min-h-screen grid lg:grid-cols-2 bg-slate-50 dark:bg-zinc-950 transition-colors">
      {/* Left branded panel: Classic Enterprise Zinc/Slate + Trust Blue */}
      <div className="hidden lg:flex flex-col justify-between p-12 text-white bg-zinc-950 border-r border-zinc-800">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-blue-600 flex items-center justify-center shadow-sm">
            <ShieldCheck className="h-6 w-6 text-white" />
          </div>
          <div>
            <div className="font-bold text-lg tracking-tight">DIDWORK</div>
            <div className="text-xs text-zinc-400">
              Offline-Verifiable SSI Platform
            </div>
          </div>
        </div>

        <div className="space-y-6 max-w-md">
          <span className="inline-flex items-center gap-2 rounded-full bg-zinc-900 px-3 py-1 text-xs font-medium border border-zinc-800 text-zinc-200">
            <span
              className={`h-2 w-2 rounded-full ${
                backendOnline ? "bg-emerald-400" : "bg-rose-400"
              }`}
            />
            Backend {backendOnline ? "Connected" : "Offline"}
          </span>
          <h1 className="text-3xl font-bold tracking-tight leading-tight text-white">
            {portalName}
          </h1>
          <p className="text-zinc-400 text-base leading-relaxed">
            {portalTagline}
          </p>
          <ul className="space-y-3 pt-2">
            {highlights.map((item) => (
              <li
                key={item}
                className="flex items-center gap-3 text-sm text-zinc-300"
              >
                <span className="h-5 w-5 rounded-full bg-blue-600/20 text-blue-400 border border-blue-500/30 flex items-center justify-center text-xs font-bold">
                  ✓
                </span>
                {item}
              </li>
            ))}
          </ul>
        </div>

        <div className="text-xs text-zinc-500">
          Hyperledger Credo • AnonCreds • Ed25519 Signed Trust Bundles
        </div>
      </div>

      {/* Right auth form */}
      <div className="relative flex flex-col justify-center items-center p-6 sm:p-12">
        <div className="absolute right-6 top-6">
          <ThemeToggle />
        </div>

        <div className="w-full max-w-md bg-white dark:bg-zinc-900 rounded-2xl shadow-sm border border-slate-200 dark:border-zinc-800 p-8">
          <div className="mb-6">
            <div className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400 mb-1">
              {portalName}
            </div>
            <h2 className="text-2xl font-bold text-slate-900 dark:text-zinc-50">
              {authMode === "login" ? "Welcome back" : registerLabel}
            </h2>
            <p className="text-sm text-slate-500 dark:text-zinc-400 mt-1">
              {authMode === "login"
                ? "Sign in to access your DIDWORK workspace."
                : "Create an account to get started."}
            </p>
          </div>

          {error && (
            <div className="mb-4 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <form onSubmit={onSubmit} className="space-y-4">
            {authMode === "register" && (
              <>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                    Full Name
                  </label>
                  <div className="relative">
                    <UserIcon className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
                    <input
                      className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Enter your full name"
                      required
                    />
                  </div>
                </div>
                {extraRegisterFields}
              </>
            )}

            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="email"
                  className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@organisation.org"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="password"
                  className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  required
                  minLength={8}
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full rounded-lg py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 transition"
            >
              {authMode === "login" ? "Sign In" : registerLabel}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-slate-100 dark:border-zinc-800 text-center">
            <button
              type="button"
              onClick={onToggleMode}
              className="text-sm font-medium text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
            >
              {authMode === "login"
                ? `Need an account? ${registerLabel}`
                : "Already have an account? Sign In"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
