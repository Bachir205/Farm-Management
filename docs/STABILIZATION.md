# Farm Management — offline data integrity review

**Local changes only.** Baseline `08dbd44`; implementation and regression tests through `9d3b9ab`. Do not release this client against the old database. It needs the checklist transaction in migration 0013. No remote data was inspected, reset or repaired. No hosted schema, function, job, notification, user account, release or Git remote was changed. There are no new packages or native modules.

## Results

| Check                                                                     |     Original |                        After changes |
| ------------------------------------------------------------------------- | -----------: | -----------------------------------: |
| In-memory PostgreSQL, access and migration checks (`npm.cmd run test:db`) |   411 passed |                           464 passed |
| Application tests (`npm.cmd run test:local`)                              |   421 passed |      479 passed, 0 failed, 0 skipped |
| `npx.cmd tsc --noEmit`                                                    |       Passed |                               Passed |
| `npm.cmd run lint`                                                        |       Passed |                  Passed, no warnings |
| `npm.cmd run format:check`                                                |       Passed |                               Passed |
| Local Expo exports                                                        | Not measured |       Android, iOS and web succeeded |
| Isolated browser checks                                                   | Not measured | 532 passed across English and French |

The original tests were green before the fixes. The first 19 two-phone regressions then failed against that version. Further failing cases covered sign-out, migration constraints, late writes, lost acknowledgements, stale forms, photos, reminders and the UI. The added application coverage consists of 51 sync and domain scenarios, three photo cases, two notification cases, a calendar case and a request-coalescing case. The two-phone fixtures share only a PGlite instance, use a new farm per scenario and run the actual `syncAccount` on independent SQLite databases. They use two owner devices or an owner and worker, not two connections to a single SQLite file. Network tests include letting PostgreSQL commit before withholding its answer. A file-backed upgrade test closes and reopens the phone with an uncertain write.

Convergence checks compare the relevant SQLite rows to the server, verify waiting and refused counts, check that the worker has no price rows and compare the task counts. Deliberately disputed proposals must remain reviewable; an empty queue is not the goal in those tests. The existing price fixtures now establish a valid sale for sale-price tests. Authentication, push, storage and browser network responses were simulated. PGlite serializes statements; interleaved sends and multi-row transactions are not a substitute for a real two-connection lock test.

## Findings and fixes

Statuses refer to this local version. “Verified” means the named fixtures passed, not deployment or device certification. “Migration not deployed” means server enforcement was tested on the real migration SQL in memory only.

### 01 — A double checklist tick created an orphan dose

**LOCALLY FIXED — MIGRATION NOT DEPLOYED.** Reproduced in both sync orders. The two phones generated different health ids and sent the event and checklist link separately. The last link won, leaving the earlier dose active. SQLite now records which event belongs to a pending check. A membership-checked, security-invoker transaction locks the animal, task and checklist item, returns the canonical event on a second tick and retires the exact linked event on undo. A composite foreign key checks animal and farm, and each event has at most one checklist link. Independent health entries are not matched by product or date. Tested duplicate tick, undo, re-tick, lost response, an edited provisional event, a previously delivered exact event from an older phone and independent care on the same date.

### 02 — Independent prices disappeared

**FIXED AND VERIFIED.** Reproduced both ways. A newly created price row uses the sheep id, not a new random key. The other phone's default null was treated as a second edit when the key already existed. The merge now distinguishes an absent price from an intentional clear. Both devices and the server retain the 35,000 FCFA purchase and 60,000 FCFA sale. Explicit clear, replay after clearing, competing feed costs and the stale worker-form path have tests. Conflicting amounts require owner review. SQLite and the sender recheck ownership; PostgreSQL financial access remains owner-only. The sold/price constraint in 0012 is an additional defense.

### 03 — Duplicate animal identities

**LOCALLY FIXED — MIGRATION NOT DEPLOYED.** Reproduced with `SN-55` and `sn-55`. Phone and server had different comparisons. They now trim the same surrounding whitespace and compare Unicode simple lowercase keys. A partial unique index covers all non-deleted sheep in one farm, including sold and dead animals. Different farms can reuse a tag; deleting an erroneous entry releases it. The losing animal remains marked for correction or explicit local discard. Tested case, accented tags, whitespace, conflicts, correction and an upgrade with conflicting records. No identity was automatically merged or removed.

### 04 — Two active weights on the same day

