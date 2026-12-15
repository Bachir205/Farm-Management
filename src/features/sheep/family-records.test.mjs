// Checks what the phone says of a family, on a real SQLite (Node's own): the
// ancestors of an animal, its offspring, and whether two animals may be
// mated. The last part has a real Postgres in memory as the server, to compare
// the phone's ancestors with those of the server's own function.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { asUser, userA, userB } from "../../../supabase/tests/server-database.mjs";
import { claimFor } from "../../lib/db/account.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import { addSheep, createFarm, done, join, newServer, openPhone, pagesFor, changesFor } from "../../lib/sync/testing/phone-and-server.mjs";
import {
  checkMating,
  firstChoices,
  generationsApart,
  generationsChecked,
  readAncestors,
  readFamily,
  readMatingChoices,
  sharedAbove,
} from "./family-records.ts";
import { createSheep } from "./sheep-records.ts";

const awa = "aaaaaaaa-0000-4000-8000-000000000001";
const baobab = "11111111-0000-4000-8000-00000000000a";
const niayes = "22222222-0000-4000-8000-00000000000b";
const noon = "2026-12-13T12:00:00.000Z";

let made = 0;
const nextId = () => `fa310000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;

// A phone that is Awa's, with her two farms.
async function phoneWithFarm() {
  const database = await openPhone();
  await claimFor(database, awa);
  for (const [id, name] of [
    [baobab, "Baobab Farm"],
    [niayes, "Ferme des Niayes"],
  ]) {
    await database.run("insert into farms (id, name, owner_id, created_at, updated_at) values (?, ?, ?, ?, ?)", [id, name, awa, noon, noon]);
    await database.run("insert into farm_members (farm_id, user_id, role, created_at, updated_at) values (?, ?, 'owner', ?, ?)", [id, awa, noon, noon]);
  }
  return database;
}

// A flock as the server gave it, written straight into the phone's table. Each
// animal is [tag number, sex, tag of its sire, tag of its dam, anything else],
// its parents before it. Gives the ids by tag number.
async function flockOf(database, animals, farmId = baobab) {
  const ids = {};
  for (const [tag, sex, sire = null, dam = null, more = {}] of animals) {
    const row = {
      id: nextId(),
      farm_id: farmId,
      tag_number: tag,
      sex: sex === "m" ? "male" : "female",
      status: "alive",
      sire_id: sire === null ? null : (ids[sire] ?? sire),
      dam_id: dam === null ? null : (ids[dam] ?? dam),
      created_at: noon,
      updated_at: noon,
      ...more,
    };
    const columns = Object.keys(row);
    await database.run(`insert into sheep (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row));
    ids[tag] = row.id;
  }
  return ids;
}

// A tree in a few words: "S:0108 D:0094 DS:0042", by the tag numbers of `ids`.
const tagOf = (ids) => (id) => Object.keys(ids).find((tag) => ids[tag] === id) ?? id;
const inWords = (ids, tree) =>
  tree
    .filter((place) => place.generation > 0)
    .map((place) => `${place.path}:${tagOf(ids)(place.sheepId)}`)
    .join(" ");

// Four generations above the ewe 0500, on her dam's side:
//   0500 = 0400 x 0401;  0401 = 0300 x 0301;  0301 = 0200 x 0201;  0200 = 0100 x 0101
const fourGenerations = [
  ["0100", "m"],
  ["0101", "f"],
  ["0200", "m", "0100", "0101"],
  ["0201", "f"],
  ["0300", "m"],
  ["0301", "f", "0200", "0201"],
  ["0400", "m"],
  ["0401", "f", "0300", "0301"],
  ["0500", "f", "0400", "0401"],
];

