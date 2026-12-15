# Spec

Design: mockups, tokens and components are in `docs/design/`. The navigation is Home, Animals, quick add, Tasks, Farm.

## Platforms

- One codebase for Android and iOS (React Native with Expo, NativeWind for styling). Web comes later from the same code.
- Android package id and iOS bundle id: `com.bachir205.farm`. The name shown to users is set in `app.json` and can change at any time.
- Only Android is built and distributed for now. iOS must keep working in the code: no Android-only feature without an iOS path, and permission texts for both systems.

## Accounts and language

- Sign in with email and password. Email confirmation is off during development and must be on, with real email delivery, before the project is delivered.
- The app starts in the phone's language when it is French or English, and in French otherwise. The user can change it in the settings.
- A new user either creates a farm (and becomes its owner) or joins one with a code.

## Farm core (shared, all species)

- **Farm and users:** farms, members, auth. The owner invites a worker by name, with a 10-character single-use code that expires after 7 days, and can remove a worker. The name follows the code: the list of members says who each worker is, and nobody sees another member's email. The owner can correct a worker's name. Workers handle daily farm operations and have no access to financial data or prices (owner only, enforced in the database, sync and UI). An account can be in several farms, the owner of one and a worker of another: the app is on one farm at a time, which the person chooses among theirs, and everything it shows is that farm's, with the rights they have there. Another farm is added from the Farm tab: created, or joined with a code.
- **Feed:** feed items, purchases, usage, stock and days left, low-stock alerts. Usage can target a species or group.
- **Equipment:** items, status, maintenance log, reminders, consumables stock.
- **Cleaning:** recurring tasks for shelters and animals, reminders.
- **Finance:** owner only (workers never see, edit or sync financial records or prices). Income and expenses by category, optionally linked to a species, profit per species and per animal, monthly totals.
- **Dashboard and reports:** counts per species, today's tasks, finance summary, export to PDF or Excel.
- **Tasks:** every reminder in one list (vaccines, lambing, low stock, cleaning, maintenance). A task for several animals is a checklist: ticking an animal records the event on that animal.
- **Species filter:** farm-level screens (Home, Tasks, Feed, Finance) filter by species, with "All" as the default. Items that belong to no species always show.
- Works offline, syncs when online. French and English. Notifications. Currency: FCFA.

## Offline and sync