**LOCALLY FIXED — MIGRATION NOT DEPLOYED.** Reproduced independent 42 kg and 43 kg entries. The prior check only covered records already on that phone. One active measurement per animal and day is now enforced on the server. The first accepted value stands; the other proposal is retained for review. Correct the accepted value deliberately or withdraw the rejected proposal. A refused correction preserves the server measurement for the curve, flock and session count. Tests include initial collision, interleaving, a pull before first send, retry, correction, deletion and reuse of a day.

### 05 — Circular ancestry

**LOCALLY FIXED — MIGRATION NOT DEPLOYED.** Reproduced with two individually valid edits assigning each ram as the other's sire. Parent role and farm checks did not reject a longer cycle. A deferred server trigger serializes pedigree changes on a private farm revision row and walks the entire ancestry using a terminating recursive query. The phone still limits the mating display to three generations. Self-parent, cross-farm, two-phone, deep and multi-row cases are covered. Simultaneous independent PostgreSQL transactions remain a release check.

### 06 — Incompatible exits and sale amounts

**LOCALLY FIXED — MIGRATION NOT DEPLOYED.** Reproduced sold versus dead in both orders, plus an edit entered during a pull. Independent column patches mixed status and dates. Status, sale day and death day are now one decision. Alive allows neither day, sold requires only the sale day, dead only the death day. Competing exits remain disputed; a price for a refused sale cannot attach to a different sale. The server validates active sale amounts and privately records the withdrawn amount on leaving sold status. Purchase prices survive. Tested returning to the flock, a competing sale day, a stale pull, and the absence of active sale prices for non-sold animals.

### 07 — Committed writes retried after losing the reply

**FIXED AND VERIFIED.** Reproduced stale renames, a second removal after re-invitation, and a removed photo link reappearing. Previously there was no durable distinction between a pending edit and a sent request. A per-row SQLite journal retains the attempted revision, sent values and original server timestamp. Updates use version matching, a fresh read and at most one disjoint rebase. Reverts made during uncertainty still need acknowledgement. A fresh worker rename retains its previous arrival-order policy; a replay cannot override a newer decision. Tests cover a lost answer after commit, ambiguous failure followed by a successful pull, changes back to the original value, a process restart and repeated sync.

### 08 — Unsent work on sign-out

**FIXED BUT DEVICE TESTING REQUIRED.** Confirmed the read-error fallback treated an unknown count as zero. Injected SQLite failures, unreachable sync, refused rows, pending files, session end and a write during an account change. Settings and setup use the same sign-out guard. Unknown stops the action. A known non-empty queue prompts the person to stay or explicitly discard after retry. Unattended sign-out keeps unsent work for its own account. The app rechecks in the transaction that would replace the account. Native process death, storage failure and real session renewal still need device checks.

### 09 — Completed checklist still in To do

**LOCALLY FIXED — MIGRATION NOT DEPLOYED.** Reproduced split completion: neither phone locally saw the last tick. Completion now comes from the actual checklist on the phone and is reconciled under a task lock on the server, including a populated upgrade. Separate ticks move the task to Done; undo reopens it. Verified entries, board counts, badge source and repeated synchronization.

### 10 — Animals which have left the flock

**LOCALLY FIXED — MIGRATION NOT DEPLOYED.** Reproduced stale ticks and inconsistent totals. The list, totals, bulk selection and completion use one eligibility rule. Preserve finished history, exclude unfinished sold, dead and deleted animals and show a no-eligible-animals state when appropriate. The phone validates the entire selection before any local writes, asks before recording several care events and the server rejects stale new completions. An eligible unfinished animal returning to the flock reopens its task.

### 11 — Stranded dependent records

**FIXED AND VERIFIED.** Reproduced a new sheep rejected because of a tag conflict, with child records stuck after either correction or discard. Recovery used an incomplete list of dependents. Correcting a parent now retries missing-reference refusals, not unrelated validation failures. Confirmed discard of a never-accepted animal removes its unaccepted dependents, resets its links on children and handles checks and uploads without deleting server history. Covered weights, prices, care, matings, parents, checklist items and pictures. The refusal banner routes to the relevant record or offers a revision-checked review of the proposed change.

### 12 — Wrong dependency order

**FIXED AND VERIFIED.** Reproduced an existing lamb sent before a new sire. Also reproduced care, weights and feed movements added after a run had passed their new parent. Table order alone was insufficient. A bounded parent-first walk orders sheep; children with an unsent new prerequisite wait for the next pass. Confirmed permanent refusals stay visible. Tested the new sire, dependent edits during a run, feed item and movement costs, task delivery and existing birth and weight suites.

