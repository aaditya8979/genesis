import { KeyboardEvent, PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Clock, History, Radio, ZoomIn, ZoomOut } from "lucide-react";
import {
  ColorType,
  CrosshairMode,
  IChartApi,
  IPriceLine,
  ISeriesApi,
  PriceScaleMode,
  SeriesMarker,
  Time,
  createChart,
} from "lightweight-charts";
import { CandleBar, TimeframeSec } from "../lib/types";
import { GAI_CHART_PALETTE, useResolvedTheme } from "../lib/theme";
import { useMarketStore } from "../store/useMarketStore";
import { CompanyIcon } from "./CompanyIcon";

function resampleCandles(bars5s: CandleBar[] | undefined, tfSec: TimeframeSec): CandleBar[] {
  if (!bars5s || bars5s.length === 0) return [];

  const sorted = [...bars5s].sort((a, b) => a.time - b.time);
  const grouped: CandleBar[] = [];

  for (const b of sorted) {
    if (!Number.isFinite(b.time) || !Number.isFinite(b.close) || b.close <= 0) continue;
    const bucket = Math.floor(b.time / tfSec) * tfSec;
    const last = grouped[grouped.length - 1];
    if (last && last.time === bucket) {
      last.high = Math.max(last.high, b.high);
      last.low = Math.min(last.low, b.low);
      last.close = b.close;
      last.volume += b.volume;
    } else if (!last || bucket > last.time) {
      grouped.push({
        time: bucket,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
      });
    }
  }
  return grouped;
}