describe("the ancestors of an animal", () => {
  test("are its parents, its grandparents and its great-grandparents, each at its place, with the animal itself first", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, fourGenerations);

    const tree = await readAncestors(database, baobab, ids["0500"]);

    assert.equal(generationsChecked, 3);
    assert.deepEqual(tree[0], { sheepId: ids["0500"], childId: null, generation: 0, relation: "self", path: "" });
    assert.deepEqual(tree.slice(1), [
      { sheepId: ids["0400"], childId: ids["0500"], generation: 1, relation: "sire", path: "S" },
      { sheepId: ids["0401"], childId: ids["0500"], generation: 1, relation: "dam", path: "D" },
      { sheepId: ids["0300"], childId: ids["0401"], generation: 2, relation: "sire", path: "DS" },
      { sheepId: ids["0301"], childId: ids["0401"], generation: 2, relation: "dam", path: "DD" },
      { sheepId: ids["0200"], childId: ids["0301"], generation: 3, relation: "sire", path: "DDS" },
      { sheepId: ids["0201"], childId: ids["0301"], generation: 3, relation: "dam", path: "DDD" },
    ]);
  });

  test("go as far up as asked: no further than the parents, or one generation more than the check looks at", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, fourGenerations);

    assert.equal(inWords(ids, await readAncestors(database, baobab, ids["0500"], 1)), "S:0400 D:0401");
    assert.equal(inWords(ids, await readAncestors(database, baobab, ids["0500"], 2)), "S:0400 D:0401 DS:0300 DD:0301");
    assert.equal(inWords(ids, await readAncestors(database, baobab, ids["0500"], 4)), "S:0400 D:0401 DS:0300 DD:0301 DDS:0200 DDD:0201 DDSS:0100 DDSD:0101");
    assert.deepEqual(
      (await readAncestors(database, baobab, ids["0500"], 0)).map((place) => place.path),
      [""],
      "the animal alone",
    );
    assert.equal(inWords(ids, await readAncestors(database, baobab, ids["0100"])), "", "an animal whose parents are not known has nobody above it");
  });

  test("an ancestor reached through two branches has its two places", async () => {
    const database = await phoneWithFarm();
    // 0003 is by 0001 out of his own daughter 0002.
    const ids = await flockOf(database, [
      ["0001", "m"],
      ["0002", "f", "0001", null],
      ["0003", "f", "0001", "0002"],
    ]);

    assert.equal(inWords(ids, await readAncestors(database, baobab, ids["0003"])), "S:0001 D:0002 DS:0001");
  });

  test("a deleted animal is never an ancestor, and nobody is reached through it", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, [
      ["0010", "m"],
      ["0011", "f"],
      ["0020", "m", "0010", "0011", { deleted_at: noon }],
      ["0021", "f"],
      ["0030", "f", "0020", "0021"],
    ]);

    assert.equal(inWords(ids, await readAncestors(database, baobab, ids["0030"])), "D:0021");
    // The tree of a deleted animal still starts with it, as on the server.
    assert.equal(inWords(ids, await readAncestors(database, baobab, ids["0020"])), "S:0010 D:0011");
    assert.equal((await readAncestors(database, baobab, ids["0020"]))[0].sheepId, ids["0020"]);
  });

  test("a parent that this phone has not received is left out, and a sold or dead one is kept", async () => {
    const database = await phoneWithFarm();
    const notHere = "99999999-0000-4000-8000-000000000099";
    const ids = await flockOf(database, [
      ["0040", "m", null, null, { status: "dead", death_date: "2025-01-10" }],
      ["0041", "f", null, null, { status: "sold", sale_date: "2025-03-02" }],
      ["0050", "f", "0040", "0041"],
      ["0060", "f", notHere, "0050"],
    ]);

    assert.equal(inWords(ids, await readAncestors(database, baobab, ids["0060"])), "D:0050 DS:0040 DD:0041");
  });

  test("nothing for an animal of another farm, or one the phone does not have", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, fourGenerations);

    assert.deepEqual(await readAncestors(database, niayes, ids["0500"]), []);
    assert.deepEqual(await readAncestors(database, baobab, "99999999-0000-4000-8000-000000000099"), []);
  });
});

