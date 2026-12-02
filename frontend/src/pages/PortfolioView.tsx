import { useRef, useState } from "react";
import { ArrowUpRight, Briefcase, History, Info, Layers, ShieldCheck, TrendingUp, Wallet } from "lucide-react";
import { toast } from "sonner";
import { apiFetch, formatSignedInr } from "../lib/gateway";
import { HoldingItem } from "../lib/types";
import { useMarketStore } from "../store/useMarketStore";
import { CompanyIcon } from "../components/CompanyIcon";

interface Props {
  onOpenTickerInFloor: (symbol: string) => void;
}

function formatInr(val: number): string {
  return val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getActionBadgeClass(action: string): string {
  if (action === "BUY") return "bg-[#12A88F]/12 text-[#12A88F]";
  if (action === "SELL") return "bg-[#DC4C5A]/12 text-[#DC4C5A]";
  if (action === "COVER") return "bg-[#4C82EB]/15 text-[#4C82EB]";
  return "bg-[#E5A900]/15 text-[#E5A900]";
}

export function PortfolioView({ onOpenTickerInFloor }: Props) {
  const [exitingKey, setExitingKey] = useState<string | null>(null);
  const portfolio = useMarketStore((s) => s.portfolio);
  const transactions = useMarketStore((s) => s.transactions);
  const stocks = useMarketStore((s) => s.stocks);
  const applyPortfolioUpdate = useMarketStore((s) => s.applyPortfolioUpdate);
  const resetSession = useMarketStore((s) => s.resetSession);
  const pendingExitsRef = useRef<Record<string, string>>({});

  const holdings = portfolio?.holdings ?? [];
  const cash = portfolio?.cash_balance ?? 0;
  const collateral = portfolio?.collateral_locked ?? 0;
  const longVal = portfolio?.long_value ?? 0;
  const netWorth = portfolio?.net_worth ?? 25000;
  const totalCredited = portfolio?.total_credited ?? 25000;
  const totalPnl = netWorth - totalCredited;
  const totalPnlPct = totalCredited > 0 ? (totalPnl / totalCredited) * 100 : 0;
  const totalSharesHeld = holdings.reduce((sum, h) => sum + h.quantity, 0);

  const handleExitPosition = async (h: HoldingItem) => {
    const key = `${h.symbol}-${h.position_type}`;
    setExitingKey(key);
    const exitAction = h.position_type === "LONG" ? "SELL" : "COVER";
    const sig = `${key}:${h.quantity}`;
    if (!pendingExitsRef.current[sig]) {
      pendingExitsRef.current[sig] = crypto.randomUUID ? crypto.randomUUID() : `pf-exit-${Date.now()}-${Math.random()}`;
    }
    const clientOrderId = pendingExitsRef.current[sig];
    try {
      const res = await apiFetch<any>("/api/v1/trade/order", {
        method: "POST",
        timeoutMs: 15000,
        body: JSON.stringify({
          symbol: h.symbol,
          action: exitAction,
          quantity: h.quantity,
          client_order_id: clientOrderId,
        }),
      });
      delete pendingExitsRef.current[sig];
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
      toast.success(`Closed ${h.quantity} ${h.symbol} (${h.position_type}) @ ₹${res.execution_price.toFixed(2)}`);
    } catch (err: any) {
      if (err?.status === 401) {
        resetSession(true);
        toast.error("Session expired — please sign in again.");
        return;
      }
      if (typeof err?.status === "number" && err.status >= 400 && err.status < 500) {
        delete pendingExitsRef.current[sig];
      }
      toast.error(err?.message || "Failed to close position");
    } finally {
      setExitingKey(null);
    }
  };

  return (
    <div className="relative z-10 gai-panel-enter flex-1 p-3 sm:p-4 md:p-6 pb-20 md:pb-6 overflow-y-auto scroller bg-transparent text-[var(--tv-text)]">
      <div className="max-w-7xl mx-auto space-y-5">
        {/* Clean Section Header */}
        <div className="flex items-baseline justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-semibold tracking-tight text-[var(--tv-text)]">Portfolio</h1>
              <span className="px-1.5 py-0.5 rounded bg-[var(--tv-yellow-tint)] border border-[var(--tv-yellow-border)] font-mono text-[10px] font-semibold text-[var(--tv-yellow-warm)]">
                G-Ai Account
              </span>
            </div>
            <p className="text-xs text-[var(--tv-muted)] mt-0.5">
              Live account valuation, open holdings, and trade ledger
            </p>
          </div>
          <span className="text-[11px] font-mono text-[var(--tv-muted)] hidden sm:inline-flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FFC400]" aria-hidden="true" />
            Mark-to-market live feed
          </span>
        </div>

        {/* Financial Summary Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-[var(--tv-border)] rounded-xl bg-[var(--tv-panel-glass)] divide-y sm:divide-y-0 sm:divide-x divide-[var(--tv-border)] overflow-hidden">
          <div
            title="Cash + Long stock value + Short collateral escrow + Unrealized P&L"
            className="p-5 border-t-2 border-t-[#FFC400]"
          >
            <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--tv-muted)] flex items-center gap-2">
              <span className="w-6 h-6 gai-icon-plate gai-icon-plate-active shrink-0">
                <TrendingUp className="w-3.5 h-3.5" strokeWidth={1.9} />
              </span>
              <span>Total Net Worth</span>
            </div>
            <div className="text-2xl font-mono font-semibold text-[var(--tv-text)] mt-1.5 tabular-nums">
              ₹{formatInr(netWorth)}
            </div>
            <div
              className={`text-xs font-mono font-medium mt-1 tabular-nums ${
                totalPnl >= 0 ? "text-[#12A88F]" : "text-[#DC4C5A]"
              }`}
            >
              {formatSignedInr(totalPnl, true)} ({totalPnl >= 0 ? "+" : ""}
              {totalPnlPct.toFixed(2)}%)
            </div>
          </div>

          <div
            title="Cash immediately available for BUY orders or 100% SHORT escrow"
            className="p-5"
          >
            <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--tv-muted)] flex items-center gap-2">
              <span className="w-6 h-6 gai-icon-plate shrink-0">
                <Wallet className="w-3.5 h-3.5" strokeWidth={1.8} />
              </span>
              <span>Available Free Cash</span>
            </div>
            <div className="text-2xl font-mono font-semibold text-[var(--tv-text)] mt-1.5 tabular-nums">
              ₹{formatInr(cash)}
            </div>
            <div className="text-xs text-[var(--tv-muted)] font-mono mt-1 tabular-nums">
              Credited ₹{formatInr(totalCredited)}
            </div>
          </div>

          <div
            title="Long Equity is the market value of owned shares. Escrow is 100% cash collateral locked for open SHORT positions."
            className="p-5 cursor-help"
          >
            <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--tv-muted)] flex items-center gap-2">
              <span className="w-6 h-6 gai-icon-plate shrink-0">
                <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.8} />
              </span>
              <span>Deployed Equity &amp; Escrow</span>
              <Info className="w-3 h-3 opacity-80" strokeWidth={1.75} />
            </div>
            <div className="text-2xl font-mono font-semibold text-[var(--tv-text)] mt-1.5 tabular-nums">
              ₹{formatInr(longVal + collateral)}
            </div>
            <div className="text-xs text-[var(--tv-muted)] font-mono mt-1 tabular-nums">
              Long ₹{formatInr(longVal)} · Escrow ₹{formatInr(collateral)}
            </div>
          </div>

          <div className="p-5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--tv-muted)] flex items-center gap-2">
              <span className="w-6 h-6 gai-icon-plate shrink-0">
                <Layers className="w-3.5 h-3.5" strokeWidth={1.8} />
              </span>
              <span>Open Positions</span>
            </div>
            <div className="text-2xl font-mono font-semibold text-[var(--tv-text)] mt-1.5 tabular-nums">
              {holdings.length}
            </div>
            <div className="text-xs text-[var(--tv-muted)] font-mono mt-1 tabular-nums">
              {totalSharesHeld} shares held
            </div>
          </div>
        </div>

        {/* Open Holdings Table with Unique Company Icons */}
        <section className="bg-[var(--tv-chrome)] border border-[var(--tv-border)] rounded-xl overflow-hidden">
          <div className="px-5 py-3 bg-[var(--tv-chrome-secondary)] border-b border-[var(--tv-border)] flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--tv-text)]">
              Open Positions ({holdings.length})
            </h2>
          </div>

          {holdings.length === 0 ? (
            <div className="px-5 py-9 flex flex-col items-center justify-center text-center gap-2">
              <span className="w-9 h-9 gai-icon-plate gai-icon-plate-active">
                <Briefcase className="w-4 h-4" strokeWidth={1.8} />
              </span>
              <div className="text-xs font-medium text-[var(--tv-text)]">No open positions</div>
              <p className="text-xs text-[var(--tv-muted)]">
                Switch to Terminal to enter a LONG (BUY) or SHORT position.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Cards (< sm) */}
              <div className="sm:hidden divide-y divide-[var(--tv-border)]">
                {holdings.map((h) => {
                  const key = `${h.symbol}-${h.position_type}`;
                  const info = stocks[h.symbol];
                  const isProfit = h.unrealized_pnl >= 0;
                  const exitVerb = h.position_type === "LONG" ? "Sell" : "Cover";
                  return (
                    <div key={key} className="p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <CompanyIcon
                            symbol={h.symbol}
                            companyName={info?.company_name}
                            sector={info?.sector}
                            size="md"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-bold text-sm text-[var(--tv-text)]">{h.symbol}</span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                  h.position_type === "LONG"
                                    ? "bg-[#12A88F]/12 text-[#12A88F]"
                                    : "bg-[#E5A900]/15 text-[#E5A900]"
                                }`}
                              >
                                {h.position_type}
                              </span>
                            </div>
                            <div className="text-[11px] text-[var(--tv-muted)] truncate">
                              {info?.company_name || h.symbol}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onOpenTickerInFloor(h.symbol)}
                            className="px-2 py-1 rounded-md bg-[var(--tv-bg)] border border-[var(--tv-border)] hover:border-[#FFC400]/55 hover:text-[var(--tv-yellow-text)] text-[var(--tv-text)] text-[11px] font-medium inline-flex items-center gap-1 active:scale-95 transition-all"
                          >
                            Chart <ArrowUpRight className="w-3 h-3" strokeWidth={1.75} />
                          </button>
                          <button
                            type="button"
                            disabled={exitingKey === key}
                            onClick={() => handleExitPosition(h)}
                            title={`${exitVerb} all ${h.quantity} shares`}
                            className="px-2 py-1 rounded-md bg-[#DC4C5A]/12 hover:bg-[#DC4C5A] text-[#DC4C5A] hover:text-white text-[11px] font-semibold active:scale-95 transition-all disabled:opacity-50"
                          >
                            {exitingKey === key ? "Closing..." : "Close"}
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums bg-[var(--tv-bg-secondary)] rounded-lg p-2.5 border border-[var(--tv-border)]">
                        <div>
                          <span className="text-[10px] text-[var(--tv-muted)] block">Qty · Avg Entry</span>
                          <span className="text-[var(--tv-text)]">
                            {h.quantity}/40 @ ₹{h.avg_entry_price.toFixed(2)}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-[10px] text-[var(--tv-muted)] block">Last · Value</span>
                          <span className="text-[var(--tv-text)]">
                            ₹{h.current_price.toFixed(2)} · ₹{formatInr(h.market_value)}
                          </span>
                        </div>
                        <div className="col-span-2 flex items-center justify-between pt-1 border-t border-[var(--tv-border)]/60">
                          <span className="text-[10px] text-[var(--tv-muted)]">Unrealized P&amp;L</span>
                          <span className={`font-semibold ${isProfit ? "text-[#12A88F]" : "text-[#DC4C5A]"}`}>
                            {formatSignedInr(h.unrealized_pnl, true)} ({isProfit ? "+" : ""}
                            {h.pnl_pct.toFixed(2)}%)
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop & Tablet Table (sm+) */}
              <div className="hidden sm:block overflow-x-auto scroller">
              <table className="w-full text-left border-separate border-spacing-0 text-xs">
                <thead className="bg-[var(--tv-bg-secondary)] text-[10px] uppercase tracking-wider text-[var(--tv-muted)]">
                  <tr>
                    <th className="py-2.5 px-5 border-b border-[var(--tv-border)] font-medium">Company</th>
                    <th className="py-2.5 px-3 border-b border-[var(--tv-border)] font-medium">Side</th>
                    <th className="py-2.5 px-3 border-b border-[var(--tv-border)] text-right font-medium">Qty</th>
                    <th className="py-2.5 px-3 border-b border-[var(--tv-border)] text-right font-medium">Avg Entry</th>
                    <th className="py-2.5 px-3 border-b border-[var(--tv-border)] text-right font-medium">Last</th>
                    <th className="py-2.5 px-3 border-b border-[var(--tv-border)] text-right font-medium">Value</th>
                    <th className="py-2.5 px-3 border-b border-[var(--tv-border)] text-right font-medium">Unrealized P&amp;L</th>
                    <th className="py-2.5 px-5 border-b border-[var(--tv-border)] text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--tv-border)]/45">
                  {holdings.map((h) => {
                    const key = `${h.symbol}-${h.position_type}`;
                    const info = stocks[h.symbol];
                    const isProfit = h.unrealized_pnl >= 0;
                    const exitVerb = h.position_type === "LONG" ? "Sell" : "Cover";
                    return (
                      <tr key={key} className="hover:bg-[var(--tv-elevated)]/55 transition-colors">
                        <th scope="row" className="py-3 px-5 text-left font-normal">
                          <div className="flex items-center gap-2.5">
                            <CompanyIcon
                              symbol={h.symbol}
                              companyName={info?.company_name}
                              sector={info?.sector}
                              size="md"
                            />
                            <div className="min-w-0">
                              <div className="font-mono font-semibold text-[13px] text-[var(--tv-text)]">
                                {h.symbol}
                              </div>
                              <div className="text-[11px] text-[var(--tv-muted)] truncate">
                                {info?.company_name || h.symbol}
                                {info?.sector ? ` · ${info.sector}` : ""}
                              </div>
                            </div>
                          </div>
                        </th>
                        <td className="py-3 px-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                              h.position_type === "LONG"
                                ? "bg-[#12A88F]/12 text-[#12A88F]"
                                : "bg-[#E5A900]/15 text-[#E5A900]"
                            }`}
                          >
                            {h.position_type}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-semibold text-[var(--tv-text)] tabular-nums">
                          {h.quantity} / 40
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[var(--tv-muted)] tabular-nums">
                          ₹{h.avg_entry_price.toFixed(2)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-semibold text-[var(--tv-text)] tabular-nums">
                          ₹{h.current_price.toFixed(2)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[var(--tv-text)] tabular-nums">
                          ₹{formatInr(h.market_value)}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono font-semibold tabular-nums ${
                            isProfit ? "text-[#12A88F]" : "text-[#DC4C5A]"
                          }`}
                        >
                          {formatSignedInr(h.unrealized_pnl, true)} ({isProfit ? "+" : ""}
                          {h.pnl_pct.toFixed(2)}%)
                        </td>
                        <td className="py-3 px-5 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onOpenTickerInFloor(h.symbol)}
                            className="px-2.5 py-1 rounded-md bg-[var(--tv-bg)] hover:bg-[var(--tv-elevated)] border border-[var(--tv-border)] hover:border-[#FFC400]/55 text-[var(--tv-text)] hover:text-[var(--tv-yellow-text)] text-[11px] font-medium inline-flex items-center gap-1 active:scale-95 transition-all"
                          >
                            Chart <ArrowUpRight className="w-3 h-3" strokeWidth={1.75} />
                          </button>
                          <button
                            type="button"
                            disabled={exitingKey === key}
                            onClick={() => handleExitPosition(h)}
                            title={`${exitVerb} all ${h.quantity} shares`}
                            className="px-2.5 py-1 rounded-md bg-[#DC4C5A]/12 hover:bg-[#DC4C5A] text-[#DC4C5A] hover:text-white text-[11px] font-semibold active:scale-95 transition-all disabled:opacity-50"
                          >
                            {exitingKey === key ? "Closing..." : "Close 100%"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          )}
        </section>

        {/* Executed Trade History with Company Icons */}
        <section className="bg-[var(--tv-chrome)] border border-[var(--tv-border)] rounded-xl overflow-hidden">
          <div className="px-5 py-3 bg-[var(--tv-chrome-secondary)] border-b border-[var(--tv-border)] flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--tv-text)]">
              Executed Trade History ({transactions.length})
            </h2>
          </div>

          {transactions.length === 0 ? (
            <div className="px-5 py-9 flex flex-col items-center justify-center text-center gap-2">
              <span className="w-9 h-9 gai-icon-plate gai-icon-plate-active">
                <History className="w-4 h-4" strokeWidth={1.8} />
              </span>
              <div className="text-xs font-medium text-[var(--tv-text)]">No executed trades yet</div>
              <p className="text-xs text-[var(--tv-muted)]">
                Filled BUY, SELL, SHORT, and COVER orders will appear here with fill price and realized P&amp;L.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Order History Cards (< sm) */}
              <div className="sm:hidden divide-y divide-[var(--tv-border)]">
                {transactions.map((t) => {
                  const info = stocks[t.symbol];
                  return (
                    <div key={t.id} className="p-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenTickerInFloor(t.symbol)}
                          className="flex items-center gap-2 text-left min-w-0"
                        >
                          <CompanyIcon
                            symbol={t.symbol}
                            companyName={info?.company_name}
                            sector={info?.sector}
                            size="sm"
                          />
                          <span className="font-mono font-semibold text-xs text-[var(--tv-text)]">{t.symbol}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded font-mono font-semibold text-[10px] ${getActionBadgeClass(
                              t.action
                            )}`}
                          >
                            {t.action}
                          </span>
                        </button>
                        <span className="font-mono text-[10px] text-[var(--tv-muted)] tabular-nums shrink-0">
                          {new Date(t.created_at).toLocaleTimeString("en-IN", { hour12: false })}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                        <span className="text-[var(--tv-text)]">
                          {t.quantity} @ ₹{t.execution_price.toFixed(2)}
                        </span>
                        <span className="text-[var(--tv-muted)]">₹{formatInr(t.total_amount)}</span>
                      </div>
                      {t.realized_pnl !== 0 && (
                        <div
                          className={`text-xs font-mono font-semibold text-right tabular-nums ${
                            t.realized_pnl > 0 ? "text-[#12A88F]" : "text-[#DC4C5A]"
                          }`}
                        >
                          Realized: {formatSignedInr(t.realized_pnl, true)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop & Tablet Table (sm+) */}
              <div className="hidden sm:block overflow-x-auto scroller max-h-[320px]">
              <table className="w-full text-left border-separate border-spacing-0 text-xs">
                <thead className="sticky top-0 bg-[var(--tv-bg-secondary)] text-[10px] uppercase tracking-wider text-[var(--tv-muted)]">
                  <tr>
                    <th className="py-2.5 px-5 border-b border-[var(--tv-border)] font-medium">Time</th>
                    <th className="py-2.5 px-3 border-b border-[var(--tv-border)] font-medium">Company</th>
                    <th className="py-2.5 px-3 border-b border-[var(--tv-border)] font-medium">Action</th>
                    <th className="py-2.5 px-3 border-b border-[var(--tv-border)] text-right font-medium">Qty</th>
                    <th className="py-2.5 px-3 border-b border-[var(--tv-border)] text-right font-medium">Fill Price</th>
                    <th className="py-2.5 px-3 border-b border-[var(--tv-border)] text-right font-medium">Value</th>
                    <th className="py-2.5 px-5 border-b border-[var(--tv-border)] text-right font-medium">Realized P&amp;L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--tv-border)]/45">
                  {transactions.map((t) => {
                    const info = stocks[t.symbol];
                    return (
                      <tr key={t.id} className="hover:bg-[var(--tv-elevated)]/45 transition-colors">
                        <td className="py-2.5 px-5 font-mono text-[11px] text-[var(--tv-muted)] tabular-nums">
                          {new Date(t.created_at).toLocaleTimeString("en-IN", { hour12: false })}
                        </td>
                        <th scope="row" className="py-2.5 px-3 font-normal text-left">
                          <button
                            type="button"
                            onClick={() => onOpenTickerInFloor(t.symbol)}
                            className="flex items-center gap-2 text-left group transition-colors"
                          >
                            <CompanyIcon
                              symbol={t.symbol}
                              companyName={info?.company_name}
                              sector={info?.sector}
                              size="sm"
                            />
                            <span className="font-mono font-semibold text-[var(--tv-text)] group-hover:text-[var(--tv-yellow-text)] transition-colors">
                              {t.symbol}
                            </span>
                            {info?.company_name && (
                              <span className="hidden md:inline text-[11px] text-[var(--tv-muted)] truncate max-w-[160px]">
                                {info.company_name}
                              </span>
                            )}
                          </button>
                        </th>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-1.5 py-0.5 rounded font-mono font-semibold text-[10px] ${getActionBadgeClass(
                              t.action
                            )}`}
                          >
                            {t.action}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[var(--tv-text)]">
                          {t.quantity}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[var(--tv-text)]">
                          ₹{t.execution_price.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[var(--tv-muted)]">
                          ₹{formatInr(t.total_amount)}
                        </td>
                        <td
                          className={`py-2.5 px-5 text-right font-mono tabular-nums ${
                            t.realized_pnl > 0
                              ? "text-[#12A88F]"
                              : t.realized_pnl < 0
                              ? "text-[#DC4C5A]"
                              : "text-[var(--tv-muted)]"
                          }`}
                        >
                          {t.realized_pnl !== 0 ? formatSignedInr(t.realized_pnl, true) : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
