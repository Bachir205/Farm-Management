import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { useRefusedFeedCount } from "@/features/farm/feed/use-feed";
import { useRefusedSheepCount } from "@/features/sheep/use-flock";
import { useCareWords } from "@/features/sheep/sheep-health";
import { useSync } from "@/features/sync/sync-context";
import { useDatabase } from "@/lib/db/database-context";
import { useLocalQuery } from "@/lib/db/use-local-query";
import { formatCalendarDay, formatMoney } from "@/lib/i18n/format";
import { conflictTables, keepAmount, keepReportedCare, reviewConflict, restoreConflict, type Conflict } from "@/lib/sync/conflicts";
import { AppText, Badge, Banner, Button, Card } from "@/lib/ui";

import { ConflictComparison } from "./conflict-comparison";
import { factsOf, inShort } from "./conflict-words";
import { useFarm } from "./farm-context";
import { categoryOf } from "./finance/finance-records";
import { useCategoryWords } from "./finance/finance-words";
import { useMembers } from "./members/members-context";
import { upkeepPaths } from "./upkeep/upkeep-paths";
import type { UpkeepKind } from "./upkeep/upkeep-records";
import { useRefusedUpkeepCount } from "./upkeep/use-upkeep";

// The screens of the upkeep, and where the entries of each are reviewed. The washings are on the one of the cleaning.
type UpkeepPlace = Exclude<UpkeepKind, "washing">;
const reviewWords = { equipment: "reviewEquipment", cleaning: "reviewCleaning", supply: "reviewSupply" } as const satisfies Record<UpkeepPlace, string>;

type RefusedChangesProps = {
  // The screen this banner is on already lists what was refused, in red: the
  // banner then points below instead of leading there.
  inMembers?: boolean;
  inAnimals?: boolean;
  inFeed?: boolean;
  inUpkeep?: UpkeepPlace;
};

// First in the scrolling content: the question that opens here must fit even
// on small phones. A refusal is separate from any other changes being sent.
export function RefusedChanges({ inMembers = false, inAnimals = false, inFeed = false, inUpkeep }: RefusedChangesProps) {
  const { t } = useTranslation("sync");
  const router = useRouter();
  const { refused: count } = useSync();
  const { farm } = useFarm();
  const { members } = useMembers();
  const refusedSheep = useRefusedSheepCount();
  const refusedFeed = useRefusedFeedCount();
  const refusedUpkeep = useRefusedUpkeepCount();
  const { data: conflict } = useLocalQuery(
    conflictTables,
    (db) => (farm && count ? reviewConflict(db, farm.id, farm.role === "owner") : Promise.resolve(null)),
    `${farm?.id}:${farm?.role}:${count}`,
  );

  if (count === 0) {
    return null;
  }
  const title = t("refused", { count });
  if (farm?.creationRefused) {
    return <RefusedFarm key={farm.id} name={farm.name} title={title} />;
  }
  if (members.some((member) => member.refused)) {
    return (
      <Banner
        tone="danger"
        icon="alert"
        title={title}
        text={inMembers ? t("reviewBelow") : t("reviewMembers")}
        // From another tab, the Farm screen goes under the screen opened (see setup-checklist.tsx).
        onPress={inMembers ? undefined : () => router.push("/farm/members", { withAnchor: true })}
      />
    );
  }
  if (refusedSheep > 0) {
    return (
      <Banner
        tone="danger"
        icon="alert"
        title={title}
        text={inAnimals ? t("reviewAnimalsBelow") : t("reviewAnimals")}
        onPress={inAnimals ? undefined : () => router.push("/animals", { withAnchor: true })}
      />
    );
  }
  if (conflict && farm) {
    if (conflict.type === "check" || conflict.type === "price" || conflict.type === "feed" || conflict.type === "entry") {
      return <ReviewEntry key={`${farm.id}-${conflict.id}-${conflict.revision}`} farmId={farm.id} conflict={conflict} title={title} />;
    }
    const open = () => {
      if (conflict.type === "weight") router.push({ pathname: "/animals/sheep/weights", params: { id: conflict.sheep } }, { withAnchor: true });
      else if (conflict.type === "wash") router.push({ pathname: "/animals/sheep/washing", params: { id: conflict.sheep } }, { withAnchor: true });
      else if (conflict.type === "task") router.push("/tasks", { withAnchor: true });
      else
        router.push(
          { pathname: "/animals/sheep/profile", params: { id: conflict.sheep, tab: conflict.type === "health" ? "health" : "breeding" } },
          { withAnchor: true },
        );
    };
    return <Banner tone="danger" icon="alert" title={title} text={t("reviewEntry", { entry: conflict.label })} onPress={open} />;
  }
  if (refusedFeed > 0) {
    return (
      <Banner
        tone="danger"
        icon="alert"
        title={title}
        text={inFeed ? t("reviewEntriesBelow") : t("reviewFeed")}
        onPress={inFeed ? undefined : () => router.push("/farm/feed", { withAnchor: true })}
      />
    );
  }
  // On the screen of one kind, its own entries are spoken of first.
  const refusedOf = (place: UpkeepPlace) => refusedUpkeep[place] + (place === "cleaning" ? refusedUpkeep.washing : 0);
  const upkeep = [inUpkeep, "equipment" as const, "cleaning" as const, "supply" as const].find((place) => place && refusedOf(place) > 0);
  if (upkeep) {
    return (
      <Banner
        tone="danger"
        icon="alert"
        title={title}
        text={t(upkeep === inUpkeep ? "reviewEntriesBelow" : reviewWords[upkeep])}
        onPress={upkeep === inUpkeep ? undefined : () => router.push(upkeepPaths[upkeep].list, { withAnchor: true })}
      />
    );
  }
  // The count is for the whole account. Do not direct someone to the people,
  // the animals, the feed or the upkeep of this farm for a change that does not belong to them.
  return <Banner tone="danger" icon="alert" title={title} text={t("notAccepted")} />;
}

