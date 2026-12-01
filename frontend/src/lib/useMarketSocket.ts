import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { apiFetch, formatSignedInr, getActiveHttpBase, getActiveWsUrl, rotateGateway } from "./gateway";
import { flushCandleRingCache, getCandleSyncTimestamp, useMarketStore } from "../store/useMarketStore";

export function useMarketSocket(enabled: boolean) {
  const wsRef = useRef<WebSocket | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const heartbeatRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const openTimeoutRef = useRef<number | null>(null);
  const failedWsCountRef = useRef<number>(0);
  const isPollingRef = useRef<boolean>(false);
  const hadOpenedWsRef = useRef<boolean>(false);
  const lastAccountEventSeqRef = useRef<number>(-1);
  const pollCycleRef = useRef<number>(0);
  const backfillInFlightRef = useRef<boolean>(false);
  const lastBackfillTsRef = useRef<number>(0);

  const hydrateBootstrap = useMarketStore((s) => s.hydrateBootstrap);
  const applyTickPayload = useMarketStore((s) => s.applyTickPayload);
  const mergeBackfillCandles = useMarketStore((s) => s.mergeBackfillCandles);
  const applyPortfolioUpdate = useMarketStore((s) => s.applyPortfolioUpdate);
  const setFrozenStatus = useMarketStore((s) => s.setFrozenStatus);
  const setSemiAdminStatus = useMarketStore((s) => s.setSemiAdminStatus);
  const bumpCheckinQueue = useMarketStore((s) => s.bumpCheckinQueue);
  const setConnectionMode = useMarketStore((s) => s.setConnectionMode);
  const resetSession = useMarketStore((s) => s.resetSession);

  useEffect(() => {
    if (!enabled) return;

    let disposed = false;

    const clearTimers = () => {
      if (heartbeatRef.current) window.clearInterval(heartbeatRef.current);
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      if (openTimeoutRef.current) window.clearTimeout(openTimeoutRef.current);
      heartbeatRef.current = null;
      pollTimerRef.current = null;
      reconnectTimerRef.current = null;
      openTimeoutRef.current = null;
    };

    const handleSessionExpired = (detail?: string) => {
      if (disposed) return;
      disposed = true;
      isPollingRef.current = false;
      clearTimers();
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
      resetSession(true);
      toast.error(detail || "Session expired — please sign in again.", { duration: 7000 });
    };

    const refreshPortfolioOnly = async () => {
      if (disposed) return;
      try {
        const pf = await apiFetch<any>("/api/v1/portfolio/me");
        if (disposed) return;
        const prevState = useMarketStore.getState();
        const prevTopups = prevState.portfolio?.topup_count ?? pf.topup_count;
        const prevFrozen = prevState.user?.is_frozen ?? false;

        if (typeof pf.is_frozen === "boolean") {
          setFrozenStatus(pf.is_frozen);
          if (pf.is_frozen && !prevFrozen) {
            toast.error("Your trading account was frozen by Admin.", { duration: 8000 });
          } else if (!pf.is_frozen && prevFrozen) {
            toast.success("Your trading account has been restored by Admin.", { duration: 5000 });
          }
        }
        if (typeof pf.is_semi_admin === "boolean") {
          const prevSa = Boolean(prevState.user?.is_semi_admin);
          if (pf.is_semi_admin !== prevSa) {
            setSemiAdminStatus(pf.is_semi_admin);
            if (!pf.is_semi_admin && prevSa) {
              toast.warning("Volunteer access paused by Main Admin — operating as normal participant.", { duration: 7000 });
            } else if (pf.is_semi_admin && !prevSa) {
              toast.success("Volunteer Semi-Admin Desk enabled by Main Admin!", { duration: 6000 });
            }
          }
        }
        if (typeof pf.topup_count === "number" && pf.topup_count > prevTopups) {
          toast.success("Admin wallet top-up credited to your account!", { duration: 6000 });
        }
        applyPortfolioUpdate(pf);
      } catch (err: any) {
        if (err?.status === 401) {
          handleSessionExpired(err?.message);
        }
      }
    };

    const backfillCandlesIfNeeded = async (sinceTsOverride?: number) => {
      if (disposed || backfillInFlightRef.current) return;
      const now = Date.now();
      if (now - lastBackfillTsRef.current < 3000) return;
      const sinceTs = sinceTsOverride ?? getCandleSyncTimestamp();
      if (sinceTs <= 0) return;
      backfillInFlightRef.current = true;
      lastBackfillTsRef.current = now;
      try {
        const res = await apiFetch<{ candles?: Record<string, any[]> }>(
          `/api/v1/market/candles?since_ts=${sinceTs}`
        );
        if (!disposed && res?.candles) {
          mergeBackfillCandles(res.candles);
        }
      } catch {
        // non-fatal; live ticks keep charting forward
      } finally {
        backfillInFlightRef.current = false;
      }
    };

    const startPollingFallback = () => {
      if (pollTimerRef.current || disposed) return;
      isPollingRef.current = true;
      pollCycleRef.current = 0;
      setConnectionMode("POLLING_FALLBACK", getActiveHttpBase() ? "STANDBY" : "PRIMARY");
      toast.warning("Firewall switched feed to HTTPS Polling fallback — market remains live.");

      const pollOnce = async () => {
        if (disposed) return;
        try {
          const seq = useMarketStore.getState().seq;
          const payload = await apiFetch<any>(`/api/v1/market/ticks?since_seq=${seq}`);
          if (disposed || !payload) return;

          const cycle = pollCycleRef.current;
          pollCycleRef.current += 1;

          const incomingAcctSeq =
            typeof payload.account_event_seq === "number" ? payload.account_event_seq : -1;
          const acctEventChanged =
            incomingAcctSeq >= 0 &&
            lastAccountEventSeqRef.current >= 0 &&
            incomingAcctSeq !== lastAccountEventSeqRef.current;
          if (incomingAcctSeq >= 0) {
            lastAccountEventSeqRef.current = incomingAcctSeq;
          }

          // Only hit DB-backed /portfolio/me on first fallback poll, admin/liquidation event, or 32s safety sweep
          if (cycle === 0 || acctEventChanged || cycle % 8 === 0) {
            void refreshPortfolioOnly();
          }

          applyTickPayload(payload);
          const gapTs = useMarketStore.getState().lastCandleGapSinceTs;
          if (gapTs !== null) {
            void backfillCandlesIfNeeded(Math.max(0, gapTs - 10));
          }
        } catch {
          // gateway rotation handled inside apiFetch
        }
      };

      void pollOnce();
      pollTimerRef.current = window.setInterval(() => {
        void pollOnce();
      }, 4000);
    };

    const connectWs = () => {
      if (disposed) return;
      if (wsRef.current && (wsRef.current.readyState === WebSocket.CONNECTING || wsRef.current.readyState === WebSocket.OPEN)) {
        return;
      }
      const token = localStorage.getItem("genesis_token") || "";
      if (!token) {
        handleSessionExpired("Missing authentication session.");
        return;
      }

      const wsUrl = getActiveWsUrl("/ws/market");
      if (!isPollingRef.current) {
        setConnectionMode(failedWsCountRef.current > 0 ? "RECONNECTING" : "CONNECTING");
      }

      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        failedWsCountRef.current += 1;
        if (failedWsCountRef.current >= 2) startPollingFallback();
        return;
      }

      wsRef.current = ws;

      if (openTimeoutRef.current) window.clearTimeout(openTimeoutRef.current);
      openTimeoutRef.current = window.setTimeout(() => {
        if (ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      }, 4000);

      ws.onopen = () => {
        if (openTimeoutRef.current) {
          window.clearTimeout(openTimeoutRef.current);
          openTimeoutRef.current = null;
        }
        if (disposed) {
          ws.close();
          return;
        }
        // Authenticate via WebSocket frame rather than URL query params (Bug 9)
        const latestToken = localStorage.getItem("genesis_token") || "";
        ws.send(JSON.stringify({ type: "auth", token: latestToken }));

        const wasDisconnected = hadOpenedWsRef.current || isPollingRef.current;
        hadOpenedWsRef.current = true;
        failedWsCountRef.current = 0;
        isPollingRef.current = false;
        if (pollTimerRef.current) {
          window.clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }
        setConnectionMode("LIVE_WSS", "LIVE");

        if (wasDisconnected) {
          void backfillCandlesIfNeeded();
        }

        // 15s heartbeat keeps Fortinet DPI from reaping socket and verifies session expiry
        if (heartbeatRef.current) window.clearInterval(heartbeatRef.current);
        heartbeatRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping" }));
          }
        }, 15000);
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === "pong" || msg.event === "AUTH_OK") return;

          if (msg.event === "AUTH_EXPIRED") {
            handleSessionExpired(msg.detail);
            return;
          }

          if (msg.event === "CASH_TOPUP") {
            if (msg.portfolio) applyPortfolioUpdate(msg.portfolio);
            toast.success(msg.message || `Wallet credited +₹${msg.amount}`, { duration: 6000 });
            return;
          }

          if (msg.event === "ACCOUNT_STATUS") {
            setFrozenStatus(Boolean(msg.is_frozen));
            if (msg.is_frozen) toast.error(msg.message, { duration: 8000 });
            else toast.success(msg.message, { duration: 5000 });
            return;
          }

          if (msg.event === "SEMI_ADMIN_STATUS") {
            const active = Boolean(msg.is_semi_admin);
            setSemiAdminStatus(active);
            if (active) {
              toast.success(msg.message || "Volunteer Semi-Admin access enabled by Main Admin!", { duration: 6000 });
            } else {
              toast.warning(msg.message || "Volunteer access paused — switched to normal Participant floor.", {
                duration: 7000,
              });
            }
            return;
          }

          if (msg.event === "CHECKIN_QUEUE_UPDATE") {
            bumpCheckinQueue();
            return;
          }

          if (msg.event === "FORCED_LIQUIDATION") {
            toast.error(
              `SHORT SQUEEZE LIQUIDATION: ${msg.data.qty} ${msg.data.symbol} @ ₹${msg.data.price} (P&L ${formatSignedInr(msg.data.pnl, true)})`,
              { duration: 8000 }
            );
            void refreshPortfolioOnly();
            return;
          }

          if (msg.event === "ERA_SHOCK") {
            toast.info(msg.active_headline, { duration: 7000 });
          } else if (msg.event === "WHALE_ALERT" || msg.event === "GLOBAL_ALERT") {
            toast.warning(msg.active_headline, { duration: 6000 });
          } else if (msg.event === "MARKET_RESET") {
            toast.info("Market reset to Round 0 Base levels.", { duration: 5000 });
          }

          applyTickPayload(msg);
          const gapTs = useMarketStore.getState().lastCandleGapSinceTs;
          if (gapTs !== null) {
            void backfillCandlesIfNeeded(Math.max(0, gapTs - 10));
          }
        } catch {
          // ignore malformed frame
        }
      };

      ws.onclose = (evt) => {
        if (openTimeoutRef.current) {
          window.clearTimeout(openTimeoutRef.current);
          openTimeoutRef.current = null;
        }
        if (heartbeatRef.current) {
          window.clearInterval(heartbeatRef.current);
          heartbeatRef.current = null;
        }
        if (disposed) return;

        if (evt.code === 4401) {
          handleSessionExpired("Your login session has expired. Please sign in again.");
          return;
        }

        failedWsCountRef.current += 1;

        if (failedWsCountRef.current >= 2) {
          rotateGateway();
          startPollingFallback();
        } else if (!isPollingRef.current) {
          setConnectionMode("RECONNECTING");
        }

        const baseDelay = isPollingRef.current
          ? 12000
          : Math.min(1000 * Math.pow(2, Math.min(failedWsCountRef.current, 4)), 10000);
        const jitter = Math.random() * 1800;
        reconnectTimerRef.current = window.setTimeout(connectWs, baseDelay + jitter);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        flushCandleRingCache();
        return;
      }
      if (document.visibilityState === "visible") {
        // P2 fix: Refresh only lightweight portfolio & frozen status on tab return (never full 400KB bootstrap)
        void refreshPortfolioOnly();
        void backfillCandlesIfNeeded();
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
          connectWs();
        } else {
          wsRef.current.send(JSON.stringify({ type: "ping" }));
        }
      }
    };

    const handlePageHide = () => flushCandleRingCache();

    connectWs();
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("pagehide", handlePageHide);

    return () => {
      disposed = true;
      isPollingRef.current = false;
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("pagehide", handlePageHide);
      clearTimers();
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
    };
  }, [enabled, applyPortfolioUpdate, applyTickPayload, hydrateBootstrap, mergeBackfillCandles, resetSession, setConnectionMode, setFrozenStatus]);
}

