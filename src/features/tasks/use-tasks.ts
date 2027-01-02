import { useTranslation } from "react-i18next";

import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { useSayDone } from "@/features/shell/use-say-done";
import { useSync } from "@/features/sync/sync-context";
import { useDatabase } from "@/lib/db/database-context";
import { newId } from "@/lib/db/new-id";
import { useLocalQuery } from "@/lib/db/use-local-query";

import {
  completeTask,
  correctTask,
  createTask,
  readBoard,
  readTaskEntry,
  removeTask,
  reopenTask,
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

  const written = async <Result extends TaskResult>(
    write: (farmId: string, userId: string) => Promise<Result>,
  ): Promise<Result | Extract<TaskResult, { ok: false }>> => {
    if (!farm || !user) {
      return { ok: false, error: "notHere" };
    }
    let result: Result;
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
    // What is planned from an entry of the upkeep has the id of that work and that day.
    create: (values: TaskValues & Pick<NewTask, "planned">, sheepIds: readonly string[]) =>
      written((farmId, userId) => {
        const task: NewTask = { ...values, id: newId(), farmId, userId, animals: sheepIds.map((sheepId) => ({ id: newId(), sheepId })) };
        return createTask(database, task);
      }),
    // Corrects a task that was entered.
    correct: (taskId: string, values: TaskValues & { opened?: Task }) => written((farmId) => correctTask(database, farmId, taskId, values)),
    // Removes a task that was entered by mistake, or is no longer wanted.
    remove: (taskId: string) => written((farmId) => removeTask(database, farmId, taskId)),
    // Marks one thing to do done. `note` is the id of the press, made here, by which it is taken back.
    finish: (taskId: string, note: string) => written((farmId) => completeTask(database, farmId, taskId, true, undefined, note)),
    takeBack: (taskId: string, note: string) => written((farmId) => completeTask(database, farmId, taskId, false, undefined, note)),
    // Puts it among those to do again, from the list of what is done, whoever did it.
    reopen: (taskId: string) => written((farmId) => reopenTask(database, farmId, taskId)),
    // Ticks animals of a task, dated `today`, each with the health event the task says.
    tick: (taskId: string, rowIds: readonly string[], today: string) =>
      written((farmId, userId) => tickAnimals(database, { farmId, taskId, rowIds, userId, today, newId })),
    // Unticks an animal of a task, which takes its health event back.
    untick: (rowId: string) => written((farmId) => untickAnimal(database, farmId, rowId)),
  };
}

// Marks one thing to do done from a list, in one press, and offers to take that press back:
// a task that somebody else has done too is theirs then, and stays done.
export function useFinishTask() {
  const { t } = useTranslation("tasks");
  const { finish, takeBack } = useTaskWriter();
  const sayDone = useSayDone();

  return async ({ id, title }: Pick<Task, "id" | "title">): Promise<TaskResult> => {
    const note = newId();
    const result = await finish(id, note);
    if (result.ok) {
      sayDone(t("saidDone", { title }), () => takeBack(id, result.note ?? note));
    }
    return result;
  };
}
