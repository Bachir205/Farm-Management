// Checks the phone's database on a real SQLite (Node's own): the calls, their
// transactions and the news of a change, the runner of the schema steps, whose
// data the database holds, and the tables against those of the server.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { createDatabase, listMigrationFiles, projectDefaults } from "../../../supabase/tests/server-database.mjs";

import { belongsTo, claimFor, forgetAccount } from "./account.ts";
import { createLocalDatabase } from "./local-database.ts";
import { migrate, NewerDatabaseError, readSchemaVersion } from "./migrate.ts";
import { localColumns, localSchema, mirroredTables } from "./schema.ts";
import { openNodeDatabase } from "./testing/node-sqlite.mjs";

function openDatabase() {
  const { connection, driver } = openNodeDatabase();
  return { connection, database: createLocalDatabase(driver) };
}

const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

// Everything SQLite knows about the tables and indexes, to compare two databases.
const readStructure = (database) => database.all("select type, name, tbl_name, sql from sqlite_master where name not like 'sqlite_%' order by type, name");

describe("calls", () => {
  test("values travel beside the SQL, never inside it", async () => {
    const { database } = openDatabase();
    await database.exec("create table notes (id text primary key not null, body text) strict");
    const awkward = "It's 5 o'clock; drop table notes; --";

    assert.equal(await database.run("insert into notes (id, body) values (?, ?)", ["a", awkward]), 1);
    assert.deepEqual(await database.all("select id, body from notes"), [{ id: "a", body: awkward }]);
    assert.deepEqual(await database.first("select body from notes where id = ?", ["a"]), { body: awkward });
    assert.equal(await database.first("select body from notes where id = ?", ["missing"]), null);
    assert.equal(await database.run("update notes set body = ? where id = ?", [null, "missing"]), 0);
  });

  test("a call that fails does not stop the next ones", async () => {
    const { database } = openDatabase();
    await database.exec("create table notes (id text primary key not null) strict");

    const failing = database.run("insert into no_such_table (id) values (?)", ["a"]);
    const next = database.run("insert into notes (id) values (?)", ["a"]);
    await assert.rejects(failing, /no such table/);
    assert.equal(await next, 1);
  });
});

