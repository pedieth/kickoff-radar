// Thin wrappers around Polymarket's public, keyless APIs.

export const GAMMA = 'https://gamma-api.polymarket.com';
export const DATA = 'https://data-api.polymarket.com/v2';

const RELAY = 'https://kickoff-radar.pages.dev/pm';
// small cached lists built by the site's worker, so phones never download Polymarket's full event JSON
export const API = 'https://kickoff-radar.pages.dev/api';
// the relay is only for networks that can't reach polymarket; direct is tried again after this
export const RELAY_COOLDOWN = 5 * 60e3;
let relayUntil = 0;

// same path through the worker when polymarket itself is unreachable
export const relayUrl = (url) => url.replace('https://gamma-api.polymarket.com', `${RELAY}/gamma`).replace('https://data-api.polymarket.com', `${RELAY}/data`);

// every request gets a deadline, so one hung call can never stall the record queue
function fetchT(url, ms = 8000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  return fetch(url, { signal: ac.signal }).finally(() => clearTimeout(t));
}

// a timeout is a slow answer, not a blocked network, so it never moves us to the relay
const isTimeout = (e) => e?.name === 'AbortError' || e?.name === 'TimeoutError';

async function go(url) {
  if (Date.now() >= relayUntil) {
    try { return await fetchT(url); } catch (e) {
      if (isTimeout(e)) throw e;
      relayUntil = Date.now() + RELAY_COOLDOWN; // network or CORS error
    }
  }
  const res = await fetchT(relayUrl(url), 10000);
  // polymarket rate-limits the worker; don't keep sending everything through it
  if (res.status === 429 || res.status >= 500) relayUntil = 0;
  return res;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function getJson(url, { retries = 3 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await go(url);
    if (res.status === 429 && attempt < retries) {
      const wait = Number(res.headers.get('retry-after')) || 2 ** attempt;
      await sleep(wait * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`${res.status} ${url}`);
    return res.json();
  }
}

const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== '')).toString();

/** Gamma /sports — cached for a day, it barely changes. */
export async function fetchSports(storage) {
  const k = 'kr:sports:v1';
  try {
    const c = storage && JSON.parse(storage.getItem(k) || 'null');
    if (c && Date.now() - c.t < 86400e3) return c.d;
  } catch { /* ignore */ }
  const d = await getJson(`${GAMMA}/sports`);
  const slim = d.map((s) => ({ sport: s.sport, tags: s.tags }));
  try { storage && storage.setItem(k, JSON.stringify({ t: Date.now(), d: slim })); } catch { /* full */ }
  return slim;
}

async function pageEvents(params, { pages, limit, stop, markets = false }) {
  const out = [];
  let cursor = '';
  for (let i = 0; i < pages; i++) {
    const d = await getJson(`${GAMMA}/events/keyset?${qs({ tag_slug: 'soccer', closed: 'false', limit, include_markets: markets ? '' : 'false', ...params, after_cursor: cursor })}`);
    const ev = d.events || [];
    out.push(...ev);
    cursor = d.next_cursor;
    if (!cursor || ev.length < limit || (stop && stop(ev))) break;
  }
  return out;
}

/** Busiest open soccer events, highest 24h volume first, without their markets (only slugs are needed). Fallback for /api/slugs. */
export async function fetchSoccerEvents({ pages = 4, limit = 100 } = {}) {
  return pageEvents({ order: 'volume24hr', ascending: 'false' }, {
    pages, limit, stop: (ev) => (Number(ev[ev.length - 1]?.volume24hr) || 0) < 1000,
  });
}

/**
 * Every open soccer event whose end date (kickoff, for games) falls in [fromMs, toMs].
 * No volume cutoff: a quiet 1X2 market still belongs to its match.
 * The window is split into slices paged in parallel, so a busy weekend stays quick.
 */
export async function fetchSoccerEventsInWindow(fromMs, toMs, { slices = 6, pagesPerSlice = 20, limit = 100 } = {}) {
  const step = (toMs - fromMs) / slices;
  const parts = await Promise.all(Array.from({ length: slices }, (_, i) => pageEvents({
    end_date_min: new Date(fromMs + i * step).toISOString(),
    end_date_max: new Date(i === slices - 1 ? toMs : fromMs + (i + 1) * step).toISOString(),
  }, { pages: pagesPerSlice, limit, markets: true })));
  const seen = new Map();
  for (const e of parts.flat()) seen.set(String(e.id), e); // slice edges can overlap
  return [...seen.values()];
}

