// Combo tab: today's Daily Combo (published once a day at 09:30 UTC) and every past combo, graded.
// The daily GitHub Action commits each day to docs/data/combos/; this tab reads those files from GitHub
// (no deploy needed) and only asks the worker when today's file isn't there yet.
import { comboDay, dayLabel, tierResult, isLive, dayNumber, notPublished, rangeText, expectedLegs } from './combo-lib.js?v=23';
// v7 (2026-12-27): sport mark per pick (football, basketball, tennis)
// v8 (2026-12-27): "Open page" link to the day's crawlable /tips/YYYY-MM-DD page (rich link previews when shared)
// v9 (2026-12-28): the record starts at Day 1 (FIRST_DAY); each day row shows its day number; no days before it
// v10 (2026-12-29): Day 1 moved to 2026-12-29 (strategy changed to 2-leg tiers; 2026-12-28 retired)

export const COMBOS_RAW = 'https://raw.githubusercontent.com/pedieth/kickoff-radar/main/docs/data/combos';
const SITE = 'https://kickoff-radar.pages.dev';
const API = `${SITE}/api`;
/** The day's public tips page (server-rendered, has a share image). */
export const tipsUrl = (date) => `${SITE}/tips/${String(date).replace(/[^0-9-]/g, '')}`;
const STALE_MS = 5 * 60e3;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hm = (ms) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const when = (ms) => (sameDay(ms, Date.now()) ? hm(ms) : `${new Date(ms).toLocaleDateString('en-GB', { weekday: 'short' })} ${hm(ms)}`);
const pct = (x) => (x == null ? '–' : `${Math.round(x * 100)}%`);
const fx = (x) => Number(x).toFixed(2);

let ctx;
const st = { copied: null, at: 0, loading: false, index: null, today: null, learned: null, days: new Map(), open: new Set(), tier: new Map() };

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
  if (!isLive(id)) return null; // before Day 1 there is nothing to show
  try { const d = await getJson(rawUrl(`${id}.json`)); if (d?.date === id) return d; } catch { /* not published yet */ }
  try { const d = await getJson(`${API}/combo`, 25000); if (d?.date === id && Array.isArray(d.tiers)) return d; } catch { /* worker down */ }
  return null;
}

/* ---------- render ---------- */

const WORD = { won: 'Won', lost: 'Lost', void: 'Void', pending: 'Pending' };
const MARK = { won: '✓', lost: '✗', void: '↺', pending: '·' };
const LIVE_MS = 135 * 60e3; // a match counts as live for 2h15m after kickoff
const CHEV = '<svg class="cb-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>';
const byTime = (legs) => [...legs].sort((a, b) => (a.kickoff || 0) - (b.kickoff || 0)); // legs always in kick-off order
const SHARE_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><path d="M16 6l-4-4-4 4"/><path d="M12 2v13"/></svg>';
const COPY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5" /><path d="M5 15V6.5A1.5 1.5 0 0 1 6.5 5H15" /></svg>';
const OK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>';
// "Italian Serie B" -> "Serie B": the country is noise on a phone-width row
const lgName = (s) => String(s || '').replace(/^(English|Italian|Spanish|German|French|Portuguese|Dutch|Scottish|Turkish|Belgian(?= (?!Pro)))\s+/, '');
const tid = (s) => String(s).replace(/[^a-z0-9-]/gi, '');
// tiny sport marks (no emoji: they render differently per phone)
const SPORT_SVG = {
  football: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5l3.6 2.6-1.4 4.2H9.8l-1.4-4.2zM12 7.5V3.2M15.6 10.1l4-1.4M14.2 14.3l2.6 3.6M9.8 14.3l-2.6 3.6M8.4 10.1l-4-1.4"/>',
  basketball: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3v18M5.6 5.6c3.2 3.2 3.2 9.6 0 12.8M18.4 5.6c-3.2 3.2-3.2 9.6 0 12.8"/>',
  tennis: '<circle cx="12" cy="12" r="9"/><path d="M5.2 6.2c3.6 3.2 3.6 8.4 0 11.6M18.8 6.2c-3.6 3.2-3.6 8.4 0 11.6"/>',
};
const SPORT_NAME = { football: 'Football', basketball: 'Basketball', tennis: 'Tennis' };
/** Small sport mark before the league badge; legs without a sport are football. */
export function sportMark(sport) {
  const k = SPORT_SVG[sport] ? sport : 'football';
  return `<svg class="cb-sp sp-${k}" viewBox="0 0 24 24" role="img" aria-label="${SPORT_NAME[k]}"><title>${SPORT_NAME[k]}</title>${SPORT_SVG[k]}</svg>`;
}

