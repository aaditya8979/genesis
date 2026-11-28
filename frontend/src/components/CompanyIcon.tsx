import { memo, ReactNode } from "react";
import { Building2 } from "lucide-react";

export interface CompanyBrandIdentity {
  /** Primary vibrant foreground stroke/accent color */
  accent: string;
  /** Secondary highlight stroke color */
  secondary: string;
  /** Soft top-left container gradient tint */
  bgFrom: string;
  /** Soft bottom-right container gradient tint */
  bgTo: string;
  /** Subtle container border color */
  border: string;
  /** Renders the unique vector glyph for this company */
  renderGlyph: (svgClass: string, accent: string, secondary: string) => ReactNode;
}

const NEUTRAL_FALLBACK_IDENTITY: CompanyBrandIdentity = {
  accent: "#929DAD",
  secondary: "#E8ECF2",
  bgFrom: "rgba(146, 157, 173, 0.14)",
  bgTo: "rgba(146, 157, 173, 0.04)",
  border: "rgba(146, 157, 173, 0.28)",
  renderGlyph: (svgClass, accent) => (
    <Building2 className={svgClass} style={{ color: accent }} strokeWidth={1.75} aria-hidden="true" />
  ),
};

/**
 * Centralized company identity mapping for all 30 equities in the GENESIS catalog.
 * Ensures every symbol keeps the exact same vector emblem and colour palette across
 * the watchlist, chart header, stock inspector, positions blotter, and portfolio.
 */
