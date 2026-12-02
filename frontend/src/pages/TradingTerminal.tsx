import { CSSProperties, KeyboardEvent, PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  Bell,
  Bookmark,
  Briefcase,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Flag,
  GripVertical,
  Layers,
  ListFilter,
  LogOut,
  Magnet,
  Maximize2,
  Minus,
  Moon,
  Newspaper,
  Radio,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  TrendingUp,
  Wallet,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { CandlestickChart } from "../components/CandlestickChart";
import { ExecutionDock } from "../components/ExecutionDock";
import { GaiBrandLogo } from "../components/GaiBrandLogo";
import { GaiEnergyBackdrop } from "../components/GaiEnergyBackdrop";
import { HoldingsBlotter } from "../components/HoldingsBlotter";
import { WatchlistSidebar } from "../components/WatchlistSidebar";
import { toast } from "sonner";
import { apiFetch } from "../lib/gateway";
import { toggleColorScheme, useResolvedTheme } from "../lib/theme";
import { TimeframeSec } from "../lib/types";
import { useMarketStore } from "../store/useMarketStore";
import { PortfolioView } from "./PortfolioView";

interface Props {
  onLogout: () => void;
  onGoSemiAdmin?: () => void;
  onGoAdmin: () => void;
}

const TIMEFRAMES: Array<{ sec: TimeframeSec; label: string }> = [
  { sec: 5, label: "5s" },
  { sec: 15, label: "15s" },
  { sec: 30, label: "30s" },
  { sec: 60, label: "1m" },
];

const SIDEBAR_STORAGE_KEY = "genesis_sidebar_width";
const LEFT_RAIL_PX = 42;
const DIVIDER_PX = 6;
const RIGHT_RAIL_PX = 40;
const MIN_SIDEBAR_PX = 350;
const MAX_SIDEBAR_PX = 650;
const DEFAULT_SIDEBAR_RATIO = 0.3;

function clampSidebarWidth(targetPx: number, containerWidth: number): number {
  const available = Math.max(0, containerWidth - LEFT_RAIL_PX - DIVIDER_PX - RIGHT_RAIL_PX);
  if (available <= 0) return MIN_SIDEBAR_PX;
  // Keep at least 50% of workspace width for the chart while respecting 350px..650px bounds
  const effectiveMax = Math.max(MIN_SIDEBAR_PX, Math.min(MAX_SIDEBAR_PX, Math.floor(available * 0.5)));
  return Math.round(Math.min(effectiveMax, Math.max(MIN_SIDEBAR_PX, targetPx)));
}

function getDefaultSidebarWidth(containerWidth: number): number {
  const available = Math.max(0, containerWidth - LEFT_RAIL_PX - DIVIDER_PX - RIGHT_RAIL_PX);
  if (available <= 0) return 380;
  return clampSidebarWidth(available * DEFAULT_SIDEBAR_RATIO, containerWidth);
}

export function TradingTerminal({ onLogout, onGoSemiAdmin, onGoAdmin }: Props) {
  const theme = useResolvedTheme();

  const [subView, setSubView] = useState<"FLOOR" | "PORTFOLIO">("FLOOR");
  const [mobilePane, setMobilePane] = useState<"CHART" | "WATCHLIST" | "TRADE">("CHART");
  const [showFeedDrawer, setShowFeedDrawer] = useState(false);
  const [isDraggingDivider, setIsDraggingDivider] = useState(false);

  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const winW = typeof window !== "undefined" ? window.innerWidth : 1280;
    try {
      const saved = Number(localStorage.getItem(SIDEBAR_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= MIN_SIDEBAR_PX) {
        return clampSidebarWidth(saved, winW);
      }
    } catch {
      // ignore storage errors
    }
    return getDefaultSidebarWidth(winW);
  });

  const mainRef = useRef<HTMLElement | null>(null);
  const liveWidthRef = useRef<number>(sidebarWidth);
  const dragStateRef = useRef<{ startX: number; startWidth: number; rafId: number | null } | null>(null);
  liveWidthRef.current = sidebarWidth;

  const applyLiveWidth = useCallback((nextPx: number) => {
    liveWidthRef.current = nextPx;
    if (mainRef.current) {
      mainRef.current.style.setProperty("--sidebar-width", `${nextPx}px`);
    }
  }, []);

  // Re-clamp sidebar width whenever desktop viewport resizes
  useEffect(() => {
    if (subView !== "FLOOR") return;
    const el = mainRef.current;
    if (!el) return;

    const syncClamp = () => {
      const w = el.clientWidth;
      if (w < 1024) return;
      const clamped = clampSidebarWidth(liveWidthRef.current, w);
      if (clamped !== liveWidthRef.current) {
        applyLiveWidth(clamped);
        setSidebarWidth(clamped);
      }
    };

    const ro = new ResizeObserver(syncClamp);
    ro.observe(el);
    return () => ro.disconnect();
  }, [subView, applyLiveWidth]);

  // Cleanup body drag styles if component unmounts mid-drag
  useEffect(() => {
    return () => {
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      if (dragStateRef.current?.rafId) {
        cancelAnimationFrame(dragStateRef.current.rafId);
      }
    };
  }, []);

  const handleDividerPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const el = mainRef.current;
    if (!el) return;

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    setIsDraggingDivider(true);

    dragStateRef.current = {
      startX: e.clientX,
      startWidth: liveWidthRef.current,
      rafId: null,
    };
  };

  const handleDividerPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    const el = mainRef.current;
    if (!drag || !el) return;

    // Dragging LEFT (negative deltaX) widens sidebar; dragging RIGHT narrows sidebar
    const deltaX = drag.startX - e.clientX;
    const nextClamped = clampSidebarWidth(drag.startWidth + deltaX, el.clientWidth);

    if (drag.rafId !== null) cancelAnimationFrame(drag.rafId);
    drag.rafId = requestAnimationFrame(() => {
      applyLiveWidth(nextClamped);
    });
  };

  const finishDividerDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    if (drag.rafId !== null) cancelAnimationFrame(drag.rafId);
    dragStateRef.current = null;

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    document.body.style.userSelect = "";
    document.body.style.cursor = "";
    setIsDraggingDivider(false);

    const committed = liveWidthRef.current;
    setSidebarWidth(committed);
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, String(committed));
    } catch {
      // ignore storage errors
    }
  };

  const resetSidebarDefault = () => {
    const containerW = mainRef.current?.clientWidth || window.innerWidth;
    const resetPx = getDefaultSidebarWidth(containerW);
    applyLiveWidth(resetPx);
    setSidebarWidth(resetPx);
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, String(resetPx));
    } catch {
      // ignore storage errors
    }
  };

  const handleDividerKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const containerW = mainRef.current?.clientWidth || window.innerWidth;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const step = e.shiftKey ? 32 : 16;
      const delta = e.key === "ArrowLeft" ? step : -step;
      const next = clampSidebarWidth(liveWidthRef.current + delta, containerW);
      applyLiveWidth(next);
      setSidebarWidth(next);
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // ignore storage errors
      }
    } else if (e.key === "Home" || e.key === "Enter") {
      e.preventDefault();
      resetSidebarDefault();
    }
  };

  const user = useMarketStore((s) => s.user);
  const portfolio = useMarketStore((s) => s.portfolio);
  const selectedSymbol = useMarketStore((s) => s.selectedSymbol);
  const selectedStock = useMarketStore((s) => s.stocks[s.selectedSymbol]);
  const setSelectedSymbol = useMarketStore((s) => s.setSelectedSymbol);
  const timeframeSec = useMarketStore((s) => s.timeframeSec);
  const setTimeframeSec = useMarketStore((s) => s.setTimeframeSec);
  const connectionMode = useMarketStore((s) => s.connectionMode);
  const activeHeadline = useMarketStore((s) => s.activeHeadline);
  const activeScenarioName = useMarketStore((s) => s.activeScenarioName);
  const volatilityRegime = useMarketStore((s) => s.volatilityRegime);
  const eventFeed = useMarketStore((s) => s.eventFeed);
  const magnetCrosshair = useMarketStore((s) => s.magnetCrosshair);
  const showEntryLine = useMarketStore((s) => s.showEntryLine);
  const showEraMarkers = useMarketStore((s) => s.showEraMarkers);
  const toggleMagnetCrosshair = useMarketStore((s) => s.toggleMagnetCrosshair);
  const toggleEntryLine = useMarketStore((s) => s.toggleEntryLine);
  const toggleEraMarkers = useMarketStore((s) => s.toggleEraMarkers);
  const dispatchChartCommand = useMarketStore((s) => s.dispatchChartCommand);
  const resetSession = useMarketStore((s) => s.resetSession);

  const cashBalance = portfolio?.cash_balance ?? 0;
  const netWorth = portfolio?.net_worth ?? 25000;
  const startingCapital = portfolio?.total_credited ?? 25000;
  const totalReturn = netWorth - startingCapital;
  const returnPct = startingCapital > 0 ? (totalReturn / startingCapital) * 100 : 0;
  const holdingsCount = portfolio?.holdings?.length ?? 0;

  return (
    <div className="relative min-h-[100dvh] lg:h-[100dvh] bg-[var(--tv-bg)] text-[var(--tv-text)] flex flex-col overflow-x-hidden lg:overflow-hidden">
      <GaiEnergyBackdrop />

      {/* Top Navigation — GENESIS × G-Ai */}
      <header className="relative z-10 h-11 sm:h-12 bg-[var(--tv-chrome)] border-b border-[var(--tv-border)] px-2.5 sm:px-3 lg:px-4 flex items-center justify-between gap-2 lg:gap-3 shrink-0">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 inset-x-0 h-[2px] bg-gradient-to-r from-[#FFE36E]/80 via-[#FFC400]/55 to-transparent"
        />
        <div className="flex items-center gap-2 lg:gap-3 shrink-0 min-w-0">
          {/* Official G-Ai Brand Lockup */}
          <div className="flex items-center gap-2 sm:gap-2.5">
            <GaiBrandLogo size="header" />
            <div className="h-5 w-px bg-[var(--tv-border)] hidden sm:block" />
            <div className="flex flex-col leading-none">
              <span className="text-xs sm:text-[13px] font-bold tracking-wider uppercase text-[var(--tv-text)]">
                GENESIS
              </span>
              <span className="hidden sm:block text-[9px] font-mono tracking-widest text-[var(--tv-yellow-warm)] mt-0.5">
                2026
              </span>
            </div>
          </div>

          <div className="hidden md:block h-4 w-px bg-[var(--tv-border)]" />

          {/* Primary Navigation (Tablet/Desktop; Mobile uses fixed bottom bar) */}
          <nav
            aria-label="Primary sections"
            className="hidden md:flex items-center gap-0.5 p-0.5 rounded-lg bg-[var(--tv-bg)]/90 border border-[var(--tv-border)] text-xs font-medium"
          >
            <button
              type="button"
              onClick={() => setSubView("FLOOR")}
              className={`group px-2 py-1 rounded-md border flex items-center gap-1.5 transition-all duration-150 active:scale-[0.98] ${
                subView === "FLOOR"
                  ? "bg-[var(--tv-elevated)] border-[var(--tv-yellow-border)] text-[var(--tv-yellow-warm)] font-semibold"
                  : "border-transparent text-[var(--tv-muted)] hover:text-[var(--tv-text)]"
              }`}
            >
              <span className={`w-5 h-5 gai-icon-plate ${subView === "FLOOR" ? "gai-icon-plate-active" : ""}`}>
                <TrendingUp className="w-3 h-3" strokeWidth={1.9} />
              </span>
              <span>Terminal</span>
            </button>
            <button
              type="button"
              onClick={() => setSubView("PORTFOLIO")}
              className={`group px-2 py-1 rounded-md border flex items-center gap-1.5 transition-all duration-150 active:scale-[0.98] ${
                subView === "PORTFOLIO"
                  ? "bg-[var(--tv-elevated)] border-[var(--tv-yellow-border)] text-[var(--tv-yellow-warm)] font-semibold"
                  : "border-transparent text-[var(--tv-muted)] hover:text-[var(--tv-text)]"
              }`}
            >
              <span className={`w-5 h-5 gai-icon-plate ${subView === "PORTFOLIO" ? "gai-icon-plate-active" : ""}`}>
                <Briefcase className="w-3 h-3" strokeWidth={1.9} />
              </span>
              <span>Portfolio</span>
              {holdingsCount > 0 && (
                <span className="px-1.5 rounded-full bg-[var(--tv-yellow-tint)] text-[var(--tv-yellow-text)] font-mono text-[10px] font-semibold tabular-nums">
                  {holdingsCount}
                </span>
              )}
            </button>
          </nav>

          {/* Timeframes (Desktop Top Bar; Mobile/Tablet use Chart Header pills) */}
          {subView === "FLOOR" && (
            <div className="hidden lg:flex items-center gap-0.5 pl-2.5 border-l border-[var(--tv-border)]">
              {TIMEFRAMES.map((tf) => {
                const active = timeframeSec === tf.sec;
                return (
                  <button
                    key={tf.sec}
                    type="button"
                    onClick={() => setTimeframeSec(tf.sec)}
                    title={`Switch candle interval to ${tf.label}`}
                    className={`px-2 py-1 rounded-md border text-[11px] font-mono transition-all duration-150 active:scale-[0.97] ${
                      active
                        ? "bg-[var(--tv-yellow-tint)] border-[var(--tv-yellow-border)] text-[var(--tv-yellow-warm)] font-semibold"
                        : "border-transparent text-[var(--tv-muted)] hover:text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]"
                    }`}
                  >
                    {tf.label}
                  </button>
                );
              })}
            </div>
          )}

          <span
            title="Active Market Scenario"
            className="hidden 2xl:inline text-[11px] text-[var(--tv-muted)] pl-2.5 border-l border-[var(--tv-border)] truncate max-w-[220px]"
          >
            {activeScenarioName}
          </span>
        </div>

        {/* Account Balances + Status + Actions */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 lg:gap-3 text-xs shrink-0">
          <div className="flex items-center gap-2 sm:gap-3">
            <div
              title="Available free cash for buying or short collateral"
              className="hidden lg:flex items-center gap-1.5"
            >
              <Wallet className="w-3.5 h-3.5 text-[var(--tv-muted)]" strokeWidth={1.75} />
              <span className="text-[11px] text-[var(--tv-muted)]">Cash</span>
              <span className="font-mono font-semibold text-[var(--tv-text)] tabular-nums">
                ₹{cashBalance.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            <div
              title="Total Net Worth (Cash + Long Equity + Short Escrow + Unrealized P&L)"
              className="flex items-baseline gap-1 sm:gap-1.5"
            >
              <span className="text-[11px] text-[var(--tv-muted)] hidden md:inline">Equity</span>
              <span className="font-mono font-semibold text-[var(--tv-text)] tabular-nums sm:hidden text-[11px]">
                ₹{Math.round(netWorth).toLocaleString("en-IN")}
              </span>
              <span className="font-mono font-semibold text-[var(--tv-text)] tabular-nums hidden sm:inline">
                ₹{netWorth.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
              <span
                className={`font-mono text-[10px] sm:text-[11px] font-semibold tabular-nums ${
                  totalReturn >= 0 ? "text-[#12A88F]" : "text-[#DC4C5A]"
                }`}
              >
                {totalReturn >= 0 ? "+" : ""}
                {returnPct.toFixed(1)}
                <span className="hidden sm:inline">{returnPct.toFixed(2).slice(-1)}</span>%
              </span>
            </div>
          </div>

          <div className="h-4 w-px bg-[var(--tv-border)] hidden sm:block" />

          <div className="flex items-center gap-0.5 sm:gap-1">
            <div
              title={
                connectionMode === "LIVE_WSS"
                  ? "Connected via live WebSocket market stream"
                  : connectionMode === "POLLING_FALLBACK"
                  ? "Using 4s HTTPS polling fallback"
                  : "Connecting to exchange floor"
              }
              className={`px-1.5 sm:px-2 py-0.5 rounded-md border text-[10px] font-mono font-semibold flex items-center gap-1 ${
                connectionMode === "LIVE_WSS"
                  ? "bg-[#12A88F]/10 text-[#12A88F] border-[#12A88F]/25"
                  : connectionMode === "POLLING_FALLBACK"
                  ? "bg-[#D99A38]/10 text-[#D99A38] border-[#D99A38]/25"
                  : "bg-[#DC4C5A]/10 text-[#DC4C5A] border-[#DC4C5A]/25"
              }`}
            >
              <Radio className="w-2.5 h-2.5 sm:w-3 sm:h-3" strokeWidth={2} />
              <span>
                {connectionMode === "LIVE_WSS"
                  ? "LIVE"
                  : connectionMode === "POLLING_FALLBACK"
                  ? "POLL"
                  : "SYNC"}
              </span>
            </div>

            {user?.registration_no && (
              <span className="hidden xl:inline font-mono text-[11px] px-2 py-0.5 rounded-md bg-[var(--tv-bg)] border border-[var(--tv-border)] text-[var(--tv-muted)]">
                {user.registration_no}
              </span>
            )}

            <button
              type="button"
              onClick={() => toggleColorScheme()}
              title={theme === "dark" ? "Switch to Light Theme" : "Switch to Dark Theme"}
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              className="p-1 sm:p-1.5 rounded-md hover:bg-[var(--tv-elevated)] text-[var(--tv-muted)] hover:text-[var(--tv-text)] transition-colors"
            >
              {theme === "dark" ? (
                <Sun className="w-4 h-4" strokeWidth={1.75} />
              ) : (
                <Moon className="w-4 h-4" strokeWidth={1.75} />
              )}
            </button>

            {onGoSemiAdmin && (
              <button
                type="button"
                onClick={onGoSemiAdmin}
                title="Open Volunteer Check-In Desk"
                className="px-2 py-0.5 rounded-md bg-[var(--tv-yellow-tint)] hover:bg-[#FFC400]/22 border border-[var(--tv-yellow-border)] text-[var(--tv-yellow-warm)] text-[10px] sm:text-xs font-semibold transition-colors"
              >
                Volunteer Desk
              </button>
            )}

            <button
              type="button"
              onClick={onGoAdmin}
              title="Admin Command Desk"
              aria-label="Open Admin Command Desk"
              className="hidden sm:inline-flex p-1.5 rounded-md hover:bg-[var(--tv-elevated)] text-[var(--tv-muted)] hover:text-[var(--tv-text)] transition-colors"
            >
              <ShieldCheck className="w-4 h-4" strokeWidth={1.75} />
            </button>

            <button
              type="button"
              onClick={() => {
                void apiFetch("/api/v1/auth/logout", { method: "POST" }).catch(() => {});
                resetSession();
                toast.info("Signed out cleanly. You can sign back in with your check-in code or request a fresh one.");
                onLogout();
              }}
              title="Sign Out"
              aria-label="Sign Out"
              className="p-1 sm:p-1.5 rounded-md hover:bg-[var(--tv-elevated)] text-[var(--tv-muted)] hover:text-[#DC4C5A] transition-colors"
            >
              <LogOut className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </header>

      {/* Market Wire Announcement Strip */}
      <div className="relative z-10 bg-[var(--tv-chrome-secondary)] border-b border-[var(--tv-border)] shrink-0">
        <button
          type="button"
          onClick={() => setShowFeedDrawer((v) => !v)}
          className="w-full px-3 lg:px-4 py-1 text-[11px] flex items-center justify-between gap-3 text-left hover:bg-[var(--tv-surface)]/80 transition-colors"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-5 h-5 gai-icon-plate gai-icon-plate-active shrink-0">
              <Newspaper className="w-3 h-3" strokeWidth={1.85} />
            </span>
            <span className="text-[10px] font-mono font-semibold uppercase tracking-wider text-[var(--tv-yellow-warm)] shrink-0">
              Wire
            </span>
            <span
              title="Volatility regime (CALM, DYNAMIC, or FRENZY) set by the active market scenario"
              className="px-1.5 rounded bg-[var(--tv-surface)] border border-[var(--tv-border)] text-[10px] font-mono text-[var(--tv-muted)] shrink-0"
            >
              {volatilityRegime}
            </span>
            <p className="text-[var(--tv-muted)] truncate">{activeHeadline}</p>
          </div>
          <span className="text-[10px] font-mono text-[var(--tv-muted)] flex items-center gap-1 shrink-0">
            Events ({eventFeed.length})
            {showFeedDrawer ? (
              <ChevronUp className="w-3.5 h-3.5 text-[var(--tv-yellow-text)]" strokeWidth={1.75} />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.75} />
            )}
          </span>
        </button>

        {showFeedDrawer && (
          <div className="gai-panel-enter px-4 py-2 border-t border-[var(--tv-border)] bg-[var(--tv-surface)] max-h-32 overflow-y-auto scroller space-y-1.5 text-[11px]">
            {eventFeed.length === 0 ? (
              <div className="text-[var(--tv-muted)]">No market shocks or announcements broadcast yet.</div>
            ) : (
              eventFeed.map((ev) => (
                <div key={ev.id} className="flex items-baseline gap-2.5">
                  <span className="font-mono text-[10px] text-[var(--tv-muted)] shrink-0 tabular-nums">
                    {new Date(ev.time_ms).toLocaleTimeString("en-IN", { hour12: false })}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-semibold shrink-0 ${
                      ev.type === "CRASH"
                        ? "bg-[#DC4C5A]/15 text-[#DC4C5A]"
                        : ev.type === "BOOM"
                        ? "bg-[#12A88F]/15 text-[#12A88F]"
                        : "bg-[#FFC400]/15 text-[var(--tv-yellow-text)]"
                    }`}
                  >
                    {ev.type}
                  </span>
                  <span className="text-[var(--tv-text)] truncate">{ev.headline}</span>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {subView === "PORTFOLIO" ? (
        <PortfolioView
          onOpenTickerInFloor={(sym) => {
            setSelectedSymbol(sym);
            setSubView("FLOOR");
            setMobilePane("CHART");
          }}
        />
      ) : (
        <main
          ref={mainRef}
          style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}
          className="relative z-10 gai-panel-enter flex-1 grid terminal-workspace-grid min-w-0 min-h-0 pb-14 md:pb-0"
        >
          {/* Left Chart Tools Rail */}
          <nav
            aria-label="Chart tools"
            className="hidden lg:flex flex-col items-center py-2 gap-1.5 bg-[var(--tv-chrome-secondary)] border-r border-[var(--tv-border)] shrink-0"
          >
            <button
              type="button"
              onClick={() => dispatchChartCommand("FIT")}
              title="Reset Chart View"
              aria-label="Reset chart view"
              className="w-7 h-7 gai-icon-plate active:scale-95"
            >
              <Crosshair className="w-3.5 h-3.5" strokeWidth={1.8} />
            </button>

            <button
              type="button"
              onClick={toggleMagnetCrosshair}
              title={magnetCrosshair ? "Magnet OHLC Snap: ON" : "Magnet OHLC Snap: OFF"}
              aria-label="Toggle magnet OHLC snap"
              aria-pressed={magnetCrosshair}
              className={`w-7 h-7 gai-icon-plate active:scale-95 ${
                magnetCrosshair ? "gai-icon-plate-active" : ""
              }`}
            >
              <Magnet className="w-3.5 h-3.5" strokeWidth={1.8} />
            </button>

            <button
              type="button"
              onClick={toggleEntryLine}
              title={showEntryLine ? "Hide Avg Entry Price Line" : "Show Avg Entry Price Line"}
              aria-label="Toggle average entry price line"
              aria-pressed={showEntryLine}
              className={`w-7 h-7 rounded-[0.45rem] inline-flex items-center justify-center border transition-all duration-150 active:scale-95 ${
                showEntryLine
                  ? "bg-[#12A88F]/15 border-[#12A88F]/40 text-[#12A88F]"
                  : "gai-icon-plate"
              }`}
            >
              <Minus className="w-3.5 h-3.5" strokeWidth={1.8} />
            </button>

            <button
              type="button"
              onClick={toggleEraMarkers}
              title={showEraMarkers ? "Hide Era Event Markers" : "Show Era Event Markers"}
              aria-label="Toggle era event markers"
              aria-pressed={showEraMarkers}
              className={`w-7 h-7 gai-icon-plate active:scale-95 ${
                showEraMarkers ? "gai-icon-plate-active" : ""
              }`}
            >
              <Flag className="w-3.5 h-3.5" strokeWidth={1.8} />
            </button>

            <div className="w-5 h-px bg-[var(--tv-border)] my-0.5" />

            <button
              type="button"
              onClick={() => dispatchChartCommand("ZOOM_IN")}
              title="Zoom In"
              aria-label="Zoom in chart"
              className="p-1.5 rounded-lg text-[var(--tv-muted)] hover:text-[var(--tv-yellow-warm)] hover:bg-[var(--tv-elevated)] transition-all duration-150 active:scale-95"
            >
              <ZoomIn className="w-4 h-4" strokeWidth={1.75} />
            </button>

            <button
              type="button"
              onClick={() => dispatchChartCommand("ZOOM_OUT")}
              title="Zoom Out"
              aria-label="Zoom out chart"
              className="p-1.5 rounded-lg text-[var(--tv-muted)] hover:text-[var(--tv-yellow-warm)] hover:bg-[var(--tv-elevated)] transition-all duration-150 active:scale-95"
            >
              <ZoomOut className="w-4 h-4" strokeWidth={1.75} />
            </button>

            <button
              type="button"
              onClick={() => dispatchChartCommand("FIT")}
              title="Fit & Auto-Scale"
              aria-label="Fit and auto-scale chart"
              className="p-1.5 rounded-lg text-[var(--tv-muted)] hover:text-[var(--tv-yellow-warm)] hover:bg-[var(--tv-elevated)] transition-all duration-150 active:scale-95"
            >
              <Maximize2 className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </nav>

          {/* Center Stage: Adaptive Candlestick Chart + Positions/Order History */}
          <div
            className={`${
              mobilePane === "CHART" ? "flex" : "hidden"
            } md:flex flex-col min-w-0 min-h-0`}
          >
            <div className="h-[340px] sm:h-[380px] md:h-[360px] lg:h-auto lg:flex-1 lg:min-h-[240px] min-w-0">
              <CandlestickChart />
            </div>
            <HoldingsBlotter />
          </div>

          {/* Draggable Vertical Resize Divider (Desktop lg+) */}
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="Resize chart and trading sidebar"
            aria-valuemin={MIN_SIDEBAR_PX}
            aria-valuemax={MAX_SIDEBAR_PX}
            aria-valuenow={sidebarWidth}
            title="Drag to resize chart & sidebar (double-click to reset)"
            onPointerDown={handleDividerPointerDown}
            onPointerMove={handleDividerPointerMove}
            onPointerUp={finishDividerDrag}
            onPointerCancel={finishDividerDrag}
            onDoubleClick={resetSidebarDefault}
            onKeyDown={handleDividerKeyDown}
            className={`hidden lg:flex items-center justify-center relative cursor-col-resize touch-none select-none group border-x transition-colors focus:outline-none before:content-[''] before:absolute before:-inset-x-1.5 before:inset-y-0 before:z-10 ${
              isDraggingDivider
                ? "bg-[#FFC400]/15 border-[#FFC400]/70"
                : "bg-[var(--tv-bg)] border-[var(--tv-border)] hover:bg-[var(--tv-elevated)] hover:border-[#FFC400]/45"
            }`}
          >
            <span
              className={`w-3.5 h-8 rounded-full flex items-center justify-center pointer-events-none transition-colors ${
                isDraggingDivider
                  ? "text-[var(--tv-yellow-text)]"
                  : "text-[var(--tv-muted)]/60 group-hover:text-[var(--tv-yellow-text)]"
              }`}
            >
              <GripVertical className="w-3 h-3" strokeWidth={1.75} />
            </span>
          </div>

          {/* Right Workspace: Responsive Watchlist + Order Ticket */}
          <aside
            className={`${
              mobilePane === "WATCHLIST" || mobilePane === "TRADE" ? "grid" : "hidden"
            } md:grid border-t md:border-t border-[var(--tv-border)] lg:border-t-0 grid-cols-1 md:grid-cols-2 lg:flex lg:flex-col min-w-0 min-h-0 bg-[var(--tv-panel-glass)] lg:overflow-hidden`}
          >
            <div
              className={`${
                mobilePane === "WATCHLIST" ? "flex flex-col h-[calc(100dvh-130px)]" : "hidden"
              } md:block md:h-[420px] lg:h-auto lg:flex-1 lg:min-h-[150px] min-w-0 overflow-hidden`}
            >
              <div className="flex-1 min-h-0 h-full overflow-hidden">
                <WatchlistSidebar />
              </div>
              <div className="md:hidden px-3 py-2 border-t border-[var(--tv-border)] bg-[var(--tv-bg-secondary)] flex items-center justify-between gap-2 shrink-0">
                <div className="min-w-0">
                  <div className="text-xs font-mono font-bold text-[var(--tv-yellow-text)] truncate">
                    {selectedSymbol} · ₹{(selectedStock?.price ?? 0).toFixed(2)}
                  </div>
                  <div className="text-[10px] text-[var(--tv-muted)] truncate">
                    {selectedStock?.company_name || "Selected equity"}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setMobilePane("CHART")}
                    className="px-2.5 py-1.5 rounded-md bg-[var(--tv-surface)] border border-[var(--tv-border)] text-[11px] font-medium text-[var(--tv-text)] active:scale-[0.97] transition-all"
                  >
                    Chart
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobilePane("TRADE")}
                    className="px-2.5 py-1.5 rounded-md bg-[#FFC400] hover:bg-[#E5A900] text-[#090A0C] text-[11px] font-bold active:scale-[0.97] transition-all"
                  >
                    Trade
                  </button>
                </div>
              </div>
            </div>
            <div
              className={`${
                mobilePane === "TRADE" ? "flex flex-col min-h-[calc(100dvh-130px)]" : "hidden"
              } md:flex md:flex-col md:h-[420px] lg:h-auto min-w-0 lg:shrink-0 lg:max-h-[calc(100%-150px)] lg:min-h-0`}
            >
              <ExecutionDock />
            </div>
          </aside>

          {/* Right-Side Utility Icon Rail */}
          <aside
            aria-label="Workspace utility panels"
            className="hidden lg:flex flex-col items-center py-2 gap-1.5 bg-[var(--tv-chrome-secondary)] border-l border-[var(--tv-border)] shrink-0"
          >
            <button
              type="button"
              onClick={() => {
                setSubView("FLOOR");
                document.getElementById("watchlist-search")?.focus();
              }}
              title="Focus Watchlist & Terminal"
              aria-label="Focus watchlist and terminal"
              className={`w-7 h-7 gai-icon-plate active:scale-95 ${
                subView === "FLOOR" ? "gai-icon-plate-active" : ""
              }`}
            >
              <Bookmark className="w-3.5 h-3.5" strokeWidth={1.8} />
            </button>

            <button
              type="button"
              onClick={() => setShowFeedDrawer((v) => !v)}
              title={showFeedDrawer ? "Hide Market Wire Events" : "Show Market Wire Events"}
              aria-label="Toggle market wire events"
              aria-pressed={showFeedDrawer}
              className={`w-7 h-7 gai-icon-plate active:scale-95 ${
                showFeedDrawer ? "gai-icon-plate-active" : ""
              }`}
            >
              <Newspaper className="w-3.5 h-3.5" strokeWidth={1.8} />
            </button>

            <button
              type="button"
              onClick={() => setSubView("PORTFOLIO")}
              title="Open Portfolio & Trade Ledger"
              aria-label="Open portfolio and trade ledger"
              className="w-7 h-7 gai-icon-plate active:scale-95"
            >
              <Layers className="w-3.5 h-3.5" strokeWidth={1.8} />
            </button>

            <button
              type="button"
              onClick={toggleEraMarkers}
              title={showEraMarkers ? "Hide Macro Shock Alerts on Chart" : "Show Macro Shock Alerts on Chart"}
              aria-label="Toggle macro shock alerts on chart"
              aria-pressed={showEraMarkers}
              className={`w-7 h-7 gai-icon-plate active:scale-95 ${
                showEraMarkers ? "gai-icon-plate-active" : ""
              }`}
            >
              <Bell className="w-3.5 h-3.5" strokeWidth={1.8} />
            </button>
          </aside>
        </main>
      )}

      {/* Mobile Bottom Navigation Bar (< md only; hidden on tablet & desktop) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 h-14 bg-[var(--tv-chrome)] backdrop-blur-sm border-t border-[var(--tv-border)] grid grid-cols-4 text-[11px] font-medium"
      >
        <button
          type="button"
          onClick={() => {
            setSubView("FLOOR");
            setMobilePane("CHART");
          }}
          className={`relative flex flex-col items-center justify-center gap-0.5 transition-colors duration-150 ${
            subView === "FLOOR" && mobilePane === "CHART"
              ? "text-[var(--tv-yellow-warm)] font-semibold"
              : "text-[var(--tv-muted)]"
          }`}
        >
          {subView === "FLOOR" && mobilePane === "CHART" && (
            <span aria-hidden="true" className="absolute top-0 inset-x-4 h-[2px] rounded-b bg-[#FFC400]" />
          )}
          <span
            className={`w-6 h-5 inline-flex items-center justify-center rounded-md ${
              subView === "FLOOR" && mobilePane === "CHART" ? "gai-icon-plate gai-icon-plate-active" : ""
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" strokeWidth={1.85} />
          </span>
          <span>Chart</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubView("FLOOR");
            setMobilePane("WATCHLIST");
          }}
          className={`relative flex flex-col items-center justify-center gap-0.5 transition-colors duration-150 ${
            subView === "FLOOR" && mobilePane === "WATCHLIST"
              ? "text-[var(--tv-yellow-warm)] font-semibold"
              : "text-[var(--tv-muted)]"
          }`}
        >
          {subView === "FLOOR" && mobilePane === "WATCHLIST" && (
            <span aria-hidden="true" className="absolute top-0 inset-x-4 h-[2px] rounded-b bg-[#FFC400]" />
          )}
          <span
            className={`w-6 h-5 inline-flex items-center justify-center rounded-md ${
              subView === "FLOOR" && mobilePane === "WATCHLIST" ? "gai-icon-plate gai-icon-plate-active" : ""
            }`}
          >
            <ListFilter className="w-3.5 h-3.5" strokeWidth={1.85} />
          </span>
          <span>Watchlist</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubView("FLOOR");
            setMobilePane("TRADE");
          }}
          className={`relative flex flex-col items-center justify-center gap-0.5 transition-colors duration-150 ${
            subView === "FLOOR" && mobilePane === "TRADE"
              ? "text-[var(--tv-yellow-warm)] font-semibold"
              : "text-[var(--tv-muted)]"
          }`}
        >
          {subView === "FLOOR" && mobilePane === "TRADE" && (
            <span aria-hidden="true" className="absolute top-0 inset-x-4 h-[2px] rounded-b bg-[#FFC400]" />
          )}
          <span
            className={`w-6 h-5 inline-flex items-center justify-center rounded-md ${
              subView === "FLOOR" && mobilePane === "TRADE" ? "gai-icon-plate gai-icon-plate-active" : ""
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.85} />
          </span>
          <span>Trade</span>
        </button>

        <button
          type="button"
          onClick={() => setSubView("PORTFOLIO")}
          className={`relative flex flex-col items-center justify-center gap-0.5 transition-colors duration-150 ${
            subView === "PORTFOLIO" ? "text-[var(--tv-yellow-warm)] font-semibold" : "text-[var(--tv-muted)]"
          }`}
        >
          {subView === "PORTFOLIO" && (
            <span aria-hidden="true" className="absolute top-0 inset-x-4 h-[2px] rounded-b bg-[#FFC400]" />
          )}
          <span
            className={`w-6 h-5 inline-flex items-center justify-center rounded-md ${
              subView === "PORTFOLIO" ? "gai-icon-plate gai-icon-plate-active" : ""
            }`}
          >
            <Briefcase className="w-3.5 h-3.5" strokeWidth={1.85} />
          </span>
          <span>Portfolio{holdingsCount > 0 ? ` (${holdingsCount})` : ""}</span>
        </button>
      </nav>
    </div>
  );
}