/** Status on the right of a leg: graded result, a pulsing Live badge, or the kickoff time. */
function legStatus(l, graded, now = Date.now()) {
  const r = l.result || 'pending';
  if (graded && r !== 'pending') return `<span class="cb-st r-${r}">${MARK[r]} ${WORD[r]}${r === 'void' && l.voidReason ? ` · ${esc(l.voidReason)}` : ''}</span>`;
  if (l.kickoff <= now && now - l.kickoff < LIVE_MS) return '<span class="cb-st r-live"><i></i>Live</span>';
  if (l.kickoff <= now) return '<span class="cb-st">Awaiting</span>';
  return `<span class="cb-ko">${esc(when(l.kickoff))}</span>`;
}

function legRow(l, graded) {
  const r = graded ? (l.result || 'pending') : 'pending';
  const lg = lgName(l.league);
  return `<li class="cb-leg r-${esc(r)}">
    <div class="cb-lmain">
      <span class="cb-meta">${sportMark(l.sport)}${lg ? `<span class="cb-lg">${esc(lg)}</span>` : ''}${l.score ? `<span class="cb-ft">FT ${esc(l.score)}${l.ht ? ` (HT ${esc(l.ht)})` : ''}</span>` : ''}</span>
      <span class="cb-match">${esc(l.homeShort || l.home)} <i>v</i> ${esc(l.awayShort || l.away)}</span>
      <span class="cb-pick">${esc(l.pick)}${l.prob > 0 && l.prob <= 1 ? ` <span class="cb-lp">· ${pct(l.prob)} chance</span>` : ''}</span>
    </div>
    <div class="cb-lside"><span class="cb-odds">${fx(l.odds)}</span>${legStatus(l, graded)}</div>
  </li>`;
}

/** Plain text of one tier, for the copy button. No links, nothing but the picks. */
export function comboText(t, label) {
  const lines = byTime(t.legs).map((l) => `${l.homeShort || l.home} v ${l.awayShort || l.away}: ${l.pick} @ ${fx(l.odds)}`);
  return [`Kickoff Radar ${t.name} combo${label ? `, ${label}` : ''}`, ...lines, `Total odds ${fx(t.total)}`].join('\n');
}

function tierBody(t, date, { graded = false, past = false } = {}) {
  const res = graded ? (t.result || tierResult(t.legs)) : null;
  const n = t.legs.length;
  const rev = (t.revised ? `<p class="cb-rev muted small">${esc(t.revised)}</p>` : '') + (t.relaxed ? `<p class="cb-rev cb-relaxed muted small">${esc(t.relaxed)}</p>` : '');
  if (!n) return `${rev}<p class="cb-none">No picks passed the checks ${past ? 'that day' : 'today'}.</p>`;
  const copied = st.copied === `${date}|${t.id}`;
  const chance = t.prob > 0 && t.prob <= 1 ? `<span class="cb-chance"><small>Chance</small><b>${pct(t.prob)}</b></span>` : '';
  return `<div class="cb-sum">
      <span class="cb-total"><small>Total odds</small><b>${fx(t.total)}</b></span>${chance}
      <a class="cb-page" href="${esc(tipsUrl(date))}" target="_blank" rel="noopener" title="Share this day's combo">${SHARE_ICON}Share</a>

      <button type="button" class="cb-copy${copied ? ' done' : ''}" data-tier="${esc(t.id)}" aria-label="${copied ? 'Copied' : `Copy ${esc(t.name)} picks`}" title="Copy picks">${copied ? OK_ICON : COPY_ICON}</button>
    </div>
    <p class="cb-range"><span>${esc(rangeText(t, fx))}${n < expectedLegs(t) ? ` · only ${n} pick${n === 1 ? '' : 's'}` : ''}</span>${res && res !== 'pending' ? `<span class="cb-tres r-${res}">${MARK[res]} ${WORD[res]}${res === 'won' && t.settled && t.settled !== t.total ? ` @ ${fx(t.settled)}` : ''}</span>` : ''}</p>
    ${rev}<ol class="cb-legs">${byTime(t.legs).map((l) => legRow(l, graded)).join('')}</ol>`;
}

