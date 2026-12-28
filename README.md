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
| `npm run format` | Write the code the way Prettier does (`npm run format:check` only says whether it is written so) |
| `npm test` | Run the checks of the two databases: the server's schema (`npm run test:db`), then the phone's own and the sync between the two (`npm run test:local`) |
| `npm run test:concurrency` | Let two people save at the same moment, with made-up animals, on a whole Supabase server on this computer. It needs Docker, and `npm test` does not run it. `ROUNDS=50` lets the two meet 50 times in each situation, instead of 3 |
| `npm run test:many-phones` | Let 16 phones on three farms do whatever comes to mind for a minute, on the same server and over bad connections, with a crash of the database halfway. Every phone must end like the server, and nothing may be lost without a word. `MINUTES=5` and `FARMS=6` make it longer and bigger, `SEED=2` makes other choices |
| `npm run db:types` | Remake the database types from the linked Supabase project, after a migration |

Copy `.env.example` to `.env` and fill in the two Supabase values. The comments in the file say where to find them. The app does not start without them.

The tests need Node 22.18 or newer: they run the TypeScript files as they are and use Node's own SQLite.

`npm run test:concurrency` and `npm run test:many-phones` start their server themselves, in `.preview/local-server`, which git ignores and which is not linked to any project. The first start downloads it. It stays on afterwards: `npx supabase stop --workdir .preview/local-server` turns it off. Run one of them at a time: the second ends the database on purpose.

## Backend

The database schema lives in `supabase/migrations/`. To apply it to a Supabase project, with the Supabase CLI version 3:

```
npx supabase login
npx supabase link <project ref>
npx supabase db push --remote --dry-run
npx supabase db push --remote
```

The dry run lists the files that would be applied.

Rules for a new migration:

- **It is a new numbered file.** One that has been applied is never edited.
- **It starts with `begin;` and ends with `commit;`.** `supabase db push` puts no transaction around a file: without them, a file that fails halfway leaves its first half on the server, and `lock table` is refused. The files before `0012` were applied without them and stay as they are.
- **What PostgreSQL refuses inside a transaction**, such as `create index concurrently`, goes alone in a file of its own, named as an exception in the check below.
- **`npm run test:db` passes before the dry run.** It applies the files one statement at a time, as `supabase db push` does, and fails when a file since `0012` is not one whole transaction.
- **A rule that two people can meet at the same moment** also gets a situation in `supabase/tests/concurrency.test.mjs`. The database of `npm run test:db` finishes one transaction before it begins the next, so it cannot show what happens when two of them wait for each other.
- **On a project with real data**, first run `supabase/tests/stabilization-preflight.sql` when the change touches what it checks, and save a copy of the data. After applying it, run `npm run db:types`.

During development, turn off "Confirm email" in the project (Authentication, Sign In / Providers, Email), so a new account can sign in at once.

## Database on the phone

The app keeps its data in a SQLite database on the phone and opens it before it draws anything. The code is in `src/lib/db/`:

- `schema.ts` lists the versions of the schema as steps. A step that has been released is never edited: a change is a new step at the end, and a phone runs the steps it lacks when the app starts.
- A table that mirrors a table of the server has the same name, columns and primary key, plus four columns for the sync. `npm test` compares the two and fails when a migration adds a column or a table that the phone does not know.
- Ids of new rows are made on the phone (`newId()`), so a row can be created without a connection.
- A screen reads the phone's database with `useLocalQuery`, and reads again when a table it shows is said to have changed. It never waits for the server.

The server's rows come to the phone with the pull, in `src/lib/sync/`. It asks for one set of rows at a time (the memberships of the person, then each farm, its people, its animals and their weights, and their prices on the owner's phone only), in pages ordered by `(updated_at, id)`, and keeps the last row it received as its place, in the server's own words. Each pull starts half a minute before that place, for the rows that show up late. The phone holds the data of one account: signing out empties it.

