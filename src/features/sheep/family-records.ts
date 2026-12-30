// The family of an animal as the phone's own database has it: its ancestors,
// its offspring, and whether two animals may be mated. Like every
// "...-records.ts" file, this one is run by the tests in Node on a real SQLite:
// it imports types with "import type", and values from files named by their
// path with the ".ts" at the end.
import type { LocalDatabase } from "@/lib/db/local-database";

import { farmsRows } from "../../lib/sync/farms-rows.ts";
import { compareTags, type SheepSex, type SheepStatus } from "./sheep-records.ts";

// The tables a family depends on: read it again when one of them changes.
export const familyTables = ["sheep"] as const;

// How far a mating is checked: parents, grandparents, great-grandparents.
export const generationsChecked = 3;

// One place in the tree of an animal: the animal itself (generation 0), or an
// ancestor. `path` says where: "S" is the sire, "D" the dam, "SD" the sire's
// dam, and so on. An ancestor reached through two branches has two places.
export type Ancestor = {
  sheepId: string;
  // The descendant this ancestor is attached to. Null for the animal itself.
  childId: string | null;
  generation: number;
  relation: "self" | "sire" | "dam";
  path: string;
};

// The animals that a tree is read from, and the ones whose parents nobody has settled: they
// have none in it. The screens show an animal as this phone has it. A report is given to
// others, and goes by what the farm has.
const onThisPhone = { sheep: "sheep", unsettled: (name: string) => `${name}.local_state = 'refused'` };
export const asTheFarmHas: typeof onThisPhone = {
  sheep: farmsRows("sheep", { table: "sheep", by: "id" }),
  unsettled: (name) => `(${name}.local_state = 'refused' and ${name}.updated_at is null)`,
};

// The tree above each of the animals that `seed` picks, as one query. It is
// the query of the server's function sheep_ancestors (0002_sheep.sql), which
// the tests compare it with: generation 0 is the animal itself, a deleted
// animal is never an ancestor (and nothing is reached through it), and an
// ancestor reached through two branches is given once per branch. `root` is
// the animal whose tree a row belongs to.
async function treesOf(
  database: LocalDatabase,
  seed: { where: string; values: string[] },
  maxDepth: number,
  { sheep, unsettled } = onThisPhone,
): Promise<(Ancestor & { root: string })[]> {
  const rows = await database.all<{ root: string; id: string; child_id: string | null; generation: number; relation: string; path: string }>(
    `with recursive anc(root, id, child_id, generation, relation, path, sire_id, dam_id) as (
       select s.id, s.id, null, 0, 'self', '',
              case when ${unsettled("s")} then null else s.sire_id end,
              case when ${unsettled("s")} then null else s.dam_id end
       from ${sheep} s
       where ${seed.where}
       union all
       select anc.root, p.id, anc.id, anc.generation + 1,
              case when p.id = anc.sire_id then 'sire' else 'dam' end,
              anc.path || case when p.id = anc.sire_id then 'S' else 'D' end,
              case when ${unsettled("p")} then null else p.sire_id end,
              case when ${unsettled("p")} then null else p.dam_id end
       from anc
       join ${sheep} p on p.id in (anc.sire_id, anc.dam_id) and p.deleted_at is null
       where anc.generation < ?
     )
     select root, id, child_id, generation, relation, path from anc`,
    [...seed.values, maxDepth],
  );
  return rows.map((row) => ({
    root: row.root,
    sheepId: row.id,
    childId: row.child_id,
    generation: row.generation,
    relation: row.relation === "sire" ? "sire" : row.relation === "dam" ? "dam" : "self",
    path: row.path,
  }));
}

// The ancestors of an animal of the farm up to `maxDepth` generations, with
// the animal itself first: what the server's sheep_ancestors gives, read on
// the phone, so that a family tree and a mating check work without a
// connection. Nothing for an animal the farm does not have on this phone.
export async function readAncestors(
  database: LocalDatabase,
  farmId: string,
  sheepId: string,
  maxDepth: number = generationsChecked,
  from = onThisPhone,
): Promise<Ancestor[]> {
  const tree = await treesOf(database, { where: "s.id = ? and s.farm_id = ?", values: [sheepId, farmId] }, maxDepth, from);
  return tree.map(({ root: _root, ...place }) => place).sort((one, other) => one.generation - other.generation || comparePlaces(one.path, other.path));
}

// The places of one generation, from the sire's side to the dam's: "SS", "SD", "DS", "DD".
function comparePlaces(one: string, other: string): number {
  const side = (path: string) => path.replaceAll("S", "0").replaceAll("D", "1");
  return side(one) < side(other) ? -1 : side(one) > side(other) ? 1 : 0;
}

