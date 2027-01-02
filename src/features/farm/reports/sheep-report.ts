// One sheep on paper, for whoever buys it or for the vet. It names no price, and
// nothing of the notes the farm keeps of the animal, on the owner's phone
// either. The tests run this file in Node: values come from files named by
// their path with the ".ts" at the end.
import { dayOf } from "../../../lib/calendar-date.ts";
import { html, noteOf, sectionOf, tableOf, type Content, type Html, type PageColumn } from "../../../lib/files/page.ts";
import { paperColors } from "../../../lib/files/paper-colors.ts";
import { formatCalendarDay, formatNumber, formatStretch } from "../../../lib/i18n/format.ts";
import { chartOf } from "../../../lib/ui/chart-geometry.ts";
import { groupOf, type HealthGroup } from "../../sheep/health-records.ts";
import { leftWordsIn, stageWordsIn, titleOf } from "../../sheep/sheep-words.ts";
import type { CareLine, Hold, Reader, SheepReport } from "./report-records.ts";
import { headOf, madeWords, nameFor, refusedNote, type About, type PdfContent, type Words } from "./report-words.ts";

// How many weighings are listed beside their curve, the last ones.
const weighingsListed = 8;

export type SheepPage = About & {
  reader: Reader;
  // The picture as it goes into the page: "data:image/jpeg;base64,...". Null without one.
  photo: string | null;
};

export function sheepPdf(sheep: SheepReport, { reader, photo, ...about }: SheepPage): PdfContent {
  const { farm, at, words } = about;
  const { language, t, tSheep } = words;
  const today = dayOf(at);
  const date = (day: string) => formatCalendarDay(day, language);
  // The age of an animal that died is the one it had then.
  const ageDay = sheep.status === "dead" && sheep.leftOn ? sheep.leftOn : today;
  // Its day stays on one line, however long the name of the farm.
  const made = reader === "vet" ? madeWords(about, sheep.unsettled) : [t("sheep.made", { farm, date: date(today).replaceAll(" ", "\u00a0") })];

  const body = html`
    ${headOf(
      about,
      titleOf(sheep),
      // For whom it is stands on the page and in its name: the one for the vet has the notes of the care.
      [t(`sheep.versions.${reader}`), stageWordsIn(tSheep, sheep, ageDay), leftWordsIn(tSheep, sheep, language)].filter(Boolean).join(" · "),
      made,
    )}
    ${sheep.isRefused ? noteOf("danger", t("sheep.refused")) : refusedNote(sheep.unsettled, words)}
    ${sheep.hold && noteOf("danger", holdWords(sheep.hold, words))}
    <div class="who">
      ${photo && html`<img src="${photo}" alt="" />`}
      <div class="said">${identity(sheep, words)}${sectionOf(tSheep("family.columns.parents"), family(sheep, words))}</div>
    </div>
    ${sheep.weights.length > 0 && sectionOf(tSheep("weights.title"), weights(sheep, words, today))}
    ${reader === "vet" ? forTheVet(sheep, words) : forTheBuyer(sheep, words)}
  `;
  const animal = [sheep.tag, sheep.name].filter(Boolean).join(" ");
  return { name: nameFor(about, [animal, t(`sheep.versions.${reader}`)], "pdf"), title: `${titleOf(sheep)}, ${t(`sheep.versions.${reader}`)}`, body };
}

function holdWords({ until, toCheck }: Hold, { language, tSheep }: Words): Content {
  return [
    until !== null && html`<span class="under">${tSheep("health.saleHold", { date: formatCalendarDay(until, language) })}</span>`,
    toCheck && html`<span class="under">${tSheep("health.reviewHold")}</span>`,
  ];
}

// What is said, name by name. A name with nothing to say is left out.
const factsOf = (facts: readonly (readonly [name: string, value: string | null])[]): Html => html`
  <dl class="facts">
    ${facts.map(
      ([name, value]) =>
        value &&
        html`<dt>${name}</dt>
          <dd>${value}</dd>`,
    )}
  </dl>
`;

