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
  // The columns that say yes or no: the integer 1 or 0 on the phone, and what the
  // server calls a boolean (see toServer).
  booleans?: readonly string[];
};

// What a person can choose of what they are told (see 0028_notifications.sql).
const preferences = [
  ...(["enabled", "urgent", "health", "breeding", "stocks", "cleaning", "equipment", "tasks", "money"] as const),
  ...(["health_days", "breeding_days", "cleaning_days", "equipment_days", "task_days", "money_days"] as const),
  ...(["morning", "morning_at", "evening_at", "quiet_from", "quiet_until", "urgent_anytime"] as const),
  ...(["money_details", "money_monthly", "keep_days", "time_zone"] as const),
] as const;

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
  sheep: {
    columns: [
      "id",
      "farm_id",
      "tag_number",
      "name",
      "breed",
      "colors",
      "traits",
      "sex",
      "birth_date",
      "sire_id",
      "dam_id",
      "status",
      "height_cm",
      "body_length_cm",
      "width_cm",
      "purchase_date",
      "sale_date",
      "sale_id",
      "death_date",
      "photo_path",
      "notes",
      "created_at",
      "updated_at",
      "deleted_at",
    ],
    key: ["id"],
    // An animal is entered on the phone of whoever stands beside it, owner or worker.
    creatable: [
      "id",
      "farm_id",
      "tag_number",
      "name",
      "breed",
      "colors",
      "traits",
      "sex",
      "birth_date",
      "sire_id",
      "dam_id",
      "status",
      "height_cm",
      "body_length_cm",
      "width_cm",
      "purchase_date",
      "sale_date",
      "sale_id",
      "death_date",
      "photo_path",
      "notes",
      "deleted_at",
    ],
    // Everything that is said of an animal can be corrected. It never changes farm.
    changeable: [
      "tag_number",
      "name",
      "breed",
      "colors",
      "traits",
      "sex",
      "birth_date",
      "sire_id",
      "dam_id",
      "status",
      "height_cm",
      "body_length_cm",
      "width_cm",
      "purchase_date",
      "sale_date",
      "sale_id",
      "death_date",
      "photo_path",
      "notes",
      "deleted_at",
    ],
  },
  sheep_weight_records: {
    columns: ["id", "farm_id", "sheep_id", "measured_on", "weight_kg", "notes", "created_at", "updated_at", "deleted_at"],
    key: ["id"],
    creatable: ["id", "farm_id", "sheep_id", "measured_on", "weight_kg", "notes", "deleted_at"],
    // A weight noted by mistake is corrected or removed. It stays with its animal.
    changeable: ["measured_on", "weight_kg", "notes", "deleted_at"],
  },
  sheep_prices: {
    columns: ["sheep_id", "farm_id", "purchase_price", "sale_price", "sale_id", "sale_terms", "created_at", "updated_at", "deleted_at"],
    // One row per animal, under the animal's own id: a price set twice is one row.
    key: ["sheep_id"],
    creatable: ["sheep_id", "farm_id", "purchase_price", "sale_price", "sale_id", "sale_terms", "deleted_at"],
    changeable: ["purchase_price", "sale_price", "sale_id", "sale_terms", "deleted_at"],
  },
  feed_items: {
    columns: [
      "id",
      "farm_id",
      "name",
      "unit",
      "pack_unit",
      "pack_size",
      "species",
      "low_stock_days",
      "notes",
      "stopped_on",
      "created_at",
      "updated_at",
      "deleted_at",
    ],
    key: ["id"],
    // A kind of feed is entered on the phone of whoever keeps the stock, owner or worker.
    creatable: ["id", "farm_id", "name", "unit", "pack_unit", "pack_size", "species", "low_stock_days", "notes", "stopped_on", "deleted_at"],
    // Everything said of it can be corrected. It never changes farm.
    changeable: ["name", "unit", "pack_unit", "pack_size", "species", "low_stock_days", "notes", "stopped_on", "deleted_at"],
  },
  feed_movements: {
    columns: [
      "id",
      "farm_id",
      "feed_item_id",
      "kind",
      "quantity",
      // Of what came in: it was counted there and not bought. What somebody saw is on_hand. The first of these, like the
      // quantity, is for the apps of before: the farm works both out (see 0041_counted_stays_counted.sql).
      "counted_after",
      "on_hand",
      "recorded_on",
      // Where in that day, when it is known (see stock-counts.ts).
      "happened_at",
      "species",
      "notes",
      // Who noted it, and who else noted the same: the server's word (see shared-work.ts).
      "done_by",
      "note_id",
      "also_noted",
      "noted_with",
      "my_word",
      "created_at",
      "updated_at",
      "deleted_at",
    ],
    key: ["id"],
    creatable: [
      "id",
      "farm_id",
      "feed_item_id",
      "kind",
      "quantity",
      "counted_after",
      "on_hand",
      "recorded_on",
      "happened_at",
      "species",
      "notes",
      "note_id",
      "noted_with",
      "my_word",
      "deleted_at",
    ],
    // A movement noted by mistake is corrected or removed. It stays with its item and keeps its kind.
    changeable: ["quantity", "counted_after", "on_hand", "recorded_on", "happened_at", "species", "notes", "note_id", "noted_with", "my_word", "deleted_at"],
  },
  feed_purchase_costs: {
    columns: ["movement_id", "farm_id", "total_cost", "created_at", "updated_at", "deleted_at"],
    // One row per purchase, under the purchase's own id: a cost set twice is one row.
    key: ["movement_id"],
    creatable: ["movement_id", "farm_id", "total_cost", "deleted_at"],
    changeable: ["total_cost", "deleted_at"],
  },
  feed_rounds: {
    columns: ["id", "farm_id", "name", "species", "notes", "created_at", "updated_at", "deleted_at"],
    key: ["id"],
    // What is given together each day is written down by whoever gives it, owner or worker.
    creatable: ["id", "farm_id", "name", "species", "notes", "deleted_at"],
    changeable: ["name", "species", "notes", "deleted_at"],
  },
  feed_round_items: {
    columns: ["id", "farm_id", "round_id", "feed_item_id", "quantity", "place", "created_at", "updated_at", "deleted_at"],
    // Worked out from its round and its feed: two phones that add the same feed make one line (see shared-ids.ts).
    key: ["id"],
    creatable: ["id", "farm_id", "round_id", "feed_item_id", "quantity", "place", "deleted_at"],
    // A line stays in its round, with its feed: another feed is another line.
    changeable: ["quantity", "place", "deleted_at"],
  },
  sheep_health_records: {
    columns: [
      "id",
      "farm_id",
      "sheep_id",
      "kind",
      "title",
      "recorded_on",
      "next_due_on",
      "withdrawal_until",
      "plan_review",
      "emergency",
      "notes",
      "created_at",
      "updated_at",
      "deleted_at",
    ],
    key: ["id"],
    // With the moment it was noted, which the phone alone knows: of two notes of
    // one vaccine on one day, the last one says when the next is due. By the
    // clock of the server it would be that of whichever phone synced last.
    creatable: [
      "id",
      "farm_id",
      "sheep_id",
      "kind",
      "title",
      "recorded_on",
      "next_due_on",
      "withdrawal_until",
      "plan_review",
      "emergency",
      "notes",
      "created_at",
      "deleted_at",
    ],
    // An event noted by mistake is corrected or removed. It stays with its animal.
    changeable: ["kind", "title", "recorded_on", "next_due_on", "withdrawal_until", "plan_review", "emergency", "notes", "deleted_at"],
  },
  sheep_matings: {
    columns: [
      "id",
      "farm_id",
      "ewe_id",
      "ram_id",
      "mated_on",
      // Whether that day was worked out from the birth. Empty, nobody can tell (see 0039_known_or_not.sql).
      "mated_on_estimated",
      "expected_lambing_on",
      "status",
      "lambed_on",
      "stillborn_count",
      "notes",
      "created_at",
      "updated_at",
      "deleted_at",
    ],
    key: ["id"],
    creatable: [
      "id",
      "farm_id",
      "ewe_id",
      "ram_id",
      "mated_on",
      "mated_on_estimated",
      "expected_lambing_on",
      "status",
      "lambed_on",
      "stillborn_count",
      "notes",
      "deleted_at",
    ],
    // A mating stays with its ewe: the rest of it can be corrected, and its lambing recorded.
    changeable: ["ram_id", "mated_on", "mated_on_estimated", "expected_lambing_on", "status", "lambed_on", "stillborn_count", "notes", "deleted_at"],
    booleans: ["mated_on_estimated"],
  },
  farm_tasks: {
    columns: [
      "id",
      "farm_id",
      "title",
      "kind",
      "species",
      "due_on",
      "completed_at",
      "health_kind",
      "health_title",
      "health_next_due_on",
      "health_withdrawal_until",
      "notes",
      "due_at",
      "remind_before",
      "repeat_days",
      "important",
      "assigned_to",
      // The server alone says who did what, and who gave it to whom (see 0024_washing.sql): never sent.
      "completed_by",
      "assigned_by",
      // Who else said that it is done (see shared-work.ts).
      "note_id",
      "also_noted",
      "my_word",
      // The entry of the upkeep that it was planned from, which work of it, which plan this is (see planned.ts), and the last
      // day on which that was done, as far as whoever planned it knew: said as it is entered, and never again.
      "planned_item_id",
      "planned_act",
      "plan_id",
      "planned_after",
      // Its notes by whoever wrote them, where several people planned it: the farm signs them.
      "notes_by",
      "created_at",
      "updated_at",
      "deleted_at",
    ],
    key: ["id"],
    creatable: [
      "id",
      "farm_id",
      "title",
      "kind",
      "species",
      "due_on",
      "completed_at",
      "health_kind",
      "health_title",
      "health_next_due_on",
      "health_withdrawal_until",
      "notes",
      "due_at",
      "remind_before",
      "repeat_days",
      "important",
      "assigned_to",
      "note_id",
      "my_word",
      "planned_item_id",
      "planned_act",
      "plan_id",
      "planned_after",
      "notes_by",
      "deleted_at",
    ],
    // A task is corrected, done, and removed when it was entered by mistake.
    changeable: [
      "title",
      "kind",
      "species",
      "due_on",
      "completed_at",
      "health_kind",
      "health_title",
      "health_next_due_on",
      "health_withdrawal_until",
      "notes",
      "notes_by",
      "due_at",
      "remind_before",
      "repeat_days",
      "important",
      "assigned_to",
      "note_id",
      "my_word",
      "deleted_at",
    ],
    booleans: ["important"],
  },
  farm_task_animals: {
    columns: ["id", "task_id", "sheep_id", "farm_id", "done_at", "health_record_id", "done_by", "created_at", "updated_at", "deleted_at"],
    key: ["id"],
    creatable: ["id", "task_id", "sheep_id", "farm_id", "done_at", "health_record_id", "deleted_at"],
    // An animal stays on its task: it is ticked, unticked, or taken off the task.
    changeable: ["done_at", "health_record_id", "deleted_at"],
  },
  upkeep_items: {
    columns: [
      "id",
      "farm_id",
      "kind",
      "name",
      "species",
      "flock_group",
      "every_days",
      "first_due_on",
      "unit",
      "low_stock",
      "essential",
      "notes",
      "stopped_on",
      // The list of sheep to wash once that it was before (see makeRegular): said as it is entered, and never again.
      "from_task_id",
      "created_at",
      "updated_at",
      "deleted_at",
    ],
    key: ["id"],
    // A tool, something to clean, a supply or a washing is entered by whoever looks after it, owner or worker.
    creatable: [
      "id",
      "farm_id",
      "kind",
      "name",
      "species",
      "flock_group",
      "every_days",
      "first_due_on",
      "unit",
      "low_stock",
      "essential",
      "notes",
      "stopped_on",
      "from_task_id",
      "deleted_at",
    ],
    // Everything said of it can be corrected. A tool never becomes a cleaning.
    changeable: ["name", "species", "flock_group", "every_days", "first_due_on", "unit", "low_stock", "essential", "notes", "stopped_on", "deleted_at"],
    booleans: ["essential"],
  },
  upkeep_item_animals: {
    columns: ["id", "farm_id", "item_id", "sheep_id", "created_at", "updated_at", "deleted_at"],
    key: ["id"],
    // A sheep that was picked for a washing. Picked again after it was taken off, it is a new row.
    creatable: ["id", "farm_id", "item_id", "sheep_id", "deleted_at"],
    changeable: ["deleted_at"],
  },
  sheep_washes: {
    columns: ["id", "farm_id", "sheep_id", "item_id", "washed_on", "notes", "done_by", "created_at", "updated_at", "deleted_at"],
    key: ["id"],
    // With the moment it was noted, which says whose wash of one day is shown.
    creatable: ["id", "farm_id", "sheep_id", "item_id", "washed_on", "notes", "created_at", "deleted_at"],
    // Its day is corrected, and one noted by mistake is removed. It stays with its sheep and its washing.
    changeable: ["washed_on", "notes", "deleted_at"],
  },
  upkeep_records: {
    columns: [
      "id",
      "farm_id",
      "item_id",
      "kind",
      "done_on",
      // Of a supply (see feed_movements).
      "happened_at",
      "quantity",
      "counted_after",
      "on_hand",
      "urgent",
      "notes",
      "done_by",
      "created_at",
      "updated_at",
      "deleted_at",
    ],
    key: ["id"],
    // With the moment it was noted, as for the care: of a problem and a repair
    // of one day, the last one says whether the tool is broken.
    creatable: [
      "id",
      "farm_id",
      "item_id",
      "kind",
      "done_on",
      "happened_at",
      "quantity",
      "counted_after",
      "on_hand",
      "urgent",
      "notes",
      "created_at",
      "deleted_at",
    ],
    // What was noted by mistake is corrected or removed. It stays with its entry.
    changeable: ["kind", "done_on", "happened_at", "quantity", "counted_after", "on_hand", "urgent", "notes", "deleted_at"],
    booleans: ["urgent"],
  },
  finance_entries: {
    columns: [
      "id",
      "farm_id",
      "kind",
      "category",
      "amount",
      "entered_on",
      "species",
      "sheep_id",
      "health_record_id",
      "upkeep_record_id",
      "upkeep_item_id",
      "sale_terms_id",
      "replaces_id",
      "notes",
      "created_at",
      "updated_at",
      "deleted_at",
    ],
    // What something cost is under the id of that very thing: two phones of the owner that both set it make one row.
    // So is what the owner says of a payment whose sale was taken back (see answerId).
    key: ["id"],
    creatable: [
      "id",
      "farm_id",
      "kind",
      "category",
      "amount",
      "entered_on",
      "species",
      "sheep_id",
      "health_record_id",
      "upkeep_record_id",
      "upkeep_item_id",
      "sale_terms_id",
      "replaces_id",
      "notes",
      "deleted_at",
    ],
    // An entry is corrected or removed. An expense never becomes an income, and a cost stays with what it paid for.
    // For which sale the money is changes only where two people answered that question (see settlePayment).
    changeable: ["category", "amount", "entered_on", "species", "sheep_id", "sale_terms_id", "notes", "deleted_at"],
  },
  notification_preferences: {
    columns: ["farm_id", "user_id", ...preferences, "created_at", "updated_at"],
    // One row for a person in a farm: two of their phones that both make it make one.
    key: ["farm_id", "user_id"],
    creatable: ["farm_id", "user_id", ...preferences],
    changeable: preferences,
    booleans: [
      ...["enabled", "urgent", "health", "breeding", "stocks", "cleaning", "equipment", "tasks", "money"],
      ...["morning", "urgent_anytime", "money_details", "money_monthly"],
    ],
  },
  notifications: {
    columns: [
      "id",
      "farm_id",
      "user_id",
      "kind",
      "category",
      "priority",
      "item_key",
      "stage",
      "day",
      "details",
      // For which animals, by their ids, where it is of some, and by which entry of each (see notice-outcomes.ts).
      "animals",
      "asked_by",
      "read_at",
      "opened_at",
      "dismissed_at",
      "resolved_at",
      "created_at",
      "updated_at",
    ],
    key: ["id"],
    // The server writes what a person is told. They say what they have seen of it.
    creatable: [],
    changeable: ["read_at", "opened_at", "dismissed_at"],
  },
} as const satisfies Record<string, SyncedTable>;

