import { useEffect, useState } from "react";
import { Toaster } from "sonner";
import { GaiBrandLogo } from "./components/GaiBrandLogo";
import { GaiEnergyBackdrop } from "./components/GaiEnergyBackdrop";
import { LoginGate } from "./components/LoginGate";
import { apiFetch } from "./lib/gateway";
import { useResolvedTheme } from "./lib/theme";
import { useMarketSocket } from "./lib/useMarketSocket";
import { AdminPortal } from "./pages/AdminPortal";
import { SemiAdminPortal } from "./pages/SemiAdminPortal";
import { TradingTerminal } from "./pages/TradingTerminal";
import { useMarketStore } from "./store/useMarketStore";

type AppRoute = "LOGIN" | "TERMINAL" | "SEMI_ADMIN" | "ADMIN";

export default function App() {
  const theme = useResolvedTheme();
  const [route, setRoute] = useState<AppRoute>(() => {
    if (window.location.pathname.startsWith("/admin")) return "ADMIN";
    if (window.location.pathname.startsWith("/volunteer")) return "SEMI_ADMIN";
    return localStorage.getItem("genesis_token") ? "TERMINAL" : "LOGIN";
  });
  const [hydrating, setHydrating] = useState(route === "TERMINAL");

  const user = useMarketStore((s) => s.user);
  const hydrateBootstrap = useMarketStore((s) => s.hydrateBootstrap);
  const sessionExpired = useMarketStore((s) => s.sessionExpired);

  const hasParticipantToken = Boolean(localStorage.getItem("genesis_token"));
  // Keep one persistent /ws/market socket live across Participant & Volunteer views so Admin pause/resume applies instantly
  useMarketSocket(hasParticipantToken && (route === "TERMINAL" || route === "SEMI_ADMIN"));

  useEffect(() => {
    if ((route === "TERMINAL" || route === "SEMI_ADMIN") && sessionExpired) {
      setHydrating(false);
      setRoute("LOGIN");
    }
  }, [route, sessionExpired]);

  // Instant no-refresh switch back to Normal Participant Trading Floor when Main Admin pauses Semi-Admin
  useEffect(() => {
    if (route === "SEMI_ADMIN" && user && user.is_semi_admin === false) {
      setRoute("TERMINAL");
    }
  }, [route, user]);

  useEffect(() => {
    if (route !== "TERMINAL" && route !== "SEMI_ADMIN") return;
    const token = localStorage.getItem("genesis_token");
    if (!token) {
      if (route === "TERMINAL") setRoute("LOGIN");
      setHydrating(false);
      return;
    }
    if (user) {
      setHydrating(false);
      return;
    }
    setHydrating(route === "TERMINAL");
    let cancelled = false;
    let retryTimer: number | undefined;

    const boot = () => {
      apiFetch<any>("/api/v1/bootstrap")
        .then((data) => {
          if (cancelled) return;
          hydrateBootstrap(data);
          setHydrating(false);
        })
        .catch((err: any) => {
          if (cancelled) return;
          if (err?.status === 401 || err?.status === 403) {
            localStorage.removeItem("genesis_token");
            if (route === "TERMINAL") setRoute("LOGIN");
            setHydrating(false);
            return;
          }
          retryTimer = window.setTimeout(boot, 2000);
        });
    };

    boot();
    return () => {
      cancelled = true;
      if (retryTimer) window.clearTimeout(retryTimer);
    };
  }, [route, user, hydrateBootstrap]);

  return (
    <>
      <Toaster theme={theme} position="bottom-left" richColors closeButton />
      {route === "ADMIN" ? (
        <AdminPortal
          onBackTerminal={() => setRoute(localStorage.getItem("genesis_token") ? "TERMINAL" : "LOGIN")}
        />
      ) : route === "SEMI_ADMIN" ? (
        <SemiAdminPortal
          onOpenTerminal={() => setRoute(localStorage.getItem("genesis_token") ? "TERMINAL" : "LOGIN")}
          onLogout={() => setRoute("LOGIN")}
        />
      ) : route === "LOGIN" ? (
        <LoginGate
          onSuccess={() => setRoute("TERMINAL")}
          onGoSemiAdmin={() => setRoute("SEMI_ADMIN")}
          onGoAdmin={() => setRoute("ADMIN")}
        />
      ) : hydrating ? (
        <div className="relative min-h-[100dvh] bg-[var(--tv-bg)] text-[var(--tv-text)] flex flex-col items-center justify-center gap-4 px-6 overflow-hidden">
          <GaiEnergyBackdrop />
          <div className="relative z-10 flex items-center gap-3">
            <GaiBrandLogo size="loader" />
            <div className="border-l border-[var(--tv-border)] pl-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold tracking-wider uppercase text-[var(--tv-text)]">
                  GENESIS
                </span>
                <span className="text-[10px] font-mono text-[var(--tv-yellow-warm)]">2026</span>
                <span className="gai-spinner ml-1" aria-hidden="true" />
              </div>
              <p className="text-xs font-mono text-[var(--tv-muted)] mt-0.5">
                Hydrating wallet &amp; live candles...
              </p>
            </div>
          </div>
          <div className="relative z-10 w-60 h-1 rounded-full overflow-hidden gai-skeleton-bar" aria-hidden="true" />
        </div>
      ) : (
        <TradingTerminal
          onLogout={() => setRoute("LOGIN")}
          onGoSemiAdmin={user?.is_semi_admin ? () => setRoute("SEMI_ADMIN") : undefined}
          onGoAdmin={() => setRoute("ADMIN")}
        />
      )}
    </>
  );
}
