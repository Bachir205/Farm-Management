import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { useAuth } from "@/features/auth/auth-context";
import { usePeopleWords } from "@/features/farm/members/use-people";
import { NothingYet } from "@/features/farm/nothing-yet";
import type { DoneEntry, UpkeepDone } from "@/features/farm/upkeep/upkeep-records";
import { useUpkeepWriter } from "@/features/farm/upkeep/use-upkeep";
import type { WashingDone } from "@/features/farm/upkeep/washing-records";
import { useWashingWords } from "@/features/farm/upkeep/washing-words";
import { dayOf } from "@/lib/calendar-date";
import { formatNearDay, formatTime } from "@/lib/i18n/format";
import colors from "@/lib/theme/colors.json";
import { AppText, Badge, Banner, Button, CheckRow, Icon, Row, Sheet, useToast } from "@/lib/ui";

import { doneOf, isChecklist, type Board, type DoneItem, type Task } from "./task-records";
import { upkeepTitle, useDoneWords, useNoteWords } from "./task-words";
import { useTaskWriter } from "./use-tasks";

type DoneListProps = {
  board: Board;
  today: string;
  onOpenTask: (task: Task) => void;
  onOpenUpkeep: (done: UpkeepDone) => void;
  onOpenWashing: (done: WashingDone) => void;
};

const keyOf = (done: Pick<UpkeepDone, "act" | "itemId" | "day">) => `${done.act} ${done.itemId} ${done.day}`;

// The last list: what was done, the latest first, each with its day and whoever did it.
//
// Three things can be done about it, and they are not the same. A task is opened again: it is to
// do once more, and was not done. Work that comes back is planned for another day, and what was
// noted of it stays. And what was noted by mistake is taken back, entry by entry.
export function DoneList({ board, today, onOpenTask, onOpenUpkeep, onOpenWashing }: DoneListProps) {
  const { t } = useTranslation("tasks");
  const router = useRouter();
  const { byWords, nameOf } = usePeopleWords();
  const doneWords = useDoneWords();
  const { user } = useAuth();
  const { reopen } = useTaskWriter();
  const say = useToast();
  const [reopening, setReopening] = useState<Task | null>(null);
  const [undoing, setUndoing] = useState<string | null>(null);
  const done = doneOf(board);

  const openAgain = async (task: Task) => {
    setReopening(null);
    const result = await reopen(task.id);
    const failed = !result.ok && result.error === "planned" ? "reopen.planned" : "reopen.failed";
    say(result.ok ? { text: t("reopen.said", { title: task.title }) } : { text: t(failed), tone: "problem" });
  };
  // Of what others did, or what has made the next task already, a person is asked first.
  const askToReopen = (task: Task) => {
    const isMine = task.people.every((person) => person === user?.id);
    if (isMine && task.repeatDays === null) {
      void openAgain(task);
    } else {
      setReopening(task);
    }
  };

  if (done.length === 0) {
    return <NothingYet icon="check" title={t("empty.done.title")} text={t("empty.done.text")} />;
  }
  const saysOf = (item: DoneItem) => doneWords(item.day, byWords(item.source === "task" ? item.task.people : item.people), today);
  const undone = board.upkeepDone.find((one) => keyOf(one) === undoing) ?? null;
  return (
    <View className="gap-2" testID="tasks-done">
      {done.map((item) =>
        item.source === "task" ? (
          <DoneRow key={item.task.id} task={item.task} says={saysOf(item)} onOpen={() => onOpenTask(item.task)} onReopen={() => askToReopen(item.task)} />
        ) : item.source === "upkeep" ? (
          <UpkeepDoneRow
            key={keyOf(item)}
            done={item}
            says={saysOf(item)}
            onOpen={() => onOpenUpkeep(item)}
            onAgain={() => router.push({ pathname: "/tasks/again", params: { item: item.itemId, day: item.day } })}
            onUndo={() => setUndoing(keyOf(item))}
          />
        ) : (
          <WashingDoneRow key={`washing ${item.itemId} ${item.day}`} done={item} says={saysOf(item)} onOpen={() => onOpenWashing(item)} />
        ),
      )}
      <ReopenSheet
        task={reopening}
        says={reopening ? doneWords(dayOf(new Date(reopening.completedAt ?? "")), byWords(reopening.people), today) : ""}
        onClose={() => setReopening(null)}
        onConfirm={(task) => void openAgain(task)}
      />
      {/* The sheet follows the list: what somebody else notes or takes back meanwhile shows there. */}
      <UndoEntriesSheet key={undoing ?? "none"} done={undone} today={today} nameOf={nameOf} onClose={() => setUndoing(null)} />
    </View>
  );
}

