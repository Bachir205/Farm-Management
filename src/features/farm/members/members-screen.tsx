import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Platform, RefreshControl, Share, View } from "react-native";

import { useAuth } from "@/features/auth/auth-context";
import { formatDay } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import type { RequestErrorCode } from "@/lib/supabase/request-tools";
import colors from "@/lib/theme/colors.json";
import {
  AboveKeyboard,
  AppText,
  BackHeader,
  Badge,
  Banner,
  BroughtIntoView,
  Button,
  Card,
  EmptyState,
  FormScrollView,
  Row,
  Screen,
  TextField,
} from "@/lib/ui";

import { useFarm } from "../farm-context";
import { spacedInviteCode } from "../setup/invite-code";
import { useMembers, type Invite, type Member } from "./members-context";

// The longest name a worker can be given. The server has the same rule.
const longestName = 60;

// A browser without a share sheet gets no "Share" button. The code can still be selected and copied.
const canShare = Platform.OS !== "web" || (typeof navigator !== "undefined" && "share" in navigator);

// The one request that is on its way. While it is, nothing else on the screen can be pressed.
type Busy = { what: "invite" } | { what: "cancel"; inviteId: string } | { what: "remove"; userId: string };

type BusyProps = {
  busy: Busy | null;
  setBusy: (busy: Busy | null) => void;
};

// Who belongs to the farm. Its owner also invites workers here, sees the codes
// that were not used yet, and removes a worker.
export function MembersScreen() {
  const { t } = useTranslation("members");
  const { t: tCommon } = useTranslation("common");
  const { farm } = useFarm();
  const { status, refresh } = useMembers();
  const goBack = useGoBack("/farm");

  // Someone may have joined since the lists were read.
  useOnScreenFocus(() => {
    void refresh();
  });

  return (
    <Screen>
      <BackHeader title={t("title")} subtitle={farm?.name} backLabel={tCommon("back")} onBack={goBack} />
      {status === "loading" ? <Loading /> : status === "failed" ? <NotLoaded /> : <Lists />}
    </Screen>
  );
}

function Loading() {
  const { t } = useTranslation("members");

  return (
    <View accessibilityRole="progressbar" aria-busy className="flex-1 items-center justify-center gap-3">
      <ActivityIndicator size="large" color={colors.primary} />
      <AppText variant="description" color="muted">
        {t("loading")}
      </AppText>
    </View>
  );
}

// The lists could not be read and there is nothing to show from before.
function NotLoaded() {
  const { t } = useTranslation("members");
  const { error, refresh } = useMembers();
  const [trying, setTrying] = useState(false);
  const offline = error === "offline";

  return (
    <View className="flex-1 justify-center pb-8">
      <EmptyState
        icon={offline ? "cloud-off" : "alert"}
        title={t(offline ? "notLoaded.offlineTitle" : "notLoaded.unknownTitle")}
        text={t("notLoaded.text")}>
        <Button
          icon="refresh"
          label={t("notLoaded.retry")}
          loading={trying}
          onPress={async () => {
            setTrying(true);
            await refresh();
            setTrying(false);
          }}
        />
      </EmptyState>
    </View>
  );
}

function Lists() {
  const { t } = useTranslation("members");
  const { farm } = useFarm();
  const { user } = useAuth();
  const { members, invites, outOfDate, refresh } = useMembers();
  const isOwner = farm?.role === "owner";

  const [busy, setBusy] = useState<Busy | null>(null);
  // The worker the owner is about to remove: their row asks to confirm.
  const [removing, setRemoving] = useState<string | null>(null);
  // The code the form just gave: it is scrolled into view, on a small screen too.
  const [justMade, setJustMade] = useState<string | null>(null);
  const [pulled, setPulled] = useState(false);

  const readAgain = async () => {
    setPulled(true);
    await refresh();
    setPulled(false);
  };

  return (
    <FormScrollView
      aboveTabBar
      contentContainerClassName="gap-3 px-5 pb-6 pt-1.5"
      refreshControl={
        <RefreshControl refreshing={pulled} onRefresh={readAgain} colors={[colors.primary]} tintColor={colors.primary} />
      }>
      {outOfDate ? <Banner tone="warn" icon="cloud-off" text={t("outOfDate")} onPress={readAgain} /> : null}

      {isOwner ? (
        <AboveKeyboard>
          <InviteCard busy={busy} setBusy={setBusy} onCode={setJustMade} />
        </AboveKeyboard>
      ) : null}

      {isOwner && invites.length > 0 ? (
        <View className="gap-2">
          <SectionTitle title={t("waiting.title")} />
          {invites.map((invite) =>
            invite.id === justMade ? (
              <BroughtIntoView key={invite.id}>
                <WaitingCode invite={invite} busy={busy} setBusy={setBusy} />
              </BroughtIntoView>
            ) : (
              <WaitingCode key={invite.id} invite={invite} busy={busy} setBusy={setBusy} />
            ),
          )}
        </View>
      ) : null}

      <View className="gap-2">
        <SectionTitle title={t("people.title")} />
        {members.map((member) =>
          removing === member.userId ? (
            <RemoveConfirmation
              key={member.userId}
              member={member}
              busy={busy}
              setBusy={setBusy}
              onClose={() => setRemoving(null)}
            />
          ) : (
            <Person
              key={member.userId}
              member={member}
              isMe={member.userId === user?.id}
              // Only the owner removes someone, and never themself.
              onRemove={isOwner && member.role === "worker" ? () => setRemoving(member.userId) : undefined}
              removeDisabled={busy !== null}
            />
          ),
        )}
        {isOwner ? null : (
          <AppText variant="description" color="muted" className="px-1 pt-1">
            {t("ownerOnly")}
          </AppText>
        )}
      </View>
    </FormScrollView>
  );
}

