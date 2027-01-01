// Daily Combo: odds, model, tiers, selection, injuries, line movement, the 09:30 UTC combo day, grading,
// the daily job and the worker endpoint. All offline (mocked fetch).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as L from '../docs/js/combo-lib.js';
import * as M from '../docs/js/model.js';
import { gatherCombo, pairPm } from '../docs/js/combo-data.js';
import { runDaily, gradeDay } from '../scripts/combo-daily.mjs';
import { json } from './helpers/fake-dom.js';

// a fixed clock after Day 1 (FIRST_DAY), so no test depends on the real date; the Action runs these before publishing
const FIXED_NOW = Date.parse('2027-01-20T12:00:00Z');
Date.now = () => FIXED_NOW;

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);

/* ---------- fixtures ---------- */

const frac = (d) => `${Math.round((d - 1) * 100)}/100`;
const amer = (d) => (d >= 2 ? `+${Math.round((d - 1) * 100)}` : `${Math.round(-100 / (d - 1))}`);

/** An ESPN /summary with Bet365 + DraftKings odds, last-5 form and a table. */
function summary({ hId = '1', aId = '2', hName = 'Home FC', aName = 'Away FC', b365 = {}, dk = null, formH = 'WWWWD', formA = 'LLDLW', ranks = [1, 18], league = 'English Premier League', status } = {}) {
  const t = (k, d) => (d ? { [k]: { value: frac(d) } } : {});
  const games = (id, form) => [...form].map((r, i) => ({ gameResult: r, homeTeamId: id, score: r === 'W' ? '2-0' : r === 'D' ? '1-1' : '0-1', gameDate: `2026-12-0${i + 1}T15:00Z`, opponent: { displayName: 'X', abbreviation: 'X' } }));
  const row = (id, rank) => ({ id, team: id, stats: [['rank', rank], ['gamesPlayed', 16], ['wins', 8], ['ties', 4], ['losses', 4], ['pointDifferential', rank < 10 ? '+15' : '-12'], ['points', 28]].map(([name, v]) => ({ name, displayValue: String(v) })) });
  const odds = [{ provider: { name: 'Bet 365' }, bettingOdds: { teamOdds: {
    ...t('preMatchFullTimeResultHome', b365.H), ...t('preMatchFullTimeResultDraw', b365.D), ...t('preMatchFullTimeResultAway', b365.A),
    ...t('preMatchDoubleChanceHomeOrDraw', b365['1X']), ...t('preMatchDoubleChanceDrawOrAway', b365.X2), ...t('preMatchDoubleChanceHomeOrAway', b365['12']),
    ...(b365.line ? { preMatchOverUnderHandicap: { value: String(b365.line) }, ...t('preMatchGoalLineOver', b365.O), ...t('preMatchGoalLineUnder', b365.U) } : {}),
  } } }];
  if (dk) odds.push({ provider: { name: 'DraftKings' }, moneyline: dk.ml, total: dk.total });
  return {
    gameInfo: { venue: { address: { city: 'London', country: 'England' } } },
    header: { league: { name: league }, competitions: [{ status: { type: status || { name: 'STATUS_SCHEDULED', completed: false } }, competitors: [{ homeAway: 'home', score: '0' }, { homeAway: 'away', score: '0' }] }] },
    lastFiveGames: [{ team: { id: hId, displayName: hName }, events: games(hId, formH) }, { team: { id: aId, displayName: aName }, events: games(aId, formA) }],
    seasonseries: [],
    standings: { groups: [{ standings: { entries: [row(hId, ranks[0]), row(aId, ranks[1])] } }] },
    odds,
  };
}

const match = (id, home, away, kickoff, leagueId = 700) => ({
  id: String(id), league: { id: leagueId, name: 'Premier League', order: leagueId === 700 ? 1 : 30, top: true }, kickoff, state: 'pre', statusName: 'STATUS_SCHEDULED',
  home: { id: `${id}1`, name: home, short: home }, away: { id: `${id}2`, name: away, short: away },
});

const espnEvent = (id, home, away, kickoff, uidLeague = 700, state = 'pre') => ({
  id: String(id), uid: `s:600~l:${uidLeague}~e:${id}`, date: new Date(kickoff).toISOString(),
  status: { type: { state, name: state === 'pre' ? 'STATUS_SCHEDULED' : 'STATUS_FULL_TIME' } },
  competitions: [{ competitors: [
    { homeAway: 'home', team: { id: `${id}1`, displayName: home, shortDisplayName: home } },
    { homeAway: 'away', team: { id: `${id}2`, displayName: away, shortDisplayName: away } },
  ] }],
});

/* ---------- odds ---------- */

test('odds conversion: fractional, american, decimal, polymarket price', () => {
  near(L.fracToDec('21/20'), 2.05);
  near(L.fracToDec('1/4'), 1.25);
  assert.equal(L.fracToDec('EVS'), 2);
  assert.equal(L.fracToDec('2.75'), null);
  near(L.amerToDec('+105'), 2.05);
  near(L.amerToDec(-155), 1 + 100 / 155);
  assert.equal(L.amerToDec('+50'), null);
  near(L.priceToDec(0.8), 1.25);
  assert.equal(L.priceToDec(0), null);
  near(L.implied(1.25), 0.8);
  const p = L.devig([2.05, 3.7, 3.4]);
  near(p.reduce((a, b) => a + b, 0), 1, 1e-9);
  assert.ok(p[0] > p[2] && p[2] > p[1]);
  assert.equal(L.devig([2, NaN, 3]), null);
});

test('polymarket price: mid of a tight book; placeholders, wide spreads and thin books are skipped', () => {
  near(L.pmPrice({ bestBid: 0.77, bestAsk: 0.79, liquidityNum: 7000 }), 0.78);
  assert.equal(L.pmPrice({ outcomePrices: '["0.5","0.5"]', liquidityNum: 0 }), null, '0.5/0.5 placeholder');
  assert.equal(L.pmPrice({ bestBid: 0.55, bestAsk: 0.74, liquidityNum: 9000 }), null, 'wide spread');
  assert.equal(L.pmPrice({ bestBid: 0.6, bestAsk: 0.62, liquidityNum: 100 }), null, 'thin');
  assert.equal(L.pmPrice({ bestBid: 0.6, bestAsk: 0.62, liquidityNum: 9000, acceptingOrders: false }), null);
});

test('ESPN offers: Bet365 fractional and DraftKings american; quarter goal lines are ignored', () => {
  const s = summary({ b365: { H: 1.25, D: 6, A: 11, '1X': 1.05, line: 2.75, O: 1.8, U: 2 }, dk: { ml: { home: { close: { odds: '-300' } } }, total: { over: { close: { line: 'o2.5', odds: '-150' } }, under: { close: { line: 'u2.5', odds: '+120' } } } } });
  const o = L.espnOffers(s);
  near(o.find((x) => x.key === '1X2:H' && x.src === 'Bet365').odds, 1.25);
  near(o.find((x) => x.key === '1X2:H' && x.src === 'DraftKings').odds, 1 + 100 / 300);
  assert.ok(!o.some((x) => x.key.startsWith('OU:2.75')));
  assert.ok(o.some((x) => x.key === 'OU:2.5:O' && x.src === 'DraftKings'));
  const best = L.bestOffers(o);
  assert.equal(best.get('1X2:H').src, 'Bet365', 'the lower (more conservative) quote wins');
});

/* ---------- model (The Open Model port) ---------- */

test('model port: same formulas as theopenmodel lib/model.ts', () => {
  assert.equal(M.DC_RHO, -0.13);
  near(M.expectedGoals(1600, 1500, 65), 1.35 + 165 / 400, 1e-9);
  assert.equal(M.expectedGoals(2400, 1000), 3.5, 'clamped');
  const p = M.matchProb(1700, 1700);
  near(p.home + p.draw + p.away, 1, 1e-9);
  assert.ok(p.home > p.away, 'home advantage');
  near(p.xgHome, 1.35 + 65 / 400, 1e-9);
  near(p.xgAway, 1.35 - 32.5 / 400, 1e-9);
  const m = M.marketsFromXg(1.6, 1.1);
  near(m.dc1x, m.home + m.draw, 1e-12);
  assert.ok(m.over['0.5'] > m.over['1.5'] && m.over['1.5'] > m.over['2.5'] && m.over['2.5'] > m.over['3.5']);
  assert.ok(m.over1h['0.5'] < m.over['0.5']);
  near(m.dnbHome + m.dnbAway, 1, 1e-12);
});

test('fitXg recovers the expected goals behind a market', () => {
  const m = M.marketsFromXg(1.9, 0.8);
  const f = L.fitXg([m.home, m.draw, m.away], m.over['2.5']);
  near(f.lambda, 1.9, 0.03);
  near(f.mu, 0.8, 0.03);
});

/* ---------- football-data ---------- */

test('football-data: CSV, UK time to UTC (GMT and BST), Betfair Exchange first then the average', () => {
  const rows = L.parseCsv('\uFEFFDiv,Date,Time,HomeTeam,AwayTeam,BFEH,BFED,BFEA,AvgH,AvgD,AvgA,BFE>2.5,BFE<2.5,Avg>2.5,Avg<2.5\nE0,27/12/2026,16:30,Man United,Nott\'m Forest,2.08,3.95,3.7,2,3.8,3.6,1.68,2.4,1.61,2.3\nE0,27/12/2026,19:00,Crystal Palace,Arsenal,,,,6.69,4.9,1.5,,,1.55,2.4\n');
  assert.equal(rows.length, 2);
  assert.equal(L.londonToUtc('27/12/2026', '16:30'), Date.UTC(2026, 11, 27, 16, 30));
  assert.equal(L.londonToUtc('15/08/2026', '15:00'), Date.UTC(2026, 7, 15, 14, 0), 'BST is UTC+1');
  const a = L.sharpFromFd(rows[0]);
  assert.equal(a.x12Src, 'Betfair Exchange');
  near(a.x12.reduce((s, x) => s + x, 0), 1, 1e-9);
  const b = L.sharpFromFd(rows[1]);
  assert.equal(b.x12Src, 'market average');
  assert.ok(b.over25 > 0.5);
  const ms = [match(1, 'Manchester United', 'Nottingham Forest', Date.UTC(2026, 11, 27, 16, 30)), match(2, 'Crystal Palace', 'Arsenal', Date.UTC(2026, 11, 27, 19))];
  assert.equal(L.findMatch(ms, 'Man United', "Nott'm Forest", Date.UTC(2026, 11, 27, 16, 30)).id, '1');
  assert.equal(L.findMatch(ms, 'Man United', "Nott'm Forest", Date.UTC(2026, 11, 28, 16, 30)), null, 'kickoff too far');
});

/* ---------- tiers and selection ---------- */

test('four tiers in order: 2-leg total-odds ranges, each clearly above the one before, Easy about 2.0', () => {
  assert.deepEqual(L.TIERS.map((t) => [t.name, t.lo, t.hi]), [['Double', 1.9, 2.2], ['Medium', 2.6, 3.5], ['Hard', 4, 6], ['Extreme', 7, 10]]);
  assert.equal(L.LEGS_PER_TIER, 2);
  for (let i = 1; i < L.TIERS.length; i++) assert.ok(L.TIERS[i].lo > L.TIERS[i - 1].hi, `${L.TIERS[i].name} starts above ${L.TIERS[i - 1].name}`);
  for (const t of L.TIERS) {
    assert.ok(t.legLo ** 2 <= t.lo + 1e-9 && t.legHi ** 2 >= t.hi - 1e-9, `${t.name}: per-leg band can reach the whole total range`);
    assert.ok(t.legLo > 1 && t.legHi > t.legLo);
  }
  const [banker, , , wild] = L.TIERS;
  assert.ok(L.inTier(1.9, banker) && L.inTier(2.2, banker));
  assert.ok(!L.inTier(2.21, banker) && !L.inTier(1.89, banker));
  assert.ok(L.inTier(10, wild) && !L.inTier(10.01, wild) && !L.inTier(6.99, wild));
  assert.ok(L.inLegBand(1.42, banker) && !L.inLegBand(1.2, banker));
});

