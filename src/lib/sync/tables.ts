// Which rows the phone asks the server for, and how.
//
// This file and pull.ts import nothing but types and each other (with the
// ".ts" at the end of the name, which Node needs), so the tests run them in
// Node against a real SQLite and a real Postgres.

export type PulledTable = {
  // The columns asked of the server. They are named one by one, so a column
  // that a newer server has gained is not sent to an app that does not know it.
  // The phone's table has the same ones (the tests compare).
  columns: readonly string[];
  // The columns that tell one row from every other.
  key: readonly string[];
};

export const pulledTables = {
  farms: {
    columns: ["id", "name", "owner_id", "created_at", "updated_at", "deleted_at"],
    key: ["id"],
  },
  farm_members: {
    columns: ["farm_id", "user_id", "role", "name", "created_at", "updated_at", "deleted_at"],
    key: ["farm_id", "user_id"],
  },
} as const satisfies Record<string, PulledTable>;

export type PulledTableName = keyof typeof pulledTables;

// One question to the server: the rows of a table that have this value in this
// column, in the order of their last change. The phone remembers how far it
// has read each one.
export type Feed = {
  table: PulledTableName;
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
export const farmFeeds: readonly { table: PulledTableName; scopeColumn: string; orderedBy: string; ownRows?: string }[] = [
  { table: "farms", scopeColumn: "id", orderedBy: "id" },
  { table: "farm_members", scopeColumn: "farm_id", orderedBy: "user_id", ownRows: "user_id" },
];

export const feedsOfFarm = (farmId: string): Feed[] =>
  farmFeeds.map((feed) => ({
    table: feed.table,
    scope: { column: feed.scopeColumn, value: farmId },
    orderedBy: feed.orderedBy,
  }));