describe("transactions", () => {
  async function openWithSteps() {
    const opened = openDatabase();
    await opened.database.exec("create table steps (n integer not null) strict");
    return opened;
  }
  const readSteps = async (database) => (await database.all("select n from steps order by n")).map((row) => row.n);

  test("everything is kept when the work ends, and its answer comes back", async () => {
    const { database } = await openWithSteps();
    const answer = await database.inOneTransaction(async (transaction) => {
      await transaction.run("insert into steps (n) values (?)", [1]);
      await transaction.run("insert into steps (n) values (?)", [2]);
      return (await transaction.first("select count(*) as count from steps")).count;
    });

    assert.equal(answer, 2);
    assert.deepEqual(await readSteps(database), [1, 2]);
  });

  test("nothing is kept when the work throws, and the error comes back", async () => {
    const { database } = await openWithSteps();
    const undone = database.inOneTransaction(async (transaction) => {
      await transaction.run("insert into steps (n) values (?)", [1]);
      throw new Error("changed my mind");
    });

    await assert.rejects(undone, /changed my mind/);
    assert.deepEqual(await readSteps(database), []);
  });

  test("a reading asked for in the middle sees the whole transaction", async () => {
    const { database } = await openWithSteps();
    const whole = database.inOneTransaction(async (transaction) => {
      await transaction.run("insert into steps (n) values (?)", [1]);
      await pause(25);
      await transaction.run("insert into steps (n) values (?)", [2]);
    });
    await pause(5);
    // Without its turn to wait for, this would count the one row written so far.
    const seen = await readSteps(database);
    await whole;

    assert.deepEqual(seen, [1, 2]);
  });

  test("what someone else writes in the middle is not lost with a transaction that is undone", async () => {
    const { database } = await openWithSteps();
    const undone = database.inOneTransaction(async (transaction) => {
      await transaction.run("insert into steps (n) values (?)", [1]);
      await pause(25);
      throw new Error("changed my mind");
    });
    await pause(5);
    const written = database.run("insert into steps (n) values (?)", [99]);

    await assert.rejects(undone, /changed my mind/);
    assert.equal(await written, 1);
    assert.deepEqual(await readSteps(database), [99]);
  });

  test("two transactions started together run one after the other", async () => {
    const { database } = await openWithSteps();
    const order = [];
    const record = (name) =>
      database.inOneTransaction(async (transaction) => {
        order.push(`${name} starts`);
        await transaction.run("insert into steps (n) values (?)", [order.length]);
        await pause(10);
        order.push(`${name} ends`);
      });
    await Promise.all([record("first"), record("second")]);

    assert.deepEqual(order, ["first starts", "first ends", "second starts", "second ends"]);
    assert.equal((await readSteps(database)).length, 2);
  });

  test("a call kept for after the end is refused", async () => {
    const { database } = await openWithSteps();
    let kept;
    await database.inOneTransaction(async (transaction) => {
      kept = transaction;
    });

    await assert.rejects(kept.run("insert into steps (n) values (?)", [1]), /transaction that has ended/);
    assert.deepEqual(await readSteps(database), []);
  });

  test("a transaction the database refuses to keep is undone, and the next one starts clean", async () => {
    const { database } = openDatabase();
    // A rule that is only checked at the very end of a transaction.
    await database.exec(`
      pragma foreign_keys = on;
      create table mothers (id text primary key not null) strict;
      create table lambs (
        id text primary key not null,
        mother_id text not null references mothers (id) deferrable initially deferred
      ) strict;
    `);
    const refused = database.inOneTransaction((transaction) => transaction.run("insert into lambs (id, mother_id) values (?, ?)", ["lamb", "nobody"]));

    await assert.rejects(refused, /FOREIGN KEY constraint failed/);
    await database.inOneTransaction(async (transaction) => {
      await transaction.run("insert into mothers (id) values (?)", ["ewe"]);
      await transaction.run("insert into lambs (id, mother_id) values (?, ?)", ["lamb", "ewe"]);
    });
    assert.deepEqual(await database.all("select id, mother_id from lambs"), [{ id: "lamb", mother_id: "ewe" }]);
  });
});

describe("the news of a change", () => {
  async function openWithNotes() {
    const { database } = openDatabase();
    await database.exec("create table notes (id text primary key not null) strict; create table lists (id text primary key not null) strict;");
    return database;
  }

  test("goes to those who listen to that table, once", async () => {
    const database = await openWithNotes();
    const heard = [];
    database.onChange(["notes"], () => heard.push("notes"));
    database.onChange(["lists"], () => heard.push("lists"));
    database.onChange(["notes", "lists"], () => heard.push("both"));

    await database.run("insert into notes (id) values (?)", ["a"]);
    assert.deepEqual(heard, [], "nothing is guessed from the SQL");
    database.changed(["notes"]);
    assert.deepEqual(heard, ["notes", "both"]);
    database.changed(["notes", "lists"]);
    assert.deepEqual(heard, ["notes", "both", "notes", "lists", "both"]);
  });

  test("said inside a transaction, goes out once the transaction is kept", async () => {
    const database = await openWithNotes();
    let heard = 0;
    let rowsSeenByTheListener = null;
    database.onChange(["notes"], () => {
      heard += 1;
      void database.all("select id from notes").then((rows) => {
        rowsSeenByTheListener = rows.length;
      });
    });

    let heardBeforeTheEnd = null;
    await database.inOneTransaction(async (transaction) => {
      await transaction.run("insert into notes (id) values (?)", ["a"]);
      transaction.changed(["notes"]);
      transaction.changed(["notes"]);
      await pause(10);
      heardBeforeTheEnd = heard;
    });
    await database.all("select 1");

    assert.equal(heardBeforeTheEnd, 0);
    assert.equal(heard, 1);
    assert.equal(rowsSeenByTheListener, 1, "the listener reads what was kept");
  });

  test("never goes out for a transaction that is undone", async () => {
    const database = await openWithNotes();
    let heard = 0;
    database.onChange(["notes"], () => {
      heard += 1;
    });

    const undone = database.inOneTransaction(async (transaction) => {
      await transaction.run("insert into notes (id) values (?)", ["a"]);
      transaction.changed(["notes"]);
      throw new Error("changed my mind");
    });
    await assert.rejects(undone, /changed my mind/);
    assert.equal(heard, 0);
  });

  test("stops for a listener that was stopped, and goes on after one that fails", async () => {
    const database = await openWithNotes();
    const heard = [];
    const stop = database.onChange(["notes"], () => heard.push("stopped later"));
    database.onChange(["notes"], () => {
      throw new Error("a listener that fails");
    });
    database.onChange(["notes"], () => heard.push("after the failing one"));

    database.changed(["notes"]);
    stop();
    database.changed(["notes"]);
    assert.deepEqual(heard, ["stopped later", "after the failing one", "after the failing one"]);
  });
});