// many matches, each with a leg for every tier (1.42^2 Easy, 1.7^2 Medium, 2.2^2 Hard, 2.9^2 Extreme): probability
// equal to implied plus a per-match bonus; reliable leagues
function fakeAnalyses(n, { seedShift = 0 } = {}) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const m = match(100 + i, `H${i}`, `A${i}`, 1e12 + i * 6e5, i % 3 ? 700 : 740);
    m.league = { ...m.league, id: [700, 740, 730][i % 3], name: ['EPL', 'LaLiga', 'Serie A'][i % 3] };
    const legs = [1.42, 1.7, 2.2, 2.9].map((odds, k) => {
      const prob = 1 / odds + ((i * 7 + k * 3 + seedShift) % 11) / 200;
      return { key: ['DC:1X', 'OU:1.5:O', '1X2:H', 'BTTS:Y'][k], odds, src: 'Bet365', prob, market: prob, model: prob, injury: 0, move: 0, ev: prob * odds - 1 };
    });
    legs.push({ key: 'OU:0.5:O', odds: 1.02, src: 'Polymarket', prob: 0.97, market: 0.97, model: 0.97, injury: 0, move: 0, ev: 0 }); // no tier
    out.push({ match: m, legs, st: null, inj: { home: null, away: null } });
  }
  return out;
}

test('selection: every tier exactly 2 legs from 2 matches, total in range, no match shared across tiers, safest pair first', () => {
  const tiers = L.selectCombo(fakeAnalyses(20), { seed: '2026-12-27' });
  assert.equal(tiers.length, 4);
  const ids = tiers.flatMap((t) => t.legs.map((l) => l.matchId));
  assert.equal(ids.length, 8);
  assert.equal(new Set(ids).size, 8, 'no match twice');
  for (const t of tiers) {
    assert.equal(t.legs.length, 2, `${t.name} has 2 legs`);
    assert.equal(t.short, 0);
    assert.equal(t.quality, 0, 'strict quality step fills it');
    assert.equal(t.range, 'total');
    assert.ok(t.total >= t.lo && t.total <= t.hi, `${t.total} in ${t.name}`);
    for (const l of t.legs) assert.ok(L.inLegBand(l.odds, L.TIERS.find((x) => x.id === t.id)));
    near(t.total, Math.round(t.legs.reduce((p, l) => p * l.odds, 1) * 100) / 100, 1e-9);
    assert.equal(new Set(t.legs.map((l) => l.league)).size, 2, 'two competitions inside a tier when possible');
  }
  // Easy takes the most likely Easy leg of all
  const all = fakeAnalyses(20).flatMap((a) => a.legs.filter((l) => l.odds === 1.42).map((l) => l.prob));
  near(tiers[0].legs.map((l) => l.prob).sort((x, y) => y - x)[0], Math.round(Math.max(...all) * 1000) / 1000, 1e-9);
});

test('selection: few matches - a tier may reuse a match another tier has, never twice in one tier, still 2 legs', () => {
  const tiers = L.selectCombo(fakeAnalyses(3), { seed: 'x' });
  for (const t of tiers) assert.equal(new Set(t.legs.map((l) => l.matchId)).size, t.legs.length, `${t.name}: one leg per match`);
  assert.deepEqual(tiers.map((t) => t.legs.length), [2, 2, 2, 2]);
});

test('selection: never 1 or 3 legs - random slates always give 2 legs per tier when 2 matches exist', () => {
  let seed = 11;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
  for (let k = 0; k < 120; k++) {
    const nm = 2 + Math.floor(rnd() * 10);
    const list = Array.from({ length: nm }, (_, i) => {
      const m = match(`r${k}x${i}`, `H${i}`, `A${i}`, 1e12 + i * 6e5, [700, 3914, 999][i % 3]);
      m.league = { ...m.league, id: [700, 3914, 999][i % 3], order: i % 3 };
      const legs = ['1X2:H', '1X2:A', 'DC:1X', 'OU:2.5:O', 'OU:2.5:U'].map((key) => {
        const odds = Math.round((1.15 + rnd() * 2.6) * 100) / 100;
        const prob = Math.min(0.97, 1 / odds + (rnd() - 0.6) * 0.05);
        return { key, odds, src: 'Bet365', prob, market: prob, model: null, injury: 0, move: 0, ev: prob * odds - 1 };
      });
      return { match: m, legs, st: null, inj: { home: null, away: null } };
    });
    const out = L.selectCombo(list, { seed: `d${k}` });
    for (const t of out) {
      assert.ok(t.legs.length === 2 || (t.legs.length === 0 && t.short === 2), `slate ${k} ${t.name}: ${t.legs.length} legs`);
      if (t.legs.length) {
        assert.notEqual(t.legs[0].matchId, t.legs[1].matchId);
        assert.ok(t.legs.every((l) => l.ev >= L.LAST_EV - 1e-9), 'never a leg priced worse than LAST_EV');
        if (t.quality < 6) assert.ok(t.total >= t.lo && t.total <= t.hi, `slate ${k} ${t.name} total ${t.total} in range at step ${t.quality}`);
        if (t.quality > 0) assert.ok(t.legs.some((l) => /thin day|relaxed/.test(l.reason)), 'a relaxed tier says so on the leg that needed it');
        if (t.quality >= 3) assert.ok(t.relaxed, 'a v14 relaxed tier carries its plain-words note');
      }
    }
  }
});

test('selection: reliable leagues first - a National League leg is used only when the top leagues cannot fill the tier', () => {
  const mk = (id, lgId, lgName, odds, prob) => {
    const m = match(id, `H${id}`, `A${id}`, 1e12, lgId);
    m.league = { ...m.league, id: lgId, name: lgName, order: 50 };
    return { match: m, legs: [{ key: 'OU:1.5:O', odds, src: 'Bet365', prob, market: prob, model: null, injury: 0, move: 0, ev: prob * odds - 1 }], st: null, inj: {} };
  };
  assert.ok(L.isReliable({ id: 700 }) && L.isReliable({ id: 'E1' }) && !L.isReliable({ id: 3936 }) && L.isReliable({ id: 'nba' }, 'basketball'));
  // the National League legs are more likely, but two reliable-league legs fit: they win
  const list = [mk('nl1', 3936, 'English National League', 1.42, 0.74), mk('nl2', 3936, 'English National League', 1.42, 0.74),
    mk('e1', 700, 'Premier League', 1.42, 0.71), mk('e2', 740, 'LaLiga', 1.42, 0.71)]; // v17: Double never below fair (EV >= 0)
  const [easy] = L.selectCombo(list, { seed: 's', tiers: L.LEGACY_TIERS });
  assert.deepEqual(easy.legs.map((l) => l.matchId).sort(), ['e1', 'e2']);
  assert.equal(easy.quality, 0);
  assert.doesNotMatch(easy.legs[0].reason, /thin day/);
  // only one reliable leg: the tier still gets 2 legs, relaxed, and says so
  const [thin] = L.selectCombo(list.slice(0, 3), { seed: 's', tiers: L.LEGACY_TIERS });
  assert.equal(thin.legs.length, 2);
  assert.equal(thin.quality, 2, 'smaller-league step');
});

test('selection: strict step skips legs whose line moves against us, priced under -2% EV or the model clearly disagrees', () => {
  const leg = (o) => ({ ev: 0, move: 0, model: null, market: 0.7, reliable: true, ...o });
  assert.ok(L.legPasses(leg({}), 0));
  assert.ok(!L.legPasses(leg({ move: -0.02 }), 0) && L.legPasses(leg({ move: -0.02 }), 1));
  assert.ok(!L.legPasses(leg({ ev: -0.03 }), 0) && L.legPasses(leg({ ev: -0.03 }), 1));
  assert.ok(!L.legPasses(leg({ model: 0.6 }), 0) && L.legPasses(leg({ model: 0.66 }), 0));
  assert.ok(!L.legPasses(leg({ reliable: false }), 0) && !L.legPasses(leg({ reliable: false }), 1) && L.legPasses(leg({ reliable: false }), 2));
  assert.ok(!L.legPasses(leg({ ev: -0.06 }), 4) && L.legPasses(leg({ ev: -0.06 }), 5) && !L.legPasses(leg({ ev: -0.09 }), 7));
});

test('selection: a clearly overpriced leg (EV < -8%) is never picked; one match alone is a short tier', () => {
  const a = fakeAnalyses(2);
  a[0].legs = [{ key: '1X2:H', odds: 1.42, src: 'Bet365', prob: 0.6, market: 0.6, model: 0.6, injury: 0, move: 0, ev: 0.6 * 1.42 - 1 }];
  const [easy] = L.selectCombo(a, { seed: 'x' });
  assert.equal(easy.legs.length, 0);
  assert.equal(easy.short, 2);
  assert.equal(L.selectCombo(fakeAnalyses(1), { seed: 'x' })[0].legs.length, 0, 'never 1 leg');
});

test('deterministic: same data gives the same combo in any input order', () => {
  const a = L.selectCombo(fakeAnalyses(20), { seed: '2026-12-27' });
  const b = L.selectCombo(fakeAnalyses(20).reverse(), { seed: '2026-12-27' });
  assert.deepEqual(a, b);
  // exact ties are broken by the daily seed, the same way for everyone
  const tie = () => [0, 1, 2, 3].map((i) => {
    const m = match(200 + i, `T${i}`, `U${i}`, 1e12, 700);
    m.league = { ...m.league, id: 700 + i };
    return { match: m, legs: [{ key: 'DC:1X', odds: 1.42, src: 'Bet365', prob: 0.72, market: 0.72, model: 0.72, injury: 0, move: 0, ev: 0.02 }], st: null, inj: {} };
  });
  const x = L.selectCombo(tie(), { seed: '2026-12-27' })[0].legs.map((l) => l.matchId);
  const y = L.selectCombo(tie().reverse(), { seed: '2026-12-27' })[0].legs.map((l) => l.matchId);
  assert.deepEqual(x, y);
});

/* ---------- analyseMatch: blend, injuries, line movement ---------- */

const pl = () => match(9, 'Arsenal', 'Chelsea', Date.UTC(2026, 11, 28, 15));
const plSummary = (dk) => summary({ hId: '91', aId: '92', hName: 'Arsenal', aName: 'Chelsea', b365: { H: 1.6, D: 4, A: 5.5, '1X': 1.15, X2: 2.3, line: 2.5, O: 1.75, U: 2.05 }, dk });

test('final probability = the sharp market (model shown, not blended: backtest 2026-12-27); legs carry odds and source', () => {
  assert.equal(L.W_MARKET, 1);
  assert.equal(L.W_MODEL, 0);
  const a = L.analyseMatch({ match: pl(), summary: plSummary() });
  assert.equal(a.sharpSrc, 'Bet365');
  assert.equal(a.ratingSrc, 'table and form');
  const h = a.legs.find((l) => l.key === '1X2:H');
  assert.ok(Number.isFinite(h.model) && Math.abs(h.model - h.market) > 0.01, 'model still computed');
  near(h.prob, h.market, 1e-9);
  assert.equal(h.odds, 1.6);
  assert.ok(a.legs.some((l) => l.key === 'DC:1X'));
  // football-data's Betfair price beats the bookmaker as the base
  const b = L.analyseMatch({ match: pl(), summary: plSummary(), sharp: { x12: [0.7, 0.18, 0.12], x12Src: 'Betfair Exchange', over25: 0.55 } });
  assert.equal(b.sharpSrc, 'Betfair Exchange');
  assert.ok(b.legs.find((l) => l.key === '1X2:H').market > h.market);
});

const FPL = {
  teams: [{ id: 1, name: 'Arsenal', short_name: 'ARS' }, { id: 6, name: 'Chelsea', short_name: 'CHE' }, { id: 19, name: 'Spurs', short_name: 'TOT' }],
  elements: [
    ...Array.from({ length: 11 }, (_, i) => ({ team: 1, web_name: `Ars${i}`, status: 'a', total_points: 40, selected_by_percent: '5', chance_of_playing_next_round: 100, news: '' })),
    { team: 1, web_name: 'Saka', status: 'i', total_points: 90, selected_by_percent: '30', chance_of_playing_next_round: 0, news: 'Thigh injury' },
    { team: 1, web_name: 'Loaned', status: 'u', total_points: 60, selected_by_percent: '9', chance_of_playing_next_round: 0, news: 'Has joined Celtic on loan' },
    { team: 6, web_name: 'Palmer', status: 'd', total_points: 80, selected_by_percent: '20', chance_of_playing_next_round: 75, news: 'Knock' },
    ...Array.from({ length: 11 }, (_, i) => ({ team: 6, web_name: `Che${i}`, status: 'a', total_points: 40, selected_by_percent: '5', chance_of_playing_next_round: 100, news: '' })),
  ],
};

test('FPL: key absentees are weighted, loans skipped, names mapped to ESPN', () => {
  const f = L.slimFpl(FPL);
  assert.equal(f.teams.find((t) => t.id === 19).name, 'Tottenham Hotspur');
  assert.ok(!f.out.some((p) => p.name === 'Loaned'));
  const ars = L.teamAbsences(f, 'Arsenal');
  assert.deepEqual(ars.names, ['Saka out']);
  assert.ok(ars.missing > 0.1);
  const che = L.teamAbsences(f, 'Chelsea');
  assert.ok(che.missing < ars.missing, 'a 75% doubt counts a quarter');
  assert.equal(L.teamAbsences(f, 'Real Madrid'), null);
});

