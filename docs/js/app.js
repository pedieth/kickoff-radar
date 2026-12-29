import { fetchSlugs, fetchBigTrades, fetchWalletPositions } from './api.js?v=8';
import {
  isFootballTrade, tradeUsd, walletScore,
  isStrong, fmtUsd, fmtPct, timeAgo, tradeKey,
  castText, composeUrl, eventUrl, RADAR_URL, onceOk,
} from './lib.js?v=6';
import { composeCast } from './miniapp.js?v=3';
import { initCombo, showCombo, hideCombo } from './combo.js?v=19';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const POLL_MS = 30_000;
const SCORE_TTL = 4 * 3600e3;
const MAX_FEED = 150;

const state = {
  leagues: new Set(),
  known: new Set(),
  trades: new Map(),
  scores: new Map(),
  pollTimer: null,
  notified: new Set(),
  firstPoll: true,
};

/* ---------- shared bootstrap ---------- */

// a failed boot (429, timeout) is retried on the next poll instead of being cached
// 2026-12-05: league codes + known slugs come as one small cached list (worker, 30 min localStorage),
// not ~4 MB of gamma events on every open
const boot = onceOk(async () => {
  const { leagues, known } = await fetchSlugs(localStorage);
  state.leagues = leagues;
  state.known = known;
});

/* ---------- Whales ---------- */

function tradeRow(t) {
  const usd = tradeUsd(t);
  const who = t.name && !/^0x[0-9a-f]{40}-/i.test(t.name) ? t.name : (t.pseudonym || `${t.proxy_wallet.slice(0, 6)}…${t.proxy_wallet.slice(-4)}`);
  const sc = cachedScore(t.proxy_wallet);
  const sharp = isStrong(sc);
  const side = t.side === 'SELL' ? 'SELL' : 'BUY';
  return `<li class="trade${sharp ? ' sharp' : ''}" data-wallet="${esc(t.proxy_wallet)}" data-key="${esc(tradeKey(t))}">
    <div class="row1">
      <span class="pick"><span class="side side-${side}">${side}</span><span class="outcome">${esc(t.outcome)}</span><span class="price">${Math.round(Number(t.price) * 100)}¢</span><span class="taker" title="Taker: this order crossed the spread and filled against resting orders, it did not sit in the book as a maker.">taker</span></span>
      <span class="amt">${fmtUsd(usd)}</span>
    </div>
    <div class="row2">
      <a class="title" href="https://polymarket.com/event/${encodeURIComponent(t.event_slug || t.slug)}" target="_blank" rel="noopener">${esc(t.title)}</a>
      <span class="ago" data-ts="${Number(t.timestamp)}">${timeAgo(t.timestamp)}</span>
    </div>
    <div class="who"><a href="https://polymarket.com/profile/${esc(t.proxy_wallet)}" target="_blank" rel="noopener">${esc(who)}</a><span class="rec">${scoreText(sc)}</span>
      <button class="cast" type="button" title="Cast this fill on Farcaster" aria-label="Cast this fill"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7" /><path d="M12 3v12" /><path d="M8 7l4-4 4 4" /></svg></button>
    </div>
  </li>`;
}

function scoreText(sc) {
  if (sc === undefined) return '<span class="chip ghost">loading record</span>';
  if (sc && sc.error) return '<span class="chip ghost">record unavailable</span>';
  if (!sc) return '<span class="chip ghost">no record</span>';
  if (!sc.resolved) return '<span class="chip ghost">new to football</span>';
  const pnlCls = sc.pnl >= 0 ? 'pos' : 'neg';
  return `<span class="chip">${sc.resolved}${sc.truncated ? '+' : ''} bets</span><span class="chip">${fmtPct(sc.winRate)} won</span><span class="chip ${pnlCls}">${fmtUsd(sc.pnl)}</span>${isStrong(sc) ? '<span class="sharp-tag">sharp</span>' : ''}`;
}

function cachedScore(wallet) {
  if (state.scores.has(wallet)) return state.scores.get(wallet);
  try {
    const c = JSON.parse(localStorage.getItem(`kr:score:${wallet}`) || 'null');
    if (c && Date.now() - c.t < SCORE_TTL) { state.scores.set(wallet, c.s); return c.s; }
  } catch { /* ignore */ }
  return undefined;
}

