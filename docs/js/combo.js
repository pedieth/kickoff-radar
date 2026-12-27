// Combo tab: today's Daily Combo (published once a day at 09:30 UTC = 13:00 Iran time) and every past combo, graded.
// The daily GitHub Action commits each day to docs/data/combos/; this tab reads those files from GitHub
// (no deploy needed) and only asks the worker when today's file isn't there yet.
import { comboDay, dayLabel, tierResult, TIERS } from './combo-lib.js?v=1';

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
const st = { at: 0, loading: false, index: null, today: null, days: new Map(), open: new Set() };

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
  const status = graded
    ? `<span class="cb-res r-${r}" title="${WORD[r]}">${ICON[r]}</span>`
    : `<span class="cb-ko">${started ? 'Started' : esc(when(l.kickoff))}</span>`;
  return `<li class="cb-leg">
    <div class="cb-l1"><span class="cb-match">${esc(l.homeShort || l.home)} <i>v</i> ${esc(l.awayShort || l.away)}</span>${status}</div>
    <div class="cb-l2"><span class="cb-pick">${esc(l.pick)}</span><span class="cb-odds">${fx(l.odds)}</span></div>
    <div class="cb-l3 muted">${esc(l.league)} · ${esc(when(l.kickoff))}${l.score ? ` · FT ${esc(l.score)}${l.ht ? ` (HT ${esc(l.ht)})` : ''}` : ''}</div>
    <div class="cb-why">${esc(l.reason)}</div>
  </li>`;
}

function tierCard(t, { graded = false, past = false } = {}) {
  const dayWord = past ? 'that day' : 'today';
  const def = TIERS.find((x) => x.id === t.id) || t;
  const res = graded ? (t.result || tierResult(t.legs)) : null;
  const n = t.legs.length;
  return `<section class="cb-tier t-${esc(t.id)}">
    <header class="cb-th">
      <div><h3>${esc(t.name)}</h3><span class="muted small">each leg ${fx(def.lo)}–${fx(def.hi)}</span></div>
      <div class="cb-tot">${n ? `<b>${fx(t.total)}</b><span class="muted small">total odds</span>` : ''}${res ? `<span class="cb-tres r-${res}">${ICON[res]} ${WORD[res]}</span>` : ''}</div>
    </header>
    ${n ? `<ol class="cb-legs">${t.legs.map((l) => legRow(l, graded)).join('')}</ol>` : `<p class="muted small pad">No picks in this range ${dayWord}.</p>`}
    ${n && n < 3 ? `<p class="cb-note muted small">Only ${n} pick${n === 1 ? '' : 's'} ${dayWord}.</p>` : ''}
  </section>`;
}

function recordLine(rec) {
  if (!rec || !rec.legs) return '';
  return `<p class="cb-rec"><b>Last 30 days:</b> ${pct(rec.legRate)} legs hit (${rec.legsWon}/${rec.legs}) · ${pct(rec.comboRate)} combos hit (${rec.combosWon}/${rec.combos})</p>`;
}

function todayHtml() {
  const cd = comboDay(Date.now());
  const d = st.today;
  if (!d) {
    const next = cd.end;
    return `<p class="empty">Today's combo isn't out yet. A new one is published every day at ${esc(hm(next))} your time (13:00 Iran time).</p>`;
  }
  const anyGraded = d.tiers.some((t) => t.legs.some((l) => l.result && l.result !== 'pending'));
  return `<div class="cb-day"><h2 class="cb-h">${esc(d.label || dayLabel(d.date))}</h2><span class="muted small">Next combo ${esc(when(cd.end))}</span></div>
    ${d.tiers.map((t) => tierCard(t, { graded: anyGraded })).join('')}`;
}

function historyHtml() {
  const cur = comboDay(Date.now()).id;
  const days = (st.index?.days || []).filter((d) => d.date !== cur);
  if (!days.length) return '';
  const rows = days.map((d) => {
    const open = st.open.has(d.date);
    const full = st.days.get(d.date);
    const chips = d.tiers.map((t) => `<span class="cb-chip r-${esc(t.result || 'pending')}" title="${esc(t.name)}: ${WORD[t.result || 'pending'] || ''}">${esc(t.name)} ${ICON[t.result] || '·'}</span>`).join('');
    return `<article class="cb-hday${open ? ' open' : ''}" data-date="${esc(d.date)}">
      <button type="button" class="cb-hhead" aria-expanded="${open}"><span class="cb-hdate">${esc(d.label || dayLabel(d.date))}</span><span class="cb-chips">${chips}</span></button>
      <div class="cb-hbody"${open ? '' : ' hidden'}>${open ? (full ? full.tiers.map((t) => tierCard(t, { graded: true, past: true })).join('') : '<p class="muted small pad">Loading…</p>') : ''}</div>
    </article>`;
  }).join('');
  const all = st.index?.record?.all;
  return `<h2 class="cb-h cb-hist-h">History</h2>
    ${all?.legs ? `<p class="muted small">All time: ${pct(all.legRate)} legs hit (${all.legsWon}/${all.legs}) · ${pct(all.comboRate)} combos hit (${all.combosWon}/${all.combos}) over ${all.days} day${all.days === 1 ? '' : 's'}</p>` : ''}
    ${rows}`;
}

function render() {
  const el = ctx.root.querySelector('#combo-list');
  el.innerHTML = `${recordLine(st.index?.record?.last30)}${todayHtml()}${historyHtml()}`;
}

/* ---------- data ---------- */

async function load({ quiet = false } = {}) {
  if (st.loading) return;
  st.loading = true;
  const status = ctx.root.querySelector('#combo-status');
  if (!quiet) status.textContent = 'Loading combo…';
  try {
    const id = comboDay(Date.now()).id;
    const [idx, today] = await Promise.all([getJson(rawUrl('index.json')).catch(() => null), loadToday(id)]);
    if (idx && Array.isArray(idx.days)) st.index = idx;
    st.today = today;
    st.at = Date.now();
    render();
    status.textContent = today ? `${today.tiers.reduce((s, t) => s + t.legs.length, 0)} picks · updated ${hm(Date.now())}` : `updated ${hm(Date.now())}`;
    for (const d of st.open) refreshDay(d);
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
    const head = e.target.closest?.('.cb-hhead');
    if (!head) return;
    const date = head.closest('.cb-hday').dataset.date;
    if (st.open.has(date)) st.open.delete(date); else { st.open.add(date); if (!st.days.has(date)) refreshDay(date); }
    render();
  });
}
