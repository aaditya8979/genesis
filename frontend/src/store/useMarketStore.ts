import { create } from "zustand";
import { loadCandleRingCache, saveCandleRingCache } from "../lib/gateway";
import {
  CandleBar,
  ChartMarkerItem,
  ConnectionMode,
  EventFeedItem,
  Portfolio,
  PriceScaleModeType,
  StockTick,
  StudentUser,
  TimeframeSec,
  TransactionItem,
} from "../lib/types";

export type PreferredOrderSide = "BUY" | "SELL" | "SHORT" | "COVER";

interface MarketStoreState {
  user: StudentUser | null;
  portfolio: Portfolio | null;
  transactions: TransactionItem[];
  stocksOrder: string[];
  stocks: Record<string, StockTick>;
  candles: Record<string, CandleBar[]>;
  selectedSymbol: string;
  timeframeSec: TimeframeSec;
  seq: number;
  isMarketOpen: boolean;
  ticksEnabled: boolean;
  volatilityRegime: string;
  activeEraId: string;
  activeScenarioName: string;
  activeHeadline: string;
  eventFeed: EventFeedItem[];
  chartMarkers: ChartMarkerItem[];
  connectionMode: ConnectionMode;
  activeGatewayLabel: string;
  sessionExpired: boolean;

  // Interactive Chart & TradingView Controls
  preferredOrderTab: PreferredOrderSide;
  magnetCrosshair: boolean;
  showEntryLine: boolean;
  showEraMarkers: boolean;
  autoScale: boolean;
  priceScaleMode: PriceScaleModeType;
  chartCommandNonce: number;
  chartCommand: "FIT" | "ZOOM_IN" | "ZOOM_OUT" | "RANGE_10M" | "RANGE_30M" | "RANGE_ALL" | null;
  marketResetNonce: number;
  checkinQueueNonce: number;
  lastCandleGapSinceTs: number | null;
  gapBackfillNonce: number;

  setSelectedSymbol: (symbol: string) => void;
  setTimeframeSec: (tf: TimeframeSec) => void;
  setPreferredOrderTab: (tab: PreferredOrderSide) => void;
  toggleMagnetCrosshair: () => void;
  toggleEntryLine: () => void;
  toggleEraMarkers: () => void;
  setAutoScale: (val: boolean) => void;
  setPriceScaleMode: (mode: PriceScaleModeType) => void;
  dispatchChartCommand: (
    cmd: "FIT" | "ZOOM_IN" | "ZOOM_OUT" | "RANGE_10M" | "RANGE_30M" | "RANGE_ALL"
  ) => void;

  setConnectionMode: (mode: ConnectionMode, label?: string) => void;
  hydrateBootstrap: (payload: any) => void;
  applyTickPayload: (payload: any) => void;
  mergeBackfillCandles: (candlesBySymbol: Record<string, CandleBar[]>) => void;
  applyPortfolioUpdate: (portfolio: Portfolio, tx?: TransactionItem) => void;
  setFrozenStatus: (isFrozen: boolean) => void;
  setSemiAdminStatus: (isSemiAdmin: boolean) => void;
  bumpCheckinQueue: () => void;
  resetSession: (expired?: boolean) => void;
}

const cachedCandles = loadCandleRingCache();
// Off-store ring buffer accumulates background tickers without copying 30x480 arrays per tick (P7)
let candleBuffer: Record<string, CandleBar[]> = { ...cachedCandles };
let lastCacheSaveTs = Date.now();

export function flushCandleRingCache(): void {
  lastCacheSaveTs = Date.now();
  saveCandleRingCache(candleBuffer);
}

export function getCandleSyncTimestamp(symbol?: string): number {
  const sym = symbol || useMarketStore.getState().selectedSymbol;
  const selBars = sym ? candleBuffer[sym] : undefined;
  let minLast = selBars && selBars.length > 0 ? selBars[selBars.length - 1].time : 0;
  for (const bars of Object.values(candleBuffer)) {
    if (bars && bars.length > 0) {
      const t = bars[bars.length - 1].time;
      if (minLast === 0 || t < minLast) minLast = t;
    }
  }
  return Math.max(0, minLast - 10);
}