function identity(sheep: SheepReport, { language, t, tSheep }: Words): Html {
  const date = (day: string | null) => day && formatCalendarDay(day, language);
  const inCm = (measure: number | null) => (measure === null ? null : tSheep("form.inCm", { value: formatNumber(measure, language) }));
  const last = sheep.weights.at(-1);
  return factsOf([
    [tSheep("form.breed"), sheep.breed],
    [t("flock.columns.born"), date(sheep.birthDay)],
    [
      t("sheep.lastWeight"),
      last
        ? t("sheep.weightOn", {
            weight: tSheep("weight", { weight: formatNumber(last.kilograms, language) }),
            date: formatCalendarDay(last.day, language),
          })
        : null,
    ],
    // Of a ewe that was only mated nobody has said that she carries: whoever reads this is told so.
    [
      t("flock.columns.lambing"),
      sheep.lambing && sheep.carrying === "unconfirmed" ? t("sheep.lambingPossible", { date: date(sheep.lambing) }) : date(sheep.lambing),
    ],
    [tSheep("details.colors"), sheep.colors],
    [tSheep("details.traits"), sheep.traits],
    [tSheep("details.height"), inCm(sheep.heightCm)],
    [tSheep("details.bodyLength"), inCm(sheep.bodyLengthCm)],
    [tSheep("details.width"), inCm(sheep.widthCm)],
  ]);
}

// The sire and the dam, known or not, and the grandparents that are known.
function family({ ancestors }: SheepReport, { tSheep }: Words): Html {
  const named = (place: string) => {
    const animal = ancestors[place];
    return animal ? titleOf(animal) : null;
  };
  return factsOf([
    [tSheep("family.places.S"), named("S") ?? tSheep("family.unknownSire")],
    ...(["SS", "SD"] as const).map((place) => [tSheep(`family.places.${place}`), named(place)] as const),
    [tSheep("family.places.D"), named("D") ?? tSheep("family.unknownDam")],
    ...(["DS", "DD"] as const).map((place) => [tSheep(`family.places.${place}`), named(place)] as const),
  ]);
}

// Its weights: the curve of them all from the second one on, and the last ones in figures.
function weights({ weights: all }: SheepReport, { language, t, tSheep }: Words, today: string): Html {
  const listed = all.slice(-weighingsListed).reverse();
  return html`<div class="beside">
    ${curveOf(all, language, today)}
    <div>
      ${tableOf(
        [{ title: t("page.day") }, { title: tSheep("profile.weight"), end: true }],
        listed.map(({ day, kilograms }) => ({
          cells: [formatCalendarDay(day, language), tSheep("weight", { weight: formatNumber(kilograms, language) })],
        })),
      )}
      ${all.length > listed.length && html`<p class="muted">${t("sheep.lastWeights", { count: listed.length, total: all.length })}</p>`}
    </div>
  </div>`;
}

const frame = { width: 380, height: 170, top: 10, side: 8, bottom: 8 };
// The room of the numbers at its left, and of the two days under it.
const numbersRoom = 34;
const daysRoom = 18;

function curveOf(all: SheepReport["weights"], language: string, today: string): Html | null {
  const chart = chartOf(
    all.map(({ day, kilograms }) => ({ day, value: kilograms })),
    frame,
  );
  if (!chart?.last) {
    return null;
  }
  const { line, lineStrong, muted, primary, primarySoft } = paperColors;
  const ends = formatStretch(all[0].day, all[all.length - 1].day, language, today);
  const words = (text: string, x: number, y: number, anchor: "start" | "end") =>
    html`<text x="${x}" y="${y}" text-anchor="${anchor}" font-size="11" fill="${muted}">${text}</text>`;
  return html`<div>
    <svg viewBox="${-numbersRoom} 0 ${frame.width + numbersRoom} ${frame.height + daysRoom}" stroke-linecap="round" stroke-linejoin="round">
      ${chart.lines.map(({ value, y }, place) => [
        html`<line x1="0" x2="${frame.width}" y1="${y}" y2="${y}" stroke="${place === 0 ? lineStrong : line}" />`,
        words(formatNumber(value, language), -6, y + 4, "end"),
      ])}
      <path d="${chart.area}" fill="${primarySoft}" />
      <path d="${chart.line}" fill="none" stroke="${primary}" stroke-width="2.5" />
      <circle cx="${chart.last.x}" cy="${chart.last.y}" r="4.5" fill="${primary}" />
      ${words(ends.start, 0, frame.height + daysRoom - 4, "start")}${words(ends.end, frame.width, frame.height + daysRoom - 4, "end")}
    </svg>
  </div>`;
}

