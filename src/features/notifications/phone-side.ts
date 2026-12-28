// What the phone itself does for the notifications: whether it may show them, the ways it can
// ring, and the name by which it is written to. A browser has none of it, and nothing here
// is asked there (see `isPhone`).
import Constants from "expo-constants";
import * as Device from "expo-device";
import { getCalendars } from "expo-localization";
import { Linking, Platform } from "react-native";

import type { Channel, Ring } from "./notification-names";
import { channelOf } from "./notification-names";
import { settledAmong, type Notice, type Standing } from "./notification-records";
import { differences, markOf, type Held, type OwnKind, type Planned } from "./own-notifications";

export type Push = typeof import("expo-notifications");

export const isPhone = Platform.OS === "android" || Platform.OS === "ios";
// A simulator shows what the app itself asks for, and cannot be written to.
export const canBeWrittenTo = isPhone && Device.isDevice;
// Apple has no vibration of its own to choose: it goes with the sound, and with the phone's settings.
export const vibrates = Platform.OS === "android";

const urgentChannel: Channel = "urgent";

// Loaded when it is needed: a browser does without it.
export const loadPush = (): Promise<Push> => import("expo-notifications");

// The name of the clock of this phone ("Africa/Dakar"), if it has one.
export function zoneOfPhone(): string | null {
  const zone = getCalendars()[0]?.timeZone;
  return zone && zone.length <= 64 ? zone : null;
}

// Whether the phone lets the app show anything: "undetermined" as long as it can still be asked.
export type Permission = "undetermined" | "granted" | "denied";
type Answer = Awaited<ReturnType<Push["getPermissionsAsync"]>>;
const toPermission = (push: Push, answer: Answer): Permission =>
  answer.granted || answer.ios?.status === push.IosAuthorizationStatus.PROVISIONAL ? "granted" : answer.canAskAgain ? "undetermined" : "denied";
export const readPermission = async (push: Push) => toPermission(push, await push.getPermissionsAsync());
export const askPermission = async (push: Push) => toPermission(push, await push.requestPermissionsAsync());

// Whether what this phone gives by itself comes on the minute. Since its version 12 Android
// lets a sleeping phone put it off, by up to an hour, when the app may not be exact. It may,
// without anybody being asked (see plugins/missed-reminders); on version 12 the person can
// take that away in the settings of the phone, and give it back there.
export async function readExact(push: Push): Promise<{ isExact: boolean; canAsk: boolean }> {
  if (Platform.OS !== "android") {
    return { isExact: true, canAsk: false };
  }
  const { granted, canAskAgain } = await push.getExactAlarmPermissionsAsync();
  return { isExact: granted, canAsk: canAskAgain };
}
// Opens the page of the phone's settings where it is allowed, and ends when the person is back.
export const askExact = async (push: Push): Promise<boolean> => (await push.requestExactAlarmPermissionsAsync()).granted;

// Whether what is urgent rings while the phone is on Do Not Disturb. Android leaves that to
// the person, for each way to ring: the app can only ask, and lead to where it is said. Null
// where there is no such choice, as on an iPhone, which has one for all that is urgent.
export async function readPassesDnd(push: Push): Promise<boolean | null> {
  return Platform.OS === "android" ? ((await push.getNotificationChannelAsync(urgentChannel))?.bypassDnd ?? null) : null;
}
export async function openUrgentChannel(): Promise<void> {
  try {
    await Linking.sendIntent("android.settings.CHANNEL_NOTIFICATION_SETTINGS", [
      { key: "android.provider.extra.APP_PACKAGE", value: Constants.expoConfig?.android?.package ?? "" },
      { key: "android.provider.extra.CHANNEL_ID", value: urgentChannel },
    ]);
  } catch {
    // A phone without that page: the one of the app leads there.
    await Linking.openSettings();
  }
}

