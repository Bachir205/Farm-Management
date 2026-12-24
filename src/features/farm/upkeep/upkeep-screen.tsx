import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, useWindowDimensions, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { NothingYet } from "@/features/farm/nothing-yet";
import { RefusedChanges } from "@/features/farm/refused-changes";
import { SpeciesSwitcher } from "@/features/farm/species-switcher";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { formatNearDay } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { AppText, BackHeader, Badge, Button, Chip, Icon, Row, Screen, Tabs } from "@/lib/ui";

import { RefusedUpkeepCard } from "./refused-upkeep";
import { upkeepIcons, upkeepPaths } from "./upkeep-paths";
import { upkeepFor, type Upkeep, type UpkeepKind } from "./upkeep-records";
import { useRefusedVersions, useUpkeepState } from "./upkeep-words";
import { useUpkeepOverview, useUpkeepWriter } from "./use-upkeep";

// The two sections of the equipment: the tools, and what they run on.
type Section = "equipment" | "supply";

// The equipment of the farm, or its cleaning: each entry with where it stands,
// what asks for someone first. A press opens one with its history; a cleaning
// is done in one press, from here. What the farm no longer uses, or no longer
// cleans, is under the rest, to be found again. The equipment has a second
// section for the fuel, the oil and the other supplies, named in the address
// (`tab=supply`).
export function UpkeepScreen({ place }: { place: "equipment" | "cleaning" }) {
  const { t } = useTranslation("upkeep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm");
  const { farm, species } = useFarm();
  const { tab } = useLocalSearchParams<{ tab?: string | string[] }>();
  const kind: UpkeepKind = place === "equipment" && tab === "supply" ? "supply" : place;
  // What is due is counted on the day the screen is looked at: today, read when it comes into view.
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  const overview = useUpkeepOverview(kind, today);
  const { markDone, giveUpItem } = useUpkeepWriter();
  const { versionsOfItem } = useRefusedVersions();

  const paths = upkeepPaths[kind];
  const inUse = overview ? upkeepFor(overview.inUse, species) : [];
  const stopped = overview ? upkeepFor(overview.stopped, species) : [];
  const open = (itemId: string) => router.push({ pathname: paths.item, params: { id: itemId } });
  const add = () => router.push(paths.form);

  return (
    <Screen>
      <BackHeader title={t(`${place}.title`)} subtitle={farm?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      <ScrollView contentContainerClassName="gap-3 px-5 pb-6 pt-1.5">
        <RefusedChanges inUpkeep={kind} />
        <SpeciesSwitcher includeAll />
        {place === "equipment" ? (
          <Tabs<Section>
            accessibilityLabel={t("tabs.label")}
            value={kind === "supply" ? "supply" : "equipment"}
            onChange={(chosen) => router.setParams({ tab: chosen })}
            tabs={[
              { value: "equipment", label: t("tabs.equipment") },
              { value: "supply", label: t("tabs.supply") },
            ]}
          />
        ) : null}
        {overview == null ? null : (
          <>
            {overview.inUse.length === 0 ? (
              <NothingYet icon={upkeepIcons[kind]} title={t(`${kind}.empty.title`)} text={t(`${kind}.empty.text`)}>
                <Button icon="plus" label={t(`${kind}.empty.button`)} onPress={add} />
              </NothingYet>
            ) : (
              <>
                <View className="flex-row items-center justify-between gap-2">
                  <AppText variant="subtitle" accessibilityRole="header" className="flex-1">
                    {t(`${kind}.inUse`)}
                  </AppText>
                  <View className="-mr-3">
                    <Button variant="ghost" size="small" icon="plus" label={t("add")} onPress={add} />
                  </View>
                </View>
                <View className="gap-2.5">
                  {inUse.map((upkeep) =>
                    upkeep.refused ? (
                      <RefusedUpkeepCard
                        key={upkeep.id}
                        title={upkeep.name}
                        about="item"
                        refused={upkeep.refused}
                        versions={versionsOfItem(upkeep)}
                        onCorrect={() => router.push({ pathname: paths.form, params: { id: upkeep.id } })}
                        onGiveUp={() => void giveUpItem(upkeep.id)}
                      />
                    ) : (
                      <UpkeepRow
                        key={upkeep.id}
                        upkeep={upkeep}
                        today={today}
                        onOpen={() => open(upkeep.id)}
                        onDone={() => void markDone({ itemId: upkeep.id, need: "done" })}
                      />
                    ),
                  )}
                </View>
              </>
            )}
            {stopped.length > 0 ? <Stopped kind={kind} list={stopped} today={today} onOpen={open} /> : null}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

// One entry: where it stands, and how often it is due or what is left of it. A
// cleaning has its Done button, until it was done today; a tool and a supply
// have their state in a chip.
function UpkeepRow({ upkeep, today, onOpen, onDone }: { upkeep: Upkeep; today: string; onOpen: () => void; onDone: () => void }) {
  const { t } = useTranslation("upkeep");
  const { width, fontScale } = useWindowDimensions();
  const stateOf = useUpkeepState();
  const { chip, line } = stateOf(upkeep, today);
  // Something of its history was refused: that comes first, and is settled on its page.
  const toCheck = upkeep.toReview > 0;
  const tone = toCheck ? "danger" : chip.tone === "danger" || chip.tone === "warn" ? chip.tone : "neutral";
  const asksForDone = upkeep.kind === "cleaning" && upkeep.lastDoneOn !== today;
  // On a small phone, or with large letters, the chip would leave the name no
  // room: it is said in words. "Done today" and "Out of stock" are the longest.
  const inWords = !asksForDone && width / fontScale < (upkeep.kind === "equipment" ? 356 : 376);

  return (
    <View testID="upkeep-row">
      <Row
        leading={<Badge tone={tone} icon={toCheck ? "alert" : upkeepIcons[upkeep.kind]} />}
        title={upkeep.name}
        description={toCheck ? t("toCheck", { count: upkeep.toReview }) : inWords ? `${chip.label} · ${line}` : line}
        trailing={
          asksForDone && !toCheck ? (
            <Button variant="soft" size="small" icon="check" label={t("done")} onPress={onDone} />
          ) : (
            <View className="flex-row items-center gap-2">
              {toCheck || inWords ? null : <Chip {...chip} />}
              <Icon name="chevron-right" size={20} color={colors["ink-2"]} />
            </View>
          )
        }
        onPress={onOpen}
      />
    </View>
  );
}

// What the farm stopped using or cleaning, each with its day. A press opens one, to be taken back or looked at.
function Stopped({ kind, list, today, onOpen }: { kind: UpkeepKind; list: Upkeep[]; today: string; onOpen: (itemId: string) => void }) {
  const { t, i18n } = useTranslation("upkeep");

  return (
    <View className="gap-2.5 pt-2" testID="upkeep-stopped">
      <AppText variant="subtitle" accessibilityRole="header">
        {t(`${kind}.stopped`)}
      </AppText>
      {list.map((upkeep) => (
        <Row
          key={upkeep.id}
          leading={<Badge tone="neutral" icon={upkeepIcons[kind]} />}
          title={upkeep.name}
          description={t(`${kind}.stoppedSince`, { date: formatNearDay(upkeep.stoppedOn ?? today, i18n.language, today) })}
          trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
          onPress={() => onOpen(upkeep.id)}
        />
      ))}
    </View>
  );
}
