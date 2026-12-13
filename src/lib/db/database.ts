// The phone's database: one SQLite file, opened once and brought to the
// version this app needs before anything reads it.
import { openDatabaseAsync, type SQLiteDatabase } from "expo-sqlite";
import { Platform } from "react-native";

import { createLocalDatabase, type DatabaseDriver, type LocalDatabase } from "./local-database";
import { migrate } from "./migrate";
import { localSchema } from "./schema";

// Never rename it: the data of a phone that has the app would stay behind in
// the old file.
const fileName = "farm.db";

// A browser keeps the database in files that one page at a time can hold, and
// the page that was just left (the same one before a reload) still holds them
// for a moment. There the opening is tried again for a few seconds before it
// counts as failed. A phone does not wait: a failure there is a real one.
const waitsInABrowser = [150, 300, 600, 1000, 1500, 2000];

async function connect(): Promise<SQLiteDatabase> {
  for (const wait of Platform.OS === "web" ? waitsInABrowser : []) {
    try {
      return await openDatabaseAsync(fileName);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  return openDatabaseAsync(fileName);
}

function driverOf(connection: SQLiteDatabase): DatabaseDriver {
  return {
    exec: (sql) => connection.execAsync(sql),
    run: async (sql, values) => (await connection.runAsync(sql, values)).changes,
    all: (sql, values) => connection.getAllAsync<unknown>(sql, values),
  };
}

async function open(): Promise<LocalDatabase> {
  const connection = await connect();
  try {
    // With a write-ahead log a change is saved with fewer writes to the disk.
    // It is a setting of the file, to give outside any transaction. A browser
    // does not have this mode and keeps its own: that is not an error.
    await connection.execAsync("pragma journal_mode = wal");
    const database = createLocalDatabase(driverOf(connection));
    await migrate(database, localSchema);
    return database;
  } catch (error) {
    // Closed, so that the next try starts from a new connection.
    await connection.closeAsync().catch(() => undefined);
    throw error;
  }
}

let opening: Promise<LocalDatabase> | null = null;

// Opens the database, or gives the one that is already open: the app has one
// connection. After a failure the next call tries again.
export function openLocalDatabase(): Promise<LocalDatabase> {
  opening ??= open().catch((error: unknown) => {
    opening = null;
    throw error;
  });
  return opening;
}