- Every screen works without a connection. Data is saved in the phone's database first and sent to the server when a connection is available.
- Method: our own sync on top of the local SQLite database. It pushes the local changes, then pulls what changed on the server since the last sync.
- Ids are UUIDs created on the phone. Rows are never hard-deleted: `deleted_at` marks a deletion so the other devices learn about it. `updated_at` is always set by the server.
- The pull reads pages ordered by `(updated_at, id)` and keeps the last pair as its cursor, exactly as the server returned it. Rows written together have the same `updated_at`, so the id is needed to miss none.
- Each pull starts half a minute before its cursor. A request writes its rows with the moment it began and they only show once it has ended, so a row can show up with an `updated_at` that a phone has already passed. Reading that last stretch again costs little and changes nothing.
- A change made on the phone shows at once and waits there until the server has accepted it. The phone remembers which values of the record it changed, and what the server had before.
- The push sends one changed record at a time, with only the values the phone changed: what someone else changed in the rest of the record is kept. The server answers with the record as it now is, and the phone takes it.
- A record made on the phone is sent whole, under the id the phone gave it. If its answer is lost it is sent again: the server keeps the record it has and the phone takes that one, so nothing is ever created twice.
- A farm is created this way: on the phone, with or without a connection, once the server has said that the account has none. It opens at once and is sent when there is a connection. Joining a farm needs a connection: the server checks the code.
- A value the phone has changed and not yet sent is never overwritten by a pull: the pull brings the rest of the record.
- The phone holds the data of one account. Signing out removes it from the phone, and so does another account signing in. When the server ends a session by itself (the account was deleted, the session revoked), the data is removed too, unless changes made on the phone were not sent: nobody could be asked, so they wait for the same person to sign in again. A worker who is removed from a farm loses its data at the next pull: only their own membership stays on the phone, marked as ended. The screen that offers to create or join a farm then says first why it is back: the owner removed their access, and a new code from the owner lets them in again.
- Someone who signs in on a new phone is only told "no farm" once the server has answered for their memberships and for each farm they belong to. If the connection drops in between, the app says it could not check: it never offers to create a farm to someone who has one.
- If two people change the same value of a record, the last change to reach the server wins.
- The server can refuse a change (a tag number already used, a deleted parent). The app keeps the change, marks it "to fix" and tells the user. One refused row must not block the others.
- A failure that says nothing about the record (no connection, a server error, a session to renew) refuses nothing: the change waits and is sent again. While something waits the app tries again by itself, less and less often, a minute apart at most.
- The settings tell when the phone was last in step with the server: the last time everything could be sent and read. The phone keeps that moment, also through a restart, and it goes with the rest when the account signs out. "Sync now" asks the server at once.
- Signing out with changes that could not be sent asks first: they would be lost.
- A successful run can still leave work for the next one, such as a new row changed after its first sending. The phone keeps trying while changes wait, whatever the last answer was.
- Home and the settings say "Up to date" only after a successful run with no waiting or refused changes. All farm screens show when changes are being sent or waiting and when the phone is offline, even with nothing to send. A tap on a warning tries again. A server error is not called a lost connection.
- A refusal stays visible while other changes go through. The owner can undo a refused change to a worker in Members. An animal the server refused (its tag number was taken on another phone in the meantime) comes first in the Animals list, in red, and its profile says so too: it is corrected, or removed from the phone after a question when the server never had it. A deletion the server refuses (the animal has a lamb that this phone had not read yet) brings the animal back the same way, to be put back in the flock. If the server refused a new farm, its owner can keep it on the phone or confirm removing that local copy, with what was entered in it meanwhile: the server never had any of it. A farm the server knows anything of cannot be taken back this way.
- Money stays with the owner in the sync too: a worker's phone never asks the server for prices and never holds one.
- Photos taken offline are uploaded on the next sync.

## Sheep module (first)

