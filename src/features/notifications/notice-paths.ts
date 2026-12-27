// Where what a person was told of is looked at: the page of the animal, of the stock, of
// the tool, the task itself. It is read from the phone first whether the thing is still
// there: nobody is sent to a page that has nothing to show.
//
// Like every "...-records.ts" file, this one is run by the tests in Node on a real SQLite:
// it imports types with "import type", and values from files named by their path with
// the ".ts" at the end.
import type { Href } from "expo-router";

import type { LocalDatabase } from "@/lib/db/local-database";

import { oncePaths, upkeepPaths, washingPaths } from "../farm/upkeep/upkeep-paths.ts";
import { careKey, type HealthKind } from "../sheep/health-records.ts";
import { isChecklist, readBoard, readTaskEntry } from "../tasks/task-records.ts";
import type { Notice } from "./notification-records.ts";
import { reminderItems } from "./reminder-items.ts";

export type Told = Pick<Notice, "kind" | "stage" | "day" | "details">;
export type Where = { farmId: string; isOwner: boolean; today: string };

// The list behind the bell, for what has no page of its own.
export const centerPath = "/notifications" satisfies Href;

type Table = "sheep" | "feed_items" | "upkeep_items";

// What the farm has. One whose removal the server refused is still there.
const isThere = async (database: LocalDatabase, table: Table, farmId: string, id: string | undefined): Promise<boolean> =>
  id !== undefined &&
  (await database.first(`select 1 as found from ${table} where id = ? and farm_id = ? and (deleted_at is null or local_state = 'refused')`, [id, farmId])) !==
    null;

const profileOf = (id: string, tab: "health" | "breeding"): Href => ({ pathname: "/animals/sheep/profile", params: { id, tab } });

// Null when it is no longer there, or not there yet, on this phone.
export async function pathOf(database: LocalDatabase, { farmId, isOwner, today }: Where, { kind, stage, day, details }: Told): Promise<Href | null> {
  const { id, sheep } = details;
  const animal = () => isThere(database, "sheep", farmId, sheep);
  const entry = () => isThere(database, "upkeep_items", farmId, id);
  switch (kind) {
    case "emergency":
      return sheep !== undefined && (await animal()) ? profileOf(sheep, "health") : null;
    case "care": {
      if (sheep !== undefined) {
        return (await animal()) ? profileOf(sheep, "health") : null;
      }
      // For several animals, as from the Tasks tab: a task for those it is still due for. Without any it was given since.
      const { care = "", title = "" } = details;
      const product = careKey({ kind: care as HealthKind, title }).slice(care.length + 1);
      const isDue = reminderItems(await readBoard(database, farmId, today)).some((item) => item.key === `care:${care}:${day}:${product}`);
      return isDue && day !== null ? { pathname: "/tasks/new", params: { care, title, day } } : "/tasks";
    }
    case "lambing":
      if (sheep !== undefined) {
        return (await animal()) ? profileOf(sheep, "breeding") : null;
      }
      return { pathname: "/animals", params: { section: "breeding" } };
    case "feed":
      return id !== undefined && (await isThere(database, "feed_items", farmId, id)) ? { pathname: "/farm/feed", params: { item: id } } : null;
    case "supply":
      return id !== undefined && (await entry()) ? { pathname: upkeepPaths.supply.item, params: { id } } : null;
    case "service":
    case "repair":
      return id !== undefined && (await entry()) ? { pathname: upkeepPaths.equipment.item, params: { id } } : null;
    case "cleaning":
      return id !== undefined && (await entry()) ? { pathname: upkeepPaths.cleaning.item, params: { id } } : null;
    case "washing":
      return id !== undefined && (await entry()) ? { pathname: washingPaths.tasks.item, params: { id } } : null;
    case "task":
    case "reminder":
    case "assigned": {
      const task = id === undefined ? null : await readTaskEntry(database, farmId, id);
      return task && { pathname: isChecklist(task) ? oncePaths.tasks.checklist : oncePaths.tasks.form, params: { id: task.id } };
    }
    // Money is the owner's: the phone of anybody else has none of it to show.
    case "payment":
      if (!isOwner) {
        return null;
      }
      return sheep !== undefined && (await animal()) ? { pathname: "/farm/finance/sale", params: { id: sheep } } : "/farm/finance/owed";
    case "month":
      return isOwner ? { pathname: "/farm/finance", params: details.month === undefined ? {} : { month: details.month } } : null;
    case "summary":
      // Several urgent things at once are read one by one.
      return stage === "urgent" ? centerPath : "/tasks";
    default:
      return centerPath;
  }
}
