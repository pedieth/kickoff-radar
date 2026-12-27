// Server-side data adapter for the Daily Combo (Pages worker and the daily GitHub Action).
// Plain fetch, no CORS concerns. Browsers use their own adapter in combo.js.
import { slimFpl } from './combo-lib.js?v=2';

export const GAMMA = 'https://gamma-api.polymarket.com';
// site.api first: site.web.api answered 403 to the Pages worker on 2026-12-05
export const ESPN_HOSTS = ['https://site.api.espn.com', 'https://site.web.api.espn.com'];
const ESPN_PATH = '/apis/site/v2/sports/soccer/all';
export const FD_URL = 'https://www.football-data.co.uk/fixtures.csv';
export const FPL_URL = 'https://fantasy.premierleague.com/api/bootstrap-static/';
export const CLUBELO_URL = 'http://api.clubelo.com/';
const UA = 'Mozilla/5.0 (compatible; KickoffRadar/1.0; +https://kickoff-radar.pages.dev)';

async function up(url, { type = 'json', ms = 12000 } = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { headers: { accept: type === 'json' ? 'application/json' : 'text/csv,text/plain,*/*', 'user-agent': UA }, redirect: 'follow', signal: ac.signal });
    if (!r.ok) throw new Error(`upstream ${r.status} ${url}`);
    return type === 'json' ? r.json() : r.text();
  } finally { clearTimeout(t); }
}

async function espn(path) {
  let err;
  for (const h of ESPN_HOSTS) {
    try { return await up(`${h}${ESPN_PATH}${path}`); } catch (e) { err = e; }
  }
  throw err;
}

/** FPL injuries, slimmed (~10 KB instead of ~1.8 MB). */
export const fetchFplSlim = async () => slimFpl(await up(FPL_URL, { ms: 15000 }));

/** The `src` adapter gatherCombo() expects. `fpl` can be swapped for a cached copy. */
export function serverSources({ fpl = fetchFplSlim } = {}) {
  return {
    async scoreboard(dates) {
      const pages = await Promise.allSettled(dates.map((d) => espn(`/scoreboard?dates=${d}&limit=400`)));
      if (pages.every((p) => p.status === 'rejected')) throw pages[0].reason;
      return pages.flatMap((p) => (p.status === 'fulfilled' ? p.value.events || [] : []));
    },
    summary: (id) => espn(`/summary?event=${encodeURIComponent(id)}`),
    gamma: (pq) => up(`${GAMMA}${pq}`),
    footballData: () => up(FD_URL, { type: 'text' }),
    clubElo: (date) => up(`${CLUBELO_URL}${date}`, { type: 'text', ms: 6000 }),
    fpl,
  };
}
