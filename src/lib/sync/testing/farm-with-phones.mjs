// A farm on a real Postgres in memory with the migrations, and the phones of its people, each a
// real SQLite with the sync of the app: for the tests of what two of them do without a connection.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { countWaiting } from "../local-changes.ts";
import { syncAccount } from "../sync.ts";
import { changesFor, createFarm, join, openPhone, pagesFor } from "./phone-and-server.mjs";

// What a write of the app answers.
export const ok = async (outcome) => assert.deepEqual(await outcome, { ok: true });
export const fails = async (outcome, error) => assert.deepEqual(await outcome, { ok: false, error });
export const nothingWaits = { waiting: 0, refused: 0 };

// A farm with its owner and a worker. `phone` opens one more phone of either, up to date.
export async function farmWithPhones(server) {
  const [owner, worker] = [randomUUID(), randomUUID()];
  await server.query("insert into auth.users(id) values ($1), ($2)", [owner, worker]);
  const farm = await createFarm(server, owner, "Keur Samba");
  await join(server, owner, farm, worker, "Moussa");
  const phone = async (user = owner) => {
    const db = await openPhone();
    const calls = { sendChange: changesFor(server, user), fetchPage: pagesFor(server, user) };
    const connect = async () => assert.deepEqual(await syncAccount(db, calls, user), { ok: true });
    await connect();
    return { user, db, connect, waiting: () => countWaiting(db, user) };
  };
  // Twice each, in that order: what the second one sent is then on the first one as well.
  const inStep = async (...phones) => {
    for (const one of [...phones, ...phones]) await one.connect();
  };
  return { server, owner, worker, farm, phone, inStep };
}
