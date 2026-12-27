// Sends what waits, and asks what became of what was sent.
//
// What to send, when, and how often to try is decided by the database (see
// 0028_notifications.sql). This only carries: it is handed the notifications, gives them
// to Expo in groups, and says for each how it went. Expo answers with a ticket, which
// says that it has the message. A quarter of an hour later the receipt says whether
// Google or Apple took it from there. Whether the phone showed it, nobody says.
//
// It does not know how the database and Expo are reached: the tests give their own.
import { messageOf, type Job, type Message } from "./messages.ts";

export type Settled = { delivery: number; ticket?: string; ok?: true; error?: string; retry?: boolean; after?: number };

export type Server = {
  claim: (most: number) => Promise<Job[]>;
  settle: (results: Settled[]) => Promise<void>;
  claimReceipts: (most: number) => Promise<{ delivery: number; ticket: string }[]>;
  settleReceipts: (results: Settled[]) => Promise<void>;
};

// An answer of Expo, whatever it says. It throws when there is none.
export type Answer = { status: number; body: unknown; retryAfter?: number };
export type Expo = { send: (messages: Message[]) => Promise<Answer>; receipts: (ids: string[]) => Promise<Answer> };

export type Report = { sent: number; failed: number; receipts: number };

// As many as Expo takes in one request, and as many as are asked of the database at once.
const messagesInOne = 100;
const jobsInOne = 500;
const receiptsInOne = 1000;

// What no other try would change: the phone has no such registration any more, the
// message is wrong, or the keys of the app are. Anything else may go better later.
const forGood = ["DeviceNotRegistered", "MessageTooBig", "InvalidCredentials", "MismatchSenderId", "DeveloperError"];

const groupsOf = <Item>(items: Item[], size: number): Item[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));

type Said = { status?: unknown; id?: unknown; message?: unknown; details?: { error?: unknown } } | null | undefined;
const errorOf = (said: Said) => (typeof said?.details?.error === "string" ? said.details.error : "refused");
const failure = (delivery: number, error: string, after?: number): Settled => ({
  delivery,
  error,
  retry: !forGood.includes(error),
  ...(after === undefined ? {} : { after }),
});

// Sends one group, and gives what is to be noted of each of its messages.
async function sendGroup(expo: Expo, jobs: Job[], now: () => number): Promise<Settled[]> {
  let answer: Answer;
  try {
    answer = await expo.send(jobs.map((job) => messageOf(job, now())));
  } catch {
    return jobs.map((job) => failure(job.delivery, "offline"));
  }
  // Busy, down, or closed to this project for now: the same for every message.
  if ([401, 403, 408, 429].includes(answer.status) || answer.status >= 500) {
    return jobs.map((job) => failure(job.delivery, `expo ${answer.status}`, answer.retryAfter));
  }
  const body = answer.body as { data?: Said[]; errors?: { code?: unknown }[] } | null;
  if (answer.status >= 400) {
    // One message that Expo cannot take has the whole group refused: the others are not to pay for it.
    const [first, ...others] = groupsOf(jobs, Math.ceil(jobs.length / 2));
    if (first && others.length > 0) {
      return [...(await sendGroup(expo, first, now)), ...(await sendGroup(expo, others.flat(), now))];
    }
    const code = body?.errors?.[0]?.code;
    return jobs.map((job) => ({ delivery: job.delivery, error: typeof code === "string" ? code : `expo ${answer.status}`, retry: false }));
  }
  const tickets = body?.data;
  if (!Array.isArray(tickets) || tickets.length !== jobs.length) {
    return jobs.map((job) => failure(job.delivery, "unreadable"));
  }
  return jobs.map((job, index) => {
    const ticket = tickets[index];
    return ticket?.status === "ok" && typeof ticket.id === "string" ? { delivery: job.delivery, ticket: ticket.id } : failure(job.delivery, errorOf(ticket));
  });
}

// Asks for the receipts of some tickets. One that is not there yet is asked for again.
async function askReceipts(expo: Expo, asked: { delivery: number; ticket: string }[]): Promise<Settled[]> {
  let answer: Answer;
  try {
    answer = await expo.receipts(asked.map(({ ticket }) => ticket));
  } catch {
    return [];
  }
  const given = answer.status === 200 ? (answer.body as { data?: Record<string, Said> } | null)?.data : undefined;
  return asked.flatMap(({ delivery, ticket }): Settled[] => {
    const receipt = given && Object.prototype.hasOwnProperty.call(given, ticket) ? given[ticket] : undefined;
    return !receipt ? [] : receipt.status === "ok" ? [{ delivery, ok: true }] : [failure(delivery, errorOf(receipt))];
  });
}

// Goes on until nothing is left or until `until`: the next minute then goes on.
export async function run(server: Server, expo: Expo, { until, now = Date.now }: { until: number; now?: () => number }): Promise<Report> {
  const report: Report = { sent: 0, failed: 0, receipts: 0 };
  while (now() < until) {
    const jobs = await server.claim(jobsInOne);
    for (const group of groupsOf(jobs, messagesInOne)) {
      // Noted group by group: what comes after may take too long, and must not make this one go twice.
      const results = await sendGroup(expo, group, now);
      await server.settle(results);
      const sent = results.filter((result) => result.ticket !== undefined).length;
      report.sent += sent;
      report.failed += results.length - sent;
    }
    if (jobs.length < jobsInOne) {
      break;
    }
  }
  while (now() < until) {
    const asked = await server.claimReceipts(receiptsInOne);
    const results = asked.length > 0 ? await askReceipts(expo, asked) : [];
    if (results.length > 0) {
      await server.settleReceipts(results);
      report.receipts += results.length;
    }
    if (asked.length < receiptsInOne) {
      break;
    }
  }
  return report;
}