### 13 — Stale health reminders

**LOCALLY FIXED — MIGRATION NOT DEPLOYED.** Reproduced a newer vaccination without a next date clearing the profile and tasks but not the list. The old query filtered out the resolving entry too early. Group by animal, kind and trimmed case-normalized product. Pick latest recorded day, then creation time and id descending, before considering the next date. Withdrawal is calculated separately and wins. Verified same-day events, soft-deleted latest care and independent products/kinds. Local list warning: seven days; board lambings: fourteen days. The server calculation retains overdue events and inclusive windows of three days for care and seven for lambings. Its delivery list remains service-only.

### 14 — Misleading mating label

**FIXED AND VERIFIED.** Confirmed that an empty pedigree and a complete pedigree without a match had the same positive label. Both languages now distinguish known close relatives, a shared ancestor, insufficient ancestry and no known shared ancestor in the checked generations. A known link always wins over missing information. No result guarantees safety. Tested incomplete and complete trees and known relatives with incomplete branches.

### 15 — Web photo reference disappeared

**FIXED BUT DEVICE TESTING REQUIRED.** The web callback used null for upload success as well as removal. A compressed JPEG is now queued durably in SQLite on web and by persistent file reference on native. The path and queue are written together. Null means removal only. Queue stamps protect a replacement made during upload, even in the same millisecond. Failures stay queued independently. Tests cover failed saves and delivery, first upload, replacement, lost reply, intentional removal, refused animals, account isolation and a second phone. The web gallery produced a 1080 by 810 JPEG and displayed the replacement, zoom and removal. Native camera permission handling from the reviewed version is retained; test it on the new build.

### 16 — Solo farmers blocked from Home

**FIXED AND VERIFIED.** The dashboard was gated by every setup step. A non-deleted sheep, feed item or task is enough. Suggestions can also be hidden on an empty farm and reopened, per farm and account. The owner invitation is optional and absent for workers. Losing a worker or invitation no longer gates Home. Verified empty, dismissed and populated farms and rendered owner/worker dashboards.

### 17 — Workflow and layout review

**FIXED BUT DEVICE TESTING REQUIRED.** Reproduced a task draft surviving a farm switch, cramped French photo and dashboard labels, and redundant sync requests when a screen opened during a run. Scoped navigation now closes old drafts. Narrow layouts stack the affected controls. Screen focus shares an active sync; a saved edit still queues a follow-up. Capture/commit and checklist actions guard rapid taps. Local day refresh covers midnight, resume and badge counts. Reviewed long farm names, animal tags, emails, empty lists, pending/refused state, busy actions, scrolling and bottom navigation in the isolated browser. No native keyboard, system inset or maximum accessibility font conclusion is inferred from the browser.

## What was exercised

- The final isolated web pass comprised 108 shell checks per language, 18 sign-in and renewal checks, 76 farm checks, 104 gallery and dashboard checks, 92 task checks and 26 local database checks. These are browser assertions, not additional Node tests. The browser drove the exported app with synthetic accounts, a local API and generated images, never the hosted project. The runs included first sign-in, a returning user, automatic refresh of an expired simulated session, an offline restart, staying signed in with unsent work, a refused farm, switching farm and role while a task was open, and setup after worker removal. Both English and French were exercised. Expected SQLite failure and retry were intentionally injected. The completed browser runs reported no unexpected console errors.
- Screens were visually inspected, including narrow layouts, worker and owner views, pending, sending, offline and refused messages, checklist confirmation, the solo dashboard, profile and zoom. The test harness used separate sessions per language after earlier Edge reload failures. A second sync on focus could race the waiting state; the fix shares an active run for reads but still schedules a real edit. The final checks saw the waiting banner and exactly one accepted follow-up patch in each language. The temporary API fixtures and export folders were removed.
- One web export timed out after producing the preview. A clean export to another empty location passed. All three final Expo commands exited successfully after writing their bundles; the CLI did report forcing shutdown of a lingering process. These are local exports, not installed or published builds.
- Notification tests use a fake registration store and a stubbed transport. They cover device opt-in and opt-out, a delayed in-flight registration, farm and language changes, account separation, token rotation and failed removal. Registration writes are now serialized. No real push, Edge Function deployment, or change to authentication was made. A dashboard call to `send-reminders` without an authenticated application user is still expected to return 401.
- No approved isolated Android emulator was attached. No physical Android or iOS test was run in this pass. Earlier Android results in the feature tracker concern older code. A new standalone APK is needed to deliver this version to installed Android users unless a compatible, separately approved update channel is used. An existing compatible development client can load the changed JavaScript for testing. There is no new native package, permission or application id.

