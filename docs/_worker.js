// Cloudflare Pages worker for kickoff-radar.pages.dev.
// Serves the static site, the Farcaster manifest, the Polymarket relay (same allowlist as before)
// and three small cached endpoints so phones never download Polymarket's full event JSON:
//   /api/slugs   league codes + known soccer slugs for the Trades feed (was ~4 MB / 59 MB JSON per open)
//   /api/events     one page of slim soccer events (no markets) for a time window (Today tab)
//   /api/moneyline  one page of slim 1X2 markets for the same window (Today tab)
//   /api/scores  slim ESPN scoreboard for the given dates
//   /api/fpl     Premier League injuries and suspensions from FPL, slimmed (Combo tab)
//   /api/combo   the current Daily Combo: the GitHub Action's published file (Combo tab)
//   /tips/...    crawlable tips pages (today, each dated day, record, guides), /sitemap.xml, /robots.txt:
//                HTML rendered from the published combo files, at most 2 upstream fetches, edge-cached
//   /tips/img/YYYY-MM-DD.png  the Action's daily share image, proxied from GitHub and cached
// Every endpoint is edge-cached; the app falls back to calling Polymarket/ESPN directly if one fails.

import { fetchFplSlim } from './js/combo-sources.js?v=7';
import { comboDay, isLive, notPublished } from './js/combo-lib.js?v=23';
import { DATE_RE, GUIDES, INDEXNOW_KEY, validDate, renderDay, renderNotYet, renderRecord, renderGuide, renderNotFound, renderSitemap, robotsTxt } from './js/tips-pages.js?v=15';

const HOST = 'https://kickoff-radar.pages.dev';
const GAMMA = 'https://gamma-api.polymarket.com';
const DATA = 'https://data-api.polymarket.com';
// server side needs no CORS, so try both ESPN hosts (site.web.api answered 403 to the Pages worker on 2026-12-05)
const ESPN_HOSTS = ['https://site.api.espn.com', 'https://site.web.api.espn.com'];
const ESPN_PATH = '/apis/site/v2/sports/soccer/all';
const UA = 'Mozilla/5.0 (compatible; KickoffRadar/1.0; +https://kickoff-radar.pages.dev)';
const SOCCER_TAG_ID = '100350';
// the daily GitHub Action commits each day's combo and its grading here (scripts/combo-daily.mjs)
const COMBOS_RAW = 'https://raw.githubusercontent.com/pedieth/kickoff-radar/main/docs/data/combos';

const manifest = () => ({
  accountAssociation: {
    header: 'eyJmaWQiOjE2NDQ3LCJ0eXBlIjoiY3VzdG9keSIsImtleSI6IjB4RWJDNTU1MTA4OTdhOTMyQjk1N2U5YzExNjlhQzQwN2FGOTFFNmI0RCJ9',
    payload: 'eyJkb21haW4iOiJraWNrb2ZmLXJhZGFyLnBhZ2VzLmRldiJ9',
    signature: '5gKIz9q3yYBzKGC+wQ10LD/+8U78w6Pe9bOaapdlkLYxE80Y8ewEtEKbChGz7RjdbDf6xHYcoVT2OqyEK4wYKxs=',
  },
  miniapp: {
    version: '1',
    name: 'Kickoff Radar',
    iconUrl: `${HOST}/img/icon.png`,
    homeUrl: `${HOST}/`,
    imageUrl: `${HOST}/img/embed.png`,
    buttonTitle: 'Open Radar',
    splashImageUrl: `${HOST}/img/splash.png`,
    splashBackgroundColor: '#0b0f14',
    subtitle: 'Big football trades, live',
    description: 'Big Polymarket football trades as they happen, plus the football track record of every wallet. Market activity, not betting advice.',
    primaryCategory: 'entertainment',
    tags: ['football', 'soccer', 'polymarket', 'whales'],
    tagline: 'Football whale trades, live',
    heroImageUrl: 'https://iili.io/nyNdcQe.jpg',
    screenshotUrls: ['https://iili.io/nyNdUaR.jpg', 'https://iili.io/nyNdLnn.jpg', 'https://iili.io/nyNdZ6G.jpg'],
    ogTitle: 'Kickoff Radar',
    ogDescription: 'Big Polymarket football trades as they happen, with each wallet track record.',
    ogImageUrl: 'https://iili.io/nyNdcQe.jpg',
  },
});