describe("the account the database belongs to", () => {
  const awa = "aaaaaaaa-0000-4000-8000-000000000001";
  const moussa = "bbbbbbbb-0000-4000-8000-000000000002";
  const farmRow = ["farm-1", "Baobab Farm", awa, "2026-12-13T08:00:00+00:00"];
  const insertFarm = "insert into farms (id, name, owner_id, created_at) values (?, ?, ?, ?)";

  async function openApp() {
    const { database } = openDatabase();
    await migrate(database, localSchema);
    return database;
  }
  const countRows = async (database) => {
    const tables = await database.all("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name");
    const counts = {};
    for (const { name } of tables) {
      counts[name] = (await database.first(`select count(*) as count from "${name}"`)).count;
    }
    return counts;
  };
  // Every table of the phone with no row in it, but for the rows said here.
  const empty = async (database, but = {}) => ({ ...Object.fromEntries(Object.keys(await countRows(database)).map((name) => [name, 0])), ...but });
  // One row in every table that holds rows of the server: an animal, a weight
  // and a price too, which the next person on this phone must never find.
  const fillEveryMirroredTable = async (database) => {
    for (const table of mirroredTables) {
      const columns = (await database.all("select name, type from pragma_table_info(?)", [table])).filter((column) => !localColumns.includes(column.name));
      await database.run(
        `insert into ${table} (${columns.map((column) => column.name).join(", ")}) values (${columns.map(() => "?").join(", ")})`,
        columns.map((column) => (column.type === "TEXT" ? `a ${column.name}` : 1)),
      );
    }
  };

  test("a new database becomes the first account's, and stays theirs", async () => {
    const database = await openApp();
    assert.equal(await belongsTo(database, awa), false);

    await claimFor(database, awa);
    await database.run(insertFarm, farmRow);
    await claimFor(database, awa);

    assert.equal(await belongsTo(database, awa), true);
    assert.equal(await belongsTo(database, moussa), false);
    assert.equal((await countRows(database)).farms, 1, "claiming it again removes nothing");
  });

  test("another account finds nothing of the one before", async () => {
    const database = await openApp();
    await claimFor(database, awa);
    await fillEveryMirroredTable(database);
    await database.run("insert into sync_cursors (table_name, scope_column, scope_value, pulled_at) values (?, ?, ?, ?)", [
      "farms",
      "id",
      "farm-1",
      farmRow[3],
    ]);
    const before = await countRows(database);
    assert.ok(
      mirroredTables.every((table) => before[table] === 1) && before.sync_cursors === 1,
      "every table held a row: the owner's animals and their prices too",
    );
    const heard = [];
    database.onChange(["farms"], () => heard.push("farms"));
    database.onChange(["sheep_prices"], () => heard.push("sheep_prices"));

    await claimFor(database, moussa);

    assert.equal(await belongsTo(database, moussa), true);
    assert.deepEqual(await countRows(database), await empty(database, { local_meta: 1 }));
    assert.deepEqual(heard.sort(), ["farms", "sheep_prices"], "the screens are told");
  });

  test("signing out leaves nothing, in any table", async () => {
    const database = await openApp();
    await claimFor(database, awa);
    await fillEveryMirroredTable(database);

    await forgetAccount(database);

    assert.equal(await belongsTo(database, awa), false);
    assert.deepEqual(await countRows(database), await empty(database));
    assert.ok(Object.keys(await countRows(database)).length >= mirroredTables.length + 2, "every table was looked at");
    assert.equal(await readSchemaVersion(database), localSchema.length, "the tables themselves stay");
  });
});

