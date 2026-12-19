import { CameraView, useCameraPermissions } from "expo-camera";
import * as Device from "expo-device";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Image, Linking, Modal, Platform, Pressable, useWindowDimensions, View } from "react-native";

import { AppText, Banner, Button, IconButton, Screen, Thumb, useNavigationBarInset } from "@/lib/ui";

import type { Capture } from "./photo-storage";
import { PhotoZoomModal } from "./photo-zoom-modal";
import { useSheepWriter } from "./use-flock";
import { useSheepPhotoUri } from "./use-sheep-photo-uri";

type PhotoProps = { path?: string; id?: string; draft?: Capture | null; onDraft?: (value: Capture | null) => void };

type LibraryPickResult = { ok: true; photo: Capture | null } | { ok: false; reason: "denied" | "needsBuild" | "error" };

// Opens the device's gallery / file picker safely. Loaded dynamically so an
// older development APK that predates expo-image-picker shows a clean notice
// instead of crashing.
async function pickImageFromLibrary(): Promise<LibraryPickResult> {
  try {
    const ImagePicker = await import("expo-image-picker");
    if (Platform.OS !== "web") {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        return { ok: false, reason: "denied" };
      }
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 1,
    });
    if (result.canceled || !result.assets?.[0]) {
      return { ok: true, photo: null };
    }
    const asset = result.assets[0];
    return { ok: true, photo: { uri: asset.uri, width: asset.width || 1080 } };
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : String(caught);
    if (/native module|ExponentImagePicker|ImagePicker/i.test(message)) {
      return { ok: false, reason: "needsBuild" };
    }
    return { ok: false, reason: "error" };
  }
}

// In a form the picture belongs to the draft. From a profile it is saved immediately.
// Tapping an existing photo opens a full-screen zoomable viewer.
export function SheepPhoto({ path, id, draft, onDraft }: PhotoProps) {
  const { t } = useTranslation("sheep", { keyPrefix: "photo" });
  const [open, setOpen] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  const { width, fontScale } = useWindowDimensions();
  const stacked = !id && width / fontScale < 380;
  const saved = useSheepPhotoUri(path);
  const { picture } = useSheepWriter();
  const displayUri = draft === undefined ? saved : draft?.uri;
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
    <View className={stacked ? "items-center gap-3" : "flex-row items-center gap-3"}>
      <View>
        {displayUri ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("view")}
            onPress={() => setZoomOpen(true)}
            className="active:opacity-80"
            testID="sheep-photo-zoom-trigger">
            <Thumb icon="sheep" size="large" photoUri={displayUri} />
          </Pressable>
        ) : (
          <Thumb icon="sheep" size="large" photoUri={displayUri} />
        )}
        {id ? (
          <View className="absolute -bottom-1 -right-1 rounded-full border-2 border-card bg-card">
            <IconButton variant="soft" icon="camera" accessibilityLabel={label} onPress={() => setOpen(true)} />
          </View>
        ) : null}
      </View>
      {!id ? (
        <View className={stacked ? "self-stretch" : "flex-1"}>
          <Button icon="camera" variant="soft" label={label} onPress={() => setOpen(true)} />
        </View>
      ) : null}
      {open ? <SheepCameraModal hasPhoto={hasPhoto} save={save} close={() => setOpen(false)} /> : null}
      {zoomOpen && displayUri ? (
        <PhotoZoomModal
          uri={displayUri}
          onClose={() => setZoomOpen(false)}
          onReplace={() => {
            setZoomOpen(false);
            setOpen(true);
          }}
        />
      ) : null}
    </View>
  );
}

type CameraProps = { hasPhoto: boolean; save: (photo: Capture | null) => Promise<void>; close: () => void };

export function SheepCameraModal({ hasPhoto, save, close }: CameraProps) {
  const { t } = useTranslation("sheep", { keyPrefix: "photo" });
  const inset = useNavigationBarInset();
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<Capture | null>(null);
  const saving = useRef(false);
  const choosing = useRef(false);

  async function commit(value: Capture | null) {
    if (saving.current || choosing.current) return;
    saving.current = true;
    setBusy(true);
    setErrorMessage(null);
    try {
      await save(value);
    } catch {
      saving.current = false;
      setErrorMessage(t("error"));
      setBusy(false);
    }
  }

  async function pickFromLibrary() {
    if (saving.current || choosing.current) return;
    choosing.current = true;
    setErrorMessage(null);
    const picked = await pickImageFromLibrary().finally(() => {
      choosing.current = false;
    });
    if (!picked.ok) {
      setErrorMessage(t(picked.reason === "denied" ? "libraryDenied" : picked.reason === "needsBuild" ? "libraryNeedsBuild" : "error"));
      return;
    }
    if (picked.photo) {
      setPreview(picked.photo);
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
          {errorMessage ? <Banner tone="warn" icon="alert" text={errorMessage} /> : null}
          {preview ? (
            <>
              <Image style={{ flex: 1 }} source={{ uri: preview.uri }} resizeMode="contain" />
              <Button loading={busy} label={t("use")} onPress={() => void commit(preview)} />
              <Button
                disabled={busy}
                variant="soft"
                label={t("retake")}
                onPress={() => {
                  setErrorMessage(null);
                  setPreview(null);
                }}
              />
            </>
          ) : (
            <>
              {Platform.OS === "web" || !Device.isDevice ? (
                <View className="flex-1 justify-center gap-3">
                  <AppText color="muted">{t("unsupported")}</AppText>
                  <Button label={t("chooseFile")} disabled={busy} onPress={() => void pickFromLibrary()} />
                </View>
              ) : (
                <>
                  <Camera capture={setPreview} failed={() => setErrorMessage(t("error"))} />
                  <Button variant="soft" label={t("chooseFile")} disabled={busy} onPress={() => void pickFromLibrary()} />
                </>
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
  const capturing = useRef(false);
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
    if (!ready || !camera.current || capturing.current) return;
    capturing.current = true;
    setBusy(true);
    try {
      const picture = await camera.current.takePictureAsync();
      capture(picture);
    } catch {
      capturing.current = false;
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
