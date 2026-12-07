// Shift work planner page: roster form, live roster calendar, and the plan (summary, schedule,
// checklists, sleep chart, "right now"), with print, share link and calendar export.

import { placeById, guessHome, cityById } from './cities.js';
import { MIN, localDateISO, addDaysISO, daysBetweenISO, parseHM } from './tz.js';
import {
  buildShiftPlan, codeAt, describePattern, PRESETS, DEFAULT_TIMES, SHIFT_NAMES,
  COMPROMISE_DELAY, MAX_DAYS,
} from './shift-engine.js';
import { buildShiftIcs } from './shift-ics.js';
import {
  $, $$, esc, icon, store, prefs, fTime, fD, fDiso, fDur, fClock, placeLabel, shortName, fmtHM, hash, toast,
  setupTooltip, setupHeaderTools, setupCombo, registerServiceWorker, downloadText,
} from './common.js';

const fT = fTime;
const KEY = { last: 'meridian-shift-last', done: 'meridian-shift-done', view: 'meridian-view', days: 'meridian-shift-days' };
const BRUSHES = ['D', 'N', 'E', 'L', 'C', 'O'];
const LONG = { O: 'Day off', E: 'Early shift', D: 'Day shift', L: 'Late shift', N: 'Night shift', C: 'On call' };
const DAY_KIND = {
  'night-first': 'First night', 'night-last': 'Last night', 'night-single': 'Night shift', night: 'Night shift',
  recovery: 'Day off after nights', between: 'Day off between nights', off: 'Day off', early: 'Early shift', day: 'Day shift', late: 'Late shift', oncall: 'On call',
};
const SLEEP_LABEL = { night: 'Sleep', day: 'Day sleep', recovery: 'Short sleep', comp: 'Sleep, late', adapt: 'Day sleep', nap: 'Nap', catchup: 'Short nap', worknap: 'Nap on a break' };
const STRATEGY = { compromise: 'Shift part way', day: 'Stay on day time', adapt: 'Stay on nights' };
const notes = (...xs) => xs.filter(Boolean).join(' · ');
const plural = (n, w, ws = `${w}s`) => `${n} ${n === 1 ? w : ws}`;

// ---------------------------------------------------------------------------
// Form state

const state = { place: null, pattern: 'DDNNOOOO', overrides: {}, brush: 'N', preset: '4on4off', plan: null, paramsKey: '' };
const els = {
  form: $('#shift-form'), preset: $('#preset'), anchor: $('#anchor'), start: $('#start'),
  bed: $('#bed'), need: $('#need'), commute: $('#commute'), placeInput: $('#place-input'),
  nap: $('#opt-nap'), caf: $('#opt-caf'), mel: $('#opt-mel'), error: $('#form-error'), results: $('#results'),
};
const radio = (name) => ($(`input[name="${name}"]:checked`) || {}).value;
const setRadio = (name, value) => {
  const r = $$(`input[name="${name}"]`).find((x) => x.value === String(value));
  if (r) r.checked = true;
};
const today = (tz) => localDateISO(tz || state.place?.tz || 'UTC', Date.now());
const weeks = () => Number(radio('weeks') || 4);
const planDays = () => weeks() * 7;
const mondayOnOrBefore = (iso) => addDaysISO(iso, -((new Date(iso + 'T12:00:00Z').getUTCDay() + 6) % 7));
const timeInputs = (c) => [$(`#t-${c}-s`), $(`#t-${c}-e`)];
const rosterInput = () => ({ pattern: state.pattern, anchor: els.anchor.value || els.start.value, overrides: state.overrides });

function setTimes(times) {
  for (const c of ['E', 'D', 'L', 'N', 'C']) {
    const [s, e] = times[c] || DEFAULT_TIMES[c];
    const [a, b] = timeInputs(c);
    a.value = fmtHM(s);
    b.value = fmtHM(e);
  }
}

function setPlace(place) {
  state.place = place;
  els.placeInput.value = placeLabel(place);
  els.placeInput.removeAttribute('aria-invalid');
}

// ---- preset select and pattern editor ----
function renderPresets() {
  els.preset.innerHTML = PRESETS.map((p) => `<option value="${p.id}">${esc(p.name)} · ${esc(p.sub)}</option>`).join('')
    + '<option value="custom">Custom pattern</option>';
  els.preset.value = state.preset;
}

function applyPreset(id) {
  const p = PRESETS.find((x) => x.id === id);
  state.preset = id;
  if (!p) return;
  state.pattern = p.pattern;
  setTimes({ ...DEFAULT_TIMES, ...(p.times || {}) });
  const start = els.start.value || today();
  els.anchor.value = p.weekly ? mondayOnOrBefore(start) : start;
  if (Object.keys(state.overrides).length) {
    state.overrides = {};
    toast('One-off changes cleared for the new pattern.');
  }
  if (id === 'irregular') state.brush = 'D';
  else state.brush = p.pattern.includes('N') ? 'N' : p.pattern.replace(/O/g, '')[0] || 'D';
  renderBrushes();
}

function renderBrushes() {
  $$('.brush').forEach((box) => {
    const name = `brush-${box.dataset.brush}`;
    box.innerHTML = BRUSHES.map((c) => `<label class="brush-opt"><input type="radio" name="${name}" value="${c}"${c === state.brush ? ' checked' : ''}><span><i class="code-chip c-${c}" aria-hidden="true">${c === 'O' ? '–' : c}</i>${esc(SHIFT_NAMES[c])}</span></label>`).join('');
  });
}

function renderPattern() {
  const pat = state.pattern;
  const anchor = els.anchor.value;
  $('#pattern-days').innerHTML = [...pat].map((c, i) => {
    const date = anchor ? addDaysISO(anchor, i) : null;
    const wk = date ? fDiso(date).split(',')[0] : '';
    return `<li><button type="button" class="pd c-${c}" data-i="${i}" aria-label="Day ${i + 1}${wk ? ` (${wk} in the first cycle)` : ''}: ${esc(LONG[c])}. Set to ${esc(LONG[state.brush])}"><span class="pd-code">${c === 'O' ? '–' : c}</span><small>${i + 1}</small></button></li>`;
  }).join('');
  $('#pattern-desc').textContent = `${plural(pat.length, 'day')}: ${describePattern(pat)}`;
  $('#pat-remove').disabled = pat.length <= 1;
  $('#pat-add').disabled = pat.length >= MAX_DAYS;
}

function setPatternDay(i, code) {
  const pat = [...state.pattern];
  pat[i] = pat[i] === code && code !== 'O' ? 'O' : code;
  state.pattern = pat.join('');
  markCustom();
}

function markCustom() {
  const match = PRESETS.find((p) => p.pattern === state.pattern);
  state.preset = match ? match.id : 'custom';
  els.preset.value = state.preset;
}

// ---- shift times: only the codes on the roster ----
function usedCodes() {
  const used = new Set(state.pattern);
  for (const c of Object.values(state.overrides)) used.add(c);
  return used;
}
function renderShiftTimes() {
  const used = usedCodes();
  $$('#shift-times .shift-time').forEach((row) => { row.hidden = !used.has(row.dataset.code); });
  const none = !['E', 'D', 'L', 'N', 'C'].some((c) => used.has(c));
  $('#oncall-note').hidden = !used.has('C');
  $('#shift-times').closest('.group').classList.toggle('no-shifts', none);
}