test('FPL: an injured key player lowers his team\'s chance and shows in the reason (Premier League only)', () => {
  const fpl = L.slimFpl(FPL);
  const base = L.analyseMatch({ match: pl(), summary: plSummary() });
  const hurt = L.analyseMatch({ match: pl(), summary: plSummary(), fpl });
  const p = (a, k) => a.legs.find((l) => l.key === k);
  assert.ok(p(hurt, '1X2:H').prob < p(base, '1X2:H').prob);
  assert.ok(p(hurt, '1X2:H').injury < 0);
  assert.match(L.reasonFor(p(hurt, '1X2:H'), hurt), /Arsenal: Saka out/);
  const other = { ...pl(), league: { id: 740, name: 'LaLiga', order: 2, top: true } };
  const la = L.analyseMatch({ match: other, summary: plSummary(), fpl });
  assert.equal(la.inj.home, null, 'no injury data outside the Premier League');
});

test('line movement: DraftKings open -> close toward a pick raises it, against lowers it', () => {
  const dk = (o, c) => ({ ml: { home: { open: { odds: o }, close: { odds: c } }, draw: { open: { odds: '+260' }, close: { odds: '+260' } }, away: { open: { odds: '+400' }, close: { odds: '+400' } } }, total: { over: { open: { line: 'o2.5', odds: '-110' }, close: { line: 'o2.5', odds: '-140' } }, under: { open: { line: 'u2.5', odds: '-110' }, close: { line: 'u2.5', odds: '+115' } } } });
  const mv = L.lineMoves(plSummary(dk('+120', '-110')));
  assert.ok(mv.ml.home > 0.05, 'home shortened');
  assert.ok(mv.over > 0 && mv.under < 0);
  assert.ok(L.moveToward('1X2:H', mv) > 0);
  assert.ok(L.moveToward('DC:X2', mv) < 0, 'X2 loses when home shortens');
  assert.ok(L.moveToward('OU:1.5:O', mv) > 0 && L.moveToward('OU:3.5:U', mv) < 0);
  assert.equal(L.lineNudge(0.5), 0.02, 'nudge is capped');
  const steady = L.analyseMatch({ match: pl(), summary: plSummary(dk('-110', '-110')) });
  const toward = L.analyseMatch({ match: pl(), summary: plSummary(dk('+120', '-110')) });
  const against = L.analyseMatch({ match: pl(), summary: plSummary(dk('-150', '-110')) });
  const h = (a) => a.legs.find((l) => l.key === '1X2:H').prob;
  assert.ok(h(toward) > h(steady) && h(against) < h(steady));
  assert.match(L.reasonFor(toward.legs.find((l) => l.key === '1X2:H'), toward), /line moving our way/);
  // a changed total line is not a price move
  const moved = L.lineMoves({ odds: [{ provider: { name: 'DraftKings' }, total: { over: { open: { line: 'o2.5', odds: '-110' }, close: { line: 'o3.5', odds: '+150' } } } }] });
  assert.equal(moved.over, 0);
});

test('polymarket: events pair to ESPN matches by team names, moneyline sides by name', () => {
  const ko = Date.UTC(2026, 11, 28, 15);
  const ms = [match(1, 'Manchester United', 'Nottingham Forest', ko)];
  const mk = (type, title, line, bid, extra = {}) => L.slimPm({ sportsMarketType: type, groupItemTitle: title, line, bestBid: bid, bestAsk: bid + 0.01, liquidityNum: 9999, gameStartTime: '2026-12-28 15:00:00+00', events: [{ id: extra.ev || 'e1', title: extra.t || 'Manchester United FC vs. Nottingham Forest FC' }] });
  const list = [
    mk('moneyline', 'Manchester United FC', null, 0.5), mk('moneyline', 'Draw (Manchester United FC vs. Nottingham Forest FC)', null, 0.26), mk('moneyline', 'Nottingham Forest FC', null, 0.23),
    mk('totals', 'O/U 1.5', 1.5, 0.77, { ev: 'e2', t: 'Manchester United FC vs. Nottingham Forest FC - More Markets' }),
    mk('both_teams_to_score', 'Both Teams to Score', null, 0.62, { ev: 'e2', t: 'Manchester United FC vs. Nottingham Forest FC - More Markets' }),
  ];
  const by = pairPm(ms, list);
  assert.equal(by.get('1').length, 5);
  const o = L.pmOffers(by.get('1'), 'Manchester United', 'Nottingham Forest');
  near(o.offers.find((x) => x.key === '1X2:A').odds, 1 / 0.235, 1e-6);
  near(o.offers.find((x) => x.key === 'OU:1.5:U').odds, 1 / (1 - 0.775), 1e-6);
  near(o.x12.reduce((a, b) => a + b, 0), 1, 1e-9);
});

/* ---------- combo day: 09:30 UTC = 13:00 Iran time ---------- */

test('combo day starts at 09:30 UTC and lasts 24 hours', () => {
  const at = (h, m, s = 0) => Date.UTC(2026, 11, 27, h, m, s);
  assert.equal(L.comboDay(at(9, 29, 59)).id, '2026-12-26', 'one second before publish is still yesterday\'s combo');
  const d = L.comboDay(at(9, 30));
  assert.equal(d.id, '2026-12-27');
  assert.equal(d.start, at(9, 30));
  assert.equal(d.end, Date.UTC(2026, 11, 28, 9, 30));
  assert.equal(d.picksEnd, Date.UTC(2026, 11, 28, 2, 30), 'picks only until 06:00 Iran time next morning');
  assert.equal(L.comboDay(Date.UTC(2026, 11, 28, 9, 29)).id, '2026-12-27');
  assert.equal(L.comboDay(Date.UTC(2027, 0, 1, 0, 5)).id, '2026-12-31', 'across the new year');
  // 13:00 in Tehran (UTC+3:30, no DST) is 09:30 UTC in winter and summer
  for (const month of [0, 6]) {
    const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    assert.equal(f.format(Date.UTC(2026, month, 10, 9, 30)), '13:00');
  }
});

test('eligible: only matches kicking off after publish and before the window closes', () => {
  const now = Date.UTC(2026, 11, 27, 9, 30);
  const end = L.comboDay(now).end;
  const m = (ko, extra = {}) => ({ state: 'pre', statusName: 'STATUS_SCHEDULED', kickoff: ko, ...extra });
  assert.ok(!L.eligible(m(now), now, end), 'kicking off at publish time is too late');
  assert.ok(L.eligible(m(now + 60e3), now, end));
  assert.ok(L.eligible(m(end - 60e3), now, end));
  assert.ok(!L.eligible(m(end), now, end), 'the next combo day owns 09:30 tomorrow');
  assert.ok(!L.eligible(m(now + 3600e3, { state: 'in' }), now, end));
  assert.ok(!L.eligible(m(now + 3600e3, { statusName: 'STATUS_POSTPONED' }), now, end));
});

test('dayLabel shows weekday and date', () => {
  assert.equal(L.dayLabel('2026-12-27'), 'Sun 27 Dec 2026');
  assert.equal(L.dayLabel('2027-01-01'), 'Fri 1 Jan 2027');
});

/* ---------- grading ---------- */

test('grading every market from the final and half-time score', () => {
  const ft = { h: 2, a: 1 }, ht = { h: 0, a: 0 };
  const g = (k, f = ft, h = ht) => L.gradeLeg(k, f, h);
  assert.equal(g('1X2:H'), 'won'); assert.equal(g('1X2:D'), 'lost'); assert.equal(g('1X2:A'), 'lost');
  assert.equal(g('DC:1X'), 'won'); assert.equal(g('DC:X2'), 'lost'); assert.equal(g('DC:12'), 'won');
  assert.equal(g('DNB:H'), 'won'); assert.equal(g('DNB:A', { h: 1, a: 1 }), 'void');
  assert.equal(g('OU:2.5:O'), 'won'); assert.equal(g('OU:2.5:U'), 'lost'); assert.equal(g('OU:3.5:U'), 'won');
  assert.equal(g('BTTS:Y'), 'won'); assert.equal(g('BTTS:N'), 'lost'); assert.equal(g('BTTS:Y', { h: 3, a: 0 }), 'lost');
  assert.equal(g('H1OU:0.5:O'), 'lost'); assert.equal(g('H1OU:0.5:U'), 'won');
  assert.equal(g('H1OU:0.5:O', ft, null), null, 'no half-time score, no grade');
  assert.equal(g('1X2:H', null), null);
});

test('final score from an ESPN summary; postponed is only a status (v19, not void), unfinished is unknown', () => {
  const s = (type, hs, as, lines) => ({ header: { competitions: [{ status: { type }, competitors: [{ homeAway: 'home', score: hs, linescores: lines?.[0] }, { homeAway: 'away', score: as, linescores: lines?.[1] }] }] } });
  assert.deepEqual(L.finalScore(s({ name: 'STATUS_FULL_TIME', completed: true }, '1', '0', [[{ displayValue: '0' }, { displayValue: '1' }], [{ displayValue: '0' }, { displayValue: '0' }]])), { ft: { h: 1, a: 0 }, ht: { h: 0, a: 0 } });
  assert.deepEqual(L.finalScore(s({ name: 'STATUS_POSTPONED' }, '0', '0')), { cancelled: true, src: 'ESPN', reason: 'postponed' });
  assert.equal(L.finalScore(s({ name: 'STATUS_SCHEDULED', completed: false }, '0', '0')), null);
});

test('tier result and track record', () => {
  const day = { tiers: [
    { legs: [{ result: 'won' }, { result: 'won' }, { result: 'void' }] },
    { legs: [{ result: 'won' }, { result: 'lost' }, { result: 'pending' }] },
    { legs: [{ result: 'won' }, { result: 'pending' }] },
    { legs: [] },
  ] };
  assert.deepEqual(day.tiers.map((t) => L.tierResult(t.legs)), ['won', 'lost', 'pending', null]);
  const r = L.trackRecord([day]);
  assert.equal(r.legs, 5); assert.equal(r.legsWon, 4);
  assert.equal(r.combos, 2); assert.equal(r.combosWon, 1);
  near(r.comboRate, 0.5);
});

/* ---------- gatherCombo + the daily job, offline ---------- */

const KO0 = Date.UTC(2026, 11, 29, 9, 30); // a combo day after Day 1
// 14 Premier League matches with Bet365 prices that fill every tier
const TEAMS = Array.from({ length: 14 }, (_, i) => [`Home${String.fromCharCode(65 + i)} City`, `Away${String.fromCharCode(65 + i)} Town`]);
const PRICES = [
  { H: 1.22, D: 6, A: 12, '1X': 1.04, X2: 4, line: 2.5, O: 1.5, U: 2.5 },
  { H: 1.5, D: 4.2, A: 6.5, '1X': 1.12, X2: 2.6, line: 2.5, O: 1.8, U: 2 },
  { H: 1.85, D: 3.6, A: 4.3, '1X': 1.25, X2: 1.95, line: 2.5, O: 2.2, U: 1.66 },
  { H: 2.2, D: 3.3, A: 3.3, '1X': 1.35, X2: 1.65, line: 2.5, O: 1.95, U: 1.85 },
];
function upstream({ raw = {}, log = [] } = {}) {
  return async (url) => {
    const u = String(url);
    log.push(u);
    if (u.includes('raw.githubusercontent.com')) { const f = u.split('/').pop().split('?')[0]; return f in raw ? json(raw[f]) : json({}, 404); }
    if (u.includes('espn.com') && u.includes('/scoreboard')) return json({ events: TEAMS.map(([h, a], i) => espnEvent(500 + i, h, a, KO0 + (i + 1) * 3600e3)) });
    if (u.includes('espn.com') && u.includes('/summary')) {
      const id = Number(new URL(u).searchParams.get('event'));
      const i = id - 500;
      return json(summary({ hId: `${id}1`, aId: `${id}2`, hName: TEAMS[i][0], aName: TEAMS[i][1], b365: PRICES[i % 4], ranks: [1 + (i % 5), 15 - (i % 5)] }));
    }
    if (u.includes('gamma-api.polymarket.com/markets')) return json([]);
    if (u.includes('football-data.co.uk')) return new Response('Div,Date,Time,HomeTeam,AwayTeam\n');
    if (u.includes('fantasy.premierleague.com')) return json(FPL);
    if (u.includes('clubelo')) return json({}, 503);
    return json({}, 404);
  };
}

