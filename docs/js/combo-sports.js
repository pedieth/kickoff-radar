// Daily Combo: basketball (NBA) and tennis (ATP, WTA) legs. Pure helpers, no DOM, no fetch.
// Backtest (scripts/backtest/README.md, "Other sports"): tennis match winner priced by the de-vigged sharp market
// kept or raised every tier's held-out combo hit rate on matched days in Easy, Hard and Extreme but cost Medium
// 2 points, so tennis is allowed in Easy, Hard and Extreme only. NBA moneyline only helped in Extreme (spreads and
// totals lowered Hard), so NBA is allowed in Extreme only, moneyline only. No factor nudge beat market-only on
// held-out combos (tennis form, rest, load, surface, H2H; NBA back-to-back), so they are recorded and shown, not added.
// v11 (2026-12-29): the v10 whitelist dropped both; they come back from 2026-12-30 only as gated legs
// (combo-lib otherLegOk / OTHER_TIERS). nbaDoubt marks a game whose key players are on the injury list.
import { teamSim, splitTitle } from './today-lib.js?v=2';
import { amerToDec, priceToDec, devig, learnedAdj, SPORT_TIERS, sportOf, sportAllowed } from './combo-lib.js?v=14';

export const SPORT_ICON = { football: '⚽', basketball: '🏀', tennis: '🎾' };
/** ESPN leagues read for each sport (path under /apis/site/v2/sports/). */
export const ESPN_LEAGUES = [
  { sport: 'basketball', path: 'basketball/nba', name: 'NBA', order: 1 },
  { sport: 'tennis', path: 'tennis/atp', name: 'ATP', order: 2 },
  { sport: 'tennis', path: 'tennis/wta', name: 'WTA', order: 3 },
];
/** Polymarket gamma tags: NBA 745, ATP 101232, WTA 102123 (from /sports). */
export const PM_TAGS = { NBA: '745', ATP: '101232', WTA: '102123' };

const r2 = (x) => Math.round(x * 100) / 100;
const clampP = (p) => Math.max(0.01, Math.min(0.99, p));

/* ---------- ESPN parsing ---------- */

/** NBA scoreboard event -> {id, sport, league, home, away, kickoff, state, dk:{h,a} decimal moneyline}. */
export function parseNbaEvent(e) {
  const c = e?.competitions?.[0];
  if (!c) return null;
  const side = (h) => c.competitors?.find((x) => x.homeAway === h);
  const H = side('home'), A = side('away');
  if (!H || !A) return null;
  const team = (x) => ({ id: String(x.team?.id || ''), name: x.team?.displayName || '', short: x.team?.abbreviation || x.team?.shortDisplayName || '' });
  const st = c.status?.type || e.status?.type || {};
  const dk = (c.odds || []).find((o) => /draft ?kings/i.test(o.provider?.name || '')) || null;
  const ml = dk ? { h: amerToDec(dk.moneyline?.home?.close?.odds ?? dk.homeTeamOdds?.moneyLine), a: amerToDec(dk.moneyline?.away?.close?.odds ?? dk.awayTeamOdds?.moneyLine) } : null;
  return {
    id: `nba:${e.id}`, espnId: String(e.id), sport: 'basketball', path: 'basketball/nba',
    league: { id: 'NBA', name: 'NBA', order: 1 },
    home: team(H), away: team(A), kickoff: Date.parse(e.date), state: st.state || '', statusName: st.name || '',
    dk: ml && ml.h && ml.a ? ml : null,
    keys: { home: leaderNames(H), away: leaderNames(A) },
  };
}

/** Key players of one side: ESPN's season leaders on the scoreboard (points, rebounds, assists, rating). */
export function leaderNames(x) {
  const out = new Set();
  for (const c of x?.leaders || []) for (const l of c.leaders || []) if (l.athlete?.displayName) out.add(l.athlete.displayName);
  return [...out];
}
/** NBA key-player doubt (v11): true when a side's key players are unknown, the injury list did not load, or any key
 *  player is on it (Out, Day-To-Day, Questionable, Doubtful ... any status). inj = Map(team name -> Set(player names)). */
export function nbaDoubt(g, inj) {
  if (!inj || !g?.keys) return true;
  for (const side of ['home', 'away']) {
    const keys = g.keys[side] || [];
    if (!keys.length) return true;
    const out = inj.get(g[side].name);
    if (out && keys.some((n) => out.has(n))) return true;
  }
  return false;
}
const lastName = (n) => String(n || '').trim().split(/\s+/).slice(-1)[0] || '';
/** Tennis player names agree: same last name and same first initial (Polymarket and ESPN spell names alike). */
export function sameplayer(a, b) {
  const A = String(a || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z\s-]/g, '').trim();
  const B = String(b || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z\s-]/g, '').trim();
  if (!A || !B) return false;
  if (A === B) return true;
  return lastName(A) === lastName(B) && A[0] === B[0];
}

