// Daily Combo: gathers the day's data through a small `src` adapter and builds the combo.
// The same code runs in the Pages worker (/api/combo), the daily GitHub Action and, as a last resort, the browser.
//
// src (every method may be missing or throw; the combo is built from whatever answers):
//   scoreboard(dates)   -> ESPN scoreboard events for those YYYYMMDD (US Eastern) dates
//   summary(id)         -> ESPN match summary JSON
//   gamma(pathAndQuery) -> Polymarket gamma JSON
//   footballData()      -> football-data.co.uk fixtures.csv text
//   clubElo(date)       -> ClubElo CSV text for YYYY-MM-DD
//   fpl()               -> slim FPL injuries ({teams, out}, see slimFpl)
//   weather(venues)     -> Map(matchId -> {wind, rain, snow}) for [{id, city, country, kickoff}] (daily Action only)
import { parseEspnEvent, espnDates, splitTitle } from './today-lib.js?v=2';
import {
  TIERS, eligible, comboDay, slimPm, pmOffers, parseCsv, londonToUtc, sharpFromFd,
  findMatch, parseClubElo, analyseMatch, selectCombo,
} from './combo-lib.js?v=4';

export const PM_TYPES = ['moneyline', 'totals', 'first_half_totals', 'both_teams_to_score'];
const PM_PAGES = { moneyline: 3, totals: 5, first_half_totals: 3, both_teams_to_score: 2 };

const settle = async (p) => { try { return await p; } catch { return null; } };

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await settle(fn(items[k])); }
  }));
  return out;
}

/** Open soccer markets of the given types kicking off in [from, to], slimmed. */
export async function fetchPmMarkets(gamma, from, to, types = PM_TYPES) {
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
  const lists = await Promise.all(types.map(async (t) => {
    const out = [];
    for (let p = 0; p < (PM_PAGES[t] || 2); p++) {
      const q = new URLSearchParams({ limit: '100', offset: String(p * 100), sports_market_types: t, tag_id: '100350', closed: 'false', end_date_min: iso(from), end_date_max: iso(to) });
      const d = await settle(gamma(`/markets?${q}`));
      const list = Array.isArray(d) ? d : [];
      out.push(...list.map(slimPm));
      if (list.length < 100) break;
    }
    return out;
  }));
  return lists.flat();
}

/** Group slim Polymarket markets by ESPN match (each event, main or "More Markets", pairs on its own). */
export function pairPm(matches, markets) {
  const byEvent = new Map();
  for (const m of markets) {
    if (!m.eventId) continue;
    if (!byEvent.has(m.eventId)) byEvent.set(m.eventId, []);
    byEvent.get(m.eventId).push(m);
  }
  const out = new Map();
  for (const list of byEvent.values()) {
    const names = splitTitle(list[0].eventTitle);
    if (!names) continue;
    const m = findMatch(matches, names[0], names[1], list[0].kickoff);
    if (!m) continue;
    if (!out.has(m.id)) out.set(m.id, []);
    out.get(m.id).push(...list);
  }
  return out;
}

/** football-data rows -> Map(espnId -> sharp prices). */
export function pairFd(matches, rows) {
  const out = new Map();
  for (const r of rows) {
    if (!r.HomeTeam || !r.AwayTeam) continue;
    const m = findMatch(matches, r.HomeTeam, r.AwayTeam, londonToUtc(r.Date, r.Time));
    if (m && !out.has(m.id)) out.set(m.id, sharpFromFd(r));
  }
  return out;
}

/**
 * Build the combo for the combo day that contains `now` (09:30 UTC to 09:30 UTC), from kickoffs after `now`.
 * Deterministic for the same data: ties break on a hash seeded by the combo day.
 * opts: { now, maxSummaries (40), concurrency (6), learned (loadLearned() result; missing = no adjustment) }
 */
export async function gatherCombo(src, { now = Date.now(), maxSummaries = 40, concurrency = 6, learned = null } = {}) {
  const { id: day, start, picksEnd: end } = comboDay(now);
  const raw = await src.scoreboard(espnDates(now, end));
  const seen = new Set();
  const matches = [];
  for (const e of raw || []) {
    const m = parseEspnEvent(e);
    if (seen.has(m.id) || !eligible(m, now, end)) continue;
    seen.add(m.id);
    matches.push(m);
  }

  const [fdText, pmList, fpl, eloText] = await Promise.all([
    src.footballData ? settle(src.footballData()) : null,
    src.gamma ? settle(fetchPmMarkets(src.gamma, now, end + 3600e3)) : null,
    src.fpl ? settle(src.fpl()) : null,
    src.clubElo ? settle(src.clubElo(day)) : null,
  ]);
  const fd = fdText ? pairFd(matches, parseCsv(fdText)) : new Map();
  const pm = pmList ? pairPm(matches, pmList) : new Map();
  const elo = eloText ? parseClubElo(eloText) : null;

  // summaries only for matches someone prices, biggest competitions first
  const cands = matches
    .map((m) => ({ m, w: (fd.has(m.id) ? 2 : 0) + (pm.has(m.id) ? 1 : 0) + (m.league.top ? 1 : 0) }))
    .filter((x) => x.w > 0)
    .sort((a, b) => b.w - a.w || a.m.league.order - b.m.league.order || a.m.kickoff - b.m.kickoff || (a.m.id < b.m.id ? -1 : 1))
    .slice(0, maxSummaries)
    .map((x) => x.m);
  const sums = await pool(cands, concurrency, (m) => src.summary(m.id));
  const venues = cands.map((m, i) => {
    const ad = sums[i]?.gameInfo?.venue?.address;
    return ad?.city ? { id: m.id, city: ad.city, country: ad.country || '', kickoff: m.kickoff } : null;
  }).filter(Boolean);
  const wx = (src.weather && venues.length ? await settle(src.weather(venues)) : null) || new Map();

  const analyses = cands.map((m, i) => {
    const p = pm.get(m.id);
    return analyseMatch({
      match: m, summary: sums[i], sharp: fd.get(m.id) || null,
      pm: p ? pmOffers(p, m.home.name, m.away.name) : null, fpl, elo, weather: wx.get(m.id) || null, learned,
    });
  }).filter(Boolean);

  const tiers = selectCombo(analyses, { seed: day });
  return {
    v: 1,
    date: day,
    publishedAt: now,
    window: [start, end],
    tiers,
    stats: {
      matches: matches.length, analysed: analyses.length,
      sharp: analyses.filter((a) => a.sharpSrc === 'Betfair Exchange' || a.sharpSrc === 'market average').length,
      polymarket: pm.size, injuries: !!fpl, weather: wx.size, clubElo: !!elo?.length,
      learned: learned?.adj?.size ? learned.version : 0,
      counts: Object.fromEntries(tiers.map((t) => [t.id, t.legs.length])),
    },
  };
}

export { TIERS };
