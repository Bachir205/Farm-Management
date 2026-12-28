# Device test plan — reported care and reports on two days

**Not run.** The owner decided on 2026-12-24 to release without it, and the plan is kept in case it is wanted later. This is the session on physical phones for the two faults fixed locally in `8ce0ebb` and `a6640ff` (issues 9 and 10 of the [local verification report](STABILIZATION.md)), and for the notice about two "Do not sell until" days on a checklist. Two optional parts at the end of day 2 follow later issues of the same report. It uses synthetic data on an isolated backend. Nothing in it reaches the hosted project, sends a notification or publishes a build.

## What the session needs

- **Two Android phones** with the development build installed and USB debugging on. The owner's phone runs in English and the worker's in French. No new APK is expected, because no native module changed since that build; this is confirmed when the phone loads the bundle.
- **An isolated backend** holding migrations 0001 through 0022 in order and nothing but test rows. The local server of `npm run test:concurrency`, emptied first, can serve. The hosted project holds real farm data and is never the target.
- **This PC** serving the app's code with the two Supabase values of the isolated backend, started with `EXPO_NO_DOTENV=1` so that `.env` is not read. A development server started any other way must not be used for this session.
- **A relay on this PC** between the phones and the backend, able to withhold one chosen reply after the backend has committed. This is how a lost reply is produced on purpose.
- **adb** (already on this PC) for screenshots, logs and stopping the app.

## Fixture, entered through the app

| What         | Value                                                                                                          |
| ------------ | -------------------------------------------------------------------------------------------------------------- |
| Farm         | "Test Farm", owner `owner@farm.test`, worker `worker@farm.test` joined with an invitation code                 |
| Ewes         | T001 to T005                                                                                                   |
| Earlier care | T001 and T002: vaccination "Vaccine B", given some months ago, next due the day after day 1                    |
| Daily count  | One registration row for the farm with a made-up token, inserted by hand. No phone registers for notifications |

The dates are relative to the days of the session, because the phone records a tick on its own day and the server counts what is due from its own day. Keep away from midnight for the checks of the count.

## Day 1 — a vaccine that was planned and not given (about 75 minutes with the fixture)

| Step | Owner's phone | Worker's phone | Expected |
| --- | --- | --- | --- |
| 1 | Online | Online | Tasks shows "Vaccine B" due in 1 day for 2 animals, and both rows say a vaccine is due. Server count of care: 2 |
| 2 | Creates a checklist for T001 and T002 that records vaccination "Vaccine A" | Reads it | Both phones "Up to date" |
| 3 | Changes the task to "Vaccine B". Ticks nothing | Airplane mode first, then ticks both animals | Worker: "Offline · changes saved on this phone" |
| 4 | Reads | Back online | No change waiting or refused on either phone |
| 5 | Opens Health of T001 and T002 | The same | A notice names both products: reported "Vaccine A", the task now says "Vaccine B". The history has "Vaccine A" of today and the earlier "Vaccine B". "Vaccine B" is still due in 1 day in Tasks and on both rows. Server: two new events named "Vaccine A", count of care still 2 |
| 6 | T001: confirms "Vaccine A". T002: corrects to "Vaccine B" with the next one in 180 days, then confirms | Reads | T001: B still due tomorrow on both phones. T002: B's reminder is on the new day and its row says nothing. Server count of care: 1 |

Before the phones are put down, the first half of day 2's case is entered. Both phones go to airplane mode and stay there overnight.

| Step | Owner's phone | Worker's phone |
| --- | --- | --- |
| 7 | Online once more to create a treatment checklist for T003, T004 and T005, product "Oxytetracycline", not to be sold until 18 days after day 1 | Reads it, then airplane mode |
| 8 | Airplane mode, then ticks T003 | Ticks T004 |

## Day 2 — one tick reported on two days (about 65 minutes)

