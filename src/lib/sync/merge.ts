// What becomes of a row that both sides have written: the phone, whose changes
// the server has not taken yet, and the server, which gives the row as it has it.
//
// Nothing here reads or writes. rows.ts brings what each side says, with what
// this phone sent and never had an answer to, and stores the verdict.
import type { SqlValue } from "../db/local-database";

import { unanswered, type Attempt } from "./attempts.ts";
import { answerIn, careColumns, confirmedIn, saysUndone } from "./care-answers.ts";
import { settledBy } from "./payments.ts";
import { addedTo, isPlanned, isPlannedTwice, notesListed, type PlanNote } from "./planned.ts";
import { bothRowsSay } from "./sale-facts.ts";
import { momentInOrder } from "./server-time.ts";
import { hasNote, isDone, noteColumns, notesOf, sharedIn, wordIn, written, type Word as Asked } from "./shared-work.ts";
import { isWorkedOut } from "../db/shared-ids.ts";
import type { Refusal } from "./push.ts";

// A row with the columns of the server.
export type ServerRow = Record<string, SqlValue>;

// The columns of a row that the phone has changed, each with the value the
// server had before: what the phone's column local_changes holds, as JSON.
export type LocalChanges = Record<string, SqlValue>;

// True when the object itself has this entry: "toString" is in every object.
export const has = (object: object, name: string) => Object.prototype.hasOwnProperty.call(object, name);

// What was given to an animal, its day, its two dates and any question about
// them are one care: a correction of one part was made with the others in
// view, and so was a removal. What a task plans is one care in the same way,
// and what a purchase cost is one decision with its removal. So is an entry of
// the money of the farm: an amount is that of its day, of what it was for, of
// whom it was for and of the sale it was paid for.
const healthCare: readonly string[] = [...careColumns, "deleted_at"];
const plannedCare: readonly string[] = ["health_kind", "health_title", "health_next_due_on", "health_withdrawal_until", "deleted_at"];
const wholeCost: readonly string[] = ["total_cost", "deleted_at"];
const wholeEntry: readonly string[] = ["category", "amount", "entered_on", "species", "sheep_id", "sale_terms_id", "deleted_at"];
// A pack is a word and what one holds: a bag of 50 is not a bale of 50.
const wholePack: readonly string[] = ["pack_unit", "pack_size"];

// Where in its day something belongs is said of that day alone (see stock-counts.ts).
const itsMoment: Record<string, readonly string[]> = { feed_movements: ["recorded_on", "happened_at"], upkeep_records: ["done_on", "happened_at"] };

// The columns that hold only together with these ones. Two people who each
// changed some of them made two decisions: a person chooses between them, no
// merge does. A note on an event says nothing of its care, but needs the event.
export function decidedWith(table: string, fields: readonly string[]): readonly string[] {
  if (table === "sheep_health_records" || table === "finance_entries") {
    const whole = table === "finance_entries" ? wholeEntry : healthCare;
    return fields.some((field) => whole.includes(field)) ? whole : fields.length > 0 ? ["deleted_at"] : [];
  }
  if (table === "feed_purchase_costs") {
    return fields.length > 0 ? wholeCost : [];
  }
  if (table === "feed_items") {
    return fields.some((field) => wholePack.includes(field)) ? wholePack : [];
  }
  if (has(itsMoment, table)) {
    return fields.some((field) => itsMoment[table].includes(field)) ? itsMoment[table] : [];
  }
  return table === "farm_tasks" && fields.some((field) => plannedCare.includes(field)) ? plannedCare : [];
}

// Rows that two people can remove by the same decision, each at a moment of
// their own. The amounts of an animal are not among them: only the server puts
// that row away, with the sale it was for.
const removedAlike = [
  "farm_members",
  "sheep",
  "sheep_weight_records",
  "sheep_health_records",
  "sheep_matings",
  "feed_items",
  "feed_movements",
  "feed_purchase_costs",
  "feed_rounds",
  "feed_round_items",
  "farm_tasks",
  "upkeep_items",
  "upkeep_records",
  "upkeep_item_animals",
  "sheep_washes",
  "finance_entries",
];
const bothRemoved = ({ tableName, mine, theirs, before, madeHere }: Meeting) =>
  removedAlike.includes(tableName) && theirs.deleted_at !== null && mine.deleted_at !== null && (madeHere || has(before, "deleted_at"));

// The same value, or the same moment written by the phone and by the server.
export const sameValue = (column: string, first: SqlValue | undefined, second: SqlValue | undefined) =>
  first === second || (column.endsWith("_at") && typeof first === "string" && typeof second === "string" && Date.parse(first) === Date.parse(second));

// Two people who stopped using the same feed or the same tool, or who marked
// the same task done, each at a moment of their own, took one decision: what
// the server has stands. `before` is what this phone had in view: a feed that
// was stopped already, and that only this phone stopped anew, is another matter.
const endsOnce: Record<string, string> = { feed_items: "stopped_on", farm_tasks: "completed_at", upkeep_items: "stopped_on" };
const endedAlike = (table: string, column: string, mine: SqlValue | undefined, theirs: SqlValue | undefined, before: SqlValue | undefined) =>
  endsOnce[table] === column && mine != null && theirs != null && !sameValue(column, theirs, before);

