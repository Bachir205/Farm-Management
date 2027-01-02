// The flock on paper, and as a workbook: what happened in a month, and apart from
// that, as of the day it is made, the care that is due next and every animal. It names
// no price, on the owner's phone either. The notes on the care are in the workbook as
// they were typed: whoever gives it away reads them first. The tests run this file in
// Node: values come from files named by their path with the ".ts" at the end.
import { ageOn, dayAfter, dayOf } from "../../../lib/calendar-date.ts";
import { figuresOf, html, sectionOf, tableOf, type Content, type Html, type PageColumn } from "../../../lib/files/page.ts";
import type { Cell, Sheet } from "../../../lib/files/workbook.ts";
import { formatCalendarDay, formatNearDay, formatNumber } from "../../../lib/i18n/format.ts";
import { careKey } from "../../sheep/health-records.ts";
import { stageOf } from "../../sheep/sheep-records.ts";
import { stageWordsIn, titleOf } from "../../sheep/sheep-words.ts";
import { inOneLine, periodTitle } from "../finance/finance-words.ts";
import { daysAhead, type CareLine, type CareToCome, type FlockEvent, type FlockLine, type FlockReport, type Named } from "./report-records.ts";
import { headOf, headRows, madeWords, nameFor, periodWords, refusedNote, type About, type ExcelContent, type PdfContent, type Words } from "./report-words.ts";

// Whether there is anything to say of this month or of today.
export const hasFlock = ({ flock, events, care }: FlockReport) => flock.length > 0 || events.length > 0 || care.length > 0;

const namesOf = (about: About, month: string) => [about.words.t("flock.title"), periodTitle(month, about.words.language)];

// How many of each kind happened, for the page, the workbook and the screen that makes them.
export const countEvents = ({ events }: FlockReport, what: FlockEvent["what"]) => events.filter((event) => event.what === what).length;

export function happenedIn(report: FlockReport, { t }: Words): { label: string; count: number }[] {
  const one = (what: FlockEvent["what"]) => ({ label: t(`flock.counts.${what}`), count: countEvents(report, what) });
  return [
    one("born"),
    ...(report.stillborn > 0 ? [{ label: t("flock.counts.stillborn"), count: report.stillborn }] : []),
    ...[one("bought"), one("sold"), one("dead")],
    { label: t("flock.counts.care"), count: report.care.length },
  ];
}

// What is said of an animal that came or left: what it is called at its age on that day, and the parents of a lamb.
function eventDetails({ what, sex, birthDay, day, dam, sire }: FlockEvent, { tSheep }: Words): string {
  return inOneLine([
    what === "born" ? tSheep(sex === "male" ? "stages.ramLamb" : "stages.eweLamb") : stageWordsIn(tSheep, { sex, birthDay }, day),
    dam && tSheep("form.damIs", { animal: titleOf(dam) }),
    sire && tSheep("form.sireIs", { animal: titleOf(sire) }),
  ]);
}

const careName = (kind: CareToCome["kind"], { tSheep }: Words) => (kind === null ? null : tSheep(`health.kinds.${kind}`));

// The groups that are counted. The ewes that carry and those that were only mated are two of them.
const counted = ["ewes", "rams", "lambs", "pregnant", "mated"] as const;

// The animals of one line: the name of one alone, the tag numbers of several.
const sheepWords = (sheep: readonly Named[], { t }: Words) =>
  sheep.length === 1
    ? titleOf(sheep[0])
    : sheep.length === 0
      ? ""
      : t("flock.sheep", { count: sheep.length, list: sheep.map(({ tag }) => `#${tag}`).join(", ") });

