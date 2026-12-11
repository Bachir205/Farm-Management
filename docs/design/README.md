# Design

Mockups for the mobile app. They guide the React Native screens: the structure, tokens and components matter more than pixel-exact copies.

![The eight screens](screenshots/overview-en.png)

## Files

| Path | Content |
| --- | --- |
| `mockups/index.html` | All screens side by side. Open it in a browser. The switch at the top shows the French version. |
| `mockups/*.html` | One file per screen (390 x 844). The bottom navigation and the main rows are clickable. Add `?lang=fr` for French. |
| `mockups/styles.css` | Design tokens and components. |
| `mockups/mockup.js`, `mockups/translations.js` | Icons, navigation and the French texts. |
| `screenshots/en`, `screenshots/fr` | PNG of every screen in both languages, plus `overview-en.png` and `overview-fr.png`. |

## Principles

1. **Farm first, species second.** Home, Feed, Finance, Equipment and Cleaning belong to the farm. A species switcher filters them. Sheep is the first module and poultry fits in without a redesign.
2. **Usable outdoors with one hand.** Touch targets are at least 44 px, the main action sits at the bottom, body text is at least 13 px and every text and background pair has a contrast of at least 4.5:1.
3. **A status is never colour alone.** Every status has an icon, a label and a colour.
4. **Offline is normal.** The sync state is always visible and nothing blocks data entry without a connection.
5. **French and English.** Every screen was checked with the longer French labels.

## Navigation

Bottom tabs: **Home**, **Animals**, **+** (quick add), **Tasks**, **Farm**.

- **Home:** today's tasks, key numbers and the month's money for the farm.
- **Animals:** the list for the selected species. A sheep profile leads to weight, health, breeding and family.
- **+:** add a weight, an animal, a vaccination, a feeding or an expense from anywhere.
- **Tasks:** every reminder in one list (vaccines, lambing, low stock, cleaning, maintenance). The badge counts what is due.
- **Farm:** feed, equipment, cleaning, finance, reports, members and settings.

## Tokens

| Token | Value | Use |
| --- | --- | --- |
| Background | `#F6F3EC` | Screen background |
| Card | `#FFFFFF` | Cards, rows, navigation bar |
| Line | `#E2DDD0` | Card borders and dividers |
| Primary | `#2F5D3A` | Main buttons, active tab, links, "good" status |
| Primary soft | `#E3EBDD` | Fill behind primary text and icons |
| Text | `#1F2A21` | Main text |
| Secondary text | `#5B6558` | Descriptions and labels |
| Neutral soft | `#E9E4D6` | Inactive controls, neutral status |
| Warning | `#9A4408` on `#FBE3CC` | Due soon, low stock, offline |
| Danger | `#A12A21` on `#F9DDD8` | Overdue, not allowed |

- **Font:** Inter. Sizes: 26 screen title, 22 key numbers, 17 section title, 15 body, 14 description, 13 chips and labels, 12 tab labels.
- **Shape:** cards 16 px radius with a 1 px border, chips and buttons fully rounded.
- **Spacing:** 20 px screen padding, 12 px between blocks, 8 px between rows.
- **Sizes:** main button 52 px high, secondary button 44 px, bottom navigation 84 px.

## Components

- **Status chip:** icon and label on a soft fill. Four kinds: good, warning, danger, neutral.
- **Row:** round icon badge, title, description, then a chip or a value on the right.
- **Number card:** a large value with a short label. Three per line.
- **Progress card:** title, chip, bar and a one-line explanation (pregnancy, feed stock).
- **Species switcher and segmented control:** one selected segment on a neutral track.
- **Underline tabs:** sections inside a screen. They scroll sideways when labels are long.
- **Sync status:** a pill when up to date, a full-width banner when offline with the number of changes waiting.
- **Money card:** green card for amounts in FCFA.

## Screens

| Screen | File | What it shows |
| --- | --- | --- |
| Home | `mockups/home.html` | Farm name, sync state, species switcher, key numbers, today's tasks, month's money |
| Animals | `mockups/animals.html` | Search with ear-tag scan, filters, list of sheep with weight and status |
| Sheep profile | `mockups/sheep-profile.html` | Photo with camera button, identity, key numbers, weight curve, vaccines, parents |
| Family tree | `mockups/family-tree.html` | Three generations with unknown ancestors, offspring, which rams are safe to mate |
| Health | `mockups/health.html` | Vaccination card, withdrawal warning before sale, other health tabs |
| Breeding | `mockups/breeding.html` | Pregnant ewes with progress to the expected lambing date |
| Feed | `mockups/feed.html` | Farm stock with days left, cost per animal, last feeding |
| Farm | `mockups/farm.html` | Shared modules, reports, members, settings |

## Changes from the first mockups

- Home was a sheep screen ("My flock"). It is now the farm's screen, with a species switcher.
- Feed, equipment, cleaning and finance had no entry in the navigation. They now live under the Farm tab.
- The sync state is shown, with an offline banner and the number of changes waiting.
- Task and status colours now always come with an icon and a label, and there is a danger style for overdue items.
- The animal list is new: search, ear-tag scan and filters.
- The sheep photo is larger and has a camera button. The weight card has its own "Add weight" button.
- The mating check lists every ram with its result instead of checking one ram at a time.
- The health screen warns about the withdrawal period before a sale.
- Number cards and tabs no longer break with long labels, in English or in French.
