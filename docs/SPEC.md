# Spec

Design: mockups, tokens and components are in `docs/design/` (Home, Animals, Sheep profile, Family tree, Health, Breeding, Feed, Farm). Home, Feed and Finance are farm-level screens with a species filter.

## Platforms
- One codebase for Android and iOS (React Native with Expo). Web comes later from the same code.
- Only Android is built and distributed for now. iOS must keep working in the code: no Android-only feature without an iOS path, and permission texts for both systems.

## Farm core (shared, all species)
- **Farm and users:** farms, members, auth. The owner invites a worker with a short single-use code and can remove a worker.
- **Feed:** feed items, purchases, usage, stock and days left, low-stock alerts. Usage can target a species or group.
- **Equipment:** items, status, maintenance log, reminders, consumables stock.
- **Cleaning:** recurring tasks for shelters and animals, reminders.
- **Finance:** income and expenses by category, optionally linked to a species, profit per species and per animal, monthly totals.
- **Dashboard and reports:** counts per species, today's tasks, finance summary, export to PDF or Excel.
- **Tasks:** every reminder in one list (vaccines, lambing, low stock, cleaning, maintenance).
- Works offline, syncs when online. French and English. Notifications. Currency: FCFA.

## Offline and sync
- Every screen works without a connection. Data is saved in the phone's database first and sent to the server when a connection is available.
- Ids are UUIDs created on the phone. Rows are never hard-deleted: `deleted_at` marks a deletion so the other devices learn about it. `updated_at` is always set by the server.
- If two people change the same record, the last change to reach the server wins.
- The app always shows the sync state: up to date, syncing, or offline with the number of changes waiting.
- Photos taken offline are uploaded on the next sync.
- Method (proposed): our own sync on top of the local SQLite database. It pushes the local changes, then pulls what changed on the server since the last sync.

## Sheep module (first)
- **Animal:** unique ID (tag number), breed, colors and traits, shape (height, body length, width), sex, birth date (age is computed), purchase date and price, sale date and price, death date, status (alive, sold, dead), photo, sire and dam (optional).
- **Weights:** history per animal, growth chart, bulk weighing.
- **Family tree:** 2-3 generations, search, offspring, mating check (no shared ancestors in 3 generations). Works offline.
- **Health:** vaccination card (vaccine, date given, next due), treatments, deworming, vet visits, reminders, withdrawal period before sale.
- **Breeding:** mating, pregnancy and expected lambing date (about 150 days), birth record that creates lambs with parents linked.

## Poultry module (later)
Tracked by flock or batch, not by individual bird: breed, arrival date, purpose (eggs or meat), head count, daily egg count, mortality, sample weights, vaccination by batch, feed conversion. Reuses the farm core. To be detailed when we reach it.

## Required features (must-have)
- **Remote push notifications:** reminders for vaccines, expected lambing, low feed stock, cleaning, and maintenance. Tokens stored per user and farm. A scheduled job on the server checks every day what is due and sends the notifications.
- **Device feature:** camera for sheep photos (optional ear-tag barcode scan).
- **Development build** distributed through Firebase App Distribution, with the reviewer invited by email.
- **Context API with custom hooks:** `useAuth`, `useFarm` (current farm and species), `useSync`, `useNotifications`.