// ---- roster calendar ----
function renderRoster() {
  const start = els.start.value;
  const box = $('#roster-cal');
  if (!start || !els.anchor.value) { box.innerHTML = '<p class="muted">Choose the dates to see your roster.</p>'; $('#rc-sum').textContent = ''; return; }
  const n = planDays();
  const end = addDaysISO(start, n - 1);
  const first = mondayOnOrBefore(start);
  const last = addDaysISO(mondayOnOrBefore(end), 6);
  const input = rosterInput();
  const nowISO = today();
  const counts = {};
  let html = '<div class="rc-grid" role="grid" aria-label="Roster calendar">';
  html += ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => `<span class="rc-wd" aria-hidden="true" title="${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i]}">${d}</span>`).join('');
  let month = '';
  for (let d = first; d <= last; d = addDaysISO(d, 1)) {
    if (d < start || d > end) { html += '<span class="rc-day rc-out" aria-hidden="true"></span>'; continue; }
    const c = codeAt(input, d);
    counts[c] = (counts[c] || 0) + 1;
    const over = state.overrides[d] != null;
    const [, m, day] = d.split('-');
    const mon = new Date(d + 'T12:00:00Z').toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
    const label = month !== m ? `${Number(day)} ${mon}` : String(Number(day));
    month = m;
    html += `<button type="button" class="rc-day c-${c}${over ? ' is-over' : ''}${d === nowISO ? ' is-today' : ''}" data-date="${d}" aria-label="${esc(fDiso(d))}: ${esc(LONG[c])}${over ? ' (changed)' : ''}. Tap to set to ${esc(LONG[state.brush])}"><span class="rc-num">${label}</span><span class="rc-code">${c === 'O' ? '' : c}</span></button>`;
  }
  html += '</div>';
  box.innerHTML = html;
  const parts = ['N', 'D', 'E', 'L', 'C'].filter((c) => counts[c]).map((c) => plural(counts[c], SHIFT_NAMES[c].toLowerCase(), c === 'C' ? 'on call' : c === 'E' ? 'earlies' : `${SHIFT_NAMES[c].toLowerCase()}s`));
  if (counts.O) parts.push(`${counts.O} off`);
  $('#rc-sum').textContent = parts.join(' · ');
  $('#clear-overrides').hidden = !Object.keys(state.overrides).some((d) => d >= start && d <= end);
}

function tapDay(date) {
  const input = { ...rosterInput(), overrides: {} };
  const base = codeAt(input, date);
  const cur = state.overrides[date] ?? base;
  let next;
  if (cur === state.brush) next = state.overrides[date] != null ? base : 'O';
  else next = state.brush;
  if (next === base) delete state.overrides[date]; else state.overrides[date] = next;
  if (next === cur) return;
  renderRoster();
  renderShiftTimes();
}

const GOAL_SHORT = { auto: 'Nights: planner decides', compromise: 'Nights: shift part way', day: 'Nights: stay on day time', adapt: 'Nights: stay on nights' };
function updateOptsSummary() {
  $('#more-opts-sum').textContent = [
    GOAL_SHORT[radio('goal')] || GOAL_SHORT.auto,
    els.nap.checked && 'naps at work',
    els.caf.checked && 'caffeine tips',
    els.mel.checked && 'melatonin',
  ].filter(Boolean).join(' · ');
}

function refreshForm() {
  const irregular = state.preset === 'irregular' && /^O+$/.test(state.pattern);
  $('#pattern-editor').hidden = irregular;
  els.anchor.closest('.field').hidden = irregular;
  renderPattern();
  renderShiftTimes();
  renderRoster();
  updateOptsSummary();
}

// ---- read / write / validate ----
function readForm() {
  const v = {
    pr: state.preset, p: state.pattern, a: els.anchor.value, s: els.start.value, w: String(weeks()),
    o: Object.entries(state.overrides).sort().map(([d, c]) => d.replace(/-/g, '') + c).join('.'),
    c: state.place?.id || '', b: els.bed.value, n: els.need.value, m: els.commute.value, tr: radio('travel') || 'd',
    g: radio('goal') || 'auto', k: els.nap.checked ? '1' : '0', cf: els.caf.checked ? '1' : '0', ml: els.mel.checked ? '1' : '0',
  };
  for (const c of usedCodes()) {
    if (c === 'O') continue;
    const [a, b] = timeInputs(c);
    v[c] = `${a.value.replace(':', '')}-${b.value.replace(':', '')}`;
  }
  return v;
}