// The same care given to several animals on one day is one line on paper.
function careByDay(care: FlockReport["care"]): (Pick<CareLine, "day" | "kind" | "title" | "toCheck"> & { sheep: Named[] })[] {
  const lines = new Map<string, Pick<CareLine, "day" | "kind" | "title" | "toCheck"> & { sheep: Named[] }>();
  for (const { sheep, day, kind, title, toCheck } of care) {
    const key = `${day}\n${careKey({ kind, title })}\n${toCheck}`;
    const line = lines.get(key) ?? { day, kind, title, toCheck, sheep: [] };
    line.sheep.push(sheep);
    lines.set(key, line);
  }
  return [...lines.values()];
}

// --- On paper ---------------------------------------------------------------------------

export function flockPdf(report: FlockReport, about: About): PdfContent {
  const { words } = about;
  const { language, t, tFinance, tSheep } = words;
  const { counts, flock, month } = report;
  const today = dayOf(about.at);
  const date = (day: string) => formatCalendarDay(day, language);
  const none = (text: string) => html`<p class="muted">${text}</p>`;

  const body = html`
    ${headOf(about, t("flock.title"), periodWords(about, month), madeWords(about, report.unsettled))} ${refusedNote(report.unsettled, words)}
    ${sectionOf(
      // The flock is that of today, whatever month was chosen: nobody has kept how it stood then.
      tFinance("asOf", { date: date(today) }),
      figuresOf([
        { label: t("flock.inFlock"), value: String(counts.all) },
        ...counted.map((group) => ({ label: tSheep(`filters.${group}`), value: String(counts[group]) })),
      ]),
    )}
    ${sectionOf(`${t("flock.happened")} · ${periodTitle(month, language)}`, [
      figuresOf(happenedIn(report, words).map(({ label, count }) => ({ label, value: String(count) }))),
      html`<div class="below">${report.events.length === 0 ? none(t("flock.noEvent")) : comingsAndGoings(report, words)}</div>`,
    ])}
    ${sectionOf(`${t("flock.care")} · ${periodTitle(month, language)}`, report.care.length === 0 ? none(t("flock.noCare")) : careGiven(report, words))}
    ${sectionOf(
      `${tFinance("asOf", { date: date(today) })} · ${t("flock.toCome", { date: date(dayAfter(today, daysAhead) ?? today) })}`,
      report.toCome.length === 0 ? none(t("flock.nothingToCome")) : careToCome(report, words, today),
    )}
    ${flock.length > 0 && sectionOf(t("flock.all", { date: date(today) }), everySheep(report, words, today))}
  `;
  return { name: nameFor(about, namesOf(about, month), "pdf"), title: namesOf(about, month).join(", "), body };
}

// A day of the month that is said over the table: "Dec 4".
const dayInMonth = (day: string, { language }: Words) => formatNearDay(day, language, day);

const comingsAndGoings = ({ events }: FlockReport, words: Words): Html =>
  tableOf(
    [
      { title: words.t("page.day"), width: 13 },
      { title: words.t("page.what"), width: 15 },
      { title: words.t("money.sheep"), width: 28 },
      { title: words.t("page.details") },
    ],
    events.map((event) => ({
      cells: [
        dayInMonth(event.day, words),
        words.t(`flock.events.${event.what}`),
        titleOf(event.sheep),
        html`<span class="muted">${eventDetails(event, words)}</span>`,
      ],
    })),
  );

// "Vaccination · Sheep pox", or the title of a task that names no care.
const careWords = (kind: CareToCome["kind"], title: string, words: Words): Html =>
  html`${kind !== null && html`<span class="muted">${careName(kind, words)} ·</span> `}${title}`;

const careGiven = ({ care }: FlockReport, words: Words): Html =>
  tableOf(
    [{ title: words.t("page.day"), width: 13 }, { title: words.t("flock.columns.care"), width: 37 }, { title: words.t("flock.columns.sheep") }],
    careByDay(care).map(({ day, kind, title, toCheck, sheep }) => ({
      cells: [
        dayInMonth(day, words),
        [careWords(kind, title, words), toCheck && html` <span class="danger">(${words.t("page.toCheck")})</span>`],
        sheepWords(sheep, words),
      ],
    })),
  );