// True when these own changes of a care are what the server's row says
// already: someone else decided the same, and there is nothing left to ask.
const decidedAlike = (table: string, own: readonly string[], mine: ServerRow, theirs: ServerRow) =>
  decidedWith(table, own).length > 0 &&
  (mine.deleted_at === null) === (theirs.deleted_at === null) &&
  own.every((column) => sameValue(column, mine[column], theirs[column]));

// A sale, its price and what was received of it are one decision.
const saleHalf: readonly string[] = ["sale_price", "sale_id", "sale_terms"];

// The outcome and both dates are one decision, never independent patches.
export function coupledColumns(table: string, fields: string[]) {
  if (table === "sheep_prices" && fields.some((field) => saleHalf.includes(field))) {
    return [...new Set([...fields, ...saleHalf])];
  }
  const together = decidedWith(table, fields);
  if (together.length > 0) {
    return [...new Set([...fields, ...together])];
  }
  const exit = ["status", "sale_date", "death_date", "sale_id"];
  return table === "sheep" && fields.some((field) => exit.includes(field)) ? [...new Set([...fields, ...exit])] : fields;
}

// What goes to the server with a change of these columns. The price and its sale
// go together, but the terms only when this phone changed them: after an update
// of the app it can have a price whose terms it has not read yet, and would send
// that nobody owes anything.
export const sentColumns = (table: string, fields: string[]) =>
  coupledColumns(table, fields).filter((column) => column !== "sale_terms" || fields.includes(column));

// A price row that the farm had archived when an amount was written on it, and
// that says nothing of a sale: its empty sale half is not the person's word.
export const saysNoSale = (price: ServerRow, before: LocalChanges) => price.sale_price === null && price.sale_id === null && has(before, "deleted_at");

export const conflict: Refusal = { code: "conflict", message: "Another device changed this value." };
// Two people made one task regular, and not in the same way (see regularId).
export const madeTwice: Refusal = { code: "madeTwice", message: "Another device made this task regular otherwise." };
const otherSale: Refusal = { code: "saleChanged", message: "Sale changed." };
// What two people wrote beside one planned work is too long for one task (see besideThePlan).
export const notesApart: Refusal = { code: "notesApart", message: "The notes of two people are too long for one task." };
// The farm has not taken the sale of an animal, or its return: what that says
// of the price waits with the animal. The phone answers this itself.
export const saleFirst: Refusal = { code: "conflict", message: "Resolve the animal's sale before setting its price." };

// The two sides of one row.
type Meeting = {
  tableName: string;
  changeable: readonly string[];
  // The phone's row and the server's.
  mine: ServerRow;
  theirs: ServerRow;
  before: LocalChanges;
  // This phone made the row, and did not know that the server has it. Then
  // nothing says what was changed: the server had nothing (see isMadeHere).
  madeHere: boolean;
  revision: number;
  // The account that the phone belongs to, where a row says who noted it (see shared-work.ts).
  me: string | null;
};

// A row of the server that is not the answer to a change this phone sent.
export type Reading = Meeting & {
  // pull      it came with a reading of the farm
  // found     a request about the row changed nothing, and this is what stands there
  // conflict  the server refused a tick or an undo, and this is what stands there
  source: "pull" | "found" | "conflict";
  // What this phone sent of the row without an answer.
  flight: Attempt | null;
  // The phone's changes wait to be sent. False when the server refused them.
  waiting: boolean;
  // The event as a tick wrote it that has no answer yet.
  given: ServerRow | null;
  // The event goes with a tick or an undo: the answer to that rules on it.
  ticked: boolean;
  // The task has animals: it is completed when the server says so.
  hasAnimals: boolean;
  // The price is not for the sale that the animal has now.
  saleMoved: boolean;
  // The server's price is for a sale that was taken back on this phone, which
  // the server has not heard of yet. It ends with that sale.
  saleEnded: boolean;
};

// What stays the phone's: the columns that go on waiting, each with what the
// server has instead. `values` is for the few that must say something else than
// either side did. A refusal is for the person to settle, nothing is sent then.
export type Verdict = { changes: LocalChanges; values: ServerRow; refusal: Refusal | null };

const nothingLeft = (): Verdict => ({ changes: {}, values: {}, refusal: null });

// An answer about a care waits whole. A reading in the meantime leaves what
// the person confirmed together: the care, its day and its two dates. Only
// the server's ruling on that very answer takes their place, all at once.
const isAnswering = ({ tableName, mine }: Meeting) => tableName === "sheep_health_records" && answerIn(mine.plan_review) !== null;

// The question about a care is the server's to ask: the phone always shows the
// one that stands. A removal that still waits keeps what it says in its place.
const undoStands = ({ mine, theirs }: Meeting) => saysUndone(mine.plan_review) && mine.deleted_at !== null && theirs.deleted_at === null;

// What the server's row says once it has taken these values.
export function effectOf(values: ServerRow): ServerRow {
  const answer = answerIn(values.plan_review);
  if (answer) {
    return { ...confirmedIn(answer), plan_review: null };
  }
  const { plan_review: said, ...others } = values;
  return saysUndone(said) ? others : values;
}

