export type Recipient = {
  registration: string;
  token: string;
  language: string;
  farm_name?: string;
  care?: number;
  births?: number;
  feed?: number;
  cleaning?: number;
  equipment?: number;
  // Of a test message, as this phone wants to hear it.
  channel?: string;
  silent?: boolean;
};

export function message(row: Recipient) {
  const french = row.language === "fr";
  const counts = [row.care, row.births, row.feed, row.cleaning, row.equipment];
  const names = french ? ["Soins", "Agnelages", "Stocks bas", "Nettoyage", "Matériel"] : ["Health checks", "Lambings", "Low stocks", "Cleaning", "Equipment"];
  const summary = counts
    .map((count, index) => (count ? `${names[index]}: ${count}` : null))
    .filter(Boolean)
    .join(" · ");
  return {
    to: row.token,
    channelId: row.channel ?? "reminders",
    sound: row.silent ? null : "default",
    title: row.farm_name ?? "Farm Management",
    body: summary || (french ? "Les notifications fonctionnent sur ce téléphone." : "Notifications are working on this phone."),
    // By this the app knows a test that has come through, and a second one takes the place of the first.
    ...(row.channel ? { tag: "test", collapseId: "test", data: { kind: "test" } } : {}),
  };
}

type Ticket = { status: string; details?: { error?: string } };
export async function deliver(
  rows: Recipient[],
  send: (batch: ReturnType<typeof message>[]) => Promise<Ticket[]>,
  retire: (recipient: Recipient) => Promise<void>,
) {
  let sent = 0;
  for (let start = 0; start < rows.length; start += 100) {
    const batch = rows.slice(start, start + 100);
    // One batch that does not go, or one registration that cannot be removed,
    // must not keep the reminders of the phones that follow. What did not go
    // counts as failed, and a registration left behind is found again tomorrow.
    let tickets: Ticket[];
    try {
      tickets = await send(batch.map(message));
    } catch {
      continue;
    }
    for (const [i, row] of batch.entries()) {
      if (tickets[i]?.status === "ok") sent++;
      else if (tickets[i]?.details?.error === "DeviceNotRegistered") {
        try {
          await retire(row);
        } catch {
          // The next phones still have their reminders to get.
        }
      }
    }
  }
  return { sent, failed: rows.length - sent };
}