/**
 * Tennis scoreboard events -> {matches: [singles competitions], flagged: Set(player names who retired or gave a
 * walkover in the last 14 days), load: Map(name -> matches in the last 7 days)}.
 */
export function parseTennis(events, path, now) {
  const tour = /wta/.test(path) ? 'WTA' : 'ATP';
  const matches = [], flagged = new Set(), load = new Map();
  for (const e of events || []) {
    for (const g of e.groupings || [{ competitions: e.competitions || [] }]) {
      if (g.grouping && !/singles/i.test(g.grouping.displayName || g.grouping.slug || '')) continue;
      for (const c of g.competitions || []) {
        const cs = c.competitors || [];
        if (cs.length !== 2 || cs.some((x) => !x.athlete?.displayName)) continue;
        const t = Date.parse(c.date || c.startDate);
        const st = c.status?.type || {};
        const names = cs.map((x) => x.athlete.displayName);
        if (st.completed) {
          const note = `${(c.notes || []).map((n) => n.text).join(' ')} ${st.detail || ''} ${st.name || ''}`;
          const loser = cs.find((x) => x.winner === false);
          if (loser && /\bret\b|retired|w\/o|walkover/i.test(note) && now - t <= 14 * 86400e3) flagged.add(loser.athlete.displayName);
          if (now - t <= 7 * 86400e3) for (const n of names) load.set(n, (load.get(n) || 0) + 1);
          continue;
        }
        const H = cs.find((x) => x.homeAway === 'home') || cs[0], A = cs.find((x) => x !== H);
        matches.push({
          id: `ten:${c.id}`, espnId: String(c.id), sport: 'tennis', path, date: String(e.date || c.date || '').slice(0, 10),
          league: { id: tour, name: `${tour} ${e.name || e.shortName || ''}`.trim(), order: tour === 'ATP' ? 2 : 3 },
          home: { name: H.athlete.displayName, short: H.athlete.shortName || H.athlete.displayName },
          away: { name: A.athlete.displayName, short: A.athlete.shortName || A.athlete.displayName },
          kickoff: t, state: st.state || '', statusName: st.name || '', round: c.round?.displayName || '',
        });
      }
    }
  }
  return { matches, flagged, load };
}

/* ---------- Polymarket ---------- */

/** Slim moneyline markets of one sport -> pairs [{a, b, pA (mid of outcome a), kickoff}]. */
export function pmPairs(slim) {
  const out = [];
  for (const m of slim || []) {
    if (m.type !== 'moneyline' || m.price == null) continue;
    let oc = m.outcomes;
    if (typeof oc === 'string') { try { oc = JSON.parse(oc); } catch { oc = null; } }
    const names = Array.isArray(oc) && oc.length === 2 ? oc : splitTitle(m.eventTitle);
    if (!names) continue;
    out.push({ a: names[0], b: names[1], pA: m.price, kickoff: m.kickoff });
  }
  return out;
}

/** Polymarket probability of the ESPN home side, or null. */
export function pmHomeProb(pairs, match, sim) {
  for (const p of pairs || []) {
    if (Number.isFinite(p.kickoff) && Number.isFinite(match.kickoff) && Math.abs(p.kickoff - match.kickoff) > 6 * 3600e3) continue;
    if (sim(p.a, match.home.name) && sim(p.b, match.away.name)) return p.pA;
    if (sim(p.a, match.away.name) && sim(p.b, match.home.name)) return 1 - p.pA;
  }
  return null;
}
export const nbaSim = (a, b) => teamSim(a, b) > 0;

/* ---------- one event -> priced legs ---------- */

/**
 * Legs of an NBA game or a tennis match: moneyline / match winner only.
 * Probability = sharp market de-vigged (Polymarket mid when liquid, else DraftKings de-vigged), plus the learned nudge
 * (capped). Offered price = the lowest quote. Tennis legs of a player who retired or gave a walkover in the last
 * 14 days are skipped. ctx: {match, pmHome (0..1 or null), injuries ({home, away} counts), b2b ({home, away} 0/1),
 * load ({home, away} matches in 7 days), flagged (Set of names), learned}
 */