const scoreQueue = [];
const inFlight = new Set();
const SCORE_WORKERS = 4;
const WALLET_DEADLINE = 25_000; // one slow wallet can never hold a worker forever
const ERROR_RETRY = 120_000;
let workers = 0;

// every wallet in the feed gets scored right away, top of the feed first,
// so no row is left on "loading record" waiting to be scrolled into view
function requestScore(wallet, front = false) {
  const c = cachedScore(wallet);
  if (c !== undefined && !(c && c.error && Date.now() - (c.at || 0) > ERROR_RETRY)) return;
  if (inFlight.has(wallet)) return;
  const i = scoreQueue.indexOf(wallet);
  if (i >= 0) { if (!front) return; scoreQueue.splice(i, 1); }
  if (c && c.error) state.scores.delete(wallet);
  if (front) scoreQueue.unshift(wallet); else scoreQueue.push(wallet);
  // bounded: a worker that finds the queue empty exits synchronously, so a while loop here spins forever
  for (let n = SCORE_WORKERS - workers; n > 0; n--) { workers++; runScoreQueue(); }
}

const withDeadline = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

async function runScoreQueue() {
  await null; // never finish in the same tick that started it
  try {
    while (scoreQueue.length) {
      const w = scoreQueue.shift();
      if (inFlight.has(w)) continue;
      const c = state.scores.get(w);
      if (c !== undefined && !(c && c.error)) continue;
      inFlight.add(w);
      let s;
      try {
        const { positions, truncated } = await withDeadline(fetchWalletPositions(w), WALLET_DEADLINE);
        s = { ...walletScore(positions, state.leagues, state.known), truncated };
        try { localStorage.setItem(`kr:score:${w}`, JSON.stringify({ t: Date.now(), s })); } catch { /* full */ }
      } catch {
        s = { error: true, at: Date.now() }; // not stored, retried on a later poll
      }
      state.scores.set(w, s);
      inFlight.delete(w);
      paintScore(w, s);
      await sleep(120);
    }
  } finally {
    workers--;
  }
}

function paintScore(wallet, s) {
  document.querySelectorAll(`.trade[data-wallet="${wallet}"]`).forEach((el) => {
    el.querySelector('.rec').innerHTML = scoreText(s);
    el.classList.toggle('sharp', isStrong(s));
  });
  if (isStrong(s)) maybeNotify(wallet, s);
}

// rows on screen jump to the front of the queue
const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { requestScore(e.target.dataset.wallet, true); io.unobserve(e.target); }
}, { rootMargin: '200px' }) : null;

function observeRows(root) {
  root.querySelectorAll('.trade').forEach((el) => {
    const c = cachedScore(el.dataset.wallet);
    if (c !== undefined && !(c && c.error)) return;
    requestScore(el.dataset.wallet);
    if (io) io.observe(el);
  });
}

async function pollWhales() {
  const min = Number($('#whale-min').value);
  const status = $('#whale-status');
  try {
    await boot();
    const raw = await fetchBigTrades(min, 500);
    let added = 0;
    for (const t of raw) {
      if (tradeUsd(t) < min || !isFootballTrade(t, state.leagues, state.known)) continue;
      const k = tradeKey(t);
      if (!state.trades.has(k)) { state.trades.set(k, t); added++; }
    }
    const list = [...state.trades.values()].sort((a, b) => b.timestamp - a.timestamp).slice(0, MAX_FEED);
    state.trades = new Map(list.map((t) => [tradeKey(t), t]));
    renderWhales(added);
    status.textContent = `${list.length} trades · updated ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`;
  } catch (err) {
    status.textContent = `Feed error (${err.message}), retrying…`;
  }
}

