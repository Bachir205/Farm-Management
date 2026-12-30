// The payments of buyers that came to this phone without the sale they are for. The sale may
// have been taken back. Or this phone read the sales a moment before the other phone of the
// owner sent this one, and the payments a moment after. Which of the two it is shows once
// both have been read as they stood at one moment (see holdTogether in pull.ts): until then
// nobody is asked what the money was.
import type { DatabaseCalls, LocalDatabase } from "../db/local-database";

import type { ServerRow } from "./rows.ts";

// The payment that an entry says what it was (see settlePayment). An app of before this did
// not name it: what such an app left to be sent says so with an id of nothing, and the farm
// works out which one it was (0032_payments_settled_once.sql).
const nothingSaid = "00000000-0000-0000-0000-000000000000";
export const settledBy = ({ replaces_id: said }: ServerRow): string | null => (typeof said === "string" && said !== nothingSaid ? said : null);

// Puts a payment down to be looked at again, when it has just come and its sale is not here.
export async function notePayment(transaction: DatabaseCalls, row: ServerRow): Promise<void> {
  if (row.sale_terms_id === null || row.deleted_at !== null) {
    return;
  }
  await transaction.run(
    `insert or ignore into payments_to_check (id, farm_id)
     select f.id, f.farm_id from finance_entries f where f.id = ? and not exists (
       select 1 from sheep s join sheep_prices p on p.sheep_id = s.id
       where s.id = f.sheep_id and s.status = 'sold' and s.deleted_at is null and p.deleted_at is null and p.sale_id = s.sale_id
         and p.sale_terms is not null and json_extract(p.sale_terms, '$.id') = f.sale_terms_id)`,
    [row.id],
  );
}

// The sales and the payments of a farm were read as they stood at one moment: a payment that
// has no sale now has lost it. The screens then say another word of it.
export const paymentsAreChecked = (database: LocalDatabase, farmId: string): Promise<void> =>
  database.inOneTransaction(async (transaction) => {
    if ((await transaction.run("delete from payments_to_check where farm_id = ?", [farmId])) > 0) {
      transaction.changed(["finance_entries"]);
    }
  });

// In SQL, whether this phone has the price of another sale than the one it has of the animal.
// The server never has: the app was closed between the two.
export const isApart = (sheepId: string): string => `exists (
  select 1 from sheep s join sheep_prices p on p.sheep_id = s.id
  where s.id = ${sheepId} and s.local_state = 'synced' and p.local_state = 'synced' and p.deleted_at is null and p.sale_price is not null and p.sale_id is not s.sale_id)`;