function SectionTitle({ title }: { title: string }) {
  return (
    <AppText variant="heading" accessibilityRole="header" className="mt-0.5">
      {title}
    </AppText>
  );
}

function RequestBanner({ problem }: { problem: RequestErrorCode }) {
  const { t } = useTranslation("members");

  return (
    <Banner
      tone={problem === "offline" ? "warn" : "danger"}
      icon={problem === "offline" ? "cloud-off" : "alert"}
      text={t(`errors.${problem}`)}
    />
  );
}

// The owner types who the code is for. The name follows the code: it is the
// name the worker has in the list once they have joined.
function InviteCard({ busy, setBusy, onCode }: BusyProps & { onCode: (inviteId: string) => void }) {
  const { t } = useTranslation("members");
  const { invite } = useMembers();

  const [name, setName] = useState("");
  const [nameMissing, setNameMissing] = useState(false);
  const [problem, setProblem] = useState<RequestErrorCode | null>(null);
  // The person who already had a code, which was shown again instead of making a second one.
  const [alreadyWaiting, setAlreadyWaiting] = useState<string | null>(null);
  const sending = busy?.what === "invite";

  const send = async () => {
    if (busy) {
      return;
    }
    const typedName = name.trim();
    setProblem(null);
    setAlreadyWaiting(null);
    setNameMissing(typedName === "");
    if (typedName === "") {
      return;
    }

    setBusy({ what: "invite" });
    const result = await invite(typedName);
    setBusy(null);
    if (!result.ok) {
      setProblem(result.error);
      return;
    }
    // The code is now in the list just below. The field is free for the next person.
    setName("");
    onCode(result.invite.id);
    if (result.alreadyWaiting) {
      setAlreadyWaiting(result.invite.memberName);
    }
  };

  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-3">
        <Badge tone="ok" icon="users" />
        <View className="flex-1">
          <AppText variant="strong">{t("invite.title")}</AppText>
          <AppText variant="description" color="muted">
            {t("invite.text")}
          </AppText>
        </View>
      </View>
      <TextField
        label={t("invite.name")}
        value={name}
        onChangeText={(text) => {
          setName(text);
          setNameMissing(false);
          setProblem(null);
          setAlreadyWaiting(null);
        }}
        placeholder={t("invite.namePlaceholder")}
        error={nameMissing ? t("errors.nameRequired") : undefined}
        editable={!busy}
        maxLength={longestName}
        autoCapitalize="words"
        autoCorrect={false}
        autoComplete="off"
        returnKeyType="done"
        onSubmitEditing={send}
      />
      {problem ? <RequestBanner problem={problem} /> : null}
      {alreadyWaiting ? (
        <Banner tone="neutral" icon="info" text={t("invite.alreadyWaiting", { name: alreadyWaiting })} />
      ) : null}
      <Button label={t("invite.button")} loading={sending} disabled={busy !== null && !sending} onPress={send} />
    </Card>
  );
}

