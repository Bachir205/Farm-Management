const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);

// The web build runs the phone's database (SQLite) as a WebAssembly file,
// which has to be packed with the app.
if (!config.resolver.assetExts.includes("wasm")) {
  config.resolver.assetExts.push("wasm");
}

// A browser only gives that database everything it needs to a page served
// with these two headers. This is the development server: the server that
// hosts the web app must send the same two.
const enhanceMiddleware = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, metroServer) => {
  const enhanced = enhanceMiddleware ? enhanceMiddleware(middleware, metroServer) : middleware;
  return (request, response, next) => {
    response.setHeader("Cross-Origin-Embedder-Policy", "credentialless");
    response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    return enhanced(request, response, next);
  };
};

module.exports = withNativeWind(config, {
  input: "./src/global.css",
  // One spacing step is 4 px on the phone, as in the design and on the web
  // (NativeWind's own default would make it 3.5 px).
  inlineRem: 16,
});
