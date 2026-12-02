import { useRef, useState } from "react";
import { Briefcase, ChevronDown, ChevronUp, History, Info } from "lucide-react";
import { toast } from "sonner";
import { apiFetch, formatSignedInr } from "../lib/gateway";
import { HoldingItem } from "../lib/types";
import { useMarketStore } from "../store/useMarketStore";
import { CompanyIcon } from "./CompanyIcon";

function getActionBadgeClass(action: string): string {
  if (action === "BUY") return "bg-[#12A88F]/12 text-[#12A88F]";
  if (action === "SELL") return "bg-[#DC4C5A]/12 text-[#DC4C5A]";
  if (action === "COVER") return "bg-[#4C82EB]/15 text-[#4C82EB]";
  return "bg-[#E5A900]/15 text-[#E5A900]";
}

export function HoldingsBlotter() {
  const [activeTab, setActiveTab] = useState<"POSITIONS" | "ORDERS">("POSITIONS");
  const [collapsed, setCollapsed] = useState(false);
  const [exitingKey, setExitingKey] = useState<string | null>(null);

  const portfolio = useMarketStore((s) => s.portfolio);
  const transactions = useMarketStore((s) => s.transactions);
  const stocks = useMarketStore((s) => s.stocks);
  const selectedSymbol = useMarketStore((s) => s.selectedSymbol);
  const setSelectedSymbol = useMarketStore((s) => s.setSelectedSymbol);
  const applyPortfolioUpdate = useMarketStore((s) => s.applyPortfolioUpdate);
  const resetSession = useMarketStore((s) => s.resetSession);
  const pendingExitsRef = useRef<Record<string, string>>({});

  const handleQuickExit = async (h: HoldingItem) => {
    const key = `${h.symbol}-${h.position_type}`;
    setExitingKey(key);
    const exitAction = h.position_type === "LONG" ? "SELL" : "COVER";
    const sig = `${key}:${h.quantity}`;
    if (!pendingExitsRef.current[sig]) {
      pendingExitsRef.current[sig] = crypto.randomUUID ? crypto.randomUUID() : `exit-${Date.now()}-${Math.random()}`;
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

  const holdings = portfolio?.holdings ?? [];

  return (
    <section className="order-4 lg:order-none bg-[var(--tv-chrome)] border-t border-[var(--tv-border)] flex flex-col min-w-0 shrink-0">
      <div className="px-3 lg:px-4 bg-[var(--tv-chrome-secondary)] border-b border-[var(--tv-border)] flex items-center justify-between h-9">
        <div role="tablist" aria-label="Positions and order history" className="flex items-center gap-4 sm:gap-5 h-full">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "POSITIONS"}
            onClick={() => {
              setActiveTab("POSITIONS");
              setCollapsed(false);
            }}
            className="group h-full px-0.5 text-xs font-medium text-[var(--tv-muted)] hover:text-[var(--tv-text)] transition-colors flex items-center gap-1.5"
          >
            <span className={`w-[18px] h-[18px] gai-icon-plate ${activeTab === "POSITIONS" ? "gai-icon-plate-active" : ""}`}>
              <Briefcase className="w-2.5 h-2.5" strokeWidth={1.9} />
            </span>
            <span>Positions</span>
            <span
              className={`px-1.5 rounded text-[10px] font-mono tabular-nums transition-colors ${
                activeTab === "POSITIONS"
                  ? "bg-[var(--tv-yellow-tint)] text-[var(--tv-yellow-text)] font-semibold"
                  : "bg-[var(--tv-bg)] text-[var(--tv-muted)]"
              }`}
            >
              {holdings.length}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "ORDERS"}
            onClick={() => {
              setActiveTab("ORDERS");
              setCollapsed(false);
            }}
            className="group h-full px-0.5 text-xs font-medium text-[var(--tv-muted)] hover:text-[var(--tv-text)] transition-colors flex items-center gap-1.5"
          >
            <span className={`w-[18px] h-[18px] gai-icon-plate ${activeTab === "ORDERS" ? "gai-icon-plate-active" : ""}`}>
              <History className="w-2.5 h-2.5" strokeWidth={1.9} />
            </span>
            <span>Order History</span>
            <span
              className={`px-1.5 rounded text-[10px] font-mono tabular-nums transition-colors ${
                activeTab === "ORDERS"
                  ? "bg-[var(--tv-yellow-tint)] text-[var(--tv-yellow-text)] font-semibold"
                  : "bg-[var(--tv-bg)] text-[var(--tv-muted)]"
              }`}
            >
              {transactions.length}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-3">
          <span
            title="Cash temporarily locked as 100% collateral for open SHORT positions. Released when you COVER."
            className="text-[11px] font-mono text-[var(--tv-muted)] tabular-nums hidden sm:inline-flex items-center gap-1 cursor-help"
          >
            <Info className="w-3 h-3 text-[var(--tv-yellow-text)] opacity-85" strokeWidth={1.75} />
            <span>Escrow</span>{" "}
            <strong className="text-[var(--tv-text)] font-semibold">
              ₹{(portfolio?.collateral_locked ?? 0).toLocaleString("en-IN", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </strong>
          </span>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            title={collapsed ? "Expand Panel" : "Collapse Panel"}
            aria-label={collapsed ? "Expand positions panel" : "Collapse positions panel"}
            className="p-1 rounded-md hover:bg-[var(--tv-elevated)] text-[var(--tv-muted)] hover:text-[var(--tv-yellow-text)] active:scale-95 transition-all"
          >
            {collapsed ? (
              <ChevronUp className="w-4 h-4" strokeWidth={1.75} />
            ) : (
              <ChevronDown className="w-4 h-4" strokeWidth={1.75} />
            )}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div
          key={activeTab}
          tabIndex={0}
          role="region"
          aria-label="Portfolio holdings and orders"
          className="gai-panel-enter overflow-auto scroller max-h-[210px] sm:max-h-[104px] lg:max-h-[132px] xl:max-h-[164px] 2xl:max-h-[188px] bg-[var(--tv-chrome)]"
        >
          {activeTab === "POSITIONS" ? (
            holdings.length === 0 ? (
              <div className="px-4 py-5 flex flex-col items-center justify-center text-center gap-1.5">
                <div className="flex items-center gap-2 text-xs font-medium text-[var(--tv-text)]">
                  <span className="w-6 h-6 gai-icon-plate gai-icon-plate-active">
                    <Briefcase className="w-3.5 h-3.5" strokeWidth={1.8} />
                  </span>
                  <span>No open positions</span>
                </div>
                <p className="text-[11px] text-[var(--tv-muted)]">
                  Pick a stock in Watchlist and use BUY (long) or SHORT in the Order Ticket.
                </p>
              </div>
            ) : (
              <>
                {/* Mobile Card List (< sm) */}
                <div className="sm:hidden divide-y divide-[var(--tv-border)]/60">
                  {holdings.map((h) => {
                    const key = `${h.symbol}-${h.position_type}`;
                    const info = stocks[h.symbol];
                    const isProfit = h.unrealized_pnl >= 0;
                    const exitLabel = h.position_type === "LONG" ? "Sell" : "Cover";
                    return (
                      <div key={key} className="p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedSymbol(h.symbol)}
                            className="flex items-center gap-2 text-left min-w-0"
                          >
                            <CompanyIcon
                              symbol={h.symbol}
                              companyName={info?.company_name}
                              sector={info?.sector}
                              size="sm"
                            />
                            <span className="font-mono font-bold text-xs text-[var(--tv-text)]">{h.symbol}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                h.position_type === "LONG"
                                  ? "bg-[#12A88F]/12 text-[#12A88F]"
                                  : "bg-[#E5A900]/15 text-[#E5A900]"
                              }`}
                            >
                              {h.position_type}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={exitingKey === key}
                            onClick={() => handleQuickExit(h)}
                            title={`${exitLabel} all ${h.quantity} shares of ${h.symbol}`}
                            className="px-2.5 py-1 rounded-md bg-[var(--tv-surface)] border border-[var(--tv-border)] hover:border-[#DC4C5A] hover:bg-[#DC4C5A] hover:text-white text-[11px] font-medium text-[var(--tv-text)] active:scale-95 transition-all disabled:opacity-50 shrink-0"
                          >
                            {exitingKey === key ? "Closing..." : "Close"}
                          </button>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums">
                          <div>
                            <span className="text-[10px] text-[var(--tv-muted)] block">Qty · Entry</span>
                            <span className="text-[var(--tv-text)]">
                              {h.quantity} @ ₹{h.avg_entry_price.toFixed(2)}
                            </span>
                          </div>
                          <div>
                            <span className="text-[10px] text-[var(--tv-muted)] block">Last</span>
                            <span className="text-[var(--tv-text)]">₹{h.current_price.toFixed(2)}</span>
                          </div>
                          <div className="text-right">
                            <span className="text-[10px] text-[var(--tv-muted)] block">Unrealized</span>
                            <span className={`font-semibold ${isProfit ? "text-[#12A88F]" : "text-[#DC4C5A]"}`}>
                              {formatSignedInr(h.unrealized_pnl, true)}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop & Tablet Table (sm+) */}
                <table className="hidden sm:table w-full text-left border-separate border-spacing-0 text-xs">
                <thead className="sticky top-0 z-10 bg-[var(--tv-bg-secondary)] text-[10px] uppercase tracking-wider text-[var(--tv-muted)]">
                  <tr>
                    <th className="py-2 px-4 border-b border-[var(--tv-border)] font-medium">Company</th>
                    <th className="py-2 px-3 border-b border-[var(--tv-border)] font-medium">Side</th>
                    <th className="py-2 px-3 border-b border-[var(--tv-border)] text-right font-medium">Qty</th>
                    <th className="py-2 px-3 border-b border-[var(--tv-border)] text-right font-medium">Avg Entry</th>
                    <th className="py-2 px-3 border-b border-[var(--tv-border)] text-right font-medium">Last</th>
                    <th className="py-2 px-3 border-b border-[var(--tv-border)] text-right font-medium">Unrealized P&amp;L</th>
                    <th className="py-2 px-4 border-b border-[var(--tv-border)] text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--tv-border)]/45">
                  {holdings.map((h) => {
                    const key = `${h.symbol}-${h.position_type}`;
                    const info = stocks[h.symbol];
                    const isProfit = h.unrealized_pnl >= 0;
                    const isSelected = h.symbol === selectedSymbol;
                    const exitLabel = h.position_type === "LONG" ? "Sell" : "Cover";
                    return (
                      <tr
                        key={key}
                        className={`transition-colors ${
                          isSelected ? "bg-[var(--tv-elevated)]/75" : "hover:bg-[var(--tv-elevated)]/45"
                        }`}
                      >
                        <th
                          className={`py-2 px-4 font-normal text-left ${
                            isSelected ? "shadow-[inset_2px_0_0_#FFC400]" : ""
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedSymbol(h.symbol)}
                            title={`Load ${h.symbol} on chart`}
                            className="flex items-center gap-2 text-left group"
                          >
                            <CompanyIcon
                              symbol={h.symbol}
                              companyName={info?.company_name}
                              sector={info?.sector}
                              size="sm"
                            />
                            <span
                              className={`font-mono font-semibold group-hover:text-[var(--tv-yellow-text)] transition-colors ${
                                isSelected ? "text-[var(--tv-yellow-text)]" : "text-[var(--tv-text)]"
                              }`}
                            >
                              {h.symbol}
                            </span>
                            {info?.company_name && (
                              <span className="hidden xl:inline text-[11px] text-[var(--tv-muted)] truncate max-w-[130px]">
                                {info.company_name}
                              </span>
                            )}
                          </button>
                        </th>
                        <td className="py-2 px-3">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              h.position_type === "LONG"
                                ? "bg-[#12A88F]/12 text-[#12A88F]"
                                : "bg-[#E5A900]/15 text-[#E5A900]"
                            }`}
                          >
                            {h.position_type}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-[var(--tv-text)]">
                          {h.quantity}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-[var(--tv-muted)]">
                          ₹{h.avg_entry_price.toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-[var(--tv-text)]">
                          ₹{h.current_price.toFixed(2)}
                        </td>
                        <td
                          className={`py-2 px-3 text-right font-mono font-semibold tabular-nums ${
                            isProfit ? "text-[#12A88F]" : "text-[#DC4C5A]"
                          }`}
                        >
                          {formatSignedInr(h.unrealized_pnl, true)} ({isProfit ? "+" : ""}
                          {h.pnl_pct.toFixed(2)}%)
                        </td>
                        <td className="py-2 px-4 text-right">
                          <button
                            type="button"
                            disabled={exitingKey === key}
                            onClick={() => handleQuickExit(h)}
                            title={`${exitLabel} all ${h.quantity} shares of ${h.symbol}`}
                            className="px-2.5 py-1 rounded-md bg-[var(--tv-surface)] border border-[var(--tv-border)] hover:border-[#DC4C5A] hover:bg-[#DC4C5A] hover:text-white text-[11px] font-medium text-[var(--tv-text)] active:scale-95 transition-all disabled:opacity-50"
                          >
                            {exitingKey === key ? "Closing..." : "Close"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </>
            )
          ) : transactions.length === 0 ? (
            <div className="px-4 py-5 flex flex-col items-center justify-center text-center gap-1">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--tv-text)]">
                <History className="w-3.5 h-3.5 text-[var(--tv-yellow-text)]" strokeWidth={1.75} />
                <span>No orders executed yet</span>
              </div>
              <p className="text-[11px] text-[var(--tv-muted)]">
                Filled BUY, SELL, SHORT, and COVER trades appear here with fill price and realized P&amp;L.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Order History Cards (< sm) */}
              <div className="sm:hidden divide-y divide-[var(--tv-border)]/60">
                {transactions.map((t) => {
                  const info = stocks[t.symbol];
                  return (
                    <div key={t.id} className="p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedSymbol(t.symbol)}
                          className="flex items-center gap-2 text-left min-w-0"
                        >
                          <CompanyIcon
                            symbol={t.symbol}
                            companyName={info?.company_name}
                            sector={info?.sector}
                            size="sm"
                          />
                          <span className="font-mono font-bold text-xs text-[var(--tv-text)]">{t.symbol}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded font-mono font-semibold text-[10px] ${getActionBadgeClass(
                              t.action
                            )}`}
                          >
                            {t.action}
                          </span>
                        </button>
                        <span className="font-mono text-[10px] text-[var(--tv-muted)] tabular-nums shrink-0">
                          {new Date(t.created_at).toLocaleTimeString("en-IN", {
                            hour12: false,
                            hour: "2-digit",
                            minute: "2-digit",
                            second: "2-digit",
                          })}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                        <span className="text-[var(--tv-text)]">
                          {t.quantity} @ ₹{t.execution_price.toFixed(2)}
                        </span>
                        <span
                          className={
                            t.realized_pnl > 0
                              ? "text-[#12A88F] font-semibold"
                              : t.realized_pnl < 0
                              ? "text-[#DC4C5A] font-semibold"
                              : "text-[var(--tv-muted)]"
                          }
                        >
                          {t.realized_pnl !== 0
                            ? formatSignedInr(t.realized_pnl, true)
                            : `₹${t.total_amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop & Tablet Table (sm+) */}
              <table className="hidden sm:table w-full text-left border-separate border-spacing-0 text-xs">
              <thead className="sticky top-0 z-10 bg-[var(--tv-bg-secondary)] text-[10px] uppercase tracking-wider text-[var(--tv-muted)]">
                <tr>
                  <th className="py-2 px-4 border-b border-[var(--tv-border)] font-medium">Time</th>
                  <th className="py-2 px-3 border-b border-[var(--tv-border)] font-medium">Company</th>
                  <th className="py-2 px-3 border-b border-[var(--tv-border)] font-medium">Action</th>
                  <th className="py-2 px-3 border-b border-[var(--tv-border)] text-right font-medium">Qty</th>
                  <th className="py-2 px-3 border-b border-[var(--tv-border)] text-right font-medium">Fill Price</th>
                  <th className="py-2 px-3 border-b border-[var(--tv-border)] text-right font-medium">Value</th>
                  <th className="py-2 px-4 border-b border-[var(--tv-border)] text-right font-medium">Realized P&amp;L</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--tv-border)]/45">
                {transactions.map((t) => {
                  const info = stocks[t.symbol];
                  return (
                    <tr key={t.id} className="hover:bg-[var(--tv-elevated)]/45 transition-colors">
                      <td className="py-2 px-4 font-mono text-[11px] text-[var(--tv-muted)] tabular-nums">
                        {new Date(t.created_at).toLocaleTimeString("en-IN", {
                          hour12: false,
                          hour: "2-digit",
                          minute: "2-digit",
                          second: "2-digit",
                        })}
                      </td>
                      <th className="py-2 px-3 font-normal text-left">
                        <button
                          type="button"
                          onClick={() => setSelectedSymbol(t.symbol)}
                          className="flex items-center gap-2 group transition-colors"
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
                        </button>
                      </th>
                      <td className="py-2 px-3">
                        <span
                          className={`px-1.5 py-0.5 rounded font-mono font-semibold text-[10px] ${getActionBadgeClass(
                            t.action
                          )}`}
                        >
                          {t.action}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-[var(--tv-text)]">
                        {t.quantity}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-[var(--tv-text)]">
                        ₹{t.execution_price.toFixed(2)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-[var(--tv-muted)]">
                        ₹{t.total_amount.toLocaleString("en-IN", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </td>
                      <td
                        className={`py-2 px-4 text-right font-mono tabular-nums ${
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
            </>
          )}
        </div>
      )}
    </section>
  );
}