- **Animal:** unique ID (tag number), breed, colors and traits, shape (height, body length, width), sex, birth date (age is computed), purchase date and price (price is owner only), sale date and price (price is owner only), death date, status (alive, sold, dead), photo, sire and dam (optional).
- **Tag number:** one animal of the farm per tag number, among the animals that were not deleted. The phone refuses a tag number it already has for the farm, whatever the capitals; the server has the last word.
- **List:** the flock is the animals that are alive. An animal is called a ewe or a ram, and a ewe lamb or a ram lamb until it is a year old (one whose birth date is unknown counts as grown). The list is ordered by tag number the way a person counts ("9" before "10"), and is searched by tag number or name. The animals that were sold or died are kept beside the flock, in a group of their own, each with the day it left. A search of the flock that only finds one of them says so and leads to it.
- **New animal:** tag number and sex are asked for, the rest can be completed later. The birth date is typed as day, month and year, and cannot be after today. Four parts of the form stay closed until they are opened: the parents, the measurements (colours, traits, height, body length and width in centimetres, to a tenth), the purchase (its day, never before the birth or after today, and its price, which only the owner's phone shows, holds and sends) and notes.
- **Parents:** the sire is a male and the dam a female of the same farm that were not deleted; a parent may have been sold or have died. They are picked from a list that only offers the animals that can be one: never the animal itself, nor one that descends from it, so that a family tree has no circle (the phone looks for it, the server does not). An animal that is the sire or the dam of another keeps its sex.
- **Profile:** a press on an animal of the list opens it: who the animal is, what became of it (alive, sold, dead) and its last weight. An animal that was sold or died keeps its profile. The pencil opens the form on it, to correct what was entered. Under the head, four sections: Overview, Health, Breeding and Family. Those that are not built yet are named all the same, dimmed, with "Soon".
- **Sold or dead:** recorded from the profile, by the owner or by a worker, with or without a connection: what happened and the day (today unless another is typed, never after today or before the birth). The animal leaves the flock of every phone and stays among the animals that are gone, with its profile. The owner can note what it was sold for: only the owner's phone shows, holds and sends that price. What was recorded can be corrected, and an animal recorded by mistake is put back in the flock, after a question.
- **Deleting** is only for an animal entered by mistake. It is asked for at the end of the form that corrects the animal, never in one press, by the owner or by a worker, with or without a connection. The animal leaves the flock of every phone, its row stays on the server marked as deleted, and its tag number is free again. An animal that has offspring cannot be deleted: it is marked sold or dead. A deleted animal cannot be a parent and never appears in a family tree.
- **Weights:** a weight is noted from the profile, by the owner or by a worker, with or without a connection: the kilograms, to a tenth and at most 250, and the day (today unless another is typed, never after today or before the birth). An animal has one weight a day: a second one corrects the first. A weight more than twice the nearest one, or less than half of it, is asked about before it is saved, since it is more often a slip of the decimal sign than a fact. The profile gives the last weight with the change since the weighing before, and leads to the list of them all, where a weight is corrected, or removed when it was noted by mistake. From the second weighing on, the profile draws the curve of the weights: the days on a real axis of time, the kilograms on a scale around the animal's own weights, not from zero, which never shows less than a fifth of the heaviest one. An animal that was sold or died keeps its weights and their curve.
- **Weighing session:** when many animals go over the scale on the same day, the flock is the list of that day: the animals still to weigh first, each found by typing its tag number or its name, then those that are done, with their weight. A press on an animal asks its weight, and saving it gives the list back, which counts what is done. What is done is read from the weights of the day, so a session can be left and taken up again, and the weights another phone noted that day count once they have arrived. The rules are those of any weight: one a day for an animal, and a weight far from the one before is asked about. The quick add button opens it ("Weigh several"), and asks which animal for a single weight ("Weight"). Still to come: scanning an ear tag to find the animal.
- **Family tree:** the Family section of a profile draws the animal with its parents and its grandparents; a place nobody is recorded for is shown as unknown. A press on an ancestor opens its own profile on its family, which is how the tree is moved up. Under the tree, the offspring, the oldest first, each leading to its profile. An animal that was sold or died keeps its family; a deleted animal is in nobody's.
- **Mating check:** for an animal of the flock, the same section answers "which ram can she mate with?" (which ewe, for a ram): every living animal of the other sex, with what a check over 3 generations (parents, grandparents, great-grandparents) says of the two. "Safe" when they share nobody. Otherwise what ties them: one is the sire, the dam, a grandparent or a lamb of the other, they have the same sire or the same dam, or they share an ancestor further up, who is then named with what it is to each of them. Those that share nobody come first, then the others, the closest relatives first. A long list shows its start and opens whole, where it is searched by tag number or name. An ancestor more than three generations up is not looked at. All of it is read on the phone, with the query the server has for it (`sheep_ancestors`): it works offline, for the owner and for a worker.
- **Health:** vaccination card (vaccine, date given, next due), treatments, deworming, vet visits, reminders. During a withdrawal period the animal is marked "do not sell" on its row in the list and on its profile.
- **Breeding:** mating, pregnancy and expected lambing date (about 150 days), birth record that creates lambs with parents linked. The herd view lists pregnant ewes and upcoming lambings.

## Poultry module (later)

Tracked by flock or batch, not by individual bird: breed, arrival date, purpose (eggs or meat), head count, daily egg count, mortality, sample weights, vaccination by batch, feed conversion. Reuses the farm core. To be detailed when we reach it.

## Required features (must-have)

- **Remote push notifications:** reminders for vaccines, expected lambing, low feed stock, cleaning, and maintenance. Tokens stored per user and farm. A scheduled job on the server checks every day what is due and sends the notifications.
- **Device feature:** camera for sheep photos (optional ear-tag barcode scan).
- **Development build** distributed through Firebase App Distribution, with the reviewer invited by email.
- **Context API with custom hooks:** `useAuth`, `useFarm` (current farm and species), `useSync`, `useNotifications`.
