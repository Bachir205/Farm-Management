# Tasks

Work from top to bottom, one task at a time. Every schema change is a new numbered file in `supabase/migrations/`. Each screen follows its mockup in `docs/design/`.

## Phase 0: Foundations

### Project
- [x] Git repository connected to GitHub, folder layout (`docs/`, `supabase/`)
- [x] Database migrations for the farm core and the sheep module written and tested (`npm test`)
- [x] Decisions: our own sync on local SQLite, NativeWind for the UI
- [x] Design: screens, flows and component states reviewed and revised
- [x] Android package id and iOS bundle id: `com.bachir205.farm`
- [x] Create the Expo project in this folder (TypeScript, Expo Router, NativeWind), `.env.example`
- [x] ESLint and typecheck (`npm run lint`, `npm run typecheck`)
- [ ] Prettier, and a test runner for the app code so `npm test` runs it with the migration checks
- [ ] Choose the final app name ("Farm Management" is a working name), then the icon and splash image

### Backend
- [ ] Create the Supabase project, link the CLI, apply `0001_farm_core.sql`
- [ ] Auth settings: email and password, email confirmation off during development

### App shell
- [x] i18n (fr, en): phone language at first start, French as the fallback, translation keys checked by TypeScript
- [ ] Language switch in the settings, remembered on the phone
- [x] Design tokens in the styling setup: colours, Inter font in four weights, text sizes, 4 px spacing
- [x] Base UI kit: icons, text, chip, badge, row, card, number card, banner, segmented control, tabs, text field, button, icon button, action bar (preview at `/dev/kit` in development)
- [ ] Contexts and custom hooks: `useAuth`, `useFarm`, `useSync`, `useNotifications`
- [ ] Sign in and create account
- [ ] Create a farm or join one with a code
- [ ] Bottom navigation with the quick add sheet
- [ ] Home shell with the species switcher, and the first-day checklist

### Device build and push (done early, while the app is still small)
- [ ] Create the Firebase project (Android app, FCM V1 credentials, App Distribution)
- [ ] EAS `development` build profile, first development build installed on a physical Android phone
- [ ] `push_tokens` migration (one token per user, farm and device)
- [ ] Push notifications: permission, token registration, Edge Function that sends a push, test notification on the phone
- [ ] Distribute the development build with Firebase App Distribution and invite the reviewer

### Offline
- [ ] Local SQLite database with its own versioned schema, mirroring the server tables
- [ ] Sync engine, push: changed rows in dependency order, one refused row must not block the others, refused rows kept as "to fix"
- [ ] Sync engine, pull: pages ordered by `(updated_at, id)`, cursor stored as text exactly as the server returned it
- [ ] Sync state in the UI: "Up to date" on Home, banner on every screen when offline, sending or refused, "sync now" in the settings

### Members
- [ ] Invite a worker with a code, list and remove members

## Phase 1: Sheep core
- [ ] Apply `0002_sheep.sql`, add the sheep tables to the local database and to the sync
- [ ] Storage: private bucket for sheep photos with farm-based access rules (new migration)
- [ ] Animals tab: list, search, filters, empty state
- [ ] New sheep and edit: first fields, then closed sections (parents, measurements, purchase, notes)
- [ ] Sheep photo with the camera (device feature). Photos taken offline upload on the next sync
- [ ] Optional: scan the ear-tag barcode to find an animal
- [ ] Sheep profile: overview with the weight curve and shortcuts
- [ ] Weights: add a weight, list of weights with edit and delete, weighing session for many animals
- [ ] Family: pedigree, offspring, ancestors query on the local database, mating check over 3 generations
- [ ] Delete an animal entered by mistake. Offer "sold" or "dead" instead when it has offspring

## Phase 2: Sheep herd care
- [ ] Migration: health records (vaccinations, treatments, deworming, vet visits) with next-due dates and withdrawal periods
- [ ] Sheep health screen. "Do not sell" on the list row and on the profile during a withdrawal period
- [ ] Migration: breeding (matings, pregnancies, births)
- [ ] Breeding: mating, pregnancy, expected lambing date, birth record that creates lambs. Herd view under Animals
- [ ] Migration: tasks and reminders
- [ ] Tasks tab: late, today, this week, done. Task for several animals with its checklist
- [ ] Reminders: daily scheduled job (Supabase Cron) that calls the Edge Function and sends a push for vaccines due and expected lambings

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

## Before delivery
- [ ] Email confirmation on, with a real email service (custom SMTP) so any address receives the message
- [ ] Production build profile
- [ ] Full run on a physical phone: offline use, sync, push, camera, both languages

## Phase 5: Poultry module
- [ ] Spec and schema for flocks, eggs, mortality, health (new migration)
- [ ] Screens, reusing feed, equipment, cleaning, and finance
