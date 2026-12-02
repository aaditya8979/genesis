import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Briefcase,
  CheckCircle2,
  Compass,
  Crosshair,
  Info,
  Lock,
  Minus,
  Percent,
  Plus,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Tag,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { apiFetch, formatSignedInr } from "../lib/gateway";
import { PreferredOrderSide, useMarketStore } from "../store/useMarketStore";
import { CompanyIcon } from "./CompanyIcon";

type InspectorTab = "TRADE" | "STATS";

const ACTION_META: Record<
  PreferredOrderSide,
  {
    label: string;
    verb: string;
    hint: string;
    tabActiveClass: string;
    submitClass: string;
  }
> = {
  BUY: {
    label: "BUY",
    verb: "Buy",
    hint: "Open or add to a long position using free cash.",
    tabActiveClass: "bg-[#12A88F] text-white shadow-sm",
    submitClass: "bg-[#12A88F] hover:bg-[#0F917B] text-white",
  },
  SELL: {
    label: "SELL",
    verb: "Sell",
    hint: "Sell shares from your open long position.",
    tabActiveClass: "bg-[#DC4C5A] text-white shadow-sm",
    submitClass: "bg-[#DC4C5A] hover:bg-[#C63D4A] text-white",
  },
  SHORT: {
    label: "SHORT",
    verb: "Short",
    hint: "Profit if price drops. 100% escrow; auto-covers at +80%.",
    tabActiveClass: "bg-[#E5A900] text-[#090A0C] font-bold shadow-sm",
    submitClass: "bg-[#E5A900] hover:bg-[#FFC400] text-[#090A0C]",
  },
  COVER: {
    label: "COVER",
    verb: "Cover",
    hint: "Buy back shorted shares and release locked cash escrow.",
    tabActiveClass: "bg-[#4C82EB] text-white shadow-sm",
    submitClass: "bg-[#4C82EB] hover:bg-[#3A70D9] text-white",
  },
};

const PRICE_FLOOR = 10.0;
const HALF_SPREAD_PCT = 0.0025;

function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

function estimateExecutionPrice(
  midPrice: number,
  qty: number,
  side: PreferredOrderSide,
  liquidityDepth = 5000
): number {
  if (!Number.isFinite(midPrice) || midPrice <= 0) return 0;
  const mid = round2(midPrice);
  const depth = Math.max(1, liquidityDepth) * 3.5;
  const impactPct = Math.min(0.25, Math.max(0, qty) / depth);
  let execPrice: number;
  if (side === "BUY" || side === "COVER") {
    const raw = round2(mid * (1 + impactPct) * (1 + HALF_SPREAD_PCT));
    execPrice = Math.max(raw, round2(mid + 0.01));
  } else {
    const raw = round2(mid * (1 - impactPct) * (1 - HALF_SPREAD_PCT));
    execPrice = mid > PRICE_FLOOR ? Math.min(raw, round2(mid - 0.01)) : PRICE_FLOOR;
  }
  return Math.max(PRICE_FLOOR, execPrice);
}