const SETTLED = new Set(['won', 'lost', 'void']);
/** A tier's outcome: its stored result, else what its legs say (null = no picks). */
const tierOutcome = (t) => t?.result || (Array.isArray(t?.legs) ? tierResult(t.legs) : null);
/** What a day card's tier chip shows (2026-12-31 fix): a settled tier shows ✓ / ✗ / ↺ on EVERY card, the newest
 *  one included; an unsettled tier of the current day shows its total odds ('–' when it has no picks). */
export function chipText(t, live) {
  const r = tierOutcome(t) || 'pending';
  if (SETTLED.has(r)) return MARK[r];
  if (live) return t?.legs?.length || t?.total ? fx(t.total) : '–';
  return MARK[r] || '·';
}
/** The "Today" badge (2026-12-31 fix): only on the card whose date is the current combo day (comboDay, 09:30 UTC
 *  to 09:30 UTC), and not once every tier with picks is settled: the day is over then, even before the next one
 *  is published. Never just because it is the newest file. */
export function isTodayCard(date, tiers, now = Date.now()) {
  if (date !== comboDay(now).id) return false;
  const picked = (tiers || []).filter((t) => (t.legs?.length ?? t.legs) > 0 || tierOutcome(t));
  return !(picked.length && picked.every((t) => SETTLED.has(tierOutcome(t))));
}

/** One day: a tappable row; open, it shows four tier tabs and only the chosen tier. */
function dayCard(date, label, current, summaryTiers, full) {
  const open = st.open.has(date);
  const isToday = current && isTodayCard(date, full?.tiers || summaryTiers);
  const chips = summaryTiers.map((t) => {
    const r = tierOutcome(t) || 'pending';
    const v = chipText(t, current);
    return `<span class="cb-chip t-${esc(t.id)} r-${esc(r)}"><span><i></i>${esc(t.name)}</span> <b>${v}</b></span>`;
  }).join('');
  let body = '';
  if (open) {
    if (!full) body = '<p class="cb-none">Loading…</p>';
    else {
      const graded = !isToday || full.tiers.some((t) => t.legs.some((l) => l.result && l.result !== 'pending'));
      const pick = st.tier.get(date);
      const cur = full.tiers.find((t) => t.id === pick) || full.tiers.find((t) => t.legs.length) || full.tiers[0];
      const d = tid(date);
      const tabs = full.tiers.map((t) => {
        const on = t === cur;
        return `<button type="button" role="tab" id="cbt-${d}-${esc(tid(t.id))}" class="cb-tab t-${esc(t.id)}" data-tier="${esc(t.id)}" aria-selected="${on}" aria-controls="cbp-${d}" tabindex="${on ? 0 : -1}">${esc(t.name)}</button>`;
      }).join('');
      body = `<div class="cb-tabs" role="tablist" aria-label="Combo tier">${tabs}</div>${cur ? `<div class="cb-panel t-${esc(cur.id)}" role="tabpanel" id="cbp-${d}" aria-labelledby="cbt-${d}-${esc(tid(cur.id))}">${tierBody(cur, date, { graded, past: !isToday })}</div>` : ''}`;
    }
  }
  return `<article class="cb-hday${open ? ' open' : ''}${isToday ? ' today' : ''}" data-date="${esc(date)}">
    <button type="button" class="cb-hhead" aria-expanded="${open}"><span class="cb-hdate">${isToday ? '<b class="cb-now">Today</b>' : ''}${dayNumber(date) ? `<b class="cb-dn">Day ${dayNumber(date)}</b>` : ''}${esc(label)}</span>${CHEV}<span class="cb-chips">${chips}</span></button>
    ${open ? `<div class="cb-hbody">${body}</div>` : ''}
  </article>`;
}

