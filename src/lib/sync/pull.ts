// The pull: brings to the phone the rows that changed on the server since the
// last time.
//
// The phone asks for one feed at a time (see tables.ts), in pages ordered by
// (updated_at, id), and remembers the last row it received: the next time it
// asks for what comes after. Rows written in one request have the same
// updated_at, so the id is part of the place.
//
// This file does not know how the server is reached: it is handed a function
// that fetches one page. The app gives it Supabase (server-pages.ts), the
// tests a Postgres in memory.
import type { DatabaseCalls, LocalDatabase, SqlValue } from "../db/local-database";

import { belongsTo, claimFor } from "../db/account.ts";
import { momentBefore, serverTimeInMilliseconds } from "./server-time.ts";
import { farmFeeds, feedsOfFarm, membershipsOf, pulledTables, type Feed, type PulledTable } from "./tables.ts";

// Where a page starts.
export type PageStart =
  // The first rows of the feed.
  | { from: "beginning" }
  // Every row changed at this moment or later.
  | { from: "moment"; updatedAt: string }
  // The rows that come after this one in the order (updated_at, id).
  | { from: "row"; updatedAt: string; id: string };

export type PageRequest = {
  feed: Feed;
  columns: readonly string[];
  start: PageStart;
  // The most rows the page may hold. Fewer means the feed has no more.
  limit: number;
};

// offline  the request did not reach the server, or no answer came back in time
// unknown  the server answered with an error, or with something that is not rows
export type PullError = "offline" | "unknown";

// Fetches one page, the rows ordered by updated_at and then by the feed's own column.
export type FetchPage = (request: PageRequest) => Promise<{ ok: true; rows: unknown } | { ok: false; error: PullError }>;

// "stopped": the phone's database changed hands while the server was being
// asked (someone signed out), so nothing more was written.
export type PullResult = { ok: true } | { ok: false; error: PullError | "stopped" };

export type PullOptions = {
  pageSize?: number;
  // The phone's clock, as text. The tests give their own.
  now?: () => string;
};

const usualPageSize = 200;

// A run that would need more pages than this has gone wrong: it is given up.
const mostPages = 500;

// A request writes its rows with the moment it began, and they only show once
// it has ended. A phone that reads in between sees later rows first and would
// set its place after rows that are still to appear. So each run starts a
// little before the place it kept: the rows of that last stretch are read
// again, which costs little and changes nothing. The server gives a request
// 8 seconds at most.
const secondsReadAgain = 30;

// For PostgREST, the filter of the rows that come after a row in the order
// (updated_at, id): what goes inside "or=(...)". The values are in double
// quotes because a moment has dots and colons, which PostgREST reads as its
// own punctuation.
export const afterRow = (start: { updatedAt: string; id: string }, idColumn: string) =>
  `updated_at.gt."${start.updatedAt}",and(updated_at.eq."${start.updatedAt}",${idColumn}.gt."${start.id}")`;

type ServerRow = Record<string, SqlValue>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A row as the phone stores it, or null when the server's answer is not a row
// of this feed. The moment and the id are checked letter by letter: they go
// back to the server inside the next request.
function toRow(value: unknown, table: PulledTable, feed: Feed): ServerRow | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const given = value as Record<string, unknown>;
  const row: ServerRow = {};
  for (const column of table.columns) {
    const cell = given[column];
    if (cell === null || typeof cell === "string" || typeof cell === "number") {
      row[column] = cell;
    } else if (typeof cell === "boolean") {
      row[column] = cell ? 1 : 0;
    } else {
      return null;
    }
  }
  const updatedAt = row.updated_at;
  const id = row[feed.orderedBy];
  if (typeof updatedAt !== "string" || serverTimeInMilliseconds(updatedAt) === null) {
    return null;
  }
  if (typeof id !== "string" || !uuid.test(id)) {
    return null;
  }
  return row;
}

// Writes a row of the server over the phone's, with two exceptions. A row of
// the phone that has a change the server has not accepted yet is the user's
// work: it stays. And a row that the phone already has as it is (the server
// gives every change a new updated_at) is left alone, so that reading it again
// counts as no change.
function writeRowSql(tableName: string, table: PulledTable): string {
  const updates = table.columns.filter((column) => !table.key.includes(column)).map((column) => `${column} = excluded.${column}`);
  return `insert into ${tableName} (${table.columns.join(", ")})
    values (${table.columns.map(() => "?").join(", ")})
    on conflict (${table.key.join(", ")}) do update set ${updates.join(", ")}
    where ${tableName}.local_state = 'synced' and ${tableName}.updated_at is not excluded.updated_at`;
}

const ofFeed = "table_name = ? and scope_column = ? and scope_value = ?";
const feedValues = (feed: Feed) => [feed.table, feed.scope.column, feed.scope.value];

// True once the server has answered for this feed at least once, even with no
// row. Before that, "the phone has none" only means "not asked yet".
export async function wasPulled(calls: DatabaseCalls, feed: Feed): Promise<boolean> {
  return (await calls.first(`select 1 as known from sync_cursors where ${ofFeed}`, feedValues(feed))) !== null;
}

