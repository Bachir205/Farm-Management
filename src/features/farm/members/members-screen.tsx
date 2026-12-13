import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Platform, RefreshControl, Share, View } from "react-native";

import { useAuth } from "@/features/auth/auth-context";
import { useSync } from "@/features/sync/sync-context";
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
  FormScrollView,
  IconButton,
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
type Busy = { what: "invite" } | { what: "cancel"; inviteId: string };

type BusyProps = {
  busy: Busy | null;
  setBusy: (busy: Busy | null) => void;
};

// What the owner has opened on a worker, in place of their row: one at a time.
type Opened = { what: "rename" | "remove"; userId: string };

// Who belongs to the farm. Its owner also invites workers here, sees the codes
// that were not used yet, corrects a worker's name and removes a worker.
export function MembersScreen() {
  const { t } = useTranslation("members");
  const { t: tCommon } = useTranslation("common");
  const { farm } = useFarm();
  const { status, refresh } = useMembers();
  const goBack = useGoBack("/farm");

  // Someone may have joined since the server was last asked.
  useOnScreenFocus(() => {
    void refresh();
  });

  return (
    <Screen>
      <BackHeader title={t("title")} subtitle={farm?.name} backLabel={tCommon("back")} onBack={goBack} />
      {status === "loading" ? <Loading /> : <Lists />}
    </Screen>
  );
}

function Loading() {
  const { t } = useTranslation("members");

  return (
    // One thing for a screen reader, read with its words: without them Android only says "busy".
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={t("loading")}
      aria-busy
      className="flex-1 items-center justify-center gap-3">
      <ActivityIndicator size="large" color={colors.primary} accessible={false} importantForAccessibility="no" />
      <AppText variant="description" color="muted">
        {t("loading")}
      </AppText>
    </View>
  );
}

