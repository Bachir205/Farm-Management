// The phone's database as the app sees it: four ways to run SQL, and one to
// run several statements as a whole.
//
// This file, schema.ts and migrate.ts import nothing but types, so the tests
// run them in Node on a real SQLite, without a phone.

// What the app stores: text, numbers and "nothing". A yes or no is stored as
// 1 or 0, and a date as text.
export type SqlValue = string | number | null;

// What a platform must provide: expo-sqlite in the app, Node's own SQLite in
// the tests.
export type DatabaseDriver = {
  // Any number of statements, without values.
  exec(sql: string): Promise<void>;
  // One statement that changes rows. Gives the number of rows it changed.
  run(sql: string, values: SqlValue[]): Promise<number>;
  // One statement that reads. Gives its rows.
  all(sql: string, values: SqlValue[]): Promise<unknown[]>;
};

// Values are never written into the SQL text: put a "?" in their place and
// pass them in `values`, in the same order.
export type DatabaseCalls = {
  // Any number of statements, without values: the steps of the schema.
  exec(sql: string): Promise<void>;
  // Insert, update or delete. Gives the number of rows changed.
  run(sql: string, values?: SqlValue[]): Promise<number>;
  // Every row of a query. `Row` says what the caller expects: nothing checks it.
  all<Row>(sql: string, values?: SqlValue[]): Promise<Row[]>;
  // The first row of a query, or null when it has none.
  first<Row>(sql: string, values?: SqlValue[]): Promise<Row | null>;
};

export type LocalDatabase = DatabaseCalls & {
  // Runs the work as a whole: everything it wrote is kept when it ends, and
  // nothing when it throws. Nothing else touches the database meanwhile.
  //
  // Inside the work, use the calls it is given and no others: a call on the
  // database itself would wait for this work to end, and the work for it.
  // Never wait for the network inside: every other call is waiting.
  inOneTransaction<Result>(work: (transaction: DatabaseCalls) => Promise<Result>): Promise<Result>;
};

const usedTooLate =
  "This call belongs to a transaction that has ended. A call inside the work was probably not awaited.";

// One connection, used by one call at a time. The app has several things going
// on at once (a screen that reads, a form that saves, the sync), and a
// connection would otherwise mix them: a statement sent during somebody else's
// transaction becomes part of it, and is lost with it if it is undone.
export function createLocalDatabase(driver: DatabaseDriver): LocalDatabase {
  // The end of the call before, whether it worked or not.
  let previous: Promise<unknown> = Promise.resolve();

  function inTurn<Result>(call: () => Promise<Result>): Promise<Result> {
    const result = previous.then(call);
    // A call that fails is its caller's problem: the next one still runs.
    previous = result.catch(() => undefined);
    return result;
  }

  const direct: DatabaseCalls = {
    exec: (sql) => driver.exec(sql),
    run: (sql, values = []) => driver.run(sql, values),
    all: <Row>(sql: string, values: SqlValue[] = []) => driver.all(sql, values) as Promise<Row[]>,
    first: async <Row>(sql: string, values: SqlValue[] = []) => {
      const rows = await driver.all(sql, values);
      return rows.length > 0 ? (rows[0] as Row) : null;
    },
  };

  async function transaction<Result>(work: (transaction: DatabaseCalls) => Promise<Result>): Promise<Result> {
    let open = true;
    // A call that arrives after the end would be written outside the
    // transaction, without anyone noticing: it is refused instead.
    const whileOpen = <Value>(call: () => Promise<Value>): Promise<Value> =>
      open ? call() : Promise.reject(new Error(usedTooLate));
    const calls: DatabaseCalls = {
      exec: (sql) => whileOpen(() => direct.exec(sql)),
      run: (sql, values) => whileOpen(() => direct.run(sql, values)),
      all: <Row>(sql: string, values?: SqlValue[]) => whileOpen(() => direct.all<Row>(sql, values)),
      first: <Row>(sql: string, values?: SqlValue[]) => whileOpen(() => direct.first<Row>(sql, values)),
    };

    await driver.exec("begin");
    try {
      const result = await work(calls);
      open = false;
      await driver.exec("commit");
      return result;
    } catch (error) {
      open = false;
      try {
        await driver.exec("rollback");
      } catch {
        // SQLite had already undone the transaction (a full disk does that).
      }
      throw error;
    }
  }

  return {
    exec: (sql) => inTurn(() => direct.exec(sql)),
    run: (sql, values) => inTurn(() => direct.run(sql, values)),
    all: <Row>(sql: string, values?: SqlValue[]) => inTurn(() => direct.all<Row>(sql, values)),
    first: <Row>(sql: string, values?: SqlValue[]) => inTurn(() => direct.first<Row>(sql, values)),
    inOneTransaction: (work) => inTurn(() => transaction(work)),
  };
}
