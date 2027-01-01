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
//   sport(path, dates)  -> ESPN scoreboard events of another sport, e.g. 'basketball/nba' (daily Action only;
//                          dates omitted = the current tournaments, used for tennis)
//   nbaInjuries()       -> ESPN NBA injuries JSON (daily Action only)
//   absences(team)      -> parseBbsAbsences() result for one football team, BigBallsData (daily Action only, needs a key)
import { parseEspnEvent, espnDates, splitTitle } from './today-lib.js?v=2';
import {
  TIERS, eligible, comboDay, slimPm, pmOffers, parseCsv, londonToUtc, sharpFromFd,
  findMatch, parseClubElo, analyseMatch, selectCombo, ABSENCE_LEAGUES, absenceFactors, inLegBand, MIN_EV, sportLegOk, isReliable,
  finalScore, h2EventIds, halfSplit, comboFormat, lsFinal,
} from './combo-lib.js?v=23';
import { ESPN_LEAGUES, PM_TAGS, parseNbaEvent, parseTennis, pmPairs, pmHomeProb, nbaSim, sameplayer, analyseOther, nbaDoubt } from './combo-sports.js?v=7';

export const PM_TYPES = ['moneyline', 'totals', 'first_half_totals', 'both_teams_to_score', 'spreads', 'second_half_totals'];
const PM_PAGES = { moneyline: 3, totals: 5, first_half_totals: 3, both_teams_to_score: 2, spreads: 5, second_half_totals: 3 };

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

/** Open moneyline markets of one Polymarket sport tag kicking off in [from, to], slimmed. */
export async function fetchPmSport(gamma, tag, from, to) {
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
  const out = [];
  for (let p = 0; p < 3; p++) {
    const q = new URLSearchParams({ limit: '100', offset: String(p * 100), sports_market_types: 'moneyline', tag_id: tag, closed: 'false', end_date_min: iso(from), end_date_max: iso(to) });
    const d = await settle(gamma(`/markets?${q}`));
    const list = Array.isArray(d) ? d : [];
    out.push(...list.map(slimPm));
    if (list.length < 100) break;
  }
  return out;
}

/** Players out per NBA team from ESPN injuries JSON: Map(team display name -> count with status Out). */
export function nbaOut(d) {
  const m = new Map();
  for (const t of d?.injuries || []) m.set(t.displayName, (t.injuries || []).filter((i) => /^out$/i.test(i.status || '')).length);
  return m;
}

/** Every player on the ESPN NBA injury list, any status: Map(team display name -> Set(player names)). */
export function nbaInjured(d) {
  const m = new Map();
  for (const t of d?.injuries || []) m.set(t.displayName, new Set((t.injuries || []).map((i) => i.athlete?.displayName).filter(Boolean)));
  return m;
}

/**
 * NBA and tennis analyses for [now, end]: ESPN schedule (and DraftKings moneyline for NBA), Polymarket moneyline
 * mids, info-only factors (NBA injuries and back-to-backs, tennis matches this week). Missing sources are skipped.
 */
