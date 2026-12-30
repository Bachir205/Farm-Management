import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { useSync } from "@/features/sync/sync-context";
import { useDatabase } from "@/lib/db/database-context";
import type { LocalDatabase } from "@/lib/db/local-database";
import { newId } from "@/lib/db/new-id";
import { useLocalQuery } from "@/lib/db/use-local-query";

import { readCost } from "./cost-records";
import {
  allDays,
  correctEntry,
  correctPayment,
  createEntry,
  daysOf,
  financeTables,
  periodOfMonth,
  readEntry,
  readMissing,
  readMoney,
  readMoneyByAnimal,
  readSales,
  recordPayment,
  removeEntry,
  settlePayment,
  shareOut,
  type EntryValues,
  type FinanceResult,
  type MoneyKind,
  type PaymentValues,
  type Sale,
} from "./finance-records";

// The farm whose money this person may see: the one the app is on, when they are its owner.
function useMyFarm(): string | null {
  const { farm } = useFarm();

  return farm?.role === "owner" ? farm.id : null;
}

// Something of the money of the farm, read from the phone's own database and
// kept up to date. Undefined for the moment the first reading takes, and null for
// anyone but the owner of the farm.
function useMoneyQuery<Result>(read: (database: LocalDatabase, farmId: string) => Promise<Result>, about: string): Result | null | undefined {
  const farmId = useMyFarm();

  return useLocalQuery<Result | null>(financeTables, (local) => (farmId ? read(local, farmId) : Promise.resolve(null)), `${farmId ?? "no farm"} ${about}`).data;
}

// Every line of money the farm ever had, the last one first.
export const useAllMoney = () => useMoneyQuery((local, farmId) => readMoney(local, farmId, allDays), "all");
// Those of one month ("2026-12"), for the card of Home and the tile of the Farm tab.
export const useMoneyOf = (month: string) => useMoneyQuery((local, farmId) => readMoney(local, farmId, periodOfMonth(month)), month);
export const useSales = () => useMoneyQuery(readSales, "sales");
// What is missing of a month ("2026-12") or of a year ("2026"), and of all the days there were.
export const useMissing = (period: string) => useMoneyQuery((local, farmId) => readMissing(local, farmId, daysOf(period)), `missing ${period}`);
export const useAllMissing = () => useMoneyQuery((local, farmId) => readMissing(local, farmId, allDays), "all that is missing");
export const useMoneyByAnimal = () => useMoneyQuery(readMoneyByAnimal, "animals");
// One entry, or one payment, for the form that corrects it. Null when the farm has no such entry (any more).
export const useEntry = (id: string | null) => useMoneyQuery((local, farmId) => (id ? readEntry(local, farmId, id) : Promise.resolve(null)), id ?? "no entry");
// What a record or a tool cost, for the form that corrects it.
export const useCost = (id: string | null) => useMoneyQuery((local) => (id ? readCost(local, id) : Promise.resolve(null)), `cost ${id ?? "of nothing"}`);

// What the screens write about the money. All of it is written on this phone,
// counts at once and is sent when there is a connection: nothing waits for one.
export function useFinanceWriter() {
  const database = useDatabase();
  const { user } = useAuth();
  const farmId = useMyFarm();
  const { syncAfterChange } = useSync();

  const written = async (write: (farmId: string, userId: string) => Promise<FinanceResult>): Promise<FinanceResult> => {
    if (!farmId || !user) {
      return { ok: false, error: "notHere" };
    }
    let result: FinanceResult;
    try {
      result = await write(farmId, user.id);
    } catch {
      // The phone could not write it.
      return { ok: false, error: "notHere" };
    }
    if (result.ok) {
      // On its way to the server, which nobody waits for.
      void syncAfterChange();
    }
    return result;
  };

  return {
    // Enters an expense or an income, under an id made here that it keeps on the server.
    add: (kind: MoneyKind, values: EntryValues) => written((farm, userId) => createEntry(database, { ...values, id: newId(), farmId: farm, userId, kind })),
    // Corrects an entry, or a payment, from what the form was opened with.
    correct: (id: string, values: EntryValues & { opened: EntryValues }) => written((farm) => correctEntry(database, farm, id, values)),
    correctPayment: (id: string, values: PaymentValues & { opened: PaymentValues }) => written((farm) => correctPayment(database, farm, id, values)),
    // Takes one of them back.
    remove: (id: string) => written((farm) => removeEntry(database, farm, id)),
    // Notes what a buyer paid for these sales of theirs: the oldest is paid first.
    pay: (sales: readonly Sale[], { amount, day, notes }: PaymentValues) =>
      written((farm, userId) => {
        const shares = shareOut(amount, sales).map((share) => ({ id: newId(), termsId: share.sale.termsId ?? "", amount: share.amount }));
        return recordPayment(database, { farmId: farm, userId, shares, day, notes });
      }),
    // Says what a payment is whose sale was taken back: for the sale the animal has now, or an income of the farm.
    settle: (id: string, termsId: string | null) => written((farm) => settlePayment(database, farm, id, { termsId })),
  };
}