// Brings one feed up to date. What a page brought is kept even if a later page fails.
export async function pullFeed(
  database: LocalDatabase,
  fetchPage: FetchPage,
  userId: string,
  feed: Feed,
  options: PullOptions = {},
): Promise<PullResult> {
  const table: PulledTable = pulledTables[feed.table];
  const pageSize = options.pageSize ?? usualPageSize;
  const now = options.now ?? (() => new Date().toISOString());
  const writeRow = writeRowSql(feed.table, table);

  const place = await database.first<{ updated_at: string | null }>(
    `select updated_at from sync_cursors where ${ofFeed}`,
    feedValues(feed),
  );
  // A place that cannot be read as a moment: everything is asked again, which is always right.
  const moment = place?.updated_at ? momentBefore(place.updated_at, secondsReadAgain) : null;
  let start: PageStart = moment ? { from: "moment", updatedAt: moment } : { from: "beginning" };

  for (let page = 0; page < mostPages; page += 1) {
    const answer = await fetchPage({ feed, columns: table.columns, start, limit: pageSize });
    if (!answer.ok) {
      return answer;
    }
    if (!Array.isArray(answer.rows)) {
      return { ok: false, error: "unknown" };
    }
    const rows: ServerRow[] = [];
    for (const given of answer.rows) {
      const row = toRow(given, table, feed);
      if (!row) {
        return { ok: false, error: "unknown" };
      }
      rows.push(row);
    }
    const last = rows.at(-1);
    const lastPlace = last ? { updatedAt: String(last.updated_at), id: String(last[feed.orderedBy]) } : null;
    if (lastPlace && rows.length >= pageSize && start.from === "row" && start.updatedAt === lastPlace.updatedAt && start.id === lastPlace.id) {
      // A full page that ends where it started: the server is not moving forward.
      return { ok: false, error: "unknown" };
    }

    // The rows and the place are written together: a page is on the phone whole, or not at all.
    const written = await database.inOneTransaction(async (transaction) => {
      if (!(await belongsTo(transaction, userId))) {
        return false;
      }
      let changedRows = 0;
      for (const row of rows) {
        changedRows += await transaction.run(
          writeRow,
          table.columns.map((column) => row[column]),
        );
      }
      const known = await wasPulled(transaction, feed);
      if (lastPlace) {
        await transaction.run(
          `insert into sync_cursors (table_name, scope_column, scope_value, updated_at, row_id, pulled_at) values (?, ?, ?, ?, ?, ?)
           on conflict (table_name, scope_column, scope_value)
           do update set updated_at = excluded.updated_at, row_id = excluded.row_id, pulled_at = excluded.pulled_at`,
          [...feedValues(feed), lastPlace.updatedAt, lastPlace.id, now()],
        );
      } else {
        // Nothing new: the place stays, and the moment of the answer is noted.
        await transaction.run(
          `insert into sync_cursors (table_name, scope_column, scope_value, pulled_at) values (?, ?, ?, ?)
           on conflict (table_name, scope_column, scope_value) do update set pulled_at = excluded.pulled_at`,
          [...feedValues(feed), now()],
        );
      }
      if (changedRows > 0) {
        transaction.changed([feed.table]);
      }
      if (!known) {
        transaction.changed(["sync_cursors"]);
      }
      return true;
    });
    if (!written) {
      return { ok: false, error: "stopped" };
    }

    if (!lastPlace || rows.length < pageSize) {
      return { ok: true };
    }
    start = { from: "row", ...lastPlace };
  }
  return { ok: false, error: "unknown" };
}

// The farms this person belongs to today, the oldest membership first.
async function farmsOf(calls: DatabaseCalls, userId: string): Promise<string[]> {
  const memberships = await calls.all<{ farm_id: string }>(
    "select farm_id from farm_members where user_id = ? and deleted_at is null order by created_at, farm_id",
    [userId],
  );
  return memberships.map((membership) => membership.farm_id);
}

// Removes from the phone the farms this person no longer belongs to: their
// rows and the places kept in their feeds, so that a farm joined again later
// is read from its first row. False when the database has changed hands.
async function forgetOtherFarms(database: LocalDatabase, userId: string, kept: string[]): Promise<boolean> {
  return database.inOneTransaction(async (transaction) => {
    if (!(await belongsTo(transaction, userId))) {
      return false;
    }
    const notKept = kept.length > 0 ? `not in (${kept.map(() => "?").join(", ")})` : "is not null";
    const emptied: string[] = [];
    for (const feed of farmFeeds) {
      const removed = await transaction.run(
        `delete from ${feed.table} where ${feed.scopeColumn} ${notKept}${feed.ownRows ? ` and ${feed.ownRows} <> ?` : ""}`,
        feed.ownRows ? [...kept, userId] : kept,
      );
      if (removed > 0) {
        emptied.push(feed.table);
      }
      await transaction.run(`delete from sync_cursors where table_name = ? and scope_column = ? and scope_value ${notKept}`, [
        feed.table,
        feed.scopeColumn,
        ...kept,
      ]);
    }
    if (emptied.length > 0) {
      transaction.changed(emptied);
    }
    return true;
  });
}

// Everything this account may see, brought up to date: its memberships first,
// which say which farms to ask for, then each farm table by table.
export async function pullAccount(
  database: LocalDatabase,
  fetchPage: FetchPage,
  userId: string,
  options: PullOptions = {},
): Promise<PullResult> {
  await claimFor(database, userId);

  const memberships = await pullFeed(database, fetchPage, userId, membershipsOf(userId), options);
  if (!memberships.ok) {
    return memberships;
  }
  const farmIds = await farmsOf(database, userId);
  if (!(await forgetOtherFarms(database, userId, farmIds))) {
    return { ok: false, error: "stopped" };
  }
  for (const farmId of farmIds) {
    for (const feed of feedsOfFarm(farmId)) {
      const pulled = await pullFeed(database, fetchPage, userId, feed, options);
      if (!pulled.ok) {
        return pulled;
      }
    }
  }
  return { ok: true };
}
