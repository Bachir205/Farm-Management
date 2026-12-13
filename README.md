# Farm Management

Mobile app to manage a farm. It is built as modules on a shared farm core: the first module is sheep, poultry comes next.

![Design overview](docs/design/screenshots/overview-en.png)

## What it does

- **Farm core:** farms and members, feed stock, equipment, cleaning, finance, dashboard and reports.
- **Sheep:** individual animals with ear-tag numbers, weights, family tree and mating check, health and vaccination card, breeding and lambing.
- **Poultry (later):** flocks and batches, eggs, mortality.
- Works offline and syncs when a connection is available.
- French and English. Amounts in FCFA.
- Push reminders for vaccines, lambing, low feed stock, cleaning and maintenance.

## Stack

- React Native with Expo (TypeScript, Expo Router, NativeWind), one codebase for Android and iOS
- Supabase: PostgreSQL with Row Level Security, Auth, Storage, Edge Functions
- Local SQLite database on the phone, synced with Supabase

## Run the app

```
npm install
npm start
```

Then scan the QR code with the Expo Go app (Android or iOS), or press `w` for the web preview.

| Command | What it does |
| --- | --- |
| `npm start` | Start the development server |
| `npm run lint` | Check the code with ESLint |
| `npm run typecheck` | Check the types |
| `npm test` | Run the database checks |
| `npm run db:types` | Remake the database types from the linked Supabase project, after a migration |

Copy `.env.example` to `.env` and fill in the two Supabase values. The comments in the file say where to find them. The app does not start without them.

## Backend

The database schema lives in `supabase/migrations/`. To apply it to a Supabase project, with the Supabase CLI version 3:

```
npx supabase login
npx supabase link <project ref>
npx supabase db push --remote --dry-run
npx supabase db push --remote
```

The dry run lists the files that would be applied. During development, turn off "Confirm email" in the project (Authentication, Sign In / Providers, Email), so a new account can sign in at once.

## Repository layout

| Path | Content |
| --- | --- |
| `src/app/` | Routes and layouts (Expo Router). The screens themselves live in `src/features/` |
| `src/features/` | Screens and logic by module: `auth` (who is signed in), `farm` (shared by every species), `shell` (bottom navigation, quick add), then `sheep` |
| `src/lib/` | Shared code: theme, French and English texts, UI kit, Supabase client, and later the sync |
| `docs/SPEC.md` | What the app does |
| `docs/TASKS.md` | Roadmap and progress |
| `docs/design/` | Screen mockups, design tokens and components |
| `supabase/migrations/` | Database schema, one numbered file per change |
| `supabase/tests/` | Checks for the migrations |

## Status

The Supabase project (schema applied and checked), the Expo project, the UI kit and the navigation (bottom tabs, quick add sheet, first-day Home) are in place. The app is connected to the backend: a user can create an account, sign in and sign out, and stays signed in without a connection. A new user then creates a farm or joins one with the code its owner gives. The owner invites workers by name from the Farm tab, sees who is in the farm and can remove a worker. The sheep screens come next. Progress is tracked in `docs/TASKS.md`.
