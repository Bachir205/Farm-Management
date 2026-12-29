import { useRouter } from "expo-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, SectionList, View } from "react-native";

import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { NothingYet } from "@/features/farm/nothing-yet";
import { SyncBanner } from "@/features/sync/sync-banner";
import { useSync } from "@/features/sync/sync-context";
import { usePullToSync } from "@/features/sync/use-pull-to-sync";
import { dayOf } from "@/lib/calendar-date";
import { useDatabase } from "@/lib/db/database-context";
import { formatNearDay, formatTime } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import {
  AppText,
  BackHeader,
  Badge,
  Banner,
  Button,
  Chip,
  EmptyState,
  FilterChips,
  IconButton,
  Screen,
  SegmentedControl,
  useNavigationBarInset,
  type IconName,
} from "@/lib/ui";

import { pathOf } from "./notice-paths";
import {
  categories,
  dismiss,
  groupNotices,
  isUnread,
  markAllRead,
  markRead,
  noticesFor,
  type Category,
  type Notice,
  type NoticeFilter,
  type Priority,
} from "./notification-records";
import { noticeWordsIn, type Said } from "./notification-words";
import { useNotices } from "./notices-context";
import { useNotifications } from "./notifications-context";
import { clearShown, isPhone, loadPush } from "./phone-side";
import type { Word } from "./tapped";
import { usePreferences } from "./use-preferences";

const kindIcons: Partial<Record<string, IconName>> = {
  emergency: "alert",
  care: "syringe",
  lambing: "heart",
  feed: "sack",
  supply: "fuel",
  cleaning: "droplet",
  washing: "sheep",
  service: "wrench",
  repair: "wrench",
  payment: "wallet",
  month: "wallet",
};
const tones = { critical: "danger", high: "warn", normal: "neutral" } as const satisfies Record<Priority, string>;
const wordIcons = { looking: "refresh", gone: "info", offline: "cloud-off", leftFarm: "info", otherAccount: "info" } as const satisfies Record<Word, IconName>;

// How long the button of a line does nothing after a press: it reads "read", then "put
// away", and a finger that presses twice must not do both.
const breath = 700;

// What this person was told in the farm that is open, the last first: what is not read yet
// in bold, what is settled in grey. A press opens what it is about. All of it is on the
// phone, with or without a connection, for as long as the person keeps it.
export function NoticesScreen() {
  const { t, i18n } = useTranslation("notifications");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/");
  const database = useDatabase();
  const bottom = useNavigationBarInset();
  const { user } = useAuth();
  const { farm } = useFarm();
  const { syncNow, syncAfterChange } = useSync();
  const { refreshControl } = usePullToSync();
  const { today, notices, unread, word, setWord } = useNotices();
  const { permission, on } = useNotifications();
  const { preferences } = usePreferences();
  const [filter, setFilter] = useState<NoticeFilter>({ about: "all", only: "all" });
  // The lines whose thing turned out to be gone, once someone pressed them.
  const [gone, setGone] = useState<readonly string[]>([]);
  const words = noticeWordsIn(i18n, i18n.language);

  // What was read here goes to the server once, as the person leaves: not at each press.
  const marked = useRef(false);
  const leave = useEffectEvent(() => {
    setWord(null);
    if (marked.current) {
      void syncAfterChange();
    }
  });
  useEffect(() => () => leave(), []);
  useOnScreenFocus(() => {
    void syncNow();
    // They have the list before them: the same lines need not wait on the phone's own.
    if (isPhone && farm) {
      void loadPush()
        .then((push) => clearShown(push, farm.id))
        .catch(() => undefined);
    }
  });

  const say = async (write: (userId: string) => Promise<number>) => {
    if (user) {
      marked.current = (await write(user.id)) > 0 || marked.current;
    }
  };
  const read = (notice: Notice) => say((userId) => markRead(database, userId, notice.id));
  const putAway = (notice: Notice) => say((userId) => dismiss(database, userId, notice.id));
  const open = async (notice: Notice) => {
    if (!farm) {
      return;
    }
    await read(notice);
    const path = await pathOf(database, { farmId: farm.id, isOwner: farm.role === "owner", today }, notice);
    if (path === null) {
      setGone((known) => [...known, notice.id]);
    } else {
      // The list closes, and the page opens in its tab, with the screen of that tab behind it.
      router.dismissTo(path, { withAnchor: true });
    }
  };

  const all = notices ?? [];
  const shown = noticesFor(all, filter);
  const waitsHere = shown.some(isUnread);
  const sections = groupNotices(shown, today).map((group) => ({ ...group, data: group.notices }));
  const present = categories.filter((category) => all.some((notice) => notice.category === category));
  const settings = () => router.push("/notifications/settings");

  return (
    <Screen>
      <BackHeader
        title={t("title")}
        subtitle={farm?.name}
        backLabel={tCommon("back")}
        onBack={goBack}
        trailing={<IconButton icon="settings" accessibilityLabel={t("center.settings")} onPress={settings} />}
      />
      <SyncBanner />
      {notices === undefined ? null : (
        <SectionList
          className="flex-1"
          sections={sections}
          keyExtractor={(notice) => notice.id}
          stickySectionHeadersEnabled={false}
          refreshControl={refreshControl}
          contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 6, paddingBottom: 24 + bottom }}
          ItemSeparatorComponent={BetweenRows}
          ListHeaderComponent={
            <View className="gap-3">
              {word ? <Banner tone={word === "offline" ? "warn" : "neutral"} icon={wordIcons[word]} text={t(`center.words.${word}`)} /> : null}
              {preferences && !preferences.enabled ? (
                <Banner tone="warn" icon="bell" text={t("center.turnedOff")} onPress={settings} />
              ) : permission !== "unsupported" && !on ? (
                <Banner tone="neutral" icon="bell" text={t("center.phoneIsOff")} onPress={settings} />
              ) : null}
              {all.length === 0 ? null : (
                <>
                  <SegmentedControl<NoticeFilter["only"]>
                    accessibilityLabel={t("center.only.label")}
                    value={filter.only}
                    onChange={(only) => setFilter({ ...filter, only })}
                    segments={[
                      { value: "all", label: t("center.only.all") },
                      { value: "unread", label: unread > 0 ? t("center.only.unreadCount", { count: unread }) : t("center.only.unread") },
                      { value: "urgent", label: t("center.only.urgent") },
                    ]}
                  />
                  {present.length > 1 ? (
                    <FilterChips<Category | "all">
                      accessibilityLabel={t("center.about")}
                      value={filter.about}
                      onChange={(about) => setFilter({ ...filter, about })}
                      filters={[
                        { value: "all", label: t("center.everything") },
                        ...present.map((category) => ({ value: category, label: t(`center.categories.${category}`) })),
                      ]}
                    />
                  ) : null}
                </>
              )}
            </View>
          }
          renderSectionHeader={({ section }) => (
            <View className="min-h-11 flex-row items-center justify-between gap-3 pt-1">
              <AppText variant="heading" accessibilityRole="header">
                {t(`center.when.${section.when}`)}
              </AppText>
              {section.when === sections[0]?.when && waitsHere ? (
                <Button
                  variant="ghost"
                  size="small"
                  className="-mr-3"
                  label={t("center.readAll")}
                  onPress={() => void say((userId) => markAllRead(database, userId, shown))}
                />
              ) : null}
            </View>
          )}
          renderItem={({ item: notice, section }) => (
            <NoticeRow
              notice={notice}
              said={words.say(notice, today)}
              time={section.when === "earlier" ? formatNearDay(dayOf(new Date(notice.at)), i18n.language, today) : formatTime(notice.at, i18n.language)}
              isGone={gone.includes(notice.id)}
              onOpen={open}
              onRead={read}
              onPutAway={putAway}
            />
          )}
          ListEmptyComponent={
            all.length === 0 ? (
              <NothingYet icon="bell" title={t("center.empty.title")} text={t("center.empty.text")}>
                <Button variant="soft" label={t("center.settings")} onPress={settings} />
              </NothingYet>
            ) : (
              <EmptyState
                icon={filter.only === "unread" ? "check" : undefined}
                title={t(filter.only === "unread" && filter.about === "all" ? "center.empty.allRead" : "center.empty.none")}>
                <Button variant="soft" label={t("center.empty.showAll")} onPress={() => setFilter({ about: "all", only: "all" })} />
              </EmptyState>
            )
          }
        />
      )}
    </Screen>
  );
}

