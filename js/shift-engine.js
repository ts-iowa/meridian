// Shift work sleep planner. Pure functions, no DOM.
//
// Model in one paragraph: a roster (a repeating pattern of shift codes plus one-off changes) is turned
// into work blocks with a commute either side. Sleep is then placed in the free time between blocks.
// On days off and around day shifts you sleep at your usual time, moved only as far as the next shift
// requires (no more than 2 h before your usual bedtime, since falling asleep much earlier rarely works).
// Night shifts are grouped into runs. Each run gets a strategy: "compromise" (sleep straight after each
// night; on days off between nights, sleep about 4 h later than usual, so the body clock only partly
// shifts), "adapt" (stay on night time, days off included) or "day" (keep the body clock on day time:
// a shorter morning sleep after each night plus a nap before the next). Light advice follows from the
// strategy: bright light early in the night shift and no bright light on the way home when shifting
// toward nights; daylight in the afternoon when getting back to days.

import { MIN, HOUR, zonedToUtc, localDateISO, localMinutes, addDaysISO, daysBetweenISO } from './tz.js';
import { sunTimes } from './sun.js';

export const CODES = ['O', 'E', 'D', 'L', 'N', 'C'];
export const SHIFT_NAMES = { O: 'Off', E: 'Early', D: 'Day', L: 'Late', N: 'Night', C: 'On call' };
// Default clock times (minutes after midnight). An end at or before the start means the next day.
export const DEFAULT_TIMES = { E: [360, 840], D: [420, 1140], L: [840, 1320], N: [1140, 420], C: [1020, 480] };

export const PRESETS = [
  { id: '4on4off', name: '4 on, 4 off', sub: '12 h shifts', pattern: 'DDNNOOOO', times: { D: [420, 1140], N: [1140, 420] } },
  { id: 'panama', name: 'Panama 2-2-3', sub: '12 h shifts', pattern: 'DDOODDDOODDOOONNOONNNOONNOOO', times: { D: [420, 1140], N: [1140, 420] } },
  { id: 'dupont', name: 'DuPont', sub: '12 h, 4-week cycle', pattern: 'NNNNOOODDDONNNOOODDDDOOOOOOO', times: { D: [420, 1140], N: [1140, 420] } },
  { id: 'weekly', name: 'Weekly rotation', sub: '8 h shifts', pattern: 'EEEEEOOLLLLLOONNNNNOO', times: { E: [360, 840], L: [840, 1320], N: [1320, 360] } },
  { id: 'fast', name: 'Fast rotation 2-2-2', sub: '8 h shifts', pattern: 'EELLNNOOOO', times: { E: [360, 840], L: [840, 1320], N: [1320, 360] } },
  { id: 'nights', name: 'Blocks of nights', sub: '4 on, 3 off', pattern: 'NNNNOOO', times: { N: [1260, 420] } },
  { id: 'earlies', name: 'Early starts', sub: 'weekdays from 5 am', pattern: 'EEEEEOO', times: { E: [300, 780] }, weekly: true },
  { id: 'irregular', name: 'Irregular or on call', sub: 'tap days on the calendar', pattern: 'O' },
];

export const READY_MIN = 45; // from waking to leaving home
export const WIND_DOWN = { night: 30, other: 60 }; // minutes from getting home to sleep
export const CAFFEINE_CUTOFF_H = 6; // Drake et al. 2013
export const MIN_SLEEP_H = 7; // AASM / SRS consensus (Watson et al. 2015)
export const PRE_NIGHT_NAP = 90; // a 1.5 h nap before a night shift (NIOSH)
export const WORK_NAP = 20;
export const RECOVERY_SLEEP = 4 * 60; // planner's choice: a short sleep after the last night of a run
export const COMPROMISE_DELAY = 4 * 60; // planner's choice: days-off sleep this much later between nights
export const LONG_RUN = 4; // "auto": runs of 4+ nights shift the body clock part way; shorter runs don't
export const RUN_GAP_DAYS = 4; // nights up to this many days apart (only days off between) form one run
export const QUICK_RETURN_H = 11;
export const EARLY_BED_LIMIT = 2 * 60; // bed at most this much before your usual bedtime
export const MAX_DAYS = 56;

