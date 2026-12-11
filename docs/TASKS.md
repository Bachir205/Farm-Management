# Tasks

Work from top to bottom, one task at a time. Every schema change is a new numbered file in `supabase/migrations/`.

## Phase 0: Foundations

### Project
- [x] Git repository connected to GitHub, folder layout (`docs/`, `supabase/`)
- [x] Database migrations for the farm core and the sheep module written and tested
- [ ] Decide once and keep: sync method (see `docs/SPEC.md`) and UI library (NativeWind or React Native Paper)
- [ ] Create the Expo project in this folder (TypeScript, Expo Router), `.env.example`
- [ ] Tooling: ESLint, Prettier, typecheck and test scripts. `npm test` also runs `supabase/tests/migrations.test.mjs`

### Backend
- [ ] Create the Supabase project, link the CLI, apply `0001_farm_core.sql`
- [ ] Auth settings: email and password, email confirmation off during development

### App shell
- [ ] i18n (fr, en) and base UI kit with the design tokens from `docs/design/`
- [ ] Contexts and custom hooks: `useAuth`, `useFarm`, `useSync`, `useNotifications`
- [ ] Auth (sign up, sign in, create farm)
- [ ] Home screen shell with species switcher and bottom navigation

### Device build and push (done early, while the app is still small)
- [ ] Create the Firebase project (Android app, FCM V1 credentials, App Distribution)
- [ ] EAS `development` build profile, first development build installed on a physical Android phone
- [ ] `push_tokens` migration (one token per user, farm and device)
- [ ] Push notifications: permission, token registration, Edge Function that sends a push, test notification on the phone
- [ ] Distribute the development build with Firebase App Distribution and invite the reviewer

### Offline
- [ ] Local SQLite database with its own versioned schema, mirroring the server tables
- [ ] Sync engine: push local changes, pull server changes since the last sync, retry, conflict rule
- [ ] Sync state in the UI (up to date, syncing, offline with the number of changes waiting) and a "sync now" action

### Members
- [ ] Invite a worker with a code, accept an invitation, list and remove members

## Phase 1: Sheep core
- [ ] Apply `0002_sheep.sql`, add the sheep tables to the local database and to the sync
- [ ] Storage: private bucket for sheep photos with farm-based access rules (new migration)
- [ ] Sheep: list, search, filters, add and edit
- [ ] Sheep photo with the camera (device feature). Photos taken offline upload on the next sync
- [ ] Optional: scan the ear-tag barcode to find an animal
- [ ] Weights: history, add weight, growth chart, bulk weighing
- [ ] Family tree: parents, tree view, search, ancestors query on the local database, mating check

## Phase 2: Sheep herd care
- [ ] Migration: health records (vaccinations, treatments, deworming, vet visits) with next-due dates and withdrawal periods
- [ ] Health screens and vaccination card, warning when an animal is inside a withdrawal period
- [ ] Migration: breeding (matings, pregnancies, births)
- [ ] Breeding: mating, pregnancy, expected lambing date, birth record that creates lambs
- [ ] Reminders: daily scheduled job (Supabase Cron) that calls the Edge Function and sends a push for vaccines due and expected lambings
- [ ] Tasks screen: every reminder in one list

## Phase 3: Farm operations (shared)
- [ ] Migration: feed items, purchases and usage, with the `species` column
- [ ] Feed: items, purchases, usage, stock and days left, low-stock reminder
- [ ] Equipment: migration, items, maintenance log, maintenance reminder
- [ ] Cleaning cycle: migration, recurring tasks, cleaning reminder

## Phase 4: Money and polish
- [ ] Finance: migration, income and expenses by category, profit per species and per animal
- [ ] Dashboard and reports (PDF, Excel export)
- [ ] Web version
- [ ] iOS: build and test on a device (needs an Apple Developer account), then distribution
- [ ] Before real users: custom SMTP for auth emails with email confirmation on, production build profile

## Phase 5: Poultry module
- [ ] Spec and schema for flocks, eggs, mortality, health (new migration)
- [ ] Screens, reusing feed, equipment, cleaning, and finance
