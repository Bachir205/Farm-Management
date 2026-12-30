// The rows of this phone as the farm has them, for all that is worked out from
// them: what is left of a feed, the day something is due, what the app reminds of.
//
// A change that waits to be sent counts at once: it is the farm's in a moment.
// One that the server has refused does not. Until the person has settled it, the
// farm and every other phone go by what the server has, which this phone keeps
// beside what the person said (local_changes). And a row that was refused as a new
// one is on no other phone. The server reminds by its own rows (see
// private.reminder_items): this is how the phone reminds of the same.
//
// The screens still show what was refused, for the person to put it right or give
// it up.
import { syncedTables, type SyncedTable, type SyncedTableName } from "./tables.ts";

const asTheFarmHas = (column: string) =>
  `case when local_state = 'refused' and json_type(local_changes, '$.${column}') is not null then json_extract(local_changes, '$.${column}') else ${column} end as ${column}`;

// What takes the place of the table in a question: "from ${farmsRows("sheep")} s".
// Its rows have the columns of the server, in local_changes what waits to be sent, and in
// local_state whether something this phone says of the row was refused.
//
// `of` names the entries that the rows belong to, by which column. As long as the
// farm has not taken an entry itself, the phone's word on it is all there is, and so
// is what was noted for it: its page shows what the person entered.
export function farmsRows(tableName: SyncedTableName, of?: { table: SyncedTableName; by: string }): string {
  const { columns, changeable }: SyncedTable = syncedTables[tableName];
  const ofNewEntry = of ? ` or ${of.by} in (select id from ${of.table} where local_state <> 'synced' and local_state = 'refused' and updated_at is null)` : "";
  return `(select ${columns.map((column) => (changeable.includes(column) ? asTheFarmHas(column) : column)).join(", ")},
      case when local_state = 'pending' then local_changes end as local_changes, local_state
    from ${tableName} where local_state <> 'refused' or updated_at is not null${ofNewEntry})`;
}

// The rows that this phone made and the server refused: the farm has none of them. The
// screens show them apart, to be put right or given up, and count them nowhere.
export const refusedNewRows = (tableName: SyncedTableName): string =>
  `(select * from ${tableName} where local_state <> 'synced' and local_state = 'refused' and updated_at is null)`;