const mod = (a, n) => ((a % n) + n) % n;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export function codeAt(input, date) {
  const o = input.overrides && input.overrides[date];
  if (o && CODES.includes(o)) return o;
  const pat = input.pattern || 'O';
  const c = pat[mod(daysBetweenISO(input.anchor || input.start, date), pat.length)];
  return CODES.includes(c) ? c : 'O';
}

// Minutes after midnight on `date` at which that date's night starts; after-midnight bedtimes belong
// to the evening before (a 01:00 bedtime on Monday's night is Tuesday 01:00).
const nightOffset = (m) => (mod(m, 1440) < 12 * 60 ? 1440 + mod(m, 1440) : mod(m, 1440));

export function validateInput(input) {
  if (!input.place || !input.place.tz) throw new Error('Choose where you work, so times use the right time zone.');
  if (!input.start || !/^\d{4}-\d{2}-\d{2}$/.test(input.start)) throw new Error('Choose the date the plan starts.');
  if (!input.pattern || !/^[OEDLNC]{1,56}$/.test(input.pattern)) throw new Error('Your repeating pattern needs between 1 and 56 days.');
  if (!(input.days >= 7 && input.days <= MAX_DAYS)) throw new Error(`The plan can cover 1 to ${MAX_DAYS / 7} weeks.`);
  if (!(input.need >= 5 * 60 && input.need <= 11 * 60)) throw new Error('Sleep need should be between 5 and 11 hours.');
  if (!(input.commute >= 0 && input.commute <= 240)) throw new Error('Commute should be between 0 and 4 hours each way.');
  for (const c of ['E', 'D', 'L', 'N', 'C']) {
    const t = input.times[c];
    if (!t || t.some((x) => !(x >= 0 && x < 1440))) throw new Error(`Add start and end times for ${SHIFT_NAMES[c].toLowerCase()} shifts.`);
    const len = mod(t[1] - t[0], 1440) || 1440;
    if (c !== 'C' && (len < 3 * 60 || len > 16 * 60)) throw new Error(`${SHIFT_NAMES[c]} shifts should be 3 to 16 hours long. Check the times.`);
  }
}

// ---------------------------------------------------------------------------

