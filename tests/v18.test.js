// v18 (2026-12-31): Polymarket fixtures as the pick universe, Polymarket-only matches (market price only), grading
// from ESPN -> LiveScore -> Polymarket resolution, de-dup with ESPN. All offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../docs/js/combo-lib.js';
import { gatherCombo, pmFixtures, pmOnly, pmShort } from '../docs/js/combo-data.js';
import { legFinal, gradeDay, assertResultsOnly } from '../scripts/combo-daily.mjs';

const KO = Date.UTC(2027, 0, 2, 15);
const iso = (ms) => new Date(ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, '+00');

/** A raw gamma market (open, liquid) of one event. */
function gm(type, title, { line = null, bid = 0.5, ev = 'e1', evTitle = 'Maccabi Haifa FC vs. Hapoel Tel Aviv FC', ko = KO, outcomes, league = 'Israeli Premier League', id } = {}) {
  return {
    id: id || `${ev}-${type}-${title}-${line}`, sportsMarketType: type, groupItemTitle: title, line, bestBid: bid, bestAsk: bid + 0.01,
    liquidityNum: 9999, acceptingOrders: true, gameStartTime: iso(ko), outcomes: outcomes || (type === 'totals' ? '["Over", "Under"]' : '["Yes", "No"]'),
    events: [{ id: ev, title: evTitle, description: league ? `In the upcoming ${league} match between X and Y` : '' }],
  };
}
/** A resolved gamma market: res 'yes' | 'no' | 'void' | 'open'. */
function rm(type, title, res, { line = null, outcomes } = {}) {
  const op = res === 'yes' ? '["1", "0"]' : res === 'no' ? '["0", "1"]' : res === 'void' ? '["0.41", "0.59"]' : '["0.97", "0.03"]';
  return { sportsMarketType: type, groupItemTitle: title, line, outcomes: outcomes || '["Yes", "No"]', outcomePrices: op, closed: res !== 'open', resolutionStatus: res === 'open' ? 'active' : 'resolved', umaResolutionStatuses: '[]' };
}
const HAIFA = [
  gm('moneyline', 'Maccabi Haifa FC', { bid: 0.55 }), gm('moneyline', 'Draw (Maccabi Haifa FC vs. Hapoel Tel Aviv FC)', { bid: 0.25 }), gm('moneyline', 'Hapoel Tel Aviv FC', { bid: 0.2 }),
  gm('totals', 'O/U 2.5', { line: 2.5, bid: 0.52, ev: 'e2', evTitle: 'Maccabi Haifa FC vs. Hapoel Tel Aviv FC - More Markets' }),
  gm('both_teams_to_score', 'Both Teams to Score', { bid: 0.5, ev: 'e2', evTitle: 'Maccabi Haifa FC vs. Hapoel Tel Aviv FC - More Markets' }),
];

/* ---------- fetcher mapping ---------- */

test('pmFixtures: main and "More Markets" events merge into one fixture shaped like an ESPN match', () => {
  const fx = pmFixtures(HAIFA.map(L.slimPm));
  assert.equal(fx.length, 1);
  const f = fx[0];
  assert.equal(f.id, 'pm-e1');
  assert.deepEqual(f.pmEvents, ['e1', 'e2'], 'main event first');
  assert.equal(f.source, 'polymarket');
  assert.equal(f.home.name, 'Maccabi Haifa FC');
  assert.equal(f.home.short, 'Maccabi Haifa');
  assert.equal(f.away.name, 'Hapoel Tel Aviv FC');
  assert.equal(f.kickoff, KO);
  assert.equal(f.state, 'pre');
  assert.equal(f.league.name, 'Israeli Premier League');
  assert.equal(f.league.id, 'pm:israeli-premier-league');
  assert.ok(!L.isReliable(f.league), 'a Polymarket-only competition is never a reliable league');
  assert.equal(f.markets.length, 5);
  const o = L.pmOffers(f.markets, f.home.name, f.away.name);
  assert.ok(o.x12, 'moneyline gives the sharp 1X2');
  assert.ok(o.offers.some((x) => x.key === 'OU:2.5:O') && o.offers.some((x) => x.key === 'BTTS:Y'));
});