export type SyncedTableName = keyof typeof syncedTables;

// The order the phone's changes are sent in: a table comes after the tables
// its rows point to. A new table goes here too (the tests look for it). Within
// the flock a dependency walk puts new parents before edits of older lambs.
export const pushedTables: readonly SyncedTableName[] = [
  "farms",
  "farm_members",
  "sheep",
  "sheep_weight_records",
  "sheep_prices",
  "sheep_health_records",
  "sheep_matings",
  "feed_items",
  "feed_rounds",
  "feed_round_items",
  "feed_movements",
  "feed_purchase_costs",
  // After the animals and the health events the rows of their animals point to.
  "farm_tasks",
  "farm_task_animals",
  "upkeep_items",
  "upkeep_item_animals",
  // The sheep that were washed before the word that the washing is over.
  "sheep_washes",
  "upkeep_records",
  // After everything that something can be paid for.
  "finance_entries",
  // A person's own, after all that is the farm's.
  "notification_preferences",
  "notifications",
];

// What says something of a person's own reading, and nothing of the farm. It goes to
// the server with the rest, but nobody is told that it waits, or asked about it before
// they sign out.
export const readingMarks: readonly SyncedTableName[] = ["notifications"];

// A row as the server takes it: a yes or a no is one there, and a number here.
export function toServer<Value>(tableName: SyncedTableName, values: Record<string, Value>): Record<string, Value | boolean> {
  const { booleans = [] }: SyncedTable = syncedTables[tableName];
  return Object.fromEntries(
    Object.entries(values).map(([column, value]) => [column, booleans.includes(column) && value !== null ? Number(value) !== 0 : value]),
  );
}