function appendBarInPlace(
  targetMap: Record<string, CandleBar[]>,
  sym: string,
  rawBar: CandleBar
): { changed: boolean; gapFromTime: number | null } {
  let arr = targetMap[sym];
  if (!arr) {
    arr = [];
    targetMap[sym] = arr;
  }
  const bar = { ...rawBar };
  if (arr.length > 0 && arr[arr.length - 1].time === bar.time) {
    arr[arr.length - 1] = bar;
    return { changed: true, gapFromTime: null };
  }
  if (arr.length === 0 || bar.time > arr[arr.length - 1].time) {
    const prevTime = arr.length > 0 ? arr[arr.length - 1].time : null;
    const gapFromTime = prevTime !== null && bar.time - prevTime > 10 ? prevTime : null;
    arr.push(bar);
    if (arr.length > 480) arr.shift();
    return { changed: true, gapFromTime };
  }
  return { changed: false, gapFromTime: null };
}

export const useMarketStore = create<MarketStoreState>((set, get) => ({
  user: null,
  portfolio: null,
  transactions: [],
  stocksOrder: [],
  stocks: {},
  candles: cachedCandles,
  selectedSymbol: "TMND",
  timeframeSec: 15,
  seq: 0,
  isMarketOpen: true,
  ticksEnabled: true,
  volatilityRegime: "DYNAMIC",
  activeEraId: "BASE",
  activeScenarioName: "Normal Trading — Round 0 Base",
  activeHeadline: "GENESIS 2026 Floor Open — ₹25,000 Virtual Capital Credited",
  eventFeed: [],
  chartMarkers: [],
  connectionMode: "CONNECTING",
  activeGatewayLabel: "PRIMARY",
  sessionExpired: false,

  preferredOrderTab: "BUY",
  magnetCrosshair: false,
  showEntryLine: true,
  showEraMarkers: true,
  autoScale: true,
  priceScaleMode: "NORMAL",
  chartCommandNonce: 0,
  chartCommand: null,
  marketResetNonce: 0,
  checkinQueueNonce: 0,
  lastCandleGapSinceTs: null,
  gapBackfillNonce: 0,

  setSelectedSymbol: (symbol) =>
    set((s) => {
      const buffered = candleBuffer[symbol];
      return {
        selectedSymbol: symbol,
        candles: buffered ? { ...s.candles, [symbol]: buffered.slice() } : s.candles,
      };
    }),
  setTimeframeSec: (tf) => set({ timeframeSec: tf }),
  setPreferredOrderTab: (tab) => set({ preferredOrderTab: tab }),
  toggleMagnetCrosshair: () => set((s) => ({ magnetCrosshair: !s.magnetCrosshair })),
  toggleEntryLine: () => set((s) => ({ showEntryLine: !s.showEntryLine })),
  toggleEraMarkers: () => set((s) => ({ showEraMarkers: !s.showEraMarkers })),
  setAutoScale: (val) => set({ autoScale: val }),
  setPriceScaleMode: (mode) => set({ priceScaleMode: mode }),
  dispatchChartCommand: (cmd) =>
    set((s) => ({ chartCommand: cmd, chartCommandNonce: s.chartCommandNonce + 1 })),

  setConnectionMode: (mode, label) =>
    set((s) => ({
      connectionMode: mode,
      activeGatewayLabel: label ?? s.activeGatewayLabel,
    })),

  hydrateBootstrap: (payload) => {
    const stocksMap: Record<string, StockTick> = {};
    const candlesMap: Record<string, CandleBar[]> = {};
    const order: string[] = [];

    for (const s of payload.stocks || []) {
      order.push(s.symbol);
      stocksMap[s.symbol] = s;
      if (s.candles && s.candles.length > 0) {
        candlesMap[s.symbol] = s.candles;
        candleBuffer[s.symbol] = s.candles.slice();
      } else if (candleBuffer[s.symbol]) {
        candlesMap[s.symbol] = candleBuffer[s.symbol];
      }
    }

    lastCacheSaveTs = Date.now();
    saveCandleRingCache(candleBuffer);

    set((state) => ({
      user: payload.user,
      portfolio: payload.portfolio,
      transactions: payload.transactions || [],
      stocksOrder: order,
      stocks: stocksMap,
      candles: candlesMap,
      seq: payload.seq ?? state.seq,
      isMarketOpen: payload.is_market_open ?? true,
      ticksEnabled: payload.ticks_enabled ?? true,
      volatilityRegime: payload.volatility_regime ?? "DYNAMIC",
      activeEraId: payload.active_era_id ?? "BASE",
      activeScenarioName: payload.active_scenario_name ?? state.activeScenarioName,
      activeHeadline: payload.active_headline ?? state.activeHeadline,
      eventFeed: payload.event_feed ?? state.eventFeed,
      chartMarkers: payload.chart_markers ?? state.chartMarkers,
      sessionExpired: false,
      selectedSymbol: stocksMap[state.selectedSymbol] ? state.selectedSymbol : order[0] || "TMND",
    }));
  },

  applyTickPayload: (payload) => {
    const state = get();
    if (!payload || !Array.isArray(payload.stocks)) return;

    const isReset = payload.event === "MARKET_RESET" || Boolean(payload.reset);
    const nextStocks = payload.stocks.length > 0 || isReset ? { ...state.stocks } : state.stocks;
    let nextCandles = state.candles;
    let selectedChartUpdated = false;
    let detectedGapSinceTs: number | null = state.lastCandleGapSinceTs;

    if (isReset) {
      candleBuffer = {};
      detectedGapSinceTs = null;
      const resetCandlesMap: Record<string, CandleBar[]> = {};
      for (const tick of payload.stocks as StockTick[]) {
        const prev = nextStocks[tick.symbol];
        nextStocks[tick.symbol] = prev ? { ...prev, ...tick } : tick;
        const freshBars =
          tick.candles && tick.candles.length > 0
            ? tick.candles.map((b) => ({ ...b }))
            : tick.candle
            ? [{ ...tick.candle }]
            : [];
        candleBuffer[tick.symbol] = freshBars;
        resetCandlesMap[tick.symbol] = freshBars.slice();
      }
      nextCandles = resetCandlesMap;
      lastCacheSaveTs = Date.now();
      saveCandleRingCache(candleBuffer);
    } else {
      for (const tick of payload.stocks as StockTick[]) {
        const prev = nextStocks[tick.symbol];
        nextStocks[tick.symbol] = prev ? { ...prev, ...tick } : tick;

        if (tick.candle) {
          if (!candleBuffer[tick.symbol] && state.candles[tick.symbol]) {
            candleBuffer[tick.symbol] = state.candles[tick.symbol].slice();
          }
          const res = appendBarInPlace(candleBuffer, tick.symbol, tick.candle);
          if (res.changed && tick.symbol === state.selectedSymbol) {
            selectedChartUpdated = true;
          }
          if (res.gapFromTime !== null) {
            detectedGapSinceTs =
              detectedGapSinceTs === null ? res.gapFromTime : Math.min(detectedGapSinceTs, res.gapFromTime);
          }
        }
      }

      if (selectedChartUpdated) {
        nextCandles = {
          ...state.candles,
          [state.selectedSymbol]: (candleBuffer[state.selectedSymbol] || []).slice(),
        };
      }

      // P7 fix: Save to browser storage rarely (at most once every 60s)
      const now = Date.now();
      if (now - lastCacheSaveTs >= 60_000) {
        lastCacheSaveTs = now;
        saveCandleRingCache(candleBuffer);
      }
    }

    let nextPortfolio = state.portfolio;
    if (nextPortfolio && payload.stocks.length > 0) {
      let longVal = 0;
      let shortLiab = 0;
      let shortUnrealized = 0;
      let totalUpnl = 0;
      const updatedHoldings = nextPortfolio.holdings.map((h) => {
        const livePrice = nextStocks[h.symbol]?.price ?? h.current_price;
        const mktVal = Number((livePrice * h.quantity).toFixed(2));
        const costBasis = h.avg_entry_price * h.quantity;
        const upnl =
          h.position_type === "LONG"
            ? Number((mktVal - costBasis).toFixed(2))
            : Number((costBasis - mktVal).toFixed(2));
        if (h.position_type === "LONG") longVal += mktVal;
        else {
          shortLiab += mktVal;
          shortUnrealized += upnl;
        }
        totalUpnl += upnl;
        return {
          ...h,
          current_price: livePrice,
          market_value: mktVal,
          unrealized_pnl: upnl,
          pnl_pct: costBasis > 0 ? Number(((upnl / costBasis) * 100).toFixed(2)) : 0,
        };
      });

      const netWorth = Number(
        (nextPortfolio.cash_balance + nextPortfolio.collateral_locked + longVal + shortUnrealized).toFixed(2)
      );
      nextPortfolio = {
        ...nextPortfolio,
        long_value: Number(longVal.toFixed(2)),
        short_liability: Number(shortLiab.toFixed(2)),
        unrealized_pnl: Number(totalUpnl.toFixed(2)),
        net_worth: netWorth,
        holdings: updatedHoldings,
      };
    }

    set({
      stocks: nextStocks,
      candles: nextCandles,
      portfolio: nextPortfolio,
      seq: payload.seq ?? state.seq,
      isMarketOpen: payload.is_market_open ?? state.isMarketOpen,
      ticksEnabled: payload.ticks_enabled ?? state.ticksEnabled,
      volatilityRegime: payload.volatility_regime ?? state.volatilityRegime,
      activeEraId: payload.active_era_id ?? state.activeEraId,
      activeScenarioName: payload.active_scenario_name ?? state.activeScenarioName,
      activeHeadline: payload.active_headline ?? state.activeHeadline,
      eventFeed: payload.event_feed ?? state.eventFeed,
      chartMarkers: payload.chart_markers ?? state.chartMarkers,
      marketResetNonce: isReset ? state.marketResetNonce + 1 : state.marketResetNonce,
      lastCandleGapSinceTs: detectedGapSinceTs,
    });
  },

  mergeBackfillCandles: (candlesBySymbol) => {
    const state = get();
    if (!candlesBySymbol || typeof candlesBySymbol !== "object") return;
    let selectedUpdated = false;
    for (const [sym, incoming] of Object.entries(candlesBySymbol)) {
      if (!Array.isArray(incoming) || incoming.length === 0) continue;
      const baseBars = candleBuffer[sym] || state.candles[sym] || [];
      const mergedMap = new Map<number, CandleBar>();
      for (const b of baseBars) mergedMap.set(b.time, b);
      for (const b of incoming) mergedMap.set(b.time, { ...b });
      const merged = Array.from(mergedMap.values())
        .sort((a, b) => a.time - b.time)
        .slice(-480);
      candleBuffer[sym] = merged;
      if (sym === state.selectedSymbol) selectedUpdated = true;
    }
    set((s) => ({
      candles: selectedUpdated
        ? { ...s.candles, [s.selectedSymbol]: (candleBuffer[s.selectedSymbol] || []).slice() }
        : s.candles,
      lastCandleGapSinceTs: null,
      gapBackfillNonce: s.gapBackfillNonce + 1,
    }));
  },

  applyPortfolioUpdate: (portfolio, tx) =>
    set((s) => ({
      portfolio,
      transactions: tx ? [tx, ...s.transactions].slice(0, 50) : s.transactions,
    })),

  setFrozenStatus: (isFrozen) =>
    set((s) => (s.user ? { user: { ...s.user, is_frozen: isFrozen } } : {})),

  setSemiAdminStatus: (isSemiAdmin) =>
    set((s) => (s.user ? { user: { ...s.user, is_semi_admin: isSemiAdmin } } : {})),

  bumpCheckinQueue: () =>
    set((s) => ({ checkinQueueNonce: s.checkinQueueNonce + 1 })),

  resetSession: (expired = false) => {
    localStorage.removeItem("genesis_token");
    set({
      user: null,
      portfolio: null,
      transactions: [],
      connectionMode: "CONNECTING",
      sessionExpired: expired,
    });
  },
}));