test('pmFixtures: friendlies count, league falls back to the series title, two kick-offs of the same pair stay apart', () => {
  const fr = gm('moneyline', 'Al Ain FC', { ev: 'f1', evTitle: 'Al Ain FC vs. Zenit FC', league: 'Club Friendlies' });
  const s = { ...gm('moneyline', 'Team A', { ev: 's1', evTitle: 'Team A vs. Team B', league: '' }) };
  s.events[0].series = [{ title: 'UAE Pro League Soccer' }];
  const again = gm('moneyline', 'Team A', { ev: 's2', evTitle: 'Team A vs. Team B', league: '', ko: KO + 3 * 86400e3 });
  const fx = pmFixtures([fr, s, again].map(L.slimPm));
  assert.equal(fx.length, 3);
  assert.equal(fx.find((f) => f.id === 'pm-f1').league.name, 'Club Friendlies');
  assert.equal(fx.find((f) => f.id === 'pm-s1').league.name, 'UAE Pro League');
  assert.equal(pmShort('AS Roma'), 'Roma');
});

test('pmOffers reads spreads whose outcomes come as a JSON string (gamma format)', () => {
  const sp = gm('spreads', 'Maccabi Haifa FC (-1.5)', { line: -1.5, bid: 0.3, outcomes: '["Maccabi Haifa FC", "Hapoel Tel Aviv FC"]' });
  const o = L.pmOffers([L.slimPm(sp)], 'Maccabi Haifa FC', 'Hapoel Tel Aviv FC');
  const ah = o.offers.find((x) => x.key === 'AH:1.5:A');
  assert.ok(ah, 'away +1.5 offered');
  assert.ok(Math.abs(ah.odds - 1 / (1 - 0.305)) < 1e-9);
});

/* ---------- de-dup with ESPN ---------- */

test('pmOnly: a Polymarket fixture ESPN carries (names differ, either order, kick-off within 3h) is dropped', () => {
  const fx = pmFixtures([...HAIFA, gm('moneyline', 'Hapoel Beer Sheva FC', { ev: 'x1', evTitle: 'Hapoel Beer Sheva FC vs. Bnei Sakhnin FC' })].map(L.slimPm));
  assert.equal(fx.length, 2);
  const espn = [{ id: '9', home: { name: 'Maccabi Haifa' }, away: { name: 'Hapoel Tel-Aviv' }, kickoff: KO + 30 * 60e3 }];
  assert.deepEqual(pmOnly(fx, espn).map((f) => f.id), ['pm-x1']);
  const swapped = [{ id: '9', home: { name: 'Hapoel Tel Aviv' }, away: { name: 'Maccabi Haifa' }, kickoff: KO }];
  assert.deepEqual(pmOnly(fx, swapped).map((f) => f.id), ['pm-x1']);
  const otherDay = [{ id: '9', home: { name: 'Maccabi Haifa' }, away: { name: 'Hapoel Tel Aviv' }, kickoff: KO + 2 * 86400e3 }];
  assert.equal(pmOnly(fx, otherDay).length, 2, 'the same pair on another day is another match');
});

/* ---------- grading ---------- */

test('pmResolution: only a final resolution counts; a fair-price resolution is void', () => {
  assert.equal(L.pmResolution(rm('moneyline', 'A', 'yes')), 'yes');
  assert.equal(L.pmResolution(rm('moneyline', 'A', 'no')), 'no');
  assert.equal(L.pmResolution(rm('moneyline', 'A', 'void')), 'void');
  assert.equal(L.pmResolution(rm('moneyline', 'A', 'open')), null);
  assert.equal(L.pmResolution({ ...rm('moneyline', 'A', 'yes'), resolutionStatus: 'proposed' }), null, 'proposed is not final');
  assert.equal(L.pmResolution({ ...rm('moneyline', 'A', 'yes'), resolutionStatus: undefined, umaResolutionStatus: 'resolved' }), 'yes');
  assert.equal(L.pmResolution({ ...rm('moneyline', 'A', 'yes'), closed: false }), null, 'still trading');
});