function writeForm(v) {
  let ok = true;
  if (v.c) { const p = placeById(v.c); if (p) setPlace(p); else ok = false; }
  if (typeof v.p === 'string' && /^[OEDLNC]{1,56}$/.test(v.p)) state.pattern = v.p;
  state.preset = PRESETS.some((p) => p.id === v.pr) || v.pr === 'custom' ? v.pr : 'custom';
  if (state.preset !== 'custom' && PRESETS.find((p) => p.id === state.preset).pattern !== state.pattern) state.preset = 'custom';
  els.preset.value = state.preset;
  const set = (el, val) => { if (typeof val === 'string' && val !== '') el.value = val; };
  set(els.anchor, v.a); set(els.start, v.s); set(els.bed, v.b); set(els.commute, v.m);
  if (v.n && $$('#need option').some((o) => o.value === v.n)) els.need.value = v.n;
  if (v.w) setRadio('weeks', v.w);
  if (v.tr) setRadio('travel', v.tr);
  if (v.g) setRadio('goal', v.g);
  if (v.k != null) els.nap.checked = v.k === '1';
  if (v.cf != null) els.caf.checked = v.cf !== '0';
  if (v.ml != null) els.mel.checked = v.ml === '1';
  state.overrides = {};
  for (const part of String(v.o || '').split('.')) {
    const m = /^(\d{4})(\d{2})(\d{2})([OEDLNC])$/.exec(part);
    if (m) state.overrides[`${m[1]}-${m[2]}-${m[3]}`] = m[4];
  }
  for (const c of ['E', 'D', 'L', 'N', 'C']) {
    const m = /^(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(v[c] || '');
    if (m) { const [a, b] = timeInputs(c); a.value = `${m[1]}:${m[2]}`; b.value = `${m[3]}:${m[4]}`; }
  }
  state.brush = state.pattern.includes('N') ? 'N' : state.pattern.replace(/O/g, '')[0] || 'D';
  renderBrushes();
  refreshForm();
  return ok;
}

function toInput(v) {
  const errors = [];
  const bad = (el, msg) => { if (el) el.setAttribute('aria-invalid', 'true'); errors.push(msg); };
  $$('[aria-invalid]').forEach((e) => e.removeAttribute('aria-invalid'));
  if (!state.place) bad(els.placeInput, 'Choose where you work (the nearest city), so times use the right time zone.');
  if (!v.s) bad(els.start, 'Choose the date the plan starts.');
  if (!v.a) bad(els.anchor, 'Choose the date of day 1 of your pattern.');
  const bed = parseHM(v.b);
  if (bed == null) bad(els.bed, 'Add your usual bedtime.');
  const commute = Number(v.m);
  if (v.m === '' || !(commute >= 0 && commute <= 240)) bad(els.commute, 'Commute should be between 0 and 240 minutes each way.');
  const times = {};
  for (const c of ['E', 'D', 'L', 'N', 'C']) {
    const [a, b] = timeInputs(c);
    const s = parseHM(a.value); const e = parseHM(b.value);
    if (usedCodes().has(c) && (s == null || e == null)) bad(s == null ? a : b, `Add start and end times for ${SHIFT_NAMES[c].toLowerCase()} shifts.`);
    times[c] = [s ?? DEFAULT_TIMES[c][0], e ?? DEFAULT_TIMES[c][1]];
  }
  if (errors.length) return { errors };
  return {
    input: {
      place: state.place, start: v.s, days: Number(v.w) * 7, pattern: v.p, anchor: v.a, overrides: { ...state.overrides },
      times, bed, need: Number(v.n), commute, drive: v.tr !== 'o', napAtWork: v.k === '1', goal: v.g,
      caffeine: v.cf !== '0', melatonin: v.ml === '1',
    },
  };
}

function showError(msg) {
  els.error.textContent = msg;
  els.error.hidden = !msg;
}

// ---------------------------------------------------------------------------
// Plan rendering

function renderResults() {
  const plan = state.plan;
  renderSummary(plan);
  renderNow();
  renderFlags(plan);
  renderSchedule();
  $('#habits').innerHTML = habitsHTML(plan);
  renderDays(plan);
  renderChart(plan);
}

function renderSummary(plan) {
  const s = plan.summary;
  const first = plan.days[0].date;
  const last = plan.days[plan.days.length - 1].date;
  $('#results-eyebrow').innerHTML = `Your plan · ${esc(shortName(plan.input.place))} time <span class="beta-tag" title="This planner is experimental and still being tested">Beta</span>`;
  $('#results-title').textContent = `${fDiso(first)} – ${fDiso(last)}`;
  const need = plan.input.need;
  const nightsVal = s.nights ? [...new Set(s.runs.map((r) => STRATEGY[r.strategy]))].join(' + ') : 'No nights';
  const nightsSub = s.nights ? `${plural(s.nights, 'night')} in ${plural(s.runs.length, 'run')}` : 'Days, earlies and lates only';
  const tiles = [
    ['Shifts', String(s.shifts), notes(`${Math.round(s.workMin / 60)} h of work`, s.onCall && `${s.onCall} on call`)],
    ['Average sleep', fDur(s.avgSleepMin), `a day · you need ${fDur(need)}`, s.avgSleepMin < need - 30 ? 'warn' : ''],
    ['Nights', nightsVal, nightsSub],
    ['Short on sleep', s.shortDays ? plural(s.shortDays, 'day') : 'None', s.quickReturns ? `${plural(s.quickReturns, 'quick return')} under 11 h` : 'No quick returns', s.shortDays ? 'warn' : ''],
  ];
  $('#stats').innerHTML = tiles.map(([l, v, sub, cls]) => `<div class="card stat${cls ? ` stat-${cls}` : ''}"><div class="stat-label">${l}</div><div class="stat-value">${esc(v)}</div><div class="stat-sub">${esc(sub)}</div></div>`).join('');
  $('#strategy-box').innerHTML = strategyHTML(plan);
}

const rule = (ic, html) => `<li>${icon(ic)}<span>${html}</span></li>`;

function strategyHTML(plan) {
  const s = plan.summary;
  const { bed, need } = plan.input;
  const tz = plan.tz;
  const parts = [];
  const runsBy = (k) => s.runs.filter((r) => r.strategy === k);
  const runList = (rs) => {
    if (rs.length === 1) return `${plural(rs[0].count, 'night')} from ${fDiso(rs[0].first.date)}`;
    const lo = Math.min(...rs.map((r) => r.count));
    const hi = Math.max(...rs.map((r) => r.count));
    return `${rs.length} runs of ${lo === hi ? lo : `${lo}–${hi}`} nights`;
  };
  const why = (rs, k) => (rs[0].reason === 'chosen' ? 'you chose this' : rs[0].reason === 'daysleeper' ? 'picked because you already sleep by day' : k === 'compromise' ? 'picked for runs of 4+ nights' : 'picked for short runs');
  for (const k of ['compromise', 'day', 'adapt']) {
    const rs = runsBy(k);
    if (!rs.length) continue;
    const ds = plan.sleeps.find((x) => x.kind === 'day' && rs.includes(x.run));
    const rules = [];
    let title;
    if (k === 'compromise') {
      title = 'Nights: shift your body clock part way';
      if (ds) rules.push(rule('bed', `After each night, sleep <b>${fT(tz, ds.start)}–${fT(tz, ds.end)}</b>`));
      rules.push(rule('sun', '<b>Bright light</b> early in the shift'));
      rules.push(rule('shades', '<b>Dim</b> on the way home'));
      rules.push(rule('moon', `Days off between nights: bed about <b>${fClock(bed + COMPROMISE_DELAY)}</b>`));
    } else if (k === 'day') {
      title = 'Nights: keep your body clock on day time';
      if (ds) rules.push(rule('bed', `After a night, sleep <b>${fT(tz, ds.start)}–${fT(tz, ds.end)}</b>`));
      rules.push(rule('nap', '<b>Nap</b> before the next night'));
      rules.push(rule('sun', '<b>Afternoon</b> daylight'));
      rules.push(rule('shades', '<b>Dim</b> on the way home'));
    } else {
      title = 'Nights: stay on night time';
      rules.push(rule('bed', 'Sleep in the <b>day</b>, days off too'));
      rules.push(rule('sun', '<b>Bright light</b> early in the shift'));
      rules.push(rule('shades', '<b>Dim</b> mornings'));
    }
    if (plan.sleeps.some((x) => x.kind === 'recovery' && rs.includes(x.run))) rules.push(rule('home', 'After the last night: <b>short sleep</b>, then a normal bedtime'));
    parts.push(`<div class="strat"><h3>${esc(title)}</h3><ul class="callout-rules">${rules.join('')}</ul><p class="callout-note">${esc(runList(rs))} · ${esc(why(rs, k))}</p></div>`);
  }
  const codes = new Set(s.codes);
  const day = [];
  if (codes.has('E')) day.push(rule('alarm', 'Earlies: bed up to <b>2 h earlier</b>, <b>morning</b> light'));
  if (codes.has('L')) day.push(rule('moon', 'Lates: <b>wind down</b>, then sleep in'));
  if (codes.has('C')) day.push(rule('phone', 'On call: <b>usual sleep</b>, nap after a call-out'));
  day.push(rule('bed', `Days off: <b>${fClock(bed)}–${fClock(bed + need)}</b>`));
  parts.push(`<div class="strat"><h3>${parts.length ? 'The rest of your roster' : 'A roster without nights'}</h3><ul class="callout-rules">${day.join('')}</ul></div>`);
  return `<div class="card callout"><span class="ic-wrap">${icon(s.nights ? 'moon' : 'sun')}</span><div class="strats">${parts.join('')}</div></div>`;
}

// ---- warnings ----
function renderFlags(plan) {
  const tz = plan.tz;
  const items = [];
  const inRange = (t) => t >= plan.rangeStart && t < plan.rangeEnd;
  const list = (xs, fmt, n = 3) => xs.slice(0, n).map(fmt).join(', ') + (xs.length > n ? ` and ${xs.length - n} more` : '');
  const quick = plan.flags.filter((f) => f.type === 'quick' && inRange(f.at));
  if (quick.length) items.push(`<b>${quick.length === 1 ? 'Quick return' : `${quick.length} quick returns`}</b> (under 11 h between shifts): ${esc(list(quick, (f) => `${fD(tz, f.at)} (${fDur(Math.max(0, f.hours) * 60)})`))}. Expect a short sleep.`);
  const need = plan.input.need;
  const shortDays = plan.days.filter((d) => d.sleptMin < need - 60 && !quick.some((f) => localDateISO(tz, f.at) === d.date));
  if (shortDays.length) items.push(`<b>Short on sleep</b>: ${esc(list(shortDays, (d) => `${fDiso(d.date)} (${fDur(d.sleptMin)})`))}. Take it easy those days.`);
  const drowsy = plan.flags.filter((f) => f.type === 'drowsy' && inRange(f.block.start));
  if (drowsy.length) {
    const peak = drowsy.filter((f) => f.peak).length;
    items.push(`<b>${plural(drowsy.length, 'trip')} home after nights</b>${peak ? `, ${peak} between 4 and 6 am (peak time for drowsy-driving crashes)` : ''}. Too sleepy? Nap first or get a lift.`);
  }
  const early = plan.flags.filter((f) => f.type === 'drowsy-early' && inRange(f.at));
  if (early.length) items.push(`<b>${plural(early.length, 'drive')} to work between 4 and 6 am</b>, the riskiest time for drowsy driving.`);
  $('#flags-box').innerHTML = items.length
    ? `<div class="card flags"><span class="ic-wrap">${icon('warn')}</span><div><h3>Watch out for</h3><ul>${items.map((t) => `<li>${t}</li>`).join('')}</ul></div></div>` : '';
}

// ---- schedule ----
const scheduleView = () => (store.get(KEY.view, 'table') === 'timeline' ? 'timeline' : 'table');

function renderSchedule() {
  const view = scheduleView();
  setRadio('view', view);
  $('#schedule-legend').hidden = view !== 'timeline';
  $('#schedule').className = view === 'timeline' ? 'timeline' : '';
  $('#schedule').innerHTML = view === 'timeline' ? timelineHTML(state.plan) : tableHTML(state.plan);
  $('#schedule-sub').textContent = view === 'timeline'
    ? `${shortName(state.plan.input.place)} time · tap a time to find its bar`
    : `${shortName(state.plan.input.place)} time · rows run 4 am to 4 am`;
}

const shiftRange = (tz, b) => `${fT(tz, b.start)}–${fT(tz, b.end)}`;

function lightNote(w, tz, kind) {
  if (kind === 'seek') {
    if (w.atWork) return w.light === 'sun' ? 'Daylight or bright light at work.' : 'The brightest light at work.';
    if (w.light === 'sun') return 'Get outside if you can.';
    if (w.light === 'dark') return 'It\'s dark out: bright indoor light.';
    if (w.light === 'mixed') {
      if (w.sunrise > w.start && w.sunrise < w.end) return `Indoor light, then outside from ${fT(tz, w.sunrise)}.`;
      if (w.sunset > w.start && w.sunset < w.end) return `Outside until ${fT(tz, w.sunset)}, then indoor light.`;
    }
    return 'Outside, or by a bright window.';
  }
  if (w.why === 'home') {
    const sunny = w.light === 'sun' || w.light === 'mixed';
    if (!sunny) return 'Keep lights low at home.';
    return state.plan.input.drive ? 'Sunglasses only if safe to drive in; dim rooms at home.' : 'Sunglasses on the way home, dim rooms inside.';
  }
  if (w.why === 'earlybed') return 'Dim lights and screens before an early night.';
  if (w.why === 'late') return 'Lights low when you get in.';
  return 'Dim lights, sunglasses outside.';
}

function tableHTML(plan, { print = false } = {}) {
  const tz = plan.tz;
  const fTn = (x) => fT(tz, x).replace(/ /g, ' ');
  const rangeN = (a, b) => `${fTn(a)}–<wbr>${fTn(b)}`;
  const showCaf = plan.input.caffeine;
  const showMel = plan.melatonin.length > 0;
  const cols = ['Day', 'Shift', 'Sleep', 'Naps', 'Bright light', 'Avoid light'];
  if (showCaf) cols.push('Last caffeine');
  if (showMel) cols.push('Melatonin');
  const none = '<span class="none" aria-label="none">·</span>';
  const cell = (label, html, cls = '') => {
    const c = [cls, html ? '' : 'empty'].filter(Boolean).join(' ');
    return `<td data-label="${label}"${c ? ` class="${c}"` : ''}>${html || none}</td>`;
  };
  const t = (txt, note) => `<span class="t">${txt}</span>${note ? `<small>${note}</small>` : ''}`;
  const need = plan.input.need;
  let body = '';
  for (const d of plan.days) {
    const b = d.block;
    let shift = '';
    if (b) {
      const chip = `<i class="code-chip c-${b.code}" aria-hidden="true">${b.code}</i>`;
      shift = `<span class="t">${chip}${rangeN(b.start, b.end)}</span><small>${esc(b.code === 'C' ? 'on call, at home' : plan.input.commute ? `leave ${fT(tz, b.leave)}` : SHIFT_NAMES[b.code].toLowerCase())}</small>`;
    }
    const main = d.sleeps.filter((x) => !x.nap).map((x) => {
      const len = (x.end - x.start) / MIN;
      return t(rangeN(x.start, x.end), notes(x.kind !== 'night' && SLEEP_LABEL[x.kind].toLowerCase(), x.lieIn && 'lie-in', len < need - 30 && fDur(len)));
    }).join('');
    const naps = d.sleeps.filter((x) => x.nap).map((x) => t(rangeN(x.start, x.end), x.kind === 'worknap' ? 'on a break' : x.kind === 'catchup' ? 'short' : 'before work')).join('');
    const light = (list, kind) => list.map((w) => t(rangeN(w.start, w.end), kind === 'seek' ? (w.atWork ? 'at work' : w.light === 'dark' ? 'indoor light' : '') : (w.why === 'home' ? 'way home' : ''))).join('');
    const caf = d.caffeine.map((c) => (c.none ? t('none', 'before this sleep') : t(fTn(c.at)))).join('');
    const mel = d.melatonin.map((m) => t(fTn(m.at))).join('');
    const warn = d.flags.some((f) => f.type === 'quick') ? '<small class="warn">quick return</small>' : d.sleptMin < need - 60 ? `<small class="warn">${esc(fDur(d.sleptMin))} sleep</small>` : '';
    body += `<tr class="k-${d.kind}">
      <th scope="row" data-label="Day"><b>${esc(fDiso(d.date))}</b><small>${esc(DAY_KIND[d.kind])}</small>${warn}</th>
      ${cell('Shift', shift, 'c-shift')}
      ${cell('Sleep', main, 'c-sleep')}
      ${cell('Naps', naps, 'c-sleep')}
      ${cell('Bright light', light(d.seek, 'seek'), 'c-seek')}
      ${cell('Avoid light', light(d.avoid, 'avoid'), 'c-avoid')}
      ${showCaf ? cell('Last caffeine', caf) : ''}
      ${showMel ? cell('Melatonin', mel, 'c-mel') : ''}
    </tr>`;
  }
  const key = `<p class="table-key"><b>Bright light:</b> daylight if you can, otherwise the brightest light around you. <b>Avoid light:</b> dim rooms; sunglasses outside if they're safe for you.${showMel ? ' <b>Melatonin</b> is optional; ask your doctor first.' : ''}</p>`;
  return `<div class="table-wrap"><table class="sched sched-shift${print ? ' sched-print' : ''}"><thead><tr>${cols.map((c) => `<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>${key}`;
}

function timelineHTML(plan, { print = false } = {}) {
  const tz = plan.tz;
  const ticks = [0, 3, 6, 9, 12, 15, 18, 21, 24];
  const tickLabel = (h) => (prefs.clock24 ? String(h % 24).padStart(2, '0') : (h % 12 === 0 ? (h % 24 === 0 ? '12a' : '12p') : `${h % 12}${h < 12 ? 'a' : 'p'}`));
  const scale = `<div class="tl-scale"><div></div><div class="tl-ticks">${ticks.map((h) => `<span style="left:${(h / 24) * 100}%">${tickLabel(h)}</span>`).join('')}</div></div>`;
  let html = scale;
  const now = Date.now();
  const listed = new Set();
  plan.days.forEach((d, ri) => {
    const r0 = d.midnight; const r1 = d.nextMidnight;
    const span = r1 - r0;
    const pct = (x) => `${(((Math.min(Math.max(x, r0), r1) - r0) / span) * 100).toFixed(3)}%`;
    const seg = (cls, a, b, tip, k) => (b <= r0 || a >= r1 ? '' : `<span class="tl-seg ${cls}" style="left:${pct(a)};width:calc(${pct(b)} - ${pct(a)})"${tip ? ` data-tip="${esc(tip)}"` : ''}${k ? ` data-k="${k}"` : ''}></span>`);
    const range = (a, b) => `${fT(tz, a)}–${fT(tz, b)}`;
    const items = [];
    const item = (k, t0, sw, label, rng) => {
      if (listed.has(k)) return;
      if (t0 < r0 && ri > 0) return; // listed on the row where it starts
      if (t0 >= r1) return;
      listed.add(k);
      items.push({ k, t: t0, sw, label, range: t0 < r0 ? `until ${rng.split('–').pop()}` : rng });
    };
    let inner = '';
    if (d.sun && d.sun.rise) inner += seg('tl-day', d.sun.rise, d.sun.set, `Daylight ${range(d.sun.rise, d.sun.set)}`);
    else if (d.sun && d.sun.polar === 'day') inner += seg('tl-day', r0, r1, 'Midnight sun: daylight all day');
    for (const b of plan.blocks) {
      if (b.end <= r0 - 0 || b.start >= r1) continue;
      const k = 'w' + b.start;
      if (b.code === 'C') { inner += seg('tl-oncall', b.start, b.end, `On call ${range(b.start, b.end)}`, k); item(k, b.start, 'oncall', 'On call', range(b.start, b.end)); continue; }
      if (b.leave < b.start) inner += seg('tl-commute', b.leave, b.start, `Commute ${range(b.leave, b.start)}`, k);
      inner += seg(`tl-work c-${b.code}`, b.start, b.end, `${SHIFT_NAMES[b.code]} shift ${range(b.start, b.end)}`, k);
      if (b.home > b.end) inner += seg('tl-commute', b.end, b.home, `Commute ${range(b.end, b.home)}`, k);
      item(k, b.start, `work c-${b.code}`, `${SHIFT_NAMES[b.code]} shift`, range(b.start, b.end));
    }
    for (const x of plan.sleeps) {
      if (x.end <= r0 || x.start >= r1) continue;
      const k = 's' + x.start;
      inner += seg(x.nap ? 'tl-sleep tl-nap' : 'tl-sleep', x.start, x.end, `${SLEEP_LABEL[x.kind]} ${range(x.start, x.end)}`, k);
      item(k, x.start, x.nap ? 'nap' : 'sleep', SLEEP_LABEL[x.kind], range(x.start, x.end));
    }
    for (const w of plan.seek) {
      if (w.end <= r0 || w.start >= r1) continue;
      const k = 'l' + w.start;
      inner += seg('tl-seek', w.start, w.end, `Bright light ${range(w.start, w.end)}`, k);
      item(k, w.start, 'seek', 'Bright light', range(w.start, w.end));
    }
    for (const w of plan.avoid) {
      if (w.end <= r0 || w.start >= r1) continue;
      const k = 'a' + w.start;
      inner += seg('tl-avoid', w.start, w.end, `Avoid bright light ${range(w.start, w.end)}`, k);
      item(k, w.start, 'avoid', 'Avoid light', range(w.start, w.end));
    }
    for (const m of plan.melatonin) {
      if (m.at < r0 || m.at >= r1) continue;
      const k = 'm' + m.at;
      inner += `<span class="tl-mel" style="left:${pct(m.at)}" data-tip="${esc(`Melatonin ${fT(tz, m.at)}`)}" data-k="${k}"></span>`;
      item(k, m.at, 'mel', 'Melatonin', fT(tz, m.at));
    }
    for (const c of plan.caffeine) {
      if (c.none || c.at < r0 || c.at >= r1) continue;
      const k = 'c' + c.at;
      inner += `<span class="tl-caf" style="left:${pct(c.at)}" data-tip="${esc(`Last caffeine ${fT(tz, c.at)}`)}" data-k="${k}"></span>`;
      item(k, c.at, 'caf', 'Last caffeine', fT(tz, c.at));
    }
    if (!print && now >= r0 && now < r1) inner += `<span class="tl-now" style="left:${pct(now)}" data-tip="${esc(`Now · ${fT(tz, now)}`)}"></span>`;
    items.sort((a, b) => a.t - b.t);
    const chips = items.map((it) => `<li data-k="${it.k}"><i class="sw sw-${it.sw}" aria-hidden="true"></i><span class="tl-chip-l">${esc(it.label)}</span> <b>${esc(it.range)}</b></li>`).join('');
    const b = d.block;
    html += `<div class="tl-row">
      <div class="tl-label"><span class="tl-date">${esc(fDiso(d.date))}</span><span class="tl-kind">${b ? `<i class="code-chip c-${b.code}" aria-hidden="true">${b.code}</i> ` : ''}${esc(DAY_KIND[d.kind])}</span></div>
      <div class="tl-main">
        <div class="tl-track" aria-hidden="true">${inner}</div>
        ${chips ? `<ul class="tl-chips" aria-label="${esc(`${fDiso(d.date)} times`)}">${chips}</ul>` : ''}
      </div>
    </div>`;
    if (!print && ri > 0 && ri % 7 === 6 && ri < plan.days.length - 1) html += scale;
  });
  return html;
}

// ---- habits ----
function habitsHTML(plan) {
  const items = [
    ['bed', 'Dark, quiet, cool bedroom. Blackout blinds or an eye mask by day.'],
    ['phone', 'Phone on silent. Tell people when you sleep.'],
    ['alarm', 'An alarm for every nap.'],
  ];
  if (plan.input.caffeine) items.push(['coffee', 'Caffeine early in a shift, none in the 6 h before sleep.']);
  if (plan.summary.nights) items.push(['meal', 'Light meals on nights.']);
  if (plan.summary.nights && plan.input.drive) items.push(['car', 'Too sleepy to drive? Nap first or get a lift.']);
  items.push(['water', 'Water through the shift, little alcohol before sleep.']);
  if (plan.seek.some((w) => w.light === 'dark' && !w.atWork)) items.push(['sun', 'Light times in the dark: use the brightest indoor light. Ask your doctor before trying a light box.']);
  return items.map(([ic, t]) => `<li>${icon(ic)}<span>${esc(t)}</span></li>`).join('');
}

// ---- day cards ----
function buildActions(plan, d) {
  const tz = plan.tz;
  const acts = [];
  const push = (t, o) => acts.push({ t, time: fT(tz, t), ...o });
  const inDay = (t) => t >= d.start && t < d.end;
  const drive = plan.input.drive;
  for (const x of plan.sleeps) {
    if (!x.nap && inDay(x.end)) push(x.end, { cls: 'sleep', ic: 'alarm', title: 'Wake up', note: x.kind === 'recovery' ? 'Get up even if you\'re tired: it makes tonight easier.' : x.lieIn ? 'A lie-in before your first night.' : '', key: 'wake' + x.end });
  }
  const b = d.block;
  if (b && inDay(b.start)) {
    if (b.code === 'C') push(b.start, { cls: '', ic: 'phone', title: 'On call', until: fT(tz, b.end), note: 'Usual sleep. Called in? Nap tomorrow.', key: 'oncall' });
    else {
      if (plan.input.commute && b.leave < b.start) {
        const early = plan.flags.find((f) => f.type === 'drowsy-early' && f.block === b);
        push(b.leave, { cls: '', ic: drive ? 'car' : 'walk', title: 'Leave for work', note: early ? '4–6 am: peak drowsy-driving risk.' : '', key: 'leave' });
      }
      push(b.start, { cls: 'work', ic: 'work', title: `${SHIFT_NAMES[b.code]} shift`, until: fT(tz, b.end), note: b.code === 'N' && plan.input.caffeine ? 'Caffeine early on, if you want it.' : '', key: 'shift' });
    }
  }
  for (const w of d.seek) push(w.start, { cls: 'seek', ic: 'sun', title: 'Bright light', until: fT(tz, w.end), note: lightNote(w, tz, 'seek'), why: seekWhy(w), key: 'seek' + w.start });
  for (const w of d.avoid) push(w.start, { cls: 'avoid', ic: 'shades', title: 'Avoid bright light', until: fT(tz, w.end), note: lightNote(w, tz, 'avoid'), why: w.why === 'home' ? 'Morning light on the way home makes day sleep harder.' : 'Bright light now makes it harder to fall asleep early.', key: 'avoid' + w.start });
  for (const c of d.caffeine) push(c.at, { cls: '', ic: 'coffee', title: c.none ? 'No caffeine before this sleep' : 'Last caffeine', note: c.none ? 'Less than 6 hours to go.' : '', key: 'caf' + c.at });
  for (const m of d.melatonin) push(m.at, { cls: 'mel', ic: 'pill', title: 'Melatonin (optional)', note: 'Before day sleep. Ask your doctor first.', why: 'It may add a little day sleep after night shifts, but won\'t make you more alert at work.', key: 'mel' + m.at });
  for (const x of d.sleeps) {
    if (x.nap) {
      const note = x.kind === 'worknap' ? 'On a break, if allowed.' : x.kind === 'catchup' ? 'After a short night. Alarm on.' : 'Before your night shift. Alarm on.';
      push(x.start, { cls: 'sleep', ic: 'nap', title: SLEEP_LABEL[x.kind], until: fT(tz, x.end), note, key: 'nap' + x.start });
    } else {
      const len = (x.end - x.start) / MIN;
      const note = notes(
        { day: 'Dark room, phone on silent.', recovery: 'About 4 h, then up.', comp: 'Later than usual, to stay partly on nights.', adapt: 'Staying on night time.' }[x.kind],
        len < plan.input.need - 30 && `${fDur(len)}, shorter than you need`,
      );
      push(x.start, { cls: 'sleep', ic: 'bed', title: x.kind === 'night' ? 'Bed' : SLEEP_LABEL[x.kind], until: fT(tz, x.end), note, key: 'bed' + x.start });
    }
  }
  if (b && b.code !== 'C' && inDay(b.end) && b.code === 'N') {
    const f = plan.flags.find((x) => x.type === 'drowsy' && x.block === b);
    push(b.end, { cls: '', ic: drive ? 'car' : 'home', title: 'Head home', note: notes(drive && 'Too sleepy to drive? Nap first or get a lift.', f && f.peak && '4–6 am: peak drowsy-driving risk.'), key: 'home' + b.end });
  }
  acts.sort((x, y) => x.t - y.t);
  let tip = '';
  if (d.kind === 'night-first' || d.kind === 'night-single') tip = 'Blackout blinds up and food packed before you go.';
  else if (d.kind === 'between') tip = 'Stick to the night plan today; the next night is easier.';
  else if (d.kind === 'recovery') tip = 'Get outside this afternoon, then bed near your usual time.';
  else if (d.kind === 'early') tip = 'Lay out clothes and breakfast the night before.';
  if (d.flags.some((f) => f.type === 'quick')) tip = 'Quick return: keep the evening simple and get to bed.';
  return { acts, tip };
}

function seekWhy(w) {
  return {
    night: 'Bright light early in a night shift helps you stay alert and shifts your clock toward nights.',
    recovery: 'Daylight now helps you get back onto day time.',
    dayclock: 'Daylight now keeps your body clock on day time between nights.',
    comp: 'Some daylight after waking stops your clock drifting later than you need.',
    early: 'Light soon after waking makes it easier to fall asleep earlier tonight.',
  }[w.why] || '';
}

function actionList(acts, date) {
  const done = store.get(KEY.done, {});
  return `<ul class="actions">${acts.map((a) => {
    const k = `${state.paramsKey}|${date}|${a.key}`;
    const isDone = !!done[k];
    const time = a.until ? `${a.time}<small>to ${a.until}</small>` : a.time;
    return `<li class="act${isDone ? ' done' : ''}">
      <input type="checkbox" class="act-check" data-done-key="${esc(k)}" ${isDone ? 'checked' : ''} aria-label="Mark done: ${esc(a.title)}">
      <span class="act-time">${time}</span>
      <span class="act-icon ${a.cls}">${icon(a.ic)}</span>
      <span class="act-text"><b>${esc(a.title)}</b>${a.note ? `<span class="act-note">${esc(a.note)}</span>` : ''}${a.why ? `<details><summary></summary><p>${esc(a.why)}</p></details>` : ''}</span>
    </li>`;
  }).join('')}</ul>`;
}

function renderDays(plan) {
  const now = Date.now();
  let openIdx = plan.days.findIndex((d) => now >= d.start && now < d.end);
  if (openIdx === -1 && now < plan.days[0].start) openIdx = 0;
  $('#days').innerHTML = plan.days.map((d, i) => {
    const { acts, tip } = buildActions(plan, d);
    const zone = d.block ? `${d.block.code === 'C' ? 'On call' : SHIFT_NAMES[d.block.code]} ${shiftRange(plan.tz, d.block)}` : 'Off';
    const slept = `${icon('moon')}<span>Sleep today: <b>${esc(fDur(d.sleptMin))}</b>${d.sleptMin < plan.input.need - 60 ? ' <span class="warn">short</span>' : ''}</span>`;
    const body = `<p class="day-body-clock">${slept}</p>
      ${acts.length ? actionList(acts, d.date) : '<p class="muted">Normal routine.</p>'}
      ${tip ? `<p class="day-tip">${icon('info')}<span>${esc(tip)}</span></p>` : ''}`;
    return `<details class="card day${d.block && d.block.code === 'N' ? ' night-card' : ''}"${i === openIdx ? ' open' : ''}>
      <summary class="day-head"><span><span class="day-kicker">${esc(DAY_KIND[d.kind])}</span><span class="day-title">${esc(fDiso(d.date))}</span></span><span class="day-zone">${esc(zone)}</span><span class="chev" aria-hidden="true"></span></summary>
      <div class="day-body">${body}</div>
    </details>`;
  }).join('');
  syncExpandLabel();
}

function syncExpandLabel() {
  const cards = $$('#days details.day');
  $('#expand-all').textContent = cards.length && cards.every((d) => d.open) ? 'Collapse all' : 'Expand all';
}

// ---- sleep chart ----
function renderChart(plan) {
  const box = $('#progress-chart');
  const need = plan.input.need / 60;
  $('#progress-sub').textContent = `Sleep and naps, counted on the day you wake. Dashed line: the ${fDur(plan.input.need)} you need.`;
  const data = plan.days.map((d) => ({ d, v: d.sleptMin / 60 }));
  const top = Math.max(need + 1, ...data.map((x) => x.v));
  const W = Math.max(300, Math.round(box.clientWidth || 600)); const H = W < 480 ? 190 : 210; const padL = 30; const padR = 10; const padT = 18; const padB = 30;
  const iw = W - padL - padR; const ih = H - padT - padB;
  const band = iw / data.length;
  const bw = Math.max(4, Math.min(30, band * 0.62));
  const y = (v) => padT + ih - (v / top) * ih;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="group" aria-label="Bar chart of sleep each day. Focus a bar for its value.">`;
  for (const t of [0, 4, 8, 12].filter((x) => x <= top)) svg += `<line class="pc-grid" x1="${padL}" x2="${W - padR}" y1="${y(t)}" y2="${y(t)}"/><text class="pc-axis" x="${padL - 6}" y="${y(t) + 4}" text-anchor="end">${t}</text>`;
  data.forEach(({ d, v }, i) => {
    const x = padL + band * i + (band - bw) / 2;
    const h = Math.max(0, y(0) - y(v));
    const cls = v < need - 1 ? 'short' : v < need - 0.25 ? 'prep' : '';
    const rr = Math.min(4, bw / 2, h);
    const top0 = y(v);
    const path = h > 0.5
      ? `M${x} ${y(0)} V${top0 + rr} Q${x} ${top0} ${x + rr} ${top0} H${x + bw - rr} Q${x + bw} ${top0} ${x + bw} ${top0 + rr} V${y(0)} Z`
      : `M${x} ${y(0) - 1} H${x + bw} V${y(0)} H${x} Z`;
    const tip = `${fDiso(d.date)} · ${DAY_KIND[d.kind]}\n${fDur(d.sleptMin)} of sleep`;
    svg += `<rect class="pc-hit" x="${padL + band * i}" y="${padT}" width="${band}" height="${ih}" data-tip="${esc(tip)}" role="img" aria-label="${esc(tip.replace('\n', ': '))}" tabindex="0"/>`;
    svg += `<path class="pc-bar ${cls}" d="${path}" pointer-events="none"/>`;
    const lbl = d.block && d.block.code !== 'C' ? d.block.code : '';
    if (band >= 14 || i % 2 === 0) svg += `<text class="pc-axis${lbl === 'N' ? ' pc-n' : ''}" x="${x + bw / 2}" y="${H - padB + 16}" text-anchor="middle">${lbl || '·'}</text>`;
  });
  svg += `<line class="pc-target" x1="${padL}" x2="${W - padR}" y1="${y(need)}" y2="${y(need)}"/>`;
  svg += `<text class="pc-target-label" x="${W - padR}" y="${y(need) - 6}" text-anchor="end">need ${fDur(plan.input.need)}</text>`;
  svg += `<text class="pc-axis" x="${padL}" y="${H - 2}">Shift each day (E, D, L, N; · off), ${esc(fDiso(plan.days[0].date))} onward</text>`;
  svg += '</svg>';
  box.innerHTML = svg;
}

// ---- right now ----
function renderNow() {
  const box = $('#now-box');
  const plan = state.plan;
  if (!plan) { box.innerHTML = ''; return; }
  const tz = plan.tz;
  const now = Date.now();
  let status; let next = '';
  const at = (list) => list.find((w) => now >= w.start && now < w.end);
  if (now < plan.rangeStart) {
    const days = Math.max(0, daysBetweenISO(localDateISO(tz, now), plan.days[0].date));
    status = { cls: 'neutral', ic: 'clock', title: days > 0 ? `Your plan starts in ${plural(days, 'day')}` : 'Your plan starts today', sub: `${fDiso(plan.days[0].date)}. Until then, keep your usual routine.` };
  } else if (now >= plan.rangeEnd) {
    status = { cls: 'neutral', ic: 'check', title: 'This plan has ended', sub: 'Edit the start date to plan your next weeks.' };
  } else {
    const sl = at(plan.sleeps);
    const wk = plan.work.find((b) => now >= b.start && now < b.end);
    const cm = plan.work.find((b) => (now >= b.leave && now < b.start) || (now >= b.end && now < b.home));
    const sk = at(plan.seek);
    const av = at(plan.avoid);
    if (sl) status = { cls: 'sleep', ic: sl.nap ? 'nap' : 'moon', title: sl.nap ? 'Nap time' : 'Sleep time', sub: `${SLEEP_LABEL[sl.kind]} until ${fT(tz, sl.end)}.` };
    else if (wk && sk) status = { cls: 'seek', ic: 'sun', title: `At work: get bright light`, sub: `${SHIFT_NAMES[wk.code]} shift until ${fT(tz, wk.end)}. Bright light until ${fT(tz, sk.end)}.` };
    else if (wk) status = { cls: 'neutral', ic: 'work', title: `${SHIFT_NAMES[wk.code]} shift`, sub: `Until ${fT(tz, wk.end)}.` };
    else if (cm && av) status = { cls: 'avoid', ic: 'shades', title: 'Heading home: keep it dim', sub: plan.input.drive ? 'Sunglasses only if safe to drive in. Too sleepy? Pull over and nap.' : 'Sunglasses on, then a dark room.' };
    else if (cm) status = { cls: 'neutral', ic: plan.input.drive ? 'car' : 'walk', title: now < cm.start ? 'Time to head to work' : 'Heading home', sub: now < cm.start ? `${SHIFT_NAMES[cm.code]} shift starts ${fT(tz, cm.start)}.` : 'Get to bed when you\'re in.' };
    else if (sk) status = { cls: 'seek', ic: 'sun', title: 'Get bright light now', sub: `Until ${fT(tz, sk.end)}. ${lightNote(sk, tz, 'seek')}` };
    else if (av) status = { cls: 'avoid', ic: 'shades', title: 'Avoid bright light now', sub: `Until ${fT(tz, av.end)}. ${lightNote(av, tz, 'avoid')}` };
    else status = { cls: 'neutral', ic: 'clock', title: 'Free time', sub: 'Normal light is fine.' };
    const upcoming = [
      ...plan.sleeps.map((x) => [x.start, x.nap ? 'nap' : 'sleep']),
      ...plan.work.map((b) => [b.leave < b.start ? b.leave : b.start, b.leave < b.start ? 'leave for work' : 'shift starts']),
      ...plan.seek.map((w) => [w.start, 'bright light']),
      ...plan.avoid.map((w) => [w.start, 'avoid bright light']),
      ...plan.caffeine.filter((c) => !c.none).map((c) => [c.at, 'last caffeine']),
      ...plan.melatonin.map((m) => [m.at, 'melatonin']),
    ].filter(([t]) => t > now).sort((a, b) => a[0] - b[0]);
    if (upcoming.length) {
      const [t, what] = upcoming[0];
      next = `Next: <b>${what}</b> at ${fT(tz, t)}${localDateISO(tz, t) !== localDateISO(tz, now) ? ` ${fD(tz, t)}` : ''}`;
    }
  }
  box.innerHTML = `<div class="card now">
    <span class="now-badge"><span class="now-pulse"></span>Right now · ${fT(tz, now)}</span>
    <div class="now-main"><span class="now-icon ${status.cls}">${icon(status.ic)}</span><div><div class="now-title">${esc(status.title)}</div><div class="now-sub">${esc(status.sub)}</div></div></div>
    <div class="now-next">${next}</div>
  </div>`;
}

// ---------------------------------------------------------------------------
// Print summary

function fillPrintSheet() {
  const sheet = $('#print-sheet');
  const plan = state.plan;
  document.body.classList.toggle('has-print-sheet', !!plan);
  if (!plan) { sheet.innerHTML = ''; return; }
  const s = plan.summary;
  const view = scheduleView();
  const rules = [];
  const tz = plan.tz;
  for (const r of s.runs.slice(0, 4)) rules.push(`<b>${plural(r.count, 'night')} from ${esc(fDiso(r.first.date))}:</b> ${esc(STRATEGY[r.strategy].toLowerCase())}.`);
  if (s.nights) {
    const shifted = s.runs.filter((r) => r.strategy !== 'day').length;
    const light = !shifted ? '' : shifted === s.runs.length ? 'bright light early in the shift; ' : 'bright light early in the shift on the longer runs; ';
    rules.push(`<b>Nights:</b> nap before the first one; ${light}dim on the way home; dark room for day sleep.`);
  }
  if (plan.input.caffeine) rules.push('<b>Caffeine:</b> early in a shift is fine; none in the 6 h before you sleep.');
  rules.push(`<b>Days off:</b> ${fClock(plan.input.bed)}–${fClock(plan.input.bed + plan.input.need)}, daylight soon after waking.`);
  if (s.quickReturns) rules.push(`<b>Watch out:</b> ${plural(s.quickReturns, 'quick return')} under 11 h.`);
  const legend = view === 'timeline' ? `<ul class="ps-legend">
    <li><i class="sw sw-work"></i>Shift</li><li><i class="sw sw-commute"></i>Commute</li><li><i class="sw sw-sleep"></i>Sleep</li><li><i class="sw sw-nap"></i>Nap</li>
    <li><i class="sw sw-seek"></i>Bright light</li><li><i class="sw sw-avoid"></i>Avoid light</li><li><i class="sw sw-day"></i>Daylight</li></ul>` : '';
  const sched = view === 'timeline' ? `<div class="timeline">${timelineHTML(plan, { print: true })}</div>` : tableHTML(plan, { print: true });
  const url = location.href.split('#')[0];
  sheet.innerHTML = `
    <header class="ps-head">
      <h1>${esc(fDiso(plan.days[0].date))} – ${esc(fDiso(plan.days[plan.days.length - 1].date))}</h1>
      <div class="ps-brand">Shift work sleep plan (beta) · Meridian</div>
    </header>
    <dl class="ps-facts">
      <div><dt>Shifts</dt><dd>${s.shifts} (${s.nights} nights)</dd></div>
      <div><dt>Average sleep</dt><dd>${esc(fDur(s.avgSleepMin))} a day</dd></div>
      <div><dt>Sleep need</dt><dd>${esc(fDur(plan.input.need))}</dd></div>
      <div><dt>Short days</dt><dd>${s.shortDays}</dd></div>
    </dl>
    <ul class="ps-rules">${rules.map((r) => `<li>${r}</li>`).join('')}</ul>
    <section class="ps-leg">${legend}${sched}</section>
    <p class="ps-foot">Times are ${esc(shortName(plan.input.place))} time (${esc(tz)}). Full plan: ${esc(url)}<br>General guidance, not medical advice.</p>`;
}

// ---------------------------------------------------------------------------
// Build / share / export

function paramsString(v) {
  const p = new URLSearchParams();
  for (const [k, val] of Object.entries(v)) if (val !== '' && val != null) p.set(k, val);
  return p.toString();
}

function build({ scroll = true } = {}) {
  showError('');
  const v = readForm();
  const res = toInput(v);
  if (res.errors) {
    if ($('#more-opts [aria-invalid]')) $('#more-opts').open = true;
    showError(res.errors[0]);
    return false;
  }
  let plan;
  try { plan = buildShiftPlan(res.input); } catch (e) { showError(e.message); return false; }
  state.plan = plan;
  const qs = paramsString(v);
  state.paramsKey = hash(qs);
  pruneDone(state.paramsKey);
  store.set(KEY.last, v);
  try { history.replaceState(null, '', `${location.pathname}?${qs}${location.hash}`); } catch { /* file:// etc */ }
  els.results.hidden = false;
  setPlanMode(true);
  renderResults();
  if (scroll) els.results.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return true;
}

function setPlanMode(on) {
  const b = document.body.classList;
  b.toggle('has-plan', on);
  b.remove('editing');
  if (!on) b.remove('show-learn');
  const nav = $('.site-nav a');
  nav.textContent = on ? 'Your plan' : 'Planner';
  nav.setAttribute('href', on ? '#results' : '#planner');
  const skip = $('.skip');
  skip.textContent = on ? 'Skip to your plan' : 'Skip to the planner';
  skip.setAttribute('href', on ? '#results' : '#planner');
}

function revealFor(h) {
  if (!document.body.classList.contains('has-plan') || !h || h.length < 2) return;
  const el = document.getElementById(decodeURIComponent(h.slice(1)));
  if (!el) return;
  if (el.closest('#planner')) document.body.classList.add('editing');
  if (el.closest('#science, #protocol, #faq, #references')) document.body.classList.add('show-learn');
}

function pruneDone(key) {
  const done = store.get(KEY.done, {});
  if (!done || typeof done !== 'object') { store.remove(KEY.done); return; }
  const keys = Object.keys(done);
  const kept = keys.filter((k) => k.startsWith(`${key}|`));
  if (kept.length !== keys.length) store.set(KEY.done, Object.fromEntries(kept.map((k) => [k, done[k]])));
}

async function share() {
  const url = location.href.split('#')[0];
  const title = 'My shift work sleep plan';
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ title, url }); return; } catch { /* cancelled */ }
  }
  try { await navigator.clipboard.writeText(url); toast('Link copied. It opens this exact roster and plan.'); }
  catch { window.prompt('Copy this link:', url); }
}

