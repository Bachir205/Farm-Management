import { belongsTo } from "../../lib/db/account.ts";
import type { DatabaseCalls, LocalDatabase } from "../../lib/db/local-database";
import { changeRowIn } from "../../lib/sync/local-changes.ts";

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const valid = new RegExp(`^${uuid}/${uuid}[.]jpg$`, "i");
export const validPhoto = (path: string, farmId: string) => path.startsWith(`${farmId}/`) && valid.test(path);
export type PhotoChange = (transaction: DatabaseCalls) => Promise<void>;
type Upload = { photo_path: string; farm_id: string; local_uri: string; created_at: string };

// The file is already compressed. Keep the path and its delivery together,
// including when a new animal and its first picture are saved at once.
export async function saveSheepPhotoLocally(transaction: DatabaseCalls, farmId: string, id: string, store: (path: string) => Promise<string | null>) {
  const path = `${farmId}/${id}.jpg`;
  if (!validPhoto(path, farmId) || !(await transaction.first("select id from sheep where farm_id=? and id=? and deleted_at is null", [farmId, id]))) {
    throw new Error("Unknown sheep");
  }
  const localUri = await store(path);
  await changeRowIn(transaction, "sheep", { id }, { photo_path: localUri ? path : null });
  if (localUri) {
    await transaction.run(
      `insert into pending_photo_uploads (photo_path, farm_id, local_uri, created_at) values (?,?,?,?)
      on conflict(photo_path) do update set local_uri=excluded.local_uri, created_at=excluded.created_at`,
      [path, farmId, localUri, new Date().toISOString()],
    );
  } else {
    await transaction.run("delete from pending_photo_uploads where photo_path=?", [path]);
  }
  transaction.changed(["pending_photo_uploads", "sheep"]);
}

export async function uploadWaitingPhotos(database: LocalDatabase, userId: string, stillSignedIn: () => boolean, upload: (photo: Upload) => Promise<void>) {
  const rows = await database.inOneTransaction(async (transaction) => {
    if (!(await belongsTo(transaction, userId))) return [];
    return transaction.all<Upload>(`select p.* from pending_photo_uploads p order by p.created_at`);
  });
  for (const photo of rows) {
    if (!stillSignedIn()) return;
    try {
      const active = await database.first(
        `select 1 from sheep s join farm_members m on m.farm_id=s.farm_id
        where s.photo_path=? and s.farm_id=? and m.user_id=? and s.deleted_at is null and m.deleted_at is null`,
        [photo.photo_path, photo.farm_id, userId],
      );
      if (!stillSignedIn()) return;
      if (active && validPhoto(photo.photo_path, photo.farm_id)) await upload(photo);
      // A replacement made while this upload ran has its own stamp and stays queued.
      await database.inOneTransaction(async (transaction) => {
        if (!stillSignedIn() || !(await belongsTo(transaction, userId))) return;
        if (await transaction.run("delete from pending_photo_uploads where photo_path=? and created_at=?", [photo.photo_path, photo.created_at])) {
          transaction.changed(["pending_photo_uploads"]);
        }
      });
    } catch {
      // Leave this one for the next run. A second animal can still go through.
    }
  }
}

// A stable path can get new contents from another phone. Check again at
// install time: a local capture or sign-out can happen during the download.
export async function cacheDownloadedPhoto(database: LocalDatabase, userId: string, path: string, install: () => Promise<void>) {
  await database.inOneTransaction(async (transaction) => {
    if (!(await belongsTo(transaction, userId))) return;
    const active = await transaction.first(
      `select id from sheep where photo_path=? and deleted_at is null
      and not exists (select 1 from pending_photo_uploads where photo_path=?)`,
      [path, path],
    );
    if (active) await install();
  });
}