test('pmLegResult: won / lost / void / unresolved for every market family', () => {
  const H = 'Maccabi Haifa FC', A = 'Hapoel Tel Aviv FC';
  const ms = [
    rm('moneyline', H, 'no'), rm('moneyline', `Draw (${H} vs. ${A})`, 'yes'), rm('moneyline', A, 'no'),
    rm('totals', 'O/U 2.5', 'no', { line: 2.5, outcomes: '["Over", "Under"]' }), rm('totals', 'O/U 1.5', 'yes', { line: 1.5, outcomes: '["Over", "Under"]' }),
    rm('first_half_totals', '1H O/U 0.5', 'open', { line: 0.5 }),
    rm('both_teams_to_score', 'Both Teams to Score', 'yes'),
    rm('spreads', `${H} (-1.5)`, 'no', { line: -1.5, outcomes: `["${H}", "${A}"]` }),
    rm('second_half_totals', '2H O/U 1.5', 'void', { line: 1.5 }),
  ].map(L.slimPmRes);
  const r = (k) => L.pmLegResult(k, ms, 'Maccabi Haifa', 'Hapoel Tel Aviv');
  assert.equal(r('1X2:D'), 'won');
  assert.equal(r('1X2:H'), 'lost');
  assert.equal(r('DC:1X'), 'won');
  assert.equal(r('DC:12'), 'lost');
  assert.equal(r('OU:2.5:U'), 'won');
  assert.equal(r('OU:2.5:O'), 'lost');
  assert.equal(r('OU:1.5:O'), 'won');
  assert.equal(r('H1OU:0.5:O'), null, 'not resolved yet');
  assert.equal(r('BTTS:Y'), 'won');
  assert.equal(r('BTTS:N'), 'lost');
  assert.equal(r('AH:1.5:A'), 'won', 'Haifa did not cover -1.5, so Tel Aviv +1.5 won');
  assert.equal(r('H2OU:1.5:O'), 'void');
  assert.equal(r('OU:3.5:O'), null, 'no such market');
});

const lsEv = (h, a, ko, eps, [t1, t2] = [], [h1, h2] = [], stage = 'Israel Premier League') => ({ T1: [{ Nm: h }], T2: [{ Nm: a }], Esd: Number(new Date(ko).toISOString().replace(/\D/g, '').slice(0, 14)), Eps: eps, Tr1: t1, Tr2: t2, Trh1: h1, Trh2: h2, stage });

test('lsFinal: LiveScore full time, swapped sides, not finished, postponed / extra time void, women and kick-off guards', () => {
  const H = 'Maccabi Haifa FC', A = 'Hapoel Tel Aviv FC';
  assert.equal(L.lsTime(20270102150000), KO);
  assert.deepEqual(L.lsFinal([lsEv('Maccabi Haifa', 'Hapoel Tel Aviv', KO, 'FT', ['2', '1'], ['1', '0'])], H, A, KO), { ft: { h: 2, a: 1 }, ht: { h: 1, a: 0 }, src: 'LiveScore' });
  assert.deepEqual(L.lsFinal([lsEv('Hapoel Tel Aviv', 'Maccabi Haifa', KO, 'FT', ['2', '1'], ['1', '0'])], H, A, KO).ft, { h: 1, a: 2 }, 'sides swapped back');
  assert.equal(L.lsFinal([lsEv('Maccabi Haifa', 'Hapoel Tel Aviv', KO, "67'", ['1', '1'])], H, A, KO), null);
  assert.equal(L.lsFinal([lsEv('Maccabi Haifa', 'Hapoel Tel Aviv', KO, 'HT', ['1', '1'])], H, A, KO), null);
  assert.deepEqual(L.lsFinal([lsEv('Maccabi Haifa', 'Hapoel Tel Aviv', KO, 'Postp.')], H, A, KO), { cancelled: true, src: 'LiveScore', reason: 'postponed' }, 'v19: a status, not a verdict');
  assert.deepEqual(L.lsFinal([lsEv('Maccabi Haifa', 'Hapoel Tel Aviv', KO, 'AET', ['3', '2'])], H, A, KO), { void: true });
  assert.equal(L.lsFinal([lsEv('Maccabi Haifa Women', 'Hapoel Tel Aviv Women', KO, 'FT', ['0', '4'])], H, A, KO), null, 'women never stand in');
  assert.equal(L.lsFinal([lsEv('Maccabi Haifa', 'Hapoel Tel Aviv', KO, 'FT', ['0', '4'], [], 'Israel Premier League Women')], H, A, KO), null);
  assert.equal(L.lsFinal([lsEv('Maccabi Haifa', 'Hapoel Tel Aviv', KO + 3 * 3600e3, 'FT', ['0', '4'])], H, A, KO), null, 'kick-off too far apart');
  assert.equal(L.lsFinal([lsEv('Beitar Jerusalem', 'Bnei Sakhnin', KO, 'FT', ['0', '4'])], H, A, KO), null, 'other teams');
});

