// Combo tab: today's Daily Combo (published once a day at 09:30 UTC = 13:00 Iran time) and every past combo, graded.
// The daily GitHub Action commits each day to docs/data/combos/; this tab reads those files from GitHub
// (no deploy needed) and only asks the worker when today's file isn't there yet.
import { comboDay, dayLabel, tierResult, TIERS } from './combo-lib.js?v=4';

export const COMBOS_RAW = 'https://raw.githubusercontent.com/pedieth/kickoff-radar/main/docs/data/combos';
const API = 'https://kickoff-radar.pages.dev/api';
const STALE_MS = 5 * 60e3;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hm = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const when = (ms) => (sameDay(ms, Date.now()) ? hm(ms) : `${new Date(ms).toLocaleDateString([], { weekday: 'short' })} ${hm(ms)}`);
const pct = (x) => (x == null ? '–' : `${Math.round(x * 100)}%`);
const fx = (x) => Number(x).toFixed(2);

let ctx;
const st = { at: 0, loading: false, index: null, today: null, learned: null, days: new Map(), open: new Set(), tier: new Map() };

function fetchT(url, ms = 9000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  return fetch(url, { signal: ac.signal }).finally(() => clearTimeout(t));
}

// raw.githubusercontent caches ~5 min; a 5-min slot in the URL keeps every phone on the same fresh copy
const rawUrl = (f) => `${COMBOS_RAW}/${f}?t=${Math.floor(Date.now() / STALE_MS)}`;

