import { useEffect, useState } from "react";

import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { useSync } from "@/features/sync/sync-context";
import { useDatabase } from "@/lib/db/database-context";
import { newId } from "@/lib/db/new-id";
import { useLocalQuery } from "@/lib/db/use-local-query";

import {
  completeTask,
  correctTask,
  countToDo,
  createTask,
  readBoard,
  readTaskEntry,
  removeTask,
  taskTables,
  tickAnimals,
  undoTaskChange,
  untickAnimal,
  type Board,
  type NewTask,
  type Task,
  type TaskResult,
  type TaskValues,
} from "./task-records";

// The board of the current farm on `today`, read from the phone's own
// database and kept up to date: the tasks and the reminders by their day.
// `board` is undefined for the moment the first reading takes.
export function useBoard(today: string) {
  const database = useDatabase();
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  const read = useLocalQuery<Board | null>(
    taskTables,
    (local) => (farmId ? readBoard(local, farmId, today) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${today}`,
  );

  // Gives up what the server refused of a task: a change is taken back, and
  // a task the server never had leaves the phone.
  const giveUp = async (taskId: string): Promise<void> => {
    await undoTaskChange(database, taskId);
    await read.reload();
  };

  return { board: read.data === null ? undefined : read.data, giveUp };
}

// How long the badge waits after the last change before it counts again: a
// sync writes many tables one after the other, and the board is read once.
const badgePause = 800;

// What the Tasks tab counts on its badge: what is late and what is for today.
// Zero without a farm, and for the moment the reading takes. The bottom
// navigation is always there: its reading is kept light, one per burst of
// changes, it changes nothing when the count is the same, and a failure of
// it shows nothing rather than stopping the app.
export function useToDoCount(today: string): number {
  const database = useDatabase();
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;
  // The count, with the farm it was counted for: another farm starts from zero.
  const [counted, setCounted] = useState<{ farmId: string; count: number } | null>(null);

  useEffect(() => {
    if (!farmId) {
      return;
    }
    let current = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = async () => {
      try {
        const board = await readBoard(database, farmId, today);
        const count = countToDo(board);
        if (current) {
          setCounted((known) => (known && known.farmId === farmId && known.count === count ? known : { farmId, count }));
        }
      } catch {
        // The badge is not worth a failure of the whole app: it keeps its last count.
      }
    };
    void read();
    const stop = database.onChange(taskTables, () => {
      if (timer !== null) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => void read(), badgePause);
    });
    return () => {
      current = false;
      stop();
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, [database, farmId, today]);

  return counted !== null && counted.farmId === farmId ? counted.count : 0;
}

// One task with its animals, for the checklist and the form that corrects it.
// Undefined for the moment the reading takes, null when the farm has no such task (any more).
export function useTaskEntry(taskId: string | null) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    taskTables,
    (local) => (farmId && taskId ? readTaskEntry(local, farmId, taskId) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${taskId ?? "no task"}`,
  ).data;
}

// What the screens write about the tasks. All of it is written on this phone,
// shows at once and is sent when there is a connection: nothing waits for one.
export function useTaskWriter() {
  const database = useDatabase();
  const { user } = useAuth();
  const { farm } = useFarm();
  const { syncAfterChange } = useSync();

  const written = async (write: (farmId: string, userId: string) => Promise<TaskResult>): Promise<TaskResult> => {
    if (!farm || !user) {
      return { ok: false, error: "notHere" };
    }
    let result: TaskResult;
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
    // Enters a task, for the animals given, under ids made here that they keep on the server.
    create: (values: TaskValues, sheepIds: readonly string[]) =>
      written((farmId, userId) => {
        const task: NewTask = { ...values, id: newId(), farmId, userId, animals: sheepIds.map((sheepId) => ({ id: newId(), sheepId })) };
        return createTask(database, task);
      }),
    // Corrects a task that was entered.
    correct: (taskId: string, values: TaskValues & { opened?: Task }) => written((farmId) => correctTask(database, farmId, taskId, values)),
    // Removes a task that was entered by mistake, or is no longer wanted.
    remove: (taskId: string) => written((farmId) => removeTask(database, farmId, taskId)),
    // Marks one thing to do done, or to do again.
    complete: (taskId: string, done: boolean) => written((farmId) => completeTask(database, farmId, taskId, done)),
    // Ticks animals of a task, dated `today`, each with the health event the task says.
    tick: (taskId: string, rowIds: readonly string[], today: string) =>
      written((farmId, userId) => tickAnimals(database, { farmId, taskId, rowIds, userId, today, newId })),
    // Unticks an animal of a task, which takes its health event back.
    untick: (rowId: string) => written((farmId) => untickAnimal(database, farmId, rowId)),
  };
}