// What this phone asks of a row beside its values, as long as the server has not heard it.
const askedIn = ({ mine, before, madeHere }: Meeting): Asked | null => (madeHere || has(before, "my_word") ? wordIn(mine.my_word) : null);

// What a row of a stock says for the apps of before, where somebody counted what there was: the farm
// works that out from all that it has (0041_counted_stays_counted.sql), and what was seen says the rest.
const ofACount: readonly string[] = ["quantity", "counted_after"];
const isCounted = (row: ServerRow) => row.on_hand != null;

// The columns that no two sides have to settle: who noted what is worked out by itself, and
// so is whether the work ends when a person takes back only what they noted.
const isSettledWithNotes = (meeting: Meeting, column: string): boolean => {
  if (ofACount.includes(column) && isCounted(meeting.mine) && isCounted(meeting.theirs)) {
    return true;
  }
  const shared = sharedIn(meeting.tableName);
  return shared !== null && (noteColumns.includes(column) || (column === shared.ends && askedIn(meeting)?.asks === "back"));
};

// A press that is taken back on a feeding that the farm has removed. The farm may count that
// press on another row of the same turn, as somebody else had noted that first, and this phone
// need not have heard of it: the word goes there by way of this row (0033_work_noted_twice.sql),
// of which nothing else is left to say.
function wordPassedOn(meeting: Meeting): Verdict | null {
  const { tableName, mine, theirs } = meeting;
  const asked = askedIn(meeting);
  return tableName === "feed_movements" && theirs.deleted_at !== null && asked?.asks === "back" && isWorkedOut(String(theirs.id))
    ? { changes: { my_word: theirs.my_word }, values: { my_word: mine.my_word }, refusal: null }
    : null;
}

// Work that several people can have noted, each without knowing of the others (see
// shared-work.ts), once the rest of the row is weighed. `requests` is what this phone sent of it.
//
// A note that is taken back goes, and nothing else: the work ends when it was the only one.
// Work that somebody else noted first stays theirs, and the farm is told that this person
// noted the same. Work that the farm no longer has, or never had, is there again as theirs.
function withNotes(meeting: Meeting, verdict: Verdict, requests: readonly ServerRow[]): Verdict {
  const { tableName, mine, theirs, before, madeHere, me } = meeting;
  const shared = sharedIn(tableName);
  if (!shared) {
    return verdict;
  }
  const { ends } = shared;
  const isThere = (note: SqlValue) => hasNote(tableName, theirs, { person: me, id: note as string | null });
  const changes = { ...verdict.changes };
  const values = { ...verdict.values };
  let { refusal } = verdict;
  const keep = (column: string, value: SqlValue) => {
    changes[column] = theirs[column];
    values[column] = value;
  };
  const asked = askedIn(meeting);
  const isFeeding = ends === "deleted_at";
  // Said of the feeding as it stands: one that was noted with it is given up. What goes with a note is there with the note.
  if (!madeHere && asked === null && has(before, "noted_with") && mine.noted_with !== theirs.noted_with) {
    keep("noted_with", mine.noted_with);
  }

  if (asked?.asks === "back") {
    const going = isDone(tableName, theirs) ? asked.notes.filter(isThere) : [];
    if (going.length === 0) {
      // Nothing of it is there. What this phone made then never was the farm's: that is somebody else's.
      return wordPassedOn(meeting) ?? (madeHere && isFeeding ? nothingLeft() : { changes, values, refusal });
    }
    keep("my_word", written({ asks: "back", notes: going }));
    if (notesOf(tableName, theirs).length === going.length && !isDone(tableName, mine)) {
      keep(ends, mine[ends]);
      // Somebody has corrected it since: taking the note back would take that away too.
      const isCorrected = (column: string) => !has(before, column) && ![mine, ...requests].some((row) => row[column] === theirs[column]);
      if (isFeeding && ["quantity", "recorded_on", "notes"].some(isCorrected)) refusal = conflict;
    }
    return { changes, values, refusal };
  }
  if (asked?.asks === "all" || asked?.asks === "unbegun") {
    if (has(changes, asked.asks === "all" ? ends : "deleted_at")) keep("my_word", mine.my_word);
    return { changes, values, refusal };
  }

  // What this person noted, and the farm may not have heard.
  const isNoted = asked?.asks === "also" || madeHere || has(before, "note_id") || (!isFeeding && has(before, ends));
  if (!isNoted || !isDone(tableName, mine)) {
    return { changes, values, refusal };
  }
  const note = asked?.asks === "also" ? asked.note : mine.note_id;
  if (has(changes, ends) || (asked?.asks === "also" && !isDone(tableName, theirs) && (isFeeding || theirs.deleted_at === null))) {
    keep(ends, mine[ends]);
    keep("note_id", note);
    if (isFeeding) keep("noted_with", mine.noted_with);
  } else if (refusal === null && isDone(tableName, theirs) && !isThere(note) && !has(changes, "quantity")) {
    keep("my_word", written({ asks: "also", note: note as string | null }));
    // With what else was noted in that press: it can still be on its way when this arrives.
    if (isFeeding && mine.noted_with !== null && mine.noted_with !== theirs.noted_with) keep("noted_with", mine.noted_with);
  }
  return { changes, values, refusal };
}