const careToCome = ({ toCome }: FlockReport, words: Words, today: string): Html =>
  tableOf(
    [{ title: words.t("page.day"), width: 16 }, { title: words.t("flock.columns.care"), width: 34 }, { title: words.t("flock.columns.sheep") }],
    toCome.map(({ day, kind, title, sheep }) => ({
      cells: [
        [formatCalendarDay(day, words.language), day < today && html`<strong class="danger under">${words.t("flock.late")}</strong>`],
        careWords(kind, title, words),
        sheepWords(sheep, words),
      ],
    })),
  );

type FlockColumn = PageColumn & { of: (animal: FlockLine) => Content; needed?: (animal: FlockLine) => boolean };

// Every animal, one a line. A column that would be empty all the way down is left out.
function everySheep({ flock }: FlockReport, { language, t, tSheep }: Words, today: string): Html {
  const date = (day: string | null) => day && formatCalendarDay(day, language);
  const columns: FlockColumn[] = [
    { title: t("flock.columns.tag"), width: 13, of: ({ tag }) => html`<strong>${tag}</strong>` },
    { title: t("flock.columns.name"), of: ({ name }) => name, needed: ({ name }) => name !== null },
    { title: t("flock.columns.age"), width: 18, of: (animal) => stageWordsIn(tSheep, animal, today) },
    { title: t("flock.columns.breed"), width: 12, of: ({ breed }) => breed, needed: ({ breed }) => breed !== null },
    {
      title: t("flock.columns.weight"),
      width: 17,
      of: ({ weight }) =>
        weight && [
          tSheep("weight", { weight: formatNumber(weight.kilograms, language) }),
          html` <span class="muted">${formatNearDay(weight.day, language, today)}</span>`,
        ],
    },
    {
      title: t("flock.columns.lambing"),
      width: 13,
      of: ({ lambing, carrying }) => [date(lambing), carrying === "unconfirmed" && html`<span class="muted under">${t("flock.possible")}</span>`],
      needed: ({ lambing }) => lambing !== null,
    },
    {
      title: t("flock.columns.hold"),
      width: 13,
      of: ({ hold }) => hold && html`<strong class="danger">${[date(hold.until), hold.toCheck && t("page.toCheck")].filter(Boolean).join(", ")}</strong>`,
      needed: ({ hold }) => hold !== null,
    },
  ];
  const shown = columns.filter(({ needed }) => needed === undefined || flock.some(needed));
  return tableOf(
    shown,
    flock.map((animal) => ({ cells: shown.map((column) => column.of(animal)) })),
  );
}

// --- As a workbook -----------------------------------------------------------------------