const pmLeg = (key, extra = {}) => ({ matchId: 'pm-e1', source: 'polymarket', pmEvents: ['e1', 'e2'], league: 'Israeli Premier League', home: 'Maccabi Haifa FC', away: 'Hapoel Tel Aviv FC', kickoff: KO, key, odds: 1.8, result: 'pending', ...extra });
const resolvedEvents = (res = {}) => ({
  e1: { markets: [rm('moneyline', 'Maccabi Haifa FC', res.H || 'yes'), rm('moneyline', 'Draw (Maccabi Haifa FC vs. Hapoel Tel Aviv FC)', res.D || 'no'), rm('moneyline', 'Hapoel Tel Aviv FC', res.A || 'no')] },
  e2: { markets: [rm('totals', 'O/U 2.5', res.OU || 'open', { line: 2.5, outcomes: '["Over", "Under"]' })] },
});

test('legFinal: ESPN first, then LiveScore, then Polymarket resolution; a Polymarket-only fixture never asks ESPN', async () => {
  const calls = [];
  const espnFinal = { header: { competitions: [{ status: { type: { name: 'STATUS_FULL_TIME', completed: true } }, competitors: [{ homeAway: 'home', score: '3', linescores: [{ displayValue: '1' }] }, { homeAway: 'away', score: '0', linescores: [{ displayValue: '0' }] }] }] } };
  const espnLeg = { matchId: '77', home: 'Maccabi Haifa', away: 'Hapoel Tel Aviv', kickoff: KO, key: '1X2:H', pmEvents: ['e1'] };
  const src = (o = {}) => ({
    summary: async (id) => { calls.push(`espn:${id}`); if (o.espn === 'throw') throw new Error('down'); return o.espn || { header: { competitions: [{ status: { type: { completed: false } } }] } }; },
    liveScore: async (sport, d) => { calls.push(`ls:${sport}:${d}`); return o.ls || []; },
    pmEvent: async (id) => { calls.push(`pm:${id}`); return (o.pm || {})[id] || { markets: [] }; },
  });
  assert.deepEqual(await legFinal(espnLeg, src({ espn: espnFinal })), { ft: { h: 3, a: 0 }, ht: { h: 1, a: 0 } });
  assert.deepEqual(calls, ['espn:77'], 'ESPN final: nothing else fetched');
  calls.length = 0;
  const ls = [lsEv('Maccabi Haifa', 'Hapoel Tel Aviv', KO, 'FT', ['0', '2'], ['0', '1'])];
  assert.deepEqual((await legFinal(espnLeg, src({ espn: 'throw', ls }))).ft, { h: 0, a: 2 }, 'ESPN down: LiveScore');
  assert.deepEqual(calls, ['espn:77', 'ls:soccer:20270102']);
  calls.length = 0;
  const p = await legFinal(pmLeg('1X2:H'), src({ pm: resolvedEvents() }), ['1X2:H', 'OU:2.5:O']);
  assert.deepEqual(p.results, { '1X2:H': 'won' }, 'only finally resolved markets');
  assert.ok(!calls.some((c) => c.startsWith('espn:')), 'Polymarket-only: no ESPN summary');
  // v19: nothing final near the listed time -> LiveScore for the days either side (rescheduled kick-off) before Polymarket
  assert.deepEqual(calls, ['ls:soccer:20270102', 'ls:soccer:20270101', 'ls:soccer:20270102', 'ls:soccer:20270103', 'pm:e1', 'pm:e2']);
  assert.equal(await legFinal(pmLeg('OU:2.5:O'), src({ pm: resolvedEvents() })), null, 'nothing final yet');
});