describe("schema steps", () => {
  const steps = [
    "create table animals (id text primary key not null, tag text not null) strict;",
    "alter table animals add column name text; create index animals_tag_idx on animals (tag);",
    "create table weights (id text primary key not null, animal_id text not null, kg real not null) strict;",
  ];

  test("a new database runs every step", async () => {
    const { database } = openDatabase();

    assert.deepEqual(await migrate(database, steps), { from: 0, to: 3 });
    assert.equal(await readSchemaVersion(database), 3);
    const tables = (await readStructure(database)).filter((item) => item.type === "table").map((item) => item.name);
    assert.deepEqual(tables, ["animals", "weights"]);
  });

  test("a database that is up to date is left alone", async () => {
    const { database } = openDatabase();
    await migrate(database, steps);
    await database.run("insert into animals (id, tag, name) values (?, ?, ?)", ["a", "0231", "Awa"]);
    const before = await readStructure(database);

    assert.deepEqual(await migrate(database, steps), { from: 3, to: 3 });
    assert.deepEqual(await readStructure(database), before);
    assert.deepEqual(await database.all("select id, tag, name from animals"), [{ id: "a", tag: "0231", name: "Awa" }]);
  });

  test("an older database runs the steps it lacks and keeps its rows", async () => {
    const fresh = openDatabase().database;
    await migrate(fresh, steps);
    const expected = await readStructure(fresh);

    for (const startVersion of [1, 2]) {
      const { database } = openDatabase();
      await migrate(database, steps.slice(0, startVersion));
      await database.run("insert into animals (id, tag) values (?, ?)", ["a", "0231"]);

      assert.deepEqual(await migrate(database, steps), { from: startVersion, to: 3 });
      assert.deepEqual(await readStructure(database), expected, `from version ${startVersion}`);
      assert.deepEqual(await database.all("select id, tag, name from animals"), [{ id: "a", tag: "0231", name: null }]);
    }
  });

  test("a step that fails undoes the steps before it, and the next try starts from the same place", async () => {
    const { database } = openDatabase();
    await migrate(database, steps.slice(0, 1));
    await database.run("insert into animals (id, tag) values (?, ?)", ["a", "0231"]);
    const before = await readStructure(database);

    await assert.rejects(migrate(database, [steps[0], steps[1], "create table weights (id text primary key"]), /incomplete input|syntax error/);
    assert.equal(await readSchemaVersion(database), 1);
    assert.deepEqual(await readStructure(database), before);
    assert.deepEqual(await database.all("select id, tag from animals"), [{ id: "a", tag: "0231" }]);

    assert.deepEqual(await migrate(database, steps), { from: 1, to: 3 });
  });

  test("a database written by a newer app is refused and left as it is", async () => {
    const { database } = openDatabase();
    await migrate(database, steps);
    const before = await readStructure(database);

    const refused = migrate(database, steps.slice(0, 2));
    await assert.rejects(refused, (error) => {
      assert.ok(error instanceof NewerDatabaseError);
      assert.equal(error.name, "NewerDatabaseError");
      assert.equal(error.found, 3);
      assert.equal(error.known, 2);
      return true;
    });
    assert.equal(await readSchemaVersion(database), 3);
    assert.deepEqual(await readStructure(database), before);
  });

  test("two runs started together do the work once", async () => {
    const { database } = openDatabase();
    const results = await Promise.all([migrate(database, steps), migrate(database, steps)]);

    assert.deepEqual(results, [
      { from: 0, to: 3 },
      { from: 3, to: 3 },
    ]);
  });
});

// The server's types and how the phone stores them.
const localTypeOf = {
  uuid: "TEXT",
  text: "TEXT",
  varchar: "TEXT",
  timestamptz: "TEXT",
  date: "TEXT",
  bool: "INTEGER",
  int2: "INTEGER",
  int4: "INTEGER",
  int8: "INTEGER",
  numeric: "REAL",
  float4: "REAL",
  float8: "REAL",
  // A choice among a few words, kept as the server's own word.
  sheep_sex: "TEXT",
  sheep_status: "TEXT",
};

