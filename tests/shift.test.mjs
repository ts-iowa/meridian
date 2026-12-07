// Run with: node tests/shift.test.mjs
import assert from 'node:assert/strict';
import {
  buildShiftPlan, codeAt, describePattern, PRESETS, DEFAULT_TIMES, CAFFEINE_CUTOFF_H, READY_MIN,
} from '../js/shift-engine.js';
import { buildShiftIcs } from '../js/shift-ics.js';
import { cityById } from '../js/cities.js';
import { localMinutes, localDateISO, addDaysISO, HOUR, MIN } from '../js/tz.js';

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const hm = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const LONDON = cityById('london-united-kingdom');
assert.ok(LONDON, 'London is in the city list');
const tz = LONDON.tz;
const clock = (t) => { const m = localMinutes(tz, t); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

function plan(extra = {}) {
  return buildShiftPlan({
    place: LONDON, start: '2027-03-01', days: 28, pattern: 'DDNNOOOO', anchor: '2027-03-01', overrides: {},
    times: { ...DEFAULT_TIMES }, bed: hm('23:00'), need: 8 * 60, commute: 30, drive: true,
    napAtWork: false, goal: 'auto', caffeine: true, melatonin: false, ...extra,
  });
}
const mainSleeps = (p) => p.sleeps.filter((s) => !s.nap);
const overlaps = (a, b) => a.start < b.end && b.start < a.end;

// ---------------------------------------------------------------------------
test('pattern repeats from its start date, and one-off changes win', () => {
  const input = { pattern: 'DDNNOOOO', anchor: '2027-03-01', overrides: { '2027-03-03': 'O' } };
  assert.equal(codeAt(input, '2027-03-01'), 'D');
  assert.equal(codeAt(input, '2027-03-03'), 'O');
  assert.equal(codeAt(input, '2027-03-04'), 'N');
  assert.equal(codeAt(input, '2027-03-09'), 'D');
  assert.equal(codeAt(input, '2027-02-28'), 'O', 'days before the start date continue the cycle backwards');
  assert.equal(codeAt(input, '2027-02-24'), 'N');
  assert.equal(describePattern('DDNNOOOO'), '2 days, 2 nights, 4 off');
});

test('presets are valid patterns', () => {
  for (const p of PRESETS) {
    assert.match(p.pattern, /^[OEDLNC]+$/, p.id);
    const r = buildShiftPlan({
      place: LONDON, start: '2027-03-01', days: 28, pattern: p.pattern, anchor: '2027-03-01', overrides: {},
      times: { ...DEFAULT_TIMES, ...(p.times || {}) }, bed: hm('23:00'), need: 480, commute: 30, drive: true,
      napAtWork: true, goal: 'auto', caffeine: true, melatonin: true,
    });
    assert.equal(r.days.length, 28, p.id);
  }
  assert.equal(PRESETS.find((p) => p.id === 'dupont').pattern.length, 28);
  assert.equal(PRESETS.find((p) => p.id === 'panama').pattern.length, 28);
});

test('sleep never overlaps work or the commute', () => {
  for (const preset of PRESETS) {
    for (const goal of ['auto', 'compromise', 'adapt', 'day']) {
      const p = plan({ pattern: preset.pattern, times: { ...DEFAULT_TIMES, ...(preset.times || {}) }, goal, napAtWork: false });
      for (const s of p.sleeps) {
        for (const b of p.work) {
          assert.ok(!(s.start < b.end + 30 * MIN && b.leave - READY_MIN * MIN < s.end && s.kind !== 'worknap'),
            `${preset.id}/${goal}: ${s.kind} ${clock(s.start)}–${clock(s.end)} ${localDateISO(tz, s.start)} clashes with ${b.code} on ${b.date}`);
        }
      }
      const ms = p.sleeps.slice().sort((a, b) => a.start - b.start);
      for (let i = 1; i < ms.length; i++) assert.ok(ms[i].start >= ms[i - 1].end, `${preset.id}/${goal}: sleeps overlap`);
    }
  }
});

test('days off: usual bedtime and full sleep need', () => {
  const p = plan({ pattern: 'O', days: 14 });
  const s = mainSleeps(p).filter((x) => x.start >= p.rangeStart);
  assert.ok(s.length >= 13);
  for (const x of s) {
    assert.equal(clock(x.start), '23:00');
    assert.equal(clock(x.end), '07:00');
  }
  assert.equal(p.summary.avgSleepMin, 480);
  assert.equal(p.seek.length + p.avoid.length, 0, 'no light rules on an ordinary week off');
});

test('early starts move bedtime earlier, but by 2 h at most; light in the morning, dim evenings', () => {
  const p = plan({ pattern: 'EEEEEOO', times: { ...DEFAULT_TIMES, E: [hm('05:00'), hm('13:00')] } });
  const mon = p.days.find((d) => d.date === '2027-03-01');
  const before = mainSleeps(p).find((s) => s.end <= mon.block.start && s.end > mon.block.start - 6 * HOUR);
  // leave 04:30, up 45 min earlier = 03:45; bed no earlier than 21:00
  assert.equal(clock(before.end), '03:45');
  assert.equal(clock(before.start), '21:00');
  assert.ok(mon.sleptMin < 8 * 60, 'a short night is counted on the day you wake');
  assert.ok(p.seek.some((w) => w.why === 'early'), 'morning light after an early wake');
  assert.ok(p.avoid.some((w) => w.why === 'earlybed'), 'dim evening before an early bedtime');
  assert.ok(p.sleeps.some((s) => s.kind === 'catchup'), 'a short afternoon nap after an early shift');
  assert.ok(p.flags.some((f) => f.type === 'drowsy-early'), 'driving between 4 and 6 am is flagged');
});

test('short run of nights (auto): day-oriented, morning sleep plus a nap, no night light', () => {
  const p = plan(); // DDNNOOOO, 12 h nights 19:00–07:00
  const run = p.runs.find((r) => r.blocks.some((b) => b.date === '2027-03-03'));
  assert.equal(run.count, 2);
  assert.equal(run.strategy, 'day');
  const after1 = mainSleeps(p).find((s) => localDateISO(tz, s.start) === '2027-03-04');
  assert.equal(clock(after1.start), '08:00', 'home 07:30, asleep 30 min later');
  assert.equal(clock(after1.end), '13:00', 'up by early afternoon');
  const nap = p.sleeps.find((s) => s.kind === 'nap' && localDateISO(tz, s.start) === '2027-03-04');
  assert.equal(clock(nap.end), '17:45', 'nap ends 45 min before leaving');
  assert.ok(!p.seek.some((w) => w.why === 'night'), 'no bright light during the night shift');
  assert.ok(p.avoid.some((w) => w.why === 'home'), 'dim light on the way home');
});

test('before the first night: a lie-in and a 90-minute nap', () => {
  const p = plan();
  const eve = mainSleeps(p).find((s) => localDateISO(tz, s.end) === '2027-03-03');
  assert.ok(eve.lieIn);
  assert.equal(clock(eve.start), '00:00');
  assert.equal(clock(eve.end), '09:00');
  const nap = p.sleeps.find((s) => s.kind === 'nap' && localDateISO(tz, s.start) === '2027-03-03');
  assert.equal((nap.end - nap.start) / MIN, 90);
});

test('after the last night: a short sleep, afternoon daylight, then a normal bedtime', () => {
  const p = plan();
  const rec = p.sleeps.find((s) => s.kind === 'recovery');
  assert.equal(localDateISO(tz, rec.start), '2027-03-05');
  assert.equal((rec.end - rec.start) / HOUR, 4);
  assert.ok(p.seek.some((w) => w.why === 'recovery' && w.start === rec.end));
  const night = mainSleeps(p).find((s) => s.kind === 'night' && s.start > rec.end);
  assert.equal(clock(night.start), '23:00');
  assert.equal(p.days.find((d) => d.date === '2027-03-05').kind, 'recovery');
});

test('long run of nights (auto): compromise, full day sleep, bright light early in the shift', () => {
  const p = plan({ pattern: 'NNNNOOO', times: { ...DEFAULT_TIMES, N: [hm('23:00'), hm('07:00')] } });
  const run = p.runs.find((r) => r.blocks.some((b) => b.date === '2027-03-01'));
  assert.ok(run.count >= 4, '3 days off do not break a run of nights');
  assert.equal(run.strategy, 'compromise');
  const day = mainSleeps(p).filter((s) => s.kind === 'day');
  assert.ok(day.length >= 3);
  for (const s of day) {
    assert.equal(clock(s.start), '08:00');
    assert.equal((s.end - s.start) / HOUR, 8);
  }
  const light = p.seek.filter((w) => w.why === 'night');
  assert.ok(light.length >= 4);
  for (const w of light) {
    assert.equal(clock(w.start), '23:00');
    assert.equal(clock(w.end), '04:30', 'bright light stops 2.5 h before the end of the shift');
  }
});

test('compromise: days off between nights sleep about 4 h later than usual', () => {
  // Panama nights fortnight: NN OO NNN OO NN OOO
  const p = plan({ pattern: 'NNOONNNOONNOOO', times: { ...DEFAULT_TIMES, N: [hm('19:00'), hm('07:00')] } });
  const run = p.runs.find((r) => r.blocks.some((b) => b.date === '2027-03-01'));
  assert.ok(run.count >= 7, 'nights two days apart form one run');
  assert.equal(run.strategy, 'compromise');
  const comp = p.sleeps.filter((s) => s.kind === 'comp');
  assert.ok(comp.length >= 2);
  for (const s of comp) assert.equal(clock(s.start), '03:00');
  assert.ok(p.seek.some((w) => w.why === 'comp'), 'some daylight after waking on those days');
});

test('"stay on nights" keeps day sleep on days off between nights', () => {
  const p = plan({ pattern: 'NNOONNNOONNOOO', goal: 'adapt' });
  const adapt = p.sleeps.filter((s) => s.kind === 'adapt');
  assert.ok(adapt.length >= 2);
  for (const s of adapt) assert.equal(clock(s.start), '08:00');
});

test('evening shifts: bed after winding down, sleep in, lights low at home', () => {
  const p = plan({ pattern: 'LLLLLOO', times: { ...DEFAULT_TIMES, L: [hm('15:00'), hm('23:00')] } });
  const s = mainSleeps(p).find((x) => localDateISO(tz, x.start) === '2027-03-02');
  assert.equal(clock(s.start), '00:30', 'home 23:30, an hour to wind down');
  assert.equal(clock(s.end), '08:30');
  assert.ok(p.avoid.some((w) => w.why === 'late'));
});

test('quick returns under 11 h are flagged', () => {
  const p = plan({ pattern: 'LEOOOOO', times: { ...DEFAULT_TIMES, L: [hm('14:00'), hm('22:00')], E: [hm('06:00'), hm('14:00')] } });
  const q = p.flags.filter((f) => f.type === 'quick');
  assert.ok(q.length >= 1);
  assert.equal(q[0].hours, 8);
  assert.ok(p.summary.quickReturns >= 1);
});

test('caffeine cut-off is 6 h before each main sleep', () => {
  const p = plan();
  assert.equal(CAFFEINE_CUTOFF_H, 6);
  for (const c of p.caffeine) assert.equal(c.sleep.start - c.at, 6 * HOUR);
  assert.equal(plan({ caffeine: false }).caffeine.length, 0);
});

test('melatonin (optional) only before day sleep after a night shift', () => {
  const p = plan({ pattern: 'NNNNOOO', melatonin: true });
  assert.ok(p.melatonin.length >= 3);
  for (const m of p.melatonin) {
    assert.equal(m.sleep.kind, 'day');
    assert.equal(m.sleep.start - m.at, 30 * MIN);
  }
  assert.equal(plan({ pattern: 'DDDDDOO', melatonin: true }).melatonin.length, 0);
});

test('a nap on a break, around 3 am, when allowed', () => {
  const p = plan({ pattern: 'NNNNOOO', napAtWork: true });
  const naps = p.sleeps.filter((s) => s.kind === 'worknap');
  assert.ok(naps.length >= 4);
  for (const n of naps) {
    assert.equal(clock(n.start), '03:00');
    assert.equal((n.end - n.start) / MIN, 20);
  }
});

test('night-shift drive home is flagged; 4–6 am drives are marked as the peak', () => {
  const p = plan({ pattern: 'NNNNOOO', times: { ...DEFAULT_TIMES, N: [hm('21:00'), hm('05:00')] } });
  const f = p.flags.filter((x) => x.type === 'drowsy');
  assert.ok(f.length >= 4);
  assert.ok(f.every((x) => x.peak));
  const q = plan({ pattern: 'NNNNOOO' }).flags.filter((x) => x.type === 'drowsy');
  assert.ok(q.every((x) => !x.peak), 'a 07:00 finish misses the 4–6 am peak');
});

test('light windows never overlap sleep, and bright light never overlaps avoid-light', () => {
  for (const preset of PRESETS) {
    for (const goal of ['auto', 'compromise', 'day']) {
      const p = plan({ pattern: preset.pattern, times: { ...DEFAULT_TIMES, ...(preset.times || {}) }, goal, napAtWork: true });
      for (const w of [...p.seek, ...p.avoid]) {
        for (const s of p.sleeps) assert.ok(!overlaps(w, s), `${preset.id}/${goal}: light window overlaps sleep`);
      }
      for (const a of p.avoid) for (const s of p.seek) assert.ok(!overlaps(a, s), `${preset.id}/${goal}: seek and avoid overlap`);
    }
  }
});

test('a DST change keeps shifts on the wall clock', () => {
  // UK clocks go forward on 28 March 2027
  const p = plan({ pattern: 'D', start: '2027-03-22', anchor: '2027-03-22', days: 14 });
  for (const b of p.work) {
    assert.equal(clock(b.start), '07:00');
    assert.equal(clock(b.end), '19:00');
  }
});

test('overlapping shifts and bad input give a helpful error', () => {
  assert.throws(() => plan({ pattern: 'NE', times: { ...DEFAULT_TIMES, E: [hm('05:00'), hm('13:00')] } }), /runs into/);
  assert.throws(() => plan({ pattern: '' }), /pattern/);
  assert.throws(() => plan({ need: 2 * 60 }), /Sleep need/);
  assert.throws(() => plan({ place: null }), /where you work/);
});

test('days cover the plan, each 04:00 to 04:00', () => {
  const p = plan({ days: 14 });
  assert.equal(p.days.length, 14);
  assert.equal(p.days[0].date, '2027-03-01');
  assert.equal(clock(p.days[0].start), '04:00');
  assert.equal(p.days[13].date, addDaysISO('2027-03-01', 13));
});

test('a long run with days off between nights is labelled as one stretch', () => {
  // Panama-style nights: N N O O N N N O O N N, then a week off
  const p = plan({ pattern: 'NNOONNNOONNOOOOOOO', days: 14 });
  const kinds = p.days.map((d) => d.kind);
  assert.deepEqual(kinds.slice(0, 12), ['night-first', 'night', 'between', 'between', 'night', 'night', 'night',
    'between', 'between', 'night', 'night-last', 'recovery']);
  // a short run on the day-time approach keeps the plain labels
  const q = plan();
  assert.deepEqual(q.days.slice(2, 5).map((d) => d.kind), ['night-first', 'night-last', 'recovery']);
});

test('a nap at work does not cancel the caffeine cut-off before day sleep', () => {
  const p = plan({ pattern: 'NNNNOOO', napAtWork: true, days: 7 });
  const daySleepCuts = p.caffeine.filter((c) => c.sleep.kind === 'day');
  assert.ok(daySleepCuts.length >= 3);
  for (const c of daySleepCuts) assert.equal(c.none, false, `cut-off at ${clock(c.at)} should be shown`);
});

test('calendar export is valid iCalendar with stable IDs', () => {
  const p = plan({ melatonin: true, napAtWork: true });
  const ics = buildShiftIcs(p, { fT: (z, t) => clock(t) });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, (ics.match(/END:VEVENT/g) || []).length);
  const uids = ics.match(/^UID:.*$/gm);
  assert.equal(new Set(uids).size, uids.length, 'UIDs are unique');
  for (const line of ics.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, `line too long: ${line}`);
  assert.match(ics, /UID:.*@ts-iowa\.github\.io/);
});

// ---------------------------------------------------------------------------
let passed = 0;
for (const [name, fn] of tests) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e) { console.log(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}
console.log(`\n${passed}/${tests.length} passed`);
