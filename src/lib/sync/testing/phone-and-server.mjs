// For the tests of the sync: a phone (a real SQLite, Node's own) and a server
// (a real Postgres in memory, with the migrations and their rules), and the
// two ways the sync reaches that server, answered the way the API answers.
import assert from "node:assert/strict";

import { asUser, createDatabase, listMigrationFiles, projectDefaults } from "../../../../supabase/tests/server-database.mjs";
import { createLocalDatabase } from "../../db/local-database.ts";
import { migrate } from "../../db/migrate.ts";
import { localSchema } from "../../db/schema.ts";
import { openNodeDatabase } from "../../db/testing/node-sqlite.mjs";
import { answerOfFailure } from "../push.ts";
import { checkPayload } from "../task-checks.ts";
import { syncedTables, toServer } from "../tables.ts";

// --- The phone -----------------------------------------------------------------------
export async function openPhone() {
  const { driver } = openNodeDatabase();
  const database = createLocalDatabase(driver);
  await migrate(database, localSchema);
  return database;
}

// The rows of a table as the server gave them, without the phone's own columns.
export async function phoneRows(database, table) {
  const { columns, key } = syncedTables[table];
  return database.all(`select ${columns.join(", ")} from ${table} order by ${key.join(", ")}`);
}

export const phoneFeeds = async (database) =>
  (await database.all("select table_name, scope_column, scope_value from sync_cursors order by 1, 2, 3")).map(
    (feed) => `${feed.table_name} where ${feed.scope_column} = ${feed.scope_value}`,
  );

// Counts how many times the screens that show a table are told to read it again.
export function listenTo(database, tables) {
  const heard = Object.fromEntries(tables.map((table) => [table, 0]));
  for (const table of tables) {
    database.onChange([table], () => {
      heard[table] += 1;
    });
  }
  return heard;
}

// --- The server ----------------------------------------------------------------------
export const newServer = () => createDatabase(listMigrationFiles(), projectDefaults.current);

// The same rows read on the server by its administrator, as the API writes
// them: every moment as text, to the millionth of a second. A yes or a no is a
// number, as the phone keeps it.
export async function serverRows(server, table, where = "true") {
  const { columns, key, booleans = [] } = syncedTables[table];
  const answer = await server.query(
    `select coalesce(json_agg(found), '[]'::json) as rows
     from (select ${columns.join(", ")} from public.${table} where ${where} order by ${key.join(", ")}) found`,
  );
  const asKept = (value) => (value === null ? null : Number(value));
  return answer.rows[0].rows.map((row) => ({ ...row, ...Object.fromEntries(booleans.map((column) => [column, asKept(row[column])])) }));
}

export async function done(outcome) {
  assert.ok(outcome.ok, outcome.error);
  return outcome.result;
}

export async function createFarm(server, ownerId, name) {
  const created = await done(await asUser(server, ownerId, () => server.query("insert into public.farms (name) values ($1) returning id", [name])));
  return created.rows[0].id;
}

// The owner makes a code for someone, who joins with it.
export async function join(server, ownerId, farmId, userId, memberName) {
  const invited = await done(
    await asUser(server, ownerId, () =>
      server.query("insert into public.farm_invites (farm_id, member_name) values ($1, $2) returning code", [farmId, memberName]),
    ),
  );
  await done(await asUser(server, userId, () => server.query("select public.accept_farm_invite($1)", [invited.rows[0].code])));
}

export const removeMember = async (server, ownerId, farmId, userId) =>
  done(
    await asUser(server, ownerId, () =>
      server.query("update public.farm_members set deleted_at = now() where farm_id = $1 and user_id = $2", [farmId, userId]),
    ),
  );

// A row written on another phone, as the API takes it from that person: under
// the rules of the server. Gives the row's own id.
async function addRowElsewhere(server, userId, table, values, idColumn = "id") {
  const columns = Object.keys(values);
  const added = await done(
    await asUser(server, userId, () =>
      server.query(
        `insert into public.${table} (${columns.join(", ")}) values (${columns.map((_, index) => `$${index + 1}`).join(", ")}) returning ${idColumn} as id`,
        Object.values(values),
      ),
    ),
  );
  return added.rows[0].id;
}

// An animal of the farm, entered by one of its people.
export const addSheep = (server, userId, farmId, values) => addRowElsewhere(server, userId, "sheep", { sex: "female", ...values, farm_id: farmId });

// A weight noted for it.
export const addWeight = (server, userId, farmId, sheepId, values) =>
  addRowElsewhere(server, userId, "sheep_weight_records", { ...values, farm_id: farmId, sheep_id: sheepId });