## Deployment and recovery — approval required

### Before changing a database

1. Obtain approval for the environment, a maintenance window and a backup. Keep a recoverable database snapshot, a copy of the referenced private photos and an inventory of each phone's pending, refused and uploading work. Rehearse a restore to an isolated instance. Never uninstall, reset, force sign-out or clear a queue as a migration step. Keep old writers from submitting further offline decisions during cutover.
2. Confirm PostgreSQL 17 or newer, UTF8 and availability of `pg_catalog.pg_c_utf8` before the audit. Use an approved private clone with full visibility to run the read-only script [stabilization preflight](../supabase/tests/stabilization-preflight.sql). It returns issue labels and internal IDs rather than names or amounts. Protect that output. No conclusion about existing hosted conflicts can be drawn from synthetic fixtures.
3. Resolve every blocking finding under owner supervision, preserving original rows and a decision trail. For empty or equivalent tags check the physical animal, farm and parent links; distinguish different animals by a confirmed corrected tag. For duplicate days compare the original readings and notes; retain the agreed measurement and archive or soft-delete a mistaken entry only after review. For circular pedigrees correct the documented parent link, never the family by inference. For inconsistent exits and active sale amounts reconcile the actual sale, death or return with the owner's records. Check every invalid or reused health link against its farm, animal and task. Possible duplicate doses are review prompts, not proof: never erase an independent treatment by matching its name or date. Recheck the audit and record counts after corrections.
4. The populated migration test starts with 0011 data, detects conflicting identities, checks that a blocked upgrade keeps the animals and then rehearses reviewed corrections. It also checks weight history, cycle members, prices and checklist completion. It is not evidence of a clean production database. Run concurrent write tests in two **separate** database sessions on the private instance before approving rollout: crossed parents, two ticks, a tick racing a departure, simultaneous exits and prices, and duplicate weights and tags. Use both commit orders. Verify rollback/retry on lock contention and compare stored rows, counts and permissions.

### Ordered rollout and impact

1. With approval, freeze writers and back up again. Apply **0012** in a transaction first. It validates existing animals and prices, builds two partial unique indexes and checks pedigree changes at commit. It locks the relevant tables during validation. The new farm revision and withdrawn-sale tables are private, RLS-enabled and have no API grants. A detected violation must stop the transaction; it must not prompt an automatic purge.
2. Apply **0013** in its own transaction. It validates checklist links, enforces their uniqueness, adds the authenticated `apply_task_check` transaction, recalculates completion on existing group tasks and aligns the daily SQL reminder calculation. Existing checklists may get new update timestamps and appear in the next pull. No Cron, push function or notification credential change is part of this upgrade. Monitor locking and the first sync volume.
3. The repository's `db:types` script targets the remote schema. The local public type definitions include the proposed RPC and foreign key; they were checked by TypeScript and the database fixtures, **not** regenerated from the hosted project. After explicit approval and migration, regenerate and diff the public types, verify the API schema cache, grants, worker denial of financial reads and writes, cross-farm isolation, security advisors and trigger behavior. Only then release the matching client.
4. Upgrade every writer together. SQLite v10 adds durable request metadata, and v11 links pending checklist events to decisions and carries forward identifiable unsent doses. No prior SQLite migration was edited. Keep each installation's data in place, sync a pilot pair, and inspect refusals, event links, active prices, task counts and uploads. A legacy phone can still write an event and check separately; mixed-version writing is not equivalent to the atomic protocol. Resolve uncertain old deliveries and historical duplicates explicitly. Do not assume the old server can accept the new RPC.

### Stop or recover

If a migration fails, roll back its transaction, keep writers paused, inspect the affected ids and repeat on the clone. If 0012 committed and 0013 failed, leave the new client disabled. If a problem appears after cutover, stop writes, preserve both the current state and the pre-upgrade backup, and prefer an approved forward correction. For recovery restore the backup into a **separate** instance and reconcile post-backup changes before any switch; never reset the hosted database. Do not put an older app over SQLite v11 or delete local state to downgrade. Use a compatible recovery build. Check history, queued work, row-level access and both devices before resuming.

### Limitations to carry forward

