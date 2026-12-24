import { useTranslation } from "react-i18next";

import { QuestionAtEnd } from "@/features/sheep/question-at-end";

import { upkeepIcons } from "./upkeep-paths";
import type { UpkeepEntry } from "./upkeep-records";
import { useUpkeepWriter } from "./use-upkeep";

// What the form of an entry is given, whatever its kind.
export type EntryFormProps = {
  today: string;
  // The entry that is corrected. Without one the form enters a new one.
  editing?: UpkeepEntry;
  // The entry is being deleted: it is about to leave the phone.
  onRemoving: (removing: boolean) => void;
  onDone: () => void;
  onRemoved: () => void;
};

// The end of the form that corrects an entry: there the farm stops using or
// cleaning it, or deletes one that was entered by mistake, each after a question.
export function UpkeepEntryEnd({ entry, onRemoving, onDone, onRemoved }: Omit<EntryFormProps, "today" | "editing"> & { entry: UpkeepEntry }) {
  const { t } = useTranslation("upkeep");
  const { stopItem, removeItem } = useUpkeepWriter();
  const { kind, name } = entry;

  return (
    <>
      {entry.stoppedOn === null ? (
        <QuestionAtEnd
          action={t(`${kind}.form.stop.action`)}
          hint={t(`${kind}.form.stop.hint`)}
          question={t(`${kind}.form.stop.question`, { name })}
          text={t(`${kind}.form.stop.text`)}
          keep={t(`${kind}.form.stop.keep`)}
          confirm={t(`${kind}.form.stop.confirm`)}
          failed={t("failed")}
          icon={upkeepIcons[kind]}
          tone="warn"
          onConfirm={async () => {
            const { ok } = await stopItem(entry.id);
            if (ok) {
              onDone();
            }
            return ok;
          }}
        />
      ) : null}
      <QuestionAtEnd
        action={t(`${kind}.form.remove.action`)}
        hint={t(`${kind}.form.remove.hint`)}
        question={t("form.remove.question", { name })}
        text={t("form.remove.text", { count: entry.records.length })}
        keep={t("form.remove.keep")}
        confirm={t("form.remove.confirm")}
        failed={t("failed")}
        icon="alert"
        onConfirm={async () => {
          onRemoving(true);
          if ((await removeItem(entry.id)).ok) {
            onRemoved();
            return true;
          }
          onRemoving(false);
          return false;
        }}
      />
    </>
  );
}