describe("the family on a profile", () => {
  const family = [
    ["0042", "m", null, null, { status: "dead", death_date: "2024-02-01" }],
    ["0017", "f"],
    ["0021", "f", null, null, { name: "Sokhna" }],
    ["0108", "m", "0042", "0017", { name: "Demba", birth_date: "2021-03-04" }],
    ["0094", "f", null, "0021", { name: "Coumba" }],
    ["0231", "f", "0108", "0094", { name: "Awa", birth_date: "2023-09-10" }],
  ];

  test("has the parents and the grandparents by their place, a place nobody is known for left out", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, family);

    const found = await readFamily(database, baobab, ids["0231"]);

    assert.deepEqual(Object.keys(found.ancestors).sort(), ["D", "DD", "S", "SD", "SS"], "the sire of her dam is not known");
    assert.deepEqual(found.ancestors.S, { id: ids["0108"], tag: "0108", name: "Demba", sex: "male", birthDay: "2021-03-04", status: "alive" });
    assert.deepEqual(
      found.ancestors.SS,
      { id: ids["0042"], tag: "0042", name: null, sex: "male", birthDay: null, status: "dead" },
      "an ancestor that died is still her grandsire",
    );
    assert.deepEqual([found.ancestors.D.tag, found.ancestors.SD.tag, found.ancestors.DD.name], ["0094", "0017", "Sokhna"]);
    assert.deepEqual(found.offspring, []);
  });

  test("stops at the grandparents: the great-grandparents belong to the check, not to the picture", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, fourGenerations);

    assert.deepEqual(Object.keys((await readFamily(database, baobab, ids["0500"])).ancestors).sort(), ["D", "DD", "DS", "S"]);
  });

  test("has the offspring, the oldest first, those whose birth is not known last, without those that were deleted", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, [
      ...family,
      ["0150", "m"],
      ["0306", "m", "0150", "0231", { birth_date: "2026-06-02" }],
      ["0302", "f", "0150", "0231", { birth_date: "2025-06-14", name: "Fama" }],
      ["0310", "f", "0150", "0231"],
      ["0309", "m", "0150", "0231", { status: "sold", sale_date: "2026-11-01" }],
      ["0305", "m", "0150", "0231", { birth_date: "2025-06-14", status: "dead", death_date: "2025-07-01" }],
      ["0307", "f", "0150", "0231", { birth_date: "2024-01-01", deleted_at: noon }],
      ["0400", "f", "0150", "0094"],
    ]);

    const ewe = await readFamily(database, baobab, ids["0231"]);
    assert.deepEqual(
      ewe.offspring.map((lamb) => `${lamb.tag} ${lamb.sex} ${lamb.birthDay} ${lamb.status}`),
      ["0302 female 2025-06-14 alive", "0305 male 2025-06-14 dead", "0306 male 2026-06-02 alive", "0309 male null sold", "0310 female null alive"],
    );
    assert.equal(ewe.offspring[0].name, "Fama");

    // The ram has them too, with the lamb of another ewe.
    const ram = await readFamily(database, baobab, ids["0150"]);
    assert.deepEqual(
      ram.offspring.map((lamb) => lamb.tag),
      ["0302", "0305", "0306", "0309", "0310", "0400"],
    );
    assert.deepEqual(ram.ancestors, {});
  });

  test("a parent that was deleted is no longer in the picture, and neither is what was above it", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, family);
    await database.run("update sheep set deleted_at = ? where id = ?", [noon, ids["0108"]]);

    assert.deepEqual(Object.keys((await readFamily(database, baobab, ids["0231"])).ancestors).sort(), ["D", "DD"]);
  });

  test("nothing for an animal that was deleted, that another farm has, or that the phone does not have", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, [...family, ["0999", "f", null, null, { deleted_at: noon }]]);

    assert.equal(await readFamily(database, baobab, ids["0999"]), null);
    assert.equal(await readFamily(database, niayes, ids["0231"]), null);
    assert.equal(await readFamily(database, baobab, "99999999-0000-4000-8000-000000000099"), null);
  });
});