function renderWhales(added) {
  const ul = $('#whales');
  const seen = new Set([...ul.querySelectorAll('.trade')].map((el) => el.dataset.key));
  const list = [...state.trades.values()].sort((a, b) => b.timestamp - a.timestamp);
  ul.innerHTML = list.map(tradeRow).join('') || '<li class="empty">Listening for big football trades…</li>';
  if (!state.firstPoll && added) ul.querySelectorAll('.trade').forEach((el) => { if (!seen.has(el.dataset.key)) el.classList.add('fresh'); });
  state.firstPoll = false;
  observeRows(ul);
  // a sharp wallet already scored and showing up again
  for (const t of list.slice(0, added)) { const s = cachedScore(t.proxy_wallet); if (isStrong(s)) maybeNotify(t.proxy_wallet, s, t); }
}

function maybeNotify(wallet, s, trade) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const t = trade || [...state.trades.values()].find((x) => x.proxy_wallet === wallet);
  if (!t || Date.now() / 1000 - t.timestamp > 300) return;
  const k = tradeKey(t);
  if (state.notified.has(k)) return;
  state.notified.add(k);
  new Notification(`Sharp wallet: ${fmtUsd(tradeUsd(t))} ${t.side} ${t.outcome}`, {
    body: `${t.title}\nFootball: ${s.resolved} bets, ${fmtPct(s.winRate)} won`,
    tag: k,
  });
}

function startPolling() {
  if (state.pollTimer) return;
  pollWhales();
  state.pollTimer = setInterval(() => { if (document.visibilityState === 'visible' || (typeof Notification !== 'undefined' && Notification.permission === 'granted')) pollWhales(); }, POLL_MS);
}

/* ---------- wiring ---------- */

function castTrade(t) {
  const text = castText(t, cachedScore(t.proxy_wallet));
  const embeds = [RADAR_URL, eventUrl(t)];
  composeCast(text, embeds, composeUrl(text, embeds));
  if (window.goatcounter?.count) window.goatcounter.count({ path: 'cast-fill', title: 'Cast this fill', event: true });
}

$('#whales').addEventListener('click', (e) => {
  const btn = e.target.closest('.cast');
  if (!btn) return;
  const t = state.trades.get(btn.closest('.trade').dataset.key);
  if (!t) return;
  castTrade(t);
});

$('#whale-min').addEventListener('change', () => { state.trades.clear(); state.firstPoll = true; pollWhales(); });

/* ---------- tabs: Trades (the live feed, unchanged) and Combo ---------- */

initCombo({ root: $('#view-combo') });

function setTab(name) {
  const combo = name === 'combo';
  document.querySelectorAll('.tabs [role="tab"]').forEach((b) => {
    const on = b.dataset.tab === name;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  });
  $('#view-whales').hidden = combo;
  $('#view-combo').hidden = !combo;
  if (combo) showCombo(); else hideCombo();
  try { localStorage.setItem('kr:tab', name); } catch {}
  if (location.hash !== (combo ? '#combo' : '')) history.replaceState(null, '', combo ? '#combo' : location.pathname + location.search);
}

document.querySelectorAll('.tabs [role="tab"]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
// the Combo tab replaced Today (2026-12-27): old #today links and saved tabs open Combo
let startTab = 'trades';
try { startTab = /^#(combo|today)$/.test(location.hash) ? 'combo' : (localStorage.getItem('kr:tab') || 'trades'); } catch {}
setTab(startTab === 'combo' || startTab === 'today' ? 'combo' : 'trades');

document.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.seg button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
  const sel = $('#whale-min');
  if (sel.value === b.dataset.v) return;
  sel.value = b.dataset.v;
  sel.dispatchEvent(new Event('change'));
}));

const tb = $('#theme');
tb.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('theme', next); } catch {}
});

const nb = $('#notify');
if (!('Notification' in window)) nb.hidden = true;
else {
  const sync = () => {
    const on = Notification.permission === 'granted';
    nb.classList.toggle('on', on);
    nb.title = on ? 'Alerts on for sharp wallets' : Notification.permission === 'denied' ? 'Alerts blocked in this browser' : 'Alert me when a sharp wallet trades';
    nb.disabled = Notification.permission !== 'default';
  };
  sync();
  nb.addEventListener('click', async () => { await Notification.requestPermission(); sync(); });
}

setInterval(() => document.querySelectorAll('[data-ts]').forEach((el) => { el.textContent = timeAgo(el.dataset.ts); }), 10_000);

startPolling();
