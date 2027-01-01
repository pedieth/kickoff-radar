// Server-side data adapter for the Daily Combo (Pages worker and the daily GitHub Action).
// Plain fetch, no CORS concerns. Browsers use their own adapter in combo.js.
import { slimFpl, wxAt, parseBbsAbsences } from './combo-lib.js?v=22';

export const GAMMA = 'https://gamma-api.polymarket.com';
// site.api first: site.web.api answered 403 to the Pages worker on 2026-12-05
export const ESPN_HOSTS = ['https://site.api.espn.com', 'https://site.web.api.espn.com'];
const ESPN_PATH = '/apis/site/v2/sports/soccer/all';
export const FD_URL = 'https://www.football-data.co.uk/fixtures.csv';
export const FPL_URL = 'https://fantasy.premierleague.com/api/bootstrap-static/';
export const CLUBELO_URL = 'http://api.clubelo.com/';
export const GEO_URL = 'https://geocoding-api.open-meteo.com/v1/search';
export const METEO_URL = 'https://api.open-meteo.com/v1/forecast';
// v18: free public results feed (no key) for matches ESPN doesn't carry; offset 0 = times in UTC
export const LS_URL = 'https://prod-public-api.livescore.com/v1/api/app/date';
export const BBS_URL = 'https://api.bigballsdata.com/v1/injuries';
const UA = 'Mozilla/5.0 (compatible; KickoffRadar/1.0; +https://kickoff-radar.pages.dev)';

async function up(url, { type = 'json', ms = 12000, headers = {} } = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { headers: { accept: type === 'json' ? 'application/json' : 'text/csv,text/plain,*/*', 'user-agent': UA, ...headers }, redirect: 'follow', signal: ac.signal });
    if (!r.ok) throw new Error(`upstream ${r.status} ${url}`);
    return type === 'json' ? r.json() : r.text();
  } finally { clearTimeout(t); }
}

async function espn(path, base = ESPN_PATH) {
  let err;
  for (const h of ESPN_HOSTS) {
    try { return await up(`${h}${base}${path}`); } catch (e) { err = e; }
  }
  throw err;
}

/** ESPN scoreboard events of another sport ('basketball/nba', 'tennis/atp'); no dates = current events. */
export async function espnSport(path, dates) {
  const base = `/apis/site/v2/sports/${path}`;
  if (!dates?.length) return (await espn('/scoreboard', base)).events || [];
  const pages = await Promise.allSettled(dates.map((d) => espn(`/scoreboard?dates=${d}&limit=200`, base)));
  if (pages.every((p) => p.status === 'rejected')) throw pages[0].reason;
  return pages.flatMap((p) => (p.status === 'fulfilled' ? p.value.events || [] : []));
}

/** ESPN summary of another sport's event (NBA grading). */
export const espnSportSummary = (path, id) => espn(`/summary?event=${encodeURIComponent(id)}`, `/apis/site/v2/sports/${path}`);

/** FPL injuries, slimmed (~10 KB instead of ~1.8 MB). */
export const fetchFplSlim = async () => slimFpl(await up(FPL_URL, { ms: 15000 }));

/** Best geocoding hit for a venue city: same country name when one matches, else the most populous. */
export function pickPlace(results, country) {
  const list = (results || []).filter((r) => Number.isFinite(r.latitude) && Number.isFinite(r.longitude));
  const c = String(country || '').toLowerCase();
  return list.find((r) => c && String(r.country || '').toLowerCase() === c) || list[0] || null;
}

/**
 * Kickoff weather per match from Open-Meteo (free, no key): one geocoding call per city (at most 40) and one
 * forecast call for all of them. Anything that fails just leaves that match without weather.
 */
