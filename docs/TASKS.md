# Tasks

Work from top to bottom, one task at a time. Every schema change is a new numbered file in `supabase/migrations/`. Each screen follows its mockup in `docs/design/`.

When a screen is built, link it where the app already announces it: its action in the quick add sheet (`src/features/shell/quick-add-actions.ts`) and its step in the first-day checklist on Home.

## Phase 0: Foundations

### Project

- [x] Git repository connected to GitHub, folder layout (`docs/`, `supabase/`)
- [x] Database migrations for the farm core and the sheep module written and tested (`npm test`)
- [x] Decisions: our own sync on local SQLite, NativeWind for the UI
- [x] Design: screens, flows and component states reviewed and revised
- [x] Android package id and iOS bundle id: `com.bachir205.farm`
- [x] Create the Expo project in this folder (TypeScript, Expo Router, NativeWind), `.env.example`
- [x] ESLint and typecheck (`npm run lint`, `npm run typecheck`)
- [x] Prettier, and a test runner for the app code so `npm test` runs it with the migration checks. `npm run format` writes the code the way Prettier does and `npm run format:check` says whether it is written so: lines of 160 characters at most, double quotes, semicolons, a comma after the last item of a list, and the `>` of a tag on the line of its last attribute. That is how the code was already written: the width is the one that changed the fewest lines, which was measured from 100 to 300. What a tool writes is left alone (the database types, the migrations, the mockups, `app.json`, the assets). `npm test` runs the checks of the server's schema, then Node's own test runner on every `src/**/*.test.mjs`
- [ ] Choose the final app name ("Farm Management" is a working name), then the icon and splash image

### Backend

- [x] Migrations grant their own privileges: a new Supabase project gives the API roles nothing on a new table
- [x] Supabase project created, its URL and publishable key in `.env`, CLI linked, `0001_farm_core.sql` and `0002_sheep.sql` applied. Checked on the real project: access per table and function, a visitor is refused, a new account creates a farm, animals and an invitation
- [x] Auth settings: email and password, email confirmation off during development
- [x] Database types for TypeScript (`src/lib/supabase/database.types.ts`), remade from the hosted project with `npm run db:types` after each migration
- [x] `0003_function_safety.sql` applied, for the warnings of the Supabase Security Advisor: fixed `search_path` on three functions, the two membership tests moved to a `private` schema the API does not expose. Three warnings remain on purpose: `accept_farm_invite` is the function a signed-in user calls to join a farm, and two concern a function that belongs to Supabase
- [x] `0004_member_names.sql` applied. The owner types the worker's name when making a code and the name follows the code, so the list of members says who is who without showing anyone's email. The owner can correct that name. A code typed by someone who is already in the farm is not used up. The server refuses an empty or very long farm name, as the app already does

### App shell