export function buildShiftPlan(input) {
  validateInput(input);
  const { place, start, days, need: needMin, commute, bed: bedMin } = input;
  const tz = place.tz;
  const need = needMin * MIN;
  const dayStart = (d) => zonedToUtc(tz, d, 4 * 60); // a plan "day" runs 04:00 to 04:00
  const end = addDaysISO(start, days);
  const rangeStart = dayStart(start);
  const rangeEnd = dayStart(end);

  // ---- work blocks (with a few days either side for context) ----
  const blocks = [];
  for (let d = addDaysISO(start, -6); d < addDaysISO(end, 4); d = addDaysISO(d, 1)) {
    const code = codeAt(input, d);
    if (code === 'O') continue;
    const [s, e] = input.times[code];
    const len = mod(e - s, 1440) || 1440;
    const b = { date: d, code, start: zonedToUtc(tz, d, s), end: zonedToUtc(tz, d, s + len) };
    b.leave = b.start - commute * MIN;
    b.home = b.end + commute * MIN;
    blocks.push(b);
  }
  const work = blocks.filter((b) => b.code !== 'C');
  const onCall = blocks.filter((b) => b.code === 'C');
  for (let i = 1; i < work.length; i++) {
    if (work[i].start < work[i - 1].end && work[i].start < rangeEnd && work[i - 1].end > rangeStart) {
      throw new Error(`Your ${SHIFT_NAMES[work[i - 1].code].toLowerCase()} shift on ${work[i - 1].date} runs into the ${SHIFT_NAMES[work[i].code].toLowerCase()} shift on ${work[i].date}. Check the shift times or the roster.`);
    }
  }

  // ---- runs of nights and their strategy ----
  // Someone whose usual bedtime is in the daytime (a permanent night worker, say) already sleeps by day:
  // their days off stay on that schedule, and there's no switching back to night-time sleep.
  const bedLocal = mod(bedMin, 1440);
  const daySleeper = bedLocal >= 6 * 60 && bedLocal < 16 * 60;
  const runs = [];
  let run = null;
  for (let i = 0; i < work.length; i++) {
    const b = work[i];
    if (b.code !== 'N') { run = null; continue; }
    const prevN = run && run.blocks[run.blocks.length - 1];
    if (!run || daysBetweenISO(prevN.date, b.date) > RUN_GAP_DAYS || work[i - 1] !== prevN) {
      run = { blocks: [], id: runs.length };
      runs.push(run);
    }
    run.blocks.push(b);
    b.run = run;
  }
  for (const r of runs) {
    r.count = r.blocks.length;
    r.consecutive = Math.max(...r.blocks.map((b, i) => {
      let n = 1;
      for (let j = i; j > 0 && daysBetweenISO(r.blocks[j - 1].date, r.blocks[j].date) === 1; j--) n++;
      return n;
    }));
    if (input.goal && input.goal !== 'auto') { r.strategy = input.goal; r.reason = 'chosen'; }
    else if (daySleeper) { r.strategy = 'adapt'; r.reason = 'daysleeper'; }
    else { r.strategy = r.count >= LONG_RUN ? 'compromise' : 'day'; r.reason = 'auto'; }
    r.first = r.blocks[0];
    r.last = r.blocks[r.blocks.length - 1];
    // the clock time you'd go to sleep after these nights (home + wind-down)
    r.daySleepMin = localMinutes(tz, r.first.home + WIND_DOWN.night * MIN);
  }

  // ---- sleep ----
  const sleeps = [];
  const add = (s, e, kind, extra = {}) => {
    if (e - s < 15 * MIN) return null;
    const x = { start: s, end: e, kind, nap: ['nap', 'worknap', 'catchup'].includes(kind), ...extra };
    sleeps.push(x);
    return x;
  };
  const horizonStart = rangeStart - 5 * 24 * HOUR;
  const horizonEnd = rangeEnd + 2 * 24 * HOUR;

  for (let i = -1; i < work.length; i++) {
    const prev = work[i] || null;
    const next = work[i + 1] || null;
    if ((prev ? prev.home : horizonStart) > horizonEnd) break;
    const availEnd = next ? next.leave - READY_MIN * MIN : horizonEnd;
    let from = prev ? prev.home + (prev.code === 'N' ? WIND_DOWN.night : WIND_DOWN.other) * MIN : horizonStart;
    if (availEnd - from < 45 * MIN) continue; // no time to sleep between these shifts
    let sleptUntil = null; // end of the sleep taken straight after a night shift, in this gap

    // ---- straight after a night shift ----
    if (prev && prev.code === 'N') {
      const r = prev.run;
      const nextNight = next && next.code === 'N' && next.run === r && daysBetweenISO(prev.date, next.date) === 1;
      if (nextNight) {
        if (r.strategy === 'day') {
          // keep the body clock on day time: sleep the morning, up by early afternoon, nap before the next night
          const one = zonedToUtc(tz, localDateISO(tz, from), 13 * 60);
          const e = Math.min(from + need, Math.max(from + 4 * HOUR, one), availEnd);
          add(from, e, 'day', { run: r });
          const napLen = clamp(need - (e - from), 30 * MIN, PRE_NIGHT_NAP * MIN);
          const napStart = Math.max(availEnd - napLen, e + 3 * HOUR);
          if (availEnd - napStart >= 20 * MIN) add(napStart, availEnd, 'nap', { why: 'pre-night', run: r });
        } else {
          add(from, Math.min(from + need, availEnd), 'day', { run: r });
        }
        continue;
      }
      if (availEnd - from <= need + 8 * HOUR) {
        // the next shift comes soon: one sleep, as long as it fits
        add(from, Math.min(from + need, availEnd), 'day', { run: r, squeezed: from + need > availEnd });
        if (next && next.code === 'N') {
          const last = sleeps[sleeps.length - 1];
          const napStart = Math.max(availEnd - PRE_NIGHT_NAP * MIN, (last ? last.end : from) + 3 * HOUR);
          if (availEnd - napStart >= 20 * MIN) add(napStart, availEnd, 'nap', { why: 'pre-night' });
        }
        continue;
      }
      if (next && next.code === 'N' && next.run === r && r.strategy !== 'day') {
        // a day off between nights: sleep as after any night, then stay on the night-leaning schedule
        const e = Math.min(from + need, availEnd);
        add(from, e, 'day', { run: r });
        sleptUntil = e;
        from = e + 4 * HOUR;
      } else if (daySleeper) {
        // back to your usual daytime sleep (placed below), no short recovery sleep needed
      } else {
        // last night of a run: a short sleep, then stay up until a normal-ish bedtime
        const shortEnd = from + Math.min(RECOVERY_SLEEP * MIN, need);
        add(from, shortEnd, 'recovery', { run: r });
        sleptUntil = shortEnd;
        from = shortEnd + 4 * HOUR;
      }
    }

    // ---- nights in the free time ----
    const between = prev && prev.code === 'N' && next && next.code === 'N' && prev.run === next.run;
    const mode = between && prev.run.strategy !== 'day' ? prev.run.strategy : 'natural';
    const gapSleeps = [];
    const firstDate = addDaysISO(localDateISO(tz, Math.max(from, horizonStart)), -1);
    for (let n = firstDate; ; n = addDaysISO(n, 1)) {
      let off;
      if (mode === 'compromise') off = nightOffset(bedMin + COMPROMISE_DELAY);
      else if (mode === 'adapt') off = nightOffset(daySleeper ? bedMin : prev.run.daySleepMin);
      else off = nightOffset(bedMin);
      const nominal = zonedToUtc(tz, n, off);
      if (nominal >= availEnd || nominal > horizonEnd) break;
      let s = nominal;
      let e = zonedToUtc(tz, n, off + needMin);
      if (e <= from + 60 * MIN) continue;
      if (s < from && sleptUntil && nominal < sleptUntil) continue; // already asleep at that bedtime, after the night shift
      if (s < from) { s = from; e = Math.max(e, from + need); } // home late: sleep in
      if (e > availEnd) {
        e = availEnd;
        s = Math.max(from, e - need, nominal - EARLY_BED_LIMIT * MIN);
      }
      if (e - s < 60 * MIN) continue;
      const kind = mode === 'natural' ? 'night' : mode === 'compromise' ? 'comp' : 'adapt';
      const x = add(s, e, kind, { nominal, nominalEnd: zonedToUtc(tz, n, off + needMin), run: between ? prev.run : null });
      if (x) gapSleeps.push(x);
    }

    // before the first night of a run: stay up a little later and sleep in, then nap before leaving
    if (next && next.code === 'N' && !between) {
      const last = gapSleeps[gapSleeps.length - 1];
      if (last && last.kind === 'night' && last.end === last.nominalEnd) {
        const s = last.start + HOUR;
        const e = Math.min(last.end + 2 * HOUR, availEnd - (PRE_NIGHT_NAP * MIN + 4 * HOUR));
        if (e - s >= need) { last.start = s; last.end = e; last.lieIn = true; }
      }
    }
    if (next && next.code === 'N') {
      const lastEnd = gapSleeps.length ? gapSleeps[gapSleeps.length - 1].end : from;
      const napStart = Math.max(availEnd - PRE_NIGHT_NAP * MIN, lastEnd + 3 * HOUR);
      if (availEnd - napStart >= 20 * MIN) add(napStart, availEnd, 'nap', { why: 'pre-night', run: next.run });
    }
    // after an early shift that cut the night short: a short afternoon nap
    if (prev && prev.code !== 'N') {
      const before = sleeps.filter((x) => !x.nap && x.end <= prev.start).sort((a, b) => b.end - a.end)[0];
      const homeLocal = localMinutes(tz, prev.home);
      if (before && need - (before.end - before.start) >= 45 * MIN && homeLocal >= 10 * 60 && homeLocal <= 16 * 60) {
        const s = prev.home + 15 * MIN;
        const nextSleep = gapSleeps[0];
        if (!nextSleep || nextSleep.start - (s + 30 * MIN) >= 6 * HOUR) add(s, s + 30 * MIN, 'catchup');
      }
    }
    // safety net: if your usual sleep times don't fit before the next shift (a day sleeper working
    // day shifts, say), sleep as late as you can before it rather than going to work without sleep
    if (next) {
      const lastEnd = Math.max(-Infinity, ...sleeps.filter((x) => x.kind !== 'worknap' && x.end <= availEnd).map((x) => x.end));
      if (next.end - lastEnd > 20 * HOUR) {
        const s = Math.max(from, lastEnd + 4 * HOUR, availEnd - need);
        if (availEnd - s >= 2 * HOUR) add(s, availEnd, 'night', { fallback: true });
      }
    }
  }

  // naps on a break during night shifts (if allowed): around 3 am, away from the start and end
  if (input.napAtWork) {
    for (const b of work.filter((x) => x.code === 'N')) {
      let t = zonedToUtc(tz, localDateISO(tz, b.end), 3 * 60);
      if (t < b.start + 2 * HOUR || t + WORK_NAP * MIN > b.end - 90 * MIN) t = b.start + (b.end - b.start) / 2;
      add(t, t + WORK_NAP * MIN, 'worknap', { block: b });
    }
  }
  sleeps.sort((a, b) => a.start - b.start);

  // ---- light ----
  const seek = [];
  const avoid = [];
  const nextSleepAfter = (t) => sleeps.find((x) => !x.nap && x.start >= t);
  for (const b of work.filter((x) => x.code === 'N')) {
    const r = b.run;
    if (r.strategy !== 'day') {
      const cap = zonedToUtc(tz, localDateISO(tz, b.end), 4 * 60 + 30);
      const e = Math.min(b.end - 150 * MIN, cap);
      if (e - b.start >= 30 * MIN) seek.push({ start: b.start, end: e, why: 'night', block: b });
    }
    const sl = nextSleepAfter(b.end);
    if (sl && sl.start - b.end <= 4 * HOUR) avoid.push({ start: b.end, end: sl.start, why: 'home', block: b });
  }
  for (const x of sleeps) {
    if (x.kind === 'recovery') seek.push({ start: x.end, end: x.end + 150 * MIN, why: 'recovery' });
    else if (x.kind === 'day' && x.run && x.run.strategy === 'day') seek.push({ start: x.end, end: x.end + 2 * HOUR, why: 'dayclock' });
    else if (x.kind === 'comp') seek.push({ start: x.end, end: x.end + HOUR, why: 'comp' });
    else if (x.kind === 'night' && x.nominalEnd - x.end >= 30 * MIN) {
      // up early for a shift: morning light helps you fall asleep earlier the next night
      seek.push({ start: x.end, end: x.end + 2 * HOUR, why: 'early' });
    }
    if (x.kind === 'night' && x.nominal - x.start >= 30 * MIN) avoid.push({ start: x.start - 2 * HOUR, end: x.start, why: 'earlybed' });
  }
  // after a late shift, keep the lights low until bed
  for (const b of work.filter((x) => x.code === 'L')) {
    const sl = nextSleepAfter(b.home);
    if (sl && sl.start - b.home <= 3 * HOUR && sl.start - b.home >= 20 * MIN) avoid.push({ start: b.home, end: sl.start, why: 'late' });
  }

  // no light advice while asleep; bright light wins over "avoid"; drop scraps
  const busy = sleeps.map((x) => [x.start, x.end]);
  const subtract = (list, cuts) => list.flatMap((w) => {
    let parts = [[w.start, w.end]];
    for (const [a, b] of cuts) {
      parts = parts.flatMap(([s, e]) => (b <= s || a >= e ? [[s, e]] : [[s, Math.min(e, a)], [Math.max(s, b), e]].filter(([p, q]) => q > p)));
    }
    return parts.map(([s, e]) => ({ ...w, start: s, end: e }));
  }).filter((w) => w.end - w.start >= 20 * MIN);
  let seekW = subtract(seek, busy);
  let avoidW = subtract(avoid, [...busy, ...work.map((b) => [b.start, b.end]), ...seekW.map((w) => [w.start, w.end])]);
  seekW = merge(seekW);
  avoidW = merge(avoidW);
  const inWork = (t) => work.some((b) => t >= b.start && t < b.end);
  const lightAt = (w) => {
    const sun = sunTimes(localDateISO(tz, w.start), place.lat, place.lon);
    w.atWork = inWork(w.start + 1);
    if (!sun) { w.light = 'unknown'; return; }
    if (sun.polar) { w.light = sun.polar === 'day' ? 'sun' : 'dark'; return; }
    const lit = Math.min(w.end, sun.set) - Math.max(w.start, sun.rise);
    w.sunrise = sun.rise; w.sunset = sun.set;
    w.light = lit <= 0 ? 'dark' : lit >= w.end - w.start ? 'sun' : 'mixed';
  };
  seekW.forEach(lightAt);
  avoidW.forEach(lightAt);

  // ---- caffeine and melatonin ----
  const main = sleeps.filter((x) => !x.nap && x.end - x.start >= 3 * HOUR);
  const caffeine = input.caffeine ? main.map((x, i) => {
    const at = x.start - CAFFEINE_CUTOFF_H * HOUR;
    const woke = Math.max(...sleeps.filter((y) => !y.nap && y.end <= x.start && y !== x).map((y) => y.end), -Infinity);
    return { at, sleep: x, none: at <= woke + 30 * MIN };
  }) : [];
  const melatonin = input.melatonin ? sleeps.filter((x) => x.kind === 'day').map((x) => ({ at: x.start - 30 * MIN, sleep: x })) : [];

  // ---- warnings ----
  const flags = [];
  for (let i = 1; i < work.length; i++) {
    const a = work[i - 1]; const b = work[i];
    const rest = b.start - a.end;
    if (rest < QUICK_RETURN_H * HOUR) flags.push({ type: 'quick', at: b.start, hours: rest / HOUR, block: b, prev: a });
  }
  for (const b of work) {
    const homeH = localMinutes(tz, b.end) / 60;
    const leaveH = localMinutes(tz, b.leave) / 60;
    const inPeak = (h0, len) => h0 < 6 && h0 + len > 4; // most drowsy-driving crashes are between 4 and 6 am (NIOSH)
    if (commute > 0 && b.code === 'N') flags.push({ type: 'drowsy', at: b.end, block: b, peak: inPeak(homeH, commute / 60) });
    else if (commute > 0 && input.drive && inPeak(leaveH, commute / 60)) flags.push({ type: 'drowsy-early', at: b.leave, block: b });
  }

  // ---- days ----
  const startOf = (x) => x.start ?? x.at;
  const within = (list, a, b) => list.filter((x) => startOf(x) >= a && startOf(x) < b);
  const dayList = [];
  for (let d = start; d < end; d = addDaysISO(d, 1)) {
    const a = dayStart(d);
    const b = dayStart(addDaysISO(d, 1));
    const code = codeAt(input, d);
    const block = blocks.find((x) => x.date === d) || null;
    const slept = sleeps.filter((x) => localDateISO(tz, x.end) === d); // counted on the (calendar) day you wake
    const prevCode = codeAt(input, addDaysISO(d, -1));
    const nextCode = codeAt(input, addDaysISO(d, 1));
    // When the plan shifts the body clock, a run of nights (days off between included) reads as one stretch.
    const shiftedRun = runs.find((r) => r.strategy !== 'day' && r.count > 1 && r.first.date <= d && d <= r.last.date);
    let kind;
    if (code === 'N' && shiftedRun) kind = block === shiftedRun.first ? 'night-first' : block === shiftedRun.last ? 'night-last' : 'night';
    else if (code === 'N') kind = prevCode !== 'N' && nextCode !== 'N' ? 'night-single' : prevCode !== 'N' ? 'night-first' : nextCode !== 'N' ? 'night-last' : 'night';
    else if (code === 'O' && shiftedRun) kind = 'between';
    else if (code === 'O') kind = prevCode === 'N' ? 'recovery' : 'off';
    else kind = { E: 'early', D: 'day', L: 'late', C: 'oncall' }[code];
    dayList.push({
      date: d, code, kind, block, start: a, end: b,
      midnight: zonedToUtc(tz, d, 0), nextMidnight: zonedToUtc(tz, addDaysISO(d, 1), 0),
      sleeps: within(sleeps, a, b),
      seek: within(seekW, a, b), avoid: within(avoidW, a, b),
      caffeine: within(caffeine, a, b), melatonin: within(melatonin, a, b),
      flags: within(flags, a, b),
      sleptMin: Math.round(slept.reduce((s, x) => s + (x.end - x.start), 0) / MIN),
      sun: sunTimes(d, place.lat, place.lon),
      run: block && block.run ? block.run : null,
    });
  }

  // ---- summary ----
  const inRange = (x) => x.start >= rangeStart && x.start < rangeEnd;
  const shiftsIn = work.filter(inRange);
  const nightsIn = shiftsIn.filter((b) => b.code === 'N');
  const runsIn = runs.filter((r) => r.blocks.some(inRange));
  const avgSleep = dayList.reduce((s, d) => s + d.sleptMin, 0) / dayList.length;
  const shortDays = dayList.filter((d) => d.sleptMin < needMin - 60);
  const worst = dayList.reduce((w, d) => (!w || d.sleptMin < w.sleptMin ? d : w), null);
  const summary = {
    shifts: shiftsIn.length,
    workMin: Math.round(shiftsIn.reduce((s, b) => s + (b.end - b.start), 0) / MIN),
    nights: nightsIn.length,
    onCall: onCall.filter(inRange).length,
    runs: runsIn,
    strategies: [...new Set(runsIn.map((r) => r.strategy))],
    avgSleepMin: Math.round(avgSleep),
    shortDays: shortDays.length,
    worst,
    quickReturns: flags.filter((f) => f.type === 'quick' && f.at >= rangeStart && f.at < rangeEnd).length,
    codes: [...new Set(dayList.map((d) => d.code))],
  };

  const clip = (list) => list.filter((x) => (x.end ?? x.at) > rangeStart - 12 * HOUR && startOf(x) < rangeEnd + 12 * HOUR);
  return {
    input, tz, rangeStart, rangeEnd, days: dayList, summary,
    blocks: clip(blocks), work: clip(work), onCall: clip(onCall), runs,
    sleeps: clip(sleeps), seek: clip(seekW), avoid: clip(avoidW),
    caffeine: clip(caffeine), melatonin: clip(melatonin), flags: clip(flags),
  };
}

// Join windows of the same kind that touch, so a long stretch reads as one
function merge(list) {
  const out = [];
  for (const w of [...list].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && w.start <= last.end + MIN && w.why === last.why) last.end = Math.max(last.end, w.end);
    else out.push({ ...w });
  }
  return out;
}

// What a pattern looks like in words, e.g. "2 days, 2 nights, 4 off"
export function describePattern(pattern) {
  const words = { O: ['off', 'off'], E: ['early', 'earlies'], D: ['day', 'days'], L: ['late', 'lates'], N: ['night', 'nights'], C: ['on call', 'on call'] };
  const parts = [];
  for (const m of pattern.matchAll(/(.)\1*/g)) parts.push(`${m[0].length} ${words[m[1]][m[0].length === 1 ? 0 : 1]}`);
  return parts.join(', ');
}