What is changed on the phone goes the other way with the push. A screen writes a change with `changeRow`, which also notes which columns changed and what the server had in them: the row shows its new values at once and waits. The push sends each waiting row with only those columns, and the phone takes the row the server answers with. A change the server refuses stays on the phone as refused, with the reason, and the next rows are sent all the same. A failure that is not about the row (no connection, a server error) refuses nothing: the row waits. When a request got no answer, the phone keeps what it had sent: if the server turns out to have it, that is this person's own change and no conflict, and only what someone else wrote in the meantime is weighed against it (`merge.ts`).

A row that is made on the phone is written with `addRow`, under an id made there. It goes whole, in one request that writes nothing if the row is already on the server: when an answer is lost and the row is sent again, the server keeps the one it has and the phone reads it, so nothing is created twice. The first row made this way is the farm itself. The server adds the owner to the people of a new farm, and the phone writes that membership ahead of it (`addExpectedRow`), so that the farm opens and lists its owner before the server has answered. An animal is made the same way, by the owner or by a worker. One that was entered by mistake is deleted like any other change: the phone marks the row and the server keeps it, marked too, so that every phone learns it.

One run of the sync (`syncAccount`) pushes, then pulls. It runs when someone signs in, when the app comes back in front, when a screen asks and after each change. Even a successful run can leave another edit waiting. While anything waits, `useSync` tries again after 10 seconds, then 20, then 40, then every minute. Signing out with changes that could not be sent asks first.

Home says "Up to date" only after a successful sync with nothing waiting or refused. All farm screens show how many changes are being sent or waiting. Press the offline or error banner to try again. A refusal stays visible separately: open Members to undo a refused change to a person, open Animals to correct or remove an animal whose tag number was taken on another phone, or to put back one whose deletion the server refused, or review a new farm that the server did not accept.

On the web the database runs as WebAssembly. The server that hosts the web build must send two headers, as `metro.config.js` does for the development server: `Cross-Origin-Embedder-Policy: credentialless` and `Cross-Origin-Opener-Policy: same-origin`.

## Repository layout

| Path | Content |
| --- | --- |
| `src/app/` | Routes and layouts (Expo Router). The screens themselves live in `src/features/` |
| `src/features/` | Screens and logic by module: `auth` (who is signed in), `sync` (keeps the phone up to date), `farm` (shared by every species), `shell` (bottom navigation, quick add), then `sheep` |
| `src/lib/` | Shared code: theme, French and English texts, UI kit, Supabase client, the phone's database (`db/`) and the sync (`sync/`) |
| `plugins/` | What the Android app has of its own beside the Expo packages, put in by the build: `missed-reminders` shows the reminders that a phone missed while it was off. Expo Go does without it, and a change there needs a new build |
| `docs/SPEC.md` | What the app does |
| `docs/TASKS.md` | Roadmap and progress |
| `docs/design/` | Screen mockups, design tokens and components |
| `supabase/migrations/` | Database schema, one numbered file per change |
| `supabase/tests/` | Checks for the migrations |

## Status

The Supabase project (schema applied and checked), the Expo project, the UI kit and the navigation (bottom tabs, quick add sheet, first-day Home) are in place. The app is connected to the backend: a user can create an account, sign in and sign out, and stays signed in without a connection. A new user then creates a farm or joins one with the code its owner gives. The owner invites workers by name from the Farm tab, sees who is in the farm, and can correct a worker's name or remove a worker. The phone has its own database, which the app fills from the server: it opens on the farm and lists its people without a connection. A farm is created on the phone, with or without a connection, and what the owner changes about a worker is saved there first: both are sent when there is a connection. Every screen says what is still waiting to be sent, and the settings switch between French and English, tell when the phone last synced and have a button to sync now. The sheep module has its first screens: the Animals tab lists the flock, with a search and groups, and a new sheep is entered with its tag number, sex, birth date, breed and name, with or without a connection. A press on an animal opens its profile, from where it is corrected, deleted when it was entered by mistake, or recorded as sold or dead: it then leaves the flock and stays in a group of its own, and the sale price is the owner's alone. Its weights are noted there too, one large number at a time, and listed with the change from one weighing to the next. From the second weighing on, the profile draws their curve. The weighing session and the family tree come next. Progress is tracked in `docs/TASKS.md`.
