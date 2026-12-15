import { Platform } from "react-native";

import { newId } from "@/lib/db/new-id";
import { supabase } from "@/lib/supabase/client";
import type { LocalDatabase } from "@/lib/db/local-database";
import { cacheDownloadedPhoto, saveSheepPhotoLocally, type PhotoChange, type uploadWaitingPhotos } from "./sheep-photos";

const bucket = "sheep-photos";
export type Capture = { uri: string; width: number };
const signed = new Map<string, { uri: string; expires: number }>();
const listeners = new Set<(path: string) => void>();
const versions = new Map<string, string>();
let generation = 0;
export function watchPictures(update: (path: string) => void) {
  listeners.add(update);
  return () => {
    listeners.delete(update);
  };
}

export async function forgetPhotos() {
  generation++;
  signed.clear();
  versions.clear();
  if (Platform.OS !== "web") {
    const { Directory, Paths } = await import("expo-file-system");
    const folder = new Directory(Paths.document, bucket);
    if (folder.exists) folder.delete();
  }
}

async function localFile(path: string) {
  const { Directory, File, Paths } = await import("expo-file-system");
  const [farm, name] = path.split("/");
  const folder = new Directory(Paths.document, bucket, farm);
  folder.create({ intermediates: true, idempotent: true });
  return new File(folder, name);
}

// Process outside the transaction. A failed tag check should never overwrite a photo.
export async function preparePhoto(farmId: string, id: string, capture: Capture | null | undefined): Promise<PhotoChange | undefined> {
  if (capture === undefined) return;
  let jpeg: string | null = null;
  if (capture) {
    const { ImageManipulator, SaveFormat } = await import("expo-image-manipulator");
    const context = ImageManipulator.manipulate(capture.uri);
    if (capture.width > 1080) context.resize({ width: 1080 });
    const image = await context.renderAsync();
    try {
      jpeg = (await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.75 })).uri;
    } finally {
      image.release();
      context.release();
    }
  }
  return (transaction) =>
    saveSheepPhotoLocally(transaction, farmId, id, async (path) => {
      signed.clear();
      versions.delete(path);
      if (Platform.OS === "web") {
        if (jpeg) {
          const response = await fetch(jpeg);
          const bytes = await response.arrayBuffer();
          const { error } = await supabase.storage.from(bucket).upload(path, bytes, { upsert: true, contentType: "image/jpeg", cacheControl: "0" });
          if (error) throw error;
          listeners.forEach((update) => update(path));
        }
        return null;
      }
      const { File } = await import("expo-file-system");
      const destination = await localFile(path);
      if (jpeg) {
        await new File(jpeg).move(destination, { overwrite: true });
      } else if (destination.exists) {
        destination.delete();
      }
      if (jpeg) listeners.forEach((update) => update(path));
      return jpeg ? destination.uri : null;
    });
}

// iOS can relocate the application container. Resolve the saved path against
// today's document directory rather than relying on an old absolute URI.
export const uploadPhoto: Parameters<typeof uploadWaitingPhotos>[3] = async ({ photo_path: path }) => {
  const file = await localFile(path);
  const bytes = await file.bytes();
  const { error } = await supabase.storage.from(bucket).upload(path, bytes.buffer, { upsert: true, contentType: "image/jpeg", cacheControl: "0" });
  if (error) throw error;
};

export async function pictureUri(database: LocalDatabase, path: string, online: boolean, user: string, showCached: (uri: string) => void) {
  const start = generation;
  const file = Platform.OS === "web" ? null : await localFile(path);
  const version = file?.modificationTime;
  const uri = () => (file?.exists ? `${file.uri}?v=${file.modificationTime}` : null);
  let revision: string | undefined;
  if (file?.exists) {
    const local = uri();
    if (local) showCached(local);
    if (!online || (await database.first("select 1 from pending_photo_uploads where photo_path=?", [path]))) return local;
    const result = await supabase.storage.from(bucket).info(path);
    if (result.error || start !== generation) return local;
    revision = result.data.updatedAt;
    if (!revision || versions.get(path) === revision) return local;
  }
  const key = `${user}:${path}`;
  const cached = signed.get(key);
  if (cached && cached.expires > Date.now()) return cached.uri;
  if (!online) return null;
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 3600);
  if (error || start !== generation) return uri();
  if (!file) {
    signed.set(key, { uri: data.signedUrl, expires: Date.now() + 3500000 });
    return data.signedUrl;
  }
  const { File, Paths } = await import("expo-file-system");
  const temporary = new File(Paths.cache, `${newId()}.jpg`);
  try {
    await File.downloadFileAsync(data.signedUrl, temporary);
    await cacheDownloadedPhoto(database, user, path, async () => {
      if (start !== generation || version !== file.modificationTime) return;
      await temporary.move(file, { overwrite: true });
      if (revision) versions.set(path, revision);
    });
    return uri();
  } finally {
    if (temporary.uri !== file.uri && temporary.exists) temporary.delete();
  }
}
