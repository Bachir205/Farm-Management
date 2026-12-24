// The records of a farm as the server holds them and as a phone does, for the
// tests that compare the two after people worked at the same time.
import assert from "node:assert/strict";

import { countWaiting } from "../../src/lib/sync/local-changes.ts";
import { syncedTables } from "../../src/lib/sync/tables.ts";

export const tables = Object.keys(syncedTables);
// What a worker's phone never holds.
const ownersOnly = ["sheep_prices", "feed_purchase_costs"];

export const keyOf = (table, row) => syncedTables[table].key.map((column) => row[column]).join(" ");

// Every row of these farms, read by the administrator and written as the API writes it.
const listOf = (query) => `(select coalesce(json_agg(found), '[]'::json) from (${query}) found)`;
export async function heldByTheServer(server, ...farmIds) {
  const theirs = farmIds.map((id) => `'${id}'`).join(", ");
  const lists = tables.map((table) => {
    const { columns, key } = syncedTables[table];
    const farmColumn = table === "farms" ? "id" : "farm_id";
    return `${listOf(`select ${columns.join(", ")} from public.${table} where ${farmColumn} in (${theirs}) order by ${key.join(", ")}`)} as ${table}`;
  });
  const { rows } = await server.query(`select ${lists.join(", ")}`);
  return rows[0];
}

// Every row on a phone. What the server refused of them stands apart.
export async function heldByThePhone(db) {
  const held = {};
  const refused = [];
  for (const table of tables) {
    const { columns, key } = syncedTables[table];
    held[table] = [];
    for (const { local_state, local_error, ...row } of await db.all(
      `select ${columns.join(", ")}, local_state, local_error from ${table} order by ${key.join(", ")}`,
    )) {
      if (local_state === "refused") refused.push({ table, code: JSON.parse(local_error).code, ...row });
      else held[table].push(row);
    }
  }
  return { held, refused };
}

// Checks that nothing waits on a phone, and that it shows what the server holds
// (`there`: the farms of its person), but for what was refused. Gives what was.
export async function assertInStep(phone, there) {
  const { held, refused } = await heldByThePhone(phone.db);
  assert.equal((await countWaiting(phone.db, phone.user)).waiting, 0, `what waits on phone ${phone.letter}`);
  for (const table of tables) {
    const known = new Set(refused.filter((row) => row.table === table).map((row) => keyOf(table, row)));
    const theirs = phone.isOwner || !ownersOnly.includes(table) ? there[table] : [];
    assert.deepEqual(
      held[table],
      theirs.filter((row) => !known.has(keyOf(table, row))),
      `${table} on phone ${phone.letter}`,
    );
  }
  return refused;
}