- [x] i18n (fr, en): phone language at first start, French as the fallback, translation keys checked by TypeScript
- [x] Language chosen in the app and remembered on the phone, with a button on the sign-in screen
- [x] Language switch in the settings: both languages side by side, each under its own name. One press changes every screen, and the choice is kept on the phone
- [x] Design tokens in the styling setup: colours, Inter font in four weights, text sizes, 4 px spacing
- [x] Base UI kit: icons, text, chip, badge, row, card, number card, banner, segmented control, tabs, text field, button, icon button, action bar, screen and its header, empty state, progress bar, checkbox (preview at `/dev/kit` in development). Added with the first sheep screens: filter chips, the thumbnail of an animal, a date typed in three parts, and a label with its message around a control that is not a text field. Added with the weights: a large number field, and a curve of values over days
- [x] Bottom navigation (Home, Animals, +, Tasks, Farm) with the quick add sheet. Tasks shows a placeholder, and an action of the sheet stays disabled until its screen exists ("New sheep", "Weight", "Weigh several" and "Feeding" open theirs)
- [x] Home shell with the species switcher, and the first-day checklist
- [x] `useFarm`: the farm of whoever is signed in and the species the user looks at. The farm is remembered on the phone, so the app opens on it without a connection
- [x] Supabase client and `useAuth`: who is signed in, sign in, create account, sign out. A user who signed in once stays signed in without a connection, and signing out works offline too
- [ ] Contexts and custom hooks: `useSync`, `useNotifications` (`useSync` exists: it sends what was changed on the phone and brings the server's rows)
- [x] Sign in and create account: the screen with a message for each error, in both languages. The app opens on it when nobody is signed in, and "Sign out" is in the settings
- [x] Forms with the keyboard open: the field being typed in and the button stay above the keyboard. Checked on an Android emulator with the sign-in screen: three screen sizes, swipe and three-button navigation, large text, both languages
- [x] Create a farm or join one with a code: the screen someone without a farm arrives on after signing in. Pressing "Create" twice on a bad connection makes one farm, not two. The first step of the checklist is ticked. Checked on the web build and on an Android emulator, against the real project
- [x] Farm tab: the parts of the farm as tiles. Only Members opens for now, the others are dimmed until they are built, and a worker has no Finance. A row under the tiles opens the settings
- [x] Settings, opened from the Farm tab: the language, when the phone last synced with "Sync now", the account and "Sign out", which still asks before it loses a change that was not sent. The same for an owner and a worker. Checked on the web build and on an Android emulator, against the real project

### Device build and push (done early, while the app is still small)

- [ ] Create the Firebase project (Android app, FCM V1 credentials, App Distribution)
- [ ] EAS `development` build profile, with the two Supabase values as EAS environment variables (`.env` is not in Git, and the app does not start without them), first development build installed on a physical Android phone
- [ ] `push_tokens` migration (one token per user, farm and device)
- [ ] Push notifications: permission, token registration, Edge Function that sends a push, test notification on the phone
- [ ] Distribute the development build with Firebase App Distribution and invite the reviewer

### Offline

- [x] Local SQLite database with its own versioned schema, mirroring the server tables. It opens before the app is drawn and holds the farm and its members for now: each feature adds its own tables as a new version. If it cannot be opened the app says so and offers to try again. Checked on the web build and on an Android emulator
- [x] Ids made on the phone for every new row, farms included: a farm is created on the phone, with or without a connection, opens at once and is sent when there is one. A row made on the phone is sent whole, in one request. When its answer is lost it is sent again and the server keeps the row it has, so nothing is created twice. A new row the server refuses is kept as "to fix", like a refused change. Checked against the real project, on the web build and on an Android emulator
- [x] Sync engine, push: what is changed on the phone is saved there first, shows at once, and is sent when there is a connection: table by table in dependency order, one row at a time, with only the columns that changed. A change the server refuses is kept as "to fix" with the reason and does not block the others. A failure that is not about the row (no connection, a server error) refuses nothing, and the app tries again by itself while something waits. The first changes that go this way are a worker's name and a worker's removal. Checked against the real project, on the web build and on an Android emulator
- [x] Sync engine, pull: pages ordered by `(updated_at, id)`, cursor stored as text exactly as the server returned it. Each pull starts half a minute before its cursor, for the rows that show up late. The farm and its members are read from the phone, so the app opens on the farm and lists its people without a connection, and a worker who is removed loses the farm at the next pull. Checked against the real project, on the web build and on an Android emulator
- [x] Signing out with changes still waiting: the app first tries to send them, then asks before it throws them away ("Stay signed in" or "Sign out anyway"). Signing out empties the local database, and so does another account signing in on the phone
- [x] Sync state in the UI: "Up to date" on Home and a note on the first-day checklist. All farm screens show sending, waiting, offline and refused changes. Tap a warning to try again or review a refusal. Changes still waiting at the end of a successful run are retried too
- [x] Settings: "Sync now" and the time of the last successful sync. The phone keeps the moment of the last run in which everything could be sent and read, so it is still told after a restart without a connection: "Just now", the minutes for an hour, then the day and the time. A sync that could not go through says why beside the button

### Members

- [x] Members: the owner invites a worker by name with a code, shares or cancels the code, sees who is in the farm and removes a worker. A worker sees the list only. Pressing "Create a code" twice on a bad connection makes one code. The step "Invite a worker" of the checklist opens the screen and is ticked once a code exists. Checked on the web build and on an Android emulator, against the real project
- [x] Correct a worker's name from the members screen: the pencil on the worker's row. It works without a connection, like removing a worker
- [x] The list of members without a connection: it is read from the phone's database, with a warning when the server could not be asked. The codes that wait still need a connection: they are made and used with one
- [x] Tell a worker who was removed why the app is back on "Set up your farm": the screen says first that the owner of the farm they worked on removed their access, that the farm is no longer on this phone, and how to go on (a new code from the owner, or a farm of their own). The phone knows it from the membership that has ended, which it keeps: it is said without a connection too, and no longer once a farm is joined or created. Someone who never had a farm is told nothing of the kind, and neither is someone whose own farm is gone. Checked by the tests of the phone's database and on the web build; the Android emulator is still to run
- [x] Someone who belongs to several farms chooses which one to open, and can join another farm from the Farm tab. The name of the farm at the top of Home and of the Farm tab is a button, and the Farm tab has a row for it: both open "Your farms", which lists the farms of the account with what the person is in each (its owner, or a worker) and says which one the app is on. A press on another opens the app on it: Home, Animals and Members then read that farm, the Farm tab has Finance for an owner only, and an animal's prices show on the farms the person owns only. The choice is kept on the phone and works without a connection. "Add another farm" has the two ways of the set-up screen: a farm created on the phone, with or without a connection, or one joined with the code of its owner. Someone taken out of the farm the app was on, who still has another, opens on that one. A worker's phone never asks for the prices of a farm they work on. Checked by the tests of the phone's database and on the web build; the Android emulator is still to run

## Phase 1: Sheep core

- [x] Migration: move `purchase_price` and `sale_price` out of `public.sheep` into an owner-only table (RLS via `is_farm_owner`) so workers have no access to animal prices. Applied as `0005_sheep_prices.sql`, and checked on the real project with an owner and a worker
- [x] Add the sheep tables to the local database and to the sync (workers skip owner-only price tables). The animals, their weights and their prices are on the phone (version 4 of its database) and go both ways: an animal entered on a phone is sent whole, under the id the phone gave it. A worker's phone never asks for the prices and never holds one. Checked against the real project, with an owner and a worker
- [ ] Storage: private bucket for sheep photos with farm-based access rules (new migration)
- [x] Animals tab: list, search, filters, empty state. The flock is the animals that are alive, by tag number, each with what it is called at its age (a lamb is under a year old), its age and its last weight. The search looks at the tag number and the name, whatever the capitals and the accents. The groups are All, Ewes, Rams and Lambs, each with its count, and beside the flock the animals that were sold or died. On a narrow phone the row of groups scrolls sideways: an arrow at its edge says so, and the chosen group is brought into view. It is read from the phone, so it is there without a connection. Checked on the web build and on an Android emulator, against the real project
- [x] New sheep, the first fields: tag number, sex, birth date (typed as day, month, year), breed and name, with "Save" and "Save and add another". It works without a connection. A tag number that the farm already has on this phone is refused under the field. One that another phone took in the meantime is refused by the server: the list then shows the animal first, in red, to be corrected or removed. The quick add sheet and the first step on Home open the form. Checked on the web build and on an Android emulator, against the real project
- [x] Edit an animal: the pencil of its profile opens the form on it, and "Save" returns to the profile. It works without a connection. A change the server refuses is said on the profile and in the list, to be corrected or undone. Checked on the web build and on an Android emulator, against the real project
- [x] The closed sections of the form (parents, measurements, purchase, notes): four parts of the form of a sheep that stay closed until they are opened, each saying under its title what it holds. Parents: a sire and a dam picked from a list of the farm's animals that is searched by tag number or name, where only the animals that can be one are offered (a male or a female of the farm that was not deleted, never the animal itself nor one of its descendants), and a parent can be removed. Measurements: colours, traits, height, body length and width in centimetres. Purchase: the day, and the price on the owner's phone only: a worker neither sees nor sends it. Notes. The profile shows what was filled in. An animal that has offspring keeps its sex. It works without a connection. Checked by the tests of the phone's database, with a real server in memory, and on the web build as the owner and as a worker; the Android emulator is still to run
- [ ] Sheep photo with the camera (device feature). Photos taken offline upload on the next sync
- [ ] Optional: scan the ear-tag barcode to find an animal
- [x] Sheep profile, first part: a press on an animal of the list opens it. It says who the animal is (tag number and name, breed, what it is called at its age, its birth, alive, sold or dead) and gives its last weight with the day it was weighed. An animal that was sold or died keeps its profile. Checked on the web build and on an Android emulator, against the real project
- [x] Sheep profile, its sections: Overview, Health, Breeding and Family are tabs under the head from the start. Those that are not built yet are dimmed and say "Soon"; each opens with its feature. With large text the row of tabs scrolls sideways, with an arrow at its edge. Checked on the web build and on an Android emulator
- [x] Sheep profile, the weight curve: from the second weighing on, the card of the weight draws all the weights of the animal. The days are on a real axis of time (two weighings three months apart are three months apart on it), and the scale is around the animal's own weights, not from zero, with a few lines and their numbers to read them. It never shows less than a fifth of the heaviest weight, so that a kilogram more or less does not look like a climb. A dot marks the last weight, the first and the last month are under the two ends, and a screen reader is told the curve in one sentence. Weighed once, the card says that one more weighing draws the curve. Our own drawing, with the library the icons already use. Checked on the web build and on an Android emulator, against the real project
- [ ] Sheep profile: the content of the Health and Breeding tabs as each of them is built (Family is built)
- [x] Weights: "Add weight" on the profile opens a form with one large number (the number keys open by themselves) and the day, with today ready. It works without a connection, for the owner and for a worker. A second weight of a day corrects the first, and a weight more than twice the nearest one, or less than half of it, is asked about before it is saved. The profile shows the last weight with the change since the weighing before ("+0.5 kg since Nov 9") and leads to the list of all weights, where a press on one opens it to be corrected, or removed after a question. Checked on the web build and on an Android emulator, against the real project
- [x] Weighing session for many animals: "Weigh several" of the + button opens the flock as the list of the day, the animals still to weigh first and, under them, those that are done, each with its weight and what it changed, the last one weighed first. The header counts them ("Dec 15 · 3 of 11 weighed"). An animal is found by typing its tag number or its name (the cursor is in the search when the list opens, and again after each weight); a press on it asks its weight in one large number, with the weighing before under it, and "Save and next animal" comes back to the list. What is done is read from the weights of the day: a session that was left is found as it was, a weight noted from a profile counts, and an animal that is weighed again has its weight of the day corrected. A weight far from the one before is asked about, as on the profile. "Weight" of the + button asks which animal, then opens the form of one weight. It works without a connection, for the owner and for a worker. Checked by the tests of the phone's database and on the web build as the owner and as a worker; the Android emulator is still to run
- [x] Family: pedigree, offspring, ancestors query on the local database, mating check over 3 generations. The Family section of a profile draws the animal, its parents and its grandparents, a place nobody is recorded for shown as unknown; a press on an ancestor opens its own profile on its family. Under the tree the offspring, the oldest first, each leading to its profile. For an animal of the flock, "Which ram can she mate with?" (which ewe, for a ram) lists the living animals of the other sex with what the check says of each: "Safe", or what ties the two ("Her sire", "Same sire", "Shared ancestor"...), with the animals they share named under it. Those that share nobody come first, then the closest relatives; a long list opens whole and is searched. The phone reads the ancestors with the query of the server's `sheep_ancestors`, three generations up: the two are compared by the tests on a real server in memory, for every animal of an inbred family and every depth, deleted animals included. The overview of the profile has a row that leads to the family. It works without a connection, for the owner and for a worker. Checked by the tests of the phone's database and on the web build; the Android emulator is still to run
- [x] Delete an animal entered by mistake: at the end of the form that corrects it, after a question. It works without a connection, for the owner and for a worker, and its tag number is free again at once. An animal that has offspring on the phone has no button for it, and the form says why. When the server knows a lamb that the phone had not read yet, it refuses: the animal comes back first in the list, to be put back. Checked on the web build and on an Android emulator, against the real project
- [x] Mark an animal as sold or dead: a row of its profile opens a screen that asks what happened and the day, with today ready. The owner can add the sale price, which a worker neither sees nor sends. The animal leaves the flock and stays in the group "Sold or dead" of the list, with its profile. What was recorded can be corrected, and an animal recorded by mistake is put back in the flock after a question. It works without a connection, and the form of an animal that has offspring points to it instead of deleting. Checked on the web build and on an Android emulator, against the real project

## Phase 2: Sheep herd care

- [ ] Migration: health records (vaccinations, treatments, deworming, vet visits) with next-due dates and withdrawal periods
- [ ] Sheep health screen. "Do not sell" on the list row and on the profile during a withdrawal period
- [ ] Migration: breeding (matings, pregnancies, births)
- [ ] Breeding: mating, pregnancy, expected lambing date, birth record that creates lambs. Herd view under Animals
- [ ] Migration: tasks and reminders
- [ ] Tasks tab: late, today, this week, done. Task for several animals with its checklist
- [ ] Reminders: daily scheduled job (Supabase Cron) that calls the Edge Function and sends a push for vaccines due and expected lambings

## Phase 3: Farm operations (shared)

- [x] Migration: feed items, purchases and usage, with the `species` column (purchase costs owner only). `0006_feed.sql`: `feed_items` (name, unit, species or none for the whole farm, the days of warning, notes), `feed_movements` (a purchase or a usage of an item, its quantity to a hundredth, its day, the species a usage was for) and `feed_purchase_costs` (what a purchase cost, one row under the purchase's own id, read and written by the owner alone: its policies ask `private.is_farm_owner`). Every table is synced like the animals: client ids, `set_updated_at`, soft deletion, no delete privilege. Checked by `npm test` on an in-memory Postgres: 62 checks of the rules, among them that a worker reads, adds and changes items and movements, and never reads, adds or changes a cost. Applied on the hosted project on 2026-12-15 after a dry run and the go-ahead; `access.sql` and the advisor checked afterwards, types remade
- [x] Feed: items, purchases, usage, stock and days left, low-stock reminder. The Feed screen of the Farm tab lists each kind of feed with what is left (the purchases minus the feedings, never stored), what is used a day (the feedings of the last 30 days, or since the first one), the days left with the day it runs out, and a bar: "9 days left · Order before Dec 16" in orange under the item's own warning (14 days unless changed), "24 days left · Enough until Jan 3" in green above it, "Out of stock" in red, "In stock" when no feeding says how long it lasts. "Fed today" says what was given today. The species switcher filters it, the feed of the whole farm showing under every species. On the owner's phone a card gives what the purchases of this month cost, and per sheep of the flock; a worker's phone never asks for, holds or shows a cost. A kind of feed is entered with its name, its unit (kg, bags, blocks or any other word), its animals, its warning and notes, and for a new one the stock there is, written as a purchase of today with what it cost on the owner's phone; it is deleted from the end of its form, after a question, with its movements. A feeding or a purchase is recorded from the screen, from the quick add sheet ("Feeding") and corrected or removed from the history, with "Save and add another" for the daily round. All of it works without a connection, for the owner and for a worker. The Feed tile of the Farm tab says which feed runs out first, and the step of Home is done with the first kind of feed. Checked by the tests of the phone's database and on the web build as the owner and as a worker; the Android emulator is still to run. Still to come: the reminder of a low stock in the Tasks tab, which the tasks will bring
- [ ] Equipment: migration, items, maintenance log, maintenance reminder
- [ ] Cleaning cycle: migration, recurring tasks, cleaning reminder

## Phase 4: Money and polish

- [ ] Finance: migration (owner only, enforced with `is_farm_owner` RLS and hidden from workers in sync and UI), income and expenses by category, profit per species and per animal
- [ ] Dashboard and reports (PDF, Excel export)
- [ ] Quick add sheet: slides up from the bottom and closes with a swipe down (it fades in and closes with its button, a tap outside or the back button for now)
- [ ] Web version
- [ ] iOS: build and test on a device (needs an Apple Developer account), then distribution

## Before delivery

- [ ] Email confirmation on, with a real email service (custom SMTP) so any address receives the message. "Forgot password?" needs the same service
- [ ] Production build profile
- [ ] Full run on a physical phone: offline use, sync, push, camera, both languages

## Phase 5: Poultry module

- [ ] Spec and schema for flocks, eggs, mortality, health (new migration)
- [ ] Screens, reusing feed, equipment, cleaning, and finance