export function analyseOther(ctx) {
  const m = ctx.match;
  const K = m.sport === 'basketball' ? 'BML' : 'TML';
  if (m.sport === 'tennis' && ctx.flagged && [...ctx.flagged].some((n) => sameplayer(n, m.home.name) || sameplayer(n, m.away.name))) return null;
  const dk = m.dk ? devig([m.dk.h, m.dk.a]) : null;
  const pm = Number.isFinite(ctx.pmHome) && ctx.pmHome > 0 && ctx.pmHome < 1 ? ctx.pmHome : null;
  const pH = pm ?? (dk ? dk[0] : null);
  if (pH == null) return null;
  const src = pm != null ? 'Polymarket' : 'DraftKings';
  const legs = [];
  for (const side of ['H', 'A']) {
    const p0 = side === 'H' ? pH : 1 - pH;
    const quotes = [];
    if (pm != null) quotes.push({ odds: priceToDec(side === 'H' ? pm : 1 - pm), src: 'Polymarket' });
    if (m.dk) quotes.push({ odds: side === 'H' ? m.dk.h : m.dk.a, src: 'DraftKings' });
    const off = quotes.filter((q) => q.odds > 1).sort((a, b) => a.odds - b.odds)[0];
    if (!off) continue;
    const key = `${K}:${side}`;
    const odds = r2(off.odds);
    const learn = learnedAdj(ctx.learned, key, odds);
    const p = clampP(p0 + learn);
    const mine = side === 'H' ? 'home' : 'away', theirs = side === 'H' ? 'away' : 'home';
    const f = {};
    if (ctx.b2b) f.b2b = (ctx.b2b[theirs] || 0) - (ctx.b2b[mine] || 0);
    if (ctx.injuries) f.out = (ctx.injuries[theirs] || 0) - (ctx.injuries[mine] || 0);
    if (ctx.load) f.load7 = (ctx.load[mine] || 0) - (ctx.load[theirs] || 0);
    legs.push({ key, odds, src: off.src, prob: p, market: p0, model: null, injury: 0, move: 0, weather: 0, learn, ev: p * odds - 1, f });
  }
  const a = { match: m, legs, sport: m.sport, sharpSrc: src, doubt: !!ctx.doubt, info: { injuries: ctx.injuries || null, b2b: ctx.b2b || null, load: ctx.load || null } };
  for (const l of legs) l.reason = otherReason(l, a);
  return a;
}

const pct = (p) => `${Math.round(p * 100)}%`;
/** One short reason line for an NBA or tennis leg (factors shown as info only). */
export function otherReason(l, a) {
  const m = a.match, bits = [];
  const side = l.key.endsWith(':H') ? 'home' : 'away', opp = side === 'home' ? 'away' : 'home';
  if (a.sport === 'basketball') {
    if (side === 'home') bits.push('home court');
    const inj = a.info?.injuries;
    if (inj && (inj.home || inj.away)) bits.push(`${m.home.short} ${inj.home || 0} out, ${m.away.short} ${inj.away || 0} out`);
    if (a.info?.b2b?.[opp] && !a.info?.b2b?.[side]) bits.push(`${m[opp].short} on a back-to-back`);
  } else {
    if (m.round) bits.push(m.round);
    const ld = a.info?.load;
    if (ld && (ld[side] || 0) >= 2) bits.push(`${ld[side]} matches this week`);
  }
  bits.push(`market ${pct(l.market)}`);
  return bits.join(' · ');
}

/* ---------- grading ---------- */

/** NBA final from an ESPN summary or scoreboard event: {ft:{h,a}} (overtime counts, as moneyline settles), {void}, or null. */
export function nbaFinal(d) {
  const c = d?.header?.competitions?.[0] || d?.competitions?.[0];
  const t = c?.status?.type || {};
  if (/POSTPONED|CANCELED|CANCELLED|ABANDONED|FORFEIT/.test(t.name || '')) return { void: true };
  if (!t.completed) return null;
  const s = (h) => Number((c.competitors || []).find((x) => x.homeAway === h)?.score);
  const ft = { h: s('home'), a: s('away') };
  return Number.isFinite(ft.h) && Number.isFinite(ft.a) && ft.h !== ft.a ? { ft } : null;
}

/** Tennis result of one ESPN competition id from scoreboard events: {ft:{h,a}} (1-0 to the winner), {void} for a retirement or walkover, or null. */
export function tennisFinal(events, espnId) {
  for (const e of events || []) for (const g of e.groupings || [{ competitions: e.competitions || [] }]) for (const c of g.competitions || []) {
    if (String(c.id) !== String(espnId)) continue;
    const t = c.status?.type || {};
    if (/CANCELED|CANCELLED|POSTPONED|ABANDONED/.test(t.name || '')) return { void: true };
    if (!t.completed) return null;
    const note = `${(c.notes || []).map((n) => n.text).join(' ')} ${t.detail || ''} ${t.name || ''}`;
    if (/\bret\b|retired|w\/o|walkover|default/i.test(note)) return { void: true };
    const cs = c.competitors || [];
    const H = cs.find((x) => x.homeAway === 'home') || cs[0], A = cs.find((x) => x !== H);
    if (!H || !A || (H.winner == null && A.winner == null)) return null;
    return { ft: { h: H.winner ? 1 : 0, a: A.winner ? 1 : 0 } };
  }
  return null;
}

export { SPORT_TIERS, sportOf, sportAllowed };
