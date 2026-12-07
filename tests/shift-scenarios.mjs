// 50 roster scenarios for the shift work planner, and the checks every plan must pass.
// Used by tests/shift-scenarios.test.mjs (engine + calendar export). Each scenario is also a valid
// share link for the page (see toParams), so the same list can be opened in the browser.

import { buildShiftPlan, DEFAULT_TIMES, PRESETS, CAFFEINE_CUTOFF_H, QUICK_RETURN_H } from '../js/shift-engine.js';
import { buildShiftIcs } from '../js/shift-ics.js';
import { CITIES } from '../js/cities.js';
import { localMinutes, addDaysISO, HOUR, MIN } from '../js/tz.js';

const city = (name) => {
  const c = CITIES.find((x) => x.name === name);
  if (!c) throw new Error(`no city ${name}`);
  return c;
};
const hm = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const preset = (id) => PRESETS.find((p) => p.id === id);
const fromPreset = (id) => ({ pattern: preset(id).pattern, times: { ...DEFAULT_TIMES, ...(preset(id).times || {}) } });
const T = (o) => Object.fromEntries(Object.entries(o).map(([k, [a, b]]) => [k, [hm(a), hm(b)]]));

const BASE = {
  place: 'London', start: '2027-03-01', anchor: '2027-03-01', days: 28, pattern: 'DDNNOOOO', overrides: {},
  bed: hm('23:00'), need: 480, commute: 30, drive: true, napAtWork: false, goal: 'auto', caffeine: true, melatonin: false,
};