export function ExecutionDock() {
  const preferredOrderTab = useMarketStore((s) => s.preferredOrderTab);
  const [tab, setTab] = useState<PreferredOrderSide>(preferredOrderTab);
  const [panelTab, setPanelTab] = useState<InspectorTab>("TRADE");
  const [qtyText, setQtyText] = useState<string>("5");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const selectedSymbol = useMarketStore((s) => s.selectedSymbol);
  const stock = useMarketStore((s) => s.stocks[s.selectedSymbol]);
  const portfolio = useMarketStore((s) => s.portfolio);
  const isMarketOpen = useMarketStore((s) => s.isMarketOpen);
  const isFrozen = useMarketStore((s) => s.user?.is_frozen ?? false);
  const activeScenarioName = useMarketStore((s) => s.activeScenarioName);
  const applyPortfolioUpdate = useMarketStore((s) => s.applyPortfolioUpdate);
  const resetSession = useMarketStore((s) => s.resetSession);
  const pendingOrderRef = useRef<{ signature: string; clientOrderId: string } | null>(null);

  useEffect(() => {
    setTab(preferredOrderTab);
    setPanelTab("TRADE");
  }, [preferredOrderTab]);

  useEffect(() => {
    setFeedback(null);
    pendingOrderRef.current = null;
  }, [selectedSymbol, tab]);

  const existingLong = portfolio?.holdings.find(
    (h) => h.symbol === selectedSymbol && h.position_type === "LONG"
  );
  const existingShort = portfolio?.holdings.find(
    (h) => h.symbol === selectedSymbol && h.position_type === "SHORT"
  );

  const price = stock?.price ?? 0;
  const basePrice = stock?.base_price ?? price;
  const absChg = price - basePrice;
  const isUp = (stock?.change_pct ?? 0) >= 0;

  const parsedQty = Number.parseInt(qtyText, 10);
  const validQty = Number.isFinite(parsedQty) && parsedQty >= 1 && parsedQty <= 40;
  const qty = Number.isFinite(parsedQty) && parsedQty > 0 ? Math.min(40, parsedQty) : 0;

  const liquidityDepth = stock?.liquidity_depth ?? 5000;
  const estFillPrice = useMemo(
    () => estimateExecutionPrice(price, Math.max(1, qty), tab, liquidityDepth),
    [price, qty, tab, liquidityDepth]
  );

  const orderValue = Number((qty * estFillPrice).toFixed(2));
  const cash = portfolio?.cash_balance ?? 0;
  const netWorth = Math.max(portfolio?.net_worth ?? 25000, 25000);
  const maxSingleCap = Number((netWorth * 0.35).toFixed(2));

  const maxAllowedQty = useMemo(() => {
    if (!price || price <= 0) return 0;
    if (tab === "SELL") return existingLong?.quantity ?? 0;
    if (tab === "COVER") return existingShort?.quantity ?? 0;

    const currentPosQty = tab === "BUY" ? existingLong?.quantity ?? 0 : existingShort?.quantity ?? 0;
    const room = Math.max(0, 40 - currentPosQty);
    let best = 0;
    for (let q = 1; q <= room; q++) {
      const fill = estimateExecutionPrice(price, q, tab, liquidityDepth);
      const qOrderVal = Number((q * fill).toFixed(2));
      const postStockVal = Number(((currentPosQty + q) * fill).toFixed(2));
      if (qOrderVal <= cash && postStockVal <= maxSingleCap) {
        best = q;
      } else {
        break;
      }
    }
    return best;
  }, [tab, price, liquidityDepth, cash, maxSingleCap, existingLong, existingShort]);

  const validationError = useMemo(() => {
    if (!stock || price <= 0) return "Waiting for live market quote.";
    if (!validQty) return "Enter a quantity between 1 and 40 shares.";
    if (tab === "SELL") {
      const held = existingLong?.quantity ?? 0;
      if (held === 0) return `No LONG position in ${selectedSymbol} to sell.`;
      if (qty > held) return `Only ${held} LONG shares available to sell.`;
      return null;
    }
    if (tab === "COVER") {
      const shorted = existingShort?.quantity ?? 0;
      if (shorted === 0) return `No SHORT position in ${selectedSymbol} to cover.`;
      if (qty > shorted) return `Only ${shorted} SHORT shares available to cover.`;
      return null;
    }
    if (orderValue > cash) {
      return `Insufficient free cash (need ₹${orderValue.toLocaleString("en-IN", { minimumFractionDigits: 2 })}).`;
    }
    if (qty > maxAllowedQty) {
      return maxAllowedQty === 0
        ? "Position limit reached (40 shares or 35% stock cap)."
        : `Max allowed for ${tab} is ${maxAllowedQty} shares (40 sh / 35% cap).`;
    }
    return null;
  }, [stock, price, validQty, tab, existingLong, existingShort, selectedSymbol, qty, orderValue, cash, maxAllowedQty]);

  const setClampedQty = (next: number) => {
    const clamped = Math.max(1, Math.min(40, Math.floor(next)));
    setQtyText(String(clamped));
  };

  const applyPct = (pct: number) => {
    if (maxAllowedQty <= 0) return;
    const calculated = Math.max(1, Math.floor(maxAllowedQty * pct));
    setClampedQty(Math.min(maxAllowedQty, calculated));
  };

  const handleSubmit = async () => {
    if (!stock || !validQty || validationError || !isMarketOpen || isFrozen) return;
    setSubmitting(true);
    setFeedback(null);

    // Reuse client_order_id across retries after ambiguous timeout/5xx so an order never fills twice
    const signature = `${selectedSymbol}:${tab}:${qty}`;
    if (!pendingOrderRef.current || pendingOrderRef.current.signature !== signature) {
      pendingOrderRef.current = {
        signature,
        clientOrderId: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
      };
    }
    const clientOrderId = pendingOrderRef.current.clientOrderId;

    try {
      const res = await apiFetch<any>("/api/v1/trade/order", {
        method: "POST",
        timeoutMs: 15000,
        body: JSON.stringify({
          symbol: selectedSymbol,
          action: tab,
          quantity: qty,
          client_order_id: clientOrderId,
        }),
      });
      pendingOrderRef.current = null;
      if (res.portfolio) {
        applyPortfolioUpdate(res.portfolio, {
          id: res.transaction_id,
          symbol: res.symbol,
          action: res.action,
          quantity: res.quantity,
          execution_price: res.execution_price,
          total_amount: res.total_amount,
          realized_pnl: res.realized_pnl,
          created_at: new Date().toISOString(),
        });
      }
      const msg = `${tab} ${qty} ${selectedSymbol} filled @ ₹${res.execution_price.toFixed(2)}`;
      setFeedback({ kind: "ok", text: msg });
      toast.success(msg, { duration: 3000 });
    } catch (err: any) {
      if (err?.status === 401) {
        pendingOrderRef.current = null;
        resetSession(true);
        toast.error("Session expired — please sign in again.");
        return;
      }
      // Clear idempotency key on definitive 4xx rejections; preserve on timeout/5xx/network error
      if (typeof err?.status === "number" && err.status >= 400 && err.status < 500) {
        pendingOrderRef.current = null;
      }
      const errMsg = err?.message || "Order failed or timed out — tap again to safely verify/retry.";
      setFeedback({ kind: "err", text: errMsg });
      toast.error(errMsg);
    } finally {
      setSubmitting(false);
    }
  };

  const buyPct = stock?.buy_pressure_pct ?? 50;
  const sellPct = Number((100 - buyPct).toFixed(1));
  const actionMeta = ACTION_META[tab];

  const estClosePnl =
    tab === "SELL" && existingLong && qty > 0 && estFillPrice > 0
      ? (estFillPrice - existingLong.avg_entry_price) * qty
      : tab === "COVER" && existingShort && qty > 0 && estFillPrice > 0
      ? (existingShort.avg_entry_price - estFillPrice) * qty
      : null;

  return (
    <section className="bg-[var(--tv-panel-glass)] border-t md:border-t-0 md:border-l lg:border-l-0 lg:border-t border-[var(--tv-border)] flex flex-col min-w-0 min-h-0 h-full lg:h-auto lg:max-h-full">
      {/* Compact Selected-Stock Header */}
      <div className="px-3 sm:px-3.5 py-2 sm:pt-2.5 sm:pb-2 bg-[var(--tv-chrome-secondary)] border-b border-[var(--tv-border)] shrink-0">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <CompanyIcon
              symbol={selectedSymbol}
              companyName={stock?.company_name}
              sector={stock?.sector}
              size="md"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-mono font-bold text-sm text-[var(--tv-yellow-text)]">{selectedSymbol}</span>
                {existingLong && (
                  <span className="px-1.5 py-0.2 rounded bg-[#12A88F]/12 text-[#12A88F] font-mono text-[10px] font-semibold">
                    L {existingLong.quantity}
                  </span>
                )}
                {existingShort && (
                  <span className="px-1.5 py-0.2 rounded bg-[#E5A900]/15 text-[#E5A900] font-mono text-[10px] font-semibold">
                    S {existingShort.quantity}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-[var(--tv-muted)] truncate">
                {stock?.company_name || selectedSymbol}
                {stock?.sector ? ` · ${stock.sector}` : ""}
              </div>
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="font-mono text-base font-bold text-[var(--tv-text)] tabular-nums leading-tight">
              ₹{price.toFixed(2)}
            </div>
            <div
              className={`font-mono text-[11px] font-medium tabular-nums inline-flex items-center justify-end gap-0.5 ${
                isUp ? "text-[#12A88F]" : "text-[#DC4C5A]"
              }`}
            >
              {isUp ? (
                <ArrowUpRight className="w-3 h-3" strokeWidth={2} />
              ) : (
                <ArrowDownRight className="w-3 h-3" strokeWidth={2} />
              )}
              <span>
                {absChg >= 0 ? "+" : ""}
                {absChg.toFixed(2)} ({isUp ? "+" : ""}
                {(stock?.change_pct ?? 0).toFixed(2)}%)
              </span>
            </div>
          </div>
        </div>

        {/* 30s Order Pressure Meter */}
        <div className="mt-1.5 sm:mt-2">
          <div className="flex items-center justify-between text-[10px] font-mono tabular-nums mb-1">
            <span
              title="Shares bought over the last 30 seconds — strong buying pushes price up"
              className="text-[#12A88F]"
            >
              Buy {stock?.buy_vol_30s ?? 0} ({buyPct.toFixed(0)}%)
            </span>
            <span
              title="30-second buying vs. selling volume split. More buying lifts price; more selling pushes it down."
              className="text-[var(--tv-muted)] uppercase tracking-wider text-[9px] inline-flex items-center gap-1 cursor-help"
            >
              <span>30s Flow</span>
              <Info className="w-2.5 h-2.5" strokeWidth={1.75} />
            </span>
            <span
              title="Shares sold/shorted over the last 30 seconds — strong selling pushes price down"
              className="text-[#DC4C5A]"
            >
              Sell {stock?.sell_vol_30s ?? 0} ({sellPct.toFixed(0)}%)
            </span>
          </div>
          <div className="h-1 w-full rounded-full bg-[#DC4C5A]/75 overflow-hidden flex">
            <div className="h-full bg-[#12A88F]" style={{ width: `${buyPct}%` }} />
          </div>
        </div>
      </div>

      {/* Inspector Tabs */}
      <div
        role="tablist"
        aria-label="Order ticket and key stats"
        className="grid grid-cols-2 bg-[var(--tv-surface)] border-b border-[var(--tv-border)] text-xs font-medium shrink-0"
      >
        <button
          type="button"
          role="tab"
          id="tab-trade"
          aria-selected={panelTab === "TRADE"}
          onClick={() => setPanelTab("TRADE")}
          className={`group py-2 sm:py-1.5 flex items-center justify-center gap-1.5 transition-colors ${
            panelTab === "TRADE"
              ? "text-[var(--tv-text)] font-semibold"
              : "text-[var(--tv-muted)] hover:text-[var(--tv-text)]"
          }`}
        >
          <span className={`w-5 h-5 gai-icon-plate ${panelTab === "TRADE" ? "gai-icon-plate-active" : ""}`}>
            <SlidersHorizontal className="w-3 h-3" strokeWidth={1.85} />
          </span>
          <span>Order Ticket</span>
        </button>
        <button
          type="button"
          role="tab"
          id="tab-stats"
          aria-selected={panelTab === "STATS"}
          onClick={() => setPanelTab("STATS")}
          className={`group py-2 sm:py-1.5 flex items-center justify-center gap-1.5 transition-colors ${
            panelTab === "STATS"
              ? "text-[var(--tv-text)] font-semibold"
              : "text-[var(--tv-muted)] hover:text-[var(--tv-text)]"
          }`}
        >
          <span className={`w-5 h-5 gai-icon-plate ${panelTab === "STATS" ? "gai-icon-plate-active" : ""}`}>
            <BarChart3 className="w-3 h-3" strokeWidth={1.85} />
          </span>
          <span>Key Stats</span>
        </button>
      </div>

      {/* Internally Scrollable Inspector Body (keeps both panels mounted to preserve scroll/focus) */}
      <div className="flex-1 min-h-0 overflow-y-auto scroller">
        {/* Panel 1: Order Ticket */}
        <div
          role="tabpanel"
          aria-labelledby="tab-trade"
          hidden={panelTab !== "TRADE"}
          className="p-2.5 sm:p-3 space-y-1.5 sm:space-y-2"
        >
          {/* 4 Distinct Trading Action States */}
          <div className="space-y-1">
            <div className="grid grid-cols-4 gap-1 bg-[var(--tv-bg)] p-1 rounded-lg border border-[var(--tv-border)]">
              {(["BUY", "SELL", "SHORT", "COVER"] as PreferredOrderSide[]).map((side) => {
                const active = tab === side;
                const meta = ACTION_META[side];
                return (
                  <button
                    key={side}
                    type="button"
                    title={meta.hint}
                    onClick={() => setTab(side)}
                    className={`py-1.5 sm:py-1 rounded-md text-xs sm:text-[11px] font-semibold tracking-wide transition-all duration-150 active:scale-[0.97] ${
                      active
                        ? meta.tabActiveClass
                        : "text-[var(--tv-muted)] hover:text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]"
                    }`}
                  >
                    {meta.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-[var(--tv-muted)] leading-snug">{actionMeta.hint}</p>
          </div>

          {/* Quantity Control */}
          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <label htmlFor="order-qty" className="text-[var(--tv-muted)]">
                Shares (1–40)
              </label>
              <span className="font-mono text-[var(--tv-muted)] tabular-nums">
                {tab === "SELL" ? "Held: " : tab === "COVER" ? "Shorted: " : "Max: "}
                <strong className="text-[var(--tv-yellow-text)]">{maxAllowedQty}</strong>
              </span>
            </div>

            <div className="flex items-center rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] focus-within:border-[#FFC400] transition-colors overflow-hidden">
              <button
                type="button"
                onClick={() => setClampedQty((qty || 1) - 1)}
                disabled={qty <= 1}
                aria-label="Decrease quantity"
                className="px-3.5 sm:px-3 py-1.5 sm:py-1 text-[var(--tv-muted)] hover:text-[var(--tv-yellow-text)] hover:bg-[var(--tv-elevated)] disabled:opacity-35 active:scale-95 transition-all"
              >
                <Minus className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
              <input
                id="order-qty"
                type="number"
                inputMode="numeric"
                min={1}
                max={40}
                value={qtyText}
                onChange={(e) => setQtyText(e.target.value)}
                onBlur={() => {
                  if (!Number.isFinite(parsedQty) || parsedQty < 1) setQtyText("1");
                  else if (parsedQty > 40) setQtyText("40");
                  else setQtyText(String(Math.floor(parsedQty)));
                }}
                className="w-full py-1.5 sm:py-1 bg-transparent font-mono text-base sm:text-sm font-semibold text-center text-[var(--tv-text)] tabular-nums focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setClampedQty((qty || 0) + 1)}
                disabled={qty >= 40}
                aria-label="Increase quantity"
                className="px-3.5 sm:px-3 py-1.5 sm:py-1 text-[var(--tv-muted)] hover:text-[var(--tv-yellow-text)] hover:bg-[var(--tv-elevated)] disabled:opacity-35 active:scale-95 transition-all"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1.5 mt-1 sm:mt-1.5">
              {[0.25, 0.5, 0.75, 1.0].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  disabled={maxAllowedQty <= 0}
                  onClick={() => applyPct(pct)}
                  className="py-1.5 sm:py-1 rounded-md bg-[var(--tv-bg)] hover:bg-[var(--tv-elevated)] border border-[var(--tv-border)] hover:border-[#FFC400]/50 text-xs sm:text-[10px] font-mono font-medium text-[var(--tv-muted)] hover:text-[var(--tv-yellow-text)] disabled:opacity-35 active:scale-[0.96] transition-all duration-150"
                >
                  {pct === 1.0 ? "MAX" : `${pct * 100}%`}
                </button>
              ))}
            </div>
          </div>

          {/* Order Calculation Summary */}
          <div className="bg-[var(--tv-bg-secondary)] border border-[var(--tv-border)] rounded-lg px-2.5 py-1.5 space-y-1 text-[11px]">
            <div className="flex justify-between">
              <span
                title="Estimated fill price including 0.25% bid/ask spread and order size price impact."
                className="text-[var(--tv-muted)] inline-flex items-center gap-1 cursor-help"
              >
                <span>Est. Fill Price</span>
                <Info className="w-3 h-3 opacity-80" strokeWidth={1.75} />
              </span>
              <span className="font-mono font-semibold text-[var(--tv-text)] tabular-nums">
                ₹{estFillPrice.toFixed(2)}
              </span>
            </div>

            <div className="flex justify-between">
              <span
                title={
                  tab === "SHORT"
                    ? "100% of estimated short fill value is held as collateral until you COVER."
                    : "Estimated rupee value including 0.25% spread and price impact."
                }
                className={`text-[var(--tv-muted)] inline-flex items-center gap-1 ${
                  tab === "SHORT" ? "cursor-help" : ""
                }`}
              >
                <span>{tab === "SHORT" ? "Margin Escrow (100%)" : "Order Value"}</span>
                {tab === "SHORT" && <Info className="w-3 h-3 opacity-80" strokeWidth={1.75} />}
              </span>
              <span className="font-mono font-semibold text-[var(--tv-text)] tabular-nums">
                ₹{orderValue.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            {tab === "BUY" || tab === "SHORT" ? (
              <>
                <div className="flex justify-between">
                  <span className="text-[var(--tv-muted)]">Free Cash</span>
                  <span className="font-mono text-[var(--tv-text)] tabular-nums">
                    ₹{cash.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--tv-muted)]">Cash After Order</span>
                  <span
                    className={`font-mono font-medium tabular-nums ${
                      cash - orderValue >= 0 ? "text-[var(--tv-muted)]" : "text-[#DC4C5A]"
                    }`}
                  >
                    {formatSignedInr(cash - orderValue, false)}
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="flex justify-between">
                  <span className="text-[var(--tv-muted)]">
                    {tab === "SELL" ? "Avg Long Entry" : "Avg Short Entry"}
                  </span>
                  <span className="font-mono text-[var(--tv-text)] tabular-nums">
                    {tab === "SELL"
                      ? existingLong
                        ? `₹${existingLong.avg_entry_price.toFixed(2)}`
                        : "—"
                      : existingShort
                      ? `₹${existingShort.avg_entry_price.toFixed(2)}`
                      : "—"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span
                    title="Projected profit or loss on this exit based on your average entry price vs. estimated fill price."
                    className="text-[var(--tv-muted)] inline-flex items-center gap-1 cursor-help"
                  >
                    <span>Est. Realized P&amp;L</span>
                    <Info className="w-3 h-3 opacity-80" strokeWidth={1.75} />
                  </span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      estClosePnl === null
                        ? "text-[var(--tv-muted)]"
                        : estClosePnl >= 0
                        ? "text-[#12A88F]"
                        : "text-[#DC4C5A]"
                    }`}
                  >
                    {estClosePnl === null ? "—" : formatSignedInr(estClosePnl, true)}
                  </span>
                </div>
              </>
            )}
          </div>

          {/* Status & Validation */}
          {isFrozen && (
            <div className="px-2.5 py-1.5 rounded-lg bg-[#DC4C5A]/10 border border-[#DC4C5A]/30 flex items-center gap-2 text-[11px] text-[#DC4C5A]">
              <Lock className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
              <span>Your trading account is frozen by Admin.</span>
            </div>
          )}

          {!isMarketOpen && (
            <div className="px-2.5 py-1.5 rounded-lg bg-[var(--tv-yellow-tint)] border border-[var(--tv-yellow-border)] flex items-center gap-2 text-[11px] text-[var(--tv-yellow-text)]">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
              <span>Market trading is currently paused by Admin.</span>
            </div>
          )}

          {!isFrozen && isMarketOpen && validationError && (
            <div className="px-2.5 py-1.5 rounded-lg bg-[var(--tv-bg-secondary)] border border-[var(--tv-border)] text-[11px] text-[var(--tv-muted)]">
              {validationError}
            </div>
          )}

          <button
            type="button"
            disabled={submitting || !isMarketOpen || isFrozen || Boolean(validationError)}
            onClick={handleSubmit}
            className={`w-full py-2.5 sm:py-2 rounded-lg font-semibold text-sm sm:text-xs tracking-wide inline-flex items-center justify-center gap-2 transition-all duration-150 hover:brightness-110 active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100 ${actionMeta.submitClass}`}
          >
            {submitting && <span className="gai-spinner" aria-hidden="true" />}
            <span>
              {submitting
                ? "Executing Order..."
                : `${actionMeta.verb} ${qty} ${selectedSymbol} · ₹${orderValue.toLocaleString("en-IN", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}`}
            </span>
          </button>

          {feedback && (
            <div
              role="status"
              className={`gai-panel-enter px-2.5 py-1.5 rounded-lg border flex items-start gap-2 text-[11px] ${
                feedback.kind === "ok"
                  ? "bg-[#12A88F]/10 border-[#12A88F]/30 text-[#12A88F]"
                  : "bg-[#DC4C5A]/10 border-[#DC4C5A]/30 text-[#DC4C5A]"
              }`}
            >
              {feedback.kind === "ok" ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" strokeWidth={1.75} />
              ) : (
                <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" strokeWidth={1.75} />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {tab === "SHORT" && !validationError && !feedback && (
            <p className="text-[10px] text-[var(--tv-muted)] flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-[#E5A900] shrink-0" strokeWidth={1.75} />
              <span>Auto-liquidates if price rises +80% above entry.</span>
            </p>
          )}
        </div>

        {/* Panel 2: Key Stats */}
        <div
          role="tabpanel"
          aria-labelledby="tab-stats"
          hidden={panelTab !== "STATS"}
          className="p-3 space-y-2 text-[11px]"
        >
          <div className="p-2.5 rounded-lg bg-[var(--tv-bg-secondary)] border border-[var(--tv-border)] flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <CompanyIcon
                symbol={selectedSymbol}
                companyName={stock?.company_name}
                sector={stock?.sector}
                size="sm"
              />
              <div className="min-w-0">
                <div className="font-medium text-[var(--tv-text)] truncate">
                  {stock?.company_name || selectedSymbol}
                </div>
                {stock?.sector && (
                  <div className="text-[10px] text-[var(--tv-muted)] truncate">{stock.sector}</div>
                )}
              </div>
            </div>
            <span className="px-1.5 py-0.5 rounded bg-[var(--tv-yellow-tint)] border border-[var(--tv-yellow-border)] font-mono text-[10px] font-semibold text-[var(--tv-yellow-text)] shrink-0">
              {selectedSymbol}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <div
              title="Initial listing price of this stock at market open."
              className="p-2.5 rounded-lg bg-[var(--tv-bg-secondary)] border border-[var(--tv-border)] hover:border-[#FFC400]/35 transition-colors"
            >
              <div className="text-[10px] text-[var(--tv-muted)] flex items-center gap-1">
                <Tag className="w-3 h-3" strokeWidth={1.75} />
                <span>Base Price</span>
              </div>
              <div className="font-mono font-semibold text-[var(--tv-text)] mt-0.5 tabular-nums">
                ₹{(stock?.base_price ?? 0).toFixed(2)}
              </div>
            </div>
            <div
              title="Equilibrium target price under the active market scenario around which the stock mean-reverts."
              className="p-2.5 rounded-lg bg-[var(--tv-bg-secondary)] border border-[var(--tv-border)] hover:border-[#FFC400]/35 transition-colors cursor-help"
            >
              <div className="text-[10px] text-[var(--tv-muted)] flex items-center gap-1">
                <Crosshair className="w-3 h-3 text-[var(--tv-yellow-text)]" strokeWidth={1.75} />
                <span>Anchor Price</span>
              </div>
              <div className="font-mono font-semibold text-[var(--tv-text)] mt-0.5 tabular-nums">
                ₹{(stock?.anchor_price ?? 0).toFixed(2)}
              </div>
            </div>
            <div
              title="Price-to-Earnings valuation multiple from company fundamentals."
              className="p-2.5 rounded-lg bg-[var(--tv-bg-secondary)] border border-[var(--tv-border)] hover:border-[#FFC400]/35 transition-colors"
            >
              <div className="text-[10px] text-[var(--tv-muted)] flex items-center gap-1">
                <Percent className="w-3 h-3" strokeWidth={1.75} />
                <span>P/E Ratio</span>
              </div>
              <div className="font-mono font-semibold text-[var(--tv-text)] mt-0.5 tabular-nums">
                {stock?.pe_ratio && stock.pe_ratio > 0 ? `${stock.pe_ratio}x` : "N/A (Loss)"}
              </div>
            </div>
            <div
              title="Total shares traded across all floor participants and bots this session."
              className="p-2.5 rounded-lg bg-[var(--tv-bg-secondary)] border border-[var(--tv-border)] hover:border-[#FFC400]/35 transition-colors"
            >
              <div className="text-[10px] text-[var(--tv-muted)] flex items-center gap-1">
                <Activity className="w-3 h-3" strokeWidth={1.75} />
                <span>Session Volume</span>
              </div>
              <div className="font-mono font-semibold text-[var(--tv-text)] mt-0.5 tabular-nums">
                {(stock?.total_volume ?? 0).toLocaleString("en-IN")} sh
              </div>
            </div>
            <div
              title="Max allowed value in a single stock (35% of your portfolio net worth or ₹25,000 base)."
              className="p-2.5 rounded-lg bg-[var(--tv-bg-secondary)] border border-[var(--tv-border)] hover:border-[#FFC400]/35 transition-colors cursor-help"
            >
              <div className="text-[10px] text-[var(--tv-muted)] flex items-center gap-1">
                <Shield className="w-3 h-3" strokeWidth={1.75} />
                <span>35% Position Cap</span>
              </div>
              <div className="font-mono font-semibold text-[var(--tv-text)] mt-0.5 tabular-nums">
                ₹{maxSingleCap.toLocaleString("en-IN", { maximumFractionDigits: 0 })}
              </div>
            </div>
            <div
              title="Your current open LONG or SHORT shares in this ticker."
              className="p-2.5 rounded-lg bg-[var(--tv-bg-secondary)] border border-[var(--tv-border)] hover:border-[#FFC400]/35 transition-colors"
            >
              <div className="text-[10px] text-[var(--tv-muted)] flex items-center gap-1">
                <Briefcase className="w-3 h-3" strokeWidth={1.75} />
                <span>Open Position</span>
              </div>
              <div className="font-mono font-semibold text-[var(--tv-text)] mt-0.5 tabular-nums truncate">
                {existingLong && existingShort
                  ? `L ${existingLong.quantity} · S ${existingShort.quantity}`
                  : existingLong
                  ? `LONG ${existingLong.quantity}`
                  : existingShort
                  ? `SHORT ${existingShort.quantity}`
                  : "None"}
              </div>
            </div>
            <div
              title="Current macroeconomic phase active on the GENESIS exchange floor."
              className="col-span-2 p-2.5 rounded-lg bg-[var(--tv-bg-secondary)] border border-[var(--tv-border)] flex items-center justify-between gap-3 cursor-help"
            >
              <span className="text-[10px] text-[var(--tv-muted)] shrink-0 flex items-center gap-1">
                <Compass className="w-3 h-3 text-[var(--tv-yellow-text)]" strokeWidth={1.75} />
                <span>Market Scenario</span>
              </span>
              <span className="text-[var(--tv-text)] font-medium truncate">{activeScenarioName}</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
