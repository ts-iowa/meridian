# Meridian · Jet Lag and Shift Work Planner

Free, personalized sleep and light planners: one for **jet lag** and one for **shift work**. It's a static site (plain HTML, CSS and JavaScript, no build step) hosted on GitHub Pages. The two planners are separate pages, linked by tabs in the header.

## Jet lag planner

Enter your route, flight times and usual sleep schedule. You get a day-by-day plan covering:

- **Before you fly:** shift bed and wake times about 1 hour a day, with timed light.
- **In the air:** when to sleep on the plane (destination night) and when to stay awake.
- **After you land:** exact windows to **seek** and **avoid** bright light, bedtimes, a caffeine cut-off, nap rules and optional melatonin. It continues until your body clock catches up.
- **The trip home:** a return plan built from wherever your body clock is on the day you fly back.

### What makes it different

| | |
|---|---|
| **Goal modes** | Fully adjust · Stay on home time (short trips) · Meet halfway · Be sharp for an event (it compares strategies by your body-clock time at the event) |
| **The 8+ zone flip** | For big eastward trips it keeps early-morning light off at first, and goes the long way round (later) only when 9+ h would remain to shift on landing |
| **Real daylight** | Light windows are checked against computed sunrise and sunset at your location. You're told when you need a light box and when you need sunglasses |
| **Flight plan** | In-flight sleep and wake windows lined up with destination night |
| **"Right now" panel** | Open it mid-trip to see what to do at this moment and what's next |
| **Take it with you** | Calendar export (.ics) with reminders, a CSV export of the schedule for spreadsheets and other apps, a share link (the whole trip is in the URL), print/PDF, and offline use as an installable web app |
| **Private** | Everything is computed in the browser. No accounts, no tracking, no third-party requests (fonts are self-hosted) |

### The model (CDC / AASM aligned)

- Pre-trip shift of 1 h/day for up to 3 days; body clock then moves about **1 h/day earlier** or **1.5 h/day later** (CDC Yellow Book).
- The body-temperature low is placed **3 h before habitual wake** (CDC: 2–4 h). Light after it shifts the clock earlier, light before it later; light windows are the waking hours nearest that point, checked against sunrise/sunset.
- Eastward trips shift earlier, avoiding early-morning light at first on 8+ zone trips. If 9+ h would still need advancing on landing (little or no prep), the plan shifts later instead (AASM review; Eastman & Burgess 2009).
- Stays of **2 days or less** keep home time (CDC; AASM). Stays of up to **3 days** also keep home time when the body clock couldn't catch up before the flight home (the planner's own rule). "Meet halfway" is available only when chosen and is not guideline-based.
- Melatonin (optional): only for eastward trips across 5+ zones, shortly before destination bedtime from arrival night (Cochrane; the plan caps it at 5 nights); 0.5–1 mg is often enough, doses over 5 mg aren't recommended (CDC). None for westward trips, where the benefit is smaller (Cochrane).
- Caffeine fine for daytime alertness, none within 6 h of bed; naps 20–30 min (CDC).

Full references are listed at the bottom of the page. The logic lives in [`js/engine.js`](js/engine.js), a pure module with no DOM.

## Shift work planner

At [`/shift/`](shift/). Enter your roster, shift times, usual bedtime, sleep need and commute. You get a plan for up to 8 weeks covering when to sleep, nap, seek and avoid bright light, and stop caffeine, around every shift.

- **Rosters:** presets (4 on 4 off, Panama, DuPont, weekly and fast rotations, blocks of nights, early starts, irregular / on call) or a custom repeating pattern. Tap any day on the calendar to change just that day.
- **Shift types:** early, day, late, night and on call, each with its own times.
- **Nights:** pick an approach or let the planner choose. Short runs keep your body clock on day time. Runs of 4+ nights shift it part way (a compromise), or you can choose to stay on nights.
- **Personal:** commute (and whether you drive), sleep need, naps on a break at work, caffeine and optional melatonin.
- **Warnings:** short-sleep days, quick returns under 11 h, and drowsy drives home after nights (4–6 am is the peak risk).
- **Same tools as the jet lag planner:** a "right now" panel, table and timeline views, a day-by-day checklist with a sleep chart, calendar export (.ics), a share link, print/PDF, offline use, 12/24 h and dark mode.

