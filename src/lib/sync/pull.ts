// The pull: brings to the phone the rows that changed on the server since the
// last time.
//
// The phone asks for one feed at a time (see tables.ts), in pages ordered by
// (updated_at, id), and remembers the last row it received: the next time it
// asks for what comes after. Rows written in one request have the same
// updated_at, so the id is part of the place. People look at the phone in
// between: nothing is put on it before what it would be misread without.
//
// This file does not know how the server is reached: it is handed a function
// that fetches one page. The app gives it Supabase (server-requests.ts), the
// tests a Postgres in memory.
import type { DatabaseCalls, LocalDatabase } from "../db/local-database";

import { belongsTo, claimFor } from "../db/account.ts";
import { notePayment, paymentsAreChecked } from "./payments.ts";
import { keyOf, takeServerRow, toRow, writeRowSql, type ServerRow } from "./rows.ts";
import { momentBefore } from "./server-time.ts";
import { farmFeeds, feedsOfFarm, membershipsOf, syncedTables, type Feed, type SyncedTable } from "./tables.ts";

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
// `gaveUp`: no answer came back in time (see RequestFailure).
type NoPage<Reason> = { ok: false; error: Reason; gaveUp?: true };

// Fetches one page, the rows ordered by updated_at and then by the feed's own column.
export type FetchPage = (request: PageRequest) => Promise<{ ok: true; rows: unknown } | NoPage<PullError>>;

// "stopped": the phone's database changed hands while the server was being
// asked (someone signed out), so nothing more was written.
export type PullResult = { ok: true } | NoPage<PullError | "stopped">;

export type PullOptions = {
  pageSize?: number;
  // The phone's clock, as text. The tests give their own.
  now?: () => string;
  // How long a farm is kept back while it is read, in milliseconds (see pullFarm).
  longestWait?: number;
};

const usualPageSize = 200;
const usualLongestWait = 20000;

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

const ofFeed = "table_name = ? and scope_column = ? and scope_value = ?";
const feedValues = (feed: Feed) => [feed.table, feed.scope.column, feed.scope.value];

// True once the server has answered for this feed at least once, even with no
// row. Before that, "the phone has none" only means "not asked yet".
export async function wasPulled(calls: DatabaseCalls, feed: Feed): Promise<boolean> {
  return (await calls.first(`select 1 as known from sync_cursors where ${ofFeed}`, feedValues(feed))) !== null;
}

// One reading: the phone, how the server is asked, and whose phone it is.
type Reading = { database: LocalDatabase; fetchPage: FetchPage; userId: string; options: PullOptions };

// A page as it came: its rows, and the place of the last one.
type Page = { rows: ServerRow[]; lastPlace: { updatedAt: string; id: string } | null };

const stopped: PullResult = { ok: false, error: "stopped" };

// Asks for one feed from the place this phone kept in it, or from `place`, and hands
// over each page as it comes. `take` says whether to go on: no longer once the
// phone's database is not this person's any more.
async function askFor(
  { database, fetchPage, options }: Reading,
  feed: Feed,
  take: (page: Page) => Promise<boolean>,
  place: string | null = null,
): Promise<PullResult> {
  const table: SyncedTable = syncedTables[feed.table];
  const pageSize = options.pageSize ?? usualPageSize;

  const from =
    place ?? (await database.first<{ updated_at: string | null }>(`select updated_at from sync_cursors where ${ofFeed}`, feedValues(feed)))?.updated_at ?? null;
  // A place that cannot be read as a moment: everything is asked again, which is always right.
  const moment = from ? momentBefore(from, secondsReadAgain) : null;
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
      const row = toRow(given, table);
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
    if (!(await take({ rows, lastPlace }))) {
      return stopped;
    }

    if (!lastPlace || rows.length < pageSize) {
      return { ok: true };
    }
    start = { from: "row", ...lastPlace };
  }
  return { ok: false, error: "unknown" };
}

