# Design

Mockups for the mobile app. They guide the React Native screens: the structure, tokens and components matter more than pixel-exact copies.

![The screens](screenshots/overview-en.png)

## Files

| Path | Content |
| --- | --- |
| `mockups/index.html` | All screens side by side. Open it in a browser. The switch at the top shows the French version. |
| `mockups/*.html` | One file per screen (390 x 844). Navigation, tabs and main rows are clickable. Add `?lang=fr` for French. |
| `mockups/components.html` | States the screens do not show: sync states, loss and large amounts, long tag numbers. |
| `mockups/styles.css` | Design tokens and components. |
| `mockups/mockup.js`, `mockups/translations.js` | System bars, icons, navigation and the French texts. |
| `screenshots/en`, `screenshots/fr` | PNG of every screen in both languages, plus `overview-en.png`, `overview-fr.png` and `components.png`. |
| `screenshots/app-ui-kit.png` | The components as built in the app (`src/lib/ui`), taken from the development screen `/dev/kit`. |
| `screenshots/app-members.png` | The Farm tab and the members screen as built in the app, with a name being corrected and a change that waits for a connection. They have no mockup of their own. |
| `screenshots/app-farms.png` | The farms of an account as built in the app: "Your farms" with the farm the app is on, the Farm tab of a farm the person works on (its name is the button that changes farm, and it has no Finance), "Another farm" without a connection, four farms after one was created and one joined, and the list in French. They have no mockup of their own. |
| `screenshots/app-settings.png` | The settings as built in the app: up to date, an hour after the last sync, after a "Sync now" without a connection, the question before signing out with a change that was not sent, and in French. They have no mockup of their own. |
| `screenshots/app-animals.png` | The Animals tab as built in the app: the empty flock, the list, the form of a new sheep with its messages and its four closed parts, the purchase and the notes of a sheep being filled in, an animal the server refused, the profile of an animal with its tabs, the curve of its weights and the row of its family, a profile with what the closed parts say of the animal, a weight being noted, the list of its weights, the screen that records its sale, its profile afterwards, the group of the animals that were sold or died, the question before an animal is deleted, and the list in French. |
| `screenshots/app-weighing.png` | The weighing session as built in the app: the flock as the list of the day, an animal on the scale, the question about a weight far from the one before, the end of the list with the animals that are done, and the list in French without a connection. |
| `screenshots/app-family.png` | The Family section of a profile as built in the app: the tree with the offspring, the mating card, the list of all the rams being searched, the card once a ram was picked there, an animal whose parents are not recorded, and the tree in French. |
| `screenshots/app-feed.png` | Feed as built in the app: the stock of the owner with the cost of the month, the end of a new feed item with its first stock, a purchase with its cost, the history with the costs on the purchases, the same stock seen by a worker (no cost anywhere), and a feeding kept on the phone without a connection. Compare with `mockups/feed.html`. |

## Principles

1. **Farm first, species second.** Home, Tasks, Feed and Finance belong to the farm. Sheep is the first module and poultry fits in without a redesign.
2. **Usable outdoors with one hand.** Touch targets are at least 44 px, the main action sits at the bottom, body text is at least 13 px and every text and background pair has a contrast of at least 4.5:1.
3. **A status is never colour alone.** Every status has an icon, a label and a colour.
4. **Offline is normal.** Nothing blocks data entry without a connection, and the app says so when it is not up to date.
5. **French and English.** Every screen was checked with the longer French labels.
6. **Screens scroll.** The mockups keep the status bar and the gesture bar free. Content that does not fit continues under the bottom bars, and the main action stays fixed above the navigation.

## Navigation

Bottom tabs: **Home**, **Animals**, **+** (quick add), **Tasks**, **Farm**. The active tab has a filled shape behind its icon and a bold label.