test('gatherCombo: the same data gives the same legs, one per match, inside the combo day', async () => {
  globalThis.fetch = upstream();
  const { serverSources } = await import('../docs/js/combo-sources.js');
  const now = KO0 + 60e3;
  const a = await gatherCombo(serverSources(), { now, tiers: L.LEGACY_TIERS });
  const b = await gatherCombo(serverSources(), { now, tiers: L.LEGACY_TIERS });
  assert.deepEqual(a, b);
  assert.equal(a.date, '2026-12-29');
  assert.deepEqual(a.window, [KO0, KO0 + 17 * 3600e3]);
  for (const l of a.tiers.flatMap((t) => t.legs)) assert.ok(l.kickoff < KO0 + 17 * 3600e3, 'nothing after 06:00 Iran time');
  const legs = a.tiers.flatMap((t) => t.legs);
  for (const t of a.tiers) assert.equal(new Set(t.legs.map((l) => l.matchId)).size, t.legs.length);
  for (const t of a.tiers) for (const l of t.legs) assert.ok(l.reason && l.kickoff > now);
  for (const t of a.tiers) {
    assert.equal(t.legs.length, 2, `${t.name}: 2 legs`);
    if (t.quality < 6) assert.ok(t.total >= t.lo && t.total <= t.hi, `${t.name} total ${t.total}`);
  }
  assert.equal(legs.length, 8, `${legs.length} legs`);
  assert.deepEqual(Object.keys(a.stats.quality), ['banker', 'value', 'bold', 'wild']);
  assert.deepEqual(a.tiers.map((t) => t.name), ['Double', 'Medium', 'Hard', 'Extreme']);
});

test('daily job: publishes once (never overwrites), grades after full time, builds the index', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'combo-'));
  globalThis.fetch = upstream();
  const { serverSources } = await import('../docs/js/combo-sources.js');
  const src = serverSources();
  const t0 = KO0 + 5 * 60e3;
  const i1 = await runDaily({ now: t0, dir, src, log: () => {}, tiers: L.LEGACY_TIERS });
  assert.equal(i1.days.length, 1);
  assert.equal(i1.days[0].label, 'Tue 29 Dec 2026');
  const first = await readFile(join(dir, '2026-12-29.json'), 'utf8');
  // later the same day, with different prices upstream: the file stays as published
  PRICES.reverse();
  await runDaily({ now: t0 + 3600e3, dir, src, log: () => {}, tiers: L.LEGACY_TIERS });
  PRICES.reverse();
  assert.equal(await readFile(join(dir, '2026-12-29.json'), 'utf8'), first);
  // next day at 09:30: every match finished 2-1 (HT 1-0); yesterday is graded and a new combo is published
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/summary')) return json({ header: { competitions: [{ status: { type: { name: 'STATUS_FULL_TIME', completed: true } }, competitors: [{ homeAway: 'home', score: '2', linescores: [{ displayValue: '1' }] }, { homeAway: 'away', score: '1', linescores: [{ displayValue: '0' }] }] }] } });
    if (u.includes('/scoreboard')) return json({ events: [] });
    return json([], 200);
  };
  const i2 = await runDaily({ now: KO0 + 86400e3, dir, src, log: () => {}, tiers: L.LEGACY_TIERS });
  assert.deepEqual((await readdir(dir)).sort(), ['2026-12-29.json', '2026-12-30.json', 'index.json']);
  const day = JSON.parse(await readFile(join(dir, '2026-12-29.json'), 'utf8'));
  for (const t of day.tiers) for (const l of t.legs) {
    assert.equal(l.result, L.gradeLeg(l.key, { h: 2, a: 1 }, { h: 1, a: 0 }), l.key);
    assert.equal(l.score, '2-1');
  }
  assert.equal(i2.days[0].date, '2026-12-30');
  assert.ok(i2.record.all.legs > 0);
  assert.equal(i2.record.all.legs, day.tiers.flatMap((t) => t.legs).filter((l) => l.result !== 'void').length);
});

test('gradeDay leaves legs pending before full time and voids a match with no result after four days', async () => {
  const day = { date: 'd', tiers: [{ legs: [{ matchId: '1', key: '1X2:H', kickoff: 0, result: 'pending' }, { matchId: '2', key: '1X2:H', kickoff: 10 * 3600e3, result: 'pending' }] }] };
  const src = { summary: async () => ({ header: { competitions: [{ status: { type: { name: 'STATUS_SCHEDULED', completed: false } }, competitors: [] }] } }) };
  const same = await gradeDay(day, src, 3600e3);
  assert.equal(same, day, 'too early to check anything');
  const later = await gradeDay(day, src, 5 * 86400e3);
  assert.deepEqual(later.tiers[0].legs.map((l) => l.result), ['void', 'void']);
});

/* ---------- worker ---------- */

const worker = async () => (await import('../docs/_worker.js')).default;
globalThis.caches ||= { default: { match: async () => undefined, put: async () => {} } };
const wctx = { waitUntil() {} };

test('worker /api/combo serves the published file when the Action has run', async () => {
  const id = L.comboDay(Date.now()).id;
  const pub = { date: id, label: L.dayLabel(id), tiers: [{ id: 'banker', name: 'Double', lo: 1.1, hi: 1.3, legs: [], total: null }] };
  const log = [];
  globalThis.fetch = upstream({ raw: { [`${id}.json`]: pub }, log });
  const w = await worker();
  const r = await w.fetch(new Request('https://kickoff-radar.pages.dev/api/combo'), {}, wctx);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.published, true);
  assert.equal(d.date, id);
  assert.ok(!log.some((u) => u.includes('espn.com')), 'nothing recomputed');
});

test('worker /api/combo never builds in the worker (stays light) and /api/fpl is slim', async () => {
  const realNow = Date.now;
  Date.now = () => KO0 + 60e3;
  try {
    const log = [];
    globalThis.fetch = upstream({ log });
    const w = await worker();
    const r = await w.fetch(new Request('https://kickoff-radar.pages.dev/api/combo'), {}, wctx);
    assert.equal(r.status, 200, 'not published yet is a clean 200, not an error');
    const d = await r.json();
    assert.equal(d.published, false);
    assert.equal(d.tiers, undefined, 'no tiers, so the app shows its on-the-way state');
    assert.equal(d.publishAt, KO0);
    assert.ok(!log.some((u) => u.includes('espn.com') || u.includes('polymarket')), 'no heavy upstream calls');
    const f = await (await w.fetch(new Request('https://kickoff-radar.pages.dev/api/fpl'), {}, wctx)).json();
    assert.ok(Array.isArray(f.out) && f.out.some((p) => p.name === 'Saka'));
    assert.ok(!('elements' in f));
  } finally { Date.now = realNow; }
});

/* ---------- Combo tab UI ---------- */

test('Combo tab shows today\'s tiers, the 30-day record and a graded history day', async () => {
  const { el, installGlobals, settle } = await import('./helpers/fake-dom.js');
  installGlobals();
  const id = L.comboDay(Date.now()).id;
  const leg = (result, extra = {}) => ({ matchId: '1', home: 'Arsenal', away: 'Chelsea', homeShort: 'Arsenal', awayShort: 'Chelsea', league: 'Premier League', kickoff: Date.now() + 3600e3, key: 'DC:1X', pick: 'Double chance 1X (Arsenal or draw)', odds: 1.2, reason: 'Arsenal 4W 1D 0L in last 5 · market 84%, model 80%', result, ...extra });
  const today = { date: id, label: L.dayLabel(id), tiers: [{ id: 'banker', name: 'Double', lo: 1.1, hi: 1.3, legs: [leg('pending'), leg('pending'), leg('pending')], total: 1.73, result: 'pending' }, { id: 'wild', name: 'Extreme', lo: 2, hi: 2.4, legs: [leg('pending', { odds: 2.1 })], total: 2.1, result: 'pending' }] };
  const past = { date: '2027-01-10', label: 'Sun 10 Jan 2027', tiers: [{ id: 'banker', name: 'Double', lo: 1.1, hi: 1.3, legs: [leg('won', { score: '2-0' }), leg('lost')], total: 1.44, result: 'lost' }] };
  const index = { record: { last30: { legs: 10, legsWon: 7, combos: 4, combosWon: 1, legRate: 0.7, comboRate: 0.25, days: 3 }, all: { legs: 10, legsWon: 7, combos: 4, combosWon: 1, legRate: 0.7, comboRate: 0.25, days: 3 } }, days: [{ date: id, tiers: [] }, { date: '2027-01-10', label: 'Sun 10 Jan 2027', tiers: [{ id: 'banker', name: 'Double', result: 'lost' }] }] };
  globalThis.fetch = upstream({ raw: { 'index.json': index, [`${id}.json`]: today, '2027-01-10.json': past } });
  const mod = await import('../docs/js/combo.js?ui=1');
  const root = el();
  mod.initCombo({ root });
  mod.showCombo();
  await settle();
  const list = root.querySelector('#combo-list');
  assert.match(list.innerHTML, /Last 30 days:<\/b> 70% legs hit \(7\/10\) · 25% combos hit \(1\/4\)/);
  // collapsed: one row per day with tier chips (today shows total odds)
  assert.match(list.innerHTML, /Today/);
  assert.match(list.innerHTML, /Double<\/span> <b>1\.73<\/b>/);
  assert.match(list.innerHTML, /Extreme<\/span> <b>2\.10<\/b>/);
  assert.doesNotMatch(list.innerHTML, /Double chance 1X/, 'picks hidden until the day is tapped');
  assert.match(list.innerHTML, /Sun 10 Jan 2027/);
  assert.match(list.innerHTML, /History/);
  assert.doesNotMatch(list.innerHTML, /bet365\.com|draftkings\.com|affiliate/i, 'no sportsbook links');
  const tap = async (sel, node) => { await list.fire('click', { target: { closest: (s) => (s === sel ? node : null) } }); await settle(); };
  // open today: four tabs, first tier with picks shown
  const tday = el({ dataset: { date: id } });
  await tap('.cb-hhead', el({ closest: (s) => (s === '.cb-hday' ? tday : null) }));
  assert.match(list.innerHTML, /class="cb-tabs"/);
  assert.match(list.innerHTML, /data-tier="banker" aria-selected="true"/);
  assert.match(list.innerHTML, /Double chance 1X \(Arsenal or draw\)/);
  assert.match(list.innerHTML, /each leg 1\.10–1\.30/);
  assert.doesNotMatch(list.innerHTML, /in last 5/, 'no long reason lines');
  // switch to Extreme tab
  await tap('.cb-tab', el({ dataset: { tier: 'wild' }, closest: (s) => (s === '.cb-hday' ? tday : null) }));
  assert.match(list.innerHTML, /data-tier="wild" aria-selected="true"/);
  assert.match(list.innerHTML, /each leg 2\.00–2\.40 · only 1 pick/);
  // open the past day
  const day = el({ dataset: { date: '2027-01-10' } });
  await tap('.cb-hhead', el({ closest: (s) => (s === '.cb-hday' ? day : null) }));
  assert.match(list.innerHTML, /cb-st r-won">✓ Won/);
  assert.match(list.innerHTML, /cb-tres r-lost">✗ Lost/);
  assert.match(list.innerHTML, /FT 2-0/);
  assert.doesNotMatch(list.innerHTML, /[✅❌⏳—]/u, 'no emoji marks, no em dashes');
});

test('Combo tab polish: chance, aria tabs, league badge, live badge, copy button copies plain picks', async () => {
  const { el, installGlobals, settle } = await import('./helpers/fake-dom.js');
  installGlobals();
  const id = L.comboDay(Date.now()).id;
  const leg = (extra = {}) => ({ matchId: '1', home: 'Sampdoria', away: 'Hellas Verona', homeShort: 'Sampdoria', awayShort: 'Verona', league: 'Italian Serie B', kickoff: Date.now() + 3600e3, pick: 'Over 0.5 goals', odds: 1.1, result: 'pending', ...extra });
  const today = { date: id, label: 'Sun 27 Dec', tiers: [{ id: 'banker', name: 'Double', lo: 1.1, hi: 1.3, legs: [leg(), leg({ kickoff: Date.now() - 20 * 60e3, home: 'Arsenal', homeShort: 'Arsenal', pick: 'Home win', odds: 1.25 })], total: 1.38, prob: 0.679, result: 'pending' }, { id: 'value', name: 'Medium', lo: 1.4, hi: 1.6, legs: [], total: 1, prob: 1 }] };
  globalThis.fetch = upstream({ raw: { 'index.json': { days: [{ date: id, tiers: [] }] }, [`${id}.json`]: today } });
  let copied = null;
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (t) => { copied = t; } } }, configurable: true, writable: true });
  const mod = await import('../docs/js/combo.js?ui=2');
  const root = el();
  mod.initCombo({ root });
  mod.showCombo();
  await settle();
  const list = root.querySelector('#combo-list');
  const tday = el({ dataset: { date: id } });
  const tap = async (sel, node) => { await list.fire('click', { target: { closest: (s) => (s === sel ? node : null) } }); await settle(); };
  await tap('.cb-hhead', el({ closest: (s) => (s === '.cb-hday' ? tday : null) }));
  const h = list.innerHTML;
  assert.match(h, /role="tablist" aria-label="Combo tier"/);
  assert.match(h, new RegExp(`id="cbt-${id}-banker"[^>]*aria-selected="true" aria-controls="cbp-${id}" tabindex="0"`));
  assert.match(h, /data-tier="value" aria-selected="false" aria-controls="[^"]+" tabindex="-1"/);
  assert.match(h, new RegExp(`role="tabpanel" id="cbp-${id}" aria-labelledby="cbt-${id}-banker"`));
  assert.match(h, /<small>Total odds<\/small><b>1\.38<\/b>/);
  assert.match(h, /<small>Chance<\/small><b>68%<\/b>/);
  assert.match(h, /class="cb-lg">Serie B</, 'league badge drops the country');
  assert.match(h, /cb-st r-live"><i><\/i>Live/);
  assert.match(h, /class="cb-copy" data-tier="banker" aria-label="Copy Double picks"/);
  assert.doesNotMatch(h, /—/, 'no em dashes');
  await tap('.cb-copy', el({ dataset: { tier: 'banker' }, closest: (s) => (s === '.cb-hday' ? tday : null) }));
  assert.equal(copied, 'Kickoff Radar Double combo, Sun 27 Dec\nArsenal v Verona: Home win @ 1.25\nSampdoria v Verona: Over 0.5 goals @ 1.10\nTotal odds 1.38');
  assert.doesNotMatch(copied, /https?:|bet365|draftkings/i, 'copied text has no links');
  assert.match(list.innerHTML, /cb-copy done[^>]*aria-label="Copied"/);
  assert.match(root.querySelector('#combo-status').textContent, /Double picks copied/);
  // empty tier: friendly line, no chance or copy
  await tap('.cb-tab', el({ dataset: { tier: 'value' }, closest: (s) => (s === '.cb-hday' ? tday : null) }));
  assert.match(list.innerHTML, /No picks passed the checks today\./);
  assert.doesNotMatch(list.innerHTML, /cb-copy/);
  assert.equal(mod.comboText({ name: 'Hard', total: 3.2, legs: [] }, ''), 'Kickoff Radar Hard combo\nTotal odds 3.20');
});