// Puts a page on the phone. The rows and the place are written together: a
// page is on the phone whole, or not at all. False, and nothing is written,
// when the database is no longer this person's.
function writePage({ database, userId, options }: Reading, feed: Feed, { rows, lastPlace }: Page): Promise<boolean> {
  const table: SyncedTable = syncedTables[feed.table];
  const now = options.now ?? (() => new Date().toISOString());
  const writeRow = writeRowSql(feed.table, table);

  return database.inOneTransaction(async (transaction) => {
    if (!(await belongsTo(transaction, userId))) {
      return false;
    }
    // The rows this phone has changed and not had accepted keep their changes.
    const withChanges = new Set(
      (await transaction.all<ServerRow>(`select ${table.key.join(", ")} from ${feed.table} where local_state <> 'synced'`)).map((changed) =>
        keyOf(table, changed).join(" "),
      ),
    );
    let changedRows = 0;
    for (const row of rows) {
      const isNew = withChanges.has(keyOf(table, row).join(" "))
        ? await takeServerRow(transaction, feed.table, table, row)
        : (await transaction.run(
            writeRow,
            table.columns.map((column) => row[column]),
          )) > 0;
      changedRows += isNew ? 1 : 0;
      if (isNew && feed.table === "finance_entries") await notePayment(transaction, row);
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
}

// Brings one feed up to date. What a page brought is kept even if a later page fails.
const pullFeed = (reading: Reading, feed: Feed): Promise<PullResult> => askFor(reading, feed, (page) => writePage(reading, feed, page));

// Asks for one feed in the same way, and keeps what comes in hand: it is on the
// phone once `write` has put it there. False when the database is no longer
// this person's. What is never written is asked for again the next time.
type Held = { asked: PullResult; write: () => Promise<boolean> };
const holdFeed = (reading: Reading, feed: Feed): Promise<Held> => holdTogether(reading, [feed]);

// How many requests in all such feeds are asked with, before a phone goes on with what it has.
const mostAsked = 12;

// Asks for some feeds whose rows say something only together: that an animal was sold,
// for how much, and what its buyer paid. Each is read at a moment of its own. Another
// phone can write in between, and this one would then hold a price of before beside a
// payment of after: a debt that the farm never had. So a feed is asked for once more as
// long as another one has brought something new since. When it says the same as before, it
// said so all the while. Once there is a moment at which all of them said what is in
// hand, that is how the farm stood then (`isWhole`).
async function holdTogether(reading: Reading, feeds: readonly Feed[]): Promise<Held & { isWhole: boolean }> {
  const { database, userId } = reading;
  // `since` and `until`: from which asking to which one a feed said what is in hand of it. What the phone has is of before the first.
  const held = feeds.map((feed) => ({ feed, pages: [] as Page[], place: null as string | null, seen: new Map<string, unknown>(), since: 0, until: 0 }));
  // One that said what is in hand of it before another one said something new: it may say something else since.
  const next = () => held.find(({ until }) => until < Math.max(1, ...held.map(({ since }) => since)));
  let asked: PullResult = { ok: true };
  for (let asking = 1, one = next(); one && asked.ok && asking <= mostAsked; asking += 1, one = next()) {
    const { feed, pages, seen } = one;
    const place = one.place;
    let last = place;
    let isNew = false;
    asked = await askFor(
      reading,
      feed,
      async ({ rows, lastPlace }) => {
        const more = rows.filter((row) => seen.get(String(row[feed.orderedBy])) !== row.updated_at);
        for (const row of more) seen.set(String(row[feed.orderedBy]), row.updated_at);
        pages.push({ rows: more, lastPlace });
        last = lastPlace?.updatedAt ?? last;
        isNew ||= held.length > 1 && more.length > 0 && (await bringNews(database, feed, more));
        // Nothing more is asked for someone who has signed out in the meantime.
        return belongsTo(database, userId);
      },
      place,
    );
    Object.assign(one, { place: last, since: isNew ? asking : one.since, until: asking });
  }
  const write = async () => {
    // What says something of another row is there before that row: nobody is shown to owe what they paid.
    for (const { feed, pages } of held.toReversed()) {
      for (const page of pages) {
        if (!(await writePage(reading, feed, page))) {
          return false;
        }
      }
    }
    return true;
  };
  return { asked, write, isWhole: !next() };
}

// Whether the phone lacks one of these rows, or has another version of it, among those that have a part in the others (see `together`).
const bringNews = async (database: LocalDatabase, { table, orderedBy, together }: Feed, rows: readonly ServerRow[]): Promise<boolean> =>
  together !== undefined &&
  (await database.first(
    `select 1 as found from json_each(?) given left join ${table} here on here.${orderedBy} = json_extract(given.value, '$[0]')
     where here.updated_at is not json_extract(given.value, '$[1]') and (json_extract(given.value, '$[2]') is not null or here.${together} is not null) limit 1`,
    [JSON.stringify(rows.map((row) => [row[orderedBy], row.updated_at, row[together]]))],
  )) !== null;

// A farm this person belongs to, and whether they are its owner.
type MyFarm = { id: string; isOwner: boolean };

// The farms this person belongs to today, the oldest membership first. A farm
// they have just made on this phone is one of them: its membership was written
// with it, ahead of the server.
async function farmsOf(calls: DatabaseCalls, userId: string): Promise<MyFarm[]> {
  const memberships = await calls.all<{ farm_id: string; role: string }>(
    "select farm_id, role from farm_members where user_id = ? and deleted_at is null order by created_at, farm_id",
    [userId],
  );
  return memberships.map((membership) => ({ id: membership.farm_id, isOwner: membership.role === "owner" }));
}

// Removes from the phone the farms this person no longer belongs to: their
// rows and the places kept in their feeds, so that a farm joined again later
// is read from its first row. What only an owner may have goes the same way
// for the farms this person does not own: a phone never holds the money of a
// farm for someone who is a worker there. Gives the farms that stay, or null
// when the database has changed hands.
//
// Which farms stay is read in the same piece of work that removes the others:
// a farm made on this phone in between would be taken for one of the others.
async function keepMyFarmsOnly(database: LocalDatabase, userId: string): Promise<MyFarm[] | null> {
  return database.inOneTransaction(async (transaction) => {
    if (!(await belongsTo(transaction, userId))) {
      return null;
    }
    const farms = await farmsOf(transaction, userId);
    const emptied: string[] = [];
    for (const feed of farmFeeds) {
      const kept = farms.filter((farm) => farm.isOwner || !feed.ownerOnly).map((farm) => farm.id);
      const notKept = kept.length > 0 ? `not in (${kept.map(() => "?").join(", ")})` : "is not null";
      const removed = await transaction.run(
        `delete from ${feed.table} where ${feed.scopeColumn} ${notKept}${feed.ownRows ? ` and ${feed.ownRows} <> ?` : ""}`,
        feed.ownRows ? [...kept, userId] : kept,
      );
      await transaction.run(`delete from sync_attempts where table_name = ? and farm_id ${notKept}`, [feed.table, ...kept]);
      if (removed > 0) {
        emptied.push(feed.table);
      }
      await transaction.run(`delete from sync_cursors where table_name = ? and scope_column = ? and scope_value ${notKept}`, [
        feed.table,
        feed.scopeColumn,
        ...kept,
      ]);
    }
    // A picture taken for an animal of a farm that is left waits for nothing any more.
    const pictures = farms.length > 0 ? `not in (${farms.map(() => "?").join(", ")})` : "is not null";
    if (
      (await transaction.run(
        `delete from pending_photo_uploads where farm_id ${pictures}`,
        farms.map((farm) => farm.id),
      )) > 0
    ) {
      emptied.push("pending_photo_uploads");
    }
    await transaction.run("delete from task_checks where not exists(select 1 from farm_task_animals a where a.id=task_checks.item_id)");
    if (emptied.length > 0) {
      transaction.changed(emptied);
    }
    return farms;
  });
}

// The entries of one feed, with what belongs to them.
//
// What the screens say of an entry is worked out from the rows that belong to
// it (see FarmFeed): a supply without its purchases is "out of stock", an
// animal without its care may be sold, a checklist without its animals is done
// in one press. The tables come one after the other. A slow connection leaves
// seconds in between, or drops there, and what the screens then say stays
// until the next time. So an entry is put on the phone last, once all that
// belongs to it is there. It is asked for first all the same: another phone
// sends an entry and then what belongs to it, and one that was sent in between
// would come alone if the entries were asked for last.
//
// Some parts say nothing without each other (`together`): they are kept back too, and
// put on the phone right before their entries. So a sale is never here without what
// was paid of it, wherever the connection drops.
async function pullEntries(reading: Reading, feed: Feed, parts: readonly Feed[]): Promise<PullResult> {
  if (parts.length === 0) {
    return pullFeed(reading, feed);
  }
  const entries = await holdTogether(reading, [feed, ...parts.filter((part) => part.together)]);
  if (!entries.asked.ok) {
    return entries.asked;
  }
  for (const part of parts.filter((one) => !one.together)) {
    const pulled = await pullFeed(reading, part);
    if (!pulled.ok) {
      return pulled;
    }
  }
  if (!(await entries.write())) {
    return stopped;
  }
  if (entries.isWhole && parts.some((part) => part.table === "finance_entries")) {
    await paymentsAreChecked(reading.database, feed.scope.value);
  }
  return { ok: true };
}

// One farm, brought up to date.
//
// The farm itself opens the app, which would show no animals and nothing to do
// for as long as they are on their way. So it is put on the phone last too.
// But nobody is kept out of their farm by a bad connection: once it has taken
// `longestWait`, or has dropped, the app opens on what has come, and the
// screens say that some of the farm is missing (see isWhole in farm-records.ts).
async function pullFarm(reading: Reading, farm: MyFarm): Promise<PullResult> {
  const [itself, ...feeds] = feedsOfFarm(farm.id, farm.isOwner);
  const held = await holdFeed(reading, itself);
  const pulled = held.asked.ok ? await pullWhatItHas(reading, farm.id, feeds, held.write) : held.asked;
  return (await held.write()) ? pulled : stopped;
}

async function pullWhatItHas(reading: Reading, farmId: string, feeds: readonly Feed[], open: () => Promise<boolean>): Promise<PullResult> {
  const longestWait = reading.options.longestWait ?? usualLongestWait;
  const began = Date.now();
  for (const feed of feeds) {
    if (feed.of) {
      // Read with the entries it belongs to.
      continue;
    }
    const parts = feeds.filter((part) => part.of === feed.table);
    const pulled = await pullEntries(reading, feed, parts);
    if (!pulled.ok) {
      return pulled;
    }
    if (Date.now() - began >= longestWait) {
      await open();
    }
  }
  // Someone can tick an animal after the care was read here and before the
  // checklists were. Its line has then arrived without the care it names, and
  // without the day until which the animal is not to be sold: read it now.
  const care = feeds.find((feed) => feed.table === "sheep_health_records");
  return care && (await missesCare(reading.database, farmId)) ? pullFeed(reading, care) : { ok: true };
}

// Everything this account may see, brought up to date: its memberships first,
// which say which farms to ask for, then each farm.
//
// The database must already be this account's (see pullAccount): if it is not,
// or no longer is, nothing is written and the answer is "stopped".
export async function pullClaimed(database: LocalDatabase, fetchPage: FetchPage, userId: string, options: PullOptions = {}): Promise<PullResult> {
  const reading: Reading = { database, fetchPage, userId, options };
  const memberships = await pullFeed(reading, membershipsOf(userId));
  if (!memberships.ok) {
    return memberships;
  }
  const farms = await keepMyFarmsOnly(database, userId);
  if (!farms) {
    return stopped;
  }
  for (const farm of farms) {
    const pulled = await pullFarm(reading, farm);
    if (!pulled.ok) {
      return pulled;
    }
  }
  return { ok: true };
}

// Whether a checklist of the farm names care that this phone does not have.
const missesCare = async (database: LocalDatabase, farmId: string) =>
  (await database.first(
    `select 1 from farm_task_animals a where a.farm_id = ? and a.health_record_id is not null and a.deleted_at is null
     and not exists (select 1 from sheep_health_records h where h.id = a.health_record_id) limit 1`,
    [farmId],
  )) !== null;

// The same, on a phone that may hold another account's data: the database is
// made this account's first.
export async function pullAccount(database: LocalDatabase, fetchPage: FetchPage, userId: string, options: PullOptions = {}): Promise<PullResult> {
  await claimFor(database, userId);
  return pullClaimed(database, fetchPage, userId, options);
}
