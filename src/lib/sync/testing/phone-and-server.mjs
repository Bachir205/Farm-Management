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
import { syncedTables } from "../tables.ts";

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
// them: every moment as text, to the millionth of a second.
export async function serverRows(server, table, where = "true") {
  const { columns, key } = syncedTables[table];
  const answer = await server.query(
    `select coalesce(json_agg(found), '[]'::json) as rows
     from (select ${columns.join(", ")} from public.${table} where ${where} order by ${key.join(", ")}) found`,
  );
  return answer.rows[0].rows;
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

// Takes a change the way the API does: one update as the signed-in user, of
// the columns that were sent and no other, under the rules of the server, and
// answered with the rows it changed.
export function changesFor(server, userId) {
  return async ({ table, key, values, columns }) => {
    const changed = Object.keys(values);
    const keyColumns = Object.keys(key);
    const answer = await asUser(server, userId, () =>
      server.query(
        `with written as (
           update public.${table} set ${changed.map((column, index) => `${column} = $${index + 1}`).join(", ")}
           where ${keyColumns.map((column, index) => `${column} = $${changed.length + index + 1}`).join(" and ")}
           returning ${columns.join(", ")}
         )
         select coalesce(json_agg(written), '[]'::json) as rows from written`,
        [...changed.map((column) => values[column]), ...keyColumns.map((column) => key[column])],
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