describe("a mating check", () => {
  // What the check says of two animals of a flock, by their tag numbers:
  // "sameSire | 0108 S/S", each shared animal with its places in the two trees.
  async function checked(database, ids, first, second) {
    const check = checkMating(await readAncestors(database, baobab, ids[first]), await readAncestors(database, baobab, ids[second]));
    const place = (paths) => paths.map((path) => path || "itself").join("+");
    return [check.tie, ...check.shared.map((tie) => `${tagOf(ids)(tie.sheepId)} ${place(tie.inFirst)}/${place(tie.inSecond)}`)].join(" | ");
  }

  test("finds nothing between two animals that share nobody", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, [...fourGenerations, ["0600", "m"], ["0601", "f"], ["0700", "m", "0600", "0601"]]);

    assert.equal(await checked(database, ids, "0500", "0700"), "safe");
    assert.deepEqual(checkMating(await readAncestors(database, baobab, ids["0500"]), await readAncestors(database, baobab, ids["0700"])), {
      tie: "safe",
      shared: [],
    });
    assert.equal(await checked(database, ids, "0700", "0500"), "safe");
  });

  test("says that the ram is her sire, and that the ewe is his dam", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, [
      ["0108", "m"],
      ["0094", "f"],
      ["0231", "f", "0108", "0094"],
      ["0232", "m", "0108", "0094"],
    ]);

    assert.equal(await checked(database, ids, "0231", "0108"), "sire | 0108 S/itself");
    assert.equal(await checked(database, ids, "0232", "0094"), "dam | 0094 D/itself");
    // Seen from the parent, the other is a lamb of theirs.
    assert.equal(await checked(database, ids, "0108", "0231"), "offspring | 0108 itself/S");
    assert.equal(await checked(database, ids, "0094", "0232"), "offspring | 0094 itself/D");
  });

  test("says that one is further up, or further down, in the tree of the other", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, fourGenerations);

    // 0200 is the sire of the dam of the dam of 0500: her great-grandsire.
    assert.equal(await checked(database, ids, "0500", "0200"), "ancestor | 0200 DDS/itself");
    assert.equal(await checked(database, ids, "0500", "0300"), "ancestor | 0300 DS/itself");
    assert.equal(await checked(database, ids, "0200", "0500"), "descendant | 0200 itself/DDS");
    assert.equal(await checked(database, ids, "0300", "0401"), "offspring | 0300 itself/S");
  });

  test("looks three generations up and no further: a great-great-grandsire is not seen", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, fourGenerations);

    // 0100 is four generations above 0500.
    assert.equal(await checked(database, ids, "0500", "0100"), "safe");
    assert.equal(await checked(database, ids, "0100", "0500"), "safe");
    // One generation closer, he is seen: 0401 is three generations under him.
    assert.equal(await checked(database, ids, "0401", "0100"), "ancestor | 0100 DSS/itself");
  });

  test("says that they have the same sire and the same dam, without going over the parents of those", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, [
      ["0001", "m"],
      ["0002", "f"],
      ["0108", "m", "0001", "0002"],
      ["0094", "f"],
      ["0231", "f", "0108", "0094"],
      ["0232", "m", "0108", "0094"],
    ]);

    // The parents of the sire are shared too, but only because he is.
    assert.equal(await checked(database, ids, "0231", "0232"), "sameParents | 0108 S/S | 0094 D/D");
  });

  test("says that they have the same sire, or the same dam", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, [
      ["0108", "m"],
      ["0109", "m"],
      ["0094", "f"],
      ["0095", "f"],
      ["0231", "f", "0108", "0094"],
      ["0233", "m", "0108", "0095"],
      ["0234", "m", "0109", "0094"],
      ["0235", "m", "0109", "0095"],
    ]);

    assert.equal(await checked(database, ids, "0231", "0233"), "sameSire | 0108 S/S");
    assert.equal(await checked(database, ids, "0231", "0234"), "sameDam | 0094 D/D");
    assert.equal(await checked(database, ids, "0231", "0235"), "safe");
  });

  test("finds a grandparent that two cousins share, and names every one of them", async () => {
    const database = await phoneWithFarm();
    // 0010 and 0011 are full brothers; each has a lamb with an ewe from elsewhere.
    const ids = await flockOf(database, [
      ["0001", "m"],
      ["0002", "f"],
      ["0010", "m", "0001", "0002"],
      ["0011", "m", "0001", "0002"],
      ["0020", "f"],
      ["0021", "f"],
      ["0030", "f", "0010", "0020"],
      ["0031", "m", "0011", "0021"],
    ]);

    assert.equal(await checked(database, ids, "0030", "0031"), "sharedAncestor | 0001 SS/SS | 0002 SD/SD");
  });

  test("finds an ancestor that is not at the same place in the two trees: the brother of her sire", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, [
      ["0001", "m"],
      ["0002", "f"],
      ["0010", "m", "0001", "0002"],
      ["0011", "m", "0001", "0002"],
      ["0020", "f"],
      ["0030", "f", "0010", "0020"],
    ]);

    assert.equal(await checked(database, ids, "0030", "0011"), "sharedAncestor | 0001 SS/S | 0002 SD/D");
    assert.equal(await checked(database, ids, "0011", "0030"), "sharedAncestor | 0001 S/SS | 0002 D/SD");
  });

  test("finds a great-grandparent that both have, three generations up on each side", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, [
      ["0001", "m"],
      ["0010", "f", "0001", null],
      ["0011", "m", "0001", null],
      ["0020", "f", null, "0010"],
      ["0021", "f", "0011", null],
      ["0030", "f", null, "0020"],
      ["0031", "m", null, "0021"],
      // One generation further down on one side: the ram is then four generations under him.
      ["0041", "m", "0031", null],
    ]);

    assert.equal(await checked(database, ids, "0030", "0031"), "sharedAncestor | 0001 DDS/DSS");
    assert.equal(await checked(database, ids, "0030", "0041"), "safe", "beyond the great-grandparents of the ram");
  });

  test("gives the two places of an ancestor that one of them has twice", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, [
      ["0001", "m"],
      ["0002", "f", "0001", null],
      ["0003", "f", "0001", "0002"],
      ["0004", "f"],
      ["0005", "m", "0001", "0004"],
    ]);

    assert.equal(await checked(database, ids, "0003", "0005"), "sameSire | 0001 S+DS/S");
  });

  test("names the ancestor they share besides, when the ram is also her sire", async () => {
    const database = await phoneWithFarm();
    // 0100 is the dam of the ram 0108 and of the ewe 0094; 0231 is by 0108 out of 0094.
    const ids = await flockOf(database, [
      ["0100", "f"],
      ["0108", "m", null, "0100"],
      ["0094", "f", null, "0100"],
      ["0231", "f", "0108", "0094"],
    ]);

    // 0100 is her sire's dam, which he brings, and her dam's dam, which he does not.
    assert.equal(await checked(database, ids, "0231", "0108"), "sire | 0108 S/itself | 0100 DD/D");
  });

  test("no longer sees an ancestor that was deleted, as the server does not", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, [
      ["0108", "m"],
      ["0094", "f"],
      ["0095", "f"],
      ["0231", "f", "0108", "0094"],
      ["0233", "m", "0108", "0095"],
    ]);
    assert.equal(await checked(database, ids, "0231", "0233"), "sameSire | 0108 S/S");

    await database.run("update sheep set deleted_at = ? where id = ?", [noon, ids["0108"]]);

    assert.equal(await checked(database, ids, "0231", "0233"), "safe");
  });
});