// the only polymarket endpoints the app calls; anything else is not relayed
const RELAY_PATHS = {
  gamma: new Set(['/sports', '/events/keyset']),
  data: new Set(['/v2/trades', '/v2/positions']),
};

const CORS = { 'access-control-allow-origin': '*' };
const json = (body, maxAge, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...CORS, 'content-type': 'application/json; charset=utf-8', 'cache-control': status === 200 ? `public, max-age=${maxAge}` : 'no-store' },
});

async function upJson(url) {
  const r = await fetch(url, { headers: { accept: 'application/json', 'user-agent': UA } });
  if (!r.ok) throw new Error(`upstream ${r.status}`);
  return r.json();
}

const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== '')).toString();

async function pageEvents(params, maxPages) {
  const out = [];
  let cursor = '';
  for (let i = 0; i < maxPages; i++) {
    const d = await upJson(`${GAMMA}/events/keyset?${qs({ tag_slug: 'soccer', closed: 'false', limit: 100, include_markets: 'false', ...params, after_cursor: cursor })}`);
    const ev = d.events || [];
    out.push(...ev);
    cursor = d.next_cursor;
    if (!cursor || ev.length < 100) break;
    if (params.order === 'volume24hr' && (Number(ev[ev.length - 1]?.volume24hr) || 0) < 1000) break;
  }
  return out;
}

/* ---------- /api/slugs ---------- */

async function buildSlugs() {
  const [sports, events] = await Promise.all([
    upJson(`${GAMMA}/sports`),
    pageEvents({ order: 'volume24hr', ascending: 'false' }, 4),
  ]);
  const leagues = new Set();
  for (const s of sports || []) {
    const tags = String(s.tags || '').split(',').map((t) => t.trim());
    if (tags.includes(SOCCER_TAG_ID) && s.sport) leagues.add(String(s.sport).toLowerCase());
  }
  return { t: Date.now(), leagues: [...leagues], known: [...new Set(events.map((e) => String(e.slug).toLowerCase()))] };
}

/* ---------- /api/events + /api/moneyline ---------- */