export const COMPANY_IDENTITIES: Record<string, CompanyBrandIdentity> = {
  // 1. OMNA — Omnia Cloud Systems (Cloud Infrastructure) — Violet
  OMNA: {
    accent: "#A78BFA",
    secondary: "#E8ECF2",
    bgFrom: "rgba(139, 92, 246, 0.24)",
    bgTo: "rgba(109, 40, 217, 0.08)",
    border: "rgba(167, 139, 250, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M6.5 16h11a3.5 3.5 0 0 0 .4-6.98A5 5 0 0 0 8.2 7.8 3.8 3.8 0 0 0 6.5 16Z" stroke={accent} fill={accent} fillOpacity="0.16" />
        <path d="M9.5 16v2.2M14.5 16v2.2" stroke={secondary} />
        <circle cx="9.5" cy="19.5" r="1.1" stroke={secondary} fill={accent} />
        <circle cx="14.5" cy="19.5" r="1.1" stroke={secondary} fill={accent} />
      </svg>
    ),
  },

  // 2. TMND — TuringMind AI (AI Compute / LLM) — Electric Blue
  TMND: {
    accent: "#60A5FA",
    secondary: "#C4B5FD",
    bgFrom: "rgba(59, 130, 246, 0.24)",
    bgTo: "rgba(37, 99, 235, 0.08)",
    border: "rgba(96, 165, 250, 0.36)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M12 4.2v4.3M12 15.5v4.3M4.2 12h4.3M15.5 12h4.3M7 7l2.7 2.7M14.3 14.3 17 17M17 7l-2.7 2.7M9.7 14.3 7 17" stroke={secondary} />
        <circle cx="12" cy="12" r="3" stroke={accent} fill={accent} fillOpacity="0.22" />
        <circle cx="12" cy="4" r="1.1" fill={accent} />
        <circle cx="12" cy="20" r="1.1" fill={accent} />
        <circle cx="4" cy="12" r="1.1" fill={accent} />
        <circle cx="20" cy="12" r="1.1" fill={accent} />
      </svg>
    ),
  },

  // 3. KVACH — CyberKavach Infosec (Cybersecurity Defense) — Cyan
  KVACH: {
    accent: "#22D3EE",
    secondary: "#E8ECF2",
    bgFrom: "rgba(6, 182, 212, 0.24)",
    bgTo: "rgba(8, 145, 178, 0.08)",
    border: "rgba(34, 211, 238, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M12 3.5 5.5 6.2v5.3c0 4.4 2.8 7.9 6.5 9 3.7-1.1 6.5-4.6 6.5-9V6.2L12 3.5Z" stroke={accent} fill={accent} fillOpacity="0.16" />
        <circle cx="12" cy="10.5" r="1.6" stroke={secondary} />
        <path d="M12 12.1v3.3" stroke={secondary} />
      </svg>
    ),
  },

  // 4. VIST — Vistara Tech Solutions (IT Services & BPO) — Sky Blue
  VIST: {
    accent: "#38BDF8",
    secondary: "#E8ECF2",
    bgFrom: "rgba(14, 165, 233, 0.22)",
    bgTo: "rgba(2, 132, 199, 0.07)",
    border: "rgba(56, 189, 248, 0.32)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <rect x="3.5" y="5" width="17" height="14" rx="2.5" stroke={secondary} fill={accent} fillOpacity="0.12" />
        <path d="M8.5 9.5 6.4 12l2.1 2.5M15.5 9.5l2.1 2.5-2.1 2.5M13 8.8 11 15.2" stroke={accent} />
      </svg>
    ),
  },

  // 5. BCHIP — Bharat Chip Foundry (Semiconductor Fab) — Indigo
  BCHIP: {
    accent: "#818CF8",
    secondary: "#60A5FA",
    bgFrom: "rgba(99, 102, 241, 0.24)",
    bgTo: "rgba(67, 56, 202, 0.08)",
    border: "rgba(129, 140, 248, 0.35)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M9.5 3.5V7M14.5 3.5V7M9.5 17v3.5M14.5 17v3.5M3.5 9.5H7M3.5 14.5H7M17 9.5h3.5M17 14.5h3.5" stroke={secondary} />
        <rect x="7" y="7" width="10" height="10" rx="1.6" stroke={accent} fill={accent} fillOpacity="0.16" />
        <rect x="10" y="10" width="4" height="4" rx="0.6" fill={accent} />
      </svg>
    ),
  },

  // 6. APEX — Apex Capital & Trust (Investment Banking) — Warm Gold
  APEX: {
    accent: "#FBBF24",
    secondary: "#FDE68A",
    bgFrom: "rgba(245, 158, 11, 0.24)",
    bgTo: "rgba(180, 83, 9, 0.08)",
    border: "rgba(251, 191, 36, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M12 4 4.5 19h15L12 4Z" stroke={accent} fill={accent} fillOpacity="0.16" />
        <path d="M12 10.5 8.8 19M12 10.5l3.2 8.5" stroke={secondary} />
      </svg>
    ),
  },

  // 7. RVB — Rashtriya Vikas Bank (Public Sector Bank) — Emerald
  RVB: {
    accent: "#34D399",
    secondary: "#E8ECF2",
    bgFrom: "rgba(16, 185, 129, 0.24)",
    bgTo: "rgba(4, 120, 87, 0.08)",
    border: "rgba(52, 211, 153, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M4 9.5 12 4.5l8 5H4Z" stroke={accent} fill={accent} fillOpacity="0.18" />
        <path d="M7 9.5v7.5M12 9.5v7.5M17 9.5v7.5" stroke={secondary} />
        <path d="M4 19h16" stroke={accent} />
      </svg>
    ),
  },

  // 8. CPBK — Credence Private Bank (Commercial Private Bank) — Teal
  CPBK: {
    accent: "#2DD4BF",
    secondary: "#A7F3D0",
    bgFrom: "rgba(20, 184, 166, 0.24)",
    bgTo: "rgba(15, 118, 110, 0.08)",
    border: "rgba(45, 212, 191, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <circle cx="12" cy="12" r="7.5" stroke={accent} fill={accent} fillOpacity="0.14" />
        <circle cx="12" cy="12" r="2.6" stroke={secondary} fill={secondary} fillOpacity="0.2" />
        <path d="M12 4.5v2.3M12 17.2v2.3M4.5 12h2.3M17.2 12h2.3" stroke={accent} />
      </svg>
    ),
  },

  // 9. VNTR — VentureLeap Finance (Startup & Venture Debt) — Bright Green
  VNTR: {
    accent: "#4ADE80",
    secondary: "#A7F3D0",
    bgFrom: "rgba(34, 197, 94, 0.22)",
    bgTo: "rgba(21, 128, 61, 0.08)",
    border: "rgba(74, 222, 128, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M5.5 19v-3.5M10.5 19v-6.5M15.5 19v-5" stroke={secondary} />
        <path d="M5 11.5c4-4.5 9-6 14-6.5M16 4l3 1-1 3" stroke={accent} />
      </svg>
    ),
  },

  // 10. PAYB — PayBharat Digital (Payments & FinTech) — Sapphire Blue
  PAYB: {
    accent: "#3B82F6",
    secondary: "#38BDF8",
    bgFrom: "rgba(37, 99, 235, 0.26)",
    bgTo: "rgba(29, 78, 216, 0.08)",
    border: "rgba(59, 130, 246, 0.36)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M5.5 6.5h6M5.5 10h6M9 6.5a3.1 3.1 0 0 1 0 6.2H5.5L10.3 18" stroke="#E8ECF2" />
        <path d="M15.8 8.5a4.5 4.5 0 0 1 0 7" stroke={accent} />
        <path d="M18.5 6.2a7.8 7.8 0 0 1 0 11.6" stroke={secondary} />
      </svg>
    ),
  },

  // 11. PLFE — PureLife Consumer (FMCG Personal Care) — Mint
  PLFE: {
    accent: "#6EE7B7",
    secondary: "#34D399",
    bgFrom: "rgba(16, 185, 129, 0.22)",
    bgTo: "rgba(5, 150, 105, 0.07)",
    border: "rgba(110, 231, 183, 0.32)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M12 4s-5.5 6-5.5 10a5.5 5.5 0 0 0 11 0C17.5 10 12 4 12 4Z" stroke={secondary} fill={accent} fillOpacity="0.18" />
        <path d="M12 10.5v6.5M12 14l2.2-1.8" stroke="#E8ECF2" />
      </svg>
    ),
  },

  // 12. DAIRY — DailyDairy Agro (FMCG Dairy & Food) — Warm Amber Yellow
  DAIRY: {
    accent: "#FACC15",
    secondary: "#FEF08A",
    bgFrom: "rgba(234, 179, 8, 0.22)",
    bgTo: "rgba(161, 98, 7, 0.08)",
    border: "rgba(250, 204, 21, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M9 4.5h6l.8 3.2L17 10v8a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 7 18v-8l1.2-2.3L9 4.5Z" stroke={secondary} fill={accent} fillOpacity="0.16" />
        <path d="M7.2 13h9.6" stroke={accent} />
      </svg>
    ),
  },

  // 13. RBEV — Royal Beverages Co. (Discretionary Liquor) — Orchid Plum
  RBEV: {
    accent: "#E879F9",
    secondary: "#FBBF24",
    bgFrom: "rgba(192, 38, 211, 0.22)",
    bgTo: "rgba(134, 25, 143, 0.08)",
    border: "rgba(232, 121, 249, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M9.8 3.8 12 2.7l2.2 1.1" stroke={secondary} />
        <path d="M7.5 6h9l-1 5.2a3.5 3.5 0 0 1-7 0L7.5 6Z" stroke={accent} fill={accent} fillOpacity="0.18" />
        <path d="M12 14.7V19M8.5 19h7" stroke="#E8ECF2" />
      </svg>
    ),
  },

  // 14. SANJ — Sanjeevani Life Sciences (Pharma Generics) — Rose
  SANJ: {
    accent: "#FB7185",
    secondary: "#FECDD3",
    bgFrom: "rgba(244, 63, 94, 0.24)",
    bgTo: "rgba(190, 18, 60, 0.08)",
    border: "rgba(251, 113, 133, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <rect x="6" y="8" width="12" height="8" rx="4" transform="rotate(-35 12 12)" stroke={accent} fill={accent} fillOpacity="0.18" />
        <path d="M9.7 9.7l4.6 4.6" stroke={secondary} />
      </svg>
    ),
  },

  // 15. GVAX — GeneVax Therapeutics (Biotech & Vaccines) — Pink
  GVAX: {
    accent: "#F472B6",
    secondary: "#38BDF8",
    bgFrom: "rgba(236, 72, 153, 0.24)",
    bgTo: "rgba(190, 24, 93, 0.08)",
    border: "rgba(244, 114, 182, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M7.5 4.5c0 4 9 4 9 7.5s-9 3.5-9 7.5" stroke={accent} />
        <path d="M16.5 4.5c0 4-9 4-9 7.5s9 3.5 9 7.5" stroke={secondary} />
        <path d="M9 7h6M9 17h6" stroke="#E8ECF2" />
      </svg>
    ),
  },

  // 16. MCRH — MediCare Hospitals (Hospital Chains) — Crimson Rose
  MCRH: {
    accent: "#F87171",
    secondary: "#E8ECF2",
    bgFrom: "rgba(239, 68, 68, 0.24)",
    bgTo: "rgba(185, 28, 28, 0.08)",
    border: "rgba(248, 113, 113, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M9.5 4.5h5v5h5v5h-5v5h-5v-5h-5v-5h5v-5Z" stroke={accent} fill={accent} fillOpacity="0.16" />
        <path d="M7.5 12h2l1.2-2.2 2.1 4.4 1.2-2.2h2.5" stroke={secondary} />
      </svg>
    ),
  },

  // 17. URJA — Global Urja Power (Thermal & Grid Utility) — Amber
  URJA: {
    accent: "#F59E0B",
    secondary: "#FDE047",
    bgFrom: "rgba(245, 158, 11, 0.24)",
    bgTo: "rgba(217, 119, 6, 0.08)",
    border: "rgba(245, 158, 11, 0.36)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <circle cx="12" cy="12" r="8" stroke={accent} fill={accent} fillOpacity="0.12" />
        <path d="M13 6.5 8.5 12.5h3.5L11 17.5l4.5-6h-3.5l1-5Z" stroke={secondary} fill={secondary} fillOpacity="0.22" />
      </svg>
    ),
  },

  // 18. PIHC — PetroInd Hydrocarbons (Oil Refining & Petrochem) — Flame Copper
  PIHC: {
    accent: "#FB923C",
    secondary: "#FBBF24",
    bgFrom: "rgba(234, 88, 12, 0.24)",
    bgTo: "rgba(154, 52, 18, 0.08)",
    border: "rgba(251, 146, 60, 0.35)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M12 3.5 19 7.5v9l-7 4-7-4v-9l7-4Z" stroke={accent} fill={accent} fillOpacity="0.12" />
        <path d="M12 8s-3 3-3 5.2a3 3 0 0 0 6 0C15 11 12 8 12 8Z" stroke={secondary} fill={secondary} fillOpacity="0.25" />
      </svg>
    ),
  },

  // 19. HSUN — HelioSun Green Energy (Solar & Wind Utility) — Sun Gold & Teal
  HSUN: {
    accent: "#FDE047",
    secondary: "#34D399",
    bgFrom: "rgba(250, 204, 21, 0.22)",
    bgTo: "rgba(16, 185, 129, 0.1)",
    border: "rgba(253, 224, 71, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M4.5 16.5h15" stroke={secondary} />
        <path d="M7.5 16.5a4.5 4.5 0 0 1 9 0" stroke={accent} fill={accent} fillOpacity="0.22" />
        <path d="M12 5v2.5M6.3 7.5l1.8 1.8M17.7 7.5l-1.8 1.8M4 12.5h2M18 12.5h2" stroke={accent} />
      </svg>
    ),
  },

  // 20. VRID — VoltRide Mobility (EV 2W/4W Mobility) — Electric Teal-Lime
  VRID: {
    accent: "#2DD4BF",
    secondary: "#A3E635",
    bgFrom: "rgba(16, 185, 129, 0.24)",
    bgTo: "rgba(6, 182, 212, 0.08)",
    border: "rgba(45, 212, 191, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <circle cx="12" cy="12" r="7.5" stroke={accent} fill={accent} fillOpacity="0.14" />
        <path d="M12.5 8 9.8 12h3.4l-1.7 4" stroke={secondary} />
      </svg>
    ),
  },

  // 21. GATI — Gati Motors Ltd. (Commercial & Passenger) — Cobalt Azure
  GATI: {
    accent: "#38BDF8",
    secondary: "#818CF8",
    bgFrom: "rgba(56, 189, 248, 0.22)",
    bgTo: "rgba(59, 130, 246, 0.08)",
    border: "rgba(56, 189, 248, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M5 15.5 9.5 8.5h4L9 15.5H5Z" stroke={accent} fill={accent} fillOpacity="0.2" />
        <path d="M12 15.5l4.5-7h3L15 15.5h-3Z" stroke={secondary} fill={secondary} fillOpacity="0.18" />
        <path d="M4.5 18.5h15" stroke="#E8ECF2" />
      </svg>
    ),
  },

  // 22. GARU — Garuda Airlines (Domestic Aviation) — Cerulean Sky
  GARU: {
    accent: "#7DD3FC",
    secondary: "#38BDF8",
    bgFrom: "rgba(2, 132, 199, 0.26)",
    bgTo: "rgba(3, 105, 161, 0.08)",
    border: "rgba(125, 211, 252, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M4.5 14.5 19.5 6.5l-4.5 12-3.5-3.5-7-.5Z" stroke={accent} fill={secondary} fillOpacity="0.2" />
        <path d="M11.5 15 19.5 6.5" stroke="#E8ECF2" />
      </svg>
    ),
  },

  // 23. SETU — Setu Infrastructure (Roads & Civil EPC) — Golden Ochre
  SETU: {
    accent: "#FBBF24",
    secondary: "#FB923C",
    bgFrom: "rgba(217, 119, 6, 0.24)",
    bgTo: "rgba(180, 83, 9, 0.08)",
    border: "rgba(251, 191, 36, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M4 16.5h16M7.5 6.5v12M16.5 6.5v12" stroke="#E8ECF2" />
        <path d="M4 13c2-2 3.5-6.5 3.5-6.5s1.8 5 4.5 5 4.5-5 4.5-5 1.5 4.5 3.5 6.5" stroke={accent} fill={secondary} fillOpacity="0.12" />
      </svg>
    ),
  },

  // 24. SKYL — Skylark Urban Realty (Real Estate Development) — Periwinkle
  SKYL: {
    accent: "#A5B4FC",
    secondary: "#60A5FA",
    bgFrom: "rgba(99, 102, 241, 0.22)",
    bgTo: "rgba(79, 70, 229, 0.08)",
    border: "rgba(165, 180, 252, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M4.5 19.5V10l4.5-2.5v12M15 19.5V11l4.5 1.5v7" stroke={secondary} />
        <path d="M9 19.5V5.5l6-1.5v15.5" stroke={accent} fill={accent} fillOpacity="0.18" />
        <path d="M3.5 19.5h17" stroke="#E8ECF2" />
      </svg>
    ),
  },

  // 25. KSTL — Kalinga Steel & Iron (Primary Steel Mills) — Metallic Silver-Blue
  KSTL: {
    accent: "#CBD5E1",
    secondary: "#64748B",
    bgFrom: "rgba(148, 163, 184, 0.22)",
    bgTo: "rgba(71, 85, 105, 0.1)",
    border: "rgba(203, 213, 225, 0.32)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M6 5.5h12M6 18.5h12" stroke={accent} />
        <path d="M9.5 5.5v13M14.5 5.5v13" stroke={secondary} />
        <path d="M9.5 12h5" stroke="#60A5FA" />
      </svg>
    ),
  },

  // 26. BCTC — Bharat Connect Telecom (5G Network Carrier) — Electric Purple
  BCTC: {
    accent: "#C084FC",
    secondary: "#60A5FA",
    bgFrom: "rgba(147, 51, 234, 0.24)",
    bgTo: "rgba(107, 33, 168, 0.08)",
    border: "rgba(192, 132, 252, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <circle cx="12" cy="10.5" r="1.4" fill={accent} stroke="#E8ECF2" />
        <path d="M9.5 19.5 12 12l2.5 7.5M10.3 17h3.4" stroke="#E8ECF2" />
        <path d="M8 8a5.5 5.5 0 0 1 8 0" stroke={accent} />
        <path d="M5.5 5.8a9 9 0 0 1 13 0" stroke={secondary} />
      </svg>
    ),
  },

  // 27. STMW — StreamWave Entertainment (OTT Streaming & Gaming) — Fuchsia-Teal
  STMW: {
    accent: "#D8B4FE",
    secondary: "#F472B6",
    bgFrom: "rgba(168, 85, 247, 0.24)",
    bgTo: "rgba(236, 72, 153, 0.08)",
    border: "rgba(216, 180, 254, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M5.5 6.5 14.5 12l-9 5.5V6.5Z" stroke={accent} fill={accent} fillOpacity="0.2" />
        <path d="M17.2 9v6M19.8 7.5v9" stroke={secondary} />
      </svg>
    ),
  },

  // 28. QDRP — QuickDrop Logistics (E-Commerce Express Cargo) — Vibrant Orange
  QDRP: {
    accent: "#FB923C",
    secondary: "#FDBA74",
    bgFrom: "rgba(249, 115, 22, 0.26)",
    bgTo: "rgba(194, 65, 12, 0.08)",
    border: "rgba(251, 146, 60, 0.36)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M13 4.5 19.5 8v8L13 19.5 6.5 16V8L13 4.5Z" stroke={accent} fill={accent} fillOpacity="0.18" />
        <path d="M6.5 8 13 11.5 19.5 8M13 11.5v8" stroke={secondary} />
        <path d="M3.5 10h2M3 13.5h2.5" stroke="#E8ECF2" />
      </svg>
    ),
  },

  // 29. BZAR — BazaarDirect Retail (Hypermarket Chains) — Jade Green
  BZAR: {
    accent: "#34D399",
    secondary: "#FBBF24",
    bgFrom: "rgba(5, 150, 105, 0.24)",
    bgTo: "rgba(4, 120, 87, 0.08)",
    border: "rgba(52, 211, 153, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <path d="M6 9.5h12l-1 9.5H7L6 9.5Z" stroke={accent} fill={accent} fillOpacity="0.18" />
        <path d="M9 9.5V7.5a3 3 0 0 1 6 0v2" stroke={secondary} />
        <path d="M9.5 13.5h5" stroke="#E8ECF2" />
      </svg>
    ),
  },

  // 30. TRSH — Trishul Defense Systems (Defense Electronics) — Tactical Cyan-Blue
  TRSH: {
    accent: "#22D3EE",
    secondary: "#3B82F6",
    bgFrom: "rgba(14, 165, 233, 0.24)",
    bgTo: "rgba(30, 58, 138, 0.12)",
    border: "rgba(34, 211, 238, 0.34)",
    renderGlyph: (svgClass, accent, secondary) => (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={svgClass} aria-hidden="true">
        <circle cx="12" cy="12" r="7.5" stroke={secondary} fill={secondary} fillOpacity="0.12" />
        <path d="M12 5.5v13M8 8.5v2.5a4 4 0 0 0 8 0V8.5" stroke={accent} />
      </svg>
    ),
  },
};

