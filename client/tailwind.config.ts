import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        background: "rgb(var(--mp-bg) / <alpha-value>)",
        surface: "rgb(var(--mp-surface) / <alpha-value>)",
        "surface-elevated": "rgb(var(--mp-surface-elevated) / <alpha-value>)",
        foreground: "rgb(var(--mp-fg) / <alpha-value>)",
        muted: "rgb(var(--mp-muted) / <alpha-value>)",
        border: "rgb(var(--mp-border) / <alpha-value>)",
        primary: {
          DEFAULT: "rgb(var(--mp-primary) / <alpha-value>)",
          foreground: "rgb(var(--mp-on-primary) / <alpha-value>)",
        },
        secondary: {
          DEFAULT: "#8B5CF6",
          foreground: "#FFFFFF",
        },
        success: "#10B981",
        warning: "#F59E0B",
        error: "#EF4444",
        navy: "#070B14",
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "-apple-system", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "monospace"],
      },
    },
  },
  plugins: [],
};

export default config;
