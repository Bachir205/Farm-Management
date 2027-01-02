// Checks the first steps of a new farm: which of them a farm cannot do without, what is counted,
// and which one comes next.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { test } from "node:test";

import { setupProgressOf } from "./setup-steps.ts";

const nothing = { hasFarm: false, isOwner: true, hasSheep: false, hasFeed: false, workerInvited: false };
const said = (facts) => {
  const { doneCount, total, allDone, nextStep } = setupProgressOf({ ...nothing, ...facts });
  return { count: `${doneCount} of ${total}`, allDone, nextStep };
};

test("an owner who works alone has done every step without inviting anybody", () => {
  assert.deepEqual(said({}), { count: "0 of 3", allDone: false, nextStep: "farm" });
  assert.deepEqual(said({ hasFarm: true }), { count: "1 of 3", allDone: false, nextStep: "sheep" });
  assert.deepEqual(said({ hasFarm: true, hasSheep: true }), { count: "2 of 3", allDone: false, nextStep: "feed" });
  // The feed first, the sheep later: the next step is the one that is left.
  assert.deepEqual(said({ hasFarm: true, hasFeed: true }), { count: "2 of 3", allDone: false, nextStep: "sheep" });
  assert.deepEqual(said({ hasFarm: true, hasSheep: true, hasFeed: true }), { count: "3 of 3", allDone: true, nextStep: undefined });
});

test("inviting somebody is offered to an owner, says that it is optional, and changes no count", () => {
  const facts = { hasFarm: true, hasSheep: true };
  const invitation = (more) => setupProgressOf({ ...nothing, ...facts, ...more }).steps.find((step) => step.key === "worker");
  assert.deepEqual(invitation(), { key: "worker", done: false, isOptional: true, href: "/farm/members" });
  assert.deepEqual(invitation({ workerInvited: true }), { key: "worker", done: true, isOptional: true, href: "/farm/members" });
  assert.deepEqual(said({ ...facts, workerInvited: true }), said(facts));
  // Done before the steps that are needed, it is not the next one, and does not make the others done.
  assert.deepEqual(said({ hasFarm: true, workerInvited: true }), { count: "1 of 3", allDone: false, nextStep: "sheep" });
  // A worker cannot invite anybody.
  assert.equal(invitation({ isOwner: false }), undefined);
  assert.deepEqual(said({ ...facts, isOwner: false, hasFeed: true }), { count: "3 of 3", allDone: true, nextStep: undefined });
});

test("a step opens the form of its first one, then the list", () => {
  const places = (facts) => Object.fromEntries(setupProgressOf({ ...nothing, hasFarm: true, ...facts }).steps.map(({ key, href }) => [key, href]));
  assert.deepEqual(places({}), { farm: undefined, sheep: "/animals/sheep/new", feed: "/farm/feed/item", worker: "/farm/members" });
  assert.deepEqual(places({ hasSheep: true, hasFeed: true }), { farm: undefined, sheep: "/animals", feed: "/farm/feed", worker: "/farm/members" });
});