// data-api sends max-age=300 and CloudFront serves the same URL from cache, so polls change the URL every 30s
export const freshParam = (nowMs = Date.now()) => Math.floor(nowMs / 30000);

/** Recent trades on events (taker side), walking back until `sinceSec` or maxPages. */
export async function fetchEventTrades(eventIds, { sinceSec = 0, maxPages = 3, limit = 1000, minUsd } = {}) {
  const base = { event_id: [].concat(eventIds).join(','), limit, _: freshParam() };
  if (minUsd) Object.assign(base, { filter_type: 'CASH', filter_amount: minUsd });
  const out = [];
  let cursor = '', complete = false;
  for (let i = 0; i < maxPages; i++) {
    const d = await getJson(`${DATA}/trades?${qs({ ...base, cursor })}`);
    const rows = d.data || [];
    out.push(...rows);
    cursor = d.pagination?.next_cursor;
    const oldest = rows.length ? Number(rows[rows.length - 1].timestamp) : 0;
    if (!cursor || !d.pagination?.has_more || oldest < sinceSec) { complete = true; break; }
  }
  return { trades: out, complete };
}

/** Global trade feed with a USD floor. */
export async function fetchBigTrades(minUsd, limit = 500) {
  const d = await getJson(`${DATA}/trades?${qs({ limit, filter_type: 'CASH', filter_amount: minUsd, _: freshParam() })}`);
  return d.data || [];
}

/** Positions that can carry a result: CLOSED (most recent first) and REDEEMABLE (won or lost, not yet redeemed). */
export async function fetchWalletPositions(user, { closedPages = 2 } = {}) {
  const rows = [];
  let truncated = false;
  let cursor = '';
  // REDEEMABLE runs alongside the CLOSED pages instead of after them
  const redeemP = getJson(`${DATA}/positions?${qs({ user, status: 'REDEEMABLE', limit: 1000 })}`);
  redeemP.catch(() => {}); // if a CLOSED page fails first, this rejection is still handled
  for (let i = 0; i < closedPages; i++) {
    const d = await getJson(`${DATA}/positions?${qs({ user, status: 'CLOSED', sort_by: 'TIMESTAMP', limit: 1000, cursor })}`);
    rows.push(...(d.data || []));
    cursor = d.pagination?.next_cursor;
    if (!cursor || !d.pagination?.has_more) { cursor = ''; break; }
    await sleep(250);
  }
  if (cursor) truncated = true;
  const r = await redeemP;
  rows.push(...(r.data || []));
  if (r.pagination?.has_more) truncated = true;
  return { positions: rows, truncated };
}

/* ---------- light lists from the worker (2026-12-05) ---------- */

// a worker call never touches the polymarket relay state; on any failure the caller goes direct
async function apiGet(path, ms = 9000) {
  const res = await fetchT(`${API}${path}`, ms);
  if (!res.ok) throw new Error(`${res.status} ${path}`);
  return res.json();
}

const SLUGS_KEY = 'kr:slugs:v1';
const SLUGS_TTL = 30 * 60e3;

/** League codes + known soccer slugs for the Trades feed: ~10 KB from the worker instead of ~4 MB from gamma. */
export async function fetchSlugs(storage) {
  try {
    const c = storage && JSON.parse(storage.getItem(SLUGS_KEY) || 'null');
    if (c && Date.now() - c.t < SLUGS_TTL && c.leagues?.length) return { leagues: new Set(c.leagues), known: new Set(c.known) };
  } catch { /* ignore */ }
  let d;
  try {
    d = await apiGet('/slugs');
    if (!Array.isArray(d.leagues) || !d.leagues.length || !Array.isArray(d.known)) throw new Error('bad slugs');
  } catch {
    const [sports, events] = await Promise.all([fetchSports(storage), fetchSoccerEvents()]);
    const leagues = new Set();
    for (const s of sports || []) {
      const tags = String(s.tags || '').split(',').map((t) => t.trim());
      if (tags.includes('100350') && s.sport) leagues.add(String(s.sport).toLowerCase());
    }
    d = { leagues: [...leagues], known: events.map((e) => String(e.slug).toLowerCase()) };
  }
  // a failed boot is never cached; only a usable list is stored
  try { storage && storage.setItem(SLUGS_KEY, JSON.stringify({ t: Date.now(), leagues: d.leagues, known: d.known })); } catch { /* full */ }
  return { leagues: new Set(d.leagues), known: new Set(d.known) };
}