- Database locking and network behavior were simulated locally, not load-tested on hosted PostgreSQL or PostgREST. A first worker rename still follows the existing arrival-order rule; retries are guarded. Identical local values are not a universal operation ledger for arbitrarily old third-party clients.
- Leaving a farm is not the same as session expiry. The existing membership revocation rule purges farm data on pull to protect the owner. A worker should finish sending changes before removal whenever possible. Agree an authorized recovery procedure for unsent work on revoked devices; do not make that farm readable to the removed worker. An upload for a farm without membership must not be transmitted.
- Photos still share a stable Storage object path. Generation checks protect in-flight local replacement, not two phones simultaneously uploading different bytes to the same key. A removed reference does not imply deletion of a private remote object. Check native capture, gallery, zoom, cached files, an offline restart and eventual delivery on the intended devices.
- Before release test the small Android keyboard, bottom insets, large system fonts, rapid taps, real session expiry and renewal, role switching and native notification permissions with isolated data. Keep device delivery tests separate from automated checks. No published build, push, cloud migration or remote repository update has been authorized by this review.

## Changed files

Paths below are relative to the repository root and link to the reviewed version of each file. Unrelated presentation material was not changed.

### `docs`

- [`docs/SPEC.md`](../docs/SPEC.md)
- [`docs/STABILIZATION.md`](../docs/STABILIZATION.md)
- [`docs/TASKS.md`](../docs/TASKS.md)

### `src/features/auth`

- [`src/features/auth/account-card.tsx`](../src/features/auth/account-card.tsx)
- [`src/features/auth/auth-context.tsx`](../src/features/auth/auth-context.tsx)
- [`src/features/auth/sign-in-screen.tsx`](../src/features/auth/sign-in-screen.tsx)

### `src/features/farm`

- [`src/features/farm/farm-records.ts`](../src/features/farm/farm-records.ts)
- [`src/features/farm/refused-changes.tsx`](../src/features/farm/refused-changes.tsx)
- [`src/features/farm/setup-progress.ts`](../src/features/farm/setup-progress.ts)

### `src/features/farm/feed`

- [`src/features/farm/feed/feed-records.ts`](../src/features/farm/feed/feed-records.ts)

### `src/features/farm/home`

- [`src/features/farm/home/home-dashboard.tsx`](../src/features/farm/home/home-dashboard.tsx)
- [`src/features/farm/home/home-screen.tsx`](../src/features/farm/home/home-screen.tsx)

### `src/features/farm/setup`

- [`src/features/farm/setup/farm-setup-screen.tsx`](../src/features/farm/setup/farm-setup-screen.tsx)

### `src/features/notifications`

- [`src/features/notifications/delivery.test.mjs`](../src/features/notifications/delivery.test.mjs)
- [`src/features/notifications/notifications-context.tsx`](../src/features/notifications/notifications-context.tsx)
- [`src/features/notifications/registration-flow.ts`](../src/features/notifications/registration-flow.ts)
- [`src/features/notifications/registration.ts`](../src/features/notifications/registration.ts)

### `src/features/sheep`

- [`src/features/sheep/family-records.ts`](../src/features/sheep/family-records.ts)
- [`src/features/sheep/health-records.ts`](../src/features/sheep/health-records.ts)
- [`src/features/sheep/photo-storage.ts`](../src/features/sheep/photo-storage.ts)
- [`src/features/sheep/refused-animal.tsx`](../src/features/sheep/refused-animal.tsx)
- [`src/features/sheep/sheep-camera-modal.tsx`](../src/features/sheep/sheep-camera-modal.tsx)
- [`src/features/sheep/sheep-family.tsx`](../src/features/sheep/sheep-family.tsx)
- [`src/features/sheep/sheep-form-screen.tsx`](../src/features/sheep/sheep-form-screen.tsx)
- [`src/features/sheep/sheep-health.tsx`](../src/features/sheep/sheep-health.tsx)
- [`src/features/sheep/sheep-photos.test.mjs`](../src/features/sheep/sheep-photos.test.mjs)
- [`src/features/sheep/sheep-photos.ts`](../src/features/sheep/sheep-photos.ts)
- [`src/features/sheep/sheep-records.ts`](../src/features/sheep/sheep-records.ts)
- [`src/features/sheep/weight-form-screen.tsx`](../src/features/sheep/weight-form-screen.tsx)
- [`src/features/sheep/weight-records.ts`](../src/features/sheep/weight-records.ts)

### `src/features/shell`

- [`src/features/shell/tab-bar.tsx`](../src/features/shell/tab-bar.tsx)

### `src/features/sync`

