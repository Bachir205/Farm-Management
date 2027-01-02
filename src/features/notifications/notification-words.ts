// What a notification says in the app, in the language of the app: in the list behind
// the bell, and in the reminders that this phone gives by itself. The server says the
// same in the pushes it sends (supabase/functions/send-reminders/words.ts): the tests
// compare the two, word for word.
import type { i18n } from "i18next";

import { dayAfter } from "../../lib/calendar-date.ts";
import { formatClock, formatMoney, formatMonthTitle, formatNearDay, formatNumber } from "../../lib/i18n/format.ts";
import type { NoticeDetails } from "./notification-records.ts";

export type Said = { title: string; text: string };
// `isOver`: it is settled, and its day is only when it was.
export type Told = { kind: string; stage: string; day: string | null; details: NoticeDetails; isOver?: boolean };

const joined = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" \u00b7 ");

// The words of the app, for whoever writes a notification: a screen, or this phone's own reminders.
export type NoticeWords = {
  language: string;
  // One thing in a few words, as of `today`: what it is, and what there is to know of it.
  say: (told: Told, today: string) => Said;
  // The same as the phone shows it over everything else, with the farm it is of.
  sayOf: (farm: string, told: Told, today: string) => Said;
  // Several things together: how many there are, and the first of them.
  sum: (farm: string, summary: { slot: "morning" | "evening"; count: number; lines: readonly Told[] }, today: string) => Said;
};

// How many lines of a summary fit in what a locked phone shows.
export const linesShown = 4;

