import { preparePhoto, type Capture } from "./photo-storage";
import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { useSync } from "@/features/sync/sync-context";
import { useDatabase } from "@/lib/db/database-context";
import { newId } from "@/lib/db/new-id";
import { useLocalQuery } from "@/lib/db/use-local-query";

import {
  correctSheep,
  countRefusedSheep,
  createSheep,
  flockTables,
  hasSheep,
  profileTables,
  putBackInFlock,
  readFlock,
  readParentChoices,
  readSheepEntry,
  readSheepProfile,
  recordLeaving,
  removeSheep,
  undoSheepChange,
  type SheepEntry,
  type SheepEntryRead,
  type SheepLeaving,
  type SheepResult,
  type SheepSex,
} from "./sheep-records";

// What depends on the animals alone, and not on their weights.
const sheepTable = ["sheep"] as const;
// What the form of an animal shows: the animal, and what it cost on the owner's phone.
const entryTables = ["sheep", "sheep_prices"] as const;

// The flock of the current farm, read from the phone's own database and kept
// up to date: an animal entered on this phone, or brought by the sync, is in
// it at once. `animals` is undefined for the moment the first reading takes.
export function useFlock() {
  const database = useDatabase();
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  const flock = useLocalQuery(flockTables, (local) => (farmId ? readFlock(local, farmId) : Promise.resolve([])), farmId ?? "no farm");

  // Gives up what the server refused of an animal: a change is taken back, and
  // an animal the server never had leaves the phone. The list has it when this ends.
  const giveUp = async (sheepId: string): Promise<void> => {
    await undoSheepChange(database, sheepId);
    await flock.reload();
  };

  return { animals: flock.data, giveUp };
}

// What the form writes of an animal. All of it is written on this phone, shows
// at once and is sent when there is a connection: nothing waits for one.
export function useSheepWriter() {
  const database = useDatabase();
  const { user } = useAuth();
  const { farm } = useFarm();
  const { syncAfterChange } = useSync();
  const isOwner = farm?.role === "owner";

  const written = async (write: (farmId: string, userId: string) => Promise<SheepResult>): Promise<SheepResult> => {
    if (!farm || !user) {
      return { ok: false, error: "notHere" };
    }
    let result: SheepResult;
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

  // What an animal cost is the owner's to say: a worker's phone holds no price
  // and writes none, whatever the screen gives.
  const withoutPrice = <Entry extends SheepEntry>({ purchasePrice: _notTheirs, ...entry }: Entry) => entry;
  const theirs = <Entry extends SheepEntry>(entry: Entry) => (isOwner ? entry : withoutPrice(entry));

  return {
    // Enters a new animal, under an id made here that it keeps on the server.
    add: (entry: SheepEntry, picture?: Capture | null) =>
      written(async (farmId, userId) => {
        const id = newId();
        return createSheep(database, { ...theirs(entry), id, farmId, userId }, await preparePhoto(farmId, id, picture));
      }),
    // Corrects what was entered of an animal, from what the form was opened with.
    correct: (sheepId: string, entry: SheepEntry & { opened: SheepEntryRead }, picture?: Capture | null) =>
      written(async (farmId) => correctSheep(database, farmId, sheepId, theirs(entry), undefined, await preparePhoto(farmId, sheepId, picture))),
    picture: (id: string, capture: Capture | null) =>
      written(async (farmId) => {
        const change = await preparePhoto(farmId, id, capture);
        if (!change) return { ok: false, error: "notHere" };
        await database.inOneTransaction(change);
        return { ok: true };
      }),
    // Deletes an animal that was entered by mistake.
    remove: (sheepId: string) => written((farmId) => removeSheep(database, farmId, sheepId)),
    // Records that an animal was sold or died. The price is the owner's to say:
    // a worker's phone holds no price and writes none, whatever the screen gives.
    leave: (sheepId: string, leaving: SheepLeaving) =>
      written((farmId) =>
        recordLeaving(
          database,
          farmId,
          sheepId,
          isOwner
            ? leaving
            : { kind: leaving.kind, day: leaving.day, holdsSeen: leaving.holdsSeen, expectedSaleId: leaving.expectedSaleId, opened: leaving.opened },
        ),
      ),
    // Puts back in the flock an animal that was noted as sold or dead by mistake.
    putBack: (sheepId: string, expectedSaleId: string | null) =>
      written((farmId) => putBackInFlock(database, farmId, sheepId, { clearSalePrice: isOwner, expectedSaleId })),
  };
}

// What was entered of one animal, for the form that corrects it. Undefined
// for the moment the reading takes, null when the farm has no such animal.
export function useSheepEntry(sheepId: string | null) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    entryTables,
    (local) => (farmId && sheepId ? readSheepEntry(local, farmId, sheepId) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${sheepId ?? "no animal"}`,
  ).data;
}

// The animals that can be the sire (`male`) or the dam (`female`) of an animal
// of the current farm: see readParentChoices. `sheepId` is null for an animal
// that is being entered. Nothing is read while no sex is asked for (the list is
// closed), and the answer is undefined for the moment a reading takes.
export function useParentChoices(sex: SheepSex | null, sheepId: string | null) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    sheepTable,
    (local) => (farmId && sex ? readParentChoices(local, farmId, sex, sheepId) : Promise.resolve([])),
    `${farmId ?? "no farm"} ${sex ?? "nobody"} ${sheepId ?? "a new animal"}`,
  ).data;
}

// One animal of the current farm, for its profile, kept up to date like the
// flock. `profile` is undefined for the moment the reading takes, and null
// when the farm has no such animal on this phone (any more).
export function useSheepProfile(sheepId: string | null) {
  const database = useDatabase();
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  const read = useLocalQuery(
    profileTables,
    (local) => (farmId && sheepId ? readSheepProfile(local, farmId, sheepId) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${sheepId ?? "no animal"}`,
  );

  // Gives up what the server refused of this animal (see useFlock).
  const giveUp = async (): Promise<void> => {
    if (sheepId) {
      await undoSheepChange(database, sheepId);
      await read.reload();
    }
  };

  return { profile: read.data, giveUp };
}

// True once the current farm has an animal. Undefined for the moment the reading takes.
export function useHasSheep(): boolean | undefined {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(sheepTable, (local) => (farmId ? hasSheep(local, farmId) : Promise.resolve(false)), farmId ?? "no farm").data;
}

// How many animals of the current farm the server refused and that wait for someone. Undefined while they are counted.
export function useRefusedSheepCount(): number | undefined {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(sheepTable, (local) => (farmId ? countRefusedSheep(local, farmId) : Promise.resolve(0)), farmId ?? "no farm").data;
}