export async function fetchWeather(venues, get = up) {
  const out = new Map();
  const cities = [...new Map(venues.slice(0, 40).map((v) => [`${v.city}|${v.country}`, v])).values()];
  const places = new Map();
  await Promise.all(cities.map(async (v) => {
    try {
      const g = await get(`${GEO_URL}?name=${encodeURIComponent(v.city)}&count=5&language=en&format=json`, { ms: 8000 });
      const p = pickPlace(g?.results, v.country);
      if (p) places.set(`${v.city}|${v.country}`, p);
    } catch { /* no weather for this city */ }
  }));
  const keys = [...places.keys()];
  if (!keys.length) return out;
  const lat = keys.map((k) => places.get(k).latitude.toFixed(3)).join(',');
  const lon = keys.map((k) => places.get(k).longitude.toFixed(3)).join(',');
  const d = await get(`${METEO_URL}?latitude=${lat}&longitude=${lon}&hourly=wind_speed_10m,precipitation,snowfall&timezone=GMT&forecast_days=3`, { ms: 12000 });
  const list = Array.isArray(d) ? d : [d];
  for (const v of venues) {
    const i = keys.indexOf(`${v.city}|${v.country}`);
    const w = i >= 0 ? wxAt(list[i]?.hourly, v.kickoff) : null;
    if (w) out.set(v.id, w);
  }
  return out;
}

/** One football team's absences from BigBallsData (free key, daily Action only). Throws when the source fails. */
export function bbsAbsences(key, get = up) {
  return async (team) => parseBbsAbsences(await get(`${BBS_URL}?sport=football&team=${encodeURIComponent(team)}`, { ms: 8000, headers: { authorization: `Bearer ${key}` } }));
}

/** The `src` adapter gatherCombo() expects. `fpl` can be swapped for a cached copy. */
export function serverSources({ fpl = fetchFplSlim, weather = null, sports = false, absences = null } = {}) {
  return {
    async scoreboard(dates) {
      const pages = await Promise.allSettled(dates.map((d) => espn(`/scoreboard?dates=${d}&limit=400`)));
      if (pages.every((p) => p.status === 'rejected')) throw pages[0].reason;
      return pages.flatMap((p) => (p.status === 'fulfilled' ? p.value.events || [] : []));
    },
    summary: (id) => espn(`/summary?event=${encodeURIComponent(id)}`),
    gamma: (pq) => up(`${GAMMA}${pq}`),
    // grading sources (v18): LiveScore's day of results (cached per run) and one Polymarket event with its markets
    liveScore: (() => {
      const memo = new Map();
      return (sport, d) => {
        const k = `${sport}|${d}`;
        if (!memo.has(k)) memo.set(k, up(`${LS_URL}/${sport}/${d}/0?locale=en&MD=1`).then((j) => (j?.Stages || []).flatMap((st) => (st.Events || []).map((e) => ({ ...e, stage: `${st.Cnm || ''} ${st.Snm || ''}`.trim() })))).catch((e) => { memo.delete(k); throw e; }));
        return memo.get(k);
      };
    })(),
    pmEvent: (id) => up(`${GAMMA}/events/${encodeURIComponent(id)}`),
    // v19: find a match's Polymarket events when the leg carries none (published before v18), and its More Markets
    pmSearch: async (q) => (await up(`${GAMMA}/public-search?q=${encodeURIComponent(q)}&events_status=all&limit_per_type=20`))?.events || [],
    pmEventsBySlug: async (slug) => { const r = await up(`${GAMMA}/events?slug=${encodeURIComponent(slug)}`); return Array.isArray(r) ? r : []; },
    footballData: () => up(FD_URL, { type: 'text' }),
    clubElo: (date) => up(`${CLUBELO_URL}${date}`, { type: 'text', ms: 6000 }),
    fpl,
    ...(weather ? { weather } : {}),
    ...(absences ? { absences } : {}),
    // other sports only in the daily Action (keeps the worker light)
    ...(sports ? {
      sport: espnSport,
      sportSummary: espnSportSummary,
      nbaInjuries: () => espn('/injuries', '/apis/site/v2/sports/basketball/nba'),
    } : {}),
  };
}
