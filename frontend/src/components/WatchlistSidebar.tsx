import { useMemo, useState } from "react";
import { ListFilter, Search, X } from "lucide-react";
import { useMarketStore } from "../store/useMarketStore";
import { CompanyIcon } from "./CompanyIcon";

type SortMode = "DEFAULT" | "GAINERS" | "LOSERS" | "VOLUME";

export function WatchlistSidebar() {
  const [query, setQuery] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("DEFAULT");

  const stocksOrder = useMarketStore((s) => s.stocksOrder);
  const stocks = useMarketStore((s) => s.stocks);
  const selectedSymbol = useMarketStore((s) => s.selectedSymbol);
  const holdings = useMarketStore((s) => s.portfolio?.holdings);
  const setSelectedSymbol = useMarketStore((s) => s.setSelectedSymbol);

  const heldSidesBySymbol = useMemo(() => {
    const map: Record<string, "L" | "S" | "L/S"> = {};
    for (const h of holdings ?? []) {
      const code = h.position_type === "LONG" ? "L" : "S";
      map[h.symbol] = map[h.symbol] && map[h.symbol] !== code ? "L/S" : code;
    }
    return map;
  }, [holdings]);

  const filteredList = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = stocksOrder
      .map((sym) => stocks[sym])
      .filter((st) => {
        if (!st) return false;
        if (!q) return true;
        return (
          st.symbol.toLowerCase().includes(q) ||
          (st.company_name || "").toLowerCase().includes(q) ||
          (st.sector || "").toLowerCase().includes(q)
        );
      });

    if (sortMode === "GAINERS") return [...list].sort((a, b) => b.change_pct - a.change_pct);
    if (sortMode === "LOSERS") return [...list].sort((a, b) => a.change_pct - b.change_pct);
    if (sortMode === "VOLUME") return [...list].sort((a, b) => b.total_volume - a.total_volume);
    return list;
  }, [stocksOrder, stocks, query, sortMode]);

  return (
    <section className="bg-[var(--tv-panel-glass)] flex flex-col min-w-0 min-h-0 h-full overflow-hidden">
      {/* Header + Filters + Search */}
      <div className="px-3.5 pt-2.5 pb-2 bg-[var(--tv-chrome-secondary)] border-b border-[var(--tv-border)] space-y-1.5 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="w-5 h-5 gai-icon-plate gai-icon-plate-active shrink-0">
              <ListFilter className="w-3 h-3" strokeWidth={1.9} />
            </span>
            <span className="text-xs font-semibold text-[var(--tv-text)]">Watchlist</span>
            <span className="px-1.5 py-0.2 rounded bg-[var(--tv-surface)] border border-[var(--tv-border)] text-[10px] font-mono text-[var(--tv-muted)] tabular-nums">
              {filteredList.length}
            </span>
          </div>

          <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-[var(--tv-bg)] border border-[var(--tv-border)] text-[10px] font-medium">
            {(
              [
                { id: "DEFAULT", label: "All", title: "All Stocks" },
                { id: "GAINERS", label: "Top+", title: "Top Gainers" },
                { id: "LOSERS", label: "Top-", title: "Top Losers" },
                { id: "VOLUME", label: "Vol", title: "Highest Volume" },
              ] as const
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                title={mode.title}
                onClick={() => setSortMode(mode.id)}
                className={`px-2.5 py-1 sm:px-2 sm:py-0.5 rounded border transition-all duration-150 active:scale-[0.96] ${
                  sortMode === mode.id
                    ? "bg-[var(--tv-elevated)] border-[var(--tv-yellow-border)] text-[var(--tv-yellow-text)] font-semibold"
                    : "border-transparent text-[var(--tv-muted)] hover:text-[var(--tv-text)]"
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[var(--tv-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
          <input
            id="watchlist-search"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search symbol or sector..."
            aria-label="Filter watchlist"
            enterKeyHint="search"
            className="w-full pl-8 pr-7 py-2 sm:py-1.5 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] text-sm sm:text-xs text-[var(--tv-text)] placeholder-[var(--tv-muted)] focus:outline-none focus:border-[#FFC400] transition-colors"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear filter"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--tv-muted)] hover:text-[var(--tv-yellow-text)] transition-colors"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      {/* Watchlist Rows with Unique Company Icons */}
      <div className="flex-1 overflow-y-auto scroller p-1.5 space-y-0.5">
        {filteredList.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-[var(--tv-muted)]">
            No stocks match "{query.trim()}".
          </div>
        ) : (
          filteredList.map((st) => {
            const isSelected = st.symbol === selectedSymbol;
            const isUp = st.change_pct >= 0;
            const absChg = st.price - st.base_price;
            const heldCode = heldSidesBySymbol[st.symbol];

            return (
              <button
                key={st.symbol}
                type="button"
                onClick={() => setSelectedSymbol(st.symbol)}
                className={`relative w-full px-2.5 py-2.5 sm:py-2 rounded-lg flex items-center justify-between gap-2 text-left transition-all duration-150 active:scale-[0.99] ${
                  isSelected
                    ? "bg-[var(--tv-elevated)] ring-1 ring-[#FFC400]/35 shadow-[inset_2px_0_0_#FFC400]"
                    : "hover:bg-[var(--tv-elevated)]/65"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <CompanyIcon
                    symbol={st.symbol}
                    companyName={st.company_name}
                    sector={st.sector}
                    size="md"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`font-mono text-[13px] tracking-tight truncate transition-colors ${
                          isSelected ? "font-bold text-[var(--tv-yellow-text)]" : "font-semibold text-[var(--tv-text)]"
                        }`}
                      >
                        {st.symbol}
                      </span>
                      {heldCode && (
                        <span
                          title={`Open ${heldCode === "L" ? "LONG" : heldCode === "S" ? "SHORT" : "LONG & SHORT"} position`}
                          className={`px-1 rounded text-[9px] font-mono font-semibold border shrink-0 ${
                            heldCode === "L"
                              ? "bg-[#12A88F]/12 text-[#12A88F] border-[#12A88F]/25"
                              : heldCode === "S"
                              ? "bg-[#E5A900]/12 text-[#E5A900] border-[#E5A900]/30"
                              : "bg-[var(--tv-yellow-tint)] text-[var(--tv-yellow-text)] border-[var(--tv-yellow-border)]"
                          }`}
                        >
                          {heldCode}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[var(--tv-muted)] truncate leading-tight mt-0.5">
                      {st.company_name || st.sector}
                    </div>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <div className="font-mono text-[13px] font-semibold text-[var(--tv-text)] tabular-nums leading-tight">
                    ₹{st.price.toFixed(2)}
                  </div>
                  <div
                    className={`font-mono text-[11px] font-medium tabular-nums leading-tight mt-0.5 ${
                      isUp ? "text-[#12A88F]" : "text-[#DC4C5A]"
                    }`}
                  >
                    {absChg >= 0 ? "+" : ""}
                    {absChg.toFixed(2)} ({isUp ? "+" : ""}
                    {st.change_pct.toFixed(2)}%)
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </section>
  );
}
