// The tables the phone shares with the server: which rows it asks for, and
// which of their columns it may change.
//
// The files of this folder that the tests run in Node (everything but
// server-requests.ts) import nothing but types and each other, with the ".ts"
// at the end of the name, which Node needs. The tests then run them against a
// real SQLite and a real Postgres.

export type SyncedTable = {
  // The columns asked of the server. They are named one by one, so a column
  // that a newer server has gained is not sent to an app that does not know it.
  // The phone's table has the same ones (the tests compare).
  columns: readonly string[];
  // The columns that tell one row from every other.
  key: readonly string[];
  // What is sent of a row that this phone makes: its key, and what the person
  // typed. The server sets the rest (its clock, its own defaults). None when
  // the phone never makes a row of this table.
  creatable: readonly string[];
  // The columns a change made on this phone may touch, and the only ones that
  // are ever sent of a row the server has: the rest of that row is the
  // server's. The server has its own rules on who may change what. Where the
  // phone makes rows, each of these is also `creatable`: a new row changed
  // before it was sent goes with its last values.
  changeable: readonly string[];
};

export const syncedTables = {
  farms: {
    columns: ["id", "name", "owner_id", "created_at", "updated_at", "deleted_at"],
    key: ["id"],
    // A farm is made on the phone of whoever becomes its owner.
    creatable: ["id", "name", "owner_id"],
    // Its owner gives it another name.
    changeable: ["name"],
  },
  farm_members: {
    columns: ["farm_id", "user_id", "role", "name", "created_at", "updated_at", "deleted_at"],
    key: ["farm_id", "user_id"],
    // The server makes the memberships: the owner's with the farm, a worker's with a code.
    creatable: [],
    // The owner corrects a worker's name, and removes a worker.
    changeable: ["name", "deleted_at"],
  },
} as const satisfies Record<string, SyncedTable>;

export type SyncedTableName = keyof typeof syncedTables;

// The order the phone's changes are sent in: a table comes after the tables
// its rows point to. A new table goes here too (the tests look for it).
export const pushedTables: readonly SyncedTableName[] = ["farms", "farm_members"];

// One question to the server: the rows of a table that have this value in this
// column, in the order of their last change. The phone remembers how far it
// has read each one.
export type Feed = {
  table: SyncedTableName;
  scope: { column: string; value: string };
  // The column that orders rows changed at the same moment (every row written
  // in one request has the same updated_at). Together with the column of the
  // scope it is the key of the table, so no two rows share a place.
  orderedBy: string;
};

// The farms this person belongs to, or has belonged to: a membership that the
// owner has ended is still theirs to read, which is how a phone learns of it.
export const membershipsOf = (userId: string): Feed => ({
  table: "farm_members",
  scope: { column: "user_id", value: userId },
  orderedBy: "farm_id",
});

// What a farm is made of, in the order it is asked for. A new table of the
// farm goes here. `ownRows` names the column that holds a person when the
// table has rows of the person's own that outlive the farm on their phone:
// their membership, which says that it has ended.
export const farmFeeds: readonly { table: SyncedTableName; scopeColumn: string; orderedBy: string; ownRows?: string }[] = [
  { table: "farms", scopeColumn: "id", orderedBy: "id" },
  { table: "farm_members", scopeColumn: "farm_id", orderedBy: "user_id", ownRows: "user_id" },
];

export const feedsOfFarm = (farmId: string): Feed[] =>
  farmFeeds.map((feed) => ({
    table: feed.table,
    scope: { column: feed.scopeColumn, value: farmId },
    orderedBy: feed.orderedBy,
  }));