| Step | Owner's phone | Worker's phone | Expected |
| --- | --- | --- | --- |
| 1 | Still offline: ticks T004 and T005 | Still offline: ticks T003 and T005 | Each phone shows its changes saved on the phone, after a night without a connection |
| 2 | Back online | Stays offline | Server: one event each for T003 (day 1), T004 (day 2) and T005 (day 2), nothing to check yet |
| 3 |  | The relay withholds the reply to its first checklist request. Back online | Worker: the sync line says it could not finish and its changes are still saved on the phone. Server: that report is already weighed |
| 4 |  | The app is stopped and opened again, then sends again | Worker: "Up to date". The report that lost its reply added nothing: its event and the moment of the row are unchanged |
| 5 | Reads |  | T003: one event on day 1, with day 2 beside it. T004: one event on day 2, with day 1 beside it. Both phones ask to choose the day on the health card and on the checklist item. T005: one event, nothing to check. The checklist says 3 of 3 once. All three are still not to be sold |
| 6 | T003: chooses the other day and confirms. T004: confirms the day it has | Reads | Both phones and the server have exactly those days and nothing to check |
| 7 | Syncs twice more | Syncs twice more | No row changes on the server, not even its moment |
| 8 | Opens the checklist, then its pencil: moves "Do not sell until" two weeks later and saves | Reads | Both checklists say "3 dates differ" at the top and have the day of the card and the day of the task under T003, T004 and T005, in orange. Server: the three events are as they were |
| 9 | Reads | Presses the notice of T004, gives its card the new day and saves | The worker is back on the checklist. On both phones T004 has no notice and is held until the new day. T003 and T005 keep theirs |

T003 and T004 cover both orders in one pass: the owner's phone arrives first with the earlier day for one animal and with the later day for the other.

## If time is left on day 2 — two versions of one care (about 20 minutes)

These follow issues 11, 13 and 15 of the report, on the three animals already used that day.

| Step | Owner's phone | Worker's phone | Expected |
| --- | --- | --- | --- |
| 10 | Extends the withdrawal of T003 by two weeks | Offline: shortens the withdrawal of T003 | Each phone shows its own day |
| 11 | Online | Back online | Worker: a red card with both versions, and T003 still held until the later day. Server: the owner's day |
| 12 | Reads | Presses "Use farm version" | Both phones have the owner's day and nothing is refused |
| 13 | Creates a treatment checklist for T004. Once the worker's phone has it, removes the task | Reads it, goes offline before the removal, ticks T004, then back online | One new event on T004 with its withdrawal, and a question that says no task plans that care |

## If time is left after that — an undo beside another report (about 20 minutes)

These follow issues 26, 27 and 30 of the report, on a new checklist: nothing else holds T001 and T002 back from a sale.

| Step | Owner's phone | Worker's phone | Expected |
| --- | --- | --- | --- |
| 14 | Creates a treatment checklist for T001 and T002, product "Ivermectin", not to be sold until 10 days later. Once the worker's phone has it, airplane mode | Reads it, then airplane mode | Each phone has the checklist, with nothing ticked |
| 15 | Ticks T001 and T002, goes back online, then into airplane mode again | Still offline: ticks both, moves "Do not sell until" 5 days later on the event of T002, and corrects the breed of T003 | Server: one event each for T001 and T002, nothing to check yet |
| 16 | Still offline: unticks T001 and corrects the name of T003 | Back online | Worker: nothing to check for T001. T002 asks to check the two "Do not sell until" days, shows both and is held until the later one |
| 17 | Back online | Reads | Owner: Home says that T001 was not undone, because someone else also ticked it. T001 and T002 are not to be sold on both phones. T003 has its new name and its new breed on both, and nothing asks about it |
| 18 | Presses "Use farm version" for T001, then unticks it again | Reads | The event of T001 is gone from both phones and the server, T001 may be sold again, and the task is back in "To do" |

## What is recorded

- A screenshot of each phone at every step with an expected result, in both languages.
- The server's rows after steps 5 and 6 of day 1 and steps 2 to 9 of day 2: the events of the five ewes with their question, the checklist items with the event each is tied to, and the count of care of `public.daily_reminders()`.
- The relay's log of the reply it withheld, and the phone's log around the restart.
- Each line ends as passed, failed or not run. A failure keeps both phones and the database as they are until it is understood.

## What this session does not cover

- Two writers contending for the same row at the same instant. `npm run test:concurrency` does that on this PC, without a phone.
- iOS, and the phones of a real farm.
- A notification that really arrives: its own steps are in [Notifications](NOTIFICATIONS.md#trying-it-on-a-phone), and none of them was done on a phone yet.
- The remaining device checks of the task list: keyboard and large text, sign-out with unsent work, photos and permissions.