// An animal as a family tree names it.
export type FamilyAnimal = {
  id: string;
  tag: string;
  name: string | null;
  sex: SheepSex;
  // The day it was born, in the server's words, when it is known.
  birthDay: string | null;
  status: SheepStatus;
};

type FamilyRow = { id: string; tag_number: string; name: string | null; sex: string; birth_date: string | null; status: string };
const familyColumns = "id, tag_number, name, sex, birth_date, status";
const familyAnimalOf = (row: FamilyRow): FamilyAnimal => ({
  id: row.id,
  tag: row.tag_number,
  name: row.name,
  sex: row.sex === "male" ? "male" : "female",
  birthDay: row.birth_date,
  status: row.status === "sold" ? "sold" : row.status === "dead" ? "dead" : "alive",
});

async function animalsById(database: LocalDatabase, ids: readonly string[], { sheep } = onThisPhone): Promise<Map<string, FamilyAnimal>> {
  const found = new Map<string, FamilyAnimal>();
  const wanted = [...new Set(ids)];
  // In lots: a statement takes a limited number of values.
  for (let start = 0; start < wanted.length; start += 200) {
    const lot = wanted.slice(start, start + 200);
    const rows = await database.all<FamilyRow>(`select ${familyColumns} from ${sheep} where id in (${lot.map(() => "?").join(", ")})`, lot);
    for (const row of rows) {
      found.set(row.id, familyAnimalOf(row));
    }
  }
  return found;
}

// The family of one animal, for its profile: its parents and its
// grandparents by their place in the tree ("S", "D", "SS", "SD", "DS", "DD":
// a place nobody is known for is left out), and its offspring, the oldest
// first, those whose birth is not known last. Null when the farm has no such
// animal on this phone, or when it was deleted.
export type Family = { ancestors: Partial<Record<string, FamilyAnimal>>; offspring: FamilyAnimal[] };

export async function readFamily(database: LocalDatabase, farmId: string, sheepId: string, from = onThisPhone): Promise<Family | null> {
  if ((await database.first(`select 1 as found from ${from.sheep} where id = ? and farm_id = ? and deleted_at is null`, [sheepId, farmId])) === null) {
    return null;
  }
  const tree = (await readAncestors(database, farmId, sheepId, 2, from)).filter((place) => place.generation > 0);
  const animals = await animalsById(
    database,
    tree.map((place) => place.sheepId),
    from,
  );
  const ancestors: Partial<Record<string, FamilyAnimal>> = {};
  for (const place of tree) {
    const animal = animals.get(place.sheepId);
    if (animal) {
      ancestors[place.path] = animal;
    }
  }
  const offspring = (
    await database.all<FamilyRow>(`select ${familyColumns} from ${from.sheep} where farm_id = ? and deleted_at is null and (sire_id = ? or dam_id = ?)`, [
      farmId,
      sheepId,
      sheepId,
    ])
  )
    .map(familyAnimalOf)
    // Days written as the server writes them compare as texts.
    .sort((one, other) => {
      if (one.birthDay !== other.birthDay) {
        return one.birthDay === null ? 1 : other.birthDay === null ? -1 : one.birthDay < other.birthDay ? -1 : 1;
      }
      return compareTags(one.tag, other.tag);
    });
  return { ancestors, offspring };
}

// --- Mating check ---------------------------------------------------------------------

// An animal that two others both have in their trees, and where: its places
// in the tree of the first and in the tree of the second ("" is the animal
// itself, "S" its sire, "DS" its dam's sire).
export type SharedAncestor = { sheepId: string; inFirst: string[]; inSecond: string[] };

// What a mating check found, from the closest tie to none:
//   sire, dam       the second animal is the sire, or the dam, of the first
//   ancestor        it is further up in the tree of the first
//   offspring       it is a lamb of the first
//   descendant      it is further down from the first
//   sameParents     they have the same sire and the same dam
//   sameSire        they have the same sire
//   sameDam         they have the same dam
//   sharedAncestor  they share an ancestor further up, within the generations checked
//   safe            they share nobody
export type MatingTie = "sire" | "dam" | "ancestor" | "offspring" | "descendant" | "sameParents" | "sameSire" | "sameDam" | "sharedAncestor" | "safe";

export type MatingCheck = { tie: MatingTie; shared: SharedAncestor[]; finding?: "insufficient" | "noKnown" | "relative" | "shared" };

type Place = Pick<Ancestor, "sheepId" | "path">;

