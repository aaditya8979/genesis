/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans Variable"', "-apple-system", "BlinkMacSystemFont", "sans-serif"],
        mono: ['"JetBrains Mono Variable"', "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      colors: {
        canvas: "#000000",
        surface: "#000000",
        elevated: "#0E0E0E",
        borderSubtle: "#262626",
        upstoxGreen: "#12A88F",
        upstoxRed: "#DC4C5A",
        accentGold: "#D99A38",
        textPrimary: "#F4F4F5",
        textMuted: "#9CA3AF",
      },
    },
  },
  plugins: [],
};