export async function gatherOther(src, { now, end, learned = null, universe = 'polymarket' }) {
  if (!src.sport) return [];
  const out = [];
  const pmBy = {};
  await Promise.all(Object.entries(PM_TAGS).map(async ([k, tag]) => { pmBy[k] = src.gamma ? pmPairs(await settle(fetchPmSport(src.gamma, tag, now, end + 6 * 3600e3)) || []) : []; }));
  for (const L of ESPN_LEAGUES) {
    if (L.sport === 'basketball') {
      const events = await settle(src.sport(L.path, espnDates(now - 36 * 3600e3, end))) || [];
      const games = events.map(parseNbaEvent).filter(Boolean);
      const injRaw = src.nbaInjuries ? await settle(src.nbaInjuries()) : null;
      const inj = injRaw ? nbaOut(injRaw) : new Map();
      const injNames = Array.isArray(injRaw?.injuries) ? nbaInjured(injRaw) : null; // null = unknown: every game is in doubt
      const seen = new Set();
      for (const g of games) {
        if (seen.has(g.id) || !eligible(g, now, end)) continue;
        seen.add(g.id);
        const pmH = pmHomeProb(pmBy.NBA, g, nbaSim);
        // v18: only games Polymarket lists (when its NBA list answered; if Polymarket is down DraftKings still prices)
        if (universe === 'polymarket' && pmBy.NBA?.length && pmH == null) continue;
        const played = (team) => (games.some((x) => x.id !== g.id && (x.home.id === team.id || x.away.id === team.id) && x.kickoff < g.kickoff - 12 * 3600e3 && x.kickoff > g.kickoff - 36 * 3600e3) ? 1 : 0);
        const a = analyseOther({
          match: g, pmHome: pmH, learned,
          injuries: inj.size ? { home: inj.get(g.home.name) || 0, away: inj.get(g.away.name) || 0 } : null,
          b2b: { home: played(g.home), away: played(g.away) },
          doubt: nbaDoubt(g, injNames),
        });
        if (a) out.push(a);
      }
    } else {
      const events = await settle(src.sport(L.path)) || [];
      const T = parseTennis(events, L.path, now);
      const pairs = pmBy[L.name] || [];
      for (const mt of T.matches) {
        if (!eligible(mt, now, end)) continue;
        const pmHome = pmHomeProb(pairs, mt, sameplayer);
        if (pmHome == null) continue; // tennis is priced by Polymarket only
        const ld = (n) => [...T.load].filter(([k]) => sameplayer(k, n)).reduce((s, [, v]) => s + v, 0);
        const a = analyseOther({ match: mt, pmHome, learned, flagged: T.flagged, load: { home: ld(mt.home.name), away: ld(mt.away.name) } });
        if (a) out.push(a);
      }
    }
  }
  return out;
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

const PM_STRIP = /\b(FC|CF|SC|AFC|FK|SK|CD|AC|SV|BK|IF|FF|CA|CR|SE|EC|AS|US|SS|SSD|SSC|Calcio|Club|de|da)\b\.?/gi;
/** Short display name of a Polymarket team ("Maccabi Tel Aviv FC" -> "Maccabi Tel Aviv"). */
export const pmShort = (n) => String(n || '').replace(PM_STRIP, '').replace(/\s{2,}/g, ' ').trim() || String(n || '');
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * v18: every soccer match Polymarket lists, from slim markets (main event and its "More Markets" event merged by
 * team names and kick-off). Each fixture: { id ('pm-<main event id>'), pmEvents, home, away, kickoff, league, markets },
 * shaped like an ESPN match (state 'pre') so the combo code can use it. Friendlies are fixtures like any other.
 */
export function pmFixtures(markets) {
  const by = new Map();
  for (const m of markets || []) {
    if (!m.eventId || !Number.isFinite(m.kickoff)) continue;
    const names = splitTitle(m.eventTitle);
    if (!names) continue;
    const k = `${names[0].toLowerCase()}|${names[1].toLowerCase()}|${Math.round(m.kickoff / 60e3)}`;
    if (!by.has(k)) by.set(k, { names, kickoff: m.kickoff, events: new Map(), markets: [], league: '' });
    const f = by.get(k);
    f.events.set(m.eventId, /more markets/i.test(m.eventTitle));
    f.markets.push(m);
    if (!f.league && m.league) f.league = m.league;
  }
  const out = [];
  for (const f of by.values()) {
    const ids = [...f.events.entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1)).map(([id]) => id);
    const name = f.league || 'Polymarket soccer';
    const team = (n) => ({ id: '', name: n, short: pmShort(n), abbr: '', logo: '' });
    out.push({
      id: `pm-${ids[0]}`, source: 'polymarket', pmEvents: ids,
      league: { id: `pm:${slug(name)}`, name, short: '', order: 999, top: false },
      kickoff: f.kickoff, state: 'pre', completed: false, statusName: '', home: team(f.names[0]), away: team(f.names[1]),
      markets: f.markets,
    });
  }
  return out.sort((a, b) => a.kickoff - b.kickoff || (a.id < b.id ? -1 : 1));
}

/** v18 de-dup: Polymarket fixtures that are the same match as an ESPN one (both team names agree, kick-off within
 *  3 hours, either order) are dropped; the ESPN match keeps the Polymarket markets (pairPm). */