export function getCompanyIdentity(symbol: string): CompanyBrandIdentity {
  return COMPANY_IDENTITIES[symbol.toUpperCase()] ?? NEUTRAL_FALLBACK_IDENTITY;
}

interface CompanyIconProps {
  symbol: string;
  companyName?: string;
  sector?: string;
  size?: "sm" | "md" | "lg";
}

const SIZE_CLASSES: Record<NonNullable<CompanyIconProps["size"]>, { box: string; svg: string }> = {
  sm: { box: "w-6 h-6 rounded-md", svg: "w-3.5 h-3.5" },
  md: { box: "w-7 h-7 rounded-lg", svg: "w-4 h-4" },
  lg: { box: "w-9 h-9 rounded-lg", svg: "w-5 h-5" },
};

export const CompanyIcon = memo(function CompanyIcon({
  symbol,
  companyName,
  sector,
  size = "md",
}: CompanyIconProps) {
  const { box, svg } = SIZE_CLASSES[size];
  const hasMetadata = Boolean(companyName || sector);
  const identity = hasMetadata ? getCompanyIdentity(symbol) : NEUTRAL_FALLBACK_IDENTITY;
  const label = companyName ? `${companyName}${sector ? ` (${sector})` : ""}` : symbol;

  return (
    <span
      title={label}
      style={{
        background: `linear-gradient(135deg, ${identity.bgFrom}, ${identity.bgTo})`,
        borderColor: identity.border,
      }}
      className={`${box} inline-flex items-center justify-center shrink-0 border select-none`}
    >
      {identity.renderGlyph(svg, identity.accent, identity.secondary)}
    </span>
  );
});