// What it cost and was sold for, which only the owner of the farm may write.
export async function setPrices(server, ownerId, farmId, sheepId, values) {
  const sale =
    values.sale_price != null
      ? (await done(await asUser(server, ownerId, () => server.query("select sale_id from public.sheep where id=$1 and farm_id=$2", [sheepId, farmId]))))
          .rows[0]
      : {};
  return addRowElsewhere(server, ownerId, "sheep_prices", { ...sale, ...values, farm_id: farmId, sheep_id: sheepId }, "sheep_id");
}

// A kind of feed of the farm, entered by one of its people.
export const addFeedItem = (server, userId, farmId, values) => addRowElsewhere(server, userId, "feed_items", { unit: "kg", ...values, farm_id: farmId });

// A purchase of it, or what was given to the animals on a day. What is noted on that very day goes
// with its moment, as the app sends it (see stock-counts.ts).
export const addFeedMovement = (server, userId, farmId, feedItemId, values) => {
  const now = new Date().toISOString();
  const moment = values.recorded_on === now.slice(0, 10) ? { happened_at: now } : {};
  return addRowElsewhere(server, userId, "feed_movements", { kind: "usage", ...moment, ...values, farm_id: farmId, feed_item_id: feedItemId });
};

// A round of the farm, with its lines as [feed, quantity], in the order in which they are given.
export async function addFeedRound(server, userId, farmId, values, lines) {
  const round = await addRowElsewhere(server, userId, "feed_rounds", { name: "Morning round", ...values, farm_id: farmId });
  for (const [place, [feed, quantity]] of lines.entries()) {
    await addRowElsewhere(server, userId, "feed_round_items", { farm_id: farmId, round_id: round, feed_item_id: feed, quantity, place });
  }
  return round;
}

// A health event of an animal: a vaccination unless said otherwise, entered by one of the farm's people.
export const addHealthRecord = (server, userId, farmId, sheepId, values) =>
  addRowElsewhere(server, userId, "sheep_health_records", { kind: "vaccination", title: "PPR", ...values, farm_id: farmId, sheep_id: sheepId });

// A mating of a ewe of the farm, expected to lamb 150 days later unless said otherwise, entered by one of the farm's people.
export const addMating = (server, userId, farmId, eweId, values) =>
  addRowElsewhere(server, userId, "sheep_matings", { mated_on: "2026-07-15", expected_lambing_on: "2026-12-12", ...values, farm_id: farmId, ewe_id: eweId });

// A task of the farm, due today unless said otherwise, entered by one of its people.
export const addTask = (server, userId, farmId, values) =>
  addRowElsewhere(server, userId, "farm_tasks", { title: "Clean the barn", kind: "cleaning", due_on: "2026-12-15", ...values, farm_id: farmId });

// An animal of a task, to be ticked.
export const addTaskAnimal = (server, userId, farmId, taskId, sheepId, values = {}) =>
  addRowElsewhere(server, userId, "farm_task_animals", { ...values, farm_id: farmId, task_id: taskId, sheep_id: sheepId });

// Something the farm looks after again and again, a cleaning every 14 days unless said otherwise, entered by one of its people.
export const addUpkeep = (server, userId, farmId, values) =>
  addRowElsewhere(server, userId, "upkeep_items", {
    kind: "cleaning",
    name: "Shelter A",
    every_days: 14,
    first_due_on: "2026-12-15",
    ...values,
    farm_id: farmId,
  });

// What was done of it, or what broke, on a day.
export const addUpkeepRecord = (server, userId, farmId, itemId, values) =>
  addRowElsewhere(server, userId, "upkeep_records", { kind: "done", ...values, farm_id: farmId, item_id: itemId });

// A washing of the sheep, all of them and every 14 days unless said otherwise.
export const addWashing = (server, userId, farmId, values) => {
  const group = values.flock_group ?? "all";
  return addUpkeep(server, userId, farmId, { kind: "washing", name: group, species: "sheep", flock_group: group, ...values });
};

// A sheep picked for it.
export const pickForWashing = (server, userId, farmId, itemId, sheepId, values = {}) =>
  addRowElsewhere(server, userId, "upkeep_item_animals", { ...values, farm_id: farmId, item_id: itemId, sheep_id: sheepId });

// A sheep that was washed: for a washing when its id is among the values, or by itself.
export const addWash = (server, userId, farmId, sheepId, values = {}) =>
  addRowElsewhere(server, userId, "sheep_washes", { washed_on: "2026-12-15", ...values, farm_id: farmId, sheep_id: sheepId });

// What a purchase cost, which only the owner of the farm may write.
export const setFeedCost = (server, ownerId, farmId, movementId, totalCost) =>
  addRowElsewhere(server, ownerId, "feed_purchase_costs", { total_cost: totalCost, farm_id: farmId, movement_id: movementId }, "movement_id");