// One question to the server: the rows of a table that have this value in this
// column, in the order of their last change. The phone remembers how far it
// has read each one.
export type Feed = {
  table: SyncedTableName;
  scope: { column: string; value: string };
  // The column that orders rows changed at the same moment (every row written
  // in one request has the same updated_at). With the column of the scope it
  // holds the whole key of the table, so no two rows share a place.
  orderedBy: string;
  // The table of the entries that the rows belong to, and the column by which they are
  // read and put on the phone together with them (see FarmFeed).
  of?: SyncedTableName;
  together?: string;
};

// The farms this person belongs to, or has belonged to: a membership that the
// owner has ended is still theirs to read, which is how a phone learns of it.
export const membershipsOf = (userId: string): Feed => ({
  table: "farm_members",
  scope: { column: "user_id", value: userId },
  orderedBy: "farm_id",
});

// What a farm is made of, in the order it is asked for. A new table of the
// farm goes here.
//
// `of` names the entries that the rows belong to, when the screens would
// misread an entry without them: whether an animal may be sold is in its care,
// what is left of a feed is in its movements. They come right after their
// entries here, and such an entry is put on the phone once they are there (see
// pullEntries in pull.ts). What a purchase cost comes before the purchases, so
// that none is shown without its cost.
//
// `together` is for the feeds that say something only together: that an animal was
// sold, for how much and on which terms, and what its buyer paid since. It names the
// column of the sale: a row without one has no part in this. They are read as they
// stood at one moment, and put on the phone in one go (see holdTogether in pull.ts).
//
// `ownRows` names the column that holds a person when the table has rows of
// the person's own that outlive the farm on their phone: their membership,
// which says that it has ended. `ownerOnly` is for what only the owner of the
// farm may have: money (the prices of the animals, what the feed cost, what the
// farm spends and gets). A worker's phone never asks for those rows and never
// holds one (the server would not give them either).
export type FarmFeed = {
  table: SyncedTableName;
  scopeColumn: string;
  orderedBy: string;
  of?: SyncedTableName;
  together?: string;
  ownRows?: string;
  ownerOnly?: true;
};

