// One whole run of the sync for an account: what was changed on this phone
// goes to the server, then what changed on the server comes to the phone.
//
// In that order, the server already has the phone's changes when the phone
// reads it: the rows it then receives are the ones it has just sent, and
// what others changed in the meantime.
import type { LocalDatabase } from "../db/local-database";

import { claimFor } from "../db/account.ts";
import { pullClaimed, type FetchPage, type PullOptions, type PullResult } from "./pull.ts";
import { pushChanges, type PushResult, type SendChange } from "./push.ts";

// The two ways the sync reaches the server. The app gives Supabase
// (server-requests.ts), the tests a Postgres in memory.
export type SyncServer = { fetchPage: FetchPage; sendChange: SendChange };

export type SyncAccountResult = PushResult | PullResult;

export async function syncAccount(
  database: LocalDatabase,
  server: SyncServer,
  userId: string,
  options: PullOptions = {},
): Promise<SyncAccountResult> {
  // Before anything of this account is sent or written: what another account
  // left is removed. The database is made this account's here and nowhere else
  // in the run: if the account signs out on the way, the run finds the
  // database no longer its own and stops, instead of taking it back.
  await claimFor(database, userId);

  const pushed = await pushChanges(database, server.sendChange, userId);
  if (!pushed.ok && pushed.error !== "unknown") {
    // No connection, or the account has signed out: the reading would end the same way.
    return pushed;
  }
  // After an error of the server on one change, the rest of the phone is still brought up to date.
  const pulled = await pullClaimed(database, server.fetchPage, userId, options);
  return pulled.ok ? pushed : pulled;
}