describe("the animals one can be mated with", () => {
  const flock = [
    ["0042", "m", null, null, { status: "dead", death_date: "2024-02-01" }],
    ["0017", "f"],
    ["0108", "m", "0042", "0017", { name: "Demba" }],
    ["0094", "f", null, null, { name: "Coumba" }],
    ["0231", "f", "0108", "0094", { name: "Awa" }],
    // A half-brother by the same sire, a cousin through the dead grandsire, and two rams from elsewhere.
    ["0233", "m", "0108", null],
    ["0120", "m", "0042", null],
    ["0234", "m", "0120", null],
    ["0150", "m", null, null, { name: "Samba" }],
    ["0121", "m", null, null, { name: "Modou" }],
    // Not to be offered: sold, dead, deleted, of her own sex.
    ["0160", "m", null, null, { status: "sold", sale_date: "2026-01-05" }],
    ["0161", "m", null, null, { status: "dead", death_date: "2026-01-05" }],
    ["0162", "m", null, null, { deleted_at: noon }],
    ["0300", "f"],
  ];

  test("are the living animals of the other sex, those that share nobody first, each with what the check found", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, flock);
    await flockOf(database, [["0900", "m"]], niayes);

    const { choices, named } = await readMatingChoices(database, baobab, ids["0231"]);

    assert.deepEqual(
      choices.map(({ mate, check }) => `${mate.tag} ${check.tie}`),
      // Her sire before her half-brother, her half-brother before the two that share her grandsire.
      ["0121 safe", "0150 safe", "0108 sire", "0233 sameSire", "0120 sharedAncestor", "0234 sharedAncestor"],
    );
    assert.deepEqual(choices[0].mate, { id: ids["0121"], tag: "0121", name: "Modou", sex: "male", birthDay: null, status: "alive" });
    // 0120 is a son of her grandsire: he is her sire's half-brother.
    assert.deepEqual(choices[4].check.shared, [{ sheepId: ids["0042"], inFirst: ["SS"], inSecond: ["S"] }]);
    // 0234 is a grandson of that same ram.
    assert.deepEqual(choices[5].check.shared, [{ sheepId: ids["0042"], inFirst: ["SS"], inSecond: ["SS"] }]);
    // Whoever a check speaks of can be named, a ram that died too.
    assert.deepEqual(Object.keys(named).sort(), [ids["0042"], ids["0108"]].sort());
    assert.deepEqual(named[ids["0042"]], { id: ids["0042"], tag: "0042", name: null, sex: "male", birthDay: null, status: "dead" });
  });

  test("are ewes for a ram, his dam and his daughters among them", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, [...flock, ["0301", "f", "0233", "0300"]]);

    const { choices } = await readMatingChoices(database, baobab, ids["0233"]);

    assert.deepEqual(
      choices.map(({ mate, check }) => `${mate.tag} ${check.tie}`),
      // His daughter first, then his sire's dam and his half-sister, who are as close as each other.
      ["0094 safe", "0300 safe", "0301 offspring", "0017 ancestor", "0231 sameSire"],
    );
  });

  test("an animal alone of its kind has nobody, and one the farm does not have has no answer", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, [
      ["0001", "f"],
      ["0002", "f"],
      ["0003", "m", null, null, { deleted_at: noon }],
    ]);

    assert.deepEqual(await readMatingChoices(database, baobab, ids["0001"]), { choices: [], named: {} });
    assert.equal(await readMatingChoices(database, niayes, ids["0001"]), null);
    assert.equal(await readMatingChoices(database, baobab, ids["0003"]), null, "a deleted animal is not mated");
    assert.equal(await readMatingChoices(database, baobab, "99999999-0000-4000-8000-000000000099"), null);
  });

  test("a flock of some size is checked in one go", async () => {
    const database = await phoneWithFarm();
    // Sixty rams by three sires, and an ewe by the first of them.
    const animals = [
      ["S1", "m"],
      ["S2", "m"],
      ["S3", "m"],
      ["E1", "f", "S1", null],
    ];
    for (let number = 0; number < 60; number += 1) {
      animals.push([`R${String(number).padStart(2, "0")}`, "m", `S${(number % 3) + 1}`, null]);
    }
    const ids = await flockOf(database, animals);

    const { choices } = await readMatingChoices(database, baobab, ids.E1);

    assert.equal(choices.length, 63);
    assert.equal(choices.filter(({ check }) => check.tie === "safe").length, 42, "the two other sires and their forty sons");
    assert.equal(choices.filter(({ check }) => check.tie === "sameSire").length, 20);
    assert.deepEqual(
      choices.filter(({ check }) => check.tie === "sire").map(({ mate }) => mate.tag),
      ["S1"],
    );
  });
});

