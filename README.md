# Meridian · Jet Lag Planner

A free, personalized jet lag planner. It's a static site (plain HTML, CSS and JavaScript, no build step) hosted on GitHub Pages.

Enter your route, flight times and usual sleep schedule. You get a day-by-day plan covering:

- **Before you fly:** shift bed and wake times about 1 hour a day, with timed light.
- **In the air:** when to sleep on the plane (destination night) and when to stay awake.
- **After you land:** exact windows to **seek** and **avoid** bright light, bedtimes, a caffeine cut-off, nap rules and optional melatonin. It continues until your body clock catches up.
- **The trip home:** a return plan built from wherever your body clock is on the day you fly back.

## What makes it different

| | |
|---|---|
| **Goal modes** | Fully adjust · Stay on home time (short trips) · Meet halfway · Be sharp for an event (it compares strategies by your body-clock time at the event) |
| **The 8+ zone flip** | For big eastward trips it keeps early-morning light off at first, and goes the long way round (later) only when 9+ h would remain to shift on landing |
| **Real daylight** | Light windows are checked against computed sunrise and sunset at your location. You're told when you need a light box and when you need sunglasses |
| **Flight plan** | In-flight sleep and wake windows lined up with destination night |
| **"Right now" panel** | Open it mid-trip to see what to do at this moment and what's next |
| **Take it with you** | Calendar export (.ics) with reminders, a share link (the whole trip is in the URL), print/PDF, and offline use as an installable web app |
| **Private** | Everything is computed in the browser. No accounts, no tracking, no third-party requests (fonts are self-hosted) |

## The model (CDC / AASM aligned)

- Pre-trip shift of 1 h/day for up to 3 days; body clock then moves about **1 h/day earlier** or **1.5 h/day later** (CDC Yellow Book).
- The body-temperature low is placed **3 h before habitual wake** (CDC: 2–4 h). Light after it shifts the clock earlier, light before it later; light windows are the waking hours nearest that point, checked against sunrise/sunset.
- Eastward trips shift earlier, avoiding early-morning light at first on 8+ zone trips. If 9+ h would still need advancing on landing (little or no prep), the plan shifts later instead (AASM review; Eastman & Burgess 2009).
- Stays of **2 days or less** keep home time (CDC; AASM). Stays of up to **3 days** also keep home time when the body clock couldn't catch up before the flight home (the planner's own rule). "Meet halfway" is available only when chosen and is not guideline-based.
- Melatonin (optional): only for eastward trips across 5+ zones, shortly before destination bedtime from arrival night (Cochrane; the plan caps it at 5 nights); 0.5–1 mg is often enough, doses over 5 mg aren't recommended (CDC). None for westward trips, where the benefit is smaller (Cochrane).
- Caffeine fine for daytime alertness, none within 6 h of bed; naps 20–30 min (CDC).

Full references are listed at the bottom of the site. The logic lives in [`js/engine.js`](js/engine.js), a pure module with no DOM.

## Project layout

```
index.html              page shell and content
css/styles.css          design tokens (light and dark), layout, print styles
js/engine.js            circadian plan generator
js/tz.js                DST-aware time-zone helpers (Intl only)
js/sun.js               sunrise/sunset calculation
js/cities.js            ~300 cities with time zones, coordinates and airport codes
js/ics.js               calendar export
js/ui.js                form, rendering, share link, "right now" panel
sw.js, manifest.webmanifest   offline support / installable app
fonts/                  self-hosted Fraunces and Inter (SIL OFL, see fonts/OFL.txt)
icons/                  app icons, social preview image, install screenshots
404.html, robots.txt, sitemap.xml   hosting extras
tests/engine.test.mjs   engine tests (run on every push by .github/workflows/test.yml)
```

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
npm test        # needs Node 20+; same as: node tests/engine.test.mjs
```

## Deploy

Push to GitHub, then go to **Settings → Pages → Deploy from a branch → `main` / root**. The `.nojekyll` file makes Pages serve the files exactly as they are. The site is served at <https://ts-iowa.github.io/meridian/>.

When you change a cached file, bump `VERSION` in `sw.js` so installed copies pick up the new shell.

### Moving to a custom domain

The site's address appears in a few places. Update them all together:

- `index.html`: `rel="canonical"`, `og:url`, `og:image`
- `404.html`: the "Go to the planner" link
- `sitemap.xml` and `robots.txt`
- `js/ics.js`: `UID_DOMAIN`, and the matching check in `tests/engine.test.mjs`
- add a `CNAME` file containing the domain

## License

Code: [MIT](LICENSE). Fonts: SIL Open Font License 1.1 ([fonts/OFL.txt](fonts/OFL.txt)).

## Disclaimer

For general information only, not medical advice. In the US, melatonin isn't regulated by the FDA, so the actual content can differ from the label. Talk to your doctor before using it.
