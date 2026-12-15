const fs = require("fs");
const path = require("path");

// Extends app.json so EAS cloud builds inject google-services.json from an EAS
// file environment variable (GOOGLE_SERVICES_JSON) without committing the file
// to Git, while local builds use ./google-services.json when present.
const localGoogleServices = path.join(__dirname, "google-services.json");

module.exports = ({ config }) => {
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON ?? (fs.existsSync(localGoogleServices) ? "./google-services.json" : undefined);

  return {
    ...config,
    android: {
      ...config.android,
      ...(googleServicesFile ? { googleServicesFile } : {}),
    },
  };
};
