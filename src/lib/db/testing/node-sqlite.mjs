// For the tests only: Node's own SQLite behind the calls the app's database
// needs (see DatabaseDriver in ../local-database.ts). The tests then run the
// app's schema, its migrations and its queries on a real SQLite, without a phone.
import { DatabaseSync } from "node:sqlite";

// On a phone every call crosses over to the native side and comes back later,
// which is when calls made by different parts of the app can get mixed. The
// tests keep that: nothing is answered within the same turn.
const later = () => new Promise((resolve) => setImmediate(resolve));

// A database in memory, or in a file when a path is given. `connection` is the
// raw Node database, for a test that needs to look behind the driver.
export function openNodeDatabase(file = ":memory:") {
  const connection = new DatabaseSync(file);
  const driver = {
    async exec(sql) {
      await later();
      connection.exec(sql);
    },
    async run(sql, values) {
      await later();
      return Number(connection.prepare(sql).run(...values).changes);
    },
    async all(sql, values) {
      await later();
      // Node gives rows without a prototype: plain objects compare more simply.
      return connection
        .prepare(sql)
        .all(...values)
        .map((row) => ({ ...row }));
    },
  };
  return { connection, driver };
}