const slimMarket = (m) => ({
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

const slimEvent = (e, markets) => ({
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

// one gamma page per request, so a cache miss never parses more than ~1 MB inside the worker
async function buildEventsPage(from, to, cursor) {
  const d = await upJson(`${GAMMA}/events/keyset?${qs({ tag_slug: 'soccer', closed: 'false', limit: 100, include_markets: 'false', end_date_min: new Date(from).toISOString(), end_date_max: new Date(to).toISOString(), after_cursor: cursor })}`);
  const ev = d.events || [];
  return { events: ev.map((e) => slimEvent(e, [])), next: ev.length === 100 && d.next_cursor ? d.next_cursor : null };
}

async function buildMoneylinePage(from, to, offset) {
  const d = await upJson(`${GAMMA}/markets?${qs({ limit: 100, offset, sports_market_types: 'moneyline', tag_id: SOCCER_TAG_ID, closed: 'false', end_date_min: new Date(from).toISOString(), end_date_max: new Date(to).toISOString() })}`);
  const list = Array.isArray(d) ? d : [];
  return { markets: list.map((m) => ({ eventId: String(m.events?.[0]?.id ?? ''), ...slimMarket(m) })), more: list.length === 100 };
}

/* ---------- /api/scores ---------- */

const slimSide = (c) => ({
  homeAway: c.homeAway,
  team: c.team ? { id: c.team.id, displayName: c.team.displayName, name: c.team.name, shortDisplayName: c.team.shortDisplayName, abbreviation: c.team.abbreviation, logo: c.team.logo } : null,
  form: c.form || '',
  records: (c.records || []).slice(0, 1).map((r) => ({ summary: r.summary })),
  score: c.score ?? '',
  winner: !!c.winner,
});

const slimDetail = (d) => ({
  scoringPlay: !!d.scoringPlay,
  redCard: !!d.redCard,
  penaltyKick: !!d.penaltyKick,
  ownGoal: !!d.ownGoal,
  team: d.team ? { id: d.team.id } : null,
  clock: d.clock ? { displayValue: d.clock.displayValue } : null,
  athletesInvolved: (d.athletesInvolved || []).slice(0, 1).map((a) => ({ shortName: a.shortName, displayName: a.displayName })),
});

const slimStatus = (s) => (s ? { displayClock: s.displayClock, type: s.type ? { state: s.type.state, completed: s.type.completed, shortDetail: s.type.shortDetail, detail: s.type.detail, name: s.type.name } : null } : null);

const slimEspn = (e) => {
  const comp = (e.competitions || [])[0] || {};
  return {
    id: e.id,
    uid: e.uid,
    date: e.date,
    season: e.season ? { slug: e.season.slug } : null,
    status: slimStatus(e.status),
    venue: e.venue ? { displayName: e.venue.displayName } : null,
    links: (e.links || []).filter((l) => (l.rel || []).includes('summary')).slice(0, 1).map((l) => ({ rel: l.rel, href: l.href })),
    competitions: [{
      competitors: (comp.competitors || []).map(slimSide),
      details: (comp.details || []).filter((d) => d.scoringPlay || d.redCard).map(slimDetail),
      status: slimStatus(comp.status),
      venue: comp.venue ? { fullName: comp.venue.fullName } : null,
    }],
  };
};

async function buildScores(date) {
  let d, err;
  for (const h of ESPN_HOSTS) {
    try { d = await upJson(`${h}${ESPN_PATH}/scoreboard?dates=${date}&limit=400`); break; } catch (e) { err = e; }
  }
  if (!d) throw err;
  return { t: Date.now(), events: (d.events || []).map(slimEspn) };
}

/* ---------- /api/fpl + /api/combo ---------- */

async function publishedDay(id) {
  if (!isLive(id)) return null; // the retired trial day (and anything before Day 1) is never served
  try {
    const r = await fetch(`${COMBOS_RAW}/${id}.json`, { headers: { accept: 'application/json', 'user-agent': UA }, cf: { cacheTtl: 300 } });
    if (!r.ok) return null;
    const d = await r.json();
    return d?.date === id && Array.isArray(d.tiers) ? d : null;
  } catch { return null; }
}

// The combo is published once a day by the GitHub Action and never recomputed here (keeps the worker light).
// Before the Action's file lands this answers 200 with no tiers, so the app shows its "on the way" state.
async function buildCombo(now = Date.now()) {
  const day = await publishedDay(comboDay(now).id);
  return day ? { ...day, published: true } : notPublished(now);
}

/* ---------- /tips pages, sitemap, robots, share image ---------- */

async function publishedIndex() {
  try {
    const r = await fetch(`${COMBOS_RAW}/index.json`, { headers: { accept: 'application/json', 'user-agent': UA }, cf: { cacheTtl: 300 } });
    if (!r.ok) return null;
    const d = await r.json();
    // a stale copy may still list days before Day 1; they are never shown
    // a day prepared early (before its 09:30 UTC start) stays hidden until then
    const today = comboDay(Date.now()).id;
    return d && Array.isArray(d.days) ? { ...d, days: d.days.filter((x) => isLive(x?.date) && x.date <= today) } : null;
  } catch { return null; }
}

const TYPES = { html: 'text/html; charset=utf-8', xml: 'application/xml; charset=utf-8', txt: 'text/plain; charset=utf-8' };
const page = (body, status, maxAge, type = 'html') => new Response(body, {
  status,
  headers: { 'content-type': TYPES[type], 'cache-control': `public, max-age=${maxAge}`, 'x-content-type-options': 'nosniff' },
});

// Caches the rendered page (200 and 404 alike) under `key`; build() returns { body, status?, maxAge?, type? }.
async function cachedPage(req, ctx, key, maxAge, build) {
  const cache = caches.default;
  const k = new Request(new URL(key, req.url).toString());
  const hit = await cache.match(k);
  if (hit) return hit;
  let r;
  try { r = await build(); } catch { return page('<!doctype html><title>Try again soon</title><p>Tips are briefly unavailable. <a href="/">Open the app</a>.</p>', 503, 0); }
  const res = page(r.body, r.status || 200, r.maxAge ?? maxAge, r.type);
  if ((r.maxAge ?? maxAge) > 0) ctx.waitUntil(cache.put(k, res.clone()));
  return res;
}

const TEN_MIN = 600e3;

async function shareImage(req, env, ctx, id) {
  const cache = caches.default;
  const k = new Request(new URL(`/__c/tipsimg/v6/${id}/${Math.floor(Date.now() / HOUR)}`, req.url).toString());
  const hit = await cache.match(k);
  if (hit) return hit;
  try {
    const r = await fetch(`${COMBOS_RAW}/${id}.png?c=5`, { headers: { 'user-agent': UA }, cf: { cacheTtl: 3600 } });
    if (r.ok) {
      const res = new Response(r.body, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=3600' } });
      ctx.waitUntil(cache.put(k, res.clone()));
      return res;
    }
  } catch { /* fall back below */ }
  // no image for that day (older days, or the Action's image step skipped): the site's default card
  const fb = await env.ASSETS.fetch(new Request(new URL('/img/embed.png', req.url)));
  return new Response(fb.body, { status: fb.status, headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=600' } });
}

async function tipsRoute(req, env, ctx, p) {
  const now = Date.now();
  const slot = Math.floor(now / TEN_MIN);
  const todayId = comboDay(now).id;
  if (p === '/tips' || p === '/tips/') return Response.redirect(new URL('/tips/today', req.url).toString(), 301);
  const img = p.match(/^\/tips\/img\/(\d{4}-\d{2}-\d{2})\.png$/);
  if (img) return validDate(img[1]) && isLive(img[1]) ? shareImage(req, env, ctx, img[1]) : page(renderNotFound(), 404, 300);
  if (p === '/tips/today') {
    return cachedPage(req, ctx, `/__c/tips/v10/today/${todayId}/${slot}`, 600, async () => {
      const [day, index] = await Promise.all([publishedDay(todayId), publishedIndex()]);
      return day ? { body: renderDay(day, index, { now, today: true }) } : { body: renderNotYet(index, now), maxAge: 120 };
    });
  }
  if (p === '/tips/record') {
    return cachedPage(req, ctx, `/__c/tips/v10/record/${slot}`, 600, async () => ({ body: renderRecord(await publishedIndex(), now) }));
  }
  const slug = p.slice('/tips/'.length);
  if (DATE_RE.test(slug)) {
    if (!validDate(slug) || slug > todayId || !isLive(slug)) return page(renderNotFound(), 404, 3600);
    // a recent day still gets graded (03:00 UTC run); older days never change
    const recent = Date.parse(`${todayId}T00:00:00Z`) - Date.parse(`${slug}T00:00:00Z`) <= 3 * 86400e3;
    const maxAge = recent ? 600 : 21600;
    return cachedPage(req, ctx, `/__c/tips/v10/day/${slug}/${recent ? slot : 'final'}`, maxAge, async () => {
      const [day, index] = await Promise.all([publishedDay(slug), publishedIndex()]);
      if (day) return { body: renderDay(day, index, { now }) };
      // listed in the index (or the index itself failed) but the file didn't load: upstream hiccup, not a 404
      if (!index || index.days.some((d) => d.date === slug)) throw new Error('upstream');
      return { body: renderNotFound(), status: 404, maxAge: 300 };
    });
  }
  if (GUIDES.some((g) => g.slug === slug)) {
    return cachedPage(req, ctx, `/__c/tips/v10/g/${slug}/${todayId}/${slot}`, 600, async () => ({ body: renderGuide(slug, await publishedDay(todayId), now) }));
  }
  return page(renderNotFound(), 404, 300);
}

/* ---------- edge cache ---------- */

async function cached(req, ctx, key, maxAge, build) {
  const cache = caches.default;
  const k = new Request(new URL(key, req.url).toString());
  const hit = await cache.match(k);
  if (hit) return hit;
  let body;
  try { body = await build(); } catch (e) { return json({ error: String(e.message || e) }, 0, 502); }
  const res = json(body, maxAge);
  ctx.waitUntil(cache.put(k, res.clone()));
  return res;
}

const HOUR = 3600e3;

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname;

    if (p === '/.well-known/farcaster.json') {
      return Response.json(manifest(), { headers: { ...CORS, 'cache-control': 'max-age=300' } });
    }

    if (p.startsWith('/api/')) {
      if (req.method !== 'GET') return new Response('method not allowed', { status: 405, headers: CORS });
      if (p === '/api/slugs') return cached(req, ctx, '/__c/slugs/v1', 900, buildSlugs);
      if (p === '/api/events' || p === '/api/moneyline') {
        const from = Number(url.searchParams.get('from')), to = Number(url.searchParams.get('to'));
        // whole hours only, so every phone in a timezone shares one cached copy
        if (!Number.isFinite(from) || !Number.isFinite(to) || from % HOUR || to % HOUR || to <= from || to - from > 40 * HOUR || Math.abs(from - Date.now()) > 72 * HOUR) {
          return json({ error: 'bad window' }, 0, 400);
        }
        if (p === '/api/events') {
          const cursor = url.searchParams.get('cursor') || '';
          if (cursor.length > 200) return json({ error: 'bad cursor' }, 0, 400);
          return cached(req, ctx, `/__c/events/v1/${from}/${to}/${encodeURIComponent(cursor)}`, 90, () => buildEventsPage(from, to, cursor));
        }
        const offset = Number(url.searchParams.get('offset') || 0);
        if (!Number.isInteger(offset) || offset < 0 || offset % 100 || offset > 3000) return json({ error: 'bad offset' }, 0, 400);
        return cached(req, ctx, `/__c/ml/v1/${from}/${to}/${offset}`, 90, () => buildMoneylinePage(from, to, offset));
      }
      if (p === '/api/fpl') return cached(req, ctx, '/__c/fpl/v1', 3600, fetchFplSlim);
      if (p === '/api/combo') {
        // re-checked every 10 min, so the Action's file replaces a stand-in build soon after it lands
        const slot = Math.floor(Date.now() / 600e3);
        return cached(req, ctx, `/__c/combo/v5/${comboDay(Date.now()).id}/${slot}`, 600, () => buildCombo());
      }
      if (p === '/api/scores') {
        const date = url.searchParams.get('date') || '';
        if (!/^\d{8}$/.test(date)) return json({ error: 'bad date' }, 0, 400);
        return cached(req, ctx, `/__c/scores/v1/${date}`, 30, () => buildScores(date));
      }
      return new Response('not found', { status: 404, headers: CORS });
    }

    if (p === '/robots.txt' || p === '/sitemap.xml' || p === `/${INDEXNOW_KEY}.txt` || p === '/tips' || p.startsWith('/tips/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('method not allowed', { status: 405 });
      if (p === '/robots.txt') return page(robotsTxt(), 200, 86400, 'txt');
      if (p === `/${INDEXNOW_KEY}.txt`) return page(INDEXNOW_KEY, 200, 86400, 'txt');
      if (p === '/sitemap.xml') {
        return cachedPage(req, ctx, `/__c/sitemap/v3/${Math.floor(Date.now() / 3600e3)}`, 3600, async () => ({ body: renderSitemap(await publishedIndex()), type: 'xml' }));
      }
      return tipsRoute(req, env, ctx, p);
    }

    // polymarket api relay, for networks that block polymarket directly
    const pm = p.match(/^\/pm\/(gamma|data)(\/.*)$/);
    if (pm) {
      if (req.method !== 'GET') return new Response('method not allowed', { status: 405 });
      if (!RELAY_PATHS[pm[1]].has(pm[2])) return new Response('not found', { status: 404, headers: CORS });
      const base = pm[1] === 'gamma' ? GAMMA : DATA;
      const up = await fetch(base + pm[2] + url.search, { headers: { accept: 'application/json' }, cf: { cacheTtl: 5 } });
      const out = new Response(up.body, { status: up.status, headers: { 'content-type': up.headers.get('content-type') || 'application/json', ...CORS, 'cache-control': 'no-store' } });
      const ra = up.headers.get('retry-after');
      if (ra) { out.headers.set('retry-after', ra); out.headers.set('access-control-expose-headers', 'retry-after'); }
      return out;
    }

    return env.ASSETS.fetch(req);
  },
};