describe("what a profile shows of a check", () => {
  const places = (database, id) => readAncestors(database, baobab, id);

  test("says how many generations apart two animals of one line are", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, fourGenerations);
    const apart = async (first, second) => generationsApart(checkMating(await places(database, ids[first]), await places(database, ids[second])));

    assert.equal(await apart("0500", "0400"), 1, "her sire");
    assert.equal(await apart("0500", "0300"), 2, "her grandsire");
    assert.equal(await apart("0500", "0200"), 3, "her great-grandsire");
    assert.equal(await apart("0300", "0401"), 1, "his daughter");
    assert.equal(await apart("0300", "0500"), 2, "his granddaughter");
    assert.equal(await apart("0200", "0500"), 3);
    assert.equal(await apart("0500", "0100"), null, "beyond the check: nothing ties them");
  });

  test("takes the closest place of a ram that is in her tree twice", async () => {
    const database = await phoneWithFarm();
    // 0003 is by 0001 out of his daughter: he is her sire and her dam's sire.
    const ids = await flockOf(database, [
      ["0001", "m"],
      ["0002", "f", "0001", null],
      ["0003", "f", "0001", "0002"],
    ]);
    const check = checkMating(await places(database, ids["0003"]), await places(database, ids["0001"]));

    assert.equal(check.tie, "sire");
    assert.equal(generationsApart(check), 1);
    assert.deepEqual(sharedAbove(check), [], "he is the only one they share: nobody else is named");
  });

  test("names the animals two others share, with how far up each is on either side", async () => {
    const database = await phoneWithFarm();
    const ids = await flockOf(database, [
      ["0001", "m"],
      ["0002", "f"],
      ["0010", "m", "0001", "0002"],
      ["0011", "m", "0001", "0002"],
      ["0020", "f"],
      ["0030", "f", "0010", "0020"],
      ["0031", "m", "0011", null],
    ]);
    const cousins = checkMating(await places(database, ids["0030"]), await places(database, ids["0031"]));
    const uncle = checkMating(await places(database, ids["0030"]), await places(database, ids["0011"]));

    assert.deepEqual(sharedAbove(cousins), [
      { sheepId: ids["0001"], aboveFirst: 2, aboveSecond: 2 },
      { sheepId: ids["0002"], aboveFirst: 2, aboveSecond: 2 },
    ]);
    assert.deepEqual(sharedAbove(uncle), [
      { sheepId: ids["0001"], aboveFirst: 2, aboveSecond: 1 },
      { sheepId: ids["0002"], aboveFirst: 2, aboveSecond: 1 },
    ]);
    assert.equal(generationsApart(cousins), null);
    assert.deepEqual(sharedAbove({ tie: "safe", shared: [] }), []);
  });

  // Choices as the list has them: those that share nobody first.
  const choice = (tag, tie) => ({ mate: { id: tag, tag, name: null, sex: "male", birthDay: null, status: "alive" }, check: { tie, shared: [] } });
  const shown = (choices) => choices.map(({ mate }) => mate.tag).join(" ");

  test("shows a short list whole, in its order", () => {
    const choices = [choice("a", "safe"), choice("b", "safe"), choice("c", "sire")];

    assert.equal(shown(firstChoices(choices, 6)), "a b c");
    assert.equal(shown(firstChoices(choices, 3)), "a b c");
    assert.deepEqual(firstChoices([], 6), []);
  });

  test("shows the start of a long list without hiding the animals that are related", () => {
    const safe = ["a", "b", "c", "d", "e", "f", "g"].map((tag) => choice(tag, "safe"));
    const related = ["r", "s", "t", "u"].map((tag) => choice(tag, "sameSire"));

    assert.equal(shown(firstChoices([...safe, ...related], 6)), "a b c r s t", "half of the room each");
    assert.equal(shown(firstChoices([...safe, related[0]], 6)), "a b c d e r", "one related animal: the rest of the room goes to the others");
    assert.equal(
      shown(firstChoices([safe[0], ...related, choice("v", "dam"), choice("w", "dam")], 6)),
      "a r s t u v",
      "one that shares nobody: the related ones take its room",
    );
    assert.equal(shown(firstChoices(safe, 6)), "a b c d e f");
    assert.equal(shown(firstChoices([...related, choice("v", "dam"), choice("w", "dam"), choice("x", "dam")], 6)), "r s t u v w");
  });

  test("puts the animal that was picked in the whole list first, unless it is already there", () => {
    const safe = ["a", "b", "c", "d", "e", "f", "g"].map((tag) => choice(tag, "safe"));
    const related = ["r", "s", "t", "u"].map((tag) => choice(tag, "sameSire"));
    const all = [...safe, ...related];

    assert.equal(shown(firstChoices(all, 6, "g")), "g a b c r s t");
    assert.equal(shown(firstChoices(all, 6, "u")), "u a b c r s t");
    assert.equal(shown(firstChoices(all, 6, "b")), "a b c r s t", "already shown: nothing moves");
    assert.equal(shown(firstChoices(all, 6, "nobody")), "a b c r s t", "an animal that is no longer in the list");
  });
});

