// What a notification says, in English and in French, from what the server wrote down
// (see 0028_notifications.sql). The app writes the same words over the same rows in the
// list of notifications (src/features/notifications/notification-words.ts), and the
// tests compare the two. Nothing here knows of Deno: the tests run it in Node.

export type Language = "en" | "fr";

// One thing that is told: what it is, how far it has come, and what the words need.
export type Line = {
  kind: string;
  stage: string;
  day: string | null;
  details: Details;
  // Of a payment in a summary: what is still owed in all, for an owner who wants the amounts of
  // their money on a locked screen. The server says it to nobody else (0035_told_as_it_is_now.sql).
  owed?: number | null;
};

// What a buyer owes, by its days (0040_due_or_only_owed.sql): what was to be paid before today
// and the first of its days, what is due today, what comes next and when, what nobody agreed on a
// day for, and all of it. What is nothing is left out. Of how many days the late part is, a server
// says since 0043_late_in_all.sql.
type Amounts = {
  late?: number;
  since?: string;
  lateDays?: number;
  today?: number;
  next?: number;
  nextDay?: string;
  undated?: number;
  total: number;
};

export type Details = {
  id?: string;
  name?: string;
  title?: string;
  count?: number;
  sheep?: string;
  tag?: string;
  tags?: string[];
  care?: string;
  // Of the ewes of a lambing, how many were only mated.
  unconfirmed?: number;
  group?: string;
  days?: number;
  left?: number;
  unit?: string;
  // The hour of a task, "15:00", and who gave it to this person.
  at?: string;
  by?: string;
  buyer?: string;
  month?: string;
  // Of a payment, for that owner alone. A server of before says only what is owed in all.
  amounts?: Amounts | null;
  // Of a summary: of the morning, of the evening, or of what is urgent; how many things, and the first of them.
  slot?: string;
  lines?: Line[];
};

export type Said = { title: string; text: string };

// A phone that wants the names and the amounts of its money on a locked screen.
type Money = { shown: boolean; owed?: number | null };

const languageOf = (language: string): Language => (language === "fr" ? "fr" : "en");

// French counts 0 and 1 as one, English 1 alone.
const isOne = (count: number, language: Language) => (language === "fr" ? Math.abs(count) < 2 : count === 1);