function formatVol(v: number): string {
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(2)}K`;
  return String(v);
}

function formatIstClock(unixSec: number): string {
  return new Date(unixSec * 1000).toLocaleTimeString("en-IN", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

const LIVE_RIGHT_OFFSET = 6;
const MIN_HANDLE_PCT = 6;
const CHART_TIMEFRAMES: Array<{ sec: TimeframeSec; label: string }> = [
  { sec: 5, label: "5s" },
  { sec: 15, label: "15s" },
  { sec: 30, label: "30s" },
  { sec: 60, label: "1m" },
];

export function CandlestickChart() {
  const theme = useResolvedTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const entryPriceLinesRef = useRef<IPriceLine[]>([]);
  const hasFittedWidthRef = useRef<boolean>(false);

  // Direct DOM refs for 60fps OHLCV & timeline slider updates without React re-renders
  const oRef = useRef<HTMLSpanElement | null>(null);
  const hRef = useRef<HTMLSpanElement | null>(null);
  const lRef = useRef<HTMLSpanElement | null>(null);
  const cRef = useRef<HTMLSpanElement | null>(null);
  const chgRef = useRef<HTMLSpanElement | null>(null);
  const volRef = useRef<HTMLSpanElement | null>(null);
  const candleTimeRef = useRef<HTMLSpanElement | null>(null);

  const sliderTrackRef = useRef<HTMLDivElement | null>(null);
  const sliderHandleRef = useRef<HTMLDivElement | null>(null);
  const sliderPastFillRef = useRef<HTMLDivElement | null>(null);
  const windowLabelRef = useRef<HTMLSpanElement | null>(null);

  const isFollowingLiveRef = useRef<boolean>(true);
  const isDraggingSliderRef = useRef<boolean>(false);
  const dragCtxRef = useRef<{
    startX: number;
    startFrom: number;
    span: number;
    trackWidth: number;
    rafId: number | null;
  } | null>(null);

  const [isFollowingLive, setIsFollowingLive] = useState(true);
  const [isDraggingSlider, setIsDraggingSlider] = useState(false);
  const [clockText, setClockText] = useState(() =>
    new Date().toLocaleTimeString("en-IN", { hour12: false })
  );

  const selectedSymbol = useMarketStore((s) => s.selectedSymbol);
  const stock = useMarketStore((s) => s.stocks[s.selectedSymbol]);
  const holdings = useMarketStore((s) => s.portfolio?.holdings);
  const isMarketOpen = useMarketStore((s) => s.isMarketOpen);
  const timeframeSec = useMarketStore((s) => s.timeframeSec);
  const setTimeframeSec = useMarketStore((s) => s.setTimeframeSec);
  const rawBars = useMarketStore((s) => s.candles[s.selectedSymbol]);
  const chartMarkers = useMarketStore((s) => s.chartMarkers);
  const magnetCrosshair = useMarketStore((s) => s.magnetCrosshair);
  const showEntryLine = useMarketStore((s) => s.showEntryLine);
  const showEraMarkers = useMarketStore((s) => s.showEraMarkers);
  const autoScale = useMarketStore((s) => s.autoScale);
  const priceScaleMode = useMarketStore((s) => s.priceScaleMode);
  const chartCommand = useMarketStore((s) => s.chartCommand);
  const chartCommandNonce = useMarketStore((s) => s.chartCommandNonce);
  const marketResetNonce = useMarketStore((s) => s.marketResetNonce);
  const gapBackfillNonce = useMarketStore((s) => s.gapBackfillNonce);
  const dispatchChartCommand = useMarketStore((s) => s.dispatchChartCommand);
  const setAutoScale = useMarketStore((s) => s.setAutoScale);
  const setPriceScaleMode = useMarketStore((s) => s.setPriceScaleMode);

  const resampled = useMemo(() => resampleCandles(rawBars, timeframeSec), [rawBars, timeframeSec]);
  const latestBarRef = useRef<CandleBar | null>(null);
  const resampledRef = useRef<CandleBar[]>([]);
  resampledRef.current = resampled;
  latestBarRef.current = resampled.length > 0 ? resampled[resampled.length - 1] : null;

  const paintOhlcDom = (bar: CandleBar | null, isCrosshairHover = false) => {
    if (!bar) return;
    const isUp = bar.close >= bar.open;
    const cls = isUp ? "text-[#12A88F]" : "text-[#DC4C5A]";
    const delta = bar.close - bar.open;
    const pct = bar.open > 0 ? (delta / bar.open) * 100 : 0;

    if (candleTimeRef.current) {
      candleTimeRef.current.textContent = isCrosshairHover ? `@ ${formatIstClock(bar.time)}` : "Latest";
    }
    if (oRef.current) {
      oRef.current.textContent = bar.open.toFixed(2);
      oRef.current.className = `font-mono tabular-nums ${cls}`;
    }
    if (hRef.current) {
      hRef.current.textContent = bar.high.toFixed(2);
      hRef.current.className = `font-mono tabular-nums ${cls}`;
    }
    if (lRef.current) {
      lRef.current.textContent = bar.low.toFixed(2);
      lRef.current.className = `font-mono tabular-nums ${cls}`;
    }
    if (cRef.current) {
      cRef.current.textContent = bar.close.toFixed(2);
      cRef.current.className = `font-mono font-semibold tabular-nums ${cls}`;
    }
    if (chgRef.current) {
      chgRef.current.textContent = `${delta >= 0 ? "+" : ""}${delta.toFixed(2)} (${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%)`;
      chgRef.current.className = `font-mono tabular-nums ${cls}`;
    }
    if (volRef.current) {
      volRef.current.textContent = formatVol(bar.volume);
    }
  };

  /** Updates the horizontal timeline slider handle & visible timestamp label directly in the DOM. */
  const syncSliderDom = useCallback((range: { from: number; to: number } | null) => {
    const bars = resampledRef.current;
    const len = bars.length;
    const handle = sliderHandleRef.current;
    const pastFill = sliderPastFillRef.current;
    const winLabel = windowLabelRef.current;

    if (!range || len === 0) {
      if (handle) {
        handle.style.left = "0%";
        handle.style.width = "100%";
      }
      if (pastFill) pastFill.style.width = "0%";
      if (winLabel) winLabel.textContent = "—";
      return;
    }

    const totalSpan = Math.max(1, len + LIVE_RIGHT_OFFSET);

    const rawStartPct = (Math.max(0, Math.min(totalSpan, range.from)) / totalSpan) * 100;
    const rawEndPct = (Math.max(0, Math.min(totalSpan, range.to)) / totalSpan) * 100;
    const widthPct = Math.min(100, Math.max(MIN_HANDLE_PCT, rawEndPct - rawStartPct));
    const leftPct = Math.max(0, Math.min(100 - widthPct, rawStartPct));

    if (handle) {
      handle.style.left = `${leftPct.toFixed(2)}%`;
      handle.style.width = `${widthPct.toFixed(2)}%`;
    }
    if (pastFill) {
      pastFill.style.width = `${leftPct.toFixed(2)}%`;
    }

    const startIdx = Math.max(0, Math.min(len - 1, Math.floor(range.from)));
    const endIdx = Math.max(startIdx, Math.min(len - 1, Math.floor(range.to - 0.01)));
    const liveNow = range.to >= len - 1.25;

    if (winLabel) {
      winLabel.textContent = `${liveNow ? "Live" : "History"} · ${formatIstClock(bars[startIdx].time)} – ${formatIstClock(
        bars[endIdx].time
      )}`;
    }

    // Determine whether latest live candle is in view
    if (liveNow !== isFollowingLiveRef.current) {
      isFollowingLiveRef.current = liveNow;
      setIsFollowingLive(liveNow);
      chartRef.current?.timeScale().applyOptions({
        shiftVisibleRangeOnNewBar: liveNow,
      });
    }
  }, []);

  useEffect(() => {
    const t = window.setInterval(() => {
      setClockText(new Date().toLocaleTimeString("en-IN", { hour12: false }));
    }, 1000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const pal = GAI_CHART_PALETTE[getInitialTheme()];

    const chart = createChart(el, {
      width: el.clientWidth || 920,
      height: el.clientHeight || 500,
      layout: {
        background: { type: ColorType.Solid, color: pal.bg },
        textColor: pal.text,
        fontFamily: '"JetBrains Mono Variable", ui-monospace, Menlo, monospace',
        fontSize: 11,
      },
      localization: {
        timeFormatter: (ts: number) => formatIstClock(ts),
      },
      grid: {
        vertLines: { color: pal.grid },
        horzLines: { color: pal.grid },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: pal.crosshair, labelBackgroundColor: pal.crosshairLabel, width: 1, style: 2 },
        horzLine: { color: pal.crosshair, labelBackgroundColor: pal.crosshairLabel, width: 1, style: 2 },
      },
      rightPriceScale: {
        borderColor: pal.border,
        autoScale: true,
        scaleMargins: { top: 0.1, bottom: 0.22 },
      },
      timeScale: {
        borderColor: pal.border,
        timeVisible: true,
        secondsVisible: true,
        barSpacing: 9,
        minBarSpacing: 2,
        rightOffset: LIVE_RIGHT_OFFSET,
        shiftVisibleRangeOnNewBar: true,
        lockVisibleTimeRangeOnResize: false,
        tickMarkFormatter: (time: number) => formatIstClock(time),
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        axisPressedMouseMove: { time: true, price: true },
        axisDoubleClickReset: { time: true, price: true },
        mouseWheel: true,
        pinch: true,
      },
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: "#12A88F",
      downColor: "#DC4C5A",
      borderUpColor: "#12A88F",
      borderDownColor: "#DC4C5A",
      wickUpColor: "#12A88F",
      wickDownColor: "#DC4C5A",
    });

    const volumeSeries = chart.addHistogramSeries({
      priceFormat: { type: "volume" },
      priceScaleId: "vol",
      lastValueVisible: false,
      priceLineVisible: false,
    });
    chart.priceScale("vol").applyOptions({
      scaleMargins: { top: 0.85, bottom: 0 },
      visible: false,
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.seriesData) {
        paintOhlcDom(latestBarRef.current);
        return;
      }
      const cData = param.seriesData.get(candleSeries) as CandleBar | undefined;
      const vData = param.seriesData.get(volumeSeries) as { value?: number } | undefined;
      if (cData && typeof cData.open === "number") {
        paintOhlcDom(
          {
            time: Number(cData.time),
            open: cData.open,
            high: cData.high,
            low: cData.low,
            close: cData.close,
            volume: vData?.value ?? 0,
          },
          true
        );
      } else {
        paintOhlcDom(latestBarRef.current);
      }
    });

    const onVisibleLogicalRangeChange = (range: { from: number; to: number } | null) => {
      if (!isDraggingSliderRef.current) {
        syncSliderDom(range);
      }
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onVisibleLogicalRangeChange);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
          const len = resampledRef.current.length;
          if (!hasFittedWidthRef.current && width > 120 && len > 0) {
            hasFittedWidthRef.current = true;
            const visibleWindow = Math.min(Math.max(len, 24), 40);
            chart.timeScale().setVisibleLogicalRange({
              from: Math.max(-2, len - visibleWindow),
              to: len + LIVE_RIGHT_OFFSET,
            });
            chart.priceScale("right").applyOptions({ autoScale: true });
          }
        }
      }
    });
    resizeObserver.observe(el);

    return () => {
      hasFittedWidthRef.current = false;
      renderedKeyRef.current = "";
      renderedLenRef.current = 0;
      lastRenderedTimeRef.current = 0;
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onVisibleLogicalRangeChange);
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      entryPriceLinesRef.current = [];
    };
  }, [syncSliderDom]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const pal = GAI_CHART_PALETTE[theme];
    const modeEnum =
      priceScaleMode === "LOG"
        ? PriceScaleMode.Logarithmic
        : priceScaleMode === "PERCENT"
        ? PriceScaleMode.Percentage
        : PriceScaleMode.Normal;

    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: pal.bg },
        textColor: pal.text,
      },
      grid: {
        vertLines: { color: pal.grid },
        horzLines: { color: pal.grid },
      },
      crosshair: {
        mode: magnetCrosshair ? CrosshairMode.Magnet : CrosshairMode.Normal,
        vertLine: { color: pal.crosshair, labelBackgroundColor: pal.crosshairLabel },
        horzLine: { color: pal.crosshair, labelBackgroundColor: pal.crosshairLabel },
      },
      rightPriceScale: {
        borderColor: pal.border,
        autoScale,
        mode: modeEnum,
      },
      timeScale: {
        borderColor: pal.border,
        secondsVisible: timeframeSec < 60,
      },
    });
  }, [theme, magnetCrosshair, autoScale, priceScaleMode, timeframeSec]);

  const renderedKeyRef = useRef<string>("");
  const renderedLenRef = useRef<number>(0);
  const lastRenderedTimeRef = useRef<number>(0);
  const renderedBackfillNonceRef = useRef<number>(0);

  useEffect(() => {
    const cs = candleSeriesRef.current;
    const vs = volumeSeriesRef.current;
    const chart = chartRef.current;
    if (!cs || !vs || !chart || resampled.length === 0) return;

    const currentKey = `${selectedSymbol}:${timeframeSec}:${marketResetNonce}`;
    const lastTs = resampled[resampled.length - 1].time;
    const hasBackfill = renderedBackfillNonceRef.current !== gapBackfillNonce;
    const needsFullReset =
      renderedKeyRef.current !== currentKey ||
      renderedLenRef.current === 0 ||
      lastTs < lastRenderedTimeRef.current ||
      resampled.length < Math.floor(renderedLenRef.current * 0.5) ||
      (renderedLenRef.current <= 3 && resampled.length > 10);

    if (needsFullReset) {
      cs.setData(
        resampled.map((b) => ({
          time: b.time as Time,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
        }))
      );
      vs.setData(
        resampled.map((b) => ({
          time: b.time as Time,
          value: b.volume,
          color: b.close >= b.open ? "rgba(18, 168, 143, 0.24)" : "rgba(220, 76, 90, 0.24)",
        }))
      );

      const len = resampled.length;
      const visibleWindow = Math.min(Math.max(len, 24), 40);
      isFollowingLiveRef.current = true;
      setIsFollowingLive(true);
      chart.timeScale().applyOptions({ shiftVisibleRangeOnNewBar: true });

      const applyRange = () => {
        const activeChart = chartRef.current;
        if (!activeChart) return;
        activeChart.priceScale("right").applyOptions({ autoScale: true });
        const w = containerRef.current?.clientWidth ?? 0;
        if (w > 120) {
          hasFittedWidthRef.current = true;
          const nextRange = {
            from: Math.max(-2, len - visibleWindow),
            to: len + LIVE_RIGHT_OFFSET,
          };
          activeChart.timeScale().setVisibleLogicalRange(nextRange);
          syncSliderDom(nextRange);
        }
      };
      setAutoScale(true);
      applyRange();
      requestAnimationFrame(applyRange);

      renderedKeyRef.current = currentKey;
      renderedLenRef.current = len;
      lastRenderedTimeRef.current = lastTs;
      renderedBackfillNonceRef.current = gapBackfillNonce;
    } else if (hasBackfill) {
      const prevRange = chart.timeScale().getVisibleLogicalRange();
      const addedCount = resampled.length - renderedLenRef.current;
      cs.setData(
        resampled.map((b) => ({
          time: b.time as Time,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
        }))
      );
      vs.setData(
        resampled.map((b) => ({
          time: b.time as Time,
          value: b.volume,
          color: b.close >= b.open ? "rgba(18, 168, 143, 0.24)" : "rgba(220, 76, 90, 0.24)",
        }))
      );
      renderedLenRef.current = resampled.length;
      lastRenderedTimeRef.current = lastTs;
      renderedBackfillNonceRef.current = gapBackfillNonce;

      if (isFollowingLiveRef.current) {
        const w = prevRange ? Math.max(12, prevRange.to - prevRange.from) : 40;
        const liveRange = {
          from: Math.max(-2, resampled.length - w + LIVE_RIGHT_OFFSET),
          to: resampled.length + LIVE_RIGHT_OFFSET,
        };
        chart.timeScale().setVisibleLogicalRange(liveRange);
        syncSliderDom(liveRange);
      } else if (prevRange && addedCount !== 0) {
        chart.timeScale().setVisibleLogicalRange(prevRange);
        syncSliderDom(prevRange);
      }
    } else {
      // Update only bars >= lastRenderedTimeRef.current so ring-buffer eviction at 480 bars never resets zoom/pan
      let startIdx = resampled.length - 1;
      while (startIdx > 0 && resampled[startIdx - 1].time >= lastRenderedTimeRef.current) {
        startIdx--;
      }
      for (let i = startIdx; i < resampled.length; i++) {
        const b = resampled[i];
        cs.update({
          time: b.time as Time,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
        });
        vs.update({
          time: b.time as Time,
          value: b.volume,
          color: b.close >= b.open ? "rgba(18, 168, 143, 0.24)" : "rgba(220, 76, 90, 0.24)",
        });
      }
      renderedLenRef.current = resampled.length;
      lastRenderedTimeRef.current = lastTs;

      // Refresh slider track proportions as new live bars arrive (without jumping historical view)
      if (!isDraggingSliderRef.current) {
        syncSliderDom(chart.timeScale().getVisibleLogicalRange());
      }
    }

    paintOhlcDom(resampled[resampled.length - 1]);
  }, [resampled, selectedSymbol, timeframeSec, marketResetNonce, gapBackfillNonce, setAutoScale, syncSliderDom]);

  useEffect(() => {
    const cs = candleSeriesRef.current;
    if (!cs) return;
    if (showEraMarkers && chartMarkers.length > 0 && resampled.length > 0) {
      const minBarTime = resampled[0].time;
      const relevant = chartMarkers.filter(
        (m) => m.symbol === "ALL" || m.symbol === selectedSymbol
      );
      const sortedMarkers = relevant
        .map((m) => ({
          time: Math.floor(m.time / timeframeSec) * timeframeSec,
          color: m.color,
          label: m.label,
        }))
        .filter((m) => m.time >= minBarTime)
        .sort((a, b) => a.time - b.time);

      const seenTimes = new Set<number>();
      const validMarkers: SeriesMarker<Time>[] = [];
      for (const m of sortedMarkers) {
        if (seenTimes.has(m.time)) continue;
        seenTimes.add(m.time);
        validMarkers.push({
          time: m.time as Time,
          position: "aboveBar",
          color: m.color || "#FFC400",
          shape: "arrowDown",
          text: m.label.slice(0, 14),
        });
      }
      cs.setMarkers(validMarkers);
    } else {
      cs.setMarkers([]);
    }
  }, [selectedSymbol, timeframeSec, chartMarkers, showEraMarkers, resampled.length]);

  useEffect(() => {
    const cs = candleSeriesRef.current;
    if (!cs) return;
    for (const line of entryPriceLinesRef.current) {
      try {
        cs.removePriceLine(line);
      } catch {
        // ignore stale lines
      }
    }
    entryPriceLinesRef.current = [];
    if (!showEntryLine) return;

    const matchingHoldings = holdings?.filter((h) => h.symbol === selectedSymbol) ?? [];
    for (const holding of matchingHoldings) {
      const isLong = holding.position_type === "LONG";
      const line = cs.createPriceLine({
        price: holding.avg_entry_price,
        color: isLong ? "#12A88F" : "#E5A900",
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: `${holding.position_type} ${holding.quantity} @ ₹${holding.avg_entry_price.toFixed(2)}`,
      });
      entryPriceLinesRef.current.push(line);
    }
  }, [selectedSymbol, holdings, showEntryLine]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !chartCommand) return;
    const ts = chart.timeScale();
    const len = resampledRef.current.length;
    if (len === 0) return;

    if (chartCommand === "FIT") {
      const w = Math.min(Math.max(len, 24), 40);
      isFollowingLiveRef.current = true;
      setIsFollowingLive(true);
      ts.applyOptions({ shiftVisibleRangeOnNewBar: true });
      ts.setVisibleLogicalRange({ from: Math.max(-2, len - w), to: len + LIVE_RIGHT_OFFSET });
      chart.priceScale("right").applyOptions({ autoScale: true });
      setAutoScale(true);
    } else if (chartCommand === "RANGE_ALL") {
      ts.fitContent();
    } else if (chartCommand === "RANGE_10M") {
      const bars = Math.max(10, Math.round(600 / timeframeSec));
      isFollowingLiveRef.current = true;
      setIsFollowingLive(true);
      ts.applyOptions({ shiftVisibleRangeOnNewBar: true });
      ts.setVisibleLogicalRange({ from: Math.max(-2, len - bars), to: len + LIVE_RIGHT_OFFSET });
    } else if (chartCommand === "RANGE_30M") {
      const bars = Math.max(15, Math.round(1800 / timeframeSec));
      isFollowingLiveRef.current = true;
      setIsFollowingLive(true);
      ts.applyOptions({ shiftVisibleRangeOnNewBar: true });
      ts.setVisibleLogicalRange({ from: Math.max(-2, len - bars), to: len + LIVE_RIGHT_OFFSET });
    } else if (chartCommand === "ZOOM_IN" || chartCommand === "ZOOM_OUT") {
      const range = ts.getVisibleLogicalRange();
      if (range) {
        const span = range.to - range.from;
        const factor = chartCommand === "ZOOM_IN" ? 0.72 : 1.38;
        const nextSpan = Math.min(Math.max(span * factor, 10), Math.max(len + 20, 480));
        ts.setVisibleLogicalRange({
          from: range.to - nextSpan,
          to: range.to,
        });
      }
    }
  }, [chartCommandNonce, chartCommand, timeframeSec, setAutoScale]);

  const jumpToLive = useCallback(() => {
    const chart = chartRef.current;
    const len = resampledRef.current.length;
    if (!chart || len === 0) return;

    const ts = chart.timeScale();
    const currentRange = ts.getVisibleLogicalRange();
    const currentSpan = currentRange ? Math.max(12, Math.min(len + 8, currentRange.to - currentRange.from)) : Math.min(Math.max(len, 24), 40);

    isFollowingLiveRef.current = true;
    setIsFollowingLive(true);
    ts.applyOptions({ shiftVisibleRangeOnNewBar: true });

    const nextRange = {
      from: Math.max(-2, len + LIVE_RIGHT_OFFSET - currentSpan),
      to: len + LIVE_RIGHT_OFFSET,
    };
    ts.setVisibleLogicalRange(nextRange);
    syncSliderDom(nextRange);
  }, [syncSliderDom]);

  const applySliderFrom = useCallback(
    (targetFrom: number, span: number) => {
      const chart = chartRef.current;
      const len = resampledRef.current.length;
      if (!chart || len === 0) return;

      const totalSpan = len + LIVE_RIGHT_OFFSET;
      const maxFrom = Math.max(0, totalSpan - span);
      const clampedFrom = Math.max(0, Math.min(maxFrom, targetFrom));
      const nextRange = {
        from: clampedFrom,
        to: clampedFrom + span,
      };
      chart.timeScale().setVisibleLogicalRange(nextRange);
      syncSliderDom(nextRange);
    },
    [syncSliderDom]
  );

  const handleSliderPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const track = sliderTrackRef.current;
    const chart = chartRef.current;
    const len = resampledRef.current.length;
    if (!track || !chart || len <= 1) return;

    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    document.body.style.userSelect = "none";

    isDraggingSliderRef.current = true;
    setIsDraggingSlider(true);

    const rect = track.getBoundingClientRect();
    const currentRange = chart.timeScale().getVisibleLogicalRange();
    const totalSpan = len + LIVE_RIGHT_OFFSET;
    const span = currentRange
      ? Math.max(8, Math.min(totalSpan, currentRange.to - currentRange.from))
      : Math.min(Math.max(len, 24), 40);
    const currentFrom = currentRange ? Math.max(0, currentRange.from) : Math.max(0, totalSpan - span);

    const clickedInsideHandle =
      sliderHandleRef.current &&
      (e.target === sliderHandleRef.current || sliderHandleRef.current.contains(e.target as Node));

    let startFrom = currentFrom;
    if (!clickedInsideHandle) {
      const clickRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
      startFrom = clickRatio * totalSpan - span / 2;
      applySliderFrom(startFrom, span);
      const updatedRange = chart.timeScale().getVisibleLogicalRange();
      startFrom = updatedRange ? Math.max(0, updatedRange.from) : startFrom;
    }

    dragCtxRef.current = {
      startX: e.clientX,
      startFrom,
      span,
      trackWidth: Math.max(1, rect.width),
      rafId: null,
    };
  };

  const handleSliderPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const ctx = dragCtxRef.current;
    const len = resampledRef.current.length;
    if (!ctx || len <= 1) return;

    const totalSpan = len + LIVE_RIGHT_OFFSET;
    const deltaRatio = (e.clientX - ctx.startX) / ctx.trackWidth;
    const nextFrom = ctx.startFrom + deltaRatio * totalSpan;

    if (ctx.rafId !== null) cancelAnimationFrame(ctx.rafId);
    ctx.rafId = requestAnimationFrame(() => {
      applySliderFrom(nextFrom, ctx.span);
    });
  };

  const finishSliderDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const ctx = dragCtxRef.current;
    if (!ctx) return;
    if (ctx.rafId !== null) cancelAnimationFrame(ctx.rafId);
    dragCtxRef.current = null;

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    document.body.style.userSelect = "";
    isDraggingSliderRef.current = false;
    setIsDraggingSlider(false);

    const chart = chartRef.current;
    if (chart) {
      syncSliderDom(chart.timeScale().getVisibleLogicalRange());
    }
  };

  useEffect(() => {
    return () => {
      document.body.style.userSelect = "";
      if (dragCtxRef.current?.rafId) {
        cancelAnimationFrame(dragCtxRef.current.rafId);
      }
    };
  }, []);

  const handleSliderKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const chart = chartRef.current;
    const len = resampledRef.current.length;
    if (!chart || len <= 1) return;
    const range = chart.timeScale().getVisibleLogicalRange();
    if (!range) return;
    const span = Math.max(8, range.to - range.from);
    const step = Math.max(2, Math.round(span * 0.2));

    if (e.key === "ArrowLeft") {
      e.preventDefault();
      applySliderFrom(range.from - step, span);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      applySliderFrom(range.from + step, span);
    } else if (e.key === "Home") {
      e.preventDefault();
      applySliderFrom(0, span);
    } else if (e.key === "End") {
      e.preventDefault();
      jumpToLive();
    }
  };

  const tfLabel = timeframeSec === 60 ? "1m" : `${timeframeSec}s`;
  const oldestTimeText = resampled.length > 0 ? formatIstClock(resampled[0].time) : "—";

  return (
    <div className="flex flex-col w-full h-full min-h-[260px] sm:min-h-[320px] lg:min-h-0 bg-transparent select-none">
      {/* Clean Dedicated Chart Header Bar */}
      <div className="min-h-9 px-2.5 sm:px-3 lg:px-4 py-1.5 sm:py-1 border-b border-[var(--tv-border)] bg-[var(--tv-chrome-secondary)] flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 shrink-0">
        <div className="flex items-center justify-between gap-2 text-xs min-w-0 w-full sm:w-auto">
          <div className="flex items-center gap-2 min-w-0">
            <CompanyIcon
              symbol={selectedSymbol}
              companyName={stock?.company_name}
              sector={stock?.sector}
              size="sm"
            />
            <span className="font-mono font-bold text-[var(--tv-text)]">{selectedSymbol}</span>
            <span className="text-[var(--tv-muted)] hidden sm:inline truncate">
              {stock?.company_name || selectedSymbol}
            </span>
            <span className="text-[var(--tv-border)] hidden lg:inline">·</span>
            <span className="font-mono text-[11px] font-medium text-[var(--tv-yellow-text)] hidden lg:inline">
              {tfLabel}
            </span>
            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-medium ${
                isMarketOpen
                  ? "bg-[#12A88F]/12 text-[#12A88F]"
                  : "bg-[#DC4C5A]/12 text-[#DC4C5A]"
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${isMarketOpen ? "bg-[#12A88F]" : "bg-[#DC4C5A]"}`} />
              {isMarketOpen ? "Live" : "Paused"}
            </span>
          </div>

          {/* Mobile & Tablet Inline Timeframe Controls (desktop uses top bar) */}
          <div className="flex lg:hidden items-center gap-0.5 p-0.5 rounded-md bg-[var(--tv-surface)] border border-[var(--tv-border)] shrink-0">
            {CHART_TIMEFRAMES.map((tf) => (
              <button
                key={tf.sec}
                type="button"
                onClick={() => setTimeframeSec(tf.sec)}
                className={`px-1.5 py-0.5 rounded border text-[10px] font-mono transition-colors ${
                  timeframeSec === tf.sec
                    ? "bg-[var(--tv-yellow-tint)] border-[var(--tv-yellow-border)] text-[var(--tv-yellow-text)] font-semibold"
                    : "border-transparent text-[var(--tv-muted)] hover:text-[var(--tv-text)]"
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono tabular-nums">
          <span
            ref={candleTimeRef}
            title="Timestamp of the inspected candle (hover chart to inspect historical bars)"
            className="px-1.5 py-0.2 rounded bg-[var(--tv-surface)] border border-[var(--tv-border)] text-[10px] text-[var(--tv-muted)]"
          >
            Latest
          </span>
          <span className="text-[var(--tv-muted)]">
            O <span ref={oRef}>—</span>
          </span>
          <span className="text-[var(--tv-muted)]">
            H <span ref={hRef}>—</span>
          </span>
          <span className="text-[var(--tv-muted)]">
            L <span ref={lRef}>—</span>
          </span>
          <span className="text-[var(--tv-muted)]">
            C <span ref={cRef}>—</span>
          </span>
          <span ref={chgRef}>—</span>
          <span className="text-[var(--tv-muted)]">
            Vol <span ref={volRef} className="text-[var(--tv-text)] font-medium">—</span>
          </span>
        </div>
      </div>

      {/* Uninterrupted Candlestick Canvas */}
      <div
        className="relative flex-1 min-h-0 w-full"
        onDoubleClick={() => dispatchChartCommand("FIT")}
      >
        <div ref={containerRef} className="w-full h-full" />
      </div>

      {/* Horizontal Chart History Navigation Slider */}
      <div className="h-8 sm:h-7 border-t border-[var(--tv-border)] bg-[var(--tv-chrome-secondary)] px-2.5 sm:px-3 lg:px-4 flex items-center gap-2 sm:gap-2.5 text-[10px] font-mono shrink-0">
        <span
          title="Oldest loaded candle timestamp"
          className="text-[var(--tv-muted)] tabular-nums shrink-0 hidden sm:inline-flex items-center gap-1"
        >
          <History className="w-3 h-3" strokeWidth={1.75} />
          {oldestTimeText}
        </span>

        {/* Interactive Timeline Track */}
        <div
          ref={sliderTrackRef}
          role="slider"
          aria-label="Navigate historical candles"
          aria-valuemin={0}
          aria-valuemax={Math.max(1, resampled.length)}
          aria-valuetext={isFollowingLive ? "Following latest live candles" : "Inspecting historical candles"}
          tabIndex={0}
          onPointerDown={handleSliderPointerDown}
          onPointerMove={handleSliderPointerMove}
          onPointerUp={finishSliderDrag}
          onPointerCancel={finishSliderDrag}
          onKeyDown={handleSliderKeyDown}
          title="Drag left for older candles, right for latest candles (Arrow keys / Home / End supported)"
          className="relative flex-1 h-7 sm:h-5 flex items-center cursor-pointer touch-none group focus:outline-none"
        >
          {/* Base History Track */}
          <div className="relative w-full h-2.5 rounded-full bg-[var(--tv-surface)] border border-[var(--tv-border)] overflow-hidden">
            {/* Past history subtle fill before visible window */}
            <div
              ref={sliderPastFillRef}
              className="absolute inset-y-0 left-0 bg-[var(--tv-elevated)]/85"
              style={{ width: "0%" }}
            />
            {/* Live end marker on extreme right */}
            <div className="absolute inset-y-0 right-0 w-1 bg-[#12A88F]" />
          </div>

          {/* Draggable Visible Window Thumb */}
          <div
            ref={sliderHandleRef}
            className={`absolute top-0.5 bottom-0.5 rounded-full border shadow-sm transition-colors flex items-center justify-between px-1.5 ${
              isDraggingSlider
                ? "bg-[#FFC400]/32 border-[#FFC400]"
                : isFollowingLive
                ? "bg-[#12A88F]/20 border-[#12A88F]/75 group-hover:bg-[#12A88F]/30"
                : "bg-[#FFC400]/22 border-[#FFC400]/85 group-hover:bg-[#FFC400]/35"
            }`}
            style={{ left: "0%", width: "100%" }}
          >
            <span className="w-0.5 h-2 rounded-full bg-[var(--tv-text)]/50 pointer-events-none" />
            <span className="w-4 h-0.5 rounded-full bg-[var(--tv-text)]/70 pointer-events-none" />
            <span className="w-0.5 h-2 rounded-full bg-[var(--tv-text)]/50 pointer-events-none" />
          </div>
        </div>

        <span
          ref={windowLabelRef}
          title="Currently visible candle time range"
          className="text-[var(--tv-muted)] tabular-nums shrink-0 hidden sm:inline"
        >
          —
        </span>

        <button
          type="button"
          onClick={jumpToLive}
          title={isFollowingLive ? "Following latest live candles" : "Snap back to the latest live candles"}
          className={`px-2 py-0.5 rounded border text-[10px] font-semibold inline-flex items-center gap-1 shrink-0 transition-all duration-150 active:scale-[0.97] ${
            isFollowingLive
              ? "bg-[#12A88F]/12 text-[#12A88F] border-[#12A88F]/30"
              : "bg-[#FFC400] hover:bg-[#E5A900] text-[#090A0C] border-[#FFC400] font-bold"
          }`}
        >
          <Radio className="w-2.5 h-2.5" strokeWidth={2} />
          <span>{isFollowingLive ? "LIVE" : "Go Live"}</span>
          {!isFollowingLive && <ArrowRight className="w-2.5 h-2.5" strokeWidth={2} />}
        </button>
      </div>

      {/* Bottom Range & Scale Bar */}
      <div className="h-9 sm:h-8 border-t border-[var(--tv-border)] bg-[var(--tv-chrome)] px-2.5 sm:px-3 lg:px-4 flex items-center justify-between gap-2 text-[11px] shrink-0 overflow-x-auto scroller">
        <div className="flex items-center gap-1 shrink-0">
          {[
            { label: "10m", cmd: "RANGE_10M" as const, title: "Last 10 minutes" },
            { label: "30m", cmd: "RANGE_30M" as const, title: "Last 30 minutes" },
            { label: "Fit", cmd: "FIT" as const, title: "Fit recent candles" },
            { label: "All", cmd: "RANGE_ALL" as const, title: "Fit full session" },
          ].map((btn) => (
            <button
              key={btn.label}
              type="button"
              title={btn.title}
              onClick={() => dispatchChartCommand(btn.cmd)}
              className="px-2 py-1 sm:py-0.5 rounded-md font-medium text-[var(--tv-muted)] hover:text-[var(--tv-yellow-text)] hover:bg-[var(--tv-elevated)] active:scale-[0.96] transition-all duration-150"
            >
              {btn.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => dispatchChartCommand("ZOOM_IN")}
            title="Zoom In"
            aria-label="Zoom in chart"
            className="lg:hidden p-1 rounded-md text-[var(--tv-muted)] hover:text-[var(--tv-yellow-text)] hover:bg-[var(--tv-elevated)] active:scale-95 transition-all"
          >
            <ZoomIn className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={() => dispatchChartCommand("ZOOM_OUT")}
            title="Zoom Out"
            aria-label="Zoom out chart"
            className="lg:hidden p-1 rounded-md text-[var(--tv-muted)] hover:text-[var(--tv-yellow-text)] hover:bg-[var(--tv-elevated)] active:scale-95 transition-all"
          >
            <ZoomOut className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 font-mono shrink-0">
          <span className="text-[var(--tv-muted)] tabular-nums hidden sm:inline-flex items-center gap-1">
            <Clock className="w-3 h-3" strokeWidth={1.75} />
            {clockText} IST
          </span>
          <span className="text-[var(--tv-border)] hidden sm:inline">|</span>
          <button
            type="button"
            onClick={() => setPriceScaleMode(priceScaleMode === "PERCENT" ? "NORMAL" : "PERCENT")}
            title="Toggle Percentage Price Scale"
            className={`px-1.5 py-0.5 rounded border text-[11px] font-semibold transition-all duration-150 active:scale-95 ${
              priceScaleMode === "PERCENT"
                ? "text-[var(--tv-yellow-text)] bg-[var(--tv-yellow-tint)] border-[var(--tv-yellow-border)]"
                : "border-transparent text-[var(--tv-muted)] hover:text-[var(--tv-text)]"
            }`}
          >
            %
          </button>
          <button
            type="button"
            onClick={() => setPriceScaleMode(priceScaleMode === "LOG" ? "NORMAL" : "LOG")}
            title="Toggle Logarithmic Price Scale"
            className={`px-1.5 py-0.5 rounded border text-[11px] font-semibold transition-all duration-150 active:scale-95 ${
              priceScaleMode === "LOG"
                ? "text-[var(--tv-yellow-text)] bg-[var(--tv-yellow-tint)] border-[var(--tv-yellow-border)]"
                : "border-transparent text-[var(--tv-muted)] hover:text-[var(--tv-text)]"
            }`}
          >
            log
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !autoScale;
              setAutoScale(next);
              chartRef.current?.priceScale("right").applyOptions({ autoScale: next });
            }}
            title="Toggle Auto Price Scaling"
            className={`px-1.5 py-0.5 rounded border text-[11px] font-semibold transition-all duration-150 active:scale-95 ${
              autoScale
                ? "text-[var(--tv-yellow-text)] bg-[var(--tv-yellow-tint)] border-[var(--tv-yellow-border)]"
                : "border-transparent text-[var(--tv-muted)] hover:text-[var(--tv-text)]"
            }`}
          >
            auto
          </button>
        </div>
      </div>
    </div>
  );
}

function getInitialTheme(): "light" | "dark" {
  const meta = document.querySelector('meta[name="color-scheme"]')?.getAttribute("content");
  if (meta === "light" || meta === "dark") return meta;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