- **Home:** key numbers, today's tasks and the month's money for the farm.
- **Animals:** one species at a time, with three sections for the whole herd: **List**, **Breeding** and **Weighing**.
- **A sheep:** opened from the list, with its own sections: **Overview**, **Health**, **Breeding** and **Family**. Overview is a summary with shortcuts to the other three.
- **+:** a sheet with the actions for the current species (weight, vaccine or treatment, new sheep, mating, birth, weigh several) and for the farm (feeding, expense, income).
- **Tasks:** every reminder in one list (late, today, this week). A task for several animals opens a checklist: ticking an animal records the event on its own card. The badge counts what is late or due today.
- **Farm:** feed, equipment, cleaning, finance, reports, members and settings. A part that is not built yet is shown dimmed, with "Soon". Money is the owner's business: a worker's Farm tab has no Finance.
- **A screen opened from another one** (Members and Settings, from the Farm tab) has a back button and its title in the middle. What belongs to the farm has the farm's name under it. The bottom navigation stays, and pressing its tab again leads back to the tab's own screen.
- **Settings** are one row under the tiles of the Farm tab. They hold what belongs to the person and the phone, not to the farm: the language, when the phone last synced with "Sync now", the account and "Sign out".

### Herd level and animal level

| Where                            | What                                                                      |
| -------------------------------- | ------------------------------------------------------------------------- |
| Animals > Breeding               | The herd: pregnant ewes, upcoming lambings, rams in use                   |
| Animals > Weighing               | A weighing session for many animals: pick or scan, enter the weight, next |
| Tasks                            | Health work for a group (vaccinate 6 lambs, deworm 4 ewes)                |
| Sheep > Health, Breeding, Family | One animal only                                                           |

## Rules that apply everywhere

