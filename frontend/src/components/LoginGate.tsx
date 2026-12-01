import { FormEvent, useState } from "react";
import { CheckCircle2, KeyRound, Moon, ShieldCheck, Sun, TrendingUp, UserCheck, Zap } from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "../lib/gateway";
import { toggleColorScheme, useResolvedTheme } from "../lib/theme";
import { useMarketStore } from "../store/useMarketStore";

interface Props {
  onSuccess: () => void;
  onGoSemiAdmin: () => void;
  onGoAdmin: () => void;
}

export function LoginGate({ onSuccess, onGoSemiAdmin, onGoAdmin }: Props) {
  const theme = useResolvedTheme();
  const [email, setEmail] = useState("");
  const [regNo, setRegNo] = useState("");
  const [fullName, setFullName] = useState("");
  const [loginCode, setLoginCode] = useState("");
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
    <div className="relative min-h-[100dvh] w-full overflow-x-hidden bg-black text-[var(--tv-text)] flex flex-col justify-center items-center px-4 py-8">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: "url('/genesis-trading-bg.jpg')" }}
      />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-black/65" />

      <div className="relative z-10 w-full max-w-md bg-[var(--tv-surface)] border border-[var(--tv-border)] rounded-2xl p-5 sm:p-7 shadow-2xl">
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#2962FF]/15 border border-[#2962FF]/35 flex items-center justify-center text-[#2962FF]">
              <TrendingUp className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-[var(--tv-text)]">GENESIS 2026</h1>
              <p className="text-xs text-[var(--tv-muted)] font-medium">VIT Bhopal Trading Terminal</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => toggleColorScheme()}
            aria-label="Toggle color theme"
            className="p-1.5 rounded-lg border border-[var(--tv-border)] hover:bg-[var(--tv-hover)] text-[var(--tv-muted)] hover:text-[var(--tv-text)] transition-colors"
          >
            {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        <p className="text-xs sm:text-sm text-[var(--tv-muted)] mb-5 leading-relaxed">
          Enter your official <span className="font-mono text-[var(--tv-text)]">@vitbhopal.ac.in</span> email and registration number, click{" "}
          <span className="text-[var(--tv-text)] font-semibold">Request Verification Code</span>, and sign in with the unique code issued by your volunteer desk for a{" "}
          <span className="text-[var(--tv-text)] font-mono font-semibold">₹25,000.00</span> wallet. Returning after signing out? Re-enter your check-in code or request a fresh one anytime.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label
              htmlFor="student-email"
              className="block text-xs font-semibold uppercase tracking-wider text-[var(--tv-muted)] mb-1.5"
            >
              Official VIT Bhopal Email
            </label>
            <input
              id="student-email"
              name="email"
              type="email"
              required
              spellCheck={false}
              autoComplete="username"
              enterKeyHint="next"
              placeholder="name.25bce@vitbhopal.ac.in"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={errorMsg ? "true" : "false"}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] text-base sm:text-sm text-[var(--tv-text)] placeholder-[var(--tv-muted)]/60 focus:outline-none focus:border-[#2962FF] transition-colors"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="student-reg"
                className="block text-xs font-semibold uppercase tracking-wider text-[var(--tv-muted)] mb-1.5"
              >
                Registration No
              </label>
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
                className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono uppercase text-base sm:text-sm text-[var(--tv-text)] placeholder-[var(--tv-muted)]/60 focus:outline-none focus:border-[#2962FF] transition-colors"
              />
            </div>

            <div>
              <label
                htmlFor="student-name"
                className="block text-xs font-semibold uppercase tracking-wider text-[var(--tv-muted)] mb-1.5"
              >
                Full Name (Optional)
              </label>
              <input
                id="student-name"
                name="full_name"
                type="text"
                maxLength={120}
                enterKeyHint="next"
                placeholder="Your full name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] text-base sm:text-sm text-[var(--tv-text)] placeholder-[var(--tv-muted)]/60 focus:outline-none focus:border-[#2962FF] transition-colors"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={requestingCode}
            onClick={handleRequestCode}
            className="w-full py-2.5 rounded-lg border border-[#089981]/50 bg-[#089981]/10 hover:bg-[#089981]/20 disabled:opacity-60 text-[#089981] font-semibold text-xs sm:text-sm tracking-wide flex items-center justify-center gap-2 transition-colors"
          >
            <KeyRound className="w-4 h-4" />
            {requestingCode ? "Sending Request to Volunteers..." : "Request Verification Code"}
          </button>

          {requestedBanner && (
            <div
              role="status"
              aria-live="polite"
              className="p-3 rounded-lg bg-[#089981]/10 border border-[#089981]/35 text-xs text-[#089981] flex items-start gap-2"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{requestedBanner}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="student-code"
              className="block text-xs font-semibold uppercase tracking-wider text-[var(--tv-muted)] mb-1.5"
            >
              One-Time Verification Code
            </label>
            <input
              id="student-code"
              name="login_code"
              type="text"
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
              className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono uppercase text-base sm:text-sm text-[var(--tv-text)] placeholder-[var(--tv-muted)]/60 focus:outline-none focus:border-[#2962FF] transition-colors tracking-widest"
            />
          </div>

          {errorMsg && (
            <div
              role="alert"
              aria-live="polite"
              className="p-3 rounded-lg bg-[#F23645]/10 border border-[#F23645]/30 text-xs text-[#F23645]"
            >
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-lg bg-[#2962FF] hover:bg-[#1E53E5] active:scale-[0.99] disabled:opacity-60 text-white font-semibold text-sm tracking-wide flex items-center justify-center gap-2 transition-all"
          >
            <Zap className="w-4 h-4 fill-current" />
            {loading ? "Authenticating Wallet..." : "Enter Trading Floor"}
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-[var(--tv-border)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--tv-muted)]">
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#089981]" />
            <span>Port 443 Live</span>
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={onGoSemiAdmin}
              className="text-[#2962FF] hover:text-[#1E53E5] font-medium inline-flex items-center gap-1 underline underline-offset-4 transition-colors"
            >
              <UserCheck className="w-3.5 h-3.5" />
              Volunteer Desk
            </button>
            <button
              type="button"
              onClick={onGoAdmin}
              className="text-[var(--tv-muted)] hover:text-[var(--tv-text)] underline underline-offset-4 transition-colors"
            >
              Admin Command Desk
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