test('index.html: Combo replaces Today, Trades untouched, footer disclaimer, no personal info', async () => {
  const html = await readFile(new URL('../docs/index.html', import.meta.url), 'utf8');
  assert.match(html, /data-tab="trades"[^>]*>Trades</);
  assert.match(html, /data-tab="combo"[^>]*>Combo</);
  assert.doesNotMatch(html, /data-tab="today"/);
  assert.match(html, /For info only\. 18\+\. Bet responsibly\./);
  assert.doesNotMatch(html, /Built by|farcaster\.xyz\/pk|x\.com\/Pedi_eth/);
  assert.doesNotMatch(html, /bet365\.com|sportsbook\.draftkings/i);
});

test('every tier takes exactly 2 legs, even with 40 matches to choose from', () => {
  const out = L.selectCombo(fakeAnalyses(40), { seed: 'x' });
  assert.deepEqual(out.map((t) => t.legs.length), [2, 2, 2, 2]);
  assert.ok(out.every((t) => t.short === 0));
  assert.equal(L.expectedLegs(out[0]), 2);
  assert.equal(L.expectedLegs({ id: 'banker' }), 3, 'days before v7 had 3 legs');
  assert.equal(L.expectedLegs({ id: 'wild' }), 2);
});

test('range line: v7 tiers show the total range and 2 legs; older days keep their own per-leg range', () => {
  assert.equal(L.rangeText({ id: 'banker', lo: 1.9, hi: 2.2, range: 'total' }), 'total odds 1.90–2.20, 2 legs');
  assert.equal(L.rangeText({ id: 'banker', lo: 1.1, hi: 1.3 }), 'each leg 1.10–1.30');
  assert.equal(L.rangeText({ id: 'wild', lo: 2, hi: 2.4 }, undefined, ' to '), 'each leg 2.00 to 2.40');
});

/* ---------- weather ---------- */

test('weather: strong wind / heavy rain nudge unders and BTTS no, capped; calm or missing data does nothing', () => {
  assert.equal(L.weatherNudge('OU:2.5:O', null), 0);
  assert.equal(L.weatherNudge('OU:2.5:O', { wind: 20, rain: 1, snow: 0 }), 0);
  const w = { wind: 45, rain: 0, snow: 0 };
  assert.ok(L.weatherNudge('OU:2.5:O', w) < 0 && L.weatherNudge('OU:2.5:U', w) > 0);
  assert.ok(L.weatherNudge('H1OU:0.5:O', w) < 0 && L.weatherNudge('BTTS:Y', w) < 0 && L.weatherNudge('BTTS:N', w) > 0);
  assert.equal(L.weatherNudge('1X2:H', w), 0);
  assert.equal(L.weatherNudge('DC:1X', w), 0);
  const storm = { wind: 90, rain: 20, snow: 5 };
  near(L.weatherNudge('OU:2.5:U', storm), L.WX_MAX, 1e-12);
  assert.ok(L.weatherNudge('OU:2.5:U', storm) <= 0.015);
  assert.equal(L.wxNote(storm), 'wind 90 km/h, heavy snow');
  assert.equal(L.wxNote({ wind: 10, rain: 0, snow: 0 }), '');
});

test('weather: worst hour from kickoff to +2h out of an Open-Meteo hourly block', () => {
  const ko = Date.UTC(2026, 11, 28, 15);
  const hourly = { time: ['2026-12-28T13:00', '2026-12-28T15:00', '2026-12-28T16:00', '2026-12-28T17:00', '2026-12-28T19:00'],
    wind_speed_10m: [80, 30, 44, 20, 90], precipitation: [9, 0.5, 1, 5, 9], snowfall: [3, 0, 0, 0, 3] };
  assert.deepEqual(L.wxAt(hourly, ko), { wind: 44, rain: 5, snow: 0 });
  assert.equal(L.wxAt(hourly, Date.UTC(2027, 0, 5, 15)), null);
  assert.equal(L.wxAt(null, ko), null);
});

test('weather: analyseMatch applies the nudge to totals only and the reason says why', () => {
  const calm = L.analyseMatch({ match: pl(), summary: plSummary() });
  const wind = L.analyseMatch({ match: pl(), summary: plSummary(), weather: { wind: 60, rain: 0, snow: 0 } });
  const g = (a, k) => a.legs.find((l) => l.key === k);
  assert.ok(g(wind, 'OU:2.5:O').prob < g(calm, 'OU:2.5:O').prob);
  assert.ok(g(wind, 'OU:2.5:U').prob > g(calm, 'OU:2.5:U').prob);
  near(g(wind, '1X2:H').prob, g(calm, '1X2:H').prob, 1e-12);
  assert.match(L.reasonFor(g(wind, 'OU:2.5:U'), wind), /wind 60 km\/h/);
  assert.doesNotMatch(L.reasonFor(g(wind, '1X2:H'), wind), /wind/);
});

test('weather: fetchWeather geocodes each city once, one forecast call, failures leave matches without weather', async () => {
  const { fetchWeather, pickPlace } = await import('../docs/js/combo-sources.js');
  assert.equal(pickPlace([{ latitude: 1, longitude: 2, country: 'United States' }, { latitude: 3, longitude: 4, country: 'Spain' }], 'Spain').latitude, 3);
  assert.equal(pickPlace([], 'Spain'), null);
  const ko = Date.UTC(2026, 11, 28, 15);
  const calls = [];
  const get = async (url) => {
    calls.push(url);
    if (url.includes('geocoding')) {
      if (url.includes('Nowhere')) throw new Error('down');
      return { results: [{ latitude: url.includes('Vigo') ? 42.2 : 40.4, longitude: -3.7, country: 'Spain' }] };
    }
    const one = (w) => ({ hourly: { time: ['2026-12-28T15:00'], wind_speed_10m: [w], precipitation: [0], snowfall: [0] } });
    return [one(50), one(10)];
  };
  const venues = [
    { id: 'a', city: 'Vigo', country: 'Spain', kickoff: ko }, { id: 'b', city: 'Vigo', country: 'Spain', kickoff: ko },
    { id: 'c', city: 'Madrid', country: 'Spain', kickoff: ko }, { id: 'd', city: 'Nowhere', country: 'Spain', kickoff: ko },
  ];
  const m = await fetchWeather(venues, get);
  assert.equal(calls.filter((u) => u.includes('geocoding')).length, 3);
  assert.equal(calls.filter((u) => u.includes('forecast')).length, 1);
  assert.equal(m.get('a').wind, 50);
  assert.equal(m.get('b').wind, 50);
  assert.equal(m.get('c').wind, 10);
  assert.equal(m.has('d'), false);
});

test('weather: gatherCombo asks src.weather for venue cities and survives it failing', async () => {
  globalThis.fetch = upstream();
  const { serverSources } = await import('../docs/js/combo-sources.js');
  const now = KO0 + 60e3;
  const base = await gatherCombo(serverSources(), { now, tiers: L.LEGACY_TIERS });
  const broken = await gatherCombo(serverSources({ weather: async () => { throw new Error('down'); } }), { now, tiers: L.LEGACY_TIERS });
  assert.deepEqual(broken.tiers, base.tiers);
  assert.equal(broken.stats.weather, 0);
  let asked = null;
  const windy = await gatherCombo(serverSources({ weather: async (v) => { asked = v; return new Map(v.map((x) => [x.id, { wind: 70, rain: 0, snow: 0 }])); } }), { now, tiers: L.LEGACY_TIERS });
  assert.ok(asked.length > 0 && asked.every((v) => v.city === 'London' && v.country === 'England' && v.kickoff > now));
  assert.equal(windy.stats.weather, asked.length);
});

test('learned.json: the daily build adds the learned nudge to a leg\'s probability; none without a file', () => {
  const base = L.analyseMatch({ match: pl(), summary: plSummary() });
  const leg = base.legs.find((l) => L.learnCell(l.key, l.odds));
  assert.ok(leg, 'a leg inside a tier band');
  const learned = L.loadLearned({ v: 1, version: 1, date: '2026-12-28', adj: { [L.learnCell(leg.key, leg.odds)]: 0.02 } });
  const a = L.analyseMatch({ match: pl(), summary: plSummary(), learned });
  const b = a.legs.find((l) => l.key === leg.key);
  near(b.prob, leg.prob + 0.02, 1e-9);
  assert.equal(b.learn, 0.02);
  assert.equal(leg.learn, 0);
  const off = L.analyseMatch({ match: pl(), summary: plSummary(), learned: L.loadLearned({ v: 1, adj: 'broken' }) });
  assert.deepEqual(off.legs.map((l) => l.prob), base.legs.map((l) => l.prob));
  // published legs carry the parts of prob, so the weekly step can judge each signal
  const [t] = L.selectCombo([a], { seed: 'x', perTier: 1, tiers: L.LEGACY_TIERS }).filter((x) => x.legs.length);
  assert.ok(t.legs[0].sig && 'weather' in t.legs[0].sig && 'learn' in t.legs[0].sig);
});

test('Combo tab says every pick is football with value, model and form behind it', async () => {
  const html = await readFile(new URL('../docs/index.html', import.meta.url), 'utf8');
  assert.match(html, /class="cb-sports"[^<]*<span[^>]*>⚽<\/span> Football picks with value, model and form behind each one/);
});

/* ---------- BigBallsData absences (log-only) ---------- */

test('absences: parses both BigBallsData shapes, its time format, and treats no rows as unknown', () => {
  const now = Date.UTC(2026, 11, 27, 18, 0);
  const j = { data: { injuries: { value: [{ display_name: 'B. Saka' }, { full_name: 'M. Zubimendi' }, {}], fetchedAt: 'x' } }, meta: { as_of: 'Sun 2026-12-20 8:00 PM (UTC+03:30)' } };
  const a = L.parseBbsAbsences(j, now);
  assert.equal(a.n, 2);
  assert.deepEqual(a.names, ['B. Saka', 'M. Zubimendi']);
  assert.equal(a.asOf, Date.UTC(2026, 11, 20, 16, 30));
  near(a.ageDays, 7.1, 0.051);
  assert.equal(L.parseBbsAbsences({ data: { injuries: [{ display_name: 'X' }] }, meta: {} }, now).ageDays, null);
  assert.equal(L.parseBbsAbsences({ data: { injuries: { value: [] } } }, now), null);
  assert.equal(L.parseBbsAbsences({ error: { code: 'unauthorized' } }, now), null);
  assert.equal(L.parseBbsAbsences(null, now), null);
  assert.equal(L.bbsTime('Fri 2026-12-18 11:00 AM (UTC-05:00)'), Date.UTC(2026, 11, 18, 16, 0));
  assert.equal(L.bbsTime('12:00 AM'), null);
  assert.equal(L.bbsTime('2026-12-26T17:30:00.000Z'), Date.UTC(2026, 11, 26, 17, 30));
  assert.deepEqual(L.absenceFactors(a, null), { absH: 2, absAge: a.ageDays });
  assert.deepEqual(L.absenceFactors(null, null), {});
});

