import { FormEvent, useEffect, useState } from "react";
import { KeyRound, Moon, ShieldCheck, Sun, TrendingUp, UserCheck, Zap } from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "../lib/gateway";
import { toggleColorScheme, useResolvedTheme } from "../lib/theme";
import { useMarketStore } from "../store/useMarketStore";

const HARDCODED_TEST_ACCESS_CODE = "DUMMY26";
const HARDCODED_DUMMY_EMAIL = "dummy@vitbhopal.ac.in";
const HARDCODED_DUMMY_REG_NO = "25DMY0000";

interface TestAccessInfo {
  open_test_enabled: boolean;
  test_code?: string | null;
  dummy_email?: string | null;
  dummy_reg_no?: string | null;
}

interface Props {
  onSuccess: () => void;
  onGoAdmin: () => void;
}

export function LoginGate({ onSuccess, onGoAdmin }: Props) {
  const theme = useResolvedTheme();
  const [email, setEmail] = useState("");
  const [regNo, setRegNo] = useState("");
  const [loginCode, setLoginCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [testAccess, setTestAccess] = useState<TestAccessInfo>({
    open_test_enabled: true,
    test_code: HARDCODED_TEST_ACCESS_CODE,
    dummy_email: HARDCODED_DUMMY_EMAIL,
    dummy_reg_no: HARDCODED_DUMMY_REG_NO,
  });
  const hydrateBootstrap = useMarketStore((s) => s.hydrateBootstrap);

  useEffect(() => {
    let active = true;
    apiFetch<TestAccessInfo>("/api/v1/auth/test-access", { timeoutMs: 6000 })
      .then((info) => {
        if (!active || !info) return;
        setTestAccess(info);
      })
      .catch(() => {
        // Fallback keeps hardcoded test banner visible if /auth/test-access is unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  const activeTestCode = testAccess.open_test_enabled
    ? (testAccess.test_code || HARDCODED_TEST_ACCESS_CODE).toUpperCase()
    : null;

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!e.currentTarget.checkValidity()) {
      e.currentTarget.reportValidity();
      return;
    }

    setLoading(true);
    try {
      const loginRes = await apiFetch<any>("/api/v1/auth/login", {
        method: "POST",
        timeoutMs: 15000,
        body: JSON.stringify({
          email: email.trim(),
          registration_no: regNo.trim(),
          login_code: loginCode.trim().toUpperCase(),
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
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-black/65"
      />
      <div className="relative z-10 w-full max-w-md bg-[var(--tv-surface)] border border-[var(--tv-border)] rounded-2xl p-5 sm:p-7 shadow-2xl">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#2962FF]/15 border border-[#2962FF]/35 flex items-center justify-center text-[#2962FF]">
              <TrendingUp className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-[var(--tv-text)]">GENESIS 2026</h1>
              <p className="text-xs text-[var(--tv-muted)] font-medium">VIT Bhopal Trading Terminal</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => toggleColorScheme()}
              aria-label="Toggle color theme"
              className="p-1.5 rounded-lg border border-[var(--tv-border)] hover:bg-[var(--tv-hover)] text-[var(--tv-muted)] hover:text-[var(--tv-text)] transition-colors"
            >
              {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <p className="text-sm text-[var(--tv-muted)] mb-4 leading-relaxed">
          {activeTestCode ? (
            <>
              Open testing floor active. Enter your details (or click Dummy Login below) with the temporary access code for a{" "}
              <span className="text-[var(--tv-text)] font-mono font-semibold">₹25,000.00</span> wallet.
            </>
          ) : (
            <>
              Sign in with your pre-registered university email, registration number, and single-use check-in code for your{" "}
              <span className="text-[var(--tv-text)] font-mono font-semibold">₹25,000.00</span> wallet.
            </>
          )}
        </p>

        {activeTestCode && (
          <div className="mb-5 p-3 rounded-xl bg-[#2962FF]/10 border border-[#2962FF]/35 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#2962FF]">
                <KeyRound className="w-3.5 h-3.5" />
                <span>Temp Test Access Code</span>
              </div>
              <span className="px-2 py-0.5 rounded bg-[var(--tv-bg)] border border-[#2962FF]/40 font-mono text-xs font-bold tracking-widest text-[var(--tv-text)] select-all">
                {activeTestCode}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => {
                  setLoginCode(activeTestCode);
                  setErrorMsg(null);
                }}
                className="px-2.5 py-1 rounded-md bg-[#2962FF]/15 hover:bg-[#2962FF]/25 border border-[#2962FF]/30 text-[11px] font-semibold text-[var(--tv-text)] transition-colors"
              >
                Apply {activeTestCode}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEmail(testAccess.dummy_email || HARDCODED_DUMMY_EMAIL);
                  setRegNo((testAccess.dummy_reg_no || HARDCODED_DUMMY_REG_NO).toUpperCase());
                  setLoginCode(activeTestCode);
                  setErrorMsg(null);
                }}
                className="px-2.5 py-1 rounded-md bg-[var(--tv-bg)] hover:bg-[var(--tv-hover)] border border-[var(--tv-border)] text-[11px] font-medium text-[var(--tv-text)] inline-flex items-center gap-1 transition-colors"
              >
                <UserCheck className="w-3 h-3 text-[#089981]" />
                Use Dummy Account
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="student-email"
              className="block text-xs font-semibold uppercase tracking-wider text-[var(--tv-muted)] mb-1.5"
            >
              University Email
            </label>
            <input
              id="student-email"
              name="email"
              type="email"
              required
              spellCheck={false}
              autoComplete="username"
              enterKeyHint="next"
              placeholder="name.regno@vitbhopal.ac.in"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={errorMsg ? "true" : "false"}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] text-base sm:text-sm text-[var(--tv-text)] placeholder-[var(--tv-muted)]/60 focus:outline-none focus:border-[#2962FF] transition-colors"
            />
            <span className="field-error text-xs text-[#F23645] mt-1">
              Enter a valid email address (e.g., student@vitbhopal.ac.in).
            </span>
          </div>

          <div>
            <label
              htmlFor="student-reg"
              className="block text-xs font-semibold uppercase tracking-wider text-[var(--tv-muted)] mb-1.5"
            >
              Registration Number
            </label>
            <input
              id="student-reg"
              name="registration_no"
              type="text"
              required
              minLength={4}
              spellCheck={false}
              autoCapitalize="characters"
              enterKeyHint="done"
              placeholder="25BCE10421"
              value={regNo}
              onChange={(e) => setRegNo(e.target.value.toUpperCase())}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono uppercase text-base sm:text-sm text-[var(--tv-text)] placeholder-[var(--tv-muted)]/60 focus:outline-none focus:border-[#2962FF] transition-colors"
            />
            <span className="field-error text-xs text-[#F23645] mt-1">
              Registration number must be at least 4 characters.
            </span>
          </div>

          <div>
            <label
              htmlFor="student-code"
              className="block text-xs font-semibold uppercase tracking-wider text-[var(--tv-muted)] mb-1.5"
            >
              One-Time Access Code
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
              placeholder={activeTestCode ? `Enter ${activeTestCode}` : "6-char code from check-in desk"}
              value={loginCode}
              onChange={(e) => setLoginCode(e.target.value.toUpperCase())}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono uppercase text-base sm:text-sm text-[var(--tv-text)] placeholder-[var(--tv-muted)]/60 focus:outline-none focus:border-[#2962FF] transition-colors tracking-widest"
            />
            <span className="field-error text-xs text-[#F23645] mt-1">
              Enter the single-use access code issued by the organizer desk.
            </span>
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

        <div className="mt-6 pt-5 border-t border-[var(--tv-border)] flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-xs text-[var(--tv-muted)]">
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#089981]" />
            <span>Port 443 Live · Instant Auto-Sync</span>
          </div>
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
  );
}
