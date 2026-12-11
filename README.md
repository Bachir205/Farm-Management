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

## Repository layout

| Path | Content |
| --- | --- |
| `docs/SPEC.md` | What the app does |
| `docs/TASKS.md` | Roadmap and progress |
| `docs/design/` | Screen mockups, design tokens and components |
| `supabase/migrations/` | Database schema, one numbered file per change |
| `supabase/tests/` | Checks for the migrations (`npm install`, then `npm test`) |

## Status

Planning and database foundations are in place. The app code starts with Phase 0 in `docs/TASKS.md`.