// What this phone sent of a row: the values, and the revision the phone's row
// had. `shown` is the row as the phone showed it until the same run read
// another version and sent the values for that one: what came on the screen
// only then has not been seen by someone who types at that very moment.
// `known` says that the server had this already and wrote nothing: its row is
// what others have made of it since.
export type Sent = { values: ServerRow; revision: number; shown?: ServerRow; known?: boolean };

// Of several notes that are taken back the server hears the first (see Word in shared-work.ts).
// This is the row once it has: with those that are still to be said, or null when there is none.
function withoutTheFirst(meeting: Meeting): Meeting | null {
  const asked = askedIn(meeting);
  return asked?.asks === "back" && asked.notes.length > 1
    ? { ...meeting, mine: { ...meeting.mine, my_word: written({ asks: "back", notes: asked.notes.slice(1) }) } }
    : null;
}

// The server's answer to what this phone sent. When the row has not changed
// since, the server has everything. When it has, each column that no longer
// says what was sent is a change again, for the next time: the last thing the
// person did is what counts, also when it was to put a value back.
//
// A care is the exception (see decidedWith): when the server's row brings
// another care than the one the person had in view, what the phone says of it
// is kept whole and refused. Someone sees both before either takes the
// other's place.
export function afterReply(meeting: Meeting, sent: Sent): Verdict {
  const { tableName, changeable, mine, theirs, before, madeHere, revision } = meeting;
  const answering = isAnswering(meeting);
  const own = (
    answering ? [] : madeHere ? changeable.filter((column) => has(sent.values, column) && mine[column] !== sent.values[column]) : Object.keys(before)
  ).filter((column) => !isSettledWithNotes(meeting, column));
  if (revision === sent.revision && !answering) {
    const next = withoutTheFirst(meeting);
    return next ? withNotes(next, nothingLeft(), [sent.values]) : nothingLeft();
  }
  if (bothRemoved(meeting)) {
    return wordPassedOn(meeting) ?? nothingLeft();
  }
  if (decidedAlike(tableName, own, mine, theirs)) {
    return nothingLeft();
  }
  const ruled = answering && sent.values.plan_review === mine.plan_review;
  const inView = (column: string): SqlValue =>
    has(sent.values, column) ? sent.values[column] : sent.shown ? sent.shown[column] : madeHere ? null : has(before, column) ? before[column] : mine[column];
  const decision = decidedWith(tableName, own);
  const competing =
    decision.some((column) => !sameValue(column, theirs[column], inView(column))) &&
    decision.some((column) => column !== "plan_review" && !sameValue(column, theirs[column], mine[column]));

  const changes: LocalChanges = {};
  let refusal = competing ? conflict : null;
  const columns = madeHere ? changeable : coupledColumns(tableName, [...Object.keys(before), ...Object.keys(sent.values)]);
  for (const column of new Set(columns)) {
    if (mine[column] === theirs[column] || isSettledWithNotes(meeting, column)) continue;
    // Terms that this phone neither changed nor sent are the farm's (see sentColumns).
    if (column === "sale_terms" && !madeHere && !has(before, column) && !has(sent.values, column)) continue;
    if (answering && careColumns.includes(column)) {
      if (!ruled) changes[column] = theirs[column];
      continue;
    }
    if (answering && column === "deleted_at" && !has(before, column)) {
      // Someone removed the event, and an answer says nothing of that: it never
      // brings care back. One that the server had before was given while the
      // event was there. Any other was given without knowing: they are told.
      if (ruled && sent.known) continue;
      refusal = conflict;
    }
    if (!madeHere && endedAlike(tableName, column, mine[column], theirs[column], before[column])) continue;
    if (column === "plan_review" && !undoStands(meeting)) continue;
    // What the phone still says as it sent it: the server's answer stands. It
    // can lengthen a withdrawal, or give a sale its own mark.
    const asSent = has(sent.values, column) && mine[column] === sent.values[column];
    if (asSent && !(competing && decision.includes(column))) continue;
    changes[column] = theirs[column];
  }
  return withNotes(meeting, { changes, values: {}, refusal }, [sent.values]);
}

type Word = "mine" | "theirs" | "conflict";

// Tables where the last word to reach the server counts, as nobody had to see
// the other's. A line of a checklist has rules of its own on the server.
const lastOneWins = ["farms", "farm_members", "farm_task_animals"];

// What is one person's own, on all their phones: what they have read, and what they
// want to be told. Nobody else has a word on it and there is nothing to settle: the
// last choice counts, and what was read on one phone is read on the others. Of a row
// that two of their phones made, an empty column is one that nobody has chosen.
const ofOnePerson = ["notifications", "notification_preferences"];
function ownWord({ tableName, changeable, mine, theirs, before, madeHere }: Reading): Verdict {
  const said = madeHere ? changeable.filter((column) => mine[column] !== null) : Object.keys(before);
  const stands = (column: string) => sameValue(column, mine[column], theirs[column]) || (tableName === "notifications" && theirs[column] !== null);
  return { changes: Object.fromEntries(said.filter((column) => !stands(column)).map((column) => [column, theirs[column]])), values: {}, refusal: null };
}