export function pmOnly(fixtures, matches) {
  return fixtures.filter((f) => !findMatch(matches, f.home.name, f.away.name, f.kickoff));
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
 * opts: { now, maxSummaries (80; 40 before v17), concurrency (6), learned (loadLearned() result; missing = no adjustment) }
 */
export async function gatherCombo(src, { now = Date.now(), maxSummaries = 80, concurrency = 6, learned = null, tiers: tierIn = null, widen = false, until = null, universe = 'polymarket' } = {}) {
  const cd = comboDay(now);
  const { id: day, start } = cd;
  // v23: the day's format (3-leg tiers + market mix from 2027-01-02; 2-leg v22 rules before it)
  const fmt = comboFormat(day);
  const tierDefs = tierIn || fmt.tiers;
  const end = until || cd.picksEnd;
  const raw = await src.scoreboard(espnDates(now, end));
  const seen = new Set();
  let matches = [];
  const espnAll = [];
  for (const e of raw || []) {
    const m = parseEspnEvent(e);
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    espnAll.push(m);
    if (eligible(m, now, end)) matches.push(m);
  }

  const [fdText, pmList, fpl, eloText] = await Promise.all([
    src.footballData ? settle(src.footballData()) : null,
    src.gamma ? settle(fetchPmMarkets(src.gamma, now, end + 3600e3)) : null,
    src.fpl ? settle(src.fpl()) : null,
    src.clubElo ? settle(src.clubElo(day)) : null,
  ]);
  const fd = fdText ? pairFd(matches, parseCsv(fdText)) : new Map();
  const pm = pmList ? pairPm(matches, pmList) : new Map();
  // v18 (owner 2026-12-31): the pick universe is the matches Polymarket lists. ESPN matches it lists keep their ESPN
  // data (form, line moves, Bet365 / DraftKings, grading); those it doesn't list leave the pool; Polymarket matches
  // ESPN doesn't carry come in as Polymarket-only fixtures (market price only, no form or model). When Polymarket
  // answers nothing (down), the day falls back to the ESPN pool so the combo still publishes.
  const fixtures = pmList?.length ? pmFixtures(pmList) : [];
  const pmUniverse = universe === 'polymarket' && fixtures.length > 0;
  matches = matches.map((m) => (pm.has(m.id) ? { ...m, pmEvents: [...new Set(pm.get(m.id).map((x) => x.eventId))].sort() } : m));
  const extra = pmUniverse ? pmOnly(fixtures, espnAll).filter((f) => eligible(f, now, end)) : [];
  const elo = eloText ? parseClubElo(eloText) : null;

  // summaries only for matches someone prices, biggest competitions first
  const cands = matches
    .map((m) => ({ m, w: (fd.has(m.id) ? 2 : 0) + (pm.has(m.id) ? 1 : 0) + (m.league.top ? 1 : 0) }))
    .filter((x) => x.w > 0 && (!pmUniverse || pm.has(x.m.id)))
    .sort((a, b) => b.w - a.w || a.m.league.order - b.m.league.order || a.m.kickoff - b.m.kickoff || (a.m.id < b.m.id ? -1 : 1))
    .slice(0, maxSummaries)
    .map((x) => x.m);
  const sums = await pool(cands, concurrency, (m) => src.summary(m.id));
  const venues = cands.map((m, i) => {
    const ad = sums[i]?.gameInfo?.venue?.address;
    return ad?.city ? { id: m.id, city: ad.city, country: ad.country || '', kickoff: m.kickoff } : null;
  }).filter(Boolean);
  const wx = (src.weather && venues.length ? await settle(src.weather(venues)) : null) || new Map();

  // 2nd half over 1.5 is priced only for a few matches: only those get the half-time check (extra ESPN summaries)
  const h2 = src.summary ? (await settle(gatherH2(src, cands, sums, pm, concurrency))) || new Map() : new Map();

  const analyses = cands.map((m, i) => {
    const p = pm.get(m.id);
    return analyseMatch({ h2: h2.get(m.id) || null,
      match: m, summary: sums[i], sharp: fd.get(m.id) || null,
      pm: p ? pmOffers(p, m.home.name, m.away.name) : null, fpl, elo, weather: wx.get(m.id) || null, learned,
    });
  }).filter(Boolean);
  // Polymarket-only fixtures: priced by Polymarket alone, no summary, no ClubElo (no stats model), so legSupport finds
  // no independent support and they can only fill a tier on the market-only rungs (relaxed level 7, F, G)
  const pmAnalyses = extra.map((f) => {
    const { markets, ...m } = f;
    const a = analyseMatch({ match: m, summary: null, sharp: null, pm: pmOffers(markets, m.home.name, m.away.name), fpl: null, elo: null, weather: null, learned, h2: null });
    return a ? { ...a, pmOnly: true } : null;
  }).filter(Boolean);
  analyses.push(...pmAnalyses);
  // v23 pre-publish check (owner 2027-01-01, Colchester v Rotherham was picked and then postponed): a match ESPN's
  // summary or LiveScore's date feed already lists as postponed / cancelled / abandoned is never picked
  const skipped = await settle(offMatches(src, analyses, sums, cands, now, end)) || new Set();
  if (skipped.size) for (let i = analyses.length - 1; i >= 0; i--) if (skipped.has(String(analyses[i].match.id))) analyses.splice(i, 1);

  const absTeams = src.absences ? await settle(addAbsences(analyses, src.absences, concurrency)) : 0;

  const other = await settle(gatherOther(src, { now, end, learned, universe })) || [];
  const all = [...analyses, ...other];
  const tiers = selectCombo(all, { seed: day, tiers: tierDefs, perTier: fmt.perTier, famCaps: fmt.famCaps, mixNeed: fmt.mixNeed, famTiers: fmt.famTiers, window: until ? null : day }); // v22: picks only 13:00-06:00 Tehran
  // how many priced legs (and matches) each tier could choose from: thin days show up here
  // (legs in the tier's per-leg band, or of its pattern keys for Extreme, with EV >= MIN_EV; `reliable` = of those,
  // from a reliable competition)
  const candidates = Object.fromEntries(tierDefs.map((t) => {
    const fit = (a) => a.legs.filter((l) => l.ev >= MIN_EV && (t.pattern ? (a.sport || 'football') === 'football' && t.pattern.includes(l.key) : inLegBand(l.odds, t) && sportLegOk(a.sport || 'football', l.odds)));
    const ok = all.map((a) => fit(a).length);
    const rel = all.filter((a) => isReliable(a.match.league, a.sport || 'football')).map((a) => fit(a).length);
    return [t.id, { legs: ok.reduce((s, x) => s + x, 0), matches: ok.filter(Boolean).length, reliable: rel.reduce((s, x) => s + x, 0) }];
  }));
  // v21 (owner 2026-12-31): picks end at 06:00 Tehran (02:30 UTC), firm; production never widens (widen defaults to false).
  // v14 (owner 2026-12-29): no tier may be empty. When even the fallback levels leave a tier short, the day has too few
  // usable matches before 02:30 UTC: widen once to every kick-off before the next combo day's 09:30 UTC start
  // (those matches can never be in the next day's combo, which starts after them).
  // v17: also when a tier needed a rung past the strict ones (E relaxed quality, F no per-leg band, G any shared
  // market): a wider pool is tried before weaker legs are kept, and taken when it leaves fewer such tiers.
  const weak = (list) => list.filter((t) => t.short || /^[EFGH]/.test(String(t.fill || ''))).length;
  if (widen && !until && weak(tiers) && cd.end > end) {
    const wide = await gatherCombo(src, { now, maxSummaries, concurrency, learned, tiers: tierIn, widen: false, until: cd.end, universe });
    const short = (list) => list.filter((t) => t.short).length;
    if (short(wide.tiers) < short(tiers) || (short(wide.tiers) === short(tiers) && weak(wide.tiers) < weak(tiers))) {
      return { ...wide, stats: { ...wide.stats, widened: { from: end, to: cd.end, why: 'too few usable matches before 02:30 UTC' } } };
    }
  }
  return {
    v: 1,
    date: day,
    publishedAt: now,
    window: [start, end],
    tiers,
    stats: {
      matches: matches.length, analysed: analyses.length,
      universe: pmUniverse ? 'polymarket' : 'espn', pmFixtures: fixtures.length, pmOnly: pmAnalyses.length, pmOnlyListed: extra.length,
      sharp: analyses.filter((a) => a.sharpSrc === 'Betfair Exchange' || a.sharpSrc === 'market average').length,
      polymarket: pm.size + pmAnalyses.length, injuries: !!fpl, absences: absTeams || 0, weather: wx.size, clubElo: !!elo?.length,
      learned: learned?.adj?.size ? learned.version : 0,
      basketball: other.filter((a) => a.sport === 'basketball').length, tennis: other.filter((a) => a.sport === 'tennis').length,
      counts: Object.fromEntries(tiers.map((t) => [t.id, t.legs.length])),
      quality: Object.fromEntries(tiers.map((t) => [t.id, t.quality])),
      candidates, ...(skipped.size ? { offSkipped: skipped.size } : {}),
    },
  };
}

/**
 * 2nd-half goal pattern for matches with a priced Polymarket 2nd half O/U 1.5: half-time and final scores of each
 * side's last games and of their meetings since last season, from ESPN summaries (at most 12 matches, 26 events each).
 * Map(matchId -> {home, away, h2h} of halfSplit()).
 */
export async function gatherH2(src, cands, sums, pm, concurrency = 6) {
  const out = new Map();
  const want = cands.map((m, i) => ({ m, s: sums[i] }))
    .filter(({ m, s }) => s && (pm.get(m.id) || []).some((x) => x.type === 'second_half_totals' && Number(x.line) === 1.5 && x.price != null))
    .slice(0, 12);
  if (!want.length) return out;
  const ids = want.map(({ m, s }) => ({ m, ids: h2EventIds(s, m) }));
  const all = [...new Set(ids.flatMap((x) => [...x.ids.home, ...x.ids.away, ...x.ids.h2h]))];
  const got = await pool(all, concurrency, (id) => src.summary(id));
  const score = new Map(all.map((id, i) => [id, got[i] ? finalScore(got[i]) : null]));
  const split = (list) => halfSplit(list.map((id) => score.get(id)).filter((x) => x && !x.void));
  for (const { m, ids: x } of ids) out.set(m.id, { home: split(x.home), away: split(x.away), h2h: split(x.h2h) });
  return out;
}

/**
 * BigBallsData absences for top-five-league and MLS matches, written to every leg's info-only factors (f.absH,
 * f.absA, f.absAge) so the weekly learn step can judge them. Probabilities are never changed. At most 60 teams
 * (one request each); a team that fails or is unknown is skipped. Returns how many teams answered.
 */
export async function addAbsences(analyses, get, concurrency = 4) {
  const list = analyses.filter((a) => ABSENCE_LEAGUES.has(a.match?.league?.id));
  const teams = [...new Set(list.flatMap((a) => [a.match.home.name, a.match.away.name]))].slice(0, 60);
  if (!teams.length) return 0;
  const got = await pool(teams, Math.min(4, concurrency), (t) => settle(get(t)));
  const by = new Map(teams.map((t, i) => [t, got[i] || null]));
  for (const a of list) {
    const f = absenceFactors(by.get(a.match.home.name), by.get(a.match.away.name));
    if (!Object.keys(f).length) continue;
    for (const l of a.legs) l.f = { ...(l.f || {}), ...f };
  }
  return got.filter(Boolean).length;
}

/** v23: ids of pool matches already listed as off (postponed, cancelled, abandoned) by ESPN's summary or LiveScore. */
export async function offMatches(src, analyses, sums, cands, now, end) {
  const off = new Set();
  cands.forEach((m, i) => { if (finalScore(sums[i])?.cancelled) off.add(String(m.id)); });
  if (src.liveScore && analyses.length) {
    const ymd = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
    const days = [...new Set([ymd(now), ymd(end)])];
    const evs = (await Promise.all(days.map((d) => src.liveScore('soccer', d).catch(() => null)))).flatMap((x) => x || []);
    if (evs.length) for (const a of analyses) {
      if ((a.sport || 'football') !== 'football') continue;
      if (lsFinal(evs, a.match.home.name, a.match.away.name, a.match.kickoff)?.cancelled) off.add(String(a.match.id));
    }
  }
  return off;
}
export { TIERS };