// Compares the trees of two animals (each with the animal itself, at
// generation 0) and says what ties them. Every animal that is in both trees
// is a tie, the two animals themselves included: a sire is in his daughter's
// tree. What is only shared because a closer shared animal brings it (the
// parents of a shared sire) is left out: `shared` names the closest ones.
export function checkMating(first: readonly Place[], second: readonly Place[]): MatingCheck {
  const placesIn = (tree: readonly Place[]) => {
    const places = new Map<string, string[]>();
    for (const place of tree) {
      places.set(place.sheepId, [...(places.get(place.sheepId) ?? []), place.path]);
    }
    return places;
  };
  const inFirst = placesIn(first);
  const inSecond = placesIn(second);
  const both = [...inFirst.keys()].filter((sheepId) => inSecond.has(sheepId));

  // A pair of places of a shared animal is brought by a closer one when both
  // places continue the places of that one in the same way: the sire of a
  // shared sire is "SS" and "SS".
  const pairsOf = (sheepId: string) => (inFirst.get(sheepId) ?? []).flatMap((one) => (inSecond.get(sheepId) ?? []).map((other) => [one, other] as const));
  const isBrought = (sheepId: string, one: string, other: string) =>
    both.some(
      (closer) =>
        closer !== sheepId &&
        pairsOf(closer).some(([closerOne, closerOther]) => {
          const rest = one.slice(closerOne.length);
          return rest !== "" && one.startsWith(closerOne) && other === closerOther + rest;
        }),
    );

  const shared: SharedAncestor[] = [];
  for (const sheepId of both) {
    const kept = pairsOf(sheepId).filter(([one, other]) => !isBrought(sheepId, one, other));
    if (kept.length > 0) {
      // The closest place first.
      const nearestFirst = (paths: string[]) => [...new Set(paths)].sort((one, other) => one.length - other.length || comparePlaces(one, other));
      shared.push({ sheepId, inFirst: nearestFirst(kept.map(([one]) => one)), inSecond: nearestFirst(kept.map(([, other]) => other)) });
    }
  }
  // The closest ties first: the fewest generations between the two animals through the shared one.
  const distance = (tie: SharedAncestor) => Math.min(...tie.inFirst.map((path) => path.length)) + Math.min(...tie.inSecond.map((path) => path.length));
  shared.sort((one, other) => distance(one) - distance(other) || (one.sheepId < other.sheepId ? -1 : 1));

  const places = (paths: string[] | undefined, path: string) => paths?.includes(path) ?? false;
  const secondItself = shared.find((tie) => tie.inSecond.includes(""));
  const firstItself = shared.find((tie) => tie.inFirst.includes(""));
  const sharedAs = (path: string) => shared.some((tie) => places(tie.inFirst, path) && places(tie.inSecond, path));

  let tie: MatingTie = "safe";
  if (secondItself) {
    tie = secondItself.inFirst.includes("S") ? "sire" : secondItself.inFirst.includes("D") ? "dam" : "ancestor";
  } else if (firstItself) {
    tie = firstItself.inSecond.some((path) => path.length === 1) ? "offspring" : "descendant";
  } else if (sharedAs("S") && sharedAs("D")) {
    tie = "sameParents";
  } else if (sharedAs("S")) {
    tie = "sameSire";
  } else if (sharedAs("D")) {
    tie = "sameDam";
  } else if (shared.length > 0) {
    tie = "sharedAncestor";
  }
  return { tie, shared };
}

// The old tie code only means that the intersection is empty. It cannot
// establish compatibility when either pedigree has unexplored branches.
export function pedigreeResult(first: readonly Place[], second: readonly Place[]): MatingCheck {
  const check = checkMating(first, second);
  const complete = (tree: readonly Place[]) => new Set(tree.map((item) => item.path)).size === 2 ** (generationsChecked + 1) - 1;
  const finding =
    check.tie === "sharedAncestor" ? "shared" : check.tie !== "safe" ? "relative" : complete(first) && complete(second) ? "noKnown" : "insufficient";
  return { ...check, finding };
}

// How many generations lie between two animals through the closest animal
// they share: 1 for a parent and its lamb, 2 for a grandparent, or for two
// lambs of one sire, 4 for two cousins. Infinity for two that share nobody.
function closenessOf(check: MatingCheck): number {
  const closest = check.shared.at(0);
  if (!closest) {
    return Infinity;
  }
  return Math.min(...closest.inFirst.map((path) => path.length)) + Math.min(...closest.inSecond.map((path) => path.length));
}