### The model

- Napping before night shifts, bright light during the shift with darkness in the morning, and optional melatonin before day sleep follow the AASM practice parameters (Morgenthaler 2007). Melatonin may add a little day sleep but doesn't improve alertness at night (Cochrane, Liira 2014).
- The part-way approach for longer runs follows the compromise schedules of Smith, Fogg & Eastman (2009) and Smith & Eastman (2012): bright light early in the shift, dark glasses on the way home, a dark bedroom, and later sleep on days off between nights.
- 7+ h sleep for adults (AASM/SRS, Watson 2015). Caffeine none in the 6 h before sleep (Drake 2013). A 90-minute nap before nights, a very dark bedroom, and drowsy-driving risk peaking at 4–6 am (NIOSH).
- If your usual bedtime is already in the daytime (permanent nights), the planner keeps you on night time and skips the short sleep after the last night.
- The planner's own choices, labelled as such on the page: a 4 h sleep after the last night, 45 min to get ready, a 30–60 min wind-down, bedtime at most 2 h earlier before early starts, 4 nights as the threshold for the part-way approach, 11 h for a quick return, and a safety net that fits a sleep in before any shift that would otherwise end more than 20 h after your last one.

The logic lives in [`js/shift-engine.js`](js/shift-engine.js), also a pure module with no DOM. Days run 4 am to 4 am, and sleep counts on the calendar day you wake.

## Project layout

```
index.html              jet lag planner page
shift/index.html        shift work planner page
css/styles.css          design tokens (light and dark), layout, print styles (both pages)
js/common.js            shared UI helpers: formatting, preferences, header toggles, city search, toasts
js/engine.js            jet lag plan generator
js/shift-engine.js      shift work plan generator
js/tz.js                DST-aware time-zone helpers (Intl only)
js/sun.js               sunrise/sunset calculation
js/cities.js            ~300 cities with time zones, coordinates and airport codes
js/ics.js               calendar export (jet lag)
js/shift-ics.js         calendar export (shift work)
js/csv.js               CSV export of the schedule (jet lag)
js/ui.js                jet lag page: form, rendering, share link, "right now" panel
js/shift-ui.js          shift work page: roster editor, rendering, share link, "right now" panel
sw.js, manifest.webmanifest   offline support / installable app
fonts/                  self-hosted Fraunces and Inter (SIL OFL, see fonts/OFL.txt)
icons/                  app icons, social preview image, install screenshots
404.html, robots.txt, sitemap.xml   hosting extras
tests/engine.test.mjs   jet lag engine tests          } run on every push by
tests/shift.test.mjs    shift engine tests            } .github/workflows/test.yml
tests/shift-scenarios.mjs, shift-scenarios.test.mjs
                        50 roster scenarios checked against shared invariants
```

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
npm test        # needs Node 20+; runs the jet lag, shift and scenario tests
```

## Deploy

Push to GitHub, then go to **Settings → Pages → Deploy from a branch → `main` / root**. The `.nojekyll` file makes Pages serve the files exactly as they are. The site is served at <https://ts-iowa.github.io/meridian/>.

When you change a cached file, bump `VERSION` in `sw.js` so installed copies pick up the new shell.

### Moving to a custom domain

The site's address appears in a few places. Update them all together:

- `index.html` and `shift/index.html`: `rel="canonical"`, `og:url`, `og:image`
- `404.html`: the "Go to the planner" link
- `sitemap.xml` (both pages) and `robots.txt`
- `js/ics.js`: `UID_DOMAIN`, and the matching checks in `tests/engine.test.mjs` and `tests/shift.test.mjs`
- add a `CNAME` file containing the domain

## License

Code: [MIT](LICENSE). Fonts: SIL Open Font License 1.1 ([fonts/OFL.txt](fonts/OFL.txt)).

## Disclaimer

For general information only, not medical advice. If you often struggle to sleep or stay awake on your roster, talk to your doctor: shift work disorder is treatable. In the US, melatonin isn't regulated by the FDA, so the actual content can differ from the label. Talk to your doctor before using it.
