import { FormEvent, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Hash,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  User,
  UserCheck,
} from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "../lib/gateway";
import { useMarketStore } from "../store/useMarketStore";
import { GaiBrandLogo } from "./GaiBrandLogo";
import { GaiLoginStormBackdrop } from "./GaiLoginStormBackdrop";

interface Props {
  onSuccess: () => void;
  onGoSemiAdmin: () => void;
  onGoAdmin: () => void;
}

export function LoginGate({ onSuccess, onGoSemiAdmin, onGoAdmin }: Props) {
  const [email, setEmail] = useState("");
  const [regNo, setRegNo] = useState("");
  const [fullName, setFullName] = useState("");
  const [loginCode, setLoginCode] = useState("");
  const [showCode, setShowCode] = useState(true);
  const [requestingCode, setRequestingCode] = useState(false);
  const [requestedBanner, setRequestedBanner] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const hydrateBootstrap = useMarketStore((s) => s.hydrateBootstrap);

  const handleRequestCode = async () => {
    setErrorMsg(null);
    setRequestedBanner(null);
    const cleanEmail = email.trim().toLowerCase();
    const cleanReg = regNo.trim().toUpperCase();
    if (!cleanEmail || !cleanEmail.endsWith("@vitbhopal.ac.in")) {
      const msg = "Enter your official university email ending with @vitbhopal.ac.in.";
      setErrorMsg(msg);
      toast.error(msg);
      return;
    }
    if (cleanReg.length < 4) {
      const msg = "Enter a valid Registration Number (min 4 characters).";
      setErrorMsg(msg);
      toast.error(msg);
      return;
    }

    setRequestingCode(true);
    try {
      const res = await apiFetch<{ message: string; has_active_code?: boolean }>("/api/v1/auth/request-code", {
        method: "POST",
        timeoutMs: 12000,
        body: JSON.stringify({
          email: cleanEmail,
          registration_no: cleanReg,
          full_name: fullName.trim() || undefined,
        }),
      });
      setRequestedBanner(res.message);
      toast.success("Verification request sent to Volunteer Desk!");
    } catch (err: any) {
      const msg = err?.message || "Unable to submit verification request";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setRequestingCode(false);
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!e.currentTarget.checkValidity()) {
      e.currentTarget.reportValidity();
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail.endsWith("@vitbhopal.ac.in")) {
      const msg = "Official university email (@vitbhopal.ac.in) is required.";
      setErrorMsg(msg);
      toast.error(msg);
      return;
    }

    setLoading(true);
    try {
      const loginRes = await apiFetch<any>("/api/v1/auth/login", {
        method: "POST",
        timeoutMs: 15000,
        body: JSON.stringify({
          email: cleanEmail,
          registration_no: regNo.trim(),
          login_code: loginCode.trim().toUpperCase(),
          full_name: fullName.trim() || undefined,
        }),
      });
      localStorage.setItem("genesis_token", loginRes.access_token);
      const bootstrap = await apiFetch<any>("/api/v1/bootstrap", { timeoutMs: 15000 });
      hydrateBootstrap(bootstrap);
      toast.success(`Welcome to Floor, ${loginRes.user.registration_no}`);
      onSuccess();
    } catch (err: any) {
      const msg = err?.message || "Unable to connect to exchange floor";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-[100dvh] w-full overflow-x-hidden bg-[#070809] text-[#F5F5F5] flex items-center justify-center px-4 py-6 sm:px-6 lg:px-10">
      <GaiLoginStormBackdrop />

      <div className="relative z-10 w-full max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_475px] items-center gap-7 sm:gap-10 lg:gap-12">
        {/* Left Hero Branding: G-Ai Logo + GENESIS 2026 Identity */}
        <section
          aria-label="GENESIS 2026 brand identity"
          className="flex flex-col items-center lg:items-start text-center lg:text-left"
        >
          <div className="relative inline-flex items-center justify-center mb-3 sm:mb-4 px-4 pt-3 pb-1">
            {/* Golden arched crest framing the stationary G-Ai emblem */}
            <svg
              viewBox="0 0 220 140"
              fill="none"
              aria-hidden="true"
              className="pointer-events-none absolute -inset-3 w-[calc(100%+24px)] h-[calc(100%+24px)]"
            >
              <defs>
                <linearGradient id="loginLogoArc" x1="15%" y1="90%" x2="85%" y2="10%">
                  <stop offset="0%" stopColor="#E5A900" stopOpacity="0" />
                  <stop offset="35%" stopColor="#FFC400" stopOpacity="0.82" />
                  <stop offset="70%" stopColor="#FFE36E" stopOpacity="0.95" />
                  <stop offset="100%" stopColor="#FFE36E" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path
                d="M 48 118 A 74 74 0 1 1 178 46"
                stroke="url(#loginLogoArc)"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </svg>

            <GaiBrandLogo size="hero" />
          </div>

          <h1 className="text-3xl sm:text-5xl lg:text-[50px] font-black italic tracking-tight leading-none">
            <span className="text-[#F5F5F5]">GENESIS </span>
            <span className="text-[#FFC400] drop-shadow-[0_0_16px_rgba(255,196,0,0.3)]">2026</span>
          </h1>

          <div className="mt-3 sm:mt-4 flex items-center gap-3 w-full max-w-sm lg:max-w-md justify-center lg:justify-start">
            <span className="h-px flex-1 max-w-[44px] bg-gradient-to-r from-transparent to-[#FFC400]/75" />
            <span className="text-[10px] sm:text-xs font-mono font-semibold tracking-[0.22em] uppercase text-[#F5F5F5]/85">
              VIRTUAL STOCK MARKET SIMULATION
            </span>
            <span className="h-px flex-1 max-w-[44px] bg-gradient-to-l from-transparent to-[#FFC400]/75" />
          </div>
        </section>

        {/* Right Side Expanded Credential Panel (475px desktop) */}
        <section
          aria-label="Trading account sign in"
          className="w-full max-w-[475px] mx-auto lg:mx-0 relative rounded-2xl bg-[#15181E]/[0.96] border border-[#FFC400]/45 p-5 sm:p-7 lg:p-8 shadow-[0_0_40px_rgba(255,196,0,0.12),0_20px_50px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,227,110,0.2)] overflow-hidden"
        >
          {/* Decorative corner golden trim highlights */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 w-16 h-1.5 bg-gradient-to-r from-[#FFE36E] via-[#FFC400] to-transparent opacity-80"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 right-0 w-24 h-1.5 bg-gradient-to-l from-[#FFE36E] via-[#FFC400] to-transparent opacity-80"
          />

          <div className="text-center mb-5 sm:mb-6">
            <h2 className="text-2xl sm:text-[26px] font-bold tracking-tight text-[#F5F5F5] leading-tight">
              Welcome to <span className="text-[#FFC400]">GENESIS</span>
            </h2>
            <p className="text-xs sm:text-sm text-[#A1A6B0] mt-1">
              Sign in to your trading account
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label
                htmlFor="student-email"
                className="block text-[11px] font-semibold uppercase tracking-wider text-[#A1A6B0] mb-1.5"
              >
                University Email
              </label>
              <div className="relative">
                <Mail
                  className="w-4 h-4 text-[#A1A6B0] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.75}
                />
                <input
                  id="student-email"
                  name="email"
                  type="email"
                  required
                  spellCheck={false}
                  autoComplete="username"
                  enterKeyHint="next"
                  placeholder="Enter your university email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-invalid={errorMsg ? "true" : "false"}
                  className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#101216]/95 border border-[#292D35] text-base sm:text-sm text-[#F5F5F5] placeholder-[#A1A6B0]/65 focus:outline-none focus:border-[#FFC400] focus:ring-1 focus:ring-[#FFC400]/35 transition-all"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="student-reg"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-[#A1A6B0] mb-1.5"
                >
                  Registration No
                </label>
                <div className="relative">
                  <Hash
                    className="w-4 h-4 text-[#A1A6B0] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={1.75}
                  />
                  <input
                    id="student-reg"
                    name="registration_no"
                    type="text"
                    required
                    minLength={4}
                    spellCheck={false}
                    autoCapitalize="characters"
                    enterKeyHint="next"
                    placeholder="25BCE10421"
                    value={regNo}
                    onChange={(e) => setRegNo(e.target.value.toUpperCase())}
                    className="w-full pl-9 pr-3 py-3 rounded-xl bg-[#101216]/95 border border-[#292D35] font-mono uppercase text-base sm:text-sm text-[#F5F5F5] placeholder:normal-case placeholder:font-sans placeholder-[#A1A6B0]/65 focus:outline-none focus:border-[#FFC400] focus:ring-1 focus:ring-[#FFC400]/35 transition-all"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="student-name"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-[#A1A6B0] mb-1.5"
                >
                  Full Name (Optional)
                </label>
                <div className="relative">
                  <User
                    className="w-4 h-4 text-[#A1A6B0] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={1.75}
                  />
                  <input
                    id="student-name"
                    name="full_name"
                    type="text"
                    maxLength={120}
                    enterKeyHint="next"
                    placeholder="Your full name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full pl-9 pr-3 py-3 rounded-xl bg-[#101216]/95 border border-[#292D35] text-base sm:text-sm text-[#F5F5F5] placeholder-[#A1A6B0]/65 focus:outline-none focus:border-[#FFC400] focus:ring-1 focus:ring-[#FFC400]/35 transition-all"
                  />
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={requestingCode}
              onClick={handleRequestCode}
              className="w-full py-2.5 rounded-xl border border-[#FFC400]/40 bg-[#FFC400]/10 hover:bg-[#FFC400]/18 disabled:opacity-60 text-[#FFE36E] font-semibold text-xs sm:text-sm tracking-wide flex items-center justify-center gap-2 transition-colors"
            >
              <KeyRound className="w-4 h-4" />
              {requestingCode ? "Sending Request to Volunteers..." : "Request Verification Code"}
            </button>

            {requestedBanner && (
              <div
                role="status"
                aria-live="polite"
                className="p-3 rounded-xl bg-[#12A88F]/12 border border-[#12A88F]/35 text-xs text-[#12A88F] flex items-start gap-2"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{requestedBanner}</span>
              </div>
            )}

            <div>
              <label
                htmlFor="student-code"
                className="block text-[11px] font-semibold uppercase tracking-wider text-[#A1A6B0] mb-1.5"
              >
                One-Time Verification Code
              </label>
              <div className="relative">
                <Lock
                  className="w-4 h-4 text-[#A1A6B0] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.75}
                />
                <input
                  id="student-code"
                  name="login_code"
                  type={showCode ? "text" : "password"}
                  required
                  minLength={4}
                  maxLength={20}
                  spellCheck={false}
                  autoCapitalize="characters"
                  autoComplete="one-time-code"
                  enterKeyHint="done"
                  placeholder="6-char code from volunteer"
                  value={loginCode}
                  onChange={(e) => setLoginCode(e.target.value.toUpperCase())}
                  className="w-full pl-10 pr-11 py-3 rounded-xl bg-[#101216]/95 border border-[#292D35] font-mono uppercase text-base sm:text-sm text-[#F5F5F5] placeholder:normal-case placeholder:font-sans placeholder:tracking-normal placeholder-[#A1A6B0]/65 focus:outline-none focus:border-[#FFC400] focus:ring-1 focus:ring-[#FFC400]/35 transition-all tracking-widest"
                />
                <button
                  type="button"
                  onClick={() => setShowCode((v) => !v)}
                  aria-label={showCode ? "Hide verification code" : "Show verification code"}
                  aria-pressed={!showCode}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-md text-[#A1A6B0] hover:text-[#FFC400] transition-colors"
                >
                  {showCode ? <Eye className="w-4 h-4" strokeWidth={1.75} /> : <EyeOff className="w-4 h-4" strokeWidth={1.75} />}
                </button>
              </div>
              <p className="mt-1.5 text-[11px] text-[#A1A6B0] leading-snug">
                Returning after signing out? Re-enter your check-in code or request a fresh one anytime.
              </p>
            </div>

            {errorMsg && (
              <div
                role="alert"
                aria-live="polite"
                className="p-3 rounded-xl bg-[#DC4C5A]/12 border border-[#DC4C5A]/35 text-xs text-[#DC4C5A]"
              >
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 rounded-xl bg-gradient-to-r from-[#FFC400] to-[#E5A900] hover:brightness-105 active:scale-[0.99] disabled:opacity-60 text-[#070809] font-bold text-sm sm:text-[15px] tracking-wide flex items-center justify-center gap-2 shadow-[0_6px_24px_rgba(255,196,0,0.22)] transition-all"
            >
              <span>{loading ? "Authenticating Wallet..." : "Enter Trading Floor"}</span>
              <ArrowRight className="w-4 h-4" strokeWidth={2.25} />
            </button>
          </form>

          <div className="mt-5 pt-4 border-t border-[#292D35] flex flex-wrap items-center justify-between gap-2 text-xs text-[#A1A6B0]">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#12A88F]" />
              <span>Port 443 Live</span>
            </div>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={onGoSemiAdmin}
                className="text-[#FFC400] hover:text-[#FFE36E] font-medium inline-flex items-center gap-1 underline underline-offset-4 transition-colors"
              >
                <UserCheck className="w-3.5 h-3.5" />
                Volunteer Desk
              </button>
              <button
                type="button"
                onClick={onGoAdmin}
                className="text-[#A1A6B0] hover:text-[#FFC400] underline underline-offset-4 transition-colors"
              >
                Admin Command Desk
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
