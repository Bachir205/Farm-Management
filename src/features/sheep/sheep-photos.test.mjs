import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { claimFor, forgetAccount } from "../../lib/db/account.ts";
import { openPhone } from "../../lib/sync/testing/phone-and-server.mjs";
import { countWaiting } from "../../lib/sync/local-changes.ts";
import { cacheDownloadedPhoto, saveSheepPhotoLocally, uploadWaitingPhotos, validPhoto } from "./sheep-photos.ts";

const user = randomUUID();
const farm = randomUUID();
const first = randomUUID();
const second = randomUUID();
async function phone() {
  const db = await openPhone();
  await claimFor(db, user);
  await db.run("insert into farm_members(farm_id,user_id,role,created_at) values (?,?,'worker','today')", [farm, user]);
  for (const id of [first, second]) {
    await db.run("insert into sheep(id,farm_id,tag_number,sex,status,created_at,updated_at) values (?, ?, ?, 'female','alive','today','today')", [
      id,
      farm,
      id,
    ]);
  }
  return db;
}
const save = (db, id, uri) => db.inOneTransaction((tx) => saveSheepPhotoLocally(tx, farm, id, async () => uri));
const queue = (db) => db.all("select * from pending_photo_uploads");

test("offline pictures replace each other, removal clears both the path and queue", async () => {
  const db = await phone();
  await save(db, first, "first");
  await save(db, first, "replacement");
  assert.equal((await countWaiting(db, user)).waiting, 2);
  assert.equal((await queue(db))[0].local_uri, "replacement");
  assert.equal((await db.first("select photo_path from sheep where id=?", [first])).photo_path, `${farm}/${first}.jpg`);
  await save(db, first, null);
  assert.deepEqual(await queue(db), []);
  assert.equal((await db.first("select photo_path from sheep where id=?", [first])).photo_path, null);
});
test("upload failure leaves just that picture for reconnect", async () => {
  const db = await phone();
  await save(db, first, "one");
  await save(db, second, "two");
  await uploadWaitingPhotos(
    db,
    user,
    () => true,
    async (row) => {
      if (row.local_uri === "one") throw new Error("Offline");
    },
  );
  assert.deepEqual(
    (await queue(db)).map((row) => row.local_uri),
    ["one"],
  );
  await uploadWaitingPhotos(
    db,
    user,
    () => true,
    async () => {},
  );
  assert.deepEqual(await queue(db), []);
});
test("pictures cannot escape the farm or pass to the next account", async () => {
  const db = await phone();
  await save(db, first, "one");
  assert.equal(validPhoto(`${farm}/../photo.jpg`, farm), false);
  assert.equal(validPhoto(`${farm}/${first}.jpg`, randomUUID()), false);
  await assert.rejects(save(db, randomUUID(), "missing"));
  let calls = 0;
  await uploadWaitingPhotos(
    db,
    randomUUID(),
    () => true,
    async () => {
      calls++;
    },
  );
  await uploadWaitingPhotos(
    db,
    user,
    () => false,
    async () => {
      calls++;
    },
  );
  assert.equal(calls, 0);
  await forgetAccount(db);
  assert.deepEqual(await queue(db), []);
});

test("a download cannot overwrite a new capture, undo a removal or cross a sign-out", async () => {
  const db = await phone();
  const path = `${farm}/${first}.jpg`;
  let installations = 0;
  const download = () =>
    cacheDownloadedPhoto(db, user, path, async () => {
      installations++;
    });
  await save(db, first, "one");
  await download();
  assert.equal(installations, 0);
  await uploadWaitingPhotos(
    db,
    user,
    () => true,
    async () => {},
  );
  await download();
  assert.equal(installations, 1);
  await save(db, first, null);
  await download();
  await forgetAccount(db);
  await download();
  assert.equal(installations, 1);
});

test("15 web saves compressed bytes for delivery, not a null removal, and a failed replacement leaves them intact", async () => {
  const db = await phone();
  const { webPhoto } = await import("./sheep-photos.ts");
  const path = `${farm}/${first}.jpg`;
  const reference = async () => (await db.first("select photo_path from sheep where id=?", [first])).photo_path;
  await save(db, first, webPhoto("YWJj"));
  assert.equal(await reference(), path);
  await uploadWaitingPhotos(
    db,
    user,
    () => true,
    async () => {
      throw new Error("unavailable");
    },
  );
  assert.equal((await queue(db))[0].local_uri, "data:image/jpeg;base64,YWJj");
  await uploadWaitingPhotos(
    db,
    user,
    () => true,
    async () => {},
  );
  assert.equal(await reference(), path);
  assert.equal((await queue(db)).length, 0);
  await assert.rejects(db.inOneTransaction((tx) => saveSheepPhotoLocally(tx, farm, first, async () => webPhoto(undefined))));
  assert.equal(await reference(), path);
  await save(db, first, null);
  assert.equal(await reference(), null);
});

test("15 replacement made in the same millisecond as an outstanding upload survives its receipt", async (t) => {
  const db = await phone();
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-18T12:00:00Z") });
  await save(db, first, "same-file");
  await uploadWaitingPhotos(
    db,
    user,
    () => true,
    async () => {
      await save(db, first, "same-file");
    },
  );
  assert.equal((await queue(db)).length, 1);
  await uploadWaitingPhotos(
    db,
    user,
    () => true,
    async () => {},
  );
  assert.equal((await queue(db)).length, 0);
});

test("15 a refused animal keeps its picture without sending it to storage", async () => {
  const db = await phone();
  await save(db, first, "local");
  await db.run("update sheep set local_state='refused' where id=?", [first]);
  let calls = 0;
  await uploadWaitingPhotos(
    db,
    user,
    () => true,
    async () => {
      calls++;
    },
  );
  assert.equal(calls, 0);
  assert.equal((await queue(db)).length, 1);
});