test('absences: log-only (no probability, odds or pick changes), recorded in sig.f, and fail-safe', async () => {
  globalThis.fetch = upstream();
  const { serverSources, bbsAbsences } = await import('../docs/js/combo-sources.js');
  const now = KO0 + 60e3;
  const strip = (c) => c.tiers.map((t) => t.legs.map(({ sig, ...l }) => ({ ...l, sig: { ...sig, f: undefined } })));
  const base = await gatherCombo(serverSources(), { now, tiers: L.LEGACY_TIERS });
  const asked = [];
  const withAbs = await gatherCombo(serverSources({ absences: async (t) => { asked.push(t); return { n: 3, names: ['A', 'B', 'C'], asOf: now - 864e5, ageDays: 1 }; } }), { now, tiers: L.LEGACY_TIERS });
  assert.ok(asked.length > 0 && asked.length <= 60);
  assert.deepEqual(strip(withAbs), strip(base), 'the cap is zero: absences never move a leg');
  const legs = withAbs.tiers.flatMap((t) => t.legs);
  assert.ok(legs.length && legs.every((l) => l.sig.f?.absH === 3 && l.sig.f?.absA === 3 && l.sig.f?.absAge === 1));
  assert.equal(withAbs.stats.absences, new Set(asked).size);
  // source down, throwing, or answering junk: same combo as without it
  for (const absences of [async () => { throw new Error('down'); }, async () => null, async () => ({})]) {
    const c = await gatherCombo(serverSources({ absences }), { now, tiers: L.LEGACY_TIERS });
    assert.deepEqual(c.tiers, base.tiers);
  }
  // the real adapter: bearer key, team in the query, a 401 or a network error throws (and is then skipped)
  let seen = null;
  const get = bbsAbsences('k1', async (url, opt) => { seen = { url, opt }; return { data: { injuries: { value: [{ display_name: 'X' }] } }, meta: {} }; });
  assert.equal((await get('Paris Saint-Germain')).n, 1);
  assert.match(seen.url, /\/v1\/injuries\?sport=football&team=Paris%20Saint-Germain$/);
  assert.equal(seen.opt.headers.authorization, 'Bearer k1');
  await assert.rejects(bbsAbsences('k', async () => { throw new Error('upstream 401'); })('X'));
  const c = await gatherCombo(serverSources({ absences: bbsAbsences('k', async () => { throw new Error('upstream 401'); }) }), { now, tiers: L.LEGACY_TIERS });
  assert.deepEqual(c.tiers, base.tiers);
});

test('absences: only top-five leagues and MLS are asked, at most 60 teams', async () => {
  const { addAbsences } = await import('../docs/js/combo-data.js');
  const mk = (id, lg) => ({ match: { league: { id: lg }, home: { name: `H${id}` }, away: { name: `A${id}` } }, legs: [{ key: '1X2:H', prob: 0.5 }] });
  const list = [...Array.from({ length: 40 }, (_, i) => mk(i, 700)), mk(99, 775)];
  const asked = [];
  const n = await addAbsences(list, async (t) => { asked.push(t); return { n: 1, names: ['x'], asOf: null, ageDays: null }; });
  assert.equal(asked.length, 60);
  assert.equal(n, 60);
  assert.ok(!asked.includes('H99'));
  assert.equal(list[40].legs[0].f, undefined);
  assert.equal(list[0].legs[0].prob, 0.5);
  assert.deepEqual(list[0].legs[0].f, { absH: 1, absA: 1 });
});

test('early run prepares the coming day; readers hide it until its 09:30 UTC start', async () => {
  const { comboDay } = await import('../docs/js/combo-lib.js');
  const early = Date.UTC(2027, 0, 5, 7, 10); // 07:10 UTC, before the 09:30 start
  const nextStart = comboDay(early).start + 86400e3;
  assert.equal(comboDay(nextStart).id, '2027-01-05');
  assert.equal(comboDay(early).id, '2027-01-04'); // still yesterday's day for readers
  assert.ok(nextStart - early <= 150 * 60e3);
  assert.ok(Date.UTC(2027, 0, 5, 9, 30) - Date.UTC(2027, 0, 5, 3, 0) > 150 * 60e3); // 03:00 grading run never publishes early
});

test('team short names fall back to the full name when the feed short name is a typo', async () => {
  const { safeShort } = await import('../docs/js/today-lib.js');
  assert.equal(safeShort('AFC Hornchurch', 'Hornchurh'), 'AFC Hornchurch');
  assert.equal(safeShort('Boreham Wood', 'Boreham Wood'), 'Boreham Wood');
  assert.equal(safeShort('Manchester United', 'Man United'), 'Man United');
  assert.equal(safeShort('Southend United', 'Southend'), 'Southend');
});

test('published legs are in kick-off order', async () => {
  const { asPublished } = await import('../scripts/combo-daily.mjs');
  const d = asPublished({ date: '2027-01-05', tiers: [{ id: 'easy', name: 'Double', legs: [{ kickoff: 3, odds: 1.2 }, { kickoff: 1, odds: 1.2 }, { kickoff: 2, odds: 1.2 }] }] });
  assert.deepEqual(d.tiers[0].legs.map((l) => l.kickoff), [1, 2, 3]);
});

/* ---------- Extreme v12 (2026-12-29, Pedi): strict 2.40-3.40 legs, EV >= 0, real support, no relaxing ---------- */

const SIDE = { n: 6, w: 3, d: 1, l: 2, gf: 9, ga: 7, rank: 4, scores: [{ f: 2, a: 1 }, { f: 1, a: 1 }, { f: 0, a: 2 }, { f: 3, a: 1 }, { f: 1, a: 2 }, { f: 2, a: 0 }] };
const ST = { home: SIDE, away: { ...SIDE, rank: 9 }, h2h: { n: 0, draws: 0 } }; // form data for both sides = support
// slate: per match a draw, a BTTS yes and an away win; `odds(i, key)` and `bonus(i, key)` per leg
function xSlate(n, { odds = (i, k) => ({ '1X2:D': 3.3, 'BTTS:Y': 2.9, '1X2:A': 2.6 }[k]), bonus = (i) => (i % 5) / 400, st = ST, model = null, leagueOf = () => 700 } = {}) {
  return Array.from({ length: n }, (_, i) => {
    const m = match(`x${i}`, `H${i}`, `A${i}`, 1e12 + i * 6e5);
    m.league = { ...m.league, id: leagueOf(i), order: 0 };
    const legs = ['1X2:D', 'BTTS:Y', '1X2:A'].map((key) => {
      const o = odds(i, key); const prob = 1 / o + bonus(i, key);
      return { key, odds: o, src: 'Bet365', prob, market: prob, model, injury: 0, move: 0, ev: prob * o - 1 };
    });
    return { match: m, legs, st, inj: { home: null, away: null } };
  });
}
const X = (an, o = {}) => L.selectCombo(an, { seed: '2026-12-30', tiers: [L.TIERS[3]], ...o })[0];

test('Extreme v12: tier rule is 2 legs, total 7-10, each leg 2.40-3.40, strict, no pattern', () => {
  const w = L.TIERS.find((t) => t.id === 'wild');
  assert.equal(w.name, 'Extreme');
  assert.deepEqual([w.lo, w.hi, w.legLo, w.legHi, w.strict, w.pattern], [7, 10, 2.4, 3.4, true, undefined]);
  assert.ok(w.legLo * w.legLo < w.lo && w.legHi * w.legHi > w.hi, 'two band legs can reach both ends of 7-10');
  assert.deepEqual(L.OTHER_TIERS.wild, ['basketball'], 'v17: an NBA moneyline leg may only fill an Extreme that football cannot fill');
});

test('Extreme v12: safest supported pair in band, any market, no forced draw, prob and reason on each leg', () => {
  // BTTS legs carry the biggest edge, draws none: the pick must not be a draw just because it is long
  const x = X(xSlate(10, { bonus: (i, k) => (k === 'BTTS:Y' ? 0.02 + i / 1000 : k === '1X2:D' ? 0 : 0.005) }));
  assert.equal(x.legs.length, 2);
  assert.equal(x.short, 0);
  assert.equal(x.quality, 0);
  assert.equal(x.pattern, undefined);
  assert.notEqual(x.legs[0].matchId, x.legs[1].matchId);
  assert.ok(x.total >= 7 && x.total <= 10, `total ${x.total}`);
  for (const l of x.legs) {
    assert.ok(l.odds >= 2.4 && l.odds <= 3.4, `leg ${l.odds}`);
    assert.ok(l.ev >= 0 && l.prob > 0 && l.reason);
    assert.doesNotMatch(l.reason, /specialty/);
  }
  assert.ok(!x.legs.some((l) => l.key === '1X2:D'), 'no forced draw');
  // a draw is fine when it is the best qualifying leg
  // v15: a pair is two different markets when one qualifies (1X2:D and 1X2:A are both match-result legs)
  const d = X(xSlate(6, { bonus: (i, k) => (k === '1X2:D' ? 0.1 : k === 'BTTS:Y' ? 0.04 : 0) }));
  assert.ok(d.legs.some((l) => l.key === '1X2:D'), d.legs.map((l) => l.key).join());
  assert.equal(new Set(d.legs.map((l) => L.fam(l.key))).size, 2);
});

test('Extreme v12: no short-priced filler next to a long leg; out-of-band pairs give no picks', () => {
  // 1.40 x 5.50 = 7.70 is in the total range but neither leg is in 2.40-3.40
  const slate = xSlate(8, { odds: (i, k) => ({ '1X2:D': 5.5, 'BTTS:Y': 1.4, '1X2:A': 1.4 }[k]), bonus: () => 0.05 });
  const x = X(slate, { relax: false });
  assert.deepEqual([x.legs.length, x.short, x.quality, x.total], [0, 2, null, null]);
  // v17 (owner: never an empty tier): only the last-resort rung F may lift the per-leg band, and says so
  const f = X(slate);
  assert.equal(f.fill, 'F');
  assert.match(f.relaxed, /per-leg odds band lifted/);
  assert.ok(f.total >= 7 && f.total <= 10);
  assert.ok(f.legs.some((l) => /outside the per-leg band/.test(l.reason)));
});

test('Extreme v12/v14: strict checks rank first; small misses relax (marked), clear contrary evidence never picks', () => {
  const S = { relax: false }; // the v13 strict gate alone
  assert.equal(X(xSlate(8, { bonus: () => -0.01 }), S).legs.length, 0, 'EV < 0 fails the strict gate');
  const vig = X(xSlate(8, { bonus: () => -0.01 }));
  assert.deepEqual([vig.legs.length, vig.quality], [2, 3], 'price 1% under fair = normal margin, level 3');
  assert.match(vig.relaxed, /3%/);
  assert.ok(vig.legs.every((l) => /relaxed: price/.test(l.reason)));
  assert.equal(X(xSlate(8, { bonus: () => -0.06 })).legs.length, 0, 'EV < -5% is clear contrary evidence');
  const under = xSlate(8, { bonus: () => 0.01 });
  for (const a of under) for (const l of a.legs) l.market = l.prob + 0.01;
  assert.equal(X(under, S).legs.length, 0, 'our chance under the de-vigged market');
  const farUnder = xSlate(8, { bonus: () => 0.01 });
  for (const a of farUnder) for (const l of a.legs) l.market = l.prob + 0.03;
  assert.equal(X(farUnder).legs.length, 0, 'chance 3 pts under the market: never');
  assert.equal(X(xSlate(8, { st: null }), S).legs.length, 0, 'no form data, no model');
  const bare = X(xSlate(8, { st: null }));
  assert.deepEqual([bare.legs.length, bare.quality], [2, 7], 'market price alone is the last level');
  assert.equal(X(xSlate(8, { st: null, model: 0.5 })).legs.length, 2, 'a stats model counts as support');
  const moving = xSlate(8);
  for (const a of moving) for (const l of a.legs) l.move = -0.03;
  assert.equal(X(moving).legs.length, 0, 'line moving against: never, at any level');
  // a backtest may swap the support check
  assert.equal(X(xSlate(8, { st: null }), { support: () => true, relax: false }).legs.length, 2);
});