function downloadIcs() {
  const plan = state.plan;
  downloadText(buildShiftIcs(plan, { fT }), `shift-sleep-plan-${plan.days[0].date}.ics`, 'text/calendar;charset=utf-8');
  toast('Calendar file downloaded. Open it to add reminders.');
}

// ---------------------------------------------------------------------------
// Example, defaults, restore

function defaults() {
  const home = guessHome() || cityById('london-united-kingdom');
  if (home) setPlace(home);
  const t = today(home?.tz);
  els.start.value = t;
  setRadio('weeks', '4');
  applyPreset('4on4off');
  els.anchor.value = t;
  refreshForm();
}

function fillExample() {
  const t = today();
  els.start.value = t;
  applyPreset('panama');
  els.anchor.value = addDaysISO(t, -7); // start mid-cycle, so the plan shows days, then nights
  els.commute.value = '35';
  setRadio('travel', 'd');
  els.nap.checked = true;
  refreshForm();
  build();
}

function resetPlan() {
  state.plan = null;
  store.remove(KEY.last);
  try { history.replaceState(null, '', location.pathname); } catch { /* ignore */ }
  els.form.reset();
  state.overrides = {};
  $$('[aria-invalid]').forEach((e) => e.removeAttribute('aria-invalid'));
  showError('');
  els.results.hidden = true;
  setPlanMode(false);
  $('#now-box').innerHTML = '';
  document.body.classList.remove('has-print-sheet');
  defaults();
}