// [name, overrides]
export const SCENARIOS = [
  // every preset, defaults
  ['Preset: 4 on 4 off', { ...fromPreset('4on4off') }],
  ['Preset: Panama 2-2-3', { ...fromPreset('panama') }],
  ['Preset: DuPont', { ...fromPreset('dupont') }],
  ['Preset: weekly rotation', { ...fromPreset('weekly') }],
  ['Preset: fast rotation', { ...fromPreset('fast') }],
  ['Preset: blocks of nights', { ...fromPreset('nights') }],
  ['Preset: early starts (weekdays)', { ...fromPreset('earlies') }],
  ['Preset: irregular with one-off days', { pattern: 'O', overrides: { '2027-03-02': 'C', '2027-03-03': 'C', '2027-03-05': 'E', '2027-03-06': 'E', '2027-03-09': 'N', '2027-03-10': 'N', '2027-03-14': 'L', '2027-03-20': 'D' } }],
  // daylight saving changes
  ['DST spring forward, New York, nights', { ...fromPreset('4on4off'), place: 'New York', start: '2027-03-08', anchor: '2027-03-11' }],
  ['DST fall back, New York, nights', { ...fromPreset('nights'), place: 'New York', start: '2027-11-01', anchor: '2027-11-04' }],
  ['DST spring forward, London, weekly', { ...fromPreset('weekly'), start: '2027-03-22', anchor: '2027-03-15' }],
  ['DST fall back, London, Panama', { ...fromPreset('panama'), start: '2027-10-25', anchor: '2027-10-11' }],
  ['DST ends, Sydney (April)', { ...fromPreset('dupont'), place: 'Sydney', start: '2027-03-29', anchor: '2027-03-29' }],
  ['DST starts, Sydney (October)', { ...fromPreset('fast'), place: 'Sydney', start: '2027-09-27', anchor: '2027-09-30' }],
  ['DST, Santiago', { ...fromPreset('4on4off'), place: 'Santiago', start: '2027-03-29', anchor: '2027-03-29' }],
  ['DST, Auckland', { ...fromPreset('nights'), place: 'Auckland', start: '2027-09-20', anchor: '2027-09-22' }],
  // light extremes and unusual offsets
  ['Polar night, Tromsø, nights', { ...fromPreset('nights'), place: 'Tromsø', start: '2026-12-07', anchor: '2026-12-07' }],
  ['Midnight sun, Tromsø, fast rotation', { ...fromPreset('fast'), place: 'Tromsø', start: '2027-06-14', anchor: '2027-06-14' }],
  ['Reykjavík winter, weekly', { ...fromPreset('weekly'), place: 'Reykjavík', start: '2027-01-04' }],
  ['Kathmandu (+5:45)', { ...fromPreset('dupont'), place: 'Kathmandu' }],
  ['Honolulu (no DST)', { ...fromPreset('panama'), place: 'Honolulu' }],
  ['Singapore (equator)', { ...fromPreset('4on4off'), place: 'Singapore' }],
  ['Anchorage winter', { ...fromPreset('nights'), place: 'Anchorage', start: '2027-01-04' }],
  // commutes
  ['No commute (lives on site)', { ...fromPreset('4on4off'), commute: 0 }],
  ['2 h commute, 12 h shifts', { ...fromPreset('dupont'), commute: 120 }],
  ['4 h commute (max), 8 h shifts', { ...fromPreset('weekly'), commute: 240, drive: false }],
  // sleep need and bedtimes
  ['Needs 5 h sleep', { ...fromPreset('panama'), need: 300 }],
  ['Needs 11 h sleep, 12 h shifts', { ...fromPreset('4on4off'), need: 660 }],
  ['Needs 10 h, early bedtime 21:00', { ...fromPreset('weekly'), need: 600, bed: hm('21:00') }],
  ['Late sleeper (bed 02:00) with 05:00 starts', { ...fromPreset('earlies'), bed: hm('02:00') }],
  ['Early sleeper (bed 21:00) with nights', { ...fromPreset('nights'), bed: hm('21:00') }],
  ['Bedtime exactly midnight', { ...fromPreset('fast'), bed: 0 }],
  ['Habitual day sleeper (bed 10:00)', { ...fromPreset('nights'), bed: hm('10:00') }],
  ['Permanent nights, sleeps 09:00-16:00, DuPont', { ...fromPreset('dupont'), bed: hm('09:00'), need: 420 }],
  // night strategies
  ['Goal: compromise (Panama)', { ...fromPreset('panama'), goal: 'compromise' }],
  ['Goal: stay on day time (Panama)', { ...fromPreset('panama'), goal: 'day' }],
  ['Goal: stay on nights (Panama)', { ...fromPreset('panama'), goal: 'adapt' }],
  ['Goal: stay on nights, short runs', { ...fromPreset('4on4off'), goal: 'adapt' }],
  // options
  ['Naps at work + melatonin, no caffeine tips', { ...fromPreset('dupont'), napAtWork: true, melatonin: true, caffeine: false }],
  ['All options off', { ...fromPreset('fast'), napAtWork: false, melatonin: false, caffeine: false }],
  // tricky rosters and times
  ['Quick return: late then early', { pattern: 'LEOOOOO', times: { ...DEFAULT_TIMES, ...T({ L: ['14:00', '22:00'], E: ['06:00', '14:00'] }) } }],
  ['Day shift straight into nights', { pattern: 'DNNOOOO' }],
  ['Custom times: 22-06 nights, 04-12 earlies, 16-24 lates', { pattern: 'EELLNNOOO', times: { ...DEFAULT_TIMES, ...T({ N: ['22:00', '06:00'], E: ['04:00', '12:00'], L: ['16:00', '00:00'] }) } }],
  ['Scattered single nights', { pattern: 'NOONOOO' }],
  ['16 h day shifts (max)', { pattern: 'DOODOOO', times: { ...DEFAULT_TIMES, ...T({ D: ['06:00', '22:00'] }) } }],
  ['3 h late shifts (min)', { pattern: 'LLLLLOO', times: { ...DEFAULT_TIMES, ...T({ L: ['18:00', '21:00'] }) } }],
  ['24 h on call', { pattern: 'CCCOOOO', times: { ...DEFAULT_TIMES, ...T({ C: ['08:00', '08:00'] }) } }],
  ['8 weeks (max), DuPont, mid-cycle', { ...fromPreset('dupont'), days: 56, anchor: '2027-02-10' }],
  ['1 week (min), nights', { ...fromPreset('nights'), days: 7 }],
  ['56-day custom pattern', { pattern: 'DDNNOOOOEELLOOONNNNOOOODDDLLLOONNOOOEEEEOOLLLLOONNNOOOOO', days: 56 }],
];

