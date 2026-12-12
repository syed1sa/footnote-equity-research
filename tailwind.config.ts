import type { Config } from "tailwindcss";

export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      colors: {
        ink: { 950: "#0b0f17", 900: "#111827", 800: "#1f2937", 700: "#374151", 500: "#6b7280", 300: "#d1d5db", 100: "#f3f4f6" },
        accent: { 600: "#2563eb", 500: "#3b82f6", 100: "#dbeafe" },
      },
    },
  },
  plugins: [],
} satisfies Config;
