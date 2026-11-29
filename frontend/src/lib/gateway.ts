import { CandleBar } from "./types";

const PRIMARY_HTTP = (import.meta.env.VITE_API_URL || "").trim().replace(/\/+$/, "");
const FALLBACK_RAW = import.meta.env.VITE_FALLBACK_URLS || "";

// Scrub any previously cached ?api= override or raw admin secret from prior builds
try {
  localStorage.removeItem("genesis_api_override");
  localStorage.removeItem("genesis_admin_secret");
} catch {
  // ignore storage unavailability
}

export const GATEWAY_HTTP_ENDPOINTS: string[] = (() => {
  const explicit = [
    PRIMARY_HTTP,
    ...FALLBACK_RAW.split(",")
      .map((s: string) => s.trim().replace(/\/+$/, ""))
      .filter(Boolean),
  ].filter(Boolean);
  const unique = explicit.filter((v, i, a) => a.indexOf(v) === i);
  return unique.length > 0 ? unique : [""];
})();

let activeGatewayIndex = 0;

export function getActiveHttpBase(): string {
  return GATEWAY_HTTP_ENDPOINTS[activeGatewayIndex] ?? "";
}

export function getActiveWsUrl(path: string): string {
  const explicitWs = import.meta.env.VITE_WS_URL;
  if (activeGatewayIndex === 0 && explicitWs && path === "/ws/market") {
    return explicitWs;
  }
  const base = getActiveHttpBase();
  if (!base) {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${window.location.host}${path}`;
  }
  return base.replace(/^http/, "ws") + path;
}

export function rotateGateway(): string {
  if (GATEWAY_HTTP_ENDPOINTS.length > 1) {
    activeGatewayIndex = (activeGatewayIndex + 1) % GATEWAY_HTTP_ENDPOINTS.length;
  }
  return getActiveHttpBase();
}

export function formatSignedInr(val: number, showPlus = true): string {
  const safe = Math.abs(val) < 0.005 ? 0 : val;
  const absFormatted = Math.abs(safe).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (safe < 0) return `-₹${absFormatted}`;
  if (safe > 0 && showPlus) return `+₹${absFormatted}`;
  return `₹${absFormatted}`;
}

export class ApiError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export interface ApiRequestInit extends RequestInit {
  timeoutMs?: number;
}

export async function apiFetch<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
  const isAdminPath = path.includes("/admin") || path.includes("/system/");
  const studentToken = localStorage.getItem("genesis_token");
  const adminToken = localStorage.getItem("genesis_admin_token");
  const { timeoutMs = 8000, ...fetchInit } = init;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(fetchInit.headers as Record<string, string> | undefined),
  };
  if (!headers["Authorization"]) {
    if (isAdminPath && adminToken) {
      headers["Authorization"] = `Bearer ${adminToken}`;
    } else if (!isAdminPath && studentToken) {
      headers["Authorization"] = `Bearer ${studentToken}`;
    }
  }

  let lastErr: Error | null = null;
  const attempts = Math.max(1, GATEWAY_HTTP_ENDPOINTS.length);

  for (let i = 0; i < attempts; i++) {
    const base = getActiveHttpBase();
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetch(`${base}${path}`, {
        ...fetchInit,
        headers,
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        let hasJsonDetail = false;
        try {
          const j = await res.json();
          if (j?.detail) {
            detail = j.detail;
            hasJsonDetail = true;
          }
        } catch {
          // ignore non-JSON gateway responses
        }
        // Rotate on 502/503/504 OR opaque non-JSON 500 proxy errors
        if ((res.status >= 502 || (res.status === 500 && !hasJsonDetail)) && attempts > 1 && i < attempts - 1) {
          rotateGateway();
          continue;
        }
        throw new ApiError(detail, res.status);
      }
      return (await res.json()) as T;
    } catch (err: any) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (err?.name === "AbortError" || err?.message?.includes("Failed to fetch")) {
        rotateGateway();
        continue;
      }
      throw lastErr;
    }
  }
  throw lastErr || new ApiError("All backend gateways unreachable", 503);
}

// Local Ring Buffer cache for zero-blank-screen insurance on transient disconnects
const CACHE_KEY = "genesis_candle_ring_cache";

export function saveCandleRingCache(candlesBySymbol: Record<string, CandleBar[]>): void {
  try {
    const trimmed: Record<string, CandleBar[]> = {};
    for (const [sym, bars] of Object.entries(candlesBySymbol)) {
      if (bars && bars.length > 0) {
        trimmed[sym] = bars.slice(-240);
      }
    }
    localStorage.setItem(CACHE_KEY, JSON.stringify(trimmed));
  } catch {
    // quota full, fallback to trimmed 120 bars
    try {
      const smaller: Record<string, CandleBar[]> = {};
      for (const [sym, bars] of Object.entries(candlesBySymbol)) {
        if (bars && bars.length > 0) smaller[sym] = bars.slice(-120);
      }
      localStorage.setItem(CACHE_KEY, JSON.stringify(smaller));
    } catch {
      // ignore cleanly
    }
  }
}

export function loadCandleRingCache(): Record<string, CandleBar[]> {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