// Bad input that must be refused with a clear message, not a crash or a broken plan.
export const BAD_INPUTS = [
  ['Night shift runs into the next day shift', { pattern: 'ND', times: { ...DEFAULT_TIMES, ...T({ N: ['20:00', '09:00'] }) } }, /runs into/],
  ['No place', { place: null }, /where you work/],
  ['Shift too long', { pattern: 'D', times: { ...DEFAULT_TIMES, ...T({ D: ['06:00', '23:00'] }) } }, /3 to 16 hours/],
  ['Sleep need out of range', { need: 200 }, /Sleep need/],
];

export function inputFor(over) {
  const v = { ...BASE, times: { ...DEFAULT_TIMES }, ...over };
  v.place = typeof v.place === 'string' ? city(v.place) : v.place;
  return v;
}

// The scenario as a share link for shift/index.html
export function toParams(v) {
  const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}${String(m % 60).padStart(2, '0')}`;
  const p = {
    pr: 'custom', p: v.pattern, a: v.anchor, s: v.start, w: String(v.days / 7), c: v.place.id,
    b: `${hhmm(v.bed).slice(0, 2)}:${hhmm(v.bed).slice(2)}`, n: String(v.need), m: String(v.commute), tr: v.drive ? 'd' : 'o',
    g: v.goal, k: v.napAtWork ? '1' : '0', cf: v.caffeine ? '1' : '0', ml: v.melatonin ? '1' : '0',
  };
  const o = Object.entries(v.overrides).map(([d, c]) => d.replace(/-/g, '') + c).join('.');
  if (o) p.o = o;
  for (const c of ['E', 'D', 'L', 'N', 'C']) p[c] = `${hhmm(v.times[c][0])}-${hhmm(v.times[c][1])}`;
  return new URLSearchParams(p).toString();
}

// ---------------------------------------------------------------------------
// Invariants. Returns a list of problems (empty = pass).

const DAY_KINDS = new Set(['night-first', 'night-last', 'night-single', 'night', 'between', 'recovery', 'off', 'early', 'day', 'late', 'oncall']);
const overlap = (a, b) => a.start < b.end && b.start < a.end;
const finite = (...xs) => xs.every((x) => Number.isFinite(x));

export function checkPlan(p, v) {
  const out = [];
  const bad = (msg) => { if (out.length < 12) out.push(msg); };
  const tz = p.tz;
  const clock = (t) => { const m = localMinutes(tz, t); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
  const when = (t) => `${new Date(t).toISOString().slice(0, 10)} ${clock(t)}`;
  const inRange = (t) => t >= p.rangeStart && t < p.rangeEnd;
  const work = p.blocks.filter((b) => b.code !== 'C');

  // 1. days: one per date, in order, 04:00 to 04:00, known kinds, sane sleep totals
  if (p.days.length !== v.days) bad(`expected ${v.days} days, got ${p.days.length}`);
  p.days.forEach((d, i) => {
    if (d.date !== addDaysISO(v.start, i)) bad(`day ${i} is ${d.date}`);
    if (clock(d.start) !== '04:00') bad(`${d.date} starts at ${clock(d.start)}`);
    if (!DAY_KINDS.has(d.kind)) bad(`${d.date} has unknown kind ${d.kind}`);
    if (d.code !== 'O' && (!d.block || d.block.code !== d.code)) bad(`${d.date} code ${d.code} has no matching block`);
    if (!(d.sleptMin >= 0 && d.sleptMin <= 20 * 60)) bad(`${d.date} sleep total ${d.sleptMin} min`);
    // every day has a real sleep in it (4 h after the last night is the planned minimum; a quick return can cut deeper)
    const floor = p.flags.some((f) => f.type === 'quick' && Math.abs(f.at - d.start) < 30 * HOUR) ? 150 : 240;
    if (d.sleptMin < Math.min(floor, v.need)) bad(`${d.date} (${d.kind}) has only ${d.sleptMin} min of sleep`);
    // and nobody is told to sleep far more than they need (DST nights can add an hour)
    if (d.sleptMin > v.need + 150) bad(`${d.date} (${d.kind}) has ${d.sleptMin} min of sleep (need ${v.need})`);
  });

  // 2. sleep: finite, ordered, sensible lengths, never overlapping each other
  const sl = [...p.sleeps].sort((a, b) => a.start - b.start);
  for (const x of sl) {
    if (!finite(x.start, x.end) || x.end <= x.start) { bad(`bad ${x.kind} sleep`); continue; }
    const len = (x.end - x.start) / MIN;
    if (x.nap && len > 90) bad(`${x.kind} nap of ${len} min at ${when(x.start)}`);
    if (!x.nap && len < 60) bad(`${x.kind} sleep of only ${len} min at ${when(x.start)}`);
    if (!x.nap && len > v.need + 90) bad(`${x.kind} sleep of ${len} min (need ${v.need}) at ${when(x.start)}`);
  }
  for (let i = 1; i < sl.length; i++) if (sl[i].start < sl[i - 1].end) bad(`sleeps overlap: ${sl[i - 1].kind} and ${sl[i].kind} at ${when(sl[i].start)}`);

  // 3. never asleep at work or on the way there or back (naps on a break excepted)
  for (const x of sl) {
    for (const b of work) {
      if (x.kind === 'worknap') continue;
      if (overlap(x, { start: b.leave, end: b.home })) bad(`${x.kind} sleep ${when(x.start)} overlaps ${b.code} shift on ${b.date} (with commute)`);
    }
    if (x.kind === 'worknap' && !(x.block && x.start >= x.block.start && x.end <= x.block.end)) bad(`work nap outside its shift at ${when(x.start)}`);
    if (x.kind === 'worknap' && !v.napAtWork) bad('work nap without permission');
  }

  // 4. nobody is awake more than 22 h by the end of a shift
  for (const b of work.filter((b) => inRange(b.start))) {
    const last = sl.filter((x) => x.kind !== 'worknap' && x.end <= b.end).reduce((m, x) => Math.max(m, x.end), -Infinity);
    if ((b.end - last) / HOUR > 22) bad(`awake ${((b.end - last) / HOUR).toFixed(1)} h by the end of the ${b.code} shift on ${b.date}`);
  }

  // 5. light: never while asleep, bright and dim never at once, dim never at work, no scraps
  for (const w of [...p.seek, ...p.avoid]) {
    if (!finite(w.start, w.end) || w.end - w.start < 20 * MIN) bad(`light window too short or invalid at ${when(w.start)}`);
    for (const x of sl) if (overlap(w, x)) bad(`light window ${when(w.start)} overlaps ${x.kind} sleep`);
  }
  for (const a of p.avoid) {
    for (const s of p.seek) if (overlap(a, s)) bad(`seek and avoid overlap at ${when(a.start)}`);
    for (const b of work) if (overlap(a, b)) bad(`avoid-light during the ${b.code} shift on ${b.date}`);
  }
  for (const s of p.seek) {
    if (s.why === 'night' && s.block.run.strategy === 'day') bad(`night-shift light on a stay-on-day-time run (${s.block.date})`);
  }

  // 6. caffeine: 6 h before each main sleep, and only shown when you are awake then
  if (!v.caffeine && p.caffeine.length) bad('caffeine tips while turned off');
  for (const c of p.caffeine) {
    if (c.sleep.start - c.at !== CAFFEINE_CUTOFF_H * HOUR) bad(`caffeine cut-off not 6 h before sleep at ${when(c.at)}`);
    if (!c.none && sl.some((x) => !x.nap && x.start <= c.at && c.at < x.end)) bad(`caffeine cut-off while asleep at ${when(c.at)}`);
  }

  // 7. melatonin: only when chosen, only before day sleep
  if (!v.melatonin && p.melatonin.length) bad('melatonin while turned off');
  for (const m of p.melatonin) if (m.sleep.kind !== 'day' || m.sleep.start - m.at !== 30 * MIN) bad(`melatonin at ${when(m.at)} not 30 min before day sleep`);

  // 8. every night shift is in a run with a strategy; a chosen goal is respected
  for (const b of work.filter((b) => b.code === 'N')) {
    if (!b.run || !['compromise', 'day', 'adapt'].includes(b.run.strategy)) bad(`night on ${b.date} has no strategy`);
    else if (v.goal !== 'auto' && b.run.strategy !== v.goal) bad(`night on ${b.date} uses ${b.run.strategy}, chosen ${v.goal}`);
  }

  // 9. warnings: every quick return flagged, none invented; a drive-home flag for each night
  for (let i = 1; i < work.length; i++) {
    const rest = (work[i].start - work[i - 1].end) / HOUR;
    const flagged = p.flags.some((f) => f.type === 'quick' && f.block === work[i]);
    if ((rest < QUICK_RETURN_H) !== flagged) bad(`quick return on ${work[i].date} (${rest.toFixed(1)} h rest) flagged: ${flagged}`);
  }
  if (v.commute > 0) for (const b of work.filter((b) => b.code === 'N')) if (!p.flags.some((f) => f.type === 'drowsy' && f.block === b)) bad(`no drive-home flag for night ${b.date}`);

  // 10. full days off (no shift for 2 days either side) give about your full sleep need
  p.days.forEach((d, i) => {
    if (i < 2 || i > p.days.length - 3) return;
    if (p.days.slice(i - 2, i + 3).some((x) => x.code !== 'O' && x.code !== 'C')) return;
    if (Math.abs(d.sleptMin - v.need) > 75) bad(`day off ${d.date}: ${d.sleptMin} min sleep vs need ${v.need}`);
  });

  // 11. summary numbers are real numbers
  const s = p.summary;
  if (!finite(s.avgSleepMin, s.shifts, s.workMin, s.nights, s.shortDays)) bad('summary has a non-number');
  if (s.avgSleepMin < Math.min(v.need, 420) - 120) bad(`average sleep ${Math.round(s.avgSleepMin)} min is far below need`);

  // 12. calendar export: valid structure, unique IDs, lines within 75 octets, start before end
  const ics = buildShiftIcs(p, { fT: (z, t) => clock(t) });
  if (!ics.startsWith('BEGIN:VCALENDAR\r\n') || !ics.endsWith('END:VCALENDAR\r\n')) bad('calendar file not wrapped');
  const nBegin = (ics.match(/BEGIN:VEVENT/g) || []).length;
  if (nBegin !== (ics.match(/END:VEVENT/g) || []).length) bad('calendar events unbalanced');
  const uids = ics.match(/^UID:.*$/gm) || [];
  if (new Set(uids).size !== uids.length) bad('calendar UIDs repeat');
  for (const line of ics.split('\r\n')) if (new TextEncoder().encode(line).length > 75) { bad('calendar line over 75 octets'); break; }
  const starts = ics.match(/^DTSTART:(\d+T\d+Z)$/gm) || [];
  const ends = ics.match(/^DTEND:(\d+T\d+Z)$/gm) || [];
  starts.forEach((st, i) => { if (st.slice(8) >= (ends[i] || '').slice(6)) bad(`calendar event ${i} ends before it starts`); });
  if (/NaN|undefined|Invalid/.test(ics)) bad('calendar has NaN/undefined');

  return out;
}

export function runScenario(over) {
  const v = inputFor(over);
  const p = buildShiftPlan(v);
  return { v, p, problems: checkPlan(p, v) };
}