export const farmFeeds: readonly FarmFeed[] = [
  { table: "farms", scopeColumn: "id", orderedBy: "id" },
  { table: "farm_members", scopeColumn: "farm_id", orderedBy: "user_id", ownRows: "user_id" },
  { table: "sheep", scopeColumn: "farm_id", orderedBy: "id", together: "sale_id" },
  { table: "sheep_prices", scopeColumn: "farm_id", orderedBy: "sheep_id", of: "sheep", together: "sale_id", ownerOnly: true },
  // Before the supplies too: a purchase that is there without its cost is one the owner is asked for.
  { table: "finance_entries", scopeColumn: "farm_id", orderedBy: "id", of: "sheep", together: "sale_terms_id", ownerOnly: true },
  { table: "sheep_weight_records", scopeColumn: "farm_id", orderedBy: "id", of: "sheep" },
  { table: "sheep_health_records", scopeColumn: "farm_id", orderedBy: "id", of: "sheep" },
  { table: "sheep_matings", scopeColumn: "farm_id", orderedBy: "id", of: "sheep" },
  // After the animals and their care, which the rows of a checklist name.
  { table: "farm_tasks", scopeColumn: "farm_id", orderedBy: "id" },
  { table: "farm_task_animals", scopeColumn: "farm_id", orderedBy: "id", of: "farm_tasks" },
  { table: "feed_items", scopeColumn: "farm_id", orderedBy: "id" },
  { table: "feed_purchase_costs", scopeColumn: "farm_id", orderedBy: "movement_id", of: "feed_items", ownerOnly: true },
  { table: "feed_movements", scopeColumn: "farm_id", orderedBy: "id", of: "feed_items" },
  // After the feeds that their lines name.
  { table: "feed_rounds", scopeColumn: "farm_id", orderedBy: "id" },
  { table: "feed_round_items", scopeColumn: "farm_id", orderedBy: "id", of: "feed_rounds" },
  { table: "upkeep_items", scopeColumn: "farm_id", orderedBy: "id" },
  { table: "upkeep_item_animals", scopeColumn: "farm_id", orderedBy: "id", of: "upkeep_items" },
  // As they are sent: a washing that is over never comes before those that were washed for it.
  { table: "sheep_washes", scopeColumn: "farm_id", orderedBy: "id", of: "upkeep_items" },
  { table: "upkeep_records", scopeColumn: "farm_id", orderedBy: "id", of: "upkeep_items" },
  // Last: nothing of the farm waits for what this person was told. The server gives each their own rows alone.
  { table: "notification_preferences", scopeColumn: "farm_id", orderedBy: "user_id" },
  { table: "notifications", scopeColumn: "farm_id", orderedBy: "id" },
];

// The tables that hold money. Only the owner of a farm reads them, writes them on a phone, and sends them.
export const holdsMoney = (tableName: SyncedTableName): boolean => farmFeeds.some((feed) => feed.table === tableName && feed.ownerOnly);

// The feeds of a farm for someone who is its owner, or a worker in it. Whoever
// calls says which: there is no usual answer to "may this phone hold the money?".
export const feedsOfFarm = (farmId: string, isOwner: boolean): Feed[] =>
  farmFeeds
    .filter((feed) => isOwner || !feed.ownerOnly)
    .map((feed) => ({
      table: feed.table,
      scope: { column: feed.scopeColumn, value: farmId },
      orderedBy: feed.orderedBy,
      ...(feed.of ? { of: feed.of } : {}),
      ...(feed.together ? { together: feed.together } : {}),
    }));