const words = {
  en: {
    care: { vaccination: "Vaccination", deworming: "Deworming" } as Record<string, string>,
    sheep: { all: "all sheep", ewes: "ewes", rams: "rams", lambs: "lambs" } as Record<string, string>,
    ofThem: (count: number) => `${count} sheep`,
    named: (before: string, name: string) => `${before}: ${name}`,
    emergency: "Emergency",
    lambing: "Lambing",
    lambingPossible: "Possible lambing",
    clean: "Clean",
    wash: "Wash",
    service: "Service",
    repair: "Repair",
    urgentRepair: "Urgent repair",
    forYou: "For you",
    out: (name: string) => `${name} is out`,
    low: (name: string) => `${name} is running low`,
    animals: (count: number) => `${count} ${isOne(count, "en") ? "animal" : "animals"}`,
    ewes: (count: number) => `${count} ${isOne(count, "en") ? "ewe" : "ewes"}`,
    onlyMated: "Unconfirmed mating",
    unconfirmed: (count: number) => `${count} unconfirmed ${isOne(count, "en") ? "mating" : "matings"}`,
    toWash: (count: number) => `${count} left to wash`,
    nothingLeft: "Nothing is left",
    daysLeft: (count: number) => `About ${count} ${isOne(count, "en") ? "day" : "days"} of stock left`,
    underOneDay: "Estimated under one day left",
    left: (quantity: string) => `${quantity} left`,
    today: "Due today",
    tomorrow: "Due tomorrow",
    on: (day: string) => `Due ${day}`,
    was: (day: string) => `Was due ${day}`,
    expectedToday: "Expected today",
    expectedTomorrow: "Expected tomorrow",
    expectedOn: (day: string) => `Expected ${day}`,
    wasExpected: (day: string) => `Expected date passed (${day}) · No birth recorded`,
    since: (day: string) => `Broken since ${day}`,
    at: (day: string, hour: string) => `${day} at ${hour}`,
    from: (name: string) => `From ${name}`,
    payment: "Payment to receive",
    followUp: "Suggested follow-up",
    payDay: {
      today: "Due today",
      tomorrow: "Due tomorrow",
      on: (day: string) => `Due ${day}`,
      late: (day: string) => `Overdue since ${day}`,
    },
    lateInAll: "Total overdue",
    oldestDue: "Oldest due date",
    totalOwed: "Total outstanding",
    noDueDate: "No due date agreed",
    // On a phone that anybody can look at: neither who, nor how much.
    dueToday: "Payment due today",
    overdue: "Overdue payment",
    open: "Open the app to see it",
    month: (month: string) => `Your money in ${month}`,
    monthText: "See what came in and what was spent",
    toSeeTo: (farm: string, count: number) => `${farm}: ${count} ${isOne(count, "en") ? "thing" : "things"} to see to`,
    forTomorrow: (farm: string, count: number) => `${farm}: ${count} ${isOne(count, "en") ? "thing" : "things"} for tomorrow`,
    urgent: (farm: string, count: number) => `${farm}: ${count} urgent ${isOne(count, "en") ? "thing" : "things"}`,
    more: (count: number) => `and ${count} more`,
  },
  fr: {
    care: { vaccination: "Vaccination", deworming: "Vermifuge" } as Record<string, string>,
    sheep: { all: "tous les moutons", ewes: "les brebis", rams: "les béliers", lambs: "les agneaux" } as Record<string, string>,
    ofThem: (count: number) => `${count} ${isOne(count, "fr") ? "mouton" : "moutons"}`,
    named: (before: string, name: string) => `${before} : ${name}`,
    emergency: "Urgence",
    lambing: "Agnelage",
    lambingPossible: "Agnelage possible",
    clean: "Nettoyer",
    wash: "Laver",
    service: "Entretien",
    repair: "Réparer",
    urgentRepair: "Réparation urgente",
    forYou: "Pour vous",
    out: (name: string) => `${name} : stock vide`,
    low: (name: string) => `${name} : stock bas`,
    animals: (count: number) => `${count} ${isOne(count, "fr") ? "animal" : "animaux"}`,
    ewes: (count: number) => `${count} brebis`,
    onlyMated: "Saillie à confirmer",
    unconfirmed: (count: number) => `${count} ${isOne(count, "fr") ? "saillie" : "saillies"} à confirmer`,
    toWash: (count: number) => `${count} à laver`,
    nothingLeft: "Il n'en reste plus",
    daysLeft: (count: number) => `Environ ${count} ${isOne(count, "fr") ? "jour" : "jours"} de stock`,
    underOneDay: "Moins d'un jour estimé",
    left: (quantity: string) => `Il reste ${quantity}`,
    today: "À faire aujourd'hui",
    tomorrow: "À faire demain",
    on: (day: string) => `À faire le ${day}`,
    was: (day: string) => `Prévu le ${day}, pas encore fait`,
    expectedToday: "Prévu aujourd'hui",
    expectedTomorrow: "Prévu demain",
    expectedOn: (day: string) => `Prévu le ${day}`,
    wasExpected: (day: string) => `Date prévue dépassée (${day}) · Aucune naissance enregistrée`,
    since: (day: string) => `En panne depuis le ${day}`,
    at: (day: string, hour: string) => `${day} à ${hour}`,
    from: (name: string) => `De ${name}`,
    payment: "Paiement à recevoir",
    followUp: "Relance suggérée",
    payDay: {
      today: "Paiement dû aujourd'hui",
      tomorrow: "Paiement dû demain",
      on: (day: string) => `Paiement dû le ${day}`,
      late: (day: string) => `Paiement en retard depuis le ${day}`,
    },
    lateInAll: "Total en retard",
    oldestDue: "Première échéance",
    totalOwed: "Solde total",
    noDueDate: "Aucune échéance convenue",
    dueToday: "Paiement dû aujourd'hui",
    overdue: "Paiement en retard",
    open: "Ouvrez l'appli pour le voir",
    month: (month: string) => `Votre argent de ${month}`,
    monthText: "Voyez ce qui est entré et ce qui a été dépensé",
    toSeeTo: (farm: string, count: number) => `${farm} : ${count} ${isOne(count, "fr") ? "chose" : "choses"} à voir`,
    forTomorrow: (farm: string, count: number) => `${farm} : ${count} ${isOne(count, "fr") ? "chose" : "choses"} pour demain`,
    urgent: (farm: string, count: number) => `${farm} : ${count} ${isOne(count, "fr") ? "chose urgente" : "choses urgentes"}`,
    more: (count: number) => `et ${count} ${isOne(count, "fr") ? "autre" : "autres"}`,
  },
};

const dayAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

// A day of the calendar, without its year when it is of the year of `today`: "Dec 21", "21 déc.".
// French counts the first of a month as such: "1er déc.".
function writtenDay(day: string, today: string, language: Language): string {
  const year = day.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric";
  const written = new Intl.DateTimeFormat(language, { day: "numeric", month: "short", year, timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
  return language === "fr" ? written.replace(/^1(?=\s)/, "1er") : written;
}
// An hour of the day as the language writes it: "3:00 PM", "15:00".
const writtenHour = (hour: string, language: Language) =>
  new Intl.DateTimeFormat(language, { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(new Date(`2026-01-01T${hour}:00Z`));
const writtenMonth = (month: string, language: Language) =>
  new Intl.DateTimeFormat(language, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
const writtenNumber = (value: number, language: Language) => new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(value);

// When it is, or was: by the day of whoever reads it, not by the day it was written down.
function when(day: string | null, today: string, language: Language, expected = false): string | null {
  const said = words[language];
  if (day === null) {
    return null;
  }
  if (day === today) {
    return expected ? said.expectedToday : said.today;
  }
  if (day === dayAfter(today)) {
    return expected ? said.expectedTomorrow : said.tomorrow;
  }
  const written = writtenDay(day, today, language);
  return day > today ? (expected ? said.expectedOn(written) : said.on(written)) : expected ? said.wasExpected(written) : said.was(written);
}

const joined = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");

// What a buyer owes, each amount beside the day it is for, and all of it apart from that. What is
// late of several days is said in all, with the oldest of them apart: it is the day of a part of it
// alone. The same is said where the server does not tell how many days they are.
function owedText({ stage, day, details: { amounts } }: Line, today: string, language: Language, owed: number | null): string {
  const said = words[language];
  const written = (value: number) => `${writtenNumber(Math.round(value), language)}\u00a0FCFA`;
  const inAll = (total: number) => said.named(said.totalOwed, written(total));
  if (stage === "follow") {
    const { undated, total } = amounts ?? {};
    const isAll = undated === total;
    return joined(undated === undefined ? null : written(undated), said.noDueDate, isAll || total === undefined ? null : inAll(total));
  }
  const dayWords = (of: string) =>
    of < today
      ? said.payDay.late(writtenDay(of, today, language))
      : of === today
        ? said.payDay.today
        : of === dayAfter(today)
          ? said.payDay.tomorrow
          : said.payDay.on(writtenDay(of, today, language));
  if (!amounts) {
    // Of a server of before: which part of it that day is for, and whether anybody agreed on it, nobody has said.
    return owed !== null ? inAll(owed) : day === null ? "" : dayWords(day);
  }
  const { late, since, lateDays, today: dueToday, next, nextDay, total } = amounts;
  const parts: { amount: number; text: string }[] = [];
  const add = (of: string, amount: number) => parts.push({ amount, text: said.named(dayWords(of), written(amount)) });
  if (late && since && lateDays === 1) {
    add(since, late);
  } else if (late && since) {
    const oldest = said.named(said.oldestDue, writtenDay(since, today, language));
    parts.push({ amount: late, text: joined(said.named(said.lateInAll, written(late)), oldest) });
  }
  if (dueToday) add(today, dueToday);
  // What comes later is said where nothing is due yet, and what is for tomorrow always.
  if (next && nextDay && (nextDay === dayAfter(today) || (!late && !dueToday))) add(nextDay, next);
  const isAll = parts.length === 1 && parts[0].amount === total;
  return joined(...parts.map(({ text }) => text), isAll ? null : inAll(total));
}

// One thing in a few words: what it is, and what there is to know of it.
export function sayLine(line: Line, today: string, asked: string, money: Money = { shown: false }): Said {
  const { kind, stage, day, details } = line;
  const language = languageOf(asked);
  const said = words[language];
  const name = details.name ?? details.title ?? "";
  const due = when(day, today, language);
  const animals = details.count === undefined ? null : details.count === 1 && details.tag ? `#${details.tag}` : said.animals(details.count);
  switch (kind) {
    case "emergency":
      return { title: said.named(said.emergency, `#${details.tag ?? ""}`), text: details.title ?? "" };
    case "care":
      return { title: said.named(said.care[details.care ?? ""] ?? "", details.title ?? ""), text: joined(animals, due) };
    case "lambing": {
      const [tag] = details.tags ?? [];
      const { count = 0, unconfirmed = 0 } = details;
      const ewes = count === 1 && tag ? `#${tag}` : said.ewes(count);
      // Of none of them has anyone said that she carries: the lambing is only possible.
      const isPossible = unconfirmed > 0 && unconfirmed >= count;
      const mated = unconfirmed === 0 ? null : count === 1 ? said.onlyMated : said.unconfirmed(unconfirmed);
      return { title: said.named(isPossible ? said.lambingPossible : said.lambing, ewes), text: joined(when(day, today, language, true), mated) };
    }
    case "feed":
    case "supply": {
      const left = details.left === undefined ? null : said.left(`${writtenNumber(details.left, language)} ${details.unit ?? ""}`.trim());
      // What it is worked out from is what was given lately: it is an estimate, and never "0 days".
      const days = details.days === undefined ? null : details.days < 1 ? said.underOneDay : said.daysLeft(details.days);
      return stage === "empty" ? { title: said.out(name), text: said.nothingLeft } : { title: said.low(name), text: joined(days, left) };
    }
    case "cleaning":
      return { title: said.named(said.clean, name), text: due ?? "" };
    case "washing": {
      const count = details.count ?? 0;
      const sheep = said.sheep[details.group ?? ""] ?? said.ofThem(count);
      return { title: details.name ? said.named(said.wash, details.name) : `${said.wash} ${sheep}`, text: joined(said.toWash(count), due) };
    }
    case "service":
      return { title: said.named(said.service, name), text: due ?? "" };
    case "repair":
      return {
        title: said.named(stage === "urgent" ? said.urgentRepair : said.repair, name),
        text: day === null ? "" : said.since(writtenDay(day, today, language)),
      };
    case "payment": {
      const what = stage === "follow" ? said.followUp : said.payment;
      if (!money.shown) {
        const isDue = stage !== "follow" && day !== null;
        return { title: isDue && day < today ? said.overdue : isDue && day === today ? said.dueToday : what, text: said.open };
      }
      const who = details.buyer ?? animals;
      return { title: who ? said.named(what, who) : what, text: owedText(line, today, language, money.owed ?? null) };
    }
    case "month":
      return { title: said.month(writtenMonth(details.month ?? today.slice(0, 7), language)), text: said.monthText };
    case "assigned":
    case "reminder":
    case "task": {
      const hour = details.at ? writtenHour(details.at, language) : null;
      const moment = due !== null && hour !== null ? said.at(due, hour) : due;
      const from = kind === "assigned" && details.by ? said.from(details.by) : null;
      return { title: kind === "assigned" ? said.named(said.forYou, details.title ?? "") : (details.title ?? ""), text: joined(from, moment) };
    }
    default:
      return { title: name, text: due ?? "" };
  }
}

// How many lines of a summary fit in what a locked phone shows.
const linesShown = 4;

// The whole notification, with the farm it is of.
export function say(line: Line, farm: string, today: string, asked: string, money: Money = { shown: false }): Said {
  const language = languageOf(asked);
  const said = words[language];
  if (line.kind !== "summary") {
    const { title, text } = sayLine(line, today, language, money);
    return { title, text: joined(text, farm) };
  }
  const { slot, count = 0, lines = [] } = line.details;
  const shown = lines.slice(0, linesShown).map((one) => {
    const { title, text } = sayLine(one, today, language, { shown: money.shown, owed: one.owed });
    return joined(title, text);
  });
  const more = count - shown.length;
  return {
    title: slot === "urgent" ? said.urgent(farm, count) : slot === "evening" ? said.forTomorrow(farm, count) : said.toSeeTo(farm, count),
    text: [...shown, ...(more > 0 ? [said.more(more)] : [])].join("\n"),
  };
}
