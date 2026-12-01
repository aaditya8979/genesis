import { memo, useId } from "react";
import { useResolvedTheme } from "../lib/theme";

interface GaiBrandLogoProps {
  /** Desktop: 42-46px height; Mobile: 32-36px height; Hero: login showcase */
  size?: "sm" | "header" | "loader" | "hero";
  /** Brief subtle surge during primary background lightning strike on login page */
  surgeSync?: boolean;
}

/**
 * Official G-Ai brand logo matching the reference identity:
 * - Sweeping orange-to-yellow gradient "G" rising into a sharp blade
 * - Integrated golden lightning spear cutting diagonally upward
 * - Crisp white/platinum "Ai" letters (dark-tinted in light theme)
 * - Stationary double-pulse golden heartbeat halo & subtle light sweep
 */
export const GaiBrandLogo = memo(function GaiBrandLogo({
  size = "header",
  surgeSync = false,
}: GaiBrandLogoProps) {
  const theme = useResolvedTheme();
  const isDark = theme === "dark" || size === "hero";
  const uid = useId().replace(/:/g, "");
  const gGradId = `gaiG_${uid}`;
  const boltGradId = `gaiBolt_${uid}`;
  const aiGradId = `gaiAi_${uid}`;

  const heightClass =
    size === "hero"
      ? "h-[68px] sm:h-[88px] lg:h-[108px] w-auto"
      : size === "loader"
      ? "h-11 w-auto"
      : size === "sm"
      ? "h-[34px] w-auto"
      : "h-[34px] sm:h-[40px] lg:h-[44px] w-auto";

  return (
    <span
      className={`gai-logo-wrap ${surgeSync ? "gai-logo-surge" : ""} relative inline-flex items-center justify-center select-none shrink-0`}
      aria-label="G-Ai official logo"
    >
      {/* Golden radial energy halo pulsing with 2-beat heartbeat cadence */}
      <span
        aria-hidden="true"
        className="gai-logo-halo pointer-events-none absolute -inset-x-3 -inset-y-1.5 rounded-full"
      />

      {/* Clipped wrapper for subtle occasional specular light sweep */}
      <span className="relative inline-flex items-center overflow-hidden rounded-sm">
        <svg
          viewBox="0 0 116 64"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className={`${heightClass} gai-logo-svg relative z-10`}
          role="img"
          aria-hidden="true"
        >
          <defs>
            {/* Rich orange-to-bright-yellow gradient on sweeping "G" */}
            <linearGradient id={gGradId} x1="8" y1="54" x2="66" y2="8" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FFA000" />
              <stop offset="45%" stopColor="#FFC400" />
              <stop offset="100%" stopColor="#FFE87A" />
            </linearGradient>

            {/* Bright sunlit gold on lightning spear */}
            <linearGradient id={boltGradId} x1="18" y1="60" x2="68" y2="4" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#E58900" />
              <stop offset="42%" stopColor="#FFC400" />
              <stop offset="100%" stopColor="#FFF099" />
            </linearGradient>

            {/* Crisp white/platinum "Ai" letters on dark (charcoal on light) */}
            <linearGradient id={aiGradId} x1="60" y1="24" x2="108" y2="50" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor={isDark ? "#FFFFFF" : "#15181E"} />
              <stop offset="100%" stopColor={isDark ? "#E2E6EE" : "#292D35"} />
            </linearGradient>
          </defs>

          {/* Sweeping golden "G" arcing into upper-right horn */}
          <path
            d="M66.5 7.5C58.2 12.8 49.4 16.2 38.6 16.4C24.2 16.6 15.8 22.8 14.8 33.4C13.9 43.2 21.6 49.4 33.2 49.2C36.8 49.1 39.8 48.3 42.1 46.8L46.1 36.2H31.5L34.1 29.8H54.2L47.2 48.2C42.9 53.5 36.8 56.2 28.8 56.2C14.2 56.2 5.4 46.4 6.8 32.8C8.3 18.6 20.6 9.6 38.2 9.4C48.8 9.2 57.6 10.2 66.5 7.5Z"
            fill={`url(#${gGradId})`}
          />

          {/* Subtle recessed shadow edge separating "G" crossbar and lightning spear */}
          <path
            d="M19.8 60.5L68.4 6.2L53.6 30.8L60.2 30.8L44.2 51.4L48.6 34.4H39.8L19.8 60.5Z"
            fill={isDark ? "#090A0C" : "#F6F6F2"}
            opacity="0.7"
          />

          {/* Sharp diagonal lightning spear piercing from bottom-left to top-right peak */}
          <path
            d="M21.4 59.2L67.2 7.2L51.8 30.2H58.6L43.2 50.2L47.8 33.8H39.6L21.4 59.2Z"
            fill={`url(#${boltGradId})`}
          />

          {/* Bold uppercase "A" */}
          <path
            d="M72.6 25.2H79.8L91.8 51.4H84.4L81.8 45.2H68.8L66.1 51.4H59.0L72.6 25.2ZM75.5 31.8L71.2 40.2H79.6L75.5 31.8Z"
            fill={`url(#${aiGradId})`}
          />

          {/* Crisp lowercase "i" with white/platinum dot */}
          <rect x="94.6" y="32.2" width="6.2" height="19.2" rx="1.2" fill={`url(#${aiGradId})`} />
          <rect x="94.6" y="24.6" width="6.2" height="5.2" rx="1.2" fill={`url(#${aiGradId})`} />
        </svg>

        {/* Occasional gentle specular sweep */}
        <span
          aria-hidden="true"
          className="gai-logo-sweep pointer-events-none absolute inset-y-0 w-7 z-20"
        />
      </span>
    </span>
  );
});
