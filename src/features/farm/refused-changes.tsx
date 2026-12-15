import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { useRefusedFeedCount } from "@/features/farm/feed/use-feed";
import { useRefusedSheepCount } from "@/features/sheep/use-flock";
import { useSync } from "@/features/sync/sync-context";
import { AppText, Badge, Banner, Button, Card } from "@/lib/ui";

import { useFarm } from "./farm-context";
import { useMembers } from "./members/members-context";

type RefusedChangesProps = {
  // The screen this banner is on already lists what was refused, in red: the
  // banner then points below instead of leading there.
  inMembers?: boolean;
  inAnimals?: boolean;
  inFeed?: boolean;
};

// First in the scrolling content: the question that opens here must fit even
// on small phones. A refusal is separate from any other changes being sent.
export function RefusedChanges({ inMembers = false, inAnimals = false, inFeed = false }: RefusedChangesProps) {
  const { t } = useTranslation("sync");
  const router = useRouter();
  const { refused: count } = useSync();
  const { farm } = useFarm();
  const { members } = useMembers();
  const refusedSheep = useRefusedSheepCount();
  const refusedFeed = useRefusedFeedCount();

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
  if (refusedFeed > 0) {
    return (
      <Banner
        tone="danger"
        icon="alert"
        title={title}
        text={inFeed ? t("reviewFeedBelow") : t("reviewFeed")}
        onPress={inFeed ? undefined : () => router.push("/farm/feed", { withAnchor: true })}
      />
    );
  }
  // The count is for the whole account. Do not direct someone to the people,
  // the animals or the feed of this farm for a change that does not belong to them.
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