- **Species switcher:** always the same segmented control, directly under the header. Farm-level screens (Home, Tasks, Feed, Finance) have **All**, which is the default. Animals has no **All**, because a list shows one species. The switcher filters the whole screen. Items that belong to no species (shared feed, equipment, cleaning) show under every choice.
- **Sync state:** only Home and the settings have the quiet green "Up to date" pill, after a successful check with nothing waiting or refused. Under the header of each farm screen, a neutral banner counts changes being sent or waiting. It stays in view as the list scrolls. An orange warning says when the phone is offline, even with no changes, or when the server could not complete the sync. Press it to try again. A refusal has its own red banner at the start of the list, even while the next change is being sent.
- **Last sync:** the settings tell when everything was last sent and read, in words that stay right while the screen is open: "Just now", then the minutes for an hour ("12 minutes ago"), then the day and the time as the language writes them ("Today at 2:32 PM", "Yesterday at 2:32 PM", "December 13 at 2:32 PM"; "Aujourd'hui à 14:32" in French). "Sync now" is the main button of that card. When it could not sync, it says why just above the button, in orange like the banner: nothing is lost.
- **Withdrawal period:** an animal that must not be sold shows it in red on its row in the list and at the top of its profile, not only on the health screen.
- **Money:** the result has its own line with a sign, an icon and a label ("Profit" in green, "Loss" in red). Income and expenses sit below. Amounts never share a line with a third number, so large FCFA figures fit.
- **Green fills** are kept for the main action and for selection, not for information cards.
- **Family tree:** the animal is on the left, its parents and grandparents to the right. Tapping an ancestor moves the tree to that animal, so any depth can be reached. The mating check always looks 3 generations up (parents, grandparents, great-grandparents), like `sheep_ancestors(id, 3)` in the database.
- **Long tag numbers** are shortened at their start, so the last digits stay visible. In a list the name beside a tag number gives way first: it has the room the tag number leaves. (The app cuts at the start on a phone. The web preview still cuts at the end.)
- **Forms** show the few fields everyone fills first. The rest is in closed sections (parents, measurements, purchase, notes).
- **A choice between two** (ewe or ram) has no answer chosen in advance for a new record: one that is there from the start is saved without a look.
- **Dates** are typed as three numbers with the number keys: day, month, year, in that order in both languages. The cursor moves to the next part by itself. For a birth date of some years ago this is quicker than turning the pages of a calendar.
- **Entering several records in a row:** "Save and add another" empties the form, says under the header which record was just saved, and puts the cursor back in the first field.
- **Form errors:** a problem with one field is written under that field, with an icon and a red border. A problem with the whole form (wrong password, no connection) is a banner above the button. Messages go away as soon as the user types.
- **Keyboard:** while the keyboard is open, the field being typed in stays whole above it, together with the rest of the form down to its button when there is room. The button can always be reached by scrolling, and one press on it is enough. The bottom navigation stays where it is, under the keyboard.
- **Sending:** while a form is on its way its button shows a spinner, its fields cannot be changed and the other buttons of the screen are switched off. Pressing a button again after a lost connection never does the thing twice.
- **Codes:** an invitation code can be typed in small letters, with the spaces or dashes of a message. The field keeps its 10 characters and shows them in capitals. Where a code is shown or shared, it is written in two groups of five, easier to read out.
- **People:** a worker is shown under the name the owner typed when inviting them, the owner as "You" on their own phone and "Owner" on the others. Nobody sees another member's email.
- **Taking something away** (a worker out of the farm, an animal out of the flock) is never one press. The row or the button asks once more in its own place, with a red button for the action and a soft one to keep things as they are.
- **Deleting a record** is for a mistake, and is kept away from the daily presses: at the very end of the form that corrects the record, under a line, with a few words that say what it is for. When it cannot be done (an animal that has offspring), the words say why in the place of the button.
- **Changing something in a list** (a worker's name) happens in the row's own place: a pencil on the row turns it into a small card with the field, "Cancel" and "Save", and the keyboard opens at once.
- **A change is saved on the phone first**, and so is what is created there (a farm, an animal). It shows at once, with or without a connection. The first-day checklist explains this. If the server refuses a change to a worker, the banner leads to Members, where the row says so in red and offers to undo it. An animal the server refuses (its tag number was taken on another phone) comes first in the Animals list, as a red card that says why, with "Correct" and "Remove": the banner leads there. For a refused farm the owner can keep it or confirm removing the local copy.
- **Signing out with changes that could not be sent** asks first, where the "Sign out" button was: "Stay signed in" (soft) or "Sign out anyway" (red).
- **What a press makes appear** (a new code, a question) is scrolled into view by itself, also on a small screen.
- **Language button:** with two languages, the button on the sign-in screen names the other language in that language ("Français" on the English screen). One tap switches and the choice is remembered. The mockup shows a menu instead, which is for the day there are more languages. In the settings both languages show side by side, each under its own name, and the one in use is selected.

## Tokens

| Token          | Value                  | Use                                           |
| -------------- | ---------------------- | --------------------------------------------- |
| Background     | `#F6F3EC`              | Screen background                             |
| Card           | `#FFFFFF`              | Cards, rows, inputs, navigation bar           |
| Line           | `#E2DDD0`              | Card borders and dividers                     |
| Primary        | `#2F5D3A`              | Main buttons, selection, links, "good" status |
| Primary soft   | `#E3EBDD`              | Fill behind primary text and icons            |
| Text           | `#1F2A21`              | Main text                                     |
| Secondary text | `#5B6558`              | Descriptions and labels                       |
| Neutral soft   | `#E9E4D6`              | Inactive controls, neutral status             |
| Warning        | `#9A4408` on `#FBE3CC` | Due soon, low stock, offline                  |
| Danger         | `#A12A21` on `#F9DDD8` | Late, not allowed, loss, refused change       |

- **Font:** Inter. Sizes: 26 screen title, 22 to 24 key numbers, 17 section title, 15 to 16 body and inputs, 14 description, 13 chips and labels, 12 tab labels.
- **Shape:** cards 16 px radius with a 1 px border, inputs 14 px radius, chips and buttons fully rounded.
- **Spacing:** 20 px screen padding, 12 px between blocks, 8 px between rows.
- **Sizes:** main button 52 px high, secondary button 44 px, input 52 px, bottom navigation 60 px plus the gesture bar.

## Components

- **Status chip:** icon and label on a soft fill. Four kinds: good, warning, danger, neutral.
- **Row:** round icon badge, title, one-line description, then a chip, a value or an arrow.
- **Number card:** a large value with a short label. Three per line.
- **Tile:** a door to one part of the farm: round icon badge, name, one line of news. Two per line. Dimmed when its screen does not exist yet.
- **Back header:** back button, title in the middle with one line under it, for a screen opened from another one.
- **Progress card:** title, chip, bar and a one-line explanation (pregnancy, feed stock, task progress).
- **Curve:** values over days, in a card: a line through the points on a real axis of time, a soft surface under it down to a foot line, a dot on the last point, two to four lines with their numbers, and a word under each end. The scale is around the values, not from zero: its top is the highest value and its foot the round value under the lowest one, or further down, since it never shows less than a fifth of the highest value. The lines are a round step apart (1, 2 or 5 times a power of ten). A screen reader is told the whole curve in one sentence.
- **Closed part of a form:** a line with an icon, a title, one line that says what the part holds (what was filled in, or what it is for) and an arrow; a press opens its fields under it, inside the same card. For what most entries leave empty, so that a form stays short.
- **Segmented control:** species switcher and two-way choices (sex, sign in or create account).
- **Underline tabs:** sections inside a screen, their line from edge to edge. A section that is not built yet is dimmed, with "Soon" under its name. Too wide for the phone (large text, a longer language), the row scrolls sideways like the filter chips, with the same arrow.
- **Filter chips:** a row that scrolls sideways, each chip with its count. The row runs to the edge of the screen. While chips are hidden past that edge, an arrow stands there and a press on it shows them: a cut chip alone is not enough, since the edge can fall between two chips. The chosen chip is always brought whole into view.
- **Thumbnail:** the rounded square at the start of an animal's row, and a larger one at the head of its profile. It shows the species until the animal has a photo.
- **Date field:** three numbers in one box (day, month, year), with the label above and the message below like any input.
- **Banner:** offline, sending, refused change, withdrawal period.
- **Money card:** result line with sign and chip, income and expenses below.
- **Input:** label above, 52 px field, optional button inside (scan, show password). For the one number a screen asks (a weight), a taller field with large bold digits and the unit at its end.
- **Action bar:** one or two buttons fixed above the navigation.
- **Sheet:** quick add, opened by the + button.
- **Pedigree box:** tag number, then sex icon with the name.

## Screens

| Screen | File | What it shows |
| --- | --- | --- |
| Sign in | `mockups/sign-in.html` | Language, sign in or create an account |
| Create or join a farm | `mockups/farm-setup.html` | Farm name for an owner, or the 10-character code for a worker |
| Home, first day | `mockups/home-empty.html` | Checklist of the first steps |
| Home | `mockups/home.html` | Sync state, species switcher, key numbers, today's tasks, month's money |
| Tasks | `mockups/tasks.html` | Late, today, this week, with one-tap "Done" |
| Task for several animals | `mockups/task-batch.html` | Checklist of the animals, scan to tick |
| Quick add | `mockups/quick-add.html` | Actions for the species and for the farm |
| Animals: list | `mockups/animals.html` | Search with ear-tag scan, filters, weight and status per animal |
| Animals: empty | `mockups/animals-empty.html` | First animal |
| New sheep | `mockups/sheep-form.html` | Photo, tag, sex, birth date, breed, then optional sections |
| Weighing session | `mockups/bulk-weighing.html` | Pick or scan, weight, save and next |
| Sheep: overview | `mockups/sheep-profile.html` | Identity, withdrawal warning, weight curve, shortcuts |
| Sheep: health | `mockups/health.html` | Vaccines, treatments, withdrawal period |
| Sheep: family | `mockups/family-tree.html` | Pedigree, offspring, which rams are safe to mate |
| Animals: breeding | `mockups/breeding.html` | Pregnant ewes with progress to the expected lambing date |
| Feed | `mockups/feed.html` | Farm stock with days left, cost per animal, last feeding |
| Farm | `mockups/farm.html` | Shared modules, reports, members, settings |
| Members | no mockup, see `screenshots/app-members.png` | Who is in the farm. The owner invites a worker by name, shares or cancels the code, corrects a worker's name, removes a worker |
| Settings | no mockup, see `screenshots/app-settings.png` | The language, when the phone last synced with "Sync now", the account and "Sign out" |
| The app cannot open its data | no mockup, an empty state of the kit in the middle of the screen | Shown in place of the whole app when the phone's database cannot be opened: what to do and "Try again", or "Update the app" when the data was saved by a newer version |

## Changes from the first mockups

- Home was a sheep screen ("My flock"). It is now the farm's screen.
- Feed, equipment, cleaning and finance had no entry in the navigation. They live under the Farm tab.
- One species switcher everywhere, with an explicit **All** on farm-level screens.
- The withdrawal warning is on the animal's row and profile, in red.
- The sheep profile opens on an Overview, and herd-level breeding and weighing moved to the Animals tab.
- The money card is white with the result on its own line. Feed cost is a plain card.
- The bell is gone: the Tasks tab is the only place for reminders.
- The family tree is a pedigree read from left to right, with room for long tag numbers and no generation toggle.
- New screens: sign in, create or join a farm, first-day Home, Tasks, task for several animals, quick add, animal list and its empty state, new sheep, weighing session.
- The mockups show the phone's status bar and gesture bar, and screens scroll under a fixed action bar.
- Create or join a farm also names the account that is signed in and offers to sign out, so nobody is held there with the wrong account. While the app asks the server whether the account already has a farm it shows a short wait. If it cannot ask, it says so and offers to try again: it does not offer to create a farm, which could give a second farm to someone who has one. Once the server has said that the account has no farm, creating one needs no connection: Home opens on it at once, and its banner says that the farm has not been sent yet. A worker whom the owner removed from the farm finds this screen again: a grey notice above the two cards then says why ("You are no longer in the farm you worked on"), that the farm is no longer on the phone, and that a new code from the owner lets them in again. The mockup has no such state.
- The invitation code is written in the app's own font, bold and spaced out, where the mockup used a second, typewriter font. In its field it starts at the left like any other text: written in the middle, an Android phone no longer let the screen scroll from there.
- The Farm tab has one row under its tiles where the mockup lists the settings. It opens a screen of its own, built from the components: the language as a choice of two, the last sync with "Sync now", then the account and "Sign out". Notifications are not there yet. The header of the Farm tab has no farm switcher.
- Animals, as built so far: the three sections of the mockup under the species switcher, List, Breeding and Weighing (the last opens the weighing session above the list, which is found again on the way back, since the session is a screen of its own with its header). The five groups of the flock, "Pregnant" among them, and a sixth beside them for the animals that were sold or died, no button to scan an ear tag, and the magnifying glass at the end of the search field, where a cross takes its place once something is typed. A press on a row opens the animal's profile. Adding is the + button of the navigation ("New sheep"), and the button of the empty flock.
- Sheep profile, as built so far: the head of the mockup (the place of the photo, tag number and name, breed, what the animal is called at its age, its birth, and a chip for alive, sold or dead), the farm under the title, the chip "Pregnant" beside "Alive" for a ewe that carries, the four tabs of the mockup, and a card for the weight: the last one with the day it was weighed, the change since the weighing before ("+0.5 kg since Nov 9", not "this month": weighings are not monthly), "Add weight" and "All weights". From the second weighing on the card draws the curve of the mockup, with two differences: the days are on a real axis of time, with the first and the last month under its ends, and the scale is around the animal's own weights instead of starting at zero, which flattens the growth of a lamb. Weighed once, the card says that one more weighing draws the curve. Under the weight, the row of the family, as in the mockup: the tag numbers of the sire and of the dam and how many offspring, and it opens the Family section. The rows for the health and for the breeding are under the weight too, each with what comes next and its chip (the lambing due, else the last lambing or how many matings); the camera button comes with its feature. The pencil of the header opens the form on the animal. Deleting has no mockup: it is the last thing of that form. Neither has "Sold or dead": a row under the weight opens a screen that asks what happened and the day, and the sale price on the owner's phone. For an animal that is gone, the row says how and when it left, and the same screen corrects it or puts the animal back in the flock.
- Family, as built so far: the tree of the mockup in its three columns, the animal in green, each ancestor with the sign of its sex before its name, or before what it is called at its age when it has none. A place nobody is recorded for has the broken outline of the mockup; the two places above an unknown parent are left empty instead of being drawn as two more unknowns. A press on an ancestor opens its own profile on its family. The head of the profile stays above the tabs in every section, where the mockup puts the animal in the header of this one: the tabs then do not move under the finger that chose one. The offspring are rows of their own under their count, each leading to its profile (the mockup has one card for one lamb); the first five show, and all of them when asked. The mating card has the question and the answers of the mockup, each animal with its age under its tag number since lambs are in the list too. "Safe" is the green chip of the mockup. A close relative has a red chip that says what it is ("Her sire", "Her son", "Same sire", "His granddam"), an ancestor further up that both have an orange one ("Shared ancestor"), and under each such answer a sentence names the animals the two share ("#0701 is the grandsire of #0720 and the sire of #0723."). The card shows six animals at most, those that share nobody first, half of the room being kept for the closest relatives; "See all rams (9)" opens the whole list in the place of the profile, searched like the Animals tab, each row with its chip, and the animal that is picked there comes first in the card. No mating card for an animal that was sold or died.
- Several farms, as built so far: the name of the farm at the top of Home and of the Farm tab is the mockup's button, with its arrow ("Change farm"). The mockups do not show what it opens. It is a screen of the Farm tab, "Your farms": one row per farm of the account, with what the person is there ("You are the owner", "You work here"), the farm the app is on in green with a chip that says "Open", then "Add another farm". A press on another farm opens the app on it and returns to the Farm tab, which then names it. "Add another farm" has the two cards of "Create or join a farm", under a back arrow and without the account. The Farm tab also has a row for it above the settings ("2 farms · Change farm", or "Create or join another farm" for someone who has one), since a name is not known to be a button.
- Feed, as built so far: the screen of the mockup, under the Farm tab. The species switcher, then on the owner's phone the card of the cost of the month with the cost per sheep (no card at all on a worker's phone, and no amount anywhere), "In stock" with "History" and "Add item" beside it, one card per kind of feed as in the mockup (name, what is left and the daily usage, the chip of the days left, the bar, the day to order before or the day it lasts until), "Fed today" under them (no time of day: the entries have a day, not an hour), and the two buttons of the mockup's bar, "Feeding" and "Purchase". Two states the mockup has not: "Out of stock" in red when nothing is left, and "In stock" without days when no feeding of the last 30 days says how long the stock lasts. The bar is full at four times the warning of the item, so the warning itself is a quarter of it. The forms have no mockup: a kind of feed (name, unit with three usual ones to press, the animals as a choice of three, the days of warning with 14 ready, notes, and for a new one a closed part for the stock there is, with what it cost on the owner's phone), and an entry (the feed as a row of chips, the quantity as the large number of the weights, the day typed in three parts, the animals of a feeding, what a purchase cost on the owner's phone, notes, "Save and add another"). Deleting a kind of feed, or removing an entry, is the last thing of the form that corrects it, after a question, as for an animal. The history is a list of rows, the latest first, with a choice of All, Feedings and Purchases over it. The Feed tile of the Farm tab says the kind of feed that runs out first ("Hay: 9 days left", in orange, or red when nothing is left), else how many kinds there are.
- Health, as built so far: the section of the mockup, under the head of the profile that stays above the tabs. The red banner "Do not sell before Dec 20" with the treatment it comes from is under the head, so it shows on every section, and a press on it opens the health section (the mockup has it in the section alone). The three parts of the mockup, Vaccines, Treatments (with the dewormings) and Vet visits, each a heading over rows: the vaccine or product, the day it was done with "Next: Dec 14" for what comes again, and the chip of the mockup ("In 5 days" in orange, "Up to date" in green, "Overdue" in red, "Until Dec 20" in red for a withdrawal). No "See all": the rows are all there. The bar of the mockup, "Record a health event", at the bottom. The list of the flock has the red "Do not sell" chip of the mockup under the weight, and the orange "Vaccine due" (or "Deworming due") when one is due within a week or overdue. The form has no mockup: what was done as a choice of four, the vaccine or product, the day typed in three parts, the next due day and the withdrawal day as two more optional dates, notes, "Save and add another" for a round of vaccinations, and removing at the end of the form that corrects an event, after a question.
- Breeding, as built so far: the herd view of the mockup as the Breeding section of the Animals tab, under the species switcher and the three tabs: the three numbers (Pregnant, Lambing soon, Rams in use), "Upcoming lambings" with "History" beside it, and one card per lambing to come as in the mockup (the ewe, "Mated Jul 15 with ram #0150", the chip "In 3 days" in orange within two weeks, "In 22 days" in grey further off, "Due today" in orange and "2 days overdue" in red, the bar and "Day 147 of 150 · due Dec 12"), with two buttons the mockup has not, "Breeding" to her profile and "Record birth"; the bar of the mockup, "Mating" and "Birth", at the bottom. The history has no mockup: a list of rows, the latest first, the ewe as the title and what became of the mating under it, each opening the form that corrects it. The Breeding section of a profile has the same card for the gestation under way, headed "Carrying", then "History" with the matings and lambings of the ewe (for a ram, the matings he sired), and the bar records a mating, or a birth for a ewe that does not carry. The forms have no mockup: a mating (the ewe and the ram picked from lists that take the place of the form, searched like the Animals tab, every ram with the green, orange or red chip of the mating check beside him, the day typed in three parts, the lambing expected with its day following the mating by 150 days until it is typed, what became of it as a choice of three, notes, and removing at the end of the form that corrects a mating, after a question); a birth (the ewe with the mating she carries from under her, or a word that one is written with the birth and the ram to pick, the day, the lambs born dead, then one card per lamb born alive with its tag number, its sex, a name and its weight, "Add a lamb", notes).
- Sheep form, as built so far: the four closed parts of the mockup, each a card of its own that opens its fields under its line (the mockup has them as four lines of one card). "Measurements" holds the colours and the traits with the three measures, and no weight: weights have their own form. A parent is picked from a list that takes the place of the form, searched like the Animals tab, and is removed with a cross on its row. An input of several lines for the notes. No photo and no scan yet.
- Weights, as built so far: one weight at a time, from the profile. The form has the large number of the weighing session's mockup, starting at the left of its field instead of its middle (an Android phone would not scroll from a number written in the middle), then the day. A press on a weight of the list opens the same form on it, where it is removed after a question.
- Weighing session, as built so far: two steps where the mockup has one screen. First the flock as the list of the day, searched like the Animals tab with the cursor in the search: the animals still to weigh, then those that are done, with a tick, their weight and what it changed. The header counts them ("Dec 15 · 3 of 11 weighed"), which takes the place of the mockup's "Just weighed" list. Then the animal on the scale: its tag number and name as the title, the large number, the weighing before and the change under it, and "Save and next animal", which gives the list back. No "Finish" button: each weight is saved as it is entered, and the back arrow leaves the session. No scan of an ear tag yet. "Weight" of the quick add sheet opens the same list to pick one animal from, then the form of one weight.
- New sheep, as built so far: the form stays inside the Animals tab, with a back arrow instead of a cross and the bottom navigation in place. Its buttons end the form instead of sitting in a fixed bar. The birth date is three numbers to type and has its own line, the breed is typed, and there is no photo and no closed section yet.
- Members was only a tile in the mockups. Its screen was built from the components: a card to invite a worker by name, the codes that were not used yet (with "Share" and "Cancel code"), then the people of the farm, each worker with a pencil to correct the name and "Remove". A worker sees the people only.
