const colors = require("./src/lib/theme/colors.json");

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{js,jsx,ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      // Design tokens from docs/design: bg-background, text-ink, bg-primary-soft and so on.
      colors,
    },
  },
  plugins: [],
};