// What the person had in view when they changed this column: what the server's
// row said then. Of a row this phone made that is what it sent first.
const inViewOf =
  ({ before, mine, madeHere }: Meeting, asked: readonly ServerRow[]) =>
  (column: string): SqlValue =>
    madeHere ? (asked[0]?.[column] ?? null) : has(before, column) ? before[column] : mine[column];

// The two sides say something else of these columns, which hold only together.
// What the person had in view decides, and what this phone sent of them
// without hearing whether it arrived.
function weigh(reading: Reading, asked: readonly ServerRow[], group: readonly string[]): Word {
  const { tableName, theirs, source, flight, waiting, ticked, revision } = reading;
  const inView = inViewOf(reading, asked);
  const shows = (request: ServerRow, columns: readonly string[]) =>
    columns.every((column) => sameValue(column, theirs[column], has(request, column) ? request[column] : inView(column)));
  const about = (request: ServerRow) => group.some((column) => has(request, column));
  // The server has what this phone sent: what the person said after that goes on.
  if (asked.some((request) => about(request) && shows(request, group))) {
    return "mine";
  }
  if (shows({}, group)) {
    // A list that this phone made regular is still there: nobody brings one back, so that never
    // arrived. Whether somebody has begun it, the farm asks itself (0033_work_noted_twice.sql).
    if (askedIn(reading)?.asks === "unbegun") {
      return "mine";
    }
    // The server says what the person had in view. Usually nobody touched it.
    // But when this very change was sent before, it may have arrived, and
    // someone may have put the old value back: sending it again would undo
    // that. Not when an earlier request is seen to have arrived instead.
    const last = asked[asked.length - 1];
    const mayHaveArrived = flight?.revision === revision && last !== undefined && about(last);
    const anotherArrived = asked.slice(0, -1).some((request) => shows(request, Object.keys(request)));
    return mayHaveArrived && !anotherArrived ? "conflict" : "mine";
  }
  // Someone else changed it, before or after what this phone sent.
  if (asked.some(about)) {
    return "conflict";
  }
  if (ticked) {
    return "mine";
  }
  // A change that is not on its way yet would match the server's row at the
  // next sending, although the person never saw what stands there now. One
  // that was refused is with the person already.
  return source !== "pull" || (waiting && !lastOneWins.includes(tableName)) ? "conflict" : "mine";
}

// The column of the amount in a row that someone else can have made too: what something
// cost, under the id of that very thing, and what a round gives, or gave on a day, or what was
// counted of a stock, under an id that both phones worked out (see shared-ids.ts). Null for any
// other row: its id was drawn here, and nobody else has made it.
function amountUnderSharedKey(tableName: string, row: ServerRow): string | null {
  if (tableName === "feed_purchase_costs") {
    return "total_cost";
  }
  if (tableName === "feed_movements" || tableName === "feed_round_items" || tableName === "upkeep_records") {
    return !isWorkedOut(String(row.id)) ? null : isCounted(row) ? "on_hand" : "quantity";
  }
  return tableName === "finance_entries" && [row.health_record_id, row.upkeep_record_id, row.upkeep_item_id].some((id) => id != null) ? "amount" : null;
}

const ofOneDay = (mine: ServerRow, theirs: ServerRow) => mine.recorded_on === theirs.recorded_on && mine.done_on === theirs.done_on;
// Two people who saw the same of a stock on one day have counted it once, whatever each of them knew of what had been used.
const isSameCount = (mine: ServerRow, theirs: ServerRow): boolean =>
  isCounted(mine) && isCounted(theirs) && Math.round(Number(mine.on_hand) * 100) === Math.round(Number(theirs.on_hand) * 100) && ofOneDay(mine, theirs);

// The moment in its day of what two people noted alike, each on their own phone. A feeding was given before
// either of them noted it: the first one is nearer. A count holds since the later one, who saw as much
// again. One that has none is of the end of the day. Nobody is asked about that.
function momentOfBoth(mine: ServerRow, theirs: ServerRow): Word {
  const [ours, others] = [mine.happened_at, theirs.happened_at].map((moment) => (typeof moment === "string" ? momentInOrder(moment) : null));
  if (isCounted(mine)) {
    return others !== null && (ours === null || ours > others) ? "mine" : "theirs";
  }
  return ours !== null && (others === null || ours < others) ? "mine" : "theirs";
}

// Something that is done regularly and was made of a task: only then does it have an id that was worked out.
const isMadeRegular = (tableName: string, row: ServerRow) => tableName === "upkeep_items" && isWorkedOut(String(row.id));

// What was planned here and somewhere else under one id, while the farm has put the first one off
// or removed it since: they are two, and the one of this phone takes another id (see planned.ts).
export const isOtherPlan = (tableName: string, mine: ServerRow, theirs: ServerRow): boolean =>
  isPlannedTwice(tableName, mine, theirs) && mine.deleted_at === null && (theirs.deleted_at !== null || theirs.due_on !== mine.due_on);