describe("with the server", () => {
  // The rows of the server's own function, and those of the phone, as texts that compare.
  const asText = (place) => [place.sheepId ?? place.sheep_id, place.childId ?? place.child_id ?? "-", place.generation, place.relation, place.path].join(" ");
  const onServer = async (server, userId, sheepId, depth) =>
    (await done(await asUser(server, userId, () => server.query("select * from public.sheep_ancestors($1, $2)", [sheepId, depth])))).rows.map(asText).sort();
  const onPhone = async (database, farmId, sheepId, depth) => (await readAncestors(database, farmId, sheepId, depth)).map(asText).sort();

  // A family of five generations with a ram used on his own daughter and on his granddaughter.
  async function familyOnServer(server, farmId) {
    const ids = {};
    const add = async (tag, sex, sire = null, dam = null) => {
      ids[tag] = await addSheep(server, userA, farmId, { tag_number: tag, sex, sire_id: sire && ids[sire], dam_id: dam && ids[dam] });
    };
    await add("0001", "male");
    await add("0002", "female");
    await add("0010", "female", "0001", "0002");
    await add("0011", "male", "0001", "0002");
    await add("0020", "female", "0001", "0010");
    await add("0021", "male", null, "0010");
    await add("0030", "female", "0011", "0020");
    await add("0031", "male", "0021", "0020");
    await add("0040", "female", "0031", "0030");
    await add("0041", "male", "0001", "0030");
    await add("0050", "female", "0041", "0040");
    return ids;
  }

  test("the phone gives the ancestors that the server's own function gives, for every animal and every depth", async () => {
    const server = await newServer();
    const database = await openPhone();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    const ids = await familyOnServer(server, farmId);
    const calls = { fetchPage: pagesFor(server, userA), sendChange: changesFor(server, userA) };
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });

    let compared = 0;
    for (const sheepId of Object.values(ids)) {
      for (const depth of [0, 1, 2, 3, 4, 6]) {
        const expected = await onServer(server, userA, sheepId, depth);
        assert.deepEqual(await onPhone(database, farmId, sheepId, depth), expected, `depth ${depth}`);
        compared += expected.length;
      }
    }
    // The comparison was not of empty trees. Within three generations the last lamb has twelve places above it,
    // three of them for the ewe 0020; one generation further the first ram is there six times.
    const lamb = await onServer(server, userA, ids["0050"], 3);
    assert.equal(lamb.length, 13);
    assert.equal(lamb.filter((place) => place.startsWith(ids["0020"])).length, 3);
    assert.equal((await onPhone(database, farmId, ids["0050"], 4)).filter((place) => place.startsWith(ids["0001"])).length, 6);
    assert.ok(compared > 200, String(compared));
    // The depth that is not given is three, on both sides.
    assert.deepEqual((await readAncestors(database, farmId, ids["0050"])).map(asText).sort(), lamb);
    assert.deepEqual(
      (await done(await asUser(server, userA, () => server.query("select * from public.sheep_ancestors($1)", [ids["0050"]])))).rows.map(asText).sort(),
      lamb,
    );
    await server.close();
  });

  test("a deleted animal is left out on both sides, with what is above it", async () => {
    const server = await newServer();
    const database = await openPhone();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    const ids = await familyOnServer(server, farmId);
    // The server lets an animal go once its offspring are gone: the last lamb, then its sire.
    for (const tag of ["0050", "0041"]) {
      await done(await asUser(server, userA, () => server.query("update public.sheep set deleted_at = now() where id = $1", [ids[tag]])));
    }
    // It never lets a parent of a living animal go. Made here behind its back, to compare what the two sides then say.
    await server.query("alter table public.sheep disable trigger sheep_check_parents");
    await server.query("update public.sheep set deleted_at = now() where id = $1", [ids["0020"]]);
    await server.query("alter table public.sheep enable trigger sheep_check_parents");
    const calls = { fetchPage: pagesFor(server, userA), sendChange: changesFor(server, userA) };
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });

    for (const sheepId of Object.values(ids)) {
      for (const depth of [1, 3, 5]) {
        assert.deepEqual(await onPhone(database, farmId, sheepId, depth), await onServer(server, userA, sheepId, depth), `depth ${depth}`);
      }
    }
    // The deleted lamb still has a tree, without its deleted sire.
    const lamb = await onPhone(database, farmId, ids["0050"], 1);
    assert.deepEqual(lamb, [`${ids["0050"]} - 0 self `, `${ids["0040"]} ${ids["0050"]} 1 dam D`].sort());
    // 0030 lost her dam, and with her the two places of the first ram that were reached through her.
    const ewe = await onPhone(database, farmId, ids["0030"], 3);
    assert.deepEqual(
      ewe.filter((place) => place.startsWith(ids["0020"])),
      [],
    );
    assert.equal(ewe.filter((place) => place.startsWith(ids["0001"])).length, 1);
    await server.close();
  });

  test("a worker's phone has the same family, and a family entered without a connection is checked before it is sent", async () => {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    const ids = await familyOnServer(server, farmId);
    const database = await openPhone();
    const calls = { fetchPage: pagesFor(server, userB), sendChange: changesFor(server, userB) };
    assert.deepEqual(await syncAccount(database, calls, userB), { ok: true });
    assert.deepEqual(await onPhone(database, farmId, ids["0050"], 3), await onServer(server, userB, ids["0050"], 3));

    // Without a connection he enters a ram lamb of 0050 by the first ram, and asks whom that lamb could be mated with.
    const lamb = "fa310000-0000-4000-8000-00000000f001";
    assert.deepEqual(await createSheep(database, { id: lamb, farmId, userId: userB, tag: "0060", sex: "male", sireId: ids["0001"], damId: ids["0050"] }), {
      ok: true,
    });
    const { choices } = await readMatingChoices(database, farmId, lamb);
    assert.deepEqual(
      choices.map(({ mate, check }) => `${mate.tag} ${check.tie}`),
      // 0002 is four generations above him: beyond the check. 0030 is the dam of his dam's two parents: the furthest of those that are seen.
      ["0002 safe", "0050 dam", "0010 sameSire", "0020 sameSire", "0040 ancestor", "0030 ancestor"],
    );

    // Sent, the server says the same of his tree.
    assert.deepEqual(await syncAccount(database, calls, userB), { ok: true });
    assert.deepEqual(await onPhone(database, farmId, lamb, 3), await onServer(server, userB, lamb, 3));
    await server.close();
  });
});
