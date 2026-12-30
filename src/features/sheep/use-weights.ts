import { useTranslation } from "react-i18next";

import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { useSayDone } from "@/features/shell/use-say-done";
import { useSync } from "@/features/sync/sync-context";
import { useDatabase } from "@/lib/db/database-context";
import { newId } from "@/lib/db/new-id";
import { useLocalQuery } from "@/lib/db/use-local-query";
import { formatNumber } from "@/lib/i18n/format";

import { titleOf } from "./sheep-words";
import {
  correctWeight,
  noteWeight,
  readWeighing,
  readWeight,
  readWeights,
  removeWeight,
  takeBackWeight,
  undoWeightChange,
  weightTables,
  type NotedWeight,
  type WeightResult,
} from "./weight-records";

// The weights of one animal of the current farm, the latest first, read from
// the phone's own database and kept up to date: a weight noted on this phone,
// or brought by the sync, is in them at once. `weights` is undefined for the
// moment the first reading takes.
export function useSheepWeights(sheepId: string | null) {
  const database = useDatabase();
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  const read = useLocalQuery(
    weightTables,
    (local) => (farmId && sheepId ? readWeights(local, farmId, sheepId) : Promise.resolve([])),
    `${farmId ?? "no farm"} ${sheepId ?? "no animal"}`,
  );

  // Gives up what the server refused of a weight: a change is taken back, and
  // a weight the server never had leaves the phone.
  const giveUp = async (weightId: string): Promise<void> => {
    await undoWeightChange(database, weightId);
    await read.reload();
  };

  return { weights: read.data, giveUp };
}

// The animals of a weighing session of the current farm held on that day (see
// readWeighing), kept up to date: an animal that was just weighed is done at
// once. Undefined for the moment the first reading takes.
export function useWeighing(day: string) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(weightTables, (local) => (farmId ? readWeighing(local, farmId, day) : Promise.resolve([])), `${farmId ?? "no farm"} ${day}`).data;
}

// One weight, for the form that corrects it. Undefined for the moment the
// reading takes, null when the farm has no such weight (any more).
export function useWeightEntry(weightId: string | null) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    weightTables,
    (local) => (farmId && weightId ? readWeight(local, farmId, weightId) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${weightId ?? "no weight"}`,
  ).data;
}

// What the screens write about a weight. All of it is written on this phone,
// shows at once and is sent when there is a connection: nothing waits for one.
export function useWeightWriter() {
  const database = useDatabase();
  const { user } = useAuth();
  const { farm } = useFarm();
  const { syncAfterChange } = useSync();

  const written = async (write: (farmId: string, userId: string) => Promise<WeightResult>): Promise<WeightResult> => {
    if (!farm || !user) {
      return { ok: false, error: "notHere" };
    }
    let result: WeightResult;
    try {
      result = await write(farm.id, user.id);
    } catch {
      // The phone could not write it.
      return { ok: false, error: "notHere" };
    }
    if (result.ok) {
      // On its way to the server, which nobody waits for.
      void syncAfterChange();
    }
    return result;
  };

  return {
    // Notes a weight for an animal, under an id made here that it keeps on the server, or the one that is given.
    note: (sheepId: string, entry: { day: string; kilograms: number }, id: string = newId()) =>
      written((farmId, userId) => noteWeight(database, { ...entry, id, farmId, sheepId, userId })),
    // Corrects a weight that was noted, from what the form was opened with.
    correct: (weightId: string, entry: { day: string; kilograms: number; opened: { day: string; kilograms: number } }) =>
      written((farmId) => correctWeight(database, farmId, weightId, entry)),
    // Removes a weight that was noted by mistake.
    remove: (weightId: string) => written((farmId) => removeWeight(database, farmId, weightId)),
    // Takes back one that was just noted, as long as it is still the one.
    takeBack: (noted: NotedWeight) => written((farmId) => takeBackWeight(database, farmId, noted)),
  };
}

type Weighed = Parameters<typeof titleOf>[0] & { id: string };

// Notes a weight, says so for a moment and offers to take it back. `replaced` is the weight that
// the animal had for that day already, if any: it has that one again then.
export function useNoteWeight() {
  const { t, i18n } = useTranslation("sheep");
  const { note, takeBack } = useWeightWriter();
  const sayDone = useSayDone();

  return async (animal: Weighed, entry: { day: string; kilograms: number }, replaced: number | null): Promise<WeightResult> => {
    const id = newId();
    const result = await note(animal.id, entry, id);
    if (result.ok) {
      const text = t("weights.noted", { animal: titleOf(animal), weight: t("weight", { weight: formatNumber(entry.kilograms, i18n.language) }) });
      const noted = { ...entry, id, sheepId: animal.id, replaced: result.replaced ? replaced : null };
      // It took the place of a weight that this screen does not know: that one could not be put back.
      sayDone(text, result.replaced && replaced === null ? undefined : () => takeBack(noted));
    }
    return result;
  };
}