function recordLine(rec) {
  if (!rec || !rec.legs) return '';
  return `<p class="cb-rec"><b>Last 30 days:</b> ${pct(rec.legRate)} legs hit (${rec.legsWon}/${rec.legs}) · ${pct(rec.comboRate)} combos hit (${rec.combosWon}/${rec.combos})</p>`;
}

const LEARNED_RAW = COMBOS_RAW.replace(/\/combos$/, '/learned.json');
const shortDate = (id) => { const t = Date.parse(`${id}T12:00:00Z`); return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : ''; };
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
  if (!d) {
    const first = !isLive(cd.id);
    const at = notPublished(Date.now()).publishAt;
    const head = first ? 'Day 1 is on the way' : "Today's combo isn't out yet";
    const sub = first ? `The first combo lands ${esc(when(at))} your time.` : `A new one lands every day at ${esc(hm(cd.end))} your time.`;
    return `<div class="cb-empty"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg><b>${head}</b><span>${sub}</span></div>`;
  }
  return dayCard(d.date, d.label || dayLabel(d.date), true, d.tiers, d);
}

function historyHtml() {
  const cur = comboDay(Date.now()).id;
  const days = (st.index?.days || []).filter((d) => d.date !== cur && isLive(d.date));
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
    if (idx && Array.isArray(idx.days)) st.index = { ...idx, days: idx.days.filter((d) => d.date <= id) }; // early-prepared day hidden until its start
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
      const date = tab.closest('.cb-hday').dataset.date;
      st.tier.set(date, tab.dataset.tier);
      render();
      ctx.root.querySelector(`#cbt-${tid(date)}-${tid(tab.dataset.tier)}`)?.focus?.({ preventScroll: true });
      return;
    }
    const sh = e.target.closest?.('.cb-page');
    if (sh && typeof navigator !== 'undefined' && navigator.share) {
      // native share sheet (phones); desktop keeps the plain link, which opens the page
      e.preventDefault();
      navigator.share({ title: 'Kickoff Radar daily combo', url: sh.href }).catch(() => {});
      return;
    }
    const cp = e.target.closest?.('.cb-copy');
    if (cp) { copyTier(cp.closest('.cb-hday').dataset.date, cp.dataset.tier); return; }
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
  // arrow keys move between tier tabs (WAI-ARIA tabs pattern)
  ctx.root.querySelector('#combo-list').addEventListener('keydown', (e) => {
    const tab = e.target.closest?.('.cb-tab');
    if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const tabs = [...tab.parentElement.querySelectorAll('.cb-tab')];
    const i = tabs.indexOf(tab);
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    e.preventDefault();
    const date = tab.closest('.cb-hday').dataset.date;
    st.tier.set(date, tabs[j].dataset.tier);
    render();
    ctx.root.querySelector(`#cbt-${tid(date)}-${tid(tabs[j].dataset.tier)}`)?.focus?.({ preventScroll: true });
  });
}

function dayData(date) { return date === st.today?.date ? st.today : st.days.get(date); }

async function copyTier(date, tier) {
  const d = dayData(date);
  const t = d?.tiers?.find((x) => x.id === tier);
  if (!t) return;
  const text = comboText(t, d.label || dayLabel(d.date));
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); ok = document.execCommand('copy'); ta.remove();
    } catch { ok = false; }
  }
  const status = ctx.root.querySelector('#combo-status');
  if (!ok) { if (status) status.textContent = "Couldn't copy on this device"; return; }
  st.copied = `${date}|${tier}`;
  render();
  if (status) status.textContent = `${t.name} picks copied`;
  setTimeout(() => { if (st.copied === `${date}|${tier}`) { st.copied = null; render(); } }, 1800);
}
