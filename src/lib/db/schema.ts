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
//   * A table that can grow large has an index on its rows that wait
//     (local_state <> 'synced'): the sync looks for them at every run, and
//     they are few. SQLite only uses such an index for a question that says
//     those very words, so the sync asks with them.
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
export const mirroredTables = [
  "farms",
  "farm_members",
  "sheep",
  "sheep_weight_records",
  "sheep_prices",
  "feed_items",
  "feed_movements",
  "feed_purchase_costs",
  "feed_rounds",
  "feed_round_items",
  "sheep_health_records",
  "sheep_matings",
  "farm_tasks",
  "farm_task_animals",
  "upkeep_items",
  "upkeep_records",
  "upkeep_item_animals",
  "sheep_washes",
  "finance_entries",
  "notification_preferences",
  "notifications",
] as const;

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

  // Version 4: the sheep. An animal, the weights noted for it, and what it
  // cost and was sold for. The prices are a table of their own because only
  // the owner of the farm may have them: a worker's phone never holds a row
  // of it (see the feeds in src/lib/sync/tables.ts). A sex and a status are
  // the server's words ('female', 'male'; 'alive', 'sold', 'dead'), a date is
  // a day written as the server writes it ('2026-06-14').
  `
  create table sheep (
    id text primary key not null,
    farm_id text not null,
    tag_number text not null,
    name text,
    breed text,
    colors text,
    traits text,
    sex text not null,
    birth_date text,
    sire_id text,
    dam_id text,
    status text not null,
    height_cm real,
    body_length_cm real,
    width_cm real,
    purchase_date text,
    sale_date text,
    death_date text,
    photo_path text,
    notes text,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text
  ) strict;
  create index sheep_farm_tag_idx on sheep (farm_id, tag_number);
  create index sheep_waiting_idx on sheep (local_state) where local_state <> 'synced';

  create table sheep_weight_records (
    id text primary key not null,
    farm_id text not null,
    sheep_id text not null,
    measured_on text not null,
    weight_kg real not null,
    notes text,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text
  ) strict;
  create index sheep_weight_records_sheep_idx on sheep_weight_records (sheep_id, measured_on);
  create index sheep_weight_records_waiting_idx on sheep_weight_records (local_state) where local_state <> 'synced';

  create table sheep_prices (
    sheep_id text primary key not null,
    farm_id text not null,
    purchase_price real,
    sale_price real,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text
  ) strict;
  create index sheep_prices_waiting_idx on sheep_prices (local_state) where local_state <> 'synced';
  `,

  // Version 5: the feed. What the farm feeds its animals with, what goes in
  // and out of its stock (a purchase, the feed given on a day), and what a
  // purchase cost. The costs are a table of their own because only the owner
  // of the farm may have them, like the prices of an animal: a worker's phone
  // never holds a row of it. A kind and a species are the server's words
  // ('purchase', 'usage'; 'sheep', 'poultry', or nothing for the whole farm),
  // a day is written as the server writes it ('2026-12-15').
  `
  create table feed_items (
    id text primary key not null,
    farm_id text not null,
    name text not null,
    unit text not null,
    species text,
    low_stock_days integer not null,
    notes text,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text
  ) strict;
  create index feed_items_farm_idx on feed_items (farm_id, name);
  create index feed_items_waiting_idx on feed_items (local_state) where local_state <> 'synced';

  create table feed_movements (
    id text primary key not null,
    farm_id text not null,
    feed_item_id text not null,
    kind text not null,
    quantity real not null,
    recorded_on text not null,
    species text,
    notes text,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text
  ) strict;
  create index feed_movements_item_idx on feed_movements (feed_item_id, recorded_on);
  create index feed_movements_farm_day_idx on feed_movements (farm_id, recorded_on);
  create index feed_movements_waiting_idx on feed_movements (local_state) where local_state <> 'synced';

  create table feed_purchase_costs (
    movement_id text primary key not null,
    farm_id text not null,
    total_cost real not null,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text
  ) strict;
  create index feed_purchase_costs_waiting_idx on feed_purchase_costs (local_state) where local_state <> 'synced';
  `,

  // Version 6: the health of the animals. One row per event: a vaccination, a
  // treatment, a deworming or a visit of the vet, with the day it was done,
  // the day the next one is due, and the day until which the animal must not
  // be sold after a treatment (the withdrawal period). The kind is the
  // server's word, kept as the server writes it.
  `
  create table sheep_health_records (
    id text primary key not null,
    farm_id text not null,
    sheep_id text not null,
    kind text not null,
    title text not null,
    recorded_on text not null,
    next_due_on text,
    withdrawal_until text,
    notes text,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text
  ) strict;
  create index sheep_health_records_sheep_idx on sheep_health_records (sheep_id, recorded_on);
  create index sheep_health_records_farm_due_idx on sheep_health_records (farm_id, next_due_on);
  create index sheep_health_records_waiting_idx on sheep_health_records (local_state) where local_state <> 'synced';
  `,

  // Version 7: the breeding. One row per mating of a ewe, with the ram when
  // it is known, the lambing expected about 150 days later, what became of it
  // (mated, pregnant, lambed, failed), the day she lambed and the lambs born
  // dead. The lambs born alive are animals of the flock (the sheep table),
  // with the ewe and the ram as their parents.
  `
  create table sheep_matings (
    id text primary key not null,
    farm_id text not null,
    ewe_id text not null,
    ram_id text,
    mated_on text not null,
    expected_lambing_on text not null,
    status text not null,
    lambed_on text,
    stillborn_count integer not null,
    notes text,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text
  ) strict;
  create index sheep_matings_ewe_idx on sheep_matings (ewe_id, mated_on);
  create index sheep_matings_farm_idx on sheep_matings (farm_id, status, expected_lambing_on);
  create index sheep_matings_waiting_idx on sheep_matings (local_state) where local_state <> 'synced';
  `,

  // Version 8: the tasks. One row per thing the farm has to do, by its day,
  // and for a task that is the same thing for several animals, one row per
  // animal, ticked one by one (done_at), with the health event the app wrote
  // for it when the task says what to write on each health card.
  `
  create table farm_tasks (
    id text primary key not null,
    farm_id text not null,
    title text not null,
    kind text not null,
    species text,
    due_on text not null,
    completed_at text,
    health_kind text,
    health_title text,
    health_next_due_on text,
    health_withdrawal_until text,
    notes text,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text
  ) strict;
  create index farm_tasks_due_idx on farm_tasks (farm_id, due_on);
  create index farm_tasks_waiting_idx on farm_tasks (local_state) where local_state <> 'synced';
  create table farm_task_animals (
    id text primary key not null,
    task_id text not null,
    sheep_id text not null,
    farm_id text not null,
    done_at text,
    health_record_id text,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text
  ) strict;
  create index farm_task_animals_task_idx on farm_task_animals (task_id);
  create index farm_task_animals_sheep_idx on farm_task_animals (sheep_id);
  create index farm_task_animals_waiting_idx on farm_task_animals (local_state) where local_state <> 'synced';
  `,
  // Version 9: local files waiting for Storage, not mirrored business rows.
  `
  create table pending_photo_uploads (
    photo_path text primary key not null,
    farm_id text not null,
    local_uri text not null,
    created_at text not null
  ) strict;
  `,
  // Version 10: the request whose answer the phone is still waiting for.
  `
  create table sync_attempts (
    table_name text not null,
    row_key text not null,
    farm_id text not null,
    revision integer not null,
    version text,
    sent text not null,
    primary key (table_name, row_key)
  ) strict;
  `,
  // Version 11: the health event a checklist decision delivers with its item.
  `
  create table task_checks (
    item_id text primary key not null,
    farm_id text not null,
    health_id text,
    removed_id text
  ) strict;
  create index task_checks_health on task_checks (health_id);
  create index task_checks_removed on task_checks (removed_id);
  -- Carry forward a generated but unsent dose from an older phone.
  insert into task_checks (item_id,farm_id,health_id)
    select a.id,a.farm_id,h.id from farm_task_animals a join sheep_health_records h
      on a.health_record_id=h.id and a.sheep_id=h.sheep_id and a.farm_id=h.farm_id
    where a.local_state='pending' and h.local_state='pending' and h.updated_at is null and a.done_at is not null;
  `,
  // Version 12: carry interrupted checks forward and retain both plans for review.
  `
  alter table sheep_health_records add column plan_review text;
  alter table task_checks add column observed_plan text;

  -- Before atomic delivery, a tick could still be pending after the phone
  -- received a receipt for the event. Keep the exact link in either case.
  insert or ignore into task_checks (item_id,farm_id,health_id)
    select a.id,a.farm_id,a.health_record_id from farm_task_animals a
    where a.local_state='pending' and a.done_at is not null and a.health_record_id is not null
      and (a.updated_at is null or case when json_valid(a.local_changes)
        then json_type(a.local_changes,'$.health_record_id') is not null end);
  `,
  // Version 13: bind prices to the sale the owner saw, not only the animal.
  `
  alter table sheep add column sale_id text;
  alter table sheep_prices add column sale_id text;
  -- A disconnected price-only edit from a pre-id phone cannot be tied
  -- to the currently visible sale, even if its date is unchanged. Keep
  -- both the amount and any outstanding request for owner review.
  update sheep_prices set local_state='refused',
    local_error='{"code":"saleChanged","message":"Sale identity needs review."}'
    where local_state='pending' and ((updated_at is null and sale_price is not null)
      or case when json_valid(local_changes) then json_type(local_changes,'$.sale_price') is not null end);
  `,
  // Version 14: a feed the farm no longer uses, which keeps its history.
  `
  alter table feed_items add column stopped_on text;
  `,
  // Version 15: the upkeep. What the farm looks after again and again, a piece
  // of equipment or a cleaning ('equipment', 'cleaning'), with the days after
  // which it is due again, and what was done of it: the service or the
  // cleaning itself ('done'), what broke ('problem') and what was put right
  // ('repair'). When it is due is worked out from those records.
  `
  create table upkeep_items (
    id text primary key not null,
    farm_id text not null,
    kind text not null,
    name text not null,
    species text,
    every_days integer,
    first_due_on text not null,
    notes text,
    stopped_on text,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text
  ) strict;
  create index upkeep_items_farm_idx on upkeep_items (farm_id, kind);
  create index upkeep_items_waiting_idx on upkeep_items (local_state) where local_state <> 'synced';

  create table upkeep_records (
    id text primary key not null,
    farm_id text not null,
    item_id text not null,
    kind text not null,
    done_on text not null,
    notes text,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text
  ) strict;
  create index upkeep_records_item_idx on upkeep_records (item_id, done_on);
  create index upkeep_records_farm_day_idx on upkeep_records (farm_id, done_on);
  create index upkeep_records_waiting_idx on upkeep_records (local_state) where local_state <> 'synced';
  `,
  // Version 16: the supplies, such as the fuel and the oil, a third kind of
  // entry ('supply'): how it is counted, and what is left of it when it is time
  // to buy. Of a supply is noted what was bought and what was used ('purchase',
  // 'usage'), with how much. What is left is worked out from those records.
  `
  alter table upkeep_items add column unit text;
  alter table upkeep_items add column low_stock real;
  alter table upkeep_records add column quantity real;
  `,
  // Version 17: the washing of the sheep, and who did the work. A washing is a
  // fourth kind of entry ('washing'), for a group of the flock, or for the
  // sheep that were picked one by one. Each sheep that was washed is a row,
  // with the day: for a washing, or by itself when item_id is empty. And what
  // is done has the person who did it, as the server knows them.
  //
  // A phone can have read rows of these tables from a server that was ahead
  // of its app: what they lack is not asked for again by itself, as they have
  // not changed since. So the places kept in those tables are forgotten, and
  // the next reading starts from their first rows.
  `
  alter table upkeep_items add column flock_group text;
  alter table upkeep_records add column done_by text;
  alter table farm_tasks add column completed_by text;
  alter table farm_task_animals add column done_by text;

  create table upkeep_item_animals (
    id text primary key not null,
    farm_id text not null,
    item_id text not null,
    sheep_id text not null,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text
  ) strict;
  create index upkeep_item_animals_item_idx on upkeep_item_animals (item_id);
  create index upkeep_item_animals_sheep_idx on upkeep_item_animals (sheep_id);
  create index upkeep_item_animals_waiting_idx on upkeep_item_animals (local_state) where local_state <> 'synced';

  create table sheep_washes (
    id text primary key not null,
    farm_id text not null,
    sheep_id text not null,
    item_id text,
    washed_on text not null,
    notes text,
    done_by text,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text
  ) strict;
  create index sheep_washes_sheep_idx on sheep_washes (sheep_id, washed_on);
  create index sheep_washes_item_idx on sheep_washes (item_id, washed_on);
  create index sheep_washes_waiting_idx on sheep_washes (local_state) where local_state <> 'synced';

  update sync_cursors set updated_at = null, row_id = null
    where table_name in ('upkeep_items', 'upkeep_records', 'farm_tasks', 'farm_task_animals');
  `,
  // Version 18: the money of the farm, on the phone of its owner alone. What an
  // animal cost and was sold for, and what the feed cost, stay where they are.
  // An entry is an expense or an income that the owner typed, what a treatment, a
  // service, a repair, a purchase or a tool cost (under the id of that very thing,
  // and with no day of its own unless it is a tool), or what a buyer paid after
  // the sale. The terms of a sale are beside its price: what was received on the
  // day, and who owes the rest (see sale-terms.ts).
  //
  // As before, the prices are read again from their first row: a phone can have
  // read some with an app that did not know the terms.
  `
  alter table sheep_prices add column sale_terms text;

  create table finance_entries (
    id text primary key not null,
    farm_id text not null,
    kind text not null,
    category text not null,
    amount real not null,
    entered_on text,
    species text,
    sheep_id text,
    health_record_id text,
    upkeep_record_id text,
    upkeep_item_id text,
    sale_terms_id text,
    notes text,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text
  ) strict;
  create index finance_entries_farm_day_idx on finance_entries (farm_id, entered_on);
  create index finance_entries_sheep_idx on finance_entries (sheep_id) where sheep_id is not null;
  create index finance_entries_terms_idx on finance_entries (sale_terms_id) where sale_terms_id is not null;
  create index finance_entries_waiting_idx on finance_entries (local_state) where local_state <> 'synced';

  update sync_cursors set updated_at = null, row_id = null where table_name = 'sheep_prices';
  `,
  // Version 19: what each person is told, and what they want to be told. A
  // notification is a row of theirs that the server writes: the thing it is about
  // (item_key), how far it has come (stage), and what its words are made of (details,
  // as JSON: each phone writes them in its own language). The phone only says that it
  // was read, opened or put away. A preference that is empty is the usual one.
  //
  // And what is said of a thing so that the right person hears of it in time: the hour
  // of a task, how many minutes before to speak of it, after how many days it comes
  // back, whether it matters and who does it; an animal in danger ('open', then
  // 'over'), a breakdown that is urgent, a supply the farm cannot do without.
  //
  // The tasks without a moment of the server are few: those that were entered here and not
  // sent yet, and the next one of a task that was just done (see following.ts). Each sync
  // looks for them, by an index of their own.
  //
  // As before, a phone can have read rows that had some of it with an app that did not
  // know it. No server had it before 27 December 2026: what changed since is read again.
  `
  alter table farm_tasks add column due_at text;
  alter table farm_tasks add column remind_before integer;
  alter table farm_tasks add column repeat_days integer;
  alter table farm_tasks add column important integer not null default 0;
  alter table farm_tasks add column assigned_to text;
  alter table farm_tasks add column assigned_by text;
  create index farm_tasks_here_idx on farm_tasks (id) where updated_at is null;
  alter table sheep_health_records add column emergency text;
  alter table upkeep_records add column urgent integer not null default 0;
  alter table upkeep_items add column essential integer not null default 0;

  create table notification_preferences (
    farm_id text not null,
    user_id text not null,
    enabled integer,
    urgent integer,
    health integer,
    breeding integer,
    stocks integer,
    cleaning integer,
    equipment integer,
    tasks integer,
    money integer,
    health_days integer,
    breeding_days integer,
    cleaning_days integer,
    equipment_days integer,
    task_days integer,
    money_days integer,
    morning integer,
    morning_at text,
    evening_at text,
    quiet_from text,
    quiet_until text,
    urgent_anytime integer,
    money_details integer,
    money_monthly integer,
    keep_days integer,
    time_zone text,
    created_at text not null,
    updated_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text,
    primary key (farm_id, user_id)
  ) strict;

  create table notifications (
    id text primary key not null,
    farm_id text not null,
    user_id text not null,
    kind text not null,
    category text not null,
    priority text not null,
    item_key text not null,
    stage text not null,
    day text,
    details text not null,
    read_at text,
    opened_at text,
    dismissed_at text,
    resolved_at text,
    created_at text not null,
    updated_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text
  ) strict;
  create index notifications_farm_idx on notifications (farm_id, created_at);
  create index notifications_waiting_idx on notifications (local_state) where local_state <> 'synced';

  update sync_cursors set updated_at = '2026-12-27T00:00:00+00:00', row_id = null
    where table_name in ('farm_tasks', 'sheep_health_records', 'upkeep_records', 'upkeep_items') and updated_at > '2026-12-27T00:00:00+00:00';
  `,
  // Version 20: the feed as the farm buys it and gives it. What one pack of it holds, in
  // the unit of the feed; who gave a feeding, as the server knows them; and the rounds, each
  // a list of feeds with how much of them, in their order ("place").
  //
  // As before, a phone can have read rows that had some of it with an app that did not know
  // it. No server had it before 28 December 2026: what changed since is read again.
  `
  alter table feed_items add column pack_unit text;
  alter table feed_items add column pack_size real;
  alter table feed_movements add column done_by text;

  create table feed_rounds (
    id text primary key not null,
    farm_id text not null,
    name text not null,
    species text,
    notes text,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text
  ) strict;
  create index feed_rounds_farm_idx on feed_rounds (farm_id);
  create index feed_rounds_waiting_idx on feed_rounds (local_state) where local_state <> 'synced';

  create table feed_round_items (
    id text primary key not null,
    farm_id text not null,
    round_id text not null,
    feed_item_id text not null,
    quantity real not null,
    place integer not null,
    created_at text not null,
    updated_at text,
    deleted_at text,
    local_state text not null default 'synced' check (local_state in ('synced', 'pending', 'refused')),
    local_error text,
    local_revision integer not null default 0,
    local_changes text
  ) strict;
  create index feed_round_items_round_idx on feed_round_items (round_id);
  create index feed_round_items_waiting_idx on feed_round_items (local_state) where local_state <> 'synced';

  update sync_cursors set updated_at = '2026-12-28T00:00:00+00:00', row_id = null
    where table_name in ('feed_items', 'feed_movements') and updated_at > '2026-12-28T00:00:00+00:00';
  `,
  // Version 21: what two people say of one thing. The payment that an entry of the money
  // takes the place of, once the owner has said what it is. Of a feeding, and of a task that
  // is done, the note it is credited to, and the others who noted the same; of a feeding also
  // those that were noted with it. "my_word" is for the server alone, while a row waits: that
  // this person noted the same as someone else, or takes back what they noted themselves
  // (see shared-work.ts). And of a washing, the list of sheep that it was before.
  //
  // And the payments that came without the sale they are for: they are looked at again
  // before the owner is asked about them.
  //
  // As before, a phone can have read rows that had some of it with an app that did not know
  // it. No server had it before 29 December 2026: what changed since is read again.
  `
  alter table finance_entries add column replaces_id text;
  create index finance_entries_replaces_idx on finance_entries (replaces_id) where replaces_id is not null;
  -- What waits to be sent since before this may be such an entry, which did not say so: the
  -- farm looks at it as it does at what an app of before sends (see settledBy).
  update finance_entries set replaces_id = '00000000-0000-0000-0000-000000000000'
    where updated_at is null and local_state <> 'synced' and kind = 'income' and sheep_id is not null
      and health_record_id is null and upkeep_record_id is null and upkeep_item_id is null;
  alter table feed_movements add column note_id text;
  alter table feed_movements add column also_noted text;
  alter table feed_movements add column noted_with text;
  alter table feed_movements add column my_word text;
  alter table farm_tasks add column note_id text;
  alter table farm_tasks add column also_noted text;
  alter table farm_tasks add column my_word text;
  alter table upkeep_items add column from_task_id text;

  create table payments_to_check (
    id text primary key not null,
    farm_id text not null
  ) strict;

  update sync_cursors set updated_at = '2026-12-29T00:00:00+00:00', row_id = null
    where table_name in ('finance_entries', 'feed_movements', 'farm_tasks', 'upkeep_items') and updated_at > '2026-12-29T00:00:00+00:00';
  `,
  // Version 22: what is known, and what is not. Of a mating, whether its day was worked out
  // from the birth (1) or said by a person (0). Of what came into a stock, whether it was
  // counted there and not bought (not empty), once so much of it had been used that day: a stock
  // that was neither counted nor bought is not known, which is another thing than an empty one.
  //
  // What was noted before this keeps what it says: of its matings nobody can tell any more
  // (null), and an entry of a stock is a purchase, as it was called then.
  //
  // As before, a phone can have read rows that had some of it with an app that did not know
  // it. No server had it before 31 December 2026: what changed since is read again.
  `
  alter table sheep_matings add column mated_on_estimated integer;
  alter table feed_movements add column counted_after real;
  alter table upkeep_records add column counted_after real;

  update sync_cursors set updated_at = '2026-12-31T00:00:00+00:00', row_id = null
    where table_name in ('sheep_matings', 'feed_movements', 'upkeep_records') and updated_at > '2026-12-31T00:00:00+00:00';
  `,
  // Version 23: what somebody counted of a stock, as they saw it (on_hand), and where in its day
  // a movement belongs, when it is known (happened_at): what is left is the last count and what
  // came in and was used after it (see stock-counts.ts). And of a notification, for which animals
  // it was: it is only said to be done by the records of these (see notice-outcomes.ts). And of a
  // task that was planned from an entry of the upkeep, which entry and which work of it: these say
  // whether it is planned for a day already, and never its title (see planned.ts). Of a task from
  // before this nobody can tell, and it stays a task like the others.
  //
  // What waits here to be sent was noted on this phone, and it knows when: of the day itself that
  // is where it belongs. A count that waits says what was seen, where nothing is known to have
  // been used before it. Where something is, also when it was taken back since, nobody can tell
  // any more: that stock is counted once more. One that was given a cost since was bought.
  //
  // As before, a phone can have read rows that had some of it with an app that did not know
  // it. No server had it before 31 December 2026: what changed since is read again.
  `
  alter table feed_movements add column on_hand real;
  alter table feed_movements add column happened_at text;
  alter table upkeep_records add column on_hand real;
  alter table upkeep_records add column happened_at text;
  create index feed_movements_counts_idx on feed_movements (feed_item_id) where counted_after is not null;
  create index upkeep_records_counts_idx on upkeep_records (item_id) where counted_after is not null;
  alter table notifications add column animals text;
  alter table farm_tasks add column planned_item_id text;
  alter table farm_tasks add column planned_act text;
  alter table farm_tasks add column plan_id text;
  create index farm_tasks_planned_idx on farm_tasks (planned_item_id, due_on) where planned_item_id is not null;

  update feed_movements set counted_after = null where counted_after is not null and quantity > 0
    and exists (select 1 from feed_purchase_costs c where c.movement_id = feed_movements.id and c.deleted_at is null);
  update upkeep_records set counted_after = null where counted_after is not null and quantity > 0
    and exists (select 1 from finance_entries f where f.upkeep_record_id = upkeep_records.id and f.deleted_at is null);
  update feed_movements set happened_at = created_at where updated_at is null and substr(created_at, 1, 10) = recorded_on;
  update upkeep_records set happened_at = created_at where updated_at is null and kind in ('purchase', 'usage') and substr(created_at, 1, 10) = done_on;
  update feed_movements set on_hand = max(round(quantity - counted_after, 2), 0) where counted_after is not null and not exists (
    select 1 from feed_movements u where u.feed_item_id = feed_movements.feed_item_id and u.kind = 'usage' and u.recorded_on < feed_movements.recorded_on);
  update upkeep_records set on_hand = max(round(quantity - counted_after, 2), 0) where counted_after is not null and not exists (
    select 1 from upkeep_records u where u.item_id = upkeep_records.item_id and u.kind = 'usage' and u.done_on < upkeep_records.done_on);
  -- A correction of a count that still waits is one of what was seen.
  update feed_movements set local_changes = json_set(json_remove(local_changes, '$.quantity', '$.counted_after'), '$.on_hand',
      max(round(json_extract(local_changes, '$.quantity') - coalesce(json_extract(local_changes, '$.counted_after'), counted_after), 2), 0))
    where on_hand is not null and updated_at is not null and json_type(local_changes, '$.quantity') is not null;
  update upkeep_records set local_changes = json_set(json_remove(local_changes, '$.quantity', '$.counted_after'), '$.on_hand',
      max(round(json_extract(local_changes, '$.quantity') - coalesce(json_extract(local_changes, '$.counted_after'), counted_after), 2), 0))
    where on_hand is not null and updated_at is not null and json_type(local_changes, '$.quantity') is not null;

  update sync_cursors set updated_at = '2026-12-31T00:00:00+00:00', row_id = null
    where table_name in ('feed_movements', 'upkeep_records', 'notifications', 'farm_tasks') and updated_at > '2026-12-31T00:00:00+00:00';
  `,
  // Version 24: of a notification, which entry of each animal asked for it. Only what came after that
  // very one can be the answer (see notice-outcomes.ts). Of those from before this nobody can tell. Of a
  // cleaning that somebody planned, the last day on which it was done as far as they knew (see planned-work.ts),
  // and where several people planned it, who wrote which of its notes (see planned.ts).
  //
  // As before, a phone can have read rows that had some of it with an app that did not know it. No server
  // had it before 1 January 2027: what changed since is read again.
  `
  alter table notifications add column asked_by text;
  alter table farm_tasks add column planned_after text;
  alter table farm_tasks add column notes_by text;

  update sync_cursors set updated_at = '2027-01-01T00:00:00+00:00', row_id = null
    where table_name in ('notifications', 'farm_tasks') and updated_at > '2027-01-01T00:00:00+00:00';
  `,
];
