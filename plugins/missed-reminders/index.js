// What the Android part of the app needs for its reminders, beyond what expo-notifications brings:
//
// - They come on their minute, and nobody is asked for it. Android 13 and later give that with
//   the installation to an app with USE_EXACT_ALARM; Android 12 knows SCHEDULE_EXACT_ALARM alone,
//   and gives it too. Google Play takes the first of them only from alarm clocks and calendars:
//   an app that is to be published there asks each person instead, with SCHEDULE_EXACT_ALARM on
//   every version (the settings of the app have the button for that).
// - Those that were missed while the phone was off are shown when it is on again: see
//   ReminderReceiver.kt, which takes the place of the receiver of expo-notifications.
const fs = require("fs");
const path = require("path");

const { AndroidConfig, withAndroidManifest, withDangerousMod } = require("expo/config-plugins");

const receiverOfExpo = "expo.modules.notifications.service.NotificationsService";
const ownReceiver = "ReminderReceiver";
// What the receiver of expo-notifications listens to, in its own AndroidManifest.xml.
const actions = [
  "expo.modules.notifications.NOTIFICATION_EVENT",
  "android.intent.action.BOOT_COMPLETED",
  "android.intent.action.REBOOT",
  "android.intent.action.QUICKBOOT_POWERON",
  "com.htc.intent.action.QUICKBOOT_POWERON",
  "android.intent.action.MY_PACKAGE_REPLACED",
];

const named = (name, attributes = {}) => ({ $: { "android:name": name, ...attributes } });

// Changes the manifest of the app, as read from its XML.
function forReminders({ manifest }) {
  const permissions = [named("android.permission.USE_EXACT_ALARM"), named("android.permission.SCHEDULE_EXACT_ALARM", { "android:maxSdkVersion": "32" })];
  const isOther = (permission) => !permissions.some((one) => one.$["android:name"] === permission.$["android:name"]);
  manifest["uses-permission"] = [...(manifest["uses-permission"] ?? []).filter(isOther), ...permissions];

  manifest.$["xmlns:tools"] = "http://schemas.android.com/tools";
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow({ manifest });
  const receivers = [
    named(receiverOfExpo, { "tools:node": "remove" }),
    {
      ...named(`.${ownReceiver}`, { "android:enabled": "true", "android:exported": "false" }),
      "intent-filter": [{ $: { "android:priority": "-1" }, action: actions.map((action) => named(action)) }],
    },
  ];
  const isOtherReceiver = (receiver) => !receivers.some((one) => one.$["android:name"] === receiver.$["android:name"]);
  application.receiver = [...(application.receiver ?? []).filter(isOtherReceiver), ...receivers];
  return { manifest };
}

function withMissedReminders(config) {
  const withManifest = withAndroidManifest(config, (modified) => {
    modified.modResults = forReminders(modified.modResults);
    return modified;
  });
  return withDangerousMod(withManifest, [
    "android",
    (modified) => {
      const name = AndroidConfig.Package.getPackage(modified);
      const source = fs.readFileSync(require.resolve(`./${ownReceiver}.kt`), "utf8").replace(/^package .+$/m, `package ${name}`);
      const folder = path.join(modified.modRequest.platformProjectRoot, "app", "src", "main", "java", ...name.split("."));
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, `${ownReceiver}.kt`), source);
      return modified;
    },
  ]);
}

module.exports = withMissedReminders;
module.exports.forReminders = forReminders;
module.exports.actions = actions;
module.exports.receiverOfExpo = receiverOfExpo;
