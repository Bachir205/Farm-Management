import { useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { usePeopleWords } from "@/features/farm/members/use-people";
import { NothingYet } from "@/features/farm/nothing-yet";
import { RefusedChanges } from "@/features/farm/refused-changes";
import { SpeciesSwitcher } from "@/features/farm/species-switcher";
import { SyncBanner } from "@/features/sync/sync-banner";
import { usePullToSync } from "@/features/sync/use-pull-to-sync";
import { isChecklist, standsOn } from "@/features/tasks/task-records";
import { useDoneWords } from "@/features/tasks/task-words";
import { TaskRow } from "@/features/tasks/tasks-screen";
import { useTaskWriter } from "@/features/tasks/use-tasks";
import { dayOf } from "@/lib/calendar-date";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { AppText, BackHeader, Badge, Button, Icon, Row, Screen, SectionTitle } from "@/lib/ui";

import { cleaningFor, type Once, type Regular } from "./cleaning-records";
import { oncePaths, upkeepIcons, upkeepPaths } from "./upkeep-paths";
import { EntryRow, Stopped, useEntryTitle } from "./upkeep-rows";
import { useCleaning } from "./use-washing";

// How many of the things that were done once show before all of them are asked for.
const doneShown = 3;

const keyOf = (one: Once) => (one.source === "task" ? one.task.id : one.washing.id);

// The cleaning of the farm in one place, wherever it was entered, here or among
// the tasks: what is to do once, the places that are cleaned and the sheep that
// are washed regularly, what the farm no longer cleans, and what was done once.
// A place is done in one press, from here; the sheep are ticked on the page of
// their washing.
export function CleaningScreen() {
  const { t } = useTranslation("upkeep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const { refreshControl } = usePullToSync();
  const goBack = useGoBack("/farm");
  const { farm, species } = useFarm();
  // What is due is counted on the day the screen is looked at: today, read when it comes into view.
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  const cleaning = useCleaning(today);
  const { complete } = useTaskWriter();

  const add = () => router.push(upkeepPaths.cleaning.form);
  const openEntry = ({ kind, id }: Regular) => router.push({ pathname: upkeepPaths[kind].item, params: { id } });
  const correctEntry = ({ kind, id }: Regular) => router.push({ pathname: upkeepPaths[kind].form, params: { id } });
  const openOnce = (one: Once) => {
    if (one.source === "washing") {
      openEntry(one.washing);
    } else {
      router.push({ pathname: isChecklist(one.task) ? oncePaths.farm.checklist : oncePaths.farm.form, params: { id: one.task.id } });
    }
  };
  const entryRow = (entry: Regular) => (
    <EntryRow key={entry.id} entry={entry} today={today} onOpen={() => openEntry(entry)} onCorrect={() => correctEntry(entry)} />
  );
  const nothing = cleaning ? cleaning.once.length + cleaning.regular.length === 0 : false;
  const shown = cleaning ? cleaningFor(cleaning, species) : null;

  return (
    <Screen>
      <BackHeader title={t("cleaning.title")} subtitle={farm?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      <ScrollView contentContainerClassName="gap-3 px-5 pb-6 pt-1.5" refreshControl={refreshControl}>
        <RefusedChanges inUpkeep="cleaning" />
        <SpeciesSwitcher includeAll />
        {shown === null ? null : (
          <>
            {nothing ? (
              <NothingYet icon={upkeepIcons.cleaning} title={t("cleaning.empty.title")} text={t("cleaning.empty.text")}>
                <Button icon="plus" label={t("cleaning.empty.button")} onPress={add} />
              </NothingYet>
            ) : (
              <>
                {/* The way to add one is beside the first title. */}
                {shown.once.length > 0 ? (
                  <Part title={t("cleaning.once")} testID="cleaning-once" onAdd={add}>
                    {shown.once.map((one) =>
                      one.source === "washing" ? (
                        entryRow(one.washing)
                      ) : (
                        <TaskRow
                          key={one.task.id}
                          amongItsKind
                          task={one.task}
                          item={standsOn(one.day, today)}
                          today={today}
                          onOpen={() => openOnce(one)}
                          onDone={() => void complete(one.task.id, true)}
                        />
                      ),
                    )}
                  </Part>
                ) : null}
                {shown.regular.length > 0 || shown.once.length === 0 ? (
                  <Part title={t("cleaning.inUse")} testID="cleaning-regular" onAdd={shown.once.length === 0 ? add : undefined}>
                    {shown.regular.map(entryRow)}
                  </Part>
                ) : null}
              </>
            )}
            <Stopped title={t("cleaning.stopped")} list={shown.stopped} today={today} onOpen={openEntry} />
            <DoneOnce done={shown.done} today={today} onOpen={openOnce} />
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

// One part of the page: its title, with the way to add one when it is the first, then its rows.
function Part({ title, testID, onAdd, children }: { title: string; testID: string; onAdd?: () => void; children: ReactNode }) {
  const { t } = useTranslation("upkeep");

  return (
    <View className="gap-2.5" testID={testID}>
      {onAdd ? (
        <SectionTitle title={title}>
          <Button variant="ghost" size="small" icon="plus" label={t("add")} onPress={onAdd} />
        </SectionTitle>
      ) : (
        <AppText variant="subtitle" accessibilityRole="header" className="pt-2">
          {title}
        </AppText>
      )}
      {children}
    </View>
  );
}

// What was to do once and is done, the latest first: a few, then all of them
// when they are asked for. A press opens one, where it can be made regular.
function DoneOnce({ done, today, onOpen }: { done: readonly Once[]; today: string; onOpen: (one: Once) => void }) {
  const { t } = useTranslation("upkeep");
  const { byWords } = usePeopleWords();
  const doneWords = useDoneWords();
  const titleOf = useEntryTitle();
  const [isWhole, setIsWhole] = useState(false);

  if (done.length === 0) {
    return null;
  }
  const isCut = !isWhole && done.length > doneShown;
  return (
    <View className="gap-2.5 pt-2" testID="cleaning-done">
      <AppText variant="subtitle" accessibilityRole="header">
        {t("cleaning.doneOnce")}
      </AppText>
      {(isCut ? done.slice(0, doneShown) : done).map((one) => (
        <Row
          key={keyOf(one)}
          done
          leading={<Badge tone="ok" icon="check" />}
          title={one.source === "task" ? one.task.title : titleOf(one.washing)}
          description={doneWords(one.day, byWords((one.source === "task" ? one.task : one.washing).people), today)}
          trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
          onPress={() => onOpen(one)}
        />
      ))}
      {isCut ? <Button variant="ghost" size="small" label={t("cleaning.seeAll", { count: done.length })} onPress={() => setIsWhole(true)} /> : null}
    </View>
  );
}