// The four long tables have the names of their columns on the first line, one
// animal or one care a line: made to be sorted and filtered.
export function flockExcel(report: FlockReport, about: About): ExcelContent {
  const { words } = about;
  const { language, t, tFinance, tSheep } = words;
  const today = dayOf(about.at);
  const { counts, month } = report;
  const column = (name: Parameters<typeof columnTitle>[1]) => columnTitle(words, name);
  const day = (value: string | null): Cell => (value === null ? null : { day: value });
  const table = (name: string, columns: [string, number][], rows: Cell[][]): Sheet => ({
    name,
    widths: columns.map(([, width]) => width),
    rows: [{ cells: columns.map(([title]) => title), look: "heading" }, ...rows.map((cells) => ({ cells }))],
    table: { heading: 0, rows: rows.length },
  });

  return {
    name: nameFor(about, namesOf(about, month), "xlsx"),
    title: namesOf(about, month).join(", "),
    at: about.at,
    sheets: [
      {
        name: t("page.summary"),
        widths: [38, 14],
        rows: [
          ...headRows(about, t("flock.title"), periodWords(about, month), report.unsettled),
          { cells: [tFinance("asOf", { date: formatCalendarDay(today, language) }), null], look: "heading" },
          { cells: [t("flock.inFlock"), counts.all], look: "strong" },
          ...counted.map((group) => ({ cells: [tSheep(`filters.${group}`), counts[group]] })),
          { cells: [t("flock.counts.toCome"), report.toCome.length] },
          { cells: [] },
          { cells: [`${t("flock.happened")} · ${periodTitle(month, language)}`, null], look: "heading" },
          ...happenedIn(report, words).map(({ label, count }) => ({ cells: [label, count] })),
        ],
      },
      table(
        // As its name says, and that of the care to come: they are of today, whatever the month of the workbook.
        t("flock.sheets.flock", { date: formatCalendarDay(today, language) }),
        [
          [column("tag"), 14],
          [column("name"), 20],
          [column("group"), 13],
          [column("born"), 12],
          [column("months"), 13],
          [column("breed"), 16],
          [column("kilograms"), 17],
          [column("weighedOn"), 13],
          [column("lambing"), 17],
          [column("gestation"), 20],
          [column("hold"), 18],
          [column("toCheck"), 11],
        ],
        report.flock.map((animal) => {
          const age = ageOn(animal.birthDay, today);
          return [
            ...[
              animal.tag,
              animal.name,
              tSheep(`stages.${stageOf(animal, today).stage}`),
              day(animal.birthDay),
              age && age.years * 12 + age.months,
              animal.breed,
            ],
            ...[animal.weight && { weight: animal.weight.kilograms }, day(animal.weight?.day ?? null), day(animal.lambing)],
            animal.carrying && t(`flock.gestation.${animal.carrying}`),
            ...[day(animal.hold?.until ?? null), animal.hold?.toCheck ? t("page.yes") : null],
          ];
        }),
      ),
      table(
        t("flock.sheets.events"),
        [
          [t("page.day"), 12],
          [t("page.what"), 13],
          [column("tag"), 14],
          [column("name"), 20],
          [column("group"), 13],
          [column("dam"), 20],
          [column("sire"), 20],
        ],
        report.events.map((event) => [
          ...[day(event.day), t(`flock.events.${event.what}`), event.sheep.tag, event.sheep.name],
          ...[tSheep(`stages.${stageOf(event, event.day).stage}`), event.dam && titleOf(event.dam), event.sire && titleOf(event.sire)],
        ]),
      ),
      table(
        t("flock.sheets.care"),
        [
          [t("page.day"), 12],
          [column("care"), 22],
          [column("product"), 26],
          [column("tag"), 14],
          [column("name"), 20],
          [column("next"), 15],
          [column("hold"), 18],
          [t("page.notes"), 36],
          [column("toCheck"), 11],
        ],
        report.care.map((line) => [
          ...[day(line.day), careName(line.kind, words), line.title, line.sheep.tag, line.sheep.name],
          ...[day(line.next), day(line.until), line.notes, line.toCheck ? t("page.yes") : null],
        ]),
      ),
      table(
        t("flock.sheets.toCome", { date: formatCalendarDay(today, language) }),
        [
          [t("page.day"), 12],
          [column("care"), 22],
          [column("product"), 30],
          [column("tag"), 14],
          [column("name"), 20],
          [t("flock.late"), 11],
        ],
        // A task that names no animal has its line too.
        report.toCome.flatMap((line) =>
          (line.sheep.length === 0 ? [null] : line.sheep).map((animal) => [
            ...[day(line.day), careName(line.kind, words), line.title, animal?.tag ?? null, animal?.name ?? null],
            line.day < today ? t("page.yes") : null,
          ]),
        ),
      ),
    ],
  };
}

type ColumnName =
  | "tag"
  | "name"
  | "group"
  | "born"
  | "months"
  | "breed"
  | "kilograms"
  | "weighedOn"
  | "lambing"
  | "gestation"
  | "hold"
  | "toCheck"
  | "care"
  | "product"
  | "next"
  | "sire"
  | "dam";
const columnTitle = ({ t }: Words, name: ColumnName) => t(`flock.columns.${name}`);
