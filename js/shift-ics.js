// iCalendar export for a shift work plan: sleep, naps, light windows, caffeine and melatonin reminders.
// Shifts themselves are left out (they're usually in a work calendar already).

import { localDateISO } from './tz.js';
import { stamp, escText, fold, UID_DOMAIN } from './ics.js';

const MIN = 60000;
const SLEEP_TITLE = {
  night: '🛏 Sleep', day: '🛏 Day sleep', recovery: '🛏 Short sleep after nights', comp: '🛏 Sleep (late, between nights)',
  adapt: '🛏 Sleep (staying on nights)', nap: '💤 Nap before your night shift', catchup: '💤 Short nap', worknap: '💤 Nap on your break',
};

export function buildShiftIcs(plan, { fT }) {
  const tz = plan.tz;
  const now = stamp(Date.now());
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Meridian//Shift Work Planner//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${escText('Shift work sleep plan')}`];
  // Stable IDs (kind + local date + nth that day), so importing an edited plan updates the same events.
  // SEQUENCE rises with each export so calendars accept the update.
  const sequence = Math.max(0, Math.floor((Date.now() - Date.UTC(2026, 0, 1)) / MIN));
  const perDay = new Map();
  const add = (kind, start, end, summary, desc, alarmMin) => {
    const day = `${kind}-${localDateISO(tz, start)}`;
    const nth = (perDay.get(day) || 0) + 1;
    perDay.set(day, nth);
    lines.push('BEGIN:VEVENT', `UID:${day}-${nth}.shift@${UID_DOMAIN}`, `SEQUENCE:${sequence}`, `DTSTAMP:${now}`,
      `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`,
      `SUMMARY:${escText(summary)}`, `DESCRIPTION:${escText(desc)}`, 'TRANSP:TRANSPARENT');
    if (alarmMin != null) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escText(summary)}`, `TRIGGER:-PT${alarmMin}M`, 'END:VALARM');
    lines.push('END:VEVENT');
  };
  const inRange = (t) => t >= plan.rangeStart && t < plan.rangeEnd;

  for (const s of plan.sleeps) {
    if (!inRange(s.start)) continue;
    const desc = s.nap
      ? `Set an alarm for ${fT(tz, s.end)}. Give yourself a few minutes to shake off grogginess.`
      : `Dark, quiet room. Wake at ${fT(tz, s.end)}.`;
    add(s.nap ? 'nap' : 'sleep', s.start, s.end, SLEEP_TITLE[s.kind] || '🛏 Sleep', desc, s.kind === 'worknap' ? null : 30);
  }
  for (const w of plan.seek) {
    if (!inRange(w.start)) continue;
    add('light', w.start, w.end, '☀ Seek bright light', `Bright light until ${fT(tz, w.end)}: daylight outside if you can, otherwise the brightest light around you.`, 0);
  }
  for (const w of plan.avoid) {
    if (!inRange(w.start)) continue;
    add('dim', w.start, w.end, '🕶 Avoid bright light', `Dim lights until ${fT(tz, w.end)}. Sunglasses outside, if it's safe for you to wear them.`, 0);
  }
  for (const c of plan.caffeine) {
    if (!inRange(c.at) || c.none) continue;
    add('caffeine', c.at, c.at + 5 * MIN, '☕ Last caffeine', `No more coffee, tea or energy drinks before you sleep at ${fT(tz, c.sleep.start)}.`, null);
  }
  for (const m of plan.melatonin) {
    if (!inRange(m.at)) continue;
    add('melatonin', m.at, m.at + 10 * MIN, '💊 Melatonin (optional)', 'Before your day sleep. Check with your doctor first.', 0);
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
