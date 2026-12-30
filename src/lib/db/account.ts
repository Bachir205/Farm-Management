// The phone's database holds the data of one account at a time. This file
// says whose, and empties the database when it changes hands: what an owner's
// phone holds (prices, later) must never be found by a worker who signs in on
// it next.
import type { DatabaseCalls, LocalDatabase } from "./local-database";

// The row of local_meta that names the account.
const accountKey = "account";

// Whose data the database holds. Null when it is nobody's.
export async function accountOn(calls: DatabaseCalls): Promise<string | null> {
  return (await calls.first<{ value: string }>("select value from local_meta where key = ?", [accountKey]))?.value ?? null;
}

// True while the data in the database is this account's.
export const belongsTo = async (calls: DatabaseCalls, userId: string): Promise<boolean> => (await accountOn(calls)) === userId;

// Check the account on this connection, not the role captured when a form
// opened. A person can own one farm and work on the next.
export async function ownsFarm(calls: DatabaseCalls, farmId: string) {
  return (
    (await calls.first(
      `select 1 from farm_members where farm_id=? and role='owner' and deleted_at is null
    and user_id=(select value from local_meta where key=?)`,
      [farmId, accountKey],
    )) !== null
  );
}

// Removes every row of every table: a new table is covered without being
// named here. The screens that show a table that had rows are told.
export async function emptyEveryTable(transaction: DatabaseCalls) {
  const tables = await transaction.all<{ name: string }>("select name from sqlite_master where type = 'table' and name not like 'sqlite_%'");
  const emptied: string[] = [];
  for (const { name } of tables) {
    // A table name cannot be a "?" value. These come from the database itself.
    if ((await transaction.run(`delete from "${name}"`)) > 0) {
      emptied.push(name);
    }
  }
  if (emptied.length > 0) {
    transaction.changed(emptied);
  }
}

// Makes the database this account's, before anything of theirs is written.
// Data left by someone else is removed first. Calling it again for the same
// account changes nothing.
//
// Only the sync calls it, at the start of a run for whoever is signed in. A
// reading for a screen never does: it only asks `belongsTo`.
export async function claimFor(database: LocalDatabase, userId: string, canReplace?: (tx: DatabaseCalls) => Promise<boolean>): Promise<boolean> {
  return database.inOneTransaction(async (transaction) => {
    if (await belongsTo(transaction, userId)) return true;
    // The screen can check earlier, but another write may have reached the
    // phone since then. Make the last decision under the same write lock.
    if (canReplace && !(await canReplace(transaction))) return false;
    await emptyEveryTable(transaction);
    await transaction.run("insert into local_meta (key, value) values (?, ?)", [accountKey, userId]);
    transaction.changed(["local_meta"]);
    return true;
  });
}

// Removes everything the phone holds: the account signs out of it.
export async function forgetAccount(database: LocalDatabase): Promise<void> {
  await database.inOneTransaction(emptyEveryTable);
}
