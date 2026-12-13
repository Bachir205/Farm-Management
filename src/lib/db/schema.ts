// The tables of the phone's database, as a list of steps.
//
// The first step makes version 1 out of an empty file, and each later step
// takes the database from the version before it to its own. When the app
// starts, a phone runs the steps it has not run yet (see migrate.ts).
//
// Rules for the steps:
//   * A step that has been released is never edited, removed or moved: phones
//     have already run it. A change is a new step at the end (alter table,
//     create table, an update of the rows). The tests keep a fingerprint of
//     each step and fail when one changes.
//   * A step is plain SQL without "begin" or "commit": the runner writes the
//     pending steps and the new version number as a whole.
//
// Rules for a table that holds the rows of a table of the server:
//   * Same name, same columns, same primary key.
//   * Ids, texts, dates and times are text, kept exactly as the server writes
//     them. Whole numbers are integers, a yes or no is the integer 1 or 0, and
//     other numbers are real.
//   * A column is required where the server requires it. The exception is
//     updated_at: only the server sets it, so a row made on the phone has none
//     until the server has accepted it.
//   * No foreign keys, no unique rules and no checks on the server's columns.
//     The server decides and refuses at sync, a page of rows can arrive before
//     the rows it points to, and a phone with an old version of the app must
//     still be able to store what a newer server accepts.
//   * `strict`: SQLite refuses a value of the wrong type.
//   * Four columns the server does not have, for the sync:
//       local_state     'synced': as the server last gave it. 'pending':
//                       changed on this phone and not yet accepted by the
//                       server. 'refused': the server said no, and the row
//                       waits to be fixed.
//       local_error     why the server refused it.
//       local_revision  goes up by one at each change made on this phone. A
//                       row is only marked 'synced' if it has not changed
//                       again while it was being sent.
//       local_changes   the columns this phone has changed and not yet had
//                       accepted, each with the value the server had before:
//                       {"name": "Moussa"}. Only those columns are sent, and
//                       the others keep following the server. Empty when the
//                       row is as the server gave it.

// Columns that only exist on the phone, in every mirrored table.
export const localColumns = ["local_state", "local_error", "local_revision", "local_changes"] as const;

// Tables that hold the rows of the server's table of the same name.
export const mirroredTables = ["farms", "farm_members"] as const;

export const localSchema: readonly string[] = [
  // Version 1: the farm and its people, and a place for what the phone has to
  // remember about itself.
  `
  create table farms (
    id text primary key not null,
    name text not null,
    owner_id text not null,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0
  ) strict;

  create table farm_members (
    farm_id text not null,
    user_id text not null,
    role text not null,
    name text,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    primary key (farm_id, user_id)
  ) strict;
  create index farm_members_user_idx on farm_members (user_id);

  create table local_meta (
    key text primary key not null,
    value text not null
  ) strict;
  `,

  // Version 2: how far the phone has read each set of rows of the server.
  // One row for one table and one question about it (scope_column has
  // scope_value: the members of this farm, the memberships of this person).
  // updated_at and row_id are those of the last row received, in the server's
  // own words, and are empty as long as the server had no row to give.
  // pulled_at is the moment of the last answer, by the phone's clock.
  `
  create table sync_cursors (
    table_name text not null,
    scope_column text not null,
    scope_value text not null,
    updated_at text,
    row_id text,
    pulled_at text not null,
    primary key (table_name, scope_column, scope_value)
  ) strict;
  `,

  // Version 3: which columns of a row the phone has changed, for the push.
  `
  alter table farms add column local_changes text;
  alter table farm_members add column local_changes text;
  `,
];