// The space between two lines of the list.
function BetweenRows() {
  return <View className="h-2" />;
}

type NoticeRowProps = {
  notice: Notice;
  said: Said;
  time: string;
  // It was pressed, and what it is about is no longer in the farm.
  isGone: boolean;
  onOpen: (notice: Notice) => Promise<void>;
  onRead: (notice: Notice) => Promise<void>;
  onPutAway: (notice: Notice) => Promise<void>;
};

// One thing the person was told. How much it matters is an icon in its colour and a word;
// what is not read is in bold with a dot; what is settled is grey, with its own word.
function NoticeRow({ notice, said, time, isGone, onOpen, onRead, onPutAway }: NoticeRowProps) {
  const { t } = useTranslation("notifications");
  const { priority, isOver } = notice;
  const waits = isUnread(notice);
  const pressedAt = useRef(0);

  const readOrPutAway = () => {
    const now = Date.now();
    if (now - pressedAt.current > breath) {
      pressedAt.current = now;
      void (waits ? onRead(notice) : onPutAway(notice));
    }
  };

  return (
    <View className="flex-row items-stretch rounded-2xl border border-line bg-card" testID="notice">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[waits ? t("center.notRead") : null, said.title, said.text, time].filter(Boolean).join(". ")}
        onPress={() => void onOpen(notice)}
        className="flex-1 flex-row gap-3 py-3 pl-3 active:opacity-80">
        <Badge tone={isOver ? "neutral" : tones[priority]} icon={kindIcons[notice.kind] ?? "tasks"} />
        <View className="flex-1 gap-0.5">
          <View className="flex-row items-baseline gap-1.5">
            {waits ? <View className="h-2 w-2 -translate-y-px rounded-full bg-primary" /> : null}
            <AppText variant={waits ? "strong" : "body"} color={isOver ? "muted" : "ink"} className="flex-1">
              {said.title}
            </AppText>
          </View>
          {said.text ? (
            <AppText variant="description" color="muted">
              {said.text}
            </AppText>
          ) : null}
          {isGone ? (
            <AppText variant="description" color="warn">
              {t("center.gone")}
            </AppText>
          ) : null}
          <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1 pt-1">
            {isOver ? (
              <Chip tone="ok" icon="check" label={t("center.settled")} />
            ) : priority === "critical" ? (
              <Chip tone="danger" icon="alert" label={t("center.priorities.critical")} />
            ) : priority === "high" ? (
              <Chip tone="warn" icon="info" label={t("center.priorities.high")} />
            ) : null}
            <AppText variant="caption" color="muted">
              {time}
            </AppText>
          </View>
        </View>
      </Pressable>
      <View className="justify-center">
        <IconButton
          icon={waits ? "check" : "x"}
          accessibilityLabel={t(waits ? "center.read" : "center.putAway", { name: said.title })}
          onPress={readOrPutAway}
        />
      </View>
    </View>
  );
}
