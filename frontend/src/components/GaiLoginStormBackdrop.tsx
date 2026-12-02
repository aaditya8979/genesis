import { memo } from "react";

const DECORATIVE_CANDLES: Array<{
  x: number;
  wTop: number;
  wBot: number;
  bTop: number;
  bH: number;
  up: boolean;
}> = [
  { x: 48, wTop: 432, wBot: 488, bTop: 446, bH: 26, up: true },
  { x: 76, wTop: 416, wBot: 470, bTop: 428, bH: 24, up: true },
  { x: 104, wTop: 424, wBot: 486, bTop: 438, bH: 30, up: false },
  { x: 132, wTop: 448, wBot: 512, bTop: 462, bH: 28, up: false },
  { x: 160, wTop: 420, wBot: 482, bTop: 434, bH: 32, up: true },
  { x: 188, wTop: 392, wBot: 454, bTop: 404, bH: 28, up: true },
  { x: 216, wTop: 374, wBot: 438, bTop: 388, bH: 30, up: true },
  { x: 244, wTop: 386, wBot: 446, bTop: 400, bH: 24, up: false },
  { x: 272, wTop: 364, wBot: 424, bTop: 376, bH: 28, up: true },
  { x: 300, wTop: 342, wBot: 402, bTop: 356, bH: 32, up: true },
  { x: 642, wTop: 398, wBot: 456, bTop: 412, bH: 26, up: true },
  { x: 670, wTop: 382, wBot: 444, bTop: 396, bH: 28, up: false },
  { x: 698, wTop: 356, wBot: 420, bTop: 370, bH: 32, up: true },
  { x: 726, wTop: 326, wBot: 394, bTop: 340, bH: 34, up: true },
  { x: 754, wTop: 298, wBot: 368, bTop: 312, bH: 32, up: false },
  { x: 782, wTop: 318, wBot: 388, bTop: 332, bH: 30, up: false },
  { x: 810, wTop: 286, wBot: 356, bTop: 302, bH: 34, up: true },
  { x: 838, wTop: 262, wBot: 332, bTop: 278, bH: 34, up: true },
  { x: 1456, wTop: 420, wBot: 486, bTop: 436, bH: 28, up: true },
  { x: 1484, wTop: 396, wBot: 462, bTop: 412, bH: 28, up: false },
  { x: 1512, wTop: 368, wBot: 438, bTop: 382, bH: 34, up: true },
  { x: 1540, wTop: 344, wBot: 412, bTop: 358, bH: 30, up: true },
  { x: 1568, wTop: 358, wBot: 424, bTop: 372, bH: 28, up: false },
];

const DECORATIVE_VOLUME: Array<{ x: number; h: number; bright?: boolean }> = [
  { x: 140, h: 24 },
  { x: 162, h: 36 },
  { x: 184, h: 28 },
  { x: 206, h: 48, bright: true },
  { x: 228, h: 34 },
  { x: 250, h: 56, bright: true },
  { x: 272, h: 44 },
  { x: 294, h: 66, bright: true },
  { x: 316, h: 52 },
  { x: 338, h: 78, bright: true },
  { x: 360, h: 62 },
  { x: 382, h: 88, bright: true },
  { x: 404, h: 70 },
  { x: 426, h: 96, bright: true },
  { x: 448, h: 74 },
  { x: 470, h: 108, bright: true },
  { x: 492, h: 82 },
  { x: 514, h: 68 },
  { x: 536, h: 54 },
  { x: 558, h: 42 },
  { x: 580, h: 34 },
];

const EMBERS: Array<{ left: string; bottom: string; size: number; delay: string }> = [
  { left: "12%", bottom: "26%", size: 3, delay: "0s" },
  { left: "19%", bottom: "18%", size: 2.5, delay: "1.1s" },
  { left: "28%", bottom: "32%", size: 3.5, delay: "2.3s" },
  { left: "36%", bottom: "20%", size: 2, delay: "0.7s" },
  { left: "44%", bottom: "28%", size: 3, delay: "1.8s" },
  { left: "52%", bottom: "16%", size: 2.5, delay: "2.9s" },
  { left: "8%", bottom: "38%", size: 2, delay: "1.5s" },
  { left: "62%", bottom: "14%", size: 2.5, delay: "0.4s" },
  { left: "92%", bottom: "24%", size: 3, delay: "2.1s" },
];

/**
 * Full-viewport black-and-gold electric thunderstorm and stock-market backdrop
 * for the login gate: animated irregular branching lightning bolts, cloud flash
 * illumination, abstract candlestick/volume/chart silhouettes, reflective grid
 * floor, and diagonal golden energy streaks. Zero interactive interference.
 */