// One animal that could be mated with another, and what the check says of the pair.
export type MatingChoice = { mate: FamilyAnimal; check: MatingCheck };

// Every living animal of the farm of the other sex than this one, each with
// the check of the pair over three generations: those that share nobody
// first, by tag number, then the others, the closest relatives first (a sire
// before a half-brother, a half-brother before a cousin). `named` holds the
// animals the checks speak of (the shared ancestors), by their ids, to say
// who they are. Null when the farm has no such animal on this phone.
export async function readMatingChoices(
  database: LocalDatabase,
  farmId: string,
  sheepId: string,
): Promise<{ choices: MatingChoice[]; named: Record<string, FamilyAnimal> } | null> {
  const animal = await database.first<{ sex: string }>("select sex from sheep where id = ? and farm_id = ? and deleted_at is null", [sheepId, farmId]);
  if (!animal) {
    return null;
  }
  const own = await readAncestors(database, farmId, sheepId);
  // The trees of all the animals it could be mated with, in one reading.
  const trees = await treesOf(
    database,
    { where: "s.farm_id = ? and s.deleted_at is null and s.status = 'alive' and s.sex <> ? and s.id <> ?", values: [farmId, animal.sex, sheepId] },
    generationsChecked,
  );
  const byMate = new Map<string, Place[]>();
  for (const place of trees) {
    byMate.set(place.root, [...(byMate.get(place.root) ?? []), place]);
  }
  const checks = [...byMate.entries()].map(([mateId, tree]) => ({ mateId, check: pedigreeResult(own, tree) }));
  const animals = await animalsById(database, [...byMate.keys(), ...checks.flatMap(({ check }) => check.shared.map((tie) => tie.sheepId))]);

  const choices = checks
    .flatMap(({ mateId, check }) => {
      const mate = animals.get(mateId);
      return mate ? [{ mate, check }] : [];
    })
    .sort((one, other) => closenessOf(one.check) - closenessOf(other.check) || compareTags(one.mate.tag, other.mate.tag))
    // Those that share nobody are the answer to the question: they come first, and the closest relatives right after them.
    .sort((one, other) => Number(one.check.tie !== "safe") - Number(other.check.tie !== "safe"));
  const named: Record<string, FamilyAnimal> = {};
  for (const { check } of choices) {
    for (const tie of check.shared) {
      const shared = animals.get(tie.sheepId);
      if (shared) {
        named[tie.sheepId] = shared;
      }
    }
  }
  return { choices, named };
}

// How many generations lie between two animals when one is in the tree of the
// other: 1 for a parent or a lamb, 2 for a grandparent or a grandchild, 3.
// Null when neither is.
export function generationsApart(check: MatingCheck): number | null {
  const itself = check.shared.find((tie) => tie.inFirst.includes("") || tie.inSecond.includes(""));
  if (!itself) {
    return null;
  }
  const places = (itself.inSecond.includes("") ? itself.inFirst : itself.inSecond).filter((path) => path !== "");
  return places.length === 0 ? null : Math.min(...places.map((path) => path.length));
}

// The animals that two others share and that are neither of them, each with
// how many generations up it is from the first and from the second, by its
// closest place: who is named under the answer of a check.
export function sharedAbove(check: MatingCheck): { sheepId: string; aboveFirst: number; aboveSecond: number }[] {
  return check.shared
    .filter((tie) => !tie.inFirst.includes("") && !tie.inSecond.includes(""))
    .map((tie) => ({
      sheepId: tie.sheepId,
      aboveFirst: Math.min(...tie.inFirst.map((path) => path.length)),
      aboveSecond: Math.min(...tie.inSecond.map((path) => path.length)),
    }));
}

// The few animals a profile shows of a long list, which is read whole
// elsewhere: those that share nobody first, as in the list, but never without
// some of those that are related when there are any: half of the room at
// most is theirs, more when the others leave it. `chosen`, the animal that
// was picked in the whole list, comes first when it is not among them.
export function firstChoices(choices: readonly MatingChoice[], most: number, chosen: string | null = null): MatingChoice[] {
  let shown = [...choices];
  if (choices.length > most) {
    const safe = choices.filter(({ check }) => check.tie === "safe");
    const related = choices.filter(({ check }) => check.tie !== "safe");
    const safeShown = Math.min(safe.length, most - Math.min(related.length, Math.floor(most / 2)));
    shown = [...safe.slice(0, safeShown), ...related.slice(0, most - safeShown)];
  }
  const picked = chosen === null ? undefined : choices.find(({ mate }) => mate.id === chosen);
  return picked && !shown.includes(picked) ? [picked, ...shown] : shown;
}