// The same work, planned for the same day on two phones: one task, in the words of whoever was
// there first. What this person changed of theirs since they planned it goes on, unless the farm's
// was changed there too. Once one of the two has done it, it is done. And the notes are both kept (see besideThePlan).
function wordOnPlan({ mine, theirs, before }: Meeting, column: string): Word {
  if (column === "completed_at") {
    return mine.completed_at === null ? "theirs" : "mine";
  }
  if (!has(before, column)) {
    return "theirs";
  }
  const isUntouched = sameValue("created_at", theirs.created_at, theirs.updated_at) || sameValue(column, theirs[column], before[column]);
  return isUntouched ? "mine" : "conflict";
}

// The notes of a work that several people planned. Those of this phone that the farm does not have yet go beside the ones that
// are there, whatever became of these in the meantime: that is no question for a person, unless they are too long together.
// Null where this phone has none to add, or its person has written all of it anew: that is a correction like any other.
const ofThePlan: readonly string[] = ["notes", "notes_by"];
function besideThePlan({ tableName, mine, theirs, before, madeHere, me }: Meeting): Verdict | null {
  const isTwice = madeHere && isPlannedTwice(tableName, mine, theirs);
  const ofThisPhone: PlanNote = { plans: [String(mine.plan_id)], by: me, text: mine.notes as string | null };
  const own = isTwice ? [ofThisPhone] : !madeHere && isPlanned(tableName, mine) && has(before, "notes_by") ? notesListed(mine) : null;
  if (own === null) {
    return null;
  }
  const added = addedTo(theirs, own);
  if (added === null) {
    return nothingLeft();
  }
  return added.isTooLong
    ? { changes: { notes: theirs.notes }, values: { notes: added.text }, refusal: notesApart }
    : { changes: { notes: theirs.notes, notes_by: theirs.notes_by }, values: { notes: added.notes, notes_by: added.notes_by }, refusal: null };
}

// The same for a row this phone made: the server has it from a request whose
// answer was lost. What the person changed since goes on, unless someone else
// changed the same.
function weighNew(reading: Reading, asked: readonly ServerRow[], group: readonly string[]): Word {
  const { tableName, mine, theirs, source } = reading;
  const shows = (request: ServerRow) => group.every((column) => sameValue(column, theirs[column], request[column]));
  // What the owner says of a payment whose sale was taken back (see settlePayment). Two
  // phones that do not say the same made two decisions, also when one is that it was
  // given back: what one of them says never takes the place of the other by itself.
  if (tableName === "finance_entries" && settledBy(mine) !== null) {
    return asked.some(shows) ? "mine" : "conflict";
  }
  // A feeding that the farm has put away, and that never had this press: somebody else took
  // theirs back, and what this phone sent of it did not arrive. It is there again as this one's.
  const isTheirsAlone = (note: SqlValue) => sharedIn(tableName) !== null && !hasNote(tableName, theirs, { person: reading.me, id: note as string | null });
  if (tableName === "feed_movements" && theirs.deleted_at !== null && mine.deleted_at === null && isTheirsAlone(mine.note_id)) {
    return "mine";
  }
  // What a task became when it was made regular: another phone can have done the same (see
  // regularId). What both say alike is no question. What they say otherwise is one for a
  // person, also when the farm has removed it since. But where it was stopped since, it is, and
  // what this phone took back before it was ever sent leaves the other one's alone.
  if (isMadeRegular(tableName, mine)) {
    if (asked.some(shows)) {
      return "mine";
    }
    if (asked.length === 0 && mine.deleted_at !== null) {
      return "theirs";
    }
    return !group.includes("stopped_on") ? "conflict" : mine.stopped_on === null ? "theirs" : "mine";
  }
  // The sheep of it are those of the list: one that was taken off since is off it.
  if (tableName === "upkeep_item_animals" && isWorkedOut(String(mine.id))) {
    return theirs.deleted_at === null ? "mine" : "theirs";
  }
  const amount = amountUnderSharedKey(tableName, mine);
  if (amount) {
    // One row for each thing: another phone can have made it as well. One that is no
    // more over there is made again by this one, and one that this person took back
    // is the other's.
    if (asked.some(shows)) {
      return "mine";
    }
    if (theirs.deleted_at === null && mine.deleted_at === null && isSameCount(mine, theirs)) {
      return "theirs";
    }
    if (asked.length === 0) {
      return theirs.deleted_at !== null ? "mine" : mine.deleted_at !== null ? "theirs" : "conflict";
    }
    const clearedSince =
      theirs.deleted_at !== null && mine.deleted_at === null && mine[amount] === theirs[amount] && asked.some((request) => request[amount] === mine[amount]);
    return clearedSince ? "theirs" : "conflict";
  }
  if (asked.length === 0) {
    return source === "conflict" ? "conflict" : "mine";
  }
  const since = group.filter((column) => column !== "plan_review" && asked.some((request) => !sameValue(column, mine[column], request[column])));
  if (since.length === 0 || decidedAlike(tableName, since, mine, theirs)) {
    return "theirs";
  }
  return asked.some(shows) || lastOneWins.includes(tableName) ? "mine" : "conflict";
}