// the same slim shapes the worker returns, for when the worker can't be reached
export const slimMarket = (m) => ({
  conditionId: m.conditionId,
  closed: !!m.closed,
  sportsMarketType: m.sportsMarketType,
  groupItemTitle: m.groupItemTitle || '',
  question: m.question || '',
  outcomes: m.outcomes,
  outcomePrices: m.outcomePrices,
  oneDayPriceChange: m.oneDayPriceChange ?? null,
  gameStartTime: m.gameStartTime || null,
});

export const slimEvent = (e, markets = []) => ({
  id: e.id,
  slug: e.slug,
  title: e.title,
  tags: (e.tags || []).map((t) => ({ slug: t.slug })),
  gameId: e.gameId ?? null,
  volume24hr: Number(e.volume24hr) || 0,
  startTime: e.startTime || null,
  endDate: e.endDate || null,
  live: !!e.live,
  ended: !!e.ended,
  score: e.score || '',
  period: e.period || '',
  seriesSlug: e.seriesSlug || '',
  sport: e.sport?.name ? { name: e.sport.name } : null,
  teams: (e.teams || []).map((t) => ({ name: t.name, ordering: t.ordering })),
  markets,
});

const HOUR = 3600e3;
const MAX_EVENT_PAGES = 15;
const MAX_ML_PAGES = 30;

async function eventsPage(from, to, cursor) {
  try {
    return await apiGet(`/events?${qs({ from, to, cursor })}`);
  } catch {
    const d = await getJson(`${GAMMA}/events/keyset?${qs({ tag_slug: 'soccer', closed: 'false', limit: 100, include_markets: 'false', end_date_min: new Date(from).toISOString(), end_date_max: new Date(to).toISOString(), after_cursor: cursor })}`);
    const ev = d.events || [];
    return { events: ev.map((e) => slimEvent(e)), next: ev.length === 100 && d.next_cursor ? d.next_cursor : null };
  }
}

async function moneylinePage(from, to, offset) {
  try {
    return await apiGet(`/moneyline?${qs({ from, to, offset })}`);
  } catch {
    const d = await getJson(`${GAMMA}/markets?${qs({ limit: 100, offset, sports_market_types: 'moneyline', tag_id: '100350', closed: 'false', end_date_min: new Date(from).toISOString(), end_date_max: new Date(to).toISOString() })}`);
    const list = Array.isArray(d) ? d : [];
    return { markets: list.map((m) => ({ eventId: String(m.events?.[0]?.id ?? ''), ...slimMarket(m) })), more: list.length === 100 };
  }
}

/**
 * Every open soccer event whose end date (kickoff, for games) falls in [fromMs, toMs], shaped like gamma events
 * with only their moneyline markets attached. No volume cutoff (B2). The window is widened to whole hours
 * so phones share the worker's cached copy. ~50-100 KB instead of ~7 MB.
 */
export async function fetchGames(fromMs, toMs) {
  const from = Math.floor(fromMs / HOUR) * HOUR;
  const to = Math.ceil(toMs / HOUR) * HOUR;
  const evP = (async () => {
    const out = [];
    let cursor = '';
    for (let i = 0; i < MAX_EVENT_PAGES; i++) {
      const d = await eventsPage(from, to, cursor);
      out.push(...(d.events || []));
      if (!d.next) break;
      cursor = d.next;
    }
    return out;
  })();
  const mlP = (async () => {
    const out = [];
    for (let i = 0; i < MAX_ML_PAGES; i++) {
      const d = await moneylinePage(from, to, i * 100);
      out.push(...(d.markets || []));
      if (!d.more) break;
    }
    return out;
  })();
  mlP.catch(() => {}); // handled below; never an unhandled rejection if events fail first
  const [events, markets] = await Promise.all([evP, mlP]);
  const byEvent = new Map();
  for (const { eventId, ...m } of markets) {
    if (!eventId) continue;
    if (!byEvent.has(eventId)) byEvent.set(eventId, []);
    byEvent.get(eventId).push(m);
  }
  const seen = new Map();
  for (const e of events) seen.set(String(e.id), { ...e, markets: byEvent.get(String(e.id)) || [] });
  return [...seen.values()];
}
