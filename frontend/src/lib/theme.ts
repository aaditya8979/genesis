import { useEffect, useState } from "react";

export type ResolvedTheme = "light" | "dark";

export function getSystemScheme(): ResolvedTheme {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function getRenderedTheme(): ResolvedTheme {
  const meta = document.querySelector('meta[name="color-scheme"]')?.getAttribute("content");
  if (meta === "light" || meta === "dark") return meta;
  return getSystemScheme();
}

export function toggleColorScheme(): ResolvedTheme {
  const current = getRenderedTheme();
  const target: ResolvedTheme = current === "dark" ? "light" : "dark";
  try {
    localStorage.setItem("color-scheme", target);
  } catch {
    // ignore storage errors
  }
  const metaEl = document.querySelector('meta[name="color-scheme"]');
  if (metaEl) {
    metaEl.setAttribute("content", target);
  }
  return target;
}

export function useResolvedTheme(): ResolvedTheme {
  const [theme, setTheme] = useState<ResolvedTheme>(() =>
    typeof window !== "undefined" ? getRenderedTheme() : "dark"
  );

  useEffect(() => {
    const sync = () => setTheme(getRenderedTheme());
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", sync);

    const metaEl = document.querySelector('meta[name="color-scheme"]');
    let observer: MutationObserver | null = null;
    if (metaEl) {
      observer = new MutationObserver(sync);
      observer.observe(metaEl, { attributes: true, attributeFilter: ["content"] });
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key === "color-scheme") {
        const meta = document.querySelector('meta[name="color-scheme"]');
        if (meta) meta.setAttribute("content", e.newValue ?? "dark");
        sync();
      }
    };
    window.addEventListener("storage", onStorage);

    return () => {
      mq.removeEventListener("change", sync);
      observer?.disconnect();
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return theme;
}

export const GAI_CHART_PALETTE = {
  dark: {
    bg: "#090A0C",
    text: "#A1A6B0",
    grid: "rgba(245, 245, 245, 0.035)",
    border: "#292D35",
    crosshair: "#5A606D",
    crosshairLabel: "#1B1F26",
    accent: "#FFC400",
  },
  light: {
    bg: "#F6F6F2",
    text: "#5A606D",
    grid: "rgba(15, 17, 21, 0.055)",
    border: "#DCDDE2",
    crosshair: "#8D93A0",
    crosshairLabel: "#111317",
    accent: "#E5A900",
  },
} as const;

const BADGE_PALETTE = [
  "#FFC400",
  "#12A88F",
  "#E5A900",
  "#4C82EB",
  "#7E57C2",
  "#EC4899",
  "#06B6D4",
  "#10B981",
];

export function getSymbolBadgeColor(symbol: string): string {
  let h = 0;
  for (let i = 0; i < symbol.length; i++) {
    h = (h * 31 + symbol.charCodeAt(i)) >>> 0;
  }
  return BADGE_PALETTE[h % BADGE_PALETTE.length];
}