function Lists() {
  const { t } = useTranslation("members");
  const { t: tSync } = useTranslation("sync");
  const { farm } = useFarm();
  const { user } = useAuth();
  const { members, invites, outOfDate, refresh } = useMembers();
  const { waiting, lastResult } = useSync();
  const isOwner = farm?.role === "owner";

  const [busy, setBusy] = useState<Busy | null>(null);
  // The worker whose name the owner is correcting, or whom the owner is about to remove.
  const [opened, setOpened] = useState<Opened | null>(null);
  // The code the form just gave: it is scrolled into view, on a small screen too.
  const [justMade, setJustMade] = useState<string | null>(null);
  const [pulled, setPulled] = useState(false);

  const readAgain = async () => {
    setPulled(true);
    await refresh();
    setPulled(false);
  };
  const close = () => setOpened(null);

  // What the owner changed here is on this phone and could not be sent yet.
  const notSent = waiting > 0 && lastResult !== null && !lastResult.ok;

  return (
    <FormScrollView
      aboveTabBar
      contentContainerClassName="gap-3 px-5 pb-6 pt-1.5"
      refreshControl={
        <RefreshControl refreshing={pulled} onRefresh={readAgain} colors={[colors.primary]} tintColor={colors.primary} />
      }>
      {notSent ? (
        <Banner tone="warn" icon="cloud-off" text={tSync("offline", { count: waiting })} onPress={readAgain} />
      ) : outOfDate ? (
        <Banner tone="warn" icon="cloud-off" text={t("outOfDate")} onPress={readAgain} />
      ) : null}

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
        {members.map((member) => {
          const isMe = member.userId === user?.id;
          const open = opened?.userId === member.userId ? opened.what : null;
          // Only the owner changes someone, and never themself.
          const canChange = isOwner && member.role === "worker";

          if (member.refused) {
            return <RefusedChange key={member.userId} member={member} isMe={isMe} disabled={busy !== null} />;
          }
          if (open === "rename") {
            return <RenameCard key={member.userId} member={member} disabled={busy !== null} onClose={close} />;
          }
          if (open === "remove") {
            return <RemoveConfirmation key={member.userId} member={member} disabled={busy !== null} onClose={close} />;
          }
          return (
            <Person
              key={member.userId}
              member={member}
              isMe={isMe}
              onRename={canChange ? () => setOpened({ what: "rename", userId: member.userId }) : undefined}
              onRemove={canChange ? () => setOpened({ what: "remove", userId: member.userId }) : undefined}
              disabled={busy !== null}
            />
          );
        })}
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

// How a person is called. A worker is shown under the name the owner gave them.
// The owner has no name: "You" on their own phone, "Owner" on the others.
function usePersonLabels(member: Member, isMe: boolean) {
  const { t } = useTranslation("members");
  const role = t(`people.${member.role}`);
  const you = t("people.you");

  return {
    // Someone without a name is shown by "You" or, on the other phones, by their role alone.
    title: member.name ?? (isMe ? you : role),
    description: member.name ? (isMe ? `${you} · ${role}` : role) : isMe ? role : undefined,
  };
}

type PersonProps = {
  member: Member;
  // This row is the person holding the phone.
  isMe: boolean;
  // Given when this row offers to correct the name, and to remove the person.
  onRename?: () => void;
  onRemove?: () => void;
  // The two buttons are switched off, not hidden, while a request is on its way.
  disabled?: boolean;
};

// One person of the farm.
function Person({ member, isMe, onRename, onRemove, disabled = false }: PersonProps) {
  const { t } = useTranslation("members");
  const { title, description } = usePersonLabels(member, isMe);

  return (
    <Row
      // The owner holds the keys of the farm.
      leading={<Badge tone={member.role === "owner" ? "ok" : "neutral"} icon={member.role === "owner" ? "key" : "users"} />}
      title={title}
      description={description}
      trailing={
        onRename || onRemove ? (
          <View className="flex-row items-center">
            {onRename ? (
              <IconButton icon="edit" accessibilityLabel={t("rename.button", { name: title })} disabled={disabled} onPress={onRename} />
            ) : null}
            {onRemove ? (
              <Button variant="ghost" size="small" label={t("remove.button")} disabled={disabled} onPress={onRemove} />
            ) : null}
          </View>
        ) : undefined
      }
    />
  );
}

type OpenedProps = {
  member: Member;
  // A request of another part of the screen is on its way.
  disabled: boolean;
  // Back to the plain row.
  onClose: () => void;
};

// The owner corrects a worker's name, in place of their row. It is saved on
// this phone at once, with or without a connection.
function RenameCard({ member, disabled, onClose }: OpenedProps) {
  const { t } = useTranslation("members");
  const { renameMember } = useMembers();
  const [name, setName] = useState(member.name ?? "");
  const [nameMissing, setNameMissing] = useState(false);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (disabled || saving) {
      return;
    }
    const typedName = name.trim();
    setNameMissing(typedName === "");
    if (typedName === "") {
      return;
    }
    setSaving(true);
    await renameMember(member.userId, typedName);
    onClose();
  };

  return (
    // The card opens where the row was, often at the bottom of the screen: it must be in view, keyboard open.
    <BroughtIntoView>
      <AboveKeyboard>
        <Card className="gap-3">
          <View className="flex-row items-center gap-3">
            <Badge tone="neutral" icon="edit" />
            <View className="flex-1">
              <AppText variant="strong">{t("rename.title")}</AppText>
              <AppText variant="description" color="muted">
                {t("rename.text")}
              </AppText>
            </View>
          </View>
          <TextField
            // The card already says what the field is for.
            label={t("rename.title")}
            labelHidden
            value={name}
            onChangeText={(text) => {
              setName(text);
              setNameMissing(false);
            }}
            error={nameMissing ? t("errors.nameRequired") : undefined}
            editable={!saving}
            maxLength={longestName}
            autoFocus
            autoCapitalize="words"
            autoCorrect={false}
            autoComplete="off"
            returnKeyType="done"
            onSubmitEditing={save}
          />
          <View className="flex-row flex-wrap gap-2.5">
            <Button className="grow" variant="soft" label={t("rename.cancel")} disabled={saving} onPress={onClose} />
            <Button className="grow" label={t("rename.save")} loading={saving} disabled={disabled} onPress={save} />
          </View>
        </Card>
      </AboveKeyboard>
    </BroughtIntoView>
  );
}

// Removing someone asks once more, in place of their row: a second press on
// the same spot must not be enough to take a worker out of the farm. The
// removal is saved on this phone at once, with or without a connection.
function RemoveConfirmation({ member, disabled, onClose }: OpenedProps) {
  const { t } = useTranslation("members");
  const { removeMember } = useMembers();
  const [removing, setRemoving] = useState(false);

  const remove = async () => {
    if (disabled || removing) {
      return;
    }
    setRemoving(true);
    await removeMember(member.userId);
    onClose();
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
        <View className="flex-row gap-2.5">
          <Button className="flex-1" variant="soft" label={t("remove.keep")} disabled={disabled || removing} onPress={onClose} />
          <Button className="flex-1" variant="danger" label={t("remove.confirm")} loading={removing} disabled={disabled} onPress={remove} />
        </View>
      </Card>
    </BroughtIntoView>
  );
}

// A change to this person that the server would not take: a new name, or their
// removal. The person is shown as the owner wanted them, and stays so until
// the owner takes the change back.
function RefusedChange({ member, isMe, disabled }: { member: Member; isMe: boolean; disabled: boolean }) {
  const { t } = useTranslation("members");
  const { undoChange } = useMembers();
  const { title } = usePersonLabels(member, isMe);

  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-3">
        <Badge tone="danger" icon="alert" />
        <View className="flex-1">
          <AppText variant="strong">{title}</AppText>
          <AppText variant="description" color="danger">
            {t("refused.text")}
          </AppText>
        </View>
      </View>
      <Button variant="soft" size="small" label={t("refused.undo")} disabled={disabled} onPress={() => void undoChange(member.userId)} />
    </Card>
  );
}
