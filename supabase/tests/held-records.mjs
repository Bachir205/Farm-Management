// The records of a farm as the server holds them and as a phone does, for the
// tests that compare the two after people worked at the same time.
import assert from "node:assert/strict";

import { countWaiting } from "../../src/lib/sync/local-changes.ts";
import { syncedTables, toServer } from "../../src/lib/sync/tables.ts";

export const tables = Object.keys(syncedTables);
// What a worker's phone never holds.
const ownersOnly = ["sheep_prices", "feed_purchase_costs", "finance_entries"];
// What each person has for themselves: what they want to be told, and what they were told.
const personal = ["notification_preferences", "notifications"];
const isFor = (phone, table) => (row) => !personal.includes(table) || row.user_id === phone.user;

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

// Every row on a phone, as the server writes one. What the server refused of them stands apart.
export async function heldByThePhone(db) {
  const held = {};
  const refused = [];
  for (const table of tables) {
    const { columns, key } = syncedTables[table];
    held[table] = [];
    for (const { local_state, local_error, ...found } of await db.all(
      `select ${columns.join(", ")}, local_state, local_error from ${table} order by ${key.join(", ")}`,
    )) {
      const row = toServer(table, found);
      if (local_state === "refused") refused.push({ table, code: JSON.parse(local_error).code, ...row });
      else held[table].push(row);
    }
  }
  return { held, refused };
}

// The amounts that wait on a phone behind what they were paid for: a new row that
// the farm has refused. They are sent once it is put right, and leave the phone
// with it when it is given up. Their person is told of that refusal.
const paidFor = { sheep: "sheep_id", sheep_health_records: "health_record_id", upkeep_records: "upkeep_record_id", upkeep_items: "upkeep_item_id" };
export const heldBackOn = (db) =>
  db.all(
    `select f.* from finance_entries f where f.local_state = 'pending' and (${Object.entries(paidFor)
      .map(([table, column]) => `exists (select 1 from ${table} p where p.id = f.${column} and p.updated_at is null and p.local_state = 'refused')`)
      .join(" or ")})`,
  );

// Checks that nothing else waits on a phone, and that it shows what the server
// holds (`there`: the farms of its person), but for what was refused. Gives what was.
export async function assertInStep(phone, there) {
  const { held, refused } = await heldByThePhone(phone.db);
  const heldBack = await heldBackOn(phone.db);
  assert.equal((await countWaiting(phone.db, phone.user)).waiting, heldBack.length, `what waits on phone ${phone.letter}`);
  const apart = [...refused, ...heldBack.map((row) => ({ table: "finance_entries", ...row }))];
  for (const table of tables) {
    const known = new Set(apart.filter((row) => row.table === table).map((row) => keyOf(table, row)));
    const theirs = phone.isOwner || !ownersOnly.includes(table) ? there[table].filter(isFor(phone, table)) : [];
    assert.deepEqual(
      held[table].filter((row) => !known.has(keyOf(table, row))),
      theirs.filter((row) => !known.has(keyOf(table, row))),
      `${table} on phone ${phone.letter}`,
    );
  }
  return refused;
}