// A cleaning, a service or a repair that was done: when and by whom. As long as nothing was done
// since, it can be planned again, which leaves what was noted, or what was noted can be taken back.
function UpkeepDoneRow({
  done,
  says,
  onOpen,
  onAgain,
  onUndo,
}: {
  done: Extract<DoneItem, { source: "upkeep" }>;
  says: string;
  onOpen: () => void;
  onAgain: () => void;
  onUndo: () => void;
}) {
  const { t } = useTranslation("tasks");
  const { t: tUpkeep } = useTranslation("upkeep");
  const count = done.entries.length;
  const title = t(upkeepTitle({ kind: done.kind, need: done.act }), { name: done.name });
  // What somebody had planned of it, where it was done with a task.
  const { notesOn } = useNoteWords();
  const planned = (done.plans ?? []).flatMap((task) => (task.notes === null ? [] : [tUpkeep("planned.notes", { notes: notesOn(task).join(" · ") })]));

  return (
    <View testID="task-row">
      <Row
        done
        leading={<Badge tone="ok" icon="check" />}
        title={title}
        description={[says, ...(count > 1 ? [t("entries", { count })] : []), ...planned].join(" · ")}
        beside={
          done.last ? (
            // Never wider than the row: the second button goes under the first where both have no room.
            <View className="ml-auto max-w-full flex-row flex-wrap justify-end">
              {/* A tool breaks by itself: a repair is not planned again. */}
              {done.act === "repair" ? null : (
                <Button variant="ghost" size="small" label={t("again.action")} accessibilityLabel={t("again.actionOf", { title })} onPress={onAgain} />
              )}
              <Button
                variant="ghost"
                size="small"
                label={t("undoEntries.action", { count })}
                accessibilityLabel={t("undoEntries.actionOf", { count, title })}
                onPress={onUndo}
              />
            </View>
          ) : undefined
        }
        trailing={done.last ? undefined : <Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
        onPress={onOpen}
      />
    </View>
  );
}

// A washing that was over: its page has the sheep, and is where one is taken back.
function WashingDoneRow({ done, says, onOpen }: { done: WashingDone; says: string; onOpen: () => void }) {
  const { titleOf } = useWashingWords();

  return (
    <View testID="task-row">
      <Row
        done
        leading={<Badge tone="ok" icon="check" />}
        title={titleOf(done)}
        description={says}
        trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
        onPress={onOpen}
      />
    </View>
  );
}

// A task that was done: when and by whom, and the way to open it again.
function DoneRow({ task, says, onOpen, onReopen }: { task: Task; says: string; onOpen: () => void; onReopen: () => void }) {
  const { t } = useTranslation("tasks");
  const hasList = isChecklist(task);

  return (
    <View testID="task-row">
      <Row
        // A list that no animal is left for was not done: nothing says that it was.
        done={!task.noEligibleAnimals}
        leading={<Badge tone={task.noEligibleAnimals ? "neutral" : "ok"} icon={task.noEligibleAnimals ? "minus-circle" : "check"} />}
        title={task.title}
        description={task.noEligibleAnimals ? t("batch.noneLeft") : says}
        beside={
          hasList ? undefined : (
            <Button
              className="ml-auto"
              variant="ghost"
              size="small"
              label={t("reopen.action")}
              accessibilityLabel={t("reopen.actionOf", { title: task.title })}
              onPress={onReopen}
            />
          )
        }
        trailing={hasList ? <Icon name="chevron-right" size={20} color={colors["ink-2"]} /> : undefined}
        onPress={onOpen}
      />
    </View>
  );
}

// Before a task that others did, or that has made the next one, is opened again for the whole farm.
function ReopenSheet({ task, says, onClose, onConfirm }: { task: Task | null; says: string; onClose: () => void; onConfirm: (task: Task) => void }) {
  const { t } = useTranslation("tasks");
  const { t: tCommon } = useTranslation("common");
  // What was asked about stays in view while the sheet goes away.
  const [shown, setShown] = useState({ task, says });
  if (task && (shown.task !== task || shown.says !== says)) {
    setShown({ task, says });
  }
  const about = shown.task;

  return (
    <Sheet visible={task !== null} onClose={onClose} title={t("reopen.question")} closeLabel={tCommon("close")}>
      <View className="gap-3" testID="reopen-task">
        {about ? <Row leading={<Badge tone="ok" icon="check" />} title={about.title} description={shown.says} /> : null}
        <AppText>{t("reopen.text")}</AppText>
        {about?.repeatDays == null ? null : <AppText color="muted">{t("reopen.next")}</AppText>}
        <View className="flex-row flex-wrap gap-2.5 pt-1">
          <Button sharesLine label={t("reopen.keep")} onPress={onClose} />
          <Button sharesLine variant="soft" label={t("reopen.action")} onPress={() => (about ? onConfirm(about) : undefined)} />
        </View>
      </View>
    </Sheet>
  );
}

// Which of the entries of that day go. What this person noted is chosen as it opens, and what
// others noted is not: nobody's word is taken back without being named here. To keep them is the
// button that stands first.
function UndoEntriesSheet({
  done,
  today,
  nameOf,
  onClose,
}: {
  done: UpkeepDone | null;
  today: string;
  // Read with the list: the sheet names everyone from the moment it opens.
  nameOf: (userId: string | null) => string | null;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation("tasks");
  const { t: tCommon } = useTranslation("common");
  const { user } = useAuth();
  const { undoEntries } = useUpkeepWriter();
  const say = useToast();
  const [unlike, setUnlike] = useState<readonly string[]>([]);
  // A second press that comes before the sheet is gone must not answer twice.
  const isAnswered = useRef(false);

  const entries = done?.entries ?? [];
  // One alone is what the person came for. Of several, theirs are chosen, and a press on one changes that.
  const isChosenAtFirst = (entry: DoneEntry) => entries.length === 1 || entry.by === user?.id;
  const chosen = entries.filter((entry) => isChosenAtFirst(entry) !== unlike.includes(entry.id));
  const others = chosen.filter((entry) => entry.by !== user?.id);
  const nameIn = (entry: DoneEntry) => nameOf(entry.by) ?? t("undoEntries.someone");
  const momentOf = ({ at }: DoneEntry) =>
    t("undoEntries.noted", { date: formatNearDay(dayOf(new Date(at)), i18n.language, today), time: formatTime(at, i18n.language) });

  const undo = async () => {
    if (!done || isAnswered.current) {
      return;
    }
    isAnswered.current = true;
    onClose();
    const { ok } = await undoEntries({ itemId: done.itemId, act: done.act, day: done.day, entries: chosen });
    say(ok ? { text: t("undoEntries.said", { count: chosen.length }) } : { text: t("undoEntries.changed"), tone: "problem" });
  };

  return (
    <Sheet visible={done !== null} onClose={onClose} title={t("undoEntries.question", { count: entries.length })} closeLabel={tCommon("close")}>
      <View className="gap-3" testID="undo-entries">
        <AppText variant="strong">{done ? `${done.name} · ${formatNearDay(done.day, i18n.language, today)}` : ""}</AppText>
        <View className="gap-2">
          {entries.map((entry) => (
            <CheckRow
              key={entry.id}
              title={nameIn(entry)}
              description={[momentOf(entry), entry.notes].filter((part) => part !== null).join(" · ")}
              checked={chosen.includes(entry)}
              accessibilityLabel={t("undoEntries.choose", { name: nameIn(entry), noted: momentOf(entry) })}
              onPress={() => setUnlike(unlike.includes(entry.id) ? unlike.filter((id) => id !== entry.id) : [...unlike, entry.id])}
              testID="undo-entry"
            />
          ))}
        </View>
        {others.length > 0 ? (
          <Banner tone="warn" icon="users" text={t("undoEntries.others", { count: others.length, names: [...new Set(others.map(nameIn))].join(", ") })} />
        ) : null}
        <AppText>{t("undoEntries.text")}</AppText>
        <View className="flex-row flex-wrap gap-2.5 pt-1">
          <Button sharesLine label={t("undoEntries.keep", { count: entries.length })} onPress={onClose} />
          <Button
            sharesLine
            variant="soft"
            label={t("undoEntries.confirm", { count: chosen.length })}
            disabled={chosen.length === 0}
            onPress={() => void undo()}
          />
        </View>
      </View>
    </Sheet>
  );
}