// A share link opens exactly as sent. A roster saved on this device rolls forward to today once its
// weeks are over (the pattern carries on), so coming back later shows the weeks ahead.
function restore() {
  const params = Object.fromEntries(new URLSearchParams(location.search));
  if (params.p && params.s) {
    try {
      if (!writeForm(params)) throw new Error('unknown place');
      build({ scroll: !location.hash });
    } catch {
      resetPlan();
      showError('This plan link couldn\'t be opened. It may have been cut short, or it names a place this browser doesn\'t recognize. Enter your roster below.');
      toast('That plan link couldn\'t be opened.');
    }
    return;
  }
  const last = store.get(KEY.last);
  if (last && typeof last === 'object' && last.p && last.s) {
    try {
      if (!writeForm(last)) throw new Error('unknown place');
      const t = today();
      if (daysBetweenISO(els.start.value, t) >= planDays() - 1) els.start.value = t;
      refreshForm();
      if (!build({ scroll: false })) resetPlan();
    } catch { resetPlan(); }
    return;
  }
  defaults();
}

// ---------------------------------------------------------------------------
// Init

function init() {
  renderPresets();
  renderBrushes();
  setupTooltip();
  setupHeaderTools({ onClock: () => { refreshForm(); if (state.plan) renderResults(); } });
  setupCombo({
    input: els.placeInput, list: $('#place-list'), idPrefix: 'place',
    getSelected: () => state.place,
    onPick: (p) => { setPlace(p); refreshForm(); },
    onType: () => { state.place = null; },
  });

  els.preset.addEventListener('change', () => { applyPreset(els.preset.value); refreshForm(); });
  document.addEventListener('change', (e) => {
    const r = e.target.closest?.('.brush input');
    if (!r) return;
    state.brush = r.value;
    $$('.brush input').forEach((x) => { x.checked = x.value === state.brush; });
    renderPattern();
    renderRoster();
  });
  $('#pattern-days').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (!b) return;
    setPatternDay(Number(b.dataset.i), state.brush);
    refreshForm();
    $(`#pattern-days button[data-i="${b.dataset.i}"]`)?.focus();
  });
  $('#pat-add').addEventListener('click', () => { state.pattern += 'O'; markCustom(); refreshForm(); });
  $('#pat-remove').addEventListener('click', () => { if (state.pattern.length > 1) { state.pattern = state.pattern.slice(0, -1); markCustom(); refreshForm(); } });
  $('#roster-cal').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-date]');
    if (!b) return;
    tapDay(b.dataset.date);
    $(`#roster-cal button[data-date="${b.dataset.date}"]`)?.focus();
  });
  $('#clear-overrides').addEventListener('click', () => { state.overrides = {}; refreshForm(); toast('One-off changes undone.'); });
  [els.anchor, els.start].forEach((el) => el.addEventListener('change', refreshForm));
  $$('input[name="weeks"]').forEach((r) => r.addEventListener('change', refreshForm));
  els.form.addEventListener('change', updateOptsSummary);
  els.form.addEventListener('submit', (e) => { e.preventDefault(); build(); });
  $('#example-btn').addEventListener('click', fillExample);
  $('#share-btn').addEventListener('click', share);
  $('#ics-btn').addEventListener('click', downloadIcs);
  ['#print-btn', '#print-btn-2'].forEach((id) => $(id).addEventListener('click', () => { fillPrintSheet(); window.print(); }));
  $('#reset-btn').addEventListener('click', () => {
    resetPlan();
    $('#planner').scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast('Cleared. Start a new plan.');
  });
  $('#edit-btn').addEventListener('click', () => {
    document.body.classList.add('editing');
    $('#planner').scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => els.preset.focus({ preventScroll: true }), 400);
  });
  $('#cancel-edit-btn').addEventListener('click', () => {
    showError('');
    const last = store.get(KEY.last);
    if (last) writeForm(last);
    document.body.classList.remove('editing');
    els.results.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href^="#"]');
    if (a) revealFor(a.getAttribute('href'));
  });
  addEventListener('hashchange', () => revealFor(location.hash));
  addEventListener('beforeprint', fillPrintSheet);
  const hl = (k, on) => $$(`#schedule [data-k="${k}"]`).forEach((n) => n.classList.toggle('hl', on));
  $('#schedule').addEventListener('pointerover', (e) => { const n = e.target.closest('[data-k]'); if (n) hl(n.dataset.k, true); });
  $('#schedule').addEventListener('pointerout', (e) => { const n = e.target.closest('[data-k]'); if (n) hl(n.dataset.k, false); });
  $$('input[name="view"]').forEach((r) => r.addEventListener('change', () => {
    store.set(KEY.view, r.value);
    if (state.plan) renderSchedule();
  }));
  $('#expand-all').addEventListener('click', () => {
    const cards = $$('#days details.day');
    const open = !cards.every((d) => d.open);
    cards.forEach((d) => { d.open = open; });
    syncExpandLabel();
  });
  $('#days').addEventListener('toggle', syncExpandLabel, true);
  const more = $('#more-details');
  more.open = store.get(KEY.days, false) === true;
  more.addEventListener('toggle', () => {
    store.set(KEY.days, more.open);
    if (more.open && state.plan) renderChart(state.plan);
  });
  $('#days').addEventListener('change', (e) => {
    const cb = e.target.closest('.act-check');
    if (!cb) return;
    const done = store.get(KEY.done, {});
    if (cb.checked) done[cb.dataset.doneKey] = 1; else delete done[cb.dataset.doneKey];
    store.set(KEY.done, done);
    cb.closest('.act').classList.toggle('done', cb.checked);
  });

  const startHash = location.hash;
  restore();
  revealFor(startHash);
  const target = startHash.length > 1 && document.getElementById(decodeURIComponent(startHash.slice(1)));
  if (target && !target.closest('[hidden]')) target.scrollIntoView({ block: 'start', behavior: 'instant' });
  setInterval(() => { if (state.plan) renderNow(); }, 60000);
  let lastW = innerWidth;
  addEventListener('resize', () => {
    clearTimeout(init.rt);
    init.rt = setTimeout(() => { if (state.plan && Math.abs(innerWidth - lastW) > 40) { lastW = innerWidth; renderChart(state.plan); } }, 200);
  });
  registerServiceWorker('../');
}

init();
