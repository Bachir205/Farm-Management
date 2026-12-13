// Brings the phone's database to the version this app needs (see schema.ts).
import type { DatabaseCalls, LocalDatabase } from "./local-database";

// The database on this phone was written by a newer version of the app. This
// one does not know its tables: it must leave them alone, and cannot start.
export class NewerDatabaseError extends Error {
  // The version found on the phone.
  found: number;
  // The last version this app knows.
  known: number;

  constructor(found: number, known: number) {
    super(`The database is at version ${found}, and this app only knows version ${known}.`);
    this.name = "NewerDatabaseError";
    this.found = found;
    this.known = known;
  }
}

// SQLite keeps one number of the app's choice in the file: 0 in a new one.
export async function readSchemaVersion(database: DatabaseCalls): Promise<number> {
  const row = await database.first<{ user_version: number }>("pragma user_version");
  if (!row || !Number.isInteger(row.user_version) || row.user_version < 0) {
    throw new Error("The database did not give its version.");
  }
  return row.user_version;
}

// Runs the steps this database has not run yet, in order: step 1 makes version
// 1 out of an empty file, step 2 makes version 2 out of version 1, and so on.
//
// The steps and the new version number are written together or not at all. A
// step that fails leaves the database exactly as it was, at a version that an
// earlier release of the app still understands.
export async function migrate(database: LocalDatabase, steps: readonly string[]): Promise<{ from: number; to: number }> {
  const known = steps.length;

  return database.inOneTransaction(async (transaction) => {
    const found = await readSchemaVersion(transaction);
    if (found > known) {
      throw new NewerDatabaseError(found, known);
    }
    if (found === known) {
      return { from: found, to: known };
    }
    for (const step of steps.slice(found)) {
      await transaction.exec(step);
    }
    // A pragma takes no "?" value. `known` is a count made here, never a text
    // from outside.
    await transaction.exec(`pragma user_version = ${known}`);
    return { from: found, to: known };
  });
}