test('gradeDay: Polymarket results settle legs, unresolved ones stay pending, four days later they are void; results only', async () => {
  const day = { date: '2027-01-02', tiers: [
    { id: 'banker', legs: [pmLeg('1X2:H'), { ...pmLeg('BTTS:Y'), matchId: 'pm-x', pmEvents: ['x'] }], result: 'pending' },
    { id: 'value', legs: [pmLeg('OU:2.5:O')], result: 'pending' },
  ] };
  const src = { summary: async () => { throw new Error('should not be asked'); }, liveScore: async () => [], pmEvent: async (id) => resolvedEvents()[id] || { markets: [] } };
  const g = await gradeDay(day, src, KO + 4 * 3600e3);
  assertResultsOnly(day, g);
  assert.equal(g.tiers[0].legs[0].result, 'won');
  assert.equal(g.tiers[0].legs[1].result, 'pending');
  assert.equal(g.tiers[1].legs[0].result, 'pending');
  assert.equal(g.tiers[0].legs[0].score, undefined, 'no score invented');
  const late = await gradeDay(g, src, KO + 5 * 86400e3);
  assertResultsOnly(g, late);
  assert.equal(late.tiers[1].legs[0].result, 'void', 'still unresolved after four days');
  assert.equal(late.tiers[0].legs[1].result, 'void');
  assert.equal(late.tiers[0].result, 'won', 'a void leg does not sink the tier');
  // LiveScore wins over Polymarket when it has the final
  const ls = { ...src, liveScore: async () => [lsEv('Maccabi Haifa', 'Hapoel Tel Aviv', KO, 'FT', ['1', '1'], ['0', '0'])] };
  const g2 = await gradeDay(day, ls, KO + 4 * 3600e3);
  assert.equal(g2.tiers[0].legs[0].result, 'lost', 'LiveScore 1-1: home win lost');
  assert.equal(g2.tiers[0].legs[0].score, '1-1');
  assert.equal(g2.tiers[1].legs[0].result, 'lost');
});

/* ---------- universe and selection ---------- */

const espnEvent = (id, home, away, kickoff) => ({
  id: String(id), uid: `s:600~l:700~e:${id}`, date: new Date(kickoff).toISOString(),
  status: { type: { state: 'pre', name: 'STATUS_SCHEDULED' } },
  competitions: [{ competitors: [
    { homeAway: 'home', team: { id: `${id}1`, displayName: home, shortDisplayName: home } },
    { homeAway: 'away', team: { id: `${id}2`, displayName: away, shortDisplayName: away } },
  ] }],
});
const b365Summary = (home, away) => ({ header: { league: { name: 'Premier League' }, competitions: [{ status: { type: { name: 'STATUS_SCHEDULED', completed: false } } }] },
  odds: [{ provider: { name: 'Bet 365' }, bettingOdds: { teamOdds: { preMatchFullTimeResultHome: { value: '4/5' }, preMatchFullTimeResultDraw: { value: '5/2' }, preMatchFullTimeResultAway: { value: '7/2' } } } }],
  lastFiveGames: [], standings: { groups: [] }, seasonseries: [], gameInfo: {}, _t: `${home}|${away}` });

