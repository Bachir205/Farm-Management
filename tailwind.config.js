const colors = require("./src/lib/theme/colors.json");

/** @type {import('tailwindcss').Config} */
module.exports = {
  // The app has one light theme. "class" keeps the phone's dark mode from
  // switching any style, and it is the mode NativeWind needs on the web.
  darkMode: "class",
  // The icon drawings hold no class names, only words such as "filter" or
  // "grid" that would be mistaken for classes.
  content: ["./src/**/*.{js,jsx,ts,tsx}", "!./src/lib/ui/icon-shapes.ts"],
  presets: [require("nativewind/preset")],
  theme: {
    // In React Native every weight of a font is its own font file. So the usual
    // weight classes are switched off, and font-regular, font-medium,
    // font-semibold and font-bold pick the matching Inter file instead.
    fontWeight: {},
    extend: {
      // Design tokens from docs/design: bg-background, text-ink, bg-primary-soft and so on.
      colors,
      fontFamily: {
        regular: ["Inter_400Regular", "system-ui", "sans-serif"],
        medium: ["Inter_500Medium", "system-ui", "sans-serif"],
        semibold: ["Inter_600SemiBold", "system-ui", "sans-serif"],
        bold: ["Inter_700Bold", "system-ui", "sans-serif"],
      },
      // Text sizes of the design, as [size, line height]: text-title, text-body and so on.
      fontSize: {
        title: ["26px", "34px"],
        subtitle: ["20px", "26px"],
        number: ["22px", "28px"],
        heading: ["17px", "24px"],
        input: ["16px", "22px"],
        body: ["15px", "20px"],
        description: ["14px", "18px"],
        label: ["13px", "17px"],
        tab: ["12px", "14px"],
      },
    },
  },
  plugins: [],
};
