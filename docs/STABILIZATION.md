# Farm Management — offline data integrity review

**Migrations 0012–0047 are on the hosted project, and version 0.8.0 of the app was sent to the owner on 2027-01-02. He had put 0.4.0 on his own phone on the 26th and said that it seems fine; nothing else was tried on a physical phone.** Baseline `08dbd44`; original stabilization through `37e80d1`; release-blocker fixes and tests through `bac037f`; treatment-date follow-up through `6f0d477`; checklist-report follow-up through `094d923`; reported-care follow-up through `a6640ff`; care-decision follow-up through `20fe7fd`; second audit through `51c2a68`; feed no longer in use through `21ac93a`; two people at the same moment through `5584a3c`; many phones for a while through `3645fb4`; the first reading of a farm through `a19d6ad`; the room of words on a small phone in `628ccfb`; what the checks of the washing showed (issues 42 to 44) through `16b752e`, and those of the money (issue 45) through `cb41fe0`, all of them in version 0.4.0. Version 0.3.0 needs migrations 0012–0023 and SQLite v16; version 0.4.0, with the washing and the money, also needs 0024, 0025 and SQLite v18, and version 0.5.0, with the reports, needs nothing more. Version 0.6.0, with what people are told, needs 0026 to 0030 and SQLite v19, version 0.7.0, with the feed in bags and rounds, 0031 and SQLite v20, and version 0.8.0, with what five looks from outside brought, 0032 to 0047 and SQLite v24. The hosted project has 0012–0021 since 2026-12-22, 0022 and 0023 since 2026-12-24, 0024 and 0025 since 2026-12-26, 0026 to 0030 since 2026-12-28, 0031 since 2026-12-29, and 0032 to 0047 since 2027-01-02. **What five looks from outside found in version 0.7.0 is corrected on the server and in version 0.8.0**; what is left is to see it on a phone ([what to look at](#to-be-seen-on-a-phone)). There are no new packages. Version 0.6.0 has the first native part of the project's own: `plugins/missed-reminders`, for Android.

## Version 0.8.0, sent on 2027-01-02

Version 0.8.0 of the app, with the owner's approval. Nothing changed on the hosted project for it: it had migrations 0032 to 0047 since the same night.

- **What it brings.** What five looks from outside found in 0.7.0, in the five parts below: what two people do at once on one farm, what the screens say, the stocks, the reminders and the reports. The phone goes to SQLite v24.
- **The build.** Version 0.8.0 (code 9) was built from `7f13b93` with the `preview` profile, after 2,508 application tests and 1,920 database checks on that very code. What was going to be uploaded was compared with the commit first: the same files, and nothing private. The file that came back has the signature, the permissions, the receivers and the native parts of 0.7.0, and the public key of the project alone.
- **The packages.** The same eight packages of Expo had a small update waiting. The versions that had been tested were kept.
- **An update with a farm on the phone.** The code of 0.7.0 signed in on a server on this computer that has all 47 migrations, noted a feeding and did a task without a connection. The code of 0.8.0 was installed over it: it opened on the farm without signing in again and still had both changes. With a connection both reached the server under the name of their person, and nothing was refused. Then a stock was counted for the first time, with the keyboard open, and the server has it as it was seen.
- **The screens on Android.** The new ones had only been seen in a browser. In a release on the virtual phone 79 screens were opened as the owner, in French, on 360 × 640 with large letters, and 24 as a worker on 360 × 800, who sees no money. Each shows what it should, the longest question can be read down to its buttons, and the app never stopped by itself.
- **The update of the file itself.** On the same virtual phone (Android 17, without a connection) it was installed over the 0.7.0 that was sent. It opened without an error, also after the phone was started again, and kept the language chosen in the old version. Nobody signed in there.
- **Sent.** The same file went through Firebase App Distribution to the owner alone. The reviewer keeps 0.1.0.
- **From the first phone with it on**, the server cannot go back to 0031 any more ([why](#putting-it-there)).
- **Still open.** Everything on a physical phone, and iOS. Beside a mark with words in it, a list breaks a long tag number in the middle of its year on a narrow phone ("#SN-2" and "026-000318"): it can be read, and is not nice. And a change to something that somebody else has removed can go without a word, as in 0.7.0 ([the last but one of these limits](#limits-of-this-part)).

## Deployment of 2027-01-02: what five looks from outside brought

Migrations 0032 to 0047 and the function `send-reminders` on the hosted project, with the owner's approval, before the app that needs them, which was sent some hours later ([version 0.8.0](#version-080-sent-on-2027-01-02)).

- **What it brings.** What the five parts below say of the server. A payment is settled once, whoever takes a press back takes back that one alone, and a birth is held against what is noted of the animal. What waits for the end of the quiet hours is looked at once more, and goes at the hour that its person has by then. A list is made regular once, what was counted stays what was seen, what is owed goes by its days, and one work of a day is there once. What the server tells people goes by it at once. The rest begins with version 0.8.0 of the app, and the versions before go on as they did.
- **Before.** The 23 public tables, the 11 private ones, the functions and the structure were copied to a file on the owner's PC. It said the same as the copy that the sixteen had gone over an hour before ([what was checked](#tried-on-a-copy-of-the-farms-on-2027-01-02)), but for the clock of the scheduler. The function that was there was the one of 0.7.0, file by file.
- **The function** went first. Downloaded again it is the one of the repository, and it refuses whoever has no key or a wrong one.
- **During.** The dry run named the sixteen alone. The tool took 32 seconds. Two readers kept asking the tables that change: 20 answers, none of them missing, the slowest after 4.0 seconds, where 2.8 are usual.
- **After.** Every record is as it was, and the new columns say nothing yet. The structure and who may use it are the same as in the tested database; the one extra function, `rls_auto_enable`, comes with the project. The security advisor has no errors and the same five warnings. The run of each minute went on, the one of the night went through, and none failed. The public types were generated again, with additions alone.
- **Still open.** Everything on a physical phone.

## Four points of that review, tried once more on 2027-01-01

The reviewer tried the six points of the [next section](#six-points-of-that-review-tried-once-more-on-2026-12-31) again. What he had found of them was gone. Beside it he found four cases in which the app still gave away, said or did something wrong: one of UX-39, one of UX-28 and two of UX-17. Each was reproduced with his scripts and with a test of the project that failed, and is corrected where it came from, in both languages. **Its migrations, 0045 to 0047, are on the hosted project since 2027-01-02 ([how it went](#deployment-of-2027-01-02-what-five-looks-from-outside-brought)). The app has it since [version 0.8.0](#version-080-sent-on-2027-01-02)**, which brings SQLite v24 to the phones. The look is the one of before, and there are no new packages.

**Independent verification, 2027-01-02.** All 7 two-phone scenarios, 5 browser checks in each language and 10 earlier regression cases passed. A separate test combined conflicting offline notes with repeated schedule changes, completion and undo in both sync orders. All four findings are closed for the local implementation. Physical-device checks and deployment remain separate release tasks.

| Point | Status | What was seen, and where it came from | What the app does now | Where it is played |
| --- | --- | --- | --- | --- |
| UX-39 | Closed as fixed | In a browser the page for the vet was asked for. While its picture was on the way the person chose the buyer, and under "Buyer report" the page for the vet was printed, with its private note. A browser has no file that waits for a press: it prints as soon as the page is made, and only after that was it asked whether anybody still wanted it. | Each press is one of its own. Once the page is made, once it is laid out, and right before anything is opened, sent, printed, saved or downloaded, the app asks whether the screen still waits for that very press, and reads the same once more as that person may see it by then. If not, nothing leaves the app and nothing of it is left behind. To go to the buyer and back does not bring the first press back. | `given-to-the-browser`, `given-away`, scenario `ux4` |
| UX-28 | Closed as fixed | The next PPR of a sheep was put from December 15 to the 17th. Then somebody entered an old one, of June, whose next day had been December 15 too, and the notification of that day said "Done". It knew the animal, the product and the day, which the two entries have in common: the old one was taken for the one that had asked, and the newer one for the answer. | A notification keeps the very entry of each animal that asked for it. It is done where each of them had that care after that entry, in that turn, and the entry still asks for that day. A day that was moved, an older entry, one that somebody has to check, and every notification from before this say "Notification inactive". | `notice-evidence`, scenario `ux4` |
| UX-17A (schedule) | Closed as fixed | A shelter is cleaned every week, and somebody planned one more cleaning in two days. On another phone it came to be cleaned every two days. From then on one cleaning had two lines and two reminders: whether the work was planned for a day already was looked at as a task was entered, and never again. | As long as the two are for one day they are one. The task stands for it, with its notes, its hour and whoever does it, and says how often the shelter is cleaned. It follows from the two days, on the phone and on the server, whoever changes either of them: when they are two again, both are there. Done on the task or on the page of the shelter it is done once, and one Undo takes all of it back. | `one-work-a-day`, `one-work-told`, scenario `ux4` |
| UX-17B (offline notes) | Closed as fixed | Two people planned one cleaning without a connection. One wrote "do not move the mats", the other one "move the mats". The longer one was left, and nobody heard of the other: the words of the second note were looked for in the first. | Each note stays whole, with whoever wrote it: "Moussa: move the mats · You: do not move the mats". Two are one where they are the same text, and never because one is a part of the other. The form shows them apart and asks to settle them. Where they are too long for one task the second one is refused, and both are shown. | `notes-of-each`, scenario `ux4` |

| What was checked                                |                   Before this part |             Now |
| ----------------------------------------------- | ---------------------------------: | --------------: |
| The 7 new cases of the reviewer                 |                       5 went wrong |       none does |
| His check in a browser, in each language        |                      2 of 5 passed |          5 of 5 |
| His 10 cases of before                          |                  as they should be |        the same |
| Rules of the server (`npm run test:db`)         |                       1,824 passed |    1,920 passed |
| The app (`npm run test:local`)                  |     2,336 passed, 2 failed (below) |    2,508 passed |
| Two people at once (`npm run test:concurrency`) |                     154 situations |  159 situations |
| Many phones (`npm run test:many-phones`)        |                    passed, 22 runs | passed, 19 runs |
| His earlier 29 scenarios                        | 28, and FM-10 with a counted stock |        the same |
| The screens, in a browser                       |                       8,548 checks |    8,888 checks |
| TypeScript, lint with no warnings, formatting   |                             passed |          passed |

The browser goes through the four in a scenario of its own, `ux4`, as the owner and as a worker, in English and in French, with a second phone that speaks the other language and the real migrations. What it is given to print is caught on its way, and read. 43 rules of this part were broken one at a time in a copy, on the phone and on the server: a test notices each of them, five of them since a test was added or looks closer.

**Not tried**: anything on a physical phone ([what to look at there](#to-be-seen-on-a-phone)), a push through Expo, Google and Apple, the phone's own windows for a file, and iOS.

### What is new in the data with it

- **What asked for a notification** (`asked_by`, 0045): of each of its animals the entry whose next day it was, or the matings a lambing was expected of. The server writes it as it tells somebody, and keeps what was told once. Nothing is guessed for the notifications that are there.
- **Where a cleaning or a service stands** (0046) goes by its records, and by what was planned for the day on which it is due: `private.turn_of` on the server and [`planned-work.ts`](../src/features/farm/upkeep/planned-work.ts) on the phone. The tests compare the two on farms that are made at random. Nothing says that a task and an entry are one: no row has to be put right when a day changes.
- **One work is two rows once it is done**: the task, and a record of that day, under the id of the press. By it they go together, also when they are taken back.
- **Whoever had not heard of the plan.** Somebody cleans the shelter, and their phone does not know that it was planned. Or somebody plans it, and has not heard that it is done. No phone can end the task then: the farm does it by that record, whichever of the two arrives first, with the name of whoever did it. A plan says for that up to which day its person knew of the work (`planned_after`): what is planned once more after it was done is to do. Taken back, the task is to do again, unless somebody else did it too.
- **The notes of a planned work** (`notes_by`, 0047), one by one: whole, with whoever wrote each, and with the plans that it is of. By these a note that is sent again is known, also once somebody has rewritten them. The text beside the task is all of them, one under the other, for the apps of before.
- **The phone** goes to SQLite v24, with the same columns. What waits on it goes over as it was said.

### Put right beside it

- **An animal that was counted twice.** Where two entries of one card asked for the same day, and the later one was still to check, the reminder said that two animals were due. Version 0.7.0 has this fault.
- **A press that is taken back and said once more** without a connection brought the task back and left the record of the cleaning away. It was in no version of the app.
- **The notes of two tasks that one record ended** stood on the page of the shelter in the order in which they came to that phone, and could be the other way round on the next one. The test with many phones noticed it. It was in no version of the app either.

### Tests that went by the clock

Two of the six checks of [`tapped.test.mjs`](../src/features/notifications/tapped.test.mjs) failed from the morning of January 1, 2027 on, with nothing changed in the app. Its task "Milk the goats" has a reminder of that very moment and was entered by the clock of the computer, and the server reminds nobody of a task that was entered after its moment. The task of the test is entered on the day before now. The rule of the server and what the checks expect are as they were.

All tests were run once more with every clock ahead, by 40 days, 400 and, for the rules of the server, 1,000. Two more of this kind were waiting. [`pull.test.mjs`](../src/lib/sync/pull.test.mjs) entered a treatment of today that holds an animal back until January 5, 2027, which no server takes from January 6 on. And [`migrations.test.mjs`](../supabase/tests/migrations.test.mjs) looked for the care of the last hundred days, where two are of December 2026: that would have failed from March 28 on. The treatment has a day of its own now, and the other one leaves out the very event that it means.

The tests of what leaves the app gave it 90 thousandths of a second to begin, and one of them failed on a busy computer. They wait until it has begun, and what they expect is the same.

### Limits of this part

- **Two apps on one farm.** Version 0.7.0 knows nothing of an entry and its task being one: it shows both lines and both reminders of its own. Whatever it does of either counts for both on the farm and on the new phones. Its line of the entry stays due there after the task alone was done, until somebody notes the cleaning. It has the notes of several people as one text, without their names, and what it writes there takes the place of all of them.
- **Who ends a plan without having seen it** has not read what was written on it. The line under Done says who did it and what was planned, and whoever planned it can open it again.
- **What is no turn of its own.** A cleaning that is noted nearer to the time before than to the next one ends nothing that was planned. A repair that somebody planned and the fault of that tool stay two lines, and so does a service of a tool that never comes back by itself.
- **What was added to a record since**, a note or a cost, was said of work that was done: that record stays when the task is opened again.
- **Around midnight** the server takes the day on which a task was done from where the person is who did it, and another phone from where it is itself. They can be one day apart until the cleaning is noted again.
- **Something that was changed here and removed by somebody else**, as before this part: the phone asks about it where it had tried to send the change by then. Where it had not, the farm takes the change on the entry that is removed, and it goes from the phone without a word.
- **From before.** Of the notifications that are there nobody can tell which entry asked, and they are only said to be over. Notes that stand on one task already are one text, and nobody knows whose.

### Files of this part

- **The server.** New: `supabase/migrations/0045_told_by_what.sql`, `0046_one_work_a_day.sql` and `0047_each_note_stays.sql`. Longer: `supabase/tests/way-back-to-0031.sql`. The sender is the one of the part before.
- **The phone and the sync**: `src/lib/db/schema.ts`; `src/lib/sync/planned.ts`, `merge.ts`, `rows.ts` and `tables.ts`.
- **The reports**: `src/features/farm/reports/use-reports.ts`, `src/lib/files/made-files.ts` and `src/lib/navigation.ts`.
- **The notifications**: `notice-outcomes.ts`, `notification-records.ts`, `reminder-items.ts` and `things-to-tell.ts` in `src/features/notifications`.
- **The cleaning and the equipment**: `planned-work.ts` (new), `upkeep-records.ts`, `cleaning-records.ts`, `upkeep-rows.tsx` and `upkeep-item-screen.tsx` in `src/features/farm/upkeep`.
- **The tasks**: `finish-task.ts` and `separate-notes.tsx` (new), `task-records.ts`, `task-words.ts`, `tasks-screen.tsx`, `task-form-screen.tsx`, `schedule-again-screen.tsx` and `done-list.tsx` in `src/features/tasks`. The words in both languages: `src/lib/i18n`.
- **The tests**, new: `given-to-the-browser` with the screens of the reports in `testing/report-screens.mjs`, `one-work-a-day`, `notes-of-each` and `one-work-told`. Longer: `notice-evidence`, `reminder-rules`, `own-notifications`, `given-away`, `tapped`, `telling`, `local-database`, `pull`, `migrations`, `upgrade`, `concurrency` and `many-phones`.

### Tests of this part that say something else now

No expectation of what the app does was changed, and no test was taken out. Some know more than before:

- What a phone and the server would tell somebody is compared with the entry of each animal that asks.
- The daily summary of the apps of before counts a cleaning and a service that are planned as what they are, and the test adds them up so.
- The test with many phones looked for a note among the words of a task. It looks for the whole note now, and people write opposite ones. It compares the page of each tool, place and supply between the phones too. And it knows that the farm puts a feeding away once everybody who noted it took that back, each without having heard of the others.

## Six points of that review, tried once more on 2026-12-31

The reviewer went over the 42 points again, as the [next section](#after-the-review-of-the-screens-on-2026-12-30) left them. 36 held. For six he found a case in which the app still said something wrong. Each was reproduced as he describes it, with his script and with a test of the project that failed, and is corrected where it came from, in both languages. They were tried once more on 2027-01-01, and [four cases beside them](#four-points-of-that-review-tried-once-more-on-2027-01-01) are corrected since. **Its migrations, 0041 to 0044, are on the hosted project since 2027-01-02 ([how it went](#deployment-of-2027-01-02-what-five-looks-from-outside-brought)). The app has it since [version 0.8.0](#version-080-sent-on-2027-01-02)**, which brings SQLite v23 to the phones, and v24 with it. The look is the one of before, and there are no new packages.

| Point | What was seen, and where it came from | What the app does now | Where it is played |
| --- | --- | --- | --- |
| UX-19 | 40 kg were counted on the 15th. Use of the 14th that arrived later, or was noted later, made that count 0 kg in the history, and the farm was told to buy. A count was kept as what the stock had started with, by the use that its phone knew of, and read by the use that is known now. | What somebody saw is kept as they saw it, with its moment in the day. What is left is the last count, and what came in and was used after it: by when it happened, and not by when it arrived. For the very day of a count the form asks "Before or after the count?". What nobody can place changes nothing, alarms nobody, and is asked about on the card. A stock can be counted again at any time. | `count-stands`, `stock-counts`, `upgrade`, scenario `ux6` |
| UX-08 | The vaccine of a task was changed between two ticks, and both cards counted as having it. Once the first sheep was sold, nothing said otherwise any more. Whatever a tick had written counted, and the comparison looked at the animals of the flock alone. | A care counts where it is the one that the task asks for, for each animal of the list, also one that has left since. "Care recorded for 1 of 2 animals", and under the other one "Its card has another care: PPR. Open it to check." Nobody is told to give anything again. | `care-progress`, scenario `ux6` |
| UX-28 | The day of one sheep was moved, another one got the same vaccine, and what had been said of the first one was called "Done". The last care of that product in the whole farm was taken for the answer: a notification did not keep for whom it was. | A notification keeps its animals. It is done where each of them has had that very care since, asked for on that very day, and else "Notification inactive". Of the ones from before nobody can tell, and that is what they say. | `notice-evidence`, scenario `ux6` |
| UX-33 | 20,000 F for the 1st and 50,000 F for the 14th were "Overdue since Dec 1: 70,000 FCFA". The whole stood beside the first of its days. | "Total overdue: 70,000 FCFA · Oldest due date: Dec 1", in Finance, on the page of what is owed, behind the bell and in the pushes. Of one day the words are those of before. | `what-is-due`, `sending`, scenario `ux6` |
| UX-17 | A cleaning that was planned for one more day in English was planned once more in French, and the shelter was to clean twice. The app knew it by its title. | Such a task knows which entry it is of, and which work of it. With its day, that is what it is, in any language. Two phones give it one id, the farm keeps one for a day, and what both noted beside it stands on it. "Schedule again" shows the one that is there. | `planned-once`, scenario `ux6` |
| UX-39 | A page for the vet was made, the sheep was removed on another phone, and the file could still be sent. With no report left there was nothing to hold it against. | The file goes as soon as its report is gone, is being read or says something else, and is not kept when that happens while it is made. Right before it is opened, sent, printed or saved the same is read once more, with what that person may see by then. | `given-away`, scenario `ux6` |

| What was checked                                |                           Before this part |                  Now |
| ----------------------------------------------- | -----------------------------------------: | -------------------: |
| The 10 cases of the reviewer                    |                         6 findings, 4 held | 10 as they should be |
| Rules of the server (`npm run test:db`)         |                               1,733 passed |         1,824 passed |
| The app (`npm run test:local`)                  |                               2,171 passed |         2,338 passed |
| Two people at once (`npm run test:concurrency`) |                             141 situations |       154 situations |
| Many phones (`npm run test:many-phones`)        |                            passed, 16 runs |      passed, 22 runs |
| His earlier 29 scenarios                        | 28, and FM-10 with a counted stock (below) |             the same |
| The screens, in a browser                       |                               8,216 checks |         8,548 checks |
| TypeScript, lint with no warnings, formatting   |                                     passed |               passed |

The browser goes through every screen as before, and through each of the six in a scenario of its own, `ux6`, with a second phone and the real migrations, at the usual width and at 320. For the reports it is given an app whose files stay on the page as they do on a phone. 40 rules of this part were broken one at a time in a copy, on the phone, on the server and in the sender: a test notices each of them, five of them since a test was added for it.

**Not tried**: anything on a physical phone ([what to look at there](#to-be-seen-on-a-phone)), a push through Expo, Google and Apple, the phone's own window for sending a file, and iOS.

### What is new in the data with it

- **What somebody saw** (`on_hand`, 0041) is a column of its own, of a count alone. Nothing that is noted afterwards changes it. The quantity of a count, and `counted_after`, are for the apps of before: the server works both out from what it has as the count arrives.
- **Where in its day** something belongs (`happened_at`, 0041), from the phone that noted it. Of two that know of each other the later one is after the other also when a clock runs ahead. Empty where nobody knows. A count without it is of the end of its day.
- **What is left** is worked out by `private.stock_left` on the server and by [`stock-counts.ts`](../src/features/farm/feed/stock-counts.ts) on the phone, for the feed and the supplies alike. The tests compare the two on farms that are made at random, and the test with many phones adds the rows up a third time.
- **The counts from before.** Where nothing is known to have been used on the days before one, what was seen is what it says, and it is kept so. Where something is, nobody can tell any more whether the phone that counted knew of it. Such a count says "quantity to confirm", nothing is said to be left, nobody is alarmed, and the app asks to count once more. Nothing is guessed, and every row stays.
- **For which animals somebody was told** (`animals`, 0042), of a care and of the lambings of a day. No push says more than before.
- **How many days what is late was for** (`lateDays`, 0043) goes to the sender with the amounts. As before, no amount is written down. Where a server does not say that number, the sender speaks as of several days, which is right of one as well. A server of before 0040 gives one amount and one day: of that the sender says only what is owed in all.
- **What a task was planned from** (`planned_item_id` and `planned_act`, 0044), and **which plan it is** (`plan_id`): by the last one a phone sees whether the task that the farm has is the one that it sent, also when it never had an answer. The farm keeps one task to do for an entry, a work and a day, whatever an app says. The second one is put away, and its notes go to the first. One that says more, an hour or a person, is refused, and whoever planned it decides.
- **The phone** goes to SQLite v23, with the same columns. What waits on it goes over as it was meant: a count that waits says what was seen, and a use of the day itself has the moment at which it was noted.

### Put right beside it

- **"1er déc."** The first of a month had no "er" in French, on the screens and in the pushes. Version 0.7.0 has this fault.
- **A plan that a lost answer took away.** Found by the test with many phones while UX-17 was corrected, and never in a version of the app: a phone that had sent its plan without hearing back found the plan of somebody else in its place, changed since, and took it for its own. Its note was gone without a word. Each plan has an id of its own for that.
- **Amounts that came late behind the bell.** Where the word on a payment was all that a sync brought, its line said the day alone, until something else of the farm changed. It has its amounts from the start. This was in no version of the app either: the browser found it as UX-33 was checked.
- **A form that was open as the farm answered.** The farm writes a moment otherwise than the phone that noted it, and the form that corrects an entry compared the two letter by letter. Whoever moved the day of a feeding, or said that it was before the count, while the sync was bringing its answer was told that somebody else had changed it. It came with the moment that UX-19 gives an entry, in no version of the app, and the browser found it too. The same moment is the same one now, however it is written, and what somebody else has really changed is still not written over.

### Limits of this part

- **Two apps on one farm.** Version 0.7.0 goes on taking a count for what the stock had started with. When older use comes late it still shows too little there, until it is updated. It gives a feeding no moment: one that it notes on the very day of a count stands "to check" on the new phones, and changes nothing until somebody says. A cleaning that somebody types as a task has no entry, there and here, and can stand beside one that was planned from it.
- **What is noted long after it happened.** A phone that has not heard of a count of noon cannot ask about it. A feeding of the morning that is noted there in the evening counts as of the evening, and is taken off what was counted. Whoever sees that opens the entry and says that it was before the count.
- **Clocks and days.** For something of an app of before the moment is only taken where its day is the same in universal time: near midnight, far to the east or the west, somebody may be asked. Two phones that have not heard of each other are told apart by their own clocks: where one is some minutes wrong, what was noted in these minutes can be on the wrong side of a count, until somebody corrects its entry.
- **What was planned before** has its title alone. Nobody takes two of them for one because they are called the same.
- **One thing twice for a moment.** Somebody takes back that they did a planned work, after it was planned for that day once more. Both are on that phone until its next sync, which leaves one.
- **The three people of the [next part](#limits)** who convert, begin and remove one list are as they were: this part does not touch that.

### Files of this part

- **The server.** New: `supabase/migrations/0041_counted_stays_counted.sql`, `0042_told_for_whom.sql`, `0043_late_in_all.sql` and `0044_planned_once.sql`. Longer: `supabase/tests/way-back-to-0031.sql`. The sender: `supabase/functions/send-reminders/words.ts`.
- **The phone and the sync**: `src/lib/db/schema.ts` and `shared-ids.ts`; `src/lib/sync/planned.ts` (new), `tables.ts`, `merge.ts`, `rows.ts`, `push.ts`, `local-changes.ts` and `following.ts`.
- **The stocks**: `stock-counts.ts` and `beside-the-count.tsx` (new), `feed-records.ts`, `feed-rounds.ts`, the forms, the history and the cards in `src/features/farm/feed`; `upkeep-records.ts`, `upkeep-words.ts` and the pages of a supply in `src/features/farm/upkeep`.
- **The tasks**: `task-records.ts`, `use-tasks.ts`, `task-batch-screen.tsx`, `schedule-again-screen.tsx`, `task-form-screen.tsx`, `tasks-screen.tsx` and `done-list.tsx` in `src/features/tasks`.
- **The notifications**: `notice-outcomes.ts`, `notification-records.ts`, `notification-words.ts`, `reminder-items.ts` and `notices-context.tsx` in `src/features/notifications`.
- **The money**: `finance-records.ts`, `finance-words.ts`, `balance-lines.tsx`, `finance-screen.tsx` and `owed-screen.tsx` in `src/features/farm/finance`.
- **The reports**: `report-source.ts` (new), `use-reports.ts`, `ready-file.tsx`, `report-frame.tsx` and the three screens in `src/features/farm/reports`, and `src/lib/files/made-files.ts`.
- **The words and the dates**, in both languages: `src/lib/i18n`.
- **The tests**, new: `count-stands` and `stock-counts` in `src/features/farm/feed`, `notice-evidence` in `src/features/notifications`, `planned-once` in `src/features/tasks`, `given-away` in `src/features/farm/reports`, which goes through the real screens in Node (`src/lib/ui/testing/screens-in-node.mjs`). Longer: `migrations`, `upgrade`, `concurrency`, `many-phones` and the tests of each part.

### Tests of this part that say something else now

Each says what the review asks for in place of what the app did. No other expectation was changed, and no test was taken out.

- Two cards of which one has another vaccine counted as two with the care of the task. They are one of two.
- What a buyer is late with on several days stood beside the first of them. It is said in all, with the oldest day apart from it. With a server of before 0040, which gives one amount and one day, the push says what is owed in all and leaves the day out.
- The first of a month reads "1er" in French, in four places.
- A count says what was seen in a column of its own. The two that are for the apps of before are worked out by the farm: the tests ask them of it and no longer of the phone.
- What a phone and the server list to be seen to is compared with the animals as well.
- The test with many phones works out each stock from its last count, by itself, beside the phone and the server. Two people who plan one work have one task: it may have another id than on the phone that planned it, the words of whoever was first, and the notes of both.

## After the review of the screens, on 2026-12-30

The same reviewer went through what the screens say, at `90476fe`: where a button looks like something that is done already, where a number is of something else than its title, and where the app says more than it knows. 42 points came out of it (UX-01 to UX-42), each with a check of its own. All of them are in the repository, in both languages, with tests that fail on the app of before where it is a matter of logic. He tried them once more: 36 held, and [six are corrected since](#six-points-of-that-review-tried-once-more-on-2026-12-31), with what the table says of them. **Its migrations, 0039 and 0040, and the function `send-reminders` that goes with them are on the hosted project since 2027-01-02 ([how it went](#deployment-of-2027-01-02-what-five-looks-from-outside-brought)). The app has it since [version 0.8.0](#version-080-sent-on-2027-01-02)**, which brings SQLite v22 to the phones, and the later steps with it. The look is the one of before, and there are no new packages.

| Point | What the app does now | Where it is played |
| --- | --- | --- |
| UX-01 | The way in of the + button is green and says "Report an emergency · Choose a sheep". The list of the sheep says that nothing was sent yet. Only the save of the form reports anything. | `ux42-animals` (emergencies) |
| UX-02 | "Close emergency" asks first, wherever it is pressed: which animal, what is wrong with it, since when, that the alert closes for the whole farm and that the report stays. It closes that one, once. If somebody else closed it meanwhile, the question says so. | `cannot-wait`, `ux42-animals` (emergencies) |
| UX-03 | An animal of the flock has "Record a sale or death". One that has left has its sale or its death there, with the day. | `ux42-animals` (sale), `animals` |
| UX-04 | A button says what it notes: "Log today's wash", "Log today's cleaning", "Mark done", "Mark the 2 remaining sheep as washed". What was done today stands there with its day, in place of the button. | `upkeep-records`, `ux42-animals` (entries), `washing` |
| UX-05 | "Report a fault", "Record a repair", "Log usage", "Log a purchase". What was done is said by the history alone, and a fault stays until its repair is saved. | `ux42-stock` (forms), `upkeep`, `supplies` |
| UX-06 | "No fault reported", in grey, for a tool that nobody complained of. | `ux42-stock` (forms), `upkeep` |
| UX-07 | The health line of an animal has an open emergency first, then what there is to review, then the next day of a care, and else "No reminder scheduled". It never says of a whole animal that it is up to date. | `ux42-animals` (emergencies) |
| UX-08 | "Care recorded for 1 of 2 animals" counts the care that is on the cards, and not the ticks. What waits to be sent, what the farm refused, what is to review and what is missing are each named. | `care-progress`, `tasks`, `other-day` |
| UX-09 | To open the part of the health cards changes nothing. A switch of its own says what each tick does: "On: each tick records care", "Off: update the task only". | `ux42-animals` (cards) |
| UX-10 | "Sale restricted through Jan 5, 2027, inclusive", everywhere in the same words. The day of a sale is held against every care that was given before it. One inside a restriction is asked about before it is saved, and can be recorded when it has taken place. | `leaving`, `ux42-animals` (sale), `refusals` |
| UX-11 | Only what somebody has confirmed counts as pregnant. The ewes that were only mated stand beside it, with a lambing that is possible. The group of the rations keeps its members and is called "Mated or pregnant", with how many of each. | `mating-or-pregnancy`, `ux42-animals` (breeding), `rounds` |
| UX-12 | A birth without a mating says, before it is saved, that the day of the mating is worked out. The farm keeps that with it: "Mating date estimated from birth". | `mating-or-pregnancy`, `upgrade`, `ux42-animals` (breeding) |
| UX-13 | The lambing goes by the day that was chosen: the days left, the bar, what is due and the reminders. After it: "Expected date passed · No birth recorded". | `breeding-records`, `ux42-animals` (breeding) |
| UX-14 | The filter is called "In the flock". A list without an animal says why: nothing that matches, all of them sold or dead, a farm that is not whole yet. Only a farm that was read whole and has none is asked for its first one. | `sheep-records`, `animals`, `breeding` |
| UX-15 | "Save and choose next animal" goes back to the list, with the weight that was saved and nothing chosen. | `ux42-animals` (weighing) |
| UX-16 | One rule for the days on Home, among the tasks, on their tabs and in their numbers: late, today, the next 7 days, and later from the eighth day on. They change at midnight, also with the app open. | `what-was-done`, `ux42-animals` (days, midnight) |
| UX-17 | "To do again" was three things, and they have three names. "Reopen task" is for a task. "Schedule again" takes nothing back. "Undo entries…" names each entry with who noted it, when and in which words, and has only the person's own chosen. | `what-was-done`, `ux42-animals` (entries) |
| UX-18 | "30 days", "90 days", "180 days" and "365 days", which is what the app counts. | `upkeep-records`, `upkeep`, `washing` |
| UX-19 | A stock that nobody has counted says "Stock not entered", in grey, and asks for its opening stock. Nobody is warned, told to buy or alerted. A count is no purchase, and can be nothing. | `first-count`, `ux42-stock` (unknown) |
| UX-20 | What the opening stock cost is not saved without a quantity: the form says so, and keeps both. With both it says that it is a purchase, and makes one. | `first-count`, `ux42-stock` (cost) |
| UX-21 | The form of a feeding speaks of the day that is chosen in it, in everything it says. | `feed-rounds`, `ux42-stock` (past) |
| UX-22 | For another day than today it asks how many ate, with the flock of today as a reference only. The total it shows is the one that is taken off, and it is not worked out again later. | `feed-amounts`, `ux42-stock` (past) |
| UX-23 | "Warn at 7 days or fewer". The days left are said to be estimates. With less than one day: "Estimated under one day left", "Order today". | `feed-records`, `ux42-stock` (days) |
| UX-24 | "Today's feeding log", with how many entries it has. Only a round can be given whole. | `feed`, `ux42-stock` (days) |
| UX-25 | An alert is requested, and never said to have arrived. The forms, the button, the message after it and the line of what is urgent say what is known at that moment: off, on, "Alert not sent" without a connection, and nobody else in the farm to alert. | `alerts`, `ux42-animals` (emergencies), `planned` |
| UX-26 | The quiet hours of the app stand apart from the sound of the phone, with their hours and whether what is urgent is held too. Nothing is promised of what rings. | `notice-status`, `notices` |
| UX-27 | A subject that is off says what is still told of it. | `notice-status`, `notices` |
| UX-28 | "Notification inactive · Task still open". "Done" is only said of what the farm knows to be done. | `notice-status`, `bell` |
| UX-29 | Under a subject, or among the important ones, the button says how many it reads: "Mark these 3 as read". "Mark all as read" is of all of them. Each line has "Mark as read" and "Hide". | `notice-status`, `ux42-money` (notices), `bell` |
| UX-30 | To take a sale back is asked about in other words than a death that was noted by mistake. The owner reads what becomes of the price and of what was paid, a worker reads of no money. | `leaving`, `ux42-money` (reverse) |
| UX-31 | "The sale changed. Your edits weren't saved." A payment is named only where one was noted since, and what was typed stays beside what the farm has. | `leaving`, `shared-money`, `stabilized` |
| UX-32 | A sale without a day that was agreed on is never due or late. A month after it: "Suggested follow-up · No due date agreed". | `what-is-due`, `ux42-money` (owed) |
| UX-33 | "Due today: 20,000 FCFA · Total outstanding: 70,000 FCFA": what is late, due today, due later and without a day are apart, in Finance, behind the bell, in the summaries and in the pushes. | `what-is-due`, `as-it-is-now`, `ux42-money` (owed) |
| UX-34 | "Net cash flow" is what came in less what went out. "Estimated animal margin" is the whole price less the direct costs, with what is still owed, what is missing, and that feed is not in it. | `finance-records`, `ux42-money` (margin) |
| UX-35 | What happened in a month stands apart from what is so on the day it is looked at, which is written over it: on the screens, in the PDF and on the sheets. | `reports`, scenario `reports` |
| UX-36 | Every total says what it is of: "Whole farm" or "Sheep only". Under one species Finance says that what is for the whole farm is left out. | `finance-records`, `ux42-money` (scope) |
| UX-37 | The choice of the income or the expenses goes back to all of them where none is left of that kind. | `ux42-money` (scope) |
| UX-38 | "No financial entries linked to an animal", and what makes one appear there. | `ux42-money` (scope) |
| UX-39 | "Buyer report" or "Vet report" stands over the page, the buyer's first. The app says what each holds, that notes are free text and are to be read before the page is given away, and makes it anew for another reader, animal or language. | `reports`, scenario `reports` |
| UX-40 | Only the steps that are required count. To invite a worker is offered beside them. "Hide setup tips" hides them, and "Show setup tips" brings them back. | `setup-steps`, `ux42-money` (setup), `shell` |
| UX-41 | "We couldn't check your farms right now" with "Try again", unless the phone is known to be without a connection. Nobody is led to create a farm that they may have already. | `farm-records`, `request-tools`, `ux42-money` (farms) |
| UX-42 | "Keep on this phone for later" puts a question off. It is then "Not applied", says where to look at it again, and the farm keeps what it has. To use it and to discard it are two other buttons. | `put-off`, `ux42-money` (later) |

| What was checked                                |         At `a6c55df` |                                        Now |
| ----------------------------------------------- | -------------------: | -----------------------------------------: |
| Rules of the server (`npm run test:db`)         |         1,681 passed |                               1,733 passed |
| The app (`npm run test:local`)                  |         2,018 passed |                               2,171 passed |
| Two people at once (`npm run test:concurrency`) |       137 situations |                             141 situations |
| Many phones (`npm run test:many-phones`)        |      passed, 12 runs |                            passed, 16 runs |
| The 19 and the 10 scenarios of the reviewer     | 29 as they should be | 28, and FM-10 with a counted stock (below) |
| The screens, in a browser                       |         7,042 checks |                               8,216 checks |
| TypeScript, lint with no warnings, formatting   |               passed |                                     passed |

The browser goes through every screen as the owner and as a worker, in English and in French, on the usual size, on a phone 320 wide and with large letters. Three of its scenarios are new, `ux42-animals`, `ux42-stock` and `ux42-money`: they play the checks of the review as they are worded there, with a second phone and the real migrations. **Not tried**: anything on a physical phone ([what to look at there](#to-be-seen-on-a-phone)), a push through Expo, Google and Apple, and iOS.

### What is new in the data

- **The day of a mating** (`mated_on_estimated`, 0039) says whether it was worked out from a birth. A day that a person types, or corrects, is theirs, also when it is the same one.
- **What came into a stock** (`counted_after`, 0039) says whether it was counted there and not bought. What somebody saw of it has a column of its own [since 0041](#what-is-new-in-the-data-with-it). The first count has an id that every phone works out from the feed or the supply: two people who both count have counted once, and one that differs is asked about. Taken back and counted anew, it is of whoever did that. Only a count can be nothing.
- **What there is to see to** (0039) leaves out a stock that nobody has counted or bought, and says of a lambing how many of its ewes were only mated. The phone and the server are compared on farms that are made at random.
- **What a buyer owes** (0040) goes to the sender by its days: late, today, next, without a day, and all of it. `private.money_owed` asks for the day of whoever reads it. As before the amounts are looked up as a message goes, for an owner who wants them, and are written down nowhere.
- **The phone** goes to SQLite v22, with the same two columns. What waits to be sent on a phone goes over it as it is.

All the rest is worked out from what was there. No row of a farm is changed, and nothing is guessed of the rows of before.

### Put right beside it

- **What was refused was said twice.** For a moment Home said only that something was refused, then what it was and where. A press in that moment did nothing. It is said once now, when all of it is read. Version 0.7.0 has this fault.
- **A word that was broken in two.** In French on a narrow phone the choice over the notifications showed "Importante" and an "s" under it. A choice among a few gives each word its room now. Version 0.7.0 has this fault too.
- **An Undo that the next one covered.** Somebody with two phones can have said on both of them that one task is done. When they took both back on one phone, before the first of the two had been sent, the farm heard the last one alone, and the task went on being theirs. The phone names both now and asks until neither is there. No screen leads to this, as each Undo there is of one press: the test with many phones found it, and version 0.7.0 has it as well.

### Putting it there

This is for all that the five reviews of 0.7.0 brought. Steps 1 to 5 were done on 2027-01-02 with the owner's word ([how it went](#deployment-of-2027-01-02-what-five-looks-from-outside-brought)), after the sixteen migrations had gone over a copy of the farms ([what was checked](#tried-on-a-copy-of-the-farms-on-2027-01-02)). Step 6 was done the same day, with his word too: [version 0.8.0](#version-080-sent-on-2027-01-02).

1. **A copy of the data**, as before each migration, and the sixteen migrations over that copy first. Over the one of 2027-01-02 they went without a change to any row, and a new one was made right before the update.
2. **What a farm has already that contradicts itself.** [`contradictions-preflight.sql`](../supabase/tests/contradictions-preflight.sql) on the copy lists it, and only reads. The migrations change nothing of it: the owner decides. Of the copy of 2027-01-02 it lists nothing.
3. **The function** `send-reminders`, of which one file changed (`words.ts`). It goes first: it works with the server as it is, while the one of before says of a payment that is due today all that the buyer owes, as soon as 0040 is there, and puts what is late of several days beside the first of them.
4. **Migrations 0032 to 0047** on the hosted project, after a dry run that names these sixteen alone. They add columns, triggers and functions. No row goes, and none says less than before: 0041 fills its two new columns in the counts that are there, and what an app of before counted and gave a cost to since is a purchase from then on. 0045 to 0047 leave every row as it is. Versions 0.5.0 to 0.7.0 go on as they did.
5. `npm run db:types`, the security advisor, and `notification_health()` after a few minutes.
6. **The app**, under a new number. Not before step 4: it asks for the new columns, and could not sync without them. To the owner alone first.

**The way back.**

- **As long as no phone has the new app**, [`way-back-to-0031.sql`](../supabase/tests/way-back-to-0031.sql) makes the database what 0031 left, and `supabase migration repair --status reverted 0032 0033 0034 0035 0036 0037 0038 0039 0040 0041 0042 0043 0044 0045 0046 0047` says so to the tool. The tests run it on a farm that has used all sixteen: the columns, the rules, the triggers, the functions and who may use them are those of a database that never had them. No row changes, but for one kind that the server of before has no word for: a stock that was counted as nothing. That count goes, and the stock is one of which nothing was noted. The sixteen go over it again after that.
- **Once a phone has the new app** the columns and the functions stay. The rule on the births can be taken off alone (`drop trigger born_first on` each of its six tables), and so can that on what a task becomes (`drop trigger takes_the_place on public.upkeep_items`) and that on what is planned for a day (`drop trigger to_do_once on public.farm_tasks`, with the index `farm_tasks_planned_once`). Without `end_plan` and `end_plan_or_not` on `public.upkeep_records` and `was_done` and `not_done` on `public.farm_tasks`, a task that was done by somebody who had not heard of it stays to do until somebody says so. What people are told can go back to the daily summary ([how](NOTIFICATIONS.md#the-way-back)).
- **The function** of before is in Git (`d44d398`), and goes back with the database.
- **The app**: a phone only takes 0.7.0 again once the new one was removed from it. The farm comes back from the server, but what was not sent goes with the app: sync first.

### Tried on a copy of the farms, on 2027-01-02

With the owner's word the hosted project was read, and nothing was written there. The copy went into a PostgreSQL of this computer with the version of the hosted one (17.12), its 31 migrations and its structure. Nothing could leave it: the accounts were ids alone, each phone had a made-up token, the scheduler was off, and the address and the key of the sender were not there. It was removed afterwards.

| What was checked | What was found |
| --- | --- |
| Every row, after each of the sixteen | As it was. The new columns are there, and empty |
| What contradicts itself | Nothing, before and after |
| What each farm is reminded of, and what goes out in the next minutes and on the next two mornings | The same before, after, and after each of the sixteen |
| What the sender writes, the one of 0.7.0 and the new one | The same, before the migrations and after them |
| The structure, the rules and the functions after 0047 | Those of the database that the tests use |
| Version 0.7.0 on a phone of each person | It goes on after each of the sixteen, also if the update stops half way: nothing is refused, and the phone has what the farm has |
| That phone with the new app, and a new phone | What the farm has, the same reminders and the same left of each stock |
| Each row, saved once more by its owner | None is refused |
| A day of work on each farm, with 0.7.0 on one phone and the new app on the other | Both phones and the farm have the same, and nothing waits or is refused |
| The way back, and forward again | The rows, the structure and the functions of today, and then the same as the first time |
| The time | A few seconds for all sixteen. On the hosted project the way to it takes longer: five of them took 44 seconds on 2026-12-28 |

**What it cannot say.** Some kinds of rows are not on these farms yet: payments, matings, washings and rounds, and nobody could count a stock before. What the migrations do with those is played on made-up farms alone (`migrations`, `upgrade`).

### To be seen on a phone

Nothing of this was on a physical phone yet. With version 0.8.0 on two phones, the owner's and a worker's, and a farm to try it on:

1. **The update.** On 0.7.0, note a feeding and do a task without a connection. Install 0.8.0 over it: the farm opens as it was, and both are sent with the connection.
2. **An emergency.** Open the + button, "Report an emergency", pick a sheep and go back: nothing is on her page, and the other phone stays silent. Then report one: the button says "Save and request alert", and the other phone rings within a minute or so. In flight mode the button says "Save on this phone", and the line on Home "Alert not sent", until the phone is online again. "Close emergency" asks first, and Cancel leaves it open.
3. **The sound.** Farm, Settings, Notifications: the quiet hours with "Let urgent alerts through" on and off, the sound off, and the phone on Do Not Disturb. The page promises nothing: what really rings is seen here alone.
4. **A sale during a restriction.** Give a treatment with a last day, and record a sale of that day, then of the day after. The first is asked about, the second is not.
5. **Two people, one cleaning.** Each notes the same cleaning on one day. Under Done, "Undo entries…" names both, with one's own chosen, and only that one goes. Then, one phone in English and the other in French, both in flight mode: each plans it once more for the same day with "Schedule again", one with the note "Do not move the mats" and the other with "Move the mats". Online again there is one task, with both notes and both names. Then plan it for the day after tomorrow on one phone, and have it come back every two days on the other: one line on both, and one in the next summary.
6. **A stock that nobody has counted.** Add a feed without a quantity: no warning and no push. Enter its opening stock, then give all of it: now it is out, and the other phone is told. Then the worker's phone in flight mode: note a use of yesterday on it, and count the same feed on the owner's. Online again, both say what was counted, and nobody is told that it is out.
7. **What is due today.** With "Show names and amounts" on, two sales to one buyer, one to be paid by today and one later: the next summary has the amount of today and all that is owed apart ([step 11](NOTIFICATIONS.md#trying-it-on-a-phone)). With both days passed it says what is overdue in all, and the oldest day apart from it.
8. **Undo.** Both phones in flight mode: each gives the same round. One goes online, then the other, which presses Undo while the button is there: "Someone else noted it too, so it stays", and the store has given it once.
9. **A report.** Both phones in flight mode: each enters a sheep with the same tag number. The second one to go online is told that it was refused. Its report of the flock says that something is not in it, on the page, in the PDF and in the Excel file. Open each file and look at it before it is sent to somebody. Then make the page of one sheep for the vet, leave it open and remove her on the other phone: with the sync the file is gone. Make it for another sheep and send it: it is the one on the screen. And make the one for the vet of a sheep with a picture, and choose the buyer before it is ready: nothing opens, and the page for the buyer is made when it is asked for.
10. **A name on two phones of the owner.** Correct the buyer of one sale on both without a connection. The second one to go online shows both names beside each other, and nothing else is in question. "Keep on this phone for later" leaves the farm as it is, also after the app was closed.
11. **One list on two phones.** Both in flight mode: each makes the same list of sheep a washing every 30 days. Online again, both have one washing with all of its sheep, and the next summary names it once. Then another list, every 30 days on one phone and every 14 on the other: the second one to go online is asked, with both beside each other, and one washing is left whichever they keep.
12. **A list that somebody has begun.** One phone in flight mode makes it a washing while the other ticks a sheep of it. Online again, the list is as it was with its tick, the first phone says why, and there is no washing.
13. **The quiet hours and the summaries**: steps 11 to 13 of [Notifications](NOTIFICATIONS.md#trying-it-on-a-phone).
14. **The letters of the phone at their largest**, and the smallest phone at hand: the + button, an emergency, the form of a sale and that of a feeding, with the keyboard open.

### What stays with an app of before

Versions 0.5.0 to 0.7.0 go on without an error. What is corrected in the app itself comes with the new version alone: what its screens say, and issues 49 to 51, 54, 61, 62 and 64, with the first two faults that were [found on the way](#also-found-on-the-way). To the rest the server holds them too, but for what it cannot tell apart:

- 0.7.0 reads a stock that was counted as one that was bought, and asks the owner what it cost. The opening stock that it enters itself is a purchase. A feed of which nothing was noted is empty there, although the server tells nobody so. Older use that arrives after a count is taken off it there, as before.
- It counts the ewes that were only mated with the pregnant ones, and shows a mating day that was worked out like any other. A day that is corrected there is taken for a person's.
- It says what is owed in its old words, also behind its bell, and calls a sale without a day due after a month. The pushes do not.
- Its "To do again" still takes back what a person noted, and asks about nothing. It plans nothing from an entry of the upkeep.
- It gives a file away also when what it says is gone or has changed since, and says of what is late on several days that all of it is since the first.
- It can still ask, until its next sync, what a payment is whose sale has not arrived, and its answer counts (issue 49).
- Its Undo of a task takes the task back also when somebody else did it, as the server cannot tell the two apart there. Its Undo of a feeding does not: the server keeps the other one's.
- It makes a list regular without looking whether it was begun.
- It does not say of which task it made something regular. Of two phones that do the same to one list, of which one still has 0.7.0, the farm has two washings: nobody takes them for one because they look alike, and `possible_regular_twice` lists them.
- A round that it takes back and notes anew counts as a second one for somebody who repeats the day before.

What the server refuses of a birth shows there as any refused change, without the reason.

### Limits

- **What a farm has from before** keeps what it says. Which of its purchases were a first count, and which of its mating days were worked out, nobody can tell any more: the first stay purchases, and of the others the page says "It is not known whether this day was seen or estimated".
- **How many ate on a day that has passed** is what the person says. The app does not know the flock of that day, and does not guess it.
- **What was put off** ("Keep on this phone for later") is put off on that phone alone. It is asked about again when the farm changes, and the farm keeps its own version until then.
- **Nobody knows whether an alert was heard.** The app says that it is requested, and the server what Expo, Google and Apple answered.
- **A list that is made regular, begun and removed**, by three people who do not know of each other. The farm keeps a list that somebody has begun, and asks whoever made a washing of it. When the list is removed before they have answered, the question goes with it, and there is no washing either: they enter it by itself. It was so before this part, and the test with many phones found it.

### Files of this part

- **The server.** New: `supabase/migrations/0039_known_or_not.sql` and `0040_due_or_only_owed.sql`. Longer: `supabase/tests/way-back-to-0031.sql`. The sender: `supabase/functions/send-reminders/words.ts`.
- **The phone and the sync**: `src/lib/db/schema.ts` and `shared-ids.ts`, `src/lib/sync/tables.ts`, `merge.ts`, `conflicts.ts`, `shared-work.ts` and `take-back.ts`, `src/lib/supabase/request-tools.ts`.
- **New screens and parts.** The stock that is counted: `feed-count-screen.tsx`, `stock-count-form.tsx` and `supply-count-screen.tsx` in `src/features/farm`. What was done, taken back and planned again: `done-list.tsx` and `schedule-again-screen.tsx` in `src/features/tasks`. The question of an emergency, `close-emergency.tsx`, and a list without an animal, `nobody-to-pick.tsx`, in `src/features/sheep`. What an alert is, `alert-state.ts` and `use-alert.ts`, and what became of a notification, `notice-outcomes.ts`, in `src/features/notifications`. What a buyer owes by its days, `balance-lines.tsx`; what was put off, `put-off.ts`; the steps of the start, `setup-steps.ts`; all in `src/features/farm`.
- **Changed**: the screens of the animals, of the tasks, of the feed, of the equipment, of the money, of the reports, of the notifications and of Home, with the rules under them, and the words in both languages.
- **The tests**: `alerts`, `notice-status` and `what-is-due` in `src/features/notifications`, `first-count` in `src/features/farm/feed`, `leaving` and `mating-or-pregnancy` in `src/features/sheep`, `care-progress` and `what-was-done` in `src/features/tasks`, `setup-steps` in `src/features/farm` and `put-off` in `src/lib/sync`, all new. `migrations.test.mjs`, `upgrade.test.mjs`, `concurrency.test.mjs`, `many-phones.test.mjs` and the tests of each part say more than before.

### Tests of this part that say something else now

Each of these says what the review asked for in place of what the app did before. No other expectation was changed, and no test was taken out.

- The pregnant ewes are counted without those that were only mated, on Home, in the lists, in the rations and in the report of the flock.
- A stock that nobody has counted is not known: it is no longer empty, asks for no order and alerts nobody. An opening stock without a cost is a count.
- What was done today and is due again within a week is among the next seven days, and not among what comes later.
- What was done is taken back entry by entry, by the rows that were chosen, where one call took back all of a day.
- A payment is due by a day that was agreed on alone. The words say what is due, late and owed in all apart, and `private.money_owed` asks for the day.
- The report of the money says "Net cash flow" in place of a profit or a loss, and has the day on what is so on that day. "Do not sell" has its last day in it.
- A sale that somebody else changed is told apart from one that was paid since.
- The first script of the reviewer is as it was, and 18 of its 19 scenarios say what they should. The one of FM-10 stops at its start: it takes a feed of which nobody has noted anything for an empty one, and UX-19 asks for the opposite. With a stock that somebody has counted as nothing in its place it goes on, and the phone and the server count the same 15 days.
- The test with many phones counts stocks as well. Its longer runs came to places where its own rules were too simple: what two people count alike is there once, a count that was taken back is of whoever counts anew, a feeding that was put away is held against the other one as that was then, and what somebody made of a list that the farm keeps is not there. Each was followed from the first word to the last one before the rule was changed. It is stricter in one place: everything that a word takes back is looked for, and not only what an Undo did.

## After a second look from outside, on 2026-12-30

The same reviewer went over the corrections of the day before, at `90476fe`. All 19 scenarios of the first review are as they should be. Two more faults came out of it, and a test that keeps the time was too slow once, in a run of everything. Each was reproduced first, then corrected, with a test in the suites of the project that fails without the correction. **Its migrations, 0036 to 0038, are on the hosted project since 2027-01-02 ([how it went](#deployment-of-2027-01-02-what-five-looks-from-outside-brought)). The app has its part since [version 0.8.0](#version-080-sent-on-2027-01-02).** The phone stays at SQLite v21 with it, the function `send-reminders` is as it was, and there are no new packages.

| Review | Issue | State |
| --- | --- | --- |
| FM-20 | [63. A summary went at an hour that its person had changed](#63-a-summary-went-at-an-hour-that-its-person-had-changed) | FIXED AND VERIFIED, needs 0036, a push on a phone still to be seen |
| FM-21 | [64. One list that two people made regular was two washings](#64-one-list-that-two-people-made-regular-was-two-washings) | FIXED AND VERIFIED, needs 0037 |
| The slow test | [65. A list was counted once for each of its animals](#65-a-list-was-counted-once-for-each-of-its-animals) | FIXED AND VERIFIED, needs 0038 |

| What was checked                                |                                At `90476fe` |                  Now |
| ----------------------------------------------- | ------------------------------------------: | -------------------: |
| The 19 scenarios of the first review            |                        19 as they should be | 19 as they should be |
| The 10 of the second look                       |                         4 as they should be | 10 as they should be |
| Rules of the server (`npm run test:db`)         |                                1,615 passed |         1,681 passed |
| The app (`npm run test:local`)                  | 1,936 passed, 1 of them too slow in one run |         2,018 passed |
| Two people at once (`npm run test:concurrency`) |                              132 situations |       137 situations |
| Many phones (`npm run test:many-phones`)        |                             passed, 16 runs |      passed, 12 runs |
| TypeScript, lint with no warnings, formatting   |                                      passed |               passed |

The browser went through the screens again, as the owner and as a worker, in English and in French: 7,042 checks, 72 of them new, for the new cards and for what follows from each choice on them. Four of its 29 scenarios missed something that lasts a moment while the whole test suite ran beside them, and passed alone. The test suite passed both ways, beside them and by itself, and so did the test that had been too slow. The Android emulator was not used this time: nothing native changed, and the cards are those of before with other words.

Neither script of the reviewer was changed. The ten of the second look:

| What was played                                                          | At `90476fe`                         | Now                   |
| ------------------------------------------------------------------------ | ------------------------------------ | --------------------- |
| A summary of 07:00 that waits until 08:00, and nothing is changed        | At 08:00                             | At 08:00              |
| The same, and the tasks are turned off                                   | Nothing                              | Nothing               |
| The same, and the morning is turned off                                  | At 08:00                             | Nothing               |
| Nobody chose an hour, and the morning is turned off right before it goes | At 08:00                             | Nothing               |
| The morning is put to 09:00                                              | At 08:00 and at 09:00                | At 09:00              |
| A summary of 20:30 that waits until 22:00, and nothing is changed        | At 22:00                             | At 22:00              |
| The same, and the evening is turned off                                  | At 22:00                             | Nothing               |
| One person makes a list of two sheep regular                             | One washing, one line in the summary | The same              |
| Two people do, and the owner's phone sends first                         | Two washings, two lines              | One washing, one line |
| Two people do, and the worker's phone sends first                        | Two washings, two lines              | One washing, one line |

**Not tried**: anything on a physical phone ([what to look at there](#to-be-seen-on-a-phone)), a push through Expo, Google and Apple, and iOS.

### 63. A summary went at an hour that its person had changed

**FIXED AND VERIFIED** (FM-20), in `0036_told_at_their_hour.sql`. A push on a phone is still to be seen.

- **Reproduction.** A summary of 07:00 waited for the end of the quiet hours, at 08:00. Its person turned the morning off, and it came all the same. They put it to 09:00, and it came at 08:00 and again at 09:00. The evening did the same.
- **Cause.** What waits is looked at once more before it goes (issue 56): at what it says, and at its subjects. Nobody asked whether its person still wanted a summary, or wanted it then. And the hour is in the name of a summary, so that the one of 09:00 was another one.
- **Change.** The hours are looked at in the same place: in the minute after the choice, and once more as the message is handed over, for a choice of that very minute. A summary that nobody wants any more is over, and stays so when it is turned on again. One whose new hour is still to come is over as well, and comes at that hour. One whose new hour has passed is the one of that hour, once. Whoever has had it gets another one that day only for an hour that is still to come as they choose it. All the cases are in [Notifications](NOTIFICATIONS.md#when-the-hours-are-changed).
- **What goes by the hour of the morning** follows it: the reminder of a task without an hour, and the word on the money of a month.
- **Nothing urgent is lost with it.** What was urgent, and was only said in a summary that goes nowhere, is said by itself.
- **What was played.** More than thirty mornings, a dozen evenings and the nights between them, each with the minute of the choice; the clocks of Paris, New York and Auckland; a sending that failed, and one that nobody answered for; two phones of which one had heard it; an hour that goes back and forth meanwhile; 24 days on which the hours, the quiet hours, the choices and the failures are drawn, against a few rules that know nothing of how it is done; a choice made on a phone and brought by the sync. On a real PostgreSQL, the choice and the sending at the same moment.

### 64. One list that two people made regular was two washings

**FIXED AND VERIFIED** (FM-21), in [`cleaning-records.ts`](../src/features/farm/upkeep/cleaning-records.ts), [`made-regular.ts`](../src/lib/sync/made-regular.ts), [`merge.ts`](../src/lib/sync/merge.ts), [`push.ts`](../src/lib/sync/push.ts) and `0037_made_regular_once.sql`.

- **Reproduction.** Two phones without a connection made one list of two sheep a washing for each 30 days. After the sync, in either order, the farm had two of them, and the summary asked for the same sheep twice. Nothing waited and nothing was refused. This page had it among the limits.
- **Cause.** Each phone drew an id for what it entered. The farm noted which task it came from, and nobody looked at that.
- **Change, in the app.** What a task becomes has an id that every phone works out from that task. Two people who do the same have entered one thing, with its sheep, and what either of them washed for it counts for it. Names are not looked at: two lists that are called the same stay two.
- **Change, on the server.** One entry takes the place of a task, whatever an app says, and none does as long as the task is there.
- **When they chose otherwise**, other days, another name, another first day or other sheep, the farm keeps the first, and the second person is asked: "Someone else made this task regular too, but not in the same way." Both stand beside each other with what differs. One of them stays, and no wash is lost, whichever it is.
- **When somebody had begun the list**, it stays as it is (issue 59), and nothing is entered beside it. Whoever wanted a washing is told why.
- **What was played.** The owner first, the worker first, a third phone after them, an answer that is lost after each request and a correction made before it is heard, a list made regular in the middle of a sync, a sheep that is ticked meanwhile, a list that is done, other days, other sheep, sheep that have left, a list that is not the same on both phones, what it cost noted already, and two of them that the farm has from before. Version 0.7.0 itself, alone, beside the new app and updated while its washing waits. On a real PostgreSQL, both at the same moment. And phones that do as they please for a while, of which several often make the same list regular.
- **What a farm has already** stays as it is. [`contradictions-preflight.sql`](../supabase/tests/contradictions-preflight.sql) lists two that were made of one task (`regular_twice`), and two that only look like it (`possible_regular_twice`). It reads and changes nothing: the owner looks at them, and deletes or stops one of the two in the app.

### 65. A list was counted once for each of its animals

**FIXED AND VERIFIED**, in `0038_a_list_summed_up_once.sql`.

- **Seen.** Ticking the last of 500 animals of a task that comes back took 8,311 ms in one run of everything, where the test allows 8,000. By itself it passed each time.
- **Cause.** The work, and not only the computer. Whoever ticks the last animal waits while the server writes the next list. For each line of it the whole list was counted again: with twice the animals it took almost four times as long. A computer that was busy with the other tests did the rest.
- **Change and evidence.** Each line is held against the flock by itself, as before. The list is counted once, when all of its lines are written. The test is as it was, with its 500 animals and its limit. Another one counts the work instead of the time. The same 260 steps, drawn at random, leave the same rows with the old way and with the new one.

| Ticking the last animal                       |                   At `90476fe` |          Now |
| --------------------------------------------- | -----------------------------: | -----------: |
| 500 animals, nothing else running             |                          2.1 s |        0.3 s |
| 1,000 animals, nothing else running           |                          7.4 s |        0.8 s |
| 500 animals, 12 runs at once on this computer | 7.8 to 8.6 s, 8 of 12 too slow | 1.3 to 1.6 s |
| 500 animals, 24 runs at once                  |                  9.2 to 20.1 s | 1.7 to 3.4 s |

### Put right beside it

- **A washing beside a list that stays.** When a sheep was ticked, or the whole list done, before the other phone made it regular, the list stayed, and the new washing came all the same with a reminder of its own. It does not any more. This was in no version of the app.
- **The comparison of two versions of a cleaning** did not say the first day nor which animals it is for, also where nothing else differed: two choices that looked the same. **Version 0.7.0 has this fault.**
- **What is over leaves the queue at once.** It never went out, but `notification_health()` counted it among what waits until its turn came.

### Limits

- An hour that is changed counts from when the server has it: what went out before is not called back. And when nobody can say whether a message arrived, as its answer was lost, it can come once more at the new hour.
- A correction of something that somebody else removes at the same time goes with it, as before. A care, a sale and an entry of the money are the exceptions: a person is asked.
- What was spent for an animal is not held against its birth (issue 60).

### Files of this part

- **The server.** New: `supabase/migrations/0036_told_at_their_hour.sql`, `0037_made_regular_once.sql` and `0038_a_list_summed_up_once.sql`. Longer: `supabase/tests/contradictions-preflight.sql` and `supabase/tests/way-back-to-0031.sql`, which are run by hand.
- **The sync**, `src/lib/sync`: `made-regular.ts` (new), `merge.ts`, `push.ts`. The ids that every phone works out: `src/lib/db/shared-ids.ts`.
- **The cleaning and the tasks**: `cleaning-records.ts`, `upkeep-records.ts`, `upkeep-words.ts` and `refused-upkeep.tsx` in `src/features/farm/upkeep`, `task-records.ts` and `tasks-screen.tsx` in `src/features/tasks`. The words, in both languages: `src/lib/i18n/locales`.
- **The tests**: `as-it-is-now.test.mjs` with `testing/notified-farm.mjs` (issue 63), `cleaning-records.test.mjs`, `shared-ids.test.mjs` and, with the real code of 0.7.0, `upgrade.test.mjs` (64), and on the server `migrations.test.mjs`, `concurrency.test.mjs` and `many-phones.test.mjs`.

### Tests of this part that say something else now

- Two people who made one list regular had two washings, and a test said so, as it was a limit. They have one (issue 64).
- The rules of a tick that arrives last were played with a washing beside a task that was still there, and with two washings of one task. The server takes neither any more: they are played in the order in which the app does it.
- What 0035 leaves as it was is compared without the two columns that 0036 adds.
- The phones that do as they please had checks that took things for faults that are none. Each was followed up to what the farm had, which was right, and the checks are exact now: two washings of the same sheep may look alike; what is made of a list that is done has the same id as what somebody made of it before; the washes of a washing that its person gave up stay, each for its sheep; the name behind a feeding can come from the second row of it, which the farm has put away; and a care that the farm refuses twice is given up the second time.

## After a review from outside, on 2026-12-29

An independent review of version 0.7.0 found seventeen faults and confirmed two earlier corrections. Each fault was reproduced again first, then corrected, with a test in the suites of the project that fails without the correction. **Its migrations, 0032 to 0035, are on the hosted project since 2027-01-02 ([how it went](#deployment-of-2027-01-02-what-five-looks-from-outside-brought)). The app has its part since [version 0.8.0](#version-080-sent-on-2027-01-02)**, which takes the phone to SQLite v21 and on. There are no new packages.

| Review | Issue | State |
| --- | --- | --- |
| FM-01 | [48. One payment could be settled twice](#48-one-payment-could-be-settled-twice) | FIXED AND VERIFIED, needs 0032 |
| FM-02 | [49. A payment could come before its sale](#49-a-payment-could-come-before-its-sale) | FIXED AND VERIFIED, the server's part needs 0032 |
| FM-03 | [50. A buyer's name brought an old price back](#50-a-buyers-name-brought-an-old-price-back) | FIXED AND VERIFIED |
| FM-05 | [51. Reports counted what the farm had refused](#51-reports-counted-what-the-farm-had-refused) | FIXED AND VERIFIED, opening the files on a phone still to be seen |
| FM-14, FM-17 | [52. Undo took back what somebody else had noted](#52-undo-took-back-what-somebody-else-had-noted) | FIXED AND VERIFIED, needs 0033 |
| FM-15 | [53. One feeding counted twice after yesterday's was noted anew](#53-one-feeding-counted-twice-after-yesterdays-was-noted-anew) | FIXED AND VERIFIED, the server's part needs 0033 |
| FM-16 | [54. A part of a round said "Given today"](#54-a-part-of-a-round-said-given-today) | FIXED AND VERIFIED, needs 0033 |
| FM-11 | [55. A new name for the hay kept the word that it is out](#55-a-new-name-for-the-hay-kept-the-word-that-it-is-out) | FIXED AND VERIFIED, needs 0035, a push on a phone still to be seen |
| FM-12, FM-13 | [56. What waited for the end of the quiet hours went out as it was](#56-what-waited-for-the-end-of-the-quiet-hours-went-out-as-it-was) | FIXED AND VERIFIED, needs 0035, a push on a phone still to be seen |
| FM-18 | [57. The bell kept the old day of a payment](#57-the-bell-kept-the-old-day-of-a-payment) | FIXED AND VERIFIED, needs 0035 |
| FM-19 | [58. "Show names and amounts" showed no amount](#58-show-names-and-amounts-showed-no-amount) | FIXED AND VERIFIED, needs 0035 and the function |
| FM-06 | [59. A list that was begun could become a washing](#59-a-list-that-was-begun-could-become-a-washing) | FIXED AND VERIFIED, the server's part needs 0033 |
| FM-07 | [60. An animal could be born after it was weighed](#60-an-animal-could-be-born-after-it-was-weighed) | FIXED AND VERIFIED, the server's part needs 0034 |
| FM-08 | [61. An old price that is missing could not be reached](#61-an-old-price-that-is-missing-could-not-be-reached) | FIXED AND VERIFIED |
| FM-09 | [62. Two buyers, and two choices that looked the same](#62-two-buyers-and-two-choices-that-looked-the-same) | FIXED AND VERIFIED |
| FM-04, FM-10 | Issues 46 and the stock at a whole day | ALREADY FIXED, with tests of their own now |

| What was checked                                |          Version 0.7.0 |                   Now |
| ----------------------------------------------- | ---------------------: | --------------------: |
| The scenarios of the review                     | 17 faults, 2 confirmed | 0 faults, 2 confirmed |
| Rules of the server (`npm run test:db`)         |           1,349 passed |          1,615 passed |
| The app (`npm run test:local`)                  |           1,629 passed |          1,936 passed |
| Two people at once (`npm run test:concurrency`) |         120 situations |        132 situations |
| Many phones (`npm run test:many-phones`)        |                 passed |       passed, 16 runs |
| TypeScript, lint with no warnings, formatting   |                 passed |                passed |

The browser went through every screen again, as the owner and as a worker, in English and in French: 6,896 checks, 100 of them new. The new cards and messages were looked at on the Android emulator as well (in Expo Go, against the migrations on this computer): on the smallest phone with large letters, and at the usual size, as the owner and as a worker, in both languages.

The script of the review was not changed. Each of its answers was read against what it should be:

| Review | Version 0.7.0                                                       | Now                                                     |
| ------ | ------------------------------------------------------------------- | ------------------------------------------------------- |
| FM-01  | One payment of 20,000 is an income of 40,000                        | 20,000, one entry                                       |
| FM-02  | 30,000 left to receive, once the question was answered              | 18,000, and no question                                 |
| FM-03  | The price goes from 95,000 back to 80,000                           | 95,000 stays                                            |
| FM-04  | The reminder of the 15th is there                                   | The same                                                |
| FM-05  | 3 animals and 12,000 in the reports, where the farm has 2 and 6,000 | 2 and 6,000, with a word on what was refused            |
| FM-06  | The list is gone with its tick, and nobody was washed               | The list stays, and the form says why                   |
| FM-07  | Born on 10 February, weighed on 2 January                           | Not taken, with the weight and the visit listed         |
| FM-08  | The months begin in December 2026                                   | They begin in March 2025, where the price is missing    |
| FM-09  | 80,000 and 50,000 on both sides, and no name                        | Both names, and what differs is marked                  |
| FM-10  | 15 days left on the phone, no warning from the server               | The same                                                |
| FM-11  | No message, and the alert is read already                           | One message to the owner, and the alert is new          |
| FM-12  | "Vaccination · Due today", after it was given                       | Nothing goes                                            |
| FM-13  | The task rings after the tasks were turned off                      | Nothing goes                                            |
| FM-14  | 100 kg in the store, and no feeding                                 | 77 kg, and the owner's feeding                          |
| FM-15  | 31 kg                                                               | 54 kg                                                   |
| FM-16  | "Given today" with one feed of two                                  | Partly here, then given                                 |
| FM-17  | The task is to do again, and the next one is gone                   | Done by the owner, and the next one waits               |
| FM-18  | The 18th in Finance, the 16th in the bell                           | The 18th in both                                        |
| FM-19  | "Buyer One still owes you · Due tomorrow"                           | "Buyer One still owes you · 45,000 FCFA · Due tomorrow" |

**Not tried**: anything on a physical phone ([what to look at there](#to-be-seen-on-a-phone)), and iOS.

### 48. One payment could be settled twice

**FIXED AND VERIFIED** (FM-01), in `0032_payments_settled_once.sql` and [`finance-records.ts`](../src/features/farm/finance/finance-records.ts).

- **Reproduction.** A worker took a sale back while its owner noted a payment of 20,000 for it. Two phones of the owner, each without a connection, said that it was another income: both rows stood, and the farm had 40,000. Nothing waited and nothing was refused.
- **Cause.** The answer was a new row under an id that each phone drew for itself, and nothing said which payment it was the answer to.
- **Change and evidence.** The answer names its payment (`replaces_id`), every phone works out the same id for it, and the server puts the payment away in the very moment it takes the answer. Two who say the same have said it once. Two who do not are asked, also when one of them says that the money was given back. Every pair of answers was played in both orders, kept and given up, with lost replies, with a payment that was corrected in the meantime, and with an app of before: one payment never has two answers, on the phones and on the server.
- **An app of before** says neither. The server finds the payment that it means by the animal, the amount, the day and the notes of a payment that was taken back, and refuses a second answer: two phones that both still have 0.7.0 make one income of it, also when the first of them drops half way.
- **What a farm has already** stays as it is: two rows of before may be two payments. [`contradictions-preflight.sql`](../supabase/tests/contradictions-preflight.sql) lists those that look like one (`possible_payment_twice`), for the owner to look at.

### 49. A payment could come before its sale

**FIXED AND VERIFIED** (FM-02), in [`pull.ts`](../src/lib/sync/pull.ts), [`payments.ts`](../src/lib/sync/payments.ts) and 0032.

- **Reproduction.** A phone read the animals, then the other phone sent a sale of 80,000 with 50,000 received and 12,000 paid later, then the first phone read the payments. The payment looked as if its sale was gone. Whoever said what it was took it off the debt: 30,000 to receive instead of 18,000.
- **Cause.** Each table is read at a moment of its own, and a sale that is not here yet was taken for one that is gone.
- **Change and evidence.** The animals, their prices and the payments are read again until there was a moment at which all three said what is in hand, and are put on the phone in one go. A payment whose sale is not here is "being checked" until then, and nobody is asked about it. The server refuses an answer to a payment whose sale stands. The other phone writes between any two readings, the connection drops at every place, and a third phone opens the farm meanwhile: 18,000 every time.
- **What stays.** Version 0.7.0 reads as it did. Until its next sync it can still ask what such a payment was, and the server cannot tell its answer from a payment that was taken away on purpose: played with its real code, 30,000 was left to receive on both phones. On a phone with 0.7.0, pull the page down once before answering that question. The new app does not ask it.

### 50. A buyer's name brought an old price back

**FIXED AND VERIFIED** (FM-03), in [`sheep-records.ts`](../src/features/sheep/sheep-records.ts) and [`sale-facts.ts`](../src/lib/sync/sale-facts.ts). It needs no migration.

- **Reproduction.** The form of a sale was open at 80,000 when the other phone said 95,000. Correcting the name of the buyer brought 80,000 back, without a word.
- **Cause.** The form wrote all that it showed, and only checked that it was still the same sale.
- **Change and evidence.** The form says what it was opened with, and the save compares that with the sale as it is in that moment. What was received belongs to the price; the buyer is a fact, and so is the day. What the person left as it was is not written. Two people who corrected different facts are both right, on one phone and between two. When they corrected the same one, a person chooses between the two words on that one. The rest is as the farm has it by then, so that keeping this phone's name brings no older price back with it.

### 51. Reports counted what the farm had refused

**FIXED AND VERIFIED** (FM-05), in [`report-records.ts`](../src/features/farm/reports/report-records.ts). It needs no migration. Opening and sharing a file was not tried on a phone.

- **Reproduction.** With one animal and one amount refused, a phone made a report of 3 animals and 12,000 where the farm had 2 and 6,000. Neither the page nor the file said so.
- **Change and evidence.** A report says what the farm has: its version of what was refused as a correction, and nothing of what was refused as new. What waits to be sent is in it, and counted beside it. The page says how much was refused, with the way to settle it, and so do the PDF and the Excel file. A file that was made leaves the page once anything in it is no longer so.

### 52. Undo took back what somebody else had noted

**FIXED AND VERIFIED** (FM-14 and FM-17), in `0033_work_noted_twice.sql`, [`shared-work.ts`](../src/lib/sync/shared-work.ts) and [`take-back.ts`](../src/lib/sync/take-back.ts).

- **Reproduction.** Two people gave one round without a connection. The farm kept it once, as the owner's. The worker pressed Undo: the hay was in the store again, on every phone. Two people did one weekly task: the Undo of the second put it among those to do again, and the next one was gone.
- **Cause.** Undo named the row, and by then the row was somebody else's.
- **Change and evidence.** Each press that notes such a thing has an id of its own. The row is credited to one press and remembers the others. Undo takes back that press and nothing else: the feeding, or the end of the task, goes with the last one. Before, during and after the sync, in both orders, with lost replies, with three people, and pressed twice. When it stays because somebody else noted it too, the person is told.
- **The other quick Undos** were gone through. A weight, a repair, a service, a cleaning and a feeding noted by itself are taken back as long as they say what was noted. When somebody has corrected one of them since, or said what it cost, the correction stays; and when this phone had not heard of it, its person is asked. Removing a row from its own page is what it was: a person looked at it.
- **An app of before** names no press. What it takes back is first what its own person noted.

### 53. One feeding counted twice after yesterday's was noted anew

**FIXED AND VERIFIED** (FM-15), in [`feed-rounds.ts`](../src/features/farm/feed/feed-rounds.ts), [`shared-ids.ts`](../src/lib/db/shared-ids.ts) and 0033.

- **Reproduction.** Yesterday's round of 23 kg was noted, taken back and noted anew. Today one person gave the round and the other "the same as yesterday", without a connection: 31 kg were left of 100, and not 54.
- **Cause.** An id that was taken back is not used again, so the second try had another one, and "the same as yesterday" took that for another feeding.
- **Change and evidence.** The id of a feeding says which turn of its line it is that day, apart from how often it was noted anew. The first turn is one feeding, whichever way each person noted it, and the server keeps one row for it. A second turn is a second feeding. 54 kg are left in both orders, and 31 when the round really was given twice.

### 54. A part of a round said "Given today"

**FIXED AND VERIFIED** (FM-16), in 0033 and [`feed-rounds.ts`](../src/features/farm/feed/feed-rounds.ts).

- **Reproduction.** The connection dropped after the first of two feedings of a round. The other phone said in green that the round was given.
- **Change and evidence.** Each feeding names the others that were noted with it (`noted_with`). As long as one of them is not there, the round is "partly here" and never green, with the name of whoever gave it, and its form says so before somebody gives it again. A feed that was left out on purpose is not waited for.

### 55. A new name for the hay kept the word that it is out

**FIXED AND VERIFIED** (FM-11), in `0035_told_as_it_is_now.sql`.

- **Reproduction.** The owner gave the hay another name, and in the same minute a worker noted the last of it. The owner was told nothing, and the bell had the alert as read.
- **Cause.** Whoever had touched the feed in that minute was taken for the one who knows.
- **Change and evidence.** Each change notes whether it made its thing urgent. Only the person who did is taken to know of it. The same for a supply, a breakdown and an emergency. The other one is told once, whether the two came in one minute or in two.

### 56. What waited for the end of the quiet hours went out as it was

**FIXED AND VERIFIED** (FM-12 and FM-13), in 0035.

- **Reproduction.** A summary waited from 07:00 to 08:00 with a vaccination that was given at 07:16, and still asked for it. A task that was given to somebody at 05:30 still rang at 08:00, although they had turned the tasks off at 06:00.
- **Cause.** A summary was a copy, and only the notification was looked at before it went, not what it speaks of.
- **Change and evidence.** Whoever something waits for is looked at once more before it goes. A summary is written anew from what the farm has to see to now, and goes nowhere when that is nothing. What was turned off is over, and stays so when it is turned on again. New quiet hours count for what waits already. Played for the care, the stocks, the tools, the cleaning, the lambings, the tasks and the payments, in the morning, in the evening and for several urgent things at once, also with a sending that is tried again.
- **The evening** speaks of the day after. When that day has come before it can go, the summary of the morning says it instead; for a person without one, it speaks of today.

### 57. The bell kept the old day of a payment

**FIXED AND VERIFIED** (FM-18), in 0035 and [`notification-records.ts`](../src/features/notifications/notification-records.ts).

- **Reproduction.** The day by which a buyer is to pay went from the 16th to the 18th. Finance and the server had the 18th, the bell the 16th.
- **Change and evidence.** What a person was told keeps up with the thing: its day, its weight, its stage and its words. On the owner's phone the bell follows the phone's own Finance at once, also without a connection, and also when a part of the money pays the oldest of two sales. What the farm refused changes nothing there.

### 58. "Show names and amounts" showed no amount

**FIXED AND VERIFIED** (FM-19), in 0035 and the [`send-reminders`](../supabase/functions/send-reminders) function.

- **Change and evidence.** What is owed is looked up as the message goes out, for an owner who asked for it, and is written down nowhere: "Buyer One still owes you · 45,000 FCFA", in both languages, alone and in a summary, for each buyer. Without the choice a push says "Payment to receive" as before. A worker is told nothing of the money, and nothing of it is read for them.

### 59. A list that was begun could become a washing

**FIXED AND VERIFIED** (FM-06), in [`cleaning-records.ts`](../src/features/farm/upkeep/cleaning-records.ts) and 0033.

- **Reproduction.** The form that makes a washing that comes back of a list of two sheep was open when the other phone ticked one of them. It could still be saved: the list was gone, and the washing began with nobody washed.
- **Change and evidence.** The save looks at the list again in the same transaction, and says why it does not. The server refuses it as well when the tick came first. When the tick comes last, from a phone without a connection, that sheep counts as washed in the new washing, by whoever ticked it, until they take it back.

### 60. An animal could be born after it was weighed

**FIXED AND VERIFIED** (FM-07), in `0034_born_first.sql` and [`birth-day.ts`](../src/features/sheep/birth-day.ts).

- **Reproduction.** An animal was weighed and seen by the vet on 2 January. Its birth was then corrected to 10 February.
- **Change and evidence.** The form lists what is noted from before that birth, each with its day: the weights, the care, the matings, the washes, the lambs, the purchase, the sale and the death. Nothing is removed or moved by itself. The server holds one against the other in both directions, and of two people who each write one half without knowing of it, the second one hears of it. A weight that is moved together with the birth goes first.
- **What a farm has already** stays, and can be corrected in everything else. `contradictions-preflight.sql` lists it (`before_birth`).
- **Money is left out of it.** What was spent for an animal can be of before it was born, and a worker who corrects a birth would learn that there is such an entry. So neither the phone nor the server holds it against a birth. The day an animal was bought is held against it, as the farm keeps that day with the animal and not with the money.

### 61. An old price that is missing could not be reached

**FIXED AND VERIFIED** (FM-08), in [`finance-screen.tsx`](../src/features/farm/finance/finance-screen.tsx). It needs no migration.

- **Reproduction.** The only purchase was of March 2025, without a price. The months of Finance and of the report began in December 2026.
- **Change and evidence.** The first month, in Finance and in the report, is the first with an amount or with one that is missing. The year says how much is missing in it and in each of its months, and a press leads to where it is completed.

### 62. Two buyers, and two choices that looked the same

**FIXED AND VERIFIED** (FM-09), in [`conflicts.ts`](../src/lib/sync/conflicts.ts) and [`conflict-comparison.tsx`](../src/features/farm/conflict-comparison.tsx). It needs no migration.

- **Reproduction.** Two phones gave two names to the buyer of one sale. The question showed 80,000 and 50,000 on both sides, and neither name.
- **Change and evidence.** Both sides stand line by line, what this phone says and what the farm has: the buyer, the price, what was received, the day, and for another entry its category, its day, its animal and its notes. What differs is marked. An answer only counts for the version that was shown: when the farm has another one by then, the question is asked anew.

### Also found on the way

By several people at once on a real PostgreSQL, and by 16 phones that do as they please for a minute. Each has a test of its own now. The first two are in version 0.7.0, the others were in no version of the app.

- **A sync that never ended.** Somebody saved a feeding round in the very moment in which their phone sent the lines of another one. The phone numbers the rows that it has dealt with, and a line of a round has a column with the name that this number was given: the run came back to the same line for good. Nothing was lost, and closing the app ended it, but until then that phone sent and read nothing. The number has a name of its own now. **Version 0.7.0 has this fault.**
- **A feeding could be lost** when its sending broke off and somebody else had just taken back the same one: the phone took theirs for its own. **Version 0.7.0 has this fault.**
- **An Undo that was pressed too early was lost.** Of two people who noted one feeding, one had taken theirs back before and noted it anew: the farm counts both on that row, and the other phone has not read it yet. When its person pressed Undo in that moment, the farm still had their word on the feeding. The farm passes it on to where it counts now, and the phone shows one feeding at once, never two.
- **A tick in the very moment in which its list became a washing** was in neither of the two. Who comes second waits for the first now.
- **A list that several people had made regular** stopped the sync of a phone for good, once a sheep was ticked on it: the server wrote the wash of one tick twice in one go. It counts once, for the first washing.
- **A wash that somebody had removed** was there again with the next tick of that list.
- **Two rounds with one feed in common**: the farm named the rest of the first alone, and a third phone showed the second one as whole while a part was still on its way. It names both.
- **Money that was given back** on one phone, and a payment that was corrected on the other: "Use this phone's" was accepted, and shown nowhere. It is refused with the reason.
- **"Done" pressed twice** before the list shows it: the next one of a task that comes back stood there as done, until the sync.

### Changed files

- **The server.** New: `supabase/migrations/0032_payments_settled_once.sql`, `0033_work_noted_twice.sql`, `0034_born_first.sql` and `0035_told_as_it_is_now.sql`. Not migrations, and only run by hand: `supabase/tests/contradictions-preflight.sql` (reads) and `supabase/tests/way-back-to-0031.sql`. Of the function: `supabase/functions/send-reminders/words.ts`.
- **The phone's database**, `src/lib/db`: `schema.ts` (step 21), `account.ts`, `shared-ids.ts`.
- **The sync**, `src/lib/sync`. New: `payments.ts`, `sale-facts.ts`, `shared-work.ts`, `take-back.ts`, `making-room.ts`. Changed: `pull.ts`, `push.ts`, `merge.ts`, `conflicts.ts`, `rows.ts`, `tables.ts`, `farms-rows.ts`, `local-changes.ts`.
- **The money**, `src/features/farm/finance`: `finance-records.ts`, `finance-screen.tsx`, `finance-words.ts`, `money-lines.tsx`, `payment-form-screen.tsx`, `sale-screen.tsx`, `use-finance.ts`. The comparison of two sides, in `src/features/farm`: `conflict-comparison.tsx` and `conflict-words.ts` (new), `refused-changes.tsx`.
- **The reports**, `src/features/farm/reports`: `report-records.ts`, `money-report.ts`, `flock-report.ts`, `sheep-report.ts`, their three screens, `report-frame.tsx`, `report-words.ts`, `use-reports.ts`.
- **The feed**, `src/features/farm/feed`: `feed-records.ts`, `feed-rounds.ts`, `rounds-part.tsx`, `feed-give-screen.tsx`, `feed-movement-form-screen.tsx`, `use-feed.ts`.
- **The cleaning, the washing and the repairs**, `src/features/farm/upkeep`: `cleaning-records.ts`, `upkeep-records.ts`, `washing-records.ts`, `washing-day-screen.tsx`, `refused-upkeep.tsx`, `use-upkeep.ts`.
- **The sheep**, `src/features/sheep`. New: `birth-day.ts`, `noted-before.tsx`. Changed: `sheep-records.ts`, `sale-terms.ts`, `weight-records.ts`, `breeding-records.ts`, `family-records.ts`, `health-records.ts`, the forms of an animal, a mating, a birth and a wash, `sheep-status-screen.tsx`, `sheep-breeding.tsx`, `sheep-health.tsx`, `weights-screen.tsx`, `use-flock.ts`, `use-weights.ts`.
- **The tasks and what is said after a press**: `src/features/tasks/task-records.ts`, `task-form-screen.tsx`, `tasks-screen.tsx`, `use-tasks.ts`, `src/features/shell/use-say-done.ts`.
- **The notifications**, `src/features/notifications`: `notification-records.ts`, `own-notifications.ts`, `notices-context.tsx`.
- **The words**, `src/lib/i18n/locales`: `en.ts`, `fr.ts`.
- **The tests.** New: `shared-money.test.mjs` (issues 48 to 50 and 62), `shared-feedings.test.mjs` (52 to 54), `shared-tasks.test.mjs` (52), `birth-day.test.mjs` (60), `as-it-is-now.test.mjs` (55 to 58) and `same-day-care.test.mjs` (FM-04). Longer: those of the money, the feed (FM-10), the reports (51), the cleaning (59), the repairs, the weights, the notifications, the pull, the push, the upgrade of older apps and the phone's database, and on the server `migrations.test.mjs`, `concurrency.test.mjs` and `many-phones.test.mjs`.

### Tests of before that say something else now

- Of a sale of which one phone changed the day to pay by, and an app of before what was received, `test:concurrency` expected a question. Both stand now (issue 50).
- The owner who had only bought a supply was not told that somebody else used the last of it, as he had touched it in that minute. He is (issue 55).
- A press on every kind of notification is played with the messages as they are written, and no longer by handing over all of them at once: what is over is not handed over any more (issue 56).
- The order in which the phone reads the tables, the files that an older app is made of, the columns that are new, and the form of two calls (`settlePayment`, `recordLeaving`) follow what changed. The farms that are made at random have no mating from before a birth.

## Version 0.7.0, sent on 2026-12-29

Version 0.7.0 of the app, with the owner's approval. Nothing changed on the hosted project: it had migration 0031 since the same morning.

- **What it brings.** The feed in bags, for each animal and in rounds, with who fed; "Undo" for what was just noted, lists that are pulled down for news, the sheet that a thumb takes down, and the curve that tells a day and its weight.
- **The build.** Version 0.7.0 (code 8) was built from `b22f980` with the `preview` profile, after 1,629 application tests and 1,349 database checks. What was going to be uploaded was compared with that commit first: the same files, and nothing private. The file that came back has the signature, the permissions and the receivers of 0.6.0, and the public key of the project alone.
- **The packages.** The same eight packages of Expo had a small update waiting. The versions that had been tested were kept.
- **What moves, in a release.** Until then it had only been seen in Expo Go. The package of 0.6.0 with the code of 0.7.0 in it went through the same scenario on the virtual phone: 44 checks, no crash, nothing that hangs.
- **An update with a farm on the phone.** The code of 0.6.0 signed in on a server on this computer that has migration 0031, noted a feeding and did a task without a connection. The code of 0.7.0 was installed over it: it opened on the farm without signing in again and still had both changes. With a connection both reached the server under the name of their person, nothing was refused, and the bags and the round came.
- **The update of the file itself.** On the same virtual phone (Android 17, without a connection) it was installed over the 0.6.0 that was sent. It opened without an error, also after the phone was started again, and kept the language chosen in the old version. Nobody signed in there.
- **Sent.** The same file went through Firebase App Distribution to the owner alone. The reviewer keeps 0.1.0.
- **Still open.** Everything on a physical phone, and iOS.

## Deployment of 2026-12-29: the feed in bags and rounds

Migration 0031 on the hosted project, with the owner's approval, before the app that needs it.

- **What it brings.** What a feed comes in and what one holds, who noted each purchase and each feeding, the rounds, and a usage of a day that follows the last weeks.
- **Before.** The 21 public tables, the 11 private ones, the functions and the structure were copied to a file on the owner's PC, and a second reading gave the same. The file was rehearsed on that copy in memory: every row stayed as it was, nothing rang because of it, and people with 0.5.0 and 0.6.0 went on as they did. One feed that runs low has 6 days left by the new way, where it had 8.
- **During.** The dry run named 0031 alone. The tool took 38 seconds. A visitor kept asking the API meanwhile: 75 answers, all as usual, the slowest after 3.9 seconds.
- **After.** Every record is as it was, and the new columns say nothing yet. The structure and who may use it are the same as in the tested database; the one extra function, `rls_auto_enable`, comes with the project. A visitor reaches neither of the new tables. The security advisor has no errors and the same five warnings. The run of each minute went on, and none failed. The public types were generated again, with additions alone.

## What people are told, in version 0.6.0

The notifications were gone through from end to end on 2026-12-27 and 28, on the owner's order. The server part is on the hosted project since 2026-12-28 ([how it went](#deployment-of-2026-12-28-what-people-are-told)), and the app was sent to the owner the same day ([version 0.6.0](#version-060-sent-on-2026-12-28)). What it does, its limits, how to try it on a phone and the way back are in [Notifications](NOTIFICATIONS.md).

- **What it adds to the sync.** Two tables that are a person's own, not the farm's: what they were told, which the server writes, and what they chose. A phone only says that a line was read, opened or put away. These marks are never counted among the work that waits, and nobody is asked to settle them. Tasks, care, repairs and supplies have new columns, all of them optional. The phone goes to SQLite v19.
- **Earlier versions of the app.** Version 0.5.0 works with the new server: its summary comes at 07:00 as before, and what is urgent reaches it in the words it knows. It neither shows nor changes the new columns. The day a sale is to be paid by is part of a text that it writes whole, and it leaves that day out when it corrects the sale: the server keeps it (`keep_due` in 0027). When the answer to such a correction is lost, 0.5.0 asks the owner to choose between two versions that look the same there, as it does not show the day: the day stays, whichever is chosen.
- **What was changed on purpose.** What is left of a stock, and the day something is due, go by what the farm has as long as a correction is refused, on the phone that made it too. Before, that phone alone counted with what the farm had not taken. Three tests that expected the old way say the new one now: 24.25 instead of 31.25, 10.75 instead of 3.75 and 25 instead of 30 in the supplies, 35 instead of 32 in the stock of fuel. Two tests of the registration of a phone, whose functions were replaced, were written anew in `registration.test.mjs` with what they checked.

| Check                                               | At `709868a` |          Now |
| --------------------------------------------------- | -----------: | -----------: |
| Database (`npm.cmd run test:db`)                    | 1,042 passed | 1,273 passed |
| Application (`npm.cmd run test:local`)              | 1,348 passed | 1,556 passed |
| Two people at once (`npm.cmd run test:concurrency`) |   490 passed |   571 passed |
| Many phones (`npm.cmd run test:many-phones`)        |       Passed |       Passed |
| TypeScript, `npm.cmd run lint`, Prettier            |       Passed |       Passed |

The local server is a whole Supabase in Docker: PostgreSQL 17 with its scheduler, its network calls and its vault, and the API in front of it. There the five migrations went over the twenty-five that were applied before; the run of the minute was started by the scheduler itself, called the function over the network, and the function read and wrote through the API, with something that answers in the place of Expo: a push within a minute, receipts, a phone that is gone, Expo down and back, a test message, the way back to the daily summary and forward again. The function also started and answered in the runtime that Supabase uses, with nothing to send. Many phones ran five times, with 16 to 26 phones on three to five farms, the database ended halfway and the run of the minute once a second: up to 20,400 things that people had said last were looked up on the server after each run. On a made-up farm of 3,000 sheep and ten people a minute with nothing to do takes about 15 milliseconds, and one in which something changed 0.4 seconds. On the Android emulator the real app, the package of 0.5.0 with the JavaScript of today, showed its own reminders at their minute with the app in front, behind and closed, kept them through an update and a restart, and took them back at the sign-out. **No push left in any of these checks, and nothing was tried on a physical phone or on an iPhone.**

### 46. The app and the morning summary did not always speak of the same

**FIXED AND VERIFIED**, in `3660515`. The server has it since 2026-12-28 (0026). The app has its part since version 0.6.0: version 0.5.0 has the fault.

- **Reproduction.** A feed that lasts exactly one day more than its warning was said to be low, because the usage a day was rounded before the stock was divided by it. A purchase dated by a phone a few hours ahead was not counted by the server. Of two events of one day the one noted last did not always come first. A correction of a day that was refused could hide a care that is due. A service done today was asked for again when the next one was near.
- **Change and evidence.** One list of what a farm has to see to, on the server and on the phone, under the same keys. A test makes farms at random, refuses some of what the phone said, and compares the two lists line by line. Every situation with two people, and the many phones at the end, compare them again on a real PostgreSQL.

### 47. After a restart of the phone the tabs could stand under the phone's own bar

**FIXED AND VERIFIED** on the Android emulator, in `bd8acde`. It needs no migration. Version 0.5.0 has the fault.

- **Reproduction.** Opened while the phone is still starting, the app is told that the phone has no bar of its own yet. It kept the smallest height it had ever seen, so its tabs stayed under that bar until the next start: three times out of three.
- **Change and evidence.** The height is followed as the phone gives it, unless it is as tall as a keyboard. Two restarts on the emulator, and a form with the keyboard open: the tabs do not move.

### Found before any release

The server part ran on a whole Supabase on this computer, with its own scheduler, and with several people at the same moment. It showed what the database in memory cannot.

- **The sender could not note what it had sent.** Supabase refuses a change of a whole table to whoever comes through its API, also inside a function. The note of the last sending was one: the same push would have gone out again every three minutes, eight times. The tests of the migrations now look for it in every function.
- **Whoever wrote an emergency could be alerted of it.** Written in the very second that the run of the minute began, it was seen by that run before the word on who wrote it. Who wrote something is now looked up as the row is written.
- **A next task that the farm does not have.** Someone who finished a task that comes back, while another person had just removed it or taken it back, kept a hidden row of the next one on the phone; and when the server refused the word that it was done, the next one showed. It leaves the phone at the end of a sync that went through.
- **One failure could cost a whole minute.** A sender that cannot be called undid what was written down in that minute; the notes of the scheduler could stop the cleaning of the night; and a minute with too many changes left no time for the summaries.
- **The day a buyer is to pay by was lost to version 0.5.0**, which corrects a sale without it. Reproduced with the code of 0.5.0 on one phone and that of today on another. The app now always says the day, also when there is none, and the server gives back the one that an app says nothing of: from the terms as they were, or from the sale that the corrected one took the place of. Not when the owner took it away, and not when the animal was sold after it.
- **A reminder was lost when the phone was off at its minute.** Android forgets the alarms of a phone that is switched off, and `expo-notifications` drops those whose moment has passed when it sets them again. A receiver of the app's own takes the place of the one of the package and shows them first: for 12 hours, outside the quiet hours, in the words of the day it is by then. Both are worked out when the reminder is planned, so that the native part only looks at the clock.
- **Exact reminders asked for a permission** on Android 14 and later. `USE_EXACT_ALARM` comes with the installation. Google Play only takes it from alarm clocks and calendars, which matters on the day the app is published there.
- **What is urgent stayed silent on Do Not Disturb**, and nothing said so. The settings show it and lead to the page of the phone where the person allows it.

These four were checked with an Android build made on this computer, on the emulator: no permission asked and every alarm exact; on Do Not Disturb an urgent reminder rang and another one at the same minute did not; the phone switched off a minute before a reminder showed it when it was on again, once, not in the quiet hours, and in the words of the next day when it came back after midnight. Two situations with two people check the day a buyer is to pay by on a real PostgreSQL: whatever the order, the server never brings back a day that the other phone took away, and the owner chooses when the earlier app came first.

## Version 0.6.0, sent on 2026-12-28

Version 0.6.0 of the app, with the owner's approval. Nothing changed on the hosted project: it had migrations 0026 to 0030 and the new `send-reminders` already.

- **What it brings.** The bell with the list of what each person was told, what each one chooses to hear and when, urgent alerts, the hour, the reminder, the person and the return of a task, and the day by which a buyer is to pay. The reminders of tasks are given by the phone itself.
- **The build.** Version 0.6.0 (code 7) was built from `819d263` with the `preview` profile, after 1,556 application tests and 1,273 database checks. What was going to be uploaded was compared with that commit first: the same files, and nothing private. The file that came back has the signature of 0.5.0, and two permissions more: the exact alarms, which nobody is asked for (`USE_EXACT_ALARM`, and `SCHEDULE_EXACT_ALARM` up to Android 12). The receiver of `plugins/missed-reminders` is in it, in the place of the one of the package.
- **The packages.** Eight packages of Expo had a small update waiting. None of them concerned this app on Android, so the versions that had been tested were kept.
- **The update.** On the virtual phone of this computer (Android 17, without a connection) it was installed over 0.5.0. It opened without an error, also after the phone was started again, and kept the language chosen in the old version. Nobody signed in there.
- **Sent.** The same file went through Firebase App Distribution to the owner alone. The reviewer keeps 0.1.0.
- **Still open.** Everything on a physical phone: a push, the bell, the reminders with the app closed. The steps are in [Notifications](NOTIFICATIONS.md#trying-it-on-a-phone).

## Deployment of 2026-12-28: what people are told

The `send-reminders` function and migrations 0026 to 0030 on the hosted project, with the owner's approval. No version of the app was built.

- **What it brings.** The server looks every minute for something to tell, and sends what is urgent by itself. The summary of 07:00 UTC comes from that run too, in the place of the call of each day: it names what there is to see to, the tasks included, where it used to give numbers. Version 0.5.0 gets both.
- **Before.** The 19 farm tables, the private ones, the functions and the call of each day were copied to a file on the owner's PC, this time with the push registrations, as 0028 adds to them. A second reading gave the same. The five files were rehearsed on that copy in memory: they took less than a tenth of a second together, and every row stayed as it was. The minutes and the morning after were played through on it: nothing rings at first, and the next summary goes to the phones that the call of the day would have written to. Then people with version 0.5.0 registered a phone, added and did a task, used up a feed, sold a sheep and took the sale back, and a worker still saw no price.
- **The function first.** Version 5 of `send-reminders`, downloaded again: the same five files. It starts, and refuses a call without its key.
- **During.** The dry run named 0026 to 0029, with 0030 put aside, and then 0030 alone. The tool took 30 and 14 seconds. A visitor kept asking the API meanwhile: 113 answers, all as usual, the slowest after 4.2 seconds.
- **After.** Every record is as it was, moments included, and the new columns say nothing yet. The columns, constraints, indexes, triggers, policies and functions, and who may use them, are the same as in the tested database; the one extra function, `rls_auto_enable`, comes with the project. A visitor reaches none of the new tables and functions. The security advisor has no errors, the same four warnings and the one that was expected (`release_phone`). The public types were generated again, with additions alone.
- **The first quarter of an hour.** The run of each minute started by itself: 16 runs, none failed, the slowest took 73 milliseconds. Nobody was told anything, as nothing changed in the farms meanwhile. Everyone is down for the summary of the next morning.
- **The first summary**, on 2026-12-29, left at 07:00:10 UTC. The push service took it for one phone; a second registration was of an app that is no longer there, and the server forgot it. Whether it showed is to be seen on the owner's phone.

## Version 0.5.0, sent on 2026-12-26

Version 0.5.0 of the app, with the owner's approval. Nothing changed on the hosted project, in the sync or in the database of the phone.

- **What it brings.** The reports, as PDF and Excel files: the money, the flock, and the page of one sheep. Long lists are written faster.
- **The build.** Version 0.5.0 (code 6) was built from `311adb5` with the `preview` profile, after 1,348 application tests and 1,042 database checks. What was going to be uploaded was compared with that commit first: the same files, and nothing private. The file that came back has the signature and the permissions of 0.4.0.
- **The update.** On the virtual phone of this computer (Android 17, without a connection) it was installed over 0.4.0. It opened without an error, also after a restart, and kept the language chosen in the old version. Nobody signed in there: the reports themselves were made on the virtual phone in Expo Go, not in this file.
- **Sent.** The same file went through Firebase App Distribution to the owner alone. The reviewer keeps 0.1.0.
- **Still open.** A physical phone: a report made there, and sent through WhatsApp.

## Version 0.4.0, sent on 2026-12-26

Version 0.4.0 of the app, with the owner's approval. Nothing changed on the hosted project: it had migrations 0024 and 0025 already.

- **What it brings.** The cleaning in one place, the washing of the sheep, who did what, the money of the farm with what the buyers still owe, and the fixes of issues 42 to 45.
- **The build.** Version 0.4.0 (code 5) was built from `c3f894f` with the `preview` profile, after 1,288 application tests and 1,042 database checks. What was going to be uploaded was compared with that commit first: the same files, and nothing private. The file that came back has the signature and the permissions of 0.3.0.
- **The update.** On the virtual phone of this computer (Android 17, without a connection) it was installed over 0.3.0. It opened without an error, also after a restart, and kept the language chosen in the old version. Nobody signed in there.
- **Sent.** The same file went through Firebase App Distribution to the owner alone. The reviewer keeps 0.1.0.
- **On a physical phone.** The owner updated his own phone on the same day, and said that it seems fine. The steps of the [device test plan](DEVICE-TESTS.md) were not gone through.
- **Still open.** The other phones of a farm, which should get the version together: their addresses are the owner's to give.

## Deployment of 2026-12-26: the money of the farm

Migration 0025 on the hosted project, with the owner's approval. No version of the app was built, and no notification was sent.

- **What it brings.** The table of the money, which only the owner of a farm reads and writes, and beside the price of a sale what was received on the day and who owes the rest. `send-reminders` stays at version 4: it knows nothing of money.
- **Before.** The 17 farm tables and the private ones (without the push registrations) were copied to a file on the owner's PC. The dry run named 0025 alone. The file was rehearsed on that copy in memory: it took 20 milliseconds and every row stayed as it was. Afterwards an owner could sell an animal with its price as version 0.3.0 does, a worker could take the sale back, its price was put away as before, and a worker could neither read nor write the money.
- **During.** The tool took 15 seconds. A visitor kept asking the API meanwhile: 51 answers, all as usual, the slowest after 2.6 seconds.
- **After.** Every record is as it was, moments included, and the new column is empty: a sale that was there counts as paid. The columns, constraints, indexes, triggers, policies and functions are the same as in the tested database; the one extra function, `rls_auto_enable`, comes with the project. A visitor reaches none of the tables. The security advisor has no errors and the same four warnings. The daily job at 07:00 UTC is active. The public types were generated again, with additions alone.
- **Still open.** Nothing on the server. Version 0.3.0 works as before and shows nothing of the money.

## Deployment of 2026-12-26: the washing

Migration 0024 on the hosted project, with the owner's approval. No version of the app was built, and no notification was sent.

- **What it brings.** The tables of the washing of the sheep, the name of whoever did something, and the washings in the morning summary. `send-reminders` stays at version 4: it reads the same columns as before.
- **Before.** The 15 farm tables (without the push registrations) were copied to a file on the owner's PC. The dry run named 0024 alone. The file was rehearsed on that copy in memory: it took 24 milliseconds, every row stayed as it was, and an owner could write a task and note work on an entry afterwards, as version 0.3.0 does.
- **During.** The tool took 12 seconds. A visitor kept asking the API meanwhile: 69 answers, all as usual, the slowest after 1.4 seconds.
- **After.** Every record is as it was, moments included, and the new columns are empty: nobody is named for what was done before. The columns, constraints, indexes, triggers, policies and functions are the same as in the tested database; the one extra function, `rls_auto_enable`, comes with the project. A visitor reaches neither of the two new tables. The security advisor has no errors and the same four warnings. The daily job at 07:00 UTC is active. The public types were generated again, with additions alone.
- **Still open.** Nothing on the server. Version 0.3.0 works as before, and what is done with it has its name from now on. It does not know the washings: one that comes back regularly, entered with 0.4.0, shows among its tasks as a cleaning called by the group of sheep. All phones of a farm should get the new version together.

## Deployment of 2026-12-25

Version 0.3.0 of the app, with the owner's approval. Nothing changed on the hosted project: it has had migration 0023 and version 4 of `send-reminders` since the day before.

- **What it brings.** The equipment, the cleaning, the fuel and oil, and the fixes of issues 36 to 41.
- **The build.** Version 0.3.0 (code 4) was built from `3a4bda7` with the `preview` profile. What was going to be uploaded was compared with that commit first: the same files, and nothing private. The file that came back has the signature and the permissions of 0.2.0.
- **The update.** On the virtual phone of this computer (Android 17, without a connection) it was installed over 0.2.0. It opened without an error, also after a restart, and kept the language chosen in the old version. Nobody signed in there.
- **Sent.** The same file went through Firebase App Distribution to the owner alone. The reviewer keeps 0.1.0.
- **Still open.** A physical phone: the first opening after the update with farm data on it, and what the [device test plan](DEVICE-TESTS.md) would show. Version 0.2.0 still works with the hosted project, with issues 36 to 41 and without the equipment.

## Deployment of 2026-12-24

Migration 0022 and version 0.2.0 of the app, with the owner's approval.

- **Before.** The rows of the farms (without the push registrations) were copied to a file on the owner's PC, and the file was compared with the server: no difference. The preflight found nothing. The dry run named 0022 alone.
- **After.** Every record is as it was, moments included. One private table with its trigger was added, which no API role reaches. The functions, columns, indexes, triggers and policies are the same as in the tested database; the one extra function, `rls_auto_enable`, comes with the project. The public types were generated again and did not change. The security advisor has no errors and no new warnings; it notes the fifth private table without a policy, which is intended.
- **The app.** Version 0.2.0 (code 3) was built from `f399e09` with the `preview` profile. On the virtual phone of this computer (Android 17, without a connection) it was installed over 0.1.0 (code 2). It opened without an error, also after a restart, and kept the language chosen in the old version. Nobody signed in there. The same file was sent through Firebase App Distribution to the owner alone; the reviewer keeps 0.1.0.
- **Still open.** A physical phone: the first opening after the update with farm data on it, and what the [device test plan](DEVICE-TESTS.md) would have shown. The owner decided to release without that session. An older app still works with the hosted project, but an undo of a care that two people reported is refused there.

## Deployment of 2026-12-22

Migrations 0012–0021 and the `send-reminders` function are on the hosted project, with the owner's approval. No version of the app was built or published, and no notification was sent.

- **Before.** The read-only preflight found nothing to settle. Supabase keeps no backup of this project, so the farm tables (without the push registrations) were copied to a file on the owner's PC and read back. The copy was compared with the server again just before the upgrade: no difference. Pictures were not copied; no migration touches them. There was no rehearsal on a private copy and no maintenance window; nobody had changed an animal since 16 December.
- **A first attempt stopped at the first statement of 0012 and changed nothing.** `supabase db push` puts no transaction around a file, and `lock table` needs one. The tests had sent each file in one piece, which is a transaction by itself, so they could not see it. The tests now apply a migration statement by statement, as the tool does. They failed with the same error (`25P01`), and passed once each of the ten files had its own `begin` and `commit`; nothing else in the files changed. Two checks were added: 688 database checks and 659 application tests pass.
- **After.** Every record is still there. Only the update moments of three completed checklists changed, as step 2 below foresees, and the new columns are empty. The functions, tables, columns, constraints, indexes, triggers, policies and access rights are the same as in the tested database; the one extra function, `rls_auto_enable`, comes with the project. The preflight finds nothing. The security advisor has no errors and no new warnings; it notes the four private tables without a policy, which is intended, as no API role reaches them. The public types were generated again: `sale_id` may be left out of a new animal, and nothing else differs.
- **Reminders.** Version 3 of `send-reminders` is active and refuses a call without credentials. The daily job at 07:00 UTC is unchanged.
- **Still open.** Physical phones and the release of the app. Two people who save at the same moment on a real PostgreSQL have since been tested on this computer, not on the hosted project (see the next section). The versions already installed show a stopped feed as still in use and do not ask the questions about care dates.

## A real account on the hosted project, at `aaa3bef`

The owner agreed to one short test there with two throwaway accounts, an owner and a worker. It ran on 2026-12-24 from 19:58 to 20:18 UTC: two phones with the app's own code on a computer, and the web version of the app in a browser as the owner's second phone. Every request was the app's own, with real sign-ins.

- **Result.** 61 of 62 checks passed: the accounts, joining by a code, the equipment, the cleaning and the fuel on both phones as the server has them, both people using fuel at the same moment, an answer that was lost and counted once, a purchase corrected in two ways and shown to the second person, issues 36 to 38, what the server refuses (a visitor, a deletion for good, another farm, a supply without a unit, the morning summary), the app's own sign-in screen, a usage typed in the app that reached both phones, and a removed worker who keeps nothing. The one that failed is issue 39.
- **The connection.** 1,077 requests were answered: half within 0.7 seconds, 95 of 100 within 3.4, the slowest after 18. Eight were cut on the way, and 7 of 55 syncs had to be done again. The computer has a weak Wi-Fi; nothing pointed at the server.
- **Afterwards.** Both accounts and their farm are deleted. Every table of the project, counted and compared row by row with a picture taken just before, is as it was. No notification was sent and no picture stored. A copy of the farm tables was made on the owner's PC before the test. The three faults below were found and fixed on this computer alone; the hosted project was not used again. The same test then ran against a whole Supabase server on this computer with the final code: 63 of 63 checks, the one that failed among them.

| Check                                               | At `aaa3bef` |        After |
| --------------------------------------------------- | -----------: | -----------: |
| Database (`npm.cmd run test:db`)                    |   839 passed |   839 passed |
| Application (`npm.cmd run test:local`)              | 1,094 passed | 1,107 passed |
| Two people at once (`npm.cmd run test:concurrency`) |     89 of 89 |     89 of 89 |
| Many phones (`npm.cmd run test:many-phones`)        |       Passed |       Passed |
| TypeScript, `npm.cmd run lint`, Prettier            |       Passed |       Passed |

### 39. A phone said false things while it read a farm

**FIXED AND VERIFIED** on simulated phones, in the browser and on the Android emulator, in `fce2f86`, `1e274f7` and `5be1a93`. It needs no migration and is in version 0.3.0. Version 0.2.0 has the fault, for the animals, the tasks and the feed.

- **Reproduction.** Right after signing in, the app said that the diesel was out of stock. There were 94.5 litres. A phone reads a farm table by table: the diesel had arrived, its purchases had not. The same gap was in every part of the farm. An animal was shown without its "Do not sell" and without its vaccine, a cleaning done today was 20 days late, a checklist looked like one thing to do, with its "Done" button, and before the animals came the app said "Nothing urgent" and "Add your first sheep". It lasted a second or more at each first sign-in and each time someone else entered something new, and for as long as the phone stayed offline when the connection dropped right there.
- **Change.** An entry is put on the phone once all that belongs to it is there. A new phone opens the farm at the end of its first reading, or after 20 seconds, or when the connection drops, with what has come. The app then says that a part of the farm may be missing, an empty list says so too in place of its usual words, and Home suggests no first steps. Someone who joins one more farm stays on the farm they are on until the new one is there; before, the app went to the first of their farms meanwhile.
- **Evidence.** A phone is looked at before every request of a first reading and of a later one, and after the connection was cut at each of them, as the owner and as a worker. Nothing is there without what the server has of it, and the screens say nothing that is not still so in the end. Which rows belong to which entry comes from the links between the tables of the server, so a later table is covered too. Of the nine new tests, four failed before the change, three are about what is new, and two protect an order that was right: an entry that another phone sends during the reading does not come alone. In the browser, 130 checks in English and in French look at every text the app shows, also for a few milliseconds; a build from before the change fails them with the sentences above. The other sixteen browser scenarios passed again (2,720 checks). Three of their checks had to be corrected: one waited for a sentence that only showed because of this fault, two looked a moment too early.
- **Limit.** Another phone sends an entry and what belongs to it in two requests. When a phone reads exactly in between, on a faster connection, the entry is alone there until its next sync. The next sync puts it right.

### 40. On Home, the three numbers of the herd were empty strips

**FIXED AND VERIFIED** on the Android emulator, in `a19d6ad`, and in version 0.3.0. Version 0.2.0 has the fault.

- **Reproduction.** On an Android phone of the usual width, the three cards on Home (sheep, lambs, pregnant) were as high as their margins, without a number or a word. It came with the layout for small phones, in `e3a7150`. A browser gives the cards their height, and a small phone or large letters use the other layout, so neither the browser checks nor the small phones of the emulator showed it. It was seen while issue 39 was checked on the emulator.
- **Change and evidence.** The cards have their height at every size. A check on the emulator now reads the three numbers. To look for the same fault elsewhere, 27 screens of the app were opened on the emulator with a farm that has something of everything, at the usual size as the owner and on the smallest phone with large letters as a worker, and looked at one by one. No other box was without its height; issue 41 was seen there.

### 41. In French or on a small phone, what stood beside a name took its room

**FIXED AND VERIFIED** in the browser and on the Android emulator, in `628ccfb`. It needs no migration and is in version 0.3.0. Version 0.2.0 has the fault, on the screens of the animals, the tasks and the feed.

- **Reproduction.** On the form of a mating, the tag number of the ram was written one letter under the other, and the card was as tall as the screen: the answer about the pair ("No known shared ancestor") stood between it and the cross. In French this was so on a phone of the usual width. In the list the ram is picked from, the tag numbers were cut to "#01…". On a phone 360 wide, a vaccine or a product was broken in two ("Oxytetracyclin-e"), as was the button "Distributio-n", and "Toute la ferme" ran out of its button. With large letters the same happened to the tasks, the breeding of the herd and the members. With letters twice as large, the most a phone offers, the Farm tab at the bottom left the screen.
- **Change.** A chip or a button stands beside the words of a row while they keep their room, and goes under them otherwise. The answer about a pair is under the ram. Two buttons at the bottom of a screen first lose their icons, and then go one under the other. A chip, a title and the words of a button go on to a second line instead of being cut. The four tabs at the bottom share the width of the phone. At the usual width with normal letters the screens look as before. How much room a word needs is counted from the widths of the letters, because a phone does not say it before the word is drawn.
- **Evidence.** A new browser check opens 55 screens, in English and in French, at four widths (390, 360, 320 and 290, the room that letters 1.3 times as large leave on a phone of 360). It looks for broken words, words of the app that are cut, texts that leave their button or the page, and boxes without height. For that it lays the page out as a phone does where a browser is kinder, so it finds issue 40 as well. The version before fails 183 of its 552 checks, this one none. 32 screens were then looked at on the emulator, in French, on the smallest phone with letters 1.3 times as large and on the most common one. That showed a fault of the first correction which the browser had not: the check now lays out that case as a phone does too, and failed until it was right. The seventeen other browser scenarios passed again (2,850 checks); four of their checks looked a moment too early and were corrected.

## The money of the farm, for version 0.4.0

The money of the farm and what the buyers still owe are built and checked on this computer: migration 0025 and the records in `62a7ec3`, the screens in `2b26f9d`, the tests with several people in `cb41fe0`. The migration is on the hosted project since 2026-12-26; the app has it since version 0.4.0.

- **What it adds to the sync.** One table that only the phones of the owner read, hold and send, and the terms of a sale beside its price. What something cost is under the id of that very thing: two phones that both type it write one row. It waits until the farm has that thing, and leaves the phone with it when it is given up. A payment belongs to the terms of one sale, which stay when the day of the sale is corrected. When the sale is taken back, its payments count nowhere until the owner says what they are.
- **Two phones of the owner.** Two amounts for one thing, an entry corrected on one phone and taken back on the other, two versions of what a buyer paid: the first one stands, and the second person sees both and says which is right. A note goes with an amount from the other phone. Two payments noted at the same moment both count, and the owner is told that it is more than the price: nobody can tell one payment noted twice from two.
- **Earlier versions of the app.** Version 0.3.0 works with the new server and shows nothing of this. A price that it corrects leaves the terms of the sale. A sale that it records anew has none: on a phone with 0.4.0 the owner is asked whether something is still owed.
- **Found before any release.** A phone that was updated while a price waited on it had not read the terms of that sale yet, and would have sent that nobody owes anything. The test of the upgrade showed it. The terms now go with a price only when this phone has changed them.

| Check                                               | At `cd3e65f` | At `cb41fe0` |
| --------------------------------------------------- | -----------: | -----------: |
| Database (`npm.cmd run test:db`)                    |   955 passed | 1,042 passed |
| Application (`npm.cmd run test:local`)              | 1,212 passed | 1,288 passed |
| Two people at once (`npm.cmd run test:concurrency`) |   410 passed |   490 passed |
| Many phones (`npm.cmd run test:many-phones`)        |       Passed |       Passed |
| TypeScript, `npm.cmd run lint`, Prettier            |       Passed |       Passed |

The many phones ran five times, with 6 to 26 phones on one to five farms: up to 22,600 things that people had said last were looked up on the server after each run, the two phones of each owner showed the same money, and the phones of the workers none. The browser went through the money as the owner and as a worker, in English and in French (234 checks), and through every other scenario again. The scenarios that answer in place of the server did not know the new table, and one still expected Finance to say "Soon": they were corrected.

### 45. What was wrong in a form could stay out of sight

**FIXED AND VERIFIED** in the browser and on the Android emulator, in `9e16bf0`. It needs no migration. Version 0.3.0 has the fault.

- **Reproduction.** Save is at the end of a form, and what it says is missing stands under a field further up. The form went back only when a message made it taller, and then to the start of the part that the field is in. A message that takes the place of a hint of the same height did not move it, and one that was low in a long part stayed under the edge. On a small phone Save then seemed to do nothing: seen in the new form of a sale, in French, and in the form of a supply when a quantity is not one.
- **Change and evidence.** The field itself tells the form that it has a message, and the form shows the first of them. The browser check that saves an empty form in the room of the smallest phone now also saves these two: they failed before the change. All 33 forms pass, as the owner and as a worker, in English and in French (552 checks). On the emulator, a price that is missing comes back on the screen of the smallest phone.

## Seen while the washing was checked, at `4e2050b`

The cleaning in one place, the washing of the sheep and who did what are built for version 0.4.0. Their checks showed three faults that were there before. All are in the app alone, need no migration, and are in version 0.4.0. Version 0.3.0 has the faults.

### 42. A care kept on the card was refused once more, and its "Do not sell" was hidden meanwhile

**FIXED AND VERIFIED** on simulated phones, in `880f700`.

- **Reproduction.** Someone ticks an animal for a treatment, and the answer gets lost. Another person reports the same treatment with a "Do not sell" day, so the farm asks which of the two is right. A third one takes the tick back: the farm has the treatment as removed, with its question. The first phone is then told that its tick was refused, and offers to keep the treatment on the card of the animal. That was refused in its turn, because the farm takes no other date while it asks about the dates. The person was told each time, so nothing was lost without a word. But until they settled it, the phone they had kept the treatment on showed no "Do not sell" for that animal. In one run out of forty with many phones, one phone had kept a refused line in the end, most likely for this reason. A program that plays short days on one farm with bad connections, ticks and undos only, met it once in about 3,000 days, and that day gave the exact order.
- **Change and evidence.** What the farm asks about holds what this person reported already. Kept on the card, the treatment comes back as the farm has it, with the question and the longer "Do not sell", at once and also without a connection. Then anyone can answer. When the person had typed another date since, which the farm does not know, they are asked as before, and their date is kept. Of the four new tests, one failed before the change and three are cases that were right already. The same day passes now, and so do 5,294 other days, two thirds of them with an answer lost in two requests out of five: 12,020 refusals were settled there, 1,164 of them by keeping the care on the card, and none came back.

### 43. Five forms ended under the keyboard

**FIXED AND VERIFIED** on the Android emulator, in `59c2f3b`.

- **Reproduction.** On the forms of a sheep, a birth, a mating and a task, the part above the keyboard was counted too tall by the height of the status bar (52 units on the emulator, 24 to 50 on most phones). The field being typed in could be half hidden, and "Save" could not be reached by scrolling while the keyboard was open. These forms give their place to the flock while an animal is picked. For that they stand in a box of their own, and React Native counts from that box, not from the top of the phone. It is so since 2026-12-14: the form of a sheep had been checked with the keyboard before that box came, and the three others had only been looked at. The new form of a cleaning was made in the same way, and its check on the emulator showed it.
- **Change and evidence.** The box says how far from the top of the phone it starts. On the smallest phone, the five forms and the two of a washing day end where the keyboard starts, every field is whole above it, and "Save" is reached: 193 checks, part of them with large letters and the three buttons of the phone.

### 44. On a small phone, a form opened further down, and a checklist moved under the finger

**FIXED AND VERIFIED** in the browser and on the Android emulator, in `59c2f3b` and `16b752e`.

- **Reproduction.** In the room that the smallest phone has with large letters, the forms of a sheep and of a birth opened 142 and 285 units further down: the photo, the ewe and the day of the birth were above the edge. What is scrolled into view when it appears (a message, a question) also counted when it was there from the start. And on a checklist, the strip "Sending 1 change…" came above the animals after each tick and went away a moment later: the next animal moved by almost a row, and a quick second press could take the first tick back.
- **Change and evidence.** A form opens on its first question, and what is chosen in it stays where it was pressed. The strip about the sync stands above the buttons on a checklist. A new browser check opens 27 forms in the room of that phone, presses each of their choices, and saves the empty ones: 448 checks, as the owner and as a worker, in English and in French. The version before failed ten of the 112 checks of the owner in French.

## Many phones for a while, at `a97c734`

The owner asked to test how stable the server is before the next version of the app is built. The hosted project was only watched and read: nothing was written there, and it got no load. The rough part ran on this computer, on a whole Supabase server with made-up animals.

Until now the tests played one situation at a time. The new one, [`many-phones.test.mjs`](../supabase/tests/many-phones.test.mjs), lets the people of several farms do whatever comes to mind on phones of their own, while requests are lost, arrive late, or are answered by something else than the server. It showed three faults, all in the app alone. They are **FIXED AND VERIFIED** on simulated phones, and need no migration. Version 0.2.0 has issues 37 and 38, and issue 36 on the health card; version 0.3.0 has none of them. The fixes are in `aa4fdc6` (issue 36), `21ed6cd` (issue 37) and `96bfe92` (issue 38), the tests on the server in `3645fb4`.

| Check                                               |           At `a97c734` |               After |
| --------------------------------------------------- | ---------------------: | ------------------: |
| Database (`npm.cmd run test:db`)                    |             839 passed |          839 passed |
| Application (`npm.cmd run test:local`)              |           1,078 passed |        1,094 passed |
| Two people at once (`npm.cmd run test:concurrency`) |    88 of 89 situations | 89 of 89 situations |
| Many phones (`npm.cmd run test:many-phones`)        | Shows issues 37 and 38 |              Passed |
| TypeScript, `npm.cmd run lint`, Prettier            |                 Passed |              Passed |

Of the 16 new application tests, 11 failed before their fix; the other five are the orders and cases that were right already. No existing test was removed. Two were adapted to issue 36: the rule that a phone never sends the moment a row was made now names the two tables that do, and the imitation of an old app leaves that moment out, as that app did.

### 36. Of two notes of one day, the phone that synced last decided which one counted

- **Reproduction.** A tool is broken. One person repairs it at noon and another finds it broken again in the evening, both without a connection. When the evening's phone synced first, the tool counted as repaired on every phone and in the morning summary, and nobody was reminded. In the same way, two people note the same vaccine for one animal on one day, one with the day of the next dose and one without: the order of the syncs decided whether there was a reminder.
- **Change and evidence.** Two notes of one day are ordered by the moment they were noted. The phone kept that moment and did not send it, and the server put the moment of arrival in its place. It now goes with a note of the equipment and with an entry of the health card. Tested in both orders and with both contents, on both phones and in the order the morning summary reads. The care of a tick on a checklist is still dated by the server.
- **Limit.** The clock of a phone can be wrong. A note about the equipment that is written after having seen another one always comes after it; two notes that knew nothing of each other are ordered by the two clocks.

### 37. An undo could take away a care that its phone had not read

- **Reproduction.** A phone reads the farm table by table: first the care, later the checklists. When someone ticks an animal in between, the line of the checklist arrives without the care it names. The checklist said done, the card of the animal had no "Do not sell" warning until the next sync, and this sync said that all was well. When the person took the tick back there, the undo did not say that its care had never been seen. The farm removed that care, also when someone had made its withdrawal longer in the meantime, and nobody was asked.
- **Change and evidence.** A sync that finds a line whose care is missing reads the care again before it ends. When the connection is gone by then, the undo names only the version of the line. The server, with the rules it has, then refuses it when anybody has changed that care since it was given, and the person is asked. A care that nobody touched is removed as before. Tested with a tick that arrives between the two readings, with the connection cut after it, with and without a correction. Many phones over bad connections met this in two of the first six runs.

### 38. Something written on the care of a refused tick waited for ever

- **Reproduction.** Someone ticks an animal and writes a note on its care, or another date, while the farm is refusing that tick because the animal has just left the flock. The tick was marked as refused and its care stayed among what waits for a connection. The care of a tick only goes together with the tick, so it was never sent, and the phone said "1 change waiting" and tried again every minute. Nothing was lost: settling the refused tick ended it. The same happened when the care of a refused tick was corrected on its card and could not be recorded by itself.
- **Change and evidence.** The care is refused with its tick, with what was written on it. A correction of the care of a refused tick gives both another try, together. Tested with a note and with a date, kept on the card or given up, and with an animal that comes back to the flock. The run with many phones that showed it now says which row waits, and why.

### What ran on the server on this computer

- **Two people at once.** Fifteen new situations make 89: the equipment, the cleaning and the supplies (12), and a purchase of fuel over a bad connection (3).
- **Many phones.** Five phones per farm, and a vet who works on all of them. The longest run with the final code: 31 phones on six farms for eight minutes, 28,195 requests. 2,295 of them went wrong on the way, the app was closed 314 times in the middle, and the database was ended once and started again three seconds later. All phones were in step after one more sync each. 59,968 last words were looked up, and nothing was lost. Then 100 new phones read a whole farm each at the same moment: half of the 1,923 answers came within 25 milliseconds, the slowest after half a second. Three shorter runs with other choices passed as well, one of them with the choices that had shown issue 38.
- **What is checked in the end.** Each phone holds what the server holds. The last thing a person said of every row has been on the server, or stands in a question, or is refused in view of that person. The server holds nothing that nobody said, and no row twice. Every refusal can be settled, and then all phones show the same lists, reminders and stocks; what is left of each feed and supply equals a sum made by the server.
- **With the version that is out.** Every second phone ran the code of version 0.2.0 (`f399e09`) in the same farms, on the server with 0023: 21 phones for three minutes, 14,213 requests, the same checks, nothing found. That run is not kept as a test.
- **The screens** did not change. The browser checks of the checklists, the health cards and the equipment ran again with the new code, in English and in French: 572 passed. The exports for Android, iOS and the web passed.

### What was seen of the hosted project on 2026-12-24

- It has been running since 2026-12-12 without a restart, with 7 or 8 of its 60 connections in use. No two requests have ever blocked each other for good since the counting began on 2026-11-19, and nothing waits for a lock. The database has 13.4 MB. The 31,158 questions of the app until now took half a millisecond on average.
- The daily job ran nine times out of nine. The [preflight](../supabase/tests/stabilization-preflight.sql) finds nothing to settle.
- Seen from the owner's PC, the server answers in 0.2 to 0.6 seconds, and some new connections are cut before they begin. So are those to other sites in the same second: it is the internet connection of that PC, not the server. The app then says that there is no connection, keeps what was typed, and sends it at the next sync.

### Limits

- No physical phone was used, and nobody signed in to the hosted project. A sync of the new tables with a real account was seen there afterwards: see the section above.
- **The plan of the hosted project.** It is the Free plan of Supabase. A project with little use for a week is paused, and then answers no phone until its owner resumes it; the owner gets an email a week before. Supabase makes no backup of it either. The phones keep what is typed while the server is away. The owner decided on 2026-12-24 to stay on this plan for now. A paused project is woken up in the Supabase dashboard with "Resume project", for up to a year, with all its data. A copy of the farm tables is made by hand on the owner's PC, at least before each change of the hosted project; the pictures are not in it.
- The many phones share one clock and take no pictures. The database was ended by stopping its program, not by a power cut of the machine.

## Two people at the same moment, at `cda7eb8`

Until now nearly all the rules of the server had run only on a database in memory, which finishes one person's change before it begins the next. They now also run on a whole server on this computer (Supabase in Docker, with PostgreSQL 17.12 and PostgREST 16.7), with made-up animals and no link to the hosted project. Two phones save at the same moment there, and requests fail on purpose. This showed nine faults. Most of them need no second person at that very moment: a lost reply, or a day without a connection, is enough. A tenth, issue 35, was seen in the pictures of the browser checks.

Issues 26 to 28 are **FIXED — MIGRATION DEPLOYED 2026-12-24**: they need migration 0022 and the app that goes with it. Issues 29 to 35 are in the app alone and are **FIXED AND VERIFIED** on simulated phones. They are in `394fe86` (the rule on the server, the sync, the screens and the tests), `2ca46db` (the sex of an animal), `d9ba4c3` (the workers), `df42957` (the rows of choices) and `5584a3c` (the tests on the server). The phone's database stays at SQLite v14.

| Check                                               |        At `cda7eb8` |               After |
| --------------------------------------------------- | ------------------: | ------------------: |
| Database (`npm.cmd run test:db`)                    |          688 passed |          747 passed |
| Application (`npm.cmd run test:local`)              |          659 passed |          973 passed |
| Two people at once (`npm.cmd run test:concurrency`) | 62 of 74 situations | 74 of 74 situations |
| TypeScript, `npm.cmd run lint`, Prettier            |              Passed |              Passed |
| ESLint on `src` and `supabase`, tests included      |          0 warnings |          0 warnings |
| Local Expo exports                                  |   Android, iOS, web |   Android, iOS, web |
| Browser, English and French                         |        1,396 checks |        1,766 checks |

Of the 314 new application tests, 304 can run on the code of `cda7eb8`: 229 fail there, and the other 75 pass and stay as controls. The other ten test a part that did not exist. The test with two people at once did not exist either; played on that code, it goes wrong in 12 situations: the price of a sale (3), a checklist (1), two reports (1), an answer (1), a care taken away (4) and a bad connection (2). 59 database checks are new. No existing test was removed or weakened. One database check asked the clock whether a transaction was left open and could fail by chance; it now asks the database.

### 26. An undo could take away what someone else had reported

- **Reproduction.** Two people tick the same animal for the same care while offline. That is one care, so the second report agreed with the first and left no trace. The first person then unticks the animal, or removes the care on its card once the task is gone, on a phone that has not read the farm since. The event went, with the other person's report and the "Do not sell" warning, on the server and on both phones, and nothing was waiting or refused. On the real server it also happened when a report and a removal arrived together. An undo that was sent again after a lost reply could also remove a care that someone had corrected or kept meanwhile, and ticking again after a refused undo could give a second event.
- **Change and evidence.** 0022 notes each report that an event already holds, in a private table that no app can read, and gives the line of the checklist a new version, which every phone then reads again. An undo or a removal decided on an older version is refused, and the person is told that someone else also ticked the animal or changed its care. Decided with both reports in view, it removes the care for everyone. A report now holds the event before it is compared with it. An undo that follows a tick without a reply reads the line first.
- **Limit.** An app from before this version does not say what it had in view: its undo of a care that two people reported is refused, and nothing is lost. Two people who tick a task without care leave no trace of the second tick.

### 27. Dates typed on the card before the tick was sent were not that person's report

- **Reproduction.** Two people tick the same animal offline, and one of them changes "Do not sell until" to a later day on its card. Sent second, that day never reached the farm: the event kept the day of the plan, the phone dropped its own version, and nobody was asked. When only one person had ticked the animal, the app asked that person to confirm their own date.
- **Change and evidence.** These dates are now what the person reports. By themselves they ask nothing. Beside another report, or a plan that changed meanwhile, a difference is a question whichever phone syncs first, with the later withdrawal and the earlier next care in the meantime. Tested with a later withdrawal, an earlier one, none, and another next care, with and without a lost reply. A note typed on the card of the second report stays on its phone, to be copied.
- **Limit.** When someone has corrected the care on its card after the first tick was synced, that correction stands: a second tick that only repeats the plan asks nothing.

### 28. A checklist made for an animal that was just leaving stayed open on the farm

- **Reproduction.** On the real server, one person makes a checklist for an animal while another marks that animal as sold. Neither request saw the other, and the farm's row of the task stayed open with nothing left to do on it. The phones work out by themselves when a checklist is finished, so no screen showed it.
- **Change and evidence.** A new line of a checklist now holds its animal until it is written: one of the two requests waits for the other, and both orders end the same way.

### 29. Amounts and corrections were lost without a word after a bad connection

- **Reproduction.** The reply to a change is lost, someone else changes the same thing, then the first person changes it again. The phone took the other person's value as the base of its own new change and wrote over it, with nothing refused. A new weight, a new animal and a second detail typed later behaved the same way. A cost that one owner corrected and the other cleared lost one of the two, in both orders. A purchase price could land on the row that the farm had put away with a sale taken back on another phone, and was gone from every screen.
- **Change and evidence.** What the farm had, what this phone sent and what someone else wrote are now kept apart, with all the rules in one place, [`merge.ts`](../src/lib/sync/merge.ts). What this phone sent is its own change and no conflict. What someone else wrote on the same thing is for a person to settle, with both values kept. A cleared amount is a decision like any other.

### 30. The app asked about things that nobody else had changed

- **Reproduction.** One person corrects the same weight again and again on a bad connection, records a new sale or takes one back with its price, or changes a task right after ticking an animal on it: the app said that another device had changed the value. The same happened when two people had changed different things and the second try failed, when a change was tried without any connection (common in the field), when something was typed while the app was sending, when two people made the same decision (removing an animal or a worker, marking a task done, clearing a cost), and when the database gave a request up.
- **Change and evidence.** The rules of issue 29 know what is this phone's own. A change whose animal or task still has an unsent change waits for it. The same decision by two people is one decision. When nothing was heard from the server for five seconds, a small reading goes ahead of the change ([`connection-check.ts`](../src/lib/sync/connection-check.ts)): without an answer to it the change is not sent, and the phone knows that it did not arrive. A request that the database gave up changed nothing.
- **Limit.** If a request was really on its way when the connection dropped, and someone else changed the same record meanwhile, the phone cannot know whether its own change arrived, and asks.

### 31. A tick, its undo and its care went wrong after a lost reply

- **Reproduction.** The care of a removed task, taken off the card, came back at the next sync. A correction by someone else was hidden, or undone, while a tick had no answer. Several taps in a row on one animal were called someone else's change. Taking a tick back while a correction of its care was on its way was refused, and so was removing a care right after its task. A late answer to a question brought back a care that someone had removed.
- **Change and evidence.** A line of a checklist has at most one request without an answer: the phone reads the line before it sends the next one. The removal of a care waits for the removal of its task. An answer never changes a removal.

### 32. One undone tick counted as two changes

- **Reproduction.** A tick taken back before anything was sent, or an undo whose reply was lost followed by more taps, was counted as two changes.
- **Change and evidence.** A tick taken back before it was sent leaves nothing to send, and an undo counts once with the taps after it.

### 33. What depends on an animal stayed refused after the animal was settled

- **Reproduction.** The server refuses an animal (its tag number is taken), and with it the price of its sale, a mating, a lamb's sire or a tick. Once the animal was corrected, or the farm's version taken, the others stayed refused, each to be settled by hand.
- **Change and evidence.** They follow by themselves once the animal is settled, and no question remains about a price when neither side has a sale any more. An animal that a recorded mating names now keeps its sex, as one with offspring does, and the form says so.
- **Limit.** The server checks the sex when a mating arrives, not when a sex is changed after it. A sex corrected on a phone that does not know of the mating yet is accepted beside it, and the form lets the sex be put right.

### 34. A worker who joined during a sync was missing from the number on the Farm tab

- **Reproduction.** A worker types the code while the owner's app is reading the farm. That reading had already passed the members, and none followed. The change of issue 17 that lets screens share a sync had reopened this.
- **Change and evidence.** When a code on the screen has been used, another sync follows. Checked in the browser in both languages.

### 35. Three rows of choices started at the very edge of the screen

- **Reproduction.** On the form of a purchase or a feeding, on the form of a task and in the history of the feed, the row of choices started at the left edge of the screen and not with the page, and its arrow was half cut off. In the card of a task that writes on the health cards, the row stuck out of the card. All of it is older than this work.
- **Change and evidence.** The rows start with the page. The four kinds of care of a task are all in view inside the card, as on the form of a health event. Measured and looked at in the browser in both languages.

### What ran on the server on this computer

- **The situations.** [`concurrency.test.mjs`](../supabase/tests/concurrency.test.mjs) starts its server itself and plays 74 situations: the family tree (4), an animal (7), breeding (7), a sale and its price (9), feed (5), a checklist (10), two reports of the same care (5), the answer to a question about a care (3), a care taken away (5), an older version of the app (2), a bad connection (15) and an invitation (2). In 56 of them two people save at the same moment. The other 18 are about a request that arrives late or twice, or a code that is used twice.
- **How the 56 are played.** Always on a new farm. First one person after the other, in both orders: this gives the two results that are allowed. Then, in 54 of them, a third connection holds a row that both need until both requests wait for it, in both orders. Then at once, again and again. However close the two were, the farm must end like one of the two orders. Both phones then show what the server holds, nothing waits, what is refused is shown to the person, and another round of syncs changes nothing.
- **The result.** With `ROUNDS=50` all 294 results passed. The 56 pairs met 50 times each, 2,800 times in all, and no reading had to be repeated.
- **An earlier long run** had failed in three situations. In two of them, about the price of a sale that is taken back and made again on the same day (issue 30), the fault showed only after many repetitions. In the third the connection between the test and Docker had dropped once in about 300,000 requests, which is not a fault of the app: the test now repeats such a reading and says so.
- **Requests that fail on purpose.** In 55 situations, each request in turn got no answer, lost its answer, or was given up by the database while the other phone synced: 983 runs, nothing lost without a word, and 38 questions where the phone truly cannot know. On the database in memory, 2,292 runs in which each request in turn failed and 4,880 random sequences for one and two people ended without a fault. These explorations are not kept as tests; each fault they found has one.
- **The other suites.** On a PostgreSQL 17.12 of its own, without Supabase, the 747 database checks and the 599 application tests of the sync passed. Through the real API of the local server, 825 application tests passed; they read 82,879 pages and sent 2,808 changes.

### Limits

- No physical phone was used. The upgrade of a phone's own database from SQLite v9 to v14 has only run in the tests on this computer, and once on its virtual phone, without farm data.
- The app needs 0022: with the migrations up to 0021 alone, 62 of the 995 application tests fail. An undo can still take away what someone else reported, dates typed on the card before the tick was sent are not that person's report, and a care whose task is gone cannot be removed from the card.
- **Decided by the owner on 2026-12-23.** An animal is ticked and synced, and then someone makes the "Do not sell" date of the task longer. The care of that animal keeps the shorter date, because a changed plan applies to the animals that are not ticked yet. Nobody was told. Since `7feec45` the checklist has both days under that animal, on every phone (see Checklist care in the [specification](SPEC.md)). In the other order, a tick made without knowing of the longer date, the app asks.
- A purchase recorded on another phone for a feed that is being removed leaves the screens with that feed, and nobody is told. The row stays in the tables. In the same way, a price typed on one phone for a sale that another phone takes back, or puts on another day, is put away with that sale: the farm keeps the amount, but no screen shows it.
- A tick that is taken back while its first request is still on its way is refused as if someone else had reported the care. The care and its warning stay; after "Use farm version" the animal can be unticked again.
- When one phone has this version and the other an earlier one, two ticks at the same moment can leave two active cares. All phones have to be updated together.
- Two people who record the same sale on the same day are asked, although they agree; "Use farm version" also gives up a price typed on that phone.
- When a purchase and a sale amount wait together and only the purchase is in conflict, the review shows the sale amount as well.
- A worker's removal that never reached the farm is given up without a word if the owner's other phone renames that worker meanwhile.
- An answer to a question about a care that the same person changes after its reply was lost can come back as a question.
- A sync counts as under way while its pictures go up, which can take two minutes for a slow one.
- The rule of 0020, two accounts registering one phone at the same moment, was not played this way.

## Results through `37e80d1`

| Check                                                                     |     Original |                        After changes |
| ------------------------------------------------------------------------- | -----------: | -----------------------------------: |
| In-memory PostgreSQL, access and migration checks (`npm.cmd run test:db`) |   411 passed |                           464 passed |
| Application tests (`npm.cmd run test:local`)                              |   421 passed |      479 passed, 0 failed, 0 skipped |
| `npx.cmd tsc --noEmit`                                                    |       Passed |                               Passed |
| `npm.cmd run lint`                                                        |       Passed |                  Passed, no warnings |
| `npm.cmd run format:check`                                                |       Passed |                               Passed |
| Local Expo exports                                                        | Not measured |       Android, iOS and web succeeded |
| Isolated browser checks                                                   | Not measured | 532 passed across English and French |

The original tests were green before the fixes. The first 19 two-phone regressions then failed against that version. Further failing cases covered sign-out, migration constraints, late writes, lost acknowledgements, stale forms, photos, reminders and the UI. The first stabilization pass added 51 sync and domain scenarios, three photo cases, two notification cases, a calendar case and a request-coalescing case. The two-phone fixtures share only a PGlite instance, use a new farm per scenario and run the actual `syncAccount` on independent SQLite databases. They use two owner devices or an owner and worker, not two connections to a single SQLite file. Network tests include letting PostgreSQL commit before withholding its answer. A file-backed upgrade test closes and reopens the phone with an uncertain write.

Convergence checks compare the relevant SQLite rows to the server, verify waiting and refused counts, check that the worker has no price rows and compare the task counts. Deliberately disputed proposals must remain reviewable; an empty queue is not the goal in those tests. The existing price fixtures now establish a valid sale for sale-price tests. Authentication, push, storage and browser network responses were simulated. PGlite serializes statements; interleaved sends and multi-row transactions are not a substitute for a real two-connection lock test.

## Final verification of the follow-up

| Check                                                    |        At `37e80d1` |                           Local follow-up |
| -------------------------------------------------------- | ------------------: | ----------------------------------------: |
| Database (`npm.cmd run test:db`)                         |          464 passed |                                493 passed |
| Application (`npm.cmd run test:local`)                   |          479 passed |           512 passed, 0 failed, 0 skipped |
| TypeScript (`npx.cmd tsc --noEmit`), ESLint and Prettier |              Passed |                  Passed, no lint warnings |
| Local Expo exports                                       |   Android, iOS, web |                         Android, iOS, web |
| Browser (different scope)                                | 532 original checks | 156 targeted checks in English and French |

- The follow-up adds 29 database checks and 33 application cases, including 11 upgrade, interruption and restart cases in the [upgrade suite](../src/lib/sync/upgrade.test.mjs). The [two-phone suite](../src/lib/sync/reliability.test.mjs) still exercises duplicate ticks on upgraded devices, independent purchase/sale merging in both orders and removal after reinvitation. Earlier full runs timed out as the same test users accumulated every previous farm. Cases now have distinct test accounts; each pair of phones still uses the real access rules and sync. No test was skipped to meet the timeout.
- On a locally exported web app at 360 by 680 CSS pixels, 84 checks covered the new paths for both roles in both languages, plus 36 existing Health checks per language. Screens were inspected visually. This exposed overlapping care labels, an initially scrolled-off safety notice and a misleading confirmation label. After correction, labels fit their controls, both date sets were in view on entry, Health led to the checked animal's task, and owner review offered explicit keep/discard choices. The worker sale form had no amounts. One existing English Health pass was restarted after Edge stopped answering. Only completed runs were counted; they reported no console errors. This was not a rerun of all 532 earlier browser checks.
- The three local exports wrote their bundles and exited successfully; Expo reported forcing the shutdown of a lingering process after output. No APK was made. No emulator, physical device, real PostgreSQL connection pair or private data clone was used. The existing device and deployment gates below still apply.

## A feed no longer in use, at `3a7fb14`

Until now the only way to take a feed out of the stock was to delete it, which also took its purchases, its feedings and their cost out of the history. A feed can now be stopped, and used again. Status: **FIXED — MIGRATION DEPLOYED 2026-12-22**. It needs migration 0021 and SQLite v14, in `a8393c6` (the rule on the server, the sync and the tests) and `21ac93a` (the screens).

| Check                                          |      At `3a7fb14` |             After |
| ---------------------------------------------- | ----------------: | ----------------: |
| Database (`npm.cmd run test:db`)               |        673 passed |        686 passed |
| Application (`npm.cmd run test:local`)         |        649 passed |        659 passed |
| TypeScript, `npm.cmd run lint`, Prettier       |            Passed |            Passed |
| ESLint on `src` and `supabase`, tests included |        0 warnings |        0 warnings |
| Local Expo exports                             | Android, iOS, web | Android, iOS, web |
| Browser, English and French                    |      1,370 checks |      1,396 checks |

- **What stays and what goes.** A stopped feed leaves the stock, the low-stock reminders (on the phones and in the daily job) and the choice of a new entry. Its purchases and feedings stay in the history, can still be corrected, and count in the owner's feed cost. A worker can stop a feed and reads nothing about cost.
- **Two phones.** Two people who stop the same feed offline on different days made one decision: the first day to arrive stands and nobody is asked. A purchase entered on the other phone meanwhile is kept. A deletion wins over a stop in both orders. A lost reply does not stop a feed again after someone took it back into use. With the rule for two days turned off, its three tests fail.
- **A changed fixture.** The test of a question asked before 0016 runs the app of today against a server that stops at 0015. Its server now also has the column of 0021. Its assertions are unchanged.
- **Limit.** An app from before this version shows a stopped feed as still in use. No physical phone was used.

## Second audit follow-up at `fb8d1ea`

An audit of what the care-decision work had not covered (animals, weights, breeding, feed, pictures, requests, reminders and large text) reproduced eight more faults. Each has a check that failed before its fix. They are fixed locally in `339b264` (the reminders and the rule on the server), `ed352db` (the requests), `dfc2d6a` (the texts) and `51c2a68` (the forms, births, feed and pictures). Issue 24 is **FIXED — MIGRATION DEPLOYED 2026-12-22** and needs migration 0020; issue 22 is fixed locally and needs the function to be deployed. The others are in the app alone. The phone's database stays at SQLite v13.

| Check                                          |      At `fb8d1ea` | After the follow-up |
| ---------------------------------------------- | ----------------: | ------------------: |
| Database (`npm.cmd run test:db`)               |        664 passed |          673 passed |
| Application (`npm.cmd run test:local`)         |        632 passed |          649 passed |
| TypeScript, `npm.cmd run lint`, Prettier       |            Passed |              Passed |
| ESLint on `src` and `supabase`, tests included |        0 warnings |          0 warnings |
| Local Expo exports                             | Android, iOS, web |   Android, iOS, web |
| Browser, English and French                    |         92 checks |        1,370 checks |

No existing test was removed or weakened.

### 18. A form left open wrote back what someone had corrected

- **Reproduction.** The form of an animal, a weight, a mating, a feed or a feed entry is open while a sync brings another person's correction. Saving sent every field as the form had been opened, so the correction was undone without a word. Issue 16 had closed this for health and tasks only.
- **Change and evidence.** Only what the person changed is written, so corrections of different things both stay. When both changed the same thing, the form says so and saves nothing. A weight that the server refused no longer takes the day of an accepted one.

### 19. A birth could be taken back or entered twice

- **Reproduction.** The form of a mating, open while the birth was recorded on another phone, put the mating back to pregnant. A birth form left open the same way entered the lambs a second time.
- **Change and evidence.** The mating keeps its birth, and the second birth form says that the birth is already recorded.

### 20. A picture could wait for ever

- **Reproduction.** A picture taken for an animal that the farm deleted, or on a farm that the person has left, stayed in the queue, and the phone kept saying that something was not sent. A picture taken while another phone removed the previous one was uploaded, but no phone showed it.
- **Change and evidence.** A waiting picture is dropped once the farm's deletion of its animal is settled, not while the deletion is only this phone's or was refused. Pictures of a farm that is left go with its other rows. A new picture becomes the animal's again.

### 21. A request without an answer could hold the whole sync

- **Reproduction.** Sign-in, pictures and functions had no time limit. With a server that takes the request and never answers, an upload never ended, and the sync waited with it.
- **Change and evidence.** Every request ends: after 15 seconds, or 120 for a picture going up. The change stays on the phone and is sent again. The tests use the real client and a local server that never answers.

### 22. One failed batch stopped the reminders of every phone after it

- **Reproduction.** Reminders leave in batches of 100. An error in one batch, or in the removal of one dead registration, ended the run.
- **Change and evidence.** The others still go, and what did not go is counted as failed. The notification service was mocked.

### 23. Giving up a refused feed could stop half way

- **Reproduction.** Discarding a refused feed or purchase removed its entries and costs in separate steps. An interruption between two of them left part of it.
- **Change and evidence.** It is one local transaction: all of it goes, or nothing does.

### 24. Reminders followed the previous user of a phone

- **Reproduction.** Someone signs out without a connection, and another person signs in on the same phone. The first registration stayed on the server, so the phone got the reminders of both farms.
- **Change and evidence.** With 0020, a token that is registered leaves the registrations of any other account. One person keeps every farm and every phone. The upgrade removes no existing registration.

### 25. Words were cut at large text sizes

- **Reproduction.** With texts twice as large, "Save and add another" and its French version were cut, and so were the lines under the closed parts of the animal form.
- **Change and evidence.** They now go to the next line. Checked in the browser in both languages.

### What the browser checks covered

Nine scenarios ran on the export of `51c2a68`, in English and in French: the flock, its weights and its prices (624 checks), feed (136), open forms (128), breeding (108), refused changes (92), the task board (92), health (74), several farms (72) and the parts of a phone that a browser lacks (44). Open forms, refused changes and the parts of a phone ran for the owner and for a worker. Each used a stand-in for the server with made-up data, and none reached the hosted project.

Five of these scenarios had not been run since the first stabilization and expected its older behavior: the way a sale is sent, the words of the mating check, the dashboard on Home and the confirmation before a group health action. They were brought up to date with `docs/SPEC.md`. No fault of the app was found that way.

### Limits

- Two phones that both record the same birth without a connection, with different tag numbers, still give two sets of lambs. They show in the flock and one set has to be deleted by hand.
- If nobody signs in again on a phone whose user signed out without a connection, its reminders go on until that registration is removed.
- The picture files kept on a phone for a farm that is left stay there until sign-out. This was not checked on a device.
- Deleting a kind of feed removes its entries from the history. A feed the farm no longer keeps can now be stopped instead (see above).
- No physical phone was used.
- The notes below say that the database rules never ran on separate PostgreSQL connections. Issues 9 and 10 later passed on a native PostgreSQL 18.3 on this computer, with separate connections and synthetic data, at `c93a85c`. The rule of 0019 and the other simultaneous writes have since run that way too (see the section on two people at the same moment); the rule of 0020 has not.

## Care-decision follow-up at `c93a85c`

An audit of `c93a85c` reproduced five more faults on separate SQLite phones with the real sync and the real migrations in disposable PostgreSQL (PGlite). A sixth came up while they were being fixed. All are fixed locally in `da55e7c` (the rule on the server), `b7289aa` (the sync, what the phone counts and the tests) and `e48aa3b` (the screens). They are **FIXED — MIGRATION DEPLOYED 2026-12-22**. The fix needs migration 0019 on the server. The phone's database stays at SQLite v13.

| Check                                          |      At `c93a85c` |                                                   After the follow-up |
| ---------------------------------------------- | ----------------: | --------------------------------------------------------------------: |
| Database (`npm.cmd run test:db`)               |        648 passed |                                                            664 passed |
| Application (`npm.cmd run test:local`)         |        581 passed |                                       632 passed, 0 failed, 0 skipped |
| TypeScript, `npm.cmd run lint`, Prettier       |            Passed |                                                                Passed |
| ESLint on `src` and `supabase`, tests included |        0 warnings |                                                            0 warnings |
| Local Expo exports                             | Android, iOS, web |                                                     Android, iOS, web |
| Browser, English and French, two roles         |        120 checks | 92 checks on the new screens; the 120 earlier ones were not run again |

The first 38 two-phone cases were written before any change. 25 failed against `c93a85c`. The other 13 passed and stay as controls: a note merges with a correction, two people who decide the same agree, and a request sent twice counts once. No existing test was changed or removed.

### 11. A refused correction hid the farm's withdrawal

- **Reproduction.** An event held the animal until December 22, 2026. One phone extended it to January 5, 2027 and synced. Another, offline, changed it to an earlier day and synced: its correction was refused. On December 24 that phone showed no withdrawal warning, although the farm had January 5. A reminder of the farm disappeared the same way.
- **Cause.** The phone counted only its own refused version of the event.
- **Change and evidence.** While a correction is refused, the animal is held back until the later of the two days, and reminders follow the farm's version. The health card shows both versions, whole. "Use farm version" takes the farm's; opening the form and saving it, even with nothing retyped, sends this phone's. After either choice the server and both phones agree and the queues are empty. This holds after a restart and repeated sync.

### 12. The moment of a sync could skip the question

- **Reproduction.** Someone extends a withdrawal. A correction typed on another phone between the sending and the reading of one sync, or while a note was on its way, was taken for a correction of the version that had just arrived. It could replace a withdrawal that nobody on that phone had seen. One typed while the first was being refused stayed waiting instead of being refused with it.
- **Change and evidence.** What an event says of a care (kind, product, day, both dates, its question and its removal) is one decision, compared with what the person had in view. If the farm's care differs, the phone's is kept whole and waits for a person, whichever way the farm's row arrived. A note alone still merges.

### 13. A removal and an extension crossed without a question

- **Reproduction.** One person removes an event while another extends its withdrawal. In both orders one of the two went through unseen. Two people removing the same event were reported as in conflict. Unticking an animal removed its event even when someone had extended it since.
- **Change and evidence.** The second to arrive is refused in both orders, the animal stays held on that phone, and the card says when the farm has removed the event. Two removals agree. An undo names the care it removes, and 0019 refuses it if that care was corrected since. A repeated untick after a lost reply is still one untick.

### 14. Two corrections were merged into care nobody gave

- **Reproduction.** One person corrected the product and cleared the withdrawal; another extended the withdrawal of the first product. The result mixed the two. A task's plan could be mixed the same way.
- **Change and evidence.** The first care to arrive is taken whole and the other whole one is kept beside it, in both orders, for events and for the care a task plans. A new day or title for a task still merges with a new plan.

### 15. Care given on a removed task, or to an animal that has left, was lost

- **Reproduction.** A treatment was ticked offline while the owner removed the task. The server refused it ("task not available") and the animal had no trace of it. When the animal had been sold or had died meanwhile, the only choice was to discard the care.
- **Change and evidence.** A removed task still takes the report: one event with its withdrawal, and a question saying that no task plans that care now. The task stays removed. A second report is weighed like any other. The server still refuses a tick for an animal that has left the flock, but Home now names the care and its day and offers to keep it on the health card, to decide later, or to discard it. Kept, it is on the card once and nothing is left waiting. It is not offered when the server already has the event or someone else's tick stands, since that would be a second dose.

### 16. A form left open wrote the old care back

- **Reproduction.** A health or task form is open while a sync brings another person's correction. Saving the form sent what it had been opened with.
- **Change and evidence.** The form says that the entry changed while it was open and saves nothing. Opened again, it shows the current version.

### 17. One refused tick was announced as two changes

- **Reproduction.** An animal was ticked offline and sold on another phone meanwhile. Home said "2 changes were refused" for one care. A tick waiting to be sent, and an undone one, counted twice as well, also in the question at sign-out.
- **Cause.** The phone counted rows. A tick is the checklist's row and the event it writes or removes.
- **Change and evidence.** The two count as one while both wait, or both are refused. An event whose checklist row is sent, or is in another state, still counts by itself, so the count cannot reach zero while work is unsent. Entries made on the health card by hand count separately. Five cases failed before the change and cover both states, two animals, an undo and a new tick, a restart, and every combination of the two rows. The sign-out question uses the same count. No migration and no new SQLite step.

### What the browser checks covered

The exported web app ran against all 19 migrations in memory while another member acted on the same server. For each role and language, 23 checks covered the open form, a refused correction, an event removed elsewhere, two plans of one task, and care ticked for an animal sold meanwhile. The server's rows were read after each choice. The screens were looked at in both languages, no button had its words cut, and the browser console showed no error.

### Limits

- An animal that leaves with a sale price is still two changes, the animal and its price. A refused sale can therefore say "2 changes were refused".
- Removing an event by hand and removing its task on the same phone before a sync can end in a refusal of the first, because health rows are sent before tasks. It is shown with a way out and nothing is lost. Issue 31 has since closed this: the removal of the event waits for that of the task.
- An earlier build does not name the care it undoes. The server takes its undo as before, so the protection of issue 13 needs the matching client.
- These rules are decided under row locks that one in-memory connection cannot contend for. They have since run on a server on this computer. No physical phone was used.

## Reported-care follow-up at `472b75e`

Two more faults were reproduced against `472b75e` on separate SQLite phones with the real sync and the real migrations in disposable PostgreSQL (PGlite), then fixed locally in `8ce0ebb` (the rule on the server, what the phone counts as due and the tests) and `a6640ff` (the words of the screens). Both are **FIXED — MIGRATION DEPLOYED 2026-12-22**. The fix needs migration 0018 on the server. The phone's database stays at SQLite v13.

| Check                                              |      At `472b75e` |                                    After the follow-up |
| -------------------------------------------------- | ----------------: | -----------------------------------------------------: |
| Database (`npm.cmd run test:db`)                   |        609 passed |                                             648 passed |
| Application (`npm.cmd run test:local`)             |        569 passed |                        581 passed, 0 failed, 0 skipped |
| TypeScript, `npm.cmd run lint`, Prettier           |            Passed |                                                 Passed |
| ESLint on `src` and `supabase`, tests included     |        0 warnings |                                             0 warnings |
| Local Expo exports                                 | Android, iOS, web |                                      Android, iOS, web |
| Browser, 360 by 680, English and French, two roles |         84 checks | 120 checks: 36 on the new screens, the 84 earlier ones |

Eleven application cases were written before any change. Nine failed against `472b75e`: eight on two phones and the one on what a phone counts as due. The two where both people report the same day passed and stay as controls. A twelfth case, on which words a question gets, came with the fix. The 39 new database checks state the rule on the server alone, the count of the daily job included, and upgrade a project that already holds events written by 0017. Two assertions of the previous follow-up were changed on purpose, one in each suite: they said that the event of a tick under a changed task carries the task's product. It now carries what was reported (issue 9). No other existing test was changed.

### 9. A vaccine that was planned and never given lost its reminder

- **Reproduction.** Vaccine B was due the next day. A checklist planned Vaccine A and the worker's phone had read it. The owner made it a task for Vaccine B and synced without ticking anything. The worker, offline, ticked the animal for A and synced. The dates of this fixture are around the real today, because the server's daily job counts from its own day.

  | Moment | Server at `472b75e` | Both phones at `472b75e` |
  | --- | --- | --- |
  | Before the tick | B due tomorrow: the daily job counts 1 care | "Vaccine B" due tomorrow on the Tasks tab and on the animal's row |
  | After the worker's tick | A new event of today named "Vaccine B", with A beside it as a question. The job counts 0 | No reminder and nothing on the animal's row. The history shows "Vaccine B" twice. Queues empty |

- **Cause.** Since 0017 the one event of a tick took the product of the task as it stood, and what the person reported went into the question. An event named B and dated today was then the latest "Vaccine B" on both phones and on the server. It planned no next one, so it ended B's reminder, though nobody had given B.
- **Change.** The event of a first completion says what was reported; what the task plans instead is beside it in the question, never on the health card as a care given. And an event whose care is still to be checked ends no reminder, on the phone and in the server's daily count alike: what was due before it stays due until a person confirms what was given. The health card, the animal's row, the Tasks tab and the daily job read that one rule. The card names both products, and a vaccine with several events still to be checked counts once.
- **Evidence after the fix.**

  | Moment | Server with 0018 | Both phones |
  | --- | --- | --- |
  | After the worker's tick | One new event, "Vaccine A", with "Vaccine B" beside it as what the task plans. The earlier B is untouched. The job counts 1 | The history shows "Vaccine A", with a notice naming both products, and "Vaccine B". B is due tomorrow on the Tasks tab and on the animal's row. Queues empty |
  | The owner confirms A | "Vaccine A", nothing to check. The job counts 1 | B is still due tomorrow |
  | The owner confirms B instead, the next one in 180 days | "Vaccine B", next in 180 days, nothing to check. The job counts 0 | B's reminder is on that day; nothing on the animal's row today |

  When two people tick the same animal and report different vaccines, there is one event in either order. It carries the first report, both products are in the question, and B stays due on the server and on both phones until someone decides. A project upgraded from 0017 keeps its events as they are; one that carries a planned product under a question no longer hides the reminder.

- **Limit.** Until someone decides, the event shows the product of the first report to arrive, so the product shown still depends on the order, always with the notice. An event written by 0017 is not rewritten: it keeps the task's product with the report beside it, and the card then says that another person reported it. The next care of an event still to be checked is itself reminded. As before, a change of capitals alone in the product also asks, while reminders group a product whatever its capitals. A question about the dates or the day alone does not hold a reminder back: that care was given.

### 10. The first phone to sync decided the day of a treatment

- **Reproduction.** Both phones had the same treatment checklist, not to be sold until January 5, 2027. Offline, the owner's phone ticked an animal on December 18 and the worker's phone ticked the same animal on December 19.

  | First to sync         | Server at `472b75e`    | Both phones at `472b75e` | To check |
  | --------------------- | ---------------------- | ------------------------ | -------- |
  | The December 18 phone | One event, December 18 | December 18              | Nothing  |
  | The December 19 phone | One event, December 19 | December 19              | Nothing  |

- **Cause.** The second report of a completed item was compared with the first by its care and its two dates, not by its day. The same product with the same dates was taken for the same report, and its day was dropped.
- **Change.** A report now carries the day it was given, as an answer does. The same care on another day is another report: it is kept beside the event with both days, as a question for a person. The item stays one item with one event and one dose, and the event keeps the day it has until someone chooses. Each report is weighed once. Two reports of the same day are still one event with nothing to check. A report weighed before 0018 has no day and stands for the day of its event.
- **Evidence after the fix.**

  | First to sync | Server with 0018 | Both phones | To check |
  | --- | --- | --- | --- |
  | The December 18 phone | One event, December 18, with December 19 beside it | That event on December 18. The health card and the checklist item ask to choose the day. Still not to be sold on December 24 | Yes, on both |
  | The December 19 phone | One event, December 19, with December 18 beside it | That event on December 19, the same notice. Still not to be sold on December 24 | Yes, on both |

  In both orders the item is checked once and linked to that one event, and the queues are empty. The owner chooses the other day in one answer: the server and both phones have that day and nothing left to check. With the reply to the second report lost, with and without a reading afterwards, and the phone stopped and opened again, the retry leaves the row and its moment unchanged. After the choice, either report sent again changes nothing and does not reopen it.

- **Limit.** Until someone decides, the event shows the day of the first report to arrive, always with the question. Nothing chooses for the farm: a day stays open until a person answers. The withdrawal and the next care of a checklist are dates of the task, so two reports under the same task agree on them whatever their days.

## Checklist-report follow-up at `4523bda`

Two more faults were reproduced against `4523bda` on separate SQLite phones with the real sync and the real migrations in disposable PostgreSQL (PGlite), then fixed locally in `e418c8b` (the rule on the server, the sync and the tests) and `094d923` (the words of the screens). Both are **FIXED — MIGRATION DEPLOYED 2026-12-22**. The fix needs migration 0017 on the server. The phone's database stays at SQLite v13.

| Check                                              | At `4523bda` |                                   After the follow-up |
| -------------------------------------------------- | -----------: | ----------------------------------------------------: |
| Database (`npm.cmd run test:db`)                   |   548 passed |                                            609 passed |
| Application (`npm.cmd run test:local`)             |   546 passed |                       569 passed, 0 failed, 0 skipped |
| TypeScript, `npm.cmd run lint`, Prettier           |       Passed |                                                Passed |
| ESLint on `src` and `supabase`, tests included     |   0 warnings |                                            0 warnings |
| Local Expo exports                                 |       Passed |                                     Android, iOS, web |
| Browser, 360 by 680, English and French, two roles |    48 checks | 84 checks: 36 on the new screens, the 48 earlier ones |

Twelve application cases were written before any change: ten failed against `4523bda`, and the two where both people tick under the same checklist passed and stay as controls. Eleven more came with the fix and were then run against the code of `4523bda`: all eleven failed there. The 61 new database checks state the rule on the server alone.

### 7. A checklist the owner had changed could erase a treatment

- **Reproduction.** A worker's phone had a treatment checklist, product "Care", not to be sold until January 5, 2027. The owner changed the task and synced. Both ticked the same animal offline.

  | The owner's change | First to sync | Server at `4523bda` | Phones at `4523bda` |
  | --- | --- | --- | --- |
  | No health entry any more | Owner | No event | No event on either phone, no warning on December 24, item done, queues empty |
  | No health entry any more | Worker | No event | Owner: nothing. Worker: a refused treatment on that phone only |
  | Another product, same dates | Owner | One event, the owner's product | The worker's product gone from both phones, nothing to check, queues empty |
  | Another product, same dates | Worker | One event, the owner's product | The worker's phone shows two doses: that event and its own refused one |
  | Another kind of care | Either | As for another product | As for another product |

- **Cause.** For the first tick of an item the transaction refused a report whose product or kind was not the task's ("health plan changed"). For an item already completed it returned what stood, and the phone then deleted its own unused event. A completion without an event left nothing to return, so the treatment was deleted with nothing in its place.
- **Change.** A report is never refused or dropped because the task changed. The first completion still writes the only event. That event says what the task says now when the task still plans a care, and what was reported when it plans none; in that case a late report is written and tied to the item that stays completed. Whatever differs — the product, the kind, the dates — is kept beside the event as a question for a person, with the later withdrawal and the earlier next care meanwhile. Each report is weighed once: sent again, it adds nothing. A task that plans a care still refuses a first tick without one.
- **Evidence after the fix.** In both orders, for a removed entry, another product, another kind and another product with a shorter withdrawal: the server has exactly one event, linked to the one checked item, until January 5; the question holds what the worker reported beside what the task says now; both phones show that one event, none refused, hold the animal on December 24, and keep holding it after January 5 whenever the withdrawal dates differ. Queues are empty. The owner confirms what was given in one answer and every phone has exactly that. With the reply to the late report lost, with and without a reading afterwards, and the phone stopped and opened again, the retry leaves the event and its moment unchanged, and the same report arriving after the decision does not reopen it. Unticking still retires the event and reopens the item. Two ticks under the same checklist are one event with nothing to check.
- **Limit.** At `094d923`, when the task still planned a care, the one event carried the task's product and the worker's was in the question, in either order: a person had to read the question to see what the worker gave. Issue 9 changed that with 0018: the event says what was reported and the task's plan is beside it. Products are compared as written, so a change of capitals alone also asks. A tick without a care on a task that now plans one is still refused on that phone, where it is visible. The "review" hold after the withdrawal date applies only when the withdrawal dates themselves differ.

### 8. An accepted answer sent again could undo a later correction of the day

- **Reproduction.** The worker confirmed the care dates and corrected the day of the treatment to December 18. The server took it; the reply was lost. The owner read December 18, corrected it to December 17 and synced. The worker's phone then sent its answer again.

  | Before the retry                         | Server at `4523bda`            | Owner's phone | Worker's phone                |
  | ---------------------------------------- | ------------------------------ | ------------- | ----------------------------- |
  | No reading on the worker's phone         | December 18 again, no conflict | December 18   | December 18, queue empty      |
  | The worker's phone read the server first | December 17                    | December 17   | December 18, shown as refused |

- **Cause.** Since `00c6246` a corrected day travelled as a column beside the answer. The server recognised the answer as one it already had and wrote nothing of it, but the column beside it was written again.
- **Change.** The answer is now the whole care as the person confirmed it: what was given, the day, the next care and the withdrawal, in the one value. The server takes all of it when the question is open, and writes nothing at all for an answer it already has. A different answer — also one that differs only in the day or in the product — is kept whole beside what stands. While a question is open, the kind, the product and the day change only with a whole answer, like the dates. On the phone the six columns of a waiting answer stay together through a reading and are replaced together by the server's ruling.
- **Evidence after the fix.** With and without a reading before the retry, and with the phone stopped and opened again: the server row is unchanged by the retry, not even its moment; both phones show December 17, the confirmed dates and nothing to check; queues are empty. A correction the worker then makes, to December 16, is a new one and is taken on the server and both phones. Two answers that agree on the dates and not on the day, and two that name different care, are both kept whole in either order until someone decides.
- **Limit.** An answer from the build of `4523bda`, which named neither the day nor the care, is still recognised by its dates when sent again; a day sent beside it is ignored. That build was never released.

## Treatment-date follow-up at `c6f6c36`

Two further faults in the dates of a checklist treatment were reproduced against `c6f6c36` with the real sync on separate SQLite phones and the real migrations in disposable PostgreSQL (PGlite), then fixed locally in `00c6246` (the rule on the server, the sync and the tests) and `6f0d477` (the words of the screens). Both are **FIXED — MIGRATION DEPLOYED 2026-12-22**. The fix needs migration 0016 on the server. The phone's database stays at SQLite v13.

| Check                                              |               At `c6f6c36` |                                     After the follow-up |
| -------------------------------------------------- | -------------------------: | ------------------------------------------------------: |
| Database (`npm.cmd run test:db`)                   |                 493 passed |                                              548 passed |
| Application (`npm.cmd run test:local`)             |                 512 passed |                         546 passed, 0 failed, 0 skipped |
| TypeScript, `npm.cmd run lint`, Prettier           |                     Passed |                                                  Passed |
| ESLint on `src` and `supabase`, tests included     | 1 warning (unused binding) |                                              0 warnings |
| Local Expo exports                                 |          Android, iOS, web |                                       Android, iOS, web |
| Browser, 360 by 680, English and French, two roles |              Not this path | 48 checks on the care-date screens, screens read by eye |

Thirty-one application cases were written before any change. Twenty-four failed against `c6f6c36`. The five where the older plan arrives first and the two where both people confirm the same dates passed, and stay as controls. Three more came with the fix: a corrected day of the event (seen to fail with its line of the fix taken out), a retry of the completion that created the event (a control) and the populated upgrade. The 55 new database checks state the rule on the server alone, for any app or plain request.

### 5. The withdrawal warning depended on which phone synced first

- **Reproduction.** A treatment task said "do not sell until January 5, 2027". Both phones loaded it. The owner changed it to December 22, 2026 and synced; the worker's phone stayed offline with January 5. Both ticked the same animal.

  | Completion that arrived first | Server at `c6f6c36`                            | Each phone at `c6f6c36`             | December 24 | After January 5    |
  | ----------------------------- | ---------------------------------------------- | ----------------------------------- | ----------- | ------------------ |
  | Owner's, December 22          | One event, until December 22, nothing to check | Until December 22, nothing to check | No warning  | No warning         |
  | Worker's, January 5           | One event, until January 5, both pairs kept    | Until January 5, dates to check     | Do not sell | Held until checked |

- **Cause.** `apply_task_check` compared the phone's plan with the task only for the tick that created the event. For an item already completed it returned the existing event and dropped what the second phone had gone by.
- **Change.** The second completion still writes no event. It tells the event which dates its phone showed (`{"seen": …}` in one update). A trigger on the event, which is the only code that reads the private record `private.care_reviews`, weighs that pair once: the same instructions ask nothing; different ones open the same question the other order opens, with both pairs, the later applicable withdrawal and the earlier applicable next care. A pair that was already weighed for this event, also by a question since answered, asks nothing again, so a retry after a lost reply neither adds an event nor reopens a decision. The retry of the request that created the event is recognised by its own event id.
- **Evidence after the fix.** In both orders the server has one active event, linked to the one checked item, until January 5, with the pairs (at the time of care: January 5; updated plan: December 22). Both phones show those dates and the question, hold the animal on December 24, and still hold it on March 1, 2027 until someone confirms. Queues are empty. The same holds for a withdrawal added, a withdrawal cleared, a next care moved with a shorter withdrawal, and a next care cleared, each in both orders. Unticking retires exactly that event and reopens the task; ticking again writes a new one; an independent treatment of the same product and day is untouched throughout. With the reply to the second completion lost, with and without a successful reading afterwards, and the phone stopped and opened again from its file, the retry leaves the event and its moment unchanged. After the owner answers, the same observation arriving again changes nothing. A note typed on the first phone before it heard of the discrepancy is kept.
- **Limit.** A third set of dates is added to the open question as a further pair; the screen lists it. The product and the kind of a second completion are still not compared with the event that stands: only its dates are weighed.

### 6. Two confirmations could leave dates nobody chose

- **Reproduction.** Both phones showed the same question. Offline, person A confirmed next care December 28, 2026 and withdrawal until December 22, 2026; person B confirmed next care January 12, 2027 and withdrawal until January 5, 2027.

  | Order    | Server at `c6f6c36`                                       | Each phone at `c6f6c36` | December 24 |
  | -------- | --------------------------------------------------------- | ----------------------- | ----------- |
  | A then B | Next care January 12, until December 22, nothing to check | The same, queues empty  | No warning  |
  | B then A | Next care January 12, until December 22, nothing to check | The same, queues empty  | No warning  |

- **Cause.** A confirmation was three ordinary column changes. Each person changed a different column of the careful starting pair, so the column-by-column merge of the sync, built for unrelated edits, took one day from each.
- **Change.** A confirmation is now one value: the id of the question the person saw and both days, nulls included (`{"answer": id, "due": …, "until": …}`). It waits in the one column `plan_review` of the phone's row, survives readings and restarts there, and is sent alone, without a version and without a merge ([`care-answers.ts`](../src/lib/sync/care-answers.ts)). A corrected day of the event goes in the same request. The server's trigger rules on it against the question as it then stands: the open question takes the answer whole; the same answer again, from a retry or from someone else, writes nothing; a different answer to a question already answered or replaced is kept as a whole pair beside the dates in force, under a new question marked as two confirmations, with the careful dates meanwhile. Dates under a question can no longer be cleared, moved or replaced column by column by any app. Other edits, such as a note, follow at the next run through the ordinary path.
- **Evidence after the fix.**

  | Order | After the first answer | After the second answer | Each phone | December 24 | After January 5 |
  | --- | --- | --- | --- | --- | --- |
  | A then B | Exactly A's pair, nothing to check | Next care December 28, until January 5; A's pair and B's pair kept whole | Both answers, dates to check | Do not sell | Held until decided |
  | B then A | Exactly B's pair, nothing to check | Next care December 28, until January 5; B's pair and A's pair kept whole | Both answers, dates to check | Do not sell | Held until decided |

  When the person whose answer came first then takes the other pair, the server and both phones have exactly that pair, nothing to check, the warning that pair implies, and four more syncs change nothing, not even the moment of the row. One event stays linked to the one checked item throughout. The same was run with one person clearing both dates, and with one adding a next care while the other clears the withdrawal. With the reply to the accepted answer lost, or the reply to the disputed one, with and without a reading afterwards, the phone stopped and opened again, and the retry sent before or after the decision, the retry changes nothing on the server and the phone ends on what the server holds. A note saved with an answer survives the second answer and the decision in both orders.

- **Upgrade.** 0016 gives each question written by 0014 an identity and records both of its pairs; its four dates and the dates in force are unchanged, and its row gets a new moment so phones read the identity. An event settled before the upgrade is untouched. On a server populated before 0016 a phone cannot answer a question it cannot name and queues nothing; a column-by-column answer queued by the previous local build is refused after the upgrade, changes nothing and can be undone on that phone.
- **Limit.** The conservative dates that apply between two answers are themselves a pair nobody chose; they are marked for a decision and never presented as settled. If a person changes their own answer while its request is away, the second is treated like another person's and asks for a decision. PGlite runs one statement at a time: the row lock that orders two answers was not exercised with two real connections. It has been since, on a server on this computer.

## Follow-up: four release blockers at `37e80d1`

All four were reproduced against the local baseline before the fixes. All four are **FIXED — MIGRATION DEPLOYED 2026-12-22**. This is evidence about the tested data, not an audit of any live farm. The tests use the real migrations in disposable PostgreSQL (PGlite), separate SQLite installations, real sync functions and synthetic accounts. No fixtures call Supabase, Storage or a notification service on the network.

### 1. An interrupted older vaccination could create a second dose

- **Reproduction.** The upgrade suite imports the actual `08dbd44` source from local Git history into a disposable directory. Run with that commit available (not a shallow checkout missing the object). Two separate file-backed v9 phones, one owner and one worker, pulled the same data from a server at 0011 and checked the same animal offline. Phone A delivered the generated event, but not its link. With phone B reconnecting first after upgrade, there were two active generated events whether or not A had received the event receipt. With the missing receipt both queues even showed zero waiting and zero refused. The server-only preflight was empty because it could not see either pending link. A-first was a necessary control.
- **Cause and change.** v11 captured only a new, still-pending dose. An accepted event could already be on the server, or marked synced on the phone. v12 recovers the pending link by its exact id. The transaction in 0014 checks the original item state, event id, farm, animal, content, revision and evidence of an unchanged insert. If no one won yet it links the delivered event. If another phone won, it soft-retires only the proven redundant provisional event and returns the canonical link and retired row. A late pull is not a transaction receipt. The phone retains the exact outstanding checklist request until acknowledgement, including across restart, even if the pull has already returned the tombstone. A stale v9 task summary cannot override derived completion.
- **Evidence.** Both acknowledgement variants, both orders, an interrupted last item, a further lost transaction receipt with and without pull, restart and repeated sync were exercised. After passing through 0013 and v11 and applying the fixes, both phones and the server agree on the winning id, one checked row, one generated event, task completion and empty queues. Untick and re-check converge. An independent vaccination with the same animal, product and date survives both actions. A deliberately edited server event is retained and the check is refused for review, not silently merged.
- **Limit.** Reconciliation depends on the installation that retains the link. A missing phone, missing provenance or conflicting history needs human review. A same-day product match alone proves nothing. Inventory all devices before approval, including ones that have not synced recently.

### 2. A Health removal could be reversed or strand a completed task

- **Reproduction.** Before the first sync, Health reported success but the atomic checklist delivery brought the event back. After sync, a direct removal left a completed checklist with a deleted event. The old preflight missed it.
- **Change and evidence.** Health now links to the exact checklist instead of offering direct removal. The SQLite writer rechecks the active link inside the write transaction, including for stale forms. Both before and after sync a direct attempt returns `checklist` without changing the queue. Unticking via the checklist reopens the parent and removes exactly its linked dose. Independent care can still be deleted normally. Deferred server checks allow atomic undo but reject a broken active pair. The preflight returns `deleted_check_event` with just the farm and item ids. Two reads and an attempted 0014 upgrade on the broken fixture leave the original rows unchanged; the migration stops.
- **Limit.** Existing contradictions must be reviewed with the farmer before deployment. The audit does not decide whether a treatment took place or write repairs. A removal and a completion at the same moment have since been tested on a server on this computer.

### 3. A stale offline treatment could shorten withdrawal

- **Reproduction.** The transaction checked kind and product but not dates. After an owner extended December 22, 2026 to January 5, 2027, an offline worker's tick could leave the animal without a withdrawal warning on December 24. A follow-up date added, changed or cleared could also be missed.
- **Change and evidence.** The phone records the plan at completion, including nulls. The server compares it to the locked task, saves the actual treatment and checked link, and retains both sets of dates in `plan_review`. It uses the later applicable withdrawal and earlier applicable follow-up until explicit review. Both devices show the January 5 restriction on December 24. An unresolved withdrawal discrepancy still displays **Do not sell** after the later date passes. The checklist and profile open the exact event, show both plans and require explicit confirmation. An ordinary edit cannot silently confirm. Tests cover adding, clearing and changing dates, confirmation on both phones, lost replies and a later note. If a pull succeeds after a lost receipt, the longer restriction is visible immediately, even before the retried receipt releases the note for sync.
- **Limit.** No disconnected device can know an unseen change. Verify treatment instructions before selling; the app displays a warning, not veterinary approval. Older queue entries without a raw plan can compare only the retained effective dates. The conservative dates are provisional, not an automatic medical decision.

### 4. A pending owner price could follow the sheep into a new sale

- **Reproduction.** An amount was identified only by the sheep, and an animal sold again still satisfied the sold-state check. A 45,000 FCFA proposal for December 12 attached to a December 19 replacement or even a different sale on December 12. A stale clear could erase the second price. A date or the animal's general update timestamp is not a sale identity.
- **Change and evidence.** Each sale decision has a unique id, also for a return and resale in one offline patch. The status form pins the id it opened. A private registry prevents id reuse. Owner-only amounts and explicit clears carry the original decision through SQLite, merge and server validation. An unmatched proposal stays on the originating owner device (zero waiting, one refused); the server and both profiles have no price for the replacement unless it has its own amount. When the replacement has 62,000 FCFA, that value stays visible beside the separately reviewable 45,000 FCFA proposal. Keep or discard the proposal explicitly on Home. A return cannot discard it. After checking, enter the amount anew only if appropriate. Workers neither request nor see the price. Tests include both orderings, a lost price receipt, stale forms, replacement during a send, a restart with both pending and refused work, an older unbound proposal, explicit clears, an independent purchase, and valid resales with and without a purchase. The original 35,000 FCFA purchase and 60,000 FCFA sale merge in either order.
- **Limit.** Backfilling a current decision does not establish the history of an old unsent price or correct amounts already attached incorrectly. Review those against the owner's records. Do not permit legacy writers during rollout: an old partial update may omit the decision field altogether. A price and a return or a new sale at the same moment have since been tested on a server on this computer.

## Findings and fixes from the original stabilization

“Verified” means the named fixtures passed, not device certification. “Migration deployed” means the rule is on the hosted project; its behavior was tested on the real migration SQL in memory, not with farm data.

### 01 — A double checklist tick created an orphan dose

**FIXED — MIGRATION DEPLOYED 2026-12-22.** Reproduced in both sync orders. The two phones generated different health ids and sent the event and checklist link separately. The last link won, leaving the earlier dose active. SQLite now records which event belongs to a pending check. A membership-checked, security-invoker transaction locks the animal, task and checklist item, returns the canonical event on a second tick and retires the exact linked event on undo. A composite foreign key checks animal and farm, and each event has at most one checklist link. Independent health entries are not matched by product or date. Tested duplicate tick, undo, re-tick, lost response, an edited provisional event, a previously delivered exact event from an older phone and independent care on the same date.

### 02 — Independent prices disappeared

**FIXED AND VERIFIED.** Reproduced both ways. A newly created price row uses the sheep id, not a new random key. The other phone's default null was treated as a second edit when the key already existed. The merge now distinguishes an absent price from an intentional clear. Both devices and the server retain the 35,000 FCFA purchase and 60,000 FCFA sale. Explicit clear, replay after clearing, competing feed costs and the stale worker-form path have tests. Conflicting amounts require owner review. SQLite and the sender recheck ownership; PostgreSQL financial access remains owner-only. The sold/price constraint in 0012 and the decision check in 0015 are additional defenses.

### 03 — Duplicate animal identities

**FIXED — MIGRATION DEPLOYED 2026-12-22.** Reproduced with `SN-55` and `sn-55`. Phone and server had different comparisons. They now trim the same surrounding whitespace and compare Unicode simple lowercase keys. A partial unique index covers all non-deleted sheep in one farm, including sold and dead animals. Different farms can reuse a tag; deleting an erroneous entry releases it. The losing animal remains marked for correction or explicit local discard. Tested case, accented tags, whitespace, conflicts, correction and an upgrade with conflicting records. No identity was automatically merged or removed.

### 04 — Two active weights on the same day

**FIXED — MIGRATION DEPLOYED 2026-12-22.** Reproduced independent 42 kg and 43 kg entries. The prior check only covered records already on that phone. One active measurement per animal and day is now enforced on the server. The first accepted value stands; the other proposal is retained for review. Correct the accepted value deliberately or withdraw the rejected proposal. A refused correction preserves the server measurement for the curve, flock and session count. Tests include initial collision, interleaving, a pull before first send, retry, correction, deletion and reuse of a day.

### 05 — Circular ancestry

**FIXED — MIGRATION DEPLOYED 2026-12-22.** Reproduced with two individually valid edits assigning each ram as the other's sire. Parent role and farm checks did not reject a longer cycle. A deferred server trigger serializes pedigree changes on a private farm revision row and walks the entire ancestry using a terminating recursive query. The phone still limits the mating display to three generations. Self-parent, cross-farm, two-phone, deep and multi-row cases are covered. Two such edits at the same moment have since been tested on a server on this computer.

### 06 — Incompatible exits and sale amounts

**FIXED — MIGRATION DEPLOYED 2026-12-22.** Reproduced sold versus dead in both orders, plus an edit entered during a pull. Independent column patches mixed status and dates. Status, sale day and death day are now one decision. Alive allows neither day, sold requires only the sale day, dead only the death day. Competing exits remain disputed; a price for a refused sale cannot attach to a different sale. The server validates active sale amounts and privately records the withdrawn amount on leaving sold status. Purchase prices survive. Tested returning to the flock, a competing sale day, a stale pull, and the absence of active sale prices for non-sold animals.

### 07 — Committed writes retried after losing the reply

**FIXED AND VERIFIED.** Reproduced stale renames, a second removal after re-invitation, and a removed photo link reappearing. Previously there was no durable distinction between a pending edit and a sent request. A per-row SQLite journal retains the attempted revision, sent values and original server timestamp. Updates use version matching, a fresh read and at most one disjoint rebase; issues 29 and 30 have since rewritten how the two sides are weighed. Reverts made during uncertainty still need acknowledgement. A fresh worker rename retains its previous arrival-order policy; a replay cannot override a newer decision. Tests cover a lost answer after commit, ambiguous failure followed by a successful pull, changes back to the original value, a process restart and repeated sync.

### 08 — Unsent work on sign-out

**FIXED BUT DEVICE TESTING REQUIRED.** Confirmed the read-error fallback treated an unknown count as zero. Injected SQLite failures, unreachable sync, refused rows, pending files, session end and a write during an account change. Settings and setup use the same sign-out guard. Unknown stops the action. A known non-empty queue prompts the person to stay or explicitly discard after retry. Unattended sign-out keeps unsent work for its own account. The app rechecks in the transaction that would replace the account. Native process death, storage failure and real session renewal still need device checks.

### 09 — Completed checklist still in To do

**FIXED — MIGRATION DEPLOYED 2026-12-22.** Reproduced split completion: neither phone locally saw the last tick. Completion now comes from the actual checklist on the phone and is reconciled under a task lock on the server, including a populated upgrade. Separate ticks move the task to Done; undo reopens it. Verified entries, board counts, badge source and repeated synchronization.

### 10 — Animals which have left the flock

**FIXED — MIGRATION DEPLOYED 2026-12-22.** Reproduced stale ticks and inconsistent totals. The list, totals, bulk selection and completion use one eligibility rule. Preserve finished history, exclude unfinished sold, dead and deleted animals and show a no-eligible-animals state when appropriate. The phone validates the entire selection before any local writes, asks before recording several care events and the server rejects stale new completions. An eligible unfinished animal returning to the flock reopens its task.

### 11 — Stranded dependent records

**FIXED AND VERIFIED.** Reproduced a new sheep rejected because of a tag conflict, with child records stuck after either correction or discard. Recovery used an incomplete list of dependents. Correcting a parent now retries missing-reference refusals, not unrelated validation failures. Confirmed discard of a never-accepted animal removes its unaccepted dependents, resets its links on children and handles checks and uploads without deleting server history. Covered weights, prices, care, matings, parents, checklist items and pictures. The refusal banner routes to the relevant record or offers a revision-checked review of the proposed change.

### 12 — Wrong dependency order

**FIXED AND VERIFIED.** Reproduced an existing lamb sent before a new sire. Also reproduced care, weights and feed movements added after a run had passed their new parent. Table order alone was insufficient. A bounded parent-first walk orders sheep; children with an unsent new prerequisite wait for the next pass. Confirmed permanent refusals stay visible. Tested the new sire, dependent edits during a run, feed item and movement costs, task delivery and existing birth and weight suites.

### 13 — Stale health reminders

**FIXED — MIGRATION DEPLOYED 2026-12-22.** Reproduced a newer vaccination without a next date clearing the profile and tasks but not the list. The old query filtered out the resolving entry too early. Group by animal, kind and trimmed case-normalized product. Pick latest recorded day, then creation time and id descending, before considering the next date. Withdrawal is calculated separately and wins. Verified same-day events, soft-deleted latest care and independent products/kinds. Local list warning: seven days; board lambings: fourteen days. The server calculation retains overdue events and inclusive windows of three days for care and seven for lambings. Its delivery list remains service-only.

### 14 — Misleading mating label

**FIXED AND VERIFIED.** Confirmed that an empty pedigree and a complete pedigree without a match had the same positive label. Both languages now distinguish known close relatives, a shared ancestor, insufficient ancestry and no known shared ancestor in the checked generations. A known link always wins over missing information. No result guarantees safety. Tested incomplete and complete trees and known relatives with incomplete branches.

### 15 — Web photo reference disappeared

**FIXED BUT DEVICE TESTING REQUIRED.** The web callback used null for upload success as well as removal. A compressed JPEG is now queued durably in SQLite on web and by persistent file reference on native. The path and queue are written together. Null means removal only. Queue stamps protect a replacement made during upload, even in the same millisecond. Failures stay queued independently. Tests cover failed saves and delivery, first upload, replacement, lost reply, intentional removal, refused animals, account isolation and a second phone. The web gallery produced a 1080 by 810 JPEG and displayed the replacement, zoom and removal. Native camera permission handling from the reviewed version is retained; test it on the new build.

### 16 — Solo farmers blocked from Home

**FIXED AND VERIFIED.** The dashboard was gated by every setup step. A non-deleted sheep, feed item or task is enough. Suggestions can also be hidden on an empty farm and reopened, per farm and account. The owner invitation is optional and absent for workers. Losing a worker or invitation no longer gates Home. Verified empty, dismissed and populated farms and rendered owner/worker dashboards.

### 17 — Workflow and layout review

**FIXED BUT DEVICE TESTING REQUIRED.** Reproduced a task draft surviving a farm switch, cramped French photo and dashboard labels, and redundant sync requests when a screen opened during a run. Scoped navigation now closes old drafts. Narrow layouts stack the affected controls. Screen focus shares an active sync; a saved edit still queues a follow-up. Capture/commit and checklist actions guard rapid taps. Local day refresh covers midnight, resume and badge counts. Reviewed long farm names, animal tags, emails, empty lists, pending/refused state, busy actions, scrolling and bottom navigation in the isolated browser. No native keyboard, system inset or maximum accessibility font conclusion is inferred from the browser.

## What was exercised through `37e80d1`

- The original stabilization web pass comprised 108 shell checks per language, 18 sign-in and renewal checks, 76 farm checks, 104 gallery and dashboard checks, 92 task checks and 26 local database checks. These are browser assertions, not additional Node tests. The browser drove the exported app with synthetic accounts, a local API and generated images, never the hosted project. The runs included first sign-in, a returning user, automatic refresh of an expired simulated session, an offline restart, staying signed in with unsent work, a refused farm, switching farm and role while a task was open, and setup after worker removal. Both English and French were exercised. Expected SQLite failure and retry were intentionally injected. The completed browser runs reported no unexpected console errors.
- Screens were visually inspected, including narrow layouts, worker and owner views, pending, sending, offline and refused messages, checklist confirmation, the solo dashboard, profile and zoom. The test harness used separate sessions per language after earlier Edge reload failures. A second sync on focus could race the waiting state; the fix shares an active run for reads but still schedules a real edit. The final checks saw the waiting banner and exactly one accepted follow-up patch in each language. The temporary API fixtures and export folders were removed.
- One web export timed out after producing the preview. A clean export to another empty location passed. All three final Expo commands exited successfully after writing their bundles; the CLI did report forcing shutdown of a lingering process. These are local exports, not installed or published builds.
- Notification tests use a fake registration store and a stubbed transport. They cover device opt-in and opt-out, a delayed in-flight registration, farm and language changes, account separation, token rotation and failed removal. Registration writes are now serialized. No real push, Edge Function deployment, or change to authentication was made. A dashboard call to `send-reminders` without an authenticated application user is still expected to return 401.
- No approved isolated Android emulator was attached. No physical Android or iOS test was run in this pass. Earlier Android results in the feature tracker concern older code. A new standalone APK is needed to deliver this version to installed Android users unless a compatible, separately approved update channel is used. An existing compatible development client can load the changed JavaScript for testing. There is no new native package, permission or application id.

## Deployment and recovery — plan followed on 2026-12-22

### Before changing a database

1. Obtain approval for the environment, a maintenance window and a backup. Keep a recoverable database snapshot, a copy of the referenced private photos and an inventory of each phone's pending, refused and uploading work. Rehearse a restore to an isolated instance. Never uninstall, reset, force sign-out or clear a queue as a migration step. Keep old writers from submitting further offline decisions during cutover.
2. Confirm PostgreSQL 17 or newer, UTF8 and availability of `pg_catalog.pg_c_utf8` before the audit. Use an approved private clone with full visibility to run the read-only script [stabilization preflight](../supabase/tests/stabilization-preflight.sql). It returns issue labels and internal IDs rather than names or amounts. Protect that output. No conclusion about existing hosted conflicts can be drawn from synthetic fixtures.
3. Resolve every blocking finding under owner supervision, preserving original rows and a decision trail. For empty or equivalent tags check the physical animal, farm and parent links; distinguish different animals by a confirmed corrected tag. For duplicate days compare the original readings and notes; retain the agreed measurement and archive or soft-delete a mistaken entry only after review. For circular pedigrees correct the documented parent link, never the family by inference. For inconsistent exits and active sale amounts reconcile the actual sale, death or return with the owner's records. Check every invalid or reused health link against its farm, animal and task. For `deleted_check_event` document whether the farmer intended to undo the tick or preserve the treatment, and verify both halves after any separately approved correction. Possible duplicate doses are review prompts, not proof: never erase an independent treatment by matching its name or date. Recheck the audit and record counts after corrections.
4. The populated migration test starts with 0011 data, detects conflicting identities, checks that a blocked upgrade keeps the animals and then rehearses reviewed corrections. It also checks weight history, cycle members, prices and checklist completion. It is not evidence of a clean production database. Run concurrent write tests in two **separate** database sessions on the private instance before approving rollout: crossed parents, two ticks, a tick racing a departure, a withdrawal edit racing an offline tick, two completions of one item under different dates, different care or different days, a completion racing a change of the task's product, a completion without care racing one with care, two answers to one care-date question, an answer racing a correction of the day, a removal or an untick racing an extended withdrawal, a tick racing the removal of its task, removal racing a link, a price change or clear racing a same-day resale, simultaneous exits and prices, and duplicate weights and tags. Use both commit orders. Verify rollback/retry on lock contention and compare stored rows, counts and permissions. These situations now run with made-up data on a server on this computer (`npm run test:concurrency`); a corrected day is part of an answer and is not played by itself.

### Ordered rollout and impact

1. With approval, freeze writers and back up again. Apply **0012** in a transaction first. It validates existing animals and prices, builds two partial unique indexes and checks pedigree changes at commit. It locks the relevant tables during validation. The new farm revision and withdrawn-sale tables are private, RLS-enabled and have no API grants. A detected violation must stop the transaction; it must not prompt an automatic purge.
2. Apply **0013** in its own transaction. It validates checklist links, enforces their uniqueness, adds the authenticated `apply_task_check` transaction, recalculates completion on existing group tasks and aligns the daily SQL reminder calculation. Existing checklists may get new update timestamps and appear in the next pull. No Cron, push function or notification credential change is part of this upgrade. Monitor locking and the first sync volume.
3. Apply **0014** in its own transaction. It locks care and checklist tables, stops on an active completed link to deleted care, adds `plan_review`, enforces the paired changes at commit and upgrades the authenticated checklist transaction. It does not automatically match historical events by content.
4. Apply **0015** in its own transaction. It locks animals and prices, adds sale identities, registers used ids privately and pairs current sold animals with accepted active prices. The backfill changes sync timestamps; plan for the additional pull. There is no amount on the shared animal and no member-facing access to the registry. Check active prices, purchase totals, previous withdrawals and sale ids against the backup.
5. Apply **0016** in its own transaction. It locks health events, adds the private record of questions and answers (RLS-enabled, no API grant, read only by a trigger that runs with its owner's rights), gives every open question an identity, replaces the trigger that guards dates under a question and upgrades the checklist transaction. Rows holding a question get a new moment and appear in the next pull. It adds no public table, column or function, so the generated public types do not change. Until the matching client is out, an answer from the previous local build is refused and can be undone; released v9 phones never answer questions.
6. Apply **0017** in its own transaction. It locks health events, widens the check on what a question may hold, and replaces the trigger that guards a care under a question and the checklist transaction. It rewrites no row and adds no table, column or function: nothing new appears in a pull and the generated public types do not change. Entries that 0016 recorded without a care or a day keep their meaning. From then on a report whose product or kind is not the task's is written with a question where it was refused, and the kind, the product and the day of a care under a question are refused to any app that changes them outside a whole answer, v9 included.
7. Apply **0018** in its own transaction. It locks health events and replaces three functions: the trigger that guards a care under a question, the checklist transaction and the SQL calculation of the daily reminders. It rewrites no row and adds no table, column or function: nothing new appears in a pull and the generated public types do not change. From then on the event of a tick says what was reported, a report of the same care on another day is kept beside the event, and the daily count of care no longer drops for an event whose care is still to be checked; a vaccine with several events counts once. An event written by 0017 keeps its product and its question. The grants are restated: the checklist transaction for signed-in members, the daily calculation for the server's job only. No Cron, push function or notification credential changes.
8. Apply **0019** in its own transaction. It replaces one function, the checklist transaction. It rewrites no row and adds no table, column or function: nothing new appears in a pull and the generated public types do not change. From then on a removed task still takes reports of care already given, with a question, and an undo that names a care is refused if that care was corrected since. An undo from an earlier build names none and is taken as before. The grant is restated for signed-in members only.
9. Apply **0020** in its own transaction. It adds one index and one trigger on `push_tokens`, with a private function that runs with its owner's rights and that nobody can call. It rewrites and removes no row, and the generated public types do not change. From then on a token that is registered leaves the registrations of any other account. The app registers a phone each time it is opened, so an old double registration goes the next time its phone is used. The `send-reminders` function of issue 22 is deployed separately, with its own approval, and does not depend on 0020.
10. Apply **0021** in its own transaction. It adds one empty column, `feed_items.stopped_on`, and replaces the SQL calculation of the daily reminders so that a stopped feed is not one to buy. It rewrites no row: nothing new appears in a pull. The generated public types gain the column. The app of this version reads that column, so against a server without it no sync goes through.
11. Apply **0022** in its own transaction (applied on 2026-12-24). It locks health events, adds a private table for the reports that an event already holds (RLS-enabled, no API grant) with a trigger that runs with its owner's rights, and replaces the checklist transaction and the function that keeps the completion of a task. It rewrites no row and adds no public table, column or function: nothing new appears in a pull and the generated public types do not change. From then on a second report of the same care gives its line a new version, and an undo decided on an older one, or by an earlier app that names none, is refused. The grant is restated for signed-in members only.
12. Apply **0023** in its own transaction (applied on 2026-12-24, and `send-reminders` deployed right after). It belongs to the equipment, the cleaning and the supplies (fuel, oil), which came after this stabilization. It adds two empty tables, `upkeep_items` and `upkeep_records` (RLS for the members of the farm, no delete privilege, nothing of money), and makes the SQL calculation of the daily reminders again with two more counts, the supplies to buy being counted with the low feed. It rewrites no row: nothing new appears in a pull. The generated public types gain the two tables and the two counts. Then deploy `send-reminders`, before anyone enters a tool or a cleaning: the one before it does not know the two counts, and would send the words of a test to a farm with nothing else due. The version of the app that has these screens reads the two tables, so against a server without them no sync goes through.
13. The repository's `db:types` script targets the remote schema. The local public type definitions include the proposed RPC, foreign key, care review and sale identifiers; they were checked by TypeScript and the database fixtures, **not** regenerated from the hosted project. After explicit approval and migration, regenerate and diff the public types, verify the API schema cache, grants, worker denial of financial reads and writes, cross-farm isolation, security advisors and trigger behavior. Only then release the matching client.
14. Upgrade every writer together. SQLite v10 adds durable request metadata, v11 links pending checklist events to decisions, v12 recovers interrupted links and stores observed plans, v13 binds prices to sale ids and puts unbound pending sale proposals into owner review, v14 adds the day a feed was stopped, v15 the two tables of the equipment and the cleaning, and v16 what a supply has beside them: its unit, its warning and its quantities. No prior SQLite migration was edited. Keep each installation's data in place, sync a pilot pair, and inspect refusals, event links, active prices, task counts and uploads. A legacy phone can still write an event and check separately; mixed-version writing is not equivalent to the atomic protocol. Resolve uncertain old deliveries and historical duplicates explicitly. Do not assume the old server can accept the new RPC. The answer to a question about a care needs no new SQLite step, but it needs 0016 and 0017: an older server refuses it and the answer stays on the phone to be undone or sent later. What the phone sends for a tick is unchanged by 0018; on a server without it the day of a second report is still dropped and the daily count still falls. Without 0019, care ticked on a removed task is refused and an undo can still remove a care that someone extended. Without 0022 a second report still leaves no trace, so an undo can take it away unseen, and a person is still asked about the dates they typed themselves.

### Stop or recover

If a migration fails, roll back its transaction, keep writers paused, inspect the affected ids and repeat on the clone. If only some steps committed, leave the new client disabled. Preserve all committed identifiers, pending local links and proposals. If a problem appears after cutover, stop writes, preserve both the current state and the pre-upgrade backup, and prefer an approved forward correction. For recovery restore the backup into a **separate** instance and reconcile post-backup changes before any switch; never reset the hosted database. Do not put an older app over a phone's database of a later version (SQLite v14, or v16 with the equipment) or delete local state to downgrade. Use a compatible recovery build. Check history, queued work, row-level access and both devices before resuming.

### Limitations to carry forward

- Database locking was tested with two people at a time on a server on this computer, and network failures were simulated there. Nothing was load-tested, and nothing ran on the hosted PostgreSQL or PostgREST. A first worker rename still follows the existing arrival-order rule; retries are guarded. Identical local values are not a universal operation ledger for arbitrarily old third-party clients.
- Leaving a farm is not the same as session expiry. The existing membership revocation rule purges farm data on pull to protect the owner. A worker should finish sending changes before removal whenever possible. Agree an authorized recovery procedure for unsent work on revoked devices; do not make that farm readable to the removed worker. An upload for a farm without membership must not be transmitted.
- Photos still share a stable Storage object path. Generation checks protect in-flight local replacement, not two phones simultaneously uploading different bytes to the same key. A removed reference does not imply deletion of a private remote object. Check native capture, gallery, zoom, cached files, an offline restart and eventual delivery on the intended devices.
- Before release test the small Android keyboard, bottom insets, large system fonts, rapid taps, real session expiry and renewal, role switching and native notification permissions with isolated data. Keep device delivery tests separate from automated checks. No published build, push, cloud migration or remote repository update has been authorized by this review.

## Changed files

Paths below are relative to the repository root and link to the reviewed version of each file. Unrelated presentation material was not changed.

### The root of the repository

- [`.gitignore`](../.gitignore)
- [`README.md`](../README.md)
- [`package.json`](../package.json)

### `docs`

- [`docs/DEVICE-TESTS.md`](../docs/DEVICE-TESTS.md)
- [`docs/SPEC.md`](../docs/SPEC.md)
- [`docs/STABILIZATION.md`](../docs/STABILIZATION.md)
- [`docs/TASKS.md`](../docs/TASKS.md)

### `docs/design`

- [`docs/design/README.md`](../docs/design/README.md)

### `src/features/auth`

- [`src/features/auth/account-card.tsx`](../src/features/auth/account-card.tsx)
- [`src/features/auth/auth-context.tsx`](../src/features/auth/auth-context.tsx)
- [`src/features/auth/sign-in-screen.tsx`](../src/features/auth/sign-in-screen.tsx)

### `src/features/farm`

- [`src/features/farm/farm-records.ts`](../src/features/farm/farm-records.ts)
- [`src/features/farm/refused-changes.tsx`](../src/features/farm/refused-changes.tsx)
- [`src/features/farm/setup-progress.ts`](../src/features/farm/setup-progress.ts)

### `src/features/farm/feed`

- [`src/features/farm/feed/feed-history-screen.tsx`](../src/features/farm/feed/feed-history-screen.tsx)
- [`src/features/farm/feed/feed-item-form-screen.tsx`](../src/features/farm/feed/feed-item-form-screen.tsx)
- [`src/features/farm/feed/feed-movement-form-screen.tsx`](../src/features/farm/feed/feed-movement-form-screen.tsx)
- [`src/features/farm/feed/feed-records.test.mjs`](../src/features/farm/feed/feed-records.test.mjs)
- [`src/features/farm/feed/feed-records.ts`](../src/features/farm/feed/feed-records.ts)
- [`src/features/farm/feed/feed-screen.tsx`](../src/features/farm/feed/feed-screen.tsx)
- [`src/features/farm/feed/use-feed.ts`](../src/features/farm/feed/use-feed.ts)

### `src/features/farm/home`

- [`src/features/farm/home/home-dashboard.tsx`](../src/features/farm/home/home-dashboard.tsx)
- [`src/features/farm/home/home-screen.tsx`](../src/features/farm/home/home-screen.tsx)

### `src/features/farm/members`

- [`src/features/farm/members/members-context.tsx`](../src/features/farm/members/members-context.tsx)

### `src/features/farm/setup`

- [`src/features/farm/setup/farm-setup-screen.tsx`](../src/features/farm/setup/farm-setup-screen.tsx)

### `src/features/notifications`

- [`src/features/notifications/delivery.test.mjs`](../src/features/notifications/delivery.test.mjs)
- [`src/features/notifications/notifications-context.tsx`](../src/features/notifications/notifications-context.tsx)
- [`src/features/notifications/registration-flow.ts`](../src/features/notifications/registration-flow.ts)
- [`src/features/notifications/registration.ts`](../src/features/notifications/registration.ts)

### `src/features/sheep`

- [`src/features/sheep/animals-screen.tsx`](../src/features/sheep/animals-screen.tsx)
- [`src/features/sheep/birth-form-screen.tsx`](../src/features/sheep/birth-form-screen.tsx)
- [`src/features/sheep/breeding-records.ts`](../src/features/sheep/breeding-records.ts)
- [`src/features/sheep/family-records.ts`](../src/features/sheep/family-records.ts)
- [`src/features/sheep/health-form-screen.tsx`](../src/features/sheep/health-form-screen.tsx)
- [`src/features/sheep/health-records.test.mjs`](../src/features/sheep/health-records.test.mjs)
- [`src/features/sheep/health-records.ts`](../src/features/sheep/health-records.ts)
- [`src/features/sheep/mating-form-screen.tsx`](../src/features/sheep/mating-form-screen.tsx)
- [`src/features/sheep/photo-storage.ts`](../src/features/sheep/photo-storage.ts)
- [`src/features/sheep/question-at-end.tsx`](../src/features/sheep/question-at-end.tsx)
- [`src/features/sheep/refused-animal.tsx`](../src/features/sheep/refused-animal.tsx)
- [`src/features/sheep/sheep-camera-modal.tsx`](../src/features/sheep/sheep-camera-modal.tsx)
- [`src/features/sheep/sheep-details.test.mjs`](../src/features/sheep/sheep-details.test.mjs)
- [`src/features/sheep/sheep-family.tsx`](../src/features/sheep/sheep-family.tsx)
- [`src/features/sheep/sheep-form-screen.tsx`](../src/features/sheep/sheep-form-screen.tsx)
- [`src/features/sheep/sheep-health.tsx`](../src/features/sheep/sheep-health.tsx)
- [`src/features/sheep/sheep-photos.test.mjs`](../src/features/sheep/sheep-photos.test.mjs)
- [`src/features/sheep/sheep-photos.ts`](../src/features/sheep/sheep-photos.ts)
- [`src/features/sheep/sheep-records.test.mjs`](../src/features/sheep/sheep-records.test.mjs)
- [`src/features/sheep/sheep-records.ts`](../src/features/sheep/sheep-records.ts)
- [`src/features/sheep/sheep-status-screen.tsx`](../src/features/sheep/sheep-status-screen.tsx)
- [`src/features/sheep/use-breeding.ts`](../src/features/sheep/use-breeding.ts)
- [`src/features/sheep/use-flock.ts`](../src/features/sheep/use-flock.ts)
- [`src/features/sheep/use-weights.ts`](../src/features/sheep/use-weights.ts)
- [`src/features/sheep/weight-form-screen.tsx`](../src/features/sheep/weight-form-screen.tsx)
- [`src/features/sheep/weight-records.ts`](../src/features/sheep/weight-records.ts)

### `src/features/shell`

- [`src/features/shell/quick-add-sheet.tsx`](../src/features/shell/quick-add-sheet.tsx)
- [`src/features/shell/tab-bar.tsx`](../src/features/shell/tab-bar.tsx)

### `src/features/sync`

- [`src/features/sync/sync-context.tsx`](../src/features/sync/sync-context.tsx)
- [`src/features/sync/sync-status.test.mjs`](../src/features/sync/sync-status.test.mjs)
- [`src/features/sync/sync-status.ts`](../src/features/sync/sync-status.ts)

### `src/features/tasks`

- [`src/features/tasks/task-batch-screen.tsx`](../src/features/tasks/task-batch-screen.tsx)
- [`src/features/tasks/task-form-screen.tsx`](../src/features/tasks/task-form-screen.tsx)
- [`src/features/tasks/task-records.test.mjs`](../src/features/tasks/task-records.test.mjs)
- [`src/features/tasks/task-records.ts`](../src/features/tasks/task-records.ts)
- [`src/features/tasks/tasks-screen.tsx`](../src/features/tasks/tasks-screen.tsx)
- [`src/features/tasks/use-tasks.ts`](../src/features/tasks/use-tasks.ts)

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

- [`src/lib/supabase/client.ts`](../src/lib/supabase/client.ts)
- [`src/lib/supabase/database.types.ts`](../src/lib/supabase/database.types.ts)
- [`src/lib/supabase/request-tools.test.mjs`](../src/lib/supabase/request-tools.test.mjs)
- [`src/lib/supabase/request-tools.ts`](../src/lib/supabase/request-tools.ts)

### `src/lib/sync`

- [`src/lib/sync/attempts.ts`](../src/lib/sync/attempts.ts)
- [`src/lib/sync/care-answers.ts`](../src/lib/sync/care-answers.ts)
- [`src/lib/sync/conflicts.ts`](../src/lib/sync/conflicts.ts)
- [`src/lib/sync/connection-check.test.mjs`](../src/lib/sync/connection-check.test.mjs)
- [`src/lib/sync/connection-check.ts`](../src/lib/sync/connection-check.ts)
- [`src/lib/sync/local-changes.ts`](../src/lib/sync/local-changes.ts)
- [`src/lib/sync/merge.ts`](../src/lib/sync/merge.ts)
- [`src/lib/sync/pull.test.mjs`](../src/lib/sync/pull.test.mjs)
- [`src/lib/sync/pull.ts`](../src/lib/sync/pull.ts)
- [`src/lib/sync/push.test.mjs`](../src/lib/sync/push.test.mjs)
- [`src/lib/sync/push.ts`](../src/lib/sync/push.ts)
- [`src/lib/sync/reliability.test.mjs`](../src/lib/sync/reliability.test.mjs)
- [`src/lib/sync/rows.ts`](../src/lib/sync/rows.ts)
- [`src/lib/sync/server-requests.ts`](../src/lib/sync/server-requests.ts)
- [`src/lib/sync/sync.ts`](../src/lib/sync/sync.ts)
- [`src/lib/sync/tables.ts`](../src/lib/sync/tables.ts)
- [`src/lib/sync/task-checks.ts`](../src/lib/sync/task-checks.ts)
- [`src/lib/sync/upgrade.test.mjs`](../src/lib/sync/upgrade.test.mjs)

### `src/lib/sync/testing`

- [`src/lib/sync/testing/phone-and-server.mjs`](../src/lib/sync/testing/phone-and-server.mjs)

### `src/lib/ui`

- [`src/lib/ui/button.tsx`](../src/lib/ui/button.tsx)
- [`src/lib/ui/disclosure.tsx`](../src/lib/ui/disclosure.tsx)
- [`src/lib/ui/segmented-control.tsx`](../src/lib/ui/segmented-control.tsx)
- [`src/lib/ui/sideways-row.tsx`](../src/lib/ui/sideways-row.tsx)

### `supabase/functions/send-reminders`

- [`supabase/functions/send-reminders/delivery.ts`](../supabase/functions/send-reminders/delivery.ts)

### `supabase/migrations`

- [`supabase/migrations/0012_animal_integrity.sql`](../supabase/migrations/0012_animal_integrity.sql)
- [`supabase/migrations/0013_checklist_integrity.sql`](../supabase/migrations/0013_checklist_integrity.sql)
- [`supabase/migrations/0014_checked_care.sql`](../supabase/migrations/0014_checked_care.sql)
- [`supabase/migrations/0015_sale_decisions.sql`](../supabase/migrations/0015_sale_decisions.sql)
- [`supabase/migrations/0016_care_decisions.sql`](../supabase/migrations/0016_care_decisions.sql)
- [`supabase/migrations/0017_care_reports.sql`](../supabase/migrations/0017_care_reports.sql)
- [`supabase/migrations/0018_reported_care.sql`](../supabase/migrations/0018_reported_care.sql)
- [`supabase/migrations/0019_removed_care.sql`](../supabase/migrations/0019_removed_care.sql)
- [`supabase/migrations/0020_push_token_owner.sql`](../supabase/migrations/0020_push_token_owner.sql)
- [`supabase/migrations/0021_feed_stopped.sql`](../supabase/migrations/0021_feed_stopped.sql)
- [`supabase/migrations/0022_undone_care.sql`](../supabase/migrations/0022_undone_care.sql)

### `supabase/tests`

- [`supabase/tests/concurrency.test.mjs`](../supabase/tests/concurrency.test.mjs)
- [`supabase/tests/held-records.mjs`](../supabase/tests/held-records.mjs)
- [`supabase/tests/local-server.mjs`](../supabase/tests/local-server.mjs)
- [`supabase/tests/many-phones.test.mjs`](../supabase/tests/many-phones.test.mjs)
- [`supabase/tests/migrations.test.mjs`](../supabase/tests/migrations.test.mjs)
- [`supabase/tests/server-database.mjs`](../supabase/tests/server-database.mjs)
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
- `37e80d1` Document local stabilization results, rollout checks and recovery steps
- `3ac5850` Recover interrupted checklist doses and keep disputed care dates visible
- `fc8c909` Bind owner price edits and clears to a single sale decision
- `f14f166` Keep the care review visible and its choices legible on narrow screens
- `bac037f` Retain the exact checklist request across lost receipts and restarts
- `c6f6c36` Record local release blocker evidence and coordinated upgrade requirements
- `00c6246` Keep both care plans whichever completion arrives first and take date answers whole
- `6f0d477` Say when two people confirmed different care dates and list a further pair
- `4523bda` Record the treatment-date evidence for both sync orders and the 0016 upgrade step
- `e418c8b` Keep a treatment ticked under a changed checklist and send the whole care as one answer
- `094d923` Show what was reported beside the task and the day each person confirmed
- `472b75e` Record the changed-checklist and repeated-answer evidence and the 0017 upgrade step
- `8ce0ebb` Keep reported care apart from the planned care and keep both days of one tick
- `a6640ff` Name the product reported and the one the task plans, and the day of each report
- `c93a85c` Record the reported-care and two-day evidence for both sync orders and the 0018 upgrade step
- `da55e7c` Take reports of care on a removed task and stop an undo of care someone corrected since
- `b7289aa` Keep a care as one decision and never let a refused correction hide a withdrawal
- `e48aa3b` Show this phone's version beside the farm's and let refused care stay on the health card
- `25f1ee9` Record the care-decision evidence for both sync orders and the 0019 upgrade step
- `20fe7fd` Count a tick and the event it writes as one change
- `fb8d1ea` Record that one tick counts as one change
- `339b264` Release a phone's token from its previous user and isolate failed reminder batches
- `ed352db` Give up requests that never get an answer so that they cannot hold the sync
- `dfc2d6a` Let button and section texts wrap at large text sizes
- `51c2a68` Keep what others corrected while a form was open and settle pictures left waiting
- `3a7fb14` Record the second audit's evidence and the 0020 upgrade step
- `a8393c6` Let a farm stop using a feed and keep its history, its cost and one decision between phones
- `21ac93a` Offer to stop using a feed, list what is no longer used and take it back
- `7c90204` Record the stopped-feed evidence and the 0021 upgrade step
- `9029c76` Give each migration since 0012 its own transaction and apply them in the tests as the hosted project does
- `0deef2c` Read the database types again after the upgrade to 0021
- `04de8b5` Record the upgrade of the hosted project to 0021
- `8093471` Ignore farm data copies, previews, temporary work and presentation files
- `cda7eb8` Say in the README how a new migration is written and checked
- `247eeff` Check for an open transaction after a refused upgrade without depending on the clock
- `394fe86` Keep a report that an undo or a lost reply would have taken away
- `2ca46db` Keep the sex of an animal that a mating names
- `d9ba4c3` Count a worker who joins while a sync is under way
- `df42957` Line up the rows of choices with the page on the feed and task screens
- `5584a3c` Let two people save at the same moment on a real server in the tests
- `1eb44f6` Record the simultaneous-save evidence and the 0022 upgrade step
- `7feec45` Say on the checklist when a health card and its task give another "Do not sell until" day
- `6f6c0e0` Record the notice about two days on the checklist and its steps on the phones
- `4442d4a` Record the decision to release without the phone session
- `0939426` Number the next version 0.2.0 (3)
- `f399e09` Leave the presentation files out of the build upload
- `fd701b0` Record the build of version 0.2.0 and what it waits for
- `75b6b79` Record the upgrade of the hosted project to 0022 and version 0.2.0 sent out
- `09e5cf4` Keep the equipment and the cleaning on the server and on the phone
- `cf78e5a` Work out what is due, what is to repair and what was done
- `4235ca5` Add the Equipment and Cleaning screens, and their reminders on Home and in Tasks
- `c10a339` Describe the equipment and the cleaning, and what their release waits for
- `3721536` Take the decimal sign of a language from one place
- `0c16547` Keep the supplies of the equipment on the server and on the phone
- `bf2db82` Add the stock of fuel and oil under Equipment
- `8c8d28b` Describe the stock of fuel and oil, and renew the pictures
- `a97c734` Record 0023 and the new daily summary on the hosted project
- `aa4fdc6` Order two notes of one day by the moment they were noted
- `21ed6cd` Read the care of a tick that came without it, and undo none that nobody has read
- `96bfe92` Refuse the care of a tick with its tick, and try both again together
- `3645fb4` Let many phones do as they please on a real server in the tests
- `55ef88a` Record the stability of the server and what many phones showed
- `aaa3bef` Record that the hosted project stays on the Free plan for now
- `fce2f86` Put an entry on the phone once what belongs to it is there
- `1e274f7` Say when part of the farm may still be missing
- `5be1a93` Stay on the farm the app is on until a joined one is there
- `a19d6ad` Give the three numbers of Home their height on a phone
- `628ccfb` Give words their room on a small phone, with large letters and in French
- `a650bc7` Record the test with a real account and what the screens of a phone showed
- `3a4bda7` Number the next version 0.3.0 (4)
