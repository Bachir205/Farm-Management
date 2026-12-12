const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);

module.exports = withNativeWind(config, {
  input: "./src/global.css",
  // One spacing step is 4 px on the phone, as in the design and on the web
  // (NativeWind's own default would make it 3.5 px).
  inlineRem: 16,
});