// A code nobody has used yet: who it is for, the code to read out or share, and how long it lasts.
function WaitingCode({ invite, busy, setBusy }: BusyProps & { invite: Invite }) {
  const { t, i18n } = useTranslation("members");
  const { farm } = useFarm();
  const { cancelInvite } = useMembers();
  const [problem, setProblem] = useState<RequestErrorCode | null>(null);

  const cancelling = busy?.what === "cancel" && busy.inviteId === invite.id;
  const code = spacedInviteCode(invite.code);
  const until = formatDay(invite.expiresAt, i18n.language);

  const share = async () => {
    try {
      await Share.share({ message: t("waiting.shareMessage", { farm: farm?.name ?? "", code, date: until }) });
    } catch {
      // The phone could not open its share sheet. The code stays on screen to be read out.
    }
  };

  const cancel = async () => {
    if (busy) {
      return;
    }
    setProblem(null);
    setBusy({ what: "cancel", inviteId: invite.id });
    const result = await cancelInvite(invite.id);
    setBusy(null);
    if (!result.ok) {
      setProblem(result.error);
    }
  };

  return (
    <Card className="gap-2.5">
      <View className="flex-row items-center gap-3">
        <Badge tone="neutral" icon="clock" />
        <View className="flex-1">
          <AppText variant="strong">{invite.memberName}</AppText>
          <AppText variant="description" color="muted">
            {t("waiting.until", { date: until })}
          </AppText>
        </View>
      </View>
      {/* A screen reader spells the code out instead of trying to read it as two words. */}
      <AppText
        variant="code"
        selectable
        className="text-center"
        accessibilityLabel={`${t("waiting.codeLabel", { name: invite.memberName })}: ${invite.code.split("").join(" ")}`}>
        {code}
      </AppText>
      {problem ? <RequestBanner problem={problem} /> : null}
      {/* Side by side while both labels fit, one under the other when they do not (large text,
          a longer language): a button cut to "Cancel co…" cannot be read. */}
      <View className="flex-row flex-wrap gap-2.5">
        {canShare ? (
          <Button
            className="grow"
            variant="soft"
            size="small"
            icon="share"
            label={t("waiting.share")}
            disabled={busy !== null}
            onPress={share}
          />
        ) : null}
        <Button
          className="grow"
          variant="ghost"
          size="small"
          label={t("waiting.cancel")}
          loading={cancelling}
          disabled={busy !== null && !cancelling}
          onPress={cancel}
        />
      </View>
    </Card>
  );
}

type PersonProps = {
  member: Member;
  // This row is the person holding the phone.
  isMe: boolean;
  // Given when this row offers "Remove". The button is switched off, not
  // hidden, while another request is on its way.
  onRemove?: () => void;
  removeDisabled?: boolean;
};

// One person of the farm. A worker is shown under the name the owner gave them.
// The owner has no name: "You" on their own phone, "Owner" on the others.
function Person({ member, isMe, onRemove, removeDisabled = false }: PersonProps) {
  const { t } = useTranslation("members");
  const role = t(`people.${member.role}`);
  const you = t("people.you");

  // Someone without a name is shown by "You" or, on the other phones, by their role alone.
  const title = member.name ?? (isMe ? you : role);
  const description = member.name ? (isMe ? `${you} · ${role}` : role) : isMe ? role : undefined;

  return (
    <Row
      // The owner holds the keys of the farm.
      leading={<Badge tone={member.role === "owner" ? "ok" : "neutral"} icon={member.role === "owner" ? "key" : "users"} />}
      title={title}
      description={description}
      trailing={
        onRemove ? (
          <Button variant="ghost" size="small" label={t("remove.button")} disabled={removeDisabled} onPress={onRemove} />
        ) : undefined
      }
    />
  );
}

type RemoveConfirmationProps = BusyProps & {
  member: Member;
  // Back to the plain row: the owner keeps the worker, or the worker is gone.
  onClose: () => void;
};

// Removing someone asks once more, in place of their row: a second press on
// the same spot must not be enough to take a worker out of the farm.
function RemoveConfirmation({ member, busy, setBusy, onClose }: RemoveConfirmationProps) {
  const { t } = useTranslation("members");
  const { removeMember } = useMembers();
  const [problem, setProblem] = useState<RequestErrorCode | null>(null);
  const sending = busy?.what === "remove" && busy.userId === member.userId;

  const remove = async () => {
    if (busy) {
      return;
    }
    setProblem(null);
    setBusy({ what: "remove", userId: member.userId });
    const result = await removeMember(member.userId);
    setBusy(null);
    if (result.ok) {
      onClose();
    } else {
      setProblem(result.error);
    }
  };

  return (
    // The question opens where the row was, often at the bottom of the screen: its two buttons must be in view.
    <BroughtIntoView>
      <Card className="gap-3">
        <View className="flex-row items-center gap-3">
          <Badge tone="danger" icon="alert" />
          <View className="flex-1">
            <AppText variant="strong">{t("remove.title", { name: member.name ?? t("people.worker") })}</AppText>
            <AppText variant="description" color="muted">
              {t("remove.text")}
            </AppText>
          </View>
        </View>
        {problem ? <RequestBanner problem={problem} /> : null}
        <View className="flex-row gap-2.5">
          <Button className="flex-1" variant="soft" label={t("remove.keep")} disabled={busy !== null} onPress={onClose} />
          <Button
            className="flex-1"
            variant="danger"
            label={t("remove.confirm")}
            loading={sending}
            disabled={busy !== null && !sending}
            onPress={remove}
          />
        </View>
      </Card>
    </BroughtIntoView>
  );
}