// A row read from the server. The columns the phone has changed keep the
// phone's value, and remember the server's new one as what was there before. A
// change the server has already (made on another phone too, or sent in a
// request whose answer was lost) is no longer one. Where someone else changed
// the same thing, or may have, the phone's word is kept and a person decides.
export function afterReading(reading: Reading): Verdict {
  const { tableName, changeable, mine, theirs, before, madeHere, source, flight, waiting, given, ticked, hasAnimals } = reading;
  if (ofOnePerson.includes(tableName)) {
    return ownWord(reading);
  }
  const asked = flight ? unanswered(flight).map(effectOf) : [];
  const answering = isAnswering(reading);
  // The removal of a worker was sent, and the worker is in the farm: they were
  // invited again since. An old removal never ends a newer membership.
  const invitedAgain =
    tableName === "farm_members" && has(before, "deleted_at") && theirs.deleted_at === null && asked.some((request) => typeof request.deleted_at === "string");
  // The answer to a question arrived, and someone removed the event after it.
  const answeredThenRemoved =
    answering &&
    theirs.deleted_at !== null &&
    asked.some((request) => has(request, "withdrawal_until") && careColumns.every((column) => !has(request, column) || request[column] === theirs[column]));
  if (invitedAgain || answeredThenRemoved) {
    return nothingLeft();
  }
  // The same work was planned on another phone. What was taken back here before it was ever sent was this phone's alone.
  const isSamePlan = madeHere && isPlannedTwice(tableName, mine, theirs);
  if (isSamePlan && mine.deleted_at !== null) {
    return nothingLeft();
  }
  if (bothRemoved(reading)) {
    return wordPassedOn(reading) ?? nothingLeft();
  }
  if (tableName === "sheep_prices") {
    return priceAfterReading(reading, asked);
  }

  const differs = (column: string) => !sameValue(column, mine[column], theirs[column]);
  // Who wrote which note the farm says, but for one that this phone has to add.
  const beside = besideThePlan(reading);
  const isSettled = (column: string) => isSettledWithNotes(reading, column) || column === "notes_by" || (beside !== null && ofThePlan.includes(column));
  const own = (
    madeHere
      ? changeable.filter(differs)
      : answering
        ? ["deleted_at", ...Object.keys(before).filter((column) => !careColumns.includes(column))]
        : Object.keys(before)
  ).filter((column) => !isSettled(column));
  const wordOn = (column: string, group: readonly string[]): Word => {
    const said = own.filter((each) => group.includes(each));
    if (
      group.every((each) => each === "plan_review" || !differs(each)) ||
      decidedAlike(tableName, said, mine, theirs) ||
      endedAlike(tableName, column, mine[column], theirs[column], before[column])
    ) {
      return "theirs";
    }
    if (column === "completed_at" && hasAnimals) {
      return source === "found" ? "theirs" : "mine";
    }
    if (tableName === "farm_members" && column === "deleted_at" && theirs.deleted_at === null) {
      return source === "found" || waiting ? "conflict" : "mine";
    }
    if (tableName === "farm_task_animals" && source === "conflict") {
      return "mine";
    }
    // The order of a list is nothing that a person has to settle: the last one who changed it is right.
    if (tableName === "feed_round_items" && column === "place") {
      return madeHere ? "theirs" : "mine";
    }
    if (given && madeHere) {
      return mine[column] === given[column] ? "theirs" : "mine";
    }
    if (isSamePlan) {
      return wordOnPlan(reading, column);
    }
    if (madeHere && column === "happened_at" && isWorkedOut(String(mine.id)) && ofOneDay(mine, theirs)) {
      // Where one of the two has taken it away, the moment goes with whatever becomes of that.
      if (mine.deleted_at !== null) return "theirs";
      if (theirs.deleted_at !== null) return weighNew(reading, asked, ["deleted_at"]) === "mine" ? "mine" : "theirs";
      return momentOfBoth(mine, theirs);
    }
    return madeHere ? weighNew(reading, asked, group) : weigh(reading, asked, group);
  };

  const changes: LocalChanges = {};
  let refusal: Refusal | null = null;
  for (const column of own) {
    const group = given && madeHere ? [column] : coupledColumns(tableName, [column]).filter((each) => !answering || !careColumns.includes(each));
    const word = wordOn(column, group);
    if (word === "theirs") continue;
    if (word === "conflict") refusal = madeHere && isMadeRegular(tableName, mine) ? madeTwice : conflict;
    for (const each of group) {
      // What goes on to the server is only what the person changed: the rest
      // follows the server. What a person has to settle stays whole.
      const settled = word === "mine" && (ticked || waiting);
      const kept = each !== "plan_review" && (madeHere || !settled || has(before, each));
      if (kept && differs(each)) changes[each] = theirs[each];
    }
  }
  if (has(changes, "deleted_at") && undoStands(reading)) {
    changes.plan_review = theirs.plan_review;
  }
  if (answering) {
    for (const column of careColumns) {
      if (mine[column] !== theirs[column]) changes[column] = theirs[column];
    }
  }
  return withNotes(reading, { changes: { ...changes, ...beside?.changes }, values: { ...beside?.values }, refusal: refusal ?? beside?.refusal ?? null }, asked);
}

const purchaseHalf: readonly string[] = ["purchase_price"];