// The farm is still on this phone. A single press must never take it away.
function RefusedFarm({ name, title }: { name: string; title: string }) {
  const { t } = useTranslation("sync");
  const { discardRefusedFarm } = useFarm();
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [failed, setFailed] = useState(false);

  const ask = () => {
    setFailed(false);
    setAsking(true);
  };
  if (!asking) {
    return <Banner tone="danger" icon="alert" title={title} text={t("farm.refused")} onPress={ask} />;
  }
  const remove = async () => {
    setRemoving(true);
    setFailed(false);
    if (!(await discardRefusedFarm())) {
      setFailed(true);
      setRemoving(false);
    }
  };

  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-3">
        <Badge tone="danger" icon="alert" />
        <View className="flex-1">
          <AppText variant="strong">{t("farm.question", { name })}</AppText>
          <AppText variant="description" color="muted">
            {t("farm.onlyHere")}
          </AppText>
        </View>
      </View>
      {failed ? <Banner tone="danger" icon="alert" text={t("farm.notRemoved")} /> : null}
      <View className="flex-row flex-wrap gap-2.5">
        <Button className="grow" variant="soft" label={t("farm.keep")} disabled={removing} onPress={() => setAsking(false)} />
        <Button className="grow" variant="danger" label={t("farm.remove")} loading={removing} onPress={remove} />
      </View>
    </Card>
  );
}