test('Extreme v12: reliable leagues first, then any league with the same checks (step 2)', () => {
  const s = xSlate(12, { leagueOf: (i) => (i < 2 ? 700 : 999), bonus: (i) => (i < 2 ? 0 : 0.02) });
  const x = X(s);
  assert.deepEqual(x.legs.map((l) => l.matchId).sort(), ['x0', 'x1']);
  assert.equal(x.quality, 0);
  const y = X(xSlate(6, { leagueOf: () => 999 }));
  assert.equal(y.legs.length, 2);
  assert.equal(y.quality, 2);
  assert.deepEqual(L.STRICT_STEPS, [0, 2]);
});

test('fitsPattern: one leg per key in either order, nothing else', () => {
  const k = (...keys) => keys.map((key) => ({ key }));
  assert.ok(L.fitsPattern(k('OU:2.5:O', '1X2:D'), ['1X2:D', 'OU:2.5:O']));
  assert.ok(!L.fitsPattern(k('1X2:D', '1X2:D'), ['1X2:D', 'OU:2.5:O']));
  assert.ok(!L.fitsPattern(k('1X2:D', 'OU:3.5:O'), ['1X2:D', 'OU:2.5:O']));
  assert.ok(!L.fitsPattern(k('1X2:D'), ['1X2:D', 'OU:2.5:O']));
  assert.ok(L.fitsPattern(k('1X2:H', 'BTTS:Y'), null));
});

/* ---------- Hard reads Polymarket-priced football legs at their own price (v9, 2026-12-28) ---------- */

// slate of Hard-band legs: per match a Polymarket 1st-half over 1.5 that our grid over-rates (+6 pts) at 2.20 and a
// Polymarket BTTS yes at 2.02 priced as the market sees it (+1 pt); one Bet365 away win at 2.10 (+1 pt)
function hardSlate(n, { sport = 'football' } = {}) {
  return Array.from({ length: n }, (_, i) => {
    const m = match(`h${i}`, `H${i}`, `A${i}`, 1e12 + i * 6e5);
    m.league = { ...m.league, id: 700, order: 0 };
    const leg = (key, odds, src, bonus) => { const prob = 1 / odds + bonus; return { key, odds, src, prob, market: prob, model: null, injury: 0, move: 0, ev: prob * odds - 1 }; };
    return { match: m, sport, legs: [leg('H1OU:1.5:O', 2.2, 'Polymarket', 0.06), leg('BTTS:Y', 2.02, 'Polymarket', 0.01), leg('1X2:A', 2.1, 'Bet365', 0.01)], st: null, inj: { home: null, away: null } };
  });
}

test('Hard tier reads Polymarket football legs at their own price; the other tiers keep ours', () => {
  assert.deepEqual(L.TIERS.map((t) => t.fairPm || 0), [0, 0, 1, 0]);
  const legs = [
    { key: 'BTTS:Y', odds: 2, src: 'Polymarket', prob: 0.56, sport: 'football', matchId: 'a', leagueOrder: 0 },
    { key: 'OU:2.5:O', odds: 2, src: 'Bet365', prob: 0.56, sport: 'football', matchId: 'b', leagueOrder: 0 },
    { key: 'TML:H', odds: 2, src: 'Polymarket', prob: 0.56, sport: 'tennis', matchId: 'c', leagueOrder: 0 },
  ].map((l) => ({ ...l, ev: l.prob * l.odds - 1 }));
  const out = L.fairPmLegs(legs, 1, 's');
  const by = Object.fromEntries(out.map((l) => [l.matchId, l]));
  near(by.a.prob, 0.5); near(by.a.ev, 0); assert.equal(by.a.fair, true);
  near(by.b.prob, 0.56); assert.equal(by.b.fair, undefined); // Bet365 price: ours
  near(by.c.prob, 0.56); assert.equal(by.c.fair, undefined); // other sports: ours
  near(L.fairPmLegs(legs, 0.5, 's').find((l) => l.matchId === 'a').prob, 0.53);
  // the input legs are not changed
  near(legs[0].prob, 0.56);
});

test('Hard: the grid-over-rated 1st-half leg no longer wins the pair; published chance is the market price', () => {
  const hard = L.LEGACY_TIERS.find((t) => t.id === 'bold');
  const t = L.selectCombo(hardSlate(6), { seed: 's', tiers: [hard] })[0];
  assert.equal(t.legs.length, 2);
  assert.ok(t.total >= 4 && t.total <= 6, `total ${t.total}`);
  assert.ok(!t.legs.some((l) => l.key === 'H1OU:1.5:O'), t.legs.map((l) => l.key).join());
  // v15: a pair from two different markets beats a same-market pair (was BTTS:Y x2 at 2.02 each)
  assert.equal(new Set(t.legs.map((l) => l.key.split(':')[0])).size, 2, t.legs.map((l) => l.key).join());
  for (const l of t.legs.filter((x) => x.key === 'BTTS:Y')) near(l.prob, Math.round(1000 / 2.02) / 1000, 1e-9);
  // the same slate without the rule (as before v9) picks the over-rated 1st-half legs
  const old = L.selectCombo(hardSlate(6), { seed: 's', tiers: [{ ...hard, fairPm: 0 }] })[0];
  assert.ok(old.legs.some((l) => l.key === 'H1OU:1.5:O'), old.legs.map((l) => l.key).join());
  // other sports priced by Polymarket keep our probability (only football was tested)
  const tennisHard = L.selectCombo(hardSlate(6, { sport: 'tennis' }).map((a) => ({ ...a, legs: a.legs.map((l) => ({ ...l, key: l.key === '1X2:A' ? 'TML:A' : l.key })) })), { seed: 's', tiers: [hard] })[0];
  assert.ok(tennisHard.legs.every((l) => l.key !== 'BTTS:Y' || l.prob > 0.5));
});

test('Hard fair-price rule never leaks into Easy, Medium or Extreme picks', () => {
  const slate = hardSlate(10);
  const withRule = L.selectCombo(slate, { seed: 's' });
  const without = L.selectCombo(hardSlate(10), { seed: 's', tiers: L.TIERS.map((t) => ({ ...t, fairPm: 0 })) });
  for (const i of [0, 1]) assert.deepEqual(withRule[i].legs.map((l) => [l.matchId, l.key, l.prob]), without[i].legs.map((l) => [l.matchId, l.key, l.prob]));
  // legs the Hard tier did not take keep our probability everywhere
  for (const i of [0, 1, 3]) for (const l of withRule[i].legs) assert.notEqual(l.prob, Math.round(1000 / l.odds) / 1000);
});

/* ---------- v13 (2026-12-29 13:44, Pedi): every tier strict, form must agree, model >= market ---------- */

test('v13: every tier is strict and no tier carries a fixed market pattern', () => {
  assert.ok(L.TIERS.every((t) => t.strict === true && !t.pattern));
  assert.ok(L.LEGACY_TIERS.every((t) => t.strict === false));
});

test('v13 formAgrees: recent form must point the same way as the pick', () => {
  const sc = (arr) => ({ n: arr.length, gf: arr.reduce((s, g) => s + g.f, 0), ga: arr.reduce((s, g) => s + g.a, 0), w: 0, d: 0, l: 0, scores: arr });
  const g = (f, a) => ({ f, a });
  const lowBtts = sc([g(1, 0), g(0, 0), g(2, 0), g(0, 1), g(1, 1)]); // both scored in 1 of 5
  const highBtts = sc([g(1, 1), g(2, 1), g(1, 2), g(0, 1), g(3, 2)]);
  const leg = (key, prob, home, away) => ({ key, prob, a: { st: { home, away } } });
  assert.ok(!L.formAgrees(leg('BTTS:Y', 0.48, lowBtts, highBtts)), 'West Brom style: BTTS 1/5');
  assert.ok(L.formAgrees(leg('BTTS:Y', 0.48, highBtts, highBtts)));
  assert.ok(L.formAgrees(leg('BTTS:N', 0.5, lowBtts, lowBtts)));
  assert.ok(!L.formAgrees(leg('OU:2.5:O', 0.55, lowBtts, highBtts)));
  assert.ok(L.formAgrees(leg('1X2:H', 0.5, sc([g(2, 0), g(1, 0), g(0, 1), g(3, 1), g(1, 1)]), lowBtts)));
  assert.ok(!L.formAgrees(leg('1X2:H', 0.6, sc([g(0, 2), g(1, 1), g(0, 1), g(3, 1), g(1, 1)]), lowBtts)));
  assert.ok(!L.formAgrees(leg('OU:2.5:O', 0.5, sc([g(2, 1), g(3, 1)]), highBtts)), 'too few games');
  assert.ok(!L.formAgrees({ key: 'BTTS:Y', prob: 0.5, a: { st: null } }));
});

test('v13 strictLegOk: stats model under the market fails; fair-priced Hard legs skip the prob >= market check', () => {
  const t = L.TIERS[3];
  const base = { key: 'BTTS:Y', odds: 2.9, prob: 0.36, market: 0.36, ev: 0.36 * 2.9 - 1, model: null };
  const ok = () => true;
  assert.ok(L.strictLegOk(base, t, ok));
  assert.ok(!L.strictLegOk({ ...base, model: 0.33 }, t, ok), 'model 3 pts under the market');
  assert.ok(L.strictLegOk({ ...base, model: 0.36 }, t, ok), 'model equal to the market');
  assert.ok(!L.strictLegOk({ ...base, model: 0.359 }, t, ok), 'any amount under the market fails');
  assert.ok(!L.strictLegOk({ ...base, prob: 0.355, ev: 0.03 }, t, ok), 'our chance under the market');
  assert.ok(L.strictLegOk({ ...base, prob: 0.35, ev: 0.015, fair: true }, t, ok));
  assert.ok(!L.strictLegOk({ ...base, ev: -0.001 }, t, ok));
});

/* ---------- v14 (2026-12-29 13:59, Pedi): no tier is ever empty; strict first, then step-by-step fallback ---------- */

// a normal day: 10 matches, every leg priced 1-2% under fair (normal margin), a few legs with clear contrary evidence
function daySlate({ n = 10, under = (i) => 0.01 + (i % 2) / 100, contra = () => false, st = ST } = {}) {
  const book = { 'DC:1X': 1.42, 'OU:1.5:O': 1.33, 'H1OU:0.5:O': 1.45, 'OU:2.5:O': 1.9, 'BTTS:Y': 1.95, '1X2:H': 2.25, '1X2:A': 2.9, '1X2:D': 3.3 };
  return Array.from({ length: n }, (_, i) => {
    const m = match(`d${i}`, `H${i}`, `A${i}`, 1e12 + i * 6e5);
    m.league = { ...m.league, id: i % 3 ? 700 : 999, order: i % 3 ? 0 : 40 };
    const legs = Object.entries(book).map(([key, o0], j) => {
      const o = Math.round((o0 + ((i + j) % 4) * 0.03) * 100) / 100;
      const prob = (1 / o) * (1 - under(i, key)); // price under fair by `under`
      const leg = { key, odds: o, src: 'Bet365', prob, market: prob, model: null, injury: 0, move: 0, ev: prob * o - 1 };
      if (contra(i, key)) leg.move = -0.04; // line moved hard against
      return leg;
    });
    return { match: m, legs, st, inj: { home: null, away: null } };
  });
}
const SCORES = { n: 6, w: 4, d: 1, l: 1, gf: 14, ga: 7, rank: 3, scores: [{ f: 2, a: 1 }, { f: 3, a: 1 }, { f: 2, a: 2 }, { f: 1, a: 0 }, { f: 2, a: 1 }, { f: 4, a: 2 }] };
const ST2 = { home: SCORES, away: { ...SCORES, rank: 6 }, h2h: { n: 0, draws: 0 } };