export function noticeWordsIn(texts: Pick<i18n, "getFixedT">, language: string): NoticeWords {
  const t = texts.getFixedT(language, "notifications", "lines");
  const tSummary = texts.getFixedT(language, "notifications", "summary");
  const tSheep = texts.getFixedT(language, "sheep");
  const tUpkeep = texts.getFixedT(language, "upkeep");
  const named = (before: string, name: string) => t("named", { before, name });

  // When it is, or was: by the day of whoever reads it, not by the day it was written down.
  const when = ({ day, isOver }: Told, today: string, about: "due" | "expected" = "due"): string | null => {
    if (day === null) {
      return null;
    }
    if (isOver && day < today) {
      return t(`${about}.over`, { date: formatNearDay(day, language, today) });
    }
    if (day === today) {
      return t(`${about}.today`);
    }
    if (day === dayAfter(today, 1)) {
      return t(`${about}.tomorrow`);
    }
    return t(day > today ? `${about}.on` : `${about}.was`, { date: formatNearDay(day, language, today) });
  };

  // What a buyer owes, each amount beside the day it is for, and all of it apart from that. What is late
  // of several days is said in all, with the oldest of them apart: it is the day of a part of it alone.
  // Without the amounts, which only the phone of the owner knows, there is the day.
  const paymentText = ({ stage, day, details: { amounts }, isOver }: Told, today: string): string => {
    const money = (amount: number) => formatMoney(amount, language);
    const date = (of: string) => formatNearDay(of, language, today);
    if (stage === "follow") {
      const { undated, total } = amounts ?? {};
      const isAll = undated === total;
      return joined(undated === undefined ? null : money(undated), t("noDueDate"), isAll || total === undefined ? null : named(t("totalOwed"), money(total)));
    }
    if (!amounts || isOver) {
      const which = day === null ? null : isOver ? "over" : day < today ? "late" : day === today ? "today" : day === dayAfter(today, 1) ? "tomorrow" : "on";
      return which === null || day === null ? "" : t(`payDay.${which}`, { date: date(day) });
    }
    const { late, since, lateDays, today: dueToday, next, nextDay, total } = amounts;
    const isTomorrow = nextDay === dayAfter(today, 1);
    const isOneDay = lateDays === 1;
    const parts = [
      late && since
        ? {
            said: isOneDay ? t("payDay.late", { date: date(since) }) : t("lateInAll"),
            amount: late,
            note: isOneDay ? null : named(t("oldestDue"), date(since)),
          }
        : null,
      dueToday ? { said: t("payDay.today"), amount: dueToday } : null,
      // What comes later is said where nothing is due yet, and what is for tomorrow always.
      next && nextDay && (isTomorrow || (!late && !dueToday))
        ? { said: t(isTomorrow ? "payDay.tomorrow" : "payDay.on", { date: date(nextDay) }), amount: next }
        : null,
    ].filter((part) => part !== null);
    const isAll = parts.length === 1 && parts[0].amount === total;
    return joined(
      ...parts.map(({ said, amount, note }: { said: string; amount: number; note?: string | null }) => joined(named(said, money(amount)), note)),
      isAll ? null : named(t("totalOwed"), money(total)),
    );
  };

  const say = (told: Told, today: string): Said => {
    const { kind, stage, day, details, isOver } = told;
    const { count = 0, tag } = details;
    const name = details.name ?? details.title ?? "";
    const due = when(told, today);
    const animals = details.count === undefined ? null : count === 1 && tag ? `#${tag}` : t("animals", { count });
    switch (kind) {
      case "emergency":
        return { title: named(t("emergency"), `#${tag ?? ""}`), text: details.title ?? "" };
      case "care": {
        const care = details.care === "deworming" ? "deworming" : "vaccination";
        return { title: named(tSheep(`health.kinds.${care}`), details.title ?? ""), text: joined(animals, due) };
      }
      case "lambing": {
        const [first] = details.tags ?? [];
        const unconfirmed = details.unconfirmed ?? 0;
        // Of none of them has anyone said that she carries: the lambing is only possible.
        const isPossible = unconfirmed > 0 && unconfirmed >= count;
        const mated = unconfirmed === 0 ? null : count === 1 ? t("onlyMated") : t("unconfirmed", { count: unconfirmed });
        return {
          title: named(t(isPossible ? "lambingPossible" : "lambing"), count === 1 && first ? `#${first}` : t("ewes", { count })),
          text: joined(when(told, today, "expected"), mated),
        };
      }
      case "feed":
      case "supply": {
        if (stage === "empty") {
          return { title: t("out", { name }), text: t("nothingLeft") };
        }
        // What it is worked out from is what was given lately: it is an estimate, and never "0 days".
        const days = details.days === undefined ? null : details.days < 1 ? t("underOneDay") : t("daysLeft", { count: details.days });
        const left = details.left === undefined ? null : t("left", { quantity: `${formatNumber(details.left, language, 2)} ${details.unit ?? ""}`.trim() });
        return { title: t("low", { name }), text: joined(days, left) };
      }
      case "cleaning":
        return { title: named(t("clean"), name), text: due ?? "" };
      case "washing": {
        const group = details.group;
        const sheep = tUpkeep(`washing.sheep.${group === "all" || group === "ewes" || group === "rams" || group === "lambs" ? group : "picked"}`, { count });
        return { title: details.name ? named(t("wash"), details.name) : t("washSheep", { sheep }), text: joined(t("toWash", { count }), due) };
      }
      case "service":
        return { title: named(t("service"), name), text: due ?? "" };
      case "repair":
        return {
          title: named(t(stage === "urgent" ? "urgentRepair" : "repair"), name),
          text: day === null ? "" : t(isOver ? "brokenOn" : "since", { date: formatNearDay(day, language, today) }),
        };
      case "payment": {
        const who = details.buyer ?? animals;
        const what = t(stage === "follow" ? "followUp" : "payment");
        return { title: who ? named(what, who) : what, text: paymentText(told, today) };
      }
      case "month": {
        const month = formatMonthTitle(details.month ?? today.slice(0, 7), language, true);
        // Inside a sentence French writes its months without a capital.
        return { title: t("month", { month: language === "fr" ? month.charAt(0).toLowerCase() + month.slice(1) : month }), text: t("monthText") };
      }
      case "assigned":
      case "reminder":
      case "task": {
        const moment = due !== null && details.at ? t("at", { day: due, time: formatClock(details.at, language) }) : due;
        const from = kind === "assigned" && details.by ? t("from", { name: details.by }) : null;
        return { title: kind === "assigned" ? named(t("forYou"), details.title ?? "") : (details.title ?? ""), text: joined(from, moment) };
      }
      default:
        return { title: name, text: due ?? "" };
    }
  };
  const sayOf: NoticeWords["sayOf"] = (farm, told, today) => {
    const { title, text } = say(told, today);
    return { title, text: joined(text, farm) };
  };
  const sum: NoticeWords["sum"] = (farm, { slot, count, lines }, today) => {
    const shown = lines.slice(0, linesShown).map((line) => {
      const { title, text } = say(line, today);
      return joined(title, text);
    });
    const more = count - shown.length;
    return {
      title: tSummary(slot === "evening" ? "forTomorrow" : "toSeeTo", { farm, count }),
      text: [...shown, ...(more > 0 ? [tSummary("more", { count: more })] : [])].join("\n"),
    };
  };
  return { language, say, sayOf, sum };
}