export const GaiLoginStormBackdrop = memo(function GaiLoginStormBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#070809] select-none"
    >
      {/* Deep charcoal atmospheric clouds + golden storm horizon glow */}
      <div
        className="absolute inset-0"
        style={{
          background: [
            "radial-gradient(620px 320px at 50% 8%, rgba(255, 196, 0, 0.24), rgba(180, 120, 0, 0.08) 54%, transparent 80%)",
            "radial-gradient(540px 260px at 23% 36%, rgba(255, 180, 0, 0.19), transparent 74%)",
            "radial-gradient(720px 240px at 42% 96%, rgba(255, 196, 0, 0.34), rgba(229, 169, 0, 0.11) 52%, transparent 78%)",
            "radial-gradient(480px 260px at 94% 92%, rgba(255, 196, 0, 0.24), transparent 74%)",
            "linear-gradient(180deg, #070809 0%, #0D0F14 42%, #101216 74%, #070809 100%)",
          ].join(", "),
        }}
      />

      {/* Synchronized golden cloud illumination flash layer */}
      <div
        className="gai-cloud-flash absolute inset-0"
        style={{
          background: [
            "radial-gradient(520px 290px at 50% 6%, rgba(255, 227, 110, 0.42), rgba(255, 196, 0, 0.14) 55%, transparent 80%)",
            "radial-gradient(380px 220px at 26% 12%, rgba(255, 210, 80, 0.24), transparent 72%)",
            "radial-gradient(380px 220px at 78% 10%, rgba(255, 210, 80, 0.22), transparent 72%)",
          ].join(", "),
        }}
      />

      {/* Full-bleed storm, grid floor, decorative charts & animated lightning SVG */}
      <svg
        viewBox="0 0 1600 900"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 w-full h-full"
      >
        <defs>
          <linearGradient id="loginBeamGold" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FFE36E" stopOpacity="0.92" />
            <stop offset="50%" stopColor="#FFC400" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#E5A900" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="loginHorizonGrid" x1="0%" y1="100%" x2="0%" y2="0%">
            <stop offset="0%" stopColor="#FFC400" stopOpacity="0.48" />
            <stop offset="45%" stopColor="#E5A900" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#E5A900" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="loginVolBar" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#FFE36E" stopOpacity="0.58" />
            <stop offset="100%" stopColor="#E5A900" stopOpacity="0.06" />
          </linearGradient>
          <linearGradient id="loginLineGold" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#E5A900" stopOpacity="0.18" />
            <stop offset="55%" stopColor="#FFC400" stopOpacity="0.65" />
            <stop offset="100%" stopColor="#FFE36E" stopOpacity="0.88" />
          </linearGradient>
        </defs>

        {/* Reflective perspective dark-and-gold grid floor */}
        <g opacity="0.72">
          <line x1="0" y1="742" x2="1600" y2="742" stroke="#E5A900" strokeOpacity="0.28" strokeWidth="1" />
          <line x1="0" y1="772" x2="1600" y2="772" stroke="#E5A900" strokeOpacity="0.24" strokeWidth="1" />
          <line x1="0" y1="808" x2="1600" y2="808" stroke="#FFC400" strokeOpacity="0.3" strokeWidth="1" />
          <line x1="0" y1="850" x2="1600" y2="850" stroke="#FFC400" strokeOpacity="0.36" strokeWidth="1.2" />

          {[
            [-320, 420],
            [-120, 460],
            [60, 500],
            [240, 530],
            [420, 560],
            [600, 590],
            [780, 620],
            [960, 650],
            [1140, 680],
            [1320, 710],
            [1520, 740],
            [1760, 780],
            [1960, 820],
          ].map(([botX, topX], idx) => (
            <line
              key={idx}
              x1={topX}
              y1={720}
              x2={botX}
              y2={900}
              stroke="url(#loginHorizonGrid)"
              strokeWidth="1.1"
            />
          ))}
        </g>

        {/* Rising golden volume histogram silhouette along lower horizon */}
        <g opacity="0.65">
          {DECORATIVE_VOLUME.map((bar) => (
            <rect
              key={bar.x}
              x={bar.x}
              y={742 - bar.h}
              width="14"
              height={bar.h}
              rx="1.5"
              fill="url(#loginVolBar)"
              opacity={bar.bright ? 0.62 : 0.34}
            />
          ))}
        </g>

        {/* Abstract decorative green/red candlestick formations */}
        <g className="hidden sm:inline">
          {DECORATIVE_CANDLES.map((c) => {
            const color = c.up ? "#12A88F" : "#DC4C5A";
            return (
              <g key={c.x} opacity="0.46">
                <line x1={c.x + 6} y1={c.wTop} x2={c.x + 6} y2={c.wBot} stroke={color} strokeWidth="2" />
                <rect x={c.x} y={c.bTop} width="12" height={c.bH} rx="1.5" fill={color} />
              </g>
            );
          })}
        </g>

        {/* Rising financial chart silhouette */}
        <g opacity="0.88">
          <path
            d="M 42 668 L 118 650 L 182 674 L 264 624 L 340 638 L 418 594 L 492 612 L 578 548 L 656 566 L 742 496 L 834 522 L 912 456"
            fill="none"
            stroke="#FFC400"
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.14"
          />
          <path
            d="M 42 668 L 118 650 L 182 674 L 264 624 L 340 638 L 418 594 L 492 612 L 578 548 L 656 566 L 742 496 L 834 522 L 912 456"
            fill="none"
            stroke="url(#loginLineGold)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {[
            [118, 650],
            [264, 624],
            [418, 594],
            [578, 548],
            [742, 496],
            [912, 456],
          ].map(([cx, cy], idx) => (
            <circle key={idx} cx={cx} cy={cy} r="3.5" fill="#FFE36E" opacity="0.82" />
          ))}
        </g>

        {/* Top-left & bottom-right diagonal golden energy slashes */}
        <polygon points="0,0 245,0 0,145" fill="url(#loginBeamGold)" opacity="0.45" />
        <polygon points="0,12 185,0 212,0 0,122" fill="url(#loginBeamGold)" opacity="0.72" />
        <line x1="0" y1="108" x2="196" y2="0" stroke="#FFE36E" strokeOpacity="0.65" strokeWidth="1.6" />

        <polygon points="1600,720 1600,900 1320,900" fill="url(#loginBeamGold)" opacity="0.45" />
        <line x1="1335" y1="900" x2="1600" y2="735" stroke="#FFE36E" strokeOpacity="0.78" strokeWidth="2.2" />
        <line x1="1410" y1="900" x2="1600" y2="782" stroke="#FFC400" strokeOpacity="0.58" strokeWidth="1.4" />

        {/* === ANIMATED BRANCHING GOLDEN LIGHTNING STRIKES (layered vector glow, zero SVG blur filter) === */}

        {/* 1. Primary Center-Sky Branching Lightning Strike (7.4s staggered cycle) */}
        <g className="gai-lightning-primary">
          {/* Wide soft outer plasma aura */}
          <path
            d="M 792 0 L 764 76 L 788 86 L 742 178 L 764 190 L 698 292 L 724 304 L 664 410"
            fill="none"
            stroke="#E5A900"
            strokeWidth="14"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.16"
          />
          {/* Inner amber-gold plasma halo */}
          <path
            d="M 792 0 L 764 76 L 788 86 L 742 178 L 764 190 L 698 292 L 724 304 L 664 410"
            fill="none"
            stroke="#FFC400"
            strokeWidth="6.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.46"
          />
          {/* Main bolt bright gold-white core */}
          <path
            d="M 792 0 L 764 76 L 788 86 L 742 178 L 764 190 L 698 292 L 724 304 L 664 410"
            fill="none"
            stroke="#FFF7CC"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Left irregular branches */}
          <path
            d="M 742 178 L 694 218 L 676 212 L 628 264"
            fill="none"
            stroke="#FFE36E"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 694 218 L 682 254 L 662 278"
            fill="none"
            stroke="#FFC400"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          {/* Right secondary branch */}
          <path
            d="M 764 190 L 806 238 L 792 248 L 836 306 L 822 332"
            fill="none"
            stroke="#FFE36E"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 698 292 L 642 338 L 624 366"
            fill="none"
            stroke="#FFC400"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </g>

        {/* 2. Secondary Left-Cloud Staggered Strike (11.2s cycle) */}
        <g className="gai-lightning-left">
          <path
            d="M 386 0 L 368 62 L 388 74 L 344 156 L 362 168 L 318 236"
            fill="none"
            stroke="#E5A900"
            strokeWidth="12"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.14"
          />
          <path
            d="M 386 0 L 368 62 L 388 74 L 344 156 L 362 168 L 318 236"
            fill="none"
            stroke="#FFC400"
            strokeWidth="5.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.42"
          />
          <path
            d="M 386 0 L 368 62 L 388 74 L 344 156 L 362 168 L 318 236"
            fill="none"
            stroke="#FFF4BD"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 368 62 L 326 98 L 310 132"
            fill="none"
            stroke="#FFE36E"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </g>

        {/* 3. Staggered Right-Cloud Fork Strike (13.6s cycle) */}
        <g className="gai-lightning-right">
          <path
            d="M 1228 0 L 1252 58 L 1232 68 L 1268 142 L 1246 154 L 1286 226"
            fill="none"
            stroke="#E5A900"
            strokeWidth="11"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.14"
          />
          <path
            d="M 1228 0 L 1252 58 L 1232 68 L 1268 142 L 1246 154 L 1286 226"
            fill="none"
            stroke="#FFC400"
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.4"
          />
          <path
            d="M 1228 0 L 1252 58 L 1232 68 L 1268 142 L 1246 154 L 1286 226"
            fill="none"
            stroke="#FFF4BD"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 1252 58 L 1296 92 L 1314 126"
            fill="none"
            stroke="#FFE36E"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </g>
      </svg>

      {/* Atmospheric rising gold ember particles */}
      {EMBERS.map((e, idx) => (
        <span
          key={idx}
          style={{
            left: e.left,
            bottom: e.bottom,
            width: `${e.size}px`,
            height: `${e.size}px`,
            animationDelay: e.delay,
          }}
          className="gai-ember-float hidden sm:block absolute rounded-full bg-[#FFE36E] shadow-[0_0_8px_rgba(255,196,0,0.85)]"
        />
      ))}

      {/* Subtle readability scrim on narrow mobile viewports so form stays razor sharp */}
      <div className="lg:hidden absolute inset-0 bg-[#070809]/45" />
    </div>
  );
});
