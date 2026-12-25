import { useTranslation } from "react-i18next";

import { useAuth } from "@/features/auth/auth-context";
import { useLocalQuery } from "@/lib/db/use-local-query";

import { useFarm } from "../farm-context";
import { membersTables, readPeople, type Person } from "./members-records";

type People = Record<string, Person | undefined>;
const nobody: People = {};

// Who did something, in words, from the accounts the records name. A worker is
// called by the name the owner gave them, also after they have left. The owner
// has no name: "You" on their own phone, "Owner" on the others. Someone this
// phone does not know is not spoken of.
export function usePeopleWords() {
  const { t } = useTranslation("members");
  const { user } = useAuth();
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;
  const read = useLocalQuery<People>(membersTables, (local) => (farmId ? readPeople(local, farmId) : Promise.resolve(nobody)), farmId ?? "no farm");
  const people = read.data ?? nobody;
  const isMe = (person: string) => person === user?.id;

  // Standing by itself: "Moussa", "You", "Owner".
  const nameOf = (person: string | null): string | null => {
    if (person === null) {
      return null;
    }
    const known = people[person];
    return isMe(person) ? t("people.you") : known ? (known.name ?? t(`people.${known.role}`)) : null;
  };
  // The same of several: "Moussa, You".
  const namesOf = (persons: readonly string[]): string | null =>
    persons
      .map(nameOf)
      .filter((name) => name !== null)
      .join(", ") || null;
  // In a sentence: "by Moussa", "by you and the owner". Null when nobody is known.
  const byWords = (persons: readonly string[]): string | null => {
    const inSentence = (person: string) => {
      const known = people[person];
      return isMe(person) ? t("did.you") : known?.role === "owner" && known.name === null ? t("did.owner") : nameOf(person);
    };
    const names = persons.map(inSentence).filter((name) => name !== null);
    const last = names.at(-1);
    if (last === undefined) {
      return null;
    }
    return t("did.by", { names: names.length === 1 ? last : t("did.and", { names: names.slice(0, -1).join(", "), last }) });
  };

  return { nameOf, namesOf, byWords };
}