// Tables of the server that the phone does not hold, and why. A new table of
// the server goes into the phone's schema or into this list.
const notOnThePhone = {
  push_tokens: "registrations stay on the server and are never mirrored",
  farm_invites: "an invitation is made and used with a connection",
};

// The fingerprint of each step that has left this PC. A step that phones have
// run is never edited: add a new step instead. Add the fingerprint of a new
// step here when it is committed (the failing check prints it).
const releasedSteps = [
  "f6d6f5e9ac35",
  "142298550f5a",
  "12c5b5dc7803",
  "f25472594bfa",
  "d284aad1f86f",
  "c9084c04732e",
  "a1603f6c9507",
  "0dd4cc9d40f7",
  "24a50589b81b",
  "f0add636411e",
  "65832e385cb1",
  "6bbfc2713793",
  "c78241cfc83e",
  "e344d51a63e2",
  "20877ef6711c",
  "eb5e81772db3",
  "95a7e003c471",
  "b2626aa32000",
  "69cca9bd81e4",
  "3c6d07f060cd",
  "06221ab9e601",
  "dcca58473975",
  "6bf533b512be",
  "8795abaa35f1",
];

const fingerprint = (step) => createHash("sha256").update(step.replace(/\s+/g, " ").trim()).digest("hex").slice(0, 12);

