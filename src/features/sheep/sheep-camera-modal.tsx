import { CameraView, useCameraPermissions } from "expo-camera";
import * as Device from "expo-device";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Image, Linking, Modal, Platform, View } from "react-native";
import { AppText, Banner, Button, IconButton, Screen, Thumb, useNavigationBarInset } from "@/lib/ui";
import type { Capture } from "./photo-storage";
import { useSheepWriter } from "./use-flock";
import { useSheepPhotoUri } from "./use-sheep-photo-uri";

type PhotoProps = { path?: string; id?: string; draft?: Capture | null; onDraft?: (value: Capture | null) => void };

// In a form the picture belongs to the draft. From a profile it is saved immediately.
export function SheepPhoto({ path, id, draft, onDraft }: PhotoProps) {
  const { t } = useTranslation("sheep", { keyPrefix: "photo" });
  const [open, setOpen] = useState(false);
  const saved = useSheepPhotoUri(path);
  const { picture } = useSheepWriter();
  const hasPhoto = draft === undefined ? Boolean(path) : Boolean(draft);
  const label = t(hasPhoto ? "replace" : "take");
  async function save(value: Capture | null) {
    if (id) {
      const result = await picture(id, value);
      if (!result.ok) throw new Error("Photo not saved");
    } else {
      onDraft?.(value);
    }
    setOpen(false);
  }
  return (
    <View className="flex-row items-center gap-3">
      <View>
        <Thumb icon="sheep" size="large" photoUri={draft === undefined ? saved : draft?.uri} />
        {id ? (
          <View className="absolute -bottom-1 -right-1 rounded-full border-2 border-card bg-card">
            <IconButton variant="soft" icon="camera" accessibilityLabel={label} onPress={() => setOpen(true)} />
          </View>
        ) : null}
      </View>
      {!id ? (
        <View className="flex-1">
          <Button icon="camera" variant="soft" label={label} onPress={() => setOpen(true)} />
        </View>
      ) : null}
      {open ? <SheepCameraModal hasPhoto={hasPhoto} save={save} close={() => setOpen(false)} /> : null}
    </View>
  );
}

type CameraProps = { hasPhoto: boolean; save: (photo: Capture | null) => Promise<void>; close: () => void };
export function SheepCameraModal({ hasPhoto, save, close }: CameraProps) {
  const { t } = useTranslation("sheep", { keyPrefix: "photo" });
  const inset = useNavigationBarInset();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [preview, setPreview] = useState<Capture | null>(null);
  async function commit(value: Capture | null) {
    setBusy(true);
    try {
      await save(value);
    } catch {
      setError(true);
      setBusy(false);
    }
  }
  return (
    <Modal
      visible
      animationType="slide"
      onRequestClose={() => {
        if (!busy) close();
      }}>
      <Screen>
        <View className="flex-1 gap-3 px-5" style={{ paddingBottom: inset + 16 }}>
          <View className="flex-row items-center justify-between">
            <AppText variant="heading">{t(hasPhoto ? "replace" : "take")}</AppText>
            <IconButton icon="x" accessibilityLabel={t("close")} onPress={close} disabled={busy} />
          </View>
          {error ? <Banner tone="warn" icon="alert" text={t("error")} /> : null}
          {preview ? (
            <>
              <Image style={{ flex: 1 }} source={{ uri: preview.uri }} resizeMode="contain" />
              <Button loading={busy} label={t("use")} onPress={() => void commit(preview)} />
              <Button
                disabled={busy}
                variant="soft"
                label={t("retake")}
                onPress={() => {
                  setError(false);
                  setPreview(null);
                }}
              />
            </>
          ) : (
            <>
              {Platform.OS === "web" || !Device.isDevice ? (
                <AppText>{t("unsupported")}</AppText>
              ) : (
                <Camera capture={setPreview} failed={() => setError(true)} />
              )}
              {hasPhoto ? <Button loading={busy} variant="danger" label={t("remove")} onPress={() => void commit(null)} /> : null}
            </>
          )}
        </View>
      </Screen>
    </Modal>
  );
}

function Camera({ capture, failed }: { capture: (value: Capture) => void; failed: () => void }) {
  const { t } = useTranslation("sheep", { keyPrefix: "photo" });
  const [permission, request] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!permission) return null;
  if (!permission.granted) {
    const blocked = !permission.canAskAgain;
    return (
      <>
        <AppText>{t(blocked ? "denied" : "prompt")}</AppText>
        <Button
          label={t(blocked ? "settings" : "allow")}
          onPress={() => {
            if (blocked) void Linking.openSettings().catch(failed);
            else void request().catch(failed);
          }}
        />
      </>
    );
  }
  async function shoot() {
    if (!ready || !camera.current || busy) return;
    setBusy(true);
    try {
      const picture = await camera.current.takePictureAsync();
      capture(picture);
    } catch {
      failed();
      setBusy(false);
    }
  }
  return (
    <>
      <CameraView ref={camera} style={{ flex: 1 }} facing="back" onMountError={failed} onCameraReady={() => setReady(true)} />
      <Button icon="camera" label={t("shutter")} disabled={!ready} loading={busy} onPress={() => void shoot()} />
    </>
  );
}