async function getJson(url, ms) {
  const r = await fetchT(url, ms);
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

/** Today's combo: the published file, else the worker's stand-in. Null when neither has one. */
async function loadToday(id) {
  try { const d = await getJson(rawUrl(`${id}.json`)); if (d?.date === id) return d; } catch { /* not published yet */ }
  try { const d = await getJson(`${API}/combo`, 25000); if (d?.date === id && Array.isArray(d.tiers)) return d; } catch { /* worker down */ }
  return null;
}

/* ---------- render ---------- */

const ICON = { won: '✅', lost: '❌', void: '↩️', pending: '⏳' };
const WORD = { won: 'Won', lost: 'Lost', void: 'Void', pending: 'Pending' };

function legRow(l, graded) {
  const r = l.result || 'pending';
  const started = l.kickoff <= Date.now();
  const right = graded && r !== 'pending'
    ? `<span class="cb-res r-${r}" title="${WORD[r]}">${ICON[r]}</span>`
    : `<span class="cb-ko">${started ? 'Live' : esc(when(l.kickoff))}</span>`;
  return `<li class="cb-leg">
    <div class="cb-l1"><span class="cb-match">${esc(l.homeShort || l.home)} <i>v</i> ${esc(l.awayShort || l.away)}</span><span class="cb-odds">${fx(l.odds)}</span></div>
    <div class="cb-l2"><span class="cb-pick">${esc(l.pick)}</span>${right}</div>
    ${l.score ? `<div class="cb-l3 muted">FT ${esc(l.score)}${l.ht ? ` (HT ${esc(l.ht)})` : ''}</div>` : ''}
  </li>`;
}

function tierBody(t, { graded = false, past = false } = {}) {
  const def = TIERS.find((x) => x.id === t.id) || t;
  const res = graded ? (t.result || tierResult(t.legs)) : null;
  const n = t.legs.length;
  if (!n) return `<p class="muted small pad">No picks in this range ${past ? 'that day' : 'today'}.</p>`;
  return `<div class="cb-sum"><span>Total odds <b>${fx(t.total)}</b></span><span class="muted small">each leg ${fx(def.lo)}–${fx(def.hi)}${n < (def.legs || 3) ? ` · only ${n} pick${n === 1 ? '' : 's'}` : ''}</span>${res && res !== 'pending' ? `<span class="cb-tres r-${res}">${ICON[res]} ${WORD[res]}</span>` : ''}</div>
    <ol class="cb-legs">${t.legs.map((l) => legRow(l, graded)).join('')}</ol>`;
}

/** One day: a tappable row; open, it shows four tier tabs and only the chosen tier. */
function dayCard(date, label, isToday, summaryTiers, full) {
  const open = st.open.has(date);
  const chips = summaryTiers.map((t) => {
    const r = t.result || 'pending';
    const v = isToday ? (t.legs?.length ? fx(t.total) : '–') : (ICON[r] || '·');
    return `<span class="cb-chip r-${esc(r)}">${esc(t.name)} ${v}</span>`;
  }).join('');
  let body = '';
  if (open) {
    if (!full) body = '<p class="muted small pad">Loading…</p>';
    else {
      const graded = !isToday || full.tiers.some((t) => t.legs.some((l) => l.result && l.result !== 'pending'));
      const pick = st.tier.get(date);
      const cur = full.tiers.find((t) => t.id === pick) || full.tiers.find((t) => t.legs.length) || full.tiers[0];
      const tabs = full.tiers.map((t) => `<button type="button" role="tab" class="cb-tab t-${esc(t.id)}" data-tier="${esc(t.id)}" aria-selected="${t === cur}">${esc(t.name)}</button>`).join('');
      body = `<div class="cb-tabs" role="tablist">${tabs}</div>${cur ? tierBody(cur, { graded, past: !isToday }) : ''}`;
    }
  }
  return `<article class="cb-hday${open ? ' open' : ''}${isToday ? ' today' : ''}" data-date="${esc(date)}">
    <button type="button" class="cb-hhead" aria-expanded="${open}"><span class="cb-hdate">${isToday ? '<b class="cb-now">Today</b> ' : ''}${esc(label)}</span><span class="cb-arrow">${open ? '▴' : '▾'}</span><span class="cb-chips">${chips}</span></button>
    ${open ? `<div class="cb-hbody">${body}</div>` : ''}
  </article>`;
}

function recordLine(rec) {
  if (!rec || !rec.legs) return '';
  return `<p class="cb-rec"><b>Last 30 days:</b> ${pct(rec.legRate)} legs hit (${rec.legsWon}/${rec.legs}) · ${pct(rec.comboRate)} combos hit (${rec.combosWon}/${rec.combos})</p>`;
}

const LEARNED_RAW = COMBOS_RAW.replace(/\/combos$/, '/learned.json');
const shortDate = (id) => { const t = Date.parse(`${id}T12:00:00Z`); return Number.isFinite(t) ? new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', timeZone: 'UTC' }) : ''; };
const num = (n) => Number(n).toLocaleString('en-US');

/** One quiet line about the weekly learning step, or '' when learned.json is missing or odd. */
export function learnLine(d) {
  if (!d || d.v !== 1) return '';
  if (d.version > 0 && d.results > 0 && d.date) return `<p class="cb-learn muted small">Model learned from ${num(d.results)} results · updated ${esc(shortDate(d.date))}</p>`;
  if (d.checkedResults > 0 && d.checkedAt) return `<p class="cb-learn muted small">Model checked against ${num(d.checkedResults)} results · ${esc(shortDate(d.checkedAt))}</p>`;
  return '';
}

function todayHtml() {
  const cd = comboDay(Date.now());
  const d = st.today;
  if (!d) return `<p class="empty">Today's combo isn't out yet. A new one is published every day at ${esc(hm(cd.end))} your time (13:00 Iran time).</p>`;
  return dayCard(d.date, d.label || dayLabel(d.date), true, d.tiers, d);
}

function historyHtml() {
  const cur = comboDay(Date.now()).id;
  const days = (st.index?.days || []).filter((d) => d.date !== cur);
  if (!days.length) return '';
  const all = st.index?.record?.all;
  return `<h2 class="cb-h cb-hist-h">History</h2>
    ${all?.legs ? `<p class="muted small">All time: ${pct(all.legRate)} legs hit (${all.legsWon}/${all.legs}) · ${pct(all.comboRate)} combos hit (${all.combosWon}/${all.combos}) over ${all.days} day${all.days === 1 ? '' : 's'}</p>` : ''}
    ${days.map((d) => dayCard(d.date, d.label || dayLabel(d.date), false, d.tiers, st.days.get(d.date))).join('')}`;
}

function render() {
  const el = ctx.root.querySelector('#combo-list');
  el.innerHTML = `${recordLine(st.index?.record?.last30)}${learnLine(st.learned)}${todayHtml()}${historyHtml()}`;
}

/* ---------- data ---------- */

async function load({ quiet = false } = {}) {
  if (st.loading) return;
  st.loading = true;
  const status = ctx.root.querySelector('#combo-status');
  if (!quiet) status.textContent = 'Loading combo…';
  try {
    const id = comboDay(Date.now()).id;
    const [idx, today, learned] = await Promise.all([
      getJson(rawUrl('index.json')).catch(() => null), loadToday(id),
      getJson(`${LEARNED_RAW}?t=${Math.floor(Date.now() / STALE_MS)}`, 5000).catch(() => null),
    ]);
    if (idx && Array.isArray(idx.days)) st.index = idx;
    if (learned) st.learned = learned;
    st.today = today;
    st.at = Date.now();
    render();
    status.textContent = today ? `${today.tiers.reduce((s, t) => s + t.legs.length, 0)} picks · updated ${hm(Date.now())}` : `updated ${hm(Date.now())}`;
    for (const d of st.open) if (d !== id) refreshDay(d);
  } catch (e) {
    status.textContent = `Couldn't load the combo (${e.message}), retrying…`;
  } finally { st.loading = false; }
}

async function refreshDay(date) {
  try {
    const d = await getJson(rawUrl(`${date}.json`));
    st.days.set(date, d);
    if (st.open.has(date)) render();
  } catch {
    const body = ctx.root.querySelector(`.cb-hday[data-date="${date}"] .cb-hbody`);
    if (body) body.innerHTML = '<p class="muted small pad">Couldn\'t load this day. Tap again to retry.</p>';
    st.open.delete(date);
  }
}

/* ---------- wiring ---------- */

let timer = null;
export function showCombo() {
  if (!st.at || Date.now() - st.at > STALE_MS || (st.today && comboDay(Date.now()).id !== st.today.date)) load();
  if (!timer) timer = setInterval(() => { if (document.visibilityState === 'visible' && Date.now() - st.at > STALE_MS) load({ quiet: true }); }, 60_000);
}

export function hideCombo() { clearInterval(timer); timer = null; }

export function initCombo(c) {
  ctx = c;
  ctx.root.querySelector('#combo-list').addEventListener('click', (e) => {
    const tab = e.target.closest?.('.cb-tab');
    if (tab) {
      st.tier.set(tab.closest('.cb-hday').dataset.date, tab.dataset.tier);
      render();
      return;
    }
    const head = e.target.closest?.('.cb-hhead');
    if (!head) return;
    const date = head.closest('.cb-hday').dataset.date;
    if (st.open.has(date)) st.open.delete(date);
    else {
      st.open.add(date);
      if (date !== st.today?.date && !st.days.has(date)) refreshDay(date);
    }
    render();
  });
}