// Answers a page the way the API does: as the signed-in user, with what the
// rules of the server let that user read, in the order asked for, and with
// every moment written by Postgres itself.
export function pagesFor(server, userId) {
  return async ({ feed, columns, start, limit }) => {
    const values = [feed.scope.value];
    let where = `${feed.scope.column} = $1`;
    if (start.from === "moment") {
      values.push(start.updatedAt);
      where += " and updated_at >= $2::timestamptz";
    }
    if (start.from === "row") {
      values.push(start.updatedAt, start.id);
      where += ` and (updated_at, ${feed.orderedBy}) > ($2::timestamptz, $3::uuid)`;
    }
    const answer = await asUser(server, userId, () =>
      server.query(
        `select coalesce(json_agg(page), '[]'::json) as rows
         from (select ${columns.join(", ")} from public.${feed.table} where ${where} order by updated_at, ${feed.orderedBy} limit ${limit}) page`,
        values,
      ),
    );
    return answer.ok ? { ok: true, rows: answer.result.rows[0].rows } : { ok: false, error: "unknown" };
  };
}

// The status the API gives an error of the database, for a signed-in user
// (PostgREST, "HTTP status codes" of its error reference). The checks against
// the hosted project see the real ones.
function statusOfDatabaseError(code = "") {
  if (code === "23503" || code === "23505") {
    return 409;
  }
  if (code === "42501") {
    return 403;
  }
  if (code === "42883" || code === "42P01") {
    return 404;
  }
  if (["08", "53"].includes(code.slice(0, 2))) {
    return 503;
  }
  if (["25", "2D", "38", "39", "3B", "40", "54", "55", "57", "58", "F0", "HV", "XX"].includes(code.slice(0, 2)) || code === "42P17") {
    return 500;
  }
  return code.startsWith("P0") && code !== "P0001" ? 500 : 400;
}

// Takes one request of the push the way the API does: one statement as the
// signed-in user, under the rules of the server, answered with the rows it
// wrote or found.
//   change  an update of the columns that were sent and no other
//   add     an insert of the columns that were sent, which writes nothing when
//           a row with this key is already there
//   read    the row with this key, if this user may read it
export function changesFor(server, userId) {
  return async ({ action, table, key, values: written, columns, version, check }) => {
    const values = toServer(table, written);
    if (check) {
      const answer = await asUser(server, userId, () => server.query("select public.apply_task_check($1::jsonb) as item", [checkPayload(check)]));
      return answer.ok
        ? { ok: true, rows: [answer.result.rows[0].item] }
        : answerOfFailure(statusOfDatabaseError(answer.code), { code: answer.code, message: answer.error });
    }
    const sent = Object.keys(values);
    const keyColumns = Object.keys(key);
    const numbered = (names, first = 1) => names.map((_, index) => `$${first + index}`);
    const whereKey = (first) => keyColumns.map((column, index) => `${column} = $${first + index}`).join(" and ");

    let statement;
    let given;
    if (action === "add") {
      statement = `insert into public.${table} (${sent.join(", ")}) values (${numbered(sent).join(", ")})
                   on conflict (${keyColumns.join(", ")}) do nothing returning ${columns.join(", ")}`;
      given = sent.map((column) => values[column]);
    } else if (action === "read") {
      statement = `select ${columns.join(", ")} from public.${table} where ${whereKey(1)}`;
      given = keyColumns.map((column) => key[column]);
    } else if (action === "change") {
      statement = `update public.${table} set ${sent.map((column, index) => `${column} = $${index + 1}`).join(", ")}
                   where ${whereKey(sent.length + 1)} returning ${columns.join(", ")}`;
      given = [...sent.map((column) => values[column]), ...keyColumns.map((column) => key[column])];
      if (version) {
        given.push(version);
        statement = statement.replace(" returning ", ` and updated_at = $${given.length}::timestamptz returning `);
      }
    } else {
      throw new Error(`a request of the push that this server does not know: ${action}`);
    }
    const answer = await asUser(server, userId, () =>
      server.query(
        `with rows_of_the_answer as (${statement}) select coalesce(json_agg(rows_of_the_answer), '[]'::json) as rows from rows_of_the_answer`,
        given,
      ),
    );
    return answer.ok
      ? { ok: true, rows: answer.result.rows[0].rows }
      : answerOfFailure(statusOfDatabaseError(answer.code), { code: answer.code, message: answer.error });
  };
}

// Notes every request made with a function, and can answer some of them in
// place of the server.
export function watched(call) {
  const requests = [];
  let instead = null;
  return {
    requests,
    // `rule(request, number)` gives the answer to give, or nothing to let the request through.
    answerInstead(rule) {
      instead = rule;
    },
    async call(request) {
      requests.push(request);
      const answer = await instead?.(request, requests.length);
      return answer ?? call(request);
    },
  };
}