// The two amounts of an animal are one row, under the animal's own id: two
// phones of the owner may each have made it. The amounts are two decisions,
// each weighed by itself, and an amount nobody typed is not one: it never
// clears the other phone's.
//
// The sale price belongs to one sale. When that sale is taken back, the server
// archives the row, or empties its sale half when the row holds a purchase
// price too: so a purchase price that arrived is never on an archived row.
// What an archived row says is over, and an amount written after that opens
// the row again without it.
function priceAfterReading(reading: Reading, asked: readonly ServerRow[]): Verdict {
  const { mine, theirs, before, madeHere, saleMoved, saleEnded } = reading;
  const inView = inViewOf(reading, asked);
  const archived = theirs.deleted_at !== null;
  const noSale = mine.sale_price === null && mine.sale_id === null;
  // The price of a sale recorded on this phone after the one the server's row is about.
  const newSale =
    mine.sale_id !== null &&
    mine.sale_id !== theirs.sale_id &&
    mine.sale_id !== inView("sale_id") &&
    (archived || (theirs.sale_id === null && theirs.sale_price === null));
  const saidOf = (half: readonly string[]) => half.some((column) => has(before, column) || (madeHere && mine[column] !== null));
  // Neither side has a sale: the farm's row went with the sale, or lost that half.
  const nothingLeftOfIt = noSale && (archived || (theirs.sale_price === null && theirs.sale_id === null));
  const saysSale = saidOf(saleHalf) && !nothingLeftOfIt && !saysNoSale(mine, before);
  const knownSales = [mine.sale_id, inView("sale_id"), ...asked.map((request) => request.sale_id)];
  // The price is of a sale that the farm has taken back, or replaced by another.
  const takenBack = archived && !noSale && mine.sale_id === theirs.sale_id;
  const unknownSale = theirs.sale_id !== null && !knownSales.includes(theirs.sale_id) && (!archived || (!noSale && !newSale));
  const replaced = saysSale && (saleMoved || (!saleEnded && (takenBack || unknownSale)));

  const wordOn = (half: readonly string[], amount: string, said: boolean, isNew: boolean): Word => {
    if (!said || half.every((column) => mine[column] === theirs[column])) {
      return "theirs";
    }
    if (isNew) {
      return "mine";
    }
    if (madeHere) {
      if (archived || asked.some((request) => request[amount] === theirs[amount])) {
        return "mine";
      }
      // A row that someone else just made can lack an amount. But after a lost
      // answer a later clear looks the same as an amount never given: the
      // owner decides.
      return theirs[amount] !== null || (asked.length > 0 && theirs.created_at !== theirs.updated_at) ? "conflict" : "mine";
    }
    if (archived && half.every((column) => theirs[column] === inView(column))) {
      return "mine";
    }
    return weigh(reading, asked, half);
  };
  const purchase = wordOn(purchaseHalf, "purchase_price", saidOf(purchaseHalf), false);

  const changes: LocalChanges = {};
  const values: ServerRow = {};
  // Someone corrected another fact of the very same sale: both stand. After a request about
  // it whose answer was lost, only when the farm has all of it already: a fact that is as
  // it was before may have been put back by someone who saw the change.
  const beforeMine = Object.fromEntries(saleHalf.map((column) => [column, inView(column)]));
  const isOneSale = saysSale && !madeHere && !archived && !replaced && !saleEnded;
  const said = isOneSale ? bothRowsSay(beforeMine, mine, theirs) : null;
  const left = (["sale_price", "sale_terms"] as const).filter((column) => said && said[column] !== theirs[column]);
  const isAsked = asked.some((request) => saleHalf.some((column) => has(request, column)));
  const isBoth = said !== null && !said.inQuestion && (left.length === 0 || !isAsked);
  const sale = isBoth ? "theirs" : wordOn(saleHalf, "sale_price", saysSale, newSale || saleEnded);
  const halves: [readonly string[], Word][] = [
    [purchaseHalf, purchase],
    [saleHalf, sale],
  ];
  for (const [half, word] of halves) {
    for (const column of half) {
      if (word !== "theirs" && mine[column] !== theirs[column]) changes[column] = theirs[column];
    }
  }
  // Also where a person has to choose, only what this phone changed is its word: whoever keeps
  // the name of a buyer does not bring back a price that somebody has corrected since.
  if (said && (isBoth || sale === "conflict")) {
    delete changes.sale_price;
    delete changes.sale_terms;
    for (const column of left) {
      values[column] = said[column];
      changes[column] = theirs[column];
    }
  }
  // Keep a refused sale proposal and its identity together even when the
  // other sale happens to have the same price. The farm's accepted values
  // remain in local_changes for the profile and the owner's discard action.
  if (replaced) {
    for (const column of [...saleHalf, "deleted_at"]) changes[column] = theirs[column];
    return { changes, values, refusal: otherSale };
  }
  const reopens = archived && ((purchase !== "theirs" && mine.purchase_price !== null) || (sale !== "theirs" && !noSale));
  if (reopens) {
    changes.deleted_at = theirs.deleted_at;
    for (const [half, word] of halves) {
      for (const column of half) {
        if (word === "theirs" && theirs[column] !== null) {
          values[column] = null;
          changes[column] = theirs[column];
        }
      }
    }
  }
  return { changes, values, refusal: purchase === "conflict" || sale === "conflict" ? conflict : null };
}