// One amount, or one tick, that the server refused: what this phone says beside what the
// farm has, and the choice between them. The choice is for the two versions that were
// looked at: when one of them changes meanwhile, the person looks again first.
function ReviewEntry({ farmId, conflict, title }: { farmId: string; conflict: Conflict; title: string }) {
  const { t, i18n } = useTranslation("sync");
  const { t: tFinance } = useTranslation("finance");
  const { t: tSpecies } = useTranslation("species");
  const db = useDatabase();
  const { syncAfterChange } = useSync();
  const careWords = useCareWords();
  const categoryWords = useCategoryWords();
  // The conflict as the person saw it when they opened it. Null as long as it is closed.
  const [seen, setSeen] = useState<Conflict | null>(null);
  const [busy, setBusy] = useState<"restore" | "keep" | null>(null);
  const [failed, setFailed] = useState(false);
  // Care that was given stays true whatever became of its checklist: the
  // person can keep it on the animal's card instead of losing it.
  const { care, entry, reason } = conflict;
  // An undo that would have taken away what someone else said since.
  const undo = !care && Boolean(conflict.reported);
  const money = (value?: number | null) => (value == null ? t("noAmount") : formatMoney(value, i18n.language));
  // Another phone of the owner wrote an amount there too: one of the two is right.
  const twoAmounts = Boolean(conflict.choice);
  const kind = entry?.kind === "income" ? "income" : "expense";
  const facts = factsOf(conflict, { language: i18n.language, t, tFinance, tSpecies });
  const about = conflict.label || (entry ? categoryWords(kind, categoryOf(kind, entry.category)) : "");
  const text =
    conflict.type === "check"
      ? t(undo ? "undoConflict" : "checkConflict", { entry: conflict.label })
      : conflict.saleChanged
        ? t("saleConflict", {
            entry: conflict.label,
            phone: conflict.amount == null ? t("clearSaleAmount") : money(conflict.amount),
            farm: money(conflict.serverAmount),
          })
        : t("amountConflict", { entry: about, ...inShort(facts) });
  if (!seen) return <Banner tone="danger" icon="alert" title={title} text={text} onPress={() => setSeen(conflict)} />;
  const hasChanged = JSON.stringify(seen) !== JSON.stringify(conflict);
  const resolve = async (choice: "restore" | "keep") => {
    if (busy) return;
    setBusy(choice);
    const done = await (choice === "restore" ? restoreConflict : care ? keepReportedCare : keepAmount)(db, farmId, seen).catch(() => false);
    setFailed(!done);
    setBusy(null);
    if (done) void syncAfterChange();
  };
  const isBlocked = busy !== null || hasChanged;
  return (
    <Card className="gap-3" testID="review-entry">
      <AppText variant="strong">{facts.length > 0 ? about : text}</AppText>
      {facts.length > 0 ? <ConflictComparison facts={facts} /> : null}
      {reason ? <AppText>{t(`reasons.${reason}`)}</AppText> : null}
      {hasChanged ? (
        <>
          <Banner tone="warn" icon="alert" text={t("compare.changed")} />
          <Button
            label={t("compare.seen")}
            onPress={() => {
              setFailed(false);
              setSeen(conflict);
            }}
          />
        </>
      ) : (
        <AppText>
          {care
            ? t("careConflict", { care: careWords(care.kind, care.title), date: formatCalendarDay(care.day, i18n.language) })
            : t(conflict.saleChanged ? "confirmSaleRestore" : undo ? "confirmUndoRestore" : twoAmounts ? "whichAmount" : "confirmRestore")}
        </AppText>
      )}
      {failed ? <Banner tone="danger" text={t("notResolved")} icon="alert" /> : null}
      <View className="flex-row flex-wrap gap-2">
        {care ? (
          <Button
            className="grow"
            label={t("keepCare")}
            loading={busy === "keep"}
            disabled={isBlocked && busy !== "keep"}
            onPress={() => void resolve("keep")}
          />
        ) : null}
        {twoAmounts ? (
          <Button
            className="grow"
            label={t("keepMine")}
            loading={busy === "keep"}
            disabled={isBlocked && busy !== "keep"}
            onPress={() => void resolve("keep")}
          />
        ) : null}
        <Button
          className="grow"
          variant="soft"
          label={t(conflict.saleChanged ? "keepProposal" : "notNow")}
          disabled={busy !== null}
          onPress={() => setSeen(null)}
        />
        <Button
          className="grow"
          variant="danger"
          label={t(conflict.saleChanged ? "discardProposal" : care ? "discardCare" : "restore")}
          loading={busy === "restore"}
          disabled={isBlocked && busy !== "restore"}
          onPress={() => void resolve("restore")}
        />
      </View>
    </Card>
  );
}
