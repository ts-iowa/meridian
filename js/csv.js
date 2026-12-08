// CSV export: every item of the schedule (both legs) as one row, for spreadsheets and other software.
// Local times are 24-hour, in the clock the plan uses at that moment (home until you fly, destination
// from takeoff), each with its IANA zone; the UTC columns give the same instants unambiguously.

import { localParts } from './tz.js';
import { MELATONIN_DOSE } from './engine.js';

const MIN = 60000;
const BOM = String.fromCharCode(0xfeff);
const HOUR = 60 * MIN;
const pad = (n) => String(n).padStart(2, '0');

export const CSV_COLUMNS = ['Leg', 'Activity', 'Start date', 'Start time', 'Start time zone',
  'End date', 'End time', 'End time zone', 'Start (UTC)', 'End (UTC)', 'Notes'];

// RFC 4180 quoting, and a leading apostrophe on anything a spreadsheet would run as a formula
export function csvField(v) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const utc = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
const local = (tz, t) => {
  const p = localParts(tz, t);
  return { date: `${p.year}-${pad(p.month)}-${pad(p.day)}`, time: `${pad(p.hour)}:${pad(p.minute)}` };
};

function seekNote(w) {
  if (w.light === 'flight') return 'Reading light on, shade up if it\'s light out.';
  if (w.light === 'sun') return 'Get outside if you can.';
  if (w.light === 'dark') return 'It\'s dark out: use bright indoor light.';
  return 'Outside, or by a bright window.';
}

function avoidNote(w) {
  if (w.hold) return 'Keep lights low.';
  if (w.light === 'flight') return 'Eye mask on, shade down.';
  if (w.light === 'daylight') return 'Sunglasses outside, dim rooms inside.';
  return 'Dim lights, screens down.';
}

export function buildCsv(plan, { shortName, fHours = (h) => `${Math.abs(h)} h` }) {
  const shiftText = (h) => (h ? `Bedtime ${fHours(h)} ${h > 0 ? 'earlier' : 'later'} than usual` : '');
  const out = [];
  for (const leg of [plan.out, plan.ret].filter(Boolean)) {
    // same span as the calendar export: until about a day and a half after you've adjusted
    const limit = leg.adjustedAt ? Math.max(leg.adjustedAt + 36 * HOUR, leg.arrUtc + 24 * HOUR) : leg.legEnd;
    const tzAt = (t) => (t < leg.depUtc ? leg.origin.tz : leg.dest.tz);
    const legName = `${leg.leg === 'return' ? 'Return' : 'Outbound'}: ${shortName(leg.origin)} to ${shortName(leg.dest)}`;
    const rows = [];
    const add = (activity, start, end, note, startTz = tzAt(start), endTz = end == null ? null : tzAt(end)) => {
      rows.push({ start, activity, end, note, startTz, endTz });
    };

    add('Flight', leg.depUtc, leg.arrUtc, `Switch to ${shortName(leg.dest)} time on board. Water, little alcohol.`, leg.origin.tz, leg.dest.tz);
    for (const s of leg.sleeps) {
      if (s.end < leg.planStart || s.start > limit) continue; // the plan opens with the first wake-up
      add('Sleep', s.start, s.end, shiftText(s.shiftH));
    }
    for (const s of leg.flightSleeps) add('Sleep on the plane', s.start, s.end, 'Eye mask and earplugs.');
    for (const w of leg.seek) {
      if (w.start > limit || w.end - w.start < 20 * MIN) continue;
      add('Seek bright light', w.start, w.end, seekNote(w));
    }
    for (const w of leg.avoid) {
      if (w.start > limit || w.end - w.start < 20 * MIN) continue;
      add('Avoid bright light', w.start, w.end, avoidNote(w));
    }
    for (const c of leg.caffeine) {
      if (c.at < leg.planStart || c.at > limit) continue;
      add('Last caffeine', c.at, null, 'No more coffee, tea or energy drinks until tomorrow morning.');
    }
    for (const m of leg.melatonin) {
      if (m.at > limit) continue;
      add('Melatonin (optional)', m.at, null, `Shortly before bed. ${MELATONIN_DOSE}. Check with your doctor first.`);
    }
    if (leg.leg !== 'return' && plan.event) add('Your event', plan.event.eventUtc, null, 'The event this plan is timed around.');

    rows.sort((a, b) => a.start - b.start);
    for (const r of rows) {
      const s = local(r.startTz, r.start);
      const e = r.end == null ? { date: '', time: '' } : local(r.endTz, r.end);
      out.push([legName, r.activity, s.date, s.time, r.startTz, e.date, e.time, r.endTz ?? '',
        utc(r.start), r.end == null ? '' : utc(r.end), r.note]);
    }
  }
  // a byte-order mark so Excel reads the file as UTF-8
  return BOM + [CSV_COLUMNS, ...out].map((row) => row.map(csvField).join(',')).join('\r\n') + '\r\n';
}