function fakeSrc({ gammaDown = false } = {}) {
  const ko = KO;
  const listed = [
    gm('moneyline', 'Arsenal FC', { ev: 'a1', evTitle: 'Arsenal FC vs. Chelsea FC', bid: 0.5, league: 'English Premier League' }),
    gm('moneyline', 'Draw (Arsenal FC vs. Chelsea FC)', { ev: 'a1', evTitle: 'Arsenal FC vs. Chelsea FC', bid: 0.27, league: 'English Premier League' }),
    gm('moneyline', 'Chelsea FC', { ev: 'a1', evTitle: 'Arsenal FC vs. Chelsea FC', bid: 0.22, league: 'English Premier League' }),
    ...HAIFA,
  ];
  return {
    scoreboard: async () => [espnEvent(1, 'Arsenal', 'Chelsea', ko), espnEvent(2, 'Everton', 'Fulham', ko + 3600e3)],
    summary: async (id) => (id === '1' ? b365Summary('Arsenal', 'Chelsea') : b365Summary('Everton', 'Fulham')),
    gamma: async (pq) => { if (gammaDown) throw new Error('down'); const t = new URLSearchParams(pq.split('?')[1]).get('sports_market_types'); return listed.filter((m) => m.sportsMarketType === t); },
  };
}

test('gatherCombo v18: Polymarket-listed matches only, Polymarket-only fixtures join as market-only legs; Polymarket down = ESPN pool', async () => {
  const now = KO - 2 * 3600e3;
  const c = await gatherCombo(fakeSrc(), { now, tiers: L.LEGACY_TIERS, widen: false });
  assert.equal(c.stats.universe, 'polymarket');
  assert.equal(c.stats.pmFixtures, 2);
  assert.equal(c.stats.pmOnly, 1, 'Haifa v Tel Aviv is not on ESPN');
  assert.equal(c.stats.analysed, 2, 'Arsenal v Chelsea (listed) + Haifa v Tel Aviv; Everton v Fulham (not listed) is out');
  const legs = c.tiers.flatMap((t) => t.legs);
  assert.ok(!legs.some((l) => l.matchId === '2'), 'an ESPN match Polymarket does not list is never picked');
  for (const l of legs.filter((x) => x.matchId === 'pm-e1')) { assert.equal(l.source, 'polymarket'); assert.deepEqual(l.pmEvents, ['e1', 'e2']); assert.equal(l.league, 'Israeli Premier League'); }
  for (const l of legs.filter((x) => x.matchId === '1')) { assert.equal(l.source, undefined); assert.deepEqual(l.pmEvents, ['a1']); }
  const down = await gatherCombo(fakeSrc({ gammaDown: true }), { now, tiers: L.LEGACY_TIERS, widen: false });
  assert.equal(down.stats.universe, 'espn');
  assert.equal(down.stats.analysed, 2, 'both ESPN matches when Polymarket answers nothing');
  assert.equal(down.stats.pmOnly, 0);
});

test('a market-only leg (no form, no model) has no independent support: never strict, only the market-only rungs', () => {
  const a = { match: { id: 'pm-1', league: { id: 'pm:x', name: 'X', order: 999 }, home: { name: 'A', short: 'A' }, away: { name: 'B', short: 'B' }, kickoff: KO }, st: null, inj: { home: null, away: null }, pmOnly: true };
  const l = { key: '1X2:H', odds: 1.5, prob: 0.67, market: 0.67, model: null, move: 0, ev: 0.005, a };
  const t = L.TIERS[0];
  assert.equal(L.legSupport(l), false);
  assert.equal(L.strictLegOk(l, t), false);
  for (const lv of [3, 4, 5, 6]) assert.equal(L.relaxedLegOk(l, t, lv), false, `level ${lv}`);
  assert.equal(L.relaxedLegOk(l, t, 7), true, 'level 7: sharp market price only, nothing against it');
  assert.equal(L.noContrary(l), true);
});
