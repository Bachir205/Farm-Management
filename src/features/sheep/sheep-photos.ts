import { belongsTo } from "../../lib/db/account.ts";
import type { DatabaseCalls, LocalDatabase } from "../../lib/db/local-database";
import { changeRowIn } from "../../lib/sync/local-changes.ts";

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const valid = new RegExp(`^${uuid}/${uuid}[.]jpg$`, "i");
export const validPhoto = (path: string, farmId: string) => path.startsWith(`${farmId}/`) && valid.test(path);
export type PhotoChange = (transaction: DatabaseCalls) => Promise<void>;
type Upload = { photo_path: string; farm_id: string; local_uri: string; created_at: string };

// Browser blob URLs die with the page. Keep only compressed JPEGs in the
// durable queue. A missing encoding is a failed save, never a removal.
export function webPhoto(base64: string | undefined) {
  if (!base64 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(base64) || base64.length > 6990508) throw new Error("Invalid JPEG");
  return `data:image/jpeg;base64,${base64}`;
}

// The file is already compressed. Keep the path and its delivery together,
// including when a new animal and its first picture are saved at once.
export async function saveSheepPhotoLocally(transaction: DatabaseCalls, farmId: string, id: string, store: (path: string) => Promise<string | null>) {
  const path = `${farmId}/${id}.jpg`;
  if (!validPhoto(path, farmId) || !(await transaction.first("select id from sheep where farm_id=? and id=? and deleted_at is null", [farmId, id]))) {
    throw new Error("Unknown sheep");
  }
  const localUri = await store(path);
  if (localUri !== null && !localUri) throw new Error("Missing photo");
  await changeRowIn(transaction, "sheep", { id }, { photo_path: localUri === null ? null : path });
  if (localUri) {
    const previous = await transaction.first<{ created_at: string }>("select created_at from pending_photo_uploads where photo_path=?", [path]);
    // Retaking a picture can reuse its filename, even within the same millisecond.
    const stamp = new Date(Math.max(Date.now(), (Date.parse(previous?.created_at ?? "") || 0) + 1)).toISOString();
    await transaction.run(
      `insert into pending_photo_uploads (photo_path, farm_id, local_uri, created_at) values (?,?,?,?)
      on conflict(photo_path) do update set local_uri=excluded.local_uri, created_at=excluded.created_at`,
      [path, farmId, localUri, stamp],
    );
  } else {
    await transaction.run("delete from pending_photo_uploads where photo_path=?", [path]);
  }
  transaction.changed(["pending_photo_uploads", "sheep"]);
}

// Settles the pictures that wait with what became of their animals, so that
// none waits for ever.
//
// One whose animal the farm deleted, or that this person no longer has, has
// nowhere to go. It stays while the deletion is only this phone's, or was
// refused: the animal can still be put back.
//
// One whose animal has no picture any more: another phone removed the picture
// before this one, which was taken here since. The new one is the animal's.
async function settlePhotos(transaction: DatabaseCalls) {
  const dropped = await transaction.run(
    `delete from pending_photo_uploads where not exists (
       select 1 from sheep s where s.farm_id = pending_photo_uploads.farm_id
         and pending_photo_uploads.photo_path = s.farm_id || '/' || s.id || '.jpg' and (s.deleted_at is null or s.local_state <> 'synced'))`,
  );
  if (dropped > 0) {
    transaction.changed(["pending_photo_uploads"]);
  }
  const without = await transaction.all<{ id: string; photo_path: string }>(
    `select s.id, p.photo_path from pending_photo_uploads p join sheep s on s.farm_id = p.farm_id and p.photo_path = s.farm_id || '/' || s.id || '.jpg'
     where s.photo_path is null and s.deleted_at is null and s.local_state = 'synced'`,
  );
  for (const animal of without) {
    await changeRowIn(transaction, "sheep", { id: animal.id }, { photo_path: animal.photo_path });
  }
}

export async function uploadWaitingPhotos(database: LocalDatabase, userId: string, stillSignedIn: () => boolean, upload: (photo: Upload) => Promise<void>) {
  const rows = await database.inOneTransaction(async (transaction) => {
    if (!stillSignedIn() || !(await belongsTo(transaction, userId))) return [];
    await settlePhotos(transaction);
    return transaction.all<{ photo_path: string; created_at: string }>(`select photo_path,created_at from pending_photo_uploads order by created_at`);
  });
  for (const pending of rows) {
    if (!stillSignedIn()) return;
    try {
      // Load one photo at a time. Recheck eligibility and generation before
      // each upload, not just when the run started. Refusals keep their file.
      const photo = await database.first<Upload>(
        `select p.* from pending_photo_uploads p join sheep s on s.farm_id=p.farm_id and s.photo_path=p.photo_path
         join farm_members m on m.farm_id=s.farm_id
         where p.photo_path=? and p.created_at=? and m.user_id=? and m.deleted_at is null
           and s.deleted_at is null and s.local_state <> 'refused'`,
        [pending.photo_path, pending.created_at, userId],
      );
      if (!stillSignedIn()) return;
      if (!photo || !validPhoto(photo.photo_path, photo.farm_id)) continue;
      await upload(photo);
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
