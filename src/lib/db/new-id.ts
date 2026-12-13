import { randomUUID } from "expo-crypto";

// The id of a new row. It is made on the phone, so a row can be created without
// a connection and keeps the same id on the server: a random UUID, which is
// what the id columns of the server hold. In small letters, as the server
// writes its own ids: the phone compares ids as text.
export function newId(): string {
  return randomUUID().toLowerCase();
}