- [`src/features/sync/sync-context.tsx`](../src/features/sync/sync-context.tsx)
- [`src/features/sync/sync-status.test.mjs`](../src/features/sync/sync-status.test.mjs)
- [`src/features/sync/sync-status.ts`](../src/features/sync/sync-status.ts)

### `src/features/tasks`

- [`src/features/tasks/task-batch-screen.tsx`](../src/features/tasks/task-batch-screen.tsx)
- [`src/features/tasks/task-records.ts`](../src/features/tasks/task-records.ts)
- [`src/features/tasks/tasks-screen.tsx`](../src/features/tasks/tasks-screen.tsx)

### `src/lib`

- [`src/lib/calendar-date.test.mjs`](../src/lib/calendar-date.test.mjs)
- [`src/lib/calendar-date.ts`](../src/lib/calendar-date.ts)
- [`src/lib/navigation.ts`](../src/lib/navigation.ts)

### `src/lib/db`

- [`src/lib/db/account.ts`](../src/lib/db/account.ts)
- [`src/lib/db/local-database.test.mjs`](../src/lib/db/local-database.test.mjs)
- [`src/lib/db/schema.ts`](../src/lib/db/schema.ts)

### `src/lib/i18n/locales`

- [`src/lib/i18n/locales/en.ts`](../src/lib/i18n/locales/en.ts)
- [`src/lib/i18n/locales/fr.ts`](../src/lib/i18n/locales/fr.ts)

### `src/lib/supabase`

- [`src/lib/supabase/database.types.ts`](../src/lib/supabase/database.types.ts)

### `src/lib/sync`

- [`src/lib/sync/attempts.ts`](../src/lib/sync/attempts.ts)
- [`src/lib/sync/conflicts.ts`](../src/lib/sync/conflicts.ts)
- [`src/lib/sync/local-changes.ts`](../src/lib/sync/local-changes.ts)
- [`src/lib/sync/pull.test.mjs`](../src/lib/sync/pull.test.mjs)
- [`src/lib/sync/pull.ts`](../src/lib/sync/pull.ts)
- [`src/lib/sync/push.ts`](../src/lib/sync/push.ts)
- [`src/lib/sync/reliability.test.mjs`](../src/lib/sync/reliability.test.mjs)
- [`src/lib/sync/rows.ts`](../src/lib/sync/rows.ts)
- [`src/lib/sync/server-requests.ts`](../src/lib/sync/server-requests.ts)
- [`src/lib/sync/sync.ts`](../src/lib/sync/sync.ts)
- [`src/lib/sync/tables.ts`](../src/lib/sync/tables.ts)
- [`src/lib/sync/task-checks.ts`](../src/lib/sync/task-checks.ts)

### `src/lib/sync/testing`

- [`src/lib/sync/testing/phone-and-server.mjs`](../src/lib/sync/testing/phone-and-server.mjs)

### `supabase/migrations`

- [`supabase/migrations/0012_animal_integrity.sql`](../supabase/migrations/0012_animal_integrity.sql)
- [`supabase/migrations/0013_checklist_integrity.sql`](../supabase/migrations/0013_checklist_integrity.sql)

### `supabase/tests`

- [`supabase/tests/migrations.test.mjs`](../supabase/tests/migrations.test.mjs)
- [`supabase/tests/stabilization-preflight.sql`](../supabase/tests/stabilization-preflight.sql)

## Local implementation history

- `6d2261f` Remember in-flight edits, merge owner prices and protect unsent work on sign-out
- `6b88ef3` Enforce farm identities, daily weights, acyclic pedigrees and coherent exits
- `0b5e0e9` Reconcile checklist care atomically, order dependencies and explain conflicts
- `6092c45` Queue web photos durably and keep setup optional for solo farms
- `e005c37` Preserve confirmed values across ambiguous pulls, disputed sales and weighing corrections
- `89525d5` Reconcile older and interrupted dose deliveries without duplicating injections
- `596667d` Serialize device registration, language refresh and opt-out across farms
- `e3a7150` Close old task drafts, share the sign-out gate and refresh dates after sleep
- `75bac3a` Stop uncertain retries from restoring cleared values or uploading discarded photos
- `f692b5b` Check live upgrade hazards read-only and rehearse a populated migration locally
- `3913712` Recheck local owner rights and defer late changes until their parents are saved
- `de95455` Guard late account writes and preserve contested edits received before sending
- `9d3b9ab` Verify reminder cutoffs and same-day care on the migrated database
