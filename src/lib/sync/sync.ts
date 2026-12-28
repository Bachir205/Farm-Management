// One whole run of the sync for an account: what was changed on this phone
// goes to the server, then what changed on the server comes to the phone.
//
// In that order, the server already has the phone's changes when the phone
// reads it: the rows it then receives are the ones it has just sent, and
// what others changed in the meantime.
//
// A run that went through leaves its moment on the phone: the answer to
// "when was this phone last in step with the server?".
import type { LocalDatabase } from "../db/local-database";

import { belongsTo, claimFor } from "../db/account.ts";
import { dropUnexpected } from "./following.ts";
import { allSent } from "./local-changes.ts";
import { pullClaimed, type FetchPage, type PullOptions, type PullResult } from "./pull.ts";
import { pushChanges, type PushResult, type SendChange } from "./push.ts";

// The two ways the sync reaches the server. The app gives Supabase
// (server-requests.ts), the tests a Postgres in memory.
export type SyncServer = { fetchPage: FetchPage; sendChange: SendChange };

export type SyncAccountResult = PushResult | PullResult;

// The row of local_meta that keeps the moment of the last run that went through.
const lastSyncKey = "last-sync";

// The tables to listen to for a moment that stays right.
export const lastSyncTables: readonly string[] = ["local_meta"];

export async function syncAccount(
  database: LocalDatabase,
  server: SyncServer,
  userId: string,
  options: PullOptions & { protectUnsent?: boolean } = {},
): Promise<SyncAccountResult> {
  // Before anything of this account is sent or written: what another account
  // left is removed. The database is made this account's here and nowhere else
  // in the run: if the account signs out on the way, the run finds the
  // database no longer its own and stops, instead of taking it back.
  if (!(await claimFor(database, userId, options.protectUnsent ? allSent : undefined))) return { ok: false, error: "stopped" };

  const pushed = await pushChanges(database, server.sendChange, userId);
  if (!pushed.ok && pushed.error !== "unknown") {
    // No connection, or the account has signed out: the reading would end the same way.
    return pushed;
  }
  // After an error of the server on one change, the rest of the phone is still brought up to date.
  const pulled = await pullClaimed(database, server.fetchPage, userId, options);
  if (!pulled.ok || !pushed.ok) {
    return pulled.ok ? pushed : pulled;
  }

  // Everything could be sent and read. A change the server refused does not
  // make the run a failed one: it waits for the person, not for a connection.
  const moment = options.now?.() ?? new Date().toISOString();
  const noted = await database.inOneTransaction(async (transaction) => {
    if (!(await belongsTo(transaction, userId))) {
      return false;
    }
    await dropUnexpected(transaction);
    await transaction.run("insert into local_meta (key, value) values (?, ?) on conflict (key) do update set value = excluded.value", [lastSyncKey, moment]);
    transaction.changed(lastSyncTables);
    return true;
  });
  // The account signed out at the very end: nothing of it goes back on the phone.
  return noted ? { ok: true } : { ok: false, error: "stopped" };
}

// When the last run that went through ended, by the phone's clock, as the
// text of a moment ("2026-12-13T14:32:05.120Z"). Null as long as this account
// has had none on this phone. It goes with the rest when the account signs
// out, and another account never reads it.
export async function lastSyncOf(database: LocalDatabase, userId: string): Promise<string | null> {
  return database.inOneTransaction(async (transaction) => {
    if (!(await belongsTo(transaction, userId))) {
      return null;
    }
    const kept = await transaction.first<{ value: string }>("select value from local_meta where key = ?", [lastSyncKey]);
    return kept?.value ?? null;
  });
}