// --- The care ---------------------------------------------------------------------------

type CareColumn = PageColumn & { of: (line: CareLine) => Content; needed?: (line: CareLine) => boolean };

// One part of the health card. A column that would be empty all the way down is left out.
function careTable(lines: readonly CareLine[], columns: readonly CareColumn[]): Html {
  const shown = columns.filter(({ needed }) => needed === undefined || lines.some(needed));
  return tableOf(
    shown,
    lines.map((line) => ({ cells: shown.map((column) => column.of(line)) })),
  );
}

function columnsFor({ language, t, tSheep }: Words) {
  const date = (day: string | null) => day && formatCalendarDay(day, language);
  const what = (line: CareLine) => [line.title, line.toCheck && html` <span class="danger">(${t("page.toCheck")})</span>`];
  return {
    day: { title: t("page.day"), width: 16, of: (line) => date(line.day) },
    title: { title: t("flock.columns.product"), of: what },
    // With the notes under what they are about.
    noted: { title: t("flock.columns.product"), of: (line) => [...what(line), line.notes && html`<span class="muted under">${line.notes}</span>`] },
    kind: { title: t("flock.columns.care"), width: 16, of: (line) => tSheep(`health.kinds.${line.kind}`) },
    until: { title: t("flock.columns.hold"), width: 17, of: (line) => date(line.until), needed: (line) => line.until !== null },
    next: { title: t("flock.columns.next"), width: 17, of: (line) => date(line.next), needed: (line) => line.next !== null },
    dueOn: { title: t("page.day"), width: 16, of: (line) => date(line.next) },
  } satisfies Record<string, CareColumn>;
}

const linesOf = ({ care }: SheepReport, group: HealthGroup) => care.filter((line) => groupOf(line.kind) === group);
const none = (text: string) => html`<p class="muted">${text}</p>`;

function forTheBuyer(sheep: SheepReport, words: Words): Html {
  const { day, title, next } = columnsFor(words);
  const vaccines = linesOf(sheep, "vaccines");
  return sectionOf(words.tSheep("health.groups.vaccines"), vaccines.length === 0 ? none(words.t("sheep.noVaccine")) : careTable(vaccines, [day, title, next]));
}

function forTheVet(sheep: SheepReport, words: Words): Content {
  const { t, tSheep } = words;
  const { day, title, noted, kind, until, next, dueOn } = columnsFor(words);
  const toCome = sheep.care.filter((line) => line.next !== null).sort((one, other) => (one.next ?? "").localeCompare(other.next ?? ""));
  if (sheep.care.length === 0) {
    return sectionOf(tSheep("health.entry"), none(t("sheep.noCare")));
  }
  return [
    sheep.status !== "dead" && sectionOf(t("sheep.next"), toCome.length === 0 ? none(t("sheep.nothingNext")) : careTable(toCome, [dueOn, kind, title])),
    ...(["vaccines", "treatments", "vetVisits"] as const).map((group) => {
      const lines = linesOf(sheep, group);
      // The heading says what kind of care it is, except of the treatments and the dewormings.
      return (
        lines.length > 0 && sectionOf(tSheep(`health.groups.${group}`), careTable(lines, [day, ...(group === "treatments" ? [kind] : []), noted, until, next]))
      );
    }),
  ];
}