describe("the app's schema", () => {
  let server;
  let database;

  before(async () => {
    server = await createDatabase(listMigrationFiles(), projectDefaults.current);
    database = openDatabase().database;
    await migrate(database, localSchema);
  });
  after(async () => {
    await server.close();
  });

  const readLocalColumns = (table) => database.all('select name, type, "notnull" as required, pk from pragma_table_info(?)', [table]);

  test("the steps that phones have run are unchanged", () => {
    assert.equal(localSchema.length, releasedSteps.length, "every step has its fingerprint in releasedSteps");
    localSchema.forEach((step, index) => {
      assert.equal(fingerprint(step), releasedSteps[index], `step ${index + 1} has changed, or is new`);
    });
  });

  test("no step begins or ends a transaction itself", () => {
    for (const step of localSchema) {
      assert.doesNotMatch(step, /\b(commit|rollback|end\s+transaction)\b/i);
      assert.doesNotMatch(step, /\bbegin\s*(;|transaction|deferred|immediate|exclusive)/i);
      assert.doesNotMatch(step, /\bpragma\s+user_version\b/i);
    }
  });

  test("the database reaches the last version", async () => {
    assert.equal(await readSchemaVersion(database), localSchema.length);
  });

  test("a phone at any earlier version reaches the last one and keeps its rows", async () => {
    const expected = await readStructure(database);
    const farm = { id: "farm-1", name: "Baobab Farm", owner_id: "owner-1", created_at: "2026-12-13T08:00:00+00:00" };

    for (let version = 1; version < localSchema.length; version += 1) {
      const older = openDatabase().database;
      await migrate(older, localSchema.slice(0, version));
      await older.run("insert into farms (id, name, owner_id, created_at) values (?, ?, ?, ?)", Object.values(farm));

      assert.deepEqual(await migrate(older, localSchema), { from: version, to: localSchema.length });
      assert.deepEqual(await readStructure(older), expected, `from version ${version}`);
      assert.deepEqual(await older.all("select id, name, owner_id, created_at, local_state from farms"), [{ ...farm, local_state: "synced" }]);
    }
  });

  test("every table is strict", async () => {
    const tables = await database.all("select name, strict from pragma_table_list where schema = 'main' and type = 'table' and name not like 'sqlite_%'");
    assert.ok(tables.length > 0);
    assert.deepEqual(
      tables.filter((table) => table.strict !== 1).map((table) => table.name),
      [],
    );
  });

  test("every table of the server is on the phone, or listed as left out", async () => {
    const serverTables = (
      await server.query("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")
    ).rows.map((row) => row.table_name);
    const decided = [...mirroredTables, ...Object.keys(notOnThePhone)];

    assert.deepEqual([...serverTables].sort(), [...decided].sort());
    assert.equal(new Set(decided).size, decided.length, "a table is in both lists");
  });

  for (const table of mirroredTables) {
    test(`${table}: the server's columns, types and primary key`, async () => {
      const serverColumns = (
        await server.query(
          `select column_name as name, udt_name as type, is_nullable = 'NO' as required
           from information_schema.columns where table_schema = 'public' and table_name = $1`,
          [table],
        )
      ).rows;
      const serverKey = (
        await server.query(
          `select a.attname as name
           from pg_index i
           cross join lateral unnest(i.indkey) with ordinality as key (attnum, position)
           join pg_attribute a on a.attrelid = i.indrelid and a.attnum = key.attnum
           where i.indisprimary and i.indrelid = ('public.' || quote_ident($1))::regclass
           order by key.position`,
          [table],
        )
      ).rows.map((row) => row.name);
      const allLocal = await readLocalColumns(table);
      const mirrored = allLocal.filter((column) => !localColumns.includes(column.name));

      assert.deepEqual(mirrored.map((column) => column.name).sort(), serverColumns.map((column) => column.name).sort());
      for (const serverColumn of serverColumns) {
        const local = mirrored.find((column) => column.name === serverColumn.name);
        const expectedType = localTypeOf[serverColumn.type];
        assert.ok(expectedType, `decide how the phone stores the type "${serverColumn.type}" of ${table}.${serverColumn.name}`);
        assert.equal(local.type, expectedType, `type of ${table}.${serverColumn.name}`);
        // Only the server sets updated_at: a row made on the phone has none yet.
        const expectedRequired = serverColumn.name === "updated_at" ? false : serverColumn.required;
        assert.equal(local.required === 1, expectedRequired, `"not null" of ${table}.${serverColumn.name}`);
      }
      const localKey = allLocal
        .filter((column) => column.pk > 0)
        .sort((first, second) => first.pk - second.pk)
        .map((column) => column.name);
      assert.deepEqual(localKey, serverKey);
    });

    test(`${table}: the four columns of the sync`, async () => {
      const columns = await readLocalColumns(table);
      const mirrored = columns.filter((column) => !localColumns.includes(column.name));
      const names = mirrored.map((column) => column.name);
      const values = mirrored.map((column) => (column.type === "TEXT" ? `a ${column.name}` : 1));
      await database.run(`insert into ${table} (${names.join(", ")}) values (${names.map(() => "?").join(", ")})`, values);

      assert.deepEqual(await database.first(`select local_state, local_error, local_revision, local_changes from ${table}`), {
        local_state: "synced",
        local_error: null,
        local_revision: 0,
        local_changes: null,
      });
      for (const state of ["pending", "refused", "synced"]) {
        assert.equal(await database.run(`update ${table} set local_state = ?, local_revision = local_revision + 1`, [state]), 1);
      }
      await assert.rejects(database.run(`update ${table} set local_state = ?`, ["sent"]), /CHECK constraint failed/);
      await assert.rejects(database.run(`update ${table} set local_state = ?`, [null]), /NOT NULL constraint failed/);
      await assert.rejects(database.run(`update ${table} set local_revision = ?`, ["many"]), /cannot store TEXT value in INTEGER column/);
      await database.run(`delete from ${table}`);
    });

    test(`${table}: the server's rules are left to the server`, async () => {
      const foreignKeys = await database.all("select * from pragma_foreign_key_list(?)", [table]);
      const uniqueRules = await database.all("select name from pragma_index_list(?) where \"unique\" = 1 and origin <> 'pk'", [table]);
      const { sql } = await database.first("select sql from sqlite_master where type = 'table' and name = ?", [table]);

      assert.deepEqual(foreignKeys, []);
      assert.deepEqual(uniqueRules, []);
      // The one check is the list of states of local_state.
      assert.equal(sql.match(/\bcheck\s*\(/gi)?.length, 1);
    });
  }

  test("local_meta keeps one text per key", async () => {
    const write = "insert into local_meta (key, value) values (?, ?) on conflict (key) do update set value = excluded.value";
    await database.run(write, ["greeting", "hello"]);
    await database.run(write, ["greeting", "bonjour"]);

    assert.deepEqual(await database.all("select key, value from local_meta"), [{ key: "greeting", value: "bonjour" }]);
    await database.run("delete from local_meta");
  });
});
