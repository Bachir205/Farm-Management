// Checks what plugins/missed-reminders gives the Android part of the app: the permissions for
// reminders on their minute, and the receiver that takes the place of the one of expo-notifications.
// That it shows what was missed can only be seen on an Android phone. What it leans on in
// expo-notifications is looked up here, so that another version of it which changes that is noticed.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, test } from "node:test";

const require = createRequire(import.meta.url);
const { XML } = require("expo/config-plugins");
const { actions, forReminders, receiverOfExpo } = require("../../../plugins/missed-reminders");
const expoAndroid = "node_modules/expo-notifications/android/src/main";

const manifestOf = (permissions = "", receivers = "") =>
  XML.parseXMLAsync(`<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-permission android:name="android.permission.INTERNET"/>${permissions}
  <application android:name=".MainApplication">
    <activity android:name=".MainActivity"/>${receivers}
  </application>
</manifest>`);
const permissionsOf = ({ manifest }) => manifest["uses-permission"].map(({ $ }) => [$["android:name"], $["android:maxSdkVersion"] ?? "every version"]);
const receiversOf = ({ manifest }) => manifest.application[0].receiver;
const actionsOf = (receiver) => receiver["intent-filter"].flatMap(({ action }) => action.map(({ $ }) => $["android:name"]));

describe("the Android part of the reminders", () => {
  test("nobody is asked whether they may come on their minute", async () => {
    const expected = [
      ["android.permission.INTERNET", "every version"],
      ["android.permission.USE_EXACT_ALARM", "every version"],
      ["android.permission.SCHEDULE_EXACT_ALARM", "32"],
    ];
    assert.deepEqual(permissionsOf(forReminders(await manifestOf())), expected);
    const asked = '<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM"/>';
    assert.deepEqual(permissionsOf(forReminders(await manifestOf(asked))), expected, "once, whatever was there");
  });

  test("one receiver hears that the phone was started, and it is ours", async () => {
    const other = '<receiver android:name="com.example.Other"/>';
    const once = forReminders(await manifestOf("", other));
    const again = JSON.stringify(once);
    const [kept, removed, own, ...more] = receiversOf(once);
    assert.equal(kept.$["android:name"], "com.example.Other");
    assert.deepEqual(removed, { $: { "android:name": receiverOfExpo, "tools:node": "remove" } });
    assert.equal(once.manifest.$["xmlns:tools"], "http://schemas.android.com/tools");
    assert.deepEqual(own.$, { "android:name": ".ReminderReceiver", "android:enabled": "true", "android:exported": "false" });
    assert.deepEqual(actionsOf(own), actions);
    assert.deepEqual(more, []);
    assert.equal(JSON.stringify(forReminders(once)), again, "a second time changes nothing");
  });

  test("it hears all that the one of expo-notifications does", async () => {
    const expo = await XML.parseXMLAsync(readFileSync(`${expoAndroid}/AndroidManifest.xml`, "utf8"));
    const [theirs, ...more] = receiversOf(expo);
    assert.equal(`expo.modules.notifications${theirs.$["android:name"]}`, receiverOfExpo);
    assert.deepEqual(more, []);
    assert.deepEqual(actionsOf(theirs), actions);
    assert.equal(theirs["intent-filter"][0].$["android:priority"], "-1");
  });

  test("what it takes over is still there, and it reads what the app writes", () => {
    const service = readFileSync(`${expoAndroid}/java/expo/modules/notifications/service/NotificationsService.kt`, "utf8");
    assert.match(service, /open class NotificationsService : BroadcastReceiver\(\)/);
    assert.match(service, /open fun onSetupScheduledNotifications\(context: Context, intent: Intent\)/);
    assert.match(service, /protected open fun getSchedulingDelegate\(context: Context\): SchedulingDelegate/);
    const own = readFileSync("plugins/missed-reminders/ReminderReceiver.kt", "utf8");
    const read = [...own.matchAll(/(?:optJSONArray|getLong|getString)\("(\w+)"\)/g)].map(([, name]) => name);
    assert.deepEqual(read, ["late", "from", "to", "body"], "see Late in own-notifications.ts");
    const { android } = JSON.parse(readFileSync("app.json", "utf8")).expo;
    assert.match(own, new RegExp(`^package ${android.package.replaceAll(".", "\\.")}$`, "m"));
  });

  test("the app is built with it", () => {
    const { plugins, android } = JSON.parse(readFileSync("app.json", "utf8")).expo;
    assert.ok(plugins.includes("./plugins/missed-reminders"));
    assert.equal(android.permissions, undefined, "the permissions are written by it alone");
  });
});
