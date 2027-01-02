# Notifications

What people are told of, when, and how it reaches them. The database part is in migrations 0026 to 0030, 0035, 0036, 0039 to 0043, 0045 and 0046, the part that sends in [`supabase/functions/send-reminders`](../supabase/functions/send-reminders), the part of the app in [`src/features/notifications`](../src/features/notifications).

**The server part is on the hosted project since 2026-12-28, and the app that goes with it, version 0.6.0, was sent to the owner the same day.** A phone with version 0.5.0 gets the summary, and what is urgent at once, in the words it knows, and has neither the bell nor the choices. [How it was put there](#putting-it-on-the-hosted-project) and the [way back](#the-way-back) are at the end.

**Migrations 0035, 0036, 0039 to 0043, 0045 and 0046 are on the hosted project since 2027-01-02** ([how it went](STABILIZATION.md#deployment-of-2027-01-02-what-five-looks-from-outside-brought)), with the function that goes with them. The app has its part since version 0.8.0 ([sent on 2027-01-02](STABILIZATION.md#version-080-sent-on-2027-01-02)). The first two are what this page says of a message that is looked at once more before it goes, of hours that are changed while it waits, of who knows of something urgent already and of a day that is corrected. The others are what it says of a stock that nobody has counted, or that was counted before older use arrived (0039, 0041), of a lambing that is only possible (0039), of a payment that is due beside one that is only owed (0040) or late since several days (0043), of the animals that somebody was told about (0042) and of the entry that asked for each of them (0045), and of a cleaning that somebody planned for the day on which it comes back (0046). What was wrong with the server of 2026-12-28 is in the [review](STABILIZATION.md), issues 55 to 58 and 63, and [after the review of the screens](STABILIZATION.md#after-the-review-of-the-screens-on-2026-12-30).

## What a person is told

| Weight | What | When |
| --- | --- | --- |
| Urgent | An animal in danger (someone said so), an urgent breakdown, a feed that is known to have nothing left, a supply that the farm cannot do without and that is known to have nothing left, a lambing more than 3 days late (for two weeks) | By itself, within a minute of reaching the server |
| Important | A care due today or late, a lambing to come, a stock that runs low or is empty, a service or a repair, an important task due or late, a payment whose agreed day has passed | In the summary |
| Normal | What is still to come, the cleaning, the washing, the other tasks | In the summary |

- **The summary** comes in the morning, at the hour each person has chosen. Whoever has chosen nothing gets it when it always came, at 07:00 universal time. A second one in the evening, for the day after, is there for those who want it. A day with nothing to see to has none.
- **A task** can have a reminder of its own, so long before its hour; without an hour, before the hour of the morning summary. Whoever is given a task is told at once.
- **The same is not said twice.** Something urgent that nobody has read or settled comes back after a day, three times in all. What is done, bought, repaired or removed is settled, and a push that is still waiting is taken back. Whoever made a thing urgent is not alerted of it: they know. Whoever only gave the hay another name, or fed from it while there was enough, is told like everybody else.
- **What waits is looked at once more before it goes.** A message can wait for hours: for the end of the quiet hours, or to be tried again. Right before it leaves, the server looks at what the farm has to see to at that moment and at what this person wants by then. A summary is written anew, and goes nowhere when nothing of it is left. What was done, given to somebody else or turned off in the meantime is over, and stays so when it is turned on again. New quiet hours count for what waits already, and so do [new hours](#when-the-hours-are-changed). The evening speaks of the day after: when that day has come before it could go, the summary of the morning says it instead, or this one speaks of today for whoever has none in the morning.
- **What is not known alarms nobody.** A feed or a supply that was neither counted nor bought is in no message: the app asks to count it, among the tasks. A ewe that was only mated has a lambing that is possible, and the words say so. A sale without a day that was agreed on is never due: 30 days after it a follow-up is suggested, once, in those words.
- **One work is told once.** A cleaning or a service that somebody planned for the very day on which it comes back by itself is in the summary as that task alone. Whoever wants to hear of tasks, or of cleanings and services, is told of it, and as many days before as they chose for either. As soon as the two are for two days, each is told on its own.
- **What a person was told keeps up with the thing.** When the day of a task, a care or a payment is corrected, the line behind the bell has the new day, and its weight and words with it. It is not told a second time for that, unless it has become urgent.
- **The rules are those of the app.** The server and the phone work out the same list from the same data: [`reminder-rules.test.mjs`](../src/features/notifications/reminder-rules.test.mjs) and [`own-notifications.test.mjs`](../src/features/notifications/own-notifications.test.mjs) hold the two against each other on farms made at random.

## What a person can choose

Farm, Settings, Notifications (or the wheel in the list behind the bell).

- For **this phone**: whether it rings, with a sound, with a vibration (Android), and a test. On Android also whether what is urgent rings on Do Not Disturb: only the phone can change that, and the line leads to where it does. A reminder comes to its minute, and nobody is asked for that.
- For **this farm, on all their phones**: everything on or off, what is urgent at once or with the rest, each subject, with what is still told of it when it is off (a stock that is out, a breakdown that cannot wait and a late lambing are urgent, and stay on as long as the urgent alerts are), how many days before (0 to 14), the hours of the morning and of the evening, quiet hours, with the hours themselves and whether what is urgent is held too, how long the list is kept (30 days, 90 days, a year).
- For **the owner alone**: payments to receive, off as long as they do not ask. A push says "Payment to receive" and nothing else. Names and amounts come on a locked phone only when the owner asks for that too ("Payment to receive: Ousmane", "Due today: 20,000 FCFA · Total outstanding: 70,000 FCFA"), and so does a word on the money of each month. What is due by a day is never said beside all that is owed as if they were one: each amount has its name. They are what is owed at the moment the message goes: they are looked up then, and written down nowhere. In the app itself, the list behind the bell has them on the owner's phone, which works them out from what it holds, whatever was chosen for the locked phone. A worker is never told anything of the money: the server does not even read it for them.

The hours follow the clock of the phone last used, also when it changes for the summer. The quiet hours are the app's own: the page says that sound and Do Not Disturb are set separately, on the phone, and promises neither that something rings nor that it does not.

### When the hours are changed

A summary can still be waiting as its person changes the hours: for the end of the quiet hours, or to be tried again. The choice counts from the minute after the server has it, and also when it comes in the very minute in which the message is handed over.

| What was chosen                                   | What comes that day                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------ |
| No summary any more                               | None. When it is turned on again, what was called off does not come back |
| An hour that is still to come                     | One, at that hour                                                        |
| An hour that has passed by then                   | The one that waits, once                                                 |
| A later hour, and then one that has passed        | One, once the quiet hours are over                                       |
| After it was heard: an hour that is still to come | Another one, at that hour                                                |
| After it was heard: an hour that has passed       | Nothing more                                                             |

- The morning and the evening are alike in this, each by itself.
- What goes by the hour of the morning follows it: the reminder of a task without an hour, and the word on the money of a month.
- Something urgent that was only said in a summary that is called off goes by itself.
- What a phone has shown is not taken back. When only one of two phones has it, the other one is not told any more of an hour that is no more.
- The evening of a day can wait over the night. It is left to the summary of the morning where there is one, and is told in its place where there is none.

## How far a notification has come

The server keeps one line per phone it writes to (`private.notification_deliveries`). None of these states says that somebody has seen anything, but the last one.

| State                                       | What is known                                                                                        |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `queued`, `sending`                         | It is written down, and waits to be sent                                                             |
| `accepted`                                  | Expo has taken it and given a ticket                                                                 |
| `passed_on`                                 | Google or Apple has taken it from Expo. **Nobody says whether the phone showed it**                  |
| `failed`, `expired`, `cancelled`, `unknown` | It was refused for good, its time had passed, it was settled or no longer wanted, or Expo never said |
| `opened_at` on the notification             | The person has pressed it                                                                            |

The app says no more than this either. A form that asks for an alert says that one will be requested after sync and that it may not arrive; once the farm has the report, that it was requested; without a connection, or when the farm refused it, that it was not sent. When nobody else is in the farm there is nobody to alert, and it says that.

A failure that can pass is tried again after 1, 2, 4... minutes, 8 times at most. A phone that Google or Apple no longer finds (`DeviceNotRegistered`) is forgotten. Receipts are asked for after a quarter of an hour. A summary is worth sending for 12 hours, a reminder for 3, the rest for a day.

## Without a connection

- **The list behind the bell** is on the phone. Reading and hiding work, and are sent later. Neither does anything to the work that a line speaks of. "Mark all as read" is of all of them; under a subject, or among the important ones, the button says how many it reads and of what, and leaves the others. A line that is over says what became of it only as far as the farm knows: "Done" or "Settled" where that was noted, and else that the notification is not active any more, with the word that the task is still open when it is. A care and a lambing keep for which animals they were, and which entry of each asked for it. They are done where each of these has had what was asked for after that entry: that another sheep got the same vaccine, or this one on another turn, is no answer, and neither is an old entry that somebody adds since. Once the day of the entry was moved, its old line is only said to be over. So is a line from before 0045, of which nobody can tell.
- **The reminders of tasks** are given to the phone itself, which shows them at their moment with the app closed, after a restart and after an update. An Android phone that was off at that moment shows them when it is on again, connection or not: for 12 hours, outside the quiet hours, and in the words of the day it is by then ([`plugins/missed-reminders`](../plugins/missed-reminders)). The phone tells the server which ones it has taken (`own_reminders`), and the server does not send those. The nearest 48 are planned: an iPhone holds 64.
- **The summaries** are the phone's own for as long as the server cannot reach it: at the last sync there was no connection, or the phone has no push at all (no Google services). It plans the next 7 days from what it knows, without the money. They have the same name as those of the server: if both come, one is shown.

What that cannot do:

- A phone that has been away does not know what others did in the meantime: it can remind of a task that is done, or put off, elsewhere. It puts that right as soon as the app is opened with a connection.
- Nothing urgent from another phone arrives without a connection. Google and Apple keep it until the phone is back, for as long as it is worth something.
- An iPhone that is switched off at the minute of a reminder may not show it afterwards: Apple does not say what happens then, reports disagree, and the app cannot help it there. The task is then in the app, for today or late, and in the next summary. To be seen on a real one (step 5 below).
- A phone whose maker closes apps for good ("force stop", some battery savers) shows nothing until the app is opened again. This is true of every app, for pushes too.
- What the server refused of a phone reminds of nothing: it is not the farm's.

## What the phone decides

- **Do Not Disturb** silences everything, also what is urgent, until the person says otherwise in the phone: the app cannot do it for them. On Android that is "Override Do Not Disturb" on the page of the "Urgent alerts", where the settings of the app lead. Its name and its place depend on the brand; on some Samsung phones the page only shows it once "Manage notification categories" is on (Settings, Notifications, Advanced settings).
- **The focus modes of an iPhone** let what is urgent through, as it is sent as "time-sensitive", unless the person turned that off in the settings of the phone. The silent switch stays stronger. Apple can let an app pass that too, with a permission that it gives to few: the app does not ask for it.
- **Android** shows each way to ring in its own settings ("Reminders", "Urgent alerts"...). What the person changes there counts.
- **Reminders on their minute** need a permission that Android gives with the installation (`USE_EXACT_ALARM`). Google Play only takes it from alarm clocks and calendars. The app is given out by a link, where that does not matter. To publish it there, `plugins/missed-reminders` has to ask for `SCHEDULE_EXACT_ALARM` alone, and each person allows it with the button that the settings still have for that.
- **An iPhone** has no choice of vibration for an app: it goes with the sound and with the settings of the phone.
- **Google and Apple** say that they have taken a push, never that the phone showed it. A phone that is off or away gets it when it is back, for as long as it is worth something.

## Who is told

Only the people who are in the farm at that moment, each by their own choices. Leaving a farm, being taken out of it or signing out ends it: the registration goes, the phone takes back what it had planned, and a push that was already on its way to somebody else's session is not opened. Someone who signs out without a connection leaves a registration behind: the phone stops listening by itself, and the next person who signs in on it takes the place. Each farm is chosen on its own.

## Looking after it

```sql
select public.notification_health();                                  -- the last run, what waits, the states and errors of the last day
select * from private.notification_failures order by id desc limit 20; -- what went wrong, by step
```

`last_run_at` is a minute old at most. `waiting_since` is empty, or recent. A failure of the step `sender` says that the function could not be called: what was to be sent waits, and the bell of the app has it all the same. One of the step `check` says that what waited for the people of a farm could not be looked at once more: it went as it was written down. A night job (`notifications-clean`) takes away what people no longer keep, and what was told to somebody who has left.

Two or three calls to the function a day are the usual load of a small farm: it is only called when something waits to be sent. The run of each minute asks a few empty tables and ends: about 15 milliseconds on this computer with a made-up farm of 3,000 sheep, 24,000 events of care and ten people, and 0.4 seconds in a minute in which something changed there.

## Trying it on a phone

Nothing below was done on a physical phone yet. The scheduler of the database, its call over the network, the function and the API ran together on a whole Supabase on this computer, with something that answers in the place of Expo. The Android emulator showed the reminders that the phone gives by itself. No push of this has been seen on a real phone yet.

Before: version 0.6.0 on the phones, from the link of Firebase. Two phones, a test farm, an owner and a worker.

An Android phone installs the app from the link of the build, as it did the versions before. Google's key for the pushes was given to Expo when the project was set up. For an iPhone no version was ever made, and the first one needs more:

1. An Apple Developer account, which is paid by the year (99 dollars). Without one there is neither an app on an iPhone nor a push.
2. `eas device:create` gives a link, to be opened on the iPhone. Only the phones that are known when the app is made can install it: one that is added later needs another build. With a new account Apple can take one to three days to let a phone in.
3. `eas build --platform ios --profile preview`, with a yes to its two questions about pushes ("Setup Push Notifications for your project" and "Generating a new Apple Push Notifications service key").
4. From iOS 16 on the phone asks for its Developer Mode when the app is opened for the first time: Settings, Privacy & Security, Developer Mode, then a restart.

Android, then the same on an iPhone:

1. Settings, Notifications, turn it on. The phone asks for permission. "Send a test": the page says that it is on its way, then that it has arrived.
2. Android: press "Urgent alerts in Do Not Disturb" and turn on what the phone calls "Override Do Not Disturb". Back in the app the line is on. Then put the phone on Do Not Disturb for step 3: the emergency rings all the same. On an iPhone turn on a focus mode and try the same, without changing anything first.
3. As the worker note an emergency on a sheep, from the + button. The owner's phone rings within about a minute, also when it is locked. A press opens the sheep. "Close emergency" on one phone asks first; once it is closed, it is settled on the other after a sync.
4. A task for the worker, today, in ten minutes, with a reminder 5 minutes before. The worker is told at once that it is theirs. Then put the phone in flight mode: the reminder comes at its minute. Press it: the task opens. Mark it as done.
5. The same with the app closed, then after the phone was started again. Then switch the phone off a minute before a reminder and on again after it: an Android phone shows it once it is unlocked. Write down what an iPhone does.
6. Quiet hours over the next hour: an emergency still rings. Turn off "Let urgent alerts through": it no longer does.
7. The summary: choose an hour a few minutes ahead. It comes once, on each phone of that person, with what the Tasks tab shows.
8. Sign out: nothing comes any more. Sign in as somebody else on that phone: only what is theirs.
9. Say no to the permission in the settings of the phone, open the app, say yes again: it rings again without another choice.
10. In French: the same words as in the app.
11. As the owner turn on "Payments to receive", sell a sheep that is not paid whole, to be paid by today. The next summary has it on the owner's phone and not on the worker's, without the name or the amount. Then turn on "Show names and amounts": the one after that has both, on the owner's phone alone. With a second sale to the same buyer, for a later day: the amount of today and all that is owed are said apart. Once both days have passed: what is overdue in all, and the oldest of the two days.
12. With migration 0035: quiet hours over the hour of the summary, and a vaccine that is due today. Note the vaccine before the quiet hours end: the summary that comes no longer asks for it, and none comes when there was nothing else.
13. With migration 0036: quiet hours over the hour of the summary again, and something that stays to do. Once its hour has passed, put it to an hour after the quiet ones: it comes at that hour alone, and not at the end of the quiet hours. Another day turn the morning off while it waits: none comes, also when it is turned on again before the quiet hours end. The same with a summary in the evening.

## Putting it on the hosted project

Done on 2026-12-28, each step with the owner's word: how it went is in the [review](STABILIZATION.md#deployment-of-2026-12-28-what-people-are-told). The app went to him alone.

1. **A copy of the data**, as before each migration.
2. **The function** `send-reminders`. It still answers the daily call and the test of today's app, in the same words: nothing changes yet.
3. **Migrations 0026 to 0029**, after a dry run that shows these alone (the tool applies all that it finds: 0030 is put aside for this step). They add columns and tables and rewrite no row of the farms. The summary of 07:00 goes on: 0026 only makes it count as the app does. The app of today does not know the day by which a buyer is to pay: when it corrects a sale, the server keeps that day.
4. **Migration 0030**, which starts the run of each minute in the place of the daily one. People keep what they have: those who have chosen nothing get their summary at 07:00 as before. From here on what is urgent goes out by itself, also to the app of today, in the words it knows.
5. `npm run db:types`, the security advisor (one known notice more: `release_phone` can be called by anybody who is signed in, and only takes a phone away from somebody else), then `notification_health()` after a few minutes.
6. **The app**, version 0.6.0. It needs the new columns: not before step 3. The app of today works with the new server.

Migrations 0035, 0036, 0039 to 0043, 0045 and 0046 and the function that names the amounts went there on 2027-01-02 with 0032 to 0034, 0037, 0038, 0044 and 0047, the function first: the steps are in the [review](STABILIZATION.md#putting-it-there), and so is [how it went](STABILIZATION.md#deployment-of-2027-01-02-what-five-looks-from-outside-brought).

## The way back

- **Without 0035, 0036, 0039 to 0043, 0045 and 0046 again**: as long as no phone has the app that comes with them, [`way-back-to-0031.sql`](../supabase/tests/way-back-to-0031.sql) makes the server what it was before 0032 to 0047. No row changes, but for a stock that was counted as nothing, which the server of before has no word for: that count goes, and the stock is again one of which nothing is known. The function goes back with it.
- **Stop the new way of sending**, and go back to the daily summary:

  ```sql
  select cron.unschedule('notifications');
  -- The call of each day at 07:00, as 0010 made it.
  select cron.schedule('send-reminders', '0 7 * * *', $job$
    select net.http_post(url := endpoint.decrypted_secret,
      headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',auth_key.decrypted_secret),
      body := '{"mode":"daily"}'::jsonb, timeout_milliseconds := 60000)
    from vault.decrypted_secrets endpoint, vault.decrypted_secrets auth_key
    where endpoint.name = 'reminders_url' and auth_key.name = 'reminders_cron_secret';
  $job$);
  ```

  The function still answers that call. What was written down stays, and nothing of the farms depends on it. The night job (`notifications-clean`) goes on: it also takes away the changes that nobody looks at any more.

- **Stop everything at once**: the first line alone. No push leaves any more, and the app goes on: the bell, the list and the reminders of the phone itself do not need the server.
- **Go forward again**: `select cron.unschedule('send-reminders');`, then the line of 0030 that schedules `notifications`.
- **The app**: a phone only takes the version before (0.5.0) once the new one was removed from it, and the farm then comes back from the server. What was not sent yet goes with the app: sync first, until the settings say that nothing waits. The new columns stay, and 0.5.0 ignores them.
- **The function**: the version before is in Git (`709868a`) and can be deployed again. It only knows the daily call and the test.
