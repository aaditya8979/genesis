import { memo } from "react";
import { useResolvedTheme } from "../lib/theme";

/**
 * Visible black-and-charcoal outer energy background featuring crisp diagonal
 * golden streaks, angular light trails, and warm corner illumination matching
 * the G-Ai visual reference while keeping the center chart area crisp.
 */
export const GaiEnergyBackdrop = memo(function GaiEnergyBackdrop() {
  const theme = useResolvedTheme();
  const isDark = theme === "dark";

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
    >
      {/* Base charcoal vignette & warm outer-corner illumination */}
      <div
        className="absolute inset-0"
        style={{
          background: isDark
            ? [
                "radial-gradient(420px 140px at 7% 2.5%, rgba(255, 178, 0, 0.28), rgba(229, 140, 0, 0.08) 52%, transparent 78%)",
                "radial-gradient(640px 280px at 94% 4%, rgba(255, 204, 24, 0.26), rgba(229, 154, 0, 0.08) 52%, transparent 76%)",
                "radial-gradient(520px 360px at 2% 92%, rgba(255, 196, 0, 0.24), rgba(229, 140, 0, 0.07) 52%, transparent 76%)",
                "radial-gradient(520px 320px at 96% 94%, rgba(255, 180, 0, 0.20), transparent 74%)",
                "linear-gradient(180deg, #101216 0%, #090A0C 28%, #090A0C 78%, #0D0F13 100%)",
              ].join(", ")
            : [
                "radial-gradient(480px 180px at 8% 3%, rgba(255, 196, 0, 0.16), transparent 74%)",
                "radial-gradient(520px 240px at 95% 4%, rgba(229, 169, 0, 0.15), transparent 74%)",
                "radial-gradient(460px 300px at 2% 92%, rgba(255, 196, 0, 0.12), transparent 74%)",
              ].join(", "),
        }}
      />

      {/* Crisp visible SVG diagonal golden streaks & fine architectural energy lines */}
      <svg
        viewBox="0 0 1600 900"
        preserveAspectRatio="none"
        className={`absolute inset-0 w-full h-full ${isDark ? "opacity-100" : "opacity-45"}`}
      >
        <defs>
          <linearGradient id="gaiRayTopRightBright" x1="100%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#FFE36E" stopOpacity="0.92" />
            <stop offset="38%" stopColor="#FFC400" stopOpacity="0.56" />
            <stop offset="78%" stopColor="#E5A900" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#E5A900" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="gaiRayTopRightSoft" x1="100%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#FFC400" stopOpacity="0.46" />
            <stop offset="65%" stopColor="#FF9800" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#FFC400" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="gaiRayBottomLeft" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#FFE36E" stopOpacity="0.88" />
            <stop offset="42%" stopColor="#FFC400" stopOpacity="0.48" />
            <stop offset="82%" stopColor="#E5A900" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#FFC400" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="gaiRayBottomRight" x1="100%" y1="100%" x2="0%" y2="0%">
            <stop offset="0%" stopColor="#FFC400" stopOpacity="0.62" />
            <stop offset="55%" stopColor="#E5A900" stopOpacity="0.20" />
            <stop offset="100%" stopColor="#FFC400" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Top-left subtle angular contour edge under brand lockup */}
        <path
          d="M0 49 L320 49 L354 32"
          stroke="#FFC400"
          strokeOpacity="0.42"
          strokeWidth="1.25"
          fill="none"
        />

        {/* Top-right sweeping diagonal golden streaks */}
        <polygon points="1220,0 1405,0 1070,190 1030,190" fill="url(#gaiRayTopRightSoft)" />
        <polygon points="1420,0 1456,0 1165,175 1148,175" fill="url(#gaiRayTopRightBright)" />
        <polygon points="1505,0 1600,0 1600,52 1280,205 1266,205" fill="url(#gaiRayTopRightSoft)" />
        <line x1="1588" y1="0" x2="1272" y2="188" stroke="#FFE36E" strokeOpacity="0.68" strokeWidth="1.6" />
        <line x1="1510" y1="0" x2="1205" y2="164" stroke="#FFC400" strokeOpacity="0.42" strokeWidth="1" />

        {/* Subtle golden hairline contouring right header edge */}
        <path
          d="M1110 49 L1472 49 L1594 12"
          stroke="#FFE36E"
          strokeOpacity="0.58"
          strokeWidth="1.4"
          fill="none"
        />

        {/* Left margin fine golden edge energy rail */}
        <line x1="2" y1="160" x2="2" y2="660" stroke="#FFC400" strokeOpacity="0.32" strokeWidth="1.5" />
        <polygon points="0,340 42,275 42,295 0,362" fill="url(#gaiRayBottomLeft)" opacity="0.5" />

        {/* Bottom-left unmistakable diagonal golden streaks */}
        <polygon points="0,585 112,900 72,900 0,665" fill="url(#gaiRayBottomLeft)" opacity="0.68" />
        <polygon points="0,715 58,900 30,900 0,785" fill="url(#gaiRayBottomLeft)" opacity="0.92" />
        <polygon points="18,900 245,738 256,744 54,900" fill="url(#gaiRayBottomLeft)" opacity="0.48" />
        <line x1="0" y1="735" x2="165" y2="900" stroke="#FFE36E" strokeOpacity="0.65" strokeWidth="1.5" />
        <line x1="0" y1="812" x2="88" y2="900" stroke="#FFC400" strokeOpacity="0.52" strokeWidth="1.2" />

        {/* Bottom-right diagonal golden corner flare */}
        <polygon points="1410,900 1600,745 1600,780 1445,900" fill="url(#gaiRayBottomRight)" />
        <polygon points="1505,900 1600,822 1600,842 1528,900" fill="url(#gaiRayBottomRight)" />
        <line x1="1425" y1="900" x2="1600" y2="762" stroke="#FFE36E" strokeOpacity="0.55" strokeWidth="1.25" />
      </svg>
    </div>
  );
});
