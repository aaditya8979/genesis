import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  LogOut,
  Moon,
  RefreshCw,
  Search,
  Sun,
  TrendingUp,
  UserCheck,
  UserPlus,
} from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "../lib/gateway";
import { toggleColorScheme, useResolvedTheme } from "../lib/theme";
import { useMarketStore } from "../store/useMarketStore";

interface Props {
  onOpenTerminal: () => void;
  onLogout: () => void;
}

interface QueueEntry {
  user_id: string;
  registration_no: string;
  email: string;
  full_name: string;
  verification_requested_at: string | null;
  has_active_code: boolean;
  issued_by: string | null;
  my_issued_code: string | null;
}

export function SemiAdminPortal({ onOpenTerminal, onLogout }: Props) {
  const theme = useResolvedTheme();
  const user = useMarketStore((s) => s.user);
  const checkinQueueNonce = useMarketStore((s) => s.checkinQueueNonce);
  const hydrateBootstrap = useMarketStore((s) => s.hydrateBootstrap);
  const setSemiAdminStatus = useMarketStore((s) => s.setSemiAdminStatus);
  const resetSession = useMarketStore((s) => s.resetSession);

  const [email, setEmail] = useState("");
  const [volunteerCode, setVolunteerCode] = useState("");
  const [authBusy, setAuthBusy] = useState(false);

  const [queue, setQueue] = useState<QueueEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loadingQueue, setLoadingQueue] = useState(false);

  // Manual student onboarding
  const [studEmail, setStudEmail] = useState("");
  const [studRegNo, setStudRegNo] = useState("");
  const [studName, setStudName] = useState("");
  const [issuingBusy, setIssuingBusy] = useState(false);
  const [latestIssued, setLatestIssued] = useState<{
    registration_no: string;
    email: string;
    login_code: string;
  } | null>(null);

  const hasToken = Boolean(localStorage.getItem("genesis_token"));
  const isActiveVolunteer = Boolean(hasToken && user?.is_semi_admin);

  const handleVolunteerPaused = useCallback(() => {
    setSemiAdminStatus(false);
    toast.warning("Volunteer access paused by Main Admin — switched to Participant Floor.", { duration: 7000 });
    onOpenTerminal();
  }, [setSemiAdminStatus, onOpenTerminal]);

  const fetchQueue = useCallback(async () => {
    if (!localStorage.getItem("genesis_token")) return;
    setLoadingQueue(true);
    try {
      const res = await apiFetch<{ queue: QueueEntry[] }>("/api/v1/semi-admin/queue");
      setQueue(res.queue || []);
    } catch (err: any) {
      if (err?.status === 403) {
        handleVolunteerPaused();
      }
    } finally {
      setLoadingQueue(false);
    }
  }, [handleVolunteerPaused]);

  useEffect(() => {
    if (!isActiveVolunteer) return;
    fetchQueue();
    const timer = window.setInterval(fetchQueue, 4000);
    return () => window.clearInterval(timer);
  }, [isActiveVolunteer, fetchQueue, checkinQueueNonce]);

  const handleVolunteerLogin = async (e: FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail.endsWith("@vitbhopal.ac.in")) {
      toast.error("Official volunteer email (@vitbhopal.ac.in) is required.");
      return;
    }
    setAuthBusy(true);
    try {
      const loginRes = await apiFetch<any>("/api/v1/auth/semi-admin-login", {
        method: "POST",
        timeoutMs: 15000,
        body: JSON.stringify({
          email: cleanEmail,
          volunteer_code: volunteerCode.trim().toUpperCase(),
        }),
      });
      localStorage.setItem("genesis_token", loginRes.access_token);
      const bootstrap = await apiFetch<any>("/api/v1/bootstrap", { timeoutMs: 15000 });
      hydrateBootstrap(bootstrap);
      toast.success(`Volunteer Desk unlocked for ${loginRes.user.registration_no}`);
    } catch (err: any) {
      toast.error(err?.message || "Invalid volunteer credentials or access paused");
    } finally {
      setAuthBusy(false);
    }
  };

  const issueCodeForStudent = async (targetEmail: string, targetRegNo: string, targetName?: string) => {
    const cleanEmail = targetEmail.trim().toLowerCase();
    const cleanReg = targetRegNo.trim().toUpperCase();
    if (!cleanEmail.endsWith("@vitbhopal.ac.in")) {
      toast.error("Student email must end with @vitbhopal.ac.in");
      return;
    }
    if (cleanReg.length < 3) {
      toast.error("Valid student Registration Number required");
      return;
    }
    setIssuingBusy(true);
    try {
      const res = await apiFetch<{
        registration_no: string;
        email: string;
        login_code: string;
      }>("/api/v1/semi-admin/issue-code", {
        method: "POST",
        body: JSON.stringify({
          email: cleanEmail,
          registration_no: cleanReg,
          full_name: targetName?.trim() || undefined,
        }),
      });
      setLatestIssued(res);
      toast.success(`Issued code ${res.login_code} for ${res.registration_no}`);
      setStudEmail("");
      setStudRegNo("");
      setStudName("");
      fetchQueue();
    } catch (err: any) {
      if (err?.status === 403 && String(err?.message || "").toLowerCase().includes("semi-admin")) {
        handleVolunteerPaused();
        return;
      }
      toast.error(err?.message || "Failed to issue verification code");
    } finally {
      setIssuingBusy(false);
    }
  };

  if (!isActiveVolunteer) {
    return (
      <div className="min-h-[100dvh] bg-[var(--tv-bg)] text-[var(--tv-text)] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-[var(--tv-surface)] border border-[var(--tv-border)] rounded-2xl p-6 shadow-2xl space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#2962FF]/15 border border-[#2962FF]/35 flex items-center justify-center text-[#2962FF]">
                <UserCheck className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-base font-bold text-[var(--tv-text)]">GENESIS Volunteer Desk</h1>
                <p className="text-xs text-[var(--tv-muted)]">Semi-Admin Check-In Onboarding</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => toggleColorScheme()}
              aria-label="Toggle theme"
              className="p-1.5 rounded-lg border border-[var(--tv-border)] hover:bg-[var(--tv-hover)] text-[var(--tv-muted)]"
            >
              {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>

          <p className="text-xs text-[var(--tv-muted)] leading-relaxed">
            Sign in with the official <span className="font-mono text-[var(--tv-text)]">@vitbhopal.ac.in</span> email and special volunteer verification code assigned by the Main Admin.
          </p>

          <form onSubmit={handleVolunteerLogin} className="space-y-3.5">
            <div>
              <label htmlFor="sa-email" className="block text-xs font-semibold uppercase tracking-wider text-[var(--tv-muted)] mb-1">
                Volunteer Email
              </label>
              <input
                id="sa-email"
                type="email"
                required
                placeholder="volunteer@vitbhopal.ac.in"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] text-sm text-[var(--tv-text)] focus:outline-none focus:border-[#2962FF]"
              />
            </div>

            <div>
              <label htmlFor="sa-code" className="block text-xs font-semibold uppercase tracking-wider text-[var(--tv-muted)] mb-1">
                Special Volunteer Code
              </label>
              <input
                id="sa-code"
                type="text"
                required
                minLength={4}
                placeholder="8-char volunteer pass"
                value={volunteerCode}
                onChange={(e) => setVolunteerCode(e.target.value.toUpperCase())}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono uppercase text-sm text-[var(--tv-text)] tracking-widest focus:outline-none focus:border-[#2962FF]"
              />
            </div>

            <button
              type="submit"
              disabled={authBusy}
              className="w-full py-2.5 rounded-lg bg-[#2962FF] hover:bg-[#1E53E5] disabled:opacity-60 text-white font-semibold text-sm transition-colors"
            >
              {authBusy ? "Verifying Volunteer Access..." : "Unlock Volunteer Desk"}
            </button>
          </form>

          <button
            type="button"
            onClick={onLogout}
            className="text-xs text-[var(--tv-muted)] hover:text-[var(--tv-text)] inline-flex items-center gap-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Participant Login
          </button>
        </div>
      </div>
    );
  }

  const filteredQueue = queue.filter((q) => {
    const s = searchQuery.trim().toLowerCase();
    if (!s) return true;
    return (
      q.registration_no.toLowerCase().includes(s) ||
      q.email.toLowerCase().includes(s) ||
      (q.full_name || "").toLowerCase().includes(s)
    );
  });
  const pendingCount = queue.filter((q) => !q.has_active_code).length;

  return (
    <div className="min-h-[100dvh] bg-[var(--tv-bg)] text-[var(--tv-text)] flex flex-col">
      <header className="h-12 px-4 bg-[var(--tv-surface)] border-b border-[var(--tv-border)] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-md bg-[#2962FF]/15 border border-[#2962FF]/40 flex items-center justify-center text-[#2962FF] shrink-0">
            <UserCheck className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-bold truncate">Volunteer Check-In Desk</div>
            <div className="text-[10px] text-[var(--tv-muted)] font-mono truncate">{user?.email}</div>
          </div>
          <span className="hidden sm:inline px-2 py-0.5 rounded bg-[#089981]/15 border border-[#089981]/30 text-[10px] font-mono font-semibold text-[#089981]">
            ACTIVE SEMI-ADMIN
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenTerminal}
            className="px-2.5 py-1 rounded bg-[#089981]/15 hover:bg-[#089981]/25 border border-[#089981]/35 text-[#089981] text-xs font-semibold flex items-center gap-1.5"
          >
            <TrendingUp className="w-3.5 h-3.5" /> My Trading Floor
          </button>
          <button
            type="button"
            onClick={fetchQueue}
            aria-label="Refresh queue"
            className="p-1.5 rounded hover:bg-[var(--tv-hover)] text-[var(--tv-muted)] hover:text-[var(--tv-text)]"
          >
            <RefreshCw className={`w-4 h-4 ${loadingQueue ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => toggleColorScheme()}
            aria-label="Toggle theme"
            className="p-1.5 rounded hover:bg-[var(--tv-hover)] text-[var(--tv-muted)] hover:text-[var(--tv-text)]"
          >
            {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => {
              void apiFetch("/api/v1/auth/logout", { method: "POST" }).catch(() => {});
              resetSession();
              toast.info("Signed out cleanly. You can log back in anytime with your check-in code or request a fresh one.");
              onLogout();
            }}
            title="Sign Out"
            className="p-1.5 rounded hover:bg-[var(--tv-hover)] text-[var(--tv-muted)] hover:text-[#F23645]"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      <main className="p-4 max-w-5xl w-full mx-auto space-y-4">
        {latestIssued && (
          <div className="p-4 rounded-xl bg-[#089981]/10 border border-[#089981]/40 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-[#089981] flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" /> One-Time Participant Code Issued
              </div>
              <div className="text-xs text-[var(--tv-text)] mt-1">
                Share this single-use code with <strong>{latestIssued.registration_no}</strong> ({latestIssued.email}):
              </div>
            </div>
            <div className="px-4 py-2 rounded-lg bg-[var(--tv-surface)] border border-[#089981]/50 font-mono text-xl font-bold tracking-[0.25em] text-[#089981] select-all">
              {latestIssued.login_code}
            </div>
          </div>
        )}

        <section className="bg-[var(--tv-surface)] border border-[var(--tv-border)] rounded-xl p-4 space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#2962FF] flex items-center gap-1.5">
            <UserPlus className="w-3.5 h-3.5" /> Direct Student Check-In &amp; Code Issue
          </h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void issueCodeForStudent(studEmail, studRegNo, studName);
            }}
            className="grid grid-cols-1 sm:grid-cols-4 gap-2.5"
          >
            <input
              type="email"
              required
              placeholder="student@vitbhopal.ac.in"
              value={studEmail}
              onChange={(e) => setStudEmail(e.target.value)}
              className="sm:col-span-2 px-3 py-2 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] text-xs text-[var(--tv-text)] focus:outline-none focus:border-[#2962FF]"
            />
            <input
              type="text"
              required
              minLength={3}
              placeholder="Reg No (e.g. 25BCE10421)"
              value={studRegNo}
              onChange={(e) => setStudRegNo(e.target.value.toUpperCase())}
              className="px-3 py-2 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono uppercase text-xs text-[var(--tv-text)] focus:outline-none focus:border-[#2962FF]"
            />
            <button
              type="submit"
              disabled={issuingBusy}
              className="py-2 px-3 rounded-lg bg-[#2962FF] hover:bg-[#1E53E5] disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <KeyRound className="w-3.5 h-3.5" />
              {issuingBusy ? "Issuing..." : "Issue 1-Time Code"}
            </button>
          </form>
        </section>

        <section className="bg-[var(--tv-surface)] border border-[var(--tv-border)] rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--tv-border)] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--tv-text)]">
                Live Verification Queue
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-[#F59E0B]/15 text-[#F59E0B] font-mono text-[10px] font-bold">
                {pendingCount} Waiting
              </span>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--tv-muted)]" />
              <input
                type="text"
                placeholder="Search reg no or email..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 pr-3 py-1.5 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] text-xs text-[var(--tv-text)] focus:outline-none focus:border-[#2962FF]"
              />
            </div>
          </div>

          <div className="overflow-auto max-h-[460px]">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--tv-bg)]/60 text-[10px] uppercase text-[var(--tv-muted)] border-b border-[var(--tv-border)]">
                <tr>
                  <th className="py-2.5 px-4">Reg No</th>
                  <th className="py-2.5 px-3">Student &amp; Email</th>
                  <th className="py-2.5 px-3">Status / My Issued Code</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--tv-border)]/60">
                {filteredQueue.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-xs text-[var(--tv-muted)]">
                      No participants currently waiting for check-in codes. Requests appear here automatically.
                    </td>
                  </tr>
                ) : (
                  filteredQueue.map((item) => (
                    <tr key={item.user_id} className="hover:bg-[var(--tv-hover)]/50">
                      <td className="py-2.5 px-4 font-mono font-bold text-[var(--tv-text)]">{item.registration_no}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-[var(--tv-text)]">{item.full_name || item.registration_no}</div>
                        <div className="text-[11px] text-[var(--tv-muted)]">{item.email}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        {item.has_active_code ? (
                          item.my_issued_code ? (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#089981]/15 text-[#089981] font-mono text-xs font-bold">
                              CODE: {item.my_issued_code}
                            </span>
                          ) : (
                            <span className="text-[11px] text-[var(--tv-muted)] font-mono">
                              Issued by {item.issued_by || "Admin"}
                            </span>
                          )
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-[#F59E0B]/15 text-[#F59E0B] font-mono text-[10px] font-semibold">
                            REQUESTING CODE
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          disabled={issuingBusy}
                          onClick={() => issueCodeForStudent(item.email, item.registration_no, item.full_name)}
                          className="px-2.5 py-1 rounded bg-[#2962FF]/15 hover:bg-[#2962FF]/25 border border-[#2962FF]/35 text-[#2962FF] font-semibold text-[11px]"
                        >
                          {item.has_active_code ? "Re-Issue Code" : "Approve & Issue"}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}