// Gives the phone what it is to show by itself of one kind, and takes back what is no longer
// to come. The phone keeps it when the app is closed, when it is started again and when the
// app is updated. `afresh` gives it everything again, in case something made it forget.
export async function keepOwn(push: Push, kind: OwnKind, wanted: readonly Planned[], ring: Ring, { isExact = true, afresh = false } = {}): Promise<void> {
  const channelId = channelOf(ring, false);
  const how = `${channelId} ${ring.sound} ${isExact}`;
  const held: Held[] = (await push.getAllScheduledNotificationsAsync())
    .filter(({ content }) => content.data?.kind === kind)
    .map(({ identifier, content }) => ({ tag: identifier, mark: typeof content.data?.mark === "string" ? content.data.mark : null }));
  const { away, anew } = differences(held, wanted, how, { afresh });
  for (const tag of away) {
    await push.cancelScheduledNotificationAsync(tag);
  }
  for (const one of anew) {
    // Android alone runs a part of the app when it starts: what that one goes by is on the reminder itself.
    const late = Platform.OS === "android" ? { late: one.late } : {};
    await push.scheduleNotificationAsync({
      identifier: one.tag,
      content: { title: one.title, body: one.body, sound: ring.sound ? "default" : false, data: { ...one.data, ...late, mark: markOf(one, how) } },
      trigger: { type: push.SchedulableTriggerInputTypes.DATE, date: one.at, channelId },
    });
  }
}

const shortBuzz = [0, 250, 150, 250];
const longBuzz = [0, 400, 200, 400, 200, 400];

// Android rings by channels, which it shows by name in its own settings: one for what is
// urgent, and one for the way the person wants the rest. The first one is always there:
// what an older server sends goes through it.
export async function makeChannels(push: Push, ring: Ring, nameOf: (channel: Channel) => string): Promise<void> {
  if (Platform.OS !== "android") {
    return;
  }
  const wanted = new Set<Channel>(["reminders", urgentChannel, channelOf(ring, false)]);
  for (const channel of wanted) {
    const isUrgent = channel === urgentChannel;
    const isLoud = channel !== "reminders-vibration" && channel !== "reminders-silent";
    const buzzes = channel !== "reminders-sound" && channel !== "reminders-silent";
    await push.setNotificationChannelAsync(channel, {
      name: nameOf(channel),
      importance: isUrgent ? push.AndroidImportance.HIGH : push.AndroidImportance.DEFAULT,
      lightColor: "#2F5D3A",
      enableVibrate: buzzes,
      ...(buzzes ? { vibrationPattern: isUrgent ? longBuzz : shortBuzz } : {}),
      // Without a word on it Android takes the usual sound.
      ...(isLoud ? {} : { sound: null }),
    });
  }
}

type KnownToken = { device: string; expo: string; at: number };
const tokenKey = "farm.push.token";
const askedAgainAfter = 24 * 60 * 60 * 1000;

function knownToken(): KnownToken | null {
  try {
    return JSON.parse(localStorage.getItem(tokenKey) ?? "null") as KnownToken | null;
  } catch {
    return null;
  }
}

// The name by which Expo writes to this phone. Expo is asked when Google or Apple have
// given the phone another one, and once a day: otherwise it is the one of the last time.
export async function tokenOfPhone(push: Push): Promise<string> {
  const devicePushToken = await push.getDevicePushTokenAsync();
  const device = String(devicePushToken.data);
  const known = knownToken();
  const age = Date.now() - (known?.at ?? 0);
  if (known?.device === device && age >= 0 && age < askedAgainAfter) {
    return known.expo;
  }
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) {
    throw new Error("Missing project id");
  }
  const { data } = await push.getExpoPushTokenAsync({ projectId, devicePushToken });
  localStorage.setItem(tokenKey, JSON.stringify({ device, expo: data, at: Date.now() } satisfies KnownToken));
  return data;
}

// Google or Apple can give the phone another name while the app is open. An iPhone also
// says the one it has each time it is asked: that is no news.
export const onAnotherToken = (push: Push, listener: () => void) =>
  push.addPushTokenListener(({ data }) => {
    const known = knownToken();
    if (known && known.device !== String(data)) {
      listener();
    }
  });

// Takes what the phone still shows of a farm out of its own list. That of another farm stays.
export async function clearShown(push: Push, farmId: string): Promise<void> {
  for (const { request } of await push.getPresentedNotificationsAsync()) {
    if (request.content.data?.farm === farmId) {
      await push.dismissNotificationAsync(request.identifier);
    }
  }
}

// Takes out of the phone's list what has nothing more to say (see settledAmong).
export async function tidyShown(push: Push, farmId: string, notices: readonly Notice[], standing: Standing): Promise<void> {
  const shown = (await push.getPresentedNotificationsAsync()).map(({ request }) => ({ tag: request.identifier, data: request.content.data }));
  for (const tag of settledAmong(shown, farmId, notices, standing)) {
    await push.dismissNotificationAsync(tag);
  }
}

// The phone stops listening: what is still sent to it finds nobody.
export async function forgetTokenOfPhone(push: Push): Promise<void> {
  await push.unregisterForNotificationsAsync();
  localStorage.removeItem(tokenKey);
}