test('v14: all 4 tiers are filled on a normal day (2 legs, 2 matches, total in range, Extreme legs 2.40-3.40)', () => {
  // v17: the Double never goes below fair, so this slate gives two matches a fair price (d3, d6); the rest are 1-2% under
  const out = L.selectCombo(daySlate({ st: ST2, under: (i) => (i === 3 || i === 6 ? -0.002 : 0.01 + (i % 2) / 100) }), { seed: '2027-01-05', marketCap: 0 }); // 8-key book: cap tested in v22.test.js
  assert.deepEqual(out.map((t) => t.legs.length), [2, 2, 2, 2]);
  assert.ok(out[0].legs.every((l) => l.ev >= 0), 'Double at or above fair');
  for (const t of out.slice(1)) {
    assert.equal(t.short, 0);
    assert.notEqual(t.legs[0].matchId, t.legs[1].matchId);
    assert.ok(t.total >= t.lo && t.total <= t.hi, `${t.name} total ${t.total}`);
    for (const l of t.legs) assert.ok(l.odds >= L.TIERS.find((x) => x.id === t.id).legLo && l.odds <= L.TIERS.find((x) => x.id === t.id).legHi, `${t.name} leg ${l.odds}`);
    if (t.quality >= 3) assert.ok(t.relaxed, `${t.name}: vig-priced legs = relaxed level, said so`);
    assert.ok(t.legs.every((l) => l.ev >= L.RELAX_EV - 1e-9 || t.quality >= 6));
  }
  // random normal days: never an empty tier
  for (let k = 0; k < 40; k++) {
    const r = (x) => (hash(`${k}|${x}`) % 100) / 100;
    const o = L.selectCombo(daySlate({ n: 4 + (k % 9), under: (i, key) => r(`${i}${key}`) * 0.04 - 0.01, st: k % 2 ? ST2 : null }), { seed: `k${k}` });
    // v17: the Double never goes below fair and never shows a total outside 1.90-2.20, so it is the one tier that can
    // stay empty: only when no two matches give a fair-priced pair in range
    assert.deepEqual(o.slice(1).map((t) => t.legs.length), [2, 2, 2], `day ${k}`);
    if (o[0].legs.length) assert.ok(o[0].legs.every((l) => l.ev >= -1e-9), `day ${k}: Double never below fair`);
    else {
      const fair = daySlate({ n: 4 + (k % 9), under: (i, key) => r(`${i}${key}`) * 0.04 - 0.01, st: k % 2 ? ST2 : null }).map((a) => a.legs.filter((l) => l.ev >= -1e-9 && l.odds > 1));
      let pair = false;
      for (let i = 0; i < fair.length; i++) for (let j = i + 1; j < fair.length; j++) for (const x of fair[i]) for (const y of fair[j]) if (L.inTier(Math.round(x.odds * y.odds * 100) / 100, L.TIERS[0])) pair = true;
      assert.ok(!pair, `day ${k}: a fair Double pair existed but the tier is empty`);
    }
  }
});
const hash = (s) => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };

test('v14: a strict pair always beats a relaxed one, even a safer relaxed one', () => {
  const s = daySlate({ st: ST2, under: (i) => (i === 4 || i === 7 ? -0.01 : 0.015) }); // only d4, d7 priced at or above fair
  const out = L.selectCombo(s, { seed: '2027-01-05', tiers: [L.TIERS[0]] })[0];
  assert.deepEqual(out.legs.map((l) => l.matchId).sort(), ['d4', 'd7']);
  assert.ok(out.quality === 0 || out.quality === 2);
  assert.equal(out.relaxed, undefined);
});

test('v14: fallback order - price 3% (level 3), model 2 pts (4), form (5); contrary evidence never', () => {
  const t = L.TIERS[0];
  const base = { key: 'OU:1.5:O', odds: 1.45, prob: 0.68, market: 0.68, model: null, move: 0, a: { st: ST2 } };
  base.ev = base.prob * base.odds - 1; // -1.4%
  assert.ok(!L.strictLegOk(base, t) || base.ev >= 0);
  assert.ok(L.relaxedLegOk(base, t, 3));
  assert.ok(!L.relaxedLegOk({ ...base, prob: 0.66, market: 0.66, ev: 0.66 * 1.45 - 1 }, t, 3), '4.3% under fair is past the margin');
  assert.ok(L.relaxedLegOk({ ...base, prob: 0.66, market: 0.66, ev: 0.66 * 1.45 - 1 }, t, 6), '...but nothing clearly against: last levels');
  const model = { ...base, model: 0.665 };
  assert.ok(!L.relaxedLegOk(model, t, 3) && L.relaxedLegOk(model, t, 4), 'model 1.5 pts under: level 4');
  assert.ok(!L.relaxedLegOk({ ...base, model: 0.6 }, t, 5) && L.relaxedLegOk({ ...base, model: 0.63 }, t, 6), 'model 8 pts under never, 5 pts only at the floor');
  assert.ok(!L.relaxedLegOk({ ...base, model: 0.6 }, t, 7));
  assert.ok(!L.relaxedLegOk({ ...base, move: -0.03 }, t, 7), 'line against: never');
  assert.ok(!L.relaxedLegOk({ ...base, odds: 1.7, ev: 0.68 * 1.7 - 1 }, t, 7), 'outside the per-leg band: never');
  // BTTS yes at 60% for sides that saw both teams score in 2 of 6: fails the strict form gate, passes the relaxed one
  const two = { ...SCORES, scores: [{ f: 2, a: 1 }, { f: 1, a: 1 }, { f: 2, a: 0 }, { f: 1, a: 0 }, { f: 0, a: 0 }, { f: 3, a: 0 }] };
  const btts = { key: 'BTTS:Y', odds: 1.62, prob: 0.6, market: 0.6, model: null, move: 0, ev: 0.6 * 1.62 - 1, a: { st: { home: two, away: two } } };
  const tv = L.TIERS[1];
  // v15: BTTS form is read at half the slack, so 33% vs 60% now fails every form level (was level 5)
  assert.ok(!L.relaxedLegOk(btts, tv, 4) && !L.relaxedLegOk(btts, tv, 5) && !L.relaxedLegOk(btts, tv, 6), 'form 33% vs chance 60%: BTTS never');
  const none = { ...btts, a: { st: { home: { ...two, scores: two.scores.map(() => ({ f: 1, a: 0 })) }, away: two } } };
  assert.ok(!L.relaxedLegOk(none, tv, 7), 'BTTS 0 of 6: clear contrary evidence');
});

test('v17: the Double never takes a pair priced under fair (v14 took it at level 3); the other tiers still may', () => {
  const s = daySlate({ n: 6, st: ST2, under: () => 0.015 });
  const d = L.selectCombo(s, { seed: '2026-12-29', tiers: [L.TIERS[0]] })[0];
  assert.equal(d.legs.length, 0, 'every Double-band leg is 1.5% under fair');
  const m = L.selectCombo(s, { seed: '2026-12-29', tiers: [L.TIERS[1]] })[0];
  assert.equal(m.legs.length, 2);
  assert.equal(m.quality, 3);
  assert.equal(m.relaxed, L.RELAX_TEXT[3]);
  // strict-only (relax: false) keeps the v13 behaviour for backtests
  assert.equal(L.selectCombo(s, { seed: '2026-12-29', tiers: [L.TIERS[0]], relax: false })[0].legs.length, 0);
});

test('v14: an empty tier only when fewer than 2 matches have a leg in its band without contrary evidence', () => {
  const s = daySlate({ n: 6, st: ST2, contra: (i) => i > 0 });
  const out = L.selectCombo(s, { seed: '2027-01-05' });
  assert.ok(out.every((t) => t.legs.length === 0 && t.short === 2));
});

test('v14 gatherCombo: a day with too few matches before 06:00 Iran widens once to the next 09:30 UTC start', async () => {
  const base = upstream();
  // match 0 before 02:30 UTC, the rest between 02:30 and 09:30 UTC next morning
  globalThis.fetch = async (url) => (String(url).includes('/scoreboard')
    ? json({ events: TEAMS.map(([h, a], i) => espnEvent(500 + i, h, a, KO0 + (i ? 17.5 + i * 0.4 : 2) * 3600e3)) })
    : base(url));
  const { serverSources } = await import('../docs/js/combo-sources.js');
  const now = KO0 + 60e3;
  const narrow = await gatherCombo(serverSources(), { now, tiers: L.LEGACY_TIERS, widen: false });
  assert.ok(narrow.tiers.every((t) => t.short === 2), 'one match: nothing can be paired');
  // v21 (owner 2026-12-31): by default nothing after 06:00 Tehran is ever picked
  const def = await gatherCombo(serverSources(), { now, tiers: L.LEGACY_TIERS });
  assert.equal(def.stats.widened, undefined);
  for (const l of def.tiers.flatMap((t) => t.legs)) assert.ok(l.kickoff < KO0 + 17 * 3600e3, 'no leg after 02:30 UTC');
  const w = await gatherCombo(serverSources(), { now, tiers: L.LEGACY_TIERS, widen: true });
  assert.deepEqual(w.window, [KO0, KO0 + 24 * 3600e3]);
  assert.ok(w.stats.widened && w.stats.widened.to === KO0 + 24 * 3600e3);
  assert.deepEqual(w.tiers.map((t) => t.legs.length), [2, 2, 2, 2]);
  for (const l of w.tiers.flatMap((t) => t.legs)) assert.ok(l.kickoff < KO0 + 24 * 3600e3);
  // a full day never widens
  globalThis.fetch = upstream();
  assert.equal((await gatherCombo(serverSources(), { now, tiers: L.LEGACY_TIERS, widen: true })).stats.widened, undefined);
});

/* ---------- v15 (2026-12-30, Pedi): never lock onto one market; BTTS picked more precisely ---------- */

test('v15: two different markets in a pair when one qualifies; later tiers prefer markets earlier tiers did not use', () => {
  const out = L.selectCombo(daySlate({ st: ST2 }), { seed: '2027-01-05' });
  // Extreme's 2.40-3.40 band only holds match-result legs on this slate, so a same-market pair is all it has
  for (const t of out.filter((x) => x.id !== 'wild')) if (t.legs.length === 2) assert.equal(new Set(t.legs.map((l) => L.fam(l.key))).size, 2, `${t.id}: ${t.legs.map((l) => l.key).join()}`);
});

test('v15: BTTS needs both sides scoring and conceding regularly (yes) or one side with clean sheets / blanks (no)', () => {
  const S = (scores) => ({ n: scores.length, scores });
  const good = S([{ f: 2, a: 1 }, { f: 1, a: 1 }, { f: 2, a: 2 }, { f: 1, a: 0 }, { f: 3, a: 1 }]);
  const blank = S([{ f: 0, a: 1 }, { f: 2, a: 1 }, { f: 0, a: 0 }, { f: 1, a: 2 }, { f: 0, a: 3 }]);
  assert.ok(L.bttsAgrees({ home: good, away: good }, true, 0.6));
  assert.ok(!L.bttsAgrees({ home: good, away: blank }, true, 0.55), 'away fails to score in 3 of 5');
  assert.ok(L.bttsAgrees({ home: blank, away: blank }, false, 0.45));
  assert.ok(!L.bttsAgrees({ home: good, away: good }, false, 0.45));
});

/* ---------- v16 (2026-12-30, Pedi, permanent): never the identical pick in two tiers ---------- */

const pickIds = (out) => out.flatMap((t) => t.legs.map((l) => `${l.matchId}|${l.key}`));

test('v16: the 2026-12-30 case - a leg that fits Double and Medium (Over 2.5 @1.55) is used in one tier only', () => {
  // three matches; St Johnstone v Hearts' Over 2.5 at 1.55 is the strongest leg and fits both bands (1.30-1.62, 1.40-2.10)
  // (the other legs of that match sit outside both bands, so before v16 Medium had to repeat it)
  const s = daySlate({ n: 3, st: ST2, under: () => -0.002 }); // v17: at fair, so the Double may take them
  const sj = s[1];
  sj.legs = sj.legs.map((l) => (l.key === 'OU:2.5:O' ? { ...l, odds: 1.55, prob: 0.66, market: 0.66, ev: 0.66 * 1.55 - 1 }
    : l.odds < 2.1 ? { ...l, odds: 1.2, prob: 0.82, market: 0.82, ev: 0.82 * 1.2 - 1 } : l));
  for (const a of s.filter((x) => x !== sj)) a.legs = a.legs.map((l) => (l.key === 'OU:2.5:O' ? { ...l, odds: 2.6, prob: 0.38, market: 0.38, ev: 0.38 * 2.6 - 1 } : l));
  const out = L.selectCombo(s, { seed: '2026-12-30', tiers: [L.TIERS[0], L.TIERS[1]] });
  const ids = pickIds(out);
  assert.ok(ids.filter((x) => x === `${sj.match.id}|OU:2.5:O`).length <= 1);
  assert.equal(new Set(ids).size, ids.length, `identical pick in two tiers: ${ids.join(' ')}`);
  // the same match with a different pick is still allowed
  assert.ok(out.every((t) => t.legs.length === 2));
});

test('v16: no identical pick across tiers on any slate (thin and full days, all 4 tiers)', () => {
  for (let k = 0; k < 120; k++) {
    const r = (x) => (hash(`v16|${k}|${x}`) % 100) / 100;
    const out = L.selectCombo(daySlate({ n: 2 + (k % 10), under: (i, key) => r(`${i}${key}`) * 0.04 - 0.01, st: k % 2 ? ST2 : null }), { seed: `v16-${k}` });
    const ids = pickIds(out);
    assert.equal(new Set(ids).size, ids.length, `day ${k}: ${ids.join(' ')}`);
  }
});
